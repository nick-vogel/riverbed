# Pre-PR review: riverbed#156 Give unit tests more time on a busy Mac

**Branch:** `riverbed-156-test-timeout` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`, `Merge pull request #152 from nick-vogel/riverbed-151-waitlist-history`)
**Reviewed at:** HEAD `d320e5c5d89fbd41ad5ef7174c6d5698b81c6fc1` (`riverbed#156 Give unit tests more time on a busy Mac`), clean working tree (0 uncommitted files, 0 untracked files before this review), 1 file total, +4 / −0
**Reviewed against:** `nick-vogel/riverbed#156`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, the global rules, and `docs/reviews/riverbed-100/pre-pr-review-1.md` for the icon test. This is the first review of this branch.
**Date:** 2027-01-01
**Reviewer:** Claude (Opus 5.6), one reviewer with no finder agents, because the surface is one 4-line change, + verify pass

## What was verified and how

Every run was on Nick's Mac with other sessions working. The load average read between 35 and 78 at the points it was printed.

| Check | Method | Result |
| --- | --- | --- |
| Full unit suite | `env -u CI pnpm exec vitest run` | Passed: 192 files, 2,969 tests, 204 s (1 run) |
| Typecheck | `pnpm exec tsc --noEmit` | Passed |
| Lint | `pnpm exec eslint vitest.config.ts` | Passed. Only the changed file was linted, not the whole tree |
| A test that never ends still fails on a Mac | Scratch test on this config, `CI` unset | Held: `Test timed out in 20000ms` |
| A slow test gets more time on a Mac | Scratch test that ends after 8 s, `CI` unset | Held: passed |
| CI keeps 5 s | The same two scratch tests with `CI=true` | Held: both failed with `Test timed out in 5000ms`. Vitest 4.1.10 itself defaults to 5,000 ms outside browser mode |
| How CI starts the suite | Read `.github/workflows/ci.yml:148` | One call, `pnpm exec vitest run --shard=...`, which reads this config. It passes no time limit |
| No test relies on the 5 s limit (issue, fourth point) | Read the tests that name a hang or a time limit, the tests with a 5 s to 20 s timer behind them, the tests with very large inputs, and past reviews that used a timeout as proof. Then ran the doubtful ones against broken code | **Does not hold: Findings 1 and 2** |
| The warning in `boundedExtraction.test.ts:342-348` about a `testTimeout` entry | Ran the file at 20 s with the caller's signal dropped | Held: fails on its own assertion (`expected 1001 to be less than 300`) |
| The time budget of an extraction | Ran the same file at 20 s with the `Promise.race` removed | Held: 10 tests fail |
| Recommended fixes | Ran each on the current code and on the broken code | Each passes on the current code and fails on its own assertion on the broken code |
| New tests (Phase 4.5) | The branch adds no tests | Skipped |
| CI run | Not run: the branch has no PR yet | Not run |

**Overall:** The setting does what it says. A Mac gets 20 s, CI keeps 5 s, and a test that never ends still fails. The issue's fourth expected point does not hold yet: one test caught a slow icon lookup only through the 5 s limit, and now passes on a Mac with that slow lookup back. Fix Finding 1 before the PR. Finding 2 is the same gap, smaller, and fits the same change.

## Approach decisions

- A test that guards how much work the code does asserts processor time with `cpuMs` and `ONE_PASS_MS` from `src/lib/__fixtures__/cpuTime.ts`. Precedent: `src/lib/textDecode.test.ts:91-99`. It never leans on the test time limit, and it does not use the clock, which a busy machine moves.
- The limits stay 20 s on a developer's machine and 5 s in CI, chosen on `process.env.CI` as `maxWorkers` is.

## Confirmed Issues

### 1. The icon lookup test catches a slow lookup only through the 5 s limit, so it now passes on a Mac with the slow lookup back — MEDIUM

- **Location:** `src/lib/lucideIcon.test.ts:45-53`, exposed by `vitest.config.ts:70`
- **Attribution:** Pre-existing, exposed. The test has had no check on cost since `d980994` (`riverbed#100 pre-PR review 1 finding 1: every icon lookup scanned all 1,914 icon keys`), which is an ancestor of the merge-base. This branch raises the only limit that stood in for one.
- **Real-world trigger:** Someone edits `resolveLucideIcon` and brings back a search through every key on each call. Their local run passes. CI still has the 5 s limit, so it can still fail there. No reader sees a wrong result. It is MEDIUM because the issue lists "No test relies on the 5 s limit to catch a bug" as expected, and this test does.

**Evidence**: `docs/reviews/riverbed-100/pre-pr-review-1.md`, in its remediation notes:

> **No new test:** the 5,730-export test is the one that failed in CI, so it is the failing test. The 1,500 ms limit was a flag on the command and is not in the repo.

The test asserts only what each icon looks like:

```ts
for (const name of names) if ((await drawn(name)) !== markup(components[name])) wrong.push(name)
expect(wrong).toEqual([])
```

**Failure mode**: with the lookup from before `d980994` put back, the file passes 15 of 15 at this branch's limit. At the old limit, `draws every name the library exports as the library draws it` fails with `Test timed out in 5000ms`.

**Recommended fix**: add a check on processor time. This is the version that was run:

```diff
--- a/src/lib/lucideIcon.test.ts
+++ b/src/lib/lucideIcon.test.ts
@@
+import { cpuMs, ONE_PASS_MS } from './__fixtures__/cpuTime'
 import { resolveLucideIcon } from './lucideIcon'
@@
     expect(wrong).toEqual([])
   })
+
+  it('is found without a search through the whole library', async () => {
+    const findAll = async () => {
+      for (const name of Object.keys(components)) await resolveLucideIcon(name)
+    }
+    await findAll()
+    const ms = await cpuMs(async () => {
+      await findAll()
+      await findAll()
+    })
+    expect(ms).toBeLessThan(ONE_PASS_MS)
+  }, 60_000)
 })
```

Measured: 72 and 74 ms on the current lookup (2 runs), 3,133 and 3,272 ms on the old one (2 runs), against a limit of 1,500 ms.

**Remediation brief**
- **Design intent:** `resolveLucideIcon` runs on the server for each icon an editor picked. It finds the library's key through `keyByDisplayName`, a map built once when the module loads, so one lookup costs the same however many icons the library has. The test must fail when a lookup searches all the keys again, at any test time limit.
- **Full surface:** `src/lib/lucideIcon.test.ts` only (one import, one test). `src/lib/lucideIcon.ts` and `vitest.config.ts` stay as they are.
- **Must preserve:** all 15 current tests in the file, including the one that draws every name. Keep the first, untimed `findAll()`: a first pass also loads about 1,900 icon files and took 507 to 589 ms of processor time here (3 runs), which a slower CI machine could stretch towards the limit. Keep two timed passes: one pass of the old lookup took 1,829 to 2,073 ms once the files were loaded (3 passes), which is close to the limit. Keep the test's own `60_000`, as `src/lib/textDecode.test.ts:99` has it, so that slow code fails on the assertion and not on the test limit, in CI as well.
- **Do not touch:** the 20 s limit, and the 5 s limit in CI. See "Reviewed and Dismissed".
- **Proof:** `env -u CI pnpm exec vitest run --config docs/reviews/riverbed-156/repro/icon-scan.vitest.config.ts`. It runs the real test file against the old lookup. Today it passes, which is the defect. After the fix it must fail, with an `AssertionError` from the new test and not with `Test timed out`. Then `env -u CI pnpm exec vitest run src/lib/lucideIcon.test.ts` must pass 16 of 16.

### 2. Two extraction tests accept any failure, so an attempt that never answers now passes them on a Mac — LOW

- **Location:** `src/lib/boundedExtraction.test.ts:80` and `src/lib/boundedExtraction.test.ts:95`, exposed by `vitest.config.ts:70`
- **Attribution:** Pre-existing, exposed. Neither file is in this branch's diff. Both tests use the real 5 s extraction budget, which used to end level with the test limit and now ends 15 s before it.
- **Real-world trigger:** Someone changes `attempt` so that a failure is never returned. LOW, because nine other tests in the same file still fail at 20 s on that change, so the file as a whole stays red.

**Evidence**

```ts
expect(result.status).toBe('failed')
```

**Failure mode**: when a failed attempt never answers, the 5 s budget answers `{ status: 'failed', reason: 'extraction timed out' }`, and both tests accept it. They pass at 20 s. At the old limit both fail with `Test timed out in 5000ms`.

**Recommended fix**: name the reason, as the HTTP error test between them does.

```diff
--- a/src/lib/boundedExtraction.test.ts
+++ b/src/lib/boundedExtraction.test.ts
@@ reports failure rather than throwing when the fetch rejects
     expect(result.status).toBe('failed')
+    if (result.status === 'failed') expect(result.reason).toContain('socket hang up')
   })
@@ reports failure rather than throwing when Readability finds no article
     expect(result.status).toBe('failed')
+    if (result.status === 'failed') expect(result.reason).toContain('extraction produced no article')
   })
```

**Remediation brief**
- **Design intent:** `extractArticleBounded` never throws. It answers with the attempt's own failure, or with `extraction timed out` when the budget ends first. These two tests are about the first kind, so they must tell it from the second.
- **Full surface:** `src/lib/boundedExtraction.test.ts:80` and `:95`. The same bare check at lines 68, 130, 236, 271, 302, 330, 378, 417 and 466 belongs to tests about the budget or a cancelled attempt, which set a short budget of their own. Leave those.
- **Must preserve:** the `status` checks, and the default budget in both tests. Mirror the form at `src/lib/boundedExtraction.test.ts:88`.
- **Do not touch:** the caller-signal test at `:306-350`. See "Reviewed and Dismissed".
- **Proof:** `env -u CI pnpm exec vitest run --config docs/reviews/riverbed-156/repro/attempt-hang.vitest.config.ts -t 'fetch rejects|finds no article'`. It runs the two tests against an attempt that never answers when it fails. Today both pass, which is the defect. After the fix both must fail with an `AssertionError`. Then `env -u CI pnpm exec vitest run src/lib/boundedExtraction.test.ts` must pass 28 of 28.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- The caller-signal test warns that it is "one `testTimeout` entry in vitest.config.ts away from going green" (`src/lib/boundedExtraction.test.ts:342-348`): that describes an earlier version. Today it uses a 1 s budget and a 300 ms check, and it failed on that check at 20 s with the signal dropped.
- "vitest's 5s test timeout" in the same test (`:313-314`): still true in CI, and a 1 s budget is under both limits.
- Worker tests with a 10 s job budget (`src/lib/articleWorkerCrash.test.ts`): each one compares the whole answer, so a job ended by its budget gives a different answer and fails.
- Tests of a stalled response (`src/lib/feedFetcherRebind.test.ts:181-219`): a stall takes 10 s, which 20 s now allows, but both assert less than 2 s.
- The other tests with very large input and a cost claim assert `ONE_PASS_MS` or a clock limit of their own, so they do not need the test limit.
- Hooks keep Vitest's 10 s limit on a Mac: the issue asks for more time for a test, and says that most of the 16 incidents were the 5 s test limit. The full run passed with hooks as they are.
- `process.env.CI` as the switch: `maxWorkers` one line above uses the same one, and GitHub sets it on every run.
- No test for the setting itself: it would restate a constant in the config. The scratch runs above prove the behaviour.

## Minor / nits

- `vitest.config.ts:67`: "a test gets longer there" can point at the CI runner, which the sentence before it is about. "a test gets longer on a developer's machine" is clear. No action needed.

## Test quality

The branch adds no tests. The audit of new tests was skipped for that reason. Findings 1 and 2 are about existing tests that this branch weakens on a developer's machine.

## Before opening the PR

- **CI readiness:** typecheck and the full unit suite pass. Lint passes on the changed file. CI itself has not run.
- **Commit hygiene:** commit this doc and the two files in `repro/`. `origin/main` has moved by 4 commits since the merge-base (riverbed#153, mailbox network). They touch `docker-compose.dev.yml` and review docs, and nothing that this branch or these findings touch.
- **Likely reviewer asks:** proof for the issue's fourth point, which Findings 1 and 2 supply once fixed.

## Verdict

**Not ready.** 0 CRITICAL, 0 HIGH, 1 MEDIUM, 1 LOW. The gate is Finding 1. Finding 2 can ship as a follow-up, and it is two lines on the same point of the issue, so the same PR is the cheaper place for it.

## Remediation: 2027-01-01

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `b8b72c2` | `env -u CI pnpm exec vitest run --config docs/reviews/riverbed-156/repro/icon-scan.vitest.config.ts`: 1 failed, 15 passed, `AssertionError: expected 3151.345 to be less than 1500` (1 run). `env -u CI pnpm exec vitest run src/lib/lucideIcon.test.ts`: 16 of 16 pass | 1, on why the first pass is not timed | proved by execution, no agent |

- **Deferred:** finding 2 (LOW), as the review gate leaves findings below MEDIUM in its end report.
- **Heading format:** the two finding headings now use the separator that the gate tool reads. Their words did not change.
