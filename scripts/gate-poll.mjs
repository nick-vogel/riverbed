// Phase 3 Step 5a/5b gate: the polling engine (due-selection, dedupe, health
// fields, override + backoff, unsubscribe skip) and the CRON_SECRET-gated cron
// trigger that runs it.
//
// The trigger IS the built-in `GET /api/payload-jobs/run` (payload.config.ts
// wraps it to self-queue a pollFeeds job iff none is already pending, then
// falls through to Payload's runner — see the jobsCollectionOverrides
// comment). Each hit below is one poll cycle, synchronous by the time the
// response returns.

import { MongoClient } from 'mongodb'
import { addFeedAndWait, headerCall } from './lib/feed-add.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const CRON_SECRET = process.env.CRON_SECRET
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// Local runs accumulate IP rate-limit state from earlier gates; start clean
// (CI is always fresh).
{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

if (!CRON_SECRET) {
  console.error('gate-poll: CRON_SECRET is not set in the environment')
  process.exit(1)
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

// --- admin (local JWT strategy, same bootstrap convention as access-matrix.mjs) ---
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
  if (first.status >= 400) {
    console.error(`gate-poll: cannot bootstrap admin (${first.status}); set ADMIN_EMAIL/ADMIN_PASSWORD on a used database`)
    process.exit(1)
  }
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
const me = await api('GET', '/users/me', { token: adminToken })
if (me.json?.user?.role !== 'admin') {
  console.error('gate-poll: bootstrap account is not an admin; aborting')
  process.exit(1)
}

// --- readers (passwordless OTP session cookies) ---
const otpLogin = async (email) => {
  await fetch(`${BASE}/auth/email-otp/send-verification-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, type: 'sign-in' }),
  })
  let otp = null
  for (let i = 0; i < 10 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  const res = await fetch(`${BASE}/auth/sign-in/email-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, otp }),
  })
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
}

const stamp = Date.now()
const cookieA = await otpLogin(`gate-poll-a-${stamp}@riverbed.test`)
const cookieB = await otpLogin(`gate-poll-b-${stamp}@riverbed.test`)
const asA = (path, opts = {}) => fetch(`${BASE}${path}`, { ...opts, headers: { ...opts.headers, Cookie: cookieA } })
const asB = (path, opts = {}) => fetch(`${BASE}${path}`, { ...opts, headers: { ...opts.headers, Cookie: cookieB } })

// Takes the COOKIE rather than the `as*` wrapper, because the add is a
// background job now and draining it needs a GET as well as the POST. Everything
// below reads `feedId` off the result, and this whole gate is keyed on those
// ids: an unwaited enqueue supplies none of them and `forceDue(undefined)`
// silently patches nothing.
const addFeed = (cookie, url) => addFeedAndWait(headerCall(BASE, { Cookie: cookie }), url)

// --- shared helpers ---
const getFeed = async (id) => (await api('GET', `/feeds/${id}`, { token: adminToken })).json
const patchFeed = async (id, data) => api('PATCH', `/feeds/${id}`, { token: adminToken, body: data })
const forceDue = async (id) => patchFeed(id, { nextDueAt: new Date(Date.now() - 60_000).toISOString() })
const itemCount = async (id) =>
  (await api('GET', `/items?where[feed][equals]=${id}&limit=1`, { token: adminToken })).json?.totalDocs ?? -1

/**
 * Drop every outstanding feed-fetch claim.
 *
 * ⚠ WITHOUT THIS, RUNS 2, 4 AND 6 DO NOTHING. A fetch stamps a 60-second claim on
 * its feed, and `runPollCycle` skips any feed inside that window
 * ("fetched within the claim window"). This gate fires six cron runs back to
 * back, so every run after the first lands well inside 60 seconds of the one
 * before it and its feeds are skipped — the cycle still answers 200, the feed
 * doc simply never moves. That reads as four product failures (the conditional-GET
 * 304 pin, the pollIntervalMinutes override, and the failure reset twice) when
 * nothing is wrong with any of them: driving the same feed by hand once the
 * window has lapsed passes every one.
 *
 * `gate-kick-refresh` clears the same collection for the same reason before its
 * concurrent-kick case. Claim throttling has its own coverage there; it is not
 * under test here, and leaving it live only hides what this gate does measure.
 */
const clearFeedClaims = async () => {
  const m = new MongoClient(MONGO)
  await m.connect()
  await m.db().collection('feedFetchClaims').deleteMany({})
  await m.close()
}

const runCron = async (auth = true) => {
  await clearFeedClaims()
  const res = await fetch(`${BASE}/api/payload-jobs/run`, {
    headers: auth ? { Authorization: `Bearer ${CRON_SECRET}` } : {},
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}

// Part 2 (negative case first — cheap, and proves the boundary
// before we lean on the route for everything else below)
const noAuth = await runCron(false)
assert(noAuth.status === 401 || noAuth.status === 403, `cron route rejects a request with no secret (${noAuth.status})`)

// Setup: A subscribes to the three live reference feeds; B also
// subscribes to Ars (AC 14 shared-feed check).
const ars = await addFeed(cookieA, 'https://feeds.arstechnica.com/arstechnica/index')
const xkcd = await addFeed(cookieA, 'https://xkcd.com/atom.xml')
const df = await addFeed(cookieA, 'https://daringfireball.net')
assert(ars.ok && xkcd.ok && df.ok, `A subscribed to all three reference feeds (ars=${ars.ok} xkcd=${xkcd.ok} df=${df.ok})`)
assert(
  Boolean(ars.feedId && xkcd.feedId && df.feedId),
  `and all three report a feed id, which every assertion below is keyed on (${ars.feedId}, ${xkcd.feedId}, ${df.feedId})`,
)

const arsB = await addFeed(cookieB, 'https://feeds.arstechnica.com/arstechnica/index')
// The `Boolean(ars.feedId)` conjunct keeps this from degrading to
// `undefined === undefined`, which is how the same assertion in gate-subs and
// gate-kick-refresh went silently vacuous.
assert(
  arsB.ok && Boolean(ars.feedId) && arsB.feedId === ars.feedId,
  `B subscribed to the SAME shared Ars feed doc (${ars.feedId} vs ${arsB.feedId})`,
)

// Force a real (non-conditional) fetch for xkcd so run 1 establishes a fresh
// ETag baseline; run 2 then exercises the real conditional-GET path.
await patchFeed(xkcd.feedId, { etag: null, lastModified: null })

// Part 1 — Run 1: due-selection, health fields, dedupe baseline
for (const id of [ars.feedId, xkcd.feedId, df.feedId]) await forceDue(id)

const run1At = Date.now()
const run1 = await runCron()
assert(run1.status === 200, `run 1 (cron route, valid secret) executed (${run1.status})`)

const [arsAfter1, xkcdAfter1, dfAfter1] = await Promise.all([getFeed(ars.feedId), getFeed(xkcd.feedId), getFeed(df.feedId)])
const [arsItems1, dfItems1] = await Promise.all([itemCount(ars.feedId), itemCount(df.feedId)])

for (const [name, feed] of [['Ars', arsAfter1], ['xkcd', xkcdAfter1], ['Daring Fireball', dfAfter1]]) {
  assert(Boolean(feed.lastPolledAt) && new Date(feed.lastPolledAt).getTime() >= run1At - 5000, `${name}: lastPolledAt set by run 1`)
  assert(Boolean(feed.nextDueAt) && new Date(feed.nextDueAt).getTime() > run1At, `${name}: nextDueAt advanced past run 1`)
}
// `itemCount` answers -1 when its read fails, and two empty feeds are equal too,
// so the no-duplicates checks after run 2 mean nothing without these baselines.
for (const [name, count] of [['Ars', arsItems1], ['Daring Fireball', dfItems1]]) {
  assert(count > 0, `${name}: has items after run 1 (${count})`)
}
assert(xkcdAfter1.lastStatus !== 304, `xkcd: run 1 was a real fetch, not a 304 (cleared ETag baseline; got ${xkcdAfter1.lastStatus})`)

// Part 1 — Run 2: re-due the same feeds. A 304 returns no items, so it cannot
// show dedupe: Ars and Daring Fireball lose their validators to force a full
// fetch, and xkcd keeps its own for the pinned conditional-GET 304.
for (const id of [ars.feedId, df.feedId]) await patchFeed(id, { etag: null, lastModified: null })
for (const id of [ars.feedId, xkcd.feedId, df.feedId]) await forceDue(id)
const run2 = await runCron()
assert(run2.status === 200, `run 2 (cron route) executed (${run2.status})`)

const [arsItems2, dfItems2] = await Promise.all([itemCount(ars.feedId), itemCount(df.feedId)])
const [arsAfter2, xkcdAfter2, dfAfter2] = await Promise.all([getFeed(ars.feedId), getFeed(xkcd.feedId), getFeed(df.feedId)])

for (const [name, feed] of [['Ars', arsAfter2], ['Daring Fireball', dfAfter2]]) {
  assert(feed.lastStatus === 200, `${name}: run 2 fetched the feed again in full (${feed.lastStatus})`)
}
assert(arsItems2 === arsItems1, `Ars: run 2 created 0 duplicate items (${arsItems1} -> ${arsItems2})`)
assert(dfItems2 === dfItems1, `Daring Fireball: run 2 created 0 duplicate items (${dfItems1} -> ${dfItems2})`)
assert(xkcdAfter2.lastStatus === 304, `xkcd: run 2 hit the conditional-GET 304 path (AC 12 pin; got ${xkcdAfter2.lastStatus})`)

// AC 31 (polling half) — both A and B unsubscribe from a feed;
// the next cycle's due-feed query must skip it (zero subscribers).
// A dedicated fixture, not one of the three reference feeds: those are
// reused across the other phase-3 gates, which leave their own readers
// subscribed forever, so their subscriber count is never genuinely zero
// on a shared local dev database (only CI starts fresh).
const skipFixture = await api('POST', '/feeds', {
  token: adminToken,
  body: {
    canonicalUrl: `gate-poll-skip-${stamp}.invalid/feed`,
    url: `https://gate-poll-skip-${stamp}.invalid/feed`,
    title: 'gate-poll zero-subscriber fixture',
  },
})
const skipId = skipFixture.json?.doc?.id
const subA = await asA('/api/subscriptions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ feed: skipId }),
}).then((r) => r.json())
const subB = await asB('/api/subscriptions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ feed: skipId }),
}).then((r) => r.json())
await asA(`/api/subscriptions/${subA.doc.id}`, { method: 'DELETE' })
await asB(`/api/subscriptions/${subB.doc.id}`, { method: 'DELETE' })
const skipBefore = await getFeed(skipId)
await forceDue(skipId)
const run3 = await runCron()
assert(run3.status === 200, `run 3 (cron route) executed (${run3.status})`)
const skipAfter = await getFeed(skipId)
assert(
  skipAfter.lastPolledAt === skipBefore.lastPolledAt,
  `zero-subscriber feed skipped by the due-feed query despite nextDueAt in the past (AC 31 polling half; before=${skipBefore.lastPolledAt} after=${skipAfter.lastPolledAt})`,
)

// AC 32 — per-feed override moves nextDueAt.
await patchFeed(df.feedId, { pollIntervalMinutes: 5 })
await forceDue(df.feedId)
const run4At = Date.now()
const run4 = await runCron()
assert(run4.status === 200, `run 4 (cron route) executed (${run4.status})`)
const dfAfterOverride = await getFeed(df.feedId)
const dfExpectedDue = run4At + 5 * 60_000
assert(
  Math.abs(new Date(dfAfterOverride.nextDueAt).getTime() - dfExpectedDue) < 3 * 60_000,
  `Daring Fireball: 5-minute pollIntervalMinutes override moved nextDueAt (got ${dfAfterOverride.nextDueAt}, expected ~${new Date(dfExpectedDue).toISOString()})`,
)

// AC 32 — consecutive failures back off to the daily cap.
const broken = await api('POST', '/feeds', {
  token: adminToken,
  body: {
    canonicalUrl: `gate-poll-broken-${stamp}.invalid/feed`,
    url: `https://gate-poll-broken-${stamp}.invalid/feed`,
    title: 'gate-poll broken fixture',
  },
})
assert(broken.status === 201, `admin created a deliberately-broken feed fixture (${broken.status})`)
const brokenId = broken.json?.doc?.id
await asA('/api/subscriptions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ feed: brokenId }),
})
await patchFeed(brokenId, { consecutiveFailures: 20 })
await forceDue(brokenId)
const run5At = Date.now()
const run5 = await runCron()
assert(run5.status === 200, `run 5 (cron route) executed (${run5.status})`)
const brokenAfter = await getFeed(brokenId)
assert(brokenAfter.consecutiveFailures === 21, `broken feed: consecutiveFailures incremented (20 -> ${brokenAfter.consecutiveFailures})`)
assert(brokenAfter.lastStatus === 0, `broken feed: lastStatus reflects a network failure (${brokenAfter.lastStatus})`)
const brokenExpectedDue = run5At + 24 * 60 * 60_000
assert(
  Math.abs(new Date(brokenAfter.nextDueAt).getTime() - brokenExpectedDue) < 3 * 60_000,
  `broken feed: backoff capped at the daily interval (got ${brokenAfter.nextDueAt}, expected ~${new Date(brokenExpectedDue).toISOString()})`,
)

// AC 32 — a successful poll resets consecutiveFailures and the
// interval (reusing Daring Fireball's 5-minute override).
await patchFeed(df.feedId, { consecutiveFailures: 5 })
await forceDue(df.feedId)
const run6At = Date.now()
const run6 = await runCron()
assert(run6.status === 200, `run 6 (cron route) executed (${run6.status})`)
const dfAfterReset = await getFeed(df.feedId)
assert(dfAfterReset.consecutiveFailures === 0, `Daring Fireball: consecutiveFailures reset to 0 on success (was 5)`)
const dfResetExpectedDue = run6At + 5 * 60_000
assert(
  Math.abs(new Date(dfAfterReset.nextDueAt).getTime() - dfResetExpectedDue) < 3 * 60_000,
  `Daring Fireball: interval back to the 5-minute override (not the stale backoff) after reset (got ${dfAfterReset.nextDueAt})`,
)

if (failures > 0) {
  console.error(`gate-poll: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-poll: all assertions passed')
