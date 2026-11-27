import { describe, expect, it } from 'vitest'

import {
  ADD_REDDIT_NOTICE,
  ADD_SUBREDDIT_NOTICE,
  REFRESH_REDDIT_NOTICE,
  THROTTLED_HOST_NOTICE,
  THROTTLED_REDDIT_NOTICE,
  addScheduleNoticeFor,
  throttledNoticeFor,
} from './feedScheduleCopy'
import { RATE_LIMIT_SUPPRESSION_MAX_AGE_MINUTES } from './feedHealth'

// Fixed clock, and every age assertion passes it explicitly, so these tests pin
// the AGE RELATIONSHIP rather than a wall-clock date. Same reasoning as
// `feedHealth.test.ts`: a hard-coded "recent" timestamp stops being recent and
// turns a green test red on a date nobody chose.
const NOW = Date.parse('2026-08-06T12:00:00.000Z')
const minutesBefore = (mins: number) => new Date(NOW - mins * 60_000).toISOString()

const REDDIT_URL = 'https://www.reddit.com/r/rust/top/.rss?t=day'
const OTHER_URL = 'https://example.test/feed.xml'

const feed = (over: Partial<{ url: string; rateLimitedAt: string | null; consecutiveFailures: number }> = {}) => ({
  url: OTHER_URL,
  rateLimitedAt: minutesBefore(10),
  consecutiveFailures: 0,
  ...over,
})

describe('throttledNoticeFor', () => {
  it('says nothing for a feed that is not throttled', () => {
    expect(throttledNoticeFor(feed({ rateLimitedAt: null }), NOW)).toBeNull()
  })

  it('says nothing for a nullish feed', () => {
    expect(throttledNoticeFor(null, NOW)).toBeNull()
    expect(throttledNoticeFor(undefined, NOW)).toBeNull()
  })

  it('uses the generic host variant for a throttled non-Reddit feed', () => {
    expect(throttledNoticeFor(feed(), NOW)).toBe(THROTTLED_HOST_NOTICE)
  })

  it('uses the Reddit variant for a throttled Reddit feed', () => {
    expect(throttledNoticeFor(feed({ url: REDDIT_URL }), NOW)).toBe(THROTTLED_REDDIT_NOTICE)
  })

  // THE LOAD-BEARING ONE (Gate A decision 4). `consecutiveFailures` at or above
  // the failing threshold WHILE throttled is the typical Reddit steady state,
  // because a 429 neither increments the counter nor resets it. If the variant
  // ever keys on the counter, a normally-throttled feed gets routed into
  // failure copy and AC 14 is defeated on exactly the feeds it was written for.
  it('ignores consecutiveFailures entirely when picking the variant', () => {
    expect(throttledNoticeFor(feed({ url: REDDIT_URL, consecutiveFailures: 11 }), NOW)).toBe(THROTTLED_REDDIT_NOTICE)
    expect(throttledNoticeFor(feed({ consecutiveFailures: 11 }), NOW)).toBe(THROTTLED_HOST_NOTICE)
  })

  // The boundary is asserted in BOTH directions. Checking only the live side
  // survives a mutant that drops the staleness bound altogether, which would
  // explain a mark that is no longer being suppressed.
  it('stops explaining once suppression has aged out', () => {
    const justInside = minutesBefore(RATE_LIMIT_SUPPRESSION_MAX_AGE_MINUTES - 1)
    const justOutside = minutesBefore(RATE_LIMIT_SUPPRESSION_MAX_AGE_MINUTES + 1)
    expect(throttledNoticeFor(feed({ url: REDDIT_URL, rateLimitedAt: justInside }), NOW)).toBe(THROTTLED_REDDIT_NOTICE)
    expect(throttledNoticeFor(feed({ url: REDDIT_URL, rateLimitedAt: justOutside }), NOW)).toBeNull()
  })

  // Gate A decision 2: no date is rendered, so no date may be RETURNED either.
  // A future edit that interpolates the stamp would pass every assertion above.
  it('never puts the timestamp in the copy', () => {
    const stamp = minutesBefore(30)
    const notice = throttledNoticeFor(feed({ url: REDDIT_URL, rateLimitedAt: stamp }), NOW)
    expect(notice).not.toContain('2026')
    expect(notice).not.toMatch(/\d{4}-\d{2}-\d{2}/)
  })
})

describe('addScheduleNoticeFor', () => {
  it('says nothing for a non-Reddit URL', () => {
    expect(addScheduleNoticeFor(OTHER_URL)).toBeNull()
  })

  it('promises the day’s top posts for a subreddit URL', () => {
    expect(addScheduleNoticeFor('https://www.reddit.com/r/rust/')).toBe(ADD_SUBREDDIT_NOTICE)
    expect(addScheduleNoticeFor(REDDIT_URL)).toBe(ADD_SUBREDDIT_NOTICE)
  })

  // The host class is deliberately WIDER than the canonicalized set. A /u/ feed
  // and a comment permalink are Reddit-hosted, so they inherit the daily
  // cadence, but neither reaches the canonical `top/.rss?t=day` endpoint, so
  // promising them the day's top posts would be a lie the UI tells.
  it('promises only the cadence for a Reddit URL that is not subreddit-shaped', () => {
    expect(addScheduleNoticeFor('https://www.reddit.com/u/someone/.rss')).toBe(ADD_REDDIT_NOTICE)
    expect(addScheduleNoticeFor('https://www.reddit.com/user/someone/.rss')).toBe(ADD_REDDIT_NOTICE)
    expect(addScheduleNoticeFor('https://www.reddit.com/r/rust/comments/abc123/some_slug/')).toBe(ADD_REDDIT_NOTICE)
  })

  it('treats any reddit.com subdomain as Reddit-hosted', () => {
    expect(addScheduleNoticeFor('https://old.reddit.com/r/rust/.rss')).toBe(ADD_SUBREDDIT_NOTICE)
  })

  // The host class is matched on the parsed hostname, never as a substring.
  it('does not admit a lookalike host', () => {
    expect(addScheduleNoticeFor('https://notreddit.com/r/rust/.rss')).toBeNull()
    expect(addScheduleNoticeFor('https://reddit.com.evil.test/r/rust/.rss')).toBeNull()
  })
})

// The repo copy rule, enforced mechanically rather than by review attention.
// Every string here is user-facing, and an em-dash is the specific tell the
// rule exists to keep out of client-visible copy.
describe('the approved copy', () => {
  const ALL = [
    THROTTLED_HOST_NOTICE,
    THROTTLED_REDDIT_NOTICE,
    ADD_REDDIT_NOTICE,
    ADD_SUBREDDIT_NOTICE,
    REFRESH_REDDIT_NOTICE,
  ]

  it('contains no em-dashes', () => {
    for (const copy of ALL) expect(copy).not.toContain('—')
  })

  it('contains no en-dashes either', () => {
    for (const copy of ALL) expect(copy).not.toContain('–')
  })

  // AC 16a's whole point: the message appears on TWO refresh surfaces, and one
  // of them going quiet is the defect. Both import this constant, so this
  // asserts the constant is actually non-empty rather than an empty string that
  // would render nothing on both.
  it('has a non-empty refresh notice', () => {
    expect(REFRESH_REDDIT_NOTICE.length).toBeGreaterThan(0)
  })
})
