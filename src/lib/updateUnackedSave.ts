import type { Payload, PayloadRequest } from 'payload'

import type { Save } from '../payload-types'

/**
 * Apply `patch` to one of the caller's own saves, and do nothing at all if that
 * save is already acked. Answers `false` when no such save is visible, which is
 * the two outbox routes' 404.
 *
 * The read runs under the token-resolved user's OWN access (ownerOnly), so
 * another user's save is indistinguishable from a missing one and no separate
 * ownership check is needed (AC 26).
 *
 * The acked check is a single rule with two faces, which is why it lives here
 * rather than twice: an ack replayed after a dropped response must be a no-op
 * rather than an error, and an error reported against a save a bridge client
 * already drained must not resurrect it as pending.
 */
export const updateUnackedSave = async (
  payload: Payload,
  req: PayloadRequest,
  saveId: string,
  patch: Partial<Save>,
): Promise<boolean> => {
  const doc = await payload
    .findByID({ collection: 'saves', id: saveId, depth: 0, overrideAccess: false, req })
    .catch(() => null)
  if (!doc) return false

  if (!doc.ackedAt) {
    await payload.update({ collection: 'saves', id: saveId, data: patch, depth: 0, overrideAccess: false, req })
  }
  return true
}
