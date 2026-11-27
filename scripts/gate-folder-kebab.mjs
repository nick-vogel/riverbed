// reader-v4 gate — per-folder kebab: rename + delete (with the feeds-to-Unsorted
// cascade) + a 6s Undo that recreates the folder and restores its feeds.
//   - a real folder row exposes a ⋮ menu; the Unsorted pseudo-folder does NOT;
//   - Rename edits in place and the sidebar shows the new name;
//   - Delete removes the folder, its feeds land in Unsorted (never orphaned),
//     and Undo recreates the folder with the same feeds back inside it.
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = { email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test', password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1' }

let failures = 0
const assert = (c, m) => { if (c) console.log(`ok: ${m}`); else { failures++; console.error(`FAIL: ${m}`) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, json: await res.json().catch(() => null) }
}
const adminLogin = async (c) => (await api('POST', '/users/login', { body: c })).json?.token ?? null
let adminToken = await adminLogin(ADMIN)
if (!adminToken) { const f = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } }); adminToken = f.json?.token ?? (await adminLogin(ADMIN)) }
if (!adminToken) { console.error('gate-folder-kebab: cannot bootstrap admin'); process.exit(1) }

const { MongoClient } = await import('mongodb')
const cl = new MongoClient(MONGO); await cl.connect(); await cl.db().collection('rateLimit').deleteMany({}); await cl.db().collection('authOtpCounters').deleteMany({}); await cl.close()

const stamp = Date.now()
const feed = (await api('POST', '/feeds', { token: adminToken, body: { canonicalUrl: `fk-${stamp}.invalid/f`, url: `https://fk-${stamp}.invalid/f`, title: 'Kebab Outlet' } })).json?.doc?.id
const itemId = (await api('POST', '/items', { token: adminToken, body: { feed, guidHash: `fk-${stamp}-0`, title: 'Kebab item', url: `https://fk-${stamp}.invalid/0`, publishedAt: '2026-05-01T00:00:00.000Z' } })).json?.doc?.id
// A second feed, left ungrouped, so an Unsorted row is present to prove it has no kebab.
const feed2 = (await api('POST', '/feeds', { token: adminToken, body: { canonicalUrl: `fk-${stamp}-2.invalid/f`, url: `https://fk-${stamp}-2.invalid/f`, title: 'Ungrouped Outlet' } })).json?.doc?.id
await api('POST', '/items', { token: adminToken, body: { feed: feed2, guidHash: `fk-${stamp}-2-0`, title: 'Ungrouped item', url: `https://fk-${stamp}-2.invalid/0`, publishedAt: '2026-05-02T00:00:00.000Z' } })
assert(Boolean(feed && itemId && feed2), 'fixture feeds + items created')

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email); await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 12 && !otp; i++) { const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json()); otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]; if (!otp) await sleep(400) }
  await page.fill('input[inputmode="numeric"]', otp); await page.click('button:text-is("Sign in")'); await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const email = `fk-${stamp}@riverbed.test`
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()
await otpLogin(page, email)
// A user-owned folder with the feed inside it (so the folder shows with a count).
const folderId = (await ctx.request.post(`${BASE}/api/folders`, { data: { name: 'Tech' } }).then((r) => r.json()))?.doc?.id
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed, folder: folderId, mode: 'triage' } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feed2, mode: 'triage' } }) // ungrouped
const dismiss = async () => { const n = page.locator('[data-testid="passkey-prompt"] button:text-is("Not now")'); if (await n.count()) { await n.click(); await sleep(250) } }

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' }); await dismiss(); await sleep(400)
assert((await page.locator(`[data-testid="folder-row"][data-folder-id="${folderId}"]`).count()) === 1, 'the Tech folder renders in the sidebar')

// ---------- the Unsorted pseudo-folder has NO kebab ----------
const ungrouped = page.locator('[data-testid="folder-group"]', { has: page.locator('[data-folder-id=""]') })
if (await ungrouped.count()) {
  await ungrouped.first().hover()
  assert((await ungrouped.first().locator('[data-testid="folder-row-menu-trigger"]').count()) === 0, 'the Unsorted pseudo-folder has NO rename/delete kebab')
} else {
  console.log('ok: (no Unsorted row present to check — skipped)')
}

// A second (empty) folder "Zebra" so folder ordering is observable. It lives in
// the sidebar via the empty-folder merge path — exactly the path that was NOT
// globally sorted before the reader-v4 fix.
const zebraId = (await ctx.request.post(`${BASE}/api/folders`, { data: { name: 'Zebra' } }).then((r) => r.json()))?.doc?.id
await page.reload({ waitUntil: 'networkidle' }); await dismiss(); await sleep(500)
const folderIdOrder = () => page.locator('[data-testid="folder-row"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-folder-id')))
const idxOf = (order, id) => order.indexOf(id)

// ---------- rename (and re-sort) ----------
const order0 = await folderIdOrder()
assert(idxOf(order0, folderId) < idxOf(order0, zebraId), 'before rename: "Tech" sorts before "Zebra"')
const group = page.locator('[data-testid="folder-group"]', { has: page.locator(`[data-folder-id="${folderId}"]`) })
await group.hover()
await page.locator(`[data-testid="folder-row-menu-trigger"][data-folder-id="${folderId}"]`).click()
await page.locator('[data-testid="rename-folder"]').click(); await sleep(200)
assert((await page.locator('[data-testid="folder-rename-input"]').count()) === 1, 'Rename opens an inline input on the folder row')
await page.locator('[data-testid="folder-rename-input"]').fill('Zulu')
await page.locator('[data-testid="confirm-folder-rename"]').click(); await sleep(700)
const label = (await page.locator(`[data-testid="folder-row"][data-folder-id="${folderId}"]`).innerText()).replace(/\s+/g, ' ')
assert(/zulu/i.test(label), `the folder shows its new name (got "${label.trim()}")`)
// the fix: the renamed folder re-sorts globally — "Zebra" now precedes "Zulu".
const order1 = await folderIdOrder()
assert(idxOf(order1, zebraId) < idxOf(order1, folderId), 'after rename to "Zulu": folders re-sort so "Zebra" precedes it')

// ---------- delete → feeds to Unsorted → Undo restores ----------
await group.hover()
await page.locator(`[data-testid="folder-row-menu-trigger"][data-folder-id="${folderId}"]`).click()
await page.locator('[data-testid="delete-folder"]').click(); await sleep(800)
assert((await page.locator(`[data-testid="folder-row"][data-folder-id="${folderId}"]`).count()) === 0, 'the folder row is gone after delete')
const subs = await ctx.request.get(`${BASE}/api/subscriptions?where[folder][equals]=${folderId}&depth=0`).then((r) => r.json())
assert((subs?.docs?.length ?? 0) === 0, 'no subscription still points at the deleted folder (feeds moved to Unsorted)')
const feedStillSubscribed = await ctx.request.get(`${BASE}/api/subscriptions?where[feed][equals]=${feed}&depth=0`).then((r) => r.json())
assert((feedStillSubscribed?.docs?.length ?? 0) === 1 && feedStillSubscribed.docs[0].folder == null, 'the feed itself survives, now ungrouped (never orphaned)')

const undo = page.locator('[data-sonner-toast] button:has-text("Undo")')
assert((await undo.count()) >= 1, 'an Undo affordance is shown after delete')
await undo.first().click(); await sleep(1000)
const restored = await ctx.request.get(`${BASE}/api/folders?where[name][equals]=Zulu&depth=0`).then((r) => r.json())
assert((restored?.docs?.length ?? 0) === 1, 'Undo recreated the Zulu folder (a fresh doc)')
const restoredId = restored.docs[0].id
const restoredSubs = await ctx.request.get(`${BASE}/api/subscriptions?where[folder][equals]=${restoredId}&depth=0`).then((r) => r.json())
assert((restoredSubs?.docs?.length ?? 0) === 1, 'Undo moved the feed back into the restored folder')

await browser.close()
if (failures > 0) { console.error(`gate-folder-kebab: ${failures} failure(s)`); process.exit(1) }
console.log('gate-folder-kebab: all assertions passed')
