# Pre-PR review: riverbed#45 Small UI bugs, re-check of review 2

**Branch:** `riverbed-45-small-ui-bugs` vs `origin/main` (merge-base `38903d7a5d00eec1fbfa89a1355bc140e0ccbecf`)
**Reviewed at:** HEAD `b6dc938f0217b903a3b78b101a506a1b179b01e1` (riverbed#45 pre-PR reviews 2 and 3: record what was fixed), no uncommitted changes
**Delta under review:** `--recheck` of `docs/reviews/riverbed-45/pre-pr-review-2.md`. Its one fix commit, `ee71a2d` (riverbed#45 pre-PR review 2 finding 1: a file chosen while a feed was being added could not be imported). The closure table names the same commit. The fixes for review 3 are not in this re-check.
**Reviewed against:** the one finding in review 2, and what it said should change
**Date:** 2026-12-28
**Reviewer:** 1 reader, no agents, as a re-check asks

## What was verified and how

"Parent" is the commit before the fix. In the browser runs, the parent side is HEAD with the fix's one condition taken out as the page loads.

| Check | Method | Result |
| --- | --- | --- |
| Preserved repros | `pnpm exec vitest run --config docs/reviews/riverbed-45/repro/vitest.config.mjs` at HEAD | 7 of 7 pass |
| The fix's own test can fail | HEAD's `AddFeedDialog.test.tsx` and the "review 2 finding 1" repro, on the parent's source | red on both, on that case only |
| The test file from before the fix, on the fixed code | the parent's `AddFeedDialog.test.tsx` on HEAD's source | 8 of 8 pass |
| The finding by its stated trigger | Playwright on this worktree's server, Chromium and WebKit: the new-folder request held, a file chosen, the request let go, then Import | HEAD: Import is disabled during the add, then works, and both feeds are subscribed. Parent: the dialog closes and only the added feed is subscribed |
| The dialog still closes after an add on the URL tab | same run, going back to the URL tab before the request is let go | closes, both browsers |
| Cancel while the folder is being made | same run, Cancel on the import tab | nothing is added, both browsers |
| "Try again" on an add that failed | same run, a feed that answers 503, mouse and touch, both browsers, both sides | works on the parent, 4 of 4. Broken at HEAD, 4 of 4. Finding 1 below |
| Unit suite, typecheck, lint | `pnpm exec vitest run`, `pnpm typecheck`, `pnpm lint` | 133 files, 1819 tests, pass. No type or lint errors |
| Gates that use the import tab of this dialog | `gate-feeds-add` and `gate-reddit-add-notice`, one at a time | both pass |
| The recommended fix below | the same change made as the page loads: "Try again" with the dialog open and with it closed, mouse and touch, both browsers. Typecheck, and lint on the changed file, in a scratch copy | 8 of 8 reopen with the address. No type or lint errors |
| Firefox, a real touch device | not available here. Touch was emulated | **NOT RUN** |

**Overall:** The finding is closed. The fix has one side effect. The dialog can now still be open when an add fails, and "Try again" then closes it and loses the address. It is LOW and does not block the merge.

## Prior-review closure

| Finding | Verdict | Regression check |
| --- | --- | --- |
| 1 (LOW) a file chosen while a feed is being added can not be imported | closed, in both browsers | one, finding 1 below |

Fully fixed: 1. Partly fixed: 0. Untouched: 0.

## Approach decisions

The decisions in reviews 1, 2 and 3 stand. One addition:

- **"Try again" while the dialog is open (finding 1):** the retry opens the dialog after the press has finished closing the old one. The dialog then always starts fresh with the failed address.

## Confirmed Issues

### 1. "Try again" on a failed add closes the open dialog and loses the address — LOW

- **Location:** `src/app/_frontend/reader.tsx:2103-2106`, reached through `src/app/_frontend/AddFeedDialog.tsx:203`
- **Attribution:** introduced, by `ee71a2d`. On its parent the dialog had always closed before this flow's error notice could appear, and the same press reopened it with the address. The retry code itself did not change.
- **Real-world trigger:** press Subscribe with a new folder and switch to the import tab before the folder request answers. The add then fails, for example because the site is down, and the person presses "Try again" on the notice with the dialog still open. That takes a slow server and a failed feed. No file needs to be chosen. LOW, because nothing stored is lost: the address has to be typed again, and a chosen file picked again.

**Evidence**

```tsx
      onClick: () => {
        setAddFeedPrefill(url)
        setAddFeedOpen(true)
      },
```

```tsx
              setAddFeedOpen(next)
              // Clearing on close, not on open, so the seed survives the render
              // in which the retry sets it and reopens the dialog together. The
              // next ordinary open then starts blank.
              if (!next) setAddFeedPrefill(null)
```

**Failure mode:** the notice is outside the dialog, so a press on it also counts as a press outside the dialog, which closes it. Radix reports that close after the button's own click has run. The retry sets the address and "opens" a dialog that is already open, then the close clears the address and shuts it. The notice is gone too, so the address is nowhere on screen. Proved in Chromium and WebKit, with a mouse and with touch: at HEAD the dialog is closed after the press, on the parent it is open with the address in it.

**Recommended fix**

```diff
       onClick: () => {
-        setAddFeedPrefill(url)
-        setAddFeedOpen(true)
+        setTimeout(() => {
+          setAddFeedPrefill(url)
+          setAddFeedOpen(true)
+        })
       },
```

**Remediation brief**

- **Design intent:** the reader owns whether the dialog is open and the address it starts with. The address is cleared on every close, and the dialog reads it only when it opens. So a retry has to run after any close caused by the same press. From reading the code, not run: the same loss happens when a person opens the dialog again by hand while an add is running, and this fix covers that too.
- **Full surface:** `src/app/_frontend/reader.tsx:2101-2107`, the one `retry` object, which both error notices of `runAddFeed` use. Add a case to `scripts/gate-feeds-add.mjs` beside its retry check at `:581-600`, with the folder request held and the import tab showing.
- **Must preserve:** "Try again" with the dialog closed reopens it with the failed address, and an ordinary open starts blank. Both are pinned: the first by `scripts/gate-feeds-add.mjs`, the second by `src/app/_frontend/AddFeedDialog.test.tsx`. The dialog stays open after an add on the import tab, pinned by the "review 2 finding 1" repro. The notice still goes away when its button is pressed. A file chosen in the open dialog is dropped by "Try again", as it is today: the retry starts a fresh dialog.
- **Do not touch:** the clear on close in `reader.tsx:5756`, which keeps an ordinary open blank, and the `shownTab` condition in `AddFeedDialog.tsx:203`, which closed review 2's finding.
- **Proof:** with this worktree's server and Mailpit running, `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-45/repro/retry-with-dialog-open.mjs`. The server needs the same two values. It exits 1 now and must exit 0 after.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- The dialog stays open after an add when the import tab is showing with no file chosen: review 2 chose that on purpose.
- The URL field keeps the added address when the person goes back to it: review 2 states it as intended.
- The tab is held in state and in a ref: `submitUrl` runs across a request and would read an old value from state. Both are set in the same handler, the only place the tab changes.

## Minor / nits

None.

## Test quality

The fix changes one test. It goes red on the parent's source. Tautologies: 0. Removal tests: 0. No test or gate presses "Try again" while the dialog is open, which is how finding 1 got through.

## Before opening the PR

PR #46 is already open, so read this as "before merge".

- **CI readiness:** typecheck, lint, the unit suite and the two gates above pass locally.
- **Commit hygiene:** commit this doc with `repro/retry-with-dialog-open.mjs`. The project's own test run does not collect it.
- **Likely reviewer asks:** none beyond the earlier reviews.

## Verdict

**Ready to merge, with one LOW follow-up.** Review 2's finding is closed. Finding 1 above does not block.
