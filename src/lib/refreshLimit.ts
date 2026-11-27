import { MongoClient } from 'mongodb'

import { resolveMongoUrl } from './mongoUrl'

// Per-(user, feed) manual-refresh throttle: a raw Mongo TTL collection, the
// same shape as `authOtpCounters` in auth.ts (not a Payload collection, not
// in-memory — matching the spec's binding rate-limit-store constraint).
// Scoped per-(user, feed) rather than globally per-feed: a global limit
// would mean user B's refresh silently no-ops because user A refreshed the
// same shared feed 10 seconds ago.
const client = new MongoClient(resolveMongoUrl())
const REFRESH_WINDOW_SECONDS = 60
const limits = client.db().collection('manualRefreshLimits')
let ttlEnsured = false

export const assertRefreshAllowance = async (userId: string, feedId: string): Promise<boolean> => {
  if (!ttlEnsured) {
    await limits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    await limits.createIndex({ key: 1 }, { unique: true })
    ttlEnsured = true
  }
  const key = `${userId}:${feedId}`
  try {
    await limits.insertOne({ key, expiresAt: new Date(Date.now() + REFRESH_WINDOW_SECONDS * 1000) })
    return true
  } catch {
    // Unique-key collision: a refresh is already within its 60s window.
    return false
  }
}
