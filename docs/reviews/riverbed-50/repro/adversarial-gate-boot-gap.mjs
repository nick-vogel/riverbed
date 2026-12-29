// From the repo root: node docs/reviews/riverbed-50/repro/adversarial-gate-boot-gap.mjs
// Runs the lines of scripts/gate-production-boot.mjs from its spawn to its signal
// listeners, unchanged, with `sleep` in place of the built server. `spawn` sends this
// gate a signal before it returns. Exit 1 means the server was left running.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const source = readFileSync('scripts/gate-production-boot.mjs', 'utf8')
const from = source.indexOf('// --- boot ---')
const to = source.indexOf('// The captured output is the whole value')
if (from < 0 || to < from) throw new Error('the boot block moved: update the two markers')
const dir = mkdtempSync(join(tmpdir(), 'gate-boot-gap-'))
const pidFile = join(dir, 'pid')
let left = 0
for (const signal of ['SIGINT', 'SIGTERM']) {
  const file = join(dir, 'gate.mjs')
  writeFileSync(
    file,
    `import { spawn as realSpawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const spawn = (command, args, options) => {
  const child = realSpawn('/bin/sleep', ['31.7'], options)
  writeFileSync(${JSON.stringify(pidFile)}, String(child.pid))
  process.kill(process.pid, ${JSON.stringify(signal)})
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
  return child
}
const ENTRY = '', REPO_ROOT = process.cwd(), childEnv = process.env
${source.slice(from, to)}
`,
  )
  const gate = spawn(process.execPath, [file], { stdio: 'inherit' })
  const [code, by] = await once(gate, 'exit')
  await new Promise((r) => setTimeout(r, 200))
  const pid = Number(readFileSync(pidFile, 'utf8'))
  let running = true
  try {
    process.kill(pid, 0)
  } catch {
    running = false
  }
  if (running) {
    left++
    process.kill(pid, 'SIGKILL')
  }
  console.log(`${signal}: gate ended with ${code ?? by}, server ${running ? 'LEFT RUNNING' : 'stopped'}`)
}
rmSync(dir, { recursive: true })
process.exit(left ? 1 : 0)
