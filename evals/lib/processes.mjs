// Runs a command in a folder of its own and ends everything it leaves there.
import { spawn, spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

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
    .filter((line) => `${line} `.includes(` WORK_COPY=${cwd} `))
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
  const child = spawn(command, args, { cwd: copy, env: { ...env, WORK_COPY: copy }, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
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
      void end(child.pid, copy) // `exit` below waits for it
    }
  })
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk
  })
  child.stdin.on('error', () => {})
  child.stdin.end(input)
  const timer = setTimeout(() => {
    timedOut = true
    void end(child.pid, copy) // `exit` below waits for it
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
