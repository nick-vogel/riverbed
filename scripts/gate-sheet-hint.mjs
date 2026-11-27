// Reader v3 Phase 3 gate — sheet keyboard hint (AC 15).
//   - the article sheet shows a keyboard hint AT THE TOP of the article; s + m
//     are always shown; the prev/next arrow hint shows whenever there is more
//     than one article to page — reader-v4 item 4 made Recently Read pageable
//     too, so the arrows now appear there (given >1 read item) as well.
//   - reader-v4 item 1: the hint is dismissible and the dismissal persists.
//   - axe passes (no serious/critical) in both themes with the sheet open.
import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'
import { applyTheme, assertThemeApplied } from './lib/readerTheme.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = { email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test', password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1' }
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

let failures = 0
const assert = (cond, m) => { if (cond) console.log(`ok: ${m}`); else { failures += 1; console.error(`FAIL: ${m}`) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, json: await res.json().catch(() => null) }
}
const adminLogin = async (c) => (await api('POST', '/users/login', { body: c })).json?.token ?? null
let adminToken = await adminLogin(ADMIN)
if (!adminToken) { const f = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } }); adminToken = f.json?.token ?? (await adminLogin(ADMIN)) }
if (!adminToken) { console.error('gate-sheet-hint: cannot bootstrap admin'); process.exit(1) }

const { MongoClient } = await import('mongodb')
const cl = new MongoClient(MONGO); await cl.connect(); await cl.db().collection('rateLimit').deleteMany({}); await cl.db().collection('authOtpCounters').deleteMany({}); await cl.close()

const stamp = Date.now()
const feed = (await api('POST', '/feeds', { token: adminToken, body: { canonicalUrl: `hint-${stamp}.invalid/f`, url: `https://hint-${stamp}.invalid/f`, title: 'Hint Outlet' } })).json?.doc?.id
const ids = []
for (let i = 0; i < 5; i++) {
  const id = (await api('POST', '/items', { token: adminToken, body: { feed, guidHash: `hint-${stamp}-${i}`, title: `Hint item ${i}`, url: `https://hint-${stamp}.invalid/${i}`, publishedAt: `2026-05-0${i + 1}T00:00:00.000Z` } })).json?.doc?.id
  await api('PATCH', `/items/${id}`, { token: adminToken, body: { extractionStatus: 'ok', extractedHtml: `<p>Body for hint item ${i}.</p>`, extractedAt: new Date().toISOString() } })
  ids.push(id)
}
precondition(ids.every(Boolean), 'fixture feed + 5 extractable items created')

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email); await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 12 && !otp; i++) { const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json()); otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]; if (!otp) await sleep(400) }
  await page.fill('input[inputmode="numeric"]', otp); await page.click('button:text-is("Sign in")'); await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const email = `hint-${stamp}@riverbed.test`
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
await otpLogin(page, email)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed, mode: 'triage' } })
// Mark TWO items read so Recently Read has >1 entry (reader-v4 item 4 makes it
// pageable, so the arrow hint appears there too); 3 items stay unread.
await ctx.request.post(`${BASE}/app-items/mark`, { data: { itemId: ids[3], action: 'read' } })
await ctx.request.post(`${BASE}/app-items/mark`, { data: { itemId: ids[4], action: 'read' } })
// Triage mode so opening an article never auto-marks it read — keeps the unread
// list deterministic across the reloads this gate does (River would drain it).
const userId = (await ctx.request.get(`${BASE}/api/users/me`).then((r) => r.json()))?.user?.id
await api('PATCH', `/users/${userId}`, { token: adminToken, body: { defaultMode: 'triage' } })

const dismiss = async () => { const n = page.locator('[data-testid="passkey-prompt"] button:text-is("Not now")'); if (await n.count()) { await n.click(); await sleep(250) } }

// ---------- AC 15: hint from an unread scope (arrows present) ----------
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await dismiss(); await sleep(300)
await page.locator('[data-testid="unread-item"]').first().click()
await page.waitForSelector('[data-testid="article-sheet"]'); await sleep(400)
assert((await page.locator('[data-testid="sheet-hint"]').count()) === 1, '(15) the sheet shows a keyboard hint')
assert((await page.locator('[data-testid="sheet-hint"] [data-testid="hint-arrows"]').count()) === 1, '(15) unread scope: hint includes the prev/next arrows')
{
  const t = await page.locator('[data-testid="sheet-hint"]').innerText()
  assert(/\bs\b/i.test(t) && /save/i.test(t), '(15) hint shows the save (s) shortcut')
  assert(/\bm\b/i.test(t) && /mark/i.test(t), '(15) hint shows the mark (m) shortcut')
}
await page.keyboard.press('Escape'); await sleep(300)

// ---------- AC 15 + reader-v4 item 4: hint from Recently Read. RR is pageable
// now, and this fixture has 2 read items, so the arrow hint IS present. ----------
await page.click('[data-testid="nav-recently-read"]')
await page.waitForSelector('[data-testid="history-item"]')
await page.locator('[data-testid="history-item"]').first().click()
await page.waitForSelector('[data-testid="article-sheet"]'); await sleep(400)
assert((await page.locator('[data-testid="sheet-hint"]').count()) === 1, '(15) Recently Read: the hint still shows')
assert((await page.locator('[data-testid="sheet-hint"] [data-testid="hint-arrows"]').count()) === 1, '(item 4) Recently Read: the arrow hint IS present (RR is pageable)')
await page.keyboard.press('Escape'); await sleep(300)

// ---------- AC 15: axe in both themes with the sheet open ----------
for (const theme of ['light', 'dark']) {
  // Reset the persisted view to unread: the Recently Read section above
  // persisted view=history, which would otherwise reopen here.
  await page.addInitScript(() => window.localStorage.setItem('riverbed:view', 'unread'))
  await applyTheme({ context: ctx, page, base: BASE, theme })
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await dismiss(); await page.waitForSelector('[data-testid="unread-item"]', { timeout: 12000 }); await sleep(200)
  await page.locator('[data-testid="unread-item"]').first().click()
  await page.waitForSelector('[data-testid="article-sheet"]'); await sleep(400)
  // Whole sheet: the ember kicker + source link now use the dark-safe
  // --ember-text token, so the sheet passes AA contrast in both themes.
  // axe's contrast rules read whatever palette is on screen and never check
  // which one it is, so the theme has to be proven before they run.
  await assertThemeApplied({ page, theme, assert, label: `(15) ${theme}` })
  const results = await new AxeBuilder({ page }).include('[data-testid="article-sheet"]').withTags(TAGS).analyze()
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  const fmt = (vs) => vs.map((v) => `${v.id}[${v.impact}]×${v.nodes.length}`).join(', ') || 'none'
  console.log(`  sheet axe (${theme}): serious/critical=${serious.length} (${fmt(serious)})`)
  assert(serious.length === 0, `(15) sheet axe (${theme}): no serious/critical violations`)
  await page.keyboard.press('Escape'); await sleep(200)
}

// ---------- reader-v4 item 1: the hint is dismissible and persists ----------
await page.addInitScript(() => window.localStorage.setItem('riverbed:view', 'unread'))
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await dismiss(); await page.waitForSelector('[data-testid="unread-item"]', { timeout: 12000 }); await sleep(200)
await page.locator('[data-testid="unread-item"]').first().click()
await page.waitForSelector('[data-testid="article-sheet"]'); await sleep(400)
assert((await page.locator('[data-testid="sheet-hint"]').count()) === 1, '(item 1) the hint shows before dismissal')
await page.click('[data-testid="sheet-hint"] [data-testid="dismiss-hint"]'); await sleep(200)
assert((await page.locator('[data-testid="sheet-hint"]').count()) === 0, '(item 1) dismissing the hint removes it immediately')
await page.keyboard.press('Escape'); await sleep(300)
// reload: the dismissal is remembered (per-device localStorage), so the hint
// does not come back on the next open.
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await dismiss(); await page.waitForSelector('[data-testid="unread-item"]', { timeout: 12000 }); await sleep(200)
await page.locator('[data-testid="unread-item"]').first().click()
await page.waitForSelector('[data-testid="article-sheet"]'); await sleep(400)
assert((await page.locator('[data-testid="sheet-hint"]').count()) === 0, '(item 1) the dismissal persists across a reload')

// ---------- reader-v4: m toggles the OPEN article's read state in the sheet ----------
// (the hint advertises m; it was previously swallowed while the sheet was open).
const beforeM = await page.locator('[data-testid="mark-read-top"]').getAttribute('aria-label')
await page.keyboard.press('m'); await sleep(400)
const afterM = await page.locator('[data-testid="mark-read-top"]').getAttribute('aria-label')
assert(beforeM === 'Mark read' && afterM === 'Mark unread', `(m) pressing m in the sheet toggles the article read (label ${beforeM} -> ${afterM})`)
await page.keyboard.press('m'); await sleep(400) // toggle back to keep the fixture unread
await page.keyboard.press('Escape'); await sleep(200)

await browser.close()
if (failures > 0) { console.error(`gate-sheet-hint: ${failures} failure(s)`); process.exit(1) }
console.log('gate-sheet-hint: all assertions passed')
