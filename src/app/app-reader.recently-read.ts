import { createFileRoute } from '@tanstack/react-router'

import type { RouteAuth } from '../lib/appRouteAuth'

// Bounded: the most recent 100 reads (v3 AC 5). Older reads age out of the VIEW
// only. The item-states doc keeps its `readAt`.
const RECENT_READS = 100

/**
 * The reader's newest reads: by `readAt`, and by item id when a batch was marked
 * read at one moment, both descending. That is the `{ user, readAt, item }` index
 * read backwards, so Mongo stops after 100 keys however long the history is.
 *
 * It asks the model, because Payload's `exists` adds an `$exists` that makes Mongo
 * fetch every document, and its `find` also counts the history. No access control
 * runs there. `ItemStates` is readable by its owner only, so filtering by the
 * signed-in user is the same rule. The items are still read through Payload.
 */
async function newestReads({ payload, user, req }: RouteAuth) {
  const model = (payload.db as Partial<typeof payload.db>).collections?.['item-states']
  const states = model
    ? await model
        // The model's OWN ObjectId class. Mongoose refuses the one `mongodb` exports.
        .find({ user: new model.base.Types.ObjectId(user.id), readAt: { $ne: null } }, { item: 1, readAt: 1, _id: 0 })
        .sort({ readAt: -1, item: -1 })
        .limit(RECENT_READS)
        .lean<{ item?: unknown; readAt: Date }[]>()
    : (
        await payload.find({
          collection: 'item-states',
          where: { and: [{ user: { equals: user.id } }, { readAt: { exists: true } }] },
          depth: 0,
          select: { item: true, readAt: true },
          pagination: false,
          limit: RECENT_READS,
          // The array form: the adapter does not split a comma-string.
          sort: ['-readAt', '-item'],
          overrideAccess: false,
          req,
        })
      ).docs
  // A state with no item would make the read of the items throw.
  return states.flatMap(({ item, readAt }) => (item ? [{ itemId: String(item), readAt }] : []))
}

// GET /app-reader/recently-read — items the user has read, newest-first.
// Read = done (reader v2): this replaces the old dismissed/history surface.
// "Read" is `readAt exists`; there is no separate dismissed state anymore.
export const Route = createFileRoute('/app-reader/recently-read')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, req } = auth

        const states = await newestReads(auth)
        const found = await payload.find({
          collection: 'items',
          where: { id: { in: states.map((state) => state.itemId) } },
          // depth 1 so `feed` populates to the feed doc for its title (the
          // source), which the Recently Read row shows and the sheet needs.
          depth: 1,
          // Only what the rows below read, so no item's `extractedHtml` (up to a
          // megabyte each) leaves the database.
          select: { title: true, summary: true, url: true, publishedAt: true, feed: true },
          populate: { feeds: { title: true, url: true } },
          pagination: false,
          limit: RECENT_READS,
          overrideAccess: false,
          req,
        })
        const itemById = new Map(found.docs.map((item) => [String(item.id), item]))

        // An item that was deleted, or whose feed the reader has left, is not in
        // `found`, and its read is dropped.
        const items = states.flatMap(({ itemId, readAt }) => {
          const item = itemById.get(itemId)
          if (!item) return []
          const feed = typeof item.feed === 'object' && item.feed ? item.feed : null
          return {
            id: itemId,
            title: item.title,
            summary: item.summary ?? null,
            url: item.url,
            publishedAt: item.publishedAt ?? null,
            readAt,
            feedId: feed ? String(feed.id) : '',
            feedTitle: feed?.title || feed?.url || 'Unknown feed',
          }
        })

        return Response.json({ ok: true, items })
      },
    },
  },
})
