// Demo-parity Phase 2, Step 3: the reading model on `/demo`.
//
// Covers AC 3 (the cross-route source parity checks), AC 7 (global mode), AC 8
// (density and layout), AC 9 (the current read model and both Undo toasts),
// AC 10 (keyboard), AC 12 (the real sidebar and its badge counts), AC 13 (the
// article sheet), AC 14 and AC 28 on the sheet-save path, one AC 16 precondition,
// and `riverbed-optimistic-mutations.md`'s AC 11 (the save prompt closes at
// confirm).
//
// ⚠ TWO SPECS NUMBER AN AC 11, AND BOTH ARE CITED IN THIS FILE. This phase's own
// spec numbers SWIPE as AC 11, which needs touch emulation at phone width and so
// lives in `gate-demo-swipe.mjs`. Every AC 11 label here names its spec for that
// reason. AC 17 is a source assertion and lives in `gate-demo-fixture.mjs`.
//
// Keep this list current. It is how a reader decides which gate to run for an
// AC, and it went stale twice while assertions were added underneath it.
//
// ⚠ ONE BROWSER FOR SIX CRITERIA, DELIBERATELY. Each of these drives the same
// page at the same width, and seven separate scripts would be seven launches and
// seven navigations for no extra coverage. The per-AC labels below are what makes
// a failure attributable, not the file count.
//
// ⚠ EVERY ABSENCE ASSERTION IS PAIRED WITH A POSITIVE CONTROL, per AC 9 and
// AC 12. An absent-testid check passes just as happily when the testid was
// renamed in the shared module, so alone it stops testing anything.
//
// Env: BASE_URL.
import { chromium } from 'playwright'
import { readFileSync, readdirSync } from 'node:fs'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { requireLane } from './lib/lane.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

const BASE = (await requireLane({ server: true })).base

let failures = 0
const assert = (cond, m, detail = '') => {
  if (cond) console.log(`ok: ${m}${detail ? ` (${detail})` : ''}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}${detail ? ` (${detail})` : ''}`)
  }
}

// AC 8, the SOURCE half: `104` appears in exactly one manifest module.
//
// ⚠ A DELIBERATE STRUCTURAL CHECK, kept as one under RVBD #106, and the block
// name says so: this is the SOURCE half, and the browser walk below is the other
// one. The rule is "one declaration", and a second declaration of the same number
// renders a pixel-identical row: the walk measures 104px and passes whether the
// value came from one module or from three. Duplication is only visible in the
// code, which is why this half exists at all.
//
// ⚠ THE EXCLUSION LIST HAS THREE ENTRIES, NOT THE TWO THE SPEC NAMES. The third
// shipped with Phase 1 and postdates the spec's scoping note:
// `reader/ReaderSidebar.tsx` carries `104` inside a comment about reserved digit
// widths ("10, 104, 436…"), unrelated to `ROW_HEIGHTS`. Writing the list
// complete here is cheaper than discovering it as a failing run.
{
  const manifest = JSON.parse(readFileSync('src/app/_frontend/reader-modules.json', 'utf8'))
  const scanned = [...manifest.modules.map((m) => m.path), 'src/app/_frontend/demo.tsx']
  const hits = scanned.filter((path) => {
    let src
    try {
      src = readFileSync(path, 'utf8')
    } catch {
      return false
    }
    return /\b104\b/.test(src)
  })
  const EXPECTED = 'src/app/_frontend/reader/shared.ts'
  const KNOWN_COMMENT_HITS = ['src/app/_frontend/reader/ReaderSidebar.tsx']
  const unexpected = hits.filter((p) => p !== EXPECTED && !KNOWN_COMMENT_HITS.includes(p))
  assert(hits.includes(EXPECTED), `AC 8: ROW_HEIGHTS' 104 lives in ${EXPECTED}`)
  assert(unexpected.length === 0, 'AC 8: no manifest module or demo.tsx re-declares 104', unexpected.join(', '))
  // The exclusion is only honest while the excluded hit really IS a comment, so
  // that is checked rather than asserted. Strip comments and require the number
  // to be gone; a `104` that survives stripping is code and the exclusion is
  // hiding a real second declaration.
  //
  // ⚠ A PER-LINE `^\s*(//|\*)` TEST IS NOT ENOUGH, and it failed here first. The
  // occurrence sits on a CONTINUATION line inside a JSX `{/* … */}` block, which
  // starts with neither marker, so the naive test called a comment code.
  const sidebarSrc = readFileSync(KNOWN_COMMENT_HITS[0], 'utf8')
  const withoutComments = sidebarSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  assert(!/\b104\b/.test(withoutComments), 'AC 8: the ReaderSidebar 104 exclusion is a COMMENT, not code')
}

// AC 3 (step 5): the deliberate cross-route note is a PAIR, and both halves
// resolve.
//
// ⚠ NOTHING ELSE CHECKS THIS, which is exactly how a dangling reference
// survives. `reader.tsx` carried "see the matching note in demo.tsx" while
// `demo.tsx` was a hand-built replica; this phase rewrote that file around the
// note, and a bare FILE reference still resolves after the thing it described is
// gone. So each half must name the other's file AND symbol, and the symbol must
// exist there.
//
// STRUCTURAL BY NECESSITY, RVBD #106: the subject is a COMMENT. A comment is
// stripped before anything runs, so no browser, no bundle and no beacon can
// report whether the pair is still two-way or whether the symbol it cites was
// renamed away. Source is the only place a citation exists.
{
  const readerSrc = readFileSync('src/app/_frontend/reader.tsx', 'utf8')
  const demoSrc = readFileSync('src/app/_frontend/demo.tsx', 'utf8')

  assert(
    /matching note in `demo\.tsx`'s `runSave`/.test(readerSrc),
    "AC 3: reader.tsx's note cites demo.tsx BY SYMBOL",
  )
  assert(
    /matching note is in `reader\.tsx`'s `runSave`/.test(demoSrc),
    "AC 3: demo.tsx's note cites reader.tsx BY SYMBOL, so the pair is two-way",
  )
  // The cited symbol has to be there. A citation that names a symbol which was
  // renamed away is the same dangling reference in a longer form.
  assert(/const runSave = /.test(readerSrc), 'AC 3: reader.tsx still declares the cited runSave')
  assert(/const runSave = /.test(demoSrc), 'AC 3: demo.tsx still declares the cited runSave')
  // ⚠ THE EVENT BOUNDARY THE PAIR EXISTS TO HOLD IS OBSERVED, NOT GREPPED (RVBD
  // #106). Four assertions stood here searching both sources for `track(...)`
  // calls, which states where a call appears rather than which beacon the product
  // sends. `scripts/gate-analytics.mjs` states it as real output, in both
  // directions and as exact counts: a save on /demo fires exactly one `demo_save`
  // and zero `save_created`, and a save in the reader fires exactly one
  // `save_created` and zero `demo_save`. Those four assertions are these four,
  // measured off the wire, and they also cover a call that is present but never
  // reached, which no source search can.
  //
  // `code()` survives because the rowRef parity check below still needs it, and
  // for the reason skipping it once broke this block: each note NAMES the other's
  // event in order to forbid it, so a raw search reads the warning as the
  // violation.
  const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')

  // The SAME instrument, applied to a parity claim a browser cannot see.
  //
  // ⚠ `rowRef` MUST RETURN AN UNOBSERVE CLEANUP ON BOTH ROUTES. The list is
  // virtualized, so every recycled row otherwise stays observed for the life of
  // the observer, which holds the detached node alive. Nothing rendered changes,
  // so no assertion about the page can tell the two builds apart — but this file
  // already checks cross-route parity by reading both sources, and a leak is
  // exactly that kind of claim.
  //
  // ⚠ READ FROM THE COMMENT-STRIPPED SOURCE, like every other assertion in this
  // block. Both files carry long comments about the observer, so a raw read is
  // satisfied by a commented-out cleanup sitting near the declaration, which is
  // the same trap the `104` exclusion and the analytics pair both pay for.
  const rowRefBody = (src) => {
    const stripped = code(src)
    const at = stripped.indexOf('const rowRef =')
    return at === -1 ? '' : stripped.slice(at, at + 400)
  }
  for (const [label, src] of [
    ['reader.tsx', readerSrc],
    ['demo.tsx', demoSrc],
  ]) {
    assert(code(src).includes('const rowRef ='), `AC 3: ${label} declares rowRef`)
    assert(
      /return \(\) => observerRef\.current\?\.unobserve\(node\)/.test(rowRefBody(src)),
      `AC 3: ${label}'s rowRef returns an unobserve cleanup`,
    )
  }
}

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (e) => {
  failures += 1
  console.error(`FAIL: uncaught page error: ${e}`)
})

const rowHeight = () =>
  page.locator('[data-testid="unread-item"]').first().evaluate((el) => Math.round(el.getBoundingClientRect().height))

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')

  // AC 7 — the mode toggle is GLOBAL and River is the demo's initial mode.
  //
  // The fixture still carries a per-feed `mode` field as dead data for
  // `gate-demo-fixture.mjs`. Reading it would be the old demo's model, so the
  // assertion that matters is that auto-mark follows the TOGGLE, not the feed.
  assert((await page.locator('[data-testid="mode-toggle"]').count()) === 1, 'AC 7: the mode toggle renders')
  assert(
    (await page.locator('[data-testid="mode-river"]').getAttribute('aria-pressed')) === 'true',
    'AC 7: the demo starts in River',
  )

  // ⚠ THE LIST MUST ACTUALLY OVERFLOW, OR THIS WHOLE AC IS VACUOUS. Six fixture
  // rows at 104px are 624px, which does not scroll inside a 900px viewport, so
  // `scrollTo` is a no-op and BOTH halves pass: River never auto-marks because
  // nothing moved, and Triage "correctly" does not either. Shrinking the
  // viewport is what makes the River assertion capable of failing.
  await page.setViewportSize({ width: 1440, height: 420 })
  await page.waitForTimeout(400)
  const scrollable = await page
    .locator('[data-testid="unread-list"]')
    .evaluate((el) => el.scrollHeight - el.clientHeight)
  assert(scrollable > 200, 'AC 7 precondition: the reading list actually scrolls', `${Math.round(scrollable)}px of overflow`)

  const firstId = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')

  // ⚠ THE SETTLE BEFORE THE SCROLL IS LOAD-BEARING. Auto-mark fires only for a
  // row that WAS intersecting and then exits upward, so the observer's first
  // callback has to have run before anything scrolls. Scrolling straight after
  // `waitForSelector` skips that, `wasVisible` is never set, and the gate reads
  // a working River as broken. Scroll from 0 in a second step, exactly as
  // `gate-mode.mjs` does on `/reader`.
  const setScroll = async (top) => {
    await page.locator('[data-testid="unread-list"]').evaluate((el, y) => el.scrollTo({ top: y }), top)
    await page.waitForTimeout(500)
  }
  await page.waitForTimeout(600)
  await setScroll(0)
  await setScroll(400)
  await page.waitForTimeout(500)

  // ⚠ AUTO-READ DIMS IN PLACE, so the row is still listed and still carries its
  // own toggle. A gate that asserted the row was GONE here would be asserting
  // the manual path's behaviour and would pass on a broken River.
  assert(
    (await page.locator(`[data-item-id="${firstId}"]`).count()) === 1,
    'AC 7: the auto-read row stays in the list, dimmed, rather than reflowing away',
  )
  const readAfterRiver = await page.locator(`[data-item-id="${firstId}"] [data-testid="mark-unread"]`).count()
  assert(readAfterRiver === 1, 'AC 7: River auto-marks a row scrolled fully past', `first row: ${firstId}`)

  // Triage: the same gesture must NOT mark. Reload first so the pool is fresh.
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await page.click('[data-testid="mode-triage"]')
  await page.waitForTimeout(200)
  assert(
    (await page.locator('[data-testid="mode-triage"]').getAttribute('aria-pressed')) === 'true',
    'AC 7: the toggle switches to Triage',
  )
  await page.waitForTimeout(600)
  await page.locator('[data-testid="unread-list"]').evaluate((el) => el.scrollTo({ top: 0 }))
  await page.waitForTimeout(500)
  await page.locator('[data-testid="unread-list"]').evaluate((el) => el.scrollTo({ top: 400 }))
  await page.waitForTimeout(900)
  assert(
    (await page.locator('[data-testid="mark-unread"]').count()) === 0,
    'AC 7: Triage does NOT auto-mark on the same scroll',
  )
  await page.click('[data-testid="mode-river"]')
  await page.setViewportSize({ width: 1440, height: 900 })

  // AC 8 — six density and layout states, asserted by real rendered geometry.
  //
  // The heights come from `reader/shared.ts`'s ROW_HEIGHTS, and the rendered
  // row's CSS height MUST equal its entry: nothing wires up `measureElement`,
  // so a mismatch is never corrected and the rows would overlap.
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')

  for (const [densityName, expected] of [
    ['condensed', 48],
    ['comfortable', 104],
    ['full', 144],
  ]) {
    await page.click(`[data-testid="density-${densityName}"]`)
    await page.waitForTimeout(350)
    assert((await rowHeight()) === expected, `AC 8: list/${densityName} rows are ${expected}px`, `${await rowHeight()}px`)
  }

  await page.click('[data-testid="density-comfortable"]')
  await page.click('[data-testid="layout-grid"]')
  await page.waitForTimeout(400)
  const gridCols = await page
    .locator('[data-testid="unread-list"] > div')
    .first()
    .evaluate((el) => getComputedStyle(el).gridTemplateColumns)
  assert(gridCols.split(' ').length > 1, 'AC 8: grid lays out in columns, not one per row', gridCols)
  await page.click('[data-testid="layout-list"]')
  await page.waitForTimeout(300)

  // AC 9 — the product's read model, and the hand-built demo's is gone.
  assert((await page.locator('[data-testid="dismiss"]').count()) === 0, 'AC 9: no Dismiss control')
  assert((await page.locator('[data-testid="mark-read"]').count()) > 0, 'AC 9 positive control: Mark read IS present')

  // ⚠ A MANUAL MARK REMOVES THE ROW; AN AUTO-READ DIMS IT IN PLACE. The two are
  // the same `readAt` stamp and DIFFERENT list behaviour, and collapsing them is
  // what an implementation does first. AC 7 above covers the auto half, so this
  // covers the manual half, and each would pass on a build that got the other
  // wrong.
  const target = page.locator('[data-testid="unread-item"]').first()
  const targetId = await target.getAttribute('data-item-id')
  // The row actions appear on hover, so a bare click is intercepted by the
  // summary paragraph underneath. `/reader`'s own gates hover first.
  await target.hover()
  await target.locator('[data-testid="mark-read"]').click()
  await page.waitForTimeout(600)

  assert(
    (await page.locator(`[data-item-id="${targetId}"]`).count()) === 0,
    'AC 9: a MANUAL Mark read removes the row from the unread view immediately',
  )
  // The positive control for that removal: the read is real, not a row that
  // merely disappeared. It must now be in Recently read.
  await page.click('[data-testid="nav-recently-read"]')
  await page.waitForTimeout(700)
  assert(
    (await page.locator(`[data-testid="history-item"][data-item-id="${targetId}"]`).count()) === 1,
    'AC 9 positive control: the manually-read row is now in Recently read',
  )
  // And it is reversible from there, which is what makes the mark a toggle
  // rather than a delete.
  await page.locator(`[data-testid="history-item"][data-item-id="${targetId}"] [data-testid="mark-unread"]`).click()
  await page.waitForTimeout(600)
  assert(
    (await page.locator(`[data-testid="history-item"][data-item-id="${targetId}"]`).count()) === 0,
    'AC 9: Mark unread reverses it, so the mark is a toggle rather than a delete',
  )
  await page.click('[data-testid="feed-row-all"]')
  await page.waitForTimeout(600)

  // AC 10 — keyboard: j / k / o / m / s / Esc.
  //
  // Selection is `aria-activedescendant` on the grid, not a per-row tabIndex.
  const activeDescendant = () => page.locator('[data-testid="unread-list"]').getAttribute('aria-activedescendant')

  await page.keyboard.press('j')
  await page.waitForTimeout(200)
  const first = await activeDescendant()
  assert(Boolean(first), 'AC 10: j selects a row', String(first))
  await page.keyboard.press('j')
  await page.waitForTimeout(200)
  const second = await activeDescendant()
  assert(Boolean(second) && second !== first, 'AC 10: j advances the selection', String(second))
  await page.keyboard.press('k')
  await page.waitForTimeout(200)
  assert((await activeDescendant()) === first, 'AC 10: k moves the selection back')

  await page.keyboard.press('o')
  await page.waitForTimeout(800)
  assert((await page.locator('[data-testid="article-sheet"]').count()) === 1, 'AC 10: o opens the article sheet')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  assert((await page.locator('[data-testid="article-sheet"]').count()) === 0, 'AC 10: Esc closes the sheet')

  // `m` is a MANUAL mark, so the row leaves the unread view, exactly as the row
  // toggle does. Asserting a `mark-unread` button appears would be asserting the
  // AUTO behaviour and would pass on a build that got the split wrong.
  const beforeM = await page.locator('[data-testid="unread-item"]').count()
  const selectedRowId = (await activeDescendant())?.replace('reader-opt-', '')
  await page.keyboard.press('m')
  await page.waitForTimeout(600)
  assert(
    (await page.locator(`[data-item-id="${selectedRowId}"]`).count()) === 0,
    'AC 10: m marks the selected row read, and the manual mark removes it',
    `selected: ${selectedRowId}`,
  )
  assert(
    (await page.locator('[data-testid="unread-item"]').count()) === beforeM - 1,
    'AC 10: exactly one row leaves the list',
  )

  // Re-select before `s`: the row `m` acted on is gone, so the selection has to
  // be re-established or `s` has nothing to save.
  await page.keyboard.press('j')
  await page.waitForTimeout(300)
  await page.keyboard.press('s')
  await page.waitForTimeout(400)
  assert((await page.locator('[data-testid="why-input"]').count()) === 1, 'AC 10: s opens the save-with-why prompt')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  assert((await page.locator('[data-testid="why-input"]').count()) === 0, 'AC 10: Esc closes the save prompt')

  // AC 12 — the real sidebar: scope changes, aria-pressed, Recently read.
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')

  const totalRows = await page.locator('[data-testid="unread-item"]').count()
  const feedRows = page.locator('[data-testid="feed-row"]')
  assert((await feedRows.count()) === 2, 'AC 12: both fixture feeds appear in the sidebar tree')

  await feedRows.first().click()
  await page.waitForTimeout(600)
  const scopedRows = await page.locator('[data-testid="unread-item"]').count()
  assert(scopedRows > 0 && scopedRows < totalRows, 'AC 12: a feed row scopes the reading list', `${scopedRows}/${totalRows}`)
  const scopeLabel = await page.locator('[data-testid="scope-strip"]').innerText()
  assert(/verge/i.test(scopeLabel), 'AC 12: the scope strip names the selected feed', scopeLabel.trim())

  await page.click('[data-testid="folder-row"]')
  await page.waitForTimeout(600)
  assert(
    (await page.locator('[data-testid="unread-item"]').count()) === totalRows,
    'AC 12: a folder row scopes to every feed it holds',
  )

  await page.click('[data-testid="feed-row-all"]')
  await page.waitForTimeout(600)
  assert((await page.locator('[data-testid="unread-item"]').count()) === totalRows, 'AC 12: All returns to the river')

  // AC 12 — a SCOPED mark-all zeroes the sidebar badge counts it cleared.
  //
  // ⚠ AC 12, NOT AC 17. AC 17 is "one fixture module, shared with the video", a
  // source-level ordering assertion that lives in `gate-demo-fixture.mjs`, as
  // this file's own header says. Badge counts are AC 12's "badge counts" clause.
  //
  // ⚠ THE SCOPE IS THE WHOLE POINT, and a mark-all at All scope proves nothing
  // here. `listUnread` supplies `folders` and `totalUnread` on an UNSCOPED read
  // only, exactly as the server's own list does, so at All scope the LIST refetch
  // repairs the badges whatever the route did. At a FEED scope that refetch
  // carries neither key, so the badges move only because `demo.tsx`'s
  // `reconcileCounts` asks for them in a read of its own. Delete that call and
  // every badge keeps the value it had before the mark-all until the visitor
  // selects All again.
  //
  // ⚠ DO NOT READ THIS AS "THE ROUTE MUST DO THE ARITHMETIC ITSELF". It did,
  // for three review rounds, and a different inverse was wrong in each of them.
  // `demo.tsx` does no count arithmetic at all now, and re-introducing some is
  // the regression this block exists to catch.
  // ⚠ THE TWO BADGES ARE NOT GUARDED THE SAME WAY, so they are read differently.
  // `ReaderSidebar` guards `all-unread-count` with `totalUnread > 0`, so its
  // absence IS zero. `feed-unread-count` renders unconditionally, including at
  // zero, so it is read INSIDE its own feed row rather than by `.first()` across
  // the tree: a `.first()` read would silently retarget to another feed's badge
  // the moment that guard changes, and fail against a correct build.
  const allBadge = async () => {
    const el = page.locator('[data-testid="all-unread-count"]')
    return (await el.count()) ? Number((await el.innerText()).trim()) : 0
  }
  // ⚠ AN ABSENT FEED BADGE IS A FAILURE, NOT A ZERO, which is the difference
  // between this reader and the All one above it. `ReaderSidebar` renders
  // `feed-unread-count` unconditionally, so the element going missing means the
  // badge or the whole row stopped rendering. Returning 0 there would make
  // "a scoped mark-all zeroes the badge" pass on a build that deleted it.
  const feedBadge = async (row) => {
    const el = row.locator('[data-testid="feed-unread-count"]')
    if ((await el.count()) !== 1) return NaN
    return Number((await el.innerText()).trim())
  }

  const scopedFeedRow = page.locator('[data-testid="feed-row"]').first()
  await scopedFeedRow.click()
  await page.waitForTimeout(700)
  const feedCountBefore = await feedBadge(scopedFeedRow)
  const allCountBefore = await allBadge()
  assert(feedCountBefore > 0, 'AC 12 precondition: the scoped feed carries a non-zero unread badge', `${feedCountBefore}`)

  await page.click('[data-testid="mark-all-read"]')
  await page.waitForTimeout(900)
  const feedCountAfter = await feedBadge(scopedFeedRow)
  assert(
    feedCountAfter === 0,
    'AC 12: a scoped mark-all zeroes the scoped feed badge, which only its own count read can do',
    `${feedCountBefore} -> ${feedCountAfter}`,
  )
  const allCountAfter = await allBadge()
  assert(
    allCountAfter === allCountBefore - feedCountBefore,
    'AC 12: the All badge drops by exactly what the scope held',
    `${allCountBefore} -> ${allCountAfter}, scope held ${feedCountBefore}`,
  )

  // AC 9's other undo. It restores the batch, so the rows AND the badges come
  // back.
  //
  // ⚠ THE BADGES ARE ASSERTED, NOT JUST THE ROWS, and asserting rows alone is
  // what hid the first version of this defect. The Undo has to restore the read
  // state AND leave the badges right; an Undo that reverses only the read state
  // leaves both badges reading zero for the rest of the session, and the row
  // count says nothing about it.
  //
  // ⚠ AND IT IS ASSERTED BEFORE RETURNING TO ALL. Clicking `feed-row-all` runs
  // an UNSCOPED read, which repairs the counts whatever the Undo did, so a check
  // after that point passes on every build.
  const markAllUndo = page.locator('[data-sonner-toast] button:has-text("Undo")')
  assert((await markAllUndo.count()) === 1, 'AC 9: the mark-all confirmation carries an Undo')
  await markAllUndo.click()
  await page.waitForTimeout(1200)
  assert(
    Number(await page.locator('[data-testid="unread-item"]').count()) === feedCountBefore,
    'AC 9: the mark-all Undo returns the scope to the reading list',
    `${await page.locator('[data-testid="unread-item"]').count()} rows`,
  )
  const feedCountUndone = await feedBadge(scopedFeedRow)
  assert(
    feedCountUndone === feedCountBefore,
    'AC 9: the mark-all Undo restores the scoped feed badge it zeroed',
    `${feedCountAfter} -> ${feedCountUndone}, expected ${feedCountBefore}`,
  )
  const allCountUndone = await allBadge()
  assert(
    allCountUndone === allCountBefore,
    'AC 9: the mark-all Undo restores the All badge too',
    `${allCountAfter} -> ${allCountUndone}, expected ${allCountBefore}`,
  )

  // The scoped feed's own item ids, captured while the list IS that feed. They
  // are the oracle for the scope assertion below.
  const scopedFeedItemIds = await page
    .locator('[data-testid="unread-item"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-item-id')).sort())

  // AC 9: an Undo pressed AFTER a scope change must still re-read the scope the
  // visitor is looking at now, not the one that was selected when the toast was
  // raised. The toast lives for six seconds, which is long enough to change
  // scope twice.
  //
  // ⚠ THE SECOND MARK-ALL IS AT ALL SCOPE and the Undo is pressed at FEED scope,
  // so a handler pinned to the scope of its own creation repaints the list with
  // every unread item on the site while the scope strip still names one feed.
  await page.click('[data-testid="feed-row-all"]')
  await page.waitForTimeout(700)
  const allScopeRows = await page.locator('[data-testid="unread-item"]').count()
  await page.click('[data-testid="mark-all-read"]')
  await page.waitForTimeout(900)
  await scopedFeedRow.click()
  await page.waitForTimeout(700)
  await page.locator('[data-sonner-toast] button:has-text("Undo")').click()
  await page.waitForTimeout(1400)
  const rowsAfterScopedUndo = await page.locator('[data-testid="unread-item"]').count()
  assert(
    rowsAfterScopedUndo === feedCountBefore && rowsAfterScopedUndo < allScopeRows,
    'AC 9: an Undo pressed after a scope change re-reads the CURRENT scope',
    `${rowsAfterScopedUndo} rows, feed holds ${feedCountBefore}, All holds ${allScopeRows}`,
  )
  // ⚠ THE ROWS ARE CHECKED AGAINST THE SCOPED FEED'S OWN ITEM IDS, not against
  // the scope strip. The strip says the right thing on every build, because the
  // gate clicked that row moments earlier and nothing about the Undo can move
  // it, so an assertion over the strip cannot fail. What the Undo CAN get wrong
  // is WHICH items come back, so that is what gets asserted.
  const idsAfterScopedUndo = await page
    .locator('[data-testid="unread-item"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-item-id')).sort())
  assert(
    JSON.stringify(idsAfterScopedUndo) === JSON.stringify(scopedFeedItemIds),
    'AC 9: and the rows it brought back are the scoped feed’s own items',
    `got ${idsAfterScopedUndo.join(',')} / expected ${scopedFeedItemIds.join(',')}`,
  )

  // AC 12 — a SAVE at a scoped view moves the badges too.
  //
  // ⚠ A SAVE IS TERMINAL, so it takes an item out of the unread pool exactly as
  // a read does, and the counts have to follow. This is asserted separately from
  // the mark because they are separate functions: the mark's count path was
  // repaired two rounds before the save's, and every other gate saves at All
  // scope, where an unscoped read repairs the tree whatever the route did.
  const feedBeforeSave = await feedBadge(scopedFeedRow)
  const allBeforeSave = await allBadge()
  const saveTarget = page.locator('[data-testid="unread-item"]').first()
  const saveTargetId = await saveTarget.getAttribute('data-item-id')
  await saveTarget.hover()
  await saveTarget.locator('[data-testid="save"]').click()
  await page.waitForSelector(`[data-item-id="${saveTargetId}"] [data-testid="why-input"]`)
  await page.fill(`[data-item-id="${saveTargetId}"] [data-testid="why-input"]`, 'Scoped save.')
  await page.click(`[data-item-id="${saveTargetId}"] [data-testid="confirm-save"]`)
  await page.waitForSelector(`[data-item-id="${saveTargetId}"]`, { state: 'detached', timeout: 8000 })
  await page.waitForTimeout(700)
  const feedAfterSave = await feedBadge(scopedFeedRow)
  const allAfterSave = await allBadge()
  assert(
    feedAfterSave === feedBeforeSave - 1,
    'AC 12: a save at a scoped view drops the scoped feed badge by one',
    `${feedBeforeSave} -> ${feedAfterSave}`,
  )
  assert(
    allAfterSave === allBeforeSave - 1,
    'AC 12: and the All badge with it',
    `${allBeforeSave} -> ${allAfterSave}`,
  )

  await page.click('[data-testid="feed-row-all"]')
  await page.waitForTimeout(700)

  // Recently read is EMPTY on arrival and lists exactly what was auto-read.
  await page.click('[data-testid="nav-recently-read"]')
  await page.waitForTimeout(600)
  assert(
    (await page.locator('[data-testid="nav-recently-read"]').getAttribute('aria-pressed')) === 'true',
    'AC 12: the active nav row reports aria-pressed',
  )
  assert((await page.locator('[data-testid="history-item"]').count()) === 0, 'AC 12: Recently read is empty on arrival')

  await page.click('[data-testid="nav-outbox"]')
  await page.waitForTimeout(400)
  assert(
    (await page.locator('[data-testid="nav-recently-read"]').getAttribute('aria-pressed')) === 'false',
    'AC 12: leaving a view clears its aria-pressed',
  )
  await page.click('[data-testid="feed-row-all"]')
  await page.waitForTimeout(500)

  // ⚠ THE FIXTURE IS RESET BEFORE THE AUTO-READ BLOCK, and the reset is load
  // bearing rather than tidy. The scoped-save block above consumes one of the
  // six fixture items permanently: a save is terminal, so the item is neither
  // unread nor recently read afterwards. The block below is GEOMETRIC, and its
  // arithmetic is written for six 104px rows. At five rows the content is 520px
  // instead of 624px, and there is a band of container heights where the
  // overflow precondition still passes while only ONE row scrolls fully past.
  // The assertion would then fail on a correct build.
  //
  // A reload is the reset, because AC 16 makes it one: nothing `/demo` does
  // survives it. The Recently-read round trip the block depends on happens after
  // this point, so the reload does not weaken it.
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await page.waitForTimeout(400)
  const rowsAfterReset = await page.locator('[data-testid="unread-item"]').count()
  assert(
    rowsAfterReset === totalRows,
    'AC 16 precondition: the reload restores the full fixture before the geometric block',
    `${rowsAfterReset} of ${totalRows}`,
  )
  await page.click('[data-testid="nav-recently-read"]')
  await page.waitForTimeout(500)
  await page.click('[data-testid="feed-row-all"]')
  await page.waitForTimeout(500)

  // Two AUTO-reads, then exactly two rows in Recently read.
  //
  // ⚠ A REAL RIVER SCROLL, NEVER TWO `mark-read` CLICKS. This block drove the
  // manual control while its message said auto-read, so it constrained the one
  // path AC 7 already covers and reported the one AC 12 asks for. The two paths
  // differ in exactly the behaviour under test, and a build that got auto-read
  // wrong passed here.
  //
  // ⚠ AND IT RUNS AFTER A RECENTLY-READ ROUND TRIP, which is the second reason
  // this block sits here rather than on a fresh page. `ReaderItemList` unmounts
  // for Recently read and for Outbox, so the scroll container the observer was
  // built over is detached, and nothing re-creates the observer on the way back
  // unless the effect depends on `view`. It did not: River was silently dead for
  // the rest of the session, and every other AC block missed it because each one
  // starts on a fresh navigation.
  await page.setViewportSize({ width: 1440, height: 420 })
  await page.waitForTimeout(500)
  const returnedList = page.locator('[data-testid="unread-list"]')
  const returnedOverflow = await returnedList.evaluate((el) => el.scrollHeight - el.clientHeight)
  // ⚠ 240, NOT 200, AND THE NUMBER IS THE ONE THE BLOCK SCROLLS TO. `scrollTo`
  // clamps at `scrollHeight - clientHeight`, so an overflow between 208 and 240
  // leaves the scroll short of the 240 this block asks for, and only ONE row
  // clears the container's top edge. The assertion below would then fail on a
  // correct build. A precondition that does not bound what the block needs is
  // the same defect as an assertion that does not constrain what it names.
  assert(
    returnedOverflow >= 240,
    'AC 12 precondition: the list scrolls far enough to carry two rows past the top edge',
    `${Math.round(returnedOverflow)}px of overflow, 240 needed`,
  )
  // Settle, then scroll from 0 in a second step, for the same reason the AC 7
  // block does: auto-mark fires only for a row that WAS intersecting and then
  // exits upward, so the observer's first callback has to have run.
  await page.waitForTimeout(600)
  await returnedList.evaluate((el) => el.scrollTo({ top: 0 }))
  await page.waitForTimeout(500)
  // Two comfortable rows are 208px, so 240 puts exactly the first two fully
  // above the container's top edge and leaves the third's bottom below it.
  await returnedList.evaluate((el) => el.scrollTo({ top: 240 }))
  await page.waitForTimeout(900)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.click('[data-testid="nav-recently-read"]')
  await page.waitForTimeout(700)
  assert(
    (await page.locator('[data-testid="history-item"]').count()) === 2,
    'AC 12: Recently read lists two items after two are AUTO-read, on a list returned to from another view',
    `${await page.locator('[data-testid="history-item"]').count()} rows`,
  )

  // AC 13 — the real article sheet.
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await page.locator('[data-testid="open-item"]').first().click()
  await page.waitForSelector('[data-testid="article-sheet"]')

  const sheet = page.locator('[data-testid="article-sheet"]')
  assert(await sheet.isVisible(), 'AC 13: the sheet opens')
  assert((await sheet.getAttribute('role')) === 'dialog', 'AC 13: the sheet is a dialog')
  assert((await sheet.getAttribute('aria-modal')) === 'true', 'AC 13: the sheet stays modal')
  assert((await page.locator('[data-testid="close-article"]').count()) === 1, 'AC 13: the sheet carries a close control')
  assert((await page.locator('[data-testid="mark-read-top"]').count()) === 1, 'AC 13: the sheet carries the mark-read toggle')
  assert((await page.locator('[data-testid="read-time"]').count()) === 1, 'AC 13: the sheet reports a read-time estimate')
  assert(/\d+ of \d+/.test(await sheet.innerText()), 'AC 13: the sheet carries the "N of total" pager')

  // ⚠ "ADVANCES" MEANS THE ARTICLE CHANGED, not that the sheet is still on
  // screen. Asserting visibility alone passes on a build where `navigateSheet`
  // returns early and nothing moves, which is precisely the state an unanchored
  // pager leaves the sheet in.
  const sheetHeading = () => sheet.locator('h2, h1').first().innerText()
  const titleBeforeNext = await sheetHeading()
  const pagerBeforeNext = (await sheet.innerText()).match(/\d+ of \d+/)?.[0] ?? ''
  await page.click('[data-testid="next-article"]')
  await page.waitForTimeout(900)
  assert(await sheet.isVisible(), 'AC 13: the pager advances without closing the sheet')
  const titleAfterNext = await sheetHeading()
  const pagerAfterNext = (await sheet.innerText()).match(/\d+ of \d+/)?.[0] ?? ''
  assert(
    titleAfterNext !== titleBeforeNext,
    'AC 13: the pager loads the NEXT article, not merely leaves the sheet open',
    `${titleBeforeNext} -> ${titleAfterNext}`,
  )
  assert(
    pagerAfterNext !== pagerBeforeNext && /\d+ of \d+/.test(pagerAfterNext),
    'AC 13: the pager counter advances with it',
    `${pagerBeforeNext} -> ${pagerAfterNext}`,
  )

  // AC 13 — marking read from INSIDE the sheet must not unanchor the pager.
  //
  // ⚠ THE ROW STAYS LISTED WHILE IT IS THE OPEN ARTICLE, dimmed, and the
  // removal is deferred until the sheet moves on. `sheetIdx` is derived by
  // looking the open item up in the unread list, so a build that removes the row
  // at mark time makes that index `-1`: the "N of total" counter stops rendering
  // and BOTH pager buttons go disabled, which is AC 13's pager gone.
  //
  // The arrow keys are deliberately NOT asserted here. AC 10 scopes `/demo`'s
  // keyboard to j/k/o/m/s/Esc, and the route wires no arrow handler at all, so
  // an arrow assertion would fail on a correct build.
  // ⚠ IT TOLERATES A CLOSED SHEET RATHER THAN HANGING ON ONE. `sheet.innerText()`
  // auto-waits 30 seconds and then throws, so a build that closes the sheet when
  // it should not turns a one-line assertion failure into an opaque `gate threw:
  // Timeout 30000ms` half a minute later. Returning the empty string fails the
  // comparison immediately and names which assertion noticed.
  const pagerNow = async () => {
    const text = await sheet.innerText({ timeout: 2000 }).catch(() => '')
    return text.match(/\d+ of \d+/)?.[0] ?? ''
  }
  const pagerBeforeMark = await pagerNow()
  await page.click('[data-testid="mark-read-top"]')
  await page.waitForTimeout(800)
  assert(
    (await pagerNow()) === pagerBeforeMark,
    'AC 13: marking read from the sheet keeps the pager anchored',
    `${pagerBeforeMark} -> ${await pagerNow()}`,
  )
  assert(
    (await page.locator('[data-testid="next-article"]').isDisabled()) === false,
    'AC 13: the next control stays enabled after a mark from the sheet',
  )
  const titleBeforePagerAfterMark = await sheetHeading()
  await page.click('[data-testid="next-article"]')
  await page.waitForTimeout(900)
  assert(
    (await sheetHeading()) !== titleBeforePagerAfterMark,
    'AC 13: the pager still advances after a mark from the sheet',
    `${titleBeforePagerAfterMark} -> ${await sheetHeading()}`,
  )

  // ⚠ A SAVE FROM THE SHEET IS A SECOND APPLY, and it needs its own case. The
  // mark's deferral above says nothing about the save's: the two are separate
  // functions, and `runSave` removed the open article's row unconditionally
  // while `mark` had already been fixed. Every other gate saves from a LIST row,
  // where the deferral branch is never entered at all.
  const pagerBeforeSheetSave = await pagerNow()
  // ⚠ THE ARTICLE MUST BE UNREAD BEFORE THE SAVE, or the in-window assertion
  // below is vacuous: a toggle already reading "Mark unread" reads that way on a
  // build with no optimistic stamp at all. It is unread today because the pager
  // moved to a fresh article, and nothing states that, so a reorder anywhere
  // above would silently disarm the assertion rather than fail it.
  const toggleBeforeSheetSave = await page.locator('[data-testid="mark-read-top"]').getAttribute('aria-label')
  assert(
    toggleBeforeSheetSave === 'Mark read',
    'AC 28 precondition: the article is unread before the save',
    `toggle reads "${toggleBeforeSheetSave}"`,
  )
  await page.click('[data-testid="save-top"]')
  await page.waitForSelector('[data-testid="article-sheet"] [data-testid="why-input"]', { timeout: 4000 })
  await page.fill('[data-testid="article-sheet"] [data-testid="why-input"]', 'Saved from inside the sheet.')
  // NOT awaited: the removal, deferred or not, happens at confirm time, so the
  // window to sample is the adapter's settle delay. Awaiting the click first
  // would measure only the settled state, which is what a non-optimistic build
  // also produces.
  const sheetSaveClick = page.click('[data-testid="article-sheet"] [data-testid="confirm-save"]')
  // ⚠ SYNCHRONISED ON THE IN-FLIGHT AFFORDANCE, NOT ON A TIMER. A fixed wait is
  // measured from when the click COMMAND is issued, and `page.click` resolves a
  // selector, checks actionability and scrolls into view over separate round
  // trips before it dispatches. On a loaded machine the dispatch lands after the
  // sample, and the assertion then measures the pre-save pager and passes on
  // every build. The affordance's count going up is the page telling us the save
  // is genuinely in flight, and the window it opens is the adapter's own settle
  // delay.
  const sheetSaveInFlight = await page
    .waitForFunction(
      () => Number(document.querySelector('[data-testid="optimistic-inflight"]')?.getAttribute('data-count')) >= 1,
      { timeout: 3000 },
    )
    .then(() => true)
    .catch(() => false)
  assert(sheetSaveInFlight, 'AC 13 precondition: the sheet save is observably in flight')
  const pagerDuringSheetSave = await pagerNow()
  assert(
    pagerDuringSheetSave === pagerBeforeSheetSave,
    'AC 13: saving from the sheet keeps the pager anchored while the save settles',
    `${pagerBeforeSheetSave} -> ${pagerDuringSheetSave}`,
  )

  // ⚠ THE READ STATE IS SAMPLED HERE, INSIDE THE WINDOW, and sampling it after
  // the settle instead is worth nothing. AC 28's property is that the gate must
  // FAIL when the optimistic path is removed, for the save as well as the mark.
  // A build that stamps the read state only when the adapter answers produces
  // identical DOM one settle later, so a post-settle read passes on both.
  //
  // This was got wrong once, and the wrong version was reported as a passing
  // mutation control: deleting only the `setStateById` line left
  // `optimisticReadAt` holding a timestamp, so the success-path reconcile
  // declined to write and the post-settle assertion did fail. Deleting the whole
  // stamp leaves `optimisticReadAt` null, the reconcile's guard then matches,
  // and the adapter's own answer lands after settle. A control that kills one
  // spelling of a defect is not a control on the defect.
  // ⚠ THE PROMPT IS ALREADY CLOSED AT THIS INSTANT, and nothing asserted that
  // until review round 13. `doSave` clears `savingItemId` BEFORE awaiting the
  // mutation, per `riverbed-optimistic-mutations.md`'s AC 11, so the prompt goes
  // at confirm time rather than when the adapter answers. Restoring the old
  // placement leaves TWO `save-prompt` elements standing at this sample point,
  // and every gate stayed green, which is how the divergence survived twelve
  // rounds.
  //
  // ⚠ ONLY THE DEFERRED PATH CAN CARRY THIS CLAIM. A list-row save removes the
  // row, and the row takes its prompt with it, so the same assertion there is
  // vacuous. `/reader`'s `gate-optimistic-save.mjs` records the identical trap
  // and puts its own copy on its deferred case for the same reason.
  assert(
    (await page.locator('[data-testid="save-prompt"]').count()) === 0,
    'AC 11 (optimistic-mutations): the save prompt closes at confirm, not when the adapter answers',
  )

  const toggleDuringSheetSave = await page.locator('[data-testid="mark-read-top"]').getAttribute('aria-label')
  assert(
    toggleDuringSheetSave === 'Mark unread',
    'AC 28: the save paints the read state BEFORE the adapter settles',
    `toggle reads "${toggleDuringSheetSave}" while in flight`,
  )

  await sheetSaveClick
  await page.waitForTimeout(900)

  // ⚠ THE SHEET STAYS OPEN AFTER A SAVE, and that is `/reader`'s behaviour
  // rather than a demo choice. `reader.tsx`'s save defers the row out of the
  // list "so prev/next stays anchored" and never closes the sheet; the reader
  // pages on or presses Esc when they are ready. `/demo` closed it until
  // 2026-08-10, which ejected a visitor to the list mid-read and made the
  // deferral pointless, because the flush effect fired immediately.
  //
  // This assertion is also what keeps the Escape assertion below REAL. A build
  // that closes the sheet on save leaves nothing open to press Escape against,
  // and "the sheet is closed" then passes whatever Escape does.
  assert(
    (await page.locator('[data-testid="article-sheet"]').count()) === 1,
    'AC 13: a save from the sheet leaves the sheet open, as /reader does',
  )
  const pagerAfterSheetSave = await pagerNow()
  assert(
    pagerAfterSheetSave === pagerBeforeSheetSave,
    'AC 13: and the pager is still anchored after it settles',
    `${pagerBeforeSheetSave} -> ${pagerAfterSheetSave}`,
  )

  // ⚠ AND IT IS STILL READ AFTER THE SETTLE. The in-flight sample above proves
  // the optimistic paint; this one proves the reconcile did not undo it, which
  // is a different claim and has its own failure mode. Both are needed: the
  // first fails on a build that stamps late, the second on a build whose
  // success-path reconcile writes the adapter's answer over a good stamp.
  //
  // The sheet's toggle is the observable: it is one control whose LABEL flips
  // with the read state, so reading the label is reading `stateById`.
  const toggleLabelAfterSave = await page.locator('[data-testid="mark-read-top"]').getAttribute('aria-label')
  assert(
    toggleLabelAfterSave === 'Mark unread',
    'AC 14: a save from the sheet marks the article read',
    `toggle reads "${toggleLabelAfterSave}"`,
  )

  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  assert((await page.locator('[data-testid="article-sheet"]').count()) === 0, 'AC 13: Esc closes the sheet')
} catch (error) {
  failures += 1
  console.error('gate threw:', error?.message || error)
} finally {
  await browser.close()
}

if (failures > 0) {
  console.error(`gate-demo-reading: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-demo-reading: all assertions passed')
