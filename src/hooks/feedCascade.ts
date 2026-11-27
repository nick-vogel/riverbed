import type { BulkOperationResult, CollectionBeforeDeleteHook, CollectionSlug, SelectType } from 'payload'
import { APIError } from 'payload'

// Deleting a feed takes everything that pointed at it with it.
//
// **The failure this closes, which is worse than tidiness.** `Subscriptions.feed`
// is `required`, so the sibling `folderCascade` trick — null the relationship and
// let the row live on — is not available here: a subscription to a deleted feed
// can only DANGLE. And a dangling subscription is not inert, because the two
// surfaces that answer "is there anything new" read it differently.
// `computeUnreadSummary` takes `sub.feed` only when it populates to an object, so
// the subscription is dropped and its feed contributes nothing to the cursor;
// `probeNewItems` accepted a bare id too, so the same feed stayed in the probe's
// scope. Probe scope wider than cursor scope means the orphaned items sit above a
// cursor derived without them: every probe finds them, no read can advance past
// them, and the reader gets a dot that Refresh cannot clear. `gate-feed-cascade`
// reproduces it end to end.
//
// **`saves` is deliberately absent from this cascade.** A save is the product's
// reason to exist, its own collection header records that saves survive
// unsubscribing, and `GET /app-outbox` already serves the stored
// `renderedMarkdown` snapshot when an item cannot be loaded — naming
// `items.delete is isAdmin` as the reason it can happen. Deleting a feed must not
// become the one path that destroys a capture, so the save keeps its snapshot and
// its `item` relationship is allowed to dangle, which is the state the outbox is
// already written to handle.
//
// `overrideAccess: true` is sound for the same reason it is in `folderCascade`:
// every `where` below is scoped to the exact feed being deleted (or to items of
// it), and the delete this runs inside is already `isAdmin`. `req` is threaded on
// every call so the cascade joins whatever transaction the outer delete opened.
//
// ⚠ **THERE IS NO TRANSACTION, IN DEV OR IN PRODUCTION, so the cascade is NOT
// atomic anywhere.** An earlier version of this comment claimed it was, which is
// the kind of safety argument that is worse than none. The Mongo adapter
// disables transactions outright when the connection is not a replica set
// (`@payloadcms/db-mongodb/dist/connect.js`: no `options.replicaSet` →
// `transactionOptions = false` and `beginTransaction` becomes a no-op).
// `docker-compose.dev.yml` runs a plain single-node `mongo:7`, and **production
// is a single node too — confirmed by Nick on 2026-08-05**, so this is not a
// dev-only caveat. Every delete below commits on its own, immediately, and a
// throw part-way leaves the earlier ones done.
//
// THE ORDER IS CHOSEN FOR THAT WORLD rather than for the transactional one. It
// runs least-recoverable to most-recoverable, so the damage from an abort is as
// small as it can be:
//
//   * item-states first — the only rows here that CANNOT be reconstructed, and
//     the order is what lets a RETRY converge. Deleting items first would strand
//     their states: the retry finds no items, so `item: { in: [] }` never names
//     them and they leak forever.
//   * items next.
//   * subscriptions last — the feed doc is still there if the delete aborts, so
//     the reader keeps a working subscription rather than losing one silently.
//
// The alternative, deleting subscriptions first to hide the feed immediately,
// trades a recoverable failure for an unrecoverable one: an abort after that step
// loses the subscription's own `seededFrom` floor and its title override, which
// nothing can rebuild.
//
// ⚠ **WHAT AN ABORT ACTUALLY COSTS THE READER, stated plainly because an earlier
// version of this comment called the middle step "recoverable — a poll re-inserts
// them" and left it there.** It does re-insert them, and that is the problem. The
// re-inserted items are NEW documents with new ids and a fresh `createdAt`, while
// their read state died in step 1. `seededFrom` keys on `publishedAt`, which the
// items keep, so the floor does not suppress them; the dot baseline keys on
// `createdAt`, which is new. So the whole visible backlog comes back UNREAD and
// dotted, for every subscriber of a feed that still exists, and it stays that way
// until an admin retries the delete. Retry promptly.

// Item-states are deleted by `item: { in: [...] }`, which means the id list ends
// up in the query. A feed's backlog is unbounded (the poll re-inserts everything
// the publisher still exposes), so the list is chunked rather than sent whole.
const CHUNK = 500

export const cascadeOnFeedDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const { payload } = req

  // The items first, because their ids are what the item-states delete needs.
  // `pagination: false` returns the whole set; `select` keeps the documents to
  // one field, since only the id (always returned) is used.
  const items = await payload.find({
    collection: 'items',
    where: { feed: { equals: id } },
    depth: 0,
    pagination: false,
    select: { feed: true },
    overrideAccess: true,
    req,
  })
  const itemIds = items.docs.map((doc) => doc.id)

  // Read state before the items themselves: an item-state whose item is already
  // gone cannot be found by this query, so the other order strands them.
  for (let i = 0; i < itemIds.length; i += CHUNK) {
    await refuseOnError(
      payload.delete({
        collection: 'item-states',
        where: { item: { in: itemIds.slice(i, i + CHUNK) } },
        overrideAccess: true,
        req,
      }),
      'item-states',
      id,
    )
  }

  await refuseOnError(
    payload.delete({ collection: 'items', where: { feed: { equals: id } }, overrideAccess: true, req }),
    'items',
    id,
  )

  await refuseOnError(
    payload.delete({ collection: 'subscriptions', where: { feed: { equals: id } }, overrideAccess: true, req }),
    'subscriptions',
    id,
  )
}

/**
 * Turns a partially-failed bulk delete into a thrown error, so the feed itself is
 * NOT deleted on top of a half-done cascade.
 *
 * Payload's bulk delete resolves with `{ docs, errors }` instead of rejecting
 * when individual documents fail, so the happy-path `await` alone reports success
 * for exactly the outcome this hook exists to prevent. Verified against the
 * installed build rather than assumed: a `where`-based `payload.delete` routes to
 * the delete operation, which catches per-document failures and resolves with
 * them in `errors`.
 *
 * The result type is Payload's own `BulkOperationResult`, NOT a hand-written
 * shape with an optional `errors`. That shape typechecked against anything, so a
 * future internal build that renamed or dropped the field would leave this guard
 * as permanent dead code and let a partial cascade through silently — the exact
 * outcome it exists to refuse. Now it is a compile error.
 *
 * **What refusing does and does not undo.** It stops the FEED from being deleted,
 * which keeps every surviving subscription pointing at a document that still
 * exists — no dangling rows, and the admin can retry. It does not roll back the
 * rows already removed, because there is no transaction to roll back (see the
 * header). The message says so, because an admin who reads "nothing was deleted"
 * and moves on is exactly who this would mislead.
 */
async function refuseOnError(
  op: Promise<BulkOperationResult<CollectionSlug, SelectType>>,
  collection: string,
  feedId: string | number,
): Promise<void> {
  const result = await op
  const errors = result?.errors ?? []
  if (errors.length > 0) {
    throw new APIError(
      `Could not delete feed ${feedId}: ${errors.length} ${collection} could not be removed (${errors[0]?.message ?? 'no reason given'}). ` +
        `The feed was NOT deleted, so nothing is left pointing at a missing feed. Rows removed before this step are already gone and are not rolled back: ` +
        `if its items were among them, the next poll re-adds them as UNREAD for every subscriber. Retry the delete now.`,
      500,
    )
  }
}
