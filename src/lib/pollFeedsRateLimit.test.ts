import type { Payload } from 'payload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FetchResult } from './feedFetcher'

// How an upstream HTTP 429 is recorded on the feed doc (Reddit rate-limits
// spec, AC 3, Phase 1 Step 2).
//
// WHY THIS FILE EXISTS, and why the mock below APPLIES updates rather than just
// recording them. `rateLimitedAt` is source-asymmetric: the scheduled poll is
// the only path that SETS it, while any resolved fetch from either source
// CLEARS it. That leaves a third case — a MANUAL 429 — which must touch the
// field at all, and there are two ways to write "don't touch it":
//
//   * omit the key from the partial update  → the stored value survives. Correct.
//   * write `observation.rateLimitedAt = null` → the stored value is wiped. WRONG.
//
// Against an empty fixture those two are indistinguishable: both end with no
// value. So every manual-429 assertion here SEEDS a pre-existing timestamp
// first and checks that exact value is still there afterwards. A mock that only
// recorded the update args, or a fixture that started empty, would pass against
// the defective implementation — which is the whole failure this file guards.
//
// The stakes: wiping the mark on a manual refresh brings the red failing mark
// straight back on a feed that is merely throttled, and Phase 0 established
// every feed this spec targets already sits at or above FEED_FAILING_THRESHOLD.
//
// WHAT THIS CANNOT OBSERVE. The payload double below MODELS Mongo's merge, and
// a model is not the thing: this repository has no test database, so "omitted"
// versus "written as null" comes out the way this file says Mongo behaves.
// `node scripts/gate-poll.mjs` is the covering step: it runs a real cycle
// against the real server and reads the feed doc back.

const SEEDED = '2026-08-01T00:00:00.000Z'

let nextFetch: FetchResult = { status: 200, notModified: false, items: [] }

vi.mock('./feedClaim', () => ({
  CLAIM_WINDOW_SECONDS: 60,
  claimFeedForFetch: vi.fn(async () => true),
  releaseFeedClaim: vi.fn(async () => {}),
}))

vi.mock('./feedFetcher', () => ({
  fetchFeed: vi.fn(async () => nextFetch),
}))

vi.mock('./faviconResolver', () => ({
  revalidateDueDomains: vi.fn(async () => 0),
  resolveMissingFavicons: vi.fn(async () => 0),
}))

// A payload double whose `update` MERGES the partial into the stored doc, the
// way Mongo does. This is what makes "key omitted" and "key set to null"
// different observable outcomes instead of the same one.
const mkPayload = (stored: Record<string, unknown>) => {
  const doc = { ...stored }
  const updates: Array<Record<string, unknown>> = []
  const payload = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async () => ({ docs: [] }),
    update: async (args: { collection: string; id: unknown; data: Record<string, unknown> }) => {
      updates.push(args.data)
      Object.assign(doc, args.data)
      return { id: args.id }
    },
    create: async () => ({ id: 'x' }),
  }
  return { payload: payload as unknown as Payload, doc, updates }
}

const feed = { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f' }

beforeEach(() => {
  nextFetch = { status: 200, notModified: false, items: [] }
})
afterEach(() => {
  vi.clearAllMocks()
})

describe('fetchAndPersistFeed and rateLimitedAt', () => {
  it('SETS rateLimitedAt on a scheduled 429, and reports rateLimited', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 429, notModified: false, error: 'HTTP 429' }

    const { payload, doc } = mkPayload({ rateLimitedAt: null })
    const result = await fetchAndPersistFeed(payload, feed, 'scheduled')

    expect(result.rateLimited).toBe(true)
    expect(typeof doc.rateLimitedAt).toBe('string')
  })

  it('CLEARS rateLimitedAt on a scheduled 200', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    const { payload, doc } = mkPayload({ rateLimitedAt: SEEDED })
    const result = await fetchAndPersistFeed(payload, feed, 'scheduled')

    expect(result.rateLimited).toBe(false)
    expect(doc.rateLimitedAt).toBeNull()
  })

  it('CLEARS rateLimitedAt on a scheduled 500, not only on a 200', async () => {
    // The 429 -> 500 transition. Clearing only on success would leave a feed
    // that starts erroring stuck as "rate limited" forever, and Step 4 would
    // suppress its failing mark forever with it.
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 500, notModified: false, error: 'HTTP 500' }

    const { payload, doc } = mkPayload({ rateLimitedAt: SEEDED })
    const result = await fetchAndPersistFeed(payload, feed, 'scheduled')

    expect(result.rateLimited).toBe(false)
    expect(doc.rateLimitedAt).toBeNull()
  })

  it('CLEARS rateLimitedAt on a scheduled 304, which also resolved a fetch', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 304, notModified: true }

    const { payload, doc } = mkPayload({ rateLimitedAt: SEEDED })
    await fetchAndPersistFeed(payload, feed, 'scheduled')

    expect(doc.rateLimitedAt).toBeNull()
  })

  // ---- the source asymmetry (AC 3) ----------------------------------------

  it('a MANUAL 429 leaves a pre-existing rateLimitedAt EXACTLY as it found it', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 429, notModified: false, error: 'HTTP 429' }

    const { payload, doc, updates } = mkPayload({ rateLimitedAt: SEEDED })
    const result = await fetchAndPersistFeed(payload, feed, 'manual')

    // The value survives byte for byte. This is the assertion that fails if the
    // implementation writes null instead of omitting the key.
    expect(doc.rateLimitedAt).toBe(SEEDED)
    // And the key never appeared in the partial update at all.
    expect(updates[0]).not.toHaveProperty('rateLimitedAt')
    // The wire fact is still reported to the caller; only the WRITE is gated.
    expect(result.rateLimited).toBe(true)
  })

  it('a MANUAL 429 does not set rateLimitedAt on a feed that had none', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 429, notModified: false, error: 'HTTP 429' }

    const { payload, doc, updates } = mkPayload({ rateLimitedAt: null })
    await fetchAndPersistFeed(payload, feed, 'manual')

    expect(doc.rateLimitedAt).toBeNull()
    expect(updates[0]).not.toHaveProperty('rateLimitedAt')
  })

  it('a MANUAL 200 DOES clear rateLimitedAt, so a recovered feed drops the badge', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    const { payload, doc } = mkPayload({ rateLimitedAt: SEEDED })
    await fetchAndPersistFeed(payload, feed, 'manual')

    expect(doc.rateLimitedAt).toBeNull()
  })

  it('a MANUAL 500 also clears it, since it resolved a fetch', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 500, notModified: false, error: 'HTTP 500' }

    const { payload, doc } = mkPayload({ rateLimitedAt: SEEDED })
    await fetchAndPersistFeed(payload, feed, 'manual')

    expect(doc.rateLimitedAt).toBeNull()
  })

  it('a scheduled 429 still records lastPolledAt, and a manual one still records lastManualRefreshAt', async () => {
    // Guards the gate itself: the source branch above must not have been added
    // in a way that skips the surrounding observation write.
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 429, notModified: false, error: 'HTTP 429' }

    const scheduled = mkPayload({})
    await fetchAndPersistFeed(scheduled.payload, feed, 'scheduled')
    expect(scheduled.doc.lastPolledAt).toEqual(expect.any(String))
    expect(scheduled.doc.lastManualRefreshAt).toBeUndefined()

    const manual = mkPayload({})
    await fetchAndPersistFeed(manual.payload, feed, 'manual')
    expect(manual.doc.lastManualRefreshAt).toEqual(expect.any(String))
    expect(manual.doc.lastPolledAt).toBeUndefined()
  })

  // ---- a denied claim is not any of the above ------------------------------

  it('a DENIED claim writes neither rateLimitedAt nor anything else', async () => {
    const { claimFeedForFetch } = await import('./feedClaim')
    vi.mocked(claimFeedForFetch).mockResolvedValueOnce(false)
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    const { payload, doc, updates } = mkPayload({ rateLimitedAt: SEEDED })
    const result = await fetchAndPersistFeed(payload, feed, 'scheduled')

    expect(updates).toHaveLength(0)
    expect(doc.rateLimitedAt).toBe(SEEDED)
    expect(result.throttled).toBe(true)
    expect(result.rateLimited).toBe(false)
  })

  it('surfaces the parsed Retry-After to the caller on a 429', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    const at = new Date('2026-08-06T12:00:00.000Z')
    nextFetch = { status: 429, notModified: false, error: 'HTTP 429', retryAfter: at }

    const { payload } = mkPayload({})
    const result = await fetchAndPersistFeed(payload, feed, 'scheduled')

    expect(result.retryAfter).toEqual(at)
  })

  it('reports retryAfter as null when the host sent nothing usable', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 429, notModified: false, error: 'HTTP 429' }

    const { payload } = mkPayload({})
    const result = await fetchAndPersistFeed(payload, feed, 'scheduled')

    expect(result.retryAfter).toBeNull()
  })
})

// Step 3: what a 429 does to the SCHEDULED cycle's bookkeeping (AC 2, 4, 5).
//
// Two independent things are asserted here and they fail differently:
//   * `consecutiveFailures` must not move — not up (a throttle is not a
//     failure) and not down (the feed's real history must survive it);
//   * `nextDueAt` must be now + max(Retry-After, own interval), capped at 24h.
//     A bare `now + Retry-After` would let `Retry-After: 30` re-poll in thirty
//     seconds, which is the exact burst Phase 2's cadence contract prevents.
describe('runPollCycle bookkeeping for a rate-limited feed', () => {
  const mkCyclePayload = (feeds: Array<Record<string, unknown>>) => {
    const updates: Array<{ id: unknown; data: Record<string, unknown> }> = []
    const payload = {
      logger: { info: () => {}, warn: () => {}, error: () => {} },
      find: async ({ collection }: { collection: string }) => {
        if (collection === 'subscriptions') return { docs: feeds.map((f) => ({ feed: f.id })) }
        if (collection === 'feeds') return { docs: feeds }
        return { docs: [] }
      },
      update: async (args: { collection: string; id: unknown; data: Record<string, unknown> }) => {
        if (args.collection === 'feeds') updates.push({ id: args.id, data: args.data })
        return { id: args.id }
      },
      create: async () => ({ id: 'x' }),
    }
    return { payload: payload as unknown as Payload, updates }
  }

  // The bookkeeping write is the one carrying nextDueAt; the observation write
  // from fetchAndPersistFeed does not.
  const bookkeeping = (updates: Array<{ data: Record<string, unknown> }>) =>
    updates.filter((u) => 'nextDueAt' in u.data)

  const deferredMinutes = (data: Record<string, unknown>, from: number) =>
    (new Date(String(data.nextDueAt)).getTime() - from) / 60_000

  it('does NOT increment consecutiveFailures, and does not reset it either', async () => {
    const { runPollCycle } = await import('./pollFeeds')
    nextFetch = { status: 429, notModified: false, error: 'HTTP 429' }

    for (const carried of [0, 3]) {
      const { payload, updates } = mkCyclePayload([
        { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: carried },
      ])
      const summary = await runPollCycle(payload)

      expect(summary.rateLimited).toBe(1)
      expect(summary.failed).toBe(0)
      // Not merely "unchanged in value" — the key must not be written at all.
      for (const u of bookkeeping(updates)) expect(u.data).not.toHaveProperty('consecutiveFailures')
    }
  })

  it('treats Retry-After as a FLOOR: 120s against a 1440m interval defers 1440m', async () => {
    const { runPollCycle } = await import('./pollFeeds')
    const started = Date.now()
    nextFetch = {
      status: 429,
      notModified: false,
      error: 'HTTP 429',
      retryAfter: new Date(started + 120_000),
    }

    const { payload, updates } = mkCyclePayload([
      {
        id: 'f1',
        canonicalUrl: 'a.test/f',
        url: 'https://a.test/f',
        consecutiveFailures: 0,
        pollIntervalMinutes: 1440,
      },
    ])
    await runPollCycle(payload)

    const mins = deferredMinutes(bookkeeping(updates)[0].data, started)
    // 1440, not 2. This is the assertion that fails on `now + Retry-After`.
    expect(mins).toBeGreaterThan(1439)
    expect(mins).toBeLessThanOrEqual(1441)
  })

  it('honours an HTTP-date Retry-After that exceeds the feed interval', async () => {
    const { runPollCycle } = await import('./pollFeeds')
    const started = Date.now()
    nextFetch = {
      status: 429,
      notModified: false,
      error: 'HTTP 429',
      retryAfter: new Date(started + 180 * 60_000),
    }

    // Hourly default interval, so the header's 180m wins.
    const { payload, updates } = mkCyclePayload([
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 0 },
    ])
    await runPollCycle(payload)

    const mins = deferredMinutes(bookkeeping(updates)[0].data, started)
    expect(mins).toBeGreaterThan(179)
    expect(mins).toBeLessThanOrEqual(181)
  })

  it('caps an absurd Retry-After at BACKOFF_CAP_MINUTES (24h)', async () => {
    const { runPollCycle } = await import('./pollFeeds')
    const started = Date.now()
    nextFetch = {
      status: 429,
      notModified: false,
      error: 'HTTP 429',
      retryAfter: new Date(started + 999_999_000),
    }

    const { payload, updates } = mkCyclePayload([
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 0 },
    ])
    await runPollCycle(payload)

    const mins = deferredMinutes(bookkeeping(updates)[0].data, started)
    expect(mins).toBeLessThanOrEqual(1441)
    expect(mins).toBeGreaterThan(1439)
  })

  it('falls through to the feed interval when Retry-After is absent', async () => {
    const { runPollCycle } = await import('./pollFeeds')
    const started = Date.now()
    nextFetch = { status: 429, notModified: false, error: 'HTTP 429' }

    // consecutiveFailures 3 with the hourly default: 60 * 2^3 = 480 minutes.
    // Also proves the carried counter still shapes the interval even though the
    // 429 does not change it.
    const { payload, updates } = mkCyclePayload([
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 3 },
    ])
    await runPollCycle(payload)

    const mins = deferredMinutes(bookkeeping(updates)[0].data, started)
    expect(mins).toBeGreaterThan(479)
    expect(mins).toBeLessThanOrEqual(481)
  })

  it('never defers LESS than the feed interval, even for a tiny Retry-After', async () => {
    const { runPollCycle } = await import('./pollFeeds')
    const started = Date.now()
    nextFetch = {
      status: 429,
      notModified: false,
      error: 'HTTP 429',
      retryAfter: new Date(started + 30_000),
    }

    const { payload, updates } = mkCyclePayload([
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 0 },
    ])
    await runPollCycle(payload)

    const mins = deferredMinutes(bookkeeping(updates)[0].data, started)
    expect(mins).toBeGreaterThan(59)
  })

  it('still polls the rest of the cycle when one feed is rate limited', async () => {
    const { runPollCycle } = await import('./pollFeeds')
    const { fetchFeed } = await import('./feedFetcher')
    // `mockImplementationOnce` twice, NOT `mockImplementation`: the latter would
    // outlive this test. `vi.clearAllMocks()` in afterEach only clears call
    // history, it does not restore an implementation, so a persistent override
    // here would silently drive every test that ran after it.
    vi.mocked(fetchFeed)
      .mockImplementationOnce(async () => ({ status: 429, notModified: false, error: 'HTTP 429' }))
      .mockImplementationOnce(async () => ({ status: 200, notModified: false, items: [] }))

    const { payload } = mkCyclePayload([
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 0 },
      { id: 'f2', canonicalUrl: 'b.test/f', url: 'https://b.test/f', consecutiveFailures: 0 },
    ])
    const summary = await runPollCycle(payload)

    expect(summary.rateLimited).toBe(1)
    expect(summary.fetched).toBe(1)
    expect(summary.failed).toBe(0)
  })
})

// Step 5 / AC 6: the cycle counts a 429 in its OWN bucket and says so in the
// log line. Three near-identical outcomes have to stay separable here — failed,
// claim-denied (`throttled`), and upstream-throttled (`rateLimited`) — because
// the log line is the only place an operator sees why a cycle did nothing.
describe('runPollCycle summary accounting', () => {
  it('lands a mixed cycle in four distinct buckets and logs the rate-limited count', async () => {
    const { runPollCycle } = await import('./pollFeeds')
    const { claimFeedForFetch } = await import('./feedClaim')
    const { fetchFeed } = await import('./feedFetcher')

    const lines: string[] = []
    const feeds = [
      { id: 'ok', canonicalUrl: 'ok.test/f', url: 'https://ok.test/f', consecutiveFailures: 0 },
      { id: 'fail', canonicalUrl: 'fail.test/f', url: 'https://fail.test/f', consecutiveFailures: 0 },
      { id: 'denied', canonicalUrl: 'denied.test/f', url: 'https://denied.test/f', consecutiveFailures: 0 },
      { id: 'limited', canonicalUrl: 'limited.test/f', url: 'https://limited.test/f', consecutiveFailures: 0 },
    ]
    const payload = {
      logger: { info: (m: string) => lines.push(m), warn: () => {}, error: () => {} },
      find: async ({ collection }: { collection: string }) => {
        if (collection === 'subscriptions') return { docs: feeds.map((f) => ({ feed: f.id })) }
        if (collection === 'feeds') return { docs: feeds }
        return { docs: [] }
      },
      update: async (args: { id: unknown }) => ({ id: args.id }),
      create: async () => ({ id: 'x' }),
    } as unknown as Payload

    // Third feed loses the claim; the rest proceed in order.
    vi.mocked(claimFeedForFetch)
      .mockImplementationOnce(async () => true)
      .mockImplementationOnce(async () => true)
      .mockImplementationOnce(async () => false)
      .mockImplementationOnce(async () => true)
    vi.mocked(fetchFeed)
      .mockImplementationOnce(async () => ({ status: 200, notModified: false, items: [] }))
      .mockImplementationOnce(async () => ({ status: 500, notModified: false, error: 'HTTP 500' }))
      .mockImplementationOnce(async () => ({ status: 429, notModified: false, error: 'HTTP 429' }))

    const summary = await runPollCycle(payload)

    expect(summary.fetched).toBe(1)
    expect(summary.failed).toBe(1)
    expect(summary.throttled).toBe(1)
    expect(summary.rateLimited).toBe(1)

    const done = lines.find((l) => l.startsWith('poll: cycle done'))
    expect(done).toBeDefined()
    // Reported separately from BOTH neighbours, not folded into either.
    expect(done).toContain('rate limited 1')
    expect(done).toContain('throttled 1')
    expect(done).toContain('failed 1')
  })
})

// A TRANSPORT failure resolved no fetch, so it must not clear the mark a host's
// own 429 put there (AC 3 says the clear applies to an outcome that "RESOLVED A
// FETCH"). `fetchFeed`'s catch returns `status: 0` for DNS failures, the 10s
// timeout, and aborts.
//
// Without this rule, one timeout on a throttled feed hands the red failing mark
// back for up to 24 hours, on exactly the production feeds this phase exists to
// un-redden. What stops it becoming PERMANENT suppression for a host that dies
// after one 429 is the staleness bound in feedHealth.ts; the two are a pair.
describe('a transport failure does not clear rateLimitedAt', () => {
  it('leaves the stamp untouched on status 0, scheduled', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 0, notModified: false, error: 'getaddrinfo ENOTFOUND a.test' }

    const { payload, doc, updates } = mkPayload({ rateLimitedAt: SEEDED })
    await fetchAndPersistFeed(payload, feed, 'scheduled')

    expect(doc.rateLimitedAt).toBe(SEEDED)
    expect(updates[0]).not.toHaveProperty('rateLimitedAt')
  })

  it('leaves the stamp untouched on status 0, manual', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 0, notModified: false, error: 'aborted' }

    const { payload, doc } = mkPayload({ rateLimitedAt: SEEDED })
    await fetchAndPersistFeed(payload, feed, 'manual')

    expect(doc.rateLimitedAt).toBe(SEEDED)
  })

  it('still records the failure itself, so the counter path is unaffected', async () => {
    // The rule is narrow: it suppresses the CLEAR, not the observation. A
    // transport error is still a failure and must still be seen as one.
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 0, notModified: false, error: 'timeout' }

    const { payload, doc } = mkPayload({ rateLimitedAt: SEEDED })
    const result = await fetchAndPersistFeed(payload, feed, 'scheduled')

    expect(result.error).toBe('timeout')
    expect(result.rateLimited).toBe(false)
    expect(doc.lastStatus).toBe(0)
  })

  it('a resolved 500 STILL clears, so the rule did not widen to all errors', async () => {
    // The paired negative. Gating on `status > 0` must not become "never clear
    // on any error", which would resurrect the 429-then-500 trap.
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    nextFetch = { status: 500, notModified: false, error: 'HTTP 500' }

    const { payload, doc } = mkPayload({ rateLimitedAt: SEEDED })
    await fetchAndPersistFeed(payload, feed, 'scheduled')

    expect(doc.rateLimitedAt).toBeNull()
  })
})
