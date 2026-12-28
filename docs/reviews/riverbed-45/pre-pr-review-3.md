# Pre-PR review: riverbed#45 small UI bugs (adversarial)

**Branch:** `riverbed-45-small-ui-bugs` vs `origin/main` (merge-base `38903d7a5d00eec1fbfa89a1355bc140e0ccbecf`)
**Reviewed at:** HEAD `09d29d83b95dbe5117e41f7799527e3f2ee67f48` (riverbed#45 pre-PR review 2), no uncommitted changes, 27 files total, +2005 / −126
**Reviewed against:** issue riverbed#45, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-28
**Reviewer:** Opus 5.6 (effort level not visible to the reviewer), adversarial pass

## What was verified and how

The app ran from this worktree on its own database and Mailpit, with the analytics address pointed at a discard port. "Live" below means a real browser against that app.

| Check | Method | Result |
| --- | --- | --- |
| Setup: unit suite, typecheck, lint | `vitest run`, `tsc --noEmit`, `eslint .` on the branch head | all pass: 133 test files, 1812 tests, and no type or lint finding |
| Setup: gates for these screens | `gate-waitlist`, `gate-d-passkey`, `gate-manage-feeds`, `gate-folders`, `gate-feeds-add`, `gate-feed-cascade`, `gate-account-prefs`, `gate-account-delete`, `gate-reddit-refresh-notice` | all pass, 424 assertions, 0 failures |
| Setup: `gate-registration-closed` | started, and stopped at its own guard | not run: it needs a server started with registration closed, and this one was open |
| Attack 1: type an email and press Enter before the scripts arrive | live, Chromium and WebKit | **broke**, finding 1 |
| Attack 2: type early, press late, on the waitlist and on login | live, Chromium and WebKit | held |
| Attack 3: press Remove twice on a passkey | live | **broke**, finding 2 |
| Attack 4: wait the minute the "too soon" notice asks for, then refresh again | live, 5 feeds | **broke**, finding 3 |
| Attack 5: move a feed twice, and the first request drops late | live | **broke**, finding 4 |
| Attack 6: press Unsubscribe twice | live | **broke**, finding 5 |
| Attack 7: start a second rename while the first one saves | live | **broke**, finding 6 |
| Attack 8: Cancel while the folder is being made, then add again with the same name | live | held |
| Attack 9: the folder is made but its answer is lost, then press Subscribe again | live | held |
| Attack 10: 263 feeds and 233 folders, then delete a folder that holds 260 feeds | live | held |
| Attack 11: delete a folder while 40 of its feeds are being unsubscribed | live | held |
| Attack 12: delete a folder when one feed cannot be moved out | live | held |

**Overall:** One item of the issue has a gap: in item 1, an email that is both typed and submitted before the page is ready is still thrown away. Items 1, 2, 5, 7, 8 and 12 were attacked in a live browser. The others rest on the branch's unit tests and the gates. Four of the other five breaks come from pressing twice or from two actions that overlap, and the fifth is a notice that names too short a wait. Fix findings 1 and 2 before the merge.

All six findings share one repro script. It needs this worktree's Mailpit (`pnpm mail:up`) and its dev server. Start the server with this worktree's own database, which `pnpm lane` prints, and with `ALLOW_LOOPBACK_FETCH=1`, `REGISTRATION_OPEN=true` and a discard address in `VITE_OPENPANEL_API_URL`. A case exits 1 while its break is there and 0 when it is fixed.

## Confirmed Issues

### 1. An email submitted before the page is ready is thrown away — MEDIUM

- **Location:** `src/components/MarketingBlocks.tsx:291-319`
- **Attribution:** pre-existing, untouched. `git show 38903d7:src/components/MarketingBlocks.tsx` has the same `<form onSubmit=…>` with no `action`, and the same enabled button. The branch fixed the half where the press comes after the page is ready (`917506a`, riverbed#45 Send an email typed before the page was ready).
- **Real-world trigger:** a visitor on a slow connection types an email in the waitlist form and presses Enter or the button before the scripts have loaded. How often this happens was not measured.

**Evidence:**

```tsx
<form onSubmit={asVoidHandler(submit)} className="relative mx-auto …">
  …
  <button type="submit" data-testid="waitlist-submit" disabled={status === 'submitting'}
```

**Failure mode:** with no handler attached yet, the browser submits the form itself. The page reloads at `/?`, the field is empty, no request reaches the waitlist route, and no message appears. Executed in Chromium and WebKit: `{"kept":"","posts":[],"url":"…/?"}`. Item 1 of the issue says "An email typed before the page is ready is cleared when the visitor presses the button, and nothing is sent. They have to type it again." This is that result.

**Recommended fix:** keep the button disabled until the form is live. A disabled submit button also stops Enter from submitting the form.

```diff
   const emailField = useEarlyText(setEmail)
+  const [ready, setReady] = useState(false)
+  useEffect(() => setReady(true), [])
   const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'already' | 'error'>('idle')
```

```diff
-        disabled={status === 'submitting'}
+        disabled={!ready || status === 'submitting'}
```

Checked: a form with a disabled submit button did not navigate on Enter or on a click, and kept its text, in Chromium and WebKit. The three tests in `MarketingBlocks.test.tsx` pass with this diff. The diff itself was not run in a live page.

**Remediation brief**
- **Design intent:** marketing pages are server rendered, so the form is on screen before React owns it. `useEarlyText` copies text typed in that gap into state once React takes over. The form has no server-side fallback, so a native submit can only lose the email.
- **Full surface:** `src/components/MarketingBlocks.tsx:204` (state) and `:318` (the button). The login page needs no change: its buttons are `type="button"` outside any form, so an early press does nothing and the text stays (`src/app/_frontend/login.tsx:104-133`).
- **Must preserve:** the first press after the page is ready sends an early email, an empty field still gets "Enter your email to join.", and a second press while sending does nothing. `src/components/MarketingBlocks.test.tsx` and `scripts/gate-waitlist.mjs` pin these. The button is dimmed until the page is ready, by its existing `disabled:opacity-60`. That is a visible change and is intended. With scripts turned off the button stays disabled, and the form did not work there before either.
- **Do not touch:** `src/hooks/use-early-text.ts`. It held in both browsers.
- **If the fix fails:** when the scripts never load, the button stays disabled and the email stays in the field. Nothing is lost.
- **Proof:** `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-45/repro/live-breaks.mjs early-press`. Add a unit test that reads the server-rendered markup and expects the button to be disabled, then enabled after hydration.

### 2. Pressing Remove twice reports a removed passkey as not removed — MEDIUM

- **Location:** `src/app/_frontend/AccountPanel.tsx:227-241`
- **Attribution:** pre-existing, untouched. `removePasskey` at the merge-base sends a second request in the same way and ends on the same message.
- **Real-world trigger:** a double click on Remove, on a connection where the first answer takes longer than the gap between the clicks. The repro uses clicks 120 ms apart and a 300 ms delay. This would be LOW on its effect alone. It is MEDIUM because it is about a sign-in credential, and findings that touch auth on a real path are never LOW.

**Evidence:**

```tsx
const res = await authClient.passkey.deletePasskey({ id })
if (res?.error) setNotice(failed)
```

**Failure mode:** the first request answers 200 and the second answers 404, because the passkey is gone. The second answer writes last, so the page says "Removal did not complete. Try again." while the list shows no passkey to remove. Executed: `{"answers":[200,404],"saysFailed":1,"stillListed":0}`. Item 11 of the issue is about a removed passkey that is reported as failed.

**Recommended fix:** ignore a second press while the first request for that passkey is open.

```diff
+  const removing = useRef(new Set<string>())
   const removePasskey = async (id: string) => {
+    if (removing.current.has(id)) return
+    removing.current.add(id)
     const failed = 'Removal did not complete. Try again.'
     try {
-      const res = await authClient.passkey.deletePasskey({ id })
+      const res = await authClient.passkey.deletePasskey({ id }).finally(() => removing.current.delete(id))
```

Checked on a scratch copy: a test that presses twice goes from red to green, and every existing test in `AccountPanel.test.tsx` passes.

**Remediation brief**
- **Design intent:** a passkey change is judged on its own answer, and the list reload reports its own failure. A removed passkey leaves the list at once, so its button is gone as soon as the first answer lands. Only the time before that answer is open to a second press.
- **Full surface:** `src/app/_frontend/AccountPanel.tsx:227-241`, and its one caller, the button at `:458`. `useRef` is already imported.
- **Must preserve:** two different passkeys can be removed at the same time, so the guard is per passkey ("does not bring a removed passkey back when an earlier reload answers last"). A removal that failed can be tried again, so the guard is released on every outcome, a dropped request included.
- **Do not touch:** `refreshPasskeys` and its read counter.
- **Proof:** `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-45/repro/live-breaks.mjs passkey-twice`

### 3. "Try again in a minute" can be wrong after a minute — LOW

- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:130`
- **Attribution:** introduced by `64b6181` (riverbed#45 Say when a refresh came too soon), which added the sentence. The limiter's timing was there before.
- **Real-world trigger:** refresh a feed, refresh it again, read the notice, wait one minute as it asks, and refresh again.

**Evidence:**

```tsx
if (result.refreshDenied) setRefreshNotice('You just refreshed this feed. Try again in a minute.')
```

**Failure mode:** the limiter row expires after 60 seconds, but it blocks until Mongo removes it, and Mongo's cleanup runs once a minute. `claimOnce` in `src/lib/ttlWindow.ts` does not read `expiresAt`. So the wait can be close to two minutes. Executed: 5 of 5 feeds were still refused about 62 seconds after the refresh that took the allowance, with the same notice again. Four of those five first refreshes were checked for a message and had shown "Refresh did not complete.", so "You just refreshed this feed" also reads oddly there.

**Recommended fix:** say something that is true for the whole wait.

```diff
-    if (result.refreshDenied) setRefreshNotice('You just refreshed this feed. Try again in a minute.')
+    if (result.refreshDenied) setRefreshNotice('This feed was checked a moment ago. Try again in a few minutes.')
```

**Remediation brief**
- **Design intent:** one manual refresh per person and feed in about a minute, kept in a Mongo collection whose rows expire on their own. A refusal is a notice and not an error.
- **Full surface:** the sentence at `src/app/_frontend/ManageFeedsPanel.tsx:130`, the comment at `:370-372` that says "less than a minute ago", and the assertion at `src/app/_frontend/ManageFeedsPanel.test.tsx:246`. That test fails until its text is changed with the sentence.
- **Must preserve:** the notice stays `role="status"`, and the next action clears it. The test at `ManageFeedsPanel.test.tsx:242-254` pins both.
- **Do not touch:** `claimOnce`. The scheduled poll's per-feed claim uses it too, and a claim that lasts a little longer does no harm there.
- **Proof:** `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-45/repro/live-breaks.mjs refresh-window` (about 75 seconds). It checks that the notice no longer promises a minute.

### 4. An older move that fails late says a saved move did not save — LOW

- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:118-123`
- **Attribution:** introduced for a dropped request, by `b28832e` (riverbed#45 Report a dropped or broken request in Manage feeds). At the merge-base a dropped move said nothing. A refused one that answered late already gave the same wrong message.
- **Real-world trigger:** pick a folder on a poor connection. The picker goes back to the old folder while the request is open, so the person picks it again. The second request saves, and then the first one times out.

**Evidence:**

```tsx
const ok = await moveSubscriptionFolder(subId, folderId).catch(() => false)
if (!ok) setError('Move did not save. Try again.')
```

**Failure mode:** the feed is in the chosen folder and the panel shows "Move did not save. Try again." Executed: `{"moved":1,"alerts":["Move did not save. Try again."]}`.

**Recommended fix:** only the latest move of a feed may report a failure.

```diff
+  const latestMove = useRef(new Map<string, number>())
   const move = async (subId: string, folderId: string | null) => {
     clearMessages()
+    const nth = (latestMove.current.get(subId) ?? 0) + 1
+    latestMove.current.set(subId, nth)
     const ok = await moveSubscriptionFolder(subId, folderId).catch(() => false)
-    if (!ok) setError('Move did not save. Try again.')
+    if (!ok && latestMove.current.get(subId) === nth) setError('Move did not save. Try again.')
     if (ok) await reload()
   }
```

Checked on a scratch copy: a test of this order goes from red to green, and the existing move tests pass.

**Remediation brief**
- **Design intent:** the panel shows one message, about the last thing the person did. Overlapping reads already work this way through `latestRead` at `:52`.
- **Full surface:** `src/app/_frontend/ManageFeedsPanel.tsx:118-123`, and its one caller at `:249-252`.
- **Must preserve:** a single refused or dropped move still shows the error, and a move of one feed does not silence the failure of another. The `it.each` cases for `move` in `ManageFeedsPanel.test.tsx` pin the first. The dropped behaviour is intended: an older failed move says nothing, because the newer one reports its own result.
- **Do not touch:** `moveSubscriptionFolder` in `src/lib/feedManageActions.ts`. The reader's folder Undo needs its rejection.
- **Proof:** `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-45/repro/live-breaks.mjs late-move`

### 5. Pressing Unsubscribe twice says it did not complete when it did — LOW

- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:149-154`
- **Attribution:** pre-existing, untouched. `unsubscribe` at the merge-base has the same path and the same message.
- **Real-world trigger:** a double click on Unsubscribe. The row stays on screen until the delete and the reload after it have both answered, so the second press has that whole time to land.

**Evidence:**

```tsx
const ok = await unsubscribeFeed(id).catch(() => false)
if (ok) await reload()
else setError('Unsubscribe did not complete. Try again.')
```

**Failure mode:** the second request is refused with 403 because the subscription is gone. The feed leaves the list and the panel says "Unsubscribe did not complete. Try again." Executed: `{"rows":0,"alerts":["Unsubscribe did not complete. Try again."]}`.

**Recommended fix:** ignore a second press for a subscription that is being removed or has been removed.

```diff
+  const leaving = useRef(new Set<string>())
   const unsubscribe = async (id: string) => {
+    if (leaving.current.has(id)) return
+    leaving.current.add(id)
     clearMessages()
     const ok = await unsubscribeFeed(id).catch(() => false)
     if (ok) await reload()
-    else setError('Unsubscribe did not complete. Try again.')
+    else {
+      leaving.current.delete(id)
+      setError('Unsubscribe did not complete. Try again.')
+    }
   }
```

Checked on a scratch copy: a test that presses twice goes from red to green, and the existing unsubscribe tests pass.

**Remediation brief**
- **Design intent:** a subscription that was removed never comes back under the same id, so its guard is released only on failure. That covers the reload as well as the delete.
- **Full surface:** `src/app/_frontend/ManageFeedsPanel.tsx:149-154`, and its one caller at `:287`.
- **Must preserve:** a refused or dropped unsubscribe shows the error and can be tried again. The `it.each` cases for `unsubscribe` in `ManageFeedsPanel.test.tsx` pin the message.
- **Do not touch:** the reader's own unsubscribe in `src/app/_frontend/reader.tsx`. The issue puts that file out of scope.
- **Proof:** `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-45/repro/live-breaks.mjs unsubscribe-twice`

### 6. A rename that finishes closes the next rename and drops its text — LOW

- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:114`
- **Attribution:** pre-existing, untouched. The merge-base calls `setRenamingId(null)` after every rename, whichever editor is open by then.
- **Real-world trigger:** rename several feeds in a row on a slow connection: press Enter on one, press Rename on the next, and start typing before the first has saved. The repro uses a 1.2 second save.

**Evidence:**

```tsx
setRenamingId(null)
await reload()
```

**Failure mode:** the second editor closes in the middle of typing, and its text is lost. Executed: `{"editors":0}` with "Second, half typed" in the field a moment before.

**Recommended fix:** close only the editor that this rename belongs to.

```diff
-    setRenamingId(null)
+    setRenamingId((open) => (open === subId ? null : open))
     await reload()
```

Checked on a scratch copy: a test of this order goes from red to green, and the existing rename tests pass.

**Remediation brief**
- **Design intent:** one editor is open at a time, named by `renamingId`. A rename that fails keeps its editor open with the typed name.
- **Full surface:** `src/app/_frontend/ManageFeedsPanel.tsx:114`. The other two places that clear it, Escape at `:195` and Cancel at `:202`, belong to the open editor and are right.
- **Must preserve:** a saved rename closes its own editor ("keeps the typed name in the field when a rename is …, and closes it once saved").
- **Do not touch:** `renameDraft`. It is shared by design, because only one editor is open.
- **Proof:** `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-45/repro/live-breaks.mjs rename-next`

## Reviewed and Dismissed

- held: an email typed early and sent after the page is ready. In Chromium and WebKit the first press on the waitlist stored the email and showed the success message, and login sent its link.
- held: Cancel while the folder is being made. No feed was added, the folder was made once, and a second try with the same name used it and added one feed.
- held: a folder that was made but whose answer was lost. The dialog said "Could not reach the server. Try again.", and the next press found the folder and added the feed with no duplicate.
- held: a long list. 263 feeds across 233 folders were all listed, and deleting a folder that held 260 of them left none pointing at it.
- held: deleting a folder while 40 of its feeds were being unsubscribed. Every request answered 200 and nothing was left behind.
- held: deleting a folder when one feed cannot be moved out. The answer was 500, the folder and that feed stayed, and the delete worked once the feed could be moved. The failing row was made by hand.
- cleared: closing the Add feed dialog with Escape or a click outside. `src/app/_frontend/AddFeedDialog.tsx:137` follows `open`, which every way of closing sets.
- cleared: the new folder lookup changing what other callers get. `src/app/_frontend/reader.tsx:2371`, `:2398` and `:2418` read only `ok`, `id` and `error`, and those keep their shape.
- cleared: the stricter `refreshFeedNow` changing another screen. `src/app/_frontend/ManageFeedsPanel.tsx:128` is its only caller.
- cleared: spaces around an email typed early. `src/components/MarketingBlocks.tsx:212` trims before it sends.
- cleared: the new messages being cut off on a narrow screen. `src/app/_frontend/AccountPanel.tsx:391` and `:465` and `src/app/_frontend/ManageFeedsPanel.tsx:366` have no class that clips text.
- cleared: a feed left in a folder that no longer exists dropping out of the list. `src/app/_frontend/ManageFeedsPanel.tsx:172` lists it at the top level.
- not run: Enter from an Android on-screen keyboard while a word is being composed. It needs a device keyboard, and the 12 attacks were spent.
- not run: two refreshes at once, where the first to finish clears the other's "Refreshing…". The 12 attacks were spent, and the line is the same at the merge-base.
- not run: a database fault inside the refresh limiter, which answers as "too soon" (`src/lib/refreshLimit.ts:16-18`). It needs Mongo to fail between two reads of one request, and the 12 attacks were spent.

## Verdict

**Not ready to merge: 6 proven breaks, 2 MEDIUM and 4 LOW.** Findings 1 and 2 block the merge. Findings 3 to 6 are follow-ups, and each fix is a few lines in a file this branch already changes.

## Remediation: 2026-12-28

All 6 findings are fixed, one commit each. LOW fixes were approved for this branch. The one finding of `pre-pr-review-2.md` was fixed in the same round and has its own table there.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `4e83515` an email submitted before the page was ready was thrown away | red to green: `MarketingBlocks.test.tsx`, "cannot be submitted until hydration, when the browser would reload the page and lose the email". Live: `early-press` | 0 | proved by execution |
| 2 (MEDIUM) | `a4335f0` pressing Remove twice reported a removed passkey as not removed | red to green: `AccountPanel.test.tsx`, "sends one removal for two presses, and reports it as removed". The refused and dropped cases now also remove on a second try. Live: `passkey-twice` | 0 | proved by execution |
| 3 (LOW) | `59a3225` "Try again in a minute" could be wrong after a minute | red to green: `ManageFeedsPanel.test.tsx`, "says a refresh came too soon". Live: `refresh-window` | 1, replaced | proved by execution |
| 4 (LOW) | `6bc2a17` an older move that failed late said a saved move did not save | red to green: `ManageFeedsPanel.test.tsx`, "says nothing about an older move of the same feed". Live: `late-move` | 3, in the test file: what its stub cannot prove | proved by execution |
| 5 (LOW) | `cd0c75a` pressing Unsubscribe twice said it did not complete when it did | red to green: `ManageFeedsPanel.test.tsx`, "sends one unsubscribe for two presses". Live: `unsubscribe-twice` | 0 | proved by execution |
| 6 (LOW) | `48a6a84` a rename that saved closed the next rename and dropped its text | red to green: `ManageFeedsPanel.test.tsx`, "leaves the next rename open, with its text". Live: `rename-next` | 0 | proved by execution |

No agent verified these fixes. None is above MEDIUM, and each proof was run.

Checked at `ee71a2d`:

- `pnpm typecheck`, `pnpm lint`, `pnpm build` and the unit suite in two shards (133 files, 1819 tests) pass. The repro suite passes, 7 of 7.
- All six cases of `repro/live-breaks.mjs` exit 0. A scratch script also ran the early press in Chromium and WebKit, once with Enter and once with a click: the email stayed, nothing was sent, and the first press after the page was ready sent it once.
- These gates pass, one at a time: `waitlist`, `waitlist-anchor`, `manage-feeds`, `reddit-refresh-notice`, `d-passkey`, `account-prefs`, `feeds-add` and `subs`. The static gates `optimistic-sources`, `emdash-oracle` and `module-boundary` pass.
- `gate-analytics` is the only gate that presses the waitlist button, and its press waits for an enabled button. Both waitlist assertions pass. The gate itself fails on one other assertion, `arriving at /demo: exactly one demo_start (got 2)`. `docs/reviews/riverbed-34/pre-pr-review-3.md` recorded the same result on that branch's base version, and `demo.tsx` imports no file this round changed. It needed the blog posts seeded into this lane's database first.

No gate was edited.

## Approach decisions

- **A second press while the first is open (findings 2 and 5):** ignored, by a set of ids in a ref, one guard for each row. A passkey's guard is released on every outcome. A subscription's guard is released only on failure, because its row stays on screen until the reload ends.
- **Overlapping moves (finding 4):** only the latest move of a feed reports a failure, by a counter in a ref. Precedent: `latestRead` in `src/app/_frontend/ManageFeedsPanel.tsx`.
- **A server-rendered form with no server fallback (finding 1):** its submit button is disabled until hydration.
- **The refresh notice (finding 3):** the text changed and the limiter did not. The scheduled poll shares `claimOnce`.
