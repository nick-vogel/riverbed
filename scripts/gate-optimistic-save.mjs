// Optimistic save gate — phase 2 of the optimistic-mutations epic.
//
//   Case A (AC 11) — the prompt closes and the item reaches its terminal state
//                    BEFORE the response, on both removal branches.
//   Case B (AC 12) — a failed save restores the row, surfaces, and CANNOT
//                    clobber a second item's open prompt or its typed draft.
//   Case C (AC 13) — the fallback-template warning survives the prompt's close.
//   Case D (AC 14) — `save_created` fires only past a confirmed success.
//   Case E (AC 15) — the Outbox badge counts the in-flight save without a
//                    synthetic row, and never dips.
//
// The oracle throughout is ORDERING, not timing: `/app-save` is held open and
// every "before the response" assertion runs while the request is still in
// flight. That matters more here than for mark, because `/app-save` runs a live
// article extraction and its real latency is seconds — a wall-clock assertion
// could not tell optimistic behavior from a fast server.
//
// ⚠ `serviceWorkers: 'block'` IS LOAD-BEARING. `public/sw.js` is a pass-through
// registered by the reader (`reader.tsx:1869`) and it re-issues every request
// from its own thread INCLUDING POSTs, which silently defeats `page.route`.
// Without the block the delay never applies and this gate goes green against
// unfixed server-first code.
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
  console.error('gate-optimistic-save: cannot bootstrap admin')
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
const PREFIX = `gate-optimistic-save-${stamp}`

const feedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `${PREFIX}.invalid/f`, url: `https://${PREFIX}.invalid/f`, title: 'Optimistic Save Outlet' },
  })
).json?.doc?.id

// Sixteen items — TEN are consumed by the cases below and the slack is
// deliberate. Provisioning exactly the number consumed meant one extra case, or
// one case taking an extra row, left `.first()` returning null; the `assert`
// only RECORDS that, so execution fell into `openPrompt(null, …)` and died on a
// 30s Playwright timeout with no summary line and no fixture cleanup.
//
// Each case consumes one or two and none may assume fixture order
// matches render order — the list is sorted newest-first, so targets are always
// resolved from what is actually on screen.
const ITEM_COUNT = 16
const itemIds = []
for (let i = 0; i < ITEM_COUNT; i++) {
  const id = (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedId,
        guidHash: `${PREFIX}-${i}`,
        title: `Savable Article ${i}`,
        url: `https://${PREFIX}.invalid/a${i}`,
        summary: 'A fixture article for the optimistic save gate.',
        publishedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
      },
    })
  ).json?.doc?.id
  itemIds.push(id)
}
precondition(Boolean(feedId) && itemIds.every(Boolean), `admin fixture feed + ${ITEM_COUNT} items created`)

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

// ⚠ EVERYTHING BELOW RUNS INSIDE try/finally, and that is not tidiness.
//
// An unguarded Playwright call THROWS on a missing element, which ends the run
// with no `FAIL` line, no summary and — worse — no `cleanupFixtures`, leaving
// this run's feeds, items and user behind for the next run to trip over. A
// crashed gate also reads as a PASS to anything grepping the output for
// failures, which is the worst shape a gate defect can have. Both of those
// happened during this phase. A crash is now a recorded failure with cleanup.
try {
  const rowFor = (id) => page.locator(`[data-testid="unread-item"][data-item-id="${id}"]`)
  const feedCount = async () => {
    const el = page.locator(`[data-testid="feed-row"][data-feed-id="${feedId}"] [data-testid="feed-unread-count"]`)
    return Number((await el.textContent())?.trim())
  }

  // Holds every `/app-save` POST open until it is released, so each "before the
  // response" assertion has a real window. Every held request keeps its OWN
  // resolver and `release` frees all of them: a single reassigned variable only
  // ever freed the last one, which is invisible while a case drives one save at a
  // time and wrong the moment two are in flight — exactly Case B's shape. That
  // bug was written up on the mark gate; it is not re-learned here.
  const held = []
  let saveRequests = 0
  const saveBodies = []
  const release = (decision) => {
    for (const resolve of held.splice(0)) resolve(decision)
  }
  await page.route('**/app-save', async (route) => {
    saveRequests += 1
    try {
      saveBodies.push(JSON.parse(route.request().postData() ?? '{}'))
    } catch {
      saveBodies.push(null)
    }
    const gate = new Promise((resolve) => {
      held.push(resolve)
    })
    const decision = await gate
    if (decision === 'abort') return route.abort('failed')
    if (decision === '500') {
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'boom' }) })
    }
    if (decision === 'fallback') {
      // A successful save that fell back to the default capture template. Stubbed
      // rather than driven through a genuinely broken template, because AC 13 is
      // about WHERE the warning renders once the prompt has already closed, not
      // about the template engine — `gate-save.mjs` already covers the real
      // fallback end to end.
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          state: { readAt: new Date().toISOString() },
          save: { id: `stub-save-${Date.now()}`, usedFallbackTemplate: true },
        }),
      })
    }
    return route.continue()
  })

  // Every OpenPanel beacon in the context, for Case D's runtime half. Registered
  // on the CONTEXT, not the page, so nothing can slip a beacon past it. Fulfilled
  // with a session so the SDK treats each as delivered and never retries — a retry
  // would inflate the counts an exact-count assertion depends on. Same shape as
  // `scripts/gate-analytics.mjs`'s `captureBeacons`.
  const beacons = []
  await ctx.route(
    (url) => url.pathname.endsWith('/track'),
    async (route) => {
      let body = null
      try {
        body = route.request().postDataJSON()
      } catch {
        /* an unparseable beacon is still recorded, with a null name */
      }
      beacons.push({ name: body?.payload?.name ?? null })
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ deviceId: 'gate-device', sessionId: 'gate-session' }),
      })
    },
  )
  const beaconsSince = (from, name) => beacons.slice(from).filter((e) => e.name === name).length

  const openReader = async () => {
    await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
    await page.click(`[data-testid="feed-row"][data-feed-id="${feedId}"]`, { position: { x: 8, y: 8 } })
    await sleep(500)
  }
  await openReader()

  // Opens the save prompt on a list row and types a why-line, WITHOUT confirming.
  //
  // ⚠ The HOVER is required, not decoration. The reader reveals per-row actions on
  // hover (the Feedly/Gmail pattern), so until the pointer is on the row its
  // summary paragraph sits over the save button and the click TIMES OUT. An
  // unguarded Playwright click throws rather than failing, which ends the run and
  // leaves every assertion below unexercised while the output still reads as a
  // list of passes. Same note as `scripts/gate-save.mjs:235`.
  const openPrompt = async (itemId, why) => {
    // A falsy id here means the case ahead of this one consumed the row it
    // expected. Returning false makes that a recorded failure; hovering
    // `[data-item-id="null"]` makes it a 30-second timeout that THROWS and takes
    // the run down with no summary and no cleanup.
    if (!itemId) {
      assert(false, 'openPrompt: no target row id — an earlier case consumed more rows than expected')
      return false
    }
    await rowFor(itemId).hover()
    await rowFor(itemId).locator('[data-testid="save"]').click()
    await rowFor(itemId).locator('[data-testid="why-input"]').waitFor({ timeout: 5000 })
    await rowFor(itemId).locator('[data-testid="why-input"]').fill(why)
    return true
  }

  // CASE A1 — AC 11, the immediate-removal path. A list row save with no sheet
  // open. Prompt close, row removal and the count are all observable here.
  const countBefore = await feedCount()
  assert(countBefore === ITEM_COUNT, `sidebar unread count starts at ${ITEM_COUNT} (saw ${countBefore})`)

  // Resolved from what is on screen, never from a fixture index.
  const targetA = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  assert(Boolean(targetA) && (await rowFor(targetA).count()) === 1, 'Case A1: a target row is present')
  if (!targetA) {
    // THROWN, not `process.exit`. `process.exit` terminates immediately and
    // `finally` blocks do not run — so this was the one path left that skipped
    // the cleanup the wrapper exists for, and by here the feed, sixteen items
    // and the gate user already exist.
    throw new Error('no unread row to drive case A1')
  }

  await openPrompt(targetA, 'Case A1 why-line.')
  saveRequests = 0
  await rowFor(targetA).locator('[data-testid="confirm-save"]').click()
  // A frame for the optimistic apply, nowhere near a round trip: the route is
  // still held, so nothing has been answered.
  await sleep(250)

  assert(saveRequests === 1, `AC 11: the save request was issued and is still open (${saveRequests} in flight)`)
  // ⚠ NO prompt-close assertion on THIS branch, deliberately, and its absence is
  // the finding rather than an omission. The prompt renders INSIDE the row, and
  // this branch removes the row before the response — so `save-prompt` count 0
  // holds whether the prompt closed or was carried off with its container. The
  // first version of this gate asserted it here and the step-1 mutation check
  // proved it vacuous: with the prompt close moved to after the response, this
  // assertion still passed and only Case A2's failed. A green assertion is not
  // evidence until a mutant has failed it. Case A2 keeps the row, so it is the
  // one that can carry this claim, and it does.
  assert((await rowFor(targetA).count()) === 0, 'AC 11: the row left the unread list BEFORE the response')
  const countDuringA = await feedCount()
  assert(countDuringA === countBefore - 1, `AC 11: the sidebar count decremented BEFORE the response (${countBefore} -> ${countDuringA})`)

  release('continue')
  await sleep(900)
  assert((await rowFor(targetA).count()) === 0, 'the row stays gone once the response lands')
  assert((await feedCount()) === countBefore - 1, 'the count stays decremented once the response lands')

  // CASE A2 — AC 11, the DEFERRED branch. With the item's own sheet open, the row
  // STAYS (dimmed) and the removal defers to the next article change / close.
  // This is the positive assertion that existing semantics did not regress.
  await openReader()
  const targetB = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  assert(Boolean(targetB) && targetB !== targetA, 'Case A2: a fresh target row is present')

  await rowFor(targetB).locator('[data-testid="open-item"]').click()
  await page.waitForSelector('[data-testid="article-sheet"]', { timeout: 5000 })
  await sleep(400)

  const countBeforeB = await feedCount()
  const sheet = page.locator('[data-testid="article-sheet"]')
  await sheet.locator('[data-testid="save"]').click()
  await sheet.locator('[data-testid="why-input"]').waitFor({ timeout: 5000 })
  await sheet.locator('[data-testid="why-input"]').fill('Case A2 why-line, from the open sheet.')
  saveRequests = 0
  await sheet.locator('[data-testid="confirm-save"]').click()
  await sleep(250)

  assert(saveRequests === 1, 'AC 11 (deferred): the save request is open')
  assert((await page.locator('[data-testid="save-prompt"]').count()) === 0, 'AC 11 (deferred): the prompt closed BEFORE the response')
  assert((await rowFor(targetB).count()) === 1, 'AC 11 (deferred): the row STAYS in the list while its own sheet is open')
  // COMPUTED opacity, not the class string: the read-row dim moved off
  // `[data-swipe-surface]` onto its content on 2026-08-06, and a class check
  // would have gone quietly green-then-wrong.
  const dimmedB = await rowFor(targetB)
    .locator('[data-swipe-surface] [role="gridcell"]')
    .first()
    .evaluate((el) => Number(getComputedStyle(el).opacity))
  // Exact value, not `< 1`: the class check this replaced pinned `opacity-60`,
  // and a bare `< 1` would accept `opacity-95` as dimmed.
  assert(dimmedB === 0.6, `AC 11 (deferred): the row is dimmed BEFORE the response (content opacity ${dimmedB}, expected 0.6)`)
  const countDuringB = await feedCount()
  assert(countDuringB === countBeforeB - 1, `AC 11 (deferred): the count decremented BEFORE the response (${countBeforeB} -> ${countDuringB})`)

  release('continue')
  await sleep(900)
  // The deferred removal lands on the next article change / close.
  await page.keyboard.press('Escape')
  await sleep(800)
  assert((await rowFor(targetB).count()) === 0, 'AC 11 (deferred): the row leaves on the next article change, as before')

  // CASE B — AC 12, and the second-prompt case IS the point of it. A save for
  // item A fails while a prompt for item B is open with text typed into it.
  // `savingItemId`, `whyDraft` and `saveError` are single-valued, so a failure
  // surface that wrote any of them — or that reopened the prompt — would clobber
  // a draft belonging to a different item.
  await openReader()
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-sonner-toast]')) el.remove()
  })

  const rowIds = await page.locator('[data-testid="unread-item"]').evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-item-id')),
  )
  const itemA = rowIds[0]
  const itemB = rowIds[1]
  assert(Boolean(itemA) && Boolean(itemB) && itemA !== itemB, 'Case B: two distinct target rows are present')

  const WHY_A = 'Case B why-line for item A, which must survive the failure.'
  const WHY_B = 'Case B draft for item B, still being typed.'

  const countBeforeFail = await feedCount()
  const rowsBeforeFail = await page.locator('[data-testid="unread-item"]').count()

  // A is confirmed and its request is held.
  await openPrompt(itemA, WHY_A)
  saveRequests = 0
  saveBodies.length = 0
  await rowFor(itemA).locator('[data-testid="confirm-save"]').click()
  await sleep(250)
  assert(saveRequests === 1, 'Case B: item A\'s save is in flight')
  assert((await rowFor(itemA).count()) === 0, 'Case B: item A left the list optimistically, as AC 11 requires')

  // B's prompt is opened and typed into WHILE A is still in flight. This is the
  // state the failure has to land on top of without disturbing.
  await openPrompt(itemB, WHY_B)
  assert((await rowFor(itemB).locator('[data-testid="save-prompt"]').count()) === 1, 'Case B: item B\'s prompt is open before the failure lands')

  release('500')
  await sleep(900)

  // 1. The row is restored and the count is back.
  assert((await rowFor(itemA).count()) === 1, 'AC 12 (1): item A\'s row is restored to the unread list')
  assert(
    (await page.locator('[data-testid="unread-item"]').count()) === rowsBeforeFail,
    'AC 12 (1): the list is back to its original length — restored, not duplicated',
  )
  const countAfterFail = await feedCount()
  assert(countAfterFail === countBeforeFail, `AC 12 (1): the feed count is back (${countBeforeFail} -> ${countAfterFail})`)

  // 2. The failure is surfaced.
  const saveErrorToast = page.locator('[data-sonner-toast][data-type="error"]')
  assert((await saveErrorToast.count()) >= 1, 'AC 12 (2): an error toast is showing — a failed save never fails silently')

  // 3. Item B's prompt and its typed draft are untouched. This is the assertion
  //    the whole toast-instead-of-reopened-prompt decision exists to satisfy.
  assert((await rowFor(itemB).locator('[data-testid="save-prompt"]').count()) === 1, 'AC 12 (3): item B\'s prompt is STILL OPEN after item A\'s save failed')
  // Resolved through count() first: an unguarded inputValue() on a detached
  // element THROWS, which ends the run with no FAIL line and no cleanup — so
  // reverting the very fix this assertion tests would read as a pass to anything
  // grepping the output. Same guard as Case C's textContent read.
  const whyInputB = rowFor(itemB).locator('[data-testid="why-input"]')
  const draftB = (await whyInputB.count()) > 0 ? await whyInputB.inputValue() : '<prompt gone>'
  assert(draftB === WHY_B, `AC 12 (3): item B's typed draft is untouched (saw "${draftB}")`)
  assert(
    (await rowFor(itemB).locator('[data-testid="save-error"]').count()) === 0,
    'AC 12 (3): item A\'s failure did not write its error into item B\'s prompt',
  )
  // And no prompt reopened for A, which would have had to clobber B's.
  assert((await page.locator('[data-testid="save-prompt"]').count()) === 1, 'AC 12 (3): exactly one prompt is open — A\'s did not reopen')

  // 4. Retry re-sends item A's ORIGINAL why-line. Asserted on the intercepted
  //    request body, not on the UI: the UI cannot distinguish a correct retry
  //    from one that re-sent whatever `whyDraft` happens to hold now — which at
  //    this moment is item B's draft, so a naive implementation would send that.
  saveRequests = 0
  saveBodies.length = 0
  await saveErrorToast.first().locator('button:text-is("Retry")').click()
  await sleep(400)
  assert(saveRequests === 1, 'AC 12 (4): Retry issued exactly one new save request')
  const retryBody = saveBodies[0]
  assert(retryBody?.itemId === itemA, `AC 12 (4): the retry targets item A (${retryBody?.itemId})`)
  assert(retryBody?.why === WHY_A, `AC 12 (4): the retry carries item A's ORIGINAL why-line (saw "${retryBody?.why}")`)

  release('continue')
  await sleep(1000)
  assert((await rowFor(itemA).count()) === 0, 'AC 12 (4): item A reaches its terminal state once the retry succeeds')
  assert((await feedCount()) === countBeforeFail - 1, 'AC 12 (4): the count decremented once, on the successful retry')
  // B's draft survived the retry too — the retry runs the same mutation, so if it
  // wrote the prompt state this is where that would show.
  const whyInputB2 = rowFor(itemB).locator('[data-testid="why-input"]')
  assert(
    ((await whyInputB2.count()) > 0 ? await whyInputB2.inputValue() : '<prompt gone>') === WHY_B,
    'AC 12 (4): item B\'s draft is still untouched after the retry succeeded',
  )

  // CASE C — AC 13. The fallback-template warning is response-derived, and by the
  // time it arrives AC 11 has already closed the prompt. So it has to render on a
  // surface that OUTLIVES the prompt — the failure mode being a warning wired to
  // the prompt's own body, which would now never be seen.
  await openReader()
  const itemC = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  assert(Boolean(itemC), 'Case C: a target row is present')

  assert(
    (await page.locator('[data-testid="template-fallback-warning"]').count()) === 0,
    'Case C: no fallback warning is showing before the save (the assertion below is not pre-satisfied)',
  )

  await openPrompt(itemC, 'Case C why-line, for the fallback warning.')
  saveRequests = 0
  await rowFor(itemC).locator('[data-testid="confirm-save"]').click()
  await sleep(250)
  // The prompt is already gone at this point — that is the precondition that
  // makes this case mean anything.
  assert((await page.locator('[data-testid="save-prompt"]').count()) === 0, 'Case C: the prompt closed before the response, so the warning cannot render inside it')

  release('fallback')
  await sleep(900)
  const fallbackWarning = page.locator('[data-testid="template-fallback-warning"]')
  assert(await fallbackWarning.isVisible().catch(() => false), 'AC 13: the fallback-template warning reaches the user AFTER the prompt has closed')
  // Resolved through `count()` first and defaulted, never read straight off the
  // locator. An unguarded `textContent()` on a missing element THROWS, which ends
  // the run with no FAIL line printed — so the crash reads as a pass to anything
  // grepping the output. Found by this case's own mutation check, which crashed
  // here instead of reporting.
  const warningText = (await fallbackWarning.count()) > 0 ? ((await fallbackWarning.textContent()) ?? '') : ''
  assert(/Settings/i.test(warningText) && /template/i.test(warningText), `AC 13: the warning keeps its Settings pointer (saw "${warningText.trim().slice(0, 90)}")`)

  // CASE D — AC 14. `save_created` fires ONLY past a confirmed success: never at
  // optimistic-apply time, never on failure.
  //
  // TWO HALVES, and the runtime one is the one that matters.
  //
  // ⚠ An earlier version of this case did the STRUCTURAL half only, on the stated
  // premise that `op()` is `disabled: !clientId` so nothing is ever posted in dev
  // and a network assertion would be vacuous. **That premise was false.** `.env`
  // sets a non-empty `VITE_OPENPANEL_CLIENT_ID`, so beacons ARE posted, and
  // `scripts/gate-analytics.mjs` does not merely parse — it intercepts them and
  // asserts exact counts, including `save_created` on a reader save. Declining the
  // runtime check left AC 14's whole "never on a failure" clause with no oracle,
  // because no reading of the source can say which beacons a run produced.
  //
  // Structural half: the call exists in exactly one place. Runtime half: a
  // confirmed save fires exactly one `save_created`, a forced 500 fires NONE, and
  // neither fires at apply time.
  const readerSource = await import('node:fs/promises').then((fs) => fs.readFile('src/app/_frontend/reader.tsx', 'utf8'))
  // These two indexes are this gate cutting its own subject out of the file, so a
  // boundary that has moved aborts the run rather than letting whatever slice is
  // left be scored. See `scripts/lib/precondition.mjs`.
  const runSaveStart = readerSource.indexOf('const runSave = async (')
  precondition(runSaveStart !== -1, '`runSave` was located in reader.tsx')
  // `autoMarkRead` is the next top-level declaration after `runSave`'s body.
  const runSaveEnd = readerSource.indexOf('const autoMarkRead = (', runSaveStart)
  precondition(runSaveEnd > runSaveStart, 'the end of `runSave` was located')
  const runSaveBody = readerSource.slice(runSaveStart, runSaveEnd)

  // ⚠ A DELIBERATE STRUCTURAL CHECK, kept as one under RVBD #106. The runtime half
  // below counts the beacons ONE save produces, so it states "this path fires it
  // once". It is silent about a SECOND call site on a path this gate never walks,
  // and that site would double-count the event in production while every runtime
  // assertion here stayed green. Counting the call sites is the only instrument
  // for a path that is not exercised, so this one reads source on purpose.
  const trackOccurrences = readerSource.split("op()?.track('save_created')").length - 1
  assert(trackOccurrences === 1, `AC 14: 'save_created' is tracked from exactly one place in reader.tsx (${trackOccurrences})`)

  // ⚠ WHERE THE CALL SITS IS NOT CHECKED, AND DOES NOT NEED TO BE (RVBD #106).
  // AC 14's rule is "past the confirmed-success guard, never on a failure, never
  // at apply time", and every way of breaking it turns a runtime assertion below
  // red: firing at dispatch turns "NO `save_created` at optimistic-apply time"
  // red, firing from `apply`, `rollback` or `onError` turns "a FAILED save fires
  // zero save_created" red on the forced 500, and firing nowhere turns "a
  // confirmed save fires EXACTLY one save_created" red. All three hold whatever
  // the source looks like, including through a refactor that keeps the bytes in
  // the same order and changes when the call runs.
  //
  // The one thing a runtime count cannot see is a SECOND call site on a path this
  // gate never walks, and the assertion above holds exactly that. With one site
  // in the file, observing that site IS observing the rule.
  //
  // The same goes for "reader.tsx never fires `demo_save`": the success branch
  // below counts that beacon and requires zero of them.

  // --- AC 16, structural. The unit test CANNOT reach this. ---
  //
  // `optimisticMutation.test.ts` proves the arithmetic of a simulated stale read;
  // it injects `readPriorState` and never touches `reader.tsx`, so reverting the
  // real call site to `stateById[itemId]` leaves all 44 unit tests green. The
  // repo's own doctrine says as much (`reader/mutationKeys.ts`, on
  // `markCountDelta`: "A test that drives
  // a fake counter through the helper does NOT prove the closure is gone"). This
  // is the assertion that does.
  assert(
    runSaveBody.includes('stateByIdRef.current[itemId]'),
    'AC 16: `runSave` reads the prior read state from the LIVE ref mirror, not from a render closure',
  )
  // Comment lines stripped first: `runSave`'s own comment NAMES the bug
  // ("the old code read `stateById[itemId]` inside an async body"), so matching
  // raw source would fail against correct code and force the next author to
  // delete the explanation to make the gate pass.
  const runSaveCode = runSaveBody
    .split('\n')
    .filter((l) => !l.trim().startsWith('//'))
    .join('\n')
  assert(
    !/\bstateById\[itemId\]/.test(runSaveCode),
    'AC 16: `runSave` never indexes the render closure `stateById[itemId]` — that read is the bug itself',
  )
  // B1 and B3 need no source-shape assertion here, because both are driven end
  // to end further down this same file: Case F2 clicks Retry with NO sheet open
  // and requires the immediate branch, which is B1, and Case G confirms a second
  // save while the first is in flight and requires zero new requests plus a
  // surfaced refusal, which is B3. A runtime half survives a rename.

  // --- Case D, RUNTIME half. This is the part that can actually fail. ---
  await openReader()
  const itemD1 = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  assert(Boolean(itemD1), 'Case D: a target row is present for the success branch')

  // Success branch: exactly one `save_created`, and never `demo_save`.
  const fromSuccess = beacons.length
  await openPrompt(itemD1, 'Case D why-line, confirmed branch.')
  await rowFor(itemD1).locator('[data-testid="confirm-save"]').click()
  await sleep(250)
  assert(beaconsSince(fromSuccess, 'save_created') === 0, 'AC 14: NO `save_created` at optimistic-apply time — the request is still open')
  release('continue')
  for (let i = 0; i < 60 && beaconsSince(fromSuccess, 'save_created') < 1; i++) await sleep(100)
  await sleep(1200)
  assert(
    beaconsSince(fromSuccess, 'save_created') === 1,
    `AC 14: a confirmed save fires EXACTLY one save_created (got ${beaconsSince(fromSuccess, 'save_created')})`,
  )
  assert(beaconsSince(fromSuccess, 'demo_save') === 0, "AC 14: the reader never fires 'demo_save'")

  // Failure branch: none at all. This is the clause the structural half cannot
  // reach, and the reason the runtime half exists.
  await openReader()
  const itemD2 = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  assert(Boolean(itemD2) && itemD2 !== itemD1, 'Case D: a fresh target row is present for the failure branch')
  const fromFailure = beacons.length
  await openPrompt(itemD2, 'Case D why-line, failed branch.')
  await rowFor(itemD2).locator('[data-testid="confirm-save"]').click()
  await sleep(250)
  release('500')
  await sleep(2000)
  assert(
    beaconsSince(fromFailure, 'save_created') === 0,
    `AC 14: a FAILED save fires zero save_created (got ${beaconsSince(fromFailure, 'save_created')})`,
  )
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-sonner-toast]')) el.remove()
  })

  // CASE E — AC 15. The Outbox badge counts the in-flight save WITHOUT a
  // synthetic row in `outbox`, and never dips on the way to the reconciled count.
  // A second route, so assertion 5 can hold an outbox refetch open ACROSS a save
  // response. It parks one NOMINATED invocation and lets every other one through,
  // which is what makes the interleaving deterministic — a script racing the real
  // 4-second interval on wall-clock time is the shape that goes flaky.
  // ⚠ Parks by ARRIVAL ORDER FROM NOW, not by an absolute invocation index.
  // The index form counted inside the route handler while the test reset the
  // counter from outside, so a request the page had already dispatched could be
  // renumbered into or out of the park — which is precisely the timing slip that
  // would turn assertion 3 back into the decorative version it started as. Here
  // `parkNext` is a countdown the test arms immediately before the actions it
  // cares about, so nothing in flight can be misnumbered.
  let outboxFetches = 0
  let parkNext = 0
  const parkedOutbox = new Map()
  await page.route('**/app-reader/outbox', async (route) => {
    const n = (outboxFetches += 1)
    if (parkNext > 0) {
      parkNext -= 1
      // Fetch the CURRENT server state now, then hand it back only when the test
      // releases it — so this response carries the data it saw at DISPATCH time
      // however late it settles.
      const fresh = await route.fetch()
      const body = await fresh.text()
      await new Promise((resolve) => {
        parkedOutbox.set(n, resolve)
      })
      return route.fulfill({ status: 200, contentType: 'application/json', body })
    }
    return route.continue()
  })

  await openReader()
  const badge = page.locator('[data-testid="outbox-pending-count"]')
  const badgeCount = async () => ((await badge.count()) === 0 ? 0 : Number((await badge.textContent())?.trim() || '0'))

  const itemE = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  assert(Boolean(itemE), 'Case E: a target row is present')
  const badgeBefore = await badgeCount()

  await openPrompt(itemE, 'Case E why-line, for the outbox badge.')
  saveRequests = 0
  await rowFor(itemE).locator('[data-testid="confirm-save"]').click()
  await sleep(300)

  // 1. The badge counts the save before its response lands.
  assert(saveRequests === 1, 'Case E: the save request is still open')
  const badgeDuring = await badgeCount()
  assert(badgeDuring === badgeBefore + 1, `AC 15 (1): the badge incremented BEFORE the response (${badgeBefore} -> ${badgeDuring})`)

  // 2. And no row was faked into the list to do it.
  await page.click('[data-testid="nav-outbox"]')
  await page.waitForSelector('[data-testid="outbox-list"]', { timeout: 5000 })
  await sleep(400)
  const rowsDuring = await page.locator('[data-testid="outbox-list"] [data-testid="outbox-item"]').count()
  assert(rowsDuring === badgeBefore, `AC 15 (2): the outbox list renders NO extra row while the save is in flight (${rowsDuring} rows, badge was ${badgeBefore})`)

  // 3. The badge never DECREASES between the confirm and the reconciled count.
  //
  //    ⚠ THE SAVE'S OWN REFETCH IS PARKED FOR THIS, and without that this
  //    assertion is decorative. The first version simply sampled every 100ms
  //    across the release and the step-4 mutation check (clear the entry at
  //    response time instead of on the refetch) DID NOT KILL IT: against a local
  //    dev server the refetch settles within a few milliseconds of the response,
  //    so `outbox.length` rose again before the next sample and the dip was never
  //    observed. Parking the refetch turns the window from a race into a state
  //    the test controls.
  //
  //    Back on the unread view first: the 4-second poll only runs while the Outbox
  //    view is open, and an unpredictable extra fetch would make the parked
  //    invocation number a guess.
  //
  //    ⚠ Navigated INSIDE the SPA, never `page.goto`. A real navigation cancels
  //    the in-flight `/app-save` POST this case depends on, so the save never
  //    lands, the outbox never gains its row, and assertions 4 and 5 fail for a
  //    reason that has nothing to do with the badge. Cost a full run to find.
  await page.click('[data-testid="feed-row-all"]')
  await sleep(500)
  outboxFetches = 0
  parkedOutbox.clear()
  parkNext = 1

  const badgeBeforeRelease3 = await badgeCount()
  release('continue')
  // The save's own `void loadOutbox()` is now parked, so the badge is frozen in
  // exactly the window a response-time clear would show up in.
  for (let i = 0; i < 60 && !parkedOutbox.has(1); i++) await sleep(100)
  assert(parkedOutbox.has(1), "Case E (3): the save's own refetch is parked, so the post-response window is observable")

  const samples = []
  for (let i = 0; i < 12; i++) {
    samples.push(await badgeCount())
    await sleep(100)
  }
  assert(
    samples.every((v) => v >= badgeBeforeRelease3),
    `AC 15 (3): the badge never decreased between the response and the refetch that reconciles it (${samples.join(',')}, floor ${badgeBeforeRelease3})`,
  )

  // Guarded: `assert` only RECORDS a failure, so without this the line below
  // would call `undefined()` on any missed park and take the whole run down as a
  // TypeError instead of reporting one failed assertion.
  if (parkedOutbox.has(1)) parkedOutbox.get(1)()
  await sleep(1000)
  parkNext = 0

  // 4. And it does not double-count once the poll has had a chance to run: the
  //    in-flight entry must be gone by now, with the real row counted in its
  //    place. Hold the Outbox view open past a full 4-second cycle.
  await page.click('[data-testid="nav-outbox"]')
  await page.waitForSelector('[data-testid="outbox-list"]', { timeout: 5000 })
  await sleep(4800)
  const badgeReconciled = await badgeCount()
  assert(
    badgeReconciled === badgeBefore + 1,
    `AC 15 (4): the reconciled badge counts the save exactly once after a poll cycle (${badgeReconciled}, expected ${badgeBefore + 1})`,
  )
  const rowsAfter = await page.locator('[data-testid="outbox-list"] [data-testid="outbox-item"]').count()
  assert(rowsAfter === badgeBefore + 1, `AC 15 (4): the save is counted as a REAL outbox row now, not as an in-flight entry (${rowsAfter} rows)`)

  // 5. A refetch that SPANS the response must not clear the entry.
  //
  //    Two refetches are parked, and BOTH are needed to isolate the rule:
  //
  //      #2 — a POLL dispatched while the save is still in flight. It carries
  //           outbox state from before the save existed server-side, and it is the
  //           one the dispatched-after rule must refuse.
  //      #3 — the save's OWN `void loadOutbox()`, dispatched just after the
  //           response. This one is entitled to clear the entry.
  //
  //    Without parking #3 the case proves nothing: #3 settles first, legitimately
  //    clears the entry, and by the time the stale #2 lands there is nothing left
  //    for it to wrongly clear. Releasing #2 FIRST is what puts the question.
  //
  //    The ordering constraint that shapes the rest: the 4-second poll only runs
  //    while the Outbox VIEW is open, but the save is confirmed from the unread
  //    list. So the save is confirmed first and left in flight, then the view
  //    changes to Outbox to start the poll.
  await openReader()
  const itemF = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  assert(Boolean(itemF) && itemF !== itemE, 'Case E (5): a fresh target row is present')

  const badgeBefore5 = await badgeCount()
  await openPrompt(itemF, 'Case E assertion 5 why-line.')
  saveRequests = 0
  await rowFor(itemF).locator('[data-testid="confirm-save"]').click()
  await sleep(300)
  assert(saveRequests === 1, 'Case E (5): the save is in flight before any refetch is parked')

  // Open the Outbox view FIRST and let its view-change load settle unparked, THEN
  // arm the countdown for the next two: the poll, and the save's own refetch.
  // Arming before the click would park the view-change load instead, which is the
  // renumbering hazard the arrival-order form exists to remove.
  outboxFetches = 0
  parkedOutbox.clear()
  await page.click('[data-testid="nav-outbox"]')
  await page.waitForSelector('[data-testid="outbox-list"]', { timeout: 5000 })
  await sleep(800)
  parkNext = 2
  for (let i = 0; i < 90 && !parkedOutbox.has(outboxFetches); i++) await sleep(100)
  const stalePark = outboxFetches
  const savePark = stalePark + 1
  assert(parkedOutbox.has(stalePark), 'Case E (5): a poll refetch was dispatched WHILE the save was still in flight, and is parked')

  const badgeBeforeRelease = await badgeCount()
  release('continue')
  // Wait for the save's own refetch to be dispatched and parked too.
  for (let i = 0; i < 60 && !parkedOutbox.has(savePark); i++) await sleep(100)
  assert(parkedOutbox.has(savePark), "Case E (5): the save's own refetch was dispatched after the response, and is parked")

  // Release the STALE one first. It was dispatched before the response, so it
  // must not clear the entry however late it settles.
  if (parkedOutbox.has(stalePark)) parkedOutbox.get(stalePark)()
  await sleep(1000)
  const badgeAfterStale = await badgeCount()
  assert(
    badgeAfterStale >= badgeBeforeRelease,
    `AC 15 (5): a refetch DISPATCHED before the response did not clear the entry when it settled after (${badgeBeforeRelease} -> ${badgeAfterStale})`,
  )

  // And the entitled one still reconciles normally.
  if (parkedOutbox.has(savePark)) parkedOutbox.get(savePark)()
  await sleep(1200)
  const badgeFinal = await badgeCount()
  assert(
    badgeFinal === badgeBefore5 + 1,
    `AC 15 (5): the save's own refetch reconciles it to exactly one (${badgeFinal}, expected ${badgeBefore5 + 1})`,
  )
  parkNext = 0

  // CASE F — the two RETRY-PATH defects found in code review. Both were invisible
  // to Cases A-E because both need the world to CHANGE between the failure and
  // the retry, which is exactly what a single-shot case never does.

  // F1 — a stale Retry must not survive a later successful save of the same item.
  // `/app-save` upserts by (user, item), so re-sending an old why-line OVERWRITES
  // the newer one: the recovery affordance itself destroys the capture it exists
  // to protect.
  await openReader()
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-sonner-toast]')) el.remove()
  })
  const itemG = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  assert(Boolean(itemG), 'Case F1: a target row is present')

  const WHY_OLD = 'Case F1 abandoned why-line.'
  const WHY_NEW = 'Case F1 corrected why-line, the one that must survive.'

  await openPrompt(itemG, WHY_OLD)
  await rowFor(itemG).locator('[data-testid="confirm-save"]').click()
  await sleep(250)
  release('500')
  await sleep(900)
  const staleToast = page.locator('[data-sonner-toast][data-type="error"]')
  assert((await staleToast.count()) >= 1, 'Case F1: the failure left a Retry toast on screen')

  // The user corrects the why-line and saves again. This one succeeds.
  saveBodies.length = 0
  await openPrompt(itemG, WHY_NEW)
  await rowFor(itemG).locator('[data-testid="confirm-save"]').click()
  await sleep(250)
  release('continue')
  await sleep(1200)
  assert(saveBodies.some((b) => b?.why === WHY_NEW), 'Case F1: the corrected why-line was sent')
  assert(
    (await staleToast.count()) === 0,
    'F1 (B2): the stale Retry toast is DISMISSED once a later save on that item succeeds — it cannot re-send the abandoned why-line over the corrected one',
  )

  // F2 — a Retry must branch on which article is open NOW, not on which was open
  // when the save was first confirmed. Driven in the direction that needs no
  // forced click: confirmed from the OPEN SHEET (deferred branch), then the sheet
  // is CLOSED, then retried from the list — where it must take the IMMEDIATE
  // branch and remove the row at once.
  //
  // ⚠ The mirror direction (confirm from the list, retry with the sheet open)
  // cannot be driven from a gate at all: the article sheet is a Radix modal whose
  // overlay sits above the toast, so a click never reaches Retry — a forced click
  // is delivered to the overlay and sonner's handler never runs. That is a real
  // product limitation, recorded rather than worked around, and it is why this
  // case tests the reachable direction only.
  await openReader()
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-sonner-toast]')) el.remove()
  })
  const itemH = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  assert(Boolean(itemH) && itemH !== itemG, 'Case F2: a fresh target row is present')

  // Confirm from inside the item's own sheet — the DEFERRED branch.
  await rowFor(itemH).locator('[data-testid="open-item"]').click()
  await page.waitForSelector('[data-testid="article-sheet"]', { timeout: 5000 })
  await sleep(400)
  const sheetF = page.locator('[data-testid="article-sheet"]')
  await sheetF.locator('[data-testid="save"]').click()
  await sheetF.locator('[data-testid="why-input"]').waitFor({ timeout: 5000 })
  await sheetF.locator('[data-testid="why-input"]').fill('Case F2 why-line, confirmed from the sheet.')
  await sheetF.locator('[data-testid="confirm-save"]').click()
  await sleep(250)
  release('500')
  await sleep(1000)
  assert((await rowFor(itemH).count()) === 1, 'Case F2: the failed sheet save left the row in place')

  // Close the sheet. The correct branch for a retry has now CHANGED.
  await page.click('[data-testid="close-article"]')
  await sleep(900)
  assert((await page.locator('[data-testid="article-sheet"]').count()) === 0, 'Case F2: the sheet is closed, so a retry must now take the IMMEDIATE branch')
  assert((await rowFor(itemH).count()) === 1, 'Case F2: and the row is still listed, because the failed save rolled its deferred removal back')

  const retryToast = page.locator('[data-sonner-toast][data-type="error"]')
  const retryBtn = retryToast.first().locator('button:text-is("Retry")')
  assert((await retryBtn.count()) === 1, 'Case F2: the Retry action is reachable with no sheet open')
  if ((await retryBtn.count()) === 1) {
    saveRequests = 0
    await retryBtn.click()
    await sleep(400)
    // The precondition, without which every assertion below passes vacuously: if
    // the click never reached sonner's handler, no retry ran, the row is simply
    // where the rollback left it, and any claim about which branch it took would
    // be true of a world where nothing happened at all.
    assert(saveRequests === 1, `Case F2: the Retry click actually issued a save request (${saveRequests})`)
    release('continue')
    await sleep(1400)
    // With `openItem` read from the stale render closure, this retry takes the
    // DEFERRED branch — it adds to `pendingSheetRemovalRef` and never filters the
    // list — so the saved row sits in the unread list until some unrelated
    // article open/close happens to flush it.
    assert(
      (await rowFor(itemH).count()) === 0,
      'F2 (B1): the retry took the IMMEDIATE branch — it read that NO article is open now, rather than the one open when the save was first confirmed',
    )
  }

  // F3 — a Retry must be CLICKABLE while an article sheet is open.
  //
  // The sheet is a Radix modal and its overlay intercepts pointer events, so a
  // toast rendered below that layer is visible but dead: the click lands on the
  // overlay and sonner's handler never runs. This was found while writing F2 —
  // a forced click reported success and issued no request at all. A toast whose
  // entire purpose is an action has to outrank the surface it appears over.
  await openReader()
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-sonner-toast]')) el.remove()
  })
  const itemI = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  assert(Boolean(itemI), 'Case F3: a target row is present')

  await openPrompt(itemI, 'Case F3 why-line.')
  await rowFor(itemI).locator('[data-testid="confirm-save"]').click()
  await sleep(250)
  release('500')
  await sleep(1000)

  // Open the sheet, so the toast is now behind a modal.
  await rowFor(itemI).locator('[data-testid="open-item"]').click()
  await page.waitForSelector('[data-testid="article-sheet"]', { timeout: 5000 })
  await sleep(500)

  const f3Retry = page.locator('[data-sonner-toast][data-type="error"]').first().locator('button:text-is("Retry")')
  assert((await f3Retry.count()) === 1, 'Case F3: the Retry action is rendered with the sheet open')
  if ((await f3Retry.count()) === 1) {
    saveRequests = 0
    // NOT forced. An ordinary click is exactly the point — it has to reach the
    // button through the modal's overlay.
    await f3Retry.click({ timeout: 5000 }).catch(() => null)
    await sleep(500)
    assert(
      saveRequests === 1,
      `F3: an ordinary click on Retry reaches the button with an article sheet open (${saveRequests} requests)`,
    )
    release('continue')
    await sleep(1200)
  }

  // F3b — THE NON-REGRESSION DIRECTION, and it is the one that matters more.
  // Making the whole toaster clickable would satisfy F3 above and break this: the
  // toaster is bottom-right and the article sheet is a full-height right-hand
  // panel, so a live toast BODY sits inside the sheet's footprint and swallows
  // clicks meant for the article under it. `toast.loading` never auto-dismisses,
  // and the OPML import raises exactly that with copy telling the user to keep
  // reading. So the escape must be scoped to the action button alone.
  await openReader()
  const itemJ = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  if (await openPrompt(itemJ, 'Case F3b why-line.')) {
    await rowFor(itemJ).locator('[data-testid="confirm-save"]').click()
    await sleep(250)
    release('500')
    await sleep(1000)
    await rowFor(itemJ).locator('[data-testid="open-item"]').click()
    await page.waitForSelector('[data-testid="article-sheet"]', { timeout: 5000 })
    await sleep(500)
    const liveToast = page.locator('[data-sonner-toast][data-type="error"]').first()
    assert((await liveToast.count()) === 1, 'Case F3b: a toast is up over the sheet')
    // The toast BODY must be inert, so a click on it falls through to whatever is
    // beneath rather than being swallowed.
    const bodyInert = await liveToast.evaluate((el) => getComputedStyle(el).pointerEvents === 'none')
    assert(bodyInert, 'F3b (B5): the toast BODY stays inert over a modal — only its action escapes, so it cannot swallow clicks meant for the sheet')
    const actionLive = await liveToast
      .locator('button:text-is("Retry")')
      .evaluate((el) => getComputedStyle(el).pointerEvents === 'auto')
    assert(actionLive, 'F3b (B5): and the action button itself IS live, which is the whole scoped escape')
    await page.click('[data-testid="close-article"]').catch(() => null)
    await sleep(600)
    release('continue')
    await sleep(600)
  }

  // F3c — an INVISIBLE toast's action must stay inert.
  //
  // Sonner renders at most three toasts and marks the rest `data-visible=false`,
  // whose whole job is `opacity: 0; pointer-events: none`. That rule sits on the
  // toast `<li>`, and F3b's escape is on a DESCENDANT — so it re-enabled hit
  // testing for a button at zero opacity. With `expand` set a fourth toast still
  // occupies real screen area, so a click on apparently blank page could fire an
  // Undo or a Retry the user never saw. The reader stacks four action-bearing
  // toasts, so this needs no modal to reach.
  //
  // Driven by flipping `data-visible` on a REAL toast rather than by stacking
  // five of them. Stacking meant five rapid failed saves, each restoring a row
  // and re-rendering the list under the next iteration — flaky, and it produced
  // zero toasts as often as four. This tests the same CSS rule against the same
  // real element, deterministically.
  await openReader()
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-sonner-toast]')) el.remove()
  })
  const itemL = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  if (await openPrompt(itemL, 'Case F3c why-line.')) {
    await rowFor(itemL).locator('[data-testid="confirm-save"]').click()
    await sleep(250)
    release('500')
    await sleep(1000)

    const f3cToast = page.locator('[data-sonner-toast]').first()
    const f3cAction = f3cToast.locator('button:text-is("Retry")')
    assert((await f3cAction.count()) === 1, 'Case F3c: a toast with an action is present')
    if ((await f3cAction.count()) === 1) {
      // Visible: live, which is F3b's property and the precondition that makes
      // the flip below meaningful rather than trivially true.
      assert(
        await f3cAction.evaluate((el) => getComputedStyle(el).pointerEvents === 'auto'),
        'Case F3c: the action is live while its toast is on the visible stack',
      )
      // Now push the toast off the visible stack, exactly as sonner does.
      await f3cToast.evaluate((el) => el.setAttribute('data-visible', 'false'))
      await sleep(150)
      assert(
        await f3cAction.evaluate((el) => getComputedStyle(el).pointerEvents === 'none'),
        "F3c (A16): an OFF-STACK toast's action goes inert — a zero-opacity button must not stay a hit target",
      )
    }
  }
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-sonner-toast]')) el.remove()
  })

  // CASE H — the failure is reachable BY KEYBOARD while a sheet is open.
  //
  // The toast is a sibling of the sheet's portal, so Radix stamps it
  // `aria-hidden` and trims it out of the focus trap: its Retry is mouse-only
  // whenever a sheet is open, which is a WCAG 2.1.1 failure that no amount of
  // z-index or pointer-events fixes. The sheet therefore renders its own copy
  // of the failure, inside the trap.
  await openReader()
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-sonner-toast]')) el.remove()
  })
  const itemM = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  if (itemM) {
    // Confirm from the item's own sheet, and fail it.
    await rowFor(itemM).locator('[data-testid="open-item"]').click()
    await page.waitForSelector('[data-testid="article-sheet"]', { timeout: 5000 })
    await sleep(400)
    const sheetH = page.locator('[data-testid="article-sheet"]')
    await sheetH.locator('[data-testid="save"]').click()
    await sheetH.locator('[data-testid="why-input"]').waitFor({ timeout: 5000 })
    await sheetH.locator('[data-testid="why-input"]').fill('Case H why-line.')
    await sheetH.locator('[data-testid="confirm-save"]').click()
    await sleep(250)
    release('500')
    await sleep(1100)

    const inSheetAlert = sheetH.locator('[data-testid="sheet-save-failed"]')
    assert((await inSheetAlert.count()) === 1, 'AC 12/a11y: the failure is surfaced INSIDE the sheet, not only in the toast')

    // THE PREMISE, measured rather than assumed, because the first version of
    // this assertion asserted the wrong thing. The review reported that Radix
    // marks the toaster `aria-hidden`; it does not — checked directly, the
    // toast has no `aria-hidden` ancestor. What IS true is the focus trap: Radix
    // keeps Tab inside the dialog, so a keyboard user cannot walk out to the
    // toast's Retry. That is the real WCAG 2.1.1 gap and the real reason the
    // in-sheet control has to exist, so it is what gets asserted.
    await sheetH.locator('[data-testid="close-article"]').focus()
    let reachedToastRetry = false
    for (let i = 0; i < 40 && !reachedToastRetry; i++) {
      await page.keyboard.press('Tab')
      reachedToastRetry = await page.evaluate(() => {
        const active = document.activeElement
        return Boolean(active && active.closest('[data-sonner-toast]'))
      })
    }
    assert(
      !reachedToastRetry,
      "Case H: 40 Tabs from inside the sheet never reach the toast's Retry — the focus trap holds, which is the premise this case exists for",
    )

    // Reachable by keyboard: focus it via Tab from inside the trap, then fire it
    // with the keyboard rather than a click.
    const sheetRetry = sheetH.locator('[data-testid="sheet-save-retry"]')
    assert((await sheetRetry.count()) === 1, 'Case H: the in-sheet Retry control is present')
    await sheetRetry.focus()
    const focused = await sheetRetry.evaluate((el) => el === document.activeElement)
    assert(focused, 'AC 12/a11y: the in-sheet Retry can hold focus inside the sheet, so the trap can reach it')
    saveRequests = 0
    await page.keyboard.press('Enter')
    await sleep(400)
    assert(saveRequests === 1, `AC 12/a11y: pressing Enter on the in-sheet Retry re-sends the save (${saveRequests})`)
    release('continue')
    await sleep(1200)
    assert(
      (await sheetH.locator('[data-testid="sheet-save-failed"]').count()) === 0,
      'Case H: the in-sheet failure clears once the retry succeeds',
    )
    await page.click('[data-testid="close-article"]').catch(() => null)
    await sleep(600)
  }

  // CASE G — B3's refusal, driven rather than grepped.
  //
  // The structural assertion for this only covers `runSave`'s guard: it slices
  // from `const runSave`, and `doSave`'s guard sits ABOVE that. Delete `doSave`'s
  // guard and every check stays green while the behavior turns into a SILENT
  // CAPTURE LOSS — the prompt closes and clears the draft, then `runSave` refuses
  // and returns without a request, an error or a toast. That is the failure class
  // AC 12 exists to prevent, reintroduced through the fix for B3.
  // Driven from the SHEET, and it has to be: on the list path the first save
  // removes the row immediately, so there is no row left to re-open a prompt on.
  // The deferred branch keeps the row, which is the only state in which a user
  // can confirm twice on one item.
  await openReader()
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-sonner-toast]')) el.remove()
  })
  const itemK = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  const SECOND_DRAFT = 'Case G second draft, which must survive the refusal.'
  assert(Boolean(itemK), 'Case G: a target row is present')
  if (itemK) {
    await rowFor(itemK).locator('[data-testid="open-item"]').click()
    await page.waitForSelector('[data-testid="article-sheet"]', { timeout: 5000 })
    await sleep(400)
    const sheetG = page.locator('[data-testid="article-sheet"]')

    await sheetG.locator('[data-testid="save"]').click()
    await sheetG.locator('[data-testid="why-input"]').waitFor({ timeout: 5000 })
    await sheetG.locator('[data-testid="why-input"]').fill('Case G first why-line.')
    saveRequests = 0
    await sheetG.locator('[data-testid="confirm-save"]').click()
    await sleep(300)
    assert(saveRequests === 1, 'Case G: the first save is in flight')
    assert((await sheetG.locator('[data-testid="save-prompt"]').count()) === 0, 'Case G: the first confirm closed its own prompt')

    // Re-open the prompt on the SAME item, still from its sheet, and confirm a
    // different why-line while the first request is still held.
    await sheetG.locator('[data-testid="save"]').click()
    await sheetG.locator('[data-testid="why-input"]').waitFor({ timeout: 5000 })
    await sheetG.locator('[data-testid="why-input"]').fill(SECOND_DRAFT)
    await sheetG.locator('[data-testid="confirm-save"]').click()
    await sleep(600)

    assert(saveRequests === 1, `B3: the second confirm issued NO request — a save chain is never longer than one call (${saveRequests})`)
    assert(
      (await sheetG.locator('[data-testid="save-prompt"]').count()) === 1,
      'B3: the prompt STAYS OPEN when a confirm is refused — closing it here is the silent capture loss',
    )
    const keptDraft = sheetG.locator('[data-testid="why-input"]')
    assert(
      ((await keptDraft.count()) > 0 ? await keptDraft.inputValue() : '<prompt gone>') === SECOND_DRAFT,
      'B3: and the typed draft is intact, so the user loses nothing by confirming early',
    )
    const refusalError = sheetG.locator('[data-testid="save-error"]')
    assert((await refusalError.count()) === 1, 'B3: the refusal is SURFACED rather than silent')

    release('continue')
    await sleep(1400)
  }

} catch (crash) {
  failures += 1
  console.error(`FAIL: the gate CRASHED before finishing — ${crash?.message ?? crash}`)
  console.error(crash?.stack ?? '')
} finally {
  await browser.close().catch(() => {})
  await cleanupFixtures({ feeds: new RegExp(PREFIX), users: new RegExp(PREFIX) })
}



console.log(failures === 0 ? '\ngate-optimistic-save: PASS' : `\ngate-optimistic-save: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
