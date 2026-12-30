// What Mongo does for ONE probe, for a reader with 1,500 new items in one feed.
//   node docs/reviews/riverbed-73/repro/probe-cost.mjs
// Needs this lane's server. It makes its own reader, feed and items and removes them.
import { MongoClient, ObjectId } from 'mongodb'
import { baseUrl, mongoUrl } from '../../../../scripts/lib/lane.mjs'

const BASE = baseUrl()
const stamp = Date.now()
const mongo = new MongoClient(mongoUrl())
await mongo.connect()
const db = mongo.db()
const api = async (path, body, token) =>
  (
    await fetch(`${BASE}/api${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
      body: JSON.stringify(body),
    })
  ).json()
const admin = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
const reader = { email: `probe-cost-${stamp}@riverbed.test`, password: 'probe-cost-pw-1' }
const adminToken = (await api('/users/login', admin)).token
const userId = (await api('/users', { ...reader, name: 'Review 73' }, adminToken)).doc.id
const url = `https://review73.test/${stamp}.xml`
const feedId = (await api('/feeds', { title: `probe-cost-${stamp}-0`, url, canonicalUrl: url }, adminToken)).doc.id
await api('/subscriptions', { user: userId, feed: feedId }, adminToken)
const { token } = await api('/users/login', reader)
const start = Date.now() - 86_400_000
await db.collection('items').insertMany(
  Array.from({ length: 1500 }, (_, i) => {
    const at = new Date(start + i * 1000)
    const guidHash = `review73-${stamp}-${i}`
    return { feed: new ObjectId(feedId), guidHash, title: guidHash, url: `${url}/${i}`, publishedAt: at, createdAt: at, updatedAt: at, extractionStatus: 'none' }
  }),
)
try {
  for (const [label, cursor] of [
    ['cursor at the newest item', new Date(start + 1499 * 1000)],
    ['cursor before all 1,500 items', new Date(start - 1000)],
  ]) {
    const ask = () =>
      fetch(`${BASE}/app-reader/probe?cursor=${cursor.toISOString()}`, { headers: { Authorization: `JWT ${token}` } }).then((r) => r.json())
    await ask()
    await db.command({ profile: 0 })
    await db.collection('system.profile').drop()
    await db.command({ profile: 2 })
    const answer = await ask()
    await db.command({ profile: 0 })
    const ops = await db.collection('system.profile').find().toArray()
    console.log(`${label}: hasNew=${answer.hasNew}, ${ops.length} queries`)
    for (const op of ops) {
      const n = (op.docsExamined ?? 0) + (op.keysExamined ?? 0)
      console.log(`  ${op.op} ${op.ns.split('.').slice(1).join('.')} reads=${n} returned=${op.nreturned ?? 0} bytes=${op.responseLength ?? 0}`)
    }
  }
} finally {
  await db.command({ profile: 0 })
  await db.collection('system.profile').drop()
  await db.collection('items').deleteMany({ feed: new ObjectId(feedId) })
  await db.collection('subscriptions').deleteMany({ user: new ObjectId(userId) })
  await db.collection('feeds').deleteOne({ _id: new ObjectId(feedId) })
  await db.collection('users').deleteOne({ _id: new ObjectId(userId) })
  await mongo.close()
}
