import type { Payload } from 'payload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// AC 11, the behavioural half. `scopeRefresh.test.ts` proves the COLLAPSE rule
// treats a skipped feed correctly; this file proves the fetch never happens at
// all. Both are needed: an implementation that fetched the feed and then
// discarded the result would satisfy every aggregation assertion while still
// spending one of the day's Reddit requests on every Refresh tap.

vi.mock('./pollFeeds', () => ({
  fetchAndPersistFeed: vi.fn(async () => ({
    status: 200,
    notModified: false,
    newItems: 1,
    throttled: false,
    rateLimited: false,
  })),
}))

vi.mock('./newItemsProbe', () => ({}))

// Feeds keyed by id, so one scope can mix Reddit and non-Reddit.
const FEEDS: Record<string, string> = {
  'reddit-1': 'https://www.reddit.com/r/rust/top/.rss?t=day',
  'reddit-2': 'https://old.reddit.com/r/programming/top/.rss?t=day',
  'plain-1': 'https://example.com/rss',
}

const mkPayload = (ids: string[]) =>
  ({
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async () => ({ docs: ids.map((id) => ({ feed: id, folder: null })) }),
    findByID: async ({ id }: { id: string }) => ({
      id,
      url: FEEDS[id],
      canonicalUrl: FEEDS[id],
    }),
  }) as unknown as Payload

let runScopeRefresh: typeof import('./scopeRefresh').runScopeRefresh
let fetchAndPersistFeed: typeof import('./pollFeeds').fetchAndPersistFeed

beforeEach(async () => {
  ;({ runScopeRefresh } = await import('./scopeRefresh'))
  ;({ fetchAndPersistFeed } = await import('./pollFeeds'))
  vi.mocked(fetchAndPersistFeed).mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('runScopeRefresh excludes the Reddit host class', () => {
  it('makes no fetch for a Reddit-only scope', async () => {
    const result = await runScopeRefresh(
      mkPayload(['reddit-1', 'reddit-2']),
      { userId: 'u1' },
    )

    expect(vi.mocked(fetchAndPersistFeed)).not.toHaveBeenCalled()
    // Not a failure. The feeds are working exactly as designed.
    expect(result.status).toBe('ok')
  })

  it('still fetches the non-Reddit feeds in a mixed scope', async () => {
    const result = await runScopeRefresh(
      mkPayload(['reddit-1', 'plain-1']),
      { userId: 'u1' },
    )

    expect(vi.mocked(fetchAndPersistFeed)).toHaveBeenCalledTimes(1)
    // Anti-vacuity: it fetched the RIGHT one. A test counting calls alone would
    // pass if the exclusion were inverted.
    const [, feedArg] = vi.mocked(fetchAndPersistFeed).mock.calls[0]
    expect((feedArg as { id: string }).id).toBe('plain-1')
    expect(result.status).toBe('ok')
  })

  it('counts the skipped feed in the scope size', async () => {
    // The feed is excluded from FETCHING, not from the user's scope. Phase 3
    // needs it in the count to tell the user what happened to it.
    const result = await runScopeRefresh(
      mkPayload(['reddit-1', 'plain-1']),
      { userId: 'u1' },
    )
    expect(result.feeds).toBe(2)
  })
})
