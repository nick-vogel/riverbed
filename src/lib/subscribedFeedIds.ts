import type { Payload } from 'payload'

import { relId } from './relId'

/** Every feed at least one user subscribes to, once each. System context, for background work. */
export const subscribedFeedIds = async (payload: Payload): Promise<string[]> => {
  const subs = await payload.find({
    collection: 'subscriptions',
    limit: 0,
    pagination: false,
    depth: 0,
    select: { feed: true },
    overrideAccess: true,
  })
  return [...new Set(subs.docs.map((d) => String(relId(d.feed))))]
}
