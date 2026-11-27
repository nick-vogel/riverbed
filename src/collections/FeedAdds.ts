import type { CollectionConfig } from 'payload'

import { ownerOnly } from '../access/roles'
import { DEFAULT_POST_LIMIT } from '../lib/feedSeedLimit'
import { forceOwnUser } from '../hooks/tenantOwnership'

// One doc per single-URL feed add: the submitted URL, the job status, and the
// result the UI polls. Adding a feed fetches and parses a remote document, which
// is far too slow to hold a request open for, so the add runs as a background
// job exactly as an OPML import does and this row is the handle on it.
//
// NOT ONE ROW PER USER, unlike `refresh-outcomes`. A user adds many feeds, and
// two adds can legitimately be in flight at once, so `user` is indexed but never
// unique.
export const FeedAdds: CollectionConfig = {
  slug: 'feed-adds',
  access: {
    // Written only by the add endpoint and the job, through the Local API with
    // `overrideAccess: true` and `req` threaded. No user-facing write path
    // exists over REST, so none is granted: a reader being able to write their
    // own `done` plus a `subscriptionId` would be a lie the UI would faithfully
    // display.
    create: () => false,
    delete: () => false,
    read: ownerOnly,
    update: () => false,
  },
  admin: {
    defaultColumns: ['user', 'status', 'url', 'updatedAt'],
    group: 'Riverbed',
  },
  hooks: {
    // Belt and braces behind the closed REST writes, matching
    // `refresh-outcomes`: whatever path creates a row, the owner is the
    // requester and the row can never be re-homed.
    beforeValidate: [forceOwnUser],
  },
  fields: [
    {
      name: 'user',
      type: 'relationship',
      relationTo: 'users',
      required: true,
      index: true,
      admin: { description: 'The reader who submitted this add. Deliberately not unique, a user adds many feeds.' },
    },
    {
      name: 'url',
      type: 'text',
      required: true,
      admin: { description: 'The URL exactly as submitted, before canonicalization, so a failed add can be shown back to the user in their own words.' },
    },
    {
      name: 'postLimit',
      type: 'number',
      // The add runs as a background job, so the submitter's choice has to
      // survive the request that made it, exactly as on `opml-imports`.
      // `defaultValue` applies at creation time only, so the job reads this
      // through `coercePostLimit` rather than trusting the stored number.
      defaultValue: DEFAULT_POST_LIMIT,
      admin: { description: 'How many posts this feed seeds. Ongoing polling is not limited.' },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      index: true,
      options: [
        { label: 'Queued', value: 'queued' },
        { label: 'Done', value: 'done' },
        { label: 'Failed', value: 'failed' },
      ],
      admin: { description: 'Written `queued` at enqueue, replaced by a terminal state when the job finishes.' },
    },
    {
      name: 'subscriptionId',
      type: 'text',
      admin: {
        description:
          'The subscription the add produced, set on `done`. Deliberately a string and not a relationship, for the same reason `refresh-outcomes.jobId` is one.',
      },
    },
    {
      name: 'reused',
      type: 'checkbox',
      admin: { description: 'True when the add attached to an existing feed doc instead of creating one. Carried through from the add result.' },
    },
    {
      name: 'error',
      type: 'text',
      admin: { description: 'Set on `failed`, the server reason verbatim, so the UI shows the real cause rather than a generic message.' },
    },
  ],
  timestamps: true,
}
