import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

import { workerSource } from './scripts/lib/worker-source-plugin'

const here = path.dirname(fileURLToPath(import.meta.url))

// A review keeps the tests that proved its findings in `docs/reviews/<branch>/repro/`. Some of
// them fail on purpose and the rest describe old code, so a full run leaves them all out. They
// are collected when the command names one: `pnpm test docs/reviews/<branch>/repro/a.test.ts`.
// The value of an option, such as a config or an output file that lies there, does not count.
// Vitest also takes `--output-file` and `--outputFile.json`.
const TAKES_A_VALUE =
  /^(?:-[crt]|--(?:config|root|dir|project|test-?name-?pattern|exclude|output-?file(?:\.[\w-]+)?|reporter|setup-?files|attachments-?dir|diff|merge-?reports))$/i
const namesARepro = process.argv.some(
  (arg, i, argv) => /^(?!-)(?:.*\/)?docs\/reviews\/.+\/repro(?:\/|$)/.test(arg) && !TAKES_A_VALUE.test(argv[i - 1] ?? ''),
)

export default defineConfig({
  // Restated from `vite.config.ts` for the same reason as the alias below.
  plugins: [workerSource()],
  // ⚠ NOT INHERITED FROM `vite.config.ts`. When a `vitest.config.*` exists,
  // vitest loads it INSTEAD of the vite config rather than merging the two, so
  // the project's `@/` → `src/` alias is absent here unless it is restated. Any
  // test that reaches a runtime `@/` import fails without it: the render tests
  // through `ReaderShell.tsx`, and `useNewItemsProbe.test.ts` through
  // `@/lib/asVoidHandler`.
  //
  // ⚠ THE SAME MAPPING IS NOW DECLARED IN THREE PLACES: here, `vite.config.ts`
  // for the build, and `tsconfig.json`'s `paths` for the type checker. They must
  // agree. Changing one without the others makes a module resolve for the build
  // and not for the tests, or the reverse.
  resolve: {
    alias: [{ find: /^@\//, replacement: path.resolve(here, 'src') + '/' }],
  },
  test: {
    // `video/` is included alongside `src/` because the Remotion composition
    // has no other automated gate: tsc type-checks it without ever evaluating
    // it, and nothing bundles it outside `pnpm video:render`. Its test asserts
    // the capture frame renders the article body exactly once.
    // ⚠ `.test.tsx` IS INCLUDED, and it was not until the phase-1 review.
    // AC 1's manifest exclusion rule was widened to `*.test.ts` AND `*.test.tsx`
    // in anticipation of a component test, while this pattern still matched only
    // `.ts`. The two together were a trap: a `reader/ReaderRow.test.tsx` would be
    // excluded from the manifest as a test — correctly — and never collected by
    // vitest, so the file count would look healthy over a test that has never
    // executed once. The jsdom environment this same work added is what makes
    // such a file writable at all.
    // `scripts/**/*.test.mjs` is included for the same reason `video/` is: nothing
    // else executes that code. tsc does not look at `.mjs`, the gates are run by
    // hand, and `scripts/lib/mongo-url.mjs` decides which database ~90 destructive
    // scripts target. A wrong answer there deletes the wrong rows and exits 0, so
    // it is the last place in this repo that should have been untested, and it was.
    include: [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'video/**/*.test.ts',
      'scripts/**/*.test.mjs',
      ...(namesARepro ? ['docs/reviews/**/repro/**/*.test.{ts,tsx,mjs}'] : []),
    ],
    environment: 'node',
    // Applied only to files that opt into jsdom with a `@vitest-environment`
    // docblock; every other file stays on the fast node environment above.
    //
    // ⚠ THE URL IS REQUIRED, NOT COSMETIC. jsdom defaults to `about:blank`,
    // which is an OPAQUE origin, and an opaque origin has NO `localStorage` —
    // `window.localStorage` is `undefined` there rather than empty. Without
    // this, a test of anything storage-backed fails in its `beforeEach` and
    // reads as "the module under test is broken" when the module has not been
    // reached yet. Found exactly that way by
    // `src/app/_frontend/readerFixtureAdapter.test.ts`, the first test in this
    // repo to need a DOM.
    environmentOptions: { jsdom: { url: 'http://localhost' } },
    // One guarded fix-up for jsdom's localStorage; see the file's own note. It
    // is a no-op in the node environment.
    setupFiles: ['./vitest.setup.ts'],
    // Two on a developer's machine, where several sessions run the suite at once
    // (riverbed#1). CI has a runner to itself, and a public repository's hosted
    // Linux runner has four cores, so there it uses all of them. GitHub sets
    // `CI=true` on every run.
    maxWorkers: process.env.CI ? 4 : 2,
    // For the same reason a test gets longer there before it counts as hung. At the
    // default 5 s, tests that pass alone failed whenever other sessions kept the machine
    // busy, and each false failure cost another run (riverbed#156). CI keeps the default.
    testTimeout: process.env.CI ? 5_000 : 20_000,
  },
})
