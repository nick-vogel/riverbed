// Phase 2 Step 6 gate: Refresh is a READ (spec AC 11).
//
// Two claims, and the second is the one that changed:
//   1. Tapping Refresh re-reads the list and clears the dot in under 1 second at
//      the reference fixture — 30 feeds, ~1,500 items, ~500 read, warmed dev
//      server on local Mongo, median of 5 runs.
//   2. NO EXTERNAL FEED FETCH happens in that path. Until this step, Refresh fanned
//      the per-feed manual refresh across the whole scope six at a time, so a
//      50-feed scope meant 50 outbound requests to other people's servers before
//      anything appeared on screen.
//
// The no-fetch claim is asserted from BOTH sides, because each side alone is
// weak. The client side counts requests to `/app-feeds/`, which catches the
// fan-out coming back. The server side requires the background kick to have run
// and every fixture feed's `lastPolledAt` to be unchanged, which only the
// scheduled poll may write.
//
// The budget is measured IN THE PAGE, from the click to the frame after the DOM
// commit that carries the new list, via two nested rAFs. Measuring in the gate
// process instead would add Playwright's round-trip to a 1-second budget.
import { MongoClient, ObjectId } from 'mongodb'
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// The reference fixture, from AC 11. Fixed, not configurable: a budget measured
// at a smaller fixture than the one the AC names is not the AC's budget.
const FEEDS = 30
const ITEMS = 1500
const READ = 500
const BUDGET_MS = 1000
const RUNS = 5

// THE READ AXIS'S MARKER, TRANSCRIBED FROM `READ_TOAST_CLASS` IN
// `src/components/ui/sonner.tsx` RATHER THAN IMPORTED — a gate that imports the
// value it checks cannot fail when that value changes.
//
// Why this gate may not select a toast positionally any more: sonner PREPENDS
// (`[toast, ...toasts]`), so `querySelector('[data-sonner-toast]')` returns the
// NEWEST toast. Once the kick raises its own warning toasts (AC 34), the loop in
// `measureOnce` can break on a warning that landed in front of the read's toast
// and report a time of a few milliseconds. That is a FALSELY FAST PASS — the
// gate goes green while measuring the wrong element, which is why re-running it
// green is not evidence and a discriminating mutant is part of this step's gate.
const READ_TOAST = '[data-sonner-toast].riverbed-read-toast'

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
const login = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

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
  console.error('gate-refresh-read: cannot bootstrap admin')
  await mongo.close()
  process.exit(1)
}

const stamp = Date.now()
const READER_EMAIL = `gate-refresh-read-${stamp}@riverbed.test`

const browser = await chromium.launch()
const ctx = await browser.newContext()
const page = await ctx.newPage()

// Count OUTBOUND-FEED-FETCH requests specifically. The reader legitimately talks
// to `/app-reader/*`, so an unscoped request count would be noise.
const feedFetches = []
const kickRequests = []
page.on('request', (r) => {
  if (/\/app-feeds\/kick-refresh/.test(r.url())) kickRequests.push(r.url())
  else if (/\/app-feeds\/[^/]+\/refresh/.test(r.url())) feedFetches.push(r.url())
})

// How many items each list read actually carried.
//
// Without this the timing assertion is vacuous in the most embarrassing
// direction: a server that returned an EMPTY list would repaint instantly and
// sail under the budget. The list is virtualized (`@tanstack/react-virtual`), so
// only a viewport of rows ever commits to the DOM — the row count on screen
// cannot tell you the read was real. The response size can.
const readSizes = []
page.on('response', async (r) => {
  if (!r.url().includes('/app-reader/unread')) return
  try {
    const j = await r.json()
    readSizes.push(Array.isArray(j?.items) ? j.items.length : -1)
  } catch {
    readSizes.push(-1)
  }
})

const otpLogin = async (email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 25 && !otp; i += 1) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  if (!otp) throw new Error('gate-refresh-read: no OTP arrived in Mailpit')
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 20_000 })
}
await otpLogin(READER_EMAIL)

const users = await api('GET', `/users?where[email][equals]=${encodeURIComponent(READER_EMAIL)}&limit=1`, {
  token: adminToken,
})
const readerId = users.json?.docs?.[0]?.id ? String(users.json.docs[0].id) : null
assert(Boolean(readerId), 'fixture: the reader resolves to a user id')
if (!readerId) {
  await browser.close()
  await mongo.close()
  process.exit(1)
}

// The reference fixture
const feedIds = []
for (let i = 0; i < FEEDS; i += 1) {
  const url = `https://refread.test/${stamp}-${i}.xml`
  const r = await api('POST', '/feeds', { token: adminToken, body: { title: `refread-${stamp}-${i}`, url, canonicalUrl: url } })
  if (r.json?.doc?.id) feedIds.push(String(r.json.doc.id))
}
assert(feedIds.length === FEEDS, `fixture: ${feedIds.length} feeds created (expected ${FEEDS})`)

let subs = 0
for (const id of feedIds) {
  const r = await api('POST', '/subscriptions', { token: adminToken, body: { user: readerId, feed: id } })
  if (r.status < 400) subs += 1
}
assert(subs === FEEDS, `fixture: reader subscribed to ${subs} feeds (expected ${FEEDS})`)

const base = Date.now() - 60 * 86_400_000
const itemDocs = Array.from({ length: ITEMS }, (_, i) => ({
  feed: new ObjectId(feedIds[i % FEEDS]),
  guidHash: `refread-${stamp}-${i}`,
  title: `Reference item ${i}`,
  url: `https://refread.test/${stamp}/${i}`,
  publishedAt: new Date(base + i * 60_000),
  createdAt: new Date(base + i * 60_000),
  updatedAt: new Date(base + i * 60_000),
  extractionStatus: 'none',
}))
const inserted = await db.collection('items').insertMany(itemDocs)
const itemIds = Object.values(inserted.insertedIds)
assert(itemIds.length === ITEMS, `fixture: ${itemIds.length} items seeded (expected ${ITEMS})`)

// ~500 read, so the unread query has real read-state to exclude — the expensive
// half of `computeUnreadSummary` and the reason the budget is not trivially met.
const readStates = itemIds.slice(0, READ).map((id) => ({
  user: new ObjectId(readerId),
  item: id,
  readAt: new Date(),
  createdAt: new Date(),
  updatedAt: new Date(),
}))
await db.collection('item-states').insertMany(readStates)
const readCount = await db.collection('item-states').countDocuments({ user: new ObjectId(readerId), readAt: { $ne: null } })
assert(readCount === READ, `fixture: ${readCount} items marked read (expected ${READ})`)

if (feedIds.length !== FEEDS || itemIds.length !== ITEMS || readCount !== READ) {
  console.error('gate-refresh-read: the reference fixture is not the reference fixture; the budget below would be meaningless')
  await browser.close()
  await mongo.close()
  process.exit(1)
}

// Warm, then measure
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(1500)

const refreshBtn = page.getByTestId('refresh-scope')
const present = await refreshBtn.isVisible()
assert(present, 'the Refresh control is present')
if (!present) {
  await browser.close()
  await mongo.close()
  process.exit(1)
}

const listed = await page.locator('[data-testid="unread-item"]').count()
assert(listed > 0, `the reference fixture is on screen (${listed} rows of ${ITEMS - READ} unread)`)

const feedFieldsBefore = await db
  .collection('feeds')
  .find({ _id: { $in: feedIds.map((f) => new ObjectId(f)) } }, { projection: { lastPolledAt: 1 } })
  .sort({ _id: 1 })
  .toArray()

// One warm-up tap that is NOT measured: the first read after load pays for
// connection setup and Payload's first-query overhead, which is not what a
// reader experiences on a tap mid-session.
await refreshBtn.click()
await page.waitForFunction(() => !document.querySelector('[data-testid="refresh-scope"]')?.hasAttribute('disabled'), undefined, {
  timeout: 30_000,
})
// Wait for the warm-up's SUCCESS TOAST to leave the DOM, not just for the button
// to re-enable. `measureOnce` settles on the first non-loading toast it finds, so
// a leftover success toast from the warm-up (duration 3000) makes the next run
// short-circuit and report a time that is not a measurement. A review spotted
// this in the recorded timings: run 1 was consistently about half the others.
//
// Scoped to the READ's toast, like the measurement itself. Waiting on any toast
// would wait on the kick's warnings too — which are raised on their own clock,
// outlive this window, and would time out here into a swallowed `.catch()`,
// leaving the very leftover-toast condition this line exists to rule out.
await page.waitForFunction((sel) => !document.querySelector(sel), READ_TOAST, { timeout: 15_000 }).catch(() => {})
await sleep(500)

// Returns `{ ms, marked }` rather than a bare number: `marked` is the in-page
// proof that the element this settled on is the READ's toast and not whatever
// landed most recently. Asserted per run below, so a regression to a positional
// selector fails loudly instead of quietly reporting a faster median.
const measureOnce = () =>
  page.evaluate(async (sel) => {
    const btn = document.querySelector('[data-testid="refresh-scope"]')
    if (!btn) return { ms: -1, marked: false }
    const t0 = performance.now()
    btn.click()
    // Settled = the loading toast has resolved, which happens in the same commit
    // as the new item list, so waiting on it waits on the read being applied.
    const deadline = t0 + 20_000
    let settled = null
    for (;;) {
      const toast = document.querySelector(sel)
      if (toast && toast.getAttribute('data-type') !== 'loading') {
        settled = toast
        break
      }
      if (performance.now() > deadline) return { ms: -1, marked: false }
      await new Promise((r) => setTimeout(r, 5))
    }
    // Two nested rAFs: the first fires before the paint of the commit we are
    // waiting on, the second after it. One alone would report a time before the
    // user could actually see anything.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    // Read back from the element that was actually measured. Re-querying here
    // would prove nothing: it could match a DIFFERENT toast that arrived during
    // the two frames above, which is precisely the confusion being ruled out.
    return { ms: performance.now() - t0, marked: settled.classList.contains('riverbed-read-toast') }
  }, READ_TOAST)

const timings = []
for (let i = 0; i < RUNS; i += 1) {
  // Every run starts from a toast-free DOM, asserted rather than slept toward:
  // `measureOnce` settles on the first non-loading toast, so a survivor from the
  // previous run makes the next timing meaningless. A fixed sleep was doing this
  // by luck and got run 1 wrong.
  // Scoped to the read's toast for the same reason as the warm-up wait above.
  await page.waitForFunction((sel) => !document.querySelector(sel), READ_TOAST, { timeout: 15_000 }).catch(() => {})
  const { ms, marked } = await measureOnce()
  // Per run, not once at the end: a single unmarked run means that timing was
  // taken off the wrong element, and averaging it into the median would hide it.
  assert(marked, `run ${i + 1} measured the READ's toast (carries the read marker)`)
  timings.push(ms)
  await sleep(3600)
}
const valid = timings.filter((t) => t >= 0).sort((a, b) => a - b)
const median = valid.length ? valid[Math.floor(valid.length / 2)] : -1
console.log(`timings (ms): ${timings.map((t) => Math.round(t)).join(', ')}  → median ${Math.round(median)}`)

assert(valid.length === RUNS, `all ${RUNS} measured runs completed (${valid.length}/${RUNS})`)

// The budget only means something if the read it measures is the real one. The
// river is capped at 500, so a healthy read of this fixture returns 500 items.
const measuredReads = readSizes.slice(-RUNS)
console.log(`items per measured read: ${measuredReads.join(', ')}`)
assert(
  measuredReads.length === RUNS && measuredReads.every((n) => n >= 400),
  `each measured tap re-read a full list rather than an empty one (${measuredReads.join(', ') || 'none captured'})`,
)
assert(median >= 0 && median < BUDGET_MS, `AC 11: the re-read and repaint complete in under ${BUDGET_MS}ms (median ${Math.round(median)}ms of ${RUNS} runs)`)

// Zero outbound feed fetches, from both sides
assert(feedFetches.length === 0, `AC 11: the client issued no per-feed refresh request (${feedFetches.length})`)

// UPDATED BY PHASE 3, and the AC it serves is unchanged — read this before
// concluding the assertion was loosened.
//
// AC 11 requires "no external feed fetch IN THAT PATH", the path being the tap's
// re-read. Phase 2 satisfied that by making Refresh a pure read that fetched
// nothing, ever, so a blanket "these feed docs are byte-identical afterwards"
// was an exact statement of it. Phase 3 deliberately reintroduces fetching —
// OFF the read path, as a background kick — so that blanket form now conflates
// "in the read's path" with "at any point during this gate" and fails on
// behaviour the spec asks for.
//
// What still has teeth, and is asserted instead:
//
//   * exactly ONE kick request per tap, and zero per-feed requests — this is the
//     no-fan-out property AC 11 actually cares about, and it is stronger than
//     the old assertion on that point (the old one could not tell one kick from
//     none at all);
//   * `lastPolledAt` byte-unchanged — the SCHEDULED poller's field, which the
//     manual path must never write (AC 15, v1 AC 32). A kick that took the
//     `scheduled` source would corrupt the cron-liveness signal, and this is
//     what catches it;
//   * the sub-second median above, at a 30-feed scope, which no synchronous
//     fetch of 30 feeds could ever meet — that is what proves the fetch is not
//     on the measured path.
//
// `lastManualRefreshAt`, `etag`, `lastModified` and `updatedAt` now legitimately
// move, because the kick genuinely fetches. That is the feature.
// RUNS measured taps plus the one unmeasured warm-up tap above. Pinned to the
// exact count rather than a floor: "at least one" would pass a fan-out, which is
// the whole property being asserted.
const EXPECTED_TAPS = RUNS + 1
assert(
  kickRequests.length === EXPECTED_TAPS,
  `AC 11/20: each tap issued exactly ONE kick and no fan-out (${kickRequests.length} kicks across ${EXPECTED_TAPS} taps)`,
)

// The kick has to have RUN before "it never wrote lastPolledAt" says anything.
// `lastManualRefreshAt` is what the manual path writes, and the job runs in the
// background, so wait for it.
const manuallyRefreshed = () =>
  db.collection('feeds').countDocuments({ _id: { $in: feedIds.map((f) => new ObjectId(f)) }, lastManualRefreshAt: { $ne: null } })
let refreshed = await manuallyRefreshed()
for (let i = 0; i < 60 && refreshed < FEEDS; i += 1) {
  await sleep(500)
  refreshed = await manuallyRefreshed()
}
assert(refreshed === FEEDS, `the kick ran: it stamped lastManualRefreshAt on every fixture feed (${refreshed} of ${FEEDS})`)

const feedFieldsAfter = await db
  .collection('feeds')
  .find({ _id: { $in: feedIds.map((f) => new ObjectId(f)) } }, { projection: { lastPolledAt: 1 } })
  .sort({ _id: 1 })
  .toArray()
const polledBefore = feedFieldsBefore.map((f) => ({ _id: f._id, lastPolledAt: f.lastPolledAt ?? null }))
const polledAfter = feedFieldsAfter.map((f) => ({ _id: f._id, lastPolledAt: f.lastPolledAt ?? null }))
assert(
  JSON.stringify(polledBefore) === JSON.stringify(polledAfter),
  "AC 15: the kick never wrote lastPolledAt — the scheduled poller's cron-liveness signal is untouched by a manual path",
)

// And the read still did its job: the item count did not change under a refresh
// whose read path fetches nothing, so "no fetch" is not being met by doing nothing
// at all.
const listedAfter = await page.locator('[data-testid="unread-item"]').count()
assert(listedAfter === listed, `the list is intact after ${RUNS} refreshes (${listedAfter} rows, was ${listed})`)

// THE MEASUREMENT IS DISCRIMINATING — a competing toast cannot be taken for the
// read's (AC 34 put a warning toast on this same surface, 2026-08-02)
//
// EVERYTHING ABOVE CAN PASS WHILE MEASURING THE WRONG ELEMENT, and it would pass
// FASTER. That is why re-running this gate green is not evidence that the AC 34
// amendment left it intact, and why this block exists.
//
// LAST, DELIBERATELY. It taps `Mark all read`, which empties the scope and
// issues a kick of its own — so every assertion above would be perturbed by it.
// An earlier draft placed it before them and reported three failures that were
// its own side effects rather than defects.
//
// THE READ IS HELD OPEN, or a fast one decides the result. Sonner PREPENDS, so the
// read's own loading toast lands in FRONT of anything raised before the tap, and a
// competitor has to arrive after that toast exists and before it settles.
// `Mark all read` raises one, and is real product behaviour rather than an injected
// fixture. This block used to tap it 40ms in and hope: a read that settled in about
// 100ms could beat it, and the staging then failed with nothing wrong. The answer to
// the list read now waits until the positional loop has settled.
//
// Both loops run against the same DOM in the same pass, so the comparison is not
// across two runs with different timing.
const discrimination = await page.evaluate(async (readSel) => {
  const btn = document.querySelector('[data-testid="refresh-scope"]')
  const markAll = document.querySelector('[data-testid="mark-all-read"]')
  if (!btn || !markAll) return { ok: false, reason: 'controls missing' }

  const settles = async (sel, t0) => {
    const deadline = t0 + 20_000
    for (;;) {
      const t = document.querySelector(sel)
      if (t && t.getAttribute('data-type') !== 'loading') {
        return { ms: performance.now() - t0, marked: t.classList.contains('riverbed-read-toast') }
      }
      if (performance.now() > deadline) return { ms: -1, marked: false }
      await new Promise((r) => setTimeout(r, 5))
    }
  }

  const until = async (ready) => {
    const deadline = performance.now() + 20_000
    while (!ready() && performance.now() < deadline) await new Promise((r) => setTimeout(r, 5))
    return ready()
  }

  // In the page and not with `page.route`: the reader's service worker sends requests
  // from its own thread, where a route does not see them.
  let release
  const released = new Promise((r) => (release = r))
  let held = 0
  const realFetch = window.fetch
  window.fetch = async (...args) => {
    const res = await realFetch(...args)
    if (new URL(args[0]?.url ?? args[0], location.href).pathname !== '/app-reader/unread') return res
    held += 1
    await released
    return res
  }

  try {
    const t0 = performance.now()
    btn.click()
    const loading = await until(() => document.querySelector('[data-sonner-toast][data-type="loading"]'))
    if (!loading || !(await until(() => held > 0))) return { ok: false, reason: 'the list read was not held open' }
    markAll.click()

    // What a POSITIONAL selector settles on, and what the MARKED one does, from
    // the same click.
    const positional = await settles('[data-sonner-toast]', t0)
    release()
    // Uses the gate's OWN constant, not a literal: that is what makes a mutant
    // reverting `READ_TOAST` to a positional selector red this case, instead of
    // it passing on a hardcoded string while the real measurement above regressed.
    const marked = await settles(readSel, t0)
    return { ok: true, positional, marked }
  } finally {
    release()
    window.fetch = realFetch
  }
}, READ_TOAST)

assert(discrimination.ok, `discrimination case ran (${discrimination.reason ?? 'ok'})`)
if (discrimination.ok) {
  const { positional, marked } = discrimination
  console.log(`discrimination: positional settled at ${Math.round(positional.ms)}ms (marked=${positional.marked}), marked selector at ${Math.round(marked.ms)}ms`)
  // The staging is real: a positional selector stops on something that is NOT
  // the read's toast. If this ever fails, the case proved nothing and the two
  // assertions below are vacuous rather than passing.
  assert(!positional.marked, 'staging: a positional selector settles on a NON-read toast, so the falsely-fast path is reachable')
  // ...and it stops EARLY, which is the shape of the defect: green, and wrong.
  assert(
    positional.ms >= 0 && marked.ms > positional.ms,
    `the positional selector reports a FASTER time than the real read (${Math.round(positional.ms)}ms vs ${Math.round(marked.ms)}ms)`,
  )
  // The marked selector is unfooled: it waited for the read itself.
  assert(marked.marked, 'the marked selector settled on the READ\'s toast despite a newer toast in front of it')
}

await browser.close()

// Clean up the reference fixture. 30 feeds, 1,500 items and 500 item-states per
// run is far too much to leave behind: accumulated residue slowed the dev
// database enough that other browser gates began failing in ways that read as
// product defects. Deleted by this run's own stamp, so a concurrent lane's
// fixtures are never touched.
await db.collection('items').deleteMany({ guidHash: { $regex: `^refread-${stamp}-` } })
await db.collection('item-states').deleteMany({ user: new ObjectId(readerId) })
await db.collection('subscriptions').deleteMany({ user: new ObjectId(readerId) })
await db.collection('feeds').deleteMany({ _id: { $in: feedIds.map((f) => new ObjectId(f)) } })
await db.collection('users').deleteMany({ _id: new ObjectId(readerId) })

await mongo.close()
console.log(`\n${failures} failure(s)`)
process.exit(failures > 0 ? 1 : 0)
