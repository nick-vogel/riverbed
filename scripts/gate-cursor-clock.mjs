// Phase 2 gate: the cursor is SERVER-issued at every seam (spec AC 7).
//
// AC 7's second clause — "a client with a deliberately skewed clock neither
// misses an arrival nor re-reports one" — cannot be checked by a
// request/response gate, because it is about what the BROWSER does with its own
// clock. `gate-probe.mjs` covers the server half (a read issues and advances a
// cursor); this covers the client half, and it exists because a review found the
// clause ticked with nothing anywhere asserting it.
//
// The clock is skewed +10 MINUTES FAST, and that is the ONLY skew this gate
// applies — one context, one `addInitScript`, positive only. That direction is
// the dangerous one: a client seeding or advancing the cursor from `Date.now()`
// sends a timestamp ten minutes in the future, and every item arriving in the
// next ten minutes is older than the cursor and therefore invisible.
//
// This header used to claim "both directions are asserted". It was FALSE, and
// the falsehood was load-bearing: every cursor assertion here was future-only
// (`drift < 60_000`, and the run-wide `> 60_000` sweep), so a cursor derived
// from the client clock MINUS a constant — the slow-clock failure, which
// re-reports items already seen — passed the entire file. The seeded-cursor
// assertion is now two-sided (`Math.abs`), which closes it at the seam that can
// afford to be strict. A genuine slow-clock CONTEXT is still not run; the
// re-reporting assertion below is labelled with that failure mode but actually
// discriminates cursor-advancement-on-read, which `gate-probe` also covers.
//
// ALSO CARRIES #80, the reader row's hydration check, and deliberately. The
// +10-minute skew above is the only thing on the estate that makes a
// `relativeTime` hydration mismatch deterministic, so the assertion is cheapest
// and strongest here rather than in a gate that would have to manufacture the
// same skew. See the "#80" block below for the reasoning and its two
// preconditions.
import { MongoClient, ObjectId } from 'mongodb'
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
const SKEW_MS = 10 * 60_000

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
await mongo.db().collection('rateLimit').deleteMany({})
await mongo.db().collection('authOtpCounters').deleteMany({})

let adminToken = await login(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await login(ADMIN))
}
if (!adminToken) {
  console.error('gate-cursor-clock: cannot bootstrap admin')
  await mongo.close()
  process.exit(1)
}

const stamp = Date.now()
const EMAIL = `gate-clock-${stamp}@riverbed.test`

const browser = await chromium.launch()
const ctx = await browser.newContext()

// Skew the page's clock BEFORE any app code runs. Only the client is skewed —
// the server keeps real time, which is exactly the split AC 7 is about.
await ctx.addInitScript(`{
  const SKEW = ${SKEW_MS};
  const RealDate = Date;
  const skewed = function (...args) {
    if (args.length === 0) return new RealDate(RealDate.now() + SKEW);
    return new RealDate(...args);
  };
  skewed.prototype = RealDate.prototype;
  skewed.now = () => RealDate.now() + SKEW;
  skewed.parse = RealDate.parse;
  skewed.UTC = RealDate.UTC;
  window.Date = skewed;
}`)

const page = await ctx.newPage()

// Every cursor the client sends, in order.
const sentCursors = []
page.on('request', (r) => {
  const u = r.url()
  if (!u.includes('/app-reader/probe')) return
  const c = new URL(u).searchParams.get('cursor')
  if (c) sentCursors.push({ cursor: c, at: Date.now() })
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
  if (!otp) throw new Error('gate-cursor-clock: no OTP arrived in Mailpit')
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 20_000 })
}
await otpLogin(EMAIL)

// Confirm the skew is actually in effect, or every assertion below is about an
// ordinary client and proves nothing.
{
  const clientNow = await page.evaluate(() => Date.now())
  const drift = clientNow - Date.now()
  assert(
    drift > SKEW_MS * 0.8,
    `the page's clock really is skewed ~${SKEW_MS / 60000} minutes fast (measured ${Math.round(drift / 1000)}s)`,
  )
}

// --- fixture ---
const users = await api('GET', `/users?where[email][equals]=${encodeURIComponent(EMAIL)}&limit=1`, { token: adminToken })
const readerId = users.json?.docs?.[0]?.id ? String(users.json.docs[0].id) : null
const feedUrl = `https://clock.test/${stamp}.xml`
const feed = await api('POST', '/feeds', { token: adminToken, body: { title: `clock-${stamp}`, url: feedUrl, canonicalUrl: feedUrl } })
const feedId = feed.json?.doc?.id ? String(feed.json.doc.id) : null
const sub = await api('POST', '/subscriptions', { token: adminToken, body: { user: readerId, feed: feedId } })
const subUser = sub.json?.doc?.user
assert(Boolean(readerId) && Boolean(feedId), 'fixture: reader and feed created')
assert(
  sub.status < 400 && String(typeof subUser === 'object' && subUser ? subUser.id : subUser) === readerId,
  `fixture: subscription created for this reader (status ${sub.status})`,
)
const addItem = async (label) =>
  (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedId,
        title: label,
        guidHash: `${label}-${stamp}`,
        url: `https://clock.test/${label}-${stamp}`,
        publishedAt: new Date().toISOString(),
      },
    })
  ).status < 400
assert(await addItem('clock-seed'), 'fixture: seed item created')

if (!readerId || !feedId || sub.status >= 400) {
  console.error('gate-cursor-clock: fixtures failed')
  await browser.close()
  await mongo.close()
  process.exit(1)
}

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(1500)

const dot = page.getByTestId('new-items-dot')
const refreshBtn = page.getByTestId('refresh-scope')
const refreshPresent = await refreshBtn.isVisible()
assert(refreshPresent, 'the Refresh control is present')

{
  const present = await page.evaluate(() => typeof window.__riverbedAccelerateProbe === 'function')
  assert(present, 'dev test seam is exposed')
  if (!present || !refreshPresent) {
    await browser.close()
    await mongo.close()
    process.exit(1)
  }
}

// --- AC 7: the SSR bootstrap seeds a SERVER-issued cursor ---
//
// THE LIST ENDPOINT IS BLOCKED FOR THIS SECTION, and that is what makes the
// assertion mean anything. A first version of this gate simply loaded the page
// and read the first probe's cursor — and a mutant that seeded the cursor from
// `new Date()` on the client SURVIVED it, because the reader's mount
// revalidation calls `loadUnread()` within milliseconds and overwrites the
// client-derived value with a server-issued one before any probe fires. The gate
// was measuring the revalidation, not the seed.
//
// With `/app-reader/unread` aborted, nothing can overwrite the bootstrap, so the
// cursor the probe carries is the seeded one and nothing else.
{
  let blockedReads = 0
  await ctx.route('**/app-reader/unread*', (route) => {
    blockedReads += 1
    return route.abort()
  })
  const freshPage = await ctx.newPage()
  const seededCursors = []
  freshPage.on('request', (r) => {
    const u = r.url()
    if (!u.includes('/app-reader/probe')) return
    const c = new URL(u).searchParams.get('cursor')
    if (c) seededCursors.push({ cursor: c, at: Date.now() })
  })
  await freshPage.goto(`${BASE}/reader`, { waitUntil: 'domcontentloaded' })
  await freshPage.waitForFunction(() => typeof window.__riverbedAccelerateProbe === 'function')
  await sleep(1500)
  await freshPage.evaluate(() => window.__riverbedAccelerateProbe())
  for (let i = 0; i < 30 && seededCursors.length === 0; i += 1) await sleep(500)

  assert(seededCursors.length > 0, `the client polls from the SSR-seeded cursor with no list read available (${seededCursors.length})`)
  const first = seededCursors[0]
  assert(
    Boolean(first) && !Number.isNaN(Date.parse(first.cursor)),
    `AC 7: the SSR bootstrap seeded a parseable cursor (${first?.cursor})`,
  )
  // THE ASSERTION. A client deriving the cursor from its own clock would send a
  // timestamp ~10 minutes in the future. The server's clock is this process's
  // clock, so "not in the future" is measured against real time with an
  // allowance for request latency.
  const drift = first ? Date.parse(first.cursor) - Date.now() : 0
  // TWO-SIDED, and it has to be. This was `drift < 60_000` — future-only — so a
  // cursor seeded from the client's clock MINUS a constant sailed through every
  // assertion in this file: not-in-the-future here, not-in-the-future in the
  // run-wide sweep below, and the dot still raises, because a cursor sitting
  // behind every arrival reports all of them. `Math.abs` is what makes the slow
  // direction able to fail.
  //
  // Safe to make two-sided HERE specifically: this cursor was issued moments ago
  // on a fresh page load, so honest drift is request latency. The run-wide sweep
  // below cannot mirror it — a cursor is re-sent unchanged until the server
  // replaces it, so it grows genuinely old — which is why that one stays
  // one-sided and says so.
  assert(
    Boolean(first) && Math.abs(drift) < 60_000,
    `AC 7: the seeded cursor is SERVER-issued, not derived from the client's skewed clock ` +
      `(${Math.round(drift / 1000)}s from server-now, EITHER direction; a client-derived one would be ~${SKEW_MS / 1000}s)`,
  )
  assert(blockedReads > 0, `control: the list endpoint really was blocked for that check (${blockedReads} aborted)`)
  await freshPage.close()
  await ctx.unroute('**/app-reader/unread*')
}

// --- #80: the row's timestamp must not fail hydration -----------------------
//
// THIS GATE IS WHERE THE ASSERTION BELONGS, and not by convenience. The defect
// needs the server's render instant and the client's hydration instant to land
// on opposite sides of a `relativeTime` boundary, which in production is a
// once-in-a-while race across a second or an hour. This context already skews
// the browser's clock TEN MINUTES FAST for AC 7, which turns that race into a
// certainty: the server renders the fresh fixture row as "now" and the browser
// hydrates it as "10m". The skew makes a latent defect visible; it does not
// create one. That is exactly how #80 was found, on this gate's own fixture row.
//
// A FRESH PAGE, because console listeners have to be attached before the
// document loads and `page` above is long past that.
{
  const hydrationErrors = []
  const hydrationPage = await ctx.newPage()
  const isHydrationComplaint = (text) => /hydrat/i.test(text)
  hydrationPage.on('console', (msg) => {
    if (msg.type() !== 'error') return
    const text = msg.text()
    if (isHydrationComplaint(text)) hydrationErrors.push(text)
  })
  hydrationPage.on('pageerror', (err) => {
    const text = err?.message ?? String(err)
    if (isHydrationComplaint(text)) hydrationErrors.push(text)
  })

  // The SERVER's HTML, straight off the wire, before React touches it. Captured
  // from the document response rather than read back out of the DOM, because by
  // the time the DOM is readable hydration has already replaced it.
  let ssrHtml = ''
  hydrationPage.on('response', async (res) => {
    if (ssrHtml) return
    if (res.request().resourceType() !== 'document') return
    if (!new URL(res.url()).pathname.startsWith('/reader')) return
    ssrHtml = await res.text().catch(() => '')
  })

  await hydrationPage.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await hydrationPage.waitForSelector('[data-testid="unread-item"]', { timeout: 20_000 })
  await sleep(1500)

  // PRECONDITION 1: the row really is SERVER-rendered. Without this the whole
  // block is vacuous — a row that only ever appears after a client fetch cannot
  // mismatch, and `shared.ts` claimed exactly that for years while the defect
  // was live.
  const seedAt = ssrHtml.indexOf('clock-seed')
  assert(seedAt > -1, '#80 precondition: the fixture row is in the SSR document, so it really does hydrate')

  // PRECONDITION 2: the two instants genuinely DISAGREE about this row. Without
  // it the assertion below is vacuous: a row both sides render identically has
  // nothing to mismatch, and would pass against broken code.
  //
  // ⚠ DO NOT MEASURE THIS BY READING THE DOM. `suppressHydrationWarning` makes
  // React KEEP the server's text rather than patch it, so the fixed build shows
  // the SERVER's string in the browser and a DOM comparison reads "now" against
  // "now" — the control fails precisely when the fix works. Measured, not
  // reasoned about: the first version of this block did exactly that. So the
  // browser's own reading is computed from `relativeTime`'s arithmetic against
  // the page's skewed clock, which is independent of what React did to the DOM.
  //
  // Read from the start of the fixture's own ROW, because the time comes before
  // the headline in it. Reading on from the headline would find the next row's.
  const rowAt = ssrHtml.lastIndexOf('data-testid="unread-item"', seedAt)
  const ssrStamp = seedAt > -1 && rowAt > -1 ? (ssrHtml.slice(rowAt).match(/<time[^>]*>([^<]*)<\/time>/)?.[1] ?? '').trim() : ''
  const seedLookup = await api('GET', `/items?where[guidHash][equals]=clock-seed-${stamp}&limit=1`, { token: adminToken })
  const seedPublishedAt = seedLookup.json?.docs?.[0]?.publishedAt ?? null
  const browserStamp = seedPublishedAt
    ? await hydrationPage.evaluate((iso) => {
        // relativeTime's own arithmetic, on the page's (skewed) clock.
        const then = new Date(iso).getTime()
        const min = Math.floor((Date.now() - then) / 60_000)
        if (min < 1) return 'now'
        if (min < 60) return `${min}m`
        const hr = Math.floor(min / 60)
        return hr < 24 ? `${hr}h` : `${Math.floor(hr / 24)}d`
      }, seedPublishedAt)
    : ''
  assert(
    Boolean(ssrStamp) && Boolean(browserStamp) && ssrStamp !== browserStamp,
    `#80 precondition: the skew really does put the two renders on different sides of a boundary ` +
      `(server rendered ${JSON.stringify(ssrStamp)}, this browser's clock says ${JSON.stringify(browserStamp)})`,
  )

  // And the row the user is looking at still carries the SERVER's string. This
  // is the COST Nick accepted when he chose `suppressHydrationWarning` over the
  // two alternatives: the value is stale until the next client render, and in
  // exchange there is no visible swap on first paint. Asserted rather than left
  // implicit, so the tradeoff is pinned and a later change away from it is
  // visible here.
  const domStamp = (
    await hydrationPage
      .locator('[data-testid="unread-item"]', { hasText: 'clock-seed' })
      .first()
      .locator('time')
      .innerText()
      .catch(() => '')
  ).trim()
  assert(
    domStamp === ssrStamp,
    `#80: React keeps the server's timestamp instead of re-rendering the subtree, so there is no swap on ` +
      `first paint (DOM ${JSON.stringify(domStamp)}, server ${JSON.stringify(ssrStamp)})`,
  )

  // THE ASSERTION. React discards the server HTML for a mismatched subtree and
  // re-renders it on the client, which is the flash this epic has spent effort
  // removing everywhere else.
  assert(
    hydrationErrors.length === 0,
    `#80: a row whose timestamp differs between the two renders does not fail hydration ` +
      `(${hydrationErrors.length} complaint(s): ${JSON.stringify(hydrationErrors.slice(0, 2))})`,
  )
  await hydrationPage.close()
}

// --- AC 7: a skewed client does not MISS an arrival ---
{
  assert(await addItem('clock-arrival-1'), 'fixture: an item arrives while the skewed client is polling')
  // Accelerate THIS page. The seeded-cursor block above ran in a throwaway page
  // with its own JS context, so the acceleration it applied does not carry here
  // — a first run waited 25 seconds against the 2-minute ambient cadence and
  // reported a product failure that was purely the gate's own oversight.
  await page.evaluate(() => window.__riverbedAccelerateProbe())
  let raised = false
  for (let i = 0; i < 25 && !raised; i += 1) {
    await sleep(1000)
    raised = await dot.isVisible()
  }
  assert(raised, 'AC 7: a client whose clock runs 10 minutes fast still SEES an arrival')
}

// --- AC 7: and does not RE-REPORT one it has read ---
{
  await refreshBtn.click()
  await page.waitForFunction(() => !document.querySelector('[data-testid="refresh-scope"]')?.hasAttribute('disabled'), undefined, {
    timeout: 60_000,
  })
  await sleep(1000)
  assert(!(await dot.isVisible()), 'AC 7: the read clears the dot on a skewed client')

  const before = sentCursors.length
  await page.evaluate(() => window.__riverbedAccelerateProbe())
  await sleep(15_000)
  const probes = sentCursors.length - before
  assert(probes >= 3, `AC 7: the poll was live while checking for re-reporting (${probes} probes)`)
  assert(!(await dot.isVisible()), `AC 7: a skewed client does not RE-REPORT what it just read (${probes} probes, no dot)`)

  // Every cursor the client ever sent came from the server, so none of them can
  // sit in the future. Checked across the whole run, not just the first.
  const futureOnes = sentCursors.filter((c) => Date.parse(c.cursor) - c.at > 60_000)
  assert(
    futureOnes.length === 0,
    `AC 7: no cursor the client sent was ever in the future (${futureOnes.length} of ${sentCursors.length} were)`,
  )
  await page.evaluate(() => window.__riverbedResetProbeAcceleration())
}

await browser.close()

// --- CLEAN UP THE FIXTURES -------------------------------------------------
//
// This gate creates a reader, a feed, a subscription and three items per run and
// used to delete NONE of them: the only deletes were `rateLimit` /
// `authOtpCounters` in the preamble, before any of this existed. That is not
// untidiness — the residue is a SUBSCRIBED feed accumulating once per run into a
// database that `gate-sidebar` and `gate-feed-health` then read whole sidebars
// out of, so it is a cross-gate contamination source. Gate residue has already
// slowed this database enough that unrelated browser gates failed in ways that
// read as product defects.
//
// Best-effort and never fatal: a cleanup failure must not turn a green run red,
// so it reports rather than asserting.
try {
  if (feedId) {
    const itemsDeleted = await mongo.db().collection('items').deleteMany({ feed: new ObjectId(feedId) })
    const subsDeleted = await mongo.db().collection('subscriptions').deleteMany({ feed: new ObjectId(feedId) })
    await mongo.db().collection('feeds').deleteOne({ _id: new ObjectId(feedId) })
    console.log(`cleanup: removed ${itemsDeleted.deletedCount} item(s), ${subsDeleted.deletedCount} subscription(s), 1 feed`)
  }
  if (readerId) await mongo.db().collection('users').deleteOne({ _id: new ObjectId(readerId) })
} catch (err) {
  console.error(`cleanup: FAILED, leaving residue behind (${err instanceof Error ? err.message : String(err)})`)
}

await mongo.close()
console.log(`\n${failures} failure(s)`)
process.exit(failures > 0 ? 1 : 0)
