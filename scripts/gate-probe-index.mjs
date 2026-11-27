// Phase 2 Step 5 gate: the probe's query actually USES its index (spec AC 29).
//
// `check-indexes.mjs` asserts the index EXISTS. That is the weaker half: an
// index Mongo declines to use is pure write cost on the hottest write path in
// the app, which is the argument PR #19 used to delete `feed_1`.
//
// THE QUERY IS CAPTURED, NOT RE-DERIVED. Mongo's profiler records what the app
// actually sent, so this cannot drift from `newItemsProbe.ts` the way a filter
// hand-copied into a gate would — and a hand-copied filter is the "verify the
// surface next to the behaviour" shape this repo keeps re-finding.
//
// WHAT THIS GATE LEARNED, AND WHY IT IS NOT SHAPED THE WAY THE PLAN GUESSED.
// The plan expected `explain()` on the probe query to show `IXSCAN {feed,
// createdAt}` with the floor as a residual. Measured, the truth is in three
// parts, and the plan said a surprising result is the finding rather than a
// nuisance:
//
//   1. For an UNFLOORED reader the planner does choose `{feed, createdAt}`, and
//      the win is large: for a reader with 605 items and nothing new, that plan
//      examines 0 keys and 0 documents via SORT_MERGE, while `{feed, guidHash}`
//      and `{feed, publishedAt}` each examine 608 keys / 605 docs AND add a
//      blocking SORT. That is the index's whole justification — the steady-state
//      probe runs every two minutes in every open tab and almost always finds
//      nothing, so "read your entire history and sort it" is the cost being
//      removed.
//   2. For a FLOORED reader the query is an `$or` of per-feed `publishedAt`
//      ranges, which Mongo subplans per branch onto whichever feed-prefixed
//      index fits. It does not use `{feed, createdAt}` and does not need to; it
//      is bounded either way.
//   3. A run against a floored reader who DID have something new picked
//      `IXSCAN {createdAt: 1}` — the single-field index Payload's `timestamps`
//      creates — and looked cheap (1 key) because the newest item in the whole
//      collection happened to match. That plan is only fast in that case, so it
//      is not something to assert either for or against.
//
// So this gate asserts the property that actually protects the endpoint —
// **the probe does not read the reader's history** — rather than an index name
// the planner is free to choose differently. Dropping `{feed, createdAt}` fails
// it; a future planner picking an equally-bounded plan does not.
import { MongoClient, ObjectId } from 'mongodb'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// Big enough that reading it is unmistakably different from not reading it, and
// small enough to seed in one insertMany.
const HISTORY = 400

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

let adminToken = await login(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await login(ADMIN))
}
if (!adminToken) {
  console.error('gate-probe-index: cannot bootstrap admin')
  await mongo.close()
  process.exit(1)
}

// Plan helpers
const walk = (node, pick, acc = []) => {
  if (!node || typeof node !== 'object') return acc
  const v = pick(node)
  if (v !== undefined && v !== null) acc.push(v)
  for (const k of ['inputStage', 'inputStages', 'shards', 'queryPlan']) {
    const child = node[k]
    if (Array.isArray(child)) child.forEach((n) => walk(n, pick, acc))
    else if (child) walk(child, pick, acc)
  }
  return acc
}
const indexesUsed = (plan) => [...new Set(walk(plan, (n) => (n.keyPattern ? JSON.stringify(n.keyPattern) : null)))]
const stagesUsed = (plan) => walk(plan, (n) => n.stage ?? null)

const explainFilter = async (filter, sort, limit) => {
  const e = await db
    .collection('items')
    .find(filter)
    .sort(sort ?? { createdAt: -1 })
    .limit(limit ?? 1)
    .explain('executionStats')
  return {
    indexes: indexesUsed(e.queryPlanner.winningPlan),
    stages: stagesUsed(e.queryPlanner.winningPlan),
    keys: e.executionStats.totalKeysExamined,
    docs: e.executionStats.totalDocsExamined,
    ms: e.executionStats.executionTimeMillis,
    returned: e.executionStats.nReturned,
  }
}

// Capture the probe's real query off the profiler, for a given user token.
const ns = `${db.databaseName}.items`
const captureProbeQuery = async (token, cursor) => {
  await db.command({ profile: 0 })
  await db.command({ profile: 2 })
  const t0 = new Date()
  await sleep(50)
  const res = await fetch(`${BASE}/app-reader/probe?cursor=${encodeURIComponent(cursor)}`, {
    headers: { Authorization: `JWT ${token}` },
  })
  const json = await res.json().catch(() => null)
  await sleep(400)
  const profiled = await db
    .collection('system.profile')
    .find({ ns, ts: { $gte: t0 }, op: 'query' })
    .sort({ ts: 1 })
    .toArray()
  await db.command({ profile: 0 })
  const ops = profiled.filter((p) => JSON.stringify(p.command?.filter ?? {}).includes('createdAt'))
  return { status: res.status, json, op: ops[ops.length - 1] ?? null }
}

// Fixtures: two readers with real history, one unfloored and one floored.
const stamp = Date.now()
const mkUser = async (label) => {
  const creds = { email: `idx-${label}-${stamp}@riverbed.test`, password: `idx-${label}-pw-1` }
  await api('POST', '/users', { token: adminToken, body: { ...creds, name: `Index ${label}` } })
  const token = await login(creds)
  const me = await api('GET', '/users/me', { token })
  return { token, id: me.json?.user?.id ? String(me.json.user.id) : null }
}
const mkFeed = async (label) => {
  const url = `https://idx.test/${stamp}-${label}.xml`
  const r = await api('POST', '/feeds', { token: adminToken, body: { title: `idx-${label}-${stamp}`, url, canonicalUrl: url } })
  return r.json?.doc?.id ? String(r.json.doc.id) : null
}

const plain = await mkUser('plain')
const flooredUser = await mkUser('floored')
const feedA = await mkFeed('a')
const feedB = await mkFeed('b')
assert(Boolean(plain.token && plain.id), 'fixture: the unfloored reader exists and can authenticate')
assert(Boolean(flooredUser.token && flooredUser.id), 'fixture: the floored reader exists and can authenticate')
assert(Boolean(feedA && feedB), 'fixture: both fixture feeds created')
if (!plain.token || !flooredUser.token || !feedA || !feedB) {
  console.error('gate-probe-index: fixtures failed, every plan below would be meaningless')
  await mongo.close()
  process.exit(1)
}

const FLOOR = '2026-06-01T00:00:00.000Z'
const subPlain = await api('POST', '/subscriptions', { token: adminToken, body: { user: plain.id, feed: feedA } })
const subPlainB = await api('POST', '/subscriptions', { token: adminToken, body: { user: plain.id, feed: feedB } })
const subFloored = await api('POST', '/subscriptions', {
  token: adminToken,
  body: { user: flooredUser.id, feed: feedA, seededFrom: FLOOR },
})
const subFlooredB = await api('POST', '/subscriptions', {
  token: adminToken,
  body: { user: flooredUser.id, feed: feedB, seededFrom: FLOOR },
})
assert(
  [subPlain, subPlainB].every((s) => s.status < 400 && !s.json?.doc?.seededFrom),
  'fixture: the unfloored reader is subscribed to both feeds with NO floor',
)
assert(
  [subFloored, subFlooredB].every((s) => s.status < 400 && s.json?.doc?.seededFrom === FLOOR),
  'fixture: the floored reader is subscribed to both feeds WITH a seededFrom floor',
)

// Real history, written straight to Mongo — this is bulk fixture data, not a
// behaviour under test, and 400 REST creates would dominate the runtime.
const base = Date.now() - 30 * 86_400_000
await db.collection('items').insertMany(
  Array.from({ length: HISTORY }, (_, i) => ({
    feed: new ObjectId(i % 2 === 0 ? feedA : feedB),
    guidHash: `idx-hist-${stamp}-${i}`,
    title: `Index history ${i}`,
    url: `https://idx.test/${stamp}/${i}`,
    publishedAt: new Date(base + i * 60_000),
    createdAt: new Date(base + i * 60_000),
    updatedAt: new Date(base + i * 60_000),
    extractionStatus: 'none',
  })),
)
const seeded = await db.collection('items').countDocuments({ guidHash: { $regex: `^idx-hist-${stamp}-` } })
assert(seeded === HISTORY, `fixture: ${seeded} history items seeded (expected ${HISTORY})`)

// The cursor for the steady state: NOTHING is newer than this. That is the
// state a probe is in almost every time it runs.
const newest = await db
  .collection('items')
  .find({ guidHash: { $regex: `^idx-hist-${stamp}-` } })
  .sort({ createdAt: -1 })
  .limit(1)
  .next()
const quietCursor = new Date(new Date(newest.createdAt).getTime() + 1000).toISOString()

// The real query, and the property that matters.
for (const [label, user] of [
  ['unfloored', plain],
  ['floored', flooredUser],
]) {
  const cap = await captureProbeQuery(user.token, quietCursor)
  assert(cap.status === 200 && cap.json?.ok === true, `${label}: the probe answered 200 (status ${cap.status})`)
  assert(cap.op !== null, `${label}: the probe's items query was captured off the profiler`)
  if (!cap.op) continue
  assert(cap.json?.hasNew === false, `${label}: the probe correctly reports nothing new at the quiet cursor`)

  const plan = await explainFilter(cap.op.command.filter, cap.op.command.sort, cap.op.command.limit)
  console.log(
    `\n${label}: planSummary ${cap.op.planSummary} | indexes ${plan.indexes.join('+') || 'none'} | ` +
      `keys ${plan.keys} | docs ${plan.docs} | ms ${plan.ms} | stages ${plan.stages.join(' < ')}`,
  )

  assert(!plan.stages.includes('COLLSCAN'), `${label}: the probe's plan contains no COLLSCAN`)

  // THE ASSERTION THIS GATE EXISTS FOR. A probe that reads the reader's history
  // to answer "anything new?" has given up the only thing that made it cheaper
  // than the summary read it replaced. Bounded well below HISTORY so it fails on
  // a partial regression, not only a total one.
  assert(
    plan.docs <= 10,
    `${label}: the probe does not read the reader's history at the quiet cursor ` +
      `(${plan.docs} docs examined of ${HISTORY} owned; budget 10)`,
  )
  assert(
    !plan.stages.includes('SORT'),
    `${label}: the probe answers without a blocking in-memory SORT (${plan.stages.join(' < ')})`,
  )

  if (label === 'unfloored') {
    // Deterministic for this shape, and it is the shape the index was added for.
    assert(
      plan.indexes.includes(JSON.stringify({ feed: 1, createdAt: 1 })),
      `unfloored: the plan scans {feed: 1, createdAt: 1} (saw ${plan.indexes.join('+') || 'none'})`,
    )
  } else {
    // Recorded, not asserted onto a particular index: the floored `$or` is
    // subplanned per branch and Mongo is free to pick any feed-prefixed index
    // for each. What is asserted is that it stays bounded, above.
    assert(
      plan.indexes.every((i) => i.startsWith('{"feed":1')),
      `floored: every branch keys on a feed-prefixed index (saw ${plan.indexes.join('+') || 'none'})`,
    )
  }
}

// The counterfactual, measured rather than argued: what the index is worth.
// Recorded as evidence, and asserted, because "the index earns its write cost"
// is the claim AC 29 is really about.
{
  const filter = {
    $and: [{ feed: { $in: [new ObjectId(feedA), new ObjectId(feedB)] } }, { createdAt: { $gt: new Date(quietCursor) } }],
  }
  const withIt = await explainFilter(filter)
  const without = await db
    .collection('items')
    .find(filter)
    .sort({ createdAt: -1 })
    .limit(1)
    .hint({ feed: 1, guidHash: 1 })
    .explain('executionStats')
  const withoutDocs = without.executionStats.totalDocsExamined
  console.log(`\ncounterfactual: {feed,createdAt} ${withIt.docs} docs | {feed,guidHash} ${withoutDocs} docs`)
  assert(
    withoutDocs > withIt.docs * 10 + 10,
    `the index is load-bearing, not decorative: without it the same question costs ${withoutDocs} docs against ${withIt.docs}`,
  )
}

// Clean up. An earlier version left its 400-item history behind on purpose,
// reasoning that a purge script existed for it. That was wrong in practice:
// residue from this and the other new gates took the dev database past 20,000
// items in a day, and the browser gates then failed in ways that looked like
// product defects. A gate that seeds bulk data cleans it up.
await db.collection('items').deleteMany({ guidHash: { $regex: `^idx-hist-${stamp}-` } })
await db.collection('subscriptions').deleteMany({ user: { $in: [plain.id, flooredUser.id].filter(Boolean).map((id) => new ObjectId(id)) } })
await db.collection('feeds').deleteMany({ _id: { $in: [feedA, feedB].filter(Boolean).map((f) => new ObjectId(f)) } })
await db.collection('users').deleteMany({ _id: { $in: [plain.id, flooredUser.id].filter(Boolean).map((id) => new ObjectId(id)) } })
await mongo.close()
console.log(`\n${failures} failure(s)`)
process.exit(failures > 0 ? 1 : 0)
