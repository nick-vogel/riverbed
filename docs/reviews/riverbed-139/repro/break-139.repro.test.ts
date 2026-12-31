import { AsyncLocalStorage } from 'node:async_hooks'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const signCookie = (name: string, token: string, secret: string) => {
  const sig = createHmac('sha256', secret).update(token).digest('base64')
  return `${name}=${encodeURIComponent(`${token}.${sig}`)}`
}

const mongo = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
}))

vi.mock('better-auth/adapters/mongodb', async () => {
  const { memoryAdapter } = await import('better-auth/adapters/memory')
  return { mongodbAdapter: () => memoryAdapter(mongo.tables) }
})
vi.mock('@/lib/ttlWindow', () => ({
  appDb: { collection: (name: string) => name },
  countInWindow: async () => 1,
}))
vi.mock('@/lib/authEmail', () => ({
  sendAuthEmail: async () => {},
}))

const SECRET = 'break-139-repro-secret-1234567890abcdef'
const DAY = 24 * 60 * 60 * 1000

describe('riverbed#139 adversarial repros', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('APP_URL', 'http://localhost:3000')
    vi.stubEnv('BETTER_AUTH_SECRET', SECRET)
    mongo.tables = { user: [], session: [], account: [], verification: [], passkey: [], rateLimit: [] }
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('Finding 1: POST /api/users/logout ends a Better Auth session instead of renewing and re-sending a 7-day session cookie', async () => {
    const { Users } = await import('@/collections/Users')
    const key = Symbol.for('tanstack-start:event-storage')
    const storage: InstanceType<typeof AsyncLocalStorage> =
      ((globalThis as Record<symbol, unknown>)[key] as InstanceType<typeof AsyncLocalStorage>) ??
      new AsyncLocalStorage()
    ;(globalThis as Record<symbol, unknown>)[key] = storage

    const now = new Date()
    const twoDaysAgo = new Date(Date.now() - 2 * DAY)
    const fiveDaysFromNow = new Date(Date.now() + 5 * DAY)
    const token = 'tok-admin-logout-repro-123456'
    mongo.tables.user.push({
      id: 'ba-u1',
      name: 'Admin',
      email: 'admin@riverbed.test',
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    mongo.tables.session.push({
      id: 'ba-s1',
      userId: 'ba-u1',
      token,
      expiresAt: fiveDaysFromNow,
      createdAt: twoDaysAgo,
      updatedAt: twoDaysAgo,
    })

    const cookieHeader = signCookie('better-auth.session_token', token, SECRET)
    const reqHeaders = new Headers({ cookie: cookieHeader })
    const event: { request: Request; requestUrl: URL; responseState?: { headers: Headers } } = {
      request: new Request('http://localhost:3000/api/users/logout', { method: 'POST', headers: reqHeaders }),
      requestUrl: new URL('http://localhost:3000/api/users/logout'),
    }

    const fakePayload = {
      find: async () => ({
        totalDocs: 1,
        docs: [{ id: 'p-u1', email: 'admin@riverbed.test', role: 'admin', name: 'Admin' }],
      }),
    }

    await storage.run(event, async () => {
      // Step 1: Payload's handleEndpoints authenticates the request via Users' better-auth strategy.
      const strategy = (typeof Users.auth === 'object' ? Users.auth.strategies : undefined)?.find(
        (s) => s.name === 'better-auth',
      )
      expect(strategy).toBeDefined()
      const authResult = await strategy!.authenticate({
        headers: reqHeaders,
        payload: fakePayload as never,
      } as never)
      expect(authResult.user?.email).toBe('admin@riverbed.test')

      // Step 2: Payload's logoutOperation runs Users.hooks.afterLogout before clearing payload-token.
      const afterLogoutHooks = Users.hooks?.afterLogout ?? []
      for (const hook of afterLogoutHooks) {
        await hook({
          collection: Users as never,
          context: {},
          req: { user: authResult.user, headers: reqHeaders, payload: fakePayload, context: {} } as never,
        })
      }
    })

    const setCookies = event.responseState?.headers.getSetCookie() ?? []
    const liveSessionCookies = setCookies.filter(
      (c) => /^(__Secure-)?better-auth\.session_token=/.test(c) && !/max-age=0\b/i.test(c),
    )

    // A logout response must NEVER send a renewed live session cookie, and must end the session row.
    expect(liveSessionCookies).toEqual([])
    expect(mongo.tables.session).toHaveLength(0)
  })

  it('Finding 2: scripts/lib/lane.test.mjs catches a gate that calls mailSignIn without declaring mail: true', () => {
    const laneTestSource = readFileSync(join(process.cwd(), 'scripts/lib/lane.test.mjs'), 'utf8')
    const match = laneTestSource.match(/const USES_MAILPIT = \/(.+)\//)
    expect(match).not.toBeNull()
    const usesMailpit = new RegExp(match![1])

    // `requireLane({ server: true })` returns `{ base, mongo, mailpit, ... }`, so passing its
    // result directly to `gateSetup` lets `mailSignIn` read Mailpit without `mail: true`.
    const offendingGate = [
      "import { gateSetup } from './lib/gate-setup.mjs'",
      "import { requireLane } from './lib/lane.mjs'",
      'const { mailSignIn } = gateSetup(await requireLane({ server: true }))',
      "await mailSignIn('probe@riverbed.test')",
    ].join('\n')

    expect(usesMailpit.test(offendingGate)).toBe(true)
  })
})
