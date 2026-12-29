# Pre-PR review: riverbed#53 re-check of the fix for review 3 (adversarial)

**Branch:** `riverbed-53-reader-shortcuts` (PR #55) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`)
**Reviewed at:** HEAD `ec398ef6c5db3a02fae8125c3462d98115cbfecc` ("riverbed#53 pre-PR review 3 finding 1: record the fix"), no uncommitted changes
**Re-checked doc:** `docs/reviews/riverbed-53/pre-pr-review-3.md`
**Scope:** `95b181f` ("riverbed#53 pre-PR review 3 finding 1: a list reload marked the articles on screen as read with no scrolling"), the only code commit for that doc and the one its closure table names. `ec398ef` only records it
**Reviewed against:** finding 1 of review 3, issue #53, `CLAUDE.md`
**Date:** 2026-12-28
**Reviewer:** Opus 5.6, adversarial pass, 1 reader, no subagents

## What was verified and how

"Before" is the page with `95b181f` taken out as the browser loads it: no new observer after a list read, a passive effect, and no record of what is on screen. "Live" is a real browser against this worktree's dev server and a real Mongo. "Both" is Chromium and WebKit. River was on in every live check, except the River-off half of `reload-paths-live.mjs`. Unless a row says otherwise, each case ran once for each browser and version.

| Check | Browsers | Result |
| --- | --- | --- |
| Finding 1's repro, `adversarial-live.mjs` with `"articles on screen"` | both | `ok`, 0 marked without scrolling in all 4 settings |
| The fix's own repro, `reload-paths-live.mjs`, 8 setups | both | `ok` in all 16: none marked that was not passed, none missed |
| The fix's 9 new page tests on the code before it | none | 8 fail, as they should. The ninth is the River-off check, which passes on both sides |
| `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm lint` | none | 145 files, 1994 tests, pass. No type or lint errors |
| Wheel scrolling during reloads, 700 unread, grid and list | both | Held. Before: 54 cards falsely marked in the grid in each browser |
| Touch flings during reloads, phone width, grid (7 runs) and list (1 run) | Chromium | Held. Every marked card had been on screen in the 3 runs that sampled finely enough to tell |
| The retirement pass and reloads together, with the 30 second wait cut to 1.5 seconds | both | Held |
| Reloads behind an open article, then closing it | both | Held. Before: 45 marked in the grid, 15 of them on screen |
| Page frozen in the background while a reload lands, then back | Chromium | Held. Before: 15 marked in the grid |
| The list shrinks from about 280 rows to 3 | both | Held |
| First server-rendered list, scrolled before the scripts run | both | Held, same as before the fix |
| Jump to the top right after a reload, list | both | Held |
| Taller window with a reload | Chromium | Held |
| Wider window, turned phone, grid to list | both | **Marks cards on screen**, with and without the fix: finding 1 |
| Articles passed while the list reloads every 450 ms | both | A few missed, with and without the fix: finding 2 |
| Late web font | both | Held, but the font did not change the height of the grid, so this proves little |
| 14 gates, one at a time | Chromium | 13 pass: mode, retirement, grid, mark-all, keyboard, optimistic-mark, dot, pwa-touch, ribbon, swipe-feedback, sheet, recently-read, scope-persist. `refresh-read` is below |

**`refresh-read` fails now and then, and not because of the fix.** Its last step clicks "Mark all read" 40 ms after Refresh and expects that notice to settle first. When it does not, the step fails with "staging: a positional selector settles on a NON-read toast". The gate as committed failed 3 of 5 runs. A copy that can take the fix out failed 1 of 10 with the fix and 2 of 22 without it. Two more runs of the copy timed out at sign-in and are not counted.

### What the fix costs

500 cards in the grid, 900 unread, a feed being added, slow scrolling, 12 list reads for each row. The figure is the whole effect that reads every card's box, on an Apple M4 Pro with other work running.

| Browser | p50 | max |
| --- | --- | --- |
| Chromium | 1.9 ms | 2.2 ms |
| Chromium, processor slowed 4 times | 7 ms | 10.6 ms |
| WebKit | 3 ms | 3 ms |

It runs once for each list read, so every 2 seconds during an add. The layout time for each read did not go up (3.6 ms with the fix, 4.5 ms without, Chromium), so the boxes are read from a layout the browser needed anyway. No real phone was measured.

### Not run

- Momentum scrolling on a real iPhone. WebKit here has no touch flings to script.
- A tab hidden by another tab. The frozen page above stands in for it.
- Cards that change height when a picture loads. The grid card holds no picture (`src/app/_frontend/reader/GridCard.tsx`), and the list rows have a fixed height.

### Verdict

**The fix is right, and the branch is safe to merge.** Finding 1 of review 3 is closed: no list reload marked an article that nobody scrolled past, in any check here. No regression was found.

Two older problems remain, both outside this re-check. Finding 1 below is MEDIUM on its own, and it is the same with and without `95b181f`, so merging does not make it worse. Under the severity rule a MEDIUM normally blocks. The recommendation is to merge and give it its own issue, which is Nick's call. Finding 2 is LOW, and the fix did not make it worse.

## Confirmed Issues

### 1. A wider window, or a switch from grid to list, marks the cards on screen as read — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:5487-5545`, the River observer
- **Attribution:** pre-existing, untouched, and outside this re-check. The counts are the same with `95b181f` in and out, and `origin/main` has the same marking rule at `:5414`. `origin/main` itself was not run. It keeps its real severity because it changes what is unread with no notice.
- **Real-world trigger:** River mode, grid layout, scrolled part way. Make the window wider so the grid gets another column, or press the list button on a phone or a tablet. Not HIGH: at most 5 articles each time, all of them on screen a moment before, and they stay in the list, dimmed, until the next reload or the retirement pass.

**Evidence**

```tsx
if (wasVisible && scrolledPastUpward && defaultModeRef.current === 'river' && !s?.readAt) {
  autoMarkRead(id)
}
```

**Failure mode**: the cards move up because the page changed shape, the scroll position stays, and the observer takes that for scrolling past them. With 300 unread and no reload, the same in both browsers:

| Change | On screen | Marked with no scrolling |
| --- | --- | --- |
| Window from 700 to 1280 wide | 8 | 5 |
| Window from 1100 to 1280 wide | 8 | 5 |
| Grid to list at phone width (390) | 3 | 3, 2 of them from the screen |
| Grid to list at tablet width (768) | 4 | 4, 3 of them from the screen |

Turning a phone on its side marked 1 of 3 in Chromium with one set of articles and none with another. WebKit marked none. Grid to list in a 1280 wide window marked none at the four scroll positions tried.

**Recommended fix**: `docs/reviews/riverbed-53/repro/reflow-fix.patch`, which applies to HEAD. Its core:

```diff
+    const recordOnScreen = () => {
+      wasVisibleRef.current.clear()
+      const screenBox = list.getBoundingClientRect()
+      list.querySelectorAll<HTMLElement>('[data-item-id]').forEach((el) => {
+        const box = el.getBoundingClientRect()
+        if (box.bottom > screenBox.top && box.top < screenBox.bottom) wasVisibleRef.current.set(el.dataset.itemId!, true)
+      })
+    }
```

```diff
+    const resized = new ResizeObserver(() => {
+      if (sizeOf() === size) return
+      size = sizeOf()
+      report(observer.takeRecords())
+      recordOnScreen()
     })
+    if (content) resized.observe(content)
```

**Remediation brief**

- **Design intent:** River marks an article only when the person scrolls past it. `95b181f` applies that to a new list by recording what is on screen again. This applies the same step when the content changes size. A browser reports a size change before it reports what is visible, so the record is right by the time the cards are judged. Reports still waiting are handled first, so a card that was really passed is marked, and an old report cannot arrive late.
- **Full surface:** `src/app/_frontend/reader.tsx:5487-5545`. `src/app/_frontend/demo.tsx:1231-1290` has its own observer with the same rule and was not checked for this. jsdom has no `ResizeObserver`, so the page tests need a stand-in in `vitest.setup.ts`: without one, all 52 tests in `readerPage.test.tsx` fail. Add a test that changes the size and expects no marks.
- **Must preserve:** the observer is still made again for each list read, and what is on screen is still recorded before paint. Pinned by "River and a list that reloads" in `readerPage.test.tsx` and by `scripts/gate-mode.mjs`.
- **If the fix itself fails:** an article that leaves the screen in the same frame as a size change stays unread. That is the safe direction.
- **Still open after the fix:** the scroll position is not corrected, so the cards that were on screen end up above it, unread.
- **Do not touch:** `autoMarkRead`, and the timing of the retirement pass.
- **Proof:** `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/reflow-live.mjs chromium`, then the same with `webkit`. It needs this worktree's server and Mailpit, and the server needs the same two values. It prints `BROKEN` for 4 of its 5 cases and exits 1 now. With `BEFORE=1` it shows the same counts without `95b181f`. With `FIXED=1` the same change, put into the page as it loads, gave `ok` in all 5 cases in both browsers, twice. In a scratch copy with the stand-in, the change passed the typecheck, lint on the file and the 484 frontend tests.

### 2. An article passed at the moment the list reloads can stay unread — LOW

- **Location:** `src/app/_frontend/reader.tsx:5487-5545`
- **Attribution:** pre-existing, untouched, and outside this re-check. It happens with and without `95b181f`.
- **Real-world trigger:** scrolling without a pause in River while the list reloads, for example while a feed is being added. LOW, because the article only stays unread, and scrolling past it again marks it.

**Evidence**

```tsx
wasVisibleRef.current.clear()
```

**Failure mode**: missed articles, out of those scrolled past. The first two rows are the list layout with 900 unread and a reload every 450 ms, far more often than the 2 seconds of a real add. The next two add a retirement pass with its wait cut to 1.5 seconds, 300 unread and a reload every 900 ms.

| Setting | With the fix | Before it |
| --- | --- | --- |
| Reloads, Chromium | 6 of 597 (7 runs) | 13 of 424 (5 runs) |
| Reloads, WebKit | 0 of 415 (5 runs) | 3 of 165 (2 runs) |
| Reloads and retirement, Chromium | 0 of 319 (7 runs) | 6 of 317 (7 runs) |
| Reloads and retirement, WebKit | 6 of 413 (10 runs) | 2 of 411 (10 runs) |
| Touch flings in the grid, Chromium | 1 of 386 (7 runs) | 0 of 321 (4 runs) |

The last two rows lean the other way, by too few articles to show a difference. The likely cause, not measured: the article leaves the screen between the observer's last look and the moment the observer is made again, so neither one sees it go. At the real pace of one reload every 2 seconds it should be rarer still. The fix's own repro runs nearer that pace and missed none.

**Recommended fix**: none for this branch. Handling the waiting reports before the old observer stops was tried, and still missed 1 of 171 in Chromium's list (2 runs), which is too few to call a cure.

**Remediation brief**

- **Design intent:** when it is not clear whether an article was passed, it stays unread. Any cure has to keep that.
- **Full surface:** `src/app/_frontend/reader.tsx:5487-5545`.
- **Must preserve:** no article moved by the list is marked.
- **Do not touch:** the record of what is on screen that `95b181f` added.
- **Proof:** `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/reflow-live.mjs chromium "reloads while scrolling"` prints how many were passed and never marked. It is a count that changes from run to run, not a pass or a fail. `BEFORE=1` gives the count without `95b181f`.

## Remediation — 2026-12-29

Scope: finding 1 only. Finding 2 is LOW and stays open, as do the LOW findings of reviews 1 to 3.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `8094f20` riverbed#53 pre-PR review 4 finding 1 | red→green: `readerPage.test.tsx`, `repro/reflow-live.mjs` and the new `repro/shape-live.mjs` in both browsers | 2, on what the recorded place means and on the order of the reports | proved by execution |
| 2 (LOW) | skipped | | | deferred, not approved for this pass |

No verify agents ran: the brief for this pass ruled out subagents.

**The fix differs from the recommended diff.** That diff forgets every article above the screen when the list changes size, so one scrolled past in the same frame is never marked. It also still marks one article wrongly when the density of the list changes, because the rows shrink a frame before the list does. In `shape-live.mjs` with River on, one run for each case, it failed 7 of 17 cases in Chromium and 6 of 17 in WebKit. It missed 7 of the 47 articles scrolled past while the window was dragged in Chromium, and 9 of 49 in WebKit. The code without any fix failed 10 of the 17 in Chromium and 9 in WebKit.

So River keeps the place of each article on screen, and marks one that ends up above the screen only if the scroll position is past that place. A size change measures the places again, after the reports that are still waiting.

### What was run on the final code

- `shape-live.mjs`: window dragged in steps of 20 px, window in one jump, phone turned, sidebar, grid and list, density, text size, and cards that grow, at rest and while scrolling, River on and off. 38 of 38 in each browser. Grid cards hold no pictures, so a late picture is a 160 px block put into a card.
- Its cases while scrolling, River on, 16 times each: 96 of 96 in each browser. The text size case 64 more times in Chromium: 64 of 64. Two earlier drafts of the fix failed that case in 7 of 32 and 2 of 32 runs. Both causes have a unit test now.
- `reflow-live.mjs` 5 of 5 and `reload-paths-live.mjs` 8 of 8, in each browser.
- Gates, one at a time: retirement, grid, mode, optimistic-mark, swipe-feedback, pwa-touch. All pass.
- 145 files and 2003 tests, typecheck and lint pass. Seven parts of the fix were taken out in turn, and a unit test failed each time.

### What it costs

The whole size step with 500 cards in the grid, while the window is dragged from 700 to 1280 and back three times in steps of 10 px. One run each, about 350 size changes a run, on a Mac with other work running.

| Browser | p50 | p95 | max |
| --- | --- | --- | --- |
| Chromium | 0.5 ms | 0.6 ms | 0.8 ms |
| Chromium, processor slowed 4 times (490 cards) | 2.2 ms | 3 ms | 4.6 ms |
| WebKit, whose clock counts whole milliseconds | 0 ms | 1 ms | 6 ms |

It runs when the list changes size, not on a plain scroll. The p50 frame in that drag was 17 ms in Chromium with the fix and 16.7 ms without (one run each, 358 and 348 frames). `shape-live.mjs chromium cost` prints this.

### Notes for the next round

- An article that needs the scroll and the shape change together to leave the screen in one frame can end up read or unread. The repro counts it as `both` and does not judge it.
- Still open, as the brief says: the scroll position is not corrected, so articles that were on screen can end up above it, unread.
- `/demo` has its own observer with the old rule and was not changed or checked.
- `BEFORE=1` and `FIXED=1` in `reflow-live.mjs` rewrite the old code and no longer match it. The default run works.
- No real phone was used.

## Approach decisions

- Which articles River takes as scrolled past: by the place in the list where each was last on screen, compared with the scroll position. Places are recorded when the observer is made, on every size change and after every visibility report.
