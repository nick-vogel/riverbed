import { createPayloadRequest } from 'payload'
import type { Payload, PayloadRequest } from 'payload'
import { describe, expect, it } from 'vitest'

import { canReadFeed, canReadItem } from './subscribed'

// Access runs again for every find, count and populate, so without a cache one
// request repeats the subscription lookup once per query it makes.
//
// The stand-in's `find` calls Payload's REAL `createPayloadRequest` on the request it is
// given, because that is what every Local API call does and it REPLACES
// `req.context`. A cache that only survives on an untouched `req` is the bug these
// would otherwise miss.
//
// WHAT THIS CANNOT OBSERVE. There is no database here, so nothing below proves
// that the lookup returns only the caller's rows, or that Payload applies the
// returned constraint. `node scripts/access-matrix.mjs` covers both.

const FEEDS: Record<string, string[]> = { alice: ['f1', 'f2'], bob: ['f3'] }

const setup = (opts: { failures?: number } = {}) => {
  let failures = opts.failures ?? 0
  const lookups: string[] = []
  const payload = {
    config: { admin: { user: 'users' } },
    logger: { error: () => {} },
    find: async (args: { collection: string; where: { user: { equals: string } }; req: PayloadRequest }) => {
      await createPayloadRequest({ req: args.req, payload: payload as unknown as Payload })
      if (args.collection !== 'subscriptions') return { docs: [] }
      const userId = args.where.user.equals
      lookups.push(userId)
      await new Promise((resolve) => setTimeout(resolve, 1))
      if (failures > 0) {
        failures -= 1
        throw new Error('connection lost')
      }
      return { docs: FEEDS[userId].map((feed) => ({ feed })) }
    },
  }
  const req = {
    payload,
    context: {},
    i18n: { t: () => '' },
    user: { id: 'alice', role: 'reader', collection: 'users' },
  } as unknown as PayloadRequest
  /** Any other Local API call on the same request. */
  const otherCall = () => payload.find({ collection: 'items', where: { user: { equals: '' } }, req })
  return { req, lookups, otherCall }
}

const item = (req: PayloadRequest) => canReadItem({ req } as Parameters<typeof canReadItem>[0])
const feed = (req: PayloadRequest) => canReadFeed({ req } as Parameters<typeof canReadFeed>[0])

describe('the subscribed-feeds lookup behind canReadItem and canReadFeed', () => {
  it('runs once for a request, across other Local API calls and in parallel', async () => {
    const { req, lookups, otherCall } = setup()

    await otherCall()
    expect(await Promise.all([item(req), feed(req), item(req)])).toEqual([
      { feed: { in: ['f1', 'f2'] } },
      { id: { in: ['f1', 'f2'] } },
      { feed: { in: ['f1', 'f2'] } },
    ])
    await otherCall()
    expect(await item(req)).toEqual({ feed: { in: ['f1', 'f2'] } })

    expect(lookups).toEqual(['alice'])
  })

  it('never answers one user with another user’s feeds on the same request', async () => {
    const { req, lookups } = setup()
    const as = (id: string) => {
      req.user = { ...req.user, id } as PayloadRequest['user']
      return item(req)
    }

    expect(await as('alice')).toEqual({ feed: { in: ['f1', 'f2'] } })
    expect(await as('bob')).toEqual({ feed: { in: ['f3'] } })
    expect(await as('alice')).toEqual({ feed: { in: ['f1', 'f2'] } })
    expect(await as('bob')).toEqual({ feed: { in: ['f3'] } })

    expect(lookups).toEqual(['alice', 'bob'])
  })

  it('does not share an answer between two requests', async () => {
    const first = setup()
    const second = setup()
    await Promise.all([item(first.req), item(first.req), item(second.req), item(second.req)])
    expect([first.lookups, second.lookups]).toEqual([['alice'], ['alice']])
  })

  it.each([
    ['absent', undefined],
    ['frozen', Object.freeze({ kept: 'yes' })],
  ])('caches when req.context is %s, and keeps what was on it', async (_name, context) => {
    const { req, lookups } = setup()
    req.context = context as unknown as PayloadRequest['context']

    await item(req)
    expect(await item(req)).toEqual({ feed: { in: ['f1', 'f2'] } })

    expect(lookups).toEqual(['alice'])
    expect(req.context.kept).toBe(context?.kept)
  })

  it('asks again after a failed lookup instead of repeating the failure', async () => {
    const { req, lookups } = setup({ failures: 1 })

    await expect(item(req)).rejects.toThrow('connection lost')
    expect(await item(req)).toEqual({ feed: { in: ['f1', 'f2'] } })
    expect(await item(req)).toEqual({ feed: { in: ['f1', 'f2'] } })

    expect(lookups).toEqual(['alice', 'alice'])
  })
})
