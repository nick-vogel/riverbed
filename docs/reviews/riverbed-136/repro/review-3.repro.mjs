// Adversarial repro for riverbed#136 (pre-PR review 3, Finding 1).
// Executes the profiler block of scripts/gate-recently-read.mjs against a
// throwaway database on the local MongoDB instance (127.0.0.1:27019).
//
// Run from repo root:
//   node docs/reviews/riverbed-136/repro/review-3.repro.mjs
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { MongoClient, ObjectId } from 'mongodb'

const gatePath = resolve('scripts/gate-recently-read.mjs')
const source = readFileSync(gatePath, 'utf8')
const startMarker = '// The query the server really sends'
const endMarker = 'const inBatch ='
const startIdx = source.indexOf(startMarker)
const endIdx = source.indexOf(endMarker)
if (startIdx < 0 || endIdx < 0 || endIdx <= startIdx) {
  console.error('Could not locate profiler block in scripts/gate-recently-read.mjs')
  process.exit(2)
}
const block = source.slice(startIdx, endIdx)

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
const runBlock = new AsyncFunction(
  'MongoClient',
  'ObjectId',
  'MONGO',
  'BASE',
  'userId',
  'ctx',
  `${block}\nreturn { stateReads, rr2 }`,
)

const dbName = `riverbed_repro_136_${process.pid}`
const MONGO = `mongodb://127.0.0.1:27019/${dbName}`
const admin = await new MongoClient(MONGO).connect()
const db = admin.db()

let failures = 0
const check = (cond, msg) => {
  if (cond) console.log(`PASS: ${msg}`)
  else {
    failures += 1
    console.error(`FAIL: ${msg}`)
  }
}

try {
  const userId = new ObjectId().toHexString()
  const col = db.collection('item-states')
  await col.createIndex({ user: 1, readAt: 1, item: 1 })
  await col.insertOne({ user: new ObjectId(userId), item: new ObjectId(), readAt: new Date() })

  const runRecentReadQuery = () =>
    col
      .find({ user: new ObjectId(userId), readAt: { $ne: null } }, { projection: { item: 1, readAt: 1, _id: 0 } })
      .sort({ readAt: -1, item: -1 })
      .limit(100)
      .toArray()

  const okCtx = {
    request: {
      get: async () => {
        await runRecentReadQuery()
        return { json: async () => ({ ok: true, items: [] }) }
      },
    },
  }

  // Case 1: a previous run crashed/threw between `profile: 2` and `drop()`,
  // leaving a matching query entry in `system.profile` while `profileLevel` is 0.
  await db.command({ profile: 2 })
  await runRecentReadQuery()
  await db.command({ profile: 0 })

  const r1 = await runBlock(MongoClient, ObjectId, MONGO, 'http://localhost', userId, okCtx)
  check(
    r1.stateReads.length === 1,
    `leftover system.profile from prior aborted run still yields stateReads.length === 1 (got ${r1.stateReads.length})`,
  )

  // Case 2: database already has profiling enabled (profileLevel === 2), and an
  // earlier GET /app-reader/recently-read (such as line 159 of the gate itself)
  // already ran before the profiler block.
  await db.command({ profile: 0 })
  await db.collection('system.profile').drop().catch(() => {})
  await db.command({ profile: 2 })
  await runRecentReadQuery()
  // Ensure timestamp separation across the boundary.
  await new Promise((r) => setTimeout(r, 20))

  const r2 = await runBlock(MongoClient, ObjectId, MONGO, 'http://localhost', userId, okCtx)
  check(
    r2.stateReads.length === 1,
    `pre-existing profileLevel=2 with earlier line-159 read yields stateReads.length === 1 (got ${r2.stateReads.length})`,
  )
  await db.command({ profile: 0 })
  await db.collection('system.profile').drop().catch(() => {})

  // Case 3: GET /app-reader/recently-read throws (e.g. non-JSON 502) after
  // running the query; system.profile must still be dropped (when profileLevel
  // was 0) and the MongoClient closed.
  let closed = false
  class TrackedMongoClient extends MongoClient {
    async close(...args) {
      closed = true
      return super.close(...args)
    }
  }
  const failingCtx = {
    request: {
      get: async () => {
        await runRecentReadQuery()
        return {
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON')
          },
        }
      },
    },
  }
  let threw = false
  try {
    await runBlock(TrackedMongoClient, ObjectId, MONGO, 'http://localhost', userId, failingCtx)
  } catch {
    threw = true
  }
  const colNames = (await db.listCollections({ name: 'system.profile' }).toArray()).map((c) => c.name)
  check(
    threw && !colNames.includes('system.profile'),
    `when rr2 throws at profileLevel=0, system.profile is still dropped (present: ${colNames.includes('system.profile')})`,
  )
  check(threw && closed, `when rr2 throws, MongoClient is still closed (closed: ${closed})`)
} finally {
  await db.dropDatabase()
  await admin.close()
}

if (failures > 0) {
  console.error(`review-3 repro: ${failures} failure(s)`)
  process.exit(1)
}
console.log('review-3 repro: all checks passed')
