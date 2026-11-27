import type { CollectionConfig } from 'payload'

import { ownerScopedAccess } from '../access/roles'
import { ownerField } from '../fields/ownerField'
import { forceOwnUser } from '../hooks/tenantOwnership'


export const Subscriptions: CollectionConfig = {
  slug: 'subscriptions',
  access: ownerScopedAccess,
  admin: {
    defaultColumns: ['user', 'feed', 'folder'],
    group: 'Riverbed',
  },
  fields: [
    ownerField(),
    {
      name: 'feed',
      type: 'relationship',
      relationTo: 'feeds',
      required: true,
      index: true,
    },
    // Nullable = ungrouped. Reader v2 Phase 2, Step 1: migrated from free text
    // (scripts/migrate-folders.mjs) to a real Folders relationship.
    { name: 'folder', type: 'relationship', relationTo: 'folders' },
    // Per-subscriber display name override (AC 16 "rename"). Feed docs are
    // deduped/shared across subscribers, so a rename can't touch Feed.title
    // without renaming it for everyone else subscribed to the same feed.
    // Empty/unset falls back to the Feed's own title.
    { name: 'title', type: 'text' },
    // The subscriber's own history floor: items published before this are not
    // shown to THEM, whoever else is subscribed.
    //
    // Items belong to the shared Feed, not to a subscription, so a seed cap on
    // its own cannot deliver "start me with 25 posts". Two things defeat it:
    // a feed already in the collection is never re-seeded, so a new subscriber
    // inherits its whole accumulated history; and the poll loop re-inserts
    // every entry the feed still exposes, so a capped seed refills from the
    // publisher's own backlog on the next non-304 fetch. A per-subscriber floor
    // fixes both, and does it without ever DROPPING an item, so a second
    // subscriber who wants more history is unaffected by the first one's choice.
    //
    // Unset means no floor (every subscription created before this field
    // existed), which reads as the old unbounded behavior rather than hiding
    // anything retroactively.
    //
    // Two things it is NOT. It is not exact: the comparison is `>=`, so a feed
    // that stamps a whole day's posts with the same timestamp shows all of them
    // when that day is the boundary. The floor never hides too much, only
    // sometimes too little, and "25 most recent" is a preference rather than a
    // quota, so that is accepted rather than tie-broken on id.
    //
    // It also does not bound a feed whose entries carry no dates. Undated items
    // are excluded from the floor's ranking (they cannot be ordered) and the
    // query re-admits them explicitly, because hiding them was the worse bug.
    // So the seed is still capped for such a feed, but a later poll can surface
    // its whole backlog. 99.7% of the real corpus is dated, so this is the rare
    // tail, and the alternative was making genuinely undated posts vanish.
    //
    // And it is not an entitlement gate. The owner can clear it via the
    // collection's own update access, or read the full backlog straight from
    // /api/items for any feed they subscribe to. It filters data the user is
    // already entitled to. Anything that gated history as a paid tier would
    // need field-level update access here and a floor enforced in item access,
    // not this.
    { name: 'seededFrom', type: 'date', index: true },
  ],
  hooks: {
    beforeValidate: [forceOwnUser],
  },
  indexes: [{ fields: ['user', 'feed'], unique: true }],
  timestamps: true,
}
