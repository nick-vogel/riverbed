# Pre-PR review: riverbed#74 Close the five low notes from the gate speed-up reviews (adversarial, re-check of review 2)

**Branch:** `riverbed-74-gate-review-notes` vs `origin/main` (merge-base `17617388fc18510ef3ec60365527c705f5dc8b96`, `Merge pull request #72 from nick-vogel/riverbed-68-dot-gate-clock`)
**Reviewed at:** HEAD `1e91b025894b04a5cf174f21463720597ff41dd5` (`riverbed#74 pre-PR review 2 finding 1: record the fix`), 0 files with uncommitted changes and 0 untracked files at the start (branch total: 10 files changed, +327 / −38)
**Re-check of:** `docs/reviews/riverbed-74/pre-pr-review-2.md` (added at `a6198b40b3f8cd496d3dbf3c07fba92e586e8fd1`, `riverbed#74 pre-PR review 2`)
**Scope (fix commits):** `424c35da1900fc7df0605baad8240cd9d7c66af6` (`riverbed#74 pre-PR review 2 finding 1: the log-closing test failed when it ran alone`) — 1 file changed (`scripts/lib/run-gates.test.mjs`, +6 / −2). Matches the closure table in `pre-pr-review-2.md`; commit `1e91b025894b04a5cf174f21463720597ff41dd5` (`riverbed#74 pre-PR review 2 finding 1: record the fix`) also matches the `pre-PR review 2 finding` grep and updates only `docs/reviews/riverbed-74/pre-pr-review-2.md` (+5 / −0).
**Reviewed against:** `docs/reviews/riverbed-74/pre-pr-review-2.md` (Finding 1 remediation brief, Must preserve, Do not touch, and Proof).
**Date:** 2026-12-29
**Reviewer:** Gemini 4 Neon (high), adversarial pass (re-check)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Finding 1 standalone repro on HEAD | `pnpm exec vitest run scripts/lib/run-gates.test.mjs -t "closes the log"` | **Held:** passed (1 passed, 9 skipped) |
| Finding 1 standalone repro on parent `424c35d^` (`a6198b4`) | Copied `424c35d^:scripts/lib/run-gates.test.mjs` beside HEAD `scripts/lib/run-gates.mjs` in `mktemp -d` and ran `-t "closes the log"` | Confirmed failure before fix (`AssertionError: expected 15 to be 13`, exit 1) |
| Shuffled test order in `scripts/lib/run-gates.test.mjs` | `pnpm exec vitest run scripts/lib/run-gates.test.mjs --sequence.shuffle --sequence.seed={1,42,999}` | **Held:** passed across all 3 seeds (10/10 each) |
| Red-before-fix check against merge-base `1761738` | Copied `1761738:scripts/lib/run-gates.mjs` beside HEAD `scripts/lib/run-gates.test.mjs` in `mktemp -d` and ran `-t "closes the log"` | **Held:** failed red (`AssertionError: expected 17 to be 16`, exit 1), proving the fixed test still catches a missing `closeSync(fd)` |
| Full `scripts/lib/` test suite | `pnpm exec vitest run scripts/lib/` | **Held:** passed (24 files, 469 tests) |
| Lint | `pnpm lint` | **Held:** passed, 0 errors |
| Diff & `Do not touch` audit of `424c35d` and `1e91b02` | `git show 424c35d`, `git show 1e91b02`, and line-by-line check of `scripts/lib/run-gates.test.mjs:88-103` | **Cleared:** only `scripts/lib/run-gates.test.mjs` and the closure table in `pre-pr-review-2.md` changed; `scripts/lib/run-gates.mjs` stayed untouched; added comment explains the two-launch warmup |

**Overall:** Finding 1 (MEDIUM) from `pre-pr-review-2.md` is closed by `424c35d` and proved by execution. Running `closes the log of a gate that cannot be launched` in isolation and under three shuffled Vitest seeds now passes while still failing red against merge-base `1761738` when `closeSync(fd)` is missing, and the full 469-test `scripts/lib/` suite and `pnpm lint` pass with zero regressions.

## Prior-review closure

From `docs/reviews/riverbed-74/pre-pr-review-2.md` (1 finding: 1 MEDIUM):

- **Fully fixed (1 of 1):**
  - **Finding 1 (MEDIUM)** — closed by `424c35da1900fc7df0605baad8240cd9d7c66af6` (`riverbed#74 pre-PR review 2 finding 1: the log-closing test failed when it ran alone`). The test now runs one failing `launch()` (asserting `/null bytes/`) to initialize Node/libuv's one-time signal-watcher descriptors before sampling `before = nextFd()`, then runs `launch()` a second time and asserts `expect(nextFd()).toBe(before)`. Verified against the finding's trigger: passes standalone (`-t "closes the log"`), passes under three shuffled seeds (`1`, `42`, `999`), passes in the full 469-test `scripts/lib/` suite, and still fails red (`AssertionError: expected 17 to be 16`) when run standalone against `1761738:scripts/lib/run-gates.mjs`.
- **Partially fixed (0 of 1):** None.
- **Untouched (0 of 1):** None.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: `scripts/lib/run-gates.test.mjs:88-103` (`closes the log of a gate that cannot be launched`), standalone `-t "closes the log"` failed on `424c35d^` (`expected 15 to be 13`) and passed on HEAD `1e91b02`; shuffled runs with seeds `1`, `42`, and `999` all passed 10/10, and the full `scripts/lib/` suite passed 469/469.
- held: `scripts/lib/run-gates.test.mjs:96-102` against `1761738:scripts/lib/run-gates.mjs` in a `mktemp -d` harness, running `-t "closes the log"` failed red with `AssertionError: expected 17 to be 16`, confirming the two-launch warmup preserves red-before-fix detection of a missing `closeSync(fd)` without masking real leaks.
- cleared: `scripts/lib/run-gates.test.mjs:96-102` (`launch` helper wrapping `expect(...).rejects.toThrow(/null bytes/)`), both calls still assert the rejection directly and fail if `runGates` stops throwing on invalid `env`; `scripts/lib/run-gates.mjs` (`Do not touch`) was not modified by `424c35d` or `1e91b02`.

## Verdict

**No proven break.** Finding 1 (MEDIUM) from `docs/reviews/riverbed-74/pre-pr-review-2.md` is closed and verified by execution with zero regressions:

- **CRITICAL:** 0
- **HIGH:** 0
- **MEDIUM:** 0
- **LOW:** 0
