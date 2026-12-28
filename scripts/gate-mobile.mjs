// Reader v2 Phase 3 Step 6 gate — mobile sanity floor (AC 26).
//
// At a 375px viewport the six core flows must work with no horizontal
// overflow: browse list, open article, mark read, save with why, switch mode,
// add a feed. The authoritative metric is document-level: after each flow's
// surface renders, `documentElement.scrollWidth <= clientWidth` (the page must
// never scroll sideways). The root cause found + fixed for this AC was a
// MISSING viewport meta — without `width=device-width` phones assume a ~980px
// layout viewport and render the reader zoomed out; the gate proves the layout
// viewport is the device width (375), which only holds with the meta in place.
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
  console.error('gate-mobile: cannot bootstrap admin')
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

// A feed with a long name + several long-headline/long-summary items, so the
// list, cards, and sheet are stressed for wrapping/overflow at 375px.
const feedRes = await api('POST', '/feeds', {
  token: adminToken,
  body: {
    canonicalUrl: `gate-mobile-${stamp}.invalid/feed`,
    url: `https://gate-mobile-${stamp}.invalid/feed`,
    title: 'Gate Mobile Outlet With A Fairly Long Name To Stress Narrow Wrapping',
  },
})
const feedId = feedRes.json?.doc?.id
assert(Boolean(feedId), 'admin fixture feed created')
for (let i = 0; i < 6; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `gate-mobile-${stamp}-${i}`,
      title: `Gate mobile article ${i} with a deliberately long headline to stress wrapping and overflow at a narrow phone width`,
      url: `https://gate-mobile.invalid/a-${i}`,
      summary: 'A fixture article summary long enough to wrap across several lines on a narrow phone viewport without ever overflowing the page horizontally.',
      publishedAt: '2026-01-02T00:00:00.000Z',
    },
  })
}

// A fixture whose content CANNOT wrap on its own. Every headline above is long
// but full of spaces, so it wraps fine even with no containment rules at all —
// which meant the overflow assertions below could not fail. Feed content is
// arbitrary: a title that is a bare URL and a code line with no break
// opportunity are both real (the title here is a verbatim item from the live
// feeds). Published older than the rest so it sorts last and the flows above,
// which open `.first()`, are unaffected.
const HOSTILE_TITLE = 'http://twitter.com/DivyanshT91162/status/2073482228638916901'
const HOSTILE_CODE =
  'const server = createServerFn().handler(async ({ data, context, signal }) => renderToPipeableStream(element, options))'
// The table cell needs an UNBREAKABLE token, not the code line: a cell wraps at
// spaces, and the code line's longest token is short enough to fit the column,
// so a cell containing it would pass even with the table rules stripped out.
const HOSTILE_URL = `https://gate-mobile.invalid/${'y'.repeat(80)}`
const hostileRes = await api('POST', '/items', {
  token: adminToken,
  body: {
    feed: feedId,
    guidHash: `gate-mobile-${stamp}-hostile`,
    title: HOSTILE_TITLE,
    url: 'https://gate-mobile.invalid/hostile',
    summary: 'Unwrappable title and body content, to prove the article surface contains them.',
    publishedAt: '2025-01-01T00:00:00.000Z',
    extractionStatus: 'ok',
    extractedHtml: `<p>Intro paragraph before the code block.</p><pre><code>${HOSTILE_CODE}</code></pre><p>A bare link with no break opportunity: <a href="${HOSTILE_URL}">${HOSTILE_URL}</a></p><table><tr><td>${HOSTILE_URL}</td></tr></table>`,
  },
})
const hostileId = hostileRes.json?.doc?.id
assert(Boolean(hostileId), 'unwrappable-content fixture item created')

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
const ctx = await browser.newContext({ viewport: { width: 375, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
const page = await ctx.newPage()
await otpLogin(page, `gate-mobile-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
await page.reload({ waitUntil: 'networkidle' })
await sleep(600)

// The viewport meta must be in effect: the layout viewport is the device width,
// not the ~980px default. This is the root fix; assert it directly.
const layoutWidth = await page.evaluate(() => document.documentElement.clientWidth)
assert(layoutWidth <= 400, `layout viewport is the device width, not the ~980px no-meta default (clientWidth=${layoutWidth})`)

// The authoritative overflow check: the page never scrolls sideways.
const noHOverflow = async (label) => {
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
  assert(sw <= cw + 1, `no horizontal page overflow — ${label} (scrollWidth ${sw} <= clientWidth ${cw})`)
}

// On mobile the sidebar (feed-row-all) is off-canvas; the default view already
// shows the "All" unread list, so browse it directly.
const listShown = await page
  .waitForSelector('[data-testid="unread-item"]', { timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(listShown, 'flow 1: unread list browses at 375px')
await noHOverflow('unread list')

// Flow 5 runs HERE, between flows 1 and 2, because the mode control lives on
// the list toolbar and no article sheet is open yet.
await page.click('[data-testid="mode-triage"]')
const triageOn = await page
  .waitForSelector('[data-testid="mode-triage"][aria-pressed="true"]', { timeout: 5000 })
  .then(() => true)
  .catch(() => false)
assert(triageOn, 'flow 5: switched to Triage mode')
await noHOverflow('Triage mode')
await page.click('[data-testid="mode-river"]')
await page.waitForFunction(() => document.querySelector('[data-testid="mode-river"]')?.getAttribute('aria-pressed') === 'true', undefined, { timeout: 5000 })

const firstId = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
await page.locator(`[data-testid="unread-item"][data-item-id="${firstId}"]`).click({ position: { x: 12, y: 12 } })
const sheetOpened = await page
  .waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
  .then(() => true)
  .catch(() => false)
await sleep(300)
assert(sheetOpened, 'flow 2: article opens in a sheet at 375px')
await noHOverflow('article sheet open')

const markLabel = () => page.getAttribute('[data-testid="article-sheet"] [data-testid="mark-read-top"]', 'aria-label')
const labelBeforeMark = await markLabel()
const storedUnread = async () => (await ctx.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())).items.some((i) => i.id === firstId)
const unreadBeforeMark = await storedUnread()
await page.click('[data-testid="article-sheet"] [data-testid="mark-read-top"]')
await sleep(300)
const labelAfterMark = await markLabel()
assert(
  labelBeforeMark === 'Mark read' && labelAfterMark === 'Mark unread',
  `flow 3: the mark control flips at 375px (label ${labelBeforeMark} -> ${labelAfterMark})`,
)
let unreadAfterMark = await storedUnread()
for (let i = 0; i < 20 && unreadAfterMark; i++) {
  await sleep(250)
  unreadAfterMark = await storedUnread()
}
assert(unreadBeforeMark && !unreadAfterMark, `flow 3: the server stores the mark at 375px (unread ${unreadBeforeMark} -> ${unreadAfterMark})`)
await noHOverflow('after mark read in sheet')

// Re-open a fresh item (the prior one may have been marked/removed).
await page.keyboard.press('Escape').catch(() => {})
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' }).catch(() => {})
await page.waitForSelector('[data-testid="unread-item"]', { timeout: 8000 })
await page.locator('[data-testid="unread-item"]').first().click({ position: { x: 12, y: 12 } })
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
await page.click('[data-testid="article-sheet"] [data-testid="save"]')
await page.waitForSelector('[data-testid="article-sheet"] [data-testid="why-input"]', { state: 'visible' })
await noHOverflow('save-with-why prompt open')
await page.fill('[data-testid="article-sheet"] [data-testid="why-input"]', 'Mobile save flow works at 375px.')
await page.click('[data-testid="article-sheet"] [data-testid="confirm-save"]')
// The prompt closing is the save being ACCEPTED, which is the only completion
// signal this gate can read. A `sleep` sat here instead and asserted nothing.
const whyPromptClosed = await page
  .waitForSelector('[data-testid="article-sheet"] [data-testid="why-input"]', {
    state: 'detached',
    timeout: 8000,
  })
  .then(() => true)
  .catch(() => false)
assert(whyPromptClosed, 'flow 4: save-with-why completes at 375px')
await page.keyboard.press('Escape').catch(() => {})
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' }).catch(() => {})

// Runs BEFORE flow 6, which leaves the off-canvas sidebar open — its overlay
// intercepts pointer events, so a row click here would never land.
//
// The document-level noHOverflow() check cannot catch this class on its own:
// the sheet clips its overflowing children, so documentElement.scrollWidth
// stays equal to clientWidth while the headline and code block run past their
// own boxes with the tail unreachable. Measured before the containment rules
// existed: 469px of headline overflow and 256px of body overflow, with the
// document reporting zero. So assert per ELEMENT, against each node's own box.
await page.waitForSelector(`[data-item-id="${hostileId}"]`, { timeout: 8000 })
await page.locator(`[data-item-id="${hostileId}"]`).first().click({ position: { x: 12, y: 12 } })
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
await page.waitForSelector('[data-testid="article-content"]', { timeout: 10000 })
await sleep(300)

const overflowOf = async (selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    return { over: el.scrollWidth - el.clientWidth, sw: el.scrollWidth, cw: el.clientWidth }
  }, selector)

const titleBox = await overflowOf('[data-testid="article-sheet"] h1')
assert(titleBox !== null, 'flow 7: the article sheet headline is present')
assert(
  titleBox !== null && titleBox.over <= 1,
  `flow 7: a bare-URL headline wraps inside its column (scrollWidth ${titleBox?.sw} <= clientWidth ${titleBox?.cw})`,
)

const contentBox = await overflowOf('[data-testid="article-content"]')
assert(
  contentBox !== null && contentBox.over <= 1,
  `flow 7: a long code line does not widen the article body (scrollWidth ${contentBox?.sw} <= clientWidth ${contentBox?.cw})`,
)

// The <pre> itself must be the thing that scrolls — that is what keeps the code
// readable instead of truncated. If it is not scrollable, the rule was dropped.
const preScrolls = await page.evaluate(() => {
  const pre = document.querySelector('[data-testid="article-content"] pre')
  if (!pre) return null
  return { scrollable: pre.scrollWidth > pre.clientWidth, overflowX: getComputedStyle(pre).overflowX }
})
assert(preScrolls !== null, 'flow 7: the article body rendered a <pre> block')
assert(
  preScrolls?.overflowX === 'auto' || preScrolls?.overflowX === 'scroll',
  `flow 7: the code block is its own horizontal scroll container (overflow-x: ${preScrolls?.overflowX})`,
)
// Without this, a future `pre-wrap` would make the fixture stop overflowing and
// the overflow-x assertion above would pass on a premise that no longer holds.
assert(
  preScrolls?.scrollable === true,
  'flow 7: the code line actually overflows the <pre>, so the scroll container is load-bearing',
)

// The table rule is a separate revert target: `display:block` is what lets
// overflow-x apply to a table at all, and nothing above exercises it.
const tableBox = await page.evaluate(() => {
  const t = document.querySelector('[data-testid="article-content"] table')
  if (!t) return null
  const cs = getComputedStyle(t)
  return { over: t.scrollWidth - t.clientWidth, sw: t.scrollWidth, cw: t.clientWidth, overflowX: cs.overflowX, display: cs.display }
})
assert(tableBox !== null, 'flow 7: the article body rendered a <table>')
assert(
  tableBox?.overflowX === 'auto' || tableBox?.overflowX === 'scroll',
  `flow 7: a wide table is its own horizontal scroll container (overflow-x: ${tableBox?.overflowX})`,
)
assert(
  tableBox !== null && tableBox.sw > tableBox.cw,
  `flow 7: the fixture table is genuinely wider than its box, so that rule is load-bearing (scrollWidth ${tableBox?.sw} > clientWidth ${tableBox?.cw})`,
)
await noHOverflow('unwrappable article open')
await page.keyboard.press('Escape').catch(() => {})
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' }).catch(() => {})

// The sidebar is off-canvas at this width, so it has to be opened first.
await page.click('[data-testid="sidebar-toggle"]')
await sleep(300)
await page.click('[data-testid="add-feed-button"]')
await page.waitForSelector('[data-testid="add-feed-dialog"]', { state: 'visible' })
assert((await page.locator('[data-testid="add-url"]').isVisible()), 'flow 6: add-feed dialog opens with a URL input at 375px')
await noHOverflow('add-feed dialog open')
await page.keyboard.press('Escape').catch(() => {})

await browser.close()
if (failures > 0) {
  console.error(`gate-mobile: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-mobile: all flows pass at 375px with no horizontal overflow')
