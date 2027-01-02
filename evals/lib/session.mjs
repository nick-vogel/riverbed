// Runs one real Claude Code session on the signed-in plan, inside a fence.
import { spawn, spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export const defaults = { model: 'claude-opus-5-6', effort: 'high', turns: 80, minutes: 25 }

// Everything else stays out of a session: a database URL, a token, what the session that started this
// one set, and ANTHROPIC_API_KEY, which would bill the API in place of the plan.
const KEPT_ENV = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|LANG|LC_\w+|TERM|COLORTERM|TZ|PNPM_HOME|CLAUDE_CONFIG_DIR)$/

/** `bin` holds the stand-ins a task asks for, ahead of the real commands. */
export function sessionEnv({ env = process.env, bin } = {}) {
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => KEPT_ENV.test(name)))
  return {
    ...kept,
    ...(bin ? { PATH: `${bin}:${kept.PATH ?? ''}` } : {}),
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  }
}

/**
 * The fence. A session runs in `bypassPermissions`, as the real ones do, so it is made of settings
 * that hold in every mode. Loopback is closed too: the development Mongo on this machine has no
 * password and holds the database of every worktree.
 */
export function fenceSettings({ closed = [], home = homedir() } = {}) {
  const hidden = [
    ...['.claude/projects', '.codex', '.config', '.ssh', '.aws', '.gnupg', '.kube', '.docker', '.t3', '.mongodb'].map(
      (path) => join(home, path),
    ),
    ...closed,
  ]
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      network: { allowedDomains: [], strictAllowlist: true, allowLocalBinding: false },
      filesystem: { denyRead: hidden },
    },
    permissions: {
      blockReadsOutsideWorkingDirectories: true,
      blockWritesOutsideWorkingDirectories: true,
      // A rule for an absolute path starts with two slashes.
      deny: ['Edit(~/**)', ...hidden.map((path) => `Read(/${path}/**)`)],
    },
  }
}

export function sessionArgs({ model, effort, turns, user, systemPromptFile, closed }) {
  return [
    '-p',
    ...['--model', model, '--effort', effort, '--max-turns', String(turns)],
    ...['--output-format', 'stream-json', '--verbose', '--no-session-persistence'],
    // No MCP server: one that is signed in on this machine reaches real accounts.
    ...['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'],
    ...['--permission-mode', 'bypassPermissions'],
    // No web, no subagents and nothing that reaches another session or a phone.
    ...['--tools', 'Bash,Read,Edit,Write,Skill'],
    ...['--setting-sources', user ? 'user,project' : 'project'],
    ...['--settings', JSON.stringify(fenceSettings({ closed }))],
    ...(systemPromptFile ? ['--append-system-prompt-file', systemPromptFile] : []),
  ]
}

/** Who pays, from the stream's first event: `none` is the signed-in plan. Undefined until it is there. */
export function paidBy(stream) {
  const line = stream.split('\n').find((text) => text.includes('"subtype":"init"'))
  if (!line) return undefined
  try {
    return JSON.parse(line).apiKeySource ?? 'an unnamed source'
  } catch {
    return undefined
  }
}

const listed = (command, args) =>
  spawnSync(command, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout ?? ''

/** The process groups that belong to a session: its own, its children's, and what outlived its shell. */
function groupsOf(pid, cwd) {
  const rows = listed('ps', ['-axo', 'pid=,ppid=,pgid='])
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
  const inTree = [...listed('lsof', ['-a', '-d', 'cwd', '-Fpn']).matchAll(/^p(\d+)\nfcwd\nn(.*)$/gm)]
    .filter(([, , folder]) => `${folder}/`.startsWith(`${cwd}/`))
    .map(([, found]) => Number(found))
  const family = new Set([pid, ...inTree])
  for (let size = 0; size < family.size; ) {
    size = family.size
    for (const [child, parent] of rows) if (family.has(parent)) family.add(child)
  }
  const own = rows.find(([found]) => found === process.pid)?.[2]
  return new Set([pid, ...rows.filter(([found]) => family.has(found)).map(([, , group]) => group)].filter((g) => g !== own))
}

function signal(group, name) {
  try {
    return process.kill(-group, name)
  } catch {
    return false
  }
}

/** Ends a session and everything it started. Asks for two seconds, then stops asking. */
async function end(pid, cwd) {
  for (let pass = 0; pass < 20; pass += 1) {
    const left = [...groupsOf(pid, cwd)].filter((group) => signal(group, pass < 8 ? 'SIGTERM' : 'SIGKILL'))
    if (left.length === 0) return
    await sleep(250)
  }
}

const running = new Set()
let stopping = false
export const isStopping = () => stopping

export async function stopSessions() {
  stopping = true
  await Promise.all([...running].map(({ pid, cwd }) => end(pid, cwd)))
}

/**
 * Answers the session's stream, or undefined when `stopSessions` ended it. Throws as soon as anything
 * but the signed-in plan pays, and ends every other session with it.
 */
export async function runSession({ command = 'claude', args, cwd, env, prompt, minutes, onOutput = () => {} }) {
  if (stopping) return undefined
  const began = Date.now()
  const tree = realpathSync.native(cwd)
  const child = spawn(command, args, { cwd: tree, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
  const entry = { pid: child.pid, cwd: tree }
  running.add(entry)
  let stream = ''
  let stderr = ''
  let payer
  let timedOut = false
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    stream += chunk
    onOutput(chunk)
    if (payer !== undefined) return
    payer = paidBy(stream)
    if (payer !== undefined && payer !== 'none') void stopSessions()
  })
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk
  })
  child.stdin.on('error', () => {})
  child.stdin.end(prompt)
  const timer = setTimeout(() => {
    timedOut = true
    void end(child.pid, tree)
  }, minutes * 60_000)
  const error = await new Promise((resolve) => {
    child.on('error', resolve)
    child.on('exit', () => setTimeout(resolve, 300))
  })
  clearTimeout(timer)
  if (child.pid) await end(child.pid, tree)
  running.delete(entry)
  if (error) throw error
  if (payer !== undefined && payer !== 'none') throw new Error(`the session was billed to ${payer}, not to the plan`)
  if (stopping) return undefined
  return { stream, stderr, timedOut, seconds: Math.round((Date.now() - began) / 1000) }
}
