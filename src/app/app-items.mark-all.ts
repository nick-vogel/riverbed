import { createFileRoute } from '@tanstack/react-router'

import type { ReadScope } from '@/lib/readScope'
import { UNGROUPED_FOLDER } from '@/lib/ungroupedFolder'

// POST /app-items/mark-all — bulk mark-as-read (AC 17), scoped to the current
// reader view. Body:
//   { feed?, folder?, action: 'read' }  → mark every UNREAD item in that scope
//       read, returning the ids it touched (so the client can undo the exact
//       batch). Scope: a feed id, a folder id (or '__ungrouped__'), or neither
//       = All. Idempotent: already-read items aren't in the unread set, so a
//       re-run is a no-op.
//   { action: 'undo', itemIds: [...] }  → clear readAt on exactly those ids,
//       the whole-batch mirror of Phase 1's single-item undo.
// Owner-scoped throughout (req + overrideAccess:false), reusing the single
// item-states write path (applyItemStateAction) so bulk-marked items land in
// Recently Read the same way a single Mark read does (AC 7).
export const Route = createFileRoute('/app-items/mark-all')({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        let body: ReadScope & { action?: string; itemIds?: string[] } = {}
        try {
          body = await request.json()
        } catch {
          /* fallthrough to defaults */
        }

        const { applyItemStateAction } = await import('./app-items.mark')

        // Bounded fan-out so a large scope (a folder with 1000+ unread) doesn't
        // open 1000 simultaneous writes; sequential chunks keep it owner-scoped
        // and predictable.
        const runInChunks = async (ids: string[], action: 'read' | 'unread') => {
          const CHUNK = 25
          const done: string[] = []
          for (let i = 0; i < ids.length; i += CHUNK) {
            const slice = ids.slice(i, i + CHUNK)
            const results = await Promise.all(slice.map((id) => applyItemStateAction(payload, req, user, id, action)))
            slice.forEach((id, idx) => {
              if (results[idx].ok) done.push(id)
            })
          }
          return done
        }

        // Undo: clear readAt on exactly the batch the client was told about.
        if (body.action === 'undo') {
          const itemIds = Array.isArray(body.itemIds) ? body.itemIds.map(String) : []
          if (itemIds.length === 0) return Response.json({ ok: true, restored: 0 })
          const restored = await runInChunks(itemIds, 'unread')
          return Response.json({ ok: true, restored: restored.length })
        }

        // Resolve the caller's subscribed feeds and their folders, so a scope
        // param (feed / folder / All) maps to a concrete feed-id set — the same
        // grouping app-reader/unread uses.
        const subs = await payload.find({
          collection: 'subscriptions',
          where: { user: { equals: user.id } },
          depth: 1,
          pagination: false,
          overrideAccess: false,
          req,
        })
        const feedFolder = new Map<string, string | null>()
        for (const sub of subs.docs) {
          const feed = typeof sub.feed === 'object' && sub.feed ? sub.feed : null
          if (!feed) continue
          const folder = sub.folder && typeof sub.folder === 'object' ? sub.folder : null
          feedFolder.set(String(feed.id), folder ? String(folder.id) : null)
        }
        const allFeedIds = [...feedFolder.keys()]
        if (allFeedIds.length === 0) return Response.json({ ok: true, markedIds: [] })

        let scopeFeedIds = allFeedIds
        if (body.feed && feedFolder.has(body.feed)) {
          scopeFeedIds = [body.feed]
        } else if (body.folder) {
          scopeFeedIds = allFeedIds.filter((id) =>
            body.folder === UNGROUPED_FOLDER ? feedFolder.get(id) === null : feedFolder.get(id) === body.folder,
          )
        }
        if (scopeFeedIds.length === 0) return Response.json({ ok: true, markedIds: [] })

        // Every UNREAD item in scope = items in these feeds minus the ones the
        // user has already acted on (readAt set). Same anti-join as the unread
        // list, but returning ids only.
        const actedStates = await payload.find({
          collection: 'item-states',
          where: { and: [{ user: { equals: user.id } }, { readAt: { exists: true } }] },
          depth: 0,
          pagination: false,
          select: { item: true },
          overrideAccess: false,
          req,
        })
        const actedItemIds = actedStates.docs.map((d) => String(typeof d.item === 'object' && d.item ? d.item.id : d.item))

        // Scoped by the SAME per-subscription history floor the reader list and
        // the sidebar counts use. Without it "Mark all read" marks items the
        // user was never shown: a feed capped at 10 reports "Marked 10 items"
        // from the floored client-side count while the server marks the
        // publisher's whole backlog. That fills Recently Read with hundreds of
        // articles they explicitly declined and never saw, and leaves an
        // item-states row per item that every later unread query must exclude.
        const { feedScopeWithFloors, floorsFromSubscriptions } = await import('../lib/unreadSummary')
        const floorByFeed = floorsFromSubscriptions(subs.docs)

        const unread = await payload.find({
          collection: 'items',
          where: {
            and: [
              feedScopeWithFloors(scopeFeedIds, floorByFeed),
              ...(actedItemIds.length > 0 ? [{ id: { not_in: actedItemIds } }] : []),
            ],
          },
          depth: 0,
          pagination: false,
          limit: 5000,
          select: {},
          overrideAccess: false,
          req,
        })
        const targetIds = unread.docs.map((d) => String(d.id))
        const markedIds = await runInChunks(targetIds, 'read')

        return Response.json({ ok: true, markedIds })
      },
    },
  },
})
