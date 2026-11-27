// Per-feed poll jitter: a deterministic, one-sided offset added to a feed's
// configured poll interval so that feeds sharing an interval do not all come due
// on the same cron tick.
//
// This module is the ONLY definition of the jitter rule. It derives its bucket
// from the shared `hashBucket` helper rather than hashing again locally, for the
// reason recorded in scheduleHash.ts: a second hash derivation is the same defect
// class as the hand-copied predicate called out by `isRedditHostname` in
// redditHostClass.ts.
//
// ## The seed is a `string`, not a feed id
//
// `seed` is deliberately typed as an opaque `string`, because the two call sites
// (both added in later phases, not this one) have different keys available at the
// moment they need a bucket. The poll cycle has a persisted document and passes
// `String(feed.id)`. The create path has no id yet at default-evaluation time
// under the mongoose adapter, because the document id does not exist until the
// insert, so it passes `canonicalUrl` instead.
//
// The contract this module offers is therefore bucket DISPERSION ACROSS A
// POPULATION, not bucket IDENTITY FOR A GIVEN FEED. A feed seeded on
// `canonicalUrl` at creation and on `feed.id` at its first poll may change bucket
// exactly once. That single move is permitted and is NOT a defect: dispersion is
// preserved either way, and no guarantee about a feed keeping one bucket forever
// was ever offered. Stated explicitly because a later maintainer would otherwise
// read the two seeds as an inconsistency and "fix" it.
//
// ## Load-bearing properties
//
// - **Non-negative.** The offset is only ever added, never subtracted, so a feed
//   is never polled earlier than its configured interval.
// - **Quantised to the cron tick.** The result is always a whole multiple of 15
//   minutes, the cron cadence. A sub-tick offset would be invisible on the cron
//   grid and would achieve nothing.
// - **Bounded at 45 minutes.** Never more than three cron ticks past the
//   configured interval, at any interval value, including the 24-hour backoff
//   cap.
// - **Pure and stable.** No `Math.random()`, no clock read, no environment, no
//   state. A feed's effective period is constant rather than noisy.
// - **Cap-agnostic.** The poller's 24-hour backoff cap constant is deliberately
//   not imported, referenced or even spelled out in this file, so that the
//   phase gate grepping this file for that identifier keeps returning zero. This
//   function returns a raw offset; clamping the sum underneath that ceiling is
//   the caller's job at the stamp site (FR-A7), not this function's. Building
//   the cap in here would make a pure helper depend on the poller's backoff
//   policy, and one of the two callers has no backoff policy at all.
//
// ## The cost, per FR-A10
//
// An hourly feed polls every 60, 75, 90 or 105 minutes, fixed for that feed, and
// the one-sided direction (never negative) was chosen so that Riverbed never
// polls a host more often than it is configured to.

import { hashBucket } from './scheduleHash'

/** The cron cadence. Jitter is quantised to this so it lands on a real tick. */
export const POLL_JITTER_STEP_MINUTES = 15

/** One hour of cron ticks, giving a maximum offset of 45 minutes. */
const POLL_JITTER_MAX_BUCKETS = 4

/**
 * How many jitter buckets an interval of `intervalMinutes` supports.
 *
 * Never fewer than 1 (a bucket count of 1 means no jitter) and never more than
 * `POLL_JITTER_MAX_BUCKETS`, so short intervals are not smeared across a window
 * wider than themselves and long intervals stay bounded at one hour of ticks.
 */
export const jitterBucketCount = (intervalMinutes: number): number =>
  Math.max(
    1,
    Math.min(POLL_JITTER_MAX_BUCKETS, Math.floor(intervalMinutes / POLL_JITTER_STEP_MINUTES)),
  )

/**
 * The jitter offset in minutes for `seed` at an interval of `intervalMinutes`.
 *
 * Always one of 0, 15, 30 or 45, and always added to the interval by the caller,
 * never subtracted. Pure in its two arguments.
 */
export const pollJitterMinutes = (seed: string, intervalMinutes: number): number => {
  const buckets = jitterBucketCount(intervalMinutes)
  return buckets <= 1 ? 0 : hashBucket(seed, buckets) * POLL_JITTER_STEP_MINUTES
}
