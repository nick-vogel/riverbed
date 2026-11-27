// Reader v3 Phase 3 gate — designed loading state (AC 19).
//   - between sheet-open and body render, a shimmer skeleton shows (not the old
//     "Loading…" text); it swaps to the article on resolve.
//   - the loading->loaded swap causes no meaningful layout shift (CLS < 0.1),
//     because the skeleton sits in the same reserved content box.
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
if (!adminToken) { console.error('gate-sheet-loading: cannot bootstrap admin'); process.exit(1) }

const { MongoClient } = await import('mongodb')
const cl = new MongoClient(MONGO); await cl.connect(); await cl.db().collection('rateLimit').deleteMany({}); await cl.db().collection('authOtpCounters').deleteMany({}); await cl.close()

const stamp = Date.now()
const feed = (await api('POST', '/feeds', { token: adminToken, body: { canonicalUrl: `ld-${stamp}.invalid/f`, url: `https://ld-${stamp}.invalid/f`, title: 'Loading Outlet' } })).json?.doc?.id
const mkItem = async (i, title, html) => {
  const id = (await api('POST', '/items', { token: adminToken, body: { feed, guidHash: `ld-${stamp}-${i}`, title, url: `https://ld-${stamp}.invalid/${i}`, publishedAt: `2026-05-0${i + 1}T00:00:00.000Z` } })).json?.doc?.id
  await api('PATCH', `/items/${id}`, { token: adminToken, body: { extractionStatus: 'ok', extractedHtml: html, extractedAt: new Date().toISOString() } })
  return id
}
const idShort = await mkItem(0, 'Short fixture', `<h2>Heading</h2><p>${Array(120).fill('word').join(' ')}</p>`)
// A LONG body (far taller than the skeleton): proves the footer/hint/pager are
// hidden during loading, so their post-load appearance is not a CLS shift.
const idLong = await mkItem(1, 'Long fixture', `<h2>Opening</h2>${Array(30).fill(`<p>${Array(140).fill('word').join(' ')}</p>`).join('')}`)
precondition(Boolean(feed && idShort && idLong), 'fixture feed + short + long extractable items created')

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email); await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 12 && !otp; i++) { const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json()); otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]; if (!otp) await sleep(400) }
  await page.fill('input[inputmode="numeric"]', otp); await page.click('button:text-is("Sign in")'); await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const email = `ld-${stamp}@riverbed.test`
const browser = await chromium.launch({ headless: true })
// Block the PWA service worker so page.route can intercept /open (an SW would
// otherwise serve the fetch and bypass route interception).
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
await otpLogin(page, email)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed, mode: 'triage' } })

// Delay the extraction response so the skeleton is observable, then it swaps.
let openHits = 0
await page.route((url) => url.pathname.startsWith('/app-items/') && url.pathname.endsWith('/open'), async (route) => { openHits += 1; await sleep(900); await route.continue() })

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
const nn = page.locator('[data-testid="passkey-prompt"] button:text-is("Not now")'); if (await nn.count()) { await nn.click(); await sleep(250) }
await page.waitForSelector('[data-testid="unread-item"]', { timeout: 12000 })

// Open an item (with the delayed /open) and measure the loading->loaded swap.
const measureOpen = async (title, checkText) => {
  await page.locator('[data-testid="unread-item"]', { hasText: title }).first().click()
  await page.waitForSelector('[data-testid="article-skeleton"]', { timeout: 4000 })
  if (checkText) {
    precondition(openHits >= 1, '(19) the /open response is delayed so the loading state is observable')
    assert((await page.locator('[data-testid="article-content"]').count()) === 0, '(19) the article body is not yet rendered while the skeleton shows')
    assert((await page.locator('[data-testid="article-sheet"]').getByText('Loading…', { exact: true }).count()) === 0, '(19) the old "Loading…" text is gone')
  }
  await page.evaluate(() => {
    window.__cls = 0
    window.__clsPo = new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value })
    window.__clsPo.observe({ type: 'layout-shift', buffered: false })
  })
  await page.waitForSelector('[data-testid="article-content"]', { state: 'visible', timeout: 6000 })
  await sleep(400)
  const cls = await page.evaluate(() => { window.__clsPo && window.__clsPo.disconnect(); return window.__cls })
  await page.keyboard.press('Escape'); await sleep(300)
  return cls
}

// Short article: the skeleton shows and swaps cleanly.
const clsShort = await measureOpen('Short fixture', true)
assert(clsShort < 0.1, `(19) short-article loading->loaded swap CLS < 0.1 (got ${clsShort.toFixed(4)})`)
// Long article (far taller than the skeleton): the footer/hint/pager are hidden
// during load, so they appear (not shift) on swap — CLS must still hold.
const clsLong = await measureOpen('Long fixture', false)
console.log(`  CLS short=${clsShort.toFixed(4)} long=${clsLong.toFixed(4)}`)
assert(clsLong < 0.1, `(19) LONG-article loading->loaded swap CLS < 0.1 (got ${clsLong.toFixed(4)})`)

await browser.close()
if (failures > 0) { console.error(`gate-sheet-loading: ${failures} failure(s)`); process.exit(1) }
console.log('gate-sheet-loading: all assertions passed')
