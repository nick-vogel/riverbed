import type { Payload } from 'payload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// What a DENIED per-feed claim does to the scheduled cycle's bookkeeping
// (phase 3 plan, Step 3).
//
// WHY THIS FILE EXISTS. Moving the claim inside `fetchAndPersistFeed` means the
// scheduled cycle can now be told "someone else just fetched this". That result
// is neither a success nor a failure, and `runPollCycle` had no third bucket —
// so the plausible implementations both ship a real defect:
//
//   * counting it as a failure inflates `consecutiveFailures` and backs a
//     perfectly healthy feed off toward the daily cap;
//   * advancing `nextDueAt` skips the feed's real poll, so a feed that keeps
//     losing the claim race silently stops being polled.
//
// Both are silent in production. These assertions are what make them loud.
//
// WHAT THIS CANNOT OBSERVE. The payload double below is a MODEL of the
// collections, not the collections: this repository has no test database, so the
// bookkeeping asserted here is what the double recorded, not what a poll cycle
// would leave on disk. `node scripts/gate-poll.mjs` is the covering step: it runs
// real cycles against the real server and reads the feed docs back.

const claimResults: boolean[] = []
vi.mock('./feedClaim', () => ({
  CLAIM_WINDOW_SECONDS: 60,
  claimFeedForFetch: vi.fn(async () => claimResults.shift() ?? true),
  releaseFeedClaim: vi.fn(async () => {}),
}))

vi.mock('./feedFetcher', () => ({
  fetchFeed: vi.fn(async () => ({ status: 200, notModified: false, items: [] })),
}))

vi.mock('./faviconResolver', () => ({
  revalidateDueDomains: vi.fn(async () => 0),
  resolveMissingFavicons: vi.fn(async () => 0),
}))

/**
 * A payload stand-in whose `update` APPLIES the write to the feed document, the
 * way Payload's does, so a feed's bookkeeping can be read back off the row a
 * later cycle would load rather than off the call that wrote it.
 *
 * `updates` remains for the one case that turns on a write to a collection this
 * store holds no documents for.
 *
 * WHAT THIS CANNOT OBSERVE. No test database, so the merge is a MODEL of Mongo's.
 * `scripts/gate-poll.mjs` is the end-to-end proof.
 */
const mkPayload = (feeds: Array<Record<string, unknown>>) => {
  const updates: Array<{ collection: string; id: unknown; data: Record<string, unknown> }> = []
  const payload = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async ({ collection }: { collection: string }) => {
      if (collection === 'subscriptions') return { docs: feeds.map((f) => ({ feed: f.id })) }
      if (collection === 'feeds') return { docs: feeds }
      return { docs: [] }
    },
    update: async (args: { collection: string; id: unknown; data: Record<string, unknown> }) => {
      updates.push(args)
      if (args.collection === 'feeds') {
        const doc = feeds.find((feed) => feed.id === args.id)
        if (doc) Object.assign(doc, args.data)
      }
      return { id: args.id }
    },
    create: async () => ({ id: 'x' }),
  }
  return { payload: payload as unknown as Payload, updates, feed: (id: string) => feeds.find((f) => f.id === id) }
}

beforeEach(() => {
  claimResults.length = 0
})
afterEach(() => {
  vi.clearAllMocks()
})

describe('runPollCycle with a denied feed claim', () => {
  it('counts a throttled feed in its own bucket, not as fetched or failed', async () => {
    const { runPollCycle } = await import('./pollFeeds')
    claimResults.push(false)

    const { payload } = mkPayload([{ id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 0 }])
    const summary = await runPollCycle(payload)

    expect(summary.throttled).toBe(1)
    expect(summary.failed).toBe(0)
    expect(summary.fetched).toBe(0)
    expect(summary.notModified).toBe(0)
  })

  it('leaves the throttled feed row exactly as it found it', async () => {
    // Both defects at once, read off the row a later cycle loads. The feed
    // carries a non-zero failure count and a due stamp in the past: a naive
    // "failures = 0 on no-error" path would reset the count, and an advanced
    // `nextDueAt` would skip this feed's real poll.
    const { runPollCycle } = await import('./pollFeeds')
    claimResults.push(false)

    const DUE = '2026-08-01T00:00:00.000Z'
    const { payload, feed } = mkPayload([
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 2, nextDueAt: DUE },
    ])
    await runPollCycle(payload)

    expect(feed('f1')).toEqual({
      id: 'f1',
      canonicalUrl: 'a.test/f',
      url: 'https://a.test/f',
      consecutiveFailures: 2,
      nextDueAt: DUE,
    })
  })

  it('still polls the other feeds in the cycle when one is throttled', async () => {
    const { runPollCycle } = await import('./pollFeeds')
    claimResults.push(false, true)

    const DUE = '2026-08-01T00:00:00.000Z'
    const { payload, feed } = mkPayload([
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 0, nextDueAt: DUE },
      { id: 'f2', canonicalUrl: 'b.test/f', url: 'https://b.test/f', consecutiveFailures: 0, nextDueAt: DUE },
    ])
    const summary = await runPollCycle(payload)

    expect(summary.throttled).toBe(1)
    expect(summary.fetched).toBe(1)
    // Exactly one feed's bookkeeping advanced: the one that actually fetched.
    expect(feed('f1')?.nextDueAt).toBe(DUE)
    expect(feed('f2')?.nextDueAt).not.toBe(DUE)
    expect(Date.parse(String(feed('f2')?.nextDueAt))).toBeGreaterThan(Date.now())
  })

  it('marks the result throttled and performs no fetch when the claim is denied', async () => {
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    const { fetchFeed } = await import('./feedFetcher')
    claimResults.push(false)

    const { payload, updates } = mkPayload([])
    const result = await fetchAndPersistFeed(
      payload,
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f' },
      'manual',
    )

    expect(result.throttled).toBe(true)
    expect(result.error).toBeUndefined()
    // No outbound fetch, and no observation write either — a denied claim must
    // not move `lastManualRefreshAt`, or it would look like a refresh happened.
    expect(vi.mocked(fetchFeed)).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
  })
})

// The favicon phase runs AFTER the feed loop closes, so nothing in the loop's own
// assertions reaches it.
//
// WHY THIS BLOCK EXISTS. The only test that ever proved `runPollCycle` calls these
// two lived in `pollJobRecovery.test.ts`, and it proved it incidentally: it reached
// in to check the `heartbeat` option each call was given, which meant the call had
// to have happened. That file's heartbeat cases were deleted when Payload's own
// processing lease replaced the hand-rolled one, and the coverage went with them.
// Both functions are mocked in four `pollFeeds*.test.ts` files and were asserted in
// none of them, so deleting the two lines from `runPollCycle` left the whole suite,
// the typecheck and CI green.
//
// The cost of that is silent and slow: every feed imported by OPML without a
// favicon, which is exactly what `resolveMissingFavicons` exists to self-heal,
// stays domain-less forever, and no stale domain icon is ever revalidated.
describe('runPollCycle trailing favicon phase', () => {
  it('revalidates due domains and backfills missing favicons after the feed loop', async () => {
    const { runPollCycle } = await import('./pollFeeds')
    const { revalidateDueDomains, resolveMissingFavicons } = await import('./faviconResolver')

    const { payload } = mkPayload([
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 0 },
    ])
    const summary = await runPollCycle(payload)

    // Anti-vacuity: the cycle really ran a feed, so "the phase after the loop" is
    // a phase that had a loop in front of it.
    expect(summary.fetched).toBe(1)

    expect(vi.mocked(revalidateDueDomains)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(resolveMissingFavicons)).toHaveBeenCalledTimes(1)
  })

  it('SKIPS the favicon phase entirely when nobody is subscribed to anything', async () => {
    // Pinning the early return rather than the behaviour I first assumed. The
    // guard is `subscribedFeedIds.length === 0`, and it sits ABOVE the favicon
    // phase, so a cycle with no subscriptions anywhere does no favicon work at
    // all. That is correct (there is no feed whose icon could need resolving),
    // but it is not obvious from reading the end of the function, and moving the
    // favicon phase above that return would change behaviour silently.
    const { runPollCycle } = await import('./pollFeeds')
    const { revalidateDueDomains, resolveMissingFavicons } = await import('./faviconResolver')

    const { payload } = mkPayload([])
    const summary = await runPollCycle(payload)

    expect(summary.due).toBe(0)
    expect(vi.mocked(revalidateDueDomains)).not.toHaveBeenCalled()
    expect(vi.mocked(resolveMissingFavicons)).not.toHaveBeenCalled()
  })
})
