// `runChild` runs one child with inherited stdio, passes Ctrl-C on, and leaves with
// the child's own exit status (eng-pipeline#53). The env wrapper and the dev launcher
// both do exactly this, so they share it.
import { spawn } from 'node:child_process'

const FORWARDED = ['SIGINT', 'SIGTERM']

/**
 * Spawn `command args` and exit as it exits: with its code, or by the same
 * signal. `name` and `hint` shape the one line printed when it cannot start.
 */
export function runChild({ command, args, cwd, env, name, hint = '' }) {
  const cannotStart = (error) => {
    console.error(`${name}: could not run ${command} (${error.code ?? error.message}).${hint ? ` ${hint}` : ''}`)
    process.exit(1)
  }
  let child
  // Ctrl-C has to reach the child, or a gate mid-seed never runs its `finally`.
  // Listen before the spawn: the child runs before `spawn` returns, and a signal in
  // that gap would end this process and leave the child running. A listener only
  // runs after this function has returned, so `child` is set by then.
  const forward = (signal) => child.kill(signal)
  for (const signal of FORWARDED) process.on(signal, forward)
  // Node emits ENOENT (and a few others) as an 'error' event, but throws any
  // other spawn error at once: ENOTDIR, for one, when a file sits on PATH.
  try {
    child = spawn(command, args, { cwd, env, stdio: 'inherit' })
  } catch (error) {
    cannotStart(error)
  }
  child.on('error', cannotStart)
  child.on('exit', (code, signal) => {
    if (signal) {
      // Remove the forwarder first: while it listens, the re-raise below is
      // caught by it and this process exits 0, reporting an interrupted run as a pass.
      for (const s of FORWARDED) process.off(s, forward)
      process.kill(process.pid, signal)
      return
    }
    process.exit(code ?? 0)
  })
  return child
}

// Not `spawnSync`. That stops this process, so it does not see the server close its idle
// connection after about six seconds, and the next read then fails with "other side closed".
export function runToExit(command, args, { cwd, env = process.env, stdio = 'pipe' } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: stdio === 'inherit' ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let output = ''
    child.stdout?.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk
      output += chunk
    })
    child.stderr?.setEncoding('utf8').on('data', (chunk) => {
      stderr += chunk
      output += chunk
    })
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout, stderr, output }))
  })
}
