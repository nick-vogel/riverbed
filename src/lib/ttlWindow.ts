import { type Collection, MongoClient } from 'mongodb'

import { resolveMongoUrl } from './mongoUrl'

// Raw Mongo TTL collections, one row per key, that expire on their own. They are
// not Payload collections, and not in memory, so they survive a restart.
//
// Two questions can be asked of one: "am I first in this window" (`claimOnce`)
// and "how many times in this window" (`countInWindow`). Each caller owns its
// collection, its key and its limit, and passes the collection as
// `appDb.collection('name')`, which is where the taxonomy scan reads the name.

/** The database Better Auth and the TTL collections share. One client, one pool. */
export const appDb = new MongoClient(resolveMongoUrl()).db()

const indexed = new Set<string>()

/** Built on first use. `scripts/check-indexes.mjs` asserts they are really there. */
export const ensureWindowIndexes = async (
  collection: Collection,
  keyField: string,
): Promise<void> => {
  if (indexed.has(collection.collectionName)) return
  await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  await collection.createIndex({ [keyField]: 1 }, { unique: true })
  indexed.add(collection.collectionName)
}

const expiry = (windowSeconds: number) => new Date(Date.now() + windowSeconds * 1000)

/**
 * `true` for the first caller in the window, `false` for every other one. The
 * unique index makes that atomic.
 *
 * ONLY a duplicate key means "someone else was first". Any other failure is
 * rethrown, so the caller decides what a Mongo fault means.
 */
export const claimOnce = async (
  collection: Collection,
  keyField: string,
  key: string,
  windowSeconds: number,
): Promise<boolean> => {
  await ensureWindowIndexes(collection, keyField)
  try {
    await collection.insertOne({ [keyField]: key, expiresAt: expiry(windowSeconds) })
    return true
  } catch (err) {
    if ((err as { code?: number })?.code === 11000) return false
    throw err
  }
}

/** How many calls `key` has made in the window that its first call opened, this one included. */
export const countInWindow = async (
  collection: Collection,
  keyField: string,
  key: string,
  windowSeconds: number,
): Promise<number> => {
  await ensureWindowIndexes(collection, keyField)
  const doc = await collection.findOneAndUpdate(
    { [keyField]: key },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: expiry(windowSeconds) } },
    { upsert: true, returnDocument: 'after' },
  )
  return doc?.count ?? 0
}
