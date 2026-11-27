// Demo-parity Phase 2, Step 6: AC 16 — `/demo` is stateless.
//
// TWO assertions, and the second is the one a network check cannot make.
//
//  (a) NETWORK. A scripted full pass issues zero POST/PATCH/DELETE to the APP
//      origin, and a reload restores the initial fixture.
//  (b) STORAGE. `document.cookie` and every `localStorage` key are byte-identical
//      before and after that pass.
//
// ⚠ (a) ALONE LEAVES HALF OF AC 16 UNPROVEN, which is what the phase-2 plan
// review found: a traffic filter cannot observe `localStorage.setItem` or
// `document.cookie`, because neither is an HTTP request. The route plumbing
// `/demo` mirrors writes FOUR localStorage keys on `/reader`
// (`riverbed-sidebar-collapsed`, `riverbed:sheetHintDismissed`,
// `riverbed:collapsedFolders`, `riverbed:view`), three of them wired into
// required props of shared modules, so a naive port persists all four and every
// network assertion still passes.
//
// ⚠ THE TRAFFIC FILTER IS SCOPED TO THE APP ORIGIN. Unscoped, the three
// analytics beacons AC 15 requires read as app writes. The spec records this
// against an earlier gate that failed for exactly that reason.
//
// Env: BASE_URL.
import { chromium } from 'playwright'
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let failures = 0
const assert = (cond, m, detail = '') => {
  if (cond) console.log(`ok: ${m}${detail ? ` (${detail})` : ''}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}${detail ? ` (${detail})` : ''}`)
  }
}

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()

const writes = []
page.on('request', (req) => {
  const url = req.url()
  if (!url.startsWith(BASE)) return
  if (['POST', 'PATCH', 'DELETE', 'PUT'].includes(req.method())) writes.push(`${req.method()} ${url}`)
})

const storageSnapshot = () =>
  page.evaluate(() => ({
    cookie: document.cookie,
    local: Object.fromEntries(
      Object.keys(localStorage)
        .sort()
        .map((k) => [k, localStorage.getItem(k)]),
    ),
  }))

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(400)

  const before = await storageSnapshot()
  const initialRows = await page.locator('[data-testid="unread-item"]').count()

  // --- the scripted full pass ----------------------------------------------
  //
  // Every surface that could write: the mode toggle, layout and density, the
  // sidebar (collapse, folder collapse, scope), the article sheet and its hint,
  // a save, and mark-all. If a persisting implementation exists anywhere in the
  // route, one of these reaches it.
  await page.click('[data-testid="mode-triage"]')
  await sleep(200)
  await page.click('[data-testid="mode-river"]')
  await sleep(200)
  await page.click('[data-testid="layout-grid"]')
  await sleep(300)
  await page.click('[data-testid="layout-list"]')
  await sleep(300)
  await page.click('[data-testid="density-condensed"]')
  await sleep(300)
  await page.click('[data-testid="density-comfortable"]')
  await sleep(300)

  // ⚠ THE THEME CONTROL IS CLICKED **IF IT EXISTS**, and what this control does
  // and does NOT prove was corrected on 2026-08-11. The previous comment claimed
  // it made the `themeControl: true` mutant reach assertion (b). MEASURED: it
  // does not, and it did not before the rename either.
  //
  // `demo.tsx` passes `setTheme={NOOP}` to `ReaderToolbar`, deliberately, with
  // its own comment saying the setter must not write if the flag is ever flipped
  // by a gate. So flipping `themeControl` to true renders the control, this click
  // fires, and NOTHING is written. The mutant survives here on merit.
  //
  // **The `themeControl` flag is owned by `gate-demo-shell.mjs`**, which asserts
  // the toolbar control is absent and does catch that mutant. Verified 2026-08-11
  // by flipping the flag: this gate passed, that one failed.
  //
  // What this click still guards is narrower and worth keeping: the case where
  // `demo.tsx`'s `NOOP` is ever replaced by a real writer. That would be an AC 16
  // violation invisible to a network filter, and this is the only place that
  // would see it.
  //
  // ⚠ `reader-theme-dark`, NOT `theme-dark`, and the prefix is what keeps this
  // control honest from phase 3 onward. `MarketingLayout` wraps `/demo` and
  // renders its own theme control, which WRITES `payload-theme` by design: AC 18
  // makes it the page's only visible theme control and AC 6 requires the frame to
  // follow it. Clicking that one would fail assertion (b) on a correct build.
  // Exempting `payload-theme` from (b) instead would be worse: it would let the
  // `themeControl: true` mutant write freely and survive, which is the exact
  // thing this click exists to prevent.
  const themeOpt = page.locator('[data-testid="reader-theme-dark"]')
  if (await themeOpt.count()) {
    await themeOpt.click()
    await sleep(400)
  }

  // The sidebar: the collapse toggle is what wrote `sidebar_state` and
  // `riverbed-sidebar-collapsed` on `/reader`.
  await page.click('[data-testid="sidebar-toggle"]')
  await sleep(400)
  await page.click('[data-testid="sidebar-toggle"]')
  await sleep(400)
  await page.click('[data-testid="folder-toggle"]')
  await sleep(300)
  await page.click('[data-testid="folder-toggle"]')
  await sleep(300)
  await page.locator('[data-testid="feed-row"]').first().click()
  await sleep(400)
  await page.click('[data-testid="feed-row-all"]')
  await sleep(400)

  // The sheet, and its keyboard hint — `riverbed:sheetHintDismissed` on /reader.
  await page.locator('[data-testid="open-item"]').first().click()
  await page.waitForSelector('[data-testid="article-sheet"]')
  await sleep(300)
  const hint = page.locator('[data-testid="dismiss-hint"]')
  if (await hint.count()) {
    await hint.click()
    await sleep(300)
  }
  await page.keyboard.press('Escape')
  await sleep(400)

  // The views — `riverbed:view` on /reader.
  await page.click('[data-testid="nav-recently-read"]')
  await sleep(400)
  await page.click('[data-testid="nav-outbox"]')
  await sleep(400)
  await page.click('[data-testid="feed-row-all"]')
  await sleep(400)

  // A save, and a mark-all.
  const row = page.locator('[data-testid="unread-item"]').first()
  const saveId = await row.getAttribute('data-item-id')
  await row.hover()
  await row.locator('[data-testid="save"]').click()
  await page.waitForSelector(`[data-item-id="${saveId}"] [data-testid="why-input"]`)
  await page.fill(`[data-item-id="${saveId}"] [data-testid="why-input"]`, 'Stateless pass.')
  await page.click(`[data-item-id="${saveId}"] [data-testid="confirm-save"]`)
  await page.waitForSelector(`[data-item-id="${saveId}"]`, { state: 'detached', timeout: 8000 })
  await page.click('[data-testid="mark-all-read"]')
  await sleep(700)

  // --- (b) storage ----------------------------------------------------------
  const after = await storageSnapshot()
  assert(after.cookie === before.cookie, 'AC 16: the pass wrote no cookie', `before "${before.cookie}" / after "${after.cookie}"`)
  const beforeKeys = JSON.stringify(before.local)
  const afterKeys = JSON.stringify(after.local)
  assert(afterKeys === beforeKeys, 'AC 16: the pass wrote no localStorage key', `before ${beforeKeys} / after ${afterKeys}`)
  // Named explicitly, because these four are the ones the mirrored plumbing
  // writes on `/reader` and the ones a naive port persists.
  for (const key of [
    'riverbed-sidebar-collapsed',
    'riverbed:sheetHintDismissed',
    'riverbed:collapsedFolders',
    'riverbed:view',
  ]) {
    assert(!(key in after.local), `AC 16: /demo never writes ${key}`)
  }
  assert(!/sidebar_state/.test(after.cookie), 'AC 16: /demo never writes the sidebar_state cookie')

  // --- (a) network ----------------------------------------------------------
  assert(writes.length === 0, 'AC 16: the pass issued zero writes to the app origin', writes.slice(0, 3).join(' | '))

  // --- the reload restores the initial fixture ------------------------------
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(500)
  assert(
    (await page.locator('[data-testid="unread-item"]').count()) === initialRows,
    'AC 16: a reload restores the initial fixture',
    `${await page.locator('[data-testid="unread-item"]').count()} vs ${initialRows}`,
  )
  await page.click('[data-testid="nav-outbox"]')
  await sleep(500)
  assert((await page.locator('[data-testid="outbox-item"]').count()) === 0, 'AC 16: a reload empties the outbox too')
} catch (error) {
  failures += 1
  console.error('gate threw:', error?.message || error)
} finally {
  await browser.close()
}

if (failures > 0) {
  console.error(`gate-demo-stateless: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-demo-stateless: all assertions passed')
