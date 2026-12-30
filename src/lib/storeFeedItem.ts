import { en } from '@payloadcms/translations/languages/en'
import type { Payload } from 'payload'

import type { Item } from '../payload-types'

import type { FetchResult } from './feedFetcher'

type FeedItem = NonNullable<FetchResult['items']>[number]

/** The stored items of one feed, by hash. */
export type StoredItems = Map<string, Pick<Item, 'title' | 'publishedAt'>>

/**
 * Give each item the hash it is stored under.
 *
 * Atom entries with one link have one `guidHash`, and only one of them can be stored
 * under it: the entry the stored row was made from, or the first when there is no row.
 * The others go under `sharedLinkHash`. A row that no entry agrees with is an older post
 * that has left the feed, so then all of them do.
 */
export const settleSharedLinks = (items: FeedItem[], stored: StoredItems): FeedItem[] => {
  const owners = new Map<string, string>()
  for (const { guidHash, sharedLinkHash, title, publishedAt } of items) {
    if (!sharedLinkHash) continue
    const row = stored.get(guidHash)
    const sameTitle = row && (row.title ?? '') === (title ?? '')
    const sameDate = row && publishedAt && row.publishedAt === publishedAt
    // The title wins over the date, wherever the two entries stand in the document.
    if (sameTitle || (!owners.has(guidHash) && (!row || sameDate))) owners.set(guidHash, sharedLinkHash)
  }
  return items.map((item) =>
    item.sharedLinkHash && item.sharedLinkHash !== owners.get(item.guidHash)
      ? { ...item, guidHash: item.sharedLinkHash }
      : item,
  )
}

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
 * Store one feed item in system context, for the poll and for an add's seed.
 *
 * Never throws, so one bad item cannot stop the items after it. `failed` means the
 * item is NOT stored: the caller must then leave the feed's `etag` and
 * `lastModified` alone, or the next fetch answers 304 and the item is never offered
 * again.
 */
export const storeFeedItem = async (
  payload: Payload,
  feed: { id: string | number; canonicalUrl: string },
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
      depth: 0,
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
