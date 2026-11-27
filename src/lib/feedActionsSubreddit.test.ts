import type { Payload, PayloadRequest } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { User } from '../payload-types'

import { resolveFeedFavicon } from './faviconResolver'
import { addFeedForUser } from './feedActions'
import { fetchAndDiscover, fetchFeed } from './feedFetcher'
import { SUBREDDIT_SEED_FLOOR_HOURS } from './feedSeedLimit'
import { subredditPlaceholderTitle } from './redditCanonical'

// AC 17: ADDING A SUBREDDIT NEVER CONTACTS REDDIT.
//
// Kept in its own file rather than bolted onto `feedActions.test.ts` because
// this one needs a very different fake payload: it has to observe what was
// written, and to distinguish a NEW feed doc from a REUSED one. (The original
// reason given here was that the other file is "about the HEARTBEAT contract".
// That contract is gone, along with the heartbeat, but the fixture argument was
// always the load-bearing half and it still holds.)
//
// The network half is stubbed. See the `beforeEach` below for what arms it.
vi.mock('./feedFetcher', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./feedFetcher')>()),
  fetchFeed: vi.fn(),
  fetchAndDiscover: vi.fn(),
}))
vi.mock('./faviconResolver', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./faviconResolver')>()),
  resolveFeedFavicon: vi.fn(async () => {}),
}))

const SUBREDDIT_URL = 'https://www.reddit.com/r/RustJerk/'
const CANONICAL = 'https://www.reddit.com/r/rustjerk/top/.rss?t=day'
const PLACEHOLDER = 'r/rustjerk'

const user = { id: 'user-1' } as unknown as User
const req = {} as PayloadRequest

type Written = {
  feeds: Record<string, unknown>[]
  items: Record<string, unknown>[]
  subscriptions: Record<string, unknown>[]
}

/**
 * A payload fake that records every write and can be told to present an
 * EXISTING feed doc, which is what separates the new-doc case from the
 * reused-doc case.
 *
 * `itemsInPool` is what a `find` on `items` returns. It matters because the
 * ordinary (non-subreddit) floor is computed from that pool, and the whole
 * point of the subreddit branch is that it must not consult it.
 */
const mkPayload = (
  written: Written,
  opts: { existingFeed?: Record<string, unknown> | null; itemsInPool?: { publishedAt: string }[] } = {},
): Payload =>
  ({
    find: async ({ collection }: { collection: string }) => {
      if (collection === 'feeds') {
        return opts.existingFeed ? { docs: [opts.existingFeed], totalDocs: 1 } : { docs: [], totalDocs: 0 }
      }
      if (collection === 'items') {
        return { docs: opts.itemsInPool ?? [], totalDocs: (opts.itemsInPool ?? []).length }
      }
      return { docs: [], totalDocs: 0 }
    },
    create: async ({ collection, data }: { collection: string; data: Record<string, unknown> }) => {
      if (collection === 'feeds') written.feeds.push(data)
      if (collection === 'items') written.items.push(data)
      if (collection === 'subscriptions') written.subscriptions.push(data)
      return { id: `${collection}-1`, ...data }
    },
  }) as unknown as Payload

const blank = (): Written => ({ feeds: [], items: [], subscriptions: [] })

// LEFT UNCONFIGURED on purpose, and that is what makes the stub an assertion: an
// unconfigured `fetchFeed` returns `undefined`, so an add path that contacts
// reddit.com explodes on the next line rather than quietly passing. Do not give
// the mock a default return value.
beforeEach(() => {
  vi.mocked(fetchFeed).mockReset()
  vi.mocked(fetchAndDiscover).mockReset()
  vi.mocked(resolveFeedFavicon).mockReset().mockResolvedValue(undefined as never)
})

// The zero-fetch rule itself belongs to `feedActions.test.ts` ("makes NO fetch
// at all for a subreddit add (AC 17)"). What this file adds is what the add
// WRITES when no request was made, plus the repeat case below.
describe('a subreddit add makes no request', () => {
  it('adds two subreddits back to back with no network at all', async () => {
    const w = blank()
    await addFeedForUser(mkPayload(w), req, user, 'https://www.reddit.com/r/rust/', 25)
    await addFeedForUser(mkPayload(w), req, user, 'https://www.reddit.com/r/golang/', 25)

    // The plan asks for "well under the 60s Reddit budget". The honest form of
    // that assertion is not a stopwatch, which measures the test runner: it is
    // that the budget is never ENTERED, because no request is made. A wall-clock
    // assertion here would pass just as happily on a build that made two
    // requests quickly.
    expect(vi.mocked(fetchFeed)).not.toHaveBeenCalled()
    expect(w.feeds).toHaveLength(2)
  })
})

describe('what a subreddit add writes', () => {
  it('sets the placeholder title on feeds.title, through the shared helper', async () => {
    const w = blank()

    await addFeedForUser(mkPayload(w), req, user, SUBREDDIT_URL, 25)

    expect(w.feeds).toHaveLength(1)
    expect(w.feeds[0].title).toBe(PLACEHOLDER)
    // Pinned to the helper, not just to the literal, so the add path and the
    // poll path cannot drift onto two spellings.
    expect(w.feeds[0].title).toBe(subredditPlaceholderTitle('rustjerk'))
  })

  // `Subscriptions.title` is the per-user rename override. Writing the
  // placeholder there would pin the lowercased name permanently for that user
  // and defeat the self-correction entirely, since the poll only ever touches
  // `feeds.title`.
  it('leaves Subscriptions.title unset', async () => {
    const w = blank()

    await addFeedForUser(mkPayload(w), req, user, SUBREDDIT_URL, 25)

    expect(w.subscriptions).toHaveLength(1)
    expect(w.subscriptions[0].title).toBeUndefined()
  })

  it('canonicalizes both url fields even though nothing was fetched', async () => {
    const w = blank()

    await addFeedForUser(mkPayload(w), req, user, SUBREDDIT_URL, 25)

    expect(w.feeds[0].url).toBe(CANONICAL)
    expect(w.feeds[0].canonicalUrl).toBe(CANONICAL)
  })

  // THE HALF-APPLIED-BRANCH DETECTOR. Skipping only the two fetch calls while
  // leaving the seven `fetched.*` reads in the create would throw; leaving them
  // in but defaulted would write invented observations. Either way this fails.
  it('leaves every fetch-derived observation unset', async () => {
    const w = blank()

    await addFeedForUser(mkPayload(w), req, user, SUBREDDIT_URL, 25)

    for (const field of ['description', 'siteUrl', 'resolvedUrl', 'etag', 'lastModified', 'lastStatus']) {
      expect(w.feeds[0][field], `${field} must not be invented for a fetch that never happened`).toBeUndefined()
    }
    // `lastPolledAt` is the scheduled poller's bookkeeping and the cron-liveness
    // gate reads it. Claiming a poll that never happened would be read as
    // evidence of one.
    expect(w.feeds[0].lastPolledAt).toBeUndefined()
  })

  it('seeds ZERO items, leaving the first fill to the scheduled poll', async () => {
    const w = blank()

    await addFeedForUser(mkPayload(w), req, user, SUBREDDIT_URL, 25)

    expect(w.items).toHaveLength(0)
  })

  it('is due immediately, so the next cron fills it', async () => {
    const w = blank()
    const before = Date.now()

    await addFeedForUser(mkPayload(w), req, user, SUBREDDIT_URL, 25)

    const due = Date.parse(String(w.feeds[0].nextDueAt))
    expect(due).toBeGreaterThanOrEqual(before - 1000)
    expect(due).toBeLessThanOrEqual(Date.now() + 1000)
  })
})

describe('the seededFrom floor', () => {
  const floorOf = (w: Written) => Date.parse(String(w.subscriptions[0].seededFrom))

  it('sits exactly SUBREDDIT_SEED_FLOOR_HOURS before the add', async () => {
    const w = blank()
    const before = Date.now()

    await addFeedForUser(mkPayload(w), req, user, SUBREDDIT_URL, 25)

    const expected = before - SUBREDDIT_SEED_FLOOR_HOURS * 60 * 60 * 1000
    expect(Math.abs(floorOf(w) - expected)).toBeLessThan(5000)
  })

  // THE "READS EMPTY FOR A DAY" GUARD, and the one the plan says exists because
  // that defect passed every other assertion in review.
  //
  // `top/.rss?t=day` returns entries dated across the PREVIOUS 24 hours. A floor
  // at or after the add instant hides every one of them, so the feed reads empty
  // until tomorrow and the add looks broken.
  it('sits BELOW the oldest entry a top?t=day fill can return', async () => {
    const w = blank()
    const addedAt = Date.now()

    await addFeedForUser(mkPayload(w), req, user, SUBREDDIT_URL, 25)

    const oldestPossibleEntry = addedAt - 24 * 60 * 60 * 1000
    expect(floorOf(w)).toBeLessThan(oldestPossibleEntry)
  })

  // THE "MONTHS OF UNREAD ON A RE-ADD" GUARD, the opposite direction.
  //
  // Reachable rather than theoretical: Phase 2's collision report has Nick
  // unsubscribe a doc, and a later re-add lands on a months-old one. The floor
  // filters the shared `items` collection, not the fetch, and a subreddit doc
  // accrues roughly 25 items a day forever.
  it('sits ABOVE a reused doc accumulated pool, so a re-add is not flooded', async () => {
    const w = blank()
    const monthsOld = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()
    const existingFeed = { id: 'feeds-1', url: CANONICAL, canonicalUrl: CANONICAL, title: 'r/rustjerk', domain: 'd1' }

    await addFeedForUser(
      mkPayload(w, { existingFeed, itemsInPool: Array.from({ length: 500 }, () => ({ publishedAt: monthsOld })) }),
      req,
      user,
      SUBREDDIT_URL,
      25,
    )

    // No new feed doc: this really is the reused path, which is the one the
    // floor computation reaches by sitting outside the new-doc branch.
    expect(w.feeds).toHaveLength(0)
    expect(floorOf(w)).toBeGreaterThan(Date.parse(monthsOld))
    // And it is still the fixed window, NOT a floor derived from that pool.
    // A pool-derived floor here would be `monthsOld` itself.
    expect(Math.abs(floorOf(w) - (Date.now() - SUBREDDIT_SEED_FLOOR_HOURS * 60 * 60 * 1000))).toBeLessThan(5000)
  })

  // The floor must never come back null for a subreddit. Null means "no floor",
  // which on a reused doc is the flood case above in its worst form.
  it('is never null for a subreddit, even with an empty item pool', async () => {
    const w = blank()

    await addFeedForUser(mkPayload(w, { itemsInPool: [] }), req, user, SUBREDDIT_URL, 25)

    expect(w.subscriptions[0].seededFrom).toEqual(expect.any(String))
  })
})

describe('a non-subreddit add is untouched by any of this', () => {
  const okFeed = () => ({
    status: 200,
    notModified: false,
    items: [
      { guidHash: 'h1', guid: 'g1', url: 'https://example.com/1', title: 'One', publishedAt: '2026-07-20T00:00:00.000Z' },
    ],
    feedTitle: 'A feed',
    siteUrl: 'https://example.com',
    resolvedUrl: 'https://example.com/rss',
    etag: 'W/"abc"',
  })

  it('still fetches, still seeds items, and still records its observations', async () => {
    const w = blank()
    vi.mocked(fetchFeed).mockResolvedValue(okFeed())

    await addFeedForUser(mkPayload(w), req, user, 'https://example.com/rss', 25)

    expect(vi.mocked(fetchFeed)).toHaveBeenCalledTimes(1)
    expect(w.feeds[0].title).toBe('A feed')
    expect(w.feeds[0].siteUrl).toBe('https://example.com')
    expect(w.feeds[0].lastStatus).toBe(200)
    expect(w.feeds[0].lastPolledAt).toEqual(expect.any(String))
    expect(w.items).toHaveLength(1)
  })

})
