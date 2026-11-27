import { isRedditHostname } from './redditHostClass'

// How many posts a feed seeds into the reader when it is FIRST added.
//
// Adding a feed used to ingest every entry its XML exposed, unbounded. A bulk
// OPML import of a few hundred feeds therefore dumped thousands of items into
// the unread count in one go, and a single generous publisher (Figma's release
// notes carry 436 items in the dev corpus) buried everything else.
//
// This bounds the INITIAL SEED only. Ongoing polling is deliberately not capped:
// a reader that silently drops articles published between two polls is worse
// than one with a big unread count, and the seed is the only place the volume is
// a user's explicit choice rather than the publisher's.
//
// Why a count and not a date window: a date filter reads better in principle but
// fails exactly where it is used. Measured across the 36 real feeds in the dev
// corpus, a 30-day window returns NOTHING for 8 of them, because plenty of feeds
// publish rarely or have gone dormant (median 3 days since the newest item, but
// the worst is 858). Adding a feed and seeing an empty list reads as a broken
// add. A count always returns up to N of whatever exists.
export const POST_LIMIT_OPTIONS = [10, 25, 50] as const

export type PostLimit = (typeof POST_LIMIT_OPTIONS)[number]

export const DEFAULT_POST_LIMIT: PostLimit = 25

/**
 * Does the Add Feed dialog show its "Posts to start with" control for this URL?
 * (Nick, walkthrough 2026-08-06.)
 *
 * ⚠ **A UI RULE, NOT THE SEED RULE, AND IT DELIBERATELY OVER-HIDES.** The seed
 * rule is `subredditOf` (`redditCanonical.ts`), which is what `addFeedForUser`
 * branches on; this is a strict SUPERSET of it and the two must never be
 * substituted for one another. Naming it for the affordance rather than for the
 * limit is the guard: a helper called something like `postLimitAppliesTo`, sat
 * in this file, invites a later reader to branch the FLOOR on it in
 * `feedActions.ts`, which would hand a comment permalink a 25-hour window in
 * place of a count floor and hide every item on that feed older than a day —
 * with every existing test still green, because none of them add a permalink.
 *
 * WHY THE CONTROL GOES AWAY AT ALL. The limit is implemented as the
 * subscriber's history floor, and `addFeedForUser` skips that query outright for
 * a subreddit listing, using `subredditSeedFloor` instead. The canonical
 * `top/.rss?t=day` endpoint is already bounded to one day's posts, so the
 * 10/25/50 choice changes nothing there. A control that changes nothing is worse
 * than an absent one, because the user reads it as a promise.
 *
 * WHY WIDER THAN `subredditOf`. It hides on REDDIT HOST PLUS A LEADING `/r`
 * SEGMENT, so it fires at `reddit.com/r` — before a subreddit name has been
 * typed at all — rather than waiting for a complete listing URL. Nick asked for
 * the earliest signal (2026-08-06): keyed on `subredditOf` the field was still
 * present through `reddit.com/r/` and vanished on the next keystroke, which
 * reads as a glitch while typing.
 *
 * WHAT THAT COSTS, stated rather than hidden: a COMMENT PERMALINK
 * (`/r/<sub>/comments/…`) is `/r`-shaped but is not canonicalized, so it takes
 * the ordinary fetch and seed path where the limit really does apply. Its
 * control is hidden and the add takes `DEFAULT_POST_LIMIT` — which is TRUE only
 * because `effectivePostLimit` below enforces it. Accepted knowingly: adding a
 * permalink as a feed is rare, and the alternative was a field that appears and
 * disappears as the user types one URL.
 *
 * `/u/<name>` and `/user/<name>` KEEP the control. They are Reddit-hosted but
 * never `/r`-shaped, so nothing about them suggests a subreddit at any point
 * during typing, and the limit applies to them in full.
 *
 * An empty or unparseable field keeps the control: the user is still typing, and
 * hiding a field on a value that is not yet a URL is worse than showing one.
 */
export const showsPostLimitControl = (url: string): boolean => {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    return true
  }
  if (!isRedditHostname(parsed.hostname)) return true
  return parsed.pathname.split('/').filter(Boolean)[0]?.toLowerCase() !== 'r'
}

// Accepts only a value the UI actually offers. Anything else (absent, a string,
// a hand-rolled API call asking for 10000) becomes the default rather than an
// error: the limit is a preference, and a bad one should not fail an otherwise
// valid add. Callers that need to reject invalid input should validate before
// calling this.
export const coercePostLimit = (value: unknown): PostLimit => {
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULT_POST_LIMIT
  return (POST_LIMIT_OPTIONS as readonly number[]).includes(n) ? (n as PostLimit) : DEFAULT_POST_LIMIT
}

/**
 * The limit an add actually SUBMITS: the user's choice when the control is on
 * screen, the default when it is not.
 *
 * ⚠ **THIS EXISTS BECAUSE HIDING A CONTROL DOES NOT UNSET IT, AND THE GAP WAS A
 * REAL DEFECT** (review, 2026-08-06). `postLimit` is one piece of state shared by
 * both of the dialog's tabs and reset only when the dialog closes, so a user
 * could set 50 — on the URL tab before pasting, or on the OPML tab and then
 * switch back — paste a comment permalink, and submit 50 with no control on
 * screen and no way to see or change it. A permalink is NOT a subreddit, so the
 * server honours that 50 and seeds a 50-item floor. The hide would have been a
 * lie in the one direction nobody would check, because every assertion about it
 * was about what is DRAWN.
 *
 * It is a no-op for a real subreddit add, where `addFeedForUser` ignores
 * `postLimit` entirely. The case it is FOR is the over-hidden remainder: the
 * permalink, and any other `/r`-shaped URL the canonicalizer does not own. What
 * the user can no longer see, they can no longer be held to.
 *
 * Takes a bare `number` because that is what the dialog's state holds, and
 * launders it through `coercePostLimit` so the return is always a value the UI
 * actually offers. Declared after that helper deliberately: the alternative is a
 * forward reference that works only because the body runs later.
 */
export const effectivePostLimit = (url: string, chosen: number): PostLimit =>
  showsPostLimitControl(url) ? coercePostLimit(chosen) : DEFAULT_POST_LIMIT

/**
 * How far back a SUBREDDIT add sets its subscriber's floor (Phase 3, AC 17).
 *
 * THE ONE NUMBER IN THIS PHASE WORTH UNDERSTANDING, because both directions of
 * getting it wrong are silent and neither shows up as an error:
 *
 *   * TOO HIGH (for example the add instant itself) and the feed reads EMPTY
 *     for a day. The canonical endpoint is `top/.rss?t=day`, whose entries are
 *     dated across the PREVIOUS 24 hours, so a floor at T hides every single
 *     one of them. The user adds a subreddit and sees nothing, which is
 *     indistinguishable from a broken add;
 *   * TOO LOW (or null) and a REUSED feed doc floods the new subscriber with
 *     months of unread posts. The floor filters the shared `items` collection,
 *     not the fetch, and a subreddit doc accrues roughly 25 items a day
 *     forever. This is reachable, not theoretical: Phase 2's collision report
 *     has Nick unsubscribe a doc, and a later re-add lands on a months-old one.
 *
 * `T - 24h` is the exact boundary. The extra hour is margin for clock skew
 * between us and Reddit and for a cached listing, and it costs about one extra
 * item.
 *
 * A NAMED CONSTANT rather than an inline literal, mirroring
 * `RATE_LIMIT_SUPPRESSION_MAX_AGE_MINUTES`, so the reasoning above has somewhere
 * to live and the value can be asserted by name in a test.
 */
export const SUBREDDIT_SEED_FLOOR_HOURS = 25

/**
 * The floor for a subreddit add: the add instant minus the window above.
 *
 * Takes the instant explicitly rather than calling `Date.now()` itself, so the
 * caller stamps once and a test can pin it.
 */
export const subredditSeedFloor = (addedAt: number): string =>
  new Date(addedAt - SUBREDDIT_SEED_FLOOR_HOURS * 60 * 60 * 1000).toISOString()

// The subscriber's history floor: the publish date of the Nth newest item they
// should see, or null when the feed has fewer than N items and no floor is
// needed. `dates` may arrive in any order and may contain nulls.
//
// This is what makes the limit mean something on a SHARED item pool. Capping
// the seed alone fails twice over: a feed already in the collection is never
// re-seeded, so a new subscriber inherits its entire history, and the poll loop
// re-inserts every entry the publisher still exposes, refilling a capped seed
// within the hour. A floor is per-subscriber and hides rather than drops, so
// nothing is destroyed for anyone else.
export const seedFloorFrom = (dates: (string | null | undefined)[], limit: number): string | null => {
  if (limit <= 0) return null
  const stamps = dates
    .map((d) => (d ? Date.parse(d) : Number.NaN))
    .filter((n) => !Number.isNaN(n))
    .sort((a, b) => b - a)
  // Fewer dated items than the limit: nothing to hide, so no floor. Undated
  // items are excluded from the ranking for the same reason they sort last in
  // `newestItems`: they cannot be ordered, so letting them consume a slot would
  // push the floor to a later date than the subscriber asked for.
  //
  // Excluding them here does NOT mean a floor lets them through on its own. A
  // Mongo range comparison matches neither null nor a missing field, so the
  // query side has to re-admit them explicitly; see `itemAtOrAfter` in
  // unreadSummary.ts.
  if (stamps.length < limit) return null
  return new Date(stamps[limit - 1]).toISOString()
}

// The newest `limit` entries, newest first.
//
// This SORTS rather than trusting feed order. RSS and Atom conventionally list
// newest first but neither spec requires it, and a feed that lists oldest-first
// would otherwise seed the 25 oldest posts, which looks identical to a broken
// import and is silent. Undated entries sort last so a dated post is never
// dropped in favour of one with no date at all (99.7% of the dev corpus carries
// a date, so this is the rare tail, not the common case), and ties keep their
// original relative order so the result is deterministic for a given feed.
//
// Note there is deliberately no `items.length <= limit` fast path. It would skip
// the sort, so a short oldest-first feed came back oldest-first while a long one
// came back newest-first: the same function returning two different orderings
// depending on feed size, which is exactly the kind of thing a caller relies on
// once and is then wrong about forever.
export const newestItems = <T extends { publishedAt?: string }>(items: T[], limit: number): T[] => {
  if (limit <= 0) return []

  const stamped = items.map((item, index) => {
    const parsed = item.publishedAt ? Date.parse(item.publishedAt) : Number.NaN
    return { item, index, at: Number.isNaN(parsed) ? null : parsed }
  })

  stamped.sort((a, b) => {
    if (a.at === null && b.at === null) return a.index - b.index
    if (a.at === null) return 1
    if (b.at === null) return -1
    if (a.at !== b.at) return b.at - a.at
    return a.index - b.index
  })

  return stamped.slice(0, limit).map((s) => s.item)
}
