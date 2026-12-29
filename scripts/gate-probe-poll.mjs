// Phase 2 Step 3 gate: the probe's polling CADENCE (spec AC 8).
//
// Separate from `gate-probe.mjs` on purpose. That one is request/response and
// needs no browser. This one watches a page poll for the minutes AC 8 specifies.
//
// Everything here asserts against OBSERVED request timing. It never imports the
// interval constants — a gate that reads the implementation's own value cannot
// fail, which is the defect class this repo keeps re-finding.
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

// Durations are FIXED at AC 8's real numbers, not configurable, and that is
// deliberate.
//
// An earlier version let them be shortened for a smoke run. That desynchronises
// the gate from the implementation, whose 90-second acceleration window is a
// constant in the source: shrinking the gate's wait while the real window stays
// open produced six failures that were pure artifacts. The same mechanism can
// manufacture a false PASS just as easily, which is worse.
//
// The page's clock is what makes the run short. `page.clock` replaces the page's
// own `Date` and timers, so the app's 120 and 90 seconds and the waits here pass
// on ONE clock and cannot come apart. About 20 minutes of page time still go by.
//
// Page time stands still while a probe is in flight, so this gate does not cover
// an answer slow enough to overlap the next probe.
const MIN = 360_000 // 6 minutes, per AC 8
const ACCEL_WINDOW = 90_000 // must match ACCEL_WINDOW_MS in useNewItemsProbe

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

{
  const { MongoClient } = await import('mongodb')
  const c = new MongoClient(MONGO)
  await c.connect()
  await c.db().collection('rateLimit').deleteMany({})
  await c.db().collection('authOtpCounters').deleteMany({})
  await c.close()
}

console.log(`page time: steady ${MIN / 1000}s each | acceleration ${ACCEL_WINDOW / 1000}s`)

const browser = await chromium.launch()
const ctx = await browser.newContext()

// Override `document.visibilityState` BEFORE any app code runs, so the reader's
// listener sees the value we set. This tests OUR rule — "keep polling when the
// page reports hidden" — not Chrome's background-timer throttling, which is the
// browser's behaviour and not something this repo can assert against.
await ctx.addInitScript(() => {
  let hidden = false
  Object.defineProperty(document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible'), configurable: true })
  Object.defineProperty(document, 'hidden', { get: () => hidden, configurable: true })
  window.__setHidden = (v) => {
    hidden = v
    document.dispatchEvent(new Event('visibilitychange'))
  }
})

const page = await ctx.newPage()

// How far `advance` has moved the page's clock, in ms. Probe times are on this clock.
// Below zero until the clock stops, so a probe from the page load is in no window.
let pageTime = -1
let inFlight = 0

// Count ONLY probe requests. The reader also runs a 4-second outbox interval
// when that view is open, so an unscoped request count is flaky by construction.
const probeHits = []
page.on('request', (r) => {
  if (r.url().includes('/app-reader/probe')) {
    inFlight += 1
    probeHits.push(pageTime)
  }
})

const since = (t0) => probeHits.filter((t) => t >= t0).length

const settled = (r) => {
  if (r.url().includes('/app-reader/probe')) inFlight -= 1
}
page.on('requestfinished', settled)
page.on('requestfailed', settled)

const STEP_MS = 500
const ANSWER_LIMIT_MS = 10_000

/**
 * Move the page's clock on by `ms`, and let every probe it fires finish before the
 * next step: the app sets its next timer only once the answer is in.
 */
const advance = async (ms) => {
  for (let left = ms; left > 0; left -= STEP_MS) {
    const step = Math.min(STEP_MS, left)
    await page.clock.runFor(step)
    await page.evaluate(() => 0)
    const waitingSince = Date.now()
    while (inFlight > 0) {
      if (Date.now() - waitingSince > ANSWER_LIMIT_MS) {
        console.error(`FAIL: a probe got no answer within ${ANSWER_LIMIT_MS / 1000}s, ${pageTime / 1000}s into the page's clock`)
        await browser.close()
        process.exit(1)
      }
      await sleep(5)
    }
    await page.evaluate(() => 0)
    pageTime += step
  }
}

// Riverbed is passwordless: `/login` offers a magic link, an email code and a
// passkey, and no password field at all. So this signs in the way the app
// actually works — OTP, read back out of Mailpit — matching every other browser
// gate in this repo.
const otpLogin = async (email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 20 && !otp; i += 1) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  if (!otp) throw new Error('gate-probe-poll: no OTP arrived in Mailpit')
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 20_000 })
}

await otpLogin(`gate-probe-poll-${Date.now()}@riverbed.test`)
await page.clock.install()
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(1000)
// Stopped here. From now on page time moves only through `advance`.
await page.clock.pauseAt(new Date(Date.now() + 1000))
pageTime = 0

// The seam must exist, or every acceleration assertion below passes vacuously
// by never triggering anything.
{
  const present = await page.evaluate(() => typeof window.__riverbedAccelerateProbe === 'function')
  assert(present, 'dev test seam __riverbedAccelerateProbe is exposed (acceleration assertions are reachable)')
  if (!present) {
    await browser.close()
    process.exit(1)
  }
}

// And the loop must actually be running, or a count of 0 would "pass" the
// hidden-tab assertion for the wrong reason.
{
  const t0 = pageTime
  await page.evaluate(() => window.__riverbedAccelerateProbe())
  await advance(7000)
  assert(since(t0) >= 1, 'the polling loop is live (a probe fires under acceleration)')
  await page.evaluate(() => window.__riverbedResetProbeAcceleration())
  await advance(1000)
}

// Steady cadence, VISIBLE
{
  await page.evaluate(() => window.__riverbedResetProbeAcceleration?.())
  const t0 = pageTime
  await advance(MIN)
  const n = since(t0)
  // A 2-minute cadence over 6 minutes is 3, and the boundary can land either
  // side of the window edge, so 2-4 is the honest band. Anything outside it is a
  // different cadence, which is the thing being asserted.
  assert(n >= 2 && n <= 4, `steady cadence VISIBLE: ${n} probe requests in ${MIN / 1000}s (expected ~3)`)
}

// Steady cadence, HIDDEN — the poll must NOT stop
{
  await page.evaluate(() => window.__setHidden(true))
  const t0 = pageTime
  await advance(MIN)
  const n = since(t0)
  // The band's lower bound IS "polling continues while hidden" — the dot being
  // right when you return. A second `n > 0` assertion used to sit here and was
  // removed in phase 5's vacuity pass: it is STRICTLY IMPLIED by `n >= 2`, so it
  // could never fail on its own and it inflated the coverage count by claiming a
  // separate proof for something already proven one line above.
  assert(n >= 2 && n <= 4, `steady cadence HIDDEN: ${n} probe requests in ${MIN / 1000}s (expected ~3, NOT 0)`)
}

// One immediate check on becoming visible
{
  const t0 = pageTime
  await page.evaluate(() => window.__setHidden(false))
  await advance(2500)
  assert(since(t0) >= 1, 'a probe fires within ~2s of the page becoming visible')
}

// Accelerated cadence after a kick
{
  await page.evaluate(() => window.__riverbedResetProbeAcceleration?.())
  await advance(1000)
  const t0 = pageTime
  await page.evaluate(() => window.__riverbedAccelerateProbe())
  await advance(ACCEL_WINDOW)
  const n = since(t0)
  // 90s at 3s is 30; allow for the in-flight tick at each edge.
  assert(n >= 22 && n <= 38, `accelerated cadence: ${n} probe requests in ${ACCEL_WINDOW / 1000}s (expected ~30)`)

  // ...and it ENDS on time, with no outcome ever arriving. This is the bound
  // that stops a lost kick polling fast forever.
  const t1 = pageTime
  await advance(30_000)
  const after = since(t1)
  assert(after <= 2, `cadence returns to steady after the window closes: ${after} requests in the next 30s (expected 0-1)`)
}

// RE-ENTRANCY. A single-trigger test passes identically whether a repeat trigger
// extends, resets, or is ignored — so it cannot tell a correct implementation
// from a broken one. This is the assertion that can.
{
  await page.evaluate(() => window.__riverbedResetProbeAcceleration?.())
  await advance(1000)

  await page.evaluate(() => window.__riverbedAccelerateProbe())
  await advance(ACCEL_WINDOW / 2) // 45s in
  await page.evaluate(() => window.__riverbedAccelerateProbe()) // extends to ~135s

  // Sample the stretch AFTER the first window would have closed. If the
  // implementation ignored the second trigger, this is silent.
  await advance(ACCEL_WINDOW / 2 + 5_000) // now ~95s from the first trigger
  const t2 = pageTime
  await advance(25_000) // ~95s -> ~120s, still inside the extended window
  const n = since(t2)
  assert(n >= 5, `a repeat trigger EXTENDS the window: ${n} requests in the 25s after the first window would have closed (expected ~8)`)

  const t3 = pageTime
  await advance(45_000) // past ~135s, the extended deadline
  const tail = since(t3)
  assert(tail <= 6, `the extended window still ends: ${tail} requests in the 45s after it (expected few)`)
}

// THE POLL IS STILL ALIVE AFTERWARDS, and this is the bound the two
// "acceleration ends" assertions above cannot supply.
//
// Both of those are UPPER bounds — `after <= 2` and `tail <= 6`. A build whose
// poll STOPS DEAD when an acceleration window closes satisfies both perfectly,
// at zero requests, and the gate reports "cadence returns to steady" about a
// reader that will never see another dot. Found by reading in phase 5 Step 3's
// vacuity pass, on the base rate that a one-sided bound is where these hide.
//
// A lower bound cannot be asserted over the 30s and 45s windows above: at a
// 2-minute cadence the expected count there is well under one, so `>= 1` would
// be a coin flip. This window is sized so it cannot be: 160s guarantees at least
// one probe at a 120s cadence even if the previous one fired an instant before
// it opened. The upper bound is 2, which is the arithmetic maximum in 160s at a
// 120s cadence — it keeps this a STEADY-cadence claim rather than merely a
// liveness one, so a build stuck in acceleration fails here too. It was 3 for
// one commit, which was a band looser than its own message claimed.
{
  const t4 = pageTime
  await advance(160_000)
  const resumed = since(t4)
  assert(
    resumed >= 1 && resumed <= 2,
    `the poll RESUMES the steady cadence after acceleration rather than stopping: ${resumed} requests in 160s (expected 1-2)`,
  )
}

await browser.close()
console.log(`\n${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
