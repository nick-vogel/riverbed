import { en } from '@payloadcms/translations/languages/en'
import type { Payload, Where } from 'payload'

import type { Item } from '../payload-types'

import type { ParsedItem } from './feedFetcher'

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
  item: ParsedItem,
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

type Row = Pick<Item, 'id' | 'guidHash' | 'guid' | 'url' | 'title' | 'publishedAt'>

const append = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

const twinKey = (post: Pick<Row, 'title' | 'publishedAt'>) => `${post.publishedAt ?? ''} ${post.title ?? ''}`

/**
 * Which stored item each entry of one document is.
 *
 * An item keeps the key it always had: its guid, or else its link. An Atom id does not
 * replace that key, because every Atom item is stored under its link, and code from
 * before riverbed#58 still looks there. The id is kept in `guid` beside it, and it
 * decides in the two cases a link gets wrong: two posts with one link, and one post
 * whose link changed.
 */
const matcher = (items: ParsedItem[]) => {
  const idsInFeed = new Set(items.map((item) => item.idHash && item.guid))
  const sharing = new Map<string, ParsedItem[]>()
  for (const item of items) append(sharing, item.guidHash, item)

  const byHash = new Map<string, Row>()
  const byId = new Map<string, Row[]>()
  // The posts on one link, under the row's key and under its address. `inFeed` says that one
  // of them is in this document under the id it was stored with. The sets hold the others.
  const links = new Map<string, { inFeed: boolean; titles: Set<string>; dates: Set<string>; twins: Set<string> }>()

  /** A row this run wrote. It holds its key, and says nothing about whether ids hold still. */
  const put = (row: Row) => byHash.set(row.guidHash, row)

  /** A row that was there before. */
  const add = (row: Row) => {
    put(row)
    if (!row.guid) return
    append(byId, row.guid, row)
    for (const key of [row.guidHash, row.url]) {
      if (!key) continue
      const link = links.get(key) ?? { inFeed: false, titles: new Set(), dates: new Set(), twins: new Set() }
      links.set(key, link)
      if (idsInFeed.has(row.guid)) {
        link.inFeed = true
        continue
      }
      link.titles.add(row.title ?? '')
      if (row.publishedAt) link.dates.add(row.publishedAt)
      link.twins.add(twinKey(row))
    }
  }

  // The entry that a row from before riverbed#58 is, when several entries share its link.
  // None of them, if nothing but the link agrees: the row is then an older post that has left
  // the feed, and giving it to a newer one would hide the newer one for good.
  const heirs = new Map<Row, ParsedItem | undefined>()
  const heirOf = (row: Row): ParsedItem | undefined => {
    if (!heirs.has(row)) {
      const all = sharing.get(row.guidHash) ?? []
      const open = all.filter((item) => item.idHash && !byHash.has(item.idHash))
      heirs.set(
        row,
        open.find((item) => twinKey(item) === twinKey(row)) ??
          open.find((item) => item.title && item.title === row.title) ??
          open.find((item) => item.publishedAt && item.publishedAt === row.publishedAt) ??
          (all.length === 1 ? open[0] : undefined),
      )
    }
    return heirs.get(row)
  }

  /** `known`, `new`, or the row from before riverbed#58 that this entry is. */
  const match = (item: ParsedItem): 'known' | 'new' | Row => {
    const holder = byHash.get(item.guidHash)
    if (!item.idHash) return holder ? 'known' : 'new'
    // With both of its keys taken there is nowhere to put it.
    if (holder && byHash.has(item.idHash)) return 'known'

    // The same id, and one more thing that agrees. With nothing else in common it is a feed
    // that gives every post one id and shows one post at a time.
    const sameId = (row: Row) =>
      row.guidHash === item.guidHash ||
      (item.url && row.url === item.url) ||
      (item.title && row.title === item.title) ||
      (item.publishedAt && row.publishedAt === item.publishedAt)
    if (byId.get(item.guid!)?.some(sameId)) return 'known'

    if (holder && !holder.guid) return heirOf(holder) === item ? holder : 'new'

    // Another id on this link: another post, or a feed that gives a post a new id on every
    // fetch. Such a feed never shows an id it was stored with, so there the title or the date
    // is enough. Where one is still shown, both have to agree.
    const onLink = [item.guidHash, item.url].flatMap((key) => (key && links.get(key)) || [])
    if (onLink.some((link) => link.twins.has(twinKey(item)))) return 'known'
    if (onLink.some((link) => link.inFeed)) return 'new'
    const alike = onLink.some(
      (link) => link.titles.has(item.title ?? '') || (item.publishedAt && link.dates.has(item.publishedAt)),
    )
    return alike ? 'known' : 'new'
  }

  return { add, put, match, holds: (guidHash: string) => byHash.has(guidHash) }
}

/**
 * Store what a feed document holds and Riverbed does not, for the poll and for an add's seed.
 *
 * `allStored` is false when an item is missing or its place could not be checked. The
 * caller must then leave the feed's validators alone, so that the next poll reads the
 * whole document again.
 */
export const storeFeedItems = async (
  payload: Payload,
  feed: FeedRef,
  items: ParsedItem[],
  createdByJob?: string,
): Promise<{ newItems: number; allStored: boolean }> => {
  const { add, put, match, holds } = matcher(items)

  // For an item with no Atom id this read is AN OPTIMISATION, NEVER THE DEDUPE: it skips a
  // create that is certain to fail on the unique (feed, guidHash) index, and `storeFeedItem`
  // still catches one that lands after the read. So a failed read is logged and not thrown:
  // it costs some refused inserts, while a throw would cost the feed its poll.
  let readAll = true
  const read = async (clauses: Where[]) => {
    try {
      for (const clause of clauses) {
        const { docs } = await payload.find({
          collection: 'items',
          where: { and: [{ feed: { equals: String(feed.id) } }, clause] },
          depth: 0,
          limit: 0,
          pagination: false,
          select: { guidHash: true, guid: true, url: true, title: true, publishedAt: true },
          overrideAccess: true,
        })
        for (const doc of docs) if (!holds(doc.guidHash)) add(doc)
      }
    } catch (err) {
      readAll = false
      payload.logger.warn(`feed ${feed.canonicalUrl}: could not read its stored items (${String(err)})`)
    }
  }
  const chunksOf = <T>(all: T[]): T[][] =>
    Array.from({ length: Math.ceil(all.length / READ_CHUNK) }, (_, i) => all.slice(i * READ_CHUNK, (i + 1) * READ_CHUNK))

  const hashes = [...new Set(items.flatMap((item) => [item.guidHash, item.idHash ?? []].flat()))]
  await read(chunksOf(hashes).map((chunk) => ({ guidHash: { in: chunk } })))
  // No index covers this one, so Mongo walks the feed's items. It runs only for an Atom entry
  // that neither key finds: a new post, or a post whose link changed.
  const unseen = items.filter((item) => item.idHash && match(item) === 'new')
  await read(
    chunksOf(unseen).map((chunk): Where => {
      const urls = chunk.flatMap((item) => item.url ?? [])
      return { or: [{ guid: { in: chunk.map((item) => item.guid) } }, { url: { in: urls } }] }
    }),
  )

  let newItems = 0
  let allStored = true
  for (const item of items) {
    const found = match(item)
    if (found === 'known') continue

    if (found !== 'new') {
      // Straight to the database: one atomic write that touches nothing but the id, so it
      // cannot undo an article extraction that finishes at the same moment.
      const updated = await payload.db
        .updateOne({
          collection: 'items',
          where: { and: [{ id: { equals: found.id } }, { guid: { exists: false } }] },
          data: { guid: item.guid },
        })
        .catch((err: unknown) => {
          payload.logger.error(`feed ${feed.canonicalUrl}: could not write the id of item ${found.id} (${String(err)})`)
          return null
        })
      if (updated) put({ ...found, guid: item.guid })
      else allStored = false
      continue
    }

    if (item.idHash && !readAll) {
      allStored = false
      continue
    }
    const guidHash = item.idHash && holds(item.guidHash) ? item.idHash : item.guidHash
    const outcome = await storeFeedItem(payload, feed, { ...item, guidHash }, createdByJob)
    if (outcome === 'created') newItems += 1
    if (outcome === 'created' && item.idHash) put({ ...item, id: '', guidHash })
    // `duplicate`: it arrived after the read, or twice in this document. With an Atom id the
    // row that arrived can be another post on the same link, so the next poll looks again.
    if (outcome === 'failed' || (outcome === 'duplicate' && item.idHash)) allStored = false
  }
  return { newItems, allStored }
}
