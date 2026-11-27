// Demo-parity Phase 3, Step 3 gate: the site nav's waitlist CTA reaches the
// waitlist from a page that is not the homepage (AC 19).
//
// ⚠ A URL CONTAINING `#waitlist` IS NOT THE ASSERTION, and it is the assertion a
// gate falls into writing. A bare `href="#waitlist"` on `/demo` produces
// `/demo#waitlist`, which contains the fragment, matches every substring check
// anyone would reach for, and lands the visitor nowhere: `/demo` has no
// `#waitlist` element, so the browser does not scroll and the page does not
// change. The defect is invisible to a URL check and obvious to a person.
//
// So this gate asserts the END STATE, in three parts, and each one fails on a
// different half of the defect:
//
//   1. the PATH is `/`, so the click actually left `/demo`;
//   2. the `#waitlist` element EXISTS on the page that was reached;
//   3. that element is IN THE VIEWPORT once navigation settles.
//
// Part 3 is the one that matches AC 19's own wording. It is also the part that
// survives a correct href: if the anchors are right and the element still is not
// in view, the next suspect is `scrollRestoration` in `src/router.tsx`, which
// restores a saved scroll position after the fragment scroll. Investigate that
// rather than loosening this assertion.
//
// BOTH CTAs, because there are two and they are in different subtrees. The
// desktop one is in `marketing-desktop-nav`; the mobile one is inside the drawer
// and needs `nav-mobile-toggle` first. The footer's CTA already carries the
// correct href and is not this step's work.
//
// PRECONDITION: the database is seeded with the `home` marketing page. Without
// it `/` renders no `#waitlist` element, part 2 fails, and the failure looks
// like a defect in the anchors. The gate reports the two apart.
//
// Navigates to `/demo` and `/`, never to `/reader`, so it is NOT an AC 2 suite
// member. Run it by hand with BASE_URL set.
//
// MUTATION CONTROL, run at step 3 and recorded in the phase file: put either
// href back to a bare `#waitlist` and require that CTA's own three assertions to
// fail by name.
//
// Env: BASE_URL.
import { chromium } from 'playwright'
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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

/**
 * Where the visitor ended up, measured rather than inferred.
 *
 * `inViewport` is a real intersection against the window box, not "the element
 * exists" and not "the hash is set". An element scrolled past, or never scrolled
 * to, fails it.
 */
const landing = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('#waitlist')
    const box = el ? el.getBoundingClientRect() : null
    return {
      path: window.location.pathname,
      hash: window.location.hash,
      exists: !!el,
      inViewport:
        !!box && box.bottom > 0 && box.top < window.innerHeight && box.right > 0 && box.left < window.innerWidth,
      top: box ? Math.round(box.top) : null,
      viewport: window.innerHeight,
    }
  })

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: DESKTOP })

try {
  // --- the precondition, reported on its own ------------------------------
  //
  // Asserted against `/` BEFORE either CTA is clicked, so an unseeded database
  // cannot be mistaken for a broken anchor. Both failures otherwise read
  // identically: no `#waitlist` in view.
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  const seeded = await page.evaluate(() => !!document.querySelector('#waitlist'))
  assert(seeded, 'precondition: / is seeded and carries a #waitlist element')

  // --- the desktop nav CTA -------------------------------------------------

  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(300)

  await page.click('[data-testid="marketing-waitlist-cta"]')
  await sleep(1200)

  const desktop = await landing(page)
  assert(desktop.path === '/', 'desktop CTA leaves /demo for /', `path ${desktop.path}${desktop.hash}`)
  assert(desktop.exists, 'desktop CTA reaches a page that has a #waitlist element')
  assert(desktop.inViewport, 'desktop CTA leaves #waitlist in the viewport', `top ${desktop.top}px, viewport ${desktop.viewport}px`)

  // --- the banner CTA, which AC 19 names alongside the nav link ------------
  //
  // ⚠ CLICKED, NOT READ. `gate-demo-chrome.mjs` and `gate-demo.mjs` both assert
  // this element's `href` string, and an href assertion is exactly the check
  // AC 19 says is not enough. It is also the weakest place to stop on this
  // particular link: the banner CTA is the demo's primary funnel control, so it
  // is the one most likely to grow an `onClick` that reports the click and then
  // routes, or to become a router `Link`. Either change keeps `/#waitlist` in
  // the markup and lands the visitor at the top of `/`, which is the defect
  // AC 19 exists for, on the link the other two gates only read.
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(300)

  await page.click('[data-testid="waitlist-cta"]')
  await sleep(1200)

  const banner = await landing(page)
  assert(banner.path === '/', 'AC 19: the banner CTA leaves /demo for /', `path ${banner.path}${banner.hash}`)
  assert(banner.exists, 'AC 19: the banner CTA reaches a page that has a #waitlist element')
  assert(banner.inViewport, 'AC 19: the banner CTA leaves #waitlist in the viewport', `top ${banner.top}px, viewport ${banner.viewport}px`)

  // --- the mobile drawer CTA -----------------------------------------------

  await page.setViewportSize(PHONE)
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(300)

  await page.click('[data-testid="nav-mobile-toggle"]')
  await page.waitForSelector('[data-testid="marketing-mobile-menu"]')
  await sleep(300)

  await page.click('[data-testid="marketing-waitlist-cta-mobile"]')
  await sleep(1200)

  const mobile = await landing(page)
  assert(mobile.path === '/', 'mobile CTA leaves /demo for /', `path ${mobile.path}${mobile.hash}`)
  assert(mobile.exists, 'mobile CTA reaches a page that has a #waitlist element')
  assert(mobile.inViewport, 'mobile CTA leaves #waitlist in the viewport', `top ${mobile.top}px, viewport ${mobile.viewport}px`)
} catch (err) {
  // A throw is a FAILURE, not a crash. Without this the summary line and the
  // exit path are skipped entirely, and a mutation run loses the diagnostic the
  // other gates in this phase deliberately keep.
  failures += 1
  console.error(`FAIL: the gate threw before finishing: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
} finally {
  await browser.close()
}

console.log(failures === 0 ? '\ngate-waitlist-anchor: PASS' : `\ngate-waitlist-anchor: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
