// Demo-parity Phase 3, Step 8 gate: every manifest module flagged `rendersDom`
// actually RENDERS on `/demo` at runtime (AC 26(b)).
//
// ⚠ THIS IS THE HALF AN IMPORT-GRAPH WALK CANNOT DO, and the reason AC 26 has
// two of them. `gate-module-boundary.mjs` proves `demo.tsx` REACHES all 22
// manifest modules, which is a statement about edges in the graph. An edge does
// not mean the module renders: a route can import a module, render its markup
// inline instead, and satisfy the walk completely. This gate drives the page and
// requires each module's own testid to appear.
//
// ⚠ THE MANIFEST IS THE ORACLE, NOT A LIST IN THIS FILE. The gate reads
// `src/app/_frontend/reader-modules.json`, takes every entry with
// `rendersDom: true`, and finishes by asserting that the sequence below reached
// EVERY ONE of them. Hard-coding the list here would make adding a module to the
// manifest a silent no-op in the one gate whose job is to notice. The coverage
// assertion at the end is what makes this file self-checking.
//
// ⚠ FIVE MODULES RENDER ONLY UNDER A CONDITION, and the spec names them: a save
// prompt during a save, the reading pane in the article sheet, the sheet itself
// with an item open, the empty state on an emptied list, and the grid card in
// grid layout. The sequence exists to reach exactly those; the rest are present
// on load. A gate that only loaded the page would pass on eleven of sixteen and
// report success.
//
// ⚠ TWO OF THE SIXTEEN ASSERTIONS BELOW ARE WEAKER THAN THE REST, AND THE GATE
// SAYS WHICH. An earlier version of this header claimed `gate-module-boundary`'s
// AC 1(f) already guaranteed a testid could only be satisfied by its own
// module's markup. It does not. AC 1(f) checks two different things: that no two
// manifest ENTRIES DECLARE the same testid, and that each declared testid occurs
// in its own file. Neither says the literal occurs ONLY there.
//
// Measured from source: `open-item` is declared by `ArticleCardBody.tsx` and
// also rendered by `ReaderRow.tsx`, `ReaderArticleSheet.tsx` and `GridCard.tsx`;
// `unread-item` is declared by `ReaderRow.tsx` and also rendered by
// `GridCard.tsx`. So for those two, a build that inlined the module's markup
// while keeping the import would satisfy both this gate and the boundary walk.
// The spec names `open-item` as exactly this hazard.
//
// Renaming a product testid is out of this phase's reach: they are selected by
// `/reader` gates too, and AC 2 says that route does not move. What IS in reach
// is refusing to let the set GROW, so the check below pins it. A new module
// sharing a manifest testid fails this gate and has to be a decision.
//
// RUNTIME multiplicity is a separate thing and is not asserted at all:
// `unread-item` legitimately renders six times at once. This gate owns presence.
//
// Navigates only to `/demo`, so it is NOT an AC 2 suite member.
//
// MUTATION CONTROL, run at step 8 and recorded in the phase file: delete a
// module's testid from its own component and require this gate to name that
// module and fail.
//
// Env: BASE_URL.
import { chromium } from 'playwright'
import { existsSync, readFileSync } from 'node:fs'
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const MANIFEST = process.env.READER_MANIFEST || 'src/app/_frontend/reader-modules.json'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let failures = 0
const assert = (cond, m, detail = '') => {
  if (cond) console.log(`ok: ${m}${detail ? ` (${detail})` : ''}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}${detail ? ` (${detail})` : ''}`)
  }
}

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'))
const declared = (manifest.modules ?? [])
  .filter((m) => m.rendersDom)
  .map((m) => ({ name: m.path.split('/').pop(), testid: m.testid }))

// A declared `rendersDom` entry with no testid cannot be checked at all, and the
// spec requires every one of them to carry a stable unique one. Reported here
// rather than skipped, because skipping is how a module disappears from this
// gate's coverage without anyone deciding it should.
const untestable = declared.filter((d) => !d.testid)
assert(untestable.length === 0, 'every rendersDom module declares a testid', untestable.map((d) => d.name).join(', ') || 'all declared')

// The two manifest testids that more than one manifest module renders today,
// measured rather than assumed. Named here so the set is a pin: growing it fails
// the assertion below, which is the only lever this phase has over the hazard
// described in the header.
//
// ⚠ THE SCAN BELOW READS MODULE SOURCE, AND IT IS KEPT AS A DELIBERATE
// STRUCTURAL CHECK (RVBD #106). The rule is "no two manifest modules render the
// same testid", and the rendered page cannot state it: a testid in the DOM
// carries no record of which module emitted it, so /demo looks identical whether
// one module renders `open-item` or three do. That ambiguity IS the hazard this
// pin exists for, because it is what lets a module drop out of this gate's
// coverage while another module's element keeps answering for it. Source is the
// only place the authorship of a testid is visible.
const KNOWN_SHARED_TESTIDS = ['open-item', 'unread-item']

{
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const all = manifest.modules ?? []
  const shared = []
  for (const m of all) {
    if (!m.testid) continue
    const others = all
      .filter((o) => o.path !== m.path && existsSync(o.path) && strip(readFileSync(o.path, 'utf8')).includes(`data-testid="${m.testid}"`))
      .map((o) => o.path.split('/').pop())
    if (others.length) shared.push({ testid: m.testid, owner: m.path.split('/').pop(), others })
  }
  const names = shared.map((s) => s.testid).sort()
  const expected = [...KNOWN_SHARED_TESTIDS].sort()
  assert(
    names.length === expected.length && names.every((n, i) => n === expected[i]),
    'the set of manifest testids rendered by more than one manifest module has not grown',
    shared.length ? shared.map((s) => `${s.testid} (${s.owner} + ${s.others.join(', ')})`).join('; ') : 'none shared',
  )
}

console.log(`gate-demo-modules — ${declared.length} rendersDom module(s) to reach on /demo\n`)

/** Which manifest testids this run actually asserted. Drives the coverage check. */
const seen = new Set()

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()

/** Assert a manifest testid is present right now, and record that it was reached. */
const present = async (testid, when) => {
  const n = await page.locator(`[data-testid="${testid}"]`).count()
  const owner = declared.find((d) => d.testid === testid)
  assert(n > 0, `AC 26(b): ${owner ? owner.name : testid} renders (${testid}) ${when}`, `${n} node(s)`)
  if (n > 0) seen.add(testid)
}

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="unread-item"]')
  await sleep(600)

  for (const testid of ['reader-shell', 'reader-sidebar', 'reader-toolbar', 'scope-strip', 'reader-action-bar', 'unread-list', 'unread-item', 'open-item', 'feed-favicon']) {
    await present(testid, 'on load')
  }

  await page.click('[data-testid="layout-grid"]')
  await sleep(700)
  await present('grid-card', 'in grid layout')
  await page.click('[data-testid="layout-list"]')
  await sleep(700)

  await page.locator('[data-testid="open-item"]').first().click()
  await page.waitForSelector('[data-testid="article-sheet"]')
  await sleep(700)
  await present('article-sheet', 'with an item open')
  await present('article-view', 'inside the open sheet')
  await present('sheet-hint', 'inside the open sheet')

  await page.click('[data-testid="article-sheet"] [data-testid="save"]')
  await page.waitForSelector('[data-testid="save-prompt"]', { timeout: 5000 }).catch(() => {})
  await sleep(400)
  await present('save-prompt', 'during a save')

  // Leave the save uncommitted, so the pool below is untouched by it.
  await page.keyboard.press('Escape')
  await sleep(400)
  await page.keyboard.press('Escape')
  await sleep(600)

  await page.click('[data-testid="nav-outbox"]')
  await sleep(700)
  await present('outbox-list', 'in the outbox view')

  await page.click('[data-testid="nav-recently-read"]')
  await sleep(700)
  await present('history-list', 'in the recently-read view')

  // Reached by emptying a scope rather than by finding one already empty: the
  // fixture ships every feed with unread items, so "already empty" is a state
  // this route cannot start in.
  await page.click('[data-testid="feed-row-all"]')
  await sleep(700)
  await page.click('[data-testid="feed-row"][data-feed-id="feed-triage"]')
  await sleep(700)
  const before = await page.locator('[data-testid="unread-item"]').count()
  for (let i = 0; i < before + 2; i++) {
    const row = page.locator('[data-testid="unread-item"]').first()
    if ((await row.count()) === 0) break
    await row.hover()
    const mark = row.locator('[data-testid="mark-read"]')
    if ((await mark.count()) === 0) break
    await mark.click()
    await sleep(500)
  }
  await sleep(600)
  await present('empty-state', 'once the scope is emptied')

  const missed = declared.filter((d) => d.testid && !seen.has(d.testid))
  assert(
    missed.length === 0,
    `AC 26(b): the sequence reached every rendersDom module in the manifest (${declared.length})`,
    missed.length ? `NOT reached: ${missed.map((d) => `${d.name} (${d.testid})`).join(', ')}` : `all ${seen.size} reached`,
  )
} catch (err) {
  failures += 1
  console.error(`FAIL: the gate threw before finishing: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
} finally {
  await browser.close()
}

console.log(failures === 0 ? '\ngate-demo-modules: PASS' : `\ngate-demo-modules: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
