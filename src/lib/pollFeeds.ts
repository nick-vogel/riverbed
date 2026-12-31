import type { Payload } from 'payload'

import type { Feed } from '../payload-types'

import { fetchFeed } from './feedFetcher'
import { hostKeysOf, runPerHost } from './hostPool'
import { pollJitterMinutes } from './pollJitter'
import { subredditPlaceholderTitleFor } from './redditCanonical'
import { isRedditUrl } from './redditHostClass'
import { REDDIT_INTERVAL_MINUTES, redditNextDueAt } from './redditSchedule'
import { settleSharedLinks, storeFeedItem, type StoredItems } from './storeFeedItem'
import { subscribedFeedIds } from './subscribedFeedIds'

const HOURLY_MINUTES = 60
const BACKOFF_CAP_MINUTES = 24 * 60

/**
 * How many feeds one poll cycle fetches at once, across DISTINCT hosts only.
 *
 * Two feeds on one host never overlap, and every Reddit feed counts as one host,
 * so this number cannot weaken either politeness budget. See `hostPool.ts`.
 */
export const POLL_CONCURRENCY = 6

// Bounds the `in` list of one pre-check query. An ordinary feed fits in one.
const GUID_HASH_CHUNK = 500

// Effective interval: per-feed override or hourly default, doubled per
// consecutive failure, capped at daily; reset happens when a poll succeeds.
export const effectiveIntervalMinutes = (
  overrideMinutes: number | null | undefined,
  consecutiveFailures: number,
): number => {
  const base = overrideMinutes && overrideMinutes > 0 ? overrideMinutes : HOURLY_MINUTES
  const backed = base * 2 ** Math.max(0, consecutiveFailures)
  return Math.min(backed, BACKOFF_CAP_MINUTES)
}

type PollSummary = {
  due: number
  fetched: number
  notModified: number
  failed: number
  /** Riverbed's own per-feed claim was denied (AC 17). No fetch was attempted. */
  throttled: number
  /** The upstream host answered 429. Distinct from `failed` AND from `throttled`. */
  rateLimited: number
  newItems: number
}

type Bookkeeping = { nextDueAt: string; consecutiveFailures?: number }

type FeedForFetch = {
  id: string | number
  canonicalUrl: string
  url: string
  etag?: string | null
  lastModified?: string | null
  // Needed only to recognize the subreddit placeholder title and replace it
  // (Phase 3, AC 17). Optional, so a caller that legitimately does not have it
  // simply never triggers the correction rather than failing to compile.
  // `runPollCycle`'s `due.docs` carry the whole feed doc, so this is a type
  // widening rather than a data-availability problem.
  title?: string | null
}

type FetchAndPersistResult = {
  status: number
  error?: string
  notModified: boolean
  newItems: number
  /**
   * True when the per-feed claim was DENIED and no fetch was attempted (AC 17).
   *
   * A distinct field rather than an `error`, because it is not a failure: the
   * feed was fetched seconds ago by someone else, so the data is current. Every
   * caller must tell the two apart — counting a throttled feed as failed would
   * inflate its backoff and eventually mark a healthy feed dead.
   */
  throttled: boolean
  /**
   * True when the UPSTREAM host answered 429. Distinct from `throttled`, which
   * is Riverbed's own claim being denied: this one means we did reach the host
   * and it refused us. Set regardless of `source`, because it describes what
   * happened on the wire — only the PERSISTED `rateLimitedAt` is scheduled-only.
   */
  rateLimited: boolean
  /** The upstream `Retry-After` as an absolute instant, when it gave a usable one. */
  retryAfter: Date | null
}

// One shared import, still lazy because `feedClaim` opens a Mongo client as it
// loads. Feeds are now fetched concurrently, and vitest hands the REAL module to
// a second caller that imports a mocked one while the first import is still
// resolving, so a per-call `import()` would send unit tests to a live database.
let feedClaimModule: Promise<typeof import('./feedClaim')> | undefined
const loadFeedClaim = () => (feedClaimModule ??= import('./feedClaim'))

// Which of these hashes this feed already holds, so the caller can skip a create
// that is certain to fail on the unique (feed, guidHash) index. Nearly every item
// in a poll is one the feed already has.
//
// AN OPTIMISATION, NEVER THE DEDUPE. The unique index is the dedupe, and the
// caller keeps its duplicate-key catch for an item that lands between this read
// and its create. That is also why a failed read is logged and not thrown: an
// empty or partial answer costs some refused inserts, while a throw here would
// cost the feed its poll and end the whole cycle. The exception is an Atom entry
// that shares its link: its hash depends on the stored row, so after a failed read
// (`complete` is false) the caller must leave it for the next poll.
const existingItems = async (
  payload: Payload,
  feedId: string,
  hashes: string[],
): Promise<{ known: StoredItems; complete: boolean }> => {
  const known: StoredItems = new Map()
  try {
    for (let i = 0; i < hashes.length; i += GUID_HASH_CHUNK) {
      const existing = await payload.find({
        collection: 'items',
        where: {
          and: [{ feed: { equals: feedId } }, { guidHash: { in: hashes.slice(i, i + GUID_HASH_CHUNK) } }],
        },
        depth: 0,
        limit: 0,
        pagination: false,
        select: { guidHash: true, title: true, publishedAt: true },
        overrideAccess: true,
      })
      for (const doc of existing.docs) known.set(doc.guidHash, doc)
    }
  } catch (err) {
    payload.logger.warn(`poll: guidHash pre-check failed for feed ${feedId} (${String(err)}); inserting without it`)
    return { known, complete: false }
  }
  return { known, complete: true }
}

// The shared "fetch + dedupe + observation fields" half of a feed fetch —
// used by BOTH the scheduled poll cycle and a reader's manual refresh
// (AC 33). Deliberately does NOT touch `consecutiveFailures`, `nextDueAt`,
// or `lastPolledAt`: those are the scheduled poller's exclusive bookkeeping
// (AC 32) and Phase 6's AC 29 cron-liveness signal — a manual refresh
// sharing them would let one subscriber's flaky click inflate the shared
// feed's backoff for everyone, or mask a silently dead cron. `source`
// decides which timestamp field records the touch: `lastPolledAt` only for
// `scheduled`, `lastManualRefreshAt` only for `manual`.
//
// `createdByJob` is OPTIONAL provenance stamped onto every item this call
// persists (FR-B3). When it is omitted, NO such key is written at all: an absent
// field is what keeps every non-job path — an add's seed items, a route-level
// manual refresh — correctly unsuppressed by the probe's later exclusion clause.
// Writing null instead of omitting would be a different value, not an absence.
export const fetchAndPersistFeed = async (
  payload: Payload,
  feed: FeedForFetch,
  source: 'scheduled' | 'manual',
  createdByJob?: string,
): Promise<FetchAndPersistResult> => {
  const now = new Date()

  // The atomic per-feed claim (AC 17), taken HERE rather than in any one
  // caller's loop. This is the single shared fetch boundary — the same place the
  // SSRF guard sits — so putting the claim anywhere else would leave the other
  // callers free to fetch a feed this one just claimed, which is exactly the
  // kick-versus-scheduled-cycle race the claim exists to close.
  //
  // Taken AFTER the log line's subject is known but BEFORE any network work, so
  // a denied claim costs one insert attempt and nothing else.
  const { claimFeedForFetch } = await loadFeedClaim()
  if (!(await claimFeedForFetch(String(feed.id)))) {
    payload.logger.info(`poll: skipping ${feed.canonicalUrl} (${source}) — fetched within the claim window`)
    return { status: 0, notModified: false, newItems: 0, throttled: true, rateLimited: false, retryAfter: null }
  }

  payload.logger.info(`poll: fetching ${feed.canonicalUrl} (${source})`)
  // The one genuinely conditional scope in the codebase. A `scheduled` fetch is
  // the poll cycle and pays the Reddit group's 60-second budget; a `manual` one
  // is a user waiting on a refresh they just asked for, and must not.
  const result = await fetchFeed({
    url: feed.url,
    etag: feed.etag,
    lastModified: feed.lastModified,
    scope: source === 'scheduled' ? 'background' : 'interactive',
  })

  // AC 12. A 403 from the Reddit host class is a THROTTLE, not a death.
  //
  // Riverbed always sends a valid User-Agent through `guardedFetch`
  // (`guardedFetch` in feedFetcher.ts, where it sets the header), and an empty or
  // default UA is what earns a Reddit 403 in the first place, so a 403 on a
  // request that carried a real UA leaves an
  // IP-level block as the only remaining explanation. Phase 0 Step 2 confirmed
  // that block is not permanent: a curl from the same production host returned
  // 200 the same day the poller was refused.
  //
  // This is not defensive cover for a hypothetical. Production carried a 403 on
  // r/typescript in the 2026-08-06T18:00Z cycle, alongside twelve 429s.
  //
  // Setting the flag HERE, rather than adding a branch downstream, is what makes
  // the whole of Phase 1 apply unchanged: `rateLimitedAt` gets set, the counter
  // is left alone, the failing mark stays suppressed, and the poll cycle's
  // rate-limited branch stamps the slot schedule. A 403 from any other host is
  // untouched and still counts toward failing.
  const rateLimited = result.status === 429 || (result.status === 403 && isRedditUrl(feed.url))

  const observation: Record<string, unknown> = { lastStatus: result.status }
  if (source === 'scheduled') observation.lastPolledAt = now.toISOString()
  else observation.lastManualRefreshAt = now.toISOString()

  // `rateLimitedAt` (AC 3) is SOURCE-ASYMMETRIC, and the asymmetry runs one way
  // only: the scheduled poll is the sole path that SETS it, while any resolved
  // fetch from EITHER source clears it.
  //
  //   429 + scheduled            → set
  //   429 + manual               → touch nothing, key omitted entirely
  //   resolved non-429, either   → clear
  //
  // ⚠ The middle case must OMIT the key, never write null. `observation` is a
  // partial update (see the single `payload.update` below), so an absent key
  // leaves the stored value alone while an explicit null actively clears it.
  // Writing null there would let a user tap Refresh on a still-throttled feed
  // and wipe the mark the scheduled poller correctly set — and since every feed
  // this spec targets already sits at or above FEED_FAILING_THRESHOLD, the red
  // failing mark would come straight back on exactly the feeds Phase 1 fixes.
  // This is the same omit-means-unchanged idiom `etag`/`lastModified` rely on
  // ten lines down, and it is load-bearing in both places.
  // The clear is gated on a RESOLVED fetch, which is AC 3's own wording. A
  // transport failure — DNS, a 10s timeout, an abort — comes back as
  // `status: 0` from `fetchFeed`'s catch and resolved nothing, so it must not
  // clear a mark the host's own 429 put there. Without this, one timeout on a
  // throttled feed hands the red failing mark straight back for up to 24 hours,
  // on exactly the production feeds this phase exists to un-redden.
  //
  // What stops that becoming permanent suppression for a host that 429s once
  // and then goes dark forever: `isFeedFailing` ignores a `rateLimitedAt` older
  // than RATE_LIMIT_SUPPRESSION_MAX_AGE_MINUTES. The two rules are a pair and
  // neither is safe alone.
  if (rateLimited) {
    if (source === 'scheduled') observation.rateLimitedAt = now.toISOString()
  } else if (result.status > 0) {
    observation.rateLimitedAt = null
  }

  let newItems = 0
  if (!result.error) {
    if (result.resolvedUrl) observation.resolvedUrl = result.resolvedUrl

    // AC 17's other half: THE SUBREDDIT PLACEHOLDER TITLE SELF-CORRECTS.
    //
    // A subreddit add never fetches, so it stores `r/<sub>` from the canonical
    // URL. That is lowercased and `+`-sorted, so `/r/RustJerk` lands as
    // `r/rustjerk`. The first poll that actually resolves knows the real title
    // and replaces it once.
    //
    // FOUR CONDITIONS, and each is doing work:
    //
    //   * inside `!result.error`, so a 429 never gets here. A permanently
    //     blocked subreddit therefore keeps its placeholder, which is correct:
    //     nothing has ever told us its real name;
    //   * `source === 'scheduled'`, matching how `lastPolledAt` and
    //     `rateLimitedAt` are gated. Reddit feeds are excluded from both
    //     interactive paths anyway, so this is belt and braces, but it keeps
    //     the invariant true by construction rather than by coincidence;
    //   * a non-empty `result.feedTitle`, so a feed that advertises no title
    //     does not blank a perfectly good placeholder;
    //   * the stored title still EQUALS the placeholder rebuilt from this
    //     feed's own canonical URL. Rebuilt through the shared helper rather
    //     than matched against a loose /^r\// pattern, so a title that happens
    //     to look like some other subreddit's placeholder is never mistaken
    //     for this one's.
    //
    // Omit-means-unchanged, exactly like the other writes here: when any
    // condition fails the key is simply absent from the partial update, which
    // leaves the stored title alone. Writing null here would blank it.
    //
    // Safe against a user rename by construction, not by luck. `feeds` is
    // `update: isAdmin`, so a stored `feeds.title` can only ever have been set
    // by system-context code; user renames live on `Subscriptions.title`, which
    // this never touches.
    if (source === 'scheduled' && result.feedTitle) {
      const placeholder = subredditPlaceholderTitleFor(feed.url)
      if (placeholder && feed.title === placeholder && result.feedTitle !== placeholder) {
        observation.title = result.feedTitle
      }
    }
    const items = result.items ?? []
    let allStored = true
    const hashes = new Set(items.flatMap((i) => (i.sharedLinkHash ? [i.guidHash, i.sharedLinkHash] : [i.guidHash])))
    const { known, complete } = await existingItems(payload, String(feed.id), [...hashes])
    for (const item of settleSharedLinks(items, known)) {
      if (item.sharedLinkHash && !complete) {
        allStored = false
        continue
      }
      if (known.has(item.guidHash)) continue
      // `duplicate`: it arrived after the pre-check, or twice in this document.
      const outcome = await storeFeedItem(payload, feed, item, createdByJob)
      if (outcome === 'created') newItems += 1
      if (outcome === 'failed') allStored = false
    }

    // Only once every item is in. The validators promise the host that this
    // document has been read, and after that promise an unchanged feed answers
    // 304, so an item that failed here would never be offered again.
    if (allStored) {
      if (result.etag) observation.etag = result.etag
      if (result.lastModified) observation.lastModified = result.lastModified
    }
  }

  await payload.update({ collection: 'feeds', id: feed.id, data: observation, depth: 0, overrideAccess: true })

  return {
    status: result.status,
    error: result.error,
    notModified: result.notModified,
    newItems,
    throttled: false,
    rateLimited,
    retryAfter: result.retryAfter ?? null,
  }
}

// The ordinary schedule: a feed's own interval plus its jitter, or its Reddit slot.
const nextPollAt = (feed: Feed, interval: number, markLive: boolean): Date => {
  // A FEED'S EFFECTIVE PERIOD CHANGES HERE, and that is the point (FR-A10).
  // The hash-derived jitter is added on top of the configured interval, so an
  // hourly feed now polls every 60, 75, 90 or 105 minutes rather than every
  // 60. The bucket is a pure function of the feed id, so a given feed's period
  // is CONSTANT, not noisy: the same feed gets the same offset forever.
  //
  // The offset is ONE-SIDED (0 to +45) by deliberate choice, so Riverbed never
  // polls a host MORE often than configured. That is the direction the
  // rate-limited branch below already calls "the expensive direction to be
  // wrong in", and the same judgement applies to every host, not only to one
  // that has already refused us.
  //
  // REJECTED ALTERNATIVE, named so it is not re-litigated from scratch: a
  // CENTRED offset of {-30, -15, 0, +15}, which spreads the population just as
  // well and preserves the configured interval as the population MEAN. It was
  // rejected because a mean is not a promise to any individual host: a feed
  // drawing -30 at an hourly interval would be polled every 30 minutes, twice
  // as often as configured, which trades a scheduling defect for a politeness
  // one.
  //
  // The `Math.min` is not decoration. BACKOFF_CAP_MINUTES is a HARD ceiling,
  // and without the clamp a feed already backed off to the daily cap would be
  // stamped up to 1485 minutes out. The accepted cost is that a capped feed
  // gets no dispersion from the jitter at all; capped feeds are failing feeds
  // and a small minority, their completion instants still differ because every
  // stamp below reads its own fresh clock, and a recovering feed drops
  // straight back to an interval where the jitter applies again.
  const deferral = Math.min(
    interval + pollJitterMinutes(String(feed.id), interval),
    BACKOFF_CAP_MINUTES,
  )
  // `new Date()` rather than the cycle's `now`, for the reason spelled out at
  // the rate-limited branch below: a long cycle would otherwise stamp a slot
  // that has already passed and earn the feed an extra fetch the same day.
  return isRedditUrl(feed.url)
    ? redditNextDueAt(String(feed.id), new Date(), markLive)
    : new Date(Date.now() + deferral * 60_000)
}

// One poll cycle: fetch every due feed that still has at least one
// subscriber, exactly once, regardless of subscriber count (AC 14). The
// zero-subscriber skip is a query condition, never a delete (AC 31).
// Duplicate-key inserts are swallowed, which makes cron double-fire and
// unsubscribe-race outcomes idempotent/harmless by design.
//
// This used to take a `heartbeat` and thread it through every sequential phase,
// because a long-but-healthy cycle would otherwise be mistaken for one whose
// container died. Payload's own processing lease does that now, from inside the
// runner, so the cycle no longer has to report its own liveness.
//
// `jobId` is OPTIONAL and is stamped onto every item this cycle persists, so the
// probe can hold back this cycle's own arrivals until the cycle finishes
// (FR-B3). A cycle run without one — a test, or a direct call — tags nothing,
// and its items are therefore never held back.
export const runPollCycle = async (payload: Payload, jobId?: string): Promise<PollSummary> => {
  const summary: PollSummary = {
    due: 0,
    fetched: 0,
    notModified: 0,
    failed: 0,
    throttled: 0,
    rateLimited: 0,
    newItems: 0,
  }
  const now = new Date()

  const feedIds = await subscribedFeedIds(payload)
  if (feedIds.length === 0) return summary

  const due = await payload.find({
    collection: 'feeds',
    where: {
      and: [
        { id: { in: feedIds } },
        {
          or: [{ nextDueAt: { less_than_equal: now.toISOString() } }, { nextDueAt: { exists: false } }],
        },
      ],
    },
    limit: 0,
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  summary.due = due.docs.length

  // Every tally below is a synchronous `+=` with no await inside it, so feeds
  // finishing in any order cannot lose a count.
  const pollFeed = async (feed: Feed, record: (data: Bookkeeping) => Promise<unknown>): Promise<void> => {
    const result = await fetchAndPersistFeed(payload, feed, 'scheduled', jobId)

    // A denied claim means someone else fetched this feed seconds ago. It is
    // neither a success nor a failure, and it must leave the feed's bookkeeping
    // COMPLETELY untouched:
    //
    //   * counting it as a failure would inflate `consecutiveFailures` and back
    //     a perfectly healthy feed off toward the daily cap;
    //   * advancing `nextDueAt` would skip the feed's real poll, so a feed that
    //     kept losing the claim race would silently stop being polled.
    //
    // Leaving `nextDueAt` alone means the next cycle retries it, which is the
    // intended behaviour and does NOT hot-loop: the cron cadence is 15 minutes
    // against a 60-second claim window, so the claim is always long expired by
    // the time the next cycle runs.
    if (result.throttled) {
      summary.throttled += 1
      return
    }

    // An upstream 429 is the THIRD outcome, and it is not a failure (AC 2).
    // Placed after the claim-denied continue and before the failure arithmetic
    // below, because that arithmetic has only two branches — error or not — and
    // a 429 carries `result.error` set to 'HTTP 429', so falling through would
    // increment the counter and eventually mark a throttled feed dead.
    //
    // `consecutiveFailures` is left EXACTLY as it was: not incremented, and not
    // reset to zero either. A throttle says nothing about whether the feed is
    // healthy, so the real failure history has to survive it and resume if the
    // feed turns out to be genuinely dead.
    if (result.rateLimited) {
      // `Retry-After` is a FLOOR, never a schedule. A Reddit 429 carrying
      // `Retry-After: 30` must not license a re-poll in 30 seconds, which is
      // exactly the burst Phase 2's cadence contract exists to prevent — so the
      // host's request can only ever push the next poll LATER than our own
      // interval, never sooner. Capped at BACKOFF_CAP_MINUTES so a hostile or
      // buggy header measured in weeks cannot park the feed indefinitely.
      //
      // ⚠ NO PER-FEED JITTER ON THIS BRANCH, and the reason is NOT the cap
      // (FR-A8). The normal-outcome stamp further down adds a hash-derived
      // per-feed jitter to spread the population across the cron grid. This
      // branch deliberately does not, for three reasons:
      //
      //   1. this deferral is a NEGOTIATED two-input rule, `max(the host's
      //      Retry-After, our own interval)` capped, and a jitter is a third
      //      input owned by neither party. Adding it would defer by an amount
      //      that is neither our own interval nor the host's request, on
      //      precisely the feeds where a host has just told us we are asking
      //      too often;
      //   2. the exclusion has to be enforced HERE, at the stamp site, because
      //      this branch shares `effectiveIntervalMinutes` with the
      //      normal-outcome branch. A jitter added inside that shared helper
      //      (the smaller diff, and rejected for this reason) would reach this
      //      branch SILENTLY, and the five assertions in
      //      `pollFeedsRateLimit.test.ts` could not see it: their fixture id
      //      `f1` sits in bucket 0 at every interval they exercise, so they
      //      pass whether or not jitter is applied here. Changing this decision
      //      later needs a new fixture id, not those tests;
      //   3. rate-limited feeds are a small minority, and heterogeneous
      //      `Retry-After` values already spread them without help.
      //
      // ⚠ RETIRED ARGUMENT, recorded so that it is not reinstated. An earlier
      // draft justified this exclusion by claiming a jitter term would push the
      // deferral above BACKOFF_CAP_MINUTES and break the cap. The normal-outcome
      // stamp clamps with `Math.min(interval + jitter, BACKOFF_CAP_MINUTES)`, so
      // that claim is false by construction and the argument is dead. The
      // exclusion is unchanged and still correct; only that one justification
      // was wrong. Noticing the clamp is therefore NOT grounds to conclude that
      // jitter is now safe on this branch. It is not, for reasons 1 to 3, none
      // of which the clamp touches.
      const carried = feed.consecutiveFailures ?? 0
      const reddit = isRedditUrl(feed.url)
      const ownInterval = effectiveIntervalMinutes(feed.pollIntervalMinutes, carried)

      // ONE fresh clock, read at the write instant, shared by BOTH halves of the
      // non-Reddit arithmetic below: the base of the stamp, and the `Retry-After`
      // remainder that is added to it (FR-A6). The cycle's `now` is wrong for
      // both, because it mis-measures the remaining wait by however long the
      // cycle has already been running. Two separate `Date.now()` reads would be
      // wrong in a smaller but equally real way, measuring the remainder against
      // a different instant than the one it is then added to.
      const stampedAt = Date.now()

      // AC 9a. A Reddit-host-class feed is scheduled by its SLOT, never by
      // `Retry-After` and never by the effective interval. This branch is the
      // one that would otherwise apply AC 4's Retry-After floor, which the spec
      // exempts the Reddit host class from — so patching only the normal-outcome
      // branch below would leave a Reddit 429 deferring by the wrong rule while
      // every test except a 429-mocked one still passed.
      //
      // `true` for the gate because this poll has just SET `rateLimitedAt`
      // (see fetchAndPersistFeed), so the bounded retry applies.
      //
      // ⚠ `new Date()`, NOT the cycle's `now`. AC 9a requires the stamp to be
      // computed from the instant of the STAMP, and this is the reason: a Reddit
      // cycle is paced by the 60-second outbound budget, so feed j is written
      // roughly j minutes after the cycle began. Using the cycle's `now`, a feed
      // whose slot falls inside that window is handed a `nextDueAt` already in
      // the past, becomes due again on the very next 15-minute cron, and is
      // fetched an extra time that day. On a host that is rate-limiting us,
      // polling MORE than intended is the expensive direction to be wrong in.
      const nextDueAt = reddit
        ? redditNextDueAt(String(feed.id), new Date(), true)
        : new Date(
            stampedAt +
              Math.min(
                Math.max(
                  result.retryAfter ? (result.retryAfter.getTime() - stampedAt) / 60_000 : 0,
                  ownInterval,
                ),
                BACKOFF_CAP_MINUTES,
              ) *
                60_000,
          )

      payload.logger.warn(
        // The STATUS, not a hard-coded 429. Since AC 12 a Reddit 403 takes this
        // same branch, and production carries one, so a fixed string would
        // misreport the single most interesting line in the log.
        `poll: ${feed.canonicalUrl} rate limited (HTTP ${result.status}); next due ${nextDueAt.toISOString()}, failures left at ${carried}`,
      )

      // nextDueAt ONLY. Writing `consecutiveFailures` here at all, even with
      // its current value, would make this branch look like bookkeeping it is
      // deliberately not doing.
      await record({ nextDueAt: nextDueAt.toISOString() })
      summary.rateLimited += 1
      return
    }

    const failures = result.error ? (feed.consecutiveFailures ?? 0) + 1 : 0
    const reddit = isRedditUrl(feed.url)
    const interval = effectiveIntervalMinutes(feed.pollIntervalMinutes, failures)

    // AC 9a, the second of the two write sites. The gate mirrors what this
    // poll's own observation just did to `rateLimitedAt`: a fetch that RESOLVED
    // (status > 0) cleared the mark, so the plain slot applies; a transport
    // failure (status 0) resolved nothing and left the mark alone, so a feed
    // that was already throttled keeps its bounded retry. Reading
    // `feed.rateLimitedAt` here is correct precisely because `feed` is the
    // pre-poll document.
    const markLive = result.status > 0 ? false : feed.rateLimitedAt != null
    const nextDueAt = nextPollAt(feed, interval, markLive)

    if (result.error) {
      // A Reddit feed's next poll comes from its daily slot, not from `interval`.
      payload.logger.warn(
        `poll: ${feed.canonicalUrl} failed (${result.error}); backoff ${reddit ? REDDIT_INTERVAL_MINUTES : interval}m`,
      )
    }
    // Before the write, unlike the outcome: these items are stored either way.
    summary.newItems += result.newItems

    await record({ consecutiveFailures: failures, nextDueAt: nextDueAt.toISOString() })

    // After the write, because a throw there is counted by `pollOne`, and a feed
    // is counted once.
    if (result.error) summary.failed += 1
    else if (result.notModified) summary.notModified += 1
    else summary.fetched += 1
  }

  // One feed's throw costs that feed, never the cycle: `runPerHost` starts nothing
  // new after one.
  //
  // `fetchFeed` returns every host fault as a result, so a throw here is Riverbed's
  // own (the claim, or a write to the feed document, which an admin may have
  // deleted mid-cycle) and says nothing about the feed. So it is treated as a
  // throttle is: `consecutiveFailures` stays as it was, because raising it would
  // back a healthy feed off toward the daily cap and mark it failing. `nextDueAt`
  // does move, one ordinary interval, because leaving it would retry the feed on
  // every cron tick.
  //
  // When the throw came from the bookkeeping write itself, that same write is
  // tried again instead: it holds what the fetch learned, such as a Retry-After.
  // If this second write throws too, `nextDueAt` is still in the past and the next
  // cron tick picks the feed up.
  const pollOne = async (feed: Feed): Promise<void> => {
    let bookkeeping: Bookkeeping | undefined
    const record = (data: Bookkeeping) => {
      bookkeeping = data
      return payload.update({ collection: 'feeds', id: feed.id, data, depth: 0, overrideAccess: true })
    }
    try {
      await pollFeed(feed, record)
    } catch (err) {
      summary.failed += 1
      payload.logger.error(`poll: ${feed.canonicalUrl} threw (${String(err)}); the cycle continues`)
      try {
        const interval = effectiveIntervalMinutes(feed.pollIntervalMinutes, feed.consecutiveFailures ?? 0)
        await record(
          bookkeeping ?? { nextDueAt: nextPollAt(feed, interval, feed.rateLimitedAt != null).toISOString() },
        )
      } catch (recordErr) {
        payload.logger.error(`poll: ${feed.canonicalUrl} could not be rescheduled (${String(recordErr)})`)
      }
    }
  }

  // Keyed on `resolvedUrl` as well as `url`, because the request lands on both. A
  // feed whose own host is not Reddit but which redirects there spends the Reddit
  // budget, and has to queue with the Reddit feeds to keep that budget true.
  await runPerHost(due.docs, POLL_CONCURRENCY, (feed) => hostKeysOf(feed.url, feed.resolvedUrl), pollOne)

  // Bounded, best-effort favicon revalidation (AC 24): at most K eligible
  // domains this cycle, each on a 3s ceiling with errors swallowed. This repo
  // has no background worker, so it rides the poll cycle — but it can never
  // block or fail the feed poll (worst case K × 3s added latency).
  //
  // Both passes run sequentially AFTER the feed loop closes, and BACKFILL_K = 20
  // items at up to three network calls each (3s timeout, 2s per-host spacing) is on
  // the order of five minutes before redirects. That span used to need its own
  // heartbeat; Payload's processing lease now covers it.
  const { revalidateDueDomains, resolveMissingFavicons } = await import('./faviconResolver')
  await revalidateDueDomains(payload)
  // Self-heal feeds that imported without a favicon (bulk OPML import's inline
  // resolution is best-effort and often fails under load). Bounded per cycle,
  // never blocks or fails the poll.
  const backfilled = await resolveMissingFavicons(payload)
  if (backfilled > 0) payload.logger.info(`poll: favicon backfill attempted ${backfilled} domain-less feed(s)`)

  payload.logger.info(
    `poll: cycle done (due ${summary.due}, fetched ${summary.fetched}, 304 ${summary.notModified}, failed ${summary.failed}, throttled ${summary.throttled}, rate limited ${summary.rateLimited}, new items ${summary.newItems})`,
  )
  return summary
}
