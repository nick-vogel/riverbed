// v1.5 Phase 1 Step 4 gate: the route/redirect matrix, asserted for BOTH a
// reader-role and an admin-role account (not just one), matching
// access-matrix.mjs's established two-fixture pattern. gate-d-passkey.mjs
// covers the passkey state-machine half; this covers the routing half.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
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
  console.error('gate-pages-relocate: cannot bootstrap admin')
  process.exit(1)
}

// Ensure a published `home` page exists (idempotent).
const homeRes = await api('GET', `/marketing-pages?where[slug][equals]=home&limit=1`, { token: adminToken })
if (!homeRes.json?.docs?.[0]) {
  await api('POST', '/marketing-pages', {
    token: adminToken,
    body: {
      title: 'Riverbed',
      slug: 'home',
      _status: 'published',
      layout: [{ blockType: 'heroWithVideo', heading: 'Riverbed' }],
    },
  })
}

const otpFromMail = async (email) => {
  for (let i = 0; i < 10; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`)
    const json = await res.json()
    const m = (json?.messages ?? []).find((x) => /sign-in code/i.test(x.Subject))
    if (m) return m.Subject.match(/code: (\d+)/)?.[1]
    await sleep(400)
  }
  return null
}

const loginViaOtp = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  const otp = await otpFromMail(email)
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const browser = await chromium.launch({ headless: true })

// --- logged-out matrix -------------------------------------------------
const anonCtx = await browser.newContext()
const anonPage = await anonCtx.newPage()
await anonPage.goto(`${BASE}/`, { waitUntil: 'networkidle' })
assert((await anonPage.$('[data-testid="marketing-page"]')) !== null, 'logged-out `/` is the public homepage')
await anonPage.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
const anonAccountRedirected = await anonPage
  .waitForURL(`${BASE}/login`, { timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(anonAccountRedirected, 'logged-out `/account` redirects to /login')
await anonCtx.close()

// --- reader-role matrix --------------------------------------------------
const stamp = Date.now()
const readerEmail = `gate-relocate-reader-${stamp}@riverbed.test`
const readerCtx = await browser.newContext()
const readerPage = await readerCtx.newPage()
await loginViaOtp(readerPage, readerEmail)

await readerPage.goto(`${BASE}/`, { waitUntil: 'networkidle' })
const readerRootRedirected = await readerPage
  .waitForURL(`${BASE}/reader`, { timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(readerRootRedirected, 'reader-role: visiting `/` directly redirects to /reader')

await readerPage.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
const readerPasskeyListShown = await readerPage
  .waitForSelector('[data-testid="passkey-list"]', { timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(readerPasskeyListShown, 'reader-role: `/account` shows passkey management')

// --- admin-role matrix (promote the SAME session's user, no re-login
// needed — role changes take effect on the next /api/users/me fetch) ------
const meRes = await fetch(`${BASE}/api/users/me`, { headers: { Cookie: (await readerCtx.cookies()).map((c) => `${c.name}=${c.value}`).join('; ') } }).then((r) => r.json())
const readerId = meRes?.user?.id
assert(Boolean(readerId), 'resolved the reader-session user id for promotion')
const promote = await api('PATCH', `/users/${readerId}`, { token: adminToken, body: { role: 'admin' } })
assert(promote.status === 200 && promote.json?.doc?.role === 'admin', `promoted the session user to admin (${promote.status})`)

await readerPage.goto(`${BASE}/`, { waitUntil: 'networkidle' })
const adminRootRedirected = await readerPage
  .waitForURL(`${BASE}/reader`, { timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(adminRootRedirected, 'admin-role: visiting `/` also redirects to /reader (same check covers both roles)')

await readerPage.goto(`${BASE}/admin`, { waitUntil: 'networkidle' })
// The login and unauthorized pages both live under /admin, and an error page
// keeps the URL, so the path alone does not prove the admin panel opened.
const dashboardShown = await readerPage
  .waitForSelector('.dashboard', { timeout: 8000 })
  .then(() => true)
  .catch(() => false)
const adminPath = new URL(readerPage.url()).pathname
assert(adminPath === '/admin' && dashboardShown, `admin-role: \`/admin\` opens the dashboard (${adminPath}, dashboard ${dashboardShown})`)

await readerCtx.close()
await browser.close()

if (failures > 0) {
  console.error(`gate-pages-relocate: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-pages-relocate: all assertions passed')
