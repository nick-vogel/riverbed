# Pre-PR review: riverbed#131 Load the article parser while the page downloads (adversarial)

**Branch:** `riverbed-131-warm-parser` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, `Merge pull request #97 from nick-vogel/riverbed-96-staging-build`)
**Reviewed at:** HEAD `1ec127f7b9a09549f2bcb468ed9e20360d688739` (`riverbed#131 pre-PR review 1`), no uncommitted changes at start, 9 files total, +346 / -11. The code changes are in 4 files (`src/app/app-items.$id.open.ts`, `src/lib/articleWorker.ts`, `src/lib/articleWorker.entry.ts`, `src/lib/extractFromHtml.ts`) and 4 test files (`src/app/app-items.$id.open.test.ts`, `src/lib/articleWorker.test.ts`, `src/lib/articleWorkerCrash.test.ts`, `src/lib/extraction.test.ts`).
**Reviewed against:** `nick-vogel/riverbed#131`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global rules `tests-can-go-red` and `whole-surface-of-a-change`
**Date:** 2026-12-30
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: typecheck and lint at HEAD | `pnpm typecheck && pnpm lint` | clean |
| Setup: full Vitest suite at HEAD | `pnpm exec vitest run` | 167 files, 2369 tests pass |
| 1. Worker error during warm-up before `'exit'` | scripted worker throwing on `{ kind: 'warm' }` or at boot; `runArticleJob` and `warmArticleWorker` invoked in the microtask between `'error'` and `'exit'` (`error-exit-gap.test.ts`) | **Broke:** both picked the crashed slot instead of starting a healthy worker (finding 1) |
| 2. Warm-up OOM while a job is already assigned to the warming slot | scripted worker exhausting 512 MB inside `{ kind: 'warm' }` while a benign job is queued on the same slot | Cleared: synthetic only; real `loadJsdom()` uses ~85 MB of static code and `#131` explicitly forbids a warm reply |
| 3. `warmArticleWorker()` on an idle worker created by `convert` | real `articleWorker.ts` + real `articleWorker.entry.ts`: ran `{ kind: 'convert' }`, called `warmArticleWorker()`, inspected posted messages (`convert-idle-not-warmed.test.ts`) and timed post-download `extract` | **Broke:** no `{ kind: 'warm' }` sent; post-download `extract` took 367.6 ms vs 80.5 ms after cold warm (finding 2) |
| 4. Concurrency and `MAX_WORKERS = 2` cap with 2 ending slots | aborted 2 hung jobs (2 `ending: true` slots), burst 10 `warmArticleWorker()` calls, then ran 12 concurrent jobs across 4 owners | Held: live workers never exceeded 2, and all 12 jobs returned exact matching answers |
| 5. `loadJsdom()` failures on the real worker bundle | patched `Module._load` in `Worker(workerScript)` to throw a non-Error string and to fail once transiently during `warm` | Held: worker stayed up, sent no phantom reply, returned `{ status: 'failed', reason: 'extraction produced no article' }` on persistent failure, converted after, and recovered on transient failure |
| 6. Real worker end-to-end warm-up with immediate `convert` + `extract` | called `warmArticleWorker()` then `Promise.all([convert, extract])` on real `articleWorker.ts` | Held: both returned byte-identical output to `convertArticleHtml` and `extractFromHtml` with no reply shift |
| 7. Idle timer with 2 idle workers + `warmArticleWorker()` | fake timers: 2 concurrent jobs finished, advanced 20 s, called `warmArticleWorker()`, stepped to 30 s and 50 s | Held: un-renewed worker stopped at 30 s, renewed worker stopped at 50 s |
| 8. Process exit with an idle warmed worker (`worker.unref()`) | bounded child process (`3.5 s` timeout + `SIGKILL`) loading real `articleWorker.ts`, calling `warmArticleWorker()`, and closing Vite (`unref-before-listener.mjs`), plus a full run measuring exact exit time | **Broke:** process stayed alive until `IDLE_MS` (30,342 ms), contradicting `// A waiting worker must not keep the process alive.` (finding 3) |
| 9. `POST /app-items/:id/open` negative and edge inputs | invoked real route handler for 401, 404 (`findByID` returning `null`), empty string `url`, `extractionStatus: 'ok'` with empty `extractedHtml`, and whitespace-only `url` | Held: 401, 404, and empty `url` never warmed; uncached `extractedHtml: ''` warmed and extracted |
| 10. Mutation red-check: drop `\|\| slots.size >= MAX_WORKERS` from `warmArticleWorker()` | ran `articleWorkerCrash.test.ts` on a mutated temp copy of `articleWorker.ts` (`mutation-drop-max-workers.mjs`) | **Broke:** all 26 tests passed with the cap guard deleted (finding 4) |
| 11. Mutation red-check: drop `send(slot, { kind: 'warm' })` from `warmArticleWorker()` | ran `articleWorkerCrash.test.ts` on a mutated temp copy of `articleWorker.ts` | Held: 3 of 26 tests failed |
| 12. Production bundle sharing, isolated `?worker-source` bundle, and `payload.config.ts` reachability | inspected `.output/server/_ssr/`, executed `.output/server/_ssr/articleWorker-BOSve_GH.mjs` in Node, checked isolated bundle for relative imports, grepped `src/payload.config.ts` and `src/collections/` | Held: single shared `articleWorker` chunk executes `warmArticleWorker()` + `runArticleJob()` end-to-end; 0 relative imports; `payload.config.ts` cannot reach `articleWorker.ts` |

**Overall:** Every core requirement of `riverbed#131` holds under execution, including the 2-worker cap, 512 MB heap limit, 5 s budget, one-job-per-owner isolation, silent warm-up reply discipline, 30 s idle expiry, and production bundle sharing. Four LOW issues were proved by execution and are follow-ups rather than merge blockers: an `'error'`-to-`'exit'` race on a warming worker, no warm-up on an idle `convert`-only worker, a pre-existing `worker.unref()` ordering bug exposed on `warmArticleWorker()`, and a missing test for the `slots.size >= MAX_WORKERS` guard with two ending workers.

## Confirmed Issues

### 1. `worker.on('error')` leaves `slot.ending` false when a warming worker crashes before any task is assigned — LOW

- **Location:** `src/lib/articleWorker.ts:98-100`
- **Attribution:** pre-existing, exposed. `git show fbb8c4c:src/lib/articleWorker.ts` lines 87-89 already called `slot.task?.settle(...)` without setting `slot.ending = true`. On `origin/main`, `openSlot()` was only called inside `startWaiting()` with a `task` attached synchronously and idle workers ran no code, so `'error'` with `slot.task === undefined` was not reached in normal execution. This branch's `warmArticleWorker()` (`44d4302`) runs `{ kind: 'warm' }` on a slot whose `slot.task` is `undefined`, exposing the gap.
- **Real-world trigger:** A worker emits `'error'` while `slot.task` is `undefined` (for example an uncaught top-level error during worker startup, since `warm()` in `articleWorker.entry.ts:31-37` catches synchronous JS exceptions from `loadJsdom()` and Node 26 emits `'exit'` before microtasks on V8 OOM) and a `runArticleJob()` or `warmArticleWorker()` call runs in the microtask or `setImmediate` turn before `'exit'`. Even then, `runArticleJob()` settles with `retryable: true`, so `POST /app-items/:id/open` does not cache a permanent failure. Narrow race and retryable outcome keep this LOW.

**Evidence**

```ts
  worker.on('error', (err: Error & { code?: string }) => {
    slot.task?.settle(failed(err.message, err.code !== 'ERR_WORKER_OUT_OF_MEMORY'))
  })
```

**Failure mode** — In Node 26, microtasks (and `setImmediate` on top-level throws) execute between a `Worker`'s `'error'` and `'exit'` events. Because `slot.ending` remains `false`, `startWaiting()` (`articleWorker.ts:127`) selects the crashed slot as `free`, posts the real job to it, and `'exit'` immediately settles that job as `{ status: 'failed', reason: 'the worker stopped', retryable: true }` instead of opening a fresh worker and answering `{ status: 'ok', output: 'hello' }`. Likewise, `warmArticleWorker()` (`articleWorker.ts:151-153`) treats the crashed slot as idle and renews its timer instead of starting a healthy worker. Proved by `docs/reviews/riverbed-131/repro/error-exit-gap.test.ts` (2/2 failed at HEAD).

**Recommended fix**

```diff
   worker.on('error', (err: Error & { code?: string }) => {
+    slot.ending = true
     slot.task?.settle(failed(err.message, err.code !== 'ERR_WORKER_OUT_OF_MEMORY'))
   })
```

**Remediation brief**

- **Design intent:** `slot.ending` marks a worker that is shutting down so neither `startWaiting()` nor `warmArticleWorker()` selects it, while keeping `slot` in `slots` until `'exit'` deletes it so `MAX_WORKERS` still counts terminating threads. When `slot.task` is set, `task.settle(...)` already sets `slot.ending = true` via `end(slot)`; when `slot.task` is `undefined`, nothing set it before `'exit'`.
- **Full surface:** `src/lib/articleWorker.ts:98-100` (the only `'error'` handler on `Worker`). Add a regression test in `src/lib/articleWorkerCrash.test.ts` under `describe('warmArticleWorker')`.
- **Must preserve:** Keeping `slot` in `slots` until `'exit'` (for `MAX_WORKERS` and per-owner accounting), `err.code !== 'ERR_WORKER_OUT_OF_MEMORY'` retryability classification when `slot.task` is set, `task.settle(...)` finding `slot` by `s.task === task` and calling `end(slot)`, and all 26 tests in `src/lib/articleWorkerCrash.test.ts`.
- **Do not touch:** `worker.on('exit')` at `src/lib/articleWorker.ts:103-108` and `articleWorker.entry.ts:31-37`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-131/repro/vitest.config.ts --root . docs/reviews/riverbed-131/repro/error-exit-gap.test.ts` fails 2/2 now and passes 2/2 with the diff (verified on a temp copy alongside all 26 tests of `src/lib/articleWorkerCrash.test.ts`).

### 2. `warmArticleWorker()` does not load `jsdom` on an idle worker created by a `convert` job — LOW

- **Location:** `src/lib/articleWorker.ts:58`, `:86`, `:113-115`, `:150-159`
- **Attribution:** introduced. `warmArticleWorker()` was added in commit `44d4302` (`riverbed#131 Load the article parser while the page downloads`).
- **Real-world trigger:** A user saves an already-extracted article (`POST /app-save`) or a bridge client polls `GET /app-outbox`, which runs `{ kind: 'convert' }` on a worker without loading `jsdom` (`src/lib/extractFromHtml.ts:13-15`, confirmed by `src/lib/articleWorker.test.ts:104-110`). Within 30 seconds, the user opens an unread article (`POST /app-items/:id/open`). `warmArticleWorker()` finds that idle worker, renews its 30 s idle timer, and returns without sending `{ kind: 'warm' }`, so the open still waits for `jsdom` after the page finishes downloading. Correctness is unaffected and `riverbed#131` literally says "An idle worker only gets its timer renewed", so this is a LOW follow-up (or a spec choice to confirm before changing).

**Evidence**

```ts
export const warmArticleWorker = (): void => {
  const running = [...slots].filter((slot) => !slot.ending)
  const idle = running.find((slot) => !slot.task)
  if (idle) startIdleTime(idle)
  if (running.length > 0 || slots.size >= MAX_WORKERS) return
```

**Failure mode** — After `{ kind: 'convert' }` leaves Worker 1 idle with `jsdom` unloaded, `warmArticleWorker()` sends no `{ kind: 'warm' }` message. Measured against the real bundled worker (`articleWorker.entry.ts`), post-download extraction after `convert` + `warmArticleWorker()` + 600 ms simulated download took `367.6 ms` compared to `80.5 ms` after a cold `warmArticleWorker()` + 600 ms wait. Deterministically proved by `docs/reviews/riverbed-131/repro/convert-idle-not-warmed.test.ts` (asserts `{ kind: 'warm' }` is posted to the convert-only idle worker; fails at HEAD).

**Recommended fix**

```diff
-type Slot = { worker: Worker; owner?: string; task?: Task; idle?: ReturnType<typeof setTimeout>; ending: boolean }
+type Slot = { worker: Worker; owner?: string; task?: Task; idle?: ReturnType<typeof setTimeout>; ending: boolean; warmed: boolean }
@@
-  const slot: Slot = { worker, ending: false }
+  const slot: Slot = { worker, ending: false, warmed: false }
@@
   slot.task = task
   slot.owner = task.owner
+  if (task.job.kind === 'extract') slot.warmed = true
@@
 export const warmArticleWorker = (): void => {
   const running = [...slots].filter((slot) => !slot.ending)
   const idle = running.find((slot) => !slot.task)
-  if (idle) startIdleTime(idle)
+  if (idle) {
+    startIdleTime(idle)
+    if (!idle.warmed) {
+      idle.warmed = true
+      try {
+        send(idle, { kind: 'warm' })
+      } catch {
+      }
+    }
+  }
   if (running.length > 0 || slots.size >= MAX_WORKERS) return
   try {
     const slot = openSlot()
     startIdleTime(slot)
+    slot.warmed = true
     send(slot, { kind: 'warm' })
   } catch {
```

**Remediation brief**

- **Design intent:** `jsdom` is lazy-loaded so `convert`-only workers skip its ~400 ms / 85 MB startup cost until an extraction needs it. Tracking `slot.warmed` lets `warmArticleWorker()` stay a timer-only no-op on workers that already ran `warm` or `extract`, while actually preloading `jsdom` during the download on an idle worker that only ran `convert`. Wrapping `send(idle, { kind: 'warm' })` in `try/catch` preserves `warmArticleWorker()`'s never-throw contract if `postMessage` fails.
- **Full surface:** `src/lib/articleWorker.ts:58`, `:86`, `:114`, `:150-163`. Update the JSDoc at `:141-148` to note that an idle worker that has not loaded `jsdom` yet is also warmed, and add a unit test in `src/lib/articleWorkerCrash.test.ts` or `src/lib/articleWorker.test.ts`.
- **Must preserve:** Starting no second worker when an idle worker exists; never warming on `convert`, `extractArticle`, `app-save`, or `app-outbox`; never sending a second `{ kind: 'warm' }` to an already-warmed idle worker; never throwing from `warmArticleWorker()`; all tests in `src/lib/articleWorker.test.ts` and `src/lib/articleWorkerCrash.test.ts`.
- **Do not touch:** `src/lib/extractFromHtml.ts` (keep `jsdom` lazy-loaded so `convert`-only paths never pay for it).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-131/repro/vitest.config.ts --root . docs/reviews/riverbed-131/repro/convert-idle-not-warmed.test.ts` fails now and passes with the diff (verified on a temp copy alongside all 26 tests of `src/lib/articleWorkerCrash.test.ts`).

### 3. `worker.unref()` in `openSlot()` runs before `worker.on('message', ...)`, keeping a Node process alive for 30 s — LOW

- **Location:** `src/lib/articleWorker.ts:84-90`
- **Attribution:** pre-existing, exposed. `git show fbb8c4c:src/lib/articleWorker.ts` lines 72-77 already called `worker.unref()` before `worker.on('message', ...)`. Both `origin/main` (after any completed `runArticleJob()`) and this branch (after `warmArticleWorker()`, even when no job ever runs) reach this state.
- **Real-world trigger:** Any short-lived Node script or tool that imports `articleWorker.ts`, calls `warmArticleWorker()` or `runArticleJob()`, and lets the event loop drain without calling `process.exit()` hangs for the full `IDLE_MS` (30 s) until `slot.idle` calls `end(slot)` -> `worker.terminate()`. In the built production server, this is bounded by both `IDLE_MS` (30 s) and PR #129 (`riverbed#126`, `fea3431`, `src/lib/cleanExitPlugin.ts:29`), which calls `process.exit(0)` in Nitro's `close` hook on shutdown. Therefore no production shutdown hang occurs and this is LOW.

**Evidence**

```ts
  // A waiting worker must not keep the process alive.
  worker.unref()
  const slot: Slot = { worker, ending: false }
  slots.add(slot)

  worker.on('message', (answer: ArticleJobAnswer) => {
```

**Failure mode** — In Node.js (`v26.3.0`), attaching a `'message'` listener to a `Worker` re-refs its `MessagePort`, undoing an earlier `worker.unref()`. Calling `warmArticleWorker()` (or completing `runArticleJob()`) and letting the process exit normally hangs for `30,342 ms` (the 30 s idle timer) instead of exiting immediately (~300 ms). Proved by `docs/reviews/riverbed-131/repro/unref-before-listener.mjs` (exits 1 via 3.5 s `SIGKILL` timeout at HEAD; exits 0 in ~303 ms once `worker.unref()` is placed after the three `worker.on(...)` calls).

**Recommended fix**

```diff
-  // A waiting worker must not keep the process alive.
-  worker.unref()
   const slot: Slot = { worker, ending: false }
   slots.add(slot)
@@
     slot.task?.settle(failed('the worker stopped', true))
     startWaiting()
   })
+  worker.unref()
   return slot
```

**Remediation brief**

- **Design intent:** `openSlot()` intends an idle worker thread and its 30 s idle timer (`slot.idle.unref()`) not to hold a Node process open. Calling `worker.unref()` after `worker.on('message', ...)` keeps the underlying `MessagePort` unref'd until a task actually runs or the process chooses to exit.
- **Full surface:** `src/lib/articleWorker.ts:84-109` (`openSlot()` is the sole `new Worker(...)` site in `src/`). Move the existing comment at `:84` above the moved `worker.unref()` call if desired (not shown in the diff).
- **Must preserve:** Active jobs still keep the process alive via `task.timer` (which is not unref'd), `slot.idle.unref()` still runs in `startIdleTime`, and all tests in `src/lib/articleWorker.test.ts` and `src/lib/articleWorkerCrash.test.ts` still pass.
- **Do not touch:** `src/lib/cleanExitPlugin.ts` or `IDLE_MS`.
- **Proof:** `node docs/reviews/riverbed-131/repro/unref-before-listener.mjs` exits 1 now (killed at 3.5 s) and must exit 0 in under 1 s after (verified on a temp copy: exited 0 in 303 ms for `warmArticleWorker()` and 301 ms after `runArticleJob()`).

### 4. No test in `articleWorkerCrash.test.ts` fails when `warmArticleWorker()` drops its `slots.size >= MAX_WORKERS` guard — LOW

- **Location:** `src/lib/articleWorkerCrash.test.ts:218-322` (guard under test: `src/lib/articleWorker.ts:154`)
- **Attribution:** introduced. Both `warmArticleWorker()` and its test block were added in commit `44d4302`.
- **Real-world trigger:** A later refactor removes `|| slots.size >= MAX_WORKERS` from `warmArticleWorker()`. When two hung or timed-out workers are still terminating (`ending: true`), a reader opening an article spawns a third concurrent worker thread, violating `riverbed#131`'s "there are never more than two" rule while every test in `articleWorkerCrash.test.ts` stays green. The production code is right today, so this is LOW (per global rule `tests-can-go-red`).

**Evidence**

```ts
export const warmArticleWorker = (): void => {
  const running = [...slots].filter((slot) => !slot.ending)
  const idle = running.find((slot) => !slot.task)
  if (idle) startIdleTime(idle)
  if (running.length > 0 || slots.size >= MAX_WORKERS) return
```

**Failure mode** — `articleWorkerCrash.test.ts:278-287` only tests one ending slot (`slots.size === 1`), where `warmArticleWorker()` is supposed to start a replacement. Deleting `|| slots.size >= MAX_WORKERS` from `articleWorker.ts:154` leaves all 26 tests in `articleWorkerCrash.test.ts` passing. Proved by `docs/reviews/riverbed-131/repro/mutation-drop-max-workers.mjs` (exits 0: mutation survived).

**Recommended fix**

```diff
   it('starts a new worker when the last one is on its way out', async () => {
     script.onMessage = ANSWER_JOBS
     const { warm, convert } = await freshPool()
     fakeTimers()
     warm()
     vi.advanceTimersByTime(30_000)
     warm()
     expect(threads).toMatchObject({ started: 2, stopped: 1 })
     expect(await convert('x')).toEqual({ status: 'ok', output: 'x' })
     expect(threads.started).toBe(2)
   })

+  it('starts no third worker when two are still on their way out', async () => {
+    script.onMessage = ANSWER_JOBS
+    const { warm, convert } = await freshPool()
+    const caller = new AbortController()
+    const busy = ['a', 'b'].map((owner) => convert('slow', { owner, signal: caller.signal }))
+    caller.abort()
+    warm()
+    expect(threads.started).toBe(2)
+    await Promise.all(busy)
+  })
```

**Remediation brief**

- **Design intent:** `warmArticleWorker()` must count terminating slots (`ending: true`) against `MAX_WORKERS = 2`, matching `startWaiting()`, so a burst of opens while two timed-out workers are still shutting down cannot spawn a third thread.
- **Full surface:** `src/lib/articleWorkerCrash.test.ts:218-288` (add `signal?: AbortSignal` to `convert`'s `options` parameter at `:223` so the test can pass `signal: caller.signal`).
- **Must preserve:** All 26 existing tests in `src/lib/articleWorkerCrash.test.ts` and the existing `starts a new worker when the last one is on its way out` test at `:278`.
- **Do not touch:** `src/lib/articleWorker.ts:154`.
- **Proof:** `node docs/reviews/riverbed-131/repro/mutation-drop-max-workers.mjs` exits 0 now (mutation survives) and must exit 1 after; `pnpm exec vitest run src/lib/articleWorkerCrash.test.ts` must pass.

## Reviewed and Dismissed

- cleared: warm-up hitting `ERR_WORKER_OUT_OF_MEMORY` while a real job is already bound to that warming slot (`src/lib/articleWorker.ts:98-100`). Although a scripted infinite allocation loop inside `{ kind: 'warm' }` causes `worker.on('error')` to mark the bound job `retryable: false`, the real `articleWorker.entry.ts:31-37` only calls `loadJsdom()` (~85 MB of static package code on a 512 MB heap with no untrusted input), and `riverbed#131` explicitly forbids a warm-up reply handshake.
- held: concurrency and `MAX_WORKERS = 2` cap with two simultaneously `ending: true` slots, 10 burst `warmArticleWorker()` calls, and 12 concurrent jobs across 4 owners. Live workers never exceeded 2 and all 12 jobs received their exact matching replies.
- held: `loadJsdom()` failure modes on the real bundled `articleWorker.entry.ts` (throwing a non-Error string, and failing once transiently during `warm`). No phantom reply was emitted, persistent failure returned `{ status: 'failed', reason: 'extraction produced no article' }` followed by a successful `convert`, and transient failure recovered cleanly on `extract`.
- held: real worker end-to-end warm-up followed immediately by concurrent `convert` and `extract`. Both produced byte-identical output to `convertArticleHtml` and `extractFromHtml` with no reply cross-talk.
- held: idle timer with two idle workers (`runArticleJob` concurrently for two owners, advance 20 s, call `warmArticleWorker()`). The un-renewed worker stopped at 30 s and the renewed worker stopped 30 s after the warm-up.
- held: `POST /app-items/:id/open` negative and edge inputs (401 unauthenticated, 404 when `findByID` returns `null`, empty string `url`, `extractionStatus: 'ok'` with empty `extractedHtml`, and whitespace-only `url`). 401, 404, and empty `url` never warmed; uncached items warmed once before `extractArticle`.
- held: mutation red-check removing `send(slot, { kind: 'warm' })` from `warmArticleWorker()`. Three tests in `src/lib/articleWorkerCrash.test.ts` went red.
- held: production bundle sharing, isolated `?worker-source` bundle, and `payload.config.ts` reachability. `.output/server/_ssr/articleWorker-BOSve_GH.mjs` is a single shared chunk imported by `router`, `extraction`, `boundedExtraction`, and `conversionCache` and ran `warmArticleWorker()` + `runArticleJob()` end-to-end; the isolated worker bundle had zero relative imports; `payload.config.ts` and `src/collections/` do not reference `articleWorker` or `extractFromHtml`.

## Verdict

No merge blocker. Four proven breaks, all LOW (follow-ups): the `'error'`-to-`'exit'` slot gap on a warming worker (finding 1), no warm-up sent to an idle `convert`-only worker (finding 2), the pre-existing `worker.unref()` ordering bug exposed on `warmArticleWorker()` (finding 3), and the untested `slots.size >= MAX_WORKERS` guard with two ending workers (finding 4). Every acceptance criterion of `riverbed#131` holds.
