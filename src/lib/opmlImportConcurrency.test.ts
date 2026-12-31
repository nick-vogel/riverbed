import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { addFeedForUser } from './feedActions'
import { FEED_URL_MAX } from './feedUrlLimit'
import * as hostPool from './hostPool'
import { OPML_IMPORT_CONCURRENCY, runOpmlImport } from './opml'

// An import adds feeds on different hosts at once, never two on one host, and
// what it reports and files must not depend on which add finishes first.
//
// WHAT THIS CANNOT OBSERVE. The payload double models the unique (user, name)
// folder index, not Mongo's. `scripts/gate-opml.mjs` is the end-to-end proof.

vi.mock('./feedActions', () => ({ addFeedForUser: vi.fn() }))
vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('payload')>()),
  createPayloadRequest: async () => ({}),
}))

type Row = Record<string, unknown>
const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

let active: string[] = []
let samples: string[][] = []
let reqs: unknown[] = []
let delayFor: (url: string) => number = () => 15

const peak = (match: (url: string) => boolean = () => true) =>
  Math.max(...samples.map((urls) => urls.filter(match).length))

const outline = (url: string, folder?: string) =>
  folder ? `<outline text="${folder}"><outline xmlUrl="${url}"/></outline>` : `<outline xmlUrl="${url}"/>`

const mkPayload = (outlines: string[]) => {
  const importDoc: Row = { id: 'i1', user: 'u1', status: 'queued', opml: `<opml><body>${outlines.join('')}</body></opml>` }
  const folders: Row[] = []
  const folderOf: Record<string, unknown> = {}
  const state = { folderFailures: 0 }
  const payload = {
    findByID: async ({ collection }: { collection: string }) => (collection === 'users' ? { id: 'u1' } : importDoc),
    find: async ({ collection, where }: { collection: string; where: { and: Array<{ name?: { equals: string } }> } }) => {
      // No feed is left without an icon here. `opmlImportIcons.test.ts` is about those.
      if (collection === 'feeds') return { docs: [] }
      const name = where.and[1].name!.equals
      const docs = folders.filter((f) => f.name === name)
      await tick(5)
      return { docs }
    },
    create: async ({ data }: { data: Row }) => {
      if (state.folderFailures > 0) {
        state.folderFailures -= 1
        throw new Error('connection reset')
      }
      if (folders.some((f) => f.name === data.name)) throw new Error('E11000')
      const row = { id: `folder-${folders.length + 1}`, ...data }
      folders.push(row)
      return row
    },
    update: async ({ collection, id, data }: { collection: string; id: string; data: Row }) => {
      if (collection === 'subscriptions') folderOf[id] = data.folder
      else Object.assign(importDoc, data)
    },
  } as unknown as Payload
  return { payload, importDoc, folders, folderOf, state }
}

beforeEach(() => {
  vi.mocked(addFeedForUser).mockClear()
  active = []
  samples = []
  reqs = []
  delayFor = () => 15
  vi.mocked(addFeedForUser).mockImplementation(async (_payload, req, _user, url) => {
    reqs.push(req)
    active.push(url)
    samples.push([...active])
    await tick(delayFor(url))
    active.splice(active.indexOf(url), 1)
    if (url.includes('bad')) return { ok: false, error: 'not a feed' }
    if (url.includes('throws')) throw new Error('kaput')
    return { ok: true, feedId: url, feedTitle: url, subscriptionId: url, reused: url.includes('reused') }
  })
})

describe('runOpmlImport concurrency', () => {
  it('fills the pool across distinct hosts and never exceeds it', async () => {
    const urls = Array.from({ length: 15 }, (_, i) => `https://h${i}.test/f`)
    const db = mkPayload(urls.map((url) => outline(url)))

    await runOpmlImport(db.payload, 'i1')

    expect(peak()).toBe(OPML_IMPORT_CONCURRENCY)
    expect(db.importDoc).toMatchObject({ status: 'done', created: 15, reused: 0, skipped: 0 })
    // A shared req would share one Payload transaction between entries.
    expect(new Set(reqs).size).toBe(15)
  })

  it('never overlaps two entries on one host, nor two on Reddit', async () => {
    const same = ['https://same.test/1', 'https://same.test/2']
    const reddit = ['https://www.reddit.com/r/a', 'https://old.reddit.com/user/b/.rss']
    const db = mkPayload([...same, ...reddit].map((url) => outline(url)))

    await runOpmlImport(db.payload, 'i1')

    expect(peak((url) => same.includes(url))).toBe(1)
    expect(peak((url) => reddit.includes(url))).toBe(1)
    expect(peak()).toBe(2)
  })

  it('reports rows in file order even when they finish in reverse', async () => {
    const urls = ['https://a.test/f', 'https://bad.test/f', 'https://reused.test/f', 'https://throws.test/f']
    delayFor = (url) => 40 - urls.indexOf(url) * 10
    const db = mkPayload(urls.map((url) => outline(url)))

    await runOpmlImport(db.payload, 'i1')

    expect(peak()).toBe(4)
    expect(db.importDoc.report).toEqual([
      { url: urls[0], status: 'created' },
      { url: urls[1], status: 'skipped', reason: 'not a feed' },
      { url: urls[2], status: 'reused' },
      { url: urls[3], status: 'skipped', reason: 'kaput' },
    ])
    expect(db.importDoc).toMatchObject({ created: 1, reused: 1, skipped: 2 })
  })

  it('creates one folder for concurrent entries that share it, and files all of them there', async () => {
    const urls = ['https://a.test/f', 'https://b.test/f', 'https://c.test/f']
    const db = mkPayload([...urls.map((url) => outline(url, 'News')), outline('https://d.test/f', 'Art')])

    await runOpmlImport(db.payload, 'i1')

    expect(peak()).toBe(4)
    expect(db.folders.map((f) => f.name).sort()).toEqual(['Art', 'News'])
    const news = db.folders.find((f) => f.name === 'News')!.id
    expect(urls.map((url) => db.folderOf[url])).toEqual([news, news, news])
    expect(db.importDoc).toMatchObject({ created: 4, skipped: 0 })
  })

  it('retries a folder whose first lookup failed instead of failing every later entry', async () => {
    const urls = ['https://a.test/1', 'https://a.test/2']
    const db = mkPayload(urls.map((url) => outline(url, 'News')))
    db.state.folderFailures = 1

    await runOpmlImport(db.payload, 'i1')

    expect(db.importDoc).toMatchObject({ created: 1, skipped: 1 })
    expect(db.folderOf[urls[1]]).toBe('folder-1')
  })
})

describe('runOpmlImport: an address has the length limit /app-feeds/add has', () => {
  it('skips a longer one before anything reads it, and imports the rest', async () => {
    const hostKeysOf = vi.spyOn(hostPool, 'hostKeysOf')
    const tooLong = 'https://long.test/'.padEnd(FEED_URL_MAX + 1, 'a')
    const longest = 'https://ok.test/'.padEnd(FEED_URL_MAX, 'a')
    const db = mkPayload([outline(tooLong), outline(longest)])

    await runOpmlImport(db.payload, 'i1')

    expect(vi.mocked(addFeedForUser).mock.calls.map((call) => call[3])).toEqual([longest])
    // Its host is not read either, because reading the host parses the address.
    expect(hostKeysOf.mock.calls).toEqual([[longest]])
    hostKeysOf.mockRestore()
    expect(db.importDoc).toMatchObject({ status: 'done', created: 1, skipped: 1 })
    const [row] = db.importDoc.report as Array<{ url: string; status: string; reason: string }>
    expect(row).toMatchObject({
      status: 'skipped',
      reason: 'That feed address is too long. The limit is 2,048 characters.',
    })
    // The report is stored on the import, so it keeps the start of the address only.
    expect(row.url.length).toBeLessThanOrEqual(FEED_URL_MAX)
    expect(tooLong.startsWith(row.url)).toBe(true)
  })
})
