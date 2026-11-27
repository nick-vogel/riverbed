import type { CollectionBeforeValidateHook } from 'payload'

import { isAdminUser } from '../access/roles'

// Shared tenancy guard for owner-scoped collections (subscriptions, saves,
// capture-templates). Non-admins can never choose the tenant a doc belongs to:
// on create the owner is forced to the requester; on update any attempt to
// change `user` is stripped, so a doc can never be re-homed into another
// tenant's space (e.g. planting a capture template on a victim account).
//
// **An admin may CHOOSE a different owner; an admin may not skip defaulting.**
// The whole hook used to short-circuit on `isAdminUser`, so for an admin `user`
// was never filled in on create — and since the first registered user is the
// admin, that broke creation for the app's own owner on every collection with a
// required `user`. Reproduced 2026-08-03: `POST /api/folders { name }` answered
// 400 "User: This field is required." as the admin and 201 as a reader, which
// is the folder-creation bug reported on 2026-07-28. `findOrCreateFolder`
// collapses every failure into "Could not create that folder.", which is why it
// read as a missing feature rather than an access fault.
export const forceOwnUser: CollectionBeforeValidateHook = ({ data, operation, originalDoc, req }) => {
  if (!data) return data
  const admin = isAdminUser(req)
  if (operation === 'create') {
    // An explicit owner is honoured for an admin and overwritten for everyone
    // else, so a planted `user` on create still lands on the requester.
    if (admin && data.user) return data
    return req.user ? { ...data, user: req.user.id } : data
  }
  // Re-homing is closed to EVERYONE, admins included. The escape hatch is
  // "choose the owner at create", not "move a row afterwards": nothing in the
  // app re-homes a row (the OPML import names its owner on create, which the
  // branch above covers), so an admin-only update path would be surface with no
  // caller and no test — which is exactly the shape that produced this hook's
  // original hole.
  if (operation === 'update' && 'user' in data) {
    const { user: _ignored, ...rest } = data
    return { ...rest, user: originalDoc?.user }
  }
  return data
}
