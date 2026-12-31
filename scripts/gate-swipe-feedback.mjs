// Swipe feedback + density-scoped row actions gate (2026-07-27, branch
// fix/pwa-batch-2).
//
// Covers three reported items:
//   A. a row swipe committed with no motion at all, so the gesture read as dead
//   B. the mark-read/save cluster showed on every coarse-pointer row at EVERY
//      density, overlaying the text and truncating titles (Nick, screenshot)
//      REVERSED on 2026-08-23 by RVBD-17 / AC 8, then REVERSED AGAIN on
//      2026-09-11 by #81, which is where it now stands. AC 8 made the cluster
//      reachable on a coarse pointer at every density and answered the overlap
//      complaint with a left-fading wash. The wash covers ~145px of a 390px row,
//      so the complaint stood: "the gradient cuts off like 20% of the list
//      view's horizontal space, so text is lost. we don't need the buttons on
//      the list view." #81 removes the cluster from a coarse pointer entirely
//      and leaves the SWIPE as the touch affordance, which is item A below and
//      is why these two items belong in one file. All three density assertions
//      now read 0; the block's own comment carries the full history and the
//      anti-vacuity argument that replaces the old odd-one-out control.
//   C. swiping forward on the LAST article did nothing instead of going back
//
// Every assertion here was written against the reproduced defect and then
// mutation-tested by reverting its fix; results are in the PR body. If you add a
// check, prove it fails against the broken code before trusting it.
//
// Two things this file is deliberately careful about, because both have produced
// vacuous assertions in this repo before:
//   - it reads COMPUTED style off the real element, never a class string, so a
//     class that is present but overridden cannot pass
//   - the motion checks sample MID-GESTURE (touchMove with no touchEnd), because
//     after touchEnd the surface settles back to 0 and any transform assertion
//     would pass against code that never moved at all
//
// Lane note: BASE_URL, MAILPIT_URL and MONGODB_URL are all or none. Set the three
// together or set none of them, and `lib/lane.mjs` derives the lane from this
// worktree.
import { chromium } from 'playwright'
import { MongoClient, ObjectId } from 'mongodb'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}
const adminLogin = async (c) => (await api('POST', '/users/login', { body: c })).json?.token ?? null

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const f = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = f.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-swipe-feedback: cannot bootstrap admin')
  process.exit(1)
}

// Gates share one Mailpit and one login rate limiter; a back-to-back run trips
// it and the failure surfaces as a waitForURL timeout that looks like a broken
// redirect.
const cl = new MongoClient(MONGO)
await cl.connect()
await cl.db().collection('rateLimit').deleteMany({})
await cl.db().collection('authOtpCounters').deleteMany({})
await cl.close()

const stamp = Date.now()
const feedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: {
      canonicalUrl: `swipe-${stamp}.invalid/f`,
      url: `https://swipe-${stamp}.invalid/f`,
      title: 'Swipe Outlet',
    },
  })
).json?.doc?.id
assert(Boolean(feedId), 'fixture feed created')

// FORTY-FIVE items, and the count is load-bearing four times over. The
// last-article check needs a real end-of-list to swipe past and the earlier
// checks consume rows from the top, so the fixture has to outlast them — but
// more importantly the list must actually OVERFLOW its container, or the
// touch-pan-y scroll assertion measures scrollTop 0 -> 0 and passes for the
// wrong reason, and River has nothing to scroll past to produce the auto-read
// row the read-row block needs. A 4-item fixture failed both. Raised from 25 because
// the LAST block (sub-threshold spring-back) runs after River's auto-read has
// consumed most of the list, and with 25 it intermittently found only 2 unread
// rows left, none of them positioned where a drag could land.
const ITEM_COUNT = 45
const itemIds = []
for (let i = 0; i < ITEM_COUNT; i++) {
  const id = (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedId,
        guidHash: `swipe-${stamp}-${i}`,
        title: `Swipe fixture item ${i} with a headline long enough to wrap on a phone screen`,
        url: `https://swipe-${stamp}.invalid/${i}`,
        summary: 'Summary text under the headline, which is what the action cluster used to overlay.',
        // Descending dates so index 0 sorts newest and the LAST row is index ITEM_COUNT - 1.
        publishedAt: new Date(Date.UTC(2026, 5, 1) - i * 86400000).toISOString(),
        extractionStatus: 'ok',
        extractedHtml: '<p>Body paragraph one.</p><p>Body paragraph two.</p>',
      },
    })
  ).json?.doc?.id
  itemIds.push(id)
}
assert(itemIds.every(Boolean), `${ITEM_COUNT} fixture items created`)

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 20 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 15000 })
}

const browser = await chromium.launch({ headless: true })
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
})
const page = await mobile.newPage()
await otpLogin(page, `swipe-${stamp}@riverbed.test`)
await mobile.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })

// The density fix is media-gated on a coarse pointer, so a fine-pointer context
// would pass every check below while the phone stayed broken.
assert(
  await page.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches),
  'precondition: this context really is a coarse-pointer device',
)

const cdp = await mobile.newCDPSession(page)
const setDensity = async (tier) => {
  await page.click(`[data-testid="density-${tier}"]`)
  await sleep(250)
}
// Reads the live computed value off the real node. A class-string check would
// pass on a class that is present but beaten by another rule.
const clusterOpacity = async (itemId) =>
  page.evaluate((id) => {
    const row = document.querySelector(`[data-item-id="${id}"]`)
    const cluster = row?.querySelector('[data-testid="save"]')?.closest('div')
    return cluster ? Number(getComputedStyle(cluster).opacity) : null
  }, itemId)

// How many of the RENDERED rows are still unread, read off each row's own
// read/unread toggle: an unread row carries `mark-read`, a read one carries
// `mark-unread`. The list is virtualized, so this is a count of the window and
// never the feed total. That is the right measure for the one assertion using
// it, which is that a single named row crossed BACK to unread while the window
// stood still (no scroll between the two samples, and an `unread` mark neither
// removes a row nor refetches the list).
const renderedUnreadCount = () =>
  page.locator('[data-testid="unread-item"]').filter({ has: page.locator('[data-testid="mark-read"]') }).count()

// The dim an already-read row wears (`opacity-60` on the row's gridcell). Read
// off the gridcell rather than off the row, because the row element itself is
// never dimmed and would report 1 in both states.
const rowDimOpacity = async (itemId) =>
  page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="unread-item"][data-item-id="${id}"] [role="gridcell"]`)
    return el ? Number(getComputedStyle(el).opacity) : null
  }, itemId)

const surfaceShift = async (itemId) =>
  page.evaluate((id) => {
    const el = document.querySelector(`[data-item-id="${id}"] [data-swipe-surface]`)
    if (!el) return null
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform)
    return m.m41
  }, itemId)

// Everything about one row's reveal that any assertion in this file needs:
// which action it announces, how lit it is, its fill, and for EACH of the two
// label slots its colour, its opacity, its TEXT and its icon.
//
// The text and the icon were added on 2026-08-23, in review, and the reason is
// worth keeping. Until then this helper reported only which SLOT was lit, and
// every label assertion in the file was written on top of that: `leftOpacity
// === 1 && rightOpacity === 0` under a message that said "it is the Save label
// that is shown". The message named the content; the predicate could not see
// it. Reverting AC 6's label change (putting `isRead ? 'Unread' : 'Save'` back
// in the LEFT span) therefore lit a label reading "Unread" on the ember fill
// while the release opened the SAVE prompt, and the whole file stayed green,
// as did `pnpm test`, which covers `rowSwipeAction`'s table and not its labels.
// A gesture whose label promises one thing while its release does another is
// precisely what ReaderRow.tsx claims in its own comment it cannot do, and
// nothing anywhere held it to that. Slot plus content, together, is the
// contract; either one alone reads as coverage while being half of it.
//
// `textContent` is safe on these spans even though each also holds an icon:
// a lucide icon renders as `<svg>` with `<path>` children and contributes no
// text nodes. The icon is read separately, off the lucide class token, which is
// the only distinguishing mark it carries (the spans are `aria-hidden`, so
// there is no accessible name to read instead). That token comes from
// lucide-react, so it is a coupling to a dependency rather than to our own
// markup; if a lucide upgrade ever renames it, fix the expected token here, and
// do not drop the assertion, because the icon is half of what AC 6 specifies.
const revealState = async (itemId) =>
  page.evaluate((id) => {
    const el = document.querySelector(`[data-item-id="${id}"] [data-swipe-reveal]`)
    if (!el) return null
    const left = el.querySelector('[data-reveal-left]')
    const right = el.querySelector('[data-reveal-right]')
    const iconOf = (span) => {
      const svg = span.querySelector('svg')
      return svg ? [...svg.classList].filter((c) => c.startsWith('lucide-')) : []
    }
    return {
      action: el.dataset.swipeAction ?? null,
      opacity: Number(getComputedStyle(el).opacity),
      bg: getComputedStyle(el).backgroundColor,
      leftColor: getComputedStyle(left).color,
      rightColor: getComputedStyle(right).color,
      leftOpacity: Number(getComputedStyle(left).opacity),
      rightOpacity: Number(getComputedStyle(right).opacity),
      leftLabel: left.textContent.trim(),
      rightLabel: right.textContent.trim(),
      leftIcon: iconOf(left),
      rightIcon: iconOf(right),
    }
  }, itemId)

// Resolves a design token to the rgb() string the browser will report, by
// reading it off a real probe element.
//
// NOT hard-coded hex, deliberately. --primary is #0E4D6E in light and #58A6C9 in
// dark, so a literal would pin this gate to one theme and fail the other for a
// reason that has nothing to do with the swipe. Reading the token also means a
// deliberate palette change updates the expectation with the palette, while
// swapping which TOKEN the reveal uses (the mistake worth catching) still fails.
const tokenRgb = async (name) =>
  page.evaluate((n) => {
    const probe = document.createElement('div')
    probe.style.cssText = `position:absolute;left:-9999px;background-color:var(${n})`
    document.body.appendChild(probe)
    const v = getComputedStyle(probe).backgroundColor
    probe.remove()
    return v
  }, name)

// Holds the finger down: touchStart + touchMoves and NO touchEnd, so the caller
// can observe the row mid-gesture. Sampling after release would measure the
// settled state, which is identical to never having moved.
const swipeHold = async (fromX, toX, y) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y }] })
  const steps = 4
  for (let i = 1; i <= steps; i++) {
    const x = Math.round(fromX + ((toX - fromX) * i) / steps)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] })
  }
  await sleep(60)
}
const release = async () => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(450)
}

const rowGeom = async (locator) => {
  const box = await locator.boundingBox()
  return { midY: Math.round(box.y + box.height / 2), left: Math.round(box.x), right: Math.round(box.x + box.width) }
}

// ------------------------------------------------- B: density scoping ------
//
// ⚠ ALL THREE NOW ASSERT ZERO (#81, 2026-09-11), and this block has been
// rewritten twice. The full history, because the direction has flipped twice and
// a reader who only sees the current state will flip it a third time:
//
//   2026-07-27  comfortable 0, full 0, condensed 1. Hide the cluster everywhere
//               but condensed, to answer Nick's screenshot of buttons overlaying
//               and truncating titles. That answer carried RVBD-17 inside it: a
//               hidden cluster is also `pointer-events-none`, so a tap aimed at
//               Mark read passed through to the summary and opened the article.
//               The taller the density the taller the summary, so the two
//               densities that hid the cluster were exactly the two where the
//               tap had somewhere wrong to land.
//   2026-08-23  all three 1 (AC 8). Reveal it everywhere on a coarse pointer and
//               answer the overlap with a left-fading wash instead.
//   2026-09-11  all three 0 (#81). The wash did not answer it: it covers ~145px
//               of a 390px row, which is the same complaint in a softer colour.
//               The cluster leaves the coarse pointer entirely and the SWIPE is
//               the touch affordance, which is what the rest of this file is
//               about.
//
// THE ANTI-VACUITY ARGUMENT HAS MOVED, and this is the part not to drop. When
// the three assertions disagreed with each other, the odd one out was the
// control: condensed reading 1 while the others read 0 proved the block was
// measuring a real density gate rather than a cluster that happened to be
// visible for some unrelated reason. Three identical zeroes cannot do that on
// their own. Two things replace it:
//
//   - `clusterOpacity` returns NULL when the element is not there at all, and
//     `=== 0` rejects null. So "the cluster was deleted from the DOM" cannot
//     pass as "the cluster is hidden", which matters because deleting it would
//     also take the fine-pointer hover cluster from a hybrid device.
//   - gate-pwa-touch.mjs's desktop context asserts the SAME element reaches
//     opacity 1 on hover. That is the proof the zeroes here are a choice about
//     the input device and not a cluster that can never be shown.
//
// The hit test itself is still NOT asserted here; opacity is not a hit test.
// gate-pwa-touch.mjs owns `elementFromPoint` at the button's centre, and owns
// the inverted version of it too.
await setDensity('comfortable')
const rowA = page.locator('[data-testid="unread-item"]').first()
const idA = await rowA.getAttribute('data-item-id')
const comfortableOpacity = await clusterOpacity(idA)
assert(
  comfortableOpacity === 0,
  `item B (#81): at comfortable density on touch the action cluster is ABSENT, so the row keeps its full width for text (opacity ${comfortableOpacity}, null would mean the node is gone)`,
)

await setDensity('full')
const fullOpacity = await clusterOpacity(idA)
assert(
  fullOpacity === 0,
  `item B (#81): at full density it is absent too, which is where the wash covered the most text (opacity ${fullOpacity})`,
)

await setDensity('condensed')
const condensedOpacity = await clusterOpacity(idA)
assert(
  condensedOpacity === 0,
  `item B (#81): and at condensed, so this is the input device and not a density rule (opacity ${condensedOpacity})`,
)


// ------------------------------------------------ A: motion feedback -------
await setDensity('comfortable')
const geomA = await rowGeom(rowA)

// Left swipe on an UNREAD row = mark read.
await swipeHold(geomA.right - 40, geomA.right - 140, geomA.midY)
const leftShift = await surfaceShift(idA)
const leftReveal = await revealState(idA)
assert(leftShift !== null && leftShift < -20, `item A: the row follows the finger on a left swipe (shift ${leftShift}px)`)
assert(leftReveal?.opacity > 0, `item A: the action underneath is revealed as the row moves (opacity ${leftReveal?.opacity})`)
assert(leftReveal?.action === 'read', `item A: a left swipe on an unread row announces "read" (got ${leftReveal?.action})`)
assert(
  leftReveal?.rightOpacity === 1 && leftReveal?.leftOpacity === 0,
  'item A: it is the Mark read label that is shown, not the save/unread one',
)
// AC 6, the label CONTENT, on all four direction-and-state combinations. The
// assertion above proves only which SLOT is lit; the slot is not the promise.
// Both halves are needed and neither substitutes for the other: a build that
// lights the correct slot with the wrong words in it passes the opacity check,
// and a build that puts the right words in both slots passes a content check
// that does not also pin which one is showing.
//
// Four combinations, because the point of RVBD-16 is that a direction means one
// thing everywhere. Two would leave the state axis unpinned, which is the axis
// this phase changed.
assert(
  leftReveal?.rightLabel === 'Mark read',
  `AC 6: a leftward swipe on an UNREAD row is labelled "Mark read" (got "${leftReveal?.rightLabel}")`,
)
assert(
  leftReveal?.rightIcon?.includes('lucide-check-check'),
  `AC 6: and it carries the CheckCheck icon (got ${JSON.stringify(leftReveal?.rightIcon)})`,
)
// --- Reveal fills (2026-08-06, from the phase 1b attended walkthrough).
//
// The colour carries the meaning here, so it is graded like any other claim.
// Per docs/design/brief.md river blue is the read/unread AXIS and ember is
// reserved for save alone, which is why swapping the two has to fail rather than
// merely look odd.
//
// What actually stops these from being vacuous is the SAVE assertion: an element
// that were blue regardless of its action fails `rightReveal.bg === EMBER_STRONG`
// below. The check immediately following is a sanity check on the probe helper
// itself, NOT the anti-vacuity control — an earlier comment here claimed it was,
// which overstated what it does.
const noFill = await tokenRgb('--nonexistent-token-baseline')
assert(
  noFill === 'rgba(0, 0, 0, 0)',
  `precondition: tokenRgb reports transparent for an unset token (${noFill}), so a mistyped token name cannot read as a colour`,
)
const RIVER = await tokenRgb('--primary')
const EMBER_STRONG = await tokenRgb('--ember-strong')
const ON_RIVER = await tokenRgb('--primary-foreground')
const ON_EMBER = await tokenRgb('--ember-foreground')
assert(
  RIVER !== EMBER_STRONG,
  `precondition: river and ember resolve to DIFFERENT colours (${RIVER} vs ${EMBER_STRONG}) — else "save is not blue" proves nothing`,
)
assert(leftReveal?.bg === RIVER, `item A: the mark-read reveal is filled river blue --primary (${leftReveal?.bg} vs ${RIVER})`)
assert(
  leftReveal?.rightColor === ON_RIVER,
  `item A: and its label is --primary-foreground, readable on that fill (${leftReveal?.rightColor} vs ${ON_RIVER})`,
)
await release()
assert(
  (await page.locator(`[data-testid="unread-item"][data-item-id="${idA}"]`).count()) === 0,
  'item A: releasing past the threshold still commits the action (row left the unread list)',
)

// Right swipe on an UNREAD row = save. The direction used to be a no-op here.
const rowB = page.locator('[data-testid="unread-item"]').first()
const idB = await rowB.getAttribute('data-item-id')
const geomB = await rowGeom(rowB)
// Starts well clear of the left edge: the first 32px are the iOS back zone.
await swipeHold(geomB.left + 90, geomB.left + 200, geomB.midY)
const rightShift = await surfaceShift(idB)
const rightReveal = await revealState(idB)
assert(rightShift !== null && rightShift > 20, `item A: the row follows the finger on a right swipe (shift ${rightShift}px)`)
assert(rightReveal?.action === 'save', `item A: a right swipe on an unread row announces "save" (got ${rightReveal?.action})`)
assert(
  rightReveal?.bg === EMBER_STRONG,
  `item A: the save reveal is filled --ember-strong, NOT --ember (${rightReveal?.bg} vs ${EMBER_STRONG}) — white on --ember is 3.23:1 light / 2.60:1 dark, both failing AA`,
)
assert(
  rightReveal?.bg !== RIVER,
  'item A: and the save fill is NOT the read/unread blue, so the two gestures stay distinguishable',
)
assert(
  rightReveal?.leftColor === ON_EMBER,
  `item A: the Save label is --ember-foreground, readable on ember (${rightReveal?.leftColor} vs ${ON_EMBER})`,
)
assert(
  rightReveal?.leftOpacity === 1 && rightReveal?.rightOpacity === 0,
  'item A: it is the Save label that is shown on a right swipe, not Mark read',
)
assert(
  rightReveal?.leftLabel === 'Save',
  `AC 6: a rightward swipe on an UNREAD row is labelled "Save" (got "${rightReveal?.leftLabel}")`,
)
assert(
  rightReveal?.leftIcon?.includes('lucide-bookmark'),
  `AC 6: and it carries the Bookmark icon (got ${JSON.stringify(rightReveal?.leftIcon)})`,
)
await release()
assert(
  await page.locator('[data-testid="save-why-input"], input[placeholder*="why" i]').first().isVisible().catch(() => false),
  'item A: releasing a right swipe past the threshold opens the save-with-why prompt',
)
await page.keyboard.press('Escape')
await sleep(200)

// A second finger arriving mid-gesture must not strand the row it interrupts.
// One ref is shared by every row, so a touchstart elsewhere takes it over; the
// interrupted row's own touchend can then no longer match it, and before the fix
// it returned early WITHOUT restoring the inline transform. React does not own
// that style (the surface has no style prop), so nothing ever cleared it and the
// row sat visibly off-centre with its action label lit until it scrolled out of
// the virtual window.
const rowsForMulti = page.locator('[data-testid="unread-item"]')
const idM0 = await rowsForMulti.nth(0).getAttribute('data-item-id')
const geomM0 = await rowGeom(rowsForMulti.nth(0))
const geomM1 = await rowGeom(rowsForMulti.nth(1))
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: geomM0.right - 40, y: geomM0.midY }] })
await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: geomM0.right - 115, y: geomM0.midY }] })
await sleep(60)
assert(
  (await surfaceShift(idM0)) < -20,
  'precondition: row 0 really is mid-swipe before the second finger lands (else the strand check is vacuous)',
)
// Second finger on a DIFFERENT row, then both lift.
await cdp.send('Input.dispatchTouchEvent', {
  type: 'touchStart',
  touchPoints: [
    { x: geomM0.right - 115, y: geomM0.midY, id: 1 },
    { x: geomM1.right - 40, y: geomM1.midY, id: 2 },
  ],
})
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
await sleep(600)
const strandedShift = await surfaceShift(idM0)
const strandedReveal = await revealState(idM0)
assert(
  strandedShift === 0,
  `item A: a second finger mid-gesture does not strand the interrupted row off-centre (shift ${strandedShift}px)`,
)
assert(
  strandedReveal?.opacity === 0,
  `item A: and its action label is put away too (reveal opacity ${strandedReveal?.opacity})`,
)

// A vertical drag must not move the row at all, or the gesture would fight
// scrolling. This is the check that would fail if the lock were removed.
const rowC = page.locator('[data-testid="unread-item"]').first()
const idC = await rowC.getAttribute('data-item-id')
const geomC = await rowGeom(rowC)
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: geomC.right - 60, y: geomC.midY }] })
await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: geomC.right - 78, y: geomC.midY - 90 }] })
await sleep(60)
const verticalShift = await surfaceShift(idC)
assert(
  verticalShift === 0,
  `item A: a vertical-dominant drag never moves the row sideways (shift ${verticalShift}px)`,
)
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
await sleep(300)

// NOT GATED, deliberately: the reveal's transition reset on touchstart (the fix
// for the label fading in behind the finger from a row's SECOND swipe onward).
// Catching it needs two swipes on the SAME row, and the row a given step lands
// on varies with what earlier steps consumed — across attempts the second swipe
// hit a read row (a legitimate no-op under the truth table of the time; RVBD-16
// has since made a read row commit in both directions, so that particular
// obstacle is gone and only the placement one remains), then a row that had
// scrolled under the sticky toolbar. Rather than ship a check that passes for
// the wrong reason, it
// is recorded as uncovered. Verify it by hand: swipe one row twice and watch
// whether the label tracks the finger the second time.

// The scroll half of the same property, and the one that actually protects
// AC 16's "no scroll hijack" for the row gesture. The check above only proves
// the row does not move SIDEWAYS on a vertical drag, which `touch-action: none`
// would satisfy just as well while silently making the feed unscrollable by
// dragging on a row — verified: swapping touch-pan-y for touch-none passed this
// whole file, gate-pwa-touch and all unit tests.
//
// Asserted two ways, because neither alone is enough. The computed value is the
// contract we hand the browser (and `getComputedStyle` resolves overrides, so a
// competing rule cannot hide behind a class that is merely present). The
// synthesized gesture then proves the browser honours it on a drag that STARTS
// on a row, which is the case the user actually performs.
const surfaceTouchAction = await page.evaluate(() => {
  const el = document.querySelector('[data-testid="unread-item"] [data-swipe-surface]')
  return el ? getComputedStyle(el).touchAction : null
})
assert(
  surfaceTouchAction === 'pan-y',
  `item A: the swipe surface keeps touch-action pan-y, so the browser still owns vertical panning (got ${surfaceTouchAction})`,
)

const listScrollTop = () => page.evaluate(() => document.querySelector('[data-testid="unread-list"]')?.scrollTop ?? -1)
await page.evaluate(() => {
  const l = document.querySelector('[data-testid="unread-list"]')
  if (l) l.scrollTop = 0
})
await sleep(300)
const scrollBefore = await listScrollTop()
// Anchor to the LIST's own box, not to a row's. Which row sits where varies with
// what earlier steps consumed, and aiming at a row that had scrolled off made
// synthesizeScrollGesture throw "Position out of bounds" on some runs.
const listBox = await page.locator('[data-testid="unread-list"]').boundingBox()
const gx = Math.round(listBox.x + listBox.width / 2)
const gy = Math.round(listBox.y + Math.min(listBox.height / 2, 300))
// The gesture must START ON A ROW for this to test anything — that is the whole
// claim. Assert it rather than assume it.
assert(
  await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-testid="unread-item"]'), { x: gx, y: gy }),
  'precondition: the scroll gesture starts on a row (else touch-pan-y is untested)',
)
// synthesizeScrollGesture, not a hand-rolled touchMove sequence: dispatchTouchEvent
// delivers events to the page but does not drive Chrome's scroll pipeline, so a
// manual drag reports scrollTop unchanged even when the app is perfectly fine.
await cdp.send('Input.synthesizeScrollGesture', {
  x: gx,
  y: gy,
  yDistance: -260,
  gestureSourceType: 'touch',
  speed: 800,
})
await sleep(900)
const scrollAfter = await listScrollTop()
assert(
  scrollAfter > scrollBefore,
  `item A: a vertical drag STARTED ON A ROW still scrolls the feed (scrollTop ${scrollBefore} -> ${scrollAfter})`,
)

// ------------------------------------------ A: BOTH directions on a READ row
//
// This block used to gate the opposite claim: that a leftward swipe on an
// already-read row moved nothing, because `rowSwipeAction` returned null there
// and there was nothing to commit. RVBD-16 deleted that cell. Under Nick's
// direction-fixed rule a swipe direction has ONE meaning whatever the row's
// state, so a read row commits in both directions: rightward saves, leftward
// toggles the read/unread axis back to unread. `rowSwipeAction` returns null for
// `dx === 0` alone now, and `onTouchEnd`'s threshold check has already returned
// on any |dx| below SWIPE_THRESHOLD_PX, so no gesture a finger can make reaches
// the null case at all. There is nothing left here to assert a no-op about.
//
// What replaced it matters more than what it replaced. The old third assertion,
// "the no-op swipe leaves the row in place", still PASSED against the new code
// (measured on this branch, 2026-08-23) and passed for the opposite reason: an
// `unread` commit un-dims the row WITHOUT removing it from the list, so "still
// in place" was true of a committed action as readily as of a dead one. A green
// assertion that cannot tell the two apart is worse than a red one, so it is
// replaced by a commit assertion: the row un-dims and the unread count goes up.
//
// Reaching a read row that is still ON the list is the fiddly part, and it is
// unchanged: a MANUAL mark removes the row, so Triage never leaves one behind.
// River's auto-read is the one path that marks a row and leaves it in place
// (dimmed), so scroll it past in River and swipe the dimmed row that remains.
//
// ORDER IS LOAD-BEARING inside the block. The rightward save is asserted first,
// while the row is still read. The leftward toggle then commits `unread` and the
// row stops being a read row, so it can only ever be the last thing done to it.
const riverBtn = page.locator('[data-testid="mode-river"]')
assert(await riverBtn.count().then((n) => n > 0), 'precondition: the River mode control exists')
await riverBtn.click()
await sleep(600)
await page.evaluate(() => {
  const l = document.querySelector('[data-testid="unread-list"]')
  if (l) l.scrollTop = 400
})
await sleep(1200)
const readRow = page.locator('[data-testid="unread-item"]').filter({ has: page.locator('[data-testid="mark-unread"]') }).first()
const hasReadRow = await readRow.count().then((n) => n > 0)
assert(hasReadRow, 'precondition: River auto-read left a READ row still on the list to swipe')
if (hasReadRow) {
  const idR = await readRow.getAttribute('data-item-id')
  await readRow.scrollIntoViewIfNeeded()
  await sleep(400)
  const geomR = await rowGeom(page.locator(`[data-item-id="${idR}"]`))
  // Landing is asserted for the same reason it always was, with a different
  // claim resting on it: a swipe aimed under the sticky toolbar or at an
  // off-viewport row reports shift 0 and announces no action, which would now
  // read as a failure rather than a false pass, but either way it would be
  // telling us about the aim and not about the product. Hit-testing the start
  // point is independent of everything measured after it.
  const landsOnRow = (x, y) =>
    page.evaluate(
      ({ x, y, id }) => document.elementFromPoint(x, y)?.closest('[data-item-id]')?.getAttribute('data-item-id') === id,
      { x, y, id: idR },
    )
  const rowSavePrompts = () => page.locator('[data-testid="unread-list"] [data-testid="save-prompt"]').count()

  // ---- AC 7a: RIGHTWARD on a READ row saves, exactly as on an unread one.
  //
  // This is RVBD-16 itself: an item River auto-read as Nick scrolled past used
  // to be unreachable from the list on touch, because the rightward swipe on a
  // read row meant mark-unread and the buttons were hidden at this density.
  // Now the same gesture that saves everywhere else saves here too.
  //
  // The control comes FIRST and it is not decoration. `found 1` after the
  // gesture proves nothing unless the prompt was absent before it, and the row
  // and the article sheet both render a `SavePrompt` for the same
  // `savingItemId`, so the locator is scoped to the list rather than left bare.
  const promptsBefore = await rowSavePrompts()
  assert(promptsBefore === 0, `AC 7a control: no save prompt is open BEFORE the rightward swipe (found ${promptsBefore})`)
  // Starts well clear of the left edge: the first 32px are the iOS back zone.
  const saveStartX = geomR.left + 90
  assert(
    await landsOnRow(saveStartX, geomR.midY),
    'precondition: the rightward swipe starts ON the read row (else the save below proves nothing)',
  )
  await swipeHold(saveStartX, geomR.left + 200, geomR.midY)
  const readSaveShift = await surfaceShift(idR)
  const readSaveReveal = await revealState(idR)
  assert(
    readSaveShift !== null && readSaveShift > 20,
    `AC 7a: an ALREADY-READ row follows the finger rightward (shift ${readSaveShift}px)`,
  )
  assert(
    readSaveReveal?.action === 'save',
    `AC 7a: and the rightward gesture on a READ row announces "save", not "unread" (got ${readSaveReveal?.action})`,
  )
  // The fill is the other half of AC 6's promise, and it is the half a reader
  // sees before the label resolves: after the direction fix, ember means save
  // and river blue means the read/unread axis, on every row in both states. A
  // read row showing anything but ember rightward would put the mapping back to
  // being state-dependent while every label still read correctly.
  assert(
    readSaveReveal?.bg === EMBER_STRONG,
    `AC 7a: the read row's rightward reveal is filled --ember-strong, the same fill an unread row shows (${readSaveReveal?.bg} vs ${EMBER_STRONG})`,
  )
  assert(
    readSaveReveal?.bg !== RIVER,
    'AC 7a: and it is NOT the river blue of the read/unread axis, so fill still maps one-to-one to direction',
  )
  assert(
    readSaveReveal?.leftOpacity === 1 && readSaveReveal?.rightOpacity === 0,
    'AC 7a: it is the Save label that is lit on a read row, which used to be where Unread lived',
  )
  // THE combination that carried the defect this pair was added for. Before
  // RVBD-16 this slot read `isRead ? 'Unread' : 'Save'`, so a READ row is the
  // one row where reverting AC 6's change leaves the label saying "Unread" over
  // the ember save fill while the release below opens the save prompt. The
  // opacity assertion above cannot see that, and neither could anything else in
  // the repo until these two lines existed.
  assert(
    readSaveReveal?.leftLabel === 'Save',
    `AC 6: a rightward swipe on a READ row is labelled "Save" too, not "Unread" (got "${readSaveReveal?.leftLabel}")`,
  )
  assert(
    readSaveReveal?.leftIcon?.includes('lucide-bookmark'),
    `AC 6: and it carries the Bookmark icon on a read row as well (got ${JSON.stringify(readSaveReveal?.leftIcon)})`,
  )
  await release()
  const promptsAfter = await rowSavePrompts()
  assert(
    promptsAfter === 1,
    `AC 7a: releasing that swipe past the threshold opens the save-with-why prompt on a READ row (found ${promptsAfter})`,
  )
  await page.keyboard.press('Escape')
  await sleep(400)
  // Asserted, not assumed: `onTouchStart` returns early while this row's prompt
  // is open, so a prompt left up would silently swallow the leftward gesture
  // below and its shift assertion would fail for a reason that has nothing to do
  // with the read/unread toggle.
  const promptsClosed = await rowSavePrompts()
  assert(promptsClosed === 0, `precondition: the save prompt closed again before the leftward swipe (found ${promptsClosed})`)

  // ---- AC 7b: LEFTWARD on a READ row commits `unread`.
  //
  // Sampled BEFORE the gesture and after the commit, with no scroll in between,
  // which is what makes the count comparable: an `unread` mark neither removes a
  // row nor refetches the list, so the virtual window holds still across it.
  const unreadBefore = await renderedUnreadCount()
  const dimBefore = await rowDimOpacity(idR)
  assert(dimBefore !== null && dimBefore < 1, `precondition: the read row really is dimmed before the swipe (opacity ${dimBefore})`)
  const geomR2 = await rowGeom(page.locator(`[data-testid="unread-item"][data-item-id="${idR}"]`))
  const startX = geomR2.right - 40
  assert(
    await landsOnRow(startX, geomR2.midY),
    'precondition: the leftward swipe starts ON the read row (else "it followed the finger" proves nothing)',
  )
  await swipeHold(startX, geomR2.right - 150, geomR2.midY)
  const unreadShift = await surfaceShift(idR)
  const unreadRevealMid = await revealState(idR)
  assert(
    unreadShift !== null && unreadShift < -20,
    `item A: a left swipe on an ALREADY-READ row FOLLOWS the finger, because it has something to commit (shift ${unreadShift}px)`,
  )
  assert(
    unreadRevealMid?.action === 'unread' && unreadRevealMid?.opacity > 0,
    `item A: and it announces "unread", the other end of the axis a left swipe always toggles (action ${unreadRevealMid?.action}, opacity ${unreadRevealMid?.opacity})`,
  )
  // The fourth combination, and the only one where the RIGHT slot is expected
  // to read something other than "Mark read". This slot is state-dependent by
  // design (one axis, two ends), so it is also the one place a hard-coded
  // label would still pass every other check in the file: pinning it to
  // `Mark read` for both states leaves the unread-row assertion above green
  // and only this one red.
  assert(
    unreadRevealMid?.rightLabel === 'Unread',
    `AC 6: a leftward swipe on a READ row is labelled "Unread", the other end of the same axis (got "${unreadRevealMid?.rightLabel}")`,
  )
  assert(
    unreadRevealMid?.rightIcon?.includes('lucide-undo-2'),
    `AC 6: and it carries the Undo2 icon rather than CheckCheck (got ${JSON.stringify(unreadRevealMid?.rightIcon)})`,
  )
  await release()
  // The commit, asserted three ways because "the row is still listed" alone
  // cannot see it. An `unread` commit deliberately leaves the row where it is,
  // so staying listed is true of a dead gesture and a live one alike, which is
  // exactly how the assertion this replaces stayed green through the change.
  const stillListed = await page.locator(`[data-testid="unread-item"][data-item-id="${idR}"]`).count()
  assert(
    stillListed === 1,
    `item A: the unread commit leaves the row IN the list (only the read commit slides a row out) (found ${stillListed})`,
  )
  const nowUnread = await page.locator(`[data-testid="unread-item"][data-item-id="${idR}"] [data-testid="mark-read"]`).count()
  const stillRead = await page.locator(`[data-testid="unread-item"][data-item-id="${idR}"] [data-testid="mark-unread"]`).count()
  assert(
    nowUnread === 1 && stillRead === 0,
    `item A: the 'unread' action COMMITS, and the row's toggle offers Mark read again (mark-read ${nowUnread}, mark-unread ${stillRead})`,
  )
  const dimAfter = await rowDimOpacity(idR)
  assert(
    dimAfter === 1,
    `item A: and the row UN-DIMS in place, so the commit is visible on the row itself and not only on its toggle (opacity ${dimBefore} -> ${dimAfter})`,
  )
  const unreadAfter = await renderedUnreadCount()
  assert(
    unreadAfter === unreadBefore + 1,
    `item A: the unread count goes UP by exactly one (${unreadBefore} -> ${unreadAfter})`,
  )
  await page.keyboard.press('Escape')
  await sleep(400)
}

// ------------------------------------------- C: last article goes back -----
await setDensity('comfortable')
// The list is VIRTUALIZED, so `.last()` is the last RENDERED row, not the last
// item — with a 25-item fixture that opened a middle article and the forward
// swipe simply paged instead of closing. Scroll to the true bottom first and let
// the window settle, so the row taken really is the end of the list.
await page.evaluate(() => {
  const l = document.querySelector('[data-testid="unread-list"]')
  if (l) l.scrollTop = l.scrollHeight
})
await sleep(900)
const nextIsDisabled = () =>
  page.locator('[data-testid="article-sheet"] [data-testid="next-article"]').first().isDisabled({ timeout: 2000 }).catch(() => false)
const lastRow = page.locator('[data-testid="unread-item"]').last()
const lastRowId = await lastRow.getAttribute('data-item-id')
await lastRow.click()
await page.waitForSelector('[data-testid="article-sheet"]', { timeout: 10000 })
const swipeAtEnd = await nextIsDisabled()
assert(
  (await page.locator('[data-testid="article-sheet"]').getAttribute('data-item-id')) === lastRowId && swipeAtEnd,
  `precondition: the sheet really opened on the LAST row, with Next disabled (disabled ${swipeAtEnd}), else the at-end swipe is untested`,
)
const sheetBox = await page.locator('[data-testid="article-sheet"]').boundingBox()
const sheetMidY = Math.round(sheetBox.y + sheetBox.height / 2)
// Leftward = forward. Starts inboard so it is a pager swipe, not the left-edge
// back gesture.
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 300, y: sheetMidY }] })
await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 240, y: sheetMidY }] })
await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 180, y: sheetMidY }] })
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
const sheetClosed = await page
  .locator('[data-testid="article-sheet"]')
  .waitFor({ state: 'hidden', timeout: 4000 })
  .then(() => true)
  .catch(() => false)
assert(sheetClosed, 'item C: swiping forward past the LAST article closes the sheet back to the feed')
// The River half of the same branch, and the part the spec revision sells as the
// bonus: leaving the list is still advancing past that article, so it marks read.
// Without this the last item in a river is the one article a full pass never
// marks — the exact defect the revision claims to fix. Deleting the autoMarkRead
// call survived every gate before this assertion existed.
// We are in River here: the read-row section above switched modes and stayed.
const lastRowMarked = await page
  .locator(`[data-item-id="${lastRowId}"] [data-testid="mark-unread"]`)
  .waitFor({ state: 'attached', timeout: 4000 })
  .then(() => true)
  .catch(() => false)
assert(
  lastRowMarked,
  'item C: closing at the end in River marks that last article read (a full pass no longer skips it)',
)

// The at-end CLOSE belongs to the swipe only. ArrowRight shares navigateSheet
// but the Next pill beside it is visibly disabled at the end, so having the key
// silently close the sheet (and in River mark the article read) would contradict
// the affordance an inch away.
await page.evaluate(() => {
  const l = document.querySelector('[data-testid="unread-list"]')
  if (l) l.scrollTop = l.scrollHeight
})
await sleep(900)
const lastRow2 = page.locator('[data-testid="unread-item"]').last()
const lastRow2Id = await lastRow2.getAttribute('data-item-id')
await lastRow2.click()
await page.waitForSelector('[data-testid="article-sheet"]', { timeout: 10000 })
await sleep(400)
const openSheetId = () =>
  page.locator('[data-testid="article-sheet"]').getAttribute('data-item-id', { timeout: 2000 }).catch(() => null)
const atEnd = await nextIsDisabled()
assert(
  (await openSheetId()) === lastRow2Id && atEnd,
  `precondition: the sheet opened on the LAST row, with Next disabled (disabled ${atEnd}), else ArrowRight only pages`,
)
await page.keyboard.press('ArrowRight')
await sleep(700)
assert(
  (await openSheetId()) === lastRow2Id,
  'item C: ArrowRight at the END does NOT close the sheet — only the swipe does, matching the disabled Next pill',
)

// ---------------------------------- sub-threshold spring-back (round 3) ----
// The most ordinary gesture in the app: a hesitant partial drag. Before this was
// gated, replacing the settle here with a bare ref-clear left the row parked
// off-centre with its label lit PERMANENTLY — React does not own that style, so
// nothing cleared it until the next touch anywhere in the list. Same strand class
// as the multi-touch case, reachable with one finger.
//
// Deliberately LAST in the file. Earlier placements kept destabilising the checks
// around them: it consumes a row, and a sub-threshold drag is by contract also a
// TAP, so it opens the article sheet — which additionally makes a bare
// [data-item-id] locator ambiguous, since the sheet carries that attribute too.
// Running last means neither can disturb anything.
// Item C leaves the sheet OPEN (its last assertion is that ArrowRight does not
// close it) and the list scrolled to the bottom. Reset both, or the drag lands on
// the sheet or on empty space — which the precondition below correctly caught.
await page.keyboard.press('Escape')
await sleep(500)
// Seed FRESH items for this block instead of scavenging what earlier checks left.
// Item C scrolls the list to its very bottom in River, which auto-marks the whole
// fixture read — so by the time this runs there are reliably ZERO unread rows,
// whatever the fixture size (raising it 25 -> 45 changed nothing, which is what
// showed the cause). Newest publishedAt so they sort to the top, where a drag can
// reach them.
for (let i = 0; i < 3; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `swipe-${stamp}-sub-${i}`,
      title: `Sub-threshold fixture row ${i} with a headline long enough to wrap on a phone screen`,
      url: `https://swipe-${stamp}.invalid/sub-${i}`,
      summary: 'Fresh unread row seeded for the sub-threshold spring-back check.',
      publishedAt: new Date(Date.UTC(2026, 6, 10 + i)).toISOString(),
      extractionStatus: 'ok',
      extractedHtml: '<p>Body.</p>',
    },
  })
}
// Triage so these stay at the top and nothing auto-reads them under us.
await page.click('[data-testid="mode-triage"]')
await sleep(600)
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
await sleep(600)
await page.evaluate(() => {
  const l = document.querySelector('[data-testid="unread-list"]')
  if (l) l.scrollTop = 0
})
await sleep(600)
// Pick the first unread row whose drag start point actually hit-tests to itself,
// rather than assuming the first one is well placed. Which rows remain (and where
// they sit relative to the sticky toolbar) depends on what earlier checks
// consumed, and taking `.first()` blind made this block fail intermittently
// against CORRECT code. Searching is deterministic; hoping was not.
const subCandidates = page.locator('[data-testid="unread-item"]').filter({ has: page.locator('[data-testid="mark-read"]') })
const subCount = Math.min(await subCandidates.count(), 6)
let idSub = null
let geomSub = null
for (let i = 0; i < subCount; i++) {
  const cand = subCandidates.nth(i)
  const cid = await cand.getAttribute('data-item-id')
  const g = await rowGeom(cand)
  const lands = await page.evaluate(
    ({ x, y, id }) => document.elementFromPoint(x, y)?.closest('[data-item-id]')?.getAttribute('data-item-id') === id,
    { x: g.right - 40, y: g.midY, id: cid },
  )
  if (lands) {
    idSub = cid
    geomSub = g
    break
  }
}
// Asserted, not skipped: "no usable row" must be visible as a failure, or a run
// that tested nothing would look identical to a run that passed.
assert(Boolean(idSub), `precondition: found an unread row the drag can land on (checked ${subCount})`)
if (idSub) {
  // 30px: past SWIPE_LOCK_PX (8), under SWIPE_THRESHOLD_PX (60).
  await swipeHold(geomSub.right - 40, geomSub.right - 70, geomSub.midY)
  const subShift = await surfaceShift(idSub)
  const subReveal = await revealState(idSub)
  assert(subShift < 0 && subShift > -60, `sub-threshold: the row still follows the finger (shift ${subShift}px)`)
  // Pins the opacity RAMP too: hard-coding it to 1 makes a barely-moved row claim
  // it is about to commit.
  assert(
    subReveal?.opacity > 0 && subReveal?.opacity < 1,
    `sub-threshold: the label is only PARTLY lit, a readout that releasing now would not commit (opacity ${subReveal?.opacity})`,
  )
  await release()
  await sleep(500)
  const subAfter = await surfaceShift(idSub)
  assert(subAfter === 0, `sub-threshold: releasing springs the row back to centre (shift ${subAfter}px)`)
  assert(
    (await page.locator(`[data-testid="unread-item"][data-item-id="${idSub}"]`).count()) === 1,
    'sub-threshold: and commits nothing (the row is still listed)',
  )
}

// ------------------------------------------- AC 10: one toast, not two ------
//
// A swipe-committed mark that FAILS must leave exactly ONE toast, the error,
// never the success confirmation sitting beside a contradicting error. The
// success toast is optimistic (it fires before the await) and carries the id
// `mark-<itemId>`, which `mark`'s shared onError derives and replaces.
//
// This runs in its OWN context, for one reason: it needs `serviceWorkers:
// 'block'`, because the reader registers a pass-through worker that re-issues
// POSTs from its own thread and defeats `page.route` entirely. The contexts
// above are deliberately left alone — they assert transforms and computed
// style, and re-pointing a passing gate's context to prove an unrelated claim
// is how a green check stops meaning what its name says.
{
  const ctx10 = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
  })
  const p10 = await ctx10.newPage()
  await otpLogin(p10, `swipe-ac10-${stamp}@riverbed.test`)
  await ctx10.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })

  let fail = false
  await p10.route('**/app-items/mark', async (route) => {
    if (!fail) return route.continue()
    return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'boom' }) })
  })

  const cdp10 = await ctx10.newCDPSession(p10)
  const swipeCommit = async (locator) => {
    const box = await locator.boundingBox()
    const y = Math.round(box.y + box.height / 2)
    const fromX = Math.round(box.x + box.width) - 40
    const toX = fromX - 140
    await cdp10.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y }] })
    for (let i = 1; i <= 4; i++) {
      await cdp10.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(fromX + ((toX - fromX) * i) / 4), y }] })
    }
    await cdp10.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const toastCount = () => p10.locator('[data-sonner-toast]').count()

  // --- the FAILURE path: exactly one toast, and it is the error.
  await p10.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await p10.waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
  fail = true
  await swipeCommit(p10.locator('[data-testid="unread-item"]').first())
  await sleep(1200)

  const failTotal = await toastCount()
  const errorCount = await p10.locator('[data-sonner-toast][data-type="error"]').count()
  assert(failTotal === 1, `AC 10: a failed swipe leaves exactly ONE toast (saw ${failTotal})`)
  assert(errorCount === 1, `AC 10: and that one toast is the error (saw ${errorCount})`)
  assert(
    (await p10.locator('[data-sonner-toast] button:has-text("Undo")').count()) === 0,
    'AC 10: the error toast carries no Undo — the mark never landed, so there is nothing to undo',
  )

  // --- the SUCCESS path: exactly one toast, with a working Undo.
  fail = false
  await p10.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await p10.waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
  const okRow = p10.locator('[data-testid="unread-item"]').first()
  const okId = await okRow.getAttribute('data-item-id')
  await swipeCommit(okRow)
  await sleep(1200)

  const okTotal = await toastCount()
  assert(okTotal === 1, `AC 10: a successful swipe shows exactly ONE toast (saw ${okTotal})`)
  const undo = p10.locator('[data-sonner-toast] button:has-text("Undo")')
  assert((await undo.count()) === 1, 'AC 10: the success toast has an Undo')
  assert(
    (await p10.locator(`[data-testid="unread-item"][data-item-id="${okId}"]`).count()) === 0,
    'AC 10 precondition: the swiped row did leave the list',
  )
  await undo.click()
  await sleep(1500)
  assert(
    (await p10.locator(`[data-testid="unread-item"][data-item-id="${okId}"]`).count()) === 1,
    'AC 10: the Undo works — the row is back in the list',
  )

  await ctx10.close()
}

// --------------------------------------- AC 5 + AC 6: the mark-read slide-out
//
// AC 5: a committed mark-read swipe SLIDES OUT past the row's own width. It
// never travels back through its resting position first. AC 6: the post-swipe
// Undo restores the row.
//
// THE ORACLE IS THE MOTION, NOT THE END STATE. On the success path a settle-back
// and a slide-out both end with the row gone from the list, so only the
// transform sampled across the release tells them apart. "The transform is
// non-zero" is not enough either: a settle-back is non-zero for most of its life
// too, decaying from the gesture offset toward 0. The predicate is |dx| strictly
// increasing across the sampled frames, OR a final |dx| past the row's own
// width. A settle-back fails both halves; a slide-out passes both. Either half
// passing is a pass, so a throttled headless run that yields a short sample
// series still has an oracle. NEVER loosen this to "non-zero".
//
// The samples are collected in-page while the node is still mounted, so reading
// them afterwards is safe even once the row unmounts — the trap written up at
// the top of this file.
//
// Own context again, for `serviceWorkers: 'block'`: the reader registers a
// pass-through worker that re-issues POSTs from its own thread and defeats
// `page.route` entirely. Every case below that holds a mark open depends on it.
{
  const ctx5 = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
  })
  const p5 = await ctx5.newPage()
  await otpLogin(p5, `swipe-ac5-${stamp}@riverbed.test`)
  await ctx5.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })

  // 'pass' continues immediately. 'hold' and 'hold-500' park the request until
  // `releaseAll()` is called, which is what makes "slide AND outcome" separable
  // from "slide alone": `route.fulfill` resolves well inside the 240ms slide, so
  // a FAST failure cannot distinguish the two and both builds would pass.
  let markMode = 'pass'
  const held = []
  const releaseAll = () => {
    while (held.length) held.pop()()
  }
  // The mode is captured when the request ARRIVES, not when it is released.
  // Reading it after the await would let a later `markMode = 'pass'` retroactively
  // decide the fate of a request that was parked as a failure — which is exactly
  // what the re-swipe case below needs to control independently.
  await p5.route('**/app-items/mark', async (route) => {
    const mode = markMode
    if (mode === 'pass') return route.continue()
    await new Promise((resolve) => held.push(resolve))
    if (mode === 'hold-500') {
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'boom' }),
      })
    }
    return route.continue()
  })

  const cdp5 = await ctx5.newCDPSession(p5)
  const freshList = async () => {
    await p5.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
    await p5.waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
  }
  // touchStart + moves, NO touchEnd, so the caller can install the recorder and
  // then release. `dir` is -1 for a LEFTWARD swipe, which is the read/unread
  // toggle on every row (mark read on an unread one, mark unread on a read one),
  // and +1 for a RIGHTWARD swipe, which is save on every row. The direction
  // decides the action outright now; the row's state only decides which end of
  // the leftward toggle it lands on.
  const dragHold = async (locator, dir) => {
    const box = await locator.boundingBox()
    const y = Math.round(box.y + box.height / 2)
    const fromX = dir < 0 ? Math.round(box.x + box.width) - 40 : Math.round(box.x) + 40
    const toX = fromX + dir * 140
    await cdp5.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y }] })
    for (let i = 1; i <= 4; i++) {
      await cdp5.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: Math.round(fromX + ((toX - fromX) * i) / 4), y }],
      })
    }
    return { width: Math.round(box.width) }
  }
  const endTouch = () => cdp5.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  // SCOPED TO THE ROW UNDER TEST. The list renders one surface per visible row,
  // so a bare `[data-swipe-surface]` samples whichever is first in DOM order.
  // The negatives below need an already-read row, which is NOT first, and an
  // untouched neighbour reads flat — passing "not increasing" no matter what the
  // swiped row did. That is a negative case that could never fail.
  // The frame count does NOT track `SWIPE_SETTLE_MS`, and a version of this
  // comment briefly claimed it did (bumping the default to 16 for a 240ms
  // settle). That was wrong twice over and is recorded so it is not redone:
  //
  //   - `slidOut()` passes on a strictly-increasing |dx|, so it needs two frames
  //     of MOTION, not a window that outlasts the settle.
  //   - the 16.7ms-per-frame arithmetic behind it does not hold here. Measured:
  //     headless Chromium ticks rAF at ~8.3ms, so 12 frames is ~100ms and 16 is
  //     ~133ms. Neither has ever spanned a 180ms settle, let alone a 240ms one,
  //     and the gate has been green throughout.
  //
  // 12 is kept simply because it is the value that has always been here and it
  // works: verified directly, 12 frames against a 240ms settle passes. 16 passes
  // too. The choice is arbitrary and saying so is the honest version.
  //
  // A previous revision justified 12 by claiming a longer window risks sampling
  // a detached node. That is ALSO unverified: no `record()` call site can reach
  // one, because the AC 5 positive holds the mark open and the under-threshold,
  // save, unread and re-swipe cases commit nothing that removes the row. The
  // detached-node trap is real but it is handled by HOLDING the mark, and it is
  // documented at the AC 5 positive below, not at the top of this file.
  const record = (id, frames = 12) =>
    p5.evaluate(
      ({ id, frames }) => {
        const s = document.querySelector(`[data-item-id="${id}"] [data-swipe-surface]`)
        window.__dx = []
        if (!s) return
        const tick = () => {
          window.__dx.push(new DOMMatrix(getComputedStyle(s).transform).m41)
          if (window.__dx.length < frames) requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      },
      { id, frames },
    )
  const samples = () => p5.evaluate(() => (window.__dx || []).map(Math.abs))
  const surfaceDx = (id) =>
    p5.evaluate((id) => {
      const s = document.querySelector(`[data-item-id="${id}"] [data-swipe-surface]`)
      return s ? Math.abs(new DOMMatrix(getComputedStyle(s).transform).m41) : null
    }, id)
  const revealOpacity = (id) =>
    p5.evaluate((id) => {
      const r = document.querySelector(`[data-item-id="${id}"] [data-swipe-reveal]`)
      return r ? Number(getComputedStyle(r).opacity) : null
    }, id)
  const listed = (id) => p5.locator(`[data-testid="unread-item"][data-item-id="${id}"]`).count()
  // Half a pixel of slack per step: the sampled values come from a composited
  // transform, and demanding exact monotonicity would make the check flaky
  // without making it stricter in any way that matters.
  const slidOut = (abs, width) => {
    if (abs.length < 2) return false
    if (abs[abs.length - 1] > width) return true
    for (let i = 1; i < abs.length; i++) if (abs[i] < abs[i - 1] - 0.5) return false
    return abs[abs.length - 1] > abs[0] + 1
  }
  const decayed = (abs) => abs.length >= 2 && abs[abs.length - 1] < abs[0] - 1

  // --- AC 5, the positive. A committed mark-read swipe slides out.
  // Sampled with the mark HELD, so the row cannot unmount inside the sample
  // window. It is not a tolerance detail: a detached node's
  // `getComputedStyle(...).transform` is `''`, `new DOMMatrix('')` is the
  // identity, and the sample reads 0 — one such trailing frame makes the
  // strictly-increasing half fail against CORRECT code. HOLDING THE MARK IS WHAT
  // PREVENTS THAT, not the frame count: 12 frames is ~100ms at this environment's
  // ~8.3ms rAF cadence, so the window closes long before a 240ms slide ends and
  // the row is nowhere near unmounting. Measured on the running lane: the series
  // ends at |dx| ~350px of a 494px slide, still climbing.
  //
  // That also means `slidOut`'s "past the row width" branch never fires here and
  // AC 5 rests entirely on the strictly-increasing branch. That still satisfies
  // AC 5's direction-and-magnitude mandate, and it predates the 240ms change.
  await freshList()
  markMode = 'hold'
  const slideRow = p5.locator('[data-testid="unread-item"]').first()
  const slideId = await slideRow.getAttribute('data-item-id')
  const { width: slideWidth } = await dragHold(slideRow, -1)
  await record(slideId)
  await endTouch()
  await sleep(400)
  const slideAbs = await samples()
  assert(slideAbs.length >= 2, `AC 5 precondition: the recorder captured frames (${slideAbs.length})`)
  assert(
    slideAbs[0] > 0,
    `AC 5 precondition: the row was actually displaced when the finger lifted (${slideAbs[0]}px) — else "it grew" is measured from nothing`,
  )
  assert(
    slidOut(slideAbs, slideWidth),
    `AC 5: a committed mark-read swipe SLIDES OUT — |dx| grows strictly across the release (first ${slideAbs[0]}px, last ${slideAbs[slideAbs.length - 1]}px, row width ${slideWidth}px; the past-the-width branch does not fire at this frame count and is not what passes here)`,
  )
  assert(
    !decayed(slideAbs),
    'AC 5: and it never travels back through its resting position first',
  )
  releaseAll()
  markMode = 'pass'
  await sleep(1200)
  assert((await listed(slideId)) === 0, 'AC 5: the row leaves the list once the exit completes')
  assert(
    (await revealOpacity(slideId)) === null,
    'AC 5: and its action label goes with it (row unmounted)',
  )

  // --- AC 5 negative: an under-threshold gesture still springs back.
  await freshList()
  const subRow = p5.locator('[data-testid="unread-item"]').first()
  const subId = await subRow.getAttribute('data-item-id')
  const subBox = await subRow.boundingBox()
  const subY = Math.round(subBox.y + subBox.height / 2)
  const subFrom = Math.round(subBox.x + subBox.width) - 40
  await cdp5.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: subFrom, y: subY }] })
  for (let i = 1; i <= 3; i++) {
    await cdp5.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: subFrom - 10 * i, y: subY }],
    })
  }
  await record(subId)
  await endTouch()
  await sleep(400)
  const subAbs = await samples()
  // `slidOut` returns false for any series shorter than 2, so without this the
  // assertion below passes having observed nothing at all. Same precondition the
  // other two negatives in this block carry.
  assert(
    subAbs.length >= 2 && subAbs[0] > 0,
    `AC 5 negative precondition: the under-threshold gesture displaced the row (${subAbs[0] ?? 'no'}px)`,
  )
  assert(!slidOut(subAbs, subBox.width), 'AC 5 negative: an UNDER-THRESHOLD gesture does not slide out')
  assert((await listed(subId)) === 1, 'AC 5 negative: and it commits nothing — the row is still listed')

  // --- AC 5 negative: a committed SAVE swipe settles back, unchanged.
  await freshList()
  const saveRow = p5.locator('[data-testid="unread-item"]').first()
  const saveId = await saveRow.getAttribute('data-item-id')
  const { width: saveWidth } = await dragHold(saveRow, 1)
  await record(saveId)
  await endTouch()
  await sleep(400)
  const saveAbs = await samples()
  assert(
    saveAbs.length >= 2 && saveAbs[0] > 0,
    `AC 5 negative precondition: the save swipe displaced the row (${saveAbs[0] ?? 'no'}px)`,
  )
  assert(
    !slidOut(saveAbs, saveWidth),
    `AC 5 negative: a committed SAVE swipe settles back rather than sliding out (first ${saveAbs[0]}px, last ${saveAbs[saveAbs.length - 1]}px)`,
  )
  assert(decayed(saveAbs), 'AC 5 negative: its |dx| DECAYS toward rest, which is today\'s behaviour unchanged')
  await p5.keyboard.press('Escape')
  await sleep(300)

  // --- AC 5 negative: a committed UNREAD swipe settles back, unchanged.
  // Reaching a read row still ON the list is the fiddly part, for the same
  // reason as the read-row block above: only River's auto-read marks a row and
  // leaves it in place.
  //
  // The GESTURE here is leftward now, not rightward. Under RVBD-16 the unread
  // action moved onto the LEFTWARD axis beside `read`, so a rightward drag on
  // this row would produce `save` and the fill read below would be ember. The
  // precondition under it is what catches that, and it did catch it: it failed
  // with `got save` on the run taken straight after the reveal slots changed.
  await freshList()
  const river5 = p5.locator('[data-testid="mode-river"]')
  // Asserted, not silently skipped: a missing control would otherwise delete
  // this whole case — including its own precondition — with zero output while
  // the gate still reported PASS. Same shape this file uses at :408.
  const hasRiver5 = (await river5.count()) > 0
  assert(hasRiver5, 'AC 5 negative precondition: the River mode control exists in this context')
  if (hasRiver5) {
    await river5.click()
    await sleep(600)
    await p5.evaluate(() => {
      const l = document.querySelector('[data-testid="unread-list"]')
      if (l) l.scrollTop = 400
    })
    await sleep(1200)
    const readRow5 = p5
      .locator('[data-testid="unread-item"]')
      .filter({ has: p5.locator('[data-testid="mark-unread"]') })
      .first()
    const hasRead5 = (await readRow5.count()) > 0
    assert(hasRead5, 'AC 5 negative precondition: River auto-read left a READ row on the list to swipe')
    if (hasRead5) {
      const unreadId = await readRow5.getAttribute('data-item-id')
      await readRow5.scrollIntoViewIfNeeded()
      await sleep(300)
      const { width: unreadWidth } = await dragHold(p5.locator(`[data-item-id="${unreadId}"]`), -1)
      // The unread fill, read MID-GESTURE (before the release below), which is
      // the only window it is on screen. Tokens are re-resolved on p5 rather
      // than reusing the values read off `page`: a different context could carry
      // a different theme, and comparing across the two would be asserting that
      // two pages agree rather than that this reveal is blue.
      //
      // This is the third action, and after RVBD-16 it shares its direction, its
      // label slot and its fill with `read`: leftward, the RIGHT label, river
      // blue. Nothing here separates the two any more and nothing should, since
      // one axis wearing one colour is the whole of AC 6. What these assertions
      // hold is that the axis fill did not drift to ember, which the brief
      // reserves for save, and that the label stays readable on it. The old
      // hazard they were written against (a careless refactor merging `unread`
      // into `save`, both being rightward and both lighting the LEFT label) is
      // gone with the direction that created it.
      const unreadReveal = await p5.evaluate((id) => {
        const el = document.querySelector(`[data-item-id="${id}"] [data-swipe-reveal]`)
        if (!el) return null
        const probe = document.createElement('div')
        probe.style.cssText = 'position:absolute;left:-9999px;background-color:var(--primary)'
        document.body.appendChild(probe)
        const river = getComputedStyle(probe).backgroundColor
        probe.style.backgroundColor = 'var(--ember-strong)'
        const ember = getComputedStyle(probe).backgroundColor
        probe.style.backgroundColor = 'var(--primary-foreground)'
        const onRiver = getComputedStyle(probe).backgroundColor
        probe.remove()
        return {
          action: el.dataset.swipeAction ?? null,
          bg: getComputedStyle(el).backgroundColor,
          // The RIGHT slot, uncovered by a leftward swipe. It was the left slot
          // until RVBD-16 moved the unread action across; reading the left one
          // now samples the Save label, which is invisible during this gesture
          // and whose colour has nothing to do with this rule.
          rightColor: getComputedStyle(el.querySelector('[data-reveal-right]')).color,
          river,
          ember,
          onRiver,
        }
      }, unreadId)
      assert(
        unreadReveal?.action === 'unread',
        `AC 5 negative precondition: the gesture really is the UNREAD action (got ${unreadReveal?.action}) — else the fill below is the wrong one`,
      )
      assert(
        unreadReveal?.bg === unreadReveal?.river,
        `unread reveal is filled river blue, the same axis as read (${unreadReveal?.bg} vs ${unreadReveal?.river})`,
      )
      assert(
        unreadReveal?.bg !== unreadReveal?.ember,
        'unread reveal is NOT ember, which the brief reserves for save alone',
      )
      // The Unread LABEL, which had no oracle at all until 2026-08-06 while the
      // read and save labels both did. Losing this rule is not cosmetic: the
      // label falls back to inherited --foreground on a --primary fill, which is
      // 1.77:1 in light and 2.32:1 in dark. Effectively invisible, and every
      // other check in the repo stayed green through it.
      assert(
        unreadReveal?.rightColor === unreadReveal?.onRiver,
        `unread label is --primary-foreground, readable on the river fill (${unreadReveal?.rightColor} vs ${unreadReveal?.onRiver})`,
      )
      // (A second assertion here, `label colour !== bg`, was removed: it passes for
      // every plausible mutant — deleting the rule gives foreground-vs-blue, and
      // swapping to the ember foreground gives white-vs-blue, both unequal. It
      // read as a second oracle while being decoration. The `=== onRiver` check
      // above is what actually holds this rule.)
      await record(unreadId)
      await endTouch()
      await sleep(400)
      const unreadAbs = await samples()
      assert(
        unreadAbs.length >= 2 && unreadAbs[0] > 0,
        `AC 5 negative precondition: the unread swipe displaced the read row (${unreadAbs[0] ?? 'no'}px)`,
      )
      assert(
        !slidOut(unreadAbs, unreadWidth),
        `AC 5 negative: a committed UNREAD swipe settles back rather than sliding out (first ${unreadAbs[0]}px, last ${unreadAbs[unreadAbs.length - 1]}px)`,
      )
    }
  }

  // --- The FAILURE path, with the response held open for 2s.
  //
  // THE DELAY IS NOT OPTIONAL. `route.fulfill` resolves well inside the 240ms
  // slide, so a fast failure cannot distinguish "slide AND outcome" from "slide
  // alone" — both builds pass. Holding it open past the slide is the only thing
  // that separates them.
  await freshList()
  markMode = 'hold-500'
  const failRow = p5.locator('[data-testid="unread-item"]').first()
  const failId = await failRow.getAttribute('data-item-id')
  await dragHold(failRow, -1)
  await endTouch()
  await sleep(400)
  assert(
    (await listed(failId)) === 1,
    'AC 5 failure: the row is still listed while the request is open and the slide has already finished',
  )
  await sleep(1600)
  assert(
    (await listed(failId)) === 1,
    'AC 5 failure: and still listed well past SWIPE_SETTLE_MS — the ANIMATION alone never removes it',
  )
  // MID-EXIT, and this is the only window where the read branch's own reveal
  // fade can be the thing that cleared it: `finishExit` has not run either
  // branch yet, so neither the remove (which unmounts the label) nor the restore
  // (which clears it) can be covering for a missing fade. The surface has
  // already slid away, so a label left lit is sitting in plain view in the row's
  // place for as long as the request is open — seconds, not 240ms.
  const midReveal = await revealOpacity(failId)
  assert(
    midReveal !== null && midReveal < 0.05,
    `AC 5: the action label is put away when the slide starts, not left lit under the slid-away surface for the whole wait (reveal opacity ${midReveal})`,
  )
  releaseAll()
  await sleep(1200)
  assert((await listed(failId)) === 1, 'AC 3 + AC 5: a failed mark leaves the row in the list')
  const failDx = await surfaceDx(failId)
  assert(
    failDx !== null && failDx < 2,
    `AC 5 failure: the row is returned to rest once the failure lands (|dx| ${failDx}px)`,
  )
  assert(
    (await p5.locator(`[data-item-id="${failId}"] [data-testid="mark-read"]`).count()) === 1,
    'AC 3: the failed row reads unread again',
  )
  // The reveal is the OTHER half of what `settleRowSwipe` does, and the half a
  // slide-out path can silently drop: a committed swipe passed the threshold, so
  // the label is already at full opacity and nothing else would ever clear it.
  const failReveal = await revealOpacity(failId)
  assert(
    failReveal !== null && failReveal < 0.05,
    `AC 5 failure: the action label is put away too, not left lit (reveal opacity ${failReveal})`,
  )

  // --- The SUPERSEDE case. The row stays in the list for the whole exit window
  // by design, so it stays reachable — and a success branch that filtered
  // unconditionally would silently revert the user's later action, with no
  // refetch to heal it. This is the defect that killed the previous design and
  // it has no other oracle.
  // Driven by KEYBOARD `m`, not by the row's own toggle, and that is forced
  // rather than chosen: mid-exit the row is translated past the viewport edge,
  // so Playwright's click refuses it as out of view — and so would a real
  // finger. `m` is the path a user actually has here. `m` needs a selection, so
  // `j` picks row 0 first.
  await freshList()
  const supRow = p5.locator('[data-testid="unread-item"]').first()
  const supId = await supRow.getAttribute('data-item-id')
  await p5.keyboard.press('j')
  await sleep(200)
  markMode = 'hold'
  await dragHold(supRow, -1)
  await endTouch()
  await sleep(500)
  assert(
    (await listed(supId)) === 1,
    'AC 5 supersede precondition: the row is still IN the list mid-exit, which is what keeps it reachable at all',
  )
  await p5.keyboard.press('m')
  await sleep(400)
  assert(
    (await p5.locator(`[data-item-id="${supId}"] [data-testid="mark-read"]`).count()) === 1,
    'AC 5 supersede precondition: `m` really did un-read the exiting row (else the supersede is untested)',
  )
  releaseAll()
  await sleep(1500)
  assert(
    (await listed(supId)) === 1,
    'AC 5 supersede: un-reading the row DURING the exit window keeps it listed — the successful mark does not silently revert it',
  )
  const supDx = await surfaceDx(supId)
  assert(supDx !== null && supDx < 2, `AC 5 supersede: and the row is back at rest (|dx| ${supDx}px)`)

  // --- Row A exiting, row B touched. `onTouchStart` calls `settleRowSwipe()` as
  // its FIRST statement for ANY row, before it looks at which row was touched,
  // so a read branch that left the gesture ref populated would settle the
  // EXITING row — snapping it back through rest, seconds later. Standing
  // assertion, not only a mutant: mutation check 5 drives this same combination
  // but only against a deliberately broken build.
  await freshList()
  markMode = 'hold'
  const rowsAB = p5.locator('[data-testid="unread-item"]')
  assert((await rowsAB.count()) >= 2, 'AC 5 cross-row precondition: at least two rows to work with')
  const aId = await rowsAB.nth(0).getAttribute('data-item-id')
  const bId = await rowsAB.nth(1).getAttribute('data-item-id')
  const { width: aWidth } = await dragHold(rowsAB.nth(0), -1)
  await endTouch()
  await sleep(400)
  const aBefore = await surfaceDx(aId)
  assert(
    aBefore !== null && aBefore > aWidth,
    `AC 5 cross-row precondition: row A really is slid off-screen before row B is touched (|dx| ${aBefore}px, width ${aWidth}px)`,
  )
  const bBox = await p5.locator(`[data-item-id="${bId}"]`).boundingBox()
  const bY = Math.round(bBox.y + bBox.height / 2)
  const bX = Math.round(bBox.x + bBox.width) - 40
  await cdp5.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: bX, y: bY }] })
  await cdp5.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: bX - 12, y: bY }] })
  await endTouch()
  await sleep(400)
  const aAfter = await surfaceDx(aId)
  assert(
    aAfter !== null && aAfter > aWidth,
    `AC 5 cross-row: touching row B does NOT snap the exiting row A back through rest (|dx| ${aBefore}px -> ${aAfter}px, width ${aWidth}px)`,
  )
  releaseAll()
  await sleep(1200)
  markMode = 'pass'
  await p5.keyboard.press('Escape')

  // --- REGRESSION: a tap on the exiting row's slot must do nothing.
  //
  // The surface has slid away but the row still holds its slot, so the gap is a
  // live touch target. Before the fix, `onTouchStart` re-armed the gesture ref
  // with the EXITING row's own surface (and wrote `transition: none`, snapping
  // the slide to its end value), then the under-threshold branch of
  // `onTouchEnd` settled it — sliding the row back INTO view through its
  // resting position, which is the exact motion AC 5 forbids, reachable with one
  // tap. Past SWIPE_CLICK_SUPPRESS_MS the same tap also opened the article the
  // user had just swiped away.
  await freshList()
  markMode = 'hold'
  const tapRow = p5.locator('[data-testid="unread-item"]').first()
  const tapId = await tapRow.getAttribute('data-item-id')
  const { width: tapWidth } = await dragHold(tapRow, -1)
  await endTouch()
  await sleep(400)
  const tapBefore = await surfaceDx(tapId)
  assert(
    tapBefore !== null && tapBefore > tapWidth,
    `AC 5 tap precondition: the row really is slid off-screen before the tap (|dx| ${tapBefore}px, width ${tapWidth}px)`,
  )
  // Past the 500ms click suppression, so the click path is genuinely exercised.
  await sleep(700)
  const tapBox = await p5.locator(`[data-item-id="${tapId}"]`).boundingBox()
  const tapY = Math.round(tapBox.y + tapBox.height / 2)
  const tapX = Math.round(tapBox.x + tapBox.width / 2)
  await cdp5.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tapX, y: tapY }] })
  await endTouch()
  await sleep(500)
  const tapAfter = await surfaceDx(tapId)
  assert(
    tapAfter !== null && tapAfter > tapWidth,
    `AC 5 tap: tapping the exiting row's slot does NOT settle it back through rest (|dx| ${tapBefore}px -> ${tapAfter}px, width ${tapWidth}px)`,
  )
  assert(
    (await p5.locator('[data-testid="article-sheet"], [role="dialog"]').count()) === 0,
    'AC 5 tap: and it does not open the article the user just swiped away',
  )
  releaseAll()
  await sleep(1200)
  markMode = 'pass'

  // --- REGRESSION: a row that REMOUNTS mid-exit is usable again.
  //
  // The list is virtualized (`overscan: 6`), so scrolling a mid-exit row out of
  // the window and back gives a FRESH node with no inline transform: it renders
  // at rest, dimmed, looking like any ordinary read row. Inertness is justified
  // by the slot a slid-away surface still occupies, and that justification does
  // not describe this state — so the guard is scoped to a captured surface that
  // is still connected. Without the scoping the row silently swallows every tap
  // for the rest of the round trip, which on a slow connection is seconds.
  await freshList()
  markMode = 'hold'
  const remountRow = p5.locator('[data-testid="unread-item"]').first()
  const remountId = await remountRow.getAttribute('data-item-id')
  await dragHold(remountRow, -1)
  await endTouch()
  await sleep(400)
  assert(
    (await listed(remountId)) === 1,
    'AC 5 remount precondition: the row is mid-exit with its mark still open',
  )
  // Far enough to leave the overscan window, then back.
  await p5.evaluate(() => {
    const l = document.querySelector('[data-testid="unread-list"]')
    if (l) l.scrollTop = 4000
  })
  await sleep(900)
  await p5.evaluate(() => {
    const l = document.querySelector('[data-testid="unread-list"]')
    if (l) l.scrollTop = 0
  })
  await sleep(900)
  const remountDx = await surfaceDx(remountId)
  assert(
    remountDx !== null && remountDx < 2,
    `AC 5 remount precondition: the remounted row really did come back at rest, not still slid away (|dx| ${remountDx}px) — else this case is testing the wrong state`,
  )
  await p5.locator(`[data-item-id="${remountId}"]`).click()
  await sleep(900)
  assert(
    (await p5.locator('[data-testid="article-sheet"]').count()) === 1,
    'AC 5 remount: a row that came back at rest is USABLE again — it opens, rather than silently swallowing the tap for the rest of the round trip',
  )
  await p5.keyboard.press('Escape')
  await sleep(400)
  releaseAll()
  await sleep(1200)
  markMode = 'pass'

  // --- REGRESSION: a SECOND swipe inside the first swipe's exit window.
  //
  // WHAT THIS ACTUALLY PROVES, which is not what it was first written to prove.
  //
  // It was written for a review finding about a stale outcome writer: a slow
  // mark, an `m` that un-reads the still-listed row, and a SECOND swipe of that
  // row inside the same window, where the second swipe replaces the id's record
  // and a by-id lookup would write the first gesture's outcome onto it. The
  // outcome writer was changed to capture the record by reference.
  //
  // The mutation check then showed that scenario is UNREACHABLE, and the reason
  // is the sibling fix on this same round: a row inside its exit window is now
  // INERT, so `onTouchStart` returns before arming the gesture ref and the
  // second swipe never commits at all. There is no second record to confuse.
  // The by-reference capture is kept because it is strictly correct and matches
  // the guard `onSlideEnd` already carries, but it is defensive, not load-
  // bearing, and nothing here can kill a mutant of it. Recorded honestly rather
  // than dressed up as coverage.
  //
  // So this asserts what the sequence really does: the second gesture is
  // swallowed, and the FIRST mark's failure is what decides the row. The first
  // mark is held open as a 500 and everything after it passes, so the outcome
  // is unambiguous. m7 (removing the inertness guard) kills this.
  await freshList()
  const reRow = p5.locator('[data-testid="unread-item"]').first()
  const reId = await reRow.getAttribute('data-item-id')
  await p5.keyboard.press('j')
  await sleep(200)
  markMode = 'hold-500'
  const { width: reWidth } = await dragHold(reRow, -1)
  await endTouch()
  await sleep(400)
  await p5.keyboard.press('m')
  await sleep(400)
  assert(
    (await p5.locator(`[data-item-id="${reId}"] [data-testid="mark-read"]`).count()) === 1,
    'AC 5 re-swipe precondition: `m` un-read the exiting row, so a second swipe commits another read',
  )
  // Recorded ACROSS the second gesture, not sampled after it. A single post-hoc
  // sample cannot tell "swallowed" from "re-driven": a re-driven gesture dips to
  // SWIPE_MAX_TRAVEL_PX while the finger is down and then commits a NEW slide
  // back out past the row width, so 400ms later it reads ~494 either way. The
  // MINIMUM across the gesture is what separates them — a swallowed gesture
  // never moves the surface at all.
  await record(reId, 20)
  await dragHold(p5.locator(`[data-item-id="${reId}"]`), -1)
  await endTouch()
  await sleep(400)
  assert(
    (await listed(reId)) === 1,
    'AC 5 re-swipe precondition: the row is still listed with its first mark outstanding',
  )
  const reMid = await samples()
  assert(reMid.length >= 2, `AC 5 re-swipe precondition: the recorder captured frames (${reMid.length})`)
  assert(
    reMid.length >= 2 && Math.min(...reMid) > reWidth,
    `AC 5 re-swipe: the second swipe is SWALLOWED — the surface never moves off where the first swipe left it (min |dx| ${reMid.length ? Math.min(...reMid) : 'n/a'}px, width ${reWidth}px)`,
  )
  // Everything after the parked first request passes, so only the FIRST mark
  // fails and the row's fate is unambiguous.
  markMode = 'pass'
  releaseAll()
  await sleep(3000)
  const reListed = await listed(reId)
  const reDx = await surfaceDx(reId)
  assert(
    reListed === 1 && reDx !== null && reDx < 2,
    `AC 5 re-swipe: the FIRST mark's failure decides the row — it stays listed and returns to rest, never stranded off-screen (listed ${reListed}, |dx| ${reDx}px)`,
  )
  markMode = 'pass'

  // --- AC 6, both paths. Undo puts the row that its notice holds back through
  // `restoreRemovedRow`, and reads no list (riverbed#111). Driven BEFORE and AFTER
  // the exit completes because the two take different paths: before it, the row is
  // still listed and there is nothing to put back.
  await freshList()
  markMode = 'hold'
  const undoEarlyRow = p5.locator('[data-testid="unread-item"]').first()
  const undoEarlyId = await undoEarlyRow.getAttribute('data-item-id')
  await dragHold(undoEarlyRow, -1)
  await endTouch()
  await sleep(500)
  assert(
    (await listed(undoEarlyId)) === 1,
    'AC 6 precondition (before): the exit has NOT completed yet — the row is still listed',
  )
  const undoEarly = p5.locator('[data-sonner-toast] button:has-text("Undo")')
  assert((await undoEarly.count()) === 1, 'AC 6 (before): the post-swipe toast offers Undo mid-exit')
  await undoEarly.click()
  // The Undo is sent once the read has its answer, so it must not be parked too.
  markMode = 'pass'
  releaseAll()
  await sleep(2000)
  assert(
    (await listed(undoEarlyId)) === 1,
    'AC 6 (before the exit completes): Undo leaves the row in the list',
  )
  const undoEarlyDx = await surfaceDx(undoEarlyId)
  assert(
    undoEarlyDx !== null && undoEarlyDx < 2,
    `AC 6 (before): and the row is back at rest, not parked off-screen (|dx| ${undoEarlyDx}px)`,
  )

  await freshList()
  markMode = 'pass'
  const undoLateRow = p5.locator('[data-testid="unread-item"]').first()
  const undoLateId = await undoLateRow.getAttribute('data-item-id')
  await dragHold(undoLateRow, -1)
  await endTouch()
  await sleep(1400)
  assert(
    (await listed(undoLateId)) === 0,
    'AC 6 precondition (after): the exit HAS completed — the row has left the list',
  )
  const undoLate = p5.locator('[data-sonner-toast] button:has-text("Undo")')
  assert((await undoLate.count()) === 1, 'AC 6 (after): the toast still offers Undo once the row has gone')
  const allCount = async () => Number(await p5.locator('[data-testid="scope-strip-count"]').textContent().then((t) => t.replace(/[()]/g, '')))
  const countBeforeUndo = await allCount()
  let undoListReads = 0
  const countListReads = (request) => {
    if (request.url().includes('/app-reader/unread')) undoListReads += 1
  }
  p5.on('request', countListReads)
  markMode = 'hold'
  await undoLate.click()
  await sleep(500)
  assert(
    held.length === 1 && (await listed(undoLateId)) === 1,
    'AC 6 (after the exit completes): Undo brings the row back from its notice, before the server answers',
  )
  assert(
    (await p5.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')) === undoLateId,
    'AC 6 (after): and in its old place, at the top of the list',
  )
  releaseAll()
  await sleep(1500)
  assert((await listed(undoLateId)) === 1, 'AC 6 (after): the row stays once the server has the Undo')
  assert(undoListReads === 0, `AC 6 (after): and Undo reads no list (saw ${undoListReads} reads)`)
  assert((await allCount()) === countBeforeUndo + 1, `AC 6 (after): the count goes up by one (${countBeforeUndo} -> ${await allCount()})`)

  // --- riverbed#111: an Undo that the server refuses.
  await freshList()
  markMode = 'pass'
  const refusedRow = p5.locator('[data-testid="unread-item"]').first()
  const refusedId = await refusedRow.getAttribute('data-item-id')
  await dragHold(refusedRow, -1)
  await endTouch()
  await sleep(1400)
  const countBeforeRefusal = await allCount()
  markMode = 'hold-500'
  await p5.locator('[data-sonner-toast] button:has-text("Undo")').click()
  await sleep(50)
  assert((await listed(refusedId)) === 1, 'refused Undo precondition: the row is back while the request is on its way')
  releaseAll()
  await sleep(1500)
  assert((await listed(refusedId)) === 0, 'refused Undo: the row leaves the list again')
  assert((await allCount()) === countBeforeRefusal, `refused Undo: and the count is what it was (${countBeforeRefusal} -> ${await allCount()})`)
  assert(
    (await p5.locator('[data-sonner-toast][data-type="error"]').count()) === 1,
    'refused Undo: the error shows, although the pressed notice was still closing',
  )
  markMode = 'pass'
  p5.off('request', countListReads)

  await ctx5.close()
}

// ------------------------------------- AC 26: a second save AMENDS the first
//
// Save the SAME item twice and prove the second save EDITS the first rather
// than adding one beside it: ONE outbox entry, ONE `saves` document, and the
// SECOND why-line on it.
//
// THE TWO SAVES GO THROUGH THE ARTICLE SHEET, and that is forced rather than
// chosen. A save is terminal: `reader.tsx` removes a list-row save's item from
// the unread view as the mutation applies, so the first rightward swipe takes
// the row away and there is no second row to swipe. That was measured, in
// Triage and then again in River on the theory that River leaves read rows
// listed; the row was gone in both, because River's exemption covers
// `'auto'`-source marks and a save is a manual terminal mark. A save made from
// the OPEN SHEET defers that removal so prev/next stays anchored, which leaves
// the article on screen and its save control reachable a second time. Both
// prompts call the sheet's `doSave(openItem.id)`, the same function the row's
// prompt calls, so both saves reach POST /app-save by exactly the path a swipe
// would have used. AC 7a's rightward-swipe-on-a-read-row assertions stay where
// they are, above: they are a claim about the GESTURE and need no second save.
//
// PLACED LAST, after every assertion in the file. It consumes a row, reloads
// the reader and leaves the sheet open, so anywhere earlier it would hand the
// blocks below it a list it had already eaten from.
//
// EVERY LOCATOR IS SCOPED TO THE SHEET. The list row and the sheet both render
// a `SavePrompt` for the same `savingItemId`, so a bare
// `[data-testid="why-input"]` resolves to two elements and Playwright's strict
// mode rejects the call outright. A bare `.count()` does not throw at all, it
// silently counts both, which is the worse of the two failures.
{
  const WHY_ONE = `first why-line, ${stamp}`
  const WHY_TWO = `second why-line, ${stamp}, the one that must survive the amend`
  const amendEmail = `swipe-${stamp}@riverbed.test`

  // A fresh reader load rather than whatever the block above left on screen:
  // the sub-threshold drag is by contract also a TAP, so the sheet may still be
  // open on a row this block has no interest in.
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
  const amendRow = page.locator('[data-testid="unread-item"]').first()
  const amendId = await amendRow.getAttribute('data-item-id')
  await amendRow.click()
  const sheet = page.locator('[data-testid="article-sheet"]')
  const amendSheetOpened = await sheet
    .waitFor({ state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  assert(
    amendSheetOpened && (await sheet.getAttribute('data-item-id')) === amendId,
    'AC 26 precondition: the sheet opened on the row this block is about to save twice',
  )

  // OPENING and CONFIRMING are separate calls, not one `saveFromSheet(why)`,
  // because the amend note only exists in the window between them: the prompt
  // has to be on screen and unconfirmed for the note to be readable at all.
  //
  // The sheet's own save control, in its header: its click sets `savingItemId`
  // and clears the draft, which is what renders the prompt under the article.
  // Returns whether the prompt actually came up, so a control that stopped
  // opening it fails as a named precondition instead of as a `fill` timeout
  // three lines later.
  const openSheetPrompt = async () => {
    await sheet.locator('[data-testid="save-top"]').click()
    return sheet
      .locator('[data-testid="save-prompt"]')
      .waitFor({ state: 'visible', timeout: 5000 })
      .then(() => true)
      .catch(() => false)
  }
  const confirmSheetPrompt = async (why) => {
    await sheet.locator('[data-testid="why-input"]').fill(why)
    await sheet.locator('[data-testid="confirm-save"]').click()
  }
  // The amend note, scoped to the sheet like every other locator here. The list
  // and the sheet each render a `SavePrompt` for the same `savingItemId`, so a
  // bare `[data-testid="save-note"]` would count both and a bare `.fill` on its
  // siblings is a strict-mode violation outright.
  const sheetNote = () => sheet.locator('[data-testid="save-note"]')

  // The reader's own outbox view (AC 19), session-authenticated through this
  // context's cookies. It lists the not-yet-acked saves, so a save that
  // duplicated rather than amended shows up here as two rows for one item.
  const outboxEntriesFor = async (itemId) => {
    const res = await mobile.request.get(`${BASE}/app-reader/outbox`)
    const json = await res.json().catch(() => null)
    return (json?.items || []).filter((e) => e.itemId === itemId)
  }
  // Waits on the SERVER's state instead of sleeping. /app-save runs a live
  // extraction, so a save takes seconds rather than milliseconds and any sleep
  // long enough to be safe is also long enough to hide a slow regression.
  // It RETURNS what it has when the deadline passes rather than throwing, and
  // that is deliberate: a route that froze the why-line must red the named
  // assertion below, not crash the run before it is reached.
  const waitForOutbox = async (itemId, predicate, timeoutMs = 20000) => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const entries = await outboxEntriesFor(itemId)
      if (predicate(entries) || Date.now() > deadline) return entries
      await sleep(250)
    }
  }

  const firstOpened = await openSheetPrompt()
  assert(firstOpened, 'AC 26 precondition: the sheet save control opened the prompt for the FIRST save')
  // The NEGATIVE control for the note, and it comes first for the same reason
  // the AC 7a control does: "the note is there" proves nothing about an amend
  // unless it is absent on a prompt for an item that has never been saved. A
  // note rendered unconditionally would pass the positive case below and this
  // is the only assertion that can tell the two apart.
  const noteBeforeFirst = await sheetNote().count()
  assert(
    noteBeforeFirst === 0,
    `AC 26 note-absent: a NEVER-saved article's prompt carries no amend note (found ${noteBeforeFirst})`,
  )
  await confirmSheetPrompt(WHY_ONE)
  const afterFirst = await waitForOutbox(amendId, (e) => e.length > 0)
  // The anti-vacuity control for all three assertions below. If the first save
  // never landed, a single save would leave a single document carrying the
  // second why-line, and the count and the why-line would both read correct
  // while nothing about amending had been exercised at all.
  assert(
    afterFirst.length === 1 && afterFirst[0]?.why === WHY_ONE,
    `AC 26 precondition: the FIRST save landed and carries why-line one (entries ${afterFirst.length}, why ${JSON.stringify(afterFirst[0]?.why ?? null)})`,
  )
  // What makes a second save reachable at all, asserted rather than assumed: a
  // sheet save defers the item's removal, which a list-row save does not get.
  assert(
    (await sheet.count()) === 1 && (await sheet.getAttribute('data-item-id')) === amendId,
    'AC 26 precondition: the sheet is STILL open on the same article after the first save, which is the deferral that makes the amend reachable',
  )

  const secondOpened = await openSheetPrompt()
  assert(secondOpened, 'AC 26 precondition: the prompt reopened from that same control for the SECOND save')
  // AC 26's USER-FACING half, and the only oracle it has anywhere in the repo:
  // no unit test renders `SavePrompt`, so without these two assertions dropping
  // the note (or emptying its copy) is invisible to typecheck, to the suite and
  // to every other gate.
  //
  // Waited for rather than counted straight away. The note is driven by
  // `pendingSaveItemIds`, which the client refreshes with its own `loadOutbox()`
  // on the save's success path, so the API poll above can see the entry a beat
  // before the browser does. A bounded wait removes that race without hiding a
  // note that never comes: 5s late is a failure here.
  const noteAppeared = await sheetNote()
    .waitFor({ state: 'visible', timeout: 5000 })
    .then(() => true)
    .catch(() => false)
  const noteAfterFirst = await sheetNote().count()
  assert(
    noteAppeared && noteAfterFirst === 1,
    `AC 26 note-present: the prompt for an ALREADY-saved article carries the amend note (found ${noteAfterFirst})`,
  )
  // The WORDING, not just the testid. `AMEND_SAVE_NOTE` in
  // `reader/shared.ts` calls itself a load-bearing string on the strength of
  // this assertion, so this is the assertion that has to make that true.
  //
  // The expected copy is written out LITERALLY and kept in step with the
  // constant BY HAND, deliberately. Importing the constant would assert only
  // that the string equals itself, which is no oracle at all; the hand-kept
  // copy is exactly the coupling the constant's docblock warns an editor about.
  const noteText = noteAfterFirst === 1 ? ((await sheetNote().textContent()) ?? '').trim() : null
  assert(
    noteText === 'Already saved. This will update the existing save, not create a second one.',
    `AC 26 note-wording: and it says the save will be UPDATED rather than duplicated (got ${JSON.stringify(noteText)})`,
  )
  await confirmSheetPrompt(WHY_TWO)
  const afterSecond = await waitForOutbox(amendId, (e) => e.some((x) => x.why === WHY_TWO))

  // Read from the DATABASE, never off the UI. A list that deduplicated its own
  // rows would show one entry over two documents, which is the duplicate this
  // is written to catch. `cl` at the top of the file was closed straight after
  // the rate-limiter reset, so this opens its own connection to the same MONGO.
  const amendMongo = new MongoClient(MONGO)
  await amendMongo.connect()
  const amendDb = amendMongo.db()
  const amendUser = await amendDb.collection('users').findOne({ email: amendEmail })
  assert(
    Boolean(amendUser),
    `AC 26 precondition: the fixture reader ${amendEmail} resolves to a users row, so the count below is scoped to a (user, item) pair rather than to an item`,
  )
  const savesQuery = { user: amendUser?._id, item: new ObjectId(amendId) }
  const saveCount = amendUser ? await amendDb.collection('saves').countDocuments(savesQuery) : null
  const savedDoc = amendUser ? await amendDb.collection('saves').findOne(savesQuery) : null
  await amendMongo.close()

  // Three assertions, each labelled separately, because they fail for three
  // different reasons and the third is the one with a mutation aimed at it.
  //
  // The count alone is weak evidence on its own: it would stay green against a
  // route that silently ignored the second save, and green again against one
  // that wrote the FIRST why-line twice. It is also held up by three
  // independent mechanisms (a unique (user, item) index, the route's
  // find-then-update, and the catch that re-finds after a losing race), so no
  // single-site change can red it. The second-why-line assertion is what
  // carries the real proof that the second save was applied to the first save's
  // row. It reads `why` off the `saves` document, which is the same field
  // GET /app-outbox renders an entry's markdown from at read time, so this one
  // read covers the stored capture and the delivered one both.
  assert(
    afterSecond.length === 1,
    `AC 26 outbox-one: saving the same item twice leaves exactly ONE outbox entry (found ${afterSecond.length})`,
  )
  assert(
    saveCount === 1,
    `AC 26 count-one: and exactly ONE saves document for that (user, item) pair, counted in the database rather than read off the UI (countDocuments ${saveCount})`,
  )
  assert(
    savedDoc?.why === WHY_TWO,
    `AC 26 second-why-line: the surviving save carries the SECOND why-line, so the amend rewrote the capture instead of keeping the first (got ${JSON.stringify(savedDoc?.why ?? null)})`,
  )
}

await browser.close()

if (failures > 0) {
  console.error(`gate-swipe-feedback: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-swipe-feedback: all assertions passed')
