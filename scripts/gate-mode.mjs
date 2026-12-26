// Reader v2 Phase 1 Step 5 gate: global River/Triage mode + discoverable switch
// + River auto-read/undo (AC 5, 6, 7). Also the TRANSPLANT home for the river
// auto-mark + undo assertions carried forward from the retired gate-triage.mjs.
//
// Mode is GLOBAL (users.defaultMode), feed-independent — there is no
// per-subscription mode any more (Reader v2 Phase 2, Step 1 removed the field
// entirely). Deterministic scroll driver: fixed 800x400 viewport, fixed 104px
// rows (list/comfortable ROW_HEIGHTS; no virtualizer re-measure), explicit
// scrollTop sets.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
const ROW_H = 104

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
  console.error('gate-mode: cannot bootstrap admin')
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
    body: { canonicalUrl: `gate-mode-${stamp}.invalid/f`, url: `https://gate-mode-${stamp}.invalid/f`, title: 'Mode Outlet' },
  })
).json?.doc?.id
for (let i = 0; i < 10; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `gate-mode-${stamp}-${i}`,
      title: `Mode article ${String(i).padStart(2, '0')}`,
      url: `https://gate-mode.invalid/${i}`,
      summary: `Fixture mode article ${i}.`,
      publishedAt: `2026-03-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
    },
  })
}
assert(Boolean(feedId), 'admin fixture feed + items created')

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
const ctx = await browser.newContext({ viewport: { width: 800, height: 400 } })
const page = await ctx.newPage()
await otpLogin(page, `gate-mode-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
const me = await ctx.request.get(`${BASE}/api/users/me`).then((r) => r.json())
const userId = String(me?.user?.id)

const stateFor = async (id) => {
  const all = await ctx.request.get(`${BASE}/api/item-states?limit=200`).then((r) => r.json())
  return all.docs.find((d) => String(typeof d.item === 'object' ? d.item.id : d.item) === String(id)) ?? null
}
const setScroll = async (top) => {
  await page.locator('[data-testid="unread-list"]').evaluate((el, t) => {
    el.scrollTop = t
  }, top)
  await sleep(500)
}
const modePressed = (opt) => page.locator(`[data-testid="mode-${opt}"]`).getAttribute('aria-pressed')

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await page.click(`[data-testid="feed-row"][data-feed-id="${feedId}"]`, { position: { x: 8, y: 8 } })
await sleep(400)
const itemIds = await page.locator('[data-testid="unread-item"]').evaluateAll((els) => els.map((el) => el.dataset.itemId))
assert(itemIds.length >= 4, `at least 4 fixture rows rendered (${itemIds.length})`)
const [item0, item1, item2] = itemIds

assert((await page.locator('[data-testid="mode-toggle"]').count()) === 1, 'a labeled River/Triage switch is present in the toolbar')
assert((await modePressed('river')) === 'true', 'mode defaults to River')

await page.click('[data-testid="mode-triage"]')
await sleep(400)
assert((await modePressed('triage')) === 'true', 'clicking Triage selects it')
await page.reload({ waitUntil: 'networkidle' })
await sleep(500)
assert((await modePressed('triage')) === 'true', 'Triage persists across a reload')
const userDoc = await ctx.request.get(`${BASE}/api/users/${userId}`).then((r) => r.json())
assert(userDoc?.defaultMode === 'triage', `defaultMode persisted to the Users doc (${userDoc?.defaultMode})`)

// The feed's own mode is triage as well, and that is irrelevant here: the GLOBAL
// mode is the one this leg changes and the one the rule is about.
await page.click(`[data-testid="feed-row"][data-feed-id="${feedId}"]`, { position: { x: 8, y: 8 } })
await sleep(400)
await setScroll(0)
await setScroll(ROW_H + 12)
assert(!(await stateFor(item0))?.readAt, '(b) Triage: item scrolled past is NOT auto-marked read')

await page.click('[data-testid="mode-river"]')
await sleep(400)
assert((await modePressed('river')) === 'true', 'switched back to River')
await setScroll(0)
await setScroll(ROW_H + 12)
assert(Boolean((await stateFor(item0))?.readAt), '(c) River: item scrolled fully past IS auto-marked read')
await page.locator(`[data-item-id="${item0}"] [data-testid="undo"]`).click()
await sleep(400)
assert(!(await stateFor(item0))?.readAt, '(c) undo restores the auto-read item to unread')

await setScroll(0)
await setScroll(ROW_H * 2 + 12) // scroll item0 + item1 past
const item1Row = page.locator(`[data-testid="unread-item"][data-item-id="${item1}"]`)
assert(Boolean((await stateFor(item1))?.readAt), '(d) River auto-read marked item1 read')
assert((await item1Row.count()) === 1, '(d) auto-read item1 stays in the list (dims in place, not removed)')
// Effective opacity of the row's CONTENT, multiplied down the ancestor chain,
// rather than the opacity of the row node itself. The dimming moved from the row
// onto [data-swipe-surface] on 2026-07-27 so the swipe action revealed BEHIND a
// read row is not dimmed along with it. What the reader sees is unchanged, but a
// check pinned to the row node read 1 and failed. Anchoring to the rendered
// content keeps this honest wherever the class ends up living, and it still
// fails if the dimming is removed outright.
const op = await item1Row.evaluate((el) => {
  const title = el.querySelector('[data-testid="open-item"]') ?? el
  let o = 1
  for (let n = title; n && n !== el.parentElement; n = n.parentElement) o *= Number(getComputedStyle(n).opacity)
  return o
})
assert(Number(op) < 1, `(d) auto-read row is dimmed (effective content opacity ${op})`)

await setScroll(0)
const item2Row = page.locator(`[data-testid="unread-item"][data-item-id="${item2}"]`)
await item2Row.hover()
await item2Row.locator('[data-testid="mark-read"]').click()
await sleep(400)
assert((await page.locator(`[data-testid="unread-item"][data-item-id="${item2}"]`).count()) === 0, '(d) a manual Mark read removes the row immediately')

await page.click('[data-testid="nav-recently-read"]')
await sleep(500)
assert((await page.locator(`[data-testid="history-item"][data-item-id="${item1}"]`).count()) === 1, '(e) auto-read item1 appears in Recently Read')
assert((await page.locator(`[data-testid="history-item"][data-item-id="${item2}"]`).count()) === 1, '(e) manually-read item2 appears in Recently Read')

// AC 8 order: item2 was read AFTER
// item1, so it must sort ABOVE it. This is the assertion that catches a
// module-load-frozen readAt timestamp (all reads tied → wrong order).
const order = await page.locator('[data-testid="history-item"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-item-id')))
assert(order.indexOf(item2) < order.indexOf(item1), `(e2) later-read item2 sorts before earlier item1 (order: ${order.indexOf(item2)} < ${order.indexOf(item1)})`)
// Deterministic backstop: the two readAt values MUST differ. A module-load-frozen
// timestamp would tie them and the DOM-order check above could then pass by luck.
const r1 = (await stateFor(item1))?.readAt
const r2 = (await stateFor(item2))?.readAt
assert(Boolean(r1) && Boolean(r2) && r1 !== r2, `(e2) the two reads have distinct readAt timestamps (${r1} !== ${r2})`)

// ─────────────────────────────────────────────────────────────────────────────
// (f) #82: A REMOVAL HOLDS THE READING POSITION, whatever route removed the row.
//
// The reader takes items out of its rendered list from several places. Two of
// them, the list and grid retirement passes, corrected the scroll position, and
// `gate-retirement.mjs` owns those. The rest did not, and that is the defect
// #82 reports: a post disappears above the line you are reading and the line
// moves, which undoes the viewport work #66 shipped.
//
// The rule every route now shares, from `src/app/_frontend/readerRemoval.ts`:
// compensate ONLY for a removed row whose box sits ENTIRELY ABOVE the viewport
// top. An on-screen removal still lets the rows below it move up, because that
// is what removal means to a reader, and the last leg here asserts exactly that
// so "compensate everything" cannot pass.
//
// ⚠ THIS BLOCK RUNS IN TRIAGE, and that is a measurement decision rather than a
// scope decision. `removeItems` never reads the mode; it reads the layout and
// the scroll position. What the mode changes is the FIXTURE: in River every row
// scrolled past is auto-marked read and then owned by the 30-second retirement
// pass, so a row above the viewport top is both already read (which leaves the
// manual Mark read and the swipe nothing to do) and liable to be removed by a
// second remover in the middle of a measurement. Triage auto-marks nothing and
// runs no pass, so a row above the viewport top is still unread and the ONLY
// thing that can move the scroll position is the route under test.
//
// ⚠ ITS OWN CONTEXT, because it intercepts routes and the contexts above must
// not. The swipe leg then takes a THIRD context of its own, a phone, and says
// why where it stands.
//
// ⚠ EVERY STABILITY ASSERTION IS PINNED, and the pin is ORTHOGONAL to it: "the
// reading position did not move" is satisfied perfectly by a build that removes
// nothing at all, so each leg also requires the row it named to be GONE.
//
// ⚠ THE RULE, FOR WHOEVER WRITES THE NEXT ASSERTION HERE: WHERE AN ASSERTION
// TURNS ON A SCROLL POSITION HOLDING STILL, PROVE WHICH MECHANISM HOLDS IT
// BEFORE YOU TRUST THE MUTATION. A surviving mutant is the SYMPTOM; the
// container's `overflow-anchor` is the FIRST thing to check. A container left at
// the default `auto` lets the browser keep the promise on the application's
// behalf, so the assertion passes against code that does nothing, and it passes
// on the machine you are testing on while failing on the reader's phone.
//
// Two engines make that a real divergence rather than a theoretical one:
// Chromium implements scroll anchoring and WebKit implements none at all. Opt
// the container out, and the application's own compensation is the only
// mechanism left, which is the only state in which a mutation test means
// anything. `ReaderItemList.tsx`'s grid container carries the same rule with its
// own measurement, dated 2026-08-26.
//
// ⚠ IT DOES NOT FOLLOW THAT EVERY SCROLL CONTAINER SHOULD OPT OUT. Proving
// which mechanism holds the position can also answer "the browser's, and it
// cannot act here at all". #90's diagnosis measured exactly that for the unread
// list: the virtualizer's rows are absolutely positioned and moved by
// `transform`, which anchoring does not track, so `overflow-anchor` changes
// nothing there and an assertion written against it would pass vacuously. Prove
// it per container; do not generalise from either answer.
//
// MUTATION-TESTED PER ROUTE, five runs, each reverting ONE route to an
// uncompensated `setItems` filter: the manual Mark read, the save, the deferred
// sheet sweep, the swipe exit and the outbox removal each fail their own two
// assertions and nothing else. The outbox mutant SURVIVED the first time, and it
// is the incident the rule above is drawn from: its container's
// `overflow-anchor` was left at `auto`, Chromium was keeping the promise, and
// the container now opts out with `ReaderOutboxView` recording the argument. The
// scope sweep has no mutation test and cannot have one; its own leg says why.
const removalFeedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: {
      canonicalUrl: `gate-mode-removal-${stamp}.invalid/f`,
      url: `https://gate-mode-removal-${stamp}.invalid/f`,
      title: 'Removal Outlet',
    },
  })
).json?.doc?.id
// Twenty, so every leg below can spend a row and still leave six above the
// viewport top and a survivor to anchor on.
for (let i = 0; i < 20; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: removalFeedId,
      guidHash: `gate-mode-removal-${stamp}-${i}`,
      title: `Removal article ${String(i).padStart(2, '0')}`,
      url: `https://gate-mode-removal.invalid/${i}`,
      summary: `Fixture removal article ${i}.`,
      publishedAt: `2026-04-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
    },
  })
}
assert(Boolean(removalFeedId), '(f) admin fixture feed + 20 items created for the removal block')

// `serviceWorkers: 'block'` is load-bearing for the save stub below:
// `public/sw.js` is a pass-through that re-issues every request from its own
// thread, POSTs included, which silently defeats `page.route`.
const rmCtx = await browser.newContext({ viewport: { width: 800, height: 400 }, serviceWorkers: 'block' })
const rmPage = await rmCtx.newPage()
await otpLogin(rmPage, `gate-mode-removal-${stamp}@riverbed.test`)
await rmCtx.request.post(`${BASE}/api/subscriptions`, { data: { feed: removalFeedId } })

// The save's own response, answered locally. `/app-save` runs a LIVE extraction
// against the item's url, and this fixture's urls are `.invalid` on purpose, so
// the real route answers a failure and `doSave`'s rollback puts the row back
// inside the window this leg measures. Stubbing the response is what makes the
// leg about the removal rather than about the network. Everything the client
// does is still real: the optimistic apply, the removal, the compensation and
// the settle all run exactly as they ship.
await rmPage.route('**/app-save', (route) =>
  route
    .fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, save: { id: `gate-mode-save-${stamp}` }, state: { readAt: new Date().toISOString() } }),
    })
    .catch(() => {}),
)

await rmPage.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await rmPage.click(`[data-testid="feed-row"][data-feed-id="${removalFeedId}"]`, { position: { x: 8, y: 8 } })
await sleep(500)
if ((await rmPage.locator('[data-testid="mode-triage"]').getAttribute('aria-pressed')) !== 'true') {
  await rmPage.click('[data-testid="mode-triage"]')
  await sleep(400)
}
assert(
  (await rmPage.locator('[data-testid="mode-triage"]').getAttribute('aria-pressed')) === 'true',
  '(f) precondition: the block runs in Triage, so nothing auto-marks and no retirement pass can move the list',
)

// ONE evaluate per sample, returning everything a leg needs: the scroll offset,
// and the FIRST VISIBLE row with its offset below the list's own visible top.
// That row is the reading position, and holding it still is the whole ticket.
const rmProbe = () =>
  rmPage.locator('[data-testid="unread-list"]').evaluate((el) => {
    const listTop = el.getBoundingClientRect().top
    const rows = [...el.querySelectorAll('[data-testid="unread-item"]')]
    const first = rows.find((r) => r.getBoundingClientRect().bottom > listTop + 1)
    return {
      scrollTop: Math.round(el.scrollTop),
      anchor: first?.getAttribute('data-item-id') ?? null,
      offset: first ? Math.round(first.getBoundingClientRect().top - listTop) : null,
      rendered: rows.length,
    }
  })
// The row a leg is about to remove: the SECOND row that is entirely above the
// viewport top. Read fresh each leg, because each leg spends one row and the
// indices move under it.
const rmVictimAbove = () =>
  rmPage.locator('[data-testid="unread-list"]').evaluate((el) => {
    const listTop = el.getBoundingClientRect().top
    const above = [...el.querySelectorAll('[data-testid="unread-item"]')].filter(
      (r) => r.getBoundingClientRect().bottom <= listTop,
    )
    return above.length >= 2 ? above[1].getAttribute('data-item-id') : null
  })
// The first row that occupies visible pixels, which is the on-screen leg's row.
const rmVictimOnScreen = () =>
  rmPage.locator('[data-testid="unread-list"]').evaluate((el) => {
    const listTop = el.getBoundingClientRect().top
    const rows = [...el.querySelectorAll('[data-testid="unread-item"]')]
    const first = rows.find((r) => r.getBoundingClientRect().bottom > listTop + 1)
    return first?.getAttribute('data-item-id') ?? null
  })
const rmPresent = (id) => rmPage.locator(`[data-testid="unread-item"][data-item-id="${id}"]`).count()
const rmScrollTo = async (top) => {
  await rmPage.locator('[data-testid="unread-list"]').evaluate((el, t) => {
    el.scrollTop = t
  }, top)
  await sleep(400)
}

// Six rows past the top, so the victim is well clear of the boundary and six
// rows of overscan keep it mounted and therefore drivable.
const RM_OFFSET = ROW_H * 6

/**
 * One leg: park the list, name a row that is entirely above the viewport top,
 * remove it by ONE route, and require the reading position to be exactly where
 * it was.
 */
const rmLegAbove = async (label, trigger, arm) => {
  await rmScrollTo(0)
  await rmScrollTo(RM_OFFSET)
  const victim = await rmVictimAbove()
  // Anything the route needs BEFORE the measurement opens. A step that moves the
  // list itself belongs here, never in `trigger`, and the list is parked again
  // after it so the measurement brackets the removal alone.
  if (arm) {
    await arm(victim)
    await sleep(300)
    await rmScrollTo(RM_OFFSET)
  }
  const before = await rmProbe()
  const wasListed = victim !== null && (await rmPresent(victim)) === 1
  assert(
    wasListed && before.anchor !== null && before.anchor !== victim,
    `(f) ${label} precondition: a listed row sits entirely above the visible top and another row holds the reading position (victim ${victim}, anchor ${before.anchor})`,
  )
  await trigger(victim)
  await sleep(900)
  const after = await rmProbe()
  // THE PIN. Orthogonal to the two assertions below, which a build that removes
  // nothing satisfies perfectly.
  assert((await rmPresent(victim)) === 0, `(f) ${label}: the row actually left the list (${victim})`)
  assert(
    after.anchor === before.anchor && Math.abs(after.offset - before.offset) <= 2,
    `(f) ${label}: the first visible row keeps its position (${before.anchor} at ${before.offset} -> ${after.anchor} at ${after.offset})`,
  )
  assert(
    Math.abs(after.scrollTop - (before.scrollTop - ROW_H)) <= 2,
    `(f) ${label}: the scroll offset moved by exactly the removed row's height (${before.scrollTop} -> ${after.scrollTop}, row ${ROW_H}px)`,
  )
}

// ── route 1 of 6: the manual Mark read ───────────────────────────────────────
// `dispatchEvent`, never `click`: Playwright's click scrolls its target into
// view first, and a row scrolled into view is no longer the row this block is
// about.
await rmLegAbove('manual Mark read', (victim) =>
  rmPage.locator(`[data-item-id="${victim}"] [data-testid="mark-read"]`).dispatchEvent('click'),
)

// BLOCK (g). #128's INSTRUMENT RECORDS SOMETHING.
//
// One claim, and it is not about the reader's behaviour. The trace in
// `src/app/_frontend/retirementTrace.ts` ships to production so a real iPhone can
// answer a question this suite cannot reach, and an instrument that silently
// records nothing would waste a deploy and an evening before anyone noticed. That
// failure is indistinguishable from "the defect did not reproduce", which is the
// same unattributable shape `gate-kick-failure` case 6 was just fixed for.
//
// It asserts the PIPE, not a number. The numbers belong to the device.
//
// ⚠ IT RUNS HERE, ON `rmPage`, AND NOT AT THE END OF THE FILE. It was written
// there first and failed: `removeWithCompensation` is only reached when a removed
// row sits above the viewport top, so on an unscrolled three-row list the remover
// takes its `apply()`-and-return path and records nothing. This block reuses the
// fixture and the helpers that already park a scrolled list, which is the only
// state where the traced code runs at all.
{
  await rmPage.goto(`${BASE}/reader?retirementTrace=1`, { waitUntil: 'networkidle' })
  await sleep(1200)
  await rmScrollTo(0)
  await rmScrollTo(RM_OFFSET)

  const panel = rmPage.locator('[data-testid="retirement-trace"]')
  assert(
    (await panel.count()) === 1,
    '(g) the trace panel renders when the page asks for it with ?retirementTrace=1',
  )

  // The control. A panel that rendered a stale line would satisfy the assertion
  // below without any removal happening.
  const emptyText = await panel.locator('pre').innerText()
  assert(
    /no retirement events/i.test(emptyText),
    `(g) precondition: the trace starts empty, so a line below can only come from a real removal (got ${JSON.stringify(emptyText.slice(0, 60))})`,
  )

  const victim = await rmVictimAbove()
  assert(
    victim !== null,
    '(g) precondition: a row sits entirely above the visible top, which is the only state the traced remover runs in',
  )
  await rmPage
    .locator(`[data-item-id="${victim}"] [data-testid="mark-read"]`)
    .dispatchEvent('click')
  await sleep(1600)

  const traced = await panel.locator('pre').innerText()
  assert(
    /list-remove/.test(traced),
    `(g) one removal writes one trace line naming its route (got ${JSON.stringify(traced.slice(0, 200))})`,
  )
  // ⚠ `/err=/` IS NOT ASSERTED, AND THAT IS THE FIX FOR A VACUOUS LINE THAT WAS
  // HERE. `formatRetirementTrace` emits `err=` on every line unconditionally, so
  // once `/list-remove/` has matched, `/err=/` cannot fail: it re-tested the
  // formatter's own template rather than the pipe.
  //
  // What CAN fail is whether the traced call reached the compensating path at
  // all. A pass that bails records `moved=bail target=- err=-`, which is a real
  // trace line naming a real route and carries no reading whatsoever, and that
  // is exactly the "instrument records nothing useful" outcome this block
  // exists to catch. The NUMBERS stay unpinned: only their presence is required,
  // because pinning one here would pin the answer the device is being asked for.
  const bailed = /moved=bail/.test(traced)
  const hasTarget = /target=-?\d/.test(traced)
  const hasError = /err=-?\d/.test(traced)
  assert(
    !bailed && hasTarget && hasError,
    `(g) the trace line carries a real compensation and a real error reading, which is what #128 needs (bailed ${bailed}, target ${hasTarget}, err ${hasError}; got ${JSON.stringify(traced.slice(0, 200))})`,
  )

  // ⚠ THE INSTRUMENT IS TURNED OFF BEFORE THIS BLOCK HANDS `rmPage` ON, and this
  // is a cleanup rather than an assertion about the panel. `?retirementTrace=1`
  // now LATCHES in `sessionStorage`, so nothing later in this file would clear
  // it, and the panel is `fixed bottom-0 z-[9999] max-h-[45vh]` over an 800x400
  // viewport. Routes 2 to 6 keep using this page and three of them use a real
  // `.click()`, which Playwright fails outright on a target another element
  // covers. Leaving it latched is a flake waiting for a row to land low enough.
  //
  // The Off button is pressed rather than the storage key being cleared by hand,
  // because `disableRetirementTrace()` clears the module's cached flag as well as
  // the latch, and nothing here reloads the page for a fresh cache to be read.
  //
  // The assertion that follows is what stops the cleanup rotting: a panel that
  // stayed would take every later route down with it, one confusing failure at a
  // time, instead of failing here by name.
  await panel.locator('[data-testid="retirement-trace-off"]').click()
  await sleep(300)
  assert(
    (await panel.count()) === 0,
    `(g) the Off button leaves the page with no trace panel over it, so the routes below are not clicking through an overlay (${await panel.count()} panel(s) left)`,
  )
}


// ── route 2 of 6: the save, which is terminal ────────────────────────────────
// The why-line is left empty on purpose. This leg is about the removal, and the
// prompt commits an empty why, so typing one would only add a way to fail.
//
// ⚠ THE PROMPT IS ARMED BEFORE THE MEASUREMENT, not inside it, and that is not a
// convenience. Opening it FOCUSES its input, and a browser scrolls a focused
// field into view, so the list moves by several hundred pixels before anything
// has been removed. Measured across the arming step this leg reports that as a
// compensation failure, which it is not. Parking the list again after the prompt
// is open brackets the removal alone.
await rmLegAbove(
  'save',
  (victim) =>
    rmPage.locator(`[data-item-id="${victim}"] [data-testid="confirm-save"]`).dispatchEvent('click'),
  async (victim) => {
    await rmPage.locator(`[data-item-id="${victim}"] [data-testid="save"]`).dispatchEvent('click')
    await sleep(250)
    // ⚠ A WHY-LINE IS REQUIRED. `doSave` refuses an empty one before the
    // mutation starts, so a leg that leaves it blank measures a save that never
    // happened. Written through the native value setter rather than through
    // `fill`, because `fill` focuses its target and a browser scrolls a focused
    // field into view, which is the very movement this leg is measuring.
    await rmPage.locator(`[data-item-id="${victim}"] [data-testid="why-input"]`).evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(el, 'gate-mode removal why')
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
  },
)

// ── route 3 of 6: the deferred sweep when the article sheet closes ───────────
// The hardest of the six, and the one most worth having. A row marked read from
// inside the sheet STAYS in the list while it is the open article, so prev/next
// stays anchored; the removal happens on close, in an effect, after the close
// has already restored the scroll offset it recorded at open time. So this leg
// proves the compensation composes with that restore rather than fighting it.
await rmLegAbove('deferred sheet sweep', async (victim) => {
  await rmPage.locator(`[data-item-id="${victim}"] [data-testid="open-item"]`).dispatchEvent('click')
  await rmPage.waitForSelector('[data-testid="article-sheet"]', { timeout: 10000 })
  await sleep(500)
  await rmPage.locator('[data-testid="mark-read-top"]').click()
  await sleep(400)
  await rmPage.locator('[data-testid="close-article"]').click()
})

// ── route 4 of 6: the swipe exit ─────────────────────────────────────────────
// The one route whose removal happens somewhere other than where it was asked
// for, which is exactly why it needs its own leg. A swipe-committed read row
// leaves the list only when the slide has FINISHED and the mutation has SETTLED
// OK. So: hold the mark, swipe a row that is ON SCREEN, scroll it above the
// visible top while its mark is still on the wire, then release. The row leaves
// from above the viewport, and its contract is unchanged.
//
// ⚠ ITS OWN MOBILE CONTEXT, and that was measured rather than assumed. A
// `hasTouch` context at this block's 800x400 desktop shape accepts
// `Input.dispatchTouchEvent` and the row does not move a pixel: the surface
// transform sampled mid-gesture read 0, and no mark went out. The shape
// `gate-swipe-feedback.mjs` uses works, so this leg takes it: 390x844,
// `isMobile`, `deviceScaleFactor: 2`. A swipe is a phone gesture in any case, so
// the phone is where it belongs.
//
// ⚠ NOTHING IS ASSUMED ABOUT THE ROW HEIGHT HERE. The desktop legs subtract
// `ROW_H`, which is this gate's fixed 104px list row. This context is a
// different width and may resolve a different density, so the victim's height
// is MEASURED before the removal and the assertion subtracts that.
{
  const swCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
  })
  const swPage = await swCtx.newPage()
  await otpLogin(swPage, `gate-mode-swipe-${stamp}@riverbed.test`)
  await swCtx.request.post(`${BASE}/api/subscriptions`, { data: { feed: removalFeedId } })

  let swHold = true
  const swHeld = []
  let swMarks = 0
  await swPage.route('**/app-items/mark', async (route) => {
    swMarks += 1
    if (swHold) await new Promise((resolve) => swHeld.push(resolve))
    return route.continue().catch(() => {})
  })

  await swPage.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await swPage.waitForSelector('[data-testid="unread-item"]', { timeout: 15000 })
  await sleep(600)
  assert(
    await swPage.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches),
    '(f) swipe exit precondition: this context really is a coarse-pointer device',
  )

  const swScrollTo = async (top) => {
    await swPage.locator('[data-testid="unread-list"]').evaluate((el, t) => {
      el.scrollTop = t
    }, top)
    await sleep(400)
  }
  const swProbe = () =>
    swPage.locator('[data-testid="unread-list"]').evaluate((el) => {
      const listTop = el.getBoundingClientRect().top
      const rows = [...el.querySelectorAll('[data-testid="unread-item"]')]
      const first = rows.find((r) => r.getBoundingClientRect().bottom > listTop + 1)
      return {
        scrollTop: Math.round(el.scrollTop),
        anchor: first?.getAttribute('data-item-id') ?? null,
        offset: first ? Math.round(first.getBoundingClientRect().top - listTop) : null,
      }
    })

  await swScrollTo(0)
  const geom = await swPage.locator('[data-testid="unread-list"]').evaluate((el) => {
    const rows = [...el.querySelectorAll('[data-testid="unread-item"]')]
    const target = rows[1]
    if (!target) return null
    const r = target.getBoundingClientRect()
    return {
      id: target.getAttribute('data-item-id'),
      right: Math.round(r.right),
      midY: Math.round(r.top + r.height / 2),
      height: Math.round(r.height),
    }
  })
  assert(
    Boolean(geom?.id) && geom.height > 0,
    `(f) swipe exit precondition: a second row is rendered and measurable (${geom?.id}, ${geom?.height}px tall)`,
  )

  const cdp = await swCtx.newCDPSession(swPage)
  // The same shape `gate-swipe-feedback.mjs` uses for a COMMITTING swipe: four
  // moves with no wait between them, then a short settle, then the release. A
  // left swipe on an unread row is "mark read", and 100px clears the 60px
  // threshold.
  const fromX = geom.right - 40
  const toX = geom.right - 140
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y: geom.midY }] })
  for (let i = 1; i <= 4; i++) {
    const x = Math.round(fromX + ((toX - fromX) * i) / 4)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: geom.midY }] })
  }
  await sleep(60)
  // SAMPLED MID-GESTURE, with the finger still down. This splits the two ways
  // this leg can fail: a gesture the row never felt, and a gesture the row felt
  // but did not commit. Sampling after the release would measure the settled
  // state, which is identical to never having moved.
  const swShift = await swPage.evaluate((id) => {
    const el = document.querySelector(`[data-item-id="${id}"] [data-swipe-surface]`)
    if (!el) return null
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform)
    return Math.round(m.m41)
  }, geom.id)
  assert(
    swShift !== null && swShift < -20,
    `(f) swipe exit precondition: the row follows the finger on a left swipe (shift ${swShift}px)`,
  )
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(700)
  // ⚠ THE MARK COUNT IS THE LOAD-BEARING HALF of this precondition. "Still
  // listed while its mark is held" is equally true of a gesture that committed
  // nothing, and then every assertion below would be measuring a swipe that
  // never happened.
  assert(
    (await swPage.locator(`[data-testid="unread-item"][data-item-id="${geom.id}"]`).count()) === 1 && swMarks >= 1,
    `(f) swipe exit precondition: the swipe committed a mark and the row is still in the list while that mark is held (${swMarks} mark request(s), listed ${(await swPage.locator(`[data-testid="unread-item"][data-item-id="${geom.id}"]`).count()) === 1})`,
  )

  await swScrollTo(geom.height * 6)
  const before = await swProbe()
  assert(
    before.anchor !== null && before.anchor !== geom.id,
    `(f) swipe exit precondition: the swiped row is now above the visible top and another row holds the reading position (anchor ${before.anchor})`,
  )
  swHold = false
  for (const resolve of swHeld.splice(0, swHeld.length)) resolve()
  await sleep(1500)
  const after = await swProbe()
  assert(
    (await swPage.locator(`[data-testid="unread-item"][data-item-id="${geom.id}"]`).count()) === 0,
    `(f) swipe exit: the row actually left the list (${geom.id})`,
  )
  assert(
    after.anchor === before.anchor && Math.abs(after.offset - before.offset) <= 2,
    `(f) swipe exit: the first visible row keeps its position (${before.anchor} at ${before.offset} -> ${after.anchor} at ${after.offset})`,
  )
  assert(
    Math.abs(after.scrollTop - (before.scrollTop - geom.height)) <= 2,
    `(f) swipe exit: the scroll offset moved by exactly the removed row's height (${before.scrollTop} -> ${after.scrollTop}, row ${geom.height}px)`,
  )
  await swCtx.close()
}

// ── the negative half: an ON-SCREEN removal still moves the rows below up ────
// Without this leg every assertion above is satisfied by "compensate every
// removal", which would hold the position over a hole the reader can see.
{
  await rmScrollTo(0)
  await rmScrollTo(RM_OFFSET)
  const victim = await rmVictimOnScreen()
  const before = await rmProbe()
  assert(
    victim !== null && victim === before.anchor,
    `(f) on-screen removal precondition: the row about to be removed is the one occupying the visible top (${victim})`,
  )
  await rmPage.locator(`[data-item-id="${victim}"] [data-testid="mark-read"]`).dispatchEvent('click')
  await sleep(900)
  const after = await rmProbe()
  assert((await rmPresent(victim)) === 0, `(f) on-screen removal: the row actually left the list (${victim})`)
  assert(
    after.scrollTop === before.scrollTop,
    `(f) on-screen removal: the scroll offset is NOT compensated (${before.scrollTop} -> ${after.scrollTop})`,
  )
  assert(
    after.anchor !== before.anchor,
    `(f) on-screen removal: the row below moves up into the freed space (${before.anchor} -> ${after.anchor})`,
  )
}

// ── route 5 of 6: the scope sweep ────────────────────────────────────────────
// ⚠ THE SCOPE SWEEP CANNOT LEAVE A SURVIVOR, and that is a property of the
// feature rather than a gap in this gate. `markAllInScope` removes every loaded
// item whose feed is in the CURRENT scope, and the rendered list IS the current
// scope, so the list it removes from is emptied entirely. There is no anchor
// left to hold and no shift to measure. What is still assertable, and is
// asserted, is that the sweep lands the scroll offset at the top rather than
// stranding it at a stale offset over an empty list.
{
  await rmScrollTo(0)
  await rmScrollTo(RM_OFFSET)
  const before = await rmProbe()
  assert(
    before.scrollTop > 0 && before.rendered > 0,
    `(f) scope sweep precondition: the list is scrolled and populated (offset ${before.scrollTop}, ${before.rendered} row(s))`,
  )
  await rmPage.locator('[data-testid="mark-all-read"]').click()
  await sleep(1500)
  assert(
    (await rmPage.locator('[data-testid="unread-item"]').count()) === 0,
    `(f) scope sweep: the scope's rows all left the list (${await rmPage.locator('[data-testid="unread-item"]').count()} row(s) left)`,
  )
  // The scrolled list is GONE, replaced by the empty state, so there is no
  // container left to read an offset off. That is the same sentence the comment
  // above this block makes, stated once more as an assertion: nothing survived,
  // therefore nothing could have been held.
  assert(
    (await rmPage.locator('[data-testid="empty-state"]').count()) === 1,
    '(f) scope sweep: the emptied scope shows the empty state, so no reading position survived the sweep to be held',
  )
}

// ── route 6 of 6: the outbox removal ─────────────────────────────────────────
// ⚠ THIS ROUTE REMOVES FROM A DIFFERENT LIST, and #82's count of eight sites
// passes over that. `removeSave` takes a save out of the OUTBOX, which is its
// own view, with its own scroll container, no virtualizer and therefore no
// measurement cache to sum a height out of. It is the same defect all the same:
// remove a save that sits above the visible top and the save the reader is
// looking at moves. So it takes the same rule, measured off the DOM, and this
// leg is the proof.
{
  const rmItemDocs =
    (await rmCtx.request.get(`${BASE}/api/items?where[feed][equals]=${removalFeedId}&limit=50`).then((r) => r.json()))
      ?.docs ?? []
  // Created through the API rather than through the save prompt. This leg is
  // about removing a save, not about making one, and twenty trips through the
  // live extraction would buy nothing it asserts.
  for (const doc of rmItemDocs.slice(0, 20)) {
    await rmCtx.request.post(`${BASE}/api/saves`, { data: { item: doc.id, why: `gate-mode removal ${doc.id}` } })
  }
  await rmPage.click('[data-testid="nav-outbox"]')
  await rmPage.waitForSelector('[data-testid="outbox-item"]', { timeout: 10000 })
  await sleep(600)
  const obProbe = () =>
    rmPage.locator('[data-testid="outbox-scroll"]').evaluate((el) => {
      const top = el.getBoundingClientRect().top
      const rows = [...el.querySelectorAll('[data-testid="outbox-item"]')]
      const first = rows.find((r) => r.getBoundingClientRect().bottom > top + 1)
      const above = rows.filter((r) => r.getBoundingClientRect().bottom <= top)
      const victim = above.length >= 2 ? above[1] : null
      return {
        scrollTop: Math.round(el.scrollTop),
        anchor: first?.getAttribute('data-save-id') ?? null,
        offset: first ? Math.round(first.getBoundingClientRect().top - top) : null,
        victim: victim?.getAttribute('data-save-id') ?? null,
        // Measured, never assumed: an outbox row's height depends on its why
        // line and on its badges, so there is no constant to subtract.
        victimHeight: victim ? Math.round(victim.getBoundingClientRect().height) : null,
        rendered: rows.length,
      }
    })
  // Just into the THIRD save, so two sit above the visible top whatever height a
  // save has. A fixed distance held only for the row height it was chosen at.
  await rmPage.locator('[data-testid="outbox-scroll"]').evaluate((el) => {
    const third = el.querySelectorAll('[data-testid="outbox-item"]')[2]
    el.scrollTop += third.getBoundingClientRect().top - el.getBoundingClientRect().top + 20
  })
  await sleep(400)
  const before = await obProbe()
  assert(
    before.victim !== null && before.anchor !== null && before.anchor !== before.victim,
    `(f) outbox removal precondition: a save sits entirely above the visible top and another save holds the reading position (victim ${before.victim}, anchor ${before.anchor}, offset ${before.scrollTop})`,
  )
  await rmPage.locator(`[data-save-id="${before.victim}"] [data-testid="outbox-remove"]`).dispatchEvent('click')
  await sleep(250)
  await rmPage.locator(`[data-save-id="${before.victim}"] [data-testid="outbox-remove-confirm"]`).dispatchEvent('click')
  await sleep(1200)
  const after = await obProbe()
  assert(
    (await rmPage.locator(`[data-testid="outbox-item"][data-save-id="${before.victim}"]`).count()) === 0,
    `(f) outbox removal: the save actually left the outbox (${before.victim})`,
  )
  assert(
    after.anchor === before.anchor && Math.abs(after.offset - before.offset) <= 2,
    `(f) outbox removal: the first visible save keeps its position (${before.anchor} at ${before.offset} -> ${after.anchor} at ${after.offset})`,
  )
  assert(
    Math.abs(after.scrollTop - (before.scrollTop - before.victimHeight)) <= 2,
    `(f) outbox removal: the scroll offset moved by exactly the removed save's height (${before.scrollTop} -> ${after.scrollTop}, save ${before.victimHeight}px)`,
  )
}

await rmCtx.close()

await browser.close()
if (failures > 0) {
  console.error(`gate-mode: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-mode: all assertions passed')
