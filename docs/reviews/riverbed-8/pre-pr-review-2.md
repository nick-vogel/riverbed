# Pre-PR review: riverbed#8 Put the reading first in the reader, article, Save and Outbox (re-check of review 1)

**Branch:** `riverbed-8-valley-reader` vs `origin/main` (merge-base `a93e9311e560b60f2df4835e0ab14aaf63f81819`)
**Reviewed at:** HEAD `5ada1b048f93dba858c9199296ff961ac0c87a5b` (`riverbed#8 pre-PR review 1 closure`) + 0 files with uncommitted changes (branch total: 33 files, +2010 / −557)
**Re-check of:** `docs/reviews/riverbed-8/pre-pr-review-1.md` (added at `6b65549c38b1fc82f79559517ff103f769cfcc48`, `riverbed#8 pre-PR review 1`)
**Scope (fix commits):** `de6468e1357589a6b31bcb40a15c8b92f60f07c8` (`riverbed#8 pre-PR review 1 finding 1: an open note survived paging away`) — 3 files changed (`SavePrompt.tsx`, `demoReading.test.tsx`, `gate-reading-first.mjs`), +50 / −6. Matches the closure table in `pre-pr-review-1.md` (commit `5ada1b048f93dba858c9199296ff961ac0c87a5b` updates only `pre-pr-review-1.md`).
**Reviewed against:** `docs/reviews/riverbed-8/pre-pr-review-1.md` (Finding 1 remediation brief, Must preserve, Do not touch, and Approach decisions).
**Date:** 2026-12-26
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Preserved Finding 1 repro | `pnpm exec vitest run -c docs/reviews/riverbed-8/repro/vitest.config.mjs -t "Finding 1"` | Pass (1 passed, 2 skipped; previously failed red on `edd8593`) |
| Added regression test & reading suite | `pnpm exec vitest run src/app/_frontend/demoReading.test.tsx` | Pass (17/17 tests, including `closes the note when you page away, and keeps the words for the next Save`) |
| Full unit test suite | `pnpm exec vitest run` | Pass (119 test files, 1755 tests passed) |
| Typecheck | `pnpm typecheck` | Pass (exit 0) |
| Typed lint | `pnpm lint` | Pass (exit 0) |
| Reader module boundary | `node scripts/gate-module-boundary.mjs` | Pass (`reader.tsx` and `demo.tsx` both reach 22/22 manifest modules) |
| Em-dash oracle | `node scripts/gate-emdash-oracle.mjs` | Pass (10/10 legs, 196 added string literals checked, 0 em-dashes) |
| Optimistic mutation sources | `node scripts/gate-optimistic-sources.mjs` | Pass (AC 7, AC 21, AC 22 all pass) |
| Regression audit of `de6468e` and direct callers | Line-by-line state-transition trace of `useSavePrompt` (`SavePrompt.tsx:43-55`) across all `openId` transitions and grep-verified callers (`reader.tsx`, `demo.tsx`, `ReaderArticleSheet.tsx`) | Pass (no behavioral regressions; `Do not touch` respected) |
| Live Playwright gate (`scripts/gate-reading-first.mjs`, including new check `(j)`) | Not run | Requires live dev server, MongoDB, and Mailpit infrastructure (not started during review; closure table in `pre-pr-review-1.md` records check `(j)` red→green during remediation) |

**Overall:** Finding 1 (MEDIUM) from `pre-pr-review-1.md` is fully closed by `de6468e`: leaving an article by paging now stashes any non-empty draft, closes the active save prompt, and clears inline `saveError`, matching the Back/backdrop exit path. The preserved Finding 1 repro and all 119 unit test files (1755 tests), typecheck, lint, and static gates pass with zero regressions found on the changed lines or their direct callers. The branch is ready to open a PR with the three deferred LOW items from review 1 tracked as follow-ups.

## Prior-review closure
From `docs/reviews/riverbed-8/pre-pr-review-1.md` (4 findings: 1 MEDIUM, 3 LOW):
- **Fully fixed (1 of 4):**
  - **Finding 1 (MEDIUM)** — closed by `de6468e` (`riverbed#8 pre-PR review 1 finding 1: an open note survived paging away`). Both the preserved repro (`save-prompt.repro.test.tsx`, `Finding 1`) and the new regression test in `src/app/_frontend/demoReading.test.tsx` pass green. Verified against the finding's full trigger: paging away clears `savingItemId` (no lingering background `<SavePrompt>` on the old row, no spontaneous reopen or focus theft on return), stashes any non-empty `whyDraft` for the next explicit Save, and clears any inline `saveError`.
- **Partially fixed (0 of 4):** None.
- **Untouched / deferred as LOW (3 of 4):**
  - **Finding 2 (LOW)** — deferred in review 1's closure table (not fixed; stale `interruptedDraft` after retrying a failed save).
  - **Finding 3 (LOW)** — deferred in review 1's closure table (not fixed; background list/grid row mounts duplicate `<SavePrompt>` while article sheet is open).
  - **Finding 4 (LOW)** — deferred in review 1's closure table (not fixed; comment hygiene).

## Approach decisions
- **Leaving an article (`useSavePrompt`):** One effect in `src/app/_frontend/reader/SavePrompt.tsx:43-55` handles Back, backdrop dismissal, and paging the same way (`previousArticle.current && previousArticle.current !== openId`): keep any non-empty draft in `interruptedDrafts`, clear `savingItemId` and `saveError`, and skip `focusPrompt()`. Carried forward from `pre-pr-review-1.md` and matched by `de6468e`.

## Confirmed Issues
None.

## Needs Further Investigation
None. (Live Playwright execution of `scripts/gate-reading-first.mjs` — including check `(j)` added in `de6468e` — was not run during this review because it requires MongoDB, Mailpit, and the dev server; `pre-pr-review-1.md`'s closure table records it passing during remediation.)

## Reviewed and Dismissed
- `SavePrompt.tsx:44` (`leftArticle = previousArticle.current && previousArticle.current !== openId` when paging from article A to article B while a background list prompt was left open on B) — stashes B's draft and closes the prompt instead of spontaneously popping `SaveNote` open on B; reopening Save on B restores the draft, matching the leaving-article contract and not regressing any intended behavior.
- `SavePrompt.tsx:43-55` (`openId` transitions `undefined -> undefined`, `undefined -> A`, `A -> A`, and `A -> undefined`) — behavior on all non-paging transitions is identical to `de6468e^`; neither `reader.tsx` nor `demo.tsx` combines an `openItem` transition with `startSave` in the same render.
- `SavePrompt.tsx:55` (`whyDraft` omitted from `useEffect` deps) — intentionally preserved per review 1's `Do not touch` rule so typing does not re-trigger `focusPrompt()`.
- `SavePrompt.tsx:44` (truthy string vs `Boolean(...)` for `leftArticle`) — `openId` is a non-empty item ID or `undefined`, so `previousArticle.current && previousArticle.current !== openId` evaluates identically in both `if (leftArticle && savingItemId)` and `if (!leftArticle)`.

## Minor / nits
None.

## Test quality
tests added by fix: 1 unit test in `src/app/_frontend/demoReading.test.tsx` (`closes the note when you page away, and keeps the words for the next Save`) + 1 Playwright check `(j)` in `scripts/gate-reading-first.mjs` · green against `$BASE`: not run (re-check scope; Gemini review path does not create scratch worktrees) · tautology shapes found: 0 · removal tests found: 0. The unit test drives the real `DemoBody` component, verifies the note closes after paging away and back, and verifies Save restores the typed words.

## Before opening the PR
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (119 files, 1755 tests), `gate-module-boundary.mjs`, `gate-emdash-oracle.mjs`, `gate-optimistic-sources.mjs`, and the preserved Finding 1 repro all pass.
- **Commit hygiene:** Working tree had zero uncommitted edits before this re-check; only `docs/reviews/riverbed-8/pre-pr-review-2.md` was added. Keep or clean up `docs/reviews/` per repo convention before merging if review artifacts are not merged to `main`.
- **Likely reviewer asks:** Confirmation of Chromium + WebKit pass output for `node scripts/gate-reading-first.mjs` (including new check `(j)`) and how the three deferred LOW findings from review 1 and the `payload@4.0.0-beta.15` `gate-favicons.mjs` assertion (e) failure are tracked.

## Verdict
**Ready to open a PR with follow-ups.** Finding 1 (MEDIUM) from `pre-pr-review-1.md` is closed and proved by execution with no regressions; zero blocking findings remain. Findings 2, 3, and 4 from `pre-pr-review-1.md` remain deferred LOW follow-ups.
