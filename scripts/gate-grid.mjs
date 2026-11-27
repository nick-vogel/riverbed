// Phase 3 Step 3 gate: grid view is a real multi-column layout (AC 23). Grid is a
// pure-CSS responsive grid (not virtualized): CSS caps the column count at 3 and
// steps it down to 2 then 1 as the container narrows. Each GridCard is a
// role="row" holding one role="gridcell" and keeps its own
// id/aria-selected/testid/onClick, so keyboard nav (AC 4) stays item-by-item and
// every per-item gate still resolves.
//
// Asserts: (a) grid is multi-column (> 1 card sharing a row's top offset), 3-up
// wide / 2-up medium / 1-up narrow; (b) list is one-per-row, distinct structure;
// (c) ARROW keys advance ONE item at a time; (d) grid-mode axe is clean (the
// grid > row > gridcell contract in particular).
import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { applyTheme, assertThemeApplied } from './lib/readerTheme.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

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
  console.error('gate-grid: cannot bootstrap admin')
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
const feed = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `gate-grid-${stamp}.invalid/f`, url: `https://gate-grid-${stamp}.invalid/f`, title: 'Grid Outlet' },
  })
).json?.doc?.id
for (let i = 0; i < 9; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed,
      guidHash: `gate-grid-${stamp}-${i}`,
      title: `Grid fixture story number ${String(i).padStart(2, '0')} with a title long enough to wrap`,
      url: `https://gate-grid.invalid/${i}`,
      summary: `A fixture excerpt for grid item ${i}. Long enough to fill the clamped summary region of a content-rich card.`,
      publishedAt: `2026-04-${String(i + 1).padStart(2, '0')}T${String(i).padStart(2, '0')}:00:00.000Z`,
    },
  })
}
assert(Boolean(feed), 'admin fixture feed + 9 items created')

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

const email = `gate-grid-${stamp}@riverbed.test`
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1680, height: 950 } })
const page = await ctx.newPage()
await otpLogin(page, email)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed, mode: 'triage' } })

const orderedIds = (await ctx.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())).items
  .filter((i) => i.feedId === String(feed))
  .map((i) => String(i.id))
assert(orderedIds.length >= 6, `unread API returns the seeded items in order (${orderedIds.length})`)

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(400)

// Cards-per-row = the largest group of gridcells sharing a rounded top offset.
const cardsPerRow = () =>
  page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-testid="unread-item"]')]
    const byTop = new Map()
    for (const c of cards) {
      const top = Math.round(c.getBoundingClientRect().top)
      byTop.set(top, (byTop.get(top) || 0) + 1)
    }
    return Math.max(0, ...byTop.values())
  })
const containerWidth = () => page.$eval('[data-testid="unread-list"]', (el) => el.clientWidth)

await page.click('[data-testid="layout-grid"]')
await sleep(500)
assert((await page.locator('[data-testid="grid"]').count()) === 1, '(a) grid renders a CSS grid container')
assert((await page.getAttribute('[data-testid="unread-item"]', 'role')) === 'row', '(a) each card is role="row"')
assert((await page.locator('[data-testid="unread-item"] [role="gridcell"]').count()) > 0, '(a) each card holds a role="gridcell" (grid > row > gridcell)')
{
  const w = await containerWidth()
  const n = await cardsPerRow()
  assert(n === 3, `(a) wide (container ${w}px): 3 cards per row (got ${n})`)
  assert(n > 1, '(a) grid is genuinely multi-column (> 1 per row)')
}

await page.setViewportSize({ width: 980, height: 950 })
await sleep(600)
{
  const w = await containerWidth()
  const n = await cardsPerRow()
  assert(n === 2, `(a2) medium (container ${w}px): 2 cards per row (got ${n})`)
}

await page.setViewportSize({ width: 520, height: 950 })
await sleep(600)
{
  const w = await containerWidth()
  const n = await cardsPerRow()
  assert(n === 1, `(a3) narrow (container ${w}px): 1 card per row (got ${n})`)
}
await page.setViewportSize({ width: 1680, height: 950 })
await sleep(600)

await page.click('[data-testid="layout-list"]')
await sleep(500)
{
  const n = await cardsPerRow()
  assert(n === 1, `(b) list: 1 card per row (got ${n})`)
  assert((await page.locator('[data-testid="grid"]').count()) === 0, '(b) list has no CSS grid container (distinct DOM structure)')
}

await page.click('[data-testid="layout-grid"]')
await sleep(500)
const activeId = () => page.getAttribute('[data-testid="unread-list"]', 'aria-activedescendant')
await page.locator('[data-testid="unread-list"]').focus()
await page.keyboard.press('ArrowRight')
await sleep(200)
const first = await activeId()
await page.keyboard.press('ArrowRight')
await sleep(200)
const second = await activeId()
assert(first === `reader-opt-${orderedIds[0]}`, `(c) first ArrowRight selects item 0 (${first})`)
assert(second === `reader-opt-${orderedIds[1]}`, `(c) second ArrowRight advances ONE item to item 1, not a full bucket (${second})`)

for (const theme of ['light', 'dark']) {
  await applyTheme({ context: ctx, page, base: BASE, theme })
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.click('[data-testid="layout-grid"]')
  await sleep(500)
  // axe's contrast rules read whatever palette is on screen and never check
  // which one it is, so the theme has to be proven before they run.
  await assertThemeApplied({ page, theme, assert, label: `(d) ${theme}` })
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  const fmt = (vs) => vs.map((v) => `${v.id}[${v.impact}]×${v.nodes.length}`).join(', ') || 'none'
  console.log(`  grid axe (${theme}): serious/critical=${serious.length} (${fmt(serious)})`)
  assert(serious.length === 0, `(d) grid-mode axe (${theme}): no serious/critical violations`)
}

await browser.close()
if (failures > 0) {
  console.error(`gate-grid: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-grid: all assertions passed')
