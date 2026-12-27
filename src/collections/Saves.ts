import type { CollectionConfig } from 'payload'

import { ownerScopedAccess } from '../access/roles'
import { ownerField } from '../fields/ownerField'
import { constrainSaveItem } from '../hooks/constrainSaveItem'
import { forceOwnUser } from '../hooks/tenantOwnership'
import { SAVES_RENDERED_MARKDOWN_MAX } from '../lib/captureLimits'


// A save is the product's reason to exist: item + the why-line typed at save
// time, rendered to markdown for the outbox. Saves survive unsubscribing from
// the feed they came from (no cascade).
export const Saves: CollectionConfig = {
  slug: 'saves',
  access: ownerScopedAccess,
  admin: {
    defaultColumns: ['user', 'item', 'why', 'ackedAt'],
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
      name: 'why',
      type: 'textarea',
      required: true,
      // Generous but bounded — Payload's global defaultMaxTextLength (~40k)
      // would otherwise silently truncate; typed text stays well under this.
      maxLength: 10_000,
      admin: { description: 'The reaction that makes this capture worth keeping. Never empty.' },
    },
    {
      name: 'renderedMarkdown',
      type: 'textarea',
      // Machine-rendered from an arbitrary user template + item content —
      // matches items.extractedHtml's cap (Phase 4), same order of magnitude
      // of content can end up here once a customized template folds in a
      // long summary.
      //
      // Shared with every writer rather than repeated as a literal: exceeding
      // this is a validation error, which on the save path is a 500. See
      // src/lib/captureLimits.ts.
      maxLength: SAVES_RENDERED_MARKDOWN_MAX,
    },
    { name: 'suggestedFilename', type: 'text' },
    {
      name: 'ackedAt',
      type: 'date',
      index: true,
      admin: { description: 'Set when a bridge client acks the outbox entry; empty = pending.' },
    },
    {
      name: 'syncError',
      type: 'text',
      // The bridge client's own failure reason (e.g. it could not write to the
      // vault) reported via POST /app-outbox/:id/error. Riverbed is pull-based:
      // there is no server-initiated delivery that can fail on its own, so an
      // "error" state can only originate from the client. Status derives to
      // `error` when this is set and ackedAt is not; Retry clears it (which just
      // returns the reader's badge to pending, since an un-acked save is already
      // in the bridge client's pending set and will be retried on its next poll).
      maxLength: 1_000,
      admin: { description: 'Bridge-client-reported sync failure reason; empty unless the client failed to write this save.' },
    },
  ],
  hooks: {
    // forceOwnUser constrains WHO owns the row; constrainSaveItem constrains
    // WHAT it may point at. The second is what makes the outbox's
    // overrideAccess item read sound — see the hook's own header.
    beforeValidate: [forceOwnUser, constrainSaveItem],
  },
  indexes: [
    { fields: ['user', 'item'], unique: true },
    // The pending outbox: this user's un-acked saves, newest first. The reader
    // polls it while the Outbox view is open.
    { fields: ['user', 'ackedAt', 'createdAt'] },
  ],
  timestamps: true,
}
