import { createFileRoute } from '@tanstack/react-router'

// POST /app-feeds/import-opml { opml } — validates top-level shape BEFORE any
// doc or job exists (non-OPML is rejected here, distinct from per-row skips),
// then stores the doc and enqueues the background import job.
export const Route = createFileRoute('/app-feeds/import-opml')({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        let opml: string | undefined
        let rawPostLimit: unknown
        try {
          const body = await request.json()
          opml = body?.opml
          rawPostLimit = body?.postLimit
        } catch {
          /* fallthrough */
        }
        if (!opml || typeof opml !== 'string') {
          return Response.json({ ok: false, error: 'opml required' }, { status: 400 })
        }

        // Stored on the doc rather than held in this request: the import runs as
        // a background job that outlives the upload.
        const { coercePostLimit } = await import('../lib/feedSeedLimit')
        const postLimit = coercePostLimit(rawPostLimit)

        const { parseOpml } = await import('../lib/opml')
        if (parseOpml(opml) === null) {
          return Response.json({ ok: false, error: 'not an OPML file' }, { status: 422 })
        }

        const doc = await payload.create({
          collection: 'opml-imports',
          data: { user: user.id, opml, status: 'queued', postLimit },
          overrideAccess: true,
          req,
        })
        const { triggerJobNow } = await import('../lib/jobTasks')
        await triggerJobNow(payload, 'importOpml', { importId: String(doc.id) })
        return Response.json({ ok: true, importId: String(doc.id) })
      },
    },
  },
})
