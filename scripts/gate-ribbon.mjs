// Reading-experience Phase 7 Step 1 gate: the scope strip carries the current
// scope's UNREAD COUNT (spec AC 23).
//
// WHAT IS BEING PROVED, AND WHY IT NEEDS AN ORACLE RATHER THAN A LITERAL
//
// The ribbon must not carry a SECOND count. `reader.tsx` hands the strip
// `scopeUnread()`, which is the same expression the sidebar badges are drawn
// from, so the ribbon and the badge beside it cannot disagree. The assertion
// therefore compares the ribbon against the SIDEBAR, not against a number this
// gate computed for itself: a gate that hard-coded 540 would still pass on a
// build whose ribbon and sidebar had drifted apart, because both would be 540
// only by coincidence of the fixture.
//
// ⚠ THE FIXTURE IS DELIBERATELY LARGER THAN THE RIVER'S CAP, AND THAT IS THE
// WHOLE DISCRIMINATING POWER OF THIS GATE.
//
// `computeUnreadSummary` (src/lib/unreadSummary.ts) returns the unscoped list
// capped at `RIVER_LIMIT` items, while the counts are real `payload.count()`
// queries that ignore that cap — its own comment says so: "Counts are real
// payload.count() queries, NOT derived from the capped `items`". Below the cap
// the two numbers are EQUAL BY CONSTRUCTION: the unread list holds exactly the
// unread items, so `visibleItems.length === scopeUnread()` and a ribbon that
// counted the rows it can see would pass every assertion here while being
// wired to the wrong source. The read items in the fixture are not enough on
// their own to separate them, because a read item is excluded from the list
// AND from the count.
//
// Seeding past the cap is what separates them: the list read carries
// `RIVER_LIMIT` items and the count is `RIVER_LIMIT + OVER_CAP`. Phase 7's
// mutation 1 (derive the count from the visible items' length) then reds by
// `OVER_CAP`, a margin no off-by-one can bridge.
//
// `RIVER_LIMIT` is PARSED OUT OF THE SOURCE rather than transcribed. A
// transcribed 500 goes stale silently the day someone raises the cap, and the
// gate keeps passing while quietly measuring nothing. The parse is asserted, so
// a rename fails the gate loudly instead.
//
// The fixture ALSO holds read items, and they are not decoration: they are what
// makes the feed's item count (unread + read) differ from its unread count, so
// a count taken from "how many items this feed has" is red here too.
//
// THE PRECONDITION IS MEASURED, NOT ASSUMED. The gate reads the actual
// `/app-reader/unread` response and asserts that the list it carried is
// strictly smaller than the count on screen. Without that, a future change to
// the cap would leave the discriminating assertion vacuous and passing.
import { MongoClient, ObjectId } from 'mongodb'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'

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

// Every read of an element is bounded, not just the wait that precedes it: an
// unbounded read of a selector that never resolves hangs the run past its
// summary, which reads as an infrastructure failure rather than as a red gate.
const READ_TIMEOUT = 10_000
const textOf = async (locator) => (await locator.innerText({ timeout: READ_TIMEOUT })).trim()

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}
const login = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

// The river cap, read from the module that enforces it
// Anchored on THIS FILE's own location, never on `process.cwd()`: the suite
// runner and a bare `node scripts/gate-ribbon.mjs` do not agree on a working
// directory, and a gate that reads the wrong tree is worse than one that reads
// nothing.
const SUMMARY_SRC = new URL('../src/lib/unreadSummary.ts', import.meta.url)
const riverLimitMatch = readFileSync(SUMMARY_SRC, 'utf8').match(/const\s+RIVER_LIMIT\s*=\s*(\d+)/)
const RIVER_LIMIT = riverLimitMatch ? Number(riverLimitMatch[1]) : null
assert(
  Number.isInteger(RIVER_LIMIT) && RIVER_LIMIT > 0,
  `precondition: RIVER_LIMIT parsed out of src/lib/unreadSummary.ts (got ${JSON.stringify(riverLimitMatch?.[1] ?? null)})`,
)
if (!Number.isInteger(RIVER_LIMIT) || RIVER_LIMIT <= 0) {
  console.error('gate-ribbon: the river cap could not be read, so the fixture below cannot be sized to exceed it')
  process.exit(1)
}

// How far past the cap the fixture reaches. Wide enough that no off-by-one and
// no single stray item can close the gap between the count and the list.
const OVER_CAP = 40
const UNREAD = RIVER_LIMIT + OVER_CAP
const READ = 20

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

let adminToken = await login(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await login(ADMIN))
}
if (!adminToken) {
  console.error('gate-ribbon: cannot bootstrap admin')
  await mongo.close()
  process.exit(1)
}

const stamp = Date.now()
const READER_EMAIL = `gate-ribbon-${stamp}@riverbed.test`
const RIVER_FEED_TITLE = `Ribbon River ${stamp}`
const QUIET_FEED_TITLE = `Ribbon Quiet ${stamp}`
const QUIET_FOLDER_NAME = `Ribbon Quiet Folder ${stamp}`

const browser = await chromium.launch({ headless: true })
// ⚠ `serviceWorkers: 'block'`, and it is load-bearing rather than tidy. The
// reader registers `/sw.js`, and a pass-through worker RE-ISSUES a POST from
// its own thread: `page.route` never sees the second request, so the AC 24 leg
// below that holds the mark on the wire would hold nothing and would measure a
// decrement that had already been reconciled by the server. This epic has paid
// for that once already.
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()

// How many items each list read actually carried. This is the only honest way
// to see `visibleItems.length` from outside the page: the list is virtualized,
// so the rows in the DOM are a viewport's worth and say nothing about the
// length the component is holding.
const readSizes = []
page.on('response', async (r) => {
  if (!r.url().includes('/app-reader/unread')) return
  try {
    const j = await r.json()
    if (Array.isArray(j?.items)) readSizes.push(j.items.length)
  } catch {
    /* a non-JSON or aborted response tells us nothing; the assertions below
       require a real size to have been seen at all */
  }
})

const otpLogin = async (email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]', { timeout: 20_000 })
  let otp = null
  for (let i = 0; i < 25 && !otp; i += 1) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  if (!otp) throw new Error('gate-ribbon: no OTP arrived in Mailpit')
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 20_000 })
}
await otpLogin(READER_EMAIL)

const users = await api('GET', `/users?where[email][equals]=${encodeURIComponent(READER_EMAIL)}&limit=1`, { token: adminToken })
const readerId = users.json?.docs?.[0]?.id ? String(users.json.docs[0].id) : null
precondition(Boolean(readerId), 'fixture: the reader resolves to a user id')

const makeFeed = async (title, slug) => {
  const url = `https://gate-ribbon-${stamp}-${slug}.invalid/f`
  const r = await api('POST', '/feeds', { token: adminToken, body: { title, url, canonicalUrl: `gate-ribbon-${stamp}-${slug}.invalid/f` } })
  return r.json?.doc?.id ? String(r.json.doc.id) : null
}
const riverFeed = await makeFeed(RIVER_FEED_TITLE, 'river')
const quietFeed = await makeFeed(QUIET_FEED_TITLE, 'quiet')
precondition(Boolean(riverFeed) && Boolean(quietFeed), 'fixture: both feeds created')

// Subscribed through the reader's OWN session, so the subscription rows are
// created under the same access control the app uses.
const quietFolder = (await ctx.request.post(`${BASE}/api/folders`, { data: { name: QUIET_FOLDER_NAME } }).then((r) => r.json())).doc
precondition(Boolean(quietFolder?.id), 'fixture: the quiet folder created')
const subscribe = async (feed, folder) => {
  const sub = (await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed } }).then((r) => r.json())).doc
  if (folder && sub?.id) await ctx.request.patch(`${BASE}/api/subscriptions/${sub.id}`, { data: { folder } })
  return sub?.id ? String(sub.id) : null
}
const riverSub = await subscribe(riverFeed)
const quietSub = await subscribe(quietFeed, quietFolder?.id)
precondition(Boolean(riverSub) && Boolean(quietSub), 'fixture: the reader is subscribed to both feeds')

// The river feed's items. Seeded straight into Mongo: 560 REST creates would
// dominate this gate's runtime and prove nothing the insert does not.
const base = Date.now() - 60 * 86_400_000
const itemDocs = Array.from({ length: UNREAD + READ }, (_, i) => ({
  feed: new ObjectId(riverFeed),
  guidHash: `gate-ribbon-${stamp}-${i}`,
  title: `Ribbon fixture ${i}`,
  url: `https://gate-ribbon-${stamp}.invalid/${i}`,
  summary: `Fixture ${i}.`,
  publishedAt: new Date(base + i * 60_000),
  createdAt: new Date(base + i * 60_000),
  updatedAt: new Date(base + i * 60_000),
  extractionStatus: 'none',
}))
const inserted = await db.collection('items').insertMany(itemDocs)
const itemIds = Object.values(inserted.insertedIds)
precondition(itemIds.length === UNREAD + READ, `fixture: ${itemIds.length} items seeded (expected ${UNREAD + READ})`)

// BOTH read and unread, so the feed's ITEM count and its UNREAD count differ
// too. The oldest are the read ones; the cap trims from the other end.
const readStates = itemIds.slice(0, READ).map((id) => ({
  user: new ObjectId(readerId),
  item: id,
  readAt: new Date(),
  createdAt: new Date(),
  updatedAt: new Date(),
}))
await db.collection('item-states').insertMany(readStates)
const readCount = await db.collection('item-states').countDocuments({ user: new ObjectId(readerId), readAt: { $ne: null } })
precondition(readCount === READ, `fixture: ${readCount} of them marked read (expected ${READ})`)
precondition(
  UNREAD > RIVER_LIMIT,
  `fixture: the unread count (${UNREAD}) exceeds the river cap (${RIVER_LIMIT}), so the list and the count CANNOT coincide`,
)

if (!readerId || !riverFeed || !quietFeed || !quietFolder?.id || itemIds.length !== UNREAD + READ || readCount !== READ) {
  console.error('gate-ribbon: the fixture is not the fixture; every assertion below would be meaningless')
  await browser.close()
  await mongo.close()
  process.exit(1)
}

try {
  // The reader, at the All scope
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="scope-strip"]', { timeout: 20_000 })
  await sleep(600)

  const strip = page.locator('[data-testid="scope-strip"]')
  const stripLabel = page.locator('[data-testid="scope-strip-label"]')
  const stripCount = page.locator('[data-testid="scope-strip-count"]')
  const sidebarAll = page.locator('[data-testid="all-unread-count"]')

  // The strip renders its count as `(n)`, so every read of it strips the
  // parentheses. One helper, used by every section below.
  const countNow = async () => Number((await textOf(stripCount)).replace(/[()]/g, ''))
  const sidebarNow = async () => Number(await textOf(sidebarAll))

  assert((await strip.count()) === 1, 'the scope strip renders at the All scope')
  // A PRECONDITION, not an assertion (RVBD #107). `scope-strip-count` is a test
  // affordance: every section below reads the count out of it, so its absence
  // makes those reads meaningless rather than the product wrong.
  precondition(
    (await stripCount.count()) === 1,
    'fixture: the count renders as its own element, `scope-strip-count`',
  )

  // THE ALL SCOPE IS ASSERTED ONCE, AS RENDERED TEXT (RVBD #109). The
  // rendered-shape assertion below reads the whole strip as exactly
  // `All (${sidebarAllValue})`, which subsumes the two assertions that used to
  // stand in front of it. The label string: covered, and `gate-feed-health.mjs`
  // owns that rule anyway. The count value: covered, because the expected text
  // is built from the SIDEBAR's number. Nesting and order: covered, because a
  // count inside the label, or a label after the count, both move that text.

  // ---- the precondition that gives the next assertion its teeth --------------
  const listSize = readSizes.length > 0 ? readSizes[readSizes.length - 1] : null
  const sidebarAllText = await textOf(sidebarAll)
  const sidebarAllValue = Number(sidebarAllText)
  precondition(Number.isInteger(listSize), `a real /app-reader/unread response was observed (sizes ${JSON.stringify(readSizes)})`)
  precondition(
    Number.isInteger(listSize) && Number.isInteger(sidebarAllValue) && listSize < sidebarAllValue,
    `the loaded list is SHORTER than the unread count (${listSize} rows vs ${sidebarAllValue} unread), so a count taken from the rows would be visibly wrong`,
  )

  // ---- AC 23, as the rendered shape -----------------------------------------
  assert(
    (await textOf(strip)).replace(/\s+/g, ' ') === `All (${sidebarAllValue})`,
    `the strip reads "All (n)" at the All scope, against the sidebar's own count (got ${JSON.stringify((await textOf(strip)).replace(/\s+/g, ' '))} vs sidebar ${JSON.stringify(sidebarAllText)})`,
  )

  // A FEED scope: `<name> (n)`, against that feed's own sidebar badge
  // The row's left edge, not its centre: the hover-management cluster sits over
  // the right side and a real mouse move-to-click triggers its reveal.
  await page.click(`[data-testid="feed-row"][data-feed-id="${riverFeed}"]`, { position: { x: 8, y: 8 } })
  await sleep(800)
  const feedBadge = page.locator(`[data-testid="feed-row"][data-feed-id="${riverFeed}"] [data-testid="feed-unread-count"]`)
  const feedBadgeText = await textOf(feedBadge)
  assert((await textOf(stripLabel)) === RIVER_FEED_TITLE, `the strip names the scoped feed (got ${JSON.stringify(await textOf(stripLabel))})`)
  assert(
    (await countNow()) === Number(feedBadgeText),
    `under a feed scope the count equals that feed's sidebar badge (strip ${JSON.stringify(await textOf(stripCount))} vs badge ${JSON.stringify(feedBadgeText)})`,
  )
  assert(
    (await textOf(strip)).replace(/\s+/g, ' ') === `${RIVER_FEED_TITLE} (${feedBadgeText})`,
    `the strip reads "<name> (n)" under a feed scope (got ${JSON.stringify((await textOf(strip)).replace(/\s+/g, ' '))})`,
  )

  // A scope at ZERO: the suffix is omitted, matching the sidebar badge's guard
  // The quiet folder holds one feed with no items at all. Its feed row is hidden
  // from the sidebar (a feed at zero drops out), but the FOLDER row survives,
  // which is what makes a zero scope reachable at all.
  await page.click(`[data-testid="folder-row"][data-folder-id="${quietFolder.id}"]`)
  await sleep(800)
  assert((await textOf(stripLabel)) === QUIET_FOLDER_NAME, `the strip names the scoped folder (got ${JSON.stringify(await textOf(stripLabel))})`)
  assert((await stripCount.count()) === 0, 'at zero unread the count element is not rendered at all, so the strip says the name and nothing else')
  assert(
    (await page.locator(`[data-testid="folder-row"][data-folder-id="${quietFolder.id}"] [data-testid="folder-unread-count"]`).count()) === 0,
    "control: the folder's own sidebar badge is absent at zero too, which is the guard the strip is matching",
  )

  // ---- back to All, to prove the strip is not stuck ------------------------
  await page.click('[data-testid="feed-row-all"]')
  await sleep(800)
  assert((await textOf(stripLabel)) === 'All', 'the strip returns to the All scope')
  assert(
    (await stripCount.count()) === 1 && (await countNow()) === sidebarAllValue,
    `the count comes BACK when the scope does (got ${JSON.stringify(await stripCount.allInnerTexts())})`,
  )

  // AC 24 — THE COUNT IS LIVE, NOT LOAD-TIME
  // WHICH MECHANISM EACH LEG EXERCISES. Three neighbouring behaviours could each
  // be mistaken for this one, so each leg names the one it drives:
  //
  //   * Leg 1 presses the row's own `mark-read` control, a MANUAL mark. A manual
  //     mark removes the row immediately (AC 22) and phase 5's selection advance
  //     runs on it. This leg measures NEITHER of those: it reads the strip's text
  //     and the sidebar badge's text, never the row count and never the
  //     selection, so the row leaving is incidental to what is asserted.
  //   * Leg 2 drives an AUTO mark, through the sheet's `next-article` advance,
  //     which marks the article being left. An auto-read row STAYS in the list
  //     and carries the in-row Undo, and that is the only literal Undo control a
  //     single row has: the swipe's Undo lives in a toast whose handler refetches
  //     the scope, and a refetch restores the count whether or not anything
  //     optimistic ever happened, so it cannot prove this AC.
  //   * Phase 6's retirement pass removes an auto-read row after a 30 second
  //     dwell, and only once its bottom edge is above the viewport top. Neither
  //     condition is reached inside leg 2, and retirement moves no count in any
  //     case.
  //
  // "OPTIMISTICALLY" IS MEASURED, NOT ASSERTED BY ADJECTIVE. Leg 1 holds the mark
  // POST open on the wire and requires the count to have already moved. Without
  // that hold, a count that was in fact reconciled from a server response would
  // pass an assertion worded "decrements", which is the assertion shape this epic
  // keeps catching.
  await page.waitForSelector('[data-testid="unread-item"]', { timeout: 20_000 })
  // A value that only survives if the DOCUMENT does. AC 24's "with no reload" is
  // otherwise unfalsifiable from outside: a reload that landed on the same URL
  // with the same counts looks identical to no reload at all.
  await page.evaluate(() => {
    window.__ribbonReloadSentinel = 'alive'
  })
  let mainFrameNavigations = 0
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) mainFrameNavigations += 1
  })
  const urlBefore = page.url()

  // ⚠ `route.continue()` DOES NOT WAIT FOR A RESPONSE. A route handler tells you
  // a request was MADE and nothing more, so the completion is watched on its own
  // axis, through `requestfinished`. Without that second axis the "it landed"
  // assertion below would be satisfied by a request that 500ed or never returned.
  let releaseMark = () => {}
  const markHeld = new Promise((resolve) => {
    releaseMark = resolve
  })
  let markRequestsSeen = 0
  await page.route('**/app-items/mark', async (route) => {
    markRequestsSeen += 1
    await markHeld
    await route.continue()
  })
  const markFinished = new Promise((resolve) => {
    page.on('requestfinished', (req) => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/app-items/mark') resolve(true)
    })
  })

  const beforeManual = await countNow()
  // Hover first. The row actions are revealed on hover, so a bare click is
  // intercepted by the summary paragraph underneath, which is what the other
  // `/reader` gates that press this control do.
  const manualRow = page.locator('[data-testid="unread-item"]').first()
  await manualRow.hover()
  await manualRow.locator('[data-testid="mark-read"]').click()
  // `mark`'s `apply` is synchronous, so this is a render settle and not a wait on
  // the network. The POST is still held open behind it.
  await sleep(700)

  const heldCount = await countNow()
  const heldSidebar = await sidebarNow()
  assert(markRequestsSeen === 1, `AC 24 precondition: the mark POST was intercepted and is being HELD open (saw ${markRequestsSeen})`)
  assert(
    heldCount === beforeManual - 1,
    `AC 24: marking a row read decrements the ribbon count while the mark request is still open (${beforeManual} -> ${heldCount})`,
  )
  assert(heldSidebar === heldCount, `AC 24: the sidebar badge moves with the ribbon, so the two are still ONE number (badge ${heldSidebar}, ribbon ${heldCount})`)

  releaseMark()
  const landed = await Promise.race([markFinished, sleep(15_000).then(() => false)])
  assert(landed === true, 'AC 24: the held mark request then COMPLETED, so the decrement above was not measured against a mark that never landed')
  await page.unroute('**/app-items/mark')
  await sleep(700)

  assert(
    (await page.evaluate(() => window.__ribbonReloadSentinel)) === 'alive',
    'AC 24: no document reload happened across the mark (the in-page sentinel survived)',
  )
  assert(
    mainFrameNavigations === 0 && page.url() === urlBefore,
    `AC 24: no navigation happened across the mark (${mainFrameNavigations} main-frame navigations, url ${page.url() === urlBefore ? 'unchanged' : 'CHANGED'})`,
  )
  const settledCount = await countNow()
  assert(settledCount === beforeManual - 1, `AC 24: the decrement HOLDS once the mark settles (${settledCount})`)

  // ---- an AUTO mark, and the in-row Undo that reverses it --------------------
  const beforeAuto = await countNow()
  const autoRowId = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id', { timeout: READ_TIMEOUT })
  assert(Boolean(autoRowId), 'AC 24 precondition: the row to be auto-read has an id to find it by again')
  await page.locator('[data-testid="unread-item"]').first().locator('[data-testid="open-item"]').click()
  // `:visible` and `.first()`: the sheet renders the same pager testids in a top
  // bar and a bottom bar, and only one of the two is on screen at a time.
  const nextArticle = page.locator('[data-testid="next-article"]:visible').first()
  await nextArticle.waitFor({ state: 'visible', timeout: 20_000 })
  await nextArticle.click()
  await sleep(900)
  await page.keyboard.press('Escape')
  await sleep(900)

  const autoRow = page.locator(`[data-testid="unread-item"][data-item-id="${autoRowId}"]`)
  assert((await autoRow.count()) === 1, 'AC 24 precondition: an auto-read row STAYS in the list, which is what leaves an Undo to press')
  const afterAuto = await countNow()
  assert(afterAuto === beforeAuto - 1, `AC 24: an auto mark decrements the ribbon count as well (${beforeAuto} -> ${afterAuto})`)

  const undoControl = autoRow.locator('[data-testid="undo"]')
  await undoControl.waitFor({ state: 'visible', timeout: 10_000 })
  await undoControl.click()
  await sleep(900)
  const afterUndo = await countNow()
  const afterUndoSidebar = await sidebarNow()
  // ⚠ THE RESTORE IS ASSERTED TOGETHER WITH THE DECREMENT IT REVERSES, and that
  // is not belt-and-braces. "The count after Undo equals the count before the
  // mark" is trivially TRUE of a count that never moved at all, so a frozen
  // bootstrap value passes it. Measured: under phase 7's mutation 2 this
  // assertion, worded as the restore alone, stayed green while five of its
  // neighbours went red. Requiring the round trip makes the leg red on its own.
  assert(
    afterAuto === beforeAuto - 1 && afterUndo === beforeAuto,
    `AC 24: Undo restores the ribbon count, and the count really moved first (${beforeAuto} -> ${afterAuto} -> ${afterUndo})`,
  )
  assert(afterUndoSidebar === afterUndo, `AC 24: the sidebar badge is restored with it (badge ${afterUndoSidebar}, ribbon ${afterUndo})`)
  assert(
    (await page.evaluate(() => window.__ribbonReloadSentinel)) === 'alive' && mainFrameNavigations === 0,
    'AC 24: the whole mark-and-undo sequence ran with no reload and no navigation',
  )

} finally {
  // ⚠ IN A `finally`, NOT ON THE HAPPY PATH. A run of this gate that was killed
  // partway through once left 580 items behind, and accumulated residue has
  // slowed this database enough before that other browser gates began failing
  // in ways that read as product defects. Deleted by this run's own stamp, so a
  // concurrent lane's fixtures are never touched.
  await browser.close().catch(() => {})
  await db.collection('items').deleteMany({ guidHash: { $regex: `^gate-ribbon-${stamp}-` } })
  await db.collection('item-states').deleteMany({ user: new ObjectId(readerId) })
  await db.collection('subscriptions').deleteMany({ user: new ObjectId(readerId) })
  await db.collection('folders').deleteMany({ user: new ObjectId(readerId) })
  await db.collection('feeds').deleteMany({ _id: { $in: [riverFeed, quietFeed].map((f) => new ObjectId(f)) } })
  await db.collection('users').deleteMany({ _id: new ObjectId(readerId) })
  await mongo.close().catch(() => {})
}
if (failures > 0) {
  console.error(`gate-ribbon: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-ribbon: all assertions passed')
