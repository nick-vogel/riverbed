# Pre-PR review: riverbed#7 unsaved settings notice (adversarial)

**Branch:** `riverbed-7-unsaved-settings` vs `origin/main` (merge-base `a2428d43fcb913b5120cc224ce9553a51d7ff7b6`)
**Reviewed at:** HEAD `a90ae4e1598be616317fa1255589bf9755169fba` (riverbed#7 pre-PR review 2: the saved patch uses the notice's id), no uncommitted changes, 7 files total, +624 / −13. The code under attack is two of them: `src/app/_frontend/reader.tsx` and `src/app/_frontend/readerPage.test.tsx`, +89 / −13. The other five are review records.
**Reviewed against:** nick-vogel/riverbed#7, `CLAUDE.md`, `.claude/rules/no-test-database.md`. The prior review docs were not read. Their saved repro file was read and run.
**Date:** 2027-01-01
**Reviewer:** Claude Opus 5.6 (low effort), adversarial pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Setup: page tests on the branch head | `pnpm exec vitest run src/app/_frontend/readerPage.test.tsx` | 85 passed |
| Setup: lint of the two code files | `pnpm exec eslint` on both | clean |
| Setup: type check and full suite | not run here, left to CI | not run |
| Attack 1: change a second setting while the first notice is up or closing | vitest repro, then Chromium against this lane's server with `/api/users/me` answering 500, at 1280, 375 and 320 px | **broke** (finding 1) |
| Attack 2: press the option that is already on | vitest repro, four controls | **broke** (finding 2) |
| Attack 3: change again after the notice has gone, or on a desktop while it is up | vitest at 5, 6.2, 6.3, 6.4 and 10 s, and Chromium | held |
| Attack 4: each kind of failed read (500, 401, HTML 200, empty 200, dropped request) | vitest | held |
| Attack 5: a Retry that loads the account, then a change | vitest | held |
| Attack 6: four changes while the read is still out | vitest | held |
| Attack 7: lose a passkey prompt answer with no account loaded | vitest | held |
| Attack 8: wording clipped, or rows replaced, in a real browser | Chromium at 1280, 375 and 320 px, geometry and screenshots | held |
| Attack 9: the first read fails after a Retry has loaded the account | vitest, saved repro "finding 3" | held |
| Attack 10: a change made before a read that succeeds | vitest, saved repro "finding 4" | held |

**Overall:** The ticket's main path holds in a real browser: the notice appears in full at three widths, the rows stay, and no write is sent. Two LOW breaks remain. A repeated notice can be cut short or lost because it reuses one toast id, and pressing the option already on says a change was lost when there was none. Neither blocks the PR.

## Confirmed Issues
### 1. A second change can lose its notice, or show it only briefly on a phone — LOW
- **Location:** `src/app/_frontend/reader.tsx:3151-3154`
- **Attribution:** introduced. The base has no notice at all: `git show a2428d4:src/app/_frontend/reader.tsx | grep -c account-not-loaded` prints 0. `reportUnsentPref` arrived in `4bdfda2` (riverbed#7 Say so when a changed setting cannot be saved because the settings did not load).
- **Real-world trigger:** the account read failed, the user changes the layout, reads the notice, then tries another setting. On a phone or tablet, a second change 5 s later keeps its notice for about 1.4 s in place of 6. On any device, a second change in the roughly 200 ms while the first notice closes shows nothing. LOW because the same message was on screen just before, and the control does not move.

**Evidence**
```ts
    toast.error('Your account did not load, so this change was not saved. Refresh the page to try again.', {
      id: 'account-not-loaded',
      duration: 6000,
    })
```
**Failure mode** — Two mechanisms, one cause, the constant id.
- Closing: sonner keeps a closing toast in its list for 200 ms. A raise on the same id updates that closing entry, which is then removed. In Chromium, a change pressed as the notice began to close showed no notice at all three widths.
- Coarse pointer: `src/components/ui/sonner.tsx:132` does not restart its timer when id, type, duration and text are all unchanged, so the second notice ends on the first one's deadline. In Chromium it stayed 1473 ms at 375 px and 1436 ms at 320 px after the second press. At 1280 px with a fine pointer it stayed 5969 ms, which is correct.

**Recommended fix** — A new id for each raise, with the standing one dismissed first, as `raiseRedditScheduleNotice` does at `reader.tsx:696`.
```diff
   const currentUserReadRef = useRef<Promise<boolean> | null>(null)
+  const unsentPrefNoticeSeqRef = useRef(0)
```
```diff
     if ((await currentUserReadRef.current) !== false) return
+    toast.dismiss(`account-not-loaded-${unsentPrefNoticeSeqRef.current}`)
     toast.error('Your account did not load, so this change was not saved. Refresh the page to try again.', {
-      id: 'account-not-loaded',
+      id: `account-not-loaded-${(unsentPrefNoticeSeqRef.current += 1)}`,
       duration: 6000,
     })
```
This diff was tried through a vitest transform, with no change to `src/`, together with the finding 2 diff. All three finding 1 tests and all 85 page tests passed.

**Remediation brief**
- **Design intent:** a preference change that cannot be sent because the current-user read failed says so when it is made. The toaster has two clocks: sonner's own, and a touch timer in `src/components/ui/sonner.tsx` for coarse pointers. `src/app/_frontend/kickWarning.ts` explains why a reused id can swallow a notice.
- **Full surface:** `src/app/_frontend/reader.tsx:599` (the new ref sits beside it) and `:3149-3155`. Both callers, `:3177` and `:3218`, go through this one function. Add the tests to `src/app/_frontend/readerPage.test.tsx`, in `a setting changed while the current-user read has failed`.
- **Must preserve:** one notice on screen at a time, including four changes made before the read fails (`says once that %s was not saved` in `readerPage.test.tsx`), the approved wording, the 6 s duration, and the wait on `currentUserReadRef`. The constant id is dropped on purpose; no code or gate outside `docs/reviews/` names it. Dismissing an id that was never raised does nothing, so the first raise is safe. If the dismiss fails, the old notice still closes on its own timer.
- **Do not touch:** the timers in `src/components/ui/sonner.tsx` and `src/components/ui/touchAutoDismiss.ts`. Not restarting on unchanged content is deliberate there.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-7/repro/adversarial.vitest.config.ts --root .` gives 3 failed now and must give 3 passed. Then run `pnpm exec vitest run src/app/_frontend/readerPage.test.tsx src/components/ui/touchAutoDismiss.test.ts` and `pnpm exec tsc --noEmit`, since the trial did not type-check the diff.

### 2. Pressing the option that is already on says a change was not saved — LOW
- **Location:** `src/app/_frontend/reader.tsx:3177` and `:3218`
- **Attribution:** introduced. On the base both lines were `if (!userId) return`, which said nothing. `git log -S'reportUnsentPref()' a2428d4..HEAD -- src` names `4bdfda2`.
- **Real-world trigger:** the account read failed and the user presses List while List is on. LOW because nothing is lost and the account did fail to load. Only the "this change was not saved" part is wrong.

**Evidence**
```ts
    if (!userId) return reportUnsentPref()
```
**Failure mode** — With `/api/users/me` answering 500, pressing `layout-list`, `density-comfortable`, `mode-triage` or `reader-theme-light` while it is already on raises the notice. Four of four failed in the run.

**Recommended fix** — Report only a real change. `AccountPanel.tsx:257` already ignores a press that changes nothing.
```diff
@@ mutatePref
-    if (!userId) return reportUnsentPref()
+    if (!userId) return next === current ? undefined : reportUnsentPref()
@@ setTheme
-    if (!userId) return reportUnsentPref()
+    if (!userId) return next === pref ? undefined : reportUnsentPref()
```
Tried with the finding 1 diff: the four saved tests and all 85 page tests passed.

**Remediation brief**
- **Design intent:** the notice reports a lost change. `current` and `pref` are the values the control shows, seeded by the server on load, so they are right even when the later account read fails.
- **Full surface:** `reader.tsx:3177` (layout, density and reading mode) and `reader.tsx:3218` (theme). These are the only two callers of `reportUnsentPref`.
- **Must preserve:** pressing an option that is off still reports on every press, since the control does not move (`says once that %s was not saved` in `readerPage.test.tsx`). With an account loaded, pressing the option already on still sends its write. This fix leaves that path alone.
- **Do not touch:** the `if (!userId) return` lines in `setPasskeyPromptFlag` (`:2577`) and `reloadPref` (`:3115`). Neither can be reached with no account loaded (see below).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-7/repro/unsaved-settings.vitest.config.ts --root . -t "finding 2"` gives 4 failed now and must give 4 passed. The file's "finding 3" and "finding 4" tests stay red after this fix. Both are dismissed below.

## Reviewed and Dismissed
- held: a change at 5, 6.2, 6.3, 6.4 or 10 s after the first, with a fine pointer, shows a full notice (vitest), and a change well after the first notice closed shows one in Chromium at all three widths.
- held: a 401, an HTML 200, an empty 200 and a dropped request each raise the notice and keep the rows (vitest). The branch's own tests cover the 500.
- held: after a Retry that loads the account, a change is sent to `/api/users/u1` and raises nothing (vitest).
- held: four changes made while the read is out raise one notice when it fails, and the theme buttons stay usable (vitest).
- held: with the account read failed, no passkey prompt appears, so there is no answer to lose (vitest). `reader.tsx:2630` is the only place that starts the count outside the prompt itself.
- held: in Chromium at 1280, 375 and 320 px the whole message is inside the toast and the screen with no clipping, the four rows stay, no PATCH is sent and no page error is thrown.
- held: when a Retry loads the account and the first read then fails, a change made before the Retry still raises the notice (saved repro "finding 3"). The change was lost because the read it waited for failed, and the notice is the only sign of that. Hiding it would bring back a silent loss.
- held: a change made before a read that succeeds is dropped with no notice (saved repro "finding 4"). The ticket covers a failed read only, and the branch's test `does not say so for a change made before a read that succeeds` pins this. The base drops it too, so it is pre-existing and untouched, and a candidate for its own ticket.
- cleared: `reader.tsx:3150`, a read that never answers raises nothing, because it has not failed. The notice follows when the browser gives up on it.
- cleared: `reader.tsx:2659-2666`, the stored promise turns a rejection into `false`, so `reportUnsentPref` cannot reject into the `void onChange(opt)` at `ReaderToolbar.tsx:42`.
- cleared: `reader.tsx:3115`, `reloadPref` cannot run with no account, because `mutatePref` returns first at `:3177`.
- cleared: `reader.tsx:2609-2611`, an answer with no user goes to `/login`, so no notice is due.
- cleared: `AccountPanel.tsx:174-202`, the account page reads the user itself and shows its own failure, so its settings do not depend on the reader's read.
- cleared: `DemoPage.tsx:1508-1517`, the demo passes its own setters and does not use the changed functions.
- cleared: `reader.tsx:3151`, the message has no em-dash. Empty, huge or malformed input does not apply, because each control sends one of a fixed set of values.
- not run: Nick's approval of the wording cannot be tested. Commit `981d39f` (riverbed#7 Name the account in the message, the wording Nick approved) records it, and the issue has no comment that does.

## Verdict
Two proven breaks, both LOW: findings 1 and 2. No MEDIUM or higher, so nothing here blocks the merge. Both are follow-ups, and one small commit each closes them.
