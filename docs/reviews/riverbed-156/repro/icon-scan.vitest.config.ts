import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const INDEXED = 'displayName ? keyByDisplayName.get(displayName) : undefined'
const SCAN =
  '(Object.keys(dynamicIconImports) as (keyof typeof dynamicIconImports)[]).find((c) => pascalCase(c) === displayName)'

// Runs the real icon test against the lookup from before d980994, which scanned every key.
export default defineConfig({
  ...base,
  root,
  plugins: [
    {
      name: 'icon-scan',
      enforce: 'pre',
      transform(code, id) {
        if (!id.split('?')[0].endsWith('/src/lib/lucideIcon.ts')) return
        if (!code.includes(INDEXED)) throw new Error('the lookup has changed, so this repro changes nothing')
        return { code: code.replace(INDEXED, SCAN), map: null }
      },
    },
    ...(base.plugins ?? []),
  ],
  test: { ...base.test, include: ['src/lib/lucideIcon.test.ts'] },
})
