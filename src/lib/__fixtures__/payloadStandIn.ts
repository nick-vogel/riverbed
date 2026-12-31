import { ObjectId } from 'mongodb'
import type { Payload, Where } from 'payload'

// An in-memory Payload for the reader's read path: documents go in, and every
// query the code under test builds is EVALUATED against them, so a clause that is
// present but wrong changes the answer instead of matching an expected shape.
//
// Ids are real `ObjectId`s and dates are real `Date`s in the store, and the
// aggregation compares by type the way Mongo does. A string id handed to
// `aggregate` therefore matches nothing here, as it would there.
//
// It is a MODEL. Each test file that uses it says what that leaves unproven.

type Doc = Record<string, unknown> & { _id: ObjectId }
export type Store = Record<string, Doc[]>

const RELATIONS: Record<string, string> = { item: 'items', feed: 'feeds', domain: 'domains', folder: 'folders' }

const plain = (value: unknown): unknown =>
  value instanceof ObjectId ? value.toHexString() : value instanceof Date ? value.toISOString() : value

// --- Payload `where` ------------------------------------------------------

export const matchesWhere = (doc: Doc, where: Where): boolean =>
  Object.entries(where).every(([key, condition]) => {
    if (key === 'and') return (condition as Where[]).every((w) => matchesWhere(doc, w))
    if (key === 'or') return (condition as Where[]).some((w) => matchesWhere(doc, w))
    const value = plain(doc[key === 'id' ? '_id' : key]) ?? null
    return Object.entries(condition as Record<string, unknown>).every(([op, operand]) => {
      switch (op) {
        case 'equals':
          return value === String(operand)
        case 'in':
          return (operand as unknown[]).map(String).includes(String(value))
        case 'not_in':
          return !(operand as unknown[]).map(String).includes(String(value))
        case 'exists':
          return (value !== null) === operand
        case 'greater_than_equal':
          return value !== null && String(value) >= String(operand)
        case 'less_than_equal':
          return value !== null && String(value) <= String(operand)
        default:
          throw new Error(`unmodelled where operator: ${op}`)
      }
    })
  })

// --- Mongo `$match` -------------------------------------------------------

const sameBson = (a: unknown, b: unknown): boolean => {
  if (a === null || a === undefined) return b === null
  if (a instanceof ObjectId) return b instanceof ObjectId && a.equals(b)
  if (a instanceof Date) return b instanceof Date && a.getTime() === b.getTime()
  return a === b
}

const matchesMongo = (doc: Doc, query: Record<string, unknown>): boolean =>
  Object.entries(query).every(([key, condition]) => {
    if (key === '$or') return (condition as Record<string, unknown>[]).some((q) => matchesMongo(doc, q))
    if (key.startsWith('$')) throw new Error(`unmodelled query operator: ${key}`)
    const value = doc[key]
    if (condition === null || condition instanceof ObjectId || typeof condition !== 'object') {
      return sameBson(value, condition)
    }
    return Object.entries(condition).every(([op, operand]) => {
      switch (op) {
        case '$in':
          return (operand as unknown[]).some((o) => sameBson(value, o))
        case '$nin':
          return !(operand as unknown[]).some((o) => sameBson(value, o))
        case '$ne':
          return !sameBson(value, operand)
        case '$exists':
          return (value !== undefined) === operand
        case '$gte':
          return value instanceof Date && operand instanceof Date && value >= operand
        default:
          throw new Error(`unmodelled query operator: ${op}`)
      }
    })
  })

const runPipeline = (docs: Doc[], pipeline: Record<string, unknown>[]): unknown[] => {
  const [match, group, ...rest] = pipeline
  if (!match?.$match || JSON.stringify(group) !== '{"$group":{"_id":"$feed","count":{"$sum":1}}}' || rest.length > 0) {
    throw new Error(`unmodelled pipeline: ${JSON.stringify(pipeline)}`)
  }
  const counts = new Map<string, { _id: unknown; count: number }>()
  for (const doc of docs.filter((d) => matchesMongo(d, match.$match as Record<string, unknown>))) {
    const row = counts.get(String(doc.feed)) ?? { _id: doc.feed, count: 0 }
    row.count += 1
    counts.set(String(doc.feed), row)
  }
  return [...counts.values()]
}

const project = (doc: Doc, projection: Record<string, 0 | 1>): Record<string, unknown> => {
  const { _id, ...fields } = projection
  if (_id === 1 && Object.keys(fields).length === 0) return { _id: doc._id }
  if (_id !== 0 || Object.values(fields).some((v) => v !== 1)) {
    throw new Error(`unmodelled projection: ${JSON.stringify(projection)}`)
  }
  return Object.fromEntries(Object.keys(fields).filter((f) => f in doc).map((f) => [f, doc[f]]))
}

/** A Mongo sort where every key is descending. Ids and dates only, so their text sorts as they do. */
const newestFirst = (order: Record<string, unknown>) => {
  const entries = Object.entries(order)
  if (entries.length === 0 || entries.some(([, dir]) => dir !== -1)) {
    throw new Error(`unmodelled sort: ${JSON.stringify(order)}`)
  }
  const fields = entries.map(([field]) => field)
  return (a: Doc, b: Doc) => {
    for (const f of fields) {
      const x = String(plain(a[f]) ?? '')
      const y = String(plain(b[f]) ?? '')
      if (x !== y) return x < y ? 1 : -1
    }
    return 0
  }
}

// --- the stand-in ---------------------------------------------------------

type FindArgs = {
  collection: string
  where?: Where
  select?: Record<string, true>
  populate?: Record<string, Record<string, true>>
  depth?: number
  limit?: number
  sort?: string | string[]
}

export const payloadStandIn = (store: Store, { mongo }: { mongo: boolean }) => {
  /** Every query, as `start:<label>` and `end:<label>`, in the order they ran. */
  const events: string[] = []
  /** Every `<collection>.<field>` a query handed back, populated documents included. */
  const loaded = new Set<string>()
  const stateItemsRead: string[] = []

  const timed = async <T>(label: string, run: () => T): Promise<T> => {
    events.push(`start:${label}`)
    // A real round trip yields. The cursor is the slowest query here, so code that
    // starts a list without waiting for it finishes in the wrong order.
    await new Promise((resolve) => setTimeout(resolve, label === 'cursor' ? 20 : 1))
    const result = run()
    events.push(`end:${label}`)
    return result
  }

  const read = (args: FindArgs, collection: string, doc: Doc, select: Record<string, true> | undefined, depth: number) => {
    const out: Record<string, unknown> = { id: doc._id.toHexString() }
    for (const [field, value] of Object.entries(doc)) {
      if (field === '_id' || (select && !select[field])) continue
      loaded.add(`${collection}.${field}`)
      const target = RELATIONS[field]
      const related = target && depth > 0 ? store[target]?.find((d) => sameBson(d._id, value)) : undefined
      out[field] = related ? read(args, target, related, args.populate?.[target], depth - 1) : plain(value)
    }
    return out
  }

  const compare = (sort: string | string[] | undefined) => (a: Doc, b: Doc) => {
    // Payload's Mongo adapter appends `-createdAt`, and a descending sort puts
    // null last.
    for (const key of [...[sort ?? []].flat(), '-createdAt']) {
      const descending = key.startsWith('-')
      const field = key.replace(/^-/, '')
      const [x, y] = [a, b].map((d) => String(plain(d[field === 'id' ? '_id' : field]) ?? ''))
      if (x !== y) return x < y === descending ? 1 : -1
    }
    return 0
  }

  const label = (args: FindArgs) =>
    args.collection === 'items' ? (args.limit === 1 ? 'cursor' : `list(${args.limit})`) : args.collection

  const payload = {
    find: (args: FindArgs) =>
      timed(label(args), () => {
        const docs = (store[args.collection] ?? [])
          .filter((d) => matchesWhere(d, args.where ?? {}))
          .sort(compare(args.sort))
          .slice(0, args.limit || undefined)
        return { docs: docs.map((d) => read(args, args.collection, d, args.select, args.depth ?? 2)) }
      }),
    count: (args: { collection: string; where: Where }) =>
      timed('count', () => ({
        totalDocs: (store[args.collection] ?? []).filter((d) => matchesWhere(d, args.where)).length,
      })),
    db: mongo
      ? {
          collections: {
            items: {
              base: { Types: { ObjectId } },
              find: (filter: Record<string, unknown>, projection: Record<string, 0 | 1>) => ({
                lean: () =>
                  timed('scope-ids', () =>
                    (store.items ?? []).filter((d) => matchesMongo(d, filter)).map((d) => project(d, projection)),
                  ),
              }),
              aggregate: (pipeline: Record<string, unknown>[]) =>
                timed('aggregate', () => runPipeline(store.items ?? [], pipeline)),
            },
            'item-states': {
              base: { Types: { ObjectId } },
              find: (filter: Record<string, unknown>, projection: Record<string, 0 | 1>) => ({
                sort: (order: Record<string, unknown>) => ({
                  limit: (limit: number) => ({
                    lean: () =>
                      timed(`newest-states(${limit})`, () =>
                        (store['item-states'] ?? [])
                          .filter((d) => matchesMongo(d, filter))
                          .sort(newestFirst(order))
                          .slice(0, limit)
                          .map((d) => project(d, projection)),
                      ),
                  }),
                }),
                lean: () =>
                  timed('item-states', () => {
                    const matched = (store['item-states'] ?? []).filter((d) => matchesMongo(d, filter))
                    stateItemsRead.push(...matched.map((d) => String(d.item)))
                    return matched.map((d) => project(d, projection))
                  }),
              }),
            },
          },
        }
      : {},
  }

  return {
    payload: payload as unknown as Payload,
    events,
    loaded,
    stateItemsRead,
    /** How many times each query ran. */
    ran: () => {
      const totals: Record<string, number> = {}
      for (const e of events) if (e.startsWith('start:')) totals[e.slice(6)] = (totals[e.slice(6)] ?? 0) + 1
      return totals
    },
  }
}
