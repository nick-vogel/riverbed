import { createFileRoute } from '@tanstack/react-router'

import type { ResolvedScope } from '@/lib/readScope'
import { UNGROUPED_FOLDER } from '@/lib/ungroupedFolder'

// POST /app-feeds/kick-refresh { feed?, folder? } — the Refresh tap (AC 13, 14, 16).
//
// Enqueues a `scopeRefresh` job, triggers it in-process, and returns without
// waiting for any network work. The outcome comes back later on the probe
// (`/app-reader/probe`), never on this response — the whole point is that this
// returns in milliseconds while the fetching happens behind it.
export const Route = createFileRoute('/app-feeds/kick-refresh')({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        const scope: ResolvedScope = { feed: null, folder: null }
        try {
          const body = await request.json()
          scope.feed = typeof body?.feed === 'string' ? body.feed : null
          scope.folder = typeof body?.folder === 'string' ? body.folder : null
        } catch {
          /* no body: an unscoped (all-feeds) kick */
        }

        // Authorize against the caller's OWN subscriptions, mirroring the 403 at
        // app-feeds.$id.refresh.ts. Without this a kick could name another
        // user's feed and have the job fetch it on their behalf.
        if (scope.feed) {
          const subs = await payload.find({
            collection: 'subscriptions',
            where: { and: [{ user: { equals: user.id } }, { feed: { equals: scope.feed } }] },
            limit: 1,
            overrideAccess: false,
            req,
          })
          if (subs.docs.length === 0) return Response.json({ ok: false, error: 'not subscribed' }, { status: 403 })
        }
        if (scope.folder && scope.folder !== UNGROUPED_FOLDER) {
          const folders = await payload.find({
            collection: 'folders',
            where: { and: [{ user: { equals: user.id } }, { id: { equals: scope.folder } }] },
            limit: 1,
            overrideAccess: false,
            req,
          })
          if (folders.docs.length === 0) return Response.json({ ok: false, error: 'not your folder' }, { status: 403 })
        }

        // ONE OUTSTANDING KICK PER USER — reuse an in-flight one rather than
        // stacking a second.
        //
        // Two kicks racing is not hypothetical: the Refresh button re-enables
        // as soon as the sub-second READ finishes, well before the kick's job
        // completes, so an ordinary double-tap starts two. They then fight over
        // the single per-user `refresh-outcomes` row — the one that finishes
        // first writes its terminal, the slower sibling clobbers it back — and
        // a client waiting on the loser's id never sees a matching outcome, so a
        // failure it should have rendered is silently lost (since Phase E only
        // failure renders, the symptom is silence rather than a stuck label).
        //
        // Returning the in-flight job's id makes the second tap wait on the
        // fetch that is already running, which is also what the user actually
        // wants: the work is underway.
        const { readPendingKick, writeRefreshOutcome } = await import('../lib/scopeRefresh')
        const inFlight = await readPendingKick(payload, String(user.id), scope)
        if (inFlight) {
          return Response.json({ ok: true, jobId: inFlight, reused: true })
        }

        const { triggerJobNow } = await import('../lib/jobTasks')
        // The row is created `pending` at enqueue so the probe can report the
        // kick as outstanding before the job has run at all.
        const jobId = await triggerJobNow(payload, 'scopeRefresh', { userId: String(user.id), ...scope }, (id) =>
          writeRefreshOutcome(payload, String(user.id), 'pending', id),
        )

        return Response.json({ ok: true, jobId })
      },
    },
  },
})
