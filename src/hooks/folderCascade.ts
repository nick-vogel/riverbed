import type { CollectionBeforeDeleteHook } from 'payload'

import { refuseOnError } from './refuseOnError'

// Deleting a folder never deletes its feeds: null every subscription that
// pointed at it first, so they return to ungrouped instead of dangling on a
// relationship to a doc that no longer exists. `where` scopes this to the
// exact folder being deleted, so overrideAccess is safe — it can never touch
// another user's subscriptions (they can't reference a folder they don't own).
// If any of them cannot be updated, the delete is refused.
export const nullifySubscriptionsOnFolderDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
  await refuseOnError(
    req.payload.update({
      collection: 'subscriptions',
      where: { folder: { equals: id } },
      data: { folder: null },
      overrideAccess: true,
      req,
    }),
    {
      target: `folder ${id}`,
      failed: 'feed subscription(s) could not be moved out',
      aftermath: 'The folder was NOT deleted. Feeds moved out before this step stay at the top level. Retry the delete.',
    },
  )
}
