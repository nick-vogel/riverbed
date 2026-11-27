// Reader v2 folders migration (Phase 2, Step 1).
//
// `Subscriptions.folder` moves from free text to a relationship on `folders`.
// This backfills the relationship for every existing subscription: for each
// distinct, TRIMMED, non-empty (user, folder-text) pair it finds-or-creates a
// Folder doc (unique on (user, name)) and repoints the subscription to it. A
// subscription whose folder text is empty or whitespace-only is cleared to
// null (ungrouped) — a ""-named or whitespace-named Folder is never created.
// Case is NOT folded (" Tech" and "Tech" collapse via trim; "Tech" and "tech"
// do not) — a same-user case collision is implausible from a real Feedly
// export and, if it ever happens, is a Manage-Feeds merge, not a migration
// concern.
//
// Runs via the raw MongoDB driver (matching migrate-read-model.mjs), so it
// reads pre-migration string values regardless of the collection config's
// current (relationship) type — Mongo is schemaless and the raw driver
// bypasses Payload's typed layer entirely.
//
// Idempotent by construction: only subscriptions whose `folder` is still a
// STRING are candidates. After a run every touched subscription holds either
// `null` or an ObjectId, so a second run finds zero candidates and reports
// 0 updated.
import { MongoClient } from 'mongodb'
import { mongoUrl } from './lib/lane.mjs'

const MONGO = mongoUrl()

const client = new MongoClient(MONGO)
await client.connect()
const db = client.db()
const subs = db.collection('subscriptions')
const folders = db.collection('folders')

const candidates = await subs.find({ folder: { $type: 'string' } }).toArray()

let ungrouped = 0
let assigned = 0
let foldersCreated = 0
const folderIdByKey = new Map() // `${userId}::${trimmedName}` -> ObjectId

for (const sub of candidates) {
  const trimmed = typeof sub.folder === 'string' ? sub.folder.trim() : ''
  if (!trimmed) {
    await subs.updateOne({ _id: sub._id }, { $set: { folder: null } })
    ungrouped += 1
    continue
  }
  const key = `${String(sub.user)}::${trimmed}`
  let folderId = folderIdByKey.get(key)
  if (!folderId) {
    const existing = await folders.findOne({ user: sub.user, name: trimmed })
    if (existing) {
      folderId = existing._id
    } else {
      const now = new Date()
      const inserted = await folders.insertOne({ user: sub.user, name: trimmed, createdAt: now, updatedAt: now })
      folderId = inserted.insertedId
      foldersCreated += 1
    }
    folderIdByKey.set(key, folderId)
  }
  await subs.updateOne({ _id: sub._id }, { $set: { folder: folderId } })
  assigned += 1
}

console.log(`migrate-folders: ${candidates.length} subscription(s) with a text folder found.`)
console.log(`migrate-folders: ${assigned} repointed to a Folder relationship, ${ungrouped} cleared to ungrouped (empty/whitespace text).`)
console.log(`migrate-folders: ${foldersCreated} new Folder doc(s) created; ${folderIdByKey.size} distinct (user, folder) pair(s) resolved.`)

await client.close()
