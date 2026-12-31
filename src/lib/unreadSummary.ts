import type { Payload, PayloadRequest, Where } from 'payload'

import { type ReadScope, scopeFeedIds } from './readScope'
import { relId } from './relId'
import { UNREAD_SORT } from './unreadOrder'
import { isFeedFailing } from './feedHealth'

// Shared unread-summary computation: the folder/feed grouping with
// server-computed unread counts plus the flat unread item list (River default
// view). Extracted from the GET /app-reader/unread handler so it can ALSO run
// inside the reader route's SSR loader (bootstrap fn) with no HTTP round-trip,
// eliminating the client-fetch layout-shift flash on /reader refresh (AC 24).
// "Unread" is an exclusion against item-states: every item-states doc for this
// user with readAt set (read = done; no separate dismissed state in reader v2),
// then items NOT in that set. Payload's Local API has no cross-collection join,
// so the anti-join is materialized in app code as one lookup + an id exclusion.

type SummaryFeed = {
  feedId: string
  subscriptionId: string
  feedTitle: string
  feedUrl: string
  unreadCount: number
  faviconUrl: string | null
  // When this SUBSCRIPTION was created — not the feed, which is shared across
  // subscribers. A feed added to an already-polled shared feed holds items whose
  // arrival predates the subscription, so this is what distinguishes a brand-new
  // subscription from an old quiet one. Already on the docs this function
  // fetches, so it costs nothing.
  subscribedAt: string | null
  // The health mark (AC 38): this feed has failed its scheduled poll enough
  // times in a row to be worth flagging. A VERDICT, not the raw counter — the
  // threshold lives in one place (`feedHealth.ts`) and the client must not be
  // able to re-derive it from data, or the sidebar and Manage feeds drift.
  //
  // It rides `SummaryFeed` deliberately, so it refreshes like `unreadCount`
  // rather than arriving on every read. Its timescale is hours, so a scoped read
  // leaving it briefly stale is below its own resolution. AC 38 promises the SSR
  // first paint, not a live mid-session update.
  //
  // Also already on the docs this function fetches, so it too costs no query.
  failing: boolean
}
export type SummaryFolder = {
  folderId: string | null
  folderName: string
  feeds: SummaryFeed[]
  folderUnread: number
}
export type SummaryItem = {
  id: string
  title: string
  /** At most the first `LIST_SUMMARY_MAX` characters. `/app-items/:id/open` answers with all of it. */
  summary?: string | null
  /** Set only on a summary the list cut. */
  summaryCut?: true
  url?: string | null
  publishedAt?: string | null
  // Arrival time, not publication time: the tiebreak when two items share a
  // `publishedAt` (`compareUnreadOrder`). The reader does not render it.
  createdAt?: string | null
  feedId: string
  feedTitle: string
}

// The longest summary the list sends (riverbed#95). A row shows at most three lines,
// about 1,070 characters in a window 2560 px wide, and some feeds put the whole
// article in the summary.
const LIST_SUMMARY_MAX = 1500

const listSummary = (summary: string | null | undefined): Pick<SummaryItem, 'summary' | 'summaryCut'> => {
  if (!summary || summary.length <= LIST_SUMMARY_MAX) return { summary }
  // A cut inside a surrogate pair leaves half a character, so drop that half.
  const start = summary.slice(0, LIST_SUMMARY_MAX).replace(/[\uD800-\uDBFF]$/, '')
  return { summary: `${start}…`, summaryCut: true }
}

type UnreadCounts = { ok: true; folders: SummaryFolder[]; totalUnread: number }

// Every branch carries `cursor`, because a list read is the ONE seam that
// advances the probe cursor. If a branch could omit it, a client refreshing into
// that branch would have to keep its old cursor and would re-report an arrival
// it had just been shown.
//
// Every branch also carries `windowFloor` for the same reason: the cursor alone
// does not tell the probe which items this read could actually SHOW. See
// `listWindowFloor`.
type UnreadSummary =
  | { ok: true; scoped: true; items: SummaryItem[]; cursor: string; windowFloor: string | null }
  | {
      ok: true
      folders: SummaryFolder[]
      items: SummaryItem[]
      totalUnread: number
      cursor: string
      windowFloor: string | null
      /**
       * The `listScope` list, when one was asked for and it named a feed the user
       * subscribes to, or any folder. `items`, `cursor` and `windowFloor` beside
       * it stay the All river's.
       */
      listScopeItems?: SummaryItem[]
    }

// "Published at or after the floor, OR carrying no date at all."
//
// The second half is load-bearing and not obvious: a Mongo range comparison
// matches neither `null` nor a missing field, so a bare `publishedAt >= floor`
// silently hides every undated item. Verified directly against the dev database:
// with four docs (a new date, an old date, an explicit null, and no field), only
// the new date matches. 94 items in the real corpus carry no date, and an RSS
// feed is free to omit one, so the bare comparison would make them disappear
// from the reader the moment their feed acquired a floor. `seedFloorFrom` never
// ranks undated items, so they were never the ones being excluded; keep them.
export const itemAtOrAfter = (floor: string): Where => ({
  or: [{ publishedAt: { greater_than_equal: floor } }, { publishedAt: { exists: false } }],
})

// The caller's per-feed history floors, from subscription docs already loaded.
// Shared so every surface that answers "which items count as this user's"
// derives the floor the same way; mark-all in particular must agree with the
// list, or it marks items the user was never shown.
export function floorsFromSubscriptions(
  docs: { feed?: unknown; seededFrom?: string | null }[],
): Map<string, string | null> {
  const floors = new Map<string, string | null>()
  for (const sub of docs) {
    const feed = typeof sub.feed === 'object' && sub.feed ? (sub.feed as { id: string | number }) : null
    if (!feed) continue
    floors.set(String(feed.id), sub.seededFrom ?? null)
  }
  return floors
}

// Restricts a set of feeds to each subscription's own history floor.
//
// Feeds WITHOUT a floor collapse into a single `in` clause rather than one
// clause each, so a reader whose subscriptions all predate this field pays for
// exactly one condition, the same as before. Only floored feeds cost a clause,
// because a per-key threshold has no single-condition form.
export function feedScopeWithFloors(feedIds: string[], floorByFeed: Map<string, string | null>): Where {
  const unfloored: string[] = []
  const floored: Where[] = []
  for (const id of feedIds) {
    const floor = floorByFeed.get(id)
    if (floor) floored.push({ and: [{ feed: { equals: id } }, itemAtOrAfter(floor)] })
    else unfloored.push(id)
  }
  if (floored.length === 0) return { feed: { in: feedIds } }
  if (unfloored.length === 0) return { or: floored }
  return { or: [{ feed: { in: unfloored } }, ...floored] }
}

type Model = Payload['db']['collections'][string]

/**
 * A collection's Mongoose model, and the cast from a Payload id to that model's
 * OWN ObjectId class. The one this repo can import comes from `mongodb`, a
 * different BSON major than mongoose's driver, which refuses it. `null` when the
 * adapter exposes no model.
 */
function mongoModel(payload: Payload, slug: 'items' | 'item-states') {
  const model = (payload.db as Partial<Payload['db']> | undefined)?.collections?.[slug] as Model | undefined
  const ObjectId = model?.base?.Types?.ObjectId
  if (!model || !ObjectId) return null
  return { model, toId: (id: string | number) => (/^[0-9a-f]{24}$/i.test(String(id)) ? new ObjectId(String(id)) : id) }
}

/**
 * `feedScopeWithFloors` written in Mongo's own terms, for the reads that go to
 * the model. The two must keep admitting the same documents, or a badge or a
 * scoped list disagrees with the river. `feedIds` must not be empty: Mongo
 * refuses an empty `$or`.
 */
function mongoFeedScope(feedIds: string[], floorByFeed: Map<string, string | null>, toId: (id: string) => unknown) {
  const unfloored: string[] = []
  const floored: Record<string, unknown>[] = []
  for (const id of feedIds) {
    const floor = floorByFeed.get(id)
    if (!floor) unfloored.push(id)
    else {
      floored.push({
        feed: toId(id),
        // `null` matches an explicit null AND a missing field: `itemAtOrAfter`.
        $or: [{ publishedAt: { $gte: new Date(floor) } }, { publishedAt: null }],
      })
    }
  }
  return { $or: [...(unfloored.length > 0 ? [{ feed: { $in: unfloored.map(toId) } }] : []), ...floored] }
}

/**
 * Unread counts for every feed, from ONE aggregation, or `null` when the adapter
 * exposes no Mongoose model and the caller has to count another way.
 *
 * `payload.count` applies the collection's read access and this does not, so
 * `feedIds` must already be the caller's own subscribed feeds. Feeds with no
 * unread item are absent from the map.
 *
 * `aggregate` does no schema casting, so every id and date is converted first.
 */
async function aggregateUnreadCounts(opts: {
  payload: Payload
  feedIds: string[]
  floorByFeed: Map<string, string | null>
  actedItemIds: string[]
}): Promise<Map<string, number> | null> {
  const { payload, feedIds, floorByFeed, actedItemIds } = opts
  const items = mongoModel(payload, 'items')
  if (!items) return null
  const { model, toId } = items

  const rows = await model.aggregate<{ _id: unknown; count: number }>([
    {
      $match: {
        ...mongoFeedScope(feedIds, floorByFeed, toId),
        ...(actedItemIds.length > 0 ? { _id: { $nin: actedItemIds.map(toId) } } : {}),
      },
    },
    { $group: { _id: '$feed', count: { $sum: 1 } } },
  ])
  return new Map(rows.map((row) => [String(row._id), row.count]))
}

/** Unread counts per feed. Real counts, never derived from the capped list. */
async function unreadCountsByFeed(opts: {
  payload: Payload
  req: PayloadRequest
  feedIds: string[]
  floorByFeed: Map<string, string | null>
  actedItemIds: string[]
}): Promise<Map<string, number>> {
  const { payload, req, feedIds, floorByFeed, actedItemIds } = opts
  const aggregated = await aggregateUnreadCounts({ payload, feedIds, floorByFeed, actedItemIds })
  if (aggregated) return aggregated

  const countByFeed = new Map<string, number>()
  await Promise.all(
    feedIds.map(async (feedId) => {
      const floor = floorByFeed.get(feedId)
      const { totalDocs } = await payload.count({
        collection: 'items',
        where: {
          and: [
            { feed: { equals: feedId } },
            // The sidebar count has to agree with the list, or a feed shows
            // unread items the river will never surface. Same undated-item
            // caveat as itemAtOrAfter, which is why it goes through the helper.
            ...(floor ? [itemAtOrAfter(floor)] : []),
            ...(actedItemIds.length > 0 ? [{ id: { not_in: actedItemIds } }] : []),
          ],
        },
        overrideAccess: false,
        req,
      })
      countByFeed.set(feedId, totalDocs)
    }),
  )
  return countByFeed
}

/**
 * Every item id this user has marked read (`readAt` present and non-null).
 *
 * Uses a lean Mongoose projection when available so a user with tens of
 * thousands of read items does not pay for Payload's per-document `afterRead`
 * hydration loop just to pluck `item` ids, and lets Mongo serve the query
 * directly from the `{ user, readAt, item }` index. `$ne: null` alone, because an
 * `$exists` beside it makes Mongo fetch every document. The planner can still pick
 * an index that fetches, once a reader has a row marked unread again. Falls back
 * to the Local API when no Mongoose model is present.
 *
 * `ItemStates.access.read` is `ownerOnly` and the collection carries no
 * `afterRead` hooks, so filtering by `user.id` here is access-equivalent.
 */
export async function readActedItemIds(opts: {
  payload: Payload
  req: PayloadRequest
  user: { id: string | number }
}): Promise<string[]> {
  const { payload, req, user } = opts
  const model = (payload.db as Partial<Payload['db']> | undefined)?.collections?.['item-states'] as
    | {
        base?: { Types?: { ObjectId?: new (id: string) => unknown } }
        find?: (
          filter: Record<string, unknown>,
          projection: Record<string, 0 | 1>,
        ) => { lean: () => Promise<Array<{ item?: unknown }>> }
      }
    | undefined
  const ObjectId = model?.base?.Types?.ObjectId
  if (model && typeof model.find === 'function' && ObjectId) {
    const rawId = String(user.id)
    const userId = /^[0-9a-f]{24}$/i.test(rawId) ? new ObjectId(rawId) : user.id
    const rows = await model
      .find({ user: userId, readAt: { $ne: null } }, { item: 1, _id: 0 })
      .lean()
    return rows.map((row) => String(row.item))
  }

  const actedStates = await payload.find({
    collection: 'item-states',
    where: {
      and: [{ user: { equals: user.id } }, { readAt: { exists: true } }],
    },
    depth: 0,
    pagination: false,
    select: { item: true },
    overrideAccess: false,
    req,
  })
  return actedStates.docs.map((d) => String(relId(d.item)))
}

/**
 * The unread item ids of `feedIds`, from the states of those feeds' items alone,
 * or `null` when there is no Mongoose model. The cost follows the size of the
 * scope and not everything the reader has ever read.
 *
 * Both reads skip Payload, whose per-document work made a folder of 14 feeds
 * slower than reading the history. So no access control runs here: `feedIds` must
 * be the caller's own subscriptions, and the ids are for an access-checked read.
 */
async function unreadIdsInFeeds(opts: {
  payload: Payload
  user: { id: string | number }
  feedIds: string[]
  floorByFeed: Map<string, string | null>
}): Promise<string[] | null> {
  const { payload, user, feedIds, floorByFeed } = opts
  const items = mongoModel(payload, 'items')
  const states = mongoModel(payload, 'item-states')
  if (!items || !states) return null
  if (feedIds.length === 0) return []

  const inScope = await items.model.find(mongoFeedScope(feedIds, floorByFeed, items.toId), { _id: 1 }).lean<{ _id: unknown }[]>()
  const read = await states.model
    .find(
      { user: states.toId(user.id), item: { $in: inScope.map((row) => row._id) }, readAt: { $ne: null } },
      { item: 1, _id: 0 },
    )
    .lean<{ item?: unknown }[]>()
  const readIds = new Set(read.map((row) => String(row.item)))
  return inScope.map((row) => String(row._id)).filter((id) => !readIds.has(id))
}

/**
 * The unread items of `feedIds`, as the `where` of an access-checked read. The
 * list and mark-all both ask this, so neither can cover an item the other does not.
 *
 * `floorByFeed` holds every feed the reader follows. A scope that is all of them
 * excludes the read history instead, because there the ids are the slower read.
 *
 * An item stored after this returns can be missing from the read that uses it, so
 * a caller that issues a cursor takes the cursor first.
 */
export async function unreadItemsWhere(opts: {
  payload: Payload
  req: PayloadRequest
  user: { id: string | number }
  feedIds: string[]
  floorByFeed: Map<string, string | null>
}): Promise<Where> {
  const { feedIds, floorByFeed } = opts
  const unreadIds = feedIds.length < floorByFeed.size ? await unreadIdsInFeeds(opts) : null
  if (unreadIds) return { id: { in: unreadIds } }
  return notYetRead(feedIds, floorByFeed, await readActedItemIds(opts))
}

const notYetRead = (feedIds: string[], floorByFeed: Map<string, string | null>, actedItemIds: string[]): Where => ({
  and: [
    feedScopeWithFloors(feedIds, floorByFeed),
    ...(actedItemIds.length > 0 ? [{ id: { not_in: actedItemIds } }] : []),
  ],
})

/**
 * The cursor a list read issues: the newest ARRIVAL in scope, read or not.
 *
 * **Read state is deliberately absent, and that is the whole point.** The probe
 * asks "has anything arrived since this cursor" WITHOUT excluding read items,
 * because that exclusion is the unbounded `not_in` the probe exists to avoid. A
 * cursor derived from the UNREAD list therefore answers a different question
 * than the one it gets compared against, and it moves BACKWARDS the moment the
 * newest item is read — which pinned the dot on permanently, with Refresh unable
 * to clear it.
 *
 * One document, `sort: '-createdAt'`, over the same floored feed scope the probe
 * uses, so it rides the `{feed, createdAt}` index and costs what the probe costs.
 *
 * `fallback` (server-now) covers a scope holding no items at all: "nothing
 * before now counts as new" is exactly right there, and the next arrival raises
 * the dot.
 */
async function newestArrivalCursor(opts: {
  payload: Payload
  req: PayloadRequest
  feedIds: string[]
  floorByFeed: Map<string, string | null>
  fallback: string
}): Promise<string> {
  const { payload, req, feedIds, floorByFeed, fallback } = opts
  if (feedIds.length === 0) return fallback
  const newest = await payload.find({
    collection: 'items',
    where: feedScopeWithFloors(feedIds, floorByFeed),
    depth: 0,
    limit: 1,
    pagination: false,
    select: { createdAt: true },
    sort: '-createdAt',
    overrideAccess: false,
    req,
  })
  const createdAt = newest.docs[0]?.createdAt
  return typeof createdAt === 'string' ? createdAt : fallback
}

/**
 * The oldest `publishedAt` this read could actually SHOW — the bottom edge of
 * the list's window — or `null` when the window holds everything in scope.
 *
 * **Why the cursor is not sufficient on its own, and the defect that proved it.**
 * The cursor tracks ARRIVAL (`createdAt`, unbounded); the list is ordered by
 * PUBLICATION (`-publishedAt`) and capped. Those are different orderings with
 * different cut-offs, so an arrival can advance the cursor without ever entering
 * the list: a reader past the cap gets an item backdated below the cap's edge, or
 * an UNDATED one (Mongo sorts null/missing last under `-publishedAt`, and 94
 * items in the real corpus carry no date). The probe raised the dot for it, the
 * tap advanced the cursor past it, the dot cleared, and the item was never shown
 * and never announced again. A dot that promises something the river will not
 * show is worse than no dot.
 *
 * So a read issues the window's floor alongside its cursor and the probe asks
 * its question INSIDE that window (see `probeNewItems`). The dot then means
 * exactly "there is something new that this list will show you".
 *
 * `null` when the cap did not bind — every item in scope is inside the window, so
 * there is nothing to exclude and the probe asks the unbounded question. This is
 * the ordinary case for a reader near zero unread, which is why the whole
 * mechanism is invisible to them.
 *
 * **Two things this rests on, both verified rather than assumed.**
 *
 * 1. **Undated items sort LAST under `-publishedAt`.** Mongo's BSON order puts
 *    null below Date, so a descending sort puts dates first and null/missing at
 *    the bottom. That is why an undated item can only ever be at the bottom edge
 *    of a returned window, never inside it while dated items are excluded.
 *    NOTE: this is Mongo-specific. `payload.config.ts` still carries a
 *    `vercelPostgresAdapter` fallback, and Postgres `ORDER BY … DESC` puts NULLs
 *    FIRST — undated items would sit at the TOP of the river, inside the window,
 *    and the probe would then wrongly exclude them. The floor logic here is
 *    correct for the adapter this app actually runs on and would need revisiting
 *    for the other one.
 * 2. **The real sort is `{publishedAt: -1, createdAt: -1}`, not `publishedAt`
 *    alone.** Payload appends a `-createdAt` fallback whenever the sort key is not
 *    unique (`@payloadcms/db-mongodb/dist/queries/buildSortParam.js:87-103`, gated
 *    on `adapter.disableFallbackSort`, which this repo does not set). Two
 *    consequences the floor depends on: an arrival TYING the floor sorts ABOVE the
 *    incumbents it ties, so `greater_than_equal` shows it rather than stranding it;
 *    and the newest undated arrival is the FIRST of the undated group rather than
 *    an arbitrary member of it. Setting `disableFallbackSort`, or an upstream
 *    change to that default, would silently reopen the lost-arrival class.
 *
 * **When the oldest item in the window is itself undated, `null` is the CORRECT
 * answer, not a degraded one.** An undated item being inside the window means
 * every DATED item in scope is inside it too (dated all sort above undated), and
 * by (2) the newest undated arrival lands at the top of the undated group, which
 * is inside the window as well. So there is nothing the window would legitimately
 * exclude, and the unbounded question is exactly right.
 */
export function listWindowFloor(docs: { publishedAt?: string | null }[], limit: number): string | null {
  // Under the cap: the window is the whole scope, so there is no floor.
  if (docs.length < limit) return null
  const oldest = docs[docs.length - 1]?.publishedAt
  return typeof oldest === 'string' && oldest.length > 0 ? oldest : null
}

type SummaryRequest = {
  payload: Payload
  req: PayloadRequest
  user: { id: string | number }
  /** Absent or both-axes-empty = the unscoped All river. */
  scope?: ReadScope
  /**
   * For the SSR seed: the UNSCOPED summary, plus this scope's list as
   * `listScopeItems`, from one read of the subscriptions, the read states and
   * the cursor. Ignored when `scope` is set.
   */
  listScope?: ReadScope
}

/**
 * `countsOnly` is the sidebar's folders and counts with no list, and it ignores both
 * scopes. It issues no cursor and no window, because it showed no article: a client
 * that took either from it would call an arrival seen that it never listed.
 */
export async function computeUnreadSummary(opts: SummaryRequest & { countsOnly: true }): Promise<UnreadCounts>
export async function computeUnreadSummary(opts: SummaryRequest): Promise<UnreadSummary>
export async function computeUnreadSummary(
  opts: SummaryRequest & { countsOnly?: boolean },
): Promise<UnreadSummary | UnreadCounts> {
  const { payload, req, user } = opts
  const { feed: scopeFeed = null, folder: scopeFolder = null } = opts.scope ?? {}
  const isScoped = Boolean(scopeFeed || scopeFolder)

  // The river needs the whole history whatever the subscriptions say, so it does
  // not wait for them. A scope does: they decide whether it needs the history.
  const history = isScoped ? null : readActedItemIds({ payload, req, user })
  // It is awaited below. This is for when the subscriptions fail first.
  history?.catch(() => {})

  const subs = await payload.find({
    collection: 'subscriptions',
    where: { user: { equals: user.id } },
    // depth 2 so feed.domain populates to the Domains upload doc (with its
    // same-origin favicon `url`), not just the relationship id.
    depth: 2,
    pagination: false,
    overrideAccess: false,
    req,
  })

  const feedById = new Map<
    string,
    {
      id: string
      subscriptionId: string
      title: string
      url: string
      folderId: string | null
      folderName: string | null
      faviconUrl: string | null
      subscribedAt: string | null
      failing: boolean
    }
  >()
  for (const sub of subs.docs) {
    const feed = typeof sub.feed === 'object' && sub.feed ? sub.feed : null
    if (!feed) continue
    const domain = feed.domain && typeof feed.domain === 'object' ? feed.domain : null
    // Grouping keys off the folder RELATIONSHIP id (stable across renames).
    const folder = sub.folder && typeof sub.folder === 'object' ? sub.folder : null
    feedById.set(String(feed.id), {
      id: String(feed.id),
      subscriptionId: String(sub.id),
      // A subscription's own `title` override wins over the shared Feed doc's
      // title (Feeds are deduped across subscribers, so rename is per-subscriber).
      title: sub.title || feed.title || feed.url || 'Untitled feed',
      url: feed.url,
      folderId: folder ? String(folder.id) : null,
      folderName: folder ? folder.name : null,
      faviconUrl: domain && typeof domain.url === 'string' ? domain.url : null,
      // `Subscriptions` has `timestamps: true` and this query has no `select`
      // restriction, so `createdAt` is already on the doc — carrying it costs
      // zero extra queries.
      subscribedAt: typeof sub.createdAt === 'string' ? sub.createdAt : null,
      // Same story: the populated Feed doc already carries the counter, so the
      // health verdict is a comparison, not a query. It reads the SHARED Feed
      // doc rather than the subscription, which is correct — reachability is a
      // property of the feed, and two subscribers to a dead feed should both
      // see it marked.
      failing: isFeedFailing(feed),
    })
  }
  // Per-subscription history floors (Subscriptions.seededFrom), from the
  // subscriptions already loaded above, so this costs no extra query.
  const floorByFeed = floorsFromSubscriptions(subs.docs)

  const feedIds = [...feedById.keys()]

  const sidebarOf = (countByFeed: Map<string, number>): Omit<UnreadCounts, 'ok'> => {
    // Ungrouped feeds (folderId null) all key to the same '' bucket.
    const folderMap = new Map<string, SummaryFolder>()
    for (const feed of feedById.values()) {
      const key = feed.folderId ?? ''
      if (!folderMap.has(key)) folderMap.set(key, { folderId: feed.folderId, folderName: feed.folderName ?? '', feeds: [], folderUnread: 0 })
      const unreadCount = countByFeed.get(feed.id) ?? 0
      folderMap.get(key)!.feeds.push({
        feedId: feed.id,
        subscriptionId: feed.subscriptionId,
        feedTitle: feed.title,
        feedUrl: feed.url,
        unreadCount,
        faviconUrl: feed.faviconUrl,
        subscribedAt: feed.subscribedAt,
        failing: feed.failing,
      })
    }
    const folders: SummaryFolder[] = [...folderMap.values()].map((f) => ({
      ...f,
      folderUnread: f.feeds.reduce((sum, x) => sum + x.unreadCount, 0),
    }))
    return { folders, totalUnread: [...countByFeed.values()].reduce((sum, x) => sum + x, 0) }
  }

  if (opts.countsOnly) {
    if (feedIds.length === 0) return { ok: true, folders: [], totalUnread: 0 }
    const actedItemIds = await (history ?? readActedItemIds({ payload, req, user }))
    return { ok: true, ...sidebarOf(await unreadCountsByFeed({ payload, req, feedIds, floorByFeed, actedItemIds })) }
  }

  if (feedIds.length === 0) {
    // No subscriptions: nothing can be outside a window that holds nothing, so
    // the floor is null rather than "now".
    return { ok: true, folders: [], items: [], totalUnread: 0, cursor: new Date().toISOString(), windowFloor: null }
  }

  // Optional scope: a scoped request returns THAT scope's unread items in full
  // (up to a generous cap), instead of the global newest-500 river.
  const SCOPE_LIMIT = 5000
  const RIVER_LIMIT = 500

  // One rule for which feeds a scope covers (`scopeFeedIds`), shared with the
  // probe and mark-all.
  const folderByFeed = new Map([...feedById].map(([id, feed]) => [id, feed.folderId]))
  const inScope = scopeFeedIds(opts.scope, folderByFeed)
  // No second list when `listScope` names nothing the reader can narrow to: that
  // list would be the river again.
  const { feed: listFeed, folder: listFolder } = opts.listScope ?? {}
  const narrowsList = Boolean((listFeed && feedById.has(listFeed)) || listFolder)
  const listScopeFeedIds = !isScoped && narrowsList ? scopeFeedIds(opts.listScope, folderByFeed) : null

  // The cursor is taken BEFORE the list query, and the order is load-bearing.
  //
  // Taken after, it can sit AHEAD of what the read returned: a poll cycle that
  // commits a batch between the two queries gets picked up by the cursor but not
  // by the list, so every item in that batch lands below the cursor and the probe
  // reports nothing new about them — forever, if that feed set then goes quiet.
  // So this await must finish before any list query starts; the lists and the
  // counts can then run together.
  //
  // Taken first, the cursor is never newer than the list's own snapshot. An
  // arrival in the window is then reported as new on the next probe even though
  // the read already showed it, which is a redundant dot the next read clears.
  // That is the direction the deleted `cursorFromItems` was careful to fail in,
  // and the plan's Step 2 is explicit about not trading it away.
  //
  // A scope narrower than the reader's feeds needs no history: its list asks for
  // the unread ids itself, below, which is after the cursor as well.
  const narrowed = isScoped && inScope.length < floorByFeed.size
  const [cursor, actedItemIds] = await Promise.all([
    newestArrivalCursor({
      payload,
      req,
      feedIds: inScope,
      floorByFeed,
      fallback: new Date().toISOString(),
    }),
    narrowed ? [] : (history ?? readActedItemIds({ payload, req, user })),
  ])

  const readList = async (
    listFeedIds: string[],
    limit: number,
    where: Where = notYetRead(listFeedIds, floorByFeed, actedItemIds),
  ): Promise<{ items: SummaryItem[]; windowFloor: string | null }> => {
    if (listFeedIds.length === 0) return { items: [], windowFloor: null }
    const unread = await payload.find({
      collection: 'items',
      where,
      depth: 0,
      pagination: false,
      limit,
      // Every field `SummaryItem` carries and nothing else: an item's
      // `extractedHtml` can run to a megabyte, and a list never shows it.
      select: { title: true, summary: true, url: true, publishedAt: true, createdAt: true, feed: true },
      sort: UNREAD_SORT,
      overrideAccess: false,
      req,
    })
    return {
      items: unread.docs.map((item) => {
        const feedId = String(item.feed)
        return {
          id: String(item.id),
          title: item.title ?? '',
          ...listSummary(item.summary),
          url: item.url,
          publishedAt: item.publishedAt,
          createdAt: item.createdAt,
          feedId,
          feedTitle: feedById.get(feedId)?.title ?? 'Unknown feed',
        }
      }),
      // The bottom edge of what this read can show, issued to the client alongside
      // the cursor so the probe cannot promise an item the river will not display.
      // Compared against the SAME limit the query used.
      windowFloor: listWindowFloor(unread.docs, limit),
    }
  }

  // A scoped request wants only that scope's items — the sidebar counts are
  // unchanged by navigation, so skip the per-feed count queries and folder
  // grouping and return early.
  if (isScoped) {
    const { items, windowFloor } = await readList(
      inScope,
      SCOPE_LIMIT,
      narrowed ? await unreadItemsWhere({ payload, req, user, feedIds: inScope, floorByFeed }) : undefined,
    )
    // Scoped to the same feeds the list was, because the probe scopes itself the
    // same way — a cursor from a wider scope would sit ahead of this view and
    // swallow arrivals in it.
    return {
      ok: true,
      items,
      scoped: true,
      cursor,
      windowFloor,
    }
  }

  const [{ items, windowFloor }, countByFeed, listScopeRead] = await Promise.all([
    readList(feedIds, RIVER_LIMIT),
    unreadCountsByFeed({ payload, req, feedIds, floorByFeed, actedItemIds }),
    listScopeFeedIds ? readList(listScopeFeedIds, SCOPE_LIMIT) : null,
  ])

  return {
    ok: true,
    ...sidebarOf(countByFeed),
    items,
    cursor,
    windowFloor,
    ...(listScopeRead ? { listScopeItems: listScopeRead.items } : {}),
  }
}
