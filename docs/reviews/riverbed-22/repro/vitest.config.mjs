import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config.ts'

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['docs/reviews/riverbed-22/repro/*.repro.test.{ts,tsx}'],
    globalSetup: [],
  },
})
