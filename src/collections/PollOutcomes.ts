import type { CollectionConfig } from 'payload'

// The outcome of the most recent SCHEDULED poll cycle, so the reader's new-items
// dot can be raised once per cycle instead of once per feed.
//
// This is the `refresh-outcomes` mirror minus the `user` relationship. The
// scheduled cycle is system-wide: it walks every due feed for every user, so
// there is no tenancy dimension and no owner to force. That makes this a
// SINGLETON, one row for the whole installation, upserted by the job handler.
// Growth is bounded at one row rather than at one row per user.
//
// WHY THIS EXISTS RATHER THAN READING THE JOB ROW. Same reason as
// `refresh-outcomes`, and it is recorded there in full: `deleteJobOnComplete`
// defaults to `true` (`payload/dist/config/defaults.js`) and this repo does not
// override it, so the `payload-jobs` row is deleted the instant the job
// finishes. A reader of that row would see `pending` and never a terminal
// state. Proven in production on 2026-07-27.
//
// LIFECYCLE, TWO PHASES. The handler writes `{ status: 'pending', jobId,
// startedAt }` BEFORE it runs the cycle, and replaces it with `ok` plus the
// seven counts (or with `failed` and no counts) when the cycle settles. While
// the row is `pending` AND its job is still live, the new-items probe excludes
// exactly the items tagged with that `jobId`, so the cycle's own arrivals raise
// the dot once, at cycle end.
export const PollOutcomes: CollectionConfig = {
  slug: 'poll-outcomes',
  access: {
    // No REST access at all, in either direction. Written only by the job
    // handlers through the Local API with `overrideAccess: true`.
    //
    // Unlike `refresh-outcomes` this row carries no user data, so the closed
    // `read` is not about tenancy. It is about the write side having no back
    // door: a client that could create or update this row could hold the
    // singleton `pending` forever and silence everyone's dot, or flip it to a
    // terminal state mid-cycle and force everyone's dot up. Nothing in the app
    // reads it over REST either, so granting `read` would only widen the
    // surface.
    create: () => false,
    delete: () => false,
    read: () => false,
    update: () => false,
  },
  admin: {
    defaultColumns: ['status', 'startedAt', 'updatedAt'],
    group: 'Riverbed',
  },
  fields: [
    {
      name: 'status',
      type: 'select',
      required: true,
      // No index. The collection holds exactly one row by construction, so
      // every read is already a single-document lookup.
      options: [
        { label: 'Pending', value: 'pending' },
        { label: 'OK', value: 'ok' },
        { label: 'Failed', value: 'failed' },
      ],
      admin: {
        description:
          'Where the most recent scheduled cycle stands. `pending` is written before the cycle runs; `ok` or `failed` replaces it when the cycle settles.',
      },
    },
    {
      name: 'jobId',
      type: 'text',
      admin: {
        description:
          'The `payload-jobs` id of the cycle this row reports on. It is the liveness handle (a `pending` row whose job is gone is treated as dead, so a cycle killed mid-flight cannot suppress the dot forever) and it is also the key the item exclusion matches against. Deliberately NOT a relationship: the job row is deleted on completion, and a relationship to a deleted doc is worse than a string.',
      },
    },
    {
      name: 'startedAt',
      type: 'date',
      required: true,
      admin: {
        description:
          'When this cycle began, stamped by the `pending` write. It needs its own field because the row is upserted: `createdAt` stays at the first-ever cycle forever, and `updatedAt` moves on the terminal write too. It is the operator record of the cycle start, not the suppression mechanism.',
      },
    },
    // THE SEVEN COUNTS ARE OPTIONAL ON PURPOSE, UNLIKE `startedAt`.
    //
    // `required` cannot fit the two-phase lifecycle. The `pending` write happens
    // before the cycle runs, when no count exists yet, and stamping zeros there
    // would make an unfinished cycle read exactly like a finished-empty one. A
    // cycle that threw is the same case: absent counts on a `pending` row, or on
    // a `failed` row, are the honest and meaningful answer.
    //
    // What `required` would have enforced for the TERMINAL write is enforced by
    // test instead, as an equality assertion against the summary `runPollCycle`
    // returns, so an `ok` write that dropped the counts fails.
    {
      name: 'due',
      type: 'number',
      admin: {
        description:
          'Feeds the cycle considered due. Written on the terminal write only, which is why it is optional. See the note above this field group.',
      },
    },
    {
      name: 'fetched',
      type: 'number',
      admin: { description: 'Feeds fetched with a body. Terminal write only, so optional.' },
    },
    {
      name: 'notModified',
      type: 'number',
      admin: { description: 'Feeds that answered 304 Not Modified. Terminal write only, so optional.' },
    },
    {
      name: 'failed',
      type: 'number',
      admin: { description: 'Feeds whose fetch failed. Terminal write only, so optional.' },
    },
    {
      name: 'throttled',
      type: 'number',
      admin: { description: 'Feeds skipped because another worker held the claim. Terminal write only, so optional.' },
    },
    {
      name: 'rateLimited',
      type: 'number',
      admin: { description: 'Feeds skipped by the per-host rate limiter. Terminal write only, so optional.' },
    },
    {
      name: 'newItems',
      type: 'number',
      admin: { description: 'Items the cycle persisted across every feed. Terminal write only, so optional.' },
    },
  ],
  // `updatedAt` is the "cycle last finished at" answer, since the terminal write
  // is the last thing to touch the row.
  timestamps: true,
  // Nothing reads an earlier cycle's row. A missing key means ON (see `Feeds`).
  versions: false,
}
