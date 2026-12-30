// Puts this worktree's own database in one of the states from pre-pr-review-1.md.
//   node docs/reviews/riverbed-73/repro/lane-state.mjs profiler-on | profiler-off | forget-plans | rows <n> | clean
import { MongoClient, ObjectId } from 'mongodb'
import { mongoUrl } from '../../../../scripts/lib/lane.mjs'

const [state, count] = process.argv.slice(2)
const mongo = new MongoClient(mongoUrl())
await mongo.connect()
const db = mongo.db()

const states = {
  'profiler-on': () => db.command({ profile: 2 }),
  'profiler-off': () => db.command({ profile: 0 }),
  'forget-plans': () => db.command({ planCacheClear: 'items' }),
  // Items of 40 feeds that the gate's reader does not follow, newer than its cursor.
  rows: async () => {
    const feeds = Array.from({ length: 40 }, () => new ObjectId())
    const run = Date.now()
    await db.collection('items').insertMany(
      Array.from({ length: Number(count) }, (_, i) => {
        const at = new Date(run - 86_400_000 + i * 100)
        const guidHash = `review73-${run}-${i}`
        return { feed: feeds[i % 40], guidHash, title: guidHash, url: `https://review73.test/${i}`, publishedAt: at, createdAt: at, updatedAt: at, extractionStatus: 'none' }
      }),
    )
  },
  clean: () => db.collection('items').deleteMany({ guidHash: /^review73-/ }),
}
if (!states[state]) throw new Error(`unknown state: ${state}`)
await states[state]()
console.log(`${db.databaseName}: ${state} ${count ?? ''}`)
await mongo.close()
