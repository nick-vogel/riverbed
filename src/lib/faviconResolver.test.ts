import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Feed } from '@/payload-types'

import { resolveFeedFavicon } from './faviconResolver'

// Which icon a site's page gives, when the site has no `/favicon.ico`.
//
// WHAT THIS CANNOT OBSERVE. The fetches and Payload are stand-ins, so nothing here proves
// that an icon is stored or linked to its feed. `node scripts/gate-favicons.mjs` covers
// that through the real server.

const fetchBinary = vi.fn()
const fetchPageHtml = vi.fn()
vi.mock('./feedFetcher', () => ({
  FAVICON_TIMEOUT_MS: 3_000,
  fetchBinary: (...args: unknown[]) => fetchBinary(...args),
  fetchPageHtml: (...args: unknown[]) => fetchPageHtml(...args),
}))

const payload = { find: async () => ({ docs: [] }) } as unknown as Payload
const feed = { id: 'f1', url: 'https://example.com/feed' } as Feed

/** The addresses that were asked for an icon after `/favicon.ico`. */
const iconsAskedFor = async (html: string): Promise<string[]> => {
  fetchPageHtml.mockResolvedValue({ html, finalUrl: 'https://example.com/' })
  await resolveFeedFavicon(payload, feed, 'interactive')
  return fetchBinary.mock.calls.slice(1).map(([url]) => url)
}
const icon = (href: string) => `<link rel="icon" href="${href}">`

beforeEach(() => {
  fetchBinary.mockReset().mockResolvedValue({ finalUrl: '', notModified: false })
})

describe('the icon that a page names', () => {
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
