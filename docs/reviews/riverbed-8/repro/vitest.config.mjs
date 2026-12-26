import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

export default {
  resolve: {
    alias: [{ find: /^@\//, replacement: path.resolve(repo, 'src') + '/' }],
  },
  test: {
    include: ['docs/reviews/riverbed-8/repro/*.test.tsx'],
    environment: 'node',
    environmentOptions: { jsdom: { url: 'http://localhost' } },
    setupFiles: ['./vitest.setup.ts'],
  },
}
