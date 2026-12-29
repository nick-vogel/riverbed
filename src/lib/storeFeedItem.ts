import { en } from '@payloadcms/translations/languages/en'
import type { Payload } from 'payload'

import type { FetchResult } from './feedFetcher'

type FeedItem = NonNullable<FetchResult['items']>[number]
type FeedRef = { id: string | number; canonicalUrl: string }

// Bounds the `in` list of one read of the stored items. An ordinary feed fits in one.
const READ_CHUNK = 500

/**
 * Whether a refused create means "this feed already holds this item".
 *
 * Payload's Mongo adapter hides the driver's 11000: it throws a ValidationError
 * whose one entry carries this message and the FIRST field of the index, which for
 * the unique (feed, guidHash) index is `feed`. The message is checked as well as the
 * path, because an unusable feed id is refused on the same path. It is English
 * because the config names no other language.
 */
const isDuplicateItem = (err: unknown): boolean => {
  const { name, data } = (err ?? {}) as { name?: string; data?: { errors?: { message?: string; path?: string }[] } }
  const errors = data?.errors ?? []
  return (
    name === 'ValidationError' &&
    errors.length === 1 &&
    errors[0].path === 'feed' &&
    errors[0].message === en.translations.error.valueMustBeUnique
  )
}

/**
 * Store one feed item in system context.
 *
 * Never throws, so one bad item cannot stop the items after it. `failed` means the
 * item is NOT stored: the caller must then leave the feed's `etag` and
 * `lastModified` alone, or the next fetch answers 304 and the item is never offered
 * again.
 */
export const storeFeedItem = async (
  payload: Payload,
  feed: FeedRef,
  item: FeedItem,
  createdByJob?: string,
): Promise<'created' | 'duplicate' | 'failed'> => {
  try {
    await payload.create({
      collection: 'items',
      data: {
        feed: String(feed.id),
        guidHash: item.guidHash,
        guid: item.guid,
        url: item.url,
        title: item.title,
        author: item.author,
        summary: item.summary,
        publishedAt: item.publishedAt,
        extractionStatus: 'none',
        // Spread, never `createdByJob: createdByJob`: an untagged caller
        // must write no key at all, not an explicit undefined/null.
        ...(createdByJob ? { createdByJob } : {}),
      },
      overrideAccess: true,
    })
    return 'created'
  } catch (err) {
    if (isDuplicateItem(err)) return 'duplicate'
    const name = item.guid || item.url || item.title || item.guidHash
    payload.logger.error(`feed ${feed.canonicalUrl}: could not store item ${name} (${String(err)})`)
    return 'failed'
  }
}

/**
 * Store what a feed document holds and Riverbed does not, for the poll and for an add's seed.
 *
 * `allStored` is false when an item is missing. The caller must then leave the feed's
 * validators alone, so that the next poll reads the whole document again.
 */
export const storeFeedItems = async (
  payload: Payload,
  feed: FeedRef,
  items: FeedItem[],
  createdByJob?: string,
): Promise<{ newItems: number; allStored: boolean }> => {
  // AN OPTIMISATION, NEVER THE DEDUPE: this read skips a create that is certain to fail on
  // the unique (feed, guidHash) index, and `storeFeedItem` still catches one that lands after
  // the read. So a failed read is logged and not thrown: it costs some refused inserts, while
  // a throw would cost the feed its poll.
  const known = new Set<string>()
  try {
    const hashes = [...new Set(items.map((item) => item.guidHash))]
    for (let i = 0; i < hashes.length; i += READ_CHUNK) {
      const { docs } = await payload.find({
        collection: 'items',
        where: { and: [{ feed: { equals: String(feed.id) } }, { guidHash: { in: hashes.slice(i, i + READ_CHUNK) } }] },
        depth: 0,
        limit: 0,
        pagination: false,
        select: { guidHash: true },
        overrideAccess: true,
      })
      for (const doc of docs) known.add(doc.guidHash)
    }
  } catch (err) {
    payload.logger.warn(`feed ${feed.canonicalUrl}: could not read its stored items (${String(err)})`)
  }

  let newItems = 0
  let allStored = true
  for (const item of items) {
    if (known.has(item.guidHash)) continue
    // `duplicate`: it arrived after the read, or twice in this document.
    const outcome = await storeFeedItem(payload, feed, item, createdByJob)
    if (outcome === 'created') newItems += 1
    if (outcome === 'failed') allStored = false
  }
  return { newItems, allStored }
}
