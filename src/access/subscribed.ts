import type { Access, PayloadRequest } from 'payload'

import { isAdminUser } from './roles'

// Feeds and items are shared documents; a reader may only see the ones behind
// feeds they actively subscribe to. The subscription lookup is constrained to
// req.user.id and runs with overrideAccess: false per repo convention.
const subscribedFeedIds = async (req: PayloadRequest): Promise<string[]> => {
  if (!req.user) return []
  const subs = await req.payload.find({
    collection: 'subscriptions',
    where: { user: { equals: req.user.id } },
    depth: 0,
    pagination: false,
    select: { feed: true },
    overrideAccess: false,
    req,
  })
  return subs.docs.map((d) => String(typeof d.feed === 'object' && d.feed ? d.feed.id : d.feed))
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
