// Repro for pre-PR review 6 finding 1:
// `scripts/lib/run-child.test.mjs`'s blocking-child guard fails to go red when
// `scripts/gate-content-restore.mjs` is reverted to its unfixed `$BASE` version
// (the exact CI run 52808966566 `spawnSync` bug this branch fixes).
//
// Run from repo root:
//   node docs/reviews/riverbed-100/repro/review-6-finding-1-guard-misses-content-restore.mjs
//
// Exits 1 while the guard misses the reverted file, and 0 once the guard catches it.
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const BASE = 'c8e107e02c453d6903870bd200632d8e5775355a'

const tmp = mkdtempSync(join(tmpdir(), 'repro-r6-f1-'))
try {
  cpSync(join(REPO_ROOT, 'scripts'), join(tmp, 'scripts'), { recursive: true })
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(tmp, 'node_modules'))

  const unfixedContentRestore = execFileSync(
    'git',
    ['show', `${BASE}:scripts/gate-content-restore.mjs`],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  )
  writeFileSync(join(tmp, 'scripts', 'gate-content-restore.mjs'), unfixedContentRestore)

  writeFileSync(
    join(tmp, 'vitest.config.mjs'),
    `export default { test: { environment: 'node', include: ['scripts/lib/run-child.test.mjs'] } }\n`,
  )

  const run = spawnSync(
    join(REPO_ROOT, 'node_modules/.bin/vitest'),
    ['run', '--root', tmp, '--config', join(tmp, 'vitest.config.mjs'), '-t', 'never blocks on that child'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  )
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`

  if (run.status === 0) {
    console.error(
      'FAIL (repro confirmed): run-child.test.mjs "never blocks on that child" PASSED\n' +
        'even when scripts/gate-content-restore.mjs was reverted to $BASE (spawnSync).\n' +
        output,
    )
    process.exit(1)
  }

  if (!output.includes('gate-content-restore.mjs')) {
    console.error(
      'FAIL: vitest exited non-zero, but did not report gate-content-restore.mjs:\n' + output,
    )
    process.exit(1)
  }

  console.log('OK: run-child.test.mjs caught the reverted scripts/gate-content-restore.mjs (spawnSync).')
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
