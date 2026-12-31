import type { CollectionConfig } from 'payload'

import { isAdmin } from '../access/roles'
import { canReadItem } from '../access/subscribed'
import { ITEMS_EXTRACTED_HTML_MAX } from '../lib/captureLimits'

// Shared documents, one per feed entry; written only by the polling system
// (Local API) and admins. Readers see items of feeds they subscribe to.
export const Items: CollectionConfig = {
  slug: 'items',
  access: {
    create: isAdmin,
    delete: isAdmin,
    read: canReadItem,
    update: isAdmin,
  },
  admin: {
    defaultColumns: ['title', 'feed', 'publishedAt'],
    useAsTitle: 'title',
    group: 'Riverbed',
  },
  fields: [
    {
      // Deliberately NOT `index: true`. A single-field `feed` index is a prefix
      // of both compound indexes declared below, so Mongo can already serve
      // every feed-only query from `{feed, guidHash}`; a third index on the
      // same leading key is write amplification on the hottest write path in
      // the app (every polled item insert) and buys no read.
      //
      // Removing this line does NOT drop `feed_1` from a database that already
      // has it — verified empirically on 2026-07-27. Mongoose creates declared
      // indexes but never drops removed ones without an explicit `dropIndex` or
      // `syncIndexes`. Existing databases, production included, need the drop
      // run against them directly. `scripts/check-indexes.mjs` asserts the
      // absence so a reintroduction fails loudly.
      name: 'feed',
      type: 'relationship',
      relationTo: 'feeds',
      required: true,
    },
    {
      name: 'guidHash',
      type: 'text',
      required: true,
      admin: {
        description:
          'Hash of GUID, falling back to link, then title+published. ' +
          'When Atom entries share a link, one has the hash of the link and the others a hash of link+title.',
      },
    },
    { name: 'guid', type: 'text' },
    { name: 'url', type: 'text' },
    { name: 'title', type: 'text' },
    { name: 'author', type: 'text' },
    { name: 'summary', type: 'textarea' },
    { name: 'publishedAt', type: 'date', index: true },
    {
      // Optional and deliberately NOT `index: true`. Both reasons live in the
      // admin description below so the field explains itself in the panel.
      name: 'createdByJob',
      type: 'text',
      admin: {
        description:
          'Job id of the poll cycle that created this item, when a job created it. ' +
          'Set by the scheduled poll and by the scope refresh only; the add-feed job, ' +
          'the OPML import, a manual refresh and fixture seeding all leave it absent. ' +
          'Deliberately not indexed, because the not_equals filter this field supports is ' +
          'a residual clause on a query already bounded by the feed scope and a createdAt ' +
          'range at limit 1, so a third index would cost a write on every polled insert and ' +
          'buy no read. No backfill is needed either, because Mongo evaluates $ne as true for ' +
          'documents where the field is absent, so every pre-existing item in the live database ' +
          'already reads correctly as "not this cycle\'s" with no migration.',
      },
    },
    {
      type: 'collapsible',
      label: 'Extraction cache',
      fields: [
        {
          name: 'extractionStatus',
          type: 'select',
          required: true,
          defaultValue: 'none',
          options: [
            { label: 'Not attempted', value: 'none' },
            { label: 'Extracted', value: 'ok' },
            { label: 'Failed (fallback to summary)', value: 'failed' },
          ],
        },
        {
          name: 'extractedHtml',
          type: 'textarea',
          // Payload's config.defaultMaxTextLength (commonly ~40,000 chars)
          // rejects a real long-form article's extracted HTML outright — a
          // single Wikipedia article ran ~120KB. Sized generously (1MB) for
          // genuinely long articles while still bounding storage.
          //
          // Shared with the clamp that keeps writes inside it, rather than
          // repeated as a literal. The drift would be silent and would run the
          // wrong way: raise the constant alone and the clamp starts permitting
          // writes this field still rejects, which is the over-cap swallow that
          // cost every later outbox poll its article body.
          maxLength: ITEMS_EXTRACTED_HTML_MAX,
        },
        { name: 'extractedAt', type: 'date' },
      ],
    },
  ],
  indexes: [
    { fields: ['feed', 'guidHash'], unique: true },
    // The reader's own access pattern: a feed's items, newest first. The
    // per-subscription history floor turns the unread query from one
    // `feed IN (…)` into an OR of per-feed range clauses, a shape the
    // single-field `feed` and `publishedAt` indexes cannot serve together. A
    // sorted find with no usable index falls back to a blocking in-memory sort,
    // which is hard-capped at 32MB (allowDiskUse is not set) and would start
    // erroring rather than degrading once a reader accumulates enough feeds.
    { fields: ['feed', 'publishedAt'] },
    // The new-items probe's index (spec AC 29). Its query is
    // `feed IN (subscribed) AND createdAt > cursor`, sorted `-createdAt` and
    // bounded to one document — ARRIVAL, not publication, because an item
    // backdated by its publisher still arrived now and that is what the dot
    // means. `{feed, publishedAt}` above serves the floor clause and not this
    // one, so the probe needs its own compound rather than reusing it.
    //
    // The `seededFrom` floor stays a RESIDUAL filter on purpose. A floored
    // subscription emits a per-feed `publishedAt` range that no single compound
    // serves alongside a `createdAt` range, and at `limit: 1` over a bounded
    // subscribed-feed set that residual is a few documents rather than a scan.
    // Paying for a third index to absorb it would cost a write on every polled
    // insert — the same trade that removed the redundant single-field `feed`
    // index.
    //
    // The single-field `createdAt` index Payload's schema build already creates
    // is deliberately NOT asserted anywhere: an assertion on something that
    // exists unconditionally cannot fail.
    { fields: ['feed', 'createdAt'] },
  ],
  timestamps: true,
  // Nothing reads an item's history. A missing key means ON (see `Feeds`).
  versions: false,
}
