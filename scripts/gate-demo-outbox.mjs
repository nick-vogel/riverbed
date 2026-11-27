// Demo-parity Phase 2, Step 4: AC 14 — save lands in the demo outbox.
//
// The outbox starts EMPTY and the visitor's own save populates it at status
// `pending`. The save is terminal, so the row leaves the unread list, and the
// 24h stall marker is suppressed by `capabilities.outboxStallMarker` because a
// demo capture is never drained.
//
// ⚠ THE STALL ASSERTION'S MECHANISM IS NAMED BECAUSE BOTH OBVIOUS SPELLINGS
// FAIL, and the spec says so:
//
//  * The marker is computed at RENDER time from `Date.now() - savedAt`, so
//    `clock.setFixedTime` alone fires no re-render and the assertion passes
//    whether or not the capability exists. Something must force a render.
//  * A bare `clock.fastForward('24:00:01')` fires every pending timer, which
//    on `/reader` is roughly 21,600 outbox-poll callbacks.
//
// So: install before navigation, SAVE FIRST, then fix the clock at
// `savedAt + threshold + ε`, then force a render by leaving the Outbox view and
// returning. Fixing the clock at an absolute time instead would leave
// `Date.now() - savedAt` at zero, because the save had not happened yet.
//
// Env: BASE_URL.
import { chromium } from 'playwright'
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const OUTBOX_STALLED_AFTER_MS = 24 * 60 * 60 * 1000
const WHY_LINE = 'Because the gate said so.'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// The golden oracle AC 14 requires: LITERAL and hand-authored, never derived by
// calling `renderBody` with vars pulled out by any code the demo also runs.
// Deriving it would only prove the demo is deterministic; it would never prove
// the demo renders the RIGHT thing, and the two are exactly what a golden is
// for. The header block is `DEFAULT_BODY_TEMPLATE` (src/lib/captureDefaults.ts)
// applied to the fixture's `river-1` item (src/fixtures/demoData.ts), plus the
// why-line this gate types in.
//
// It is byte-identical to `gate-demo.mjs`'s own golden apart from that why-line,
// which is the closest thing to a second opinion available here: that string
// predates this phase, was authored against the same template, and this gate
// does not import it precisely so a single edit cannot move both.
const GOLDEN_CAPTURE =
  "title: Apple's next chip is a bet on on-device AI\n" +
  'url: https://www.theverge.com/apple-next-chip-on-device-ai\n' +
  'source: The Verge\n' +
  'published: 2026-01-15\n' +
  'extraction: ok\n' +
  `why: ${WHY_LINE}\n` +
  '\n' +
  'The headline number is raw performance, but the real story is where the work happens: on the device, not in a data center. Apple is wagering that privacy and latency win the next platform race.\n' +
  '\n' +
  'What that means for developers, and for the batteries in your pocket, is the rest of this piece.\n'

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

try {
  // Installed BEFORE navigation. That is the documented load-safe habit rather
  // than the thing that makes `setFixedTime` work, but the habit is cheap and
  // the alternative is a page that has already read the clock.
  await page.clock.install()
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')

  // --- the outbox starts empty ---------------------------------------------
  await page.click('[data-testid="nav-outbox"]')
  await sleep(600)
  assert((await page.locator('[data-testid="outbox-item"]').count()) === 0, 'AC 14: the outbox starts empty')
  assert(
    (await page.locator('[data-testid="outbox-list"]').innerText()).toLowerCase().includes('nothing waiting'),
    'AC 14: the empty outbox says nothing is waiting to sync',
  )
  assert(
    (await page.locator('[data-testid="outbox-pending-count"]').count()) === 0,
    'AC 14: the sidebar carries no pending badge while the outbox is empty',
  )

  // --- the visitor's save populates it --------------------------------------
  await page.click('[data-testid="feed-row-all"]')
  await sleep(600)
  const row = page.locator('[data-testid="unread-item"]').first()
  const savedId = await row.getAttribute('data-item-id')
  const savedTitle = await row.locator('[data-testid="open-item"]').innerText()

  await row.hover()
  await row.locator('[data-testid="save"]').click()
  await page.waitForSelector(`[data-item-id="${savedId}"] [data-testid="why-input"]`)
  // The golden below is written for `river-1` specifically, so a fixture reorder
  // must fail here rather than diff the capture of a different article.
  assert(savedId === 'river-1', 'AC 14 precondition: the golden names the item this gate saves', String(savedId))
  await page.fill(`[data-item-id="${savedId}"] [data-testid="why-input"]`, WHY_LINE)
  await page.click(`[data-item-id="${savedId}"] [data-testid="confirm-save"]`)

  // Terminal: the row leaves the unread list. That is the product's save, not a
  // demo simplification.
  const savedRowDetached = await page
    .waitForSelector(`[data-item-id="${savedId}"]`, { state: 'detached', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  assert(savedRowDetached, 'AC 14: the save is terminal — the row leaves the unread list')

  assert(
    (await page.locator('[data-testid="outbox-pending-count"]').innerText()) === '1',
    'AC 14: the sidebar badge reports one waiting to sync',
  )

  await page.click('[data-testid="nav-outbox"]')
  await sleep(700)
  const saveRow = page.locator('[data-testid="outbox-item"]')
  assert((await saveRow.count()) === 1, 'AC 14: the save appears in the Outbox view')
  assert((await saveRow.getAttribute('data-status')) === 'pending', 'AC 14: its status is pending')
  // ⚠ THE CAPTURE BLOCK IS REMOVED BEFORE THIS TEXT IS READ, and skipping that
  // step silently voids both assertions below. The capture's own header block
  // contains `title: …` and `why: …`, so a whole-row read satisfies both of them
  // off the `<pre>` alone: delete the row's title element and its why-line and
  // they would still pass, over a view showing nothing but a status chip and a
  // block of markdown.
  //
  // The clone is detached, so `innerText` returns nothing on it; `textContent`
  // is the read that works.
  const rowText = await saveRow.evaluate((el) => {
    const clone = el.cloneNode(true)
    clone.querySelectorAll('[data-testid="outbox-capture"]').forEach((node) => node.remove())
    return clone.textContent ?? ''
  })
  assert(rowText.includes(savedTitle.trim()), 'AC 14: the outbox row carries the saved title OUTSIDE the capture')
  assert(rowText.includes(WHY_LINE), 'AC 14: the outbox row carries the why-line OUTSIDE the capture')

  // --- the rendered capture, against the golden -----------------------------
  //
  // ⚠ THE WHOLE STRING, NOT FRAGMENTS OF IT. Containment checks constrain only
  // what they name: the field order, the field names, the blank line separating
  // the header block from the body, and the trailing newline all sit outside
  // them, and so does any field a template change adds. A reordered block would
  // satisfy every containment check while the demo showed a capture no bridge
  // client would recognise.
  //
  // ⚠ `textContent`, NEVER `innerText`. `innerText` is layout-aware: it
  // collapses the blank line between the header block and the body, which is
  // precisely the separator this comparison exists to hold.
  const capturedText = await saveRow.locator('[data-testid="outbox-capture"]').evaluate((el) => el.textContent)
  assert(
    capturedText === GOLDEN_CAPTURE,
    'AC 14: the rendered capture matches the hand-authored golden markdown exactly',
    capturedText === GOLDEN_CAPTURE ? '' : JSON.stringify(capturedText),
  )

  // --- the stall marker stays suppressed ------------------------------------
  //
  // Fixed at savedAt + threshold + ε. `savedAt` is read from the page rather
  // than assumed, because the assertion is about a DURATION and a wrong origin
  // makes it vacuous in the passing direction.
  const savedAt = await saveRow.evaluate((el) => {
    const t = el.querySelector('time')
    return t?.getAttribute('datetime') ?? null
  })
  const origin = savedAt ? Date.parse(savedAt) : Date.now()
  await page.clock.setFixedTime(new Date(origin + OUTBOX_STALLED_AFTER_MS + 60_000))

  // ⚠ FORCE A RENDER. The marker is computed at render time, so a fixed clock
  // on its own changes nothing and the assertion below would pass on a build
  // with no capability at all.
  await page.click('[data-testid="feed-row-all"]')
  await sleep(500)
  await page.click('[data-testid="nav-outbox"]')
  await sleep(700)

  assert((await page.locator('[data-testid="outbox-item"]').count()) === 1, 'AC 14 precondition: the save survived the re-render')
  assert(
    (await page.locator('[data-testid="outbox-stalled"]').count()) === 0,
    'AC 14: the 24h stall marker stays suppressed past the threshold',
  )
  // The precondition that stops the assertion above being vacuous: the clock
  // really did move past the threshold in the PAGE's frame of reference.
  const elapsed = await page.evaluate((iso) => Date.now() - Date.parse(iso), savedAt ?? new Date(origin).toISOString())
  assert(
    elapsed > OUTBOX_STALLED_AFTER_MS,
    'AC 14 precondition: the page clock is genuinely past the stall threshold',
    `${Math.round(elapsed / 3_600_000)}h elapsed`,
  )

  // --- Remove returns the item UNREAD, and a re-save replaces its row --------
  //
  // ⚠ BOTH ARE FIXES WITH NO OTHER COVERAGE. No `/demo` gate clicked Remove at
  // all, and nothing asserted that one article yields one outbox row, so two
  // real repairs sat unguarded.
  await page.click('[data-testid="feed-row-all"]')
  await sleep(600)
  const resaveRow = page.locator('[data-testid="unread-item"]').first()
  const resaveId = await resaveRow.getAttribute('data-item-id')
  await resaveRow.hover()
  await resaveRow.locator('[data-testid="save"]').click()
  await page.waitForSelector(`[data-item-id="${resaveId}"] [data-testid="why-input"]`)
  await page.fill(`[data-item-id="${resaveId}"] [data-testid="why-input"]`, 'First why-line.')
  await page.click(`[data-item-id="${resaveId}"] [data-testid="confirm-save"]`)
  await page.waitForSelector(`[data-item-id="${resaveId}"]`, { state: 'detached', timeout: 8000 })
  await sleep(400)

  await page.click('[data-testid="nav-outbox"]')
  await sleep(700)
  const rowsBeforeRemove = await page.locator('[data-testid="outbox-item"]').count()
  await page.locator(`[data-testid="outbox-item"][data-save-id] [data-testid="outbox-remove"]`).first().click()
  await sleep(300)
  await page.locator('[data-testid="outbox-remove-confirm"]').first().click()
  await sleep(900)
  assert(
    (await page.locator('[data-testid="outbox-item"]').count()) === rowsBeforeRemove - 1,
    'AC 14: Remove takes the save out of the outbox',
  )

  // ⚠ AND THE ITEM COMES BACK UNREAD, NOT MERELY BACK. Remove is the undo of a
  // terminal save, so the row returns AND its read state has to be cleared with
  // it. `loadUnread` seeds read state with `??=`, so it can never overwrite a
  // key it already holds: without an explicit clear the item returned dimmed,
  // carrying a "Mark unread" toggle, counted by the sidebar badge and skipped by
  // the scope count.
  await page.click('[data-testid="feed-row-all"]')
  await sleep(800)
  const returned = page.locator(`[data-item-id="${resaveId}"]`)
  assert((await returned.count()) === 1, 'AC 14: Remove returns the item to the unread list', String(resaveId))
  await returned.hover()
  assert(
    (await returned.locator('[data-testid="mark-read"]').count()) === 1,
    'AC 14: and it returns UNREAD, so its own toggle offers Mark read',
  )

  // The re-save: one article, saved TWICE with no removal between, must end with
  // ONE outbox row. The server upserts by (user, item) and the fixture now does
  // too.
  //
  // ⚠ BOTH SAVES GO THROUGH THE SHEET, and that is the only path that reaches
  // the upsert. A saved article leaves the unread list, so a second save from a
  // list row is unreachable; the sheet stays open after a save, which is exactly
  // what made a second save possible and the upsert necessary. The first version
  // of this block removed the row and then re-saved, so no row existed to
  // replace: it asserted the right number for the wrong reason and passed with
  // the upsert deleted.
  await returned.locator('[data-testid="open-item"]').click()
  await page.waitForSelector('[data-testid="article-sheet"]')
  await sleep(400)
  const outboxRowsBeforePair = rowsBeforeRemove - 1

  for (const whyLine of ['First sheet why-line.', 'Second sheet why-line.']) {
    await page.click('[data-testid="save-top"]')
    await page.waitForSelector('[data-testid="article-sheet"] [data-testid="why-input"]', { timeout: 4000 })
    await page.fill('[data-testid="article-sheet"] [data-testid="why-input"]', whyLine)
    await page.click('[data-testid="article-sheet"] [data-testid="confirm-save"]')
    // Past the settle, so the no-chaining guard has cleared before the next one.
    await sleep(700)
  }

  await page.keyboard.press('Escape')
  await sleep(400)
  await page.click('[data-testid="nav-outbox"]')
  await sleep(700)
  const rowsAfterPair = await page.locator('[data-testid="outbox-item"]').count()
  assert(
    rowsAfterPair === outboxRowsBeforePair + 1,
    'AC 14: saving one article twice leaves ONE outbox row, not two',
    `${rowsAfterPair} rows, expected ${outboxRowsBeforePair + 1}`,
  )
  const outboxText = await page.locator('[data-testid="outbox-list"]').innerText()
  assert(
    outboxText.includes('Second sheet why-line.') && !outboxText.includes('First sheet why-line.'),
    'AC 14: and the surviving row carries the NEWER why-line',
  )

  // --- the no-chaining rule is NOT gated here, and that is recorded ----------
  //
  // A block that drove it lived here until review round 12. It confirmed a save
  // and then confirmed again inside the settle window, and it worked because
  // `runSave` cleared `savingItemId` only when the adapter answered, so the
  // prompt stayed open for the whole window.
  //
  // Round 12 found that behaviour was itself the defect: `reader.tsx`'s `doSave`
  // closes the prompt BEFORE awaiting the mutation, under `riverbed-optimistic-
  // mutations.md`'s AC 11 (NOT this spec's AC 11, which is Swipe), and `/demo` did
  // not. Fixing the divergence removed the only way a gate could reach a second
  // confirm, because the prompt is gone the instant the first one lands.
  //
  // The guard stays, because it is `/reader`'s rule and `/demo` mirrors that
  // plumbing deliberately. Re-opening the prompt on an item whose save is still
  // in flight refuses, exactly as `/reader` does. It is reachable there through a
  // window measured in SECONDS, because `/app-save` runs a live extraction; here
  // the same window is `FIXTURE_WRITE_SETTLE_MS`, and a gate cannot reliably
  // press save, type, and confirm twice inside it.
  //
  // ⚠ DO NOT "FIX" THIS BY WIDENING THE CONSTANT. It was widened once already,
  // for a different gate, and doing it again to reach a guard would be tuning
  // the product to suit the test.

} catch (error) {
  failures += 1
  console.error('gate threw:', error?.message || error)
} finally {
  await browser.close()
}

if (failures > 0) {
  console.error(`gate-demo-outbox: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-demo-outbox: all assertions passed')
