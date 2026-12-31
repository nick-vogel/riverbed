import type { CollectionConfig, FieldHook, TypeWithID } from 'payload'

import { isAdmin } from '../access/roles'
import { canReadFeed } from '../access/subscribed'
import { cascadeOnFeedDelete } from '../hooks/feedCascade'

/**
 * Default stamp for `Feeds.nextDueAt`: one hour from the moment of the write.
 *
 * WHAT IT FIXES. The poll-cycle due query treats a missing or null `nextDueAt` as due
 * now. So a feed created by any path that writes nothing into that field reads as
 * immediately due, and joins whatever poll cycle runs next. This default gives every
 * such feed a real stamp instead.
 *
 * WHY A `defaultValue` AND NOT A `beforeChange` HOOK. Payload applies a `defaultValue`
 * only when the field is absent from the incoming data AND the stored document has no
 * value for it either. This is NOT "never fires on update". Verified against the
 * installed `payload@4.0.0-canary.27` source: `dist/fields/hooks/beforeValidate/promise.js`
 * calls `getFallbackValue` whenever `typeof siblingData[field.name] === 'undefined' &&
 * !req.context?.isRestoringVersion`, with no `operation === 'create'` gate, and
 * `dist/fields/hooks/beforeValidate/getFallbackValue.js` keeps `siblingDoc[field.name]`
 * when it is defined and only calls `getDefaultValue` when it is not. So the default
 * fires on ANY write, create or update, where the incoming data omits `nextDueAt` and
 * the stored document also has no value there. A document that already carries a real
 * stamp is never re-defaulted, on any operation. A `defaultValue` also prefills the
 * field in the admin panel, which matters here because `Feeds.access.create` is
 * `isAdmin`, so an admin-panel create is a real bypass path into this collection. A
 * `beforeChange` hook would instead fire on every write and would need an explicit
 * `operation === 'create' && value == null` guard to reproduce the same result.
 *
 * WHY THERE IS NO JITTER HERE. On `payload@4.0.0-canary.27` the `defaultValue` argument
 * object carries no incoming document data. Verified: the `DefaultValue` type in
 * `node_modules/payload/dist/types/index.d.ts` has no `data` key, and at runtime
 * `getDefaultValue.js` calls `defaultValue({ locale, req, user })`, never with `data`.
 * There is therefore nothing here to seed a per-feed jitter on. The real dispersion
 * comes from `addFeedForUser` (Step 3 of this same phase), which does have a
 * `canonicalUrl` available at call time.
 *
 * `addFeedForUser`'s explicit stamp stays authoritative, because a `defaultValue` never
 * fires when the field is present in the incoming write.
 *
 * Exported so `Feeds.defaultValue.test.ts` can invoke it directly. The field keeps
 * `type: 'date'` and `index: true` and must NOT become a required field.
 */
export const nextDueAtDefault = (): string =>
  new Date(Date.now() + 60 * 60 * 1000).toISOString()

/**
 * What an incoming `nextDueAt` can be. `Date` is in the union because Payload hands the
 * stored value back as a `Date` on some paths and as an ISO string on others, and this
 * hook passes whichever it is straight through rather than normalising it.
 */
type NextDueAtValue = Date | null | string | undefined

/**
 * Treat an explicit `nextDueAt: null` as an absent field.
 *
 * WHAT IT FIXES. `nextDueAtDefault` above is this field's `defaultValue`, and Payload
 * applies a `defaultValue` only where `typeof siblingData[field.name] === 'undefined'`
 * (`payload@4.0.0-canary.27`, `dist/fields/hooks/beforeValidate/promise.js`, immediately
 * before its `getFallbackValue` call). `typeof null === 'object'`, so a write carrying an
 * explicit `null` skips the default and stores the null. The admin panel produces exactly
 * that write: clearing the picker runs `setValue(incomingDate?.toISOString() || null)`
 * (`@payloadcms/ui/dist/fields/DateTime/index.js`), and the submitted body copies every
 * field value across, nulls included
 * (`@payloadcms/ui/dist/utilities/reduceFieldsToValuesWithValidation.js`). An admin
 * clearing this field is one of the bypass paths the default exists to cover, so without
 * this hook the default has a hole in its own stated purpose.
 *
 * WHAT IT RESOLVES TO. Exactly what `getFallbackValue` produces for an absent field: the
 * stored value when the document already has one, and `nextDueAtDefault()` when it does
 * not. Every other incoming value is returned untouched, including `undefined`, which is
 * what lets Payload's own fallback keep resolving an absent field.
 *
 * WHY A FIELD HOOK AND NOT A COLLECTION HOOK. Collection-level `beforeValidate` hooks run
 * AFTER the field traversal that computes the fallback, on both write paths
 * (`dist/collections/operations/create.js` and
 * `dist/collections/operations/utilities/update.js` each run the field-level
 * `beforeValidate` first and iterate `collectionConfig.hooks.beforeValidate` after). A
 * collection hook cannot hand the value back to the field-level fallback, so it would have
 * to duplicate the fallback rule instead of reusing it.
 *
 * WHY `beforeValidate` AND NOT `beforeChange`. The value is corrected before validation
 * reads it, and the fix sits in the same chain as the mechanism it repairs.
 *
 * Exported so `Feeds.defaultValue.test.ts` can invoke it directly.
 */
export const coalesceClearedNextDueAt: FieldHook<TypeWithID, NextDueAtValue> = ({
  previousValue,
  value,
}) => (value === null ? (previousValue ?? nextDueAtDefault()) : value)

// Shared documents: one feed per canonical URL regardless of how many users
// subscribe. Writes are system/admin only; readers reach feeds through their
// subscriptions (see access/subscribed).
//
// Deleting one cascades to its items, their read state and every subscription to
// it — see `feedCascade`. `Subscriptions.feed` is required, so unlike a folder
// delete there is no nullable relationship to fall back on: the row either goes
// or it dangles.
export const Feeds: CollectionConfig = {
  slug: 'feeds',
  access: {
    create: isAdmin,
    delete: isAdmin,
    read: canReadFeed,
    update: isAdmin,
  },
  admin: {
    defaultColumns: ['title', 'canonicalUrl', 'lastPolledAt', 'lastStatus', 'consecutiveFailures'],
    useAsTitle: 'title',
    group: 'Riverbed',
  },
  fields: [
    {
      name: 'canonicalUrl',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: { description: 'Dedupe key, produced by canonicalizeFeedUrl. Never edited by hand.' },
    },
    {
      name: 'url',
      type: 'text',
      required: true,
      admin: { description: 'The feed URL as entered/discovered; the one we fetch.' },
    },
    { name: 'title', type: 'text' },
    { name: 'description', type: 'textarea' },
    { name: 'siteUrl', type: 'text' },
    {
      name: 'domain',
      type: 'relationship',
      relationTo: 'domains',
      admin: { description: 'The favicon record of this feed\'s site, shared by every feed on that site. Blogs on a shared host such as github.io each have their own.' },
    },
    {
      name: 'faviconTriedAt',
      type: 'date',
      admin: {
        readOnly: true,
        description: 'When the background search last looked for this feed\'s icon and found none. Empty means not tried yet, and those feeds go first.',
      },
    },
    {
      name: 'resolvedUrl',
      type: 'text',
      admin: { description: 'Final URL after redirects; recorded, never substituted for url.' },
    },
    {
      type: 'collapsible',
      label: 'Poll health',
      fields: [
        { name: 'etag', type: 'text' },
        { name: 'lastModified', type: 'text' },
        { name: 'lastPolledAt', type: 'date', admin: { description: 'Set ONLY by the scheduled poll cycle — Phase 6 AC 29 watches this to prove the cron is alive. Never written by a manual refresh.' } },
        {
          name: 'lastManualRefreshAt',
          type: 'date',
          admin: { description: 'Last time ANY subscriber\'s interactive refresh touched this feed. Deliberately separate from lastPolledAt — never read by the scheduler or the cron-liveness gate.' },
        },
        { name: 'lastStatus', type: 'number' },
        { name: 'consecutiveFailures', type: 'number', defaultValue: 0, required: true },
        {
          name: 'rateLimitedAt',
          type: 'date',
          admin: {
            description:
              'When the upstream host last answered this feed with HTTP 429. Set ONLY by the scheduled poll cycle, never by a manual refresh. Cleared by any later poll that actually resolved a fetch, whether it succeeded or failed, so a recovered feed carries no stale badge. While it is set, the feed is treated as throttled rather than failing, at any consecutiveFailures value.',
          },
        },
        {
          name: 'pollIntervalMinutes',
          type: 'number',
          admin: { description: 'Per-feed override; hourly default when empty.' },
        },
        // No migration is required for existing feeds. The default applies to any write,
        // create or update, that both omits `nextDueAt` and finds no existing value on the
        // stored document. For a document that already carries a stamp, that second
        // condition can never hold, since the stored value is always present in that case.
        {
          name: 'nextDueAt',
          type: 'date',
          index: true,
          defaultValue: nextDueAtDefault,
          hooks: { beforeValidate: [coalesceClearedNextDueAt] },
        },
      ],
    },
  ],
  hooks: {
    beforeDelete: [cascadeOnFeedDelete],
  },
  timestamps: true,
  // Said out loud, because Payload keeps 100 old copies of each document when this key is
  // missing. Nothing reads a feed's history, and every poll writes the feed twice.
  versions: false,
}
