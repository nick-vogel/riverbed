import type { Feed } from '../payload-types'

/**
 * When a feed is unhealthy enough to wear a mark in the UI (spec AC 38).
 *
 * TWO DERIVATION SITES, ONE SOURCE OF THE NUMBER. The sidebar's verdict is
 * computed server-side in `computeUnreadSummary` and shipped as
 * `SummaryFeed.failing`; Manage feeds derives its own from the
 * `consecutiveFailures` its existing `depth=2` fetch already returns, because
 * that panel is client-fetched by construction and adding a second delivery
 * path for one boolean would be worse. Both import THIS constant, so neither
 * the threshold nor the suppression rule can drift. A third importer is a
 * review finding, not a style call — the raw counter is deliberately not
 * shipped to the client for the sidebar, precisely so the threshold cannot be
 * re-invented downstream.
 *
 * ONE THING THE TWO SITES DO NOT SHARE: THE CLOCK. Since suppression gained a
 * staleness bound, the verdict depends on `now`, and the two sites default it
 * differently — the sidebar to the SERVER's clock, Manage feeds to the
 * BROWSER's. A client clock off by more than the window will disagree with the
 * sidebar, so the same feed can wear a mark on one surface and not the other.
 *
 * The direction of that disagreement is NOT uniformly safe, and it is worth
 * being exact because the temptation is to assume it is. For a FRESH stamp, a
 * skewed client over-reports: it drops suppression and shows a mark the server
 * hides. But for a stamp already past the window, `Math.abs` folds it back
 * inside when the client is slow by roughly its excess age, so the client
 * UNDER-reports and hides a mark the sidebar shows. Worked example at a 72h
 * window: a stamp 100h old on a browser 50h slow computes |100h - 50h| = 50h,
 * still inside, so Manage feeds suppresses while the server marks.
 *
 * Accepted rather than fixed. Both cases need a clock wrong by tens of hours,
 * and the second also needs an already-abandoned feed. No client-side formula
 * can correct for an untrusted clock, so the real fix is threading a
 * server-supplied timestamp into the panel, which is meaningful work for a rare
 * fault. Pass `now` explicitly if a caller ever needs the two to agree exactly.
 *
 * WHY 2, AND WHAT IT COSTS IN REAL TIME. `pollFeeds` backs a feed off
 * exponentially — `effectiveIntervalMinutes` is the base interval doubled per
 * consecutive failure — so the counter is not a clock and the mark's timescale
 * is hours or days, never minutes. THE NUMBER DEPENDS ON THE HOST CLASS, and
 * since the Reddit rate-limit spec there are two:
 *
 *   * on the HOURLY default, it takes ~3 hours after the last success for a
 *     dead feed to reach 2 and earn the mark (first failure at ~1h, second at
 *     ~2h later), and a feed that recovers keeps the mark for 4-24 hours, until
 *     its next SCHEDULED poll actually succeeds and resets the counter to 0;
 *   * on the DAILY Reddit cadence (AC 9), the same two failures take about TWO
 *     DAYS, because the base interval is 1440 minutes rather than 60. A
 *     genuinely dead subreddit therefore reads healthy for roughly two days
 *     before it earns the mark.
 *
 * The two-day figure is a consequence of the daily cadence, accepted by the
 * rate-limits spec in its own words, not a regression to fix here. It is also
 * mostly moot in practice: a throttled Reddit feed is suppressed by
 * `rateLimitedAt` long before the counter matters, and it is the genuinely dead
 * subreddit, not the blocked one, that waits the two days.
 *
 * All of these numbers are stated, accepted, and put in front of Nick at the
 * phase's walkthrough — they are his veto point, not a detail. 1 would mark
 * faster and flap on every transient blip; that tradeoff is a one-line change
 * here if the walkthrough asks for it.
 *
 * NEVER `lastStatus`. The counter is written by the SCHEDULED poll alone
 * (`runPollCycle` in pollFeeds.ts), whereas `lastStatus` is written by both fetch paths —
 * keying on it would let a user-initiated kick paint the mark, which is the
 * kick-written health field the spec explicitly rejected.
 *
 * TWO INPUTS SINCE THE REDDIT RATE-LIMIT SPEC (AC 2), NOT ONE. An upstream HTTP
 * 429 is not a failure, so `rateLimitedAt` SUPPRESSES the mark outright, at any
 * counter value. The counter rule alone is not enough and the gap is not
 * hypothetical: a 429 neither succeeds nor resets, so every feed already at or
 * above the threshold when it starts being throttled would stay marked forever.
 * Phase 0 measured that this describes every Reddit feed in production today.
 *
 * `rateLimitedAt` is itself scheduled-only for the same reason the counter is
 * (`pollFeeds.ts` gates the SET on `source === 'scheduled'`), so suppression
 * cannot be triggered by a user tapping Refresh.
 *
 * Suppression is also BOUNDED IN TIME — see
 * `RATE_LIMIT_SUPPRESSION_MAX_AGE_MINUTES` below. A stale stamp means nobody is
 * polling the feed any more, and a suppression nobody can lift is worse than a
 * mark.
 *
 * THE SUPPRESSION LIVES HERE, IN THE PREDICATE, NOT AT THE CALL SITES. Adding
 * `&& !rateLimitedAt` at each of the two derivations is exactly the drift this
 * shared predicate exists to prevent.
 */
export const FEED_FAILING_THRESHOLD = 2

/**
 * The two fields the verdict reads, structurally.
 *
 * DELIBERATELY NOT `Pick<Feed, ...>`, though a `Feed` satisfies it (asserted
 * below). `Feed` declares `consecutiveFailures` as required and non-null, which
 * is true of a freshly written doc but NOT of every doc this predicate sees: a
 * `select` projection that omitted the field, or a doc predating it, both
 * arrive with it absent. A `Pick` would make that case impossible to express,
 * and therefore impossible to test, while doing nothing to stop it happening.
 */
export type FeedHealthInput = {
  consecutiveFailures?: Feed['consecutiveFailures'] | null
  rateLimitedAt?: Feed['rateLimitedAt']
}

// Compile-time proof that the loosened shape still accepts a real Feed, so the
// two derivation sites cannot drift away from the generated type unnoticed.
//
// This assignment alone is NOT enough, which is why the field types above are
// indexed off `Feed` rather than restated. Every member here is optional, so if
// a later `generate:types` run dropped or renamed `rateLimitedAt`, this line
// would still compile happily while suppression died silently and every unit
// test kept passing (they build their own literals). `Feed['rateLimitedAt']`
// turns that same drift into a compile error at this file.
const _feedSatisfiesHealthInput = (feed: Feed): FeedHealthInput => feed
void _feedSatisfiesHealthInput

/**
 * The single predicate both surfaces call, so neither writes `>=` by hand.
 *
 * Takes the feed rather than a bare counter, because the verdict now depends on
 * two of its fields. A nullish feed reports NOT failing: Manage feeds reaches
 * its feed through an optional chain, and a missing feed there is an absence of
 * evidence, not evidence of failure.
 */
export const isFeedFailing = (
  feed: FeedHealthInput | null | undefined,
  now: number = Date.now(),
): boolean => {
  if (!feed) return false
  if (isRateLimitSuppressionLive(feed.rateLimitedAt, now)) return false
  return (feed.consecutiveFailures ?? 0) >= FEED_FAILING_THRESHOLD
}

/**
 * Is this `rateLimitedAt` recent enough to still mean anything?
 *
 * Deliberately NOT a bare truthiness check. `rateLimitedAt` is only ever
 * cleared by a later poll of the same feed, so any path that removes a feed
 * from the poll population strands the value and suppresses its mark forever:
 *
 *   * its last subscriber unsubscribes — `runPollCycle` selects subscribed
 *     feeds only, and `addFeedForUser` reuses the existing doc, so a later
 *     re-subscribe inherits the stale stamp;
 *   * the cron dies — every throttled feed then reads green, which is the
 *     "the red mark stops meaning anything" harm AC 3's clear-on-failure rule
 *     exists to prevent, reached by a different route;
 *   * the host 429s once and then goes permanently unreachable, so every
 *     subsequent poll is a transport error, which no longer clears the field.
 *
 * The window is THREE times the poll cycle's own `BACKOFF_CAP_MINUTES` (24h),
 * which is the longest a live feed can go between polls. Anything older means
 * nobody is polling this feed, and a suppression nobody can lift is worse than
 * a mark.
 *
 * WHY THREE AND NOT TWO. Two looks sufficient and is not, because only a poll
 * that actually returns 429 re-stamps the field; a poll that neither stamps nor
 * clears still consumes a whole cycle. The production feeds this exists for sit
 * at `consecutiveFailures: 11` and a 429 deliberately never resets the counter,
 * so `effectiveIntervalMinutes` is pinned at the 1440-minute cap and they poll
 * at exactly 24h, not below it. At a 48h window: 429 at t=0 stamps, a fetch
 * timeout at t=24h correctly does not clear but also does not refresh, and at
 * t=48h the stamp ages out and the mark flickers back until the next cycle
 * lands. One interleaved non-resolving poll was enough. Three cycles restore a
 * genuine one-cycle margin.
 *
 * The value is restated here rather than imported from `pollFeeds`, on purpose:
 * this module is imported by a React CLIENT component, so it must not pull the
 * Payload server graph in behind it.
 */
export const RATE_LIMIT_SUPPRESSION_MAX_AGE_MINUTES = 3 * 24 * 60

/**
 * Exported for the COPY layer, which needs the same verdict for a different
 * reason (`feedScheduleCopy.ts`, AC 14).
 *
 * `isFeedFailing` answers "does this wear a mark"; the copy layer answers "is
 * this throttled RIGHT NOW, so say so". Both must agree on what "live" means,
 * or Manage feeds could suppress the mark while showing no explanation for its
 * absence, which is worse than either behaviour alone. Re-deriving the window
 * at the copy layer is exactly the drift this module already exists to prevent,
 * so the predicate is shared rather than reimplemented.
 */
export const isRateLimitSuppressionLive = (rateLimitedAt: string | null | undefined, now: number): boolean => {
  if (!rateLimitedAt) return false
  const stampedAt = Date.parse(rateLimitedAt)
  // Unparseable is not a throttle. Falling through to the counter is the safe
  // direction: it can only ever show a mark, never hide one.
  if (Number.isNaN(stampedAt)) return false
  // Bounded in BOTH directions. A stamp far in the future is as broken as one
  // far in the past, and left unbounded it would suppress for as long as the
  // skew lasts.
  return Math.abs(now - stampedAt) < RATE_LIMIT_SUPPRESSION_MAX_AGE_MINUTES * 60_000
}
