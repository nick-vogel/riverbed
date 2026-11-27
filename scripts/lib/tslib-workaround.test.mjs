import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Comments stripped, so the PROSE about this workaround is never read as the
// workaround itself. `vite.config.ts` now carries about sixty lines explaining
// both halves, and every string these assertions look for appears inside that
// prose. A detector that reads the raw file passes on the comment alone, which is
// the exact shape of a guard that guards nothing. Same helper the lane scans use.
import { codeOf } from './source-scan.mjs'

// WHY THIS FILE EXISTS.
//
// The #77 spec, story 3 and Seam 1, says a workaround proven still necessary gets
// an assertion that fails when someone removes it. The tslib workaround is two
// config-shaped lines and a package.json entry, which is the exact shape Seam 1
// describes, and it had no guard.
//
// #84 deleted all three on 2026-09-13, reasoning that the two vite.config.ts
// halves cancelled each other out. They do not. On the merged tree the built
// server returned 500 on EVERY request, and finding that out cost four full
// production builds on 2026-09-14. Nothing cheaper noticed, because `vite build`
// EXITS 0 in both failing cases and `tsc` and the unit suite never look at
// `.output` at all. The end-to-end witness is `node scripts/gate-production-boot.mjs`,
// which boots `.output/server/index.mjs` and issues real requests; it takes a
// multi-minute production build to run. These assertions are the fast signal, and
// the only one that runs in CI.
//
// THE MECHANISM, measured on 2026-09-14 on payload 4.0.0-canary.27, nitro
// 3.0.260610-beta, vite 8. Two tslib majors are installed. tslib 2.8.1 is this
// app's own direct dependency. tslib 1.14.1 arrives only through tsyringe 4.10.0,
// which arrives only through @peculiar/x509 1.14.3, a WebAuthn dependency on the
// @better-auth/passkey path. 1.14.1 ships NO `tslib.es6.mjs`, and its `exports`
// map sends the `default` condition to `tslib.js`, the UMD build.
//
// WHAT THIS CANNOT OBSERVE. These are source-text assertions, not a build. They
// prove the two lines are still written; they cannot prove the resulting `.output`
// boots. `scripts/gate-production-boot.mjs` is the covering step.

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

const viteConfig = codeOf(readFileSync(join(REPO_ROOT, 'vite.config.ts'), 'utf8'))
const packageJson = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))

const WHY_BOTH =
  'The two vite.config.ts halves are NOT redundant and NOT a pair that cancels out. ' +
  'The alias governs BUNDLED bare specifiers; traceDeps governs an EXTERNALIZED subpath ' +
  'import that no alias can reach. Removing either one breaks a DIFFERENT path, and ' +
  '`vite build` exits 0 either way, so the build result carries no information. ' +
  'Prove any change here with `node scripts/gate-production-boot.mjs`, which must print ' +
  '"all assertions passed" both plain and with --s3.'

describe('the tslib workaround survives, because both halves are load-bearing', () => {
  // ANTI-VACUITY FLOOR. If `codeOf` ever stops stripping comments, every assertion
  // below starts matching this file's own explanatory prose in `vite.config.ts` and
  // passes forever, including on a tree where the workaround has been deleted. The
  // phrase is written ONLY in those comments, never in code.
  it('reads code and not comments', () => {
    expect(
      viteConfig.includes('LOAD-BEARING'),
      'codeOf() has stopped stripping comments from vite.config.ts, so every assertion ' +
        'in this file would now match the prose that explains the workaround rather than ' +
        'the workaround itself, and would pass on a tree where both halves were deleted.',
    ).toBe(false)
    // And the code really is still in hand after stripping.
    expect(viteConfig).toContain('nitro(')
  })

  it('keeps `traceDeps` on the nitro() call, for the EXTERNALIZED import', () => {
    expect(
      /nitro\(\s*\{[^}]*traceDeps:\s*\[\s*'tslib\*'\s*\]/.test(viteConfig),
      "vite.config.ts no longer passes `traceDeps: ['tslib*']` to nitro().\n\n" +
        'WHAT BREAKS: @better-auth/passkey is EXTERNALIZED rather than bundled, and it ' +
        'imports the tslib SUBPATH `tslib/modules/index.js`, which is where tslib\'s ' +
        '`exports` map sends the node import condition. `traceDeps` is what makes Nitro ' +
        'full-trace tslib so that file is copied into .output/server/node_modules. ' +
        'Without it the built server answers its FIRST REQUEST with ERR_MODULE_NOT_FOUND ' +
        'on `tslib/modules/index.js`. Measured RED on 2026-09-14.\n\n' +
        WHY_BOTH,
    ).toBe(true)
  })

  it('keeps the bare `tslib` resolve.alias, for the BUNDLED specifier', () => {
    expect(
      /find:\s*\/\^tslib\$\//.test(viteConfig) && viteConfig.includes("'tslib.es6.mjs'"),
      'vite.config.ts no longer aliases the bare `tslib` specifier to tslib.es6.mjs.\n\n' +
        'WHAT BREAKS: two tslib majors are installed. tslib 1.14.1 arrives through ' +
        'tsyringe 4.10.0 through @peculiar/x509 1.14.3 on the @better-auth/passkey path, ' +
        'it ships NO tslib.es6.mjs, and its `exports` `default` condition is the UMD ' +
        'build `tslib.js`. This alias unifies every BUNDLED bare `tslib` specifier onto ' +
        "2.8.1's ESM file so that UMD branch is never taken. Without it the built server " +
        "dies on its first request with TypeError: Cannot destructure property " +
        "'__extends' of '__toESM(...).default' as it is undefined. Measured RED on " +
        '2026-09-14.\n\n' +
        WHY_BOTH,
    ).toBe(true)
  })

  it('keeps tslib as a DIRECT dependency, which the alias path depends on', () => {
    expect(
      packageJson.dependencies?.tslib,
      'package.json no longer declares tslib in `dependencies`.\n\n' +
        'WHAT BREAKS: the resolve.alias replacement in vite.config.ts is an absolute path ' +
        'into `node_modules/tslib` at the project ROOT, and pnpm puts a package there only ' +
        'while it is a DIRECT dependency. tslib LOOKS unimported, because nothing under ' +
        'src/ imports it, which is exactly why it invites a standalone cleanup; that ' +
        'cleanup breaks the alias and the built server dies on its first request with the ' +
        "`__extends` TypeError. This entry and the alias change together or not at all.\n\n" +
        WHY_BOTH,
    ).toBeTruthy()
  })
})
