# Pre-PR review: riverbed#102 Stop marks, saves and poll writes loading records nobody uses (re-check)

**Branch:** `riverbed-102-fewer-reads` vs `origin/main` (merge-base `ddb148d8616511a3262b5f3f43dc59d02676f056`, `Merge pull request #88 from nick-vogel/riverbed-86-test-purge`)
**Reviewed at:** HEAD `a19009e46ec4dd252fa5a8e23cd3a82909f7cc6e` (`riverbed#102 pre-PR review 1 closure`), clean working tree (0 uncommitted files, 0 untracked files before writing this review doc), 14 files total on branch (+798 / -8)
**Delta under review:** Re-check of `docs/reviews/riverbed-102/pre-pr-review-1.md` (added at `ae12d43d66c447ce143a25ae70f8df4146311278`, `riverbed#102 pre-PR review 1`), scoped to its 1 fix commit: `2ec735baab73d441e2d033d673447aec415421d1` (`riverbed#102 pre-PR review 1 finding 1: two depth options in app-save.ts had no test`; 1 file changed, +40 / -0). Commit `a19009e46ec4dd252fa5a8e23cd3a82909f7cc6e` only appended the remediation table and approach decisions to `docs/reviews/riverbed-102/pre-pr-review-1.md` (+18 / -0).
**Reviewed against:** `docs/reviews/riverbed-102/pre-pr-review-1.md` (re-check of fixed findings and regression check on fix commits)
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Re-check commit surface vs closure table | `git log --reverse --format='%H %s' ae12d43..HEAD --grep "pre-PR review 1 finding"`, `git show 2ec735b`, `git show --stat a19009e`, `git cat-file -t` on all cited SHAs | Pass: 1 fix commit (`2ec735b`, `src/app/app-save.reads.test.ts` +40 / -0), matching `pre-pr-review-1.md`'s closure table; `a19009e` touched only `pre-pr-review-1.md` |
| Finding 1 closure: `depth: 0` mutation proofs | Executed isolated Vitest mutation probes in `mktemp -d` (no worktree edits) removing `depth: 0` one site at a time from `src/app/app-save.ts` lines 58, 151, 210, 227, and 240 against `src/app/app-save.reads.test.ts` | Pass: removing `depth: 0` at line 58 fails `loads no user when the reader has a custom capture template` (`"find users": 1`); removing `depth: 0` at line 240 fails `loads no related record when it loses the race for a first save` (`"find items": 4`); removing `depth: 0` at lines 151, 210, and 227 also fails `app-save.reads.test.ts` |
| Parent vs HEAD regression check | Ran `2ec735b^:src/app/app-save.reads.test.ts` via isolated Vitest load hook in `mktemp -d` (3/3 pass) and HEAD `src/app/app-save.reads.test.ts` + `src/app/app-save.test.ts` | Pass: all 3 prior tests in `app-save.reads.test.ts` are untouched and pass alongside both new tests (5/5); `src/app/app-save.test.ts` passes (17/17) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0) |
| Typed lint & `void` / `eslint-disable` scan | `pnpm lint` (`eslint .`) and `git show 2ec735b -- 'src/'` scan for `\bvoid\b\|eslint-disable` | Pass (exit 0; 0 matches) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | Pass (all 3 exit 0) |
| Unit tests (full suite) | `pnpm test` (`node scripts/with-env.mjs test`) | Pass (170 files, 2,365 tests, exit 0) |
| Live MongoDB / browser gates (`gate-optimistic-mark`, `gate-save`, `gate-poll`) | Not run (requires local dev server, MongoDB, and Mailpit infrastructure; `2ec735b` changes only a unit test file) | Not run |

**Overall:** Finding 1 (MEDIUM) from `pre-pr-review-1.md` is closed and proved by execution: removing `depth: 0` from `src/app/app-save.ts:58` (`capture-templates`), `src/app/app-save.ts:240` (lost-race `saves` update), or any of the other three `depth: 0` sites in `src/app/app-save.ts` now turns `src/app/app-save.reads.test.ts` red. Fix commit `2ec735b` modifies only `src/app/app-save.reads.test.ts` (+40 / -0), introduces no regressions, and passes `pnpm typecheck`, `pnpm lint`, all 3 CI source gates, and all 2,365 unit tests. The branch is ready to open a PR, with the two deferred LOW findings from round 1 left as optional follow-ups.

## Prior-review closure

Reviewing `docs/reviews/riverbed-102/pre-pr-review-1.md` (1 MEDIUM, 2 LOW):

- **Fully fixed (1 of 1 worked):**
  - Finding 1 (MEDIUM, `app-save.reads.test.ts` missing `depth: 0` coverage on `capture-templates` and lost-race `saves` update): fixed in `2ec735baab73d441e2d033d673447aec415421d1`. Both new tests assert exact read behaviour and stricter functional assertions (custom template front-of-note rendering and lost-race winner row preserving `suggestedFilename` while updating `why`), and both fail when their target `depth: 0` is removed.
- **Partially fixed (0):** None.
- **Untouched / deferred (2 of 2 below MEDIUM):**
  - Finding 2 (LOW, `createOrRecoverFromRace.ts:63` recovery lookup still runs a `count` query): intentionally deferred (below MEDIUM), stays open for optional follow-up.
  - Finding 3 (LOW, `countingPayload.ts:33-37` `pick` silently inverts exclude-mode `select`): intentionally deferred (below MEDIUM), stays open for optional follow-up.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Finding 1 closure (`src/app/app-save.reads.test.ts:89-127`, commit `2ec735b`): proved closed by isolated mutation runs in `mktemp -d`; removing `depth: 0` from `src/app/app-save.ts:58` fails `loads no user when the reader has a custom capture template` with `"find users": 1`, and removing `depth: 0` from `src/app/app-save.ts:240` fails `loads no related record when it loses the race for a first save` with `"find items": 4` (plus `"find users"`). Removing `depth: 0` from lines 151, 210, or 227 also fails `app-save.reads.test.ts`.
- Regression check on `2ec735b`: the commit adds two tests to `src/app/app-save.reads.test.ts` with zero edits to production code or existing tests; all 3 pre-existing tests pass unchanged (identical to parent `2ec735b^`), `src/app/app-save.test.ts` (17 tests) and the full unit suite (170 files, 2,365 tests) pass, and `pnpm typecheck`, `pnpm lint`, `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all exit 0.
- `a19009e46ec4dd252fa5a8e23cd3a82909f7cc6e` (`riverbed#102 pre-PR review 1 closure`): verified via `git show --stat` that it only appended the remediation closure table and approach decisions to `docs/reviews/riverbed-102/pre-pr-review-1.md`.

## Minor / nits

None.

## Test quality

- **Tests added in re-check scope (`2ec735b`):** 2 in `src/app/app-save.reads.test.ts` (suite grew from 2,363 to 2,365 tests).
- **Red against defect:** Both new tests fail when their respective `depth: 0` option (`src/app/app-save.ts:58` and `src/app/app-save.ts:240`) is removed, proved via isolated mutation execution in `mktemp -d`.
- **Tautology shapes / removal tests found:** 0.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm test` (170 files, 2,365 tests), `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all pass.
- **Commit hygiene:** Working tree was clean on `a19009e` before this re-check. Commit this review doc with `riverbed#102 pre-PR review 2` if keeping review docs on the branch.
- **Likely reviewer asks:** Same as round 1 (keeping `depth: 1` on `src/app/app-save.ts:43` so captures preserve `source: feed.title`, and tracking the two deferred LOW findings as follow-ups if desired).

## Verdict

**Ready to open a PR** (with optional follow-ups for the two deferred LOW findings from `pre-pr-review-1.md`). 0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW findings in this re-check; Finding 1 (MEDIUM) is verified closed with no regressions.
