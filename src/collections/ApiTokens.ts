import type { CollectionConfig } from 'payload'

import { ownerScopedAccess } from '../access/roles'
import { ownerField } from '../fields/ownerField'
import { forceOwnUser } from '../hooks/tenantOwnership'

// Outbox-scoped API tokens. The raw token is generated server-side
// (crypto.randomBytes) and shown to the user exactly once at creation —
// never persisted or re-displayable. Only its sha256 hash is stored here;
// see src/app/app-tokens.ts (create) and src/lib/outboxAuth.ts (verify).
export const ApiTokens: CollectionConfig = {
  slug: 'api-tokens',
  // Payload derives admin labels from the slug, which title-cases the acronym
  // into "Api Tokens". Set explicitly so the nav and list header read correctly.
  labels: { singular: 'API Token', plural: 'API Tokens' },
  // Revocation is an update (sets revokedAt); tokenHash/label are not meant to
  // change after creation, but there is no security boundary in letting an owner
  // edit their own token's metadata — ownerScopedAccess + forceOwnUser already
  // prevent re-homing to another user.
  access: ownerScopedAccess,
  admin: {
    defaultColumns: ['user', 'label', 'createdAt', 'revokedAt'],
    group: 'Riverbed',
  },
  fields: [
    ownerField(),
    {
      name: 'tokenHash',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: { description: 'sha256(raw token), hex. The raw token is never stored.' },
    },
    {
      name: 'label',
      type: 'text',
      admin: { description: 'User-supplied name shown in the revoke UI.' },
    },
    {
      name: 'revokedAt',
      type: 'date',
      index: true,
      admin: { description: 'Set when the user revokes this token; a revoked token 401s on every subsequent outbox request.' },
    },
  ],
  hooks: {
    beforeValidate: [forceOwnUser],
  },
  timestamps: true,
}
