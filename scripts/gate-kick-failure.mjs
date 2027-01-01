// Phase 7 (spec Phase F) Step 1 gate: FAILURE RENDERS, VISIBLY, AND IS BOUNDED
// (spec AC 34 as amended 2026-08-01, kick axis — failure half).
//
// Silence is only honest if failure is loud. `ok`/`all-throttled` say nothing
// (gate-kick-quiet proves that), so failure is the one thing the kick ever says
// and it has to be impossible to miss:
//
//   * it renders in the BUTTON LABEL, asserted on VISIBLE TEXT — not on element
//     presence. The `sr-only` live region is the announcement, not the render;
//     an implementation that put failure only there would be invisible to
//     sighted users while a presence-sampling gate stayed green.
//   * it is BOUNDED IN BOTH DIRECTIONS: visible for at least FLOOR_MS so it can
//     be read, and gone within CEILING_MS so it cannot be mistaken for state.
//   * the accessible name still contains "Refresh", so voice control can still
//     reach the only control that refreshes.
//   * BOTH failures render: the job's `failed`, and the enqueue failing outright.
//
// ⚠ THIS GATE INVERTED ONCE. Phase 6 asserted the OPPOSITE of the floor/ceiling
// pair below — that the failure PERSISTS past 4 seconds, until the next tap.
// Nick rejected that at the Phase E walkthrough ("it looks broken as it is"), so
// the contract became a band and this gate became its measurement. Do not
// restore the persistence assertion from git history; it is the rejected
// behaviour, not an older-but-valid one.
//
// ⚠ THE BAND IS ASSERTED BY WALL CLOCK AND NEVER BY IMPORTING THE APP'S
// CONSTANT. `KICK_STATUS_VISIBLE_MS` is 4s today, which is the DEFAULT inside
// the band, not the contract. Importing it would make this gate agree with any
// retune, including one that leaves the band — which is the whole thing being
// guarded.
//
// ⚠ REQUIRES `ALLOW_LOOPBACK_FETCH=1` ON THE DEV SERVER.
//
// ⚠ THE FIXTURE FAILS IN TWO PHASES, AND THIS IS NOT OPTIONAL. `addFeedForUser`
// hard-fails the ADD when the initial fetch errors (feedActions.ts), so a
// fixture that always errors never gets a subscription created and this gate
// exits before measuring anything. The fixture therefore serves a VALID feed
// until `add.ok`, and only then flips to erroring — so the failure under test is
// the kick's own fetch, which is what the AC is about.
import { createServer } from 'node:http'

import { MongoClient, ObjectId } from 'mongodb'
import { chromium } from 'playwright'
import { addFeedAndWait, playwrightCall } from './lib/feed-add.mjs'
import { laneFixturePort, mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const FIXTURE_PORT = laneFixturePort(39285)
const FAILURE_TEXT = 'Could not reach some feeds'
const ENQUEUE_FAILURE_TEXT = 'Could not start a refresh'

// THE CONTRACT (spec AC 34, amended). Transcribed from the spec, deliberately
// not imported from the app — see the header.
const FLOOR_MS = 2_000
const CEILING_MS = 10_000

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const fixtureAtom = () => `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Kick Failure Fixture</title>
  <link href="http://example.invalid/fail/"/>
  <id>urn:riverbed:gate-kick-failure</id>
  <updated>2026-07-24T00:00:00.000Z</updated>
  <entry>
    <id>urn:riverbed:gate-kick-failure:0</id>
    <title>Failure fixture 0</title>
    <link href="http://example.invalid/fail/0"/>
    <updated>2026-07-21T00:00:00.000Z</updated>
    <summary>fixture</summary>
  </entry>
</feed>`

// PHASE ONE serves the feed so the subscription can be created; PHASE TWO errors
// so the kick's fetch fails. The flag flips only after `add.ok`.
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
  console.error(`gate-kick-failure: could not bind 127.0.0.1:${FIXTURE_PORT} (${err.code || err.message})`)
  process.exit(1)
}
const FIXTURE_URL = `http://127.0.0.1:${FIXTURE_PORT}/atom.xml`

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const stamp = Date.now()
const email = `gate-kickfailure-${stamp}@riverbed.test`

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
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
await otpLogin(page)

const me = await (await ctx.request.get(`${BASE}/api/users/me`)).json()
const userId = String(me?.user?.id ?? '')
assert(Boolean(userId), `resolved the fixture user id (${userId})`)

// ⚠ THE WAIT IS WHAT KEEPS THE TWO PHASES APART. `serveFailure = true` is set a
// few lines below, and the add's fetch happens inside the background job now. An
// unwaited enqueue would let PHASE ONE's subscribe run after the fixture had
// already been switched to failing, so the gate would be setting up its "healthy
// feed" precondition against a broken one.
const add = await addFeedAndWait(playwrightCall(ctx.request, BASE), FIXTURE_URL)
assert(add.ok, `PHASE ONE: subscribed while the fixture still serves (${add.ok ? 'ok' : `${add.status}: ${add.error}`})`)
if (!add.ok) {
  if (/forbidden target/.test(JSON.stringify(add))) {
    console.error('\ngate-kick-failure: the dev server rejected a loopback fetch. Start it with ALLOW_LOOPBACK_FETCH=1.\n')
  }
  await new Promise((r) => fixture.close(r))
  await browser.close()
  await mongo.close()
  process.exit(1)
}
assert(fixtureHits > 0, `PHASE ONE: the fixture server served the add (${fixtureHits} hit(s))`)
// PHASE TWO. Every fetch from here on errors.
serveFailure = true

const userKeys = [userId, ...(ObjectId.isValid(userId) ? [new ObjectId(userId)] : [])]
const outcomeRow = () => db.collection('refresh-outcomes').findOne({ user: { $in: userKeys } })
const feedDoc = await db.collection('feeds').findOne({ url: FIXTURE_URL })
const feedKey = feedDoc?._id

/** Wait for the kick to end. With a `jobId`, for that kick and no other. */
const waitTerminal = async ({ jobId, timeoutMs = 60_000 } = {}) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const o = await outcomeRow()
    if (o && o.status && o.status !== 'pending' && (!jobId || String(o.jobId) === jobId)) return o.status
    await sleep(100)
  }
  return null
}

/**
 * Watch for the next kick, and return a wait for its job to end. Call it before the tap.
 *
 * A case that starts another kick must not hand over while that job is still to come. The
 * next case frees the feed's claim and clears the outcome row. A late job then takes the
 * claim, the next case's own kick ends `all-throttled`, and there is no failure to show
 * (riverbed#125).
 */
const nextKick = (label) => {
  const answered = page.waitForResponse('**/app-feeds/kick-refresh', { timeout: 60_000 })
  return async () => {
    const { jobId } = await (await answered).json()
    const ended = await waitTerminal({ jobId })
    assert(ended !== null, `${label} teardown: its own kick ended before the next case (got ${ended})`)
  }
}

const refreshBtn = page.getByTestId('refresh-scope')
const kickOutcomeEl = page.locator('[data-testid="kick-outcome"]')
// THE FAILURE IS A WARNING TOAST NOW (AC 34 as amended 2026-08-02).
//
// This gate used to read the Refresh button's own label, because that is where
// the failure rendered. Nick rejected that at the second walkthrough: the button
// lives in the scoped toolbar, which on mobile sits BEHIND the sidebar sheet, so
// the message was invisible for exactly as long as that sheet was open.
//
// Scoped by `data-type="warning"` rather than by position. Sonner PREPENDS, so
// `[data-sonner-toast]` alone is whatever landed most recently — which during
// this gate is regularly the READ's toast, since every tap raises one. The read
// axis carries `.riverbed-read-toast` for the same reason in reverse.
const WARNING_TOAST = '[data-sonner-toast][data-type="warning"]'

/** The warning toast's text, or '' when none stands. This is what a sighted user reads. */
const warningText = () =>
  page.evaluate((sel) => {
    const t = document.querySelector(sel)
    return t ? (t.textContent ?? '').replace(/\s+/g, ' ').trim() : ''
  }, WARNING_TOAST)

/** How many warning toasts stand. The single-id rule means this is never above 1. */
const warningCount = () => page.locator(WARNING_TOAST).count()

/** The sr-only live region's text. Must share the toast's clock, not run its own. */
const liveRegionText = () =>
  page.evaluate(() => (document.querySelector('[data-testid="kick-outcome"]')?.textContent ?? '').replace(/\s+/g, ' ').trim())
/** The full accessible name, sr-only nodes included, whitespace-collapsed. */
const accessibleName = () =>
  page.evaluate(() => (document.querySelector('[data-testid="refresh-scope"]')?.textContent ?? '').replace(/\s+/g, ' ').trim())
/** `refreshing` is not observable directly; the button's own `disabled` IS it. */
const isRefreshing = () => refreshBtn.isDisabled()

const showsFailure = async (re = new RegExp(FAILURE_TEXT, 'i')) => re.test(await warningText())

/** Poll for the failure text and return the wall clock at which it was first SEEN. */
const waitForVisible = async (re, timeoutMs) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (re.test(await warningText())) return Date.now()
    await sleep(100)
  }
  return null
}

/**
 * Re-establish a standing failure and return the wall clock of its appearance.
 * Every case after the first needs one, because the message now clears itself —
 * which is exactly the behaviour under test, so it cannot be worked around.
 */
const establishFailure = async (label) => {
  if (feedKey) await db.collection('feedFetchClaims').deleteMany({ feed: String(feedKey) })
  await db.collection('refresh-outcomes').deleteMany({ user: { $in: userKeys } })
  await refreshBtn.click()
  const s = await waitTerminal()
  assert(s === 'failed', `${label}: the kick reached 'failed' in Mongo (got ${s})`)
  const at = await waitForVisible(new RegExp(FAILURE_TEXT, 'i'), 20_000)
  assert(at !== null, `${label}: a standing failure is on the button`)
  return at
}

// CASE 1 — the JOB fails: rendered in the VISIBLE label, and announced.
await db.collection('refresh-outcomes').deleteMany({ user: { $in: userKeys } })
if (feedKey) await db.collection('feedFetchClaims').deleteMany({ feed: String(feedKey) })
await page.reload({ waitUntil: 'networkidle' })
await sleep(800)
assert(!(await showsFailure()), 'control: no failure on the button before the tap')

await refreshBtn.click()
const status = await waitTerminal()
assert(status === 'failed', `the kick's job actually reached 'failed' in Mongo (got ${status})`)

const appearedAt = await waitForVisible(new RegExp(FAILURE_TEXT, 'i'), 20_000)
assert(
  appearedAt !== null,
  `the failure renders in the button's VISIBLE label, not just the live region (got ${JSON.stringify(await warningText())})`,
)
assert((await kickOutcomeEl.count()) > 0, 'the failure is also announced through the sr-only live region')
assert(
  new RegExp(FAILURE_TEXT, 'i').test(await liveRegionText()),
  `the live region carries the failure text (got ${JSON.stringify(await liveRegionText())})`,
)

// THE BUTTON'S NAME NO LONGER CARRIES THE FAILURE, and this is the inverse of
// what this block asserted before the 2026-08-02 amendment. It used to require
// the name to compose "Refresh" + the failure with a separating space, because
// the failure WAS the label. The failure is a toast now, so a name still
// carrying it would mean the label render survived the move — a state where the
// message is in two places and the button reads as broken again.
const name1 = await accessibleName()
assert(/Refresh/i.test(name1), `the accessible name still contains "Refresh" so voice control can reach it (got ${JSON.stringify(name1)})`)
assert(
  !new RegExp(FAILURE_TEXT, 'i').test(name1),
  `the accessible name does NOT carry the failure any more — it moved to the toast (got ${JSON.stringify(name1)})`,
)

// CASE 1b — THE WARNING IS STYLED AS ONE, and that is enforced rather than
// asserted in prose (spec mutant (5)).
//
// `sonner.tsx` forces every toast to `bg-background`/`text-foreground`/
// `border-border`, so sonner's own per-type colouring is flattened: a warning
// differs from a success by GLYPH SHAPE alone unless the icon is coloured
// deliberately. Shape is a thin signal for "something is wrong", so the glyph is
// painted `--warning-strong` and the contrast is measured here.
//
// 3:1 is WCAG 1.4.11's bar for a non-text indicator. Measured against the
// toast's OWN background, computed from the rendered pixels rather than from the
// token, so a token that stops being applied fails here.
{
  assert((await page.locator(WARNING_TOAST).count()) > 0, 'the failure toast carries data-type="warning" (spec mutant 5)')
  const contrast = await page.evaluate((sel) => {
    const toast = document.querySelector(sel)
    if (!toast) return null
    const icon = toast.querySelector('svg')
    if (!icon) return null
    const parse = (c) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
    const lin = (v) => {
      const x = v / 255
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
    }
    const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    const fg = parse(getComputedStyle(icon).color)
    const bg = parse(getComputedStyle(toast).backgroundColor)
    if (fg.length < 3 || bg.length < 3) return null
    const [hi, lo] = lum(fg) > lum(bg) ? [lum(fg), lum(bg)] : [lum(bg), lum(fg)]
    return { ratio: (hi + 0.05) / (lo + 0.05), fg: fg.join(','), bg: bg.join(',') }
  }, WARNING_TOAST)
  assert(contrast !== null, 'the warning toast renders an icon whose colour can be measured')
  if (contrast !== null) {
    console.log(`   (warning glyph rgb(${contrast.fg}) on rgb(${contrast.bg}) → ${contrast.ratio.toFixed(2)}:1)`)
    assert(
      contrast.ratio >= 3,
      `the warning glyph clears 3:1 against the toast's own background (got ${contrast.ratio.toFixed(2)}:1)`,
    )
  }
}

// CASE 1c — ONE ID, SO FAILURES REPLACE RATHER THAN STACK (spec mutant (6)).
assert((await warningCount()) === 1, `exactly one warning stands, not a stack (got ${await warningCount()})`)

// CASE 2 — THE BAND: a FLOOR and a CEILING, both measured from APPEARANCE.
//
// Two assertions, deliberately not one. A single "it goes away eventually"
// check passes against a build that flashes the message for 200ms, which is
// unreadable; a single "it is still there" check passes against the permanent
// label Nick rejected. Each half kills a different mutant:
//
//   floor   ← reds mutant (b), "clear it in under a second"
//   ceiling ← reds mutant (a), "make the failure permanent again"
//
// `appearedAt` is sampled by a 100ms poll, so it can be up to 100ms LATE. Both
// bounds are stated with margins far larger than that skew.
if (appearedAt !== null) {
  const floorSampleIn = appearedAt + FLOOR_MS - Date.now()
  if (floorSampleIn > 0) await sleep(floorSampleIn)
  const atFloor = await warningText()
  assert(
    new RegExp(FAILURE_TEXT, 'i').test(atFloor),
    `FLOOR: the failure is still readable ${FLOOR_MS}ms after it appeared (got ${JSON.stringify(atFloor)})`,
  )

  // Poll to the ceiling rather than sleeping to it, so the log records when the
  // revert actually happened — a build sitting at 9.9s passes but is worth
  // seeing.
  let clearedAt = null
  while (Date.now() < appearedAt + CEILING_MS) {
    if (!(await showsFailure())) {
      clearedAt = Date.now()
      break
    }
    await sleep(100)
  }
  assert(
    clearedAt !== null,
    `CEILING: the failure reverts to the affordance within ${CEILING_MS}ms of appearing (got ${JSON.stringify(await warningText())})`,
  )
  if (clearedAt !== null) {
    console.log(`   (visible for ~${clearedAt - appearedAt}ms — band is ${FLOOR_MS}-${CEILING_MS}ms)`)
    // It LEAVES, rather than reverting to some third state. The button's own
    // label is a constant now, so the thing to assert is the toast's absence.
    assert(
      (await warningCount()) === 0,
      `CEILING: the warning is gone, not replaced by some third state (${await warningCount()} still standing)`,
    )
    // ONE CLOCK, DIRECTION ONE: auto-expiry. The live region must not outlive
    // the toast that raised it — a build running the region on its own timer
    // passes every other assertion in this gate.
    assert(
      (await liveRegionText()) === '',
      `CEILING: the live region cleared with the toast, not on its own clock (got ${JSON.stringify(await liveRegionText())})`,
    )
  }
}

// CASE 3 — the NEXT TAP clears it, at the tap's FIRST SYNCHRONOUS STEP.
//
// ⚠ RE-SEQUENCED IN PHASE 7, AND THE OLD POSITION WAS VACUOUS. This case used
// to run after case 2's `sleep(6_000)`. Once the message auto-clears at 4s
// there is nothing left on the button to clear by then, so BOTH builds show no
// failure at the sample and the case proves nothing. It now establishes its own
// fresh failure and taps immediately, inside the band — and asserts that it did
// (`marginMs` below), rather than trusting the sequencing to stay fast.
//
// ⚠ THE READ IS DELIBERATELY SLOWED, and without that this case is vacuous too.
// The only site that clears today is inside `kickRefresh`, which for the toolbar
// path runs AFTER the read resolves. At this fixture the read takes tens of
// milliseconds, so a naive sample a moment after the click lands after the
// clear either way and passes against both builds — verified: the first version
// of this case sampled at 120ms and its mutant went GREEN.
//
// Holding the read open for 2 seconds makes the read's own duration the window.
// A build that clears at tap start shows the affordance throughout it; a build
// that clears at kick time keeps the stale verdict up for the whole 2 seconds,
// under a spinner, which is precisely the frame the contract forbids.
{
  const standingAt = await establishFailure('case 3')
  let heldReads = 0
  // Only the FIRST read is held, and every continue is guarded. An unguarded
  // handler that is still asleep when `unroute` runs throws "Route is already
  // handled!", which KILLS THE RUN and leaves every later assertion unexercised —
  // a crash that reads like a pass if you only check the tail. That happened here
  // on the first attempt.
  const holdRead = async (route) => {
    heldReads += 1
    if (heldReads === 1) await sleep(2_000)
    try {
      await route.continue()
    } catch {
      /* the route was torn down while this handler slept; not a finding */
    }
  }
  await page.route('**/app-reader/unread**', holdRead)
  await refreshBtn.click()
  await sleep(600) // deep inside the held read, long before it can resolve
  const duringRead = await warningText()
  const marginMs = standingAt === null ? null : Date.now() - standingAt
  await sleep(2_200) // let the held read drain BEFORE tearing the route down
  await page.unroute('**/app-reader/unread**', holdRead)

  assert(heldReads > 0, `case 3: the read was actually held (${heldReads}) — without this the window does not exist`)
  // THE MARGIN IS ASSERTED, NOT ASSUMED. If the sample lands past the floor the
  // message may have self-cleared, and an absent failure would then read as a
  // pass for the wrong reason. Failing loudly here says "the case is wrong",
  // which is the correct finding.
  assert(
    marginMs !== null && marginMs < FLOOR_MS,
    `case 3: the sample landed ${marginMs}ms after appearance, inside the ${FLOOR_MS}ms floor — so an absent failure means the TAP cleared it`,
  )
  assert(
    !new RegExp(FAILURE_TEXT, 'i').test(duringRead),
    `the next tap clears the standing failure at its FIRST step, not after its read (got ${JSON.stringify(duringRead)})`,
  )
}

// CASE 4 — the ENQUEUE failing outright also renders, and it is a different
// message. This path is local and synchronous: no job, no probe, no delivery
// bound. It was absent from the first draft of the spec's own state table.
//
// It obeys the SAME band — the amendment is about the button's label, not about
// which failure wrote it, so a message exempt from the ceiling would rebuild the
// rejected behaviour on the other path.
await waitTerminal({ timeoutMs: 20_000 }) // let case 3's kick settle so it cannot interleave
await page.route('**/app-feeds/kick-refresh', (route) => route.fulfill({ status: 500, body: '{"ok":false}' }))
let routeFired = 0
page.on('response', (r) => {
  if (r.url().includes('/app-feeds/kick-refresh')) routeFired += 1
})
await refreshBtn.click()
const enqueueAt = await waitForVisible(new RegExp(ENQUEUE_FAILURE_TEXT, 'i'), 20_000)
assert(routeFired > 0, `the kick endpoint was actually intercepted (${routeFired}) — without this the case is untested`)
assert(
  enqueueAt !== null,
  `an enqueue failure renders "${ENQUEUE_FAILURE_TEXT}" in the visible label (got ${JSON.stringify(await warningText())})`,
)
if (enqueueAt !== null) {
  // MEASURED AS A LIFETIME, not sampled at the floor and again at the ceiling.
  // Polling to disappearance and asserting the span against both bounds records
  // the real number in the log — so a build sitting at 1.9s or at 9.9s is
  // visible as such instead of only reporting which bound it broke.
  //
  // It also removes a real brittleness: the id is SHARED, so a late-arriving
  // job outcome can rewrite this toast's text mid-band. A fixed sample at the
  // floor reads that as an absent failure; a lifetime poll on the toast's
  // PRESENCE does not care which of the two messages it is carrying.
  let enqueueGoneAt = null
  while (Date.now() < enqueueAt + CEILING_MS + 1_000) {
    if ((await warningCount()) === 0) {
      enqueueGoneAt = Date.now()
      break
    }
    await sleep(100)
  }
  const enqueueLifetime = enqueueGoneAt === null ? null : enqueueGoneAt - enqueueAt
  console.log(`   (enqueue failure visible for ~${enqueueLifetime ?? 'still standing'}ms — band is ${FLOOR_MS}-${CEILING_MS}ms)`)
  assert(
    enqueueLifetime !== null && enqueueLifetime >= FLOOR_MS,
    `FLOOR: the enqueue failure stays readable at least ${FLOOR_MS}ms (lived ${enqueueLifetime}ms)`,
  )
  assert(
    enqueueLifetime !== null && enqueueLifetime <= CEILING_MS,
    `CEILING: the enqueue failure also reverts within ${CEILING_MS}ms (lived ${enqueueLifetime}ms)`,
  )
}
await page.unroute('**/app-feeds/kick-refresh')

// CASE 5 — THE PER-FEED CONTROL CLEARS AT ITS FIRST SYNCHRONOUS STEP TOO.
//
// AC 34's clear rule is about the TAP, not the read, and the sidebar's per-feed
// Refresh reaches `kickRefresh` with NO read at all. Specifying the rule in
// terms of the read (as an earlier draft of the plan did) left this path with no
// clear site and made a forbidden frame reachable: a kick outstanding beside a
// stale verdict from the tap before it.
//
// This control ALREADY complies — `setKickStatus(null)` precedes `kickRefresh`'s
// first `await` — so the case exists to PIN that, and its mutant has to move the
// clear past the enqueue's `await fetch`. The enqueue is budgeted under 200ms
// (AC 13), so the window is slowed here for the same reason case 3 slows the
// read: without it the mutant lands after the clear either way and passes.
{
  const standingAt = await establishFailure('case 5')

  let heldKicks = 0
  const holdKick = async (route) => {
    heldKicks += 1
    if (heldKicks === 1) await sleep(2_000)
    try {
      await route.continue()
    } catch {
      /* torn down mid-sleep; not a finding */
    }
  }
  await page.route('**/app-feeds/kick-refresh', holdKick)

  await page.locator('[data-testid="feed-row-menu-trigger"]').first().click()
  const perFeed = page.locator('[data-testid="refresh-feed-row"]').first()
  assert((await perFeed.count()) > 0, 'case 5: the per-feed Refresh control is reachable')
  const kickEnded = nextKick('case 5')
  await perFeed.click()
  await sleep(600) // inside the held enqueue, long before it can resolve
  const duringKick = await warningText()
  const marginMs = standingAt === null ? null : Date.now() - standingAt
  await sleep(2_200)
  await page.unroute('**/app-feeds/kick-refresh', holdKick)
  await kickEnded()

  assert(heldKicks > 0, `case 5: the enqueue was actually held (${heldKicks}) — without this the window does not exist`)
  // Same margin discipline as case 3, and it matters more here: this path adds
  // a menu-open click between appearance and sample, so the offset is larger
  // and closer to the floor.
  assert(
    marginMs !== null && marginMs < FLOOR_MS,
    `case 5: the sample landed ${marginMs}ms after appearance, inside the ${FLOOR_MS}ms floor — so an absent failure means the TAP cleared it`,
  )
  assert(
    !new RegExp(FAILURE_TEXT, 'i').test(duringKick),
    `case 5: the PER-FEED tap also clears the standing failure at its FIRST step (got ${JSON.stringify(duringKick)})`,
  )
}

// CASE 6 — THE CEILING HOLDS WHEN A READ IS STILL IN FLIGHT.
//
// This is the case that forbids the OLD `refreshing` guard on the auto-clear
// effect, and nothing else here would catch its return. AC 34's own overlap
// scenario: an acceleration tick delivers the FIRST kick's `failed` while the
// SECOND kick's read is still running, so the failure text appears at a moment
// when `refreshing` is true. A countdown guarded on `refreshing` cannot start
// until the read finishes, which pushes the message past the ceiling — the
// contract is measured from APPEARANCE, and the user cannot see whose read is
// in flight.
//
// Staging is deterministic rather than lucky. The probe is fulfilled 503 for
// the whole first leg, which `useNewItemsProbe` treats as "skip this tick"
// (`if (!res.ok || cancelled) return`) — so the job can reach `failed` in Mongo
// with the client still blind to it. Then the read is held open, the tap is
// made, and only THEN is the probe released, so delivery necessarily lands
// inside the held read.
//
// The discriminator is the button's own `disabled` at the moment the label
// reverts: still disabled means `refreshing` was still true, which is precisely
// the state the old guard would have refused to clear in.
{
  const blindProbe = (route) => route.fulfill({ status: 503, body: '' })
  await page.route('**/app-reader/probe**', blindProbe)

  if (feedKey) await db.collection('feedFetchClaims').deleteMany({ feed: String(feedKey) })
  await db.collection('refresh-outcomes').deleteMany({ user: { $in: userKeys } })
  await refreshBtn.click()
  const s = await waitTerminal()
  assert(s === 'failed', `case 6: leg one's kick reached 'failed' in Mongo (got ${s})`)
  assert(!(await showsFailure()), 'case 6: the client is still blind to it (the probe is fulfilled 503)')

  // Leg two: hold the read wide open, tap, then release the probe.
  //
  // ⚠ THE HOLD AND THE WAIT ARE ONE NUMBER, NOT TWO, AND THEY WERE TWO. The hold
  // was 25 000ms and the wait below was 20 000ms, hand-tuned and independent, and
  // on 2026-09-11 this leg FAILED in the 74-member suite and passed on the suite's
  // own classifying retry. That is the signature of a window, not of a defect in
  // the product: nothing in this case's staging is probabilistic except whether a
  // probe tick lands inside the wait.
  //
  // WHY A TICK CAN MISS. Delivery rides `useNewItemsProbe`'s poll, which is
  // ACCELERATED to 3 000ms for 90 000ms after a Refresh and STEADY at 120 000ms
  // outside that window (`ACCEL_MS`, `ACCEL_WINDOW_MS`, `STEADY_MS` in
  // `src/app/_frontend/useNewItemsProbe.ts`). Three seconds fits inside twenty
  // many times over, so the margin looked enormous and was not: under a loaded
  // machine the whole leg dilates, and a 20 000ms wait bounded by a 25 000ms hold
  // leaves only 5 000ms of slack for everything else in the leg to overrun.
  //
  // THE FIX IS THE RELATIONSHIP, NOT A BIGGER NUMBER. The wait must expire well
  // INSIDE the hold, because the contract is that the failure appears while the
  // read is still in flight, and the assertion below it measures exactly that.
  // The two are written together, and NEITHER MAY BE EDITED ALONE: raising the
  // wait without raising the hold eats the slack again, and raising the hold
  // without a measured reason only makes the gate slower.
  //
  // THE HOLD IS UNCHANGED AT 25 000ms. It is the WAIT that moved, from 20 000ms to
  // 10 000ms, and that is the whole fix: delivery is MEASURED here at about
  // 2 000ms, so ten seconds is a five-fold margin and the hold keeps 15 000ms of
  // slack for the rest of the leg to overrun in. The old pairing left 5 000ms, and
  // the loaded 74-member run of 2026-09-11 consumed it.
  const HOLD_MS = 25_000
  const OVERLAP_WAIT_MS = 10_000

  // ⚠ A 60 000ms HOLD WAS TRIED HERE AND IS NOT THE ANSWER, but NOT for the reason
  // the first draft of this comment gave. Case 7 failed after that change, and the
  // first inference was that the hold's late unread read moved `cursorRef` under
  // `nextProbeState`. That inference was WRONG and is recorded because it was
  // nearly committed as fact. Case 7's real failure reads `got all-throttled`: this
  // gate is NOT re-runnable back to back, because a repeated run exhausts the
  // manual-refresh throttle, and the three runs that produced the evidence were
  // consecutive. With the state cleared the gate passes at either hold. The hold
  // stays at 25 000ms because nothing measured asks for more, not because more was
  // proven harmful.
  let heldReads = 0
  let holdReleased = false
  const holdRead = async (route) => {
    heldReads += 1
    if (heldReads === 1) await sleep(HOLD_MS)
    holdReleased = true
    try {
      await route.continue()
    } catch {
      /* torn down mid-sleep; not a finding */
    }
  }
  await page.route('**/app-reader/unread**', holdRead)
  const kickEnded = nextKick('case 6')
  await refreshBtn.click()
  await sleep(800)
  assert(await isRefreshing(), 'case 6: the read is in flight (the button is disabled) before the failure is delivered')

  // Count the probe's own ticks across the wait. Without this, a wait that
  // expires is ambiguous between the two explanations that matter: the product
  // never delivered the failure, or the poll never ran at all. The first is a
  // finding and the second is this leg failing to stage itself, and a bare
  // timeout cannot tell them apart. That ambiguity is what made the 2026-09-11
  // failure cost a run to classify.
  let probeTicks = 0
  const countProbe = (req) => {
    if (req.url().includes('/app-reader/probe')) probeTicks += 1
  }
  page.on('requestfinished', countProbe)
  await page.unroute('**/app-reader/probe**', blindProbe)

  const waitStartedAt = Date.now()
  const overlapAt = await waitForVisible(new RegExp(FAILURE_TEXT, 'i'), OVERLAP_WAIT_MS)
  const waitedMs = Date.now() - waitStartedAt
  page.off('requestfinished', countProbe)
  // ONE tick, not two, and the first run of this check got the threshold wrong.
  // The wait RETURNS THE MOMENT the failure appears, so a healthy leg is over
  // after the first unblinded tick delivers it: asking for two asserts that the
  // product was SLOW. Measured here, delivery arrives on tick 1 in about three
  // seconds. One is what the precondition actually needs, because its whole job
  // is to separate "the poll never ran" from "the poll ran and the product
  // delivered nothing", and zero ticks is the only reading that means the first.
  assert(
    probeTicks >= 1,
    `case 6 precondition: the probe actually polled while the read was held (${probeTicks} tick(s) in ${waitedMs}ms of a ${OVERLAP_WAIT_MS}ms budget) — without this a missing failure below is unattributable`,
  )
  assert(
    overlapAt !== null,
    `case 6: the failure was delivered DURING the held read (got ${JSON.stringify(await warningText())}, after ${probeTicks} probe tick(s) in ${waitedMs}ms)`,
  )
  const refreshingAtAppearance = await isRefreshing()
  assert(refreshingAtAppearance, 'case 6: `refreshing` was still true when the failure appeared — this is what stages the overlap')

  if (overlapAt !== null) {
    let clearedAt = null
    let refreshingAtClear = null
    while (Date.now() < overlapAt + CEILING_MS) {
      if (!(await showsFailure())) {
        clearedAt = Date.now()
        refreshingAtClear = await isRefreshing()
        break
      }
      await sleep(100)
    }
    assert(
      clearedAt !== null,
      `case 6: the CEILING holds mid-read — reverted within ${CEILING_MS}ms of appearing (got ${JSON.stringify(await warningText())})`,
    )
    // Without this the case could pass for the wrong reason: if the read had
    // already resolved, `kickRefresh`'s own clear would have wiped the message
    // and a guarded build would look compliant.
    assert(
      refreshingAtClear === true && !holdReleased,
      `case 6: it cleared while the read was STILL in flight (refreshing=${refreshingAtClear}, holdReleased=${holdReleased}) — a build guarded on \`refreshing\` cannot do this`,
    )
    if (clearedAt !== null) console.log(`   (mid-read visible for ~${clearedAt - overlapAt}ms)`)
  }

  // Drain the hold before tearing the route down, by WAITING ON THE EVENT rather
  // than on a number. This was `await sleep(26_000)`, one more hand-tuned constant
  // tied to the old 25 000ms hold, and it had to be found and edited by hand every
  // time the hold moved. Polling the flag the handler itself sets costs nothing and
  // cannot drift out of step with `HOLD_MS`. The deadline exists only so a handler
  // that never runs cannot hang the gate.
  const drainDeadline = Date.now() + HOLD_MS + 10_000
  while (!holdReleased && Date.now() < drainDeadline) await sleep(200)
  assert(
    holdReleased,
    `case 6 teardown: the held read released before the route was torn down (holdReleased=${holdReleased})`,
  )
  await page.unroute('**/app-reader/unread**', holdRead)
  await kickEnded()
}

// CASE 7 — A TAP WHOSE ENQUEUE FAILS RENDERS ITS WARNING EVEN WITH ONE STANDING.
//
// THE CASE THE WHOLE DEFER MECHANISM EXISTS FOR (spec mutant (8)). Sonner does
// not remove a dismissed toast from the array it renders: `dismiss` publishes
// `{id, dismiss: true}`, the Toaster stamps `{...t, delete: true}`, and only
// later is the entry filtered out. Re-raising the same id in the meantime takes
// `create`'s already-exists branch, which merges `{...existing, ...incoming}` —
// and the incoming payload has no `delete` key, so `delete: true` SURVIVES and
// the re-raised toast never renders. Silently.
//
// The existing enqueue-failure case (case 4) runs from a clean DOM and CANNOT
// see this: with nothing standing, the tap's dismiss is a no-op and no flag is
// ever set. This case establishes a standing warning first, which is what arms
// the trap.
//
// The spec forbids the two obvious fixes — a distinct id breaks the single-id
// rule that mutant (6) pins, and dismiss-and-re-raise IS the trap — so the raise
// is deferred past the window instead.
{
  const standingAt = await establishFailure('case 7')
  assert(standingAt !== null && (await warningCount()) === 1, 'case 7: a warning is standing before the tap')

  await page.route('**/app-feeds/kick-refresh', (route) => route.fulfill({ status: 500, body: '{"ok":false}' }))
  await refreshBtn.click()
  const reRaisedAt = await waitForVisible(new RegExp(ENQUEUE_FAILURE_TEXT, 'i'), 20_000)
  await page.unroute('**/app-feeds/kick-refresh')

  assert(
    reRaisedAt !== null,
    `case 7: the enqueue failure RENDERS even though a warning stood and was dismissed (got ${JSON.stringify(await warningText())})`,
  )

  // ⚠ APPEARANCE IS NOT ENOUGH, AND A SURVIVING MUTANT PROVED IT.
  //
  // The first version of this case asserted only that the toast appeared, and
  // the "no defer" mutant PASSED it. Under the trap the re-raised toast really
  // does enter the DOM: the merge preserves `delete: true`, but the entry is not
  // removed until `deleteToast`'s `setTimeout(TIME_BEFORE_UNMOUNT)` fires ~200ms
  // later. A poll looking for appearance catches that transient and calls it a
  // render.
  //
  // The contract is that the warning STANDS — the same floor every other failure
  // obeys. A swallowed re-raise cannot reach it, so the floor is what
  // discriminates. Measured as a lifetime, like case 4, so the log records how
  // long it actually lived rather than only which bound broke.
  let goneAt = null
  while (Date.now() < reRaisedAt + CEILING_MS + 1_000) {
    if ((await warningCount()) === 0) {
      goneAt = Date.now()
      break
    }
    await sleep(50)
  }
  const lifetime = goneAt === null ? null : goneAt - reRaisedAt
  console.log(`   (case 7 re-raise visible for ~${lifetime ?? 'still standing'}ms — must clear ${FLOOR_MS}ms)`)
  assert(
    lifetime !== null && lifetime >= FLOOR_MS,
    `case 7: the re-raised warning STANDS for the floor rather than flashing and being swallowed (lived ${lifetime}ms)`,
  )

  // Still one toast, not two: the re-raise replaced the standing warning rather
  // than stacking beside it.
  assert((await warningCount()) <= 1, `case 7: the re-raise replaced the standing warning (${await warningCount()} standing)`)
}

// CASE 8 — ONE CLOCK, DIRECTION TWO: a USER DISMISSAL clears the live region.
//
// Case 2 covers auto-expiry. The spec requires BOTH directions, and they fail
// differently: a build clearing the region from its own `setTimeout` passes the
// auto-expiry check by coincidence — the two timers are the same length — and
// fails only when a user ends the toast early.
{
  await establishFailure('case 8')
  assert(
    new RegExp(FAILURE_TEXT, 'i').test(await liveRegionText()),
    'case 8: the live region carries the failure before the dismissal',
  )

  // ⚠ THE WHOLE VALUE OF THIS CASE IS THAT THE DISMISSAL REALLY HAPPENS, AND TWO
  // EARLIER VERSIONS SILENTLY DID NOT.
  //
  // (1) It clicked `[data-close-button]` and fell back to an Escape keydown.
  //     Neither dismisses in this build: `sonner.tsx` sets no `closeButton`, so
  //     that element does not exist, and sonner's Escape handler tests
  //     `event.code`, requires focus inside the toaster, and only calls
  //     `setExpanded(false)`. The toast auto-expired and the case passed on the
  //     path case 2 already covers. A build with `onDismiss` removed passed it
  //     unchanged.
  // (2) It then dragged with the mouse, past sonner's 45px `SWIPE_THRESHOLD`,
  //     and still measured the toast auto-closing on its own ~4s timer. The
  //     cause was NOT that Playwright cannot reach sonner's pointer handlers —
  //     it can. It was that the drag was aimed at a point that was not on the
  //     toast yet.
  //
  // ⚠ THE TOAST SLIDES IN, AND THE GRAB MUST WAIT FOR IT. Sonner renders a
  // bottom-anchored toast at `translateY(100%)` and animates it up over 400ms
  // once `data-mounted` flips. Measured here, viewport 900: the box walks
  // top 875 → 864 → 845 → 833 → 827 → 823 and settles at top 823. Early in that
  // walk the toast's lower half is BELOW the viewport, where `elementFromPoint`
  // returns null and every pointer event lands on `<html>`. It is the ENTER
  // TRANSITION, not `expand` and not the size of the stack — a settled toast is
  // always comfortably in view. So the fix is to wait for the box to stop
  // moving, not to clamp a coordinate.
  //
  // This wait is a FLAKE GUARD, not a guarded invariant: removing it fails only
  // on the timing draws where the poll lands early in the transition, so it has
  // no deterministic mutant and none is claimed for it.
  const settledBox = async () => {
    let last = null
    const deadline = Date.now() + 3_000
    while (Date.now() < deadline) {
      const b = await page.locator(WARNING_TOAST).boundingBox().catch(() => null)
      // SIZE IS COMPARED, NOT JUST POSITION, because the grab is computed from
      // `box.height`. Height does not animate today (`expand` sets
      // `--initial-height: auto`), but a warning toast that grew a description
      // could settle its position one render before its height, and a grab from
      // the pre-growth height would land on text rather than padding — cause 2
      // again, wearing a failure message that blames the app.
      if (
        b !== null &&
        last !== null &&
        // On a busy machine it can also stand still below the window, before it slides in.
        b.y + b.height <= page.viewportSize().height &&
        Math.abs(b.y - last.y) < 0.5 &&
        Math.abs(b.x - last.x) < 0.5 &&
        Math.abs(b.height - last.height) < 0.5 &&
        Math.abs(b.width - last.width) < 0.5
      )
        return b
      last = b
      await sleep(60)
    }
    return null
  }
  const box = await settledBox()
  assert(box !== null, 'case 8: the warning toast settles at a stable position to grab')

  // ⚠ AND THE GRAB MUST NOT START ON THE TEXT. Sonner's `onPointerMove` returns
  // early whenever `window.getSelection().toString().length > 0`, so a drag that
  // begins on the toast's message selects that text on the first move and every
  // later move is ignored: `--swipe-amount-x` stays `0px`, `pointerup` reads it
  // as under the 45px threshold, and nothing is dismissed. Measured directly —
  // grabbing the centre gives `ax=0px, selectionLen=6`; the same gesture from
  // the padding gives `ax=200px` and the toast goes in ~170ms. So the grab is
  // the toast's own bottom-left padding, which is also where a thumb lands.
  const grab = box === null ? null : { x: box.x + 6, y: box.y + box.height - 6 }

  // A hit test BEFORE the gesture, so a layout change that moves the toast out
  // from under the pointer names itself instead of surfacing as a mystery.
  // `BUTTON` is excluded because sonner's `onPointerDown` returns early on one
  // (it never arms `pointerStartRef`), so a warning toast that later grows an
  // action button under the grab point would swallow the swipe silently.
  const under =
    grab === null
      ? null
      : await page.evaluate(
          ([x, y]) => {
            const el = document.elementFromPoint(x, y)
            if (el === null) return 'nothing-there'
            if (el.tagName === 'BUTTON' || el.closest('button') !== null) return 'button'
            return el.closest('[data-sonner-toast]')?.getAttribute('data-type') ?? 'not-a-toast'
          },
          [grab.x, grab.y],
        )
  assert(under === 'warning', `case 8: the grab point is over the WARNING toast and not a button (got ${under})`)

  // ⚠ THE PROOF THAT THE GESTURE LANDED IS TAKEN FROM SONNER, NOT INFERRED FROM
  // THE OUTCOME. A missed swipe and a broken `onDismiss` both end with the toast
  // gone and the region still set, which is the ambiguity that let two earlier
  // versions of this case mislead. Sonner stamps `data-swipe-out="true"` on the
  // element only inside the `onPointerUp` branch that clears `SWIPE_THRESHOLD`
  // and calls `toast.onDismiss`, so observing that attribute is a direct
  // observation of the swipe being accepted. Recorded through a MutationObserver
  // installed BEFORE the gesture, because the element is unmounted 200ms later
  // and polling for it would be a race.
  await page.evaluate(() => {
    window.__riverbedSwipeOut = false
    const obs = new MutationObserver((records) => {
      for (const r of records) {
        const t = r.target
        if (t.getAttribute?.('data-type') === 'warning' && t.getAttribute('data-swipe-out') === 'true') {
          window.__riverbedSwipeOut = true
        }
      }
    })
    obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-swipe-out'] })
    window.__riverbedSwipeObserver = obs
  })

  // Sonner locks the swipe axis from React state written by the first
  // `pointermove`, and reads `--swipe-amount-*` off the DOM at `pointerup`, so
  // the gesture needs several moves and a beat for the commit. One stepped move
  // plus a short settle does both. The clock starts AFTER the gesture: the
  // gesture's own round trips are Playwright's latency, not the app's.
  if (grab !== null) {
    await page.mouse.move(grab.x, grab.y)
    await page.mouse.down()
    await page.mouse.move(grab.x + 200, grab.y, { steps: 12 })
    await sleep(120)
    await page.mouse.up()
  }
  const dismissedAt = Date.now()

  assert(
    await page.evaluate(() => window.__riverbedSwipeOut === true),
    'case 8: sonner accepted the gesture as a swipe — the dismissal is real, not an auto-expiry in disguise',
  )

  // ⚠ THE WINDOW MUST BE SHORTER THAN THE TOAST'S OWN DURATION (~4s), OR
  // `onAutoClose` RESCUES THE MUTANT AND THIS PASSES AGAINST A BUILD WITH
  // `onDismiss` REMOVED. A real swipe clears in ~450ms including the gesture;
  // 1500ms is generous against that and still well under the shortest
  // auto-close.
  const DISMISS_WINDOW_MS = 1_500
  let toastGone = null
  let clearedAfter = null
  while (Date.now() < dismissedAt + DISMISS_WINDOW_MS) {
    if (toastGone === null && (await warningCount()) === 0) toastGone = Date.now() - dismissedAt
    if (clearedAfter === null && (await liveRegionText()) === '') clearedAfter = Date.now() - dismissedAt
    if (toastGone !== null && clearedAfter !== null) break
    await sleep(25)
  }
  console.log(`   (case 8 swipe: toast gone ~${toastGone}ms, live region cleared ~${clearedAfter}ms after the gesture, window ${DISMISS_WINDOW_MS}ms)`)
  // `grab !== null` is part of the condition on purpose. With no grab there is
  // no gesture, and "no toast standing" would otherwise satisfy this assertion
  // in a run where nothing was ever swiped — a false `ok:` line in exactly the
  // transcript this case has already been misread from twice.
  assert(
    grab !== null && toastGone !== null,
    `case 8: the swipe actually dismissed the toast well before its own timer (${await warningCount()} still standing)`,
  )
  // Guarded the same way and for the same reason: with no grab there is no
  // gesture, and the live region is ALREADY empty on that path because the toast
  // auto-expired during the settle poll. Ungated, this printed `ok:` in a run
  // where nothing was dismissed.
  assert(
    grab !== null && clearedAfter !== null,
    `case 8: the live region shares the TOAST's clock — a user dismissal clears it too (got ${JSON.stringify(await liveRegionText())})`,
  )

  // THE POINTER IS PARKED, AND NOT FOR THE REASON THIS COMMENT FIRST GAVE. It
  // said the drag leaves the toaster mid-gesture. It does not: the toaster and
  // the toast both span x 900-1256 in this viewport, and a 200px drag from
  // x≈906 ends at x≈1106, still on the toast. So no boundary event fires at all
  // and `expanded` stays latched simply because the pointer is still resting
  // there — which makes the park MORE necessary, not less. `expanded` is one of
  // the three conditions that PAUSE every toast's duration timer. Cases 9 and 10
  // both reload first, so nothing downstream depends on this today; the park
  // keeps it that way for a case inserted here later, which would otherwise sit
  // on a toast that never expires and read as a broken ceiling in the app.
  await page.mouse.move(8, 8)

  // Tear the observer down with it. It watches all of `document.body` with
  // `subtree: true`, and a case inserted here later would otherwise inherit both
  // a live observer and an already-true flag.
  await page.evaluate(() => {
    window.__riverbedSwipeObserver?.disconnect()
    delete window.__riverbedSwipeObserver
    delete window.__riverbedSwipeOut
  })
}

// CASE 9 — WHEN BOTH AXES SPEAK, BOTH CAN BE READ.
//
// REGRESSION, FOUND BY NICK AT THE 2026-08-02 WALKTHROUGH: "the toast stacking
// isn't working, it just looks like there's an error and no success."
//
// Both toasts were in the DOM and the gates were green, because every assertion
// here checked PRESENCE. Sonner collapses a stack by default: the front toast
// renders full size and the ones behind are scaled to 0.95 and translated up, so
// only a sliver of the second one's top edge is visible. Measured before the
// fix: the read's "Nothing new" sat at opacity 1 with
// `transform: matrix(0.95, 0, 0, 0.95, 0, -14)`, completely behind the warning.
//
// It always hid the READ's answer specifically, never the warning, because
// sonner PREPENDS and the kick's warning always lands last. So the axis that
// answered the question the user actually asked was the one that disappeared.
//
// Presence is not legibility, and this case is the difference.
{
  await db.collection('refresh-outcomes').deleteMany({ user: { $in: userKeys } })
  if (feedKey) await db.collection('feedFetchClaims').deleteMany({ feed: String(feedKey) })
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(800)

  await page.route('**/app-feeds/kick-refresh', (route) => route.fulfill({ status: 500, body: '{"ok":false}' }))
  await refreshBtn.click()
  // Long enough for the read to settle and the deferred warning to land, short
  // enough that neither has expired.
  await sleep(1_400)

  const laid = await page.evaluate(() => {
    const els = [...document.querySelectorAll('[data-sonner-toast]')]
    return els.map((el) => {
      const r = el.getBoundingClientRect()
      const m = new DOMMatrixReadOnly(getComputedStyle(el).transform)
      return {
        type: el.getAttribute('data-type'),
        isRead: el.classList.contains('riverbed-read-toast'),
        scaleX: m.a,
        scaleY: m.d,
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
      }
    })
  })
  await page.unroute('**/app-feeds/kick-refresh')

  const readToast = laid.find((t) => t.isRead)
  const warnToast = laid.find((t) => t.type === 'warning')
  assert(Boolean(readToast) && Boolean(warnToast), `case 9: both axes raised a toast (saw ${laid.length}: ${laid.map((t) => t.type).join(', ')})`)

  if (readToast && warnToast) {
    // NEITHER IS SHRUNK. A collapsed stack scales the ones behind to 0.95, which
    // is the exact signature of the defect.
    for (const t of [readToast, warnToast]) {
      const label = t.isRead ? "the read's" : "the kick's"
      assert(
        Math.abs(t.scaleX - 1) < 0.01 && Math.abs(t.scaleY - 1) < 0.01,
        `case 9: ${label} toast renders at full scale, not collapsed behind the other (scale ${t.scaleX.toFixed(2)})`,
      )
    }
    // AND THEY DO NOT OVERLAP. Full scale alone is not enough — two full-size
    // toasts drawn on top of each other would pass the check above.
    const overlapY = Math.min(readToast.bottom, warnToast.bottom) - Math.max(readToast.top, warnToast.top)
    const overlapX = Math.min(readToast.right, warnToast.right) - Math.max(readToast.left, warnToast.left)
    const overlaps = overlapY > 0 && overlapX > 0
    console.log(`   (read toast ${Math.round(readToast.top)}-${Math.round(readToast.bottom)}, warning ${Math.round(warnToast.top)}-${Math.round(warnToast.bottom)})`)
    assert(!overlaps, `case 9: the two toasts do not overlap — both are readable at once (vertical overlap ${Math.round(overlapY)}px)`)
  }
}

// CASE 10 — an enqueue failure from a CLEAN DOM gets its full band.
//
// ⚠ THIS WAS WRITTEN AS A DETERMINISTIC REPRODUCTION OF THE WALKTHROUGH BUG AND
// IT IS NOT ONE. Read that before trusting it.
//
// The hypothesis was: the hazard needs NOTHING standing at the tap, so no defer
// window is opened, and a raise landing in the same frame as the clear's
// still-queued `requestAnimationFrame` gets flagged `delete: true` and removed
// at `TIME_BEFORE_UNMOUNT`. That mechanism is real and verified in sonner's
// source. But this staging does NOT trigger it: run against the conditional-stamp
// build that still has the defect, this case reported 4215ms and 4170ms — clean
// passes — while CASE 4 failed at 206ms in the same run.
//
// So the reproducing condition is something case 4 inherits from case 3 and this
// case does not, and it has not been identified. Case 4 remains the only place
// the defect has ever been observed, and it observes it INTERMITTENTLY: four
// failures at ~206ms across roughly nine runs.
//
// Kept anyway, because it is honest coverage of a path nothing else covers (an
// enqueue failure from a clean DOM) and it costs one tap. It must not be cited
// as evidence that the defect is fixed.
{
  await db.collection('refresh-outcomes').deleteMany({ user: { $in: userKeys } })
  if (feedKey) await db.collection('feedFetchClaims').deleteMany({ feed: String(feedKey) })
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(1_000)
  assert((await warningCount()) === 0, 'case 10: nothing is standing before the tap — this is the condition that reproduces it')

  // ABORTED, NOT FULFILLED, AND THAT IS THE WHOLE POINT. A fulfilled 500 still
  // costs a response round trip, which is long enough that the clear's queued
  // `requestAnimationFrame` has already run — over an empty list, harmlessly —
  // before the raise happens. Aborting makes `fetch` reject in the same frame,
  // so the raise lands BEFORE that rAF, which is the only ordering in which the
  // flag can hit the new toast.
  await page.route('**/app-feeds/kick-refresh', (route) => route.abort())
  await refreshBtn.click()
  const at = await waitForVisible(new RegExp(ENQUEUE_FAILURE_TEXT, 'i'), 20_000)
  assert(at !== null, `case 10: the enqueue failure rendered at all (got ${JSON.stringify(await warningText())})`)

  let goneAt = null
  while (at !== null && Date.now() < at + CEILING_MS + 1_000) {
    if ((await warningCount()) === 0) {
      goneAt = Date.now()
      break
    }
    await sleep(50)
  }
  await page.unroute('**/app-feeds/kick-refresh')
  const lifetime = goneAt === null || at === null ? null : goneAt - at
  console.log(`   (case 10 lifetime ~${lifetime ?? 'still standing'}ms — must clear ${FLOOR_MS}ms)`)
  assert(
    lifetime !== null && lifetime >= FLOOR_MS,
    `case 10: a failure raised with nothing standing is NOT swallowed by the dismiss still in flight (lived ${lifetime}ms)`,
  )
}

await new Promise((r) => fixture.close(r))
await browser.close()
await mongo.close()

console.log(failures === 0 ? '\ngate-kick-failure: PASS' : `\ngate-kick-failure: ${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
