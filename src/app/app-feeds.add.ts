import { createFileRoute } from '@tanstack/react-router'

import { FEED_URL_MAX, FEED_URL_TOO_LONG } from '../lib/feedUrlLimit'

// POST /app-feeds/add { url } — authenticated (any Payload auth strategy:
// Better Auth session cookie or local JWT).
//
// The request does NO network work. It records the intent as a `feed-adds` doc,
// enqueues an `addFeed` job, triggers it in-process and returns the add's id.
// The outcome (subscribed, reused, or the server's failure reason) lands on the
// doc later and the client polls for it; it never comes back on this response.
export const Route = createFileRoute('/app-feeds/add')({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        let url: string | undefined
        let rawPostLimit: unknown
        try {
          const body = await request.json()
          url = body?.url
          rawPostLimit = body?.postLimit
        } catch {
          /* fallthrough */
        }
        if (!url || typeof url !== 'string') {
          return Response.json({ ok: false, error: 'url required' }, { status: 400 })
        }
        if (url.length > FEED_URL_MAX) {
          return Response.json({ ok: false, error: FEED_URL_TOO_LONG }, { status: 400 })
        }

        // An absent or unrecognized limit falls back to the default rather than
        // 400ing: the cap is a preference, not part of the request's contract.
        const { coercePostLimit } = await import('../lib/feedSeedLimit')
        const postLimit = coercePostLimit(rawPostLimit)

        // `req` is threaded on the create: it keeps the write inside this
        // request's transaction, and it gives the collection's `forceOwnUser`
        // hook a `req.user` to act on. `postLimit` is stored because the job
        // outlives this request, exactly as the OPML import stores its own.
        const doc = await payload.create({
          collection: 'feed-adds',
          data: { user: user.id, url, status: 'queued', postLimit },
          overrideAccess: true,
          req,
        })

        const { triggerJobNow } = await import('../lib/jobTasks')
        await triggerJobNow(payload, 'addFeed', { addId: String(doc.id) })

        return Response.json({ ok: true, addId: String(doc.id) })
      },
    },
  },
})
