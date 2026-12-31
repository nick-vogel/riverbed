// Repro for riverbed#98 pre-PR review 3 finding 2.
// Copies src/lib/frontendBase.test.ts verbatim into a throwaway checkout and runs Vitest
// against two mutations the test promises to catch:
//   1. Renaming @layer payload-default -> @layer tailwind in src/frontend-base.css.
//   2. Appending a second @layer payload-default { h1 { color: red; } } block to
//      node_modules/@payloadcms/ui/dist/css/app.css.
// Exits 1 while src/lib/frontendBase.test.ts passes on either mutation, and 0 once both fail it.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const VITEST_BIN = join(REPO, 'node_modules', '.bin', 'vitest')

function runMutation(label, mutate) {
  const root = mkdtempSync(join(tmpdir(), 'repro-frontend-base-'))
  try {
    mkdirSync(join(root, 'src', 'lib'), { recursive: true })
    mkdirSync(join(root, 'node_modules', '@payloadcms', 'ui', 'dist', 'css'), { recursive: true })
    symlinkSync(join(REPO, 'node_modules', 'postcss'), join(root, 'node_modules', 'postcss'))
    symlinkSync(join(REPO, 'node_modules', 'vitest'), join(root, 'node_modules', 'vitest'))
    cpSync(join(REPO, 'src', 'lib', 'frontendBase.test.ts'), join(root, 'src', 'lib', 'frontendBase.test.ts'))
    cpSync(join(REPO, 'src', 'payload-overrides.css'), join(root, 'src', 'payload-overrides.css'))
    cpSync(join(REPO, 'src', 'frontend-base.css'), join(root, 'src', 'frontend-base.css'))
    cpSync(
      join(REPO, 'node_modules/@payloadcms/ui/dist/css/app.css'),
      join(root, 'node_modules/@payloadcms/ui/dist/css/app.css'),
    )
    mutate(root)

    const { status } = spawnSync(VITEST_BIN, ['run', '--root', root, 'src/lib/frontendBase.test.ts'], {
      cwd: root,
      encoding: 'utf8',
    })
    if (status !== 0) {
      console.log(`ok: ${label} caught by frontendBase.test.ts`)
      return true
    }
    console.error(`FAIL: ${label} slipped past frontendBase.test.ts (exit 0)`)
    return false
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const ok1 = runMutation('renaming @layer payload-default to @layer tailwind in frontend-base.css', (root) => {
  const file = join(root, 'src', 'frontend-base.css')
  writeFileSync(file, readFileSync(file, 'utf8').replace('@layer payload-default {', '@layer tailwind {'))
})

const ok2 = runMutation('adding a second @layer payload-default block to Payload app.css', (root) => {
  const file = join(root, 'node_modules/@payloadcms/ui/dist/css/app.css')
  writeFileSync(file, readFileSync(file, 'utf8') + '\n@layer payload-default {\n  h1 { color: red; }\n}\n')
})

process.exit(ok1 && ok2 ? 0 : 1)
