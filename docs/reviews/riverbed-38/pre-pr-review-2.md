# Pre-PR review: riverbed#38 re-check of the fixes for pre-PR review 1

**Branch:** `riverbed-38-wrong-states` vs `origin/main` (merge-base `d3c837d9497f33a6229a5afd27f0fa74293e143d`)
**Reviewed at:** HEAD `e9ede57187fd2f10ef8f2314e2116791baa0cdd0` ("riverbed#38 Record the fixes for pre-PR review 1") + 0 files with uncommitted changes, 0 untracked files
**Re-checked doc:** `docs/reviews/riverbed-38/pre-pr-review-1.md`
**Scope, the fix commits only:**

- `02c970d` "riverbed#38 pre-PR review 1 findings 2 and 5: Keep the feed list on screen when a reload fails"
- `c4fa46b` "riverbed#38 pre-PR review 1 finding 3: Show the feeds when only the unread counts fail"
- `68e467d` "riverbed#38 pre-PR review 1 finding 1: Offer a folder in Add feed only while it is open"
- `6b3db7a` "riverbed#38 pre-PR review 1 finding 4: Move on when m un-reads a Recently read story on /demo"

The closure table in that doc names the same four commits.

**Reviewed against:** `nick-vogel/riverbed#38` and the findings of pre-PR review 1
**Date:** 2026-12-28
**Reviewer:** 1 reader, no sub-agents (`--recheck`)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Repros for findings 1 to 5 | `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root .` | All 5 pass. Repros 6 and 7 still fail, as expected: those findings were deferred |
| Each fix's tests on the parent of its commit | `git archive <sha>^` into a temporary folder, with the fix's own version of its test file | Red on the parent: 3 for `02c970d`, 2 for `c4fa46b`, 1 for `68e467d`, 2 for `6b3db7a`. All other tests in those files pass there |
| Unit suite at HEAD | `pnpm exec vitest run` | Pass, 125 files, 1,731 tests |
| Typecheck and lint at HEAD | `pnpm typecheck`, `pnpm lint` | Pass |
| Failed-add retry, a direct user of the line `68e467d` changed | `repro/add-feed-retry.repro.test.tsx` on the parent of `68e467d` and on HEAD | Passes on the parent, 1 of 2 rows fails at HEAD. See finding 1 |
| Recommended fix for finding 1 | Applied in a temporary copy of HEAD | The repro, `addFeedFolder.test.tsx`, `AddFeedDialog.test.tsx` and the typecheck pass |
| `gate-demo-reading.mjs`, `gate-demo-shortcuts.mjs` | Run live against this lane's server, with analytics pointed at the discard port | Pass, exit 0 |
| `gate-manage-feeds.mjs`, `gate-sidebar.mjs`, `gate-feeds-add.mjs` | Not run | They need this lane's Mailpit, which was not running, and a review starts no infrastructure. Review 1's remediation section records a live pass of all three after the last fix. That was not repeated here |
| Node version | Local Node is 26.3.0, below the `engines` range | Every result above is from 26.3.0 |

**Overall:** All five fixed findings are closed. One fix has a small side effect: when an add fails and the person has moved to another view, Try again no longer remembers the folder. It is LOW and does not block the PR.

## Prior-review closure

| Finding | Verdict | Regression check on the fix |
| --- | --- | --- |
| 1 (MEDIUM), Add feed preselects a folder that is not open | Closed. The folder is offered only when `view` is `'unread'`, the same test the sidebar uses | One regression, finding 1 below |
| 2 (MEDIUM), a failed reload takes the list away | Closed. The rows stay, with an inline message and Try again. A failed first load still shows the full error state | None found |
| 3 (MEDIUM), failed unread counts block the panel | Closed, for a refused and a dropped count read. A loaded count of 0 still shows 0 | None found |
| 4 (MEDIUM), `m` in Recently read leaves the arrows dead | Closed. It opens the next story, or the previous one at the end, or closes the sheet when none is left | None found. The row button still opens nothing, and a failed mark stays on the story |
| 5 (LOW), an older failed reload covers a newer list | Closed. Only the latest read changes the panel, and a 401 or 403 from any read still goes to `/login` | None found |
| 6, 7, 8 (LOW) | Not worked, deferred by the remediation scope | Not applicable |

Fully fixed: 5. Partially fixed: 0. Untouched: 3.

## Approach decisions

- **Add feed's folder on a retry (finding 1):** the retry carries the folder with the URL, because it repeats a request the person already made. An ordinary opening still follows the open folder, as review 1 decided.

## Confirmed Issues

### 1. Try again on a failed add forgets the folder when another view is showing — LOW

- **Location:** `src/app/_frontend/reader.tsx:5759`, reached from `:2104-2105`
- **Attribution:** Introduced by `68e467d`. On its parent, the same steps preselect the folder.
- **Real-world trigger:** Open Folder X, add a feed, and click Manage feeds while it is being added. The add fails, and the person clicks Try again on the message. LOW because it needs a failed add and a view change together, the picker shows the folder before anything is sent, and a feed filed at the top level can be moved. The issue's third criterion, "the folder that is open now, or none", also allows "none" here.

**Evidence**

```tsx
        setAddFeedPrefill(url)
        setAddFeedOpen(true)
```

```tsx
defaultFolderId={view === 'unread' && selectedFolder && selectedFolder !== UNGROUPED_FOLDER ? selectedFolder : null}
```

The retry passes on only the URL. The folder came back through `selectedFolder`, which the new `view` check now hides.

**Failure mode**: the dialog reopens with the right URL and "Top level (no folder)", so the feed is filed there unless the person picks the folder again. Before `68e467d` it showed Folder X. That worked only because the folder sent was also the selected one: a different folder picked in the dialog was already lost on the parent, by reading.

**Recommended fix**

```diff
-  const [addFeedPrefill, setAddFeedPrefill] = useState<string | null>(null)
+  const [addFeedPrefill, setAddFeedPrefill] = useState<{ url: string; folderId: string | null } | null>(null)
```

```diff
-        setAddFeedPrefill(url)
+        setAddFeedPrefill({ url, folderId })
```

```diff
-            defaultFolderId={view === 'unread' && selectedFolder && selectedFolder !== UNGROUPED_FOLDER ? selectedFolder : null}
-            initialUrl={addFeedPrefill}
+            defaultFolderId={
+              addFeedPrefill
+                ? (allFolders.find((f) => f.id === addFeedPrefill.folderId)?.id ?? null)
+                : view === 'unread' && selectedFolder && selectedFolder !== UNGROUPED_FOLDER
+                  ? selectedFolder
+                  : null
+            }
+            initialUrl={addFeedPrefill?.url ?? null}
```

**Remediation brief**

- **Design intent:** an ordinary opening offers the folder that is open. A retry repeats an earlier request, so it offers the folder that request named, including "top level" when that was the choice. The dialog reads both props once, when it opens.
- **Full surface:** `src/app/_frontend/reader.tsx:953` (the state), `:2104` (the retry, inside `runAddFeed`, where `folderId` is already a parameter), `:5756` (cleared on close, no change needed) and `:5759-5760` (the props).
- **Must preserve:** an ordinary opening from another view still offers no folder (`addFeedFolder.test.tsx`). The URL field is blank except on a retry, and closing the dialog clears the retry (`AddFeedDialog.test.tsx` and the retry leg of `scripts/gate-feeds-add.mjs`). The `allFolders` lookup must stay: a folder just created in the dialog may not be in the list yet, and the picker would then show one folder and send another. In that case the retry falls back to the top level.
- **Do not touch:** `AddFeedDialog.tsx`, and the `view === 'unread'` check itself.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . -t "Review 2 finding 1"` fails 1 of 2 rows now, and both must pass after. The second row is a control. Move the first row into `src/app/_frontend/addFeedFolder.test.tsx` as the regression test, and add a retry whose folder was not the open one.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- **A failed `m` no longer reloads Recently read**: a refused mark changes nothing in that list, and the test "stays on the story, and keeps it listed, when m fails" holds it.
- **A superseded reload could skip the sidebar update**: `reload` calls `onChanged` after `refresh` returns, whichever way it returns.
- **Pressing `m` and then an arrow before the mark settles**: the open article is no longer the marked one, so the fix leaves the person where they went.

## Minor / nits

None.

## Test quality

The four fix commits' tests that fail on the parent are the 8 in the table above. The others are controls: a feed with nothing unread shows 0, the open folder is still offered, a failed `m` stays on the story, and the row button opens nothing. No tautology shapes were found. No fix commit weakens a check: the "unread counts are refused" row removed from `ManageFeedsPanel.test.tsx` is replaced by a test of the opposite behaviour, as review 1 asked.

## Before opening the PR

- **CI readiness:** types, lint and the unit suite pass at HEAD.
- **Commit hygiene:** this review adds two files, this doc and `repro/add-feed-retry.repro.test.tsx`. Nothing else in the tree changed.
- **Likely reviewer asks:** the PR should say that riverbed#22 already fixed most of item 3.

## Verdict

**Ready to open a PR, with follow-ups.** The four findings that blocked it are closed, and so is finding 5. Finding 1 here is LOW and can ship as a follow-up, beside findings 6, 7 and 8 of review 1.
