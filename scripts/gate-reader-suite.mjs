// The reader regression suite runner (AC 2). No gate* script existed in
// package.json before this; `pnpm gate:reader` is the entry point.
//
// WHAT THIS IS FOR
//
// Phase 1 of demo-parity extracts the reader's reading surface out of a 6,390
// line reader.tsx. AC 2 is "zero /reader regression", and the only way to hold
// that claim commit by commit is one command that runs every gate the reader
// could break. This is that command, and Step 1 builds it BEFORE any extraction
// so there is a real baseline rather than an assumed one.
//
// MEMBERSHIP IS DERIVED, NOT FROZEN
//
// A hand-maintained list goes stale the first time someone adds a gate. So
// membership is computed from the tree on every run: a gate is a member if it
//
//   (1) navigates to a /reader URL — a goto/waitForURL call whose literal
//       argument contains "/reader"; or
//   (2) names the literal path src/app/_frontend/reader.tsx anywhere in its
//       source.
//
// Clause (2) is deliberately SYNTACTIC rather than behavioral. A behavioral
// reading ("any gate whose file reads reach reader.tsx at runtime") also selects
// gate-video-shared-fixture.mjs, which walks the whole of src/ and readFileSyncs
// every .ts/.tsx it finds — giving two different member counts with no way for a
// reader of the plan to tell which the evidence means. The syntactic rule selects
// on INTENT (a gate that asserts something about the reader's source) rather than
// on incidental traversal, and it is the reading that can be implemented as a
// mechanical source check.
//
// Clause (2) matches the PATH, not `readFileSync(<path>)`. The superseded branch
// anchored on the call, which was measured on 2026-08-08 to select only
// gate-capture-consumers.mjs and to MISS gate-optimistic-sources.mjs — a gate
// that names reader.tsx as a bare `readerPath` string and is one of the two this
// phase is most likely to break (see Step 3's coupling enumeration). The path
// reading selects 65 members at 7899ff9; the call reading selects 64. 65 is the
// number this phase's plan carries.
//
// Source-reading gates are members precisely BECAUSE this phase is a source
// refactor: a runtime-navigation-only rule would exclude the gates most likely
// to break.
//
// THE PURGE, AND WHY IT RUNS EXACTLY ONCE
//
// purge-gate-residue.mjs --apply runs once before the suite. The --apply flag is
// required: that script's `APPLY` const reads process.argv.includes('--apply')
// and it runs DRY without it, so a bare invocation deletes nothing and the suite
// would inherit years of residue.
//
// It is NOT run between gates, because a gate cleans its own fixtures:
// scripts/_fixture-cleanup.mjs's `cleanupFixtures` takes run-scoped regexes, and
// a run that deletes only what it made needs nothing between it and the next.
//
// That helper's header used to FORBID a prefix-wide delete outright, on the
// grounds that it would tear out a parallel lane's fixtures mid-assertion. It no
// longer does, and the reason is recorded there: every lane derives its own
// database, so there are no parallel fixtures in this one to tear out. On EVERY
// call, arguments or not, the helper empties the four collections the taxonomy
// marks `crossRun`, state that belongs to no run and that no fixture pattern can
// reach. (riverbed#152.)
//
// Because the purge IS prefix-wide and destructive, this runner REFUSES TO
// START without MONGODB_URL. docs/lanes/outbox.md records a partially-set env
// already wiping a neighbouring lane's fixtures in this repo.
//
// The check is FALSY, not === undefined: `MONGODB_URL= pnpm gate:reader` sets an
// empty string rather than removing the variable, and `mongoUrl()` treats an
// empty value as unset, so a strict-undefined check here would pass the gate that
// is supposed to prove this guard while the purge went somewhere nobody named.
//
// WHAT NO LONGER JUSTIFIES THIS GUARD. It used to say purge-gate-residue.mjs
// "falls back to the shared mongodb://localhost:27019/riverbed", and that stopped
// being true when that script started calling `mongoUrl()`. An unset variable now
// DERIVES a per-worktree database rather than reaching the shared one. The guard
// survives that correction because deriving is not the bar here: it is safe enough
// for a gate that seeds and cleans its own rows, and it is still an inferred target
// for a command whose first act is to delete by prefix.
//
// THE FAST SUBSET (--fast), and why it is derived rather than hand-picked
//
// The full suite takes roughly forty minutes, and gate-dot.mjs and
// gate-probe-poll.mjs account for a large part of it: their windows are
// specified in minutes and their headers explicitly forbid shortening them,
// because an earlier version that allowed it produced failures that were pure
// artifacts — and, worse, could manufacture a false PASS. So the runtime is
// irreducible, and a suite nobody runs per commit is a suite that stops catching
// regressions at the commit that caused them.
//
// Hence two entry points, exactly as the phase plan's risk row prescribes:
//
//   pnpm gate:reader           every PHASE commit — all 65, no exceptions
//   pnpm gate:reader --fast    intermediate checkpoints during an extraction
//
// Membership of the fast subset is DERIVED from measured runtime, not curated:
// a member is in it when its last recorded run took <= FAST_BUDGET_MS. The full
// suite records those timings on every complete run, so the subset re-tunes
// itself as gates get faster or slower and cannot rot into a stale list.
//
// TWO PROPERTIES THAT MAKE THIS SAFE TO TRUST
//
//   * A member with NO recorded timing RUNS. Unknown is treated as fast, not as
//     skippable, so a newly added gate is never silently outside the net — the
//     failure direction is "slower than you wanted", never "not covered".
//   * NOTHING IS DROPPED SILENTLY. Every excluded gate is printed with its
//     recorded runtime and the budget it exceeded. A subset that quietly
//     truncates reads as full coverage when it is not, which is the specific way
//     this kind of split goes wrong.
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { assertLaneEnv, baseUrl, listVars, mailpitUrl, mongoUrl, requireLane } from './lib/lane.mjs'

// Run in THIS checkout whatever directory the caller stands in. The explicit
// `cwd: REPO_ROOT` on each spawn below is kept as well: this makes the paths
// right, that makes it visible at the call site which checkout a child gets.
runFromRepoRoot()

// EVERY PATH BELOW IS ANCHORED HERE, NOT ON THE CALLER'S DIRECTORY.
//
// This runner used to resolve `scripts/`, `.env` and the purge it spawns as
// cwd-relative strings. That is the same defect `lib/mongo-url.mjs` was rewritten
// twice to remove, and it defeated the guard below rather than merely sitting
// beside it: running THIS lane's suite by absolute path from a shell in another
// checkout loaded THAT checkout's `.env`, which sets MONGODB_URL, so the
// fail-closed guard was satisfied by a value the operator never chose for this run.
// The runner then spawned that checkout's purge and gates against it. A
// prefix-wide destructive purge, aimed by the shell's current directory.
//
// `import.meta.url` cannot be influenced by the caller, so the suite now always
// runs the checkout it is part of.
const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = dirname(SCRIPTS_DIR)
// THE RUNNER EXCLUDES ITSELF, and it does so by resolving its own filename
// rather than by hard-coding one. It is named gate-*.mjs and its header names
// src/app/_frontend/reader.tsx, so clause (2) selects it: measured on the first
// --list run, membership came back 66 with gate-reader-suite.mjs in the list,
// which would have made the suite spawn itself once per run, recursively.
// Deriving the name from import.meta keeps this true through a rename.
const SELF = basename(import.meta.filename)
// A literal, matched as text against each gate's SOURCE for the membership rule.
// It is never opened, so it stays relative on purpose: it is a string to search
// for, not a path to read.
const READER_SOURCE = 'src/app/_frontend/reader.tsx'

// Anchored, because this one IS opened, and WRITTEN. Left relative, a run from
// another checkout's shell recorded this suite's timings into that checkout's
// file, which then fed its --fast subset. Wrong numbers, silently, in a file
// nobody would think to suspect.
const TIMINGS = join(SCRIPTS_DIR, 'gate-reader-timings.json')
const FAST = process.argv.includes('--fast')
const FAST_BUDGET_MS = Number(process.env.FAST_BUDGET_MS || 30_000)

// Gates excluded from the derived membership, each with a stated reason. EMPTY
// today.
//
// ⚠ AN EMPTY TABLE IS NOT THE SAME AS NO FILTER, and adding a gate here is not
// how you remove one from the suite. Membership is DERIVED first: a gate that
// matches neither `NAVIGATES` nor `NAMES_READER_SOURCE` is skipped by `continue`
// BEFORE this table is ever consulted, so an entry for such a gate does nothing
// at all and prints no `excluded:` line to say so. Measured on 2026-08-11 against
// the last entry this table held: `--list` resolved 72 members, did not name that
// gate, and printed ZERO `excluded:` lines. The zero is the proof.
const EXCLUSIONS = {}

// NO ENV FILE IS LOADED, AND THE DATABASE MUST BE TYPED (eng-pipeline#51).
// Local values live in the secrets repo's `riverbed/local.env`, which
// `pnpm gate:reader` delivers to this process through `scripts/with-env.mjs`
// (eng-pipeline#53). That file never holds a per-lane name, and the wrapper
// leaves the per-lane names out of a `.env` beside it. So nothing supplies
// MONGODB_URL here except the shell, or an outside clone's own `.env`.
//
// AN UNSET VARIABLE IS NOT A CROSS-LANE HAZARD, AND THE GUARD IS NOT THERE FOR
// THAT. `./lib/mongo-url.mjs` derives a per-worktree database and throws rather
// than guessing, so a LANE with this unset cannot reach the shared database at
// all. In the main checkout it resolves to `riverbed`, correctly, because that is
// the main checkout's own database.
//
// The guard stays anyway, and not out of caution. This suite opens with a
// PREFIX-WIDE DESTRUCTIVE PURGE, and a derived target is still an inferred one.
// `stagger-next-due.ts` refuses a default for exactly this reason, and
// mongo-url.mjs's own docblock cites it. Deriving is safe enough for a gate that
// seeds and cleans its own rows; it is not the bar for a command whose first act
// is to delete by prefix. That wants a target someone typed. The refusal prints
// all three of this lane's values, so the typed set is never a partial one.

if (!process.env.MONGODB_URL) {
  console.error('gate:reader — REFUSING TO START: MONGODB_URL is unset or empty.')
  console.error('')
  console.error('  This suite opens with a prefix-wide destructive purge, so it will not run')
  console.error('  against a database nobody named. Gates now DERIVE one per worktree when this')
  console.error('  is unset, which is safe for seeding but is still an inferred target, and an')
  console.error('  inferred target is not the bar for deleting by prefix.')
  console.error('')
  console.error('')
  console.error('  Name ALL THREE, because they are all or none, and use THIS lane\'s values:')
  console.error(`    BASE_URL=${baseUrl({ env: {} })} \\`)
  console.error(`    MAILPIT_URL=${mailpitUrl({ env: {} })} \\`)
  console.error(`    MONGODB_URL=${mongoUrl({ env: {} })} pnpm gate:reader`)
  process.exit(1)
}

// ALL OR NONE, and this is where a part-set environment stops. The guard above
// asks only that the DATABASE be named, because it is the database this suite
// purges by prefix. Naming it while leaving BASE_URL to derive is the original
// incident verbatim: the purge deletes from the database you typed and every
// assertion afterwards grades whatever server the derivation found. `MAILPIT_URL`
// is under the same rule since RVBD-63, because a mailbox left to default was a
// mailbox shared with every other worktree on the machine.
try {
  assertLaneEnv()
} catch (err) {
  console.error(`gate:reader — REFUSING TO START: ${err.message}`)
  console.error('')
  console.error(`  All of ${listVars()} are required together here, because this suite`)
  console.error('  names its own database and must not derive the server or the mailbox that go')
  console.error('  with it.')
  process.exit(1)
}

const NAVIGATES = /(goto|waitForURL)\([^)]*\/reader/
const NAMES_READER_SOURCE = new RegExp(READER_SOURCE.replace(/[./]/g, (c) => `\\${c}`))

const all = readdirSync(SCRIPTS_DIR)
  .filter((f) => f.startsWith('gate-') && f.endsWith('.mjs') && f !== SELF)
  .sort()

const members = []
const excluded = []
for (const file of all) {
  const src = readFileSync(join(SCRIPTS_DIR, file), 'utf8')
  const navigates = NAVIGATES.test(src)
  const readsSource = NAMES_READER_SOURCE.test(src)
  if (!navigates && !readsSource) continue
  if (EXCLUSIONS[file]) {
    excluded.push({ file, reason: EXCLUSIONS[file] })
    continue
  }
  members.push({ file, navigates, readsSource })
}

// ⚠ ANTI-VACUITY, AND THIS RUNNER NEEDED IT MOST OF ANYTHING IN THE SUITE.
//
// Membership is DERIVED by scanning gate sources for a `/reader` navigation or a
// `reader.tsx` source read. Break either pattern — a gate switching to a helper
// for its `goto`, a rename of the route file — and `members` silently empties.
// Every downstream step then does nothing, `failed.length === 0` holds because
// nothing ran, and the last line prints `gate:reader: PASS` with exit 0. That
// string is what this phase's evidence quotes, so the one check nobody would
// question is the one that can be true of an empty set.
//
// The floor is deliberately a LOWER BOUND rather than the exact 65: the suite is
// meant to grow, and pinning equality here would fail every time a gate is
// added, which trains people to edit the number. It fails only on a collapse.
// ⚠ THE OVERRIDE IS BOUNDED, because an unbounded one defeats the guard it
// configures. `Number(process.env.MEMBER_FLOOR || 60)` accepted `0`, which lets
// an empty membership pass, and `abc`, which yields `NaN` and makes
// `members.length < NaN` false — disabling the check outright. Both are the
// exact outcome the floor was added to prevent, and neither announced itself,
// because the effective value appeared only inside the failure message.
//
// Reachable without anyone typing it: a stray line in the local env file would
// set it for every lane at once.
const FLOOR_DEFAULT = 60
const FLOOR_MIN = 50
const rawFloor = process.env.MEMBER_FLOOR
const parsedFloor = rawFloor === undefined ? FLOOR_DEFAULT : Number(rawFloor)
if (!Number.isFinite(parsedFloor) || parsedFloor < FLOOR_MIN) {
  console.error(
    `FAIL: MEMBER_FLOOR=${JSON.stringify(rawFloor)} is not a usable floor.\n` +
      `      It must be a finite number of at least ${FLOOR_MIN}. A lower or non-numeric value\n` +
      `      disables the anti-vacuity check below, which is the one thing that stops this\n` +
      `      runner printing PASS over an empty membership.`,
  )
  process.exit(1)
}
const MEMBER_FLOOR = parsedFloor
if (members.length < MEMBER_FLOOR) {
  console.error(
    `FAIL: derived membership collapsed to ${members.length}, under the floor of ${MEMBER_FLOOR}.\n` +
      `      Nothing below this line ran, so a PASS here would mean nothing. The selection rule —\n` +
      `      a /reader navigation, or naming src/app/_frontend/reader.tsx as source — has stopped\n` +
      `      matching. Fix the RULE or the gates, never this floor.`,
  )
  process.exit(1)
}

console.log(`gate:reader — ${all.length} gate scripts scanned, ${members.length} members selected (floor ${MEMBER_FLOOR})`)
console.log(`  ${members.filter((m) => m.navigates).length} navigate to /reader`)
console.log(`  ${members.filter((m) => m.readsSource && !m.navigates).length} name reader.tsx as source`)
for (const e of excluded) console.log(`  excluded: ${e.file} — ${e.reason}`)
console.log(`  database: ${process.env.MONGODB_URL}`)
console.log(`  base url: ${process.env.BASE_URL}`)
console.log(`  mailbox:  ${process.env.MAILPIT_URL}`)
console.log('')

const only = process.env.GATE_ONLY
let selected = only ? members.filter((m) => m.file.includes(only)) : members
if (only) console.log(`GATE_ONLY=${only} — running ${selected.length} of ${members.length}\n`)

// The fast subset, derived from recorded timings.
const timingsFile = existsSync(TIMINGS) ? JSON.parse(readFileSync(TIMINGS, 'utf8')) : {}
const recorded = timingsFile.gates ?? {}
const alwaysRun = timingsFile.alwaysRun ?? {}
if (FAST) {
  const keep = (m) => (recorded[m.file] ?? 0) <= FAST_BUDGET_MS || alwaysRun[m.file]
  const slow = selected.filter((m) => !keep(m))
  const overridden = selected.filter((m) => alwaysRun[m.file] && (recorded[m.file] ?? 0) > FAST_BUDGET_MS)
  selected = selected.filter(keep)
  if (overridden.length) {
    console.log(`--fast — ${overridden.length} gate(s) kept DESPITE exceeding the budget:`)
    for (const o of overridden) {
      console.log(`    ${((recorded[o.file] ?? 0) / 1000).toFixed(1)}s  ${o.file} — ${alwaysRun[o.file]}`)
    }
  }
  const unmeasured = selected.filter((m) => recorded[m.file] == null)

  console.log(`--fast — budget ${(FAST_BUDGET_MS / 1000).toFixed(0)}s per gate`)
  console.log(`  running ${selected.length} of ${members.length} members`)
  if (unmeasured.length) {
    console.log(
      `  ${unmeasured.length} have no recorded timing and RUN anyway (unknown is treated as fast, never as skippable): ${unmeasured
        .map((m) => m.file)
        .join(', ')}`,
    )
  }
  // Never drop anything silently: name every excluded gate and its cost.
  console.log(`  EXCLUDED (${slow.length}) — these are covered only by the full suite:`)
  for (const s of [...slow].sort((a, b) => (recorded[b.file] ?? 0) - (recorded[a.file] ?? 0))) {
    console.log(`    ${((recorded[s.file] ?? 0) / 1000).toFixed(1)}s  ${s.file}`)
  }
  console.log('')
  console.log('  ⚠ --fast IS NOT AC 2 EVIDENCE. Run the full `pnpm gate:reader` at every phase commit.')
  console.log('')
}

// --list prints the resolved membership and exits WITHOUT running the purge or
// any gate. It exists so the phase file's evidence can quote the exact member
// list without a 40-minute run, and so the fast subset can be inspected safely.
if (process.argv.includes('--list')) {
  console.log(`resolved membership (${selected.length}):`)
  for (const m of selected) console.log(`  ${m.file}`)
  process.exit(0)
}

// PREFLIGHT: the dev server must actually be serving /reader.
//
// Without this, a server that is down or mid-restart produces 65 consecutive
// failures whose messages are all about assertions and none about the server —
// the run costs 40 minutes and tells you the wrong thing.
const health = async (url) => {
  try {
    const res = await fetch(url, { redirect: 'manual' })
    return res.status
  } catch {
    return 0
  }
}

const LANE_BASE = baseUrl()
const preflight = await health(`${LANE_BASE}/reader`)
if (preflight === 0) {
  console.error(`gate:reader — REFUSING TO START: nothing is serving ${LANE_BASE}/reader`)
  console.error('')
  console.error('  Start the lane dev server first, and note that the kick, refresh and')
  console.error('  feed-health gates additionally require ALLOW_LOOPBACK_FETCH=1:')
  console.error('    ALLOW_LOOPBACK_FETCH=1 pnpm dev')
  process.exit(1)
}
console.log(`preflight: ${LANE_BASE}/reader responds ${preflight}\n`)

// PROVE THE PAIR BEFORE DESTROYING ANYTHING. The preflight above proves a server
// answers; it cannot prove that server writes to the database the next line is
// about to purge by prefix. Nothing a server exposes says which database it uses,
// so the proof is a write through the server, read back out of this process's own
// Mongo connection. Every member repeats it for itself.
await requireLane({ server: true, mail: true })

// The purge, once, before the suite.
console.log('--- purge-gate-residue.mjs --apply ---')
const purge = spawnSync('node', [join(SCRIPTS_DIR, 'purge-gate-residue.mjs'), '--apply'], {
  stdio: 'inherit',
  env: process.env,
  // See SCRIPTS_DIR: a child inherits the PARENT's directory, and these scripts
  // read `src/**` relatively, so the path alone is not enough.
  cwd: REPO_ROOT,
})
if (purge.status !== 0) {
  console.error(`\ngate:reader — purge failed (exit ${purge.status}); refusing to run the suite.`)
  process.exit(1)
}
console.log('')

const started = Date.now()
const results = []
for (const [i, m] of selected.entries()) {
  const label = `[${i + 1}/${selected.length}] ${m.file}`
  console.log(`\n=== ${label} ===`)
  const t0 = Date.now()
  const run = spawnSync('node', [join(SCRIPTS_DIR, m.file)], { stdio: 'inherit', env: process.env, cwd: REPO_ROOT })
  const ms = Date.now() - t0

  // On a failure, probe the server before moving on and record its health with
  // the result. A dev server that has fallen over — or is showing a Vite error
  // overlay, which intercepts pointer events and makes every subsequent click
  // time out — reports as an assertion failure in the gate's own output. That
  // has already cost one confusing debug cycle in this lane: gate-toggle.mjs
  // failed with "click timeout" while passing in isolation, because a
  // <vite-error-overlay> left over from a transient fetch error was swallowing
  // the clicks. Recording health at the moment of failure separates
  // "the product broke" from "the environment broke".
  const serverAfter = run.status === 0 ? null : await health(`${LANE_BASE}/reader`)
  console.log(`--- ${m.file}: exit ${run.status} in ${(ms / 1000).toFixed(1)}s ---`)

  // ONE RETRY, FOR INFORMATION ONLY — it never turns a red run green.
  //
  // A gate that fails once and passes on an immediate re-run is a flake, and
  // knowing that at the end of a 40-minute suite is worth a great deal: without
  // it the only way to tell a flake from a regression is to run the whole thing
  // again. `gate-sheet-swipe.mjs` did exactly this — a 30s timeout waiting for
  // the article sheet, then three clean isolated runs.
  //
  // The exit code deliberately still reflects the FIRST result. A retry that
  // could rescue the run would quietly convert real intermittent regressions
  // into green, which is the failure mode retries are notorious for. A red suite
  // stays red; the report just tells you which kind of red it is.
  // Not retried above RETRY_MAX_MS: the poll and dot gates run for minutes, so a
  // genuine regression there would add a second multi-minute run to a 40-minute
  // suite before reporting anything. The recorded timings are already loaded, so
  // the threshold costs nothing to apply.
  const RETRY_MAX_MS = Number(process.env.RETRY_MAX_MS || 120_000)
  let retry = null
  if (run.status !== 0 && ms > RETRY_MAX_MS) {
    console.log(
      `    NOT retried: took ${(ms / 1000).toFixed(0)}s, over the ${(RETRY_MAX_MS / 1000).toFixed(0)}s retry threshold. Classify this one by hand.`,
    )
  } else if (run.status !== 0) {
    console.log(`    retrying once to classify (this cannot make the run green)…`)
    const again = spawnSync('node', [join(SCRIPTS_DIR, m.file)], { stdio: 'inherit', env: process.env, cwd: REPO_ROOT })
    retry = again.status
    console.log(
      retry === 0
        ? `    ⚠ FLAKE: ${m.file} passed on an immediate retry. The suite still FAILS on the first result.`
        : `    CONFIRMED: ${m.file} failed twice — this is a regression, not a flake.`,
    )
    console.log(
      serverAfter === 200
        ? `    (server was healthy at the first failure: ${LANE_BASE}/reader → 200)`
        : `    ⚠ SERVER UNHEALTHY AT FAILURE: ${LANE_BASE}/reader → ${serverAfter}. Check the dev-server log for an error overlay or a restart before believing the assertion.`,
    )
  }
  results.push({ file: m.file, status: run.status, ms, serverAfter, retry })
}

const failed = results.filter((r) => r.status !== 0)
const totalMs = Date.now() - started

// Record timings, but ONLY from a complete full-suite run. A --fast or
// GATE_ONLY run sees a subset, and writing from it would delete the recorded
// cost of every gate it did not run — which would then quietly promote those
// gates into the fast subset as "unmeasured". The subset must never be able to
// shrink itself.
// ...and ONLY from a run where every member passed. A failed run's durations are
// not the gates' real cost: a gate killed at 40s by a flake would be demoted out
// of --fast for good, and one that crashes in 2s would be promoted into it. The
// "the subset cannot shrink itself" property depends on this check as much as on
// the FAST/only guards.
if (!FAST && !only && failed.length === 0) {
  const gates = { ...recorded }
  for (const r of results) gates[r.file] = r.ms
  // Spread the existing file FIRST so hand-authored keys survive. alwaysRun in
  // particular is a deliberate override of the budget rule; rebuilding the file
  // from a fixed literal would silently delete it on the next full run and the
  // fast subset would quietly lose coverage it was given on purpose.
  writeFileSync(
    TIMINGS,
    `${JSON.stringify(
      {
        ...timingsFile,
        $comment:
          'Measured per-gate runtime for the reader suite, written by scripts/gate-reader-suite.mjs on a complete full-suite run. Read by --fast to derive the fast subset (see that file). Checked in so the subset is reproducible on a fresh clone rather than depending on a local run having happened. Values are milliseconds.',
        budgetMsDefault: timingsFile.budgetMsDefault ?? 30_000,
        recordedAt: new Date().toISOString().slice(0, 10),
        totalMs,
        gates,
      },
      null,
      2,
    )}\n`,
  )
  console.log(`\ntimings recorded → ${TIMINGS}`)
}

console.log(`\n${'='.repeat(60)}`)
console.log(`gate:reader — ${results.length} gates in ${(totalMs / 1000 / 60).toFixed(1)} min`)
console.log(`${'='.repeat(60)}`)

const slowest = [...results].sort((a, b) => b.ms - a.ms).slice(0, 5)
console.log('slowest 5:')
for (const s of slowest) console.log(`  ${(s.ms / 1000).toFixed(1)}s  ${s.file}`)

if (failed.length) {
  console.error(`\nFAILED (${failed.length}):`)
  for (const f of failed) {
    const kind = f.retry === 0 ? 'FLAKE (passed on retry)' : f.retry === null ? '' : 'CONFIRMED (failed twice)'
    console.error(`  exit ${f.status}  ${f.file}${kind ? `  — ${kind}` : ''}`)
  }
  process.exit(1)
}

console.log('\ngate:reader: PASS')
