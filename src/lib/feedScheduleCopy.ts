// The user-facing copy for throttled and Reddit-scheduled feeds (Phase 3,
// ACs 14, 16 and 16a). Approved by Nick at Gate A, 2026-08-06.
//
// ONE MODULE, FOUR SURFACES. Manage feeds (the rate-limited row), the add flow
// (the schedule notice), the reader's scope Refresh and Manage feeds' per-feed
// Refresh all render strings from here. They are exported as constants rather
// than written inline because AC 16a's message appears on TWO surfaces and a
// message on only one of them leaves the other silently dead: the whole defect
// this phase exists to close. Two spellings of the same sentence is the same
// bug with a longer fuse.
//
// NO EM-DASHES anywhere in this file's strings (repo copy rule). Restructure
// the sentence instead.
//
// This module is imported by React CLIENT components, so it must stay free of
// the Payload server graph. Pure strings and pure predicates only.

import type { Feed } from '../payload-types'

import { isRateLimitSuppressionLive } from './feedHealth'
import type { FeedHealthInput } from './feedHealth'
import { isRedditUrl } from './redditHostClass'
import { subredditOf } from './redditCanonical'

/**
 * What the copy layer reads: the health verdict's two fields, plus the URL that
 * decides which variant applies.
 *
 * `url` is INDEXED OFF THE GENERATED TYPE rather than hand-declared as
 * `string | null`, the same discipline `FeedHealthInput` uses two files over and
 * for the same failure. Hand-declared and optional, a later `generate:types`
 * run that renamed or dropped `Feeds.url` would leave every call site compiling
 * cleanly while `feed.url` arrived undefined, so every throttled Reddit feed
 * would silently fall back to the generic host copy. The unit tests build their
 * own literals and would stay green; only a browser gate would notice. Indexing
 * turns that drift into a compile error in this file.
 */
type FeedCopyInput = FeedHealthInput & {
  url?: Feed['url'] | null
}

// Compile-time proof that a real `Feed` still satisfies the shape above, so the
// indexed types cannot quietly stop matching the collection. Same guard, and
// same reasoning, as `_feedSatisfiesHealthInput` in `feedHealth.ts`: the
// assignment alone would not catch a renamed field, which is why the members
// are indexed rather than restated.
const _feedSatisfiesCopyInput = (feed: Feed): FeedCopyInput => feed
void _feedSatisfiesCopyInput

/**
 * THE VOICE: "scheduled, not broken" (Gate A, 2026-08-06).
 *
 * Every string leads with the schedule rather than with the limit, so a
 * throttled feed reads as working on a slower cadence instead of failing. That
 * is the entire point of AC 14: the red "Cannot be reached" mark is wrong for a
 * feed that is being fetched exactly as often as its host allows.
 */

// AC 14, variant one: any throttling host. Says nothing Reddit-specific,
// because Phase 1 built rate-limiting generically and Reddit is only the host
// class that hits it in practice.
export const THROTTLED_HOST_NOTICE = 'On a slower schedule. This host limits how often Riverbed can fetch this feed.'

// AC 14, variant two: a Reddit-hosted feed. Adds the cadence and what the feed
// actually carries, which the generic variant cannot promise.
export const THROTTLED_REDDIT_NOTICE =
  "On a slower schedule. Reddit limits how often Riverbed can fetch this feed, so it updates once a day with the day's top posts."

// AC 16, variant one: any Reddit-hosted URL. Keys on HOST, so it is honest for
// a /u/<name> feed or a comment permalink, neither of which gets the canonical
// top-posts endpoint.
export const ADD_REDDIT_NOTICE = 'Reddit feeds update once a day.'

// AC 16, variant two: a subreddit-shaped URL, which does get the canonical
// `top/.rss?t=day` endpoint, so it can promise the day's top posts.
//
// "within a day" rather than "tomorrow": Phase 2 made a newly added subreddit
// due IMMEDIATELY, but its first fill can still be minutes away behind the 60
// second budget, and its steady state is once daily. "Tomorrow" would be wrong
// in both directions.
export const ADD_SUBREDDIT_NOTICE =
  "Reddit feeds update once a day. This one carries the day's top posts. Expect the first batch within a day."

// AC 16a: identical on BOTH refresh surfaces, by construction.
export const REFRESH_REDDIT_NOTICE =
  'Reddit feeds update once a day on a set schedule. There is nothing new to fetch right now.'

/**
 * The Manage feeds notice for a feed, or null when the feed is not throttled.
 *
 * SELECTS ON A LIVE `rateLimitedAt` ALONE, never on `consecutiveFailures`
 * (Gate A decision 4). The two are independent axes and the elevated-counter
 * case is the TYPICAL Reddit steady state, because a 429 neither increments the
 * counter nor resets it. Keying the variant on the counter would therefore
 * route a normally-throttled feed into failure copy.
 *
 * NO DATE IS RETURNED, and none may be rendered (Gate A decision 2). A
 * permanently blocked subreddit re-stamps `rateLimitedAt` every day, so the
 * value is always fresh even when the block is months old. "Limited since
 * <date>" would state a start date that is simply false, and "Last limited
 * <date>" reads as yesterday's news every day while adding nothing the cadence
 * sentence does not already carry. This is also what closes Phase 2's carried
 * requirement that the copy read sensibly for a stamp of ARBITRARY age: it
 * reads sensibly because it does not depend on the stamp's age at all.
 *
 * Returns null once suppression ages out, which is deliberate. A Reddit feed
 * whose stamp is no longer live falls through to the ordinary failing-mark
 * treatment like any other feed, and must NOT be routed into this copy.
 */
export function throttledNoticeFor(
  feed: FeedCopyInput | null | undefined,
  now: number = Date.now(),
): string | null {
  if (!feed) return null
  if (!isRateLimitSuppressionLive(feed.rateLimitedAt, now)) return null
  return feed.url && isRedditUrl(feed.url) ? THROTTLED_REDDIT_NOTICE : THROTTLED_HOST_NOTICE
}

/**
 * The add-flow schedule notice for a URL, or null when it is not Reddit-hosted.
 *
 * The split is HOST first, then subreddit shape, and the order matters. The
 * host class is deliberately wider than the canonicalized set: `/u/<name>` and
 * comment permalinks are Reddit-hosted, so they inherit the daily cadence
 * (which keys on host), but they never reach the canonical `top/.rss?t=day`
 * endpoint, so promising them the day's top posts would be false.
 */
export function addScheduleNoticeFor(url: string): string | null {
  if (!isRedditUrl(url)) return null
  return subredditOf(url) ? ADD_SUBREDDIT_NOTICE : ADD_REDDIT_NOTICE
}
