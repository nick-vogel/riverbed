import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'

const BASE = 'http://localhost:9999'
const db = { user: [], session: [], account: [], verification: [], rateLimit: [] }
const failingDelete = (options) => {
  const adapter = memoryAdapter(db)(options)
  const refuse = async () => {
    throw new Error('session delete refused')
  }
  return { ...adapter, delete: refuse, deleteMany: refuse }
}
const auth = betterAuth({
  database: failingDelete,
  baseURL: BASE,
  basePath: '/auth',
  secret: 'a-repro-secret-that-is-long-enough-1234',
  emailAndPassword: { enabled: true },
  logger: { disabled: true },
})
const call = (path, { method = 'GET', body, cookie } = {}) =>
  auth.handler(
    new Request(`${BASE}/auth${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: BASE, ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }),
  )
const jar = new Map()
const store = (res) => {
  for (const line of res.headers.getSetCookie()) {
    const [pair, ...attrs] = line.split(';')
    const at = pair.indexOf('=')
    if (attrs.some((a) => /max-age=0/i.test(a))) jar.delete(pair.slice(0, at))
    else jar.set(pair.slice(0, at), pair.slice(at + 1))
  }
}
const cookies = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
const userOf = async (cookie) => (await (await call('/get-session', { cookie })).json())?.user?.id ?? null

store(await call('/sign-up/email', { method: 'POST', body: { email: 'a@example.test', password: 'password-123', name: 'A' } }))
const saved = cookies()
console.log('before logout, signed in:', (await userOf(saved)) !== null)
const out = await call('/sign-out', { method: 'POST', body: {}, cookie: saved })
store(out)
console.log('sign-out status:', out.status)
console.log('gate check (emptied jar) sees a user:', (await userOf(cookies())) !== null)
console.log('replay of the saved cookie sees a user:', (await userOf(saved)) !== null)
