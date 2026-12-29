import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Feed } from '@/payload-types'
import { resolveFeedFavicon } from '@/lib/faviconResolver'
import { fetchAndDiscover, type FetchDeps } from '@/lib/feedFetcher'

// WHAT THIS CANNOT OBSERVE. The Payload below is a stand-in that only records
// what was created. `scripts/gate-favicons.mjs` stores a real favicon.
const fetchBinary = vi.fn()
const fetchPageHtml = vi.fn()
vi.mock('@/lib/feedFetcher', async (original) => ({
  ...(await original<typeof import('@/lib/feedFetcher')>()),
  fetchBinary: (...args: unknown[]) => fetchBinary(...args),
  fetchPageHtml: (...args: unknown[]) => fetchPageHtml(...args),
}))

const discoverIn = (html: string) =>
  fetchAndDiscover('https://example.com/blog/', 'interactive', {
    fetchImpl: async () => new Response(html, { status: 200 }),
    lookup: async () => ({ address: '93.184.216.34' }),
    now: () => 1_000_000,
    sleep: async () => {},
  } as FetchDeps)

const LINK = '<link rel="alternate" type="application/rss+xml" href="/feed">'

describe('finding 1', () => {
  it('finds the feed when the type holds a character code', async () => {
    const html = '<link rel="alternate" type="application/rss&#43;xml" href="/news/index.xml"/>'
    expect(await discoverIn(html)).toEqual({ feedUrl: 'https://example.com/news/index.xml' })
  })
})

describe('finding 2', () => {
  it.each([
    [
      'a script that joins strings',
      `<script>document.write('<link rel="alternate" type="application/rss+xml" href="' + url + '">')</script>`,
    ],
    [
      'a script with a template string',
      '<script>add(`<link rel="alternate" type="application/rss+xml" href=${url}>`)</script>',
    ],
    ['a comment', '<!-- <link rel=alternate type=application/rss+xml href=/old> -->'],
  ])('reads the page link, not the one in %s', async (_label, before) => {
    expect(await discoverIn(before + LINK)).toEqual({ feedUrl: 'https://example.com/feed' })
  })
})

describe('finding 3', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])
  beforeEach(() => {
    fetchBinary.mockReset()
    fetchPageHtml.mockReset()
  })

  it.each([
    ['without quotes', '<link rel=icon href=/icons/a.png>', 'https://example.com/icons/a.png'],
    ['with &amp;', '<link rel="icon" href="/icon?a=1&amp;b=2">', 'https://example.com/icon?a=1&b=2'],
  ])('stores the icon of a page that names it %s', async (_label, html, icon) => {
    fetchPageHtml.mockResolvedValue({ html, finalUrl: 'https://example.com/' })
    fetchBinary.mockImplementation(async (url: string) => (url === icon ? { buffer: PNG, finalUrl: url } : { error: 'HTTP 404' }))
    const sources: unknown[] = []
    const payload = {
      find: async () => ({ docs: [] }),
      create: async ({ data }: { data: { sourceUrl: string } }) => {
        sources.push(data.sourceUrl)
        return { id: 'domain' }
      },
      update: async () => ({}),
    } as unknown as Payload
    await resolveFeedFavicon(payload, { id: 'feed', url: 'https://example.com/feed' } as Feed, 'background')
    expect(sources).toEqual([icon])
  })
})
