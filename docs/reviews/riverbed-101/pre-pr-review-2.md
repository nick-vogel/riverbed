# Pre-PR review: riverbed#101 Opening a feed loads the reader's whole read history (re-check of review 1)

**Branch:** `riverbed-101-scoped-read` vs `origin/main` (merge-base `ddb148d8616511a3262b5f3f43dc59d02676f056`, `Merge pull request #88 from nick-vogel/riverbed-86-test-purge`)
**Reviewed at:** HEAD `60cee82e093336809e3543b7e47e0c17586f85e7` (`riverbed#101 pre-PR review 1 remediation`), clean working tree (0 uncommitted files, 0 untracked files at start), 7 files total vs merge-base, +871 / −55
**Re-checked doc:** `docs/reviews/riverbed-101/pre-pr-review-1.md`, added in `a4ac2efc33e643b4e91786e11a87c0f42c592e85` (`riverbed#101 pre-PR review 1`)
**Scope, the two fix commits:**
- `bf5af21777c4cf8dc2e887070f003d64e0271d2a` `riverbed#101 pre-PR review 1 finding 1: Prove a scoped read loads only the states of its own items`
- `a55468fdcae137dcd1b89c557eacc8ef1c43ea10` `riverbed#101 pre-PR review 1 finding 2: Prove a failed history read still surfaces when the subscriptions succeed`

The remediation closure table appended to review 1 in `60cee82e093336809e3543b7e47e0c17586f85e7` names the exact same two commits. Neither fix touched production code (3 test/fixture files changed, +55 / −17).
**Reviewed against:** the findings and briefs in `docs/reviews/riverbed-101/pre-pr-review-1.md`. A re-check asks only whether the fixes closed their findings and broke nothing.
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Preserved repro (Findings 1 & 2) | `node docs/reviews/riverbed-101/repro/prove-test-blind-spots.mjs` (both `scoped-states` and `swallow-history`) | Pass (exit 0): `KILLED [scoped-states]`, `KILLED [swallow-history]` |
| Finding 1 independent per-suite mutant check (parent vs HEAD) | Isolated `mktemp -d` runs of `src/lib/unreadSummaryAggregation.test.ts` and `src/app/app-items.mark-all.test.ts` separately against the `scoped-states` mutant, with `bf5af21^` vs HEAD | Parent (`bf5af21^`): both suites passed (blind spot). HEAD: `unreadSummaryAggregation.test.ts` failed 4/15 tests (all 4 scoped cases) and `app-items.mark-all.test.ts` failed 1/11 tests |
| Finding 2 independent mutant check (parent vs HEAD) | Isolated `mktemp -d` runs of `src/lib/unreadSummaryAggregation.test.ts` against both the `swallow-history` mutant and a mutant dropping `history?.catch(() => {})` completely, with `a55468f^` vs HEAD | Parent (`a55468f^`): passed on `swallow-history` (blind spot). HEAD: failed 1/15 on `swallow-history` and failed 2/15 when `history?.catch(() => {})` is removed |
| All `payloadStandIn` callers & changed test files | `pnpm exec vitest run src/lib/unreadSummaryAggregation.test.ts src/app/app-items.mark-all.test.ts src/app/app-reader.projections.test.ts src/functions/readerBootstrap.functions.test.ts src/lib/pollFeedsConcurrency.test.ts src/lib/sharedLinks.test.ts` | Pass (6 files, 79/79 tests, exit 0) |
| Full unit suite | `pnpm exec vitest run --reporter=dot` | Pass (167 files, 2,361/2,361 tests, exit 0) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (exit 0) |
| Em-dash gate | `node scripts/gate-emdash-oracle.mjs` | Pass (exit 0, all 10 legs passed; 12 added string literals checked on this branch) |
| SHA resolution | `git cat-file -t` on every cited SHA (`ddb148d`, `eba1683`, `a4ac2ef`, `bf5af21`, `a55468f`, `60cee82`) | Pass (all 6 resolve to `commit`) |
| Local live-Mongo gates (`gate-reader-unread`, `gate-post-limit`, `gate-mark-all`) | Not run: requires live dev server and Mongo infrastructure, and neither fix commit changed production code | Not run locally (production code is unchanged since `eba1683`, which passed CI run `52819358142`) |

**Overall:** Both MEDIUM findings from review 1 are closed, proved by the preserved repro and independent parent-vs-HEAD mutant runs across both suites, and neither fix introduced a regression. Zero production files changed during remediation, all 6 `payloadStandIn` caller suites and the full 167-file unit suite (2,361 tests) pass alongside typecheck, lint, and the em-dash oracle. The branch is ready to open a PR, with Finding 3 (LOW) remaining an optional follow-up.

## Prior-review closure

Fixed: 2 (Findings 1 and 2, both MEDIUM). Partly fixed: 0. Untouched: 1 (Finding 3, LOW, intentionally deferred outside the remediation scope).

- **Finding 1 (MEDIUM), closed (`bf5af21`).** `payloadStandIn` now records the `item` ids of every matched `item-states` document in `stateItemsRead`, returning the same projected rows and event stream as before. `src/lib/unreadSummaryAggregation.test.ts` asserts `expect(stateItemsRead).toHaveLength(statesRead)` across all four scoped `it.each` cases (feed: 1, folder: 1, ungrouped: 1, quiet: 0), while `src/app/app-items.mark-all.test.ts` asserts the exact `stateItemsRead` id list (`[alreadyRead]` for `floored`, `[]` for `folder`, and `[alreadyRead]` for unscoped and stranger-widened scopes). Under the `scoped-states` mutant, both suites now fail independently (4 failed in `unreadSummaryAggregation.test.ts`, 1 failed in `app-items.mark-all.test.ts`), whereas both passed on `bf5af21^`.
- **Finding 2 (MEDIUM), closed (`a55468f`).** `src/lib/unreadSummaryAggregation.test.ts` now parameterizes `run` with `'both' | 'history'` and adds `still rejects with the history error when subscriptions succeed, with no unhandled rejection`, failing `item-states` at 1ms while delaying `subscriptions` by 10ms before delegating to the original stand-in `find`. The new test fails on HEAD when `history` swallows errors into `[]` (where `a55468f^` stayed green) and also fails when `history?.catch(() => {})` is removed (unhandled rejection captured during the 10ms window).
- **Finding 3 (LOW), untouched (deferred).** Unifying `readActedItemIds` in `src/lib/unreadSummary.ts` onto `mongoModel` was left out of remediation as below MEDIUM; it can ship as a follow-up ticket if desired.

## Confirmed Issues

None. Both fixed findings are closed and no regression was found.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `bf5af21` adding `stateItemsRead` to `payloadStandIn`'s return object (`src/lib/__fixtures__/payloadStandIn.ts:124,194-198,210`) — purely additive return property; `item-states.find(...).lean()` evaluates the same filter and returns the same projected documents, `events` and `loaded` are unchanged, and all 6 callers in the repo pass (79/79 tests).
- `bf5af21` asserting `expect(stateItemsRead).toHaveLength(statesRead)` instead of exact item ids in `src/lib/unreadSummaryAggregation.test.ts:245` — paired in the same test with `expect(titles).toEqual(expected)`, which already proves the in-scope read item (`readFloored` or `readOpen`) was excluded; the length assertion therefore cannot pass if out-of-scope read states are loaded or if the wrong single state row is read.
- `a55468f` destructuring `const { find } = payload` before overwriting `payload.find` (`src/lib/unreadSummaryAggregation.test.ts:303-309`) — `payload.find` in `payloadStandIn` is a closure-backed arrow function with no `this` reference, so delaying and forwarding `find(args as never)` behaves identically to the original `payload.find`.
- `a55468f` replacing `failing = false` with `failing?: 'both' | 'history'` (`src/lib/unreadSummaryAggregation.test.ts:290-330`) — `run(undefined)` and `run({ feed })` take the unchanged non-failing path, and `run(undefined, 'both')` runs the exact same 1ms `subscriptions` / 10ms `item-states` failure sequence as `run(undefined, true)` on `a55468f^`.
- `60cee82` (`riverbed#101 pre-PR review 1 remediation`) — touches only `docs/reviews/riverbed-101/pre-pr-review-1.md` (+20 lines), recording the closure table that matches `bf5af21` and `a55468f`.

## Minor / nits

None.

## Test quality

- **Tests added by remediation:** 1 new test case (`still rejects with the history error when subscriptions succeed, with no unhandled rejection` in `src/lib/unreadSummaryAggregation.test.ts:341-354`), plus tightened assertions on 4 existing `it.each` rows in `src/lib/unreadSummaryAggregation.test.ts:234-245` and 1 existing test in `src/app/app-items.mark-all.test.ts:135-151`.
- **Mutation verification:** Every added or strengthened assertion was verified red-on-mutant / green-on-HEAD (`scoped-states` kills both suites independently; `swallow-history` and removing `history?.catch(() => {})` both kill `unreadSummaryAggregation.test.ts`), with zero removal tests and zero flakiness.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (167 files / 2,361 tests), `node scripts/gate-emdash-oracle.mjs`, and `node docs/reviews/riverbed-101/repro/prove-test-blind-spots.mjs` all pass at HEAD `60cee82`.
- **Commit hygiene:** Working tree is clean apart from this review doc (`docs/reviews/riverbed-101/pre-pr-review-2.md`). Commit it as `riverbed#101 pre-PR review 2`.
- **Likely reviewer asks:** Confirm whether Finding 3 (LOW, unifying `readActedItemIds` onto `mongoModel`) should be tracked as a small follow-up ticket or skipped.

## Verdict

**Ready to open a PR** (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW confirmed). Both blocking findings from review 1 are closed with executed proof and zero regressions. Finding 3 (LOW, `readActedItemIds` duplicating `mongoModel`) remains optional follow-up material.
