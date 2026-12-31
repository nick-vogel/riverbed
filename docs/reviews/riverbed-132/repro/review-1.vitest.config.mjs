import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config.ts'

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['docs/reviews/riverbed-132/repro/out-of-order-move.repro.test.tsx'],
    globalSetup: [],
  },
})
