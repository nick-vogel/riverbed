import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createOrRecoverFromRace } from './createOrRecoverFromRace'

// The unique-index race recovery, shared by five write sites (feeds, waitlist,
// subscriptions, item-states, saves).
//
// Three rules are pinned here, and each one is a way a caller breaks if the
// helper stops keeping it:
//
//   * `recovered` distinguishes the two branches. A freshly created row already
//     holds what the caller asked for; a recovered row holds the WINNER's
//     values, and a caller that needs its own patch applied writes it. Both
//     `app-save.ts` and `feedActions.ts` branch on this flag, so a helper that
//     always answered `false` would let the loser of a double-submit overwrite
//     the winner's frozen filename.
//   * the recovery re-finds by the caller's `where`, not by anything the helper
//     invents. The `where` is the caller's own statement of what the unique
//     index protects.
//   * every call, on BOTH paths, carries the caller's `overrideAccess`, `req`
//     and `user` through unchanged. Five sites sit on three different access
//     boundaries, and a helper that dropped or defaulted any of these would move
//     one of them silently. That is the whole reason `overrideAccess` is a
//     required parameter with no default.
//
// WHAT THIS CANNOT OBSERVE. There is no test database here, so nothing proves a
// unique index exists on any collection or that Payload surfaces a collision as
// a thrown error rather than a result. `node scripts/gate-waitlist.mjs` submits
// the same address concurrently against the real database and is the covering
// step.

const create = vi.fn()
const find = vi.fn()
const payload = { create, find } as unknown as Payload

const REQ = { marker: 'req' } as never
const USER = { id: 'u1' } as never
const WHERE = { canonicalUrl: { equals: 'https://example.com/feed' } }

const call = () =>
  createOrRecoverFromRace(payload, {
    collection: 'feeds',
    where: WHERE,
    create: { canonicalUrl: 'https://example.com/feed', url: 'https://example.com/feed' } as never,
    overrideAccess: true,
    req: REQ,
    user: USER,
  })

describe('createOrRecoverFromRace', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('reports recovered false and never reads when the create succeeds', async () => {
    create.mockResolvedValue({ id: 'feed-1' })

    const result = await call()

    expect(result).toEqual({ doc: { id: 'feed-1' }, recovered: false })
    // The uncontended path is the common one and must not pay for a second
    // query.
    expect(find).not.toHaveBeenCalled()
  })

  it('reports recovered true and hands back the row the winner created', async () => {
    create.mockRejectedValue(new Error('E11000 duplicate key'))
    find.mockResolvedValue({ docs: [{ id: 'feed-winner' }] })

    const result = await call()

    expect(result).toMatchObject({ doc: { id: 'feed-winner' }, recovered: true })
    expect(find.mock.calls[0][0]).toMatchObject({ collection: 'feeds', where: WHERE, limit: 1 })
  })

  it('reports an undefined doc when the recovery read finds nothing', async () => {
    // Not a race after all: the create failed for some other reason. Every
    // caller turns this into its own refusal (a 500, an `ok: false` or a rethrow
    // of the original error), so the helper must not invent a document or throw.
    const failure = new Error('validation failed')
    create.mockRejectedValue(failure)
    find.mockResolvedValue({ docs: [] })

    const result = await call()

    expect(result).toEqual({ doc: undefined, recovered: true, error: failure })
    expect(result.error).toBe(failure)
  })

  it('carries the access boundary through to both the create and the recovery read', async () => {
    // ASSERTED ON THE COLLABORATOR, DELIBERATELY. `overrideAccess`, `req` and
    // `user` reach no return value and no document field, so there is no output
    // to read them off, and they are the one thing five callers on three
    // different boundaries cannot afford the helper to change.
    create.mockRejectedValue(new Error('E11000 duplicate key'))
    find.mockResolvedValue({ docs: [{ id: 'feed-winner' }] })

    await call()

    expect(create.mock.calls[0][0]).toMatchObject({ overrideAccess: true, req: REQ, user: USER })
    expect(find.mock.calls[0][0]).toMatchObject({ overrideAccess: true, req: REQ, user: USER })
  })

  it('passes overrideAccess false through unchanged for a caller-scoped write', async () => {
    // The anti-vacuity half of the rule above: a helper that hard-coded `true`
    // would satisfy it and would hand every caller-scoped site system access.
    create.mockResolvedValue({ id: 'save-1' })

    await createOrRecoverFromRace(payload, {
      collection: 'saves',
      where: { item: { equals: 'i1' } },
      create: { user: 'u1', item: 'i1' } as never,
      overrideAccess: false,
      req: REQ,
    })

    expect(create.mock.calls[0][0]).toMatchObject({ overrideAccess: false, req: REQ })
  })

  it('passes a depth to both calls, and none when the caller names none', async () => {
    // The default is Payload's, because feeds, sign-up and the waitlist share this helper.
    create.mockRejectedValue(new Error('E11000 duplicate key'))
    find.mockResolvedValue({ docs: [{ id: 'state-winner' }] })
    const args = { collection: 'item-states' as const, where: WHERE, create: {} as never, overrideAccess: false }

    await createOrRecoverFromRace(payload, { ...args, depth: 0 })
    await createOrRecoverFromRace(payload, args)

    expect(create.mock.calls.map(([call]) => call.depth)).toEqual([0, undefined])
    expect(find.mock.calls.map(([call]) => call.depth)).toEqual([0, undefined])
  })
})
