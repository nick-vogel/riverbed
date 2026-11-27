// Gate: the em-dash oracle proves its own diff instead of failing on an empty one (#149).
//
// WHAT THIS EXISTS TO CATCH. `gate-optimistic-sources.mjs` asks whether this
// branch added a string literal carrying an em-dash, and its oracle is the diff
// against the merge base scoped to `src/`. An empty diff failed flat, which was
// right about silent skips and wrong about everything else: an empty result has
// two causes, a BROKEN ORACLE and a branch that genuinely changed no application
// source, and a flat failure cannot tell them apart. It failed a branch of gate
// scripts and documentation for the state of its own oracle, and it failed the
// main checkout on `main` with a clean tree, so the check could never pass on the
// default branch. The fix is a positive control, and a positive control that is
// never exercised is the next silent skip.
//
// THE SUBJECT IS THE VERDICT, NOT THE EXIT CODE. `lib/emdash-oracle.mjs` grades a
// checkout named by a `root` argument, so every leg below builds a repository
// whose branch shape is KNOWN, aims the oracle at it, and reads the verdict back.
// An oracle proven only against this checkout's own history can only ever be
// shown to agree with itself.
//
// NINE FIXTURE LEGS, one per state the oracle has to tell apart:
//   1. A branch touching only documentation and tooling. PASSES, naming the paths.
//   2. Neither base ref resolves. FAILS.
//   3. The base resolves but shares no history with HEAD. FAILS.
//   4. A branch that has contributed nothing at all. FAILS.
//   5. An em-dash added to a string literal under `src/`. FAILS, naming the file.
//   6. An em-dash in a file that is written but never `git add`ed. FAILS.
//   7. `src/` changed with clean copy. PASSES, and counts what it tested.
//   8. HEAD is the base branch itself with a clean tree, the main-checkout shape.
//      PASSES through the second positive control, and FAILS when that control is
//      itself made empty by a base with no parent.
//   9. `src/` changed, and every string literal the branch added lives inside a
//      comment. FAILS as vacuous, because the anti-vacuity floor is counted over
//      the lines the offender check actually reads.
//
// THEN LEG 10, WHICH IS THE ONE THAT TIES IT TO THE PRODUCT. Everything above
// grades a module. Leg 10 runs `gate-optimistic-sources.mjs` for real, in this
// checkout, and asserts that the `AC 22` lines it printed are exactly the
// verdicts the module reports for this same checkout. A gate that had quietly
// stopped delegating would pass every leg above and fail that one.
//
// Browserless, server-free and database-free, so it declares no lane: it reads
// git and temporary directories only, and runs in about a second.
//
// NOT a reader-suite member: it neither navigates to the reader nor names the
// reader source.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { EM_DASH, emDashVerdicts } from './lib/emdash-oracle.mjs'
import { REPO_ROOT, envWithoutGitDiscovery, runFromRepoRoot } from './lib/repo-root.mjs'

runFromRepoRoot()

const GIT_ENV = envWithoutGitDiscovery()
const TARGET = join(REPO_ROOT, 'scripts', 'gate-optimistic-sources.mjs')

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

// --- fixtures ----------------------------------------------------------------

// Identity and signing are passed per command rather than written into the
// fixture's config, so a machine whose global git config signs every commit, or
// names no user at all, builds the same repository as CI does.
const IDENTITY = ['-c', 'user.name=gate', '-c', 'user.email=gate@riverbed.test', '-c', 'commit.gpgsign=false']

const git = (cwd, args) => execFileSync('git', [...IDENTITY, ...args], { cwd, encoding: 'utf8', env: GIT_ENV })

const workspace = mkdtempSync(join(tmpdir(), 'emdash-oracle-'))

const write = (repo, path, body) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), body)
}

const commit = (repo, message) => {
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-m', message])
}

/**
 * A repository with `main` checked out.
 *
 * `-b main` rather than the machine's `init.defaultBranch`, because the oracle
 * looks for `main` by name and a fixture that depended on a laptop's git config
 * would grade something else in CI.
 */
const newRepo = (name, { branch = 'main' } = {}) => {
  const repo = join(workspace, name)
  mkdirSync(repo, { recursive: true })
  git(repo, ['init', '-b', branch, '--quiet', '.'])
  return repo
}

/** A base commit with real application source in it, so `src/` exists to diff. */
const seeded = (name, options) => {
  const repo = newRepo(name, options)
  write(repo, 'src/app/copy.ts', "export const title = 'Riverbed'\n")
  write(repo, 'docs/notes.md', '# notes\n')
  commit(repo, 'base')
  return repo
}

/** The verdicts, printed, so this gate's log carries the evidence rather than a verdict about it. */
const grade = (leg, repo, options) => {
  const verdicts = emDashVerdicts({ root: repo, env: GIT_ENV, ...options })
  console.log(`\n${leg}`)
  for (const v of verdicts) console.log(`    ${v.ok ? 'ok' : 'FAIL'}: ${v.message}`)
  return {
    verdicts,
    passed: verdicts.every((v) => v.ok),
    text: verdicts.map((v) => v.message).join('\n'),
  }
}

// --- leg 1: documentation and tooling only -----------------------------------

{
  const repo = seeded('docs-only')
  git(repo, ['checkout', '--quiet', '-b', 'feature'])
  write(repo, 'docs/notes.md', '# notes\n\nA second line.\n')
  write(repo, 'scripts/tool.mjs', "console.log('tool')\n")
  commit(repo, 'docs and tooling')

  const { passed, text } = grade('leg 1: a branch touching only documentation and tooling', repo)
  assert(passed, 'leg 1: the gate passes on a branch that changes no application source')
  assert(text.includes('docs/notes.md'), 'leg 1: it names docs/notes.md as a path that did change')
  assert(text.includes('scripts/tool.mjs'), 'leg 1: it names scripts/tool.mjs as a path that did change')
  assert(/positive control is live/.test(text), 'leg 1: the pass is stated as a positive control, not as an absence')
}

// --- leg 2: no base ref ------------------------------------------------------

{
  const repo = seeded('no-base', { branch: 'trunk' })
  const { passed, text } = grade('leg 2: neither base ref resolves', repo)
  assert(!passed, 'leg 2: the gate fails when the merge base cannot be computed')
  assert(text.includes('neither main nor origin/main'), 'leg 2: it names both refs it looked for')
  assert(text.includes('Fix the CHECKOUT'), 'leg 2: it points at the checkout rather than at the check')
}

// --- leg 3: a base that shares no history ------------------------------------

{
  // `main` exists and resolves, so this is NOT leg 2: the ref is there and
  // `git merge-base` is the command that fails. Both roads have to end in a
  // failure, and only one of them is the missing-ref one.
  const repo = seeded('unrelated')
  git(repo, ['checkout', '--quiet', '--orphan', 'stranger'])
  git(repo, ['rm', '--quiet', '-rf', '.'])
  write(repo, 'src/app/other.ts', "export const other = 'x'\n")
  commit(repo, 'an unrelated root')

  const { passed, text } = grade('leg 3: the base resolves but shares no history with HEAD', repo)
  assert(!passed, 'leg 3: the gate fails when the merge base cannot be computed from an unrelated history')
  assert(text.includes('could not diff against the merge base'), 'leg 3: it reports the merge base as the thing it could not compute')
}

// --- leg 4: a branch that changed nothing ------------------------------------

{
  const repo = seeded('empty-branch')
  git(repo, ['checkout', '--quiet', '-b', 'feature'])

  const { passed, text } = grade('leg 4: a branch cut from the base with nothing on it', repo)
  assert(!passed, 'leg 4: the gate fails when the branch has changed nothing at all')
  assert(text.includes('EMPTY across the WHOLE repository'), 'leg 4: it reports the positive control as the thing that came back empty')
  assert(text.includes('feature'), 'leg 4: it names the branch that contributed nothing')
  assert(text.includes('it did not pass, it did not run'), 'leg 4: it refuses to be read as a pass')
}

// --- leg 5: an em-dash in an added string literal ----------------------------

{
  const repo = seeded('offender')
  git(repo, ['checkout', '--quiet', '-b', 'feature'])
  write(repo, 'src/app/copy.ts', `export const title = 'Riverbed'\nexport const cta = 'Save it ${EM_DASH} with a reason'\n`)
  // A comment and a test name carrying the same character, in the same commit.
  // The three exclusions are the reason this check survived its first run, and a
  // leg that only adds an offender cannot tell a scoped check from a blunt one.
  write(repo, 'src/app/copy.test.ts', `it('saves ${EM_DASH} with a reason', () => {})\n`)
  write(repo, 'src/app/aside.ts', `// prose ${EM_DASH} in a comment\nexport const aside = 'plain'\n`)
  commit(repo, 'add copy')

  const { passed, text } = grade('leg 5: an em-dash added to a string literal', repo)
  assert(!passed, 'leg 5: the gate still catches an em-dash added to a string literal')
  assert(text.includes('src/app/copy.ts'), 'leg 5: it names the file the offending literal is in')
  assert(!text.includes('copy.test.ts'), 'leg 5: a test name is still not copy')
  assert(!text.includes('aside.ts'), 'leg 5: a comment is still not copy')
}

// --- leg 6: an em-dash in a file that was never staged -----------------------

{
  const repo = seeded('untracked')
  git(repo, ['checkout', '--quiet', '-b', 'feature'])
  write(repo, 'docs/notes.md', '# notes\n\nSo the source diff is not the only thing changed.\n')
  commit(repo, 'docs')
  write(repo, 'src/app/new.ts', `export const label = 'Unsaved ${EM_DASH} and unstaged'\n`)

  const { passed, text } = grade('leg 6: an em-dash in a file that was written but never git added', repo)
  assert(!passed, 'leg 6: the gate sees copy that has not been staged yet')
  assert(text.includes('src/app/new.ts'), 'leg 6: it names the unstaged file')
}

// --- leg 7: application source changed, copy clean ---------------------------

{
  const repo = seeded('clean-source')
  git(repo, ['checkout', '--quiet', '-b', 'feature'])
  write(repo, 'src/app/copy.ts', "export const title = 'Riverbed'\nexport const cta = 'Save it, with a reason'\n")
  commit(repo, 'add copy')

  const { passed, text } = grade('leg 7: application source changed and the copy is clean', repo)
  assert(passed, 'leg 7: the gate passes on added copy that carries no em-dash')
  assert(/\d+ string literal\(s\) added/.test(text), 'leg 7: it counts what it tested, so the pass cannot be vacuous')
  assert(!/positive control/.test(text), 'leg 7: a branch that changed source never reaches the positive control')
}

// --- leg 8: HEAD is the base branch itself -----------------------------------

{
  // The main checkout, and every CI run on `main`. There is no branch under test,
  // so the verdict turns entirely on whether the second positive control works.
  const repo = seeded('on-base')
  const rootOnly = grade('leg 8a: the base branch, clean, with no earlier commit to diff', repo)
  assert(!rootOnly.passed, 'leg 8a: a base with no parent fails, because the positive control itself came back empty')
  assert(rootOnly.text.includes('a parent it does not have'), 'leg 8a: it names the missing parent as the reason')

  write(repo, 'docs/notes.md', '# notes\n\nA second commit, so the base has a parent.\n')
  commit(repo, 'second')
  const withParent = grade('leg 8b: the same repository once the base has a parent', repo)
  assert(withParent.passed, 'leg 8b: the gate passes in a clean checkout sitting on the base branch')
  assert(withParent.text.includes('docs/notes.md'), 'leg 8b: the positive control names what the base commit changed')
  assert(withParent.text.includes('no branch under test'), 'leg 8b: it says why there is nothing to check rather than claiming it checked')
}

// --- leg 9: every added literal lives in a comment ---------------------------

{
  // The anti-vacuity floor is counted over the SAME lines the offender check
  // reads, comments excluded, which is a behaviour change #149 made without a
  // leg of its own. Leg 5 pairs its comment case with a live code literal in the
  // same commit, so the floor there stands up whether comments count or not, and
  // it cannot see this. This fixture has NO literal on any code line at all: if
  // the counter ever went back to reading every added line, the floor would be
  // held up by literals the offender check never looks at, and this leg would go
  // green while nothing was being tested.
  const repo = seeded('comment-literals-only')
  git(repo, ['checkout', '--quiet', '-b', 'feature'])
  write(
    repo,
    'src/app/tally.ts',
    [
      `// the note reads 'Save it ${EM_DASH} with a reason', which is prose and not copy`,
      "// and 'a second literal' keeps this from resting on one sample",
      'export const tally = 3',
      'export const doubled = tally * 2',
      '',
    ].join('\n'),
  )
  commit(repo, 'add a tally')

  const { passed, text } = grade('leg 9: source changed, and every added string literal is inside a comment', repo)
  assert(!passed, 'leg 9: the gate fails when the only literals the branch added are ones the check never reads')
  assert(text.includes('passing vacuously'), 'leg 9: it refuses as vacuous rather than reporting a clean scan')
  assert(!/\d+ string literal\(s\) added/.test(text), 'leg 9: a literal inside a comment does not hold the floor up')
  assert(!/em-dash in a string literal added/.test(text), 'leg 9: and a comment is still not copy, so the offender check stays clean')
}

// --- leg 10: the gate really delegates to the oracle -------------------------

console.log('\nleg 10: gate-optimistic-sources.mjs, run for real in this checkout')
{
  const expected = emDashVerdicts({ root: REPO_ROOT })
  const run = spawnSync('node', [TARGET], { encoding: 'utf8', cwd: REPO_ROOT, env: process.env })
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`
  for (const line of output.split('\n').filter((l) => l.includes('AC 22'))) console.log(`    ${line}`)

  const reported = output.split('\n').filter((l) => /^(ok|FAIL): AC 22: /.test(l))
  assert(
    reported.length === expected.length,
    `leg 10: the gate printed one AC 22 line per verdict the oracle reached (${expected.length} expected, ${reported.length} printed)`,
  )
  const agrees = expected.every((v) => output.includes(`${v.ok ? 'ok' : 'FAIL'}: AC 22: ${v.message}`))
  assert(agrees, 'leg 10: every line it printed is the verdict the oracle reports for this same checkout')
  // The exit code is checked ONE WAY ONLY. A failing oracle must take the whole
  // gate down, which is the shape this file is about. A clean oracle cannot
  // promise exit 0, because AC 7 and AC 21 run in the same process and are
  // nobody's business here; what it can promise is that no AC 22 line failed.
  const oracleHappy = expected.every((v) => v.ok)
  assert(
    oracleHappy ? !reported.some((l) => l.startsWith('FAIL')) : run.status !== 0,
    oracleHappy
      ? 'leg 10: the oracle is clean for this checkout and the gate printed no failing AC 22 line'
      : `leg 10: the oracle fails for this checkout and the gate exits non-zero with it (exit ${run.status})`,
  )
}

rmSync(workspace, { recursive: true, force: true })

if (failures > 0) {
  console.error(`\ngate-emdash-oracle: ${failures} failure(s)`)
  process.exit(1)
}
console.log('\ngate-emdash-oracle: all assertions passed')
