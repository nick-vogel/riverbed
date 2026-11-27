// Reader v2 Phase 1 Step 1 gate: the read-model collapse (AC 1, backend of AC 8).
// Proves:
//   (a) the retired `dismiss` action is rejected at the HTTP surface (400);
//   (b) a pre-migration item-states doc (dismissedAt set, readAt empty) lands
//       in GET /app-reader/recently-read after migrate-read-model.mjs runs;
//   (c) the mark endpoint's returned `state` carries neither `pinned` nor
//       `dismissedAt` — read = done, one field.
import { chromium } from 'playwright'
import { MongoClient, ObjectId } from 'mongodb'
import { execFileSync } from 'node:child_process'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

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
  console.error('gate-read-model: cannot bootstrap admin')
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
  body: {
    canonicalUrl: `gate-read-model-${stamp}.invalid/feed`,
    url: `https://gate-read-model-${stamp}.invalid/feed`,
    title: 'Gate Read-Model Outlet',
  },
})
const feedId = feedRes.json?.doc?.id
const mkItem = async (suffix, title) =>
  (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedId,
        guidHash: `gate-read-model-${suffix}-${stamp}`,
        title,
        url: `https://gate-read-model.invalid/${suffix}`,
        summary: `Fixture item ${suffix}.`,
        publishedAt: '2026-01-02T00:00:00.000Z',
      },
    })
  ).json?.doc?.id
const itemMigrate = await mkItem('migrate', 'The migrated dismissed article')
const itemShape = await mkItem('shape', 'The state-shape article')
assert(Boolean(feedId) && Boolean(itemMigrate) && Boolean(itemShape), 'admin fixture feed + items created')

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
await otpLogin(page, `gate-read-model-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
const me = await ctx.request.get(`${BASE}/api/users/me`).then((r) => r.json())
const userId = String(me?.user?.id)
assert(Boolean(userId) && userId !== 'undefined', `reader user id resolved (${userId})`)

// (a) the retired dismiss action is rejected at the HTTP surface.
const dismissRes = await ctx.request.post(`${BASE}/app-items/mark`, { data: { itemId: itemShape, action: 'dismiss' } })
assert(dismissRes.status() === 400, `dismiss action rejected with 400 (${dismissRes.status()})`)

// (c) marking read returns a state shape with readAt only — no pinned, no dismissedAt.
const readRes = await ctx.request.post(`${BASE}/app-items/mark`, { data: { itemId: itemShape, action: 'read' } })
const readJson = await readRes.json()
assert(readRes.status() === 200 && readJson.ok && Boolean(readJson.state?.readAt), 'mark read succeeds and sets readAt')
const stateKeys = Object.keys(readJson.state ?? {})
assert(!stateKeys.includes('pinned') && !stateKeys.includes('dismissedAt'), `returned state carries no pinned/dismissedAt (keys: ${stateKeys.join(',')})`)

// (b) a pre-migration item-states doc (dismissedAt set, readAt empty) is
// backfilled by the migration and then appears in Recently Read.
const mongo = new MongoClient(MONGO)
await mongo.connect()
const states = mongo.db().collection('item-states')
const dismissedAt = new Date('2026-01-05T00:00:00.000Z')
await states.insertOne({
  user: new ObjectId(userId),
  item: new ObjectId(itemMigrate),
  readAt: null,
  dismissedAt,
  createdAt: new Date(),
  updatedAt: new Date(),
})

// Before migration: not in Recently Read (no readAt yet).
const beforeRR = await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())
assert(!beforeRR.items.some((i) => i.id === itemMigrate), 'pre-migration: dismissed item NOT yet in Recently Read')

// Run the real migration script.
execFileSync('node', ['scripts/migrate-read-model.mjs'], { stdio: 'inherit' })

const migratedDoc = await states.findOne({ item: new ObjectId(itemMigrate), user: new ObjectId(userId) })
assert(
  migratedDoc?.readAt && new Date(migratedDoc.readAt).getTime() === dismissedAt.getTime(),
  'migration backfilled readAt = dismissedAt',
)

// Idempotency: a second run changes nothing (0 updated).
const secondRun = execFileSync('node', ['scripts/migrate-read-model.mjs'], { encoding: 'utf8' })
assert(/0 updated/.test(secondRun), 'second migration run reports 0 updated (idempotent)')

const afterRR = await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())
assert(afterRR.ok && afterRR.items.some((i) => i.id === itemMigrate), 'post-migration: dismissed item appears in Recently Read')

// (d) Step 6 AC 7 invariant: a BULK mark-all lands its items in Recently Read
// the same way a single Mark read does — it reuses the one item-states write
// path, so "read = done" applies to the whole batch too.
const bulkItem = (
  await api('POST', '/items', {
    token: adminToken,
    body: { feed: feedId, guidHash: `gate-read-model-bulk-${stamp}`, title: 'Bulk-mark item', url: 'https://gate-read-model.invalid/bulk', publishedAt: '2026-06-01T00:00:00.000Z' },
  })
).json?.doc?.id
assert(Boolean(bulkItem), 'fixture item for the bulk-mark check created')
const bulkMark = await ctx.request.post(`${BASE}/app-items/mark-all`, { data: { action: 'read' } }).then((r) => r.json())
assert(bulkMark.ok && bulkMark.markedIds.includes(bulkItem), 'bulk mark-all marked the fresh item read')
const bulkRR = await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())
assert(bulkRR.items.some((i) => i.id === bulkItem), 'bulk-marked item lands in Recently Read (AC 7 holds for the batch)')

await mongo.close()
await browser.close()
if (failures > 0) {
  console.error(`gate-read-model: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-read-model: all assertions passed')
