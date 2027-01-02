// Builds the throwaway copies the sessions work in.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { expectedNames } from '../../scripts/lib/local-env.mjs'
import { sessionEnv } from './session.mjs'

export function sh(command, args, { cwd, env, trim = true } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
  })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${result.stderr || result.error || ''}`)
  return trim ? result.stdout.trim() : result.stdout
}

const AUTHOR = ['-c', 'user.name=riverbed', '-c', 'user.email=riverbed@example.invalid', '-c', 'commit.gpgsign=false']

/** Commits the whole tree, so a grader's diff shows the session's work alone. */
export function commitAll(tree, message) {
  sh('git', ['add', '--all'], { cwd: tree })
  sh('git', [...AUTHOR, 'commit', '-q', '--allow-empty', '--no-verify', '-m', message], { cwd: tree })
}

/** What the session changed since `start`, as a patch. */
export function patchOf(tree, start) {
  sh('git', ['add', '--intent-to-add', '--all'], { cwd: tree })
  return sh('git', ['diff', '--binary', start], { cwd: tree, trim: false })
}

/** The git tree of the files as they stand, uncommitted edits included. The real index is not touched. */
export function workingTree(repo, scratch) {
  const env = { GIT_INDEX_FILE: join(scratch, 'index') }
  sh('git', ['read-tree', 'HEAD'], { cwd: repo, env })
  sh('git', ['add', '--all'], { cwd: repo, env })
  return sh('git', ['write-tree'], { cwd: repo, env })
}

/** Review records that speak of these evals would tell a session what it is graded on. */
function recordsOfTheEvals(repo, tree) {
  // `git grep` exits 1 when it finds none, so this does not go through `sh`.
  const { status, stdout, stderr } = spawnSync('git', ['grep', '-lz', '--full-name', '-F', 'evals/', tree, '--', 'docs'], {
    cwd: repo,
    encoding: 'utf8',
  })
  if (status > 1) throw new Error(`git grep: ${stderr}`)
  return new Set(
    (stdout ?? '')
      .split('\0')
      .filter(Boolean)
      .map((entry) => entry.slice(entry.indexOf(':') + 1))
      .map((file) => (/^docs\/reviews\/[^/]+\//.test(file) ? file.split('/').slice(0, 3).join('/') : file)),
  )
}

/** The two lines outside `evals/` that name it. */
function forgetTheEvals(template) {
  for (const [name, line] of [
    ['package.json', /^ *"evals": .*\n/m],
    ['vitest.config.ts', /,\s*'evals\/\*\.test\.mjs'/],
  ]) {
    const file = join(template, name)
    if (existsSync(file)) writeFileSync(file, readFileSync(file, 'utf8').replace(line, ''))
  }
}

/**
 * `pnpm test` refuses a name from `.env.example` with no value, and a session cannot reach the secrets
 * repo. So the copy gets a `.env` with made-up values. It has no per-lane name, as the real one.
 */
function writeDotenv(template) {
  const example = join(template, '.env.example')
  if (!existsSync(example)) return
  const text = readFileSync(example, 'utf8')
  const lines = expectedNames(text)
    .filter((name) => name !== 'VITE_OPENPANEL_API_URL')
    .map((name) => `${name}=${new RegExp(`^${name}=(.+)$`, 'm').exec(text)?.[1] ?? 'eval-only'}`)
  // A discard port, so nothing a session starts can post to the real analytics.
  writeFileSync(join(template, '.env'), `${[...lines, 'VITE_OPENPANEL_API_URL=http://127.0.0.1:9/api'].join('\n')}\n`)
}

/**
 * zsh refuses a command whose glob matches no file, unless a personal `~/.zshrc` says otherwise, and
 * Claude Code starts every shell from that file. So the copy's first hook puts zsh's own default back.
 * Hooks write to the session's shell in their order, so one that the project has still wins.
 */
function startWithPlainZsh(template) {
  const file = join(template, '.claude/settings.json')
  const settings = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const plain = { hooks: [{ type: 'command', command: `printf '\\nsetopt NOMATCH 2>/dev/null || :\\n' >> "$CLAUDE_ENV_FILE"` }] }
  settings.hooks = { ...settings.hooks, SessionStart: [plain, ...(settings.hooks?.SessionStart ?? [])] }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`)
}

/** The checkout's own packages when they are those of the same lockfile, which takes seconds. */
function installPackages(repo, template) {
  const installed = join(repo, 'node_modules/.pnpm/lock.yaml')
  const wanted = readFileSync(join(template, 'pnpm-lock.yaml'), 'utf8')
  if (existsSync(installed) && readFileSync(installed, 'utf8') === wanted) {
    cloneFolder(join(repo, 'node_modules'), join(template, 'node_modules'))
  } else {
    // This runs outside the fence and may download, so it gets no secret and runs no package's own script.
    const args = ['install', '--ignore-workspace', '--frozen-lockfile', '--prefer-offline', '--ignore-scripts']
    const { status, stderr, stdout } = spawnSync('pnpm', args, { cwd: template, env: sessionEnv(), encoding: 'utf8' })
    if (status !== 0) throw new Error(`pnpm install: ${stderr || stdout}`)
  }
}

/**
 * `<scratch>/template`: the files of the working tree or of `arm`, without `evals/`, any history or a
 * remote. So a session cannot read a grader, find an answer in the log, or push.
 */
export function buildTemplate({ repo, arm, scratch, userShell = false }) {
  const template = join(scratch, 'template')
  mkdirSync(template, { recursive: true })
  const tree = arm ? sh('git', ['rev-parse', '--verify', `${arm}^{tree}`], { cwd: repo }) : workingTree(repo, scratch)
  const archive = join(scratch, 'arm.tar')
  sh('git', ['archive', '--format=tar', `--output=${archive}`, tree], { cwd: repo })
  sh('tar', ['-xf', archive, '-C', template])
  rmSync(archive)
  for (const path of ['evals', ...recordsOfTheEvals(repo, tree)]) {
    rmSync(join(template, path), { recursive: true, force: true })
  }
  forgetTheEvals(template)
  sh('git', ['init', '-q', '-b', 'main'], { cwd: template })
  sh('git', ['config', 'commit.gpgsign', 'false'], { cwd: template })
  if (existsSync(join(template, 'pnpm-lock.yaml'))) installPackages(repo, template)
  writeDotenv(template)
  if (!userShell) startWithPlainZsh(template)
  commitAll(template, 'The tree the session starts from')
  return { template, tree }
}

// clonefile(2) takes a whole folder in one call and shares its blocks until they are written, so a copy
// with node_modules is quick and takes almost no disk. Node has no binding for it.
const CLONE = `
import ctypes, os, sys
libc = ctypes.CDLL(None, use_errno=True)
if libc.clonefile(sys.argv[1].encode(), sys.argv[2].encode(), 0):
    sys.exit(os.strerror(ctypes.get_errno()))
`

export function cloneFolder(template, target) {
  mkdirSync(dirname(target), { recursive: true })
  if (process.platform === 'darwin') sh('python3', ['-c', CLONE, template, target])
  else cpSync(template, target, { recursive: true, verbatimSymlinks: true })
}
