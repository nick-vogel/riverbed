// A red test is a finding that is still open. Payload is a stand-in here, so nothing below
// shows how Mongo fails, only what the poll does once a call has thrown.
import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { FetchResult } from '../../../../src/lib/feedFetcher'
import { runPollCycle } from '../../../../src/lib/pollFeeds'

const HOUR = 3_600_000
let claim: () => Promise<boolean>
let answer: FetchResult
vi.mock('../../../../src/lib/feedClaim', () => ({ claimFeedForFetch: () => claim() }))
vi.mock('../../../../src/lib/feedFetcher', () => ({ fetchFeed: async () => answer }))
vi.mock('../../../../src/lib/faviconResolver', () => ({ revalidateDueDomains: async () => {}, resolveMissingFavicons: async () => 0 }))
vi.mock('../../../../src/lib/subscribedFeedIds', () => ({ subscribedFeedIds: async () => ['f1'] }))

const run = async (url: string, refuse: (data: Record<string, unknown>) => boolean) => {
  const feed: Record<string, unknown> = { id: 'f1', url, canonicalUrl: url, consecutiveFailures: 0 }
  const payload = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async ({ collection }: { collection: string }) => ({ docs: collection === 'feeds' ? [{ ...feed }] : [] }),
    create: async ({ data }: { data: unknown }) => data,
    update: async ({ data }: { data: Record<string, unknown> }) => {
      if (refuse(data)) throw new Error('connection reset')
      Object.assign(feed, data)
    },
  } as unknown as Payload
  const summary = await runPollCycle(payload)
  return { summary, hoursOut: (new Date(feed.nextDueAt as string).getTime() - Date.now()) / HOUR }
}

beforeEach(() => {
  claim = async () => true
  answer = { status: 200, notModified: false, items: [{ guidHash: 'a' }, { guidHash: 'b' }] }
})

describe('when the write of what the fetch saw throws', () => {
  const refuse = (data: Record<string, unknown>) => 'lastStatus' in data
  it('still counts the items it stored', async () => {
    expect((await run('https://a.test/f', refuse)).summary.newItems).toBe(2)
  })
  it('still waits as long as the host asked', async () => {
    answer = { status: 429, notModified: false, error: 'HTTP 429', retryAfter: new Date(Date.now() + 20 * HOUR) }
    expect((await run('https://a.test/f', refuse)).hoursOut).toBeGreaterThan(19)
  })
})

describe('when the claim throws, so nothing was fetched', () => {
  it('does not cost a Reddit feed the rest of its day', async () => {
    vi.useFakeTimers({ now: new Date('2026-07-20T18:05:00Z') })
    claim = async () => {
      throw new Error('claims unreachable')
    }
    const { hoursOut } = await run('https://www.reddit.com/r/typescript/top/.rss?t=day', () => false)
    vi.useRealTimers()
    expect(hoursOut).toBeLessThan(2)
  })
})
