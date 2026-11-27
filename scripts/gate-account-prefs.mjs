// Gate: the ACCOUNT FAMILY, phase 3 of the accounts/auth/privacy epic.
//
// Three acceptance criteria share this one command, so the gate carries
// per-criterion attribution from the start, following the convention phase 2
// established for gate-account-delete.mjs:
//
//   --case=redirect   AC20  unauthenticated visitors land on /login (Step 1)
//   --case=prefs      AC17  four reading preferences persist         (Step 2)
//   --case=email      AC18  email is read-only on the account page   (Step 3)
//
// `--case=<name>` is repeatable and defaults to every case when omitted. Every
// assertion message is prefixed with its owning criterion (`ok: [AC20] ...`),
// and a red run ends with a grouped summary, e.g.
// `gate-account-prefs: 2 failure(s) [AC20 x2]`, so the failing criterion is
// attributable without reading the log.
//
// Explicitly requesting a case that is not built yet FAILS with a clear
// message rather than passing vacuously; the default all-cases run prints a
// loud `skip:` line for those instead, so `--case=redirect` and the bare run
// both work fully while Steps 2 and 3 land.
//
// The redirect case is built FIRST, before any phase-3 feature, against guards
// that already exist (`reader.tsx` bounces a null /api/users/me user;
// `AccountPanel.tsx` does the same on /account), so a green run proves the
// HARNESS while the thing it measures is known-good. A harness first exercised
// against a feature built in the same step cannot distinguish "the feature
// works" from "the assertion is hollow".
//
// Harness modeled on gate-account-delete.mjs: Playwright, with the fixture
// cleanup registered up front. The redirect case itself creates no fixtures
// (its whole subject is the ABSENCE of a session), but Steps 2 and 3 sign in
// fixture users derived from this run's stamp, so the registration is
// file-level from the start, exactly as gate-account-delete does it.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Anchor every relative path to THIS checkout, whatever directory the invoking
// shell stands in. (The database handle is anchored the same way: the fixture
// cleanup below resolves it through scripts/lib/mongo-url.mjs, which derives a
// per-worktree database when MONGODB_URL is unset. A lane sweep that clears
// the wrong database has already cost a run.)
runFromRepoRoot()

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

// A case not yet built has `run: null`. Steps 2 and 3 fill these in.
const CASES = {
  redirect: { criterion: 'AC20', run: runRedirect },
  prefs: { criterion: 'AC17', run: runPrefs },
  email: { criterion: 'AC18', run: runEmail },
}

const requested = []
for (const arg of process.argv.slice(2)) {
  const m = arg.match(/^--case=(.+)$/)
  if (!m) {
    console.error(`gate-account-prefs: unknown argument ${JSON.stringify(arg)}. Usage: node scripts/gate-account-prefs.mjs [--case=<name>]...`)
    process.exit(2)
  }
  if (!(m[1] in CASES)) {
    console.error(`gate-account-prefs: unknown case ${JSON.stringify(m[1])}. Known cases: ${Object.keys(CASES).join(', ')}`)
    process.exit(2)
  }
  requested.push(m[1])
}
const explicit = requested.length > 0
const toRun = explicit ? requested : Object.keys(CASES)

const failures = [] // one criterion string per failed assertion
const assertFor = (criterion) => (cond, m) => {
  if (cond) console.log(`ok: [${criterion}] ${m}`)
  else {
    failures.push(criterion)
    console.error(`FAIL: [${criterion}] ${m}`)
  }
}

// One stamp per run; the signed-in cases (Steps 2 and 3) derive their fixture
// emails from it, so one cleanup registration covers all of them and a
// parallel run's fixtures are out of scope. Registered BEFORE anything runs so
// the throw path is covered too. The redirect case seeds nothing, and a regex
// that matches nothing deletes nothing.
const stamp = Date.now()
const cleanupRun = onExitCleanupFixtures({
  users: new RegExp(`gate-account-prefs-${stamp}`, 'i'),
})

// With NO session, /reader and /account both land on /login. Each route gets a
// FRESH browser context (no cookies, no storage), because the claim under test
// is exactly "an unauthenticated visitor": a context reused across routes
// could carry state from the first navigation into the second.
//
// Both guards are client-side (the routes render, fetch /api/users/me, and
// bounce on a null user), which is why this is a browser assertion and not a
// curl of response headers: there is no 302 to read, only where the page ends
// up after hydration.
async function runRedirect() {
  const assert = assertFor('AC20')
  const browser = await chromium.launch({ headless: true })
  try {
    for (const route of ['/reader', '/account']) {
      // `serviceWorkers: 'block'`: the reader registers /sw.js, and a worker
      // surviving into a later context could answer for the server and hide
      // the navigation this case measures.
      const ctx = await browser.newContext({ serviceWorkers: 'block' })
      const page = await ctx.newPage()
      await page.goto(`${BASE}${route}`, { waitUntil: 'load' })
      // The bounce is a client-side `window.location.href` after the
      // /api/users/me round trip, so arrival is awaited rather than read off
      // the response. The catch turns a missing redirect into a red ASSERTION
      // naming the route, not a stack trace with no FAIL line.
      const arrived = await page
        .waitForURL((u) => u.pathname === '/login', { timeout: 10000 })
        .then(() => true)
        .catch(() => false)
      const landed = new URL(page.url()).pathname
      assert(
        arrived && landed === '/login',
        `with no session, ${route} redirects to /login (landed on ${landed})`,
      )
      await ctx.close()
    }
  } finally {
    await browser.close()
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Sign a fixture user in through the REAL /login flow, reading the code out of
// Mailpit. A deliberate copy of gate-account-delete.mjs's helper: that module
// runs its whole gate at import time, so it cannot be imported.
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

// Change all four reading preferences from the account panel, RELOAD, and read
// each one back off /api/users/me.
//
// FOUR SEPARATE ASSERTIONS, one per field, and that is the whole design of this
// case: one aggregate assertion over four fields says a preference failed to
// persist without saying WHICH, and the four controls share a code path where
// exactly that mistake (a field that updates local state and never reaches the
// server) is the one worth catching.
//
// Each assertion is non-vacuous by construction: its condition requires the
// target to DIFFER from the value the panel loaded with, so a target that
// happens to equal the stored value fails instead of passing on a write that
// never had to happen. It also requires the reloaded control to be pressed, so
// the same line covers the load-time seeding of that field.
async function runPrefs() {
  const assert = assertFor('AC17')
  const EMAIL = `gate-account-prefs-${stamp}-prefs@riverbed.test`

  // Every target differs from the Users collection's default, so a fresh
  // fixture user starts on the other value in all four fields.
  //
  // ⚠ `layout` TARGETED `article` UNTIL 2026-08-26, when the reading-experience
  // epic retired that layout: the Users collection's `layout` options are now
  // `list` and `grid` only, the panel renders no `pref-layout-article` control,
  // and the field refuses the value. `grid` replaces it, and it is FORCED
  // rather than chosen: `list` is the default a fresh fixture user loads with,
  // and `grid` is the only other member of the union, so `grid` is the only
  // value left that can still mean "a real change" in the round-trip below.
  // Nothing here needs revisiting when a third layout is added, unless `grid`
  // itself stops being a non-default value.
  const TARGETS = { layout: 'grid', density: 'condensed', theme: 'dark', defaultMode: 'triage' }
  const FIELDS = Object.keys(TARGETS)

  const mc = new MongoClient(MONGO)
  await mc.connect()
  const db = mc.db()
  // Clear the auth throttles first, exactly as the delete gate does: without
  // this the second run in a window dies inside otpLogin before any assertion
  // runs, which prints no FAIL line at all.
  await db.collection('rateLimit').deleteMany({})
  await db.collection('authOtpCounters').deleteMany({})

  const browser = await chromium.launch({ headless: true })
  // `serviceWorkers: 'block'`: the reader registers /sw.js, and a worker
  // answering for the server would hide both the PATCH and the reload's read.
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const page = await ctx.newPage()

  try {
    await otpLogin(page, EMAIL)
    await page.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
    await page.waitForSelector('[data-testid="reading-preferences"]', { timeout: 10000 })

    // The panel's OWN source of truth, read through the same endpoint the
    // assertions use, so "before" and "after" are the same measurement.
    const readMe = async () => (await (await ctx.request.get(`${BASE}/api/users/me`)).json())?.user ?? {}
    const before = await readMe()
    const userId = before.id

    const isPressed = async (field, value) =>
      (await page.getAttribute(`[data-testid="pref-${field}-${value}"]`, 'aria-pressed').catch(() => null)) === 'true'

    // Press each control and wait for ITS OWN write to land. The wait is
    // bounded and swallowed rather than awaited hard: a control that only
    // updates local state must reach the reload and fail THERE, on its own
    // field's assertion, instead of throwing here and taking the other three
    // fields' evidence with it. Clicks are retried because a click landing
    // before hydration is silently swallowed.
    for (const field of FIELDS) {
      const target = TARGETS[field]
      let pressed = await isPressed(field, target)
      for (let i = 0; i < 10 && !pressed; i++) {
        const patched = userId
          ? page
              .waitForResponse((r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname === `/api/users/${userId}`, {
                timeout: 2000,
              })
              .catch(() => null)
          : Promise.resolve(null)
        await page.click(`[data-testid="pref-${field}-${target}"]`, { timeout: 1000 }).catch(() => {})
        await patched
        pressed = await isPressed(field, target)
      }
    }

    // The reload is the point: nothing below reads client state, only what the
    // server serves to a page that was built fresh.
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForSelector('[data-testid="reading-preferences"]', { timeout: 10000 })
    const after = await readMe()

    for (const field of FIELDS) {
      const target = TARGETS[field]
      const pressedAfterReload = await isPressed(field, target)
      assert(
        before[field] !== target && after[field] === target && pressedAfterReload,
        `${field}: loaded as ${JSON.stringify(before[field])}, set to ${JSON.stringify(target)} in the panel, ` +
          `and /api/users/me serves ${JSON.stringify(after[field])} after a reload (control pressed on reload: ${pressedAfterReload})`,
      )
    }

    // Everything above runs on the standalone /account route, where `<html>` is
    // the whole story. Inside the reader it is not: `ReaderShell` stamps
    // `data-theme` on its own root and the shell's CSS keys off THAT attribute,
    // so a panel that only wrote `<html>` left the reader on its old theme
    // until the next load, with a second press inert because the control was
    // already on the value it had written. Review round 1 measured exactly that
    // (html moved to dark, shell stayed light, background unchanged), and the
    // four assertions above all passed through it, because persistence was
    // never the broken half.
    //
    // Asserted on the reader's OWN root, not on `<html>`, and on the computed
    // background as well as the attribute: an attribute the CSS ignores would
    // otherwise read as a pass. The no-reload claim is proved rather than
    // assumed, by a marker planted on `window` that a navigation would erase.
    const shellState = async () =>
      page.evaluate(() => {
        const el = document.querySelector('[data-testid="reader-shell"]')
        return {
          shell: el?.getAttribute('data-theme') ?? null,
          bg: el ? getComputedStyle(el).backgroundColor : null,
          marker: window.__gateNoReload === true,
        }
      })

    // Load the reader and open the account panel in its main pane, which is the
    // rendering the account route's own doc comment calls the primary entry.
    // Clicks are retried for the usual pre-hydration reason. The marker is
    // planted AFTER the navigation, so anything that reloads the page from here
    // on erases it and the no-reload half of the assertions goes red.
    const openEmbeddedPanel = async () => {
      await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="reader-shell"]', { timeout: 10000 })
      let open = false
      for (let i = 0; i < 15 && !open; i++) {
        await page.click('[data-testid="nav-account"]', { timeout: 1000 }).catch(() => {})
        open = await page
          .waitForSelector('[data-testid="reading-preferences"]', { timeout: 1000 })
          .then(() => true)
          .catch(() => false)
      }
      await page.evaluate(() => {
        window.__gateNoReload = true
      })
      return open
    }

    const panelOpen = await openEmbeddedPanel()
    const shellBefore = await shellState()
    // The stored theme is `dark` by now, so `light` is the other one: a real
    // change, and both values are concrete (a `system` target renders NO
    // attribute, which would make the comparison say nothing).
    await page.click('[data-testid="pref-theme-light"]', { timeout: 5000 }).catch(() => {})
    let shellAfter = shellBefore
    for (let i = 0; i < 25 && shellAfter.shell !== 'light'; i++) {
      await sleep(200)
      shellAfter = await shellState()
    }
    assert(
      panelOpen &&
        shellBefore.shell === 'dark' &&
        shellAfter.shell === 'light' &&
        shellAfter.bg !== shellBefore.bg &&
        shellAfter.marker,
      `theme (embedded in the reader): the shell moved from ${JSON.stringify(shellBefore.shell)}/${shellBefore.bg} ` +
        `to ${JSON.stringify(shellAfter.shell)}/${shellAfter.bg} with no reload (page never navigated: ${shellAfter.marker})`,
    )

    // The optimistic branch above is only half of `changePref`; the other half
    // is the rollback, and nothing so far exercises it. A control that keeps
    // showing a value the server refused is worse than one that never moved,
    // because the user has no reason to press it again. Forced with a 500 on
    // the PATCH alone (the GET of /api/users/me must still reach the server, or
    // the read-back below would be measuring the intercept), following
    // gate-token-ux.mjs's forced-500 leg.
    await page.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
    await page.waitForSelector('[data-testid="reading-preferences"]', { timeout: 10000 })
    await page.route('**/api/users/**', async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"errors":[{"message":"forced"}]}' })
    })
    // `grid` is the stored layout by now, so `list` is a real change.
    await page.click('[data-testid="pref-layout-list"]', { timeout: 5000 }).catch(() => {})
    let rolledBack = false
    for (let i = 0; i < 25 && !rolledBack; i++) {
      await sleep(200)
      rolledBack = (await isPressed('layout', 'grid')) && !(await isPressed('layout', 'list'))
    }
    const noticed = (await page.textContent('[data-testid="account-panel"]').catch(() => '')) ?? ''
    await page.unroute('**/api/users/**')
    const afterRefused = await readMe()
    assert(
      rolledBack && /did not save/i.test(noticed) && afterRefused.layout === 'grid',
      `a refused write rolls the control back to ${JSON.stringify(afterRefused.layout)} and says so ` +
        `(control restored: ${rolledBack}, notice shown: ${/did not save/i.test(noticed)})`,
    )

    // The leg above rolls back `layout` on the standalone route, and neither
    // half of that reaches the code this case exists for: `layout` never calls
    // `onThemeChange`, and `/account` has no shell to stamp. So the rollback's
    // own `onThemeChange` call was claimed and untested, and review round 2
    // proved it by deleting that call with every assertion still green. It is
    // the same defect as the one round 1 found, pointed the other way: press
    // Dark in the reader, have the write refused, and the control and `<html>`
    // return to Light while the shell the user is looking at stays dark.
    //
    // ⚠ THE SEQUENCE IS RECORDED, NOT JUST THE ENDPOINTS, and that is what makes
    // this leg mean anything. A rollback starts and ends on the SAME value, so a
    // before/after comparison is satisfied by a control that never applied the
    // theme at all, and would pass just as happily with both directions gone.
    // A MutationObserver on the shell's `data-theme` records every value it
    // takes, so the assertion can require the shell to have gone to `dark` AND
    // come back.
    const themePanelOpen = await openEmbeddedPanel()
    await page.evaluate(() => {
      window.__gateThemeSeq = []
      const el = document.querySelector('[data-testid="reader-shell"]')
      if (!el) return
      const record = () => window.__gateThemeSeq.push(el.getAttribute('data-theme'))
      record()
      new MutationObserver(record).observe(el, { attributes: true, attributeFilter: ['data-theme'] })
    })
    const themeSeq = async () => page.evaluate(() => window.__gateThemeSeq ?? [])

    const rollbackBefore = await shellState()
    await page.route('**/api/users/**', async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"errors":[{"message":"forced"}]}' })
    })
    // `light` is the stored theme by the time the leg above has run, so `dark`
    // is the real change, and both values are concrete attributes.
    await page.click('[data-testid="pref-theme-dark"]', { timeout: 5000 }).catch(() => {})
    let rollbackAfter = rollbackBefore
    let rollbackNotice = ''
    let seq = []
    for (let i = 0; i < 25; i++) {
      await sleep(200)
      rollbackAfter = await shellState()
      rollbackNotice = (await page.textContent('[data-testid="account-panel"]').catch(() => '')) ?? ''
      seq = await themeSeq()
      if (seq.includes('dark') && rollbackAfter.shell === 'light' && /did not save/i.test(rollbackNotice)) break
    }
    await page.unroute('**/api/users/**')
    const afterRefusedTheme = await readMe()
    assert(
      themePanelOpen &&
        rollbackBefore.shell === 'light' &&
        seq.includes('dark') &&
        rollbackAfter.shell === 'light' &&
        rollbackAfter.bg === rollbackBefore.bg &&
        /did not save/i.test(rollbackNotice) &&
        rollbackAfter.marker &&
        afterRefusedTheme.theme === 'light',
      `theme (embedded, refused write): the shell went ${JSON.stringify(seq)} and is back on ` +
        `${JSON.stringify(rollbackAfter.shell)}/${rollbackAfter.bg} with no reload ` +
        `(notice shown: ${/did not save/i.test(rollbackNotice)}, /api/users/me still ${JSON.stringify(afterRefusedTheme.theme)})`,
    )
  } finally {
    await browser.close()
    await mc.close()
  }
}

// The client-side half of AC18: the account page shows the auth email as TEXT
// and offers no editable control holding it. (The server-side half, the
// admin-only `update` access on the Users collection's email field, is checked
// by the awk/grep line in the phase file, not here.)
//
// Two assertions:
//   1. The signed-in line (`data-testid="signed-in"`) renders the email as
//      visible text.
//   2. EVERY input, select and textarea on the page is enumerated, and none of
//      them carries the email as its value. A grep cannot express "no editable
//      control for this value" (a form could render an editable input right
//      beside the text line and still match the text assertion), so this half
//      lives in the browser, against the real DOM. The enumeration is total
//      rather than targeted precisely so a control added later (Step 2's
//      preference controls being the live example) stays inside its scope.
async function runEmail() {
  const assert = assertFor('AC18')
  const EMAIL = `gate-account-prefs-${stamp}-email@riverbed.test`

  const mc = new MongoClient(MONGO)
  await mc.connect()
  const db = mc.db()
  // Clear the auth throttles, exactly as the prefs case does: in a bare run
  // this is the second otpLogin of the same window, and without the clear it
  // dies inside the login before any assertion prints.
  await db.collection('rateLimit').deleteMany({})
  await db.collection('authOtpCounters').deleteMany({})

  const browser = await chromium.launch({ headless: true })
  // `serviceWorkers: 'block'`, same reason as the other signed-in case: a
  // worker answering for the server would hide what /account really serves.
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const page = await ctx.newPage()

  try {
    await otpLogin(page, EMAIL)
    await page.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
    await page.waitForSelector('[data-testid="signed-in"]', { timeout: 10000 })

    const signedIn = (await page.textContent('[data-testid="signed-in"]')) ?? ''
    assert(
      signedIn.includes(EMAIL),
      `the signed-in line shows the email as text (rendered: ${JSON.stringify(signedIn.trim())})`,
    )

    // The full census of editable controls on the page as rendered, not a
    // targeted probe of controls known today. `el.value` is the LIVE property
    // (a React-controlled input has no value attribute), so a control seeded
    // from state is caught too.
    const controls = await page.$$eval('input, select, textarea', (els) =>
      els.map((el) => ({
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type'),
        testid: el.getAttribute('data-testid'),
        value: 'value' in el ? String(el.value) : '',
      })),
    )
    const holding = controls.filter((c) => c.value === EMAIL)
    assert(
      holding.length === 0,
      `no input, select or textarea on /account carries the email as its value ` +
        `(${controls.length} control(s) enumerated${holding.length > 0 ? `; holding it: ${JSON.stringify(holding)}` : ''})`,
    )
  } finally {
    await browser.close()
    await mc.close()
  }
}

let notImplementedRequested = false
for (const name of toRun) {
  const c = CASES[name]
  if (!c.run) {
    if (explicit) {
      console.error(
        `gate-account-prefs: --case=${name} (${c.criterion}) is not yet implemented; it is built in a later phase-3 step. Refusing to pass vacuously.`,
      )
      notImplementedRequested = true
    } else {
      console.log(`skip: [${c.criterion}] case "${name}" not yet implemented (built in a later phase-3 step); not counted as a pass`)
    }
    continue
  }
  console.log(`case: ${name} [${c.criterion}]`)
  await c.run()
}

await cleanupRun()

if (failures.length > 0 || notImplementedRequested) {
  if (failures.length > 0) {
    const counts = new Map()
    for (const criterion of failures) counts.set(criterion, (counts.get(criterion) ?? 0) + 1)
    const grouped = [...counts.entries()].map(([criterion, n]) => `${criterion} x${n}`).join(', ')
    console.error(`gate-account-prefs: ${failures.length} failure(s) [${grouped}]`)
  }
  process.exit(1)
}
console.log('gate-account-prefs: all assertions passed')
