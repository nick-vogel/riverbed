// Phase 3 Step 5a/5b gate: the polling engine (due-selection, dedupe, health
// fields, override + backoff, unsubscribe skip) and the CRON_SECRET-gated cron
// trigger that runs it.
//
// The trigger IS the built-in `GET /api/payload-jobs/run` (payload.config.ts
// wraps it to self-queue a pollFeeds job iff none is already pending, then
// falls through to Payload's runner — see the jobsCollectionOverrides
// comment). Each hit below is one poll cycle, synchronous by the time the
// response returns.
//
// ⚠ REQUIRES `ALLOW_LOOPBACK_FETCH=1` ON THE DEV SERVER, because its three feeds are
// served from loopback. They were live publishers until riverbed#40.

import { MongoClient } from 'mongodb'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { addFeedAndWait, headerCall } from './lib/feed-add.mjs'
import { atomFeed, pageNaming, serveFeedFixtures } from './lib/feed-fixture.mjs'
import { collectionNameForSlug, versionsCollectionForSlug } from './lib/collection-taxonomy.mjs'
import { assert, clearLoginLimits, failures, gateSetup } from './lib/gate-setup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const { adminLogin, api, cookieLogin } = gateSetup({ base: BASE, mailpit: MAILPIT })
const MONGO = mongoUrl()
const CRON_SECRET = process.env.CRON_SECRET
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// Local runs accumulate IP rate-limit state from earlier gates; start clean
// (CI is always fresh).
await clearLoginLimits(MONGO)

if (!CRON_SECRET) {
  console.error('gate-poll: CRON_SECRET is not set in the environment')
  process.exit(1)
}

// --- admin (local JWT strategy, same bootstrap convention as access-matrix.mjs) ---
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

const stamp = Date.now()

// Three feeds, one per behaviour below: one that two readers share, one that keeps
// its validators for the conditional GET, and one reached through a web page.
const PATHS = {
  shared: `/gate-poll-${stamp}/shared.xml`,
  conditional: `/gate-poll-${stamp}/conditional.xml`,
  page: `/gate-poll-${stamp}/page`,
  discovered: `/gate-poll-${stamp}/discovered.xml`,
}
const fixture = await serveFeedFixtures({
  [PATHS.shared]: atomFeed({ id: 'gate-poll-shared', title: 'Gate Poll Shared' }),
  [PATHS.conditional]: atomFeed({ id: 'gate-poll-conditional', title: 'Gate Poll Conditional' }),
  [PATHS.page]: pageNaming(PATHS.discovered),
  [PATHS.discovered]: atomFeed({ id: 'gate-poll-discovered', title: 'Gate Poll Discovered' }),
})
// One host name each, so the three feeds do not wait for each other. See `feed-fixture.mjs`.
const [sharedOrigin, conditionalOrigin, pageOrigin] = fixture.origins
const cleanupRun = onExitCleanupFixtures({
  feeds: new RegExp(`/gate-poll-${stamp}/|gate-poll-(skip|broken)-${stamp}\\.invalid`),
  users: new RegExp(`^gate-poll-[ab]-${stamp}@`),
})

const cookieA = await cookieLogin(`gate-poll-a-${stamp}@riverbed.test`)
const cookieB = await cookieLogin(`gate-poll-b-${stamp}@riverbed.test`)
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

// Empty the one-row cycle record, so that run 1 creates it and the later runs update it.
{
  const m = new MongoClient(MONGO)
  await m.connect()
  await m.db().collection(collectionNameForSlug('poll-outcomes')).deleteMany({})
  await m.close()
}

// Setup: A subscribes to the three reference feeds; B also subscribes to
// the shared one (AC 14 shared-feed check).
const shared = await addFeed(cookieA, `${sharedOrigin}${PATHS.shared}`)
const conditional = await addFeed(cookieA, `${conditionalOrigin}${PATHS.conditional}`)
const discovered = await addFeed(cookieA, `${pageOrigin}${PATHS.page}`)
assert(shared.ok && conditional.ok && discovered.ok, `A subscribed to all three reference feeds (shared=${shared.ok} conditional=${conditional.ok} discovered=${discovered.ok})`)
assert(
  Boolean(shared.feedId && conditional.feedId && discovered.feedId),
  `and all three report a feed id, which every assertion below is keyed on (${shared.feedId}, ${conditional.feedId}, ${discovered.feedId})`,
)

const sharedB = await addFeed(cookieB, `${sharedOrigin}${PATHS.shared}`)
// The `Boolean(shared.feedId)` conjunct keeps this from degrading to
// `undefined === undefined`, which is how the same assertion in gate-subs and
// gate-kick-refresh went silently vacuous.
assert(
  sharedB.ok && Boolean(shared.feedId) && sharedB.feedId === shared.feedId,
  `B subscribed to the SAME shared feed doc (${shared.feedId} vs ${sharedB.feedId})`,
)

// Force a real (non-conditional) fetch for the conditional feed so run 1 establishes a fresh
// ETag baseline; run 2 then exercises the real conditional-GET path.
await patchFeed(conditional.feedId, { etag: null, lastModified: null })

// Part 1 — Run 1: due-selection, health fields, dedupe baseline
for (const id of [shared.feedId, conditional.feedId, discovered.feedId]) await forceDue(id)

const run1At = Date.now()
const run1 = await runCron()
assert(run1.status === 200, `run 1 (cron route, valid secret) executed (${run1.status})`)

const [sharedAfter1, conditionalAfter1, discoveredAfter1] = await Promise.all([getFeed(shared.feedId), getFeed(conditional.feedId), getFeed(discovered.feedId)])
const [sharedItems1, discoveredItems1] = await Promise.all([itemCount(shared.feedId), itemCount(discovered.feedId)])

for (const [name, feed] of [['shared feed', sharedAfter1], ['conditional feed', conditionalAfter1], ['discovered feed', discoveredAfter1]]) {
  assert(Boolean(feed.lastPolledAt) && new Date(feed.lastPolledAt).getTime() >= run1At - 5000, `${name}: lastPolledAt set by run 1`)
  assert(Boolean(feed.nextDueAt) && new Date(feed.nextDueAt).getTime() > run1At, `${name}: nextDueAt advanced past run 1`)
}
// `itemCount` answers -1 when its read fails, and two empty feeds are equal too,
// so the no-duplicates checks after run 2 mean nothing without these baselines.
for (const [name, count] of [['shared feed', sharedItems1], ['discovered feed', discoveredItems1]]) {
  assert(count > 0, `${name}: has items after run 1 (${count})`)
}
assert(conditionalAfter1.lastStatus !== 304, `conditional feed: run 1 was a real fetch, not a 304 (cleared ETag baseline; got ${conditionalAfter1.lastStatus})`)

// Part 1 — Run 2: re-due the same feeds. A 304 returns no items, so it cannot
// show dedupe: the shared and discovered feeds lose their validators to force a full
// fetch, and the conditional feed keeps its own for the pinned conditional-GET 304.
for (const id of [shared.feedId, discovered.feedId]) await patchFeed(id, { etag: null, lastModified: null })
for (const id of [shared.feedId, conditional.feedId, discovered.feedId]) await forceDue(id)
const run2 = await runCron()
assert(run2.status === 200, `run 2 (cron route) executed (${run2.status})`)

const [sharedItems2, discoveredItems2] = await Promise.all([itemCount(shared.feedId), itemCount(discovered.feedId)])
const [sharedAfter2, conditionalAfter2, discoveredAfter2] = await Promise.all([getFeed(shared.feedId), getFeed(conditional.feedId), getFeed(discovered.feedId)])

for (const [name, feed] of [['shared feed', sharedAfter2], ['discovered feed', discoveredAfter2]]) {
  assert(feed.lastStatus === 200, `${name}: run 2 fetched the feed again in full (${feed.lastStatus})`)
}
assert(sharedItems2 === sharedItems1, `shared feed: run 2 created 0 duplicate items (${sharedItems1} -> ${sharedItems2})`)
assert(discoveredItems2 === discoveredItems1, `discovered feed: run 2 created 0 duplicate items (${discoveredItems1} -> ${discoveredItems2})`)
assert(conditionalAfter2.lastStatus === 304, `conditional feed: run 2 hit the conditional-GET 304 path (AC 12 pin; got ${conditionalAfter2.lastStatus})`)

// AC 31 (polling half) — both A and B unsubscribe from a feed;
// the next cycle's due-feed query must skip it (zero subscribers).
// A dedicated fixture, not one of the three reference feeds: later runs
// still need A subscribed to those.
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
await patchFeed(discovered.feedId, { pollIntervalMinutes: 5 })
await forceDue(discovered.feedId)
const run4At = Date.now()
const run4 = await runCron()
assert(run4.status === 200, `run 4 (cron route) executed (${run4.status})`)
const discoveredAfterOverride = await getFeed(discovered.feedId)
const discoveredExpectedDue = run4At + 5 * 60_000
assert(
  Math.abs(new Date(discoveredAfterOverride.nextDueAt).getTime() - discoveredExpectedDue) < 3 * 60_000,
  `discovered feed: 5-minute pollIntervalMinutes override moved nextDueAt (got ${discoveredAfterOverride.nextDueAt}, expected ~${new Date(discoveredExpectedDue).toISOString()})`,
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
// interval (reusing the discovered feed's 5-minute override).
await patchFeed(discovered.feedId, { consecutiveFailures: 5 })
await forceDue(discovered.feedId)
const run6At = Date.now()
const run6 = await runCron()
assert(run6.status === 200, `run 6 (cron route) executed (${run6.status})`)
const discoveredAfterReset = await getFeed(discovered.feedId)
assert(discoveredAfterReset.consecutiveFailures === 0, `discovered feed: consecutiveFailures reset to 0 on success (was 5)`)
const discoveredResetExpectedDue = run6At + 5 * 60_000
assert(
  Math.abs(new Date(discoveredAfterReset.nextDueAt).getTime() - discoveredResetExpectedDue) < 3 * 60_000,
  `discovered feed: interval back to the 5-minute override (not the stale backoff) after reset (got ${discoveredAfterReset.nextDueAt})`,
)

// NO VERSION HISTORY for feeds, items and the cycle record (riverbed#135). The runs above
// created and updated the feeds and the cycle record, and created the items. The admin
// edits one item here, for the write that no run makes.
{
  const editedTitle = `Gate Poll Edited ${stamp}`
  const listed = await api('GET', `/items?where[feed][equals]=${shared.feedId}&limit=1`, { token: adminToken })
  const edited = await api('PATCH', `/items/${listed.json?.docs?.[0]?.id}`, { token: adminToken, body: { title: editedTitle } })
  assert(edited.json?.doc?.title === editedTitle, `the admin edited one polled item (${edited.status})`)

  const m = new MongoClient(MONGO)
  await m.connect()
  const db = m.db()
  const feedIds = [shared.feedId, conditional.feedId, discovered.feedId, skipId, brokenId].map(String)
  const idsIn = async (slug, keep) =>
    (await db.collection(collectionNameForSlug(slug)).find({}).toArray()).filter(keep).map((d) => String(d._id))
  const written = {
    feeds: await idsIn('feeds', (d) => feedIds.includes(String(d._id))),
    items: await idsIn('items', (d) => feedIds.includes(String(d.feed))),
    'poll-outcomes': await idsIn('poll-outcomes', () => true),
    subscriptions: await idsIn('subscriptions', (d) => feedIds.includes(String(d.feed))),
  }
  const historyRows = async (slug) =>
    (await db.collection(versionsCollectionForSlug(slug)).find({}, { projection: { parent: 1 } }).toArray()).filter(
      (row) => written[slug].includes(String(row.parent)),
    ).length
  // The control: subscriptions keep their history, so a count that finds nothing there is
  // a broken count.
  const control = await historyRows('subscriptions')
  assert(control >= written.subscriptions.length && control > 0, `subscriptions keep their history (${control} rows)`)
  for (const slug of ['feeds', 'items', 'poll-outcomes']) {
    assert(written[slug].length > 0, `${slug}: this gate wrote ${written[slug].length} document(s)`)
    const rows = await historyRows(slug)
    assert(rows === 0, `${slug}: those writes left no version row (${rows})`)
  }
  await m.close()
}

await fixture.close()
await cleanupRun()
if (failures > 0) {
  console.error(`gate-poll: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-poll: all assertions passed')
