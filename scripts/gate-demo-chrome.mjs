// Demo-parity Phase 3, Step 1 gate: `/demo` renders inside `MarketingLayout` at
// direction B's geometry (AC 18), and the framed reader follows the site nav's
// theme choice (AC 6's end-to-end half).
//
// ⚠ A REAL BROWSER, NEVER `curl | grep`. Every claim here is a COMPUTED value:
// a resolved height, a bounding box, a visibility, an attribute written by a
// subscription after a click. A 200 says nothing about any of them.
//
// ⚠ THE `md` BOUNDARY IS READ FROM THE STYLESHEET AND PINNED, NEVER HARD-CODED.
// `globals.css` defines the variant as `@media (width >= theme(--breakpoint-md))`
// with `--breakpoint-md: 48rem`, and `rem` in a media query resolves against the
// browser's DEFAULT font size — so the CSS boundary MOVES with the reader's font
// setting while a `768` literal does not. At Chrome's "Very large" (24px) the CSS
// `md` is 1152px. A gate hard-coding 768 passes at the default font size and
// silently stops testing anything at any other.
//
// So this gate reads the token, ASSERTS it is `48rem`, and only then queries at
// that boundary. **The pin is meant to FAIL on a theme edit.** If someone moves
// `--breakpoint-md`, the frame's 540/520 geometry needs re-deciding, not silently
// re-basing onto a new boundary.
//
// It does NOT call `mdMediaQuery()`. That is a module export in
// `src/lib/breakpoint.ts`, documented browser-only, and nothing puts it on
// `window` — a Node-side gate cannot reach it. This follows the precedent
// `scripts/gate-sidebar.mjs` and `scripts/gate-features.mjs` already set.
//
// ⚠ A MEDIA QUERY CANNOT YIELD A VIEWPORT WIDTH. The gate CHOOSES the two
// viewports and uses the query as a PRECONDITION confirming which branch is
// under test, never as the source of the widths.
//
// ⚠ WHAT THIS GATE DOES **NOT** ASSERT: that the sidebar and the article sheet
// are contained by the frame. That is `layout.containment`, which step 2 builds,
// and `scripts/gate-demo-frame.mjs` asserts. Asserting it here would fail on a
// correct build of step 1.
//
// Navigates only to `/demo`, so it is NOT an AC 2 suite member. Run it by hand
// with BASE_URL set.
//
// Env: BASE_URL.
import { chromium } from 'playwright'
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// The token this gate is pinned to. Changing this line is a decision about the
// frame's geometry, not a maintenance edit. See the header.
const EXPECTED_BREAKPOINT_MD = '48rem'

// Direction B's two branches, as `layout.sizing` declares them in `demo.tsx`.
const HEIGHT_BELOW_MD = 540
const HEIGHT_AT_MD = 520

const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 375, height: 812 }

let failures = 0
const assert = (cond, m, detail = '') => {
  if (cond) console.log(`ok: ${m}${detail ? ` (${detail})` : ''}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}${detail ? ` (${detail})` : ''}`)
  }
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: DESKTOP })

/**
 * Reads the breakpoint token, asserts the pin, and reports whether THIS viewport
 * is at or above `md` according to the stylesheet's own units.
 *
 * Returns `{ token, atMd }`. The caller asserts `atMd` is the branch it meant to
 * test BEFORE asserting a height, so a height assertion can never silently test
 * the wrong branch.
 */
const readBoundary = () =>
  page.evaluate(() => {
    const token = getComputedStyle(document.documentElement).getPropertyValue('--breakpoint-md').trim()
    return { token, atMd: window.matchMedia(`(min-width: ${token})`).matches }
  })

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(300)

  // --- the chrome is present (AC 18) ---------------------------------------

  assert((await page.locator('[data-testid="marketing-desktop-nav"]').count()) === 1, 'site nav renders')
  assert((await page.locator('[data-testid="marketing-footer"]').count()) === 1, 'site footer renders')

  const wordmarkHref = await page.locator('a[aria-label="Riverbed home"]').first().getAttribute('href')
  assert(wordmarkHref === '/', 'wordmark links to /', `got ${wordmarkHref}`)

  assert((await page.locator('[data-testid="demo-banner"]').count()) === 1, 'sample-data banner renders')

  // The LITERAL href, not "contains #waitlist". A bare `#waitlist` resolves
  // against `/demo` and lands nowhere, which is the defect AC 19 exists for.
  const ctaHref = await page.locator('[data-testid="waitlist-cta"]').getAttribute('href')
  assert(ctaHref === '/#waitlist', 'banner CTA href is exactly /#waitlist', `got ${ctaHref}`)

  // --- direction B's ordering (AC 18) --------------------------------------
  //
  // The banner is a SIBLING ABOVE the frame, never a descendant of it. Both
  // halves are asserted: a banner nested inside the frame would still be "above"
  // it visually, and that is the layout direction B was chosen over.
  const ordering = await page.evaluate(() => {
    const banner = document.querySelector('[data-testid="demo-banner"]')
    const frame = document.querySelector('[data-testid="demo-frame"]')
    if (!banner || !frame) return null
    return {
      sameParent: banner.parentElement === frame.parentElement,
      bannerFirst: banner.nextElementSibling === frame,
      nested: frame.contains(banner),
    }
  })
  assert(ordering !== null, 'banner and frame both present for the ordering check')
  assert(ordering?.sameParent === true, 'banner and frame share a parent')
  assert(ordering?.bannerFirst === true, 'banner is the frame\'s immediately preceding sibling')
  assert(ordering?.nested === false, 'banner is NOT inside the frame')

  // --- the frame's height, at or above md (AC 18) --------------------------

  const desktopBoundary = await readBoundary()
  assert(desktopBoundary.token === EXPECTED_BREAKPOINT_MD, `--breakpoint-md is pinned at ${EXPECTED_BREAKPOINT_MD}`, `got ${desktopBoundary.token}`)
  assert(desktopBoundary.atMd === true, `precondition: ${DESKTOP.width}px is at or above md`)

  const desktopHeight = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="demo-frame"]')
    return frame ? getComputedStyle(frame).height : null
  })
  assert(desktopHeight === `${HEIGHT_AT_MD}px`, `frame is ${HEIGHT_AT_MD}px at or above md`, `got ${desktopHeight}`)

  const shellFills = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="demo-frame"]')
    const shellEl = document.querySelector('[data-testid="reader-shell"]')
    if (!frame || !shellEl) return null
    return {
      frame: Math.round(frame.getBoundingClientRect().height),
      shell: Math.round(shellEl.getBoundingClientRect().height),
    }
  })
  assert(shellFills !== null, 'frame and shell both present for the sizing check')
  // ⚠ THE LABEL NAMES ONLY WHAT THIS COMPARISON PROVES. `shell <= frame` is the
  // NON-OVERFLOW half and a zero-height shell satisfies it, so calling it "fills
  // the frame" would describe a check that is not here. The fills half is proven
  // by the short-viewport assertion below, which requires the two heights to
  // agree within 2px; that is the one to read if this ever needs strengthening.
  assert(
    shellFills !== null && shellFills.shell <= shellFills.frame,
    'the shell does not overflow the frame',
    shellFills ? `shell ${shellFills.shell}px, frame ${shellFills.frame}px` : '',
  )

  // --- direction B's actual benefit: the footer is close (AC 18) -----------
  //
  // "The whole story in one short scroll" is what direction B was chosen for, so
  // this is the assertion that would catch a regression back to direction A's
  // full-height surface.
  const footerGap = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="demo-frame"]')
    const footer = document.querySelector('[data-testid="marketing-footer"]')
    if (!frame || !footer) return null
    return {
      gap: footer.getBoundingClientRect().top - frame.getBoundingClientRect().bottom,
      viewport: window.innerHeight,
    }
  })
  assert(footerGap !== null, 'frame and footer both present for the gap check')
  assert(
    footerGap !== null && footerGap.gap <= footerGap.viewport,
    'footer top is within one viewport height of the frame bottom',
    footerGap ? `gap ${Math.round(footerGap.gap)}px, viewport ${footerGap.viewport}px` : '',
  )

  // --- no horizontal scroll (AC 18) ----------------------------------------

  const hScroll = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }))
  assert(hScroll.scrollWidth <= hScroll.inner, 'document does not scroll horizontally at desktop', `${hScroll.scrollWidth} <= ${hScroll.inner}`)

  // --- exactly one visible theme control, and none inside the frame --------
  //
  // ⚠ A LITERAL "exactly one theme control" COUNT FAILS ON A CORRECT BUILD.
  // `MarketingLayout` always renders BOTH `theme-toggle` and
  // `theme-toggle-mobile`, at every width, with CSS hiding one. So the assertion
  // is about VISIBILITY, not about the count in the DOM.
  const desktopThemeVisible = await page.locator('[data-testid="theme-toggle"]').isVisible()
  const desktopThemeMobileVisible = await page.locator('[data-testid="theme-toggle-mobile"]').isVisible()
  assert(desktopThemeVisible && !desktopThemeMobileVisible, 'exactly one theme control is visible at desktop')

  // The reader toolbar's own control carries a DISTINCT testid so the two are
  // separable (AC 18). `themeControl: false` is what keeps it absent here.
  assert(
    (await page.locator('[data-testid="demo-frame"] [data-testid="reader-theme-toggle"]').count()) === 0,
    'no reader toolbar theme control inside the frame',
  )

  // --- AC 6 END TO END: the framed reader follows the nav's theme ----------
  //
  // ⚠ THIS IS THE ASSERTION THE SUBSCRIPTION EXISTS FOR, and it is why AC 6 is
  // not closed by a getter unit test alone. `storage` does not fire in the tab
  // that wrote it, and on `/demo` the nav and the frame are ONE document — so a
  // shell that reads the preference once at mount and never subscribes looks
  // correct until exactly this click.
  const shell = page.locator('[data-testid="reader-shell"]')
  const before = await shell.getAttribute('data-theme')

  await page.click('[data-testid="theme-dark"]')
  await sleep(400)
  const afterDark = await shell.getAttribute('data-theme')
  assert(afterDark === 'dark', 'frame follows the nav to dark without a reload', `was ${before}, now ${afterDark}`)

  // BOTH DIRECTIONS. A one-way check passes against an implementation that
  // stamps on any change and never clears, and AC 7 requires the attribute to
  // roll back as well as apply.
  await page.click('[data-testid="theme-light"]')
  await sleep(400)
  const afterLight = await shell.getAttribute('data-theme')
  assert(afterLight === 'light', 'frame follows the nav back to light without a reload', `got ${afterLight}`)

  // --- the frame's height, below md (AC 18's other branch) -----------------

  await page.setViewportSize(PHONE)
  await sleep(400)

  const phoneBoundary = await readBoundary()
  assert(phoneBoundary.atMd === false, `precondition: ${PHONE.width}px is below md`)

  const phoneHeight = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="demo-frame"]')
    return frame ? getComputedStyle(frame).height : null
  })
  assert(phoneHeight === `${HEIGHT_BELOW_MD}px`, `frame is ${HEIGHT_BELOW_MD}px below md`, `got ${phoneHeight}`)

  const phoneThemeVisible = await page.locator('[data-testid="theme-toggle"]').isVisible()
  const phoneThemeMobileVisible = await page.locator('[data-testid="theme-toggle-mobile"]').isVisible()
  assert(!phoneThemeVisible && phoneThemeMobileVisible, 'exactly one theme control is visible at phone width')

  // --- `layout.sizing` IS HONOURED, and this is the ONLY branch that shows it -
  //
  // ⚠ THE SHORT VIEWPORT IS THE WHOLE POINT OF THIS BLOCK. Do not "simplify" it
  // to a normal phone height, which is what the first version of this gate did.
  //
  // At any viewport TALLER than the frame, `h-dvh` and `h-full` are
  // indistinguishable: the frame is a column flex container, flex items shrink by
  // default, and a 900px-tall shell simply shrinks to the 520px frame. Deleting
  // `sizing` from the capability object passed all twenty-four assertions above.
  //
  // Below the frame's own height they diverge, because now `h-dvh` is the
  // SMALLER number and shrinking never grows it back: `h-dvh` leaves the shell at
  // the viewport height with a visible strip of empty frame beneath it, while
  // `h-full` fills the frame. 400px against the 540px branch is that case.
  await page.setViewportSize({ width: PHONE.width, height: 400 })
  await sleep(400)

  const shortViewport = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="demo-frame"]')
    const shellEl = document.querySelector('[data-testid="reader-shell"]')
    if (!frame || !shellEl) return null
    return {
      frame: Math.round(frame.getBoundingClientRect().height),
      shell: Math.round(shellEl.getBoundingClientRect().height),
      viewport: window.innerHeight,
    }
  })
  assert(shortViewport !== null, 'frame and shell both present at the short viewport')
  // Within 2px: the frame carries a 1px border on each side, and the shell fills
  // its content box.
  assert(
    shortViewport !== null && Math.abs(shortViewport.shell - shortViewport.frame) <= 2,
    'the shell fills the frame even when the viewport is shorter than the frame',
    shortViewport ? `shell ${shortViewport.shell}px, frame ${shortViewport.frame}px, viewport ${shortViewport.viewport}px` : '',
  )
} catch (err) {
  // A throw is a FAILURE, not a crash. Without this the summary line and the
  // exit path are skipped entirely, and a mutation run loses the diagnostic the
  // other gates in this phase deliberately keep.
  failures += 1
  console.error(`FAIL: the gate threw before finishing: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
} finally {
  await browser.close()
}

console.log(failures === 0 ? '\ngate-demo-chrome: PASS' : `\ngate-demo-chrome: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
