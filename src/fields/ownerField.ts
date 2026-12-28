import type { RelationshipField } from 'payload'

import { isAdminUser } from '../access/roles'

// The `user` relationship every tenant-scoped collection carries. It is the
// field `ownerScopedAccess` reads and `forceOwnUser` writes, so the three
// belong together: a collection that takes one takes all three.
//
// `access.update` is admin-only rather than `ownerOnly`, because re-homing a
// row to another user is not an edit an owner is allowed to make. `forceOwnUser`
// already pins the value on create; this stops a later PATCH from moving it.
//
// The options are deliberately narrow rather than a `Partial<RelationshipField>`
// spread: `unique` is the only thing any collection varies, and a wide override
// object would let a caller quietly loosen `access.update` or drop `required`
// without that showing up as a change to this field.
export const ownerField = ({ unique = false }: { unique?: boolean } = {}): RelationshipField => ({
  name: 'user',
  type: 'relationship',
  relationTo: 'users',
  required: true,
  access: {
    update: ({ req }) => isAdminUser(req),
  },
  unique,
  index: true,
})
