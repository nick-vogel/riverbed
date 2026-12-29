import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { gateArgv } from '../../../../scripts/lib/gate-launch.mjs'

const root = mkdtempSync(join(tmpdir(), 'repro-riverbed-69-f1-'))
mkdirSync(join(root, 'scripts'))
writeFileSync(join(root, 'scripts', 'gate-poll.mjs'), '')
writeFileSync(join(root, 'scripts', 'gate-dot.mjs'), '')
const NODE = '/opt/node/bin/node'

let failures = 0
const check = (label, fn) => {
  try {
    fn()
    console.log(`PASS: ${label}`)
  } catch (error) {
    failures += 1
    console.error(`FAIL: ${label}: ${error.message}`)
  }
}

try {
  for (const bad of ['scripts/gate-dot.mjs', 'scripts/gate-dot', '../gate-dot', 'gate-dot.js', 'other.mjs']) {
    check(`refuses ['gate-poll', ${JSON.stringify(bad)}]`, () => {
      let threw = false
      try {
        const out = gateArgv({ root, execPath: NODE, argv: ['gate-poll', bad] })
        throw new Error(`returned ${JSON.stringify(out.slice(1))} instead of throwing`)
      } catch (error) {
        if (/not a gate/.test(error.message)) threw = true
        else throw error
      }
      if (!threw) throw new Error('expected /not a gate/ error')
    })
  }

  for (const args of [
    ['gate-poll', 'verify-persist'],
    ['gate-poll', '--fast', 'two words'],
    ['gate-poll', '--case=gate-dot'],
  ]) {
    check(`preserves single-gate ${JSON.stringify(args)}`, () => {
      const out = gateArgv({ root, execPath: NODE, argv: args })
      if (out[1] !== join(root, 'scripts', 'gate-poll.mjs')) {
        throw new Error(`expected single gate-poll.mjs, got ${out[1]}`)
      }
    })
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}

process.exit(failures === 0 ? 0 : 1)
