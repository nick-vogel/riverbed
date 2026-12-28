// MEASURE THE RESIDUE THAT `purge-gate-residue.mjs --apply` DOES NOT CATCH.
//
// A MEASUREMENT INSTRUMENT, NOT A SUITE RUNNER. It runs every gate back to back
// against one database to find out what survives a purge. It is not `pnpm
// gate:reader` and its exit status is not a verdict on the product: `gate-dot`
// and `gate-retirement` are load-sensitive and a back-to-back run shows them
// failing with nothing wrong. `docs/lanes/README.md` says this again where an
// operator will find it.
//
// riverbed#68 counts gate scripts that do not wire `_fixture-cleanup.mjs` and
// calls that number the problem. It is a proxy. The real problem is the residue
// that survives the compensating control, and nobody had measured it.
//
// METHOD, per gate, in order:
//
//   1. snapshot every collection's `_id` set                      (the "before")
//   2. run the gate
//   3. run `purge-gate-residue.mjs --apply`
//   4. snapshot again                                             (the "after")
//   5. residue = ids in "after" that were not in "before"
//   6. the "after" becomes the next gate's "before"
//
// Step 6 is what makes this ATTRIBUTABLE, and step 5 is only trustworthy because
// the purge is proven to run before the first gate. Both properties live in
// `lib/residue-attribution.mjs`, where `residue-attribution.test.mjs` makes each
// one FAIL on purpose; a safety property that has never been observed to fail
// has not been shown to work.
//
// ⚠ **IT REPORTS THREE CATEGORIES AND NOT ONE TOTAL** (riverbed#154). One total
// was misleading in three ways at once: real content the cleanup keeps ON
// PURPOSE, fixture rows a cleanup tool claims and missed, and rows in
// collections nothing sweeps at all. Only the middle one is a defect, and it was
// 194 of 1,237 rows when the epic opened. `lib/residue-categories.mjs` holds the
// rule, and it stays NEGATIVE: anything no fixture predicate matches is kept. An
// allowlist of real hosts was rejected, because it rots the first time a gate
// subscribes to something new.
//
// Ids, not counts. A count says "3 items remain" and cannot tell a leaked row
// from a replaced one; an id set names the documents, so the report can print
// them and a human can recognise what they are.
//
// The purge runs BETWEEN gates rather than once at the end, deliberately. Run
// once at the end it measures the same total, but it cannot say which gate
// produced it, and "which gates matter" is the entire question.
//
// Usage, from the lane's worktree, with the lane's own database named:
//
//   MONGODB_URL=mongodb://localhost:27019/riverbed-68 node scripts/measure-gate-residue.mjs
//
// Optional: LIMIT=<n> to stop after n gates, GATES=<a,b> to run only those,
// GATE_TIMEOUT_MS to change the per-gate cap (default 8 minutes).
import { readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { MongoClient } from 'mongodb'

import {
  FIXTURE_FEED_QUERY,
  FIXTURE_ITEM_QUERY,
  FIXTURE_PAGE_QUERY,
  FIXTURE_USER_QUERY,
  FIXTURE_WAITLIST_QUERY,
  collectionNameForSlug,
} from './lib/collection-taxonomy.mjs'
import { SUITES } from './lib/gate-suites.mjs'
import { LANE_VARS } from './lib/lane.mjs'
import { REPO_ROOT, runFromRepoRoot } from './lib/repo-root.mjs'
import { CATEGORIES, CATEGORY_NOTES, summariseResidue } from './lib/residue-categories.mjs'
import { InstrumentUnproven, measureResidue } from './lib/residue-attribution.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs. This harness
// spawns ~120 of them and hands each one a `cwd`, so getting it wrong here would
// measure a different worktree's gates against this lane's database.
runFromRepoRoot()

const ROOT = REPO_ROOT
const MONGO = process.env.MONGODB_URL

if (!MONGO) {
  console.error('measure-gate-residue: set MONGODB_URL. This runs a prefix-wide purge between gates.')
  process.exit(1)
}
if (!/^mongodb:\/\/(localhost|127\.0\.0\.1)[:/]/.test(MONGO)) {
  console.error(`Refusing a non-local database: ${MONGO}`)
  process.exit(1)
}

const GATE_TIMEOUT_MS = Number(process.env.GATE_TIMEOUT_MS || 8 * 60 * 1000)

// NOT MEASURABLE THIS WAY, each for its own reason.
//
//   * the suite RUNNERS spawn the members, so running them would attribute
//     every member's residue to the runner and double every member's runtime.
//   * gate-lane-mismatch DELIBERATELY breaks the lane environment to assert the
//     refusals, so it must never be handed a working one.
//   * gate-version-orphans and gate-fixture-widening each run
//     `purge-gate-residue.mjs --apply` themselves, and that is THIS harness's
//     instrument. A member that fires the instrument mid-gate deletes rows the
//     harness has not snapshotted yet, and every attribution after it is a
//     statement about a database somebody else purged.
const NOT_MEMBERS = new Set([
  ...Object.keys(SUITES),
  'gate-lane-mismatch.mjs',
  'gate-version-orphans.mjs',
  'gate-fixture-widening.mjs',
])

const only = (process.env.GATES || '').split(',').map((s) => s.trim()).filter(Boolean)
let gates = readdirSync(join(ROOT, 'scripts'))
  .filter((f) => (f.startsWith('gate-') || f === 'access-matrix.mjs') && f.endsWith('.mjs'))
  .filter((f) => !f.endsWith('.test.mjs'))
  .filter((f) => !NOT_MEMBERS.has(f))
  .sort()
if (only.length) gates = gates.filter((f) => only.includes(f) || only.includes(f.replace(/\.mjs$/, '')))
if (process.env.LIMIT) gates = gates.slice(0, Number(process.env.LIMIT))

const client = new MongoClient(MONGO)
await client.connect()
const db = client.db()

// A Map of collection name -> Map of id string -> the raw id. Collections come from
// listCollections every time: a gate can CREATE one, and a snapshot taken from a
// fixed list would miss exactly the rows a new collection holds.
//
// ⚠ **MONGO'S OWN `system.*` COLLECTIONS ARE EXCLUDED** (riverbed#155). The
// 2026-09-16 run reported 35 rows of `system.profile`, which is the database
// profiler's output and not a row this application ever wrote. No cleanup tool
// should delete it and the taxonomy does not classify it, so the categories rule
// could only ever call it "nothing sweeps this collection" and inflate the one
// category a reader is meant to act on. The main development database holds 345
// such rows, so this is not a rounding error.
const SYSTEM_COLLECTION = /^system\./
const snapshot = async () => {
  const names = (await db.listCollections().toArray())
    .map((c) => c.name)
    .filter((name) => !SYSTEM_COLLECTION.test(name))
    .sort()
  const out = new Map()
  for (const name of names) {
    const docs = await db.collection(name).find({}, { projection: { _id: 1 } }).toArray()
    out.set(name, new Map(docs.map((d) => [String(d._id), d._id])))
  }
  return out
}

// THE FIXTURE ROWS THIS DATABASE STILL HOLDS, BY COLLECTION, read fresh after
// every gate. The categories rule needs them to answer for a row that carries no
// fixture shape of its own: an `item-states` row is a fixture because its OWNER
// is, and a `_feeds_versions` row is a fixture because its PARENT is.
//
// The queries and the collection names both come from the taxonomy, which is the
// same single source the purge reads, so the instrument cannot hold a second
// opinion about what a fixture is and report the purge as wrong for agreeing
// with itself.
const FIXTURE_QUERIES = [
  [collectionNameForSlug('feeds'), FIXTURE_FEED_QUERY],
  [collectionNameForSlug('items'), FIXTURE_ITEM_QUERY],
  [collectionNameForSlug('users'), FIXTURE_USER_QUERY],
  [collectionNameForSlug('marketing-pages'), FIXTURE_PAGE_QUERY],
  [collectionNameForSlug('waitlist'), FIXTURE_WAITLIST_QUERY],
  // Better Auth's own identity row, which is separate from Payload's `users` and
  // is the parent of every `session`, `account` and `passkey`.
  ['user', FIXTURE_USER_QUERY],
]

const fixtureIdSets = async (present) => {
  const out = new Map()
  for (const [coll, query] of FIXTURE_QUERIES) {
    if (!present.has(coll)) continue
    const rows = await db.collection(coll).find(query, { projection: { _id: 1 } }).toArray()
    out.set(coll, new Set(rows.map((d) => String(d._id))))
  }
  return out
}

// ⚠ AN ID LIST IS READ IN BATCHES, because a query is one BSON document and the
// limit is 16MB. One gate has left 400 items behind before now, and the main dev
// database is two orders of magnitude bigger than a lane, so the same batch size
// `purge-gate-residue.mjs` uses for its deletes applies to this read.
const READ_BATCH = 20_000

/** The full residue rows, by collection, for the ids one gate left behind. */
const rowsFor = async (residue) => {
  const out = {}
  for (const [coll, rowIds] of Object.entries(residue)) {
    const rows = []
    for (let i = 0; i < rowIds.length; i += READ_BATCH) {
      rows.push(...(await db.collection(coll).find({ _id: { $in: rowIds.slice(i, i + READ_BATCH) } }).toArray()))
    }
    out[coll] = rows
  }
  return out
}

// TWO ENVIRONMENTS, AND THE DIFFERENCE BETWEEN THEM IS THE POINT.
//
// `scripts/lib/lane.mjs` refuses a PART SET of BASE_URL / MAILPIT_URL / MONGODB_URL,
// and CLAUDE.md says a single gate should name NONE of the three: it derives all
// three from its own location, which is correct by construction in every worktree.
// Naming only MONGODB_URL here would make every one of the 122 children refuse to
// start, and the measurement would report 122 failures and zero residue.
//
// The purge is the opposite case. It deletes by prefix and therefore demands a
// database someone typed. It gets the one this harness was given.
//
// Both resolve to the same database, because the harness refuses to run unless the
// caller names this lane's own. The assertion below proves that rather than assuming.
//
// The three names come from `LANE_VARS` rather than being typed, which is both
// the single source and the reason this file does not have to declare
// `requireLane({ mail: true })`: it never reads a mailbox, it only forwards the
// value, and `lane.test.mjs` selects a mail reader by the literal token.
const BASE_ENV = { ...process.env }
for (const name of LANE_VARS) delete BASE_ENV[name]

const gateEnv = {
  ...BASE_ENV,
  ALLOW_LOOPBACK_FETCH: '1',
  CRON_SECRET: 'dev',
  PAYLOAD_SECRET: 'dev',
  BETTER_AUTH_SECRET: 'dev',
}

// The lane's three values, derived the way a bare gate derives them: in a child
// with none of the three named, so `lane.mjs` takes them from the worktree.
//
// `laneEnv()` returns them already keyed by the variable each one belongs to, so
// this harness never binds a lane value to a name of its own. It used to, and the
// value it bound them from was a positional array zipped against `LANE_VARS`;
// reordering that constant would have handed the purge a Mongo URL as its
// `BASE_URL` with nothing to catch it.
const derived = (() => {
  const probe = spawnSync(
    'node',
    ['-e', "import('./scripts/lib/lane.mjs').then((m) => process.stdout.write(JSON.stringify(m.laneEnv())))"],
    { cwd: ROOT, env: gateEnv, encoding: 'utf8' },
  )
  try {
    return JSON.parse(probe.stdout)
  } catch {
    console.error('Could not derive this lane from scripts/lib/lane.mjs:')
    console.error(probe.stderr || probe.stdout)
    process.exit(1)
  }
})()

// ALL THREE, not just the database. `lane.mjs` refuses a PART SET in either
// direction, so handing the purge MONGODB_URL alone makes it throw before it
// deletes anything, and it throws on STDERR with a zero exit from the harness's
// point of view, so the run looks healthy and reports every fixture as residue.
// That happened on the first smoke run: 24 rows of "leak" that were really one
// purge that never started.
const purgeEnv = { ...gateEnv, ...derived, MONGODB_URL: MONGO }

const purge = async () => {
  const p = spawnSync('node', ['scripts/purge-gate-residue.mjs', '--apply'], {
    cwd: ROOT,
    env: purgeEnv,
    encoding: 'utf8',
    timeout: 5 * 60 * 1000,
  })
  return { ok: p.status === 0, detail: ((p.stderr || '') + (p.stdout || '')).slice(-400) }
}

// A gate that derives a DIFFERENT database than the one being measured would leak
// into a database this report never looks at, and every row would read as clean.
if (derived.MONGODB_URL !== MONGO) {
  console.error(`A gate would derive ${derived.MONGODB_URL || '(nothing)'}, but this run measures ${MONGO}.`)
  console.error('Run this from the worktree whose lane database you named.')
  process.exit(1)
}

const OUT = process.env.OUT || join(ROOT, '.measure', 'residue.json')
mkdirSync(dirname(OUT), { recursive: true })

// How much of a failing gate's output the artefact keeps. `TAIL_CHARS` is per
// STREAM, so a failure is never hidden by a long run of passing output on the
// other one. `FAILURE_LINES` bounds the assertion list for the pathological case,
// a gate that fails a hundred assertions in a loop; the last ones are kept because
// a gate stops at its first fatal error and the tail is where it stopped.
const TAIL_CHARS = 1_200
const FAILURE_LINES = 40

const runGate = async (gate) => {
  const started = Date.now()
  const run = spawnSync('node', [join('scripts', gate)], {
    cwd: ROOT,
    env: gateEnv,
    encoding: 'utf8',
    timeout: GATE_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
  })
  const status = run.error?.code === 'ETIMEDOUT' ? 'timeout' : run.status === 0 ? 'pass' : 'fail'
  return {
    status,
    exit: run.status,
    ms: Date.now() - started,
    // ⚠ **THE FAILING ASSERTIONS ARE KEPT SEPARATELY, AND THE TWO STREAMS ARE
    // NEVER CONCATENATED** (riverbed#155). This was one field,
    // `(stderr + stdout).slice(-1200)`, and it threw away the only lines worth
    // reading: a gate prints `ok:` to stdout and `FAIL:` to stderr, stderr was
    // concatenated FIRST, and slicing the END therefore cut every failure line off
    // whenever a gate printed more than 1,200 characters of passing output. Which
    // is all of them. The 2026-09-16 run recorded three failing gates whose reason
    // could not be read back from the artefact at all, and each reason had to be
    // reproduced by hand.
    //
    // ⚠ **BOTH TAILS ARE KEPT, and `failures` does not replace them.** A first fix
    // kept `failures` and one tail of `stdout || stderr`, and review caught that
    // it loses MORE than the old field did: a gate that prints `ok:` lines and then
    // dies on an uncaught exception has its stack in stderr and no `FAIL:` line at
    // all, so both fields would have been silent. A refusal with no stdout, such as
    // `gate-feed-health` without `CRON_SECRET`, is the same shape. The streams are
    // sliced independently so neither can hide the other.
    failures: status === 'pass' ? undefined : (run.stderr || '').match(/^FAIL.*$/gm)?.slice(-FAILURE_LINES),
    stderrTail: status === 'pass' ? undefined : (run.stderr || '').slice(-TAIL_CHARS),
    stdoutTail: status === 'pass' ? undefined : (run.stdout || '').slice(-TAIL_CHARS),
  }
}

/** The three category totals across every gate measured so far. */
const runningTotals = Object.fromEntries(CATEGORIES.map((c) => [c, 0]))
const results = []

console.log(`measuring ${gates.length} gates against ${MONGO}`)

const onResult = async (result, after) => {
  const present = new Set(after.keys())
  const rowsByCollection = await rowsFor(result.residue)
  // THE LIVE ID SET COMES FROM THE SNAPSHOT THIS GATE PRODUCED, not from a fresh
  // read. It is what tells an ORPHANED version row, whose parent document is
  // already gone, from history the cleanup keeps on purpose, and 275 of the 1,237
  // rows measured on 2026-09-14 were orphans. A fresh read would describe a
  // database one gate further on.
  const liveIds = new Map([...after].map(([coll, rows]) => [coll, new Set(rows.keys())]))
  const summary = summariseResidue({ rowsByCollection, fixtureIds: await fixtureIdSets(present), liveIds })
  for (const category of CATEGORIES) runningTotals[category] += summary.totals[category]

  const total = Object.values(result.residue).reduce((n, a) => n + a.length, 0)

  // A sample, not the whole row set. The point of the report is to let a human
  // recognise WHAT leaked; 400 near-identical item ids do not help with that, and
  // the count beside them already carries the size.
  const sample = Object.fromEntries(Object.entries(rowsByCollection).map(([coll, rows]) => [coll, rows.slice(0, 3)]))

  results.push({
    gate: result.gate,
    status: result.status,
    exit: result.exit,
    ms: result.ms,
    residueTotal: total,
    categories: summary.totals,
    byCategory: summary.byCategory,
    residue: Object.fromEntries(Object.entries(result.residue).map(([k, v]) => [k, v.length])),
    residueIds: Object.fromEntries(Object.entries(result.residue).map(([k, v]) => [k, v.map(String)])),
    sample,
    purgeFailed: result.purgeFailed,
    failures: result.failures,
    stderrTail: result.stderrTail,
    stdoutTail: result.stdoutTail,
  })

  const n = results.length
  const c = summary.totals
  console.log(
    `[${String(n).padStart(3)}/${gates.length}] ${result.gate.padEnd(38)} ${result.status.padEnd(7)} ` +
      `${String(Math.round(result.ms / 1000)).padStart(4)}s  residue ${String(total).padStart(5)}  ` +
      `kept ${String(c['kept-on-purpose']).padStart(4)}  fixture ${String(c['fixture-survived']).padStart(4)}  ` +
      `unswept ${String(c.unswept).padStart(4)}  ` +
      Object.entries(result.residue)
        .map(([k, v]) => `${k}:${v.length}`)
        .join(' '),
  )

  writeFileSync(
    OUT,
    JSON.stringify({ mongo: MONGO, at: new Date().toISOString(), totals: runningTotals, results }, null, 2),
  )
}

try {
  await measureResidue({ gates, snapshot, runGate, purge, onResult })
} catch (e) {
  if (!(e instanceof InstrumentUnproven)) throw e
  // The purge is this measurement's instrument. A silent failure of the
  // instrument reads as a maximal leak, so the run stops here rather than
  // reporting every fixture row in the database as somebody's leak.
  console.error(`${e.message}:`)
  console.error(e.detail)
  await client.close()
  process.exit(1)
}

// THE REPORT IS A BREAKDOWN AND NOT A TOTAL. One total was misleading in three
// separate ways at once, and only one of the three is a defect.
console.log('\n=== residue by category ===')
for (const category of CATEGORIES) {
  console.log(`  ${category.padEnd(18)} ${String(runningTotals[category]).padStart(6)}  ${CATEGORY_NOTES[category]}`)
}

for (const category of CATEGORIES) {
  const collections = Object.entries(
    results.reduce((acc, r) => {
      for (const [coll, block] of Object.entries(r.byCategory[category] ?? {})) {
        acc[coll] = (acc[coll] ?? 0) + block.count
      }
      return acc
    }, {}),
  ).sort((a, b) => b[1] - a[1])
  if (!collections.length) continue
  console.log(`\n  ${category}:`)
  for (const [coll, count] of collections) console.log(`    ${coll.padEnd(28)} ${String(count).padStart(6)}`)
}

await client.close()
console.log(`\nwrote ${OUT}`)
