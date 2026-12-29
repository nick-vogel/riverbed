# Pre-PR review: riverbed#53 Shortcuts and late answers act on the wrong thing in the reader (adversarial)

**Branch:** `riverbed-53-reader-shortcuts` (PR #55) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`, "Merge pull request #27 from nick-vogel/perf/reader-10x-and-river-scroll")
**Reviewed at:** HEAD `c311ef533a0614f14a72a896b1779f8c0f58a1fd` ("riverbed#53 pre-PR review 2"), no uncommitted changes, 8 files total, +2181 / −14, of which `src/app/_frontend/reader.tsx` and its test are the code
**Reviewed against:** issue #53 and its seven acceptance criteria, `CLAUDE.md`, `.claude/rules/no-test-database.md`. Reviews 1 and 2 were read only so their open findings are not repeated
**Date:** 2026-12-28
**Reviewer:** Opus 5.6, adversarial pass

## What was verified and how

Everything ran in a real browser against this worktree's dev server and a real Mongo, with real keys and clicks. Two exceptions: the check of every control sent scripted key events, and so did the swipes. "Both" means Chromium and WebKit. Answers were delayed, refused or reordered at the browser's network layer, with service workers blocked. The pass went past the usual 12 attacks because the request asked for every one of these areas.

| Attack | Browsers | Outcome |
| --- | --- | --- |
| A list reload while scrolling in River, 700 and 300 unread, list and grid | both | **Broke**, finding 1 |
| A reload lands while an article marked read is open | both | **Broke**, finding 2 |
| Row marks still under way when Mark all read fails, stored late or refused late | both | **Broke**, finding 3 |
| Mark all read reaches the server but its answer is lost | both | **Broke**, finding 4 |
| Mark all read works slowly, then All or Refresh is pressed | both | **Broke**, finding 5 |
| Mark all read with more than 5,000 unread | both | **Broke**, finding 6 |
| Enter held down on "Try again" | both | **Broke**, finding 7 |
| Late, failed and 401 article answers after moving on | both | Held |
| An article closed and opened again, first answer last | both | Held |
| Right and left arrow held in an open article, answers in reverse, one refused | both | Held |
| Enter held on a row, `m` held on the list | both | Held |
| Session ends: article, mark, Mark all read, then signed in again | both | Held |
| Offline and back: article, Mark all read, Try again, Undo | both | Held |
| Undo pressed twice | both | Held |
| Two Mark all reads that fail in reverse order, and one that fails beside one that works | both | Held |
| Two tabs on one account | both | Held |
| Back with an article open, Back during a Mark all read | both | Held |
| Adding a feed during Mark all read, Undo and opening articles | both | Held |
| "Try again" on a failed add: mouse, Enter, dialog open, same address twice | both | Held |
| Enter on every control in 8 views and on the failure notice | both | Held |
| Arrows in a menu, a select and the tabs. Cmd, Ctrl and Alt with 5 keys | both | Held |
| Phone width, by touch: swiping slow articles, Mark all read and Try again, a failed add | both | Held |
| Setup: `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm lint` at HEAD | none | 145 files, 1985 tests, pass. No type or lint errors |
| Setup: gates | none | **NOT RUN**. The code is unchanged since review 2 ran 12 of them (`git diff 74cff6e HEAD` holds only review files) |
| `origin/main` in a browser | none | **NOT RUN**. Attribution is by comparing the code |

### How slow a list read is

Finding 1 of review 2 asked for this. Measured on 300 feeds in 12 folders and 30,000 articles, all of one account, in this worktree's database. The dev server and Mongo ran on one Apple M4 Pro with 48 GB that was busy with other work (load average about 10 to 13). Requests went over loopback, one at a time, after one warm-up. All figures are the full request.

| Read | 15,000 of 30,000 read | 29,000 of 30,000 read |
| --- | --- | --- |
| All (500 rows, about 400 KB) | p50 576 ms, p75 580 ms, max 1552 ms, n=12 | p50 245 ms, p75 286 ms, max 297 ms, n=12 |
| One feed | p50 57 ms, p75 59 ms, max 84 ms, n=12 | p50 87 ms, p75 88 ms, max 97 ms, n=12 |
| One reload in a feed (the feed, then All) | p50 645 ms, max 725 ms, n=8 | p50 313 ms, max 322 ms, n=8 |

Undo in one feed while a feed was being added, with no delay added, on the account with 15,000 read: "Restored" after 2.1, 2.1 and 2.9 seconds, n=3, never the false notice. **Finding 1 of review 2 stays LOW on this evidence.** One reload is well inside the 2 seconds between the page's own reads. This says nothing direct about production: its machine and network were not measured, the fixture feeds have no site icons, and the 1552 ms is the slowest of only 12 reads. A production timing of the All read on a large account would settle it.

### How to run the repro

It needs this worktree's server and Mailpit, and the server needs the same two values. It takes a browser name and any part of a case name:

`PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/adversarial-live.mjs chromium "<case>"`

It prints `BROKEN` and exits 1 now, and must print `ok` and exit 0 after the fix. All 9 cases take a little over a minute.

`docs/reviews/riverbed-53/repro/adversarial-fixes.patch` holds the recommended changes for findings 1, 2, 3, 5 and 7, without new tests. It passes the typecheck, lint on its two files and the 475 frontend tests in a scratch copy. The same edits, applied to the page as the browser loaded it, turned those cases `ok` in both browsers. It applies cleanly to HEAD. It touches the same lines as `repro/recheck-fixes.patch` near `RELOAD_MAX_READS`, so taking both needs a merge by hand there.

**Overall:** Six of the seven criteria held under every attack. The fifth, on a failed "Mark all read", holds in the plain case and breaks at its edges (findings 3 and 4, both LOW). The one MEDIUM is older than this branch: a list reload can mark articles read that nobody scrolled past, and the branch adds one more way to start that reload.

## Confirmed Issues

### 1. A list reload marks the articles on screen as read, with no scrolling — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:1456` (`loadUnread`) and `:5492-5535` (the River observer)
- **Attribution:** pre-existing, exposed. `loadUnread`, the observer and `autoMarkRead` are identical at `2217cf2`. The branch adds one more way in: the reload after a failed "Mark all read", through `reloadListAndCounts` (`a87c5da`, `3c8c4b6`).
- **Real-world trigger:** River mode (the default) in the grid layout. Scroll down a while, then a list read lands. While a feed is added or a file of feeds is imported, the page reads the list every 2 seconds and the import notice says "you can keep reading". The branch's own trigger is narrower: "Mark all read" in one feed fails slowly, and by then the person is scrolling All. MEDIUM is for what this branch adds. Judged on `origin/main` alone, adding a feed makes it HIGH: articles leave the unread list unseen and nothing says so.

**Evidence**

```tsx
listGenRef.current += 1
setItems(fresh)
```

```tsx
if (wasVisible && scrolledPastUpward && defaultModeRef.current === 'river' && !s?.readAt) {
  autoMarkRead(id)
}
```

**Failure mode**: the fresh list no longer holds the articles already read, so every remaining card moves up while the scroll position stays. The cards that were on screen are now above it, and the observer takes that for scrolling past them. Live, with 30 articles read by scrolling and 15 on screen:

- 700 unread, a failed "Mark all read": all 15 marked read, stored on the server. Both browsers.
- 700 unread, adding a feed: 60 marked in 7 seconds, 15 for each of 4 reads. Both browsers.
- 300 unread, adding a feed: 60 marked in WebKit, none in Chromium.
- The list layout: none marked in either browser.

The observer is made again only when the number of rows changes, and All is capped at 500 rows, so above 500 unread the count stays the same and its memory of what was visible is never cleared. The likely reason WebKit fails below 500 too, not measured: it delivers the observer's answer before the effect that clears that memory runs.

**Recommended fix**

```diff
   const loadSeqRef = useRef(0)
+  const [listReads, setListReads] = useState(0)
```

```diff
         listGenRef.current += 1
+        wasVisibleRef.current.clear()
+        setListReads((n) => n + 1)
         setItems(fresh)
```

```diff
-  }, [layout, view, selectedFeed, selectedFolder, loaded, visibleItems.length])
+  }, [layout, view, selectedFeed, selectedFolder, loaded, visibleItems.length, listReads])
```

**Remediation brief**

- **Design intent:** River marks an article read only when the person scrolls past it. A row that moves because the list changed was not scrolled past. So a new list forgets what was visible at once, before it is painted, and the observer is made again so the rows on screen count as visible from then on.
- **Full surface:** `src/app/_frontend/reader.tsx:738`, `:1455-1456`, `:5479-5535`. Every list read goes through `loadUnread`, so all its callers are covered. `src/app/_frontend/demo.tsx:1245-1259` has its own observer with the same rule. It was not checked here. jsdom has no layout, so the page test needs a stand-in observer; the repro is the real proof.
- **Must preserve:** scrolling past an article still marks it read, before and after a reload. Rows removed by a mark keep their scroll correction in `removeItems`. `listGenRef` still goes up once per read, because `autoMarkRead` uses it.
- **Still open after the fix:** the scroll position is not corrected, so the 15 articles that were on screen end up above it, unread. The list layout does this today.
- **Do not touch:** `autoMarkRead` and the timing of the retirement of read rows.
- **Proof:** the repro with `"articles on screen"`. With the fix it prints `ok` in both browsers, with 0 marked in all four settings.

### 2. A reload leaves the open article outside the list, and the arrows stop — LOW

- **Location:** `src/app/_frontend/reader.tsx:1456` and `:4105-4106` (`navigateSheet`)
- **Attribution:** pre-existing, exposed. Both functions are identical at `2217cf2`, where the reads during an add do the same. The branch's reload after a failed "Mark all read" is a new way in.
- **Real-world trigger:** press "Mark all read" on a slow connection, go to All, open an article and press `m`. The first request then fails and the list reloads. LOW, because nothing is lost and closing the article brings the arrows back.

**Evidence**

```tsx
const cur = items.findIndex((i) => i.id === openItem.id)
if (cur < 0) return
```

**Failure mode**: an article marked read while it is open is kept in the list on purpose, so the arrows have a place to start from. The reload replaces the list without it. Live in both browsers: the right arrow does nothing, the Next button goes grey and the position counter disappears.

**Recommended fix**

```diff
+const withOpenRow = (fresh: UnreadItem[], current: UnreadItem[], openId: string | undefined): UnreadItem[] => {
+  const at = openId ? current.findIndex((i) => i.id === openId) : -1
+  if (at < 0 || fresh.some((i) => i.id === openId)) return fresh
+  const earlier = new Set(current.slice(0, at).map((i) => i.id))
+  const slot = fresh.reduce((last, i, n) => (earlier.has(i.id) ? n + 1 : last), 0)
+  return [...fresh.slice(0, slot), current[at], ...fresh.slice(slot)]
+}
```

```diff
-        setItems(fresh)
+        const openId = openItemRef.current?.id
+        const shown = withOpenRow(fresh, itemsRef.current, openId)
+        if (openId && shown !== fresh) pendingSheetRemovalRef.current.add(openId)
+        setItems(shown)
```

**Remediation brief**

- **Design intent:** the open article stays in the list until it is closed or left, then goes. `pendingSheetRemovalRef` already does the second half.
- **Full surface:** `src/app/_frontend/reader.tsx:1447-1478`. `openItemRef`, `itemsRef` and `pendingSheetRemovalRef` exist. Add a test that opens an article, marks it, lets a list read land and presses the right arrow.
- **Must preserve:** `loadUnread` still returns the server's rows, not the shown ones, because Refresh counts new articles from them. An article opened from Recently read is not in the unread list, and then nothing is added.
- **Do not touch:** the drain of `pendingSheetRemovalRef`.
- **Proof:** the repro with `"a reload lands"`.

### 3. The reload after a failed Mark all read does not wait for marks still under way — LOW

- **Location:** `src/app/_frontend/reader.tsx:1862-1866`
- **Attribution:** introduced, by `a87c5da`. `origin/main` did not reload there.
- **Real-world trigger:** press `m` on two articles and then "Mark all read" on a poor connection, where "Mark all read" fails before the two marks are answered. LOW, because the next load of All corrects it. It is not finding 5 of review 1, which is a mark made after the reload began.

**Evidence**

```tsx
await reloadListAndCounts()
toast.error('Something went wrong with Mark all read. The list now shows what is still unread.', { id, duration: 5000 })
```

**Failure mode**, live in both browsers with 10 articles:

- The two marks are stored after the reload: 10 rows and a count of 10 under "The list now shows what is still unread", and 8 on the server.
- The two marks are refused after the reload: the count shows 12, and 10 on the server. Each refusal adds back one that the reload had already counted.

**Recommended fix**

```diff
+const MARKS_WAIT_STEPS = 50
```

```diff
     try {
+      for (let i = 0; i < MARKS_WAIT_STEPS && mutatorRef.current!.size() > 0; i++) await new Promise((done) => setTimeout(done, 100))
       await reloadListAndCounts()
```

**Remediation brief**

- **Design intent:** the notice says what is unread now, so the read behind it starts after the marks have been answered. The wait has a limit of 5 seconds, because a mark can hang for 30.
- **Full surface:** `src/app/_frontend/reader.tsx:1862-1866`. `size()` on the mutator counts every change still under way, settings included, so the wait can be longer than the marks need. Add one test for each of the two cases.
- **Must preserve:** the loading notice stays up during the wait. With nothing under way, the reload starts at once.
- **If the fix itself fails:** a mark that takes over 5 seconds still gives the result above.
- **Do not touch:** the rollback in `mark`. It is right when no reload has come between.
- **Proof:** the repro with `"row marks"`, two cases.

### 4. When only the answer to Mark all read is lost, the notice is wrong — LOW

- **Location:** `src/app/_frontend/reader.tsx:1859-1866`
- **Attribution:** introduced, by `a87c5da`. `origin/main` left the list empty, which happened to be right in this case.
- **Real-world trigger:** the connection drops after the request has reached the server, such as a phone changing networks, and is back before the server has finished. On the account measured above, marking 5,000 articles took 505 to 993 ms (n=3), so the window is short. LOW for that reason, and because the next load corrects it.

**Evidence**: the comment on the function says it: "the server may have marked everything or nothing". The reload reads once, right away.

**Failure mode**: live in both browsers, with the server finishing 600 ms after the connection dropped: 10 rows, a count of 10 and "The list now shows what is still unread", with 0 unread on the server.

**Recommended fix**, not run:

```diff
       toast.error('Something went wrong with Mark all read. The list now shows what is still unread.', { id, duration: 5000 })
+      setTimeout(() => {
+        void reloadListAndCounts().catch((err) => console.error('second reload after a failed mark-all failed', err)) // a background check with no one waiting for it
+      }, 5000)
```

**Remediation brief**

- **Design intent:** the page cannot know whether the server is still working, so it looks once more after a time longer than any mark-all measured here.
- **Full surface:** `src/app/_frontend/reader.tsx:1862-1876`. Take it only together with finding 1, because it adds a list read while the person may be scrolling. Add a test where the first reload answers 10 rows and the second none.
- **Must preserve:** the notice appears after the first reload, not after the second. A failed second read shows no notice.
- **Do not touch:** the text of the notice.
- **Proof:** the repro with `"the answer is lost"`. Its wait is 2 seconds, so raise it to 7 with this fix.

### 5. A list read during a Mark all read that works brings everything back as unread — LOW

- **Location:** `src/app/_frontend/reader.tsx:1920` and `:1983`
- **Attribution:** pre-existing, untouched. `origin/main` sends the same request and guards nothing.
- **Real-world trigger:** "Mark all read" in All with thousands unread, then Refresh. It happened with no delay added: 8,378 unread, Refresh 300 ms after "Mark all read", and the page showed 8,378 with 3,378 on the server. In a folder of about 760 it did not happen, with All pressed at once or after 300 ms, one try each. LOW, because the next read corrects it.

**Evidence**

```tsx
if (await markPromise) return
```

**Failure mode**: the read is answered from before the marks and is applied after the list was cleared. Live in both browsers with the request held for 700 ms: after Refresh, 10 rows, "10 new items" and "Marked 10 items as read" together, with 0 on the server. After a press on All, 10 rows and 5 on the server.

**Recommended fix**

```diff
+    const seqAtPress = ++loadSeqRef.current
     const markPromise = sendMarkAll(scopeBody)
```

```diff
-    if (await markPromise) return
+    if (await markPromise) {
+      if (loadSeqRef.current !== seqAtPress) {
+        await reloadListAndCounts().catch((err) => console.error('reload after a mark-all failed', err))
+      }
+      return
+    }
```

**Remediation brief**

- **Design intent:** a read that began before the press is dropped. If one began after it, the list is read again once the server has finished.
- **Full surface:** `src/app/_frontend/reader.tsx:1920`, `:1983`. Undo starts its own reload and the two share one run. Add a test with a read that starts and ends while the request is held.
- **Must preserve:** with no other read, a "Mark all read" that works sends no list read.
- **Still open after the fix:** the rows show for a moment and Refresh still says "10 new items".
- **Do not touch:** `listGenRef`, which already goes up at the press.
- **Proof:** the repro with `"mark all works slowly"`, two cases.

### 6. Mark all read stops at 5,000 articles and reports them all — LOW

- **Location:** `src/app/app-items.mark-all.ts:96`, and the notice at `src/app/_frontend/reader.tsx:1925`
- **Attribution:** pre-existing, untouched. The route and the notice text are the same at `2217cf2`. It is reported because it is the issue's fifth bug in part: work not done is called done.
- **Real-world trigger:** more than 5,000 unread in one view, for example a large import with 50 posts for each feed. LOW, because nothing is lost and a second press marks the next 5,000. Upgrade if accounts with more than 5,000 unread exist: count the unread per user.

**Evidence**

```ts
pagination: false,
limit: 5000,
```

**Failure mode**: live in both browsers with 5,210 unread: "Marked 5210 items as read", an empty list, and 210 unread on the server. In Chromium on the large account: "Marked 14895 items as read" with 9,895 left. They come back at the next load.

**Recommended fix**, not run:

```diff
           pagination: false,
-          limit: 5000,
           select: {},
```

**Remediation brief**

- **Design intent:** the count in the notice comes from the sidebar, which has no limit, so the route has none either.
- **Full surface:** `src/app/app-items.mark-all.ts:84-101` and its test `src/app/app-items.mark-all.test.ts`. The write already goes in groups of 500. The answer and the Undo request carry one id for each article, so time both at 15,000 before merging.
- **Must preserve:** only unread articles the list could show are marked, by the same date limit for each feed.
- **Do not touch:** the caps on the list reads in `src/lib/unreadSummary.ts`.
- **Proof:** the repro with `"over 5,000"`.

### 7. Holding Enter on "Try again" sends the same address again and again — LOW

- **Location:** `src/app/_frontend/AddFeedDialog.tsx:281`
- **Attribution:** pre-existing, untouched. The dialog file is identical at `2217cf2`, and "Try again" opened it there too. `origin/main` was not run.
- **Real-world trigger:** move to "Try again" with the keyboard and hold Enter for about half a second. LOW, because few people hold it that long and each request only fails again.

**Evidence**

```tsx
if (e.key === 'Enter' && url.trim() && !adding) void submitUrl()
```

**Failure mode**: the dialog opens with the address filled in and focused, so the next repeat of the held key submits it. The dialog closes, focus goes back, and it starts over. Live, with 11 repeats: 7 requests in Chromium and 6 to 7 in WebKit, the first one included, and a stack of failure notices. A normal press works.

**Recommended fix**

```diff
-              if (e.key === 'Enter' && url.trim() && !adding) void submitUrl()
+              if (e.key === 'Enter' && !e.repeat && url.trim() && !adding) void submitUrl()
```

**Remediation brief**

- **Design intent:** one press, one request.
- **Full surface:** `src/app/_frontend/AddFeedDialog.tsx:281`. Add a test to `AddFeedDialog.test.tsx` with a repeated Enter.
- **Must preserve:** a single Enter in the address field still submits.
- **Do not touch:** the delay in the "Try again" handler in `reader.tsx`. It is needed when the dialog is already open.
- **Proof:** the repro with `"Enter held on Try again"`. With the fix it sends 1 request and the dialog stays open.

## Reviewed and Dismissed

- held: late, refused and 401 article answers after moving on. The title and the text always matched.
- held: an article closed and opened again while its first request ran, with that first one refused or answered last.
- held: the right arrow held through 7 articles, then left, with answers in reverse order and one refused.
- held: Enter held on a row opens one article. `m` held marks each article once and the counts match the server.
- held: the session ends in the middle. The article, the mark and "Mark all read" each say they failed. After signing in again, "Try again" brings 10 rows back.
- held: offline and back. "Try again" pressed offline keeps the notice, and pressed online brings the rows and counts back.
- held: Undo pressed offline says "Could not restore, try again". The count is right afterwards. The Undo button is gone by then, on `origin/main` as well.
- held: Undo pressed twice. One batch, right rows, right counts.
- held: two "Mark all read" that fail in reverse order, each with a true notice. One that fails beside one that works and is undone.
- held: two tabs on one account. The tab whose request failed shows what the other tab left.
- held: Back with an article open leaves the reader and Forward returns to the list. The app adds no history entry for an article, on `origin/main` as well. In WebKit, Forward stayed on the sign-in page, so the reader was opened by its address for the check after Back during "Mark all read".
- held: adding a feed during "Mark all read", Undo and opening articles, in the list layout with 10 articles.
- held: "Try again" on a failed add, by mouse, by Enter, with the dialog open on another address, and twice for the same address. An ordinary opening is still blank.
- held: Enter on every focusable control in the list, the grid, the save note, Recently read, Outbox, Settings, Manage feeds, Account and the failure notice. No article opened. In the four views with no list, `m`, `s`, `o`, `j` and the right arrow did nothing either.
- held: the arrows in a feed's menu, on the Add feed tabs and on its folder select left the selection alone.
- held: Cmd, Ctrl and Alt with `s`, `m`, `j`, Enter and the right arrow, except Cmd and Alt with the arrow, which move through the browser's history.
- held: phone width by touch. Swiping through slow articles, "Mark all read" with "Try again", and "Try again" on a failed add with the dialog open and closed. The swipes were scripted touch events, not a finger.
- cleared: a caller that joins the shared reload as it ends. `src/app/_frontend/reader.tsx:1847-1853`, the last check and the reset run in one step.
- not run: Firefox, a real phone and a screen reader. No device was part of this pass.

## Verdict

One MEDIUM and six LOW.

Finding 1 blocks the merge by the severity rule. It is older than this branch, and the branch only adds a rare way to reach it, so fixing it in its own issue first is a fair choice, and Nick's to make. The fix is a few lines and was proved in both browsers.

Findings 2 to 7 are follow-ups. Of these, 3 and 4 come from this branch. Finding 4's fix should not go in before finding 1's.

## Remediation — 2026-12-28

Scope: finding 1 only. Findings 2 to 7 are LOW and stay open, as do the LOW findings of reviews 1 and 2.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `95b181f` riverbed#53 pre-PR review 3 finding 1 | red→green: `readerPage.test.tsx` and the repro with `"articles on screen"` in both browsers, 0 marked in all four settings | 2 lines, on why the rows on screen are recorded there | proved by execution |
| 2 to 7 (LOW) | skipped | | | deferred, not approved for this pass |

No verify agents ran: the brief for this pass ruled out subagents.

**The fix differs from the recommended diff.** That diff forgets what was visible and waits for the new observer's first report. An article scrolled away in between was never marked, which breaks the brief's own "must preserve". Measured with `repro/reload-paths-live.mjs` in the list layout with 700 unread: 1 of 68 articles scrolled past was missed in each browser with the recommended diff. In Chromium without any fix, none of 68 was. In one later Chromium run the miss came 54 ms after a list read. Below 500 unread the gap was there before any fix (Chromium: 3 of 108 in the grid and 1 of 67 in the list, one run each).

So the effect that makes the observer now runs before paint and records the rows on screen itself. The `clear()` in `loadUnread` is not needed then, and is left out.

`repro/reload-paths-live.mjs` follows each article frame by frame through an add, Refresh, a feed and back, and Recently read and back. In the final run all 16 setups were `ok` in both browsers (n=1 each): no article was marked that was not scrolled past, and none scrolled past was missed. With `UNFIXED=1` its River setups at 700 unread print `BROKEN` in both. An article that the list and the scroll moved in the same frame is counted as `either` and not judged: 1 to 30 for each River setup in that run.

After the code commit: 145 files and 1994 tests pass, typecheck and lint pass. These gates pass, run one at a time: retirement, grid, optimistic-mark, keyboard, mark-all, mode, swipe-feedback, dot, pwa-touch, ribbon.

### Notes for the next round

- The list layout had the bug too, which finding 1 says it did not. It shows when few articles were read since the last reload, because the rows are then still mounted: 12 marked in Chromium and 16 in WebKit with `UNFIXED=1` at 700 unread.
- Still open, as the brief says: a reload does not correct the scroll position, so the articles that were on screen end up above it, unread.
- `/demo` has the same rule in its own observer (`demo.tsx:1234-1290`). The bug did not show there in either browser, with a feed and back or with Undo after a swipe. Its list holds 6 articles and only 2 can be scrolled past, so this says little about a longer demo list.

## Approach decisions

- Which rows River has seen: recorded from the page's own geometry in a layout effect each time the observer is made, and the observer is made again after every list read. The layout effect is `useIsomorphicLayoutEffect` from `ReaderVirtualList.tsx`.

## Remediation, second pass, 2026-12-29

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 7 (LOW) | `35f896b` riverbed#53 pre-PR review 3 finding 7 | red→green: one test in `AddFeedDialog.test.tsx`. `adversarial-live.mjs` with `"Enter held"` sends 1 request in both browsers and the dialog stays open | 0 | proved by execution |

Findings 2 to 6 stay open.

**`reload-paths-live.mjs` can print a false `BROKEN` in WebKit** for the list with River on: `markedNotPassed: 1`. The list removes a row that left the screen, and when that happens before the script's next look, the script never sees the row pass. The case "list, river, 300 unread" was run 12 times on the code of this pass and 12 times with its two scroll changes taken out: 3 and 5 runs printed `BROKEN`. In all 8 the row was last seen 1 to 19 px from the top edge while the list moved 25 px a frame, so it was scrolled past and rightly marked.
