import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { runGates } from '../../../../scripts/lib/run-gates.mjs'

const missingDir = join(tmpdir(), `riverbed-69-missing-${Date.now()}`)
const beforeSigint = process.listenerCount('SIGINT')
const beforeSigterm = process.listenerCount('SIGTERM')

let threw = false
try {
  await runGates({ files: ['/no/such/gate-a.mjs'], logDir: missingDir, cwd: process.cwd(), print: () => {} })
} catch {
  threw = true
}

const sigintDelta = process.listenerCount('SIGINT') - beforeSigint
const sigtermDelta = process.listenerCount('SIGTERM') - beforeSigterm

if (!threw) {
  console.error('FAIL: expected runGates to throw on missing logDir')
  process.exit(1)
}
if (sigintDelta !== 0 || sigtermDelta !== 0) {
  console.error(`FAIL: leaked listeners after throw (SIGINT +${sigintDelta}, SIGTERM +${sigtermDelta})`)
  process.exit(1)
}

const logDir = mkdtempSync(join(tmpdir(), 'repro-riverbed-69-f3-'))
try {
  const lines = []
  const { results } = await runGates({
    files: ['/no/such/gate-a.mjs'],
    logDir,
    cwd: missingDir,
    print: (l) => lines.push(l),
  })
  if (results[0]?.passed !== false || !/^FAIL {2}gate-a {2}could not start \(ENOENT\)/.test(lines[0] ?? '')) {
    console.error(`FAIL: unexpected spawn-error output: ${lines[0]}`)
    process.exit(1)
  }
} finally {
  rmSync(logDir, { recursive: true, force: true })
}

console.log('PASS: signal listeners cleaned up on throw and spawn error handled')
