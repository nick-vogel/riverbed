# Pre-PR review: riverbed#156 more time for unit tests on a busy Mac (adversarial)

**Branch:** `riverbed-156-test-timeout` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`)
**Reviewed at:** HEAD `6d2583ff90faa3b359d6931838d6eec51230938c` (riverbed#156 pre-PR review 2), clean tree, 6 files total, +315 / −0. Two are code: `vitest.config.ts` (+4) and `src/lib/lucideIcon.test.ts` (+14). Four are review records.
**Reviewed against:** nick-vogel/riverbed#156 and the repo's `CLAUDE.md`. The findings of the prior review docs were not read.
**Date:** 2027-01-01
**Reviewer:** Claude Opus 5.6 (effort not reported to the session), adversarial pass

## What was verified and how

"Old limit" is `--testTimeout=5000` on the branch head. It stands in for the base, which set no `testTimeout`. "The four extraction files" are `src/lib/boundedExtraction.test.ts`, `src/app/app-save.test.ts`, `src/lib/extraction.test.ts` and `src/app/app-outbox.test.ts`. `extractArticleBounded` has one caller outside its own tests, `src/app/app-save.ts`.

| Check | Method | Result |
| --- | --- | --- |
| Setup: whole unit suite on the branch head | `pnpm exec vitest run` | 2,970 tests, 0 failed. Slowest single test 1,476 ms |
| A wait that ends by itself after 5 s and before 20 s | Real tests against broken modules, under both limits | **Broke**, finding 1 |
| A test that never ends | Scratch test, with `CI` unset and with `CI=true` | Held: fails at 20,005 ms and at 5,013 ms |
| The limit for each value of `CI` | Vitest's own `resolveConfig` with `CI` empty, `true`, `1` and `false` | Held: 20,000, 5,000, 5,000, 5,000 |
| The icon lookup from before `d980994` | `repro/icon-scan.vitest.config.ts` | Held: the new test fails on processor time, 3,164 ms against 1,500 |
| A cheaper icon search, over a list built in advance | Broken module | Held: passes, and the lookup is not slow |
| The new icon test on a busy Mac | Four copies at once, load average between 28 and 52 on 14 cores | Held: 78 to 93 ms of wall time, 0 failures |
| A connection that is closed only when its body has been read | Broken `feedFetcher.ts`, real sockets | Held: both tests fail on their own time check |
| No limit on XML declarations | Broken `feedFetcher.ts` | Held: 3 tests fail on their result |
| No limit on link and host length | Broken `feedFetcher.ts` | Held: 6 tests fail on their result |
| A page fetch that hangs when it fails | Broken `feedFetcher.ts`, every `src/**/*.test.ts` | Held for the suite: 3 tests in 2 files fail |
| The recommended fix | The four edits below, applied in memory | Good code: 133 tests pass. Each of the four broken versions: fails on an assertion |

**Overall:** The new limit works as written: 20 s on a Mac, 5 s in CI, and a test that never ends still fails. The fourth criterion of the issue, "No test relies on the 5 s limit to catch a bug", is not met. Five tests relied on it, and now pass on broken code on a Mac. CI still catches those bugs, because it keeps 5 s.

## Confirmed Issues

### 1. Five tests relied on the 5 s limit, and now pass on broken code on a Mac — LOW

- **Location:** `vitest.config.ts:70` removes the check. The tests that lean on it are `src/lib/boundedExtraction.test.ts:80` and `:95`, `src/app/app-save.test.ts:266` and `:280`, and `src/lib/articleWorkerCrash.test.ts:77`.
- **Attribution:** introduced. `git show e05ebb2:vitest.config.ts | grep -c testTimeout` prints 0, so the base used Vitest's default of 5 s, and `d320e5c` (riverbed#156 Give unit tests more time on a busy Mac) added the 20 s. The tests themselves are older and unchanged.
- **Real-world trigger:** a developer makes a save try a failed connection again until its time is up, or wait for a free worker. `pnpm test` is green on the Mac, and CI is then red. No reader of the app can meet this, because CI keeps the 5 s limit and blocks the merge. LOW by the cap for a finding with no user path. Upgrade to MEDIUM if CI's limit is ever raised above 5 s, which `grep testTimeout vitest.config.ts` shows.

**Evidence**

```ts
// src/lib/boundedExtraction.test.ts:72-81, with no budgetMs, so the save's own 5 s applies
const result = await extractArticleBounded('https://example.com/boom', 'u1', { deps: /* the fetch throws 'socket hang up' */ })
expect(result.status).toBe('failed')

// src/lib/articleWorkerCrash.test.ts:74-78, where each busy job has a budget of 10 s
caller.abort()
await Promise.all(busy)
expect(waited).toEqual({ status: 'failed', reason: 'no worker was free in time', retryable: true })
```

**Failure mode** — The code under test has a time budget of its own: 5 s for a save, 10 s for these worker jobs. When the code hangs, the budget ends the call and gives a `failed` result. Under the old limit the test was stopped first. Under 20 s the budget ends first, and `failed` is all that these tests ask for.

| Broken version | Tests run | At 20 s | At 5 s |
| --- | --- | --- | --- |
| `retry`: a failed connection is tried again until the time is up | the four extraction files, 107 tests | **0 failed** | 1 failed, by the limit |
| `busy`: a parse that found no free worker waits until the time is up | the same 107 tests | **0 failed** | 2 failed, by the limit |
| `noArticle`: a page with no article gets no answer | the same 107 tests | 3 failed, and `boundedExtraction.test.ts:91` and both `app-save` tests pass after 5 s | not run with this config. `repro/attempt-hang.vitest.config.ts`, which has the same edit and one more, fails `:91` by the limit |
| `abort`: a caller that gives up does not stop its job | `articleWorkerCrash.test.ts`, 26 tests | `:70` passes after 10 s. In a run of both worker test files, 2 others failed on an assertion | 5 failed, by the limit |

So `retry` and `busy` are caught by nothing but the limit. For `noArticle` and `abort` the test named loses its own check, and a neighbour still catches the bug.

**Recommended fix** — Let each test name the reason it expects. The budget gives a different reason (`extraction timed out`, `timed out`), so a hang fails on the assertion under any limit.

```diff
--- a/src/lib/boundedExtraction.test.ts
+++ b/src/lib/boundedExtraction.test.ts
@@ reports failure rather than throwing when the fetch rejects (line 80)
-    expect(result.status).toBe('failed')
+    expect(result).toMatchObject({ status: 'failed', reason: 'socket hang up' })
@@ reports failure rather than throwing when Readability finds no article (line 95)
-    expect(result.status).toBe('failed')
+    expect(result).toMatchObject({ status: 'failed', reason: 'extraction produced no article' })
@@ yes, when no worker was free (line 149)
-      expect(await answerFor(async () => new Response(ARTICLE))).toMatchObject({ status: 'failed', retryable: true })
+      expect(await answerFor(async () => new Response(ARTICLE))).toMatchObject({ status: 'failed', reason: 'busy', retryable: true })
--- a/src/lib/articleWorkerCrash.test.ts
+++ b/src/lib/articleWorkerCrash.test.ts
@@ makes a job that waited its whole budget for a worker give up (line 77)
-    await Promise.all(busy)
+    const stopped = { status: 'failed', reason: 'aborted', retryable: true }
+    expect(await Promise.all(busy)).toEqual([stopped, stopped])
```

**Remediation brief**

- **Design intent:** `extractArticleBounded` races one attempt against a budget (`EXTRACTION_BUDGET_MS`, 5 s), so a save always returns. `runArticleJob` never rejects, and its `budgetMs` ends a job that runs too long. Both turn a hang into a `failed` result with its own reason. A test of a failure that should be answered at once must therefore check the reason, or it cannot tell the answer from the budget. Correct behaviour: each broken version in the repro fails on an assertion at 20 s.
- **Full surface:** `src/lib/boundedExtraction.test.ts:80`, `:95` and `:149`, and `src/lib/articleWorkerCrash.test.ts:77`. The two `app-save` tests (`src/app/app-save.test.ts:266` and `:280`) need no edit: a save stores the same thing for "busy" as for "out of time", so the difference is pinned one layer down, at `boundedExtraction.test.ts:149`. They still pass on `busy` after the fix.
- **Must preserve:** every replaced line checked `status: 'failed'`, and each new one still does. `waited` at `articleWorkerCrash.test.ts:78` keeps its own assertion, and `caller.abort()` stays before the wait. The whole of both files must pass on good code. With broken code the new assertions go red only after the budget ends (5 s or 10 s), which is inside the 20 s limit.
- **Do not touch:** `testTimeout` in `vitest.config.ts` (held, see below), `EXTRACTION_BUDGET_MS`, and the tests in `feedFetcherRebind.test.ts`, which already check their own time.
- **Proof:** run from the repo root with `CI` unset. Each command must be red on an assertion after the fix. The first two exit 0 now.
  - `MUTANT=retry pnpm exec vitest run --config docs/reviews/riverbed-156/repro/adv-limit-reliance.vitest.config.ts src/lib/boundedExtraction.test.ts src/app/app-save.test.ts src/lib/extraction.test.ts src/app/app-outbox.test.ts`
  - `MUTANT=busy pnpm exec vitest run --config docs/reviews/riverbed-156/repro/adv-limit-reliance.vitest.config.ts src/lib/boundedExtraction.test.ts src/app/app-save.test.ts src/lib/extraction.test.ts src/app/app-outbox.test.ts`
  - `MUTANT=noArticle pnpm exec vitest run --config docs/reviews/riverbed-156/repro/adv-limit-reliance.vitest.config.ts src/lib/boundedExtraction.test.ts` is red already, and must also fail "when Readability finds no article".
  - `MUTANT=abort pnpm exec vitest run --config docs/reviews/riverbed-156/repro/adv-limit-reliance.vitest.config.ts src/lib/articleWorkerCrash.test.ts` is red already, and must also fail "makes a job that waited its whole budget for a worker give up".
  - Add `--testTimeout=5000` to see what the old limit caught.

## Reviewed and Dismissed

- held: a test that never ends fails at 20 s with `CI` unset and at 5 s with `CI=true`.
- held: `CI` empty resolves to 20,000 ms and 2 workers. `true`, `1` and `false` each resolve to 5,000 ms and 4 workers, so the limit and the worker count always agree on whether this is CI.
- held: with the icon lookup that scans every key, the new test fails on processor time (3,164 ms against 1,500), not on a time limit.
- held: an icon lookup that searches a prepared list passes the new test, in 666 ms of wall time for all three passes. That search is not the slow one, and the test limits the cost, not the method.
- held: four copies of the icon test at once on a loaded Mac gave no false failure.
- held: with the connection teardown that waited 10 s, both "returns promptly" tests in `feedFetcherRebind.test.ts` fail on their own 2 s check.
- held: with no limit on XML declarations, 3 tests fail on the result they expect.
- held: with no limit on link and host length, 6 tests fail on the result they expect.
- held: a page fetch that hangs on any failure but a forbidden address is caught by `feedFetcherRedditBudget.test.ts` and by another test in `boundedExtraction.test.ts`.
- cleared: `scripts/lib/clean-exit.mjs:19`, where a stop waits up to 10 s. Every test that uses that default checks the exit code and the signal, and a process killed at 10 s gives `SIGKILL`.
- cleared: `src/lib/noteCheck.test.ts:152`, the limit on a huge paragraph. The test expects `['<b>']`, which is the answer only when the note is not parsed.
- cleared: `src/app/_frontend/reader/optimisticMutation.ts:154`, a 30 s wait. It is longer than both limits, so a hang there still fails.
- cleared: `src/endpoints/health.ts:37`, a 3 s wait. It is shorter than both limits, so the change does not affect it.
- cleared: `.github/workflows/ci.yml:148`, the CI caller. It passes no `--testTimeout`, and GitHub sets `CI=true`, so the config decides.
- cleared: `vitest.config.ts:70`, hooks. `hookTimeout` stays at Vitest's 10 s in both places. The issue asks for more time for a test, and names the 5 s limit.
- cleared: `vitest.config.ts:70`, concurrency. The setting is one constant read once per run, with no shared state, so two runs at once cannot change each other's limit.

## Verdict

One proven break, LOW. No merge blocker by the severity rules. It is a follow-up, but the fourth criterion of riverbed#156 is not met as written until it is fixed, so a PR that says it closes the issue should carry the four-line fix.
