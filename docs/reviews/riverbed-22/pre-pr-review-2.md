# Pre-PR review: riverbed#22 Replace nine useEffects that only copy state

**Branch:** `riverbed-22-derived-state-effects` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`, `Merge pull request #14 from nick-vogel/ci-unit-test-workers`)
**Reviewed at:** HEAD `a00f4336b552fe120b63ff4b19868efd76e8a6a4` (`riverbed#22 pre-PR review 1 closure`) + 0 files with uncommitted changes; fix scope is 1 commit (`3f1a0684df0de893ed88252cb43f51b11516c7b3`), 1 file changed in fix (+11 / -1); delta since `3e205537071535d5cfb1f3139588d3bf8c7f4814` is 2 files (+22 / -1); full branch vs merge-base is 23 files (+996 / -434)
**Re-check of:** `docs/reviews/riverbed-22/pre-pr-review-1.md` (added at `3e205537071535d5cfb1f3139588d3bf8c7f4814`, `riverbed#22 pre-PR review 1`; prior review HEAD was `6fae3092cd9277348c8b8331d2f6455bf79a663f`, `riverbed#22 Read the phone breakpoint without copying it to state`)
**Fix commits in scope:** `3f1a0684df0de893ed88252cb43f51b11516c7b3` (`riverbed#22 pre-PR review 1 finding 1: the probe's scope test passed without the scope check`)
**Reviewed against:** `docs/reviews/riverbed-22/pre-pr-review-1.md` (Finding 1 remediation brief, Approach decisions, and Remediation closure table), `src/app/_frontend/useNewItemsProbe.ts`, `src/app/_frontend/useNewItemsProbe.test.ts`, and `docs/reviews/riverbed-22/repro/probe-scope-mutant.repro.test.ts`
**Date:** 2026-12-27
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon, high) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Re-check surface match | `DOC_AT=$(git log --diff-filter=A --format=%H -1 -- docs/reviews/riverbed-22/pre-pr-review-1.md)` (`3e20553`) and `git log --reverse --format='%H %s' "$DOC_AT"..HEAD --grep "pre-PR review 1 finding"` compared against the closure table in `pre-pr-review-1.md` | Match: single fix commit `3f1a068` (`Finding 1`); Finding 2 (`LOW`) explicitly skipped/deferred in closure table. |
| Finding 1 preserved repro | `pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.config.mjs --root . -t "Finding 1"` | Pass (1 passed, 1 skipped: `probe-scope-mutant.repro.test.ts` confirmed exit code non-zero against cursor-only mutant). |
| Per-test mutant check (both directions) | Mutated `src/app/_frontend/useNewItemsProbe.ts:123` to `issuedFor.cursor !== current.cursor` in a temp dir (`mktemp -d`) and ran HEAD's `useNewItemsProbe.test.ts` with `--reporter=verbose` | Pass: both scope tests failed independently on the mutant (2 failed, 9 passed): `does NOT raise...` (`expected true to be false`) and `does NOT clear...` (`expected false to be true`). |
| Parent vs HEAD parity check | Ran `3f1a068^:src/app/_frontend/useNewItemsProbe.test.ts` (10 tests) against clean `useNewItemsProbe.ts` in temp dir vs HEAD's 11 tests | Pass: all 9 unchanged tests and the 2 scope tests pass on HEAD (11/11); zero regressions introduced. |
| Target probe unit tests | `pnpm test src/app/_frontend/useNewItemsProbe.test.ts src/app/_frontend/newItemsDotScope.test.tsx src/lib/newItemsProbeCycle.test.ts` | Pass (3 test files, 21 tests passed: 11 + 2 + 8). |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors). |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors). |
| Static boundary, em-dash, and optimistic-source gates | `node scripts/gate-module-boundary.mjs`, `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-optimistic-sources.mjs` | Pass (all assertions passed; 96 added string literals clean). |
| Full unit test suite (`pnpm test`) | Not run | Not run in re-check: `3f1a068` modified only `src/app/_frontend/useNewItemsProbe.test.ts` (no production code changed), and the prior review plus remediation closure already ran the full suite (1,766 tests passed). |
| Live Playwright browser gates (`scripts/gate-*.mjs` requiring server/Mongo/Mailpit) | Not run | Not run: integration/browser gates require running infrastructure (`pnpm dev`, Mongo, Mailpit), which review does not start. |

**Overall:** The single blocking finding from `pre-pr-review-1.md` (Finding 1, MEDIUM) is closed. Commit `3f1a068` replaces the `dotIsUp`-wrapped assertion in `src/app/_frontend/useNewItemsProbe.test.ts` with direct field assertions on `nextProbeState`'s output and adds the symmetric no-lower test; both tests fail independently when `nextProbeState`'s scope check is removed and pass on HEAD. Because `3f1a068` touches only that unit test file, and all probe tests, typecheck, lint, and static gates pass, zero regressions were introduced. Finding 2 (LOW) remains intentionally deferred and is non-blocking.

## Prior-review closure

Reviewing `docs/reviews/riverbed-22/pre-pr-review-1.md` (2 confirmed findings total):

- **Fully fixed (1):**
  - **Finding 1 (MEDIUM) - Closed** by `3f1a0684df0de893ed88252cb43f51b11516c7b3` (`riverbed#22 pre-PR review 1 finding 1: the probe's scope test passed without the scope check`). `src/app/_frontend/useNewItemsProbe.test.ts:82-95` now asserts directly on `out.hasNew` and `out.question` for the no-raise scope test and adds the symmetric no-clear scope test (`expect(dotIsUp(out, feedX)).toBe(true)` and `expect(out.question).toEqual(feedX)`). Verified by running `docs/reviews/riverbed-22/repro/probe-scope-mutant.repro.test.ts` (passes green) and confirming in a temp dir that both tests fail individually against a cursor-only mutant of `nextProbeState`.
- **Partially fixed (0):** None.
- **Untouched / deferred (1):**
  - **Finding 2 (LOW) - Deferred** per the closure table in `pre-pr-review-1.md` (findings below MEDIUM stay out of the fix pass). Reopening `AddFeedDialog` within Radix's 200ms exit animation remains an optional follow-up item, not a PR blocker.

## Approach decisions

- Carried forward from `pre-pr-review-1.md`: tests of `nextProbeState` assert directly on its returned fields (matching the cursor-superseded tests in `src/app/_frontend/useNewItemsProbe.test.ts:26-38`) and cover both no-raise and no-clear directions across scope changes so `dotIsUp` cannot mask a broken `superseded` check. Commit `3f1a068` conforms to this decision.
- Carried forward from `pre-pr-review-1.md`: if Finding 2 (LOW) is later worked as a follow-up, key `AddFeedForm` on a monotonic `false -> true` opening counter in `src/app/_frontend/AddFeedDialog.tsx` rather than reintroducing a `useEffect` or a `setTimeout` reset timer.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `3f1a0684df0de893ed88252cb43f51b11516c7b3` (`src/app/_frontend/useNewItemsProbe.test.ts:82-96`) - cleared: implements the Finding 1 brief and approach decision verbatim, leaves production code untouched (`src/app/_frontend/useNewItemsProbe.ts` already enforces `!sameQuestion(issuedFor, current)`), preserves all 9 prior `nextProbeState` tests, passes lint/typecheck, and kills the cursor-only mutant in both directions.

## Minor / nits

None.

## Test quality

- **Tests added / modified in re-check scope:** 1 test strengthened and 1 test added in `src/app/_frontend/useNewItemsProbe.test.ts` (11 tests total, up from 10 at `3f1a068^`).
- **Mutation check:** Both scope tests (`does NOT raise the dot from an answer about another scope at the same cursor` and `does NOT clear the dot from an answer about another scope at the same cursor`) fail independently when `nextProbeState` is mutated to compare only `cursor`, and both pass on HEAD.
- **Removal tests / tautology shapes in fix commit:** 0.

## Before opening the PR

- **CI readiness:** Targeted probe suites (21 tests), `pnpm typecheck`, `pnpm lint`, and all three static gates (`gate-module-boundary.mjs`, `gate-emdash-oracle.mjs`, `gate-optimistic-sources.mjs`) pass on HEAD. Live browser gates require running infrastructure and will run in CI.
- **Commit hygiene:** Working tree had 0 uncommitted changes before this re-check. Commit this review doc as `riverbed#22 pre-PR review 2` if keeping the review trail on the branch.
- **Likely reviewer asks:** Confirming CI's live browser gates pass for the Add feed dialog, marketing drawer/toggles, `/demo` hydration, and mobile sidebar.

## Verdict

**Ready to open PR as-is.**

- **Blocking findings:** 0 (0 CRITICAL, 0 HIGH, 0 MEDIUM). Finding 1 (MEDIUM) from `pre-pr-review-1.md` is closed and proved by execution, with zero regressions from `3f1a068`.
- **Optional / follow-up:** Finding 2 (LOW) from `docs/reviews/riverbed-22/pre-pr-review-1.md` (`AddFeedDialog` fast reopen within Radix's 200ms exit animation) was intentionally deferred and can ship as a follow-up ticket if desired.
