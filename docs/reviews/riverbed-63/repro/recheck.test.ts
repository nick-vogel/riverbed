import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchAndDiscover, type FetchDeps } from '@/lib/feedFetcher'

// WHAT THIS CANNOT OBSERVE. It counts how often an address is parsed against the
// address of the page. It does not measure time.
const link = (href: string) => `<link rel="alternate" type="application/rss+xml" href="${href}">`

const discoverIn = (html: string) =>
  fetchAndDiscover('https://example.com/news/page', 'interactive', {
    fetchImpl: async () => new Response(html, { status: 200 }),
    lookup: async () => ({ address: '93.184.216.34' }),
    now: () => 1_000_000,
    sleep: async () => {},
  } as unknown as FetchDeps)

afterEach(() => {
  vi.unstubAllGlobals()
})

const countParses = () => {
  const seen = { count: 0 }
  const note = (base: unknown) => {
    if (base !== undefined) seen.count++
  }
  vi.stubGlobal(
    'URL',
    new Proxy(URL, {
      construct: (target, [url, base]: [string, string?]) => {
        note(base)
        return new target(url, base)
      },
      get: (target, key) => {
        if (key !== 'canParse' && key !== 'parse') return Reflect.get(target, key) as unknown
        return (url: string, base?: string) => {
          note(base)
          return target[key](url, base)
        }
      },
    }),
  )
  return seen
}

describe('finding 1: broken feed addresses on one page', () => {
  it('still finds a good link after a few broken ones', async () => {
    expect(await discoverIn(link('//[').repeat(3) + link('/feed'))).toEqual({ feedUrl: 'https://example.com/feed' })
  })

  it('does not parse every one of 500', async () => {
    const seen = countParses()
    expect(await discoverIn(link('//[').repeat(500))).toEqual({ error: 'no feed link found' })
    expect(seen.count).toBeLessThanOrEqual(10)
  })
})
