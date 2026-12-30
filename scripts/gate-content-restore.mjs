// Gate: `gate-content.mjs` restores the marketing copy it rewrites (#148).
//
// WHAT THIS EXISTS TO CATCH, and it is the canonical telling. `gate-content.mjs`
// rewrites the seeded `home`, `privacy` and `faq` pages to a placeholder layout
// as its own fixture. It used not to put them back, and neither cleanup tool can
// catch that shape: nothing needs deleting, there is seeded content in the wrong
// state, and cleaning cannot fix a mutation. Because the reader suite runs its
// members in filename order, `gate-content` sorts before `gate-features`, and
// `gate-features` then read a homepage with no `featureCards` and no
// `editorialQuote` block and failed three assertions for a reason with nothing to
// do with its own subject.
//
// THE SUBJECT IS THE DATABASE, NOT THE EXIT CODE. Every verdict below comes from
// reading the page documents before and after the child runs. A gate that exits 0
// having wrecked the copy passes an exit-code check and fails this one.
//
// TWO LEGS, and the second is the one that matters:
//   1. A NORMAL run. The child exits 0 and all three pages come back unchanged.
//   2. A run FORCED TO THROW part-way, with all three pages already rewritten.
//      The child exits non-zero and all three pages STILL come back unchanged.
//      This is what proves the restore is registered before the gate body rather
//      than written after the last assertion.
//
// NON-VACUITY LIVES IN LEG 2. An unchanged page proves nothing if the child never
// changed it, so leg 2 OBSERVES the placeholder live in the database while the
// child is paused, and fails if it never appears. That observation is about the
// database rather than about anything the child says it did.
// `GATE_CONTENT_THROW_AFTER_SEED` is the longest the child pauses before
// throwing, in milliseconds, which makes the observation a wait rather than a
// race. This gate closes the child's stdin once it has seen the placeholder, and
// the child throws then instead of sitting out the rest of the pause.
//
// THE COMPARISON IS INDEPENDENT OF THE FIX. It is the whole page document minus
// the three fields a write necessarily moves, not the field list the restore
// happens to carry, so a field the restore forgets still fails this gate.
//
// Browserless, so it is CI-safe, and about twenty seconds.
//
// NOT a reader-suite member: `gate-reader-suite.mjs` enrols a `gate-*.mjs` only
// where it navigates to `/reader` or names the reader source, and this does
// neither. It runs from CI directly.
import { spawn } from 'node:child_process'
import { join } from 'node:path'

import { requireLane } from './lib/lane.mjs'
import { MARKETING_SLUGS, holdsPlaceholder, pageResponse } from './lib/marketing-copy.mjs'
import { REPO_ROOT, runFromRepoRoot } from './lib/repo-root.mjs'

runFromRepoRoot()

const TARGET = join(REPO_ROOT, 'scripts', 'gate-content.mjs')
const SEED = join(REPO_ROOT, 'scripts', 'seed-marketing-copy.mjs')
const PAUSE_MS = 4000

const lane = await requireLane({ server: true })
const BASE = lane.base
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const refuse = (...lines) => {
  console.error('gate-content-restore: REFUSING TO START')
  for (const line of lines) console.error(`  ${line}`)
  process.exit(1)
}

// Not `spawnSync`. That stops this process, so it does not see the server close its idle
// connection after about six seconds, and the next read then fails with "other side closed".
const runToExit = (args) =>
  new Promise((resolve, reject) => {
    const child = spawn('node', args, { cwd: REPO_ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (d) => (output += d))
    child.stderr.on('data', (d) => (output += d))
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, output }))
  })

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}

const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) refuse('cannot bootstrap the admin this gate reads the pages as')

const readPage = async (slug) => {
  const { status, doc } = await pageResponse(api, adminToken, slug)
  if (status !== 200) refuse(`reading the ${slug} page returned ${status}, so no before-and-after comparison is possible`)
  return doc
}

const snapshot = async () => {
  const out = new Map()
  for (const slug of MARKETING_SLUGS) out.set(slug, await readPage(slug))
  return out
}

const describe = (docs) =>
  MARKETING_SLUGS.map((s) => `${s}=${docs.get(s) ? `${(docs.get(s).layout ?? []).length} blocks` : 'absent'}`).join(', ')

// Key order is not part of the content, and Payload does not promise a stable one
// across a read that follows a write. Sorting keys recursively makes the
// comparison about the copy rather than about serialisation order.
const canon = (value) => {
  if (Array.isArray(value)) return value.map(canon)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canon(value[k])]),
    )
  }
  return value
}

// THE WHOLE DOCUMENT, MINUS WHAT A WRITE NECESSARILY MOVES. Comparing the four
// fields the restore carries would scope the proof to the fix and stop catching a
// fifth field the restore forgets. `updatedAt` moves on every PATCH, and `id` and
// `createdAt` are identity rather than copy.
const VOLATILE = new Set(['id', 'updatedAt', 'createdAt'])

// AN EMPTY FIELD IS AN EMPTY FIELD. A restore clears a field that was absent by
// sending `null`, because omitting it would leave whatever the gate wrote there,
// and the read afterwards may then answer `null` where it first answered nothing.
// Treating those two as different would fail a restore that is in fact exact. A
// field that HELD a value and now holds neither still fails, which is the case
// that matters.
const carries = ([, v]) => v !== null && v !== undefined
const comparable = (doc) => Object.entries(doc ?? {}).filter(([k]) => !VOLATILE.has(k)).filter(carries)

const fingerprint = (doc) => (doc === null ? null : JSON.stringify(canon(Object.fromEntries(comparable(doc)))))

// Names the keys that moved, and the first path inside `layout` that moved, so a
// mismatch reports a subject rather than a verdict.
const differences = (was, now) => {
  const a = Object.fromEntries(comparable(was))
  const b = Object.fromEntries(comparable(now))
  const out = []
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = JSON.stringify(canon(a[k]))
    const y = JSON.stringify(canon(b[k]))
    if (x === y) continue
    out.push(`${k}: ${x?.slice(0, 200) ?? 'absent'} -> ${y?.slice(0, 200) ?? 'absent'}`)
  }
  return out
}

let before = await snapshot()
console.log(`before: ${describe(before)}`)

// ABSENT IS BOOTSTRAPPED. A fresh database, which is what CI has, simply has no
// marketing pages yet, and there is nothing to lose by seeding them. The admin
// was bootstrapped above, so the seed script's password login now works and it
// never reaches its interactive OTP prompt.
const missing = MARKETING_SLUGS.filter((s) => !before.get(s))
if (missing.length) {
  console.log(`bootstrapping the approved copy, absent: ${missing.join(', ')}`)
  const seed = await runToExit([SEED, ...MARKETING_SLUGS])
  if (seed.status !== 0) {
    refuse(`seeding the approved copy failed (exit ${seed.status})`, seed.output)
  }
  before = await snapshot()
  console.log(`before (seeded): ${describe(before)}`)
}

// PLACEHOLDER IS A REFUSAL. Unlike absence, this is the exact residue the epic is
// about, left by an older run of the unfixed gate. Seeding over it would repair
// the symptom and erase the evidence, and comparing the copy against itself from
// that state would answer a question nobody asked.
const dirty = MARKETING_SLUGS.filter((s) => before.get(s) && holdsPlaceholder(before.get(s)))
const stillMissing = MARKETING_SLUGS.filter((s) => !before.get(s))
if (dirty.length || stillMissing.length) {
  refuse(
    ...(stillMissing.length ? [`these marketing pages still do not exist: ${stillMissing.join(', ')}`] : []),
    ...(dirty.length ? [`these already hold the placeholder copy: ${dirty.join(', ')}`] : []),
    'restore the approved copy first:  node scripts/seed-marketing-copy.mjs home privacy faq',
  )
}

const fingerprintsBefore = new Map(MARKETING_SLUGS.map((s) => [s, fingerprint(before.get(s))]))

const compareAgainstBefore = async (leg) => {
  const after = await snapshot()
  console.log(`after (${leg}): ${describe(after)}`)
  for (const slug of MARKETING_SLUGS) {
    const doc = after.get(slug)
    assert(Boolean(doc), `${leg}: ${slug} still exists`)
    if (!doc) continue
    const blocksBefore = (before.get(slug).layout ?? []).length
    assert(
      (doc.layout ?? []).length === blocksBefore,
      `${leg}: ${slug} has its original block count (${blocksBefore}, got ${(doc.layout ?? []).length})`,
    )
    assert(!holdsPlaceholder(doc), `${leg}: ${slug} does not hold the placeholder copy`)
    const same = fingerprint(doc) === fingerprintsBefore.get(slug)
    assert(same, `${leg}: every other ${slug} field is unchanged too`)
    // A BARE FINGERPRINT MISMATCH IS NOT ACTIONABLE. The whole point of comparing
    // the whole document is to catch a field nobody thought of, and the report has
    // to name that field or the next reader is left guessing at it.
    if (!same) for (const line of differences(before.get(slug), doc)) console.error(`     ${slug}.${line}`)
  }
}

console.log('\nleg 1: gate-content.mjs, normal run')
const normal = await runToExit([TARGET])
assert(normal.status === 0, `leg 1: the child exits 0 (got ${normal.status})`)
await compareAgainstBefore('leg 1')

// Spawned here rather than through `runToExit`, because the whole point of
// this leg is to READ THE DATABASE WHILE THE CHILD IS STILL ALIVE.
console.log(`\nleg 2: gate-content.mjs, thrown once the rewrite is observed, or after ${PAUSE_MS}ms`)
let sawPlaceholder = false
const child = spawn('node', [TARGET], {
  cwd: REPO_ROOT,
  env: { ...process.env, GATE_CONTENT_THROW_AFTER_SEED: String(PAUSE_MS) },
  stdio: ['pipe', 'pipe', 'pipe'],
})
let thrownOutput = ''
child.stdout.on('data', (d) => {
  thrownOutput += d
})
child.stderr.on('data', (d) => {
  thrownOutput += d
})

const exited = new Promise((resolve) => child.on('close', resolve))
let alive = true
exited.then(() => {
  alive = false
})
while (alive && !sawPlaceholder) {
  await new Promise((resolve) => setTimeout(resolve, 50))
  const live = await readPage('home')
  if (holdsPlaceholder(live)) {
    sawPlaceholder = true
    child.stdin.end()
    console.log(`observed mid-run: home holds the placeholder, ${(live.layout ?? []).length} blocks`)
  }
}
const thrownStatus = await exited

assert(sawPlaceholder, 'leg 2: the placeholder was observed live in the database, so the run really did mutate the copy')
assert(thrownStatus !== 0, `leg 2: the child exits non-zero because it threw (got ${thrownStatus})`)
assert(thrownOutput.includes('GATE_CONTENT_THROW_AFTER_SEED'), 'leg 2: the child reports the deliberate part-way failure')
await compareAgainstBefore('leg 2')

if (failures > 0) {
  console.error(`\ngate-content-restore: ${failures} failure(s)`)
  process.exit(1)
}
console.log('\ngate-content-restore: all assertions passed')
