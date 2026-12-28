import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()

describe('Finding 1 repro: useNewItemsProbe.test.ts must kill a cursor-only superseded mutant', () => {
  it('fails at least one test when nextProbeState ignores scope', () => {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'riverbed-22-probe-mutant-')))
    try {
      fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'))
      const src = fs.readFileSync(path.join(ROOT, 'src/app/_frontend/useNewItemsProbe.ts'), 'utf8')
      const target = 'const superseded = !sameQuestion(issuedFor, current)'
      expect(src).toContain(target)
      const mutated = src.replace(target, 'const superseded = issuedFor.cursor !== current.cursor')
      fs.writeFileSync(path.join(tmp, 'useNewItemsProbe.ts'), mutated)
      fs.copyFileSync(
        path.join(ROOT, 'src/app/_frontend/useNewItemsProbe.test.ts'),
        path.join(tmp, 'useNewItemsProbe.test.ts'),
      )
      fs.writeFileSync(
        path.join(tmp, 'vitest.config.mjs'),
        `import path from 'node:path'
export default {
  server: { fs: { allow: [${JSON.stringify(ROOT)}, ${JSON.stringify(tmp)}] } },
  resolve: { alias: [{ find: /^@\\//, replacement: path.resolve(${JSON.stringify(ROOT)}, 'src') + '/' }] },
  test: {
    include: [${JSON.stringify(path.join(tmp, 'useNewItemsProbe.test.ts'))}],
    environment: 'node',
    setupFiles: [path.resolve(${JSON.stringify(ROOT)}, 'vitest.setup.ts')],
  },
}
`,
      )

      let exitCode = 0
      try {
        execFileSync(
          'pnpm',
          ['exec', 'vitest', 'run', '--config', path.join(tmp, 'vitest.config.mjs'), '--root', ROOT],
          { cwd: ROOT, stdio: 'pipe' },
        )
      } catch (err) {
        exitCode = (err as { status?: number }).status ?? 1
      }

      expect(exitCode).not.toBe(0)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }, 30_000)
})
