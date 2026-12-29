# Pre-PR review: riverbed#45 Small UI bugs

**Branch:** `riverbed-45-small-ui-bugs` vs `origin/main` (merge-base `38903d7a5d00eec1fbfa89a1355bc140e0ccbecf`)
**Reviewed at:** HEAD `7f559410ee03adda407d90b961d91f461accafd4` (riverbed#45 Keep a folder when a feed could not be moved out of it), no uncommitted changes, 17 files, +748 / −113
**Reviewed against:** nick-vogel/riverbed#45, the description of PR #46, `CLAUDE.md`, `.claude/rules/`, the global rules, and the approach decisions in `docs/reviews/riverbed-38/pre-pr-review-1.md`. First review of this branch (`--fresh`).
**Date:** 2026-12-28
**Reviewer:** 2 code-review agents + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck, lint | `pnpm typecheck`, `pnpm lint` | pass |
| Unit suite | `pnpm exec vitest run` | 133 files, 1800 tests, pass |
| Production build | `vite build` in a scratch checkout of HEAD | pass |
| Email typed before hydration | Playwright on the lane's server with scripts held back, Chromium and WebKit: waitlist, sign-in link, sign-in code | sent on the first press, field kept, 6 of 6 |
| Refresh in Manage feeds | same two browsers: a second refresh at once (the server's own 429), a stubbed 502 page | right message each time, and the button works again |
| Input method in rename | Chromium only, a real composition session driven over the DevTools protocol, then Enter | no save during composition, one save after it |
| Account request failing | both browsers: a 500 page and a dropped request, then Try again; and signed out | stays on the page and loads on retry; signed out goes to `/login` |
| Cancel during folder creation | both browsers, the create held open: Cancel, release, second try with the same name | no feed added after Cancel, second try added, one folder |
| Repeated folder name | real Mongo, 12 names, among them `A & B`, `C++`, `100%`, `a,b`, `null`, `[x]` and accented text | the repeat is refused with 400 and the lookup finds the folder, 12 of 12 |
| `limit=0` | real Mongo, 205 feeds | 205 returned |
| Refused folder delete | real Mongo, one subscription with its `feed` removed by hand | 500, folder kept. See findings 7 and 8 |
| Gates | 24, one at a time on this lane's server: `optimistic-sources`, `emdash-oracle`, `module-boundary`, `waitlist`, `waitlist-anchor`, `manage-feeds`, `reddit-refresh-notice`, `reddit-manage-state`, `feed-cascade`, `d-passkey`, `a-methods`, `account-prefs`, `folders`, `folders-empty`, `folder-kebab`, `feeds-add`, `subs`, `optimistic-feeds`, `reddit-add-notice`, `empty-states`, `sidebar`, `feed-health`, `account-delete`, and `registration-closed` with registration closed | 24 of 24 pass |
| Feed clean-up message | agent, old and new templates side by side for the three collections | unchanged |
| New tests against the base | the six changed test files run on a checkout of the merge-base | 31 of 36 new tests red, see "Test quality" |
| Test strength | four mutations of the branch, listed in findings 9 and 10, and one control | four not caught, control caught |
| Recommended fixes | `repro/recommended-fixes.patch` in a scratch checkout: typecheck, lint, the unit suites, the repro, the four mutations | all pass, and all four mutations are caught. Its folder change (finding 7) ran against a stand-in only, not a real Mongo |
| A real Japanese or Chinese input method | not available here | **NOT RUN** |
| Firefox | not installed for Playwright | **NOT RUN** |

**Overall:** All 12 items in the issue are fixed on their main path, in real browsers and on a real Mongo. Three things still tell a person something wrong or lose what they typed, and they are small to fix. Fix findings 1 to 3 before merge. The rest is LOW.

## Approach decisions

- **Overlapping reads (finding 2):** the latest read wins, by a counter in a ref. Carried forward from riverbed#38. Precedent: `latestRead` in `src/app/_frontend/ManageFeedsPanel.tsx`.
- **What counts as a failed refresh (findings 3 and 4):** `refreshFeedNow` decides, from the route's own `outcome`. The panel shows one message for each refresh.
- **A refused rename (finding 1):** the field stays open with the typed name, for a refused request and a dropped one alike.
- **Folder delete (findings 7 and 8):** refuse only while a subscription is still in the folder. Account deletion removes subscriptions before folders.

## Confirmed Issues

### 1. A dropped rename in Manage feeds throws away the name that was typed — MEDIUM

- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:107-113`
- **Attribution:** introduced for a dropped request, by `b28832e` (riverbed#45 Report a dropped or broken request in Manage feeds). The repro passes at the merge-base. A refused request already closed the field there.
- **Real-world trigger:** rename a feed while the connection drops, then press Save.

**Evidence**

```tsx
    const ok = await renameSubscription(subId, title).catch(() => false)
    if (!ok) setError('Rename did not save. Try again.')
    setRenamingId(null)
```

**Failure mode:** the field closes. Pressing Rename again fills it with the old title, so "Try again" means typing the name again. Seen in Chromium and WebKit. Before the branch the rejection skipped `setRenamingId(null)`, so the field and the text stayed, with no message.

**Recommended fix**

```diff
-    if (!ok) setError('Rename did not save. Try again.')
+    if (!ok) {
+      setError('Rename did not save. Try again.')
+      return
+    }
     setRenamingId(null)
-    if (ok) await reload()
+    await reload()
```

**Remediation brief**

- **Design intent:** `renamingId` names the row whose field is open, and `renameDraft` holds its text. The Rename button seeds the draft from the current title, so closing the field loses the text.
- **Full surface:** `src/app/_frontend/ManageFeedsPanel.tsx:107-113`, and the rename row of "says so when %s is %s, and can be tried again" in `src/app/_frontend/ManageFeedsPanel.test.tsx`. That test looks for the Refresh button, which an open field replaces, so it must assert the field and close it first. The patch has this.
- **Must preserve:** the message, the reload after a rename that worked, and the field closing after a rename that worked. Pinned by `ManageFeedsPanel.test.tsx` and `scripts/gate-manage-feeds.mjs`.
- **Do not touch:** the sidebar's rename in `reader.tsx`. It is optimistic, and PR #27 owns the file.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-45/repro/vitest.config.mjs -t "finding 1"`

### 2. A late reply can put a removed passkey back in the list — MEDIUM

- **Location:** `src/app/_frontend/AccountPanel.tsx:164-169`
- **Attribution:** pre-existing, untouched. The repro also fails at the merge-base. `bb49423` (riverbed#45 Report a passkey change on its own result) rewrote this function, and its comment at line 230 says a removed passkey cannot stay on screen.
- **Real-world trigger:** on a slow connection, remove one passkey and then another at once, and the first list reload answers last. This needs replies out of order, so it is rare. It is MEDIUM and not LOW only because it is a wrong statement about sign-in credentials.

**Evidence**

```tsx
    const res = await authClient.passkey.listUserPasskeys().catch(() => null)
    const failed = !res || Boolean(res.error)
    setPasskeyListFailed(failed)
    if (!failed) setPasskeys(res.data ?? [])
```

**Failure mode:** the server holds no passkeys. The panel lists one, beside "Passkey removed." It stays until the page is loaded again. Proved in jsdom with held replies. No sign-in access changes.

**Recommended fix**

```diff
+  const latestPasskeyRead = useRef(0)
   const refreshPasskeys = async () => {
+    const read = ++latestPasskeyRead.current
     const res = await authClient.passkey.listUserPasskeys().catch(() => null)
+    if (read !== latestPasskeyRead.current) return
     const failed = !res || Boolean(res.error)
```

**Remediation brief**

- **Design intent:** four callers start a list read (load, add, remove, Try again). Only the newest one may write the list or the failure line. The counter goes above the function's comment, so the comment stays with the function.
- **Full surface:** `src/app/_frontend/AccountPanel.tsx:164-169`, and `useRef` in the React import on line 1.
- **Must preserve:** `refreshPasskeys` never rejects, a failed newest read keeps the list on screen, and the removed row leaves at once. Pinned by "changing a passkey" in `src/app/_frontend/AccountPanel.test.tsx` and by `scripts/gate-d-passkey.mjs`.
- **Do not touch:** the order of `setNotice` and `refreshPasskeys` in `enroll` and `removePasskey`. It is what item 11 of the issue asks for.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-45/repro/vitest.config.mjs -t "finding 2"`. Move the case into `AccountPanel.test.tsx`.

### 3. A refresh that could not reach the feed says nothing — MEDIUM

- **Location:** `src/lib/feedManageActions.ts:65`
- **Attribution:** pre-existing, untouched. The merge-base has the same return. It is outside the issue's list, and it is the third way for the same button to fail in silence, beside items 4 and 5.
- **Real-world trigger:** press Refresh in Manage feeds on a feed whose site is down or gone.

**Evidence**

```ts
  return { ok: Boolean(json?.ok), newItems: json?.newItems }
```

The route, `src/app/app-feeds.$id.refresh.ts:81-87`, answers 200 with `ok: true, outcome: 'failed'` when the fetch fails.

**Failure mode:** "Refreshing…" ends and no message appears, so it looks as if there was nothing new. Seen in Chromium and WebKit on the real server with a feed that does not resolve. Pressing again says "You just refreshed this feed." The reader already warns when its own refresh fails (`src/app/_frontend/kickWarning.ts`), so the silence is not a product choice.

**Recommended fix**

```diff
-  return { ok: Boolean(json?.ok), newItems: json?.newItems }
+  return { ok: Boolean(json?.ok) && json.outcome !== 'failed', newItems: json?.newItems }
```

**Remediation brief**

- **Design intent:** the route's `outcome` is `ok`, `failed`, `all-throttled`, or the Reddit value from `REDDIT_NON_FETCH_OUTCOME`. Only `failed` is a failure. A throttled refresh means the feed was fetched moments ago, and it stays silent.
- **Full surface:** `src/lib/feedManageActions.ts:65`. `ManageFeedsPanel.tsx` is its only caller. Add a row to the failure table in `ManageFeedsPanel.test.tsx` that answers `{ ok: true, outcome: 'failed' }`.
- **Must preserve:** no message for a Reddit feed beyond its schedule notice, and none for `all-throttled`. Pinned for Reddit by `scripts/gate-reddit-refresh-notice.mjs`.
- **Do not touch:** the route. `ok: true` there is documented, and other code reads it.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-45/repro/vitest.config.mjs -t "finding 3"`

### 4. A failed refresh of a Reddit feed shows two messages that disagree — LOW

- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:142`
- **Attribution:** pre-existing, exposed. The line is on the merge-base. `b28832e` lets a dropped request or a 502 page reach it, where both used to stop at the rejection.
- **Real-world trigger:** press Refresh on a Reddit feed while the server is down.

**Evidence**

```tsx
    if (url && isRedditUrl(url)) setRefreshNotice(REFRESH_REDDIT_NOTICE)
```

**Failure mode:** "Refresh did not complete." appears with "Reddit feeds update once a day on a set schedule. There is nothing new to fetch right now." Seen in Chromium and WebKit.

**Recommended fix**

```diff
-    if (url && isRedditUrl(url)) setRefreshNotice(REFRESH_REDDIT_NOTICE)
+    if (result.ok && url && isRedditUrl(url)) setRefreshNotice(REFRESH_REDDIT_NOTICE)
```

**Remediation brief**

- **Design intent:** the notice explains a refresh that worked and fetched nothing on purpose.
- **Full surface:** `src/app/_frontend/ManageFeedsPanel.tsx:142`.
- **Must preserve:** the notice after a Reddit refresh that answers `ok: true`. Pinned by `scripts/gate-reddit-refresh-notice.mjs`.
- **Do not touch:** the lookup of `url` before `reload()`. Its comment gives the reason.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-45/repro/vitest.config.mjs -t "finding 4"`

### 5. After an Account retry, "No passkeys yet." shows until the list arrives — LOW

- **Location:** `src/app/_frontend/AccountPanel.tsx:451`
- **Attribution:** introduced, by `5b6fbf8` (riverbed#45 Show an error when the Account page cannot load), which added the retry. The first load hides everything until the list has answered.
- **Real-world trigger:** the account request fails once, then Try again works, for a person who has passkeys. It corrects itself when the list arrives.

**Evidence**

```tsx
        {passkeys.length === 0 && !passkeyListFailed && <p className="text-sm text-muted-foreground">No passkeys yet.</p>}
```

**Failure mode:** `loaded` is already true on a retry, so the sections render as soon as the account is set, while `passkeys` is still its starting `[]`.

**Recommended fix:** start `passkeys` as `null`, meaning not read yet, and read it with `passkeys?.length === 0`, `passkeys?.map` and `list?.filter(...) ?? null`. The full diff is in `repro/recommended-fixes.patch`.

**Remediation brief**

- **Design intent:** "none" is a statement about the server, so only a read that worked may say it.
- **Full surface:** `src/app/_frontend/AccountPanel.tsx:144` (state), `:231` (filter), `:451` and `:452` (render).
- **Must preserve:** "No passkeys yet." after a read that worked and found none, and its absence after a failed first read. The second is pinned by `AccountPanel.test.tsx`.
- **Do not touch:** `if (!loaded) return null`. It keeps a signed-out visitor from seeing the page.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-45/repro/vitest.config.mjs -t "finding 5"`

### 6. Importing an OPML file drops the feed that is still being added — LOW

- **Location:** `src/app/_frontend/AddFeedDialog.tsx:177` and `:413`
- **Attribution:** introduced, by `1f0ce23` (riverbed#45 Add no feed after Cancel in the Add feed dialog). The repro passes at the merge-base.
- **Real-world trigger:** press Subscribe with a new folder, then switch tabs, choose a file and press Import before the folder request answers. That takes a slow server.

**Evidence**

```tsx
      if (!live.current) return
```

**Failure mode:** Import closes the dialog, and the code reads that as Cancel. The feed is not added and nothing says so.

**Recommended fix**

```diff
-disabled={!opmlText} onClick={startOpmlImport}
+disabled={!opmlText || adding} onClick={startOpmlImport}
```

**Remediation brief**

- **Design intent:** `live` is false once the dialog closes, whatever closed it. Import is the one closing action that is not a cancel, so it waits for the add.
- **Full surface:** `src/app/_frontend/AddFeedDialog.tsx:413`.
- **Must preserve:** no feed added after Cancel, Escape or a click outside, also during the closing animation. Pinned by "adds nothing after Cancel" in `AddFeedDialog.test.tsx`.
- **Do not touch:** the `live` effect. A strict-mode remount sets it again.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-45/repro/vitest.config.mjs -t "finding 6"`

### 7. A folder delete is refused when a feed in it is being unsubscribed — LOW

- **Location:** `src/hooks/folderCascade.ts:12-25`
- **Attribution:** introduced, by `7f55941` (riverbed#45 Keep a folder when a feed could not be moved out of it). The hook ignored `errors` before.
- **Real-world trigger:** unsubscribe a feed and delete its folder at the same moment, in one tab or two. The refusal is safe, and a second delete works.

**Evidence**

```ts
  const { errors } = await op
  if (errors.length > 0) {
```

**Failure mode:** the bulk update reads the subscription, the unsubscribe removes it, and its update then fails. Nothing is left in the folder, yet the delete answers 500 and the reader says "Delete did not complete. Try again." With overlap forced (60 feeds, 6 unsubscribes sent with the delete), 6 of 12 deletes were refused, and all 6 worked on a second try. That is the rate under forced overlap, not in normal use.

**Recommended fix:** when the update reports errors, read which subscriptions are still in the folder, and pass on only the errors of those. The diff is in `repro/recommended-fixes.patch`, under `src/hooks/folderCascade.ts`.

**Remediation brief**

- **Design intent:** the hook exists so that no subscription is left pointing at a missing folder. A subscription that is gone cannot do that. There is no transaction, so the hook has to look at the rows that remain.
- **Full surface:** `src/hooks/folderCascade.ts:12-25`, and `src/hooks/folderCascade.test.ts`, whose stand-in needs a `find` and an `id` on its error.
- **Must preserve:** the refusal while a row is still in the folder. If the second read itself rejects, the rejection must reach the caller, which also refuses the delete. Pinned by `folderCascade.test.ts`, `scripts/gate-folders.mjs` and `scripts/gate-folder-kebab.mjs`.
- **Do not touch:** `feedCascade.ts`. It deletes rows, and its order is argued in its header.
- **Proof:** with this lane's server up, `node docs/reviews/riverbed-45/repro/folder-delete-race.mjs`. It exits 1 now and must exit 0 after. The fix has not been run against a real Mongo yet, so this run is required.

### 8. One subscription that cannot be updated now blocks account deletion — LOW

- **Location:** `src/lib/accountDelete.ts:57-65`
- **Attribution:** introduced, by `7f55941`. Before it, the folder went and the later subscriptions delete removed the bad row.
- **Real-world trigger:** none known. It needs a subscription that fails validation, such as one with no `feed`, and no code here writes one. LOW, capped. Upgrade it if production has such a row: `db.subscriptions.countDocuments({ $or: [{ feed: null }, { user: null }] })`.

**Evidence**

```ts
  'folders',
  'item-states',
  'opml-imports',
  'saves',
  'subscriptions',
```

**Failure mode:** `cascadeDelete` removes folders first and throws on any error, so each retry stops at the same place, after API tokens and capture templates are gone. The folder step was run on a real Mongo with a row broken by hand: it reported the error and the folder stayed. The throw that follows was read, not run.

**Recommended fix:** list `'subscriptions'` before `'folders'`. The diff is in `repro/recommended-fixes.patch`.

**Remediation brief**

- **Design intent:** owned collections first, the users row second, the sign-in identity last. The order inside the owned collections was free until the folder hook could refuse. A subscription that is already gone needs no move.
- **Full surface:** `src/lib/accountDelete.ts:57-65`, and an order assertion in `src/lib/accountDelete.test.ts`.
- **Must preserve:** every collection in the list deleted once, `users` last, `overrideAccess: false` in the loop. Pinned by `accountDelete.test.ts` and `scripts/gate-account-delete.mjs`.
- **Do not touch:** the `errors.length` checks in `cascadeDelete`. They stop a half-finished deletion from reporting success.
- **Proof:** apply the test change alone, and `pnpm exec vitest run src/lib/accountDelete.test.ts` fails on the order. It passes with the reorder.

### 9. The new folder lookup has no test in which it fails — LOW

- **Location:** `src/lib/addFeedActions.ts:120-138`
- **Attribution:** introduced, by `1f0ce23`. The rule is `test-every-fallback-path`.
- **Real-world trigger:** none today, because the code is right. A later edit could hide the server's reason for a refused folder, and no unit test would fail.

**Evidence**

```ts
    const saved = await savedFolderId(trimmed)
    if (saved) return { ok: true, id: saved }
    return { ok: false, error: `Could not create that folder. ${await serverReason(res)}`.trim() }
```

**Failure mode:** two mutations stay green: an empty error in place of the server's reason, and a dropped lookup that rejects. In the second, the dialog would say the server could not be reached, when it had answered with a reason.

**Recommended fix:** one table in `src/lib/addFeedActions.test.ts`. Refuse the create with a reason, make the lookup find nothing, be refused, answer with a page and be dropped, and expect the server's reason each time. It is in `repro/recommended-fixes.patch`, and it catches both mutations.

**Remediation brief**

- **Design intent:** the lookup is a second chance. When it does not help, the first refusal is what the person sees.
- **Full surface:** `src/lib/addFeedActions.test.ts`.
- **Must preserve:** the file's module mocks. `findOrCreateFolder` uses neither.
- **Do not touch:** `savedFolderId`. It is correct.
- **Proof:** `pnpm exec vitest run src/lib/addFeedActions.test.ts` after the table is added, then drop the first `.catch(() => null)` in `savedFolderId` and see it fail.

### 10. Two tests claim more than they check — LOW

- **Location:** `src/components/MarketingBlocks.test.tsx:52-54`, `src/app/_frontend/ManageFeedsPanel.test.tsx` ("clears an old error when %s works")
- **Attribution:** introduced. `917506a` (riverbed#45 Send an email typed before the page was ready) replaced the click with a submit event. `a1bc67e` (riverbed#45 Clear an old message when the next Manage feeds action starts) covers the error and not the notice.
- **Real-world trigger:** none today. Both are gaps for a later edit.

**Evidence**

```tsx
  await act(async () => fireEvent.submit(field.form!))
```

**Failure mode:** with the Join button changed to `type="button"`, "sends an email typed before hydration on the first press" still passes. With `setRefreshNotice(null)` taken out of `clearMessages`, all 25 Manage feeds tests still pass.

**Recommended fix:** click Join in the two cases with an email, and keep the submit event for the empty field. In the "came too soon" test, run a move that works and expect no message. Both are in `repro/recommended-fixes.patch`, and both mutations are then caught.

**Remediation brief**

- **Design intent:** `required` stops a click on an empty field, so only that case needs the event.
- **Full surface:** the two test files above.
- **Must preserve:** the empty-field case and its message.
- **Do not touch:** the production code of either screen for this finding.
- **Proof:** `pnpm exec vitest run src/components/MarketingBlocks.test.tsx src/app/_frontend/ManageFeedsPanel.test.tsx`, with each mutation above in turn.

### 11. A comment in the folder hook gives the wrong reason for `overrideAccess` — LOW

- **Location:** `src/hooks/folderCascade.ts:5-10`
- **Attribution:** pre-existing, untouched.
- **Real-world trigger:** none. It is a comment.

**Evidence:** the comment argues from who owns the folder. The `where` clause below it is the real reason: the update can only clear a pointer to the folder that is being deleted.

**Failure mode:** a maintainer could build on the wrong reason.

**Recommended fix:** say only what the `where` clause does, and that this is why `overrideAccess` is safe here.

**Remediation brief**

- **Design intent:** clearing every pointer to a deleted folder is right, so `overrideAccess` stays.
- **Full surface:** `src/hooks/folderCascade.ts:5-10`.
- **Must preserve:** the behaviour. This is a comment change.
- **Do not touch:** any collection or access file.
- **Proof:** read the comment against the `where` clause below it. There is no test for a comment.

### 12. Comment hygiene — LOW

- `src/hooks/refuseOnError.ts:21-23`: "because an admin who reads "nothing was deleted" and moves on is exactly who a shorter message would mislead" → say that the text is for the server's log, because a 500 `APIError` is not public and the response says only "Something went wrong."
- `src/hooks/folderCascade.ts:23`, in the message: "Feeds moved out before this step stay at the top level." → "Feeds that could be moved are now at the top level." The hook has one step.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- The folder lookup could return another person's folder to an admin: folder reads are limited to the owner, admins included (`src/access/roles.ts`).
- Undo of a folder delete could find the folder that was just deleted: Undo is offered only after the delete has answered.
- Undo now moves feeds into a new folder with the same name, where it used to say it could not restore: better than before, and no data is lost.
- The `live` ref in a strict-mode remount: the effect sets it again.
- `limit=0` could be capped by the server: 205 of 205 came back.
- The sidebar's four name fields still submit on an input method's Enter (`src/app/_frontend/reader/ReaderSidebar.tsx:473`, `:525`, `:654`, `:682`): real, but PR #27 changes that file, so the issue puts it out of scope. Follow-up.
- The `void loadAccount()` in an effect: it has its reason on the same line, as the repo asks.

## Minor / nits

- A dropped refresh can show two alerts, because the reload after it fails too. Both are true.
- "You just refreshed this feed." also follows a refresh that failed, and a limiter that could not write.
- Refreshing feed A and then feed B makes B's button ready again when A finishes. Pre-existing.
- Try again on the Account page removes the button that had focus. The Manage feeds retry does the same.
- `removePasskey` does not clear the last notice first, as `enroll` does. Pre-existing.
- A person signed in only through the admin password form has no passkey session, so Account always shows "Could not load your latest passkeys." It used to say "No passkeys yet."
- After Cancel, the new folder is not in the sidebar until the next reload.
- The Add feed folder list still stops at 200 (`src/app/_frontend/readerServerAdapter.ts:330`). The issue names Manage feeds only. Follow-up.
- No test pins the whole feed clean-up message, only "could not be removed".

## Test quality

Tests added: 36. Red against the merge-base: 31. Green there: 5, and all five guard behaviour the fixes could have broken: the signed-out redirect, a passkey whose removal is refused or dropped, the login buttons with an empty field, and the waitlist with an empty field. Keep them. Removal tests: 0. Tautologies: 0. Two tests to strengthen (finding 10) and one table to add (finding 9). The stand-in tests say what they cannot observe, as the repo rule asks.

## Before opening the PR

PR #46 is already open, so read this as "before merge".

- **CI readiness:** typecheck, lint, the unit suite, the build and 24 gates pass locally.
- **Commit hygiene:** commit this doc and `repro/`. After the fixes land, the cases in `panels.repro.test.tsx` belong in the suites named in each brief.
- **Likely reviewer asks:** a run of `repro/folder-delete-race.mjs` after finding 7 is fixed. The PR description says rename "also report[s] a dropped request", and should say that the typed name stays once finding 1 is fixed.

## Verdict

**Not ready to merge yet.** Fix findings 1, 2 and 3 first. Each is a few lines, and the tested diffs are in `repro/recommended-fixes.patch`. Findings 4 to 12 are LOW and do not block. Findings 4 to 6 and 8 to 10 are in the same patch, so they are cheap to take now. Finding 7 can wait for a follow-up if its race run is not wanted in this PR.

## Remediation: 2026-12-28

All 12 findings are fixed, one commit each. LOW fixes were approved for this branch. Rows 4 to 12 were written after the fixes, from the commits and the fixer's report, and the re-check runs their tests.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `f14d897` a rename that did not save threw away the typed name | red to green: `ManageFeedsPanel.test.tsx`, "keeps the typed name in the field when a rename is %s, and closes it once saved", dropped and refused | 0 | proved by execution |
| 2 (MEDIUM) | `f8eb6e0` a late reply could put a removed passkey back in the list | red to green: `AccountPanel.test.tsx`, "does not bring a removed passkey back when an earlier reload answers last" | 0 | proved by execution |
| 3 (MEDIUM) | `8c27aaa` a refresh that could not reach the feed said nothing | red to green: `ManageFeedsPanel.test.tsx`, the "unable to fetch the feed" row | 0 | proved by execution |
| 4 (LOW) | `1b48a1f` a failed refresh of a Reddit feed showed two messages that disagree | `ManageFeedsPanel.test.tsx`, "says only that the refresh failed when the feed is on Reddit" | 0 | for the re-check |
| 5 (LOW) | `9b6320a` Account said "No passkeys yet." before it had read them | `AccountPanel.test.tsx`, "with no word on passkeys until they are read" | 0 | for the re-check |
| 6 (LOW) | `79ffd2d` importing an OPML file dropped the feed still being added | `AddFeedDialog.test.tsx`, "still adds the feed when Import is pressed while its folder is being made" | 0 | for the re-check |
| 7 (LOW) | `818bfdb` a folder delete was refused when a feed in it was being unsubscribed | `folderCascade.test.ts`, 3 cases, and `repro/folder-delete-race.mjs` on a real Mongo: 8 of 12 deletes refused before, 0 of 12 after | 2 | race proved by execution |
| 8 (LOW) | `8929ea4` one subscription that could not be updated blocked account deletion | `accountDelete.test.ts`, "removes subscriptions before folders". A whole deletion with a broken subscription was not run | 0 | for the re-check |
| 9 (LOW) | `ff5edbc` the folder lookup had no test in which it fails | `addFeedActions.test.ts`, "findOrCreateFolder, when the create is refused". Two mutations now fail | 0 | proved by mutation |
| 10 (LOW) | `320a194` two tests claimed more than they checked | `MarketingBlocks.test.tsx` and `ManageFeedsPanel.test.tsx`. Both mutations now fail | 1 | proved by mutation |
| 11 (LOW) | `6e10d5c` the folder hook's comment gave the wrong reason for `overrideAccess` | comment only | 1, replaced | read |
| 12 (LOW) | `9c824e4` comment hygiene in the cascade hooks | one comment and one log message | 1, replaced | read |

Checked at `9c824e4`: `pnpm typecheck`, `pnpm lint` and `pnpm exec vitest run` (133 files, 1812 tests) passed. So did nine gates on this lane's server, one at a time: `manage-feeds`, `reddit-refresh-notice`, `d-passkey`, `account-prefs`, `folders`, `folder-kebab`, `feeds-add`, `account-delete` and `waitlist`. The static gates `optimistic-sources`, `emdash-oracle`, `module-boundary` and `video-shared-fixture` passed too.
