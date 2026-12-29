# Pre-PR review: riverbed#53 Shortcuts and late answers act on the wrong thing in the reader

**Branch:** `riverbed-53-reader-shortcuts` (PR #55) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`, "Merge pull request #27 from nick-vogel/perf/reader-10x-and-river-scroll")
**Reviewed at:** HEAD `d2053833c9bb3284b5410247d544f4e14eb2482c` ("riverbed#53 Keep the Add feed dialog and its address on Try again"), no uncommitted changes, 2 files total, +521 / −9
**Reviewed against:** issue #53, the PR body, `CLAUDE.md`, `.claude/rules/no-test-database.md`, and finding 1 of `docs/reviews/riverbed-45/pre-pr-review-4.md`, which this branch claims to fix
**Date:** 2026-12-28
**Reviewer:** 1 code-review agent + verify pass

## What was verified and how

"Base" is `2217cf2`, run from a scratch checkout on its own port and its own database. "Live" means real keys and clicks in a real browser, against the running app and a real Mongo.

| Check | Method | Result |
| --- | --- | --- |
| Unit suite, typecheck, lint | `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm lint` | 145 files, 1971 tests, pass. No type or lint errors |
| Each of the six bugs has a test that fails without its fix | the new test file run on base | 29 of 29 red on base, 29 of 29 green at HEAD |
| Can the new tests catch a weaker reload | three parts of the reload removed, one at a time: the overtaken check, the throw when the counts are missing, the folder check | all 29 tests still pass each time. See Test quality |
| Focus after a click on a row or card, after `j` and `k`, after the article, a dialog or a menu closes | live, 29 paths at HEAD in Chromium and WebKit, the same paths on base in Chromium | the same as base, except finding 1 |
| Enter and arrows on a focused control, Cmd and Alt | live, same runs | Enter reaches the control, held keys are left alone |
| Failed Mark all read: Undo before the failure, during the reload, two failed presses, a second press before the answer | live, both browsers | one reload and one notice for each failure. Undo is gone during the reload. The second press before the answer is not possible, the button is disabled |
| Failed Mark all read while other reads run | `repro/reader-live.mjs`, both browsers | findings 2, 4 and 5 |
| The server marked everything, but the answer failed | live, both browsers | the list is empty, the counts are gone, and the notice says something went wrong and that the list shows what is still unread. All true |
| Undo when the request did get an answer | read line by line, plus `gate-mark-all` | every outcome is kept |
| "Try again" with the dialog open | `docs/reviews/riverbed-45/repro/retry-with-dialog-open.mjs` | exits 0 |
| Gates, one at a time | keyboard, grid, recently-read, mark-all, feeds-add, article, sheet, sheet-hint, optimistic-mark | all pass |
| `gate-fetch-status` | 4 runs at HEAD, then the cause measured on both sides | 3 of 4 runs fail. Not caused by this branch. See the note below |
| The recommended fixes | `repro/recommended-fixes.patch` in the scratch checkout: `repro/reader-live.mjs` in both browsers, the frontend tests, typecheck, lint. An earlier draft, without the last change to how a failed counts read is handled, also passed the keyboard, grid, recently-read and mark-all gates | all pass |
| The other gates the PR names | not run again here | **NOT RUN**, the PR says they pass |
| Firefox, a phone, a real touch press on "Try again" | not run here | **NOT RUN** |

**Overall:** All six bugs in the issue are fixed, and each has a test that fails without its fix. Two things should change before the merge. In Chromium, the left and right arrows no longer work after a click on a feed or a toolbar button, which they did before. And a failed "Mark all read" can still end with an empty list under a notice that calls it current. Finding 3 is older than this branch, but this branch adds the function that fixes it.

### `gate-fetch-status`: the cause, and whether this branch makes it worse

It does not. The cause is the "add a passkey" prompt. It appears a moment after the page loads and pushes the whole list down by 105 pixels. The gate moves the pointer to a row and then clicks Save. When the prompt arrives between those two steps, the row has moved away from the pointer, its Save button is no longer active, and Playwright waits 30 seconds for a hover that never comes.

- Early after a page load, that step failed 19 of 48 times at HEAD and 16 of 48 on base, both servers running at the same time.
- What decides it is how soon the prompt arrives after the pointer reaches the row. Every failure had a gap of 96 ms or less, and every pass a gap of 70 ms or more. The two sides overlap completely.
- With the prompt turned off in the account, it failed 0 of 24 times on each side.
- With the prompt already showing, it failed 0 of 8 times on each side.
- This branch changes nothing in the prompt, the row or the page load.

A person can see the jump, on an account with no passkey, in the first moments after a load. A person recovers by moving the mouse: in all 35 failures, moving to the button and clicking opened the save prompt. The gate can wait for the prompt before it hovers. That belongs with the gate work in #49, not here.

### How to run the repro

Every finding below is a case in one script. It needs this worktree's server and Mailpit, and the server needs the same two values. It takes a browser name and any part of a case name:

`PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/reader-live.mjs chromium "<case>"`

It prints `BROKEN` and exits 1 now, and must print `ok` and exit 0 after the fix. `docs/reviews/riverbed-53/repro/recommended-fixes.patch` holds all the recommended changes together, with the two edits the existing tests need.

## Approach decisions

- **Which control keeps which key (finding 1):** Enter belongs to every focused control. The left and right arrows belong only to controls that use them: select, menu, tab, option, listbox and combobox. When a key moves the selection from a control, focus goes to the list, as `j` and `k` already do.
- **One way to reload the list and the counts (findings 2, 3, 4 and 5):** a single function reads until a read was really applied, then reads the counts if the view is one feed or folder. A failed "Mark all read" and a working Undo both use it.
- **The reload is limited and shared (decided in remediation, findings 2 and 3):** at most 5 reads in one run, and one run at a time. A second caller joins the run, which then reads once more. The recommended diff let two callers overtake each other's reads in turn: in the new test it made 14 reads and had not finished.
- **A failure notice ends when its claim stops being true (finding 4):** any read that brings fresh counts takes it down.
- **"Try again" on a failed add:** the decision in `docs/reviews/riverbed-45/pre-pr-review-4.md` stands, and this branch follows it.

## Confirmed Issues

### 1. The left and right arrows stop working after a click on a feed or a toolbar button — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:5548-5549`
- **Attribution:** introduced, by `995f89e` ("riverbed#53 Give Enter and the arrow keys to the focused control"). On base the same clicks and key select the first article.
- **Real-world trigger:** click a feed in the sidebar, then press the right arrow to start on its articles. In Chromium a clicked button keeps focus, so the page now leaves the arrow to the button, which does nothing with it. The same happens after a click on All, Recently read, the list or grid switch, the Triage or River switch, and the sidebar button. WebKit does not focus a clicked button, so it is not affected.

**Evidence**

```tsx
const onControl = !openItem && t instanceof Element && t.closest(CONTROL_SELECTOR) !== null
if (onControl && ['Enter', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return
```

**Failure mode** — nothing is selected and nothing happens until `j`, `k` or a click in the list. Live in Chromium: 7 of 7 controls at HEAD select nothing, and all 7 select an article on base.

**Recommended fix**

```diff
+const ARROW_CONTROL_SELECTOR = 'select, [role^="menu"], [role="tab"], [role="option"], [role="listbox"], [role="combobox"]'
```

```diff
-      const onControl = !openItem && t instanceof Element && t.closest(CONTROL_SELECTOR) !== null
-      if (onControl && ['Enter', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return
+      const target = !openItem && t instanceof Element ? t : null
+      const onControl = Boolean(target?.closest(CONTROL_SELECTOR))
+      if (onControl && e.key === 'Enter') return
+      if (target?.closest(ARROW_CONTROL_SELECTOR) && ['ArrowLeft', 'ArrowRight'].includes(e.key)) return
```

**Remediation brief**

- **Design intent:** a focused control gets every key it uses. A plain button or link has no use for the left and right arrows, so giving them back to the list takes nothing away from it. The issue says the arrows "work normally on a focused button, link or menu". This fix keeps that for menus and the other controls that use arrows, and drops the rule for plain buttons and links on purpose, because there it only disables the shortcut.
- **Full surface:** `src/app/_frontend/reader.tsx:322-324` (the selector and its comment), `:5545-5549` (the check and its comment), `:5563-5568` (the comment names only `j` and `k`, and the arrows now take that path too). `src/app/_frontend/readerPage.test.tsx:257-296`: the button and link cases expect the arrows to be left alone, and the next test expects only `j` and `k` to move focus. The patch has both edits.
- **Must preserve:** Enter on every control in that list. The arrows on a select, menu, tab, option, listbox and combobox. The arrows paging an open article from a button inside it. Focus moving to the list after `j` or `k`, so the next Enter opens the row. All of these are pinned by `readerPage.test.tsx`.
- **Do not touch:** the `:focus-visible` state is not a way to tell a click from the Tab key here. It already reads true by the time the key reaches the page.
- **Proof:** the repro with `"arrow after a click"`.

### 2. A failed "Mark all read" can leave an empty list under a notice that calls it current — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:1822-1825`
- **Attribution:** introduced, by `a87c5da` ("riverbed#53 Say when Mark all read fails and reload the list and the counts"). The PR body names it as left open.
- **Real-world trigger:** "Mark all read" fails, the person clicks another feed or All while the list reloads, and that click's own read fails too. A server that has just failed one request is likely to fail the next. MEDIUM, because the screen then says something false about what is unread, which is the bug the issue asks to close.

**Evidence**

```tsx
const applied = await loadUnread()
// Only an unscoped read that was applied has brought the counts with it.
if (!applied || selectedFeedRef.current || selectedFolderRef.current) await loadCounts()
toast.error('Something went wrong with Mark all read. The list now shows what is still unread.', { id, duration: 5000 })
```

**Failure mode** — `loadUnread` returns null when a newer read has overtaken it, and its answer is thrown away. The code treats that as success as long as the counts load. The newer read reports its own failure only to the console. Live in both browsers: no rows, 10 unread on the server, and the notice says the list shows what is still unread.

**Recommended fix**

```diff
+  const reloadListAndCounts = async (): Promise<void> => {
+    const read = loadUnread()
+    const seq = loadSeqRef.current
+    const applied = await read.catch((err) => {
+      if (seq === loadSeqRef.current) throw err
+      return null
+    })
+    if (applied && (selectedFeedRef.current || selectedFolderRef.current)) await loadCounts()
+    if (!applied || seq !== loadSeqRef.current) return reloadListAndCounts()
+  }
```

```diff
-      const applied = await loadUnread()
-      // Only an unscoped read that was applied has brought the counts with it.
-      if (!applied || selectedFeedRef.current || selectedFolderRef.current) await loadCounts()
+      await reloadListAndCounts()
```

**Remediation brief**

- **Design intent:** every list read takes a number, and only the newest may change the list. A read that was overtaken says nothing about what is on screen, so the notice may only speak after a read that was applied, for the view that is open then. A failure of an overtaken read says nothing either.
- **Full surface:** `src/app/_frontend/reader.tsx:1819-1834`. The new function reads the open feed and folder from the same refs `loadUnread` uses. Add a test to the "a Mark all read that fails" block of `readerPage.test.tsx`: the reload is overtaken by a click on another view whose read fails. No test covers an overtaken reload today.
- **Must preserve:** one reload and one notice when Undo is pressed around the failure, one read in All and two in one feed, and the "Try again" notice when the reload itself fails. All are pinned in the same block.
- **If the fix itself fails:** a reload that fails still reaches the existing catch, which logs the error and shows "Try again". The function repeats only when another list read has started. While a feed is being added, a read starts every 2 seconds for up to a minute, so on a very slow connection the loading notice can stay up for that long.
- **Do not touch:** `loadUnread` itself. Its null answer and its rejection are both used by Refresh.
- **Proof:** the repro with `"overtaken by a read that fails"`.

### 3. Undo of "Mark all read" in one feed brings the rows back but not the counts — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:1936-1939`
- **Attribution:** pre-existing, untouched. Base gives the same result. The branch adds `loadCounts`, which is the missing half, and uses it only when the request failed.
- **Real-world trigger:** open one feed, press "Mark all read", press Undo. It happens every time.

**Evidence**

```tsx
await loadUnread().catch(() => {
  redrawFailed = true
  return null
})
```

**Failure mode** — a read of one feed or folder carries no counts, so the counts stay as "Mark all read" left them. Live in both browsers: the notice says "Restored", 5 rows are back, All shows 5 while the server has 10. With its count at zero, the feed's own "Mark all read" button is disabled too. It stays wrong until All is loaded again.

**Recommended fix**

```diff
-          await loadUnread().catch(() => {
+          await reloadListAndCounts().catch(() => {
             redrawFailed = true
-            return null
           })
```

**Remediation brief**

- **Design intent:** Undo puts back what "Mark all read" took away, and that is the rows and the counts. It uses the function from finding 2, so do that one first.
- **Full surface:** `src/app/_frontend/reader.tsx:1933-1939`. The comment above the call says a null answer means a newer read is updating the view. The new function handles that case itself, so shorten the comment to the part that is still true. Add a test: Undo in one feed brings the All count back.
- **Must preserve:** the three outcomes after a request that got an answer: "Restored", "Restored. Refresh to see them." when the reload fails, and "Could not restore, try again" when some items did not come back. `scripts/gate-mark-all.mjs` covers the first in All.
- **If the fix itself fails:** when the counts read fails, the notice says "Restored. Refresh to see them.", which is true.
- **Do not touch:** `if (!res) return` at `:1897`. The failure path below the notice handles that case.
- **Proof:** the repro with `"counts after Undo"`.

### 4. The "could not reload" notice stays up when the list is fine — LOW

- **Location:** `src/app/_frontend/reader.tsx:1826-1833`
- **Attribution:** introduced, by `a87c5da`
- **Real-world trigger:** the connection drops, so "Mark all read" and the reload both fail. The connection comes back and the person presses Refresh instead of "Try again". LOW, because nothing is lost and "Try again" still works.

**Evidence**

```tsx
toast.error('Something went wrong with Mark all read, and the list could not reload.', {
  id,
  duration: Infinity,
```

**Failure mode** — four paths, all live in both browsers:

- The reload fails, then Refresh works. The list and counts are right and the notice stays.
- The person clicks All, that read works, and the older reload fails afterwards. The notice appears over a correct list.
- The rows load and only the counts fail. The rows are on screen under a notice that says the list could not reload.
- The person clicks All while the counts are loading, All works, and the counts read then fails.

The comment above the function says the notice stays until a reload works. Only a press on the notice removes it.

**Recommended fix**

```diff
+  const staleListNoticesRef = useRef(new Set<string | number>())
```

In both places that store fresh counts, `loadUnread` and `loadCounts`:

```diff
+    for (const id of staleListNoticesRef.current) toast.dismiss(id)
+    staleListNoticesRef.current.clear()
```

```diff
-      toast.error('Something went wrong with Mark all read, and the list could not reload.', {
+      staleListNoticesRef.current.add(id)
+      toast.error('Something went wrong with Mark all read, and the list or its counts could not reload.', {
```

**Remediation brief**

- **Design intent:** the notice is about the list and the counts together, so it ends when fresh counts arrive. A read of one feed brings rows only, so it leaves the notice up, and the new wording stays true there. More than one notice can be up at once, so the ids are kept in a set.
- **Full surface:** `src/app/_frontend/reader.tsx:1451-1461` (`loadUnread`), `:1806-1813` (`loadCounts`), `:1826-1833`. The wording is also in `readerPage.test.tsx`, as `NOT_RELOADED`. The overtaken failure is closed by finding 2's function and the late counts failure by finding 5's change to `loadCounts`. Add a test where the counts read fails, and one where Refresh works after a failed reload. Neither exists today. The new wording needs Nick's approval.
- **Must preserve:** the notice stays, with "Try again", while nothing has loaded. The original error still goes to the console.
- **Do not touch:** the other notices with no time limit in this file. They belong to other features.
- **Proof:** the repro with `"failure notice"`, `"only the counts fail"` and `"counts fail after"`.

### 5. Late counts undo a mark made while they were loading — LOW

- **Location:** `src/app/_frontend/reader.tsx:1806-1813`
- **Attribution:** introduced, by `a87c5da`
- **Real-world trigger:** "Mark all read" fails in one feed, the rows come back, and the person marks one read before the counts arrive. That is a window of one request. LOW, because the count is off by the number of marks and the next load of All corrects it.

**Evidence**

```tsx
const page = await fetchUnread({ feed: null, folder: null })
if (!page?.folders) throw new Error('the unread counts did not arrive')
const sorted = sortFolders(page.folders)
```

**Failure mode** — the counts were read before the mark and are stored after it. Live in both browsers: the sidebar shows 10 and the server has 9. From a run without a browser, not repeated live: a click on All during the same wait has its newer counts replaced by the older ones.

**Recommended fix**

```diff
+  const countsGenRef = useRef(0)
```

```diff
-  const loadCounts = async () => {
-    const page = await fetchUnread({ feed: null, folder: null })
+  const loadCounts = async (): Promise<void> => {
+    const gen = countsGenRef.current
+    const page = await fetchUnread({ feed: null, folder: null }).catch((err) => {
+      if (gen === countsGenRef.current) throw err
+      return null
+    })
+    if (gen !== countsGenRef.current) return loadCounts()
     if (!page?.folders) throw new Error('the unread counts did not arrive')
```

`countsGenRef.current += 1` goes at the start of `adjustUnreadCount` and where `loadUnread` stores its counts.

**Remediation brief**

- **Design intent:** `loadUnread` is protected by its number, and `loadCounts` has no protection. It needs its own, because a mark changes the counts without starting a list read.
- **Full surface:** `src/app/_frontend/reader.tsx:1806-1813`, `:1524` (`adjustUnreadCount`), `:1451-1461`. Add a test that marks a row while the counts are held.
- **Must preserve:** a counts read that fails with nothing newer on screen still throws, so the failure notice appears.
- **If the fix itself fails:** a second counts read can still start before the server has stored the mark, and be off by one. A normal load of All has the same small gap today.
- **Do not touch:** `listGenRef`. It guards the auto-read timing and must not change on a mark.
- **Proof:** the repro with `"late counts"`.

### 6. A letter typed in an open menu or dialog acts on the row behind it — LOW

- **Location:** `src/app/_frontend/reader.tsx:5541-5556`
- **Attribution:** pre-existing, untouched. Base does the same. The PR body names it as left open.
- **Real-world trigger:** select a row, open a feed's menu, and type `m` to jump to "Move to folder". The menu uses letters for that. The selected row is marked read. The same happens with focus on a tab in the Add feed dialog. LOW, because the mark can be undone and few people type in a menu.

**Evidence**

```tsx
if (inField) return
```

Nothing after this line asks whether a menu or a dialog is open over the list.

**Failure mode** — live in both browsers, 10 unread before the key and 9 after, in the menu and in the dialog. From a run without a browser: Enter with focus on the dialog itself opens an article behind it.

**Recommended fix**

```diff
+const OVERLAY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role^="menu"]'
```

```diff
       const target = !openItem && t instanceof Element ? t : null
+      if (target?.closest(OVERLAY_SELECTOR)) return
```

**Remediation brief**

- **Design intent:** while something covers the list, the list's shortcuts are off. The open article is a dialog too and has its own keys, so the check applies only when no article is open.
- **Full surface:** `src/app/_frontend/reader.tsx:5541-5549`, on top of finding 1's change. The sidebar drawer on a phone is a dialog as well, so the shortcuts stop while focus is in it. That is intended. Add a test for the menu and one for the dialog.
- **Must preserve:** the open article's arrows, `s` and `m`. Escape, which is handled earlier in the same function.
- **Do not touch:** letters on a plain focused button. `m`, `s` and `j` still act on the row there, as they always have.
- **Proof:** the repro with `"a letter typed"`.

### 7. A late "mark unread" answer opens or turns an article by itself — LOW

- **Location:** `src/app/_frontend/reader.tsx:4009-4017`
- **Attribution:** pre-existing, untouched. Base does the same. It is the same kind of bug as the first one in the issue, through another path that opens an article.
- **Real-world trigger:** open an article from Recently read, press `m`, and close it or page on before the answer arrives. That needs a slow connection. LOW, because nothing is lost.

**Evidence**

```tsx
const { ok } = await mark(itemId, 'unread')
if (!ok) return
const nextIdx = cur >= 0 && cur + 1 < list.length ? cur + 1 : cur - 1
```

**Failure mode** — live in both browsers: `m`, Escape, the article closes, the answer arrives, and the next article opens by itself. From a run without a browser: with a third article open, the late answer switches it to the second.

**Recommended fix**

```diff
-    const nextIdx = cur >= 0 && cur + 1 < list.length ? cur + 1 : cur - 1
-    const successor = nextIdx >= 0 ? list[nextIdx] : null
-    if (successor) {
-      await openArticle(historyToItem(successor), { source: 'history', readAt: successor.readAt ?? new Date().toISOString() })
-    } else {
-      setOpenItem(null)
+    if (openItemRef.current?.id === itemId) {
+      const nextIdx = cur >= 0 && cur + 1 < list.length ? cur + 1 : cur - 1
+      const successor = nextIdx >= 0 ? list[nextIdx] : null
+      if (successor) {
+        await openArticle(historyToItem(successor), { source: 'history', readAt: successor.readAt ?? new Date().toISOString() })
+      } else {
+        setOpenItem(null)
+      }
     }
```

**Remediation brief**

- **Design intent:** marking the open article unread moves on to the next one. That only makes sense while that article is still open.
- **Full surface:** `src/app/_frontend/reader.tsx:4002-4020`. Both the `m` key and the button in the article use this function. `openItemRef` already exists at `:4503`. Every other place that sets the open article to something new goes through `openArticle`. `/demo` has its own copy of this function in `src/app/_frontend/demo.tsx`, which this review did not check. Add a test that closes the article before the answer.
- **Must preserve:** the row still leaves Recently read and the unread list still reloads, whatever is open. A refused mark still changes nothing.
- **Do not touch:** the article number this branch adds. It is right, and it cannot help here, because opening the next article takes a new number.
- **Proof:** the repro with `"a late mark unread"`.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Enter after a click on a row and Escape: focus returns to the title of that row, which is not a control. The arrows and Enter work as on base, in the list, the grid and Recently read, in both browsers.
- Enter after a menu or a dialog closes: focus goes to the page, and the arrows and Enter work as on base.
- After `m` on a focused control, the next Enter presses that control: the issue asks for exactly that.
- `j` moving focus while a dialog or menu is open: the dialog and the menu keep focus and stay open.
- Two failed presses in a row: the second press is only possible after the counts are back. Each failure gets its own notice, and both are true.
- The server finishes the marking after the list has reloaded: the rows on screen are then already read. The notice was true when it appeared, and the next load corrects the list.
- No Undo after an answer that failed although everything was marked: the page never learned which items were marked. The notice says something went wrong.
- The article number: every place that opens an article goes through it. A late answer after the article closed changes nothing that shows.
- The delay in "Try again": it is needed, and its test fails without it.
- `if (!openItem ...)` in the view check: the article covers the sidebar, so the view cannot change while one is open.

## Minor / nits

- When "Mark all read" is answered with success but the server could not write some items, the notice still counts them as read. That is older than this branch, and the issue is about requests that fail.

## Test quality

29 tests added. Green on base: 0. Tautologies: 0. Removal tests: 0. The file says what its stand-ins cannot prove and names the gates that do.

Three parts of the new reload have no test, because removing any of them leaves all 29 green: the check for an overtaken reload, the failure when the counts are missing, and the folder case. The tests named in findings 2 and 4 cover the first two. For the third, add a folder to the existing "All" and "one feed" cases.

The tests click with `fireEvent.click`, which does not move focus. That is why finding 1 did not show up in them.

## Before opening the PR

PR #55 is already open, so read this as "before merge".

- **CI readiness:** unit suite, typecheck and lint pass here. All checks on the PR are green.
- **Commit hygiene:** commit this doc with `repro/reader-live.mjs` and `repro/recommended-fixes.patch`. The project's own test run does not collect them.
- **Likely reviewer asks:** a line in the PR body that explains why the arrows are not left to plain buttons and links.

## Verdict

**Not ready to merge.** Findings 1 and 2 come first. Finding 3 is older than this branch, but it is one line once finding 2 is fixed, so fix it here as well. Findings 4 to 7 are LOW and can follow. 4 and 5 change the same function as finding 2, so they are cheapest in the same pass.

The branch claimed to fix one earlier finding, number 1 in `docs/reviews/riverbed-45/pre-pr-review-4.md`. It is fixed.

## Remediation — 2026-12-28

Scope: findings 1, 2 and 3. Findings 4 to 7 are LOW and not approved, so they are deferred.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `d0d13dc` riverbed#53 pre-PR review 1 finding 1 | red→green: `readerPage.test.tsx` and the repro with `"arrow after a click"` in Chromium. WebKit was `ok` before and after | 1 line, on the new selector | proved by execution |
| 2 (MEDIUM) | `3c8c4b6` riverbed#53 pre-PR review 1 finding 2 | red→green: `readerPage.test.tsx` and the repro with `"overtaken by a read that fails"` in both browsers | 6 lines: the read limit, why there is one run, which read carries the counts | proved by execution |
| 3 (MEDIUM) | `aeb4488` riverbed#53 pre-PR review 1 finding 3 | red→green: `readerPage.test.tsx` and the repro with `"counts after Undo"` in both browsers | 0 | proved by execution |
| 4 to 7 (LOW) | skipped | | | deferred, not approved for this pass |

No verify agents ran: the brief for this pass ruled out subagents.

After the last code commit: 145 files and 1985 tests pass, typecheck and lint pass, and gate-keyboard, gate-mark-all, gate-recently-read and gate-sheet pass, run one at a time.

### Notes for the next round

- Two of the four paths in finding 4 are closed by finding 2's reload: the older reload that fails after a click on All, and the counts read that fails after one. Their repro cases print `ok` in Chromium and were not run in WebKit. The other two, and finding 5, still print `BROKEN`.
- After 5 overtaken reads the notice says the list could not reload, although the newest read may have loaded it. "Try again" clears it.

## Remediation, second pass, 2026-12-29

Scope: findings 4 and 6, approved as LOW fixes. Findings 5 and 7 stay open.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 4 (LOW) | `8c95dd6` riverbed#53 pre-PR review 1 finding 4 | red→green: two tests in `readerPage.test.tsx`. The repro cases `"failure notice"` and `"counts fail after"` are `ok` in both browsers | 0 | proved by execution, except the case below |
| 6 (LOW) | `0ef512d` riverbed#53 pre-PR review 1 finding 6 | red→green: two tests in `readerPage.test.tsx`. The repro with `"a letter typed"` is `ok` in both browsers | 1 line, on the new selector | proved by execution |

**Finding 4 is closed without its new wording**, because this pass allowed no new words on screen. Two parts stay open:

- When only the counts fail, the rows are on screen under a notice that says the list could not reload. The repro case `"only the counts fail"` still prints `BROKEN` in both browsers.
- Refresh in one feed or folder brings the rows but no counts, so the notice stays there until All loads or the counts are read.

The approach decision "The reload is limited and shared" no longer holds. Review 2 replaced it.
