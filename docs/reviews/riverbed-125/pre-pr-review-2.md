# Pre-PR review: riverbed#125 Send the first 100 articles with the page and settle later answers in one place (re-check of review 1)

**Branch:** `riverbed-125-first-hundred` vs `origin/main` (merge-base `b96cd849f3aae1fe81356ada3f831a87ab3cd73b`, `Merge pull request #147 from nick-vogel/riverbed-132-counts-only`)
**Reviewed at:** HEAD `837cdc3ab197828406c83a502dd15feb57f00544` (`riverbed#125 Record the fix of finding 1 in pre-PR review 1`), clean working tree (0 uncommitted files, 0 untracked files at review start); branch total 13 files, +1686 / -84
**Re-checked doc:** `docs/reviews/riverbed-125/pre-pr-review-1.md` (added at `d054add897dbfad8bc9125117d1b055bb070d0c3`, `riverbed#125 pre-PR review 1`)
**Scope (fix commits since `d054add897dbfad8bc9125117d1b055bb070d0c3`):** 1 fix commit matched by `git log --reverse --format='%H %s' d054add897dbfad8bc9125117d1b055bb070d0c3..HEAD --grep "pre-PR review 1 finding"` (matches the Remediation closure table in `pre-pr-review-1.md`), 2 files (`src/app/_frontend/reader.tsx`, `src/app/_frontend/readerKeepRead.test.tsx`), +120 / -2:

- `eda6e9d6a2b3f03d99657b746953beed857b14e2` (`riverbed#125 pre-PR review 1 finding 1: A failed save loses the row of an article read by scrolling`)

One non-fix commit also landed after `d054add897dbfad8bc9125117d1b055bb070d0c3`: `837cdc3ab197828406c83a502dd15feb57f00544` (`riverbed#125 Record the fix of finding 1 in pre-PR review 1`), touching only `docs/reviews/riverbed-125/pre-pr-review-1.md` (+10 / -0).

**Reviewed against:** `docs/reviews/riverbed-125/pre-pr-review-1.md` (Finding 1, Finding 2, Approach decisions, and Remediation closure table), `CLAUDE.md`, and `~/.claude/docs/review/recheck.md`.
**Date:** 2026-12-31
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon, High) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Fix-commit surface and closure table parity | `git log --reverse --format='%H %s' d054add897dbfad8bc9125117d1b055bb070d0c3..HEAD --grep "pre-PR review 1 finding"` compared against `pre-pr-review-1.md` Remediation table | Match: exact 1 fix commit (`eda6e9d6a2b3f03d99657b746953beed857b14e2`); `837cdc3` updates `pre-pr-review-1.md` only |
| Preserved repro (`pre-pr-review-1.md`) on HEAD | `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-1.vitest.config.ts --root .` | Finding 1 closed: both `Finding 1` cases (`early` and `late`) pass (2/2); deferred `Finding 2` (LOW) still fails with `a0` included, matching the Remediation table |
| Regression and caller audit of `eda6e9d` | Code trace of every writer to `listGenRef`, `readClearsRef`, `justMarkedRef`, and every caller of `putRowBack`, `replaceItems`, `removeFeedRows`, `markAllInScope`, and `loadUnread` in `src/app/_frontend/reader.tsx` | Pass: 0 regressions against `eda6e9d^` (`d054add`); the new branch in `putRowBack` runs only when a scroll-read save fails across a non-clearing list replacement |
| Targeted frontend suites touching changed files | `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx src/app/_frontend/readerAnswer.test.ts src/app/_frontend/readerPage.test.tsx` plus 8 related reader suites (`readerListRender`, `readerOutboxLoad`, `readerReload`, `readerRemoval`, `readerRouteLoad`, `readerSelectionAdvance`, `newItemsDotScope`, `reader/optimisticMutation`) | Pass (11 files, 307/307 tests passed, including all 92 tests in `readerKeepRead.test.tsx` with the 11 new tests from `eda6e9d`) |
| Full unit and DOM suite | `pnpm test` (`node scripts/with-env.mjs test`), plus direct re-run of two unrelated files (`src/lib/adminFonts.test.ts`, `src/lib/lucideIcon.test.ts`) that hit the 5s timeout under full-suite CPU load | Pass (187/189 files, 2,679/2,681 tests passed in the full run; the 2 unrelated timed-out files passed 18/18 in 2.57s on immediate re-run, last touched in `ee0d039`) |
| Typecheck, typed lint, and diff hygiene | `pnpm typecheck`, `pnpm lint`, and `git show eda6e9d` scan for expression-position `void` and `eslint-disable` | Pass (both exit 0, 0 errors; 0 `eslint-disable` directives and 0 expression-position `void` statements added) |
| Static source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs`, `node scripts/gate-optimistic-sources.mjs` | Pass (all 4 static gates exit 0) |
| Live Playwright and MongoDB gates (`gate-first-hundred.mjs`, `gate-cursor-clock.mjs`, `gate-kick-failure.mjs`) | Requires running dev server, MongoDB, and Mailpit | Not run (live infrastructure is not started in this re-check pass) |

**Overall:** Finding 1 (MEDIUM) from `pre-pr-review-1.md` is closed by `eda6e9d` with zero regressions. Replacing the original `serverRemoved` proposal with a `readClearsRef` generation counter in `putRowBack` handles auto-marks settling before, during, or after the failed save across both `early` and `late` list reads, preserves scroll position above the viewport, and keeps the article cleared after a refresh, scope change, Mark all read, or unsubscribe. Finding 2 (LOW) remains intentionally deferred and can ship as a follow-up ticket.

## Approach decisions

- Carried forward from `pre-pr-review-1.md` Remediation (`eda6e9d`): track clearing events for scroll-read articles with a monotonic `readClearsRef` counter (incremented on committed `refresh` reads in `loadUnread`, `markAllInScope`, `removeFeedRows`, and the `listScopeKey` layout effect), capture `clearsAtApply` in `runSave` when `wasRead && justMarkedRef.current.has(itemId)`, and let `putRowBack` restore via `replaceItems(restoreRemovedRow(itemsRef.current, snapshot, itemId, false), { refresh: false })` when `listReplaced && clearsAtApply === readClearsRef.current`.

## Prior-review closure

- **Fully fixed / closed (1 of 2):**
  - **Finding 1 (MEDIUM, saving an already scroll-read article loses its row when the save fails across a list read):** Closed by `eda6e9d6a2b3f03d99657b746953beed857b14e2`. Both preserved repro cases (`early` and `late`) now pass, and the 11 new tests in `src/app/_frontend/readerKeepRead.test.tsx` verify auto-mark settlement before, during, and after the save fails, scroll-position holding when the row returns above the viewport, and non-restoration after a refresh, Mark all read, feed unsubscribe, or scope switch whose first read fails and retries.
- **Partially fixed:** 0.
- **Untouched / deferred (1 of 2):**
  - **Finding 2 (LOW, failed scope switch whose retry lands before an in-flight auto-mark settles lets scroll-read articles reappear dimmed in the new scope):** Deferred as below MEDIUM per the `pre-pr-review-1.md` Remediation table; its preserved repro case still fails as recorded.

## Confirmed Issues

No confirmed issues.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- **Finding 1 closure across all auto-mark timings and follow-up reads (`src/app/_frontend/reader.tsx:3210-3219, 3708, 3730`)** - Verified by execution (preserved repro 2/2 plus 6 new timing tests in `readerKeepRead.test.tsx`) and code trace: `runSave` leaves `itemId` in `justMarked`, so once `putRowBack` restores the row via `replaceItems`, `staysWhenRead(row)` remains true and any subsequent non-refresh list read (including one already in flight while the save failed) retains the row dimmed.
- **Non-scroll-read callers of `putRowBack` (`src/app/_frontend/reader.tsx:3421, 3708`)** - `mark()` passes 3 arguments (`clearsAtApply` is `undefined`), and `runSave()` sets `clearsAtApply` to `undefined` unless `wasRead && justMarkedRef.current.has(itemId)`. Because `undefined === readClearsRef.current` is always `false`, unread saves, manual marks, and non-scroll-read saves follow the exact pre-fix path with zero behavior change.
- **All `listGenRef` increment sites vs `readClearsRef` (`src/app/_frontend/reader.tsx:1287-1288, 1760-1761, 4049`)** - Verified every increment of `listGenRef.current`: `loadUnread` increments `readClearsRef` whenever `refresh` is `true` (and leaves it unchanged on failed refreshes, where scroll-read rows stay); `markAllInScope` increments both; the `pendingSheetRemovalRef` drain effect (line 4049) removes only sheet-deferred items and does not clear scroll-read rows, so restoring a scroll-read row across it is consistent.
- **Global `readClearsRef` increment in `removeFeedRows` (`src/app/_frontend/reader.tsx:2467`)** - Unsubscribing from an unrelated feed while saving a scroll-read article from another feed bumps `readClearsRef` and leaves that article out if its save fails after `unsubscribe`'s `loadUnread()`. On `eda6e9d^` (parent commit), `unsubscribe`'s `loadUnread()` already bumped `listGenRef` and left that article out too, so `eda6e9d` introduces no regression and matches the pre-fix behavior on that path.
- **`replaceItems` side effects inside `putRowBack` (`src/app/_frontend/reader.tsx:3213, 4594-4670`)** - `putRowBack` runs from an async mutation rollback (never inside a React lifecycle), so `flushSync` in `replaceItems` is safe; `restoreRemovedRow` is idempotent and preserves `compareUnreadOrder`; adding the restored already-read row to `putAboveRef` has no ill effect on a later Refresh because the server already holds the article as read; when the reader is in another view (`scrollRef.current === null`), `readScreen` updates `savedListPlaceRef` and calls `applyWithoutFlush()` cleanly.

## Minor / nits

None.

## Test quality

- **Tests added in `eda6e9d`:** 11 new tests in `src/app/_frontend/readerKeepRead.test.tsx` (6 auto-mark-timing x `early`/`late` cases, 1 scroll-position preservation case, 4 clear-route cases).
- **Removal tests found:** 0.
- **Tautology shapes found:** 0. All 11 tests drive the real `ReaderPage` component in jsdom, assert literal DOM row IDs, dimmed state, visible scroll coordinates, and sidebar unread counts, and pin the four `readClearsRef` increment sites plus `replaceItems` scroll holding.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, all 4 static source gates (`gate-emdash-oracle`, `gate-module-boundary`, `gate-capture-consumers`, `gate-optimistic-sources`), all 11 targeted reader frontend test files (307/307), and the full unit suite (2,681 tests across 189 files, with the 2 unrelated timed-out files verified green on direct re-run) pass.
- **Live gates not yet verified in this review:** Run `pnpm gate gate-first-hundred`, `pnpm gate gate-cursor-clock`, and `pnpm gate gate-kick-failure` (or `pnpm gate:reader`) against a running lane server, MongoDB, and Mailpit before merging.
- **Manual check from issue #125:** Scroll on an iPhone while the full list arrives.
- **Deferred follow-up:** Finding 2 (LOW) from `pre-pr-review-1.md` remains open; file as a follow-up ticket or fix before merge if desired.
- **Commit hygiene:** Commit this review doc as `riverbed#125 pre-PR review 2` (or leave untracked per lane workflow).

## Verdict

**Ready to open PR with follow-up.** Finding 1 (MEDIUM) from `pre-pr-review-1.md` is closed by `eda6e9d` with **0 unclosed findings** and **0 regressions** (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW). Finding 2 (LOW) from `pre-pr-review-1.md` remains deferred and can ship as a follow-up ticket. Run the live reader gates (`gate-first-hundred`, `gate-cursor-clock`, `gate-kick-failure`) before merge.
