import { createHash } from 'node:crypto'

import type { Payload, PayloadRequest, Where } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { User } from '../payload-types'

import { duplicateItemError } from '../test/payloadErrors'
import { matchesWhere } from './__fixtures__/payloadStandIn'
import { addFeedForUser } from './feedActions'
import { fetchAndPersistFeed } from './pollFeeds'

// Which stored item an Atom entry is (riverbed#58). The feed is real XML through the real
// parser, and every assertion reads the rows that are left.
//
// WHAT THIS CANNOT OBSERVE. The rows live in an array, so the unique index, the atomic
// write of an id and two pollers at one moment are modelled here. `node scripts/gate-poll.mjs`
// covers an ordinary Atom feed read twice on a real Mongo. NO GATE COVERS THE REST. By hand:
// store a feed with the code at 2f07ad1, poll it with this code, and compare the row ids.

let body = ''
vi.mock('./feedFetcher', async (importOriginal) => {
  const real = await importOriginal<typeof import('./feedFetcher')>()
  const fetchImpl = async () => new Response(body, { status: 200, headers: { etag: '"new"' } })
  return {
    ...real,
    fetchFeed: (feed: Parameters<typeof real.fetchFeed>[0]) =>
      real.fetchFeed(feed, {
        fetchImpl: fetchImpl as unknown as typeof fetch,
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

const FEED = { id: 'f1', url: 'https://a.test/feed', canonicalUrl: 'https://a.test/feed', etag: '"old"' }
const day = (n: number) => `2026-07-${String(n).padStart(2, '0')}T00:00:00.000Z`
const link = (n: number | string) => `https://a.test/${n}`

const atom = (entries: Entry[], feedId = 'urn:feed') =>
  `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><id>${feedId}</id>${entries
    .map(
      (e) =>
        `<entry>${e.id === undefined ? '' : `<id>${e.id}</id>`}${e.title === undefined ? '' : `<title>${e.title}</title>`}` +
        `${e.link ? `<link href="${e.link}"/>` : ''}${e.date ? `<published>${e.date}</published>` : ''}</entry>`,
    )
    .join('')}</feed>`

/** A row as the code at 2f07ad1 wrote it: under its link, with no guid. */
const oldRow = (id: string, e: Entry): Row => ({
  id,
  feed: 'f1',
  guidHash: createHash('sha256').update(e.link ? `link:${e.link}` : `tp:${e.title ?? ''}|${e.date ?? ''}`).digest('hex'),
  url: e.link,
  title: e.title,
  publishedAt: e.date,
})

const mkDb = (rows: Row[] = []) => {
  const items = rows
  const feeds: Row[] = [{ ...FEED }]
  const writes: string[] = []
  const matching = (all: Row[], where: Where) =>
    all.filter((row) => matchesWhere({ ...row, _id: row.id } as never, where)).map((row) => ({ ...row }))
  const raw = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async ({ collection, where = {} }: { collection: string; where?: Where }) => ({
      docs: matching(collection === 'items' ? items : collection === 'feeds' ? feeds : [], where),
    }),
    create: async ({ collection, data }: { collection: string; data: Row }) => {
      if (collection !== 'items') {
        const doc = { id: 'new-feed', ...data }
        if (collection === 'feeds') feeds.push(doc)
        return doc
      }
      if (items.some((i) => i.feed === data.feed && i.guidHash === data.guidHash)) throw duplicateItemError()
      const doc = { id: `new-${items.length + 1}`, ...data }
      items.push(doc)
      writes.push(`create ${String(doc.id)}`)
      return doc
    },
    update: async ({ collection, id, data }: { collection: string; id: unknown; data: Row }) => {
      if (collection !== 'feeds') throw new Error(`unmodelled update: ${collection}`)
      Object.assign(feeds.find((f) => f.id === id)!, data)
    },
    db: {
      updateOne: async ({ collection, where, data }: { collection: string; where: Where; data: Row }) => {
        if (collection !== 'items') throw new Error(`unmodelled updateOne: ${collection}`)
        const found = matching(items, where)[0]
        if (!found) return null
        writes.push(`id for ${String(found.id)}`)
        return Object.assign(items.find((i) => i.id === found.id)!, data)
      },
    },
  }
  const poll = async (entries: Entry[], feedId?: string) => {
    body = atom(entries, feedId)
    writes.length = 0
    return (await fetchAndPersistFeed(raw as unknown as Payload, FEED, 'scheduled')).newItems
  }
  return { raw, items, feeds, writes, poll, titles: () => items.map((i) => i.title) }
}

beforeEach(() => {
  body = ''
})

describe('two Atom posts that share what they were told apart by', () => {
  it('are both stored when the link is the same and the ids differ', async () => {
    const db = mkDb()
    const feed = [
      { id: 'a', link: link(1), title: 'A', date: day(1) },
      { id: 'b', link: link(1), title: 'B', date: day(2) },
    ]

    expect(await db.poll(feed)).toBe(2)
    expect(db.titles()).toEqual(['A', 'B'])
    expect(await db.poll(feed)).toBe(0)
    expect(db.writes).toEqual([])
  })

  it('are both stored when neither has a link and the title and date are the same', async () => {
    const db = mkDb()

    await db.poll([
      { id: 'a', title: 'Same', date: day(1) },
      { id: 'b', title: 'Same', date: day(1) },
    ])

    expect(db.items.map((i) => i.guid)).toEqual(['a', 'b'])
  })

  it('are told apart when the first has left the feed, even under one title', async () => {
    const db = mkDb()
    const notice = (n: number) => ({ id: `n${n}`, link: link('status'), title: 'Maintenance', date: day(n) })
    await db.poll([notice(2), notice(1)])

    expect(await db.poll([notice(3), notice(2)])).toBe(1)
    expect(db.items.map((i) => i.guid)).toEqual(['n2', 'n1', 'n3'])
  })

  it('are both seeded when the feed is added', async () => {
    const db = mkDb()
    body = atom([
      { id: 'a', link: link(1), title: 'A', date: day(1) },
      { id: 'b', link: link(1), title: 'B', date: day(2) },
    ])

    const added = await addFeedForUser(
      db.raw as unknown as Payload,
      {} as PayloadRequest,
      { id: 'u' } as unknown as User,
      'https://new.test/feed',
    )

    expect(added.ok).toBe(true)
    expect(db.titles().sort()).toEqual(['A', 'B'])
    expect(db.feeds[1].etag).toBe('"new"')
  })
})

describe('an Atom post whose link changes', () => {
  it('is not stored again while its id stays the same', async () => {
    const db = mkDb()
    await db.poll([{ id: 'a', link: link('draft'), title: 'A', date: day(1) }])

    for (let poll = 0; poll < 2; poll++) {
      expect(await db.poll([{ id: 'a', link: link('final'), title: 'A', date: day(1) }])).toBe(0)
    }
    expect(db.items).toHaveLength(1)
  })
})

describe('an Atom post stored before its id was read', () => {
  const posts = [1, 2, 3].map((n) => ({ id: `tag:a,${n}`, link: link(n), title: `Post ${n}`, date: day(n) }))
  const stored = () => posts.map((p, i) => oldRow(`old-${i + 1}`, p))

  it('is recognised, keeps its row and its key, and gets its id once', async () => {
    const db = mkDb(stored())
    const before = structuredClone(db.items)

    expect(await db.poll(posts)).toBe(0)
    expect(db.items).toEqual(before.map((row, i) => ({ ...row, guid: posts[i].id })))

    expect(await db.poll(posts)).toBe(0)
    expect(db.writes).toEqual([])
  })

  it('is recognised in a Reddit listing', async () => {
    const reddit = [
      { id: 't3_1abcde', link: 'https://www.reddit.com/r/rust/comments/1abcde/a_post/', title: 'A post', date: '2026-07-01T09:30:00+00:00' },
      { id: 't3_1abcdf', link: 'https://www.reddit.com/r/rust/comments/1abcdf/another/', title: 'Another', date: '2026-07-01T10:30:00+00:00' },
    ]
    const db = mkDb(reddit.map((p, i) => oldRow(`old-${i + 1}`, p)))

    expect(await db.poll(reddit)).toBe(0)
    expect(db.items.map((i) => [i.id, i.guid])).toEqual([['old-1', 't3_1abcde'], ['old-2', 't3_1abcdf']])
  })

  it('stays as it is when it has left the feed, and is recognised when it returns', async () => {
    const db = mkDb(stored())
    const gone = structuredClone(db.items[0])

    await db.poll(posts.slice(1))
    expect(db.items[0]).toEqual(gone)

    expect(await db.poll(posts)).toBe(0)
    expect(db.items).toHaveLength(3)
  })

  it('goes to the entry with its title when several share its link', async () => {
    const db = mkDb([oldRow('old', { link: link(1), title: 'B', date: day(1) })])

    const shared = ['A', 'B', 'C'].map((title, i) => ({ id: title, link: link(1), title, date: day(i + 2) }))
    expect(await db.poll(shared)).toBe(2)
    expect(db.items.map((i) => [i.id, i.title, i.guid])).toEqual([['old', 'B', 'B'], ['new-2', 'A', 'A'], ['new-3', 'C', 'C']])
  })

  it('goes to the entry with its title and date when the titles repeat', async () => {
    const db = mkDb([oldRow('old', { link: link(1), title: 'Release', date: day(1) })])

    await db.poll([2, 1].map((n) => ({ id: `r${n}`, link: link(1), title: 'Release', date: day(n) })))

    expect(db.items.map((i) => [i.id, i.guid])).toEqual([['old', 'r1'], ['new-2', 'r2']])
  })

  it('hides no newer post when several share its link and it is none of them', async () => {
    const db = mkDb([oldRow('old', { link: link('changelog'), title: 'v1', date: day(1) })])
    const release = (n: number) => ({ id: `v${n}`, link: link('changelog'), title: `v${n}`, date: day(n) })

    expect(await db.poll([release(9), release(8)])).toBe(2)
    expect(await db.poll([release(10), release(9), release(8)])).toBe(1)
    expect(db.titles()).toEqual(['v1', 'v9', 'v8', 'v10'])
  })

  it('takes over its one entry when the title was edited meanwhile', async () => {
    const db = mkDb([oldRow('old', { link: link(1), title: 'Befor', date: day(1) })])

    expect(await db.poll([{ id: 'a', link: link(1), title: 'Before', date: day(2) }])).toBe(0)
    expect(db.items).toHaveLength(1)
  })

  // The one case that cannot be told: nothing stored names the post under its new link.
  it('is stored once more, and only once, when its link changed before its id was read', async () => {
    const db = mkDb([oldRow('old', posts[0])])
    const moved = [{ ...posts[0], link: link('moved') }]

    expect(await db.poll(moved)).toBe(1)
    expect(await db.poll(moved)).toBe(0)
  })
})

describe('an Atom feed whose ids cannot be trusted', () => {
  it.each([
    ['one id on every entry', (_n: number) => 'same'],
    ['one id on two entries', (n: number) => `id-${Math.min(n, 2)}`],
    ["the feed's own id", (_n: number) => 'urn:feed'],
    ['a blank id', (_n: number) => ' \n '],
  ])('still goes by link: %s', async (_label, idOf) => {
    const feed = [1, 2, 3].map((n) => ({ id: idOf(n), link: link(n), title: 'Daily', date: day(n) }))
    const db = mkDb()

    expect(await db.poll(feed)).toBe(3)
    expect(await db.poll(feed)).toBe(0)
    expect(db.writes).toEqual([])
    expect(await db.poll([{ id: idOf(4), link: link(4), title: 'Daily', date: day(4) }])).toBe(1)
  })

  it('stores each new post of a feed that shows one entry under one id', async () => {
    const db = mkDb()

    for (const n of [1, 2, 3]) {
      expect(await db.poll([{ id: 'same', link: link(n), title: `Post ${n}`, date: day(n) }])).toBe(1)
    }
  })

  it('stores nothing again when every fetch has new ids', async () => {
    let fetches = 0
    const feed = (dateOf: (n: number) => string) => {
      fetches += 1
      return [1, 2, 3].map((n) => ({ id: `${fetches}-${n}`, link: link(Math.max(n, 2)), title: `Post ${n}`, date: dateOf(n) }))
    }
    // Posts 1 and 2 share a link, and the first poll finds one row for both.
    const db = mkDb([oldRow('old-2', { link: link(2), title: 'Post 2', date: day(2) }), oldRow('old-3', { link: link(3), title: 'Post 3', date: day(3) })])

    expect(await db.poll(feed(day))).toBe(1)
    expect(await db.poll(feed(day))).toBe(0)
    // Such a feed often dates every entry with the moment of the fetch too.
    expect(await db.poll(feed(() => day(9)))).toBe(0)
    expect(db.writes).toEqual([])
    // An edited title is held by the date.
    expect(await db.poll(feed(day).map((e) => ({ ...e, title: `${e.title}, edited` })))).toBe(0)
  })

  it('stores only the new post of such a feed, when it shares a link and every date moved', async () => {
    let fetches = 0
    const feed = (posts: number[]) => {
      fetches += 1
      return posts.map((n) => ({ id: `${fetches}-${n}`, link: link('log'), title: `Post ${n}`, date: day(fetches) }))
    }
    const db = mkDb()
    await db.poll(feed([2, 1]))

    expect(await db.poll(feed([3, 2, 1]))).toBe(1)
    expect(await db.poll(feed([3, 2, 1]))).toBe(0)
  })

  it.each([
    ['its own link', link],
    ['one link', () => link('log')],
  ])('stores nothing again when a site moves to new ids once, and a new post follows: each on %s', async (_label, linkOf) => {
    const db = mkDb()
    const post = (n: number, scheme: string) => ({ id: `${scheme}-${n}`, link: linkOf(n), title: `Post ${n}`, date: day(n) })
    await db.poll([post(2, 'old'), post(1, 'old')])

    expect(await db.poll([post(2, 'new'), post(1, 'new')])).toBe(0)
    expect(await db.poll([post(3, 'new'), post(2, 'new'), post(1, 'new')])).toBe(1)
    expect(await db.poll([post(3, 'new'), post(2, 'new'), post(1, 'new')])).toBe(0)
  })
})

// Each fault leaves the old ETag in place, so the next poll gets the whole feed again.
describe('an Atom poll that is disturbed', () => {
  const shared = [
    { id: 'a', link: link(1), title: 'A', date: day(1) },
    { id: 'b', link: link(1), title: 'B', date: day(2) },
  ]

  it('stores the entries after an id that could not be written, and writes it next time', async () => {
    const db = mkDb([oldRow('old', shared[0])])
    const { updateOne } = db.raw.db
    db.raw.db.updateOne = async () => {
      throw new Error('connection reset')
    }

    expect(await db.poll([...shared, { id: 'c', link: link(3), title: 'C' }])).toBe(2)
    expect(db.feeds[0].etag).toBe('"old"')

    db.raw.db.updateOne = updateOne
    expect(await db.poll([...shared, { id: 'c', link: link(3), title: 'C' }])).toBe(0)
    expect(db.items.map((i) => i.guid)).toEqual(['a', 'b', 'c'])
    expect(db.feeds[0].etag).toBe('"new"')
  })

  it('loses no post when another poller stores one between the read and the write', async () => {
    const db = mkDb()
    const { find } = db.raw
    let reads = 0
    db.raw.find = async (args) => {
      const before = await find(args)
      reads += 1
      if (reads === 2) db.items.push({ ...oldRow('raced', shared[0]), guid: 'a' })
      return before
    }

    expect(await db.poll(shared)).toBe(0)
    expect(db.feeds[0].etag).toBe('"old"')

    expect(await db.poll(shared)).toBe(1)
    expect(db.items.map((i) => [i.id, i.guid])).toEqual([['raced', 'a'], ['new-2', 'b']])
  })

  it('stores nothing it cannot check when the read fails, and stores it next time', async () => {
    const db = mkDb([{ ...oldRow('old', shared[0]), guid: 'a' }])
    const { find } = db.raw
    db.raw.find = async () => {
      throw new Error('connection reset')
    }

    expect(await db.poll([{ ...shared[0], link: link('moved') }])).toBe(0)
    expect(db.feeds[0].etag).toBe('"old"')

    db.raw.find = find
    expect(await db.poll([{ ...shared[0], link: link('moved') }])).toBe(0)
    expect(db.items).toHaveLength(1)
  })
})
