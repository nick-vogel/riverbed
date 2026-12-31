import { beforeEach, describe, expect, it, vi } from 'vitest'

import { countingPayload, oneItem } from '../test/countingPayload'
import { fetchFeed } from './feedFetcher'
import { runPollCycle } from './pollFeeds'
import { runScopeRefresh } from './scopeRefresh'
import { storeFeedItem } from './storeFeedItem'

// What a poll and a manual refresh read, with the real Payload over the in-memory
// database of `test/countingPayload.ts`. A poll ignores what each of its writes answers,
// so none of them loads the feed or the domain behind the row.
//
// WHAT THIS CANNOT OBSERVE. `test/countingPayload.ts` lists the limits of the database.
// Against a real Mongo, `node scripts/gate-poll.mjs` runs the poll and
// `node scripts/gate-kick-refresh.mjs` runs the manual refresh.

vi.mock('./feedClaim', () => ({ claimFeedForFetch: vi.fn(async () => true) }))
vi.mock('./feedFetcher', () => ({ fetchFeed: vi.fn() }))
vi.mock('./faviconResolver', () => ({
  revalidateDueDomains: vi.fn(async () => 0),
  resolveMissingFavicons: vi.fn(async () => 0),
}))

const NEW_ITEM = { guidHash: 'h2', title: 'A new article', url: 'https://example.com/b' }

let db: Awaited<ReturnType<typeof countingPayload>>
const newItems = () => db.rows.items.filter((row) => row.guidHash === 'h2')

beforeEach(async () => {
  db = await countingPayload(oneItem())
  vi.mocked(fetchFeed).mockResolvedValue({ status: 200, notModified: false, items: [NEW_ITEM] } as never)
})

describe('what a poll reads', () => {
  it('stores an item without reading anything back', async () => {
    expect(await storeFeedItem(db.payload, { id: 'f1', canonicalUrl: 'https://example.com/rss' }, NEW_ITEM as never)).toBe('created')

    expect(newItems()).toEqual([expect.objectContaining({ feed: 'f1', title: 'A new article' })])
    expect(db.reads()).toEqual([])
  })

  it('loads no domain in a whole cycle, and reads the feed only to select and update it', async () => {
    const summary = await runPollCycle(db.payload)

    expect(summary).toMatchObject({ due: 1, fetched: 1, failed: 0, newItems: 1 })
    expect(newItems()).toHaveLength(1)
    // The domain is a reference on the feed, and it is still there after two updates.
    expect(db.rows.feeds).toEqual([
      expect.objectContaining({ domain: 'd1', lastStatus: 200, nextDueAt: expect.any(String) }),
    ])
    expect(db.reads()).not.toContain('find domains')
    expect(db.reads().filter((read) => read === 'find feeds')).toHaveLength(3)
  })
})

describe('what a refresh reads', () => {
  it('reads each feed by itself and loads no domain', async () => {
    db.rows.feeds.push({
      id: 'f2',
      title: 'Second Feed',
      url: 'https://second.example/rss',
      canonicalUrl: 'https://second.example/rss',
      domain: 'd1',
      consecutiveFailures: 0,
    })
    db.rows.subscriptions.push({ id: 'sub2', user: 'follower', feed: 'f2' })
    vi.mocked(fetchFeed).mockResolvedValue({ status: 304, notModified: true, items: [] } as never)

    expect(await runScopeRefresh(db.payload, { userId: 'follower' })).toEqual({ status: 'ok', feeds: 2, newItems: 0 })

    expect(db.rows.feeds).toEqual([
      expect.objectContaining({ domain: 'd1', lastManualRefreshAt: expect.any(String) }),
      expect.objectContaining({ domain: 'd1', lastManualRefreshAt: expect.any(String) }),
    ])
    // Two for each feed: the refresh reads it, and the write of the result reads it again.
    expect(db.reads().sort()).toEqual(['find feeds', 'find feeds', 'find feeds', 'find feeds', 'find subscriptions'])
  })
})
