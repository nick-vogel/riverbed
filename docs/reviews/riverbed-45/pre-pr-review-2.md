# Pre-PR review: riverbed#45 Small UI bugs, re-check of review 1

**Branch:** `riverbed-45-small-ui-bugs` vs `origin/main` (merge-base `38903d7a5d00eec1fbfa89a1355bc140e0ccbecf`)
**Reviewed at:** HEAD `6e14d9d7bfc9081ddefc6b8d54565329fb769b6c` (riverbed#45 pre-PR review 1: record the fixes for findings 4 to 12), no uncommitted changes
**Delta under review:** `--recheck` of `docs/reviews/riverbed-45/pre-pr-review-1.md`. Only its 12 fix commits: `f14d897`, `8c27aaa`, `1b48a1f`, `f8eb6e0`, `9b6320a`, `79ffd2d`, `818bfdb`, `8929ea4`, `ff5edbc`, `320a194`, `6e10d5c`, `9c824e4`. The closure table names the same 12. The two commits after them change only that doc.
**Reviewed against:** the 12 findings in review 1, and what each said should change
**Date:** 2026-12-28
**Reviewer:** 1 reader, no agents, as a re-check asks

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Preserved repros | `pnpm exec vitest run --config docs/reviews/riverbed-45/repro/vitest.config.mjs` at HEAD | 6 of 6 pass |
| Each fix's own test can fail | the source change of findings 1 to 8 taken out of a scratch copy of HEAD, one at a time, then the touched suites | red each time, on that finding's test only |
| Tests for findings 9 and 10 | the four mutations from review 1, each in its own scratch copy | all four caught |
| Tests from before the fixes, on the fixed code | the seven touched test files as of `da54128`, on HEAD's source | 68 of 70 pass. The other two pin what findings 1 and 7 changed on purpose: the rename field that closed, and a stand-in with no second read |
| Unit suite, typecheck, lint | `pnpm exec vitest run` in two shards, `pnpm typecheck`, `pnpm lint` | 133 files, 1812 tests, pass. No type or lint errors |
| Findings 1, 3, 4, 5 and 6 by their stated triggers | Playwright on the lane's server, Chromium and WebKit. The refresh in finding 3 was real, on a feed that does not resolve. The other failures were made by dropping, holding or replacing a request | closed in both browsers |
| Finding 2 | the repro and the new test in jsdom, with replies held out of order | closed. Not run in a real browser with replies out of order |
| Finding 7 | `repro/folder-delete-race.mjs` on a real Mongo, two runs | 0 of 12 refused, twice |
| Findings 7 and 8 with a broken subscription | real Mongo, one subscription with no `feed`, in a folder with a good one | folder delete answers 500, the folder stays, and the good feed is moved out |
| Finding 8, a whole deletion (not run before) | the same account, deleted through the emailed link | completes: 0 subscriptions, folders, app users and sign-in users left |
| Findings 11 and 12 | each comment read against the code and Payload's error handling, and the message seen in the server's log | correct |
| Gates | 14, one at a time on this lane's server: `manage-feeds`, `reddit-refresh-notice`, `reddit-manage-state`, `d-passkey`, `account-prefs`, `folders`, `folder-kebab`, `feeds-add`, `account-delete`, `feed-cascade`, `waitlist`, `optimistic-sources`, `emdash-oracle`, `module-boundary` | 14 of 14 pass |
| The recommended fix below | in a scratch copy: typecheck, lint on the changed file, `AddFeedDialog.test.tsx`, all 7 repros | pass |
| Firefox, a real Japanese or Chinese input method | not available here | **NOT RUN** |

**Overall:** All 12 findings are closed. One fix has a small side effect. The fix for finding 6 keeps the feed, but the file chosen beside it can then not be imported in that dialog. It is LOW and does not block the merge.

## Prior-review closure

| Finding | Verdict | Regression check |
| --- | --- | --- |
| 1 (MEDIUM) rename loses the typed name | closed, for a dropped and a refused request | none. Cancel and Escape still close the field |
| 2 (MEDIUM) a removed passkey comes back | closed | none. When the newest read fails, the panel says so |
| 3 (MEDIUM) a failed refresh says nothing | closed | none. A throttled or Reddit refresh is not counted as failed |
| 4 (LOW) two messages that disagree | closed | none. The notice still follows a Reddit refresh that worked |
| 5 (LOW) "No passkeys yet." too early | closed | none. It still shows once the list is read and empty |
| 6 (LOW) Import drops the feed being added | closed | one, finding 1 below |
| 7 (LOW) folder delete refused in a race | closed | none. Still refused while a feed is stuck in the folder |
| 8 (LOW) a broken subscription blocks account deletion | closed | none |
| 9 (LOW) folder lookup with no failing test | closed | test only |
| 10 (LOW) two tests that claim too much | closed | test only |
| 11 (LOW) wrong reason in a comment | closed | comment only |
| 12 (LOW) comment hygiene | closed | one comment and one log message |

Fully fixed: 12. Partly fixed: 0. Untouched: 0.

## Approach decisions

Review 1's decisions stand. One addition:

- **Import while a feed is being added (finding 1):** Import stays disabled until the add ends. The dialog then stays open when the import tab is showing.

## Confirmed Issues

### 1. A file chosen while a feed is being added can no longer be imported in that dialog — LOW

- **Location:** `src/app/_frontend/AddFeedDialog.tsx:201-202` and `:413`
- **Attribution:** introduced, by `79ffd2d` (riverbed#45 pre-PR review 1 finding 6: importing an OPML file dropped the feed still being added). On its parent the import runs and the feed is lost. At HEAD the feed is added and the import is lost.
- **Real-world trigger:** the same as review 1's finding 6. Press Subscribe with a new folder, switch to the import tab and choose a file before the folder request answers. That takes a slow server. LOW, because Import is visibly disabled, nothing stored is lost, and the file can be chosen again.

**Evidence**

```tsx
    setAdding(false)
    close()
```

```tsx
disabled={!opmlText || adding} onClick={startOpmlImport}
```

**Failure mode:** the commit says that Import now waits for the add to finish. An add that works closes the dialog in the same step that ends the wait, so Import never becomes available. The dialog shuts with the chosen file in it, and nothing says that the file was not imported. Proved in jsdom on both sides of the commit.

**Recommended fix**

```diff
   const [tab, setTab] = useState<'url' | 'opml'>('url')
+  const shownTab = useRef(tab)
```

```diff
     setAdding(false)
-    close()
+    if (shownTab.current === 'url') close()
```

```diff
-    <Tabs value={tab} onValueChange={(v) => setTab(v as 'url' | 'opml')}>
+    <Tabs value={tab} onValueChange={(v) => setTab((shownTab.current = v as 'url' | 'opml'))}>
```

**Remediation brief**

- **Design intent:** `submitUrl` runs across a request, so the `tab` it holds is the one from when Subscribe was pressed, always `url`. A ref gives the tab that is showing when the request ends. A person who moved to the import tab is still using the dialog, so the add must not close it.
- **Full surface:** `src/app/_frontend/AddFeedDialog.tsx:143` (tab state), `:202` (the close after an add), `:258` (the tab change), and a case in `src/app/_frontend/AddFeedDialog.test.tsx`.
- **Must preserve:** the dialog closes after an add when the URL tab is showing. No feed is added after Cancel, Escape or a click outside. A cancelled add does not close the next opening. Import stays disabled during the add. Pinned by `AddFeedDialog.test.tsx`, the finding 6 case in `repro/panels.repro.test.tsx`, and `scripts/gate-feeds-add.mjs`. Dropped on purpose: the dialog no longer closes itself after an add when the import tab is showing. The URL field then keeps the added address.
- **Do not touch:** the `live` effect and the `if (!live.current) return` after the folder request. They are what stops an add after Cancel.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-45/repro/vitest.config.mjs -t "review 2 finding 1"`. It fails now and must pass after. The gate has not been run with this fix.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- The old "says so when rename is dropped" test fails on the new code: it looks for the Refresh button, which the open field now replaces. That is what finding 1 asked for.
- Ignoring an older passkey read could hide a newly added passkey when the newest read fails: the panel then says that it could not load the latest passkeys, with Try again.
- `json.outcome` in `refreshFeedNow` could be read from a null body: `Boolean(json?.ok) &&` stops first.
- Deleting subscriptions before folders could leave something behind: a retry matches zero rows and goes on, and the full deletion left none of the rows checked.

## Minor / nits

None.

## Test quality

The fixes add or change tests for findings 1 to 10. Each one goes red when its fix is taken out, or under its mutation from review 1. Tautologies: 0. Removal tests: 0.

## Before opening the PR

PR #46 is already open, so read this as "before merge".

- **CI readiness:** typecheck, lint, the unit suite and the gates above pass locally.
- **Commit hygiene:** commit this doc with `repro/import-after-add.repro.test.tsx`. That repro is red until finding 1 is fixed. The project's own test run does not collect it.
- **Likely reviewer asks:** none beyond review 1.

## Verdict

**Ready to merge, with one LOW follow-up.** All three MEDIUM findings and all nine LOW findings of review 1 are closed. Finding 1 above does not block.

## Remediation: 2026-12-28

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | `ee71a2d` a file chosen while a feed was being added could not be imported | red to green: the "review 2 finding 1" repro, and `AddFeedDialog.test.tsx`, "adds the feed first when a file is chosen while its folder is being made, then can import the file" | 0 | proved by execution |

`gate-feeds-add` passes with this fix. The other checks of this round are in the closure table of `pre-pr-review-3.md`.
