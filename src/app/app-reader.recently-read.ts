import { createFileRoute } from '@tanstack/react-router'

import type { Feed, Item } from '../payload-types'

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
        const { payload, user, req } = auth

        const read = await payload.find({
          collection: 'item-states',
          where: { and: [{ user: { equals: user.id } }, { readAt: { exists: true } }] },
          // depth 2 so item.feed populates to the feed doc for its title (the
          // source), which the Recently Read row shows and the sheet needs.
          depth: 2,
          // Only what the rows below read, so no item's `extractedHtml` (up to a
          // megabyte each) leaves the database.
          select: { item: true, readAt: true },
          populate: {
            items: { title: true, summary: true, url: true, publishedAt: true, feed: true },
            feeds: { title: true, url: true },
          },
          // Bounded: the most recent 100 reads (v3 AC 5). Read history grows
          // without limit and depth-2 population is heavy, so this view is never
          // an unbounded load; older reads age out of the VIEW only (the
          // item-states doc keeps its readAt). Array-form sort with `-id` as a
          // stable tiebreak so a bulk mark-read that stamps many items the same
          // readAt still orders deterministically at the 100th position (the
          // mongoose adapter does NOT split a comma-string sort, so the array
          // form is required — a comma-string would corrupt the primary sort).
          limit: 100,
          sort: ['-readAt', '-id'],
          overrideAccess: false,
          req,
        })

        const items = read.docs
          .filter((state) => typeof state.item === 'object' && state.item)
          .map((state) => {
            const item = state.item as Item
            const feed = typeof item.feed === 'object' && item.feed ? (item.feed as Feed) : null
            return {
              id: String(item.id),
              title: item.title,
              summary: item.summary ?? null,
              url: item.url,
              publishedAt: item.publishedAt ?? null,
              readAt: state.readAt,
              feedId: feed ? String(feed.id) : '',
              feedTitle: feed?.title || feed?.url || 'Unknown feed',
            }
          })

        return Response.json({ ok: true, items })
      },
    },
  },
})
