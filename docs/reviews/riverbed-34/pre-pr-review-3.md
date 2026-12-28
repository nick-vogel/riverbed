# Pre-PR review: riverbed#34 Fix gate checks that can't fail, part 1 (adversarial)

**Branch:** `riverbed-34-gate-checks-1` vs `origin/main` (merge-base `d3c837d9497f33a6229a5afd27f0fa74293e143d`)
**Reviewed at:** HEAD `f08e016ee1820939a8fe989b1ea45d32e9f2c974` ("riverbed#34 pre-PR review 2") + 0 files with uncommitted changes, 32 files total, +787 / −293
**Reviewed against:** issue nick-vogel/riverbed#34 (its five acceptance criteria), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global rule `tests-can-go-red`. The findings in reviews 1 and 2 were not used.
**Date:** 2026-12-28
**Reviewer:** claude-opus-5-6 (effort level not visible to the session), adversarial pass

## What was verified and how

Live runs used three scratch copies of HEAD, each with its own derived port, database and Mailpit. App code was changed only in those copies. The machine was under heavy load from other work (load average about 80 to 180 on 14 cores).

| Check | Method | Result |
| --- | --- | --- |
| Setup: the changed gates at HEAD | All 26 changed gates run against a live server, plus `gate-c-limits` in both modes | 24 pass on the first or second run. `gate-favicons` and `gate-analytics` fail, see the next two rows. `gate-keyboard` died once on `socket hang up` and passed on the rerun |
| Setup: `gate-favicons` failure | HEAD's gate twice, the base version of the gate once, same app code | The same single failure each time: the replaced icon is saved as `arstechnica.com-1.ico`. Not caused by this branch's gate change. Seen only in the scratch copies, cause not found |
| Setup: `gate-analytics` failure | HEAD's gate twice on one lane, then the base version on that lane | `exactly one demo_start (got 2)` in all three. Not caused by this branch's gate change. A waitlist timeout appeared once and not again. A HEAD run on a second lane could not bind the gate's fixture port, because the base run held it, and was not used |
| Setup: new unit test | `scripts/lib/gate-capture-consumers.test.mjs` | 3 passed |
| Setup: a missing marketing page | `curl` on `/` before seeding and on an unknown slug | 404 both times, so the new status check in `gate-a11y` can fail |
| Setup: PR checks | Read from PR 36 | All six green. The full unit suite was not rerun here |
| Attack 1: mark-read refused by the server | `gate-mobile` unchanged, every `/app-items/mark` answered 500 | **Broke** |
| Attack 2: converter in video files outside `Walkthrough.tsx`'s flat imports | `gate-capture-consumers` on a scratch copy | **Broke** |
| Attack 3: import graph misses an edge | Compared with TypeScript's own resolver for the three `src/` entries | Held |
| Attack 4: comment stripping hides real code | Token count against the TypeScript printer for every file in the `104` scan | Held |
| Attack 5: menu added to Unsorted | App mutated, `gate-folder-kebab` | Held |
| Attack 6: `m` dead in Triage only | App mutated, `gate-keyboard` | Held |
| Attack 7: preference reconcile removed | App mutated, `gate-layout-coercion` | Held |
| Attack 8: queued write never sent | App mutated, `gate-optimistic-feeds` | Held |
| Attack 9: reader ignores the server-sent list | App mutated, `gate-cold-arrival` | Held |
| Attack 10: blog titles not rendered | App mutated, `gate-blog` | Held |
| Attack 11: limits after the trip run | `gate-c-limits trip` then `verify-persist` | Held |

**Overall:** Two breaks. The new mark-read check on the phone gate passes when the server refuses every mark, so it does not hold what its message says. The converter check still skips the two files Remotion starts from. The other mutations were each caught by the check that names them. Fix finding 1 before the merge.

## Confirmed Issues

### 1. The phone gate says marking read works when the server refuses every mark — MEDIUM
- **Location:** `scripts/gate-mobile.mjs:186-194`
- **Attribution:** introduced. The base clicks the button and asserts nothing about it (`git show d3c837d:scripts/gate-mobile.mjs | grep -n 'flow 3'` finds nothing). `git log -S'flow 3: marking the open article' d3c837d..HEAD` names `5d99303` ("riverbed#34 reader gates: assert the step each check depends on").
- **Real-world trigger:** a change breaks the mark-read endpoint, or the request the sheet sends to it. The reader paints the new label before the answer arrives, so this gate stays green. MEDIUM because the check claims coverage the branch does not have, and AC 1 of the issue says breaking the named thing must turn it red. `gate-keyboard` does read the server's unread count, so the endpoint itself is not wholly uncovered.

**Evidence**
```js
await page.click('[data-testid="article-sheet"] [data-testid="mark-read-top"]')
await sleep(300)
const labelAfterMark = await markLabel()
assert(
  labelBeforeMark === 'Mark read' && labelAfterMark === 'Mark unread',
```
**Failure mode** — every `POST /app-items/mark` answered 500 → `ok: flow 3: marking the open article read works at 375px`, gate exit 0. Executed twice: once with the route itself changed to answer 500, once with the preserved repro.

**Recommended fix** — validated in a scratch copy: green on a healthy server, and `FAIL: flow 3: the server stores the mark at 375px (unread true -> true)` with marks refused.
```diff
 const labelBeforeMark = await markLabel()
+const storedUnread = async () => (await ctx.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())).items.some((i) => i.id === firstId)
+const unreadBeforeMark = await storedUnread()
 await page.click('[data-testid="article-sheet"] [data-testid="mark-read-top"]')
 await sleep(300)
 const labelAfterMark = await markLabel()
 assert(
   labelBeforeMark === 'Mark read' && labelAfterMark === 'Mark unread',
-  `flow 3: marking the open article read works at 375px (label ${labelBeforeMark} -> ${labelAfterMark})`,
+  `flow 3: the mark control flips at 375px (label ${labelBeforeMark} -> ${labelAfterMark})`,
 )
+let unreadAfterMark = await storedUnread()
+for (let i = 0; i < 20 && unreadAfterMark; i++) {
+  await sleep(250)
+  unreadAfterMark = await storedUnread()
+}
+assert(unreadBeforeMark && !unreadAfterMark, `flow 3: the server stores the mark at 375px (unread ${unreadBeforeMark} -> ${unreadAfterMark})`)
```
**Remediation brief**
- **Design intent:** marks are optimistic. `mark` in `src/app/_frontend/reader.tsx:3156` paints the read state at call time and sends afterwards, so nothing on screen proves the server took it. Only a server read does.
- **Full surface:** `scripts/gate-mobile.mjs:186-194` only. `firstId` is already set at `scripts/gate-mobile.mjs:176`, and it is the item in the open sheet. The precedent for the server read is `totalUnread` at `scripts/gate-keyboard.mjs:226`.
- **Must preserve:** the label assertion, which covers the control itself, and `noHOverflow('after mark read in sheet')` straight after it. If the unread read itself fails, it throws and the gate exits non-zero, which is right.
- **Do not touch:** the app's optimistic paint. It is deliberate, and the issue allows no app behaviour change.
- **Proof:** with this lane's Mailpit (`pnpm mail:up`) and server (`ALLOW_LOOPBACK_FETCH=1 pnpm dev`) up, `node --import ./docs/reviews/riverbed-34/repro/refuse-marks.mjs scripts/gate-mobile.mjs` exits 0 now and must exit 1 after. `node scripts/gate-mobile.mjs` must stay at exit 0.

### 2. The converter check never opens the files Remotion starts from — LOW
- **Location:** `scripts/gate-capture-consumers.mjs:101-119`
- **Attribution:** pre-existing, exposed. The base scanned `video/Walkthrough.tsx` alone. This branch widened the scan and now states that every file each entry reaches is scanned (`7836d61`, "riverbed#34 pre-PR review 1 finding 2: the converter check missed re-exports and the video's own files"), which is not true of the video.
- **Real-world trigger:** someone imports the converter, or a module that reaches it, in `video/Root.tsx` or `video/index.ts`. LOW: the bundle is built only by the local `pnpm video:render`, so no visitor receives it. The nested-folder case below has no such file today.

**Evidence**
```js
const videoFiles = ['video/Walkthrough.tsx']
for (const file of videoFiles) {
  for (const s of specifiersOf(readFileSync(file, 'utf8')).filter((s) => s.startsWith('./'))) {
    const path = resolveTs(`video/${s.slice(2)}`)
```
`scripts/render-video.mjs:39` bundles from `video/index.ts`, which imports `Root.tsx`, which imports `Walkthrough.tsx`.

**Failure mode** — converter imported by `video/Root.tsx` or `video/index.ts` → gate exit 0. The same import in `video/Walkthrough.tsx` → exit 1. A file in a subfolder, such as `video/scenes/Intro.tsx`, is opened, but its `../../src/` imports are not followed, so `turndown` one module down also gives exit 0.

**Recommended fix** — validated in a scratch copy: exit 0 on the clean tree, exit 1 for all of the repro's bad cases, and the unit test's 3 cases pass.
```diff
 import { existsSync, readFileSync } from 'node:fs'
+import { dirname, join } from 'node:path'
```
```diff
-const videoFiles = ['video/Walkthrough.tsx']
+const localImportsOf = (file) =>
+  specifiersOf(readFileSync(file, 'utf8'))
+    .filter((s) => s.startsWith('.'))
+    .map((s) => resolveTs(join(dirname(file), s)))
+const videoFiles = ['video/index.ts']
 for (const file of videoFiles) {
-  for (const s of specifiersOf(readFileSync(file, 'utf8')).filter((s) => s.startsWith('./'))) {
-    const path = resolveTs(`video/${s.slice(2)}`)
+  for (const path of localImportsOf(file).filter((p) => p.startsWith('video/'))) {
     if (!videoFiles.includes(path)) videoFiles.push(path)
   }
 }
```
```diff
     ...videoFiles
-      .flatMap((file) => specifiersOf(readFileSync(file, 'utf8')))
-      .filter((s) => s.startsWith('../src/'))
-      .flatMap((s) => reachedFrom(resolveTs(s.slice(3)))),
+      .flatMap(localImportsOf)
+      .filter((p) => p.startsWith('src/'))
+      .flatMap(reachedFrom),
```
**Remediation brief**
- **Design intent:** the converter is server-only, and the gate proves no browser bundle reaches it. `measure-module-graph.mjs` walks `src/` only, so the gate walks `video/` itself and hands over at each `src/` import.
- **Full surface:** `scripts/gate-capture-consumers.mjs:24-26` (imports) and `:101-119`. Add a `video/Root.tsx` case to the `it.for` table in `scripts/lib/gate-capture-consumers.test.mjs:29-32`.
- **Must preserve:** the `'video/Walkthrough.tsx'` key and `bundled.includes(file)`, which now also proves the walk from `index.ts` reaches it. `CAPTURE_BUILDERS` reads that key. An import that resolves to no file must still throw at `readFileSync`.
- **Do not touch:** `scripts/measure-module-graph.mjs`. Its graph matched TypeScript's (see Reviewed and Dismissed).
- **Proof:** `sh docs/reviews/riverbed-34/repro/video-entry-unscanned.sh` prints exit 0 for `video/Root.tsx`, `video/index.ts` and `nested` now. After the fix those three print exit 1, and `none` stays at exit 0.

## Reviewed and Dismissed
- held: the import graph the converter check reads matched TypeScript's resolver exactly for `demo.tsx` (50 files), `readerFixtureAdapter.ts` (14) and `reader.tsx` (144).
- held: the comment stripper in `gate-demo-reading.mjs` removes no code from any file in the `104` scan. It drops 55 tokens from `readerFixtureAdapter.ts`, which that scan does not read, and the converter gate still finds its field there.
- held: with the folder menu enabled on Unsorted, `gate-folder-kebab` fails on `the Unsorted pseudo-folder has NO rename/delete kebab`.
- held: with `m` disabled in Triage only, `gate-keyboard` fails on `m marks the selected triage item read: unread 12 -> 12`, and nothing else.
- held: with the reconcile read removed, `gate-layout-coercion` fails on the new `B setup` check. Without it the run had no other failure.
- held: with queued writes dropped, `gate-optimistic-feeds` fails on the new `Case 7 setup` check and three more.
- held: with the server-sent list ignored, `gate-cold-arrival` fails with 1 failure.
- held: with no title rendered, `gate-blog` fails on `/blog lists the published post title`. Blanking only the card titles leaves it green, correctly: the checked post is the featured one.
- held: `gate-c-limits verify-persist` straight after `trip` finds the 5 emails and passes. The server was not restarted between them.
- cleared: `scripts/gate-demo-shell.mjs:156`, the removed theme click in `gate-demo-stateless` ran only when the toolbar control renders, and that gate fails when it does.
- cleared: `scripts/gate-account-delete.mjs:827` and `:883`, the passkey check removed from the identity case is held by the isolation case, which enrols one and requires a row first.
- cleared: `scripts/gate-kick-outcome-latency.mjs:262`, the removed "inside the window" check could not fail in practice, since the watcher's own loop stops at the same limit and `tJob !== null` is still asserted.
- cleared: `src/globals.css:159` and `:210`, the ember label change is the same colour in light theme and an existing text token in dark. It is a contrast fix, the branch's one visible app change.
- not run: `pnpm gate:reader` and `pnpm gate:demo` as whole suites, about 40 minutes on a loaded machine. Their suite files are unchanged by this branch, and the changed gates ran one by one.

## Verdict
Not ready to merge: one MEDIUM break (finding 1) blocks it. Finding 2 is LOW and a follow-up.

## Remediation (2026-12-28)
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `5554b3a` riverbed#34 pre-PR review 3 finding 1: the phone gate passed when the server refused every mark | red→green: `node --import ./docs/reviews/riverbed-34/repro/refuse-marks.mjs scripts/gate-mobile.mjs` exited 0 before and 1 after. `node scripts/gate-mobile.mjs` exits 0 after | 0 | proved by execution |
| 2 (LOW) | not worked | n/a | n/a | deferred: below MEDIUM, outside this pass |

After the fix: typecheck and lint clean, unit suite 1706 of 1706 passed.

## Approach decisions
- A gate check on an optimistic write reads the stored state back from the server and does not trust the label. Precedent: `totalUnread` in `scripts/gate-keyboard.mjs`.
