import { createFileRoute } from '@tanstack/react-router'

// GET /app-reader/unread — folder/feed grouping with server-computed unread
// counts, plus the flat unread item list (River default view). Optional scope:
// `?feed=<id>` or `?folder=<folderId | __ungrouped__>` returns THAT scope's
// unread items in full instead of the global newest-500 river. `?counts=only`
// returns the grouping and the counts with no items and no cursor. The actual
// computation lives in `@/lib/unreadSummary` (`computeUnreadSummary`) so the
// reader route's SSR loader can reuse it directly (no HTTP round-trip) and
// bake the first paint's data in, killing the client-fetch flash (AC 24).
export const Route = createFileRoute('/app-reader/unread')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth
        const url = new URL(request.url)
        const { computeUnreadSummary } = await import('@/lib/unreadSummary')
        if (url.searchParams.get('counts') === 'only') {
          return Response.json(await computeUnreadSummary({ payload, req, user, countsOnly: true }))
        }
        const summary = await computeUnreadSummary({
          payload,
          req,
          user,
          scope: { feed: url.searchParams.get('feed'), folder: url.searchParams.get('folder') },
        })
        return Response.json(summary)
      },
    },
  },
})
