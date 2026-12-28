// Phase 2 (UI overhaul) Step 7 gate: article-in-a-sheet (AC 26). Opening an
// unread item renders a side SHEET (not a full-bleed overlay): partial width on
// desktop, full width on mobile, the unread list still mounted behind it, dialog
// semantics (role/aria-modal + focus trap), close via button AND Esc, and focus
// returning to the originating row — or its successor after a save from the
// sheet removed it — never the body. Scroll position is preserved across a cycle.
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'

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
  console.error('gate-sheet: cannot bootstrap admin')
  process.exit(1)
}

// Clear rate limits so the OTP login is not throttled.
{
  const { MongoClient } = await import('mongodb')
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
    canonicalUrl: `gate-sheet-${stamp}.invalid/feed`,
    url: `https://gate-sheet-${stamp}.invalid/feed`,
    title: 'Gate Sheet Outlet',
  },
})
const feedId = feedRes.json?.doc?.id
precondition(Boolean(feedId), 'admin fixture feed created')

// Enough items that the list scrolls (list rows are 132px; a ~747px list holds
// ~5), so scroll-restoration is actually exercised.
const N = 12
for (let i = 0; i < N; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `gate-sheet-${stamp}-${i}`,
      title: `Sheet fixture article ${String(i).padStart(2, '0')}`,
      url: `https://gate-sheet.invalid/article-${i}`,
      summary: `Fixture article ${i} for the sheet gate.`,
      publishedAt: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
    },
  })
}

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
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
const page = await ctx.newPage()
await otpLogin(page, `gate-sheet-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await page.click('[data-testid="feed-row-all"]')
await sleep(400)

const activeItemId = () =>
  page.evaluate(() => document.activeElement?.closest('[data-testid="unread-item"]')?.getAttribute('data-item-id') ?? null)
const focusInsideSheet = () => page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="article-sheet"]')))
const scrollTop = () => page.$eval('[data-testid="unread-list"]', (el) => el.scrollTop)

// The visible unread rows in DOM order (the virtualizer renders in list order).
const visibleIds = () => page.$$eval('[data-testid="unread-item"]', (els) => els.map((e) => e.getAttribute('data-item-id')))
let ids = await visibleIds()
precondition(ids.length >= 3, `at least 3 unread rows visible to test (${ids.length})`)

const openRow = async (id) => {
  // Whole-card activation (AC 3): click the row wrapper itself, not a headline
  // button (there is no longer one). Top-left avoids the bottom-right action
  // cluster.
  await page.locator(`[data-testid="unread-item"][data-item-id="${id}"]`).click({ position: { x: 12, y: 12 } })
  await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
  await sleep(250)
}
const sheet = () => page.locator('[data-testid="article-sheet"]')

await openRow(ids[0])
{
  const box = await sheet().boundingBox()
  const vw = page.viewportSize().width
  assert(box.width < vw, `(a) sheet width ${Math.round(box.width)} < viewport ${vw} at 1280 (not full-bleed)`)
}
assert((await page.locator('[data-testid="unread-list"]').count()) === 1, '(b) unread list still in the DOM behind the sheet')
assert((await sheet().getAttribute('role')) === 'dialog', '(c) role="dialog" present')
assert((await sheet().getAttribute('aria-modal')) === 'true', '(c) aria-modal="true" present')
assert(await focusInsideSheet(), '(c) focus landed inside the sheet on open')

const scrollBeforeA = await scrollTop()
await page.click('[data-testid="close-article"]')
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
await sleep(150)
assert((await activeItemId()) === ids[0], '(e) close via button returns focus to the originating row')
assert((await scrollTop()) === scrollBeforeA, `(e) list scroll position preserved across the cycle (${scrollBeforeA})`)

await openRow(ids[0])
await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
await sleep(150)
assert((await activeItemId()) === ids[0], '(d) Esc closes the sheet and returns focus to the originating row')

await page.$eval('[data-testid="unread-list"]', (el) => (el.scrollTop = 264))
await sleep(200)
// Open a row that is FULLY within the viewport at this offset, so the click
// itself doesn't scroll the list (the virtualizer also renders off-screen
// overscan rows, which a click WOULD scroll into view and skew the check).
const scrolledTarget = await page.evaluate(() => {
  const list = document.querySelector('[data-testid="unread-list"]')
  const lr = list.getBoundingClientRect()
  const row = [...document.querySelectorAll('[data-testid="unread-item"]')].find((r) => {
    const b = r.getBoundingClientRect()
    return b.top >= lr.top && b.bottom <= lr.bottom
  })
  return row?.getAttribute('data-item-id') ?? null
})
precondition(Boolean(scrolledTarget), '(e) found a fully-visible row to open while scrolled')
const scrollBeforeB = await scrollTop()
precondition(scrollBeforeB > 0, `(e) the list really scrolled, so there is an offset to restore (${scrollBeforeB})`)
await openRow(scrolledTarget)
await page.click('[data-testid="close-article"]')
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
await sleep(150)
assert((await scrollTop()) === scrollBeforeB, `(e) scroll offset ${scrollBeforeB} restored after an open/close while scrolled`)

await page.$eval('[data-testid="unread-list"]', (el) => (el.scrollTop = 0))
await sleep(200)
ids = await visibleIds()
const originating = ids[0]
const successor = ids[1]
await openRow(originating)
await sheet().locator('[data-testid="save"]').click()
await sheet().locator('[data-testid="why-input"]').fill('Saved from the sheet, for the successor-focus check.')
await sheet().locator('[data-testid="confirm-save"]').click()
await page.waitForSelector(`[data-testid="unread-item"][data-item-id="${originating}"]`, { state: 'detached', timeout: 8000 }).catch(() => {})
await sleep(200)
await page.click('[data-testid="close-article"]')
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
await sleep(150)
const landed = await activeItemId()
assert(landed !== null, '(f) focus after save-from-sheet is on a list row, never the body')
assert(landed === successor, `(f) close after a save from the sheet lands focus on the successor row (${landed} === ${successor})`)

await page.setViewportSize({ width: 390, height: 800 })
await sleep(200)
ids = await visibleIds()
await openRow(ids[0])
{
  const box = await sheet().boundingBox()
  const vw = page.viewportSize().width
  assert(Math.abs(box.width - vw) <= 1, `(g) sheet is full-width at 390 (${Math.round(box.width)} == ${vw})`)
}

await browser.close()
if (failures > 0) {
  console.error(`gate-sheet: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-sheet: all assertions passed')
