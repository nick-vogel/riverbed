import { describe, expect, it } from 'vitest'

import {
  FEED_FAILING_THRESHOLD,
  RATE_LIMIT_SUPPRESSION_MAX_AGE_MINUTES,
  isFeedFailing,
} from './feedHealth'

// `isFeedFailing` took a bare counter until the Reddit rate-limits spec (AC 2)
// gave it a second input. Every assertion below that predates that change is
// preserved exactly as it was, only reshaped to pass a feed — the boundary
// cases are the walkthrough's veto point and must not be quietly weakened while
// the signature moves.
const feed = (consecutiveFailures: number | null | undefined, rateLimitedAt: string | null = null) => ({
  consecutiveFailures,
  rateLimitedAt,
})

// NOW is fixed and every suppression assertion passes it explicitly, so these
// tests pin the AGE RELATIONSHIP rather than a wall-clock date. A hard-coded
// "recent" timestamp would quietly stop being recent and turn these green tests
// red on a date nobody chose.
const NOW = Date.parse('2026-08-06T12:00:00.000Z')
const THROTTLED_AT = '2026-08-06T12:00:00.000Z'
const minutesBefore = (mins: number) => new Date(NOW - mins * 60_000).toISOString()

// These pin a BOUNDARY, so they are written to fail in both directions. A
// threshold test that only checks "2 is failing" survives a mutant that lowers
// the threshold to 1, and one that only checks "1 is not" survives a mutant
// that raises it to 3. Both neighbours are asserted, and the mutation table in
// the phase file records both mutants executed.
describe('isFeedFailing', () => {
  it('does not mark a feed one failure short of the threshold', () => {
    expect(isFeedFailing(feed(FEED_FAILING_THRESHOLD - 1))).toBe(false)
  })

  it('marks a feed exactly at the threshold', () => {
    expect(isFeedFailing(feed(FEED_FAILING_THRESHOLD))).toBe(true)
  })

  it('keeps marking a feed past the threshold', () => {
    expect(isFeedFailing(feed(FEED_FAILING_THRESHOLD + 1))).toBe(true)
    expect(isFeedFailing(feed(99))).toBe(true)
  })

  // The literal values, not just the arithmetic around the constant. Stated
  // separately because the tests above would all still pass if the threshold
  // moved — they pin the SHAPE; this pins the VALUE the walkthrough signs off,
  // and it is the one that has to change deliberately.
  it('is 2: a single blip never marks, two consecutive failures do', () => {
    expect(FEED_FAILING_THRESHOLD).toBe(2)
    expect(isFeedFailing(feed(1))).toBe(false)
    expect(isFeedFailing(feed(2))).toBe(true)
  })

  // The reset path. `pollFeeds` writes a literal 0 on success rather than
  // decrementing, so recovery is one successful scheduled poll, not two.
  it('clears the moment the counter resets to zero', () => {
    expect(isFeedFailing(feed(0))).toBe(false)
  })

  // A feed doc that predates the field, or a `select` that omitted it. Absent
  // must read as healthy: marking every feed whose counter did not load would
  // turn a delivery bug into a screen full of warnings.
  it('treats an absent counter as healthy, never as failing', () => {
    expect(isFeedFailing(feed(null))).toBe(false)
    expect(isFeedFailing(feed(undefined))).toBe(false)
    expect(isFeedFailing({})).toBe(false)
  })

  // Defensive, and cheap: nothing writes a negative, but `>=` on a negative
  // must not somehow read as failing.
  it('does not mark a negative counter', () => {
    expect(isFeedFailing(feed(-1))).toBe(false)
  })

  // An absent FEED, which is a different thing from an absent counter. Manage
  // feeds reaches its feed through `s.feed`, so this is reachable in the real
  // render path, and the old signature could not express it at all.
  it('treats a nullish feed as healthy rather than crashing', () => {
    expect(isFeedFailing(null)).toBe(false)
    expect(isFeedFailing(undefined)).toBe(false)
  })

  // --- rate-limit suppression (AC 2) ---------------------------------------
  //
  // The counter rule alone would leave every feed this spec exists to fix
  // marked red forever: a 429 neither increments the counter nor resets it, and
  // Phase 0 measured that all eleven failing Reddit feeds already sit at or
  // above the threshold. So suppression has to beat the counter, not merely
  // coexist with it.
  describe('when the feed is rate limited', () => {
    it('suppresses the mark at the threshold', () => {
      expect(isFeedFailing(feed(FEED_FAILING_THRESHOLD, THROTTLED_AT), NOW)).toBe(false)
    })

    it('suppresses the mark WELL past the threshold, at any counter value', () => {
      expect(isFeedFailing(feed(3, THROTTLED_AT), NOW)).toBe(false)
      expect(isFeedFailing(feed(99, THROTTLED_AT), NOW)).toBe(false)
    })

    it('still reports not-failing below the threshold, unchanged', () => {
      expect(isFeedFailing(feed(0, THROTTLED_AT), NOW)).toBe(false)
      expect(isFeedFailing(feed(1, THROTTLED_AT), NOW)).toBe(false)
    })

    // The paired negative. Without this, a mutant that ignores the counter
    // entirely and always returns false would still pass every case above.
    it('marks the SAME feed once the rate limit clears', () => {
      expect(isFeedFailing(feed(3, null), NOW)).toBe(true)
      expect(isFeedFailing(feed(3, undefined), NOW)).toBe(true)
    })

    it('does not treat an empty-string timestamp as suppression', () => {
      // Falsy, so it must fall through to the counter rather than silently
      // suppressing on a value no writer produces but a bad migration might.
      expect(isFeedFailing(feed(3, ''), NOW)).toBe(true)
    })
  })

  // --- suppression is bounded in time --------------------------------------
  //
  // `rateLimitedAt` is only ever cleared by a LATER POLL OF THE SAME FEED, so
  // anything that removes a feed from the poll population strands the value and
  // would suppress its mark forever: the last subscriber unsubscribing, a dead
  // cron, or a host that 429s once and is then permanently unreachable (every
  // later poll being a transport error, which deliberately no longer clears).
  //
  // The bound is what makes the transport-error rule in `pollFeeds` safe. They
  // are a pair, and these assertions are the half that proves suppression can
  // still end.
  describe('staleness bound on suppression', () => {
    const STALE = RATE_LIMIT_SUPPRESSION_MAX_AGE_MINUTES

    it('is 72 hours: three times the poll cycle backoff cap', () => {
      // Pins the VALUE, not just the shape. TWO cycles is not enough: only a
      // poll that returns 429 re-stamps the field, and the production feeds
      // this exists for poll at exactly the 24h cap, so a single interleaved
      // timeout consumes one whole cycle and reaches a 48h boundary exactly.
      // Three leaves a real one-cycle margin.
      expect(STALE).toBe(3 * 24 * 60)
    })

    it('survives one non-resolving poll between two 429s at the 24h cap', () => {
      // The concrete scenario the constant was raised for: 429 at t=0, a fetch
      // timeout at t=24h that neither stamps nor clears, and the next cycle at
      // t=48h. The mark must NOT have flickered back by then.
      expect(isFeedFailing(feed(11, minutesBefore(48 * 60)), NOW)).toBe(false)
    })

    it('still suppresses just inside the window', () => {
      expect(isFeedFailing(feed(3, minutesBefore(STALE - 1)), NOW)).toBe(false)
    })

    it('stops suppressing at the boundary and beyond', () => {
      // Both neighbours, so the bound cannot drift in either direction
      // unnoticed.
      expect(isFeedFailing(feed(3, minutesBefore(STALE)), NOW)).toBe(true)
      expect(isFeedFailing(feed(3, minutesBefore(STALE + 1)), NOW)).toBe(true)
    })

    it('stops suppressing for a long-abandoned feed', () => {
      // The unsubscribed-feed and dead-cron cases: nobody has polled this in a
      // year, so the stamp cannot mean "currently throttled".
      expect(isFeedFailing(feed(3, minutesBefore(365 * 24 * 60)), NOW)).toBe(true)
    })

    it('does not suppress on a stamp far in the FUTURE', () => {
      // Clock skew or bad data. Left unbounded on that side, a stamp in 2099
      // would suppress the mark for decades.
      const future = new Date(NOW + (STALE + 1) * 60_000).toISOString()
      expect(isFeedFailing(feed(3, future), NOW)).toBe(true)
    })

    it('does not suppress on an unparseable timestamp', () => {
      // Falling through to the counter is the safe direction: it can only ever
      // show a mark, never hide one.
      expect(isFeedFailing(feed(3, 'not-a-date'), NOW)).toBe(true)
    })

    it('leaves a healthy feed healthy regardless of stamp age', () => {
      expect(isFeedFailing(feed(0, minutesBefore(STALE + 1)), NOW)).toBe(false)
    })
  })
})
