import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['docs/reviews/riverbed-136/repro/review-1.repro.test.ts'],
  },
})
