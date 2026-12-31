# Pre-PR review: riverbed#87 Keep articles read by scrolling in the list until a refresh

**Branch:** `riverbed-87-keep-read-rows` vs `e3bd8a6d5309ce6a92f720fefb2382762ced3857` (explicit `--fresh` base-branch argument; merge-base `e3bd8a6d5309ce6a92f720fefb2382762ced3857`, `riverbed#87 pre-PR review 1 remediation record`)
**Reviewed at:** HEAD `700c72dbaef9c201a8eba09e4662c97d384898e8` (`riverbed#87 pre-PR reviews 2 and 4: plain wording for no confirmed issues`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc and its repros), 13 files total, +1438 / −63 (including 3 files, +125 / −1, brought in by `c392f564e4802574cf7235ff79a18c2db2530890`, `riverbed#87 Merge main (riverbed#96 staging build)`)
**Reviewed against:** `nick-vogel/riverbed#87` ("River mode's list jumps on iPhone when read articles leave it"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, global review rules, and prior Approach decisions in `docs/reviews/riverbed-87/pre-pr-review-1.md` through `pre-pr-review-4.md`
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Working surface & commit range | `git diff --stat` / `--name-status` / `git log --oneline` from `e3bd8a6d5309ce6a92f720fefb2382762ced3857` to `700c72dbaef9c201a8eba09e4662c97d384898e8` | Clean tree before doc write; 13 files (+1438 / −63), 10 branch code/test/review commits + 1 `main` merge (`c392f56`) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | **Pass** (0 errors) |
| Typed lint & `void` / `eslint-disable` policy | `pnpm lint` (`eslint .`) + filtered added-line diff scan over `src/` and `scripts/` | **Pass** (0 lint errors; 0 expression-position `void` additions and 0 `eslint-disable` additions in changed lines) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | **Pass** (all 3 exit 0) |
| Reader unit & DOM suites | `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx src/app/_frontend/readerReload.test.ts src/app/_frontend/readerListRender.test.tsx src/app/_frontend/readerPage.test.tsx src/app/_frontend/readerRemoval.test.ts` | **Pass** (5 files, all passing) |
| Full unit & DOM test suite | `pnpm exec vitest run --reporter=dot` | **Pass** (166 files, 2,359 tests, exit 0) |
| Differential harness on `readerReload.ts` (`HEAD` vs `$BASE`) | Temp Vitest suite importing `git show e3bd8a6:src/app/_frontend/readerReload.ts` beside `HEAD` across 14 unchanged `placeAfterReload` inputs, 2 intentionally diverged `placeAfterReload` inputs, and `mergeReload` inputs | **Pass** (17/17: byte-identical on all 14 unchanged `placeAfterReload` cases and `mergeReload`; expected divergence only on the 2 fallback cases changed for review 3 Finding 2) |
| Preserved repros from earlier rounds | `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/vitest.config.mjs` and `--config docs/reviews/riverbed-87/repro/adversarial.vitest.config.ts --root .` | Review 1 Findings 1, 2, 3 and Review 3 Findings 1, 2, 3, 4a, 4b, 8 all **pass**; deferred LOWs (Review 1 Finding 4; Review 3 Findings 5, 6, 7) still fail red as expected |
| Unbound `window.fetch` check for `scripts/gate-refresh-read.mjs` | Headless Playwright Chromium `page.evaluate` running `const realFetch = window.fetch; await realFetch('data:text/plain,ok')` | **Pass** (`{ ok: true }`, no `Illegal invocation`) |
| New candidate repros (Phase 5) | Executed against `HEAD` and preserved in `docs/reviews/riverbed-87/repro/review-5.repro.test.tsx` (`pnpm exec vitest run --config docs/reviews/riverbed-87/repro/review-5.vitest.config.ts --root .`) | Confirmed 2 LOW pre-existing defects (3/3 repro cases fail red on exact assertions); cleared scrolled-down swipe + failed auto-marks, grid `putRowBack`, post-refresh `putRowBack`, and failed left-swipe on dimmed row |
| Test tautology audit (Phase 4.5) | Manual inspection of all 20 added test cases in `readerKeepRead.test.tsx` and 3 updated/added tests in `readerReload.test.ts` + differential check on `readerReload.ts` + commit history check; full base-checkout Vitest run via `git worktree add` not run per non-Claude reviewer rules | **Pass** (0 removal tests, 0 tautologies; 2 tests green at `$BASE` are verified regression/rework guards) |
| Live Mongo / Playwright gates (`scripts/gate-retirement.mjs`, `scripts/gate-refresh-read.mjs`, etc.) | Not run locally (requires running lane dev server with `ALLOW_LOOPBACK_FETCH=1`, Mailpit, and MongoDB) | Not run locally; must be confirmed green in the lane before merge |

**Overall:** Every change landed since `e3bd8a6` (review 3 Findings 1–4 fixes and reworks, `8d2487d` `putRowBack`, `d57e060` `unbadgedJustMarked`, `01abe13` `gate-refresh-read.mjs` fetch hold, and `c392f56` merge of `main`) is sound, well-tested, and introduces zero regressions. Two **LOW**, pre-existing (relative to `$BASE`) defects were proved by execution in adjacent code paths touched by `8d2487d` and `c217d45`: `removeItems` leaving `itemsRef.current` stale at `scrollTop === 0` or off-screen (resurrecting a swiped row whose mark succeeded beside failed auto-marks), and `removeFeedRows` allowing a late failed manual mark or save to reinsert an article from an unsubscribed feed before the follow-up reload settles. There are **0 CRITICAL, 0 HIGH, and 0 MEDIUM** findings; the branch is ready to open a PR once the live browser/Mongo gates (`gate-retirement.mjs` and `gate-refresh-read.mjs`) are confirmed green in the lane.

## Approach decisions

Carried forward from `pre-pr-review-1.md` and `pre-pr-review-3.md`, plus the mechanisms added since `e3bd8a6`:

- **Non-`flushSync` ref synchronisation in `replaceItems`:** `applyWithoutFlush()` updates `selectedIdRef.current`, `itemsRef.current`, and `visibleItemsRef.current` synchronously alongside queued state on the `!screen` and `!screen.list` branches (`efd0130`).
- **Feed unsubscribe row removal through `replaceItems`:** `removeFeedRows` routes through `replaceItems(next, { refresh: false })` (`a796585`) and evicts the feed's rows from `heldBackRef.current` before its early return (`c217d45`).
- **`dropReadRef` ownership:** the newest list read (`seq === loadSeqRef.current`) clears `dropReadRef.current` both when it lands and when it fails, regardless of whether that read itself passed `dropRead: true` (`aa4caf6`).
- **`placeAfterReload` fallback placement:** keeps a prior screen offset only for a surviving row from `onward`; any fallback (`above` survivor or `next[0]` when no prior row survives) gets `where: null` (`d3ba9a1`, `13c4544`, `3b74844`).
- **Capped detection for undated tails:** `loadUnread` computes `capped` in the reader using `windowFloor` or an undated last item with `fresh.length < j.totalUnread`, leaving `listWindowFloor` returning `null` for undated tails so the new-items probe stays unbounded (`bac7839`, `8f401d2`).
- **Manual rollback ref sync (`putRowBack`):** `mark` and `runSave` rollbacks update `itemsRef.current` synchronously alongside `setItems(restore)` so a same-batch `replaceItems` from failed auto-marks does not drop the restored row (`8d2487d`).
- **Inline `Undo` badge lifecycle:** both `'unread'` and `'undo'` remove `itemId` from `justMarked` in `mark`'s `apply` and restore it on rollback when it had been set (`d57e060`).
- **`gate-refresh-read.mjs` discrimination staging:** holds `/app-reader/unread` inside the page via `window.fetch` until the positional toast selector settles on `Mark all read`, instead of a fixed 40 ms sleep (`01abe13`).

## Confirmed Issues

### 1. A swiped article whose mark succeeds beside failed auto-marks at the top or off-screen is put back into the unread list — LOW
- **Location:** `src/app/_frontend/reader.tsx:4410-4422` (`removeItems`)
- **Attribution:** Pre-existing, untouched relative to `$BASE` (`e3bd8a6`, where `git show e3bd8a6:src/app/_frontend/reader.tsx` lines 4394–4408 and 3709–3724 have the exact same `removeItems` non-flush branch and `autoMarkRead` `replaceItems` restore; relative to `origin/main` `fbb8c4c`, introduced earlier on the `#87` branch when `autoMarkRead` began restoring held-back rows via `replaceItems`). Commit `8d2487d` fixed the mirror-image stale-ref write in `putRowBack` and explicitly checked `removeItems`, leaving it unchanged on the assumption that taking rows out cannot lose one; it missed that leaving a removed row in `itemsRef.current` causes `replaceItems` to resurrect it.
- **Real-world trigger:** In River mode, the user scrolls past several articles (putting auto-marks in flight on a flaky connection), taps Refresh (landing at `scrollTop === 0` because a new article arrived, or navigating to Outbox / another view while those marks remain in flight), and swipes another article left. When the connection recovers and the swipe mark succeeds (`200`) in the same response batch that an older auto-mark fails (`500`), `finishExit` calls `removeItems([itemId])`, which leaves the swiped row in `itemsRef.current`, and the failed auto-mark's `replaceItems` immediately overwrites the queued removal. Rated **LOW** because no unread article is lost, server state and unread counts stay correct, the next reload/refresh clears the dimmed row, and the trigger requires a succeeding swipe mark and a failing auto-mark to resolve in the same event-loop turn while at `scrollTop === 0` or off-screen.

**Evidence** — `src/app/_frontend/reader.tsx:4410-4422`:
```ts
  const removeItems = (ids: Iterable<string>) => {
    const removeSet = new Set(ids)
    const apply = () => setItems((prev) => prev.filter((i) => !removeSet.has(i.id)))
    const list = scrollRef.current
    if (!list || list.scrollTop <= 0) {
      apply()
      return
    }
```

**Failure mode** — When `scrollTop === 0` or the unread list is unmounted (`!list`), `removeItems` queues a functional `setItems` update without calling `flushSync` and without updating `itemsRef.current`. If `autoMarkRead`'s `.then` runs in the same microtask batch (after a swipe mark settles ok and calls `finishExit` -> `removeItems(['a7'])`), `replaceItems(restoreRemovedRow(itemsRef.current, [row], itemId, false), { refresh: false })` builds `next` from the stale `itemsRef.current` (still containing `a7`) and calls `setItems(next)`, wiping out the queued removal. Proved by execution: in `review-5.repro.test.tsx` (`Finding 1a` at `scrollTop === 0` and `Finding 1b` off-screen in Outbox), `a7` remains mounted in `mounted()` with `dimmed: true` and `hasUndo: false`, contradicting the completed swipe and toast.

**Recommended fix** — Mirror `itemsRef.current` synchronously on the non-`flushSync` branch of `removeItems`, matching `putRowBack` (`8d2487d`) and `replaceItems`'s `applyWithoutFlush` (`efd0130`):
```diff
   const removeItems = (ids: Iterable<string>) => {
     const removeSet = new Set(ids)
-    const apply = () => setItems((prev) => prev.filter((i) => !removeSet.has(i.id)))
+    const filter = (prev: UnreadItem[]) => prev.filter((i) => !removeSet.has(i.id))
+    const apply = () => setItems(filter)
     const list = scrollRef.current
     if (!list || list.scrollTop <= 0) {
+      itemsRef.current = filter(itemsRef.current)
       apply()
       return
     }
```

**Remediation brief**
- **Design intent:** `itemsRef.current` is the synchronous mirror of the unread list read by same-batch writers (`replaceItems`, `putRowBack`, `mark`, `runSave`). When `removeItems` runs on a scrolled list, `removeWithCompensation` calls `flushSync(apply)` so React renders and updates `itemsRef.current` immediately; when `!list || list.scrollTop <= 0`, `removeItems` does not flush, so it must update `itemsRef.current` itself just like `putRowBack` and `applyWithoutFlush`. `visibleItemsRef.current` must NOT be updated here because `advanceSelectionPastRemoved` depends on `visibleItemsRef.current` + `pendingAdvanceRemovalsRef` remaining stable across same-batch removals until render.
- **Full surface:** `src/app/_frontend/reader.tsx:4410-4422` (`removeItems`). All five callers (`markAllInScope` at `:1705`, `mark` at `:3242`, `runSave` at `:3594`, deferred sheet drain at `:3956`, `finishExit` at `:4633`) read `itemsRef.current` before calling `removeItems` and need no change.
- **Must preserve:** Same-batch keyboard selection advance (`advanceSelectionPastRemoved` at `:4255-4280`, pinned by `readerPage.test.tsx` and `readerSelectionAdvance.test.ts`), scrolled-down scroll compensation in list and grid (`readerRemoval.test.ts`, `readerListRender.test.tsx`), and `putRowBack` / `autoMarkRead` same-batch rollback (`readerKeepRead.test.tsx`).
- **Do not touch:** Do not update `visibleItemsRef.current` inside `removeItems`, and do not change the scrolled-down `removeWithCompensation` branch (verified passing in Candidate 1b).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/review-5.vitest.config.ts --root . -t "Finding 1"` (both `Finding 1a` and `Finding 1b` fail red now with `'a7'` still in `mounted()`, and must pass after the fix).

### 2. A manual mark or save that fails after unsubscribing from its feed puts an article from that feed back into the unread list — LOW
- **Location:** `src/app/_frontend/reader.tsx:2401-2406` (`removeFeedRows`) and `src/app/_frontend/reader.tsx:3129-3134` (`putRowBack`)
- **Attribution:** Pre-existing, untouched relative to `$BASE` (`e3bd8a6`, where `git show e3bd8a6:src/app/_frontend/reader.tsx` lines 2396–2400 show `removeFeedRows` without tracking unsubscribed feeds or bumping `listGenRef`). Commit `c217d45` added `heldBackRef` cleanup to `removeFeedRows` for failed auto-marks (`review 3 finding 4`), and `8d2487d` extracted `putRowBack` with the existing `listGenRef.current !== genAtApply` check.
- **Real-world trigger:** The user clicks Mark read or Save on an article from Feed 1 while its request is slow or failing, then immediately unsubscribes from Feed 1 in Manage Feeds or the sidebar. If the mark or save fails before the unsubscribe's follow-up `/app-reader/unread` returns (or if that reload also fails), `putRowBack` sees `listGenRef.current === genAtApply` and reinserts the Feed 1 article into the unread list until the next successful list read. Rated **LOW** because the resurrected article disappears on the next successful reload/refresh and no unread article from surviving feeds is lost.

**Evidence** — `src/app/_frontend/reader.tsx:2401-2406` and `:3129-3134`:
```ts
  const removeFeedRows = (feedId: string) => {
    for (const [id, row] of heldBackRef.current) if (row.feedId === feedId) heldBackRef.current.delete(id)
    const next = itemsRef.current.filter((i) => i.feedId !== feedId)
    if (next.length === itemsRef.current.length) return
    replaceItems(next, { refresh: false })
  }
```
```ts
  const putRowBack = (snapshot: UnreadItem[], itemId: string, genAtApply: number) => {
    const listReplaced = listGenRef.current !== genAtApply
    const restore = (rows: UnreadItem[]) => restoreRemovedRow(rows, snapshot, itemId, listReplaced)
    itemsRef.current = restore(itemsRef.current)
    setItems(restore)
  }
```

**Failure mode** — `mark` (`:3237`) and `runSave` (`:3592`) snapshot `itemsRef.current` and `genAtApply = listGenRef.current` on apply. `removeFeedRows` clears `heldBackRef` and removes Feed 1's rows via `replaceItems`, but leaves `listGenRef.current` unchanged and records no removed feed id. When the in-flight manual mark or save fails before the follow-up `loadUnread()` settles, `putRowBack` computes `listReplaced = false` and reinserts the article from the unsubscribed feed. Proved by execution: in `review-5.repro.test.tsx` (`Finding 2`), `'a6'` (from unsubscribed `feed-1`) reappears in `mounted()` when returning to All.

**Recommended fix** — Track unsubscribed feed ids in a ref (`removedFeedsRef`) populated in `removeFeedRows`, skip restoring rows whose `feedId` is in `removedFeedsRef` inside `putRowBack`, and clear any feed id that reappears in a fresh `loadUnread` folder tree (so re-subscribing to a feed works cleanly). Do **not** fix this by bumping `listGenRef.current` in `removeFeedRows`, which would suppress rollback for a failed manual mark or save on a *surviving* feed if the unsubscribe's follow-up reload also failed:
```diff
+  const removedFeedsRef = useRef(new Set<string>())
```
In `loadUnread` (`src/app/_frontend/reader.tsx:1265`, right after `if (sorted) foldersRef.current = sorted`):
```diff
+        if (sorted) for (const f of sorted) for (const x of f.feeds) removedFeedsRef.current.delete(x.feedId)
```
In `removeFeedRows` (`src/app/_frontend/reader.tsx:2401-2406`):
```diff
   const removeFeedRows = (feedId: string) => {
+    removedFeedsRef.current.add(feedId)
     for (const [id, row] of heldBackRef.current) if (row.feedId === feedId) heldBackRef.current.delete(id)
```
In `putRowBack` (`src/app/_frontend/reader.tsx:3129-3134`):
```diff
   const putRowBack = (snapshot: UnreadItem[], itemId: string, genAtApply: number) => {
+    const feedId = snapshot.find((r) => r.id === itemId)?.feedId
+    if (feedId && removedFeedsRef.current.has(feedId)) return
     const listReplaced = listGenRef.current !== genAtApply
     const restore = (rows: UnreadItem[]) => restoreRemovedRow(rows, snapshot, itemId, listReplaced)
     itemsRef.current = restore(itemsRef.current)
     setItems(restore)
   }
```

**Remediation brief**
- **Design intent:** Unsubscribing from one feed in `All` removes only that feed's rows and must keep other feeds' in-flight mutations intact. Recording the unsubscribed `feedId` in `removedFeedsRef` (cleared if the server later returns that feed in `sorted`, e.g. after re-subscribing) blocks late `putRowBack` rollbacks only for the unsubscribed feed, even when the follow-up `loadUnread` is delayed or fails, without breaking rollback for surviving feeds.
- **Full surface:** `src/app/_frontend/reader.tsx:1017` (ref declaration beside `heldBackRef`), `:1265` (`loadUnread` clearing re-subscribed feeds when `sorted` arrives), `:2402` (`removeFeedRows` adding `feedId` before the early return), and `:3129-3134` (`putRowBack` skipping removed feeds for both `mark` at `:3308` and `runSave` at `:3615`).
- **Must preserve:** Failed manual marks and saves on *surviving* feeds still restore their rows when another feed is unsubscribed (`readerKeepRead.test.tsx`); re-subscribing to a feed restores normal rollback behaviour for it; `removeFeedRows` still runs its `heldBackRef` eviction before the early return (`c217d45`).
- **Do not touch:** Do not bump `listGenRef.current` in `removeFeedRows` (would break rollback for surviving feeds if the follow-up reload fails). Note that the pre-existing `adjustUnreadCount` rollback on a failed mark after unsubscribe is separate (same family as the deferred LOW count mismatch in `pre-pr-review-3.md`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/review-5.vitest.config.ts --root . -t "Finding 2"` (fails red now with `'a6'` back in `mounted()`; must pass after the fix).

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `loadUnread` `.catch` clearing `dropReadRef.current` (`aa4caf6`, `src/app/_frontend/reader.tsx:1297-1298`) — cleared: checked all four request-ordering interleavings (refresh fails alone; refresh overtaken by failing poll; refresh overtaken by newer refresh; poll overtaken by newer refresh); gating on `seq === loadSeqRef.current` ensures only the newest read owns `dropReadRef` and never clears a newer refresh's intent.
- `capped` calculation in `loadUnread` (`bac7839`, `8f401d2`, `src/app/_frontend/reader.tsx:1266-1270`) — cleared: empty `fresh` leaves `last = undefined` in `mergeReload` so nothing extra is kept; dated tails ignore `fresh.length < j.totalUnread` so concurrent arrivals never flip `capped`; undated tails at the cap keep older undated rows on screen; `listWindowFloor` stays untouched for the new-items probe. (The narrow undated-tail arrival race and 5,000-item scoped undated cap remain accepted pre-existing LOW notes already recorded in `pre-pr-review-3.md`.)
- `placeAfterReload` fallback changes (`d3ba9a1`, `13c4544`, `3b74844`, `src/app/_frontend/readerReload.ts:110-120`) — cleared: verified byte-identical to `$BASE` across 14 unchanged inputs via differential harness, and verified across list/grid on-screen and off-screen branches in `replaceItems` (`reader.tsx:4502-4549`), `restored` Undo, and empty `next`.
- `heldBackRef` eviction in `markAllInScope` (`:1699`) and `removeFeedRows` (`:2402`) (`c217d45`) — cleared: `scopeFeedIds()` returns all feeds in the current scope regardless of `unreadCount` (including feeds whose count already dropped to 0 from auto-marks), `removeFeedRows` evicts before its early return when no rows of that feed are mounted, and failed Mark all read / Mark all read Undo reload from the server cleanly.
- `putRowBack` (`8d2487d`, `src/app/_frontend/reader.tsx:3129-3134, 3308, 3615`) across list/grid, top-of-list, scrolled-down, off-screen, and post-refresh failure — cleared: tested in list, grid, scrolled-down, and post-refresh scenarios; `putRowBack` keeps `itemsRef.current` in sync with `setItems(restore)` for both `mark` and `runSave` rollbacks without moving scroll position or selection unexpectedly.
- `unbadgedJustMarked` in `mark` (`d57e060`, `src/app/_frontend/reader.tsx:3172, 3271-3272, 3300-3301`) across Mark unread button (list/grid), left swipe, keyboard `m`, and failed Undo / Mark unread / left swipe — cleared: tested failed left swipe on a dimmed auto-read row (restores dimmed state, restores Undo, survives next poll); clearing and restoring `justMarked` matches `mark`'s existing `badgedJustMarked` pattern. (If `runSave` succeeds on a sheet-open row while a separate `mark('unread')` fails, `pendingSheetRemovalRef` still removes the row when the sheet closes.)
- `removeItems` when scrolled down (`scrollTop > 0`) beside failed auto-marks — cleared by execution: `removeWithCompensation` calls `flushSync(apply)`, updating `itemsRef.current` synchronously before `autoMarkRead`'s `.then` runs (Candidate 1b passed).
- `scripts/gate-refresh-read.mjs` fetch hold (`01abe13`, `:424-465`) — cleared: verified unbound `const realFetch = window.fetch; realFetch(...)` succeeds in headless Chromium `page.evaluate` without `Illegal invocation`; `gate-refresh-read.mjs` does not block service workers (`browser.newContext()` at `:99`), so the in-page hook and its comment accurately match `CLAUDE.md` trap #7; `finally` always calls `release()` and restores `window.fetch`; mutant `READ_TOAST = '[data-sonner-toast]'` still fails `assert(marked.marked, ...)`.
- `.github/workflows/staging.yml` and `docs/reviews/riverbed-96/pre-pr-review-{1,2}.md` (`c392f56`) — cleared: exact merge of `origin/main` PR #97 (`fbb8c4c`), matching `.github/workflows/release.yml`'s `cleanup: false` and `outputs: type=image,push=true,compression=zstd,compression-level=3`.
- Earlier deferred LOW findings from `pre-pr-review-1.md` (Finding 4) and `pre-pr-review-3.md` (Findings 5, 6, 7) — unchanged since `$BASE` (`e3bd8a6`), already tracked in those docs; not re-filed as regressions here.

## Minor / nits

- `src/app/_frontend/reader.tsx:325, 4234, 4400, 4471` — comments still describe `replaceItems` as putting a new server answer in place (it also restores failed auto-marks and removes unsubscribed feeds' rows; already noted in `pre-pr-review-1.md` and `pre-pr-review-2.md`).

## Test quality

- **Tests added / modified since `$BASE` (`e3bd8a6`):** 20 test cases across 8 blocks in `src/app/_frontend/readerKeepRead.test.tsx` plus 3 modified/added tests in `src/app/_frontend/readerReload.test.ts`.
- **Green against `$BASE` (assert nothing new):** 0 tautologies. Two tests are expected to pass at `$BASE` for valid historical reasons verified in git history:
  - `readerKeepRead.test.tsx` `keep their Undo, and their place through a reload, when mark-unread fails` (`d57e060`): passes at `$BASE` only because `$BASE` never removed `Undo` on `mark-unread`; guards the rollback half of `d57e060` (and its `undo` sibling was red at `$BASE`). Keep.
  - `readerKeepRead.test.tsx` `are the only read ones that stay, even when an article arrives while the server answers` (`8f401d2`): passes at `$BASE` only because `$BASE` lacked the `totalUnread` cap check; proved red against `bac7839` and guards the `8f401d2` rework. Keep.
  - Full base-checkout Vitest execution via `git worktree add` was not run per non-Claude reviewer rules; `readerReload.test.ts`'s 3 changed cases were verified red against `$BASE` via the temp differential harness importing `git show e3bd8a6:src/app/_frontend/readerReload.ts`.
- **Tautology shapes / removal tests found:** 0. `offer no Undo once they are marked unread with ...` asserts a runtime state transition (asserting `undo` is present first, then absent after marking unread), not a deleted feature. `readerKeepRead.test.tsx` retains its `WHAT THIS CANNOT OBSERVE` comment naming `scripts/gate-retirement.mjs` per `.claude/rules/no-test-database.md`.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (166 files / 2,359 tests), `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all pass. Confirm live browser/Mongo gates (`scripts/gate-retirement.mjs` and `scripts/gate-refresh-read.mjs`, plus the reader suite) pass in the lane before opening or merging the PR.
- **Commit hygiene:** Commit `docs/reviews/riverbed-87/pre-pr-review-5.md` (and `docs/reviews/riverbed-87/repro/review-5.{repro.test.tsx,vitest.config.ts}` if preserving the LOW repros) with subject `riverbed#87 pre-PR review 5`.
- **Likely reviewer asks:** Confirmation that live `scripts/gate-retirement.mjs` and `scripts/gate-refresh-read.mjs` passed in the lane, and whether the 2 LOW findings here (alongside the deferred LOWs from reviews 1 and 3) will be fixed now or tracked as follow-ups.

## Verdict

**Ready to open a PR** (with optional follow-ups for the 2 pre-existing **LOW** findings proved above, and subject to live `scripts/gate-retirement.mjs` and `scripts/gate-refresh-read.mjs` passing in the lane). Zero CRITICAL, zero HIGH, and zero MEDIUM issues were found across the working surface since `e3bd8a6` (0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 LOW).
