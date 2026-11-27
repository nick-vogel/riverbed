// v1.5 Phase 3 Step 1 gate: src/fixtures/demoData.ts is pure data + types
// only. Zero imports from server code or the Payload runtime — it must be
// consumable by the Phase 4 Remotion bundler, which runs its own webpack
// with no access to this app's server modules.
//
// Phase 2 (capture format) adds `articleBodyMarkdown`: each item's body
// pre-converted to markdown in Node, so /demo and the video can show real
// article content without either of them bundling the server-only converter.
// That is a GENERATED field and can go stale silently, so the drift check is
// delegated to src/fixtures/demoData.test.ts at the end of this file.
//
// ⚠ THE DATA IS IMPORTED, NOT GREPPED (RVBD #106). Nearly every assertion here
// used to be a regex over the source text, which states the shape of the file
// rather than the value the fixture actually exports: a reformat broke a passing
// assertion and a correct-looking literal in a commented-out block satisfied one.
// The module is plain data with no imports, and this repository requires Node
// >= 24.15.0, whose native type stripping loads a `.ts` module with no bundler
// and no transpile step. So the gate reads the real arrays.
//
// THE IMPORT IS ALSO THE PURITY ASSERTION, and it is a stronger one than the
// scan below it. Loading the module in a bare Node process, outside Vite and
// outside Payload, is precisely the condition the Remotion bundler imposes; a
// server-side import in this file would have to survive that, and Payload's does
// not.
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const path = 'src/fixtures/demoData.ts'
const src = readFileSync(path, 'utf8')

// The load itself is the purity check: bare Node, no bundler, no Vite, no
// Payload. It prints no `ok:` line, because "it did not throw" states no rule —
// a module that fails to load here takes the three assertions below with it, and
// they are the ones that say something. See the header.
const { DEMO_FOLDERS, DEMO_FEEDS, DEMO_ITEMS } = await import(`../${path}`)

// `DEMO_ITEMS` is deliberately absent from this pair, and adding it back is the
// obvious "fix" to resist: the `>= 5` assertion further down states its count
// rule and subsumes a `> 0` one, and one rule gets one assertion (the global
// rule `tests-state-a-rule`). `DEMO_FOLDERS` and `DEMO_FEEDS` have no such
// stronger partner, so their count rule is stated here.
assert(Array.isArray(DEMO_FOLDERS) && DEMO_FOLDERS.length > 0, `exports a non-empty DEMO_FOLDERS array (${DEMO_FOLDERS.length})`)
assert(Array.isArray(DEMO_FEEDS) && DEMO_FEEDS.length > 0, `exports a non-empty DEMO_FEEDS array (${DEMO_FEEDS.length})`)

// ⚠ THE FIVE ASSERTIONS BELOW READ SOURCE, DELIBERATELY (RVBD #106).
//
// They are about TYPES, and a type has no run-time existence at all: the import
// above returns three arrays and nothing else, so no observation of the loaded
// module can say whether `DemoFolder` is declared or whether the file borrowed
// `UnreadItem` from `reader.tsx`. `pnpm typecheck` reaches `DemoItem`, because
// `readerFixtureAdapter.ts` imports it, but nothing imports `DemoFolder` or
// `DemoFeed`, so deleting either is silent everywhere else in the repository.
// Source is the only instrument that exists for this rule.
//
// The "no imports at all" scan is kept for the same reason, one level weaker:
// the load above proves the graph is clean TODAY, on this Node. The scan states
// the rule the file is held to, and names it in the failure message.
const importLines = src.split('\n').filter((l) => /^\s*import\b/.test(l))
assert(importLines.length === 0, `no import statements at all in ${path} (found ${importLines.length})`)
assert(/export type DemoFolder\b/.test(src), 'declares its own DemoFolder type')
assert(/export type DemoFeed\b/.test(src), 'declares its own DemoFeed type')
assert(/export type DemoItem\b/.test(src), 'declares its own DemoItem type')
// Deliberately NOT reusing reader.tsx's inline unexported types (UnreadItem,
// FolderRow, etc.) — the plan requires demoData.ts define its own.
assert(!/UnreadItem|FolderRow/.test(src), 'does not reference reader.tsx-only type names')

// At least one river-mode and one triage-mode feed, so both flows are demoable.
assert(DEMO_FEEDS.some((f) => f.mode === 'river'), "at least one feed with mode: 'river'")
assert(DEMO_FEEDS.some((f) => f.mode === 'triage'), "at least one feed with mode: 'triage'")

// Every item carries a stored articleBody (no live fetch needed to view it) and
// the generated markdown beside it.
// The `Array.isArray` half is what makes the `.length` read mean anything: a
// non-array export would give `undefined >= 5`, which is false but names the
// wrong rule in the failure message.
assert(Array.isArray(DEMO_ITEMS) && DEMO_ITEMS.length >= 5, `exports a DEMO_ITEMS array of at least 5 demo items (found ${DEMO_ITEMS.length})`)
const withoutBody = DEMO_ITEMS.filter((i) => typeof i.articleBody !== 'string' || i.articleBody.length === 0)
assert(withoutBody.length === 0, `every item carries a non-empty articleBody (missing: ${withoutBody.map((i) => i.id).join(', ') || 'none'})`)
const withoutMarkdown = DEMO_ITEMS.filter((i) => typeof i.articleBodyMarkdown !== 'string' || i.articleBodyMarkdown.length === 0)
assert(
  withoutMarkdown.length === 0,
  `every item carries a non-empty generated articleBodyMarkdown (missing: ${withoutMarkdown.map((i) => i.id).join(', ') || 'none'})`,
)

// The named golden-oracle fixture item (river-1) that Step 2's capture diff
// gate is built against — its field values must stay stable.
const river1 = DEMO_ITEMS.find((i) => i.id === 'river-1') ?? null
assert(river1 !== null, "golden-oracle fixture item 'river-1' present")
assert(river1?.title === "Apple's next chip is a bet on on-device AI", `river-1 title matches the golden fixture (got ${JSON.stringify(river1?.title)})`)
assert(river1?.url === 'https://www.theverge.com/apple-next-chip-on-device-ai', `river-1 url matches the golden fixture (got ${JSON.stringify(river1?.url)})`)
assert(river1?.publishedAt === '2026-01-15T00:00:00.000Z', `river-1 publishedAt matches the golden fixture (got ${JSON.stringify(river1?.publishedAt)})`)
// Followed through the item's OWN feedId, so a fixture that renamed the feed or
// repointed the item is caught. The old scan asked only whether the string 'The
// Verge' appeared anywhere in the file.
const river1Feed = DEMO_FEEDS.find((f) => f.id === river1?.feedId) ?? null
assert(
  river1Feed?.title === 'The Verge',
  `river-1's feed title matches the golden fixture's 'source' field (got ${JSON.stringify(river1Feed?.title)})`,
)

// AC 17 (demo parity, Phase 2): POSITIONAL ORDER IS A CONTRACT.
//
// `video/Walkthrough.tsx` indexes `DEMO_FEEDS[0]`, `DEMO_FEEDS[1]`,
// `DEMO_ITEMS[0]` and `DEMO_ITEMS[1]` POSITIONALLY, and both are plain arrays
// rather than tuples — so a reorder is type-identical, `pnpm typecheck` says
// nothing, and the video silently changes content. Nothing else in the repo
// would notice, which is why this assertion exists here rather than in a test
// beside the video.
//
// The identities are pinned by `id`, not by title: a copy edit to a headline is
// allowed and must not fail this, while a reorder must.
assert(DEMO_FEEDS[0]?.id === 'feed-river', `AC 17: DEMO_FEEDS[0] is still feed-river (got ${DEMO_FEEDS[0]?.id})`)
assert(DEMO_FEEDS[1]?.id === 'feed-triage', `AC 17: DEMO_FEEDS[1] is still feed-triage (got ${DEMO_FEEDS[1]?.id})`)
assert(DEMO_ITEMS[0]?.id === 'river-1', `AC 17: DEMO_ITEMS[0] is still river-1 (got ${DEMO_ITEMS[0]?.id})`)
assert(DEMO_ITEMS[1]?.id === 'river-2', `AC 17: DEMO_ITEMS[1] is still river-2 (got ${DEMO_ITEMS[1]?.id})`)

// Drift: the checked-in markdown must equal a fresh conversion of its
// articleBody. Run through vitest rather than inline here, because a .mjs
// script cannot import the TypeScript converter without Node's native type
// stripping, which carries a Node-version floor CI would be subject to. vitest
// transpiles it through its own pipeline, so this runs on any Node. Same
// shell-out shape gate-templates.mjs uses for the captureTemplate unit test.
try {
  execSync('pnpm vitest run demoData --reporter=dot', { stdio: 'inherit', cwd: process.cwd() })
  console.log('ok: demoData.test.ts — articleBodyMarkdown matches a fresh Node-side conversion')
} catch {
  failures += 1
  console.error('FAIL: articleBodyMarkdown is stale — re-run `node scripts/gen-demo-markdown.mjs`')
}

if (failures > 0) {
  console.error(`gate-demo-fixture: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-demo-fixture: all assertions passed')
