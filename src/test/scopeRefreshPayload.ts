import type { Payload } from 'payload'

/**
 * The Payload stand-in the scope-refresh tests share: a fixed list of
 * subscription rows, and one feed per id.
 *
 * WHAT THIS CANNOT OBSERVE. It is a MODEL of the lookup, not the lookup. `find`
 * answers without reading the `where` and access control never runs.
 * `node scripts/gate-kick-refresh.mjs` kicks one shared feed through the real server
 * and checks the 403 for a feed the user does not hold. No gate covers folder scope
 * or the lookup's `user` clause yet: by hand, as one of two users with different
 * feeds, refresh a folder and then all feeds. `lastManualRefreshAt` must move first
 * only in that folder, and never on a feed that only the other user holds.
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
