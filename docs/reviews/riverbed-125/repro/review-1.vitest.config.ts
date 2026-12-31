import { defineConfig } from 'vitest/config'

import base from '../../../../vitest.config.ts'

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['docs/reviews/riverbed-125/repro/review-1.repro.test.tsx'],
    maxWorkers: 1,
  },
})
