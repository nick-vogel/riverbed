import type { Payload } from 'payload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FetchResult } from './feedFetcher'

// THE SUBREDDIT PLACEHOLDER TITLE SELF-CORRECTS (Phase 3, AC 17).
//
// A subreddit add never fetches, so it stores `r/<sub>` rebuilt from the
// canonical URL. That is lowercased and `+`-sorted, so `/r/RustJerk` lands as
// `r/rustjerk` and stays that way until a poll that actually resolves tells us
// the real title.
//
// WHY THIS FILE MIRRORS `pollFeedsRateLimit.test.ts`'s payload double, merging
// the partial update into a stored doc rather than only recording it: the write
// is governed by the same omit-means-unchanged idiom. "The key was omitted" and
// "the key was written as the same value" are indistinguishable against a
// recording-only mock, and the difference matters — an unconditional write
// would clobber a corrected title on every single poll, forever, while every
// naive assertion still passed.
//
// Every negative case below therefore SEEDS a stored title and asserts that
// exact value survives.
//
// WHAT THIS CANNOT OBSERVE. The payload double below MODELS Mongo's merge, and
// a model is not the thing: this repository has no test database, so "the key
// was omitted" comes out the way this file says Mongo behaves.
// `node scripts/gate-reddit-subreddit-add.mjs` is the covering step: it adds a
// real subreddit through the real server and reads the stored title back.

const REAL_TITLE = 'RustJerk'
const PLACEHOLDER = 'r/rustjerk'
const SUBREDDIT_URL = 'https://www.reddit.com/r/rustjerk/top/.rss?t=day'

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

const subredditFeed = (title: string | null) => ({
  id: 'f1',
  canonicalUrl: SUBREDDIT_URL,
  url: SUBREDDIT_URL,
  title,
})

beforeEach(() => {
  nextFetch = { status: 200, notModified: false, items: [], feedTitle: REAL_TITLE }
})
afterEach(() => {
  vi.clearAllMocks()
})

describe('the placeholder corrects itself', () => {
  it('a resolved scheduled poll replaces the placeholder with the real title', async () => {
    const { payload, doc, updates } = mkPayload({ title: PLACEHOLDER })
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    await fetchAndPersistFeed(payload, subredditFeed(PLACEHOLDER), 'scheduled')

    expect(updates[0].title).toBe(REAL_TITLE)
    expect(doc.title).toBe(REAL_TITLE)
  })

  // The inverse, and the one that stops the write becoming unconditional. Once
  // corrected, the title is the user-visible name of the feed; rewriting it on
  // every poll would be harmless only for as long as the publisher never
  // changes it, and would silently fight any later fix.
  it('leaves an already-corrected title alone', async () => {
    const { payload, doc, updates } = mkPayload({ title: REAL_TITLE })
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    await fetchAndPersistFeed(payload, subredditFeed(REAL_TITLE), 'scheduled')

    expect(updates[0]).not.toHaveProperty('title')
    expect(doc.title).toBe(REAL_TITLE)
  })
})

describe('what must NOT trigger the correction', () => {
  // A 429 is the steady state for a blocked subreddit. It resolves nothing, so
  // there is no real title to write, and the placeholder is the honest value.
  it('a 429 leaves the placeholder in place', async () => {
    nextFetch = { status: 429, notModified: false, items: [], error: 'HTTP 429' }
    const { payload, doc, updates } = mkPayload({ title: PLACEHOLDER })
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    await fetchAndPersistFeed(payload, subredditFeed(PLACEHOLDER), 'scheduled')

    expect(updates[0]).not.toHaveProperty('title')
    expect(doc.title).toBe(PLACEHOLDER)
  })

  it('a transport failure leaves the placeholder in place', async () => {
    nextFetch = { status: 0, notModified: false, items: [], error: 'timeout' }
    const { payload, doc, updates } = mkPayload({ title: PLACEHOLDER })
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    await fetchAndPersistFeed(payload, subredditFeed(PLACEHOLDER), 'scheduled')

    expect(updates[0]).not.toHaveProperty('title')
    expect(doc.title).toBe(PLACEHOLDER)
  })

  // Matches how `lastPolledAt` and `rateLimitedAt` are gated. Reddit feeds are
  // excluded from both interactive paths, so this cannot fire today, and the
  // gate keeps that true by construction rather than by coincidence.
  it('a manual refresh never writes the title', async () => {
    const { payload, doc, updates } = mkPayload({ title: PLACEHOLDER })
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    await fetchAndPersistFeed(payload, subredditFeed(PLACEHOLDER), 'manual')

    expect(updates[0]).not.toHaveProperty('title')
    expect(doc.title).toBe(PLACEHOLDER)
  })

  it('a feed advertising no title does not blank the placeholder', async () => {
    nextFetch = { status: 200, notModified: false, items: [] }
    const { payload, doc, updates } = mkPayload({ title: PLACEHOLDER })
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    await fetchAndPersistFeed(payload, subredditFeed(PLACEHOLDER), 'scheduled')

    expect(updates[0]).not.toHaveProperty('title')
    expect(doc.title).toBe(PLACEHOLDER)
  })

  // THE DISCRIMINATOR IS PER-FEED, NOT A PATTERN. The placeholder is rebuilt
  // from THIS feed's own canonical URL, so a title that merely looks like some
  // other subreddit's placeholder is not treated as this feed's.
  //
  // A `/^r\//` match would fail this test, which is exactly why it exists.
  it('does not touch a title that looks like a DIFFERENT subreddit placeholder', async () => {
    const { payload, doc, updates } = mkPayload({ title: 'r/somethingelse' })
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    await fetchAndPersistFeed(payload, subredditFeed('r/somethingelse'), 'scheduled')

    expect(updates[0]).not.toHaveProperty('title')
    expect(doc.title).toBe('r/somethingelse')
  })

  // A non-Reddit feed has no placeholder to reconstruct, so the correction can
  // never apply to it however its title happens to be spelled.
  it('never applies to a non-Reddit feed', async () => {
    const { payload, doc, updates } = mkPayload({ title: 'r/rustjerk' })
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    await fetchAndPersistFeed(
      payload,
      { id: 'f2', canonicalUrl: 'a.test/f', url: 'https://a.test/f', title: 'r/rustjerk' },
      'scheduled',
    )

    expect(updates[0]).not.toHaveProperty('title')
    expect(doc.title).toBe('r/rustjerk')
  })

  // A feed whose real title genuinely IS its placeholder needs no write. Not a
  // correctness issue, but it keeps the update minimal and makes the
  // "corrected" state unambiguous.
  it('writes nothing when the fetched title equals the placeholder', async () => {
    nextFetch = { status: 200, notModified: false, items: [], feedTitle: PLACEHOLDER }
    const { payload, updates } = mkPayload({ title: PLACEHOLDER })
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    await fetchAndPersistFeed(payload, subredditFeed(PLACEHOLDER), 'scheduled')

    expect(updates[0]).not.toHaveProperty('title')
  })

  // A feed doc that predates the `title` widening arrives with the field
  // absent. It must not be treated as matching the placeholder.
  it('does not write when the stored title is missing entirely', async () => {
    const { payload, updates } = mkPayload({})
    const { fetchAndPersistFeed } = await import('./pollFeeds')

    await fetchAndPersistFeed(payload, subredditFeed(null), 'scheduled')

    expect(updates[0]).not.toHaveProperty('title')
  })
})
