// Phase 2 (UI overhaul) Step 8 gate: desktop keyboard navigation (AC 23).
// j/k move a roving selection (exposed via the list's aria-activedescendant,
// scrolling across the virtualizer window so the ARIA target stays mounted),
// o/Enter open the selected item in the sheet, m marks the selected row read in
// BOTH river and triage modes, s opens save-with-why. Shortcuts are inert while
// typing in a field, and Esc closes innermost-first (a save prompt inside the
// sheet before the sheet itself).
//
// ⚠ NO STEP IN THIS FILE MAY SEED STATE BY CLICKING A ROW ACTION BUTTON, and a
// `.catch(() => {})` around a seeding step is forbidden here. The Recently Read
// block below used both together and the failure hid for as long as it took #81
// to expose it: its hold context sets `hasTouch: true`, Playwright reports such
// a context as `hover: none` + `pointer: coarse` whatever the 1280x800 viewport
// says, and #81 removed the row action cluster on a coarse pointer. Tailwind v4
// scopes `hover:` inside `@media (hover: hover)`, so `group-hover` cannot bring
// the cluster back there and the `hover()` call could never have worked. The
// swallowed failure meant the gate reported PASS on a row it had not read.
// Pinned against b8c06f3: green before #81, six failures after. Seed with `j`
// and `m` instead, which no pointer type can take away. The full reasoning is
// at the seed itself; do not restore the click. Ownership of this file was
// assigned to the riverbed-66-row lane on 2026-09-11.
import { chromium } from 'playwright'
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
  console.error('gate-keyboard: cannot bootstrap admin')
  process.exit(1)
}

{
  const { MongoClient } = await import('mongodb')
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const stamp = Date.now()
const makeFeed = async (slug, title) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: { canonicalUrl: `gate-kbd-${stamp}-${slug}.invalid/f`, url: `https://gate-kbd-${stamp}-${slug}.invalid/f`, title },
    })
  ).json?.doc?.id
const addItems = async (feed, prefix, n) => {
  for (let i = 0; i < n; i++) {
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed,
        guidHash: `gate-kbd-${stamp}-${prefix}-${i}`,
        title: `${prefix} article ${String(i).padStart(2, '0')}`,
        url: `https://gate-kbd.invalid/${prefix}-${i}`,
        summary: `Fixture ${prefix} article ${i}.`,
        publishedAt: `2026-02-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
      },
    })
  }
}
// River feed with enough items to cross a virtualizer window; a short second feed.
const riverFeed = await makeFeed('river', 'River Outlet')
const triageFeed = await makeFeed('triage', 'Triage Outlet')
await addItems(riverFeed, 'river', 20)
await addItems(triageFeed, 'triage', 4)
assert(Boolean(riverFeed) && Boolean(triageFeed), 'admin fixture feeds + items created')
// A THIRD feed, for AC 14's two legs at the END of this file, and nothing else
// subscribes to it until then. Both halves of that are deliberate: those legs
// mark rows read, and a read taken against the river or the triage feed would
// move the index chain every assertion in between is written against.
const advanceFeed = await makeFeed('advance', 'Advance Outlet')
await addItems(advanceFeed, 'advance', 5)
assert(Boolean(advanceFeed), 'AC 14 fixture feed + items created')
// A FOURTH feed, for the edge-case block at the very end, which EXHAUSTS it.
// Its own feed for the same reason as the third, and because exhausting a feed
// any other leg reads would strand that leg with no rows.
const edgeFeed = await makeFeed('edge', 'Edge Outlet')
await addItems(edgeFeed, 'edge', 5)
assert(Boolean(edgeFeed), 'AC 13 edge-case fixture feed + items created')

// The SAME five steps as every other gate in `scripts/`, deliberately unchanged
// in shape. What is added is a bound on each one and a name for each way it can
// fail. Nothing about the flow is redesigned: a divergence here would be worse
// than the hazard, since every other gate reads this shape.
//
// ⚠ WHY THIS HELPER IS BOUNDED AT ALL. It used to poll Mailpit for 4 seconds and
// then hand `null` straight to `page.fill`, which waited Playwright's 30 second
// default for an input that had gone and threw a locator `TimeoutError` naming
// the wrong cause. It killed a real mutation run of this gate at 52 assertions
// with no summary printed, so the mutant's result was simply lost. This phase
// took the gate from ONE login per run to THREE, which is what turned a dormant
// hazard into one that fires.
//
// THE POLL BUDGET STAYS AT 4 SECONDS, and that is a conclusion rather than an
// omission. Mailpit is local, so a code that has not landed in 4 seconds is not
// slow, it was never sent. The run that actually failed proves the point: its
// code form VANISHED (the page went back to `/login`) while the code itself had
// already arrived, which no amount of extra polling reaches.
//
// ⚠ NOTE WHAT THE BUDGET DOES NOT COST, because the obvious reason for keeping
// it small is wrong. The loop below exits on the first poll that finds a code
// and sleeps ONLY when one does not, so a clean run pays at most a single
// interval whatever the budget is. Raising it is free on the happy path and paid
// only on the failure path. It stays at 4 seconds because a longer window would
// not fix the failure this helper actually saw, NOT because it would slow
// anything down.
//
// Returns whether the login landed, and never throws. Callers bail through
// `endRun` so a failure reaches the summary instead of aborting the process.
const OTP_POLL_TRIES = 10
const OTP_POLL_MS = 400
const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' }).catch(() => {})
  await page.fill('input[type="email"]', email, { timeout: 8000 }).catch(() => {})
  await page.click('button:text-is("Email me a code")', { timeout: 8000 }).catch(() => {})
  // Each step reds with the cause it actually observed. The old code collapsed
  // all four of these into one misleading locator timeout.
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
    assert(
      false,
      `otpLogin(${email}): no sign-in code arrived in Mailpit within ${OTP_POLL_TRIES * OTP_POLL_MS}ms, so there was nothing to enter`,
    )
    return false
  }
  // Named separately from the step above, because this is the one the real
  // failure hit: the code HAD arrived and the form had gone.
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

// The ONE exit path, so a login that fails mid-run still prints what the run
// found. Every `assert` above it has already reported; this is what makes those
// reports reachable instead of being lost to an aborted process.
const endRun = async () => {
  await browser.close().catch(() => {})
  if (failures > 0) {
    console.error(`gate-keyboard: ${failures} failure(s)`)
    process.exit(1)
  }
  console.log('gate-keyboard: all assertions passed')
  process.exit(0)
}

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
const page = await ctx.newPage()
// A failed login makes every assertion below meaningless, so bail to the
// summary rather than run 80 assertions against a logged-out page.
if (!(await otpLogin(page, `gate-kbd-${stamp}@riverbed.test`))) await endRun()
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: riverFeed } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: triageFeed } })

// Authoritative unread order per feed (the reader renders the same order).
const unreadItems = async () => (await ctx.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())).items
const totalUnread = async () => (await ctx.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())).totalUnread
let all = await unreadItems()
const riverIds = all.filter((i) => i.feedId === String(riverFeed)).map((i) => i.id)
// DERIVED FROM THE CHAIN'S TOP REFERENT, never chosen. The j/k chain below runs
// fifteen j presses from visible index 0, where AC 13's advance leaves the
// selection, so its highest referent is `riverIds[16]`, and a subscript of 16
// needs a length of 17. Raise this WITH the chain whenever a shift moves that
// top referent: the fixture seeds 20, so a bound left slack stays green while
// the chain it guards runs off the end of the array. That is exactly how this
// guard survived AC 13's plus-one shift, which invalidated it and reddened
// nothing.
assert(
  riverIds.length >= 17,
  `river feed has enough items for a window-boundary test: 17 needed for the chain's top referent riverIds[16] (${riverIds.length})`,
)

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await page.click(`[data-testid="feed-row"][data-feed-id="${riverFeed}"]`, { position: { x: 8, y: 8 } })
await sleep(400)

const activeDesc = () => page.$eval('[data-testid="unread-list"]', (el) => el.getAttribute('aria-activedescendant'))
// The TOLERANT read of the same thing, used by every block this phase added.
// `page.$eval` throws outright when the list is missing, which kills the run
// before it prints its failure summary, so a block that means to REPORT an
// absent list has to read it through this instead. The bare `activeDesc` is left
// in place for the assertions that predate this phase.
//
// Null is the absence value, and every consumer below rejects it explicitly.
// That pairing is the whole contract: tolerance alone converts a crash into a
// FALSE PASS, because `null === null` satisfies any "nothing moved" comparison.
const selDesc = () => activeDesc().catch(() => null)
const listRole = () => page.$eval('[data-testid="unread-list"]', (el) => el.getAttribute('role'))
const domHas = (id) => page.locator(`#reader-opt-${id}`).count().then((c) => c > 0)
const press = async (key, times = 1) => {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key)
    await sleep(90)
  }
}

assert((await listRole()) === 'grid', 'list exposes role="grid"')
assert((await activeDesc()) === null, 'no aria-activedescendant before any selection')

await page.locator('[data-testid="unread-list"]').focus()
await press('j')
assert((await activeDesc()) === `reader-opt-${riverIds[0]}`, 'j from empty selection selects the first item')
assert(
  await page.$eval(`#reader-opt-${riverIds[0]}`, (el) => el.getAttribute('aria-selected') === 'true'),
  'the selected row carries aria-selected="true"',
)

// Runs BEFORE any scroll, so River's auto-mark cannot move the count on its own.
const beforeRiver = await totalUnread()
// AC 13's START state, named. A transition assertion that never pins where the
// selection began cannot tell an advance apart from a selection that was
// already sitting on the next row, and it would certify the defect it was
// written to catch.
const selBeforeM = await activeDesc()
assert(
  selBeforeM === `reader-opt-${riverIds[0]}`,
  `AC 13 precondition: the selection sits on river index 0 before m (${selBeforeM})`,
)
await press('m')
await sleep(250)
// The advance is keyed on the row LEAVING the list, never on a mark happening,
// so the removal is the other precondition. Bounded and reported BY NAME: an
// unbounded wait throws Playwright's 30 second TimeoutError and kills the run
// before any failure summary prints.
const mRemoved = await page
  .waitForSelector(`#reader-opt-${riverIds[0]}`, { state: 'detached', timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(mRemoved, 'AC 13 precondition: the row m marked read left the list')
const afterRiver = await totalUnread()
assert(afterRiver === beforeRiver - 1, `m marks the selected river item read: unread ${beforeRiver} -> ${afterRiver}`)
// The predicate rejects the NULL end state as well as the unmoved one. A bare
// "the selection changed" passes when the selection is dropped entirely, and a
// dropped selection is the exact bug AC 13 exists to fix.
const selAfterM = await activeDesc()
assert(
  selAfterM !== null && selAfterM !== selBeforeM && selAfterM === `reader-opt-${riverIds[1]}`,
  'm on the selected row advances the selection to the next item',
)

// This block runs AFTER the count assertion above, never before it. That
// assertion's own comment names the count as what a scroll disturbs, and a
// scroll placed earlier would auto-mark rows and red a currently green
// assertion. This block also restores the list to the top before it returns,
// so the j/k chain below starts from the offset it has always started from.
//
// The MIRROR trap of a preservation assertion: "the selection did not move and
// no row left" passes trivially when the scroll auto-marked nothing at all. So
// the auto-mark firing is a precondition here, twice over, on the server count
// and on the row's own read state.
//
// Every read and every scroll below is BOUNDED AND CAUGHT, the same rule the
// AC 15 block states at length. `locator.evaluate` and `locator.boundingBox`
// both auto-wait, so an absent list or row would otherwise burn Playwright's 30
// second default and throw, killing the run before its summary. Absence lands in
// the two preconditions here instead, which reject it by name.
const riverList = page.locator('[data-testid="unread-list"]')
// Zero on absence, which can never satisfy the overflow precondition below,
// because `riverScrollTo` is at minimum 8.
const riverOverflow = await riverList.evaluate((el) => el.scrollHeight - el.clientHeight, undefined, { timeout: 8000 }).catch(() => 0)
const riverRowBox = await page
  .locator(`#reader-opt-${riverIds[1]}`)
  .boundingBox({ timeout: 8000 })
  .catch(() => null)
const riverRowH = riverRowBox ? riverRowBox.height : 0
// Two whole rows past the top edge, computed from the rendered row rather than
// hard-coded: a density or spacing change would otherwise leave the scroll short
// and red this block on a correct build.
const riverScrollTo = Math.round(riverRowH * 2) + 8
assert(
  riverRowH > 0 && riverOverflow >= riverScrollTo,
  `AC 16 precondition: the river list scrolls far enough to carry two rows past the top edge (${Math.round(riverOverflow)}px of overflow, ${riverScrollTo} needed)`,
)
const riverTopIds = [riverIds[1], riverIds[2], riverIds[3]]
const selBeforeScroll = await selDesc()
assert(
  selBeforeScroll !== null && selBeforeScroll === `reader-opt-${riverIds[1]}`,
  `AC 16 precondition: the selection sits on the first row about to be scrolled past (${selBeforeScroll})`,
)
const unreadBeforeScroll = await totalUnread()
// Settle first, then scroll in a second step. Auto-mark fires only for a row
// that WAS intersecting and then exits upward, so the observer's first callback
// has to have run. `gate-demo-reading.mjs`'s river block does the same.
await sleep(600)
await riverList.evaluate((el) => el.scrollTo({ top: 0 }), undefined, { timeout: 8000 }).catch(() => {})
await sleep(300)
await riverList.evaluate((el, top) => el.scrollTo({ top }), riverScrollTo, { timeout: 8000 }).catch(() => {})
await sleep(900)
const unreadAfterScroll = await totalUnread()
assert(
  unreadAfterScroll < unreadBeforeScroll,
  `AC 16 precondition: scrolling past rows DID auto-mark them read: unread ${unreadBeforeScroll} -> ${unreadAfterScroll}`,
)
// Back to the top before sampling, so the virtualizer has every one of those
// rows mounted again. A row recycled out of the overscan window reads as absent
// and would fake the removal this assertion exists to rule out.
// A swallowed scroll failure is safe here only because the two preconditions
// above already refused to certify anything: an absent list cannot pass the
// overflow precondition, and a scroll that never happened cannot drop the
// unread count.
await riverList.evaluate((el) => el.scrollTo({ top: 0 }), undefined, { timeout: 8000 }).catch(() => {})
await sleep(500)
const riverListedAfter = await page.$$eval('[data-testid="unread-item"]', (els) => els.map((el) => el.getAttribute('data-item-id')))
const riverRowsKept = riverTopIds.every((id) => riverListedAfter.includes(id))
// A row auto-read stays in place, DIMMED, which its toggle reports by flipping
// to `mark-unread`. Sampled seconds after the mark and therefore far inside the
// 30 second retirement dwell, so a later phase's retirement cannot reach it.
const riverDimmedInPlace = await page.locator('[data-testid="unread-item"] [data-testid="mark-unread"]').count()
assert(riverDimmedInPlace >= 1, `AC 16 precondition: an auto-read row is still rendered and reads as read (${riverDimmedInPlace})`)
const selAfterScroll = await selDesc()
// `!== null` for the same reason AC 15 needs it. Two nulls satisfy the equality
// half, and `riverRowsKept` guarding the other half is INCIDENTAL protection:
// it happens to be false when the list is gone. Leaning on that coupling is the
// reasoning that produced the AC 15 false pass, so the null is refused outright.
assert(
  selAfterScroll !== null && selAfterScroll === selBeforeScroll && riverRowsKept,
  'river: scrolling past rows auto-marks them read but moves neither the selection nor the rows',
)

// THE CHAIN'S ORIGIN, and every number below is derived from it. The early m
// removed riverIds[0] and AC 13's advance landed the selection on riverIds[1],
// so the list is riverIds[1..19] and the selection starts on VISIBLE index 0.
// The AC 16 scroll above auto-marked two rows, which removes nothing, so it
// moved neither the list nor the selection.
//
// Every index NAMED in these messages is the riverIds subscript, because that is
// what the predicates compare against. Visible index k is riverIds[k + 1].
await press('j', 15) // visible index 15, which is riverIds[16]
assert((await activeDesc()) === `reader-opt-${riverIds[16]}`, 'j crosses the virtualizer window (selection at index 16)')
assert(await domHas(riverIds[16]), 'the newly-selected off-window row is mounted (scrolled into the window, index 16)')
await press('k')
assert((await activeDesc()) === `reader-opt-${riverIds[15]}`, 'k moves the selection back up (index 15)')

// The prev/next clause of AC 4.
await press('ArrowRight')
assert((await activeDesc()) === `reader-opt-${riverIds[16]}`, 'ArrowRight moves the selection to the next item (index 16)')
await press('ArrowLeft', 2)
assert((await activeDesc()) === `reader-opt-${riverIds[14]}`, 'ArrowLeft moves the selection to the previous item (index 14)')

// with the sheet open, ArrowRight/ArrowLeft load the next/prev article INTO it.
await press('o')
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
assert(
  (await page.locator('[data-testid="article-sheet"]').getAttribute('data-item-id')) === riverIds[14],
  'the open sheet shows the selected article (index 14)',
)
await press('ArrowRight')
await sleep(300)
assert(
  (await page.locator('[data-testid="article-sheet"]').getAttribute('data-item-id')) === riverIds[15],
  'ArrowRight in the open sheet advances to the next article (index 15)',
)
await press('ArrowLeft')
await sleep(300)
assert(
  (await page.locator('[data-testid="article-sheet"]').getAttribute('data-item-id')) === riverIds[14],
  'ArrowLeft in the open sheet goes back to the previous article (index 14)',
)
await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
assert((await activeDesc()) === `reader-opt-${riverIds[14]}`, 'closing the sheet leaves the selection where the arrows left it (index 14)')

await press('o')
const sheetOpenedByO = await page
  .waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
  .then(() => true)
  .catch(() => false)
assert(sheetOpenedByO, 'o opens the selected item in the sheet')
await page.keyboard.press('Escape')
const sheetClosedByEsc = await page
  .waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
  .then(() => true)
  .catch(() => false)
assert(sheetClosedByEsc, 'Esc closes the sheet')

await press('o')
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
await press('s')
const sheetSavePromptOpened = await page
  .waitForSelector('[data-testid="article-sheet"] [data-testid="save-prompt"]', { state: 'visible' })
  .then(() => true)
  .catch(() => false)
assert(sheetSavePromptOpened, 's saves the open article: the save-with-why prompt opens inside the sheet')
assert(
  await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'why-input'),
  's focuses the why-input in the sheet (not the Back pill), so you can type immediately',
)
await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid="article-sheet"] [data-testid="save-prompt"]', { state: 'detached' })
assert(await page.locator('[data-testid="article-sheet"]').isVisible(), 'first Esc closes the prompt, the sheet stays open')
await page.keyboard.press('Escape')
const sheetClosedBySecondEsc = await page
  .waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
  .then(() => true)
  .catch(() => false)
assert(sheetClosedBySecondEsc, 'a second Esc closes the sheet')

const selBeforeS = await activeDesc()
await press('s')
await page.waitForSelector('[data-testid="save-prompt"]', { state: 'visible' })
assert(
  await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'why-input'),
  's focuses the why-input in the list too',
)
const why = page.locator('[data-testid="save-prompt"] [data-testid="why-input"]')
await why.click()
await why.type('jkms', { delay: 40 })
assert((await why.inputValue()) === 'jkms', 's opens the why field and it captures typed nav keys')
assert((await activeDesc()) === selBeforeS, 'typing nav keys into the why field does not move the selection')
await why.press('ArrowRight')
await why.press('ArrowLeft')
assert((await activeDesc()) === selBeforeS, 'arrow keys pressed inside the why field do NOT move the selection (input guard)')
await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid="save-prompt"]', { state: 'detached' })
assert((await activeDesc()) === selBeforeS, 'Esc closes the list save prompt, selection intact')

await page.click(`[data-testid="feed-row"][data-feed-id="${triageFeed}"]`, { position: { x: 8, y: 8 } })
await sleep(300)
// The mode is the reader's own setting and not the feed's, so it is switched
// here for this one press and switched back after it.
const modePressed = (mode) => page.getAttribute(`[data-testid="mode-${mode}"]`, 'aria-pressed')
await page.click('[data-testid="mode-triage"]')
await sleep(300)
assert((await modePressed('triage')) === 'true', 'the reader is in Triage for the second m press')
await page.locator('[data-testid="unread-list"]').focus()
await press('j')
const beforeTriage = await totalUnread()
await press('m')
await sleep(250)
const afterTriage = await totalUnread()
assert(afterTriage === beforeTriage - 1, `m marks the selected triage item read: unread ${beforeTriage} -> ${afterTriage}`)
await page.click('[data-testid="mode-river"]')
await sleep(300)
assert((await modePressed('river')) === 'true', 'the reader is back in River for the rest of the run')
await page.locator('[data-testid="unread-list"]').focus()

await press('j') // select a (still unread) triage row
// ensure a fresh unread selection exists
await press('o')
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
await page.locator('[data-testid="article-sheet"] [data-testid="save"]').click()
await page.waitForSelector('[data-testid="article-sheet"] [data-testid="save-prompt"]', { state: 'visible' })
await page.keyboard.press('Escape')
await sleep(200)
assert(
  (await page.locator('[data-testid="article-sheet"]').count()) === 1 &&
    (await page.locator('[data-testid="article-sheet"] [data-testid="save-prompt"]').count()) === 0,
  'first Esc closes only the sheet save prompt; the sheet stays open (innermost-first)',
)
await page.keyboard.press('Escape')
const sheetClosedAfterPrompt = await page
  .waitForSelector('[data-testid="article-sheet"]', { state: 'detached' })
  .then(() => true)
  .catch(() => false)
assert(sheetClosedAfterPrompt, 'second Esc closes the sheet')

// Placed at the END of the file, on its own feed, subscribed only now. Every
// index-keyed assertion above has already run, so a read taken here can shift
// nothing. The click and the keyboard reach ONE rule: both remove the row in
// the final `else` of `mark`'s `apply`, which is where the advance hooks.
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: advanceFeed } })
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
const advFeedShown = await page
  .waitForSelector(`[data-testid="feed-row"][data-feed-id="${advanceFeed}"]`, { timeout: 10000 })
  .then(() => true)
  .catch(() => false)
assert(advFeedShown, 'AC 14 precondition: the Mark read fixture feed appears in the sidebar')
await page.click(`[data-testid="feed-row"][data-feed-id="${advanceFeed}"]`, { position: { x: 8, y: 8 } })
await sleep(400)
const advRowsShown = await page
  .waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
  .then(() => true)
  .catch(() => false)
assert(advRowsShown, 'AC 14 precondition: the Mark read fixture feed renders its rows')
// Read in DOM order, which IS the scoped order the selection walks.
const advIds = await page.$$eval('[data-testid="unread-item"]', (els) => els.map((el) => el.getAttribute('data-item-id')))
assert(advIds.length >= 3, `AC 14 precondition: the fixture feed has rows to advance across (${advIds.length})`)
// Bounded and caught, like every read this phase adds. `focus` auto-waits, so an
// absent list would burn 30 seconds and throw here rather than red below.
await page.locator('[data-testid="unread-list"]').focus({ timeout: 8000 }).catch(() => {})
await press('j')
const selBeforeClick = await selDesc()
assert(
  selBeforeClick !== null && selBeforeClick === `reader-opt-${advIds[0]}`,
  `AC 14 precondition: the selection sits on the first row before the click (${selBeforeClick})`,
)
// Hover FIRST. The row actions sit in a `pointer-events-none` overlay until
// `group-hover`, so a bare click hit-tests through to the summary paragraph
// underneath and never reaches the button. `gate-card-click.mjs` and
// `gate-demo-reading.mjs` both hover for the same reason.
const advRow = page.locator(`[data-testid="unread-item"][data-item-id="${advIds[0]}"]`)
// Bounded and caught rather than asserted on, because the click precondition
// immediately below is already the honest reporter for this: a hover that never
// landed leaves the button unreachable, and that assertion says exactly that, by
// name. Asserting the hover as well would add an assertion that can only ever
// red alongside one that already exists.
await advRow.hover({ timeout: 8000 }).catch(() => {})
// Bounded, and reported by name. An unbounded click on a control that stopped
// being reachable throws Playwright's TimeoutError and takes the whole run down
// before the failure summary prints.
const clickLanded = await advRow
  .locator('[data-testid="mark-read"]')
  .click({ timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(clickLanded, 'AC 14 precondition: the row exposes a clickable Mark read control')
const clickRemoved = await page
  .waitForSelector(`#reader-opt-${advIds[0]}`, { state: 'detached', timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(clickRemoved, 'AC 14 precondition: the clicked row left the list')
const selAfterClick = await selDesc()
assert(
  selAfterClick !== null && selAfterClick !== selBeforeClick && selAfterClick === `reader-opt-${advIds[1]}`,
  'the Mark read button advances the selection to the next item',
)

// The reader-side twin of `gate-demo-reading.mjs`'s
// 'AC 13: marking read from the sheet keeps the pager anchored'. That one proves
// the DEMO's copy of the sheet, and the reader is what this phase changes, so
// the reader needs its own. Both must pass.
//
// It rides this block's own feed rather than the sheet assertions further up,
// for the same reason the click leg does: the row set and the selection are
// known exactly here, and nothing it does can reach the index chain those
// assertions depend on.
//
// A PRESERVATION assertion passes trivially when the action never happened, so
// the mark landing is a precondition rather than an afterthought. Without it
// this block stays green on a build where m inside the sheet does nothing.
//
// ⚠ EVERY READ BELOW TOLERATES AN ABSENT SHEET, AND BOUNDING THE WAIT IS NOT
// ENOUGH ON ITS OWN. A bounded `waitForSelector` that reds by name is undone by
// the very next line reading the same missing element unbounded: Playwright
// waits its 30 second default and throws an uncaught `TimeoutError`, which kills
// the process before the run prints its failure summary. That crash-instead-of-
// report shape cost two mutation runs roughly a fifth of this gate, the swipe
// leg included, and it is the reason a precondition that REPORTS a missing
// element has to be followed by reads that SURVIVE it.
await press('o')
const sheetShown = await page
  .waitForSelector('[data-testid="article-sheet"]', { state: 'visible', timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(sheetShown, 'AC 15 precondition: o opens the sheet on the advanced-to row')
// Bounded AND caught, so an absent sheet yields null and the run walks on to the
// swipe leg. `locator.getAttribute` auto-waits, so without both halves this is
// the 30 second throw described above.
const sheetItemId = () =>
  page
    .locator('[data-testid="article-sheet"]')
    .getAttribute('data-item-id', { timeout: 8000 })
    .catch(() => null)
// `selDesc` beside `activeDesc` up top is the tolerant list read, for the same
// reason: `page.$eval` throws rather than waits when the list is missing, which
// is a different error and the same fatal outcome.
const sheetIdBefore = await sheetItemId()
const selBeforeSheetMark = await selDesc()
assert(
  sheetIdBefore === advIds[1] && selBeforeSheetMark === `reader-opt-${advIds[1]}`,
  `AC 15 precondition: the sheet and the selection both start on the advanced-to row (${sheetIdBefore})`,
)
const unreadBeforeSheetMark = await totalUnread()
await press('m')
await sleep(700)
const unreadAfterSheetMark = await totalUnread()
assert(
  unreadAfterSheetMark === unreadBeforeSheetMark - 1,
  `AC 15 precondition: the sheet mark actually landed: unread ${unreadBeforeSheetMark} -> ${unreadAfterSheetMark}`,
)
// The positive half of AC 15's mechanism: the row is DEFERRED through
// `pendingSheetRemovalRef`, so it is still listed. Nothing left the list, which
// is precisely why nothing may move.
assert(
  (await page.locator(`[data-testid="unread-item"][data-item-id="${advIds[1]}"]`).count()) === 1,
  'AC 15 precondition: the marked row is deferred in place, not removed',
)
const sheetIdAfter = await sheetItemId()
const selAfterSheetMark = await selDesc()
// The two `!== null` clauses are what stop the tolerance above from buying a
// FALSE PASS. Once an absent sheet and an absent list read as null instead of
// throwing, `null === null` satisfies both equality halves, and a preservation
// assertion would certify "nothing moved" on a build where the sheet closed
// outright. Absence must red here, not pass quietly.
assert(
  sheetIdAfter !== null &&
    selAfterSheetMark !== null &&
    sheetIdAfter === sheetIdBefore &&
    selAfterSheetMark === selBeforeSheetMark,
  'a mark from inside the open sheet keeps the sheet on its article and does not move the selection',
)
await page.keyboard.press('Escape')
await page
  .waitForSelector('[data-testid="article-sheet"]', { state: 'detached', timeout: 8000 })
  .then(() => true)
  .catch(() => false)

// Its OWN phone-sized hasTouch context, following `swipeCommit` in
// `gate-swipe-feedback.mjs`. The shared 1280x800 context has no touch and cannot
// drive the gesture, and re-pointing it is NOT the alternative: the eight
// index-keyed assertions above depend on that viewport's virtualizer window, so
// changing it would rewrite their meaning without rewriting their names.
//
// A second user, so the fixture feed's rows are unread again here. Read state is
// per user, which is what lets one feed serve both legs.
{
  const touchCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  })
  const tp = await touchCtx.newPage()
  if (!(await otpLogin(tp, `gate-kbd-swipe-${stamp}@riverbed.test`))) await endRun()
  await touchCtx.request.post(`${BASE}/api/subscriptions`, { data: { feed: advanceFeed } })
  await tp.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  const swipeRowsShown = await tp
    .waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  assert(swipeRowsShown, 'AC 14 precondition: the swipe fixture feed renders its rows on a phone viewport')
  const swipeIds = await tp.$$eval('[data-testid="unread-item"]', (els) => els.map((el) => el.getAttribute('data-item-id')))
  assert(swipeIds.length >= 3, `AC 14 precondition: the phone list has rows to advance across (${swipeIds.length})`)

  // `selDesc`'s twin for this context, and NULL is the absence value here too.
  // It used to catch to a `'no-unread-list'` sentinel, which worked only because
  // the predicate below happened to compare against a real id. One absence value
  // across the phase means one rule to check consumers against, so this now
  // matches `selDesc` and both consumers reject null explicitly.
  const activeDescTouch = () =>
    tp.$eval('[data-testid="unread-list"]', (el) => el.getAttribute('aria-activedescendant')).catch(() => null)
  // The keydown listener is on `document`, so the phone context establishes a
  // real selection the same way the desktop one does.
  //
  // ⚠ THIS BLOCK SWIPES THE ROW IT JUST SELECTED, so it does NOT prove that the
  // selection follows the REMOVED row rather than the SELECTED one. It cannot:
  // the two coincide here by construction, and a helper keyed on `selectedId`
  // would pass every assertion below. The earlier wording claimed the opposite
  // on the two lines above this very `press('j')`, which is worse than no
  // comment, because it tells the next reader the claim is already covered.
  //
  // The block that genuinely separates them is the edge-case feed at the end of
  // this file, which marks a row the cursor is nowhere near. What THIS block
  // proves is narrower and still worth having: the swipe path advances at all,
  // and it advances from `finishExit` rather than from `mark`'s `apply`.
  await tp.keyboard.press('j')
  await sleep(200)
  const selBeforeSwipe = await activeDescTouch()
  assert(
    selBeforeSwipe !== null && selBeforeSwipe === `reader-opt-${swipeIds[0]}`,
    `AC 14 precondition: the selection sits on the first row before the swipe (${selBeforeSwipe})`,
  )

  const cdpTouch = await touchCtx.newCDPSession(tp)
  // Returns whether it actually DISPATCHED. `locator.boundingBox` auto-waits, so
  // an absent row would otherwise burn 30 seconds and throw, and a row that is
  // present but unrendered returns null and throws a TypeError on `box.y`. Both
  // become a false return, which the precondition below refuses by name.
  const swipeCommit = async (locator) => {
    const box = await locator.boundingBox({ timeout: 8000 }).catch(() => null)
    if (!box) return false
    const y = Math.round(box.y + box.height / 2)
    const fromX = Math.round(box.x + box.width) - 40
    const toX = fromX - 140
    await cdpTouch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y }] })
    for (let i = 1; i <= 4; i++) {
      await cdpTouch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: Math.round(fromX + ((toX - fromX) * i) / 4), y }],
      })
    }
    await cdpTouch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    return true
  }
  const swipeDispatched = await swipeCommit(tp.locator(`[data-testid="unread-item"][data-item-id="${swipeIds[0]}"]`))

  // WAITS ON `finishExit`, NEVER ON THE MUTATION. `mark`'s `apply` touches no
  // list at all for a swipe-committed read: the row keeps its slot and keeps
  // sliding until BOTH writers are in, the slide finishing and the mark
  // settling ok, and `finishExit` is the only thing that then filters it out.
  // The row leaving the DOM is therefore the observable proof that `finishExit`
  // RAN, and it is the same tick the advance happens on. Sampling when the mark
  // request resolves would red against a correct implementation, so it would
  // prove nothing under the mutation test either.
  const swipeRemoved = await tp
    .waitForSelector(`#reader-opt-${swipeIds[0]}`, { state: 'detached', timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  // BOTH halves, because a gesture that never dispatched also leaves the row in
  // place, and reporting that as "finishExit did not run" would name the wrong
  // cause. The old wording could only describe the second half, so it is the
  // wording that changes rather than the tolerance being left to imply it.
  assert(
    swipeDispatched && swipeRemoved,
    'AC 14 precondition: the swipe committed and finishExit removed the swiped row',
  )
  const selAfterSwipe = await activeDescTouch()
  assert(
    selAfterSwipe !== null && selAfterSwipe !== selBeforeSwipe && selAfterSwipe === `reader-opt-${swipeIds[1]}`,
    'a committed leftward swipe advances the selection to the next item',
  )
  await touchCtx.close()
}

// On a fourth feed, subscribed only now, because this block EXHAUSTS it.
//
// Exhausting is the whole point. Every other leg in this gate removes index 0 of
// a list with rows to spare, so `list[idx + 1]` always answers and neither the
// predecessor fallback nor the clear-on-empty branch ever executes. Both could
// be deleted outright with all other assertions still green, which is the same
// as saying they were untested.
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: edgeFeed } })
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
const edgeFeedShown = await page
  .waitForSelector(`[data-testid="feed-row"][data-feed-id="${edgeFeed}"]`, { timeout: 10000 })
  .then(() => true)
  .catch(() => false)
assert(edgeFeedShown, 'AC 13 precondition: the edge-case fixture feed appears in the sidebar')
await page.click(`[data-testid="feed-row"][data-feed-id="${edgeFeed}"]`, { position: { x: 8, y: 8 } })
await sleep(400)
const edgeRowsShown = await page
  .waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
  .then(() => true)
  .catch(() => false)
assert(edgeRowsShown, 'AC 13 precondition: the edge-case fixture feed renders its rows')
const edgeRowIds = () => page.$$eval('[data-testid="unread-item"]', (els) => els.map((el) => el.getAttribute('data-item-id')))
const edgeIds = await edgeRowIds()
assert(edgeIds.length === 5, `AC 13 precondition: the edge-case feed has exactly five rows to exhaust (${edgeIds.length})`)
// Hover then click, bounded and caught, the same shape the AC 14 button leg uses
// and for the same reason: the row actions sit under a `pointer-events-none`
// overlay until `group-hover`.
const markRowByButton = async (id) => {
  const row = page.locator(`[data-testid="unread-item"][data-item-id="${id}"]`)
  await row.hover({ timeout: 8000 }).catch(() => {})
  return await row
    .locator('[data-testid="mark-read"]')
    .click({ timeout: 8000 })
    .then(() => true)
    .catch(() => false)
}

// The spec moves the selection to the successor of the REMOVED row, and the plan
// forbids a "only advance if the marked row was selected" guard. Every other leg
// in this gate selects the row it then marks, so every one of them stays green
// against a helper keyed on `selectedId` instead of on the removed id. This is
// the only place the two are separated: the cursor sits on index 0 while the
// click lands on index 2, so the three candidate answers are all distinct.
await page.locator('[data-testid="unread-list"]').focus({ timeout: 8000 }).catch(() => {})
await press('j')
const selBeforeFar = await selDesc()
assert(
  selBeforeFar !== null && selBeforeFar === `reader-opt-${edgeIds[0]}`,
  `AC 14 precondition: the cursor sits on index 0, far from the row about to be marked (${selBeforeFar})`,
)
const farMarked = await markRowByButton(edgeIds[2])
assert(farMarked, 'AC 14 precondition: the unselected row exposes a clickable Mark read control')
const farRemoved = await page
  .waitForSelector(`#reader-opt-${edgeIds[2]}`, { state: 'detached', timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(farRemoved, 'AC 14 precondition: the unselected row left the list')
const selAfterFar = await selDesc()
// Rejects all three wrong answers by name: null (the selection dropped),
// unchanged (no advance), and `edgeIds[1]` (the successor of the SELECTED row,
// which is what a selection-keyed helper would pick).
assert(
  selAfterFar !== null && selAfterFar !== selBeforeFar && selAfterFar === `reader-opt-${edgeIds[3]}`,
  "a mark on a row that is NOT selected moves the selection to the REMOVED row's successor",
)

// The list is [0,1,3,4] now and the cursor is on 3, so one j puts it on the last
// row. A mark there has no successor to advance to, which is the only way the
// predecessor fallback is ever reached.
await press('j')
const rowsBeforeLast = await edgeRowIds()
const selBeforeLast = await selDesc()
assert(
  selBeforeLast === `reader-opt-${edgeIds[4]}` && rowsBeforeLast[rowsBeforeLast.length - 1] === edgeIds[4],
  `AC 13 precondition: the cursor sits on the LAST row, which has no successor (${selBeforeLast})`,
)
await press('m')
const lastRemoved = await page
  .waitForSelector(`#reader-opt-${edgeIds[4]}`, { state: 'detached', timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(lastRemoved, 'AC 13 precondition: the last row left the list')
const selAfterLast = await selDesc()
assert(
  selAfterLast !== null && selAfterLast === `reader-opt-${edgeIds[3]}`,
  'the new last item selects its predecessor',
)

// Three more marks empty the feed. Each is a last-row mark, so the cursor walks
// backwards down the list until there is nothing left to hand it to.
await press('m')
await sleep(400)
await press('m')
await sleep(400)
const rowsBeforeEmpty = await edgeRowIds()
const selBeforeEmpty = await selDesc()
assert(
  rowsBeforeEmpty.length === 1 && selBeforeEmpty === `reader-opt-${edgeIds[0]}`,
  `AC 13 precondition: exactly one row is left and the cursor is on it (${rowsBeforeEmpty.length} rows, ${selBeforeEmpty})`,
)
await press('m')
const emptied = await page
  .waitForSelector('[data-testid="unread-item"]', { state: 'detached', timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(emptied, 'AC 13 precondition: the only remaining row left and the list is empty')
// `unread-list` UNMOUNTS on an empty scope, because `reader.tsx` renders an
// `EmptyState` instead, so the cleared selection cannot be read where it
// happened. Re-scope to a feed that still has rows and read it there.
//
// That detour is what makes this falsifiable rather than a restatement of the
// list being gone. NOTHING resets `selectedId` on a scope change (its only three
// writers are `navigateSheet`, `selectAt` and the advance itself), and
// `aria-activedescendant` is rendered from `selectedId` WITHOUT checking that
// the id is in the list. So a selection left stale paints the removed row's id
// onto the river list, while a cleared one leaves the attribute absent.
await page.click(`[data-testid="feed-row"][data-feed-id="${riverFeed}"]`, { position: { x: 8, y: 8 } })
await sleep(500)
const riverBackShown = await page
  .waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
  .then(() => true)
  .catch(() => false)
assert(riverBackShown, 'AC 13 precondition: a scope with rows is on screen again, so the selection is readable')
// A DISTINGUISHABLE sentinel rather than `selDesc`'s null, because null is the
// answer under test here. A missing list must not read as a cleared selection.
const selAfterEmpty = await page
  .$eval('[data-testid="unread-list"]', (el) => el.getAttribute('aria-activedescendant'))
  .catch(() => 'unread-list-missing')
assert(selAfterEmpty === null, `an emptied list clears the selection (${selAfterEmpty})`)

// `selectedId` is ONE piece of state serving TWO lists: `onKey` walks `history`
// in this view and `visibleItems` everywhere else. `finishExit` runs a round
// trip after the gesture, so it can fire while Recently Read is on screen and
// write an UNREAD row's id into the selection, blanking the history highlight.
//
// Reaching that window needs the mark HELD, which is the harness
// `gate-optimistic-mark.mjs` established: hold every `**/app-items/mark` open
// and release on command. Until release, `decideExit` answers `'wait'`, so the
// row is still listed and the exit record is still live.
//
// DESKTOP-SIZED but `hasTouch`, deliberately. The swipe is the only path that
// reaches `finishExit`, so touch is required, while the phone viewport puts the
// Recently Read nav behind a drawer. A fresh context takes both without
// re-pointing any context above.
{
  // ⚠ `serviceWorkers: 'block'` IS LOAD-BEARING, NOT HYGIENE. The reader
  // registers a pass-through worker that re-issues POSTs from its own thread,
  // which defeats `page.route` entirely: the mark is never intercepted, never
  // held, and `finishExit` removes the row long before this block reaches
  // Recently Read. The first run of this leg failed exactly that way.
  // `gate-swipe-feedback.mjs`'s AC 10 block blocks the worker for the same
  // reason.
  const holdCtx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    hasTouch: true,
    serviceWorkers: 'block',
  })
  const hp = await holdCtx.newPage()
  let holdMarks = false
  const heldMarks = []
  const releaseMarks = () => {
    for (const resolve of heldMarks.splice(0)) resolve()
  }
  await hp.route('**/app-items/mark', async (route) => {
    if (!holdMarks) return route.continue()
    await new Promise((resolve) => heldMarks.push(resolve))
    return route.continue()
  })
  if (!(await otpLogin(hp, `gate-kbd-hold-${stamp}@riverbed.test`))) await endRun()
  await holdCtx.request.post(`${BASE}/api/subscriptions`, { data: { feed: edgeFeed } })
  await hp.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  const holdRowsShown = await hp
    .waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  assert(holdRowsShown, 'A1 precondition: the hold-context feed renders its rows')
  const holdRowIds = () => hp.$$eval('[data-testid="unread-item"]', (els) => els.map((el) => el.getAttribute('data-item-id')))

  // Recently Read needs a row to select, so read one the ordinary way first,
  // with the route still passing marks straight through.
  //
  // ⚠ SEEDED WITH THE KEYBOARD, NOT WITH THE ROW'S Mark read BUTTON (#81). This
  // used to `hover()` the row and click `[data-testid="mark-read"]`, wrapped in a
  // `.catch(() => {})` that swallowed the failure when it stopped working. Two
  // things make that path unreachable in THIS context, and they compound:
  //
  //   - this context is `hasTouch: true` (deliberately: the swipe below is the
  //     only path that reaches `finishExit`), and Playwright reports such a
  //     context as `hover: none` + `pointer: coarse`, so the browser considers
  //     it a touch device whatever the 1280x800 viewport says;
  //   - #81 removed the row action cluster on a coarse pointer, and Tailwind v4
  //     scopes `hover:` inside `@media (hover: hover)`, so `group-hover` cannot
  //     bring it back where `hover: none` matches. Calling `hover()` first does
  //     not help: the rule is not in the cascade at all.
  //
  // That is the product behaving as #81 intends, not a defect. The seed just has
  // to stop asking for a control that a touch device is no longer given. `j`
  // selects the first row and `m` marks it read, which this gate uses everywhere
  // else and which no pointer type can take away.
  const seedIds = await holdRowIds()
  await hp.locator('[data-testid="unread-list"]').focus()
  await hp.keyboard.press('j')
  await sleep(150)
  await hp.keyboard.press('m')
  const seedRead = await hp
    .waitForSelector(`#reader-opt-${seedIds[0]}`, { state: 'detached', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  assert(seedRead, 'A1 precondition: one row is read already, so Recently Read has something to select')

  // From here every mark hangs.
  holdMarks = true
  const unreadIds = await holdRowIds()
  const swipedId = unreadIds[0]
  // The id the advance WOULD steal the selection with. Named, so the assertion
  // can reject it by name rather than merely noticing a change.
  const wouldStealId = unreadIds[1]
  const cdpHold = await holdCtx.newCDPSession(hp)
  const swipeRow = hp.locator(`[data-testid="unread-item"][data-item-id="${swipedId}"]`)
  const swipeBox = await swipeRow.boundingBox({ timeout: 8000 }).catch(() => null)
  assert(Boolean(swipeBox), 'A1 precondition: the row to swipe is measurable')
  if (swipeBox) {
    const y = Math.round(swipeBox.y + swipeBox.height / 2)
    const fromX = Math.round(swipeBox.x + swipeBox.width) - 40
    const toX = fromX - 140
    await cdpHold.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y }] })
    for (let i = 1; i <= 4; i++) {
      await cdpHold.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: Math.round(fromX + ((toX - fromX) * i) / 4), y }],
      })
    }
    await cdpHold.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  // Long enough for the slide to finish (transitionend, or the SWIPE_SETTLE_MS
  // fallback timer) while the mark is still hanging. That is the exact state
  // `decideExit` answers `'wait'` for.
  await sleep(700)
  assert(
    (await hp.locator(`[data-testid="unread-item"][data-item-id="${swipedId}"]`).count()) === 1,
    'A1 precondition: the exit window is OPEN, so the swiped row is still listed and finishExit has not removed it',
  )

  // Bounded and reported by name, like every other click this phase added. A
  // renamed testid would otherwise wait Playwright's 30 second default and throw,
  // killing the run before its summary.
  const wentToHistory = await hp
    .click('[data-testid="nav-recently-read"]', { timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  assert(wentToHistory, 'A1 precondition: the Recently Read nav is reachable')
  await sleep(600)
  const historyShown = await hp
    .waitForSelector('[data-testid="history-item"]', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  assert(historyShown, 'A1 precondition: Recently Read is on screen with a row in it')
  // Exactly ONE, and asserting it turns a silent surprise into a named failure.
  // If the hold ever stops working, the swiped row's mark reaches the server and
  // Recently Read gains a second row, which would quietly change what `j`
  // selects below. That is the shape the first run of this leg took.
  const historyCount = await hp.locator('[data-testid="history-item"]').count()
  assert(
    historyCount === 1,
    `A1 precondition: Recently Read holds ONLY the seeded row, so the swipe's mark is still held (${historyCount} rows)`,
  )
  // The history view marks its selection with `aria-selected` on the row, not
  // with `aria-activedescendant` on the container, so read the selected row's id
  // directly. Null means NO history row is selected, which is the symptom.
  const historySelected = () =>
    hp
      .$$eval('[data-testid="history-item"]', (els) =>
        (els.find((el) => el.getAttribute('aria-selected') === 'true') ?? null)?.getAttribute('data-item-id') ?? null,
      )
      .catch(() => null)
  await hp.keyboard.press('j')
  await sleep(250)
  const historySel = await historySelected()
  assert(
    historySel !== null && historySel === seedIds[0],
    `A1 precondition: j established a selection on the Recently Read row (${historySel})`,
  )

  // Release. The mark lands, `markReadWithUndoInner` settles the exit record ok,
  // and `finishExit` finally reaches its `decision === 'remove'` branch, with
  // Recently Read on screen.
  //
  // The wait is CAUSAL rather than hopeful: it watches for the mark's own
  // response instead of guessing at a duration, so the sample below sits after
  // the round trip rather than after a number that happened to be big enough on
  // this machine. A miss falls through to the short settle and is caught by the
  // removal precondition further down, which reds by name.
  const markResponded = hp.waitForResponse((r) => r.url().includes('/app-items/mark'), { timeout: 15000 }).catch(() => null)
  releaseMarks()
  await markResponded
  await sleep(600)
  const historySelAfter = await historySelected()
  assert(
    historySelAfter !== null && historySelAfter === seedIds[0],
    `a swipe settling while Recently Read is open leaves the history selection alone (${historySelAfter})`,
  )
  // The stronger half, and the one that names the unread id. Going back to the
  // unread list exposes `selectedId` RAW: `aria-activedescendant` renders from
  // it without checking the id is in the list, so an advance that fired would
  // paint the unread successor's id here. The guard leaves the history row's id
  // in place, which belongs to no row in this list and is exactly right.
  const wentToAll = await hp
    .click('[data-testid="feed-row-all"]', { timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  assert(wentToAll, 'A1 precondition: the All scope is reachable, so the raw selection is readable again')
  await sleep(600)
  // ⚠ THE ACTION PIN, and without it this whole block is two preservation
  // assertions with nothing proving their action happened. An advance that never
  // fired and a guard that suppressed one are the SAME observation, so both
  // assertions pass identically under the mutant unless something establishes
  // that `finishExit` reached its `'remove'` branch.
  //
  // The row leaving the unread list is that proof, by exactly the argument the
  // swipe leg above already uses: `mark`'s `apply` touches no list at all for a
  // swipe-committed read, so this filter runs in `finishExit` and nowhere else.
  //
  // It reds by name for every way the block can go vacuous, not just a slow
  // machine: a hold that broke after the two preconditions above, a settle that
  // never completed, and the sharp one, a future `ReaderRow` cleanup that drops
  // the exit record when the view switch unmounts the row. That last case would
  // otherwise leave this block permanently green and permanently meaningless.
  const swipeReallyRemoved = (await hp.locator(`[data-testid="unread-item"][data-item-id="${swipedId}"]`).count()) === 0
  assert(
    swipeReallyRemoved,
    'A1 precondition: finishExit DID reach its remove branch while Recently Read was open, so the two assertions in this block describe a swipe that really settled',
  )
  const rawSel = await hp
    .$eval('[data-testid="unread-list"]', (el) => el.getAttribute('aria-activedescendant'))
    .catch(() => 'unread-list-missing')
  assert(
    rawSel !== null && rawSel !== `reader-opt-${wouldStealId}` && rawSel === `reader-opt-${seedIds[0]}`,
    `a settling swipe never writes an unread id into a history selection (${rawSel})`,
  )
  await holdCtx.close()
}

await endRun()
