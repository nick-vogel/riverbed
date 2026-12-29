import type { Payload, PayloadRequest, Where } from 'payload'
import { describe, expect, it } from 'vitest'

import { evaluateWhere } from '../test/evaluateWhere'
import { nullifySubscriptionsOnFolderDelete } from './folderCascade'

// WHAT THIS CANNOT OBSERVE. `payload` is a stub, so nothing here says that a bulk
// update really resolves with its failures in `errors`, or that a throw here stops
// the delete. No gate covers it. riverbed#45 checked both by hand against a real
// Mongo, with one subscription that could not be updated. The race with an
// unsubscribe is run for real by
// `docs/reviews/riverbed-45/repro/folder-delete-race.mjs`.
describe('deleting a folder when a feed in it could not be updated', () => {
  const inFolder = (id: string) => ({ id, folder: 'folder-1' })
  const readFrom = (rows: object[]) => async ({ where }: { where: Where }) => ({ docs: rows.filter((row) => evaluateWhere(row, where)) })

  /** `failed` names the updates that fail, and `find` is the read that follows them. */
  const deleteFolder = (failed: { id: string; message: string }[], find: (args: { where: Where }) => Promise<unknown>) => {
    const update = async () => ({ docs: [], errors: failed })
    const req = { payload: { update, find } as unknown as Payload } as PayloadRequest
    return nullifySubscriptionsOnFolderDelete({ id: 'folder-1', req } as unknown as Parameters<
      typeof nullifySubscriptionsOnFolderDelete
    >[0])
  }
  const gone = { id: 'sub-gone', message: 'not found' }
  const locked = { id: 'sub-locked', message: 'locked' }

  it('is allowed when that feed was unsubscribed meanwhile', async () => {
    await expect(deleteFolder([gone], readFrom([{ id: 'sub-other', folder: 'folder-2' }]))).resolves.toBeUndefined()
  })

  it('is refused while a feed is still in the folder, and gives that feed\'s reason', async () => {
    await expect(deleteFolder([gone, locked], readFrom([inFolder('sub-locked')]))).rejects.toThrow(
      /^Could not delete folder folder-1: 1 feed subscription\(s\) could not be moved out \(locked\)\./,
    )
  })

  it('is refused when the feeds still in the folder cannot be read', async () => {
    await expect(deleteFolder([gone], () => Promise.reject(new Error('no connection')))).rejects.toThrow('no connection')
  })
})
