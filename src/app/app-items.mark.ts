import type { Payload, PayloadRequest, User } from 'payload'
import { createFileRoute } from '@tanstack/react-router'

import { createOrRecoverFromRace } from '../lib/createOrRecoverFromRace'

// The single shared write path for every item-states terminal action. Read =
// done: 'read' and 'save' stamp `readAt`; 'unread' and 'undo' clear it. There
// is no separate dismissed or pinned state (reader v2 folded both into read).
type ItemStateAction = 'read' | 'undo' | 'unread' | 'save'

type StatePatch = { readAt?: string | null }
// A FUNCTION per action, taking the current timestamp — NOT a literal object.
// A baked `readAt: new Date().toISOString()` would evaluate once at module load
// and stamp every mark-read for the whole process lifetime with the boot time,
// breaking Recently Read's newest-first ordering and writing wrong data. The
// timestamp is computed per call in applyItemStateAction below.
const PATCH_BY_ACTION: Record<ItemStateAction, (now: string) => StatePatch> = {
  read: (now) => ({ readAt: now }),
  undo: () => ({ readAt: null }),
  unread: () => ({ readAt: null }),
  // Identical shape to 'read' — a save leaves the item read the same way an
  // explicit "Mark read" does. NOT reachable via this route's HTTP action
  // whitelist below; only src/app/app-save.ts calls this function directly
  // with 'save' (routing 'save' through the mark endpoint would set readAt
  // without ever creating a Saves doc, silently faking a save).
  save: (now) => ({ readAt: now }),
}

type ItemStateResult =
  | { ok: true; doc: { readAt?: string | null } }
  | { ok: false; status: number; error: string }

// Owner-scoped throughout (item-states is Boolean(req.user) create /
// ownerOnly read-update) — no system-context override needed, unlike the
// admin-only feeds/items writes elsewhere. Reading the item first with the
// caller's own access confirms they can actually see it (i.e. are subscribed
// to its feed) before any state is written.
export const applyItemStateAction = async (
  payload: Payload,
  req: PayloadRequest,
  user: User,
  itemId: string,
  action: ItemStateAction,
): Promise<ItemStateResult> => {
  const build = PATCH_BY_ACTION[action]
  if (!build) return { ok: false, status: 400, error: 'invalid action' }
  const patch = build(new Date().toISOString())

  // `select: {}` loads the id alone, because an item can hold a whole article. The
  // access rule is part of the query, so it does not need the fields it filters on.
  const item = await payload
    .findByID({ collection: 'items', id: itemId, depth: 0, select: {}, overrideAccess: false, req })
    .catch(() => null)
  if (!item) return { ok: false, status: 404, error: 'not found' }

  const existing = await payload.find({
    collection: 'item-states',
    where: { and: [{ user: { equals: user.id } }, { item: { equals: itemId } }] },
    limit: 1,
    depth: 0,
    pagination: false,
    select: {},
    overrideAccess: false,
    req,
  })

  let doc
  if (existing.docs[0]) {
    doc = await payload.update({ collection: 'item-states', id: existing.docs[0].id, data: patch, depth: 0, overrideAccess: false, req })
  } else {
    // A fresh doc has no prior fields to preserve, so defaulting whatever this
    // action's patch doesn't specify is safe here — unlike the update()
    // branches above, which must stay partial.
    const attempt = await createOrRecoverFromRace(payload, {
      collection: 'item-states',
      where: { and: [{ user: { equals: user.id } }, { item: { equals: itemId } }] },
      create: { user: user.id, item: itemId, readAt: patch.readAt ?? null },
      depth: 0,
      overrideAccess: false,
      req,
    })
    if (!attempt.doc) return { ok: false, status: 500, error: 'state write failed' }
    // The row the race produced carries the WINNER's `readAt`, so this action's
    // patch still has to be written onto it.
    doc = attempt.recovered
      ? await payload.update({ collection: 'item-states', id: attempt.doc.id, data: patch, depth: 0, overrideAccess: false, req })
      : attempt.doc
  }

  return { ok: true, doc: { readAt: doc.readAt } }
}

// POST /app-items/mark { itemId, action } — the HTTP surface for the three
// reader-triggered actions. 'save' is deliberately NOT in this whitelist;
// it's reachable only via POST /app-save, which calls applyItemStateAction
// directly as a function call, never over HTTP through this route.
const ROUTE_ACTIONS = new Set<ItemStateAction>(['read', 'undo', 'unread'])

export const Route = createFileRoute('/app-items/mark')({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        let body: { itemId?: string; action?: string } = {}
        try {
          body = await request.json()
        } catch {
          /* fallthrough */
        }
        const { itemId, action } = body
        if (!itemId || !action || !ROUTE_ACTIONS.has(action as ItemStateAction)) {
          return Response.json({ ok: false, error: 'itemId and a valid action are required' }, { status: 400 })
        }

        const result = await applyItemStateAction(payload, req, user, itemId, action as ItemStateAction)
        if (!result.ok) return Response.json({ ok: false, error: result.error }, { status: result.status })
        return Response.json({ ok: true, state: result.doc })
      },
    },
  },
})
