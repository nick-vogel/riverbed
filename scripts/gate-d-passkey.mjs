// v1.5 Phase 1 Step 4 gate (retargeted from Phase 2's v1 gate-d-passkey.mjs):
// same v1 AC 7 assertions, new routes. The prompt/banner live on /reader
// (relocated from the old index.tsx); list/add/remove-passkey management +
// sign-out live on the new /account. Login now redirects through / straight
// to /reader (the auth-redirect Step 4 added on top of Step 3's homepage
// route). The Safari/iCloud-Keychain half of AC 7 remains a manual check on
// Nick's hardware.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

// This gate does 3 OTP sign-ins for one email plus 2 passkey sign-in
// attempts — reset both the per-account and the IP-wide rate-limit
// counters first, matching every other gate script's convention (this
// script alone had lacked it, which only stayed invisible until enough
// other gates had already spent the shared IP-wide budget in one session).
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
  // Login lands on `/` first, which auth-redirects to `/reader` client-side.
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext()
const page = await context.newPage()

// Virtual authenticator (internal transport = platform authenticator).
const cdp = await context.newCDPSession(page)
await cdp.send('WebAuthn.enable')
await cdp.send('WebAuthn.addVirtualAuthenticator', {
  options: {
    protocol: 'ctap2',
    transport: 'internal',
    hasResidentKey: true,
    hasUserVerification: true,
    isUserVerified: true,
    automaticPresenceSimulation: true,
  },
})

const email = `gate-d-${Date.now()}@riverbed.test`
await loginViaOtp(page, email)

// 1. Fresh account: recommendation prompt shows, on /reader.
const promptVisible = await page
  .waitForSelector('[data-testid="passkey-prompt"]', { timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(promptVisible, 'post-first-login: enrollment prompt visible on /reader')

// 2. "Not now" → banner mode, surviving a reload (persisted flag).
await page.click('button:text-is("Not now")')
await page.waitForSelector('[data-testid="passkey-banner"]', { timeout: 8000 })
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="passkey-banner"]', { timeout: 8000 })
assert((await page.$('[data-testid="passkey-prompt"]')) === null, 'after Not now + reload: banner persists, prompt does not return')

// 3. Enroll from the banner (virtual authenticator completes the ceremony).
// The passkey LIST lives on /account now, not /reader — the observable
// effect here is the banner clearing, not a list appearing inline.
await page.click('[data-testid="passkey-banner"] >> button:text-is("Add passkey")')
await sleep(800)
assert((await page.$('[data-testid="passkey-banner"]')) === null, 'banner cleared once a passkey exists')
assert((await page.$('[data-testid="passkey-prompt"]')) === null, 'prompt does not reappear once a passkey exists')

// 3b. /account shows the enrolled passkey in its management list.
await page.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
const passkeyListVisible = await page
  .waitForSelector('[data-testid="passkey-list"]', { timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(passkeyListVisible, '/account shows the passkey management list')
assert((await page.locator('[data-testid="passkey-list"] button:text-is("Remove")').count()) === 1, '/account lists exactly the one enrolled passkey')

// 4. Sign out (from /account now) → passkey-only sign-in (no email round-trip).
await page.click('button:text-is("Sign out")')
await page.waitForURL(`${BASE}/login`, { timeout: 8000 })
await page.waitForLoadState('networkidle')
const mailCountBefore = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=50`).then((r) => r.json()).then((j) => (j.messages ?? []).length)
await page.click('button:text-is("Sign in with a passkey")')
await page.waitForURL(`${BASE}/reader`, { timeout: 15000 })
// The reader has no <header> element — it was removed when the reader was
// realigned to the approved Confluence artifact (Phase 2 Step 14): the top of
// the app is a sidebar + toolbar div, not a semantic header/banner landmark
// (gate-a11y confirms no landmark violation). Wait for a stable reader control
// instead, which is what "the reader loaded" actually means now.
await page.waitForSelector('[data-testid="feed-row-all"]', { timeout: 8000 })
const mailCountAfter = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=50`).then((r) => r.json()).then((j) => (j.messages ?? []).length)
assert(mailCountAfter === mailCountBefore, 'passkey sign-in required no email round-trip, landed on /reader')

// 5. Remove the passkey (from /account): passkey login fails cleanly, OTP still works.
await page.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
await page.click('[data-testid="passkey-list"] button:text-is("Remove")')
await sleep(800)
assert((await page.locator('[data-testid="passkey-list"] button:text-is("Remove")').count()) === 0, 'passkey removed from the /account list')
await page.click('button:text-is("Sign out")')
await page.waitForURL(`${BASE}/login`, { timeout: 8000 })
await page.waitForLoadState('networkidle')
await page.click('button:text-is("Sign in with a passkey")')
await sleep(2500)
assert(page.url().includes('/login'), 'after removal: passkey sign-in does not authenticate')
const otpStillWorks = await loginViaOtp(page, email)
  .then(() => true)
  .catch(() => false)
assert(otpStillWorks, 'after removal: OTP sign-in still works, landed on /reader')

// 6. Banner reappears (deferred, not dismissed) after passkey removal, on /reader.
const bannerReturned = await page
  .waitForSelector('[data-testid="passkey-banner"]', { timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(bannerReturned, 'banner reappears on /reader after the passkey is removed (still deferred, not dismissed)')

// 7. Permanent dismiss: banner never returns.
await page.click('[data-testid="passkey-banner"] >> button:text-is("Do not ask again")')
await sleep(500)
await page.reload({ waitUntil: 'networkidle' })
await sleep(800)
assert((await page.$('[data-testid="passkey-banner"]')) === null, 'permanent dismiss: banner gone after reload')
assert((await page.$('[data-testid="passkey-prompt"]')) === null, 'permanent dismiss: prompt gone too')

// Route/redirect matrix (logged-out `/`, logged-out `/account`, logged-in
// `/` -> /reader for both roles, logged-in `/account`) is scripts/gate-
// pages-relocate.mjs's job, not this file's — kept out here to avoid
// duplicating assertions across two gate scripts.

await browser.close()
if (failures > 0) {
  console.error(`gate-d: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-d: all scripted assertions passed (Safari/iCloud half remains manual)')
