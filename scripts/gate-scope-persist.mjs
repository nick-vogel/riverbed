// Reader v3 Phase 1 gate — scope persistence (AC 1-4).
//   (1) selecting a feed puts ?feed=<id> in the URL; a reload restores that feed
//       scope (URL, active sidebar row, scoped item list, control item absent).
//   (2) same round-trip for a folder scope (?folder=<id>).
//   (3) the SCOPED first paint is SSR-seeded: the raw /reader?feed=<id> HTML
//       carries the scope's items, has the feed row active, does NOT contain a
//       different feed's control item, and does NOT show the "Loading" interim
//       (the first automated no-flash assertion; v2 checked AC 24 by hand only).
//   (4) an invalid/unowned ?feed / ?folder id falls back to All, no error.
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
  console.error('gate-scope-persist: cannot bootstrap admin')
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
const mkFeed = async (slug, title) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: { canonicalUrl: `scope-${slug}-${stamp}.invalid/f`, url: `https://scope-${slug}-${stamp}.invalid/f`, title },
    })
  ).json?.doc?.id
const mkItem = async (feed, slug, i, title) =>
  api('POST', '/items', {
    token: adminToken,
    body: {
      feed,
      guidHash: `scope-${slug}-${stamp}-${i}`,
      title,
      url: `https://scope-${slug}.invalid/${i}`,
      summary: `fixture ${slug} ${i}`,
      publishedAt: `2026-05-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
    },
  })

const feedA = await mkFeed('alpha', 'Alpha Outlet')
const feedB = await mkFeed('beta', 'Beta Outlet')
// Distinctive, greppable titles so string-matching the SSR HTML is unambiguous.
const A_TITLES = ['AlphaItemZero', 'AlphaItemOne', 'AlphaItemTwo', 'AlphaItemThree']
const B_CONTROL = 'BetaControlItemXYZ'
for (let i = 0; i < A_TITLES.length; i++) await mkItem(feedA, 'alpha', i, A_TITLES[i])
await mkItem(feedB, 'beta', 0, B_CONTROL)
await mkItem(feedB, 'beta', 1, 'BetaItemOne')
precondition(Boolean(feedA && feedB), 'fixture feeds + items created')

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 12 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const email = `scope-${stamp}@riverbed.test`
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
await otpLogin(page, email)
// Subscribe both feeds; capture feedA's subscription id to fold it into a folder.
const subA = (await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedA } }).then((r) => r.json()))?.doc?.id
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedB } })

const dismissPrompt = async () => {
  const notNow = page.locator('[data-testid="passkey-prompt"] button:text-is("Not now")')
  if (await notNow.count()) {
    await notNow.click()
    await sleep(250)
  }
}
const listText = () => page.locator('[data-testid="unread-list"]').innerText()
const feedActive = (id) =>
  page.getAttribute(`[data-testid="feed-row"][data-feed-id="${id}"]`, 'data-active').catch(() => null)

// ---------- AC 1: feed scope round-trips through a reload ----------
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await dismissPrompt()
await page.click(`[data-testid="feed-row"][data-feed-id="${feedA}"]`)
await sleep(500)
assert(page.url().includes(`feed=${feedA}`), '(1) selecting feed A sets ?feed=<id> in the URL')
let txt = await listText()
assert(txt.includes('AlphaItemZero') && !txt.includes(B_CONTROL), '(1) feed A scope shows A items, not the B control item')

await page.reload({ waitUntil: 'networkidle' })
await sleep(600)
assert(page.url().includes(`feed=${feedA}`), '(1) ?feed survives a reload')
assert((await feedActive(feedA)) === 'true', '(1) feed A row is active after reload')
txt = await listText()
assert(txt.includes('AlphaItemZero') && !txt.includes(B_CONTROL), '(1) reloaded feed A scope still shows A items only')

// ---------- AC 3: the scoped first paint is SSR-seeded (+ no-flash + negative control) ----------
const ssr = await ctx.request.get(`${BASE}/reader?feed=${feedA}`).then((r) => r.text())
assert(ssr.includes('AlphaItemZero'), '(3) SSR HTML of ?feed=A carries the scoped item (seeded, not client-fetched)')
assert(!ssr.includes(B_CONTROL), '(3) SSR HTML excludes the B control item (negative control, not vacuous)')
assert(!/>\s*Loading…?\s*</.test(ssr), '(3) SSR HTML has no "Loading" interim in the list (no-flash)')
// Read off feed A's own tag: with no scope the All row carries the marker instead.
const ssrFeedA = (ssr.match(/<[^>]*data-testid="feed-row"[^>]*>/g) ?? []).find((tag) => tag.includes(`data-feed-id="${feedA}"`))
assert(Boolean(ssrFeedA?.includes('data-active="true"')), `(3) SSR HTML renders the feed A row with an active scope marker (${ssrFeedA ? 'row found' : 'no row'})`)

// ---------- AC 2: folder scope round-trips through a reload ----------
// Create the folder AS the test user (its cookie), so it is owned by them and
// appears in their sidebar — an admin-owned folder would be user-scoped away.
const folder = (await ctx.request.post(`${BASE}/api/folders`, { data: { name: `Scope Folder ${stamp}` } }).then((r) => r.json()))?.doc?.id
precondition(Boolean(folder), '(2) folder created for the test user')
// Move feed A's subscription into the folder (owner-scoped via the user's cookie).
await ctx.request.patch(`${BASE}/api/subscriptions/${subA}`, { data: { folder } })
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await dismissPrompt()
await sleep(400)
await page.click(`[data-testid="folder-row"][data-folder-id="${folder}"]`)
await sleep(500)
assert(page.url().includes(`folder=${folder}`), '(2) selecting the folder sets ?folder=<id> in the URL')
await page.reload({ waitUntil: 'networkidle' })
await sleep(600)
assert(page.url().includes(`folder=${folder}`), '(2) ?folder survives a reload')
assert(
  (await page.getAttribute(`[data-testid="folder-row"][data-folder-id="${folder}"]`, 'aria-pressed').catch(() => null)) === 'true',
  '(2) folder row is active after reload',
)
txt = await listText()
assert(txt.includes('AlphaItemZero') && !txt.includes(B_CONTROL), '(2) folder scope shows only its feed (A) items')

// ---------- AC 4: invalid/unowned scope id falls back to All, no error ----------
await page.goto(`${BASE}/reader?feed=deadbeefdeadbeefdeadbeef`, { waitUntil: 'networkidle' })
await dismissPrompt()
await sleep(500)
const errorCount = await page.locator('text=/error|something went wrong/i').count()
assert(errorCount === 0, '(4) bad ?feed id renders no error surface')
txt = await listText()
assert(txt.includes('AlphaItemZero') && txt.includes(B_CONTROL), '(4) bad ?feed id falls back to All (both feeds visible)')

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await dismissPrompt()
await sleep(400)
txt = await listText()
assert(txt.includes('AlphaItemZero') && txt.includes(B_CONTROL), '(4) bare /reader still SSR-loads All unchanged')

await browser.close()
if (failures > 0) {
  console.error(`gate-scope-persist: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-scope-persist: all assertions passed')
