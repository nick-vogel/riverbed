import { createFileRoute } from '@tanstack/react-router'

// GET /app-reader/probe?cursor=<iso>[&windowFloor=<iso>][&feed=<id>|&folder=<id|__ungrouped__>]
//
// "Is there anything new?" and nothing else — the endpoint the reader polls
// every two minutes (and every three seconds for a bounded window after a
// Refresh). It answers with a boolean, the cursor to send next time, and the
// outstanding kick outcome if there is one.
//
// It is a SEPARATE endpoint from `/app-reader/unread` rather than a cheap mode
// of it, because the two have opposite cost profiles: the summary builds an
// unbounded read-state exclusion and a per-feed count fan-out, which is fine
// once per tap and wrong every two minutes in every open tab. See
// `@/lib/newItemsProbe` for what this deliberately does not do.
export const Route = createFileRoute('/app-reader/probe')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        const url = new URL(request.url)
        const cursor = url.searchParams.get('cursor')
        // No default. A missing cursor cannot be treated as "now" (every arrival
        // before this request would be invisible forever) nor as the epoch
        // (every item would read as new). The client is never without one: the
        // SSR bootstrap issues the first, and every response issues the next.
        if (!cursor || Number.isNaN(Date.parse(cursor))) {
          return Response.json({ ok: false, error: 'cursor required' }, { status: 400 })
        }

        // The window floor the issuing read reported (see `listWindowFloor`).
        // ABSENT is legitimate and means "the read's window held everything" —
        // it is also what a client loaded before this field existed sends, so it
        // must not 400. PRESENT-but-unparseable is a different thing: silently
        // treating it as absent would widen the probe's question back to the
        // unbounded one and reintroduce the dot that clears without showing
        // anything, so it fails loudly instead.
        const rawFloor = url.searchParams.get('windowFloor')
        if (rawFloor !== null && Number.isNaN(Date.parse(rawFloor))) {
          return Response.json({ ok: false, error: 'windowFloor invalid' }, { status: 400 })
        }

        const { probeNewItems } = await import('@/lib/newItemsProbe')
        const result = await probeNewItems({
          payload,
          req,
          user,
          cursor,
          windowFloor: rawFloor,
          scope: { feed: url.searchParams.get('feed'), folder: url.searchParams.get('folder') },
        })
        return Response.json(result)
      },
    },
  },
})
