// Phase 4 Step 1 gate: PWA installability criteria (manifest + service
// worker + icons) and the theme toggle round-trip (persists across reload,
// system default respected when no override is set) — AC 35.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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

// --- installability: manifest + icons + service worker ---
const manifestRes = await fetch(`${BASE}/manifest.webmanifest`)
assert(manifestRes.status === 200, `manifest reachable (${manifestRes.status})`)
const manifest = await manifestRes.json()
assert(Boolean(manifest.name) && manifest.display === 'standalone', 'manifest has name + display:standalone')
assert(Array.isArray(manifest.icons) && manifest.icons.length >= 2, `manifest lists icons (${manifest.icons?.length})`)
for (const icon of manifest.icons ?? []) {
  const res = await fetch(`${BASE}${icon.src}`)
  assert(res.status === 200, `icon reachable: ${icon.src} (${res.status})`)
}
assert(!manifest.start_url.startsWith('http'), `start_url is relative, not origin-pinned (${manifest.start_url})`)

const browser = await chromium.launch({ headless: true })
const stamp = Date.now()

const ctx = await browser.newContext()
const page = await ctx.newPage()
await otpLogin(page, `gate-pwa-${stamp}@riverbed.test`)
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })

const manifestLinkHref = await page.getAttribute('link[rel="manifest"]', 'href')
assert(manifestLinkHref === '/manifest.webmanifest', `reader page links the manifest (${manifestLinkHref})`)

// Not `waitForFunction`: it takes the promise its predicate returns as true, so it
// never waited here.
await page.evaluate(() => Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(r, 10_000))]))
const swActive = await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => Boolean(r?.active || r?.installing || r?.waiting)))
assert(swActive, 'service worker registered on the reader route')

// --- theme toggle round-trip (AC 35) ---
await page.click('[data-testid="reader-theme-dark"]')
await sleep(400)
await page.reload({ waitUntil: 'networkidle' })
let dataTheme = await page.getAttribute('[data-reader-root]', 'data-theme')
assert(dataTheme === 'dark', `dark override persists across reload (got ${dataTheme})`)

await page.click('[data-testid="reader-theme-light"]')
await sleep(400)
await page.reload({ waitUntil: 'networkidle' })
dataTheme = await page.getAttribute('[data-reader-root]', 'data-theme')
assert(dataTheme === 'light', `light override persists across reload (got ${dataTheme})`)

await page.click('[data-testid="reader-theme-system"]')
await sleep(400)
await ctx.close()

const darkCtx = await browser.newContext({ colorScheme: 'dark' })
const darkPage = await darkCtx.newPage()
// Re-use the same session cookie manually isn't available across contexts;
// log in again in this dark-scheme context so the reader route runs under
// prefers-color-scheme: dark with theme=system already set above.
await otpLogin(darkPage, `gate-pwa-${stamp}@riverbed.test`)
await darkPage.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
dataTheme = await darkPage.getAttribute('[data-reader-root]', 'data-theme')
assert(dataTheme === null, `no explicit override with theme=system (got ${dataTheme})`)
// The rule: `theme=system` under `prefers-color-scheme: dark` RESOLVES TO THE DARK
// SURFACE. It is stated against the app's own two overrides rather than against a
// colour transcribed into this gate, so a palette edit cannot turn it red on its own:
// same surface as explicit dark, different surface from explicit light. BOTH halves
// are needed, because equality alone passes on a build where every theme paints one
// surface, which is the failure a reader would actually notice.
const readSurface = () =>
  darkPage.evaluate(() => getComputedStyle(document.querySelector('[data-reader-root]')).backgroundColor)
const surfaceAfterTheme = async (theme) => {
  await darkPage.click(`[data-testid="reader-theme-${theme}"]`)
  await sleep(400)
  return readSurface()
}
const systemSurface = await readSurface()

const explicitDark = await surfaceAfterTheme('dark')
assert(
  systemSurface === explicitDark,
  `system dark preference renders the SAME surface as the explicit dark override (system ${systemSurface} vs dark ${explicitDark})`,
)

const explicitLight = await surfaceAfterTheme('light')
assert(
  systemSurface !== explicitLight,
  `and NOT the light surface, so the two overrides are genuinely distinguishable (system ${systemSurface} vs light ${explicitLight})`,
)
await darkCtx.close()

await browser.close()
if (failures > 0) {
  console.error(`gate-pwa-shell: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-pwa-shell: all assertions passed')
