import { describe, expect, it } from 'vitest'
import { canonicalizeSubredditUrl, subredditOf } from './redditCanonical'

const TARGET = 'https://www.reddit.com/r/rust/top/.rss?t=day'

describe('canonicalizeSubredditUrl — accepted forms', () => {
  it.each([
    ['bare', 'https://www.reddit.com/r/rust'],
    ['trailing slash', 'https://www.reddit.com/r/rust/'],
    ['slash dot rss', 'https://www.reddit.com/r/rust/.rss'],
    // The second shape production actually holds, alongside /r/<sub>/.rss.
    ['dot rss on the name', 'https://www.reddit.com/r/rust.rss'],
    ['new listing', 'https://www.reddit.com/r/rust/new/.rss'],
    ['top with another window', 'https://www.reddit.com/r/rust/top/.rss?t=week'],
    ['hot', 'https://www.reddit.com/r/rust/hot/.rss'],
    ['rising, no .rss', 'https://www.reddit.com/r/rust/rising'],
    ['controversial', 'https://www.reddit.com/r/rust/controversial/.rss'],
    ['no subdomain', 'https://reddit.com/r/rust/.rss'],
    ['old subdomain', 'https://old.reddit.com/r/rust/.rss'],
    ['np subdomain', 'https://np.reddit.com/r/rust/.rss'],
    ['http scheme', 'http://www.reddit.com/r/rust/.rss'],
    // The fused form, in the LISTING position. Reddit serves this exactly as it
    // serves the fused form on the subreddit name, and missing it left an add
    // passing through un-canonicalized onto a doc that a later migration run
    // would then report as a collision partner.
    ['fused listing .rss', 'https://www.reddit.com/r/rust/top.rss'],
    ['fused listing .rss, other listing', 'https://www.reddit.com/r/rust/new.rss'],
  ])('%s canonicalizes to the one endpoint', (_label, input) => {
    expect(canonicalizeSubredditUrl(input)).toBe(TARGET)
  })
})

describe('canonicalizeSubredditUrl — one resource, one string', () => {
  it('collapses case', () => {
    expect(canonicalizeSubredditUrl('https://www.reddit.com/r/Programming/.rss')).toBe(
      canonicalizeSubredditUrl('https://www.reddit.com/r/programming/.rss'),
    )
  })

  it('collapses combo order', () => {
    expect(canonicalizeSubredditUrl('https://www.reddit.com/r/rust+programming/.rss')).toBe(
      canonicalizeSubredditUrl('https://www.reddit.com/r/programming+rust/.rss'),
    )
  })

  it('collapses a duplicated combo to the single subreddit', () => {
    expect(canonicalizeSubredditUrl('https://www.reddit.com/r/rust+rust/.rss')).toBe(TARGET)
  })

  it('collapses case inside a combo', () => {
    expect(canonicalizeSubredditUrl('https://www.reddit.com/r/Rust+RUST/.rss')).toBe(TARGET)
  })

  it('sorts a combo deterministically', () => {
    expect(canonicalizeSubredditUrl('https://www.reddit.com/r/zebra+alpha/.rss')).toBe(
      'https://www.reddit.com/r/alpha+zebra/top/.rss?t=day',
    )
  })
})

describe('canonicalizeSubredditUrl — passes through untouched', () => {
  it.each([
    ['comment permalink', 'https://www.reddit.com/r/rust/comments/abc123/some_slug/.rss'],
    ['comment permalink, no .rss', 'https://www.reddit.com/r/rust/comments/abc123/some_slug'],
    ['user feed', 'https://www.reddit.com/u/someone/.rss'],
    ['user feed, long form', 'https://www.reddit.com/user/someone/.rss'],
    ['wiki page', 'https://www.reddit.com/r/rust/wiki/index'],
    ['unknown listing', 'https://www.reddit.com/r/rust/best/.rss'],
    ['too deep', 'https://www.reddit.com/r/rust/top/extra/.rss'],
    ['reddit root', 'https://www.reddit.com/'],
    ['non-reddit host', 'https://example.com/r/rust/.rss'],
    ['lookalike host', 'https://notreddit.com/r/rust/.rss'],
    ['suffix-attack host', 'https://reddit.com.evil.test/r/rust/.rss'],
    ['not a url', 'nonsense'],
    ['subreddit name with a dot', 'https://www.reddit.com/r/foo.bar/.rss'],
  ])('%s is returned unchanged', (_label, input) => {
    expect(canonicalizeSubredditUrl(input)).toBe(input)
  })
})

describe('subredditOf', () => {
  it('returns the normalized segment for a listing', () => {
    expect(subredditOf('https://old.reddit.com/r/Rust+Programming/new/.rss')).toBe(
      'programming+rust',
    )
  })
})

// The fused-listing form must not widen the closed positive set. A segment that
// merely ENDS in .rss is not automatically a listing.
describe('the fused listing form stays inside the closed set', () => {
  it.each([
    ['comments, fused', 'https://www.reddit.com/r/rust/comments.rss'],
    ['wiki, fused', 'https://www.reddit.com/r/rust/wiki.rss'],
  ])('%s is still returned unchanged', (_label, input) => {
    expect(canonicalizeSubredditUrl(input)).toBe(input)
  })
})
