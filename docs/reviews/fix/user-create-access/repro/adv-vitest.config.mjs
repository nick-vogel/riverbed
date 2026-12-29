import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['docs/reviews/fix/user-create-access/repro/adv-*.repro.test.ts'],
  },
})
