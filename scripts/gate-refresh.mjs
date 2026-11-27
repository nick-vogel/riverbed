// Phase 4 Step 5 gate: manual refresh (AC 33) — auth boundary, fetches
// unconditionally regardless of nextDueAt, backoff/cron-liveness isolation
// (the point of the fetchAndPersistFeed('scheduled'|'manual') split), the
// 60s per-(user,feed) rate limit, and the non-subscriber 403.
//
// ⚠ REQUIRES `ALLOW_LOOPBACK_FETCH=1` ON THE DEV SERVER (background-poll AC 28).
//
// This gate serves its own feed from a local fixture server rather than fetching
// a live external host, so no assertion here inherits network flakiness and
// xkcd.com being down can never read as a refresh regression. The app's SSRF
// guard forbids loopback targets by default, so the dev server this gate drives
// must have been STARTED with ALLOW_LOOPBACK_FETCH=1 (and not as production) —
// it is read per request, but the process still has to carry it. Without it,
// every fetch below fails with `forbidden target: 127.0.0.1 resolves to
// 127.0.0.1` and the first assertion fails for a reason that has nothing to do
// with refresh. Restart the dev server, the same way a payload.config.ts change
// needs one.
import { createServer } from 'node:http'

import { MongoClient, ObjectId } from 'mongodb'
import { addFeedAndWait, headerCall } from './lib/feed-add.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.db().collection('manualRefreshLimits').deleteMany({})
  // Phase 3 added an atomic per-FEED claim inside `fetchAndPersistFeed`, and
  // this gate reuses one real feed (xkcd) across runs. Two runs inside the 60s
  // claim window would leave the second one's refresh legitimately throttled,
  // so the claims are cleared here for the same reason the per-user limits
  // already are: adjust the fixture window, never the product rule.
  await pre.db().collection('feedFetchClaims').deleteMany({})
  await pre.close()
}

const login = async (email) => {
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

// --- the local fixture feed (AC 28) -----------------------------------------
//
// A FIXED port, deliberately, not an ephemeral one: the feed URL is the identity
// of the shared feed doc, so a stable URL means run N+1 reuses run N's feed the
// way the xkcd URL used to. An ephemeral port would mint a new feed doc plus a
// fresh set of items on every run and leave them behind — and gate residue has
// previously slowed the dev database enough that unrelated browser gates started
// failing like product defects.
//
// Three entries, well under DEFAULT_POST_LIMIT (25), so `seedFloorFrom` returns
// no floor and every item is list-eligible for a new subscriber. A fixture that
// tripped the floor would hide its own items and fail the mark-all coverage
// below for a reason that looks nothing like the cause.
const FIXTURE_PORT = 39281
const FIXTURE_ITEMS = 3

const fixtureEntry = (n) => `
  <entry>
    <id>urn:riverbed:gate-refresh:${n}</id>
    <title>Fixture item ${n}</title>
    <link href="http://example.invalid/gate-refresh/${n}"/>
    <updated>${new Date(Date.UTC(2026, 6, 20 + n)).toISOString()}</updated>
    <summary>fixture body ${n}</summary>
  </entry>`

const fixtureAtom = () => `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Gate Refresh Fixture</title>
  <link href="http://example.invalid/gate-refresh/"/>
  <id>urn:riverbed:gate-refresh-fixture</id>
  <updated>${new Date(Date.UTC(2026, 6, 20 + FIXTURE_ITEMS)).toISOString()}</updated>${Array.from(
    { length: FIXTURE_ITEMS },
    (_, i) => fixtureEntry(i + 1),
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
  console.error(
    `gate-refresh: could not bind the fixture server to 127.0.0.1:${FIXTURE_PORT} (${err.code || err.message}). ` +
      `A previous run may have left one listening — check \`lsof -nP -iTCP:${FIXTURE_PORT}\`.`,
  )
  process.exit(1)
}
const FIXTURE_URL = `http://127.0.0.1:${FIXTURE_PORT}/atom.xml`

const stamp = Date.now()
const cookieA = await login(`gate-refresh-a-${stamp}@riverbed.test`)
const cookieB = await login(`gate-refresh-b-${stamp}@riverbed.test`)

// The add runs as a background job now, so this waits for it. The fixture-hit
// assertion below depends on that wait: the outbound fetch happens inside the
// job, so an unwaited enqueue would be racing it and `fixtureHits` would read 0
// most of the time.
const addA = await addFeedAndWait(headerCall(BASE, { Cookie: cookieA }), FIXTURE_URL)
assert(
  addA.ok,
  `A subscribed to the local fixture feed (${addA.ok ? FIXTURE_URL : `${addA.status}: ${addA.error}`})`,
)
assert(fixtureHits > 0, `the fixture server actually served the add (${fixtureHits} hit(s))`)
// Every `new ObjectId(addA.feedId)` below throws on an undefined id, which stops
// the gate dead and reads as "nothing else was wrong" rather than "nothing else
// was checked" — the same failure mode the bail-out just below is written for.
assert(Boolean(addA.feedId), 'and the finished add reports the feed id the rest of this gate is keyed on')

// Bail out CLEANLY rather than letting the next block dereference a feed that
// was never created. Every assertion below this point is about a feed the add
// was supposed to produce, so continuing past a failed add throws a TypeError
// on the first `feedAfter.*` read — and a gate that CRASHES stops running its
// remaining assertions, which reads as "nothing else was wrong" instead of
// "nothing else was checked".
if (!addA.ok || !addA.feedId) {
  if (/forbidden target/.test(JSON.stringify(addA))) {
    console.error(
      '\ngate-refresh: the dev server rejected a loopback fetch. It must be started with ALLOW_LOOPBACK_FETCH=1 ' +
        '(and not NODE_ENV=production) for this gate to reach its own fixture. See the header comment.\n',
    )
  }
  console.error(`gate-refresh: the add failed, so the remaining assertions were NOT exercised. ${failures} failure(s)`)
  await new Promise((resolve) => fixture.close(resolve))
  process.exit(1)
}

// Force nextDueAt far into the future — manual refresh must fetch anyway,
// unconditionally, regardless of due-ness.
const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('feeds').updateOne(
  { _id: new ObjectId(addA.feedId) },
  { $set: { nextDueAt: new Date(Date.now() + 60 * 60 * 1000), consecutiveFailures: 3 } },
)
const feedBefore = await db.collection('feeds').findOne({ _id: new ObjectId(addA.feedId) })

const hitsBeforeRefresh = fixtureHits
const refresh1 = await fetch(`${BASE}/app-feeds/${addA.feedId}/refresh`, { method: 'POST', headers: { Cookie: cookieA } })
const refresh1json = await refresh1.json()
assert(refresh1.status === 200 && refresh1json.ok, `refresh executed despite nextDueAt in the future (${refresh1.status})`)
// The fixture server is the ground truth for "a fetch happened". Every other
// signal here is app-reported state, which a claim-throttled no-op still writes
// convincingly enough to pass (that is exactly what the lastManualRefreshAt
// comment below is about) — this counts the actual inbound request.
assert(
  fixtureHits > hitsBeforeRefresh,
  `the refresh really hit the network, not just the app's own bookkeeping (${hitsBeforeRefresh} → ${fixtureHits})`,
)

const feedAfter = await db.collection('feeds').findOne({ _id: new ObjectId(addA.feedId) })
// Compared against the BEFORE value, not merely asserted truthy. Truthiness
// passed vacuously the moment this feed had ever been refreshed by any earlier
// run — and Phase 3 made that reachable: a claim-throttled refresh now returns
// 200/ok while doing no work at all, so the weaker assertion would have gone
// green on a refresh that never happened.
assert(
  Boolean(feedAfter.lastManualRefreshAt) &&
    (feedAfter.lastManualRefreshAt ?? null)?.getTime?.() !== (feedBefore.lastManualRefreshAt ?? null)?.getTime?.(),
  'lastManualRefreshAt advanced (compared against its prior value, not just truthy)',
)
assert(refresh1json.outcome === 'ok', `the refresh actually fetched rather than being claim-throttled (${refresh1json.outcome})`)
assert(
  new Date(feedAfter.nextDueAt).getTime() === new Date(feedBefore.nextDueAt).getTime(),
  'nextDueAt UNCHANGED by the manual refresh (backoff isolation)',
)
assert(feedAfter.consecutiveFailures === feedBefore.consecutiveFailures, 'consecutiveFailures UNCHANGED by the manual refresh')
// Date fields compare by value, not reference — two separately-fetched
// MongoDB reads never return the SAME Date object instance.
const sameTime = (a, b) => (a ?? null)?.getTime?.() === (b ?? null)?.getTime?.() || (!a && !b)
assert(
  sameTime(feedAfter.lastPolledAt, feedBefore.lastPolledAt),
  'lastPolledAt UNCHANGED by the manual refresh (Phase 6 AC 29 cron-liveness isolation)',
)

const hitsBeforeRateLimited = fixtureHits
const refresh2 = await fetch(`${BASE}/app-feeds/${addA.feedId}/refresh`, { method: 'POST', headers: { Cookie: cookieA } })
assert(refresh2.status === 429, `second refresh within 60s is rate-limited (${refresh2.status})`)
const feedAfterRateLimited = await db.collection('feeds').findOne({ _id: new ObjectId(addA.feedId) })
assert(sameTime(feedAfterRateLimited.lastManualRefreshAt, feedAfter.lastManualRefreshAt), 'rate-limited call did not fetch again')
assert(
  fixtureHits === hitsBeforeRateLimited,
  `the rate-limited call issued no outbound fetch at all (${hitsBeforeRateLimited} → ${fixtureHits})`,
)

const refresh3 = await fetch(`${BASE}/app-feeds/${addA.feedId}/refresh`, { method: 'POST', headers: { Cookie: cookieB } })
assert(refresh3.status === 403, `non-subscriber refresh is refused (${refresh3.status})`)

// The bulk mark-all-as-read rule is AC 17.
// The refresh above populated A's LOCAL FIXTURE feed (the xkcd fetch was replaced
// in phase 5), so A has unread items to bulk-mark.
const unreadOf = async (cookie) => await fetch(`${BASE}/app-reader/unread`, { headers: { Cookie: cookie } }).then((r) => r.json())
const markAll = (cookie, body) =>
  fetch(`${BASE}/app-items/mark-all`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  }).then((r) => r.json())

const Acount = (await unreadOf(cookieA)).totalUnread
assert(Acount > 0, `A has unread items to bulk-mark (${Acount})`)

const bMark = await markAll(cookieB, { action: 'read' })
assert(bMark.ok && bMark.markedIds.length === 0, `B (no subs) bulk-mark touches nothing (${bMark.markedIds?.length})`)
assert((await unreadOf(cookieA)).totalUnread === Acount, `A's unread untouched by B's bulk-mark (still ${Acount})`)

const aMark = await markAll(cookieA, { action: 'read' })
assert(aMark.ok && aMark.markedIds.length === Acount, `A bulk-mark marked all ${Acount} unread (got ${aMark.markedIds?.length})`)
assert((await unreadOf(cookieA)).totalUnread === 0, "A's unread is 0 after bulk-mark")

const aMark2 = await markAll(cookieA, { action: 'read' })
assert(aMark2.markedIds.length === 0, `re-running bulk-mark over an all-read scope is a no-op (${aMark2.markedIds?.length})`)

const aUndo = await markAll(cookieA, { action: 'undo', itemIds: aMark.markedIds })
assert(aUndo.ok && aUndo.restored === Acount, `undo restored the whole batch (${aUndo.restored} == ${Acount})`)
assert((await unreadOf(cookieA)).totalUnread === Acount, `A's unread back to ${Acount} after undo`)

await mongo.close()
await new Promise((resolve) => fixture.close(resolve))

if (failures > 0) {
  console.error(`gate-refresh: ${failures} failure(s)`)
  process.exit(1)
}
console.log(`gate-refresh: all assertions passed (fixture served ${fixtureHits} request(s), no external host)`)
