import { describe, expect, it } from 'vitest'

import {
  DEFAULT_CANONICAL_ORIGIN,
  canonicalHref,
  canonicalLink,
  resolveCanonicalOrigin,
} from './canonical'

describe('resolveCanonicalOrigin', () => {
  it('falls back to the production apex when nothing is configured', () => {
    expect(resolveCanonicalOrigin({})).toBe('https://riverbedfeed.com')
  })

  it('never falls back to localhost, which is the whole reason it is not getServerSideURL', () => {
    expect(resolveCanonicalOrigin({})).not.toContain('localhost')
  })

  it('prefers NEXT_PUBLIC_SERVER_URL, then SERVER_URL', () => {
    expect(
      resolveCanonicalOrigin({ NEXT_PUBLIC_SERVER_URL: 'https://a.example', SERVER_URL: 'https://b.example' }),
    ).toBe('https://a.example')
    expect(resolveCanonicalOrigin({ SERVER_URL: 'https://b.example' })).toBe('https://b.example')
  })

  it('trims a trailing slash off the configured origin', () => {
    expect(resolveCanonicalOrigin({ SERVER_URL: 'https://b.example/' })).toBe('https://b.example')
  })

  it('treats an empty or whitespace value as unset', () => {
    expect(resolveCanonicalOrigin({ SERVER_URL: '   ' })).toBe(DEFAULT_CANONICAL_ORIGIN)
  })

  // Regression, RVBD-51 review round 1. The resolver floored only an ABSENT
  // value, so a configured-but-wrong one reached crawlers verbatim. These are
  // the two shapes that actually ship: `.env.example` sets
  // NEXT_PUBLIC_SERVER_URL to http://localhost:3000, and a hand-typed value
  // often loses its scheme.
  it('floors a loopback origin, however it is spelled', () => {
    for (const value of [
      'http://localhost:3000',
      'https://localhost:3000',
      'http://127.0.0.1:3000',
      'https://0.0.0.0',
      'http://[::1]:3000',
    ]) {
      expect(resolveCanonicalOrigin({ NEXT_PUBLIC_SERVER_URL: value })).toBe(DEFAULT_CANONICAL_ORIGIN)
    }
  })

  it('floors a value with no scheme, which would otherwise emit a RELATIVE href', () => {
    const origin = resolveCanonicalOrigin({ NEXT_PUBLIC_SERVER_URL: 'riverbedfeed.com' })
    expect(origin).toBe(DEFAULT_CANONICAL_ORIGIN)
    expect(canonicalHref('/features', origin).startsWith('https://')).toBe(true)
  })

  it('floors a value that is not a URL at all', () => {
    expect(resolveCanonicalOrigin({ SERVER_URL: 'not a url' })).toBe(DEFAULT_CANONICAL_ORIGIN)
  })

  it('floors a non-https scheme, because a canonical names the secure address', () => {
    expect(resolveCanonicalOrigin({ SERVER_URL: 'http://riverbedfeed.com' })).toBe(DEFAULT_CANONICAL_ORIGIN)
  })

  it('still accepts a real https origin, and drops any path it carried', () => {
    expect(resolveCanonicalOrigin({ SERVER_URL: 'https://staging.riverbedfeed.com' })).toBe(
      'https://staging.riverbedfeed.com',
    )
    expect(resolveCanonicalOrigin({ SERVER_URL: 'https://riverbedfeed.com/sub/path' })).toBe(
      'https://riverbedfeed.com',
    )
  })

  it('never emits a href a crawler cannot resolve, for any configured value', () => {
    for (const value of ['http://localhost:3000', 'riverbedfeed.com', 'not a url', '', '   ']) {
      const href = canonicalHref('/features', resolveCanonicalOrigin({ NEXT_PUBLIC_SERVER_URL: value }))
      expect(href).toBe('https://riverbedfeed.com/features')
    }
  })
})

describe('canonicalHref', () => {
  const origin = 'https://riverbedfeed.com'

  it('is self-referencing: a different route yields a different absolute URL', () => {
    const home = canonicalHref('/', origin)
    const demo = canonicalHref('/demo', origin)
    const post = canonicalHref('/blog/why-rss', origin)
    expect(home).toBe('https://riverbedfeed.com/')
    expect(demo).toBe('https://riverbedfeed.com/demo')
    expect(post).toBe('https://riverbedfeed.com/blog/why-rss')
    expect(new Set([home, demo, post]).size).toBe(3)
  })

  it('keeps the single trailing slash on the root and no trailing slash anywhere else', () => {
    expect(canonicalHref('/', origin)).toBe('https://riverbedfeed.com/')
    expect(canonicalHref('/features/', origin)).toBe('https://riverbedfeed.com/features')
    expect(canonicalHref('/blog/', origin)).toBe('https://riverbedfeed.com/blog')
  })

  it('strips query strings and fragments', () => {
    expect(canonicalHref('/blog?page=2', origin)).toBe('https://riverbedfeed.com/blog')
    expect(canonicalHref('/features#pricing', origin)).toBe('https://riverbedfeed.com/features')
    expect(canonicalHref('/demo?utm_source=x#top', origin)).toBe('https://riverbedfeed.com/demo')
  })

  it('collapses duplicate slashes and adds a missing leading one', () => {
    expect(canonicalHref('blog', origin)).toBe('https://riverbedfeed.com/blog')
    expect(canonicalHref('//blog//why-rss', origin)).toBe('https://riverbedfeed.com/blog/why-rss')
  })
})

describe('canonicalLink', () => {
  it('returns a rel="canonical" link whose href is absolute and route-specific', () => {
    const a = canonicalLink('/demo')
    const b = canonicalLink('/features')
    expect(a.rel).toBe('canonical')
    expect(b.rel).toBe('canonical')
    expect(a.href).toMatch(/^https:\/\/[^/]+\/demo$/)
    expect(b.href).toMatch(/^https:\/\/[^/]+\/features$/)
    expect(a.href).not.toBe(b.href)
  })
})
