import type { Payload, Where } from 'payload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Feed } from '@/payload-types'

import { evaluateWhere } from '../test/evaluateWhere'
import { hasSharedHostIcon, holdsABlogsIcon, resolveFeedFavicon, resolveMissingFavicons } from './faviconResolver'
import { faviconPath } from './faviconServing'

// riverbed#56: every feed without an icon gets its turn, so sites that have no
// icon cannot keep the others waiting for ever.
//
// WHAT THIS CANNOT OBSERVE. The store below is a MODEL of Payload over Mongo. It
// sorts a missing date before every real one and falls back to `-createdAt`, which
// is what `@payloadcms/db-mongodb` and Mongo do, but it cannot prove either. Nor
// can it prove that Payload keeps `faviconTriedAt` on write. `gate-poll.mjs` and
// `gate-favicons.mjs` run the query against a real Mongo, but neither builds more
// missing feeds than one cycle takes. By hand: subscribe 21 feeds whose sites have
// no icon and one older feed whose site has one, run two cycles through
// `/api/payload-jobs/run`, and see the older feed's `domain` set after the second.

const fetchBinary = vi.fn()
const fetchPageHtml = vi.fn()

vi.mock('./feedFetcher', () => ({
  FAVICON_TIMEOUT_MS: 3_000,
  fetchBinary: (...args: unknown[]) => fetchBinary(...args),
  fetchPageHtml: (...args: unknown[]) => fetchPageHtml(...args),
}))

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const START = Date.parse('2026-12-28T09:00:00.000Z')
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

type Doc = Record<string, unknown>

/** Feed `n` of a set: the higher `n` is, the newer the feed. */
const aFeed = (id: string, n: number, over: Partial<Feed> = {}): Feed =>
  ({
    id,
    url: `https://${id}.example/rss`,
    canonicalUrl: `${id}.example/rss`,
    consecutiveFailures: 0,
    createdAt: new Date(START - DAY * 30 + n * MINUTE).toISOString(),
    updatedAt: new Date(START - DAY * 30).toISOString(),
    ...over,
  }) as Feed

const manyFeeds = (prefix: string, count: number, from: number, over: (i: number) => Partial<Feed> = () => ({})) =>
  Array.from({ length: count }, (_, i) => aFeed(`${prefix}${i}`, from + i, over(i)))

const mkStore = (feeds: Feed[]) => {
  const rows: Record<string, Doc[]> = {
    feeds: feeds.map((f) => ({ ...f })),
    subscriptions: feeds.map((f) => ({ feed: f.id })),
    domains: [],
  }
  const matching = (collection: string, where: Where = {}) => rows[collection].filter((d) => evaluateWhere(d, where))
  const payload = {
    count: async (args: { collection: string; where?: Where }) => ({
      totalDocs: matching(args.collection, args.where).length,
    }),
    find: async (args: { collection: string; where?: Where; limit?: number; sort?: string }) => {
      const keys = [...(args.sort ? [args.sort] : []), '-createdAt']
      const docs = matching(args.collection, args.where).sort((a, b) => {
        for (const key of keys) {
          const down = key.startsWith('-')
          const [x, y] = [a, b].map((d) => String(d[key.replace(/^-/, '')] ?? ''))
          if (x !== y) return (x < y ? -1 : 1) * (down ? -1 : 1)
        }
        return 0
      })
      return { docs: docs.slice(0, args.limit || undefined).map((d) => ({ ...d })) }
    },
    update: async (args: { collection: string; id: string; data: Doc }) =>
      Object.assign(rows[args.collection].find((d) => d.id === args.id)!, args.data),
    create: async (args: { collection: string; data: Doc; file: { name: string } }) => {
      const doc = { id: `${args.collection}-${rows[args.collection].length}`, filename: args.file.name, ...args.data }
      rows[args.collection].push(doc)
      return doc
    },
  } as unknown as Payload
  const feed = (id: string) => rows.feeds.find((f) => f.id === id) as unknown as Feed
  /** The icon record a feed ended up on. */
  const iconOf = (id: string) => rows.domains.find((d) => d.id === feed(id).domain) as { domain: string; filename: string }
  return { payload, feed, iconOf }
}

const askedHosts = () => [...new Set(fetchBinary.mock.calls.map((c) => new URL(String(c[0])).hostname))]

const noIcon = { finalUrl: '', notModified: false }

beforeEach(() => {
  vi.useFakeTimers({ now: START })
  fetchBinary.mockReset().mockResolvedValue(noIcon)
  fetchPageHtml.mockReset().mockResolvedValue({ error: 'no page' })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('every feed without an icon gets its turn', () => {
  it.each([
    ['have no icon', async () => noIcon],
    [
      'always throw',
      async () => {
        throw new Error('broken site')
      },
    ],
  ])('reaches an older feed when twenty newer sites %s', async (_name, answer) => {
    // The twenty subreddits are never asked, so they are never marked as tried. They
    // stay first in line, and must not use up the places of the feeds behind them.
    const { payload, feed } = mkStore([
      aFeed('patient', 0),
      ...manyFeeds('bare', 20, 1),
      ...manyFeeds('sub', 20, 21, (i) => ({ url: `https://www.reddit.com/r/sub${i}/top/.rss?t=day` })),
    ])
    fetchBinary.mockImplementation(async (url: string) =>
      new URL(url).hostname === 'patient.example' ? { buffer: PNG, finalUrl: url } : answer(),
    )

    await resolveMissingFavicons(payload)
    vi.advanceTimersByTime(15 * MINUTE)
    await resolveMissingFavicons(payload)

    expect(feed('patient').domain).toBeTruthy()
    expect(askedHosts()).not.toContain('www.reddit.com')
  })

  it('takes the feeds never tried first, then the ones tried longest ago', async () => {
    const triedDaysAgo = (days: number) => ({ faviconTriedAt: new Date(START - days * DAY).toISOString() })
    const { payload } = mkStore([
      aFeed('untried', 0),
      aFeed('longest', 1, triedDaysAgo(40)),
      ...manyFeeds('recent', 20, 2, (i) => triedDaysAgo(2 + i)),
    ])

    await resolveMissingFavicons(payload)

    // Twenty places: the two named feeds, then eighteen of the twenty others, so the
    // two tried last are left for the next cycle.
    const asked = askedHosts()
    expect(asked.slice(0, 2)).toEqual(['untried.example', 'longest.example'])
    expect(asked).toHaveLength(20)
    expect(asked).not.toContain('recent0.example')
    expect(asked).not.toContain('recent1.example')
  })
})

describe('a site that has no icon', () => {
  it('is asked once a day in the background, and at once when a reader adds or refreshes the feed', async () => {
    const { payload, feed } = mkStore([aFeed('bare', 0)])
    const asks = async (run: () => Promise<unknown>) => {
      fetchBinary.mockClear()
      await run()
      return fetchBinary.mock.calls.length > 0
    }
    const cycle = () => asks(() => resolveMissingFavicons(payload))
    const byReader = () => asks(() => resolveFeedFavicon(payload, feed('bare'), 'interactive'))

    expect(await byReader()).toBe(true)
    // A failed add does not start the wait: a bulk import often fails under load, and
    // the next cycle is what repairs it.
    expect(await cycle()).toBe(true)

    vi.advanceTimersByTime(15 * MINUTE)
    expect(await cycle()).toBe(false)
    expect(await byReader()).toBe(true)

    vi.advanceTimersByTime(DAY)
    expect(await cycle()).toBe(true)
  })
})

describe('which feeds share an icon', () => {
  const resolveAll = async (urls: string[]) => {
    fetchBinary.mockImplementation(async (url: string) => ({ buffer: PNG, finalUrl: url }))
    const feeds = urls.map((url, i) => aFeed(`f${i}`, i, { url }))
    const { payload, iconOf } = mkStore(feeds)
    for (const f of feeds) await resolveFeedFavicon(payload, f, 'interactive')
    return feeds.map((f) => iconOf(f.id))
  }

  it.each([
    ['GitHub Pages', 'foo.github.io', 'bar.github.io'],
    ['Blogspot', 'foo.blogspot.com', 'bar.blogspot.com'],
    ['a country address of Blogspot', 'foo.blogspot.co.uk', 'bar.blogspot.co.uk'],
    ['Netlify', 'foo.netlify.app', 'bar.netlify.app'],
    ['Cloudflare Pages', 'foo.pages.dev', 'bar.pages.dev'],
    ['Bear Blog', 'foo.bearblog.dev', 'bar.bearblog.dev'],
    ['Substack', 'foo.substack.com', 'bar.substack.com'],
    ['WordPress.com', 'foo.wordpress.com', 'bar.wordpress.com'],
    ['Tumblr', 'foo.tumblr.com', 'bar.tumblr.com'],
  ])('gives two blogs on %s an icon each, in a file the app will serve', async (_name, foo, bar) => {
    const icons = await resolveAll([`https://${foo}/feed`, `https://${bar}/feed`])

    expect(icons.map((i) => i.domain)).toEqual([foo, bar])
    expect(icons.map((i) => i.filename)).toEqual([`${foo}.png`, `${bar}.png`])
    expect(icons.map((i) => faviconPath(i.filename, '/icons'))).toEqual([`/icons/${foo}.png`, `/icons/${bar}.png`])
  })

  it('keeps one icon for one blog, and one for the host itself, whichever address a feed uses', async () => {
    const icons = await resolveAll([
      'https://foo.wordpress.com/feed',
      'https://www.foo.wordpress.com/feed',
      'https://foo.github.io/feed',
      'https://drafts.foo.github.io/feed',
      'https://github.io/feed',
      'https://www.github.io/feed',
      'https://substack.com/feed',
      'https://www.substack.com/feed',
      // Ordinary sites. freedesktop.org is one site that put itself on the shared list.
      'https://www.example.com/feed',
      'https://feeds.example.com/rss',
      'https://freedesktop.org/feed',
      'https://www.freedesktop.org/feed',
    ])

    expect(icons.map((i) => i.domain)).toEqual([
      'foo.wordpress.com',
      'foo.wordpress.com',
      'foo.github.io',
      'foo.github.io',
      'github.io',
      'github.io',
      'substack.com',
      'substack.com',
      'example.com',
      'example.com',
      'freedesktop.org',
      'freedesktop.org',
    ])
  })
})

// What `scripts/repair-favicon-links.ts` removes, here and in the next block. The
// script's own reads and writes need a real Mongo, and no gate runs it. By hand, on a
// lane database: link a github.io feed to a `github.io` record, run the script, and see
// both listed and nothing changed. Run it with `--apply`, see the link and the record
// gone, and see a second run find nothing.
describe('hasSharedHostIcon', () => {
  it.each([
    ['a blog on its host\'s icon', 'https://foo.github.io/feed', 'github.io', true],
    ['a blog on a host outside the public list', 'https://foo.substack.com/feed', 'substack.com', true],
    ['a bucket on the icon of the whole company', 'https://foo.s3.amazonaws.com/feed', 'amazonaws.com', true],
    ['a blog that has since moved to its own address', 'https://foo.example/feed', 'github.io', true],
    ['a blog on its own icon', 'https://foo.github.io/feed', 'foo.github.io', false],
    ['the host itself', 'https://www.substack.com/feed', 'substack.com', false],
    ['an ordinary site', 'https://feeds.example.com/rss', 'example.com', false],
    ['an ordinary site that has since moved', 'https://new.example/rss', 'example.com', false],
  ])('%s', (_name, url, recordKey, wrong) => {
    expect(hasSharedHostIcon({ url }, recordKey)).toBe(wrong)
  })
})

describe('holdsABlogsIcon', () => {
  const host = 'wordpress.com'
  const blog = { url: 'https://alice.wordpress.com/feed' }
  const hostFeed = { url: 'https://wordpress.com/blog/feed/' }
  const cdn = 'https://s0.wp.com/i/favicon.ico'

  it.each([
    ['one that came from a blog, with only the host linked', host, 'https://alice.wordpress.com/favicon.ico', [hostFeed], true],
    ['one from elsewhere that a blog is linked to', host, cdn, [hostFeed, blog], true],
    ['one from elsewhere that no feed is linked to', host, cdn, [], true],
    ['the host\'s own icon', host, 'https://wordpress.com/favicon.ico', [hostFeed], false],
    ['the host\'s own icon from elsewhere', host, cdn, [hostFeed], false],
    ['the host\'s own icon with no source stored', host, null, [hostFeed], false],
    ['a blog\'s own icon', 'alice.wordpress.com', 'https://alice.wordpress.com/favicon.ico', [blog], false],
    ['a blog\'s own icon that no feed is linked to', 'alice.wordpress.com', cdn, [], false],
    ['an ordinary site with its icon on a subdomain', 'example.com', 'https://static.example.com/i.png', [{ url: 'https://example.com/rss' }], false],
    ['an ordinary site that no feed is linked to', 'example.com', 'https://example.com/favicon.ico', [], false],
  ])('%s', (_name, domain, sourceUrl, linked, wrong) => {
    expect(holdsABlogsIcon({ domain, sourceUrl }, linked)).toBe(wrong)
  })
})

// Which icon a site's page gives, when the site has no `/favicon.ico`.
describe('the icon that a page names', () => {
  const payload = { find: async () => ({ docs: [] }) } as unknown as Payload
  const feed = { id: 'f1', url: 'https://example.com/feed' } as Feed

  /** The addresses that were asked for an icon after `/favicon.ico`. */
  const iconsAskedFor = async (html: string): Promise<string[]> => {
    fetchPageHtml.mockResolvedValue({ html, finalUrl: 'https://example.com/' })
    await resolveFeedFavicon(payload, feed, 'interactive')
    return fetchBinary.mock.calls.slice(1).map(([url]) => url)
  }
  const icon = (href: string) => `<link rel="icon" href="${href}">`

  it('is the first one in page order that can be used', async () => {
    expect(await iconsAskedFor(`${icon('http://[')}${icon('/first.png')}${icon('/second.png')}`)).toEqual([
      'https://example.com/first.png',
    ])
  })

  it('is taken at 1,024 characters, and skipped for the next one when it is longer', async () => {
    const longest = `/${'a'.repeat(1_023)}`
    expect(await iconsAskedFor(`${icon(longest)}${icon('/next.png')}`)).toEqual([`https://example.com${longest}`])
    fetchBinary.mockClear()
    expect(await iconsAskedFor(`${icon(`${longest}a`)}${icon('/next.png')}`)).toEqual(['https://example.com/next.png'])
  })

  it('is found without a search through the link tags after the last one that closes', async () => {
    const closed = `<head>${icon('/a.png')}`
    // The answer is the same either way, so the searched text is the only thing to look at.
    const search = vi.spyOn(String.prototype, 'match')
    const asked = await iconsAskedFor(`${closed}<link <link <link `)
    const searched = search.mock.contexts.map(String).filter((text) => text.includes('<head>'))
    search.mockRestore()

    expect(asked).toEqual(['https://example.com/a.png'])
    expect(searched).toEqual([closed])
  })
})
