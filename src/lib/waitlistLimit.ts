import { MongoClient } from 'mongodb'

import { resolveMongoUrl } from './mongoUrl'

// Per-client-IP waitlist submit throttle: a COUNTING Mongo TTL-collection
// limiter, matching src/lib/auth.ts's assertOtpAllowance/authOtpCounters
// shape ($inc + a max), NOT src/lib/refreshLimit.ts's pattern (that's a
// single-insert "max 1 per window" limiter — structurally incapable of
// expressing "5 per hour"; a JIT plan review caught this exact
// mis-citation before implementation started).
const client = new MongoClient(resolveMongoUrl())
const WINDOW_SECONDS = 60 * 60
const MAX_PER_WINDOW = 5
const counters = client.db().collection('waitlistLimits')
let ttlEnsured = false

export const assertWaitlistAllowance = async (clientIp: string): Promise<boolean> => {
  if (!ttlEnsured) {
    await counters.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    await counters.createIndex({ ip: 1 }, { unique: true })
    ttlEnsured = true
  }
  const doc = await counters.findOneAndUpdate(
    { ip: clientIp },
    {
      $inc: { count: 1 },
      $setOnInsert: { expiresAt: new Date(Date.now() + WINDOW_SECONDS * 1000) },
    },
    { upsert: true, returnDocument: 'after' },
  )
  return (doc?.count ?? 0) <= MAX_PER_WINDOW
}

// "Validated" X-Forwarded-For: trust CF-Connecting-IP when present (the
// expected path — Cloudflare always sets it in production). Fall back to
// X-Forwarded-For's LAST entry only, on the assumption of exactly one
// reverse-proxy hop between Cloudflare and the app (Traefik, per this
// repo's known infra shape) — never an arbitrary hop count, and never the
// raw request socket IP. Document this trust boundary here; fold it into
// the runbook once v1 Phase 6 creates one.
export const trustedClientIp = (headers: Headers): string => {
  const cfIp = headers.get('cf-connecting-ip')
  if (cfIp) return cfIp
  const xff = headers.get('x-forwarded-for')
  if (xff) {
    const hops = xff.split(',').map((h) => h.trim())
    return hops[hops.length - 1]
  }
  return 'unknown'
}
