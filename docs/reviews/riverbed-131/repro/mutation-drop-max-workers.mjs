// Repro for Finding 4: removing `|| slots.size >= MAX_WORKERS` from warmArticleWorker()
// still passes every test in src/lib/articleWorkerCrash.test.ts.
// Exits 0 when the mutation slips past the suite (the gap); exits 1 once a test catches it.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const repo = resolve(process.cwd())
const tmp = mkdtempSync(join(tmpdir(), 'riverbed-131-mut-'))

try {
  const libDir = join(tmp, 'src/lib')
  mkdirSync(libDir, { recursive: true })
  for (const name of [
    'articleWorker.ts',
    'articleWorkerCrash.test.ts',
    'articleWorker.entry.ts',
    'extractFromHtml.ts',
    'articleToMarkdown.ts',
  ]) {
    cpSync(join(repo, 'src/lib', name), join(libDir, name))
  }
  cpSync(join(repo, 'src/lib/__fixtures__'), join(libDir, '__fixtures__'), { recursive: true })

  const target = join(libDir, 'articleWorker.ts')
  const before = readFileSync(target, 'utf8')
  const after = before.replace(
    'if (running.length > 0 || slots.size >= MAX_WORKERS) return',
    'if (running.length > 0) return',
  )
  if (after === before) {
    console.error('ERROR: expected guard line not found in src/lib/articleWorker.ts')
    process.exit(2)
  }
  writeFileSync(target, after)

  writeFileSync(
    join(tmp, 'vitest.config.ts'),
    `import { defineConfig } from 'vitest/config'
import { workerSource } from ${JSON.stringify(join(repo, 'scripts/lib/worker-source-plugin'))}
export default defineConfig({
  plugins: [workerSource()],
  test: { include: ['src/lib/articleWorkerCrash.test.ts'], environment: 'node' },
})
`,
  )

  const res = spawnSync(
    'pnpm',
    ['exec', 'vitest', 'run', '--config', join(tmp, 'vitest.config.ts'), '--root', tmp],
    { cwd: repo, timeout: 30_000, killSignal: 'SIGKILL', encoding: 'utf8' },
  )
  if (res.status === 0) {
    console.log('MUTATION SURVIVED: articleWorkerCrash.test.ts passed without slots.size >= MAX_WORKERS')
    process.exit(0)
  }
  console.log('MUTATION CAUGHT: articleWorkerCrash.test.ts failed without slots.size >= MAX_WORKERS')
  process.exit(1)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
