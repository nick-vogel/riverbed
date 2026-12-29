#!/usr/bin/env node
// `pnpm gate gate-a gate-b`: run several gates and report on each. The work is in
// `lib/run-gates.mjs`.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { gateFile } from './lib/gate-launch.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { runGates, summary } from './lib/run-gates.mjs'

const root = runFromRepoRoot()
const files = process.argv.slice(2).map((name) => gateFile({ root, name }))
const logDir = mkdtempSync(join(tmpdir(), 'riverbed-gates-'))
const { results, interrupted } = await runGates({ files, logDir, cwd: root })
const line = summary({ results, total: files.length })
console.log(line)
if (interrupted) process.kill(process.pid, interrupted)
else process.exitCode = line.startsWith('gates: PASS') ? 0 : 1
