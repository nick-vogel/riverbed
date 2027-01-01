import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config.ts'

export default defineConfig({
  ...base,
  test: { ...base.test, include: ['docs/reviews/riverbed-145/repro/break-3.repro.test.tsx'], globalSetup: [] },
})
