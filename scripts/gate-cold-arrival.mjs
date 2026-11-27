// Phase 2 Step 7 gate: cold arrival (spec AC 12).
//
// The claim: a reader arriving at `/reader` after being away gets items that
// arrived server-side ALREADY ON THE FIRST PAINT, with no client data request
// preceding them.
//
// The strongest possible evidence for "zero client data requests before it" is
// to make a client impossible: the primary assertion fetches `/reader` as raw
// HTML with no JavaScript engine anywhere in the picture, and looks for the item
// titles in the bytes the server sent. Nothing can have requested them, because
// nothing ran. The browser pass after it is the weaker, more realistic check and
// is there to catch a regression the raw fetch cannot see (an SSR-seeded list
// that a mount effect blanks before paint).
//
// WHY THE FEED STARTS EMPTY. The feed is created with no items and the
// subscription with no `seededFrom` floor, so the ONLY way an item can exist by
// the time the reader arrives is the server-side fetch this gate performs. There
// is no seeded-at-add population to mistake for a polled arrival, which is the
// way this gate would otherwise pass without proving anything.
//
// WHY NOT THE POLL CYCLE ITSELF, honestly. AC 12 says "polls feeds server-side".
// This drives `fetchAndPersistFeed` through `POST /app-feeds/:id/refresh` — the
// same fetch-and-persist function `runPollCycle` calls — rather than triggering
// a whole cycle. Measured reason: 72 feeds are due in the dev database and 33
// resolve to real hosts, so a full cycle means fetching 33 live sites behind a
// 2-second per-host spacing every time this gate runs. The scheduler half is not
// what AC 12 claims anyway; it is Phase 1's AC 1-5 and is already proven in
// production. What AC 12 needs is that the items exist server-side before the
// page load and reach the first paint, and this proves exactly that.
//
// The live fetch WAS a known tension with AC 28 (which wanted `gate-refresh.mjs`
// off its live host and onto a local fixture), and when this gate was written
// there was no local alternative: `isForbiddenIp` rejected 127.0.0.0/8, ::1,
// 10/8, 172.16/12, 192.168/16 and 100.64/10 with no override at all.
//
// RESOLVED IN PHASE 5. `feedFetcher.ts` now carries a loopback-ONLY escape hatch
// gated on BOTH `ALLOW_LOOPBACK_FETCH=1` AND a non-production NODE_ENV, and
// `gate-refresh.mjs` serves its own fixture feed through it. THIS gate was left
// on a live host deliberately — AC 28 names `gate-refresh` specifically, and a
// cold arrival of genuinely pre-polled items is the thing it exists to prove.
// Converting it is now possible, not required; doing so would inherit
// gate-refresh's dev-server env requirement.
import { MongoClient, ObjectId } from 'mongodb'
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
// A real feed, the way `gate-poll.mjs` already does it. See the header for why
// a local fixture is not an option.
const LIVE_FEED = process.env.COLD_ARRIVAL_FEED || 'https://xkcd.com/atom.xml'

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
await db.collection('manualRefreshLimits').deleteMany({})

let adminToken = await login(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await login(ADMIN))
}
if (!adminToken) {
  console.error('gate-cold-arrival: cannot bootstrap admin')
  await mongo.close()
  process.exit(1)
}

// --- the reader, signed in the way the app actually works (OTP, no password) ---
const stamp = Date.now()
const READER_EMAIL = `gate-cold-${stamp}@riverbed.test`
const otpCookie = async (email) => {
  await fetch(`${BASE}/auth/email-otp/send-verification-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, type: 'sign-in' }),
  })
  let otp = null
  for (let i = 0; i < 25 && !otp; i += 1) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  if (!otp) throw new Error('gate-cold-arrival: no OTP arrived in Mailpit')
  const res = await fetch(`${BASE}/auth/sign-in/email-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, otp }),
  })
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')
}
const cookie = await otpCookie(READER_EMAIL)
assert(Boolean(cookie), 'the reader signed in and holds a session cookie')

const users = await api('GET', `/users?where[email][equals]=${encodeURIComponent(READER_EMAIL)}&limit=1`, {
  token: adminToken,
})
const readerId = users.json?.docs?.[0]?.id ? String(users.json.docs[0].id) : null
assert(Boolean(readerId), 'fixture: the reader resolves to a user id')

// --- an EMPTY feed, with no history floor ---
const feed = await api('POST', '/feeds', {
  token: adminToken,
  body: { title: `cold-arrival-${stamp}`, url: LIVE_FEED, canonicalUrl: `${LIVE_FEED}#cold-${stamp}` },
})
const feedId = feed.json?.doc?.id ? String(feed.json.doc.id) : null
assert(Boolean(feedId), `fixture: feed created (status ${feed.status})`)

// No `seededFrom`, deliberately: a floor would hide items published before the
// subscription, and every item this feed is about to deliver was published
// before now.
const sub = await api('POST', '/subscriptions', { token: adminToken, body: { user: readerId, feed: feedId } })
assert(sub.status < 400, `fixture: subscription created with NO seededFrom floor (status ${sub.status})`)
assert(!sub.json?.doc?.seededFrom, `fixture: the subscription really carries no floor (${sub.json?.doc?.seededFrom ?? 'none'})`)

if (!cookie || !readerId || !feedId || sub.status >= 400) {
  console.error('gate-cold-arrival: fixtures failed, every assertion below would be meaningless')
  await mongo.close()
  process.exit(1)
}

// The feed must be EMPTY before the fetch, or "items are in the first paint"
// proves nothing about anything having arrived.
{
  const before = await db.collection('items').countDocuments({ feed: new ObjectId(feedId) })
  assert(before === 0, `fixture: the feed holds no items before the server-side fetch (${before})`)
}

// --- the user is away; the server fetches ---
const refreshed = await fetch(`${BASE}/app-feeds/${feedId}/refresh`, { method: 'POST', headers: { Cookie: cookie } })
const refreshJson = await refreshed.json().catch(() => null)
assert(
  refreshed.status === 200 && refreshJson?.ok === true && (refreshJson?.newItems ?? 0) > 0,
  `fixture: the server-side fetch landed items (status ${refreshed.status}, newItems ${refreshJson?.newItems ?? 0}, ` +
    `error ${refreshJson?.error ?? 'none'}) — a network failure here is a fixture failure, not an AC 12 failure`,
)
if (!(refreshJson?.newItems > 0)) {
  console.error('gate-cold-arrival: no items arrived, so there is nothing for a first paint to carry')
  await mongo.close()
  process.exit(1)
}

const arrived = await db
  .collection('items')
  .find({ feed: new ObjectId(feedId) })
  .sort({ publishedAt: -1 })
  .limit(3)
  .toArray()
assert(arrived.length >= 1, `fixture: ${arrived.length} arrived item(s) available to look for`)
const titles = arrived.map((i) => i.title).filter(Boolean)
console.log(`looking for: ${titles.map((t) => JSON.stringify(t)).join(', ')}`)

// AC 12 (a) — the first paint carries them, with a client that cannot exist.
{
  const res = await fetch(`${BASE}/reader`, { headers: { Cookie: cookie } })
  const html = await res.text()
  assert(res.status === 200, `cold /reader returns 200 without JavaScript (${res.status})`)
  // Match against an HTML-escaped form as well: the server escapes `&`, `<`, `>`
  // and quotes on the way out, so a title containing one would never appear
  // literally and the assertion would fail for the wrong reason.
  const escaped = (s) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
  const present = titles.filter((t) => html.includes(t) || html.includes(escaped(t)))
  // WHAT THIS DOES AND DOES NOT PROVE, established by a mutation run rather than
  // by reading the code. It proves the arrivals ship WITH the document, so no
  // client request can have fetched them. It does NOT prove they were rendered:
  // the list is virtualized (`@tanstack/react-virtual`), which renders zero rows
  // during SSR because there is no measured viewport on the server, so these
  // titles are in the router's dehydrated loader payload rather than in markup.
  //
  // A mutant that made the reader IGNORE its SSR bootstrap left this assertion
  // green, because the payload is serialised either way. The assertion that
  // closes that hole is the blocked-endpoint one below; this one is kept because
  // "the data arrived in the document" is a separate and genuinely necessary
  // half of AC 12.
  assert(
    present.length === titles.length,
    `AC 12: every server-side arrival ships with the document, before any client request is possible (${present.length}/${titles.length})`,
  )
  // A negative control on the assertion itself: if the SSR payload carried
  // literally every item in the database, "the title is in the HTML" would be
  // true for reasons unrelated to this feed.
  const stranger = `cold-arrival-stranger-${stamp}`
  assert(!html.includes(stranger), 'control: the raw HTML does not contain a string that was never rendered')
  assert(!/Loading…/.test(html), 'AC 12: the cold HTML is the list itself, not a loading placeholder')
}

// AC 12 (b) — and a real browser paints them before it asks the server anything.
{
  const browser = await chromium.launch()
  const ctx = await browser.newContext()
  await ctx.addCookies(
    cookie.split('; ').map((c) => {
      const idx = c.indexOf('=')
      return { name: c.slice(0, idx), value: c.slice(idx + 1), domain: 'localhost', path: '/' }
    }),
  )
  const page = await ctx.newPage()

  // Record the ORDER of data requests against the document response, rather than
  // just counting them: the reader legitimately revalidates on mount, so "zero
  // ever" is false. What AC 12 forbids is a data request the first paint
  // DEPENDED on.
  const dataRequests = []
  page.on('request', (r) => {
    const u = r.url()
    if (u.includes('/app-reader/') || u.includes('/api/')) dataRequests.push({ url: u, at: Date.now() })
  })
  let documentDoneAt = null
  page.on('response', (r) => {
    if (documentDoneAt === null && r.request().resourceType() === 'document' && r.url().includes('/reader')) {
      documentDoneAt = Date.now()
    }
  })

  await page.goto(`${BASE}/reader`, { waitUntil: 'domcontentloaded' })
  const before = dataRequests.filter((d) => documentDoneAt !== null && d.at < documentDoneAt)
  assert(documentDoneAt !== null, 'the /reader document response was observed')
  assert(
    before.length === 0,
    `AC 12: no data request precedes the document that carries the items (${before.map((d) => d.url).join(', ') || 'none'})`,
  )

  await page.waitForLoadState('networkidle')
  const bodyText = await page.locator('body').innerText()
  const visible = titles.filter((t) => bodyText.includes(t))
  assert(
    visible.length === titles.length,
    `AC 12: the arrivals are still on screen after hydration (${visible.length}/${titles.length})`,
  )
  await browser.close()
}

// AC 12 (c) — THE decisive one: the reader paints them with the list endpoint
// made unavailable.
//
// The two assertions above are each satisfiable without the reader ever using
// its SSR bootstrap — one by the loader payload merely being present in the
// document, the other by a client fetch that happens after it. A mutation run
// proved that: making the reader ignore `initialUnread` left both green.
//
// With `/app-reader/unread` aborted at the network layer, the SSR bootstrap is
// the ONLY place the list can come from. If the first paint depends on a client
// fetch, there is nothing to render.
{
  const browser = await chromium.launch()
  const ctx = await browser.newContext()
  await ctx.addCookies(
    cookie.split('; ').map((c) => {
      const idx = c.indexOf('=')
      return { name: c.slice(0, idx), value: c.slice(idx + 1), domain: 'localhost', path: '/' }
    }),
  )
  let blocked = 0
  await ctx.route('**/app-reader/unread*', (route) => {
    blocked += 1
    return route.abort()
  })
  const page = await ctx.newPage()
  await page.goto(`${BASE}/reader`, { waitUntil: 'domcontentloaded' })

  let bodyText = ''
  for (let i = 0; i < 40; i += 1) {
    bodyText = await page.locator('body').innerText()
    if (titles.every((t) => bodyText.includes(t))) break
    await sleep(250)
  }
  const seen = titles.filter((t) => bodyText.includes(t))
  assert(
    seen.length === titles.length,
    `AC 12: the arrivals paint from the SSR bootstrap with /app-reader/unread unavailable (${seen.length}/${titles.length})`,
  )
  // A finding worth keeping: `blocked` is 0 at this point. A cold, SSR-seeded
  // load does not request `/app-reader/unread` AT ALL — which is a stronger
  // result than the assertion above was reaching for, and it means the abort
  // count cannot be used to prove the route pattern works.
  const blockedOnLoad = blocked
  assert(
    blockedOnLoad === 0,
    `AC 12: a cold SSR-seeded load makes no list request whatsoever (${blockedOnLoad} observed)`,
  )

  // So the route is proven against a read that definitely DOES happen. Without
  // this, a pattern that silently matched nothing would leave the assertion
  // above passing for the ordinary reason rather than the one it claims — the
  // reader would simply have been rendering its normal client-fetched list.
  const refresh = page.getByTestId('refresh-scope')
  if (await refresh.isVisible()) {
    await refresh.click()
    for (let i = 0; i < 20 && blocked === 0; i += 1) await sleep(250)
  }
  assert(
    blocked > 0,
    `control: the route pattern really does intercept /app-reader/unread (${blocked} aborted after a deliberate Refresh)`,
  )
  await browser.close()
}

await mongo.close()
console.log(`\n${failures} failure(s)`)
process.exit(failures > 0 ? 1 : 0)
