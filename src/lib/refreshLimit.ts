import { appDb, claimOnce, ensureWindowIndexes } from './ttlWindow'

// Per-(user, feed) manual-refresh throttle, on a raw Mongo TTL collection (not a
// Payload collection, not in memory, matching the spec's binding
// rate-limit-store constraint).
// Scoped per-(user, feed) rather than globally per-feed: a global limit
// would mean user B's refresh silently no-ops because user A refreshed the
// same shared feed 10 seconds ago.
const REFRESH_WINDOW_SECONDS = 60
const limits = appDb.collection('manualRefreshLimits')

export const assertRefreshAllowance = async (userId: string, feedId: string): Promise<boolean> => {
  await ensureWindowIndexes(limits, 'key')
  try {
    return await claimOnce(limits, 'key', `${userId}:${feedId}`, REFRESH_WINDOW_SECONDS)
  } catch {
    // Unlike `claimFeedForFetch`, a failed insert is also refused here.
    return false
  }
}
