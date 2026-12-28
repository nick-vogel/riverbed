# Pre-PR review: riverbed#38 five wrong states (adversarial)

**Branch:** `riverbed-38-wrong-states` vs `origin/main` (merge-base `d3c837d9497f33a6229a5afd27f0fa74293e143d`)
**Reviewed at:** HEAD `4ca10dfe5945beb554b574d3f7a0c8ab8a25708e` ("riverbed#38 pre-PR review 2") + 0 files with uncommitted changes, 17 files total, +1485 / −54
**Reviewed against:** `nick-vogel/riverbed#38`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, and AC 7, AC 12, AC 13 and Q2 of `docs/specs/riverbed-demo-parity.md`
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (low effort), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: unit suite at HEAD | `pnpm exec vitest run` | Pass, 125 files, 1,731 tests |
| Setup: typecheck at HEAD | `pnpm exec tsc --noEmit` | Pass |
| Setup: `gate-demo-reading.mjs` | Run live against this lane's server, analytics pointed at `127.0.0.1:9` | Pass |
| Attack 1: a story un-read with `m` in Recently read comes back to the unread list | `repro/break-demo.repro.test.tsx`, "finding 1" | **Broke** |
| Attack 2: `m`, right arrow, `m` inside one write | Same file, "finding 2" | **Broke** |
| Attack 3: the right arrow in River mode, against the reader's behaviour | Same file, "finding 3" | **Broke** |
| Attack 4: page away from a half-typed note with the arrows, then return | Vitest on the real `DemoBody` | Held |
| Attack 5: two unsubscribes, the older reload slow and failing, the newer one fast | Vitest on `ManageFeedsPanel` | Held |
| Attack 6: a 200 answer that is HTML, on the feeds read and then on the unread read | Vitest on `ManageFeedsPanel` | Held |
| Attack 7: site data blocked in Chromium's own content settings, 7 public pages in both colour schemes | Playwright, persistent profile with cookies set to block | Held |
| Attack 8: refused sign-out (500, 403, dropped) on the desktop reader, the phone drawer and `/account` | Playwright, signed in for real, `/auth/sign-out` intercepted | Held |
| Attack 9: a sign-out the real server accepts | Playwright, no interception | Held |
| Attack 10: Add feed on `/reader?folder=<id>`, live and then deleted | Playwright, reading the request body | Held |
| Attribution of findings 1 and 2 | The same steps through the sheet's buttons, with `demo.tsx` replaced by its `d3c837d` version | Finding 1 fails on the base too. Finding 2 passes on the base |
| The three recommended fixes, applied together | Scratch copy of `demo.tsx` swapped in through a vitest plugin; the source was not edited | The repro and all of `demo.test.tsx`, `demoReading.test.tsx` and `demoTheme.test.tsx` pass (33 tests). The typecheck reports 0 errors in `demo.tsx` |

**Overall:** Sign-out, Manage feeds, Add feed and blocked storage held against every attack that was run. All three breaks are on `/demo`, in the two functions the new shortcuts call. One is MEDIUM and sits on an ordinary path. The other two are LOW.

## Confirmed Issues

### 1. On /demo, a story marked unread from Recently read does not return to the unread list — MEDIUM

- **Location:** `src/app/_frontend/demo.tsx:1194` (`markUnreadInHistorySheet`)
- **Attribution:** Pre-existing, exposed. `git show d3c837d:src/app/_frontend/demo.tsx` has the same function with `mark` then `loadHistory`, and no unread read. The base fails the same steps through the sheet's button. This branch rewrote the function in `6b3db7a` and routed the `m` key to it in `edec646`, so a second control now reaches the defect.
- **Real-world trigger:** On `/demo`, mark a few stories read, open Recently read, open one, press `m` (or click Mark unread), close the article and click All. No timing is needed. The severity stops at MEDIUM because it is a wrong display on sample data. It is not LOW because the path is ordinary, and Q2 of the demo spec keeps Recently read as the place "where the demo proves nothing disappeared".

**Evidence**

```ts
      else setOpenItem(null)
    }
    await loadHistory()
  }
```

**Failure mode**: after un-reading one of three read stories, the sidebar badge says 4 and the list shows 3 rows. The story is in neither Recently read nor the unread list until something else reloads the list, such as opening a different feed.

**Recommended fix**

```diff
-    await loadHistory()
+    await Promise.all([loadHistory(), loadUnread()])
```

**Remediation brief**

- **Design intent:** `items` is a snapshot of the unread list, re-read by `loadUnread`. The effect that calls it is keyed on the selected feed and folder, so returning from Recently read to the same scope does not reload it. `mark` re-reads only the counts, through `reconcileCounts`. So a caller that puts a story back into the unread pool has to re-read the list itself, as the swipe Undo and the Outbox remove already do. The reader's twin does it at `src/app/_frontend/reader.tsx:3879`.
- **Full surface:** `src/app/_frontend/demo.tsx:1194` only. Its callers all gain the fix: the key handler at `:1340`, the sheet's two buttons through the prop at `:1572`, and the row's Mark unread at `:1651`.
- **Must preserve:** `loadHistory` still runs. A failed `mark` still returns before either read, pinned by "stays on the story, and keeps it listed, when m fails" in `demoReading.test.tsx`. "Mark unread on a row opens nothing" stays true. One behaviour is dropped on purpose: a River row that was auto-read and left dimmed in the unread list goes at this re-read, along with its in-row Undo. It is "until the next load" by the comment above `mark`, the visitor is on another view, and the reader does the same.
- **Failure of the fix:** `loadUnread` reads the in-memory adapter and does not reject today.
- **Do not touch:** the `useEffect` keyed on `selectedFeed` and `selectedFolder`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . break-demo -t "finding 1"` fails now and must pass after.

### 2. On /demo, un-reading two stories quickly opens one that is already unread — LOW

- **Location:** `src/app/_frontend/demo.tsx:1200`
- **Attribution:** Introduced by `6b3db7a` ("riverbed#38 pre-PR review 1 finding 4: Move on when m un-reads a Recently read story on /demo"). The base has no move to a successor, and the same steps through the buttons pass there.
- **Real-world trigger:** With an article open from Recently read, press `m`, the right arrow, and `m` again before the first write settles (`FIXTURE_WRITE_SETTLE_MS`, 300 ms), when the second article is the last in the list. LOW because it needs three keys inside 300 ms, and the next key or a close recovers from it.

**Evidence**

```ts
    const list = historyRef.current
    const at = list.findIndex((h) => h.id === itemId)
    const { ok } = await mark(itemId, 'unread')
    if (!ok) return
    if (openItemRef.current?.id === itemId) {
      const successor = list[at + 1] ?? list[at - 1]
```

**Failure mode**: Recently read holds [third, second, first]. `m` on second, right arrow, `m` on first. The second press captured a list that still held second, so it steps back to second, which is already unread. The sheet shows an unread story as a Recently read one. The list behind it is [third], so the "N of total" counter goes and the arrows do nothing.

**Recommended fix**

```diff
-      const successor = list[at + 1] ?? list[at - 1]
+      const stillRead = (h: (typeof list)[number]) => stateByIdRef.current[h.id]?.readAt !== null
+      const successor = list.slice(at + 1).find(stillRead) ?? list.slice(0, Math.max(at, 0)).reverse().find(stillRead)
```

**Remediation brief**

- **Design intent:** the list is captured before the write so the article's place in it is known after the row goes. Its members can still leave during the write. `stateByIdRef` is the live mirror, and `mark` sets `readAt: null` there at the key press, so it answers for a write that has not settled. An item the map does not hold counts as read, because everything in Recently read is.
- **Full surface:** `src/app/_frontend/demo.tsx:1200` only. The reader's twin at `src/app/_frontend/reader.tsx:3862` captures its list the same way. It is outside this diff and was not run, so it is not claimed as a break here.
- **Must preserve:** next story first, the previous one at the end of the list, and a close when none is left. All three are pinned in "opened from Recently read" in `demoReading.test.tsx`. The `openItemRef` check stays, so a visitor who paged away is not moved.
- **Failure of the fix:** a rolled-back write restores `readAt`, so the story counts as read again and can be a successor.
- **Do not touch:** `mark` and its rollback.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . break-demo -t "finding 2"` fails now and must pass after.

### 3. On /demo in River mode, the right arrow leaves the article unread, and the reader marks it read — LOW

- **Location:** `src/app/_frontend/demo.tsx:1179` (`navigateSheet`)
- **Attribution:** Pre-existing, exposed. `navigateSheet` has no River branch at `d3c837d` either, where only the pager buttons and the swipe reached it. `edec646` routes the arrow keys to it, under a criterion that says they page "as they do in the reader".
- **Real-world trigger:** `/demo` starts in River mode (AC 7 of the demo spec). Open the first story and page through with the right arrow. LOW because nothing is lost, paging itself works, and AC 7 names auto-mark on scroll only.

**Evidence**

```ts
    const next = list[current + dir]
    if (!next) {
      if (closeAtEnd) setOpenItem(null)
      return
    }
    void openArticle(next, sheetSourceRef.current)
```

The reader marks the article being left, at `src/app/_frontend/reader.tsx:3942` and `:3954`.

**Failure mode**: after paging from the first story to the second in River mode, Recently read is empty. By the reader's code, it would hold the first story.

**Recommended fix**

```diff
     const next = list[current + dir]
+    if (
+      openItem && dir === 1 && (next || closeAtEnd) && sheetSourceRef.current !== 'history' &&
+      defaultModeRef.current === 'river' && !stateById[openItem.id]?.readAt
+    ) {
+      void mark(openItem.id, 'read', 'auto') // `mark` reports its own failure
+    }
     if (!next) {
```

**Remediation brief**

- **Design intent:** in River, moving forward past an article is the sheet's version of scrolling past it. The `'auto'` source keeps the row in the list, dimmed and with its Undo, so the pager's position holds. Going back never marks, and Recently read has nothing to mark.
- **Full surface:** `src/app/_frontend/demo.tsx:1179`. The arrows, the pager buttons (top and bottom) and the touch swipe all go through it, so all change together, as they do in the reader.
- **Must preserve:** Triage never marks on paging. The arrows and buttons stay inert at both ends and mark nothing there. A swipe past the last article still closes the sheet, and now marks it first, as the reader does.
- **Failure of the fix:** a failed `'auto'` mark rolls back without a toast, by `mark`'s own rule.
- **Do not touch:** the scroll observer's own auto-mark.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-38/repro/vitest.config.mjs --root . break-demo -t "finding 3"` fails now and must pass after. Run `node scripts/gate-demo-reading.mjs` too: the fix was checked against the unit tests only, not in a browser.

## Reviewed and Dismissed

- held: a half-typed note survives paging away and back with the arrows on `/demo`; the words return on the next `s`.
- held: in Manage feeds, a slow older reload that fails after a newer one succeeded raises no warning and does not overwrite the newer list.
- held: an HTML answer with status 200 on the feeds read gives the failed state with Try again, and on the unread read only hides the counts.
- held: with site data blocked in Chromium, `/`, `/login`, `/demo`, `/features`, `/faq`, `/privacy` and `/blog` render at opacity 1 with the right theme in the light and dark schemes, and throw no page error. `localStorage` was confirmed to throw on each.
- held: a refused sign-out (500 on the desktop reader, 403 in the phone drawer, a dropped request on `/account` at phone width) stays on the page, keeps the session and shows the message inside the window. A screenshot shows the message above the open drawer.
- held: a sign-out the server accepts goes to `/login` and ends the session.
- held: Add feed offers the live folder in the address. For a deleted folder it offers the top level, and the request carries no folder.
- cleared: sign-out while the database refuses the delete, `node_modules/better-auth/dist/api/routes/sign-out.mjs` catches it, clears the cookie and answers success, so the browser is signed out as the page says.
- cleared: a double click on Sign out, `src/app/_frontend/reader.tsx:2932`, the route answers success with no session, so the second request changes nothing.
- cleared: a 401 on only the folders read, `src/app/_frontend/ManageFeedsPanel.tsx:61`, it shows Try again, and the retry goes to `/login` through the subscriptions read once the session is gone.
- cleared: an unread read that never answers holds Manage feeds on "Loading", `src/app/_frontend/ManageFeedsPanel.tsx:54`, a request still open is not a failed load, and the base waited on the same three reads.
- cleared: holding `m` in a Recently read article un-reads several stories, `src/app/_frontend/reader.tsx:5391`, the reader has no repeat guard either, and the criterion asks for the reader's behaviour.
- cleared: fast paging showing the wrong body on `/demo`, `src/app/_frontend/readerFixtureAdapter.ts:404`, the body read is already resolved, so answers cannot arrive out of order.
- cleared: `m` failing after the visitor paged away and losing the row on `/demo`, `src/app/_frontend/readerFixtureAdapter.ts:325`, the shipped adapter's write never rejects.
- cleared: a browser shortcut with a modifier, such as Command and an arrow, being taken by `/demo`, `src/app/_frontend/demo.tsx:1326`, the handler returns first.
- cleared: `/reader` with storage blocked, `src/app/_frontend/reader.tsx:555`, its unguarded reads are on the base too, and the criterion names the public pages and `/login`.
- cleared: `scripts/gate-demo-reading.mjs`, the change is a comment, so no angle applies.
- not run: Try again on a failed add from another view, it is already open as finding 1 of `docs/reviews/riverbed-38/pre-pr-review-2.md`.

## Verdict

**Three proven breaks: 1 MEDIUM, 2 LOW.** Finding 1 blocks the merge. Findings 2 and 3 are follow-ups, though each fix is a few lines in the same two functions as finding 1.

## Remediation: 2026-12-28

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `4325663` Return a story un-read in Recently read to the unread list on /demo | red→green: `pnpm exec vitest run src/app/_frontend/demoReading.test.tsx` and repro "finding 1" | 0 | proved by execution |
| 2 (LOW) | `1d0b006` Step over a story that is already un-read on /demo | red→green: the same suite, stepping back and stepping forward, and repro "finding 2" | 0 | proved by execution |
| 3 (LOW) | `179dbc8` Mark the article you page on from as read in River on /demo | red→green: the same suite, for the right arrow and for a swipe past the last article, and repro "finding 3" | 1 trailing (the `void` reason), 1 line in a test, and 2 existing comments corrected | proved by execution |

After the last fix, `pnpm typecheck`, `pnpm lint` and `pnpm test` (125 files, 1,739 tests) pass, and so do the three repros. One trailing comment was reworded after that run, and only lint was run again. All 16 gates that `gate-demo-suite.mjs --list` names passed live on this lane, one at a time.

No gate asserts what paging marks read. The three findings were therefore also run in Chromium against this lane's server with a throwaway script, which is not committed: all of them hold, finding 3 through both the right arrow and the Next button. The swipe is held by the unit test only. Every result is from Node 26.3.0, below the `engines` range.

For finding 3, three of the new tests are controls that pass before the fix: paging back in River, paging on in Triage, and the right arrow on the last article. Each was seen to fail with its guard removed. No verify agent ran, because every finding is MEDIUM or LOW and was proved by execution.

### Known regressions, deferred

None.

## Approach decisions

- **Un-reading from Recently read (finding 1):** the caller re-reads both lists, as the swipe Undo in `demo.tsx` and the reader's own function do. `mark` still re-reads the counts only.
- **Where to move after an un-read (finding 2):** the place in the list is taken before the write, and whether a story is still read is asked of the live state after it.
- **Paging in River (finding 3):** port the reader's rule, with the `'auto'` source, so the row stays in the list and the pager keeps its place.
