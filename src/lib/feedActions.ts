import type { Payload, PayloadRequest } from 'payload'

import type { User } from '../payload-types'

import { canonicalizeFeedUrl } from './canonicalizeFeedUrl'
import { createOrRecoverFromRace } from './createOrRecoverFromRace'
import { resolveFeedFavicon } from './faviconResolver'
import {
  DEFAULT_POST_LIMIT,
  newestItems,
  seedFloorFrom,
  subredditSeedFloor,
  type PostLimit,
} from './feedSeedLimit'
import { fetchAndDiscover, fetchFeed, type FetchResult } from './feedFetcher'
import { pollJitterMinutes } from './pollJitter'
import { canonicalizeSubredditUrl, subredditOf, subredditPlaceholderTitle } from './redditCanonical'
import { isRedditUrl } from './redditHostClass'
import { settleSharedLinks, storeFeedItem } from './storeFeedItem'

// Reader-triggered feed creation per the phase-3 access boundary: feeds are
// found-or-created in system context (readers cannot write the shared
// collection), while the subscription is created under the requester's own
// scope so ownership and access rules apply.

type AddFeedResult =
  | { ok: true; feedId: string; feedTitle: string; subscriptionId: string; reused: boolean }
  | { ok: false; error: string }

// `postLimit` bounds the initial seed only (see feedSeedLimit.ts). Every way a
// feed can be added routes through here (single URL, page-URL autodiscovery,
// and each OPML row), so this is the one place the cap has to hold.
export const addFeedForUser = async (
  payload: Payload,
  req: PayloadRequest,
  user: User,
  rawUrl: string,
  // Typed as the union, not `number`, so the clamp is structural rather than a
  // convention the two route handlers happen to follow. A future caller cannot
  // pass 10000 and quietly restore the unbounded seed without a compile error.
  postLimit: PostLimit = DEFAULT_POST_LIMIT,
  // `false` is for the OPML import, which looks up every icon after its last row.
  { lookUpIcon = true }: { lookUpIcon?: boolean } = {},
): Promise<AddFeedResult> => {
  // AC 8. A subreddit listing is rewritten to its ONE canonical endpoint before
  // anything else touches the URL, so the fetch below, the `url` field and the
  // `canonicalUrl` dedupe key all carry the same endpoint.
  //
  // BOTH fields, or nothing is fixed: `runPollCycle` fetches `feed.url`
  // (`fetchAndPersistFeed` in pollFeeds.ts) and only logs `canonicalUrl`, so rewriting the key
  // alone would leave the poller fetching `/r/sub/.rss` forever while every
  // assertion about canonicalization still passed. Rewriting here rather than
  // just before `canonicalizeFeedUrl` is what makes that structural instead of
  // a rule someone has to remember.
  //
  // Anything that is not a subreddit listing comes back unchanged, so a comment
  // permalink, a /u/ feed and every non-Reddit URL keep their existing path.
  let feedUrl = canonicalizeSubredditUrl(rawUrl.trim())

  /**
   * AC 17. A SUBREDDIT ADD MAKES NO REQUEST TO REDDIT.COM AT ALL.
   *
   * Not "a cheaper request" and not "a request outside the budget": none. The
   * add is ATTENDED: it no longer blocks the HTTP handler, but a user is
   * watching a loading toast for its result from the moment the dialog closes,
   * so it still cannot take the 60-second Reddit budget without holding that
   * toast open for a minute, and running it OUTSIDE the budget is exactly the
   * unbudgeted traffic Phase 2 exists to stop. The third option is not to ask,
   * and we can afford it because we already know everything the fetch would
   * have told us: the URL canonicalizes to a known endpoint, and the first
   * scheduled poll is minutes away and will fill in the rest.
   *
   * `subreddit` is non-null ONLY for a canonicalized subreddit listing. A
   * `/u/<name>` feed or a comment permalink is Reddit-hosted but not
   * subreddit-shaped, so it falls through to the normal fetch path: we do not
   * know its endpoint shape, and validating it is still worth one request.
   */
  const subreddit = subredditOf(feedUrl)
  // Stamped ONCE, before any await, and threaded to the floor below. Calling
  // `Date.now()` again down there would drift by however long the writes take.
  const addedAt = Date.now()

  // First try the URL as a feed; if it parses as HTML-not-feed, autodiscover.
  //
  // Every fetch on this path is `interactive`, and that survived the add moving
  // off the request. `addFeedHandler` (`lib/jobTasks.ts`) now runs this as a
  // background JOB, but the scope is chosen by whether the wait is ATTENDED,
  // not by which process does the work: the dialog closes onto a loading toast
  // that a user watches until it resolves, so the Reddit group's 60-second
  // budget applied here would still be a minute of that toast spinning. The
  // budget stays scheduled-only, which is the reason the handler states too.
  //
  // `fetched` stays null for a subreddit add, and EVERY read of it below is
  // guarded on that. There are nine such reads and skipping only the two fetch
  // calls would throw at the rest, which is the specific defect the plan review
  // caught before this was written.
  let fetched: FetchResult | null = null
  if (!subreddit) {
    fetched = await fetchFeed({ url: feedUrl, scope: 'interactive', discover: true })
    if (fetched.error || !fetched.items) {
      // A whole page is not asked for again. A refused or broken answer is: the next may be good.
      const discovered = fetched.discovered ?? (await fetchAndDiscover(feedUrl, 'interactive'))
      if (!discovered.feedUrl) {
        return { ok: false, error: fetched.error || discovered.error || 'not a feed' }
      }
      feedUrl = discovered.feedUrl
      fetched = await fetchFeed({ url: feedUrl, scope: 'interactive' })
      if (fetched.error || !fetched.items) {
        return { ok: false, error: fetched.error || 'discovered URL is not a parseable feed' }
      }
    }
  }

  let canonicalUrl: string
  try {
    canonicalUrl = canonicalizeFeedUrl(feedUrl)
  } catch {
    return { ok: false, error: 'invalid URL' }
  }

  // Find-or-create the shared feed doc (system context).
  const existing = await payload.find({
    collection: 'feeds',
    where: { canonicalUrl: { equals: canonicalUrl } },
    limit: 1,
    overrideAccess: true,
  })
  let feedDoc = existing.docs[0]
  let reused = true
  if (!feedDoc) {
    const attempt = await createOrRecoverFromRace(payload, {
      collection: 'feeds',
      where: { canonicalUrl: { equals: canonicalUrl } },
      overrideAccess: true,
      create: {
        canonicalUrl,
        url: feedUrl,
        // The placeholder is written through the SHARED helper, which the
        // poll path also uses to recognize it. See `subredditPlaceholderTitle`.
        title: subreddit ? subredditPlaceholderTitle(subreddit) : fetched!.feedTitle || feedUrl,
        // EVERY FIELD BELOW IS AN OBSERVATION, so a subreddit add omits the
        // lot rather than inventing values for a fetch that never happened.
        // None of them is required by the collection and none has a reader
        // that misbehaves on absence:
        //
        //   * `siteUrl` falls back to `feed.url` wherever it is read, and for
        //     a subreddit `feed.url` is already the reddit.com endpoint, so
        //     favicon resolution behaves exactly as it does today;
        //   * `lastStatus` is explicitly never read by the health verdict;
        //   * `description` and `resolvedUrl` have no downstream reader;
        //   * `etag`/`lastModified` only feed the NEXT fetch's conditional
        //     headers, so unset means the first poll does a plain GET, which
        //     is correct because there is nothing to revalidate against.
        //
        // `lastPolledAt` is omitted too, and this is the one place this
        // implementation departs from the plan's letter (it listed the field
        // as untouched, since it does not read `fetched`). It is the
        // scheduled poller's bookkeeping and the cron-liveness gate reads it.
        // Writing "polled just now" onto a feed nothing has ever polled is
        // the same category of invention as the six above, and it would be
        // read by a liveness check as evidence of a poll that did not happen.
        ...(fetched
          ? {
              description: fetched.feedDescription,
              siteUrl: fetched.siteUrl,
              resolvedUrl: fetched.resolvedUrl,
              lastPolledAt: new Date().toISOString(),
              lastStatus: fetched.status,
            }
          : {}),
        consecutiveFailures: 0,
        // AC 9's first fill. A Reddit feed is due IMMEDIATELY, so the next
        // cron populates it within minutes rather than leaving a newly added
        // subreddit empty until its slot comes round, which can be almost a
        // full day away. The slot takes over from the poll that follows, and
        // that first gap may be under 1440 minutes but never over: one early
        // extra fetch per new feed, never a late one.
        //
        // The non-Reddit arm adds the per-feed jitter to its +60m, so that a
        // bulk add (an OPML import calls this function once per entry) does
        // not stamp every feed onto the same cron tick and form a permanent
        // batch. See `pollJitter.ts` for the offset's properties: one-sided,
        // quantised to 15 minutes, bounded at 45, and pure.
        //
        // SEEDED ON `canonicalUrl`, deliberately, while `pollFeeds.ts` seeds
        // the same helper on `String(feed.id)`. The two seeds are a pair, not
        // an inconsistency: there is no document id here yet, because the
        // insert has not happened, and `canonicalUrl` is `required: true` and
        // `unique: true` on this collection, so it is always present and
        // always distinct. `pollJitter.ts` records why the resulting one-time
        // bucket move is permitted: the contract is dispersion across the
        // population, not a fixed bucket per feed.
        nextDueAt: isRedditUrl(feedUrl)
          ? new Date().toISOString()
          : new Date(
              Date.now() + (60 + pollJitterMinutes(canonicalUrl, 60)) * 60_000,
            ).toISOString(),
      },
    })
    if (!attempt.doc) return { ok: false, error: 'feed creation failed' }
    feedDoc = attempt.doc
    reused = attempt.recovered
    // Seed initial items in system context so the feed is immediately readable,
    // bounded to the newest `postLimit` (see feedSeedLimit.ts).
    //
    // THE SEED IS TIED TO THE FIND ABOVE, NOT TO `reused`. A feed that was
    // already in the collection skips this whole block, which is what stops a
    // second subscriber's larger limit backfilling history the first subscriber
    // deliberately bounded. The race-recovered doc reaches here with `reused`
    // true and is the one intended exception: the request that won inserted it
    // milliseconds ago, so there is no older history to backfill, and the
    // duplicate answer below makes seeding the same items twice a no-op.
    //
    // A SUBREDDIT ADD SEEDS ZERO ITEMS. There is nothing to seed from, since
    // nothing was fetched. The feed is due immediately (below), so the next
    // cron tick fills it through `fetchAndPersistFeed`'s own item loop, and the
    // floor is set so that fill is visible. This is why the add-flow copy says
    // to expect the first batch within a day rather than straight away.
    let allStored = true
    // Settled among the seeded items only, so that one of them always gets the hash of a
    // shared link. A later poll finds that row, and gives every entry the same hash again.
    for (const item of settleSharedLinks(newestItems(fetched?.items ?? [], postLimit), new Map())) {
      if ((await storeFeedItem(payload, feedDoc, item)) === 'failed') allStored = false
    }
    // Written after the seed and not with the feed: once they are stored, an
    // unchanged feed answers 304, and an item that failed above would never be
    // offered again. A failed write here only costs the next poll a full read.
    if (allStored && (fetched?.etag || fetched?.lastModified)) {
      try {
        await payload.update({
          collection: 'feeds',
          id: feedDoc.id,
          data: { etag: fetched.etag, lastModified: fetched.lastModified },
          overrideAccess: true,
        })
      } catch (err) {
        payload.logger.warn(`feed ${canonicalUrl}: could not store its validators (${String(err)})`)
      }
    }
  }

  // Resolve + domain-dedup the feed's favicon in system context (AC 24). Runs
  // for a feed whose domain isn't linked yet (new, or a prior resolution that
  // found nothing); a reused feed on an already-resolved domain is a no-op.
  // Never throws — a favicon result cannot fail the subscribe.
  if (lookUpIcon && !feedDoc.domain) await resolveFeedFavicon(payload, feedDoc, 'interactive')

  // The subscriber's history floor, computed from what the feed ACTUALLY holds
  // now, not from what this add happened to ingest. That distinction is the
  // whole point: on a feed that was already in the collection nothing was
  // ingested at all (the seed above runs only when the find found none), so
  // without this the chosen limit would be
  // silently ignored for every feed already in the collection. Read in system
  // context because the floor is a property of the shared pool, not of what
  // this user can already see.
  //
  // A SUBREDDIT ADD SKIPS THIS QUERY ENTIRELY and uses a fixed one-day window
  // instead. Not "computes it and overrides the result" — the query is not run
  // at all, because leaving it in place while discarding its answer is wasted
  // work and the easy way to leave the `fetched.items` fallback behind as dead
  // code that throws on the very path it is unreachable from.
  //
  // THE SKIP COVERS BOTH PATHS, new doc and reused doc. This computation sits
  // OUTSIDE the `if (!feedDoc)` block above, so it reaches a reused doc too, and
  // the reused doc is precisely the dangerous case: a subreddit doc accrues
  // roughly 25 items a day forever, so a floor derived from `postLimit`
  // recency would hand a re-subscriber months of unread posts.
  //
  // `postLimit` does not apply to a subreddit add and is not silently broken by
  // this, it is inapplicable: the 10/25/50 choice is implemented as this floor,
  // and `top?t=day` is already bounded to one day's posts.
  const newestForFloor = subreddit
    ? null
    : await payload.find({
        collection: 'items',
        where: { feed: { equals: feedDoc.id } },
        sort: '-publishedAt',
        limit: postLimit,
        depth: 0,
        overrideAccess: true,
      })
  // The pool is authoritative, but it can legitimately hold fewer rows than the
  // publisher exposes: the seed loop steps over every refused create, so a single
  // guidHash collision among the newest entries leaves 24 rows for a limit of
  // 25. `seedFloorFrom` would then see "fewer dated items than the limit",
  // return null, and leave the subscription unfloored FOREVER, so the next poll
  // resurfaces the whole backlog. That is the exact bug the floor exists to
  // prevent, reintroduced through a path nothing would flag. So when the pool
  // cannot supply a floor, fall back to what the publisher is currently
  // advertising. Both being null means the feed genuinely has fewer than
  // `postLimit` dated entries and there is nothing to hide.
  const seededFrom = subreddit
    ? subredditSeedFloor(addedAt)
    : (seedFloorFrom(
        newestForFloor!.docs.map((d) => d.publishedAt),
        postLimit,
      ) ??
      // `?? []` rather than a second non-null assertion. The guards above
      // already return early unless `items` is set, so this changes no
      // behaviour; it just avoids asserting through a field the type declares
      // optional, which is the assertion most likely to become false later.
      seedFloorFrom(
        (fetched!.items ?? []).map((i) => i.publishedAt),
        postLimit,
      ))

  // Subscription under the requester's own scope (forceOwnUser + access apply).
  // Recovering here means the user was ALREADY subscribed, which is a reuse
  // whatever the shared feed doc's own answer was.
  const subscription = await createOrRecoverFromRace(payload, {
    collection: 'subscriptions',
    where: { and: [{ user: { equals: user.id } }, { feed: { equals: feedDoc.id } }] },
    create: { user: user.id, feed: feedDoc.id, seededFrom },
    overrideAccess: false,
    req,
    user,
  })
  const sub = subscription.doc
  if (!sub) return { ok: false, error: 'subscription failed' }
  return {
    ok: true,
    feedId: String(feedDoc.id),
    feedTitle: feedDoc.title || feedUrl,
    subscriptionId: String(sub.id),
    reused: subscription.recovered || reused,
  }
}
