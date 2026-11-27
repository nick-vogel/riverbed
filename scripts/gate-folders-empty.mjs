// Reader v3 Phase 2 gate — empty folders + standalone create (AC 9-10).
//   (9)  a zero-feed / zero-unread folder renders in the sidebar; another user's
//        folder is NOT visible (user-scoped).
//   (10) a standalone create-folder affordance creates an empty folder that
//        appears immediately (no reload); a duplicate name in different case
//        silently resolves to the existing folder (no second row).
import { chromium } from 'playwright'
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
  return { status: res.status, json: await res.json().catch(() => null) }
}
const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-folders-empty: cannot bootstrap admin')
  process.exit(1)
}

const { MongoClient } = await import('mongodb')
const c = new MongoClient(MONGO)
await c.connect()
await c.db().collection('rateLimit').deleteMany({})
await c.db().collection('authOtpCounters').deleteMany({})
await c.close()

const stamp = Date.now()
const feed = (
  await api('POST', '/feeds', { token: adminToken, body: { canonicalUrl: `fe-${stamp}.invalid/f`, url: `https://fe-${stamp}.invalid/f`, title: 'FE Outlet' } })
).json?.doc?.id
await api('POST', '/items', { token: adminToken, body: { feed, guidHash: `fe-${stamp}-0`, title: 'FE item', url: 'https://fe.invalid/0', publishedAt: '2026-05-01T00:00:00.000Z' } })
// An admin-owned folder — the cross-user control (must NOT appear for the test
// user). `user` is set explicitly: a raw JWT create doesn't auto-assign the owner
// the way an app cookie session does, and folders require an owner.
const adminId = (await api('GET', '/users/me', { token: adminToken })).json?.user?.id
const adminFolder = (await api('POST', '/folders', { token: adminToken, body: { name: `Admin Only ${stamp}`, user: adminId } })).json?.doc?.id
assert(Boolean(feed && adminFolder), 'fixture feed + admin control folder created')

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 12 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const email = `fe-${stamp}@riverbed.test`
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
await otpLogin(page, email)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed, mode: 'triage' } })
// An EMPTY folder owned by the test user (created via their cookie).
const emptyFolder = (await ctx.request.post(`${BASE}/api/folders`, { data: { name: `Empty Folder ${stamp}` } }).then((r) => r.json()))?.doc?.id
assert(Boolean(emptyFolder), "test user's empty folder created")

const dismiss = async () => {
  const n = page.locator('[data-testid="passkey-prompt"] button:text-is("Not now")')
  if (await n.count()) {
    await n.click()
    await sleep(250)
  }
}
const folderRow = (id) => page.locator(`[data-testid="folder-row"][data-folder-id="${id}"]`)

// ---------- AC 9: empty folder renders; cross-user folder hidden ----------
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await dismiss()
await sleep(400)
assert((await folderRow(emptyFolder).count()) === 1, '(9) the empty folder renders in the sidebar')
assert((await folderRow(adminFolder).count()) === 0, "(9) another user's folder is NOT visible (user-scoped)")
// Clicking the empty folder is reachable (its detail view; AC 12 proven fully in gate-empty-states).
await folderRow(emptyFolder).click()
await sleep(500)
assert((await page.locator('[data-testid="folder-detail"]').count()) === 1, '(9) clicking the empty folder opens its folder-detail view')

// ---------- AC 10: standalone create + case-insensitive duplicate ----------
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await dismiss()
await sleep(300)
const beforeCount = await page.locator('[data-testid="folder-row"]').count()
await page.click('[data-testid="new-folder-button"]')
await page.waitForSelector('[data-testid="new-folder-input"]')
await page.fill('[data-testid="new-folder-input"]', 'Reading List')
await page.press('[data-testid="new-folder-input"]', 'Enter')
await sleep(500)
const afterCreate = await page.locator('[data-testid="folder-row"]').count()
assert(afterCreate === beforeCount + 1, '(10) creating a folder adds it to the sidebar immediately (no reload)')
assert((await page.locator('[data-testid="folder-row"][title="Reading List"]').count()) === 1, '(10) the new folder row is present by name')

// Duplicate in a DIFFERENT case must resolve to the existing folder, no new row.
await page.click('[data-testid="new-folder-button"]')
await page.waitForSelector('[data-testid="new-folder-input"]')
await page.fill('[data-testid="new-folder-input"]', 'READING LIST')
await page.press('[data-testid="new-folder-input"]', 'Enter')
await sleep(500)
assert((await page.locator('[data-testid="folder-row"]').count()) === afterCreate, '(10) a different-case duplicate adds NO second row')
assert((await page.locator('[data-testid="folder-row"][title="Reading List"]').count()) === 1, '(10) still exactly one folder by that name (resolved to existing)')

await browser.close()
if (failures > 0) {
  console.error(`gate-folders-empty: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-folders-empty: all assertions passed')
