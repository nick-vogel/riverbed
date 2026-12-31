import type { Payload, Where } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { evaluateWhere } from '../test/evaluateWhere'
import { runOpmlImport } from './opml'

// riverbed#113: an import subscribes to every feed first, then looks up the icons,
// and only then says it is done. The add and the icon resolver run for real here, and
// only the network is stubbed.
//
// WHAT THIS CANNOT OBSERVE. The store is a MODEL of Payload over Mongo. It refuses a
// second icon record for one site, as the unique index does, but it writes no file and
// cannot show what Payload does with the file of a refused record. No gate covers that:
// `gate-opml.mjs` runs an import against a real Mongo, but its feeds are on loopback,
// which has no icon. By hand: import two feeds of one public site that are on two host
// names, and see one `domains` row, one file in `public/favicons` and both feeds linked.

const fetchBinary = vi.fn()

vi.mock('./feedFetcher', () => ({
  FAVICON_TIMEOUT_MS: 3_000,
  fetchFeed: async ({ url }: { url: string }) => ({
    status: 200,
    notModified: false,
    items: [],
    feedTitle: url,
    siteUrl: new URL(url).origin,
  }),
  fetchBinary: (...args: unknown[]) => fetchBinary(...args),
  fetchPageHtml: async () => ({ error: 'no page' }),
}))
vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('payload')>()),
  createPayloadRequest: async () => ({}),
}))

type Doc = Record<string, unknown>

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))
const hostOf = (url: unknown) => new URL(String(url)).hostname

/** An import of one feed per host, each one in the folder `News`. */
const mkImport = (hosts: string[]) => {
  /** What happened, in order: `subscribe`, `file`, `ask <host>` and `done`. */
  const timeline: string[] = []
  const rows: Record<string, Doc[]> = {
    'opml-imports': [
      {
        id: 'i1',
        user: 'u1',
        status: 'queued',
        opml: `<opml><body><outline text="News">${hosts.map((h) => `<outline xmlUrl="https://${h}/rss"/>`).join('')}</outline></body></opml>`,
      },
    ],
    users: [{ id: 'u1' }],
    feeds: [],
    items: [],
    folders: [],
    subscriptions: [],
    domains: [],
  }
  const state = { failListing: false, unreadable: '' }
  const payload = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async ({ collection, where = {} }: { collection: string; where?: Where }) => {
      // The one read of many feeds at once. An add looks a feed up by its address.
      if (collection === 'feeds' && where.and && state.failListing) throw new Error('connection reset')
      return { docs: rows[collection].filter((d) => evaluateWhere(d, where)).map((d) => ({ ...d })) }
    },
    findByID: async ({ collection, id }: { collection: string; id: string }) => {
      const doc = rows[collection].find((d) => d.id === id)!
      if (collection === 'feeds' && hostOf(doc.url) === state.unreadable) throw new Error('connection reset')
      return { ...doc }
    },
    create: async ({ collection, data }: { collection: string; data: Doc }) => {
      if (collection === 'domains' && rows.domains.some((d) => d.domain === data.domain)) throw new Error('E11000')
      const doc = { id: `${collection}-${rows[collection].length}`, ...data }
      rows[collection].push(doc)
      if (collection === 'subscriptions') timeline.push('subscribe')
      return { ...doc }
    },
    update: async ({ collection, id, data }: { collection: string; id: string; data: Doc }) => {
      if (collection === 'subscriptions') timeline.push('file')
      if (data.status === 'done') timeline.push('done')
      return Object.assign(rows[collection].find((d) => d.id === id)!, data)
    },
  } as unknown as Payload
  const feedOn = (host: string) => rows.feeds.find((f) => hostOf(f.url) === host)
  return { payload, rows, state, timeline, importDoc: rows['opml-imports'][0], feedOn }
}

let answer: (url: string) => Promise<unknown>
beforeEach(() => {
  answer = async (url) => ({ buffer: PNG, finalUrl: url })
  fetchBinary.mockReset()
})

/** Run the import with each icon request on its timeline. */
const run = async (db: ReturnType<typeof mkImport>) => {
  fetchBinary.mockImplementation(async (url: string) => {
    db.timeline.push(`ask ${hostOf(url)}`)
    await tick()
    return answer(url)
  })
  await runOpmlImport(db.payload, 'i1')
}

describe('an import looks up its icons after its last subscription and before `done`', () => {
  // More feeds than the pool holds, so the last one starts after the first has finished.
  const hosts = Array.from({ length: 8 }, (_, i) => `s${i}.example`)

  it.each([
    ['are all found', async (url: string) => ({ buffer: PNG, finalUrl: url }), 8],
    ['are all missing', async () => ({ finalUrl: '' }), 0],
    [
      'all throw',
      async () => {
        throw new Error('broken site')
      },
      0,
    ],
  ])('when they %s', async (_name, reply, withIcon) => {
    const db = mkImport(hosts)
    answer = reply

    await run(db)

    const written = db.timeline.slice(0, 16)
    expect(written.filter((e) => e === 'subscribe')).toHaveLength(8)
    expect(written.filter((e) => e === 'file')).toHaveLength(8)
    expect(db.timeline.slice(16, -1).sort()).toEqual(hosts.map((h) => `ask ${h}`))
    expect(db.timeline.at(-1)).toBe('done')

    expect(db.rows.feeds.filter((f) => f.domain)).toHaveLength(withIcon)
    expect(db.importDoc).toMatchObject({ status: 'done', created: 8, reused: 0, skipped: 0 })
    // The poll's next cycle repairs a missing icon, so the one-day wait must not start here.
    expect(db.rows.feeds.filter((f) => f.faviconTriedAt)).toEqual([])
  })

  it('and still asks for the others when one feed cannot be read back', async () => {
    const db = mkImport(hosts)
    db.state.unreadable = 's0.example'

    await run(db)

    expect(db.timeline.slice(16, -1).sort()).toEqual(hosts.slice(1).map((h) => `ask ${h}`))
    expect(db.importDoc).toMatchObject({ status: 'done', created: 8, skipped: 0 })
  })

  it('and still finishes when none of the feeds can be read back', async () => {
    const db = mkImport(hosts)
    db.state.failListing = true

    await run(db)

    expect(db.timeline.slice(16)).toEqual(['done'])
    expect(db.importDoc).toMatchObject({ status: 'done', created: 8, skipped: 0 })
  })
})

describe('the icon pass', () => {
  it('asks a site once for all its host names, and links every feed on it', async () => {
    const hosts = ['www.one.example', 'feeds.one.example', 'www.two.example', 'feeds.two.example']
    const db = mkImport(hosts)

    await run(db)

    expect(db.timeline.filter((e) => e.startsWith('ask'))).toHaveLength(2)
    expect(db.rows.domains.map((d) => d.domain).sort()).toEqual(['one.example', 'two.example'])
    for (const host of hosts) expect(db.feedOn(host)!.domain, host).toBeTruthy()
  })

  it('leaves out a feed that got an icon while it waited for its turn', async () => {
    const hosts = Array.from({ length: 8 }, (_, i) => `s${i}.example`)
    const db = mkImport(hosts)
    // The poll's backfill, on the last feed, while the first six are being asked.
    answer = async (url) => {
      const last = db.feedOn('s7.example')
      if (last && !last.domain) last.domain = 'from-the-poll'
      return { buffer: PNG, finalUrl: url }
    }

    await run(db)

    expect(db.timeline).toContain('ask s6.example')
    expect(db.timeline).not.toContain('ask s7.example')
    expect(db.feedOn('s7.example')!.domain).toBe('from-the-poll')
  })
})
