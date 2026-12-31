# Pre-PR review: riverbed#133 Pause the Outbox poll while its tab is hidden

**Branch:** `riverbed-133-outbox-hidden-tab` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `6c70f762f60f9bf8d3010a3070a4636ec83bc515` (`riverbed#133 Pause the Outbox poll while its tab is hidden`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc), 2 files total, +133 / -3
**Reviewed against:** issue `nick-vogel/riverbed#133` ("The Outbox keeps asking the server while its tab is hidden"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/specs/riverbed-background-poll-refresh.md` (AC 8), and global review rules (`measured-claims`, `tests-can-go-red`, `tests-state-a-rule`, `comments-must-be-load-bearing`, `whole-surface-of-a-change`, `test-every-fallback-path`, `leave-the-code-better`, `nearest-in-repo-precedent`). No prior `pre-pr-review-*.md` docs exist for `#133` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0) |
| Typed lint & `void` / `eslint-disable` policy | `pnpm lint` + filtered diff scan (`git diff 583bf35c -- src/` on added lines for `\bvoid\b\|eslint-disable`) | Pass (exit 0; 2 added `void` calls at `src/app/_frontend/reader.tsx:2573` and `:2576`, both carrying same-line `// never rejects` reason comments; 0 `eslint-disable` directives) |
| Targeted reader DOM suite | `pnpm exec vitest run src/app/_frontend/readerPage.test.tsx` | Pass (1 file, 74 tests, including all 5 new tests in `the Outbox while its tab is hidden`) |
| Full unit & DOM test suite | `pnpm exec vitest run --reporter=dot` | Pass (166 files, 2,364 tests, exit 0) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | Pass (all 3 exit 0) |
| Full surface & isolation check | `git grep` for `setInterval`, `loadOutbox`, `visibilitychange`, `document.hidden` across `src/` + `git diff` on `useNewItemsProbe.ts` and `demo.tsx` | Pass (`reader.tsx:2573` is the sole Outbox poller; `useNewItemsProbe.ts` and `demo.tsx` are untouched; explicit `loadOutbox()` callers remain active) |
| Tautology audit (Phase 4.5) | Read all 5 new tests (`src/app/_frontend/readerPage.test.tsx:655-769`) for removal tests and tautology shapes; traced each against `$BASE:src/app/_frontend/reader.tsx:2563-2571` via `git show` | Pass (0 removal tests, 0 tautology shapes, all 5 fail red at `$BASE`; full base-checkout vitest run via `git worktree add` was not run per non-Claude reviewer rules) |
| Live browser / Mongo gates (`gate-outbox-view.mjs`, `gate-fetch-status.mjs` legs G, I and J, `gate-optimistic-save.mjs`, `gate-mode.mjs`) | Not run locally (Phase 3 no-infrastructure rule: requires running lane dev server, MongoDB, and Mailpit); static review completed | Not run locally; static inspection confirmed each gate opens one visible page per browser context and never relies on polling from a hidden tab |

**Overall:** The change cleanly implements every requirement of `riverbed#133`: the 4-second Outbox poll stops while the tab is hidden, reloads at once on return so the list, save status badges, and failure notice catch up immediately, restarts the 4-second cadence from return, leaves the new-items probe untouched, and adds five focused tests covering hiding, return, failure notices, opening hidden, retries completing while hidden, and view switches. Typecheck, lint, all three CI source gates, and all 2,364 unit/DOM tests pass with zero confirmed defects. Run the four named browser/Mongo gates (`gate-outbox-view`, `gate-fetch-status`, `gate-optimistic-save`, `gate-mode`) in a live lane before merging.

## Confirmed Issues

No confirmed issues.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Stale closure of `loadOutbox` inside `useEffect([view])` (`src/app/_frontend/reader.tsx:2568-2585`) — cleared: `loadOutbox` (`reader.tsx:1930-1940`) only closes over module imports (`runOutboxLoad`, `fetchOutbox`, `reconcileInFlightRows`, `toast`, `OUTBOX_TOAST_CLASS`), React refs (`outboxFetchSeqRef`, `outboxAppliedSeqRef`, `retryingRef`, `outboxFailureToastRef`), and stable `useState` setters (`setOutbox`, `setInFlightSaves`), so no state value can go stale across renders.
- `clearInterval(t)` without resetting `t = undefined` (`src/app/_frontend/reader.tsx:2572`) — cleared: calling `clearInterval` again with an already-cleared handle on a repeated hide or unmount is a spec-defined no-op in browsers, jsdom, and Node, and `poll()` always clears any prior handle before arming a new interval.
- Sonner dismiss/re-raise `delete: true` merge hazard on `outboxFailureToastRef` (`src/app/_frontend/reader.tsx:1906-1929`) — cleared: unlike `kickWarning.ts`'s fixed `KICK_TOAST_ID`, `onOutboxReadFailed` calls `toast.error(...)` without a fixed `id`, so every raise allocates a new Sonner toast id and never merges into a dismissing entry.
- One-time bootstrap / view-change `loadOutbox()` when a tab opens hidden (`src/app/_frontend/reader.tsx:2523, 2560`) — cleared: issue `#133` targets the repeating 4-second poll while hidden; the initial mount/view load stays intact, and `poll()` arms no interval until `visibilitychange` makes the tab visible (covered by test 3 in `readerPage.test.tsx:730-739`).
- Slow in-flight poll rejecting after a return poll succeeds (`src/app/_frontend/readerOutboxLoad.ts:207`) — cleared: `runOutboxLoad` already calls `onReadFailed` without a `dispatchedAt === seqRef.current` check on overlapping polls; this branch does not widen that behaviour (it reduces overlapping polls) and the next 4-second poll recovers it.
- Explicit user-initiated `loadOutbox()` calls while hidden (`retrySave`, `removeSave`, `save`) — cleared: only the 4-second interval is gated on `!document.hidden`, so a retry that settles while the tab is hidden still runs its single follow-up read and clears the `'syncing'` status (covered by test 4 in `readerPage.test.tsx:741-754`).
- `useNewItemsProbe.ts` (AC 8) and `/demo` parity (`src/app/_frontend/demo.tsx`) — cleared: `useNewItemsProbe.ts` is untouched (keeping hidden-tab probing per AC 8), and `demo.tsx` has no Outbox `setInterval`.
- Multi-tab visibility interaction in the four named gates (`gate-outbox-view.mjs`, `gate-fetch-status.mjs`, `gate-optimistic-save.mjs`, `gate-mode.mjs`) — cleared: each `newPage()` across all four scripts lives in its own `BrowserContext`, so pages remain visible (`document.hidden === false`) throughout every gate run.
- `void` policy and comment rules (`src/app/_frontend/reader.tsx:2566-2567, 2573, 2576`; `src/app/_frontend/readerPage.test.tsx:687`) — cleared: both added `void` calls carry same-line `// never rejects` reason comments backed by `runOutboxLoad`'s trailing `.catch(() => false)`; the poll comment explains the intentional divergence from AC 8 (`riverbed#133`); and the `afterEach` comment explains why `Reflect.deleteProperty` restores jsdom's prototype getters.
- `NOTICE` string assertion in test 2 (`src/app/_frontend/readerPage.test.tsx:711`) — cleared: under `tests-state-a-rule`, asserting the toast text to observe whether the failure-notice branch is raised or dismissed is a behaviour check, not a copy test.

## Minor / nits

- `src/app/_frontend/readerPage.test.tsx:701` checks row ids and per-row status badges (`data-save-id` and `data-status`) on return without separately querying the sidebar badge (`outbox-pending-count`); `outboxPending` (`src/app/_frontend/reader.tsx:4047`) is derived directly from `outbox.length + inFlightSaves.size`, which the same `loadOutbox()` updates.
- `src/app/_frontend/readerPage.test.tsx:7-9` (`WHAT THIS CANNOT OBSERVE.`) lists `scripts/gate-mark-all.mjs`, `scripts/gate-article.mjs`, and `scripts/gate-feeds-add.mjs` and does not add `scripts/gate-outbox-view.mjs` or `scripts/gate-fetch-status.mjs` (consistent with the other later `describe` blocks in that file).

## Test quality

Tests added: 5 · green against `$BASE` (assert nothing new): 0 (traced against `$BASE:src/app/_frontend/reader.tsx:2563-2571` via `git show`; full base-checkout vitest execution via `git worktree add` not run per non-Claude reviewer rules) · removal tests: 0 · tautology shapes found: 0.

All 5 tests in `src/app/_frontend/readerPage.test.tsx:655-769` drive the real `<ReaderPage />` component and assert real fetch counts, rendered outbox rows/statuses, and Sonner toast DOM state:
1. `asks for nothing, reads at once on return, and then polls every four seconds again` (`:692-707`) — red at `$BASE` (`reads()` is 15 during the 60s hidden window, not 0) and pins the 4s timer reset after return (`3,900ms` stays at 1 read, `+8,000ms` reaches 3).
2. `takes the failure notice down on return, and raises it for a read that fails on return` (`:709-728`) — red at `$BASE` (hidden poll clears the notice during the 60s window, and return triggers no immediate read).
3. `starts the poll of a tab that opened hidden when it is first shown` (`:730-739`) — red at `$BASE` (`openOutbox()` starts the 4s poll while hidden, producing 15 reads during 60s).
4. `still reads after a retry that ends while the tab is hidden, and only once` (`:741-754`) — red at `$BASE` (16 reads during 60s instead of 1) and also catches over-gating `loadOutbox()` itself.
5. `stops for good in another view, also after the tab comes back` (`:756-768`) — red at `$BASE` (return after 50ms triggers 0 reads instead of 1) and pins `visibilitychange` listener cleanup on view exit.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (166 files, 2,364 tests), and the three CI source gates (`gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, `gate-capture-consumers.mjs`) are all green.
- **Commit hygiene:** Working tree had 0 uncommitted files before this review doc; commit `docs/reviews/riverbed-133/pre-pr-review-1.md` with subject `riverbed#133 pre-PR review 1` if desired.
- **Likely reviewer asks:** Run the four live browser/Mongo gates named in `#133`'s constraints (`gate-outbox-view`, `gate-fetch-status` legs G, I and J, `gate-optimistic-save`, and `gate-mode`) in the lane before merging.

## Verdict

**Ready to open PR** (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW). No code fixes are required; confirm the four live gates named in `#133` pass in the lane before merging.
