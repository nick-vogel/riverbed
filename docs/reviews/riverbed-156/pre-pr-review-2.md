# Pre-PR review: riverbed#156 Give unit tests more time on a busy Mac (re-check)

**Branch:** `riverbed-156-test-timeout` vs `origin/main` (merge-base `e05ebb2`, `Merge pull request #152 from nick-vogel/riverbed-151-waitlist-history`)
**Reviewed at:** HEAD `ffde6301b2665aec0c233f3e1d398d46d9b44323` (`riverbed#156 pre-PR review 1: record the fix`), clean working tree (0 uncommitted files, 0 untracked files before this re-check), 5 files total, +247 / −0
**Delta under review:** a re-check of `docs/reviews/riverbed-156/pre-pr-review-1.md`. The scope is its one fix commit, `b8b72c2` (`riverbed#156 pre-PR review 1 finding 1: a slow icon lookup passed on a Mac with the longer test limit`), 1 file, +14 / −0. The closure table in that doc names the same commit.
**Reviewed against:** `nick-vogel/riverbed#156` and `docs/reviews/riverbed-156/pre-pr-review-1.md`
**Date:** 2027-01-01
**Reviewer:** Claude (Opus 5.6), one reader with no finder agents, as the re-check procedure sets

## What was verified and how

Every run was on Nick's Mac with other sessions working. The one-minute load average read 18 before the first runs and 25 after them.

"Slow lookup" is the lookup from before `d980994`, put back by `docs/reviews/riverbed-156/repro/icon-scan.vitest.config.ts`.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1: slow lookup, developer's limit (20 s) | `env -u CI pnpm exec vitest run --config docs/reviews/riverbed-156/repro/icon-scan.vitest.config.ts` (1 run) | Closed: 1 failed, 15 passed. `AssertionError: expected 3879.381 to be less than 1500`, and no time limit error |
| Finding 1: slow lookup, CI limit (5 s) | The same command with `CI=true` (1 run) | The new test fails on its own assertion (`expected 3724.003 to be less than 1500`). The test that draws every name also fails, with `Test timed out in 5000ms`, as it did before the fix |
| The new test does not need the tests before it | The same file with `-t 'without a search'`, `CI` unset, 1 run on each lookup | Passes on the current lookup. Fails on the slow lookup with `expected 3374.44 to be less than 1500` |
| Current lookup, developer's limit | `env -u CI pnpm exec vitest run src/lib/lucideIcon.test.ts` (2 runs, at the same time as the two runs above) | 16 of 16 passed in both |
| Current lookup, CI limit | The same file with `CI=true` (1 run) | 16 of 16 passed. The new test took 168 ms by the clock, all three passes included |
| Regression | `git show --numstat b8b72c2`, then the file's 15 older tests on HEAD | None. The commit adds 14 lines to one test file and removes none, and no product code changed. All 15 older tests pass. The parent was not run separately, because nothing it held was changed |
| Typecheck | `pnpm exec tsc --noEmit` | Passed |
| Lint | `pnpm exec eslint src/lib/lucideIcon.test.ts vitest.config.ts` | Passed. Only these two files were linted |
| Full unit suite | Not run again. Review 1 ran it at `d320e5c`, and the only test or code change since is the 14 lines above | Not run at this HEAD |
| CI run | Not run: the branch has no PR yet | Not run |

**Overall:** Finding 1 is closed. A slow icon lookup now fails the test on a developer's machine, on its own check and not on a time limit. The fix broke nothing.

## Prior-review closure

| Finding | State |
| --- | --- |
| 1 (MEDIUM), the icon lookup test caught a slow lookup only through the 5 s limit | Fully fixed by `b8b72c2`, in code. The fix matches the recommended one: the first pass is not timed, two passes are, and the test keeps its own 60 s limit |
| 2 (LOW), two extraction tests accept any failure | Open. Deferred on purpose in review 1's remediation notes, so it was not re-checked here |

## Approach decisions

- Carried forward from review 1 with no change: a test that guards how much work the code does asserts processor time with `cpuMs` and `ONE_PASS_MS`, and never leans on the test time limit.
- Carried forward from review 1 with no change: 20 s on a developer's machine, 5 s in CI, chosen on `process.env.CI`.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- The new test fails in CI for the wrong reason: it does not. With `CI=true` and the slow lookup it fails on its assertion, because its own 60 s limit replaces the 5 s one.
- The new test passes only because earlier tests loaded the icon files: it does not. It passes alone, where its own untimed first pass loads them.

## Test quality

The fix adds 1 test. It was seen to fail on the slow lookup (3 runs: 2 of the whole file, 1 alone) and to pass on the current one (4 runs: 3 of the whole file, 1 alone).

## Before opening the PR

- **CI readiness:** typecheck passes, and lint passes on the two changed files. CI runs the full suite on the PR.
- **Commit hygiene:** commit this doc.
- **Likely reviewer asks:** the issue's fourth point, "No test relies on the 5 s limit to catch a bug". Finding 2 is the part of it that stays open.

## Verdict

**Ready to open the PR, with one follow-up.** 0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW in this re-check. The gate from review 1, Finding 1, is closed. Finding 2 (LOW) stays open as review 1 allowed.
