// PWA/mobile polish batch gate (2026-07-26, branch fix/pwa-mobile-polish).
//
// Covers the seven items of the 2026-07-26 PWA/mobile polish batch (PR #9). Every assertion here was
// written against a REPRODUCED defect and then mutation-tested by reverting its
// fix one at a time; the results are recorded in that handoff's execution log.
// If you add a check, prove it fails against the broken code before trusting it.
//
// Runs a mobile (coarse-pointer, touch) context for the touch behaviour and a
// desktop context for the checks that are about the pointer-fine path.
//
// ⚠ ITEM 5's CONTRACT WAS INVERTED ON 2026-09-11 BY #81. A list row shows NO
// action cluster and no wash on a coarse pointer, at every density; the swipe is
// the touch affordance. The previous contract (visible and interactive at every
// density, AC 8, 2026-08-23) answered the text-overlap complaint with a fading
// wash, and the wash covered ~145px of a 390px row, so the complaint stood. The
// reason is recorded in full above item 5, together with the two earlier
// reversals, because this line has now been wrong in both directions.
//
// Three consequences, all recorded where they happen: item 5's three opacity
// assertions and its two RVBD-17 hit tests are inverted rather than deleted;
// item 6b's two button-press assertions MOVED to the desktop context, which is
// the only place a cluster still exists; and the desktop context gained the
// "present on hover" half it never had, which is both an AC of #81 and the
// anti-vacuity control for the inverted assertions.
//
// Mutation-tested 2026-09-11 against this gate, three mutations, one at a time:
//
//   m1  restore the whole `pointer-coarse:` reveal (a straight revert of #81)
//       -> 5 FAIL: item 5's three opacity assertions AND both hit tests.
//   m2  `pointer-coarse:hidden` on the cluster container (the OVERSHOOT: remove
//       the node rather than the reveal)
//       -> 5 FAIL: item 5's two "still laid out" preconditions, both hit tests,
//          and item 9's Undo hit test.
//       ⚠ NOT caught by any opacity assertion. `display: none` leaves computed
//          opacity at the base class's 0, so all three read 0 and pass.
//   m3  keep `pointer-coarse:opacity-100`, drop only the pointer-events half
//       (the RVBD-17 dead zone: visible chrome that cannot be pressed)
//       -> 3 FAIL: item 5's three opacity assertions.
//       ⚠ NOT caught by either hit test. The cluster is inert, so the tap falls
//          through to the row exactly as the fixed build does.
//
// m2 and m3 are caught by DISJOINT sets of assertions, which is the evidence
// that the opacity axis and the hit-test axis are both load-bearing and neither
// can be folded into the other. Delete either and one of those two mutations
// ships.
//
// Lane note: BASE_URL, MAILPIT_URL and MONGODB_URL are all or none. Set the three
// together or set none of them, and `lib/lane.mjs` derives the lane from this
// worktree.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'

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
  console.error('gate-pwa-touch: cannot bootstrap admin')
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
// THREE feeds, not one, and the reader subscribes to all of them. The refresh
// toast only takes its multi-feed path when the scope holds more than one feed,
// so with a single fixture feed the "no x/y count in the toast" check below can
// never fail — it passed against a deliberately reinstated count until this was
// widened (mutation m2 of that batch: the check passed against a deliberately reinstated count).
const feedIds = []
for (let f = 0; f < 3; f++) {
  const id = (
    await api('POST', '/feeds', {
      token: adminToken,
      body: { canonicalUrl: `pwa-${stamp}-${f}.invalid/f`, url: `https://pwa-${stamp}-${f}.invalid/f`, title: `PWA Touch Outlet ${f}` },
    })
  ).json?.doc?.id
  feedIds.push(id)
}
const feedId = feedIds[0]
assert(feedIds.length === 3 && feedIds.every(Boolean), '3 fixture feeds created, so the scoped refresh takes its multi-feed path')
const itemIds = []
for (let i = 0; i < 6; i++) {
  const id = (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedId,
        guidHash: `pwa-${stamp}-${i}`,
        title: `PWA touch item ${i} with a headline long enough to wrap on a phone`,
        url: `https://pwa-${stamp}.invalid/${i}`,
        summary: 'Summary text under the headline, which is what the action cluster overlays.',
        publishedAt: `2026-06-0${i + 1}T00:00:00.000Z`,
        extractionStatus: 'ok',
        extractedHtml: '<p>Body paragraph one.</p><p>Body paragraph two.</p>',
      },
    })
  ).json?.doc?.id
  itemIds.push(id)
}
assert(itemIds.every(Boolean), '6 fixture items created')

// A seventh item carrying a code block far wider than a phone column, for the
// "a gesture that starts in a horizontal scroller belongs to that scroller"
// guard. Deliberately the OLDEST item so it sorts to the bottom of the river and
// no earlier step can consume it — the checks above all act on the first row.
const codeItemId = (
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `pwa-${stamp}-code`,
      title: 'PWA touch item with a very wide code block',
      url: `https://pwa-${stamp}.invalid/code`,
      summary: 'Carries a code block wider than the column.',
      publishedAt: '2026-01-01T00:00:00.000Z',
      extractionStatus: 'ok',
      extractedHtml: `<p>Intro.</p><pre><code>${'const someVeryLongIdentifier = "x".repeat(80); '.repeat(12)}</code></pre><p>Outro.</p>`,
    },
  })
).json?.doc?.id
assert(Boolean(codeItemId), 'wide-code-block fixture item created')

// An eighth item whose title AND summary each carry a 90-character URL, for
// item 8 (#83). Second-oldest, so it sorts just above the wide-code-block row at
// the bottom of the river and no earlier step can consume it.
const LONG_URL = `https://long-url.invalid/${'a'.repeat(90 - 'https://long-url.invalid/'.length)}`
assert(LONG_URL.length === 90, `long-URL fixture string is 90 characters (got ${LONG_URL.length})`)
const longUrlItemId = (
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `pwa-${stamp}-longurl`,
      title: LONG_URL,
      url: `https://pwa-${stamp}.invalid/longurl`,
      summary: `A summary whose only long token is a URL: ${LONG_URL}`,
      publishedAt: '2026-01-02T00:00:00.000Z',
      extractionStatus: 'ok',
      extractedHtml: '<p>Body.</p>',
    },
  })
).json?.doc?.id
assert(Boolean(longUrlItemId), 'long-URL fixture item created')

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

// ---------------------------------------------------------------- mobile ----
const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
const page = await mobile.newPage()
await otpLogin(page, `pwa-touch-${stamp}@riverbed.test`)
for (const id of feedIds) await mobile.request.post(`${BASE}/api/subscriptions`, { data: { feed: id } })
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
assert(
  await page.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches),
  'precondition: this context really is a coarse-pointer device (the touch fixes are media-gated)',
)

// ---- item 1: a tapped toast still dismisses -------------------------------
// The failure mode is sonner's hover-pause: `expanded` is set by
// mouseenter/mousemove and cleared only by mouseleave, and a touch platform
// emits the enter on tap but no leave until the next tap elsewhere. Playwright's
// touchscreen.tap does NOT synthesize those compatibility events, so the gate
// drives them directly — that is the mechanism, not an approximation of it.
// SCOPED TO THE READ'S TOAST. Sonner PREPENDS, so an unscoped selector is
// whatever landed most recently — and since AC 34's second amendment
// (2026-08-02) the kick raises WARNING toasts on this same surface, on their own
// clock. Unscoped, this settles on a warning instead of the read's toast and the
// touch behaviour under test is never exercised.
const READ_TOAST = '[data-sonner-toast].riverbed-read-toast'
const settleToast = async () => {
  await page.click('[data-testid="refresh-scope"]')
  await page.waitForSelector(READ_TOAST, { timeout: 6000 })
  await page.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('data-type') !== 'loading', READ_TOAST, { timeout: 30000 })
}
await settleToast()
await page.evaluate((sel) => {
  const t = document.querySelector(sel)
  const r = t.getBoundingClientRect()
  const at = { clientX: Math.round(r.x + r.width / 2), clientY: Math.round(r.y + 10), bubbles: true }
  t.dispatchEvent(new MouseEvent('mouseover', at))
  t.dispatchEvent(new MouseEvent('mousemove', at))
}, READ_TOAST)
// 3s duration + 500ms grace; 9s is well past it and was measured as "still up"
// before the fix.
await sleep(9000)
// Counts the READ's toast only. A stray warning from the kick this same tap
// issued is on its own clock and would break an unscoped zero-count outright —
// a failure that reads as a defect in the touch net when it is not one.
assert((await page.locator(READ_TOAST).count()) === 0, 'item 1: a toast touched by a tap-style mouse enter (with no leave) still auto-dismisses')

// ---- item 2: the refresh toast does not echo the button's count -----------
// Sampled IN the page: a toast lives for a couple of seconds and its text is
// rewritten in place, so polling from node misses states and an empty sample
// would make this assertion pass against anything. The observer collects every
// text the toast ever showed, and the count is asserted before the content is.
await page.evaluate(() => {
  window.__toastTexts = []
  const record = () => {
    const t = document.querySelector('[data-sonner-toast]')
    const text = t?.innerText?.replace(/\s+/g, ' ').trim()
    if (text && window.__toastTexts.at(-1) !== text) window.__toastTexts.push(text)
  }
  window.__toastObserver = new MutationObserver(record)
  window.__toastObserver.observe(document.body, { childList: true, subtree: true, characterData: true })
  window.__toastPoll = setInterval(record, 100)
})
await settleToast()
await sleep(300)
const toastTexts = await page.evaluate(() => {
  window.__toastObserver.disconnect()
  clearInterval(window.__toastPoll)
  return window.__toastTexts
})
assert(toastTexts.length > 0, 'item 2 precondition: the refresh toast was actually observed (an empty sample would pass the next check against anything)')
assert(
  toastTexts.some((t) => /refreshing/i.test(t)),
  `item 2 precondition: the sample includes the in-progress toast, the one that used to carry the count (saw: ${JSON.stringify(toastTexts)})`,
)
const echoed = toastTexts.filter((t) => /\d+\s*\/\s*\d+/.test(t))
assert(echoed.length === 0, `item 2: no refresh toast repeats the button's x/y count (saw: ${JSON.stringify(toastTexts)})`)

// ---- item 3: no reader text input renders below 16px on a coarse pointer ---
// iOS Safari zooms the page when a focused input is under 16px, and the zoom
// reflows everything below it. Chromium does not implement that zoom, so this
// gates the PRECONDITION; the visual confirmation is a real iPhone.
await page.waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
await page.locator('[data-testid="unread-item"]').first().locator('[data-testid="save"]').evaluate((el) => el.click())
await page.waitForSelector('[data-testid="why-input"]')
const whyFont = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-testid="why-input"]')).fontSize))
assert(whyFont >= 16, `item 3a: the why-input renders at >= 16px on touch, so iOS does not zoom the page on focus (got ${whyFont}px)`)
await page.keyboard.press('Escape')

// ---- item 3b: typing a why-line must not rebuild the article body ----------
// The reported symptom was the content FLASHING on every keystroke, which is
// not a zoom. React 19 re-applies `dangerouslySetInnerHTML` whenever the prop
// object differs by identity and then assigns innerHTML unconditionally, so an
// inline `{{ __html }}` literal rebuilt the whole article on every re-render of
// the reader — and the why-input's state lives in that component. Measured
// before the fix: 3 paragraphs removed and re-added per character.
await page.locator('[data-testid="unread-item"]').first().click({ position: { x: 12, y: 12 } })
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
await page.waitForSelector('[data-testid="article-content"]', { timeout: 10000 })
await page.locator('[data-testid="article-sheet"] [data-testid="save"]').evaluate((el) => el.click())
await page.locator('[data-testid="article-sheet"] [data-testid="why-input"]').focus()
const bodyNodes = await page.evaluate(() => {
  window.__bodyChurn = 0
  const body = document.querySelector('[data-testid="article-content"]')
  window.__bodyObs = new MutationObserver((records) => {
    for (const r of records) window.__bodyChurn += r.addedNodes.length + r.removedNodes.length
  })
  window.__bodyObs.observe(body, { childList: true, subtree: true })
  return body.childElementCount
})
// Derived from the DOM, not a hardcoded `true`: the previous version returned a
// literal and so could not report a failure for any state of the app. An empty
// body would make the churn count trivially 0 and pass the real check below.
assert(bodyNodes > 0, `item 3b precondition: the article body actually has content to rebuild (${bodyNodes} child elements)`)
await page.keyboard.type('because it matters', { delay: 40 })
await sleep(400)
// Precondition: the keystrokes actually reached the input. If focus were
// elsewhere nothing would re-render, churn would be 0, and this check would pass
// against the very code it exists to catch — the same trap the item 2 sample
// guards against.
const typed = await page.inputValue('[data-testid="article-sheet"] [data-testid="why-input"]')
assert(typed === 'because it matters', `item 3b precondition: the typing landed in the why-input (got ${JSON.stringify(typed)})`)
const churned = await page.evaluate(() => {
  window.__bodyObs.disconnect()
  return window.__bodyChurn
})
assert(churned === 0, `item 3b: typing a why-line does not tear down and rebuild the article body (${churned} node changes inside article-content)`)
await page.keyboard.press('Escape')
await page.keyboard.press('Escape')
await sleep(400)

// ---- item 5: a coarse pointer gets NO action cluster on a list row --------
// INVERTED 2026-09-11 by #81. Read the whole history before changing it again,
// because this contract has now been wrong in both directions.
//
// 2026-07-26: asserted the cluster is visible on any touch device at whatever
// density. That shipped and put a "Mark read" label and a bookmark over every
// row at comfortable and full, truncating every title mid-word (Nick, with a
// screenshot).
// 2026-07-27: hide the cluster outside condensed. Fixed the overlap and created
// RVBD-17 — a hidden cluster is also `pointer-events-none`, so on a coarse
// pointer, where hover reveals nothing, a tap aimed at Mark read hit-tested
// through to the summary and opened the article.
// 2026-08-23 (AC 8): reveal it at every density again, with a left-fading wash
// meant to answer the overlap complaint.
// 2026-09-11 (#81): the wash did not answer it. It covers ~145px of a 390px
// row. Nick: "the gradient cuts off like 20% of the list view's horizontal
// space, so text is lost. we don't need the buttons on the list view."
//
// SO THE CONTRACT IS NOW: on a coarse pointer a list row has no cluster and no
// wash, at every density. These three assertions are INVERTED rather than
// deleted, because what they protect is still real in mirror image. The thing
// that must never come back is a DEAD ZONE: chrome occupying the row's right
// edge that the reader cannot use. 2026-07-27 produced one by hiding a cluster
// that still took the hit test; a partial revert of #81 would produce one by
// showing a cluster over text again. Opacity alone cannot tell those apart,
// which is why the hit test below is inverted alongside them rather than
// dropped.
//
// The replacement affordance is the SWIPE, not a button: leftward marks read or
// unread, rightward saves. Item 5b below and gate-swipe-feedback own it, and
// #81 is only safe because they do. Removing either would strand a touch user.
const clusterOpacityAt = async (tier) => {
  await page.click(`[data-testid="density-${tier}"]`)
  await sleep(250)
  return page.evaluate(() => {
    const row = document.querySelector('[data-testid="unread-item"]')
    const cluster = row.querySelector('[data-testid="mark-read"], [data-testid="mark-unread"]')?.parentElement
    return cluster ? Number(getComputedStyle(cluster).opacity) : -1
  })
}
// -1 MEANS THE CLUSTER IS NOT IN THE DOM AT ALL, and that is a FAILURE here,
// not a pass. #81 removes the cluster from a coarse pointer by dropping the
// `pointer-coarse:` reveal, so the markup is unchanged and the element is still
// there at opacity 0 with `pointer-events: none`. An implementation that
// deleted the node instead would take the fine-pointer hover cluster with it on
// a hybrid device (`pointer: coarse` and `hover: hover` both match a touch
// laptop), which has a mouse and no swipe. Asserting `=== 0` rather than
// `!== 1` is what keeps that distinction.
const condensedCluster = await clusterOpacityAt('condensed')
assert(
  condensedCluster === 0,
  `item 5 (#81): at condensed density a coarse pointer gets no action cluster and no wash (opacity ${condensedCluster}, -1 would mean the node is gone entirely)`,
)
const comfortableCluster = await clusterOpacityAt('comfortable')
assert(
  comfortableCluster === 0,
  `item 5 (#81): at comfortable density it is absent too, so this is not condensed-only (opacity ${comfortableCluster})`,
)
// ABSENT AND INERT ARE TWO CLAIMS, and RVBD-17 is still the reason this gate
// makes both. Opacity alone would go green the moment someone left the cluster
// invisible while it kept taking the hit test, which is a DEAD ZONE over the
// row's right edge and is precisely the 2026-07-27 defect. So the hit test is
// inverted with the opacity rather than dropped: it now demands the tap fall
// THROUGH to the row.
//
// That is not a sign flip. The old assertion demanded `isButtonOrDescendant`;
// its negation alone would be satisfied by a tap landing on nothing, or on some
// third overlay, which is the same dead zone under another name. `insideRow`
// is what carries the intent across the inversion: whatever the thumb lands on
// at the button's own centre must belong to the row, so the row's whole-card
// onClick runs and the article opens.
const markReadHitTest = () =>
  page.evaluate(() => {
    const row = document.querySelector('[data-testid="unread-item"]')
    const btn = row?.querySelector('[data-testid="mark-read"], [data-testid="mark-unread"]')
    if (!btn) return { found: false }
    const cluster = btn.parentElement
    const r = btn.getBoundingClientRect()
    const el = document.elementFromPoint(Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2))
    const testid = el?.getAttribute('data-testid')
    return {
      found: r.width > 0 && r.height > 0,
      hit: el ? `${el.tagName.toLowerCase()}${testid ? `[data-testid=${testid}]` : ''} "${(el.textContent || '').trim().slice(0, 40)}"` : null,
      isButtonOrDescendant: Boolean(el && (el === btn || btn.contains(el))),
      insideRow: Boolean(el && row.contains(el)),
      insideCluster: Boolean(el && cluster && (el === cluster || cluster.contains(el))),
      pointerEvents: getComputedStyle(btn).pointerEvents,
    }
  })
const comfortableHit = await markReadHitTest()
// Anti-vacuity, and it does MORE work after #81 than before. A missing or
// zero-sized button makes elementFromPoint report whatever sits at the viewport
// origin, and every claim below would then be about the wrong element. It is
// also the check that stops "the cluster was deleted from the DOM" passing as
// "the cluster is inert": a deleted node has no rect.
assert(comfortableHit.found, `item 5 precondition: the Mark read button is still laid out at comfortable, invisible and inert rather than gone (${JSON.stringify(comfortableHit)})`)
assert(
  comfortableHit.insideRow && !comfortableHit.insideCluster && comfortableHit.pointerEvents === 'none',
  `item 5 (#81, RVBD-17 inverted): at comfortable density a tap at the Mark read button's own centre falls THROUGH to the row, leaving no dead zone (${JSON.stringify(comfortableHit)})`,
)
// AND AT FULL, which is the density that carries the real risk rather than a
// second sample of the same thing. Full is the tallest row, so the summary the
// cluster used to sit on top of shows the most text, the wash had the most to
// cover, and the button's centre is the furthest from the row's own centre.
// Every plausible way to reintroduce a dead zone lands there first and there
// alone: a stacking context raised on the summary, a taller row sliding the
// button under the sticky toolbar, a density-conditional `pointer-events`
// re-added for the tall tiers. Comfortable would stay green through all three.
//
// gate-swipe-feedback.mjs asserts the cluster's OPACITY at all three densities
// and says in its own comment that the hit test belongs here. This is the file
// that keeps that promise; without these two lines, full density has opacity
// evidence only, and opacity is not a hit test.
const fullCluster = await clusterOpacityAt('full')
assert(
  fullCluster === 0,
  `item 5 (#81): at full density, where the summary is tallest and the wash covered the most text, the cluster is absent too (opacity ${fullCluster})`,
)
const fullHit = await markReadHitTest()
assert(fullHit.found, `item 5 precondition: the Mark read button is still laid out at full (cluster opacity ${fullCluster}, ${JSON.stringify(fullHit)})`)
assert(
  fullHit.insideRow && !fullHit.insideCluster && fullHit.pointerEvents === 'none',
  `item 5 (#81, RVBD-17 inverted): at full density that same tap still falls through to the row (${JSON.stringify(fullHit)})`,
)
// BACK TO COMFORTABLE, and the click is deliberate rather than tidying up: the
// full-density probe above moved the reader, and everything below assumes the
// density it is left in. Density persists per user, so this sets the conditions
// for every check below. Say so plainly, because the reason matters.
//
// It used to pin CONDENSED here, and that pin was honest at the time: the row's
// buttons were reachable at condensed alone, so a check about pressing one meant
// nothing anywhere else. AC 8 deleted the density condition, and #81 then
// deleted the coarse-pointer reveal outright, so on this context there are no
// buttons to reach at ANY density and the pin has nothing left to work around.
// Comfortable is the deliberate choice rather than a leftover: it is the density
// where a tap aimed at Mark read used to hit-test through to the summary `<p>`,
// so running the fall-through checks below there is what keeps RVBD-17's dead
// zone from regressing quietly in its new direction.
//
// KEPT FROM THE 2026-07-27 CORRECTION, because that correction was itself the
// product of a disproved hypothesis and the same wrong conclusion is easy to
// reach twice. An earlier version of this comment blamed a "pre-existing defect
// unrelated to this batch" and pointed at gate-save.mjs. That was FALSE and was
// disproved by experiment: restore `comfortable` here AND revert that batch's
// density scoping in reader.tsx, and every check below passes. The interception
// was CAUSED by that batch, because making the action cluster
// opacity-0/pointer-events-none at comfortable on a coarse pointer is exactly
// what lets `mark-read.click()` hit-test through to the summary `<p>`.
// gate-save.mjs fails for a DIFFERENT reason (a fine-pointer context, where the
// cluster was always hover-gated); the two only share a message shape, and AC 9
// does not touch that hover gating.
await page.click('[data-testid="density-comfortable"]')
await sleep(250)
// Read back rather than assumed. The click above is the only thing standing
// between the full-density probe and every check below, so a silently missed
// click would run the whole rest of the file at the wrong density and still
// report green.
const pressedDensity = await page.getAttribute('[data-testid="density-comfortable"]', 'aria-pressed')
assert(
  pressedDensity === 'true',
  `item 5 precondition: the checks below really run at comfortable, the density AC 8 unblocked (aria-pressed ${pressedDensity})`,
)

// ---- item 6b: nothing invisible eats a tap on the row --------------------
// UNCHANGED BY #81, and worth saying why rather than leaving it to look like an
// oversight. This assertion was written when the cluster was visible on touch,
// and at `right - 30` it was landing on the Save button, which is inside the row
// and opaque, so it passed for a reason that no longer exists. It now passes for
// the reason it was actually written for: the invisible, inert cluster is
// skipped by `elementFromPoint` and the point resolves to the row's own content.
// Its intent — the right edge of the row is never covered by something the
// reader cannot see and cannot use — is exactly #81's intent, so it survives the
// inversion untouched and gets stronger by it.
const underTap = await page.evaluate(() => {
  const row = document.querySelector('[data-testid="unread-item"]')
  const r = row.getBoundingClientRect()
  const el = document.elementFromPoint(Math.round(r.right - 30), Math.round(r.y + r.height / 2))
  // Walk up from whatever is under the point and report the nearest ancestor
  // that is actually interactive, plus whether the chain is visible at all.
  let node = el
  let opacity = 1
  while (node && node !== document.body) {
    opacity = Math.min(opacity, Number(getComputedStyle(node).opacity))
    node = node.parentElement
  }
  return { tag: el?.tagName, opacity, insideRow: row.contains(el) }
})
assert(
  underTap.insideRow && underTap.opacity > 0,
  `item 6b: the row's right edge is not covered by an invisible element (under the tap: ${JSON.stringify(underTap)})`,
)

// ---- item 6b, the part that actually matters: a REAL tap must do something ---
// Visibility is not the property under test. The first version of this fix left
// the cluster as a hit target, so 145px of a 390px row still swallowed taps and
// ~50px of it (the gradient wash and the gaps between buttons) did nothing at
// all: the container's onClick stopped propagation before whole-card click ran.
// Checking `elementFromPoint` at right-30 could not see that, because right-30
// was the save button, which was visible, so it passed. This taps the PAD.
//
// AFTER #81 THIS COVERS THE WHOLE CLUSTER REGION, not just its padding. Nothing
// in the 145px is reachable on a coarse pointer any more, so every point in it
// must open the article. The tap coordinate is left where it was, at the pad,
// because that is the point the original defect was measured at; the two
// fall-through hit tests in item 5 cover the button centres.
const tapRow = page.locator('[data-testid="unread-item"]').first()
const tapId = await tapRow.getAttribute('data-item-id')
const tapBox = await tapRow.boundingBox()
await page.touchscreen.tap(Math.round(tapBox.x + tapBox.width - 140), Math.round(tapBox.y + tapBox.height / 2))
const padOpened = await page
  .locator('[data-testid="article-sheet"]')
  .waitFor({ state: 'visible', timeout: 3000 })
  .then(() => true)
  .catch(() => false)
assert(padOpened, 'item 6b: a tap on the action cluster\'s padding still opens the article rather than doing nothing')
if (padOpened) {
  assert(
    (await page.getAttribute('[data-testid="article-sheet"]', 'data-item-id')) === tapId,
    'item 6b: that tap opened the row it was on',
  )
  await page.keyboard.press('Escape')
  await sleep(400)
}
// ⚠ TWO ASSERTIONS USED TO LIVE HERE AND THEY HAVE MOVED, NOT BEEN DELETED.
// They were "the action buttons inside the cluster are still pressable on
// touch" and "pressing an action button does not also open the article", and
// they drove a real `mark-read.click()` on this coarse-pointer page.
//
// #81 makes the FIRST of them meaningless in this context, and meaningless is
// the honest word: there is deliberately no button path on a coarse pointer any
// more, so an assertion that a button is pressable here would either fail by
// design or, worse, be rewritten into `.evaluate(el => el.click())` and quietly
// assert that an inert, invisible control still fires. That is a check that can
// only mislead. The replacement affordance is the swipe, and item 5b plus
// gate-swipe-feedback assert it.
//
// The SECOND one — a row action must not ALSO open the article, which is the
// whole reason the cluster's container stops propagation — is untouched by #81
// and still fully live on a fine pointer. Both now run in the desktop context
// at the bottom of this file, against the hover-revealed cluster, which is the
// only place the cluster exists at all. Moving them is what keeps the
// `stopPropagation` covered; deleting them would have dropped that coverage on
// the floor while looking like tidying up.

// ---- item 5b: swipe-left on a row marks it read, and does not open it -----
const cdp = await mobile.newCDPSession(page)
// `emitClick` replays the compatibility click a touch platform fires at the end
// of a gesture, IMMEDIATELY after touchend the way a real device does. Chromium
// treats a CDP swipe as a drag and emits no such click, and dispatching one late
// tests nothing — the suppression window has already expired by then, which is
// how a version of this check passed while the guard was disabled (mutation m5c).
const swipe = async (fromX, toX, y, { emitClick = false, settle = 700 } = {}) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round((fromX + toX) / 2), y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: toX, y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  if (emitClick) {
    await page.evaluate(
      ({ x, y: cy }) => {
        document
          .elementFromPoint(x, cy)
          ?.dispatchEvent(new MouseEvent('click', { clientX: x, clientY: cy, bubbles: true }))
      },
      { x: toX, y },
    )
  }
  // `settle: 0` for the checks that must act INSIDE the 500ms click-suppression
  // window; anything awaited here spends that window.
  if (settle > 0) await sleep(settle)
}
const firstRow = page.locator('[data-testid="unread-item"]').first()
const swipeTargetId = await firstRow.getAttribute('data-item-id')
const rowBox = await firstRow.boundingBox()
const rowMidY = Math.round(rowBox.y + rowBox.height / 2)
await swipe(Math.round(rowBox.x + rowBox.width - 40), Math.round(rowBox.x + 40), rowMidY, { emitClick: true })
assert(
  (await page.locator(`[data-testid="unread-item"][data-item-id="${swipeTargetId}"]`).count()) === 0,
  'item 5b: swiping a row left marks it read and drops it from the unread list',
)
// Waited for, not sampled: opening the sheet is asynchronous (it fetches the
// article), so a single count right after the gesture can read 0 while the sheet
// is on its way — which made this check pass with the suppression guard removed.
const sheetOpenedAfterSwipe = await page
  .locator('[data-testid="article-sheet"]')
  .waitFor({ state: 'visible', timeout: 3000 })
  .then(() => true)
  .catch(() => false)
assert(!sheetOpenedAfterSwipe, "item 5b: the click a touch platform emits after a swipe does not also open the article")

// A SECOND swipe for the Undo, because the first one's toast (4s) has already
// expired under the 3s wait above. Undo is asserted on a live toast or not at
// all — waiting for a dead one only ever proves the harness is slow.
const undoRow = page.locator('[data-testid="unread-item"]').first()
const undoTargetId = await undoRow.getAttribute('data-item-id')
const undoBox = await undoRow.boundingBox()
await swipe(Math.round(undoBox.x + undoBox.width - 40), Math.round(undoBox.x + 40), Math.round(undoBox.y + undoBox.height / 2))
const undoToast = await page.locator('[data-sonner-toast]').first().innerText().catch(() => '')
assert(/undo/i.test(undoToast), `item 5b: the swipe offers an Undo, since the row it marked is gone (toast: ${JSON.stringify(undoToast)})`)
await page.locator('[data-sonner-toast] button:text-is("Undo")').click()
await sleep(900)
assert(
  (await page.locator(`[data-testid="unread-item"][data-item-id="${undoTargetId}"]`).count()) === 1,
  'item 5b: Undo puts the swiped row back',
)

// A swipe suppresses the click on the row it swiped, and ONLY that row. A bare
// timestamp swallowed the next tap anywhere in the list for half a second, which
// is a new instance of the very defect this batch is about.
//
// THE TAP MUST LAND INSIDE THE SUPPRESSION WINDOW (500ms) or this proves
// nothing: a version of this check that ran after a 3s wait would have passed
// against the global timestamp, since by then it had expired anyway. Nothing is
// awaited between the swipe and the tap.
// The swipe target is the row BELOW the tap target, so marking it read cannot
// shift the tapped row: rows only move up. Capturing the neighbour's box before
// a swipe that removes a row above it made this land on the right row only
// because the mark round trip had not resolved yet — a fast machine would flake.
const swipeVictim = page.locator('[data-testid="unread-item"]').nth(1)
const victimBox = await swipeVictim.boundingBox()
const neighbour = page.locator('[data-testid="unread-item"]').first()
const neighbourId = await neighbour.getAttribute('data-item-id')
const neighbourBox = await neighbour.boundingBox()
await swipe(Math.round(victimBox.x + victimBox.width - 40), Math.round(victimBox.x + 40), Math.round(victimBox.y + victimBox.height / 2), {
  emitClick: true,
  settle: 0,
})
await page.touchscreen.tap(Math.round(neighbourBox.x + 30), Math.round(neighbourBox.y + neighbourBox.height / 2))
const otherOpened = await page
  .locator('[data-testid="article-sheet"]')
  .waitFor({ state: 'visible', timeout: 4000 })
  .then(() => true)
  .catch(() => false)
assert(otherOpened, 'item 5b: a tap on a DIFFERENT row within the suppression window still opens it')
if (otherOpened) {
  assert(
    (await page.getAttribute('[data-testid="article-sheet"]', 'data-item-id')) === neighbourId,
    'item 5b: it opened the row that was tapped, not the one that was swiped',
  )
  await page.keyboard.press('Escape')
  await sleep(500)
}

// ---- item 8 (#83): a long URL in a row must not eat the row's swipe --------
// The defect: the row's text used `truncate` (white-space: nowrap) and
// `line-clamp` (overflow: hidden). A 90-character URL has no break opportunity,
// so the content ran wider than the box and the box became a HORIZONTAL SCROLL
// CONTAINER. The browser then gave the horizontal pan to that container and the
// row's own touch handler never saw the gesture.
//
// The gesture code is NOT at fault and was not changed: it rejects nothing, and
// there is no ancestor-chain scroll guard on the row. Do not add the article
// sheet's ancestor guard here — the row wrapper itself sets `overflow-hidden`,
// so that guard would report a scroll container on EVERY row and bail every
// time.
//
// Two axes, because either alone is weak. The geometry axis is what the fix
// changes directly; the behaviour axis is what the user complained about.
//
// ⚠ THE GEOMETRY AXIS IS THE DETECTOR. The behaviour axis is a regression check
// only, and cannot replace it: `swipe()` dispatches raw touch events over CDP,
// which reach the row's handlers directly and never go through the compositor
// path that hands a horizontal pan to a scroll container. Measured, not assumed
// — under both mutations below the two behaviour assertions stayed green while
// the geometry assertion failed. Do not delete the geometry assertion on the
// grounds that the swipes prove it.
//
// Mutation-tested 2026-09-11, one at a time, against this gate:
//   m1  title back to `truncate`          -> FAIL, h3 scrollWidth 709 / client 295
//   m2  summary loses `break-words`       -> FAIL, p  scrollWidth 550 / client 332
const longRow = page.locator(`[data-item-id="${longUrlItemId}"]`).first()
await longRow.scrollIntoViewIfNeeded()
// CENTRED, not merely scrolled into view. This row sorts to the bottom of the
// river, so "in view" puts it in the last 104px of the viewport, which is where
// sonner renders its toasts. A toast left over from item 5b then sat on the
// swipe's start point and the gesture never reached the row: the rightward
// swipe below failed while the leftward one, run a second later against an
// expired toast, passed. Diagnosed on #81, which shifted this row down by one
// row's height and made an already-fragile position actually fail.
await longRow.evaluate((el) => el.scrollIntoView({ block: 'center' }))
await sleep(400)
assert((await longRow.count()) === 1, 'item 8 precondition: the long-URL row is on the list')

// Every text box inside the row, not just the row itself. The row wrapper clips
// its children, so a row-level measurement alone reads clean while the title
// inside it scrolls — which is the exact defect.
const longOverflow = await longRow.evaluate((row) => {
  const over = []
  const check = (el, what) => {
    if (el.scrollWidth > el.clientWidth) over.push({ what, sw: el.scrollWidth, cw: el.clientWidth })
  }
  check(row, 'row')
  for (const el of row.querySelectorAll('h3, p, time, span')) check(el, el.tagName.toLowerCase())
  return { over, rowSw: row.scrollWidth, rowCw: row.clientWidth }
})
assert(
  longOverflow.over.length === 0,
  `item 8: a row carrying a 90-character URL has scrollWidth === clientWidth at 390px, row and every text box (row ${longOverflow.rowSw}/${longOverflow.rowCw}, overflowing: ${JSON.stringify(longOverflow.over)})`,
)

// Behaviour, both directions, same actions a plain row commits.
const longBoxA = await longRow.boundingBox()
const longMidY = Math.round(longBoxA.y + longBoxA.height / 2)
assert(
  (await page.locator('[data-testid="save-prompt"]').count()) === 0,
  'item 8 control: no save prompt is open before the rightward swipe',
)
// The swipe's START POINT must belong to this row. A CDP touch is hit-tested
// like any other, so anything overlaying that point (a toast, the sticky
// toolbar) silently takes the gesture and the assertion below then reports a
// product failure that is really a harness one. That happened for real, which is
// why this is a named precondition rather than a comment.
const longStartX = Math.round(longBoxA.x + 40)
const startHit = await page.evaluate(
  ({ x, y, id }) => {
    const el = document.elementFromPoint(x, y)
    return { insideRow: Boolean(el?.closest(`[data-item-id="${id}"]`)), tag: el?.tagName ?? null }
  },
  { x: longStartX, y: longMidY, id: longUrlItemId },
)
assert(
  startHit.insideRow,
  `item 8 precondition: the swipe starts on the long-URL row, with nothing overlaying it (${JSON.stringify(startHit)})`,
)
await swipe(longStartX, Math.round(longBoxA.x + longBoxA.width - 40), longMidY)
assert(
  (await page.locator('[data-testid="save-prompt"]').count()) === 1,
  'item 8: a rightward swipe on the long-URL row still means save',
)
await page.keyboard.press('Escape')
await sleep(500)

const longBoxB = await longRow.boundingBox()
await swipe(
  Math.round(longBoxB.x + longBoxB.width - 40),
  Math.round(longBoxB.x + 40),
  Math.round(longBoxB.y + longBoxB.height / 2),
)
assert(
  (await page.locator(`[data-testid="unread-item"][data-item-id="${longUrlItemId}"]`).count()) === 0,
  'item 8: a leftward swipe on the long-URL row still marks it read, the same as on a plain row',
)

// ---- item 9 (#81): River's auto-read row KEEPS its inline Undo on touch ----
// The one part of the cluster #81 must NOT remove. Every other row loses its
// buttons on a coarse pointer because the reader has the swipe instead; this row
// is different, because the mark was not the reader's doing. River marked it
// while they scrolled, so the Undo is the recovery route for an action they
// never asked for, and taking it away on a phone would leave no route at all.
//
// ⚠ NO COARSE-POINTER GATE ASSERTED THIS BEFORE #81, and it needed to. gate-mode
// owns the River auto-read and Undo behaviour but runs a FINE-pointer 800x400
// context, so it would stay green through a #81 that took the Undo with it. The
// two most likely ways to overshoot — `pointer-coarse:hidden` or
// `pointer-coarse:opacity-0` on the cluster container — both kill this branch,
// and both leave every other assertion in this file untouched.
//
// gate-mode's scroll driver, on purpose: explicit `scrollTop` sets against the
// 104px comfortable row height, no wheel events and no virtualizer re-measure.
{
  const ROW_H = 104
  const list = page.locator('[data-testid="unread-list"]')
  const setScroll = async (top) => {
    await list.evaluate((el, t) => {
      el.scrollTop = t
    }, top)
    await sleep(600)
  }
  // With the shorter toolbar the remaining items fit the tall phone after
  // the preceding swipes. Use a short phone for this gesture and prove that
  // scrollTop actually crosses the row instead of clamping silently.
  const viewport = page.viewportSize()
  await page.setViewportSize({ ...viewport, height: 640 })
  await setScroll(0)
  const topRowId = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  await setScroll(ROW_H + 12)
  const actual = await list.evaluate((el) => el.scrollTop)
  assert(actual > ROW_H, `item 9: a whole row scrolled past (${actual}px)`)

  const autoRow = page.locator(`[data-testid="unread-item"][data-item-id="${topRowId}"]`)
  // PRECONDITION: River really did auto-read the row. Without it every claim
  // below is about an ordinary unread row, which has no Undo and never did, and
  // the block would pass by describing the wrong thing.
  const undoCount = await autoRow.locator('[data-testid="undo"]').count()
  assert(undoCount === 1, `item 9 precondition: scrolling a row fully past auto-read it, so there is an Undo to find (${undoCount})`)

  if (undoCount === 1) {
    // Hit-test the actual button after scrolling the marked row back into view.
    await setScroll(0)
    const undoSample = await autoRow.evaluate((row) => {
      const undo = row.querySelector('[data-testid="undo"]')
      const cluster = undo.parentElement
      const r = undo.getBoundingClientRect()
      const el = document.elementFromPoint(Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2))
      return {
        clusterOpacity: Number(getComputedStyle(cluster).opacity),
        undoPe: getComputedStyle(undo).pointerEvents,
        hitsUndo: Boolean(el && (el === undo || undo.contains(el))),
      }
    })
    // VISIBLE, and HIT-TESTABLE, for the same reason item 5 makes both claims:
    // an Undo painted at opacity 1 over an inert container is a dead control,
    // which is RVBD-17's shape on the one row that still has a button.
    assert(
      undoSample.clusterOpacity === 1,
      `item 9 (#81): the River auto-read row's cluster stays visible on a coarse pointer (opacity ${undoSample.clusterOpacity})`,
    )
    assert(
      undoSample.undoPe === 'auto' && undoSample.hitsUndo,
      `item 9 (#81): and a tap at the Undo's own centre reaches the Undo, not the row beneath it (${JSON.stringify(undoSample)})`,
    )
    // And it actually works. Opacity and a hit test are both about the control
    // being reachable; this is the only line that says pressing it recovers the
    // row, which is the whole point of keeping it.
    await autoRow.locator('[data-testid="undo"]').click()
    await sleep(900)
    assert(
      (await page.locator(`[data-testid="unread-item"][data-item-id="${topRowId}"] [data-testid="undo"]`).count()) === 0,
      'item 9 (#81): pressing that Undo takes the row back off the auto-read set',
    )
  }
  await setScroll(0)
  await page.setViewportSize(viewport)
}

// ---- item 6a: an edge swipe closes the sheet, an inner swipe still pages ---
await page.locator('[data-testid="unread-item"]').first().click({ position: { x: 12, y: 12 } })
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
await sleep(400)
const openedId = await page.getAttribute('[data-testid="article-sheet"]', 'data-item-id')
await swipe(300, 200, 500) // inner leftward swipe = next article
const pagedId = await page.getAttribute('[data-testid="article-sheet"]', 'data-item-id').catch(() => null)
assert(pagedId && pagedId !== openedId, `item 6a: a swipe away from the edge still pages the sheet (${openedId} -> ${pagedId})`)
// Innermost-first, the contract Escape already follows: with the why-prompt open
// the same gesture closes the PROMPT and leaves the sheet up. Without this the
// sheet would be dismissed out from under a half-typed why-line.
await page.locator('[data-testid="article-sheet"] [data-testid="save"]').evaluate((el) => el.click())
await page.waitForSelector('[data-testid="article-sheet"] [data-testid="why-input"]')
await page.locator('[data-testid="article-sheet"] [data-testid="why-input"]').fill('a why line worth not losing')
await swipe(8, 220, 500)
await sleep(500)
assert(
  (await page.locator('[data-testid="article-sheet"]').count()) === 1,
  'item 6a: with the why-prompt open, an edge swipe closes the prompt and leaves the sheet up',
)
assert(
  (await page.locator('[data-testid="article-sheet"] [data-testid="why-input"]').count()) === 0,
  'item 6a: and it really did close the prompt',
)

// A gesture that STARTS inside a horizontally scrollable block belongs to that
// block. Article bodies carry overflow-x-auto code and tables at `px-5`, so on a
// 390px phone they begin 20px in while the edge zone is 32px: dragging a wide
// code block back into view must not close the sheet and lose the position.
await page.keyboard.press('Escape')
await sleep(400)
const codeRow = page.locator(`[data-testid="unread-item"][data-item-id="${codeItemId}"]`)
const codeRowPresent = (await codeRow.count()) === 1
assert(codeRowPresent, 'item 6a precondition: the wide-code-block row is still in the list to open')
if (codeRowPresent) {
  await codeRow.scrollIntoViewIfNeeded()
  await codeRow.click({ position: { x: 12, y: 12 } })
  await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
  await page.waitForSelector('[data-testid="article-sheet"] pre', { timeout: 10000 })
  await sleep(300)
}
const codeBox = await page
  .locator('[data-testid="article-sheet"] pre')
  .first()
  .boundingBox()
  .catch(() => null)
if (codeBox) {
  const overflows = await page
    .locator('[data-testid="article-sheet"] pre')
    .first()
    .evaluate((el) => el.scrollWidth > el.clientWidth + 1)
  assert(overflows, 'item 6a precondition: the fixture code block really does scroll sideways')
  await swipe(Math.round(codeBox.x + 5), Math.round(codeBox.x + 5 + 120), Math.round(codeBox.y + codeBox.height / 2))
  assert(
    (await page.locator('[data-testid="article-sheet"]').count()) === 1,
    'item 6a: scrolling a wide code block sideways from the edge does not close the sheet',
  )
} else {
  assert(false, 'item 6a precondition: the fixture article with a wide code block was not open (check cannot run)')
}

await swipe(8, 220, 500) // left-edge rightward swipe = back
await sleep(500)
assert((await page.locator('[data-testid="article-sheet"]').count()) === 0, 'item 6a: a rightward swipe from the left edge closes the sheet')

// ---- item 4: arming Remove in the outbox does not reflow the row ----------
await page.locator('[data-testid="unread-item"]').first().click({ position: { x: 12, y: 12 } })
await page.waitForSelector('[data-testid="article-sheet"]', { state: 'visible' })
await sleep(400)
await page.locator('[data-testid="article-sheet"] [data-testid="save"]').evaluate((el) => el.click())
await page.locator('[data-testid="article-sheet"] [data-testid="why-input"]').fill('gate why line, long enough to wrap in a narrow row')
await page.locator('[data-testid="article-sheet"] [data-testid="confirm-save"]').click()
await sleep(1200)
await page.keyboard.press('Escape')
await sleep(400)
await page.evaluate(() => document.querySelector('[data-testid="sidebar-toggle"]')?.click())
await sleep(500)
await page.evaluate(() => document.querySelector('[data-testid="nav-outbox"]')?.click())
await page.waitForSelector('[data-testid="outbox-item"]', { timeout: 10000 })
// The mobile sidebar is a modal drawer: leaving it open puts a scrim over the
// outbox and every later click is intercepted by it.
await page.keyboard.press('Escape')
await sleep(400)
const outboxGeom = () =>
  page.evaluate(() => {
    const row = document.querySelector('[data-testid="outbox-item"]')
    const ps = row.querySelectorAll('p')
    return {
      title: Math.round(ps[0].getBoundingClientRect().width),
      why: Math.round(ps[2]?.getBoundingClientRect().width ?? -1),
      height: Math.round(row.getBoundingClientRect().height),
    }
  })
const beforeArm = await outboxGeom()
await page.evaluate(() => document.querySelector('[data-testid="outbox-remove"]')?.click())
await page.waitForSelector('[data-testid="outbox-remove-confirm"]', { timeout: 5000 })
const afterArm = await outboxGeom()
assert(
  JSON.stringify(beforeArm) === JSON.stringify(afterArm),
  `item 4: arming Remove overlays the row instead of reflowing it (${JSON.stringify(beforeArm)} vs ${JSON.stringify(afterArm)})`,
)
// The rule is that arming Remove does not reflow the row, and the geometry
// comparison above proves exactly that. It holds whatever technique the
// stylesheet uses, so the confirm bar's own CSS needs no assertion.

// Clicked through the DOM: the mobile sidebar drawer is modal and its scrim
// intercepts a real pointer click even when the drawer is off to the side.
await page.evaluate(() => document.querySelector('[data-testid="outbox-remove-cancel"]')?.click())
await sleep(300)

// ---- item 7: the app can be reloaded from inside the app -----------------
await page.evaluate(() => {
  window.__gateAlive = true
})
// Open the drawer only if it is not already open — toggling a drawer that the
// outbox step left open would hide the control this step is looking for.
if ((await page.locator('[data-testid="reload-app"]:visible').count()) === 0) {
  await page.evaluate(() => document.querySelector('[data-testid="sidebar-toggle"]')?.click())
  await sleep(500)
}
// On mobile the sidebar exists twice in the DOM (the off-canvas drawer plus the
// hidden desktop rail), so target the visible copy or the click lands on the one
// behind the drawer's scrim.
const reloadBtn = page.locator('[data-testid="reload-app"]:visible').first()
const reloadPresent = (await reloadBtn.count()) > 0
assert(reloadPresent, 'item 7: a Reload app control exists, separate from the feed Refresh button')
if (reloadPresent) {
  await Promise.all([page.waitForLoadState('load'), reloadBtn.click()])
  await sleep(1200)
  assert(
    (await page.evaluate(() => window.__gateAlive)) === undefined,
    'item 7: Reload app really reloads the document (a marker set before the click is gone after it)',
  )
}

// --------------------------------------------------------------- desktop ----
// The fine-pointer path must be untouched: actions stay hover-revealed, and
// while they are hidden they must not swallow a click meant for the row.
const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const dpage = await desktop.newPage()
await otpLogin(dpage, `pwa-touch-desk-${stamp}@riverbed.test`)
for (const id of feedIds) await desktop.request.post(`${BASE}/api/subscriptions`, { data: { feed: id } })
await dpage.reload({ waitUntil: 'networkidle' })
await dpage.waitForSelector('[data-testid="unread-item"]', { timeout: 10000 })
// The eligible row is the first one the design does not already reveal, and a run
// with no eligible row aborts instead of measuring the wrong one (#119). Three
// states disqualify a row, and all three were observed here:
//
//   - a pinned in-row Undo (`[data-testid="undo"]`), which is River's auto-read
//     row: its cluster is opacity 1 with live buttons by design, and gate-mode
//     covers that branch;
//   - `:hover`. `otpLogin` ends in a real click on Sign in, which leaves the
//     mouse where it landed, and on the reader that point sits over a row. WHICH
//     row depends on layout, which is where the intermittency came from. Moving
//     the pointer away does not undo it in time either: the cluster carries
//     `transition-opacity`, so it still measured 1 straight after the move;
//   - `:focus-within`, the keyboard equivalent of the same reveal.
//
// Both measurements come from ONE evaluate on ONE row: auto-read can fire between
// two round trips and hand the second check a different row than the first.
//
// Hit-tested rather than clicked, deliberately. A real mouse click hovers the row
// on the way in, which REVEALS the cluster by design, so on a fine pointer the
// right edge is genuinely a button once you are over it. What must hold is that
// the cluster is not the hit-test target while it is still invisible.
const deskSample = await dpage.evaluate(() => {
  const row = [...document.querySelectorAll('[data-testid="unread-item"]')].find(
    (el) => !el.querySelector('[data-testid="undo"]') && !el.matches(':hover') && !el.matches(':focus-within'),
  )
  if (!row) return null
  const cluster = row.querySelector('[data-testid="mark-read"], [data-testid="mark-unread"]')?.parentElement
  if (!cluster) return { cluster: null }
  const style = getComputedStyle(cluster)
  const r = row.getBoundingClientRect()
  const el = document.elementFromPoint(Math.round(r.right - 30), Math.round(r.y + r.height / 2))
  return {
    cluster: { opacity: Number(style.opacity), pe: style.pointerEvents },
    hit: { insideRow: row.contains(el), insideHiddenCluster: el === cluster || cluster.contains(el) },
  }
})
precondition(deskSample, 'desktop: every unread row is just-marked, hovered or focused, so no row is eligible for the hover-reveal checks')
precondition(deskSample.cluster, 'desktop: the eligible unread row has no action cluster to measure')
assert(deskSample.cluster.opacity === 0, `desktop: row actions stay hidden until hover (opacity ${deskSample.cluster.opacity})`)
assert(deskSample.cluster.pe === 'none', 'desktop: while hidden the action cluster takes no pointer events, so the row underneath is clickable')
assert(
  deskSample.hit.insideRow && !deskSample.hit.insideHiddenCluster,
  `desktop: with no hover, the row's right edge hit-tests to the row and not to the invisible action cluster (${JSON.stringify(deskSample.hit)})`,
)

// ---- #81: and the fine-pointer cluster is still THERE on hover ------------
// This half was missing before #81 and the gate was weaker for it. Every
// desktop assertion above is about the cluster being ABSENT, so a build that
// removed the fine-pointer reveal too — the most likely way to overshoot #81 —
// would have passed this whole section while leaving a mouse user with no route
// to Mark read or Save at all. A mouse has no swipe, so the hover cluster is not
// a convenience there, it is the only pointer route.
//
// It doubles as the anti-vacuity control for the three `opacity === 0`
// assertions on the coarse-pointer page above. Those would all be satisfied by
// a cluster that can never be revealed by anything; this is the proof that the
// same element still reaches opacity 1 when it should.
const hoverRow = dpage
  .locator('[data-testid="unread-item"]')
  .filter({ hasNot: dpage.locator('[data-testid="undo"]') })
  .first()
await hoverRow.hover()
await sleep(400)
const hoverSample = await hoverRow.evaluate((row) => {
  const btn = row.querySelector('[data-testid="mark-read"], [data-testid="mark-unread"]')
  const cluster = btn?.parentElement
  if (!cluster || !btn) return null
  return {
    opacity: Number(getComputedStyle(cluster).opacity),
    buttonPe: getComputedStyle(btn).pointerEvents,
  }
})
precondition(hoverSample, 'desktop: the hovered row has no action cluster to measure')
assert(
  hoverSample.opacity === 1,
  `desktop (#81): on a fine pointer the cluster is still revealed BY HOVER, which is the only pointer route a mouse has (opacity ${hoverSample.opacity})`,
)
assert(
  hoverSample.buttonPe === 'auto',
  `desktop (#81): and its buttons take pointer events once revealed, so the reveal is not cosmetic (pointer-events ${hoverSample.buttonPe})`,
)

// ---- MOVED HERE FROM THE COARSE-POINTER CONTEXT BY #81 --------------------
// See the note at item 6b. A row action must still fire, and must NOT also open
// the article: the cluster's container stops propagation for exactly that
// reason, and that guard is untouched by #81. It could only ever be asserted
// where the cluster exists, which is now here alone.
const deskBeforeMark = await dpage.locator('[data-testid="unread-item"]').count()
const deskMarkRow = dpage
  .locator('[data-testid="unread-item"]')
  .filter({ hasNot: dpage.locator('[data-testid="undo"]') })
  .first()
await deskMarkRow.hover()
await sleep(300)
await deskMarkRow.locator('[data-testid="mark-read"]').click()
await sleep(900)
assert(
  (await dpage.locator('[data-testid="unread-item"]').count()) === deskBeforeMark - 1,
  `desktop (#81, moved from item 6b): the hover-revealed action buttons are pressable (${deskBeforeMark} rows before)`,
)
assert(
  (await dpage.locator('[data-testid="article-sheet"]').count()) === 0,
  'desktop (#81, moved from item 6b): pressing a row action does not also open the article',
)
// Measured on the REAL input, not on a synthesized element carrying a copy of
// the class string. The copy version could not fail: changing `fieldClass` to
// `text-base` — the exact regression it names — left it passing, because
// `text-[0.8rem]` is still emitted into the build by other call sites.
await dpage.keyboard.press('Escape')
await sleep(300)
await dpage.locator('[data-testid="unread-item"]').first().locator('[data-testid="save"]').evaluate((el) => el.click())
await dpage.waitForSelector('[data-testid="why-input"]')
const deskFont = await dpage.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-testid="why-input"]')).fontSize))
assert(deskFont < 16, `desktop: the compact field size is kept on a fine pointer (got ${deskFont}px on the real why-input)`)

await browser.close()
console.log(failures === 0 ? 'gate-pwa-touch: PASS' : `gate-pwa-touch: ${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
