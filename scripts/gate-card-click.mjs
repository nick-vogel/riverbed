// Reader v2 Phase 1 Step 3 gate: whole-card click + a11y (AC 3). Proves:
//   (a) clicking a non-headline region of the row (the summary) opens the article;
//   (b) clicking the Mark read control flips state and does NOT open the article
//       (nested controls stop propagation);
//   (c) the row's computed cursor is pointer;
//   (d) no interactive element is nested inside another interactive element on
//       the row (no button-in-button / anchor-in-button).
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
  console.error('gate-card-click: cannot bootstrap admin')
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
    body: { canonicalUrl: `gate-card-${stamp}.invalid/f`, url: `https://gate-card-${stamp}.invalid/f`, title: 'Card Click Outlet' },
  })
).json?.doc?.id
const mk = async (i) =>
  (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedId,
        guidHash: `gate-card-${stamp}-${i}`,
        title: `Card fixture ${i}`,
        url: `https://gate-card.invalid/${i}`,
        summary: `A fixture summary for card ${i}, long enough to click on below the headline.`,
        publishedAt: '2026-01-02T00:00:00.000Z',
      },
    })
  ).json?.doc?.id
const itemA = await mk('a')
const itemB = await mk('b')
assert(Boolean(feedId) && Boolean(itemA) && Boolean(itemB), 'admin fixture feed + items created')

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
await otpLogin(page, `gate-card-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })

const stateFor = async (id) => {
  const all = await ctx.request.get(`${BASE}/api/item-states?limit=200`).then((r) => r.json())
  return all.docs.find((d) => String(typeof d.item === 'object' ? d.item.id : d.item) === String(id)) ?? null
}
const sheetCount = () => page.locator('[data-testid="article-sheet"]').count()

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await page.click(`[data-testid="feed-row"][data-feed-id="${feedId}"]`, { position: { x: 8, y: 8 } })
await sleep(400)
const rowA = page.locator(`[data-testid="unread-item"][data-item-id="${itemA}"]`)
const rowB = page.locator(`[data-testid="unread-item"][data-item-id="${itemB}"]`)
assert((await rowA.count()) === 1 && (await rowB.count()) === 1, 'both fixture rows are in the unread list')

const cursor = await rowA.evaluate((el) => getComputedStyle(el).cursor)
assert(cursor === 'pointer', `(c) row cursor is pointer (${cursor})`)

const nested = await rowA.locator('button button, button a, a button, a a').count()
assert(nested === 0, `(d) no nested interactive elements on the row (${nested})`)

await rowB.hover()
await rowB.locator('[data-testid="mark-read"]').click()
await sleep(400)
assert(Boolean((await stateFor(itemB))?.readAt), '(b) clicking Mark read set readAt')
assert((await sheetCount()) === 0, '(b) clicking Mark read did NOT open the article sheet')

await rowA.locator('p').last().click()
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible', timeout: 5000 }).catch(() => {})
assert((await sheetCount()) === 1, '(a) clicking the summary region opened the article sheet')
const openedId = await page.locator('[data-testid="article-sheet"]').getAttribute('data-item-id')
assert(String(openedId) === String(itemA), `(a) the opened article is the clicked row (${openedId})`)

await browser.close()
if (failures > 0) {
  console.error(`gate-card-click: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-card-click: all assertions passed')
