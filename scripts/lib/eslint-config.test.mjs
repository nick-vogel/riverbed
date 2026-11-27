import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { beforeAll, describe, expect, it } from 'vitest'

// WHY THIS FILE EXISTS.
//
// #71 adopts a type-aware lint with a deliberately narrow rule set: four
// async-correctness rules plus unused-variable detection, every one at `error`.
// The rule set is the whole value of the adoption, and it is two dozen lines of
// config that anyone can weaken in a one-line edit that CI would never notice:
// drop `no-floating-promises` and every check stays green while the class of
// defect the linter exists to catch walks back in. This file makes that edit a
// red build. It fails on NARROWING (a rule removed or demoted) and on WIDENING
// (`require-await` or a `recommendedTypeChecked` preset creeping in), so any
// change to the set is a deliberate edit here, with a reason.
//
// HOW IT LOOKS. It asks ESLint's Node API for the RESOLVED configuration of real
// file paths, and for whether real paths are ignored. It never reads
// `eslint.config.js` as text. `scripts/lib/tslib-workaround.test.mjs` records why:
// a detector that reads the raw file passes on a comment alone, which is the exact
// shape of a guard that guards nothing. Here there is no text to match at all; the
// only thing asserted is what the linter would DO to the file.
//
// WHAT THIS CANNOT OBSERVE. It proves what the config resolves to, not that the
// tree is clean. The finding count is a measurement, not an invariant, and it is
// asserted by `pnpm lint` itself once that step is in CI. Nor does it build the
// TypeScript program: resolving a config is cheap, and typed linting is not.

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

// One real path per scope decision in the spec. ESLint resolves a config for a
// path that does NOT exist just as happily as for one that does, so a renamed
// fixture would keep passing against a phantom; the first test below asserts
// each path is on disk.
const IN_SCOPE = {
  'a src .tsx file': 'src/app/_frontend/reader/ReaderShell.tsx',
  'a src .ts file': 'src/lib/mailer.ts',
  'a scripts/**/*.ts file': 'scripts/backfill-favicons.ts',
  'a video/** file': 'video/Walkthrough.tsx',
  'vite.config.ts': 'vite.config.ts',
  'vitest.config.ts': 'vitest.config.ts',
  'vitest.setup.ts': 'vitest.setup.ts',
  // No relaxed override for tests: a floating promise inside a test produces a
  // passing test that asserts nothing, which is worse than a failing one.
  'a test file': 'src/app/_frontend/readerFixtureAdapter.test.ts',
}

const GENERATED = ['src/payload-types.ts', 'src/importMap.js', 'src/routeTree.gen.ts']

const CORRECTNESS_RULES = [
  '@typescript-eslint/no-floating-promises',
  '@typescript-eslint/no-misused-promises',
  '@typescript-eslint/await-thenable',
]

/** @type {ESLint} */
let eslint
/** @type {Record<string, any>} */
const resolved = {}

beforeAll(async () => {
  eslint = new ESLint({ cwd: REPO_ROOT })
  for (const [label, rel] of Object.entries(IN_SCOPE)) {
    resolved[label] = await eslint.calculateConfigForFile(join(REPO_ROOT, rel))
  }
})

const ERROR = 2
const OFF = 0

// ESLint normalises severity to a number in the resolved config: 0 off, 1 warn,
// 2 error. A rule entry is `[severity, ...options]`.
const severityOfEntry = (entry) => (Array.isArray(entry) ? entry[0] : entry)
const severityOf = (config, rule) => severityOfEntry(config.rules?.[rule])
const optionsOf = (config, rule) => {
  const entry = config.rules?.[rule]
  return Array.isArray(entry) ? entry[1] : undefined
}
const enabledRules = (config) =>
  Object.entries(config.rules ?? {})
    .filter(([, entry]) => severityOfEntry(entry) !== OFF)
    .map(([name]) => name)
    .sort()

describe('the typed rule set resolves for every in-scope path', () => {
  for (const label of Object.keys(IN_SCOPE)) {
    describe(label, () => {
      it('exists on disk, so the assertions below are about a real file', () => {
        expect(existsSync(join(REPO_ROOT, IN_SCOPE[label]))).toBe(true)
      })

      it('is not ignored', async () => {
        expect(await eslint.isPathIgnored(join(REPO_ROOT, IN_SCOPE[label]))).toBe(false)
      })

      for (const rule of CORRECTNESS_RULES) {
        it(`resolves ${rule} to error`, () => {
          expect(
            severityOf(resolved[label], rule),
            `${rule} no longer resolves to \`error\` for ${IN_SCOPE[label]}. This is one of ` +
              'the four async-correctness rules that are the entire reason the linter exists ' +
              '(#71). Removing or demoting it is a deliberate decision; record it in the spec ' +
              'and update this test in the same change.',
          ).toBe(ERROR)
        })
      }

      it('resolves @typescript-eslint/no-unused-vars to error with the `^_` patterns', () => {
        expect(severityOf(resolved[label], '@typescript-eslint/no-unused-vars')).toBe(ERROR)
        expect(optionsOf(resolved[label], '@typescript-eslint/no-unused-vars')).toMatchObject({
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        })
      })

      it('turns the base no-unused-vars off, because the typed rule replaces it', () => {
        expect(severityOf(resolved[label], 'no-unused-vars')).toBe(OFF)
      })

      it('does NOT enable require-await, so a widening of the set is caught as a change', () => {
        // An async Payload hook with no `await` is a signature requirement, not a
        // defect. `require-await` reports it anyway, which is why the spec excludes
        // the rule. Both the base rule and the typed extension are checked, because
        // `recommendedTypeChecked` would bring the typed one in.
        for (const rule of ['require-await', '@typescript-eslint/require-await']) {
          const severity = severityOf(resolved[label], rule)
          expect(
            severity === undefined || severity === OFF,
            `${rule} resolves to severity ${severity} for ${IN_SCOPE[label]}. The set was ` +
              'widened. #71 excludes this rule on purpose; if a preset was added, that is the ' +
              'widening this test exists to catch.',
          ).toBe(true)
        }
      })

      it('enables nothing beyond the four typed rules, so a preset creeping in is a change', () => {
        expect(enabledRules(resolved[label])).toEqual([
          '@typescript-eslint/await-thenable',
          '@typescript-eslint/no-floating-promises',
          '@typescript-eslint/no-misused-promises',
          '@typescript-eslint/no-unused-vars',
        ])
      })
    })
  }
})

// The options and the parser wiring come from ONE config block, so they are
// stated once, on one representative path, rather than eight times.
describe('the single typed config block', () => {
  const config = () => resolved['a src .tsx file']

  it('keeps `ignoreVoid` on no-floating-promises, so the existing `void` sites stay valid', () => {
    const options = optionsOf(config(), '@typescript-eslint/no-floating-promises')
    expect(options?.ignoreVoid ?? true).toBe(true)
  })

  it('leaves `checksVoidReturn` at its default on no-misused-promises, so JSX attributes are checked', () => {
    const options = optionsOf(config(), '@typescript-eslint/no-misused-promises')
    expect(options?.checksVoidReturn ?? true).toBe(true)
  })

  it('resolves type information through projectService against the root tsconfig', () => {
    const parserOptions = config().languageOptions?.parserOptions
    expect(parserOptions?.projectService).toBe(true)
    expect(parserOptions?.project).toBeUndefined()
    expect(parserOptions?.tsconfigRootDir).toBe(REPO_ROOT)
  })

  it('reports unused disable directives as an error, so a demotion to warn is caught', () => {
    // ESLint normalises the severity in the resolved config: 'error' reads back
    // as 2, 'warn' as 1. `toBeTruthy()` accepted both, so a demotion passed.
    expect(config().linterOptions?.reportUnusedDisableDirectives).toBe(2)
  })
})

describe('generated files are ignored, because a suppression inside one dies on the next generate', () => {
  for (const rel of GENERATED) {
    it(`ignores ${rel}`, async () => {
      expect(await eslint.isPathIgnored(join(REPO_ROOT, rel))).toBe(true)
    })
  }

  for (const dir of ['.output', '.tanstack', 'node_modules']) {
    it(`ignores ${dir}/`, async () => {
      expect(await eslint.isPathIgnored(join(REPO_ROOT, dir, 'server', 'index.mjs'))).toBe(true)
    })
  }
})

describe('the untyped .mjs scripts are out of scope', () => {
  // They are gate scripts whose async failures surface loudly in their own run,
  // and bringing them in would mean a second type program for untyped JavaScript.
  // Out of scope means NO typed rule resolves for them, not that they are ignored.
  it('resolves no typed rule for a scripts/**/*.mjs path', async () => {
    const config = await eslint.calculateConfigForFile(join(REPO_ROOT, 'scripts', 'lane-info.mjs'))
    for (const rule of [...CORRECTNESS_RULES, '@typescript-eslint/no-unused-vars']) {
      expect(severityOf(config, rule), `${rule} resolves for an .mjs script`).toBeUndefined()
    }
    expect(config.languageOptions?.parserOptions?.projectService).toBeUndefined()
  })
})
