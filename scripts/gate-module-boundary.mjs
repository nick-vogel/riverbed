// The reader module boundary gate (AC 1, AC 3, AC 4(a), AC 26(a), AC 27).
//
// Browserless, database-free and server-free: it reads source and nothing else,
// so it belongs in the CI commit stage rather than in the reader suite.
//
// ⚠ IT DOES NOT RE-IMPLEMENT THE IMPORT GRAPH. It shells out to
// `scripts/measure-module-graph.mjs --json` and asserts against that report.
//
// The plan said "grow measure-module-graph.mjs into gate-module-boundary.mjs",
// and this is that with the measurement kept as its own program. The reason is
// the one the measurement tool exists for at all: it is the ORACLE. Steps 0, 2
// and 3 of this phase recorded their evidence by running it, and every one of
// those records stays reproducible only while the tool is still runnable on its
// own. Forking its resolver into a second file would give this phase two import
// graphs that agree today and are free to drift tomorrow, which is precisely the
// duplication the three-way split was done to remove. The tool already emits
// `--json`, so consuming it was the shape it was built for.
//
// WHAT EACH CHECK IS FOR
//
//   AC 1(a) every manifest path resolves to a real file
//   AC 1(b) directory sweep: every non-test file under reader/ has an entry
//   AC 1(c) every old path is gone
//   AC 1(d) declared `rendersDom` matches the value derived from the source
//   AC 1(e) the manifest carries every path the phase file's expected list names
//   AC 1(f) each declared testid occurs in its own module AND is unique
//   AC 3    no manifest module's graph reaches a route file
//   AC 4(a) no manifest module's graph reaches fetch, useQuery, axios, or an
//           environment read
//   AC 26(a) every manifest module is reachable from demo.tsx
//   AC 27   every manifest module is reachable from reader.tsx
//
// ⚠ AC 26 IS EXPECTED RED UNTIL PHASE 3, and that is the whole reason this gate
// is on the reader suite's exclusion list rather than inside it. Measured at
// 7899ff9: `demo.tsx` reached 4 of the 9 modules then under `reader/`, and
// `reader.tsx` reached 8 of 9. Both halves failed against `main`, which is what
// makes them real negative controls rather than assertions written to pass.
// `--ac27-only` runs everything except the AC 26 half, which is what phase 1
// step 5 gates on.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

const ROOT = process.cwd()
const MANIFEST = process.env.READER_MANIFEST || 'src/app/_frontend/reader-modules.json'
const PHASE_FILE = 'docs/plans/riverbed-demo-parity/phase-1-componentize-and-seam.md'
const READER_DIR = 'src/app/_frontend/reader/'
const AC27_ONLY = process.argv.includes('--ac27-only')

let failures = 0
const fail = (msg) => {
  failures += 1
  console.error(`FAIL: ${msg}`)
}
const ok = (msg) => console.log(`ok: ${msg}`)

// The measurement, taken by the oracle rather than recomputed here.
let report
try {
  const raw = execFileSync('node', ['scripts/measure-module-graph.mjs', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  report = JSON.parse(raw)
} catch (err) {
  // A gate that cannot compute its own oracle must FAIL, never skip. A silent
  // skip reads as a pass in every log that greps for failures.
  console.error(`FAIL: could not run scripts/measure-module-graph.mjs --json (${err?.message ?? err})`)
  process.exit(1)
}

// `READER_MANIFEST` exists so this gate's own checks can be mutation-tested
// against a COPY of the manifest, without editing the real one — the recorded
// lesson being that reverting a deliberate mutation with `git checkout` takes
// the uncommitted work with it. An absolute override must be used as given:
// `join(ROOT, '/tmp/x')` silently yields `<repo>/tmp/x`, which is a real path
// that does not exist, so the first mutation run died on ENOENT instead of
// testing anything.
const manifestPath = isAbsolute(MANIFEST) ? MANIFEST : join(ROOT, MANIFEST)
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const entries = manifest.modules ?? []
const declaredPaths = entries.map((m) => m.path)

// The measured facts, keyed by path.
const measured = new Map(report.candidates.map((c) => [c.module, c]))

console.log(`gate-module-boundary — manifest ${MANIFEST}, ${entries.length} module(s) declared`)
console.log(`  measured: ${report.readerDirModules.length} file(s) under ${READER_DIR}, ${report.routeFiles.length} route file(s)`)
console.log('')

// ⚠ A MANIFEST ENTRY THE ORACLE DID NOT MEASURE IS A GAP, NOT A SKIP.
//
// AC 1(d), AC 3 and AC 4(a) each look their entry up in `measured` and used to
// `continue` when it was absent, with the comment "AC 1(a) already reported this
// one". That was wrong: AC 1(a) reports a path that does not EXIST, while
// `measured` is keyed on the oracle's candidates, which are the files under
// `reader/`. An entry naming a real file OUTSIDE that directory therefore
// resolves for AC 1(a), is absent from `measured`, and silently escapes the
// route walk, the fetch and environment walk, and the rendersDom check at once —
// three green lines over a module nothing looked at.
//
// Latent today, because all 22 entries are under `reader/`. It stops being
// latent the first time someone manifests a shared module that lives one level
// up, which is exactly what both adapter implementations do.
const unmeasured = []
const measureOf = (m) => {
  const meas = measured.get(m.path)
  if (!meas) unmeasured.push(m.path)
  return meas
}

// AC 1(a) — every declared path resolves.
{
  const missing = declaredPaths.filter((p) => !existsSync(join(ROOT, p)))
  if (missing.length === 0) ok(`AC 1(a): all ${declaredPaths.length} manifest paths resolve to a real file`)
  else fail(`AC 1(a): ${missing.length} manifest path(s) do not exist: ${missing.join(', ')}`)
}

// AC 1(b) — the directory sweep. This is the half that catches an ADDITION: a
// new module dropped into reader/ with no manifest entry is unreviewed
// boundary surface, and every other check in this file would simply not look at
// it.
{
  const undeclared = report.readerDirModules.filter((f) => !declaredPaths.includes(f))
  if (undeclared.length === 0) ok(`AC 1(b): every file under ${READER_DIR} has a manifest entry`)
  else fail(`AC 1(b): ${undeclared.length} file(s) under ${READER_DIR} are NOT in the manifest: ${undeclared.join(', ')}`)
}

// AC 1(c) — the old paths are gone. Guards a move that silently became a copy.
{
  const survivors = (manifest.oldPaths ?? []).filter((p) => existsSync(join(ROOT, p)))
  if (survivors.length === 0) ok(`AC 1(c): all ${(manifest.oldPaths ?? []).length} old paths are gone`)
  else fail(`AC 1(c): ${survivors.length} old path(s) still exist, so a move became a copy: ${survivors.join(', ')}`)
}

// AC 1(d) — declared rendersDom vs derived. Compared rather than trusted: the
// declaration is what makes the derivation checkable, and a disagreement means
// one of the two is wrong.
{
  const wrong = []
  for (const m of entries) {
    const meas = measureOf(m)
    if (!meas) continue // reported once, below, by the unmeasured check
    if (Boolean(meas.rendersDom) !== Boolean(m.rendersDom)) {
      wrong.push(`${m.path} declares rendersDom=${Boolean(m.rendersDom)}, source derives ${Boolean(meas.rendersDom)}`)
    }
  }
  if (wrong.length === 0) ok(`AC 1(d): declared rendersDom matches the derived value for every measured module`)
  else fail(`AC 1(d): ${wrong.length} rendersDom mismatch(es): ${wrong.join('; ')}`)
}

// AC 1(e) — the manifest carries every path the PHASE FILE's expected list
// names. The phase file is the plan; this is the diff against it.
//
// ⚠ The expected list is parsed out of the phase file rather than repeated here.
// A copy in this script would be a second list free to drift from the plan it
// exists to check, and the drift would be invisible: both would agree with each
// other and neither with the tree.
{
  if (!existsSync(join(ROOT, PHASE_FILE))) {
    fail(`AC 1(e): the phase file ${PHASE_FILE} does not exist, so the expected-module list could not be read`)
  } else {
    const body = readFileSync(join(ROOT, PHASE_FILE), 'utf8')
    // ⚠ The section is bounded at BOTH ends. Splitting on the heading alone
    // takes everything after it, and the phase file's own Verification section
    // further down is also a checklist of backticked items — so the first
    // version of this parser returned `pnpm typecheck`, `pnpm build` and
    // `/reader` as "expected module paths" and reported ten of them missing
    // from the manifest. It failed loudly rather than silently, which is the
    // only reason it was cheap to find; a parser that over-matched in the other
    // direction would have passed while checking the wrong list.
    const after = body.split('### The expected-module path list')[1] ?? ''
    const section = after.split(/^## /m)[0]
    const expected = [...section.matchAll(/^- \[[ x]\] `([^`]+)`/gm)].map((m) => m[1])
    // Anti-vacuity: an empty list would make the check below pass by having
    // nothing to test, which is the exact shape this repo keeps re-finding.
    if (expected.length === 0) {
      fail(`AC 1(e): parsed ZERO expected module paths out of ${PHASE_FILE} — the check below would pass vacuously. Fix the PARSER or the phase file, never the check`)
    } else {
      const absent = expected.filter((p) => !declaredPaths.includes(p))
      if (absent.length === 0) ok(`AC 1(e): the manifest carries all ${expected.length} paths from the phase file's expected list`)
      else fail(`AC 1(e): ${absent.length} expected path(s) are missing from the manifest: ${absent.join(', ')}`)
    }
  }
}

// Comments out. Shared by AC 1(f)'s occurrence check and by AC 4(a)'s
// route-identity classifier, and declared HERE rather than beside the latter
// because a `const` is not hoisted: used above its declaration it throws
// `Cannot access 'stripComments' before initialization`, which this gate did
// on its first run after AC 1(f) started using it.
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

// AC 1(f) — testids: present in their own module, and unique across modules.
//
// Both halves are needed. Occurrence alone lets two modules claim one hook;
// uniqueness alone lets every module claim a string that is rendered nowhere.
{
  const seen = new Map()
  const dupes = []
  const absent = []
  // ⚠ A `rendersDom: true` MODULE WITH NO `testid` KEY USED TO PASS SILENTLY.
  // AC 26 says every `rendersDom` entry carries a stable testid "and AC 1's gate
  // requires both", but the loop below skipped an entry that declared none, so
  // omitting the key was a way to opt out of the occurrence check AND out of AC
  // 26(b)'s runtime drift assertion at the same time. Declaring nothing must not
  // be easier than declaring something wrong.
  const untagged = entries.filter((m) => m.rendersDom && !m.testid).map((m) => m.path)
  for (const m of entries) {
    if (!m.testid) continue
    if (seen.has(m.testid)) dupes.push(`${m.testid} claimed by both ${seen.get(m.testid)} and ${m.path}`)
    else seen.set(m.testid, m.path)
    if (!existsSync(join(ROOT, m.path))) continue // AC 1(a) owns this one
    // ⚠ COMMENT-STRIPPED, because a comment satisfied this check and FOUR
    // modules were satisfying it that way. `ReaderShell.tsx`'s own header reads
    // ``⚠ `data-testid="reader-shell"` is NEW, on the root that had none``, and
    // `ReaderSidebar`, `ReaderToolbar` and `ReaderActionBar` each document their
    // new testid the same way. Delete the attribute from any of those four roots
    // and the raw-text check still passed, because the prose supplied the
    // string.
    //
    // That mattered more than it looks: those four testids are the ones THIS
    // phase introduced, nothing in `scripts/` selects on them yet, and AC 26(b)'s
    // runtime assertion is not wired until a later phase. So for exactly the
    // modules with no other coverage, this was the only check, and it was
    // checking the documentation.
    //
    // `stripComments` was already in this file, used by `routeIdentityEnvHits`.
    const src = stripComments(readFileSync(join(ROOT, m.path), 'utf8'))
    if (!src.includes(`data-testid="${m.testid}"`)) absent.push(`${m.path} declares testid "${m.testid}" but does not render it`)
  }
  if (dupes.length === 0) ok(`AC 1(f): all ${seen.size} declared testids are unique`)
  else fail(`AC 1(f): duplicate testid(s): ${dupes.join('; ')}`)
  if (absent.length === 0) ok(`AC 1(f): every declared testid occurs in its own module`)
  else fail(`AC 1(f): ${absent.length} testid(s) declared but not rendered: ${absent.join('; ')}`)
  // Anti-vacuity, same shape as AC 1(e)'s: with no testids declared at all,
  // both checks above pass by finding nothing to test.
  if (seen.size > 0) ok(`AC 1(f): the testid checks had something to test (${seen.size})`)
  else fail('AC 1(f): NO testids are declared in the manifest — both checks above are passing vacuously')
  if (untagged.length === 0) ok('AC 1(f): every rendersDom module declares a testid')
  else fail(`AC 1(f): ${untagged.length} rendersDom module(s) declare NO testid, so nothing above looked at them: ${untagged.join(', ')}`)
}

// AC 3 — no manifest module may reach a route file, at any depth.
{
  const offenders = []
  for (const m of entries) {
    const meas = measureOf(m)
    if (!meas || meas.reachesRouteFile.length === 0) continue
    for (const r of meas.reachesRouteFile) offenders.push(`${m.path} → ${r.file} (via ${r.via.join(' → ')})`)
  }
  if (offenders.length === 0) ok('AC 3: no manifest module reaches a route file')
  else fail(`AC 3: ${offenders.length} manifest module(s) reach a route file:\n    ${offenders.join('\n    ')}`)
}

// AC 4(a) — no manifest module may reach the network or an environment read.
//
// ⚠ THE ORACLE MEASURES; THIS GATE JUDGES, and the two are deliberately not the
// same for the environment half.
//
// `measure-module-graph.mjs` counts every `window.location`, `process.env` and
// `import.meta.env`. That is the right thing for a measurement tool to report
// and its numbers must not move, because steps 0, 2 and 3 recorded evidence with
// it. But AC 4(a)'s environment clause exists for ONE reason, stated in
// `reader/adapter.ts`: a shared module must never DERIVE ROUTE IDENTITY for
// itself, because the only sanctioned difference between `/reader` and `/demo`
// is the adapter's capability object.
//
// Four of Vite's `import.meta.env` members cannot express route identity at all.
// `DEV`, `PROD`, `MODE` and `SSR` are fixed when the bundle is built and are
// identical on both routes, so a module reading one learns nothing about which
// route it is on. Every OTHER member stays a violation, including every
// `VITE_*`, because a build-time variable absolutely can be used to fork
// behaviour per route.
//
// The case that forced this: `ReaderSidebar.tsx` must import
// `@/components/ui/sidebar` — it IS the sidebar — and that reaches
// `src/hooks/use-mobile.tsx` → `src/lib/breakpoint.ts`, whose only environment
// read is an `import.meta.env.DEV` guard on a console warning about a malformed
// `--breakpoint-md` token. Failing AC 4(a) on that would mean either deleting a
// real safeguard or refusing the spec's own design, which names `ui/sidebar.tsx`
// as a file the shared modules render and modify in place.
//
// This NARROWS the rule; it does not disable it. Mutation-tested both ways
// before it was trusted — see the phase file's step 5 evidence.
const ROUTE_INVARIANT_ENV = /import\.meta\.env\.(?:DEV|PROD|MODE|SSR)\b/g

// Returns BOTH halves, not a net. The old version returned `all - invariant`,
// which meant a file carrying an exempt member AND a non-exempt one printed no
// exemption note at all — it went straight into `offenders` and the exemption it
// was still applying became invisible. AC 4(a) requires every applied exemption
// to be printed on every run, so the two counts have to stay separable, and the
// note has to name the member rather than say "build-mode only".
// Found by the spec's scoped review, 2026-08-10, with a mutation control.
const routeIdentityEnv = (file) => {
  const abs = join(ROOT, file)
  // Unreadable: judge conservatively, never silently clear.
  if (!existsSync(abs)) return { violations: 1, invariant: [] }
  const src = stripComments(readFileSync(abs, 'utf8'))
  const all = (src.match(/window\.location|import\.meta\.env|process\.env/g) || []).length
  const invariant = src.match(ROUTE_INVARIANT_ENV) || []
  return { violations: all - invariant.length, invariant: [...new Set(invariant)] }
}
{
  const offenders = []
  const exempted = []
  for (const m of entries) {
    const meas = measureOf(m)
    if (!meas) continue
    // AC 4(a) names three network markers. Checking only `fetch(` let a
    // `useQuery(` call reached by three manifest modules pass green — the same
    // class of unstated narrowing the environment half was blocking for.
    for (const r of meas.reachesFetch) offenders.push(`${m.path} reaches fetch in ${r.file} (via ${r.via.join(' → ')})`)
    for (const r of meas.reachesUseQuery ?? [])
      offenders.push(`${m.path} reaches useQuery in ${r.file} (via ${r.via.join(' → ')})`)
    for (const r of meas.reachesAxios ?? [])
      offenders.push(`${m.path} reaches axios in ${r.file} (via ${r.via.join(' → ')})`)
    for (const r of meas.reachesEnvRead) {
      const env = routeIdentityEnv(r.file)
      // Printed whatever the file's final verdict is, so an exemption cannot
      // disappear behind a violation in the same file.
      for (const member of env.invariant) exempted.push(`${m.path} → ${r.file} (${member}, build-mode invariant)`)
      if (env.violations > 0)
        offenders.push(`${m.path} reaches an environment read in ${r.file} (via ${r.via.join(' → ')})`)
    }
  }
  // Printed rather than swallowed: an exemption nobody can see is how a narrowed
  // rule turns into a disabled one.
  for (const e of exempted) console.log(`  note: AC 4(a) exempts ${e}`)
  if (offenders.length === 0)
    ok('AC 4(a): no manifest module reaches fetch, useQuery, axios or a route-identity environment read')
  else fail(`AC 4(a): ${offenders.length} violation(s):\n    ${offenders.join('\n    ')}`)
}

// AC 27 / AC 26(a) — route reachability.
//
// These are the two halves that FAILED against main at 7899ff9, which is what
// makes them negative controls rather than assertions written to pass:
// reader.tsx reached 8 of 9 (missing ArticleView.tsx) and demo.tsx reached 4 of 9.
//
// ⚠ EACH ROW CARRIES THE ROUTE'S FULL PATH, AND THAT IS LOAD-BEARING TWICE OVER
// (added at phase 3 step 8, 2026-08-11).
//
// First, it is a real check. `measure-module-graph.mjs` reports the `entry` it
// actually measured, and asserting it catches the silent-drift case AC 27 cannot
// otherwise see: the oracle measuring a different file while every reachability
// number stays green.
//
// Second, it is what lets this gate join AC 2's suite honestly.
// `gate-reader-suite.mjs` DERIVES membership by scanning each gate's source for
// a `/reader` navigation or for the literal `src/app/_frontend/reader.tsx`, and
// this gate did neither: it asks the oracle for reachability rather than reading
// the route, and the rows below used to carry the bare basename.
//
// ⚠ THE OBVIOUS VERSIONS OF THAT FIX ARE VACUOUS, and both were considered.
// `NAMES_READER_SOURCE` is a whole-file regex, so a path in a COMMENT satisfies
// it while proving nothing. So does `label`, which is display-only and reaches
// only the `ok`/`fail` message strings while the substantive check indexes the
// report by `key`. Renaming the route would leave both spellings passing. That
// is the same vacuity this project already found once, in AC 1(f)'s testid check
// satisfied by a comment.
for (const [label, key, ac, entryPath] of [
  ['reader.tsx', 'readerReach', 'AC 27', 'src/app/_frontend/reader.tsx'],
  ['demo.tsx', 'demoReach', 'AC 26(a)', 'src/app/_frontend/demo.tsx'],
]) {
  if (AC27_ONLY && key === 'demoReach') {
    console.log(`  (--ac27-only: ${ac} not run. It cannot pass before phase 3, and this flag exists so phase 1 can gate on the half that can.)`)
    continue
  }
  const reach = report[key]
  if (!reach || reach.missing) {
    fail(`${ac}: ${label} was not measured`)
    continue
  }
  if (reach.entry === entryPath) ok(`${ac}: the oracle measured ${entryPath}`)
  else fail(`${ac}: the oracle measured ${reach.entry}, not ${entryPath}. Every reachability number below is about the wrong file.`)
  const missed = reach.missesReaderDirModule.filter((p) => declaredPaths.includes(p))
  const hit = declaredPaths.filter((p) => reach.reachesReaderDirModule.includes(p))
  if (missed.length === 0 && hit.length > 0) ok(`${ac}: ${label} reaches all ${hit.length} manifest modules`)
  else if (hit.length === 0) fail(`${ac}: ${label} reaches NONE of the manifest modules — the check is passing vacuously or the entry is wrong`)
  else fail(`${ac}: ${label} reaches ${hit.length} of ${hit.length + missed.length} manifest modules. NOT reached: ${missed.join(', ')}`)
}

// ⚠ REPORTED LAST, because it is a statement about the checks above rather than
// about the tree: these entries were not measured, so AC 1(d), AC 3 and AC 4(a)
// each looked straight past them. See `measureOf`.
//
// AC 27's reachability sets are intersections against the oracle's `reader/`
// list as well, so an unmeasured entry escapes that too — which is why this is
// one failure covering four checks rather than a note.
{
  const gaps = [...new Set(unmeasured)]
  if (gaps.length === 0) ok(`AC 1: every manifest entry was measured, so no check above skipped one`)
  else
    fail(
      `AC 1: ${gaps.length} manifest entr(ies) were NOT measured by the oracle, so AC 1(d), AC 3, AC 4(a) and AC 27 all skipped them: ${gaps.join(', ')}. ` +
        `The oracle measures files under ${READER_DIR}; an entry outside it needs the oracle widened, not the entry removed.`,
    )
}

if (failures > 0) {
  console.error(`\n${failures} failure(s)`)
  process.exit(1)
}
console.log('\ngate-module-boundary: PASS')
