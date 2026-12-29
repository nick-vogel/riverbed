# Pre-PR review: riverbed#53 re-check of the fixes for review 1

**Branch:** `riverbed-53-reader-shortcuts` (PR #55) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`)
**Reviewed at:** HEAD `74cff6e` ("riverbed#53 pre-PR review 1 remediation: findings 1 to 3 closed"), no uncommitted changes
**Re-checked doc:** `docs/reviews/riverbed-53/pre-pr-review-1.md`
**Scope:** the three fix commits, which are the same three its closure table names:

- `d0d13dc` finding 1, the arrows after a click on a button
- `3c8c4b6` finding 2, the reload that a newer read overtakes
- `aeb4488` finding 3, the counts after Undo

**Reviewed against:** issue #53 and review 1
**Date:** 2026-12-28
**Reviewer:** 1 reader, no subagents

## What was verified and how

"Parent" is the commit just before the fix in question. "Live" means real keys and clicks in a real browser, against the running app and a real Mongo. "Page test" means the real page in jsdom with a stubbed server and a fake clock, run from a scratch copy of each commit.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1 closed | `repro/reader-live.mjs` with `"arrow after a click"`, Chromium and WebKit | `ok` in both, all 6 controls |
| Finding 2 closed | same script, `"overtaken by a read that fails"`, both browsers | `ok` in both: 10 rows, 10 on the server, a true notice |
| Finding 3 closed | same script, `"counts after Undo"`, both browsers | `ok` in both: 5 rows, count 10, 10 on the server |
| Unit suite, typecheck, lint | `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm lint` | 145 files, 1985 tests, pass. No type or lint errors |
| Gates, one at a time | keyboard, mark-all, recently-read, grid, feeds-add, refresh-read, sheet, article, optimistic-mark, sheet-hint, optimistic-feeds, scope-persist | all 12 pass |
| A second caller joins while the counts load | page test, HEAD and parent | right: the list is read again and each caller gets a true notice |
| A second caller joins just as the run ends | page test, Undo pressed at 10 points from 0 to 14 microtasks after the last answer | right in all 10: 2 reads, no caller left waiting |
| Another feed is opened during the run | page test, each mix of a good and a failed answer for the newer read and the next one | right in 3 of 4. The fourth is in finding 1 below |
| The run reaches 5 reads while the newest read loaded the list | page test and live | false notice, finding 1 |
| Refresh, the read after a feed is opened, adding a feed | page test and live, HEAD and parent | finding 1 |
| Focus after an arrow on a clicked button | live, both browsers, in the list, the grid and Recently read, then Enter | Enter opens the selected article in all 6. See the note below |
| An arrow on a button inside the Add feed dialog | live at HEAD in both browsers, page test on parent and HEAD | finding 2 |
| The recommended fixes | `repro/recheck-fixes.patch` in a scratch copy: the frontend tests, typecheck, lint, and the reload cases above | all pass. Not run in a browser |
| The parents in a real browser | not run | **NOT RUN**, the parent side of every comparison is the page test |
| Firefox, a phone, a real screen reader | not run | **NOT RUN** |

**Overall:** All three findings are closed. The fixes brought two small regressions, both LOW. The first is worth fixing before the merge anyway, because the fix makes the code shorter and one new test now expects the wrong notice.

### Focus and screen readers

In Chromium, focus moves from the clicked button to the list. In the list and the grid that is the element with the grid role and the name "Unread items", and the row it points a screen reader to exists. In Recently read it is a plain container with no role or name, which shows a focus ring. A screen reader is not told which row is selected there. `j` and `k` already moved focus to the same place before this fix, so it is not a regression. In WebKit a clicked button does not take focus, so nothing moves, and the arrows and Enter work the same.

### How to run the repro

It needs this worktree's server and Mailpit, and the server needs the same two values. It takes a browser name and any part of a case name:

`PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/recheck-live.mjs chromium "<case>"`

It prints `BROKEN` and exits 1 now, and must print `ok` and exit 0 after the fix. The case `"focus after an arrow"` already prints `ok` and must stay that way. `docs/reviews/riverbed-53/repro/recheck-fixes.patch` holds both recommended changes and their tests.

## Prior-review closure

3 of 3 fixed findings are closed. Findings 4 to 7 of review 1 are LOW, were left open on purpose, and were not checked again.

## Approach decisions

- **The reload waits for a newer read, it does not overtake it.** This replaces "The reload is limited and shared" from review 1. That decision solved two callers overtaking each other in turn. A caller that waits cannot do that, so the limit and the shared run are no longer needed.
- **Which control keeps which key** stands as in review 1. An open dialog joins the places where the arrows are not the list's.

## Confirmed Issues

### 1. The reload discards newer reads and can report a failure over a list that loaded — LOW

- **Location:** `src/app/_frontend/reader.tsx:1825-1856`
- **Attribution:** introduced, by `3c8c4b6` for a failed "Mark all read" and by `aeb4488` for Undo. The parents do not do this with the same input.
- **Real-world trigger:** add a feed, or import a file of feeds, on a connection where reading the list takes a second or more. The page then reads the list about every 2 seconds. In one feed, press "Mark all read" and then Undo. LOW, because nothing is lost and it needs both at once. Upgrade to MEDIUM if list reads of a second or more turn out to be common in production, which this review did not measure.

**Evidence**

```tsx
while (run.readsLeft > 0) {
  run.readsLeft -= 1
  const read = loadUnread()
  ...
  if (seq === loadSeqRef.current) return
}
throw new Error('newer list reads overtook every reload')
```

**Failure mode**: when a newer read overtakes the reload, the reload starts another one, and that throws away the newer read's answer. After 5 rounds it gives up without asking whether the list did load. In one feed each round is two requests, so the page's own read every 2 seconds overtakes it easily.

- **Undo while a feed is added.** Live in both browsers with reads held for 1.5 seconds: the rows came back after 4.6 seconds, "Restoring…" stayed for 9.1 to 9.2 seconds, and then the notice said "Restored. Refresh to see them." with all 5 rows on screen. In the page test at 1.5 seconds, the parent said "Restored" after 1.4 seconds. The false notice appeared in 1 of 2 runs at 1 second and in all 6 runs from 1.2 to 1.8 seconds, and in none of the 4 runs at 0.3 and 0.7 seconds.
- **A failed "Mark all read" while a feed is added.** The same, but the notice says the list could not reload, and it stays until it is dismissed. Page test only: the parent's notice was right.
- **Opening six feeds quickly during the reload.** The same false notice. Page test only.
- **Refresh during the reload.** Live in both browsers: the "Refreshing…" notice disappears with no answer. In the page test the parent says "3 new items".
- **Opening another feed during the reload.** The new feed's rows arrive and are thrown away for one more read. If that read fails, the list stays empty. On the parent the rows are shown. Page test only.
- **A second failure while an earlier read hangs.** The second caller waits for the read that hangs and starts none of its own, so the list stays empty until it ends. On the parent the rows are back within a second. Page test only.

The test at `src/app/_frontend/readerPage.test.tsx:483` expects the false notice: every newer read in it is answered, and it still requires "the list could not reload".

**Recommended fix**

```diff
-const RELOAD_MAX_READS = 5
```

```diff
-  const reloadRef = useRef<{ readsLeft: number; done: Promise<void> } | null>(null)
+  const newestReadRef = useRef<Promise<UnreadItem[] | null>>(Promise.resolve(null))
```

In `loadUnread`, keep the promise it already returns:

```diff
-    return fetchUnread({ feed, folder })
+    const read = fetchUnread({ feed, folder })
       .then((j): UnreadItem[] | null => {
```

```diff
         return fresh
       })
+    newestReadRef.current = read
+    return read
   }
```

The whole of `reloadListAndCounts` becomes:

```tsx
const reloadListAndCounts = async (): Promise<void> => {
  let own = loadUnread()
  let countsLoaded = false
  for (;;) {
    const read = newestReadRef.current
    const overtaken = () => read !== newestReadRef.current
    try {
      await read
      if (overtaken()) continue
      if (!countsLoaded && (selectedFeedRef.current || selectedFolderRef.current)) {
        await loadCounts()
        countsLoaded = true
      }
      if (!overtaken()) return
    } catch (err) {
      if (overtaken()) continue
      if (read === own) throw err
      own = loadUnread()
    }
  }
}
```

**Remediation brief**

- **Design intent:** only the newest list read may change the list. The reload starts one read of its own, so it never relies on an answer older than the change on the server. After that it waits for whichever read is newest. It reads again only when a newer read, not its own, has failed. The notice may speak once the newest read was applied and the counts have loaded.
- **Full surface:** `src/app/_frontend/reader.tsx:322-323` (the limit and its comment go), `:739` (the ref), `:1437-1483` (`loadUnread` stores its promise), `:1821-1856` (the function and its comment). The two callers at `:1865` and `:1974` do not change. In `src/app/_frontend/readerPage.test.tsx:483-494` the test that expects the false notice becomes one that expects the true one, and a test for Refresh is added. The patch has all of it.
- **Must preserve:** finding 2 of review 1: a newer read that fails must not leave an empty list under a notice that calls it current. Finding 3: Undo in one feed brings the counts back. A read of its own that fails while it is the newest still reaches the caller, so "Try again" and "Restored. Refresh to see them." still appear when they are true. `loadUnread` still answers null when overtaken and still rejects on failure, because Refresh uses both. One read in All and two in one feed when nothing overtakes. All are pinned by `readerPage.test.tsx`.
- **Dropped on purpose:** the limit of 5 reads and the shared run.
- **If the fix itself fails:** if each read takes longer than the 2 seconds between them, no list read can finish until the add or the import ends. The loading notice stays for that time, up to about a minute for an add and longer for an import. That is true, because the rows are not there yet either. The version at HEAD gives up after 5 reads there.
- **Do not touch:** the missing protection of `loadCounts` against late answers. It is finding 5 of review 1 and is left open on purpose.
- **Proof:** the repro with `"Undo while a feed"` and `"Refresh during"`. In the page test, two of the patch's new tests fail at HEAD and pass with the fix.

### 2. The left and right arrows move the selection behind an open dialog — LOW

- **Location:** `src/app/_frontend/reader.tsx:329` and `:5588`
- **Attribution:** introduced, by `d0d13dc`. On its parent a button in a dialog kept the arrows. `origin/main` moved the selection too, so the branch had fixed this and the fix for finding 1 undid it.
- **Real-world trigger:** select an article, open Add feed, move to Cancel or Close with the Tab key, and press the right arrow. LOW, because only the selected row changes, nothing is marked read, and few people press an arrow there.

**Evidence**

```tsx
if (target?.closest(ARROW_CONTROL_SELECTOR) && ['ArrowLeft', 'ArrowRight'].includes(e.key)) return
```

**Failure mode**: live in both browsers, the selection went from the first article to the second behind the dialog. Focus stayed in the dialog. On the parent the selection did not move (page test).

**Recommended fix**

```diff
-const ARROW_CONTROL_SELECTOR = 'select, [role^="menu"], [role="tab"], [role="option"], [role="listbox"], [role="combobox"]'
+const ARROW_CONTROL_SELECTOR =
+  'select, [role^="menu"], [role="tab"], [role="option"], [role="listbox"], [role="combobox"], [role="dialog"], [role="alertdialog"]'
```

**Remediation brief**

- **Design intent:** a clicked button on the page gives the arrows back to the list. A button in a dialog does not, because the dialog covers the list.
- **Full surface:** `src/app/_frontend/reader.tsx:328-329`, the selector and its comment. Add a test to the "Enter and the arrow keys on a focused control" block of `readerPage.test.tsx`. The patch has it.
- **Must preserve:** the arrows after a click on a feed or a toolbar button. The arrows that page an open article: that article is a dialog too, and the check is already off while one is open. The keyboard, sheet and article gates cover it.
- **Do not touch:** the letter keys behind a dialog or a menu. That is finding 6 of review 1, left open on purpose. If its fix is approved, it covers this one too.
- **Proof:** the repro with `"an arrow in the Add feed dialog"`. The patch's new test fails at HEAD and passes with the fix.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- A caller that joins as the run ends is forgotten: the last check and the end of the run happen in the same step, so nothing can come between them.
- The error of an overtaken read reaches the notice: it is dropped, as intended.
- A radio group or slider loses its arrows: the page has none, and a range field already counts as a text field.

## Minor / nits

None.

## Test quality

The three fixes added 14 test cases. One states the wrong rule: `gives up and offers Try again when every read is overtaken`, see finding 1. The two new repro files are not collected by the project's test run.

## Before opening the PR

PR #55 is already open, so read this as "before merge".

- **CI readiness:** unit suite, typecheck and lint pass here at HEAD. The checks on the PR are green, but they ran on `d205383`, before the fixes were pushed.
- **Commit hygiene:** commit this doc with `repro/recheck-live.mjs` and `repro/recheck-fixes.patch`.

## Verdict

**Ready with follow-ups.** Findings 1, 2 and 3 of review 1 are closed, and nothing MEDIUM or higher is open from this re-check. Both regressions are LOW. Finding 1 is the one to take before the merge if there is a pass left.

## Remediation, 2026-12-29

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | `678a2a5` riverbed#53 pre-PR review 2 finding 1 | red→green: two tests in `readerPage.test.tsx`. `recheck-live.mjs` is `ok` in both browsers | 2 lines kept from the old comment: which read it waits for, and why the first is its own | proved by execution |
| 2 (LOW) | `62bc32c` riverbed#53 pre-PR review 2 finding 2 | red→green: one test in `readerPage.test.tsx`. `recheck-live.mjs` is `ok` in both browsers | 0 | proved by execution |

No verify agents ran: the brief for this pass ruled out subagents.

`0ef512d` (finding 6 of review 1) now covers finding 2, so it took the dialog roles out of the arrow selector again. The test of finding 2 still guards it.
