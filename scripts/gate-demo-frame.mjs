// Demo-parity Phase 3, Step 2 gate: the surfaces that leave the shell through a
// portal stay inside the demo frame (`layout.portalContainer` and
// `layout.containment`).
//
// This is the assertion `scripts/gate-demo-chrome.mjs` names and deliberately
// does not make: step 1 wraps the route, and until step 2 builds the two
// capability members nothing honours them, so asserting containment there would
// fail on a correct build of step 1.
//
// A real browser, never `curl | grep`. Every claim is a laid-out box or a
// computed style. Markup alone cannot tell you where a portalled `fixed` element
// ends up.
//
// ⚠ THE TWO MEMBERS ARE ASSERTED SEPARATELY BECAUSE THEY FAIL SEPARATELY, and a
// geometry check alone conflates them:
//
//   - `portalContainer` decides WHOSE SUBTREE the element lands in. Its
//     assertion is the DESCENDANT check. A sheet portalled to `document.body`
//     is the escape the member exists to prevent, and it is the one that paints
//     over the marketing nav.
//   - `containment` decides WHAT THE BOX MEASURES ITSELF AGAINST. Its assertion
//     is the GEOMETRY check. The desktop rail is the surface that shows it:
//     `h-svh` is the small-viewport height whatever the rail is positioned
//     against, so a rail that is in the right subtree and still 812px tall
//     hangs out of a 520px frame.
//
// A build with one member honoured and the other dropped passes a single
// combined check about half the time, which is why there are two.
//
// ⚠ THE `contain: paint` ASSERTION IS A PIN, NOT A PROOF, and it is labelled as
// one on purpose — this project has already found one assertion that "passed
// while proving nothing". Paint containment is not what puts the boxes inside
// the frame: `relative` on the frame does that, and this gate asserts it too.
// What paint containment buys is CLIPPING, for the cases geometry does not
// cover — the offcanvas rail's `-left-64` resting position, and the sheet's
// slide-in transform, both of which are laid out outside the frame by design and
// must not paint there. Removing `contain-paint` fails this assertion and only
// this one. That is the honest scope of it.
//
// Navigates only to `/demo`, so it is NOT an AC 2 suite member. The `/reader`
// half of step 2 is that route passing no `layout` at all and taking every
// default, which the AC 2 suite covers.
//
// MUTATION CONTROLS, all four run at step 2 and recorded in the phase file:
//   1. drop `container` from `ReaderArticleSheet`'s `DialogPrimitive.Portal`
//      → the sheet-descendant and sheet-geometry assertions fail by name.
//   2. drop `container` from `Sidebar`'s mobile `SheetContent`
//      → the drawer-descendant assertion fails by name.
//   3. delete `containment: 'framed'` from `demo.tsx`'s capability object
//      → the rail-POSITION assertion fails first (it computes `fixed`), and the
//      rail-geometry assertion fails with it. The position one is the primary
//      killer and names the cause; the geometry one names the consequence.
//   4. delete `contain-paint` from the frame's className
//      → the paint-containment pin fails, and nothing else does.
//
// Env: BASE_URL.
import { chromium } from 'playwright'
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 375, height: 812 }

// Sub-pixel slack for a box that shares an edge with the frame's border box.
// Nothing here is trying to catch a 1px layout nudge; the failures this gate
// exists for are hundreds of pixels wide.
const EDGE_TOLERANCE_PX = 2

let failures = 0
const assert = (cond, m, detail = '') => {
  if (cond) console.log(`ok: ${m}${detail ? ` (${detail})` : ''}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}${detail ? ` (${detail})` : ''}`)
  }
}

/**
 * Measures one selector against the frame, in page context.
 *
 * Returns `{ inside, descendant, box, frame }`, or `null` when either element is
 * missing — which the caller asserts on first, so a missing element can never
 * read as a satisfied containment check.
 */
const measure = (page, selector) =>
  page.evaluate((sel) => {
    const frame = document.querySelector('[data-testid="demo-frame"]')
    const el = document.querySelector(sel)
    if (!frame || !el) return null
    const f = frame.getBoundingClientRect()
    const b = el.getBoundingClientRect()
    const r = (n) => Math.round(n)
    return {
      descendant: frame.contains(el),
      box: { top: r(b.top), right: r(b.right), bottom: r(b.bottom), left: r(b.left) },
      frame: { top: r(f.top), right: r(f.right), bottom: r(f.bottom), left: r(f.left) },
    }
  }, selector)

const within = (m, tol) =>
  m.box.top >= m.frame.top - tol &&
  m.box.left >= m.frame.left - tol &&
  m.box.right <= m.frame.right + tol &&
  m.box.bottom <= m.frame.bottom + tol

const boxDetail = (m) =>
  `box ${m.box.top}/${m.box.right}/${m.box.bottom}/${m.box.left}, frame ${m.frame.top}/${m.frame.right}/${m.frame.bottom}/${m.frame.left}`

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: DESKTOP })

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(300)

  // --- the frame's own two properties --------------------------------------

  const frameStyle = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="demo-frame"]')
    if (!frame) return null
    const cs = getComputedStyle(frame)
    return { position: cs.position, contain: cs.contain }
  })
  assert(frameStyle !== null, 'the frame is present')
  // LOAD-BEARING, not decorative: every `absolute` surface below resolves
  // against this. A `static` frame sends them to the initial containing block,
  // which is the viewport, which is the escape.
  assert(frameStyle?.position === 'relative', 'the frame is a positioned ancestor', `position: ${frameStyle?.position}`)
  // The pin. See the header for what it does and does not prove.
  assert(
    typeof frameStyle?.contain === 'string' && frameStyle.contain.split(/\s+/).includes('paint'),
    'paint containment is pinned on the frame',
    `contain: ${frameStyle?.contain}`,
  )

  // --- the desktop rail: `containment` ---------------------------------------
  //
  // The rail is NOT portalled — it renders in the shell's own tree — so it says
  // nothing about `portalContainer` and everything about `containment`. It is
  // the surface that carries `h-svh`, so it is the one where positioning the box
  // correctly and sizing it wrongly are distinguishable.
  //
  // Measured on the POSITIONED element, which is the parent of the one carrying
  // the attribute. `:not([data-mobile])` keeps this off the drawer, which uses
  // the same attribute and is absent at this width anyway — the selector states
  // which branch is under test rather than relying on the viewport to.
  const rail = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="demo-frame"]')
    const inner = document.querySelector('[data-sidebar="sidebar"]:not([data-mobile])')
    const el = inner?.parentElement
    if (!frame || !el) return null
    const f = frame.getBoundingClientRect()
    const b = el.getBoundingClientRect()
    const r = (n) => Math.round(n)
    return {
      descendant: frame.contains(el),
      position: getComputedStyle(el).position,
      box: { top: r(b.top), right: r(b.right), bottom: r(b.bottom), left: r(b.left) },
      frame: { top: r(f.top), right: r(f.right), bottom: r(f.bottom), left: r(f.left) },
    }
  })
  assert(rail !== null, 'the desktop sidebar rail is present')
  assert(rail?.position === 'absolute', 'the rail measures itself against the frame, not the viewport', `position: ${rail?.position}`)
  assert(rail !== null && within(rail, EDGE_TOLERANCE_PX), 'the desktop sidebar rail lies inside the frame', rail ? boxDetail(rail) : '')

  // --- the article sheet: both members ---------------------------------------

  await page.locator('[data-testid="open-item"]').first().click()
  await page.waitForSelector('[data-testid="article-sheet"]')
  await sleep(400)

  const sheet = await measure(page, '[data-testid="article-sheet"]')
  assert(sheet !== null, 'the article sheet is present')
  assert(sheet?.descendant === true, 'the article sheet is portalled into the frame, not into document.body')
  assert(sheet !== null && within(sheet, EDGE_TOLERANCE_PX), 'the article sheet lies inside the frame', sheet ? boxDetail(sheet) : '')

  // The scrim, which has no testid of its own: inside the portal Radix renders
  // the overlay and then the content, so it is the sheet's previous sibling.
  // Asserted because a contained sheet over a full-window scrim still dims the
  // marketing nav, which is the same escape by a quieter route.
  const overlay = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="demo-frame"]')
    const content = document.querySelector('[data-testid="article-sheet"]')
    const el = content?.previousElementSibling
    if (!frame || !el) return null
    const f = frame.getBoundingClientRect()
    const b = el.getBoundingClientRect()
    const r = (n) => Math.round(n)
    return {
      descendant: frame.contains(el),
      box: { top: r(b.top), right: r(b.right), bottom: r(b.bottom), left: r(b.left) },
      frame: { top: r(f.top), right: r(f.right), bottom: r(f.bottom), left: r(f.left) },
    }
  })
  assert(overlay !== null, 'the article sheet scrim is present')
  assert(overlay !== null && within(overlay, EDGE_TOLERANCE_PX), 'the article sheet scrim lies inside the frame', overlay ? boxDetail(overlay) : '')

  await page.keyboard.press('Escape')
  await sleep(300)

  // --- the mobile drawer: `portalContainer` ----------------------------------
  //
  // ⚠ SCOPE: the DESCENDANT half only. The drawer's geometry, and its scrim's,
  // belong to AC 21 and step 5's phone-parity gate, which measures both against
  // the frame at 375x812 alongside the rest of the phone layout. What is here
  // instead is the half step 2 itself builds and that nothing else would reach
  // until then: the drawer takes a different code path from the sheet — it goes
  // through `ui/sheet.tsx`, which the article sheet does not — so a `container`
  // dropped on that path is invisible to every assertion above.
  await page.setViewportSize(PHONE)
  await sleep(400)

  await page.locator('[data-sidebar="trigger"]').first().click()
  await page.waitForSelector('[data-sidebar="sidebar"][data-mobile="true"]')
  await sleep(300)

  const drawer = await measure(page, '[data-sidebar="sidebar"][data-mobile="true"]')
  assert(drawer !== null, 'the mobile sidebar drawer opens')
  assert(drawer?.descendant === true, 'the mobile drawer is portalled into the frame, not into document.body')
} catch (err) {
  // A throw is a failure, not a crash: it keeps the summary line and the exit
  // code meaningful when a mutation run blocks a later interaction. Without
  // this, dropping `container` from the mobile `SheetContent` makes
  // `waitForSelector` reject, and the operator gets a raw Playwright stack with
  // no `gate-demo-frame: FAIL (n)` line to read.
  failures += 1
  console.error(`FAIL: the gate threw before finishing: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
} finally {
  await browser.close()
}

console.log(failures === 0 ? '\ngate-demo-frame: PASS' : `\ngate-demo-frame: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
