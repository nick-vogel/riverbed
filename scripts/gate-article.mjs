// Reader v2 Phase 1 Step 6 gate: full article + reading typography (AC 9, 10).
// Proves:
//   (a) extracted headings (h1-h6) render as heading elements in the sheet;
//   (b) an extraction failure shows the fallback notice + a prominent source link;
//   (c) the sheet body text computes to >= 17px;
//   (d) a source link sits in the TOP region of the sheet (above the fold);
//   (e) the list sends only the start of a long summary, and the fallback shows all
//       of it, with and without a URL (riverbed#95);
//   (f) when the open request itself fails, the fallback says the rest is missing.
//
// Precondition (recorded 2026-07-20): Mozilla Readability PRESERVES h2-h6 and
// strips h1 (it folds the top h1 into the article title, rendered separately as
// the sheet's own <h1>). So AC 9 is CSS work, not an extraction change. This
// gate SEEDS extractedHtml (admin write) so the heading set is deterministic and
// independent of any live page; h1 is included to prove the CSS covers it too.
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
  console.error('gate-article: cannot bootstrap admin')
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
    body: { canonicalUrl: `gate-article-${stamp}.invalid/f`, url: `https://gate-article-${stamp}.invalid/f`, title: 'Article Outlet' },
  })
).json?.doc?.id

// Heading fixture: seed extractedHtml (with h1-h6 + a paragraph) + status ok.
const headingHtml =
  '<h1>Heading One</h1><p>Intro paragraph with enough words to read comfortably in the sheet.</p>' +
  '<h2>Heading Two</h2><p>Body under h2 with several words for measuring the body font size.</p>' +
  '<h3>Heading Three</h3><p>Body under h3.</p>' +
  '<h4>Heading Four</h4><p>Body under h4.</p>' +
  '<h5>Heading Five</h5><p>Body under h5.</p>' +
  '<h6>Heading Six</h6><p>Body under h6.</p>'
const headingItem = (
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `gate-article-head-${stamp}`,
      title: 'The Heading Article',
      url: 'https://gate-article.invalid/headings',
      summary: 'A fixture with headings.',
      publishedAt: '2026-01-02T00:00:00.000Z',
      extractionStatus: 'ok',
      extractedHtml: headingHtml,
    },
  })
).json?.doc?.id

// 6,000 characters that differ all the way along, with a marker only the end carries.
const SUMMARY_END = 'the-last-words-of-the-summary'
const longSummary = Array.from({ length: 600 }, (_, i) => `word-${String(i).padStart(4, '0')}`).join(' ') + ` ${SUMMARY_END}`

// Failure fixture: an unreachable URL so extraction fails → fallback renders.
const failItem = (
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `gate-article-fail-${stamp}`,
      title: 'The Unextractable Article',
      url: `https://gate-article-fail-${stamp}.invalid/x`,
      summary: longSummary,
      publishedAt: '2026-01-03T00:00:00.000Z',
      extractionStatus: 'none',
    },
  })
).json?.doc?.id
const noUrlItem = (
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `gate-article-nourl-${stamp}`,
      title: 'The Article With No Address',
      summary: longSummary,
      publishedAt: '2026-01-04T00:00:00.000Z',
      extractionStatus: 'none',
    },
  })
).json?.doc?.id
assert(Boolean(feedId) && Boolean(headingItem) && Boolean(failItem) && Boolean(noUrlItem), 'admin fixture feed + items created (heading seeded, failure pending)')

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
const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } })
const page = await ctx.newPage()
await otpLogin(page, `gate-article-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await page.click(`[data-testid="feed-row"][data-feed-id="${feedId}"]`, { position: { x: 8, y: 8 } })
await sleep(400)

// ---- (a) headings render as heading elements ----
await page.locator(`[data-testid="unread-item"][data-item-id="${headingItem}"]`).click({ position: { x: 14, y: 14 } })
await page.waitForSelector('[data-testid="article-content"]', { state: 'visible' })
await sleep(300)
const content = page.locator('[data-testid="article-sheet"] [data-testid="article-content"]')
for (const h of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']) {
  const n = await content.locator(h).count()
  assert(n >= 1, `(a) extracted <${h}> renders as a heading element (${n})`)
}
// The rule is that a heading outweighs the body text, so the threshold is
// relative to the measured body weight and never a literal weight.
const h2weight = await content.locator('h2').first().evaluate((el) => Number(getComputedStyle(el).fontWeight))
const { bodyWeight, pSize } = await content.locator('p').first().evaluate((el) => {
  const s = getComputedStyle(el)
  return { bodyWeight: Number(s.fontWeight), pSize: parseFloat(s.fontSize) }
})
assert(
  h2weight > bodyWeight,
  `(a) headings are heavier than the first body paragraph in the article content (h2 ${h2weight} vs p ${bodyWeight})`,
)

// ---- (c) body text computes to >= 17px ----
assert(pSize >= 17, `(c) sheet body text is >= 17px (${pSize}px)`)

// ---- (d) a source link is in the TOP region of the sheet (above the fold) ----
const srcTop = await page.locator('[data-testid="article-sheet"] [data-testid="source-link"]').evaluate((el) => el.getBoundingClientRect().top)
const vh = await page.evaluate(() => window.innerHeight)
assert(srcTop >= 0 && srcTop <= vh, `(d) top source link is within the initial viewport (top=${Math.round(srcTop)}, vh=${vh})`)
assert(srcTop < 400, `(d) top source link sits near the top of the sheet, not the foot (top=${Math.round(srcTop)})`)

await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })

// ---- (b) extraction failure shows the fallback + a prominent source link ----
await page.locator(`[data-testid="unread-item"][data-item-id="${failItem}"]`).click({ position: { x: 14, y: 14 } })
const fallbackVisible = await page
  .waitForSelector('[data-testid="article-fallback"]', { state: 'visible', timeout: 15000 })
  .then(() => true)
  .catch(() => false)
assert(fallbackVisible, '(b) extraction failure renders the fallback notice')
const fbSrc = await page.locator('[data-testid="article-sheet"] [data-testid="source-link"]').count()
assert(fbSrc >= 1, '(b) the source link is still present (prominent) on an extraction failure')

// ---- (e) the list sends the start of a long summary, the sheet shows all of it ----
const { items: listed } = await (await ctx.request.get(`${BASE}/app-reader/unread?feed=${feedId}`)).json()
const inList = listed.find((i) => i.id === failItem)?.summary ?? ''
assert(
  inList.length === 1501 && inList === `${longSummary.slice(0, 1500)}…`,
  `(e) the list sends the first 1,500 characters and an ellipsis (${inList.length} characters)`,
)
const fallback = page.locator('[data-testid="article-sheet"] [data-testid="article-fallback"]')
const fallbackText = async () => ((await fallback.count()) ? await fallback.innerText() : '')
const closeSheet = async () => {
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
}
const openNoUrl = async () => {
  await page.locator(`[data-testid="unread-item"][data-item-id="${noUrlItem}"]`).click({ position: { x: 14, y: 14 } })
  await fallback.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {})
}
assert((await fallbackText()).includes(longSummary), '(e) the fallback shows the whole summary when extraction failed')
await closeSheet()
await openNoUrl()
assert((await fallbackText()).includes(longSummary), '(e) the fallback shows the whole summary of an item with no URL')
await closeSheet()

// ---- (f) the open request itself fails ----
// A context of its own: the reader's service worker sends the POST from its own
// thread, where `route` never sees it.
await page.close()
const offline = await browser.newContext({
  viewport: { width: 1100, height: 900 },
  serviceWorkers: 'block',
  storageState: await ctx.storageState(),
})
const offlinePage = await offline.newPage()
let refused = 0
await offlinePage.route('**/app-items/*/open', (route) => {
  refused += 1
  return route.abort()
})
await offlinePage.goto(`${BASE}/reader?feed=${feedId}`, { waitUntil: 'networkidle' })
await offlinePage.locator(`[data-testid="unread-item"][data-item-id="${noUrlItem}"]`).click({ position: { x: 14, y: 14 } })
const cut = offlinePage.locator('[data-testid="article-sheet"] [data-testid="article-fallback"]')
await cut.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {})
const cutText = (await cut.count()) ? await cut.innerText() : ''
assert(refused === 1, `(f) the open request was refused (${refused})`)
assert(
  cutText.includes(`${longSummary.slice(0, 1500)}…`) && !cutText.includes(SUMMARY_END),
  '(f) a failed open request shows the start of the summary, ending in an ellipsis',
)
assert(cutText.includes('The rest did not load.'), '(f) and says that the rest did not load')

await browser.close()
if (failures > 0) {
  console.error(`gate-article: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-article: all assertions passed')
