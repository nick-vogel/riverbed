// Demo-parity Phase 3, Step 4 gate: the reader's shortcuts yield to the site
// nav's drawer, and the two drawers are never open together (AC 20).
//
// ⚠ THIS ASSERTS AC 20's OWN Verify CLAUSE, in its own three parts, plus the
// modality claim the clause rests on:
//
//   (a) with the site drawer open, `j`, `o` and `Cmd/Ctrl+B` all do nothing:
//       the selection does not move, no article sheet opens, no frame drawer
//       opens;
//   (b) `Escape` closes the site drawer;
//   (c) with the site drawer closed, `Escape` closes the frame's surface and
//       nothing else;
//   (d) with the frame's drawer open, `nav-mobile-toggle` is NOT actionable.
//
// `Cmd/Ctrl+B` is the only one of the three that can reach anything, and it is
// the reason this gate exists at all. Every POINTER path to a second drawer is
// already blocked: the site drawer's scrim is `fixed inset-0 z-40` over the
// whole viewport, and a frame surface is modal. That chord is a `window`
// listener inside `ui/sidebar.tsx`, so it fires straight through the scrim.
// `j` and `o` are asserted because AC 20 names them, not because they were ever
// suspected — they go through a different listener in a different file, which is
// exactly why one suppression could not have covered both.
//
// ⚠ `j` AND `o` NEED A SELECTION TO EXIST BEFORE THE DRAWER OPENS, or they prove
// nothing. `o` returns early with no current item, and `j` from no selection
// moves to the first item — so a run that never selected anything would see "no
// sheet opened" and "nothing changed" on a build with NO suppression at all.
// The gate selects a row by pointer first and pins the resulting
// `aria-activedescendant`, then asserts that exact value is unchanged.
//
// Selection is read from `aria-activedescendant` on the list, not from a visual
// class. It is the attribute the product actually maintains for this, and
// it is `reader-opt-<id>` or absent, so "did not move" is a string comparison
// rather than a judgement about styling.
//
// Navigates only to `/demo`, so it is NOT an AC 2 suite member. The `/reader`
// half is that no provider exists above it, so the consumer takes its `false`
// default; the AC 2 suite covers the route itself.
//
// MUTATION CONTROLS, three run at step 4 and recorded in the phase file. Each
// removes ONE suppression and must fail only that suppression's assertions.
//
// Env: BASE_URL.
import { chromium } from 'playwright'
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const PHONE = { width: 375, height: 812 }

const SITE_DRAWER = '[data-testid="marketing-mobile-menu"]'
const SITE_TOGGLE = '[data-testid="nav-mobile-toggle"]'
const FRAME_DRAWER = '[data-sidebar="sidebar"][data-mobile="true"]'
const ARTICLE_SHEET = '[data-testid="article-sheet"]'
const LIST = '[role="grid"]'

let failures = 0
const assert = (cond, m, detail = '') => {
  if (cond) console.log(`ok: ${m}${detail ? ` (${detail})` : ''}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}${detail ? ` (${detail})` : ''}`)
  }
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: PHONE })

const count = (sel) => page.locator(sel).count()
const selection = () => page.locator(LIST).getAttribute('aria-activedescendant')

/**
 * Is this element actionable right now?
 *
 * `trial: true` runs Playwright's full actionability wait and then does NOT
 * click. It throws on timeout, which is the answer this gate wants: a control
 * behind a modal overlay is covered, `aria-hidden`, or both.
 */
const actionable = async (sel) => {
  try {
    await page.click(sel, { trial: true, timeout: 2000 })
    return true
  } catch {
    return false
  }
}

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(300)

  // --- AC 20(c), on a COLD PAGE, which is where it was broken --------------
  //
  // ⚠ THIS BLOCK RUNS FIRST ON PURPOSE, AND MOVING IT LATER MAKES IT VACUOUS.
  // The regression it pins: `SidebarMenuButton` used to mount its
  // `TooltipContent` HIDDEN rather than not at all, so opening the drawer put
  // focus on a menu button, opened an invisible tooltip, and made that tooltip
  // the highest Radix dismissable layer. The FIRST `Escape` dismissed the
  // tooltip and the drawer stayed open; the second closed the drawer.
  //
  // The AC 20(c) assertion further down passed straight through that defect,
  // because by the time it runs this gate has already pressed `Escape` three
  // times and the tooltip is long gone. **One press, on a page that has had
  // none, is the only arrangement that can see it.**
  await page.click('[data-sidebar="trigger"]')
  await page.waitForSelector(FRAME_DRAWER)
  await sleep(1000)
  await page.keyboard.press('Escape')
  await sleep(900)
  assert((await count(FRAME_DRAWER)) === 0, 'AC 20(c): the FIRST Escape on a cold page closes the frame drawer')

  // --- a selection exists BEFORE the drawer opens --------------------------
  //
  // ⚠ ESTABLISHED WITH `j`, NOT BY CLICKING A ROW. At phone width a row click
  // opens the article sheet, which is modal, so Radix sets `pointer-events:
  // none` on the document and `nav-mobile-toggle` stops being clickable. The
  // first version of this gate did that and died waiting to open the site
  // drawer. `j` from no selection lands on the first row and opens nothing.
  //
  // This also makes `j` its own control: it is used here BEFORE the drawer
  // opens and asserted inert after, so a build that never wired `j` at all
  // fails this precondition rather than passing the suppression check.
  await page.keyboard.press('j')
  await sleep(300)
  const pinned = await selection()
  assert(!!pinned, 'precondition: a row is selected before the drawer opens', `activedescendant ${pinned}`)
  assert((await count(ARTICLE_SHEET)) === 0, 'precondition: no article sheet is open')
  assert((await count(FRAME_DRAWER)) === 0, 'precondition: no frame drawer is open')

  // --- (a) the site drawer is open, and the three shortcuts do nothing -----

  await page.click(SITE_TOGGLE)
  await page.waitForSelector(SITE_DRAWER)
  await sleep(300)
  assert((await count(SITE_DRAWER)) === 1, 'precondition: the site drawer is open')

  await page.keyboard.press('j')
  await sleep(250)
  assert((await selection()) === pinned, 'AC 20(a): j does not move the selection', `activedescendant ${await selection()}`)

  await page.keyboard.press('o')
  await sleep(400)
  assert((await count(ARTICLE_SHEET)) === 0, 'AC 20(a): o does not open the article sheet')

  // The chord that fires through the scrim. `ControlOrMeta` resolves to the
  // platform modifier, which is what the listener checks for.
  await page.keyboard.press('ControlOrMeta+b')
  await sleep(400)
  assert((await count(FRAME_DRAWER)) === 0, 'AC 20(a): Cmd/Ctrl+B does not open the frame drawer')

  // Asserted last and separately: the whole point of suppressing the chord is
  // that the site drawer is still the only thing open.
  assert((await count(SITE_DRAWER)) === 1, 'AC 20(a): the site drawer is still the only open drawer')

  // --- (b) Escape closes the site drawer -----------------------------------

  await page.keyboard.press('Escape')
  await sleep(600)
  assert((await count(SITE_DRAWER)) === 0, 'AC 20(b): Escape closes the site drawer')

  // ⚠ NAMED SO THE REST OF THIS GATE CANNOT CASCADE INTO A TIMEOUT. If the
  // `Cmd/Ctrl+B` suppression is missing, the frame drawer opened during (a) and
  // is still open here, modal, covering the list. Every later click then waits
  // 30 seconds and throws, which buries the one assertion that actually found
  // the defect under a wall of Playwright log. This says the state is wrong, in
  // one line, at the point it becomes wrong.
  assert((await count(FRAME_DRAWER)) === 0, 'the frame drawer never opened, so the list is reachable again')

  // --- the shortcuts come back once it is closed ---------------------------
  //
  // The suppression has to be a YIELD, not a kill. Without this the whole gate
  // is satisfied by a build that disables the shortcuts permanently.
  await page.keyboard.press('j')
  await sleep(250)
  assert((await selection()) !== pinned, 'the selection moves again once the site drawer is closed', `activedescendant ${await selection()}`)

  // --- (c) Escape closes the frame's surface, and nothing else -------------

  await page.locator('[data-testid="open-item"]').first().click()
  await page.waitForSelector(ARTICLE_SHEET)
  await sleep(400)

  await page.keyboard.press('Escape')
  await sleep(600)
  assert((await count(ARTICLE_SHEET)) === 0, 'AC 20(c): Escape closes the article sheet')
  assert((await count(SITE_DRAWER)) === 0, 'AC 20(c): and the site drawer stays closed')

  // --- (d) modality, asserted directly -------------------------------------

  await page.click('[data-sidebar="trigger"]')
  await page.waitForSelector(FRAME_DRAWER)
  await sleep(400)
  assert((await count(FRAME_DRAWER)) === 1, 'precondition: the frame drawer is open')
  assert((await actionable(SITE_TOGGLE)) === false, 'AC 20(d): nav-mobile-toggle is not actionable behind the frame drawer')

  // And the reverse ordering closes cleanly, so the state above is escapable.
  await page.keyboard.press('Escape')
  await sleep(600)
  assert((await count(FRAME_DRAWER)) === 0, 'AC 20(c): Escape closes the frame drawer too')
} catch (err) {
  // A throw is a FAILURE, not a crash. Playwright's actionability timeouts are
  // the likely source, and under a mutant they are a downstream effect of an
  // assertion that already failed above. Recording it here keeps the summary
  // line and the exit code meaningful, so a mutation run reports what it found
  // instead of dying at the first blocked click.
  failures += 1
  console.error(`FAIL: the gate threw before finishing: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
} finally {
  await browser.close()
}

console.log(failures === 0 ? '\ngate-demo-shortcuts: PASS' : `\ngate-demo-shortcuts: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
