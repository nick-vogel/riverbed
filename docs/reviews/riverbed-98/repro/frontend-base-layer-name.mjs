import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REPO_ROOT = process.cwd()
const tmp = mkdtempSync(join(tmpdir(), 'riverbed-98-layer-repro-'))
try {
  mkdirSync(join(tmp, 'src', 'lib'), { recursive: true })
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(tmp, 'node_modules'))
  cpSync(join(REPO_ROOT, 'src', 'payload-overrides.css'), join(tmp, 'src', 'payload-overrides.css'))
  cpSync(join(REPO_ROOT, 'src', 'lib', 'frontendBase.test.ts'), join(tmp, 'src', 'lib', 'frontendBase.test.ts'))

  const mutated = readFileSync(join(REPO_ROOT, 'src', 'frontend-base.css'), 'utf8').replace(
    '@layer payload-default {',
    '@layer wrong-unlisted-layer {',
  )
  writeFileSync(join(tmp, 'src', 'frontend-base.css'), mutated)

  const res = spawnSync(
    join(REPO_ROOT, 'node_modules', '.bin', 'vitest'),
    ['run', '--root', tmp, 'src/lib/frontendBase.test.ts'],
    { cwd: tmp, encoding: 'utf8' },
  )
  console.log(res.stdout)
  if (res.stderr) console.error(res.stderr)

  if (res.status === 0) {
    console.error(
      'REPRO CONFIRMED (RED): frontendBase.test.ts exited 0 even though @layer payload-default was renamed to @layer wrong-unlisted-layer.',
    )
    process.exit(1)
  }

  console.log(`PASS (GREEN): frontendBase.test.ts failed when @layer payload-default was renamed (exit ${res.status}).`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
