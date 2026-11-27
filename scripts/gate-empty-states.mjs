// Phase 3 Step 2 gate: empty states (AC 22). Every empty reader surface is
// promoted from a bare <p> to the signed-off EmptyState (a large serif headline
// + a tinted glyph, and — on the action-bearing surfaces — one control that
// carries the user forward). The load-bearing nuance: no-feeds carries a CTA,
// all-caught-up deliberately does NOT (a satisfied state).
//
// Surfaces asserted here (reachable via navigation):
//   1. zero-feeds unread   — variant no-feeds     — headline + action (Add feed)
//   2. all-caught-up unread — variant all-caught-up — headline ONLY (no action)
//   3. empty Recently Read — variant no-unread    — headline + soft link (Back to unread)
//   4. empty Outbox        — variant no-saved     — headline + soft link (Back to unread)
//
// Surface 5 (v3 Phase 2, AC 11-12): the folder-detail zero-feed inner state is
// now REACHABLE. reader-v3 merges the full owned-folder list (`allFolders`) into
// the canonical `folders` state, so an empty folder appears in the sidebar and
// selects into its folder-detail view — the empty state that was a dead
// defensive branch in v2 is now live-gated here (opening an empty folder shows
// it; moving a feed in makes it show the feed's items; moving back out restores
// the empty state).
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
  console.error('gate-empty-states: cannot bootstrap admin')
  process.exit(1)
}

const { MongoClient } = await import('mongodb')
const clearLimits = async () => {
  const c = new MongoClient(MONGO)
  await c.connect()
  await c.db().collection('rateLimit').deleteMany({})
  await c.db().collection('authOtpCounters').deleteMany({})
  await c.close()
}
await clearLimits()

const stamp = Date.now()
// A feed with NO items — a subscription to it means "has feeds, all caught up".
const emptyFeed = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `gate-empty-${stamp}.invalid/f`, url: `https://gate-empty-${stamp}.invalid/f`, title: 'Caught Up Outlet' },
  })
).json?.doc?.id
assert(Boolean(emptyFeed), 'admin fixture feed (no items) created')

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
const has = (page, sel) => page.locator(sel).count().then((n) => n > 0)

// ---- Surface 1: zero feeds subscribed → no-feeds CTA ----
// A brand-new user with no subscriptions. All view = the no-feeds empty state.
const emailA = `gate-empty-nofeeds-${stamp}@riverbed.test`
const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const pageA = await ctxA.newPage()
await otpLogin(pageA, emailA)
await pageA.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(600)
{
  const es = pageA.locator('[data-testid="empty-state"]')
  assert((await es.count()) > 0, '(1) zero-feeds: an EmptyState renders (not a bare <p>)')
  assert((await es.getAttribute('data-variant')) === 'no-feeds', '(1) zero-feeds: variant is no-feeds')
  assert(await has(pageA, '[data-testid="empty-state"] [data-testid="empty-title"]'), '(1) zero-feeds: has a headline')
  assert(await has(pageA, '[data-testid="empty-state"] [data-testid="empty-action"]'), '(1) zero-feeds: has an action control (Add feed)')
  // The CTA actually opens the add-feed dialog.
  await pageA.click('[data-testid="empty-action"]')
  await sleep(300)
  assert(await has(pageA, '[data-testid="add-feed-dialog"], [role="dialog"]'), '(1) zero-feeds: the CTA opens the add-feed dialog')
  await pageA.keyboard.press('Escape')
  await sleep(200)
}

// ---- Surface 3: empty Recently Read → no-unread + soft link ----
await pageA.click('[data-testid="nav-recently-read"]')
await sleep(400)
{
  const es = pageA.locator('[data-testid="history-list"] [data-testid="empty-state"]')
  assert((await es.count()) > 0, '(3) Recently Read: an EmptyState renders')
  assert((await es.getAttribute('data-variant')) === 'no-unread', '(3) Recently Read: variant is no-unread')
  assert(await has(pageA, '[data-testid="history-list"] [data-testid="empty-title"]'), '(3) Recently Read: has a headline')
  assert(await has(pageA, '[data-testid="history-list"] [data-testid="empty-link"]'), '(3) Recently Read: has an action control (soft link)')
  // The soft link returns to the unread view.
  await pageA.click('[data-testid="history-list"] [data-testid="empty-link"]')
  await sleep(400)
  assert(await has(pageA, '[data-testid="unread-list"], [data-testid="empty-state"][data-variant="no-feeds"]'), '(3) Recently Read: soft link returns to unread')
}

// ---- Surface 4: empty Outbox → no-saved + soft link ----
await pageA.click('[data-testid="nav-outbox"]')
await sleep(400)
{
  const es = pageA.locator('[data-testid="outbox-list"] [data-testid="empty-state"]')
  assert((await es.count()) > 0, '(4) Outbox: an EmptyState renders')
  assert((await es.getAttribute('data-variant')) === 'no-saved', '(4) Outbox: variant is no-saved')
  assert(await has(pageA, '[data-testid="outbox-list"] [data-testid="empty-title"]'), '(4) Outbox: has a headline')
  assert(await has(pageA, '[data-testid="outbox-list"] [data-testid="empty-link"]'), '(4) Outbox: has an action control (soft link)')
}

// ---- Surface 2: has feeds, nothing unread → all-caught-up (headline ONLY) ----
const emailB = `gate-empty-caught-${stamp}@riverbed.test`
await clearLimits()
const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const pageB = await ctxB.newPage()
await otpLogin(pageB, emailB)
await ctxB.request.post(`${BASE}/api/subscriptions`, { data: { feed: emptyFeed, mode: 'triage' } })
await pageB.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(700)
{
  const es = pageB.locator('[data-testid="empty-state"]')
  assert((await es.count()) > 0, '(2) all-caught-up: an EmptyState renders')
  assert((await es.getAttribute('data-variant')) === 'all-caught-up', '(2) all-caught-up: variant is all-caught-up')
  assert(await has(pageB, '[data-testid="empty-state"] [data-testid="empty-title"]'), '(2) all-caught-up: has a headline')
  // The deliberate exception: NO action control at all (nothing to fix).
  assert(!(await has(pageB, '[data-testid="empty-state"] [data-testid="empty-action"]')), '(2) all-caught-up: exposes NO action button (by design)')
  assert(!(await has(pageB, '[data-testid="empty-state"] [data-testid="empty-link"]')), '(2) all-caught-up: exposes NO soft link (by design)')
}

// ---- Surface 5 (AC 11-12): empty folder reachable; move feed in/out ----
const emailC = `gate-empty-folder-${stamp}@riverbed.test`
await clearLimits()
// A feed with one unread item, so it renders under a folder once moved there.
const feedC = (
  await api('POST', '/feeds', { token: adminToken, body: { canonicalUrl: `gate-empty-c-${stamp}.invalid/f`, url: `https://gate-empty-c-${stamp}.invalid/f`, title: 'Movable Outlet' } })
).json?.doc?.id
await api('POST', '/items', { token: adminToken, body: { feed: feedC, guidHash: `gate-empty-c-${stamp}-0`, title: 'Movable item', url: 'https://gate-empty-c.invalid/0', publishedAt: '2026-05-01T00:00:00.000Z' } })
const ctxC = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const pageC = await ctxC.newPage()
await otpLogin(pageC, emailC)
const subC = (await ctxC.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedC, mode: 'triage' } }).then((r) => r.json()))?.doc?.id
const folderF = (await ctxC.request.post(`${BASE}/api/folders`, { data: { name: `Move Target ${stamp}` } }).then((r) => r.json()))?.doc?.id
assert(Boolean(subC && folderF), '(5) fixture: subscription + empty target folder created')

const openFolderF = async () => {
  await pageC.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  const nn = pageC.locator('[data-testid="passkey-prompt"] button:text-is("Not now")')
  if (await nn.count()) {
    await nn.click()
    await sleep(200)
  }
  await sleep(300)
  await pageC.click(`[data-testid="folder-row"][data-folder-id="${folderF}"]`)
  await sleep(500)
}

// (12) opening the empty folder shows the folder-detail zero-feed empty state.
await openFolderF()
{
  const detail = pageC.locator('[data-testid="folder-detail"]')
  assert((await detail.count()) === 1, '(12) opening an empty folder shows folder-detail')
  const es = pageC.locator('[data-testid="folder-detail"] [data-testid="empty-state"]')
  assert((await es.count()) === 1, '(12) folder-detail zero-feed shows a live EmptyState (was unreachable in v2)')
  assert((await es.getAttribute('data-variant')) === 'no-feeds', '(12) folder-detail empty variant is no-feeds')
  assert(await has(pageC, '[data-testid="folder-detail"] [data-testid="empty-action"]'), '(12) folder-detail empty state has an Add-feed action')
}

// (11) move the feed INTO the folder → folder is no longer empty (shows the item).
await ctxC.request.patch(`${BASE}/api/subscriptions/${subC}`, { data: { folder: folderF } })
await openFolderF()
assert((await pageC.locator('[data-testid="folder-detail"]').count()) === 0, '(11) after moving a feed in, the folder is no longer the empty state')
assert((await pageC.locator('[data-testid="unread-item"]').count()) >= 1, "(11) the moved feed's item shows under the folder scope")

// (11) move the feed back OUT → the folder-detail empty state returns.
await ctxC.request.patch(`${BASE}/api/subscriptions/${subC}`, { data: { folder: null } })
await openFolderF()
assert((await pageC.locator('[data-testid="folder-detail"] [data-testid="empty-state"]').count()) === 1, '(11) moving the feed back out restores the empty folder-detail state')

await browser.close()
if (failures > 0) {
  console.error(`gate-empty-states: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-empty-states: all assertions passed')
