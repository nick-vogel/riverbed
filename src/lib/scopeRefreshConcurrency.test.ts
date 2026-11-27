import type { Payload } from 'payload'
import { afterEach, describe, expect, it, vi } from 'vitest'

// AC 18: "The job bounds its own concurrency. Verify: the bound is observed
// under a scope larger than it."
//
// WHY A UNIT TEST AND NOT A GATE. The bound is about how many fetches are IN
// FLIGHT AT ONCE, and nothing observable from outside measures that. Total
// wall-clock does not: a 30-feed scope finishing in 1.4s is consistent with a
// bound of 4, of 30, or of none at all, because the fixture feeds fail fast. The
// only place the property is visible is at the call boundary, counting entries
// and exits — which is exactly what this does.

const inFlightPeak = { value: 0 }
let inFlight = 0
let resolvers: Array<() => void> = []

vi.mock('./pollFeeds', () => ({
  fetchAndPersistFeed: vi.fn(async () => {
    inFlight += 1
    inFlightPeak.value = Math.max(inFlightPeak.value, inFlight)
    // Held open until the test releases it, so every worker that CAN start is
    // started before any finishes. Without the hold, fast completions would let
    // the pool look narrow no matter how wide it really is.
    await new Promise<void>((resolve) => resolvers.push(resolve))
    inFlight -= 1
    return { status: 200, notModified: false, newItems: 0, throttled: false }
  }),
}))

const mkPayload = (feedCount: number) => {
  const docs = Array.from({ length: feedCount }, (_, i) => ({ feed: `feed-${i}`, folder: null }))
  return {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async () => ({ docs }),
    findByID: async ({ id }: { id: string }) => ({ id, canonicalUrl: `${id}.invalid/f`, url: `https://${id}.invalid/f` }),
  } as unknown as Payload
}


// Drain the pool: keep releasing held fetches until the run resolves. Looping on
// `resolvers.length` instead would exit immediately — the pool has not started
// yet at that point, because `runScopeRefresh` awaits a subscriptions query
// first, so the very first check sees an empty array and the run never unblocks.
const drain = async (run: Promise<unknown>) => {
  let settled = false
  void run.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    },
  )
  for (let guard = 0; guard < 500 && !settled; guard += 1) {
    await new Promise((r) => setTimeout(r, 0))
    const wave = resolvers
    resolvers = []
    wave.forEach((r) => r())
  }
  return run
}

afterEach(() => {
  inFlight = 0
  inFlightPeak.value = 0
  resolvers = []
  vi.clearAllMocks()
})

describe('runScopeRefresh concurrency bound (AC 18)', () => {
  it('never exceeds SCOPE_REFRESH_CONCURRENCY under a scope far larger than it', async () => {
    const { runScopeRefresh, SCOPE_REFRESH_CONCURRENCY } = await import('./scopeRefresh')
    const FEEDS = SCOPE_REFRESH_CONCURRENCY * 5

    const run = runScopeRefresh(mkPayload(FEEDS), { userId: 'u1' })

    // The peak is sampled continuously inside the mock, so it captures the true
    // maximum rather than a snapshot at one instant.
    await drain(run)

    expect(inFlightPeak.value).toBeGreaterThan(1)
    expect(inFlightPeak.value).toBeLessThanOrEqual(SCOPE_REFRESH_CONCURRENCY)
  })

  it('fetches every feed in scope exactly once despite the bound', async () => {
    // The bound must throttle, not DROP. A pool that silently skipped the
    // overflow would satisfy the assertion above perfectly.
    const { runScopeRefresh, SCOPE_REFRESH_CONCURRENCY } = await import('./scopeRefresh')
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    const FEEDS = SCOPE_REFRESH_CONCURRENCY * 3

    const run = runScopeRefresh(mkPayload(FEEDS), { userId: 'u1' })
    const result = (await drain(run)) as { feeds: number }

    expect(vi.mocked(fetchAndPersistFeed)).toHaveBeenCalledTimes(FEEDS)
    expect(result.feeds).toBe(FEEDS)
  })

  it('starts no more workers than there are feeds when the scope is smaller than the bound', async () => {
    const { runScopeRefresh, SCOPE_REFRESH_CONCURRENCY } = await import('./scopeRefresh')
    const FEEDS = 2
    expect(FEEDS).toBeLessThan(SCOPE_REFRESH_CONCURRENCY)

    const run = runScopeRefresh(mkPayload(FEEDS), { userId: 'u1' })
    await drain(run)

    expect(inFlightPeak.value).toBeLessThanOrEqual(FEEDS)
  })
})
