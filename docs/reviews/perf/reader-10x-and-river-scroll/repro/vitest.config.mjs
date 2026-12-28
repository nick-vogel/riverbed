import { defineConfig } from 'vitest/config'
import base from '../../../../../vitest.config.ts'

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['docs/reviews/perf/reader-10x-and-river-scroll/repro/*.repro.test.{ts,tsx}'],
  },
})
