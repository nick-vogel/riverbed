import type {
  CollectionSlug,
  DataFromCollectionSlug,
  Payload,
  PayloadRequest,
  RequiredDataFromCollectionSlug,
  Where,
} from 'payload'

import type { User } from '../payload-types'

/**
 * Create a row; if a unique index refuses it because a concurrent request
 * inserted the same row first, re-find that winner by `where` and hand it back.
 *
 * Payload surfaces the collision as a thrown error rather than as a result, so
 * a find-then-create leaves a window between its two calls that only the index
 * closes.
 *
 * `recovered` is returned because the two branches are NOT interchangeable. A
 * recovered row already carries the WINNER's values, so a caller that needs its
 * own patch applied has to write it; a freshly created row already holds what
 * it asked for.
 *
 * `error` is what the create threw. With no `doc` beside it there was no winner,
 * so the create failed for some other reason.
 *
 * `overrideAccess` has no default ON PURPOSE. Some callers write in system
 * context and some write under the requester's own scope, and a default either
 * way would silently move one group's access boundary the day a caller forgets
 * the argument.
 *
 * `depth` is optional and has no default here, so Payload's own applies. A caller that
 * uses only the row's own fields passes 0, and no related record is loaded.
 *
 * There is no `file` parameter, which is why `faviconResolver.ts` still carries
 * its own copy of this shape: its create uploads a blob alongside the data.
 */
export const createOrRecoverFromRace = async <TSlug extends CollectionSlug>(
  payload: Payload,
  {
    collection,
    where,
    create,
    depth,
    overrideAccess,
    req,
    user,
  }: {
    collection: TSlug
    where: Where
    create: RequiredDataFromCollectionSlug<TSlug>
    depth?: number
    overrideAccess: boolean
    req?: PayloadRequest
    user?: User
  },
): Promise<{ doc: DataFromCollectionSlug<TSlug> | undefined; recovered: boolean; error?: unknown }> => {
  try {
    const doc = await payload.create({ collection, data: create, depth, overrideAccess, req, user })
    return { doc, recovered: false }
  } catch (error) {
    const again = await payload.find({ collection, where, limit: 1, depth, overrideAccess, req, user })
    return { doc: again.docs[0], recovered: true, error }
  }
}
