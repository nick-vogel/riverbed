import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

export default defineConfig({
  root,
  resolve: { alias: [{ find: /^@\//, replacement: path.join(root, 'src') + '/' }] },
  test: { include: ['docs/reviews/riverbed-157/repro/*.repro.test.ts'], environment: 'node' },
})
