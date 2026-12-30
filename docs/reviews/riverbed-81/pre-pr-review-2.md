# Pre-PR review: riverbed#81 Bring feed icons back everywhere but the stories (re-check of review 1)

**Branch:** `riverbed-81-feed-icons` vs `origin/main` (merge-base `c8dfd7b3e926554ea678a29542f850d040dea6fe`, `Merge pull request #80 from nick-vogel/bound-article-work`)
**Reviewed at:** HEAD `15e075ff9fbea62bbdb0f50b47bc01a191b58482` (`riverbed#81 pre-PR review 1 finding 1: the new icon module was not in the shared reader's manifest`), clean working tree (0 uncommitted files, 0 untracked files; branch total vs merge-base: 15 files, +369 / −66)
**Re-check of:** `docs/reviews/riverbed-81/pre-pr-review-1.md` (added at `ad7fa306fea227e55c4b703ca1a62571a0dd6159`, `riverbed#81 pre-PR review 1`)
**Scope (fix commits):** `15e075ff9fbea62bbdb0f50b47bc01a191b58482` (`riverbed#81 pre-PR review 1 finding 1: the new icon module was not in the shared reader's manifest`) — 2 files changed (`src/app/_frontend/reader-modules.json`, `scripts/gate-demo-modules.mjs`), +2 / −1. Note: `docs/reviews/riverbed-81/pre-pr-review-1.md` has no appended remediation closure table, so this re-check uses the `git log` fix-commit list after `ad7fa306fea227e55c4b703ca1a62571a0dd6159`.
**Reviewed against:** `docs/reviews/riverbed-81/pre-pr-review-1.md` (Finding 1 remediation brief, Must preserve, Do not touch, and Proof).
**Date:** 2026-12-29
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Finding 1 parent oracle (`15e075f^`) | `READER_MANIFEST=<tmp>/parent-manifest.json node scripts/gate-module-boundary.mjs` (`git show 15e075f^:src/app/_frontend/reader-modules.json` in `mktemp -d`) | **Fail (exit 1)** on `AC 1(b)` naming `src/app/_frontend/reader/FeedIcon.tsx` (confirms pre-fix failure) |
| Module boundary gate (HEAD) | `node scripts/gate-module-boundary.mjs` | **Pass (exit 0)**: all 23 manifest modules pass AC 1(a)-(f), AC 3, AC 4(a), AC 26(a), and AC 27 (17 unique `rendersDom` testids; both `reader.tsx` and `demo.tsx` reach all 23 modules) |
| Live gate: demo modules (HEAD) | `node scripts/gate-demo-modules.mjs` against this lane's running dev server (`:3085`) | **Pass (exit 0)**: `KNOWN_SHARED_TESTIDS` unchanged (`open-item`, `unread-item`); all 17 `rendersDom` modules reached on `/demo`, including `FeedIcon.tsx renders (feed-favicon) on load (2 node(s))` |
| Live gate: demo reading (HEAD, manifest consumer) | `node scripts/gate-demo-reading.mjs` against this lane's running dev server (`:3085`) | **Pass (exit 0)**: AC 8 bare-`104` scan over manifest modules and all reading assertions pass |
| Modified script syntax | `node --check scripts/gate-demo-modules.mjs` | **Pass (exit 0)** |
| Em-dash oracle gate | `node scripts/gate-emdash-oracle.mjs` | **Pass (exit 0)**: all 10 legs pass, 20 added string literals checked on branch |
| Typecheck | `pnpm typecheck` | **Pass (exit 0)** |
| Typed lint | `pnpm lint` | **Pass (exit 0)** |
| Unit tests (full suite) | `pnpm exec vitest run` | **Pass (exit 0)**: 166 test files, 2,362 tests passed |
| Regression audit of `15e075f` and consumers | Inspected `git show 15e075f` and `git grep` of all consumers of `reader-modules.json` (`gate-module-boundary.mjs`, `gate-demo-modules.mjs`, `gate-demo-reading.mjs`) | **Pass**: all 22 prior manifest entries and testids untouched; `FeedIcon.tsx` and `REQUIRED_MODULES` untouched per `Do not touch`; no regressions in any consumer |
| Visual browser check (light/dark, desktop/phone) | Not run (outside `--recheck` scope) | Issue #81 lists a manual browser pass in both themes, desktop and phone |

**Overall:** Finding 1 (MEDIUM) from `pre-pr-review-1.md` is fully closed by `15e075f`: `src/app/_frontend/reader/FeedIcon.tsx` is registered in `src/app/_frontend/reader-modules.json` with `rendersDom: true` and `testid: "feed-favicon"`, and `scripts/gate-demo-modules.mjs` asserts `feed-favicon` on load. Both `gate-module-boundary.mjs` (23/23 modules) and live `gate-demo-modules.mjs` (17/17 `rendersDom` modules) now pass alongside `gate-demo-reading.mjs`, typecheck, lint, `gate-emdash-oracle.mjs`, and all 2,362 unit tests, with zero regressions. Finding 2 (LOW) from review 1 was left untouched and can ship as a follow-up.

## Prior-review closure

From `docs/reviews/riverbed-81/pre-pr-review-1.md` (2 findings: 1 MEDIUM, 1 LOW; no appended remediation closure table in review 1, so verified against `git log` fix commits after `ad7fa30`):

- **Fully fixed (1 of 2):**
  - **Finding 1 (MEDIUM)** — closed by `15e075ff9fbea62bbdb0f50b47bc01a191b58482` (`riverbed#81 pre-PR review 1 finding 1: the new icon module was not in the shared reader's manifest`). Matches the recommended diff verbatim, respects `Must preserve` and `Do not touch`, and turns both `node scripts/gate-module-boundary.mjs` (23/23 modules, 17 `rendersDom` testids) and `node scripts/gate-demo-modules.mjs` (17/17 reached, `FeedIcon.tsx` renders 2 `feed-favicon` nodes on load) green without growing `KNOWN_SHARED_TESTIDS`.
- **Partially fixed (0 of 2):** None.
- **Untouched / deferred as LOW (1 of 2):**
  - **Finding 2 (LOW)** — untouched (`scripts/gate-demo-shell.mjs:176` still checks `icon.complete && icon.getBoundingClientRect().width > 0` without `icon.naturalWidth > 0`). Non-blocking follow-up.

## Approach decisions

- **Shared reader manifest and demo module coverage:** `src/app/_frontend/reader/FeedIcon.tsx` is registered in `src/app/_frontend/reader-modules.json` as `{ "path": "src/app/_frontend/reader/FeedIcon.tsx", "rendersDom": true, "testid": "feed-favicon" }` and verified on load in `scripts/gate-demo-modules.mjs:140`, matching existing shared helper components (`EmptyState.tsx`, `GridCard.tsx`) while keeping `REQUIRED_MODULES` in `gate-module-boundary.mjs` and `KNOWN_SHARED_TESTIDS` in `gate-demo-modules.mjs` unchanged. Carried forward from `pre-pr-review-1.md` and matched by `15e075f`.

## Confirmed Issues

None.

## Needs Further Investigation

None. (Issue #81's manual light/dark desktop and phone browser QA remains outside automated review.)

## Reviewed and Dismissed

- `src/app/_frontend/reader-modules.json:31` (`"testid": "feed-favicon"` when a feed has no icon or fails to load) — on `/demo`, both fixture feeds carry valid inline `data:` URI SVGs in `FIXTURE_FAVICONS`, so `FeedIcon` deterministically renders 2 `data-testid="feed-favicon"` nodes on load (`gate-demo-modules.mjs` proved `2 node(s)`), and no other manifest module renders `feed-favicon`.
- `scripts/gate-demo-modules.mjs:140` (`present('feed-favicon', 'on load')` ordering relative to `waitForSelector('[data-testid="unread-item"]')`) — fixture feeds render synchronously in the sidebar on load; `gate-demo-modules.mjs` exited 0 with `2 node(s)` and did not disturb any subsequent layout, sheet, save, outbox, history, or empty-state checks.
- Consumers of `src/app/_frontend/reader-modules.json` — verified via `git grep` that only `gate-module-boundary.mjs`, `gate-demo-modules.mjs`, and `gate-demo-reading.mjs` parse the manifest; all three pass on HEAD, and none hardcodes the previous count of 22 modules or 16 `rendersDom` modules.

## Minor / nits

None.

## Test quality

Tests added by fix: 1 live Playwright runtime coverage assertion (`'feed-favicon'` added to the on-load `present` list in `scripts/gate-demo-modules.mjs:140`) and 0 Vitest unit tests · green against `$BASE`: not applicable (re-check scope; `FeedIcon.tsx` did not exist at `$BASE` and `gate-module-boundary.mjs` fails red against `15e075f^`'s manifest) · removal tests found: 0 · tautology shapes found: 0. The new assertion drives the real `/demo` page and verifies `FeedIcon.tsx` mounts live `data-testid="feed-favicon"` nodes on load.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (166 files, 2,362 tests), `node scripts/gate-module-boundary.mjs`, `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-demo-modules.mjs`, and `node scripts/gate-demo-reading.mjs` all pass.
- **Commit hygiene:** Working tree was clean at `15e075ff9fbea62bbdb0f50b47bc01a191b58482` before this re-check; only `docs/reviews/riverbed-81/pre-pr-review-2.md` was added. Commit the doc with `riverbed#81 pre-PR review 2` if tracking review docs on the branch.
- **Likely reviewer asks:** Confirmation of the manual light/dark desktop and phone browser pass requested in issue #81, and whether Finding 2 (LOW, `scripts/gate-demo-shell.mjs:176`) will be tightened or tracked as a follow-up.

## Verdict

**Ready to open a PR with follow-ups.** Finding 1 (MEDIUM) from `pre-pr-review-1.md` is fully closed in `15e075f` and proved by execution across all three manifest gates, typecheck, lint, and the full unit test suite with zero regressions. Finding 2 (LOW) from review 1 remains untouched as a non-blocking follow-up.
