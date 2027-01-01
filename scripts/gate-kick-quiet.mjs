// Phase 6 (spec Phase E) Step 2 gate: THE KICK STAYS QUIET UNLESS IT FAILED
// (spec AC 34, kick axis — silence half).
//
// `ok`, `all-throttled` and `pending` render NOTHING: no label change, no live
// region, and no toast of their own. The read has already put the result on
// screen, so announcing that a background job the user never requested has
// finished is noise stacked on an answer already given.
//
// ⚠ REQUIRES `ALLOW_LOOPBACK_FETCH=1` ON THE DEV SERVER (like gate-refresh and
// gate-kick-outcome-latency). Without it the fixture fetch is rejected as an
// SSRF target and the add fails with "forbidden target: 127.0.0.1".
//
// HOW AN ABSENCE ASSERTION IS MADE NON-VACUOUS, which is the whole difficulty.
// "Nothing rendered" passes trivially if the outcome never happened — a broken
// kick, a job that never ran, a probe that never ticked would all report green.
// So every absence here is anchored on POSITIVE EVIDENCE that the outcome
// existed and had every opportunity to render:
//
//   1. the kick's job row is polled IN MONGO until it leaves `pending`, and its
//      terminal status is asserted to be the one this case is about;
//   2. only then does the gate wait out two full 3-second acceleration ticks,
//      which is when a rendering implementation would have painted;
//   3. and only then is the DOM asserted clean.
//
// Step 1 of that chain is what a naive version of this gate would omit, and
// omitting it is what would make the whole file green against a build where the
// kick is simply broken.
import { createServer } from 'node:http'

import { MongoClient, ObjectId } from 'mongodb'
import { chromium } from 'playwright'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { addFeedAndWait, playwrightCall } from './lib/feed-add.mjs'
import { laneFixturePort, mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const FIXTURE_PORT = laneFixturePort(39284)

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
  <title>Kick Quiet Fixture</title>
  <link href="http://example.invalid/quiet/"/>
  <id>urn:riverbed:gate-kick-quiet</id>
  <updated>2026-07-24T00:00:00.000Z</updated>${Array.from(
    { length: 3 },
    (_, i) => `
  <entry>
    <id>urn:riverbed:gate-kick-quiet:${i}</id>
    <title>Quiet fixture ${i}</title>
    <link href="http://example.invalid/quiet/${i}"/>
    <updated>${new Date(Date.UTC(2026, 6, 21 + i)).toISOString()}</updated>
    <summary>fixture ${i}</summary>
  </entry>`,
  ).join('')}
</feed>`

let fixtureHits = 0
const fixture = createServer((_req, res) => {
  fixtureHits += 1
  res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
  res.end(fixtureAtom())
})
try {
  await new Promise((resolve, reject) => {
    fixture.once('error', reject)
    fixture.listen(FIXTURE_PORT, '127.0.0.1', resolve)
  })
} catch (err) {
  console.error(`gate-kick-quiet: could not bind 127.0.0.1:${FIXTURE_PORT} (${err.code || err.message})`)
  process.exit(1)
}
const FIXTURE_URL = `http://127.0.0.1:${FIXTURE_PORT}/atom.xml`

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const stamp = Date.now()
// Registered HERE, not at the end: a gate that throws must still clean up,
// and that is the run you repeat while debugging.
const cleanupRun = onExitCleanupFixtures({ feeds: new RegExp(`127\\.0\\.0\\.1:${FIXTURE_PORT}`), users: new RegExp(`gate-kickquiet-${stamp}`) })

const email = `gate-kickquiet-${stamp}@riverbed.test`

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

// Waits for the background add job. `fixtureHits > 0` a few lines down is an
// assertion about a fetch the JOB makes, and the `feeds` lookup under it reads a
// doc the job writes, so an unwaited enqueue races both.
const add = await addFeedAndWait(playwrightCall(ctx.request, BASE), FIXTURE_URL)
assert(add.ok, `subscribed to the local fixture feed (${add.ok ? FIXTURE_URL : `${add.status}: ${add.error}`})`)
if (!add.ok) {
  if (/forbidden target/.test(JSON.stringify(add))) {
    console.error(
      '\ngate-kick-quiet: the dev server rejected a loopback fetch. Start it with ALLOW_LOOPBACK_FETCH=1 ' +
        '(and not NODE_ENV=production). See the header.\n',
    )
  }
  await new Promise((r) => fixture.close(r))
  await browser.close()
  await mongo.close()
  process.exit(1)
}
assert(fixtureHits > 0, `the fixture server served the add (${fixtureHits} hit(s))`)

// `user` is stored as an ObjectId by the Mongo adapter, so a bare string never
// matches — a silently non-matching query would poll forever and look like a
// product defect.
const userKeys = [userId, ...(ObjectId.isValid(userId) ? [new ObjectId(userId)] : [])]
const outcomeRow = () => db.collection('refresh-outcomes').findOne({ user: { $in: userKeys } })

const feedDoc = await db.collection('feeds').findOne({ url: FIXTURE_URL })
const feedKey = feedDoc?._id

/** Poll Mongo until this user's outcome row leaves `pending`. Returns its status. */
const waitTerminal = async (timeoutMs = 60_000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const o = await outcomeRow()
    if (o && o.status && o.status !== 'pending') return o.status
    await sleep(100)
  }
  return null
}

const kickOutcomeEl = page.locator('[data-testid="kick-outcome"]')
const refreshBtn = page.getByTestId('refresh-scope')
const labelText = async () => (await refreshBtn.textContent())?.trim() ?? ''
/** The warning toast's text, or '' when none stands. The kick's render since AC 34's second amendment. */
const warningToastText = () =>
  page.evaluate(() => {
    const t = document.querySelector('[data-sonner-toast][data-type="warning"]')
    return t ? (t.textContent ?? '').replace(/\s+/g, ' ').trim() : ''
  })

/**
 * Run one case: clear prior state, tap, prove the job reached `expected` in
 * Mongo, let two acceleration ticks pass, then assert the UI said nothing.
 */
const runQuietCase = async (name, expected, { clearClaim }) => {
  await db.collection('refresh-outcomes').deleteMany({ user: { $in: userKeys } })
  if (clearClaim && feedKey) await db.collection('feedFetchClaims').deleteMany({ feed: String(feedKey) })

  await page.reload({ waitUntil: 'networkidle' })
  await sleep(800)
  assert((await kickOutcomeEl.count()) === 0, `${name}: control — no outcome element on screen before the tap`)

  // ⚠ THE ABSENCE IS SAMPLED CONTINUOUSLY, NOT ONCE AT THE END, and that is not
  // a stylistic choice — the first version of this gate checked once after a 7s
  // settle and PASSED its own mutant. A rendering implementation would have
  // shown the outcome and then had it wiped by the 4-second
  // KICK_STATUS_VISIBLE_MS auto-clear, so a single late sample sees a clean DOM
  // and reports green against exactly the build this gate exists to reject.
  // The verification tolerance has to beat the defect's lifetime, so this polls
  // from before the tap until well past the outcome and asserts the outcome was
  // NEVER on screen at any point.
  let sawOutcomeEl = 0
  let sawStatusLabel = null
  let watching = true
  const watcher = (async () => {
    while (watching) {
      try {
        if ((await kickOutcomeEl.count()) > 0) sawOutcomeEl += 1
        // ⚠ RE-AIMED 2026-08-02 AT THE TOAST. This sampled the Refresh button's
        // own text, which AC 34's second amendment made a CONSTANT — so it can
        // no longer carry a status and the sample could never fire again,
        // leaving the assertion below permanently vacuous. The kick's render is
        // a warning toast now, so that is what "said nothing" has to mean.
        const t = (await warningToastText()) || ((await refreshBtn.textContent())?.trim() ?? '')
        if (/up to date|could not reach|could not start/i.test(t)) sawStatusLabel ??= t
      } catch {
        /* navigation churn between samples is not a finding */
      }
      await sleep(120)
    }
  })()

  await refreshBtn.click()
  const status = await waitTerminal()
  // THE ANCHOR. Without this the absence assertions below would pass against a
  // build where the kick never ran at all.
  assert(status === expected, `${name}: the kick's job actually reached '${expected}' in Mongo (got ${status})`)

  // Two full acceleration ticks (3s each) plus slack — the window in which a
  // rendering implementation would have painted the outcome, and longer than
  // the 4s auto-clear that would have hidden it from a single late sample.
  await sleep(7_000)
  watching = false
  await watcher

  assert(sawOutcomeEl === 0, `${name}: '${expected}' rendered NO live region at any point (${sawOutcomeEl} sightings)`)
  assert(
    sawStatusLabel === null,
    `${name}: '${expected}' never rendered a status, in the toast or the label (saw ${JSON.stringify(sawStatusLabel)})`,
  )
  const label = await labelText()
  assert(/^Refresh\b/.test(label), `${name}: the button settles on the affordance (got ${JSON.stringify(label)})`)
  // Scoped to WARNING toasts. The read legitimately raises its own toast on
  // every tap ("Nothing new"), so an unscoped count asserts something this gate
  // does not mean and would red on correct behaviour.
  const toasts = await page.locator('[data-sonner-toast][data-type="warning"]').count()
  assert(toasts === 0, `${name}: '${expected}' leaves no warning toast of its own behind (${toasts} on screen)`)
}

// CASE 1 — a kick that genuinely fetched. The claim taken by the `add` above is
// dropped first, so the job does real work and aggregates to `ok`.
await runQuietCase('ok', 'ok', { clearClaim: true })

// CASE 2 — a kick inside the claim window. The claim from case 1's fetch is
// still held, so every feed in scope is skipped before any network work and the
// job aggregates to `all-throttled`.
await runQuietCase('all-throttled', 'all-throttled', { clearClaim: false })

await new Promise((r) => fixture.close(r))
await browser.close()
await mongo.close()

// Per-run fixture cleanup (Asana 1217096119540802). This gate was one of the two
// named on that ticket. Scoped to THIS run's stamp so a concurrent lane's
// fixtures are never touched.
await cleanupRun()

console.log(failures === 0 ? '\ngate-kick-quiet: PASS' : `\ngate-kick-quiet: ${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
