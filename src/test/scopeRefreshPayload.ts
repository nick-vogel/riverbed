import type { Payload } from 'payload'

/**
 * The Payload stand-in the scope-refresh tests share: a fixed list of
 * subscription rows, and one feed per id.
 *
 * WHAT THIS CANNOT OBSERVE. It is a MODEL of the lookup, not the lookup. `find`
 * answers without reading the `where` and access control never runs.
 * `node scripts/gate-kick-refresh.mjs` is the covering step: it kicks a real scope
 * through the real server and reads which feeds were fetched.
 */
export const mkScopePayload = (
  subs: Array<{ feed: string; folder: string | null }>,
  feedById = (id: string) => ({ id, canonicalUrl: `${id}.invalid/f`, url: `https://${id}.invalid/f` }),
) =>
  ({
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async () => ({ docs: subs }),
    findByID: async ({ id }: { id: string }) => feedById(id),
  }) as unknown as Payload

/** `count` folderless subscriptions, `feed-0` upward. */
export const subscriptionRows = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ feed: `feed-${i}`, folder: null }))
