import type { Access, PayloadRequest } from 'payload'

import { isAdminUser } from './roles'

// Feeds and items are shared documents; a reader may only see the ones behind
// feeds they actively subscribe to. The subscription lookup is constrained to
// req.user.id and runs with overrideAccess: false per repo convention.
const findSubscribedFeedIds = async (
  req: PayloadRequest,
  userId: string | number,
): Promise<string[]> => {
  const subs = await req.payload.find({
    collection: 'subscriptions',
    where: { user: { equals: userId } },
    depth: 0,
    pagination: false,
    select: { feed: true },
    overrideAccess: false,
    req,
  })
  return subs.docs.map((d) => String(typeof d.feed === 'object' && d.feed ? d.feed.id : d.feed))
}

const CONTEXT_KEY = 'subscribedFeedIds'

// One lookup per user per request. Access runs again for every find, count and
// populate a request makes, and each run used to repeat this query.
//
// Two things about where the cache lives are load-bearing:
//
//   * It is a Map under a STRING key, put on the context before the lookup
//     starts. Every Local API call replaces `req.context` with a shallow copy
//     (`createPayloadRequest`), and drops it altogether when it has no enumerable
//     string keys. The copies share this Map, so they share the answer.
//   * It holds the PROMISE, so parallel calls join the lookup in flight.
//
// The answer is fixed for the life of `req`. A request that writes a
// subscription and then reads that feed or its items through this access on the
// SAME `req` sees the list from before the write. No path does that today. The
// OPML import is the one that shares a `req` across several adds, and it reads
// feeds and items with `overrideAccess: true`.
const lookupsFor = (req: PayloadRequest): Map<string, Promise<string[]>> => {
  const existing = req.context?.[CONTEXT_KEY]
  if (existing instanceof Map) return existing as Map<string, Promise<string[]>>
  const lookups = new Map<string, Promise<string[]>>()
  // A new object rather than a write into the old one, which may be absent or frozen.
  req.context = { ...req.context, [CONTEXT_KEY]: lookups }
  return lookups
}

const subscribedFeedIds = async (req: PayloadRequest): Promise<string[]> => {
  if (!req.user) return []
  // Keyed by user, because `createPayloadRequest` can swap `req.user` on a live `req`.
  const key = String(req.user.id)
  const lookups = lookupsFor(req)
  const cached = lookups.get(key)
  if (cached) return cached
  const lookup = findSubscribedFeedIds(req, req.user.id).catch((err: unknown) => {
    // A failed lookup is not an answer, so the next call asks again.
    lookups.delete(key)
    throw err
  })
  lookups.set(key, lookup)
  return lookup
}

export const canReadFeed: Access = async ({ req }) => {
  if (!req.user) return false
  if (isAdminUser(req)) return true
  return { id: { in: await subscribedFeedIds(req) } }
}

export const canReadItem: Access = async ({ req }) => {
  if (!req.user) return false
  if (isAdminUser(req)) return true
  return { feed: { in: await subscribedFeedIds(req) } }
}
