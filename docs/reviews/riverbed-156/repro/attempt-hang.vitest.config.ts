import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const PENDING = 'return new Promise(() => {})'
const FAILURES = [
  ["if ('error' in fetched) return pageFailure(fetched, false)", `if ('error' in fetched) ${PENDING}`],
  ["if (parsed.status !== 'ok') return parsed", `if (parsed.status !== 'ok') ${PENDING}`],
]

// Runs the real extraction tests against an attempt that never answers when it fails.
export default defineConfig({
  ...base,
  root,
  plugins: [
    {
      name: 'attempt-hang',
      enforce: 'pre',
      transform(code, id) {
        if (!id.split('?')[0].endsWith('/src/lib/boundedExtraction.ts')) return
        for (const [now, hangs] of FAILURES) {
          if (!code.includes(now)) throw new Error('the attempt has changed, so this repro changes nothing')
          code = code.replace(now, hangs)
        }
        return { code, map: null }
      },
    },
    ...(base.plugins ?? []),
  ],
  test: { ...base.test, include: ['src/lib/boundedExtraction.test.ts'] },
})
