// Phase 5 Steps 3+4 gate: API token lifecycle (create returns raw token once,
// authenticates the outbox, 401 on a non-outbox endpoint, revoke then 401s)
// and the outbox round trip (list -> ack -> gone). Cross-tenant token scoping
// (AC 26) is covered by access-matrix.mjs's token case, not re-tested here.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}
const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-tokens: cannot bootstrap admin')
  process.exit(1)
}

{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const stamp = Date.now()

const feedRes = await api('POST', '/feeds', {
  token: adminToken,
  body: { canonicalUrl: `gate-tokens-${stamp}.invalid/feed`, url: `https://gate-tokens-${stamp}.invalid/feed`, title: 'Gate Tokens Outlet' },
})
const feedId = feedRes.json?.doc?.id
const itemRes = await api('POST', '/items', {
  token: adminToken,
  body: {
    feed: feedId,
    guidHash: `gate-tokens-${stamp}`,
    title: 'Gate Tokens Article',
    url: 'https://gate-tokens.invalid/article',
    summary: 'fixture',
    publishedAt: '2026-01-02T00:00:00.000Z',
  },
})
const itemId = itemRes.json?.doc?.id
assert(Boolean(feedId) && Boolean(itemId), 'admin fixture feed + item created')

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 10 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext()
const page = await ctx.newPage()
await otpLogin(page, `gate-tokens-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
await ctx.request.post(`${BASE}/app-save`, { data: { itemId, why: 'gate-tokens fixture why-line' } })

const createRes = await ctx.request.post(`${BASE}/app-tokens`, { data: { label: 'gate-tokens' } })
const createJson = await createRes.json()
assert(createRes.status() === 200 && createJson.ok, `token created (${createRes.status()})`)
const rawToken = createJson.token
assert(typeof rawToken === 'string' && rawToken.length >= 32, 'raw token returned in the create response')
// Newly issued tokens carry the rvbd_ prefix so a leaked token is identifiable
// on sight. The prefix is identifiability only: nothing branches on it, and the
// create-authenticate-revoke-401 sequence below is what proves it still authenticates.
assert(/^rvbd_[0-9a-f]{64}$/.test(rawToken ?? ''), 'raw token matches /^rvbd_[0-9a-f]{64}$/')

const outboxHeaders = (t) => ({ Authorization: `Token ${t}` })

const list1 = await ctx.request.get(`${BASE}/app-outbox`, { headers: outboxHeaders(rawToken) })
const list1Json = await list1.json()
assert(list1.status() === 200 && list1Json.ok, `token authenticates GET /app-outbox (${list1.status()})`)
const pendingIds = (list1Json.items ?? []).map((i) => i.id)
assert(pendingIds.length > 0, `outbox lists at least the fixture save (${pendingIds.length})`)

// AC 24 negative test: same token against a non-outbox endpoint (a Payload
// collection REST endpoint, not an app route) is unauthenticated.
const onSubs = await fetch(`${BASE}/api/subscriptions`, { headers: outboxHeaders(rawToken) })
assert([401, 403].includes(onSubs.status), `token against /api/subscriptions returns 401/403 (${onSubs.status})`)

// Round trip: ack the first pending entry, confirm it's gone from a
// subsequent list; acking again is an idempotent no-op 200, not an error.
const ackTarget = pendingIds[0]
const ackRes = await ctx.request.post(`${BASE}/app-outbox/${ackTarget}/ack`, { headers: outboxHeaders(rawToken) })
assert(ackRes.status() === 200 && (await ackRes.json()).ok, `ack succeeded (${ackRes.status()})`)

const list2 = await ctx.request.get(`${BASE}/app-outbox`, { headers: outboxHeaders(rawToken) })
const list2Ids = ((await list2.json()).items ?? []).map((i) => i.id)
assert(!list2Ids.includes(ackTarget), 'acked entry excluded from a subsequent list')

const ackAgain = await ctx.request.post(`${BASE}/app-outbox/${ackTarget}/ack`, { headers: outboxHeaders(rawToken) })
assert(ackAgain.status() === 200, `re-acking an already-acked entry is an idempotent no-op, not an error (${ackAgain.status()})`)

// Revoke: PATCH via Payload's own generated REST endpoint (ownerOnly +
// forceOwnUser already scope it — no custom revoke route).
const revokeRes = await ctx.request.patch(`${BASE}/api/api-tokens/${createJson.id}`, { data: { revokedAt: new Date().toISOString() } })
assert(revokeRes.status() === 200, `token revoked (${revokeRes.status()})`)

const afterRevoke = await ctx.request.get(`${BASE}/app-outbox`, { headers: outboxHeaders(rawToken) })
assert(afterRevoke.status() === 401, `revoked token 401s on the outbox (${afterRevoke.status()})`)

await browser.close()
if (failures > 0) {
  console.error(`gate-tokens: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-tokens: all assertions passed')
