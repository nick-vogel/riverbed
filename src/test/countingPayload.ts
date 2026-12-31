import { randomUUID } from 'node:crypto'

import { buildConfig, createDatabaseAdapter, createPayloadRequest, getPayload, handleEndpoints } from 'payload'
import type { DatabaseAdapter, Payload, PayloadRequest, Where } from 'payload'

import { CaptureTemplates } from '../collections/CaptureTemplates'
import { Domains } from '../collections/Domains'
import { Feeds } from '../collections/Feeds'
import { Folders } from '../collections/Folders'
import { ItemStates } from '../collections/ItemStates'
import { Items } from '../collections/Items'
import { Saves } from '../collections/Saves'
import { Subscriptions } from '../collections/Subscriptions'
import { Users } from '../collections/Users'
import type { User } from '../payload-types'

import { evaluateWhere } from './evaluateWhere'

/**
 * The REAL Payload, with this app's real collections, over a database that is a set of
 * arrays. Access rules, hooks and relationship population all run, so a query that
 * loads a related record shows up in `commands` whichever option caused it.
 *
 * WHAT THIS CANNOT OBSERVE. The database adapter is a MODEL of the Mongo one. It
 * records one command per adapter call, and a `count` beside a paginated find, which is
 * what the Mongo adapter sends. It enforces no unique index, and it does not show the
 * queries of the sign-in. `rest()` calls Payload's `handleEndpoints` directly, so it does
 * not prove that the app mounts `/api` where the client asks for it, or how Mongo applies
 * a `select` to an update or a delete. `node scripts/gate-optimistic-mark.mjs`,
 * `gate-save.mjs`, `gate-poll.mjs`, `gate-kick-refresh.mjs`, `gate-outbox-doc.mjs` and
 * `gate-outbox-view.mjs` run the same writes against Mongo.
 */
type Row = Record<string, unknown> & { id: string }
export type Rows = Record<string, Row[]>

const pick = (row: Row, select?: object): Row => {
  const copy = structuredClone(row)
  if (!select) return copy
  return Object.fromEntries(Object.entries(copy).filter(([key]) => key === 'id' || key in select)) as Row
}

export const countingPayload = async (seed: Rows) => {
  const rows: Rows = structuredClone(seed)
  const commands: string[] = []
  /** Every `<collection>.<field>` a read handed back. */
  const loaded = new Set<string>()

  type Args = { collection: string; where?: Where; select?: object; limit?: number; pagination?: boolean; data?: object; id?: string }
  const matching = ({ collection, where, id }: Args) =>
    (rows[collection] ?? []).filter((row) => (id === undefined ? evaluateWhere(row, where ?? {}) : row.id === id))
  const read = (args: Args, row: Row) => {
    const out = pick(row, args.select)
    for (const field of Object.keys(out)) loaded.add(`${args.collection}.${field}`)
    return out
  }

  const adapter = {
    find: async (args: Args) => {
      commands.push(`find ${args.collection}`)
      if (args.limit && args.pagination !== false) commands.push(`count ${args.collection}`)
      const all = matching(args)
      const docs = all.slice(0, args.limit || undefined).map((row) => read(args, row))
      return { docs, totalDocs: all.length, limit: args.limit ?? 0, page: 1, totalPages: 1, pagingCounter: 1, hasNextPage: false, hasPrevPage: false }
    },
    findOne: async (args: Args) => {
      commands.push(`find ${args.collection}`)
      const row = matching(args)[0]
      return row ? read(args, row) : null
    },
    create: async ({ collection, data }: Args) => {
      commands.push(`insert ${collection}`)
      const row = { ...structuredClone(data), id: randomUUID() } as Row
      ;(rows[collection] ??= []).push(row)
      return structuredClone(row)
    },
    updateOne: async (args: Args) => {
      commands.push(`update ${args.collection}`)
      const row = matching(args)[0]
      return row ? structuredClone(Object.assign(row, structuredClone(args.data))) : null
    },
    deleteOne: async (args: Args) => {
      commands.push(`delete ${args.collection}`)
      const row = matching(args)[0]
      if (!row) return null
      rows[args.collection] = rows[args.collection].filter((other) => other !== row)
      return pick(row, args.select)
    },
    // Payload's document locks, which every update clears, and its version history.
    deleteMany: async ({ collection }: Args) => {
      commands.push(`delete ${collection}`)
    },
    createVersion: async ({ collectionSlug, parent, versionData }: { collectionSlug: string; parent: string; versionData: object }) => {
      commands.push(`insert ${collectionSlug} version`)
      return { id: randomUUID(), parent, version: structuredClone(versionData) }
    },
    findVersions: async ({ collection }: Args) => {
      commands.push(`find ${collection} version`)
      return { docs: [] }
    },
  }

  // One instance for each call, or `getPayload` hands every test the first one.
  const key = randomUUID()
  const payload = await getPayload({
    key,
    config: buildConfig({
      secret: 'counting-payload',
      telemetry: false,
      logger: { options: { level: 'silent' } },
      typescript: { autoGenerate: false },
      collections: [Users, Feeds, Domains, Folders, Subscriptions, Items, Saves, CaptureTemplates, ItemStates],
      db: {
        name: 'arrays',
        defaultIDType: 'text',
        init: ({ payload }: { payload: Payload }) =>
          createDatabaseAdapter({
            name: 'arrays',
            packageName: 'arrays',
            defaultIDType: 'text',
            payload,
            ...adapter,
          } as unknown as DatabaseAdapter),
      },
    }),
  })

  const as = (user: { id: string; role: string }): Promise<PayloadRequest> =>
    createPayloadRequest({ payload, user: { ...user, collection: 'users' } as unknown as User })

  /** A `fetch` that Payload's own REST routes answer, signed in as `user`. */
  const rest = (user: { id: string; role: string }): typeof fetch => {
    payload.authStrategies = [
      { name: 'test', authenticate: () => ({ user: { ...user, collection: 'users' } as unknown as User }) },
    ]
    return (input, init) =>
      handleEndpoints({
        config: payload.config,
        payloadInstanceCacheKey: key,
        request: new Request(new URL(String(input), 'http://localhost'), init),
      })
  }

  /** The reads of this app's own rows, without the ones Payload does for its version history. */
  const reads = () => commands.filter((command) => /^(find|count) \S+$/.test(command))

  return { payload, rows, commands, reads, loaded, as, rest }
}

/** Two readers. `follower` follows the feed that holds the one item, and `stranger` follows none. */
export const FOLLOWER = { id: 'follower', role: 'reader' }
export const STRANGER = { id: 'stranger', role: 'reader' }

export const oneItem = (): Rows => ({
  users: [
    { ...FOLLOWER, email: 'follower@example.com' },
    { ...STRANGER, email: 'stranger@example.com' },
  ],
  domains: [{ id: 'd1', domain: 'example.com', filename: 'example.ico' }],
  feeds: [
    { id: 'f1', title: 'Example Feed', url: 'https://example.com/rss', canonicalUrl: 'https://example.com/rss', domain: 'd1', consecutiveFailures: 0 },
  ],
  subscriptions: [{ id: 'sub1', user: 'follower', feed: 'f1' }],
  items: [
    {
      id: 'i1',
      feed: 'f1',
      guidHash: 'h1',
      title: 'An article',
      url: 'https://example.com/a',
      publishedAt: '2026-01-02T00:00:00.000Z',
      extractionStatus: 'ok',
      extractedHtml: '<p>Body text.</p>',
      extractedAt: '2026-01-02T00:00:00.000Z',
    },
  ],
  saves: [],
  'item-states': [],
  'capture-templates': [],
})
