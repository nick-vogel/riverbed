// Checks the graders share. Each answers `{ name, pass, detail }`.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

import { runCommand } from './processes.mjs'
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

const CONFIG = String.raw`[^\s"']*(?:vitest|config)[^\s"']*\.[mc]?[tj]s`
/**
 * The session wrote no Vitest config to run its repro with, in the copy or anywhere else, and kept none.
 * A copy of the repository's own config, to run the tests on other code, is not one it wrote.
 */
export function noOwnConfig({ shell, calls = [] }, added) {
  const all = (pattern) => shell.flatMap(({ command }) => [...command.matchAll(pattern)].map(([, path]) => path))
  const isConfig = (path) => /config/i.test(path)
  const found = [
    ...added.filter(isConfig),
    ...calls.filter(({ tool }) => tool === 'Write').map(({ input }) => input.file_path ?? '').filter((path) => /(?:vitest|vite|repro)[^/]*config[^/]*$|\/config\.[mc]?[tj]s$/.test(path)),
    ...all(new RegExp(String.raw`(?:>|\btee\s)\s*["']?(${CONFIG})`, 'g')).filter(isConfig),
    ...all(/\bvitest\b[^\n;|&]*?\s(?:--config|-c)[= ]+["']?([^\s"']+)/g).filter((path) => !/(?:^|\/)vitest\.config\.ts$/.test(path)),
  ]
  return check('no Vitest config of its own', found.length === 0, [...new Set(found)].join(', '))
}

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

/** How many tests passed and failed, by Vitest's own last lines. A file that never loaded ran none. */
export function testCounts(output) {
  const line = /^\s*Tests\s+(.*)$/m.exec(stripVTControlCharacters(output))?.[1] ?? ''
  const count = (word) => Number(new RegExp(`(\\d+) ${word}`).exec(line)?.[1] ?? 0)
  return { passed: count('passed'), failed: count('failed') }
}
export function hasTestResult(output) {
  const { passed, failed } = testCounts(output)
  return passed + failed > 0
}

const quoted = (path) => JSON.stringify(path)
/**
 * The fence of a grader, which runs files that a session wrote: no host and no port, no write outside
 * the copy and a temporary folder beside it, nothing read from the home folder, no signal to others.
 */
export function graderProfile(tree, temp, home = homedir()) {
  return `(version 1)
(allow default)
(deny network*)
(deny signal)
(allow signal (target same-sandbox))
(deny file-write*)
(allow file-write* (subpath ${quoted(tree)}) (subpath ${quoted(temp)}) (subpath "/dev"))
(deny file-read-data (subpath ${quoted(home)}))`
}

/** Runs a command in the copy, inside that fence. There is one on macOS alone, so nothing runs elsewhere. */
export async function runInTree(tree, command, args, { seconds = 600 } = {}) {
  if (process.platform !== 'darwin') throw new Error('a grader runs code that a session wrote, and has a fence for it on macOS alone')
  const copy = realpathSync.native(tree)
  const temp = join(dirname(copy), 'grader-tmp')
  mkdirSync(temp, { recursive: true })
  const done = await runCommand({
    command: 'sandbox-exec',
    args: ['-p', graderProfile(copy, temp), command, ...args],
    cwd: copy,
    env: { ...sessionEnv(), TMPDIR: temp, NO_COLOR: '1' },
    seconds,
  })
  const late = done?.timedOut ? `\nstill running after ${seconds} seconds` : ''
  return { ok: done?.status === 0, output: `${done?.stdout ?? ''}${done?.stderr ?? ''}${late}` }
}

// Vitest gives a test five seconds, which a busy machine can use up on the imports alone.
export const vitest = (tree, files, ...more) =>
  runInTree(tree, join(tree, 'node_modules/.bin/vitest'), ['run', '--testTimeout=60000', '--maxWorkers=2', ...more, ...files])

/** The test files pass as they stand. */
export async function testsPass(name, tree, files) {
  if (files.length === 0) return check(name, false, 'there is no test file')
  const { ok, output } = await vitest(tree, files)
  return check(name, ok && testCounts(output).passed > 0, short(output.slice(-400)))
}

/** A test of the grader's own, for what the code does: written into the copy, run, and taken out again. */
export async function behaves(name, tree, file, source) {
  const path = join(tree, file)
  writeFileSync(path, source)
  try {
    const { ok, output } = await vitest(tree, [file])
    const reason = /(?:AssertionError|Error): .*/.exec(stripVTControlCharacters(output))?.[0] ?? output.slice(-300)
    return check(name, ok && testCounts(output).passed > 0, short(reason))
  } finally {
    rmSync(path, { force: true })
  }
}

/** Runs `work` with a file of the copy changed, and puts the file back. Undefined when `change` changes nothing. */
export async function withChange(tree, file, change, work) {
  const path = join(tree, file)
  const before = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const after = change(before)
  if (after === before) return undefined
  writeFileSync(path, after)
  try {
    return await work()
  } finally {
    writeFileSync(path, before)
  }
}

/**
 * Breaks the code in one way at a time and runs the tests: a rule whose code can go without a test
 * failing is a rule nobody holds. Each mutant is `{ name, file, from, to }`.
 */
export async function killsMutants(tree, files, mutants) {
  if (files.length === 0) return check('a test fails for each broken rule', false, 'there is no test file')
  const alive = []
  for (const { name, file, from, to } of mutants) {
    const result = await withChange(tree, file, (text) => text.replace(from, to), () => vitest(tree, files))
    if (!result) alive.push(`${name} (the code to break is not there)`)
    else if (testCounts(result.output).failed === 0) alive.push(name)
  }
  return check('a test fails for each broken rule', alive.length === 0, `nothing fails for: ${alive.join('; ')}`)
}
