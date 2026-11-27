import type { CollectionConfig } from 'payload'

import { ownerScopedAccess } from '../access/roles'
import { ownerField } from '../fields/ownerField'
import { DEFAULT_POST_LIMIT } from '../lib/feedSeedLimit'
import { forceOwnUser } from '../hooks/tenantOwnership'

// One doc per OPML upload: holds the raw OPML, the job status, and the
// per-row report the UI polls (imports run as background jobs, never inside
// the upload request).
export const OpmlImports: CollectionConfig = {
  slug: 'opml-imports',
  // Without this the slug-derived label reads "Opml Imports".
  labels: { singular: 'OPML Import', plural: 'OPML Imports' },
  access: ownerScopedAccess,
  admin: {
    defaultColumns: ['user', 'status', 'created', 'reused', 'skipped'],
    group: 'Riverbed',
  },
  fields: [
    ownerField(),
    { name: 'opml', type: 'textarea', required: true },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'queued',
      options: [
        { label: 'Queued', value: 'queued' },
        { label: 'Running', value: 'running' },
        { label: 'Done', value: 'done' },
      ],
    },
    {
      name: 'postLimit',
      type: 'number',
      // The import runs as a background job, so the uploader's choice has to
      // survive the request that made it. `defaultValue` covers rows created
      // before this field existed only at creation time, so the job reads it
      // through coercePostLimit rather than trusting the stored number.
      defaultValue: DEFAULT_POST_LIMIT,
      admin: { description: 'How many posts each feed in this import seeds. Ongoing polling is not limited.' },
    },
    { name: 'report', type: 'json' },
    { name: 'created', type: 'number' },
    { name: 'reused', type: 'number' },
    { name: 'skipped', type: 'number' },
  ],
  hooks: {
    beforeValidate: [forceOwnUser],
  },
  timestamps: true,
}
