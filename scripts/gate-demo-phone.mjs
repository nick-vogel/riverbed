// Demo-parity Phase 3, Step 5 gate: `/demo` works at 375x812 (AC 21).
//
// Every box is measured after its animation settles, and the settle is asserted
// rather than slept for. The drawer slides in over 500ms. Measured at
// 400ms it sits at left 20 against a frame at left 24, so it reads as ESCAPING
// the frame by 4px on a completely correct build. This gate waits for the
// element's computed `transform` to be `none` and says so in an assertion, so a
// containment failure can never be an animation still in flight, and a slow
// machine cannot turn this gate red at random.
//
// Nav overlap is measured at page scroll 0, and the gate asserts the scroll
// position before it asserts the overlap. `MarketingLayout`'s header is
// `sticky top-0 z-50`, so once the page scrolls it legitimately passes over the
// frame. An overlap check taken at an arbitrary scroll offset is measuring the
// sticky header working as designed and calling it a defect.
//
// ⚠ THE CONTAINMENT HALF OF THIS AC WAS BUILT IN STEP 2, not here. `/demo`
// supplies `layout.portalContainer` and `layout.containment`, and
// `scripts/gate-demo-frame.mjs` proves both at desktop width. This gate covers
// the drawer and its scrim, which desktop never renders.
//
// ⚠ WHAT THIS GATE PROVES ABOUT THOSE TWO MEMBERS IS `portalContainer` ONLY, and
// saying otherwise would be a claim it cannot support. Deleting
// `containment: 'framed'` from `demo.tsx` leaves EVERY assertion here green:
// `contain: paint` on the frame already makes it a containing block for `fixed`
// descendants, so a drawer portalled into the frame is contained whether or not
// the `fixed`-to-`absolute` swap reaches it. The member is proven by the DESKTOP
// RAIL in `gate-demo-frame.mjs`, whose `h-svh` stays viewport-tall however it is
// positioned. Measured at step 5. Do not "strengthen" the assertions below to
// cover `containment`; they cannot.
//
// Navigates only to `/demo`, so it is NOT an AC 2 suite member.
//
// MUTATION CONTROLS, four run at step 5 and recorded in the phase file. Two
// killed their assertion, one survived everything and one exposed a defect in
// this gate; all four are written up there because the survivor is the
// informative one.
//
// Env: BASE_URL.
import { chromium } from 'playwright'
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const PHONE = { width: 375, height: 812 }

// The shared primitive's mobile drawer width, `w-72` in `ui/sidebar.tsx`. AC 21
// requires the demo keeps it rather than shrinking the drawer to fit the frame.
const DRAWER_WIDTH_PX = 288

// Sub-pixel slack for a box sharing an edge with the frame's border box.
const EDGE_TOLERANCE_PX = 2

const FRAME = '[data-testid="demo-frame"]'
const DRAWER = '[data-sidebar="sidebar"][data-mobile="true"]'
const DESKTOP_RAIL = '[data-sidebar="sidebar"]:not([data-mobile])'
const TOOLBAR = '[data-testid="reader-toolbar"]'
const ARTICLE_SHEET = '[data-testid="article-sheet"]'

let failures = 0
const assert = (cond, m, detail = '') => {
  if (cond) console.log(`ok: ${m}${detail ? ` (${detail})` : ''}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}${detail ? ` (${detail})` : ''}`)
  }
}

// ⚠ `hasTouch` IS NOT DECORATION, and a phone-parity gate without it is testing
// a narrow desktop window. It is what makes `(pointer: coarse)` true, and the
// item rows key their `pointer-coarse:` reveal on exactly that. It also makes
// `tap()` available, so every interaction below is a real touch event rather
// than a synthesised mouse click that a touchscreen would never produce.
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: PHONE, hasTouch: true })
const page = await context.newPage()

const count = (sel) => page.locator(sel).count()

/** Is this element's box inside the frame's, and is it in the frame's subtree? */
const against = (sel) =>
  page.evaluate(
    ({ s, f }) => {
      const frame = document.querySelector(f)
      const el = document.querySelector(s)
      if (!frame || !el) return null
      const a = frame.getBoundingClientRect()
      const b = el.getBoundingClientRect()
      const r = (n) => Math.round(n)
      return {
        descendant: frame.contains(el),
        width: r(b.width),
        box: { top: r(b.top), right: r(b.right), bottom: r(b.bottom), left: r(b.left) },
        frame: { top: r(a.top), right: r(a.right), bottom: r(a.bottom), left: r(a.left) },
      }
    },
    { s: sel, f: FRAME },
  )

const within = (m) =>
  m.box.top >= m.frame.top - EDGE_TOLERANCE_PX &&
  m.box.left >= m.frame.left - EDGE_TOLERANCE_PX &&
  m.box.right <= m.frame.right + EDGE_TOLERANCE_PX &&
  m.box.bottom <= m.frame.bottom + EDGE_TOLERANCE_PX

const detail = (m) =>
  `box ${m.box.top}/${m.box.right}/${m.box.bottom}/${m.box.left}, frame ${m.frame.top}/${m.frame.right}/${m.frame.bottom}/${m.frame.left}`

/**
 * Waits for a transform-driven entrance to finish, and reports whether it did.
 *
 * `transform: none` is the settled state for these sheets: the slide is a
 * keyframe on `transform`, so while it runs the computed value is a matrix.
 */
const settled = async (sel) => {
  try {
    await page.waitForFunction(
      (s) => {
        const el = document.querySelector(s)
        return !!el && getComputedStyle(el).transform === 'none'
      },
      sel,
      { timeout: 5000 },
    )
    return true
  } catch {
    return false
  }
}

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(400)

  // --- the branch under test ------------------------------------------------

  const belowMd = await page.evaluate(() => {
    const token = getComputedStyle(document.documentElement).getPropertyValue('--breakpoint-md').trim()
    return !window.matchMedia(`(min-width: ${token})`).matches
  })
  assert(belowMd, `precondition: ${PHONE.width}px is below md`)

  // The sidebar IS the off-canvas drawer here, asserted in both directions. The
  // count alone is not enough: a build rendering both would satisfy "the drawer
  // exists" while the rail overlapped the list.
  assert((await count(DESKTOP_RAIL)) === 0, 'AC 21: the desktop rail does not render at phone width')

  // --- no horizontal overflow, at scroll 0 ---------------------------------

  const scroll = await page.evaluate(() => ({
    y: window.scrollY,
    scrollWidth: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }))
  assert(scroll.y === 0, 'precondition: the page is at scroll 0', `scrollY ${scroll.y}`)
  assert(scroll.scrollWidth <= scroll.inner, 'AC 21: the document does not scroll horizontally', `${scroll.scrollWidth} <= ${scroll.inner}`)

  // --- the site nav does not overlap the frame, at scroll 0 ----------------

  const overlap = await page.evaluate((f) => {
    const header = document.querySelector('header')
    const frame = document.querySelector(f)
    if (!header || !frame) return null
    return {
      headerBottom: Math.round(header.getBoundingClientRect().bottom),
      frameTop: Math.round(frame.getBoundingClientRect().top),
    }
  }, FRAME)
  assert(overlap !== null, 'the site header and the frame are both present')
  assert(
    overlap !== null && overlap.headerBottom <= overlap.frameTop,
    'AC 21: the site nav does not overlap the frame at scroll 0',
    overlap ? `header bottom ${overlap.headerBottom}, frame top ${overlap.frameTop}` : '',
  )

  // --- the toolbar takes its own rows --------------------------------------
  //
  // "On its own row" is asserted as WRAPPING plus CONTAINMENT, which is what the
  // requirement buys. A toolbar squeezed onto one row at this width either
  // overflows the frame or shrinks its controls below a touch target; both fail
  // one of the two assertions below.
  const toolbar = await against(TOOLBAR)
  assert(toolbar !== null, 'the toolbar is present')
  assert(toolbar !== null && within(toolbar), 'AC 21: the toolbar stays inside the frame', toolbar ? detail(toolbar) : '')

  // ⚠ AC 21 REQUIRES THE TOOLBAR TO TAKE ITS OWN ROW, and that is asserted
  // DIRECTLY below, not inferred. Two earlier versions of this assertion were
  // each defeated by a mutant, and both failures are worth keeping because they
  // are different mistakes:
  //
  //   1. Counting distinct `top` values among the toolbar's direct children and
  //      requiring two or more. Removing `flex-wrap` from the toolbar left that
  //      count at 2 and the gate PASSED, because the toolbar is `items-center`
  //      and a short trigger button and a tall control group are centred against
  //      each other with different tops whether anything wraps or not. It was
  //      measuring vertical alignment.
  //   2. Requiring no control to fall outside the frame. That is a real property
  //      and it is kept below, but it is a DIFFERENT one: dropping the toolbar's
  //      own `flex-wrap` compresses the controls onto one row rather than
  //      pushing any of them out, so the same mutant passed again.
  //
  // What distinguishes a wrapped toolbar from a compressed one is where the
  // control group SITS RELATIVE TO THE TRIGGER. Wrapped, the group starts on a
  // new line, so its top is at or below the trigger's bottom. Compressed, the
  // two share a line and the group's top is above the trigger's bottom. That is
  // the assertion, and dropping `flex-wrap` fails it.
  const rows = await page.evaluate((t) => {
    const toolbar = document.querySelector(t)
    const trigger = toolbar?.querySelector('[data-sidebar="trigger"]')
    // The control cluster is the toolbar's other direct child. Found as "not the
    // trigger's own subtree" rather than by index, so adding a control before it
    // does not silently point this at the wrong element.
    const group = toolbar ? [...toolbar.children].find((c) => !c.contains(trigger)) : null
    if (!toolbar || !trigger || !group) return null
    const r = (n) => Math.round(n)
    const tb = trigger.getBoundingClientRect()
    const gb = group.getBoundingClientRect()
    return { triggerBottom: r(tb.bottom), groupTop: r(gb.top) }
  }, TOOLBAR)
  assert(rows !== null, 'the toolbar, its trigger and its control group are all measurable')
  assert(
    rows !== null && rows.groupTop >= rows.triggerBottom,
    'AC 21: the toolbar controls wrap onto their own row, below the sidebar trigger',
    rows ? `group top ${rows.groupTop}, trigger bottom ${rows.triggerBottom}` : '',
  )

  // Kept from the earlier version, because it is a real and separate property:
  // a control laid out past the frame's edge is hidden by `contain: paint` from
  // a human and stays visible to this check.
  const strays = await page.evaluate(
    ({ t, f }) => {
      const toolbar = document.querySelector(t)
      const frame = document.querySelector(f)
      if (!toolbar || !frame) return null
      const fb = frame.getBoundingClientRect()
      return [...toolbar.querySelectorAll('button')]
        .map((c) => ({ id: c.getAttribute('data-testid'), right: Math.round(c.getBoundingClientRect().right), left: Math.round(c.getBoundingClientRect().left) }))
        .filter((c) => c.right > Math.round(fb.right) || c.left < Math.round(fb.left))
    },
    { t: TOOLBAR, f: FRAME },
  )
  assert(strays !== null, 'the toolbar controls are measurable')
  assert(
    strays !== null && strays.length === 0,
    'AC 21: every toolbar control lies inside the frame',
    strays && strays.length ? `outside: ${strays.map((s) => `${s.id}@${s.left}-${s.right}`).join(', ')}` : 'none outside',
  )

  // --- the drawer and its scrim stay inside the frame ----------------------

  await page.tap('[data-sidebar="trigger"]')
  await page.waitForSelector(DRAWER)
  assert(await settled(DRAWER), 'the drawer entrance animation has finished before it is measured')

  const drawer = await against(DRAWER)
  assert(drawer !== null, 'AC 21: the sidebar opens as the off-canvas drawer')
  assert(drawer?.descendant === true, 'the drawer is portalled into the frame')
  assert(drawer !== null && within(drawer), 'AC 21: the drawer lies inside the frame', drawer ? detail(drawer) : '')
  assert(drawer?.width === DRAWER_WIDTH_PX, `AC 21: the drawer keeps the primitive's ${DRAWER_WIDTH_PX}px width`, `got ${drawer?.width}px`)

  // The scrim has no testid: inside the portal Radix renders the overlay first,
  // so it is the drawer's previous sibling. A contained drawer over a
  // full-window scrim still dims the site nav.
  const scrim = await page.evaluate(
    ({ d, f }) => {
      const frame = document.querySelector(f)
      const el = document.querySelector(d)?.previousElementSibling
      if (!frame || !el) return null
      const a = frame.getBoundingClientRect()
      const b = el.getBoundingClientRect()
      const r = (n) => Math.round(n)
      return {
        descendant: frame.contains(el),
        box: { top: r(b.top), right: r(b.right), bottom: r(b.bottom), left: r(b.left) },
        frame: { top: r(a.top), right: r(a.right), bottom: r(a.bottom), left: r(a.left) },
      }
    },
    { d: DRAWER, f: FRAME },
  )
  assert(scrim !== null, 'the drawer scrim is present')
  assert(scrim !== null && within(scrim), 'AC 21: the drawer scrim lies inside the frame', scrim ? detail(scrim) : '')

  // ⚠ CLOSED BY TAPPING THE SCRIM, NEVER BY `Escape`, AND THE CHOICE IS NOT
  // COSMETIC. A phone has no Escape key, so the scrim is the close a visitor at
  // this width actually has. It also keeps this gate off a known defect: the
  // first `Escape` after the drawer opens closes an invisible tooltip instead,
  // recorded in the phase file at step 5. Using `Escape` here would make this
  // gate red for a reason that has nothing to do with AC 21.
  //
  // The tap lands on the scrim's right-hand side, which is inside the frame and
  // outside the 288px drawer.
  await page.touchscreen.tap(340, 500)
  await sleep(900)
  assert((await count(DRAWER)) === 0, 'AC 21: tapping the scrim closes the drawer')

  // --- the article sheet, and the save that runs through it ----------------
  //
  // ⚠ THE SAVE GOES THROUGH THE SHEET BECAUSE THAT IS THE ONLY PHONE PATH, and
  // this is a measured fact about the shared reader rather than a convenience.
  // A row's per-row actions (`save`, the read toggle) sit in a container that is
  // `opacity-0` and `pointer-events: none` until `group-hover`, with a
  // `pointer-coarse:` escape hatch that applies ONLY at condensed density.
  // Measured under `hasTouch` at the default comfortable density: the row's
  // `save` computes `opacity: 0` and `pointer-events: none`. `/reader` is
  // identical, because the container is shared reader code from an earlier
  // phase, so this is not phase 3's to change and AC 2 forbids changing it here.
  //
  // A gate that called `hover()` first would have hidden all of that and
  // reported a working touch save.
  const target = page.locator('[data-testid="unread-item"]').first()
  const targetId = await target.getAttribute('data-item-id')

  await target.locator('[data-testid="open-item"]').tap()
  await page.waitForSelector(ARTICLE_SHEET)
  assert(await settled(ARTICLE_SHEET), 'the article sheet entrance animation has finished before it is measured')

  const sheet = await against(ARTICLE_SHEET)
  assert(sheet !== null, 'AC 21: tapping a row opens the article sheet')
  assert(sheet !== null && within(sheet), 'AC 21: the article sheet lies inside the frame', sheet ? detail(sheet) : '')

  await page.tap(`${ARTICLE_SHEET} [data-testid="save"]`)
  await page.waitForSelector(`${ARTICLE_SHEET} [data-testid="why-input"]`)
  await page.fill(`${ARTICLE_SHEET} [data-testid="why-input"]`, 'Saved from a phone.')
  await page.tap(`${ARTICLE_SHEET} [data-testid="confirm-save"]`)

  // ⚠ THE SHEET HAS NO TAPPABLE SCRIM AT THIS WIDTH, and the first version of
  // this gate assumed it did. `max-w-[40rem]` is 640px against a 327px frame, so
  // `w-full` wins and the sheet covers the frame edge to edge. Its own
  // `close-article` control is the only pointer close a phone visitor has, which
  // makes asserting it worth more than the scrim tap would have been.
  //
  // ⚠ CLOSED BEFORE THE ROW IS CHECKED, AND THE ORDER IS THE PRODUCT'S, NOT A
  // CONVENIENCE. Saving from inside the sheet deliberately keeps the pager
  // anchored while the save settles, which `gate-demo-reading.mjs` asserts
  // directly, so the row is still in the list underneath. It leaves once the
  // sheet is out of the way. Checking for detachment first reads that anchoring
  // as a failed save.
  await page.tap(`${ARTICLE_SHEET} [data-testid="close-article"]`)
  await sleep(900)
  assert((await count(ARTICLE_SHEET)) === 0, 'AC 21: the sheet closes again by touch')

  // A save is TERMINAL, so the row leaves the unread list. That end state is
  // what AC 21's "a save completed" names, and it is asserted rather than the
  // tap, which would pass against a save that threw.
  let detached = true
  try {
    await page.waitForSelector(`[data-item-id="${targetId}"]`, { state: 'detached', timeout: 8000 })
  } catch {
    detached = false
  }
  assert(detached, 'AC 21: a save completes by touch and the row leaves the unread list', `item ${targetId}`)
} catch (err) {
  // A throw is a failure, not a crash: it keeps the summary line and the exit
  // code meaningful when a mutation run blocks a later interaction.
  failures += 1
  console.error(`FAIL: the gate threw before finishing: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
} finally {
  await browser.close()
}

console.log(failures === 0 ? '\ngate-demo-phone: PASS' : `\ngate-demo-phone: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
