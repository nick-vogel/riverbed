// Subreddit canonicalization (Phase 2, Step 2 — AC 8).
//
// Every spelling of one subreddit listing collapses to ONE endpoint:
//
//     https://www.reddit.com/r/<sub>/top/.rss?t=day
//
// Why `top/.rss?t=day` and not `new`: the feed is polled once a day (AC 9), and
// `new` returns whatever happened to be posted in the last few minutes, so a
// daily poll of `new` on a busy subreddit misses almost everything. `top?t=day`
// returns the day's best, which is what a once-daily fetch should carry.
//
// This is NOT `canonicalizeFeedUrl`. That one is a pure dedupe-key function
// whose contract (lowercase host, strip fragment, drop utm_*) must not change;
// this one REWRITES the resource being fetched, and runs before it.

import { isRedditHostname } from './redditHostClass'

// The listing types Reddit serves an .rss for. The positive set is closed on
// purpose: anything not enumerated here passes through untouched, so a comment
// permalink, a wiki page or a future URL shape is never silently rewritten into
// a listing it is not.
const LISTINGS = new Set(['new', 'hot', 'top', 'rising', 'controversial'])

// Reddit subreddit names are letters, digits and underscore. A `+` combo joins
// several. Anything else (a dot, a slash-escaped char, punctuation) means this
// is not a plain subreddit reference and we leave it alone.
const SUBREDDIT_PART = /^[A-Za-z0-9_]+$/

// Split on `+`, lowercase, drop duplicates, sort, rejoin.
//
// Both rules are load-bearing. Reddit resolves subreddit names
// case-insensitively, and `/r/a+b` and `/r/b+a` are one resource, so without
// them one subreddit occupies two feed docs and burns two of the day's fetches.
// Returns null when any part is not a plain subreddit name.
const normalizeSubreddit = (raw: string): string | null => {
  const parts = raw.split('+')
  if (parts.length === 0) return null
  for (const part of parts) {
    if (!SUBREDDIT_PART.test(part)) return null
  }
  const unique = [...new Set(parts.map((p) => p.toLowerCase()))]
  unique.sort()
  return unique.join('+')
}

// Pull the subreddit out of the path segments after `/r/`, tolerating the two
// shapes production actually holds: `/r/<sub>/.rss` and `/r/<sub>.rss`.
// A subreddit name cannot contain a dot, so stripping a trailing `.rss` off the
// name segment is unambiguous.
const readSubredditSegment = (segment: string): string | null => {
  const bare = segment.endsWith('.rss') ? segment.slice(0, -'.rss'.length) : segment
  return normalizeSubreddit(bare)
}

// A single path segment naming a listing, with or without a `.rss` suffix
// fused onto it. Reddit serves both `/r/rust/top/.rss` and `/r/rust/top.rss`,
// exactly as it serves both `/r/rust/.rss` and `/r/rust.rss`, so the fused form
// has to be recognized in BOTH positions or an add of the second shape passes
// through un-canonicalized and occupies a non-canonical feed doc.
const isListingSegment = (segment: string): boolean => {
  const bare = segment.endsWith('.rss') ? segment.slice(0, -'.rss'.length) : segment
  return LISTINGS.has(bare.toLowerCase())
}

// True when the remaining path after `/r/<sub>` is a listing this rewriter
// recognizes. Accepts nothing at all, `.rss` alone, a listing name (with or
// without a fused `.rss`), or a listing name followed by a separate `.rss`.
const isRecognizedTail = (tail: string[]): boolean => {
  if (tail.length === 0) return true
  if (tail.length === 1) return tail[0] === '.rss' || isListingSegment(tail[0])
  if (tail.length === 2) return LISTINGS.has(tail[0].toLowerCase()) && tail[1] === '.rss'
  return false
}

const CANONICAL_SUBREDDIT_HOST = 'www.reddit.com'

// The canonical endpoint for an already-normalized subreddit segment.
export function subredditFeedUrl(subreddit: string): string {
  return `https://${CANONICAL_SUBREDDIT_HOST}/r/${subreddit}/top/.rss?t=day`
}

// The normalized subreddit segment for `input`, or null when `input` is not a
// subreddit listing this rewriter owns. Callers that need to know WHETHER a URL
// is subreddit-shaped (the migration's population and collision detection) use
// this rather than string-matching the output of `canonicalizeSubredditUrl`.
export function subredditOf(input: string): string | null {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  if (!isRedditHostname(url.hostname)) return null

  const segments = url.pathname.split('/').filter(Boolean)
  // `/r/<sub>` at minimum. `/u/<name>`, `/user/<name>`, `/` and everything else
  // is not ours.
  if (segments.length < 2 || segments[0].toLowerCase() !== 'r') return null

  const subreddit = readSubredditSegment(segments[1])
  if (!subreddit) return null

  // A comment permalink is `/r/<sub>/comments/<id>/<slug>` — `/r/`-shaped, but
  // not a listing, so it falls out here and passes through unchanged.
  if (!isRecognizedTail(segments.slice(2))) return null

  return subreddit
}

/**
 * The placeholder title a subreddit feed carries until its first resolved poll
 * (Phase 3, AC 17).
 *
 * ONE HELPER, TWO CALL SITES, and that is load-bearing rather than tidiness.
 * `addFeedForUser` WRITES this value because a subreddit add never fetches, so
 * there is no publisher title to use; the scheduled poll later READS it back to
 * decide whether the stored title is still a placeholder it may overwrite. Two
 * independent spellings would not fail loudly. They would simply mean the poll
 * never recognizes the placeholder, so `r/rustjerk` stays lowercase forever
 * while every test that checks either site alone keeps passing. Same doctrine
 * as `feedHealth.ts`: two derivation sites, one source.
 *
 * Takes the ALREADY-NORMALIZED segment (lowercased, `+` deduped and sorted), so
 * it is a pure formatter and the normalization rule lives in exactly one place.
 */
export function subredditPlaceholderTitle(subreddit: string): string {
  return `r/${subreddit}`
}

/**
 * The placeholder this URL's feed would carry, or null when the URL is not a
 * subreddit listing.
 *
 * The poll path's discriminator. It reconstructs the expected placeholder from
 * the feed's OWN url rather than testing the stored title against a loose
 * `/^r\//` pattern, so a title that happens to look like some other subreddit's
 * placeholder is never mistaken for this feed's.
 */
export function subredditPlaceholderTitleFor(input: string): string | null {
  const subreddit = subredditOf(input)
  return subreddit ? subredditPlaceholderTitle(subreddit) : null
}

// Rewrite a subreddit listing URL to the canonical endpoint. Anything this
// rewriter does not own is returned EXACTLY as given, including its whitespace,
// so the caller can treat "unchanged" as "not a subreddit".
export function canonicalizeSubredditUrl(input: string): string {
  const subreddit = subredditOf(input)
  return subreddit ? subredditFeedUrl(subreddit) : input
}
