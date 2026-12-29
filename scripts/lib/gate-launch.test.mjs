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
writeFileSync(join(root, 'scripts', 'gate-dot.mjs'), '')
writeFileSync(join(root, 'scripts', 'gate-b-flag.mjs'), '')
writeFileSync(join(root, 'scripts', 'gate-c-limits.mjs'), '')
const NODE = '/opt/node/bin/node'

describe('gateArgv', () => {
  it('runs the named gate under this node, with its arguments', () => {
    expect(gateArgv({ root, execPath: NODE, argv: ['gate-poll', '--fast', '--case=two words'] })).toEqual([
      NODE,
      join(root, 'scripts', 'gate-poll.mjs'),
      '--fast',
      '--case=two words',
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

  // riverbed#69. A second gate name makes it a list.
  it('hands several gates to the runner, by their bare names', () => {
    expect(gateArgv({ root, execPath: NODE, argv: ['gate-poll', 'gate-dot.mjs', 'gate-poll'] })).toEqual([
      NODE,
      join(root, 'scripts', 'run-gates.mjs'),
      'gate-poll',
      'gate-dot',
      'gate-poll',
    ])
  })

  it.each([
    ['gate-b-flag', 'open'],
    ['gate-b-flag', 'closed'],
    ['gate-c-limits', 'trip'],
    ['gate-c-limits.mjs', 'verify-persist'],
  ])('leaves the mode word of %s to it: %s', (gate, mode) => {
    const file = join(root, 'scripts', `${gate.replace('.mjs', '')}.mjs`)
    expect(gateArgv({ root, execPath: NODE, argv: [gate, mode] })).toEqual([NODE, file, mode])
  })

  // Refused here, before anything runs: a typo in the last name of a long list would
  // otherwise show up only after every gate before it.
  it('refuses a list with a name that is not an existing gate', () => {
    expect(() => gateArgv({ root, execPath: NODE, argv: ['gate-poll', 'gate-dot', 'gate-nope'] })).toThrow(/gate-nope/)
    expect(() => gateArgv({ root, execPath: NODE, argv: ['gate-poll', 'gate-dot', 'env'] })).toThrow(/not a gate/)
  })

  it.each([
    'scripts/gate-dot.mjs',
    'scripts/gate-dot',
    '../gate-dot',
    'gate-dot.js',
    'other.mjs',
    'other.js',
    'dot',
    'dott',
    'Gate-dot',
    'gate_dot',
    './dot',
    'scripts/with-env',
    'verify-persist',
    '',
  ])(
    'refuses %s as a second gate, rather than handing it to the first one',
    (second) => {
      expect(() => gateArgv({ root, execPath: NODE, argv: ['gate-poll', second] })).toThrow(/not a gate/)
    },
  )

  it('refuses a mode word the gate does not have', () => {
    expect(() => gateArgv({ root, execPath: NODE, argv: ['gate-b-flag', 'opne'] })).toThrow(/not a gate/)
    expect(() => gateArgv({ root, execPath: NODE, argv: ['gate-b-flag', 'open', 'dot'] })).toThrow(/not a gate/)
  })

  it('leaves a flag that names a gate to the gate, as its own argument', () => {
    expect(gateArgv({ root, execPath: NODE, argv: ['gate-poll', '--case=gate-dot'] })).toEqual([
      NODE,
      join(root, 'scripts', 'gate-poll.mjs'),
      '--case=gate-dot',
    ])
  })

  it('refuses a flag beside several gates, which could be meant for any of them', () => {
    expect(() => gateArgv({ root, execPath: NODE, argv: ['gate-poll', 'gate-dot', '--list'] })).toThrow(/--list cannot go with several gates/)
    expect(() => gateArgv({ root, execPath: NODE, argv: ['gate-poll', '--fast', 'dot'] })).toThrow(/--fast cannot go with several gates/)
  })

  it('refuses an empty argument list', () => {
    expect(() => gateArgv({ root, execPath: NODE, argv: [] })).toThrow(/Usage/)
  })
})
