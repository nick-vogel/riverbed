import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config.ts'

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: [
      'docs/reviews/riverbed-132/repro/out-of-order-patch-responses.repro.test.tsx',
      'docs/reviews/riverbed-132/repro/stale-empty-folder-name.repro.test.tsx',
      'docs/reviews/riverbed-132/repro/deleted-feed-list-read.repro.test.tsx',
    ],
  },
})
