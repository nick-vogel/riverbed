# Pre-PR review: riverbed#44 Fix gate waits that don't hold and small test leftovers

**Branch:** `riverbed-44-gate-waits` vs `origin/main` (merge-base `38903d7a5d00eec1fbfa89a1355bc140e0ccbecf`)
**Reviewed at:** HEAD `e97d48b33500c421119b02ac388016d9be42ffa6` (riverbed#44 Count outbox reads in every collection), no uncommitted changes, 52 files, +210 / −173
**Reviewed against:** nick-vogel/riverbed#44, the text of PR #47, the low findings in `docs/reviews/riverbed-28`, `-30`, `-34` and `-35` (PRs #29, #31, #36, #37), `CLAUDE.md`, `.claude/rules/`, the global rules. First review of this branch (`--fresh`).
**Date:** 2026-12-28
**Reviewer:** 1 code-review agent (gate scripts and docs) + verify pass. The orchestrator read the unit test half.

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Unit suite | `pnpm exec vitest run` | 130 files, 1769 tests, pass |
| Typecheck, lint | `pnpm typecheck`, `pnpm lint` | pass |
| Static gates | `emdash-oracle`, `module-boundary`, `capture-consumers`, `optimistic-sources` | 4 of 4 pass |
| Every wait uses its timeout | syntax-tree scan of all 187 script files: 40 `waitForFunction` calls | none passes options as the second argument, none has a promise as its predicate |
| Restored unit rules | the six matching patches in `docs/reviews/riverbed-28/repro`, one at a time in a scratch checkout | the expected test fails for each |
| Shared fakes | owner clause dropped from the OPML export; job id not written by the poll | the export test fails; both provenance tests fail |
| Poll fake snapshot | base fake with `stale-rate-limit-mark.patch` | the new test passes there, so the snapshot change is what lets it catch the break |
| Converter check | `repro/video-entry-unscanned.sh` from review 34, and the new unit case against the base gate | 0 for the clean tree, 1 for all four bad places; the new case fails on the base gate |
| Checkout path with a space | the three source scans in a copy under a spaced folder | 49 tests pass |
| Outbox read counter | the gate's filter against one read of each kind in a throwaway database | counts find, aggregate, count and distinct. Leaves out `getMore` and writes |
| Changed browser gates, live | one at a time on this lane's server, analytics sent to a discard address | pass: `waitlist-anchor`, `analytics`, `reddit-refresh-notice`, `outbox-render`, `pwa-shell`, `video-embed`, `demo-optimistic`, `demo-reading`, `demo-chrome`, `mobile`, `blog`, `swipe-feedback`, `sheet-swipe`, `refresh-read`, `features`, `waitlist`, `dot`, `post-limit`, `keyboard`, `templates` (one run each), `read-answers` (5 of 5) |
| `gate-analytics` first run | without `VITE_OPENPANEL_API_URL` in the gate's own environment | 2 configuration failures caused by this review's command. "Exactly one demo_start" passed. All pass with the variable set |
| `gate-favicons` | live | fails only on the URL check, as the PR says |
| Waitlist landing wait | `repro/waitlist-no-hydration.mjs` on the real gate | the gate passes, finding 1 |
| Toast helper | `repro/toast-dismissed-mid-read.mjs`, plus 60 dismissals at random moments | forced: throws. Random, on an idle page: 0 of 60, finding 2 |
| Payload claims in item 20 | read in the installed `4.0.0-beta.15` | hold, with two wording problems in finding 5 |
| Recommended fixes | `repro/recommended-fixes.patch` in a scratch checkout | see findings 1, 2 and 4 |
| `gate-retirement` | only a comment changed | not run. `node --check` passes |
| `gen-brand-assets`, `seed-blog-posts` | all eight `tile` callers pass `frac`; nothing uses `italic` | read and `node --check` only |
| Outbox break, late-image and late-worker breaks from the PR table | need app edits in this worktree | not repeated. Taken from the PR text |

**Overall:** The branch does what it says. The waits hold, the changed gates pass, and every restored rule goes red when its code is broken. No finding is above LOW. The main gap is the fourth item of the issue: some listed low findings are still open, and the reason the PR gives for part of them no longer holds.

## Approach decisions
- A wait that runs out is a named failure, never a swallowed one. Precedent: `demo-optimistic` and `video-embed` turn the wait into a true or false value and assert it.
- A gate reads a toast's type and text in one page read. Precedent: `scripts/gate-refresh-read.mjs:268` and `scripts/gate-feeds-add.mjs:176`.
- `gate-favicons` stays red until Payload keeps the name or the app stops depending on it. Its comments must say so.
- A stand-in names only a gate that checks the rule, or gives the manual step. Precedent: `src/test/pollCyclePayload.ts`.
- `evaluateWhere` reads every clause before it answers, so an operator it does not model always throws.

## Confirmed Issues

### 1. The waitlist gate passes when its landing wait runs out — LOW
- **Location:** `scripts/gate-waitlist-anchor.mjs:77-105`, asserted at `:128-130`, `:148-150` and `:165-167`
- **Attribution:** introduced by `37865c0` (riverbed#44 Make the waitlist anchor gate wait for the landing).
- **Real-world trigger:** the home page stops hydrating, or React renames the internal key the wait looks for. The browser's own jump to the fragment can still put the box in view. LOW: a visitor still lands in the right place in the case that was run, so no wrong landing is hidden there.

**Evidence**
```js
      undefined,
      { timeout: LANDING_MS },
    )
    .catch(() => {})
  return page.evaluate(() => {
```
**Failure mode:** the wait asks for a hydrated box, in view, still for half a second. The checks after it ask only for path, presence and "in view". With every script on `/` blocked, all three waits run out (51 seconds in place of 27) and the gate prints PASS. The comment above says "the assertions report where it stopped", which is not true here.

**Recommended fix** (in `repro/recommended-fixes.patch`)
```diff
-  await page
+  const settled = await page
     .waitForFunction(
@@
-    .catch(() => {})
-  return page.evaluate(() => {
+    .then(() => true)
+    .catch(() => false)
+  const measured = await page.evaluate(() => {
@@
   })
+  return { ...measured, settled }
 }
@@
+  assert(desktop.settled, 'desktop CTA landing hydrates and stops moving in view')
@@
+  assert(banner.settled, 'AC 19: the banner CTA landing hydrates and stops moving in view')
@@
+  assert(mobile.settled, 'mobile CTA landing hydrates and stops moving in view')
```
Run live: the fixed gate passes on the current app, and fails on exactly these three lines with the scripts blocked.

**Remediation brief**
- **Design intent:** the box moves after the first paint, because the browser scrolls, hydration shortens the page and the router scrolls again. A measurement counts only after that has finished.
- **Full surface:** `scripts/gate-waitlist-anchor.mjs`: `landing` and its three callers.
- **Must preserve:** the path, presence and viewport checks, which say where a bad landing stopped. The measurement must still run after a failed wait. `false` also covers a wait that throws for another reason, such as a closed page, and the measurement then throws into the gate's own `catch`.
- **Do not touch:** the 500 ms and 15 second values.
- **Proof:** start the lane's server with `ALLOW_LOOPBACK_FETCH=1 PAYLOAD_SECRET=lane-only BETTER_AUTH_SECRET=lane-only-ba CRON_SECRET=lane SMTP_HOST=localhost REGISTRATION_OPEN=true VITE_OPENPANEL_CLIENT_ID=lane VITE_OPENPANEL_API_URL=http://127.0.0.1:9/api MONGODB_URL="$(pnpm -s lane | awk '$1 == "database" { print $2 }')" node scripts/dev.mjs`. Then `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node --import ./docs/reviews/riverbed-44/repro/waitlist-no-hydration.mjs scripts/gate-waitlist-anchor.mjs` exits 0 now and must exit 1. Without `--import` it must exit 0.

### 2. The read-answers gate can crash on a correct build when a toast closes at the wrong moment — LOW
- **Location:** `scripts/gate-read-answers.mjs:157-164`
- **Attribution:** pre-existing, untouched. The helper is the same at the merge-base. The PR names it under "Needs another PR", and this review confirms the cause.
- **Real-world trigger:** case C dismisses a loading toast while the helper polls for it. The PR saw 1 crash in 3 runs. This review saw 0 in 5. LOW: it fails loudly and no reader of the app meets it.

**Evidence**
```js
    if ((await t.count()) > 0) {
      const type = await t.getAttribute('data-type')
      if (type !== 'loading') return (await t.textContent())?.trim() ?? ''
```
**Failure mode:** the toast is there for `count()` and gone for `getAttribute()`. Playwright then waits 30 seconds for it to return and throws, which ends the gate before its last checks and its cleanup call.

**Recommended fix** (in `repro/recommended-fixes.patch`)
```diff
-    const t = page.locator('[data-sonner-toast].riverbed-read-toast').first()
-    if ((await t.count()) > 0) {
-      const type = await t.getAttribute('data-type')
-      if (type !== 'loading') return (await t.textContent())?.trim() ?? ''
-    } else if (Date.now() > deadline - timeoutMs + 1200) {
-      // The toast is GONE and enough time has passed that it existed and left.
-      return null
-    }
+    const t = await page.evaluate(() => {
+      const el = document.querySelector('[data-sonner-toast].riverbed-read-toast')
+      return el && { type: el.getAttribute('data-type'), text: el.textContent?.trim() ?? '' }
+    })
+    if (t && t.type !== 'loading') return t.text
+    // The toast is GONE and enough time has passed that it existed and left.
+    if (!t && Date.now() > deadline - timeoutMs + 1200) return null
```
The comment line is the existing one, moved. The fixed gate passed 2 of 2 live runs.

**Remediation brief**
- **Design intent:** the helper answers with the first settled toast on the read axis, or null when the toast left without settling. One read of the page cannot see half of each state.
- **Full surface:** `scripts/gate-read-answers.mjs:157-164`. Cases A, B and C all call it.
- **Must preserve:** the newest toast wins (`querySelector` takes the first match, as `.first()` did), the 1200 ms grace before null, the 50 ms pause, and null at the deadline.
- **Do not touch:** the new loading check at `:229-232`. See the dismissed line on its fixed sleep.
- **Proof:** `node docs/reviews/riverbed-44/repro/toast-dismissed-mid-read.mjs` exits 1 now and must exit 0. It needs no server. Then run the gate.

### 3. Comments still say one option keeps a favicon's URL, and this branch proved it does not — LOW
- **Location:** `scripts/gate-favicons.mjs:259-264`, `src/lib/faviconResolverReddit.test.ts:248-252` and `:260`, `src/lib/faviconResolver.ts:231-240`, `src/app/app-favicons.ts:69-78`
- **Attribution:** pre-existing, exposed. The two app comments and the gate comment are older. `c5822c1` (riverbed#44 Correct comments in the unit tests) edited the test comment and kept the claim. `414cfd3` (riverbed#44 Write down why gate-favicons is red) recorded the opposite in the docs.
- **Real-world trigger:** someone runs the red gate, reads the note above the failing line, and looks for a missing `overwriteExistingFiles` that is already there. LOW: no page draws a favicon today (nick-vogel/riverbed#8).

**Evidence**
```js
// than observed. This is the assertion that observes it: without
// `overwriteExistingFiles: true` on the byte-carrying update in
// `revalidateDomain`, Payload writes the replacement to `<domain>-1.ico` and
```
**Failure mode:** the live run gives `arstechnica.com.ico → arstechnica.com-1.ico` with the option set. `app-favicons.ts` says the URL is "stable across a refetch and that failure is gone". Someone who trusts that could lengthen the cache time, and a cached entry would then point at a deleted file for longer.

**Recommended fix:** comments only.
- `gate-favicons.mjs`: "This is the assertion that observes it. EXPECTED RED on `payload@4.0.0-beta.15` with local storage: Payload renames the file even though `revalidateDomain` passes `overwriteExistingFiles: true`. Item 20 in `docs/payload-v4-feedback.md`."
- `faviconResolverReddit.test.ts:248`: say the test guards what the resolver asks for, and that beta.15 ignores the request while local storage is on, so the URL still changes there.
- `faviconResolver.ts:231`: replace "the ONLY thing keeping a favicon URL stable across a refetch" with the same fact, and keep the paragraph on why overwriting is safe here.
- `app-favicons.ts:69`: say the short cache time covers a changed URL again on beta.15, as well as changed bytes.

**Remediation brief**
- **Design intent:** `revalidateDomain` asks Payload to reuse the name. In beta.15 that works only with local storage off. The option stays, because the request is right and Payload may honour it later.
- **Full surface:** the four sites above. `git grep -n overwriteExistingFiles -- src scripts` lists them. The two app files need a comment change only. If this PR must stay free of `src/app` and `src/lib` source files, put those two in the follow-up for app comments and say so in the PR.
- **Must preserve:** the option itself, the `max-age=300` value, the assertion in the gate, and the test's check that the option is sent.
- **Do not touch:** `docs/payload-v4-feedback.md:393-452`, a dated record of an earlier version.
- **Proof:** `git grep -nE "stable across a refetch|that failure is gone|ONLY thing keeping" -- src scripts` prints three lines now and must print none.

### 4. Some low findings from the listed reviews are still open without a reason that holds — LOW
- **Location:** the nine sites under Full surface
- **Attribution:** pre-existing, untouched. The issue's last item asks that they are "fixed, or closed with a reason".
- **Real-world trigger:** someone changes the poll outcome code, runs `gate-poll` because the test file says it is the proof, and takes a green run as cover. LOW: test and tooling only.

**Evidence and failure mode**
- **Never mentioned:** review 28 ("Open, not introduced by this round") lists three test files that credit a gate with a rule it does not check. `gate-poll.mjs` never reads `poll-outcomes`. `gate-reddit-subreddit-add.mjs` checks the placeholder title at add time and never polls, so it cannot see the correction. The same list has `evaluateWhere`, which skips an operator it does not know once an earlier clause has decided the answer.
- **Reason expired:** the PR leaves four files because "#41 and #43 were changing" them. Both merged before this merge-base.
- **No reason:** three `mode` values in `access-matrix.mjs` "wait for a later PR". The subscriptions collection has no `mode` field.

**Recommended fix**
- `src/lib/pollOutcome.test.ts:29-31` and `src/lib/jobTasksPollOutcome.test.ts:64`: "No gate reads the row's status and counts. By hand: run a cycle through `GET /api/payload-jobs/run` and read the `poll-outcomes` row."
- `src/lib/pollFeedsSubredditTitle.test.ts:28-29`: "`gate-reddit-subreddit-add.mjs` checks the placeholder and never polls, so no gate covers the correction. By hand: add a subreddit, run a cycle that answers 200, and see `feeds.title` change to the feed's own title."
- `src/test/evaluateWhere.ts`: read every clause before answering, with three new cases in its test. Both are in `repro/recommended-fixes.patch`. The new cases fail on the current helper, and 59 of 59 tests in the four files that use it pass with the change.
- `scripts/gate-cold-arrival.mjs:12`, `src/app/_frontend/reader/optimisticMutation.test.ts:14`, `CLAUDE.md:188` and `.github/workflows/ci.yml` (the "`--ac27-only` IS GONE" paragraphs): the wording in review 34 finding 6, review 28 finding 11 and review 30 finding 5.
- `scripts/access-matrix.mjs:155,156,660`: drop `mode`.

Or close any of them in the PR text with a reason that holds today.

**Remediation brief**
- **Design intent:** `.claude/rules/no-test-database.md`: a stand-in names the gate that covers its limit, and where none does, says so and gives the manual step. The query reader throws on what it does not model, so a widened query cannot pass unseen.
- **Full surface:** `src/lib/pollOutcome.test.ts:29`, `src/lib/jobTasksPollOutcome.test.ts:64`, `src/lib/pollFeedsSubredditTitle.test.ts:28`, `src/test/evaluateWhere.ts:17-47` with its test, `scripts/gate-cold-arrival.mjs:12`, `src/app/_frontend/reader/optimisticMutation.test.ts:14`, `CLAUDE.md:188`, `.github/workflows/ci.yml`, `scripts/access-matrix.mjs:155,156,660`.
- **Must preserve:** in `evaluateWhere`, an empty `and` matches all and an empty `or` matches none (pinned by its test). In `access-matrix.mjs:156`, the `user: r1Id` value, which is the point of that request. In `ci.yml`, one sentence on when the step fails.
- **Do not touch:** `CaptureTemplates.ts`, `reader.tsx` and `pollFeeds.ts`. The PR's reason for those, that they are app files, holds.
- **Proof:** `git grep -n "poll-outcome" -- scripts/gate-poll.mjs` prints nothing, which shows the claim is wrong today. After: `git grep -nE "gate-poll.mjs. is the end-to-end proof|operator can read is .scripts/gate-poll|is the covering step: it adds a" -- src/lib` and `git grep -nE "mode: '(river|triage)'" -- scripts` print nothing, and `pnpm exec vitest run src/test/evaluateWhere.test.ts` passes with the three new cases.

### 5. Comment hygiene — LOW (aggregated)
- `scripts/gate-waitlist-anchor.mjs:51-52` — "It settles in about 1.2 seconds on a warm server; the rest is room for a cold one to compile `/`" → "Room for a slow connection." (no source for the number, and the gate loads `/` before any click, so it is already compiled)
- `scripts/gate-waitlist-anchor.mjs:68-69` — "a landing that scrolled 215px past the heading still overlapped" → "a landing scrolled past the heading still overlaps" (`37865c0` records 296px and a top of -216px)
- `scripts/gate-sheet-swipe.mjs:291` — the edited line runs past the rest of the block → re-wrap it
- `scripts/gate-pwa-shell.mjs:68-69` — "so it never waited here" → "so it would not wait" (it tells the history of the old code)
- `src/lib/opmlExport.test.ts:276` — "The evaluator models only the operators this query uses and throws on any other" → "The shared evaluator throws on any operator it does not model" (it models six, and this query uses one)
- `docs/payload-v4-feedback.md:1146` — "and one correction" → name it: the paragraph above says `getSafeFilename.js` excludes the document ID, and `buildUploadOutput` passes no ID for local storage. Add the call that was used, because this file asks for entries others can repeat
- `docs/payload-v4-feedback.md:1152` — "puts that folder in the URL" → "puts that folder in the URL when files are served directly (`generateFileURL`, as here, or `disablePayloadAccessControl`)". The default route adds only the prefix

## Needs Further Investigation
None.

## Reviewed and Dismissed
- The shorter timeouts are too tight for a busy machine: every changed wait passed here in one run each, on a busy machine. The last load average sampled before the short-timeout gates ran was 189, on 14 cores.
- The open reader page adds reads to the outbox count: its only timed read on that view fires 120 seconds after the page opens, and the whole gate took 15 seconds. The 4 second outbox poll runs only in the Outbox view.
- The outbox filter leaves out `getMore`: a page holds 50 rows, below Mongo's first batch of 101.
- The StrictMode swap in `gate-analytics` can stop matching: the count then goes back to two and the gate goes red, as its comment says.
- The StrictMode swap hides a real double send: a second `track` call still counts, because only the development-only second effect run is removed.
- `gate-pwa-shell` accepts a worker that is still installing: the check names registration, and the gate accepted the same states before.
- The new loading check in `gate-read-answers` follows a fixed 350 ms sleep: the toast is raised in the tap's own handler, and the check passed 5 of 5 runs, the first with the load average at about 200 on 14 cores.
- The waitlist check ignores the sticky header: the section keeps a 96px scroll margin and landed at 96px in all three legs, and its own padding keeps the heading clear.
- The toast removals dropped from `gate-swipe-feedback`: each sat beside a full page load, and the gate passes.
- `gate-blog` dates its post today: every seeded post is older, nothing filters on the date, and the second post still gives a neighbour.
- The three names `lane.mjs` no longer exports: nothing else in `scripts/` uses them.
- `jobProvenance`'s `findByID` returns the stored row, not a copy: neither test reads a feed after a write.
- The demo retry rule is not restored: #43 made a demo retry do nothing, and the PR says so.

## Minor / nits
- `scripts/gate-retirement.mjs:2404-2407` describes a missing guard. Adding `I_TICK_MS > 0` to the check below would remove the need for the note.
- `scripts/gate-outbox-render.mjs`: if a poll throws, the lane's database keeps profiling on. Already a nit in review 35.

## Test quality
Tests added: 4 (`tokenLabel`, `feedScheduleCopy`, `pollFeedsRedditSchedule`, one `capture-consumers` case). Tests strengthened: 3 (`pollFeedsRateLimit`, `redditSchedule`, `run-child`). The branch changes no app code, so the unit tests are green on the base source by design, and the break patches were used in its place. All seven go red on the break they name. The `capture-consumers` case is red against the base gate. Tautology shapes found: 0. Removal tests found: 0.

## Before opening the PR
PR #47 is already open, so read this as "before merging".
- **CI readiness:** typecheck, lint, the unit suite and the static gates pass here. All checks on the PR are green at this HEAD.
- **Commit hygiene:** the tree is clean apart from this folder. Commit it as `riverbed#44 pre-PR review 1`.
- **PR text:** the reason for leaving the files #41 and #43 touched is out of date (finding 4).
- **Likely reviewer asks:** whether the reader suite may stay red on `gate-favicons`, and where that is tracked once this issue closes.

## Verdict
**Ready, with follow-ups.** 0 CRITICAL, 0 HIGH, 0 MEDIUM, 5 LOW. No finding blocks the merge on severity. Finding 4 is the one to settle first: the issue's last item is met only when each entry is fixed or has a reason in the PR. Findings 1, 3 and 5 are small and sit in files this branch already edits. Finding 2 can stay the follow-up the PR names.

## Remediation: 2026-12-28

Scope for this round: all five findings. LOW fixes were approved for this branch.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | `37e3342` the waitlist gate passed when its landing wait ran out | red to green: with scripts blocked by `repro/waitlist-no-hydration.mjs` the gate exited 0 and now exits 1, on exactly the three new lines. It passes on the unbroken app | 0 | proved by execution |
| 2 (LOW) | `222a164` a toast closing between two reads crashed the read-answers gate | red to green: `repro/toast-dismissed-mid-read.mjs` exited 1 and now exits 0. The live gate passes, 1 run | 0 (one moved) | proved by execution |
| 3 (LOW) | `4c6350a` comments said overwriteExistingFiles keeps a favicon's URL | the brief's grep printed three lines and now prints none. The test's two titles changed as well, because they made the same claim | 0 (four corrected) | read against `buildUploadOutput.js` |
| 4 (LOW) | `f4e19ba` listed low findings were still open without a reason that holds | red to green: three new cases in `src/test/evaluateWhere.test.ts`. 59 of 59 tests pass in the four files that use the helper. The brief's `src/lib` grep prints nothing. `ci.yml` parses to the same content | 0 (seven corrected) | proved by execution. `scripts/access-matrix.mjs` closed, see below |
| 5 (LOW) | `417f18a` comment and doc corrections | text only. The script added to `docs/payload-v4-feedback.md` was run as written and prints the two names it states | 0 (five corrected) | not applicable |

After the last fix: 1,772 unit tests, typecheck and lint pass. So do `waitlist-anchor`, `pwa-shell`, `cold-arrival` and `sheet-swipe` live, one run each, and the static gates `optimistic-sources`, `emdash-oracle`, `module-boundary` and `capture-consumers`. `read-answers` ran once, after its own fix, and no later commit touches it. `gate-favicons` was not run: only a comment in it changed, and it stays red on the URL check.

No verify agent ran. Every finding is LOW, and each behaviour fix was proved by execution.

### Closed, not changed
- The three `mode` values in `scripts/access-matrix.mjs` (`:155`, `:156`, `:660`): Payload ignores the extra value, so nothing changes, and they go with the next change to that file. The brief's `mode:` grep over `scripts` still prints these three lines.
- The comments in `CaptureTemplates.ts`, `reader.tsx` and `pollFeeds.ts` stay out, as finding 4 says.

### Known regressions, deferred
None.
