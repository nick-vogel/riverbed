import { appDb, countInWindow } from './ttlWindow'

// Per-visitor waitlist submit throttle: five submits per hour, counted in a
// Mongo TTL collection.
const WINDOW_SECONDS = 60 * 60
const MAX_PER_WINDOW = 5

/** `clientIp` is the answer of `clientIp.ts`. Requests with no known address share one count. */
export const assertWaitlistAllowance = async (clientIp: string | null): Promise<boolean> =>
  (await countInWindow(appDb.collection('waitlistLimits'), 'ip', clientIp ?? 'unknown', WINDOW_SECONDS)) <=
  MAX_PER_WINDOW
