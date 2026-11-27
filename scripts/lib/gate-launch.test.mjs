import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { gateArgv } from './gate-launch.mjs'

// eng-pipeline#51, under the env wrapper since #53. `pnpm gate <gate> [args]`
// runs one gate with the local env, so the gate holds the same CRON_SECRET the
// dev server does, and the gate's own flags (`--fast`, `--list`) survive. It runs
// gates and nothing else.

const root = mkdtempSync(join(tmpdir(), 'gate-launch-'))
mkdirSync(join(root, 'scripts'))
writeFileSync(join(root, 'scripts', 'gate-poll.mjs'), '')
const NODE = '/opt/node/bin/node'

describe('gateArgv', () => {
  it('runs the named gate under this node, with its arguments', () => {
    expect(gateArgv({ root, execPath: NODE, argv: ['gate-poll', '--fast', 'two words'] })).toEqual([
      NODE,
      join(root, 'scripts', 'gate-poll.mjs'),
      '--fast',
      'two words',
    ])
  })

  it('accepts the file name with its extension', () => {
    expect(gateArgv({ root, execPath: NODE, argv: ['gate-poll.mjs'] })).toEqual([
      NODE,
      join(root, 'scripts', 'gate-poll.mjs'),
    ])
  })

  // The gate runs inside the wrapper's inner step, which holds every value. A
  // child that is not a gate, such as `env`, would print them all, so anything
  // else is refused.
  it('refuses a command that is not a gate', () => {
    expect(() => gateArgv({ root, execPath: NODE, argv: ['env'] })).toThrow(/not a gate/)
    expect(() => gateArgv({ root, execPath: NODE, argv: ['node'] })).toThrow(/not a gate/)
  })

  it('refuses a path, so it cannot reach outside scripts/', () => {
    expect(() => gateArgv({ root, execPath: NODE, argv: ['../gate-poll'] })).toThrow(/not a gate/)
    expect(() => gateArgv({ root, execPath: NODE, argv: ['scripts/gate-poll'] })).toThrow(/not a gate/)
  })

  it('refuses a gate that does not exist, and names it', () => {
    expect(() => gateArgv({ root, execPath: NODE, argv: ['gate-nope'] })).toThrow(/gate-nope/)
  })

  it('refuses an empty argument list', () => {
    expect(() => gateArgv({ root, execPath: NODE, argv: [] })).toThrow(/Usage/)
  })
})
