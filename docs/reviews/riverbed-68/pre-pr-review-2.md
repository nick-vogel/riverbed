# Pre-PR review: riverbed#68 run the new-items dot gate on the page's clock (adversarial)

**Branch:** `riverbed-68-dot-gate-clock` vs `origin/main` (merge-base `7103de3c1198f31a4252e3906bc94877e30cb3b4`, `Merge pull request #71 from nick-vogel/riverbed-69-run-several-gates`)
**Reviewed at:** HEAD `e2ebe18cb549ce8c2831b6933d16427079ce73e6` (`riverbed#68 pre-PR review 1`), no uncommitted changes and no untracked files at the start, 8 files total, +228 / −114 (7 code, timings, and doc files, +152 / −114: `docs/lanes/README.md`, `scripts/gate-dot.mjs`, `scripts/gate-probe-poll.mjs`, `scripts/gate-probe.mjs`, `scripts/gate-reader-suite.mjs`, `scripts/gate-reader-timings.json`, `scripts/lib/page-clock.mjs`; prior review doc `docs/reviews/riverbed-68/pre-pr-review-1.md` skipped per skill)
**Reviewed against:** issue `nick-vogel/riverbed#68`, `CLAUDE.md`, and `.claude/rules/`
**Date:** 2026-12-29
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

All live gate runs used this lane's running dev server (`http://localhost:3046`), Mailpit (`http://localhost:8071`), and lane database (`mongodb://localhost:27019/riverbed-68-dot-gate-clock`), plus temporary local HTTP servers and reverse proxies in `mktemp -d` for fault injection and in-transit module mutation so the worktree stayed untouched.

| Check | Method | Result |
| --- | --- | --- |
| Setup: scripts unit suite | `pnpm exec vitest run scripts/lib/` | 23 files, 463 of 463 tests pass |
| Setup: typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Setup: typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Setup: baseline `gate-probe-poll` | `node scripts/gate-probe-poll.mjs` on branch HEAD | 10 of 10 assertions pass (exit 0, 23.6s) |
| Setup: baseline `gate-dot` | `node scripts/gate-dot.mjs` on branch HEAD | 49 of 49 assertions pass (exit 0, 15.4s, AC 9 dot at 117s page time) |
| 1. `pageClock.hold()` `+1000ms` jump without `answered()`, loop double-advance, and >1s stall race | Direct Playwright scripts against `scripts/lib/page-clock.mjs` (`docs/reviews/riverbed-68/repro/hold-unawaited-probe.mjs` plus stall and 5×`poll(1000)` probes) | **Broke** (LOW: 500ms of page time elapsed while a `hold()`-fired probe was in flight; 5×`poll(1000)` advanced 10,007ms while `elapsed()` reported 5,000ms; >1s stall threw `Cannot fast-forward to the past`) |
| 2. `pageClock` `inFlight` counter underflow on pre-existing request | Direct Playwright script against `scripts/lib/page-clock.mjs` (`docs/reviews/riverbed-68/repro/inflight-underflow.mjs`) | **Broke** (LOW: `inFlight` decremented to `-1`, so `advance(500)` returned in 5ms without waiting for a 1200ms probe) |
| 3. `gate-dot` AC 9 cadence boundary and missing dot | Proxy rewrites served `useNewItemsProbe.ts` for `STEADY_MS = 180s`, `130s`, `127s`, and `dotIsUp => false` | Held (180s, 130s, and missing dot all failed AC 9 and exited 1; 127s passed inside the intentional 5s `CADENCE_SLACK_MS` plus ~2.5s elapsed since Baseline's last probe, tighter than `$BASE`'s 20s slack) |
| 4. `gate-dot` later checks red-check mutations | Proxy rewrites served `useNewItemsProbe.ts` and `reader.tsx` for broken clearing (`sameQuestion => true`), stripped `windowFloor`, and removed AC 11 error toast | Held (all three broken builds failed their exact target assertions and exited 1) |
| 5. `gate-dot` hanging probe mid-run after 505 items seeded + Mongo cleanup | Proxy hangs `/app-reader/probe` once `windowFloor=` is present and inspects Mongo `dot.test` collections before and after | Held (aborted in 21.6s with 10s no-answer error, exited 1, ran `cleanup()`, left 0 items and 0 feeds in Mongo) |
| 6. `gate-probe-poll` hanging probe + browser teardown | Proxy hangs first `/app-reader/probe` request forever and inspects Chromium processes after exit | Held (exited 1 in 15.4s with 10s no-answer error; 0 `chrome-headless-shell` processes remained) |
| 7. `gate-dot` slow probe latency and transient probe errors | Proxy adds 600ms latency to all 23 `/app-reader/probe` requests, and separately injects HTTP 500 + abrupt TCP socket reset on the first two probes | Held (all 49 assertions passed in 27.3s and 13.9s with AC 9 dot at 117s page time) |
| 8. `gate-dot` broken `ACCEL_MS = 35s` under `poll(1000)` loops | Proxy rewrites `ACCEL_MS` to `35e3` in `useNewItemsProbe.ts` | Held (gate failed with 4 failures on the `probes >= 1` / `probes >= 3` liveness checks and exited 1; positive controls only saw the arrival because `20×poll(1000)` advances 40s, tracked under Finding 1) |
| 9. `gate-probe-poll` red-check mutations after `page-clock.mjs` refactor | Proxy rewrites `useNewItemsProbe.ts` for `STEADY_MS = 300s`, `ACCEL_MS = 10s`, and removed `onVisible` listener | Held (all three mutations failed their exact target assertions and exited 1) |
| 10. `pageClock` edge inputs (`advance` before `hold`, `0`, negative, non-multiple of `STEP_MS`) | Direct Playwright script calling `advance(300)` before `hold()`, `advance(0)`, `advance(-500)`, and `advance(300)` | Held (`advance(0)` and `advance(-500)` are safe no-ops; `advance(300)` runs a single 300ms step; calling `advance` before `hold` is outside the documented contract and no caller does it) |
| 11. `--fast --list` inclusion and invoking `gate-dot` from outside repo root | `gate-reader-suite.mjs --fast --list` with lane env set, plus `(cd / && node <repo>/scripts/gate-dot.mjs)` | Held (both `gate-dot.mjs` and `gate-probe-poll.mjs` are included in the 59-member `--fast` list; `gate-dot.mjs` from `/` passed 49 of 49 in 13.1s) |
| 12. Service worker activity and AC 11 error toast under `page.clock` | Proxy tracks `/sw.js` fetches during a full `gate-dot.mjs` run | Held (`/sw.js` served and active; AC 11 aborted unread request, recovered button, showed toast, and cleared dot on recovery) |
| 13. Scope boundaries, headers, and `CLAUDE.md` `void` policy | `git diff --name-status` against merge-base, diff grep for added `void` expressions, and inspection of headers in `gate-dot.mjs`, `gate-probe.mjs`, `gate-reader-suite.mjs`, `page-clock.mjs`, and `docs/lanes/README.md` | Cleared |
| 14. `gate-reader-timings.json` entry removals and `totalMs` | `git grep` of callers of `gate-reader-timings.json` and inspection of `scripts/gate-reader-suite.mjs` | Cleared |

**Overall:** Every acceptance criterion of `riverbed#68` holds under live execution: `gate-dot.mjs` passes all 49 assertions in ~15s at the real 120s steady cadence, `gate-probe-poll.mjs` passes all 10 assertions in ~24s, every tested broken-build mutation turns its target assertions red, hanging probes abort cleanly with zero Mongo residue, and no files under `src/` or CI changed. Two LOW-severity defects were proved by execution in the new shared `scripts/lib/page-clock.mjs` helper (`hold()` firing timers without awaiting `answered()`, and `inFlight` counter underflow if a request started before `pageClock()` attached settles afterwards); neither causes a false pass or blocks merging, and both can ship as small follow-ups.

## Confirmed Issues

### 1. `pageClock.hold()` fast-forwards `+1000ms` without awaiting `answered()`, advancing page time while a probe is in flight (and doubling page time in `poll(1000)` loops) — LOW
- **Location:** `scripts/lib/page-clock.mjs:58-61` (and caller loops in `scripts/gate-dot.mjs:266-270,416-421,494-499,641-646`)
- **Attribution:** Introduced — `scripts/lib/page-clock.mjs` is a new file added in `1c431fb` (`riverbed#68 Run the new-items dot gate on the page's clock`); `git cat-file -e 7103de3c1198f31a4252e3906bc94877e30cb3b4:scripts/lib/page-clock.mjs` confirms it did not exist on `$BASE`. On `$BASE`, `gate-probe-poll.mjs:148` called `page.clock.pauseAt` once at startup when no probe was due for 119s, whereas this branch exposes `hold()` as a reusable method called repeatedly mid-polling by `gate-dot.mjs`.
- **Real-world trigger:** Any caller of `pageClock` (including `gate-dot.mjs`'s `poll(1000)` positive-control loops at lines 416-421, 494-499, and 641-646) that calls `hold()` within 1000ms of a scheduled probe fires that probe during `pauseAt` and then runs the first 500ms step of `advance()` before awaiting its response, letting 500ms of page time pass while the probe is in flight. Calling `poll(1000)` in a 20-iteration loop also advances 40s of page time rather than 20s and repeats the `pauseAt(Date.now() + 1000)` CDP race up to 65 times per run (throwing `Cannot fast-forward to the past` if a >1s main-thread stall occurs between `page.evaluate` and `pauseAt`). Capped at LOW because `gate-dot.mjs` still passes cleanly and catches every tested cadence and functional regression, and a >1s stall fails loudly rather than producing a false pass.

**Evidence** — `scripts/lib/page-clock.mjs:58-69`:
```js
    hold: async () => {
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
      elapsed = Math.max(elapsed, 0)
    },
    release: () => page.clock.resume(),
    advance: async (ms) => {
      for (let left = ms; left > 0; left -= STEP_MS) {
        const step = Math.min(STEP_MS, left)
        await page.clock.runFor(step)
        await answered()
        elapsed += step
      }
    },
```

**Failure mode** — A page schedules a probe 500ms ahead whose server responds in 400ms. Calling `await clock.hold()` followed immediately by `await clock.advance(500)` fires the probe inside `hold()`'s `+1000ms` `pauseAt` fast-forward, returns without calling `answered()`, and executes `page.clock.runFor(500)` before waiting for the response. Executed repro output: `FAIL: page time advanced 500ms while hold()-fired probe was in flight (expected 0ms)` (`fire.pageNow: 1798557238678`, `done.pageNow: 1798557239178`), violating `scripts/lib/page-clock.mjs:10`. Separately, 5 calls to `hold() -> advance(1000) -> release()` advanced 10,007ms of page time while `clock.elapsed()` reported 5,000ms.

**Recommended fix** — Await `answered()` inside `hold()` before setting `elapsed` (so any probe fired during the `+1000ms` jump finishes before `hold()` returns, and on the first `hold()` still records `elapsed === -1`), and hold once outside the three positive-control loops in `scripts/gate-dot.mjs` (matching AC 9 at lines 316-321):

```diff
--- a/scripts/lib/page-clock.mjs
+++ b/scripts/lib/page-clock.mjs
@@ -56,6 +56,7 @@ export async function pageClock(page, { path }) {
     elapsed: () => elapsed,
     hold: async () => {
       await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
+      await answered()
       elapsed = Math.max(elapsed, 0)
     },
     release: () => page.clock.resume(),
```

```diff
--- a/scripts/gate-dot.mjs
+++ b/scripts/gate-dot.mjs
@@ -414,10 +414,12 @@ assert((await namedRefresh.count()) === 1, 'AC 9: the dot carries an accessible
 {
   assert(await addItem('arrival-2'), 'fixture: arrival-2 inserted server-side')
   let back = false
+  await clock.hold()
   for (let i = 0; i < 20 && !back; i += 1) {
-    await poll(1000)
+    await clock.advance(1000)
     back = await dot.isVisible()
   }
+  await clock.release()
   assert(back, 'positive control: a SECOND arrival raises the dot again, so the clear was not permanent')
   assert((await namedRefresh.count()) === 1, 'positive control: and it carries its accessible name again')
   await page.evaluate(() => window.__riverbedResetProbeAcceleration())
@@ -492,10 +494,12 @@ assert((await namedRefresh.count()) === 1, 'AC 9: the dot carries an accessible
   // Positive control again: the read case must not have broken arrival either.
   assert(await addItem('arrival-3'), 'fixture: arrival-3 inserted server-side')
   let raised = false
+  await clock.hold()
   for (let i = 0; i < 20 && !raised; i += 1) {
-    await poll(1000)
+    await clock.advance(1000)
     raised = await dot.isVisible()
   }
+  await clock.release()
   assert(raised, 'positive control: an arrival AFTER a read still raises the dot')
   await page.evaluate(() => window.__riverbedResetProbeAcceleration())
 }
@@ -639,10 +643,12 @@ const WINDOW_ITEMS = 505
   })
   let raisedInWindow = false
+  await clock.hold()
   for (let i = 0; i < 25 && !raisedInWindow; i += 1) {
-    await poll(1000)
+    await clock.advance(1000)
     raisedInWindow = await dot.isVisible()
   }
+  await clock.release()
   assert(raisedInWindow, 'positive control: an arrival INSIDE the window still raises the dot')
   await page.evaluate(() => window.__riverbedResetProbeAcceleration())
 }
```

**Remediation brief**
- **Design intent:** `scripts/lib/page-clock.mjs` guarantees that page time stands still while any probe fired by the clock is in flight, and that `elapsed()` stays below zero until the first `hold()` finishes so page-load probes never enter a measurement window. Holding once around each waiting loop in `gate-dot.mjs` keeps the clock paused only for the polling wait and releases it before any click or toast check.
- **Full surface:** `scripts/lib/page-clock.mjs:58-61`; `scripts/gate-dot.mjs:416-421`, `scripts/gate-dot.mjs:494-499`, and `scripts/gate-dot.mjs:641-646`. Checked all other callers via `git grep pageClock`: only `scripts/gate-dot.mjs` and `scripts/gate-probe-poll.mjs` import it (`gate-probe-poll.mjs:104` calls `hold()` once and benefits from awaiting `answered()` there too).
- **Must preserve:** `elapsed` stays `-1` during any probe fired by the first `hold()` (`await answered()` must stay before `elapsed = Math.max(elapsed, 0)`), `clock.release()` runs after each waiting loop before `refreshBtn.click()` and AC 11 toast checks, hanging probes inside `hold()` still throw after `ANSWER_LIMIT_MS` (10s) so `gate-dot.mjs`'s `bail()` cleans up Mongo fixtures. Verified by `node scripts/gate-dot.mjs`, `node scripts/gate-probe-poll.mjs`, and `pnpm exec vitest run scripts/lib/`.
- **Do not touch:** `CADENCE_SLACK_MS = 5_000` and AC 9's loop in `scripts/gate-dot.mjs:316-321` (cleared in Reviewed and Dismissed item 3).
- **Proof:** `node docs/reviews/riverbed-68/repro/hold-unawaited-probe.mjs` (fails with exit 1 on HEAD; must exit 0 after the fix, alongside `node scripts/gate-dot.mjs` and `node scripts/gate-probe-poll.mjs`).

### 2. `pageClock` `inFlight` counter underflows below zero if a pre-existing request settles after attach, disabling `answered()` — LOW
- **Location:** `scripts/lib/page-clock.mjs:31-51`
- **Attribution:** Pre-existing, exposed — `git show 7103de3c1198f31a4252e3906bc94877e30cb3b4:scripts/gate-probe-poll.mjs | grep -n -E 'inFlight|otpLogin'` shows `$BASE` used an integer `inFlight` counter (`lines 76, 83, 91, 109`), but attached its `request` / `requestfinished` / `requestfailed` listeners *before* `otpLogin` (`line 143`). This branch moves that counter into the shared helper `scripts/lib/page-clock.mjs` and calls `pageClock()` *after* `otpLogin` (after `/reader` has already loaded once) in both `scripts/gate-dot.mjs:264` and `scripts/gate-probe-poll.mjs:99`.
- **Real-world trigger:** Any future gate that calls `pageClock(page, { path })` after `otpLogin` on an endpoint that fetches on mount, or a change to `useNewItemsProbe` that issues an immediate probe on mount, can have one request already in flight when `pageClock()` attaches its listeners. When that request finishes or aborts on `page.goto`, `inFlight` drops to `-1`, and the next probe fired by `advance()` raises `inFlight` from `-1` to `0`, bypassing `while (inFlight > 0)`. Capped at LOW because `useNewItemsProbe.ts` currently waits 120s before its first probe, so neither current caller hits this path today.

**Evidence** — `scripts/lib/page-clock.mjs:31-41,47`:
```js
  let inFlight = 0
  let elapsed = -1
  const polls = (r) => r.url().includes(path)
  page.on('request', (r) => {
    if (polls(r)) inFlight += 1
  })
  const settled = (r) => {
    if (polls(r)) inFlight -= 1
  }
  page.on('requestfinished', settled)
  page.on('requestfailed', settled)
  ...
    while (inFlight > 0) {
```

**Failure mode** — A page starts `fetch('/api/poll?delay=300')` before `pageClock(page, { path: '/api/poll' })` attaches. When that request completes, `settled` decrements `inFlight` to `-1`. When `clock.advance(500)` subsequently fires a 1200ms probe, `inFlight` becomes `0`, `while (inFlight > 0)` never waits, and `advance(500)` returns immediately while the probe is still in flight. Executed repro output: `FAIL: advance(500) returned in 5ms before the 1200ms probe settled (inFlight underflow)`.

**Recommended fix** — Track seen Playwright `Request` objects in a `Set` so settling an unseen request is a no-op and `inFlight.size` can never go negative:

```diff
--- a/scripts/lib/page-clock.mjs
+++ b/scripts/lib/page-clock.mjs
@@ -28,14 +28,14 @@ const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  *   the first `hold()`, so anything timed during the page load falls in no window.
  */
 export async function pageClock(page, { path }) {
-  let inFlight = 0
+  const inFlight = new Set()
   let elapsed = -1
   const polls = (r) => r.url().includes(path)
   page.on('request', (r) => {
-    if (polls(r)) inFlight += 1
+    if (polls(r)) inFlight.add(r)
   })
   const settled = (r) => {
-    if (polls(r)) inFlight -= 1
+    if (polls(r)) inFlight.delete(r)
   }
   page.on('requestfinished', settled)
   page.on('requestfailed', settled)
@@ -45,7 +45,7 @@ export async function pageClock(page, { path }) {
     // A round trip, so a request fired by the last step has been reported.
     await page.evaluate(() => 0)
     const since = Date.now()
-    while (inFlight > 0) {
+    while (inFlight.size > 0) {
       if (Date.now() - since > ANSWER_LIMIT_MS) {
         throw new Error(`${path} got no answer within ${ANSWER_LIMIT_MS / 1000}s of the page's clock firing it`)
       }
```

**Remediation brief**
- **Design intent:** `inFlight` tracks only requests that `pageClock` observed starting after it attached, so `answered()` waits until every request fired by the clock has either finished or failed, and throws after `ANSWER_LIMIT_MS` if any tracked request hangs.
- **Full surface:** `scripts/lib/page-clock.mjs:31-51`. No caller reads `inFlight` directly (`git grep inFlight scripts/`).
- **Must preserve:** Hanging probes still leave `inFlight.size > 0` and throw after 10s (`ANSWER_LIMIT_MS`); failed/aborted probes still remove themselves via `requestfailed` so `inFlight.size` returns to 0; HTTP 302 redirects pair each hop's `request` with `requestfinished`. Verified by `node scripts/gate-dot.mjs`, `node scripts/gate-probe-poll.mjs`, and `pnpm exec vitest run scripts/lib/`.
- **Do not touch:** The `page.on('request', ...)` listener in `scripts/gate-probe-poll.mjs:101-103` and `scripts/gate-dot.mjs:89-91`, which only count probe hits and do not track `inFlight`.
- **Proof:** `node docs/reviews/riverbed-68/repro/inflight-underflow.mjs` (fails with exit 1 on HEAD; must exit 0 after the fix).

## Reviewed and Dismissed

- held: `gate-dot.mjs` AC 9 cadence boundary and missing dot. Proxy mutations on `useNewItemsProbe.ts` failed AC 9 and exited 1 for `STEADY_MS = 180s` (5 failures, 19.7s), `STEADY_MS = 130s` (5 failures, 15.6s), and `dotIsUp => false` (10 failures, 14.2s); `STEADY_MS = 127s` passed at 124s inside the intentional `CADENCE_SLACK_MS = 5_000` plus ~2.5s elapsed since Baseline's last probe (strictly tighter than `$BASE`'s 20s slack).
- held: `gate-dot.mjs` later checks red-check mutations. Proxy mutations broke clearing (`sameQuestion => true`: 5 failures, exit 1), stripped `windowFloor` from the probe query (1 failure on undated/backdated arrivals, exit 1), and replaced the AC 11 error toast text (1 failure on the toast assertion, exit 1).
- held: `gate-dot.mjs` hanging probe mid-run after 505 items were seeded. Hanging `/app-reader/probe` once `windowFloor=` appeared caused `gate-dot.mjs` to abort in 21.6s with `/app-reader/probe got no answer within 10s of the page's clock firing it`, exit 1, run `cleanup()`, and leave 0 `dot.test` items and 0 feeds in Mongo.
- held: `gate-probe-poll.mjs` hanging probe after refactoring to `page-clock.mjs`. Hanging `/app-reader/probe` caused `gate-probe-poll.mjs` to exit 1 in 15.4s with the 10s no-answer error, and Playwright shut down Chromium cleanly (0 `chrome-headless-shell` processes remained).
- held: `gate-dot.mjs` slow probe latency and transient probe errors. Adding 600ms latency to all 23 `/app-reader/probe` requests still passed all 49 assertions in 27.3s with the AC 9 dot at 117s of page time, and injecting an HTTP 500 plus an abrupt TCP socket reset on the first two probes kept `inFlight` balanced and passed all 49 assertions in 13.9s.
- held: `gate-dot.mjs` broken acceleration (`ACCEL_MS = 35s`). Proxy mutation failed all four `probes >= 1` / `probes >= 3` liveness assertions (4 failures, exit 1); the fact that the positive-control `20×poll(1000)` loops advanced 40s instead of 20s is captured under Confirmed Issue 1.
- held: `gate-probe-poll.mjs` red-check mutations after the `page-clock.mjs` refactor. Proxy mutations for `STEADY_MS = 300s` (3 failures, exit 1), `ACCEL_MS = 10s` (3 failures, exit 1), and removing the `visibilitychange` `onVisible` listener (1 failure, exit 1) all caught their exact target regressions.
- held: `pageClock` edge inputs (`advance(0)`, `advance(-500)`, `advance(300)` non-multiple of `STEP_MS`, and `advance` before `hold`). `advance(0)` and `advance(-500)` are safe no-ops and `advance(300)` advances a single 300ms step; calling `advance(300)` before `hold()` yields `elapsed() === 299` (`-1 + 300`), which is outside the documented contract (`advance(ms) moves a held clock on`) and no caller does it.
- held: `--fast --list` suite membership and invoking `gate-dot.mjs` from `/` outside the repository root. `gate-reader-suite.mjs --fast --list` included both `gate-dot.mjs` and `gate-probe-poll.mjs` among its 59 members (unmeasured gates run under `--fast`), and `(cd / && node <repo>/scripts/gate-dot.mjs)` passed 49 of 49 assertions in 13.1s.
- held: service worker activation and AC 11 error toast under `page.clock`. `/sw.js` was served and active during a live proxied `gate-dot.mjs` run, and AC 11 still aborted `/app-reader/unread`, re-enabled the Refresh button, observed the error toast within its 2s wait, and cleared the dot on the recovered read.
- cleared: `git diff --name-status 7103de3c1198f31a4252e3906bc94877e30cb3b4`, no files under `src/` or `.github/` changed, no new `void` expressions were added in `scripts/`, and the headers in `scripts/gate-dot.mjs:8-14`, `scripts/lib/page-clock.mjs:1-11`, `scripts/gate-probe-poll.mjs:25-27`, `scripts/gate-probe.mjs:10-11`, `scripts/gate-reader-suite.mjs:82-88`, and `docs/lanes/README.md:123-125` accurately explain why the page clock keeps the gate and app in step.
- cleared: `scripts/gate-reader-timings.json:14-40` and `scripts/gate-reader-suite.mjs:249-251,414-431`, removing the stale `gate-dot.mjs` and `gate-probe-poll.mjs` entries leaves them unmeasured so `--fast` runs them until the next complete full-suite run records fresh timings; `totalMs` is unused by `--fast` and overwritten on the next full run.

## Verdict

**Ready to merge with follow-ups** (0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 LOW). No MEDIUM-or-higher breaks were proved, so there are no merge blockers; both LOW findings in `scripts/lib/page-clock.mjs` (and the three `poll(1000)` loop sites in `scripts/gate-dot.mjs`) are small follow-ups.
