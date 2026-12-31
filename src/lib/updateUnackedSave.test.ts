import type { Payload, PayloadRequest } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { countingPayload, FOLLOWER, oneItem, STRANGER } from '../test/countingPayload'
import { updateUnackedSave } from './updateUnackedSave'

// The write shared by POST /app-outbox/:id/ack and POST /app-outbox/:id/error.
// Both AC 26's ownership 404 and the acked no-op live here now, so both rules
// are pinned here rather than twice at the routes.
//
//   * NOT VISIBLE means false, which both routes turn into a 404. The read runs
//     under the token-resolved user's own access, so another user's save is
//     indistinguishable from a missing one. A helper that read with
//     `overrideAccess: true` and then compared owners by hand would answer 200
//     for a save it should never have loaded, which is why the flag is asserted.
//   * ALREADY ACKED means no write at all, and still true. A bridge client
//     retrying a dropped ack response must not get an error, and an error
//     reported against a save the client already drained must not resurrect it
//     as pending by clearing its `ackedAt` bookkeeping.
//
// WHAT THIS CANNOT OBSERVE. There is no test database here, so the stand-in is a
// MODEL of Payload's access behaviour: nothing here proves that `ownerOnly`
// actually refuses another user's save. `node scripts/gate-outbox-doc.mjs` acks
// and errors against the real database and is the covering step.

const findByID = vi.fn()
const update = vi.fn()
const payload = { findByID, update } as unknown as Payload
const req = { marker: 'req' } as unknown as PayloadRequest

describe('updateUnackedSave', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    update.mockResolvedValue({ id: 'save-1' })
  })

  it('answers false and writes nothing when the save is not visible to this user', async () => {
    findByID.mockRejectedValue(new Error('Forbidden'))

    const found = await updateUnackedSave(payload, req, 'save-1', { ackedAt: '2026-01-01T00:00:00.000Z' })

    expect(found).toBe(false)
    expect(update).not.toHaveBeenCalled()
  })

  it('reads the save under owner-scoped access rather than overriding it', async () => {
    // ASSERTED ON THE COLLABORATOR, DELIBERATELY. The access flag reaches no
    // return value, and it is the entire mechanism behind the rule above: with
    // `overrideAccess: true` the read succeeds for every save in the
    // collection and this helper answers `true` for a stranger's.
    findByID.mockResolvedValue({ id: 'save-1', ackedAt: null })

    await updateUnackedSave(payload, req, 'save-1', { syncError: 'disk full' })

    expect(findByID.mock.calls[0][0]).toMatchObject({ collection: 'saves', id: 'save-1', overrideAccess: false, req })
  })

  it('applies the patch to an unacked save and answers true', async () => {
    findByID.mockResolvedValue({ id: 'save-1', ackedAt: null })

    const found = await updateUnackedSave(payload, req, 'save-1', { syncError: 'disk full' })

    expect(found).toBe(true)
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0][0]).toMatchObject({
      collection: 'saves',
      id: 'save-1',
      data: { syncError: 'disk full' },
      overrideAccess: false,
      req,
    })
  })

  it('answers true but writes nothing when the save is already acked', async () => {
    findByID.mockResolvedValue({ id: 'save-1', ackedAt: '2026-01-01T00:00:00.000Z' })

    const found = await updateUnackedSave(payload, req, 'save-1', { syncError: 'disk full' })

    // True, not false: the routes map false to a 404, and a replayed ack on a
    // save that plainly exists is a success, not a missing entry.
    expect(found).toBe(true)
    expect(update).not.toHaveBeenCalled()
  })
})

// The real Payload over the in-memory database of `test/countingPayload.ts`, with the
// real access rules of the saves.
describe('what an acknowledged save reads', () => {
  const ackedAt = '2026-01-01T00:00:00.000Z'
  const pending = { id: 'save-1', user: 'follower', item: 'i1', why: 'worth keeping', suggestedFilename: 'a.md' }
  const withSave = () => countingPayload({ ...oneItem(), saves: [pending] })

  it('loads the save and no user, item or feed behind it', async () => {
    const db = await withSave()

    expect(await updateUnackedSave(db.payload, await db.as(FOLLOWER), 'save-1', { ackedAt })).toBe(true)

    expect(db.rows.saves).toEqual([expect.objectContaining({ ...pending, ackedAt })])
    // The read for `ackedAt`, and the one the update does itself.
    expect(db.reads()).toEqual(['find saves', 'find saves'])
  })

  it('answers false for the save of another reader, and writes nothing', async () => {
    const db = await withSave()

    expect(await updateUnackedSave(db.payload, await db.as(STRANGER), 'save-1', { ackedAt })).toBe(false)

    expect(db.rows.saves).toEqual([pending])
  })
})
