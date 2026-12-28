# Pre-PR review: riverbed#38 five wrong states (adversarial)

**Branch:** `riverbed-38-wrong-states` vs `origin/main` (merge-base `d3c837d9497f33a6229a5afd27f0fa74293e143d`)
**Reviewed at:** HEAD `97df4fb5b4890ba85c422ddb92718f3574767abd` ("riverbed#38 Record the fixes for pre-PR review 3") + 0 files with uncommitted changes
**Re-check of:** `docs/reviews/riverbed-38/pre-pr-review-3.md`, added in `d864bf0`
**Scope:** the three fix commits, which match that doc's closure table:

- `4325663` "riverbed#38 pre-PR review 3 finding 1: Return a story un-read in Recently read to the unread list on /demo"
- `1d0b006` "riverbed#38 pre-PR review 3 finding 2: Step over a story that is already un-read on /demo"
- `179dbc8` "riverbed#38 pre-PR review 3 finding 3: Mark the article you page on from as read in River on /demo"

**Reviewed against:** the three findings of `pre-pr-review-3.md`
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (low effort), adversarial pass

## What was verified and how

"Before" means `demo.tsx` from the fix commit's parent, swapped in through a vitest plugin with the source left alone. The parents are `d864bf0`, `4325663` and `1d0b006`.

| Check | Method | Result |
| --- | --- | --- |
| The three preserved repros at HEAD | `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . break-demo` | Pass, 3 tests |
| The regression tests the fixes added, and the other `/demo` unit tests | `pnpm exec vitest run src/app/_frontend/demoReading.test.tsx src/app/_frontend/demo.test.tsx src/app/_frontend/demoTheme.test.tsx` | Pass, 37 tests |
| Typecheck, and lint on the two changed source files | `pnpm exec tsc --noEmit`, `pnpm exec eslint` | Pass |
| The 16 gates `gate-demo-suite.mjs --list` names | Run live, one at a time, on this lane's server, analytics confirmed at `127.0.0.1:9` | All 16 pass |
| Finding 1 closed through the other two controls: the row's Mark unread and the sheet's button | Scratch vitest probe on the real `DemoBody`, before and after | Fails before, passes after |
| Finding 3 closed through the Next button | Same | Fails before, passes after |
| Regression check, fix 1: un-reading with one feed selected | Same | After, the list holds all 4 of that feed's unread stories. Before, it held 1, which is finding 1 itself |
| Regression check, fix 1: the un-read settles after the visitor has opened and marked another story | `repro/recheck-3.repro.test.tsx` | **Broke.** Passes on `d864bf0`, fails at HEAD |
| Regression check, fix 2: stepping through all three until the sheet closes, a double `m`, and `m` after Mark all | Scratch probe, before and after | Same correct result on both sides |
| Regression check, fix 3: a half-typed note paged away from and back, then saved; a save, then the right arrow at once; `m`, then the right arrow at once; paging through a whole River | Same | Correct at HEAD. Paging a whole River now leaves 5 of 6 stories in Recently read (0 before), and all 6 rows stay in the list |
| The recommended fix for issue 1 | Scratch copy of `demo.tsx` swapped in the same way | The new repro, the three old ones, the 12 probes and the 37 unit tests pass. Not typechecked, and not run in a browser |

Not run: the full unit suite and the non-demo gates. The three fixes touch only `demo.tsx` and its test. Every result is from Node 26.3.0, below the `engines` range.

**Overall:** All three findings are closed. Fix 1 brought one LOW regression, which needs four actions inside 300 ms. Nothing here blocks the merge.

## Prior-review closure

| Finding of review 3 | Verdict |
| --- | --- |
| 1 (MEDIUM), a story un-read in Recently read is missing from the unread list | Closed, through `m`, the sheet's button and the row's button |
| 2 (LOW), un-reading two stories quickly opens one that is already unread | Closed, stepping back and stepping forward |
| 3 (LOW), the right arrow in River leaves the article unread | Closed, through the arrow, the Next button and a swipe past the last article |

## Confirmed Issues

### 1. On /demo, an un-read that settles late takes the open article out of the list, and paging stops — LOW

- **Location:** `src/app/_frontend/demo.tsx:437` (`loadUnread`), reached from `src/app/_frontend/demo.tsx:1211` (`markUnreadInHistorySheet`)
- **Attribution:** Introduced by `4325663`, the fix for finding 1 of `pre-pr-review-3.md`. The repro passes on its parent, `d864bf0`. The line in `loadUnread` is older (it is at the same place in `d3c837d`); the fix added a caller that can run it while an article is open.
- **Real-world trigger:** In Recently read, click Mark unread on a row, click All, open a story and press `m`, all before the first write settles (`FIXTURE_WRITE_SETTLE_MS`, 300 ms). LOW because four actions in 300 ms is faster than ordinary use, the data is sample data, and closing the article recovers from it.

**Evidence**

```ts
    await Promise.all([loadHistory(), loadUnread()])
```

```ts
    const page = await adapter.listUnread(scopeRef.current)
    setItems(page.items)
```

**Failure mode**: the open story was just marked read, so `mark` keeps its row until the sheet moves on. The late `loadUnread` replaces the list without it. The "N of total" counter goes, and the right arrow does nothing.

**Recommended fix**

```diff
-    setItems(page.items)
+    const openId = openItemRef.current?.id
+    const keepId = openId && pendingSheetRemovalRef.current.has(openId) ? openId : null
+    setItems((prev) => {
+      const at = keepId ? prev.findIndex((i) => i.id === keepId) : -1
+      if (at < 0 || page.items.some((i) => i.id === keepId)) return page.items
+      return [...page.items.slice(0, at), prev[at]!, ...page.items.slice(at)]
+    })
```

**Remediation brief**

- **Design intent:** `sheetIdx` is found by looking the open article up in `items`. So a story marked read or saved while open stays listed, and its id sits in `pendingSheetRemovalRef` until the sheet moves on or closes. A list re-read has to respect that hold, the same as `mark` and `runSave` do.
- **Full surface:** `src/app/_frontend/demo.tsx:437` only. Every caller of `loadUnread` gains the hold. By reading, not run: the swipe Undo toast at `src/app/_frontend/demo.tsx:891` reaches the same line on the base, so it gains it too.
- **Must preserve:** with no held article, the list is exactly what the adapter returned, so finding 1 stays closed. The held row still goes when the sheet moves on or closes, through the effect that flushes `pendingSheetRemovalRef`. `loadUnread` stays stable, since it reads refs only. Pinned by `demoReading.test.tsx` and by "finding 1" in `repro/break-demo.repro.test.tsx`.
- **Failure of the fix:** if the held row is no longer in the previous list, `at` is -1 and the adapter's list is used, as today.
- **Do not touch:** the re-read at `src/app/_frontend/demo.tsx:1211`. Removing it reopens finding 1 of `pre-pr-review-3.md`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . recheck-3` fails now and must pass after. Run `pnpm typecheck` too, because the diff was not typechecked here.

## Reviewed and Dismissed

- held: un-reading a story with one feed selected re-reads that feed only.
- held: `m` through every story in Recently read steps on, steps back at the end, and closes on the last one.
- held: a double `m` on one story moves on once.
- held: `m` on the first story after Mark all steps to the next one.
- held: a half-typed note survives paging on and back in River, where the story is now marked read, and it still saves to the Outbox.
- held: a save followed at once by the right arrow puts the story in the Outbox and not in Recently read.
- held: `m` followed at once by the right arrow in River removes the row and the pager reads "1 of 5".
- held: paging through a whole River keeps every row in the list, in order.
- cleared: the dimmed rows of a River session leaving the list after an un-read, `src/app/_frontend/demo.tsx:1211`, `pre-pr-review-3.md` finding 1 names this as dropped on purpose.

## Verdict

**The three findings are closed. One proven regression: 1 LOW, a follow-up.** No merge blocker.
