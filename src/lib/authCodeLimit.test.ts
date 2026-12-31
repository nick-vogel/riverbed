import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

// The limit on sign-in codes, asked through the real Better Auth handler. Mongo
// is the one part with a stand-in: Better Auth's own in-memory adapter for its
// tables, and a plain count for `countInWindow`. `sendAuthEmail` records mail.
//
// WHAT THIS CANNOT OBSERVE. That the count is atomic, expires after 15 minutes and
// survives a restart, that Mongo enforces the unique key, that the route is mounted
// at `/auth`, and that a mail arrives. `scripts/gate-c-limits.mjs` counts the mail
// for six requests against a real Mongo and Mailpit (its `verify-persist` mode, run
// by hand, covers the restart), and `scripts/check-indexes.mjs` reads the indexes.
// No gate reads the message on the page: ask for six codes for one address on
// `/login` and the page stays on the email step and shows it.

const mongo = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  counts: new Map<string, number>(),
}))
const mailed = vi.hoisted(() => [] as string[])

vi.mock('better-auth/adapters/mongodb', async () => {
  const { memoryAdapter } = await import('better-auth/adapters/memory')
  return { mongodbAdapter: () => memoryAdapter(mongo.tables) }
})
vi.mock('./ttlWindow', () => ({
  appDb: { collection: (name: string) => name },
  ensureUniqueKeyIndex: async () => {},
  countInWindow: async (_collection: unknown, _field: string, key: string) => {
    const count = (mongo.counts.get(key) ?? 0) + 1
    mongo.counts.set(key, count)
    return count
  },
}))
vi.mock('./authEmail', () => ({
  sendAuthEmail: async (email: string) => {
    mailed.push(email)
  },
}))

const KNOWN = 'known@riverbed.test'
const NEW = 'new@riverbed.test'
const SEND_CODE = '/email-otp/send-verification-otp'
const REFUSAL = {
  status: 429,
  body: { message: 'Too many codes requested for this address. Try again in a few minutes.' },
}
const SENT = { status: 200, body: { success: true } }

const loadAuth = async () => (await import('./auth')).auth

// Each request comes from its own visitor, so the limit per visitor stays out of the way.
let visitor = 0
const post = async (path: string, body: unknown) => {
  const auth = await loadAuth()
  const res = await auth.handler(
    new Request(`http://localhost:3000/auth${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `198.51.100.${++visitor}` },
      body: JSON.stringify(body),
    }),
  )
  const isJson = res.headers.get('content-type')?.includes('json')
  return { status: res.status, body: isJson ? await res.json() : await res.text() }
}
const askForCode = (email: string) => post(SEND_CODE, { email, type: 'sign-in' })
const times = async <T>(n: number, ask: () => Promise<T>) => {
  const answers: T[] = []
  for (let i = 0; i < n; i++) answers.push(await ask())
  return answers
}

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('APP_URL', 'http://localhost:3000')
  vi.stubEnv('BETTER_AUTH_SECRET', 'only-for-this-test-only-for-this-test')
  vi.stubEnv('REGISTRATION_OPEN', 'true')
  const now = new Date()
  mongo.tables = {
    user: [{ id: 'u1', name: '', email: KNOWN, emailVerified: true, createdAt: now, updatedAt: now }],
    session: [],
    account: [],
    verification: [],
    passkey: [],
    rateLimit: [],
  }
  mongo.counts.clear()
  mailed.length = 0
  visitor = 0
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('asking for a sign-in code', () => {
  it('sends five codes, and says why there is no sixth', async () => {
    const answers = await times(6, () => askForCode(NEW))

    expect(answers.slice(0, 5)).toEqual(Array(5).fill(SENT))
    expect(answers[5]).toEqual(REFUSAL)
    expect(mailed).toEqual(Array(5).fill(NEW))
  })

  it('counts an address in capitals as the same address', async () => {
    await times(5, () => askForCode(NEW))

    expect(await askForCode(NEW.toUpperCase())).toEqual(REFUSAL)
    expect(mailed).toHaveLength(5)
  })

  it.each(['true', 'false'])(
    'answers the same with and without an account, REGISTRATION_OPEN=%s',
    async (open) => {
      vi.stubEnv('REGISTRATION_OPEN', open)

      const known = await times(6, () => askForCode(KNOWN))
      const unknown = await times(6, () => askForCode(NEW))

      expect(known[5]).toEqual(REFUSAL)
      expect(unknown).toEqual(known)
    },
  )

  it('calls a malformed address invalid every time, and does not count it', async () => {
    const answers = await times(6, () => askForCode(` ${NEW} `))

    expect(answers.map((a) => a.status)).toEqual(Array(6).fill(400))
    expect(answers[5].body.message).toBe('Invalid email')
    expect(mongo.counts.size).toBe(0)
  })

  it('refuses a body without an email, and does not count it', async () => {
    const answer = await post(SEND_CODE, { type: 'sign-in' })

    expect(answer.status).toBe(400)
    expect(answer.body.code).toBe('VALIDATION_ERROR')
    expect(mongo.counts.size).toBe(0)
  })

  it('counts a call from the server once', async () => {
    const auth = await loadAuth()

    await auth.api.sendVerificationOTP({ body: { email: NEW, type: 'sign-in' } })

    expect([...mongo.counts]).toEqual([[NEW, 1]])
  })
})

describe('the reset routes the app does not use', () => {
  it.each(['/email-otp/request-password-reset', '/forget-password/email-otp'])(
    'a request on %s takes nothing from the five sign-in codes',
    async (path) => {
      await post(path, { email: KNOWN })
      await post(path, { email: NEW })

      const known = await times(5, () => askForCode(KNOWN))
      const unknown = await times(5, () => askForCode(NEW))

      expect(known).toEqual(Array(5).fill(SENT))
      expect(unknown).toEqual(known)
    },
  )
})

describe('the check in the callback', () => {
  it.each([
    ['no context', undefined],
    ['an unknown path', { path: '/some/other-route' }],
  ])('checks the limit in the callback when it is called with %s', async (_, ctx) => {
    const auth = await loadAuth()
    const plugin = auth.options.plugins.find((p) => p.id === 'email-otp')
    const { sendVerificationOTP } = (
      plugin as unknown as {
        options: { sendVerificationOTP: (data: unknown, ctx?: unknown) => Promise<void> }
      }
    ).options
    const send = () => sendVerificationOTP({ email: NEW, otp: '123456', type: 'sign-in' }, ctx)

    await times(5, send)

    await expect(send()).rejects.toThrow(REFUSAL.body.message)
    expect(mailed).toHaveLength(5)
  })
})
