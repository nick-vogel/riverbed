// Phase 2 (UI overhaul) Step 12 gate: collapsible sidebar (AC 25). A control
// collapses the reader sidebar to an icon rail and back, persisting the state
// PER-DEVICE in localStorage (survives a reload); the folder-group and
// feed-unread-count testids stay in the DOM either way.
//
// Reader v2 Phase 2 Step 3 (AC 12) extends this gate: the sidebar's primary
// nav (Add Feed, Manage Feeds, Recently Read, Settings, Outbox) exists and
// routes.
//
// Reader v2 Phase 2 Step 4 follow-up: migrated onto shadcn's `Sidebar`
// primitive (`[data-sidebar="sidebar"]`, not a bare `<nav>`) after Nick
// flagged the hand-rolled version's inconsistent per-row hover states and a
// collapse toggle that relocated between header/footer. The toggle is now a
// single `SidebarTrigger` living in the main column's toolbar — same spot
// regardless of collapsed/expanded state or viewport — so "beside the logo"
// is no longer the right assertion; "never moves" is.
import { chromium } from 'playwright'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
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
  console.error('gate-sidebar: cannot bootstrap admin')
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
// Registered HERE, not at the end: a gate that throws must still clean up,
// and that is the run you repeat while debugging.
const cleanupRun = onExitCleanupFixtures({ feeds: new RegExp(`gate-sidebar-${stamp}`), users: new RegExp(`gate-sidebar-${stamp}`) })

const feed = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `gate-sidebar-${stamp}.invalid/f`, url: `https://gate-sidebar-${stamp}.invalid/f`, title: 'Sidebar Outlet' },
  })
).json?.doc?.id
for (let i = 0; i < 3; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed,
      guidHash: `gate-sidebar-${stamp}-${i}`,
      title: `Sidebar fixture ${i}`,
      url: `https://gate-sidebar.invalid/${i}`,
      summary: `Fixture ${i}.`,
      publishedAt: `2026-05-0${i + 1}T00:00:00.000Z`,
    },
  })
}
assert(Boolean(feed), 'admin fixture feed + items created')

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
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()
await otpLogin(page, `gate-sidebar-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed } })

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(500)

const navWidth = () => page.locator('[data-sidebar="sidebar"]').first().evaluate((el) => el.getBoundingClientRect().width)
const pressed = () => page.getAttribute('[data-testid="sidebar-toggle"]', 'aria-pressed')
// Target the LEAF title span (exact text), not an ancestor span that also
// contains the favicon and stays visible in the collapsed rail.
const titleVisible = () => page.getByText('Sidebar Outlet', { exact: true }).first().isVisible().catch(() => false)
const testidsSurvive = async () =>
  (await page.locator('[data-testid="folder-group"]').count()) >= 1 &&
  (await page.locator('[data-testid="feed-unread-count"]').count()) >= 1

// ---- expanded initial state ----
assert((await pressed()) === 'false', 'sidebar starts expanded (toggle aria-pressed=false)')
const expandedW = await navWidth()
assert(expandedW > 180, `expanded sidebar is wide (${Math.round(expandedW)}px > 180)`)
assert(await titleVisible(), 'feed titles are visible when expanded')

// ---- AC 12/13: primary nav exists and routes (Add Feed, Manage Feeds,
// Recently Read, Settings, Outbox) ----
assert((await page.locator('[data-testid="add-feed-button"]').count()) === 1, 'Add Feed nav item present')
// Step 5 (AC 13): Add Feed opens an inline dialog instead of navigating.
await page.click('[data-testid="add-feed-button"]')
await sleep(200)
assert((await page.locator('[data-testid="add-feed-dialog"]').count()) === 1, 'Add Feed opens the inline dialog (no navigation)')
await page.keyboard.press('Escape')
await sleep(200)
assert((await page.locator('[data-testid="manage-feeds-link"]').count()) === 1, 'Manage Feeds nav item present')
// Manage Feeds is now an IN-READER main-pane view (Nick 2026-07-22), not an
// <a href="/feeds"> page nav — clicking it opens the panel in the shell and the
// sidebar stays. (Full behavior covered by gate-manage-feeds entry point 3.)
await page.click('[data-testid="manage-feeds-link"]')
await sleep(300)
assert(new URL(page.url()).pathname === '/reader', 'Manage Feeds opens in-shell (stays on /reader, no page nav)')
assert((await page.locator('[data-testid="manage-feeds-panel"]').count()) === 1, 'Manage Feeds shows its panel in the main pane')
await page.click('[data-testid="nav-recently-read"]')
await sleep(300)
assert((await page.locator('[data-testid="history-list"]').count()) === 1, 'Recently Read routes to the history view')
await page.click('[data-testid="nav-settings"]')
await sleep(300)
assert((await page.locator('[data-testid="settings-panel"]').count()) === 1, 'Settings routes to the settings view')
await page.click('[data-testid="nav-outbox"]')
await sleep(300)
assert((await page.locator('[data-testid="outbox-list"]').count()) === 1, 'Outbox routes to the outbox view')
// Account is an IN-READER main-pane view like Manage Feeds (Nick 2026-07-30).
// It gets the same coverage as its siblings for a specific reason: /account
// once had no nav entry at all and was reachable only by typing the URL, which
// shipped the OPML export control on a page nothing linked to. These asserts
// are what stop that regressing — they fail if the nav row goes missing, if the
// view branch breaks, or if 'account' is dropped from the persistence
// whitelist.
await page.click('[data-testid="nav-account"]')
await sleep(300)
assert(new URL(page.url()).pathname === '/reader', 'Account opens in-shell (stays on /reader, no page nav)')
assert((await page.locator('[data-testid="account-panel"]').count()) === 1, 'Account shows its panel in the main pane')
assert((await page.locator('[data-testid="feed-row-all"]').count()) === 1, 'Account: the sidebar stays visible (All row still present)')
assert((await page.getAttribute('[data-testid="nav-account"]', 'data-active')) === 'true', 'Account: the nav item is marked active')
// The export control is the reason this row exists — assert it is actually
// reachable from the sidebar, not merely that some panel rendered.
assert(
  (await page.locator('[data-testid="export-subscriptions"]').count()) === 1,
  'Account: the OPML export control is reachable from the sidebar',
)
// Reachable is not the same as working. Nothing else exercises the seam
// between this button and its route: gate-opml-export drives
// /app-feeds/export-opml by direct fetch, so a typo in the fetch URL inside
// exportOpml would 404 for every real user with all of those asserts still
// green. Click it for real and check what the browser actually saves.
let downloadName = null
try {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.click('[data-testid="export-subscriptions"] button'),
  ])
  downloadName = download.suggestedFilename()
} catch {
  downloadName = null
}
assert(
  downloadName !== null && /^riverbed-subscriptions-\d{4}-\d{2}-\d{2}\.opml$/.test(downloadName),
  `Account: Download OPML saves a dated .opml file (${downloadName ?? 'no download fired'})`,
)
// The view survives a reload (persisted), and STILL inside the reader shell.
await page.reload({ waitUntil: 'networkidle' })
await sleep(600)
assert((await page.locator('[data-testid="account-panel"]').count()) === 1, 'Account: the view survives a reload')
assert((await page.locator('[data-testid="feed-row-all"]').count()) === 1, 'Account: sidebar still present after reload')
// The standalone /account route is what the commit keeps alive for direct
// links and bookmarks, so assert it still renders rather than trusting it.
await page.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
await sleep(400)
assert((await page.locator('[data-testid="account-panel"]').count()) === 1, 'Account: the standalone /account route still renders the panel')
assert(
  (await page.locator('[data-testid="export-subscriptions"]').count()) === 1,
  'Account: the standalone route carries the export control too',
)
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(600)
// Back to the unread view for the remaining assertions below.
await page.click('[data-testid="feed-row-all"]')
await sleep(300)

// ---- AC 12: ONE collapse toggle, in the main toolbar (not the sidebar
// itself), so it never relocates the way the old header/footer-swapping
// toggle did. Its absolute x DOES shift with the sidebar's own width (it
// sits right at the sidebar's edge, and main content reflows left when the
// rail shrinks) — the stable property is that it's ALWAYS immediately
// adjacent to the sidebar's right edge, not stuck under the logo or
// jumping to a different row. ----
assert((await page.locator('[data-testid="sidebar-toggle"]').count()) === 1, 'exactly one collapse toggle in the DOM')
const toggleAdjacentToSidebar = async () => {
  const sidebarBox = await page.locator('[data-sidebar="sidebar"]').first().boundingBox()
  const toggleBox = await page.locator('[data-testid="sidebar-toggle"]').boundingBox()
  return Boolean(sidebarBox) && Boolean(toggleBox) && Math.abs(toggleBox.x - sidebarBox.width) < 24
}
assert(await toggleAdjacentToSidebar(), 'expanded: toggle sits immediately beside the sidebar edge')

// ---- collapse ----
await page.click('[data-testid="sidebar-toggle"]')
await sleep(300)
assert((await pressed()) === 'true', 'collapse: toggle aria-pressed=true')
const collapsedW = await navWidth()
assert(collapsedW < 100, `collapse: sidebar shrinks to an icon rail (${Math.round(collapsedW)}px < 100)`)
assert(!(await titleVisible()), 'collapse: feed titles are hidden')
assert(await testidsSurvive(), 'collapse: folder-group + feed-unread-count testids still in the DOM')
assert(await toggleAdjacentToSidebar(), 'collapsed: toggle still sits immediately beside the (now narrow) sidebar edge, same relative spot')

// ---- persistence across reload (per-device localStorage) ----
await page.reload({ waitUntil: 'networkidle' })
await sleep(500)
assert((await pressed()) === 'true', 'reload: collapsed state persisted (aria-pressed=true)')
assert((await navWidth()) < 100, 'reload: sidebar is still the icon rail')

// ---- expand affordance works ----
await page.click('[data-testid="sidebar-toggle"]')
await sleep(300)
assert((await pressed()) === 'false', 'expand: toggle aria-pressed=false')
assert((await navWidth()) > 180, 'expand: sidebar is wide again')
assert(await titleVisible(), 'expand: feed titles are visible again')

// ---- AC 19, THE MD-AND-ABOVE HALF: A SELECTION MUST CHANGE NOTHING ABOUT THE
// SIDEBAR HERE ----
//
// `closeMobileForSelection` in `ui/sidebar.tsx` returns early on `!isMobile`,
// and this is the assertion that pins that early return. Nothing in the repo
// covered it before: every other AC 19 assertion runs below the css md, so a
// build that collapsed or unmounted the sidebar on every selection at every
// width was green across the whole suite.
//
// NO NEW VIEWPORT MECHANISM, AND NONE IS NEEDED. This context is the file's
// main one, `browser.newContext({ viewport: { width: 1280, height: 900 } })`,
// running at the browser's DEFAULT font size where `48rem` is 768px, so 1280
// clears the css md by a wide margin. It already drives the sidebar and it
// already has one subscribed feed. The `setViewportSize` calls further down
// belong to the md-crossing legs and are not the mechanism here.
//
// ⚠ THE SUBJECT IS `feed-row`, NOT `feed-row-all`, and that is a placement
// requirement rather than a preference.
//
// This phase clicks `feed-row` in exactly two places: here, and the mobile
// `selectionCloses` leg below (`tapInDrawer('feed-row')`). What makes the choice
// safe is not the number of clicks, it is that NO PRE-EXISTING click targets
// `feed-row`, so a mutation at that call site reds this phase's own two legs and
// no assertion that was already here. Review round 2 caught the cascade this
// avoids: a shared subject takes `'collapse: toggle aria-pressed=true'` down
// too, and a mutation that reds an unrelated assertion proves nothing about its
// target.
//
// It sits AFTER the expand block above for the other half of the same reason: no
// later assertion in this context reads the desktop `open` state that a mutated
// click would flip.
//
// ⚠ AND THE GREP THAT SEEMED TO VERIFY THIS WAS ANCHORED TO ONE SYNTAX. Against
// `dc941e3`, before this comment existed, `grep -c 'feed-row"'` returned 1: it
// cannot see the `tapInDrawer` call, which interpolates the testid rather than
// quoting it inline. Dropping the anchor is not the fix either. The bare
// `grep -c 'feed-row'` returned 11 there, counting `feed-row-all` and
// `feed-row-menu-trigger`, two other testids. Anchor to the syntax the
// identifier appears in, then negative-control the pattern BOTH ways: it must
// match the interpolated call site, and it must not match a longer testid that
// merely starts the same. The counts are pinned to a commit deliberately. A live
// count of a file, written inside that file, falsifies itself on the next edit,
// which is how this passage got here.
//
// ⚠ THE PRECONDITION IS VISIBILITY, NOT A COUNT. A `feed-row` inside a
// collapsed folder group is still in the DOM and is not clickable, so
// `count() === 1` would pass straight through a row nothing could click and the
// assertion below would then be measuring a click that never landed.
{
  const feedRow = page.locator('[data-testid="feed-row"]').first()
  if (!(await feedRow.isVisible().catch(() => false))) {
    // Expand the containing folder. Today's fixture ships it open, so this is
    // never reached; it is here so a fixture that ever ships one collapsed
    // fails on the assertion rather than on an unclickable row.
    await page.locator('[data-testid="folder-toggle"]').first().click({ timeout: 5000 }).catch(() => {})
    await sleep(300)
  }
  const rowVisible = await feedRow.isVisible().catch(() => false)
  const beforeWidth = await navWidth()
  assert(
    rowVisible && beforeWidth > 180,
    `precondition: above the css md a feed row is visible and the sidebar is expanded (row ${rowVisible}, ${Math.round(beforeWidth)}px)`,
  )

  const clickedFeed = await feedRow.getAttribute('data-feed-id', { timeout: 5000 }).catch(() => null)
  await feedRow.click({ timeout: 5000 }).catch(() => {})
  await sleep(300)
  // A click that never landed leaves the width unchanged too.
  const selectedFeed = new URL(page.url()).searchParams.get('feed')
  assert(
    Boolean(clickedFeed) && selectedFeed === clickedFeed,
    `precondition: the click selected the feed (?feed=${selectedFeed}, expected ${clickedFeed})`,
  )
  // BOUNDED AND NULL-TOLERANT. If the selection unmounted the sidebar, the read
  // has to come back as "gone" and red this assertion by name; `navWidth`'s
  // unbounded `evaluate` would instead throw a `TimeoutError` 30 seconds later
  // and take the failure summary with it. A hidden or detached element gives a
  // null box, which is the end state this predicate has to reject.
  const afterBox = await page.locator('[data-sidebar="sidebar"]').first().boundingBox({ timeout: 3000 }).catch(() => null)
  const afterOnScreen = Boolean(afterBox) && afterBox.width > 0 && afterBox.height > 0
  const afterWidth = afterBox ? afterBox.width : 0
  assert(
    afterOnScreen && Math.abs(afterWidth - beforeWidth) < 1,
    `selecting a feed at or above md leaves the sidebar visible at an unchanged width (${Math.round(beforeWidth)}px -> ${Math.round(afterWidth)}px, on screen ${afterOnScreen})`,
  )
}

// ---- the `md` breakpoint is in rem, so the sidebar must switch on rem ----
//
// `globals.css` declares `--breakpoint-md: 48rem`, which Tailwind builds the `md:`
// variant from, and `rem` in a media query resolves against the
// browser's DEFAULT font size, not the page's. So the CSS `md` boundary MOVES
// with the reader's font setting: at Chrome's "Very large" (24px) it is 1152px.
//
// `useIsMobile` used to hardcode 768 and read `window.innerWidth`. In a 1000px
// window at a 24px default font it therefore returned false, `Sidebar` rendered
// its DESKTOP branch, and that branch's root is `hidden ... md:block` — which did
// not apply either, because 1000 < 1152. The mobile `Sheet` was never rendered,
// so there was no other surface, and the lone `SidebarTrigger` toggled a
// `display:none` element. Feeds, folders, All Unread, Saved, Outbox and settings
// were all unreachable, with nothing thrown and nothing logged, for exactly the
// low-vision readers most likely to have raised their font size.
//
// Runs in its own browser because the default font size is a launch-time Blink
// setting, not a context option, and reuses this run's session rather than
// paying for a second OTP round trip.
{
  const state = await ctx.storageState()
  const bigFont = await chromium.launch({ headless: true, args: ['--blink-settings=defaultFontSize=24'] })
  try {
    const bigCtx = await bigFont.newContext({ viewport: { width: 1000, height: 840 }, storageState: state })
    const bigPage = await bigCtx.newPage()
    await bigPage.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
    // WAIT ON AN OBSERVABLE STATE, not on a fixed sleep. This is a cold second
    // browser sharing the box with the dev server and Mongo, so a timer that is
    // comfortable for the main context is marginal here. The toggle is
    // server-rendered, so `isVisible()` passes before hydration and the click
    // would be a no-op — a FAIL that says nothing about the breakpoint.
    //
    // Once `useIsMobile` resolves true the Sheet branch renders, and a closed
    // Sheet is unmounted, so `[data-sidebar="sidebar"]` going to zero proves
    // both that hydration finished and that the mobile branch was chosen.
    await bigPage
      .waitForFunction(() => document.querySelectorAll('[data-sidebar="sidebar"]').length === 0, null, { timeout: 10000 })
      .catch(() => {})

    // Preconditions: the enlarged font actually took effect, and this width is
    // genuinely BELOW the css md, where a 768px literal would disagree. Without
    // these the whole block could pass while testing nothing, on a browser that
    // ignored the flag.
    const media = await bigPage.evaluate(() => ({
      token: getComputedStyle(document.documentElement).getPropertyValue('--breakpoint-md').trim(),
      belowMd: !window.matchMedia('(min-width: 48rem)').matches,
      width: window.innerWidth,
    }))
    assert(media.token === '48rem', `the md breakpoint is declared in rem, so it tracks the reader's font size (${media.token})`)
    assert(
      media.belowMd && media.width >= 768,
      `precondition: at ${media.width}px with a 24px default font the reader is still BELOW the css md (belowMd ${media.belowMd})`,
    )

    // Driven through the SAME control the reader has: the one `SidebarTrigger`.
    // Below `md` the sidebar is a `Sheet`, so `[data-sidebar="sidebar"]` does not
    // exist until it is opened — asserting on it cold would fail against correct
    // code. The question this leg asks is not "is the sidebar on screen" but
    // "can the reader GET to the nav", which is what the defect took away.
    const trigger = bigPage.locator('[data-testid="sidebar-toggle"]').first()
    assert(await trigger.isVisible(), 'precondition: the sidebar toggle is visible below the css md')
    // The trigger is a DISCLOSURE on this branch, so it must announce the state
    // that actually moves. It used to carry the desktop collapse state, which
    // `toggleSidebar` never touches on mobile, so it read "not pressed" with the
    // drawer open and announced nothing on open or close.
    assert(
      (await trigger.getAttribute('aria-expanded')) === 'false' && (await trigger.getAttribute('aria-pressed')) === null,
      `below the css md the toggle announces expanded state, not a stale pressed state (expanded ${await trigger.getAttribute('aria-expanded')}, pressed ${await trigger.getAttribute('aria-pressed')})`,
    )
    await trigger.click()
    await bigPage.waitForSelector('[data-sidebar="sidebar"]', { state: 'visible', timeout: 10000 }).catch(() => {})
    assert((await trigger.getAttribute('aria-expanded')) === 'true', 'and it reports aria-expanded=true once the drawer is open')

    // Asserted as geometry, never as markup presence. The defect rendered the
    // DESKTOP branch into a `display:none` element, so every testid was still in
    // the DOM and a `count() === 1` check would have passed straight through it.
    const navReachable = await bigPage
      .locator('[data-sidebar="sidebar"]')
      .first()
      .evaluate((el) => {
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none'
      })
      .catch(() => false)
    assert(navReachable, 'opening the sidebar below the css md actually puts nav on screen, not a display:none desktop branch')
    assert(
      await bigPage.locator('[data-testid="add-feed-button"]').first().isVisible(),
      'and its primary nav items are operable there (Add Feed is visible, not merely present in the DOM)',
    )

    // GROWING PAST THE CSS MD CLOSES THE DRAWER AND RETURNS FOCUS. Without this
    // the Sheet unmounted with `openMobile` still true: focus fell to `<body>`,
    // so the next Tab restarted from the top of the document, and narrowing the
    // window again re-opened the drawer unbidden off the stale `true`.
    {
      await bigPage.focus('[data-testid="add-feed-button"]')
      const before = await bigPage.evaluate(() => document.activeElement?.getAttribute('data-testid'))
      assert(before === 'add-feed-button', `precondition: focus is inside the drawer before the resize (${before})`)

      // 1200 clears the css md at this font size (48rem = 1152px at 24px).
      await bigPage.setViewportSize({ width: 1200, height: 840 })
      await bigPage
        .waitForFunction(() => !document.querySelector('[data-sidebar="sidebar"][data-mobile="true"]'), null, { timeout: 10000 })
        .catch(() => {})

      // WAITED FOR, not sampled once. The `waitForFunction` above resolves in the
      // mutation phase, the moment the Sheet leaves the DOM, but the focus
      // restore lands a frame after React's PASSIVE flush. When React defers that
      // flush to a later scheduler task the rAF falls into the next frame (~16ms)
      // while an evaluate round trip is 1-5ms, so a single sample could report
      // body against a CORRECT build. That is a flake that fails the gate on good
      // code, which is worse than no assertion, because it teaches you to re-run.
      await bigPage
        .waitForFunction(() => document.activeElement === document.querySelector('[data-sidebar="trigger"]'), null, { timeout: 5000 })
        .catch(() => {})

      const after = await bigPage.evaluate(() => ({
        sheetGone: !document.querySelector('[data-sidebar="sidebar"][data-mobile="true"]'),
        onTrigger: document.activeElement === document.querySelector('[data-sidebar="trigger"]'),
        onBody: document.activeElement === document.body,
        id: document.activeElement?.getAttribute('data-testid'),
      }))
      // A PRECONDITION, not coverage of the close effect — mutation-tested and
      // labelled accordingly. Deleting the effect still passes this, because
      // React unmounts the whole mobile branch the moment `isMobile` flips, so
      // the Sheet leaves the DOM either way. What the effect actually changes is
      // the two assertions below it: whether `openMobile` was cleared, and where
      // focus ended up.
      assert(after.sheetGone, 'precondition: the mobile drawer is off screen once the viewport clears the css md')
      assert(after.onTrigger && !after.onBody, `growing past the css md returns focus to the toggle, not body (trigger ${after.onTrigger}, body ${after.onBody}, ${after.id})`)

      // And the stale-open check: back below md, the drawer must NOT reappear on
      // its own. This is what the uncleared `openMobile` did.
      await bigPage.setViewportSize({ width: 1000, height: 840 })
      // WAITED FOR, not slept through, so a slow machine waits instead of racing.
      await bigPage
        .waitForFunction(() => document.querySelector('[data-sidebar="sidebar"]') === null, null, { timeout: 5000 })
        .catch(() => {})
      // CHECKED AS "the mobile branch is back AND the drawer is shut", in one
      // expression. Testing only for the absence of the open drawer would be
      // satisfied just as well by the app never returning to the mobile branch,
      // so it would pass while testing nothing. The desktop branch ALWAYS renders
      // a `[data-sidebar="sidebar"]` element (the only attribute-free variant is
      // `collapsible="none"`, unused here), so its total absence proves the
      // mobile branch is active; a closed Sheet renders none, which proves the
      // drawer did not re-open.
      //
      // Paired with a POSITIVE companion, because an absence assertion is also
      // satisfied by the shell not rendering at all — an error boundary blanking
      // the provider after the resize would otherwise read as a pass.
      const backDown = await bigPage.evaluate(() => {
        const trigger = document.querySelector('[data-sidebar="trigger"]')
        return {
          noSidebar: document.querySelector('[data-sidebar="sidebar"]') === null,
          triggerLive: Boolean(trigger) && trigger.getBoundingClientRect().width > 0,
          expanded: trigger?.getAttribute('aria-expanded'),
        }
      })
      assert(
        backDown.noSidebar,
        `coming back below md leaves the drawer shut, not re-opened off a stale openMobile (noSidebar ${backDown.noSidebar})`,
      )
      assert(
        backDown.triggerLive && backDown.expanded === 'false',
        `and the shell is still live there, reporting a closed disclosure (trigger ${backDown.triggerLive}, expanded ${backDown.expanded})`,
      )
    }

    // THE KEYBOARD PATH ORPHANS FOCUS TOO, and the restore has to cover it.
    //
    // This leg exists because a review argued the opposite: that opening with
    // Cmd+B from an article and then widening past md would see Radix return
    // focus to the article, and the restore would then STEAL it to the toggle.
    // Written as that assertion, this leg failed — focus was on the toggle with
    // the article never getting it back.
    //
    // Radix does not restore here, and the reason is structural. Its dialog
    // wires `onCloseAutoFocus` to `preventDefault()` plus
    // `context.triggerRef.current?.focus()`, and `triggerRef` is null because
    // the Sheet is rendered with no `DialogTrigger` (see the `Sheet` above). So
    // the default restore is SUPPRESSED and the explicit one focuses nothing.
    //
    // ⚠ THE PRE-OPEN ELEMENT IS NO LONGER DISCARDED, and the assertion at the
    // bottom of this leg was rewritten when that changed. `Sidebar` now captures
    // the pre-open element in its own `onOpenAutoFocus` (Radix dispatches that
    // event before the focus scope pulls focus in, so it is the last moment the
    // element is still current) and re-focuses it from an explicit
    // `onCloseAutoFocus`. So widening past md returns the reader to the article
    // they came from, and the toggle is now the FALLBACK for when that element
    // is no longer focusable, not the destination. The trigger fallback has its
    // own assertion below the css md, where it is the only thing that can move
    // focus off `<body>`.
    {
      // A focusable in the main pane, found rather than hardcoded so this does
      // not rot against the reader's markup.
      const parked = await bigPage.evaluate(() => {
        const el = [...document.querySelectorAll('a[href], button')].find(
          (n) => !n.closest('[data-sidebar]') && n.getBoundingClientRect().width > 0,
        )
        if (!el) return null
        el.setAttribute('data-focus-probe', '1')
        el.focus()
        return document.activeElement === el
      })
      assert(parked === true, `precondition: focus parked on a main-pane control outside the sidebar (${parked})`)

      await bigPage.keyboard.press('Control+b')
      await bigPage.waitForSelector('[data-sidebar="sidebar"][data-mobile="true"]', { state: 'visible', timeout: 5000 }).catch(() => {})
      assert(
        await bigPage.evaluate(() => Boolean(document.querySelector('[data-sidebar="sidebar"][data-mobile="true"]'))),
        'precondition: the keyboard shortcut opened the drawer',
      )

      await bigPage.setViewportSize({ width: 1200, height: 840 })
      await bigPage
        .waitForFunction(() => !document.querySelector('[data-sidebar="sidebar"][data-mobile="true"]'), null, { timeout: 5000 })
        .catch(() => {})
      // WAITED FOR FIRST, THEN SETTLED. Two things move focus on this path and
      // they run in that order: the restore frame in `SidebarProvider` finds
      // `<body>` and focuses the trigger, then Radix dispatches the drawer's
      // unmount autofocus from a `setTimeout(0)` and `onCloseAutoFocus` moves
      // focus on to the captured opener. Sampling between the two reads the
      // trigger, which is a real intermediate state and not the answer. The
      // sleep stays after the wait so the read is of the FINAL resting place
      // even on a build that resolves the wait early.
      await bigPage
        .waitForFunction(() => document.activeElement?.getAttribute('data-focus-probe') === '1', null, { timeout: 5000 })
        .catch(() => {})
      await sleep(300)

      // A POST-RESIZE PRECONDITION, and it is what separates two failures that
      // otherwise read identically. `isFocusRestorable` in `ui/sidebar.tsx`
      // rejects an opener that is detached or sits in a `display: none`
      // subtree, and on that rejection the close CORRECTLY falls through to the
      // trigger. So without this read, a main pane that happened to re-render
      // the probe away across the resize would be reported as "the restore is
      // wrong" when the restore did exactly what it should.
      const probeAlive = await bigPage.evaluate(() => {
        const probe = document.querySelector('[data-focus-probe="1"]')
        return {
          connected: Boolean(probe?.isConnected),
          visible: probe instanceof HTMLElement && probe.offsetParent !== null,
          id: probe ? probe.getAttribute('data-testid') || probe.tagName.toLowerCase() : null,
        }
      })
      assert(
        probeAlive.connected && probeAlive.visible,
        `precondition: the pre-open element outlived the resize still focusable (${probeAlive.id}, connected ${probeAlive.connected}, visible ${probeAlive.visible})`,
      )

      const rested = await bigPage.evaluate(() => {
        const active = document.activeElement
        return {
          onProbe: active?.getAttribute('data-focus-probe') === '1',
          onTrigger: active === document.querySelector('[data-sidebar="trigger"]'),
          onBody: active === document.body,
          id: active ? active.getAttribute('data-testid') || active.tagName.toLowerCase() : null,
        }
      })
      // `onProbe` IS THE PREDICATE NOW, and `onTrigger` is what it used to be.
      // The probe is chosen with `!n.closest('[data-sidebar]')`, so `onProbe`
      // already rejects both null end states on its own: `<body>` carries no
      // `data-focus-probe`, and neither does the trigger. Adding `!onBody` to
      // the predicate would be a term that cannot fail unless `onProbe` already
      // has, which on a gate reads as coverage and is not. So both are
      // REPORTED in the message and neither is asserted twice.
      //
      // What this pins is `onCloseAutoFocus`'s link 1b, the opener restore. With
      // that link deleted the trigger fallback still runs and focus lands on the
      // toggle, which is why the old form of this assertion stayed green through
      // the whole gap it was documenting.
      assert(
        rested.onProbe,
        `widening past md after a keyboard open returns focus to the pre-open element, not the toggle and not body (probe ${rested.onProbe}, trigger ${rested.onTrigger}, body ${rested.onBody}, resting on ${rested.id})`,
      )
    }

    // ---- AC 19: A SELECTION IN THE MOBILE DRAWER CLOSES IT, AND FOCUS LANDS
    // IN THE REGION THAT SELECTION SCOPED ----
    //
    // Below the css md the drawer is MODAL: it covers the very surface a
    // selection scopes. So a feed tap that left it up scoped a list the reader
    // cannot see, behind a scrim nobody asked to keep, and the only way out was
    // a second gesture at the scrim. That is the state this block rejects.
    //
    // Six selection targets close it, and each one gets its own assertion rather
    // than one assertion over a loop's worth of targets. They do not share a
    // handler (three go through `onSelectScope`, two through
    // `onSelectSharedView`, one is a `DropdownMenuItem`), so a single assertion
    // over the set would go green while five of the six were broken.
    //
    // Runs at THIS page's viewport, which is the 1000x840 big-font one: `48rem`
    // resolves against the browser's 24px default font size, so 1000px is below
    // the css md even though it is nowhere near a phone. No new viewport
    // mechanism is introduced for this, deliberately.
    {
      // BACK BELOW THE CSS MD FIRST. The keyboard leg above left this page at
      // 1200, which is the DESKTOP branch, and `closeMobileForSelection` is a
      // deliberate no-op there. Every assertion in this block would pass by
      // doing nothing.
      await bigPage.setViewportSize({ width: 1000, height: 840 })
      await bigPage
        .waitForFunction(() => document.querySelector('[data-sidebar="sidebar"]') === null, null, { timeout: 5000 })
        .catch(() => {})
      // The same pairing the md-crossing block above settled on: the total
      // absence of `[data-sidebar="sidebar"]` proves the mobile branch is
      // active (the desktop branch always renders one), and a live trigger
      // proves the shell is still there rather than blanked by an error
      // boundary, which an absence read alone would accept.
      const mobileBranch = await bigPage.evaluate(() => {
        const trigger = document.querySelector('[data-sidebar="trigger"]')
        return {
          noSidebar: document.querySelector('[data-sidebar="sidebar"]') === null,
          triggerLive: Boolean(trigger) && trigger.getBoundingClientRect().width > 0,
        }
      })
      assert(
        mobileBranch.noSidebar && mobileBranch.triggerLive,
        `precondition: back below the css md the sidebar is a closed drawer with a live trigger (noSidebar ${mobileBranch.noSidebar}, trigger ${mobileBranch.triggerLive})`,
      )

      const DRAWER = '[data-sidebar="sidebar"][data-mobile="true"]'
      const drawer = bigPage.locator(DRAWER)
      // HOW LONG A CLOSE IS GIVEN TO HAPPEN, and it is ONE constant on purpose.
      // The positive legs below wait up to this long FOR a close; the negative
      // waits the same span and requires that no close arrived in it. Two
      // literals that happened to agree would drift the moment one was tuned,
      // and the negative is only as strong as the positive's window is long, so
      // the relationship is written down instead of remembered.
      const SELECTION_CLOSE_WINDOW_MS = 5000
      // BOUNDED, EVERY ONE OF THEM. A missing element here must red by name in
      // the assertion that follows, not throw an uncaught `TimeoutError` 30
      // seconds later and take the failure summary with it.
      const openDrawer = async () => {
        await bigPage.locator('[data-testid="sidebar-toggle"]').first().click({ timeout: 5000 }).catch(() => {})
        await drawer.first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
      }

      // ONE ROUTINE, SIX TARGETS, AND IT IS SHAPED AS A TRANSITION because that
      // is what each of these is. So it carries a NAMED PRECONDITION for the
      // start state (the drawer really open, and focus not already resting on
      // the region the selection is about to scope) and a predicate that rejects
      // the null end state as well as the wrong one: `<body>` fails it, and so
      // does a region that never mounted.
      //
      // The region-present term is not decoration. `Sidebar`'s close chain has a
      // defined outcome for a missing region (it falls to the trigger), so
      // "focus is not on the region" is reachable without any defect, and a
      // predicate that only compared `activeElement` would report that as a
      // focus bug.
      const selectionCloses = async (message, region, activate) => {
        await openDrawer()
        const before = await bigPage.evaluate(
          ({ drawerSel, region }) => {
            const target = document.querySelector(`[data-testid="${region}"]`)
            return {
              drawerOpen: Boolean(document.querySelector(drawerSel)),
              onRegion: Boolean(target) && document.activeElement === target,
            }
          },
          { drawerSel: DRAWER, region },
        )
        assert(
          before.drawerOpen && !before.onRegion,
          `precondition: the drawer is open and focus is not already on ${region} (open ${before.drawerOpen}, on region ${before.onRegion})`,
        )

        await activate()
        await bigPage
          .waitForFunction(
            ({ drawerSel, region }) => {
              const target = document.querySelector(`[data-testid="${region}"]`)
              return !document.querySelector(drawerSel) && Boolean(target) && document.activeElement === target
            },
            { drawerSel: DRAWER, region },
            { timeout: SELECTION_CLOSE_WINDOW_MS },
          )
          .catch(() => {})
        const after = await bigPage.evaluate(
          ({ drawerSel, region }) => {
            const target = document.querySelector(`[data-testid="${region}"]`)
            const active = document.activeElement
            return {
              drawerGone: !document.querySelector(drawerSel),
              regionPresent: Boolean(target),
              onRegion: Boolean(target) && active === target,
              onBody: active === document.body,
              id: active ? active.getAttribute('data-testid') || active.tagName.toLowerCase() : null,
            }
          },
          { drawerSel: DRAWER, region },
        )
        assert(
          after.drawerGone && after.regionPresent && after.onRegion && !after.onBody,
          `${message} (drawer gone ${after.drawerGone}, ${region} present ${after.regionPresent}, focused ${after.onRegion}, body ${after.onBody}, resting on ${after.id})`,
        )
      }

      const tapInDrawer = (testid) => async () => {
        await bigPage.locator(`${DRAWER} [data-testid="${testid}"]`).first().click({ timeout: 5000 }).catch(() => {})
      }

      await selectionCloses('selecting Recently read on mobile closes the drawer and moves focus into the history list', 'history-list', tapInDrawer('nav-recently-read'))
      await selectionCloses('selecting Outbox on mobile closes the drawer and moves focus into the outbox list', 'outbox-list', tapInDrawer('nav-outbox'))
      await selectionCloses('selecting All on mobile closes the drawer and moves focus into the unread list', 'unread-list', tapInDrawer('feed-row-all'))
      await selectionCloses('selecting a folder on mobile closes the drawer and moves focus into the scoped list', 'unread-list', tapInDrawer('folder-row'))
      await selectionCloses('selecting a feed on mobile moves focus into the scoped list', 'unread-list', tapInDrawer('feed-row'))

      // THE POSITIVE HALF OF THE KEBAB PAIR. Its subject is a menu ITEM, and so
      // is the negative's, which is the whole point of the pair: the two sit in
      // the SAME feed kebab, so together they discriminate between two items in
      // one menu. A negative written against the kebab TRIGGER would only
      // discriminate between a menu and a row, which is a different and much
      // weaker claim than the per-item one AC 19 actually makes.
      //
      // The menu content is portalled out of the drawer, so `open-feed` is
      // located at page scope while the trigger that reveals it is scoped to the
      // drawer.
      await selectionCloses('choosing Open feed in the feed kebab closes the drawer and moves focus into the unread list', 'unread-list', async () => {
        await bigPage.locator(`${DRAWER} [data-testid="feed-row-menu-trigger"]`).first().click({ timeout: 5000 }).catch(() => {})
        await bigPage.locator('[data-testid="open-feed"]').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
        await bigPage.locator('[data-testid="open-feed"]').first().click({ timeout: 5000 }).catch(() => {})
      })

      // THE NEGATIVE, AND IT REQUIRES BOTH HALVES.
      //
      // ⚠ "THE DRAWER IS STILL OPEN" ON ITS OWN ASSERTS NOTHING HERE. A menu
      // item sits behind a trigger, so the click can fail to land for half a
      // dozen ordinary reasons (the menu never opened, the portal moved, the
      // item scrolled out of the content) and every one of them leaves the
      // drawer open, which is exactly what a bare negative is looking for. So
      // this one also requires the item to have RUN, proved by the visible
      // in-place evidence it leaves: `rename-input`, the inline rename field
      // that replaces the feed row.
      //
      // `rename-feed` is the subject rather than `unsubscribe-feed`, the other
      // candidate in this kebab, for two reasons. Unsubscribe runs with no
      // confirmation and would delete the very feed the positive above needs,
      // and it leaves no in-place evidence to require.
      //
      // SCOPED TO THE DRAWER. `ManageFeedsPanel` renders a `rename-input` of its
      // own, so an unscoped locator can resolve two elements: Playwright's
      // strict mode rejects that outright and a `.count()` silently counts both.
      {
        await openDrawer()
        const beforeRename = await bigPage.evaluate((drawerSel) => ({
          drawerOpen: Boolean(document.querySelector(drawerSel)),
          renameFields: document.querySelectorAll(`${drawerSel} [data-testid="rename-input"]`).length,
        }), DRAWER)
        assert(
          beforeRename.drawerOpen && beforeRename.renameFields === 0,
          `precondition: the drawer is open and no rename field is showing before Rename is chosen (open ${beforeRename.drawerOpen}, fields ${beforeRename.renameFields})`,
        )

        await bigPage.locator(`${DRAWER} [data-testid="feed-row-menu-trigger"]`).first().click({ timeout: 5000 }).catch(() => {})
        await bigPage.locator('[data-testid="rename-feed"]').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
        await bigPage.locator('[data-testid="rename-feed"]').first().click({ timeout: 5000 }).catch(() => {})
        await bigPage
          .locator(`${DRAWER} [data-testid="rename-input"]`)
          .first()
          .waitFor({ state: 'visible', timeout: 5000 })
          .catch(() => {})

        // ⚠ THE CLOSE IS WAITED OUT, NOT SAMPLED, AND DELETING THIS WAIT PUTS
        // THE DEFECT STRAIGHT BACK. Do not "simplify" it into a read.
        //
        // This is what mutation 6 caught, and it caught it here and nowhere
        // else. That mutation moves `closeDrawerInto('unread')` off `open-feed`
        // and onto `rename-feed`, so the positive above lost a close it should
        // have and redded, while THIS assertion reported `open true` on a build
        // where Rename demonstrably closes the drawer. It certified the exact
        // defect it exists to catch.
        //
        // The cause was an ASYMMETRY between the two halves of the pair. The
        // positive gives a close a full `SELECTION_CLOSE_WINDOW_MS` to arrive
        // before it reads. The negative waited only for `rename-input`, which
        // renders synchronously, so it read while a close was still in flight:
        // the Sheet's exit animation had not removed the node yet and
        // `document.querySelector(DRAWER)` still answered. A snapshot taken
        // inside a transition cannot tell "open" from "closing", so the
        // predicate could not reject a close at all.
        //
        // The wait is INVERTED, which is the whole mechanism: it waits FOR the
        // drawer to go, and the assertion requires that wait to TIME OUT. So
        // "the drawer is still open" is a measured steady state held for as
        // long as the positive's own window, not a moment sampled early. The
        // cost is that this leg always spends that window on a correct build,
        // which is the price of the negative meaning anything.
        const drawerClosedInWindow = await bigPage
          .waitForFunction((drawerSel) => !document.querySelector(drawerSel), DRAWER, { timeout: SELECTION_CLOSE_WINDOW_MS })
          .then(() => true)
          .catch(() => false)

        const afterRename = await bigPage.evaluate((drawerSel) => ({
          drawerOpen: Boolean(document.querySelector(drawerSel)),
          renameFields: document.querySelectorAll(`${drawerSel} [data-testid="rename-input"]`).length,
        }), DRAWER)
        // The `renameFields === 1` half is unchanged and is still the half that
        // proves the item RAN rather than the click having missed. It is the
        // drawer-state half that needed the window.
        assert(
          !drawerClosedInWindow && afterRename.drawerOpen && afterRename.renameFields === 1,
          `a kebab item that acts on the tree leaves the drawer open, and it really ran (closed within ${SELECTION_CLOSE_WINDOW_MS}ms ${drawerClosedInWindow}, open ${afterRename.drawerOpen}, rename field ${afterRename.renameFields})`,
        )

        // Put the row back and shut the drawer, so the fallback leg below opens
        // an ordinary one rather than one with a rename field in it.
        await bigPage.locator(`${DRAWER} [data-testid="cancel-rename"]`).first().click({ timeout: 5000 }).catch(() => {})
        await bigPage.keyboard.press('Escape')
        await bigPage
          .waitForFunction((drawerSel) => !document.querySelector(drawerSel), DRAWER, { timeout: 5000 })
          .catch(() => {})
      }

      // ---- AC 30: THE THREE HOST NAV ROWS ----
      //
      // APPENDED BESIDE PHASE 4's LEGS AND REUSING THEM. `selectionCloses` and
      // `tapInDrawer` above are unchanged: these three rows are the same
      // transition the five shared-view legs measure, so a second helper would
      // be a second definition of the same predicate and the two would drift.
      //
      // The three arrival regions are the panels each row opens, and they are
      // MUTUALLY EXCLUSIVE with each other and with the three shared regions,
      // so at most one is in the document at a time. That is why
      // `selectionCloses` resolves the region after the close rather than
      // before, and it is what makes running these three in sequence safe: each
      // one's precondition finds its own region absent.
      // ⚠ THE ATTRIBUTE ITSELF, NOT ONLY ITS EFFECT, AND ONE OF THE THREE HAS NO
      // OTHER ORACLE.
      //
      // The focus half of each leg above protects `tabIndex={-1}` on
      // `manage-feeds-panel` and `account-panel`: delete it there and the leg
      // reds on `onRegion`, measured. It CANNOT protect it on `settings-panel`.
      // That container carries `overflow-auto` itself, where the other two put
      // the scroll on an inner div, and Chrome makes a scroll container
      // focusable with no `tabindex` at all. Deleting the attribute there was
      // measured to leave every leg in this file green.
      //
      // The attribute still has to stay, and the reason is why a presence check
      // is not redundant: that browser behaviour applies only while the content
      // actually OVERFLOWS. An `overflow:auto` container whose content fits is
      // not focusable, so without the attribute the settings panel's
      // focusability would depend on how much content it happens to hold and on
      // which browser is rendering it. The attribute is what makes it
      // unconditional, and this assertion is the only thing here that can see
      // it go missing.
      //
      // Read while the region is MOUNTED, immediately after its own leg. The
      // three regions are mutually exclusive branches of the main pane, so at
      // most one is in the document at a time and there is no moment when all
      // three could be checked together.
      const carriesFocusAttribute = async (region) => {
        const attr = await bigPage.evaluate(
          (r) => document.querySelector(`[data-testid="${r}"]`)?.getAttribute('tabindex') ?? null,
          region,
        )
        assert(
          attr === '-1',
          `the ${region} container declares tabindex="-1", so it is a focus destination by declaration and not by a scroll-container side effect (got ${attr === null ? 'no attribute' : `"${attr}"`})`,
        )
      }

      await selectionCloses('selecting Manage feeds on mobile closes the drawer and moves focus into the manage feeds panel', 'manage-feeds-panel', tapInDrawer('manage-feeds-link'))
      await carriesFocusAttribute('manage-feeds-panel')
      await selectionCloses('selecting Settings on mobile closes the drawer and moves focus into the settings panel', 'settings-panel', tapInDrawer('nav-settings'))
      await carriesFocusAttribute('settings-panel')
      await selectionCloses('selecting Account on mobile closes the drawer and moves focus into the account panel', 'account-panel', tapInDrawer('nav-account'))
      await carriesFocusAttribute('account-panel')

      // THE HOST-ROW NEGATIVE, BUILT THE WAY THE `rename-feed` NEGATIVE IS
      // BUILT, and for the identical reason recorded there at length: a
      // snapshot taken during the Sheet's exit animation cannot tell open from
      // closing, so the drawer state is WAITED OUT for the full
      // `SELECTION_CLOSE_WINDOW_MS` and the assertion requires that wait to
      // TIME OUT. Do not simplify it into a read and do not shorten the window;
      // the constant is shared with the positives above so the negative is
      // exactly as strong as their window is long.
      //
      // ⚠ "THE DRAWER IS STILL OPEN" ON ITS OWN ASSERTS NOTHING. A click that
      // never landed leaves the drawer open too, which is precisely what a bare
      // negative looks for. So this leg also requires the row to have RUN,
      // proved by the in-place evidence it leaves: `add-feed-dialog`, the
      // dialog Add feed opens OVER the shell.
      //
      // Add feed is the subject because it is the one host row that acts in
      // place and survives being activated. `reload-app` and `logout` also
      // carry no `arrivesAt`, and neither gets a leg here or anywhere: one
      // replaces the document and the other signs out, so activating either
      // would destroy the page under test and silently drop every assertion
      // after it, including the AC 17 fallback leg below. Their classification
      // rests on the arrival rule and on this phase's mutation (c). That is the
      // honest limit of this coverage, and it is stated rather than papered
      // over.
      {
        await openDrawer()
        const beforeAdd = await bigPage.evaluate((drawerSel) => ({
          drawerOpen: Boolean(document.querySelector(drawerSel)),
          dialogs: document.querySelectorAll('[data-testid="add-feed-dialog"]').length,
        }), DRAWER)
        assert(
          beforeAdd.drawerOpen && beforeAdd.dialogs === 0,
          `precondition: the drawer is open and no add-feed dialog is showing before Add feed is tapped (open ${beforeAdd.drawerOpen}, dialogs ${beforeAdd.dialogs})`,
        )

        await tapInDrawer('add-feed-button')()
        // BOUNDED, and the read that follows is bounded too. A `waitFor` with a
        // timeout followed by an unbounded read of the same element is not
        // bounded at all: the read inherits the default 30s and takes the
        // failure summary with it. Everything below reads through
        // `page.evaluate`, which is synchronous in the page.
        await bigPage
          .locator('[data-testid="add-feed-dialog"]')
          .first()
          .waitFor({ state: 'visible', timeout: 5000 })
          .catch(() => {})

        const drawerClosedAfterAdd = await bigPage
          .waitForFunction((drawerSel) => !document.querySelector(drawerSel), DRAWER, { timeout: SELECTION_CLOSE_WINDOW_MS })
          .then(() => true)
          .catch(() => false)

        const afterAdd = await bigPage.evaluate((drawerSel) => ({
          drawerOpen: Boolean(document.querySelector(drawerSel)),
          dialogs: document.querySelectorAll('[data-testid="add-feed-dialog"]').length,
        }), DRAWER)
        assert(
          !drawerClosedAfterAdd && afterAdd.drawerOpen && afterAdd.dialogs === 1,
          `Add feed opens its dialog and leaves the drawer open, and it really ran (closed within ${SELECTION_CLOSE_WINDOW_MS}ms ${drawerClosedAfterAdd}, open ${afterAdd.drawerOpen}, dialog ${afterAdd.dialogs})`,
        )

        // CLEANUP, AND THE FALLBACK LEG BELOW DEPENDS ON IT. That leg removes a
        // node from the document on purpose and must open an ordinary page, not
        // one with a modal over it. Escape dismisses the topmost layer only, so
        // the first press takes the dialog and the second takes the drawer.
        await bigPage.keyboard.press('Escape')
        await bigPage
          .waitForFunction(() => !document.querySelector('[data-testid="add-feed-dialog"]'), null, { timeout: 5000 })
          .catch(() => {})
        await bigPage.keyboard.press('Escape')
        await bigPage
          .waitForFunction((drawerSel) => !document.querySelector(drawerSel), DRAWER, { timeout: 5000 })
          .catch(() => {})

        // AND PUT THE MAIN PANE BACK. The three positives above leave the
        // reader on the Account panel, where phase 4 left it on the unread
        // river. The fallback leg parks focus on the first visible main-pane
        // control it finds, so handing it a different pane would change what
        // that leg measures without touching a line of it. Restoring the view
        // is this block's own cleanup, exactly as the rename negative restores
        // the feed row it edited.
        await openDrawer()
        await tapInDrawer('feed-row-all')()
        await bigPage
          .waitForFunction((drawerSel) => !document.querySelector(drawerSel), DRAWER, { timeout: SELECTION_CLOSE_WINDOW_MS })
          .catch(() => {})
        const restored = await bigPage.evaluate((drawerSel) => ({
          drawerGone: !document.querySelector(drawerSel),
          onUnread: Boolean(document.querySelector('[data-testid="unread-list"]')),
          dialogs: document.querySelectorAll('[data-testid="add-feed-dialog"]').length,
        }), DRAWER)
        assert(
          restored.drawerGone && restored.onUnread && restored.dialogs === 0,
          `cleanup: the AC 30 block hands the fallback leg an ordinary closed-drawer reader (drawer gone ${restored.drawerGone}, unread river ${restored.onUnread}, dialogs ${restored.dialogs})`,
        )
      }

      // ---- AC 17: A NON-SELECTION CLOSE WHOSE OPENER IS GONE FALLS TO THE
      // TRIGGER ----
      //
      // ⚠ GATED HERE, BELOW THE CSS MD, AND NOT ON THE MD-WIDEN PATH, and the
      // difference is which mechanism can satisfy it. On the widen path the
      // restore frame in `SidebarProvider` focuses the trigger by itself, so a
      // fallback assertion written there would pass with link 2 of the close
      // chain deleted. That effect returns early on `isMobile`, so an Escape at
      // this width never runs it, and `onCloseAutoFocus` is then the only thing
      // in the app that can move focus off `<body>`.
      //
      // ⚠ RUNS LAST IN THIS BLOCK, because it removes a React-rendered node from
      // the document on purpose and nothing after it should depend on this page.
      {
        const parked = await bigPage.evaluate(() => {
          document.querySelectorAll('[data-focus-probe]').forEach((n) => n.removeAttribute('data-focus-probe'))
          const el = [...document.querySelectorAll('a[href], button')].find(
            (n) => !n.closest('[data-sidebar]') && n.getBoundingClientRect().width > 0,
          )
          if (!el) return null
          el.setAttribute('data-focus-probe', 'fallback')
          el.focus()
          return document.activeElement === el
        })
        assert(parked === true, `precondition: focus parked on a main-pane control before the fallback open (${parked})`)

        // Opened with the KEYBOARD so the opener is the probe and not the
        // trigger. A trigger open would make the fallback and the opener
        // restore land on the same element, and the assertion could not tell
        // them apart.
        await bigPage.keyboard.press('Control+b')
        await drawer.first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
        const opened = await bigPage.evaluate((drawerSel) => Boolean(document.querySelector(drawerSel)), DRAWER)
        assert(opened, 'precondition: the keyboard shortcut opened the drawer for the fallback leg')

        // REMOVED WHILE THE DRAWER IS STILL OPEN, which is what makes this a
        // fallback rather than an opener restore. `isFocusRestorable` rejects a
        // detached node, so link 1b cannot fire and link 2 is the only thing
        // left. Doing it after the close would prove nothing: the opener would
        // already have been focused.
        const removed = await bigPage.evaluate(() => {
          document.querySelector('[data-focus-probe="fallback"]')?.remove()
          return !document.querySelector('[data-focus-probe="fallback"]')
        })
        assert(removed, 'precondition: the opener left the document while the drawer was still open')

        await bigPage.keyboard.press('Escape')
        await bigPage
          .waitForFunction(() => document.activeElement === document.querySelector('[data-sidebar="trigger"]'), null, { timeout: 5000 })
          .catch(() => {})
        await sleep(200)
        const fallback = await bigPage.evaluate((drawerSel) => {
          const active = document.activeElement
          return {
            drawerGone: !document.querySelector(drawerSel),
            onTrigger: active === document.querySelector('[data-sidebar="trigger"]'),
            onBody: active === document.body,
            id: active ? active.getAttribute('data-testid') || active.tagName.toLowerCase() : null,
          }
        }, DRAWER)
        assert(fallback.drawerGone, 'precondition: Escape closed the drawer below the css md')
        assert(
          fallback.onTrigger && !fallback.onBody,
          `a non-selection close whose opener is gone falls back to the sidebar trigger, not body (trigger ${fallback.onTrigger}, body ${fallback.onBody}, resting on ${fallback.id})`,
        )
      }
    }
    await bigCtx.close()
  } finally {
    await bigFont.close()
  }
}

// ---- log out (sidebar sign-out; no user menu yet) ----
assert((await page.locator('[data-testid="logout"]').count()) === 1, 'log out control present in the sidebar')
// /login shows for a live session too, so the URL alone does not prove a logout.
// Logout empties the browser's cookie jar, so the cookie saved here is what asks
// the server whether the session is gone.
const sessionCookie = (await page.context().cookies(BASE)).map((c) => `${c.name}=${c.value}`).join('; ')
const sessionUser = async () => {
  const res = await fetch(`${BASE}/auth/get-session`, { headers: { Cookie: sessionCookie } })
  return res.ok ? ((await res.json())?.user?.id ?? null) : `unreadable (${res.status})`
}
const userBefore = await sessionUser()
assert(
  Boolean(userBefore) && !String(userBefore).startsWith('unreadable'),
  `precondition: the session is alive before logging out (${userBefore})`,
)
await page.click('[data-testid="logout"]')
await page.waitForURL(`${BASE}/login`, { timeout: 10000 }).catch(() => {})
assert(page.url().startsWith(`${BASE}/login`), `logout redirects to /login (${page.url()})`)
const userAfter = await sessionUser()
assert(userAfter === null, `logout ends the session (user ${userAfter})`)

await browser.close()
// Per-run fixture cleanup (Asana 1217096119540802). Without this every run left
// its feeds, items, subscriptions and user behind: 697 of 816 feeds in the dev
// database were dead `.invalid` fixtures on 2026-08-03, so every poll cycle was
// mostly DNS failures and any timing measured there was noise. Scoped to THIS
// run's stamp so a concurrent lane's fixtures are never touched.
await cleanupRun()

if (failures > 0) {
  console.error(`gate-sidebar: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-sidebar: all assertions passed')
