import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { REPO_ROOT } from './repo-root.mjs'

// riverbed#69. `pnpm gate gate-a gate-b` answers for every gate it was given. The
// command itself runs here, in a throwaway checkout whose gates are one line each.

/** A checkout holding the runner and these gates, by name and source. */
function checkout(gates) {
  const root = mkdtempSync(join(tmpdir(), 'run-gates-'))
  mkdirSync(join(root, 'scripts', 'lib'), { recursive: true })
  for (const file of ['run-gates.mjs', 'lib/run-gates.mjs', 'lib/gate-launch.mjs', 'lib/repo-root.mjs']) {
    cpSync(join(REPO_ROOT, 'scripts', file), join(root, 'scripts', file))
  }
  for (const [name, source] of Object.entries(gates)) writeFileSync(join(root, 'scripts', `${name}.mjs`), source)
  return root
}

const command = (root, names) => [process.execPath, [join(root, 'scripts', 'run-gates.mjs'), ...names]]
const run = (root, names) => {
  const [node, args] = command(root, names)
  const { status, stdout, stderr } = spawnSync(node, args, { encoding: 'utf8' })
  return { status, stderr, lines: stdout.trimEnd().split('\n') }
}
const logOf = (line) => readFileSync(line.split('  ').at(-1), 'utf8')

describe('run-gates', () => {
  it('prints one line for each gate, keeps its output in a log, and exits 0 when all pass', () => {
    const root = checkout({ 'gate-a': "console.log('ok: a')", 'gate-b': "console.error('note: b')" })
    const { status, lines } = run(root, ['gate-a', 'gate-b'])
    expect(status).toBe(0)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toMatch(/^PASS {2}gate-a {2}exit 0 {2}\d+\.\ds {2}\//)
    expect(lines[1]).toMatch(/^PASS {2}gate-b /)
    expect(lines[2]).toBe('gates: PASS: 2 of 2')
    expect(logOf(lines[0])).toBe('ok: a\n')
    expect(logOf(lines[1])).toBe('note: b\n')
  })

  it('runs the gates after a failure, and exits 1 naming the one that failed', () => {
    const root = checkout({ 'gate-a': 'process.exit(3)', 'gate-b': "console.log('ran')" })
    const { status, lines } = run(root, ['gate-a', 'gate-b'])
    expect(status).toBe(1)
    expect(lines[0]).toMatch(/^FAIL {2}gate-a {2}exit 3 /)
    expect(logOf(lines[1])).toBe('ran\n')
    expect(lines[2]).toBe('gates: FAIL: 1 of 2 passed, failed: gate-a')
  })

  it('counts a gate that a signal killed as failed', () => {
    const root = checkout({ 'gate-a': "process.kill(process.pid, 'SIGKILL')" })
    const { status, lines } = run(root, ['gate-a'])
    expect(status).toBe(1)
    expect(lines[0]).toMatch(/^FAIL {2}gate-a {2}killed by SIGKILL /)
  })

  it('gives each run of the same gate a log of its own', () => {
    const root = checkout({ 'gate-a': 'console.log(process.pid)' })
    const { lines } = run(root, ['gate-a', 'gate-a'])
    expect(logOf(lines[0])).not.toBe(logOf(lines[1]))
  })

  it('never runs two at once', () => {
    const slow = (name) =>
      `import { appendFileSync } from 'node:fs'\nappendFileSync('order.txt', '${name} in\\n')\nsetTimeout(() => appendFileSync('order.txt', '${name} out\\n'), 100)`
    const root = checkout({ 'gate-a': slow('a'), 'gate-b': slow('b') })
    run(root, ['gate-a', 'gate-b'])
    expect(readFileSync(join(root, 'order.txt'), 'utf8')).toBe('a in\na out\nb in\nb out\n')
  })

  // A gate that is stopped still cleans up its fixtures, so the runner waits for it.
  // Exiting 0 here would tell pnpm that an interrupted run passed.
  it('passes Ctrl-C to the running gate, waits for it, starts no other, and dies of the signal', async () => {
    const root = checkout({
      'gate-a': `import { writeFileSync } from 'node:fs'
process.on('SIGINT', () => setTimeout(() => { writeFileSync('cleaned.txt', 'yes'); process.exit(0) }, 100))
writeFileSync('started.txt', 'yes')
setInterval(() => {}, 1000)`,
      'gate-b': "import { writeFileSync } from 'node:fs'\nwriteFileSync('b.txt', 'ran')",
    })
    const [node, args] = command(root, ['gate-a', 'gate-b'])
    const child = spawn(node, args, { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    await expect.poll(() => { try { return readFileSync(join(root, 'started.txt'), 'utf8') } catch { return '' } }, { timeout: 4000 }).toBe('yes')
    child.kill('SIGINT')
    const [code, signal] = await once(child, 'close')
    expect({ code, signal }).toEqual({ code: null, signal: 'SIGINT' })
    expect(readFileSync(join(root, 'cleaned.txt'), 'utf8')).toBe('yes')
    expect(() => readFileSync(join(root, 'b.txt'))).toThrow(/ENOENT/)
    expect(out).toMatch(/not run: 1$/m)
  })
})
