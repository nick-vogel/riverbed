import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config.ts'

// READER_SOURCE=<file> runs the repros against that copy of reader.tsx, such as the base's.
const source = process.env.READER_SOURCE

export default defineConfig({
  ...base,
  plugins: [
    ...(base.plugins ?? []),
    {
      name: 'reader-source',
      enforce: 'pre',
      load: (id: string) => (source && id.endsWith('/src/app/_frontend/reader.tsx') ? readFileSync(source, 'utf8') : null),
    },
  ],
  test: {
    ...base.test,
    include: [process.env.REPRO_FILE ?? 'docs/reviews/riverbed-148/repro/review-4.repro.test.tsx'],
  },
})
