// Typed lint for #71. A deliberately NARROW rule set: the four async-correctness
// rules `tsc --noEmit` cannot see, plus unused-variable detection. Every entry is
// `error`, so a local run and a CI run give one verdict.
//
// NOT `recommendedTypeChecked`. Across 300+ source files that produces hundreds of
// findings and becomes a suppression graveyard. Widening the set is a decision,
// not a drive-by: `scripts/lib/eslint-config.test.mjs` asserts the RESOLVED rule set
// for real file paths and fails on a rule added as readily as on one removed.
//
// `require-await` is excluded on purpose. A Payload hook signature requires an
// async function whether or not the body awaits, so the rule reports a signature
// requirement as a defect.
//
// Written in JavaScript so the setup carries no `jiti`. ESLint applies no type
// checking to its own config file, so a TypeScript config buys nothing.
import { defineConfig } from 'eslint/config'
import tseslint from 'typescript-eslint'

export default defineConfig([
  {
    // Global ignores (no other key in this object). The first three are
    // generated: a suppression written inside one does not survive the next
    // `pnpm generate:types`, `pnpm generate:importmap` or route-tree build.
    ignores: [
      'src/payload-types.ts',
      'src/importMap.js',
      'src/routeTree.gen.ts',
      '.output/',
      '.tanstack/',
      'node_modules/',
    ],
  },
  {
    // Scope: every TYPED file in the repo, and nothing else. The untyped `.mjs`
    // gate scripts under `scripts/` are out: their async failures surface loudly
    // in their own run, and linting them needs a second type program.
    files: [
      'src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}',
      'scripts/**/*.ts',
      'video/**/*.{ts,tsx}',
      'vite.config.ts',
      'vitest.config.ts',
      'vitest.setup.ts',
    ],
    extends: [tseslint.configs.base],
    languageOptions: {
      parserOptions: {
        // The same `tsconfig.json` `pnpm typecheck` reads. The compiler is not the
        // same: that runs TypeScript 7, and ESLint uses 5.7.3, so CI's lint job also
        // checks the code with 5.7.3. No `tsconfig.eslint.json`.
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: {
      // A suppression that no longer suppresses anything is itself a finding.
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      // `ignoreVoid: true` is the default and is restated because it is policy:
      // the existing `void` sites stay valid. A NEW `void` prefix carries a
      // same-line reason comment. The policy in full is the "Typed lint" entry
      // under Conventions in CLAUDE.md.
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: true }],
      // Default `checksVoidReturn`, so an async handler in a JSX attribute is
      // reported.
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      // The base rule has TypeScript false positives; the typed rule replaces it.
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },
])
