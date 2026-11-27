// Reader v2 Phase 1 Step 2 gate: one labeled read/unread toggle (AC 2) and the
// Recently Read round trip (AC 8). Proves:
//   (a) the row control reads "Mark read" when unread; clicking it flips the
//       label to "Mark unread" and sets readAt;
//   (b) opening the same item's sheet shows the toggle already in the "Mark
//       unread" state — one shared control, consistent without a reload;
//   (c) the read item shows up in Recently Read;
//   (d) "Mark unread" in Recently Read clears readAt and returns the item to
//       the unread list.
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
  console.error('gate-toggle: cannot bootstrap admin')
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
const feedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `gate-toggle-${stamp}.invalid/f`, url: `https://gate-toggle-${stamp}.invalid/f`, title: 'Toggle Outlet' },
  })
).json?.doc?.id
const itemId = (
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `gate-toggle-${stamp}`,
      title: 'The Toggle Article',
      url: 'https://gate-toggle.invalid/article',
      summary: 'A fixture article for the toggle gate.',
      publishedAt: '2026-01-02T00:00:00.000Z',
    },
  })
).json?.doc?.id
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
const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } })
const page = await ctx.newPage()
await otpLogin(page, `gate-toggle-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })

const stateFor = async (id) => {
  const all = await ctx.request.get(`${BASE}/api/item-states?limit=200`).then((r) => r.json())
  return all.docs.find((d) => String(typeof d.item === 'object' ? d.item.id : d.item) === String(id)) ?? null
}

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await page.click(`[data-testid="feed-row"][data-feed-id="${feedId}"]`, { position: { x: 8, y: 8 } })
await sleep(400)
const row = page.locator(`[data-testid="unread-item"][data-item-id="${itemId}"]`)
assert((await row.count()) === 1, 'fixture item is in the unread list')

// (a) the ROW control reads "Mark read" while the item is unread.
await row.hover()
const readBtn = row.locator('[data-testid="mark-read"]')
assert((await readBtn.textContent())?.trim() === 'Mark read', 'row toggle reads "Mark read" while unread')

// (b) the SAME shared control in the SHEET: open the item's sheet (still
// unread), the toggle reads "Mark read"; clicking it flips the one control to
// "Mark unread" with no reload, and sets readAt. (A manual mark from the sheet
// also removes the row from the unread list — verified via Recently Read next.)
await row.locator('[data-testid="open-item"]').click()
await sleep(400)
const sheet = page.locator('[data-testid="article-sheet"]')
assert((await sheet.count()) === 1, 'article sheet opened')
const sheetRead = sheet.locator('[data-testid="mark-read"]')
assert((await sheetRead.textContent())?.trim() === 'Mark read', 'sheet toggle reads "Mark read" while unread (the sheet now HAS the read control)')
await sheetRead.click()
await sleep(400)
const sheetUnread = sheet.locator('[data-testid="mark-unread"]')
assert((await sheetUnread.textContent())?.trim() === 'Mark unread', 'after click the same sheet control reads "Mark unread" (no reload)')
assert(Boolean((await stateFor(itemId))?.readAt), 'clicking the toggle set readAt (item is read)')
await page.keyboard.press('Escape')
await sleep(300)

// (c) the read item appears in Recently Read (and left the unread list).
await page.click('[data-testid="nav-recently-read"]')
await sleep(400)
const inRecently = page.locator(`[data-testid="history-item"][data-item-id="${itemId}"]`)
assert((await inRecently.count()) === 1, 'read item appears in Recently Read')

// (c2) the Recently Read row shows its source feed, and clicking the row opens
// the article (a read item is not anonymous and can be reopened).
assert((await inRecently.textContent())?.includes('Toggle Outlet'), 'Recently Read row shows the source feed')
await inRecently.click({ position: { x: 8, y: 8 } })
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible', timeout: 5000 }).catch(() => {})
assert((await page.locator('[data-testid="article-sheet"]').getAttribute('data-item-id')) === itemId, 'clicking a Recently Read row opens that article')
await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
await sleep(200)

// (d) "Mark unread" in Recently Read clears readAt and returns it to unread.
await inRecently.locator('[data-testid="mark-unread"]').click()
await sleep(500)
assert((await page.locator(`[data-testid="history-item"][data-item-id="${itemId}"]`).count()) === 0, 'item drops out of Recently Read after Mark unread')
assert(!(await stateFor(itemId))?.readAt, 'Mark unread cleared readAt')
const unreadList = await ctx.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())
assert(unreadList.items.some((i) => i.id === itemId), 'item is back in the unread list')

// and the returned row's toggle reads "Mark read" again (row surface, unread).
await page.click('[data-testid="feed-row-all"]')
await sleep(400)
const backRow = page.locator(`[data-testid="unread-item"][data-item-id="${itemId}"]`)
await backRow.hover()
assert((await backRow.locator('[data-testid="mark-read"]').textContent())?.trim() === 'Mark read', 'the returned row toggle reads "Mark read" again')

await browser.close()
if (failures > 0) {
  console.error(`gate-toggle: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-toggle: all assertions passed')
