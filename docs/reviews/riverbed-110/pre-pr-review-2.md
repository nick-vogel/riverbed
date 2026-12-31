# Pre-PR review: riverbed#110 Stop a refresh, a synced save, Retry and Remove loading records nobody uses (re-check of review 1)

**Branch:** `riverbed-110-lean-reads` vs `origin/main` (merge-base `bc6cbd3ae1c60095adbcec4b63eb3443419e7a49`, `Merge pull request #140 from nick-vogel/riverbed-133-outbox-hidden-tab`)
**Reviewed at:** HEAD `4033d8d6933f64e6380c549fb95fdb61baea870b` (`riverbed#110 pre-PR review 1: record the fix of finding 1`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc); branch total 10 files, +459 / -13
**Re-checked doc:** `docs/reviews/riverbed-110/pre-pr-review-1.md` (added at `3f00e7729c6edb74e7f3f7fdb65767c504cba9b9`, `riverbed#110 pre-PR review 1`)
**Scope (fix commits since `3f00e7729c6edb74e7f3f7fdb65767c504cba9b9`):** 1 fix commit (matches the Remediation table in `pre-pr-review-1.md`), 3 files (`src/app/_frontend/readerServerAdapter.reads.test.ts`, `src/lib/pollFeedsReads.test.ts`, `src/test/countingPayload.ts`), +18 / -7:
- `fcff5e413877cb2e3b79ba8ffd89cf79548a700a` (`riverbed#110 pre-PR review 1 finding 1: name the gates that cover Retry, Remove and a refresh`)
**Reviewed against:** `docs/reviews/riverbed-110/pre-pr-review-1.md` (Finding 1, its brief, Approach decisions, and Remediation closure table), `.claude/rules/no-test-database.md`, and `~/.claude/docs/review/recheck.md`
**Date:** 2026-12-31
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Fix-commit surface & closure table parity | `git log --reverse --format='%H %s' 3f00e7729c6edb74e7f3f7fdb65767c504cba9b9..HEAD --grep "pre-PR review 1 finding"` compared against `pre-pr-review-1.md` Remediation table; all cited SHAs verified with `git cat-file -t` | Match: exact 1 fix commit (`fcff5e4`); `4033d8d` appends only the remediation record to `pre-pr-review-1.md` |
| Finding 1 proof (parent vs HEAD) | `git grep -n 'gate-outbox-view\|gate-kick-refresh'` on `fcff5e4^` vs HEAD across `src/app/_frontend/readerServerAdapter.reads.test.ts`, `src/lib/pollFeedsReads.test.ts`, and `src/test/countingPayload.ts`; verified all 6 named gate scripts exist under `scripts/` | **Pass** (0 matches on `fcff5e4^`; matches all 3 files on HEAD; all 6 scripts exist on disk) |
| Finding 1 rule & brief compliance | Read full diff of `fcff5e4` and surrounding lines of all 3 changed files against `.claude/rules/no-test-database.md` and Finding 1's Design intent, Full surface, Must preserve, and Do not touch | **Pass** (comment-only diff; `WHAT THIS CANNOT OBSERVE.` and covering gates present in all 3 files; `rest()` / `handleEndpoints` route-mount and Mongo update/delete `select` caveats stated in `countingPayload.ts`; all 3 prior gate names preserved; zero em-dashes added) |
| Existing tests touching changed files | `pnpm exec vitest run src/app/_frontend/readerServerAdapter.reads.test.ts src/lib/pollFeedsReads.test.ts src/lib/updateUnackedSave.test.ts src/app/app-items.mark.test.ts src/app/app-save.reads.test.ts` | **Pass** (5 files, 27 tests, exit 0) |
| Typecheck & typed lint | `pnpm typecheck && pnpm lint` | **Pass** (0 errors, exit 0) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs`, `node scripts/gate-optimistic-sources.mjs` | **Pass** (all 4 exit 0; 0 em-dashes across 11 added string literals) |
| Live Mongo / browser gates (`gate-outbox-view.mjs`, `gate-kick-refresh.mjs`, `gate-outbox-doc.mjs`, `gate-poll.mjs`, `gate-save.mjs`, `gate-optimistic-mark.mjs`) | Not re-run locally during this re-check (no-infrastructure rule; `fcff5e4` changed comments only, and `pre-pr-review-1.md` Remediation records a 6/6 pass against the lane's server and database) | Not re-run locally |

**Overall:** The single MEDIUM blocker from `pre-pr-review-1.md` (Finding 1) is cleanly closed by `fcff5e4`. Both new stand-in test files (`readerServerAdapter.reads.test.ts` and `pollFeedsReads.test.ts`) now carry explicit `WHAT THIS CANNOT OBSERVE.` notes naming their covering live-Mongo gates (`gate-outbox-view.mjs`, `gate-poll.mjs`, and `gate-kick-refresh.mjs`), and `countingPayload.ts` states the `rest()` / `handleEndpoints` route-mount and Mongo `select` limits while listing all six covering gates. Because `fcff5e4` modifies comments only and typecheck, lint, all four CI source gates, and all five `countingPayload` test suites (27 tests) pass, no regressions were introduced. Finding 2 (LOW) from review 1 was intentionally deferred and remains an optional follow-up.

## Prior-review closure

- **Fully fixed (1 of 1 worked MEDIUM):**
  - **Finding 1 (MEDIUM)**, closed by `fcff5e413877cb2e3b79ba8ffd89cf79548a700a`: `src/test/countingPayload.ts:24-32` now documents that `rest()` calls Payload's `handleEndpoints` directly (proving neither `/api` route mounting nor how Mongo applies `select` to an update or delete) and names all six covering live-Mongo gates (`gate-optimistic-mark.mjs`, `gate-save.mjs`, `gate-poll.mjs`, `gate-kick-refresh.mjs`, `gate-outbox-doc.mjs`, and `gate-outbox-view.mjs`); `src/app/_frontend/readerServerAdapter.reads.test.ts:10-12` adds `WHAT THIS CANNOT OBSERVE.` naming `node scripts/gate-outbox-view.mjs`; and `src/lib/pollFeedsReads.test.ts:13-15` adds `WHAT THIS CANNOT OBSERVE.` naming `node scripts/gate-poll.mjs` and `node scripts/gate-kick-refresh.mjs`. All 6 script paths exist under `scripts/`, and the Finding 1 proof grep moved from 0 matches on `fcff5e4^` to matching all 3 files on HEAD.
- **Partially fixed:** 0.
- **Untouched / deferred (1 LOW, explicitly outside this MEDIUM-and-above remediation pass):** Finding 2 (`src/test/countingPayload.ts:128-138`, `countingPayload.rest(user)` mutating shared `payload.authStrategies` eagerly; repro preserved at `docs/reviews/riverbed-110/repro/rest-auth-isolation.repro.test.ts`).

## Approach decisions

Carried forward unchanged from `docs/reviews/riverbed-110/pre-pr-review-1.md`:

- Pinning read counts and REST projections on a route or library function: drive real Payload over `src/test/countingPayload.ts` with seeded related rows so removing `depth: 0` or `select[id]=true` fails the test (carried forward from `riverbed#102`).
- Disclosing stand-in limits for `countingPayload` tests (`no-test-database`): `src/test/countingPayload.ts` states the shared adapter and `handleEndpoints` limits (including that `rest()` does not prove TanStack Start's `/_payload/api/$` route mount), and each test file names the specific `scripts/gate-*.mjs` gate covering the flows it exercises against real Mongo.

## Confirmed Issues

No confirmed issues.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Comment-only diff in `fcff5e4` across `src/app/_frontend/readerServerAdapter.reads.test.ts:6-12`, `src/lib/pollFeedsReads.test.ts:9-15`, and `src/test/countingPayload.ts:24-32` — cleared: zero executable lines changed, zero em-dashes added, and all 5 `countingPayload` suites (27 tests), `pnpm typecheck`, `pnpm lint`, and all 4 CI source gates pass.
- Deviation from review 1's recommended diff in `src/lib/pollFeedsReads.test.ts:10-11` (keeping the sentence "A poll ignores what each of its writes answers, so none of them loads the feed or the domain behind the row.") — cleared: the sentence remains accurate and explains the poll tests' invariant while the new `WHAT THIS CANNOT OBSERVE.` block at lines 13-15 satisfies `.claude/rules/no-test-database.md`.
- Untouched files named in Finding 1's Full surface and Do not touch (`src/lib/updateUnackedSave.test.ts`, `src/app/app-items.mark.test.ts`, `src/app/app-save.reads.test.ts`) — cleared: all three were left untouched as specified.

## Minor / nits

None.

## Test quality

- **Tests added or modified in fix commits:** 0 (`fcff5e4` updates `WHAT THIS CANNOT OBSERVE.` comments only; all 27 existing tests across the 5 `countingPayload` suites pass).
- **Tautology shapes / removal tests found:** 0.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, all 4 CI source gates (`gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, `gate-capture-consumers.mjs`, `gate-optimistic-sources.mjs`), and all 5 `countingPayload` test suites (27 tests) pass on HEAD `4033d8d` (full 2,616-test unit suite and 6/6 live Mongo gates were recorded green after `fcff5e4` in `pre-pr-review-1.md`).
- **Commit hygiene:** Commit `docs/reviews/riverbed-110/pre-pr-review-2.md` with subject `riverbed#110 pre-PR review 2` if preserving the review trail; decide whether deferred LOW Finding 2 from review 1 (`countingPayload.rest(user)` auth isolation) will be tracked as a follow-up ticket or left as-is.
- **Likely reviewer asks:** Note in the PR description that the 6 live Mongo gates (`gate-outbox-view`, `gate-kick-refresh`, `gate-outbox-doc`, `gate-poll`, `gate-save`, `gate-optimistic-mark`) passed against the lane's server and database.

## Verdict

**Ready to open a PR** (with optional follow-up for deferred LOW Finding 2 from review 1). Finding 1 (MEDIUM) from `pre-pr-review-1.md` is closed with zero confirmed regressions (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW).
