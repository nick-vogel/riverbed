import { AsyncLocalStorage } from 'node:async_hooks'
import { createHmac } from 'node:crypto'

import { executeAuthStrategies, logoutOperation } from 'payload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// "Log out" in the admin panel, through Payload's own sign-in and logout code and the
// real Better Auth.
//
// WHAT THIS CANNOT OBSERVE. Better Auth's rows live in its in-memory adapter, Payload is a
// stand-in, and the test plays the part of TanStack Start, which collects the cookies of one
// request. So nothing here proves that Mongo loses the row, that the route is mounted, or
// which cookies the answer carries. `scripts/gate-session-renewal.mjs` asks a running server.

const mongo = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }))

vi.mock('better-auth/adapters/mongodb', async () => {
  const { memoryAdapter } = await import('better-auth/adapters/memory')
  return { mongodbAdapter: () => memoryAdapter(mongo.tables) }
})
vi.mock('../../lib/ttlWindow', () => ({
  appDb: { collection: (name: string) => name },
  countInWindow: async () => 1,
}))
vi.mock('../../lib/authEmail', () => ({ sendAuthEmail: async () => {} }))

const DAY = 24 * 60 * 60 * 1000
const SECRET = 'logout-test-secret-1234567890abcdef'
const TOKEN = 'logout-test-token'
const EMAIL = 'admin@riverbed.test'
const COOKIE = `better-auth.session_token=${encodeURIComponent(
  `${TOKEN}.${createHmac('sha256', SECRET).update(TOKEN).digest('base64')}`,
)}`

type StartEvent = { request: Request; requestUrl: URL; responseState?: { headers: Headers } }
const START_EVENTS = Symbol.for('tanstack-start:event-storage')
const globals = globalThis as unknown as Record<symbol, AsyncLocalStorage<StartEvent> | undefined>
const startEvents = (globals[START_EVENTS] ??= new AsyncLocalStorage<StartEvent>())

const passwordStrategy = {
  name: 'local-jwt',
  authenticate: async () => ({ user: { id: 'p1', email: EMAIL, collection: 'users' } }),
}

/** Sign the caller in the way Payload does, log them out, and return the cookies of the answer. */
const logOut = async (headers: Headers) => {
  const { Users } = await import('./index')
  if (typeof Users.auth !== 'object') throw new Error('users has no auth config')
  const payload = {
    authStrategies: [...(Users.auth.strategies ?? []), passwordStrategy],
    db: {},
    find: async () => ({ totalDocs: 1, docs: [{ id: 'p1', email: EMAIL, role: 'admin' }] }),
    logger: { error: () => {} },
  }
  const requestUrl = new URL('http://localhost:3000/api/users/logout')
  const event: StartEvent = { request: new Request(requestUrl, { method: 'POST', headers }), requestUrl }
  await startEvents.run(event, async () => {
    const { user } = await executeAuthStrategies({ headers, payload } as never)
    await logoutOperation({
      collection: { config: { ...Users, auth: { ...(Users.auth as object) } } },
      req: { context: {}, headers, payload, user },
    } as never)
  })
  return event.responseState?.headers.getSetCookie() ?? []
}

const seedSession = (renewedAgo: number) => {
  const renewed = new Date(Date.now() - renewedAgo)
  mongo.tables.user.push({ id: 'u1', name: 'Admin', email: EMAIL, emailVerified: true, createdAt: renewed, updatedAt: renewed })
  mongo.tables.session.push({
    id: 's1',
    userId: 'u1',
    token: TOKEN,
    expiresAt: new Date(renewed.getTime() + 7 * DAY),
    createdAt: renewed,
    updatedAt: renewed,
  })
}

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('APP_URL', 'http://localhost:3000')
  vi.stubEnv('BETTER_AUTH_SECRET', SECRET)
  mongo.tables = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [] }
})
afterEach(() => vi.unstubAllEnvs())

describe('users logout', () => {
  it.each([
    ['due for renewal', 2 * DAY],
    ['not due for renewal', DAY / 24],
  ])('ends a Riverbed session that is %s, and clears its cookie', async (_when, renewedAgo) => {
    seedSession(renewedAgo)

    const sessionCookies = (await logOut(new Headers({ cookie: COOKIE }))).filter((c) =>
      c.startsWith('better-auth.session_token='),
    )

    expect(sessionCookies).toEqual([expect.stringMatching(/^better-auth\.session_token=;.*Max-Age=0/i)])
    expect(mongo.tables.session).toEqual([])
  })

  it('touches no Riverbed session or cookie when the caller signed in with a password', async () => {
    seedSession(2 * DAY)

    expect(await logOut(new Headers())).toEqual([])
    expect(mongo.tables.session).toHaveLength(1)
  })
})
