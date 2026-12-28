// The reading comes first (riverbed#8): a story is text in every list, an article
// stays where it is while you save it, and a save that fails keeps your words.
//
//   (a) list rows and grid cards carry no image and no feed icon, and name their
//       source;
//   (b) on a phone a long headline takes the summary's space, and a short one
//       leaves the summary showing; no line of text is cut or runs sideways;
//   (c) the hover actions cover neither the headline nor the summary;
//   (d) Save from the middle of a long article moves nothing: beside the text at
//       1184 and wider, docked below it at 1024 and 390, in Chromium AND WebKit;
//   (e) a photo between two paragraphs stays there, once, inside the column;
//   (f) a text-only article goes straight into its text;
//   (g) a failed save keeps the words, and reopening Save brings them back;
//   (h) the docked note clears a simulated phone keyboard;
//   (i) from 1024 up, and in the framed demo, the reader stays in view beside an
//       open article and a click on it closes the article;
//   (j) paging away from an open note closes it and keeps its words.
//
// ⚠ BOTH ENGINES, because they fail (d) differently. See `lib/reading-checks.mjs`.
//
// Run it alone against a lane whose server and Mailpit are up:
//   node scripts/gate-reading-first.mjs
import { chromium, webkit } from 'playwright'
import { MongoClient } from 'mongodb'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'
import { checkClickBesideCloses, checkEmbeddedImage, checkNoteClearsKeyboard, checkSaveHoldsTheArticle } from './lib/reading-checks.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}
const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null
let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
precondition(Boolean(adminToken), 'an admin to seed the fixtures with')

{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const PREFIX = `gate-reading-first-${Date.now()}`
const cleanupRun = onExitCleanupFixtures({ feeds: new RegExp(PREFIX), users: new RegExp(PREFIX) })

const feed = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `${PREFIX}.invalid/f`, url: `https://${PREFIX}.invalid/f`, title: 'Reading First Outlet' },
  })
).json?.doc?.id

const PHOTO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1200"><rect width="2400" height="1200" fill="#58a6c9"/></svg>')}`
const SENTENCE = 'The river keeps moving, and the reader keeps reading what it carries down. '
const LONG_BODY = Array.from({ length: 40 }, (_, i) => `<p>Paragraph ${i + 1}. ${SENTENCE.repeat(6)}</p>${i === 0 ? `<figure><img src="${PHOTO}" alt="A river"></figure>` : ''}`).join('')
const LONG_URL = `https://reading-first.invalid/${'a'.repeat(120)}`
const SUMMARY = 'A short summary of the story.'

const mkItem = async (i, title, extractedHtml) =>
  (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed,
        guidHash: `${PREFIX}-${i}`,
        title,
        url: `https://${PREFIX}.invalid/${i}`,
        summary: SUMMARY,
        publishedAt: `2026-05-0${9 - i}T00:00:00.000Z`,
        extractionStatus: 'ok',
        extractedHtml,
        extractedAt: new Date().toISOString(),
      },
    })
  ).json?.doc?.id
const ids = {
  long: await mkItem(0, 'A long story with a photo', LONG_BODY),
  text: await mkItem(1, 'Only words here', '<p>The first words.</p><p>The last words.</p>'),
  headline: await mkItem(2, 'A headline that goes on for long enough to need a second line on any phone anybody carries', '<p>Body.</p>'),
  url: await mkItem(3, LONG_URL, '<p>Body.</p>'),
}
precondition(Boolean(feed) && Object.values(ids).every(Boolean), 'the fixture feed and four items were created')

const email = `${PREFIX}@riverbed.test`
const login = async (page) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 12 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  precondition(Boolean(otp), 'the sign-in code arrived in this lane\'s Mailpit')
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const row = (page, id) => page.locator(`[data-testid="unread-item"][data-item-id="${id}"]`)
const openReader = async (ctx) => {
  const page = await ctx.newPage()
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  const notNow = page.locator('[data-testid="passkey-prompt"] button:text-is("Not now")')
  if (await notNow.count()) await notNow.click()
  await page.waitForSelector('[data-testid="unread-item"]', { timeout: 12000 })
  return page
}
const openItem = async (page, id) => {
  await row(page, id).click({ position: { x: 12, y: 40 } })
  await page.waitForSelector(`[data-testid="article-sheet"][data-item-id="${id}"] [data-testid="article-content"]`)
  await sleep(400) // the sheet's slide-in, which moves every rect in it
}

/** What one row shows, measured from the row that carries it. */
const rowText = (page, id) =>
  row(page, id).evaluate((el) => {
    const box = (n) => {
      const r = n.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }
    }
    const title = el.querySelector('[data-testid="open-item"]')
    const summary = [...el.querySelectorAll('p')].at(-1)
    const lines = (n) => Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight))
    return {
      images: el.querySelectorAll('img').length,
      text: el.innerText,
      titleLines: lines(title),
      summaryLines: summary.getClientRects().length ? lines(summary) : 0,
      title: box(title),
      summary: box(summary),
      row: box(el),
      sideways: [...el.querySelectorAll('h3, p, time')].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== 'inline').length,
      buttons: [...el.querySelectorAll('[data-row-actions] button')].map(box),
    }
  })

const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom - 1 && b.top < a.bottom - 1

const checkLists = async (page, engine) => {
  const label = `${engine} 1280`
  await page.click('[data-testid="layout-list"]')
  for (const density of ['condensed', 'comfortable', 'full']) {
    await page.click(`[data-testid="density-${density}"]`)
    await sleep(200)
    const seen = await rowText(page, ids.long)
    assert(seen.images === 0 && seen.text.includes('Reading First Outlet'), `(a) ${label}: a ${density} row names its source in text and carries no image`)
    await row(page, ids.headline).hover()
    await sleep(250)
    const hovered = await rowText(page, ids.headline)
    const covered = hovered.buttons.filter((b) => overlaps(b, hovered.title) || (density !== 'condensed' && overlaps(b, hovered.summary)))
    assert(hovered.buttons.length >= 2 && covered.length === 0, `(c) ${label}: at ${density} the hover actions cover neither the headline nor the summary (${covered.length} of ${hovered.buttons.length} overlap)`)
  }
  await page.click('[data-testid="layout-grid"]')
  await page.waitForSelector('[data-testid="grid-card"]')
  const grid = await page.$eval('[data-testid="grid"]', (el) => ({ images: el.querySelectorAll('img').length, text: el.innerText }))
  assert(grid.images === 0 && grid.text.includes('Reading First Outlet'), `(a) ${label}: grid cards name their source in text and carry no image`)
  await page.click('[data-testid="layout-list"]')
  await page.click('[data-testid="density-comfortable"]')
  await sleep(200)
}

const checkPhoneRows = async (page, engine) => {
  const label = `${engine} 390`
  const long = await rowText(page, ids.headline)
  const short = await rowText(page, ids.text)
  const url = await rowText(page, ids.url)
  assert(long.titleLines === 2 && long.summaryLines === 0, `(b) ${label}: a long headline takes two lines and the summary's space (${long.titleLines} lines, summary ${long.summaryLines})`)
  assert(short.titleLines === 1 && short.summaryLines >= 1 && short.text.includes(SUMMARY), `(b) ${label}: a short headline leaves its summary showing (${short.titleLines} line, summary ${short.summaryLines})`)
  assert(short.summary.bottom <= short.row.bottom && long.title.bottom <= long.row.bottom, `(b) ${label}: neither is cut by the bottom of its row`)
  assert(url.sideways === 0, `(b) ${label}: a headline that is one long address does not run sideways`)
}

const checkFailedSave = async (page, held, label) => {
  const WORDS = 'the words that must survive a failed save'
  const sheet = page.locator('[data-testid="article-sheet"]')
  await page.route((url) => url.pathname === '/app-save', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' }))
  await sheet.locator('[data-testid="save-top"]').click()
  await sheet.locator('[data-testid="why-input"]').fill(WORDS)
  await page.keyboard.press('Enter')
  const alert = sheet.locator('[data-testid="sheet-save-failed"]')
  const said = await alert.waitFor({ timeout: 8000 }).then(() => true, () => false)
  assert(said, `(g) ${label}: a failed save says so inside the article`)
  await held('after the failed save')
  await sheet.locator('[data-testid="save-top"]').click()
  const back = sheet.locator('[data-testid="why-input"]')
  await back.waitFor()
  assert((await back.inputValue()) === WORDS, `(g) ${label}: reopening Save brings the words back (${JSON.stringify(await back.inputValue())})`)
  await page.keyboard.press('Escape')
}

/** Runs LAST: paging marks stories read, and every check above needs their rows. */
const checkPagingClosesNote = async (storageState) => {
  const label = 'chromium 1280'
  const browser = await chromium.launch({ headless: true })
  const page = await openReader(await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', storageState }))
  const WORDS = 'half a thought'
  const sheet = page.getByTestId('article-sheet')
  const showing = async (id) => {
    await page.waitForSelector(`[data-testid="article-sheet"][data-item-id="${id}"] [data-testid="article-content"]`)
    await sleep(100)
  }
  await openItem(page, ids.text)
  await sheet.getByTestId('save-top').click()
  await sheet.getByTestId('why-input').fill(WORDS)
  await sheet.getByTestId('next-article').first().click()
  await showing(ids.headline)
  await sheet.getByTestId('prev-article').first().click()
  await showing(ids.text)
  // A note that came back holding the focus would take this key as a caret move.
  await page.keyboard.press('ArrowRight')
  const paged = await showing(ids.headline).then(() => true, () => false)
  assert(paged, `(j) ${label}: after paging away from an open note and back, the arrow keys still turn the page`)
  if (paged) await page.keyboard.press('ArrowLeft')
  await showing(ids.text)
  await sheet.getByTestId('save-top').click()
  const back = await sheet.getByTestId('why-input').inputValue()
  assert(back === WORDS, `(j) ${label}: and Save brings the words back (${JSON.stringify(back)})`)
  await browser.close()
}

const run = async (name, type, storageState) => {
  const browser = await type.launch({ headless: true })
  // One context per width, one after another: they share a user, and the layout
  // and density they set are saved to that user.
  const context = (width, height, touch) =>
    browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: 'block', storageState })
  try {
    // 1184 is the narrowest window the side note opens in.
    for (const [width, height, placement] of [[1024, 768, 'below'], [1184, 800, 'beside'], [1280, 800, 'beside'], [1440, 900, 'beside']]) {
      const label = `${name} ${width}`
      const ctx = await context(width, height, false)
      const page = await openReader(ctx)
      if (width === 1280 && name === 'chromium') await checkLists(page, name)
      await openItem(page, ids.long)
      await checkEmbeddedImage(page, (ok, m) => assert(ok, `(e) ${m}`), { label, before: 'Paragraph 1.', after: 'Paragraph 2.' })
      await checkSaveHoldsTheArticle(page, (ok, m) => assert(ok, `(d) ${m}`), { label, placement })
      await checkClickBesideCloses(page, (ok, m) => assert(ok, `(i) ${m}`), { label })
      await ctx.close()
    }
    {
      // The demo's frame is narrower than the window it is in, so a width that
      // follows the window would fill it.
      const ctx = await context(1280, 800, false)
      const page = await ctx.newPage()
      await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
      await page.locator('[data-testid="unread-item"]').first().click()
      await page.waitForSelector('[data-testid="article-sheet"]')
      await sleep(400)
      await checkClickBesideCloses(page, (ok, m) => assert(ok, `(i) ${m}`), { label: `${name} demo at 1280`, host: '[data-testid="demo-frame"]' })
      await ctx.close()
    }
    const label = `${name} 390`
    const ctx = await context(390, 844, true)
    const page = await openReader(ctx)
    await checkPhoneRows(page, name)
    await openItem(page, ids.text)
    const first = await page.$eval('[data-testid="article-content"]', (el) => ({ tag: el.firstElementChild?.tagName, text: el.firstElementChild?.textContent }))
    const images = await page.locator('[data-testid="article-sheet"] img').count()
    assert(first.tag === 'P' && first.text === 'The first words.' && images === 0, `(f) ${label}: a text-only article goes straight into its first words`)
    const sheet = page.getByTestId('article-sheet')
    const draft = 'A note interrupted by Back'
    await sheet.getByTestId('save-top').click()
    await sheet.getByTestId('why-input').fill(draft)
    const docked = await sheet.evaluate((el) => {
      const note = el.querySelector('[data-save-note]')
      return Math.abs(note.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom) <= 1
    })
    assert(docked, `${label}: the note docks at the bottom even for a short article`)
    await page.click('[data-testid="close-article"]')
    await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
    const restored = await row(page, ids.text).evaluate((el) =>
      el.querySelector('[data-testid="open-item"]') === document.activeElement && !el.querySelector('[data-testid="why-input"]'),
    )
    assert(restored, `${label}: Back returns focus to the story without opening a list editor`)
    await openItem(page, ids.text)
    await sheet.getByTestId('save-top').click()
    assert((await sheet.getByTestId('why-input').inputValue()) === draft, `${label}: reopening Save restores the interrupted draft`)
    await sheet.getByTestId('cancel-save').click()
    await sheet.getByTestId('close-article').click()
    await sheet.waitFor({ state: 'detached' })
    await openItem(page, ids.long)
    await checkEmbeddedImage(page, (ok, m) => assert(ok, `(e) ${m}`), { label, before: 'Paragraph 1.', after: 'Paragraph 2.' })
    const { held } = await checkSaveHoldsTheArticle(page, (ok, m) => assert(ok, `(d) ${m}`), { label, placement: 'below' })
    await checkNoteClearsKeyboard(page, (ok, m) => assert(ok, `(h) ${m}`), { label })
    await checkFailedSave(page, held, label)
    await ctx.close()
  } finally {
    await browser.close()
  }
}

try {
  const browser = await chromium.launch({ headless: true })
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  await login(await ctx.newPage())
  // Four rows fit on every screen below, so nothing is scrolled past and River
  // marks none of them read.
  await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
  const storageState = await ctx.storageState()
  await browser.close()
  await run('chromium', chromium, storageState)
  await run('webkit', webkit, storageState)
  await checkPagingClosesNote(storageState)
} finally {
  await cleanupRun()
}

if (failures > 0) {
  console.error(`gate-reading-first: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-reading-first: all assertions passed')
