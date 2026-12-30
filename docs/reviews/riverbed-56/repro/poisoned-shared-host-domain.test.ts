import { execFileSync } from 'node:child_process'

import { MongoClient, ObjectId } from 'mongodb'
import type { Payload, Where } from 'payload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resolveFeedFavicon } from '@/lib/faviconResolver'
import type { Domain, Feed } from '@/payload-types'
import { evaluateWhere } from '@/test/evaluateWhere'

const fetchBinary = vi.fn()
const fetchPageHtml = vi.fn()

vi.mock('@/lib/feedFetcher', () => ({
  FAVICON_TIMEOUT_MS: 3_000,
  fetchBinary: (...args: unknown[]) => fetchBinary(...args),
  fetchPageHtml: (...args: unknown[]) => fetchPageHtml(...args),
}))

const ALICE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01])
const WP_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x02])

type Doc = Record<string, unknown>

const mkStore = (feeds: Feed[], domains: Domain[]) => {
  const rows: Record<string, Doc[]> = {
    feeds: feeds.map((f) => ({ ...f })),
    domains: domains.map((d) => ({ ...d })),
  }
  const matching = (collection: string, where: Where = {}) => rows[collection].filter((d) => evaluateWhere(d, where))
  const payload = {
    find: async (args: { collection: string; where?: Where; limit?: number }) => ({
      docs: matching(args.collection, args.where).slice(0, args.limit || undefined).map((d) => ({ ...d })),
    }),
    update: async (args: { collection: string; id: string; data: Doc; file?: { data: Buffer; name: string } }) => {
      const row = rows[args.collection].find((d) => d.id === args.id)!
      Object.assign(row, args.data, args.file ? { filename: args.file.name, bytes: args.file.data } : {})
      return row
    },
    create: async (args: { collection: string; data: Doc; file?: { data: Buffer; name: string } }) => {
      const doc = {
        id: `${args.collection}-${rows[args.collection].length}`,
        ...(args.file ? { filename: args.file.name, bytes: args.file.data } : {}),
        ...args.data,
      }
      rows[args.collection].push(doc)
      return doc
    },
  } as unknown as Payload
  return { payload, rows }
}

const dbName = `riverbed_repro_56_${process.pid}_${Date.now()}`
const mongoUrl = `mongodb://127.0.0.1:27019/${dbName}`

beforeEach(() => {
  fetchBinary.mockReset().mockImplementation(async (url: string) => {
    if (url.includes('alice.wordpress.com')) return { buffer: ALICE_PNG, finalUrl: url }
    if (url.includes('wordpress.com')) return { buffer: WP_PNG, finalUrl: url }
    return { finalUrl: '', notModified: false }
  })
  fetchPageHtml.mockReset().mockResolvedValue({ error: 'no page' })
})

afterEach(async () => {
  const client = new MongoClient(mongoUrl)
  try {
    await client.connect()
    await client.db().dropDatabase()
  } finally {
    await client.close()
  }
})

describe('repro: repair-favicon-links leaves poisoned shared-host domain records behind', () => {
  it('unlinks host-root feeds and removes poisoned shared-host domain records so future subscriptions get the host icon', async () => {
    const client = new MongoClient(mongoUrl)
    await client.connect()
    const db = client.db()

    const wpId = new ObjectId()
    const ghId = new ObjectId()
    const exId = new ObjectId()

    // Pre-deploy state produced by main:
    // 1. `wordpress.com` was created by `alice.wordpress.com`, so its icon and sourceUrl are Alice's.
    // 2. `github.io` was created by `www.github.io` itself (clean, not poisoned).
    // 3. `example.com` is an ordinary site (clean).
    await db.collection('domains').insertMany([
      {
        _id: wpId,
        domain: 'wordpress.com',
        sourceUrl: 'https://alice.wordpress.com/favicon.ico',
        fetchedAt: new Date('2026-01-01T00:00:00.000Z'),
        filename: 'wordpress.com.png',
      },
      {
        _id: ghId,
        domain: 'github.io',
        sourceUrl: 'https://github.io/favicon.ico',
        fetchedAt: new Date('2026-01-01T00:00:00.000Z'),
        filename: 'github.io.png',
      },
      {
        _id: exId,
        domain: 'example.com',
        sourceUrl: 'https://example.com/favicon.ico',
        fetchedAt: new Date('2026-01-01T00:00:00.000Z'),
        filename: 'example.com.png',
      },
    ])

    await db.collection('feeds').insertMany([
      { url: 'https://alice.wordpress.com/feed', canonicalUrl: 'alice.wordpress.com/feed', domain: wpId },
      { url: 'https://wordpress.com/blog/feed/', canonicalUrl: 'wordpress.com/blog/feed', domain: wpId },
      { url: 'https://www.github.io/feed', canonicalUrl: 'www.github.io/feed', domain: ghId },
      { url: 'https://feeds.example.com/rss', canonicalUrl: 'feeds.example.com/rss', domain: exId },
    ])

    // Run the real repair command with `--apply`.
    execFileSync('pnpm', ['payload', 'run', 'scripts/repair-favicon-links.ts', '--apply'], {
      env: { ...process.env, MONGODB_URL: mongoUrl },
      stdio: 'pipe',
    })

    const afterDomains = await db.collection('domains').find({}).toArray()
    const afterFeeds = await db.collection('feeds').find({}).toArray()
    await client.close()

    const feedByUrl = (u: string) => afterFeeds.find((f) => f.url === u)

    // Clean records must stay untouched.
    expect(feedByUrl('https://www.github.io/feed')?.domain).toEqual(ghId)
    expect(feedByUrl('https://feeds.example.com/rss')?.domain).toEqual(exId)
    expect(afterDomains.some((d) => d.domain === 'github.io')).toBe(true)
    expect(afterDomains.some((d) => d.domain === 'example.com')).toBe(true)

    // Alice's blog feed must be unlinked.
    expect(feedByUrl('https://alice.wordpress.com/feed')?.domain).toBeUndefined()

    // Now simulate subscribing to `https://www.wordpress.com/blog/feed/` after repair,
    // using whatever `domains` rows `repair-favicon-links.ts --apply` left behind.
    const remainingDomains = afterDomains.map(
      (d) =>
        ({
          id: String(d._id),
          domain: String(d.domain),
          sourceUrl: d.sourceUrl as string | undefined,
          fetchedAt: d.fetchedAt instanceof Date ? d.fetchedAt.toISOString() : undefined,
          filename: d.filename as string | undefined,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }) as Domain,
    )
    const newHostFeed = {
      id: 'f-wp-new',
      url: 'https://www.wordpress.com/blog/feed/',
      canonicalUrl: 'www.wordpress.com/blog/feed',
      consecutiveFailures: 0,
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    } as Feed
    const { payload, rows } = mkStore([newHostFeed], remainingDomains)
    await resolveFeedFavicon(payload, newHostFeed, 'interactive')

    // Both the existing host-root feed and a newly subscribed one must not stay on Alice's icon.
    expect(feedByUrl('https://wordpress.com/blog/feed/')?.domain).toBeUndefined()
    const wpDomain = rows.domains.find((d) => d.domain === 'wordpress.com')
    expect(wpDomain?.sourceUrl).toBe('https://www.wordpress.com/favicon.ico')
    expect(fetchBinary.mock.calls.map(([u]) => String(u))).not.toContain('https://alice.wordpress.com/favicon.ico')
  }, 20_000)
})
