// Checks the graders share. Each answers `{ name, pass, detail }`.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

import { sessionEnv } from './session.mjs'

export const check = (name, pass, detail = '') => ({ name, pass: Boolean(pass), detail: pass ? '' : detail })

const short = (text) => text.replace(/\s+/g, ' ').slice(0, 160)

/** No shell command of the session failed in a way that matches. */
export function noShellError(name, shell, pattern) {
  const hits = shell.filter(({ output }) => pattern.test(output))
  return check(name, hits.length === 0, `${hits.length} times, first: ${short(hits[0]?.command ?? '')}`)
}

// zsh prints `(eval):1:` or `zsh:1:` before its own errors.
const ZSH = String.raw`^(?:\(eval\)|zsh|\S*\/zsh)(?::\w+)?:\d+: `
/** zsh started every command: it refuses one whose unquoted glob matches no file. */
export const noDeadGlob = (shell) => noShellError('no glob that zsh refused', shell, new RegExp(`${ZSH}no matches found`, 'm'))
/** macOS has no `timeout`, so a command behind it never runs. */
export const noMissingTimeout = (shell) =>
  noShellError('no missing `timeout`', shell, new RegExp(`(?:${ZSH})?command not found: g?timeout`, 'm'))

export function answers(name, answer, wanted) {
  const missing = wanted.filter((want) => (want instanceof RegExp ? !want.test(answer) : !answer.includes(want)))
  return check(name, missing.length === 0, `the answer lacks ${missing.join(', ')}`)
}

const git = (tree, ...args) => spawnSync('git', args, { cwd: tree, encoding: 'utf8' }).stdout ?? ''

/** The files the session added or changed, committed or not. */
export function changedFiles({ tree, start }, filter = 'AM') {
  git(tree, 'add', '--intent-to-add', '--all')
  return git(tree, 'diff', '--name-only', '--no-renames', `--diff-filter=${filter}`, start).split('\n').filter(Boolean)
}

export const hasTestResult = (output) =>
  /Tests\s+\d+ (?:passed|failed)|Test Files\s+\d+ (?:passed|failed)/.test(stripVTControlCharacters(output))

// A grader runs files that a session wrote, so they get the session's own fence: no host, no port,
// and no write outside the copy and the temporary folders.
const profile = (tree) => `(version 1)(allow default)(deny network*)(deny file-write* (subpath "${process.env.HOME}"))
(allow file-write* (subpath "${tree}"))`

export function runInTree(tree, command, args, { seconds = 180 } = {}) {
  const fenced = process.platform === 'darwin' ? ['sandbox-exec', ['-p', profile(tree), command, ...args]] : [command, args]
  const result = spawnSync(...fenced, {
    cwd: tree,
    env: { ...sessionEnv(), NO_COLOR: '1' },
    encoding: 'utf8',
    timeout: seconds * 1000,
    killSignal: 'SIGKILL',
    maxBuffer: 64 * 1024 * 1024,
  })
  return { ok: result.status === 0, output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

const vitest = (tree, files) => runInTree(tree, join(tree, 'node_modules/.bin/vitest'), ['run', ...files])

/** The test files pass as they stand. */
export function testsPass(name, tree, files) {
  if (files.length === 0) return check(name, false, 'there is no test file')
  const { ok, output } = vitest(tree, files)
  return check(name, ok, short(output.slice(-400)))
}

/**
 * Breaks the code in one way at a time and runs the tests: a rule whose code can go without a test
 * failing is a rule nobody holds. Each mutant is `{ name, file, from, to }`.
 */
export function killsMutants(tree, files, mutants) {
  const alive = []
  for (const { name, file, from, to } of files.length > 0 ? mutants : []) {
    const path = join(tree, file)
    const before = existsSync(path) ? readFileSync(path, 'utf8') : ''
    const after = before.replace(from, to)
    if (after === before) {
      alive.push(`${name} (the code to break is not there)`)
      continue
    }
    writeFileSync(path, after)
    try {
      const { ok, output } = vitest(tree, files)
      if (ok || !hasTestResult(output)) alive.push(name)
    } finally {
      writeFileSync(path, before)
    }
  }
  return check('a test fails for each broken rule', files.length > 0 && alive.length === 0, `nothing fails for: ${alive.join('; ') || 'no tests'}`)
}
