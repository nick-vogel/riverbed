// Reader v2 read-model migration (Phase 1, Step 1).
//
// Read = done: the old triage `dismissedAt` folds into `readAt`. This backfills
// `readAt = dismissedAt` for every item-states doc that was dismissed but not
// otherwise read, so a previously-dismissed item lands in Recently Read once
// the `dismissedAt` field is dropped from the collection config.
//
// Idempotent by construction: only docs with `dismissedAt` set AND `readAt`
// empty are touched. A doc that already has `readAt` (including one with BOTH
// fields set — readAt is already the source of truth there) is left untouched,
// so a second run reports 0 updated. The stale `dismissedAt`/`pinned` values
// become inert once dropped from config (mongooseAdapter stops reading them);
// they are not deleted here, which keeps the migration a pure, reversible
// backfill of the field that survives.
import { MongoClient } from 'mongodb'
import { mongoUrl } from './lib/lane.mjs'

const MONGO = mongoUrl()

const client = new MongoClient(MONGO)
await client.connect()
const col = client.db().collection('item-states')

const candidates = await col
  .find({
    $and: [
      { dismissedAt: { $ne: null } },
      { $or: [{ readAt: null }, { readAt: { $exists: false } }] },
    ],
  })
  .toArray()

let updated = 0
for (const doc of candidates) {
  await col.updateOne({ _id: doc._id }, { $set: { readAt: doc.dismissedAt } })
  updated += 1
}

const totalDismissed = await col.countDocuments({ dismissedAt: { $ne: null } })
console.log(`migrate-read-model: ${candidates.length} candidate(s) (dismissedAt set, readAt empty); ${updated} updated.`)
console.log(`migrate-read-model: ${totalDismissed} doc(s) carry a (now-inert) dismissedAt overall.`)

// Reader v2 also changed extraction (headings that some sites' classes made
// Readability drop are now preserved). The open route serves cached
// `extractedHtml` verbatim whenever `extractionStatus === 'ok'`, so any article
// extracted BEFORE this change would keep serving heading-less HTML forever.
// Reset those items to unextracted so they lazily re-extract (with headings) on
// the next open. Idempotent: once reset to 'none' there is nothing left to clear.
const items = client.db().collection('items')
const reset = await items.updateMany(
  { extractionStatus: 'ok' },
  { $set: { extractionStatus: 'none' }, $unset: { extractedHtml: '', extractedAt: '' } },
)
console.log(`migrate-read-model: cleared cached extraction on ${reset.modifiedCount} item(s) (lazy re-extract on next open).`)

await client.close()
