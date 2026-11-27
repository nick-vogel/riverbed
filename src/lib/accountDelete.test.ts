import type { Db } from 'mongodb'
import type { Payload } from 'payload'
import { describe, expect, it } from 'vitest'

import { cascadeDelete, resolvePayloadUserForDeletion, sweepAuthArtifacts } from './accountDelete'
import type { User } from '../payload-types'

// Structure guards' behavioral halves (spec AC11a / AC11b). These are
// deliberately NOT the proof that deletion removes exactly the departing
// user's data — that is AC11c, phase 2 Step 7, against real database state.
// These pin which calls the module makes, with what options, so a later
// behavioral failure has a named cause.

// Mixed case on purpose: a lowercase-only fixture would hide a missing
// toLowerCase in the lookup and the sweep.
const FIXTURE_EMAIL = 'Reader.One@Example.COM'
const FIXTURE_EMAIL_LOWER = 'reader.one@example.com'
// A valid ObjectId hex string, since Better Auth ids are ObjectId-backed.
const FIXTURE_ID = '665f1f77bcf86cd799439011'

const actingUser = { id: FIXTURE_ID, email: FIXTURE_EMAIL_LOWER, role: 'reader' } as unknown as User

type RecordedCall = { method: string; options: Record<string, unknown> }

// A payload handle that records EVERY method call, whatever its name, so a
// destructive call hiding inside the bootstrap fails AC11a even if a grep
// misses its spelling. Any property access yields a recording function.
const mkTracingPayload = (): { payload: Payload; calls: RecordedCall[] } => {
  const calls: RecordedCall[] = []
  const payload = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (typeof prop === 'symbol' || prop === 'then') return undefined
        return (options: Record<string, unknown>) => {
          calls.push({ method: String(prop), options })
          if (prop === 'find') {
            return Promise.resolve({ docs: [actingUser], totalDocs: 1 })
          }
          return Promise.resolve({ docs: [], errors: [] })
        }
      },
    },
  ) as unknown as Payload
  return { payload, calls }
}

type RecordedDeleteMany = { collection: string; filter: Record<string, unknown> }

// A db handle that records every collection reached for and every deleteMany
// filter, so the sweep's blast radius is asserted, not assumed.
const mkTracingDb = (): { db: Db; calls: RecordedDeleteMany[] } => {
  const calls: RecordedDeleteMany[] = []
  const db = {
    collection: (name: string) => ({
      deleteMany: (filter: Record<string, unknown>) => {
        calls.push({ collection: name, filter })
        return Promise.resolve({ deletedCount: 0 })
      },
    }),
  } as unknown as Db
  return { db, calls }
}

const OWNED_SLUGS = [
  'api-tokens',
  'capture-templates',
  'folders',
  'item-states',
  'opml-imports',
  'refresh-outcomes',
  'saves',
  'subscriptions',
]

// The one documented cascade exception: this collection declares
// delete: () => false (closed to everyone, an admin included), so the cascade
// reaches it through a system-mediated overrideAccess: true. Every other
// cascade delete must carry an explicit false. dots-seen was the other
// exception until RVBD-81 removed the collection entirely.
const OVERRIDE_EXEMPT_SLUGS = ['refresh-outcomes']

describe('resolvePayloadUserForDeletion (AC11a)', () => {
  it('makes exactly one find against users with overrideAccess true and the lowercased email, and zero calls of any other kind', async () => {
    const { payload, calls } = mkTracingPayload()

    const resolved = await resolvePayloadUserForDeletion(payload, FIXTURE_EMAIL)

    // Exactly one call, and it is a find — nothing destructive, nothing else.
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('find')

    const options = calls[0].options
    expect(options.collection).toBe('users')
    // Strict equality: the bootstrap exemption must be explicit, not inherited
    // from Payload's absent-option default.
    expect(options.overrideAccess).toBe(true)
    // The where clause targets the LOWERCASED fixture email, matching
    // ensurePayloadUser's normalization.
    expect(options.where).toEqual({ email: { equals: FIXTURE_EMAIL_LOWER } })

    expect(resolved).toBe(actingUser)
  })
})

describe('cascadeDelete (AC11b)', () => {
  it('deletes the eight owned collections plus users, overrideAccess false everywhere except the one documented exception, the acting user threaded, and that user id targeted', async () => {
    const { payload, calls } = mkTracingPayload()

    await cascadeDelete(payload, actingUser)

    // Every recorded call is a delete — the cascade makes no other kind of
    // Payload call — and there are exactly nine of them.
    expect(calls.every((c) => c.method === 'delete')).toBe(true)
    expect(calls).toHaveLength(OWNED_SLUGS.length + 1)

    const slugs = calls.map((c) => c.options.collection)
    for (const slug of [...OWNED_SLUGS, 'users']) {
      expect(slugs).toContain(slug)
    }

    for (const call of calls) {
      // STRICT equality on all nine, with a per-collection expected value:
      // refresh-outcomes must be true (its delete access is () => false, so
      // the cascade's system-mediated path overrides), the other eight must
      // be false. An omitted option records undefined here, which is neither
      // true nor false, so it fails on every one of the nine, the one
      // exception included — the silent-privilege-escalation case this guard
      // exists for (Payload defaults overrideAccess to true when absent).
      const expectedOverride = OVERRIDE_EXEMPT_SLUGS.includes(call.options.collection as string)
      expect(call.options.overrideAccess).toBe(expectedOverride)
      // The options user IS the fixture acting user, by identity.
      expect(call.options.user).toBe(actingUser)
    }

    // The exception set cannot quietly grow: exactly one recorded call
    // carries overrideAccess === true, and its slug is refresh-outcomes.
    const overrideTrueCalls = calls.filter((c) => c.options.overrideAccess === true)
    expect(overrideTrueCalls).toHaveLength(1)
    expect(overrideTrueCalls.map((c) => c.options.collection).sort()).toEqual([
      'refresh-outcomes',
    ])

    // Every delete targets the acting user's id through that collection's
    // real key: the owned collections by their user relationship, the users
    // doc by its own id.
    for (const call of calls) {
      if (call.options.collection === 'users') {
        expect(call.options.where).toEqual({ id: { equals: actingUser.id } })
      } else {
        expect(call.options.where).toEqual({ user: { equals: actingUser.id } })
      }
    }

    // Crash-biased ordering (spec D2): the users doc goes last, after every
    // owned collection, so a partial run can never leave a re-adoptable
    // Payload user with its data intact.
    expect(calls[calls.length - 1].options.collection).toBe('users')
  })
})

describe('sweepAuthArtifacts', () => {
  it('targets exactly passkey, verification, authOtpCounters and waitlists, each with a scoped filter on its real identifying key', async () => {
    const { db, calls } = mkTracingDb()

    await sweepAuthArtifacts(db, { id: FIXTURE_ID, email: FIXTURE_EMAIL })

    // Exactly these four stores, each exactly once, and nothing else.
    // 'waitlists' is the Payload `waitlist` slug's real Mongo collection name
    // (mongoose pluralizes it).
    expect(calls.map((c) => c.collection).sort()).toEqual([
      'authOtpCounters',
      'passkey',
      'verification',
      'waitlists',
    ])

    // NEVER an unscoped {} — that is the mutation the isolation gate (AC11c)
    // exists to catch, and it must already fail here.
    for (const call of calls) {
      expect(Object.keys(call.filter).length).toBeGreaterThan(0)
    }

    const byStore = Object.fromEntries(calls.map((c) => [c.collection, c.filter]))

    // passkey keys on userId; both string and ObjectId representations of the
    // SAME fixture id, since the adapter stores references as ObjectId.
    const passkeyIn = (byStore.passkey.userId as { $in: unknown[] }).$in
    expect(passkeyIn.length).toBeGreaterThan(0)
    expect(passkeyIn).toContain(FIXTURE_ID)
    for (const matcher of passkeyIn) {
      expect(String(matcher)).toBe(FIXTURE_ID)
    }

    // verification matches the delete-account row shape (value === user id)
    // and the email-OTP identifier form, lowercased. Magic-link rows carry
    // neither key and are deliberately not matched.
    const or = byStore.verification.$or as Record<string, unknown>[]
    expect(or).toHaveLength(2)
    expect(or[0]).toEqual({ value: FIXTURE_ID })
    const identifierRegex = new RegExp((or[1].identifier as { $regex: string }).$regex)
    expect(identifierRegex.test(`sign-in-otp-${FIXTURE_EMAIL_LOWER}`)).toBe(true)
    expect(identifierRegex.test(`email-verification-otp-${FIXTURE_EMAIL_LOWER}`)).toBe(true)
    // Scoped to THIS email: another user's identifier must not match, even
    // one that merely contains this email as a substring.
    expect(identifierRegex.test('sign-in-otp-other@example.com')).toBe(false)
    expect(identifierRegex.test(`sign-in-otp-${FIXTURE_EMAIL_LOWER}.attacker.net`)).toBe(false)
    // And lowercased: the raw mixed-case fixture identifier form must not be
    // what the filter was built from.
    expect((or[1].identifier as { $regex: string }).$regex).not.toContain('Example')

    // authOtpCounters keys on the lowercased email (src/lib/auth.ts).
    expect(byStore.authOtpCounters).toEqual({ email: FIXTURE_EMAIL_LOWER })

    // waitlists keys on email, lowercased on write by the collection hook.
    expect(byStore.waitlists).toEqual({ email: FIXTURE_EMAIL_LOWER })
  })
})
