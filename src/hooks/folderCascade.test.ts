import type { Payload, PayloadRequest } from 'payload'
import { expect, it } from 'vitest'

import { nullifySubscriptionsOnFolderDelete } from './folderCascade'

// WHAT THIS CANNOT OBSERVE. `payload` is a stub, so nothing here says that a bulk
// update really resolves with its failures in `errors`, or that a throw here stops
// the delete. No gate covers it. riverbed#45 checked both by hand against a real
// Mongo, with one subscription that could not be updated.
it('refuses the folder delete when a feed could not be moved out of it', async () => {
  const update = async () => ({ docs: [], errors: [{ message: 'locked' }] })
  const req = { payload: { update } as unknown as Payload } as PayloadRequest
  const hook = nullifySubscriptionsOnFolderDelete({ id: 'folder-1', req } as unknown as Parameters<
    typeof nullifySubscriptionsOnFolderDelete
  >[0])
  await expect(hook).rejects.toThrow(/^Could not delete folder folder-1: 1 feed subscription\(s\) could not be moved out \(locked\)\./)
})
