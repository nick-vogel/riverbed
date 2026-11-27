import { describe, expect, it } from 'vitest'
import { POLL_JITTER_STEP_MINUTES, jitterBucketCount, pollJitterMinutes } from './pollJitter'

describe('jitterBucketCount', () => {
  // The bucket-count property: never fewer than 1 bucket (no jitter at all), and
  // never more than 4 (one hour of cron ticks), whatever the interval. The 15 and
  // 29 rows are load-bearing rather than obvious: 15 is the first interval that
  // reaches one whole step, and 29 is the last one below two steps. A later phase
  // gates on both.
  const rows: Array<{ interval: number; buckets: number; maxJitter: number }> = [
    { interval: 5, buckets: 1, maxJitter: 0 },
    { interval: 14, buckets: 1, maxJitter: 0 },
    { interval: 15, buckets: 1, maxJitter: 0 },
    { interval: 29, buckets: 1, maxJitter: 0 },
    { interval: 30, buckets: 2, maxJitter: 15 },
    { interval: 45, buckets: 3, maxJitter: 30 },
    { interval: 60, buckets: 4, maxJitter: 45 },
    { interval: 120, buckets: 4, maxJitter: 45 },
    { interval: 240, buckets: 4, maxJitter: 45 },
    { interval: 1440, buckets: 4, maxJitter: 45 },
  ]

  for (const { interval, buckets, maxJitter } of rows) {
    it(`gives ${buckets} bucket(s) and a maximum jitter of ${maxJitter}m at ${interval}m`, () => {
      expect(jitterBucketCount(interval)).toBe(buckets)
      expect((jitterBucketCount(interval) - 1) * POLL_JITTER_STEP_MINUTES).toBe(maxJitter)
    })
  }
})

describe('pollJitterMinutes', () => {
  // Canonical-URL seeds. The create path has no document id at
  // default-evaluation time, so it seeds on `canonicalUrl`. Every string below is
  // already in CANONICAL form: scheme included, no trailing slash, even where the
  // raw feed URL has one.
  const urlSeeds: Array<[string, number]> = [
    ['https://example.com/rss', 30],
    ['https://daringfireball.net/feeds/main', 0],
    ['https://simonwillison.net/atom/everything', 45],
    ['https://www.theverge.com/rss/index.xml', 15],
    ['https://blog.example.com/feed.xml', 0],
  ]

  for (const [seed, expected] of urlSeeds) {
    it(`puts the canonical URL ${seed} at +${expected}m at 60m`, () => {
      expect(pollJitterMinutes(seed, 60)).toBe(expected)
    })
  }

  // Feed-id seeds. The poll cycle has a persisted document and seeds on
  // `String(feed.id)`, so both real ObjectId strings and the synthetic ids used
  // by the rest of the suite have to be pinned.
  const idSeeds: Array<[string, number]> = [
    ['68a1f0c2d4e5a6b7c8d9e0f1', 0],
    ['68b2e1d3c5f6a7b8c9d0e1f2', 30],
    ['feed-1', 0],
    ['feed-2', 45],
    ['feed-3', 45],
    ['feed-4', 0],
  ]

  for (const [seed, expected] of idSeeds) {
    it(`puts the feed id ${seed} at +${expected}m at 60m`, () => {
      expect(pollJitterMinutes(seed, 60)).toBe(expected)
    })
  }

  // Pinned here so a later phase can cite them rather than recomputing them.
  it('puts feed-2 at +45m at the 1440m backoff cap', () => {
    expect(pollJitterMinutes('feed-2', 1440)).toBe(45)
  })

  it('puts f1 at +0m at every interval a later phase uses', () => {
    expect(pollJitterMinutes('f1', 60)).toBe(0)
    expect(pollJitterMinutes('f1', 180)).toBe(0)
    expect(pollJitterMinutes('f1', 480)).toBe(0)
    expect(pollJitterMinutes('f1', 1440)).toBe(0)
  })

  // The purity property. No Math.random(), no clock read, no state: the same two
  // arguments always give the same answer.
  it('returns the same offset when called twice with the same arguments', () => {
    expect(pollJitterMinutes('feed-1', 60)).toBe(pollJitterMinutes('feed-1', 60))
    expect(pollJitterMinutes('https://example.com/rss', 120)).toBe(
      pollJitterMinutes('https://example.com/rss', 120),
    )
  })

  it('never returns a negative offset, at any interval from 1 to 1440', () => {
    const seeds = ['feed-1', 'feed-2', 'f1', 'https://example.com/rss']
    for (const seed of seeds) {
      for (let i = 1; i <= 1440; i += 1) {
        const jitter = pollJitterMinutes(seed, i)
        expect(jitter >= 0 && jitter <= 45).toBe(true)
        // Quantised to the cron tick: a sub-tick offset would be invisible on the
        // cron grid and would achieve nothing.
        expect(jitter % POLL_JITTER_STEP_MINUTES).toBe(0)
      }
    }
  })
})

describe('bucket dispersion across a population', () => {
  const countByJitter = (ids: string[]): Record<string, number> => {
    const counts: Record<string, number> = {}
    for (const id of ids) {
      const key = String(pollJitterMinutes(id, 60))
      counts[key] = (counts[key] ?? 0) + 1
    }
    return counts
  }

  // WHY THIS IS PINNED AS A LITERAL RATHER THAN BOUNDED
  //
  // The product-level claim ("feeds sharing an interval do not all come due on the
  // same tick") is PROBABILISTIC, not a guarantee. A hash-based split is a
  // multinomial draw, so no per-run bound such as "no bucket holds more than
  // ceil(n / 4)" is satisfiable; asserting one would produce a test that fails on a
  // perfectly healthy hash. What IS assertable is the exact split this specific
  // hash produces for a fixed population, which is what these two literals are.
  //
  // The measured figures behind the probabilistic claim, from the spec:
  //
  //   n=20:  P(worst bucket > n/2) = 1.577%  |  P(some bucket empty) = 1.254%
  //   n=63:  P(worst bucket > n/2) = 0.004%  |  P(some bucket empty) = 0.000%
  //          |  measured worst 52.4%
  //   n=150: P(worst bucket > n/2) = 0.000%  |  P(some bucket empty) = 0.000%
  //
  // Those are informational prose, deliberately not assertions.

  it('splits a fixed 24-id population across all four buckets at 60m', () => {
    const ids = Array.from({ length: 24 }, (_, i) => `feed-${String(i + 1).padStart(2, '0')}`)
    expect(countByJitter(ids)).toEqual({ '0': 9, '15': 5, '30': 4, '45': 6 })
  })

  it('splits a fixed 200-id population across all four buckets at 60m', () => {
    const ids = Array.from({ length: 200 }, (_, i) => `feed-${String(i + 1).padStart(3, '0')}`)
    expect(countByJitter(ids)).toEqual({ '0': 60, '15': 38, '30': 43, '45': 59 })
  })
})
