import type { CollectionBeforeValidateHook } from 'payload'
import { APIError } from 'payload'

import { isAdminUser } from '../access/roles'

// The write constraint that makes the outbox's access exception sound.
//
// `GET /app-outbox` reads a save's item with `overrideAccess: true`, on the
// theory that owning the save authorizes reading what it points at. That
// theory holds ONLY if writing `saves.item` is itself constrained — otherwise
// anyone could create a save pointing at an item from a feed they have never
// subscribed to and read its full extracted content straight out of the
// outbox. Before this hook nothing constrained it: `saves.access.create` is
// merely `Boolean(req.user)`, `update` is `ownerOnly` (which authorizes the
// ROW, not the value written into it), the `item` field carries no field-level
// access block, and `forceOwnUser` constrains only `user`.
//
// Four things about the shape here, each of which is a way to get it wrong:
//
//  - It covers CREATE AND UPDATE. `forceOwnUser`, the hook this is modelled
//    on, branches on `operation === 'create'`; copying that shape would close
//    nothing, because `PATCH /api/saves/:id { item }` re-points an existing row
//    and the unique (user, item) index does not prevent it.
//  - It TOLERATES `item` being absent. The common case by far: the ack route,
//    the error route and the save route's own re-save patch all update without
//    it. Rejecting those would break ack.
//  - It is a COLLECTION hook, not a route guard, so Payload's bulk
//    `PATCH /api/saves?where=`, duplicate, the admin UI, and any future local
//    API caller are all covered by construction.
//  - It is NOT a field-level `validate`. In Payload a field's `validate`
//    REPLACES the built-in validator rather than adding to it, which would
//    silently discard the relationship's own ID-format check.
//
// Admins are exempt (trust root). The constraint is forward-only: pre-existing
// rows are not audited, because with no subscription history a legitimately
// saved-then-unsubscribed row is indistinguishable from a planted one.
export const constrainSaveItem: CollectionBeforeValidateHook = async ({
  data,
  originalDoc,
  req,
}) => {
  if (!data || isAdminUser(req)) return data
  if (!('item' in data)) return data

  const idOf = (value: unknown): string | null => {
    if (value === null || value === undefined) return null
    if (typeof value === 'object') {
      const nested = (value as { id?: unknown }).id
      return nested === undefined || nested === null ? null : String(nested)
    }
    return String(value)
  }

  const nextId = idOf(data.item)
  // Nothing to authorize: `item` is required, so Payload's own validation
  // rejects a create that clears it, and this hook has no opinion on that.
  if (nextId === null) return data

  // Unchanged on update — a re-save patch that happens to include the same
  // item. Not a re-pointing, so nothing to check, and skipping the read keeps
  // the ordinary save path off an extra query.
  if (originalDoc && idOf(originalDoc.item) === nextId) return data

  // `overrideAccess: false` is the whole point: this asks whether the
  // REQUESTER can read the item, using the same `canReadItem` the rest of the
  // app uses, rather than whether the server can.
  const readable = await req.payload
    .findByID({ collection: 'items', id: nextId, depth: 0, overrideAccess: false, req })
    .catch(() => null)

  if (!readable) {
    throw new APIError('You cannot save an item you do not have access to.', 403)
  }

  return data
}
