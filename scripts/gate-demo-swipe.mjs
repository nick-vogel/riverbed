// Demo-parity Phase 2, Step 3: AC 11 — swipe on `/demo`.
//
// Separate from `gate-demo-reading.mjs` because this one needs a MOBILE context:
// `isMobile`, `hasTouch` and a phone viewport are context options, not things a
// page can be switched into afterwards. Everything else in step 3 runs at
// desktop width in one browser.
//
// ⚠ TOUCH GOES THROUGH CDP, not `page.tap()`. The row follows the finger during
// the gesture, so the gate has to hold the finger DOWN to observe the motion
// feedback and the revealed label. A tap has no mid-gesture to sample, and
// sampling after release measures the settled state, which is identical to never
// having moved. Same approach `gate-swipe-feedback.mjs` uses on `/reader`.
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
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
})
const page = await mobile.newPage()
page.on('pageerror', (e) => {
  failures += 1
  console.error(`FAIL: uncaught page error: ${e}`)
})

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]', { timeout: 15000 })

  const cdp = await mobile.newCDPSession(page)

  const swipeHold = async (fromX, toX, y) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y }] })
    for (let i = 1; i <= 4; i++) {
      const x = Math.round(fromX + ((toX - fromX) * i) / 4)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] })
    }
    await sleep(80)
  }
  // ⚠ THE WAIT HERE SETTLES THE GESTURE, NOT THE MUTATION. A swiped row leaves
  // the list only when BOTH halves are in, the slide finishing and the mark
  // settling, and the settle is the slower of the two. So anything asserting the
  // row's ABSENCE waits for the row itself rather than for this sleep: a fixed
  // wait that has to outlast a mutation is a false failure waiting for a slower
  // machine, and it was measured at 1.6x margin once the settle window widened.
  const release = async () => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await sleep(500)
  }
  const rowGeom = async (locator) => {
    const box = await locator.boundingBox()
    return {
      midY: Math.round(box.y + box.height / 2),
      left: Math.round(box.x),
      right: Math.round(box.x + box.width),
    }
  }

  const firstRow = page.locator('[data-testid="unread-item"]').first()
  const targetId = await firstRow.getAttribute('data-item-id')
  const geom = await rowGeom(firstRow)

  // --- the row follows the finger, and the label under it is revealed --------
  //
  // A swipe that commits with NO motion reads as a dead swipe, which is the
  // decision `SWIPE_MAX_TRAVEL_PX` records. So the feedback is asserted DURING
  // the gesture, before any release.
  await swipeHold(geom.right - 40, geom.right - 120, geom.midY)

  const midGesture = await firstRow.evaluate((el) => {
    const surface = el.querySelector('[data-swipe-surface]')
    const reveal = el.querySelector('[data-swipe-reveal]')
    return {
      transform: surface ? getComputedStyle(surface).transform : 'none',
      revealOpacity: reveal ? Number(getComputedStyle(reveal).opacity) : -1,
    }
  })
  assert(midGesture.transform !== 'none', 'AC 11: the row follows the finger during the gesture', midGesture.transform)
  assert(midGesture.revealOpacity > 0, 'AC 11: the action label under the row is revealed', `opacity ${midGesture.revealOpacity}`)

  await release()

  // --- past the threshold, the action performs -------------------------------
  //
  // A manual mark, so the row leaves the unread view exactly as the toggle's
  // does. That is the same split `gate-demo-reading.mjs` asserts for AC 9.
  //
  // WAITED FOR, NOT SAMPLED. See `release`.
  const swipedRowLeft = await page
    .waitForSelector(`[data-item-id="${targetId}"]`, { state: 'detached', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  assert(
    swipedRowLeft,
    'AC 11: a swipe past the threshold marks the row read and removes it',
    `row: ${targetId}`,
  )
  // The positive control: it is genuinely READ, not merely gone.
  //
  // ⚠ THE SIDEBAR IS AN OFF-CANVAS DRAWER AT THIS WIDTH, so its rows are not
  // reachable until the trigger opens it. Clicking straight through works at
  // desktop width and times out here, which is the difference this gate exists
  // to exercise.
  await page.click('[data-testid="sidebar-toggle"]')
  await sleep(600)
  await page.click('[data-testid="nav-recently-read"]')
  await sleep(700)
  assert(
    (await page.locator(`[data-testid="history-item"][data-item-id="${targetId}"]`).count()) === 1,
    'AC 11 positive control: the swiped row is in Recently read',
  )
  // ⚠ THE RELOAD IS NOT A DRAWER WORKAROUND ANY MORE. It used to be one: the
  // drawer's own scrim intercepted a second click on the trigger, so toggling
  // it shut from here timed out. AC 19 removed that. The `nav-recently-read`
  // click above is a SELECTION, so it closes the drawer by itself and lands
  // focus on `history-list`, and there is nothing left to toggle shut.
  //
  // It is KEPT because it is still doing two things the selection close does
  // not, and both are needed before the next case. The close leaves the reader
  // in Recently read, and the next case reads `unread-item` rows, so something
  // has to return to the unread view. And the reload restores the initial
  // fixture, which is exactly what AC 16 promises and is what makes that case
  // start from a known list rather than from one row short. Measured on
  // 2026-08-26: after the click the page reports history true / unread false /
  // 0 unread rows, and after the reload unread true / 6 rows.
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(400)

  // --- SHORT of the threshold, nothing happens -------------------------------
  //
  // Without this the first assertion passes on a build that marks on ANY touch,
  // which is the failure mode a threshold exists to prevent.
  const shortRow = page.locator('[data-testid="unread-item"]').first()
  const shortId = await shortRow.getAttribute('data-item-id')
  const shortGeom = await rowGeom(shortRow)
  await swipeHold(shortGeom.right - 40, shortGeom.right - 70, shortGeom.midY)
  await release()
  // ⚠ THIS ONE ASSERTS PRESENCE, SO ITS MARGIN MATTERS MORE THAN THE OTHERS'.
  // An absence assertion that samples too early FAILS, which is loud. This one
  // passes when it samples too early, silently, on a build that marks on any
  // touch — so it waits well past the point a committed swipe would have removed
  // the row rather than just past `release`'s gesture settle. `release` alone
  // carried 1.57x over the measured 318ms detach, which is the margin this gate
  // rejected elsewhere.
  await sleep(900)
  assert(
    (await page.locator(`[data-item-id="${shortId}"]`).count()) === 1,
    'AC 11: a swipe SHORT of the threshold performs no action',
    `row: ${shortId}`,
  )
  // And it is still UNREAD, not merely still present. A build that marked it
  // without removing it would satisfy the count above.
  await page.locator(`[data-item-id="${shortId}"]`).hover()
  assert(
    (await page.locator(`[data-item-id="${shortId}"] [data-testid="mark-read"]`).count()) === 1,
    'AC 11: and the short swipe left it unread, so its toggle still offers Mark read',
  )
  const settled = await page
    .locator(`[data-item-id="${shortId}"] [data-swipe-surface]`)
    .evaluate((el) => getComputedStyle(el).transform)
  assert(
    settled === 'none' || settled === 'matrix(1, 0, 0, 1, 0, 0)',
    'AC 11: the row settles back to its resting position',
    settled,
  )

  // --- AC 9 and AC 5: the swipe confirmation, its Undo, and the exit record ---
  //
  // ⚠ THE SECOND SWIPE IS THE ASSERTION THAT MATTERS, and the first two steps
  // exist to reach it. The exit record is deleted in exactly one place, and that
  // place is only reachable once the record's `outcome` leaves `'pending'`. A
  // build that never writes `outcome` leaves the record in the map for the life
  // of the mount, and `isMidExit` makes any row holding a record INERT. So the
  // undone row comes back looking completely ordinary and silently swallows
  // every tap and every swipe from then on.
  //
  // Nothing observable distinguishes those two builds until the row is swiped a
  // SECOND time. That is why the old gate missed this entirely: it asserted only
  // that the row went.
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(400)

  const undoRow = page.locator('[data-testid="unread-item"]').first()
  const undoId = await undoRow.getAttribute('data-item-id')
  const undoGeom = await rowGeom(undoRow)
  await swipeHold(undoGeom.right - 40, undoGeom.right - 120, undoGeom.midY)
  await release()
  // WAITED FOR, NOT SAMPLED. See `release`.
  const undoRowLeft = await page
    .waitForSelector(`[data-item-id="${undoId}"]`, { state: 'detached', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  assert(undoRowLeft, 'AC 9: the swiped row leaves the list')

  const undo = page.locator('[data-sonner-toast] button:has-text("Undo")')
  assert((await undo.count()) === 1, 'AC 9: the swipe confirmation carries an Undo')
  await undo.click()
  await sleep(900)
  assert(
    (await page.locator(`[data-item-id="${undoId}"]`).count()) === 1,
    'AC 9: the Undo returns the row to the list',
    `row: ${undoId}`,
  )

  // The returned row must behave like any other row. On a build that never
  // settles the exit record this swipe does nothing at all.
  const againGeom = await rowGeom(page.locator(`[data-item-id="${undoId}"]`))
  await swipeHold(againGeom.right - 40, againGeom.right - 120, againGeom.midY)
  await release()
  const returnedRowLeft = await page
    .waitForSelector(`[data-item-id="${undoId}"]`, { state: 'detached', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  assert(
    returnedRowLeft,
    'AC 5: a returned row is not inert — a second swipe still acts on it',
    `row: ${undoId}`,
  )
} catch (error) {
  failures += 1
  console.error('gate threw:', error?.message || error)
} finally {
  await browser.close()
}

if (failures > 0) {
  console.error(`gate-demo-swipe: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-demo-swipe: all assertions passed')
