import { describe, expect, it } from 'vitest'

import { effectiveIntervalMinutes, redditFloor } from './pollFeeds'
import { REDDIT_INTERVAL_MINUTES } from './redditSchedule'

// AC 9's daily floor, tested DIRECTLY on the function that owns it.
//
// `redditFloor` is exported and consumed at two `pollFeeds` call sites, but
// until now every assertion about it was made through `runPollCycle`, where
// AC 9a's slot schedule is what actually lands in `nextDueAt`. That left the
// floor itself covered only by inference: the clamp could be deleted, or
// inverted to a `Math.min`, and the cycle-level tests would still pass because
// they never read the value the floor produces. It is not dead code either;
// it is what the failure log line at `pollFeeds.ts:198` reports as the feed's
// interval, so a wrong clamp there reports a cadence the scheduler will not
// honour.
//
// The pairing with a non-Reddit host in each case is the other half of the
// criterion. A floor that applied to every feed would satisfy the Reddit
// assertions alone while silently pushing every blog on the system to a daily
// cadence.
describe('redditFloor (AC 9)', () => {
  it('gives a Reddit host with no override the daily interval', () => {
    // No override means `effectiveIntervalMinutes` returns the 60-minute
    // hourly default, which is 24 times faster than Reddit tolerates.
    const base = effectiveIntervalMinutes(null, 0)
    expect(base).toBe(60)
    expect(redditFloor(true, base)).toBe(1440)
    expect(redditFloor(true, base)).toBe(REDDIT_INTERVAL_MINUTES)
  })

  it('clamps a 60-minute override UP to the daily interval for a Reddit host', () => {
    const base = effectiveIntervalMinutes(60, 0)
    expect(base).toBe(60)
    expect(redditFloor(true, base)).toBe(1440)
  })

  it('clamps a 720-minute override UP to the daily interval for a Reddit host', () => {
    // Half a day is still inside Reddit's limits only by luck. The floor is a
    // floor, not a "raise it if it is very low" heuristic.
    const base = effectiveIntervalMinutes(720, 0)
    expect(base).toBe(720)
    expect(redditFloor(true, base)).toBe(1440)
  })

  // Deliberately NOT asserted: that a 2880 override returns 2880. The spec
  // says so explicitly. `BACKOFF_CAP_MINUTES` is also 1440 and caps the
  // computed interval before the floor ever sees it, so an override above a
  // day has been impossible since before this spec existed. Asserting 2880
  // would encode a behaviour the shared interval function forbids.
  it('leaves an above-daily override capped by BACKOFF_CAP_MINUTES, not raised by the floor', () => {
    expect(effectiveIntervalMinutes(2880, 0)).toBe(1440)
    expect(redditFloor(true, effectiveIntervalMinutes(2880, 0))).toBe(1440)
  })

  it('leaves a non-Reddit host untouched at each of those inputs', () => {
    expect(redditFloor(false, effectiveIntervalMinutes(null, 0))).toBe(60)
    expect(redditFloor(false, effectiveIntervalMinutes(60, 0))).toBe(60)
    expect(redditFloor(false, effectiveIntervalMinutes(720, 0))).toBe(720)
    expect(redditFloor(false, effectiveIntervalMinutes(2880, 0))).toBe(1440)
  })

  it('does not lower a Reddit interval that backoff has already raised', () => {
    // A failing Reddit feed doubles per consecutive failure and hits the 24h
    // cap. The floor must be a `Math.max`; a `Math.min` would pass every
    // assertion above (they all sit at or below 1440) and only show itself
    // here, which is why this case is in the file.
    expect(redditFloor(true, effectiveIntervalMinutes(720, 3))).toBe(1440)
    expect(redditFloor(true, 2000)).toBe(2000)
  })
})
