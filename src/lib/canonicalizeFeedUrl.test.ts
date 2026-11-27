import { describe, expect, it } from 'vitest'

import { canonicalizeFeedUrl } from './canonicalizeFeedUrl'

describe('canonicalizeFeedUrl', () => {
  it('lowercases scheme and host but not the path', () => {
    expect(canonicalizeFeedUrl('HTTPS://Example.COM/Feed.XML')).toBe('https://example.com/Feed.XML')
  })

  it('strips the fragment', () => {
    expect(canonicalizeFeedUrl('https://example.com/feed#section')).toBe(
      'https://example.com/feed',
    )
  })

  it('strips a trailing slash on paths', () => {
    expect(canonicalizeFeedUrl('https://example.com/feed/')).toBe('https://example.com/feed')
    expect(canonicalizeFeedUrl('https://example.com/feed///')).toBe('https://example.com/feed')
  })

  it('collapses a bare origin with and without trailing slash to one key', () => {
    expect(canonicalizeFeedUrl('https://example.com/')).toBe('https://example.com')
    expect(canonicalizeFeedUrl('https://example.com')).toBe('https://example.com')
  })

  it('drops utm_* params (case-insensitive) and preserves the rest in order', () => {
    expect(
      canonicalizeFeedUrl('https://example.com/feed?utm_source=x&format=rss&UTM_Medium=y&page=2'),
    ).toBe('https://example.com/feed?format=rss&page=2')
  })

  it('preserves a meaningful query on the root path', () => {
    expect(canonicalizeFeedUrl('https://example.com/?feed=rss2')).toBe(
      'https://example.com/?feed=rss2',
    )
  })

  it('trims surrounding whitespace', () => {
    expect(canonicalizeFeedUrl('  https://example.com/feed \n')).toBe('https://example.com/feed')
  })

  it('throws on garbage input', () => {
    expect(() => canonicalizeFeedUrl('not a url')).toThrow()
  })
})
