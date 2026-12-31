import { ObjectId } from 'mongodb'
import type { Db } from 'mongodb'
import type { Payload } from 'payload'

import type { User } from '../payload-types'

// Account deletion, split into pieces so each can be audited on its own (spec
// AC11a/AC11b). deletePayloadData runs the first three from beforeDelete:
//
// 1. resolvePayloadUserForDeletion — the ONE bootstrap lookup, with a
//    documented overrideAccess: true.
// 2. cascadeDelete — every Payload call after resolution, all with the acting
//    user threaded and overrideAccess written explicitly. The seven
//    owner-deletable collections and the users doc carry overrideAccess:
//    false; refresh-outcomes, feed-adds and waitlist carry a documented
//    overrideAccess: true, because no reader may delete from them and this
//    cascade is a system-mediated deletion path. Payload defaults
//    overrideAccess to true when the option is absent
//    (node_modules/payload/dist/collections/operations/local/delete.js), so an
//    omitted option would be a silent privilege escalation.
// 3. deleteWaitlistSignup: the waitlist row, keyed by email. cascadeDelete
//    calls it, and an account with no Payload users row goes straight to it.
// 4. sweepAuthArtifacts: the Mongo-layer afterDelete sweep over the Better
//    Auth artifact stores no Payload collection covers.
//
// The module's overrideAccess: true budget is exactly four code-line
// occurrences: the bootstrap's one, the two cascade exceptions, and the
// waitlist's one. Anything beyond that fails the Step 3 structure checks.
//
// Ordering across the whole operation is crash-biased and deliberate (spec
// D2): owned collections first, the Payload users doc second, the Better Auth
// identity last (Better Auth deletes it after beforeDelete returns). If the
// operation dies partway, the worst residue is a BA identity whose next
// sign-in recreates a fresh EMPTY Payload user via ensurePayloadUser. The
// reverse order could let a surviving Payload doc be re-adopted by email with
// its data intact, silently undoing the deletion. Every delete below is
// idempotent — a zero-match delete is success — so a retry completes a
// partial run.

// Escapes a literal string for embedding in a Mongo $regex.
const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Better Auth's mongodb adapter stores reference fields like passkey.userId as
// ObjectId while the callback's user object carries the id as a string, so a
// scoped id filter has to match both representations.
const idMatchers = (id: string): (string | ObjectId)[] =>
  ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id]

// The seven Payload collections whose delete access really is ownerOnly,
// deleted before the users doc with overrideAccess: false written once in the
// loop below. refresh-outcomes and feed-adds are NOT here: they declare
// delete: () => false, so each has its own documented exception call site
// inside cascadeDelete. accountDelete.test.ts fails when an owned collection is
// in neither place. The dots-seen collection was removed entirely by RVBD-81;
// this cascade no longer has a step for it. Waitlist is NOT here either: it is
// keyed by email with no user field and its access is admin-only in every
// operation, so a reader-as-acting-user delete against it would throw
// Forbidden. deleteWaitlistSignup removes it instead.
const OWNER_DELETABLE_COLLECTIONS = [
  'api-tokens',
  'capture-templates',
  'subscriptions',
  'folders',
  'item-states',
  'opml-imports',
  'saves',
] as const

// The ONE bootstrap lookup. It runs inside Better Auth's beforeDelete, where
// no Payload session user exists yet: Users read access is adminOrSelf, and
// adminOrSelf returns false with no user, so a scoped lookup here would throw
// Forbidden and delete nothing. overrideAccess: true is BY DESIGN, mirrors
// src/lib/outboxAuth.ts (the repo's precedent for a pre-session bootstrap
// lookup), and is confined to this find — the body is this lookup and nothing
// else. Email is lowercased with the same normalization ensurePayloadUser
// uses, so the doc created at signup is the doc found here.
export const resolvePayloadUserForDeletion = async (payload: Payload, email: string): Promise<User | null> => {
  const found = await payload.find({
    collection: 'users',
    where: { email: { equals: email.toLowerCase() } },
    limit: 1,
    overrideAccess: true,
  })
  return found.docs[0] ?? null
}

// The waitlist signup of the departing email, which the collection lowercases
// on write. It goes through Payload and not straight to Mongo, because Payload
// removes a row's version history only when Payload deletes the row, and that
// history holds the email too (riverbed#151). waitlist is admin-only in every
// operation, so overrideAccess: true is BY DESIGN here: this is a
// system-mediated deletion path. `actingUser` is null for an account with no
// Payload users row.
const deleteWaitlistSignup = async (payload: Payload, email: string, actingUser: User | null): Promise<void> => {
  const result = await payload.delete({
    collection: 'waitlist',
    where: { email: { equals: email.toLowerCase() } },
    req: { user: actingUser },
    user: actingUser,
    overrideAccess: true,
  })
  if (result.errors.length > 0) {
    throw new Error(`Account deletion failed while removing the waitlist row for user ${actingUser?.id ?? '(no users row)'}`)
  }
}

// Every Payload call after resolution: the nine owner-scoped bulk deletes
// (seven through the loop, refresh-outcomes and feed-adds through their
// documented exception call sites), the waitlist signup, then the users doc
// itself, each with the resolved user threaded and overrideAccess written
// explicitly. The users doc goes through the where-form delete too, so a retry after a partial run
// treats the already-gone doc as a zero-match success instead of throwing
// NotFound.
export const cascadeDelete = async (payload: Payload, actingUser: User): Promise<void> => {
  for (const slug of OWNER_DELETABLE_COLLECTIONS) {
    const result = await payload.delete({
      collection: slug,
      where: { user: { equals: actingUser.id } },
      user: actingUser,
      overrideAccess: false,
    })
    if (result.errors.length > 0) {
      throw new Error(`Account deletion failed while removing ${slug} rows for user ${actingUser.id}`)
    }
  }
  // refresh-outcomes declares delete: () => false (closed to everyone, an admin included), so overrideAccess: true is BY DESIGN here: this cascade is a system-mediated deletion path, not a user-initiated one, and the standing lockdown does not apply to it.
  const refreshOutcomesResult = await payload.delete({
    collection: 'refresh-outcomes',
    where: { user: { equals: actingUser.id } },
    user: actingUser,
    overrideAccess: true,
  })
  if (refreshOutcomesResult.errors.length > 0) {
    throw new Error(`Account deletion failed while removing refresh-outcomes rows for user ${actingUser.id}`)
  }
  // feed-adds holds every feed URL the user submitted. It declares delete: () => false too, so overrideAccess: true is BY DESIGN here for the same reason as refresh-outcomes above.
  const feedAddsResult = await payload.delete({
    collection: 'feed-adds',
    where: { user: { equals: actingUser.id } },
    req: { user: actingUser },
    user: actingUser,
    overrideAccess: true,
  })
  if (feedAddsResult.errors.length > 0) {
    throw new Error(`Account deletion failed while removing feed-adds rows for user ${actingUser.id}`)
  }
  await deleteWaitlistSignup(payload, actingUser.email, actingUser)
  const userResult = await payload.delete({
    collection: 'users',
    where: { id: { equals: actingUser.id } },
    user: actingUser,
    overrideAccess: false,
  })
  if (userResult.errors.length > 0) {
    throw new Error(`Account deletion failed while removing the users doc for ${actingUser.id}`)
  }
}

// Everything Payload holds for the departing account, run from Better Auth's
// beforeDelete. An account can have no users row and still have a waitlist
// signup, because Better Auth and Payload each write their own row at signup.
export const deletePayloadData = async (payload: Payload, email: string): Promise<void> => {
  const actingUser = await resolvePayloadUserForDeletion(payload, email)
  if (actingUser) await cascadeDelete(payload, actingUser)
  else await deleteWaitlistSignup(payload, email, null)
}

// The Mongo-layer afterDelete sweep. Better Auth has already deleted the
// user, session and account rows by the time afterDelete fires, and the
// calls above handled every Payload collection, so this covers exactly the
// three remaining stores and nothing else:
//
// - passkey: Better Auth's passkey plugin store, keyed by userId.
// - verification: matched by value === user.id (the delete-account row shape,
//   normally already consumed) and by the email-OTP identifier form
//   `<type>-otp-<lowercased email>` (better-auth email-otp toOTPIdentifier).
//   Magic-link rows key on the stored random token alone and carry neither
//   the email nor the user id, so they CANNOT be matched to a departed user
//   by any scoped filter; they are left to expire. An unscoped deleteMany({})
//   would delete other users' rows and is exactly what the isolation gate
//   (AC11c) fails on.
// - authOtpCounters: this app's per-account OTP throttle, keyed by lowercased
//   email (src/lib/auth.ts).
export const sweepAuthArtifacts = async (db: Db, user: { id: string; email: string }): Promise<void> => {
  const email = user.email.toLowerCase()
  await db.collection('passkey').deleteMany({ userId: { $in: idMatchers(user.id) } })
  await db.collection('verification').deleteMany({
    $or: [{ value: user.id }, { identifier: { $regex: `-otp-${escapeRegex(email)}$` } }],
  })
  await db.collection('authOtpCounters').deleteMany({ email })
}
