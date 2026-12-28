// Phase 2 (UI overhaul) Step 13 gate: accessibility floor (AC 10). Body text and
// interactive chrome meet WCAG AA (contrast + names/roles) in BOTH themes on
// every rebuilt surface, including the six new features. No Lighthouse CLI on
// this machine (see Step 6), so this uses axe-core — the engine Lighthouse's
// accessibility category is built on — and fails on any serious/critical
// violation per surface × theme. Full violation ids are printed for the log.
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
  console.error('gate-a11y: cannot bootstrap admin')
  process.exit(1)
}

{
  const { MongoClient } = await import('mongodb')
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const stamp = Date.now()
const feed = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `gate-a11y-${stamp}.invalid/f`, url: `https://gate-a11y-${stamp}.invalid/f`, title: 'A11y Outlet' },
  })
).json?.doc?.id
const itemIds = []
for (let i = 0; i < 3; i++) {
  const item = await api('POST', '/items', {
    token: adminToken,
    body: {
      feed,
      guidHash: `gate-a11y-${stamp}-${i}`,
      title: `A11y fixture ${i}`,
      url: `https://gate-a11y.invalid/${i}`,
      summary: `A fixture excerpt for the accessibility audit, item ${i}.`,
      publishedAt: `2026-06-0${i + 1}T00:00:00.000Z`,
    },
  })
  itemIds.push(item.json?.doc?.id)
}
assert(Boolean(feed) && itemIds.every(Boolean), 'admin fixture feed + 3 items created')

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

const audit = async (page, label) => {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  const other = results.violations.filter((v) => v.impact !== 'serious' && v.impact !== 'critical')
  const fmt = (vs) => vs.map((v) => `${v.id}[${v.impact}]×${v.nodes.length}`).join(', ') || 'none'
  console.log(`  ${label}: serious/critical=${serious.length} (${fmt(serious)}); other=${other.length} (${fmt(other)})`)
  assert(serious.length === 0, `${label}: no serious/critical WCAG violations`)
}

const browser = await chromium.launch({ headless: true })

// Authed surfaces (/reader, /feeds, /account) in both themes.
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()
await otpLogin(page, `gate-a11y-${stamp}@riverbed.test`)
const sub = await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
assert(sub.ok(), `the fixture user subscribes to the feed (${sub.status()})`)

for (const theme of ['light', 'dark']) {
  await applyTheme({ context: ctx, page, base: BASE, theme })
  for (const path of ['/reader', '/feeds', '/account']) {
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' })
    await sleep(600)
    if (path === '/reader') {
      const rows = await page.locator('[data-testid="unread-item"]').count()
      assert(rows > 0, `/reader (${theme}): the audit sees article rows, not the empty state (${rows})`)
    }
    // Before the audit, not after: axe's contrast rules are the whole point of
    // running each surface twice, and they measure whatever palette is on
    // screen without ever checking which one that is.
    await assertThemeApplied({ page, theme, assert, label: `${path} (${theme})` })
    await audit(page, `${path} (${theme})`)
  }
}

// Pre-auth /login in both themes (fresh contexts).
for (const theme of ['light', 'dark']) {
  const c = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const p = await c.newPage()
  // No user to carry an override here, so the seeded key IS the mechanism on
  // this surface: nothing re-stamps `<html>` after `InitTheme`. The control runs
  // anyway, because that is a claim about /login rather than a fact about it.
  await p.addInitScript((t) => window.localStorage.setItem('payload-theme', t), theme)
  await p.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await sleep(400)
  await assertThemeApplied({ page: p, theme, assert, label: `/login (${theme})` })
  await audit(p, `/login (${theme})`)
  await c.close()
}

// RVBD-105: MarketingLayout supplies the page's one `<main>`, so a route that
// wraps in it must never render its own — a second `<main>` is two landmarks
// of the same role, and it also breaks any `page.locator('main')` call in
// Playwright strict mode. Covers the four public routes gate-a11y otherwise
// never visits at all: `/`, `/features`, `/faq`, `/privacy` (the last two
// through the `$slug` catch-all). The status is asserted because an audit of a
// not-found page says nothing about the real one: run
// `scripts/seed-marketing-copy.mjs` first on a database without these pages.
for (const theme of ['light', 'dark']) {
  for (const path of ['/', '/features', '/faq', '/privacy']) {
    const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
    const p = await c.newPage()
    await p.addInitScript((t) => window.localStorage.setItem('payload-theme', t), theme)
    const res = await p.goto(`${BASE}${path}`, { waitUntil: 'networkidle' })
    await sleep(400)
    assert(res?.status() === 200, `${path} (${theme}): the page itself is served, not a not-found page (${res?.status()})`)
    const mainCount = await p.locator('main').count()
    assert(mainCount === 1, `${path} (${theme}): exactly one <main> landmark (found ${mainCount})`)
    const unseen = await p.$$eval('.rb-reveal', (els) => els.filter((el) => getComputedStyle(el).opacity === '0').length)
    assert(unseen === 0, `${path} (${theme}): every section is visible to the audit (${unseen} at opacity 0)`)
    await assertThemeApplied({ page: p, theme, assert, label: `${path} (${theme})` })
    await audit(p, `${path} (${theme})`)
    await c.close()
  }
}

await browser.close()
if (failures > 0) {
  console.error(`gate-a11y: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-a11y: all surfaces pass (no serious/critical WCAG AA violations, both themes)')
