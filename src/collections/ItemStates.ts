import type { CollectionConfig } from 'payload'

import { ownerScopedAccess } from '../access/roles'
import { ownerField } from '../fields/ownerField'
import { forceOwnUser } from '../hooks/tenantOwnership'

// Per-(user, item) read state. Lazily created on first interaction: no doc
// for an item means unread — the default — so river-mode scrolling through
// untouched items never pre-creates rows for items the user never reaches.
// `readAt` is the single read state: read = done (reader v2 folded the old
// triage dismiss and the keep-unread pin into it). Mark read / save both
// stamp `readAt`; mark unread / undo clear it.
export const ItemStates: CollectionConfig = {
  slug: 'item-states',
  access: ownerScopedAccess,
  admin: {
    defaultColumns: ['user', 'item', 'readAt'],
    group: 'Riverbed',
  },
  fields: [
    ownerField(),
    {
      name: 'item',
      type: 'relationship',
      relationTo: 'items',
      required: true,
      index: true,
    },
    {
      name: 'readAt',
      type: 'date',
      index: true,
      admin: { description: 'Set on auto-mark (scroll-past), explicit "Mark read", or save. Cleared by "Mark unread"/undo.' },
    },
  ],
  hooks: {
    beforeValidate: [forceOwnUser],
  },
  indexes: [
    { fields: ['user', 'item'], unique: true },
    // Both reads of "what has this user read": the unread summary's exclusion
    // list and Recently Read. Each asks for one user's rows with `readAt` set.
    { fields: ['user', 'readAt', 'item'] },
  ],
  timestamps: true,
}
