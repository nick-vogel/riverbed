import type { CollectionConfig } from 'payload'

import { ownerScopedAccess } from '../access/roles'
import { ownerField } from '../fields/ownerField'
import { forceOwnUser } from '../hooks/tenantOwnership'
import { DEFAULT_BODY_TEMPLATE, DEFAULT_FILENAME_PATTERN } from '../lib/captureDefaults'

export const CaptureTemplates: CollectionConfig = {
  slug: 'capture-templates',
  access: ownerScopedAccess,
  admin: {
    defaultColumns: ['user', 'updatedAt'],
    group: 'Riverbed',
  },
  fields: [
    // One template per user, so the owner relationship carries the uniqueness.
    ownerField({ unique: true }),
    {
      name: 'body',
      type: 'textarea',
      required: true,
      defaultValue: DEFAULT_BODY_TEMPLATE,
      admin: { description: 'Markdown body template; tokens documented in docs/outbox-api.md.' },
    },
    {
      name: 'filenamePattern',
      type: 'text',
      required: true,
      defaultValue: DEFAULT_FILENAME_PATTERN,
      admin: { description: 'Suggested-filename pattern using the same tokens.' },
    },
    {
      name: 'contentTokenNudge',
      type: 'checkbox',
      // THREE-STATE ON PURPOSE, and deliberately WITHOUT `defaultValue: false`.
      //
      //   undefined — never nudged
      //   true      — the migration flagged this row; Settings shows the nudge
      //   false     — the user dismissed it
      //
      // A `defaultValue: false` would collapse "never nudged" and "dismissed"
      // into the same value, and the migration is required to be idempotent
      // (phase 3 runs it against production, and a partial failure means
      // someone re-runs it). With them collapsed, every re-run would re-raise
      // a nudge the user had already dismissed. So the migration sets this
      // only where it is currently UNSET, which is a distinction that only
      // exists if the field has no default.
      admin: {
        description:
          'Set by scripts/migrate-capture-templates.mjs on a customized template that predates the {{content}} token. Cleared when the user dismisses the nudge in Settings.',
      },
    },
  ],
  hooks: {
    beforeValidate: [forceOwnUser],
  },
  timestamps: true,
}
