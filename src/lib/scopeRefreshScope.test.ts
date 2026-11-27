import type { Payload } from 'payload'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Which feeds a kick actually covers.
//
// This is the job's own backstop. The kick endpoint authorizes a named feed or
// folder before queueing, but `runScopeRefresh` resolves the scope again from
// the caller's OWN subscriptions — so a feed the user does not hold yields an
// empty scope and nothing is fetched, even if the job input names it. That
// second check is the one under test here, and it is the reason a forged or
// stale input cannot widen a kick's reach.
//
// WHAT THIS CANNOT OBSERVE. The payload double below is a MODEL of the
// subscription lookup, not the lookup: this repository has no test database, the
// double answers `find` from a fixed list WITHOUT evaluating the `where`, and
// access control never runs. So the scope asserted here is the one the job
// derived from those rows, not the one a real query would have returned.
// `node scripts/gate-kick-refresh.mjs` is the covering step: it kicks a real
// scope through the real server and reads which feeds were fetched.

const fetched: string[] = []

vi.mock('./pollFeeds', () => ({
  fetchAndPersistFeed: vi.fn(async (_p: unknown, feed: { id: string }) => {
    fetched.push(String(feed.id))
    return { status: 200, notModified: false, newItems: 0, throttled: false }
  }),
}))

// Two feeds in a folder, one ungrouped.
const SUBS = [
  { feed: 'feed-a', folder: 'folder-1' },
  { feed: 'feed-b', folder: 'folder-1' },
  { feed: 'feed-c', folder: null },
  // A duplicate subscription row for one feed, which the Set dedupe must
  // collapse — otherwise a feed in two rows would be fetched twice and the
  // per-feed claim would report the second attempt as throttled, turning a
  // healthy scope's outcome into a lie.
  { feed: 'feed-c', folder: null },
]

const mkPayload = (subs = SUBS) =>
  ({
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async () => ({ docs: subs }),
    findByID: async ({ id }: { id: string }) => ({ id, canonicalUrl: `${id}.invalid/f`, url: `https://${id}.invalid/f` }),
  }) as unknown as Payload

afterEach(() => {
  fetched.length = 0
  vi.clearAllMocks()
})

describe('runScopeRefresh scope resolution', () => {
  it('covers every subscribed feed when the kick names no scope', async () => {
    const { runScopeRefresh } = await import('./scopeRefresh')
    const result = await runScopeRefresh(mkPayload(), { userId: 'u1' })
    expect(fetched.sort()).toEqual(['feed-a', 'feed-b', 'feed-c'])
    expect(result.feeds).toBe(3)
  })

  it('deduplicates a feed the user holds more than one subscription row for', async () => {
    const { runScopeRefresh } = await import('./scopeRefresh')
    await runScopeRefresh(mkPayload(), { userId: 'u1' })
    expect(fetched.filter((f) => f === 'feed-c')).toHaveLength(1)
  })

  it('narrows to a single feed when the kick names one', async () => {
    const { runScopeRefresh } = await import('./scopeRefresh')
    await runScopeRefresh(mkPayload(), { userId: 'u1', feed: 'feed-b' })
    expect(fetched).toEqual(['feed-b'])
  })

  it('fetches NOTHING when the named feed is not one the user subscribes to', async () => {
    // The backstop. Even if the input names someone else's feed — a forged job,
    // or a subscription dropped between enqueue and run — the scope resolves
    // empty and no fetch happens.
    const { runScopeRefresh } = await import('./scopeRefresh')
    const result = await runScopeRefresh(mkPayload(), { userId: 'u1', feed: 'somebody-elses-feed' })
    expect(fetched).toEqual([])
    expect(result.feeds).toBe(0)
    // An empty scope is `ok`, not `all-throttled`: nothing was attempted, but
    // nothing failed or was denied either.
    expect(result.status).toBe('ok')
  })

  it('narrows to a folder when the kick names one', async () => {
    const { runScopeRefresh } = await import('./scopeRefresh')
    await runScopeRefresh(mkPayload(), { userId: 'u1', folder: 'folder-1' })
    expect(fetched.sort()).toEqual(['feed-a', 'feed-b'])
  })

  it('treats the __ungrouped__ sentinel as "folderless", not as a folder id', async () => {
    // The sentinel is a real trap: compared as an ordinary id it matches no
    // folder, so the kick would silently cover nothing and report `ok` — a
    // refresh that looks successful and fetched zero feeds.
    const { runScopeRefresh } = await import('./scopeRefresh')
    await runScopeRefresh(mkPayload(), { userId: 'u1', folder: '__ungrouped__' })
    expect(fetched).toEqual(['feed-c'])
  })

  it('prefers the named feed over a named folder when both are given', async () => {
    const { runScopeRefresh } = await import('./scopeRefresh')
    await runScopeRefresh(mkPayload(), { userId: 'u1', feed: 'feed-c', folder: 'folder-1' })
    expect(fetched).toEqual(['feed-c'])
  })
})

describe('a subscription whose feed no longer exists', () => {
  // THE DEFECT THIS PINS SHIPPED, and it put a permanent error under Refresh.
  //
  // `feedsInScope` resolves subscriptions at depth 0, so it yields bare ids and
  // cannot tell a live feed from a deleted one. Before `cascadeOnFeedDelete`
  // existed, deleting a feed in the admin left exactly that row behind — four of
  // them were in the dev database when this was written, and no hook will ever
  // reach the ones already in production. `findByID` throws NotFound for such a
  // row, the worker counted it as `failed`, and `aggregateOutcome` returns
  // 'failed' if ANY feed failed. So the reader saw "Could not reach some feeds"
  // on every unscoped tap, forever, with nothing actually wrong.
  //
  // The cascade does not close this — it stops NEW dangling rows and does nothing
  // about the ones already in production. THIS is what makes those harmless, and
  // a review is what found that the earlier "harmless" claim was false.
  const notFound = () => Object.assign(new Error('Not Found'), { status: 404, name: 'NotFound' })

  const mkPayloadWithDeadFeed = (deadIds: string[]) =>
    ({
      logger: { info: () => {}, warn: () => {}, error: () => {} },
      find: async () => ({ docs: SUBS }),
      findByID: async ({ id }: { id: string }) => {
        if (deadIds.includes(id)) throw notFound()
        return { id, canonicalUrl: `${id}.invalid/f`, url: `https://${id}.invalid/f` }
      },
    }) as unknown as Payload

  it('is skipped rather than reported as a feed we could not reach', async () => {
    const { runScopeRefresh } = await import('./scopeRefresh')
    const result = await runScopeRefresh(mkPayloadWithDeadFeed(['feed-b']), { userId: 'u1' })
    // The live feeds were still fetched, so this is a skip and not an abort.
    expect(fetched.sort()).toEqual(['feed-a', 'feed-c'])
    expect(result.status).toBe('ok')
  })

  it('still reports failure when the feed EXISTS and the fetch genuinely fails', async () => {
    // The control that stops the fix from swallowing real errors. Without it,
    // "skip anything that throws" passes the test above identically.
    const { fetchAndPersistFeed } = await import('./pollFeeds')
    vi.mocked(fetchAndPersistFeed).mockRejectedValueOnce(new Error('socket hang up'))
    const { runScopeRefresh } = await import('./scopeRefresh')
    const result = await runScopeRefresh(mkPayload(), { userId: 'u1' })
    expect(result.status).toBe('failed')
  })

  it('reports ok, not failed, when EVERY feed in scope is gone', async () => {
    // The shape a reader with one dangling subscription is in when they tap
    // Refresh on that feed: an empty scope. 'ok' is honest — nothing failed.
    const { runScopeRefresh } = await import('./scopeRefresh')
    const result = await runScopeRefresh(mkPayloadWithDeadFeed(['feed-a', 'feed-b', 'feed-c']), { userId: 'u1' })
    expect(fetched).toEqual([])
    expect(result.status).toBe('ok')
  })

  it('matches on the error SHAPE, so a 404 from somewhere else cannot pass as one', async () => {
    const { isNotFound } = await import('./scopeRefresh')
    expect(isNotFound(notFound())).toBe(true)
    // A fetch-layer 404 is not Payload saying the document is missing, and
    // treating it as one would silence a feed whose URL really did 404.
    expect(isNotFound(Object.assign(new Error('404'), { status: 404, name: 'HTTPError' }))).toBe(false)
    expect(isNotFound(Object.assign(new Error('boom'), { status: 500, name: 'NotFound' }))).toBe(false)
    expect(isNotFound(new Error('plain'))).toBe(false)
    expect(isNotFound(null)).toBe(false)
    expect(isNotFound(undefined)).toBe(false)
  })
})
