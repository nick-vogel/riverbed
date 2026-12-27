import type { Payload, PayloadRequest } from 'payload'

import type { RefreshOutcome as RefreshOutcomeDoc } from '@/payload-types'

import type { ReadScope } from './readScope'
import { readPollOutcome } from './pollOutcome'
import { UNGROUPED_FOLDER } from './ungroupedFolder'
import { feedScopeWithFloors, floorsFromSubscriptions } from './unreadSummary'

// "Is there anything new?" — and nothing else.
//
// Deliberately NOT `computeUnreadSummary` with a smaller limit. That builds an
// `id: { not_in: [every item this user has ever read] }` plus one `count()` per
// subscribed feed; it measures 32-47ms at reference scale, which is fine for a
// tap but not for something running every two minutes in every open tab,
// forever. This asks a bounded question: does ONE item exist newer than the
// cursor, in feeds you are subscribed to.
//
// Shape confirmed against Feedly's own client (2026-07-27):
// `/v3/streams/ids?newerThan=<ms>&unreadOnly=true&count=1` returns `{"ids":[]}`
// or a single id. `count=1` is the design — it asks WHETHER, never how many.

/**
 * The outcomes the probe can surface, DERIVED from the generated collection type
 * rather than restated.
 *
 * A hand-written union sat here and a review caught it: it duplicated
 * `RefreshOutcome['status']` from `src/payload-types.ts` and collided by name
 * with the generated document interface. The failure that mattered was silent —
 * Phase 3 adds an outcome to `RefreshOutcomes.ts`, `payload-types.ts`
 * regenerates, this union does not, `tsc` stays green, and the probe narrows a
 * value the server can now emit. Deriving it turns that into a compile error.
 */
export type RefreshOutcome = RefreshOutcomeDoc['status']

type ProbeResult = {
  ok: true
  hasNew: boolean
  /**
   * The cursor to send on the NEXT probe, which is the one that came in. The
   * client never derives it, and only a list read advances it.
   */
  cursor: string
  /**
   * Present ONLY while a kick is outstanding. Absent is meaningful: it means
   * there is nothing to report, not that the last kick succeeded.
   */
  outcome?: RefreshOutcome
  /**
   * Which kick `outcome` describes. The client matches this against the job id
   * its own kick returned, and ignores an outcome belonging to any other —
   * without it, the permanently-stored row from a PREVIOUS kick reads as a
   * fresh answer the instant a new tap starts waiting.
   */
  outcomeJobId?: string
}



export async function probeNewItems(opts: {
  payload: Payload
  req: PayloadRequest
  user: { id: string | number }
  /** ISO timestamp. Items created at or before this are not new. */
  cursor: string
  /**
   * The bottom edge of the list's window, issued by the read that issued the
   * cursor (see `listWindowFloor`). `null` means the window held everything in
   * scope, so the question is unbounded.
   */
  windowFloor?: string | null
  /** Absent or both-axes-empty = the unscoped All river. */
  scope?: ReadScope
}): Promise<ProbeResult> {
  const { payload, req, user, cursor, windowFloor = null } = opts
  const { feed: scopeFeed = null, folder: scopeFolder = null } = opts.scope ?? {}

  const subs = await payload.find({
    collection: 'subscriptions',
    where: { user: { equals: user.id } },
    // depth 1, NOT 0, and the difference is load-bearing rather than a
    // micro-optimisation missed.
    //
    // `floorsFromSubscriptions` reads `sub.feed` only when it is a populated
    // OBJECT, because at the depth its other caller uses, a bare id means the
    // relationship DANGLED (the feed doc is gone) and must not get a floor. At
    // depth 0 every `feed` is a bare id, so the helper returned an EMPTY map and
    // no floors were applied at all — every item below every floor became
    // visible. It fails OPEN, and `gate-probe` caught it.
    //
    // depth 1 populates `feed` and stops there. `computeUnreadSummary` needs
    // depth 2 to reach `feed.domain` for favicons; this path renders nothing, so
    // it does not.
    depth: 1,
    pagination: false,
    overrideAccess: false,
    req,
  })

  const feedIds: string[] = []
  const folderByFeed = new Map<string, string | null>()
  for (const sub of subs.docs) {
    // A POPULATED OBJECT ONLY, exactly as `floorsFromSubscriptions` and
    // `computeUnreadSummary` both read it. At depth 1 a bare id means the
    // relationship DANGLED — the feed document is gone — and accepting it here is
    // what opened the unclearable dot: the summary drops such a subscription, so
    // the cursor is derived WITHOUT its feed, while this scope kept it. The
    // orphaned items then sit permanently above the cursor, every probe finds
    // them, and no read can advance past them. `gate-feed-cascade` reproduces it.
    //
    // `cascadeOnFeedDelete` now stops new dangling rows from being created, and
    // this is the other half: rows that dangled BEFORE that hook existed are
    // already in the live database and no hook will ever reach them. Agreeing
    // with the summary is what makes those harmless.
    const feed = typeof sub.feed === 'object' && sub.feed ? sub.feed : null
    const feedId = feed ? String(feed.id) : null
    if (!feedId) continue
    feedIds.push(feedId)
    folderByFeed.set(feedId, sub.folder ? String(typeof sub.folder === 'object' ? sub.folder.id : sub.folder) : null)
  }

  const outcome = await readOutcome({ payload, req, user })

  if (feedIds.length === 0) {
    return { ok: true, hasNew: false, cursor, ...(outcome ? { outcome: outcome.status, ...(outcome.jobId ? { outcomeJobId: outcome.jobId } : {}) } : {}) }
  }

  // Scope narrowing mirrors `computeUnreadSummary` exactly, so the dot cannot
  // disagree with the list about which feeds are in view.
  let scopeFeedIds = feedIds
  if (scopeFeed && folderByFeed.has(scopeFeed)) {
    scopeFeedIds = [scopeFeed]
  } else if (scopeFolder) {
    scopeFeedIds = feedIds.filter((id) =>
      scopeFolder === UNGROUPED_FOLDER ? folderByFeed.get(id) === null : folderByFeed.get(id) === scopeFolder,
    )
  }
  if (scopeFeedIds.length === 0) {
    return { ok: true, hasNew: false, cursor, ...(outcome ? { outcome: outcome.status, ...(outcome.jobId ? { outcomeJobId: outcome.jobId } : {}) } : {}) }
  }

  const floorByFeed = floorsFromSubscriptions(subs.docs)

  // The scheduled cycle currently persisting items, if one is. Its own items are
  // held back until it settles, so the dot rises ONCE for a finished crawl rather
  // than several times while the cycle is still walking the feed list.
  const liveCycleJob = await liveCycleJobId(payload)

  // The clauses, and why each is here:
  //
  //   * `createdAt > cursor` is the selective one — arrival, not publication.
  //     An item backdated by its publisher still ARRIVED now, and that is what
  //     "anything new" means to a reader watching the dot.
  //   * `feedScopeWithFloors` applies each subscription's `seededFrom` floor, so
  //     the probe cannot raise a dot for an item the list would never show. It
  //     emits per-feed `publishedAt` ranges for floored subscriptions, which no
  //     single compound index serves alongside the `createdAt` range — that
  //     residual is deliberate (see the phase plan's Step 5) and cheap at
  //     `limit: 1`.
  //   * `windowFloor`, when the read that issued the cursor was CAPPED, bounds
  //     the question to what that read could actually display. Without it the dot
  //     can announce an arrival the river will never show — a backdated or
  //     undated item below the cap's edge — and the tap that "dismisses" it
  //     advances the cursor past it, so it is never announced again. See
  //     `listWindowFloor` for the full failure.
  //
  //     **This range EXCLUDES undated items, and that is the intent** — the exact
  //     opposite of `itemAtOrAfter`, which includes them on purpose. A Mongo range
  //     comparison matches neither `null` nor a missing field (verified directly
  //     against the dev database; see `itemAtOrAfter`'s note), and undated items
  //     sort LAST under the list's `-publishedAt`, so when the cap binds they are
  //     outside the window by construction. Excluding them here is what makes the
  //     dot honest about them: they are permanently at the bottom of the river,
  //     never the top, so a dot promising "something new above" is never true of
  //     one. They surface as the reader burns the backlog down and the cap stops
  //     binding, which is ordinary reading rather than a missed notification.
  //   * `createdByJob != <live cycle>`, and ONLY while that cycle is live, holds
  //     back the items the running cycle is still writing. It is deliberately
  //     narrow: it names one job id, so a manual kick's items and every item from
  //     an earlier cycle stay visible, and the dot still rises DURING the cycle
  //     for anything the cycle did not write. A blanket false here would lower an
  //     already-raised dot at cron cadence, because `nextProbeState` lowers on a
  //     current-cursor false.
  //
  // NOT here, deliberately: the river's read-state exclusion. That is the
  // unbounded `id: { not_in: [...] }` this endpoint exists to avoid. The cost is
  // that an item read on another device in the seconds since it arrived can
  // raise a spurious dot, which the next list read clears.
  const found = await payload.find({
    collection: 'items',
    where: {
      and: [
        feedScopeWithFloors(scopeFeedIds, floorByFeed),
        { createdAt: { greater_than: cursor } },
        ...(windowFloor ? [{ publishedAt: { greater_than_equal: windowFloor } }] : []),
        ...(liveCycleJob ? [{ createdByJob: { not_equals: liveCycleJob } }] : []),
      ],
    },
    depth: 0,
    limit: 1,
    pagination: false,
    // `id` is not a selectable key (Payload always returns it), so this selects
    // the smallest real field. The point is that no body is transferred for a
    // question whose answer is "does a row exist".
    select: { createdAt: true },
    sort: '-createdAt',
    overrideAccess: false,
    req,
  })

  return {
    ok: true,
    hasNew: found.docs.length > 0,
    // Echo the cursor. Advancing it here would clear the dot before the user has
    // read anything; only a list read advances it.
    cursor,
    ...(outcome ? { outcome: outcome.status, ...(outcome.jobId ? { outcomeJobId: outcome.jobId } : {}) } : {}),
  }
}

/**
 * The job id of the scheduled poll cycle that is CURRENTLY persisting items, or
 * `null` when no such cycle is running.
 *
 * Two reads, both bounded: the `poll-outcomes` singleton (`limit: 1` on a
 * one-row collection), and, only when that row says `pending`, one keyed
 * `findByID` on `payload-jobs`.
 *
 * **The liveness check is not defensive padding.** `deleteJobOnComplete`
 * defaults to true, so no job row survives success either, and the singleton is
 * upserted rather than appended — it therefore keeps saying `pending` forever if
 * the cycle that wrote it died before its terminal write. Trusting the status
 * alone would apply that dead cycle's exclusion FOREVER, permanently hiding the
 * items it had already persisted before dying. The three rules below are
 * `readPendingKick`'s, in `scopeRefresh.ts`, which holds their canonical
 * statement and the full argument for each: completed, permanently failed, and
 * gone all mean nothing will ever write that terminal.
 *
 * `try/catch` rather than `disableErrors: true`, and the difference from
 * `pollFeedsHandler`'s read of the same collection is deliberate. That handler
 * runs inside a cycle-failure `catch`, so a second one nested in it would be a
 * reader's trap; this function has no surrounding catch for a swallowed throw to
 * collide with, and `findByID` throwing `NotFound` IS the gone case.
 */
async function liveCycleJobId(payload: Payload): Promise<string | null> {
  const record = await readPollOutcome(payload)
  if (!record || record.status !== 'pending' || !record.jobId) return null

  try {
    const job = await payload.findByID({ collection: 'payload-jobs', id: record.jobId, overrideAccess: true })
    if (!job) return null
    if (job.completedAt || job.hasError === true) return null
    return record.jobId
  } catch {
    // The job row is gone, so that cycle will never write its terminal status.
    return null
  }
}

/**
 * The kick outcome, if one is outstanding.
 *
 * A single keyed lookup on a collection holding at most one row per user, so it
 * adds no fan-out. Phase 3 writes this row; phase 2 only reads it. See
 * `RefreshOutcomes` for why the outcome does not live on the `payload-jobs` row.
 */
async function readOutcome(opts: {
  payload: Payload
  req: PayloadRequest
  user: { id: string | number }
}): Promise<{ status: RefreshOutcome; jobId: string | null } | null> {
  const { payload, req, user } = opts
  const rows = await payload.find({
    collection: 'refresh-outcomes',
    where: { user: { equals: user.id } },
    depth: 0,
    limit: 1,
    pagination: false,
    // `jobId` travels WITH the status, and it is load-bearing rather than
    // diagnostic. The row is one-per-user and upserted, so it survives forever
    // after a user's first kick — with only a status on it, a client that
    // starts waiting finds the PREVIOUS kick's terminal value already sitting
    // there and consumes it immediately, reporting the wrong result for every
    // tap after the first. The id is what makes "is this outcome mine" answerable.
    select: { status: true, jobId: true },
    overrideAccess: false,
    req,
  })
  // No cast. `status` already IS `RefreshOutcome` now that the type derives from
  // the generated collection rather than restating it — the cast that used to sit
  // here was what let the two drift apart silently.
  const doc = rows.docs[0]
  return doc ? { status: doc.status, jobId: doc.jobId ?? null } : null
}
