// The Reddit cadence: a daily floor, a deterministic per-feed slot, and one
// bounded intra-day retry (Phase 2, Step 3 — ACs 9 and 9a).
//
// Everything here is a PURE FUNCTION of the feed id, the clock, and whether
// `rateLimitedAt` is set. That is not an aesthetic preference: three earlier
// designs for this were rejected because they needed to DETECT something (the
// first poll, how many retries had been used, which day it was), and every one
// of them broke on the detector rather than on the schedule. No counter, no
// marker, no new field.

import { hashBucket } from './scheduleHash'

/** Reddit-hosted feeds poll once a day. Also `BACKOFF_CAP_MINUTES`, so this is a floor that meets the existing cap. */
export const REDDIT_INTERVAL_MINUTES = 24 * 60

/** 72 slots of 20 minutes tile a day exactly, so a feed's slot recurs at the same wall time daily. */
export const SLOT_COUNT = 72
const SLOT_MINUTES = 20

/** How long after its slot a throttled feed gets its one retry. */
export const RATE_LIMIT_RETRY_OFFSET_MINUTES = 360

const DAY_MS = 24 * 60 * 60 * 1000
const SLOT_MS = SLOT_MINUTES * 60 * 1000
const RETRY_OFFSET_MS = RATE_LIMIT_RETRY_OFFSET_MINUTES * 60 * 1000

// Delegates to the shared hash-bucket helper; see scheduleHash.ts for the
// derivation and collision policy.
export function slotOf(feedId: string): number {
  return hashBucket(feedId, SLOT_COUNT)
}

/** The most recent occurrence of this feed's slot at or before `at`. */
export function mostRecentSlotOccurrence(feedId: string, at: Date): Date {
  const t = at.getTime()
  const offset = slotOf(feedId) * SLOT_MS
  // Epoch/UTC arithmetic throughout. Local time would move every feed's slot
  // twice a year and break the "exactly 1440 minutes" property across a DST
  // boundary.
  const dayStart = Math.floor(t / DAY_MS) * DAY_MS
  const occurrence = dayStart + offset
  return new Date(occurrence <= t ? occurrence : occurrence - DAY_MS)
}

/** The next occurrence of this feed's slot strictly after `at`. */
export function nextSlotOccurrence(feedId: string, at: Date): Date {
  return new Date(mostRecentSlotOccurrence(feedId, at).getTime() + DAY_MS)
}

// The `nextDueAt` a Reddit-host-class feed gets, from any poll outcome.
//
// `rateLimited` is the ONLY thing `rateLimitedAt` contributes: a boolean gate.
// The retry candidate is anchored to the SLOT, never to `rateLimitedAt`, and
// that is the whole design rather than an incidental choice:
//
//   * anchored to the slot, a 429 at slot S stamps S+6h; the retry at S+6h
//     computes the SAME candidate (the most recent slot is still S), fails the
//     strictly-greater guard, and falls back to S+24h. Two attempts a day, in
//     steady state, forever.
//   * anchored to `rateLimitedAt`, every 429 re-stamps it and the candidate
//     walks forward with it: S+6h, S+12h, S+18h, next slot, and again every
//     day. Four attempts a day forever, on precisely the most persistently
//     blocked feeds — four times the outbound volume of the 24h-capped backoff
//     it replaces, and the opposite of what this spec is for.
//
// The strictly-greater guard also covers the reused-document case:
// `rateLimitedAt` is cleared only by a later poll OF THAT FEED, so a feed that
// left the poll population and came back can carry a mark days old. Without the
// guard the candidate would be in the past, `nextDueAt` would be permanently
// due, and the feed would be fetched every cycle.
export function redditNextDueAt(feedId: string, at: Date, rateLimited: boolean): Date {
  const next = nextSlotOccurrence(feedId, at)
  if (!rateLimited) return next

  const candidate = mostRecentSlotOccurrence(feedId, at).getTime() + RETRY_OFFSET_MS
  if (candidate <= at.getTime()) return next
  return new Date(Math.min(next.getTime(), candidate))
}
