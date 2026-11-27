// Phase 4 Step 4 gate: extraction on first open (AC 18), the no-error
// fallback for a hostile/paywalled source (AC 19), and no re-fetch on
// reopen (AC 20). Fixture feeds/items are admin-created directly (same
// technique as gate-poll.mjs's broken-feed fixture) so the extractable and
// hostile URLs are controlled, not dependent on a live RSS feed's current
// content.
import { chromium } from 'playwright'
import { MongoClient, ObjectId } from 'mongodb'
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
  console.error('gate-extraction: cannot bootstrap admin')
  process.exit(1)
}

{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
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

const stamp = Date.now()

const mkFixture = async (name, url) => {
  const feed = await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `gate-extraction-${name}-${stamp}.invalid/feed`, url: `https://gate-extraction-${name}-${stamp}.invalid/feed`, title: `Extraction fixture: ${name}` },
  })
  const feedId = feed.json?.doc?.id
  const item = await api('POST', '/items', {
    token: adminToken,
    body: { feed: feedId, guidHash: `gate-extraction-${name}-${stamp}`, title: `Test article: ${name}`, url, summary: `Fallback summary for ${name}`, extractionStatus: 'none' },
  })
  return { feedId, itemId: item.json?.doc?.id }
}

const extractable = await mkFixture('extractable', 'https://en.wikipedia.org/wiki/RSS')
const hostile = await mkFixture('hostile', 'https://www.bloomberg.com/news/articles/2023-01-01/test-article')
assert(Boolean(extractable.itemId) && Boolean(hostile.itemId), 'admin fixtures created (extractable + hostile items)')

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext()
const page = await ctx.newPage()
await otpLogin(page, `gate-extraction-${stamp}@riverbed.test`)

await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: extractable.feedId } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: hostile.feedId } })

// AC 18: known-extractable article — full text renders, extractionStatus=ok.
const open1 = await (await ctx.request.post(`${BASE}/app-items/${extractable.itemId}/open`)).json()
assert(open1.ok && open1.status === 'ok' && !open1.cached, `extractable article: extraction succeeded on first open (status=${open1.status})`)
assert(Boolean(open1.html && open1.html.length > 200), `extracted html has real body content (${open1.html?.length} chars)`)
const itemAfter1 = await (await ctx.request.get(`${BASE}/api/items/${extractable.itemId}`)).json()
assert(itemAfter1.extractionStatus === 'ok', `items.extractionStatus persisted as ok (${itemAfter1.extractionStatus})`)

// AC 19: known-hostile source — no error surface, falls back, status=failed.
const open2 = await (await ctx.request.post(`${BASE}/app-items/${hostile.itemId}/open`)).json()
assert(open2.ok === true, 'hostile source: route itself returns ok:true, no error surface')
assert(open2.status === 'failed', `hostile source: extraction status is failed (${open2.status})`)
const itemAfter2 = await (await ctx.request.get(`${BASE}/api/items/${hostile.itemId}`)).json()
assert(itemAfter2.extractionStatus === 'failed', `items.extractionStatus persisted as failed (${itemAfter2.extractionStatus})`)

// AC 20: reopen the extractable article — cached, not re-fetched.
const open3 = await (await ctx.request.post(`${BASE}/app-items/${extractable.itemId}/open`)).json()
assert(open3.ok && open3.status === 'ok' && open3.cached === true, 'reopen serves cached extractedHtml (cached=true, no re-fetch)')
assert(open3.html === open1.html, 'cached html identical to the original extraction')

// ---- over-cap open: clamped, not thrown ------------------------------------
//
// This route used to repeat the save path's write inline, raw and unguarded,
// against a field that caps at 1,000,000 characters. Opening any article whose
// extracted HTML exceeded the cap therefore threw out of the handler and the
// reader got a 500 on an article that had extracted perfectly well. It now
// routes through `cacheExtractionResult`, which clamps.
//
// Same fixture gate-save uses: measured 2026-07-25 this page extracts to
// ~1,340,000 chars, genuinely over the cap. Live-fetched, because the SSRF
// guard resolves and rejects private addresses, so a locally-served fixture
// cannot reach this code path at all.
const CAP = 1_000_000
const huge = await mkFixture('overcap', 'https://en.wikipedia.org/wiki/List_of_Latin_phrases_(full)')
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: huge.feedId } })

// JSDOM + Readability on a document this size is slow; the open route is
// deliberately unbounded (unlike the save path), so give it real room.
const hugeRes = await ctx.request.post(`${BASE}/app-items/${huge.itemId}/open`, { timeout: 120_000 })
assert(hugeRes.status() === 200, `an over-cap article opens: HTTP 200, not a throw (${hugeRes.status()})`)
const hugeBody = hugeRes.ok() ? await hugeRes.json() : {}
assert(hugeBody.ok === true && hugeBody.status === 'ok', `over-cap open reports success (${hugeBody.status})`)

// Anti-vacuity, and the tripwire the handoff asked for: the marker is only ever
// prepended when the extraction genuinely exceeded the cap. If Wikipedia ever
// shrinks this page below 1,000,000 chars the fixture stops exercising the
// clamp, and THIS assertion fails loudly rather than the gate passing green on
// a case it no longer covers.
assert(
  typeof hugeBody.html === 'string' && hugeBody.html.includes('[Truncated. Full article at'),
  'the over-cap fixture really is over the cap (response carries the truncation marker)',
)
assert(
  (hugeBody.html?.length ?? 0) > 1000 && (hugeBody.html?.length ?? 0) <= CAP,
  `the response HTML is clamped within the cap and still has an article (${hugeBody.html?.length ?? 0} chars)`,
)

const mongo = new MongoClient(MONGO)
await mongo.connect()
const hugeRow = await mongo.db().collection('items').findOne({ _id: new ObjectId(huge.itemId) })
await mongo.close()

assert(hugeRow?.extractionStatus === 'ok', `the over-cap extraction is stored honestly as ok (${hugeRow?.extractionStatus})`)
assert(
  (hugeRow?.extractedHtml?.length ?? 0) > 1000 && (hugeRow?.extractedHtml?.length ?? 0) <= CAP,
  `the stored row is within the field cap (${hugeRow?.extractedHtml?.length ?? 0} chars)`,
)
assert(
  hugeRow?.extractedHtml?.includes('[Truncated. Full article at'),
  'the stored HTML degrades visibly, carrying a marker naming the source',
)

// First open and every later open must agree about what the article is. Before
// the response was clamped too, a reader saw the full 1.34M-char article once
// and a clamped one on every subsequent open of the same item.
const hugeReopen = await (await ctx.request.post(`${BASE}/app-items/${huge.itemId}/open`, { timeout: 30_000 })).json()
assert(hugeReopen.cached === true, 'the over-cap extraction was actually cached, so reopen is served from the row')
// The length check is not decoration. Compared on equality alone this passes
// when BOTH sides are undefined, which is exactly the state the unfixed route
// leaves behind — it survived its own mutant until this clause was added.
assert(
  typeof hugeReopen.html === 'string' && hugeReopen.html.length > 1000 && hugeReopen.html === hugeBody.html,
  'reopening an over-cap article serves the same HTML the first open returned',
)

await browser.close()
if (failures > 0) {
  console.error(`gate-extraction: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-extraction: all assertions passed')
