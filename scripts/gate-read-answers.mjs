// Phase 6 (spec Phase E) Step 1 gate: THE READ ANSWERS THE QUESTION IT WAS ASKED
// (spec AC 34, read axis).
//
// From Nick at the AC 31 walkthrough: "it still went to checking, but is that
// necessary if it's polling?" It is not. Refresh is a read that puts articles on
// screen, so narrating the background kick reports on a job the user never asked
// for, on top of a result already visible. The read now answers, in three cases:
//
//   arrivals      -> "N new items"    (unchanged)
//   no arrivals   -> "Nothing new"    (was 'Checking your feeds')
//   superseded    -> nothing at all   (was 'Checking your feeds', about a
//                                      discarded response for a scope the user
//                                      may already have left)
//
// THE DISCRIMINATOR IS ARRIVALS, NOT LIST LENGTH, and case A below is the only
// assertion that can tell the difference. A list-length implementation passes a
// naive "empty scope says nothing new" check and then reports the whole list on
// every tap of a populated one. So case A taps a scope holding FOUR visible rows
// and requires "Nothing new" — the reading a length-based implementation cannot
// produce.
//
// ⚠ `serviceWorkers: 'block'` IS LOAD-BEARING, not hygiene. The reader registers
// a service worker, and a service worker proxies the page's fetch, so
// `page.route` never fires without this. Phase 4 shipped a gate that went green
// against a build known to be broken for exactly this reason; case C's
// interception is the same shape, so it gets the same guard AND a positive
// assertion that the route actually fired.
import { MongoClient } from 'mongodb'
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
  console.error('gate-read-answers: cannot bootstrap admin')
  process.exit(1)
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

// The fixture feed is `.invalid` and seeded through the ADMIN REST API, never
// `/app-feeds/add`. Two reasons: the add path fetches the feed (in its background
// job now, rather than inside the request, but it still fetches, and a `.invalid`
// host would fail the add outright), and this gate must never make an outbound
// request — it is measuring what a tap SAYS, not what a fetch returns.
const stamp = Date.now()
// Registered HERE, not at the end: a gate that throws must still clean up,
// and that is the run you repeat while debugging.
const cleanupRun = onExitCleanupFixtures({ feeds: new RegExp(`gate-readanswers-${stamp}`), users: new RegExp(`gate-readanswers-${stamp}`) })

const feedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: {
      canonicalUrl: `gate-readanswers-${stamp}.invalid/f`,
      url: `https://gate-readanswers-${stamp}.invalid/f`,
      title: 'Read Answers Outlet',
    },
  })
).json?.doc?.id
assert(Boolean(feedId), 'admin fixture feed created')

const addItem = (i) =>
  api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `gate-readanswers-${stamp}-${i}`,
      title: `Read-answers fixture ${i}`,
      url: `https://gate-readanswers-${stamp}.invalid/${i}`,
      summary: `Fixture ${i}.`,
      publishedAt: `2026-05-${String((i % 27) + 1).padStart(2, '0')}T00:00:00.000Z`,
    },
  })

const SEEDED = 4
for (let i = 0; i < SEEDED; i += 1) await addItem(i)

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
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
await otpLogin(page, `gate-readanswers-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(900)

const refreshBtn = page.getByTestId('refresh-scope')
assert(await refreshBtn.isVisible(), 'the Refresh control is present')

// Settles on the first NON-LOADING toast and returns its text, or null if the
// toast went away without ever resolving to one (the superseded case). Reading
// the loading toast's own text instead would make every case look alike.
const settledToastText = async (timeoutMs = 15_000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    // SCOPED TO THE READ AXIS. Sonner PREPENDS, so `.first()` is the NEWEST
    // toast — and from 2026-08-02 the kick raises WARNING toasts on the same
    // surface (AC 34). Unscoped, a case asserting "Nothing new" could settle on
    // "Could not reach some feeds" and fail for a reason that is not the read's.
    const t = await page.evaluate(() => {
      const el = document.querySelector('[data-sonner-toast].riverbed-read-toast')
      return el && { type: el.getAttribute('data-type'), text: el.textContent?.trim() ?? '' }
    })
    if (t && t.type !== 'loading') return t.text
    // The toast is GONE and enough time has passed that it existed and left.
    if (!t && Date.now() > deadline - timeoutMs + 1200) return null
    await sleep(50)
  }
  return null
}
const waitToastGone = () =>
  // Scoped for the same reason: an unscoped wait sits on the kick's warning
  // toasts, which run on their own clock, and times out into a swallowed catch.
  page
    .waitForFunction(() => !document.querySelector('[data-sonner-toast].riverbed-read-toast'), undefined, { timeout: 20_000 })
    .catch(() => {})

// CASE A — a POPULATED list with NO arrivals says "Nothing new".
// This is the discriminator assertion. The scope holds SEEDED visible rows, so
// an implementation keyed on list length reports "4 new items" here and fails.
const rowsBefore = await page.locator('[data-testid="unread-item"]').count()
assert(rowsBefore === SEEDED, `the scope is populated before the tap (${rowsBefore} rows)`)

await refreshBtn.click()
const textA = await settledToastText()
assert(textA !== null, `case A: the tap resolved its toast (${textA})`)
assert(
  /nothing new/i.test(textA ?? ''),
  `case A: a populated list with no arrivals says "Nothing new", not a count (got ${JSON.stringify(textA)})`,
)
assert(
  !/\d/.test(textA ?? ''),
  `case A: the no-arrivals message carries NO number — list length is not the discriminator (got ${JSON.stringify(textA)})`,
)
await waitToastGone()
await sleep(400)

// CASE B — arrivals report their COUNT.
// Two items are inserted server-side between taps, so the read genuinely has
// something to find. Asserted as "2", not merely "some digit": a length-based
// implementation would say 6 here and a digit check would wave it through.
const ARRIVING = 2
for (let i = 0; i < ARRIVING; i += 1) await addItem(100 + i)

await refreshBtn.click()
const textB = await settledToastText()
assert(textB !== null, `case B: the tap resolved its toast (${textB})`)
assert(
  /\b2 new items\b/i.test(textB ?? ''),
  `case B: ${ARRIVING} arrivals report exactly "2 new items", not the list size (got ${JSON.stringify(textB)})`,
)
await waitToastGone()
await sleep(400)

// CASE C — a SUPERSEDED read says nothing at all.
// The unread endpoint is held open, Refresh is tapped, and then the scope is
// switched while that read is still in flight. `loadUnread` returns null for the
// first read, whose toast must be DISMISSED rather than resolved — it describes
// a response that was discarded, for a scope the user has already left.
let routeFired = 0
await page.route('**/app-reader/unread**', async (route) => {
  routeFired += 1
  // Only the FIRST read is held. Holding every one would stall the scope switch
  // that has to overtake it.
  if (routeFired === 1) await sleep(2500)
  await route.continue()
})

await refreshBtn.click()
await sleep(350) // the read is in flight, held by the route above
assert(
  (await page.locator('[data-sonner-toast].riverbed-read-toast[data-type="loading"]').count()) === 1,
  'case C: the held read is showing its loading toast',
)
// Switch scope mid-flight. The sidebar feed row is never hidden here (the feed
// has unread items), and a scope change calls loadUnread, which bumps the
// sequence and supersedes the read still in the air.
const feedRow = page.locator('[data-testid="feed-row"]').first()
assert((await feedRow.count()) > 0, 'case C: a sidebar feed row is available to switch scope with')
await feedRow.click()

const textC = await settledToastText(8_000)
assert(routeFired >= 2, `case C: the interception actually fired (${routeFired} reads) — without this the case is untested`)
assert(
  textC === null || !/nothing new/i.test(textC),
  `case C: a superseded read does NOT claim "Nothing new" about a discarded response (got ${JSON.stringify(textC)})`,
)
assert(
  textC === null || !/new items?/i.test(textC),
  `case C: a superseded read reports no count either (got ${JSON.stringify(textC)})`,
)

// `settledToastText` also answers null when the toast is still loading at its
// deadline, so the dismissal needs its own check.
assert(
  (await page.locator('[data-sonner-toast].riverbed-read-toast').count()) === 0,
  "case C: the superseded read's loading toast was dismissed, not left spinning",
)

await page.unroute('**/app-reader/unread**')
await browser.close()
await mongo.close()

// Per-run fixture cleanup (Asana 1217096119540802). This gate was one of the two
// named on that ticket. Scoped to THIS run's stamp so a concurrent lane's
// fixtures are never touched.
await cleanupRun()

console.log(failures === 0 ? '\ngate-read-answers: PASS' : `\ngate-read-answers: ${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
