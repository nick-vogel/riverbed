# Pre-PR review: riverbed#23 Remove unused server code and its tests (re-check of review 1)

**Branch:** `riverbed-23-dead-server-code` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`)
**Reviewed at:** HEAD `b2af0e1911708d559203b2d3ba0d75d0ebcbad22` (`riverbed#23 pre-PR review 1 closure`) + 0 files with uncommitted changes (branch total: 103 files, +998 / −1937)
**Re-check of:** `docs/reviews/riverbed-23/pre-pr-review-1.md` (added at `7d810b54fae795d2f143c7fdf45d4ba4c5745c10`, `riverbed#23 pre-PR review 1`)
**Scope (fix commits):** `1c47cbbea3348e3aec91e2044c28ff036a7e3322` (`riverbed#23 pre-PR review 1 finding 1: folding two feed requests hid them from the optimistic source gate`) — 1 file changed (`src/lib/feedManageActions.ts`), +12 / −8. Matches the closure table in `pre-pr-review-1.md` (commit `b2af0e1911708d559203b2d3ba0d75d0ebcbad22` updates only `docs/reviews/riverbed-23/pre-pr-review-1.md`).
**Reviewed against:** `docs/reviews/riverbed-23/pre-pr-review-1.md` (Finding 1 remediation brief, Must preserve, Do not touch, closure table, and updated Approach decisions).
**Date:** 2026-12-27
**Reviewer:** Gemini through Antigravity (Gemini Neon (High)) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Preserved Finding 1 proof (`gate-optimistic-sources`) | `node scripts/gate-optimistic-sources.mjs` | Pass (exit 0; AC 7, AC 21 with all 24 transports derived including `renameSubscription` and `moveSubscriptionFolder`, AC 21 checks 1-3, and AC 22 with 116 added string literals clean) |
| Preserved Finding 1 proof (`gate-emdash-oracle`) | `node scripts/gate-emdash-oracle.mjs` | Pass (exit 0; 10/10 legs passed) |
| Reader module boundary | `node scripts/gate-module-boundary.mjs` | Pass (exit 0; `reader.tsx` and `demo.tsx` reach 22/22 manifest modules) |
| Typecheck | `pnpm typecheck` | Pass (exit 0) |
| Typed lint | `pnpm lint` | Pass (exit 0) |
| Full unit test suite (including callers `addFeedActions.test.ts` and `optimisticMutation.test.ts`) | `pnpm exec vitest run` | Pass (118 test files, 1,727 tests passed) |
| Parent vs HEAD behavioural differential check | Temporary script in `mktemp -d` importing `git show 1c47cbb^:src/lib/feedManageActions.ts` vs HEAD `src/lib/feedManageActions.ts` across 10 calls (`renameSubscription` with padded, whitespace-only, and empty titles; `moveSubscriptionFolder` with folder ID and `null`; `ok: true` and `ok: false`); scratch deleted after run | Pass (10/10 fetch URLs, request options, JSON bodies, and boolean return values byte-identical) |
| Base comparison | `git diff 4ca487d2917f07077b018342b74208333abf3fd3 -- src/lib/feedManageActions.ts` | Pass (empty diff; `src/lib/feedManageActions.ts` matches `origin/main` verbatim) |
| Live server / DB gates (`scripts/access-matrix.mjs`, `scripts/check-indexes.mjs`, `pnpm gate:reader`, `pnpm gate:demo`) | Not run | Out of scope for static re-check and require live dev server, MongoDB, and Mailpit infrastructure; note Issue `#23` still requires `scripts/access-matrix.mjs` before merge |

**Overall:** Finding 1 (MEDIUM) from `docs/reviews/riverbed-23/pre-pr-review-1.md` is closed by `1c47cbb` and proved by execution: `gate-optimistic-sources.mjs` now derives all 24 transports including `renameSubscription` and `moveSubscriptionFolder`, `gate-emdash-oracle.mjs` and `gate-module-boundary.mjs` pass, typecheck/lint and all 1,727 unit tests pass, and a parent-vs-HEAD differential check proves identical runtime request and return behaviour across all 10 tested cases. Findings 2 and 3 (both LOW) were deliberately deferred by the remediation pass and remain untouched.

## Approach decisions

- **Transport derivation in `scripts/gate-optimistic-sources.mjs` (confirmed overturn of review 1):** Keep `scripts/gate-optimistic-sources.mjs` strict (requiring exported `async` transports that call `fetch` directly) and keep `renameSubscription` and `moveSubscriptionFolder` in `src/lib/feedManageActions.ts` matching `origin/main` rather than loosening the gate's AST walker for a small line-count fold.

## Prior-review closure

From `docs/reviews/riverbed-23/pre-pr-review-1.md` (3 findings: 1 MEDIUM, 2 LOW):

- **Fully fixed (1 of 1 targeted; 1 of 3 total):**
  - **Finding 1 (MEDIUM)** — closed by `1c47cbbea3348e3aec91e2044c28ff036a7e3322` (`riverbed#23 pre-PR review 1 finding 1: folding two feed requests hid them from the optimistic source gate`). Restoring `renameSubscription` and `moveSubscriptionFolder` in `src/lib/feedManageActions.ts` to exported `async function` declarations with direct `fetch(...)` calls restores both names to `BYPASS_NAMES` in `scripts/gate-optimistic-sources.mjs` (24/24 transports derived, AC 21 Check 3 active for both) without lowering `EXPECTED_TRANSPORTS` or modifying `transportSources`. Proved by execution (`node scripts/gate-optimistic-sources.mjs` and `node scripts/gate-emdash-oracle.mjs` both exit 0).
- **Partially fixed (0 of 3):** None.
- **Untouched (2 of 3, both LOW and explicitly deferred in closure table):**
  - **Finding 2 (LOW)** — `writeRefreshOutcome` in `src/lib/scopeRefresh.ts` still hand-rolls create-or-recover instead of calling `createOrRecoverFromRace`. Skipped per closure table ("deferred: findings below MEDIUM stay out of the fix pass").
  - **Finding 3 (LOW)** — Comment hygiene (5 stale comments/descriptions). Skipped per closure table ("deferred: findings below MEDIUM stay out of the fix pass").

## Confirmed Issues

None.

## Needs Further Investigation

None. (Live-infrastructure gates, including `scripts/access-matrix.mjs` required by Issue `#23`, remain outside this static re-check.)

## Reviewed and Dismissed

- `src/lib/feedManageActions.ts:24-43` (`renameSubscription` and `moveSubscriptionFolder` restored to exported `async function` declarations) — verified byte-identical to `origin/main` (`4ca487d`) and behaviourally identical to `1c47cbb^` across 10 differential test cases (`fetch` URL, `PATCH` method, JSON header, `credentials: 'include'`, `title.trim() || null` and `{ folder: folderId }` bodies, and `res.ok` return value); all callers (`src/app/_frontend/ManageFeedsPanel.tsx:81,88`, `src/app/_frontend/reader.tsx:2256,2291,2384,2431`, `src/lib/addFeedActions.ts:85`) typecheck and pass tests unchanged.
- `scripts/gate-optimistic-sources.mjs:369-410` (untouched by `1c47cbb`, overturning review 1's initial recommendation) — sound trade-off documented in `pre-pr-review-1.md` Approach decisions: keeps the AC 21 derivation strict while fully closing the stated failure mode (all 24 transports derived, `renameSubscription` and `moveSubscriptionFolder` enforced by AC 21 Check 3).

## Minor / nits

None.

## Test quality

Fix commit `1c47cbb` adds no new test files or cases; it reverts `src/lib/feedManageActions.ts` to `origin/main`, and the invariant is directly enforced by `scripts/gate-optimistic-sources.mjs` (AC 21 exact 24-transport derivation and Check 3 bypass enforcement), which fails red on `1c47cbb^` (22/24) and passes green on `1c47cbb` (24/24). All 118 unit test files (1,727 tests) pass.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (118/118 files, 1,727/1,727 tests), `node scripts/gate-optimistic-sources.mjs`, `node scripts/gate-emdash-oracle.mjs`, and `node scripts/gate-module-boundary.mjs` all pass.
- **Live gates still required before merge:** Run `scripts/access-matrix.mjs` (required by Issue `#23`'s Done-when checklist) and `scripts/check-indexes.mjs` against a booted dev server, MongoDB, and Mailpit.
- **Commit hygiene:** Working tree was clean before writing this doc. Commit `docs/reviews/riverbed-23/pre-pr-review-2.md` as `riverbed#23 pre-PR review 2` if keeping review docs in git history.
- **Likely reviewer asks:** Confirmation that `scripts/access-matrix.mjs` passed against live infrastructure, and whether the two deferred LOW findings from `pre-pr-review-1.md` (Findings 2 and 3) or the `contentTokenNudge` nit should be filed as follow-ups.

## Verdict

**Ready with follow-ups** (for static review; run the live `scripts/access-matrix.mjs` gate required by Issue `#23` before merging). Finding 1 (MEDIUM) from `docs/reviews/riverbed-23/pre-pr-review-1.md` is closed and proved by execution with zero regressions:

- **CRITICAL:** 0
- **HIGH:** 0
- **MEDIUM:** 0
- **LOW:** 0 (Findings 2 and 3 from `pre-pr-review-1.md` remain deferred LOW follow-ups)
