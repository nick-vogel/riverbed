import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config.ts'

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['docs/reviews/riverbed-8/repro/interrupted-draft-retry.repro.test.tsx'],
    globalSetup: [],
  },
})
