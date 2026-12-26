// Demo-parity Phase 2, Step 2b gate: `/demo` renders the SHARED modules.
//
// The claim this proves is structural rather than cosmetic: the reading surface
// on `/demo` is the product's own `reader/` modules driven by the fixture
// adapter, not a second implementation that looks similar. So it asserts the
// shared surfaces are present, the old hand-built body is gone, and every
// capability `/demo` turns off is actually off in the DOM.
//
// ⚠ A REAL BROWSER, NEVER `curl | grep`. A 200 lies here, and the whole surface
// is client-rendered, so curl cannot see one thing this file asserts.
//
// ⚠ EVERY ABSENCE ASSERTION IS PAIRED WITH A POSITIVE CONTROL, per the spec's
// AC 9 and AC 12 rule. An absent-testid check passes just as happily when the
// testid was renamed, so on its own it stops testing anything the moment
// somebody renames it in the shared module.
//
// ⚠ THE POSITIVE CONTROL FOR AC 12 IS THE *SAME* TESTID ON `/reader`, IN THIS
// RUN. It was two DIFFERENT testids (`nav-recently-read`, `nav-outbox`) until
// 2026-08-10, which proved only that the sidebar had rendered: renaming
// `add-feed-button` in `reader.tsx` left every absence check on `/demo` passing
// while the row still rendered on `/reader`. That is verbatim the escape hatch
// the clause was added to close, so the pairing below is per testid, not per
// sidebar.
//
// Loading `/reader` is what makes this gate a member of `pnpm gate:reader`. That
// is the derived rule working, not a side effect to route around: this file now
// asserts something about the reader, so the suite runs it.
//
// Env: BASE_URL, MAILPIT_URL and MONGODB_URL are resolved by `./lib/lane.mjs`,
// never defaulted here. Set the three together or set none of them.
import { chromium } from 'playwright'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

// The six nav rows AC 12 declares absent on `/demo`. ONE list, read twice: once
// for the absence on `/demo` and once for the presence on `/reader`. Two lists
// would let the pairing rot silently, which is the class of defect this whole
// control exists for.
const HOST_NAV_TESTIDS = ['add-feed-button', 'manage-feeds-link', 'nav-settings', 'nav-account', 'reload-app', 'logout']

let failures = 0
const assert = (cond, m, detail = '') => {
  if (cond) console.log(`ok: ${m}${detail ? ` (${detail})` : ''}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}${detail ? ` (${detail})` : ''}`)
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// The OTP sign-in the `/reader` half needs. Copied in shape from the other
// reader gates rather than shared, matching this suite's existing convention.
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

// The OTP request is rate limited, and a lane that has been running gates all
// day is over the limit before this one starts.
{
  const { MongoClient } = await import('mongodb')
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const stamp = Date.now()
// ⚠ REGISTERED HERE AND CALLED AT THE END. Both halves are the contract: the
// registration covers a fatal throw, and the returned function covers the happy
// path, which is the one that runs every time the suite does. Registering
// without calling leaks a user per run, and this gate is now a suite member.
const cleanupRun = onExitCleanupFixtures({ users: new RegExp(`gate-demo-shell-${stamp}`) })

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })

// ⚠ THE CONSOLE CHECK IS SCOPED TO THE APP ORIGIN, and it must be.
//
// An UNSCOPED console check fails on this page for a reason that is not a
// defect: `op()` fires the analytics beacons AC 15 requires, and on a machine
// with no analytics key those 401 and log "Failed to load resource". That is the
// same trap the spec already records against AC 16's traffic filter, which once
// read three analytics beacons as app writes.
//
// Uncaught EXCEPTIONS are kept unscoped. A third party cannot throw into this
// page's own error handler, so there is nothing to filter and everything to
// catch.
const consoleErrors = []
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const text = m.text()
  const location = m.location()?.url || ''
  const thirdParty = location && !location.startsWith(BASE)
  const resourceFailure = /Failed to load resource/i.test(text)
  if (thirdParty || resourceFailure) return
  consoleErrors.push(text)
})
page.on('pageerror', (e) => consoleErrors.push(`uncaught: ${String(e)}`))

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })

  // --- the shared surfaces are the ones rendering ---------------------------
  //
  // Each testid below lives in a module under `reader/`, so its presence on
  // `/demo` is the seam working. The hand-built demo had none of them.
  const sidebarSeen = await page
    .waitForSelector('[data-testid="reader-sidebar"]', { timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  assert(sidebarSeen, 'ReaderSidebar renders')
  assert(await page.locator('[data-testid="reader-toolbar"]').isVisible(), 'ReaderToolbar renders')
  assert(await page.locator('[data-testid="scope-strip"]').isVisible(), 'ReaderScopeStrip renders')
  assert(await page.locator('[data-testid="unread-list"]').isVisible(), 'ReaderItemList renders')

  const rows = await page.locator('[data-testid="unread-item"]').count()
  assert(rows === 6, 'every fixture item renders as a reader row', `${rows} rows`)

  // --- AC 12: the six absent nav rows ---------------------------------------
  //
  // Absent because the fixture adapter supplies NO nav item for them, with no
  // conditional anywhere in shared code.
  for (const testid of HOST_NAV_TESTIDS) {
    assert((await page.locator(`[data-testid="${testid}"]`).count()) === 0, `absent nav row: ${testid}`)
  }
  // The two SHARED views must still be there, rendered by the same component, so
  // the six absences above are not a sidebar that failed to render at all. This
  // is a sanity check on the sidebar, NOT AC 12's positive control; that one is
  // the per-testid pairing on `/reader` further down.
  assert((await page.locator('[data-testid="nav-recently-read"]').count()) === 1, 'the shared Recently read row IS present')
  assert((await page.locator('[data-testid="nav-outbox"]').count()) === 1, 'the shared Outbox row IS present')

  // --- the capabilities `/demo` turns off -----------------------------------
  // ⚠ `reader-theme-toggle`, NOT `theme-toggle`. From phase 3 `MarketingLayout`
  // wraps `/demo` and renders its own `theme-toggle` plus `theme-toggle-mobile`,
  // so the bare testid counts the SITE control and this assertion would fail on
  // a correct build. AC 18 gives the reader toolbar's control its own name for
  // exactly this reason.
  assert((await page.locator('[data-testid="reader-theme-toggle"]').count()) === 0, 'themeControl off: no toolbar theme control')
  assert((await page.locator('[data-testid="new-folder-button"]').count()) === 0, 'folderEditing off: no New folder')
  assert((await page.locator('[data-testid="feed-row-menu-trigger"]').count()) === 0, 'folderEditing off: no feed kebab')
  assert((await page.locator('[data-testid="folder-row-menu-trigger"]').count()) === 0, 'folderEditing off: no folder kebab')
  const draggable = await page.locator('[data-testid="feed-row"][draggable="true"]').count()
  assert(draggable === 0, 'folderEditing off: no draggable feed rows', `${draggable} draggable`)

  // --- AC 9: the hand-built demo's read model is gone -----------------------
  assert((await page.locator('[data-testid="dismiss"]').count()) === 0, 'AC 9: no Dismiss control anywhere')
  assert((await page.locator('[data-testid="mark-read"]').count()) > 0, 'positive control: the product read toggle IS present')
  assert((await page.locator('[data-testid="demo-capture"]').count()) === 0, "the hand-built demo's inline capture is gone")

  // --- the sidebar tree comes from the fixture ------------------------------
  //
  // Both fixture feeds carry a favicon in their data, so "no image" is a claim
  // about what the sidebar draws and not about a feed that had nothing to draw.
  const feedRows = await page.locator('[data-testid="feed-row"]').evaluateAll((els) =>
    els.map((el) => ({
      visible: el.checkVisibility(),
      glyphs: [...el.querySelectorAll('[data-testid="feed-glyph"]')].filter((glyph) => glyph.getBoundingClientRect().width > 0).length,
      images: el.querySelectorAll('img').length,
    })),
  )
  assert(
    feedRows.length === 2 && feedRows.every((row) => row.visible && row.glyphs === 1 && row.images === 0),
    'both fixture feeds are visible with the neutral feed glyph, and no publisher image',
    JSON.stringify(feedRows),
  )

  // --- the landmark capability ----------------------------------------------
  //
  // `/demo` renders inside `MarketingLayout` from Phase 3, which owns the page's
  // one `<main>`. A `section` with no accessible name is not exposed as a
  // landmark at all, so the label is the half that matters.
  // ⚠ THE EXPECTED COUNT CHANGED FROM 0 TO 1 AT PHASE 3 STEP 1, and the comment
  // above already predicted why while the assertion still said 0. Before the
  // wrap `/demo` had NO `<main>` at all, which satisfied `landmark: 'region'`
  // only because nothing else on the page supplied one. `MarketingLayout` now
  // does, so the page has exactly one and the reading surface is still not it.
  //
  // Asserting the count alone is not enough in either direction: 1 would also be
  // satisfied by the reading surface rendering a `<main>` while MarketingLayout
  // rendered none. So the SECOND assertion is the one carrying the capability.
  const mains = await page.locator('main').count()
  assert(mains === 1, 'landmark: the page has exactly one main', `${mains} <main>`)
  const mainsInFrame = await page.locator('[data-testid="demo-frame"] main').count()
  assert(mainsInFrame === 0, 'landmark: the reading surface is a region, not a second main', `${mainsInFrame} <main> in frame`)
  assert(
    (await page.locator('section[aria-label="Riverbed demo"]').count()) === 1,
    'landmark: the region carries its accessible name',
  )

  assert(consoleErrors.length === 0, 'no console errors', consoleErrors.slice(0, 2).join(' | '))

  // --- AC 12's positive control: the SAME six testids, present on /reader ----
  //
  // A separate context, so `/demo`'s console listener above never sees the
  // reader's traffic and the `/demo` assertions are measured on a signed-out
  // page, which is what a visitor gets.
  const readerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const readerPage = await readerCtx.newPage()
  await otpLogin(readerPage, `gate-demo-shell-${stamp}@riverbed.test`)
  await readerPage.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await readerPage.waitForSelector('[data-testid="reader-sidebar"]', { timeout: 15000 })
  for (const testid of HOST_NAV_TESTIDS) {
    assert(
      (await readerPage.locator(`[data-testid="${testid}"]`).count()) === 1,
      `AC 12 positive control: ${testid} IS present on /reader`,
    )
  }
  await readerCtx.close()
} catch (error) {
  failures += 1
  console.error('gate threw:', error?.message || error)
} finally {
  await browser.close()
  await cleanupRun()
}

if (failures > 0) {
  console.error(`gate-demo-shell: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-demo-shell: all assertions passed')
