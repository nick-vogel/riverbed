import { describe, expect, it } from 'vitest'
import { isRedditHostname, isRedditUrl } from './redditHostClass'

describe('isRedditHostname', () => {
  it('admits the apex', () => {
    expect(isRedditHostname('reddit.com')).toBe(true)
  })

  it.each(['www.reddit.com', 'old.reddit.com', 'np.reddit.com', 'oauth.reddit.com'])(
    'admits the subdomain %s',
    (host) => {
      expect(isRedditHostname(host)).toBe(true)
    },
  )

  it('is case-insensitive', () => {
    expect(isRedditHostname('WWW.Reddit.COM')).toBe(true)
  })

  it('ignores a fully-qualified root dot', () => {
    expect(isRedditHostname('www.reddit.com.')).toBe(true)
  })

  // The two cases a substring match would get wrong. These are the reason the
  // predicate compares a parsed hostname rather than calling `.includes()`.
  it('excludes a host that merely ends in the apex without a dot boundary', () => {
    expect(isRedditHostname('notreddit.com')).toBe(false)
  })

  it('excludes a host that merely starts with the apex', () => {
    expect(isRedditHostname('reddit.com.evil.test')).toBe(false)
  })

  it.each(['example.com', 'reddit.org', 'reddit.com.br', ''])('excludes %s', (host) => {
    expect(isRedditHostname(host)).toBe(false)
  })
})

describe('isRedditUrl', () => {
  it.each([
    'https://www.reddit.com/r/programming/.rss',
    'http://old.reddit.com/r/rust/top/.rss?t=day',
    'https://reddit.com',
    'https://np.reddit.com/r/webdev',
  ])('admits %s', (input) => {
    expect(isRedditUrl(input)).toBe(true)
  })

  it('tolerates surrounding whitespace', () => {
    expect(isRedditUrl('  https://www.reddit.com/r/rust/.rss  ')).toBe(true)
  })

  it.each([
    'https://notreddit.com/r/programming/.rss',
    'https://reddit.com.evil.test/r/programming/.rss',
    'https://example.com/feed.xml',
  ])('excludes %s', (input) => {
    expect(isRedditUrl(input)).toBe(false)
  })

  // A non-URL is not in the class. Failing closed here would exempt a feed from
  // the daily cadence instead of surfacing the bad value.
  it.each(['not a url', '', 'reddit.com/r/programming', '/r/programming/.rss'])(
    'excludes the unparseable input %j',
    (input) => {
      expect(isRedditUrl(input)).toBe(false)
    },
  )
})
