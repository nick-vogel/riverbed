# Pre-PR review: riverbed#136 Recently Read reads its 100 rows from the index (re-check of review 1)

**Branch:** `riverbed-136-recently-read-index` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `016be0fc867f0a272c82bb340e33a14e92e3e61d` (`riverbed#136 pre-PR review 1 remediation record`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc); branch total 9 files, +654 / -61
**Re-checked doc:** `docs/reviews/riverbed-136/pre-pr-review-1.md` (added at `3c16b9b7a051c8caab0c67c7c3c0dc9dfea4858d`, `riverbed#136 pre-PR review 1`)
**Scope (fix commits since `3c16b9b7a051c8caab0c67c7c3c0dc9dfea4858d`):** 1 fix commit (matches the closure table in `pre-pr-review-1.md`), 2 files (`src/lib/__fixtures__/payloadStandIn.ts`, `src/lib/__fixtures__/payloadStandIn.test.ts`), +61 / -5:
- `095a5e26c00598cd52c17cd87b2d13803a72561c` (`riverbed#136 pre-PR review 1 finding 1: the test stand-in ignored sort direction and put null first`)
**Reviewed against:** `docs/reviews/riverbed-136/pre-pr-review-1.md` (Finding 1, its brief, Approach decisions, and Remediation closure table), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and `~/.claude/docs/review/recheck.md`
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Fix-commit surface & closure table parity | `git log --reverse --format='%H %s' 3c16b9b7a051c8caab0c67c7c3c0dc9dfea4858d..HEAD --grep "pre-PR review 1 finding"` compared against `pre-pr-review-1.md` Remediation table; all cited SHAs verified with `git cat-file -t` | Match: exact 1 fix commit (`095a5e2`); `016be0f` appends only the remediation record to `pre-pr-review-1.md` |
| Preserved repro (Finding 1) | `pnpm exec vitest run --config docs/reviews/riverbed-136/repro/review-1.vitest.config.ts --root .` | **Pass** (2/2 passed: `Finding 1a` unmodelled sort rejection, `Finding 1b` null tiebreak ordering) |
| Added regression tests (HEAD and parent red check) | `pnpm exec vitest run src/lib/__fixtures__/payloadStandIn.test.ts` on HEAD, plus running the same 6 tests in `mktemp -d` against `git show 095a5e2^:src/lib/__fixtures__/payloadStandIn.ts` | **Pass** (6/6 passed on HEAD; 6/6 failed red against `095a5e2^`) |
| Finding 1 trigger mutation check | Mutated `src/app/app-reader.recently-read.ts:24` in `mktemp -d` to `.sort({ readAt: 1, item: 1 })` against HEAD `payloadStandIn.ts` and ran `app-reader.recently-read.test.ts` | **Pass** (6/11 failed with `Error: unmodelled sort: {"readAt":1,"item":1}`; the 5 passing tests are the `mongo: false` Local API fallback cases) |
| Differential regression check (`095a5e2^` vs HEAD) | Temp Vitest harness in `mktemp -d` comparing `git show 095a5e2^:src/lib/__fixtures__/payloadStandIn.ts` against HEAD on valid `{ readAt: -1, item: -1 }` sorts across distinct dates, tied batch dates, null `readAt`, other-user rows, limits, empty store, and single-doc store | **Pass** (1/1 passed: identical outputs across all valid descending inputs) |
| All `payloadStandIn` caller suites | `pnpm exec vitest run src/lib/__fixtures__/payloadStandIn.test.ts src/app/app-reader.recently-read.test.ts src/app/app-reader.projections.test.ts src/app/app-items.mark-all.test.ts src/functions/readerBootstrap.functions.test.ts src/lib/pollFeedsConcurrency.test.ts src/lib/sharedLinks.test.ts src/lib/unreadSummaryAggregation.test.ts` | **Pass** (8 files, 85 tests) |
| Full unit test suite | `pnpm exec vitest run --reporter=dot` | **Pass** (168 files, 2,376 tests, exit 0) |
| Typecheck & typed lint | `pnpm typecheck && pnpm lint` | **Pass** (0 errors, exit 0) |
| CI source gates & policy scan on `095a5e2` | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs`, and filtered added-line diff scan on `095a5e2 -- src/` | **Pass** (all 3 gates exit 0; 0 `void`, 0 `eslint-disable`, and 0 em-dashes added; `payloadStandIn.test.ts:6-7` includes the required `WHAT THIS CANNOT OBSERVE.` note naming `node scripts/gate-recently-read.mjs`) |
| Live Mongo / Playwright gate (`scripts/gate-recently-read.mjs`) | Not run locally (requires running lane dev server with `ALLOW_LOOPBACK_FETCH=1`, Mailpit, and MongoDB; infrastructure not started per review rules) | Not run locally; must be confirmed green in the lane before merge |

**Overall:** The single MEDIUM blocker from `pre-pr-review-1.md` (Finding 1) is cleanly closed by `095a5e2`, proved by the preserved repro (`review-1.repro.test.ts`), the 6 new regression tests (`payloadStandIn.test.ts`, verified red on `095a5e2^`), and the route-sort mutation check (all 6 `mongo: true` tests now fail with `unmodelled sort`). No regressions were introduced across `payloadStandIn.ts` or any of its 8 caller suites, and typecheck, lint, source gates, and all 2,376 unit tests pass. The 2 LOW findings from review 1 (Findings 2 and 3) were intentionally deferred and remain optional follow-ups; confirm live `node scripts/gate-recently-read.mjs` and the issue #136 AC 6 before/after query timing in the PR description.

## Prior-review closure

- **Fully fixed (1 of 1 worked MEDIUM):**
  - **Finding 1 (MEDIUM)**, closed by `095a5e26c00598cd52c17cd87b2d13803a72561c`: `newestFirst(order)` in `src/lib/__fixtures__/payloadStandIn.ts:107-121` now rejects empty sort objects and any key whose direction is not `-1` with `unmodelled sort: ${JSON.stringify(order)}`, runs inside `timed(...)` before comparing rows (so even empty or single-row stores reject unmodelled sorts), and coalesces `null`/`undefined` to `''` so null and missing tiebreak values sort after valid ObjectIds and dates. Preserved repros `Finding 1a` and `Finding 1b` pass, all 6 tests in `src/lib/__fixtures__/payloadStandIn.test.ts` pass (and fail red on `095a5e2^`), and mutating `src/app/app-reader.recently-read.ts:24` to `.sort({ readAt: 1, item: 1 })` now fails all 6 `mongo: true` tests in `src/app/app-reader.recently-read.test.ts`.
- **Partially fixed:** 0.
- **Untouched / deferred (2 LOWs, explicitly outside this remediation pass):** Findings 2 (`scripts/gate-recently-read.mjs:206-222` `system.profile` cleanup and stale-entry scoping) and 3 (`src/app/app-reader.recently-read.ts:13-14` comment hygiene).

## Approach decisions

Carried forward unchanged from `docs/reviews/riverbed-136/pre-pr-review-1.md`:

- **Direct Mongoose read with Local API fallback (`newestReads`):** Mirrors `src/lib/unreadSummary.ts` (`readActedItemIds`) and `src/lib/bulkItemStates.ts`: reads `item-states` through `payload.db.collections['item-states']` with `model.base.Types.ObjectId` when the Mongoose adapter is active, and falls back to `payload.find` with `overrideAccess: false, req` otherwise; items always load through `payload.find` with `overrideAccess: false, req`.
- **Fail-closed stand-in query evaluation (`payloadStandIn.ts`):** Every clause evaluator in `payloadStandIn.ts` (`matchesWhere`, `matchesMongo`, `runPipeline`, `project`, and `newestFirst` via `095a5e2`) throws `unmodelled ...` on any operator, projection, or sort direction it does not explicitly model (`.claude/rules/no-test-database.md`), and compares nullable values with `?? ''` so `null`/`undefined` sort last in descending order (`compare` at `:164` and `newestFirst` at `:115-116`).

## Confirmed Issues

No confirmed issues.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `newestFirst` (`src/lib/__fixtures__/payloadStandIn.ts:107-121`) and `item-states.find(...).sort(...)` (`:202-212`) on all valid descending sorts and direct callers — cleared: differential check against `095a5e2^` confirmed identical outputs on distinct dates, tied batch dates, null `readAt`, other-user rows, limit slices, empty store, and single-doc store; widening `sort`'s parameter annotation from `Record<string, -1>` to `Record<string, unknown>` is type-safe and all 8 caller suites (85 tests) plus `pnpm typecheck` pass.
- `newestFirst` on empty (`[]`) or single-row stores with an invalid sort — cleared: `newestFirst(order)` is invoked eagerly to build the comparator before `Array.prototype.sort` runs, so invalid or empty sort specs reject `.lean()` regardless of store size.
- `src/lib/__fixtures__/payloadStandIn.test.ts` conformance with `.claude/rules/no-test-database.md` — cleared: carries the `WHAT THIS CANNOT OBSERVE.` header at `:6-7` naming `node scripts/gate-recently-read.mjs`, and all 6 cases fail red on `095a5e2^`.

## Minor / nits

None.

## Test quality

- **Tests added in fix commits:** 6 cases in `src/lib/__fixtures__/payloadStandIn.test.ts` (5 `it.each` cases rejecting ascending, mixed, string-direction, and empty sort objects; 1 case proving both `null` and missing `item` values sort after valid ObjectIds on a tied `readAt`).
- **Tautology shapes / removal tests found:** 0. All 6 cases fail red against `095a5e2^` and pass on HEAD, and the file complies with `.claude/rules/no-test-database.md`.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (168 files / 2,376 tests), `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all pass. Confirm `node scripts/gate-recently-read.mjs` (and the reader suite) passes against a live lane server and MongoDB before merge.
- **Commit hygiene:** Commit `docs/reviews/riverbed-136/pre-pr-review-2.md` with subject `riverbed#136 pre-PR review 2` if preserving the review trail; decide whether deferred LOW Findings 2 and 3 from review 1 will be filed as follow-up tickets or left as-is.
- **Likely reviewer asks:** Include the before/after query time and history size in the PR description per issue #136 AC 6 ("The PR gives the query time before and after with the size of the history it was measured on"), along with the live `gate-recently-read.mjs` pass output.

## Verdict

**Ready to open a PR** (with optional follow-ups for the 2 deferred LOW findings from review 1, and subject to live `node scripts/gate-recently-read.mjs` passing in the lane plus the AC 6 before/after query measurement in the PR description). Finding 1 (MEDIUM) from `pre-pr-review-1.md` is closed with zero confirmed regressions (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW).
