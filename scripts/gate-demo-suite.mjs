// The `/demo` gate suite (`pnpm gate:demo`).
//
// ⚠ IT EXISTS BECAUSE THE DEMO GATES WERE REACHABLE FROM NOTHING. Every gate
// this project added for `/demo` navigates only to that route, so none of them
// is selected by `gate-reader-suite.mjs`, whose membership rule is "does this
// gate drive `/reader`". That was correct, and it left every `/demo` gate this
// project added reachable from no automated run: not a `package.json` script,
// not a CI job, not a suite. AC 26(b) asks the BROWSER SUITE to assert the
// runtime drift guard, and a guard a human has to remember to run by hand is
// not that.
//
// ⚠ MEMBERSHIP IS DERIVED, NOT LISTED, for the same reason the reader suite
// derives its own: a hand-maintained list is a place to forget a gate. Every
// `scripts/gate-demo*.mjs` except this file is a member, plus
// `gate-waitlist-anchor.mjs`, which drives `/demo` under a name that does not
// start with `gate-demo`.
//
// ⚠ THE FLOOR IS THE ANTI-VACUITY CHECK. If the glob ever resolves to fewer
// members than the floor, the suite FAILS rather than reporting success over a
// short list. A suite that silently selects nothing passes every time.
//
// This suite does NOT replace `pnpm gate:reader`. That one owns AC 2, the
// promise that `/reader` did not move, and it is the phase-close instrument.
// This one owns `/demo`.
//
// Env: BASE_URL, MAILPIT_URL and MONGODB_URL, all three or none of them. Each
// member re-proves the lane for itself; this suite proves only its own.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { assertLaneEnv, requireLane } from './lib/lane.mjs'

// Run in THIS checkout whatever directory the caller stands in. The explicit
// `cwd: REPO_ROOT` on each spawn below is kept as well: this makes the paths
// right, that makes it visible at the call site which checkout a child gets.
runFromRepoRoot()

// ANCHORED HERE, NOT ON THE CALLER'S DIRECTORY. This file had the same defect
// `gate-reader-suite.mjs` did: `.env` and the gate paths were cwd-relative, so
// running THIS checkout's demo suite from a shell standing in another one loaded
// THAT checkout's `.env` and ran THAT checkout's gates. These gates seed and clean
// rows, so it is a cross-lane write, which is the class `lib/mongo-url.mjs` exists
// to close. `import.meta.url` cannot be influenced by the caller.
const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = dirname(SCRIPTS_DIR)

// NO ENV FILE IS LOADED (eng-pipeline#51). Local values live in the secrets
// repo's `riverbed/local.env`, which `pnpm gate:demo` delivers to this process
// through `scripts/with-env.mjs` (eng-pipeline#53). That file never holds a
// per-lane name, and the wrapper leaves the per-lane names out of a `.env` beside
// it. The lane's port and database derive from this worktree's directory, as below.

// THE OLD GUARD HERE DEMANDED `BASE_URL` AND ITS REASON IS GONE. It read: every
// member falls back to http://localhost:3000, which in this repo is another
// worktree's server, so the suite would report PASS about an app it was not asked
// to measure. That fallback no longer exists — `lib/lane.mjs` derives this lane's
// port from this worktree's directory, so a bare run measures this lane by
// construction and a demand for a hand-typed URL only invites a typo.
//
// What replaces it is the rule that fallback actually broke: the app server, the
// mailbox and the database must name ONE lane. Set all three by hand, or set none.
try {
  assertLaneEnv()
} catch (err) {
  console.error(`gate:demo — REFUSING TO START: ${err.message}`)
  process.exit(1)
}

// And prove it, rather than trusting two strings that merely look consistent. A
// dev server STARTED with the wrong environment answers on the right port and
// writes somewhere else, which no comparison can see.
const LANE = await requireLane({ server: true })
console.log(`gate:demo — lane ${LANE.name}: ${LANE.base}`)

// NOTHING IS WRITTEN BACK INTO `process.env` HERE. A parent that exports one of
// the two values leaves its children a HALF-SET environment, which is the state
// the all-or-none rule exists to reject, and exporting both would make the suite a
// second source of truth about the lane. Each member derives and proves for
// itself, from the same worktree, and gets the same answer.

const SELF = basename(import.meta.filename)

// ⚠ THE FLOOR TRACKS THE CURRENT MEMBERSHIP EXACTLY, and it has to. A floor set
// comfortably below the real count is not an anti-vacuity check, it is a
// slack budget: at 8 against 16 members, a rename or a move of the eight
// `/demo` gates this project added resolves the eight that came before them,
// clears `8 < 8`, and prints `PASS — 8 of 8` while the runtime drift guard
// silently stops running. That is the same "reachable from no automated run"
// failure this suite exists to close, one level up.
//
// Raised deliberately when a gate is added. Lowering it is a decision, not a
// maintenance edit.
const MEMBER_FLOOR = 16

const members = readdirSync(SCRIPTS_DIR)
  .filter((f) => f.endsWith('.mjs') && f !== SELF)
  .filter((f) => f.startsWith('gate-demo') || f === 'gate-waitlist-anchor.mjs')
  .sort()

console.log(`gate:demo — ${members.length} member(s) (floor ${MEMBER_FLOOR})`)
for (const m of members) console.log(`  ${m}`)
console.log('')

if (process.argv.includes('--list')) process.exit(0)

if (members.length < MEMBER_FLOOR) {
  console.error(`gate:demo: FAIL — ${members.length} members resolved, below the floor of ${MEMBER_FLOOR}. The selection rule is broken, not the product.`)
  process.exit(1)
}

const failed = []
for (const m of members) {
  const started = Date.now()
  try {
    // `cwd` is set, not just the script path. A child inherits the PARENT's
    // directory otherwise, and these gates read `src/**` with relative paths, so an
    // anchored path alone would still leave them asserting against another checkout.
    execFileSync('node', [join(SCRIPTS_DIR, m)], { stdio: 'inherit', cwd: REPO_ROOT })
    console.log(`\n── ${m}: PASS (${((Date.now() - started) / 1000).toFixed(1)}s)\n`)
  } catch {
    failed.push(m)
    console.error(`\n── ${m}: FAIL (${((Date.now() - started) / 1000).toFixed(1)}s)\n`)
  }
}

console.log('='.repeat(60))
if (failed.length === 0) {
  console.log(`gate:demo: PASS — ${members.length} of ${members.length}`)
  process.exit(0)
}
console.error(`gate:demo: FAIL — ${failed.length} of ${members.length}: ${failed.join(', ')}`)
process.exit(1)
