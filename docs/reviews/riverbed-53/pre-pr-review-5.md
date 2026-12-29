# Pre-PR review: riverbed#53 re-check of the fix for review 4 (adversarial)

**Branch:** `riverbed-53-reader-shortcuts` (PR #55) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`)
**Reviewed at:** HEAD `ff3275f2c7efcdcb14ef06c80f9865f7ae7193b9` ("riverbed#53 pre-PR review 4 finding 1: record the fix"), no uncommitted changes
**Re-checked doc:** `docs/reviews/riverbed-53/pre-pr-review-4.md`
**Scope:** `8094f20` ("riverbed#53 pre-PR review 4 finding 1: a page that changed shape marked the articles on screen as read"), the only code commit for that doc and the one its closure table names. `ff3275f` only records it
**Reviewed against:** finding 1 of review 4, issue #53, `CLAUDE.md`
**Date:** 2026-12-29
**Reviewer:** Opus 5.6, adversarial pass, 1 reader, no subagents

## Verdict

**The branch is safe to merge.** Finding 1 of review 4 is closed. No MEDIUM or HIGH was found.

Reading at an ordinary pace marks the same articles as `main`, in both browsers, grid and list, all densities, desktop and phone width. The fix brought two small regressions, both LOW: articles that fly past in Chromium faster than the browser reports them can stay unread, and a reload during scrolling can mark one article too many. One small change cures both. It is tested and saved as `repro/fast-scroll-fix.patch`, and it can follow after the merge.

## What was verified and how

Up to four versions ran side by side, each with its own data: this branch, `origin/main` (`2fc1c17`), the commit before the fix (`8094f20^`), and this branch with the recommended change. Real browsers, a real Mongo, 300 unread articles, River on. A script followed every card frame by frame and compared the cards scrolled past with the cards marked. "Both" is Chromium and WebKit.

### Is finding 1 closed

| Check | Browsers | Result |
| --- | --- | --- |
| `reflow-live.mjs`, the finding's own repro | both | 5 of 5 `ok` in each |
| `shape-live.mjs`, the fix's repro: dragged window, turned phone, sidebar, grid and list, density, text size, growing cards | both | 38 of 38 `ok` in each |
| `reload-paths-live.mjs` | both | `ok` |
| `adversarial-live.mjs` with `"articles on screen"` | both | `ok`. The first WebKit run stopped on a page load that was interrupted, before it tested anything. The second passed |

### Does ordinary reading still work as on `main`

Each case ran once on the branch and once on `main` for each browser and setting. Trackpad momentum, the quick scrollbar drag, End alone, Command and arrow down, held Page Down and the slowed phone ran at least twice, and were compared with the code before the fix. The settings: grid at three pixel densities, list in condensed, comfortable and full, and phone width in grid and list.

| Case | Browsers | Result |
| --- | --- | --- |
| Wheel, small trackpad steps down to 1 pixel, trackpad momentum, down and up again, pointer resting on the top edge | both | Held |
| Steps of half a pixel | Chromium | Held. WebKit rounds them away, so nothing scrolls there |
| `j`, arrow down, Page Down pressed once at a time, Space and Shift+Space | both | Held |
| Dragging the scrollbar, slowly and quickly | Chromium | Held |
| Thumb drags and gentle flicks, phone width, also with the processor slowed 4 times | Chromium | Held: 0 missed of 200 in 12 slowed runs. One earlier run, on a very busy machine, missed 1 |
| Retirement pass during scrolling, with its 30 second wait cut to 0.7 and 1.2 seconds | both | Held: 1,061 of 1,061 marked in each browser, the same as `main` |
| Mark unread, then scroll past again | both | Held: 3 of 3 marked again in each setting |
| Recently read and back, an article opened and closed (position restored), another feed and back | both | Held |
| A reload every second while scrolling | both | **One article too many**, finding 2 |
| End, Command and arrow down, Page Down held, jumps, hard flicks | Chromium | **Missed articles**, finding 1 |
| The same without the flicks | WebKit | Held in the grid. The list is the same as before the fix, see "Already on main" |

Totals for the ordinary cases that ran on the branch and on `main` (all but End, jumps, the fast wheel and repeated fast flicks):

| Browser | Version | Runs | Scrolled past | Missed | Marked wrongly |
| --- | --- | --- | --- | --- | --- |
| Chromium | branch | 152 | 4,484 | 2 | 2 |
| Chromium | `main` | 152 | 4,493 | 1 | 0 |
| WebKit | branch | 149 | 4,190 | 1 | 1 |
| WebKit | `main` | 149 | 4,166 | 1 | 0 |

Every miss and every wrong mark in that table comes from the case that reloads each second. A few runs did not scroll at all and count as 0: the half pixel and scrollbar cases in WebKit, one touch run in Chromium, and two runs on `main` in WebKit. The touch case was run again on the branch 4 times and held, as was trackpad momentum, where 2 of the first runs did not scroll.

### Tests and gates on the branch

- `pnpm exec vitest run`: 2003 tests pass. `pnpm exec tsc --noEmit` and `pnpm lint`: no errors.
- 11 gates, one at a time, all pass: retirement, mode, grid, keyboard, optimistic-mark, swipe-feedback, pwa-touch, density, scope-persist, recently-read, mark-all.

### What the fix costs during a fast scroll

The time inside the page's own visibility callback, which now looks up and measures the cards on screen each time. Two runs for each row, on a Mac with other work running. The two versions ran at the same time.

| Setting | Callbacks a run | Branch, p50 / p95 / max | Before the fix, p50 / p95 / max |
| --- | --- | --- | --- |
| Chromium, grid, 500 cards | 65 | 0.3 to 0.4 / 0.5 / 1 ms | 0.3 to 0.4 / 0.5 / 1.1 ms |
| Chromium, condensed list | 155 | 0.3 / 0.5 / 1.1 ms | 0.3 / 0.4 / 1 ms |
| Chromium, grid, processor slowed 4 times | 65 | 1.1 to 1.5 / 2.4 / 4.3 ms | 1.2 / 2.2 / 4.6 ms |
| Chromium, condensed list, processor slowed 4 times | 155 | 1.2 to 1.3 / 2.3 / 5.4 ms | 1.1 / 2 / 4.8 ms |
| WebKit, whose clock counts whole milliseconds | 65 to 156 | 0 / 1 / 2 ms | 0 / 1 / 2 ms |

The p50 frame was 8.3 to 8.4 ms in Chromium and 17 ms in WebKit in both versions. The lookups are not a cost worth changing.

### Not run

- Touch in WebKit: it has no scripted touch scrolling here. No real phone was used.
- Dragging the scrollbar in WebKit: its scrollbar takes no room and cannot be grabbed by a script.

## Confirmed Issues

### 1. Articles that fly past in Chromium faster than the browser reports them stay unread — LOW

- **Location:** `src/app/_frontend/reader.tsx:5513`
- **Attribution:** introduced by `8094f20`. The commit before it and `origin/main` marked all of these cards in the grid.
- **Real-world trigger:** the grid in Chromium. Hold Page Down, press End, or flick hard several times on a slow phone. LOW, because a missed card crossed the whole screen between two reports, so nobody read it. It only stays unread, and scrolling past it again marks it. Ordinary scrolling does not reach this.

**Evidence**

```tsx
if (entry.isIntersecting) {
  if (!seen.has(id)) seen.set(id, bottom + list.scrollTop)
  continue
}
```

**Failure mode**: `bottom` is where the card was when the browser looked, and `list.scrollTop` is where the list is when the page hears of it. If the list moved in between, the recorded place is too low by that distance. The next report says the card is above the screen, the scroll position is not past the wrong place, and the card is not marked. A card still on screen gets its place measured again, so only one that has already left is affected.

Missed cards in the grid, out of those scrolled past. The desktop rows are 2 runs each, the phone rows 6, with the processor slowed 4 times:

| Input | Branch | Before the fix | With the recommended change |
| --- | --- | --- | --- |
| Page Down held for 20 repeats | 30 of 267 | 0 of 273 | 0 of 267 |
| End | 33 of 120 | 0 of 123 | 0 of 108 |
| Command and arrow down | 39 of 105 | 0 of 105 | 0 of 120 |
| Jumps of 330 and 760 pixels a frame | 24 of 162 | 0 of 162 | 0 of 162 |
| Hard flicks, phone width | 22 of 218 | 0 of 216 | 0 of 208 |
| Gentle flicks, phone width | 0 of 139 | 0 of 140 | 0 of 139 |

WebKit missed none in the grid. The last column was measured with the part of the change shown below. The whole patch then gave 0 missed in 3 runs of each case in `fast-scroll-live.mjs`.

**Recommended fix**: `docs/reviews/riverbed-53/repro/fast-scroll-fix.patch`, which applies to HEAD and also cures finding 2. This part of it:

```diff
-    const report = (entries: IntersectionObserverEntry[]) => {
+    const report = (entries: IntersectionObserverEntry[], reshaping = false) => {
+      const listTop = list.getBoundingClientRect().top
```

```diff
-          if (!seen.has(id)) seen.set(id, bottom + list.scrollTop)
+          const seenAt = reshaping || !entry.target.isConnected ? bottom : entry.target.getBoundingClientRect().bottom - listTop
+          if (!seen.has(id)) seen.set(id, seenAt + list.scrollTop)
```

```diff
-      report(observer.takeRecords())
+      report(observer.takeRecords(), true)
```

**Remediation brief**

- **Design intent:** a card's place in the list does not depend on the scroll position, so it has to be measured with one scroll position, not two. Reading the card's box now does that. When the page has just changed shape, the box now is in the new shape, so the reported one stays in use there.
- **Full surface:** `src/app/_frontend/reader.tsx:5507` (`report`), `:5513`, and `:5548` (the call from the size observer).
- **Must preserve:** no article moved by the page is marked. Pinned by "River and a list that moves by itself" in `readerPage.test.tsx` and by `repro/shape-live.mjs`.
- **If the fix itself fails:** a card reported during a shape change while the list also scrolls more than a screen stays unread. That is the safe direction.
- **Do not touch:** the comparison with the scroll position, which is what closes finding 1 of review 4.
- **Proof:** `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/fast-scroll-live.mjs chromium` prints `BROKEN` for the End key, the jumps and the hard flicks now, and exits 1. `BEFORE=1` (the old rule) and `FIXED=1` (the change) gave `ok` in every case, 3 runs each. The patch holds a unit test that fails on this branch and passes on the code before the fix. In a scratch copy the whole patch passed the 495 front-end tests, the typecheck, lint on both files, and `shape-live.mjs`, 38 of 38 in each browser.

### 2. A reload during scrolling can mark one article that was not scrolled past — LOW

- **Location:** `src/app/_frontend/reader.tsx:5503`
- **Attribution:** introduced by `8094f20`, which changed `>` to `>=` here.
- **Real-world trigger:** River in the list, scrolling while the list reloads, for example while a feed is being added. The reload drops the articles already read, the rest move up, and one of them lands with its bottom edge exactly on the top edge of the screen. LOW, because it is one article for each such reload, it needs that exact pixel, and the article stays in the list, dimmed, until the next reload or the retirement pass.

**Evidence**

```tsx
if (box.bottom >= screenBox.top && box.top <= screenBox.bottom) seen.set(row.dataset.itemId!, box.bottom - screenBox.top + list.scrollTop)
```

**Failure mode**: that article shows no pixel, but `>=` records it as on screen, and the next bit of scrolling marks it. Condensed list, a reload every 700 ms, 12 pixels a frame, which puts a row on the exact edge about one frame in four:

| Version | Chromium, wrong marks | WebKit, wrong marks |
| --- | --- | --- |
| Branch | 7 in 6 runs | 7 in 8 runs |
| Before the fix | 0 in 6 runs | 0 in 6 runs |
| With the recommended change | 0 in 3 runs | 0 in 6 runs |

With uneven wheel steps it did not happen in 6 runs in each browser. With the list standing still during the reload, the branch and the code before it behave the same.

**Recommended fix**: the rest of `docs/reviews/riverbed-53/repro/fast-scroll-fix.patch`:

```diff
-        if (box.bottom >= screenBox.top && box.top <= screenBox.bottom) seen.set(
+        if (box.bottom > screenBox.top && box.top <= screenBox.bottom) seen.set(
```

```diff
-      for (const [id, bottom] of before) if (!seen.has(id) && bottom < list.scrollTop) seen.set(id, bottom)
+      for (const [id, bottom] of before) if (!seen.has(id) && bottom <= list.scrollTop) seen.set(id, bottom)
```

**Remediation brief**

- **Design intent:** only an article with something on screen counts as seen after a reload. The second line keeps an article that the person scrolled exactly to the edge, so a size change at that moment does not lose it.
- **Full surface:** `src/app/_frontend/reader.tsx:5503` and `:5552`. They change together.
- **Must preserve:** what is on screen is still recorded before the first paint after a reload.
- **If the fix itself fails:** an article resting exactly on the edge when the list reloads stays unread.
- **Do not touch:** `box.top <= screenBox.bottom`. A card at the bottom edge cannot be marked by mistake.
- **Proof:** the case "reloads while scrolling" in the same repro, in either browser, and a second unit test in the patch that fails on this branch and passes on the code before the fix. That case does not judge missed articles, because of finding 2 of review 4.

## Already on main

**In the list, a jump of more than a few rows leaves the skipped articles unread. LOW.** The list keeps only the rows near the screen. After End, a held Page Down in the condensed list, or a very fast wheel, the rows that were on screen are gone before the browser reports them. `main` and this branch missed the same 97 of 174 with a fast wheel in the condensed list, in both browsers (1 run each). End missed 200 of 240 on the branch and 184 of 232 on the code before the fix (Chromium, 2 runs each). The articles only stay unread.

## Remediation, 2026-12-29

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | `f54eee2` riverbed#53 pre-PR review 5 finding 1 | red→green: one test in `readerPage.test.tsx`, and `fast-scroll-live.mjs` | 0 | proved by execution |
| 2 (LOW) | `1e76438` riverbed#53 pre-PR review 5 finding 2 | red→green: one test in `readerPage.test.tsx`, and the case "reloads while scrolling" | 0 | proved by execution |

No verify agents ran: the brief for this pass ruled out subagents. The same pass closed findings of reviews 1, 2 and 3, each recorded in its own doc. `b08b68f` makes `gate-optimistic-sources` pass: the page tests wrote the mark route as text.

### What was run on the final code

- 145 files and 2012 tests, typecheck, lint and `gate-optimistic-sources` pass.
- `fast-scroll-live.mjs`, 3 runs of each case: no card missed and none marked wrongly, in 8 cases in Chromium and 6 in WebKit. The exception is "reloads while scrolling", which does not judge missed articles: 7 of 162 were missed in each browser, and none was marked wrongly.
- `shape-live.mjs`: 38 of 38 in each browser. `recheck-live.mjs`: 4 of 4 in each.
- `reload-paths-live.mjs`: 8 of 8 in Chromium, 7 of 8 in WebKit. The eighth is a false alarm of the script, explained at the end of review 3.
- Gates, one at a time, one run each: keyboard, mark-all, recently-read, feeds-add, sheet, article, grid, optimistic-mark, refresh-read, a11y. All pass.

`BEFORE=1` and `FIXED=1` in `fast-scroll-live.mjs` rewrite the code from before this pass and no longer match it. The default run works.

## Approach decisions

- Where a card is recorded: its box and the scroll position are read at the same moment. During a change of shape the place the browser reported is used, because the box is already in the new shape.
- What counts as on screen after a reload: at least a part of a pixel below the top edge.
