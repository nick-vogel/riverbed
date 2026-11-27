// The scheduling hash, defined ONCE.
//
// Extracted from `slotOf` in redditSchedule.ts when the poll cycle grew a second
// deterministic per-feed derivation (the poll jitter). This repo already treats a
// hand-copied rule as a defect class rather than a style preference: see
// `isRedditHostname` in redditHostClass.ts, whose surrounding comment says a
// second definition anywhere is a bug, and `scripts/stagger-next-due.ts`, which is
// TypeScript specifically so it can import that shared predicate "instead of
// hand-copying the hostname test". A second hash derivation written out again for
// the poll jitter would be the same defect class in a new place: two copies drift,
// and then two parts of the scheduler disagree about where a feed belongs.

import { createHash } from 'node:crypto'

/**
 * The first 4 bytes of SHA-256 of `seed`, big-endian, mod `buckets`.
 *
 * Pure in its two arguments: no clock, no environment, no state. The same seed
 * and bucket count always yield the same bucket.
 *
 * Pinned to a named hash so the implementation and its tests cannot drift onto
 * different functions. Collisions are ACCEPTED, not prevented: 36 seeds into 72
 * buckets collides somewhere with near-certainty. A colliding pair polls in one
 * cycle, spaced by the outbound budget, and each still runs at exactly 1440
 * minutes. The rule guarantees seeds do not ALL share one bucket; it does not
 * guarantee that any two seeds differ.
 */
export function hashBucket(seed: string, buckets: number): number {
  const digest = createHash('sha256').update(seed).digest()
  return digest.readUInt32BE(0) % buckets
}
