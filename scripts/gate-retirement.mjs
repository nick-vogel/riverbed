// Read articles stay in River (riverbed#87). The same rules in the list and in the grid,
// in a browser, against a real server and a real Mongo.
//
//   1. Articles read by scrolling stay where they are, dimmed, for ten minutes of the
//      page's own time, and the page writes no scroll position.
//   2. Adding a feed, whose articles sort above the screen, takes none of them away and
//      moves nothing on the screen.
//   3. A dimmed article still opens and pages, and can be marked unread. Marking one read
//      by hand removes it at once and holds the reading position.
//   4. A refresh takes the read articles away. It puts no unread article above the screen
//      that was not there, and marks none read.
//   5. So does picking a feed, and opening the reader again.
//
// The name is the rule this one replaced: a read article used to leave ("retire") 30
// seconds after it was scrolled past.
//
// WHAT THIS CANNOT OBSERVE. Chromium keeps a scroll position that is written while the
// list glides, and iOS 27 may not, so a green run says nothing about that. The page
// writing no position at all, in 1, is what makes it not matter there. What was measured
// on iOS is in `docs/diagnoses/riverbed-90-jitter.md` section 8.
//
// `readerKeepRead.test.tsx` holds the cases a browser reaches only by a race: a late
// mark, an overtaken refresh, a capped answer, a reload behind another view.
//
// Needs `ALLOW_LOOPBACK_FETCH=1` on the server: the feed it adds is served from here.
import { chromium } from 'playwright'

import { cleanupFixtures } from './_fixture-cleanup.mjs'
import { atomFeed, serveFeedFixtures } from './lib/feed-fixture.mjs'
import { assert, clearLoginLimits, failures, gateSetup, sleep } from './lib/gate-setup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { pageClock } from './lib/page-clock.mjs'
import { precondition } from './lib/precondition.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const { api, adminLogin, signInToReader } = gateSetup({ base: BASE, mailpit: MAILPIT })
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

const RUN = `gate-retirement-${Date.now()}`
const TEN_MINUTES = 600_000
const ITEMS = 40
/** Articles in the feed that is added while the reader reads. Its dates are in 2026, after every fixture's. */
const ADDED = 4

let token = await adminLogin(ADMIN)
if (!token) token = (await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })).json?.token
precondition(Boolean(token), 'the fixture admin can sign in')
await clearLoginLimits(mongoUrl())

const create = async (path, body) => {
  const id = (await api('POST', path, { token, body })).json?.doc?.id
  precondition(Boolean(id), `${path} created a fixture`)
  return String(id)
}

// Real entries for the feeds the page adds, one per layout. Slow to answer, so the page
// reads the list again several times while the add is running.
const publisher = await serveFeedFixtures(
  Object.fromEntries(
    ['list', 'grid'].map((layout) => [`/${RUN}-${layout}.xml`, { body: atomFeed({ id: `${RUN}-${layout}`, title: `Added ${layout}`, count: ADDED }), delayMs: 5_000 }]),
  ),
)

/** One layout's whole run, on a user, feeds and a browser of its own. */
const runLayout = async (layout, browser) => {
  const name = `${RUN}-${layout}`
  const say = (what) => `${layout}: ${what}`
  // Uneven summaries, so the grid's cards have uneven heights.
  const feeds = []
  for (const [feedName, count] of [['main', ITEMS], ['side', 3]]) {
    const host = `${name}-${feedName}.invalid`
    const feed = await create('/feeds', { canonicalUrl: `${host}/f`, url: `https://${host}/f`, title: `${feedName} ${layout}` })
    feeds.push(feed)
    await Promise.all(
      Array.from({ length: count }, (_, i) =>
        create('/items', {
          feed,
          guidHash: `${name}-${feedName}-${i}`,
          title: `${feedName} article ${String(i).padStart(2, '0')}`,
          url: `https://${host}/${i}`,
          summary: `Fixture prose. ${'It runs on for a while. '.repeat((i * 5) % 7)}`,
          publishedAt: new Date(Date.UTC(2025, feedName === 'main' ? 10 : 8, 1, 0, count - i)).toISOString(),
        }),
      ),
    )
  }
  const [main, side] = feeds

  // The service worker sends every request again from a thread of its own, out of sight
  // of the listener below.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  const page = await ctx.newPage()
  page.setDefaultTimeout(15_000)

  // Every scroll position the PAGE writes to the list. Scrolling by the wheel goes through
  // no setter, so it is not counted.
  await page.addInitScript(() => {
    window.__writes = []
    const isList = (el) => el.dataset?.testid === 'unread-list'
    const { get, set } = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get,
      set(value) {
        if (isList(this)) window.__writes.push(value)
        set.call(this, value)
      },
    })
    for (const method of ['scrollTo', 'scrollBy', 'scroll']) {
      const native = Element.prototype[method]
      Element.prototype[method] = function scrollMethod(...args) {
        if (isList(this)) window.__writes.push(`${method} ${JSON.stringify(args)}`)
        return native.apply(this, args)
      }
    }
  })
  const marks = []
  page.on('request', (r) => {
    if (r.url().includes('/app-items/mark') && r.method() === 'POST') marks.push(r.postDataJSON()?.itemId)
  })

  await signInToReader(page, `${name}@riverbed.test`)
  const subscriptions = []
  for (const feed of [main, side]) {
    const res = await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
    subscriptions.push(res.ok())
  }
  precondition(subscriptions.every(Boolean), say('the reader is subscribed to both fixture feeds'))

  const clock = await pageClock(page, { path: '/app-reader/' })
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await page.click('[data-testid="mode-river"]')
  await page.click(`[data-testid="layout-${layout}"]`)
  if (layout === 'list') await page.click('[data-testid="density-comfortable"]')
  await sleep(800)

  /** The list as it is on the screen: positions are from the list's own top edge. */
  const look = () =>
    page.evaluate(() => {
      const list = document.querySelector('[data-testid="unread-list"]')
      const box = list.getBoundingClientRect()
      const rows = [...list.querySelectorAll('[data-testid="unread-item"]')].map((el) => {
        const r = el.getBoundingClientRect()
        const content = el.querySelector('[data-swipe-surface] [role="gridcell"]') ?? el
        return {
          id: el.dataset.itemId,
          title: el.textContent.match(/(main|side) article \d+|Added \w+ entry \d+/)?.[0] ?? '',
          top: Math.round(r.top - box.top),
          bottom: Math.round(r.bottom - box.top),
          read: Number(getComputedStyle(content).opacity) < 1,
        }
      })
      return {
        rows,
        above: rows.filter((r) => r.bottom <= 0),
        shown: rows.filter((r) => r.bottom > 0 && r.top < box.height),
        scrollTop: Math.round(list.scrollTop),
        overflowAnchor: getComputedStyle(list.querySelector('[data-testid="grid"]') ?? list).overflowAnchor,
      }
    })
  const placed = (rows) => JSON.stringify(rows.map((r) => [r.id, r.top]))
  /**
   * The screen shows what it did. New or missing cards above it move the grid's cards to
   * other columns, so there only the first card on the screen has a place to hold.
   */
  const holds = (what, before, after) => {
    const first = before.shown[0]
    const now = after.rows.find((r) => r.id === first.id)
    const detail = `first ${first.top}px -> ${now?.top}px`
    if (layout === 'list') assert(placed(after.shown) === placed(before.shown), say(`${what} moves nothing on the screen`), detail)
    else assert(now && Math.abs(now.top - first.top) <= 2, say(`${what} holds the first card on the screen`), detail)
  }
  const row = (id) => page.locator(`[data-testid="unread-item"][data-item-id="${id}"]`)
  const badge = async () => Number(await page.locator('[data-testid="all-unread-count"]').innerText())
  const pageWrites = () => page.evaluate(() => window.__writes.splice(0))
  /** Turn the wheel until the list is `by` pixels further on. */
  const wheel = async (by) => {
    const box = await page.locator('[data-testid="unread-list"]').boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    for (let left = Math.abs(by); left > 0; left -= 80) {
      await page.mouse.wheel(0, Math.sign(by) * Math.min(80, left))
      await sleep(90)
    }
    await sleep(700)
  }
  const refresh = async () => {
    await page.click('[data-testid="refresh-scope"]')
    await page.waitForSelector('[data-testid="refresh-scope"]:not([disabled])')
    await sleep(700)
  }

  // ── 1. Reading on ────────────────────────────────────────────────────────────────────
  precondition((await badge()) === ITEMS + 3, say('the reader starts with every article unread'))
  await pageWrites()
  // Six rows of the list, or two rows of cards, inside what the list keeps mounted.
  await wheel(660)
  const passed = await look()
  const readIds = passed.above.map((r) => r.id)
  assert(readIds.length >= 3 && readIds.every((id) => marks.includes(id)), say('scrolling past articles marks each of them read'), `${readIds.length} passed`)
  assert(passed.above.every((r) => r.read), say('the articles that were scrolled past are dimmed'))
  assert(passed.overflowAnchor === 'none', say('the browser holds no scroll position of its own, so the page alone can'))
  assert((await badge()) === ITEMS + 3 - readIds.length, say('the unread count dropped by the articles that were passed'))

  await clock.hold()
  await clock.advance(TEN_MINUTES)
  await clock.release()
  const later = await look()
  assert(placed(later.rows) === placed(passed.rows), say('ten minutes later every article is where it was'), `offset ${passed.scrollTop} -> ${later.scrollTop}`)
  assert(later.above.length === readIds.length && later.above.every((r) => r.read), say('ten minutes later the read articles are still there, dimmed'))
  const writes = await pageWrites()
  assert(writes.length === 0, say('the page wrote no scroll position in all that time'), JSON.stringify(writes))

  // ── 2. A reload nobody asked for ─────────────────────────────────────────────────────
  const reads = []
  page.on('response', (r) => {
    if (r.url().includes('/app-reader/unread')) reads.push(r.status())
  })
  const marksBefore = marks.length
  await page.click('[data-testid="add-feed-button"]')
  await page.getByRole('textbox', { name: 'Feed or site URL' }).fill(`${publisher.origin}/${name}.xml`)
  await page.getByRole('button', { name: 'Subscribe' }).click()
  await page.getByText('Feed added.').waitFor({ timeout: 40_000 })
  await page.keyboard.press('Escape')
  await sleep(700)
  const added = await look()
  assert(reads.length >= 2, say('the list was read again while the feed was being added'), `${reads.length} reads`)
  assert((await badge()) === ITEMS + 3 - readIds.length + ADDED, say('the new feed brought its articles'))
  holds('adding a feed', passed, added)
  assert(readIds.every((id) => added.rows.some((r) => r.id === id && r.read)), say('adding a feed takes no read article away'))
  assert(marks.length === marksBefore, say('adding a feed marks nothing read'))

  // ── 3. What a dimmed article can still do ────────────────────────────────────────────
  // By event and not by a click: a click scrolls its target into view first.
  const [opened, unmarked] = readIds.slice(1, 3)
  const sheetItem = () => page.locator('[data-testid="article-sheet"]').getAttribute('data-item-id')
  await row(opened).dispatchEvent('click')
  await page.waitForSelector('[data-testid="article-sheet"]')
  const openedAs = await sheetItem()
  await page.keyboard.press('ArrowRight')
  await sleep(400)
  assert(openedAs === opened && (await sheetItem()) === unmarked, say('a dimmed article opens, and pages on to the next one'))
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
  // Paging scrolls the list to the article it opens, so it goes back to where it was.
  await wheel(added.scrollTop - (await look()).scrollTop)

  await row(unmarked).locator('[data-testid="mark-unread"]').dispatchEvent('click')
  await sleep(500)
  const undimmed = await look()
  assert(undimmed.above.some((r) => r.id === unmarked && !r.read), say('a dimmed article marked unread stays where it is, no longer dimmed'))

  await pageWrites()
  await row(unmarked).locator('[data-testid="mark-read"]').dispatchEvent('click')
  await sleep(500)
  const removed = await look()
  assert(!removed.rows.some((r) => r.id === unmarked), say('marking it read by hand removes it at once'))
  assert(removed.above.some((r) => r.id === opened && r.read), say('the articles read by scrolling stay beside it'))
  holds('that removal', undimmed, removed)
  if (layout === 'list') {
    assert(undimmed.scrollTop - removed.scrollTop === 104, say('the scroll position gave up exactly the height of the row'), `${undimmed.scrollTop} -> ${removed.scrollTop}`)
  }

  // ── 4. A refresh ─────────────────────────────────────────────────────────────────────
  // The added feed's articles are above the screen and were never on it.
  await refresh()
  const refreshed = await look()
  assert(!refreshed.rows.some((r) => readIds.includes(r.id)), say('a refresh takes the read articles away'))
  assert(
    refreshed.shown[0].title === `Added ${layout} entry ${ADDED - 1}` && refreshed.above.length === 0,
    say('it starts at the first article the reader never had on the screen'),
    refreshed.shown[0].title,
  )

  await wheel(660)
  const deep = await look()
  precondition(deep.above.length >= 3 && deep.above.every((r) => r.read), say('more articles were read by scrolling'))
  const settled = marks.length
  await refresh()
  const again = await look()
  const firstUnread = deep.shown.find((r) => !r.read)
  const held = again.rows.find((r) => r.id === firstUnread.id)
  assert(again.rows.every((r) => !r.read) && again.above.length === 0, say('with nothing new, a refresh leaves only unread articles, and none above the screen'))
  assert(held && Math.abs(held.top - firstUnread.top) <= 2, say('the first unread article on the screen is still there'), `${firstUnread.top}px -> ${held?.top}px`)
  assert(marks.length === settled, say('a refresh marks nothing read'))

  // ── 5. Another feed, and opening the reader again ────────────────────────────────────
  await wheel(660)
  const third = (await look()).above.map((r) => r.id)
  precondition(third.length >= 3, say('more articles were read by scrolling, a third time'))
  await page.click(`[data-testid="feed-row"][data-feed-id="${side}"]`, { position: { x: 8, y: 8 } })
  await page.getByText('side article 00').first().waitFor()
  await page.click('[data-testid="feed-row-all"]')
  await page.getByText('main article').first().waitFor()
  await sleep(700)
  const back = await look()
  assert(back.scrollTop === 0 && back.rows.every((r) => !r.read && !third.includes(r.id)), say('they are gone after another feed was picked'))

  await wheel(660)
  const fourth = (await look()).above.map((r) => r.id)
  precondition(fourth.length >= 3, say('more articles were read by scrolling, a fourth time'))
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(700)
  const reopened = await look()
  assert(reopened.rows.length > 0 && reopened.rows.every((r) => !r.read && !fourth.includes(r.id)), say('they are gone when the reader is opened again'))

  await ctx.close()
}

// Two browsers, because Chromium slows the timers of a page that is not in front.
const inBrowser = async (layout) => {
  const browser = await chromium.launch({ headless: true })
  try {
    await runLayout(layout, browser)
  } finally {
    await browser.close()
  }
}
try {
  const runs = await Promise.allSettled(['list', 'grid'].map(inBrowser))
  for (const run of runs) if (run.status === 'rejected') throw run.reason
} finally {
  await publisher.close()
  await cleanupFixtures({ feeds: new RegExp(`${RUN}|^127\\.0\\.0\\.1`), users: new RegExp(RUN) })
}
console.log(failures === 0 ? 'gate-retirement: all assertions passed' : `gate-retirement: ${failures} failure(s)`)
