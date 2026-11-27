import type { CollectionConfig } from 'payload'

import { ownerOnly } from '../access/roles'
import { forceOwnUser } from '../hooks/tenantOwnership'

// The outcome of a user's most recent Refresh kick, so the probe can report it.
//
// WHY THIS EXISTS RATHER THAN READING THE JOB ROW. The obvious home for a job's
// outcome is the `payload-jobs` row itself, and an earlier draft of phase 2 said
// exactly that. It cannot work: `deleteJobOnComplete` defaults to `true`
// (`payload/dist/config/defaults.js`) and this repo does not override it, so the
// row is deleted the instant the job finishes. Reading it would surface
// `pending` and never the three terminal states the spec requires. Proven in
// production on 2026-07-27: a successful poll cycle left `payload-jobs` empty.
//
// And it cannot be fixed per-task. The flag is read from `jobsConfig`
// (`payload/dist/queues/operations/runJobs/index.js`), not from `TaskConfig` or
// `WorkflowConfig`, so turning it off would persist every `pollFeeds` row too —
// roughly 96 a day, forever.
//
// So the job writes its own outcome here as its last act, and the probe reads
// it. One row per user, upserted, which bounds growth by user count rather than
// by job count.
//
// LIFECYCLE: phase 3 creates the row `pending` when it enqueues, updates it to a
// terminal state when the job finishes, and sweeps rows older than its retention
// window. A row's mere EXISTENCE is what "a kick is outstanding" means to the
// probe — that is why the sweep is load-bearing rather than housekeeping, and
// why the probe does not need its own staleness rule.
export const RefreshOutcomes: CollectionConfig = {
  slug: 'refresh-outcomes',
  access: {
    // Written only by the job, through the Local API with `overrideAccess: true`.
    // No user-facing write path exists, so none is granted: a reader being able
    // to set their own "your refresh succeeded" would be a lie the UI would
    // faithfully display.
    create: () => false,
    delete: () => false,
    read: ownerOnly,
    update: () => false,
  },
  admin: {
    defaultColumns: ['user', 'status', 'updatedAt'],
    group: 'Riverbed',
  },
  hooks: {
    beforeValidate: [forceOwnUser],
  },
  fields: [
    {
      name: 'user',
      type: 'relationship',
      relationTo: 'users',
      required: true,
      unique: true,
      index: true,
      admin: { description: 'One row per user: the most recent kick, not a history.' },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      index: true,
      options: [
        { label: 'Pending', value: 'pending' },
        { label: 'OK', value: 'ok' },
        { label: 'All throttled', value: 'all-throttled' },
        { label: 'Failed', value: 'failed' },
      ],
      admin: {
        description:
          'The four outcomes the spec requires the probe to surface. `pending` is written at enqueue; the rest replace it when the job finishes.',
      },
    },
    {
      name: 'jobId',
      type: 'text',
      admin: {
        description:
          'The `payload-jobs` id this row reports on, for correlating with logs while the row still exists. Deliberately NOT a relationship: the job row is deleted on completion, and a relationship to a deleted doc is worse than a string.',
      },
    },
  ],
  timestamps: true,
}
