// Reader v3 Phase 3 gate — sheet read-time (AC 17-18).
//   (17) the article sheet shows "~N min read" computed from the extracted body
//        at 225 wpm (round, 1-min floor): a 450-word body => 2 min, 100-word => 1.
//   (18) NO read-time appears on list rows or grid cards (no body at list time).
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = { email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test', password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1' }

let failures = 0
const assert = (cond, m) => { if (cond) console.log(`ok: ${m}`); else { failures += 1; console.error(`FAIL: ${m}`) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, json: await res.json().catch(() => null) }
}
const adminLogin = async (c) => (await api('POST', '/users/login', { body: c })).json?.token ?? null
let adminToken = await adminLogin(ADMIN)
if (!adminToken) { const f = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } }); adminToken = f.json?.token ?? (await adminLogin(ADMIN)) }
if (!adminToken) { console.error('gate-sheet-readtime: cannot bootstrap admin'); process.exit(1) }

const { MongoClient } = await import('mongodb')
const c = new MongoClient(MONGO); await c.connect(); await c.db().collection('rateLimit').deleteMany({}); await c.db().collection('authOtpCounters').deleteMany({}); await c.close()

const stamp = Date.now()
const feed = (await api('POST', '/feeds', { token: adminToken, body: { canonicalUrl: `rt-${stamp}.invalid/f`, url: `https://rt-${stamp}.invalid/f`, title: 'ReadTime Outlet' } })).json?.doc?.id
// Two items with KNOWN extracted word counts (seed extractedHtml + status ok so
// /open returns the cached body deterministically, no live extraction).
const mkItem = async (i, words, title) => {
  const id = (await api('POST', '/items', { token: adminToken, body: { feed, guidHash: `rt-${stamp}-${i}`, title, url: `https://rt-${stamp}.invalid/${i}`, publishedAt: `2026-05-0${i + 1}T00:00:00.000Z` } })).json?.doc?.id
  const html = `<p>${Array(words).fill('word').join(' ')}</p>`
  await api('PATCH', `/items/${id}`, { token: adminToken, body: { extractionStatus: 'ok', extractedHtml: html, extractedAt: new Date().toISOString() } })
  return id
}
const item450 = await mkItem(0, 450, 'Four-Fifty Words') // 450/225 = 2 → "~2 min read"
const item100 = await mkItem(1, 100, 'Hundred Words')     // round(100/225)=0 → floor 1 → "~1 min read"
precondition(Boolean(feed && item450 && item100), 'fixture feed + two known-length items created')

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email); await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 12 && !otp; i++) { const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json()); otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]; if (!otp) await sleep(400) }
  await page.fill('input[inputmode="numeric"]', otp); await page.click('button:text-is("Sign in")'); await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const email = `rt-${stamp}@riverbed.test`
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
await otpLogin(page, email)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
const nn = page.locator('[data-testid="passkey-prompt"] button:text-is("Not now")'); if (await nn.count()) { await nn.click(); await sleep(250) }

// ---------- AC 18: no read-time on list rows or grid cards ----------
const listShown = await page.waitForSelector('[data-testid="unread-item"]', { timeout: 5000 }).then(() => true, () => false)
assert(listShown, '(18) the list rendered, so the check below reads rows')
await sleep(400)
assert((await page.locator('[data-testid="read-time"]').count()) === 0, '(18) no read-time on the list rows')
await page.click('[data-testid="layout-grid"]')
const gridShown = await page.waitForSelector('[data-testid="grid-card"]', { timeout: 5000 }).then(() => true, () => false)
assert(gridShown, '(18) the grid rendered, so the check below reads cards')
await sleep(400)
assert((await page.locator('[data-testid="read-time"]').count()) === 0, '(18) no read-time on grid cards')
await page.click('[data-testid="layout-list"]')
await sleep(300)

// ---------- AC 17: read-time in the sheet, exact ----------
const openByTitle = async (title) => {
  await page.locator('[data-testid="unread-item"]', { hasText: title }).first().click()
  await page.waitForSelector('[data-testid="article-content"]', { state: 'visible', timeout: 8000 })
  await sleep(300)
}
await openByTitle('Four-Fifty Words')
assert((await page.locator('[data-testid="read-time"]').innerText()).trim() === '~2 min read', '(17) 450-word body shows "~2 min read"')
await page.keyboard.press('Escape'); await sleep(300)
await openByTitle('Hundred Words')
assert((await page.locator('[data-testid="read-time"]').innerText()).trim() === '~1 min read', '(17) 100-word body shows "~1 min read" (1-minute floor)')

await browser.close()
if (failures > 0) { console.error(`gate-sheet-readtime: ${failures} failure(s)`); process.exit(1) }
console.log('gate-sheet-readtime: all assertions passed')
