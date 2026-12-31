# Pre-PR review: riverbed#100 Keep the content gate reading while its child runs (re-check)

**Branch:** `riverbed-100-icons` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, `Merge pull request #97 from nick-vogel/riverbed-96-staging-build`)
**Reviewed at:** HEAD `552f31ed32329787758aecded1ed13987c9c9b69` (`riverbed#100 pre-PR review 4 remediation record`), clean working tree (0 uncommitted files, 0 untracked files at review start)
**Delta under review:** Re-check of `docs/reviews/riverbed-100/pre-pr-review-4.md` (added at `b6c86ba0cf8bab803a9fc518479fea7109452ec0`, `riverbed#100 pre-PR review 4`); fix scope: `bb0c5192f8fcc6d0faad3ded0d3b22c39d6355ca` (`riverbed#100 pre-PR review 4 finding 1: the keep-alive fix for the content gate had no test`, 4 files changed) and `618ef6bd4442f29e8a801a0547150b04de9963e7` (`riverbed#100 pre-PR review 4 finding 2: three more gates blocked on a child between requests`, 5 files changed), followed by `552f31ed32329787758aecded1ed13987c9c9b69` (`docs/reviews/riverbed-100/pre-pr-review-4.md`, +23 / -0); 9 files total, +190 / -35 since `b6c86ba`
**Reviewed against:** `docs/reviews/riverbed-100/pre-pr-review-4.md` Findings 1 and 2, their remediation briefs, `Approach decisions`, `Differences from the briefs`, and closure table
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Fix-commit surface match | `git log --reverse --format='%H %s' b6c86ba..HEAD --grep "pre-PR review 4 finding"` compared against the `Remediation: 2026-12-30` table in `docs/reviews/riverbed-100/pre-pr-review-4.md` | Pass (exact match: two fix commits `bb0c5192f8fcc6d0faad3ded0d3b22c39d6355ca` and `618ef6bd4442f29e8a801a0547150b04de9963e7`, followed by remediation record `552f31ed32329787758aecded1ed13987c9c9b69`) |
| Preserved repros for Findings 1 and 2 | Executed `node docs/reviews/riverbed-100/repro/finding-1-keepalive-regression-test.mjs` and `node docs/reviews/riverbed-100/repro/finding-2-sibling-sync-spawn.mjs` | Pass (both exit 0: Repro 1 confirmed `spawnSync -> UND_ERR_SOCKET: other side closed`, `runToExit -> HTTP 200`, and keep-alive test in `scripts/lib/run-child.test.mjs`; Repro 2 confirmed both sibling failure patterns and 0 remaining sync spawns in `gate-reader-suite.mjs`, `gate-analytics.mjs`, and `gate-features.mjs`) |
| Regression-test red-before-green check | Executed the `run-child.test.mjs` keep-alive harness with `spawnSync` in place of `runToExit`, and ran `requestsAfterBlockingChild` against `git show 618ef6b^:<file>` vs HEAD across all `scripts/*.mjs` | Pass (`spawnSync` reproduced `UND_ERR_SOCKET: other side closed`; `requestsAfterBlockingChild` returned exactly `['scripts/gate-analytics.mjs', 'scripts/gate-features.mjs', 'scripts/gate-reader-suite.mjs']` at `618ef6b^` and `[]` at HEAD) |
| Parent vs HEAD regression checks | Extracted `git show bb0c519^:scripts/lib/run-child.mjs` into `mktemp -d` and diffed against HEAD; compared `repo-root.test.mjs` spawner detection at `bb0c519^` vs HEAD; compared `gate-analytics.mjs`'s vitest invocation and output parser between `spawnSync` (`618ef6b^`) and `runToExit` (HEAD); ran `node --check` on all 6 changed script files | Pass (`runChild` body is byte-identical to `bb0c519^`; `repo-root.test.mjs` detects the exact same 17 spawning scripts at HEAD as at `bb0c519^`, whereas the old detector would have dropped to 14; `gate-analytics.mjs` vitest parsing returned identical `{ status: 0, passed: 6, failed: 0, ok: true }` on both sides; all 6 scripts pass `node --check`) |
| Script unit test suite | `pnpm exec vitest run scripts/` | Pass (26 files, 481 tests, including `scripts/lib/run-child.test.mjs` 16/16, `scripts/lib/repo-root.test.mjs` 6/6, `scripts/lib/lane.test.mjs` 59/59, `scripts/lib/gate-suites.test.mjs` 29/29) |
| Typecheck & typed lint | `pnpm typecheck` (`tsc --noEmit`) and `pnpm lint` (`eslint .`) | Pass (both exit 0) |
| Live CI on HEAD | `gh run view 52886208308 --repo nick-vogel/riverbed --json jobs` on HEAD `552f31ed32329787758aecded1ed13987c9c9b69` | Pass (all 10 jobs green: `lint`, `typecheck`, `unit (1)`, `unit (2)`, `build`, `app`, `request (1..3)`, `checks`) |
| Live gate execution against local dev server / MongoDB | Not run locally | Per Phase 3, do not start local dev server or MongoDB infrastructure; CI run `52886208308` (`app` job) and the remediation record's lane runs cover live execution |

**Overall:** Both Confirmed MEDIUM findings from `docs/reviews/riverbed-100/pre-pr-review-4.md` are fully closed by `bb0c519` and `618ef6b`, with both preserved repros exiting 0 and both new regression guards verified red against the parent commits and green at HEAD. Parent-vs-HEAD checks confirm `runChild` is unchanged, `repo-root.test.mjs` preserves exact 17-script coverage after moving three scripts off `node:child_process`, `gate-analytics.mjs`'s vitest parser returns identical output, all 481 script unit tests pass, and live CI run `52886208308` on HEAD `552f31e` is green across all 10 jobs. No regressions were introduced. Ready to merge.

## Prior-review closure

- **Fully fixed (2 of 2):**
  - Finding 1 (MEDIUM, `scripts/gate-content-restore.mjs:77-88` -> `bb0c519`): closed. Extracted `runToExit` into `scripts/lib/run-child.mjs`, switched `scripts/gate-content-restore.mjs:174,221` onto it while preserving leg 2's direct `spawn` at line 228, updated `scripts/lib/repo-root.test.mjs` so `runToExit` calls remain covered by `runFromRepoRoot()` enforcement, and added 6 unit tests in `scripts/lib/run-child.test.mjs` covering idle keep-alive close survival, exit code and stream capture, inherited stdio, signal termination (`status: null`), `ENOENT`, and `ENOTDIR`.
  - Finding 2 (MEDIUM, `scripts/gate-reader-suite.mjs`, `scripts/gate-analytics.mjs`, `scripts/gate-features.mjs` -> `618ef6b`): closed. Replaced all remaining blocking `spawnSync` / `execSync` calls before HTTP requests in all three sibling scripts with `await runToExit(...)`, preserved `gate-features.mjs`'s `BASE_URL: BASE` env and non-zero exit failure, updated the stale `spawnSync` comment in `scripts/_fixture-cleanup.mjs:36`, and added a source-scan guard in `scripts/lib/run-child.test.mjs` that failed on exactly those three files at `618ef6b^` and passes at HEAD.
- **Partially fixed (0 of 2):** None.
- **Untouched (0 of 2):** None.

## Approach decisions

- `src/lib/lucideIcon.ts` indexes `dynamicIconImports` once at module load into a `Map<string, keyof typeof dynamicIconImports>` keyed by `pascalCase(candidate)` while keeping the first matching key per display name, so `resolveLucideIcon` resolves in O(1) without scanning 1,914 regexes per call and preserves Lucide's canonical kebab key for digit-alias pairs (`ArrowDown01` -> `arrow-down-0-1`). (Carried forward from `pre-pr-review-1.md` and `pre-pr-review-2.md`.)
- Gate scripts that run child processes between HTTP `fetch()` calls share one async `runToExit(command, args, options)` helper exported from `scripts/lib/run-child.mjs` (nearest in-repo precedent for child-spawning helpers, alongside `runChild`), verified by a deterministic keep-alive socket-close unit test in `scripts/lib/run-child.test.mjs`, and recognized by `scripts/lib/repo-root.test.mjs` so `runFromRepoRoot()` enforcement still covers every caller. (Carried forward from `pre-pr-review-4.md`; implemented in `bb0c519` and `618ef6b`.)
- The blocking-child-before-request script scan sits beside the `runToExit` tests in `scripts/lib/run-child.test.mjs` and reads `scripts/*.mjs` source text in file order, matching the `scripts/lib/repo-root.test.mjs` pattern (with its static-order limitation documented in-file). (Carried forward from `pre-pr-review-4.md` remediation.)

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `scripts/lib/run-child.mjs:1-43` (`runChild` unchanged check) - cleared by `diff -u` against `bb0c519^`: only the 3-line file header comment changed to name `runChild` specifically; `runChild`'s implementation and all 5 existing `runChild` tests in `scripts/lib/run-child.test.mjs` are untouched.
- `scripts/lib/run-child.mjs:47-68` (omitting `try`/`catch` around `spawn` inside `new Promise` in `runToExit`) - cleared: a synchronous throw inside a `Promise` executor automatically rejects the returned promise, and the `ENOTDIR` test in `scripts/lib/run-child.test.mjs:165-170` proves it rejects with `{ code: 'ENOTDIR' }`.
- `scripts/gate-reader-suite.mjs:326,344,383` (spawn failure now rejects instead of returning `status: null`) - cleared: the suite invokes `'node'` (the runtime already executing the suite), so missing or crashing member scripts still start `node` and resolve with a non-zero `status` identically to `spawnSync`; only an unstartable `node` binary or vanished `cwd` rejects, which still fails the run loudly.
- `scripts/gate-analytics.mjs:332-333` (`runToExit` with `stdio: ['ignore', 'pipe', 'pipe']` vs `spawnSync` with `stdio: 'pipe'`) - cleared by direct side-by-side execution on `src/lib/op.test.ts`: both return `{ status: 0, passed: 6, failed: 0, ok: true }`.
- `scripts/gate-features.mjs:64-71` (replacing `execSync` shell command with `runToExit` + explicit exit check) - cleared: `env: { ...process.env, BASE_URL: BASE }` and `stdio: 'inherit'` match the prior behavior without spawning a shell, and `seed.status !== 0` exits 1 on both non-zero exit codes and signal termination (`status: null`).
- `scripts/lib/repo-root.test.mjs:39,69` (removing `node:child_process` from three gates while keeping `runFromRepoRoot()` coverage) - cleared by comparing `bb0c519^` vs HEAD: the updated detector matches the exact same 17 spawning scripts at HEAD as the prior detector matched at `bb0c519^`, without pulling in `scripts/dev.mjs` or `scripts/with-env.mjs` (which call `runChild`, not `runToExit`).
- `scripts/_fixture-cleanup.mjs:36` (extra file touched in `618ef6b` outside Brief 2) - cleared: updates a stale comment that explicitly said `gate-reader-suite.mjs` spawns each member with `spawnSync`, preventing comment drift.
- `scripts/lib/run-child.test.mjs:173-203` (source-scan test for blocking children before HTTP requests) - cleared as an ongoing codebase invariant guard (same precedent as `scripts/lib/repo-root.test.mjs`), not a removal test: it actively guards all current and future `scripts/*.mjs` files against re-introducing sync child execution before a request.

## Minor / nits

None.

## Test quality

Fix commits `bb0c519` and `618ef6b` add 11 tests in `scripts/lib/run-child.test.mjs` (bringing it from 5 to 16 tests) and 1 detector spelling case in `scripts/lib/repo-root.test.mjs`. Both core guards were verified red against pre-fix behavior: replacing `runToExit` with `spawnSync` fails the keep-alive test with `UND_ERR_SOCKET: other side closed`, and running `requestsAfterBlockingChild` against `618ef6b^` fails on exactly `gate-analytics.mjs`, `gate-features.mjs`, and `gate-reader-suite.mjs`. No tautology shapes or removal tests found in the added tests.

## Before opening the PR

- **CI readiness:** Live CI run `52886208308` on HEAD `552f31ed32329787758aecded1ed13987c9c9b69` passed all 10 jobs (`lint`, `typecheck`, `unit (1)`, `unit (2)`, `build`, `app`, `request (1..3)`, and `checks`); local `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run scripts/` (26 files, 481 tests), and both preserved repros also pass.
- **Commit hygiene:** Working tree was clean at review start; commit this review doc (`docs/reviews/riverbed-100/pre-pr-review-5.md`) with subject `riverbed#100 pre-PR review 5` if keeping it on the branch (and confirm whether `docs/reviews/riverbed-100/repro/` should stay as part of the review trail or be removed before merge).
- **Likely reviewer asks:** None remaining from `pre-pr-review-4.md`.

## Verdict

**Ready to merge as-is.** Zero Confirmed defects (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW). Both Confirmed MEDIUM findings from `docs/reviews/riverbed-100/pre-pr-review-4.md` are fully closed in `bb0c519` and `618ef6b`, no regressions were introduced in `runChild`, `repo-root.test.mjs`, or the four gate scripts, and CI run `52886208308` on HEAD `552f31e` is green across all 10 jobs.
