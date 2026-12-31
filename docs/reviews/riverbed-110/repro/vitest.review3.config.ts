import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config'

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['docs/reviews/riverbed-110/repro/counting-payload-rest.repro.test.ts'],
  },
})
