import type { Payload } from 'payload'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Imported to be ASSERTED ON, not called: the manual test checks that the claim
// the production code reached was this file's mock rather than the real,
// Mongo-backed one. See KICK_FEEDS' note for what that guards.
import { claimFeedForFetch } from './feedClaim'

// AC 9a: THE WRITE HALF OF `createdByJob`, driven through the REAL write paths.
//
// WHY THIS FILE EXISTS. Every other assertion in this phase seeds `createdByJob`
// by hand before exercising the probe. An implementation that has the field, the
// index and the exclusion clause but never threads the job id would leave every
// item in production untagged — and every one of those hand-seeded ACs would
// still be green. The mechanism would be a no-op and nothing would say so.
//
// So these two tests seed NOTHING. They call `runPollCycle` and `runScopeRefresh`
// with a job id and read back what the production code actually handed to
// `payload.create`.
//
// THE ASSERTION TIER IS A CALL-ARGUMENT ASSERTION, not a read-back. The existing
// pollFeeds harness (`mkPayload` in `pollFeedsThrottle.test.ts`) stubs `create` as
// `async () => ({ id: 'x' })`: it discards its arguments and stores nothing, so
// "read the persisted doc back" is not executable there, and standing up a
// Mongo-backed integration harness this repo does not have would be a far larger
// change than the defect warrants. The harness below is modelled on `mkPayload`
// but RECORDS every create. It is deliberately NOT a shared extraction of
// `mkPayload`: four other `pollFeeds*.test.ts` files depend on that one, and the
// churn of moving it buys nothing here.

vi.mock('./feedClaim', () => ({
  CLAIM_WINDOW_SECONDS: 60,
  claimFeedForFetch: vi.fn(async () => true),
  releaseFeedClaim: vi.fn(async () => {}),
}))

// Two items per feed, so "every create carried the tag" is a statement about more
// than one row and a loop that tagged only its first pass would be caught.
vi.mock('./feedFetcher', () => ({
  fetchFeed: vi.fn(async () => ({
    status: 200,
    notModified: false,
    items: [
      { guidHash: 'h1', guid: 'g1', url: 'https://a.test/1', title: 'One', publishedAt: '2026-08-20T00:00:00.000Z' },
      { guidHash: 'h2', guid: 'g2', url: 'https://a.test/2', title: 'Two', publishedAt: '2026-08-21T00:00:00.000Z' },
    ],
  })),
}))

vi.mock('./faviconResolver', () => ({
  revalidateDueDomains: vi.fn(async () => 0),
  resolveMissingFavicons: vi.fn(async () => 0),
}))

const ITEMS_PER_FEED = 2

const mkRecordingPayload = (feeds: Array<Record<string, unknown>>) => {
  const creates: Array<{ collection: string; data: Record<string, unknown> }> = []
  const payload = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async ({ collection }: { collection: string }) => {
      // `runPollCycle` reads `{ feed }`; `feedsInScope` reads `{ feed, folder }`.
      // One shape serves both, with every subscription unfoldered so an unscoped
      // kick covers the lot.
      if (collection === 'subscriptions') return { docs: feeds.map((f) => ({ feed: f.id, folder: null })) }
      if (collection === 'feeds') return { docs: feeds }
      return { docs: [] }
    },
    findByID: async ({ id }: { id: unknown }) => feeds.find((f) => String(f.id) === String(id)),
    update: async ({ id }: { id: unknown }) => ({ id }),
    create: async ({ collection, data }: { collection: string; data: Record<string, unknown> }) => {
      creates.push({ collection, data })
      return { id: 'created-1' }
    },
  }
  const itemCreates = () => creates.filter((c) => c.collection === 'items').map((c) => c.data)
  return { payload: payload as unknown as Payload, creates, itemCreates }
}

// Non-Reddit hosts throughout: `runScopeRefresh` excludes the Reddit host class
// from the manual path entirely (AC 11), so a Reddit URL here would persist
// nothing and the manual assertion would pass vacuously against zero creates.
const FEEDS = [
  { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 0 },
  { id: 'f2', canonicalUrl: 'b.test/f', url: 'https://b.test/f', consecutiveFailures: 0 },
]

/**
 * ⚠ ONE FEED, DELIBERATELY, AND THE SCHEDULED TEST'S TWO ARE NOT A TYPO.
 *
 * `fetchAndPersistFeed` reaches the claim through a DYNAMIC
 * `await import('./feedClaim')`, and `runScopeRefresh` drives its feeds through a
 * concurrent worker pool — so a two-feed kick puts two of those imports in flight
 * at the same instant. Measured on vitest 4.1.10: ONE OF THE TWO RACING IMPORTERS
 * GETS THE REAL MODULE rather than the factory above. The real module opens a
 * MongoClient against the dev database, so the second feed's outcome is then
 * decided by whatever rows `feedFetchClaims` happens to be holding: a leftover row
 * denies the claim and the feed is skipped as "fetched within the claim window".
 * That failed 10 runs out of 10 with a stale row present and passed once the row
 * TTL'd out, which is the worst shape a test can have.
 *
 * `runPollCycle` is a sequential `for` loop, so its imports never overlap and its
 * two feeds are safe.
 *
 * One feed means one import, no race, no database. The assertion loses nothing:
 * what it proves is that `runScopeRefresh` hands its job id down to
 * `fetchAndPersistFeed`, and the two items this feed carries already exercise the
 * per-item create loop. A second feed would repeat the same call, not test a new
 * one.
 */
const KICK_FEEDS = [FEEDS[0]]

afterEach(() => {
  vi.clearAllMocks()
})

describe('createdByJob provenance on the scheduled path', () => {
  it('tags EVERY item the cycle persists with the running job id', async () => {
    const { runPollCycle } = await import('./pollFeeds')

    const { payload, itemCreates } = mkRecordingPayload(FEEDS)
    const summary = await runPollCycle(payload, 'job-cycle-1')

    // Anti-vacuity: the cycle really fetched both feeds and really wrote items,
    // so "every create carried the tag" is a claim about four real rows rather
    // than about an empty list.
    expect(summary.fetched).toBe(FEEDS.length)
    const items = itemCreates()
    expect(items).toHaveLength(FEEDS.length * ITEMS_PER_FEED)

    for (const data of items) {
      expect(data.createdByJob).toBe('job-cycle-1')
    }
  })
})

describe('createdByJob provenance on the manual kick path', () => {
  it('tags EVERY item the kick persists with the running job id', async () => {
    const { runScopeRefresh } = await import('./scopeRefresh')

    const { payload, itemCreates } = mkRecordingPayload(KICK_FEEDS)
    const result = await runScopeRefresh(payload, { userId: 'user-1' }, 'job-kick-1')

    // The MOCKED claim answered every feed in this kick. Asserted rather than
    // assumed, because the failure mode it guards is silent: if the dynamic
    // import ever hands `fetchAndPersistFeed` the real `feedClaim` (see
    // KICK_FEEDS' note), this test starts consulting the dev database and its
    // result depends on rows another run left behind. A zero-call mock turns that
    // into a loud failure here instead of an intermittent one below.
    expect(vi.isMockFunction(claimFeedForFetch)).toBe(true)
    expect(vi.mocked(claimFeedForFetch)).toHaveBeenCalledTimes(KICK_FEEDS.length)

    // Anti-vacuity, same reasoning as above: the kick covered the feed and
    // brought back new items.
    expect(result.feeds).toBe(KICK_FEEDS.length)
    expect(result.newItems).toBe(KICK_FEEDS.length * ITEMS_PER_FEED)
    const items = itemCreates()
    expect(items).toHaveLength(KICK_FEEDS.length * ITEMS_PER_FEED)

    for (const data of items) {
      expect(data.createdByJob).toBe('job-kick-1')
    }
  })
})
