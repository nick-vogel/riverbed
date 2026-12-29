import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REPO = process.cwd()
const { summary } = await import(join(REPO, 'scripts/lib/run-gates.mjs'))

const scratchTmp = mkdtempSync(join(tmpdir(), 'repro-r3-f2-'))
let failed = 0

try {
  const run = spawnSync(process.execPath, [join(REPO, 'scripts', 'run-gates.mjs')], {
    cwd: REPO,
    env: { ...process.env, TMPDIR: scratchTmp },
    encoding: 'utf8',
  })
  const created = readdirSync(scratchTmp)

  if (run.status === 0 || run.stdout.includes('PASS')) {
    console.error(`WRONG: zero-arg run-gates.mjs exited ${run.status} with stdout ${JSON.stringify(run.stdout)}`)
    failed += 1
  } else {
    console.log(`ok: zero-arg run-gates.mjs refused with exit ${run.status}`)
  }

  if (created.length > 0) {
    console.error(`WRONG: zero-arg run-gates.mjs created temp dir(s): ${JSON.stringify(created)}`)
    failed += 1
  } else {
    console.log('ok: zero-arg run-gates.mjs created no temp dir')
  }

  const zeroSummary = summary({ results: [], total: 0 })
  if (zeroSummary.includes('PASS')) {
    console.error(`WRONG: summary({ results: [], total: 0 }) returned ${JSON.stringify(zeroSummary)}`)
    failed += 1
  } else {
    console.log(`ok: summary({ results: [], total: 0 }) returned ${JSON.stringify(zeroSummary)}`)
  }
} finally {
  rmSync(scratchTmp, { recursive: true, force: true })
}

process.exit(failed === 0 ? 0 : 1)
