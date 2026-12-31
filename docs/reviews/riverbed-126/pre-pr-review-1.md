# Pre-PR review: riverbed#126 End the built server cleanly when it is told to stop

**Branch:** `riverbed-126-clean-exit` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, `Merge pull request #97 from nick-vogel/riverbed-96-staging-build`)
**Reviewed at:** HEAD `fea343103b610afd8bec5994c8de186b99023ca6` (`riverbed#126 End the built server cleanly when it is told to stop`), clean working tree (0 uncommitted files, 0 untracked files), 18 files total, +627 / -21
**Reviewed against:** issue `nick-vogel/riverbed#126` ("The server never exits when it is told to stop, so a release takes longer"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/plans/riverbed-v1-phase-6-deploy.md`, Nitro `3.0.26122300` and `srvx@1.0.11` runtime source, Payload `4.0.0-beta.15` jobs queue source, and the global review rules (`comments-must-be-load-bearing`, `tests-state-a-rule`, `tests-can-go-red`, `leave-the-code-better`, `whole-surface-of-a-change`, `test-every-fallback-path`, `nearest-in-repo-precedent`, `measured-claims`). No prior `pre-pr-review-*.md` docs exist for `#126` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck & typed lint | `pnpm typecheck` (`tsc --noEmit`) and `pnpm lint` (`eslint .`) | Pass (both exit 0; all newly added expression-position `void` statements carry a same-line or immediately preceding reason comment per `CLAUDE.md`) |
| Full unit test suite | `pnpm exec vitest run` | Pass (170 test files, 2,371 tests passed, including all 5 new/modified test files: `clean-exit.test.mjs`, `runningWork.test.ts`, `cleanExitPlugin.test.ts`, `Waitlist.notify.test.ts`, `jobTasksTrigger.test.ts`) |
| Workflow schema & expression lint | `actionlint -verbose .github/workflows/ci.yml` | Pass (0 parse errors, 0 lint errors) |
| Em-dash & ASCII hygiene | `node scripts/gate-emdash-oracle.mjs` + filtered added-line scan (`git diff "$BASE" \| grep -E '^\+' \| grep -vE '^\+\+\+' \| grep -n '—'`) | Pass (10/10 oracle legs passed; 11 added string literals checked clean; zero em-dashes on added lines) |
| Built server idle clean exit gate (no DB) | `node scripts/gate-clean-exit.mjs` against `.output/server/index.mjs` | Pass (`code 0 after 16ms` with open `silentListener` database socket) |
| Built server boot + in-flight mail drain gate (real Mongo) | `node scripts/gate-production-boot.mjs` and `node scripts/gate-production-boot.mjs --s3` against `.output/server/index.mjs` and running local Mongo on `:27019` | Pass (both exit 0: SIGTERM during mail 1 delivers 2 of 2 mails and exits `code 0 after 2982ms` / `2980ms`, `18ms` / `17ms` after last mail) |
| Built server keep-alive `Connection: close` during shutdown | Scratch probe in `mktemp -d` sending HTTP/1.1 `Connection: keep-alive` requests to `/robots.txt` (static) and `POST /app-waitlist` (dynamic) on `.output/server/index.mjs`, completing them after SIGTERM | Pass (both responses emitted `connection: close` on the wire and the server exited cleanly with `code 0 after 155ms` and `code 0 after 163ms`) |
| Built server timeout cut (`SERVER_SHUTDOWN_TIMEOUT`) | Scratch probes in `mktemp -d` against `.output/server/index.mjs` with `SERVER_SHUTDOWN_TIMEOUT=2`: (a) hung `/api/health` request with open DB socket, (b) 5s `slowMailServer` waitlist send | Pass ((a) forced connection close and exited `code 0 after 2009ms`; (b) cut tracked mail work and exited `code 0 after 2020ms`, `delivered: 0`) |
| Multi-chunk `globalThis` registry in real bundle | `grep -rn "riverbed\.runningWork" .output/server/` | Pass (confirmed `Symbol.for("riverbed.runningWork")` is bundled into 3 separate server chunks: `index.mjs`, `_ssr/jobTasks-*.mjs`, and `_ssr/payload.config-*.mjs`, and `gate-production-boot` proves cross-chunk sharing) |
| Whole-surface background work & docs audit | `git grep` across `src/` for `triggerJobNow`, `runByID`, `jobs.run`, `sendMail`, `afterChange`/`afterDelete`/`afterOperation`, and `void `; Payload `node_modules/payload/dist/queues/config/collection.js`; `git grep` across `docs/` for `stop-first`/`start-first` | Pass (all 5 issue-listed background work paths are wrapped; `runJobsEndpoint` (`/run`) is the only endpoint on `defaultJobsCollection`; auth emails in `src/lib/auth.ts` are awaited inline; both stale Dokploy default-order passages in `docs/plans/riverbed-v1-phase-6-deploy.md:381,830` are corrected) |
| Live CI run on HEAD `fea3431` | `gh run view 52841603970 --repo nick-vogel/riverbed` + `build` job log `163576392803` | Pass (all 10 jobs green: `typecheck`, `lint`, `unit (1..2)`, `build` including `Built server ends when it is told to stop` in `15ms`, `app`, `request (1..3)`, `checks`) |
| Phase 4.5 Tautology audit | Static audit of all 21 new tests for removal tests and tautology shapes + `git show "$BASE":<path>` check against base versions of `vite.config.ts`, `Dockerfile`, `src/payload.config.ts`, `src/collections/Waitlist.ts`, `src/lib/jobTasks.ts` | Pass (0 removal tests, 0 tautology shapes; all 5 base-file checks confirm the assertions fail against `$BASE`). Full base-worktree test execution (`git worktree add`) not run per non-Claude reviewer rules (`git worktree add` stays out of the run). |
| Staging redeploy check (no exit 137) | Not run | Post-merge operational check on staging after deploying this branch's image; cannot run pre-PR |

**Overall:** Every pre-merge acceptance criterion and constraint in issue `nick-vogel/riverbed#126` holds and is independently proved against the built server (`.output/server/index.mjs`). Idle shutdown after database use exits with code 0 in ~16ms, in-flight keep-alive requests receive `connection: close` and finish cleanly, tracked background work (feed adds, OPML imports, scope refreshes, `/api/payload-jobs/run`, and waitlist mail) drains across multiple bundle chunks via `globalThis`, work exceeding `SERVER_SHUTDOWN_TIMEOUT` is cut cleanly with exit 0 under Docker's 10s grace period, dev server shutdown is untouched, and both Dokploy default-order notes in `docs/plans/riverbed-v1-phase-6-deploy.md` are fixed. One LOW hygiene defect was introduced in `scripts/gate-production-boot.mjs`, where the new `slowMailServer` overrides leave behind dead `SMTP_PORT`/`SMTP_HOST` assignments, an unused `laneSmtpPort` import, and a now-false comment. The branch is ready to open a PR with that LOW cleanup as a quick fix or follow-up.

## Confirmed Issues

### 1. Dead `SMTP_PORT`/`SMTP_HOST` setup, unused `laneSmtpPort` import, and stale comment in `scripts/gate-production-boot.mjs` — LOW
- **Location:** `scripts/gate-production-boot.mjs:60` and `scripts/gate-production-boot.mjs:230-237` (unconditionally overwritten at `scripts/gate-production-boot.mjs:273-279`)
- **Attribution:** Introduced - verified with `git show fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077:scripts/gate-production-boot.mjs` (lines 230-237 were live on `$BASE` before this branch added `Object.assign(childEnv, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(mail.port), ... })` at lines 274-279 without cleaning up the earlier lines). Violates `leave-the-code-better` and `comments-must-be-load-bearing`.
- **Real-world trigger:** A maintainer reading `childEnv` at lines 230-237 is told "this gate sends no mail", that `SMTP_PORT` uses `laneSmtpPort()`, and that a named `SMTP_HOST` in the shell wins, when lines 273-279 unconditionally overwrite both with the local `slowMailServer`. No runtime impact because the overwrite always runs before `spawn(...)`; rated LOW.
**Evidence** - `scripts/gate-production-boot.mjs:230-238` vs `:273-279`:
```js
  // `src/lib/smtpPort.ts` refuses an unset port rather than falling back to the
  // main checkout's mailbox, so the value is required even though this gate sends
  // no mail. It is this lane's own port, so nothing can land in another lane's
  // mailbox if something does send.
  SMTP_PORT: String(laneSmtpPort()),
  // Not lane-scoped, and required only because the process refuses to start
  // without them. A named value wins.
  SMTP_HOST: process.env.SMTP_HOST || 'localhost',
```
and lines 273-279:
```js
const mail = await slowMailServer({ delayMs: 1_500 })
Object.assign(childEnv, {
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: String(mail.port),
  SMTP_USER: '',
  WAITLIST_NOTIFY_TO: 'operator@example.com',
})
```
**Failure mode** - Reading `scripts/gate-production-boot.mjs` top to bottom shows contradictory mail configuration (`laneSmtpPort()` + inherited `SMTP_HOST` claimed live, then silently replaced 35 lines later) and keeps `laneSmtpPort` imported for no live use.
**Recommended fix** - Delete the unused `laneSmtpPort` import and the overwritten `SMTP_PORT`/`SMTP_HOST` properties and obsolete comment, leaving the existing `// Not lane-scoped, and required only because the process refuses to start without them. A named value wins.` comment directly above the three secrets it still accurately describes:
```diff
--- a/scripts/gate-production-boot.mjs
+++ b/scripts/gate-production-boot.mjs
@@ -57,7 +57,6 @@ import {
   laneMongoUrl,
   laneName,
   lanePort,
-  laneSmtpPort,
   portHolder,
   redact,
 } from './lib/lane.mjs'
@@ -227,14 +226,9 @@ const childEnv = {
   // `src/lib/auth.ts` names the MAIN CHECKOUT. `scripts/dev.mjs` fills it for the
   // dev server for the same reason.
   APP_URL: origin,
-  // `src/lib/smtpPort.ts` refuses an unset port rather than falling back to the
-  // main checkout's mailbox, so the value is required even though this gate sends
-  // no mail. It is this lane's own port, so nothing can land in another lane's
-  // mailbox if something does send.
-  SMTP_PORT: String(laneSmtpPort()),
   // Not lane-scoped, and required only because the process refuses to start
   // without them. A named value wins.
-  SMTP_HOST: process.env.SMTP_HOST || 'localhost',
   PAYLOAD_SECRET: process.env.PAYLOAD_SECRET || 'dev',
   BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET || 'dev',
   CRON_SECRET: process.env.CRON_SECRET || 'dev',
```
**Remediation brief**
- **Design intent:** `scripts/gate-production-boot.mjs` boots `.output/server/index.mjs` against a dedicated local `slowMailServer` (`127.0.0.1:<ephemeral>`) so SIGTERM can be sent mid-mail and verified for clean drain. `childEnv` should declare each variable once, with the mail settings owned solely by the `slowMailServer` block.
- **Full surface:** `scripts/gate-production-boot.mjs:60` (import list) and `scripts/gate-production-boot.mjs:230-237` (`childEnv` literal). Confirmed via `git grep -n "laneSmtpPort" scripts/` that no other line in `gate-production-boot.mjs` uses `laneSmtpPort`, and confirmed via `git grep -n "SMTP_PORT\|laneSmtpPort" scripts/ src/` that no unit test scans `gate-production-boot.mjs` for `laneSmtpPort`.
- **Must preserve:** `Object.assign(childEnv, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(mail.port), SMTP_USER: '', WAITLIST_NOTIFY_TO: 'operator@example.com' })` at `scripts/gate-production-boot.mjs:274-279` must remain unconditional before `spawn(...)`; `scripts/lib/lane.test.mjs`, `scripts/lib/gate-suites.test.mjs`, `src/lib/smtpPort.test.ts`, `pnpm lint`, and `node scripts/gate-production-boot.mjs` (plain and `--s3`) must all stay green.
- **Do not touch:** `scripts/gate-production-boot.mjs:273-279` (`slowMailServer` setup) and `scripts/gate-production-boot.mjs:405-439` (the stop assertions and Mongo cleanup).
- **Proof:** `pnpm exec vitest run scripts/lib/lane.test.mjs scripts/lib/gate-suites.test.mjs src/lib/smtpPort.test.ts && pnpm lint && node scripts/gate-production-boot.mjs` (after verifying `git grep -n "laneSmtpPort" scripts/gate-production-boot.mjs` returns no matches).

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `runningWork.ts` microtask cleanup ordering (`src/lib/runningWork.ts:21-24`) - calling `.then(() => {}, () => {}).finally(() => running.delete(settled))` deletes `settled` one microtask after `work` settles (verified with `node --experimental-strip-types`: `finishRunningWork` called on the exact same microtask as `await trackRunningWork(Promise.resolve())` sees `waited.length === 1`, and `0` on the next microtask), but `settled` itself is already queued to resolve in 0ms on that next microtask, so Nitro's `waitUntil(settled)` adds zero real delay and nothing leaks.
- `runningWork.ts` attaching a rejection handler to `work` (`src/lib/runningWork.ts:21-24`) - required so `waitUntil(settled)` never fails Nitro shutdown; `trackRunningWork` returns the original `work` promise so awaiting or catching callers still receive the rejection (tested in `src/lib/runningWork.test.ts:65-78`), and all three production callers handle rejections (`notifyWaitlistSignup` catches internally, `triggerJobNow` chains `.catch(() => {})`, and `/run` returns to Payload's HTTP handler).
- `cleanExitPlugin.ts` calling `process.exit(0)` synchronously inside Nitro's `close` hook (`src/lib/cleanExitPlugin.ts:30`) - verified in `.output/server/index.mjs` that `cleanExitPlugin` is the only plugin registering a `close` hook, `server.ready()` failures exit 1 directly without invoking `close`, `trapUnhandledErrors()` does not invoke `close`, and Nitro's `setupCloseHooks` calls `close` only after `closing` and `callShutdownHooks` (including `waitUntil` work or `SERVER_SHUTDOWN_TIMEOUT`) have completed.
- `cleanExitPlugin.ts` `response` hook mutating headers on in-flight responses (`src/lib/cleanExitPlugin.ts:18-24`) - verified in `.output/server/index.mjs:1679`, `h3` `toResponse`, `srvx` `_sendNodeResponse`, and live probes against `.output/server/index.mjs` that `connection: close` is sent on the wire for both static and dynamic routes, closing keep-alive sockets promptly (~160ms), while immutable `Response.redirect` headers are caught safely and bounded by `SERVER_SHUTDOWN_TIMEOUT=8`.
- `src/payload.config.ts:206-214` wrapping `endpoint.handler(req)` rather than `recoverBeforeRun` - `recoverBeforeRun` is two short idempotent Mongo queries and a kill mid-`recoverBeforeRun` is harmlessly recovered by the next cron tick; `runJobsEndpoint` (`/run`) is confirmed to be the sole endpoint on `defaultJobsCollection` in `node_modules/payload/dist/queues/config/collection.js:104-105`.
- `scripts/gate-production-boot.mjs:416-420` not calling `res.text()` on the `POST /app-waitlist` `fetch` response - the ~25-byte JSON response completes immediately on the server and both plain and `--s3` live runs exited `18ms`/`17ms` after the last mail with zero hung sockets.
- `scripts/gate-production-boot.mjs:435-439` Mongo cleanup collection names - confirmed against `scripts/lib/collection-taxonomy.mjs:99` (`waitlists` + `versionsCollectionForSlug('waitlist')` -> `_waitlist_versions`) and `src/lib/waitlistLimit.ts:9` (`waitlistLimits`), and cleanup runs unconditionally even if earlier `assert(...)` checks fail.
- `scripts/lib/clean-exit.mjs:62-95` (`slowMailServer`) SMTP handling and `withSignalHandling` env stripping - verified against `node_modules/.pnpm/srvx@1.0.11/node_modules/srvx/dist/_chunks/_plugins.mjs:26` that `CI` and `TEST` are the exact two env vars that disable `gracefulShutdownPlugin`, and verified live with `nodemailer` and `gate-production-boot.mjs` that `slowMailServer` delays and counts both sequential messages accurately.
- `src/lib/cleanExitPlugin.test.ts:74-88` source-text assertions on `vite.config.ts`, `Dockerfile`, and `src/payload.config.ts` - matches the established repo precedent in `scripts/lib/tslib-workaround.test.mjs`, uses `codeOf(...)` to strip comments on JS/TS files, asserts positive wiring rules (not removals), and fails against `$BASE`.

## Minor / nits

- `src/lib/cleanExitPlugin.test.ts:12-14` states `WHAT THIS CANNOT OBSERVE` for the Nitro plugin and points at `gate-clean-exit.mjs` and `gate-production-boot.mjs`, neither of which exercises a mid-flight `/api/payload-jobs/run` stop (the `/run` wiring is pinned by the source-text test at line 85). No action required unless a cron-stop gate is later wanted.

## Test quality

Tests added: 21 (6 in `scripts/lib/clean-exit.test.mjs`, 6 in `src/lib/runningWork.test.ts`, 7 in `src/lib/cleanExitPlugin.test.ts`, 1 in `src/collections/Waitlist.notify.test.ts`, 1 in `src/lib/jobTasksTrigger.test.ts`) · green against `$BASE`: 0 (checked statically via `git show "$BASE":<path>` for all 5 touched targets; full base-worktree `git worktree add` run skipped per non-Claude reviewer rules) · removal tests found: 0 · tautology shapes found: 0. Every new test asserts a real behavioural or config-wiring rule from issue `#126`, uses `WHAT THIS CANNOT OBSERVE` comments where a real Nitro/bundle environment is absent, and cleans up `Symbol.for('riverbed.runningWork')` between cases so tests cannot bleed into each other.

## Before opening the PR

- **CI readiness:** Green on HEAD `fea3431` (CI run `52841603970`, all 10 jobs passed, including the new `Built server ends when it is told to stop` step in `build`), local `pnpm typecheck`, `pnpm lint`, full `pnpm exec vitest run` (170/170 files, 2,371/2,371 tests), `actionlint`, `node scripts/gate-clean-exit.mjs`, `node scripts/gate-production-boot.mjs`, and `node scripts/gate-production-boot.mjs --s3`.
- **Commit hygiene:** Working tree is clean (0 uncommitted files, 0 untracked files outside this new review doc). Commit message is in Nick's voice with zero AI attribution and zero em-dashes. Commit this review doc separately as `riverbed#126 pre-PR review 1` if desired.
- **Likely reviewer asks:** Confirm after deploying to staging that the replaced container task exits with code 0 instead of 137 (the final post-deploy check in issue `#126`).

## Verdict

**Ready with follow-ups** (0 CRITICAL, 0 HIGH, 0 MEDIUM, 1 LOW). No blockers prevent opening the PR. Finding 1 (LOW dead `SMTP_PORT`/`SMTP_HOST` lines and stale comment in `scripts/gate-production-boot.mjs`) can be cleaned up either before opening the PR or as a follow-up.
