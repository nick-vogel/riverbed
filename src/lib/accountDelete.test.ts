import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import type { Db } from 'mongodb'
import { traverseFields } from 'payload'
import type { CollectionConfig, Payload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import { cascadeDelete, deletePayloadData, resolvePayloadUserForDeletion, sweepAuthArtifacts } from './accountDelete'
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

// Every collection config under `src/collections`, imported for real. The full
// `payload.config.ts` would say the same and takes seconds to build, so the
// test below checks this set against the generated types instead.
const SRC = fileURLToPath(new URL('..', import.meta.url))

const loadCollections = async (): Promise<CollectionConfig[]> => {
  const files = readdirSync(join(SRC, 'collections'), { recursive: true, encoding: 'utf8' }).filter(
    (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
  )
  const modules = await Promise.all(
    files.map((file) => import(/* @vite-ignore */ pathToFileURL(join(SRC, 'collections', file)).href)),
  )
  return modules
    .flatMap((module) => Object.values(module as Record<string, unknown>))
    .filter((value): value is CollectionConfig => typeof value === 'object' && value !== null && 'slug' in value && 'fields' in value)
}

// The slugs Payload registered, less its own `payload-*` collections.
const registeredAppSlugs = (): string[] => {
  const source = readFileSync(join(SRC, 'payload-types.ts'), 'utf8')
  const block = /export interface Config \{[\s\S]*?\n  collections: \{\n([\s\S]*?)\n  \};/.exec(source)?.[1] ?? ''
  return [...block.matchAll(/^\s*'?([a-z0-9-]+)'?:/gm)].map((m) => m[1]).filter((slug) => !slug.startsWith('payload-'))
}

// slug -> the name of its relationship to `users`. ANY such relationship counts
// as ownership, whatever it is called and whether or not it is required, so a
// new one fails here until somebody decides what account deletion does with it.
const ownersOf = (collections: CollectionConfig[]): Map<string, string> => {
  const owners = new Map<string, string>()
  for (const { slug, fields } of collections) {
    traverseFields({
      fields,
      callback: ({ field }) => {
        if (field.type === 'relationship' && [field.relationTo].flat().includes('users')) owners.set(slug, field.name)
      },
    })
  }
  return owners
}

let collections: CollectionConfig[]
let owners: Map<string, string>
beforeAll(async () => {
  collections = await loadCollections()
  owners = ownersOf(collections)
})

// The documented cascade exceptions: these collections declare
// delete: () => false (closed to everyone, an admin included), or are
// admin-only in the case of `waitlist`, so the cascade reaches them through a system-mediated overrideAccess: true. Every other
// cascade delete must carry an explicit false. Written out by hand, so a new
// exception is a decision somebody makes here.
const OVERRIDE_EXEMPT_SLUGS = ['feed-adds', 'refresh-outcomes', 'waitlist']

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
  it('sees every registered app collection, so an owned one cannot hide from the test below', () => {
    expect(collections.map((c) => c.slug).sort()).toEqual(registeredAppSlugs().sort())
  })

  // WHAT THIS CANNOT OBSERVE. The payload handle is a recorder, so this pins
  // which deletes are asked for, not which rows go. It also cannot see a
  // collection keyed by something other than a relationship to `users`:
  // `waitlist`, keyed by email, is named by hand below. `scripts/gate-account-delete.mjs`
  // proves the rows against a real Mongo.
  it('deletes every collection owned by a user and the waitlist signup, then users, overrideAccess false everywhere except the documented exceptions, the acting user threaded, and that user targeted', async () => {
    const { payload, calls } = mkTracingPayload()

    await cascadeDelete(payload, actingUser)

    // Every recorded call is a delete, and each owned collection, waitlist and
    // users is deleted exactly once.
    expect(calls.every((c) => c.method === 'delete')).toBe(true)
    expect(calls.map((c) => c.options.collection as string).sort()).toEqual([...owners.keys(), 'users', 'waitlist'].sort())

    for (const call of calls) {
      // STRICT equality, with a per-collection expected value. An omitted
      // option records undefined here, which is neither true nor false, so it
      // fails on every call: the access rule has to be written at the call site.
      const expectedOverride = OVERRIDE_EXEMPT_SLUGS.includes(call.options.collection as string)
      expect(call.options.overrideAccess).toBe(expectedOverride)
      // The options user IS the fixture acting user, by identity.
      expect(call.options.user).toBe(actingUser)
    }

    // The exception set cannot quietly grow.
    const overrideTrueCalls = calls.filter((c) => c.options.overrideAccess === true)
    expect(overrideTrueCalls.map((c) => c.options.collection).sort()).toEqual(OVERRIDE_EXEMPT_SLUGS)

    // Every delete targets the acting user through that collection's real key:
    // the owned collections by their user relationship, the users doc by its
    // own id, waitlist by the email.
    for (const call of calls) {
      const slug = call.options.collection as string
      if (slug === 'waitlist') {
        expect(call.options.where).toEqual({ email: { equals: FIXTURE_EMAIL_LOWER } })
        continue
      }
      const key = slug === 'users' ? 'id' : owners.get(slug)!
      expect(call.options.where).toEqual({ [key]: { equals: actingUser.id } })
    }

    // Crash-biased ordering (spec D2): the users doc goes last, after every
    // owned collection, so a partial run can never leave a re-adoptable
    // Payload user with its data intact.
    expect(calls[calls.length - 1].options.collection).toBe('users')
  })

  it('removes subscriptions before folders, because a folder is not deleted while a feed is stuck in it', async () => {
    const { payload, calls } = mkTracingPayload()

    await cascadeDelete(payload, actingUser)

    const order = calls.map((c) => c.options.collection)
    expect(order.indexOf('subscriptions')).toBeLessThan(order.indexOf('folders'))
  })
})

describe('sweepAuthArtifacts', () => {
  it('targets exactly passkey, verification and authOtpCounters, each with a scoped filter on its real identifying key', async () => {
    const { db, calls } = mkTracingDb()

    await sweepAuthArtifacts(db, { id: FIXTURE_ID, email: FIXTURE_EMAIL })

    // Exactly these three stores, each exactly once, and nothing else. A Payload
    // collection never belongs here: its version history would outlive the row.
    expect(calls.map((c) => c.collection).sort()).toEqual([
      'authOtpCounters',
      'passkey',
      'verification',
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
  })
})

type WaitlistRow = { id: string; email: string }
type WaitlistHistoryRow = { parent: string; email: string }

const OTHER_EMAIL = 'reader.two@example.com'

// The rows two readers left behind: a waitlist signup each, with its history.
// Payload removes a row's history when Payload deletes the row, and a delete
// that goes straight to Mongo leaves it. Any query shape but
// `{ email: { equals } }` throws, so a wider one cannot pass here.
const mkWaitlistStore = ({ hasUsersRow }: { hasUsersRow: boolean }) => {
  const store = {
    users: hasUsersRow ? [actingUser] : [],
    rows: [
      { id: 'w1', email: FIXTURE_EMAIL_LOWER },
      { id: 'w2', email: OTHER_EMAIL },
    ] as WaitlistRow[],
    history: [
      { parent: 'w1', email: FIXTURE_EMAIL_LOWER },
      { parent: 'w1', email: FIXTURE_EMAIL_LOWER },
      { parent: 'w2', email: OTHER_EMAIL },
    ] as WaitlistHistoryRow[],
    // Set to make Payload report a waitlist delete it could not do.
    waitlistDeleteFails: false,
  }

  const payload = {
    find: () => Promise.resolve({ docs: store.users, totalDocs: store.users.length }),
    delete: ({ collection, where }: { collection: string; where: Record<string, { equals?: unknown }> }) => {
      if (collection === 'users') store.users = []
      if (collection !== 'waitlist') return Promise.resolve({ docs: [], errors: [] })
      const email = where.email?.equals
      if (typeof email !== 'string' || Object.keys(where).length !== 1 || Object.keys(where.email).length !== 1) {
        throw new Error(`this stand-in does not model the query ${JSON.stringify(where)}`)
      }
      const gone = store.rows.filter((row) => row.email === email)
      if (store.waitlistDeleteFails) {
        return Promise.resolve({ docs: [], errors: gone.map(({ id }) => ({ id, message: 'refused' })) })
      }
      store.rows = store.rows.filter((row) => !gone.includes(row))
      store.history = store.history.filter((version) => !gone.some((row) => row.id === version.parent))
      return Promise.resolve({ docs: gone, errors: [] })
    },
  } as unknown as Payload

  const db = {
    collection: (name: string) => ({
      deleteMany: ({ email }: { email?: string }) => {
        if (name === 'waitlists') store.rows = store.rows.filter((row) => row.email !== email)
        return Promise.resolve({ deletedCount: 0 })
      },
    }),
  } as unknown as Db

  // Both halves, in the order Better Auth runs them.
  const deleteAccount = async () => {
    await deletePayloadData(payload, FIXTURE_EMAIL)
    await sweepAuthArtifacts(db, { id: FIXTURE_ID, email: FIXTURE_EMAIL })
  }
  return { store, deleteAccount }
}

// WHAT THIS CANNOT OBSERVE. That Payload removes the history with the row is
// built into the stand-in, and so is what Mongo matches. The `cascade`,
// `isolation` and `no-users-row` cases of `scripts/gate-account-delete.mjs`
// count the real rows. No gate makes a waitlist delete fail.
describe('deleting an account removes its waitlist signup and the history of it', () => {
  const othersOnly = {
    rows: [{ id: 'w2', email: OTHER_EMAIL }],
    history: [{ parent: 'w2', email: OTHER_EMAIL }],
  }

  it.each([
    ['an account with a users row', true],
    ['an account with no users row', false],
  ])('%s leaves no row with its email, and the other reader keeps theirs', async (_label, hasUsersRow) => {
    const { store, deleteAccount } = mkWaitlistStore({ hasUsersRow })

    await deleteAccount()

    expect(store).toMatchObject({ ...othersOnly, users: [] })
  })

  it.each([
    ['with a users row', true],
    ['with no users row', false],
  ])('a waitlist delete that fails stops the deletion of an account %s, and a second try completes it', async (_label, hasUsersRow) => {
    const { store, deleteAccount } = mkWaitlistStore({ hasUsersRow })
    const usersBefore = store.users

    store.waitlistDeleteFails = true
    await expect(deleteAccount()).rejects.toThrow('waitlist')
    // The users row is still there to find on the second try.
    expect(store.users).toEqual(usersBefore)

    store.waitlistDeleteFails = false
    await deleteAccount()
    expect(store).toMatchObject({ ...othersOnly, users: [] })
  })
})
