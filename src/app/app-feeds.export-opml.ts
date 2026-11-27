import { createFileRoute } from '@tanstack/react-router'

// GET /app-feeds/export-opml (AC 5, 6, 9) — session-authenticated, owner-scoped
// export of every subscription as an OPML 2.0 document.
//
// Session cookie rather than an API token, matching the rest of /app-feeds:
// this is only ever reached from the account page in a logged-in browser.
//
// Returns a RAW `Response`, not `Response.json`, because the body is XML. The
// pattern follows `blog.rss[.]xml.ts`, which does the same for the public feed.
export const Route = createFileRoute('/app-feeds/export-opml')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        // JSON here even though the success path is XML: the account-page
        // control branches on `res.status`, and a JSON error body is what every
        // other /app-feeds route returns for this case. authenticateAppRoute
        // returns exactly that body, which is why this route can share it.
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        const { buildExportQuery, buildOpml, exportFilename, toExportRows } = await import('../lib/opmlExport')
        const { decodeEntities } = await import('../lib/textDecode')

        // `req` is threaded so access control runs as this user, and the query
        // shape (owner `where`, `depth`, `pagination: false`) lives in
        // buildExportQuery where it is unit-tested — see its docblock for why
        // each of the three is load-bearing.
        const subs = await payload.find({ ...buildExportQuery(user.id), req })

        const now = new Date()
        const xml = buildOpml(toExportRows(subs.docs, decodeEntities), now)

        return new Response(xml, {
          headers: {
            'Content-Type': 'text/x-opml; charset=utf-8',
            'Content-Disposition': `attachment; filename="${exportFilename(now)}"`,
            // An export is a point-in-time snapshot; a cached copy served after
            // the user adds a feed would be a silently wrong backup.
            'Cache-Control': 'no-store',
          },
        })
      },
    },
  },
})
