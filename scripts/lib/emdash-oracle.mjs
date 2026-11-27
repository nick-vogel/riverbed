// The em-dash oracle: does this branch add a string literal carrying an em-dash,
// and is the diff that answers that question trustworthy?
//
// It lived inline in `gate-optimistic-sources.mjs` as AC 22 until #149. It is a
// module now because its verdict is worth PROVING rather than trusting, and a
// verdict that can only be reached by running a gate over this checkout can only
// be proven against this checkout's own history. As a function taking a `root`,
// it can be aimed at a purpose-built repository whose branch shape is known,
// which is what `gate-emdash-oracle.mjs` does. Every comment below came with the
// code and each one records a defect that was MEASURED, not reasoned about.
//
// ⚠ SCOPED TO THE STRINGS A BRANCH ADDS, not to the files it touches, and that
// scope is the whole design. The reader source predates the rule and is full of
// em-dashes in prose that no longer changes; a file-wide assertion could never
// pass, and a gate that cannot pass gets loosened until it cannot fail. So the
// oracle is the DIFF against the merge base: only lines this branch introduced,
// and within those only the contents of string literals.
//
// Three exclusions, each because the rule is about copy that REACHES A USER
// (UI strings, labels, seed text) and not about developer-facing text:
//
//   1. Comments. The surrounding files use em-dashes freely in prose that no
//      user will ever read.
//   2. `scripts/`. A gate's assertion messages print to a terminal. This is why
//      the scope below is `src/` rather than the whole tree, and it is also why
//      the messages in THIS file may say the words "em-dash" freely.
//   3. `*.test.ts(x)`. A test name is a developer's sentence, not copy.
//
// Measured, not assumed: with all three included the first run reported 40
// offenders and every single one was a gate assertion or a test name. That is
// the shape that gets a check deleted rather than obeyed.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { envWithoutGitDiscovery } from './repo-root.mjs'

/** Written as an escape on purpose: this file is scanned by the rule it implements. */
export const EM_DASH = '\u2014'

// ⚠ TWO REF NAMES, TRIED IN ORDER, AND NEITHER ONE ALONE IS ENOUGH. Do not
// simplify this back to a single name. Both cases below were MEASURED on
// 2026-08-27, and each one kills the other's choice:
//
//   - LOCALLY, `refs/heads/main` exists, so `main` resolves. `origin/main`
//     does not resolve in a worktree with no `origin` remote, and it is stale
//     in one that has not fetched, so the local name has to keep working. That
//     is why this is not just `origin/main`.
//   - IN CI, `actions/checkout@v4` fetches with the refspec
//     `+refs/heads/*:refs/remotes/origin/*` and then creates a local branch for
//     the CHECKED-OUT ref only. `refs/heads/main` therefore NEVER exists on a
//     feature-branch run, and `git merge-base main HEAD` dies with
//     `fatal: Not a valid object name main`. A `pull_request` run is worse:
//     HEAD is detached at the merge ref. Only `refs/remotes/origin/main` is
//     there. That is why this is not just `main`.
//
// Proved by building both checkouts and running the gate in each, because the
// shallow-checkout version of this bug had already been diagnosed by reading
// and the reading was wrong: `fetch-depth: 0` supplies the HISTORY but not the
// local BRANCH, so it fixes the first symptom and not this one.
export const BASE_REFS = ['main', 'origin/main']

/** Application source. Everything outside it is developer-facing by definition. */
export const SOURCE_SCOPE = 'src/'

/** `'...'`, `"..."` and a backtick pair, escapes respected. */
const STRING_LITERAL = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g

/** Enough paths to recognise the branch, not enough to bury the verdict. */
const MAX_NAMED_PATHS = 12

const short = (sha) => sha.slice(0, 7)

const lines = (text) => text.split('\n').filter(Boolean)

const namePaths = (paths) =>
  paths.length <= MAX_NAMED_PATHS
    ? paths.join(', ')
    : `${paths.slice(0, MAX_NAMED_PATHS).join(', ')}, and ${paths.length - MAX_NAMED_PATHS} more`

/** A whole file rendered in diff shape, so one parser handles tracked and untracked alike. */
const asAddedLines = (path, body) =>
  `\n+++ b/${path}\n${body
    .split('\n')
    .map((l) => `+${l}`)
    .join('\n')}\n`

/** Added lines only, outside comments and outside test files. */
const addedCode = function* (diff) {
  let file = null
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) {
      file = line.slice(6)
      continue
    }
    if (!line.startsWith('+') || line.startsWith('+++')) continue
    if (!file || /\.test\.tsx?$/.test(file)) continue
    const code = line.slice(1)
    const trimmed = code.trim()
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue
    yield { file, code }
  }
}

const scanned = (diff, base, baseRef) => {
  const offenders = []
  let addedLiterals = 0
  for (const { file, code } of addedCode(diff)) {
    for (const literal of code.match(STRING_LITERAL) ?? []) {
      addedLiterals += 1
      if (literal.includes(EM_DASH)) offenders.push(`${file}: ${literal.trim().slice(0, 80)}`)
    }
  }

  return [
    offenders.length === 0
      ? {
          ok: true,
          message: `no string literal added on this branch contains an em-dash (diffed against ${short(base)}, the merge base with ${baseRef})`,
        }
      : { ok: false, message: `em-dash in a string literal added on this branch:\n    ${offenders.join('\n    ')}` },
    // Anti-vacuity: if the literal matcher stopped matching, the verdict above
    // would pass by finding nothing to test. Same shape as AC 7's half two, and
    // for the same reason. Counted over the SAME lines the offender check reads,
    // comments excluded: a floor made of literals the check never looks at is not
    // a floor.
    addedLiterals > 0
      ? { ok: true, message: `the check had something to test (${addedLiterals} string literal(s) added on this branch)` }
      : { ok: false, message: 'the diff yielded NO added string literals, so the em-dash check above is passing vacuously' },
  ]
}

/**
 * ⚠ THE POSITIVE CONTROL, and the reason it exists (#149).
 *
 * An empty source diff USED TO BE A FLAT FAILURE, and the instinct behind that is
 * right and is kept: an earlier version wrapped the whole check in `if (diff)`, so
 * an empty diff ran neither the offender check nor its own anti-vacuity check,
 * printed nothing at all, and the gate exited PASS. That is a silent skip, which
 * reads as a pass in every log that greps for failures.
 *
 * The defect was that an empty result has TWO causes and a flat failure cannot
 * tell them apart: a BROKEN ORACLE (wrong base, wrong path filter, wrong
 * repository) and a branch that genuinely changed no application source. The
 * second is an ordinary branch here. This one carried three commits of gate
 * scripts and documentation and no `src/` line at all, and the gate failed it for
 * the state of its own oracle. Worse, the main checkout on `main` with a clean
 * tree failed too, so the check could never pass on the default branch.
 *
 * So: when the source diff is empty, diff the base against the WHOLE repository.
 * Non-empty means the oracle demonstrably works and application source genuinely
 * did not change, which is a pass that names the paths that did change. Empty
 * again means the branch has contributed nothing, and that still fails.
 *
 * ONE STATE IS NEITHER, and it is the common one: HEAD IS THE BASE BRANCH ITSELF
 * with a clean tree, which is every run in the main checkout and every CI run on
 * `main`. There is no branch under test at all, so no added line can carry an
 * em-dash and a failure would be a statement about the checkout rather than about
 * the code. It still has to prove its oracle rather than assume it, so the
 * positive control moves one commit back: the base against its own parent, which
 * proves only that git resolves the base and answers over a non-empty range. It
 * runs `git diff --name-only <parent> <base>` with neither the source-scope filter
 * nor the added-line and string-literal parsing, so it does not exercise the
 * em-dash scan itself. A base with no parent, or a git that answers nothing,
 * fails exactly as before. That is the half that keeps this from becoming the
 * `if (diff)` it replaces.
 *
 * Widening the em-dash check itself to the whole tree instead does NOT work, for
 * the reason at the top of this file: this repository's comments and its gate
 * messages use em-dashes heavily.
 */
const positiveControl = ({ git, resolves, base, baseRef }) => {
  const changed = [
    ...lines(git(['diff', '--name-only', base])),
    ...lines(git(['ls-files', '--others', '--exclude-standard'])),
  ]
  if (changed.length) {
    return [
      {
        ok: true,
        message: `this branch adds no line under ${SOURCE_SCOPE}, so it can have added no string literal at all (merge base ${short(base)}, with ${baseRef})`,
      },
      {
        ok: true,
        message: `the positive control is live: the same base against the WHOLE repository reports ${changed.length} changed path(s): ${namePaths(changed)}`,
      },
    ]
  }

  // The branch NAME, not the commit: a branch freshly cut from the base points at
  // the same commit as the base does, so commit equality cannot tell "there is no
  // branch under test" from "this branch has contributed nothing".
  let branch = null
  try {
    branch = git(['symbolic-ref', '--quiet', '--short', 'HEAD']).trim()
  } catch {
    // Detached HEAD, which is what a `pull_request` run checks out. Not the base
    // branch, so it takes the failing path below, and a pull request whose diff
    // is empty across the whole repository is a pull request with nothing in it.
  }

  if (!branch || branch !== baseRef.replace(/^origin\//, '')) {
    return [
      {
        ok: false,
        message: `the diff against the merge base is EMPTY across the WHOLE repository, so ${branch ? `${branch} has` : 'this detached HEAD has'} contributed nothing and the em-dash check tested nothing: it did not pass, it did not run`,
      },
    ]
  }

  const parent = resolves(`${base}^`) ? git(['rev-parse', `${base}^`]).trim() : null
  const parentChanged = parent ? lines(git(['diff', '--name-only', parent, base])) : []
  if (parentChanged.length === 0) {
    return [
      {
        ok: false,
        message: `HEAD is ${branch} itself with a clean tree, and the positive control against ${parent ? `its parent ${short(parent)}` : 'a parent it does not have'} is EMPTY too, so nothing here shows the oracle works`,
      },
    ]
  }

  return [
    {
      ok: true,
      message: `HEAD is ${branch} itself at ${short(base)} with a clean tree, so there is no branch under test and no added line to carry an em-dash`,
    },
    {
      ok: true,
      message: `the positive control is live: ${short(base)} changes ${parentChanged.length} path(s) against its parent ${short(parent)}: ${namePaths(parentChanged)}`,
    },
  ]
}

/**
 * Grade one checkout.
 *
 * @param {object} options
 * @param {string} options.root Directory of the checkout to grade.
 * @param {NodeJS.ProcessEnv} [options.env] Environment for the git subprocesses.
 * @param {string[]} [options.baseRefs] Candidate base refs, tried in order.
 * @returns {{ ok: boolean, message: string }[]} One verdict per line the caller should report. Never empty.
 */
export function emDashVerdicts({ root, env = envWithoutGitDiscovery(), baseRefs = BASE_REFS } = {}) {
  // `cwd` alone does NOT aim git: an ambient GIT_DIR overrides cwd-based
  // discovery, and git exports it to hook subprocesses. Without the cleaned
  // environment, running from a hook diffed another repository and this check
  // passed on it.
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 })
  const resolves = (rev) => {
    try {
      git(['rev-parse', '--verify', '--quiet', `${rev}^{commit}`])
      return true
    } catch {
      // Not this one. A miss is not a failure while another candidate is left;
      // running out of candidates is, and that is reported once, below.
      return false
    }
  }

  const baseRef = baseRefs.find(resolves) ?? null
  let base = ''
  let diff = ''
  try {
    // ⚠ FAILS LOUDLY, NEVER SKIPS. Running out of candidate refs means this check
    // has lost its oracle, and a check that quietly passes when its own
    // precondition is missing is worth less than no check at all. Thrown rather
    // than returned so it takes the SAME reporting path as a merge-base error.
    if (!baseRef) {
      throw new Error(
        `neither ${baseRefs.join(' nor ')} resolves in this checkout. Fix the CHECKOUT (CI needs actions/checkout with fetch-depth: 0, which fetches the history these refs live in), never this check`,
      )
    }
    base = git(['merge-base', baseRef, 'HEAD']).trim()
    // `git diff` does not see UNTRACKED files, and a brand-new source file that
    // has not been `git add`ed is exactly the case a check aimed at uncommitted
    // copy must cover.
    const untracked = lines(git(['ls-files', '--others', '--exclude-standard', '--', SOURCE_SCOPE]))
    // ⚠ The merge base against the WORKING TREE, deliberately not against HEAD.
    // The first version diffed `<base>...HEAD` and its mutation check did not
    // fail: an em-dash put into a live UI string was invisible to it, because
    // an uncommitted change is not in HEAD. A source check that can only see
    // committed code cannot gate the code you are about to commit, which is
    // exactly when it is supposed to speak up. Found by mutating it, not by
    // reading it.
    diff = git(['diff', base, '--', SOURCE_SCOPE])
    for (const path of untracked) diff += asAddedLines(path, readFileSync(join(root, path), 'utf8'))
  } catch (err) {
    // A gate that cannot compute its own oracle must FAIL, not skip. A silent
    // skip here would read as a pass in every log that greps for failures.
    return [{ ok: false, message: `could not diff against the merge base (${err?.message ?? err}), so the em-dash check did not run` }]
  }

  if (diff.trim()) return scanned(diff, base, baseRef)
  return positiveControl({ git, resolves, base, baseRef })
}
