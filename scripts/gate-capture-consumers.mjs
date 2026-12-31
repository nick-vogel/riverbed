// Phase 2 Step 3 gate (AC 8): the capture template's non-server consumers move
// in lockstep with src/lib/captureDefaults.ts.
//
// ⚠ THE HAND-COPY COMPARISON IS GONE, WITH ITS SUBJECT (RVBD #115 part 4).
// `reader.tsx` carried a byte-for-byte copy of `DEFAULT_BODY_TEMPLATE` and
// `DEFAULT_FILENAME_PATTERN` because importing them was believed to drag Payload
// collection code into the client bundle. It does not: `captureDefaults.ts` is a
// zero-import module, `gate-demo.mjs` holds it to that, and the reader now
// imports it like every other consumer. There is no second copy left to compare,
// so the comparison, its textual extractor and its two preconditions were
// deleted rather than re-pointed at nothing.
//
// What survives is what still has a subject:
//   - the shipped default carries the phase-2 tokens;
//   - no browser-bundled consumer reaches the server-only converter;
//   - the demo kept no second capture path;
//   - the video no longer concatenates onto the rendered template.
//
// The other consumers are covered by real gates elsewhere and are checked here
// only for the property no other gate can see:
//   - src/app/_frontend/DemoPage.tsx -> gate-demo.mjs (golden capture diff)
//   - video/Walkthrough.tsx       -> video/Walkthrough.test.ts (body once) +
//                                    a real Remotion bundle
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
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

// The value the product actually ships, imported rather than regexed out of the
// source. `captureDefaults.ts` is plain data with no imports and this repository
// requires Node >= 24.15.0, whose native type stripping loads a `.ts` module
// with no bundler.
const { DEFAULT_BODY_TEMPLATE: serverDefault } = await import('../src/lib/captureDefaults.ts')

// A rule about the SHIPPED default, not a guard on an extractor that no longer
// exists: the phase-2 capture format carries the article body and the extraction
// note, and a default template without those tokens silently reverts every new
// user to the content-less format.
assert(
  serverDefault.includes('{{title}}') && serverDefault.includes('{{content}}') && serverDefault.includes('{{extraction}}'),
  'the shipped default template carries the phase-2 tokens ({{title}}, {{content}}, {{extraction}})',
)

// Bundle purity. A DELIBERATE STRUCTURAL CHECK, kept as one under RVBD #106:
// the rule is about what a bundler RESOLVES, and the only bundler that would
// prove it at run time is Remotion's own webpack at `pnpm video:render`, minutes
// of rendering long after this phase closes. The converter is server-only
// (turndown ships a `browser` field but no `exports` field, so which build a
// bundler picks is not reliably controllable), and every file below is compiled
// by a browser bundler — Vite for the reader, the demo and the adapter,
// Remotion's webpack for the video.
// Matched against IMPORT STATEMENTS, not against any mention of the module:
// both files legitimately name the converter in a comment explaining why they
// must not import it, and a substring check would fail on the explanation
// itself. Covers static imports and dynamic import() alike.
//
// ⚠ THE DEMO'S CAPTURE MOVED, and this list moved with it (demo-parity phase 2,
// AC 14). `demo.tsx` used to build the capture itself and render it into an
// inline `<pre>`; it is now the real reader driving `readerFixtureAdapter.ts`,
// and the adapter is what calls `renderBody` over `articleBodyMarkdown`. Both
// files still reach the browser bundle, so BOTH are checked for purity — the
// route no longer sources the markdown, but it must still never pull the
// server-only converter in.
const SERVER_ONLY_MODULES = ['articleToMarkdown', 'turndown', 'noteCheck', 'settleNote', 'micromark']

// ⚠ `reader.tsx` JOINED THIS LIST when it stopped hand-copying the defaults
// (RVBD #115 part 4). It is browser-bundled and it now imports
// `captureDefaults.ts` directly, so the bundle-purity worry the hand copy was
// built around is answered HERE, by assertion, instead of by a second copy.
//
// ⚠ EVERY FILE EACH ENTRY REACHES IS SCANNED, not the entry alone: an import one
// level down puts the converter in the bundle just the same. The import graph is
// `measure-module-graph.mjs`'s, the one `gate-module-boundary.mjs` reads. That
// tool walks `src/` only, so the video is entered through its own files and the
// `src/` modules they import.
const specifiersOf = (src) =>
  [
    ...src.matchAll(/^\s*(?:import|export)\s[^'"]*from\s*['"]([^'"]+)['"]/gm),
    ...src.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm),
    ...src.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
    ...src.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
  ].map((m) => m[1])
/** Each entry's reachable `src/` files. One call for all of them: a call parses all of `src/`. */
const reachedFrom = (entries) => {
  const out = execFileSync(
    'node',
    ['scripts/measure-module-graph.mjs', ...entries.flatMap((entry) => ['--from', entry])],
    { encoding: 'utf8' },
  )
  const reached = Object.fromEntries(entries.map((entry) => [entry, []]))
  let entry
  for (const l of out.split('\n')) {
    entry = /^Graph from (\S+)/.exec(l)?.[1] ?? entry
    const file = /^ {2}(src\/\S+)/.exec(l)?.[1]
    if (file) reached[entry].push(file)
  }
  return reached
}
const resolveTs = (base) => ['.ts', '.tsx'].map((ext) => base + ext).find((path) => existsSync(path)) ?? base
const localImportsOf = (file) =>
  specifiersOf(readFileSync(file, 'utf8'))
    .filter((s) => s.startsWith('.'))
    .map((s) => resolveTs(join(dirname(file), s)))
// `render-video.mjs` bundles from this file.
const videoFiles = ['video/index.ts']
for (const file of videoFiles) {
  for (const path of localImportsOf(file).filter((p) => p.startsWith('video/'))) {
    if (!videoFiles.includes(path)) videoFiles.push(path)
  }
}
const SRC_ENTRIES = [
  'src/app/_frontend/demo.tsx',
  'src/app/_frontend/DemoPage.tsx',
  'src/app/_frontend/readerFixtureAdapter.ts',
  'src/app/_frontend/reader.tsx',
]
const videoSrcEntries = [...new Set(videoFiles.flatMap(localImportsOf).filter((p) => p.startsWith('src/')))]
const reached = reachedFrom([...new Set([...SRC_ENTRIES, ...videoSrcEntries])])
const BROWSER_BUNDLED = {
  ...Object.fromEntries(SRC_ENTRIES.map((entry) => [entry, reached[entry]])),
  'video/Walkthrough.tsx': [...videoFiles, ...videoSrcEntries.flatMap((entry) => reached[entry])],
}
// Only these two BUILD a capture, so only these two must source the
// pre-converted field. Asserting it of `demo.tsx` after the rewrite was the
// failure this gate reported, and re-pointing is the fix rather than deleting
// the assertion: the property it protects is unchanged, only its address moved.
const CAPTURE_BUILDERS = ['src/app/_frontend/readerFixtureAdapter.ts', 'video/Walkthrough.tsx']
for (const [file, bundled] of Object.entries(BROWSER_BUNDLED)) {
  const offenders = bundled.flatMap((path) =>
    specifiersOf(readFileSync(path, 'utf8'))
      .filter((s) => SERVER_ONLY_MODULES.some((mod) => s.includes(mod)))
      .map((s) => `${s} in ${path}`),
  )
  assert(
    bundled.includes(file) && offenders.length === 0,
    `${file} does not reach the server-only converter through any of its ${bundled.length} file(s)${offenders.length ? ` (found: ${offenders.join(', ')})` : ''}`,
  )
  if (CAPTURE_BUILDERS.includes(file)) {
    const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
    assert(/articleBodyMarkdown/.test(code), `${file} sources its article body from the pre-converted fixture field`)
  }
}

// The route must NOT have kept a second copy of the capture path. `demo.tsx`
// built its own capture and rendered it into a `data-testid="demo-capture"`
// block before this phase; both are gone, and asserting their absence is what
// stops the old path being reintroduced beside the adapter's.
//
// ⚠ STRUCTURAL ON PURPOSE, RVBD #106. `gate-demo.mjs` compares the capture the
// product renders against a hand-authored golden literal, which is the runtime
// counterpart and a strong one. It is silent about this rule, because a SECOND
// capture path producing the same text renders a byte-identical outbox entry: the
// golden diff passes and the duplication it exists to prevent is invisible. The
// number of capture paths is a property of the code, so the code is where it is
// read.
{
  const demoSrc = readFileSync('src/app/_frontend/DemoPage.tsx', 'utf8')
  assert(!/renderBody\s*\(/.test(demoSrc), 'DemoPage.tsx no longer builds a capture of its own')
  assert(!/demo-capture/.test(demoSrc), "DemoPage.tsx no longer renders the hand-built capture block")
  // The positive control for both absences: the capture path still exists, in
  // the adapter. Without it these two pass on a build that lost captures
  // entirely.
  const adapterSrc = readFileSync('src/app/_frontend/readerFixtureAdapter.ts', 'utf8')
  assert(/renderBody\s*\(/.test(adapterSrc), 'positive control: the fixture adapter builds the capture')
}

// The video's old placeholder concatenation must be gone, not re-pointed:
// {{content}} is now rendered by the template at its own position, so appending
// the body again would show the article twice. Walkthrough.test.ts asserts the
// rendered result; this asserts the source shape, since the two fail
// differently (a re-introduced concatenation using a DIFFERENT string would
// pass the runtime count while still being wrong footage).
const videoSrc = readFileSync('video/Walkthrough.tsx', 'utf8')
assert(!/<full article content as markdown>/.test(videoSrc), 'video/Walkthrough.tsx no longer carries the body placeholder')
assert(!/CAPTURE_TEXT/.test(videoSrc), 'video/Walkthrough.tsx no longer concatenates onto the rendered template')

if (failures > 0) {
  console.error(`\ngate-capture-consumers: ${failures} failure(s)`)
  process.exit(1)
}
console.log('\ngate-capture-consumers: all assertions passed')
