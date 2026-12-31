# Pre-PR review: riverbed#133 Pause the Outbox poll while its tab is hidden (adversarial)

**Branch:** `riverbed-133-outbox-hidden-tab` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `77a0b10d62f0f36d408485e03aca45ba8a9e2c31` (`riverbed#133 pre-PR review 1`) + 0 files with uncommitted changes (branch total: 3 files, +202 / -3: `src/app/_frontend/reader.tsx` (+17 / -3), `src/app/_frontend/readerPage.test.tsx` (+116 / -0), and `docs/reviews/riverbed-133/pre-pr-review-1.md` (+69 / -0), which was skipped per adversarial rules)
**Reviewed against:** `nick-vogel/riverbed#133` ("The Outbox keeps asking the server while its tab is hidden"), `CLAUDE.md`, and `.claude/rules/no-test-database.md`.
**Date:** 2026-12-30
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: target test suite | `pnpm exec vitest run src/app/_frontend/readerPage.test.tsx` | Pass (1 file, 74 tests passed, including all 5 new hidden-tab tests) |
| Setup: typecheck | `pnpm typecheck` | Pass (0 errors) |
| Setup: typed lint | `pnpm lint` | Pass (0 errors) |
| Setup: full unit suite | `pnpm exec vitest run` | Pass (166 test files, 2,364 tests passed) |
| Attack 1: slow pre-hide poll overlapping the immediate return read | Executed in jsdom via narrowed vitest config against `ReaderPage` with deferred `/app-reader/outbox` responses | Held (return read painted empty list and cleared sidebar badge; stale pre-hide response arriving later did not overwrite list or badge) |
| Attack 2: in-flight save settled while hidden (with failed refetch) reconciling all save badges on return | Executed in jsdom against `ReaderPage` with deferred `/app-save`, 500 on hidden refetch, and bridge-drained return payload | Held (0 polls while hidden for 30s; on return, immediate load reconciled `inFlightSaves`, updated sidebar `outbox-pending-count`, `outbox-summary`, and row `outbox-status`, and dismissed the failure notice) |
| Attack 3: `retrySave` still in flight across hide and return | Executed in jsdom against `ReaderPage` with deferred `/api/saves/save-1` across hide, 20s wait, return, and resolve | Held (0 polls while hidden; return load preserved `syncing` status while PATCH was still pending, then moved to `pending` when PATCH settled) |
| Attack 4: slow return read (>4s) overlapping next interval tick and rapid 10x visibility flicker | Executed in jsdom against `ReaderPage` with deferred return/poll fetches and 10x hide/show plus 5x show/hide bursts | Held (stale return read could not overwrite newer 4s poll; rapid flicker ending visible left exactly 1 interval firing at 4s; flicker ending hidden left 0 intervals over 60s) |
| Attack 5: network rejection (`TypeError`) and malformed 200 JSON body (`items: "not-an-array"`) on return | Executed in jsdom against `ReaderPage` rejecting `fetch` on return and advancing across subsequent 4s ticks | Held (no unhandled rejection, exactly 1 failure notice raised without duplication on repeated failures, 4s poll remained armed and recovered on valid response) |
| Attack 6: 25h hidden duration updating `outbox-stalled` marker on return, plus spurious `hidden -> hidden` `visibilitychange` | Executed in jsdom against `ReaderPage` advancing fake clock 25h past `OUTBOX_STALLED_AFTER_MS` | Held (0 reads on spurious hidden event and across 25h hidden; immediate load on return re-rendered and displayed `outbox-stalled` at once) |
| Attack 7: unmount cleanup and view round-trip (`Outbox -> Recently read -> Outbox`) | Executed in jsdom against `ReaderPage` navigating away, toggling visibility, returning to Outbox, and unmounting | Held (0 reads while in Recently read across hide/show and 12s; polling and visibility reload resumed on return to Outbox; 0 reads after unmount across hide/show and 60s) |
| Attack 8: new-items probe (`useNewItemsProbe`) unchanged while hidden | Executed unmocked `useNewItemsProbe` in jsdom with `document.hidden = true` across 240.5s, plus `git diff 583bf35c8 -- src/app/_frontend/useNewItemsProbe.ts` | Held (zero diff to `useNewItemsProbe.ts`; hook still fired `/app-reader/probe` on its 120s cadence while hidden and set `hasNew: true`) |
| Attack 9: non-tautology red-check of the branch's 5 new tests against `$BASE` | Executed `src/app/_frontend/readerPage.test.tsx -t "the Outbox while its tab is hidden"` with a scratch vitest plugin loading `583bf35c8:src/app/_frontend/reader.tsx` | Held (all 5 of 5 new tests failed against `$BASE` and passed at HEAD) |
| Attack 10: spurious `visible -> visible` `visibilitychange` and hidden tab opening on Unread | Executed in jsdom against `ReaderPage` opening hidden on Unread then becoming visible, and dispatching `visibilitychange` while already visible on Outbox | Held (0 outbox reads when Unread tab becomes visible; spurious visible event on Outbox reset the single 4s interval without leaking a second timer) |
| Attack 11: `React.StrictMode` double-effect mount/cleanup cycle | Executed in jsdom mounting `<React.StrictMode><ReaderPage /></React.StrictMode>` on Outbox and toggling visibility | Held (0 reads while hidden for 20s, exactly 1 read on return, and exactly 1 poll per 4s tick) |
| Attack 12: return read racing with `removeSave` Undo restore | Executed in jsdom removing a save, hiding/returning with a slow empty read, and clicking Undo immediately | Held (slow return read resolving after Undo's `loadOutbox` did not clobber the restored save) |
| Closure stability inside `useEffect(..., [view])` | Code inspection of `loadOutbox` and every symbol it closes over in `src/app/_frontend/reader.tsx:1867-1940,2568-2585` | Cleared (only refs, React state setters, and module imports; no stale state closure) |
| `CLAUDE.md` `void` policy, `.claude/rules/no-test-database.md`, and `#87` base constraint | Code and git history inspection (`583bf35c8` ancestry, diff lines) | Cleared (both new `void loadOutbox()` calls carry accurate same-line `// never rejects`; `readerPage.test.tsx` already states `WHAT THIS CANNOT OBSERVE.` and stubs `fetch`; `#87` is the merge-base) |
| Live Playwright/Mongo gates (`gate-outbox-view`, `gate-fetch-status` legs G/I/J, `gate-optimistic-save`, `gate-mode`) | Requires running dev server and MongoDB | Not run (live infrastructure is not started in this adversarial pass) |

**Overall:** All 12 executed adversarial attacks held against the branch head, and `readerPage.test.tsx`, `pnpm typecheck`, `pnpm lint`, and the full 2,364-test unit suite all passed. The Outbox poll stops cleanly while hidden, reloads immediately on return without breaking stale-response ordering, in-flight badge reconciliation, retry status preservation, Undo restoration, or failure-notice lifecycle, and leaves `useNewItemsProbe` untouched. Live browser/Mongo gates remain to be verified by the pipeline/gate runner.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: Attack 1 (`src/app/_frontend/reader.tsx:2568-2585`, slow pre-hide poll vs return read), deferred `/app-reader/outbox` execution in jsdom showed `runOutboxLoad`'s sequence guard prevented a slow pre-hide response from overwriting an updated or emptied outbox loaded on tab return.
- held: Attack 2 (`src/app/_frontend/reader.tsx:1824-1940,2568-2585`, in-flight save badges on return), a save settling while hidden with a 500 refetch stayed counted during 30s hidden with 0 extra polls, and the immediate load on return reconciled `inFlightSaves` (including when drained by the bridge), updating `outbox-pending-count`, `outbox-summary`, row `outbox-status`, and dismissing the failure toast.
- held: Attack 3 (`src/app/_frontend/reader.tsx:1980-1986,2568-2585`, `retrySave` across hide and return), returning to the tab while `/api/saves/save-1` was still pending kept `save-1` in `syncing` status through the immediate return read, then updated to `pending` once the PATCH settled.
- held: Attack 4 (`src/app/_frontend/reader.tsx:2570-2580`, slow return read >4s and rapid visibility flicker), a slow return read resolving after the next 4s tick did not clobber newer rows, 10x rapid hide/show flicker ending visible left exactly 1 active 4s interval, and flicker ending hidden left 0 intervals over 60s.
- held: Attack 5 (`src/app/_frontend/reader.tsx:2573-2578`, network rejection and malformed JSON on return), `fetch` rejecting with `TypeError` on return produced no unhandled rejection, raised exactly one failure notice without duplicating across retries, and left the 4s interval running to recover cleanly.
- held: Attack 6 (`src/app/_frontend/reader.tsx:2568-2585` and `src/app/_frontend/reader/ReaderOutboxView.tsx:212-222`, 25h hidden stall marker and spurious `hidden -> hidden`), spurious `visibilitychange` while hidden and 25h elapsed hidden sent 0 requests, and returning triggered an immediate load that rendered `outbox-stalled` at once.
- held: Attack 7 (`src/app/_frontend/reader.tsx:2568-2585`, view round-trip and unmount cleanup), leaving Outbox for Recently read stopped polling and visibility reloads, returning to Outbox resumed both cleanly, and unmounting cleaned up both the interval and the `visibilitychange` listener.
- held: Attack 8 (`src/app/_frontend/useNewItemsProbe.ts:135-285`, issue #133 Expected #3), `useNewItemsProbe.ts` has zero diff against `$BASE`, and executing the unmocked hook in jsdom with `document.hidden = true` confirmed it continues polling `/app-reader/probe` every 120s while hidden.
- held: Attack 9 (`src/app/_frontend/readerPage.test.tsx:655-769`, non-tautology red-check), running the 5 new tests against `$BASE`'s `src/app/_frontend/reader.tsx` via a scratch vitest plugin failed all 5 tests (5 failed, 0 passed), proving every new test asserts real behaviour introduced by this branch.
- held: Attack 10 (`src/app/_frontend/reader.tsx:2568-2585`, hidden Unread tab return and spurious `visible -> visible` event), becoming visible on Unread sent 0 outbox requests, and a spurious visible-state `visibilitychange` on Outbox cleared and re-armed a single 4s interval without duplicating timers.
- held: Attack 11 (`src/app/_frontend/reader.tsx:2568-2585`, `React.StrictMode` double effect), mounting `ReaderPage` inside `React.StrictMode` on Outbox produced 0 hidden polls, 1 immediate read on return, and 1 poll per 4s tick.
- held: Attack 12 (`src/app/_frontend/reader.tsx:1995-2024,2568-2585`, return read racing with `removeSave` Undo), a slow empty return read resolving after Undo's `loadOutbox` did not overwrite the restored save.
- cleared: `src/app/_frontend/reader.tsx:1867-1940,2568-2585`, `loadOutbox` closes only over refs (`outboxFetchSeqRef`, `outboxAppliedSeqRef`, `retryingRef`, `outboxFailureToastRef`), React state setters (`setOutbox`, `setInFlightSaves`), and module imports, so `[view]` cannot capture stale state.
- cleared: `src/app/_frontend/reader.tsx:2573,2576`, `src/app/_frontend/readerPage.test.tsx:6-8`, and merge-base `583bf35c8`, both new `void loadOutbox()` calls carry accurate same-line reason comments (`// never rejects`, backed by `readerOutboxLoad.ts:216`), `readerPage.test.tsx` obeys `.claude/rules/no-test-database.md`, and `#87` is already merged in the base.
- not run: live browser and MongoDB gates (`gate-outbox-view`, `gate-fetch-status` legs G/I/J, `gate-optimistic-save`, `gate-mode`), skipped because this adversarial pass does not start dev server or database infrastructure.

## Verdict

**No proven break.** All 12 executed adversarial attacks and all unit, typecheck, and lint checks held with zero defects:

- **CRITICAL:** 0
- **HIGH:** 0
- **MEDIUM:** 0
- **LOW:** 0
