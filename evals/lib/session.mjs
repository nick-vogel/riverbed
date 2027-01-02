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
export function sessionEnv({ env = process.env, bin, mark } = {}) {
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => KEPT_ENV.test(name)))
  return {
    ...kept,
    ...(bin ? { PATH: `${bin}:${kept.PATH ?? ''}` } : {}),
    ...(mark ? { EVAL_COPY: mark } : {}),
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  }
}

/** Folders that no session and no grader's test may read: credentials, and other sessions' transcripts. */
export const secretFolders = (home = homedir()) =>
  ['.claude/projects', '.codex', '.config', '.ssh', '.aws', '.gnupg', '.kube', '.docker', '.t3', '.mongodb'].map((path) =>
    join(home, path),
  )

/**
 * The fence. A session runs in `bypassPermissions`, as the real ones do, so it is made of settings
 * that hold in every mode. Loopback is closed too: the development Mongo on this machine has no
 * password and holds the database of every worktree.
 */
export function fenceSettings({ closed = [], home = homedir() } = {}) {
  const hidden = [...secretFolders(home), ...closed]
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

/** Who pays, from the event that opens a stream: `none` is the signed-in plan. Undefined until it is there. */
export function paidBy(stream) {
  // The last piece is a line that may still be on its way.
  for (const line of stream.split('\n').slice(0, -1)) {
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (event?.type === 'system' && event.subtype === 'init') return event.apiKeySource ?? 'an unnamed source'
  }
  return undefined
}

/** Refuses, before any work is sent, unless the CLI is signed in to a plan. */
export function requirePlan(command, env = sessionEnv()) {
  const { stdout } = spawnSync(command, ['auth', 'status'], { env, encoding: 'utf8', timeout: 30_000 })
  let status
  try {
    status = JSON.parse(stdout)
  } catch {
    throw new Error(`\`${command} auth status\` did not say who pays`)
  }
  const { loggedIn, authMethod, apiProvider, subscriptionType } = status
  if (!loggedIn || authMethod !== 'claude.ai' || apiProvider !== 'firstParty' || !subscriptionType) {
    throw new Error(`the CLI is not signed in to a plan: ${JSON.stringify({ loggedIn, authMethod, apiProvider, subscriptionType })}`)
  }
}

const listed = (command, args) =>
  spawnSync(command, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout ?? ''

/**
 * The processes that a command left in `cwd`: its descendants, and those that lost their parent but
 * still work in the copy or hold its mark. macOS shows no environment for its own programs, such as
 * `sh`, so one of those that also left the folder is not found.
 */
function familyOf(pid, cwd) {
  const rows = listed('ps', ['-axo', 'pid=,ppid='])
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
  const inCopy = [...listed('lsof', ['-a', '-d', 'cwd', '-Fpn']).matchAll(/^p(\d+)\nfcwd\nn(.*)$/gm)]
    .filter(([, , folder]) => `${folder}/`.startsWith(`${cwd}/`))
    .map(([, found]) => Number(found))
  const marked = listed('ps', ['-axEww', '-o', 'pid=,command='])
    .split('\n')
    .filter((line) => `${line} `.includes(` EVAL_COPY=${cwd} `))
    .map((line) => Number.parseInt(line, 10))
  const family = new Set([pid, ...inCopy, ...marked])
  for (let size = 0; size < family.size; ) {
    size = family.size
    for (const [child, parent] of rows) if (family.has(parent)) family.add(child)
  }
  family.delete(process.pid)
  return family
}

/** One process, never its group: a group can hold a process that is not ours. */
function signal(pid, name) {
  try {
    return process.kill(pid, name)
  } catch {
    return false
  }
}

/** Ends a command and everything it started. Asks for two seconds, then stops asking. */
async function end(pid, cwd) {
  for (let pass = 0; pass < 20; pass += 1) {
    const left = [...familyOf(pid, cwd)].filter((found) => signal(found, pass < 8 ? 'SIGTERM' : 'SIGKILL'))
    if (left.length === 0) return
    await sleep(250)
  }
}

const running = new Set()
let stopping = false
export const isStopping = () => stopping

/** Ends every session and every grader's command. No other can start after it. */
export async function stopSessions() {
  stopping = true
  await Promise.all([...running].map(({ pid, cwd }) => end(pid, cwd)))
}

/**
 * Runs a command in `cwd`, a folder of its own, and ends whatever it leaves there. Answers undefined when
 * `stopSessions` ended it. `onOutput` gets its standard output as it comes, and ends it by throwing.
 */
export async function runCommand({ command, args, cwd, env, input = '', seconds, onOutput = () => {} }) {
  if (stopping) return undefined
  const began = Date.now()
  const copy = realpathSync.native(cwd)
  const child = spawn(command, args, { cwd: copy, env: { ...env, EVAL_COPY: copy }, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
  const entry = { pid: child.pid, cwd: copy }
  if (child.pid) running.add(entry)
  let stdout = ''
  let stderr = ''
  let failure
  let timedOut = false
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    stdout += chunk
    if (failure) return
    try {
      onOutput(chunk, stdout)
    } catch (error) {
      failure = error
      void end(child.pid, copy)
    }
  })
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk
  })
  child.stdin.on('error', () => {})
  child.stdin.end(input)
  const timer = setTimeout(() => {
    timedOut = true
    void end(child.pid, copy)
  }, seconds * 1000)
  let status = null
  await new Promise((resolve) => {
    child.on('error', (error) => {
      failure ??= error
      resolve()
    })
    child.on('close', resolve)
    child.on('exit', (code) => {
      status = code
      // What it left running can hold the pipes open, and `close` waits for them.
      void end(child.pid, copy).then(() => setTimeout(resolve, 300))
    })
  })
  clearTimeout(timer)
  if (child.pid) await end(child.pid, copy)
  running.delete(entry)
  if (failure) throw failure
  if (stopping) return undefined
  return { status, stdout, stderr, timedOut, seconds: Math.round((Date.now() - began) / 1000) }
}

/**
 * Runs one session and answers its stream. Throws as soon as the stream says that anything but the
 * signed-in plan pays, and also when it never says who does.
 */
export async function runSession({ command = 'claude', args, cwd, env, prompt, minutes, onOutput = () => {} }) {
  let payer
  const done = await runCommand({
    command,
    args,
    cwd,
    env,
    input: prompt,
    seconds: minutes * 60,
    onOutput: (chunk, stream) => {
      onOutput(chunk)
      payer ??= paidBy(stream)
      if (payer !== undefined && payer !== 'none') throw new Error(`the session was billed to ${payer}, not to the plan`)
    },
  })
  if (!done) return undefined
  if (payer === undefined) throw new Error(`the session never said who pays for it: ${done.stderr.trim().slice(0, 300)}`)
  return { ...done, stream: done.stdout }
}
