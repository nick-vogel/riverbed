// Phase 3, Step 5 gate: A SUBREDDIT ADD IS USABLE END TO END (AC 17).
//
// The unit tests own the contract in isolation (zero fetches, placeholder
// title, floor arithmetic, zero seeded items). This gate exists for the ONE
// assertion they cannot honestly make: that the first fill is actually VISIBLE
// to the subscriber.
//
// Why it cannot be a unit test. The floor is applied as a Mongo `Where`
// (`itemAtOrAfter`), and its own docblock records that a bare `publishedAt >=
// floor` silently hides undated items because a Mongo range comparison matches
// neither null nor a missing field. Any JS re-implementation of that predicate
// in a test would be re-implementing the exact semantics the bug lives in, so a
// green unit test would prove only that two pieces of my own code agree. The
// real database is the only honest oracle here.
//
// THE TWO DIRECTIONS, and both are silent failures rather than errors:
//
//   * FLOOR TOO HIGH → the feed reads EMPTY for a day. `top/.rss?t=day` returns
//     entries dated across the previous 24 hours, so a floor at the add instant
//     hides all of them and the add looks broken. This is the defect the plan
//     records as having passed every other assertion in review.
//   * FLOOR TOO LOW (or null) → a REUSED, months-old feed doc floods the new
//     subscriber with its whole accumulated pool. Reachable: Phase 2's
//     collision report has Nick unsubscribe a doc, and a later re-add lands on
//     a months-old one.
//
// The first fill is SIMULATED by inserting items directly, rather than polled.
// That is deliberate and is not a weakened assertion: polling for real would
// require contacting reddit.com, which is the precise thing AC 17 forbids, and
// the fill's SHAPE (entries dated across the last 24 hours) is what the floor
// has to survive. Inserting that shape tests the floor against exactly what
// production will hand it.
//
// Needs a dev server and Mongo. No CRON_SECRET.
import { MongoClient } from 'mongodb'
import { chromium } from 'playwright'
import { addFeedAndWait, playwrightCall } from './lib/feed-add.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// Transcribed from `src/lib/feedSeedLimit.ts`, deliberately not imported.
const SEED_FLOOR_HOURS = 25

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
  console.error('gate-reddit-subreddit-add: cannot bootstrap admin. Is the dev server up?')
  process.exit(1)
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const stamp = Date.now()
const email = `gate-subreddit-add-${stamp}@riverbed.test`
const SUB = `gate${stamp}sub`
// Mixed case on purpose: the canonical form is lowercased, and the placeholder
// must follow the canonical form rather than what the user typed.
const TYPED_URL = `https://www.reddit.com/r/${SUB.toUpperCase()}/`
const CANONICAL = `https://www.reddit.com/r/${SUB.toLowerCase()}/top/.rss?t=day`
const PLACEHOLDER = `r/${SUB.toLowerCase()}`

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()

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
if (!otp) {
  console.error('gate-reddit-subreddit-add: no OTP arrived. Is Mailpit up?')
  process.exit(1)
}
await page.fill('input[inputmode="numeric"]', otp)
await page.click('button:text-is("Sign in")')
await page.waitForURL(`${BASE}/reader`, { timeout: 15000 })

// CASE 1 — THE ADD ITSELF, through the real endpoint.
//
// Timed, because "never contacts Reddit" has an observable consequence even
// though the absence of a request is not directly visible from here: a real
// validating fetch to reddit.com cannot complete in a few milliseconds, and one
// subject to the 60-second budget certainly cannot.
//
// ⚠ THE CLOCK IS ON THE JOB, NOT ON THE REQUEST, and that is the whole assertion
// now. `/app-feeds/add` enqueues and returns immediately, so timing the POST
// measures how fast Payload can insert one row: it comes back in single-digit
// milliseconds whether the feed is a subreddit, a slow publisher or a black
// hole, and the assertion could no longer fail for any input. `durationMs` is
// taken from the `feed-adds` doc's own `createdAt`/`updatedAt`, and since the
// job writes its terminal status as its LAST act, that span is the work itself.
// It is also independent of how often the helper polls, so the number stays a
// property of the product rather than of the gate.
// Still stamped client-side, for CASE 2's floor arithmetic further down. The
// floor is stamped inside the JOB now rather than inside the request, so this is
// a few hundred milliseconds early rather than exact — comfortably inside the
// 10-second tolerance that assertion already allowed for.
const addedAt = Date.now()
const add = await addFeedAndWait(playwrightCall(ctx.request, BASE), TYPED_URL, { postLimit: 25 })

assert(add.ok, `the subreddit add succeeded (${add.status}${add.error ? `: ${add.error}` : ''})`)
assert(
  add.durationMs !== undefined && add.durationMs < 5000,
  `and the add JOB ran for ${add.durationMs}ms, far inside the 60s Reddit budget it never entered`,
)

const feedDoc = await db.collection('feeds').findOne({ url: CANONICAL })
assert(Boolean(feedDoc), 'a feed doc exists at the CANONICAL endpoint')
if (!feedDoc) {
  console.error('gate-reddit-subreddit-add: no feed doc, refusing to assert against it')
  await ctx.close()
  await browser.close()
  await mongo.close()
  process.exit(1)
}

assert(feedDoc.canonicalUrl === CANONICAL, 'canonicalUrl is the canonical endpoint too')
assert(feedDoc.title === PLACEHOLDER, `feeds.title is the placeholder (got ${JSON.stringify(feedDoc.title)})`)

// The observations a fetch would have produced are absent, because no fetch
// happened. This is the half-applied-branch detector at the database level.
for (const field of ['description', 'siteUrl', 'resolvedUrl', 'etag', 'lastModified', 'lastStatus', 'lastPolledAt']) {
  assert(
    feedDoc[field] === undefined || feedDoc[field] === null,
    `${field} was not invented for a fetch that never happened (got ${JSON.stringify(feedDoc[field])})`,
  )
}

const dueAt = feedDoc.nextDueAt instanceof Date ? feedDoc.nextDueAt.getTime() : Date.parse(feedDoc.nextDueAt)
assert(dueAt <= Date.now() + 2000, 'the feed is due immediately, so the next cron fills it')

// Zero items at add time. The first fill is the poll's job.
const seeded = await db.collection('items').countDocuments({ feed: String(feedDoc._id) })
assert(seeded === 0, `zero items were seeded at add time (got ${seeded})`)

// CASE 2 — Subscriptions.title is UNSET, feeds.title carries the placeholder.
//
// Writing the placeholder to the per-user override would pin the lowercased
// name permanently for this user and defeat the self-correction, since the poll
// only ever touches `feeds.title`.
const subsRes = await (await ctx.request.get(`${BASE}/api/subscriptions?limit=10&depth=0`)).json()
const subDoc = (subsRes?.docs ?? [])[0]
assert(Boolean(subDoc), 'the subscription exists')
assert(
  subDoc?.title === undefined || subDoc?.title === null,
  `Subscriptions.title is unset, so a later correction is not blocked (got ${JSON.stringify(subDoc?.title)})`,
)

const floor = Date.parse(subDoc?.seededFrom)
const expectedFloor = addedAt - SEED_FLOOR_HOURS * 60 * 60 * 1000
assert(Number.isFinite(floor), `seededFrom is a real date (${subDoc?.seededFrom})`)
assert(Math.abs(floor - expectedFloor) < 10_000, `seededFrom sits ${SEED_FLOOR_HOURS}h before the add`)

// CASE 3 — THE FIRST FILL IS VISIBLE. The assertion this gate exists for.
//
// A `top?t=day` fill carries entries dated across the previous 24 hours. The
// oldest of them is the one a too-high floor hides, so the fixture includes an
// entry at 23 hours old specifically, not just a recent one.
const hoursAgo = (h) => new Date(Date.now() - h * 60 * 60 * 1000).toISOString()
const fill = [
  ['fresh', hoursAgo(0.5)],
  ['midday', hoursAgo(12)],
  ['oldest', hoursAgo(23)],
]
for (const [slug, publishedAt] of fill) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: String(feedDoc._id),
      guidHash: `gate-subreddit-${stamp}-${slug}`,
      title: `Fill ${slug}`,
      url: `https://www.reddit.com/r/${SUB}/comments/${slug}/`,
      summary: 'first fill',
      publishedAt,
    },
  })
}

const unread = await (await ctx.request.get(`${BASE}/app-reader/unread`)).json()
const mine = (unread?.folders ?? []).flatMap((f) => f.feeds ?? []).find((f) => String(f.feedId) === String(feedDoc._id))
assert(Boolean(mine), 'the subreddit appears in the unread summary')
assert(
  (mine?.unreadCount ?? 0) === fill.length,
  `ALL ${fill.length} items of the first fill are visible to the subscriber (got ${mine?.unreadCount}) — a floor set too high hides them and the feed reads empty for a day`,
)

// CASE 4 — A REUSED, MONTHS-OLD DOC DOES NOT FLOOD A NEW SUBSCRIBER.
//
// The opposite direction. A second user adds the SAME subreddit, landing on the
// existing doc, which by then also carries old posts. Only the recent ones may
// be visible to them.
for (const [slug, days] of [
  ['ancient-1', 90],
  ['ancient-2', 45],
  ['ancient-3', 10],
]) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: String(feedDoc._id),
      guidHash: `gate-subreddit-${stamp}-${slug}`,
      title: `Old ${slug}`,
      url: `https://www.reddit.com/r/${SUB}/comments/${slug}/`,
      summary: 'accumulated',
      publishedAt: new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString(),
    },
  })
}

const email2 = `gate-subreddit-add2-${stamp}@riverbed.test`
const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page2 = await ctx2.newPage()
await page2.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
await page2.fill('input[type="email"]', email2)
await page2.click('button:text-is("Email me a code")')
await page2.waitForSelector('input[inputmode="numeric"]')
let otp2 = null
for (let i = 0; i < 12 && !otp2; i++) {
  const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email2)}&limit=5`).then((r) => r.json())
  otp2 = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
  if (!otp2) await sleep(400)
}
await page2.fill('input[inputmode="numeric"]', otp2)
await page2.click('button:text-is("Sign in")')
await page2.waitForURL(`${BASE}/reader`, { timeout: 15000 })

const add2 = await addFeedAndWait(playwrightCall(ctx2.request, BASE), TYPED_URL, { postLimit: 25 })
assert(add2.ok, `a second subscriber adds the same subreddit, reusing the existing doc (${add2.status})`)
// The reuse claim, asserted on the ids rather than inferred from the count
// below. `reused` comes off the terminal doc, so it is the job's own report of
// which branch it took.
assert(
  add2.reused === true && Boolean(add2.feedId) && add2.feedId === String(feedDoc._id),
  `and it landed on the SAME feed doc (${add2.feedId} vs ${feedDoc._id}, reused=${add2.reused})`,
)

const feedsWithUrl = await db.collection('feeds').countDocuments({ canonicalUrl: CANONICAL })
assert(feedsWithUrl === 1, `still exactly ONE feed doc for that subreddit (got ${feedsWithUrl}) — the doc was reused`)

const unread2 = await (await ctx2.request.get(`${BASE}/app-reader/unread`)).json()
const theirs = (unread2?.folders ?? [])
  .flatMap((f) => f.feeds ?? [])
  .find((f) => String(f.feedId) === String(feedDoc._id))
assert(Boolean(theirs), 'the reused subreddit appears in the second subscriber unread summary')
assert(
  (theirs?.unreadCount ?? 0) === fill.length,
  `the second subscriber sees only the recent ${fill.length}, NOT the accumulated ${fill.length + 3} (got ${theirs?.unreadCount}) — a floor set too low or null floods a re-add with months of posts`,
)

await ctx2.close()
await ctx.close()
await browser.close()
await mongo.close()

console.log(failures === 0 ? '\ngate-reddit-subreddit-add: PASS' : `\ngate-reddit-subreddit-add: ${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
