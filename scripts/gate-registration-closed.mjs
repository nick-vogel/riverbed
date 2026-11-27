// Gate: CLOSED REGISTRATION LEAKS NOTHING (spec S3), phase 3 step 4 of the
// accounts/auth/privacy epic.
//
// With REGISTRATION_OPEN=false, the /login magic-link flow must produce the
// SAME UI outcome for an unknown email as for a known one, and no mail may
// reach the unknown address. The server-side suppression branch under test
// lives in src/lib/auth.ts: the magic-link sender returns early for an unknown
// address when registration is closed, so the mail never sends, and
// `disableSignUp` on both the magic-link and OTP plugins keeps the verify step
// closed. Nothing in this epic adds a response that distinguishes registered
// from unregistered emails, and this gate is what keeps that true.
//
// TIMING IS EXPLICITLY OUT OF SCOPE. The known-email path does real work
// (build the token, send the mail) that the unknown-email path skips, so an
// equal-latency assertion would be permanently flaky over a side channel
// nobody can practically exploit here. The comparison is UI outcome plus
// mailbox contents, nothing else.
//
// THE GUARD COMES FIRST, and it is the most important line in the file. The
// REGISTRATION_OPEN env var belongs to the SERVER, not to this gate, so a run
// against the ordinary open-registration dev server would exercise a code
// path this gate does not measure and green-light the wrong thing entirely.
// The gate therefore refuses to run the flow at all unless /auth-meta reports
// registrationOpen: false.
//
// Run against a server started with REGISTRATION_OPEN=false:
//   BASE_URL=http://localhost:<closed-port> node scripts/gate-registration-closed.mjs
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Anchor every relative path to THIS checkout, whatever directory the invoking
// shell stands in; the database handle below is anchored the same way through
// scripts/lib/mongo-url.mjs.
runFromRepoRoot()

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

// ─── the guard: refuse to measure an open server ────────────────────────────
// Abort NON-ZERO before touching the database, seeding any fixture, or
// launching a browser. A gate that runs its flow against the open server
// passes for reasons that have nothing to do with the suppression branch.
let meta = null
try {
  const res = await fetch(`${BASE}/auth-meta`)
  meta = await res.json()
} catch (err) {
  console.error(`gate-registration-closed: GUARD: could not reach ${BASE}/auth-meta (${err?.message ?? err}). Aborting without running the flow.`)
  process.exit(1)
}
if (meta?.registrationOpen !== false) {
  console.error(
    `gate-registration-closed: GUARD: ${BASE}/auth-meta reports ${JSON.stringify(meta)}, not registrationOpen: false. ` +
      'This gate only means something against a server started with REGISTRATION_OPEN=false. Aborting without running the flow.',
  )
  process.exit(1)
}
console.log(`ok: guard: ${BASE}/auth-meta reports registrationOpen: false`)

// ─── harness ────────────────────────────────────────────────────────────────
let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ─── fixtures ───────────────────────────────────────────────────────────────
// BOTH addresses are freshly generated per run, suffixed with this run's
// Date.now() stamp (review finding M2: the freshness is stated here, not left
// to precedent). For the UNKNOWN address this is load-bearing twice over: a
// reused address could match a STALE Mailpit message from an earlier run and
// fail falsely, and an address that ever signed in before would be a KNOWN
// address, which would make the no-mail assertion pass vacuously via the
// wrong branch.
const stamp = Date.now()
const KNOWN = `gate-reg-closed-${stamp}-known@riverbed.test`
const UNKNOWN = `gate-reg-closed-${stamp}-unknown@riverbed.test`

// Registered before anything is seeded, so the throw path is covered too.
//
// ⚠ THE SHARED SWEEP IS KEYED ON PAYLOAD `users`, NOT ON BETTER AUTH `user`.
// cleanupFixtures resolves its userIds by querying the Payload `users`
// collection and EARLY-RETURNS when that finds nothing, before its Better
// Auth block runs. A known fixture seeded only into BA `user` (as the first
// version of this gate did) is therefore never swept and leaks one row per
// run, which is exactly the class _fixture-cleanup.mjs exists to prevent.
// That is why the seeding block below inserts a matching Payload `users` doc
// alongside the BA row: the Payload doc is what engages the sweep, and the
// sweep then takes the BA `user` row (and any session/account rows) with it.
// The residue assertion after cleanupRun() is the regression guard for this.
const FIXTURE_RE = new RegExp(`gate-reg-closed-${stamp}`)
const cleanupRun = onExitCleanupFixtures({ users: FIXTURE_RE })

{
  const mc = new MongoClient(MONGO)
  await mc.connect()
  const db = mc.db()
  // Clear the IP-scoped auth throttle first, as every signing gate does: the
  // magic-link send is capped at 5/hour/IP, and a second run inside a window
  // would otherwise die on a 429 before any assertion prints.
  await db.collection('rateLimit').deleteMany({})
  await db.collection('authOtpCounters').deleteMany({})
  // The KNOWN side of the comparison: a Better Auth identity row, which is
  // exactly what the suppression branch consults (countDocuments on `user`).
  // Seeded directly because the closed server, by design, offers no way to
  // register one.
  await db.collection('user').insertOne({
    name: '',
    email: KNOWN,
    emailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  // The matching Payload `users` doc. NOT part of what the gate measures: it
  // exists so cleanupFixtures finds a userId and its sweep engages (see the
  // warning at the cleanup registration above). Without it the sweep
  // early-returns and the BA `user` row above leaks permanently, one per run.
  await db.collection('users').insertOne({
    email: KNOWN,
    name: 'gate-reg-closed fixture',
    role: 'reader',
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  await mc.close()
}

// ─── the flow, once per address ─────────────────────────────────────────────
// A FRESH browser context per address: the claim under test is what one
// visitor sees for one address, so nothing may carry over between the two.
const requestLink = async (browser, email) => {
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const page = await ctx.newPage()
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a sign-in link")')
  const confirmed = await page
    .waitForSelector('text=Check your email for the sign-in link.', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  const alerts = await page.locator('[role="alert"]').allTextContents()
  // The whole rendered outcome, normalized, so the two runs can be compared
  // as one string rather than as a hand-picked list of elements.
  const outcome = ((await page.locator('main').innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim()
  await ctx.close()
  return { confirmed, alerts, outcome }
}

const mailpitCount = async (email) => {
  const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=10`).then((r) => r.json())
  return (j?.messages ?? []).length
}

const browser = await chromium.launch({ headless: true })
try {
  // KNOWN address first. Its delivered mail is the positive control that makes
  // the zero-mail assertion below non-vacuous: it proves the flow, the SMTP
  // path and the Mailpit search all work in THIS run, so "zero messages" for
  // the unknown address means suppression, not a broken channel.
  const known = await requestLink(browser, KNOWN)
  assert(known.confirmed, `known address: /login confirms with "Check your email for the sign-in link."`)
  assert(known.alerts.length === 0, `known address: no error alert is shown (got ${JSON.stringify(known.alerts)})`)

  let knownMail = 0
  for (let i = 0; i < 20 && knownMail === 0; i++) {
    knownMail = await mailpitCount(KNOWN)
    if (knownMail === 0) await sleep(400)
  }
  assert(knownMail > 0, `known address: the sign-in mail is delivered to Mailpit (positive control, ${knownMail} message(s))`)

  // UNKNOWN address, same flow, fresh context.
  const unknown = await requestLink(browser, UNKNOWN)
  assert(unknown.confirmed, `unknown address: /login confirms with the SAME "Check your email for the sign-in link."`)
  assert(unknown.alerts.length === 0, `unknown address: no error alert is shown (got ${JSON.stringify(unknown.alerts)})`)
  assert(
    unknown.outcome === known.outcome && unknown.outcome.length > 0,
    `unknown address: the rendered outcome is IDENTICAL to the known address's, so the response reveals nothing` +
      (unknown.outcome === known.outcome ? '' : ` (known: ${JSON.stringify(known.outcome)}; unknown: ${JSON.stringify(unknown.outcome)})`),
  )

  // NO mail for the unknown address. Polled over a window comfortably longer
  // than the delivery latency the positive control just measured, so a
  // slow-but-sent mail is caught rather than raced past.
  let unknownMail = 0
  for (let i = 0; i < 10; i++) {
    unknownMail = await mailpitCount(UNKNOWN)
    if (unknownMail > 0) break
    await sleep(400)
  }
  assert(unknownMail === 0, `unknown address: NO mail lands in Mailpit (found ${unknownMail})`)
} finally {
  await browser.close()
}

await cleanupRun()

// ─── residue assertion: the cleanup actually happened ───────────────────────
// The regression guard for the leak review-code round 1 found: the shared
// sweep is keyed on Payload `users`, so dropping the Payload seed above (or
// renaming the fixture out of the regex) silently strands the BA `user` row
// on every run. Counting BOTH collections for this run's stamp turns that
// regression into a red assertion instead of a quiet, permanent leak.
{
  const mc = new MongoClient(MONGO)
  await mc.connect()
  const db = mc.db()
  const authLeft = await db.collection('user').countDocuments({ email: FIXTURE_RE })
  const payloadLeft = await db.collection('users').countDocuments({ email: FIXTURE_RE })
  await mc.close()
  assert(
    authLeft === 0 && payloadLeft === 0,
    `cleanup leaves no residue for this run's stamp (Better Auth user: ${authLeft}, Payload users: ${payloadLeft})`,
  )
}

if (failures > 0) {
  console.error(`gate-registration-closed: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-registration-closed: all assertions passed')
