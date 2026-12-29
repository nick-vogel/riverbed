// Deletes a folder while feeds in it are being unsubscribed, 12 times, on this lane's server.
// Exit 1 when any of those deletes is refused.
import { MongoClient, ObjectId } from 'mongodb'
import { mongoUrl, requireLane } from '../../../../scripts/lib/lane.mjs'

const { base } = await requireLane({ server: true })
const stamp = Date.now()
const api = async (method, path, token, body) => {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
    body: body && JSON.stringify(body),
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}
const login = async (email, password) => (await api('POST', '/users/login', null, { email, password })).json?.token
const admin = await login('matrix-admin@riverbed.test', 'matrix-admin-pw-1')
const email = `folder-race-${stamp}@riverbed.test`
const userId = (await api('POST', '/users', admin, { email, password: 'folder-race-pw-1', role: 'reader' })).json.doc.id
const token = await login(email, 'folder-race-pw-1')
const user = new ObjectId(userId)
const client = await new MongoClient(mongoUrl()).connect()
const db = client.db()
const feedIds = []
const now = new Date()
const seed = async (folder) => {
  const feeds = Array.from({ length: 60 }, () => {
    const _id = new ObjectId()
    return { _id, url: `https://race-${_id}.invalid/f`, canonicalUrl: `race-${_id}.invalid/f`, title: 'Race', createdAt: now, updatedAt: now }
  })
  await db.collection('feeds').insertMany(feeds)
  feedIds.push(...feeds.map((f) => f._id))
  const subs = feeds.map((f) => ({ _id: new ObjectId(), user, feed: f._id, folder: new ObjectId(folder), createdAt: now, updatedAt: now }))
  await db.collection('subscriptions').insertMany(subs)
  return subs.map((s) => String(s._id))
}
let refused = 0
let retried = 0
try {
  for (let i = 0; i < 12; i++) {
    const folder = (await api('POST', '/folders', token, { name: `Race ${i}` })).json.doc.id
    const subs = await seed(folder)
    const [answer] = await Promise.all([
      api('DELETE', `/folders/${folder}`, token),
      ...subs.slice(-6).map((id) => api('DELETE', `/subscriptions/${id}`, token)),
    ])
    if (answer.status === 200) continue
    refused += 1
    if ((await api('DELETE', `/folders/${folder}`, token)).status === 200) retried += 1
  }
} finally {
  for (const name of ['subscriptions', 'folders']) await db.collection(name).deleteMany({ user })
  await db.collection('feeds').deleteMany({ _id: { $in: feedIds } })
  await db.collection('users').deleteOne({ _id: user })
  await client.close()
}
console.log(`refused ${refused} of 12, and a second delete worked for ${retried} of them`)
process.exit(refused ? 1 : 0)
