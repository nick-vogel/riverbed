// From the repo root: node docs/reviews/riverbed-50/repro/production-boot-gap.mjs
// Runs the start and signal lines cut from scripts/gate-production-boot.mjs, in the
// order they stand there, with a `spawn` that starts a sleep in place of the server
// and signals the gate before it returns. No build, no port. Exit 1 means the
// stand-in server outlived the gate.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const source = readFileSync('scripts/gate-production-boot.mjs', 'utf8')
const at = (text) => {
  const index = source.indexOf(text)
  if (index === -1) throw new Error(`not found in the gate: ${text}`)
  return index
}
const start = Math.min(at('const server = spawn('), at('// Ctrl-C has to reach the CHILD'))
const lines = source.slice(start, at('// The captured output is the whole value'))

let orphans = 0
for (const signal of ['SIGINT', 'SIGTERM']) {
  const script = `
import * as cp from 'node:child_process'
const ENTRY = '', REPO_ROOT = '', childEnv = {}, record = () => {}
const spawn = () => {
  const child = cp.spawn('/bin/sleep', ['5'], { stdio: ['ignore', 'pipe', 'pipe'] })
  process.stdout.write(String(child.pid))
  process.kill(process.pid, '${signal}')
  return child
}
${lines}
await new Promise((resolve) => setTimeout(resolve, 2000))
`
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
  const pid = Number(run.stdout)
  if (!pid) throw new Error(`the stand-in never started: ${run.stderr}`)
  await new Promise((resolve) => setTimeout(resolve, 200))
  let alive = true
  try {
    process.kill(pid, 0)
  } catch {
    alive = false
  }
  if (alive) {
    orphans += 1
    process.kill(pid, 'SIGKILL')
  }
  console.log(`${signal}: the stand-in server ${alive ? 'is still running' : 'stopped with the gate'}`)
}
process.exit(orphans > 0 ? 1 : 0)
