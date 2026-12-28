// Optimistic mark gate — AC 2 (the full visible change lands BEFORE the
// response) and AC 3 (a failed mark restores the prior state and says so).
//
// The oracle for AC 2 is ORDERING, not timing: the mark route is held open for
// seconds and every assertion runs while the request is still in flight. The
// 150ms perceptual budget is a walkthrough criterion, not something Playwright
// can measure — its poll granularity puts 150ms at the noise floor.
//
// ⚠ `serviceWorkers: 'block'` IS LOAD-BEARING. `public/sw.js` is a pass-through
// registered by the reader, and it re-issues every request from its own thread
// INCLUDING POSTs, which silently defeats `page.route`. Without the block the
// delay never applies, and this gate goes green against server-first code —
// the exact failure written up at scripts/gate-mark-all.mjs:107.
//
// AC 2 has four parts (read state, dim, count, row removal) and NO single path
// shows all four, so the gate uses two:
//   Case A1 — keyboard `m` on a focused list row, no sheet open. The row is
//             removed immediately, so removal + count are observable here and
//             dim is not (the row is gone; there is nothing left to dim).
//   Case A2 — the DEFERRED branch, with the item's own sheet open. The row
//             stays and dims, so read state + dim are observable here. This is
//             also the positive assertion that the deferred branch still works.
// Pointing a removal assertion at the River auto path, at a sheet-open toggle,
// or at `m` in Recently Read would assert behavior the spec forbids.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'

import { cleanupFixtures } from './_fixture-cleanup.mjs'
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
  console.error('gate-optimistic-mark: cannot bootstrap admin')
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
const PREFIX = `gate-optimistic-mark-${stamp}`

const feedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `${PREFIX}.invalid/f`, url: `https://${PREFIX}.invalid/f`, title: 'Optimistic Outlet' },
  })
).json?.doc?.id

// Twelve items. Four would cover the manual cases, but Case C needs the River
// list to actually SCROLL — with a short list the IntersectionObserver never
// sees a row leave the top and the auto-mark never fires, which is a case that
// asserts nothing rather than a case that passes.
const ITEM_COUNT = 12
const itemIds = []
for (let i = 0; i < ITEM_COUNT; i++) {
  const id = (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedId,
        guidHash: `${PREFIX}-${i}`,
        title: `Optimistic Article ${i}`,
        url: `https://${PREFIX}.invalid/a${i}`,
        summary: 'A fixture article for the optimistic mark gate.',
        publishedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
      },
    })
  ).json?.doc?.id
  itemIds.push(id)
}
precondition(Boolean(feedId) && itemIds.every(Boolean), `admin fixture feed + ${ITEM_COUNT} items created`)

// Case C gets its OWN feed. Sharing the one above meant the earlier cases had
// already consumed most of the list by the time River ran, leaving too few rows
// to scroll — a case starved by its predecessors, which reports as "asserted
// nothing" rather than as a pass, but is still a gate that cannot do its job.
const riverFeedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `${PREFIX}-river.invalid/f`, url: `https://${PREFIX}-river.invalid/f`, title: 'River Outlet' },
  })
).json?.doc?.id
for (let i = 0; i < 14; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: riverFeedId,
      guidHash: `${PREFIX}-river-${i}`,
      title: `River Article ${i}`,
      url: `https://${PREFIX}-river.invalid/r${i}`,
      summary: 'A fixture article for the River auto-mark case.',
      publishedAt: new Date(Date.UTC(2026, 1, i + 1)).toISOString(),
    },
  })
}
precondition(Boolean(riverFeedId), 'admin fixture River feed + 14 items created')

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
// See the header. Without this the reader's service worker re-issues the POST
// from its own thread and `page.route` never sees it.
const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
await otpLogin(page, `${PREFIX}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: riverFeedId } })

const rowFor = (id) => page.locator(`[data-testid="unread-item"][data-item-id="${id}"]`)
const countFor = async (id) => {
  const el = page.locator(`[data-testid="feed-row"][data-feed-id="${id}"] [data-testid="feed-unread-count"]`)
  return Number((await el.textContent())?.trim())
}
const riverCount = () => countFor(riverFeedId)
const feedCount = async () => {
  const el = page.locator(`[data-testid="feed-row"][data-feed-id="${feedId}"] [data-testid="feed-unread-count"]`)
  const text = (await el.textContent())?.trim()
  return Number(text)
}

// A route handler that holds the mark POST open until it is released, so every
// "before the response" assertion has a real window to run in. The decision
// passed to `release` is what eventually lands.
// Every held request keeps its own resolver, and `release` frees ALL of them.
// A single `release` variable reassigned per request only ever freed the LAST
// one — which is invisible while a case drives one mark at a time, and wrong
// the moment River's observer auto-marks several rows in one scroll: the
// earlier requests stayed held forever, so their rollbacks never ran and the
// case reported product defects that were really gate defects.
const held = []
let markRequests = 0
const release = (decision) => {
  for (const resolve of held.splice(0)) resolve(decision)
}
await page.route('**/app-items/mark', async (route) => {
  markRequests += 1
  const gate = new Promise((resolve) => {
    held.push(resolve)
  })
  const decision = await gate
  if (decision === 'abort') return route.abort('failed')
  if (decision === '500') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'boom' }) })
  return route.continue()
})

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await page.click(`[data-testid="feed-row"][data-feed-id="${feedId}"]`, { position: { x: 8, y: 8 } })
await sleep(500)

const countBefore = await feedCount()
assert(countBefore === ITEM_COUNT, `sidebar unread count starts at ${ITEM_COUNT} (saw ${countBefore})`)

// CASE A1 — AC 2, the immediate-removal path. Keyboard `m` on a focused list
// row with no sheet open. This is the ONLY manual, sheet-free, non-swipe path
// whose removal is immediate, so it is the one the removal assertion may use.
// No click to "focus the list" first: the shortcut handler is a DOCUMENT
// keydown, so pressing j works from a fresh load. The click that used to be
// here landed on the sidebar rail's invisible overlay and made the gate CRASH
// rather than fail — and a thrown gate prints no FAIL line, so it reads as a
// pass to anything grepping for one.
await page.keyboard.press('j')
await sleep(250)
const focused = await page.locator('[role="grid"]').first().getAttribute('aria-activedescendant')
assert(Boolean(focused), `keyboard selection is exposed via aria-activedescendant (${focused})`)
if (!focused) {
  console.error('gate-optimistic-mark: no roving selection, cannot drive case A1')
  await browser.close()
  process.exit(1)
}
const targetFromFocus = focused.replace('reader-opt-', '')

markRequests = 0
await page.keyboard.press('m')
// Give the optimistic apply a frame, but nowhere near a round trip: the route
// is still held, so nothing has been answered.
await sleep(250)

assert(markRequests === 1, `the mark request was issued and is still open (${markRequests} in flight)`)
assert((await rowFor(targetFromFocus).count()) === 0, 'AC 2: the row left the unread list BEFORE the response')
const countDuring = await feedCount()
assert(countDuring === countBefore - 1, `AC 2: the sidebar count decremented BEFORE the response (${countBefore} -> ${countDuring})`)
assert((await feedCount()) === countBefore - 1, 'AC 2: exactly one row left the scope')

release('continue')
await sleep(600)
assert((await rowFor(targetFromFocus).count()) === 0, 'the row stays gone once the response lands')

// CASE A2 — AC 2, the DEFERRED branch. With the item's own sheet open, a manual
// read keeps the row (dimmed) and defers the removal to the next article
// change. Read state and dim are observable here, and this is the positive
// assertion that the deferred branch did not regress.
const targetB = itemIds[1]
await rowFor(targetB).locator('[data-testid="open-item"]').click()
await page.waitForSelector('[data-testid="article-sheet"]', { timeout: 5000 })
await sleep(300)

const countBeforeB = await feedCount()
markRequests = 0
const sheet = page.locator('[data-testid="article-sheet"]')
await sheet.locator('[data-testid="mark-read"]').click()
await sleep(250)

assert(markRequests === 1, 'AC 2 (deferred): the mark request is open')
assert((await sheet.locator('[data-testid="mark-unread"]').count()) === 1, 'AC 2: the read state flipped BEFORE the response (the shared toggle now reads "Mark unread")')
assert((await rowFor(targetB).count()) === 1, 'AC 2 (deferred): the row STAYS in the list while its sheet is open')
// COMPUTED opacity, not the class string. The read-row dim moved off
// `[data-swipe-surface]` onto its content on 2026-08-06 (a translucent surface
// let the newly-filled swipe reveal show through the whole row), and a class
// check would have gone quietly green-then-wrong. Reading the computed value
// also refuses a class that is present but overridden.
const dimOf = (id) =>
  rowFor(id)
    .locator('[data-swipe-surface] [role="gridcell"]')
    .first()
    .evaluate((el) => Number(getComputedStyle(el).opacity))
// Pinned to the exact value, not `< 1`. The class check this replaced pinned
// `opacity-60`, and a bare `< 1` would let a change to `opacity-95` pass while
// the row read as undimmed. Same strictness, better mechanism.
const dimmedB = await dimOf(targetB)
assert(dimmedB === 0.6, `AC 2: the row is dimmed BEFORE the response (content opacity ${dimmedB}, expected 0.6)`)
const countDuringB = await feedCount()
assert(countDuringB === countBeforeB - 1, `AC 2: the count decremented BEFORE the response on the deferred path (${countBeforeB} -> ${countDuringB})`)

release('continue')
await sleep(600)
// The deferred removal lands on the next article change / close.
await page.keyboard.press('Escape')
await sleep(600)
assert((await rowFor(targetB).count()) === 0, 'AC 2 (deferred): the row leaves on the next article change, as before')

// CASE B — AC 3, the failure surface. Both shapes the AC names: a 500, and a
// network abort. Each must restore the PRIOR visible state and say so.
// The target is resolved from what is ACTUALLY on screen, never from a fixed
// index. The first version passed `itemIds[3]` and failed its own precondition,
// because `j` selects the FIRST rendered row and the list is sorted newest
// first — so case A1 had already consumed that item. Assuming fixture order
// matches render order is how a gate ends up testing a row that is not there.
const failCase = async (label, decision) => {
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await page.click(`[data-testid="feed-row"][data-feed-id="${feedId}"]`, { position: { x: 8, y: 8 } })
  await sleep(500)

  const before = await feedCount()
  const rowsBefore = await page.locator('[data-testid="unread-item"]').count()
  const itemId = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  const present = Boolean(itemId) && (await rowFor(itemId).count()) === 1
  assert(present, `${label}: a target row is present before the mark (${rowsBefore} unread rows)`)
  // Resolve through count() and bail rather than pressing on: an unguarded
  // locator call on nothing THROWS, and a thrown gate prints no FAIL line, so
  // the crash reads as a pass to anything grepping for one.
  if (!present) return

  markRequests = 0
  const row = rowFor(itemId)
  await row.hover()
  await row.locator('[data-testid="mark-read"]').click()
  await sleep(250)

  // The optimistic half still has to happen on a doomed mark — otherwise this
  // case would pass against a build that never painted at all.
  assert((await rowFor(itemId).count()) === 0, `${label}: the row was removed optimistically while the request was open`)
  assert((await feedCount()) === before - 1, `${label}: the count decremented optimistically`)

  release(decision)
  await sleep(900)

  assert((await rowFor(itemId).count()) === 1, `AC 3 (${label}): the row is BACK in the list after the failure`)
  const restored = await feedCount()
  assert(restored === before, `AC 3 (${label}): the sidebar count is restored (${before} -> ${restored})`)
  assert((await page.locator('[data-testid="unread-item"]').count()) === rowsBefore, `AC 3 (${label}): no row was lost or duplicated`)
  await row.hover()
  assert((await row.locator('[data-testid="mark-read"]').count()) === 1, `AC 3 (${label}): the row's toggle reads "Mark read" again (undimmed, unread)`)

  const errorToast = page.locator('[data-sonner-toast][data-type="error"]')
  assert((await errorToast.count()) >= 1, `AC 3 (${label}): an error toast is showing — a MANUAL path never fails silently`)
}

await failCase('500', '500')
await failCase('abort', 'abort')

// CASE C — AC 3's 2026-08-05 amendment: a failed RIVER AUTO-mark rolls back in
// full but shows NO error toast.
//
// Without this case the exception has no oracle at all: every other assertion
// here drives a manual path, so an implementation that still toasts on auto
// passes, and so does one whose early return is placed a line too high and
// skips the rollback along with the toast. The amendment would be unverifiable,
// which AC 22 does not allow for a gate this spec adds.
{
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await page.click('[data-testid="mode-river"]')
  await sleep(400)
  await page.click(`[data-testid="feed-row"][data-feed-id="${riverFeedId}"]`, { position: { x: 8, y: 8 } })
  await sleep(500)

  const rowsNow = await page.locator('[data-testid="unread-item"]').count()
  assert(rowsNow >= 8, `AC 3 (auto): River mode has enough rows to scroll past (${rowsNow})`)
  const autoId = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  const beforeAuto = await riverCount()

  markRequests = 0
  // Scroll the first row fully past the top of the list, which is what the
  // IntersectionObserver treats as "read" in River mode.
  // Stepped, not a jump. The observer marks a row read when it was VISIBLE and
  // then leaves upward, so a single jump to the bottom can skip that transition
  // entirely and fire nothing.
  for (let step = 0; step < 6; step += 1) {
    await page.evaluate(() => {
      const scroller = document.querySelector('[data-testid="unread-list"]')
      if (scroller) scroller.scrollTop += 260
    })
    await sleep(220)
    if (markRequests > 0) break
  }
  await sleep(500)

  if (markRequests === 0) {
    // Never silently pass: if the auto-mark did not fire, this case proved
    // nothing and must say so rather than reporting green.
    assert(false, 'AC 3 (auto): the River auto-mark did not fire, so this case asserted NOTHING')
  } else {
    // The optimistic half has to happen first, or the rollback below is a
    // rollback of nothing. Same guard as `failCase`.
    const dimmed = await dimOf(autoId)
    assert(dimmed === 0.6, `AC 3 (auto): the row is dimmed while the request is open (content opacity ${dimmed}, expected 0.6)`)
    const during = await riverCount()
    assert(during === beforeAuto - markRequests, `AC 3 (auto): the count dropped by one per open mark (${beforeAuto} -> ${during}, ${markRequests} open)`)
    assert((await rowFor(autoId).locator('[data-testid="undo"]').count()) === 1, 'AC 3 (auto): the row carries its Undo badge while the request is open')

    release('500')
    await sleep(1200)

    // NO toast at all, not merely no RED one. The amended AC 3 says the auto
    // path shows nothing; asserting only `[data-type="error"]` would pass an
    // implementation that suppressed the error and surfaced the failure as a
    // message or a warning instead. This case started on a fresh page, so the
    // stronger assertion is free.
    assert(
      (await page.locator('[data-sonner-toast]').count()) === 0,
      'AC 3 (auto): a failed River auto-mark shows NO toast of any kind (amended AC 3)',
    )
    const row = rowFor(autoId)
    assert((await row.count()) === 1, 'AC 3 (auto): the row is still listed after the failure')
    const undimmed = await dimOf(autoId)
    assert(undimmed === 1, `AC 3 (auto): the row is undimmed again — the rollback ran (content opacity ${undimmed})`)
    assert((await riverCount()) === beforeAuto, 'AC 3 (auto): the sidebar count is restored')
    // The badge is the part the spec review caught: it used to be written
    // outside the mutation, so it survived the rollback and left a pinned Undo
    // on a row that was unread again, with no toast to explain it.
    assert(
      (await row.locator('[data-testid="undo"]').count()) === 0,
      'AC 3 (auto): no in-row Undo badge survives the rollback',
    )
  }
}

await browser.close()
await cleanupFixtures({ feeds: new RegExp(PREFIX), users: new RegExp(PREFIX) })

if (failures > 0) {
  console.error(`gate-optimistic-mark: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-optimistic-mark: all assertions passed')
