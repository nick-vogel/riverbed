import type { Payload } from 'payload'

import type { RefreshOutcome } from './newItemsProbe'
import type { ReadScope } from './readScope'
import { fetchAndPersistFeed } from './pollFeeds'
import { isRedditUrl } from './redditHostClass'
import { UNGROUPED_FOLDER } from './ungroupedFolder'

// The background job behind a Refresh tap (AC 13-19). The tap enqueues this and
// returns in milliseconds; the network work happens here.

/**
 * How many feeds this job fetches at once.
 *
 * Replaces the client's old `CONCURRENCY = 6`, which disappeared with the
 * per-feed fan-out. Deliberately LOWER than 6, because the constraint that
 * actually binds is not this number: `feedFetcher` enforces a process-global 2s
 * per-host spacing, and this job shares that budget with the scheduled cycle. A
 * high bound here does not make a scope kick finish sooner on shared hosts, it
 * just makes the scheduled cycle wait behind it.
 *
 * Measured wall-clock for a reference-fixture scope is recorded in the phase 3
 * plan's execution log.
 */
export const SCOPE_REFRESH_CONCURRENCY = 4

type ScopeRefreshInput = ReadScope & { userId: string }

/**
 * The four outcomes AC 19 requires.
 *
 * Re-exported from `newItemsProbe`, which derives it from the GENERATED
 * collection type, rather than restated as a union here. A hand-written union
 * sat in this spot and a review killed it: `newItemsProbe.ts`'s own docblock had
 * already named this exact phase as the drift scenario — "Phase 3 adds an
 * outcome to `RefreshOutcomes.ts`, `payload-types.ts` regenerates, this union
 * does not, `tsc` stays green" — and reintroducing it here would have re-armed
 * the trap the note was written about.
 */
type RefreshOutcomeStatus = RefreshOutcome

// `rateLimited` is REQUIRED, not optional, so every producer has to state it.
// Optional would default the exclusion in `aggregateOutcome` to off, and a
// future push site that simply forgot the field would silently restore the
// pre-fix behaviour where a 429 reads as "could not reach" — with no compile
// error and no failing test. Required turns that omission into a tsc error.
//
// `skipped` carries the same discipline for AC 11: a Reddit-hosted feed is
// excluded from this path and made NO request, which is neither a failure nor a
// claim denial. Required for the same reason as `rateLimited` — an omitted
// field would default the exclusion off and quietly restore "could not reach".
type PerFeedResult = {
  throttled: boolean
  failed: boolean
  newItems: number
  rateLimited: boolean
  skipped: boolean
}

/**
 * Collapse N independent per-feed results into the single status the probe
 * carries. First match wins, and the ORDER is the contract (phase 3 plan,
 * Step 4):
 *
 *   1. any feed errored            → `failed`     ("Could not reach some feeds")
 *   2. any feed returned new items → `ok`
 *   3. every feed was claim-denied → `all-throttled`
 *   4. otherwise                   → `ok`
 *
 * Rows 1 and 2 are ordered so a partial failure is never hidden by a partial
 * success — the copy says "some feeds" precisely because that is the case it
 * reports. Rows 3 and 4 are both SILENT in the UI since Phase E (AC 34: only
 * failure renders), so a mixed throttled-plus-nothing-new scope reads as `ok`;
 * `all-throttled` is reserved for the case where nothing was attempted at all.
 * The distinction is invisible to the reader and still worth storing.
 *
 * An EMPTY scope is `ok`: the user asked to refresh nothing, and nothing failed.
 *
 * A RATE-LIMITED feed is not a failed one (AC 7). Row 1 excludes it explicitly
 * rather than relying on every caller to compute `failed` correctly, because the
 * cost of getting it wrong is the reader being told its feeds are unreachable
 * when they are merely being throttled. Row 1 still WINS over it: a scope
 * carrying one genuine failure and one 429 is `failed`, since a real failure
 * must never be masked by a throttle.
 */
export const aggregateOutcome = (results: PerFeedResult[]): RefreshOutcomeStatus => {
  if (results.some((r) => r.failed && !r.rateLimited)) return 'failed'
  if (results.some((r) => r.newItems > 0)) return 'ok'
  if (results.length > 0 && results.every((r) => r.throttled)) return 'all-throttled'
  return 'ok'
}

/**
 * "This feed does not exist" as distinct from "this feed could not be fetched".
 *
 * Matched on `status`, not `instanceof NotFound`. Payload is imported here as a
 * type only and the running instance may come from a different module realm than
 * any class this file could import, so an identity check would silently answer
 * false and re-open the spurious-failure path it exists to close. The name is
 * checked too, so an unrelated 404-shaped error from a fetch layer cannot pass.
 *
 * Exported for its own test: inline, this predicate could be deleted and every
 * existing test and gate would stay green.
 */
export const isNotFound = (err: unknown): boolean => {
  const e = err as { status?: unknown; name?: unknown } | null
  return Boolean(e) && e?.status === 404 && e?.name === 'NotFound'
}

/**
 * Resolve the feeds a kick covers: the caller's own subscriptions, narrowed to
 * the scope the tap was issued from. Mirrors the probe's narrowing so the two
 * cannot disagree about what is in view.
 */
const feedsInScope = async (payload: Payload, input: ScopeRefreshInput): Promise<string[]> => {
  const subs = await payload.find({
    collection: 'subscriptions',
    where: { user: { equals: input.userId } },
    limit: 0,
    pagination: false,
    depth: 0,
    select: { feed: true, folder: true },
    overrideAccess: true,
  })

  const rows = subs.docs.map((d) => ({
    feed: String(typeof d.feed === 'object' && d.feed ? d.feed.id : d.feed),
    folder: d.folder ? String(typeof d.folder === 'object' ? d.folder.id : d.folder) : null,
  }))

  if (input.feed) {
    return rows.some((r) => r.feed === input.feed) ? [input.feed] : []
  }
  if (input.folder) {
    const wanted = input.folder === UNGROUPED_FOLDER ? null : input.folder
    return [...new Set(rows.filter((r) => r.folder === wanted).map((r) => r.feed))]
  }
  return [...new Set(rows.map((r) => r.feed))]
}

/**
 * Run one scope kick, then record its outcome.
 *
 * This used to take a `heartbeat` so a live job could not be reclaimed mid-run and
 * executed twice. Payload's processing lease replaces it.
 *
 * @param jobId Optional provenance stamped onto every item this kick persists
 * (FR-B3). It is deliberately **observably inert** for FR-B4's probe exclusion:
 * that clause holds back only the items tagged with the currently-running poll
 * cycle's OWN job id, and it treats "tagged with any other job" and "untagged"
 * identically. So a manual kick's items are never suppressed either way, and AC
 * 12's guarantee would still hold if this path tagged nothing at all. The tag
 * exists purely as provenance — to make it readable, later, which job wrote a
 * given item. Do not build behaviour on it without re-reading FR-B4 first.
 */
export const runScopeRefresh = async (
  payload: Payload,
  input: ScopeRefreshInput,
  jobId?: string,
): Promise<{ status: RefreshOutcomeStatus; feeds: number; newItems: number }> => {
  const feedIds = await feedsInScope(payload, input)
  const results: PerFeedResult[] = []

  // Fixed-size worker pool rather than a chunked `Promise.all`: chunking makes
  // every worker wait for the slowest feed in its chunk, which on a scope with
  // one slow host serialises the whole kick behind it.
  let cursor = 0
  const worker = async () => {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= feedIds.length) return

      try {
        const feed = await payload.findByID({ collection: 'feeds', id: feedIds[index], overrideAccess: true })

        // AC 11. A Reddit-hosted feed makes no request on this path. Recorded
        // as a fact with every other flag false, so `aggregateOutcome` sees it
        // as neither a failure nor a claim denial and a scope of one Reddit
        // feed plus one healthy feed still reports `ok`.
        //
        // This exclusion is also what makes Step 4's 60-second budget hold: the
        // worker pool below is one of the three concurrency sources that defeat
        // a check-then-act spacing map, and it is the largest.
        if (isRedditUrl(feed.url)) {
          results.push({ throttled: false, failed: false, rateLimited: false, skipped: true, newItems: 0 })
          continue
        }

        const result = await fetchAndPersistFeed(payload, feed, 'manual', jobId)
        results.push({
          skipped: false,
          throttled: result.throttled,
          // FACTS here, POLICY in `aggregateOutcome`. A 429 does arrive with
          // `error` set, so `failed` is true AND `rateLimited` is true, and it
          // is the collapse rule that decides what the pair means. Filtering
          // here as well would put the same rule in two places, where each
          // masks the other: a mutation test proved neither was then individually
          // guarded, since breaking either one alone changed no observable
          // behaviour. One home, one set of tests.
          rateLimited: result.rateLimited,
          failed: Boolean(result.error),
          newItems: result.newItems,
        })
      } catch (err) {
        // A FEED THAT IS GONE IS NOT A FEED WE FAILED TO REACH, and conflating the
        // two put a permanent error under some readers' Refresh button.
        //
        // `feedsInScope` reads subscriptions at depth 0, so it yields bare ids and
        // cannot tell a live feed from one whose document has been deleted. A
        // subscription that dangled BEFORE `cascadeOnFeedDelete` existed — and
        // those are already in the live database, four of them in dev when this
        // was written — therefore reaches this worker, `findByID` throws NotFound,
        // and counting that as `failed` makes `aggregateOutcome` return 'failed'.
        // The reader then sees "Could not reach some feeds" on EVERY unscoped tap,
        // forever, with nothing actually wrong.
        //
        // SKIPPED rather than counted, so it contributes to neither the failure nor
        // the throttled tally. A scope holding nothing else aggregates to 'ok',
        // which is the honest answer: the user asked to refresh something that does
        // not exist, and nothing failed.
        //
        // ⚠ NOTHING IS PUSHED for this case, which is deliberate and is NOT the
        // same as this file's `skipped: true`. That flag means "a Reddit feed we
        // chose not to fetch", which AC 11 renders as its own message; a dangling
        // subscription has no feed to say anything about. Pushing `skipped: true`
        // here would make an all-dangling scope claim it hit the Reddit schedule.
        //
        // Everything else still counts as a failure. A persist that threw, a
        // validation error, a database fault: those are real, and the reader is
        // told. A throw is never a throttle: the host did not ask us to slow down.
        if (isNotFound(err)) {
          payload.logger.warn(`scopeRefresh: feed ${feedIds[index]} no longer exists, skipping (dangling subscription)`)
        } else {
          payload.logger.warn(`scopeRefresh: feed ${feedIds[index]} threw (${String(err)})`)
          results.push({ throttled: false, failed: true, rateLimited: false, skipped: false, newItems: 0 })
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(SCOPE_REFRESH_CONCURRENCY, feedIds.length) }, worker))

  const status = aggregateOutcome(results)
  const newItems = results.reduce((sum, r) => sum + r.newItems, 0)

  // `attempted` is reported alongside the scope size, because since dangling feeds
  // are skipped the two can differ — and a log reading "scope 5 feed(s) → ok" when
  // only 3 were ever fetched invites exactly the wrong conclusion from whoever
  // reads it next.
  const attempted = results.length
  payload.logger.info(
    `scopeRefresh: user ${input.userId} scope ${feedIds.length} feed(s), ${attempted} attempted` +
      `${attempted === feedIds.length ? '' : ` (${feedIds.length - attempted} skipped, feed no longer exists)`}` +
      ` → ${status} (new items ${newItems})`,
  )

  return { status, feeds: feedIds.length, newItems }
}

/**
 * The job id of this user's kick that is still outstanding, or `null`.
 *
 * Used by the kick endpoint to reuse an in-flight kick instead of stacking a
 * second one. Two concurrent kicks fight over the single per-user outcome row —
 * whichever finishes first writes its terminal and the slower sibling overwrites
 * it — which strands a client waiting on the loser's id.
 *
 * A `pending` row whose job row has already vanished is NOT outstanding:
 * `deleteJobOnComplete` removes the job on success, so a `pending` outcome with
 * no job behind it means the writer died between enqueue and completion. Left
 * unchecked that would block the user's refreshes forever, which is a worse
 * failure than a duplicate kick.
 */
export const readPendingKick = async (
  payload: Payload,
  userId: string,
  requested?: ReadScope,
): Promise<string | null> => {
  const rows = await payload.find({
    collection: 'refresh-outcomes',
    where: { and: [{ user: { equals: userId } }, { status: { equals: 'pending' } }] },
    limit: 1,
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  const jobId = rows.docs[0]?.jobId
  if (!jobId) return null

  try {
    const job = await payload.findByID({ collection: 'payload-jobs', id: jobId, overrideAccess: true })
    if (!job) return null

    // A job still on the books is genuinely outstanding. Three ways it is NOT,
    // and every one of them must fall through to a fresh kick — a `pending` row
    // pointing at a job that will never write is a PERMANENT wedge: every future
    // kick reuses the dead id, so the user silently never refreshes again.
    //
    //   * completed — a retry finished it and the row is residue;
    //   * `hasError` — a permanently failed job. Payload's runner skips these,
    //     and its processing lease only makes an ABANDONED job selectable again,
    //     never a failed one, so nothing in the system will ever resolve it.
    //     Reaching this takes two coincident
    //     faults (the handler writes `failed` before rethrowing), which is why
    //     it is rare rather than impossible — and rare is the wrong bar when the
    //     consequence is a permanently un-refreshable account;
    //   * gone — the job row was deleted, so nothing will write that outcome.
    if (job.completedAt || job.hasError === true) return null

    // Reuse only when the in-flight kick's scope is at least as WIDE as what is
    // being asked for now. Otherwise a single-feed refresh already running would
    // silently swallow an all-feeds tap and the other feeds would never be
    // fetched — the user asked for more and got less, with a success report.
    if (requested && !inFlightCoversRequested(job.input as ScopeRefreshInput | undefined, requested)) return null

    return String(jobId)
  } catch {
    // The job row is gone, so nothing is going to write that outcome.
    return null
  }
}

/**
 * Does an in-flight kick's scope cover what a new tap is asking for?
 *
 * Unscoped (neither feed nor folder) is the widest and covers everything. A
 * narrower in-flight kick covers only a request for exactly the same scope.
 */
const inFlightCoversRequested = (
  inFlight: ReadScope | undefined,
  requested: ReadScope,
): boolean => {
  const wide = (s?: ReadScope) => !s?.feed && !s?.folder
  if (wide(inFlight)) return true
  if (wide(requested)) return false
  if (inFlight?.feed) return inFlight.feed === requested.feed
  if (inFlight?.folder) return inFlight.folder === requested.folder
  return false
}

/**
 * Upsert the caller's single outcome row. One row per user (`user` is unique on
 * the collection), so this is a create-or-update, never an append — growth is
 * bounded by user count and no sweep is needed.
 */
export const writeRefreshOutcome = async (
  payload: Payload,
  userId: string,
  status: RefreshOutcomeStatus,
  jobId?: string,
): Promise<void> => {
  const data = { user: userId, status, ...(jobId ? { jobId } : {}) }

  // OWNERSHIP: a terminal result may only be written by the job that currently
  // OWNS the row.
  //
  // The row is one-per-user, so two concurrent kicks share it. Without this
  // guard the finishing order decides the contents: the first job writes its
  // terminal, the slower sibling overwrites it with its own, and a client
  // waiting on the first sees an id that never matches again. Measured live —
  // the awaited job's outcome was clobbered and never observed.
  //
  // Ownership is taken by the `pending` write at enqueue, so the LATEST kick
  // owns the row, which is the one a client is waiting on. An older sibling
  // finishing afterwards simply does not write. Its work is not wasted — the
  // items it fetched are already persisted; only its report is dropped, and the
  // owner's report is the one the user asked for.
  //
  // `pending` writes deliberately skip this: that IS the ownership transfer.
  if (status !== 'pending' && jobId) {
    const current = await payload.find({
      collection: 'refresh-outcomes',
      where: { user: { equals: userId } },
      limit: 1,
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    const owner = current.docs[0]?.jobId
    if (owner && owner !== jobId) return
  }

  const findExisting = async () =>
    (
      await payload.find({
        collection: 'refresh-outcomes',
        where: { user: { equals: userId } },
        limit: 1,
        depth: 0,
        pagination: false,
        overrideAccess: true,
      })
    ).docs[0]

  const existing = await findExisting()
  if (existing) {
    await payload.update({ collection: 'refresh-outcomes', id: existing.id, data, overrideAccess: true })
    return
  }

  // Find-then-create is a race on a UNIQUE key, and it is reachable: two kicks
  // fired together by a user who has never refreshed both find nothing and both
  // create, and the loser's duplicate-key error surfaced as a 400 on the kick
  // endpoint while its job ran anyway. Catch the collision and fall through to
  // an update — by then the winner's row exists, so there is one to update.
  try {
    await payload.create({ collection: 'refresh-outcomes', data, overrideAccess: true })
  } catch (err) {
    const raced = await findExisting()
    if (!raced) throw err
    await payload.update({ collection: 'refresh-outcomes', id: raced.id, data, overrideAccess: true })
  }
}
