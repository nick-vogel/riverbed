import { ValidationError, type Payload, type Where } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { duplicateItemError } from '../test/payloadErrors'
import { matchesWhere } from './__fixtures__/payloadStandIn'
import type { FetchResult } from './feedFetcher'
import { runPerHost } from './hostPool'
import { POLL_CONCURRENCY, fetchAndPersistFeed, runPollCycle } from './pollFeeds'

// Two properties of the poll: an item the feed already holds costs no insert, and
// a cycle overlaps feeds on DIFFERENT hosts only.
//
// The host half is what keeps `politeWait` true. It is check-then-act, so two
// concurrent callers for one host group fire together whatever its spacing says.
// The overlap is counted at the `fetchFeed` boundary, the only place it shows.
//
// WHAT THIS CANNOT OBSERVE. The payload double models the collections and the
// unique (feed, guidHash) index. `scripts/gate-poll.mjs` is the end-to-end proof.

let respond: (url: string) => Promise<FetchResult>
let active: string[] = []
let started: string[] = []
/** The set of urls in flight, sampled each time a fetch starts. */
let samples: string[][] = []

let claim: (feedId: string) => Promise<boolean>
vi.mock('./feedClaim', () => ({ claimFeedForFetch: (feedId: string) => claim(feedId) }))
vi.mock('./feedFetcher', () => ({
  fetchFeed: async ({ url }: { url: string }) => {
    started.push(url)
    active.push(url)
    samples.push([...active])
    try {
      return await respond(url)
    } finally {
      active.splice(active.indexOf(url), 1)
    }
  },
}))

let activeAtFavicons: number | null = null
vi.mock('./faviconResolver', () => ({
  revalidateDueDomains: async () => {
    activeAtFavicons = active.length
  },
  resolveMissingFavicons: async () => 0,
}))

type Row = Record<string, unknown>

const mkPayload = (feeds: Row[], items: Row[] = [], unsubscribed: Row[] = []) => {
  const insertAttempts: string[] = []
  const itemQueries: number[] = []
  const warnings: string[] = []
  const errors: string[] = []
  const payload = {
    logger: { info: () => {}, warn: (line: string) => warnings.push(line), error: (line: string) => errors.push(line) },
    find: async ({ collection, where = {} }: { collection: string; where?: Where }) => {
      const matching = (rows: Row[]) =>
        rows.filter((row) => matchesWhere({ ...row, _id: row.id } as never, where)).map((row) => ({ ...row }))
      if (collection === 'subscriptions') {
        return { docs: matching(feeds.filter((f) => !unsubscribed.includes(f)).map((f) => ({ feed: f.id }))) }
      }
      if (collection === 'feeds') return { docs: matching(feeds) }
      if (collection !== 'items') throw new Error(`unmodelled collection: ${collection}`)
      const hashes = where.and?.flatMap((clause) => (clause.guidHash as { in: string[] } | undefined)?.in ?? []) ?? []
      itemQueries.push(hashes.length)
      return { docs: matching(items) }
    },
    create: async ({ data }: { data: Row }) => {
      insertAttempts.push(String(data.guidHash))
      if (items.some((i) => i.feed === data.feed && i.guidHash === data.guidHash)) throw duplicateItemError()
      items.push(data)
      return data
    },
    update: async ({ id, data }: { id: unknown; data: Row }) => {
      Object.assign(feeds.find((f) => f.id === id)!, data)
    },
  }
  return { payload: payload as unknown as Payload, raw: payload, feeds, items, insertAttempts, itemQueries, warnings, errors }
}

const ok = (hashes: string[] = []): FetchResult => ({
  status: 200,
  notModified: false,
  items: hashes.map((guidHash) => ({ guidHash })),
})
const mkFeed = (id: string, url: string, extra: Row = {}): Row => ({
  id,
  url,
  canonicalUrl: url,
  consecutiveFailures: 0,
  ...extra,
})
const slow = async (result: FetchResult = ok()) => {
  await new Promise((resolve) => setTimeout(resolve, 15))
  return result
}
const peak = (match: (url: string) => boolean = () => true) =>
  Math.max(...samples.map((urls) => urls.filter(match).length))

beforeEach(() => {
  active = []
  started = []
  samples = []
  activeAtFavicons = null
  respond = () => slow()
  claim = async () => true
})

describe('fetchAndPersistFeed guidHash pre-check', () => {
  const feed = { id: 'f1', url: 'https://a.test/f', canonicalUrl: 'https://a.test/f' }

  it('inserts only the items this feed does not already hold', async () => {
    // `new-1` exists under ANOTHER feed, so a pre-check that forgot the feed
    // clause would skip an item this feed is missing.
    const db = mkPayload([{ ...feed }], [
      { feed: 'f1', guidHash: 'old-1' },
      { feed: 'f1', guidHash: 'old-2' },
      { feed: 'other', guidHash: 'new-1' },
    ])
    respond = async () => ok(['old-1', 'new-1', 'old-2', 'new-2'])

    const result = await fetchAndPersistFeed(db.payload, feed, 'scheduled')

    expect(db.insertAttempts).toEqual(['new-1', 'new-2'])
    expect(result.newItems).toBe(2)
    expect(db.items.filter((i) => i.feed === 'f1').map((i) => i.guidHash)).toEqual(['old-1', 'old-2', 'new-1', 'new-2'])
  })

  it('splits a very large feed into bounded queries and still finds a match in the last one', async () => {
    const hashes = Array.from({ length: 1001 }, (_, i) => `h${i}`)
    const db = mkPayload([{ ...feed }], hashes.filter((h) => h !== 'h700').map((guidHash) => ({ feed: 'f1', guidHash })))
    respond = async () => ok(hashes)

    await fetchAndPersistFeed(db.payload, feed, 'scheduled')

    expect(db.itemQueries).toEqual([500, 500, 1])
    expect(db.insertAttempts).toEqual(['h700'])
  })

  it('survives an item that lands between the pre-check and the insert', async () => {
    const db = mkPayload([{ ...feed }])
    respond = async () => ok(['raced', 'fresh'])
    const find = db.raw.find
    db.raw.find = async (args) => {
      const before = await find(args)
      db.items.push({ feed: 'f1', guidHash: 'raced' })
      return before
    }

    const result = await fetchAndPersistFeed(db.payload, feed, 'scheduled')

    expect(db.itemQueries).toEqual([2])
    expect(result.newItems).toBe(1)
    expect(db.items.map((i) => i.guidHash)).toEqual(['raced', 'fresh'])
  })

  it('still persists new items when the pre-check itself fails', async () => {
    const db = mkPayload([{ ...feed }], [{ feed: 'f1', guidHash: 'old' }])
    respond = async () => ok(['old', 'fresh'])
    db.raw.find = async () => {
      throw new Error('connection reset')
    }

    const result = await fetchAndPersistFeed(db.payload, feed, 'scheduled')

    expect(result.newItems).toBe(1)
    expect(db.warnings.join()).toContain('connection reset')
  })
})

describe('fetchAndPersistFeed when an item cannot be stored', () => {
  const feed = { id: 'f1', url: 'https://a.test/f', canonicalUrl: 'https://a.test/f', etag: '"old"' }
  const newValidators = { etag: '"new"', lastModified: 'Thu, 16 Jul 2026 12:00:00 GMT', resolvedUrl: 'https://a.test/final' }

  it.each([
    ['a database fault', new Error('connection reset'), 'connection reset'],
    [
      'a refused field',
      new ValidationError({ collection: 'items', errors: [{ message: 'Too long.', path: 'summary' }] }),
      'summary',
    ],
    // The same path as a duplicate, for another reason.
    [
      'a refused feed',
      new ValidationError({ collection: 'items', errors: [{ message: 'This field is required.', path: 'feed' }] }),
      'feed',
    ],
  ])('logs %s, stores the items after it, and keeps the old validators', async (_label, error, reason) => {
    const db = mkPayload([{ ...feed }])
    respond = async () => ({ ...ok(['a', 'bad', 'c']), ...newValidators })
    const create = db.raw.create
    db.raw.create = async (args) => {
      if (args.data.guidHash === 'bad') throw error
      return create(args)
    }

    const result = await fetchAndPersistFeed(db.payload, feed, 'scheduled')

    expect(db.items.map((i) => i.guidHash)).toEqual(['a', 'c'])
    expect(result.newItems).toBe(2)
    expect(db.errors).toHaveLength(1)
    expect(db.errors[0]).toContain('https://a.test/f')
    expect(db.errors[0]).toContain('bad')
    expect(db.errors[0]).toContain(reason)
    // The next fetch still sends the old ETag, so it gets the body again.
    expect(db.feeds[0]).toMatchObject({ etag: '"old"', resolvedUrl: 'https://a.test/final' })
    expect(db.feeds[0].lastModified).toBeUndefined()
  })

  it('skips a real duplicate silently and stores the new validators', async () => {
    const db = mkPayload([{ ...feed }])
    respond = async () => ({ ...ok(['twice', 'twice', 'c']), ...newValidators })

    const result = await fetchAndPersistFeed(db.payload, feed, 'scheduled')

    expect(db.insertAttempts).toEqual(['twice', 'twice', 'c'])
    expect(result.newItems).toBe(2)
    expect(db.errors).toEqual([])
    expect(db.feeds[0]).toMatchObject(newValidators)
  })
})

describe('which feeds a cycle polls', () => {
  it('polls the due feeds somebody subscribes to, and no others', async () => {
    const past = mkFeed('past', 'https://past.test/f', { nextDueAt: '2020-01-01T00:00:00.000Z' })
    const neverPolled = mkFeed('never', 'https://never.test/f')
    const later = mkFeed('later', 'https://later.test/f', { nextDueAt: '2999-01-01T00:00:00.000Z' })
    const orphan = mkFeed('orphan', 'https://orphan.test/f')
    const db = mkPayload([past, neverPolled, later, orphan], [], [orphan])

    const summary = await runPollCycle(db.payload)

    expect([...started].sort()).toEqual(['https://never.test/f', 'https://past.test/f'])
    expect(summary.due).toBe(2)
  })
})

describe('runPollCycle concurrency', () => {
  it('fills the pool across distinct hosts, never exceeds it, and polls every feed once', async () => {
    const feeds = Array.from({ length: 15 }, (_, i) => mkFeed(`f${i}`, `https://h${i}.test/f`))
    const db = mkPayload(feeds)

    const summary = await runPollCycle(db.payload)

    expect(peak()).toBe(POLL_CONCURRENCY)
    expect([...started].sort()).toEqual(feeds.map((f) => f.url).sort())
    expect(summary.fetched).toBe(15)
    expect(activeAtFavicons).toBe(0)
  })

  it('never overlaps two feeds on one host, while other hosts proceed', async () => {
    const same = ['https://same.test/1', 'https://same.test/2', 'https://SAME.test/3']
    const db = mkPayload([
      ...same.map((url, i) => mkFeed(`s${i}`, url)),
      mkFeed('b', 'https://b.test/f'),
      mkFeed('c', 'https://c.test/f'),
    ])

    await runPollCycle(db.payload)

    expect(peak((url) => same.includes(url))).toBe(1)
    expect(started.filter((url) => same.includes(url))).toEqual(same)
    expect(peak()).toBe(3)
  })

  it('never overlaps two Reddit feeds, including one that only REDIRECTS to Reddit', async () => {
    const reddit = ['https://www.reddit.com/r/a/.rss', 'https://old.reddit.com/r/b/.rss', 'https://short.test/r/c']
    const db = mkPayload([
      mkFeed('r1', reddit[0]),
      mkFeed('r2', reddit[1]),
      mkFeed('r3', reddit[2], { resolvedUrl: 'https://www.reddit.com/r/c/.rss' }),
      mkFeed('b', 'https://b.test/f'),
    ])

    await runPollCycle(db.payload)

    expect(peak((url) => reddit.includes(url))).toBe(1)
    expect(started).toHaveLength(4)
    expect(peak()).toBe(2)
  })

  it('keeps exact tallies and per-feed bookkeeping when outcomes interleave', async () => {
    const outcomes: Record<string, FetchResult> = {
      'https://ok.test/f': ok(['a', 'b']),
      'https://same.test/f': { status: 304, notModified: true },
      'https://dead.test/f': { status: 500, notModified: false, error: 'HTTP 500' },
      'https://limited.test/f': { status: 429, notModified: false, error: 'HTTP 429' },
      'https://ok2.test/f': ok(['c']),
    }
    const urls = Object.keys(outcomes)
    const db = mkPayload(urls.map((url) => mkFeed(url, url, { consecutiveFailures: 2 })))
    respond = (url) => slow(outcomes[url])

    const summary = await runPollCycle(db.payload)

    expect(peak()).toBe(5)
    expect(summary).toEqual({
      due: 5,
      fetched: 2,
      notModified: 1,
      failed: 1,
      throttled: 0,
      rateLimited: 1,
      newItems: 3,
    })
    expect(db.feeds.map((f) => f.consecutiveFailures)).toEqual([0, 0, 3, 2, 0])
  })

  it('runPerHost: on a throw, starts nothing new and waits for the tasks in flight before rejecting', async () => {
    const begun: number[] = []
    const finished: number[] = []
    const run = async (n: number) => {
      begun.push(n)
      if (n === 0) throw new Error('boom')
      await new Promise((resolve) => setTimeout(resolve, 15))
      finished.push(n)
    }

    await expect(runPerHost([0, 1, 2, 3, 4, 5, 6, 7], 3, (n) => [`h${n}`], run)).rejects.toThrow('boom')

    expect(begun).toEqual([0, 1, 2])
    expect(finished).toEqual([1, 2])
  })
})

// `fetchFeed` answers every host fault as a result, so what throws in a cycle is
// Riverbed's own: the claim, or a write to a feed document.
describe('a feed that throws', () => {
  const MINUTE = 60_000
  const minutesOut = (feed: Row) => (new Date(feed.nextDueAt as string).getTime() - Date.now()) / MINUTE
  const others = (count: number) => Array.from({ length: count }, (_, i) => mkFeed(`f${i}`, `https://h${i}.test/f`))

  it('is counted as failed and logged, and every other feed is still polled', async () => {
    const bad = mkFeed('bad', 'https://bad.test/f', { consecutiveFailures: 2 })
    // More feeds than the pool holds, so some are still waiting when it throws.
    const db = mkPayload([bad, ...others(9)])
    claim = async (feedId) => {
      if (feedId === 'bad') throw new Error('claims unreachable')
      return true
    }

    const summary = await runPollCycle(db.payload)

    expect(started).toHaveLength(9)
    expect(summary).toMatchObject({ due: 10, fetched: 9, failed: 1 })
    expect(activeAtFavicons).toBe(0)
    expect(db.errors).toHaveLength(1)
    expect(db.errors[0]).toContain('https://bad.test/f')
    expect(db.errors[0]).toContain('claims unreachable')
    // Two earlier failures mean a 240 minute interval, plus 0 to 45 of jitter.
    // The counter stays: nothing here was learned about the feed.
    expect(bad.consecutiveFailures).toBe(2)
    expect(minutesOut(bad)).toBeGreaterThan(239)
    expect(minutesOut(bad)).toBeLessThanOrEqual(285)
  })

  it('does not end the cycle when recording the failure throws too', async () => {
    const gone = mkFeed('gone', 'https://gone.test/f')
    const db = mkPayload([gone, ...others(9)])
    const update = db.raw.update
    db.raw.update = async (args) => {
      if (args.id === 'gone') throw new Error('Not Found')
      return update(args)
    }

    const summary = await runPollCycle(db.payload)

    expect(summary).toMatchObject({ due: 10, fetched: 9, failed: 1 })
    expect(db.feeds.filter((f) => f.nextDueAt)).toHaveLength(9)
    expect(db.errors).toHaveLength(2)
  })

  it('keeps what the fetch learned when only the schedule write throws', async () => {
    const limited = mkFeed('limited', 'https://limited.test/f', { consecutiveFailures: 3 })
    const recovered = mkFeed('recovered', 'https://recovered.test/f', { consecutiveFailures: 3 })
    const db = mkPayload([limited, recovered])
    const retryAfter = new Date(Date.now() + 1200 * MINUTE)
    respond = async (url) =>
      url === limited.url ? { status: 429, notModified: false, error: 'HTTP 429', retryAfter } : ok(['a'])
    const update = db.raw.update
    const refused = new Set<unknown>()
    db.raw.update = async (args) => {
      if ('nextDueAt' in args.data && !refused.has(args.id)) {
        refused.add(args.id)
        throw new Error('connection reset')
      }
      return update(args)
    }

    const summary = await runPollCycle(db.payload)

    // Counted once each, so the tally still adds up to `due`.
    expect(summary).toEqual({ due: 2, fetched: 0, notModified: 0, failed: 2, throttled: 0, rateLimited: 0, newItems: 1 })
    expect(limited.consecutiveFailures).toBe(3)
    expect(minutesOut(limited)).toBeGreaterThan(1199)
    expect(recovered.consecutiveFailures).toBe(0)
    expect(minutesOut(recovered)).toBeLessThanOrEqual(105)
  })
})
