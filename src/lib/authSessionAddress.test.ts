import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The address a session holds when server code signs a reader in through `auth.api`, asked
// of the real Better Auth with its own in-memory adapter in place of Mongo.
//
// WHAT THIS CANNOT OBSERVE. That Mongo stores the address. `scripts/gate-visitor-limits.mjs`
// reads it back from a real Mongo, for a sign-in through the route. No gate calls `auth.api`.

const mongo = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }))

vi.mock('better-auth/adapters/mongodb', async () => {
  const { memoryAdapter } = await import('better-auth/adapters/memory')
  return { mongodbAdapter: () => memoryAdapter(mongo.tables) }
})
vi.mock('./ttlWindow', () => ({
  appDb: { collection: (name: string) => name },
  ensureUniqueKeyIndex: async () => {},
  countInWindow: async () => 1,
}))
vi.mock('./authEmail', () => ({ sendAuthEmail: async () => {} }))

const EMAIL = 'known@riverbed.test'
const CLOUDFLARE = '173.245.48.1'
const VISITOR = '192.0.2.1'
const OTHER = '192.0.2.2'
const DIRECT = '198.51.100.1'

/** The address on the session of a sign-in that passes `from` to `auth.api`. */
const addressAfterSignIn = async (from: { headers?: HeadersInit; request?: Request }) => {
  const { auth } = await import('./auth')
  await auth.api.sendVerificationOTP({ body: { email: EMAIL, type: 'sign-in' } })
  const otp = String(mongo.tables.verification[0].value).split(':')[0]
  await auth.api.signInEmailOTP({ body: { email: EMAIL, otp }, ...from })
  expect(mongo.tables.session).toHaveLength(1)
  return mongo.tables.session[0].ipAddress
}

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('APP_URL', 'http://localhost:3000')
  vi.stubEnv('BETTER_AUTH_SECRET', 'only-for-this-test-only-for-this-test')
  vi.stubEnv('REGISTRATION_OPEN', 'true')
  const now = new Date()
  mongo.tables = {
    user: [{ id: 'u1', name: '', email: EMAIL, emailVerified: true, createdAt: now, updatedAt: now }],
    session: [],
    account: [],
    verification: [],
    passkey: [],
    rateLimit: [],
  }
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('the address on a session made through auth.api', () => {
  it.each([
    [
      'the visitor, when the request came through Cloudflare',
      { 'x-forwarded-for': CLOUDFLARE, 'cf-connecting-ip': VISITOR },
      VISITOR,
    ],
    [
      'the /64 of an IPv6 visitor',
      { 'x-forwarded-for': CLOUDFLARE, 'cf-connecting-ip': '2001:db8:0:1::1' },
      '2001:0db8:0000:0001:0000:0000:0000:0000',
    ],
    [
      'the last hop, in place of an address that came with the request',
      { 'x-forwarded-for': DIRECT, 'x-riverbed-client-ip': OTHER },
      DIRECT,
    ],
    [
      'the local address, without a proxy, whatever address came with the request',
      { 'x-riverbed-client-ip': OTHER },
      '127.0.0.1',
    ],
  ])('is %s', async (_, headers, expected) => {
    expect(await addressAfterSignIn({ headers })).toBe(expected)
  })

  it('is the visitor, when the call passes a request and no headers', async () => {
    const request = new Request('http://localhost:3000/', {
      headers: { 'x-forwarded-for': CLOUDFLARE, 'cf-connecting-ip': VISITOR },
    })

    expect(await addressAfterSignIn({ request })).toBe(VISITOR)
  })

  it('leaves the headers of the caller as they were', async () => {
    const headers = new Headers({ 'x-forwarded-for': DIRECT, 'x-riverbed-client-ip': OTHER })
    const before = [...headers]

    expect(await addressAfterSignIn({ headers })).toBe(DIRECT)
    expect([...headers]).toEqual(before)
  })
})
