// Demo-parity Phase 2, Step 7: AC 28 — `/demo` gets the optimistic behaviour too.
//
// ⚠ THE PROPERTY IS NOT "THE ROW EVENTUALLY CHANGES". It is that this gate must
// FAIL when the optimistic path is removed. An in-memory adapter resolves in the
// same tick as the call, so on a synchronous fixture an optimistic build and a
// non-optimistic one produce identical DOM at every observable moment, and any
// assertion about the outcome passes on both. The fixture's write settle delay
// (`FIXTURE_WRITE_SETTLE_MS`) is what opens a window to sample, and everything
// below samples INSIDE it.
//
// ⚠ IT COVERS MARK AND SAVE BOTH, because they are two different applies. A gate
// that checked only the mark would pass on a build whose save waited for the
// adapter.
//
// ⚠ THE AFFORDANCE IS PUSH-BASED, and the "returns to zero" assertion is what
// proves it. Nothing on the mutation success path writes React state on its own,
// so a pull-based implementation paints the count going up and never re-renders
// to paint it coming down. That build passes the "goes to 1" half and fails
// here, which is the entire reason both halves are asserted.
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
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (e) => {
  failures += 1
  console.error(`FAIL: uncaught page error: ${e}`)
})

const inFlightCount = async () => {
  const el = page.locator('[data-testid="optimistic-inflight"]')
  if (!(await el.count())) return -1
  return Number(await el.getAttribute('data-count'))
}

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(400)

  assert((await inFlightCount()) === 0, 'AC 28: the affordance renders and starts at zero')

  // MARK
  const row = page.locator('[data-testid="unread-item"]').first()
  const markId = await row.getAttribute('data-item-id')
  await row.hover()

  // ⚠ NO `await` ON THE CLICK. Awaiting it lets the settle delay elapse before
  // the first sample, and every assertion below would then be measuring the
  // settled state — which is identical on a non-optimistic build. This is the
  // one place the gate deliberately does not wait.
  const markClick = row.locator('[data-testid="mark-read"]').click()

  // Sampled INSIDE the window: the row is already gone (the optimistic apply ran
  // before the await) while the mutation is still in flight.
  await page.waitForFunction(
    () => document.querySelector('[data-testid="optimistic-inflight"]')?.getAttribute('data-count') === '1',
    { timeout: 3000 },
  )
  const rowGoneDuringFlight = (await page.locator(`[data-item-id="${markId}"]`).count()) === 0
  assert(rowGoneDuringFlight, 'AC 28: the mark paints BEFORE the adapter settles', `row ${markId}`)
  assert((await inFlightCount()) === 1, 'AC 28: the mark is still in flight at that moment')

  await markClick
  await page.waitForFunction(
    () => document.querySelector('[data-testid="optimistic-inflight"]')?.getAttribute('data-count') === '0',
    { timeout: 3000 },
  )
  // PUSH-BASED. A pull-based registry never re-renders back down and sticks at 1.
  assert((await inFlightCount()) === 0, 'AC 28: the affordance returns to zero, so it is push-based')
  assert((await page.locator(`[data-item-id="${markId}"]`).count()) === 0, 'AC 28: the mark held after settling')

  // SAVE — a different apply, so it gets its own window.
  const saveRow = page.locator('[data-testid="unread-item"]').first()
  const saveId = await saveRow.getAttribute('data-item-id')
  await saveRow.hover()
  await saveRow.locator('[data-testid="save"]').click()
  await page.waitForSelector(`[data-item-id="${saveId}"] [data-testid="why-input"]`)
  await page.fill(`[data-item-id="${saveId}"] [data-testid="why-input"]`, 'Optimistically.')

  const saveClick = page.click(`[data-item-id="${saveId}"] [data-testid="confirm-save"]`)
  await page.waitForFunction(
    () => document.querySelector('[data-testid="optimistic-inflight"]')?.getAttribute('data-count') === '1',
    { timeout: 3000 },
  )
  assert(
    (await page.locator(`[data-item-id="${saveId}"]`).count()) === 0,
    'AC 28: the save paints BEFORE the adapter settles',
    `row ${saveId}`,
  )
  assert((await inFlightCount()) === 1, 'AC 28: the save is still in flight at that moment')

  await saveClick
  await page.waitForFunction(
    () => document.querySelector('[data-testid="optimistic-inflight"]')?.getAttribute('data-count') === '0',
    { timeout: 3000 },
  )
  assert((await inFlightCount()) === 0, 'AC 28: the save affordance returns to zero too')

  await page.click('[data-testid="nav-outbox"]')
  await sleep(700)
  assert(
    (await page.locator('[data-testid="outbox-item"]').count()) === 1,
    'AC 28: the save really completed, so the optimistic paint was not a lie',
  )

  // TWO MUTATIONS ON ONE ITEM, overlapping.
  //
  // ⚠ THE REGISTRY IS KEYED BY ITEM, so a `Set` cannot hold two of them. The
  // second mark registers as the key already present, and then the FIRST to
  // resolve deletes it while the second is still in flight: the affordance
  // reports zero over a live mutation, which is the one thing it exists to deny.
  //
  // The article sheet is what makes the pair reachable. A list row leaves the
  // list on its first read, so it cannot be marked twice; the sheet's toggle
  // keeps the same item on screen and carries the same testid in both states.
  await page.click('[data-testid="feed-row-all"]')
  await sleep(600)
  await page.locator('[data-testid="open-item"]').first().click()
  await page.waitForSelector('[data-testid="article-sheet"]')
  await sleep(400)
  assert((await inFlightCount()) === 0, 'AC 28 precondition: the affordance is back at zero before the pair')

  // Neither click is awaited, for the same reason the first mark is not: both
  // have to be issued inside one settle window or there is no overlap to see.
  //
  // ⚠ THE SAMPLING RUNS IN THE PAGE, NEVER AS A POLL FROM NODE. The overlap
  // window is one `FIXTURE_WRITE_SETTLE_MS`, and a Node-side poll costs
  // a round trip per sample, so under load the first mark settles between two
  // samples and a CORRECT build reports a peak of one. `waitForFunction`
  // evaluates on every animation frame inside the page and cannot miss the
  // transition, which turns a flaky assertion into a deterministic one.
  const firstOfPair = page.click('[data-testid="mark-read-top"]')
  const secondOfPair = page.click('[data-testid="mark-read-top"]')
  const reachedTwo = await page
    .waitForFunction(
      () => Number(document.querySelector('[data-testid="optimistic-inflight"]')?.getAttribute('data-count')) >= 2,
      { timeout: 3000 },
    )
    .then(() => true)
    .catch(() => false)
  assert(reachedTwo, 'AC 28: two overlapping marks on ONE item are counted as two')

  await Promise.all([firstOfPair, secondOfPair])
  await page.waitForFunction(
    () => document.querySelector('[data-testid="optimistic-inflight"]')?.getAttribute('data-count') === '0',
    { timeout: 3000 },
  )
  assert((await inFlightCount()) === 0, 'AC 28: both of the pair clear the registry')
} catch (error) {
  failures += 1
  console.error('gate threw:', error?.message || error)
} finally {
  await browser.close()
}

if (failures > 0) {
  console.error(`gate-demo-optimistic: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-demo-optimistic: all assertions passed')
