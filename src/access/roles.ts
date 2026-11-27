import type { Access, CollectionConfig, PayloadRequest } from 'payload'

export const isAdminUser = (req: PayloadRequest): boolean => req.user?.role === 'admin'

export const isAdmin: Access = ({ req }) => isAdminUser(req)

// Admins see every doc; a user sees only their own users doc.
export const adminOrSelf: Access = ({ req }) => {
  if (!req.user) return false
  if (isAdminUser(req)) return true
  return { id: { equals: req.user.id } }
}

// Row-level tenancy for collections carrying a `user` relationship: every
// authenticated caller sees only their own rows.
//
// **The admin is scoped too, and that is the point.** `assignRoleOnCreate`
// makes the FIRST registered user an admin, so on this app's dev and production
// instances the owner IS the admin. This rule used to return a bare `true` for
// an admin — no row constraint at all — which meant any user-scoped query run
// as that account with `overrideAccess: false` returned EVERY tenant's rows.
// Reproduced 2026-08-03: as the admin, `GET /api/subscriptions` answered with
// 1,014 rows across 139 owners where the same call as a reader answered with 1.
// Callers stayed correct only by each remembering an explicit
// `where: { user: { equals: ... } }` on top — `unreadSummary.ts`,
// `readerBootstrap` and the outbox routes all carry one, and every one of them
// was REQUIRED rather than defensive. A rule that is only
// safe when every future caller repeats a workaround is the wrong rule.
//
// Server code that genuinely needs to cross tenants asks for it explicitly with
// `overrideAccess: true`, the way `pollFeeds.ts` and `app-outbox.ts` already do,
// so the exception is visible at the call site instead of implied by who is
// logged in.
export const ownerOnly: Access = ({ req }) => {
  if (!req.user) return false
  return { user: { equals: req.user.id } }
}

// The access block every tenant-scoped collection carries: any authenticated
// caller may create a row, and only the owner may read, update or delete one.
// `ownerOnly` supplies the row constraint; `forceOwnUser` (a beforeValidate
// hook) and `ownerField` supply the matching write side, so a collection that
// takes one takes all three.
//
// A collection that genuinely needs a different rule spreads this object and
// overrides the one key, so the exception stays visible at the collection.
// Frozen, because seven collections share ONE object: a caller that mutates a
// key instead of spreading would otherwise change tenancy for all seven.
//
// Typed against `CollectionConfig['access']` rather than `Record<string, Access>`
// so a misspelled key is a compile error instead of a silently unenforced rule.
export const ownerScopedAccess = Object.freeze({
  create: ({ req }: { req: PayloadRequest }) => Boolean(req.user),
  delete: ownerOnly,
  read: ownerOnly,
  update: ownerOnly,
} satisfies CollectionConfig['access'])
