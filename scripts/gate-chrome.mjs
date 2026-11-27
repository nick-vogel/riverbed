// Reader v2 Phase 3 Step 5 gate — chrome fixes (AC 25).
//
// Two assertions, both regression guards against real prior bugs:
//
//  (guard) NO chrome input renders in the reading serif. The reading serif
//    (`--font-serif`, Source Serif 4) is for the article body + the saved
//    why-line DISPLAY only; every INPUT the user types into is chrome and
//    must be `--font-sans` (Geist Sans). The trap is the save-why input that
//    lives INSIDE the article sheet, whose container is `font-serif` — it must
//    override back to sans (reader.tsx:3029). This was fixed in Phase 2 Step 9;
//    this gate keeps it fixed.
//
//  (fix) Dismissing the passkey prompt leaves NO residual bar. The old
//    `h-[calc(100vh-53px)]` shell left a seam when the passkey banner was
//    dismissed; the Steps 2-3 scroll-lock rework (`h-dvh` + flex-fill)
//    removed it. We prove it by the layout: with the banner showing, the app
//    shell is pushed down by the banner's height; once dismissed there must be
//    NOTHING above the shell (its top === 0), and that must SURVIVE A RELOAD
//    (the dismissal is persisted, so a residual band would come back too).
//
// (A separate thin line Nick saw in a Safari private window was browser chrome,
//  not our DOM — non-selectable, and absent in both headless Chromium and
//  WebKit after dismiss+reload. Out of scope here; this gate covers our markup.)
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
  try { json = await res.json() } catch { /* non-JSON */ }
  return { status: res.status, json }
}
const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-chrome: cannot bootstrap admin')
  process.exit(1)
}

// Reset the shared rate-limit + OTP counters, same convention as every gate
// that does an OTP sign-in.
{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const stamp = Date.now()

// A feed + one item, so the serif guard can open a real save-why input (in
// the list AND inside the serif article sheet).
const feedRes = await api('POST', '/feeds', {
  token: adminToken,
  body: {
    canonicalUrl: `gate-chrome-${stamp}.invalid/feed`,
    url: `https://gate-chrome-${stamp}.invalid/feed`,
    title: 'Gate Chrome Outlet',
  },
})
const feedId = feedRes.json?.doc?.id
const itemRes = await api('POST', '/items', {
  token: adminToken,
  body: {
    feed: feedId,
    guidHash: `gate-chrome-${stamp}`,
    title: 'The Gate Chrome Article',
    url: 'https://gate-chrome.invalid/article',
    summary: 'A fixture article for the chrome gate.',
    publishedAt: '2026-01-02T00:00:00.000Z',
  },
})
const itemId = itemRes.json?.doc?.id
assert(Boolean(feedId) && Boolean(itemId), 'admin fixture feed + item created')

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
  await page.waitForURL(`${BASE}/reader`, { timeout: 12000 })
}

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const email = `gate-chrome-${stamp}@riverbed.test`
await otpLogin(page, email)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
await page.reload({ waitUntil: 'networkidle' })

// A fresh account has zero passkeys, so the enrollment prompt shows on /reader.
await page.waitForSelector('[data-testid="passkey-prompt"]', { timeout: 8000 })

// (guard) chrome inputs are sans, never the reading serif.
const isSerif = (family) => /source serif|georgia|times new roman|(^|,|\s)serif(\s|,|$)/i.test(family)
const isSans = (family) => /geist sans|sans-serif/i.test(family)

// Open the article sheet on the fixture item, then reveal its save-why input.
// The sheet is where the reading serif lives (the article body is `font-serif`),
// so it's the surface to check that chrome inputs stay sans. (The why-input sits
// in the sheet's sans sticky header, not the serif body — so the real guard is
// the mounted-input sweep below, which would catch ANY input that resolved to
// the serif; this specific check just documents the sheet input explicitly.)
await page.click('[data-testid="feed-row-all"]')
await page.waitForSelector('[data-testid="unread-item"]', { timeout: 8000 })
await page.locator(`[data-testid="unread-item"][data-item-id="${itemId}"]`).click({ position: { x: 12, y: 12 } })
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
await page.click('[data-testid="article-sheet"] [data-testid="save"]')
await page.waitForSelector('[data-testid="article-sheet"] [data-testid="why-input"]', { state: 'visible' })

const sheetWhyFamily = await page.$eval('[data-testid="article-sheet"] [data-testid="why-input"]', (el) => getComputedStyle(el).fontFamily)
assert(isSans(sheetWhyFamily) && !isSerif(sheetWhyFamily), `sheet save-why input is sans, not the reading serif (${sheetWhyFamily})`)

// The real guard: every input/textarea currently mounted — anywhere on screen,
// including inside the serif article sheet — must resolve to sans, never the
// reading serif. This is what actually pins AC 25's "no chrome input is serif".
const serifInputs = await page.$$eval('input, textarea', (els) =>
  els
    .map((el) => ({ family: getComputedStyle(el).fontFamily, testid: el.getAttribute('data-testid'), type: el.getAttribute('type') }))
    .filter((x) => /source serif|georgia|times new roman/i.test(x.family) || /(^|,|\s)serif(\s|,|$)/i.test(x.family)),
)
assert(serifInputs.length === 0, `no chrome input renders in the reading serif (offenders: ${JSON.stringify(serifInputs)})`)

// Also assert the add-feed dialog's URL input is sans (chrome input the user
// types a feed URL into).
await page.click('[data-testid="close-article"]').catch(() => {})
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' }).catch(() => {})
await page.click('button:has-text("Add feed"), [data-testid="add-feed"]').catch(() => {})
const addFeedInput = await page.$('input[type="url"], [data-testid="add-feed-dialog"] input')
if (addFeedInput) {
  const fam = await addFeedInput.evaluate((el) => getComputedStyle(el).fontFamily)
  assert(isSans(fam) && !isSerif(fam), `add-feed input is sans (${fam})`)
  await page.keyboard.press('Escape').catch(() => {})
} else {
  console.log('note: add-feed input not reachable in this run (non-blocking); sheet + mounted-input checks stand')
}

// (fix) dismissing the passkey prompt leaves no residual bar, across a reload.
const shellTop = () =>
  page.evaluate(() => {
    const el = document.querySelector('[data-testid="sidebar-wrapper"]')
    return el ? Math.round(el.getBoundingClientRect().top) : -1
  })

// With the banner showing, the shell is pushed DOWN by the banner (top > 0) —
// this is the baseline that proves the "top === 0 after dismiss" check has teeth.
await page.waitForSelector('[data-testid="passkey-prompt"]', { timeout: 8000 })
await page.click('[data-testid="passkey-prompt"] >> button:text-is("Not now")')
await page.waitForSelector('[data-testid="passkey-banner"]', { timeout: 8000 })
const topWithBanner = await shellTop()
assert(topWithBanner > 0, `baseline: shell is pushed down while the passkey banner shows (top=${topWithBanner})`)

// Permanent dismiss. Wait for the banner to actually detach (state wait, not a
// fixed delay) before asserting — the shell reflows to top:0 as it leaves.
await page.click('[data-testid="passkey-banner"] >> button:text-is("Do not ask again")')
await page.waitForSelector('[data-testid="passkey-banner"]', { state: 'detached', timeout: 8000 })
assert((await page.$('[data-testid="passkey-banner"]')) === null, 'banner gone after dismiss')
assert((await page.$('[data-testid="passkey-prompt"]')) === null, 'prompt gone after dismiss')
const topAfterDismiss = await shellTop()
assert(topAfterDismiss === 0, `no residual bar: app shell sits at top:0 after dismiss (top=${topAfterDismiss})`)

// Survives a reload — the dismissal is persisted, so a residual band would
// reappear on reload too. Wait for the shell to mount, not a fixed delay.
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="sidebar-wrapper"]', { timeout: 8000 })
assert((await page.$('[data-testid="passkey-banner"]')) === null, 'banner still gone after reload')
assert((await page.$('[data-testid="passkey-prompt"]')) === null, 'prompt still gone after reload')
const topAfterReload = await shellTop()
assert(topAfterReload === 0, `no residual bar after reload: app shell still at top:0 (top=${topAfterReload})`)

await browser.close()
if (failures > 0) {
  console.error(`gate-chrome: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-chrome: all assertions passed')
