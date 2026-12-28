import type { Payload } from 'payload'

/**
 * The Payload stand-in and feed fixtures the poll-cycle tests share. Each test
 * file keeps its own `vi.mock` blocks, because vitest hoists those per file.
 *
 * WHAT THIS CANNOT OBSERVE. It is a MODEL of the collections, not the
 * collections. It treats every seeded feed as due without reading the query, and
 * it merges a partial update the way this file says Mongo does.
 * `node scripts/gate-poll.mjs` runs real cycles and reads the feed docs back, for
 * plain feeds. No gate covers a 429 (`pollFeedsRateLimit.test.ts` has the manual
 * step), the Reddit slot, or a subscribed feed that is not due yet. By hand, run a
 * cycle over a due subreddit that answers 200, and see `nextDueAt` equal
 * `nextSlotOccurrence` for its id. Then clear its `feedFetchClaims` row, set
 * `nextDueAt` an hour ahead, run another, and see `lastPolledAt` stay put.
 */

type Doc = Record<string, unknown>

/**
 * A payload whose `update` MERGES into the stored feed, so an omitted key and a
 * key written as null end differently. `docs` is what a later cycle would load
 * and `updates` and `creates` are every write as it was made.
 */
export const mkCyclePayload = (feeds: Doc[]) => {
  const docs = feeds.map((f) => ({ ...f }))
  const updates: Array<{ collection: string; id: unknown; data: Doc }> = []
  const creates: Array<{ collection: string; data: Doc }> = []
  const payload = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async ({ collection }: { collection: string }) => {
      if (collection === 'subscriptions') return { docs: docs.map((d) => ({ feed: d.id })) }
      if (collection === 'feeds') return { docs: docs.map((d) => ({ ...d })) }
      return { docs: [] }
    },
    update: async (args: { collection: string; id: unknown; data: Doc }) => {
      updates.push(args)
      const doc = args.collection === 'feeds' && docs.find((d) => d.id === args.id)
      if (doc) Object.assign(doc, args.data)
      return { id: args.id }
    },
    create: async (args: { collection: string; data: Doc }) => {
      creates.push(args)
      return { id: 'x' }
    },
  } as unknown as Payload
  return { payload, docs, updates, creates }
}

/** The same stand-in over one stored feed, `f1` unless `stored` names another, for a direct `fetchAndPersistFeed` call. */
export const mkFeedPayload = (stored: Doc) => {
  const { payload, docs, updates } = mkCyclePayload([{ id: 'f1', ...stored }])
  return { payload, doc: docs[0], updates }
}

const feedAt = (id: string, url: string, extra: Doc): Doc => ({
  id,
  url,
  canonicalUrl: url,
  consecutiveFailures: 0,
  ...extra,
})

export const plainFeed = (id: string, extra: Doc = {}): Doc => feedAt(id, `https://example.com/${id}/rss`, extra)

export const redditFeed = (id: string, extra: Doc = {}): Doc =>
  feedAt(id, `https://www.reddit.com/r/${id}/top/.rss?t=day`, extra)
