// Run several gates, one after the other, and report on each (riverbed#69).
// `pnpm gate gate-a gate-b` ends here; `gate-launch.mjs` has checked the names.
//
// ONE AFTER THE OTHER because gates share a database, a mailbox and the rate limits.
// A failure does not stop the ones after it: the caller asked about all of them.
import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { basename, join } from 'node:path'

const FORWARDED = ['SIGINT', 'SIGTERM']

/**
 * Run each gate file in turn, its output in a log of its own under `logDir`, and
 * print one line for each. Resolves to `{ results, interrupted }`: `interrupted` is
 * the signal that stopped the run, or null.
 */
export async function runGates({ files, logDir, cwd, env = process.env, print = console.log }) {
  const results = []
  let interrupted = null
  let child = null
  // Ctrl-C has to reach the gate, or one that is mid-seed never cleans up.
  const forward = (signal) => {
    interrupted ??= signal
    child?.kill(signal)
  }
  for (const signal of FORWARDED) process.on(signal, forward)

  try {
    for (const [i, file] of files.entries()) {
      if (interrupted) break
      const name = basename(file, '.mjs')
      const log = join(logDir, `${String(i + 1).padStart(2, '0')}-${name}.log`)
      const fd = openSync(log, 'w')
      const started = Date.now()
      try {
        child = spawn(process.execPath, [file], { cwd, env, stdio: ['ignore', fd, fd] })
      } finally {
        closeSync(fd)
      }
      const outcome = await new Promise((resolve) => {
        child.on('error', (error) => resolve(`could not start (${error.code ?? error.message})`))
        child.on('exit', (code, signal) => resolve(signal ? `killed by ${signal}` : `exit ${code}`))
      })
      child = null
      const passed = outcome === 'exit 0'
      results.push({ name, passed })
      const seconds = ((Date.now() - started) / 1000).toFixed(1)
      print(`${passed ? 'PASS' : 'FAIL'}  ${name}  ${outcome}  ${seconds}s  ${log}`)
    }
  } finally {
    for (const signal of FORWARDED) process.off(signal, forward)
  }
  return { results, interrupted }
}

/** The last line of a run. A gate that never started counts against the total. */
export function summary({ results, total }) {
  const failed = results.filter((r) => !r.passed).map((r) => r.name)
  const passed = results.length - failed.length
  if (total > 0 && passed === total) return `gates: PASS: ${passed} of ${total}`
  const notRun = total - results.length
  return `gates: FAIL: ${passed} of ${total} passed${failed.length ? `, failed: ${failed.join(', ')}` : ''}${notRun ? `, not run: ${notRun}` : ''}`
}
