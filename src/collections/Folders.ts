import type { CollectionConfig } from 'payload'

import { ownerScopedAccess } from '../access/roles'
import { ownerField } from '../fields/ownerField'
import { nullifySubscriptionsOnFolderDelete } from '../hooks/folderCascade'
import { forceOwnUser } from '../hooks/tenantOwnership'

// User-owned folder for organizing feed subscriptions. Deleting a folder
// never deletes its feeds — Subscriptions.folder is nullable and a delete
// nulls it, returning the feed to ungrouped.
export const Folders: CollectionConfig = {
  slug: 'folders',
  access: ownerScopedAccess,
  admin: {
    defaultColumns: ['user', 'name'],
    group: 'Riverbed',
  },
  fields: [
    ownerField(),
    { name: 'name', type: 'text', required: true },
  ],
  hooks: {
    beforeValidate: [forceOwnUser],
    beforeDelete: [nullifySubscriptionsOnFolderDelete],
  },
  indexes: [{ fields: ['user', 'name'], unique: true }],
  timestamps: true,
}
