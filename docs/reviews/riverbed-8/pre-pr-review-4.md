# Pre-PR review: riverbed#8 Put the reading first in the reader, article, Save and Outbox (adversarial, re-check of review 3)

**Branch:** `riverbed-8-valley-reader` vs `origin/main` (merge-base `a93e9311e560b60f2df4835e0ab14aaf63f81819`)
**Reviewed at:** HEAD `04d9bed7eeed4e8f86b4a1215486f65cc4e5e7cc` (`riverbed#8 pre-PR review 3 closure`) + 0 files with uncommitted changes (branch total: 37 files, +2384 / −558)
**Re-check of:** `docs/reviews/riverbed-8/pre-pr-review-3.md` (added at `2b2c6ce31ed95055696bdcc9ea0b67f236be93b0`, `riverbed#8 pre-PR review 3`)
**Scope (fix commits):** `7e792ce213cece309734b48f1900ee289acba290` (`riverbed#8 pre-PR review 3 finding 1: an abandoned edit outlived the save that replaced it`) — 4 files changed (`src/app/_frontend/reader/SavePrompt.tsx`, `src/app/_frontend/demo.tsx`, `src/app/_frontend/reader.tsx`, `src/app/_frontend/demoReading.test.tsx`), +90 / −12. Matches the closure table in `pre-pr-review-3.md` (commit `04d9bed7eeed4e8f86b4a1215486f65cc4e5e7cc` updates only `docs/reviews/riverbed-8/pre-pr-review-3.md`).
**Reviewed against:** `docs/reviews/riverbed-8/pre-pr-review-3.md` (Finding 1 remediation brief, Must preserve, Do not touch, and Approach decisions).
**Date:** 2026-12-26
**Reviewer:** Gemini 4 Neon (high), adversarial pass (re-check)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Preserved Finding 1 repro (`pre-pr-review-3.md`) | `pnpm exec vitest run --config docs/reviews/riverbed-8/repro/adversarial.vitest.config.mjs --root .` | Pass (1/1 passed; previously failed red before `7e792ce`) |
| Preserved Finding 1 & Finding 2 repros (`pre-pr-review-1.md`) | `pnpm exec vitest run -c docs/reviews/riverbed-8/repro/vitest.config.mjs -t "Finding 1\|Finding 2"` | Pass (2/2 passed; Finding 2 was the same defect) |
| Added regression tests & reading suite | `pnpm exec vitest run src/app/_frontend/demoReading.test.tsx` | Pass (19/19 passed, including `reopens on the words a Retry saved, not on an edit abandoned before it` and `keeps words typed while a save is still on its way`) |
| Full unit test suite | `pnpm exec vitest run` | Pass (119 test files, 1,757 tests passed) |
| Typecheck | `pnpm typecheck` | Pass (0 errors) |
| Typed lint | `pnpm lint` | Pass (0 errors) |
| Static gates | `node scripts/gate-module-boundary.mjs`, `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-optimistic-sources.mjs` | Pass (22/22 modules on both routes; 10/10 em-dash legs, 196 added string literals clean; AC 7, AC 21, AC 22 pass) |
| Closure & regression audit of `7e792ce` and direct callers | `git show 7e792ce`, `git grep` across `src/` for all `useSavePrompt` / `settleSaved` / `interruptedDraft` / `clearFailedSave` callers, and state-transition trace across `SavePrompt.tsx`, `demo.tsx`, `reader.tsx`, and `ReaderArticleSheet.tsx` | Pass (Finding 1 closed across all Retry paths on `/demo` and `/reader`; zero remaining `clearFailedSave` references; zero regressions; `Do not touch` respected) |

**Overall:** Finding 1 (MEDIUM) from `pre-pr-review-3.md` is closed by `7e792ce` and proved by execution: the preserved adversarial repro, the earlier review 1 Finding 2 repro, both new regression tests, the full 1,757-test unit suite, typecheck, lint, and all static gates pass. Retiring only the object-identified draft that was waiting when `runSave` started closes the stated stale-draft failure across both `/demo` and `/reader` (in-sheet Retry and toast Retry) while preserving words typed during an in-flight save, with no regressions on the changed lines or their callers.

## Prior-review closure

From `docs/reviews/riverbed-8/pre-pr-review-3.md` (1 finding: 1 MEDIUM):

- **Fully fixed (1 of 1):**
  - **Finding 1 (MEDIUM)** — closed by `7e792ce213cece309734b48f1900ee289acba290` (`riverbed#8 pre-PR review 3 finding 1: an abandoned edit outlived the save that replaced it`). Both the preserved repro (`docs/reviews/riverbed-8/repro/interrupted-draft-retry.repro.test.tsx`) and the new regression tests in `src/app/_frontend/demoReading.test.tsx` pass. Verified against the finding's full trigger on both `/demo` and `/reader`: paging away or closing via Back stashes `{ words: whyDraft }` in `interruptedDrafts`, and retrying via either `sheet-save-retry` or the 10-second failure toast enters `runSave`, captures `draftAtStart = interruptedDraft(itemId)`, and clears that waiting draft along with `failedSaves[itemId]` via `settleSaved(itemId, draftAtStart)` once the save lands so reopening Save loads the committed Outbox words. Departing from the raw recommended diff to compare draft identity (`InterruptedDraft = { words: string }`) preserves words typed while a save is still in flight (covered by `keeps words typed while a save is still on its way`).
- **Partially fixed (0 of 1):** None.
- **Untouched (0 of 1):** None.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: `src/app/_frontend/reader/SavePrompt.tsx:74-86` (`interruptedDraft` and `settleSaved` called from `demo.tsx:974,1051` and `reader.tsx:3544,3735`), both the preserved adversarial repro and `demoReading.test.tsx` pass, retiring a waiting draft on successful Retry while preserving a newer draft created while a save is in flight (even if the newer draft happens to carry identical text, because each stashed draft is a distinct `{ words }` object).
- cleared: `src/app/_frontend/demo.tsx:1039` and `src/app/_frontend/reader.tsx:3679` (10-second failure toast `Retry` clicking an older `runSave` closure after paging away or clicking Back), `interruptedDraft` and `settleSaved` read `interruptedDrafts.current` (a `useRef`) and call `setFailedSaves` (a stable React state setter), so a stale closure still reads and retires the live waiting draft and clears `failedSaves[itemId]`.
- cleared: `src/app/_frontend/reader/SavePrompt.tsx:78-86` (normal `doSave` with no prior failure, or a failed Retry followed by a later successful Retry), `settleSaved(itemId, undefined)` keeps the `if (!(itemId in prev)) return prev` bailout inside `setFailedSaves`, and an unsuccessful Retry exits on `!outcome.ok` before `settleSaved`, leaving the waiting draft intact until a Retry succeeds.
- cleared: `src/app/_frontend/reader/SavePrompt.tsx:52,65,68` (empty `whyDraft` and multi-item draft isolation), `if (whyDraft)` guards still prevent stashing empty strings, `drafts.get(itemId)?.words ?? failedSaves[itemId] ?? outbox... ?? ''` preserves exact fallback precedence, and `settleSaved` keys strictly by `itemId`.
- cleared: `src/app/_frontend/reader/ReaderArticleSheet.tsx:430` (clicking in-sheet Retry while a note is actively open), `sheet-save-failed` only renders when `saveFailed && !saving`, so it cannot fire while `SaveNote` is open for that item; `Do not touch` surfaces from `pre-pr-review-3.md` were not modified by `7e792ce`.

## Verdict

**No proven break.** Finding 1 (MEDIUM) from `docs/reviews/riverbed-8/pre-pr-review-3.md` is closed and verified by execution with zero regressions:

- **CRITICAL:** 0
- **HIGH:** 0
- **MEDIUM:** 0
- **LOW:** 0
