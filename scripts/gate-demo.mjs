// v1.5 Phase 3 Step 2/3 gate (AC 9, AC 10): logged-out /demo, Playwright, no
// session at all — this route needs none. Deterministic scroll driver (fixed
// viewport, fixed 104px row height — the reader's own comfortable list-row
// height, kept in sync with demo.tsx's ROW_HEIGHT since Phase 5's re-skin)
// walks unread -> river auto-mark+undo -> triage mark-read -> article view ->
// save-with-why, diffing the rendered capture against a HAND-AUTHORED LITERAL
// golden markdown string (see the plan's "Demo implementation seam" section for
// why this must NOT be generated via the same renderBody+vars-extraction path
// the demo itself uses — that would only prove determinism, not correctness).
// Also asserts zero mutating requests to the app backend across the whole walk.
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { requireLane } from './lib/lane.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

const BASE = (await requireLane({ server: true })).base
// Kept in sync with demo.tsx's ROW_HEIGHT (the reader's comfortable list-row
// height). The scroll driver scrolls one row past to test river auto-mark.
const ROW_H = 104

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Golden oracle: literal, hardcoded — NOT derived from calling renderBody with
// vars extracted by any code the demo also runs. Matches DEFAULT_BODY_TEMPLATE
// (src/lib/captureDefaults.ts) applied to the fixture's 'river-1' item
// (src/fixtures/demoData.ts) plus a why-line this gate itself types in.
//
// Regenerated 2026-07-25 for the capture-format header block. The demo now
// shows the full article body as well as the metadata, because the product
// does — the previous golden was a link-plus-why capture, and this gate HARD
// FAILED against the new default by design (demoData.ts warned it would).
//
// It stays a LITERAL on purpose: deriving it from DEFAULT_BODY_TEMPLATE plus
// the fixture would only prove the demo is deterministic, never that it renders
// the right thing, because the demo runs exactly that code. It was produced
// once by running the real constants through renderBody and pasting the result
// — the "generate it, don't type it" instruction in the plan's Risks table.
const WHY_LINE = 'Worth keeping for the on-device AI angle.'
const GOLDEN_CAPTURE =
  "title: Apple's next chip is a bet on on-device AI\n" +
  'url: https://www.theverge.com/apple-next-chip-on-device-ai\n' +
  'source: The Verge\n' +
  'published: 2026-01-15\n' +
  'extraction: ok\n' +
  'why: Worth keeping for the on-device AI angle.\n' +
  '\n' +
  'The headline number is raw performance, but the real story is where the work happens: on the device, not in a data center. Apple is wagering that privacy and latency win the next platform race.\n' +
  '\n' +
  'What that means for developers, and for the batteries in your pocket, is the rest of this piece.\n'

// captureTemplate.ts's import chain must never pick up a VALUE import from
// 'payload' (a type-only import is safe, erased at build) — checked here per
// the plan's Risks table, not just at plan-review time.
//
// ⚠ THE NEXT THREE BLOCKS ARE DELIBERATE STRUCTURAL CHECKS, RVBD #106. All three
// are BUNDLE-BOUNDARY rules, and a boundary is invisible from inside the running
// product: a client bundle that wrongly carries turndown renders exactly the same
// /demo, passes exactly the same golden capture diff below, and differs only in
// bytes shipped. The value/type distinction in the first block is stronger still,
// because a type-only import is ERASED, so nothing downstream of the build could
// tell the two spellings apart even in principle. The one runtime instrument that
// would speak here is a grep over a production build, the shape
// `gate-analytics-inlined.mjs` uses, and it costs a full `pnpm build` that this
// browser walk has no other reason to pay.
const chainFiles = ['src/collections/CaptureTemplates.ts', 'src/access/roles.ts', 'src/hooks/tenantOwnership.ts']
for (const f of chainFiles) {
  const src = readFileSync(f, 'utf8')
  const valueImports = src
    .split('\n')
    .filter((l) => l.includes("from 'payload'"))
    .filter((l) => !l.trim().startsWith('import type'))
  assert(valueImports.length === 0, `${f}: no VALUE import from 'payload' (type-only imports are fine)`)
}

// AC 19 — the shared collapseLineBreaks helper lives in captureTemplate.ts, so
// that module must never pull in the turndown side of the house: it is imported
// by demo.tsx (client bundle) and video/Walkthrough.tsx (Remotion bundle).
//
// A SEPARATE predicate on purpose, not another entry in chainFiles above. That
// loop tests for a value import from 'payload', which captureTemplate.ts passes
// trivially while importing articleToMarkdown freely. Appending the file there
// is the obvious move and it gates nothing.
const templateSrcRaw = readFileSync('src/lib/captureTemplate.ts', 'utf8')
// Matched against the WHOLE source, not line by line: a line-prefix check is
// defeated by a prettier-wrapped `import {\n  x,\n} from './articleToMarkdown'`
// (no single line both starts with `import` and names the module) and by
// `await import('./articleToMarkdown')` (the line starts with `const`).
const FORBIDDEN_MODULE = String.raw`[^'"\`]*(?:articleToMarkdown|turndown)`
const forbiddenPatterns = [
  // `... from './articleToMarkdown'`
  new RegExp(String.raw`from\s*['"\`]${FORBIDDEN_MODULE}`, 'g'),
  // `import('...')` / `require('...')`, including template-literal specifiers,
  // which are the idiomatic form for a dynamic path.
  new RegExp(String.raw`(?:import|require)\s*\(\s*['"\`]${FORBIDDEN_MODULE}`, 'g'),
  // Side-effect import: `import 'turndown'`. It has no `from` and no paren, so
  // the two patterns above miss it entirely — and it still executes and bundles
  // the module, which is exactly what this gate exists to prevent. The
  // line-prefix check this replaced did catch it; losing it would have been a
  // regression.
  /^\s*import\s*['"`][^'"`]*(?:articleToMarkdown|turndown)/gm,
]
// Comment- and string-stripped first, so a path mentioned in prose (this file's
// own comments say `articleToMarkdown` repeatedly) cannot trip the gate.
const codeOnly = templateSrcRaw
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n')
  .map((l) => (l.trim().startsWith('//') ? '' : l))
  .join('\n')
const forbiddenImports = forbiddenPatterns.flatMap((re) => codeOnly.match(re) ?? [])
assert(
  forbiddenImports.length === 0,
  'src/lib/captureTemplate.ts: no import of articleToMarkdown/turndown (that pulls turndown into the client and Remotion bundles)',
)

// And the module below it, for the same reason one level down. A direct-import
// check on captureTemplate.ts alone is defeated by putting the helper in
// articleToMarkdown.ts and re-exporting it through captureDefaults.ts, which
// gate-capture-consumers.mjs (direct-import-only) would not see either.
// captureDefaults.ts's zero-import status is load-bearing and was gated nowhere.
// `gate-capture-consumers.mjs` now IMPORTS this module in a bare Node process,
// which proves its graph is clean on that Node; this scan states the rule the
// file is held to, which is the stricter "no imports at all".
const defaultsImports = readFileSync('src/lib/captureDefaults.ts', 'utf8')
  .split('\n')
  .filter((l) => l.trim().startsWith('import'))
assert(
  defaultsImports.length === 0,
  'src/lib/captureDefaults.ts: must have NO imports at all (zero-import module, by design)',
)

// ⚠ THE VIEWPORT IS NOW TALL ENOUGH FOR THE FRAME, and 800x400 was not.
// `/demo` renders inside `MarketingLayout` from phase 3, in a fixed-height frame
// (520px at or above `md`, 540 below), under a site nav and above a footer. At
// 400px tall the frame did not fit on screen at all, which is a fine thing for a
// gate to survive but a confusing one to debug. 1280x900 puts the whole frame in
// view at the at-or-above-`md` branch, which is the branch this walk wants.
//
// The LIST still has its own scroller inside the frame, and that is what the
// scroll driver below drives. It is 373px tall here rather than most of the
// window, which changes none of the arithmetic: the driver scrolls by rows.
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()

// ⚠ A THROW MUST STILL PRINT THE SUMMARY LINE, the same guarantee every other
// `/demo` gate gets from a `catch` around its walk. This one is 240 lines of
// top-level await, so a `try` here would re-indent the entire file and bury the
// real diff; the process hook is the same contract at the same point. Verified
// rather than assumed: a rejected top-level await raises `uncaughtException` in
// this Node, not `unhandledRejection`, so both are registered.
//
// Without it, a mutation that blocks an interaction (dropping a testid, say)
// makes a `waitForSelector` reject and the operator reads a raw Playwright
// stack with no `gate-demo: N failure(s)` line — and inside `pnpm gate:demo`
// that surfaces as nothing but a bare non-zero exit.
let reported = false
const reportThrow = (err) => {
  // ⚠ SET THE EXIT CODE FIRST AND UNCONDITIONALLY. Everything below is
  // contingent: the 5s net is `.unref()`ed so it cannot hold the loop open, and
  // `process.exit(1)` only runs if `browser.close()` settles. A close that never
  // settles with no other handle left would drain the loop and exit **0**, after
  // printing a failure — a reported failure returning success to the suite. This
  // one line is what makes the exit code independent of teardown.
  process.exitCode = 1
  // ⚠ ONCE ONLY. The handler is registered for both events, and Playwright can
  // reject again during its own teardown; without the latch that second
  // rejection increments `failures` and prints a larger count than the number of
  // assertions that actually failed.
  if (reported) return
  reported = true
  failures += 1
  console.error(`FAIL: the gate threw before finishing: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
  console.error(`gate-demo: ${failures} failure(s)`)
  // Never let a wedged browser turn a failure into a hang.
  setTimeout(() => process.exit(1), 5000).unref()
  browser
    .close()
    .catch(() => {})
    .finally(() => process.exit(1))
}
process.on('uncaughtException', reportThrow)
process.on('unhandledRejection', reportThrow)

// Mutation tracker — method + path-prefix filtered, scoped to THIS APP'S ORIGIN.
//
// The origin scope was added 2026-08-03, and the comment that stood here argued
// against it: "NOT origin: every real backend route here is same-origin in both
// dev and prod, so an origin filter would either exclude nothing or vacuously
// pass". The first half is still true, and it is exactly why the filter costs
// nothing — every mutation this gate hunts is same-origin, so none are excluded
// and the check keeps its full strength. The second half was falsified by v1.5
// phase 5: /demo now fires OpenPanel's `demo_start` and `demo_save` at
// `https://analytics.nlvcodes.com/api/track`, whose PATHNAME is `/api/track`. The
// unscoped filter read those three beacons as writes to the app backend and
// failed a gate that was testing something else entirely.
//
// The assertion's meaning is unchanged: the demo writes nothing to the app. A
// third-party analytics beacon is not the app backend, and AC 14 requires it.
const APP_ORIGIN = new URL(BASE).origin
const mutations = []
page.on('request', (req) => {
  const method = req.method()
  if (!['POST', 'PATCH', 'DELETE'].includes(method)) return
  const url = new URL(req.url())
  if (url.origin !== APP_ORIGIN) return
  if (url.pathname.startsWith('/@vite/') || url.pathname.startsWith('/__vite_')) return
  if (url.pathname.startsWith('/app-') || url.pathname.startsWith('/api/')) {
    mutations.push(`${method} ${url.pathname}`)
  }
})

await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })

// Banner + waitlist CTA.
//
// ⚠ THE EXPECTED HREF IS `/#waitlist`, NOT `/`, and it changed at phase 3 step 3
// (AC 19). A bare `/` reached the homepage and left the visitor at the top of
// it; the waitlist form is a fragment down the page. `scripts/gate-waitlist-
// anchor.mjs` owns the end-to-end claim that the element ends up in the
// viewport. This is the cheap structural half, kept here because this gate
// already has the banner in hand.
// The wait below IS the check: it throws if the banner never appears. An
// `assert(true, …)` used to sit here printing an `ok:` line that no build could
// fail, which inflated the pass count with nothing.
await page.waitForSelector('[data-testid="demo-banner"]', { timeout: 8000 })
const ctaHref = await page.getAttribute('[data-testid="waitlist-cta"]', 'href')
assert(ctaHref === '/#waitlist', `waitlist CTA links to the homepage waitlist (got ${ctaHref})`)

// Unread list, grouped, all 6 fixture items present.
const allIds = await page.locator('[data-testid="unread-item"]').evaluateAll((els) => els.map((el) => el.dataset.itemId))
assert(allIds.length === 6, `all 6 fixture items render in the unread list (found ${allIds.length})`)
assert(allIds.includes('river-1'), 'river-1 (the golden-oracle item) is present')

// Isolate the river-mode feed for the scroll-driven auto-mark test.
await page.click('[data-testid="feed-row"][data-feed-id="feed-river"]')
await sleep(300)
const riverIds = await page.locator('[data-testid="unread-item"]').evaluateAll((els) => els.map((el) => el.dataset.itemId))
assert(riverIds.length === 4, `river feed isolated to its 4 items (found ${riverIds.length})`)
assert(riverIds[0] === 'river-1', `river-1 is the first row (got ${riverIds[0]})`)

// ⚠ THE SCROLL TEST RUNS ON THE FULL LIST, NOT ON THE ISOLATED RIVER FEED, and
// that is forced by the frame rather than chosen.
//
// `/demo` is 520px tall from phase 3, which leaves the list a 373px viewport.
// The river feed is four rows at 104px, so it is 416px of content and can scroll
// exactly 43px. Row 1 cannot be pushed fully past at all, and every auto-mark
// assertion on that feed reported "not marked" on a correct build. The full list
// is six rows, 624px, so it has 251px of overflow and one row's worth of scroll
// is a real gesture.
//
// The river feed's own assertions above are kept: they are about SCOPING, which
// does not need the list to scroll.
await page.click('[data-testid="feed-row-all"]')
await sleep(400)

const scrollable = await page
  .locator('[data-testid="unread-list"]')
  .evaluate((el) => el.scrollHeight - el.clientHeight)
assert(scrollable > 200, `the reading list actually scrolls, or every auto-mark assertion below is vacuous (${Math.round(scrollable)}px of overflow)`)

const setScroll = async (top) => {
  await page.locator('[data-testid="unread-list"]').evaluate((el, t) => el.scrollTo({ top: t }), top)
  await sleep(500)
}

// ⚠ THE SETTLE BEFORE THE FIRST SCROLL IS LOAD-BEARING. Auto-mark fires only for
// a row that WAS intersecting and then leaves upward, so the observer's first
// callback has to have run before anything moves. Without it `wasVisible` is
// never set and a working River reads as broken.
await sleep(600)

// ⚠ READ STATE IS THE TOGGLE'S IDENTITY NOW, NOT A `data-read` ATTRIBUTE.
//
// This function used to read `data-read` off the row. Phase 1 extracted the row
// into `reader/ReaderRow.tsx` and that attribute did not survive: the row emits
// `data-testid`, `data-item-id`, `role` and `aria-selected` and nothing else.
// `page.getAttribute` returns `null` for an absent attribute rather than
// throwing, so every `=== 'true'` comparison simply went false and three
// assertions failed with no hint of the cause.
//
// The product's own expression of the state is the toggle inside the row, which
// is `mark-unread` when the item IS read and `mark-read` when it is not, with
// matching labels. That is what `/reader`'s own gates assert, so this now agrees
// with them.
const isRead = async (id) => (await page.locator(`[data-item-id="${id}"] [data-testid="mark-unread"]`).count()) > 0
const readAttr = async (id) => ((await isRead(id)) ? 'true' : 'false')

await setScroll(0)

// The two rows the gesture is about, taken from the rendered order rather than
// named. The old version hard-coded `river-1` and `river-2`, which was true only
// while the scroll ran on the isolated river feed.
const [firstId, secondId] = await page
  .locator('[data-testid="unread-item"]')
  .evaluateAll((els) => els.slice(0, 2).map((el) => el.dataset.itemId))
assert(Boolean(firstId && secondId), `the list has at least two rows to scroll past (${firstId}, ${secondId})`)

assert((await readAttr(firstId)) === 'false', `${firstId} visible but not scrolled past: still unread`)

// One row plus a margin: far enough that row 1 has left the top, near enough
// that row 2 is still on screen. Scrolling further would mark them both and the
// neighbour assertion would be asserting nothing.
await setScroll(ROW_H + 12)
assert((await readAttr(firstId)) === 'true', `${firstId} scrolled fully past: auto-marked read`)
assert((await readAttr(secondId)) === 'false', `${secondId} (neighbour, still visible): NOT auto-marked`)

// ⚠ THE AUTO-READ ROW STAYS IN THE LIST, DIMMED, rather than reflowing away. A
// gate asserting it was gone here would be asserting the MANUAL mark's behaviour
// and would pass against a broken River.
assert((await page.locator(`[data-item-id="${firstId}"]`).count()) === 1, `${firstId} stays listed after the auto-mark`)

// Undo reverses the specific auto-mark.
await page.click(`[data-item-id="${firstId}"] [data-testid="undo"]`)
await sleep(300)
assert((await readAttr(firstId)) === 'false', `undo reverses ${firstId} back to unread`)
assert((await page.$(`[data-item-id="${firstId}"] [data-testid="undo"]`)) === null, 'undo control clears after use')

// Triage keep/dismiss — switch to the triage feed.
await page.click('[data-testid="feed-row"][data-feed-id="feed-triage"]')
await sleep(300)
const triageIdsBefore = await page.locator('[data-testid="unread-item"]').evaluateAll((els) => els.map((el) => el.dataset.itemId))
assert(triageIdsBefore.length === 2, `triage feed isolated to its 2 items (found ${triageIdsBefore.length})`)
// ⚠ THE `dismiss` CONTROL NO LONGER EXISTS ANYWHERE IN `src/`, and this gate was
// the last thing referring to it. Triage's keep/dismiss pair became ONE labelled
// read toggle during the v1.5 UI overhaul (AC 2 of that work), so the gesture
// that takes an item out of the unread pool by hand is `mark-read`. The
// behaviour under test is unchanged: a manual mark is terminal and the row
// leaves the list, which is exactly what the two assertions below say.
// ⚠ HOVER THE ROW FIRST. The per-row actions live in a container that is
// `opacity-0` with `pointer-events: none` until `group-hover`, so a bare click
// on the control waits out its timeout while other elements report intercepting
// the pointer. `scripts/gate-demo-reading.mjs` hovers for the same reason.
// `scripts/gate-demo-phone.mjs` records the other half of this: at touch widths
// the reveal never fires at the default density, which is why the phone save
// path goes through the article sheet instead.
await page.locator('[data-item-id="triage-1"]').hover()
await page.click('[data-item-id="triage-1"] [data-testid="mark-read"]')
await sleep(400)
const triageIdsAfter = await page.locator('[data-testid="unread-item"]').evaluateAll((els) => els.map((el) => el.dataset.itemId))
assert(!triageIdsAfter.includes('triage-1'), 'a manually marked triage item leaves the unread list')
assert(triageIdsAfter.includes('triage-2'), 'triage-2 (neighbour) unaffected by the mark on triage-1')

// Article view — rendered from the fixture, no live fetch (network tracker
// above would have caught a fetch to the origin URL as a same-origin miss
// anyway, but the direct check is stronger: the content appears instantly).
await page.click('[data-item-id="triage-2"] [data-testid="open-item"]')
await page.waitForSelector('[data-testid="article-view"]', { timeout: 4000 })
const articleText = await page.textContent('[data-testid="article-content"]')
assert(Boolean(articleText && articleText.length > 10), 'article view renders body text from the fixture')
await page.click('[data-testid="close-article"]')
await sleep(150)

// Save-with-why on river-1 — the golden-oracle capture diff. Back to the
// river feed, since river-1 lives there.
await page.click('[data-testid="feed-row"][data-feed-id="feed-river"]')
await sleep(300)
await page.locator('[data-item-id="river-1"]').hover()
await page.click('[data-item-id="river-1"] [data-testid="save"]')
await page.waitForSelector('[data-item-id="river-1"] [data-testid="why-input"]', { timeout: 4000 })
await page.fill('[data-item-id="river-1"] [data-testid="why-input"]', WHY_LINE)
await page.click('[data-item-id="river-1"] [data-testid="confirm-save"]')

// ⚠ THE CAPTURE LIVES IN THE OUTBOX NOW, NOT IN AN INLINE `<pre>` ON THE ROW.
// `data-testid="demo-capture"` was the hand-built demo's own block and no longer
// exists anywhere in `src/`; `gate-capture-consumers.mjs` asserts its absence by
// name. `/demo` is the real reader from phase 2, so a save is TERMINAL: the row
// leaves the unread list and the capture is rendered by `ReaderOutboxView` under
// `capturePreview`. `gate-analytics.mjs` records the same rewrite for the same
// reason.
//
// The GOLDEN ORACLE below is unchanged, and that is the point of moving rather
// than dropping this assertion: it is still a hand-authored literal compared
// against what the product renders, which is the only version that proves
// correctness rather than determinism.
await page.waitForSelector('[data-item-id="river-1"]', { state: 'detached', timeout: 8000 })
await page.click('[data-testid="nav-outbox"]')
await page.waitForSelector('[data-testid="outbox-capture"]', { timeout: 8000 })
const capturedText = await page.textContent('[data-testid="outbox-capture"]')
assert(capturedText === GOLDEN_CAPTURE, `rendered capture matches the hand-authored golden markdown exactly (got: ${JSON.stringify(capturedText)})`)

// Statelessness — zero mutating requests to the app backend across the whole walk.
assert(mutations.length === 0, `zero POST/PATCH/DELETE to /app-* or /api/* across the walkthrough (found: ${mutations.join(', ') || 'none'})`)

// Reload resets state — river-1 should be back to a fresh, unsaved unread row.
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="unread-item"]', { timeout: 8000 })
await page.click('[data-testid="feed-row"][data-feed-id="feed-river"]')
await sleep(400)
const afterReloadIds = await page.locator('[data-testid="unread-item"]').evaluateAll((els) => els.map((el) => el.dataset.itemId))
assert(afterReloadIds.length === 4, 'reload resets state: all 4 river items unread again')
assert((await readAttr('river-1')) === 'false', 'reload resets state: river-1 no longer marked read')

// The capture followed the save into the Outbox, so that is where its absence
// has to be checked. Asserting the row again would be asserting the line above
// twice.
await page.click('[data-testid="nav-outbox"]')
await sleep(500)
assert(
  (await page.locator('[data-testid="outbox-capture"]').count()) === 0,
  'reload resets state: the prior save is gone from the outbox',
)

// AC 25 — the graceful exit, and it is asserted WITHOUT the CTA on purpose.
//
// ⚠ THE CTA IS NOT AN EXIT ROUTE FOR THIS AC. "Join the waitlist" takes a
// visitor somewhere they have to decide something; AC 25 is about leaving the
// demo and finding the rest of the site, which is the wordmark. Asserting the
// CTA here would satisfy the words and miss the requirement, and both links go
// to the same page, so a lazy assertion looks identical to a correct one.
//
// Run LAST, because it navigates away from `/demo` and ends the walk.
await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="unread-item"]', { timeout: 8000 })
await page.click('a[aria-label="Riverbed home"]')
await page.waitForLoadState('networkidle')
const exitPath = new URL(page.url()).pathname
assert(exitPath === '/', `AC 25: the wordmark leaves /demo for the homepage, without the CTA (got ${exitPath})`)
assert(
  (await page.locator('#waitlist').count()) > 0,
  'AC 25: and the page it reaches is the real homepage, not a shell',
)

await browser.close()

if (failures > 0) {
  console.error(`gate-demo: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-demo: all assertions passed')
