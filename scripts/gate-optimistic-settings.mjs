// Optimistic settings gate — phase 3, AC 18.
//
// The four preference controls (mode, layout, density, theme) painted locally
// and then awaited a PATCH whose result they never read, so a refused write
// left the user looking at a setting the server had not kept, silently. Each
// now rolls back and surfaces.
//
//   Case A1 (theme, system -> dark, refused)  — the ASYMMETRIC direction: the
//                                               rollback must leave the shared
//                                               storage key ABSENT.
//   Case A2 (theme, dark -> system, refused)  — the mirror: the rollback must
//                                               leave the key SET to 'dark'.
//   Case B  (layout, refused)
//   Case C  (density, refused)
//   Case D  (default mode, refused)
//
// ⚠ THE THEME CASE RUNS IN BOTH DIRECTIONS ON PURPOSE, and the two are not
// redundant. Choosing `system` REMOVES `payload-theme`; every other choice
// WRITES it. A rollback implemented by capturing "the prior value" as a string
// and re-writing it looks completely correct on A2 and puts the literal
// "undefined" or "null" into localStorage on A1 — where InitTheme's truthiness
// test then reads it as a real stored preference and every pre-auth surface
// comes up on a theme the user never chose. A1 is the case that catches it, and
// only because it reads presence with an explicit `=== null`: the string "null"
// is TRUTHY, so a truthiness check passes over exactly this bug.
//
// ⚠ `serviceWorkers: 'block'` IS LOAD-BEARING. `public/sw.js` is a pass-through
// registered by the reader and it re-issues requests from its own thread, which
// silently defeats `page.route`. Without the block the forced 500 never applies
// and this gate goes green against unfixed code.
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

// Must match `src/providers/Theme/shared.ts`. Hard-coded rather than imported
// because this file runs as a plain node script outside the app's bundler, and
// a drift here would make the gate assert against a key nothing writes.
const THEME_KEY = 'payload-theme'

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
  console.error('gate-optimistic-settings: cannot bootstrap admin')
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
const PREFIX = `gate-optimistic-settings-${stamp}`

// A feed with a few items, so the unread view actually renders. The mode,
// layout and density controls are scoped to the unread view (they would be
// inert in Outbox/Recently Read), so an empty reader has nothing to click.
const feedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `${PREFIX}.invalid/f`, url: `https://${PREFIX}.invalid/f`, title: 'Settings Outlet' },
  })
).json?.doc?.id
for (let i = 0; i < 4; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `${PREFIX}-${i}`,
      title: `Settings fixture ${i}`,
      url: `https://${PREFIX}.invalid/a${i}`,
      summary: 'A fixture article for the optimistic settings gate.',
      publishedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    },
  })
}
precondition(Boolean(feedId), 'admin fixture feed + items created')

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
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
// An uncaught render error blanks the reader, and every later locator then
// times out 30s apart with "waiting for locator" and no hint as to why. Since
// this gate deliberately drives failure paths through hooks that touch
// localStorage and the DOM, a thrown rollback is a plausible outcome and the
// gate has to be able to SAY that rather than time out.
const pageErrors = []
page.on('pageerror', (err) => pageErrors.push(String(err?.message ?? err)))
await otpLogin(page, `${PREFIX}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })

// See gate-optimistic-save's header: an unguarded Playwright call throws on a
// missing element, which would end the run with no FAIL line, no summary and no
// fixture cleanup — and a crashed gate reads as a PASS to anything grepping the
// output. A crash is a recorded failure with cleanup.
try {
  // Refuse ONLY the preference PATCH. The same route serves `/api/users/me`
  // (a GET the reader needs to boot) and the out-of-scope passkey-prompt flag
  // write, so matching on the path alone would break the page instead of
  // testing it. `refuse` is per-field so one case's forced failure cannot leak
  // into the next case's setup.
  let refuseField = null
  let patchCount = 0
  // `holdField` parks a matching PATCH until it is released, which is the only
  // way to build a genuine CHAIN: without it the first write settles before the
  // second click lands, the second captures its own fresh baseline, and Case E
  // tests nothing. That is not hypothetical — Case E's first version used the
  // immediate-500 path, passed, and its mutation check killed nothing.
  let holdField = null
  const held = []
  const release = (decision) => {
    for (const resolve of held.splice(0)) resolve(decision)
  }
  await page.route('**/api/users/**', async (route) => {
    const req = route.request()
    if (req.method() !== 'PATCH') return route.continue()
    let body = null
    try {
      body = JSON.parse(req.postData() ?? '{}')
    } catch {
      body = null
    }
    if (holdField && body && holdField in body) {
      patchCount += 1
      const decision = await new Promise((resolve) => {
        held.push(resolve)
      })
      if (decision === '500') {
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'boom' }] }) })
      }
      return route.continue()
    }
    if (refuseField && body && refuseField in body) {
      patchCount += 1
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ errors: [{ message: 'boom' }] }),
      })
    }
    return route.continue()
  })
  const waitForHeld = async (n) => {
    for (let i = 0; i < 80 && held.length < n; i++) await sleep(50)
  }

  // Holds the RECONCILE's own read open. Case E3 is the only shape that can pin
  // the stale-answer guard, because it needs a window where the read is in
  // flight and the user acts inside it.
  let holdMe = false
  const heldMe = []
  // Releases n parked reads, oldest first, or all of them. ⚠ Releasing them ALL
  // at once is what made the first version of Case E3 blind: the stale answer
  // and the fresh one then resolve in the same microtask burst, React batches
  // the two setState calls into one render, and the stale value never paints.
  // The defect is real and invisible. One at a time is what exposes it.
  const releaseMe = (n) => {
    for (const resolve of heldMe.splice(0, n ?? heldMe.length)) resolve()
  }
  // ⚠ The response is FETCHED FIRST and only then held, which is the whole point
  // and was wrong on the first attempt. Parking the request and calling
  // `route.continue()` after the release sends it AFTER the later write has
  // landed, so it answers with fresh data and there is nothing stale to test —
  // Case E3 passed against code with no staleness guard at all. Capturing the
  // body up front and replaying it on release is what makes the answer genuinely
  // out of date, which is the situation a real slow network produces.
  await page.route('**/api/users/me', async (route) => {
    if (!holdMe || route.request().method() !== 'GET') return route.continue()
    const captured = await route.fetch()
    const body = await captured.text()
    await new Promise((resolve) => {
      heldMe.push(resolve)
    })
    return route.fulfill({ status: captured.status(), contentType: 'application/json', body })
  })

  const openReader = async () => {
    await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
    await sleep(700)
  }
  await openReader()

  const pressed = async (testid) => (await page.locator(`[data-testid="${testid}"]`).getAttribute('aria-pressed')) === 'true'
  // Which layout the control currently shows, read from the DOM in one call so a
  // sampling loop is cheap enough to run at 25ms.
  const currentLayout = () =>
    page.evaluate(
      () =>
        ['list', 'grid'].find(
          (opt) => document.querySelector(`[data-testid="layout-${opt}"]`)?.getAttribute('aria-pressed') === 'true',
        ) ?? 'none',
    )
  const currentDensity = () =>
    page.evaluate(
      () =>
        ['condensed', 'comfortable', 'full'].find(
          (opt) => document.querySelector(`[data-testid="density-${opt}"]`)?.getAttribute('aria-pressed') === 'true',
        ) ?? 'none',
    )
  const errorToasts = () => page.locator('[data-sonner-toast][data-type="error"]')
  // ⚠ NOTHING here removes toast nodes from the DOM, and that restraint is the
  // fix for a real crash this gate hit on its first run. Ripping sonner's
  // `<li>`s out with `el.remove()` leaves React holding children that are no
  // longer in the tree, and its next reconcile dies with "Failed to execute
  // 'insertBefore' on 'Node'" — which React catches in an error boundary, so
  // the reader silently becomes "Something went wrong!" and every later locator
  // times out 30s apart with no explanation. Cases are separated by a RELOAD
  // instead, which clears toasts the way the browser would, and each case
  // asserts its OWN message text rather than a count. Exact text is the
  // stronger assertion anyway: four cases asserting "an error toast exists"
  // would all pass with the wrong message.
  const toastWithText = (text) => page.locator('[data-sonner-toast][data-type="error"]', { hasText: text })
  const readTheme = () =>
    page.evaluate(
      (key) => ({
        // `getItem` answers null for an ABSENT key. Returned raw, and compared
        // with `=== null` below, because the string "null" is truthy and is
        // exactly the bug case A1 exists to catch.
        stored: window.localStorage.getItem(key),
        attr: document.documentElement.getAttribute('data-theme'),
      }),
      THEME_KEY,
    )

  // A refused write must leave the CONTROL, not just the state, where it was.
  const refuseAndClick = async (field, testid) => {
    refuseField = field
    const before = patchCount
    await page.click(`[data-testid="${testid}"]`)
    // The PATCH is refused, so the round trip is a single local hop. Waiting on
    // the interception count rather than a fixed sleep keeps this honest if the
    // request is slower than expected.
    for (let i = 0; i < 40 && patchCount === before; i++) await sleep(50)
    await sleep(350)
    refuseField = null
  }

  // ── Case A1 — theme, system -> dark, refused. The ASYMMETRIC direction.
  //
  // The fixture user has never chosen a theme, so `payload-theme` is absent and
  // the reader sits on `system`. That is the precondition, asserted rather than
  // assumed: if a previous case left the key set, A1 would be testing A2.
  {
    const start = await readTheme()
    assert(start.stored === null, 'A1 precondition: the shared theme key is ABSENT before the first choice')
    assert(await pressed('reader-theme-system'), 'A1 precondition: the theme control starts on System')

    await refuseAndClick('theme', 'reader-theme-dark')

    const after = await readTheme()
    assert(await pressed('reader-theme-system'), 'A1 (AC 18): the theme control reverted to System after the refused write')
    assert(!(await pressed('reader-theme-dark')), 'A1: Dark is not left showing as the chosen theme')
    assert(
      after.stored === null,
      `A1 (AC 18): the shared theme key is ABSENT again, not the string "${after.stored}" — a captured-string rollback fails HERE`,
    )
    assert(
      after.attr === start.attr,
      `A1 (AC 18): <html data-theme> is back to ${start.attr === null ? 'absent' : start.attr}, got ${after.attr === null ? 'absent' : after.attr}`,
    )
    assert(
      (await toastWithText('Theme did not save. Try again.').count()) >= 1,
      'A1 (AC 18): the refused theme write SURFACED with its own message, it did not fail silently',
    )

    // In the SAME session as the rollback, because that is the only place a
    // stranded control is observable. `setTheme` is the one preference with a
    // busy/disabled pair, and a rollback that forgot to clear it would leave
    // every theme button dead for the rest of the session. A reload would hide
    // exactly that defect.
    assert(
      !(await page.locator('[data-testid="reader-theme-system"]').isDisabled()),
      'A1 (AC 18): the theme control is not stranded DISABLED after a rolled-back write',
    )
  }

  // ── Case A2 — theme, dark -> system, refused. The mirror direction.
  //
  // Needs a genuinely stored 'dark' first, so this one write is allowed
  // through. It is also the proof that the success path still works: if the
  // helper rolled back on success (the `Promise<boolean>` / `result.ok` trap),
  // this setup would never establish 'dark' and the case would fail loudly.
  {
    // A reload separates the cases: it clears A1's toast without touching the
    // DOM behind React's back, and re-reads the server's preferences, which is
    // the honest precondition since every refused write left them untouched.
    await openReader()
    await page.click('[data-testid="reader-theme-dark"]')
    await sleep(700)
    const stored = await readTheme()
    assert(stored.stored === 'dark', 'A2 precondition: an ALLOWED theme write really stored dark, so success does not roll back')
    assert(stored.attr === 'dark', 'A2 precondition: <html data-theme> is dark')
    assert((await errorToasts().count()) === 0, 'A2 precondition: a SUCCESSFUL write surfaces no error')

    await refuseAndClick('theme', 'reader-theme-system')

    const after = await readTheme()
    assert(await pressed('reader-theme-dark'), 'A2 (AC 18): the theme control reverted to Dark after the refused write')
    assert(after.stored === 'dark', `A2 (AC 18): the shared theme key is SET back to dark, got ${String(after.stored)}`)
    assert(after.attr === 'dark', `A2 (AC 18): <html data-theme> is back to dark, got ${String(after.attr)}`)
    assert((await toastWithText('Theme did not save. Try again.').count()) >= 1, 'A2 (AC 18): the refused theme write SURFACED')
  }

  // ── Case B — layout, refused.
  //
  // Runs before density on purpose: layout rolls back to `list`, and the
  // density control only exists on the list layout. A layout case that left the
  // reader on grid would delete case C's control from the page.
  {
    await openReader()
    assert(await pressed('layout-list'), 'B precondition: the layout control starts on List')
    await refuseAndClick('layout', 'layout-grid')

    assert(await pressed('layout-list'), 'B (AC 18): the layout control reverted to List after the refused write')
    assert(!(await pressed('layout-grid')), 'B: Grid is not left showing as the chosen layout')
    assert(
      (await toastWithText('Layout did not save. Try again.').count()) >= 1,
      'B (AC 18): the refused layout write surfaced ITS OWN message',
    )
  }

  // ── Case C — density, refused.
  {
    await openReader()
    assert(await pressed('density-comfortable'), 'C precondition: the density control starts on Comfortable')
    await refuseAndClick('density', 'density-condensed')

    assert(await pressed('density-comfortable'), 'C (AC 18): the density control reverted to Comfortable after the refused write')
    assert(!(await pressed('density-condensed')), 'C: Condensed is not left showing as the chosen density')
    assert(
      (await toastWithText('Density did not save. Try again.').count()) >= 1,
      'C (AC 18): the refused density write surfaced ITS OWN message',
    )
  }

  // ── Case D — default mode, refused.
  {
    await openReader()
    assert(await pressed('mode-river'), 'D precondition: the mode control starts on River')
    await refuseAndClick('defaultMode', 'mode-triage')

    assert(await pressed('mode-river'), 'D (AC 18): the mode control reverted to River after the refused write')
    assert(!(await pressed('mode-triage')), 'D: Triage is not left showing as the chosen mode')
    assert((await toastWithText('Mode did not save. Try again.').count()) >= 1, 'D (AC 18): the refused mode write surfaced ITS OWN message')
  }

  // ── Case E — a CHAINED settings write: first succeeds, second is refused.
  //
  // These three controls have no disabled-while-busy pair, so two quick clicks
  // chain. The chain's baseline is captured ONCE, when the key went from idle to
  // busy, so the second write's rollback correctly lands on the value from
  // before the FIRST — while the server is holding what the first wrote. Without
  // a post-success reconcile the toolbar reads List while the server reads Grid,
  // and stays that way until a page reload.
  //
  // No other case in this gate chains, which is exactly why the divergence
  // survived to a code review rather than being caught here. Nick's call,
  // 2026-08-06: reconcile after success rather than disable the control.
  {
    await openReader()
    assert(await pressed('layout-list'), 'E precondition: the layout control starts on List')

    holdField = 'layout'
    // First write: list -> grid, HELD OPEN so the second genuinely queues behind
    // it rather than starting its own chain with its own baseline.
    await page.click('[data-testid="layout-grid"]')
    await waitForHeld(1)
    assert(held.length === 1, 'E setup: the first layout write is genuinely still open')

    // Second write while the first is in flight. This paints immediately and its
    // REQUEST waits, which is what makes the two one chain.
    await page.click('[data-testid="layout-list"]')
    await sleep(200)
    assert(await pressed('layout-list'), 'E setup: the queued second write painted at once, so the two are really chained')

    // ⚠ SAMPLE ACROSS THE WINDOW WHERE THE FIRST WRITE COMPLETES, because the
    // end state alone cannot tell a correct reconcile from a clobbering one. A
    // review demonstrated that: with the reconcile unscoped and ungated, the end
    // state is still Grid, so every end-state assertion below passes while the
    // control visibly snaps List -> Grid -> List on the way there.
    //
    // In this window the user's latest intent is LIST (the second write's
    // target) and its write is still in flight, so LIST is the only value the
    // control may show. A sample on Grid here is the first write's reconcile
    // clobbering a live write.
    //
    // ⚠ With only list/grid as layouts, the second write's target (List)
    // coincides with the chain's pre-write baseline (List). That costs this
    // gate nothing, and no third layout value would buy anything back, because
    // the rollback target is NOT OBSERVABLE IN THE END STATE at all.
    // `mutatePref` in src/app/_frontend/reader.tsx
    // awaits reloadPref unconditionally, on the refused branch exactly as on
    // the successful one, and `createMutator.run` settles the caller's promise
    // only in the `finally` that runs after the rollback has painted. So the
    // reconcile always lands last and overwrites whatever the rollback chose:
    // the end state after a chained refusal is the SERVER's value either way.
    // The post-refusal assertion below reads precisely that, Grid, and not the
    // refused write's own value (List).
    // ⚠ The count is asserted EXACTLY, against the same constant the loop
    // uses. `length > 20` against a fixed-count loop cannot fire — it was
    // borrowed from a gate whose loop is time-bounded, where it means something.
    // A real guard is still needed, because `every` on an empty array is
    // vacuously true, so a loop edited down to zero iterations would pass.
    const LAYOUT_SAMPLES = 60
    const samples = []
    const sampling = (async () => {
      for (let i = 0; i < LAYOUT_SAMPLES; i++) {
        samples.push(await currentLayout())
        await sleep(25)
      }
    })()

    // Let the first SUCCEED. The server now holds grid. The second then
    // dispatches and is held in its turn.
    release('continue')
    await waitForHeld(1)
    await sampling

    assert(
      samples.length === LAYOUT_SAMPLES && samples.every((s) => s === 'list'),
      `E (AC 18): while the SECOND write is still in flight, the control stays on the user's latest choice — ${samples.length} samples, all List (saw: ${[...new Set(samples)].join(', ')})`,
    )

    // And REFUSE the second, so its rollback runs against the chain baseline.
    release('500')
    await sleep(1500)
    holdField = null

    // The rollback itself is correct and must stay correct: it lands on the
    // chain's baseline. The reconcile is what then corrects the display.
    assert(
      await pressed('layout-grid'),
      'E (AC 18): after a chained write whose SECOND half was refused, the control shows what the SERVER holds (Grid), not the refused write value (List)',
    )
    assert(
      (await toastWithText('Layout did not save. Try again.').count()) >= 1,
      'E (AC 18): the refused half of the chain still surfaced',
    )

    // And the reconcile agrees with a real reload, which is the only honest
    // definition of "what the server holds".
    await openReader()
    assert(await pressed('layout-grid'), 'E (AC 18): a reload confirms the server really holds Grid, so the reconcile told the truth')
  }

  // ── Case E2 — CROSS-KEY: one field's reconcile must not touch another field's
  // in-flight write.
  //
  // Layout, density and mode are three independent keys ON PURPOSE, which is the
  // whole reason the coalescing key carries a field group. A reconcile that
  // re-read all three coupled them again behind the guard's back, and no case in
  // this gate could see it: click Condensed, then change another preference; the
  // second write completes first and its reconcile returns the density the
  // server has not committed yet, snapping the density control back to
  // Comfortable while its own write is still open. Single clicks, ordinary
  // timing.
  //
  // The pair is DENSITY and MODE, deliberately not density and layout: changing
  // layout unmounts the density control entirely (it renders on the list layout
  // only), so that pairing samples `none` and proves nothing. Mode and density
  // coexist in the toolbar.
  {
    await openReader()
    // Case E leaves the server holding Grid, and the DENSITY control renders on
    // the list layout only, so it is absent until layout is back on List. Put it
    // there with a real (unheld) write rather than assuming.
    if (!(await pressed('layout-list'))) {
      await page.click('[data-testid="layout-list"]')
      await sleep(900)
    }
    assert(await pressed('layout-list'), 'E2 precondition: layout is back on List, so the density control is rendered')
    assert(await pressed('density-comfortable'), 'E2 precondition: density starts on Comfortable')

    assert(await pressed('mode-river'), 'E2 precondition: mode starts on River')

    // Hold the DENSITY write open, and let a MODE write complete underneath it.
    // Mode is a different key, so it does not queue behind density.
    holdField = 'density'
    await page.click('[data-testid="density-condensed"]')
    await waitForHeld(1)
    assert(held.length === 1, 'E2 setup: the density write is genuinely still open')
    assert(await pressed('density-condensed'), 'E2 setup: density painted optimistically')

    await page.click('[data-testid="mode-triage"]')

    // Sample DENSITY across the mode write's completion and its reconcile.
    const DENSITY_SAMPLES = 50
    const densitySamples = []
    for (let i = 0; i < DENSITY_SAMPLES; i++) {
      densitySamples.push(await currentDensity())
      await sleep(30)
    }
    assert(
      densitySamples.length === DENSITY_SAMPLES && densitySamples.every((s) => s === 'condensed'),
      `E2 (AC 18): a MODE write's reconcile never touches the in-flight DENSITY write — ${densitySamples.length} samples, all Condensed (saw: ${[...new Set(densitySamples)].join(', ')})`,
    )

    release('continue')
    await sleep(1200)
    holdField = null
    assert(await pressed('density-condensed'), 'E2 (AC 18): the density write landed and stuck')
    assert(await pressed('mode-triage'), 'E2: and the mode write landed too')
  }

  // ── Case E3 — a STALE reconcile answer must never overwrite a later choice.
  //
  // The reconcile is a full round trip and the user can act during it. Click
  // Grid; while its read is open, click List. The read then answers "grid",
  // which was true when it was asked and is not true now. Painting it snaps the
  // control off the user's latest choice and back, on a write that SUCCEEDED —
  // the "reads as a rejected drop" behavior AC 20's sampling exists to forbid.
  //
  // ⚠ `pending` CANNOT gate this, which is why the guard is a generation
  // counter. The later write may have finished before the stale answer lands, so
  // `pending` is legitimately 0 at that moment and a second pending check waves
  // it straight through. This case is what proves the difference.
  {
    await openReader()
    const start = await currentLayout()
    const first = start === 'grid' ? 'list' : 'grid'
    const second = first === 'grid' ? 'list' : 'grid'

    holdMe = true
    await page.click(`[data-testid="layout-${first}"]`)
    // Wait for the write to land and its reconcile read to be parked.
    //
    // ⚠ 12s, RAISED FROM 3s ON 2026-08-11, AND THIS IS A SYNCHRONISATION RATHER
    // THAN A LOOSENED ASSERTION. The assertion still requires the read to be
    // parked and still fails if the interception never happens; only the time
    // allowed for a round trip that is genuinely in flight has changed.
    //
    // Found from the FIRST run against a cold server, where three seconds was
    // not enough and this setup failed while every E3 assertion below it passed
    // — including the one that reports `parked: 2`, which is the proof the reads
    // did arrive, just later. Four consecutive repeats against the now-warm
    // server passed. That shape is the inverse of the warm-server determinism
    // this project has recorded before, and it points at the same thing: a
    // fixed window sized against a warm machine.
    //
    // The neighbouring `holdN` helper already waits 4s (80 x 50ms) for the same
    // class of event, so three seconds here was the outlier.
    for (let i = 0; i < 240 && heldMe.length === 0; i++) await sleep(50)
    assert(heldMe.length >= 1, 'E3 setup: the reconcile read is genuinely parked')

    // The user's later choice, made while that read is still open.
    await page.click(`[data-testid="layout-${second}"]`)
    await sleep(600)
    assert((await currentLayout()) === second, 'E3 setup: the later choice painted')

    // Release ONLY the stale read (the first one parked), and sample across its
    // landing before the later write's own read is allowed anywhere near it.
    assert(heldMe.length >= 2, `E3 setup: both reads are parked, so the stale one can be released alone (parked: ${heldMe.length})`)
    releaseMe(1)
    const STALE_SAMPLES = 40
    const samples = []
    for (let i = 0; i < STALE_SAMPLES; i++) {
      samples.push(await currentLayout())
      await sleep(25)
    }
    holdMe = false
    releaseMe()

    assert(
      samples.length === STALE_SAMPLES && samples.every((s) => s === second),
      `E3 (AC 18): a stale reconcile answer never overwrites a later choice — ${samples.length} samples, all ${second} (saw: ${[...new Set(samples)].join(', ')})`,
    )
    await sleep(800)
    assert((await currentLayout()) === second, 'E3 (AC 18): and it ends on the later choice')
  }

  // The success path still works after all of that: a preference the server
  // ACCEPTS must stick. Without this the whole gate would pass against a helper
  // that rolled every write back unconditionally.
  {
    await openReader()
    // Clicks a layout the server does NOT already hold, whatever the cases above
    // left it on. Asserting a state that was already true before the click is
    // how this block came to pass against a no-op `setLayoutPref`.
    const before = await currentLayout()
    const target = before === 'grid' ? 'list' : 'grid'
    assert(before !== target, `F precondition: the target layout (${target}) differs from the current one (${before})`)
    await page.click(`[data-testid="layout-${target}"]`)
    await sleep(900)
    assert((await currentLayout()) === target, 'AC 18: an ACCEPTED write sticks, so success does not roll back')
    assert((await errorToasts().count()) === 0, 'AC 18: an accepted write surfaces no error')
    await openReader()
    assert((await currentLayout()) === target, 'AC 18: and a reload confirms the server really took it')
  }
  assert(pageErrors.length === 0, `AC 18: the reader threw nothing while driving the failure paths (${pageErrors.join(' | ') || 'none'})`)
} catch (crash) {
  failures += 1
  console.error(`FAIL: the gate CRASHED before finishing — ${crash?.message ?? crash}`)
  console.error(crash?.stack ?? '')
  if (pageErrors.length) console.error(`page errors seen: ${pageErrors.join(' | ')}`)
  // Where the page actually WAS when it died. A locator timing out on a
  // control that is unconditionally rendered means the page is no longer the
  // reader, and the URL says so in one line where a stack trace cannot.
  try {
    console.error(`page url at crash: ${page.url()}`)
    console.error(`page text at crash: ${((await page.locator('body').innerText()) ?? '').slice(0, 400).replace(/\s+/g, ' ')}`)
  } catch {
    /* the page may be gone entirely */
  }
} finally {
  await browser.close().catch(() => {})
  await cleanupFixtures({ feeds: new RegExp(PREFIX), users: new RegExp(PREFIX) })
}

console.log(failures === 0 ? '\ngate-optimistic-settings: PASS' : `\ngate-optimistic-settings: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
