import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config.ts'

export default defineConfig({
  ...base,
  resolve: {},
  test: {
    ...base.test,
    include: ['src/**/*.test.tsx', 'src/app/_frontend/useNewItemsProbe.test.ts'],
    globalSetup: [],
  },
})
