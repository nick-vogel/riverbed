// The browser checks for reading a long article and saving it (riverbed#8).
//
// Here rather than inside `gate-reading-first.mjs` because they need only an
// open article sheet. They take a Playwright page and an `assert`, and touch no
// server and no database, so they can be pointed at `/demo` as well.
//
// jsdom cannot hold any of this. It performs no layout, so "the text did not
// move", "the note is beside the article" and "the note clears the keyboard" are
// claims only a real engine can check, and Chromium and WebKit get them wrong in
// different ways: with a static note, Chromium scrolls the article away to reach
// it and WebKit leaves it open off-screen.

import { precondition } from './precondition.mjs'

const SHEET = '[data-testid="article-sheet"]'
const NOTE = `${SHEET} [data-testid="save-prompt"]`
const WHY = `${SHEET} [data-testid="why-input"]`

/** Everything measured in ONE evaluate, so no two numbers come from different frames. */
const measure = (page, paragraph) =>
  page.evaluate((index) => {
    const rect = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const sheet = document.querySelector('[data-testid="article-sheet"]')
    const note = sheet.querySelector('[data-testid="save-prompt"]')
    const why = sheet.querySelector('[data-testid="why-input"]')
    return {
      scrollTop: sheet.scrollTop,
      sheet: rect(sheet),
      header: rect(sheet.querySelector('[data-testid="close-article"]').closest('.sticky')),
      article: rect(sheet.querySelector('[data-testid="article-content"]')),
      paragraph: rect(sheet.querySelectorAll('[data-testid="article-content"] p')[index]),
      note: rect(note),
      focused: Boolean(why) && document.activeElement === why,
    }
  }, paragraph)

const near = (a, b, slack = 1) => Math.abs(a - b) <= slack

/** Two frames: long enough for React to commit and the engine to lay out. */
const settle = (page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60)))))

/**
 * Save from the middle of a long article, and hold the text still throughout.
 *
 * @param {import('playwright').Page} page  an open sheet over a long article
 * @param {(ok: boolean, message: string) => void} assert
 * @param {{ label: string, placement: 'beside' | 'below' }} options
 */
export async function checkSaveHoldsTheArticle(page, assert, { label, placement }) {
  const range = await page.$eval(SHEET, (el) => el.scrollHeight - el.clientHeight)
  precondition(range > 2000, `${label}: the article is long enough to be in the middle of (${range}px of scroll)`)
  await page.$eval(SHEET, (el, top) => { el.scrollTop = top }, Math.round(range / 2))
  await settle(page)

  // The first paragraph starting clear of the header is the line being read.
  const paragraph = await page.evaluate(() => {
    const sheet = document.querySelector('[data-testid="article-sheet"]')
    const top = sheet.getBoundingClientRect().top + 70
    return [...sheet.querySelectorAll('[data-testid="article-content"] p')].findIndex((p) => p.getBoundingClientRect().top >= top)
  })
  const before = await measure(page, paragraph)
  const held = (now, when) =>
    assert(
      near(now.paragraph.top, before.paragraph.top) && near(now.article.left, before.article.left) && near(now.article.width, before.article.width),
      `${label}: ${when}, the paragraph being read has not moved or rewrapped ` +
        `(top ${before.paragraph.top.toFixed(1)} -> ${now.paragraph.top.toFixed(1)}, left ${before.article.left.toFixed(1)} -> ${now.article.left.toFixed(1)}, width ${before.article.width.toFixed(1)} -> ${now.article.width.toFixed(1)})`,
    )

  await page.click(`${SHEET} [data-testid="save-top"]`)
  await page.waitForSelector(NOTE)
  await settle(page)
  const open = await measure(page, paragraph)
  held(open, 'after Save')
  assert(open.focused, `${label}: the why-line has the focus`)
  assert(
    open.note.top >= open.header.bottom - 1 && open.note.bottom <= open.sheet.bottom + 1,
    `${label}: the whole note is on screen (note ${open.note.top.toFixed(0)} to ${open.note.bottom.toFixed(0)}, reading area ${open.header.bottom.toFixed(0)} to ${open.sheet.bottom.toFixed(0)})`,
  )
  if (placement === 'beside') {
    assert(open.note.left >= open.article.right, `${label}: the note is BESIDE the text (note left ${open.note.left.toFixed(0)}, text right ${open.article.right.toFixed(0)})`)
  } else {
    assert(near(open.note.bottom, open.sheet.bottom), `${label}: the note is docked BELOW the reading area (note bottom ${open.note.bottom.toFixed(0)}, sheet bottom ${open.sheet.bottom.toFixed(0)})`)
    assert(open.note.height <= open.sheet.height / 2, `${label}: and leaves at least half the sheet for reading (${open.note.height.toFixed(0)} of ${open.sheet.height.toFixed(0)})`)
  }

  await page.keyboard.type('the paragraph I stopped at, in enough words to wrap onto a second line of the note')
  await settle(page)
  held(await measure(page, paragraph), 'while typing')

  await page.keyboard.press('Escape')
  await page.waitForSelector(NOTE, { state: 'detached' })
  await settle(page)
  assert((await page.locator(SHEET).count()) === 1, `${label}: the first Escape closes the note and leaves the article open`)
  held(await measure(page, paragraph), 'after Escape')
  return { paragraph, held: async (when) => held(await measure(page, paragraph), when) }
}

/**
 * The reader stays in view beside an open article, and a click on it closes the
 * article. A real mouse click on the point, because the claim is that there is
 * somewhere to click: a sheet that fills its host takes the click itself.
 *
 * @param {{ label: string, host?: string }} options  `host` is the box the sheet
 *   opens in, for the framed demo. The window when absent.
 */
export async function checkClickBesideCloses(page, assert, { label, host }) {
  const box = await page.evaluate((selector) => {
    const r = selector && document.querySelector(selector).getBoundingClientRect()
    return r ? { left: r.left, top: r.top, height: r.height } : { left: 0, top: 0, height: window.innerHeight }
  }, host)
  const sheet = await page.locator(SHEET).boundingBox()
  await page.mouse.click(box.left + 20, box.top + box.height / 2)
  const closed = await page.waitForSelector(SHEET, { state: 'detached', timeout: 2000 }).then(() => true, () => false)
  assert(closed, `${label}: a click beside the article closes it (the article starts ${(sheet.x - box.left).toFixed(0)}px in)`)
}

/** The one embedded photo stays between its two paragraphs, inside the column. */
export async function checkEmbeddedImage(page, assert, { label, before, after }) {
  const found = await page.evaluate(() => {
    const sheet = document.querySelector('[data-testid="article-sheet"]')
    const body = sheet.querySelector('[data-testid="article-content"]')
    const images = [...sheet.querySelectorAll('img')]
    const img = images[0]
    if (!img) return { count: 0 }
    const block = img.parentElement === body ? img : img.closest('[data-testid="article-content"] > *')
    const r = img.getBoundingClientRect()
    const b = body.getBoundingClientRect()
    return {
      count: images.length,
      inBody: body.contains(img),
      previous: block?.previousElementSibling?.textContent ?? '',
      next: block?.nextElementSibling?.textContent ?? '',
      width: r.width,
      height: r.height,
      ratio: img.naturalWidth / img.naturalHeight,
      fits: r.left >= b.left - 1 && r.right <= b.right + 1,
    }
  })
  assert(found.count === 1 && found.inBody, `${label}: the photo appears once, and only in the article body (${found.count} in the sheet)`)
  assert(
    Boolean(found.previous?.startsWith(before) && found.next?.startsWith(after)),
    `${label}: it is still between the two paragraphs it was published between`,
  )
  assert(found.fits && found.width > 0, `${label}: it fits the text column (${found.width?.toFixed(0)}px wide)`)
  assert(Math.abs(found.width / found.height - found.ratio) < 0.05, `${label}: it keeps its proportions`)
}

/**
 * A phone keyboard that covers the page without resizing it, which is what iOS
 * Safari does. SIMULATED: headless browsers have no on-screen keyboard, so this
 * narrows `visualViewport` by hand. It proves the note follows the viewport, not
 * that a real iPhone reports one.
 */
export async function checkNoteClearsKeyboard(page, assert, { label, keyboard = 300 }) {
  await page.click(`${SHEET} [data-testid="save-top"]`)
  await page.waitForSelector(WHY)
  const setViewport = (covered) =>
    page.evaluate((px) => {
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => window.innerHeight - px })
      window.visualViewport.dispatchEvent(new Event('resize'))
    }, covered)
  await setViewport(keyboard)
  await settle(page)
  const up = await measure(page, 0)
  const top = await page.evaluate((px) => window.innerHeight - px, keyboard)
  assert(up.note.bottom <= top + 1, `${label}: the note sits above a ${keyboard}px keyboard (note bottom ${up.note.bottom.toFixed(0)}, keyboard top ${top})`)
  assert(up.note.top >= up.header.bottom - 1, `${label}: and is still below the header (note top ${up.note.top.toFixed(0)}, header bottom ${up.header.bottom.toFixed(0)})`)
  // Force a smaller gap than the full note needs, as in landscape. Its
  // contents must scroll inside the remaining space, not cover the Back button.
  const tightBottom = Math.ceil(up.header.bottom + 135)
  await setViewport(await page.evaluate(() => window.innerHeight) - tightBottom)
  await settle(page)
  const tight = await measure(page, 0)
  assert(
    tight.note.height > 0 && tight.note.top >= tight.header.bottom - 1 && tight.note.bottom <= tightBottom + 1,
    `${label}: the note stays between the header and the keyboard when space is tight`,
  )
  await setViewport(0)
  await settle(page)
  const down = await measure(page, 0)
  assert(near(down.note.bottom, down.sheet.bottom), `${label}: and drops back when the keyboard goes (note bottom ${down.note.bottom.toFixed(0)})`)
  await page.keyboard.press('Escape')
  await page.waitForSelector(NOTE, { state: 'detached' })
}
