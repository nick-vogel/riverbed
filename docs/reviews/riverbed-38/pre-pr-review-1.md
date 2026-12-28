# Pre-PR review: riverbed#38 Fix five wrong states in sign out, Manage feeds, Add feed, the demo and the theme

**Branch:** `riverbed-38-wrong-states` vs `origin/main` (merge-base `d3c837d9497f33a6229a5afd27f0fa74293e143d`, "Merge pull request #17 from nick-vogel/ci-node-modules-cache")
**Reviewed at:** HEAD `52ac59608f21a92d905374656b11d6003ba4d834` ("riverbed#38 Show the pages when browser storage is blocked") + 0 files with uncommitted changes, 0 untracked files, 10 files total, +321 / -38
**Reviewed against:** `nick-vogel/riverbed#38`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, the global rules and reviewer rubric, AC 10 of `docs/specs/riverbed-demo-parity.md`, and the four commit messages. This issue has no prior review doc.
**Date:** 2026-12-28
**Reviewer:** 1 code-review agent + verify pass (`--fresh`)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck and lint | `pnpm typecheck`, `pnpm lint` | Pass |
| Unit suite | `pnpm exec vitest run` | Pass, 124 files, 1,721 tests |
| New tests against the base | The four test files copied into a scratch checkout of `d3c837d` | 14 of the 18 new tests fail there on an assertion or on the bug itself. The other 4 are controls, see Test quality |
| Blocked storage in a real browser | Scratch checkout of HEAD served by `scripts/dev.mjs`, opened in Chromium with site data blocked in the profile, in the dark and the light scheme | `localStorage` threw. `/login` and `/demo` answered 200 at opacity 1 with the right theme and no page error. `/`, `/features` and `/faq` were 404 pages, because the scratch database had no content. Those 404 pages were visible too |
| Demo keyboard gates at HEAD | `gate-demo-reading.mjs` and `gate-demo-shortcuts.mjs` against the scratch server | Pass |
| Refused sign-out | Read `better-auth` 1.6.23's sign-out route | It answers success when there is no session, so an expired session cannot trap a person on the page |
| Add feed (issue item 3) | `git log` on the dialog, then a repro through the real reader page | The stale preselection was fixed on main by riverbed#22 (`f8cf721`, `e6f7a6c`). One case is left, see finding 1 |
| Every finding | `repro/wrong-states.repro.test.tsx` for findings 1 to 7 | 7 of 7 fail at HEAD |
| Every recommended fix for findings 1 to 7 | `repro/recommended-fixes.patch` applied in the scratch checkout | All 7 repros pass, both demo gates pass, types and lint pass, and the unit suite passes except the one test row finding 3 says to change |
| Merge with current main | `git merge-tree` with `7be610f` | No conflict |
| `gate-manage-feeds.mjs` | Not run | It refuses without this lane's Mailpit container, and this review starts no infrastructure |
| `gate-sidebar.mjs` (sign-out leg) | Not run | Same reason |
| Node version | Local Node is 26.3.0, below the `engines` range (`^24.22.3 \|\| >=26.13.1`) | Every result above is from 26.3.0 |

**Overall:** Sign-out and blocked storage are fixed and hold up. Manage feeds now reports a failed load, but its new error state also replaces a list that was already on screen, and it blocks the panel when only the unread counts fail. Add feed still preselects a folder that is not open when another view is showing. On `/demo`, `m` in an article opened from Recently read leaves the arrow keys dead. Fix findings 1 to 4 before the PR opens.

## Approach decisions

- **Which failure gets the full error state (findings 2, 3 and 5):** only a load with nothing on screen. This mirrors `src/app/_frontend/reader.tsx:6144-6152`, whose comment says the error state "can never take the place of rows that did paint". A later failure keeps the rows and says so inline, with its own Try again.
- **Overlapping reads (finding 5):** the latest read wins, by a counter in a ref.
- **Demo behaviour (findings 4, 6 and 7):** port the reader's rule, in the demo's own copy of the code.
- **Add feed's folder (finding 1):** the page decides what "open" means and passes it in. The dialog stays as riverbed#22 left it.

## Confirmed Issues

### 1. Add feed preselects a folder that is not open when another view is showing — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:5759`
- **Attribution:** Pre-existing, untouched. `git show d3c837d:src/app/_frontend/reader.tsx` has the same line at 5753. It blocks this PR because the issue's third criterion covers it.
- **Real-world trigger:** Open folder X, click Manage feeds, click Add feed. The sidebar shows no folder as open, and the dialog says Folder X. The same happens from Recently read, Outbox, Settings and Account.

**Evidence**

```tsx
defaultFolderId={selectedFolder && selectedFolder !== UNGROUPED_FOLDER ? selectedFolder : null}
```

The sidebar's own test for an open folder is `inUnread && selectedFolder === key` (`src/app/_frontend/reader/ReaderSidebar.tsx:547-548`). `selectedFolder` keeps its value while another view is showing.

**Failure mode**: the new feed is filed in Folder X unless the person notices the picker. Repro "Finding 1" receives `Folder X`.

**Recommended fix**

```diff
-            defaultFolderId={selectedFolder && selectedFolder !== UNGROUPED_FOLDER ? selectedFolder : null}
+            defaultFolderId={view === 'unread' && selectedFolder && selectedFolder !== UNGROUPED_FOLDER ? selectedFolder : null}
```

**Remediation brief**

- **Design intent:** `selectedFolder` is the reading scope, and it survives a visit to another view so the person can return to it. A folder is open only while `view` is `'unread'`.
- **Full surface:** `src/app/_frontend/reader.tsx:5759` is the only place that passes `defaultFolderId`. The buttons that open the dialog are at `:5491`, `:6174`, `:6192` and `:6220`, and the failed-add retry is at `:2104-2105`. All use this one prop.
- **Must preserve:** the folder page's Add feed still preselects that folder (`:6160-6192`), because `view` is `'unread'` there. `selectedFolder` itself must not be cleared on a view change. `src/app/_frontend/AddFeedDialog.test.tsx` pins the dialog.
- **Do not touch:** `AddFeedDialog.tsx`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . -t "Finding 1"` fails now and must pass. Add a test with the same steps under `src/app/_frontend/`. `signOut.test.tsx` shows how to render the real reader page.

### 2. A failed reload after a change takes away the feed list that was on screen — MEDIUM

- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:74-77`, rendered at `:346`
- **Attribution:** Introduced by `9072d59` ("riverbed#38 Tell a failed Manage feeds load apart from an empty list"). At the base, a dropped reload left the rows on screen, and a refused one showed the false "No feeds yet".
- **Real-world trigger:** The list is loaded. The person moves, renames, refreshes or unsubscribes a feed, and the reload that follows fails on a short network drop or a server error.

**Evidence**

```tsx
    } catch {
      setLoaded(false)
      setLoadFailed(true)
    }
```

**Failure mode**: every row and the count disappear, and the panel says "Could not load your feeds." The change itself was saved, and nothing says so. Repro "Finding 2" finds no row.

**Recommended fix**: keep `loaded` as it is on a failure. Show the full error state only when `!loaded`, and otherwise show an inline message above the rows.

```diff
     } catch {
-      setLoaded(false)
-      setLoadFailed(true)
+      if (read === latestRead.current) setLoadFailed(true)
     }
```

```diff
-      {loadFailed ? (
+      {loadFailed && loaded && (
+        <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
+          <span>Could not reload your feeds. This list may be out of date.</span>
+          <Button type="button" size="sm" variant="outline" onClick={asVoidHandler(refresh)}>
+            Try again
+          </Button>
+        </div>
+      )}
+      {loadFailed && !loaded ? (
```

`read` and `latestRead` come from finding 5. To fix this finding alone, use a bare `setLoadFailed(true)`.

**Remediation brief**

- **Design intent:** `loaded` means "a list has been read at least once", and `loadFailed` means "the latest read failed". Together they give four honest screens: loading, failed with nothing to show, a list, and a list that may be out of date.
- **Full surface:** `ManageFeedsPanel.tsx:49-78` (`refresh`), `:292` (the count, shown when `loaded`) and `:346-358` (the body). One component serves both hosts, `/feeds` (`feeds.tsx:9`) and the reader's main pane (`reader.tsx:5811`).
- **Must preserve:** a failed first load still shows the full error state and never "No feeds yet" or "0 feeds". Try again still loads the list. A 401 or 403 still goes to `/login`. `reload` still calls `onChanged` after a failed reload, so the sidebar catches up.
- **Do not touch:** `reader/EmptyState.tsx`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . -t "Finding 2"`. Then extend "says so when the reload after a change fails" in `ManageFeedsPanel.test.tsx`, so it also asserts that `The Verge` is still on screen. Its current assertions pass with the fix.

### 3. A failed unread-count read blocks the whole Manage feeds panel — MEDIUM

- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:62`
- **Attribution:** Introduced by `9072d59`. At the base, a refused count read still showed the feeds, each with a count of 0.
- **Real-world trigger:** `/app-reader/unread` answers with a server error while the subscriptions and folders load normally.

**Evidence**

```tsx
if (!subsRes.ok || !foldersRes.ok || !unreadRes.ok) throw new Error('a feed list read was refused')
```

**Failure mode**: the person cannot rename, move, refresh or unsubscribe any feed, although the list itself loaded. Repro "Finding 3" finds no Move control.

**Recommended fix**: let the counts fail alone, and leave them out instead of showing 0.

```diff
-  const [unreadByFeed, setUnreadByFeed] = useState<Map<string, number>>(new Map())
+  const [unreadByFeed, setUnreadByFeed] = useState<Map<string, number> | null>(null)
```

```diff
-      const [subsRes, foldersRes, unreadRes] = await Promise.all([
+      const [subsRes, foldersRes, unreadJson] = await Promise.all([
         fetch('/api/subscriptions?limit=200&depth=2&sort=-createdAt', { credentials: 'include' }),
         fetch('/api/folders?limit=200&sort=name', { credentials: 'include' }),
-        fetch('/app-reader/unread', { credentials: 'include' }),
+        fetch('/app-reader/unread', { credentials: 'include' }).then((res) => (res.ok ? res.json() : null)).catch(() => null),
       ])
```

```diff
-      if (!subsRes.ok || !foldersRes.ok || !unreadRes.ok) throw new Error('a feed list read was refused')
+      if (!subsRes.ok || !foldersRes.ok) throw new Error('a feed list read was refused')
```

Remove the `const unreadJson = await unreadRes.json()` line, set the state with `setUnreadByFeed(unreadJson ? byFeed : null)`, and render the count span only when `unreadByFeed` is set.

**Remediation brief**

- **Design intent:** the subscriptions and folders are the panel. The counts are extra. A missing count is left out, because 0 would be another wrong state.
- **Full surface:** `ManageFeedsPanel.tsx:35`, `:52-73` and `:210-212`. Nothing else reads `unreadByFeed`.
- **Must preserve:** a feed with nothing unread still shows 0 when the counts loaded. `data-testid="feed-unread-count"` stays on the span. A refused folders read still fails the load, because the grouped view would hide feeds whose folder is missing.
- **Do not touch:** the 401 and 403 branch.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . -t "Finding 3"`. In `ManageFeedsPanel.test.tsx`, the row `['the unread counts are refused', '/app-reader/unread', refuse]` pins the current behaviour. Remove it from the `it.each`, and add a test that the feed is listed and movable with no count shown.

### 4. On /demo, `m` in an article opened from Recently read leaves the arrow keys dead — MEDIUM

- **Location:** `src/app/_frontend/demo.tsx:1330`, which calls `:1192-1195`
- **Attribution:** Pre-existing, exposed. The function is the same at the base, where only the sheet's buttons reached it. `edec646` ("riverbed#38 Point the demo shortcuts at the open article") adds the `m` key and the arrow keys that then stop working.
- **Real-world trigger:** Open Recently read on `/demo`, open a story, press `m`, then press an arrow key.

**Evidence**

```tsx
  const markUnreadInHistorySheet = async (itemId: string) => {
    await mark(itemId, 'unread')
    await loadHistory()
  }
```

**Failure mode**: the story leaves the Recently read list but stays open. The "1 of 3" counter disappears, both pager buttons are disabled, and the arrows do nothing. The reader opens the next story, or closes the sheet when none is left (`reader.tsx:3862-3879`). Repro "Finding 4" finds no counter.

**Recommended fix**

```diff
   const markUnreadInHistorySheet = async (itemId: string) => {
-    await mark(itemId, 'unread')
+    const list = historyRef.current
+    const at = list.findIndex((h) => h.id === itemId)
+    const { ok } = await mark(itemId, 'unread')
+    if (!ok) return
+    if (openItemRef.current?.id === itemId) {
+      const successor = list[at + 1] ?? list[at - 1]
+      if (successor) void openArticle(historyToItem(successor), 'history') // the sheet shows its own load failure
+      else setOpenItem(null)
+    }
     await loadHistory()
   }
```

`historyToItem` is the object `navigateSheet` builds inline at `demo.tsx:1172-1180`, moved into a function above it and used in both places. The full version is in `repro/recommended-fixes.patch`. The trailing comment is there because this repo requires a reason beside every new `void`.

**Remediation brief**

- **Design intent:** the pager finds the open article by its place in its own list. An action that removes the article from that list has to move to a neighbour or close the sheet.
- **Full surface:** `demo.tsx:1169-1195`, and the three callers of `markUnreadInHistorySheet`: the key handler (`:1330`), the sheet (`:1562`) and the Recently read row button (`:1641`).
- **Must preserve:** the row button runs with no sheet open, so it must not open an article. The `openItemRef` check does that. When `mark` fails, the article and its row both stay, and `mark` shows the toast. If the next article's body fails to load, the sheet reports that itself.
- **Do not touch:** `reader.tsx:3862-3879`, and the shared `reader/ReaderArticleSheet.tsx`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . -t "Finding 4"`. Add a test to `demoReading.test.tsx`, because no test there opens an article from Recently read, so the new history branch at `:1330` has no coverage today.

### 5. An older failed reload can leave the error over a newer good list — LOW

- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:49-78`
- **Attribution:** Introduced by `9072d59`, which added `loadFailed`. An older answer overwriting a newer one was already possible at the base.
- **Real-world trigger:** Two changes made quickly, where the first reload fails after the second has started. LOW because it needs that overlap, and Try again recovers.

**Evidence**: success calls `setLoaded(true)` and never clears `loadFailed`, which only the start of a read does.

**Failure mode**: the header says "1 feed across 1 folder" while the body says the feeds could not be loaded. Repro "Finding 5" still finds Try again.

**Recommended fix**

```diff
+  const latestRead = useRef(0)
   const refresh = async () => {
+    const read = ++latestRead.current
     setLoadFailed(false)
```

After the last `await` in the `try`, add `if (read !== latestRead.current) return`. In the `catch`, set `loadFailed` only when `read === latestRead.current`.

**Remediation brief**

- **Design intent:** only the latest read may change what the panel shows.
- **Full surface:** `refresh` in `ManageFeedsPanel.tsx:49-78`, and the `useRef` import at `:2`.
- **Must preserve:** the 401 and 403 redirect stays ahead of the check, so any read can send a signed-out person to `/login`.
- **Do not touch:** `reload` at `:86-89`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . -t "Finding 5"`. Fix it together with finding 2, because both change the same `catch`.

### 6. On /demo, paging forward in River does not mark the article you leave — LOW

- **Location:** `src/app/_frontend/demo.tsx:1169-1190`
- **Attribution:** Pre-existing, exposed. The pager buttons already had this gap, and `edec646` gives the arrow keys the same path.
- **Real-world trigger:** `/demo` starts in River. Open a story and press the right arrow. The reader marks the story read (`reader.tsx:3953-3955`), and the demo leaves it unread. LOW because the demo saves nothing.

**Evidence**: `navigateSheet` calls `openArticle` and never `mark`.

**Failure mode**: the demo shows River working differently from the product. Repro "Finding 6" finds no "Mark unread" after paging forward and back.

**Recommended fix**

```diff
+    const leavesUnread = sheetSourceRef.current === 'unread' && !stateByIdRef.current[openItem!.id]?.readAt
+    if (dir === 1 && defaultModeRef.current === 'river' && leavesUnread) {
+      void mark(openItem!.id, 'read', 'auto') // a failed auto-mark stays quiet, as it does on scroll
+    }
     void openArticle(next, sheetSourceRef.current)
```

**Remediation brief**

- **Design intent:** in River, moving past a story marks it read. The `'auto'` source keeps the row in the list, so the pager keeps its place.
- **Full surface:** `demo.tsx:1169-1190`. The arrow keys, the pager buttons and the touch swipe all use it.
- **Must preserve:** paging backward never marks. Triage never marks. Paging Recently read never marks.
- **Do not touch:** the end of the list. The reader also marks the last story when a swipe closes the sheet (`reader.tsx:3937-3946`), and the demo does not. That was not reproduced here.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . -t "Finding 6"`, then `gate-demo-reading.mjs`, which passed with this change.

### 7. On /demo, shortcuts in Recently read and Outbox act on the hidden unread list — LOW

- **Location:** `src/app/_frontend/demo.tsx:1335`
- **Attribution:** Pre-existing, untouched. The issue names only the case with an article open.
- **Real-world trigger:** Open Recently read on `/demo` and press `j`, then `o`. A story that is not in that list opens. LOW because the demo saves nothing. A follow-up is fine.

**Evidence**: `const list = visibleItems` is always the unread list. The reader uses `view === 'history' ? history : visibleItems` (`reader.tsx:5344-5345`).

**Failure mode**: repro "Finding 7" opens a story from the unread list. By reading, `m` and `s` act on a hidden row too, and Outbox has the same problem.

**Recommended fix**: choose the list by view, open with the `'history'` source, un-read with `markUnreadInHistorySheet`, make `s` do nothing in Recently read, and do nothing in Outbox. The verified diff is the `onKey` part of `repro/recommended-fixes.patch`.

**Remediation brief**

- **Design intent:** a shortcut acts on the list on screen.
- **Full surface:** the `onKey` handler in `demo.tsx:1335-1366`, and its dependency list at `:1371`, which needs `history` and `view`.
- **Must preserve:** Escape still closes a list row's note, so the Outbox check goes after the Escape block. With an article open, the branch above this one still answers first.
- **Do not touch:** the unread list's `j`, `k`, `o`, `m` and `s`, which `gate-demo-reading.mjs` and `gate-demo-shortcuts.mjs` hold.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . -t "Finding 7"`. It needs `historyToItem` from finding 4.

### 8. A Manage feeds action whose request is dropped says nothing — LOW

- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:91-131`
- **Attribution:** Pre-existing, untouched.
- **Real-world trigger:** Lose the network, then click Refresh on a feed.

**Evidence**: the four helpers in `src/lib/feedManageActions.ts` call `fetch` with no `catch`, and `rename`, `move`, `doRefresh` and `unsubscribe` do not catch either.

**Failure mode**: Refresh stays on "Refreshing…" and no message appears. The review agent ran that case. By reading, rename, move and unsubscribe also fail with no message.

**Recommended fix**: in each of the four handlers, catch the rejection and show the message that handler already has for a refused request. Clear `error` when an action starts, because nothing clears it today.

**Remediation brief**

- **Design intent:** a refused request and a dropped one look the same to the person, so they get the same message.
- **Full surface:** `ManageFeedsPanel.tsx:91-131`. The helpers are shared with the reader's sidebar menu, so check its callers before changing the helpers themselves.
- **Must preserve:** `refreshDenied` (429) still shows no error. The Reddit notice still appears.
- **Do not touch:** the helpers' return types.
- **Proof:** no repro is kept. Write a test in `ManageFeedsPanel.test.tsx` that rejects the `POST` to `/app-feeds/feed-1/refresh`, and expect "Refresh did not complete." and an enabled Refresh button. This is a follow-up, not a gate.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- **An expired session could trap a person on the page after Log out**: better-auth answers success when there is no session.
- **Other storage reads could hide a public page**: the theme helpers, the OpenPanel client and the router's scroll restoration all guard theirs, and the browser check showed `/login` and `/demo`.
- **The reader's unguarded `localStorage` reads (`reader.tsx:555`, `:568`, `:2605`)**: outside the issue, which covers the public pages and `/login`.
- **Stale values in the demo's key handler**: `navigateSheet` and `markUnreadInHistorySheet` are not in the dependency list, but everything they read is listed, stable or held in a ref.
- **`s` with the note already open differs from the reader**: `demoReading.test.tsx` holds the demo's behaviour ("keeps what is typed when Save is pressed again").
- **Arrows and Enter do nothing in the demo's list with no article open**: the issue describes the arrows with an article open, and AC 10 of the demo spec does not name them for the list.
- **The edited comment in `gate-demo-reading.mjs`**: true, `demoReading.test.tsx` does hold the arrow keys.

## Minor / nits

- The two sign-outs handle the same failure in two shapes: `try` and `catch` in `AccountPanel.tsx:278-292`, and a two-handler `then` in `reader.tsx:2932-2941`.
- `AccountPanel.tsx:278` does not clear the notice first, so a second failure shows no change. Other actions in that file call `setNotice(null)`.
- Clicking Try again removes the focused button, so keyboard focus is lost while the list loads.
- `demo.tsx:1330` says "`mark` reports its own failure", but that call also awaits `loadHistory()`. The demo's fixture has no way to fail there today.

## Test quality

New tests: 18. Red against the base: 14. Green against the base: 4, all controls that hold behaviour the fixes must keep:

- a dropped sign-out on the account page, which the base already handled;
- a working sign-out that goes to `/login`, on both surfaces;
- the stored theme choice.

Keep all four. No tautology shapes and no removal tests were found. The gaps are the Recently read branch of the demo's `m` key (finding 4) and stopping at the last article, which no unit test covers.

For item 3 of the issue, the failing-first tests are in `AddFeedDialog.test.tsx` from riverbed#22. This branch adds none.

## Before opening the PR

- **CI readiness:** types, lint and the unit suite pass. `gate-manage-feeds.mjs` and `gate-sidebar.mjs` still need a run with this lane's Mailpit up.
- **Commit hygiene:** the tree is clean apart from this folder. `repro/recommended-fixes.patch` holds the fixes for findings 1 to 7 together, so commit them per finding.
- **Likely reviewer asks:** the PR should say that riverbed#22 already fixed most of item 3.

## Verdict

**Not ready.** Findings 1, 2, 3 and 4 must be fixed before the PR opens. Finding 5 belongs with finding 2, because both change the same lines. Findings 6, 7 and 8 can ship as follow-ups.

## Remediation — 2026-12-28

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `68e467d` Offer a folder in Add feed only while it is open | red→green: `pnpm exec vitest run src/app/_frontend/addFeedFolder.test.tsx` and repro "Finding 1" | 0 on the fix, 2 lines in the new test | proved by execution |
| 2 (MEDIUM) and 5 (LOW) | `02c970d` Keep the feed list on screen when a reload fails | red→green: `pnpm exec vitest run src/app/_frontend/ManageFeedsPanel.test.tsx` and repros "Finding 2" and "Finding 5" | 0 | proved by execution |
| 3 (MEDIUM) | `c4fa46b` Show the feeds when only the unread counts fail | red→green: `pnpm exec vitest run src/app/_frontend/ManageFeedsPanel.test.tsx` and repro "Finding 3" | 0 | proved by execution |
| 4 (MEDIUM) | `6b3db7a` Move on when m un-reads a Recently read story on /demo | red→green: `pnpm exec vitest run src/app/_frontend/demoReading.test.tsx` and repro "Finding 4" | 2 trailing: the `void` reason, and one in the test | proved by execution |
| 6, 7, 8 (LOW) | not worked | | | deferred by the remediation scope |

After the last fix, `pnpm typecheck`, `pnpm lint` and `pnpm test` (125 files, 1,731 tests) pass, and so do repros 1 to 5. These gates passed live on this lane, one at a time: `gate-manage-feeds`, `gate-sidebar`, `gate-feeds-add`, `gate-demo-reading` and `gate-demo-shortcuts`. The review could not run the first two. Every result is from Node 26.3.0, below the `engines` range. No verify agent ran, because every worked finding is MEDIUM or LOW and was proved by execution.

For finding 4, two of the new tests are controls that pass before the fix: a failed `m` stays on the story, and Mark unread on a row opens nothing. Each was seen to fail with its guard removed.

### Known regressions, deferred

None.
