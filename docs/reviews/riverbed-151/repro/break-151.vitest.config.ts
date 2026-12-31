import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

export default defineConfig({
  ...base,
  resolve: {
    alias: [
      { find: '@payload-config', replacement: path.resolve(root, 'src/payload.config.ts') },
      { find: /^@\//, replacement: path.resolve(root, 'src') + '/' },
    ],
  },
  test: {
    ...base.test,
    include: ['docs/reviews/riverbed-151/repro/break-151.repro.test.ts'],
    testTimeout: 60000,
    hookTimeout: 60000,
  },
})
