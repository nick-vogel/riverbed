import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Domain, Feed } from '@/payload-types'

import {
  resolveFeedFavicon,
  resolveMissingFavicons,
  revalidateDomain,
  revalidateDueDomains,
} from './faviconResolver'

// AC 10's favicon carve-out. Two separate properties, and the second is the one
// that bites hardest:
//
//   1. no favicon request ever goes to a reddit.com host;
//   2. a Reddit feed does not OCCUPY a bounded selection slot.
//
// (2) is why the exclusion happens at the selection query rather than after
// selection. `resolveMissingFavicons` takes BACKFILL_K = 20 domain-less
// subscribed feeds; a Reddit feed never resolves a favicon, so it stays
// domain-less forever. Selected-then-skipped, twenty subreddits would fill the
// window permanently and NO other feed in the install would ever be backfilled
// again. `revalidateDueDomains` has the same shape at REVALIDATE_K = 5, sorted
// oldest-first, where a skipped domain's `fetchedAt` never advances and it stays
// the oldest forever.
//
// WHAT THIS CANNOT OBSERVE. The Payload stand-in below is a MODEL of the
// collections, not the collections: this repository has no test database, and the
// double answers `find` from fixed fixtures WITHOUT evaluating the `where` the
// resolver builds. So the exclusion is observed here as which feeds the resolver
// went on to act on, never as which rows Mongo would hand back.
// `node scripts/gate-favicons.mjs` is the covering step: it resolves and stores a
// real favicon through the real server.

const fetchBinary = vi.fn()
const fetchPageHtml = vi.fn()

vi.mock('./feedFetcher', () => ({
  FAVICON_TIMEOUT_MS: 3_000,
  fetchBinary: (...args: unknown[]) => fetchBinary(...args),
  fetchPageHtml: (...args: unknown[]) => fetchPageHtml(...args),
}))

type Doc = Record<string, unknown>

const mkPayload = (opts: {
  feeds?: Doc[]
  domains?: Doc[]
  counts?: Record<string, number>
}) => {
  const updates: Doc[] = []
  const payload = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    count: async ({ collection }: { collection: string }) => ({
      totalDocs: opts.counts?.[collection] ?? 0,
    }),
    find: async ({ collection, limit }: { collection: string; limit?: number }) => {
      if (collection === 'subscriptions') {
        return { docs: (opts.feeds ?? []).map((f) => ({ feed: f.id })) }
      }
      if (collection === 'domains') return { docs: (opts.domains ?? []).slice(0, limit ?? 100) }
      return { docs: (opts.feeds ?? []).slice(0, limit ?? 100) }
    },
    update: async (args: Doc) => {
      updates.push(args)
      return { id: args.id }
    },
    create: async () => ({ id: 'new-domain' }),
  } as unknown as Payload
  return { payload, updates }
}

beforeEach(() => {
  fetchBinary.mockReset().mockResolvedValue({ buffer: undefined, finalUrl: '', notModified: false })
  fetchPageHtml.mockReset().mockResolvedValue({ error: 'nope' })
})

// `resolveFeedFavicon` and `revalidateDomain` take the GENERATED types since
// main's favicon change, which deleted the hand-rolled structural parameters and
// the `as never` casts that made them check nothing. These builders keep the
// tests honest about that: each states only the fields under test and fills the
// rest, so a renamed collection field breaks compilation here rather than
// throwing inside the resolver's swallow-all `try`.
const aFeed = (over: Partial<Feed> & Pick<Feed, 'id' | 'url'>): Feed =>
  ({
    canonicalUrl: over.url,
    consecutiveFailures: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  }) as Feed

const aDomain = (over: Partial<Domain> & Pick<Domain, 'id' | 'domain'>): Domain =>
  ({
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  }) as Domain

describe('no favicon request reaches a reddit.com host', () => {
  it('makes no request when resolving a subreddit with no domain doc', async () => {
    const { payload } = mkPayload({ domains: [] })

    await resolveFeedFavicon(
      payload,
      aFeed({ id: 'f1', url: 'https://www.reddit.com/r/rust/top/.rss?t=day' }),
      'interactive',
    )

    expect(fetchBinary).not.toHaveBeenCalled()
    expect(fetchPageHtml).not.toHaveBeenCalled()
  })

  it('makes no request when revalidating a stale reddit.com domain doc', async () => {
    const { payload } = mkPayload({})

    await revalidateDomain(
      payload,
      aDomain({
        id: 'd1',
        domain: 'reddit.com',
        sourceUrl: 'https://www.reddit.com/favicon.ico',
        // Comfortably past the 30-day TTL, so only the carve-out can stop it.
        fetchedAt: '2020-01-01T00:00:00.000Z',
      }),
      'background',
    )

    expect(fetchBinary).not.toHaveBeenCalled()
  })

  // The skip is of the NETWORK FETCH, not the domain link. A subreddit on a
  // domain some other feed already resolved keeps its icon.
  it('still links an existing domain doc for a subreddit', async () => {
    const { payload, updates } = mkPayload({
      domains: [
        {
          id: 'd9',
          domain: 'reddit.com',
          sourceUrl: 'https://www.reddit.com/favicon.ico',
          fetchedAt: new Date().toISOString(),
        },
      ],
    })

    await resolveFeedFavicon(
      payload,
      aFeed({ id: 'f1', url: 'https://www.reddit.com/r/rust/top/.rss?t=day' }),
      'interactive',
    )

    expect(updates).toContainEqual(
      expect.objectContaining({ collection: 'feeds', id: 'f1', data: { domain: 'd9' } }),
    )
    expect(fetchBinary).not.toHaveBeenCalled()
  })
})

describe('a Reddit feed does not occupy a bounded selection slot', () => {
  it('still backfills a non-Reddit feed when 20 Reddit feeds are ahead of it', async () => {
    // Twenty Reddit feeds sit ahead of one ordinary feed. At BACKFILL_K = 20 a
    // skip-after-selection implementation would return the twenty subreddits,
    // skip all of them, and never reach `plain`.
    const redditFeeds = Array.from({ length: 20 }, (_, i) => ({
      id: `r${i}`,
      url: `https://www.reddit.com/r/sub${i}/top/.rss?t=day`,
    }))
    const feeds = [...redditFeeds, { id: 'plain', url: 'https://example.com/rss' }]
    const { payload } = mkPayload({ feeds, counts: { feeds: 20 }, domains: [] })

    const count = await resolveMissingFavicons(payload)

    // Exactly one feed was eligible, and the network was reached for it.
    expect(count).toBe(1)
    expect(fetchBinary).toHaveBeenCalled()
    const requested = fetchBinary.mock.calls.map((c) => String(c[0]))
    expect(requested.every((u) => !u.includes('reddit.com'))).toBe(true)
    expect(requested.some((u) => u.includes('example.com'))).toBe(true)
  })

  it('still revalidates a non-Reddit domain when Reddit domains are older', async () => {
    const stale = '2020-01-01T00:00:00.000Z'
    const domains = [
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `rd${i}`,
        domain: 'reddit.com',
        sourceUrl: `https://www.reddit.com/favicon${i}.ico`,
        fetchedAt: stale,
      })),
      { id: 'ok', domain: 'example.com', sourceUrl: 'https://example.com/favicon.ico', fetchedAt: stale },
    ]
    const { payload } = mkPayload({ domains, counts: { domains: 5 } })

    await revalidateDueDomains(payload)

    expect(fetchBinary).toHaveBeenCalledTimes(1)
    expect(String(fetchBinary.mock.calls[0][0])).toContain('example.com')
  })
})

// Advisory from the phase 2 code review. `resolveFeedFavicon` has three callers
// and they do not all run in the same context: the add path and the manual
// refresh route are interactive, but `resolveMissingFavicons` is a background
// loop riding the poll cycle. The scope used to be hard-coded 'interactive'
// inside `resolveIcon`, which exempted the backfill loop from every host-group
// budget. Invisible today, because Reddit is guarded out before any fetch, and
// silently wrong for the next host class that gets one.
//
// BOTH TESTS BELOW ASSERT ON THE COLLABORATOR, DELIBERATELY. A scope is a
// BUDGET: it selects which host-group allowance `fetchBinary` spends, and
// nothing else. It reaches no return value (`resolveMissingFavicons` returns a
// count, `resolveFeedFavicon` returns nothing) and no document: the `domains`
// row records the icon, never the budget it was fetched on. This is the same
// class of rule as the budget in `src/lib/extraction.test.ts`, and the call is
// the only place it is visible. The end-to-end proof that a background
// resolution really is rate-limited is `scripts/gate-favicons.mjs`.
describe('the favicon path reports its real scope', () => {
  it('resolves backfill favicons as background, not interactive', async () => {
    const { payload } = mkPayload({
      feeds: [{ id: 'plain', url: 'https://example.com/rss' }],
      counts: { feeds: 0 },
      domains: [],
    })

    await resolveMissingFavicons(payload)

    expect(fetchBinary).toHaveBeenCalled()
    const scopes = fetchBinary.mock.calls.map((c) => (c[1] as { scope?: string })?.scope)
    expect(scopes.every((s) => s === 'background')).toBe(true)
  })

  it('resolves add-path favicons as interactive', async () => {
    const { payload } = mkPayload({ domains: [] })

    await resolveFeedFavicon(
      payload,
      aFeed({ id: 'f1', url: 'https://example.com/rss' }),
      'interactive',
    )

    expect(fetchBinary).toHaveBeenCalled()
    const scopes = fetchBinary.mock.calls.map((c) => (c[1] as { scope?: string })?.scope)
    expect(scopes.every((s) => s === 'interactive')).toBe(true)
  })
})

// Item 20 of `docs/payload-v4-feedback.md`, guarded. `revalidateDomain` replaces
// a favicon's bytes on the doc that already owns them, and Payload's default
// (`overwriteExistingFiles: false`) writes the replacement to `<domain>-1.ico`,
// repoints the doc and deletes `<domain>.ico`. Every favicon URL already in a sidebar then 404s.
// Deleting the flag still passes `tsc`, and this is the only signal in CI.
//
// WHAT THIS CANNOT OBSERVE. The stand-in renames nothing, so the rule is read as
// what the resolver ASKS FOR, never as the filename Payload would produce. Leg (e)
// of `scripts/gate-favicons.mjs` is the covering step.
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

describe('a favicon keeps its URL when its bytes are replaced', () => {
  it('overwrites the existing file in place when a revalidation returns new bytes', async () => {
    const { payload, updates } = mkPayload({})
    fetchBinary.mockResolvedValue({
      buffer: PNG,
      finalUrl: 'https://example.com/favicon.png',
      etag: 'W/"new"',
      lastModified: 'Wed, 10 Sep 2026 00:00:00 GMT',
    })

    await revalidateDomain(
      payload,
      aDomain({
        id: 'd1',
        domain: 'example.com',
        sourceUrl: 'https://example.com/favicon.ico',
        // Comfortably past the 30-day TTL, so the revalidation is due.
        fetchedAt: '2020-01-01T00:00:00.000Z',
      }),
      'background',
    )

    const withFile = updates.filter((u) => u.file)
    expect(withFile).toHaveLength(1)
    expect(withFile[0]).toMatchObject({
      collection: 'domains',
      id: 'd1',
      file: { name: 'example.com.png' },
      overwriteExistingFiles: true,
    })
  })
})
