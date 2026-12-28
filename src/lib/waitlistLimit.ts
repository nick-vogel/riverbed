import { appDb, countInWindow } from './ttlWindow'

// Per-client-IP waitlist submit throttle: five submits per hour, counted in a
// Mongo TTL collection.
const WINDOW_SECONDS = 60 * 60
const MAX_PER_WINDOW = 5

export const assertWaitlistAllowance = async (clientIp: string): Promise<boolean> =>
  (await countInWindow(appDb.collection('waitlistLimits'), 'ip', clientIp, WINDOW_SECONDS)) <= MAX_PER_WINDOW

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
