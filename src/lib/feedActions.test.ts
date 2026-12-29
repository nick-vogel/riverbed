import type { Payload, PayloadRequest } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { User } from '../payload-types'

import { duplicateItemError } from '../test/payloadErrors'
import { resolveFeedFavicon } from './faviconResolver'
import { addFeedForUser } from './feedActions'
import { fetchAndDiscover, fetchFeed } from './feedFetcher'

// The network half is stubbed; this file is about what `addFeedForUser` DOES
// with a feed, not about fetching one. Everything else (canonicalizeFeedUrl,
// newestItems, seedFloorFrom) runs for real.
vi.mock('./feedFetcher', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./feedFetcher')>()),
  fetchFeed: vi.fn(),
  fetchAndDiscover: vi.fn(),
}))
vi.mock('./faviconResolver', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./faviconResolver')>()),
  resolveFeedFavicon: vi.fn(async () => {}),
}))

const ITEMS = [
  { guidHash: 'h1', guid: 'g1', url: 'https://example.com/1', title: 'One', publishedAt: '2026-07-20T00:00:00.000Z' },
  { guidHash: 'h2', guid: 'g2', url: 'https://example.com/2', title: 'Two', publishedAt: '2026-07-21T00:00:00.000Z' },
]

const okFeed = () => ({
  status: 200,
  notModified: false,
  items: ITEMS,
  feedTitle: 'A feed',
  resolvedUrl: 'https://example.com/rss',
})

/**
 * A payload with no existing feed and no existing items, which forces the
 * NEW-feed path: the one that seeds items and resolves a favicon. `created` holds
 * what reached `payload.create`, by collection.
 *
 * WHAT THIS CANNOT OBSERVE. It is a MODEL, so no unique index and no hook runs, and
 * `find` answers empty whatever the query asks. `node scripts/gate-feeds-add.mjs`
 * covers a plain add and `node scripts/gate-reddit-subreddit-add.mjs` a subreddit.
 */
const recordingPayload = (refuse: (data: Record<string, unknown>) => Error | undefined = () => undefined) => {
  const created: Record<string, Record<string, unknown>[]> = { feeds: [], items: [] }
  const errors: string[] = []
  const payload = {
    logger: { info: () => {}, warn: () => {}, error: (line: string) => errors.push(line) },
    find: async () => ({ docs: [], totalDocs: 0 }),
    create: async ({ collection, data }: { collection: string; data: Record<string, unknown> }) => {
      const refused = collection === 'items' && refuse(data)
      if (refused) throw refused
      ;(created[collection] ??= []).push(data)
      return { id: `${collection}-1`, ...data }
    },
    update: async ({ collection, data }: { collection: string; data: Record<string, unknown> }) => {
      if (collection !== 'feeds') throw new Error(`unmodelled update: ${collection}`)
      Object.assign(created.feeds[0], data)
    },
  } as unknown as Payload
  return { payload, created, errors }
}

const user = { id: 'user-1' } as unknown as User
const req = {} as PayloadRequest

beforeEach(() => {
  vi.mocked(fetchFeed).mockReset()
  vi.mocked(fetchAndDiscover).mockReset()
  vi.mocked(resolveFeedFavicon).mockReset().mockResolvedValue(undefined as never)
})

// This block used to assert the HEARTBEAT contract: `addFeedForUser` took a
// `heartbeat` and beat around each of its blocking phases, which is what made
// `importOpml` safe to reclaim. Payload `4.0.0-canary.27` ships a processing
// lease that its own runner extends, so the parameter and every beat are gone.
// See pollJobRecovery.ts for what was removed and why.
//
// The PATH COVERAGE those tests set up is kept, because it was always doing two
// jobs. The discovery route is the longest way through this function and nothing
// else in the suite drives it end to end, so deleting these outright would have
// quietly dropped real coverage along with the obsolete assertions.
describe('addFeedForUser discovery path', () => {
  it('subscribes the user to the DISCOVERED feed when the submitted URL is a page', async () => {
    // The longest way through this function: the URL is not a feed,
    // autodiscovery finds one, and the second fetch succeeds. Read as documents:
    // the feed row must carry the discovered URL, and the items must be the ones
    // that second fetch returned. A discovery hop that dropped its re-fetch
    // leaves a feed with no items; one that persisted the submitted URL leaves
    // the poller hitting a page forever.
    const { payload, created } = recordingPayload()

    // A stand-in NETWORK rather than a queue of canned answers: only the real
    // feed URL parses as a feed, so a re-fetch of the wrong URL fails the add.
    vi.mocked(fetchFeed).mockImplementation(async ({ url }: { url: string }) =>
      url === 'https://example.com/rss' ? okFeed() : { status: 200, notModified: false, error: 'not a feed' },
    )
    vi.mocked(fetchAndDiscover).mockResolvedValue({ feedUrl: 'https://example.com/rss' })

    const result = await addFeedForUser(payload, req, user, 'https://example.com', 25)

    expect(result.ok).toBe(true)
    expect(created.feeds).toHaveLength(1)
    expect(created.feeds[0].url).toBe('https://example.com/rss')
    // Sorted, because seed ORDER is not a rule anything depends on.
    expect(created.items.map((item) => item.guidHash).sort()).toEqual(['h1', 'h2'])

    // ASSERTED ON THE COLLABORATOR, DELIBERATELY. The favicon is resolved by
    // `resolveFeedFavicon`, which is stubbed here because the real one makes
    // network requests; its effect lands on collections this add never returns
    // and never reads back. `scripts/gate-favicons.mjs` is the end-to-end proof.
    expect(vi.mocked(resolveFeedFavicon)).toHaveBeenCalledTimes(1)
  })

  it('seeds one item row per feed entry the post limit allows', async () => {
    // The seed loop runs per ITEM, and the count is what a regression would
    // change: a loop collapsed to a single write still returns ok.
    vi.mocked(fetchFeed).mockResolvedValue(okFeed())

    const { payload, created } = recordingPayload()

    await addFeedForUser(payload, req, user, 'https://example.com/rss', 25)

    expect(created.items).toHaveLength(2)

    // AC 9a's third direction: UNTAGGED BY DESIGN. An add's seed items must carry
    // no `createdByJob` key at all, so the probe's exclusion clause — which holds
    // back only items tagged with the running cycle's own job id — can never
    // suppress them. A just-added feed's seed items are exactly what the user is
    // waiting to see, and must raise the dot even while a scheduled cycle is
    // mid-flight. Asserted on key PRESENCE, not on the value: writing an explicit
    // null or undefined would be a different value rather than an absence, and
    // `undefined === undefined` would let that regression through.
    for (const data of created.items) {
      expect('createdByJob' in data).toBe(false)
    }
  })

  it('completes a plain add with no discovery hop', async () => {
    const { payload } = recordingPayload()
    vi.mocked(fetchFeed).mockResolvedValue(okFeed())

    const result = await addFeedForUser(payload, req, user, 'https://example.com/rss', 25)

    expect(result.ok).toBe(true)
    expect(vi.mocked(fetchAndDiscover)).not.toHaveBeenCalled()
  })
})

// AC 8. The rewrite has to reach the PERSISTED `url`, not only the dedupe key.
// `fetchAndPersistFeed` in pollFeeds.ts, which `runPollCycle` calls per feed,
// passes `feed.url` to `fetchFeed` and only logs `canonicalUrl` — so a rewrite
// that stopped at `canonicalUrl` would leave the poller hitting the old endpoint
// forever while every canonicalization assertion still passed. These tests exist
// to make that failure impossible to ship quietly.
//
// Cited by symbol rather than by line: this comment carried `pollFeeds.ts:96`,
// which pointed at the wrong line even before this branch shifted that file.
describe('addFeedForUser subreddit canonicalization', () => {
  const CANONICAL = 'https://www.reddit.com/r/rust/top/.rss?t=day'

  it.each([
    ['bare', 'https://www.reddit.com/r/rust'],
    ['slash dot rss', 'https://www.reddit.com/r/rust/.rss'],
    ['dot rss on the name', 'https://www.reddit.com/r/rust.rss'],
    ['new listing', 'https://old.reddit.com/r/rust/new/.rss'],
    ['mixed case', 'https://www.reddit.com/r/Rust/.rss'],
  ])('persists BOTH url and canonicalUrl as the canonical endpoint (%s)', async (_label, input) => {
    const { payload, created } = recordingPayload()
    vi.mocked(fetchFeed).mockResolvedValue(okFeed())

    await addFeedForUser(payload, req, user, input, 25)

    expect(created.feeds).toHaveLength(1)
    expect(created.feeds[0].url).toBe(CANONICAL)
    expect(created.feeds[0].canonicalUrl).toBe(CANONICAL)
  })

  // SUPERSEDED BY AC 17, deliberately, and replaced rather than deleted.
  //
  // This assertion used to read `expect(fetchFeed).toHaveBeenCalledWith({ url:
  // CANONICAL, scope: 'interactive' })` — Phase 2's contract, when a subreddit
  // add still validated the endpoint with one interactive request. Phase 3
  // removes that request entirely, so the old assertion now describes behaviour
  // the spec forbids. What it was really protecting (the rewrite reaches the
  // thing that is actually USED, not just the dedupe key) is unchanged and is
  // covered by the persisted-field cases above, which is why this can move to
  // the opposite assertion without losing coverage.
  it('makes NO fetch at all for a subreddit add (AC 17)', async () => {
    vi.mocked(fetchFeed).mockResolvedValue(okFeed())

    await addFeedForUser(recordingPayload().payload, req, user, 'https://www.reddit.com/r/rust/.rss', 25)

    expect(vi.mocked(fetchFeed)).not.toHaveBeenCalled()
    expect(vi.mocked(fetchAndDiscover)).not.toHaveBeenCalled()
  })

  // The other half of that pair, and the reason the one above is not simply a
  // blanket "Reddit never fetches". A Reddit-hosted URL that is NOT
  // subreddit-shaped still goes down the ordinary path, because we do not know
  // its endpoint shape and one validating request is still worth making. This
  // keeps a live assertion on the fetch TARGET, which the superseded test was
  // the only holder of.
  it('still validates a Reddit URL that is not subreddit-shaped, at interactive scope', async () => {
    // A stand-in NETWORK: the permalink parses as a feed only when it is fetched
    // AT ITS OWN URL and at interactive scope, and autodiscovery finds nothing.
    // So the add succeeding is proof the validating request was made, against
    // the right target, on the budget a user is waiting on. A skipped fetch, a
    // rewritten URL or the scheduled scope all end in `ok: false`.
    const permalink = 'https://www.reddit.com/r/rust/comments/abc123/some_slug/.rss'
    vi.mocked(fetchFeed).mockImplementation(async ({ url, scope }: { url: string; scope: string }) =>
      url === permalink && scope === 'interactive'
        ? okFeed()
        : { status: 200, notModified: false, error: 'not a feed' },
    )
    vi.mocked(fetchAndDiscover).mockResolvedValue({})

    const result = await addFeedForUser(recordingPayload().payload, req, user, permalink, 25)

    expect(result).toMatchObject({ ok: true })
  })

  it('leaves a non-subreddit Reddit URL alone', async () => {
    const { payload, created } = recordingPayload()
    const permalink = 'https://www.reddit.com/r/rust/comments/abc123/some_slug/.rss'
    vi.mocked(fetchFeed).mockResolvedValue(okFeed())

    await addFeedForUser(payload, req, user, permalink, 25)

    expect(created.feeds[0].url).toBe(permalink)
  })

  it('leaves a non-Reddit URL alone', async () => {
    const { payload, created } = recordingPayload()
    vi.mocked(fetchFeed).mockResolvedValue(okFeed())

    await addFeedForUser(payload, req, user, 'https://example.com/rss', 25)

    expect(created.feeds[0].url).toBe('https://example.com/rss')
  })
})

describe('addFeedForUser first fill', () => {
  // NO SOONER THAN an hour, not exactly an hour. The stamp is the 60-minute base
  // plus this feed's own jitter, and `https://example.com/rss` is the `+30m`
  // bucket, so the real value here is 90 minutes out. The assertion below was
  // always one-sided and is unchanged; only the name was wrong, because the
  // jitter is one-sided too and can therefore never pull a feed under the hour.
  it('leaves a non-Reddit feed no sooner than an hour out', async () => {
    const { payload, created } = recordingPayload()
    vi.mocked(fetchFeed).mockResolvedValue(okFeed())
    const before = Date.now()

    await addFeedForUser(payload, req, user, 'https://example.com/rss', 25)

    const due = new Date(created.feeds[0].nextDueAt as string).getTime()
    expect(due).toBeGreaterThanOrEqual(before + 60 * 60 * 1000)
  })

  // The bulk-add case the jitter exists for: an OPML import calls this function
  // once per row, so without a per-feed offset every row in the file would land
  // on one cron tick and stay a batch forever.
  //
  // BOTH RAW URLS CARRY A TRAILING SLASH ON PURPOSE. That makes this a
  // canonicalization guard as well as a bucket guard, because the two forms of
  // the Daring Fireball URL hash apart: the canonical
  // `https://daringfireball.net/feeds/main` is `+0m` while the raw
  // `https://daringfireball.net/feeds/main/` is `+30m`. An implementation that
  // seeded the jitter on the raw URL instead of `canonicalUrl` would therefore
  // produce a 15-minute spread here rather than 45, and fail. Seeding the
  // fixtures on already-canonical strings would leave that bug invisible.
  it('spreads two OPML-imported feeds into different cron buckets', async () => {
    const { payload, created } = recordingPayload()
    vi.mocked(fetchFeed).mockResolvedValue(okFeed())
    // The two adds are separate awaits, so a real clock is free to tick between
    // them and turn "exactly 45 minutes" into 45 minutes less a millisecond.
    // Freezing it makes the whole difference the jitter and nothing else.
    vi.useFakeTimers()
    try {
      await addFeedForUser(
        payload,
        req,
        user,
        'https://daringfireball.net/feeds/main/',
        25,
      )
      await addFeedForUser(
        payload,
        req,
        user,
        'https://simonwillison.net/atom/everything/',
        25,
      )
    } finally {
      vi.useRealTimers()
    }

    // The stored key is the canonical form, which is what the stamp is seeded on.
    expect(created.feeds[0].canonicalUrl).toBe('https://daringfireball.net/feeds/main')
    expect(created.feeds[1].canonicalUrl).toBe('https://simonwillison.net/atom/everything')

    const [daringFireball, simonWillison] = created.feeds.map((data) =>
      new Date(data.nextDueAt as string).getTime(),
    )
    // `+0m` and `+45m` at a 60-minute interval, pinned by pollJitter.test.ts.
    expect(simonWillison - daringFireball).toBe(45 * 60 * 1000)
  })
})

describe('addFeedForUser when a seed item cannot be stored', () => {
  const validators = { etag: '"v1"', lastModified: 'Thu, 16 Jul 2026 12:00:00 GMT' }

  it('logs it, seeds the others, and leaves the feed without validators so it is read again', async () => {
    // `newestItems` hands over h2 first, so the refused item is not the last one.
    const { payload, created, errors } = recordingPayload((item) =>
      item.guidHash === 'h2' ? new Error('connection reset') : undefined,
    )
    vi.mocked(fetchFeed).mockResolvedValue({ ...okFeed(), ...validators })

    const result = await addFeedForUser(payload, req, user, 'https://example.com/rss', 25)

    expect(result.ok).toBe(true)
    expect(created.items.map((item) => item.guidHash)).toEqual(['h1'])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('https://example.com/rss')
    expect(errors[0]).toContain('g2')
    expect(errors[0]).toContain('connection reset')
    expect(created.feeds[0].etag).toBeUndefined()
    expect(created.feeds[0].lastModified).toBeUndefined()
  })

  it('stores the validators when the only refused item is a duplicate, and logs nothing', async () => {
    const { payload, created, errors } = recordingPayload((item) =>
      item.guidHash === 'h2' ? duplicateItemError() : undefined,
    )
    vi.mocked(fetchFeed).mockResolvedValue({ ...okFeed(), ...validators })

    await addFeedForUser(payload, req, user, 'https://example.com/rss', 25)

    expect(errors).toEqual([])
    expect(created.feeds[0]).toMatchObject(validators)
  })

  it('still completes the add when the validators cannot be written', async () => {
    const { payload, created, errors } = recordingPayload()
    payload.update = (async () => {
      throw new Error('connection reset')
    }) as unknown as typeof payload.update
    vi.mocked(fetchFeed).mockResolvedValue({ ...okFeed(), ...validators })

    const result = await addFeedForUser(payload, req, user, 'https://example.com/rss', 25)

    expect(result.ok).toBe(true)
    expect(created.items).toHaveLength(2)
    expect(errors).toEqual([])
  })
})
