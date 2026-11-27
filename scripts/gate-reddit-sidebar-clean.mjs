// Phase 3, Step 2 gate: THE SIDEBAR AND THE SCOPE STRIP STAY CLEAN (AC 15).
//
// This step builds nothing. It is a GUARD on Phase 1's server-side change, and
// it exists so a later edit cannot quietly reintroduce the red mark on the two
// surfaces AC 15 deliberately keeps quiet.
//
// Why a guard is worth a gate at all: both surfaces read `SummaryFeed.failing`,
// a boolean computed server-side in `computeUnreadSummary` and shipped
// pre-suppressed. Nothing on the client can tell that a mark is MISSING BY
// DESIGN rather than missing by accident, so if the server verdict regressed,
// every client-side test would keep passing and the only symptom would be a red
// mark reappearing on feeds that are working exactly as intended.
//
// THE COUNTER IS SEEDED AT 3, NOT AT THE THRESHOLD. The plan says 3 on purpose:
// a feed sitting exactly AT the threshold could pass a broken build by rounding,
// and 3 is also closer to production, where Phase 0 measured throttled Reddit
// feeds at 11. The control feed carries the SAME counter and differs only in
// `rateLimitedAt`, so the two legs isolate suppression and nothing else.
//
// Three surfaces are checked, and the third is the one worth arguing for:
//   * the SERVER's verdict, read straight off `/app-reader/unread`, because
//     that is where Phase 1's fix actually lives;
//   * the SIDEBAR row;
//   * the SCOPE STRIP, which is the surface you are looking at while reading
//     the feed and wondering why it has gone quiet.
//
// Needs a dev server and Mongo. No CRON_SECRET: no real poll runs here.
import { MongoClient } from 'mongodb'
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// Seeded counter. Transcribed, not imported: a gate that imports the threshold
// agrees with any change to it, including the change it exists to catch.
const SEEDED_FAILURES = 3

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
  console.error('gate-reddit-sidebar-clean: cannot bootstrap admin. Is the dev server up?')
  process.exit(1)
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const stamp = Date.now()
const email = `gate-reddit-sidebar-${stamp}@riverbed.test`

const makeFeed = async (slug, url) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: { canonicalUrl: url, url, title: `Sidebar ${slug}` },
    })
  ).json?.doc?.id

// THROTTLED: the feed that must stay unmarked.
const throttledId = await makeFeed('throttled', `https://www.reddit.com/r/gate${stamp}s/top/.rss?t=day`)
// CONTROL: same counter, no rate limit. Must still wear the mark, which is what
// stops every "no mark" assertion below from being trivially true.
const controlId = await makeFeed('control', `https://gate-reddit-sidebar-${stamp}-control.invalid/feed.xml`)

assert(Boolean(throttledId && controlId), `two fixture feeds created (${throttledId} / ${controlId})`)
if (!throttledId || !controlId) {
  console.error('gate-reddit-sidebar-clean: fixture setup failed, refusing to assert against undefined ids')
  await mongo.close()
  process.exit(1)
}

const patch = async (id, body) => api('PATCH', `/feeds/${id}`, { token: adminToken, body })
await patch(throttledId, { consecutiveFailures: SEEDED_FAILURES, rateLimitedAt: new Date().toISOString() })
await patch(controlId, { consecutiveFailures: SEEDED_FAILURES, rateLimitedAt: null })

// UNREAD ITEMS ARE A PRECONDITION, not decoration. `visibleFolders` drops a feed
// with nothing unread, so a feed with no items has NO sidebar row at all and
// every "no mark" assertion would pass against a build that draws marks on
// everything. Both feeds get one.
const mkItem = async (feed, slug) =>
  api('POST', '/items', {
    token: adminToken,
    body: {
      feed,
      guidHash: `gate-reddit-sidebar-${stamp}-${slug}`,
      title: `${slug} item`,
      url: `https://gate-reddit-sidebar-${stamp}-${slug}.invalid/1`,
      summary: 'fixture',
      publishedAt: '2026-08-01T00:00:00.000Z',
    },
  })
await mkItem(throttledId, 'throttled')
await mkItem(controlId, 'control')

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()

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
await page.waitForURL(`${BASE}/reader`, { timeout: 15000 })

for (const id of [throttledId, controlId]) {
  await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: id, mode: 'triage' } })
}

// CASE 1 — THE SERVER'S VERDICT, where Phase 1's fix actually lives.
//
// Checked before any pixel, because the two client surfaces only ever render
// this boolean. If it regressed, the client assertions below would still be
// measuring a faithful rendering of a wrong answer.
const unread = await (await ctx.request.get(`${BASE}/app-reader/unread`)).json()
const allFeeds = (unread?.folders ?? []).flatMap((f) => f.feeds ?? [])
const summaryOf = (id) => allFeeds.find((f) => String(f.feedId) === String(id))
const throttledSummary = summaryOf(throttledId)
const controlSummary = summaryOf(controlId)

assert(Boolean(throttledSummary), 'precondition: the throttled feed is in the unread summary at all')
assert(Boolean(controlSummary), 'precondition: the control feed is in the unread summary at all')
assert(
  throttledSummary?.failing === false,
  `server: a rate-limited feed at ${SEEDED_FAILURES} failures ships failing=false (got ${throttledSummary?.failing})`,
)
assert(
  controlSummary?.failing === true,
  `server: the SAME counter without a rate limit ships failing=true (got ${controlSummary?.failing}) — suppression, not a blanket off-switch`,
)

// CASE 2 — THE SIDEBAR.
const openReader = async () => {
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await sleep(1200)
  const toggles = page.locator('[data-testid="folder-toggle"]')
  for (let i = 0; i < (await toggles.count()); i++) {
    const t = toggles.nth(i)
    if ((await t.getAttribute('aria-expanded')) === 'false') await t.click().catch(() => {})
  }
  await sleep(400)
}
await openReader()

const sidebarRow = (id) => page.locator(`[data-testid="feed-row"][data-feed-id="${id}"]`)
const sidebarMark = (id) => sidebarRow(id).locator('[data-testid="feed-failing-mark"]')

assert((await sidebarRow(throttledId).count()) > 0, 'precondition: the throttled feed has a sidebar row to inspect')
assert((await sidebarRow(controlId).count()) > 0, 'precondition: the control feed has a sidebar row to inspect')
assert(
  (await sidebarMark(throttledId).count()) === 0,
  `sidebar: a rate-limited feed at ${SEEDED_FAILURES} failures wears NO mark (AC 15)`,
)
assert(
  (await sidebarMark(controlId).count()) === 1,
  `sidebar: the control at the SAME counter still wears it — this assertion is what stops the one above being a constant`,
)

// CASE 3 — THE SCOPE STRIP, on both feeds.
const strip = page.locator('[data-testid="scope-strip"]')
const stripMark = strip.locator('[data-testid="feed-failing-mark"]')

await sidebarRow(throttledId).click()
await sleep(700)
assert((await strip.count()) === 1, 'precondition: the scope strip renders with the throttled feed scoped')
assert((await stripMark.count()) === 0, 'scope strip: NO mark while a rate-limited feed is the scope (AC 15)')

await sidebarRow(controlId).click()
await sleep(700)
assert((await strip.count()) === 1, 'precondition: the scope strip renders with the control feed scoped')
assert(
  (await stripMark.count()) === 1,
  'scope strip: the control DOES show it — the strip has not simply stopped rendering marks',
)

// CASE 4 — SSR. The suppression holds in the raw server HTML too, so a build
// that suppressed only after hydration would fail here.
const ssrHtml = await (await ctx.request.get(`${BASE}/reader`)).text()

// The PRECONDITION only. On its own this proves nothing about suppression: it
// is satisfied by the CONTROL's mark, so a build that also marked the throttled
// feed on the server would pass it.
assert(
  ssrHtml.includes('feed-failing-mark'),
  'SSR precondition: the server HTML does render marks at all (the control has one)',
)

// THE ACTUAL ASSERTION, scoped to the throttled feed's own row.
//
// Without this, a build that moved suppression client-side (say
// `{failing && !clientSuppressed && <FailingMark/>}` computed after mount)
// would ship the mark in the server HTML and flash it red on first paint. Cases
// 2 and 3 sample the DOM after hydration, so they would pass; the precondition
// above would pass on the control. The regression this case is named for would
// go green.
//
// The row is sliced out by its `data-feed-id` and bounded by the START of the
// next row, so the search window cannot run past this feed and pick up the
// control's mark. A missing row is a FAILURE, not a skip: it would otherwise
// make this assertion vacuously true on a build that rendered no rows at all.
const rowSlice = (html, feedId) => {
  const at = html.indexOf(`data-feed-id="${feedId}"`)
  if (at === -1) return null
  const next = html.indexOf('data-testid="feed-row"', at + 1)
  return html.slice(at, next === -1 ? html.length : next)
}
const throttledSsrRow = rowSlice(ssrHtml, throttledId)
const controlSsrRow = rowSlice(ssrHtml, controlId)

assert(throttledSsrRow !== null, 'SSR: the throttled feed has a row in the raw server HTML to inspect')
assert(controlSsrRow !== null, 'SSR: the control feed has a row in the raw server HTML to inspect')
assert(
  throttledSsrRow !== null && !throttledSsrRow.includes('feed-failing-mark'),
  'SSR: the throttled feed carries NO mark in the raw server HTML — suppression is server-side, so it cannot flash red before hydration',
)
assert(
  controlSsrRow !== null && controlSsrRow.includes('feed-failing-mark'),
  'SSR: and the control DOES carry one there — proving the slice can actually see a mark when one is present',
)

await ctx.close()
await browser.close()
await mongo.close()

console.log(failures === 0 ? '\ngate-reddit-sidebar-clean: PASS' : `\ngate-reddit-sidebar-clean: ${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
