// Phase 3, Step 4 gate: A REFRESH THAT CANNOT FETCH SAYS WHY (AC 16a).
//
// Phase 2 excluded Reddit feeds from BOTH interactive refresh paths. This is the
// user-facing half of that: without it, tapping Refresh on a subreddit spins,
// reports "Nothing new", and looks broken — so the user taps it again.
//
// BOTH SURFACES ARE ASSERTED, and that is the entire reason this gate exists as
// one script rather than two. A message on only one of them leaves the other
// silently dead, which is exactly the shape of the defect being closed:
//
//   1. the reader's scope Refresh, on an all-Reddit scope;
//   2. the per-feed Refresh button in Manage feeds.
//
// THE NEGATIVE ASSERTIONS ARE THE LOAD-BEARING ONES:
//
//   * a MIXED scope must NOT show the notice. A mixed scope really does fetch
//     its non-Reddit feeds, so claiming nothing was fetched would be false. This
//     is also what proves the reader's check is `every`, not `some`.
//   * "Refresh did not complete." must be ABSENT in Manage feeds. Phase 2's
//     endpoint returns `ok: true` for a Reddit feed, so `setError` must not
//     fire; if the panel ever starts treating a deliberate non-fetch as a
//     failure, this is what catches it.
//
// WHAT THIS GATE DELIBERATELY DOES NOT ASSERT: whether the server actually
// issued an outbound request. That is not observable from a browser, and Phase
// 2's unit tests already own it. Asserting rendered copy only is the honest
// scope for a browser gate, not a gap.
//
// Needs a dev server and Mongo. No CRON_SECRET.
import { MongoClient } from 'mongodb'
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// Transcribed from `src/lib/feedScheduleCopy.ts`, deliberately not imported.
const REFRESH_REDDIT_NOTICE =
  'Reddit feeds update once a day on a set schedule. There is nothing new to fetch right now.'
// Transcribed from `ManageFeedsPanel.tsx`. Its ABSENCE is the assertion.
const PANEL_ERROR = 'Refresh did not complete.'
// Transcribed from `reader.tsx`'s `raiseRedditScheduleNotice` duration. Case D
// asserts it samples inside this window, so a build that simply lets the notice
// expire cannot be mistaken for one that clears it on the next tap.
const NOTICE_DURATION_MS = 5000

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
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}
const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-reddit-refresh-notice: cannot bootstrap admin. Is the dev server up?')
  process.exit(1)
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const stamp = Date.now()
const email = `gate-reddit-refresh-${stamp}@riverbed.test`

const makeFeed = async (slug, url) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: { canonicalUrl: url, url, title: `Refresh ${slug}` },
    })
  ).json?.doc?.id

const redditAId = await makeFeed('reddit-a', `https://www.reddit.com/r/gate${stamp}ra/top/.rss?t=day`)
const redditBId = await makeFeed('reddit-b', `https://www.reddit.com/r/gate${stamp}rb/top/.rss?t=day`)
// The non-Reddit feed exists so a MIXED scope can be built. Points at an
// `.invalid` TLD, so if anything ever did try to fetch it the attempt fails
// fast and locally rather than reaching a real host.
const plainId = await makeFeed('plain', `https://gate-reddit-refresh-${stamp}.invalid/feed.xml`)

assert(Boolean(redditAId && redditBId && plainId), `three fixture feeds created`)
if (!redditAId || !redditBId || !plainId) {
  console.error('gate-reddit-refresh-notice: fixture setup failed, refusing to assert against undefined ids')
  await mongo.close()
  process.exit(1)
}

// Unread items, so every feed has a sidebar row and the scope strip renders.
const mkItem = async (feed, slug) =>
  api('POST', '/items', {
    token: adminToken,
    body: {
      feed,
      guidHash: `gate-reddit-refresh-${stamp}-${slug}`,
      title: `${slug} item`,
      url: `https://gate-reddit-refresh-${stamp}-${slug}.invalid/1`,
      summary: 'fixture',
      publishedAt: '2026-08-01T00:00:00.000Z',
    },
  })
for (const [id, slug] of [
  [redditAId, 'reddit-a'],
  [redditBId, 'reddit-b'],
  [plainId, 'plain'],
]) {
  await mkItem(id, slug)
}

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()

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
if (!otp) {
  console.error('gate-reddit-refresh-notice: no OTP arrived. Is Mailpit up?')
  process.exit(1)
}
await page.fill('input[inputmode="numeric"]', otp)
await page.click('button:text-is("Sign in")')
await page.waitForURL(`${BASE}/reader`, { timeout: 15000 })

// ONLY the two Reddit feeds at first, so the ALL scope is genuinely all-Reddit.
// The non-Reddit feed is subscribed later, which is what turns the same ALL
// scope into a mixed one without changing anything else.
for (const id of [redditAId, redditBId]) {
  await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: id } })
}

const openReader = async () => {
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await sleep(1500)
}
const noticeRegion = page.locator('[data-testid="reddit-schedule-notice"]')
const bodyHas = async (text) => (await page.locator('body').innerText()).includes(text)

// ⚠ THE VISIBLE HALF, AND IT MUST NOT BE MEASURED WITH `bodyHas`.
//
// `bodyHas` reads `document.body.innerText`, which INCLUDES the `sr-only` live
// region: Tailwind's `sr-only` clips the element to 1x1 rather than removing it
// from the render tree. So a build that dropped the `toast.info(...)` call and
// kept only `setRedditScheduleNotice(...)` would still satisfy a `bodyHas`
// check, and the "it is on screen as a toast" assertion could never fail for
// the thing it names. Measured: with every sonner node deleted from the DOM,
// `bodyHas` still returned true.
//
// `[data-removed="true"]` is excluded because a dismissed toast lingers in the
// DOM while it animates out, and counting it would let an outgoing notice stand
// in for an incoming one, which is exactly the swallow this gate exists to
// catch.
const visibleNoticeToast = () =>
  page.locator('[data-sonner-toast]:not([data-removed="true"])', { hasText: REFRESH_REDDIT_NOTICE })

// SURFACE 1, CASE A — AN ALL-REDDIT SCOPE EXPLAINS ITSELF.
await openReader()
await page.locator('[data-testid="refresh-scope"]').click()
// The notice is raised AFTER the read settles, deliberately (see reader.tsx), so
// this waits past the read rather than sampling during it.
await sleep(3500)

assert((await noticeRegion.count()) === 1, 'reader/all-Reddit: the schedule notice is announced')
const readerCopy = (await noticeRegion.count()) ? (await noticeRegion.innerText()).trim() : null
assert(
  readerCopy === REFRESH_REDDIT_NOTICE,
  `reader/all-Reddit: it is the approved copy (got ${JSON.stringify(readerCopy)})`,
)
assert(
  (await visibleNoticeToast().count()) >= 1,
  'reader/all-Reddit: and it is on screen as a real toast element, not only in the live region',
)
assert(
  !(await bodyHas('Could not reach some feeds')),
  'reader/all-Reddit: the failure message is ABSENT — a deliberate non-fetch is not a failure',
)

// SURFACE 1, CASE B — A MIXED SCOPE DOES NOT.
//
// The inverse, and the assertion that proves the check is `every` rather than
// `some`. Subscribing one non-Reddit feed is the only thing that changes.
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: plainId } })
await openReader()
await page.locator('[data-testid="refresh-scope"]').click()
await sleep(3500)

assert(
  (await noticeRegion.count()) === 0,
  'reader/mixed: NO schedule notice — a mixed scope really does fetch its non-Reddit feeds',
)
assert(
  !(await bodyHas(REFRESH_REDDIT_NOTICE)),
  'reader/mixed: and the copy is nowhere on screen either',
)

// SURFACE 1, CASE C — A SINGLE REDDIT FEED SCOPE still explains itself, even
// while a non-Reddit feed is subscribed. Scope, not account.
await openReader()
const sidebarRow = (id) => page.locator(`[data-testid="feed-row"][data-feed-id="${id}"]`)
const toggles = page.locator('[data-testid="folder-toggle"]')
for (let i = 0; i < (await toggles.count()); i++) {
  const t = toggles.nth(i)
  if ((await t.getAttribute('aria-expanded')) === 'false') await t.click().catch(() => {})
}
await sleep(400)
assert((await sidebarRow(redditAId).count()) > 0, 'precondition: the Reddit feed has a sidebar row')
await sidebarRow(redditAId).click()
await sleep(900)
await page.locator('[data-testid="refresh-scope"]').click()
await sleep(3500)
assert(
  (await noticeRegion.count()) === 1,
  'reader/single Reddit feed: the notice is scoped to the VIEW, not to the account',
)

// SURFACE 1, CASE D — THE NOTICE DOES NOT OUTLIVE THE TAP THAT RAISED IT.
//
// Regression guard (review round 1). The notice stands for 5 seconds. Within
// that window the user can leave the Reddit scope and refresh something else,
// and the live region would keep announcing "there is nothing new to fetch"
// beside the new read's result, about a scope they have already left. That is
// the same rule `clearKickStatusForTap` states for the failure channel.
//
// Deliberately does NOT wait out the toast: the whole point is what happens
// INSIDE the window, so a sleep long enough to let it auto-close would make
// this pass against the defect.
await openReader()
await sidebarRow(redditAId).click()
await sleep(900)
await page.locator('[data-testid="refresh-scope"]').click()

// POLLED, not slept for, and the raise instant is RECORDED. The first version
// of this case used fixed sleeps totalling more than the notice's own lifetime,
// so the notice auto-closed on its own and the case passed against a build with
// the fix reverted. Caught by mutation testing, which is the only reason this
// comment exists.
let raisedAt = null
for (let i = 0; i < 60 && raisedAt === null; i++) {
  if ((await noticeRegion.count()) === 1) raisedAt = Date.now()
  else await sleep(100)
}
assert(raisedAt !== null, 'precondition: the notice is standing after a Reddit-scope refresh')

await sidebarRow(plainId).click()
await sleep(300)
await page.locator('[data-testid="refresh-scope"]').click()
// The clear is the tap's FIRST synchronous step, so a short settle is enough.
await sleep(400)

// THE GUARD THAT KEEPS THIS CASE HONEST. If the sample lands after the notice
// would have expired anyway, the assertion below proves nothing — it passes on
// a build that never clears. Asserting the window is still open turns that
// silent degradation into a failure.
const sinceRaise = raisedAt === null ? Infinity : Date.now() - raisedAt
assert(
  sinceRaise < NOTICE_DURATION_MS - 1000,
  `sampled INSIDE the notice's own ${NOTICE_DURATION_MS}ms window (${sinceRaise}ms since it was raised) — outside it, this case would pass by expiry rather than by the fix`,
)
assert(
  (await noticeRegion.count()) === 0,
  'the standing notice is cleared by the next tap — it described the scope the user just left',
)
assert((await visibleNoticeToast().count()) === 0, 'and the visible notice is gone with it')

// SURFACE 1, CASE D2 — THE SECOND TAP STILL EXPLAINS ITSELF.
//
// Regression guard (review round 2), and the case whose absence let a blocking
// defect through round 1. The tap clears this channel and re-raises it about
// 100ms later. On a CONSTANT toast id that re-raise lands inside sonner's
// removal window, takes `create`'s already-exists branch, inherits
// `delete: true` and never renders — silently, no error. Measured then: 8 of 8
// second taps showed neither toast nor live region.
//
// This is precisely the scenario AC 16a exists for. This gate's own header says
// the untreated behaviour is "it spins, reports 'Nothing new', and looks broken,
// so the user taps it again" — so the SECOND tap is the one that matters most,
// and nothing was covering it.
//
// ⚠ NO `openReader()` ANYWHERE IN THIS CASE. A reload destroys sonner's state,
// which is exactly what hid the defect from cases A, C and E. The two taps must
// happen on one continuously-live page.
await openReader()
await sidebarRow(redditAId).click()
await sleep(900)

const tapAndAwaitNotice = async (label) => {
  await page.locator('[data-testid="refresh-scope"]').click()
  for (let i = 0; i < 60; i++) {
    if ((await noticeRegion.count()) === 1) return true
    await sleep(100)
  }
  console.error(`   (${label}: no notice within 6s)`)
  return false
}

assert(await tapAndAwaitNotice('tap 1'), 'double tap: the FIRST tap raises the notice')
// Deliberately short, so the second tap lands while the first notice is still
// standing. That overlap IS the defect's trigger; waiting it out would test
// nothing.
await sleep(700)
assert(
  await tapAndAwaitNotice('tap 2'),
  'double tap: the SECOND tap raises it again with no reload — a constant toast id makes this vanish silently',
)
// The visible toast too, not only the live region: the swallow killed both, and
// asserting one alone would half-cover the regression.
assert(
  (await visibleNoticeToast().count()) >= 1,
  'double tap: and the second notice is a real toast element on screen, not just announced',
)

// SURFACE 1, CASE E — SCOPE COMPOSITION IS READ AFTER THE READ, NOT BEFORE.
//
// Regression guard (review round 1). The check runs after `await loadUnread()`,
// so reading the render-time `folders` closure meant acting on the PRE-read
// scope. Here the non-Reddit feed is unsubscribed OUT OF BAND (through the API,
// with no page reload), exactly as a second tab would do it, so the page's
// React state still lists it while the server no longer does.
//
// The tap's own read returns an all-Reddit scope. A build reading the stale
// closure says "mixed", stays silent, and the user gets a refresh that fetched
// nothing with no explanation, which is the defect AC 16a exists to close.
const subsForPlain = await (await ctx.request.get(`${BASE}/api/subscriptions?limit=50&depth=1`)).json()
const plainSub = (subsForPlain?.docs ?? []).find((s) => String(s.feed?.id ?? s.feed) === String(plainId))
assert(Boolean(plainSub), 'precondition: the non-Reddit subscription is there to remove')

await openReader()
// All scope, which at this moment genuinely is mixed on the client.
await sleep(600)
const delRes = await ctx.request.delete(`${BASE}/api/subscriptions/${plainSub.id}`)
assert(delRes.ok(), `the non-Reddit feed is unsubscribed out of band (${delRes.status()})`)

// No reload: the page's `folders` still holds the removed feed. Only the read
// this tap performs will learn otherwise.
await page.locator('[data-testid="refresh-scope"]').click()
await sleep(3500)
assert(
  (await noticeRegion.count()) === 1,
  'the scope is judged from the read that just landed, not the stale pre-tap closure',
)

// Put it back: Surface 2's inverse case below refreshes this very feed, and
// leaving it unsubscribed would make that case fail for an unrelated reason.
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: plainId } })

// SURFACE 3 — THE SIDEBAR ROW MENU'S "Refresh now".
//
// Regression guard (review round 3). AC 16a enumerates two surfaces and this is
// a third, but it earns a case because a fix in round 2 made it WORSE than it
// started: adding the schedule-channel clear to `kickRefresh` turned this into
// the one refresh control that could dismiss the notice and never raise one, so
// refreshing a Reddit feed here silently removed the explanation instead of
// showing it.
//
// Both directions, because the clear must survive for a non-Reddit feed: that
// half was itself a round-2 fix, and dropping it to satisfy this case would
// just trade one defect for the other.
// RETURNS a boolean rather than throwing. A bare `.click()` on a selector that
// does not match waits 30s and then throws an UNCAUGHT error, which kills the
// whole run with every later assertion unexercised — output that reads like a
// short pass rather than a broken gate. `gate-feed-health` documents this exact
// trap, and the first version of this helper walked straight into it with a
// wrong selector.
const rowMenuRefresh = async (feedId, title, { reload = true } = {}) => {
  if (reload) await openReader()
  const toggles = page.locator('[data-testid="folder-toggle"]')
  for (let i = 0; i < (await toggles.count()); i++) {
    const t = toggles.nth(i)
    if ((await t.getAttribute('aria-expanded')) === 'false') await t.click().catch(() => {})
  }
  await sleep(400)

  const row = sidebarRow(feedId)
  if ((await row.count()) === 0) return false

  // ⚠ THE TRIGGER IS A SIBLING OF THE ROW, NOT A CHILD. `[data-testid="feed-row"]`
  // is itself a <button> that closes before the DropdownMenu, so
  // `row.locator('[data-testid="feed-row-menu-trigger"]')` matches nothing and
  // the first version of this helper timed out against a perfectly good build.
  // The trigger carries a per-feed `aria-label` ("Manage <feed title>"), which
  // is the only selector that identifies ONE row's kebab from outside it.
  //
  // Hovering the row first: the kebab is `opacity-0` until `group-hover/feed`.
  await row.hover().catch(() => {})
  const trigger = page.getByLabel(`Manage ${title}`).first()
  if ((await trigger.count()) === 0) return false
  await trigger.click({ timeout: 8000 }).catch(() => {})

  const item = page.locator('[data-testid="refresh-feed-row"]').first()
  try {
    await item.waitFor({ state: 'visible', timeout: 8000 })
  } catch {
    return false
  }
  // The LAST failure mode that could return true. Every other one above returns
  // false and reds the precondition, but a silently swallowed click here would
  // let the non-Reddit leg's "no notice" assertion pass vacuously: no notice
  // because nothing was ever clicked. Low risk (the element has already passed
  // `waitFor({ state: 'visible' })` one line up) and one line to remove.
  try {
    await item.click()
  } catch {
    return false
  }
  return true
}

assert(await rowMenuRefresh(redditAId, 'Refresh reddit-a'), 'precondition: the Reddit feed row menu opened and Refresh now was clicked')
const rowRaisedAt = Date.now()
await sleep(1500)
assert(
  (await noticeRegion.count()) === 1,
  'row menu/Reddit: refreshing a Reddit feed from the sidebar EXPLAINS itself rather than going quiet',
)
assert(
  (await visibleNoticeToast().count()) >= 1,
  'row menu/Reddit: and it is a real toast on screen',
)

// ⚠ NO RELOAD, and inside the notice's own window. The Reddit notice above is still
// standing here, which is the only state in which this path's clear has anything
// to do.
assert(
  await rowMenuRefresh(plainId, 'Refresh plain', { reload: false }),
  'precondition: the non-Reddit feed row menu opened and Refresh now was clicked',
)
await sleep(400)
const sinceRowRaise = Date.now() - rowRaisedAt
assert(
  sinceRowRaise < NOTICE_DURATION_MS - 1000,
  `row menu/non-Reddit: sampled INSIDE the notice's own ${NOTICE_DURATION_MS}ms window (${sinceRowRaise}ms since it was raised)`,
)
assert(
  (await noticeRegion.count()) === 0,
  'row menu/non-Reddit: the standing notice is cleared, because that feed really is being fetched',
)
assert((await visibleNoticeToast().count()) === 0, 'row menu/non-Reddit: and the visible notice is gone with it')

// SURFACE 2 — THE PER-FEED REFRESH IN MANAGE FEEDS.
await openReader()
await page.locator('[data-testid="manage-feeds-link"]').first().click()
await sleep(1800)

const panelNotice = page.locator('[data-testid="manage-refresh-notice"]')
const panelRow = (id) => page.locator(`[data-testid="sub-row"][data-feed-id="${id}"]`)
assert((await panelRow(redditAId).count()) > 0, 'precondition: Manage feeds lists the Reddit feed')

await panelRow(redditAId).locator('[data-testid="refresh-feed"]').click()
await sleep(2500)

assert((await panelNotice.count()) === 1, 'manage feeds/Reddit: the schedule notice is shown')
const panelCopy = (await panelNotice.count()) ? (await panelNotice.innerText()).trim() : null
assert(
  panelCopy === REFRESH_REDDIT_NOTICE,
  `manage feeds/Reddit: it is the SAME approved copy as the reader (got ${JSON.stringify(panelCopy)})`,
)
assert(
  panelCopy === readerCopy,
  'the two surfaces render one identical string — the shared constant is doing its job',
)
// THE LOAD-BEARING NEGATIVE. Phase 2 returns ok:true, so setError must not fire.
assert(!(await bodyHas(PANEL_ERROR)), `manage feeds/Reddit: "${PANEL_ERROR}" is ABSENT`)

// SURFACE 2, THE INVERSE — a NON-Reddit feed's Refresh shows no notice.
await page.reload({ waitUntil: 'networkidle' })
await sleep(1500)
await page.locator('[data-testid="manage-feeds-link"]').first().click()
await sleep(1800)
assert((await panelNotice.count()) === 0, 'precondition: no notice is standing before the non-Reddit refresh')
await panelRow(plainId).locator('[data-testid="refresh-feed"]').click()
await sleep(3000)
assert(
  (await panelNotice.count()) === 0,
  'manage feeds/non-Reddit: NO schedule notice — the notice is not drawn on every refresh',
)

await ctx.close()
await browser.close()
await mongo.close()

console.log(failures === 0 ? '\ngate-reddit-refresh-notice: PASS' : `\ngate-reddit-refresh-notice: ${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
