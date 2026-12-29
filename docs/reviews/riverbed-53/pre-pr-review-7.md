# Pre-PR review: riverbed#53 re-check of review 5, and where the last fixes meet (adversarial)

**Branch:** `riverbed-53-reader-shortcuts` (PR #55) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`)
**Reviewed at:** HEAD `ededa8c126cfb09459f88b11125046d57dd0fe68` ("riverbed#53 pre-PR review 6"), no uncommitted changes
**Re-checked doc:** `docs/reviews/riverbed-53/pre-pr-review-5.md`
**Scope:** `f54eee2` (review 5 finding 1) and `1e76438` (review 5 finding 2), the two commits its closure table names. As asked for this run, also the other commits of the same pass where they meet: `678a2a5`, `62bc32c`, `8c95dd6`, `0ef512d`, `35f896b`, `b08b68f`. `fa1cdd9` only records them.
**Reviewed against:** reviews 1 to 6, issue #53, `CLAUDE.md`
**Date:** 2026-12-29
**Reviewer:** Opus 5.6, adversarial pass, 1 reader, no subagents

## Verdict

**The branch is safe to merge.** Both findings of review 5 are closed. No MEDIUM or HIGH was found.

Four LOW breaks were proved, each in a real browser. One is a regression of this pass (1). One is a gap that this pass left in an earlier fix (2). Two come from earlier commits on this branch (3 and 4). Findings 1 to 3 have a small tested patch, `repro/overlap-fixes.patch`, which can follow after the merge. Finding 4 needs no change now.

## Prior-review closure

| Finding of review 5 | Commit | Closed | How it was shown |
| --- | --- | --- | --- |
| 1, articles that flew past stayed unread | `f54eee2` | yes | `fast-scroll-live.mjs`: 0 missed in every case it judges, 7 in Chromium and 5 in WebKit. Its unit test fails on the code before this pass |
| 2, one article too many after a reload | `1e76438` | yes, for the exact edge it named | the same script: 0 marked wrongly while the list reloads, both browsers. Its unit test fails on the code before this pass. Finding 4 below is another way to a similar result, and is older |

## What was verified and how

"Branch" is HEAD, "before" is `94743f8` (the code before the eight commits), "main" is `origin/main` at `f74df59`. `main` and the patched code ran from scratch copies against this lane's own database. Live means a real browser with real keys, clicks and scrolling. Scripts ran once for each browser unless a row says otherwise.

| Check | Method | Result |
| --- | --- | --- |
| Unit suite and types on the branch | `pnpm exec vitest run` in two halves, `pnpm exec tsc --noEmit` | 145 files, 2012 tests, pass. No type errors |
| The tests of this pass on the code before it | `readerPage.test.tsx` and `AddFeedDialog.test.tsx` | 10 fail, as they should |
| Fast scrolling | `fast-scroll-live.mjs` | 8 of 8 `ok` in Chromium, 6 of 6 in WebKit |
| A page that changes shape | `shape-live.mjs` | 38 of 38 in each browser |
| Scrolling up, jumping, wheel and Page Down while the window, sidebar, text size, density or layout changes | scratch script, 10 cases, branch and before, 1 run each in Chromium and 2 in WebKit | 0 marked wrongly on either side. Missed articles only in "End, then the list at once" and "Page Down while the sidebar moves", on the code before too. On the branch the first of these two stopped in Chromium and was not repeated there |
| Ordinary reading compared with `main` | scratch script: wheel, small wheel steps, down and up, Page Down, Space, `j`, in grid and list, 1 run each, both browsers | the same articles marked, except 1 of 95 missed on the branch in one Page Down run in the list. In 10 more runs each, the branch and `main` both missed 0 of 950 |
| Reloads during fast scrolling | scratch script, and `overlap-live.mjs` | **Broke**, finding 4 |
| Reload, failure, Undo and Refresh in quick order | page test with a stubbed server and 130 random orders of ten actions, branch and before | 17 wrong end states in the 130 orders (one order can count twice), the same number and kinds on both sides |
| Late counts and a newer failure | page test, and `overlap-live.mjs` in both browsers | **Broke**, finding 1 |
| Letters, arrows and Enter with a dialog or menu open | live, both browsers | **Broke**, findings 2 and 3 |
| Enter held on "Add feed", in the address field and on "Try again", with a slow answer | live, both browsers | Held: 1 request |
| `m` held while the dialog closes | live, both browsers | Held: nothing was marked while the dialog was open |
| Keys after the dialog closes by Escape, Cancel, the cross, or a click outside | live, both browsers | Held: `j` worked again within 0.3 seconds each time |
| Gates, one at a time | keyboard, mark-all, sheet, feeds-add, retirement, mode, article, optimistic-mark | all 8 pass |
| The recommended patch | in a scratch copy: front-end tests, types, lint on its three files, `overlap-live.mjs` | 526 tests pass. The cases for findings 1 to 3 are `ok` in both browsers |
| Flicks by touch in WebKit, Firefox, a real phone, a screen reader | not run | **NOT RUN** |

Two browser scripts at the same time can stop each other: the dev server covers every page with its error box when one page drops a request. A few runs stopped that way and passed when they ran alone.

## Reviewed and Dismissed

- held: the reload loop cannot run forever. Each reload that fails while it is the newest ends one caller, and a caller always hears of its own read first.
- held: Undo clicked twice before "Mark all read" fails. The random orders showed a "Restoring…" that never ends, but only because the test pressed a button that was already leaving. A real double click left no notice behind, in either browser.
- held: a card that enters at the top while scrolling up, and is then moved off by a change of shape. The new code measures it later than the old code did, but no wrong mark was seen in the 10 cases above.
- held: text in the dialog clicked, then letters, arrows and Enter. Focus stays in the dialog and nothing happens behind it.
- held: letters and an arrow in an open feed menu, and `j` after it closes.
- cleared: Enter kept down after the address was sent opens the selected article once the dialog has closed. The dialog is gone by then, so the key belongs to the list, and this pass did not change that.
- cleared: a newer list read that never gets an answer keeps the reload waiting. It ends when the browser gives up on the request, and waiting for the newest read is the approach review 2 chose.
- cleared: the random orders that ended wrong. Their number and kinds are the same on the code before this pass, so the fixes did not cause them. They were not traced one by one.

## Approach decisions

- A notice that the list could not reload goes only when the rows and the counts have both loaded and no newer read has started.
- The list's shortcuts are off while a dialog or menu is open, wherever the focus is.

## Confirmed Issues

### 1. Late counts take away the "could not reload" notice while the list is still empty — LOW

- **Location:** `src/app/_frontend/reader.tsx:1829`
- **Attribution:** introduced by `8c95dd6`, in this pass. The code before it keeps the notice in the same test. `origin/main` does not have it: it has no such notice.
- **Real-world trigger:** two feeds and a connection that comes and goes. Mark one feed as read, open another, press Undo, then press "Mark all read" there before the counts of the Undo have arrived. That request and its reload fail. LOW, because it needs that order within seconds. The articles are still unread on the server, and Refresh brings them back.

**Evidence**

```tsx
setTotalUnread(page.totalUnread ?? 0)
dismissStaleListNotices()
```

**Failure mode**: the counts were asked for before the failure, but they arrive after it and remove its notice. If the next read fails too, "Restored. Refresh to see them." shows for 3 seconds. After that the list is empty and nothing says why, while the server still has 10 unread articles. Seen in both browsers.

**Recommended fix**: the first part of `docs/reviews/riverbed-53/repro/overlap-fixes.patch`:

```diff
     setTotalUnread(page.totalUnread ?? 0)
-    dismissStaleListNotices()
   }
```

```diff
-        if (!overtaken()) return
+        if (overtaken()) continue
+        dismissStaleListNotices()
+        return
```

**Remediation brief**

- **Design intent:** the notice stays until the screen is right. Counts alone do not make it right. In one feed or folder, the rows and the counts must both be in, with no newer read under way.
- **Full surface:** `src/app/_frontend/reader.tsx:1829` (`loadCounts`) and `:1847` (`reloadListAndCounts`), its only caller.
- **Must preserve:** the call at `:1474`, where one read brings rows and counts together. The two tests in "the notice that the list could not reload" in `readerPage.test.tsx`.
- **If the fix itself fails:** the notice stays up too long. "Try again" and a read of All both still clear it.
- **Do not touch:** the order of the reads in `reloadListAndCounts`.
- **Proof:** `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/overlap-live.mjs chromium "late counts"` prints `BROKEN` now and `ok` with the patch. The patch also holds a unit test that fails without it.

### 2. A letter still acts on the row behind the Add feed dialog when the focus has left it — LOW

- **Location:** `src/app/_frontend/reader.tsx:5619`
- **Attribution:** pre-existing. It is the part of finding 6 of review 1 that `0ef512d` did not close. `origin/main` has it too: `m` marks an article there in the same steps.
- **Real-world trigger:** add a feed to a new folder on a slow connection. "Subscribe" is switched off while the folder is made, so the browser takes the focus off it. A letter pressed in that time acts on the list. LOW, because it needs a stray key in those seconds, and the mark can be undone.

**Evidence**

```tsx
if (target?.closest(OVERLAY_SELECTOR)) return
```

**Failure mode**: the check asks where the focus is, not whether a dialog is open. With the focus on the page itself, `m` marked the selected article, `j` moved the selection, and `s` opened the save prompt behind the dialog. With Enter on "Subscribe" this happens in both browsers. With a mouse click it happens in Chromium only.

**Recommended fix**: the second part of the same patch:

```diff
+const OPEN_OVERLAY_SELECTOR = ':is([role="dialog"], [role="alertdialog"], [role="menu"])[data-state="open"]:not([data-testid="article-sheet"])'
```

```diff
-      if (target?.closest(OVERLAY_SELECTOR)) return
+      if (target?.closest(OVERLAY_SELECTOR) || document.querySelector(OPEN_OVERLAY_SELECTOR)) return
```

**Remediation brief**

- **Design intent:** while something covers the list, the list's shortcuts are off. The article itself is left out of the check, because its own keys must work.
- **Full surface:** `src/app/_frontend/reader.tsx:328` and `:5619`. With the patch, keys also stop acting on an open article while a dialog is open over it.
- **Must preserve:** the first half of the check. It covers the moment when a dialog is closing and still has the focus. "Enter and the arrow keys on a focused control" in `readerPage.test.tsx`, and `scripts/gate-keyboard.mjs`.
- **If the fix itself fails:** a dialog that never leaves its open state would switch the shortcuts off. None was found: `j` worked within 0.3 seconds of each way to close the dialog, with the patch too.
- **Do not touch:** the switched-off "Subscribe" button at `src/app/_frontend/AddFeedDialog.tsx:350`. It stops a second send.
- **Proof:** the same script with `"letters while"`. The patch also holds a unit test that fails without it.

### 3. "Try again" over an open article opens the Add feed dialog without the focus — LOW

- **Location:** `src/app/_frontend/reader/ReaderArticleSheet.tsx:271`
- **Attribution:** introduced on this branch by `d205383` ("riverbed#53 Keep the Add feed dialog and its address on Try again"), before this pass, so it is outside the re-check. `origin/main` does not have it: there the article stays open and the focus is in the dialog. Letters act on the article behind the dialog there.
- **Real-world trigger:** a feed that was added fails while an article is being read. Click "Try again" in the notice, then use the keyboard without clicking in the dialog. LOW, because a click in the dialog puts it right and nothing is lost.

**Evidence**

```tsx
onCloseAutoFocus={(e) => {
  e.preventDefault()
  const list = scrollRef.current
```

**Failure mode**: the click closes the article, and a moment later the dialog opens and takes the focus. When the article has finished closing, about 0.2 seconds later, it hands the focus back to its row, behind the dialog. Then, in both browsers:

- Enter opens the article again and does not send the address.
- A typed address goes to the list. Its `s` opens the save prompt, and the rest lands in there. The dialog does not change.
- In Chromium, four presses of Tab stayed behind the dialog.

**Recommended fix**: the third part of the same patch:

```diff
         e.preventDefault()
+        if (document.querySelector('[role="dialog"][data-state="open"]')) return
         const list = scrollRef.current
```

**Remediation brief**

- **Design intent:** a closing article gives the focus back to its row, unless another dialog has opened in the meantime. That dialog has it by then.
- **Full surface:** `src/app/_frontend/reader/ReaderArticleSheet.tsx:271`. `/demo` uses the same file and has no Add feed dialog. The patch for finding 2 alone stops the stray letters but does not bring the focus back, so both are needed.
- **Must preserve:** an article closed on its own returns the focus to its row, or to the next one. `scripts/gate-sheet.mjs` covers it.
- **If the fix itself fails:** the focus stays where it is, in the open dialog.
- **Do not touch:** the delay in the "Try again" handler at `src/app/_frontend/reader.tsx:2264`. It keeps the address when the dialog is already open.
- **Proof:** the same script with `"Try again"`, two cases. The patch also holds a unit test that fails without it.

### 4. A reload during very fast scrolling can mark articles that were never drawn — LOW

- **Location:** `src/app/_frontend/reader.tsx:5540`
- **Attribution:** introduced on this branch by `95b181f` (review 3 finding 1), before this pass, so it is outside the re-check. This pass did not make it worse: see the table. `origin/main` hardly has it: 1 of 3,763 marks in the same runs.
- **Real-world trigger:** River on, and the list reloads while Page Down is held, or End is pressed right after Refresh. Pressing Page Down every 0.3 seconds while a feed is being added also reaches it, more rarely. LOW, because those articles lay where the scroll went past, at a speed at which nobody reads. They are in Recently read.

**Evidence**

```tsx
recordOnScreen(mountedRows())
mountedRows().forEach((row) => observer.observe(row))
```

**Failure mode**: a reload puts new articles in the list, and the page records at once which are on screen. If the list scrolls on before the next frame, some of them are above the screen before they were drawn even once, and they are marked. In one traced run the page recorded 12 cards at 7,311 pixels. The next frame was at 7,631 pixels, and 3 cards that ended at 7,409 were marked.

Marked but never drawn, out of all marked, 3 runs of each case:

| Case | Branch | Before this pass | `main` |
| --- | --- | --- | --- |
| Chromium grid, Refresh and then End | 15 of 207 | 33 of 162 | 0 of 177 |
| Chromium grid, one Refresh while Page Down is held | 15 of 534 | 18 of 486 | 0 of 549 |
| Chromium grid, a reload every 2 seconds, Page Down every 0.3 seconds | 3 of 357 | 3 of 360 | 0 of 357 |
| Chromium list, the same three cases together | 1 of 1,336 | 2 of 1,377 | 0 of 1,222 |
| WebKit, grid and list, all six cases together | 10 of 1,513 | 14 of 1,463 | 1 of 1,458 |

"Drawn" is judged at the end of each frame by a script in the page. The browser can scroll between two of those looks, so a few of these cards may have been visible for an instant.

**Recommended fix**: none for this branch. The line is there on purpose: without it, an article scrolled away right after a reload stays unread. A cure would have to wait one frame before it trusts the record, and that was not tried.

**Remediation brief**

- **Design intent:** when it is not clear whether an article was passed, it stays unread. This case goes the other way.
- **Full surface:** `src/app/_frontend/reader.tsx:5487-5567`, the whole effect.
- **Must preserve:** a reload marks nothing by itself, and all of `repro/shape-live.mjs` and `repro/fast-scroll-live.mjs`.
- **Do not touch:** the comparison with the scroll position.
- **Proof:** the same script with `"Refresh while"` in Chromium prints `neverShown` above 0: 18 of 945, 33 of 942 and 18 of 936 marked in three runs. On `origin/main` it printed 0 of 918 in one run. In WebKit this case printed 0 on both. `READER_URL` points the script at another server for that comparison.
