// Phase 2 (reader-v2) Step 6 gate: the scoped Refresh + Mark-all UI (AC 17).
// Mark-all is the immediate-with-undo variant: it clears the current scope
// right away (items gone, badge -> 0) and shows a 6-second Undo toast; Undo
// restores the batch. Refresh reflects completion via the refresh note. Runs
// against the browser so the client wiring (optimistic clear, sonner undo,
// scoped fan-out) is exercised, not just the endpoint.
import { chromium } from 'playwright'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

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
  console.error('gate-mark-all: cannot bootstrap admin')
  process.exit(1)
}

{
  const { MongoClient } = await import('mongodb')
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const stamp = Date.now()
// Registered HERE, not at the end: a gate that throws must still clean up,
// and that is the run you repeat while debugging.
const cleanupRun = onExitCleanupFixtures({ feeds: new RegExp(`gate-markall-${stamp}`), users: new RegExp(`gate-markall-${stamp}`) })

const feedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `gate-markall-${stamp}.invalid/f`, url: `https://gate-markall-${stamp}.invalid/f`, title: 'Mark-All Outlet' },
  })
).json?.doc?.id
const N = 4
for (let i = 0; i < N; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `gate-markall-${stamp}-${i}`,
      title: `Mark-all fixture ${i}`,
      url: `https://gate-markall-${stamp}.invalid/${i}`,
      summary: `Fixture ${i}.`,
      publishedAt: `2026-05-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
    },
  })
}
assert(Boolean(feedId), 'admin fixture feed + items created')

const otpLogin = async (page, email) => {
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
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const browser = await chromium.launch({ headless: true })
// `serviceWorkers: 'block'` added in phase 6, and it is LOAD-BEARING rather than
// hygiene: the reader registers a service worker, a service worker proxies the
// page's `fetch`, and so `page.route` never fires without it. The second-tap
// block below holds a read open through `page.route`, and on the first run the
// interception silently did not happen — caught only because that block asserts
// the hold occurred rather than trusting that registering it was enough.
// Matches gate-manage-feeds and gate-kick-outcome-latency.
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
await otpLogin(page, `gate-markall-${stamp}@riverbed.test`)
// Triage so nothing auto-marks while we test.
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId, mode: 'triage' } })
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(700)

const allBadge = async () => ((await page.locator('[data-testid="all-unread-count"]').count()) ? (await page.locator('[data-testid="all-unread-count"]').innerText()).trim() : '0')
const listCount = () => page.locator('[data-testid="unread-item"]').count()

assert((await listCount()) === N, `all ${N} items visible before mark-all (${await listCount()})`)
assert((await allBadge()) === String(N), `All badge is ${N} before mark-all (${await allBadge()})`)

// ---- Mark all read (immediate): scope clears now + undo toast appears ----
await page.click('[data-testid="mark-all-read"]')
await sleep(500)
assert((await listCount()) === 0, `mark-all cleared the list immediately (${await listCount()})`)
assert((await allBadge()) === '0', `All badge dropped to 0 immediately (${await allBadge()})`)
const undoBtn = page.locator('button:has-text("Undo")')
assert((await undoBtn.count()) >= 1, 'an Undo affordance is shown after mark-all')

// ---- Undo restores the batch ----
await undoBtn.first().click()
await sleep(900)
assert((await listCount()) === N, `Undo restored all ${N} items (${await listCount()})`)
assert((await allBadge()) === String(N), `All badge restored to ${N} after Undo (${await allBadge()})`)

// ---- Refresh reflects completion ----
//
// CORRECTED BY PHASE 3, and the correction is the point. This used to wait for
// the literal text "Up to date", which passed only because Refresh was a pure
// read that never fetched anything. This fixture's feed is seeded at a
// `.invalid` domain — a guaranteed DNS failure — so now that the tap really does
// fetch in the background, "Up to date" would be a LIE about a feed that could
// not be reached. The honest outcome is `failed`, surfaced as "Could not reach
// some feeds".
//
// The old form also asserted `true`, recording a pass no matter what; the only
// real check was the `waitFor` throwing, which crashes the gate instead of
// failing an assertion. Both halves are real assertions now.
await page.click('[data-testid="refresh-scope"]')

// SAMPLED BY PRESENCE, AND CAPTURED THE MOMENT IT LANDS. Two reasons this is no
// longer a `waitFor()` followed by a separate `textContent()`:
//
//   1. The outcome now lives in an `sr-only` live region — the visible render is
//      a WARNING TOAST since 2026-08-02, and was the Refresh button's own label
//      before that — and `waitFor()` defaults to the VISIBLE state. Whether a 1px
//      clipped element counts as visible is a Playwright implementation detail,
//      and a gate that turns on it is asserting on screen-reader geometry by
//      accident.
//   2. It is TRANSIENT: the failure label clears itself a few seconds after it
//      settles, so waiting for terminal and THEN reading the text in a second
//      round trip races that timer, and losing yields null — which reads as "the
//      app reported nothing" rather than "the gate looked too late".
//
//      ⚠ THIS NOTE HAS BEEN WRONG TWICE, IN BOTH DIRECTIONS, AND THIS IS THE
//      THIRD STATE. Phase E removed the auto-clear and it was updated to say the
//      race "is gone"; phase F put the auto-clear back, because Nick rejected the
//      permanent label at the walkthrough. The 2026-08-02 amendment then moved
//      the render off the label entirely and onto a warning toast, whose
//      `duration` now owns the transience. So the race is STILL live — the clock
//      simply belongs to sonner rather than to a `setTimeout` in `reader.tsx` —
//      and the same-step shape is load-bearing rather than merely tidy. The durable lesson is the one the shape
//      already encodes: read the outcome in the SAME step whatever the current
//      timing rule is, precisely because that rule has now changed twice.
//
// So poll for the terminal state and take the text in the SAME step. Wall clock
// throughout; importing the app's own visibility constant would make this
// unable to fail.
const terminal = page.locator('[data-testid="kick-outcome"][data-outcome="terminal"]')
let outcomeText = null
{
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline && outcomeText === null) {
    if ((await terminal.count()) > 0) outcomeText = (await terminal.first().textContent())?.trim() ?? null
    if (outcomeText === null) await sleep(100)
  }
}
assert(outcomeText !== null, 'the kick reported a terminal outcome within 60s')
assert(
  outcomeText === 'Could not reach some feeds',
  `an unreachable fixture feed reports the FAILED outcome honestly, not "Up to date" (${outcomeText})`,
)
assert((await listCount()) === N, `list intact after refresh (${await listCount()})`)

// ---- A SECOND tap must report its OWN kick, not the previous one ----
//
// This is the case a single-tap gate cannot see, and its absence let a real
// defect ship: the `refresh-outcomes` row is one-per-user and permanent, so the
// previous kick's terminal status is already sitting in client state when the
// next tap begins. A client tracking only "am I waiting" consumes that stale
// value within milliseconds — the user is shown the OLD result, and the real
// outcome is discarded when it arrives.
//
// ⚠ RE-DERIVED FOR PHASE 6 (spec Phase E). THE OLD CHECK IS NOW VACUOUS.
// It discriminated on the two taps rendering DIFFERENT STRINGS: tap 1 fails
// ("Could not reach some feeds"), and tap 2 lands inside tap 1's 60-second
// per-feed claim, so it returns `throttled` before any network work and
// aggregates to `all-throttled` ("Up to date"). AC 34 deletes every rendered
// outcome string but the failure one, so both taps become textually identical
// and `secondText === expected` would pass whether the DOM held tap 2's outcome
// or tap 1's leftover — the inverted-gate failure this repo's discipline exists
// to catch.
//
// The identity check survives, moved off TEXT and onto the job row:
//
//   1. the outcome element is ABSENT while tap 2 runs — tap 2 clears at its
//      first synchronous step, so tap 1's failure is already gone;
//   2. tap 2's OWN job row is polled in Mongo BY ITS JOB ID (never by user,
//      never from the DOM) until it reaches a terminal status;
//   3. the element is STILL absent — because `all-throttled` renders nothing.
//
// A build that consumed tap 1's leftover renders it and fails (3). A build that
// skipped the tap-start clear fails (1).
const secondKick = page.waitForResponse((r) => r.url().includes('/app-feeds/kick-refresh'))
// The read is HELD so assertion (1) has a real window. Without it the sample
// lands after `kickRefresh`'s own clear either way — the read resolves in tens
// of milliseconds at this fixture — and (1) would pass against both builds.
let heldReads = 0
const holdRead = async (route) => {
  heldReads += 1
  if (heldReads === 1) await sleep(2_000)
  try {
    await route.continue()
  } catch {
    /* torn down mid-sleep; not a finding */
  }
}
await page.route('**/app-reader/unread**', holdRead)
await page.click('[data-testid="refresh-scope"]')
await sleep(600) // deep inside the held read
const clearedDuringTap = (await terminal.count()) === 0
await sleep(2_200) // drain the held read BEFORE tearing the route down
await page.unroute('**/app-reader/unread**', holdRead)
assert(heldReads > 0, `the second tap's read was actually held (${heldReads}) — without this the window does not exist`)
assert(clearedDuringTap, "the second tap cleared the first tap's failure at its FIRST step, before its own read resolved")
const secondJobId = (await (await secondKick).json())?.jobId
assert(Boolean(secondJobId), `the second tap enqueued its own kick (${secondJobId})`)

{
  const { MongoClient } = await import('mongodb')
  const m = new MongoClient(MONGO)
  await m.connect()
  let row = null
  for (let i = 0; i < 60 && !row; i += 1) {
    const found = await m.db().collection('refresh-outcomes').findOne({ jobId: secondJobId })
    if (found && found.status !== 'pending') row = found
    else await sleep(500)
  }
  await m.close()
  assert(Boolean(row), `the second kick reached a terminal outcome of its own (${row?.status ?? 'never did'})`)
  // The claim from tap 1 is still held, so tap 2 is throttled before any network
  // work. Asserted rather than assumed: if this fixture ever stopped producing
  // `all-throttled` here, assertion (3) below would be checking the absence of a
  // status that legitimately renders, and would fail for the wrong reason.
  assert(
    row?.status === 'all-throttled',
    `the second tap was throttled by the first tap's claim, as this fixture intends (got ${row?.status})`,
  )

  // (3) STILL ABSENT. This is the identity check, and it is now structural
  // rather than textual: `all-throttled` renders nothing under AC 34, so the
  // ONLY thing that could put an outcome on screen here is the stale-consume
  // defect this block was written for — the client taking tap 1's terminal
  // value, which is still sitting in its state, as if it were tap 2's.
  //
  // Sampled continuously rather than once, for the reason gate-kick-quiet
  // learned the hard way: a single late look can miss a value that appeared and
  // was cleared in between.
  let sighted = 0
  for (let i = 0; i < 25; i += 1) {
    if ((await terminal.count()) > 0) {
      sighted += 1
      break
    }
    await sleep(120)
  }
  assert(
    sighted === 0,
    `the second tap shows nothing of its own ('${row?.status}' is silent) and no leftover from the first (${sighted} sighting(s))`,
  )
}

await browser.close()
// Per-run fixture cleanup (Asana 1217096119540802). Without this every run left
// its feeds, items, subscriptions and user behind: 697 of 816 feeds in the dev
// database were dead `.invalid` fixtures on 2026-08-03, so every poll cycle was
// mostly DNS failures and any timing measured there was noise. Scoped to THIS
// run's stamp so a concurrent lane's fixtures are never touched.
await cleanupRun()

if (failures > 0) {
  console.error(`gate-mark-all: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-mark-all: all assertions passed')
