#!/usr/bin/env node
/**
 * MEASURE the reader module import graph, so the spec can state structural facts it
 * has EXECUTED rather than reasoned about.
 *
 * Why this exists. The 2026-08-08 amendment to `docs/specs/riverbed-demo-parity.md`
 * stalled at review round 2: two consecutive rounds found that the previous round's
 * fix carried the next defect, and the root cause both times was a structural claim
 * about `main` that nobody had run. Round 1: "`readerServerAdapter.ts` already
 * exists" (it did not). Round 2: "the split gains no AC 4(a) allowlist entry" (it
 * does, because `mutationTransports.ts` imports `subscriptionRoute` from the
 * four-times-fetching `src/lib/feedManageActions.ts`). Nick's call on 2026-08-08 was
 * to stop asserting the topology and start measuring it.
 *
 * Both of those rounds describe `main` as it stood at 7899ff9. Phase 1 step 3 has
 * since acted on the second one: `mutationTransports.ts` no longer exists, and the
 * three-way split it forced is `readerRoutePaths.ts` + `reader/mutationKeys.ts` +
 * `readerServerAdapter.ts`. The paragraph is kept as the record of WHY this tool
 * was built, not as a claim about the current tree.
 *
 * This is the measurement half of what becomes AC 3's / AC 4(a)'s / AC 26's gate. It
 * asserts nothing and it has no exit-code contract yet, deliberately: a gate that
 * grows out of a measurement can be trusted, a gate written from the same prose that
 * was already wrong twice cannot. Phase 1 turns this into
 * `scripts/gate-module-boundary.mjs`, which reads the manifest and fails.
 *
 * Usage:
 *   node scripts/measure-module-graph.mjs                 # full report
 *   node scripts/measure-module-graph.mjs --json          # machine-readable
 *   node scripts/measure-module-graph.mjs --from src/app/_frontend/reader/shared.ts
 *                                                         # repeat --from for several entries
 *
 * What it does NOT do: type resolution. It parses import/export specifiers with a
 * regex, which is enough because every edge that matters here is a static
 * `import`/`export ... from` with a literal specifier. A dynamic `import()` with a
 * computed specifier would be invisible; none exists in this tree today and the
 * report says so explicitly rather than leaving it unstated.
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, resolve, relative, extname } from 'node:path'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

// Parsed rather than pattern-matched; see `rendersJsx`. Already a dependency,
// and `gate-optimistic-sources.mjs` parses with it too.
const ts = (await import('typescript')).default

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')

const args = process.argv.slice(2)
const JSON_OUT = args.includes('--json')
const ONLY_FROM = args.flatMap((arg, i) => (arg === '--from' ? [args[i + 1]] : []))
if (ONLY_FROM.includes(undefined)) {
  console.error('measure-module-graph: --from needs a path')
  process.exit(1)
}

const EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs']

/** Every source file under `src/`, repo-relative and POSIX-separated. */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === '__snapshots__') continue
      walk(full, out)
    } else if (EXTS.includes(extname(name))) {
      out.push(rel(full))
    }
  }
  return out
}

const rel = (abs) => relative(ROOT, abs).split('\\').join('/')

/**
 * Resolve a specifier to a repo-relative path, or null for a package.
 *
 * `@/*` maps to `./src/*` and `@payload-config` to the config file, per tsconfig's
 * `paths`. Extensionless and directory-index forms are both tried, in the order the
 * bundler would.
 */
function resolveSpecifier(spec, fromFile) {
  let base
  if (spec === '@payload-config') return 'src/payload.config.ts'
  if (spec.startsWith('@/')) base = join(SRC, spec.slice(2))
  else if (spec.startsWith('.')) base = resolve(dirname(join(ROOT, fromFile)), spec)
  else return null // a package, not our source

  const candidates = [
    base,
    ...EXTS.map((e) => base + e),
    ...EXTS.map((e) => join(base, 'index' + e)),
  ]
  for (const c of candidates) {
    if (existsSync(c) && statSync(c).isFile()) return rel(c)
  }
  return null
}

/**
 * Static import/export specifiers.
 *
 * Covers `import x from 's'`, `import 's'`, `export ... from 's'` and
 * `import('s')` with a literal argument. `import type` is INCLUDED and is NOT
 * distinguished: both AC 3 and AC 4(a) walk every edge. See the note above
 * `edgesOf` for why the distinction was removed rather than fixed a fourth time.
 */
const SPEC_RE = /(?:^|[\s;}])(?:import|export)\s+(?:type\s+)?[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;}])import\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g

/**
 * Comments out, before anything is counted OR resolved.
 *
 * Both halves need this and only one used to have it. An edge derived from RAW text
 * turns a commented-out or merely DOCUMENTED import into a real edge:
 * `src/importMap.js` and `src/lib/captureDefaults.ts` both yield a phantom `payload`
 * specifier that way, harmless only because it resolves to a package. A
 * commented-out import of a fetching module would have produced a false AC 4(a)
 * failure, which is the expensive direction.
 */
function strip(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

// ⚠ THE TYPE-ONLY EDGE DISTINCTION WAS REMOVED, and the removal is the point.
//
// AC 4(a) used to walk a VALUE-ONLY graph, on the spec's reasoning that a
// `import type` edge is erased at build and cannot drag `fetch` into a bundle.
// Correct in principle, and it cost three consecutive review rounds without ever
// becoming correct in practice:
//
//   round 1  made the tag load-bearing for AC 4(a)
//   round 2  the regex tagged a VALUE import type-only, because its match could
//            span two statements
//   round 3  the AST replacement was blind to `await import('x')`, so a module
//            imported both as a type and dynamically was tagged type-only — and
//            it was already dropping `src/lib/unreadSummary.ts` from the
//            reader's value graph
//
// Every one of those failed in the SAME direction: an unrecognised syntactic
// form silently became "type-only", which is the direction that makes AC 4(a)
// blind rather than noisy. The design enumerated forms, and each round found one
// more form to enumerate.
//
// So the distinction is gone. AC 4(a) walks every edge, exactly as AC 3 does.
// That is over-strict: a manifest module that `import type`s a shape from a
// fetching file would fail a check about reaching the network. It has never
// happened, and when it does the failure is LOUD and the remedy is to move that
// shape into `reader/adapter.ts`, which is what that module is for. A check that
// is too strict tells you so; a check that is blind does not.
//
// ⚠ THERE IS NO ALLOWLIST, AND DO NOT ADD ONE HERE. This comment used to end
// "one line of allowlist settles it", and the 2026-08-10 spec review found that
// sentence to be the only instruction an implementer reads at the moment the
// over-strict failure fires, while AC 4(a) says outright that no allowlist
// exists. A genuine exemption comes back as a spec change, not as a line
// someone adds to a gate. An allowlist would also be the wrong shape of remedy:
// one type-only edge from `reader/shared.ts` produces fifteen AC 4(a)
// violations, one per module whose graph reaches it, so a module-keyed
// allowlist needs fifteen entries to settle one edge.
//
// Nick's decision, 2026-08-09, taken as a stall escalation rather than a fourth
// patch. It is a change to what AC 4(a) measures, so the spec carries it too.

function edgesOf(file) {
  const text = strip(readFileSync(join(ROOT, file), 'utf8'))
  const out = []
  for (const m of text.matchAll(SPEC_RE)) {
    const spec = m[1] ?? m[2] ?? m[3]
    if (!spec) continue
    const target = resolveSpecifier(spec, file)
    if (!target) continue
    out.push({ target, spec })
  }
  return out
}

/**
 * AC 1(d): does this module produce JSX?
 *
 * ⚠ PARSED, NOT MATCHED, and the spec demanded that in so many words. AC 1(d)
 * names the rule this replaces and rejects it: *"a module renders DOM if it
 * RETURNS JSX. That is stricter than 'the file contains a `<`', which
 * `scripts/measure-module-graph.mjs` currently approximates and which also
 * matches a generic annotation such as `Array<Foo>`."* The old derivation was
 * `/<[A-Za-z][A-Za-z0-9]*[\s/>]/.test(stripped) && /\.tsx$/.test(f)`, and it was
 * wrong in BOTH directions:
 *
 *   (xs: Array<Foo>) => xs[0]          → true   but renders nothing
 *   const s = "<div class=x>"          → true   but renders nothing
 *   return <Sheet.Root><Sheet.Body/></Sheet.Root>
 *                                      → FALSE  but renders DOM (dotted tag)
 *   return <>{x}</>                    → FALSE  but renders DOM (fragment)
 *
 * The false NEGATIVES are the dangerous half, and both are ordinary idiom here:
 * this repo's shadcn and Radix components are dotted, and fragments are how a
 * module returns siblings. A module wrongly derived `false` is skipped by AC
 * 1(f)'s testid check and never reached by AC 26(b)'s runtime drift assertion —
 * an escape hatch inside the drift guard.
 *
 * The TypeScript parser answers all four correctly with no heuristic: a string
 * literal is a StringLiteral, `Array<Foo>` is a TypeReference, and both the
 * dotted tag and the fragment are JSX nodes. `typescript` is already a
 * dependency and `gate-optimistic-sources.mjs` already parses with it.
 *
 * ⚠ ONE DELIBERATE WIDENING FROM THE SPEC'S WORD "RETURNS": this reports whether
 * the module CONSTRUCTS JSX anywhere, not only whether a `return` carries it.
 * "Returns" is too narrow for this codebase and would reintroduce a false
 * negative — `ReaderItemList` builds `gridSavePrompt` as JSX and passes it to
 * `GridCard` as a prop, and `ReaderArticleSheet` passes five JSX slots to
 * `ArticleView`. That JSX is rendered; it just is not returned by the module
 * that wrote it. Both readings agree on every file in the tree today, and where
 * they could differ, this one is the safe direction: it can only mark MORE
 * modules as rendering DOM, which subjects them to more checks rather than
 * fewer.
 *
 * Raw source, not `strip()`ped: the parser treats comments as trivia, so a JSX
 * example inside a comment is already not a node, and stripping first risks
 * handing the parser something that no longer parses.
 *
 * ⚠ WHAT STILL ESCAPES, stated rather than implied by silence. This answers on
 * JSX SYNTAX, so a component built with `React.createElement` or a bare `jsx()`
 * runtime call derives false and re-opens the same hole through a different
 * door: declared `false` consistently, skipped by AC 1(f), never reached by AC
 * 26(b). No module in this tree does that, and `pnpm typecheck` runs before this
 * gate in CI, but the guarantee is "correct on JSX syntax", not "correct on
 * anything that renders". Parse errors are also silent: `ts.createSourceFile`
 * recovers rather than throwing, so an unparseable `.tsx` derives an arbitrary
 * answer instead of failing.
 */
function rendersJsx(file) {
  if (!/\.(tsx|jsx)$/.test(file)) return false
  const sf = ts.createSourceFile(
    file,
    readFileSync(join(ROOT, file), 'utf8'),
    ts.ScriptTarget.Latest,
    /* setParentNodes */ false,
    ts.ScriptKind.TSX,
  )
  let found = false
  const visit = (node) => {
    if (found) return
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
      found = true
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

const files = walk(SRC).sort()

/** Per-file facts the spec's ACs are written against. */
const facts = new Map()
for (const f of files) {
  const stripped = strip(readFileSync(join(ROOT, f), 'utf8'))
  facts.set(f, {
    edges: edgesOf(f),
    // AC 4(a)'s three markers, counted OUTSIDE comments. `optimisticMutation.ts`
    // names the transport in prose, and a comment-blind count reads that as a defect.
    fetch: (stripped.match(/\bfetch\s*\(/g) || []).length,
    useQuery: (stripped.match(/\buseQuery\s*\(/g) || []).length,
    axios: (stripped.match(/\baxios\b/g) || []).length,
    // AC 3's mechanical definition of a route file. `DemoPage.tsx` is `/demo`'s half of the
    // route in a file of its own (riverbed#99), so it counts: it holds that route's copy.
    route: /createFileRoute\s*\(/.test(stripped) || f === 'src/app/_frontend/DemoPage.tsx',
    // AC 4(a)'s residual hole: route identity arriving as a value. (Was labelled
    // AC 4(b) until 2026-08-10, when the spec moved the environment check into
    // clause (a), which is the clause every sentence describing it already named.)
    envRead: (stripped.match(/window\.location|import\.meta\.env|process\.env/g) || []).length,
    // AC 26(b) reads this: does the module render DOM at all? Derived from the
    // TypeScript AST — see `rendersJsx`, which is where the reasoning lives.
    jsx: rendersJsx(f),
    dynamicComputed: /import\s*\(\s*[^'")]/.test(stripped),
  })
}

/**
 * Forward reachability, with the shortest path kept for the report.
 *
 * A target outside `src/` is recorded and NOT traversed. `resolveSpecifier` resolves
 * relative specifiers anywhere on disk, but `facts` is populated from `walk(SRC)`, so
 * traversing one would read `undefined.fetch`. It cannot happen today — no module
 * under `src/` reaches out of the tree — but this becomes `gate-module-boundary.mjs`
 * in CI, where a TypeError is a worse failure than a reported gap.
 */
const outOfTree = new Set()
function reach(entry) {
  const seen = new Map([[entry, [entry]]])
  const queue = [entry]
  while (queue.length) {
    const cur = queue.shift()
    for (const e of facts.get(cur)?.edges ?? []) {
      if (seen.has(e.target)) continue
      if (!facts.has(e.target)) { outOfTree.add(e.target); continue }
      seen.set(e.target, [...seen.get(cur), e.target])
      queue.push(e.target)
    }
  }
  return seen
}


/** Who imports `target`, directly. */
function importersOf(target) {
  return files.filter((f) => facts.get(f).edges.some((e) => e.target === target))
}

const READER_DIR = 'src/app/_frontend/reader/'
const candidates = files.filter((f) => f.startsWith(READER_DIR) && !/\.test\.tsx?$/.test(f))
const testFiles = files.filter((f) => f.startsWith(READER_DIR) && /\.test\.tsx?$/.test(f))
const routeFiles = files.filter((f) => facts.get(f).route)

const report = {}

report.routeFiles = routeFiles
report.readerDirModules = candidates
report.readerDirTests = testFiles

/**
 * For each candidate manifest module: what its graph reaches that the ACs forbid.
 * This is the table the amendment should have been written from.
 */
report.candidates = candidates.map((f) => {
  const r = reach(f)
  const fetchers = [...r.keys()].filter((k) => facts.get(k).fetch > 0)
  const routes = [...r.keys()].filter((k) => facts.get(k).route)
  const envs = [...r.keys()].filter((k) => facts.get(k).envRead > 0)
  // AC 4(a) names THREE network markers, not one. `useQuery` and `axios` were
  // counted per file from the start and then never surfaced, so the gate reading
  // this report could only ever fail on `fetch(` — a `useQuery(` call three
  // manifest modules reached transitively passed AC 4(a) green. Found by the
  // spec's scoped review, 2026-08-10, with a mutation control. They are reported
  // as SEPARATE keys rather than folded into `reachesFetch`, because steps 0, 2
  // and 3 recorded evidence against `reachesFetch`'s numbers and those must not
  // move.
  const queriers = [...r.keys()].filter((k) => facts.get(k).useQuery > 0)
  const axioses = [...r.keys()].filter((k) => facts.get(k).axios > 0)
  return {
    module: f,
    rendersDom: facts.get(f).jsx,
    graphSize: r.size,
    reachesFetch: fetchers.map((k) => ({ file: k, via: r.get(k), calls: facts.get(k).fetch })),
    reachesUseQuery: queriers.map((k) => ({ file: k, via: r.get(k), calls: facts.get(k).useQuery })),
    reachesAxios: axioses.map((k) => ({ file: k, via: r.get(k), calls: facts.get(k).axios })),
    reachesRouteFile: routes.map((k) => ({ file: k, via: r.get(k) })),
    reachesEnvRead: envs.map((k) => ({ file: k, via: r.get(k), hits: facts.get(k).envRead })),
    directImporters: importersOf(f),
  }
})

/** AC 26 / AC 27: what each route file's graph actually reaches. */
for (const [label, entry] of [
  ['demo', 'src/app/_frontend/demo.tsx'],
  ['reader', 'src/app/_frontend/reader.tsx'],
]) {
  if (!files.includes(entry)) {
    report[label + 'Reach'] = { entry, missing: true }
    continue
  }
  const r = reach(entry)
  report[label + 'Reach'] = {
    entry,
    reachesReaderDirModule: candidates.filter((c) => r.has(c)),
    missesReaderDirModule: candidates.filter((c) => !r.has(c)),
  }
}

report.dynamicComputedImports = files.filter((f) => facts.get(f).dynamicComputed)

if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 2))
  process.exit(0)
}

if (ONLY_FROM.length > 0) {
  for (const entry of ONLY_FROM) {
    const r = reach(entry)
    console.log(`\nGraph from ${entry} — ${r.size} files\n`)
    for (const [k, path] of [...r.entries()].sort()) {
      const fx = facts.get(k)
      // All three network markers, not just `fetch`. This is the mode the Usage
      // block advertises for tracing one module, so it is what an implementer
      // reaches for when the boundary check fires — and until 2026-08-10 it printed
      // a clean line for a module the gate was failing on `useQuery`.
      const flags = [
        fx.fetch ? `fetch×${fx.fetch}` : null,
        fx.useQuery ? `useQuery×${fx.useQuery}` : null,
        fx.axios ? `axios×${fx.axios}` : null,
        fx.route ? 'ROUTE' : null,
        fx.envRead ? `env×${fx.envRead}` : null,
      ].filter(Boolean)
      console.log(`  ${k}${flags.length ? '   [' + flags.join(' ') + ']' : ''}`)
      if (flags.length && path.length > 1) console.log(`      via ${path.join(' → ')}`)
    }
  }
  process.exit(0)
}

const line = (s) => console.log(s)
line('')
line('═══ MODULE GRAPH MEASUREMENT ═══')
line(`${files.length} source files under src/, ${routeFiles.length} route files (createFileRoute)`)
line('')

line(`── Files under ${READER_DIR} ──`)
for (const f of candidates) {
  line(`  ${f.replace(READER_DIR, '')}${facts.get(f).jsx ? '   rendersDom' : '   pure'}`)
}
line(`  tests (excluded): ${testFiles.map((f) => f.replace(READER_DIR, '')).join(', ') || 'none'}`)
line('')

line('── AC 4(a): does each module\'s TRANSITIVE graph reach the network? ──')
let anyBad = false
for (const c of report.candidates) {
  if (
    !c.reachesFetch.length &&
    !c.reachesUseQuery.length &&
    !c.reachesAxios.length &&
    !c.reachesRouteFile.length &&
    !c.reachesEnvRead.length
  )
    continue
  anyBad = true
  line(`  ✗ ${c.module.replace(READER_DIR, '')}  (graph: ${c.graphSize} files)`)
  for (const h of c.reachesFetch) line(`      fetch×${h.calls} in ${h.file}`)
  for (const h of c.reachesFetch) line(`        via ${h.via.map((p) => p.replace('src/app/_frontend/', '')).join(' → ')}`)
  for (const h of c.reachesUseQuery) line(`      useQuery×${h.calls} in ${h.file}`)
  for (const h of c.reachesAxios) line(`      axios×${h.calls} in ${h.file}`)
  for (const h of c.reachesRouteFile) line(`      ROUTE FILE ${h.file}  via ${h.via.join(' → ')}`)
  for (const h of c.reachesEnvRead) line(`      env read ×${h.hits} in ${h.file}`)
}
if (!anyBad) line('  all clean')
line('')

line('── AC 26 / AC 27: route reachability of each reader/ module ──')
for (const label of ['demo', 'reader']) {
  const r = report[label + 'Reach']
  if (r.missing) { line(`  ${label}: ${r.entry} does not exist`); continue }
  line(`  ${label} (${r.entry}) reaches ${r.reachesReaderDirModule.length}/${candidates.length}`)
  for (const m of r.missesReaderDirModule) line(`      NOT reached: ${m.replace(READER_DIR, '')}`)
}
line('')

line('── Direct importers of each reader/ module ──')
for (const c of report.candidates) {
  const imps = c.directImporters.map((i) => i.replace('src/app/_frontend/', ''))
  line(`  ${c.module.replace(READER_DIR, '')}  ←  ${imps.join(', ') || 'NOTHING'}`)
}
line('')

line('── Blind spots, stated so they are not mistaken for coverage ──')
line(`  dynamic import() with a computed specifier: ${report.dynamicComputedImports.length || 'none'}`)
for (const f of report.dynamicComputedImports) line(`      ${f}`)
line(`  targets resolved OUTSIDE src/ (recorded, not traversed): ${outOfTree.size || 'none'}`)
for (const f of outOfTree) line(`      ${f}`)
line('  boundary is src/ ONLY. video/ and scripts/ are not walked, so an AC 17-style')
line('    claim about video/Walkthrough.tsx is outside what this tool measures.')
line('  vite-only aliases are NOT resolved. tsconfig paths (@/*, @payload-config) are.')
line('    vite.config.ts resolve.alias holds @/ and a bare tslib entry. resolveSpecifier')
line('    already covers @/, and tslib resolves outside src/, so no measured claim depends')
line('    on either one. #84 deleted the tslib entry on 2026-09-13 and it was restored on')
line('    2026-09-14, because both halves of that workaround are load-bearing.')
line('  type-only edges are counted, for AC 3 and for AC 4(a) alike. Distinguishing')
line('    them is more correct in principle and cost three review rounds without')
line('    becoming correct in practice, each failure making AC 4(a) BLIND rather than')
line('    noisy. Walking every edge is over-strict and fails loudly. See the note')
line('    above edgesOf.')
line('')
