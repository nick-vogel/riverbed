// Demo-parity Phase 3, Step 7 gate: `/demo` is accessible at both widths in both
// themes, and the page has exactly one `main` (AC 24).
//
// ⚠ THE TAG FILTER ALONE PASSES A PAGE WITH TWO `main` ELEMENTS, which is why
// there is a separate assertion for it. Confirmed against axe-core's own rule
// metadata: `landmark-no-duplicate-main`, `landmark-main-is-top-level` and
// `landmark-unique` are tagged `best-practice` ONLY, so none of them is inside
// the four WCAG tags this project pins. `/demo` is exactly the page where that
// matters: `MarketingLayout` renders a `main`, and the reading shell would have
// rendered a second one if `layout.landmark` were not set to a named region.
//
// So the landmark claim is asserted DIRECTLY and in both directions: exactly one
// `main` on the page, and zero inside the frame. Neither half is enough alone. A
// count of one is also satisfied by the shell rendering a `main` while
// `MarketingLayout` rendered none, which is the same defect with the elements
// swapped.
//
// Four axe runs, not one. Contrast is theme-dependent and layout is
// width-dependent, and a violation in one combination says nothing about the
// others. The four are desktop-light, desktop-dark, phone-light, phone-dark.
//
// The theme is set from the site nav, which is the only theme control `/demo`
// has: `themeControl: false` removes the reader toolbar's own. The desktop nav
// control is used at both widths, because the phone one lives inside the site
// drawer and opening that drawer would change what axe is looking at.
//
// This gate does NOT duplicate `scripts/gate-a11y.mjs`. That one covers
// `/reader`'s surfaces behind a login; this one is public and navigates only to
// `/demo`, so it is NOT an AC 2 suite member.
//
// MUTATION CONTROL, run at step 7 and recorded in the phase file: set
// `layout.landmark` to `'main'` in `demo.tsx` and require the single-`main`
// assertions to fail by name while the axe runs stay green. That is the whole
// argument for asserting the landmark separately.
//
// Env: BASE_URL.
import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// The same four tags `scripts/gate-a11y.mjs` pins, restated here because this
// gate stands alone. They are the WCAG 2.0 and 2.1 A and AA sets.
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

const WIDTHS = [
  { name: 'desktop', viewport: { width: 1280, height: 900 } },
  { name: 'phone', viewport: { width: 375, height: 812 } },
]
const THEMES = ['light', 'dark']

let failures = 0
const assert = (cond, m, detail = '') => {
  if (cond) console.log(`ok: ${m}${detail ? ` (${detail})` : ''}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}${detail ? ` (${detail})` : ''}`)
  }
}

// ⚠ AN EXPLICIT CONTEXT, NOT `browser.newPage()`. `@axe-core/playwright` refuses
// a page from the implicit context with "Please use browser.newContext()", and
// the refusal arrives at the first `analyze()` rather than at construction.
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: WIDTHS[0].viewport })
const page = await context.newPage()

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(400)

  // --- the landmark, asserted directly and in both directions --------------

  const landmarks = await page.evaluate(() => ({
    mains: document.querySelectorAll('main').length,
    mainsInFrame: document.querySelectorAll('[data-testid="demo-frame"] main').length,
    // The named region the shell renders instead of a `main`. A `section` with
    // no accessible name is not exposed as a landmark at all, so the NAME is the
    // assertion.
    //
    // ⚠ FOUND FROM THE TOOLBAR OUTWARDS, NOT BY DOM ORDER. The first version was
    // `[data-testid="reader-shell"] section`, and the mutation control caught it
    // reading the wrong element: with `landmark: 'main'` the reading surface is
    // no longer a `section`, so `querySelector` fell through to the Sonner
    // toaster and reported `aria-label="Notifications alt+T"` as a pass. The
    // toolbar is inside the landmark and nothing else is, so `closest` names the
    // element this assertion is about and returns null when it is not a section.
    regionLabel:
      document.querySelector('[data-testid="reader-toolbar"]')?.closest('section')?.getAttribute('aria-label') ?? null,
  }))
  assert(landmarks.mains === 1, 'AC 24: the page has exactly one main', `got ${landmarks.mains}`)
  assert(landmarks.mainsInFrame === 0, 'AC 24: and none of them is inside the demo frame', `got ${landmarks.mainsInFrame}`)
  assert(
    typeof landmarks.regionLabel === 'string' && landmarks.regionLabel.length > 0,
    'AC 24: the reading surface is a region with an accessible name',
    `aria-label ${JSON.stringify(landmarks.regionLabel)}`,
  )

  // --- axe, at both widths in both themes ----------------------------------

  for (const theme of THEMES) {
    // Set from the desktop nav control, at desktop width, before resizing.
    await page.setViewportSize(WIDTHS[0].viewport)
    await sleep(300)
    await page.click(`[data-testid="theme-${theme}"]`)
    await sleep(500)

    for (const width of WIDTHS) {
      await page.setViewportSize(width.viewport)
      await sleep(600)

      const stamped = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
      assert(stamped === theme, `precondition: the page is in ${theme} at ${width.name}`, `data-theme ${stamped}`)

      const result = await new AxeBuilder({ page }).withTags(TAGS).analyze()
      const ids = result.violations.map((v) => `${v.id}(${v.nodes.length})`)
      assert(
        result.violations.length === 0,
        `AC 24: no WCAG A/AA violations at ${width.name} in ${theme}`,
        ids.length ? ids.join(', ') : `${result.passes.length} checks passed`,
      )
    }
  }
} catch (err) {
  failures += 1
  console.error(`FAIL: the gate threw before finishing: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
} finally {
  await browser.close()
}

console.log(failures === 0 ? '\ngate-demo-a11y: PASS' : `\ngate-demo-a11y: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
