// Phase 3, Step 1 gate: A THROTTLED FEED READS AS SCHEDULED, NOT BROKEN (AC 14).
//
// Manage feeds is the ONLY surface that explains a throttled feed. AC 15
// deliberately keeps the sidebar and the scope strip clean, so if this copy is
// missing or wrong, a permanently blocked subreddit is unexplained everywhere.
//
// What this measures, and why each case is here rather than assumed:
//
//   * BOTH COPY VARIANTS, on two separately-seeded feeds. The generic host
//     variant and the Reddit variant are different strings chosen by a
//     different predicate; asserting one proves nothing about the other.
//   * THE RED MARK IS ABSENT while the notice is present. That is the actual
//     acceptance criterion. A build that showed both would be worse than one
//     that showed neither, because it says two contradictory things at once.
//   * THE ELEVATED-COUNTER COMBINATION, which is the TYPICAL Reddit steady
//     state rather than an edge case: a 429 neither increments
//     `consecutiveFailures` nor resets it, so a feed already at or above the
//     failing threshold when throttling starts stays there indefinitely. If the
//     variant ever keys on the counter, AC 14 is defeated on exactly the feeds
//     it was written for. Seeded at 11, the value Phase 0 measured in
//     production.
//   * THE INVERSE, which is what stops every assertion above from being a
//     constant: a feed whose `rateLimitedAt` has aged out past the suppression
//     window gets NO notice and DOES wear the mark. Without this leg, a build
//     that showed the notice unconditionally would pass.
//   * NO DATE IS RENDERED (Gate A, 2026-08-06). The stamp is re-written daily
//     on a permanently blocked feed, so any "since" phrasing states a start
//     date that is false. Asserted as the absence of a year and of an ISO date
//     anywhere in the notice.
//
// Needs a dev server and Mongo. Does NOT need CRON_SECRET: nothing here runs a
// real poll, which is deliberate — this gate is about what the panel RENDERS
// for a given stored state, and seeding that state directly is what keeps it
// fast enough to actually run every time.
import { MongoClient } from 'mongodb'
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// Transcribed from `src/lib/feedHealth.ts`, deliberately NOT imported. A gate
// that imports the threshold agrees with any change to it, including the change
// it exists to catch. Same for the suppression window.
const THRESHOLD = 2
const SUPPRESSION_MAX_AGE_MINUTES = 3 * 24 * 60

// Transcribed from `src/lib/feedScheduleCopy.ts`, for the same reason. If the
// approved copy changes, this gate must fail until someone updates it here too
// — that is the point, since the copy IS the deliverable of this step.
const THROTTLED_HOST_NOTICE = 'On a slower schedule. This host limits how often Riverbed can fetch this feed.'
const THROTTLED_REDDIT_NOTICE =
  "On a slower schedule. Reddit limits how often Riverbed can fetch this feed, so it updates once a day with the day's top posts."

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
  console.error('gate-reddit-manage-state: cannot bootstrap admin. Is the dev server up?')
  process.exit(1)
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const stamp = Date.now()
const email = `gate-reddit-manage-${stamp}@riverbed.test`
const minutesAgo = (mins) => new Date(Date.now() - mins * 60_000).toISOString()

// FIXTURES. Four feeds, each isolating exactly one thing.
//
// `redditUrl` uses the CANONICAL endpoint Phase 2 rewrites onto, so this gate
// exercises the shape production actually holds rather than a convenient
// invention. The host-class predicate matches on the parsed hostname, so a
// unique path per run keeps `Feeds`'s URL dedupe happy without leaving the
// class.
const redditUrl = (slug) => `https://www.reddit.com/r/gate${stamp}${slug}/top/.rss?t=day`
const plainUrl = (slug) => `https://gate-reddit-manage-${stamp}-${slug}.invalid/feed.xml`

const makeFeed = async (slug, url) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: { canonicalUrl: url, url, title: `Reddit gate ${slug}` },
    })
  ).json?.doc?.id

// throttled + Reddit-hosted: the steady state, and the Reddit copy variant.
const redditThrottledId = await makeFeed('reddit-throttled', redditUrl('a'))
// throttled + NOT Reddit: the generic host copy variant. Phase 1 built
// rate-limiting generically; Reddit is only the class that hits it in practice.
const plainThrottledId = await makeFeed('plain-throttled', plainUrl('b'))
// Reddit-hosted but NOT throttled: proves the notice is not drawn on host alone.
const redditHealthyId = await makeFeed('reddit-healthy', redditUrl('c'))
// Reddit-hosted with a STALE stamp and a failing counter: the inverse leg.
const redditStaleId = await makeFeed('reddit-stale', redditUrl('d'))

const ids = { redditThrottledId, plainThrottledId, redditHealthyId, redditStaleId }
assert(Object.values(ids).every(Boolean), `four fixture feeds created (${JSON.stringify(ids)})`)
if (!Object.values(ids).every(Boolean)) {
  // STOP HERE. Every later assertion selects by feed id, so a missing id becomes
  // `[data-feed-id="undefined"]`, a 30s Playwright timeout and an uncaught throw
  // that kills the run with most assertions unexercised — which reads like a
  // short pass rather than a broken setup. Precedent: gate-feed-health.
  console.error('gate-reddit-manage-state: fixture setup failed, refusing to assert against undefined ids')
  await mongo.close()
  process.exit(1)
}

const patch = async (id, body) => api('PATCH', `/feeds/${id}`, { token: adminToken, body })

// A FRESH stamp: comfortably inside the suppression window.
await patch(redditThrottledId, { rateLimitedAt: minutesAgo(30), consecutiveFailures: 11 })
await patch(plainThrottledId, { rateLimitedAt: minutesAgo(30), consecutiveFailures: 0 })
await patch(redditHealthyId, { rateLimitedAt: null, consecutiveFailures: 0 })
// A stamp PAST the window, with the counter at the failing threshold. This is
// the feed that must wear the mark and carry no notice.
await patch(redditStaleId, {
  rateLimitedAt: minutesAgo(SUPPRESSION_MAX_AGE_MINUTES + 60),
  consecutiveFailures: THRESHOLD,
})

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
  await page.waitForURL(`${BASE}/reader`, { timeout: 15000 })
}

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
await otpLogin(page)

for (const id of Object.values(ids)) {
  await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: id, mode: 'triage' } })
}

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(800)
await page.locator('[data-testid="manage-feeds-link"]').first().click()
await sleep(1800)

const row = (id) => page.locator(`[data-testid="sub-row"][data-feed-id="${id}"]`)
const notice = (id) => row(id).locator('[data-testid="feed-schedule-notice"]')
const mark = (id) => row(id).locator('[data-testid="feed-failing-mark"]')
const noticeText = async (id) => ((await notice(id).count()) ? (await notice(id).innerText()).trim() : null)

assert((await row(redditThrottledId).count()) > 0, 'precondition: Manage feeds lists the fixture feeds')

// CASE 1 — THE REDDIT VARIANT, on a throttled Reddit feed.
assert((await notice(redditThrottledId).count()) === 1, 'reddit throttled: the row carries a schedule notice')
const redditCopy = await noticeText(redditThrottledId)
assert(
  redditCopy === THROTTLED_REDDIT_NOTICE,
  `reddit throttled: it is the approved Reddit copy (got ${JSON.stringify(redditCopy)})`,
)
assert(
  (await mark(redditThrottledId).count()) === 0,
  'reddit throttled: and it wears NO red mark — the feed reads as scheduled, not broken (AC 14)',
)

// CASE 2 — THE ELEVATED COUNTER, which is the typical case and not an edge one.
// Seeded at 11 above, well past the failing threshold. If the variant ever keys
// on the counter instead of the stamp, this is the assertion that catches it.
const throttledDoc = await db.collection('feeds').findOne({ url: redditUrl('a') })
assert(
  (throttledDoc?.consecutiveFailures ?? 0) >= THRESHOLD,
  `precondition: that feed really is at or above the failing threshold (${throttledDoc?.consecutiveFailures}) — otherwise case 1 proves nothing about suppression`,
)

// CASE 3 — THE GENERIC HOST VARIANT, on a throttled NON-Reddit feed.
assert((await notice(plainThrottledId).count()) === 1, 'non-reddit throttled: the row carries a schedule notice')
const plainCopy = await noticeText(plainThrottledId)
assert(
  plainCopy === THROTTLED_HOST_NOTICE,
  `non-reddit throttled: it is the approved generic host copy (got ${JSON.stringify(plainCopy)})`,
)
assert(plainCopy !== redditCopy, 'the two variants are genuinely different strings, not one string twice')
assert(
  (await mark(plainThrottledId).count()) === 0,
  'non-reddit throttled: wears no red mark either — rate-limiting is generic, not a Reddit carve-out',
)

// CASE 4 — NO DATE (Gate A decision 2).
for (const [label, copy] of [
  ['reddit', redditCopy],
  ['non-reddit', plainCopy],
]) {
  assert(copy !== null && !/\d{4}-\d{2}-\d{2}/.test(copy), `${label}: the notice carries no ISO date`)
  assert(copy !== null && !/\b20\d{2}\b/.test(copy), `${label}: and no year either — the stamp is never rendered`)
}

// CASE 5 — THE INVERSE. A Reddit feed that is NOT throttled gets no notice.
// Without this, a build drawing the notice on host alone would pass everything
// above.
assert(
  (await notice(redditHealthyId).count()) === 0,
  'reddit healthy: a Reddit feed with no rate limit gets NO notice — the notice is not drawn on host alone',
)
assert((await mark(redditHealthyId).count()) === 0, 'reddit healthy: and no mark, since nothing is wrong with it')

// CASE 6 — SUPPRESSION AGED OUT. The stamp is past the window and the counter
// is at the threshold, so this feed falls through to the ORDINARY failing
// treatment: no notice, and the red mark returns. This is the leg that proves
// the notice tracks a LIVE stamp rather than the mere presence of one.
assert(
  (await notice(redditStaleId).count()) === 0,
  'reddit stale: a stamp past the suppression window earns NO notice',
)
assert(
  (await mark(redditStaleId).count()) === 1,
  'reddit stale: and the ordinary red mark comes back — a suppression nobody can lift is worse than a mark',
)

await ctx.close()
await browser.close()
await mongo.close()

console.log(failures === 0 ? '\ngate-reddit-manage-state: PASS' : `\ngate-reddit-manage-state: ${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
