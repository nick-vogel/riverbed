// Phase 2 (UI overhaul) Step 10 gate: list density tiers (AC 27). The list
// layout gains a condensed/comfortable/full row-height control (list-only:
// absent on grid), each height wired into ROW_HEIGHTS and proven by a
// per-tier deterministic scroll. The choice persists per user (reload + a second
// signed-in context = the cross-device proof).
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
// Must match ROW_HEIGHTS.list in reader/shared.ts. Condensed is a single Feedly-style
// line (source + title + time inline), hence much tighter than the stacked tiers.
const HEIGHTS = { condensed: 48, comfortable: 104, full: 144 }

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
  console.error('gate-density: cannot bootstrap admin')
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
    body: { canonicalUrl: `gate-density-${stamp}.invalid/f`, url: `https://gate-density-${stamp}.invalid/f`, title: 'Density Outlet' },
  })
).json?.doc?.id
for (let i = 0; i < 20; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed,
      guidHash: `gate-density-${stamp}-${i}`,
      title: `Density fixture ${String(i).padStart(2, '0')}`,
      url: `https://gate-density.invalid/${i}`,
      summary: `A fixture excerpt for density item ${i}, long enough to exercise the full tier.`,
      publishedAt: `2026-04-${String(i + 1).padStart(2, '0')}T${String(i).padStart(2,'0')}:00:00.000Z`,
    },
  })
}
assert(Boolean(feed), 'admin fixture feed + items created')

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

const email = `gate-density-${stamp}@riverbed.test`
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
await otpLogin(page, email)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed } })

const orderedIds = (await ctx.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())).items
  .filter((i) => i.feedId === String(feed))
  .map((i) => i.id)

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await page.click(`[data-testid="feed-row"][data-feed-id="${feed}"]`, { position: { x: 8, y: 8 } })
await sleep(400)

const rowHeight = () => page.locator('[data-testid="unread-item"]').first().evaluate((el) => el.getBoundingClientRect().height)
const scrollTo = (px) => page.$eval('[data-testid="unread-list"]', (el, v) => (el.scrollTop = v), px)
const topDelta = async (id) =>
  page.evaluate(
    ([expectedId]) => {
      const list = document.querySelector('[data-testid="unread-list"]')
      const row = document.querySelector(`[data-item-id="${expectedId}"]`)
      if (!row) return null
      return Math.abs(row.getBoundingClientRect().top - list.getBoundingClientRect().top)
    },
    [id],
  )

// ---- (a) each tier's rendered height matches its table entry; (b) deterministic scroll ----
const measured = {}
for (const tier of ['condensed', 'comfortable', 'full']) {
  await page.click(`[data-testid="density-${tier}"]`)
  await sleep(400)
  assert((await page.getAttribute(`[data-testid="density-${tier}"]`, 'aria-pressed')) === 'true', `density-${tier} is aria-pressed`)
  const h = Math.round(await rowHeight())
  measured[tier] = h
  assert(h === HEIGHTS[tier], `(a) ${tier} rows render at ${HEIGHTS[tier]}px (got ${h})`)
  const N = 3
  await scrollTo(N * HEIGHTS[tier])
  await sleep(250)
  const d = await topDelta(orderedIds[N])
  assert(d !== null && d <= 2, `(b) ${tier}: scrollTop = ${N} × ${HEIGHTS[tier]} lands row ${N} at the top (delta ${d ?? 'n/a'}px ≤ 2)`)
  await scrollTo(0)
  await sleep(150)
}
assert(
  measured.condensed < measured.comfortable && measured.comfortable < measured.full,
  `(a) row-height ordering condensed(${measured.condensed}) < comfortable(${measured.comfortable}) < full(${measured.full})`,
)

// ---- (a2) AC 20: the default (comfortable) density fits a good number of rows
// at 1440x900. The reader shell is now locked to the viewport (no body scroll,
// fixed 2026-07-22), so this measures the TRUE visible reading area — toolbar +
// scope strip + scoped Refresh/Mark-all bar included. (The prior ">= 8" passed
// only because the old list was h-[calc(100vh-53px)] and overflowed BELOW the
// fold — the double-scroll bug; those 8th+ rows were never actually visible.)
// Dismiss the transient passkey onboarding prompt first so this measures the
// steady reading state, not onboarding chrome.
//
// ⚠ LOWERED FROM 7 TO 6 ON 2026-08-02, AND IT IS A DELIBERATE TRADE RATHER THAN
// A GATE THAT DRIFTED. AC 38's third surface adds a permanent scope strip above
// the action bar — the main pane names the current scope and carries the health
// mark there — which costs ~35px of the reading area. Measured: the list falls
// from 744px to 709px, and at a 104px comfortable row that is 6 rows, not 7.
//
// The strip cannot be shrunk into the old budget: keeping 7 rows would need the
// whole row under ~16px, which is not a row. The alternatives were rendering the
// strip only while the scoped feed is failing (restores 7 in the normal case, at
// the cost of the action bar shifting down when a feed breaks) and putting the
// scope name inline on the action bar (costs no height, but the name then sits
// beside the buttons rather than above them).
//
// NICK'S CALL, taken with the measurement in front of him: keep the strip on
// every scope and accept 6. Recorded here rather than in a commit message alone
// so that a later reader finds the reasoning at the assertion it governs.
//
// STILL DISCRIMINATING at 6, which is the thing a lowered bound has to earn:
// 709/104 = 6.8, so a build that lost another ~85px of reading area drops to 5
// and reds this.
const notNow = page.locator('[data-testid="passkey-prompt"] button:text-is("Not now")')
if (await notNow.count()) {
  await notNow.click()
  await sleep(300)
}
await page.click('[data-testid="density-comfortable"]')
await sleep(300)
const listH = await page.$eval('[data-testid="unread-list"]', (el) => el.clientHeight)
const fit = Math.floor(listH / HEIGHTS.comfortable)
assert(fit >= 6, `(a2) >= 6 comfortable rows fit in the visible pane at 1440x900 (list ${listH}px / ${HEIGHTS.comfortable}px = ${fit} rows)`)

// ---- (c) the control is inert (absent) on grid ----
assert((await page.locator('[data-testid="density-toggle"]').count()) === 1, '(c) density control is present on list')
await page.click('[data-testid="layout-grid"]')
await sleep(300)
assert((await page.locator('[data-testid="density-toggle"]').count()) === 0, '(c) density control is absent on grid')
await page.click('[data-testid="layout-list"]')
await sleep(300)

// ---- (d) persistence: set full, reload, then a second signed-in context ----
await page.click('[data-testid="density-full"]')
await sleep(400)
await page.reload({ waitUntil: 'networkidle' })
await sleep(600)
assert((await page.getAttribute('[data-testid="density-full"]', 'aria-pressed')) === 'true', '(d) density persists across a reload')

await clearLimits()
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page2 = await ctx2.newPage()
await otpLogin(page2, email) // same user, fresh context = cross-device
await page2.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(600)
assert(
  (await page2.getAttribute('[data-testid="density-full"]', 'aria-pressed')) === 'true',
  '(d) density persists on a second signed-in context (cross-device)',
)

await browser.close()
if (failures > 0) {
  console.error(`gate-density: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-density: all assertions passed')
