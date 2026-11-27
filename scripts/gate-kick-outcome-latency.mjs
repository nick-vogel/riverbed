// Phase 5 Step 5 gate: AC 19's FIVE-SECOND OUTCOME BUDGET.
//
// WHY THIS EXISTS AT ALL. Phase 3 owns AC 19 and closed it, but it never
// measured the budget clause: *"a terminal outcome (`ok`, `all-throttled`,
// `failed`) reaches the client within 5 seconds of the job reaching it, while
// AC 8's acceleration window is live."* The only evidence was an indirect
// assertion in `gate-mark-all` on a rendered string, which proves an outcome
// eventually appears — at any latency whatsoever. No table row could have fixed
// that; the measurement did not exist. Phase 5's inventory found it and Nick's
// call was to build it here rather than log it as a follow-up.
//
// ⚠ REBUILT FOR PHASE 6 (spec Phase E), AND THE OLD SHAPE WAS UNFALSIFIABLE.
// It measured to a SUCCESS outcome against a working fixture, and AC 34 makes
// success invisible — `ok` and `all-throttled` now render nothing at all, so the
// old gate waited on an element that no longer appears. Phase 5's closure of
// AC 19 was VOID until this landed.
//
// AC 19's budget SURVIVES, scoped to failure: a `failed` outcome observed while
// the acceleration window is live renders within 5 seconds. Failure is now the
// budget's only observable, so failure is what this gate forces and measures.
//
// ⚠ REQUIRES `ALLOW_LOOPBACK_FETCH=1` ON THE DEV SERVER, like gate-refresh.
//
// ⚠ THE FIXTURE FAILS IN TWO PHASES, AND THAT IS NOT A STYLE CHOICE.
// `addFeedForUser` hard-fails the ADD when the initial fetch errors, and this
// gate exits on `!add.ok` — so a fixture that errors unconditionally never gets
// a subscription created and the run dies before measuring anything. It serves a
// valid feed until `add.ok`, then flips, so the failure under test is the KICK's
// own fetch. Do not "simplify" it back to an always-failing server.
//
// THE FIXTURE IS LOCAL ON PURPOSE, and it is what makes this gate honest. The
// spec scopes the budget to a job that finishes inside the acceleration window,
// because a job still running when the 90s window closes has NO delivery channel
// at all — the next steady probe is at ~210s and the 100s wait ceiling has
// already stopped the listening. The spec accepts and defers that gap rather
// than treating it as a defect. Against a live host a slow or dead remote would
// therefore produce a "failure" the spec says is not one; a loopback fixture
// answers in milliseconds, so any budget breach here is the surfacing path,
// never the network.
//
// WHAT IS MEASURED, and the two clocks are the whole design. Wall clock only —
// the spec bars importing the implementation's interval constants, since a gate
// that reads the value it is checking cannot fail:
//
//   t_job     the instant the stored outcome row leaves 'pending', sampled
//             straight from Mongo. This is "the job reaching a terminal
//             outcome", the AC's own starting gun.
//   t_visible the instant the failure text appears in the WARNING TOAST. This
//             is "reaches the client" — and it is the visible render rather than
//             the `sr-only` live region on purpose (AC 34): an implementation
//             that announced failure only to screen readers would satisfy a
//             presence check while being invisible to everyone else.
//             (Was the button's visible LABEL until AC 34's second amendment,
//             2026-08-02, which moved the failure to a toast and made the label
//             a constant.)
//
// Both are watched CONCURRENTLY from before the kick. Polling them in sequence
// would be the bug: the outcome can surface while the first poll is still
// running, and the gate would then measure its own scheduling rather than the
// app's latency.
import { createServer } from 'node:http'

import { MongoClient, ObjectId } from 'mongodb'
import { chromium } from 'playwright'
import { addFeedAndWait, playwrightCall } from './lib/feed-add.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

const BUDGET_MS = 5_000
const ACCEL_WINDOW_MS = 90_000 // the spec's window; used only to bound the wait, never as the assertion
const FIXTURE_PORT = 39282

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// --- the local fixture feed -------------------------------------------------
const fixtureAtom = () => `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Outcome Latency Fixture</title>
  <link href="http://example.invalid/latency/"/>
  <id>urn:riverbed:gate-outcome-latency</id>
  <updated>2026-07-24T00:00:00.000Z</updated>${Array.from(
    { length: 3 },
    (_, i) => `
  <entry>
    <id>urn:riverbed:gate-outcome-latency:${i}</id>
    <title>Latency fixture ${i}</title>
    <link href="http://example.invalid/latency/${i}"/>
    <updated>${new Date(Date.UTC(2026, 6, 21 + i)).toISOString()}</updated>
    <summary>fixture ${i}</summary>
  </entry>`,
  ).join('')}
</feed>`

// PHASE ONE serves so the subscription can be created; PHASE TWO errors so the
// kick's fetch fails. The flip happens only after `add.ok` — see the header.
let serveFailure = false
let fixtureHits = 0
const fixture = createServer((_req, res) => {
  fixtureHits += 1
  if (serveFailure) {
    res.writeHead(500, { 'Content-Type': 'text/plain' })
    res.end('fixture is failing on purpose')
    return
  }
  res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
  res.end(fixtureAtom())
})
try {
  await new Promise((resolve, reject) => {
    fixture.once('error', reject)
    fixture.listen(FIXTURE_PORT, '127.0.0.1', resolve)
  })
} catch (err) {
  console.error(`gate-kick-outcome-latency: could not bind 127.0.0.1:${FIXTURE_PORT} (${err.code || err.message})`)
  process.exit(1)
}
const FIXTURE_URL = `http://127.0.0.1:${FIXTURE_PORT}/atom.xml`

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})
await db.collection('feedFetchClaims').deleteMany({})

const stamp = Date.now()
const email = `gate-outcome-latency-${stamp}@riverbed.test`

const otpLogin = async (page) => {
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
  // Explicit, because `page.fill(..., undefined)` throws a Playwright error that
  // reads as a selector problem rather than "no mail arrived".
  if (!otp) throw new Error('no sign-in OTP arrived within ~5s — is Mailpit up?')
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10_000 })
}

const browser = await chromium.launch({ headless: true })
// The reader registers a passthrough service worker; block it so nothing this
// gate observes is proxied out from under Playwright.
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
await otpLogin(page)

const me = await (await ctx.request.get(`${BASE}/api/users/me`)).json()
const userId = String(me?.user?.id ?? '')
assert(Boolean(userId), `resolved the fixture user id (${userId})`)

// Waits for the background add job. The kick timings below are measured against
// a feed that must already be subscribed and populated, so racing the job would
// measure a different scenario; the cleanup at the foot of this file also needs
// `add.feedId`, and on an unwaited enqueue it is undefined, so the whole
// `if (feedId)` block silently no-ops and the fixture feed is left behind.
const add = await addFeedAndWait(playwrightCall(ctx.request, BASE), FIXTURE_URL)
assert(add.ok, `subscribed to the local fixture feed (${add.ok ? FIXTURE_URL : `${add.status}: ${add.error}`})`)
assert(Boolean(add.feedId), 'and the finished add reports a feed id, so the cleanup at the end can actually run')
if (!add.ok) {
  if (/forbidden target/.test(JSON.stringify(add))) {
    console.error(
      '\ngate-kick-outcome-latency: the dev server rejected a loopback fetch. Start it with ALLOW_LOOPBACK_FETCH=1 ' +
        '(and not NODE_ENV=production). See the header.\n',
    )
  }
  console.error(`gate-kick-outcome-latency: the add failed, so nothing below was exercised. ${failures} failure(s)`)
  await new Promise((r) => fixture.close(r))
  await browser.close()
  await mongo.close()
  process.exit(1)
}
assert(fixtureHits > 0, `the fixture server served the add (${fixtureHits} hit(s))`)

// PHASE TWO. Every fetch from here on errors, so the kick's job aggregates to
// `failed` — the only outcome AC 34 renders, and therefore the only one whose
// surfacing can be timed.
serveFailure = true

// `user` is stored as an ObjectId by the Mongo adapter, so a bare string never
// matches. A silently non-matching query here would report "still pending"
// forever and time out — a failure that looks like a product defect.
const userKeys = [userId, ...(ObjectId.isValid(userId) ? [new ObjectId(userId)] : [])]
const outcomeRow = () => db.collection('refresh-outcomes').findOne({ user: { $in: userKeys } })

// Clear any outcome this user already carries, so the row this run observes is
// unambiguously the one its own kick produced. gate-kick-refresh's end-of-run
// sweep was green for months off exactly this kind of residue.
await db.collection('refresh-outcomes').deleteMany({ user: { $in: userKeys } })
// The claim is per-feed with a 60s TTL and the `add` above just fetched, so
// without this the kick is legitimately throttled and the job finishes in
// microseconds — which would still be a terminal outcome, but of the wrong kind
// to be measuring a real fetch's surfacing.
//
// SCOPED TO THIS RUN'S OWN FEED. The unscoped `deleteMany({})` this used to do
// drops every claim in the database, which reopens AC 17's double-fetch guard
// for any poll cycle or parallel gate running at the same time — a gate must not
// widen a race it is not testing.
const fixtureFeed = await db.collection('feeds').findOne({ url: FIXTURE_URL })
assert(Boolean(fixtureFeed?._id), 'resolved the fixture feed row, so the claim clear can be scoped to it')
await db.collection('feedFetchClaims').deleteMany({ feed: String(fixtureFeed?._id ?? '') })

await page.reload({ waitUntil: 'networkidle' })
await sleep(800)

const refreshBtn = page.locator('[data-testid="refresh-scope"]')
assert((await refreshBtn.count()) > 0, 'the Refresh control is present to kick from')

// --- the measurement --------------------------------------------------------
const FAILURE_TEXT = 'Could not reach some feeds'
const terminalEl = page.locator('[data-testid="kick-outcome"][data-outcome="terminal"]')
/**
 * The WARNING TOAST's text, or '' when none stands.
 *
 * ⚠ RE-POINTED 2026-08-02. This walked the Refresh button's non-`sr-only`
 * children, because that is where the failure used to render. AC 34's second
 * amendment moved it to a warning toast and made the button's label a CONSTANT,
 * so the old reader can never match again — it would return "Refresh" forever
 * and this gate would sit at its 90-second bound reporting no delivery. The
 * measurement is unchanged in kind: still the VISIBLE render, still not the
 * `sr-only` live region, because an implementation that announced the failure
 * only to screen readers would otherwise score a passing latency while showing
 * nothing.
 *
 * Scoped by `data-type="warning"`, never positionally: sonner PREPENDS, and
 * every tap in this gate also raises the READ's toast, which would be in front.
 */
const visibleWarning = () =>
  page.evaluate(() => {
    const t = document.querySelector('[data-sonner-toast][data-type="warning"]')
    return t ? (t.textContent ?? '').replace(/\s+/g, ' ').trim() : ''
  })
assert((await terminalEl.count()) === 0, 'control: no terminal outcome is on screen BEFORE the kick')
assert(!new RegExp(FAILURE_TEXT, 'i').test(await visibleWarning()), 'control: no failure warning is on screen BEFORE the kick')

let tJob = null
let tVisible = null
let terminalStatus = null

const kickAt = Date.now()

// Both watchers start together and poll at 50ms. Sequential polling would let
// the outcome surface inside the first poll's own await and measure this gate's
// scheduling instead of the app's latency.
const watchJob = (async () => {
  while (Date.now() - kickAt < ACCEL_WINDOW_MS) {
    const o = await outcomeRow()
    if (o && o.status && o.status !== 'pending') {
      tJob = Date.now()
      terminalStatus = o.status
      return
    }
    await sleep(50)
  }
})()

const watchDom = (async () => {
  const re = new RegExp(FAILURE_TEXT, 'i')
  while (Date.now() - kickAt < ACCEL_WINDOW_MS) {
    if (re.test(await visibleWarning())) {
      tVisible = Date.now()
      return
    }
    await sleep(50)
  }
})()

await refreshBtn.click()
await Promise.all([watchJob, watchDom])

assert(tJob !== null, `the kick's job reached a terminal outcome (${terminalStatus ?? 'still pending'})`)
assert(tVisible !== null, 'the failure became VISIBLE to the client, in the warning toast')
// The forced failure is the point: `ok` and `all-throttled` render nothing under
// AC 34, so a run that produced either would be measuring an invisible outcome
// and its latency would be meaningless rather than merely wrong.
assert(terminalStatus === 'failed', `the forced-failure fixture produced 'failed' (got ${terminalStatus})`)
assert((await terminalEl.count()) > 0, 'the failure is announced through the sr-only live region as well as rendered')

// The budget is scoped to "while the acceleration window is live". If the job
// itself outran the window, the spec accepts a slower surfacing and this gate
// would be measuring the case it explicitly excludes — so say so rather than
// reporting a breach.
const jobElapsed = tJob === null ? null : tJob - kickAt
assert(
  jobElapsed !== null && jobElapsed < ACCEL_WINDOW_MS,
  `the job finished INSIDE the acceleration window, so the budget applies (${jobElapsed}ms of ${ACCEL_WINDOW_MS}ms)`,
)

if (tJob !== null && tVisible !== null) {
  const skew = tVisible - tJob
  // The clamp below is for the honest case: both watchers poll at 50ms, so the
  // DOM can be seen terminal in the same tick the row flips and a small negative
  // just means the two clocks agree. But an UNBOUNDED clamp would turn a real bug
  // into a pass — the client showing a terminal outcome long before any row is
  // terminal means it invented one, and `Math.max(0, …)` would score that as
  // 0ms, the best possible result. Bound the skew so that case is loud.
  assert(
    skew > -500,
    `sanity: the outcome did not appear on screen BEFORE the job reached it (${skew}ms) — a large negative means the client surfaced an outcome no stored row justifies`,
  )
  const latency = Math.max(0, skew)
  assert(
    latency <= BUDGET_MS,
    `AC 19: the terminal outcome reached the client within ${BUDGET_MS / 1000}s of the job reaching it ` +
      `(${latency}ms; job at +${jobElapsed}ms, visible at +${tVisible - kickAt}ms)`,
  )
}

// --- cleanup ----------------------------------------------------------------
try {
  const feedId = add.feedId
  if (feedId) {
    await db.collection('items').deleteMany({ feed: new ObjectId(feedId) })
    await db.collection('subscriptions').deleteMany({ feed: new ObjectId(feedId) })
    await db.collection('feeds').deleteOne({ _id: new ObjectId(feedId) })
  }
  await db.collection('refresh-outcomes').deleteMany({ user: { $in: userKeys } })
  if (userId) await db.collection('users').deleteOne({ _id: new ObjectId(userId) })
} catch (err) {
  console.error(`cleanup: FAILED, leaving residue (${err instanceof Error ? err.message : String(err)})`)
}

await browser.close()
await new Promise((r) => fixture.close(r))
await mongo.close()

if (failures > 0) {
  console.error(`gate-kick-outcome-latency: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-kick-outcome-latency: all assertions passed')
