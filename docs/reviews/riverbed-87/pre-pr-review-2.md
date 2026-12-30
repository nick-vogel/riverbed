# Pre-PR review: riverbed#87 Keep articles read by scrolling in the list until a refresh (re-check of review 1)

**Branch:** `riverbed-87-keep-read-rows` vs `origin/main` (merge-base `ddb148d8616511a3262b5f3f43dc59d02676f056`, `Merge pull request #88 from nick-vogel/riverbed-86-test-purge`)
**Reviewed at:** HEAD `e3bd8a6d5309ce6a92f720fefb2382762ced3857` (`riverbed#87 pre-PR review 1 remediation record`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc); branch total 39 files, +2535 / -5667
**Re-checked doc:** `docs/reviews/riverbed-87/pre-pr-review-1.md` (added at `69cad98596f1a27021ea7e93c5cb423e5cf89304`, `riverbed#87 pre-PR review 1`)
**Scope (fix commits since `69cad98596f1a27021ea7e93c5cb423e5cf89304`):** 2 fix commits (matches the closure table in `pre-pr-review-1.md`), 2 files (`src/app/_frontend/reader.tsx`, `src/app/_frontend/readerKeepRead.test.tsx`), +92 / -16:
- `efd0130604811a0b9e6d66812a8b9952838f2f02` (`riverbed#87 pre-PR review 1 finding 1: failed marks overwrote each other and dropped unread articles`)
- `a7965859f39e8f9649a8b17a3f13729a137ed74b` (`riverbed#87 pre-PR review 1 finding 2: leaving a feed in Manage feeds skipped unread articles of the others`)
**Reviewed against:** `docs/reviews/riverbed-87/pre-pr-review-1.md` (Findings 1 and 2, their briefs, Approach decisions, and Remediation closure table), `CLAUDE.md`, and `~/.claude/docs/review/recheck.md`
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Fix-commit surface & closure table parity | `git log --reverse --format='%H %s' 69cad98596f1a27021ea7e93c5cb423e5cf89304..HEAD --grep "pre-PR review 1 finding"` compared against `pre-pr-review-1.md` Remediation table | Match: exact 2 fix commits (`efd0130`, `a796585`); `e3bd8a6` appends only the remediation record to `pre-pr-review-1.md` |
| Preserved repros (Findings 1 & 2) | `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/vitest.config.mjs -t "finding 1\|finding 2"` | **Pass** (3/3 passed: Finding 1 list at `scrollTop === 0`, Finding 2 Manage Feeds unsubscribe in `list` and `grid`) |
| Deferred LOW repros (Findings 3 & 4) | `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/vitest.config.mjs` | Still fail red as expected (2/2 deferred LOWs outside this pass; Finding 3's failure now shows all 5 rows restored rather than 1, confirming Finding 1's fix) |
| Added regression tests & reader suites | `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx src/app/_frontend/readerListRender.test.tsx src/app/_frontend/readerPage.test.tsx src/app/_frontend/readerRemoval.test.ts src/app/_frontend/readerReload.test.ts` | **Pass** (5 files, 153 tests, including all 6 new regression tests in `readerKeepRead.test.tsx`) |
| Full unit test suite | `pnpm exec vitest run --reporter=dot` | **Pass** (166 files, 2,339 tests, exit 0) |
| Typecheck & typed lint | `pnpm typecheck && pnpm lint` | **Pass** (0 errors, exit 0) |
| CI source gates & `void`/`eslint-disable` scan on fix commits | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs`, and filtered diff scan of `69cad98..a796585` on `src/` | **Pass** (all 3 gates exit 0; 0 `void` expressions and 0 `eslint-disable` directives added in the fix commits) |
| Direct-caller & regression code audit | Line-by-line inspection of `efd0130` and `a796585` against every caller of `replaceItems` (`loadUnread`, `removeFeedRows`, `autoMarkRead`), `removeFeedRows` (`unsubscribe`, `ManageFeedsPanel.onChanged`), and readers of `itemsRef`, `visibleItemsRef`, and `selectedIdRef` | **Pass** (both fixes match the recorded Approach decisions and introduce no regressions) |
| Live Mongo / Playwright gates (`gate-retirement.mjs`, etc.) | Not run locally (requires running dev server, MongoDB, and Mailpit) | Not run locally; must be confirmed green in the lane before opening the PR |

**Overall:** Both MEDIUM findings from `pre-pr-review-1.md` (Findings 1 and 2) are cleanly closed, proved by their preserved repros, the 6 new regression tests, and code-path verification across list and grid layouts. Neither fix commit introduced a regression across `replaceItems`, `removeFeedRows`, or their callers, and typecheck, lint, source gates, and all 2,339 unit tests pass. The 4 LOW findings from review 1 (Findings 3 to 6) were intentionally deferred and remain open as follow-up candidates.

## Prior-review closure

- **Fully fixed (2 of 2 worked MEDIUMs):**
  - **Finding 1 (MEDIUM)**, closed by `efd0130604811a0b9e6d66812a8b9952838f2f02`: `replaceItems` (`src/app/_frontend/reader.tsx:4480-4523`) now mirrors `selectedIdRef.current`, `itemsRef.current`, and `visibleItemsRef.current` synchronously inside `applyWithoutFlush()` on both non-`flushSync` branches (`!screen` and `!screen.list`), matching the Approach decision in review 1. Preserved repro `finding 1` and both new `fail together` tests (at top and in another view) pass.
  - **Finding 2 (MEDIUM)**, closed by `a7965859f39e8f9649a8b17a3f13729a137ed74b`: `removeFeedRows` (`src/app/_frontend/reader.tsx:2396-2400`) now routes through `replaceItems(next, { refresh: false })`, keeping `savedListPlaceRef` and item refs in sync for both off-screen (`ManageFeedsPanel`) and on-screen (sidebar) unsubscribes. Preserved repros `finding 2` (`list` and `grid`) and all 4 new `keeps the place among the other feeds when one is unsubscribed from in ...` tests (Manage feeds and sidebar, in list and grid) pass.
- **Partially fixed:** 0.
- **Untouched / deferred (4 LOWs, explicitly outside this remediation pass):** Findings 3 (failed pre-refresh auto-mark resurrecting an article swept by Mark all read), 4 (off-screen grid returning at `scrollTop = 16` instead of `0` after refresh with new items), 5 (new `void` without reason comment at `src/app/_frontend/reader.tsx:2541`), and 6 (stale gate count in `docs/lanes/README.md:137`).

## Approach decisions

Carried forward unchanged from `docs/reviews/riverbed-87/pre-pr-review-1.md`:

- **Non-`flushSync` ref synchronisation in `replaceItems`:** `applyWithoutFlush()` updates `selectedIdRef.current`, `itemsRef.current`, and `visibleItemsRef.current` synchronously alongside queued state on the `!screen` and `!screen.list` branches (`efd0130`).
- **Feed unsubscribe row removal through `replaceItems`:** `removeFeedRows` routes through `replaceItems(next, { refresh: false })` (`a796585`), preserving reading position on and off screen and moving keyboard selection to the next surviving row when the selected article leaves with its feed.

## Confirmed Issues

No confirmed issues (0 unclosed findings, 0 regressions).

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `efd0130` (`applyWithoutFlush` in `src/app/_frontend/reader.tsx:4480-4523`) across all callers of `replaceItems` and readers of `itemsRef`/`visibleItemsRef`/`selectedIdRef` — cleared: `applyWithoutFlush` runs only when `scrollTop <= 0` (`!screen`) or unmounted (`!screen.list`), so `removeItems`'s scroll-measurement helpers (`captureListBoxes`, `captureGridShift`) cannot see a desynchronised DOM; `loadUnread`'s `alongside` callback and `dismissStaleListNotices()` read none of the three refs; `selectionAfter` already no-ops in `history` view; and back-to-back calls in Grid off-screen advance `savedListPlaceRef.aboveCount` and `visibleItemsRef` in lockstep.
- `a796585` (`removeFeedRows` calling `replaceItems(next, { refresh: false })` at `src/app/_frontend/reader.tsx:2396-2400`) on the sidebar `unsubscribe` caller (`reader.tsx:2402-2413`) — cleared: when unsubscribing from All while scrolled down in list or grid, `replaceItems` holds the first surviving article on screen at its exact offset (pinned by the new sidebar tests); when leaving the currently selected feed (`selectedFeed === feedId`), `next` is empty, `flushSync` flushes `setSelectedFeed(null)` on scrolled lists and the scope-change effect fetches All at `scrollTop = 0`, matching parent `efd0130`; when leaving an unselected feed while viewing another feed, `next.length === itemsRef.current.length` returns early as before.
- `a796585` when all remaining articles on screen belong to the unsubscribed feed, or when `fireLoadUnread()` fails after a Manage Feeds unsubscribe — cleared: `placeAfterReload` falls back to the last surviving row above the screen and clamps `target` cleanly; when `fireLoadUnread()` fails, `removeFeedRows` has already updated `savedListPlaceRef`, `itemsRef`, and `items` state so returning to All keeps the reading place.
- Open items noted by review 1's remediation verify pass (`pre-pr-review-1.md`, "Open items from the verify pass") — cleared as not regressions and outside re-check scope:
  - Manual `mark` (`reader.tsx:3287`) and `save` (`reader.tsx:3598`) rollbacks queuing functional `setItems` without updating `itemsRef.current` before a same-batch `replaceItems` call behaved identically on parent `69cad98` before `efd0130` (both `mark` and `save` also display error toasts, and `save`'s Retry toast preserves the user's why-line, so the failure is neither silent nor destructive of user work).
  - Off-screen grid returning a surviving article at offset `0` when the first card on screen belonged to the unsubscribed feed (`reader.tsx:4437`) is inherent to `SavedListPlace` storing one card's offset and skips zero unread articles; Finding 2's stated failure (skipping unread articles of surviving feeds) is fully closed.
  - `removeFeedRows` not clearing `heldBackRef`, on-screen grid shift during 6 simultaneous failed marks, and stale comments on `replaceItems` (`reader.tsx:325, 4218, 4384, 4455`) are pre-existing / outside the re-check and did not regress.

## Minor / nits

- `src/app/_frontend/reader.tsx:325, 4218, 4384, 4455` — comments still describe `replaceItems` as only applying a new server answer (already logged in `pre-pr-review-1.md`'s Open items from the verify pass).

## Test quality

- **Tests added in fix commits:** 6 in `src/app/_frontend/readerKeepRead.test.tsx` (2 cases for Finding 1 via `it.each` covering top-of-list and off-screen batched failures; 4 cases for Finding 2 via `describe.each(['list', 'grid'])` x `it.each(['Manage feeds', 'the sidebar'])` with a delayed `/app-reader/unread` response).
- **Tautology shapes / removal tests found:** 0. Both new test blocks assert real DOM outcomes (every restored unread id and undimmed state; removed feed absent, exact surviving-article viewport offset preserved, and no extra auto-marks fired) and match the red-before-green repros.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (166 files / 2,339 tests), `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all pass. Confirm live browser/Mongo gates (`scripts/gate-retirement.mjs` and the reader suite) are green in the lane before opening the PR.
- **Commit hygiene:** Commit `docs/reviews/riverbed-87/pre-pr-review-2.md` with subject `riverbed#87 pre-PR review 2` if preserving the review trail; confirm whether deferred LOW Findings 3 to 6 will be filed as follow-up tickets or left out.
- **Likely reviewer asks:** Confirmation that `scripts/gate-retirement.mjs` passed against live Mongo and dev server for both list and grid layouts.

## Verdict

**Ready to open a PR** (with follow-ups optional for the 4 deferred LOW findings from review 1, and subject to live `gate-retirement.mjs` passing in the lane). Both MEDIUM blockers from `pre-pr-review-1.md` (Findings 1 and 2) are closed with zero confirmed regressions (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW).
