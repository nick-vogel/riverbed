// Phase 3 gate: Refresh as a queued kick (AC 13, 14, 16, 17, 19).
//
// The assertion this gate exists for is AC 14's: `payload.jobs.run()` defaults to
// `queue: 'default', limit: 10` and `pollFeeds` lives on `default`, so a bare
// trigger would let a Refresh tap execute an uncapped `runPollCycle` inside a
// user request. `runByID` is what prevents it, and a seeded pending `pollFeeds`
// job surviving a kick untouched is the only way to prove it from outside.
//
// ⚠ REQUIRES `ALLOW_LOOPBACK_FETCH=1` ON THE DEV SERVER, because its two feeds are
// served from loopback. They were live publishers until riverbed#40.
import { MongoClient, ObjectId } from 'mongodb'
import { emptyCrossRunState, onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { addFeedAndWait, headerCall } from './lib/feed-add.mjs'
import { atomFeed, serveFeedFixtures } from './lib/feed-fixture.mjs'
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

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()

await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})
await db.collection('manualRefreshLimits').deleteMany({})
await db.collection('feedFetchClaims').deleteMany({})

// THE STATE THIS GATE LEAVES BEHIND IS CLEANED BY THE ONE TOOL THAT KNOWS ABOUT
// IT. This gate seeds three `payload-jobs` rows further down and deletes none of
// them, so a run inherits the previous run's pending jobs, and a leftover pending
// poll job makes the enqueue path count it and skip enqueuing. The sweep empties
// every collection the taxonomy marks `crossRun`, that one included, so no
// collection, field or allowance is written here to go stale. (riverbed#152.)
await emptyCrossRunState()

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

const kick = (cookie, body = {}) =>
  fetch(`${BASE}/app-feeds/kick-refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  })

const stamp = Date.now()
const dir = `/gate-kick-${stamp}`
const fixture = await serveFeedFixtures({
  // Late, so the first kick's outcome is still `pending` when it is read below. Without
  // it, only the app's 2-second spacing per host holds the job, and a slow machine can
  // use that up before the kick.
  [`${dir}/shared.xml`]: { body: atomFeed({ id: 'gate-kick-shared', title: 'Gate Kick Shared' }), delayMs: 1000 },
  [`${dir}/b-only.xml`]: atomFeed({ id: 'gate-kick-b-only', title: 'Gate Kick B Only' }),
})
const cleanupRun = onExitCleanupFixtures({
  feeds: new RegExp(`/gate-kick-${stamp}/`),
  users: new RegExp(`^gate-kick-[ab]-${stamp}@`),
})
const cookieA = await login(`gate-kick-a-${stamp}@riverbed.test`)
const cookieB = await login(`gate-kick-b-${stamp}@riverbed.test`)

// ---- AC 16: the auth boundary ----
const anon = await fetch(`${BASE}/app-feeds/kick-refresh`, { method: 'POST' })
assert(anon.status === 401, `no session returns 401 (${anon.status})`)
assert(
  (anon.headers.get('content-type') || '').includes('application/json'),
  'the 401 body is JSON, not HTML — the client branches on the status and would save an error body otherwise',
)

// Both users subscribe to the SAME feed, which is what makes the shared-feed
// claim case below meaningful: feeds are deduped, so A and B hold two
// subscriptions to one feed row.
// All three adds WAIT for their background job. Two reasons, and the second one
// is why this is not merely tidiness: `new ObjectId(addA.feedId)` further down
// throws on an undefined id, and the dedupe assertion right below silently
// becomes `undefined === undefined` — permanently true — on one.
const addA = await addFeedAndWait(headerCall(BASE, { Cookie: cookieA }), `${fixture.origin}${dir}/shared.xml`)
assert(addA.ok, `A subscribed to the shared feed (${addA.status}${addA.error ? `: ${addA.error}` : ''})`)
const addB = await addFeedAndWait(headerCall(BASE, { Cookie: cookieB }), `${fixture.origin}${dir}/shared.xml`)
// `Boolean(addA.feedId)` is the non-vacuity conjunct, in the same spirit as the
// explicit precondition assertion further down this file: a comparison of two
// absent ids passes and proves nothing.
assert(
  addB.ok && Boolean(addA.feedId) && addB.feedId === addA.feedId,
  `B subscribed to the SAME deduped feed row (${addA.feedId} vs ${addB.feedId})`,
)

// A feed only B holds, so A naming it must be refused.
const addBOnly = await addFeedAndWait(headerCall(BASE, { Cookie: cookieB }), `${fixture.origin}${dir}/b-only.xml`)
assert(addBOnly.ok, `B subscribed to a feed A does not hold (${addBOnly.status}${addBOnly.error ? `: ${addBOnly.error}` : ''})`)
assert(Boolean(addBOnly.feedId), 'and that feed has a real id, so the 403 probe below names a feed that exists')

const forbidden = await kick(cookieA, { feed: addBOnly.feedId })
assert(forbidden.status === 403, `a kick naming another user's feed is refused (${forbidden.status})`)
const jobsForForeign = await db.collection('payload-jobs').countDocuments({
  taskSlug: 'scopeRefresh',
  'input.feed': addBOnly.feedId,
})
assert(jobsForForeign === 0, 'the refused kick enqueued NOTHING — a 403 that still queued would fetch it anyway')

// ---- AC 14: the trigger claims only its own job ----
// A pending pollFeeds job on the `default` queue. A bare `payload.jobs.run()`
// would execute this inside the kick's request; `runByID` must leave it alone.
//
// UNCLAIMED IS EXPRESSED AS THE ABSENCE OF A LEASE, not as `processing: false`.
// Payload dropped the `processing` boolean in 4.0.0-canary.27 for
// `processingUntil` + `processingToken`, and nothing writes the old field any
// more. Seeding it and then asserting `!row.processing` reads the seeded literal
// straight back, so the assertion is true no matter what the runner did — it
// would pass while a bare `payload.jobs.run()` executed both of these rows
// inside a user request, which is the exact violation AC 14 exists to catch.
//
// An earlier run's pending poll jobs are already gone by this point, emptied by
// the cross-run sweep at the top of the file, so what follows is the fixture and
// nothing else.
const seeded = await db.collection('payload-jobs').insertOne({
  taskSlug: 'pollFeeds',
  queue: 'default',
  input: {},
  processingUntil: null,
  processingToken: null,
  completedAt: null,
  hasError: false,
  totalTried: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
})

// A second user's pending scopeRefresh, which must also survive untouched —
// `limit: 10` on a shared queue would have run it in A's request.
const seededOther = await db.collection('payload-jobs').insertOne({
  taskSlug: 'scopeRefresh',
  queue: 'default',
  input: { userId: 'someone-else' },
  processingUntil: null,
  processingToken: null,
  completedAt: null,
  hasError: false,
  totalTried: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
})

await db.collection('feedFetchClaims').deleteMany({})

// ---- AC 13: the kick returns before the work ----
const t0 = Date.now()
const res1 = await kick(cookieA)
const elapsed = Date.now() - t0
const json1 = await res1.json()
assert(res1.status === 200 && json1.ok, `an authorized kick is accepted (${res1.status})`)
assert(elapsed < 200, `the kick returns in under 200ms (${elapsed}ms) — the fetch is NOT on the request path`)
assert(Boolean(json1.jobId), 'the response carries the job id')

const row = await db.collection('payload-jobs').findOne({ _id: new ObjectId(json1.jobId) })
assert(Boolean(row), 'the payload-jobs row exists on return, so the work is genuinely queued')

// The outcome row is written `pending` at enqueue, which is what lets the probe
// report an outstanding kick before the job has run at all.
const outcomeAtEnqueue = await db.collection('refresh-outcomes').findOne({ jobId: json1.jobId })
assert(Boolean(outcomeAtEnqueue), 'an outcome row exists at enqueue')
// `pending` is TRANSIENT — this is the only point in the run where it is
// observable, which is why it is asserted here rather than swept for at the end.
const sawPending = outcomeAtEnqueue?.status === 'pending'
assert(sawPending, `the row is written 'pending' at enqueue, so the probe can report an outstanding kick (${outcomeAtEnqueue?.status})`)

// Untouched means: never claimed (no lease token was ever stamped on it) and
// never finished. `processingToken` is the discriminator because the runner
// writes it the moment it selects a job, so a row that was executed cannot look
// like a row that was skipped.
const foreignPoll = await db.collection('payload-jobs').findOne({ _id: seeded.insertedId })
assert(
  foreignPoll && !foreignPoll.processingToken && foreignPoll.completedAt === null,
  `the seeded pollFeeds job is STILL PENDING and untouched — the trigger did not run the poll cycle in a user request (AC 14) (token=${foreignPoll?.processingToken ?? 'none'})`,
)
const foreignKick = await db.collection('payload-jobs').findOne({ _id: seededOther.insertedId })
assert(
  foreignKick && !foreignKick.processingToken && foreignKick.completedAt === null,
  `another user's pending scopeRefresh is STILL PENDING and untouched (token=${foreignKick?.processingToken ?? 'none'})`,
)

// ---- AC 19: the outcome reaches a terminal state ----
let terminal = null
for (let i = 0; i < 60 && !terminal; i++) {
  const o = await db.collection('refresh-outcomes').findOne({ jobId: json1.jobId })
  if (o && o.status !== 'pending') terminal = o.status
  else await sleep(500)
}
assert(terminal !== null, `the kick's outcome reaches a terminal state (${terminal ?? 'still pending after 30s'})`)
assert(
  ['ok', 'all-throttled', 'failed'].includes(terminal),
  `the terminal outcome is one of the three the spec names (${terminal})`,
)

// The caller's own job did complete — `deleteJobOnComplete` removes the row, so
// its ABSENCE is the success signal, exactly as it is for the other tasks.
const ownJob = await db.collection('payload-jobs').findOne({ _id: new ObjectId(json1.jobId) })
assert(ownJob === null, "the caller's own job ran to completion (its row is deleted on success)")

// ---- AC 17: the atomic per-feed claim ----
// A and B subscribe to the SAME feed. B's kick inside the window must perform
// zero outbound fetches for it — the per-(user, feed) throttle cannot cover
// this, because it keys on the user and both would pass.
const feedBefore = await db.collection('feeds').findOne({ _id: new ObjectId(addA.feedId) })
const resB = await kick(cookieB, { feed: addA.feedId })
const jsonB = await resB.json()
assert(resB.status === 200 && jsonB.ok, `B's kick for the shared feed is accepted (${resB.status})`)

let bTerminal = null
for (let i = 0; i < 60 && !bTerminal; i++) {
  const o = await db.collection('refresh-outcomes').findOne({ jobId: jsonB.jobId })
  if (o && o.status !== 'pending') bTerminal = o.status
  else await sleep(500)
}
assert(bTerminal === 'all-throttled', `a second user's kick inside the window reports all-throttled (${bTerminal})`)

const feedAfterB = await db.collection('feeds').findOne({ _id: new ObjectId(addA.feedId) })
const sameTime = (a, b) => (a ?? null)?.getTime?.() === (b ?? null)?.getTime?.() || (!a && !b)

// ⚠ NON-VACUITY PRECONDITION, and it is the reason the three assertions below
// mean anything at all. `sameTime` returns TRUE when both sides are absent
// (`!a && !b`), and `(x ?? 0) === (y ?? 0)` is `0 === 0` on two missing fields.
// So a feed carrying none of these fields satisfies every "did not move"
// assertion here as a CONSTANT TRUE — the gate would go green against a build
// that stopped writing them at all, which is a worse defect than the one under
// test. Found by reading, not by a mutant (phase 5 Step 3's vacuity pass).
//
// All three are present on a real feed today. This asserts that rather than
// assuming it, so the day one stops being written this fails here by name
// instead of quietly hollowing out the two assertions underneath.
assert(
  feedBefore.lastManualRefreshAt != null && feedBefore.nextDueAt != null && feedBefore.consecutiveFailures != null,
  `precondition: the feed carries lastManualRefreshAt, nextDueAt and consecutiveFailures before B's kick, so "did not move" is a real comparison (got ${JSON.stringify({
    lastManualRefreshAt: feedBefore.lastManualRefreshAt ?? null,
    nextDueAt: feedBefore.nextDueAt ?? null,
    consecutiveFailures: feedBefore.consecutiveFailures ?? null,
  })})`,
)

assert(
  sameTime(feedAfterB.lastManualRefreshAt, feedBefore.lastManualRefreshAt),
  "B's throttled kick performed ZERO outbound fetches — lastManualRefreshAt did not move",
)

// A denied claim must leave the scheduled poller's bookkeeping alone, or a feed
// that kept losing the race would back off toward the daily cap and eventually
// stop being polled.
assert(
  sameTime(feedAfterB.nextDueAt, feedBefore.nextDueAt) &&
    (feedAfterB.consecutiveFailures ?? 0) === (feedBefore.consecutiveFailures ?? 0),
  'a throttled kick left nextDueAt and consecutiveFailures untouched',
)

// ---- Concurrent kicks: fired together, not sequentially ----
await db.collection('feedFetchClaims').deleteMany({})
const beforeConcurrent = await db.collection('feeds').findOne({ _id: new ObjectId(addA.feedId) })
const [c1, c2] = await Promise.all([kick(cookieA, { feed: addA.feedId }), kick(cookieB, { feed: addA.feedId })])
const [c1json, c2json] = await Promise.all([c1.json(), c2.json()])

let settled = 0
for (let i = 0; i < 60 && settled < 2; i++) {
  const rows = await db
    .collection('refresh-outcomes')
    .find({ jobId: { $in: [c1json.jobId, c2json.jobId] }, status: { $ne: 'pending' } })
    .toArray()
  settled = rows.length
  if (settled < 2) await sleep(500)
}
const outcomes = await db
  .collection('refresh-outcomes')
  .find({ jobId: { $in: [c1json.jobId, c2json.jobId] } })
  .toArray()
const throttledCount = outcomes.filter((o) => o.status === 'all-throttled').length
assert(
  throttledCount === 1,
  `exactly one of two CONCURRENT kicks for the same feed was throttled, so the feed was fetched once (${throttledCount} throttled of ${outcomes.length})`,
)
const afterConcurrent = await db.collection('feeds').findOne({ _id: new ObjectId(addA.feedId) })
assert(
  !sameTime(afterConcurrent.lastManualRefreshAt, beforeConcurrent.lastManualRefreshAt),
  'the winning concurrent kick did fetch (so the assertion above is not vacuous)',
)

// ---- AC 19: a lost kick is PICKED BACK UP and completes, not swept away ----
//
// A job whose runner died is claimed but never released, and the next ordinary
// run has to finish the user's request — where the age-based sweep this replaced
// would only have deleted the row and left the tap looking like it never
// finished.
//
// The mechanism under this changed, and the seed had to change with it. Until
// Payload `4.0.0-canary.27` this repo reclaimed such jobs itself, by resetting a
// `processing: true` flag once the row's `updatedAt` fell past a five-minute
// bound. That flag no longer exists: the runner now stamps `processingUntil` +
// `processingToken` and treats an EXPIRED lease as selectable.
//
// This seed was left pointing at the old field for exactly one run of this gate,
// and it still passed — because a row with no `processingUntil` reads as an
// expired lease, so the job ran anyway and the assertion below was satisfied
// through its other branch. It proved nothing about the mechanism it names. The
// seed now writes the state a container death ACTUALLY leaves behind under the
// lease: a token, and a `processingUntil` in the past.
//
// Seeded rather than killed for real, because a genuinely killed runner is a
// container operation.
//
// `processingUntil` is an ABSOLUTE DEADLINE, not an age, so this seed does not
// depend on PROCESSING_LEASE_MS at all. The runner selects on
// `processingUntil: { less_than_equal: now }` (or the field not existing), so
// ANY past timestamp is an expired lease and six minutes is simply comfortably
// past. Changing the configured lease duration does not invalidate this seed.
// Said explicitly because the reasoning it replaced did depend on the constant:
// the deleted workaround compared `updatedAt` against a five-minute
// STALE_AFTER_MS, where "one minute past the bound" was the whole point.
await db.collection('feedFetchClaims').deleteMany({})
const wedgedUser = String((await db.collection('users').findOne({ email: `gate-kick-a-${stamp}@riverbed.test` }))._id)
const sixMinutesAgo = new Date(Date.now() - 6 * 60_000)
const deadToken = `gate-dead-runner-${stamp}`
const wedged = await db.collection('payload-jobs').insertOne({
  taskSlug: 'scopeRefresh',
  queue: 'default',
  input: { userId: wedgedUser, feed: null, folder: null },
  // The state a container death leaves behind: claimed under a lease that has
  // since expired, and never released.
  processingToken: deadToken,
  processingUntil: sixMinutesAgo,
  completedAt: null,
  hasError: false,
  totalTried: 1,
  createdAt: sixMinutesAgo,
  updatedAt: sixMinutesAgo,
})
await db.collection('refresh-outcomes').updateOne(
  { user: new ObjectId(wedgedUser) },
  { $set: { status: 'pending', jobId: String(wedged.insertedId) } },
)

// An ordinary cron hit is what exercises this — no special endpoint.
//
// THIS CALL CAN BLOCK FOR FIVE MINUTES, and that is tolerated rather than
// avoided. `/run` executes the whole queue synchronously, including a
// `pollFeeds` cycle, and that cycle walks every due feed serially with per-host
// politeness spacing. `await fetch` resolves when response HEADERS arrive, and
// `/run` sends them only after the queue has finished, so against a developer
// database carrying a few hundred due fixture feeds this line sits here until
// undici's 300-second headers timeout fires and throws. It used to abort the
// whole gate at that point, before any assertion below had run.
//
// ONLY THE TIMEOUT IS SWALLOWED. Catching everything would also hide a 403 from
// a broken `jobs.access.run` or a 500 from the wrapper, and either would then
// surface 30 seconds later as "still holding the dead runner lease", pointing
// the operator at the lease instead of at authorization. A response that does
// arrive still has to be a 200.
const runRes = await fetch(`${BASE}/api/payload-jobs/run`, { headers: { Cookie: cookieA } }).catch((err) => {
  if (err?.cause?.code === 'UND_ERR_HEADERS_TIMEOUT' || err?.code === 'UND_ERR_HEADERS_TIMEOUT') return null
  throw err
})
assert(
  runRes === null || runRes.status === 200,
  `the cron /run endpoint answers 200 when it answers at all (${runRes?.status})`,
)

// Resolved means one of two things, and BOTH are keyed on the lease rather than
// on the row merely changing. `deleteJobOnComplete` defaults to true, so a job
// that finishes leaves no row at all; a job still in flight must at least have
// been re-claimed, which shows as a processingToken that is no longer the dead
// runner's. Checking only "the row changed" would pass on any unrelated write.
let wedgedResolved = null
for (let i = 0; i < 60 && wedgedResolved === null; i++) {
  const row = await db.collection('payload-jobs').findOne({ _id: wedged.insertedId })
  if (row === null) wedgedResolved = 'completed'
  else if (row.processingToken && row.processingToken !== deadToken) wedgedResolved = 're-claimed'
  else await sleep(500)
}
assert(
  wedgedResolved !== null,
  `a job left under an expired lease is picked back up rather than stranded (${wedgedResolved ?? 'still holding the dead runner lease after 30s'})`,
)

// And the user's stuck outcome row reaches a terminal state, which is the whole
// UX point: the refresh completes rather than leaving the client waiting on an
// outcome that never matches. Since Phase E only failure renders, a lost outcome
// shows as silence rather than a stuck label.
let wedgedOutcome = null
for (let i = 0; i < 60 && !wedgedOutcome; i++) {
  const o = await db.collection('refresh-outcomes').findOne({ user: new ObjectId(wedgedUser) })
  if (o && o.status !== 'pending') wedgedOutcome = o.status
  else await sleep(500)
}
assert(
  wedgedOutcome !== null,
  `the re-claimed job's outcome row reaches a terminal state rather than sitting at pending (${wedgedOutcome ?? 'still pending'})`,
)

// ---- AC 19: the four outcomes, and where each one is proven ----
//
// Stated explicitly because they are NOT all observable in one place, and a
// sweep at the end would silently miss the transient one:
//
//   pending       — asserted at enqueue above; it is gone by the time the job
//                   settles, so a final sweep would report it missing and a
//                   naive fix would have been to drop the assertion.
//   ok            — the first kick, asserted above.
//   all-throttled — the second user's kick inside the window, asserted above.
//   failed        — gate-mark-all, whose fixture feed is seeded at a `.invalid`
//                   domain and therefore cannot resolve DNS. Deliberately NOT
//                   duplicated here: manufacturing a failure would mean seeding
//                   another unreachable feed, and that gate already drives the
//                   whole path through to the rendered string.
// This used to sweep `refresh-outcomes` with NO scope at all, and it was broken
// twice over.
//
// First: `refresh-outcomes` is never cleared in the preamble — the gate clears
// rateLimit, authOtpCounters, manualRefreshLimits and feedFetchClaims, and
// deliberately not this — so an unscoped sweep is satisfied by residue from ANY
// earlier run. The message claims "in this run"; the query could not tell that
// from "at some point in this database".
//
// That mattered because this is the ONLY place the gate checks a kick ever
// reached 'ok'. The "one of the three the spec names" assertion accepts
// ok|all-throttled|failed, and the "caller's own job ran to completion"
// assertion holds for a row deleted on failure too — so "always write
// status: failed" was a one-line mutant the ENTIRE gate survived, green off
// leftover rows.
// SCOPING IT WAS NOT ENOUGH — it made this FAIL, which is how the second half
// surfaced. The AC 19 wedged-row fixture (the `refresh-outcomes` updateOne that
// sets the seeded job's row back to 'pending') matches on `{ user: wedgedUser }`
// with no jobId filter, and `wedgedUser` IS user A, the same user whose kick
// produced the 'ok'. So that fixture overwrites A's outcome row, resetting it to
// 'pending' and reassigning its jobId. By the time this line runs, the run has
// destroyed the evidence it is trying to read. Only residue ever made it green.
//
// `terminal` and `bTerminal` were already read and asserted live, above, before
// anything mutated them. Asserting over those values is both correct and immune
// to a later fixture reaching back over this state.
//
// REFERENCES HERE ARE BY ASSERTION TEXT, NOT BY LINE NUMBER, and that is the
// point rather than a style choice. This block previously carried five `:NNN`
// anchors. Editing the AC 14 and AC 19 sections shifted the file by 14 lines and
// every one of them silently came to point at unrelated code, while still
// resolving to a real line, so nothing mechanical could catch it.
const terminalsSeen = new Set([terminal, bTerminal].filter((s) => s && s !== 'pending'))
assert(
  sawPending && terminalsSeen.has('ok') && terminalsSeen.has('all-throttled'),
  `pending (at enqueue), ok and all-throttled all occurred IN THIS RUN (observed live: ${[...terminalsSeen].join(', ') || 'none'})`,
)

await mongo.close()
await fixture.close()
await cleanupRun()
if (failures > 0) {
  console.error(`gate-kick-refresh: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-kick-refresh: all assertions passed')
