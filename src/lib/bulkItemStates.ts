import type { Payload, PayloadRequest } from 'payload'

// The batch half of the item-states write path, used by POST /app-items/mark-all.
//
// `applyItemStateAction` is right for one item and wrong for a thousand: each
// call re-reads the item, looks the state row up, then writes it, and mark-all
// has already proven the first of those. Here the whole batch is authorized
// once and written as upserts in a few `bulkWrite` round trips.
//
// A bulk write goes to the Mongoose model, so it runs NO Payload access control
// and NO hooks. Both have to be true by construction instead:
//
//   * ACCESS TO THE ITEM. `markItemsRead` takes ids the caller has just read out
//     of `items` with `overrideAccess: false`. `restoreItemsUnread` takes ids
//     straight from a request body, so it authorizes them itself, first.
//   * OWNERSHIP OF THE ROW. Every filter and every insert names `user.id`, which
//     is what `ownerOnly` and `forceOwnUser` enforce on the Local API path. A
//     hook added to `ItemStates` later will not run here.
//
// Without a Mongoose model (the Postgres adapter, see `dbAdapterChoice.ts`) both
// functions fall back to `applyOne`, the single-item path, which authorizes each
// id on its own.

type BulkAction = 'read' | 'unread'

type BulkItemStateArgs = {
  payload: Payload
  req: PayloadRequest
  user: { id: string }
  itemIds: string[]
  /** The single-item write, used only when there is no Mongoose model. */
  applyOne: (itemId: string, action: BulkAction) => Promise<{ ok: boolean }>
}

type ItemStateModel = Payload['db']['collections'][string]

export const BULK_CHUNK = 500
export const FALLBACK_CHUNK = 25

const DUPLICATE_KEY = 11000

const chunksOf = <T>(all: T[], size: number): T[][] => {
  const chunks: T[][] = []
  for (let i = 0; i < all.length; i += size) chunks.push(all.slice(i, i + size))
  return chunks
}

const itemStateModel = (payload: Payload): ItemStateModel | null => {
  const model = payload.db?.collections?.['item-states']
  return typeof model?.bulkWrite === 'function' ? model : null
}

// Bounded fan-out, so a folder with 1000+ unread does not open 1000 writes.
const applyOneByOne = async ({ itemIds, applyOne }: BulkItemStateArgs, action: BulkAction): Promise<string[]> => {
  const done: string[] = []
  for (const chunk of chunksOf(itemIds, FALLBACK_CHUNK)) {
    const results = await Promise.all(chunk.map((id) => applyOne(id, action)))
    done.push(...chunk.filter((_, i) => results[i].ok))
  }
  return done
}

// The session of the request's open transaction, if it has one. Mirrors the
// adapter's own `getSession`, which the package does not export. `mark-all`
// opens no transaction and a single-node Mongo has none, so this is normally
// `undefined`.
const activeSession = async (payload: Payload, req: PayloadRequest) => {
  const transactionID = await req.transactionID
  if (!transactionID) return undefined
  const { sessions } = payload.db as unknown as {
    sessions?: Record<string, { inTransaction: () => boolean } | undefined>
  }
  const session = sessions?.[transactionID]
  return session?.inTransaction() ? session : undefined
}

// Which operations of an unordered batch failed, by index. `null` when the error
// does not say, which a dropped connection does not: the caller must then treat
// the outcome as unknown rather than as success.
const failedOperations = (error: unknown): { index: number; code?: number }[] | null => {
  const { writeErrors } = (error ?? {}) as { writeErrors?: unknown }
  const list = Array.isArray(writeErrors) ? writeErrors : writeErrors ? [writeErrors] : []
  return list.length > 0 ? (list as { index: number; code?: number }[]) : null
}

const bulkUpsert = async (
  model: ItemStateModel,
  { payload, req, user, itemIds }: BulkItemStateArgs,
  action: BulkAction,
): Promise<string[]> => {
  // The model's own ObjectId class. The app's direct `mongodb` dependency is a
  // different major from the driver inside Mongoose, and BSON refuses to
  // serialize an ObjectId from another major.
  const { ObjectId } = model.base.Types
  const session = await activeSession(payload, req)
  const userId = new ObjectId(user.id)
  const stamp = new Date()

  const write = async (ids: string[]) => {
    const operations = ids.map((id) => {
      const key = { user: userId, item: new ObjectId(id) }
      return {
        updateOne: {
          filter: key,
          update: {
            $set: { readAt: action === 'read' ? stamp : null, updatedAt: stamp },
            $setOnInsert: { ...key, createdAt: stamp },
          },
          upsert: true,
        },
      }
    })
    try {
      // `timestamps: false` for the reason the adapter passes it: both stamps are
      // set above, and Mongoose would otherwise write its own over them.
      await model.bulkWrite(operations as Parameters<ItemStateModel['bulkWrite']>[0], {
        ordered: false,
        timestamps: false,
        ...(session ? { session: session as never } : {}),
      })
      return { failed: new Set<string>(), collided: [] as string[] }
    } catch (error) {
      const failures = failedOperations(error)
      // Any error inside a transaction aborts all of it, so nothing "succeeded".
      if (!failures || session) throw error
      return {
        failed: new Set(failures.map(({ index }) => ids[index])),
        collided: failures.filter(({ code }) => code === DUPLICATE_KEY).map(({ index }) => ids[index]),
      }
    }
  }

  const done: string[] = []
  for (const chunk of chunksOf(itemIds, BULK_CHUNK)) {
    const { failed, collided } = await write(chunk)
    // Two upserts racing for one (user, item) row: the loser gets a duplicate
    // key, and the row it wanted now exists, so a second pass updates it. Same
    // recovery as `createOrRecoverFromRace` on the single-item path.
    if (collided.length > 0) {
      const retry = await write(collided)
      for (const id of collided) if (!retry.failed.has(id)) failed.delete(id)
    }
    if (failed.size > 0) {
      payload.logger.error({ msg: 'bulk item-state write failed for some items', action, failed: failed.size })
    }
    done.push(...chunk.filter((id) => !failed.has(id)))
  }
  return done
}

// The subset of `itemIds` the caller can read. Malformed ids are dropped before
// the query, duplicates collapse to one.
const readableItemIds = async ({ payload, req, itemIds }: BulkItemStateArgs): Promise<string[]> => {
  const wellFormed = itemIds.filter((id) => /^[0-9a-f]{24}$/i.test(id)).map((id) => id.toLowerCase())
  const readable: string[] = []
  for (const chunk of chunksOf([...new Set(wellFormed)], BULK_CHUNK)) {
    const found = await payload.find({
      collection: 'items',
      where: { id: { in: chunk } },
      depth: 0,
      pagination: false,
      select: {},
      overrideAccess: false,
      req,
    })
    readable.push(...found.docs.map((doc) => String(doc.id)))
  }
  return readable
}

/**
 * Mark a batch read and return the ids that were written.
 *
 * `itemIds` MUST already be proven readable by `user`: they come from an `items`
 * query run with `overrideAccess: false`. Never pass ids from a request here.
 */
export const markItemsRead = async (args: BulkItemStateArgs): Promise<string[]> => {
  const model = itemStateModel(args.payload)
  return model ? bulkUpsert(model, args, 'read') : applyOneByOne(args, 'read')
}

/**
 * Clear `readAt` on a batch and return the ids that were written. `itemIds` is
 * untrusted: ids the caller cannot read are dropped before anything is written.
 */
export const restoreItemsUnread = async (args: BulkItemStateArgs): Promise<string[]> => {
  const model = itemStateModel(args.payload)
  if (!model) return applyOneByOne(args, 'unread')
  return bulkUpsert(model, { ...args, itemIds: await readableItemIds(args) }, 'unread')
}
