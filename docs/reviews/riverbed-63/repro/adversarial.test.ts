import type { Payload, PayloadRequest } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import type { User } from '@/payload-types'
import { addFeedForUser } from '@/lib/feedActions'
import { fetchAndDiscover, type FetchDeps } from '@/lib/feedFetcher'

// WHAT THIS CANNOT OBSERVE. The Payload below is a stand-in with no unique index and
// no hooks. `node scripts/gate-feeds-add.mjs` adds feeds against a real Mongo.
const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Site</title>
<item><guid>1</guid><title>One</title><link>https://example.com/1</link><pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate></item>
</channel></rss>`
const SITE = '<link rel="alternate" type="application/rss+xml" href="/?format=feed&amp;type=rss">'

const network = (page: string) =>
  ({
    // As Joomla does: `format=feed` alone is already the RSS feed.
    fetchImpl: async (url: string) =>
      new Response(new URL(url).searchParams.get('format') === 'feed' ? RSS : page, { status: 200 }),
    lookup: async () => ({ address: '93.184.216.34' }),
    now: () => 1_000_000,
    sleep: async () => {},
  }) as unknown as FetchDeps

vi.mock('@/lib/feedFetcher', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/feedFetcher')>()
  return {
    ...real,
    fetchFeed: (feed: Parameters<typeof real.fetchFeed>[0]) => real.fetchFeed(feed, network(SITE)),
    fetchAndDiscover: (url: string, scope: 'interactive', deps?: FetchDeps) =>
      real.fetchAndDiscover(url, scope, deps ?? network(SITE)),
  }
})
vi.mock('@/lib/faviconResolver', () => ({ resolveFeedFavicon: async () => {} }))

const discoverIn = (html: string, page = 'https://example.com/news/page') =>
  fetchAndDiscover(page, 'interactive', network(html))
const FEED = 'rel="alternate" type="application/rss+xml"'

describe('finding 1: a site added before under its undecoded address', () => {
  it('is not added a second time', async () => {
    const rows: Record<string, Record<string, unknown>[]> = { feeds: [], items: [], subscriptions: [] }
    const payload = {
      logger: { info: () => {}, warn: () => {}, error: () => {} },
      find: async ({ collection, where }: { collection: string; where: Record<string, { equals?: string }> }) => {
        if (collection !== 'feeds') return { docs: [] }
        if (Object.keys(where).join() !== 'canonicalUrl' || where.canonicalUrl.equals === undefined) {
          throw new Error(`unmodelled query: ${JSON.stringify(where)}`)
        }
        return { docs: rows.feeds.filter((f) => f.canonicalUrl === where.canonicalUrl.equals) }
      },
      create: async ({ collection, data }: { collection: string; data: Record<string, unknown> }) => {
        const doc = { id: `${collection}-${rows[collection].length + 1}`, ...data }
        rows[collection].push(doc)
        return doc
      },
      update: async () => {},
    } as unknown as Payload
    const user = { id: 'u' } as unknown as User
    const add = (url: string) => addFeedForUser(payload, {} as PayloadRequest, user, url)

    // The address `origin/main` finds on this page, and stores.
    expect((await add('https://example.com/?format=feed&amp;type=rss')).ok).toBe(true)
    expect((await add('https://example.com/')).ok).toBe(true)

    expect(rows.feeds.map((f) => f.url)).toHaveLength(1)
  })
})

describe('finding 2: character codes by name', () => {
  it.each([
    ['an accented letter', `<link ${FEED} href="/cat&eacute;gorie/feed">`, 'https://example.com/cat%C3%A9gorie/feed'],
    ['a capital accented letter', `<link ${FEED} href="/&Eacute;cole/feed">`, 'https://example.com/%C3%89cole/feed'],
    ['address signs', `<link ${FEED} href="&sol;index.php&quest;format&equals;feed">`, 'https://example.com/index.php?format=feed'],
    ['the plus in the type', '<link rel="alternate" type="application/rss&plus;xml" href="/feed">', 'https://example.com/feed'],
  ])('%s', async (_label, html, feedUrl) => {
    expect(await discoverIn(html)).toEqual({ feedUrl })
  })
})

describe('finding 3: a page with a base address', () => {
  it.each([
    ['in quotes', `<base href="/"><link ${FEED} href="feed.xml">`],
    ['without quotes', `<base href=/><link rel=alternate type=application/rss+xml href=feed.xml>`],
  ])('%s', async (_label, html) => {
    expect(await discoverIn(html)).toEqual({ feedUrl: 'https://example.com/feed.xml' })
  })
})

describe('finding 4: other ways to write rel', () => {
  it.each([
    ['another word first', '<link rel="home alternate" type="application/rss+xml" href="/feed">'],
    ['spaces around the sign', '<link rel = "alternate" type="application/rss+xml" href="/feed">'],
  ])('%s', async (_label, html) => {
    expect(await discoverIn(html)).toEqual({ feedUrl: 'https://example.com/feed' })
  })
})
