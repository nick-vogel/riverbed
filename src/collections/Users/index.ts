import type { CollectionAfterLogoutHook, CollectionBeforeChangeHook, CollectionConfig } from 'payload'

import { adminOrSelf, isAdmin, isAdminUser } from '../../access/roles'

// First registered user becomes the admin; everyone after is a reader. Only an
// admin may hand out roles; a non-admin's submitted role is always overridden.
const assignRoleOnCreate: CollectionBeforeChangeHook = async ({ data, operation, req }) => {
  if (operation !== 'create') return data
  // `count` enforces read access unless told not to. `users` read is
  // admin-or-self, and first-register (and a Better Auth signup) has no user
  // yet, so a scoped count throws Forbidden and the create never commits.
  // The decision here is "is this the first user", which only the real row
  // count can answer. `req` keeps the count inside the create's transaction.
  const { totalDocs } = await req.payload.count({
    collection: 'users',
    overrideAccess: true,
    req,
  })
  if (totalDocs === 0) {
    data.role = 'admin'
  } else if (!isAdminUser(req)) {
    data.role = 'reader'
  }
  return data
}

const signOutBetterAuth: CollectionAfterLogoutHook = async ({ req }) => {
  if (req.user?._strategy !== 'better-auth' || !req.headers) return
  const { auth } = await import('../../lib/auth')
  await auth.api.signOut({ headers: req.headers })
}

export const Users: CollectionConfig = {
  slug: 'users',
  access: {
    admin: ({ req }) => isAdminUser(req),
    // Sign-up is Better Auth's job, where REGISTRATION_OPEN and the rate limits
    // apply. Its users doc (`ensurePayloadUser`) and Payload's first-register both
    // override access, so neither needs this open.
    create: isAdmin,
    // The epic's one privilege widening (spec AC23): a reader may delete
    // themselves, driven by Better Auth's deleteUser cascade in
    // src/lib/accountDelete.ts. Admin-or-self and nothing broader.
    delete: adminOrSelf,
    read: adminOrSelf,
    // Payload's default allows every signed-in user of the admin collection, readers included.
    unlock: isAdmin,
    update: adminOrSelf,
  },
  admin: {
    defaultColumns: ['name', 'email', 'role'],
    useAsTitle: 'name',
  },
  auth: {
    // Local (password) strategy retained for the admin panel + system/test
    // bootstrap per the phase-2 stance; app users authenticate via the Better
    // Auth session strategy below, which resolves to this same users doc.
    //
    // Payload 4 defaults `useSessions` to true. A JWT is then accepted only when
    // its `sid` matches a row on the user. The gates, the outbox client and the
    // admin bootstrap all send a stateless `Authorization: JWT` token, which is
    // the contract from when this default was off. Leave it off.
    useSessions: false,
    strategies: [
      {
        name: 'better-auth',
        authenticate: async ({ headers, payload }) => {
          const { auth, ensurePayloadUser } = await import('../../lib/auth')
          const session = await auth.api.getSession({ headers })
          const email = session?.user?.email?.toLowerCase()
          if (!email) return { user: null }
          const find = () =>
            payload.find({
              collection: 'users',
              where: { email: { equals: email } },
              limit: 1,
              overrideAccess: true,
            })
          let res = await find()
          if (res.totalDocs === 0) {
            // Self-heal: a signup whose fan-in create failed mid-flight left a
            // Better Auth identity without a users doc. The session is proof
            // of ownership, so recreate the doc idempotently here.
            await ensurePayloadUser({ email, name: session?.user?.name })
            res = await find()
          }
          const doc = res.docs[0]
          if (!doc) return { user: null }
          return { user: { ...doc, collection: 'users' as const, _strategy: 'better-auth' } }
        },
      },
    ],
  },
  fields: [
    {
      // The auth email is the Better Auth <-> Payload identity join key, so a
      // user must never change it themselves (self-lockout + address
      // squatting). Operator email changes must update BOTH stores; see the
      // runbook (Phase 6, AC 30).
      name: 'email',
      type: 'email',
      required: true,
      unique: true,
      access: {
        update: ({ req }) => isAdminUser(req),
      },
    },
    {
      name: 'name',
      type: 'text',
    },
    {
      name: 'passkeyPromptDeferred',
      type: 'checkbox',
      defaultValue: false,
      admin: { description: 'User chose "Not now": show the reminder banner instead of the prompt.' },
    },
    {
      name: 'passkeyPromptDismissed',
      type: 'checkbox',
      defaultValue: false,
      admin: { description: 'Permanently hides the passkey enrollment banner.' },
    },
    {
      name: 'layout',
      type: 'select',
      defaultValue: 'list',
      options: [
        { label: 'Compact list', value: 'list' },
        { label: 'Card / grid', value: 'grid' },
      ],
      admin: { description: 'Reader list layout, persisted per user across devices.' },
    },
    {
      name: 'density',
      type: 'select',
      defaultValue: 'comfortable',
      options: [
        { label: 'Condensed', value: 'condensed' },
        { label: 'Comfortable', value: 'comfortable' },
        { label: 'Full', value: 'full' },
      ],
      admin: { description: 'Reader list row density (list layout only), persisted per user across devices.' },
    },
    {
      name: 'theme',
      type: 'select',
      defaultValue: 'system',
      options: [
        { label: 'Match system', value: 'system' },
        { label: 'Light', value: 'light' },
        { label: 'Dark', value: 'dark' },
      ],
      admin: { description: 'Reader theme override. "Match system" defers to prefers-color-scheme.' },
    },
    {
      // Global reader mode (reader v2): River auto-marks items read as you
      // scroll past; Triage never auto-marks. This replaces the per-subscription
      // Subscriptions.mode as the source of truth (that field goes dead here and
      // is removed in Phase 2's feeds rework). Persisted per user across devices.
      name: 'defaultMode',
      type: 'select',
      defaultValue: 'river',
      options: [
        { label: 'River (auto-mark on scroll)', value: 'river' },
        { label: 'Triage (mark read yourself)', value: 'triage' },
      ],
      admin: { description: 'Reader mode. River auto-marks on scroll-past; Triage never auto-marks.' },
    },
    {
      name: 'role',
      type: 'select',
      required: true,
      defaultValue: 'reader',
      options: [
        { label: 'Admin', value: 'admin' },
        { label: 'Reader', value: 'reader' },
      ],
      saveToJWT: true,
      access: {
        create: ({ req }) => isAdminUser(req),
        update: ({ req }) => isAdminUser(req),
      },
    },
  ],
  hooks: {
    afterLogout: [signOutBetterAuth],
    beforeChange: [assignRoleOnCreate],
  },
  timestamps: true,
}
