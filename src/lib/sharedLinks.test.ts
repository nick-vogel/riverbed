import { createHash } from 'node:crypto'

import type { Payload, PayloadRequest, Where } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { User } from '../payload-types'

import { duplicateItemError } from '../test/payloadErrors'
import { matchesWhere } from './__fixtures__/payloadStandIn'
import { addFeedForUser } from './feedActions'
import { fetchAndPersistFeed } from './pollFeeds'

// Atom posts that share a link (riverbed#58). Real XML goes through the real parser, and
// each assertion reads the rows that are left.
//
// WHAT THIS CANNOT OBSERVE. The rows live in an array, so the unique index, the per-feed
// claim and two pollers at one moment are only modelled. `node scripts/gate-poll.mjs` reads
// an ordinary feed twice on a real Mongo. NO GATE COVERS A SHARED LINK. By hand: store a
// changelog with one link for every entry, poll it a few times, and count its rows.

let body = ''
vi.mock('./feedFetcher', async (importOriginal) => {
  const real = await importOriginal<typeof import('./feedFetcher')>()
  return {
    ...real,
    fetchFeed: (feed: Parameters<typeof real.fetchFeed>[0]) =>
      real.fetchFeed(feed, {
        fetchImpl: async () => new Response(body, { status: 200, headers: { etag: '"new"', 'last-modified': 'new' } }),
        lookup: async () => ({ address: '93.184.216.34' }),
        now: () => Date.now(),
        sleep: async () => {},
      }),
  }
})
vi.mock('./feedClaim', () => ({ claimFeedForFetch: async () => true }))
vi.mock('./faviconResolver', () => ({ resolveFeedFavicon: async () => {} }))

type Row = Record<string, unknown>
type Entry = { id?: string; link?: string; title?: string; date?: string }

const FEED = { id: 'f1', url: 'https://a.test/feed', canonicalUrl: 'https://a.test/feed', etag: '"old"', lastModified: 'old' }
const LOG = 'https://a.test/changelog'
const day = (n: number) => `2026-07-${String(n).padStart(2, '0')}T00:00:00.000Z`
/** One changelog entry: its own title and date, and the link they all share. */
const entry = (title: string, n: number, rest: Entry = {}): Entry => ({ id: `urn:${title}`, link: LOG, title, date: day(n), ...rest })
const [A, B, C, D] = [entry('A', 1), entry('B', 2), entry('C', 3), entry('D', 4)]

const atom = (entries: Entry[]) =>
  `<feed xmlns="http://www.w3.org/2005/Atom"><title>Log</title><id>urn:feed</id>${entries
    .map(
      (e) =>
        `<entry>${e.id ? `<id>${e.id}</id>` : ''}${e.title ? `<title>${e.title}</title>` : ''}` +
        `${e.link ? `<link href="${e.link}"/>` : ''}${e.date ? `<published>${e.date}</published>` : ''}</entry>`,
    )
    .join('')}</feed>`

/** A row as the code at 2f07ad1 wrote it. */
const oldRow = (e: Entry): Row => ({
  feed: 'f1',
  guidHash: createHash('sha256').update(`link:${e.link}`).digest('hex'),
  url: e.link,
  title: e.title,
  publishedAt: e.date,
})

const mkDb = (items: Row[] = []) => {
  const feeds: Row[] = [{ ...FEED }]
  const refused: string[] = []
  const raw = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async ({ collection, where = {}, select }: { collection: string; where?: Where; select?: Row }) => ({
      docs: (collection === 'items' ? items : collection === 'feeds' ? feeds : [])
        .filter((row) => matchesWhere({ ...row, _id: row.id } as never, where))
        .map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !select || key === 'id' || select[key]))),
    }),
    create: async ({ collection, data }: { collection: string; data: Row }) => {
      const rows = collection === 'items' ? items : collection === 'feeds' ? feeds : []
      if (collection === 'items' && items.some((i) => i.feed === data.feed && i.guidHash === data.guidHash)) {
        refused.push(String(data.title))
        throw duplicateItemError()
      }
      const doc = { id: `${collection}-${rows.length + 1}`, ...data }
      rows.push(doc)
      return doc
    },
    update: async ({ collection, id, data }: { collection: string; id: unknown; data: Row }) => {
      if (collection !== 'feeds') throw new Error(`unmodelled update: ${collection}`)
      Object.assign(feeds.find((f) => f.id === id)!, data)
    },
  }
  const refresh = async (feed: Row, source: 'scheduled' | 'manual' = 'scheduled') =>
    (await fetchAndPersistFeed(raw as unknown as Payload, feed as typeof FEED, source)).newItems
  return {
    raw,
    items,
    feeds,
    refused,
    refresh,
    poll: (entries: Entry[]) => {
      body = atom(entries)
      return refresh(feeds[0])
    },
    add: async (entries: Entry[]) => {
      body = atom(entries)
      const added = await addFeedForUser(raw as unknown as Payload, {} as PayloadRequest, { id: 'u' } as unknown as User, 'https://new.test/feed', 10)
      expect(added.ok).toBe(true)
      return feeds[1]
    },
    titles: () => items.map((i) => i.title),
  }
}

beforeEach(() => {
  body = ''
})

describe('a changelog where every entry has one link', () => {
  it('stores each entry once, however often it is polled', async () => {
    const db = mkDb()

    expect([await db.poll([B, A]), await db.poll([B, A]), await db.poll([B, A]), await db.poll([B, A])]).toEqual([2, 0, 0, 0])
    expect(db.titles()).toEqual(['B', 'A'])
    expect(db.refused).toEqual([])
  })

  it('stores nothing again when the order changes', async () => {
    const db = mkDb()

    expect([await db.poll([C, B, A]), await db.poll([A, B, C]), await db.poll([B, A, C])]).toEqual([3, 0, 0])
  })

  it('stores nothing again when entries leave, the owner of the link included', async () => {
    const db = mkDb()

    expect([await db.poll([C, B, A]), await db.poll([C, B]), await db.poll([B, A]), await db.poll([A])]).toEqual([3, 0, 0, 0])
  })

  it('stores only the new entry when one arrives, while the oldest leaves', async () => {
    const db = mkDb()

    expect([await db.poll([B, A]), await db.poll([C, B]), await db.poll([D, C]), await db.poll([D, C])]).toEqual([2, 1, 1, 0])
    expect(db.titles()).toEqual(['B', 'A', 'C', 'D'])
  })

  it('stores the second entry when it arrives on a link that one entry had', async () => {
    const db = mkDb()

    expect([await db.poll([A]), await db.poll([B, A]), await db.poll([B, A])]).toEqual([1, 1, 0])
    expect(db.titles()).toEqual(['A', 'B'])
  })

  it('stores nothing again when every id changes on every fetch', async () => {
    const db = mkDb()
    const fetched = (n: number) => [B, A].map((e) => ({ ...e, id: `urn:${n}:${e.title}` }))

    expect([await db.poll(fetched(1)), await db.poll(fetched(2)), await db.poll(fetched(3))]).toEqual([2, 0, 0])
  })

  it('stores thousands of entries once', async () => {
    const db = mkDb()
    const many = Array.from({ length: 2_000 }, (_, n) => entry(`T${n}`, 1))

    expect([await db.poll(many), await db.poll([...many].reverse())]).toEqual([2_000, 0])
  })
})

describe('an item stored before this change', () => {
  it('keeps its row, and the post that was lost appears once', async () => {
    const db = mkDb([oldRow(B)])

    expect([await db.poll([C, B, A]), await db.poll([C, B, A])]).toEqual([2, 0])
    expect(db.titles()).toEqual(['B', 'C', 'A'])
  })

  it('is found by its date when its title was edited', async () => {
    const db = mkDb([oldRow(A)])

    expect([await db.poll([B, entry('A, edited', 1)]), await db.poll([B, entry('A, edited', 1)])]).toEqual([1, 0])
    expect(db.titles()).toEqual(['A', 'B'])
  })

  it('hides none of the entries when its own post has left the feed', async () => {
    const db = mkDb([oldRow(A)])

    expect([await db.poll([C, B]), await db.poll([B, C])]).toEqual([2, 0])
    expect(db.titles()).toEqual(['A', 'C', 'B'])
  })

  it('goes to the entry with its title before one with its date', async () => {
    const db = mkDb([oldRow(A)])

    expect([await db.poll([entry('B', 1), A]), await db.poll([entry('B', 1), A])]).toEqual([1, 0])
    expect(db.titles()).toEqual(['A', 'B'])
  })

  it('takes no entry for its own only because neither has a date', async () => {
    const db = mkDb([oldRow({ link: LOG, title: 'A' })])

    await db.poll([entry('C', 3, { date: undefined }), entry('B', 2, { date: undefined })])

    expect(db.titles()).toEqual(['A', 'C', 'B'])
  })
})

describe('an edited title on a shared link', () => {
  it('costs no copy for the owner of the link while its date stays', async () => {
    const db = mkDb()
    const edited = [entry('B, edited', 2), A]

    expect([await db.poll([B, A]), await db.poll(edited), await db.poll(edited)]).toEqual([2, 0, 0])
  })

  it('costs one copy for the owner when its date changes too', async () => {
    const db = mkDb()
    const edited = [entry('B, edited', 9), A]

    expect([await db.poll([B, A]), await db.poll(edited), await db.poll(edited)]).toEqual([2, 1, 0])
  })

  it('costs one copy for any other entry', async () => {
    const db = mkDb()
    const edited = [B, entry('A, edited', 1)]

    expect([await db.poll([B, A]), await db.poll(edited), await db.poll(edited)]).toEqual([2, 1, 0])
    expect(db.titles()).toEqual(['B', 'A', 'A, edited'])
  })
})

describe('what stays as it was', () => {
  it.each<[string, Entry[], number]>([
    ['one title and one link twice', [A, { ...A, date: day(5) }], 1],
    ['one link and no titles', [{ link: LOG, date: day(1) }, { link: LOG, date: day(2) }], 1],
    ['no link, one title and one date', [{ id: '1', title: 'A', date: day(1) }, { id: '2', title: 'A', date: day(1) }], 1],
    ['no link, one title and two dates', [{ title: 'A', date: day(1) }, { title: 'A', date: day(2) }], 2],
  ])('%s', async (_label, entries, count) => {
    const db = mkDb()

    expect([await db.poll(entries), await db.poll(entries)]).toEqual([count, 0])
  })

  it('one title twice, on a link whose stored post has another title', async () => {
    const db = mkDb([oldRow(B)])

    expect(await db.poll([A, A])).toBe(0)
  })

  it('one title twice beside another title on the same link', async () => {
    const db = mkDb()

    expect([await db.poll([B, A, B, A]), await db.poll([A, B, A, B])]).toEqual([2, 0])
  })

  it('an edited title on a link of its own', async () => {
    const db = mkDb()

    expect([await db.poll([A]), await db.poll([entry('A, edited', 9)])]).toEqual([1, 0])
  })

  it('RSS items that share a link', async () => {
    const db = mkDb()
    body = `<rss version="2.0"><channel><title>R</title>${['A', 'B'].map((t) => `<item><title>${t}</title><link>${LOG}</link></item>`).join('')}</channel></rss>`

    expect(await db.refresh(db.feeds[0])).toBe(1)
    expect(db.titles()).toEqual(['A'])
  })
})

describe('a new feed', () => {
  it('gives each seeded entry the hash that a later poll gives it', async () => {
    const db = mkDb()
    // Oldest first, and longer than the seed: the first entry of the document is not seeded.
    const all = Array.from({ length: 12 }, (_, n) => entry(`E${n + 1}`, n + 1))
    const feed = await db.add(all)
    expect(db.titles()).toEqual(all.slice(2).reverse().map((e) => e.title))

    // The first poll finds the order changed and stores only the two that were not seeded.
    body = atom([...all].reverse())
    expect([await db.refresh(feed), await db.refresh(feed)]).toEqual([2, 0])
  })

  it('stores nothing again when only a seeded entry is left on the link', async () => {
    const db = mkDb()
    const all = Array.from({ length: 12 }, (_, n) => entry(`E${n + 1}`, n + 1))
    const feed = await db.add(all)

    body = atom([all[5]])
    expect(await db.refresh(feed)).toBe(0)
  })
})

describe('when the poll cannot be sure what is stored', () => {
  it('stores no entry on a shared link, keeps the old validators, and settles it next time', async () => {
    const db = mkDb([oldRow(A)])
    const own = entry('Own', 5, { link: 'https://a.test/own' })
    const { find } = db.raw
    db.raw.find = async () => {
      throw new Error('connection reset')
    }

    expect(await db.poll([own, B, A])).toBe(1)
    expect(db.titles()).toEqual(['A', 'Own'])
    expect(db.feeds[0]).toMatchObject({ etag: '"old"', lastModified: 'old' })

    db.raw.find = find
    expect(await db.poll([own, B, A])).toBe(1)
    expect(db.titles()).toEqual(['A', 'Own', 'B'])
    expect(db.feeds[0]).toMatchObject({ etag: '"new"', lastModified: 'new' })
  })

  it('stores each entry once when a poll and a refresh by hand overlap', async () => {
    const db = mkDb()
    body = atom([C, B, A])
    // Both read the stored rows before either writes.
    let waiting = 0
    let release = () => {}
    const bothRead = new Promise<void>((resolve) => (release = resolve))
    const { find } = db.raw
    db.raw.find = async (args) => {
      const before = await find(args)
      if (++waiting === 2) release()
      await bothRead
      return before
    }

    const added = await Promise.all([db.refresh(db.feeds[0], 'scheduled'), db.refresh(db.feeds[0], 'manual')])

    expect(added[0] + added[1]).toBe(3)
    expect(db.titles().sort()).toEqual(['A', 'B', 'C'])
  })
})
