import type { CollectionBeforeDeleteHook } from 'payload'

import { refuseOnError } from './refuseOnError'

// Deleting a folder never deletes its feeds: null every subscription that
// pointed at it first, so they return to ungrouped instead of dangling on a
// relationship to a doc that no longer exists. `where` scopes this to the
// exact folder being deleted, so overrideAccess is safe — it can never touch
// another user's subscriptions (they can't reference a folder they don't own).
// An update also fails for a subscription that was removed meanwhile, so the delete
// is refused only for the ones that are still in the folder.
export const nullifySubscriptionsOnFolderDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const inFolder = { folder: { equals: id } }
  const moveOut = async () => {
    const result = await req.payload.update({
      collection: 'subscriptions',
      where: inFolder,
      data: { folder: null },
      overrideAccess: true,
      req,
    })
    if (result.errors.length === 0) return result
    const left = await req.payload.find({
      collection: 'subscriptions',
      where: inFolder,
      depth: 0,
      pagination: false,
      overrideAccess: true,
      req,
    })
    const stillIn = new Set(left.docs.map((doc) => doc.id))
    return { ...result, errors: result.errors.filter((error) => stillIn.has(String(error.id))) }
  }
  await refuseOnError(
    moveOut(),
    {
      target: `folder ${id}`,
      failed: 'feed subscription(s) could not be moved out',
      aftermath: 'The folder was NOT deleted. Feeds moved out before this step stay at the top level. Retry the delete.',
    },
  )
}
