# Pre-PR review: riverbed#7 a setting changed while the settings did not load

**Branch:** `riverbed-7-unsaved-settings` vs `origin/main` (merge-base `a2428d43fcb913b5120cc224ce9553a51d7ff7b6`, `Merge pull request #170`)
**Reviewed at:** HEAD `4bdfda2e93844128dfad029628bf139a941136de` (`riverbed#7 Say so when a changed setting cannot be saved because the settings did not load`) + 0 files with uncommitted changes, 0 untracked files, 2 files total, +89 / -13
**Reviewed against:** issue nick-vogel/riverbed#7, the repo's `CLAUDE.md` and `.claude/rules/`, and the global rules. No brief, spec, plan or earlier review doc names this issue.
**Date:** 2027-01-01
**Reviewer:** 1 code-review agent + verify pass (Opus 5.6)

## What was verified and how

"The 7 new tests" are the ones in `src/app/_frontend/readerPage.test.tsx` under `a setting changed while the current-user read has failed`. Mutations and fixes ran in a scratch checkout, now removed.

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass |
| Lint, whole repo | `pnpm lint` | Pass |
| Frontend tests | `pnpm exec vitest run src/app/_frontend` | Pass, 659 of 659 in 37 files |
| The 7 new tests against base code | Scratch checkout at the merge-base | 5 red, 2 green (see Test quality) |
| Mutation: the error-screen condition widened to ignore painted rows | `readerPage.test.tsx`, 85 tests | Caught, 5 red |
| Mutation: the report ignores whether the read failed | Same | Caught, 1 red |
| Mutation: the report does not wait for the read | Same | Caught, 1 red |
| Mutation: the notice shows when the read fails, not when a setting changes | The 7 new tests | **Not caught** (finding 1) |
| Mutation: a write is sent with no user id | The 7 new tests | **Not caught** (finding 1) |
| Pressing the option that is already on | Repro | **Broke** (finding 2). Green on base |
| A failed read that a Retry has replaced | Repro | **Broke** (finding 3). Green on base |
| A change made before a read that succeeds | Repro | **Broke** (finding 4). Red on base too |
| Recommended fixes for findings 1, 2 and 3 | Applied in the scratch checkout | Repros for 2 and 3 green, 85 of 85 page tests green, mutations in finding 1 caught, no lint finding in the two files |
| Passkey prompt with no user id | Code read | Cannot show, see Reviewed and Dismissed |
| Full unit suite (`src` outside `_frontend`, `scripts`, `video`) | None | Not run. CI runs it on the PR |
| Browser gates, including `gate-fetch-status.mjs` and `gate-optimistic-settings.mjs`, which intercept the current-user read | None | Not run: they need a dev server, and this review starts no infrastructure |

**Overall:** The behaviour the issue asks for works. With the current-user read failing and the list read succeeding, a change to theme, layout, density or reading mode shows one notice, the articles stay, and the control does not move. Two new assertions cannot fail for the rule they state, and one of those rules is the decision recorded in the issue. Strengthen them, and get the message approved, before the PR opens.

## Approach decisions

- **Reporting a change that cannot be saved:** one notice, raised when the user makes the change, from the early return in `mutatePref` and `setTheme`. The issue decided this on 2026-09-14. The error screen's render condition stays as it is.
- **Pressing the option that is already on:** compare the new value with the current one before reporting, as `AccountPanel.changePref` does (`src/app/_frontend/AccountPanel.tsx:257`).
- **A change made while the read is still out:** stays unsaved on this branch. Saving it later is its own ticket (finding 4).

## Confirmed Issues

### 1. Two new assertions cannot fail for the rule they state — MEDIUM

- **Location:** `src/app/_frontend/readerPage.test.tsx:535` and `:511`
- **Attribution:** introduced. Both lines are new in `4bdfda2`.
- **Real-world trigger:** a later edit that shows the notice as soon as the read fails, which the issue rules out, passes the suite. So does an edit that sends a write with no user id.

**Evidence**

```tsx
const writes = () => requests.filter((path) => path === '/api/users/u1')
```

```tsx
it('says nothing until a setting is changed', async () => {
  await mountReader()
  await advance(10_000)
  expect(notices()).toEqual([])
```

**Failure mode**: The notice lasts 6 seconds and the test looks after 10, so a notice shown at the wrong time has gone by then. With `repro/notice-at-read-failure.patch` applied, all 7 new tests pass. Separately, the id `u1` only reaches the page from a read that succeeds, so a write sent after a failed read goes to `/api/users/null` and `writes()` does not count it. With that write added, all 7 tests pass too.

**Recommended fix**

```diff
-  const writes = () => requests.filter((path) => path === '/api/users/u1')
+  const writes = () => requests.filter((path) => path.startsWith('/api/users/') && path !== '/api/users/me')
```

```diff
-    await advance(10_000)
+    await advance(1_000)
```

With both edits, the 7 tests pass on HEAD. The early notice turns `says nothing until a setting is changed` red, and the write with no user id turns 5 tests red.

**Remediation brief**

- **Design intent:** When the current-user read fails under a list read that succeeds, the page stays silent until the user changes a setting. Nothing is ever sent without a user id.
- **Full surface:** `src/app/_frontend/readerPage.test.tsx:511` and `:535`. No production code.
- **Must preserve:** the `rows()` assertion in the same test, which catches a widened error-screen condition. The count of 1 from `writes()` in `does not say so for a change made before a read that succeeds`, which still holds with the wider filter.
- **Do not touch:** the two tests that pass on base code. See Test quality.
- **Proof:** Run these from the repo root. The test command passes now, and must fail after the fix. Always run the last command, which takes the mutation out again.
  1. `git apply docs/reviews/riverbed-7/repro/notice-at-read-failure.patch`
  2. `pnpm exec vitest run src/app/_frontend/readerPage.test.tsx -t "says nothing until a setting is changed"`
  3. `git apply -R docs/reviews/riverbed-7/repro/notice-at-read-failure.patch`

  Do this before fixing finding 2 or 3. The patch touches only `runBootstrap`, so it should still apply after them, but that was not run.

### 2. Pressing the option that is already on says a change was not saved — LOW

- **Location:** `src/app/_frontend/reader.tsx:3177` and `:3218`
- **Attribution:** introduced. The repro is green on base code, which said nothing.
- **Real-world trigger:** the current-user read has failed, and the user presses List while List is on. LOW because nothing is lost: the notice is wrong, and the trigger needs a failed read first.

**Evidence**

```tsx
if (!userId) return reportUnsentPref()
```

`SegmentedControl` calls `onChange(opt)` for every press and does not compare it with the current value (`src/app/_frontend/reader/ReaderToolbar.tsx:42`).

**Failure mode**: "Your settings did not load, so this change was not saved" appears, and there was no change. Reproduced for all four controls.

**Recommended fix**

In `mutatePref`:

```diff
-    if (!userId) return reportUnsentPref()
+    if (!userId) {
+      if (next !== current) await reportUnsentPref()
+      return
+    }
```

In `setTheme`:

```diff
-    if (!userId) return reportUnsentPref()
+    if (!userId) {
+      if (next !== pref) await reportUnsentPref()
+      return
+    }
```

**Remediation brief**

- **Design intent:** The four toolbar settings go through two functions, `mutatePref` (layout, density, mode) and `setTheme`. With no user id, both return before they paint or send anything. The notice must be true when it shows.
- **Full surface:** `reader.tsx:3177` and `reader.tsx:3218`. Add the repro's `finding 2` test to the new `describe` in `readerPage.test.tsx`, without the `finding 2:` prefix.
- **Must preserve:** the early return before `prefWriteSeqRef` and `setBusy(true)`. The path with a user id, which still sends a write for the option that is already on. The four `says once that ...` tests.
- **Do not touch:** `SegmentedControl`. `/demo` uses it too, and a guard there would also change the path with a user id.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-7/repro/unsaved-settings.vitest.config.ts -t "finding 2"`. 4 red now, green after.

### 3. After a Retry that worked, an older failed read can still say the settings did not load — LOW

- **Location:** `src/app/_frontend/reader.tsx:3150`
- **Attribution:** introduced. The repro is green on base code.
- **Real-world trigger:** the page arrives with no articles from the server and the list read fails. While the first current-user read is still out, the user changes a setting and then presses "Try again". The second read succeeds, and then the first one fails. LOW because it needs that exact order on a bad connection, and the next change saves normally.

**Evidence**

```tsx
if ((await currentUserReadRef.current) !== false) return
toast.error('Your settings did not load, so this change was not saved. Refresh the page to try again.', {
```

**Failure mode**: The report waits on the read that was newest when the setting changed, not the newest one now. It gives a wrong cause and asks for a refresh the user does not need.

**Recommended fix**

```diff
-  const reportUnsentPref = async () => {
-    if ((await currentUserReadRef.current) !== false) return
+  const reportUnsentPref = async (): Promise<void> => {
+    const read = currentUserReadRef.current
+    if ((await read) !== false) return
+    if (read !== currentUserReadRef.current) return reportUnsentPref()
```

**Remediation brief**

- **Design intent:** `runBootstrap` runs on mount and on each Retry, and each run puts its own read in `currentUserReadRef`. Only the newest read may say that the settings did not load. The change itself stays unsaved in this case, as in finding 4.
- **Full surface:** `reader.tsx:3149-3150`. Add the repro's `finding 3` test to the new `describe` in `readerPage.test.tsx`, without the `finding 3:` prefix.
- **Must preserve:** the wait for a read that is still out (`says so for a change made before the read failed, once it has`). Silence when the read succeeds. The notice when the newest read fails too: the function then finds the same read in the ref and reports. It calls itself again only when a Retry has started a newer read.
- **Do not touch:** the order of calls in `runBootstrap`, and `setBootstrapFailed`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-7/repro/unsaved-settings.vitest.config.ts -t "finding 3"`. Red now, green after.

### 4. A change made before the settings load is dropped, even when they then load — LOW

- **Location:** `src/app/_frontend/reader.tsx:3150`, reached from `:3177` and `:3218`
- **Attribution:** pre-existing, untouched. Base code returned early with no user id as well, and the repro is red there.
- **Real-world trigger:** the page arrives with its articles, and on a slow connection the user presses Grid before the current-user read answers. LOW because the control does not move, so the user can see that the press did nothing, and a second press works.

**Evidence**

```tsx
if (!userId) return reportUnsentPref()
```

**Failure mode**: The control stays on List, nothing is sent and nothing is said. If the read never answers, that lasts until the browser gives up on it, because the request has no timeout.

**Recommended fix**: no change on this branch. The issue covers a read that failed. Put this in its own ticket: hold the change, then apply and send it once the user id is known.

**Remediation brief**

- **Design intent:** `mutatePref` takes its rollback value from the render the user pressed in. The current-user read then paints the stored settings over that. A held change therefore needs its rollback value taken after the read, and two held changes to one setting must go out in order.
- **Full surface:** `mutatePref` (`reader.tsx:3170`), `setTheme` (`reader.tsx:3217`), `applyCurrentUser` (`reader.tsx:2606`), and the test `does not say so for a change made before a read that succeeds`, which accepts the dropped first press today.
- **Must preserve:** no notice when the read succeeds. Nothing sent without a user id.
- **Do not touch:** anything on this branch for this finding.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-7/repro/unsaved-settings.vitest.config.ts -t "finding 4"`. Red now, and it stays red until the follow-up ticket.

## Needs Further Investigation

### A. The message has no recorded approval: Nick's answer settles it

The issue requires Nick to approve the wording. Neither the issue nor the commit records that. The text has no em-dash:

> Your settings did not load, so this change was not saved. Refresh the page to try again.

One point for that decision: the server sends the saved theme, layout, density and mode with the page (`src/functions/readerBootstrap.functions.ts`), so they are normally on screen when this shows. What failed is the account read. A more exact version: "Could not change that setting, because your account did not load. Refresh the page to try again." If the wording changes, change it in `reader.tsx:3151`, in `NOT_LOADED` in `readerPage.test.tsx`, and in `NOT_LOADED` in the repro.

## Reviewed and Dismissed

- The passkey prompt's early return (`reader.tsx:2577`) still says nothing, and the issue names it. Its buttons only show when the passkey count is 0. That count is read after the user id is set, or by a button inside the prompt itself, so nobody can press them while the read has failed.
- `reloadPref` still returns early with no user id. Its only caller has already returned by then.
- The issue says the change "shows on screen". It does not: base code returned before painting, and the control never moved. The new tests assert that correctly.
- A signed-out answer (200 with no user) counts as a read that succeeded, so there is no notice. The page goes to `/login`.
- The notice lasts 6 seconds while some errors in this file stay until dismissed. Those report a state that lasts. This one answers a press, and the next press shows it again.
- The settings in the account panel read the user themselves and do not use the reader's user id.
- No new floating promise: `reportUnsentPref` cannot reject, because the stored read handles its own failure.

## Minor / nits

None.

## Test quality

Tests added: 7. Green against the merge-base: 2. Tautology shapes found: 2 assertions, both in finding 1. Removal tests: none.

- `says nothing until a setting is changed` is green on base. Keep it: it goes red when the error-screen condition is widened, and finding 1 makes it catch an early notice.
- `does not say so for a change made before a read that succeeds` is green on base. Keep it: it goes red when the report ignores whether the read failed.

No test covers a Retry or pressing the option that is already on. The tests from findings 2 and 3 close both.

## Before opening the PR

- **CI readiness:** typecheck and lint pass, and so do the frontend tests. The rest of the unit suite and the browser gates were not run.
- **Commit hygiene:** the branch is one commit. Commit this doc and its `repro/` folder with it.
- **Likely reviewer asks:** where the message was approved, and why the passkey prompt is unchanged (see Reviewed and Dismissed).

## Verdict

**Not ready to open a PR.** Two things gate it: finding 1, and Nick's approval of the message. Findings 2 and 3 are small and touch the lines this branch adds, so fix them in the same pass; they do not block. Finding 4 is a follow-up ticket.

## Remediation: 2027-01-01

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `dbf8a5c` the tests see an early notice and a write with no user id | With `repro/notice-at-read-failure.patch` applied, the early notice now fails a test. A write with no user id now fails the cases for layout, density and reading mode. Both passed before | 0 | proved by execution |
| 2 to 4 (LOW) | not fixed | none | none | left for a follow-up, by the gate's rules |

### Message wording

Nick chose the wording on 2027-01-01, from two options in the thread: "Your account did not load, so this change was not saved. Refresh the page to try again." It replaces the text this review quotes. The code, the test and the repro now hold it.
