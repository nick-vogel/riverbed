// The Reddit host class, defined ONCE (Phase 2, Step 1).
//
// Every "reddit.com hosts", "any reddit.com subdomain" and "Reddit-hosted" in
// the rate-limits spec means exactly this predicate. ACs 9, 9a, 10, 11, 12 and
// 13 all consume it, so a second definition anywhere is a bug: the whole point
// is that the poller, the refresh paths, the favicon resolver, the 403 carve-out
// and the migration agree on the same set of hosts.
//
// Matched on the PARSED hostname, never as a substring. A substring match would
// admit `notreddit.com` and `reddit.com.evil.test`, which is how a host-class
// check becomes an SSRF-adjacent footgun rather than a scheduling rule.

const REDDIT_APEX = 'reddit.com'

// The outcome the per-feed refresh route reports for a Reddit-hosted feed (AC 11):
// not fetched, and not a failure, because the feed is on a once-daily contract.
export const REDDIT_NON_FETCH_OUTCOME = 'reddit-scheduled'

// True when `hostname` is `reddit.com` itself or any subdomain of it. Expects
// an already-parsed hostname (no scheme, no port, no trailing dot handling
// beyond the strip below), which is what `new URL(...).hostname` yields.
export function isRedditHostname(hostname: string): boolean {
  // A fully-qualified name may carry a root dot (`reddit.com.`); URL keeps it,
  // and DNS treats it as the same host, so neither should escape the class.
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return host === REDDIT_APEX || host.endsWith(`.${REDDIT_APEX}`)
}

// True when `input` parses as a URL whose host is in the Reddit class.
// Anything unparseable is NOT in the class: this predicate only ever widens
// scheduling and skips fetches, so failing closed would silently exempt a feed
// from the daily cadence rather than fail loudly.
export function isRedditUrl(input: string): boolean {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return false
  }
  return isRedditHostname(url.hostname)
}
