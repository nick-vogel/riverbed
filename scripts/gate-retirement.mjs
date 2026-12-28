// Read-row retirement gate. Phase 6 (RVBD-18), steps 3, 4, 5 and 6.
//
// AC 20's list half: an auto-read River row whose bottom edge is fully above the
// visible top retires once `READ_RETIRE_DWELL_MS` has elapsed SINCE ITS MARK
// SETTLED, the removal and the `scrollTop` compensation land in one update, and
// the anchor content never moves. Plus the two 2026-08-26 clarifications'
// integration halves, which nothing else can prove:
//
//   (a) the dwell is clocked from the SETTLE, not from the optimistic write;
//   (b) no pass runs while the article sheet is open, and exactly one runs after
//       it closes;
//   (c) a stamp is REFUSED when `listGenRef` moved under the mark, which is what
//       keeps a row restored by mark-all Undo out of the retirement rule.
//
// AC 21's two negative halves, in the list layout, are block D: neither the
// clock nor the position retires anything on its own. The grid twins are AC 28's.
//
// AC 22's discrimination is block E: retirement's scope is the MARK SOURCE, not
// the mode. A MANUAL read removes its row at mark time, in River exactly as in
// Triage, while an auto read beside it stays dimmed in place waiting out a dwell.
//
// Block I is #128's touch pause, and it is the only executable coverage of the
// half of that fix which is not arithmetic: the listeners attaching to a
// conditionally mounted scroll container, the guard's placement inside
// `runRetirementPass`, and the deferred pass the lift buys. Its own header states
// what it cannot prove.
//
// AC 28 is block F, in the GRID layout: removal is restricted to the longest
// eligible CONTIGUOUS PREFIX truncated down to a multiple of the rendered column
// count, and the compensation is MEASURED off the anchor card rather than
// computed from a row height that does not exist there. AC 21's two negative
// halves run again as `'grid: '`-prefixed twins on that block's dwell.
//
// ⚠ `serviceWorkers: 'block'` IS LOAD-BEARING. `public/sw.js` is a pass-through
// registered by the reader and it re-issues every request from its own thread,
// POSTs included, which silently defeats `page.route`. Without the block every
// hold below does nothing at all and the gate reds against correct code. Written
// up first at `scripts/gate-mark-all.mjs`; `gate-optimistic-mark.mjs` carries the
// same note.
//
// ⚠ EVERY READ IS BOUNDED AND NAMED, through `bounded` below. A bounded
// `waitForSelector` followed by an unbounded read of the SAME element is NOT
// bounded, and that exact shape has now killed a run of this epic five times.
// The fifth died at 52 assertions with no summary printed, so the mutant's
// result was simply lost. `page.evaluate` takes no `timeout` option of its own, so the bound
// is applied to the promise instead, and a timeout reports by name rather than
// throwing.
//
// ⚠ EVERY PRESERVATION ASSERTION HERE IS PINNED, and each pin is ORTHOGONAL to
// what it pins. "The row did not retire" is satisfied by a build where nothing
// ever retires, so each block also requires the rows that SHOULD have gone to be
// gone. The pin fails for reasons the assertion cannot, which is the whole point
// of it.
//
// THE WALL CLOCK IS REAL AND IT IS ACCEPTED. `READ_RETIRE_DWELL_MS` is 30 000 ms
// and it is NOT lowered for a gate run: `gate-swipe-feedback.mjs` and
// `gate-keyboard.mjs` both make River auto-read rows and then interact with them,
// and a gate-only value would prove the gate rather than the product.
//
// ⚠ NO DWELL COUNT AND NO RUNTIME IS WRITTEN DOWN HERE, and their absence is the
// point rather than an oversight. Both are DERIVABLE: run the gate and measure
// them. A number in prose is not derivable, it is a claim, and three review rounds
// running on this branch have now found the same root cause, a measured number
// written into a comment that a later step was told to consume and that went stale
// on the next commit. The third of them was THIS paragraph, which said five and
// listed five blocks after two more had been added. Correcting the number a third
// time would produce a fourth instance, so the number goes instead. Phase 7 writes
// `scripts/gate-reader-timings.json` from a measured full-suite run, which is
// where a runtime belongs and the only place it stays true.
//
// WHAT A RUN CANNOT RECOVER IS THE OVERLAP REASONING, so that is what this header
// carries instead: per block, whether it spends a dwell of its own and on what
// condition it may share another's. Step 4 permits the sharing and step 6 added
// that a shared SURFACE counts as well as shared rows. Three different clauses are
// in play and each block rests on exactly one of them:
//
//   A, B, C  spend their own. Each needs a dwell to elapse under a list it is
//            holding still, and none of them is idle while another runs.
//
//   D        carries BOTH of AC 21's halves on ONE dwell, on DISJOINT ROWS: the
//            on-screen row half (a) keeps is never a row half (b) waits on, and
//            neither half retires, sweeps or restores the other's row.
//
//   E        spends none and shares none. Its whole claim is that a manual read
//            removes its row WITHOUT waiting for a dwell, and the auto row it
//            contrasts against is sampled inside that row's own dwell rather than
//            across it.
//
//   F        spends its own and cannot share, and the reason is the SURFACE rather
//            than the rows. It is the only block in the grid and the layout
//            control is global to the reader, so switching to it while another
//            block was still sampling would replace the very list geometry that
//            block's assertions are written against.
//
//   I        spends two and shares none. Each of its legs needs a dwell to elapse
//            WHILE a finger is held on the container, which no other block is in
//            a position to lend, and its two legs cannot share one because the
//            first leg's lift retires the very rows the second would need.
//
//   G, H     each spend one after their second scroll, and each ages a stale stamp
//            for free inside the blocks that run between its two halves. That
//            sharing rests on SCOPE: every block owns its own feed, both
//            retirement passes iterate `visibleItemsRef.current`, and a block's
//            rows are not in that list at all while another block holds the scope.
//            Their own headers carry the full argument.
//
// ⚠ THE SCOPE CLAUSE IS THE ONE THAT HOLDS FOR G AND H, NEVER THE LAYOUT, and an
// earlier version of their argument rested it on the layout and was wrong.
// `runRetirementPass` does not stand down in the grid: its branch is
// `if (isGrid) { runGridRetirementPass(list, viewportTop); return }`, so a pass
// runs there too and it retires rows. Read the layout as the guarantee and giving
// two blocks one feed would look safe, which it is not.
import { readFileSync } from 'node:fs'

import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'

import { cleanupFixtures } from './_fixture-cleanup.mjs'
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

// A PRECONDITION IS NOT A TEST CASE. The global rule `tests-state-a-rule` names
// for deletion "a test that passes whatever the implementation does", and a check
// that this gate's own fixture writes returned an id is exactly that: the
// product had no part in deciding it, so a green `ok:` line for it only inflates
// the total. A broken fixture must ABORT instead, because a summary printed on
// the far side of one reads as a verdict on measurements that could not have
// been made.
//
// This gate cleans up through ONE EXIT PATH rather than a `finally`, so a
// precondition goes out that same door. `scripts/lib/precondition.mjs` throws,
// which would fly straight past `teardown` and leave 200-odd fixture items behind.
//
// THE NAME DIFFERS FROM THAT MODULE'S ON PURPOSE. This one is `async` and exits;
// that one is sync and throws. One name over two contracts invites a call with the
// `await` left off, which would report the failure and then carry on regardless.
let browser = null
const teardown = async () => {
  await browser?.close().catch(() => {})
  await cleanupFixtures({ feeds: new RegExp(PREFIX), users: new RegExp(PREFIX) }).catch(() => {})
}
const preconditionOrExit = async (cond, m) => {
  if (cond) return
  console.error(`PRECONDITION FAILED: ${m}`)
  await teardown()
  process.exit(1)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// The one bound. Every page read below goes through it, so an absent element, a
// navigated page or a hung evaluate reports as a NAMED failure and the run still
// reaches its summary. Returns `fallback` on either, never throws.
const BOUND_MS = 8000
const bounded = async (label, thenable, fallback = null, ms = BOUND_MS) => {
  let timer
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ __boundTimedOut: true }), ms)
  })
  const settled = await Promise.race([
    Promise.resolve(thenable).catch((err) => ({ __boundThrew: String(err?.message ?? err) })),
    timeout,
  ])
  clearTimeout(timer)
  if (settled && settled.__boundTimedOut) {
    assert(false, `${label}: timed out after ${ms}ms`)
    return fallback
  }
  if (settled && settled.__boundThrew) {
    assert(false, `${label}: ${settled.__boundThrew}`)
    return fallback
  }
  return settled
}

// The dwell is PARSED out of `reader/shared.ts` rather than restated as 30000.
//
// A `.mjs` gate CAN import that module today (it carries only erasable syntax
// and imports nothing, and CI pins Node 24), so this is a coupling choice, not a
// capability one: an import binds a browserless gate to the app's module graph,
// and one future VALUE import of a `.tsx` module there would break this gate at
// load with a failure naming the gate rather than the change. `ROW_HEIGHTS`' 104
// is read out of the same file by `gate-demo-reading.mjs`, so the shape has
// precedent.
//
// ANTI-VACUITY IS THE PARSE'S OWN JOB, and it is the same rule AC 1(f) uses
// in `gate-module-boundary.mjs`: no declaration, or more than one, FAILS the
// gate. A parse that finds nothing and carries on would assert against
// `undefined` and pass.
const SHARED_PATH = 'src/app/_frontend/reader/shared.ts'
let DWELL_MS = 0
{
  let src = ''
  try {
    src = readFileSync(SHARED_PATH, 'utf8')
  } catch (err) {
    assert(false, `AC 20: ${SHARED_PATH} could not be read (${String(err?.message ?? err)})`)
  }
  const decls = [...src.matchAll(/^export const READ_RETIRE_DWELL_MS\s*=\s*([0-9_]+)\s*$/gm)]
  assert(decls.length === 1, `AC 20: READ_RETIRE_DWELL_MS is declared exactly once in ${SHARED_PATH} (found ${decls.length})`)
  if (decls.length !== 1) {
    console.error('gate-retirement: the dwell could not be parsed, so every timing below would be meaningless')
    process.exit(1)
  }
  DWELL_MS = Number(decls[0][1].replace(/_/g, ''))
  assert(Number.isFinite(DWELL_MS) && DWELL_MS > 0, `AC 20: the parsed dwell is a positive number (${DWELL_MS}ms)`)
  if (!Number.isFinite(DWELL_MS) || DWELL_MS <= 0) process.exit(1)
}
// #128's pause bound, PARSED for the same reason and by the same rule as the
// dwell above: block I's whole schedule has to fit inside it, and a restated
// 10000 here would silently stop fitting the day the constant moves. A build
// where the pause expired mid-sample would red block I against correct code.
const RETIREMENT_PATH = 'src/app/_frontend/readerRetirement.ts'
let TOUCH_PAUSE_MAX_MS = 0
{
  let src = ''
  try {
    src = readFileSync(RETIREMENT_PATH, 'utf8')
  } catch (err) {
    assert(false, `#128: ${RETIREMENT_PATH} could not be read (${String(err?.message ?? err)})`)
  }
  const decls = [...src.matchAll(/^export const TOUCH_PAUSE_MAX_MS\s*=\s*([0-9_]+)\s*$/gm)]
  assert(decls.length === 1, `#128: TOUCH_PAUSE_MAX_MS is declared exactly once in ${RETIREMENT_PATH} (found ${decls.length})`)
  if (decls.length !== 1) {
    console.error('gate-retirement: the touch pause bound could not be parsed, so block I would assert nothing')
    process.exit(1)
  }
  TOUCH_PAUSE_MAX_MS = Number(decls[0][1].replace(/_/g, ''))
  assert(
    Number.isFinite(TOUCH_PAUSE_MAX_MS) && TOUCH_PAUSE_MAX_MS > 0,
    `#128: the parsed touch pause bound is a positive number (${TOUCH_PAUSE_MAX_MS}ms)`,
  )
  if (!Number.isFinite(TOUCH_PAUSE_MAX_MS) || TOUCH_PAUSE_MAX_MS <= 0) process.exit(1)
}

// Every wait below is DWELL + this, so a pass that lands on the far side of the
// reader's coarse retirement tick is still inside the window.
const MARGIN_MS = 10_000
// When the held row's response is released, measured from the end of the scroll
// that issued its mark. Deliberately inside the reader's own 30 000 ms mutation
// timeout, and deliberately less than one dwell before the sample: at sample time
// the settle is 20s old (no retirement) while the OPTIMISTIC write is 40s old (a
// build clocked from the write retires it). That gap is what makes the third
// assertion of block A discriminating.
const HOLD_RELEASE_MS = 20_000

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
  console.error('gate-retirement: cannot bootstrap admin')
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
const PREFIX = `gate-retirement-${stamp}`

const makeFeed = async (slug, title) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: { canonicalUrl: `${PREFIX}-${slug}.invalid/f`, url: `https://${PREFIX}-${slug}.invalid/f`, title },
    })
  ).json?.doc?.id
const addItems = async (feed, slug, n) => {
  for (let i = 0; i < n; i++) {
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed,
        guidHash: `${PREFIX}-${slug}-${i}`,
        title: `${slug} article ${String(i).padStart(2, '0')}`,
        url: `https://${PREFIX}-${slug}.invalid/${i}`,
        summary: `Fixture ${slug} article ${i} for the retirement gate.`,
        publishedAt: `2026-03-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
      },
    })
  }
}

// Block F's cards, and the UNEQUAL LENGTHS ARE THE POINT. A grid card sizes to
// its own content and CSS `align-items: stretch` makes every card in a visual row
// match the tallest, so a row's height is whatever its longest title and summary
// make it. Title and summary both grow with the card's ROW (`tier`, one step per
// three cards), which gives the top rows visibly different heights: the first row
// sits on `GridCard`'s `min-h-[172px]` floor while the rows under it are tens of
// pixels taller. That is what makes AC 28's compensation have to be MEASURED.
// There is no single row height to subtract, and a build that subtracted one
// would land the anchor tens of pixels off rather than inside 2.
//
// Monotonic rather than alternating, deliberately: an alternating pattern puts a
// long card in EVERY visual row, so the stretch makes every row the same height
// again and the fixture stops testing anything.
//
// ⚠ THE TIER RUNS BACKWARDS THROUGH THE CREATION LOOP, and it has to. The reader
// renders newest first, so the item created LAST is the card at index 0, and a
// tier that grew with `i` put the longest cards at the top of the grid where they
// all clamp to three lines and come out the SAME height. That is exactly what the
// first run of this block measured: rows 0 and 1 both 244px, and the unequal
// heights this fixture exists for present only far below the fold.
const FILLER =
  'Riverbed retirement fixture prose that fills a grid card summary out to an uneven and deliberately unequal height'.split(
    ' ',
  )
const words = (n) => Array.from({ length: n }, (_, k) => FILLER[k % FILLER.length]).join(' ')
const addGridItems = async (feed, slug, n) => {
  for (let i = 0; i < n; i++) {
    const tier = Math.floor((n - 1 - i) / 3)
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed,
        guidHash: `${PREFIX}-${slug}-${i}`,
        title: `${slug} article ${String(i).padStart(2, '0')} ${words(tier * 3)}`.trim(),
        url: `https://${PREFIX}-${slug}.invalid/${i}`,
        summary: words(5 + tier * 12),
        publishedAt: `2026-03-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
      },
    })
  }
}

// FIVE feeds, and every split is load-bearing rather than tidy. Block C presses
// Mark all read, which empties whatever scope is selected; run against the feed
// blocks A and B are standing on, it would delete the rows their assertions are
// written about. Block D then needs a scope NEITHER of the other two has touched:
// AC 21 is about rows that stay, so it cannot be written over a feed whose head
// rows already carry a settled stamp, a rolled-back mark, or the mark-all Undo's
// dimmed-but-unread state, and in the race feed those rows can never be auto-read
// again at all (the observer skips a row that already has `readAt`). Block E needs
// a fourth for a reason of its own: its auto row has to be a candidate whose dwell
// is barely STARTED, and every row block D scrolled past carries a dwell that
// elapsed minutes ago, so continuing down that feed would retire those rows the
// moment they cleared the top and move `scrollTop` by the compensation under the
// very sample block E takes. 30 items each: the list scrolls six rows past the top
// and still needs rows below the fold for the anchor to be measured against.
//
// The FIFTH is block F's, and it is separate for that same reason plus one of its
// own: its cards are seeded with DELIBERATELY UNEQUAL summary and title lengths,
// which the four list feeds must not have, since a list row is a fixed height and
// AC 20's compensation assertion is written against exactly that number.
//
// The SIXTH is block G's, and it needs one for a reason none of the others have:
// its row has to be auto-read TWICE, once before its un-mark and once after. Every
// feed an earlier block has scrolled fails that on one of two counts. Its head
// rows carry stamps whose dwell elapsed minutes ago, so they retire under the very
// sample block G takes; and in the race and manual feeds those rows can never be
// auto-read again at all, because the exit observer skips a row that already
// carries `readAt`. Block G also presses an in-row Undo, which exists only on a
// row THIS block's own auto mark has just badged.
//
// The SEVENTH is block H's, and it needs one for the same reason block G does plus
// one more: its row's first auto mark has to SETTLE, so that feed's head rows are
// read on the server within a second of being scrolled past, and any later block
// sharing the feed would find them missing after the next scope change.
const mainFeed = await makeFeed('main', 'Retirement Outlet')
const raceFeed = await makeFeed('race', 'Race Outlet')
const negFeed = await makeFeed('neg', 'Negative Outlet')
const manFeed = await makeFeed('man', 'Manual Outlet')
const gridFeed = await makeFeed('grid', 'Grid Outlet')
const undoFeed = await makeFeed('undo', 'Undo Outlet')
const settledFeed = await makeFeed('stl', 'Settled Outlet')
const touchFeed = await makeFeed('touch', 'Touch Outlet')
await addItems(mainFeed, 'main', 30)
await addItems(raceFeed, 'race', 30)
await addItems(negFeed, 'neg', 30)
await addItems(manFeed, 'man', 30)
await addGridItems(gridFeed, 'grid', 27)
await addItems(undoFeed, 'undo', 30)
await addItems(settledFeed, 'stl', 30)
await addItems(touchFeed, 'touch', 30)
await preconditionOrExit(
  Boolean(mainFeed) &&
    Boolean(raceFeed) &&
    Boolean(negFeed) &&
    Boolean(manFeed) &&
    Boolean(gridFeed) &&
    Boolean(undoFeed) &&
    Boolean(settledFeed) &&
    Boolean(touchFeed),
  'admin fixture feeds + their items created',
)

const OTP_POLL_TRIES = 10
const OTP_POLL_MS = 400
// The same five steps every other gate in `scripts/` uses, each one bounded and
// named. Returns whether the login landed and never throws; the caller bails
// through `endRun` so a failure still prints the summary.
const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' }).catch(() => {})
  await page.fill('input[type="email"]', email, { timeout: 8000 }).catch(() => {})
  await page.click('button:text-is("Email me a code")', { timeout: 8000 }).catch(() => {})
  const codeFormShown = await page
    .waitForSelector('input[inputmode="numeric"]', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  if (!codeFormShown) {
    assert(false, `otpLogin(${email}): the code form never appeared, so no sign-in code was ever requested`)
    return false
  }
  let otp = null
  for (let i = 0; i < OTP_POLL_TRIES && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`)
      .then((r) => r.json())
      .catch(() => null)
    otp = (j?.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(OTP_POLL_MS)
  }
  if (!otp) {
    assert(false, `otpLogin(${email}): no sign-in code arrived in Mailpit within ${OTP_POLL_TRIES * OTP_POLL_MS}ms`)
    return false
  }
  const codeEntered = await page
    .fill('input[inputmode="numeric"]', otp, { timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  if (!codeEntered) {
    assert(false, `otpLogin(${email}): the code arrived but the code form vanished before it could be entered`)
    return false
  }
  await page.click('button:text-is("Sign in")', { timeout: 8000 }).catch(() => {})
  const landed = await page
    .waitForURL(`${BASE}/reader`, { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  if (!landed) {
    assert(false, `otpLogin(${email}): the code was submitted but the reader never loaded`)
    return false
  }
  return true
}

browser = await chromium.launch({ headless: true })
// See the header: without the block the service worker re-issues the POST and
// `page.route` never sees it, so every hold below is a no-op.
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()

// THE ONE EXIT PATH, so a failure mid-run still prints what the run found.
const endRun = async () => {
  await teardown()
  if (failures > 0) {
    console.error(`gate-retirement: ${failures} failure(s)`)
    process.exit(1)
  }
  console.log('gate-retirement: all assertions passed')
  process.exit(0)
}

if (!(await otpLogin(page, `${PREFIX}@riverbed.test`))) await endRun()
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: mainFeed } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: raceFeed } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: negFeed } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: manFeed } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: gridFeed } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: undoFeed } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: settledFeed } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: touchFeed } })

// The mark interception, per item. `gate-optimistic-mark.mjs` intercepts the same
// route with one global policy; this gate needs FOUR outcomes on the same list at
// the same time (pass, fail, hold, hold-then-release), so the policy is keyed on
// the item id carried in the request body and everything unlisted continues.
const markPolicy = new Map() // itemId -> 'hold' | 'fail'
const heldFor = new Map() // itemId -> resolver[]
// Which item ids the interception actually SAW. Counting requests is not the same
// question: a block that needs one particular row's mark held has to know that
// row's request arrived, and a count is satisfied by its neighbours' marks while
// the row it cares about was never auto-read at all.
const markedIdsSeen = new Set()
// Which item ids actually ENTERED the hold branch, which is a different question
// again. "Its request arrived" and "its response is being held open" come apart
// exactly when a policy entry was cleared, or set after the request went out, and
// a block whose whole setup is a mark suspended in flight has to prove the second
// one rather than infer it from the first.
const heldIdsSeen = new Set()
// Requests PER ITEM. Block G reads the mutator's serialization off this: a queued
// call's request is not issued until the in-flight one settles, so a second
// request for one id is direct evidence on the network axis that the first one's
// held response was released and taken.
const markRequestsById = new Map()
const markRequestsFor = (itemId) => markRequestsById.get(itemId) ?? 0
// Requests that COMPLETED, per item. A request going out and a request coming back
// are different facts, and block H turns on the difference: its whole shape is an
// auto mark that genuinely SETTLED before the un-mark, as against block G's, which
// is one still on the wire. Nothing in the route handler can answer it, since
// `route.continue()` does not wait for the response, so it is read off the page's
// own network events.
const markResponsesById = new Map()
const markResponsesFor = (itemId) => markResponsesById.get(itemId) ?? 0
page.on('requestfinished', (request) => {
  if (!request.url().includes('/app-items/mark')) return
  let itemId = null
  try {
    itemId = request.postDataJSON()?.itemId ?? null
  } catch {
    /* not JSON; nothing to attribute */
  }
  if (itemId) markResponsesById.set(itemId, markResponsesFor(itemId) + 1)
})
let markRequests = 0
const releaseHeld = (itemId) => {
  const waiting = heldFor.get(itemId) ?? []
  heldFor.set(itemId, [])
  for (const resolve of waiting) resolve()
}
await page.route('**/app-items/mark', async (route) => {
  markRequests += 1
  let itemId = null
  try {
    itemId = route.request().postDataJSON()?.itemId ?? null
  } catch {
    /* not JSON; treat as unlisted */
  }
  if (itemId) {
    markedIdsSeen.add(itemId)
    markRequestsById.set(itemId, markRequestsFor(itemId) + 1)
  }
  const mode = markPolicy.get(itemId)
  if (mode === 'fail') {
    // The reader's own routes answer 200 with `ok: false` for a rejected write,
    // and `isOk` in `optimisticMutation.ts` reads the BODY, not the status. A 500
    // would exercise a different branch than the one AC 20 cares about.
    return route
      .fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'gate-retirement' }) })
      .catch(() => {})
  }
  if (mode === 'hold') {
    heldIdsSeen.add(itemId)
    await new Promise((resolve) => {
      const waiting = heldFor.get(itemId) ?? []
      waiting.push(resolve)
      heldFor.set(itemId, waiting)
    })
  }
  return route.continue().catch(() => {})
})

// Page helpers. Every one of them is bounded and reports by name.
// ONE evaluate per sample, returning everything a block needs: the scroll offset,
// and each rendered row's id and its geometry RELATIVE TO THE LIST's own top
// edge, which is the frame the anchor is measured in. Sampling geometry this way
// also works while the sheet is open, where `elementFromPoint` would only ever
// find the modal overlay.
const sample = async (label) => {
  const snap = await bounded(
    label,
    page.evaluate(() => {
      const list = document.querySelector('[data-testid="unread-list"]')
      if (!list) return null
      const box = list.getBoundingClientRect()
      const rows = [...document.querySelectorAll('[data-testid="unread-item"]')].map((el) => {
        const r = el.getBoundingClientRect()
        return { id: el.getAttribute('data-item-id'), top: r.top - box.top, bottom: r.bottom - box.top, height: r.height }
      })
      return { scrollTop: list.scrollTop, listHeight: box.height, rows }
    }),
    null,
  )
  if (!snap) assert(false, `${label}: the reading list was not on the page, so nothing could be sampled`)
  return snap
}
// The item occupying a fixed point in the LIST's viewport. Null when nothing is
// there, and every consumer rejects null explicitly: two nulls compare equal, so
// "the anchor did not change" is satisfied by a build where the list never
// rendered at all.
const anchorAt = (snap, y) => {
  if (!snap) return null
  const hit = snap.rows.find((r) => r.top <= y && r.bottom > y)
  return hit ? hit.id : null
}
const idsIn = (snap) => (snap ? snap.rows.map((r) => r.id) : [])
const rowIn = (snap, id) => (snap ? (snap.rows.find((r) => r.id === id) ?? null) : null)
// Fully above the visible top, in the same frame `sample` measures in: the list's
// own top edge is 0, so a row whose bottom is at or above it occupies no visible
// pixel. This is the POSITION half of the predicate, and a block that asserts a
// row did not retire has to prove the position half held, or the row was never a
// candidate and the assertion proved nothing.
const isAbove = (snap, id) => {
  const row = rowIn(snap, id)
  return Boolean(row) && row.bottom <= 0
}
const ANCHOR_Y = 200
// COMPUTED opacity, not the class string: the read-row dim moved off
// `[data-swipe-surface]` onto its content once already, and a class check would
// have gone quietly green-then-wrong. `0.6` is the read dim, `1` is unread. This
// is the CANDIDACY half of the predicate: a row with no `readAt` has no read to
// retire, so a block asserting a row did not retire has to prove it was read.
const dimOf = async (label, id) =>
  bounded(
    label,
    page.evaluate((itemId) => {
      const el = document.querySelector(`[data-testid="unread-item"][data-item-id="${itemId}"] [data-swipe-surface] [role="gridcell"]`)
      return el ? Number(getComputedStyle(el).opacity) : null
    }, id),
    null,
  )

// The GRID's own sample, and it is a separate helper rather than an option on
// `sample` for three reasons the list has no equivalent of: the rendered COLUMN
// COUNT is the quantity AC 28's truncation is stated in, a card's horizontal
// position is what "no survivor changes column" is measured from, and the read
// dim lives on the CARD ROOT in the grid (`opacity-60` on the `article`) rather
// than on the swipe surface `dimOf` reads, so `dimOf` returns null for a card.
// Geometry is relative to the LIST's own top edge, the same frame `sample` uses.
const gridSample = async (label) => {
  const snap = await bounded(
    label,
    page.evaluate(() => {
      const list = document.querySelector('[data-testid="unread-list"]')
      const grid = list ? list.querySelector('[data-testid="grid"]') : null
      if (!list || !grid) return null
      const box = list.getBoundingClientRect()
      const template = getComputedStyle(grid).gridTemplateColumns
      const cards = [...grid.querySelectorAll('[data-testid="unread-item"]')].map((el) => {
        const r = el.getBoundingClientRect()
        return {
          id: el.getAttribute('data-item-id'),
          top: r.top - box.top,
          bottom: r.bottom - box.top,
          left: Math.round(r.left - box.left),
          height: r.height,
          opacity: Number(getComputedStyle(el).opacity),
        }
      })
      return {
        scrollTop: list.scrollTop,
        listHeight: box.height,
        columns: template && template !== 'none' ? template.trim().split(/\s+/).length : 0,
        overflowAnchor: getComputedStyle(grid).overflowAnchor,
        cards,
      }
    }),
    null,
  )
  if (!snap) assert(false, `${label}: the grid was not on the page, so nothing could be sampled`)
  return snap
}
const gridIdsIn = (snap) => (snap ? snap.cards.map((c) => c.id) : [])
const gridCardIn = (snap, id) => (snap ? (snap.cards.find((c) => c.id === id) ?? null) : null)
// A card's COLUMN, derived from the distinct horizontal track positions in the
// snapshot rather than from its index. Index-derived columns would be circular
// here: they answer "did the array change", which is the removal itself, not the
// reflow the prefix rule exists to control.
const columnMap = (snap) => {
  const tracks = [...new Set((snap?.cards ?? []).map((c) => c.left))].sort((a, b) => a - b)
  const byId = new Map()
  for (const card of snap?.cards ?? []) byId.set(card.id, tracks.indexOf(card.left))
  return byId
}

const setScroll = async (label, top) =>
  bounded(
    label,
    page.evaluate((t) => {
      const el = document.querySelector('[data-testid="unread-list"]')
      if (!el) return null
      el.scrollTop = t
      return el.scrollTop
    }, top),
    null,
  )
const currentScroll = async (label) =>
  bounded(
    label,
    page.evaluate(() => {
      const el = document.querySelector('[data-testid="unread-list"]')
      return el ? el.scrollTop : null
    }),
    null,
  )

// #128's touch pause, block I's one instrument. A REAL `TouchEvent` constructed
// and dispatched at the scroll container, because the reader's pause reads
// `event.touches.length` off the event rather than keeping a start/end tally, so
// nothing short of an event carrying the right `touches` list exercises the rule.
//
// ⚠ IT IS NOT `page.touchscreen`, AND IT CANNOT BE. That API requires a context
// created with `hasTouch: true`; this file's context is created once and shared
// by every block, and a second context would need its own OTP login. The `Touch`
// and `TouchEvent` constructors are available in Chromium whether or not the
// context claims touch support, which is what makes this reachable at all.
//
// `remaining` is what `touches.length` reads as AFTER the event, which is the
// number the rule takes: 1 for a finger landing, 0 for the last one leaving. The
// return value is checked by the caller rather than discarded, because a browser
// without the constructors would dispatch nothing and every assertion below would
// then pass by never having been tested.
const dispatchTouch = async (label, type, remaining) =>
  bounded(
    label,
    page.evaluate(
      ({ type, remaining }) => {
        const el = document.querySelector('[data-testid="unread-list"]')
        if (!el) return { ok: false, why: 'no scroll container' }
        if (typeof Touch !== 'function' || typeof TouchEvent !== 'function') {
          return { ok: false, why: 'this browser has no Touch/TouchEvent constructor' }
        }
        const box = el.getBoundingClientRect()
        const point = (identifier) =>
          new Touch({
            identifier,
            target: el,
            clientX: Math.round(box.left + box.width / 2),
            clientY: Math.round(box.top + box.height / 2),
          })
        const touches = Array.from({ length: remaining }, (_, i) => point(i + 1))
        el.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            cancelable: false,
            touches,
            targetTouches: touches,
            // The point the event is ABOUT: a finger arriving on a start, and one
            // that has just left on an end or a cancel.
            changedTouches: [point(1)],
          }),
        )
        return { ok: true, why: null, touches: touches.length }
      },
      { type, remaining },
    ),
    { ok: false, why: 'the dispatch timed out' },
  )

// STEPPED, never a jump. River's auto-mark fires only for a row that WAS
// intersecting and then exits upward, so a single jump to the target can skip
// that transition for every row in between and mark nothing at all, which is a
// case that asserts nothing rather than a case that fails.
//
// ⚠ `resetFirst` IS NOT COSMETIC, and it cost this gate a false pass to learn.
// Switching feeds does NOT remount the scroll container, so the new scope
// inherits the OLD scope's offset: the rows at the head of the new feed render
// already above the visible top, are never intersecting, and can therefore never
// satisfy "was visible, then exited". Their marks simply never fire, and every
// block downstream then asserts against a plain unread row. Pass it after any
// scope change; leave it off where a block deliberately continues down the list
// it is already standing on.
const scrollPastTo = async (label, target, { resetFirst = false } = {}) => {
  if (resetFirst) {
    await setScroll(`${label}: return to the head of the list`, 0)
    // The observer has to SEE those rows intersecting before they can exit, and
    // its first callback is a frame away.
    await sleep(700)
  }
  await sleep(600)
  const from = await currentScroll(`${label}: read the starting offset`)
  const start = typeof from === 'number' ? from : 0
  for (let at = start + 110; at < target; at += 110) {
    await setScroll(`${label}: step to ${at}`, at)
    await sleep(260)
  }
  await setScroll(`${label}: settle at ${target}`, target)
  await sleep(1100)
}

const selection = async (label) =>
  bounded(
    label,
    page.evaluate(() => document.querySelector('[data-testid="unread-list"]')?.getAttribute('aria-activedescendant') ?? null),
    null,
  )
const openSheetItem = async (label) =>
  bounded(
    label,
    page.evaluate(() => document.querySelector('[data-testid="article-sheet"]')?.getAttribute('data-item-id') ?? null),
    null,
  )
const press = async (key, times = 1) => {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key).catch(() => {})
    await sleep(120)
  }
}
// The unread list in the SERVER's order, which is the order the reader renders.
const feedOrder = async (label, feedId) => {
  const body = await bounded(label, ctx.request.get(`${BASE}/app-reader/unread`).then((r) => r.json()), null)
  return (body?.items ?? []).filter((i) => i.feedId === String(feedId)).map((i) => i.id)
}
const selectFeed = async (label, feedId) => {
  await bounded(label, page.click(`[data-testid="feed-row"][data-feed-id="${feedId}"]`, { position: { x: 8, y: 8 }, timeout: 8000 }))
  await sleep(700)
}

await bounded('open the reader', page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' }), null, 20000)
// River, list, comfortable, pinned rather than assumed, because the retirement
// rule is River-only and the list's exact row height is what the compensation
// assertion is written against.
await bounded('select River mode', page.click('[data-testid="mode-river"]', { timeout: 8000 }))
await sleep(400)
await bounded('select the list layout', page.click('[data-testid="layout-list"]', { timeout: 8000 }))
await sleep(400)
await bounded('select comfortable density', page.click('[data-testid="density-comfortable"]', { timeout: 8000 }))
await sleep(600)

const mainIds = await feedOrder('read the main feed order', mainFeed)
await preconditionOrExit(mainIds.length >= 20, `the main feed has enough rows to scroll six past the top and still anchor below the fold (${mainIds.length})`)

await selectFeed('scope to the main feed', mainFeed)

// BLOCK A. AC 20's fixed point and scroll compensation, carrying step 3(a)'s
// three settle-rule assertions on the SAME dwell.
//
// Six rows are scrolled fully past the top. Three of them (m0, m4, m5) mark
// normally and are the ones that must retire; the other three carry (a)'s cases:
//   m1: its mark is answered `{ ok: false }`, so it never settles ok;
//   m2: its mark is HELD for the whole window and never settles;
//   m3: its mark is HELD and released 20s in, so its dwell restarts there.
// The three that retire are also the PIN for the three that must not: without
// them "the row is still listed" would pass on a build where nothing ever
// retires.
const [mA0, mA1, mA2, mA3, mA4, mA5] = mainIds
markPolicy.set(mA1, 'fail')
markPolicy.set(mA2, 'hold')
markPolicy.set(mA3, 'hold')

// The selection is planted BEFORE the scroll, on the first row, which is one of
// the rows that will retire. `j` from an empty selection lands on visible index 0
// and its `scrollToIndex` is a no-op at the top of the list.
await bounded('focus the reading list', page.locator('[data-testid="unread-list"]').focus({ timeout: 8000 }))
await press('j')
const selBeforeRetire = await selection('read the selection before the scroll')
assert(
  selBeforeRetire === `reader-opt-${mA0}`,
  `AC 13 precondition: the selection sits on the first row, which is one of the rows about to retire (${selBeforeRetire})`,
)

markRequests = 0
// 660px: rows 0..5 end at 104..624, all fully above the visible top, while row 6
// (624..728) straddles it. It is also inside the virtualizer's overscan of 6, so
// every one of those rows is still MOUNTED and a disappearance below is a real
// removal rather than a recycled node.
const SCROLL_TARGET = 660
await scrollPastTo('scroll six rows past the top', SCROLL_TARGET, { resetFirst: true })
const scrollStartedAt = Date.now()

// #125's observable, installed here and removed before block B. The list
// container's `scrollTop` is wrapped ON THE INSTANCE through `Element.prototype`'s
// own descriptor, so a write is attributable by its STACK and no other scroller in
// the page is touched. Two properties make the count honest: a browser-driven
// scroll never enters a JS setter at all, so ordinary scrolling cannot inflate it,
// and the gate's own `setScroll` writes land in `total` but not in `compensations`.
// The technique is the #90 probe's, described in
// `docs/diagnoses/riverbed-90-jitter.md`. It must be installed AFTER the scroll and
// BEFORE the dwell expires, which is the one window where nothing else writes.
await page.evaluate(() => {
  const el = document.querySelector('[data-testid="unread-list"]')
  if (!el || el.__rvbd125) return
  const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
  window.__rvbd125 = { compensations: 0, total: 0 }
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get() {
      return desc.get.call(this)
    },
    set(v) {
      const stack = String(new Error().stack || '')
      window.__rvbd125.total += 1
      if (stack.includes('removeWithCompensation')) window.__rvbd125.compensations += 1
      desc.set.call(this, v)
    },
  })
  el.__rvbd125 = true
})

const beforeSnap = await sample('sample the list before the dwell elapses')
const idsBefore = idsIn(beforeSnap)
const anchorBefore = anchorAt(beforeSnap, ANCHOR_Y)
const rowHeight = beforeSnap?.rows[0]?.height ?? 0
assert(
  markRequests >= 6,
  `AC 20 precondition: scrolling past six rows issued their auto marks (${markRequests} mark request(s))`,
)
assert(
  anchorBefore !== null && rowHeight > 0 && beforeSnap?.scrollTop === SCROLL_TARGET,
  `AC 20 precondition: the list is scrolled to ${SCROLL_TARGET} with a measurable anchor (offset ${beforeSnap?.scrollTop}, row height ${rowHeight}, anchor ${anchorBefore})`,
)
assert(
  [mA0, mA1, mA2, mA3, mA4, mA5].every((id) => idsBefore.includes(id)),
  'AC 20 precondition: all six scrolled-past rows are still mounted before the dwell elapses',
)

// Released well inside the reader's own 30 000 ms mutation timeout, so this mark
// genuinely SETTLES rather than being abandoned.
await sleep(Math.max(0, HOLD_RELEASE_MS - (Date.now() - scrollStartedAt)))
releaseHeld(mA3)
await sleep(1200)

// One dwell plus a margin, measured from the scroll that issued the marks.
await sleep(Math.max(0, DWELL_MS + MARGIN_MS - (Date.now() - scrollStartedAt)))

const afterSnap = await sample('sample the list after the dwell elapsed')
const idsAfter = idsIn(afterSnap)
const anchorAfter = anchorAt(afterSnap, ANCHOR_Y)
const retired = idsBefore.filter((id) => !idsAfter.includes(id))

// THE PIN, and it is orthogonal to everything it pins: it fails when the pass
// never ran, when the dwell never elapsed, or when the predicate never fires,
// none of which the preservation assertions below can tell you.
assert(
  retired.length === 3 && [mA0, mA4, mA5].every((id) => retired.includes(id)),
  `AC 20: exactly the three rows whose auto marks settled retired (${retired.length} retired: ${retired.join(', ')})`,
)

// AC 20's fixed point. `!== null` on both ends, because two nulls compare equal
// and would certify a build whose list never rendered.
assert(
  anchorBefore !== null && anchorAfter !== null && anchorAfter === anchorBefore,
  `AC 20: the item at a fixed viewport point is the SAME one before and after retirement (${anchorBefore} -> ${anchorAfter})`,
)
const scrollDelta = (beforeSnap?.scrollTop ?? 0) - (afterSnap?.scrollTop ?? 0)
assert(
  scrollDelta === retired.length * rowHeight,
  `AC 20: the list scroll offset moved by exactly the retired rows' height (${scrollDelta}px moved, ${retired.length} x ${rowHeight}px expected)`,
)

// #125. Read the count and UNINSTALL in the same evaluate, because the wrapped
// element survives every scope change for the rest of this file: switching feeds
// does not remount the scroll container, so a wrapper left in place would keep
// counting through blocks B to H and would put a `new Error().stack` on every
// scroll write in a gate whose grid assertions hold a 2px tolerance.
const compensationWrites = await page.evaluate(() => {
  const el = document.querySelector('[data-testid="unread-list"]')
  const n = window.__rvbd125?.compensations ?? -1
  if (el) {
    delete el.scrollTop
    delete el.__rvbd125
  }
  delete window.__rvbd125
  return n
})
assert(
  compensationWrites === 1,
  `#125: the rows whose dwells expire inside one window are answered by ONE compensated removal (${compensationWrites} removeWithCompensation scroll write(s), ${retired.length} row(s) retired)`,
)

// AC 13's rule, reached from retirement rather than from a mark. The selected row
// retired, so the selection lands on the next row that is actually staying. That
// is m1, which the failed mark keeps in the list.
const selAfterRetire = await selection('read the selection after retirement')
assert(
  selAfterRetire !== null && selAfterRetire !== selBeforeRetire && selAfterRetire === `reader-opt-${mA1}`,
  `AC 13: a retired selected row hands the selection to the next remaining item (${selBeforeRetire} -> ${selAfterRetire})`,
)

// ---- step 3(a), the settle rule ----
//
// ⚠ WHAT m2 LOOKS LIKE AT THIS INSTANT, stated because the obvious reading is
// wrong. `MUTATION_TIMEOUT_MS` in `reader/optimisticMutation.ts` is the SAME
// 30 000 ms as the dwell, so by the time one dwell has passed the reader has
// given m2's mark up and rolled its row back to unread. The REQUEST is still open
// (this gate is still holding it), and the claim the assertion makes is exactly
// the one that matters either way: thirty seconds after an auto mark that never
// settled, the row has not retired.
assert(
  idsAfter.includes(mA2),
  'an auto mark still in flight does not retire its row when the dwell elapses',
)
assert(
  idsAfter.includes(mA1),
  'an auto mark that failed never retires its row',
)
// THE DISCRIMINATING ONE. m3's mark settled 20s ago and its optimistic write
// landed 40s ago, so a build clocked from the settle keeps the row and a build
// clocked from the optimistic write has already retired it.
assert(
  idsAfter.includes(mA3),
  'the dwell restarts when the mark settles, so the row does not retire on release',
)

// BLOCK B. Step 3(b), the sheet pause.
//
// A fresh batch of rows is scrolled past, and the LAST of them is opened in the
// sheet through `dispatchEvent`, which fires the row's own click handler WITHOUT
// scrolling it into view. That is the whole setup: a normal Playwright click
// scrolls first, so the article would open with its row visible, its row would
// never be retirable, and a pass running while the sheet was open could not kill
// the pager the third assertion tests.
//
// The dwell then elapses with the sheet open, which is the only thing that
// changes during that window: the list is scroll locked behind the modal.
markPolicy.clear()
const bStart = Date.now()
// 750px in the post-retirement list: rows up to and including m9 are fully above
// the visible top, m10 straddles it. m9 is the row that gets opened, so the rows
// ABOVE it (m3 from block A, plus m6, m7 and m8 from this scroll) are the ones
// waiting on the post-close pass.
const B_SCROLL_TARGET = 750
await scrollPastTo('scroll a fresh batch past the top', B_SCROLL_TARGET)
const [, , , , , , mB6, mB7, mB8, mB9] = mainIds

const bBeforeOpen = await sample('sample the list before the sheet opens')
assert(
  [mA3, mB6, mB7, mB8, mB9].every((id) => idsIn(bBeforeOpen).includes(id)),
  'AC 20 precondition: the rows the sheet pause is about to protect are all mounted',
)

await bounded(
  'open an above-the-fold row in the sheet without scrolling to it',
  page.locator(`[data-testid="unread-item"][data-item-id="${mB9}"]`).dispatchEvent('click', {}, { timeout: 8000 }),
)
const sheetShown = await bounded(
  'wait for the article sheet',
  page
    .waitForSelector('[data-testid="article-sheet"]', { state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false),
  false,
)
assert(sheetShown, 'AC 20 precondition: the article sheet opened on a row that is above the visible top')

// One dwell plus a margin, spent entirely with the sheet open.
await sleep(Math.max(0, DWELL_MS + MARGIN_MS - (Date.now() - bStart)))

const bDuring = await sample('sample the list while the sheet is open')
const idsDuring = idsIn(bDuring)
assert(
  [mA3, mB6, mB7, mB8, mB9].every((id) => idsDuring.includes(id)),
  'no row retires while the article sheet is open',
)

// The pager, which is what dies when the open article's own row is retired out
// from under `navigateSheet`: it finds the article by id in `visibleItems` and
// returns when that lookup fails, so prev and next both become silent no-ops.
const sheetAtStart = await openSheetItem('read the open article before paging')
await press('ArrowRight')
await sleep(500)
const sheetAfterNext = await openSheetItem('read the open article after next')
await press('ArrowLeft')
await sleep(500)
const sheetAfterPrev = await openSheetItem('read the open article after prev')
assert(
  sheetAtStart !== null &&
    sheetAfterNext !== null &&
    sheetAfterPrev !== null &&
    sheetAfterNext !== sheetAtStart &&
    sheetAfterPrev !== sheetAfterNext,
  `the sheet pager still pages after the dwell elapses with the sheet open (${sheetAtStart} -> ${sheetAfterNext} -> ${sheetAfterPrev})`,
)

// ⚠ THE ANCHOR IS RE-SAMPLED HERE, AFTER THE PAGER, and the reason is in the
// product rather than in the gate. `navigateSheet` calls
// `virtualizer.scrollToIndex(target, { align: 'auto' })`, so paging deliberately
// moves the list behind the sheet and re-captures the offset the close will
// restore. The claim this assertion makes is about the CLOSE, that the restored
// offset and the post-close pass agree, so the baseline it needs is the offset
// the close will actually restore, not one taken three interactions earlier.
const bBeforeClose = await sample('sample the list before the sheet closes')
const anchorBeforeClose = anchorAt(bBeforeClose, ANCHOR_Y)
const idsBeforeClose = idsIn(bBeforeClose)
const waitingRows = [mA3, mB6, mB7, mB8].filter((id) => idsBeforeClose.includes(id))
assert(
  anchorBeforeClose !== null && waitingRows.length >= 3,
  `AC 20 precondition: rows are still waiting on a pass at close time, with a measurable anchor (${waitingRows.length} waiting, anchor ${anchorBeforeClose})`,
)

await page.keyboard.press('Escape').catch(() => {})
await bounded(
  'wait for the article sheet to close',
  page
    .waitForSelector('[data-testid="article-sheet"]', { state: 'detached', timeout: 10000 })
    .then(() => true)
    .catch(() => false),
  false,
)
// 700ms, deliberately shorter than the reader's coarse retirement tick: rows that
// only go over two ticks did not go in ONE pass.
await sleep(700)

const bAfterClose = await sample('sample the list after the sheet closes')
const idsAfterClose = idsIn(bAfterClose)
const anchorAfterClose = anchorAt(bAfterClose, ANCHOR_Y)
assert(
  waitingRows.every((id) => !idsAfterClose.includes(id)) &&
    anchorBeforeClose !== null &&
    anchorAfterClose !== null &&
    anchorAfterClose === anchorBeforeClose,
  `the post-close pass retires the waiting rows and the restored offset holds the anchor (${waitingRows.length} waiting rows, anchor ${anchorBeforeClose} -> ${anchorAfterClose})`,
)

// BLOCK C. Step 3(c), the mark-all Undo race that the stamp's generation guard
// closes.
//
// A row's auto mark is held in flight while Mark all read sweeps the scope. The
// server DOES mark that row, so its id is in `markedIds`, Undo restores it as
// unread and `loadUnread` brings it back still carrying the optimistic `readAt`
// nothing rolled back. The held mark is then released and settles ok against a
// list two generations on. Without the guard that settle stamps a genuinely
// unread row whose clock is already running, and the next pass retires it.
//
// The wait has to be a FULL dwell measured from the release: a wrongly written
// stamp starts its clock there, so a short margin could not tell a refused stamp
// from a young one.
await selectFeed('scope to the race feed', raceFeed)
const raceIds = await feedOrder('read the race feed order', raceFeed)
await preconditionOrExit(raceIds.length >= 10, `the race feed has enough rows for the mark-all round trip (${raceIds.length})`)

const raceRow = raceIds[0]
markPolicy.set(raceRow, 'hold')
markRequests = 0
markedIdsSeen.clear()
// Two rows past the top is enough to put the race row above the visible top and
// issue its mark; the rest of the scope is swept by Mark all read a moment later.
await scrollPastTo('scroll the race row past the top', 330, { resetFirst: true })
// THE RACE ROW'S OWN mark, not merely some mark. A count here is satisfied by its
// neighbours while the row this whole block is about was never auto-read, and
// everything after it then asserts against a plain unread row.
assert(
  markedIdsSeen.has(raceRow),
  `AC 20 precondition: the race row's own auto mark was issued and is being held (${markRequests} mark request(s), race row seen: ${markedIdsSeen.has(raceRow)})`,
)

await bounded('press Mark all read', page.click('[data-testid="mark-all-read"]', { timeout: 8000 }))
await sleep(800)
const undoShown = await bounded(
  'wait for the mark-all Undo affordance',
  page
    .waitForSelector('[data-sonner-toast] button:has-text("Undo")', { state: 'visible', timeout: 8000 })
    .then(() => true)
    .catch(() => false),
  false,
)
assert(undoShown, 'AC 20 precondition: Mark all read offered its Undo')
await bounded('press the mark-all Undo', page.click('[data-sonner-toast] button:has-text("Undo")', { timeout: 8000 }))
// The reload has to have LANDED before the release, so the settle arrives against
// a list two generations on rather than racing the refetch.
const restored = await bounded(
  'wait for the mark-all Undo reload',
  page
    .waitForSelector(`[data-testid="unread-item"][data-item-id="${raceRow}"]`, { state: 'attached', timeout: 15000 })
    .then(() => true)
    .catch(() => false),
  false,
)
assert(restored, 'AC 20 precondition: mark-all Undo restored the race row to the list')
await sleep(1200)

// The reload remounts the list at the top, so the race row is scrolled back above
// the visible top. The rows scrolled past WITH it mark normally and become this
// block's pin: they are what proves a pass ran at all.
await scrollPastTo('scroll the restored race row past the top again', 450, { resetFirst: true })
releaseHeld(raceRow)
const releasedAt = Date.now()
await sleep(1200)

const cBefore = await sample('sample the race feed before its dwell elapses')
const idsCBefore = idsIn(cBefore)
// BOTH halves of the predicate, pinned separately, because a race row that is
// merely listed proves nothing: an unread row, or one still in the viewport, is
// not a candidate on ANY build, so "it did not retire" would be free.
const raceRowBox = rowIn(cBefore, raceRow)
assert(
  isAbove(cBefore, raceRow),
  `AC 20 precondition: the restored race row is mounted and fully above the visible top (offset ${cBefore?.scrollTop}, row bottom ${raceRowBox ? Math.round(raceRowBox.bottom) : 'absent'})`,
)
const raceDim = await dimOf('read the restored race row dim', raceRow)
assert(
  raceDim === 0.6,
  `AC 20 precondition: the restored race row still carries the optimistic readAt nothing rolled back, so it IS a retirement candidate (content opacity ${raceDim}, expected 0.6)`,
)
const cNeighbours = idsCBefore.filter((id) => id !== raceRow && isAbove(cBefore, id))
assert(
  cNeighbours.length >= 1,
  `AC 20 precondition: rows whose marks settled normally sit above the visible top beside the race row (${cNeighbours.length}: ${cNeighbours.join(', ')})`,
)

await sleep(Math.max(0, DWELL_MS + MARGIN_MS - (Date.now() - releasedAt)))

const cAfter = await sample('sample the race feed after its dwell elapsed')
const idsCAfter = idsIn(cAfter)
const cRetired = idsCBefore.filter((id) => !idsCAfter.includes(id))
// The pin again, and orthogonal again: rows whose marks settled normally, scrolled
// past at the same moment, DID retire. Without it "the race row is still listed"
// passes on a build where retirement never fires.
assert(
  cRetired.length >= 1 && cNeighbours.some((id) => cRetired.includes(id)),
  `AC 20 precondition: rows whose marks settled normally retired in the same pass (${cRetired.length} retired: ${cRetired.join(', ')})`,
)
assert(idsCAfter.includes(raceRow), 'a row restored by mark-all Undo does not retire')

// BLOCK D. Step 4, AC 21: neither half of the predicate retires anything on its
// own, in the LIST layout. The grid twins belong to AC 28's section.
//
// ⚠ THE SAMPLING DISCIPLINE IS THE WHOLE CASE. Both halves are PRESERVATION
// assertions, which is the shape that passes on a build where nothing ever
// happened, so each one carries an ORTHOGONAL pin: something that reds for a
// reason the assertion cannot, and stays green under the mutation the assertion
// is written to catch.
//
// The dwell CANNOT be seeded through data. `stateById` initialises to `{}` and
// holds `readAt` only for this session's marks, so the only way to a read row
// with an elapsed dwell is to scroll past it in River, let its own auto mark
// settle, and then spend the wall clock. Clarification 1 moved the clock's
// origin to that SETTLE, one round trip after the gesture, which is what
// `MARGIN_MS` on top of the dwell absorbs.
//
// ONE dwell carries both halves, which step 4 permits on one condition: the rows
// the two halves sample are DISJOINT. Half (a) samples `nD4`, which stays on
// screen and must never retire; half (b) samples `nD0`, which is above the
// visible top and must retire only once the dwell elapses. Neither half retires,
// sweeps or restores the other's row.
//
// A THIRD feed, for the reason stated at the fixtures: AC 21 is about rows that
// stay, and the two feeds above are full of rows whose read state the earlier
// blocks deliberately damaged.
markPolicy.clear()
await selectFeed('scope to the negative feed', negFeed)
const negIds = await feedOrder('read the negative feed order', negFeed)
await preconditionOrExit(negIds.length >= 12, `the negative feed has enough rows to scroll six past the top and keep rows on screen (${negIds.length})`)
const [nD0, nD1, nD2, , nD4] = negIds

markRequests = 0
markedIdsSeen.clear()
// Same 660px as block A: rows 0..5 end at 104..624 and are all fully above the
// visible top, row 6 straddles it, and the whole batch is inside the
// virtualizer's overscan of 6 so nothing below is a recycled node.
await scrollPastTo('scroll six rows past the top of the negative feed', 660, { resetFirst: true })
// The clock for BOTH halves starts here, at the end of the scroll that issued
// the marks. Every settle lands within a round trip of it.
const dStart = Date.now()

// ⚠ SCROLL BACK, which is what half (a) is about: the rows are read, and three
// of them are on screen again. 350px is deliberately NOT a multiple of the row
// height. Rows 0..2 (bottoms 104, 208, 312) stay fully above the visible top and
// retire when the dwell elapses, which leaves `scrollTop` at 350 - 312 = 38
// afterwards rather than at 0. That matters: the pass returns immediately when
// `scrollTop <= 0`, so a steady state at 0 would let a row survive because
// nothing evaluated it rather than because the rule kept it.
const D_SAMPLE_TOP = 350
await setScroll('scroll back so the read rows are on screen again', D_SAMPLE_TOP)
await sleep(1200)

// The rows' OWN marks, not a request count: a count is satisfied by their
// neighbours while the two rows this block is written about were never auto-read
// at all, and everything below would then assert against plain unread rows.
assert(
  markedIdsSeen.has(nD0) && markedIdsSeen.has(nD4),
  `AC 21 precondition: both halves' own rows issued their auto marks (${markRequests} mark request(s), above-viewport row seen: ${markedIdsSeen.has(nD0)}, on-screen row seen: ${markedIdsSeen.has(nD4)})`,
)

// ---- half (b): above the viewport, sampled INSIDE the dwell ----
//
// Sampled one retirement tick and change after the scroll, so a build that
// retires on scroll-out alone has had a pass to do it in, and still barely a
// quarter of the way into the dwell.
const D_EARLY_MS = 8_000
await sleep(Math.max(0, D_EARLY_MS - (Date.now() - dStart)))
const dEarly = await sample('sample the negative feed inside the dwell')
const nD0Box = rowIn(dEarly, nD0)
// The POSITION half of the predicate, pinned: a row still in the viewport is not
// a candidate on any build, so "it did not retire" would be free. This pin and
// the dim below share a failure mode with the assertion they guard, since a
// retired row is in no snapshot to be measured; the ORTHOGONAL pin for this half
// is the one after the dwell, which requires this same row to be GONE.
assert(
  isAbove(dEarly, nD0),
  `AC 21 precondition: the row half (b) is about is mounted and fully above the visible top (offset ${dEarly?.scrollTop}, row bottom ${nD0Box ? Math.round(nD0Box.bottom) : 'absent'})`,
)
const nD0Dim = await dimOf('read the above-viewport row dim inside the dwell', nD0)
assert(
  nD0Dim === 0.6,
  `AC 21 precondition: the row half (b) is about is READ, so it is a candidate the dwell alone is holding back (content opacity ${nD0Dim}, expected 0.6)`,
)
assert(
  idsIn(dEarly).includes(nD0),
  'a read row above the viewport does not retire before the dwell elapses',
)

// ---- the dwell, spent once for both halves ----
await sleep(Math.max(0, DWELL_MS + MARGIN_MS - (Date.now() - dStart)))

const dLate = await sample('sample the negative feed after the dwell elapsed')
const idsDLate = idsIn(dLate)

// HALF (b)'S ORTHOGONAL PIN. The same row, one dwell later, is gone. It fails on
// a build where no pass ever runs, where the dwell never elapses, or where the
// row was never a candidate, none of which the assertion above can tell you, and
// it stays GREEN under the mutation that assertion exists to catch (dropping the
// dwell condition retires this row sooner, not later).
assert(
  !idsDLate.includes(nD0),
  `AC 21 pin: the row half (b) held back retires once its dwell elapses, so only the dwell was holding it (${nD0})`,
)

// ---- half (a): on screen, sampled AFTER the dwell elapsed ----
//
// HALF (a)'S ORTHOGONAL PIN, and it is a different row from half (b)'s so the
// two halves stay disjoint: rows above the visible top, scrolled past in the same
// gesture and read for the same length of time, DID retire in this pass. Without
// it "the on-screen row is still listed" passes on a build where retirement never
// fires at all. It stays green under the mutation half (a) exists to catch.
assert(
  !idsDLate.includes(nD1) && !idsDLate.includes(nD2),
  `AC 21 pin: rows above the visible top, read for exactly as long, retired in the same pass (${nD1} present: ${idsDLate.includes(nD1)}, ${nD2} present: ${idsDLate.includes(nD2)})`,
)

const nD4Box = rowIn(dLate, nD4)
const dLateHeight = dLate?.listHeight ?? 0
assert(
  Boolean(nD4Box) && nD4Box.bottom > 0 && nD4Box.top < dLateHeight,
  `AC 21 precondition: the row half (a) is about occupies visible pixels, so the position half of the predicate genuinely fails for it (top ${nD4Box ? Math.round(nD4Box.top) : 'absent'}, bottom ${nD4Box ? Math.round(nD4Box.bottom) : 'absent'}, list height ${Math.round(dLateHeight)})`,
)
const nD4Dim = await dimOf('read the on-screen row dim after the dwell', nD4)
// It stays dimmed as well as listed: a row that quietly lost its `readAt` would
// also "not retire", and would prove nothing about the position rule.
assert(
  idsDLate.includes(nD4) && nD4Dim === 0.6,
  `a read row still on screen does not retire, however long it has been read (${Math.round((Date.now() - dStart) / 1000)}s read, content opacity ${nD4Dim})`,
)

// BLOCK E. Step 5, AC 22: retirement's scope is the MARK SOURCE, not the mode.
//
// ⚠ THE DISCRIMINATION IS BETWEEN TWO SOURCES INSIDE ONE RIVER SCOPE, and that
// is what makes it non-vacuous. A Triage comparison would not do it: this claim
// is about River, where BOTH sources exist on the same list at the same time.
// So one row is read by hand and one row is read by the scroll-past observer,
// within seconds of each other in the same feed, and they are sampled together:
//
//   eM, marked MANUALLY through the row's own `mark-read` toggle, is GONE at the
//       first sample after the click, with no dwell served;
//   eA, read by the AUTO observer moments earlier, is still listed, still dimmed
//       and still in exactly the same place, waiting out a dwell it has barely
//       started.
//
// Neither half stands alone, and both are stated in ONE assertion for that
// reason: "the manual row left" passes on a build that removes everything, and
// "the auto row stayed" passes on a build that removes nothing. Together only a
// build that discriminates by source can satisfy them.
//
// eA is a preservation claim, so it carries the same three orthogonal
// preconditions blocks C and D use, one of them on the network axis: its OWN
// mark id was seen by the interception (never a request count, which its
// neighbours satisfy while the row this block is about was never auto-read at
// all), it is fully above the visible top, and it is dimmed at 0.6. A row that
// is unread, or still on screen, is not a candidate on ANY build, and "it did
// not retire" would then be free.
//
// eM carries the mirror of that on its own axis: it was NEVER auto-read
// (`markedIdsSeen` does not have it before the click) and it renders at opacity
// 1, so its removal is attributable to the manual mark and to nothing else.
//
// NO DWELL IS SPENT HERE. The whole block runs inside eA's, which is the point.
//
// A FOURTH feed, for the reason stated at the fixtures: block D's rows carry
// dwells that elapsed minutes ago, so continuing down that list would retire
// them the moment they cleared the top and move `scrollTop` by the compensation
// under this block's own sample.
markPolicy.clear()
await selectFeed('scope to the manual feed', manFeed)
const manIds = await feedOrder('read the manual feed order', manFeed)
await preconditionOrExit(manIds.length >= 10, `the manual feed has enough rows to scroll three past the top and keep rows on screen (${manIds.length})`)
const eA = manIds[0]
const eM = manIds[5]

markRequests = 0
markedIdsSeen.clear()
// 330px, the same offset block C scrolls to: rows 0..2 end at 104..312 and are
// fully above the visible top, row 3 (312..416) straddles it, and rows 4 onward
// are fully on screen and still unread, since the observer marks only a row that
// WAS intersecting and then exited upward.
await scrollPastTo('scroll three rows past the top of the manual feed', 330, { resetFirst: true })

const eBefore = await sample('sample the manual feed before the hand mark')
const eABox = rowIn(eBefore, eA)
// The AUTO row's own mark, on the network axis rather than the DOM one.
assert(
  markedIdsSeen.has(eA),
  `AC 22 precondition: the auto-read row's own mark was issued by the scroll-past (${markRequests} mark request(s), auto row seen: ${markedIdsSeen.has(eA)})`,
)
assert(
  isAbove(eBefore, eA),
  `AC 22 precondition: the auto-read row is mounted and fully above the visible top, so the position half of the predicate holds for it (offset ${eBefore?.scrollTop}, row bottom ${eABox ? Math.round(eABox.bottom) : 'absent'})`,
)
const eADimBefore = await dimOf('read the auto-read row dim before the hand mark', eA)
assert(
  eADimBefore === 0.6,
  `AC 22 precondition: the auto-read row is READ, so only its unspent dwell is holding it in the list (content opacity ${eADimBefore}, expected 0.6)`,
)

// The row that gets marked by hand, and both halves of "by hand" are pinned: it
// is on screen with a visible `mark-read` toggle to press, and the observer has
// never touched it, so whatever happens to it next is the manual mark's doing.
const eMBox = rowIn(eBefore, eM)
const eBeforeHeight = eBefore?.listHeight ?? 0
const eMDimBefore = await dimOf('read the hand-marked row dim before the hand mark', eM)
assert(
  Boolean(eMBox) && eMBox.bottom > 0 && eMBox.top < eBeforeHeight && eMDimBefore === 1,
  `AC 22 precondition: the row about to be marked by hand is on screen and still unread (top ${eMBox ? Math.round(eMBox.top) : 'absent'}, bottom ${eMBox ? Math.round(eMBox.bottom) : 'absent'}, content opacity ${eMDimBefore})`,
)
assert(
  !markedIdsSeen.has(eM),
  `AC 22 precondition: the row about to be marked by hand was never auto-read, so its removal can only be the manual mark's (auto-marked: ${markedIdsSeen.has(eM)})`,
)

// `dispatchEvent` rather than a Playwright click, for the same reason block B
// uses it: a real click scrolls its target into view first, and this block's
// whole geometry — one row above the visible top, one row on screen — is what
// the assertion is written against. The toggle also lives in a hover-revealed,
// `pointer-events-none` cluster, so a hit-tested click would depend on hover
// state that has nothing to do with AC 22. The row's own click handler cannot
// fire from this: the cluster's wrapper stops propagation, which is what keeps
// pressing a button from ALSO opening the article.
await bounded(
  'mark a River row read by hand, without scrolling to it',
  page
    .locator(`[data-testid="unread-item"][data-item-id="${eM}"] [data-testid="mark-read"]`)
    .dispatchEvent('click', {}, { timeout: 8000 }),
)
const manualAt = Date.now()
// Long enough for the optimistic update to paint, and nowhere near a dwell. The
// removal is synchronous inside `mark`'s `apply`, so a build that discriminates
// by source has already done it by the time this sample is taken.
await sleep(500)

const eAfter = await sample('sample the manual feed after the hand mark')
const idsEAfter = idsIn(eAfter)
// The manual mark's OWN request, so a click that missed the toggle reports as
// itself rather than as a retirement claim.
assert(
  markedIdsSeen.has(eM),
  `AC 22 precondition: the hand mark issued its own request (${markRequests} mark request(s), hand-marked row seen: ${markedIdsSeen.has(eM)})`,
)

const eABoxAfter = rowIn(eAfter, eA)
const eADimAfter = await dimOf('read the auto-read row dim after the hand mark', eA)
const removedWithinMs = Date.now() - manualAt
// THE ASSERTION. Four claims, and every one of them is needed: the hand-marked
// row is gone, the auto-read row beside it is still listed, still dimmed, and
// still in the same place, and the whole thing happened in a fraction of a
// dwell. `eABoxAfter` is rejected when null, because a retired row is in no
// snapshot and `null === null` would certify exactly the build this is written
// to catch.
assert(
  !idsEAfter.includes(eM) &&
    idsEAfter.includes(eA) &&
    eADimAfter === 0.6 &&
    Boolean(eABox) &&
    Boolean(eABoxAfter) &&
    Math.abs(eABoxAfter.top - eABox.top) <= 1 &&
    removedWithinMs < DWELL_MS,
  `a manual mark in River removes the row immediately, with no retirement dwell (gone after ${removedWithinMs}ms of a ${DWELL_MS}ms dwell; the auto-read row beside it stays at opacity ${eADimAfter}, moved ${eABoxAfter && eABox ? Math.round(eABoxAfter.top - eABox.top) : 'absent'}px)`,
)

// BLOCK H part 1. The settled-stamp window, which is the OTHER half of round 1's
// two-site rule.
//
// The fix has two sites and its own comment says so: the epoch bump covers a stamp
// still IN FLIGHT, and `autoReadSettledAtRef.current.delete(itemId)` covers one
// that has ALREADY LANDED, which no epoch can undo. Block G holds the auto mark
// open, so the epoch is the operative guard there and the delete is never the
// thing under test. This block covers the other window, and the failure it
// prevents needs no race at all: let the auto mark SETTLE, so a stamp really
// lands, un-mark the row, and read it again once that stamp is older than the
// dwell. Without the delete the row retires on the range-change pass in the same
// frame it is read again, with zero dwell served. A mutant removing that one line
// ran the whole gate green before this block existed.
//
// ⚠ THE ONE DIFFERENCE FROM BLOCK G IS THAT NOTHING IS HELD HERE, and it is the
// entire point. Hold the first mark and the epoch takes over, the delete stops
// mattering, and this block would test what block G already tests.
//
// ⚠ SPLIT AROUND EVERYTHING BETWEEN HERE AND THE END OF THE FILE, on the SCOPE
// clause and only on it. The stale stamp has to age past a whole dwell before it
// can retire anything, and the blocks in between spend far more than that. The
// ROWS are disjoint: this block owns its own feed. The SURFACE is shared with
// block G, which runs in the same list layout, and that is fine for the reason the
// corrected paragraph below gives: both retirement passes iterate
// `visibleItemsRef.current`, and this block's rows are not in that list while any
// other block holds the scope. The stamp itself is not on the list, so nothing in
// between can touch it: the map is cleared only by an un-mark, by
// `markAllInScope`'s sweep over its own scope, and by the pass retiring a row.
markPolicy.clear()
await selectFeed('scope to the settled-stamp feed', settledFeed)
const settledIds = await feedOrder('read the settled-stamp feed order', settledFeed)
await preconditionOrExit(
  settledIds.length >= 10,
  `the settled-stamp feed has enough rows to scroll four past the top and keep rows on screen (${settledIds.length})`,
)
const hR = settledIds[0]

markRequests = 0
markedIdsSeen.clear()
heldIdsSeen.clear()
// NO POLICY FOR hR. Its mark goes straight through and settles, which is what puts
// a real stamp in the map for the un-mark below to delete.
await scrollPastTo('scroll four rows past the top of the settled-stamp feed', 450, { resetFirst: true })
// A round trip is milliseconds against a local server, and `scrollPastTo` already
// ends on a second of its own. This is margin, not a wait.
await sleep(1500)

const hSeen = markedIdsSeen.has(hR)
const hRequestsAfterFirst = markRequestsFor(hR)
const hResponsesAfterFirst = markResponsesFor(hR)
const hFirstSnap = await sample('sample the settled-stamp feed after its auto mark settled')
const hRBoxFirst = rowIn(hFirstSnap, hR)
const hDimFirst = await dimOf('read the row dim after its auto mark settled', hR)
// PIN 1, and it is the one that separates this block from block G. The row's own
// mark was issued AND it came back: a completed response is the only evidence that
// the settle ran, and the settle is what writes the stamp this block is about.
// `route.continue()` does not wait for a response, so the count comes off the
// page's own network events rather than off the route handler.
assert(
  hSeen && hRequestsAfterFirst === 1 && hResponsesAfterFirst === 1 && hDimFirst === 0.6 && isAbove(hFirstSnap, hR),
  `AC 20 precondition: the row's OWN auto mark was issued, COMPLETED on the network and left the row read above the visible top, so a settle stamp really landed (seen ${hSeen}, ${hRequestsAfterFirst} request(s), ${hResponsesAfterFirst} completed, content opacity ${hDimFirst}, row bottom ${hRBoxFirst ? Math.round(hRBoxFirst.bottom) : 'absent'})`,
)
// The clock the stale stamp runs on, started HERE rather than at the scroll: the
// stamp is written when the mark settles, and part 2 measures its age against this.
const hSettledAt = Date.now()

// The row's own in-row Undo, exactly as block G presses it, and `dispatchEvent`
// for the same reason: a real click scrolls its target into view and this row has
// to stay above the visible top.
await bounded(
  'press the row own in-row Undo after its auto mark settled',
  page
    .locator(`[data-testid="unread-item"][data-item-id="${hR}"] [data-testid="undo"]`)
    .dispatchEvent('click', {}, { timeout: 8000 }),
)
await sleep(1200)

// PIN 2: the un-mark landed, and it landed AFTER the settle rather than during it.
// The ordering is not inferred from the running order: pin 1 above required the
// first response to have COME BACK before this click was dispatched, and the row
// now carries a second request of its own which also completed. So there was a
// stamp, and the un-mark is what had to clear it.
const hRequestsAfterUndo = markRequestsFor(hR)
const hResponsesAfterUndo = markResponsesFor(hR)
const hDimAfterUndo = await dimOf('read the row dim after its in-row Undo', hR)
const hAfterUndo = await sample('sample the settled-stamp feed after the in-row Undo')
assert(
  hRequestsAfterUndo === hRequestsAfterFirst + 1 &&
    hResponsesAfterUndo === hResponsesAfterFirst + 1 &&
    hDimAfterUndo === 1 &&
    idsIn(hAfterUndo).includes(hR),
  `AC 20 precondition: the un-mark went out AFTER the settle and came back, leaving the row listed and unread (${hRequestsAfterUndo} request(s) for the row, ${hResponsesAfterUndo} completed, content opacity ${hDimAfterUndo}, listed ${idsIn(hAfterUndo).includes(hR)})`,
)

// BLOCK G part 1. The settled indicator's un-mark race, from review-code round 1.
//
// `mutate` in `reader/optimisticMutation.ts` runs a QUEUED call's `apply`
// synchronously at call time, even while an earlier call on the same key is still
// in flight. So an auto mark held open, then un-marked from the row's own Undo,
// runs the un-mark's `apply` FIRST, and its
// `autoReadSettledAtRef.current.delete(itemId)` deletes NOTHING, because the auto
// mark has not settled and there is no stamp yet. Release the held response and
// the auto mark settles ok; neither `'undo'` nor `'unread'` bumps `listGenRef`, so
// the generation guard passes and the stamp is written AFTER the delete that was
// meant to remove it. The row is left UNREAD carrying a live stamp, and the next
// time the reader scrolls past it, it retires with no dwell at all.
//
// ⚠ SPLIT AROUND BLOCK F ON PURPOSE, and both halves of step 4's overlap
// condition are met rather than argued. The stale stamp has to age a full dwell
// before it can retire anything, and block F spends one regardless.
//
// THE SAFETY RESTS ON THE SCOPE, and saying so precisely matters, because an
// earlier version of this paragraph rested it on the layout and was wrong.
// `runRetirementPass` does NOT stand down in the grid: its branch is
// `if (isGrid) { runGridRetirementPass(list, viewportTop); return }`, so a pass
// runs throughout block F's window and it retires rows. What keeps the two blocks
// off each other is that block F scopes to `gridFeed` while this block owns
// `undoFeed`, and BOTH passes iterate `visibleItemsRef.current`: this block's rows
// are not in that list at all while block F holds the scope, so neither block can
// retire, sweep or restore a row the other samples. Read the layout as the
// guarantee and giving the two blocks one feed would look safe, which it is not.
//
// Part 1 also leaves NOTHING held, so block F's own `markPolicy.clear()` has
// nothing of this block's to drop, and part 2 re-reads every piece of interception
// state block F clears.
markPolicy.clear()
await selectFeed('scope to the undo feed', undoFeed)
const undoIds = await feedOrder('read the undo feed order', undoFeed)
await preconditionOrExit(undoIds.length >= 10, `the undo feed has enough rows to scroll four past the top and keep rows on screen (${undoIds.length})`)
// gR is the row the race is run on, and it is the ONLY thing this half carries
// across block F.
//
// ⚠ NOTHING READ HERE SURVIVES THE SCOPE CHANGE, and part 2's pin was built out
// of these neighbours until a run proved otherwise. The scope effect in
// `reader.tsx` fires `loadUnread` on every `selectedFeed` change, and that returns
// the server's UNREAD list, so any row whose auto mark settled here is simply not
// in the list part 2 comes back to. gR survives precisely because its Undo landed
// and the server reports it unread. Part 2 therefore builds its own pin, after its
// own last scope change.
const gR = undoIds[0]

markRequests = 0
markedIdsSeen.clear()
heldIdsSeen.clear()
markPolicy.set(gR, 'hold')
// 450px: rows 0..3 end at 104..416 and are fully above the visible top, row 4
// (416..520) straddles it, and rows 5 onward stay on screen and unread.
await scrollPastTo('scroll four rows past the top of the undo feed', 450, { resetFirst: true })

const gHeldSnap = await sample('sample the undo feed while the auto mark is held')
const gRBoxHeld = rowIn(gHeldSnap, gR)
// PIN 1, on the NETWORK axis, and in two parts because "arrived" and "is being
// held open" come apart exactly when a policy entry was cleared or set late. A
// request COUNT answers neither: the three neighbours satisfy it while the row
// this whole block is about was never auto-read at all.
const gFirstSeen = markedIdsSeen.has(gR)
const gFirstHeld = heldIdsSeen.has(gR)
assert(
  gFirstSeen && gFirstHeld && markRequestsFor(gR) === 1,
  `AC 20 precondition: the row's OWN auto mark was issued and its response is held open (seen ${gFirstSeen}, held ${gFirstHeld}, ${markRequestsFor(gR)} request(s) for it of ${markRequests} in total)`,
)
const gDimHeld = await dimOf('read the row dim while its auto mark is held', gR)
assert(
  isAbove(gHeldSnap, gR) && gDimHeld === 0.6,
  `AC 20 precondition: the optimistic read applied and the row is fully above the visible top while its mark is still in flight (row bottom ${gRBoxHeld ? Math.round(gRBoxHeld.bottom) : 'absent'}, content opacity ${gDimHeld})`,
)
// The row's OWN in-row Undo, which is the exact call site the defect travels
// through: `ReaderRow`'s badge calls `mark(item.id, 'undo')`, and the badge exists
// only because this block's auto mark just set `justMarked`. `dispatchEvent`
// rather than a click, for the reason blocks B and E give: a real click scrolls
// its target into view first, and this row has to STAY above the visible top.
await bounded(
  'press the row own in-row Undo while its auto mark is held',
  page
    .locator(`[data-testid="unread-item"][data-item-id="${gR}"] [data-testid="undo"]`)
    .dispatchEvent('click', {}, { timeout: 8000 }),
)
await sleep(700)

// PIN 2: the un-mark really landed, and it landed WHILE the auto mark was still
// held. Both halves are read rather than assumed. The row renders UNREAD at
// opacity 1, which is the queued call's `apply` having run at call time, and its
// request count is still 1, which is the auto mark still being the only thing
// outstanding: `mutate` does not issue a queued call's request until the in-flight
// one settles.
const gDimAfterUndo = await dimOf('read the row dim after its in-row Undo', gR)
const gAfterUndo = await sample('sample the undo feed after the in-row Undo')
assert(
  gDimAfterUndo === 1 && idsIn(gAfterUndo).includes(gR) && markRequestsFor(gR) === 1,
  `AC 20 precondition: the in-row Undo landed while the auto mark was still held (content opacity ${gDimAfterUndo}, listed ${idsIn(gAfterUndo).includes(gR)}, ${markRequestsFor(gR)} request(s) for the row, so nothing has settled yet)`,
)

// The policy is dropped BEFORE the release, so the un-mark's own request, which
// the mutator has queued behind the auto mark, passes straight through instead of
// entering a second hold of its own.
markPolicy.delete(gR)
releaseHeld(gR)
const gReleasedAt = Date.now()
await sleep(1800)

// PIN 3: the release really settled, read off the NETWORK rather than off the DOM.
// One key is serialized, so the queued un-mark's request is not issued until the
// in-flight auto mark settles: a SECOND request for this id is direct evidence
// that the held response was released and taken. On a broken build the stamp is
// written at this instant, and it is the one part 2 comes back for.
const gRequestsAfterRelease = markRequestsFor(gR)
const gDimAfterRelease = await dimOf('read the row dim after the release', gR)
const gAfterRelease = await sample('sample the undo feed after the release')
assert(
  gRequestsAfterRelease >= 2 && gDimAfterRelease === 1 && idsIn(gAfterRelease).includes(gR),
  `AC 20 precondition: the held auto mark settled and released the queued un-mark behind it (${gRequestsAfterRelease} request(s) for the row, content opacity ${gDimAfterRelease}, listed ${idsIn(gAfterRelease).includes(gR)})`,
)

// BLOCK F. Step 6, AC 28: the grid retires only the longest eligible CONTIGUOUS
// PREFIX, truncated down to a multiple of the rendered column count, and
// compensates by MEASUREMENT rather than by arithmetic.
//
// ⚠ THE PREFIX RULE AND THE NAIVE RULE AGREE ON ALMOST EVERY INPUT, which is
// what this block's fixture exists to break. "Remove all eligible, then truncate
// the count to a multiple" passes a careless gate: it removes a whole number of
// rows' WORTH of cards, so a count check alone cannot tell the two apart. It
// differs only when an INELIGIBLE card sits between eligible ones above the
// viewport, because then the naive rule reaches past it and every survivor after
// it changes column. So the seeded state is exactly that:
//
//   three grid rows are scrolled fully above the visible top, and the SECOND
//   card of the second row has its mark answered `{ ok: false }`, so its
//   optimistic `readAt` is rolled back and it sits UNREAD between read,
//   settled, elapsed neighbours.
//
// With COLS columns the correct build retires the first row and nothing else:
// the prefix runs 0..COLS (the stranded card is at COLS + 1), and COLS + 1
// truncates DOWN to COLS. The naive build retires 3 * COLS - 1 eligible cards
// truncated to 2 * COLS, which reaches past the stranded card into rows 2 and 3.
// Both counts are exact multiples of COLS. Only
// `'grid: removal stopped at the stranded unread card and nothing after it
// retired'` and the column assertion separate them, which is why the Risks
// section names that assertion as the discriminating one.
//
// EVERY CARD AFTER THE STRANDED ONE IS PINNED AS A GENUINE CANDIDATE, meaning
// its own mark id seen by the interception, dimmed at 0.6, and fully above the
// visible top, because "it did not retire" is free for a card never read.
//
// AC 21's two negative halves ride this block's dwell as their `'grid: '` twins,
// on the same terms step 4 permits and block D took: they sample DISJOINT cards.
// Half (b) is the first card of the first row, which retires when its dwell
// elapses; half (a) is a card scrolled past and then scrolled BACK, so it is
// read and on screen, and it must never retire however long it has been read.
// Each half carries an orthogonal pin on a card the other does not sample.
markPolicy.clear()
await bounded('select the grid layout', page.click('[data-testid="layout-grid"]', { timeout: 8000 }))
await sleep(800)
await selectFeed('scope to the grid feed', gridFeed)
const gridIds = await feedOrder('read the grid feed order', gridFeed)
await preconditionOrExit(
  gridIds.length >= 21,
  `the grid feed has enough cards for five rows above the top and rows still below the fold (${gridIds.length})`,
)

// THE LAYOUT IS MEASURED, NEVER ASSUMED. `GRID_TEMPLATE` is an `auto-fill`
// template, so the rendered column count is whatever the container's real width
// resolves to, and every index below is computed from it rather than from a 3
// written here.
await setScroll('return the grid to the head of the list', 0)
await sleep(900)
const fLayout = await gridSample('measure the grid layout before any scrolling')
const COLS = fLayout?.columns ?? 0
// TWO columns is the floor for this case to discriminate at all: at one column
// the grid degenerates to the list, the prefix rule and the naive rule agree on
// every input, and the stranded-card assertion would pass on the very build this
// block exists to catch.
assert(
  COLS >= 2,
  `AC 28 precondition: the rendered grid has at least two columns, so the prefix rule and the naive rule can disagree (${COLS} column(s))`,
)
if (COLS < 2) await endRun()

// ⚠ THE ONE THING THAT MAKES THE ANCHOR ASSERTION DISCRIMINATING, and it is
// asserted rather than assumed because losing it costs nothing visible in this
// browser. Chromium anchors a scroller to its first at-or-below-the-viewport-top
// child all by itself, so with `overflow-anchor: auto` the anchor holds even on a
// build whose compensation was deleted: measured on this branch 2026-08-26, step
// 7's mutation 5 ran GREEN, `scrollTop` moving 400 -> 244 with no script writing
// it. WebKit implements no scroll anchoring at all, so that green would have been
// certifying a grid that jumps a full row on every iPhone. `ReaderItemList.tsx`
// opts the grid container out; this line is what notices if that ever comes back.
assert(
  fLayout?.overflowAnchor === 'none',
  `AC 28 precondition: the grid container opts out of the browser's own scroll anchoring, so the anchor assertion below measures the app's compensation and not Chromium's (overflow-anchor: ${fLayout?.overflowAnchor})`,
)

const fRowCards = (r) => (fLayout?.cards ?? []).slice(r * COLS, (r + 1) * COLS)
const fRowBottom = (r) => {
  const row = fRowCards(r)
  return row.length ? Math.max(...row.map((c) => c.bottom)) : 0
}
const fRowHeight = (r) => {
  const row = fRowCards(r)
  return row.length ? Math.max(...row.map((c) => c.height)) : 0
}
// THE FIXTURE'S WHOLE PURPOSE, pinned rather than trusted. Grid rows are
// content-sized and CSS stretch makes a row as tall as its tallest card, so
// unequal seeded lengths give unequal row heights. If they ever came out equal, a
// build that subtracted one row height would pass the anchor assertion and this
// block would stop proving the compensation is measured.
assert(
  fRowHeight(0) > 0 && fRowHeight(1) > 0 && Math.abs(fRowHeight(1) - fRowHeight(0)) >= 8,
  `AC 28 precondition: the seeded cards give the grid rows of UNEQUAL height, so no single row height could compensate for a removal (row 0 ${Math.round(fRowHeight(0))}px, row 1 ${Math.round(fRowHeight(1))}px)`,
)
// One pixel past the row's own bottom edge, so "fully above the visible top" is
// unambiguous rather than sitting exactly on the predicate's inclusive boundary.
const F_DEEP_TARGET = Math.ceil(fRowBottom(4)) + 1
const F_BACK_TARGET = Math.ceil(fRowBottom(2)) + 1
assert(
  F_BACK_TARGET > 0 && F_DEEP_TARGET > F_BACK_TARGET,
  `AC 28 precondition: the grid is tall enough to scroll five rows past the top and come back to three (deep ${F_DEEP_TARGET}px, back ${F_BACK_TARGET}px)`,
)

const fTwinB = gridIds[0]
const fStranded = gridIds[COLS + 1]
markPolicy.set(fStranded, 'fail')
markRequests = 0
markedIdsSeen.clear()
// Five rows past the top first, so the cards of rows 3 and 4 are auto-marked too:
// half (a) needs a card that is READ and then back ON SCREEN, and the observer
// only ever marks a card that was intersecting and then exited upward.
await scrollPastTo('scroll five grid rows past the top', F_DEEP_TARGET, { resetFirst: true })
// The clock for the whole block starts here, at the end of the scroll that issued
// the marks. Every settle lands within a round trip of it.
const fStart = Date.now()
// ⚠ BACK TO THREE ROWS ABOVE, which is what gives the block both of its shapes at
// once: rows 0 to 2 stay fully above the visible top and carry AC 28's prefix
// case, while rows 3 and 4 are read and back on screen and carry AC 21's half (a).
await setScroll('scroll back so three grid rows stay above the visible top', F_BACK_TARGET)
await sleep(1500)

// ---- the pre-dwell sample: every precondition, and half (b)'s assertion ----
//
// Taken one retirement tick and change after the scroll, exactly as block D does,
// so a build that retires on scroll-out alone has had a pass to do it in and is
// still barely a quarter of the way into the dwell.
const F_EARLY_MS = 8_000
await sleep(Math.max(0, F_EARLY_MS - (Date.now() - fStart)))
const fEarly = await gridSample('sample the grid inside the dwell')
const idsFEarly = gridIdsIn(fEarly)

const fAboveIds = gridIds.slice(0, 3 * COLS)
const fAboveCards = fAboveIds.map((id) => gridCardIn(fEarly, id))
assert(
  fAboveCards.every((c) => c && c.bottom <= 0),
  `AC 28 precondition: all ${fAboveIds.length} cards of the first three grid rows are mounted and fully above the visible top (offset ${fEarly?.scrollTop}, bottoms ${fAboveCards.map((c) => (c ? Math.round(c.bottom) : 'absent')).join(', ')})`,
)

// THE ANCHOR, and it is derived from the geometry rather than named: the first
// card at or below the viewport top. It cannot be a card the pass removes, since
// the position clause only ever retires cards whose bottom edge is at or above
// that line.
const fAnchorCard = (fEarly?.cards ?? []).find((c) => c.bottom > 0) ?? null
const fAnchorId = fAnchorCard ? fAnchorCard.id : null
const fAnchorTopBefore = fAnchorCard ? fAnchorCard.top : null
assert(
  fAnchorId !== null && fAnchorId === gridIds[3 * COLS],
  `AC 28 precondition: the first card at or below the viewport top is the first card of the fourth grid row, which is the anchor the compensation holds (${fAnchorId})`,
)

// Half (a)'s card: the LAST fully visible card among those scrolled past and then
// scrolled back, and never the anchor, so the two claims stay on separate cards.
const fOnScreenRead = gridIds
  .slice(3 * COLS, 5 * COLS)
  .filter((id) => id !== fAnchorId)
  .map((id) => gridCardIn(fEarly, id))
  .filter((c) => c && c.top >= 0 && c.bottom <= (fEarly?.listHeight ?? 0))
const fTwinA = fOnScreenRead.length ? fOnScreenRead[fOnScreenRead.length - 1].id : null
assert(
  Boolean(fTwinA),
  `AC 21 precondition: a card that was scrolled past and then scrolled back sits fully inside the viewport (${fOnScreenRead.length} candidate(s))`,
)
if (!fTwinA) await endRun()

// The three cards this block is written about issued their OWN marks, on the
// network axis rather than the DOM one. A request count is satisfied by their
// neighbours while the cards the assertions name were never auto-read at all.
assert(
  markedIdsSeen.has(fTwinB) && markedIdsSeen.has(fStranded) && markedIdsSeen.has(fTwinA),
  `AC 28 precondition: the cards this block names each issued their own auto mark (${markRequests} mark request(s); half (b) ${markedIdsSeen.has(fTwinB)}, stranded ${markedIdsSeen.has(fStranded)}, half (a) ${markedIdsSeen.has(fTwinA)})`,
)

// The stranded card, and both of its halves: UNREAD, because its mark was
// answered `{ ok: false }` and `mark`'s rollback put `readAt` back, and ABOVE the
// visible top, so the only thing keeping it and its successors in the list is the
// prefix rule.
const fStrandedCard = gridCardIn(fEarly, fStranded)
const fBeforeStrandedCard = gridCardIn(fEarly, gridIds[COLS])
assert(
  Boolean(fStrandedCard) &&
    fStrandedCard.opacity === 1 &&
    fStrandedCard.bottom <= 0 &&
    Boolean(fBeforeStrandedCard) &&
    fBeforeStrandedCard.opacity === 0.6,
  `AC 28 precondition: the stranded card is UNREAD and sits above the visible top between read cards (stranded opacity ${fStrandedCard ? fStrandedCard.opacity : 'absent'}, bottom ${fStrandedCard ? Math.round(fStrandedCard.bottom) : 'absent'}; the card before it opacity ${fBeforeStrandedCard ? fBeforeStrandedCard.opacity : 'absent'})`,
)

// ⚠ THE ANTI-VACUITY PRECONDITION FOR THE DISCRIMINATING ASSERTION. "Nothing
// after the stranded card retired" is free for a card that was never read, so
// every one of those cards is required to be a GENUINE candidate: its own mark
// seen by the interception, dimmed at 0.6, and fully above the visible top. That
// is precisely the state the naive build removes them from.
// `COLS + 2`, not `COLS + 1`: the stranded card itself is at `COLS + 1`, and it
// is unread by construction, so including it here would fail this precondition on
// a correct build. The first run of this block did exactly that.
const fAfterStrandedIds = gridIds.slice(COLS + 2, 3 * COLS)
const fAfterStrandedCards = fAfterStrandedIds.map((id) => gridCardIn(fEarly, id))
assert(
  fAfterStrandedIds.length > 0 &&
    fAfterStrandedIds.every((id) => markedIdsSeen.has(id)) &&
    fAfterStrandedCards.every((c) => c && c.opacity === 0.6 && c.bottom <= 0),
  `AC 28 precondition: every card AFTER the stranded one is itself read and fully above the visible top, so only the prefix rule can be holding it (${fAfterStrandedIds.length} card(s), opacities ${fAfterStrandedCards.map((c) => (c ? c.opacity : 'absent')).join(', ')})`,
)

// ---- AC 21's half (b), in the grid: above the viewport, sampled INSIDE the dwell ----
const fTwinBCard = gridCardIn(fEarly, fTwinB)
assert(
  Boolean(fTwinBCard) && fTwinBCard.bottom <= 0 && fTwinBCard.opacity === 0.6,
  `AC 21 precondition: the card half (b) is about is READ and fully above the visible top, so only the dwell is holding it back (bottom ${fTwinBCard ? Math.round(fTwinBCard.bottom) : 'absent'}, card opacity ${fTwinBCard ? fTwinBCard.opacity : 'absent'})`,
)
assert(
  idsFEarly.includes(fTwinB),
  'grid: a read row above the viewport does not retire before the dwell elapses',
)

// The card half (a) is about, pinned as genuinely on screen, so the position half
// of the predicate really does fail for it rather than being untested.
const fTwinACardEarly = gridCardIn(fEarly, fTwinA)
assert(
  Boolean(fTwinACardEarly) &&
    fTwinACardEarly.bottom > 0 &&
    fTwinACardEarly.top < (fEarly?.listHeight ?? 0) &&
    fTwinACardEarly.opacity === 0.6,
  `AC 21 precondition: the card half (a) is about is READ and occupies visible pixels (top ${fTwinACardEarly ? Math.round(fTwinACardEarly.top) : 'absent'}, bottom ${fTwinACardEarly ? Math.round(fTwinACardEarly.bottom) : 'absent'}, card opacity ${fTwinACardEarly ? fTwinACardEarly.opacity : 'absent'})`,
)

const fColumnsBefore = columnMap(fEarly)

// ---- the dwell, spent once for AC 28 and both AC 21 twins ----
await sleep(Math.max(0, DWELL_MS + MARGIN_MS - (Date.now() - fStart)))

const fAfter = await gridSample('sample the grid after its dwell elapsed')
const idsFAfter = gridIdsIn(fAfter)
const fRetired = idsFEarly.filter((id) => !idsFAfter.includes(id))

// THE MULTIPLE, and `> 0` is doing real work: zero is a multiple of everything,
// so without it a build that never retires anything satisfies this line.
assert(
  fRetired.length > 0 && fRetired.length % COLS === 0,
  `AC 28: the retired card count is an exact multiple of the rendered column count (${fRetired.length} retired, ${COLS} column(s))`,
)

// HALF (b)'S ORTHOGONAL PIN. The same card, one dwell later, is gone. It reds when
// no pass ever runs, when the dwell never elapses, or when the card was never a
// candidate, none of which the assertion above can tell you, and it stays GREEN
// under the mutation that assertion exists to catch, since dropping the dwell
// retires this card sooner rather than later.
assert(
  !idsFAfter.includes(fTwinB),
  `AC 21 pin (grid): the card half (b) held back retires once its dwell elapses, so only the dwell was holding it (${fTwinB})`,
)
// HALF (a)'S ORTHOGONAL PIN, on the OTHER cards of the first grid row so the two
// halves' pins stay on disjoint cards: cards above the visible top, read for
// exactly as long, DID retire in this pass.
const fTwinAPinIds = gridIds.slice(1, COLS)
assert(
  fTwinAPinIds.length > 0 && fTwinAPinIds.every((id) => !idsFAfter.includes(id)),
  `AC 21 pin (grid): cards above the visible top, read for exactly as long, retired in the same pass (${fTwinAPinIds.map((id) => `${id} present: ${idsFAfter.includes(id)}`).join(', ')})`,
)

// ⚠ THE DISCRIMINATING ASSERTION. The Risks section names it: without this line
// mutation 5 is the only real check in the grid section, because a naive "remove
// all eligible, then truncate the count" build satisfies the multiple assertion
// above and reaches straight past the stranded card.
assert(
  idsFAfter.includes(fStranded) && fAfterStrandedIds.every((id) => idsFAfter.includes(id)),
  `grid: removal stopped at the stranded unread card and nothing after it retired (stranded present: ${idsFAfter.includes(fStranded)}; after it ${fAfterStrandedIds.map((id) => idsFAfter.includes(id)).join(', ')})`,
)
// The other half of the same rule: the eligible cards past the last WHOLE row
// waited too, so the prefix was truncated DOWN rather than rounded up. The card
// before the stranded one is eligible on every clause and stays only because
// COLS + 1 truncates to COLS.
const fTruncatedCard = gridCardIn(fAfter, gridIds[COLS])
assert(
  idsFAfter.includes(gridIds[COLS]) && Boolean(fTruncatedCard) && fTruncatedCard.opacity === 0.6,
  `AC 28: the eligible card past the last whole row waited, so the prefix truncated DOWN to whole rows (${gridIds[COLS]} present: ${idsFAfter.includes(gridIds[COLS])}, card opacity ${fTruncatedCard ? fTruncatedCard.opacity : 'absent'})`,
)

// AC 28's measured compensation. `!== null` on both ends, because a retired card
// is in no snapshot and two nulls compare equal, which would certify exactly the
// build this is written to catch.
const fAnchorAfter = fAnchorId ? gridCardIn(fAfter, fAnchorId) : null
assert(
  fAnchorId !== null &&
    fAnchorTopBefore !== null &&
    Boolean(fAnchorAfter) &&
    Math.abs(fAnchorAfter.top - fAnchorTopBefore) <= 2,
  `grid: the anchor card holds its viewport position through retirement (${fAnchorId}: ${fAnchorTopBefore === null ? 'absent' : Math.round(fAnchorTopBefore)}px -> ${fAnchorAfter ? Math.round(fAnchorAfter.top) : 'absent'}px, tolerance 2px)`,
)

// The other half of what the prefix rule promises, and the half a count check
// cannot see. Columns come from the distinct horizontal track positions in each
// snapshot, never from array indices: an index-derived column would answer "did
// the array change", which is the removal itself.
const fColumnsAfter = columnMap(fAfter)
const fMovedColumn = idsFAfter.filter((id) => fColumnsBefore.has(id) && fColumnsBefore.get(id) !== fColumnsAfter.get(id))
assert(
  idsFAfter.length > 0 && fMovedColumn.length === 0,
  `grid: no surviving card changes column through retirement (${fMovedColumn.length} of ${idsFAfter.length} survivors moved${fMovedColumn.length ? `: ${fMovedColumn.slice(0, 4).join(', ')}` : ''})`,
)

// ---- AC 21's half (a), in the grid: on screen, sampled AFTER the dwell elapsed ----
//
// It stays dimmed as well as listed: a card that quietly lost its `readAt` would
// also "not retire", and would prove nothing about the position rule.
const fTwinACardLate = gridCardIn(fAfter, fTwinA)
assert(
  idsFAfter.includes(fTwinA) &&
    Boolean(fTwinACardLate) &&
    fTwinACardLate.opacity === 0.6 &&
    fTwinACardLate.bottom > 0 &&
    fTwinACardLate.top < (fAfter?.listHeight ?? 0),
  `grid: a read row still on screen does not retire, however long it has been read (${Math.round((Date.now() - fStart) / 1000)}s read, card opacity ${fTwinACardLate ? fTwinACardLate.opacity : 'absent'})`,
)

// BLOCK G part 2. The row is read again, and the stamp its un-mark was supposed to
// remove is now older than the whole dwell.
//
// ⚠ THE SECOND AUTO MARK IS HELD TOO, and that is what makes this case
// discriminate rather than race. Left to go through, its own settle would write a
// FRESH stamp within a round trip of the optimistic `readAt`, so on a broken build
// the stale stamp would be overwritten before any pass could act on it and the
// case would report green against the very defect it exists to catch. Held, the
// two builds differ in exactly one thing: whether a stamp is standing at all.
// Releasing it afterwards is what turns the second half of the claim, the FRESH
// dwell, into something observable.
markPolicy.clear()
// ⚠ THE ORDER OF THESE FOUR STEPS IS THE WHOLE PIN, and the obvious order breaks
// it. Block F leaves the scroller deep inside the grid, and the scroll offset
// belongs to the CONTAINER, not to the layout or the scope: switch feed or layout
// first and this block's three neighbours render already above the visible top,
// carrying dwells that elapsed inside block F's window, so the first pass after
// the switch retires them before anything here can sample them. The pin then
// asserts they are gone from a state where they were never present, which is
// exactly the vacuity it exists to rule out. Measured on this branch: all three
// were absent from the first sample.
//
// So the scroller is returned to the head of the list BEFORE the scope changes and
// BEFORE the layout does. Nothing is above the visible top at offset 0, so no pass
// of either kind can retire anything while the surface is being handed back.
await setScroll('return the scroller to the head of the list before switching back', 0)
await sleep(600)
await selectFeed('scope back to the undo feed', undoFeed)
await setScroll('hold the undo feed at the head of the list while still in the grid', 0)
await sleep(600)
await bounded('return to the list layout', page.click('[data-testid="layout-list"]', { timeout: 8000 }))
await sleep(800)
await setScroll('hold the undo feed at the head of the list in the list layout', 0)
await sleep(900)

// The state block F aged, stated as a number rather than assumed from the running
// order. A broken build wrote its stamp at the release in part 1; if that is not
// yet a full dwell old, nothing below can tell the two builds apart.
const gStampAge = Date.now() - gReleasedAt
assert(
  gStampAge >= DWELL_MS,
  `AC 20 precondition: the stamp a broken build wrote at the release is now older than the whole dwell (${Math.round(gStampAge / 1000)}s of ${Math.round(DWELL_MS / 1000)}s)`,
)

const gPre = await sample('sample the undo feed before its second scroll-past')
const idsGPre = idsIn(gPre)
const gPreDim = await dimOf('read the row dim before its second scroll-past', gR)
// The row survived block F's window, and it survived as UNREAD. Both halves are
// read rather than assumed: a scope change refetches the server's unread list, so
// a row still listed here is one the server reports unread, which is the un-mark
// in part 1 having landed for real and not merely optimistically.
assert(
  idsGPre.includes(gR) && gPreDim === 1 && idsGPre.length >= 6,
  `AC 20 precondition: the un-marked row is still listed, still unread, and still at the head of the feed (listed ${idsGPre.includes(gR)}, content opacity ${gPreDim}, ${idsGPre.length} row(s) rendered)`,
)

// Every piece of interception state block F cleared is re-established here, so
// every pin below is evidence about the SECOND mark and not a leftover from the
// first.
markedIdsSeen.clear()
heldIdsSeen.clear()
markRequests = 0
const gRequestsBeforeSecond = markRequestsFor(gR)
markPolicy.set(gR, 'hold')
await scrollPastTo('scroll the un-marked row past the top a second time', 450, { resetFirst: true })
const gScrollAt = Date.now()

const gEarly = await sample('sample the undo feed immediately after the second scroll-past')
const idsGEarly = idsIn(gEarly)

// PIN 4, the second mark, on both axes. Its OWN request went out and is held open,
// and both non-clock halves of the predicate now hold for the row: it is READ at
// opacity 0.6 and it is fully above the visible top. A row that is unread, or
// still on screen, is not a candidate on any build, and "it did not retire" would
// then be free.
const gSecondSeen = markedIdsSeen.has(gR)
const gSecondHeld = heldIdsSeen.has(gR)
assert(
  gSecondSeen && gSecondHeld && markRequestsFor(gR) === gRequestsBeforeSecond + 1,
  `AC 20 precondition: the row's OWN second auto mark was issued and is held open (seen ${gSecondSeen}, held ${gSecondHeld}, ${markRequestsFor(gR) - gRequestsBeforeSecond} new request(s) for it of ${markRequests} in total)`,
)
// Candidacy, the two halves the clock is not. This one is EXPECTED to red on a
// build carrying the defect, and it cannot be written any other way: that build
// retires the row inside the same frame the scroll triggers, so there is no
// instant at which the row is both read again and still listed to be sampled. Its
// job is to prove candidacy on a build that keeps the row, so that the assertion
// below is preserving something rather than describing a row that was never a
// candidate.
const gRBoxEarly = rowIn(gEarly, gR)
const gDimSecond = await dimOf('read the row dim after its second auto mark', gR)
assert(
  Boolean(gRBoxEarly) && isAbove(gEarly, gR) && gDimSecond === 0.6,
  `AC 20 precondition: the row is READ again and fully above the visible top, so only the clock can be holding it (row bottom ${gRBoxEarly ? Math.round(gRBoxEarly.bottom) : 'absent'}, content opacity ${gDimSecond})`,
)
// THE ORTHOGONAL PIN'S ROWS, and they are read out of the state that ACTUALLY
// EXISTS after the scroll rather than picked from the list beforehand.
//
// ⚠ PICKING THEM EARLY COUPLES THE PIN TO THE DEFECT, and a negative control
// proved it: on a build carrying the defect the row retires during this very
// scroll, the compensation moves every offset under it, and one row chosen from
// the pre-scroll list ends up back inside the viewport and never becomes a
// candidate at all. The pin then reds ALONGSIDE the assertion, which is precisely
// what a pin may not do: one that reds with its assertion is measuring the same
// thing and proves nothing extra. Chosen from `gEarly`, the pin describes whatever
// really is above the visible top on the build in front of it, and stays green on
// both.
//
// Both non-clock halves are required of every one of them: `markedIdsSeen` was
// cleared just before this scroll, so membership is proof on the NETWORK axis that
// this scroll auto-read the row, and `isAbove` is the position half.
const gPins = idsGEarly.filter((id) => id !== gR && isAbove(gEarly, id) && markedIdsSeen.has(id)).slice(0, 3)
assert(
  gPins.length >= 2,
  `AC 20 precondition: rows beside it were read by the same scroll and sit above the visible top, to carry the pin (${gPins.length}: ${gPins.join(', ')})`,
)

// Long enough for at least one IDLE pass on top of the ones the scroll itself
// triggered: `RETIREMENT_TICK_MS` is 5 000 in `reader.tsx`, so a build carrying a
// stamp older than the whole dwell has had every chance to act on it. Well short
// of a dwell, so nothing legitimate can have retired yet.
const G_IDLE_MS = 9000
await sleep(Math.max(0, G_IDLE_MS - (Date.now() - gScrollAt)))
const gTicked = await sample('sample the undo feed after an idle retirement tick')
const idsGTicked = idsIn(gTicked)
assert(
  gPins.every((id) => idsGTicked.includes(id)),
  `AC 20 precondition: the pin's rows are still listed inside their own dwell, so their removal below can only be the dwell elapsing (${gPins.map((id) => `${id}: ${idsGTicked.includes(id)}`).join(', ')})`,
)

// The held response goes back, so the second mark settles and a correct build
// stamps it HERE. 20 seconds in, which is inside `MUTATION_TIMEOUT_MS` so the mark
// really settles rather than being abandoned, and far enough behind the pin's
// clock to leave a usable window between the two.
const G_RELEASE_MS = 20_000
await sleep(Math.max(0, G_RELEASE_MS - (Date.now() - gScrollAt)))
releaseHeld(gR)
const gSecondSettledAt = Date.now()

// THE SAMPLE WINDOW, and both of its edges are real. The pin's rows became
// eligible at about 30s and retire on the next coarse tick, so the window opens by
// about 35s; the row's own fresh dwell, clocked from the release just above, does
// not elapse until about 50s. Sampling at 42s sits between them with about seven
// seconds of margin on each side, which is more than one tick.
const G_SAMPLE_MS = 42_000
await sleep(Math.max(0, G_SAMPLE_MS - (Date.now() - gScrollAt)))

const gFresh = await sample('sample the undo feed after its second mark settled')
const gRBoxFresh = rowIn(gFresh, gR)
const gDimFresh = await dimOf('read the row dim after its second mark settled', gR)
const gFreshAge = Date.now() - gSecondSettledAt
const gSinceRead = Date.now() - gScrollAt

// THE ORTHOGONAL PIN. Rows read by the same scroll, above the same visible top,
// present nine seconds in and gone by forty-two: their dwell elapsed and a pass
// took them, on whichever build is in front of it. It reds when no pass runs at all, when the dwell never elapses, or
// when nothing on this feed was ever a candidate, none of which the assertion
// below can tell you. It stays GREEN on the broken build, where the row goes with
// them, and that is what makes it orthogonal rather than a second reading of the
// same fact.
assert(
  gPins.every((id) => idsGTicked.includes(id) && !idsIn(gFresh).includes(id)),
  `AC 20 pin: rows read alongside it retired once their own dwell elapsed, so passes are running on this list (${gPins.map((id) => `${id} present: ${idsIn(gFresh).includes(id)}`).join(', ')})`,
)

// THE ASSERTION. Three samples, and the null end state is rejected outright rather
// than compared: a retired row is in NO snapshot, and `null === null` would
// certify exactly the build this line exists to catch. The dim is read at the end
// as well, because a second mark that timed out and rolled back would also leave
// the row listed, and would prove nothing about a dwell.
//
// It goes red on the broken build at the FIRST of the three, because the stamp
// standing when the second `readAt` applied was already older than the whole
// dwell, so the row retired with no dwell served at all. The condition it breaks
// is the one the fix has to establish: an un-mark landing while its auto mark is
// IN FLIGHT leaves no stamp behind once that mark settles.
//
// The last sample is the FRESH half, and it is why the row is followed past the
// point a stale clock would have taken it: by then it has been read again for
// longer than a whole dwell, and it is still listed, because its clock restarted
// when the mark settled and not when the row was first read.
assert(
  idsGEarly.includes(gR) &&
    idsGTicked.includes(gR) &&
    idsIn(gFresh).includes(gR) &&
    Boolean(gRBoxFresh) &&
    gDimFresh === 0.6 &&
    gRBoxFresh.bottom <= 0 &&
    gSinceRead > DWELL_MS &&
    gFreshAge < DWELL_MS,
  `a row unmarked while its auto mark was in flight starts a fresh dwell when it is read again (listed after the second scroll ${idsGEarly.includes(gR)}; listed after ${Math.round(G_IDLE_MS / 1000)}s of idle passes against a ${Math.round(gStampAge / 1000)}s-old stamp ${idsGTicked.includes(gR)}; listed ${Math.round(gSinceRead / 1000)}s after it was read again, ${Math.round(gFreshAge / 1000)}s into a ${Math.round(DWELL_MS / 1000)}s fresh dwell, at content opacity ${gDimFresh})`,
)

// BLOCK H part 2. The row is read again, and the stamp that LANDED at its settle
// is now older than the whole dwell.
//
// Same shape as block G part 2, and the second auto mark is HELD for the same
// reason: left to go through, its own settle would write a fresh stamp within a
// round trip of the optimistic `readAt`, so on a build missing the delete the
// stale stamp would be overwritten before any pass could act on it and the case
// would report green against the very line it exists to cover. Held, the two
// builds differ in exactly one thing: whether a stamp is standing at all.
markPolicy.clear()
// The scroller goes back to the head of the list BEFORE the scope changes, for the
// reason block G part 2 records: the offset belongs to the container, so a scope
// change made from a deep offset renders the new feed's head rows already above
// the visible top and the first pass retires them before anything can sample them.
await setScroll('return the scroller to the head of the list before switching back', 0)
await sleep(600)
await selectFeed('scope back to the settled-stamp feed', settledFeed)
await setScroll('hold the settled-stamp feed at the head of the list', 0)
await sleep(900)

// The age of the stamp a build missing the delete is still carrying, measured from
// the settle rather than assumed from the running order. Under a whole dwell and
// nothing below can tell the two builds apart.
const hStampAge = Date.now() - hSettledAt
assert(
  hStampAge >= DWELL_MS,
  `AC 20 precondition: the stamp that landed at the settle is now older than the whole dwell (${Math.round(hStampAge / 1000)}s of ${Math.round(DWELL_MS / 1000)}s)`,
)

const hPre = await sample('sample the settled-stamp feed before its second scroll-past')
const idsHPre = idsIn(hPre)
const hPreDim = await dimOf('read the row dim before its second scroll-past', hR)
// The row survived every scope change in between, and survived as UNREAD. Each of
// those refetches returns the server's unread list, so a row still here is one the
// server reports unread, which is the un-mark having landed for real.
assert(
  idsHPre.includes(hR) && hPreDim === 1 && idsHPre.length >= 6,
  `AC 20 precondition: the un-marked row is still listed, still unread, and still at the head of the feed (listed ${idsHPre.includes(hR)}, content opacity ${hPreDim}, ${idsHPre.length} row(s) rendered)`,
)

markedIdsSeen.clear()
heldIdsSeen.clear()
markRequests = 0
const hRequestsBeforeSecond = markRequestsFor(hR)
markPolicy.set(hR, 'hold')
await scrollPastTo('scroll the un-marked row past the top a second time', 450, { resetFirst: true })
const hScrollAt = Date.now()

const hEarly = await sample('sample the settled-stamp feed immediately after the second scroll-past')
const idsHEarly = idsIn(hEarly)

// PIN 3, the second mark, on both axes: its OWN request went out and is held open.
const hSecondSeen = markedIdsSeen.has(hR)
const hSecondHeld = heldIdsSeen.has(hR)
assert(
  hSecondSeen && hSecondHeld && markRequestsFor(hR) === hRequestsBeforeSecond + 1,
  `AC 20 precondition: the row's OWN second auto mark was issued and is held open (seen ${hSecondSeen}, held ${hSecondHeld}, ${markRequestsFor(hR) - hRequestsBeforeSecond} new request(s) for it of ${markRequests} in total)`,
)
// Candidacy, the two halves the clock is not. Like its twin in block G this line is
// EXPECTED to red on a build missing the delete, and it cannot be written any other
// way: that build retires the row inside the frame the scroll triggers, so there is
// no instant at which the row is both read again and still listed to be sampled.
const hRBoxEarly = rowIn(hEarly, hR)
const hDimSecond = await dimOf('read the row dim after its second auto mark', hR)
assert(
  Boolean(hRBoxEarly) && isAbove(hEarly, hR) && hDimSecond === 0.6,
  `AC 20 precondition: the row is READ again and fully above the visible top, so only the clock can be holding it (row bottom ${hRBoxEarly ? Math.round(hRBoxEarly.bottom) : 'absent'}, content opacity ${hDimSecond})`,
)

// THE ORTHOGONAL PIN'S ROWS, chosen AFTER the scroll for the reason block G's
// negative control established: on the broken build the row retires during this
// very scroll and the compensation moves every offset under it, so a row picked
// from the pre-scroll list can end up back inside the viewport, never become a
// candidate, and red the pin ALONGSIDE its assertion. Both non-clock halves are
// required of each of them, one on the network axis and one on the position axis.
const hPins = idsHEarly.filter((id) => id !== hR && isAbove(hEarly, id) && markedIdsSeen.has(id)).slice(0, 3)
assert(
  hPins.length >= 2,
  `AC 20 precondition: rows beside it were read by the same scroll and sit above the visible top, to carry the pin (${hPins.length}: ${hPins.join(', ')})`,
)

const H_IDLE_MS = 9000
await sleep(Math.max(0, H_IDLE_MS - (Date.now() - hScrollAt)))
const hTicked = await sample('sample the settled-stamp feed after an idle retirement tick')
const idsHTicked = idsIn(hTicked)
assert(
  hPins.every((id) => idsHTicked.includes(id)),
  `AC 20 precondition: the pin's rows are still listed inside their own dwell, so their removal below can only be the dwell elapsing (${hPins.map((id) => `${id}: ${idsHTicked.includes(id)}`).join(', ')})`,
)

const H_RELEASE_MS = 20_000
await sleep(Math.max(0, H_RELEASE_MS - (Date.now() - hScrollAt)))
releaseHeld(hR)
const hSecondSettledAt = Date.now()

const H_SAMPLE_MS = 42_000
await sleep(Math.max(0, H_SAMPLE_MS - (Date.now() - hScrollAt)))

const hFresh = await sample('sample the settled-stamp feed after its second mark settled')
const idsHFresh = idsIn(hFresh)
const hRBoxFresh = rowIn(hFresh, hR)
const hDimFresh = await dimOf('read the row dim after its second mark settled', hR)
const hFreshAge = Date.now() - hSecondSettledAt
const hSinceRead = Date.now() - hScrollAt

// THE ORTHOGONAL PIN. Rows read by the same scroll, above the same visible top,
// present nine seconds in and gone by forty-two: their dwell elapsed and a pass
// took them, on whichever build is in front of it. It reds when no pass runs at
// all, when the dwell never elapses, or when nothing here was ever a candidate,
// none of which the assertion below can tell you, and it stays GREEN on the build
// missing the delete, where the row goes without them.
assert(
  hPins.every((id) => idsHTicked.includes(id) && !idsHFresh.includes(id)),
  `AC 20 pin: rows read alongside it retired once their own dwell elapsed, so passes are running on this list (${hPins.map((id) => `${id} present: ${idsHFresh.includes(id)}`).join(', ')})`,
)

// THE ASSERTION. Three samples, and the null end state is rejected outright rather
// than compared: a retired row is in NO snapshot, and `null === null` would certify
// exactly the build this line exists to catch. The dim is read at the end as well,
// because a second mark that timed out and rolled back would also leave the row
// listed and would prove nothing about a dwell.
//
// It goes red at the FIRST of the three on a build missing
// `autoReadSettledAtRef.current.delete(itemId)`, because the stamp its settle wrote
// was never cleared by the un-mark, and by the time the row was read again that
// stamp was older than the whole dwell. The condition it breaks is the second of
// the fix's two sites: an un-mark clears a stamp that has ALREADY landed, which no
// epoch can undo.
assert(
  idsHEarly.includes(hR) &&
    idsHTicked.includes(hR) &&
    idsHFresh.includes(hR) &&
    Boolean(hRBoxFresh) &&
    hDimFresh === 0.6 &&
    hRBoxFresh.bottom <= 0 &&
    hSinceRead > DWELL_MS &&
    hFreshAge < DWELL_MS,
  `a row whose settled stamp was cleared by an un-mark serves a fresh dwell when it is read again (listed after the second scroll ${idsHEarly.includes(hR)}; listed after ${Math.round(H_IDLE_MS / 1000)}s of idle passes against a ${Math.round(hStampAge / 1000)}s-old stamp ${idsHTicked.includes(hR)}; listed ${Math.round(hSinceRead / 1000)}s after it was read again, ${Math.round(hFreshAge / 1000)}s into a ${Math.round(DWELL_MS / 1000)}s fresh dwell, at content opacity ${hDimFresh})`,
)


// ── BLOCK I: #128's TOUCH PAUSE, THE HALF THAT HAS NO ORACLE ─────────────────
//
// `readerRetirement.test.ts` asserts the pause RULE exhaustively, and that rule
// is arithmetic over a count and a clock. None of it is what broke. What broke on
// the device, and what this block is the only executable coverage of, is the
// three pieces that live in `reader.tsx` and that no pure test can reach:
//
//   1. the touch listeners actually ATTACH, to a scroll container that is
//      CONDITIONALLY MOUNTED. `scrollRef.current` is null on plenty of commits
//      and holds a DETACHED node after a view swap, so the effect reconciles by
//      element identity on every commit rather than running once on `[]`. A
//      build that got that wrong has no pause at all and every unit case above
//      still passes.
//   2. the guard sits INSIDE `runRetirementPass`, so a pass that comes due while
//      a finger is down does not run.
//   3. the LIFT requests exactly one deferred pass, so a row the pause held back
//      leaves within a frame or two instead of waiting out the next tick.
//
// The repo rule is that a failure becomes a test case. #128's failure had no case
// above the pure function until this block.
//
// ⚠ WHAT IT DOES NOT PROVE, stated so a green run is not over-read. It does NOT
// reproduce #128. The defect is a WebKit compositor discarding a main-thread
// `scrollTop` write, and Chromium under Playwright does not do that. This block
// asserts the pause is WIRED, never that it is NEEDED; the evidence that it is
// needed is on the device and in `ca92e53`'s commit message.
//
// ⚠ IT DISPATCHES A CONSTRUCTED `TouchEvent` rather than driving a real finger,
// for the reason `dispatchTouch` gives. That exercises the listeners, the count
// the rule reads and the guard. It does not exercise the browser's own gesture
// recognition, which is not what broke.
//
// IT SPENDS TWO DWELLS AND SHARES NONE. Each leg needs a dwell to elapse WHILE a
// finger is held, which no other block is in a position to lend, and the two legs
// cannot share one because the first leg's lift retires its own rows.
await selectFeed('scope to the touch feed', touchFeed)
const touchIds = await feedOrder('read the touch feed order', touchFeed)
await preconditionOrExit(
  touchIds.length >= 12,
  `the touch feed has enough rows for two scroll-past batches (${touchIds.length})`,
)

// The schedule, and it is checked rather than trusted. The finger goes down
// shortly BEFORE the dwell expires and comes off shortly after the paused sample,
// so the whole held window sits inside `TOUCH_PAUSE_MAX_MS`. A schedule that did
// not fit would red this block on a build whose pause is perfect, because the
// bound would release it mid-sample.
const I_DOWN_MS = 1500
const I_HELD_MS = 6000
// The budget for the sample and the dim read that sit between the held sample
// and the end event, which are inside the held window too.
const I_PAUSED_SAMPLE_MS = 1000
await preconditionOrExit(
  I_DOWN_MS + I_HELD_MS + I_PAUSED_SAMPLE_MS < TOUCH_PAUSE_MAX_MS,
  `#128: the held window fits inside the pause bound (${I_DOWN_MS + I_HELD_MS + I_PAUSED_SAMPLE_MS}ms held against a ${TOUCH_PAUSE_MAX_MS}ms bound)`,
)
// The tick the pause has to survive to prove anything: a held window longer than
// it contains at least one pass that came due and was refused. PARSED from
// exactly one declaration, like the dwell and the pause bound at the top of this
// file, but without their guards: an unreadable file throws here, and a number that
// is not positive is not refused.
const READER_PATH = 'src/app/_frontend/reader.tsx'
const tickDecls = [...readFileSync(READER_PATH, 'utf8').matchAll(/^const RETIREMENT_TICK_MS\s*=\s*([0-9_]+)\s*$/gm)]
await preconditionOrExit(tickDecls.length === 1, `#128: RETIREMENT_TICK_MS is declared exactly once in ${READER_PATH} (found ${tickDecls.length})`)
const I_TICK_MS = Number(tickDecls[0][1].replace(/_/g, ''))
await preconditionOrExit(
  I_HELD_MS > I_TICK_MS,
  `#128: the held window outlasts a retirement tick, so at least one pass is refused inside it (${I_HELD_MS}ms held, ${I_TICK_MS}ms tick)`,
)

// How long after an end event the rows actually leave. Polled rather than slept,
// because the NUMBER is the assertion: the deferred pass is two animation frames,
// and the periodic tick is up to five seconds away. Only a sub-second answer
// distinguishes them.
const waitForGone = async (label, ids, budgetMs) => {
  const startedAt = Date.now()
  while (Date.now() - startedAt < budgetMs) {
    const snap = await sample(`${label}: poll the list`)
    const listed = idsIn(snap)
    if (ids.every((id) => !listed.includes(id))) return Date.now() - startedAt
    await sleep(120)
  }
  return null
}

// ── I, leg 1 of 2: a finger down holds the pass, and the LIFT releases it ────
{
  markedIdsSeen.clear()
  await scrollPastTo('scroll a batch of touch-feed rows past the top', 660, { resetFirst: true })
  const iScrollAt = Date.now()

  const iBefore = await sample('sample the touch feed before its dwell elapses')
  // THE CANDIDATES, and both non-clock halves of the predicate are required of
  // each: read, and fully above the visible top. A row that fails either was
  // never going to retire, and asserting that it stayed would prove nothing.
  const iRows = idsIn(iBefore).filter((id) => isAbove(iBefore, id) && markedIdsSeen.has(id))
  assert(
    iRows.length >= 2,
    `#128 precondition: rows were auto-read by the scroll and sit fully above the visible top, so only the clock and the pause hold them (${iRows.length}: ${iRows.join(', ')})`,
  )
  const iDim = await dimOf('read the touch feed row dim', iRows[0])
  assert(iDim === 0.6, `#128 precondition: those rows are READ, not merely scrolled past (content opacity ${iDim})`)

  // The finger lands just before the dwell expires, so the first pass that could
  // ever have retired these rows is already inside the pause.
  await sleep(Math.max(0, DWELL_MS - I_DOWN_MS - (Date.now() - iScrollAt)))
  const iDown = await dispatchTouch('put a finger on the scroll container', 'touchstart', 1)
  assert(
    iDown?.ok === true && iDown.touches === 1,
    `#128 precondition: a touchstart carrying one live touch point reached the scroll container (${iDown?.why ?? 'dispatched'})`,
  )

  // THE ASSERTION THE BLOCK EXISTS FOR. The dwell has elapsed and the rows are
  // still listed, across a window longer than a retirement tick.
  await sleep(Math.max(0, DWELL_MS + I_HELD_MS - (Date.now() - iScrollAt)))
  const iHeld = await sample('sample the touch feed with the finger still down')
  const idsIHeld = idsIn(iHeld)
  const iSinceRead = Date.now() - iScrollAt
  assert(
    iRows.every((id) => idsIHeld.includes(id)) && iSinceRead > DWELL_MS,
    `#128: no retirement pass runs while a finger is on the scroll container (${iSinceRead}ms since they were read, ${Math.round(DWELL_MS)}ms dwell; still listed: ${iRows.map((id) => `${id} ${idsIHeld.includes(id)}`).join(', ')})`,
  )
  // ⚠ THE PIN, and it is what stops the assertion above reading as coverage on a
  // build where nothing ever retires. The rows are proved to leave BELOW, within
  // a fraction of a second of the lift, on the same list in the same sample
  // sequence. "Still there while held" and "gone right after the lift" cannot
  // both hold for a build with no pass at all, and neither can hold for a build
  // with no pause.

  const iLifted = await dispatchTouch('lift the finger off the scroll container', 'touchend', 0)
  assert(
    iLifted?.ok === true && iLifted.touches === 0,
    `#128 precondition: a touchend leaving the glass clear reached the scroll container (${iLifted?.why ?? 'dispatched'})`,
  )
  const iGoneAfter = await waitForGone('the touch feed after the lift', iRows, 4000)
  // The BOUND is the claim. A build that removed the guard's deferred pass and
  // let the next periodic tick pick these rows up would still see them go, up to
  // five seconds later, and would pass a bare "they went" assertion.
  assert(
    iGoneAfter !== null && iGoneAfter < 1500,
    `#128: the lift requests one deferred pass, so the held rows retire within a frame or two rather than at the next tick (${iGoneAfter === null ? 'still listed after 4000ms' : `${iGoneAfter}ms after the touchend`}, ${I_TICK_MS}ms tick)`,
  )
}

// ── I, leg 2 of 2: a CANCELLED gesture releases the pause too ────────────────
//
// ⚠ THIS IS WHERE THE CANCEL RULE'S COVERAGE LIVES, and it is here rather than in
// `readerRetirement.test.ts` on purpose. That module's rule takes a touch COUNT
// and a clock and never an event type, so a cancel and a lift are the same input
// to it and a unit case for the cancel would assert one rule twice while staying
// green on a build that never listened for `touchcancel` at all. The listener is
// the thing that can break, and only a dispatched `touchcancel` tests it.
//
// It matters because `touchcancel` is the one gesture end a reader reaches
// without lifting deliberately: it is how WebKit ends a gesture it has handed
// elsewhere. A build that ignored it would strand the pause until
// `TOUCH_PAUSE_MAX_MS` expired, which is ten seconds of a list that refuses to
// retire and nothing on screen to explain it.
{
  markedIdsSeen.clear()
  await scrollPastTo('scroll a second batch of touch-feed rows past the top', 700)
  const jScrollAt = Date.now()

  const jBefore = await sample('sample the touch feed before the second dwell elapses')
  const jRows = idsIn(jBefore).filter((id) => isAbove(jBefore, id) && markedIdsSeen.has(id))
  assert(
    jRows.length >= 2,
    `#128 precondition: a second batch was auto-read by the scroll and sits fully above the visible top (${jRows.length}: ${jRows.join(', ')})`,
  )

  await sleep(Math.max(0, DWELL_MS - I_DOWN_MS - (Date.now() - jScrollAt)))
  const jDown = await dispatchTouch('put a finger on the scroll container again', 'touchstart', 1)
  assert(
    jDown?.ok === true && jDown.touches === 1,
    `#128 precondition: the second gesture's touchstart reached the scroll container (${jDown?.why ?? 'dispatched'})`,
  )

  await sleep(Math.max(0, DWELL_MS + I_HELD_MS - (Date.now() - jScrollAt)))
  const jHeld = await sample('sample the touch feed with the second finger still down')
  const idsJHeld = idsIn(jHeld)
  assert(
    jRows.every((id) => idsJHeld.includes(id)) && Date.now() - jScrollAt > DWELL_MS,
    `#128 precondition: the second batch is held by the pause exactly as the first was (${Math.round((Date.now() - jScrollAt) / 1000)}s since they were read; still listed: ${jRows.map((id) => `${id} ${idsJHeld.includes(id)}`).join(', ')})`,
  )

  const jCancelled = await dispatchTouch('cancel the gesture on the scroll container', 'touchcancel', 0)
  assert(
    jCancelled?.ok === true && jCancelled.touches === 0,
    `#128 precondition: a touchcancel leaving the glass clear reached the scroll container (${jCancelled?.why ?? 'dispatched'})`,
  )
  const jGoneAfter = await waitForGone('the touch feed after the cancel', jRows, 4000)
  assert(
    jGoneAfter !== null && jGoneAfter < 1500,
    `#128: a CANCELLED gesture releases the pause and buys its deferred pass exactly as a lift does (${jGoneAfter === null ? 'still listed after 4000ms' : `${jGoneAfter}ms after the touchcancel`})`,
  )
}


await endRun()
