// Reader v3 Phase 3 gate — swipe-to-page on the article sheet (AC 16).
//   - a horizontal swipe past the threshold pages the sheet (left=next, right=prev);
//   - a vertical gesture does NOT page (no scroll hijack);
//   - an atEnd swipe is a no-op; reader-v4 item 4: a swipe from Recently Read
//     DOES page now (RR is pageable through the history list).
// Uses CDP Input.dispatchTouchEvent (touchStart -> touchMove -> touchEnd) so the
// released touch's changedTouches carries the end position the handler reads.
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = { email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test', password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1' }

let failures = 0
const assert = (cond, m) => { if (cond) console.log(`ok: ${m}`); else { failures += 1; console.error(`FAIL: ${m}`) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, json: await res.json().catch(() => null) }
}
const adminLogin = async (c) => (await api('POST', '/users/login', { body: c })).json?.token ?? null
let adminToken = await adminLogin(ADMIN)
if (!adminToken) { const f = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } }); adminToken = f.json?.token ?? (await adminLogin(ADMIN)) }
if (!adminToken) { console.error('gate-sheet-swipe: cannot bootstrap admin'); process.exit(1) }

const { MongoClient } = await import('mongodb')
const cl = new MongoClient(MONGO); await cl.connect(); await cl.db().collection('rateLimit').deleteMany({}); await cl.db().collection('authOtpCounters').deleteMany({}); await cl.close()

const stamp = Date.now()
const feed = (await api('POST', '/feeds', { token: adminToken, body: { canonicalUrl: `sw-${stamp}.invalid/f`, url: `https://sw-${stamp}.invalid/f`, title: 'Swipe Outlet' } })).json?.doc?.id
const ids = []
for (let i = 0; i < 5; i++) {
  const id = (await api('POST', '/items', { token: adminToken, body: { feed, guidHash: `sw-${stamp}-${i}`, title: `Swipe item ${i}`, url: `https://sw-${stamp}.invalid/${i}`, publishedAt: `2026-05-0${i + 1}T00:00:00.000Z` } })).json?.doc?.id
  await api('PATCH', `/items/${id}`, { token: adminToken, body: { extractionStatus: 'ok', extractedHtml: `<p>Body for swipe item ${i}.</p>`, extractedAt: new Date().toISOString() } })
  ids.push(id)
}
precondition(ids.every(Boolean), 'fixture feed + 5 extractable items created')

// ---------- The overflowing fixture (AC 10) ----------
// A SIXTH item whose body carries every offender AC 10 names: unconstrained
// embeds, an unbroken 96-character URL, a wide table and a long code line.
//
// ONE uncontained embed when this phase started, not two, and the REASON was
// recorded wrongly twice before anyone measured it. The `<video>` was never an
// offender, but `src/globals.css`'s scoped `[data-frontend] img, svg, video` cap
// is NOT what contained it and could not have been: the sheet portals to
// `document.body` (`adapter.ts`, `portalContainer: () => document.body`) while
// `data-frontend` is a div inside body, so the sheet renders outside that scope
// on every open. Measured in the live sheet: its `parentElement` is BODY, and
// `closest('[data-frontend]')` is null for all three embeds.
//
// What caps the video is Tailwind's UNSCOPED preflight, `img, video { max-width:
// 100% }`, isolated by appending fresh elements to `document.body` in the same
// page: a `video` and an `img` compute `max-width: 100%` there, while an
// `iframe` and an `object` compute `none`. So the `1200` in the pre-fix reading
// `offenders: div 1220/374, div 1200/334` came from the `<iframe>` alone, and the
// `<object>` below would have been a second offender had the fixture carried one
// then, since `object` is in the preflight's `display: block` list but not in its
// `max-width` rule.
//
// The video earns its place for a different reason: it is the only element type
// here that derives an aspect ratio, which is what assertion F pins apart from
// the iframe and the object.
//
// The sheet shows only the markup `src/lib/articleMarkup.ts` keeps, and it keeps a
// player only from a video host. So the two iframes and the object name one, and the
// browser context below answers for it.
//
// The date is read off the sort, not guessed, and then guarded mechanically by
// the three preconditions further down. UNREAD_SORT is `-publishedAt`, newest
// first, and the loop above seeds 05-01 to 05-05 and marks items 3 and 4 read,
// so the plain unread rows are 05-03, 05-02, 05-01. `2026-05-01T12:00:00.000Z`
// puts this item at INDEX 2, which is the only free slot: index 0 is what
// `openFromList()` opens, index 1 is what the plain pair pages onto and therefore
// swipes back FROM, and the LAST row is what the at-end case opens. Index 1 is
// refused for a measured reason and not a stylistic one: from there the plain
// pair's return swipe is yielded by the very defect this fixture carries.
//
// The body's ORDER is load-bearing: the ordinary paragraph is FIRST so there is
// one swipe origin in this article that is not inside an offender or inside a
// contained scroll box. Every other element here is one or the other.
// A REAL URL, taken verbatim from #98's own reproduction (96 characters). Its
// length and its separator count are asserted below, so a later edit cannot quietly
// shorten it into the column and call #98 covered.
//
// ⚠ CHROMIUM CONTAINS THIS URL AT EVERY WRAP VALUE, so nothing here can red on
// #98's own symptom. Measured at a 334px column, at this font size: this URL lays
// out in 3 line boxes with a widest line of 330, and a same-length run of 95
// identical letters lays out in 3 line boxes with a widest line of 332.
// `overflow-wrap: anywhere` gives this URL the same 3 lines and the same 330, so
// the separator shape is not the difference and Chromium contains both shapes. #98
// was reported on iOS Safari and does not reproduce in Chromium at any wrap value;
// a WebKit gate was considered and refused.
const overflowUrl = 'https://preview.redd.it/generated_by_module/session_file/310519663578024149/XCloQMPbpTwkINFO.png'
// The embed dimensions are named once and read by both the fixture markup and the
// assertions, so the markup and the arithmetic cannot drift apart.
const IFRAME_SOURCE_WIDTH = 560
const IFRAME_SOURCE_HEIGHT = 315
const SQUARE_IFRAME_SIDE = 400
const PLAYER = 'https://www.youtube.com/embed/abc'
const overflowCode = '0123456789'.repeat(20)
const overflowCells = Array.from({ length: 20 }, (_, c) => `<td>cell ${c}</td>`).join('')
const overflowHtml = [
  '<p>This paragraph is ordinary prose, and it is deliberately long enough to fill several lines in a narrow reading column so that a swipe can start on it without landing inside any of the offenders below it.</p>',
  // ⚠ 560x315 IS A REAL YOUTUBE EMBED, AND THE NUMBERS ARE THE ASSERTION. It is
  // what YouTube's own copy-embed markup emits and it is the case #97 was reported
  // on. At a 334px column the width cap alone renders it 334x315: the right width
  // and a ratio of 1.06 against the source's 1.78, which is the letterbox #97
  // names. A wider, shorter box such as 1200x180 cannot express that, because
  // 180px of declared height survives a width cap looking correct.
  `<iframe src="${PLAYER}" width="${IFRAME_SOURCE_WIDTH}" height="${IFRAME_SOURCE_HEIGHT}" title="Wide embed"></iframe>`,
  // A SECOND iframe whose declared ratio is NOT 16/9, which is what makes assertion
  // G's rule distinguishable. The prose class hardcodes `aspect-video`, so this
  // square box renders at 16/9 and is letterboxed by the ratio rather than kept
  // square. With only the 16/9 fixture above, "keeps its source ratio" and "forces
  // 16/9 on every iframe" produce the same reading and G cannot tell them apart.
  `<iframe src="${PLAYER}" width="${SQUARE_IFRAME_SIDE}" height="${SQUARE_IFRAME_SIDE}" title="Square embed"></iframe>`,
  `<object data="${PLAYER}" width="1200" height="180"></object>`,
  '<video width="1200" height="180"></video>',
  // The `svg` earns its place by being FALSIFIABLE, which is the whole reason #97's
  // fifth element is in the fixture and `embed` is not. Remove `[&_svg]:max-w-full`
  // and this element reads 1200 against a 334px column, so assertion C reds by name
  // with its numbers. An `<embed>` with no resource lays out at 0x0 under every
  // variant, so it can never do that.
  '<svg width="1200" height="180" viewBox="0 0 1200 180"></svg>',
  `<p>${overflowUrl}</p>`,
  `<table><tbody><tr>${overflowCells}</tr></tbody></table>`,
  `<pre><code>${overflowCode}</code></pre>`,
].join('')
const overflowId = (await api('POST', '/items', { token: adminToken, body: { feed, guidHash: `sw-${stamp}-of`, title: 'Swipe item overflowing', url: `https://sw-${stamp}.invalid/of`, publishedAt: '2026-05-01T12:00:00.000Z' } })).json?.doc?.id
await api('PATCH', `/items/${overflowId}`, { token: adminToken, body: { extractionStatus: 'ok', extractedHtml: overflowHtml, extractedAt: new Date().toISOString() } })
// Bootstrap failure, not an assertion: a null id here would make the placement
// preconditions below pass vacuously against every row.
if (!overflowId) { console.error('gate-sheet-swipe: cannot create the overflowing fixture item'); process.exit(1) }

// ---------- The bare-URL-TITLE fixture (#98) ----------
// #98's second acceptance case is a HEADLINE that is a bare URL, measured against
// the `article-view` wrapper. ARTICLE_TITLE_CLASS is the element under test and its
// own docblock records a real 469px overflow from exactly this content, so the title
// path needs its own fixture: the overflowing item's title is ordinary text and
// carries the URL in its body instead.
//
// Placed as the OLDEST unread row on purpose, because UNREAD_SORT is `-publishedAt`
// and a date before every other fixture item puts this one at the END of the list.
// That leaves the index arithmetic the AC 11 block depends on untouched: index 0 is
// still what `openFromList()` opens, index 1 is still what the plain pair returns
// from, and the overflowing item is still index 2. The at-end close case reads
// `.last()` rather than a fixed index, so it retargets onto this item, and an
// ordinary body keeps it an ordinary subject for that gesture.
const titleUrl = 'https://preview.redd.it/generated_by_module/session_file/310519663578024149/XCloQMPbpTwkTITLE.png'
const titleItemId = (await api('POST', '/items', { token: adminToken, body: { feed, guidHash: `sw-${stamp}-title`, title: titleUrl, url: `https://sw-${stamp}.invalid/title`, publishedAt: '2026-04-30T00:00:00.000Z' } })).json?.doc?.id
await api('PATCH', `/items/${titleItemId}`, { token: adminToken, body: { extractionStatus: 'ok', extractedHtml: '<p>An ordinary body, so the only thing this fixture stresses is its headline.</p>', extractedAt: new Date().toISOString() } })
if (!titleItemId) { console.error('gate-sheet-swipe: cannot create the bare-URL-title fixture item'); process.exit(1) }

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email); await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 12 && !otp; i++) { const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json()); otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]; if (!otp) await sleep(400) }
  await page.fill('input[inputmode="numeric"]', otp); await page.click('button:text-is("Sign in")'); await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const email = `sw-${stamp}@riverbed.test`
const browser = await chromium.launch({ headless: true })
// ⚠ THE SPEC AND ALL THREE TICKETS SAY 390px, AND THIS GATE DRIVES 375px. The
// contradiction is recorded rather than worked around: 375 is NARROWER, so it is the
// stricter test of every containment rule #96, #97 and #98 add, and widening it to
// 390 would move every touch coordinate in this file. Every pixel figure in the
// assertion messages below is therefore 375's, not 390's.
const VIEWPORT_WIDTH = 375
const ctx = await browser.newContext({ viewport: { width: VIEWPORT_WIDTH, height: 700 }, hasTouch: true, isMobile: true })
await ctx.route(PLAYER, (route) => route.fulfill({ contentType: 'text/html', body: 'a player' }))
const page = await ctx.newPage()
await otpLogin(page, email)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
// Triage so opening/paging never auto-marks read (keeps the list length stable).
const userId = (await ctx.request.get(`${BASE}/api/users/me`).then((r) => r.json()))?.user?.id
await api('PATCH', `/users/${userId}`, { token: adminToken, body: { defaultMode: 'triage' } })
// Mark 2 read: leaves 3 unread (ids 0,1,2) for the paging tests and gives
// Recently Read 2 items (reader-v4 item 4: a RR swipe pages the history list).
await ctx.request.post(`${BASE}/app-items/mark`, { data: { itemId: ids[3], action: 'read' } })
await ctx.request.post(`${BASE}/app-items/mark`, { data: { itemId: ids[4], action: 'read' } })

const cdp = await ctx.newCDPSession(page)
const swipe = async (startX, endX, startY, endY) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y: startY }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: endX, y: endY }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(500)
}
// Returns null when the sheet is GONE, instead of blocking for Playwright's
// default 30s and then throwing. A closed sheet is a legitimate answer here (the
// at-end cases close it on purpose) and under a mutation it is THE answer, so the
// old form killed the run with an uncaught TimeoutError before its failure
// summary printed and before `browser.close()` ran, leaking a chromium and
// reading like an environment fault rather than like the assertion doing its job.
// A null simply loses the comparison and is reported as a named FAIL.
//
// The `count()` check is what makes it fast: it does not wait. The bounded
// `getAttribute` only covers the race where the sheet unmounts between the two
// calls. Nothing here touches the assertions that legitimately expect the sheet
// hidden; those use `waitFor({ state: 'hidden' })` and are untouched.
const sheetItemId = async () => {
  const sheet = page.locator('[data-testid="article-sheet"]')
  if (!(await sheet.count())) return null
  return sheet.getAttribute('data-item-id', { timeout: 2000 }).catch(() => null)
}
const dismiss = async () => { const n = page.locator('[data-testid="passkey-prompt"] button:text-is("Not now")'); if (await n.count()) { await n.click(); await sleep(250) } }
const openFromList = async () => {
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await dismiss()
  await page.waitForSelector('[data-testid="unread-item"]', { timeout: 12000 })
  await page.locator('[data-testid="unread-item"]').first().click()
  await page.waitForSelector('[data-testid="article-sheet"]'); await sleep(400)
}
// Opens a KNOWN row, by id rather than by position: the overflowing fixture's
// place in the list is checked, never assumed, and a sort change must not
// silently retarget these assertions at some other article.
const openRowById = async (id) => {
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await dismiss()
  await page.waitForSelector('[data-testid="unread-item"]', { timeout: 12000 })
  await page.locator(`[data-testid="unread-item"][data-item-id="${id}"]`).click()
  await page.waitForSelector('[data-testid="article-sheet"]'); await sleep(400)
}

// ---------- AC 10: the article sheet contains its own body ----------
// Placement first, and asserted rather than reasoned, at every index a
// pre-existing gesture touches. `openFromList()` clicks `.first()`, so if the
// overflowing fixture were the first row it would silently become the subject of
// the plain-item `(16)` assertions below. The SECOND row matters just as much
// and is easy to miss: the plain pair is two swipes, and the return swipe fires
// from whatever the first one landed on. And if the fixture were the LAST row, a
// forward swipe on it would close the sheet by design rather than page.
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await dismiss()
await page.waitForSelector('[data-testid="unread-item"]', { timeout: 12000 })
const unreadRows = page.locator('[data-testid="unread-item"]')
precondition(
  (await unreadRows.first().getAttribute('data-item-id')) !== overflowId,
  '(AC 11) the plain-item paging assertions still open a PLAIN item, not the overflowing one',
)
precondition(
  (await unreadRows.nth(1).getAttribute('data-item-id')) !== overflowId,
  '(AC 11) the overflowing item is not the SECOND unread row either, so the plain pair RETURNS from a plain article',
)
precondition(
  (await unreadRows.last().getAttribute('data-item-id')) !== overflowId,
  '(AC 11) the overflowing item is not the LAST unread row, so a forward swipe on it must page rather than close',
)

// ---------- #98: a bare-URL HEADLINE does not widen the article view ----------
// Its own sheet, opened by id, and it runs BEFORE the overflowing article so the
// AC 10 and AC 11 blocks below keep the single open sheet they share.
//
// The element is NAMED, and it is `article-view` because that is the wrapper #98's
// acceptance criterion cites. Measuring `document.body` is what produced a previous
// all-clear on a real overflow, so it is not read here.
//
// Falsifiable, and checked by measurement: forcing `overflow-wrap: normal` back onto
// this headline makes `article-view` report a scrollWidth of 1839 against a
// clientWidth of 374, so the oracle sees the overflow this ticket removes.
await openRowById(titleItemId)
const titleHeadline = page.locator('[data-testid="article-sheet"] h1').first()
precondition(
  (await titleHeadline.innerText()).includes(titleUrl),
  `(#98) the bare-URL headline rendered as this article's title (${titleUrl.length} characters, no space in it)`,
)
const [titleViewSw, titleViewCw] = await page
  .locator('[data-testid="article-sheet"] [data-testid="article-view"]')
  .evaluate((el) => [el.scrollWidth, el.clientWidth])
assert(
  titleViewSw === titleViewCw,
  `(#98) a bare-URL headline does not widen the article view wrapper (article-view scrollWidth ${titleViewSw}, clientWidth ${titleViewCw} at a ${VIEWPORT_WIDTH}px viewport)`,
)

// Every locator below is scoped to the sheet: the list row and the sheet render
// some of the same testids, and an unscoped locator resolves to both without
// throwing.
await openRowById(overflowId)
const sheetPanel = page.locator('[data-testid="article-sheet"]')
const sheetContent = sheetPanel.locator('[data-testid="article-content"]')
// A. Fixture integrity, and the count word, the enumeration and the predicate all
// have to agree. This said "four offenders" while listing five readings, and it
// stopped counting the `<object>` the moment one was added, which is the exact
// message-overstates-predicate shape in the one assertion whose whole job is to
// notice a fixture element going missing. Seven readings, seven named, seven asserted.
// "Elements the AC 10 assertions read" rather than "offenders", because only the
// iframe, the object and the `svg` overflow without their own rule: the video is
// capped by the unscoped preflight, the URL wraps under `wrap-anywhere`, and the
// table and the `pre` are contained on purpose and belong to D and E.
//
// TWO iframes, not one: assertion G reads a 16/9 embed and a square one, and it can
// only tell the hardcoded ratio from a per-element one while both are present.
const acIframes = await sheetContent.locator('iframe').count()
const acObjects = await sheetContent.locator('object').count()
const acVideos = await sheetContent.locator('video').count()
const acSvgs = await sheetContent.locator('svg').count()
const acTables = await sheetContent.locator('table').count()
const acPres = await sheetContent.locator('pre').count()
const acUrls = (await sheetContent.innerText()).includes(overflowUrl) ? 1 : 0
precondition(
  acIframes === 2 && acObjects === 1 && acVideos === 1 && acSvgs === 1 && acTables === 1 && acPres === 1 && acUrls === 1,
  `(AC 10) the overflowing fixture rendered all eight elements the AC 10 assertions read, two of them iframes (iframe ${acIframes} of 2, object ${acObjects}, video ${acVideos}, svg ${acSvgs}, table ${acTables}, pre ${acPres}, url ${acUrls})`,
)
// The URL's SHAPE is what #98 turns on, so the fixture's shape is guarded and not
// merely its presence. Length keeps it wider than the column; the separator count
// keeps it a real URL rather than a run of identical letters, which is the easy case
// and passes while the phone is broken.
precondition(
  overflowUrl.length >= 90 && (overflowUrl.match(/[/_]/g) || []).length >= 6,
  `(#98) the URL fixture keeps the real shape: ${overflowUrl.length} characters and ${(overflowUrl.match(/[/_]/g) || []).length} soft break opportunities`,
)

// B. The panel IS the scroll container (its className carries `overflow-y-auto`
// and, since phase 3 step 2, `overflow-x-hidden`), so this is the sheet's own
// horizontal overflow, read as `scrollWidth`. Nothing the panel does to its own
// `overflow` can green this number. A probe of a 1200px child in a 300px box
// reported `scrollWidth` 1200 against `clientWidth` 300 under every overflow
// value tried; and on THIS element an `overflow-x: clip` would not even BE clip,
// since a `clip` beside an axis that is neither `clip` nor `visible` computes to
// `hidden`, and the panel's other axis is `auto`. Both measured in the same
// headless Chromium these gates run in. MDN's prose contradicts the second one
// while its own formal-definition line agrees with it, so re-run the probe
// rather than adjudicating two documents.
const [panelSw, panelCw] = await sheetPanel.evaluate((el) => [el.scrollWidth, el.clientWidth])
assert(
  panelSw === panelCw,
  `(AC 10) the sheet panel does not overflow horizontally (scrollWidth ${panelSw}, clientWidth ${panelCw})`,
)

// C. `scrollWidth`, never getBoundingClientRect(): a border-box reading reports
// an element's own layout box, which no ancestor's `overflow` changes, so the
// wide table's <tr> and the <pre>'s <code> would read red forever while the
// unbroken URL (a block <p> keeps its containing block's width) would never read
// red at all. `scrollWidth` is also the quantity the sheet's own yield walk in
// ReaderArticleSheet's onTouchEnd reads, which is what ties this to AC 11.
//
// `article-view` and `article-content` are measured UNCONDITIONALLY, outside the
// scroll-box exclusion: they are the two elements the yield walk actually hits,
// and without the exception an `overflow` rule added at the prose root would
// exempt itself from its own check. Everything below `article-content` is
// skipped if it is a scroll box (D and E own those) or sits inside one, because
// a box that is allowed to scroll is allowed to hold content wider than itself.
const overflowOffenders = await page.evaluate(() => {
  const sheet = document.querySelector('[data-testid="article-sheet"]')
  const out = []
  const record = (el) => {
    if (el && el.scrollWidth > el.clientWidth + 1) out.push(`${el.tagName.toLowerCase()} ${el.scrollWidth}/${el.clientWidth}`)
  }
  const view = sheet?.querySelector('[data-testid="article-view"]')
  const content = sheet?.querySelector('[data-testid="article-content"]')
  record(view)
  record(content)
  // "Contained SCROLL box" literally: `auto` or `scroll`, not merely "not
  // visible". Exempting `hidden` and `clip` too would let a future wrapper `div`
  // or `figure` carrying `overflow-x: hidden` inside `article-content` hide
  // unreachable content from C by ancestry, and D and E only cover `table` and
  // `pre`. Reachability is the whole point of the rule, and a hidden box is not
  // reachable.
  const isScrollBox = (el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX)
  const walk = (el, insideScrollBox) => {
    for (const child of el.children) {
      const box = isScrollBox(child)
      if (!insideScrollBox && !box) record(child)
      walk(child, insideScrollBox || box)
    }
  }
  if (content) walk(content, false)
  return out
})
assert(
  overflowOffenders.length === 0,
  `(AC 10) nothing in the article body reports horizontal overflow except its own contained scroll boxes (offenders: ${overflowOffenders.join(', ') || 'none'})`,
)

// D and E need BOTH halves, and which half does what was MEASURED rather than
// reasoned, because an earlier version of this comment had it exactly backwards.
// A probe of a 1200px child in a 300px box reported `scrollWidth` 1200 against
// `clientWidth` 300 under `visible`, `hidden`, `clip` and `auto` alike. So
// `scrollWidth` reports the content extent whatever `overflow` says, and it tells
// none of the four apart. It does NOT catch `clip`, which is what the old comment
// claimed.
//
// The computed `overflow-x` half is therefore the ONLY half that can reject a
// clipped or hidden box, which it does by demanding `auto` or `scroll`. Note that
// a `clip` beside an axis that is neither `clip` nor `visible` computes to
// `hidden`; on these elements `overflow-y` is `visible`, so a `clip` here stays
// `clip`. Either way it is not `auto` or `scroll` and the half rejects it.
//
// **Why clipping is banned, now that the `scrollWidth` story is gone: it is
// reachability.** In the same probe, the box that genuinely computed to `clip`
// was the only one that refused `scrollLeft = 500` and stayed at 0. A `hidden`
// box keeps its scrolling box and is still scrollable programmatically and by
// touch; a `clip` box has none, so its overflow cannot be reached by any means.
// That is the honest reason the `pre` and `table` rules scroll rather than clip.
//
// The `scrollWidth` half is not redundant either. It is what catches a box with
// nothing left to scroll, which would satisfy the style half vacuously: wrapping
// the code block instead of scrolling it collapses its `scrollWidth` onto its
// `clientWidth`, measured 1920 to 200 on a wrap probe of the same shape.
const measureBox = (loc) => loc.evaluate((el) => [el.scrollWidth, el.clientWidth, getComputedStyle(el).overflowX])
const [tableSw, tableCw, tableOx] = await measureBox(sheetContent.locator('table'))
assert(
  tableSw > tableCw && (tableOx === 'auto' || tableOx === 'scroll'),
  `(AC 10) the wide table still scrolls inside its own box (scrollWidth ${tableSw} > clientWidth ${tableCw}, overflow-x ${tableOx})`,
)
const [preSw, preCw, preOx] = await measureBox(sheetContent.locator('pre'))
assert(
  preSw > preCw && (preOx === 'auto' || preOx === 'scroll'),
  `(AC 10) the wide code block still scrolls inside its own box (scrollWidth ${preSw} > clientWidth ${preCw}, overflow-x ${preOx})`,
)

// F. HEIGHT, which nothing else in this file reads, and that gap shipped a real
// regression: the embed rules originally carried `h-auto`, and the four width
// assertions above stayed green through it because the width cap is a separate
// rule. Only `img` and `video` derive an `aspect-ratio` from their `width` and
// `height` content attributes. `iframe`, `object` and `embed` compute
// `aspect-ratio: auto` whatever those attributes say, so `height: auto` falls
// back to the default replaced-element height of 150px and throws the author's
// declared height away: a 1200x180 embed renders 334x150, and an ordinary
// YouTube embed renders 334x150 instead of 334x315.
//
// So the two BEHAVIOURS are pinned apart, across all three element types the
// fixture can exercise. The `iframe` and the `object` must each keep their
// declared 180 exactly, since nothing scales them. The `video` must scale to its
// declared ratio at its rendered width, about 50 at 334, and must NOT sit at 180,
// which would mean it had been stretched.
//
// `object` is asserted, not excused. An earlier version of this comment claimed
// the fixture had none and that it could not be exercised; both were wrong, and
// the gap was real: `object` is in the preflight's `display: block` list but NOT
// in its `img, video { max-width: 100% }` rule, so an uncapped one is 1200px wide
// exactly as the iframe was, and an `[&_object]:h-auto` renders it 334x150. That
// is the same regression that shipped for `iframe`, on an element type no
// assertion and no mutation touched.
//
// `embed` genuinely cannot be exercised here: an `<embed>` with no resource lays
// out at 0x0 under every variant, including with no rule at all, so it would
// measure the same whether the rule existed or not. It rides the same selector
// shape as the two that ARE measured.
//
// The tolerance is on the SCALED value only, and it exists because that number is
// derived from a computed column width rather than declared: 334 / 1200 * 180 is
// 50.1, and any rounding in the layout moves it by a pixel. The declared 180s are
// scaled by nothing and are compared exactly.
//
// `videoH !== 180` is a separate term from the derived comparison, so the message
// is true of the predicate rather than of a sibling assertion. Without it, a
// build that lost the WIDTH cap would read `videoW` 1200 and `videoExpectedH` 180
// against a `videoH` of 180, and F would print "never the declared 180" while
// passing on exactly that. C would red first today, but this phase has rejected
// sibling rescue as a reason to leave a predicate weaker than its message.
//
// The reads are bounded and fall back to an impossible box, for the same reason
// the AC 11 block below is bounded: a missing element must red F by name, with
// its numbers, rather than throw an uncaught TimeoutError 30 seconds later and
// kill the run before its summary.
const renderedBox = (loc) =>
  loc
    .evaluate((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] }, undefined, { timeout: 4000 })
    .catch(() => [-1, -1])
const [objectW, objectH] = await renderedBox(sheetContent.locator('object'))
const [videoW, videoH] = await renderedBox(sheetContent.locator('video'))
// The column the embed has to fit, read from the element rather than derived from
// the viewport: `article-content` carries the padding and the max-width that decide
// it, and #97 asserts against the iframe's own container and not against the sheet.
const [contentWidth] = await renderedBox(sheetContent)
const videoExpectedH = Math.round((videoW * 180) / 1200)
// `object` carries the h-auto regression alone, and it is the honest carrier: it is
// capped by no preflight rule, it derives no aspect ratio, and an
// `[&_object]:h-auto` renders it 150px tall, which is the 150 this term rejects. The
// iframe belongs to G, which asserts its RATIO, because the two claims cannot both
// hold of one element: keeping a declared 315 at a 334px column IS the letterbox #97
// reports.
assert(
  objectH === 180 && videoH !== 180 && Math.abs(videoH - videoExpectedH) <= 2,
  `(AC 10) the embed that derives no ratio keeps its declared height, and only the ratio-deriving one scales (object ${objectW}x${objectH}, 150 would be the h-auto regression; video ${videoW}x${videoH}, expected about ${videoExpectedH} and never the declared 180)`,
)

// G (#97). EVERY iframe fits the column AND renders at 16/9, whatever ratio it
// declares. The second half is narrower than "keeps its source ratio", and it is the
// rule the code actually keeps: CSS cannot read an iframe's `width` and `height`
// attributes into `aspect-ratio`, so `[&_iframe]:aspect-video` hardcodes 16/9 on
// purpose, and a non-16/9 embed is letterboxed by it. That trade is accepted for #97
// because 16/9 is what YouTube's and Vimeo's copy-embed markup emits.
//
// BOTH fixture iframes are read, and the SQUARE one is what makes the rule visible:
// a 400x400 box renders at 16/9 rather than square, so this assertion can tell the
// hardcode apart from a ratio derived per element. The 560x315 one cannot, because
// it is itself 16/9 and satisfies either reading.
//
// The width cap alone satisfies the first half and fails the second, which is the
// mutation this pins: with `[&_iframe]:max-w-full` as the only iframe rule the
// 560x315 fixture reads 334x315 and a ratio of 1.06, and G reds. With
// `aspect-video h-auto` beside it the same fixture reads 334x188 and a ratio of
// 1.78. A bare `h-auto` reads 334x150, which is the regression F's comment measures.
//
// The tolerance is on the ratio, never on the height, because the height is derived
// from a computed column width that rounding moves by a pixel. 0.05 is about three
// pixels of height at this column.
const RENDERED_IFRAME_RATIO = 16 / 9
const ratioOf = (w, h) => (h > 0 ? w / h : -1)
const [wideIframeW, wideIframeH] = await renderedBox(sheetContent.locator('iframe').first())
const [squareIframeW, squareIframeH] = await renderedBox(sheetContent.locator('iframe').nth(1))
const wideIframeRatio = ratioOf(wideIframeW, wideIframeH)
const squareIframeRatio = ratioOf(squareIframeW, squareIframeH)
assert(
  wideIframeW <= contentWidth &&
    squareIframeW <= contentWidth &&
    Math.abs(wideIframeRatio - RENDERED_IFRAME_RATIO) <= 0.05 &&
    Math.abs(squareIframeRatio - RENDERED_IFRAME_RATIO) <= 0.05,
  `(#97) every iframe fits the column and renders at 16/9 whatever it declares (${IFRAME_SOURCE_WIDTH}x${IFRAME_SOURCE_HEIGHT} declared renders ${wideIframeW}x${wideIframeH}, ratio ${wideIframeRatio.toFixed(2)}; ${SQUARE_IFRAME_SIDE}x${SQUARE_IFRAME_SIDE} declared renders ${squareIframeW}x${squareIframeH}, ratio ${squareIframeRatio.toFixed(2)}; column ${contentWidth}px, target ratio ${RENDERED_IFRAME_RATIO.toFixed(2)}, ${IFRAME_SOURCE_HEIGHT} tall is the letterbox and 150 tall is the h-auto regression)`,
)

// K (#98). Ordinary prose still wraps at WORD boundaries and no word is broken
// mid-word. `wrap-anywhere` breaks a word only where it genuinely cannot fit a line,
// so containing the bare URL must not start chopping ordinary text, and that is the
// half of #98 no width measurement can see: a paragraph that breaks every word at
// the column edge has a scrollWidth equal to its clientWidth and reads as correct.
//
// The oracle is a Range over each word of the fixture's first paragraph. A word laid
// out on one line reports exactly one non-empty client rect, and a word split across
// two lines reports two. Falsifiable, and checked rather than assumed: an inline
// `word-break: break-all` on that paragraph in the fixture markup makes several
// words report 2 rects, and this assertion reds naming them.
const splitWords = await sheetContent.locator('p').first().evaluate((paragraph) => {
  const out = []
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const match of node.data.matchAll(/\S+/g)) {
      const range = document.createRange()
      range.setStart(node, match.index)
      range.setEnd(node, match.index + match[0].length)
      // Zero-width rects are dropped: a Range that ends exactly at a line break can
      // report an empty rect on the following line, which is not a split word.
      const rects = [...range.getClientRects()].filter((r) => r.width > 0.5)
      if (rects.length > 1) out.push(`${match[0]} (${rects.length} rects)`)
    }
  }
  return out
})
assert(
  splitWords.length === 0,
  `(#98) ordinary prose wraps at word boundaries and breaks no word mid-word (split words: ${splitWords.join(', ') || 'none'})`,
)

// I (#96). The TOOLBAR, which no assertion here has ever read. B proves the panel
// reports no horizontal overflow, and that is not the same claim: the toolbar is
// `position: sticky` with `top-0` only, so it is pinned on the vertical axis and
// pans with the content on the horizontal one. That is #96's actual symptom, the
// Back control and the "N of M" counter leaving the left edge, and B would stay
// green through it if the panel ever did acquire a scrollable x-axis.
//
// The assertion FORCES the pan rather than waiting for one. `scrollLeft = 500` is
// written to the panel and read back: a `hidden` box keeps its scrolling box and
// still scrolls programmatically, so if the panel has content wider than itself the
// write lands and the toolbar moves. Then the Back control's own left edge is
// measured against the viewport.
//
// Both terms are asserted, so neither half can carry the other. `landed === 0` is
// the containment claim, and the rect is the consequence a reader can see. Without
// the second term this passes on a panel that pans but happens to be at 0; without
// the first it passes on a toolbar that is merely wide enough to survive 500px.
await sheetPanel.evaluate((el) => { el.scrollLeft = 500 })
const toolbar = await sheetPanel.evaluate((panel) => {
  const back = panel.querySelector('[data-testid="close-article"]')
  const r = back?.getBoundingClientRect()
  return { landed: panel.scrollLeft, left: r ? Math.round(r.left) : -9999, right: r ? Math.round(r.right) : -9999 }
})
assert(
  toolbar.landed === 0 && toolbar.left >= 0 && toolbar.right <= VIEWPORT_WIDTH,
  `(#96) the sheet refuses a horizontal pan and the toolbar's Back control stays in the viewport (panel scrollLeft landed at ${toolbar.landed} after a 500 write, Back at ${toolbar.left}..${toolbar.right} of 0..${VIEWPORT_WIDTH})`,
)
await sheetPanel.evaluate((el) => { el.scrollLeft = 0 })

// ---------- AC 11: the GESTURE on the overflowing article ----------
// Still on the item the AC 10 block opened, and the order below is load-bearing.
// J runs first and shows that a swipe on THIS article can still be a no-op, so H
// passing afterwards is not "any swipe here pages"; running H first would also
// page away and force a re-open.
//
// BOTH origins are computed from the DOM. Every other horizontal swipe in this
// file passes the same fixed `(300, 350) -> (60, 350)`, and reusing it here is
// the defect this section exists to avoid: `changedTouches[0].target` is pinned
// to the element under the TOUCHSTART point, so the sheet's yield walk is keyed
// to where the gesture STARTS. On a tall article a fixed origin lands wherever
// the fixture's height happens to put it, which reads as a containment bug when
// containment is correct, or passes without the gesture ever meeting the
// offenders.
// A null box means the element is gone, which happens when something upstream
// closed the sheet. It becomes an off-screen point so the NAMED precondition
// below reports it, rather than a TypeError killing the run before its summary.
// Same rule as `sheetItemId` returning null: report, never crash.
const originOf = (box) => (box ? [Math.round(box.x + box.width - 10), Math.round(box.y + box.height / 2)] : [-1, -1])
const hitsWithin = (x, y, selector) =>
  page.evaluate(
    ([px, py, sel]) => {
      const el = document.elementFromPoint(px, py)
      const target = document.querySelector(`[data-testid="article-sheet"] [data-testid="article-content"] ${sel}`)
      return Boolean(el && target && (el === target || target.contains(el)))
    },
    [x, y, selector],
  )

// J. The wide code block still owns its own horizontal gesture: a swipe that
// starts inside it drags the code, and does not page the sheet out from under
// the hand that is dragging.
//
// It does NOT notice clipping, and an earlier version of this comment claimed it
// did. Both `hidden` and `clip` preserve `scrollWidth`, so the yield walk's
// `scrollWidth > clientWidth + 1` still fires and J stays green under either,
// which was measured under both. Clipping is E's computed-`overflow-x` half to
// catch, never J's.
//
// What DOES falsify J is wrap instead of scroll: adding
// `[&_pre]:whitespace-pre-wrap [&_pre]:break-all` to ARTICLE_PROSE_CLASS leaves
// the block with no horizontal overflow at all, so the walk finds nothing to
// yield to and the sheet pages. That is J's known red, and it reds E's
// `scrollWidth` half in the same run. J's other job is to be H's control: it
// shows that a swipe on THIS article can be a no-op, so H paging afterwards is
// not "any swipe here pages".
const preBlock = sheetContent.locator('pre')
// Bounded, and failures fall through to the precondition instead of throwing:
// the default 30s wait on a vanished element ends in an uncaught TimeoutError,
// which is the crash-instead-of-red shape this file has already been bitten by.
await preBlock.scrollIntoViewIfNeeded({ timeout: 4000 }).catch(() => {})
await sleep(250)
const [jx, jy] = originOf(await preBlock.boundingBox({ timeout: 4000 }).catch(() => null))
assert(await hitsWithin(jx, jy, 'pre'), '(AC 11) the swipe origin is INSIDE the wide code block')
const beforeJ = await sheetItemId()
await swipe(jx, jx - 240, jy, jy)
assert(
  Boolean(beforeJ) && (await sheetItemId()) === beforeJ,
  '(AC 11) a swipe that STARTS inside the wide code block does not page; the box keeps its own gesture',
)

// H. Reset the panel's scroll and RE-MEASURE. Touch coordinates are viewport
// coordinates, so the box read before J scrolled the panel is stale and reusing
// it would put the origin somewhere nobody chose.
await sheetPanel.evaluate((el) => { el.scrollTop = 0 }, undefined, { timeout: 4000 }).catch(() => {})
await sleep(250)
// The SUBJECT, asserted before the gesture rather than assumed from J being a
// no-op. If anything above has paged the sheet away, H would otherwise measure a
// different article, swipe it, and report a page that says nothing about the
// overflowing one: this printed a green under the wrap mutation, which reds J and
// therefore leaves the sheet somewhere else entirely.
const beforeH = await sheetItemId()
assert(
  beforeH === overflowId,
  '(AC 11) the sheet is LIVE and still on the OVERFLOWING article before the prose swipe',
)
// The FIRST paragraph, which is ordinary prose by construction: it is a block
// box, so a point inside its border box hit-tests to it whether or not a text
// line reaches that far.
const [hx, hy] = originOf(await sheetContent.locator('p').first().boundingBox({ timeout: 4000 }).catch(() => null))
assert(await hitsWithin(hx, hy, 'p'), '(AC 11) the swipe origin is on ordinary prose, not inside a contained scroll box')
await swipe(hx, hx - 240, hy, hy)
// BOTH ends of the transition. `sheetItemId()` is null for a closed sheet and
// null is not `beforeH`, so a CLOSE satisfied "pages to the NEXT article" until
// the `Boolean(afterH)` term landed. That is not hypothetical: widening the
// unread close boundary by one, `target >= items.length` to
// `target >= items.length - 1`, dead-ends this very article into a close, and
// all 28 assertions stayed green while the regression shipped.
const afterH = await sheetItemId()
assert(
  beforeH === overflowId && Boolean(afterH) && afterH !== beforeH,
  '(AC 11) a left swipe on the OVERFLOWING article pages to the NEXT article',
)

// ---------- AC 16: horizontal swipe pages ----------
await openFromList()
const first = await sheetItemId()
await swipe(300, 60, 350, 350) // swipe LEFT (dx=-240) -> next
const afterLeft = await sheetItemId()
// Every id comparison in this file carries a `Boolean(...)` term on the reading
// that could be null, because `sheetItemId()` answers null for a closed sheet.
// Without it a CLOSE satisfies a "pages to" claim, and a sheet that closed
// earlier satisfies a "stays on" claim, both silently. On a correct build these
// terms are always true, so none of them can red against one.
assert(Boolean(afterLeft) && afterLeft !== first, '(16) a left swipe pages to the NEXT article')
await swipe(60, 300, 350, 350) // swipe RIGHT (dx=+240) -> prev
assert(Boolean(first) && (await sheetItemId()) === first, '(16) a right swipe pages back to the PREVIOUS article')

// ---------- AC 16: a vertical gesture does NOT page (no scroll hijack) ----------
const beforeV = await sheetItemId()
await swipe(200, 200, 550, 150) // vertical (dy=-400, dx=0)
assert(Boolean(beforeV) && (await sheetItemId()) === beforeV, '(16) a vertical gesture does not page (scroll not hijacked)')

// ---------- AC 16, REVISED 2026-07-27: atEnd swipe closes back to the feed ----
// This asserted the opposite until today: "swiping past the last article is a
// no-op", which is what AC 16 originally specified. In use that reads as a
// broken swipe — the gesture that has moved you through the whole river simply
// stops responding, and the only way out is to find the close button (Nick,
// 2026-07-27). Forward past the end now closes the sheet.
//
// BACKWARDS past the first is still a no-op and is deliberately not changed:
// there is nothing behind it, and closing there would collide with the
// left-edge back gesture, which already means "close" and would then have two
// meanings in one zone.
// Open the last unread item, then swipe left once. This was two fixed swipes,
// which assumed exactly three unread items; the overflowing fixture makes four
// and the walk stopped one short. It is opened rather than walked, and a longer
// walk was rejected on purpose: the walk is SETUP for the at-end close, never the
// thing under test (forward paging is the plain pair's job, and paging across the
// overflowing article is AC 11's), and at any middle placement the walk has to
// cross the overflowing article, where every swipe is yielded until the panel has
// panned far enough sideways for the fixed origin to fall outside `article-view`.
// That eventually gets through and it is luck, which is no basis for the run that
// records this phase's before value. A direct open is deterministic on both sides
// of the fix and survives the next reseeding with no cap to tune.
//
// Compares against the LAST ROW of the list, not merely "something is open" —
// the weaker form passed for any open article and would have let a mis-opened run
// claim to have tested the at-end case.
const lastListedId = await page.locator('[data-testid="unread-item"]').last().getAttribute('data-item-id').catch(() => null)
await openRowById(lastListedId)
const atLast = await sheetItemId()
assert(
  Boolean(atLast) && atLast === lastListedId,
  `(16) opened the LAST unread article before swiping past it (sheet ${atLast}, last row ${lastListedId})`,
)
await swipe(300, 60, 350, 350) // past the end -> closes back to the feed
const closedAtEnd = await page
  .locator('[data-testid="article-sheet"]')
  .waitFor({ state: 'hidden', timeout: 4000 })
  .then(() => true)
  .catch(() => false)
// `Boolean(atLast)` is the start half of the transition: an already-hidden sheet
// is trivially hidden, so reading only `closedAtEnd` would call an earlier
// failure a success. Same rule as the Recently Read close further down.
assert(Boolean(atLast) && closedAtEnd, '(16, revised) swiping forward past the last article closes the sheet back to the feed')

// The boundary the comment above calls deliberate, now actually tested. Widening
// the close to `target < 0` as well survived every gate, so this was a claim in
// prose with nothing under it — the same defect class this batch's first review
// blocked on. A BACKWARD swipe at the FIRST article must leave the sheet open:
// closing there would collide with the left-edge back gesture, which already
// means close, giving one zone two meanings.
await openFromList()
const firstId = await sheetItemId()
assert(Boolean(firstId), 'precondition: the sheet is open on the FIRST article before swiping backwards')
// Starts well inboard of EDGE_SWIPE_ZONE_PX so it is a pager gesture, not the
// edge-back gesture (which is SUPPOSED to close and would mask the bug).
await swipe(200, 340, 350, 350)
const stillOpenAtStart = await page.locator('[data-testid="article-sheet"]').isVisible().catch(() => false)
assert(stillOpenAtStart, '(16) swiping BACKWARDS past the first article does NOT close the sheet')
assert(
  Boolean(firstId) && (await sheetItemId()) === firstId,
  '(16) and it stays on the same article rather than paging somewhere',
)

// ---------- AC 16 + reader-v4 item 4: a swipe from Recently Read DOES page ----------
// RR is pageable now (walks the history list), and this fixture has 2 read
// items, so a left swipe advances to the next history item.
// At 375px the sidebar is an off-canvas drawer, so reach Recently Read via the
// persisted-view mechanism (the reader restores riverbed:view on load).
await page.keyboard.press('Escape'); await sleep(300)
await page.addInitScript(() => window.localStorage.setItem('riverbed:view', 'history'))
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await dismiss()
await page.waitForSelector('[data-testid="history-item"]', { timeout: 12000 })
await page.locator('[data-testid="history-item"]').first().click()
await page.waitForSelector('[data-testid="article-sheet"]'); await sleep(400)
const rrItem = await sheetItemId()
// (AC 12) The backward boundary FIRST, because the forward case below ends with
// the sheet closed. Same inboard origin as the unread backward case, so this is
// a pager gesture and not the left-edge back gesture, which is SUPPOSED to close
// and would mask the bug. Not vacuous despite firing before the forward case:
// history holds exactly two items, so a subject that refuses to go backward AND
// pages forward is at index 0. It exists because widening the new close to the
// `targetH < 0` side is the natural mis-implementation, and that exact widening
// survived every gate on the unread side once already.
await swipe(200, 340, 350, 350)
const rrStillOpenAtStart = await page.locator('[data-testid="article-sheet"]').isVisible().catch(() => false)
assert(rrStillOpenAtStart, '(AC 12) a BACKWARD swipe at the first Recently Read item does not close the sheet')
assert(
  Boolean(rrItem) && (await sheetItemId()) === rrItem,
  '(AC 12) and it stays on the same history item rather than paging somewhere',
)
// Liveness immediately before the gesture, and the paging claim anchored on that
// FRESH read rather than on `rrItem` from further up. A stale anchor is what let
// this print ok: once the sheet had already closed: a null id is not `rrItem`, so
// "it paged" was satisfied by nothing having happened at all.
const rrBeforeForward = await sheetItemId()
assert(
  Boolean(rrBeforeForward) && rrBeforeForward === rrItem,
  '(16) the Recently Read sheet is LIVE and still on the first history item before the forward swipe',
)
await swipe(300, 60, 350, 350)
// Same both-ends rule as H: a closed sheet reads null, and null is not
// `rrBeforeForward`, so a close would satisfy a claim that says "pages".
const rrAfterForward = await sheetItemId()
assert(
  Boolean(rrAfterForward) && rrAfterForward !== rrBeforeForward,
  '(16) a swipe from Recently Read pages to the next history item',
)

// ---------- AC 12 (RVBD-13): forward past the LAST history item closes ----------
// The sheet is now on the second of the two history items. `navigateSheet`'s
// history branch used to return at its bounds check before reaching the
// `closeAtEnd` the unread branch honours, so this gesture dead-ended.
//
// "Closes the sheet" is a TRANSITION, so both ends of it are read: live on the
// last history item before the swipe, hidden after. Reading only the second half
// made this claim, RVBD-13's one committed proof, trivially true whenever an
// earlier failure had already closed the sheet.
const rrLastItem = await sheetItemId()
assert(
  Boolean(rrLastItem) && rrLastItem !== rrItem,
  '(AC 12) the Recently Read sheet is LIVE and on the LAST history item before the swipe past the end',
)
await swipe(300, 60, 350, 350)
const rrClosedAtEnd = await page
  .locator('[data-testid="article-sheet"]')
  .waitFor({ state: 'hidden', timeout: 4000 })
  .then(() => true)
  .catch(() => false)
assert(Boolean(rrLastItem) && rrClosedAtEnd, '(AC 12, RVBD-13) swiping forward past the last Recently Read item closes the sheet')

await browser.close()
if (failures > 0) { console.error(`gate-sheet-swipe: ${failures} failure(s)`); process.exit(1) }
console.log('gate-sheet-swipe: all assertions passed')
