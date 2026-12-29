# Pre-PR review: riverbed#50 Listen for Ctrl-C before the child starts

**Branch:** `riverbed-50-signal-before-spawn` vs `origin/main` (merge-base `b77962f26d47a250fd144ec7c8bfff8a90800ae9`)
**Reviewed at:** HEAD `60c67916cac8524b0165b6e1d4b1e47085424198` (riverbed#50 Listen for Ctrl-C before the child starts), no uncommitted changes, 2 files, +32 / −4
**Reviewed against:** nick-vogel/riverbed#50, the text of PR #51, `CLAUDE.md`, `.claude/rules/`, the global rules. First review of this branch (`--fresh`).
**Date:** 2026-12-28
**Reviewer:** 1 code-review agent + verify pass (Claude Opus 5.6)

## What was verified and how

All runs were on one Mac with Node 26.3.0, which is below the repo's `>=26.13.1`. The PR's own CI jobs are green at this HEAD.

| Check | Method | Result |
| --- | --- | --- |
| Unit suite | `pnpm exec vitest run` | 130 files, 1773 tests, pass |
| Typecheck, lint | `pnpm typecheck`, `pnpm lint` | pass |
| New test against the old launcher | the branch's test file in a checkout of the merge-base | the new test fails by timeout, the other four pass |
| New test against the old launcher, busy machine | the same, 24 runs, 8 at once, beside 16 busy loops on 14 cores | 24 of 24 fail, as they should |
| New test against the old launcher, signal sent 400 ms late | `repro/old-order-late-signal.patch` | the new test passes, finding 1 |
| The bug itself, with nothing slowed down | 400 launches of each version, 4 at a time, SIGINT 0 to 6 ms after the launcher's last line before `runChild` | old launcher left 38 children running, new launcher 0 |
| SIGTERM in the gap | a signal sent from inside `spawn` | passed on, and the launcher dies of SIGTERM |
| SIGTERM dropped from the launcher | `repro/sigterm-not-forwarded.patch` | all five tests still pass, finding 2 |
| Forwarding removed, and forwarders left on at the re-raise | each break in a scratch copy | both signal tests fail for each |
| Command that can't start | the two unit tests, and both cases again with a SIGINT already waiting | ENOENT and ENOTDIR exit 1 and name the command |
| Child that ends by itself | the exit code test, and a child killed by SIGTERM, SIGKILL and SIGSEGV | code 7 comes back as 7, and the signals as 143, 137 and 139 |
| Callers | read `scripts/dev.mjs` and `scripts/with-env.mjs`. Ran two nested launchers, the shape `with-env` has without `sops`, and signalled the outer one alone | the innermost child stops for SIGINT and SIGTERM |
| Same gap elsewhere | searched `scripts/` for `spawn(` and signal listeners, then `repro/production-boot-gap.mjs` | one more place, finding 3 |
| Recommended fixes | `repro/recommended-fixes.patch` in a scratch checkout, then the two launcher breaks on top | six tests pass, lint is clean, and each break fails the test it should |
| `pnpm dev`, the gates, `sops exec-env` | not run: out of bounds for this review | see A |

**Overall:** The fix is correct and meets the issue. The launcher listens before it starts the child, nothing the moved lines did was lost, and the new test fails on the old code. The four findings are LOW: two gaps in what the test guards, one other script with the same gap, and one comment.

## Approach decisions

- **Signal and spawn order:** attach the listeners first, then spawn. A listener runs only after the current synchronous code ends, so it can name a child that is assigned later. `scripts/lib/run-child.mjs` is the precedent, and finding 3 follows it.
- **How a test sees an orphan:** wait for `close` on the launcher, not `exit`. An orphan holds the piped output open, so the test times out. Set in riverbed#44 (`21c35a9`, Make the interrupt test see an orphaned child), and kept here.
- **How a test hits the gap:** send the signal from inside a stand-in `spawn`, before it returns. This replaces the 300 ms hold (finding 1).

## Confirmed Issues

### 1. The new test passes on the old code when its signal comes more than 300 ms late — LOW

- **Location:** `scripts/lib/run-child.test.mjs:59` and `:65-67`
- **Attribution:** introduced. The test is new in `60c6791`.
- **Real-world trigger:** the test process stalls for over 300 ms between the child's first line and its own signal, on a run where someone has broken the order again. The break then goes unseen on that run. It cannot fail a correct launcher. LOW: 24 of 24 runs on a busy machine still caught the old code.

**Evidence**

```js
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
...
    await once(child.stdout, 'data')
    child.kill('SIGINT')
```

**Failure mode** — The issue asks for a signal "inside that gap every time". The gap is held open by a timer, and the signal comes from another process. With the old launcher and a signal 400 ms late, all five tests pass.

**Recommended fix** — Send the signal from inside the stand-in `spawn`, so no timer decides:

```diff
   // The signal can come before `spawn` has returned to the launcher: the child is a
-  // process of its own by then. This holds the launcher in that gap for 300 ms.
+  // process of its own by then.
   it('passes on a signal that comes while the child is still being started', async () => {
-    const file = launcher('/bin/sh', ['-c', 'echo ready; exec sleep 30'])
-    const slowSpawn = join(mkdtempSync(join(tmpdir(), 'run-child-slow-')), 'slow-spawn.mjs')
+    const file = launcher('/bin/sh', ['-c', 'exec sleep 30'])
+    const signalInSpawn = join(mkdtempSync(join(tmpdir(), 'run-child-signal-')), 'signal-in-spawn.mjs')
     writeFileSync(
-      slowSpawn,
+      signalInSpawn,
@@
   const child = spawn(...args)
-  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
+  process.kill(process.pid, 'SIGINT')
   return child
@@
-    const child = spawn(process.execPath, ['--import', slowSpawn, file], { stdio: ['ignore', 'pipe', 'ignore'] })
-    await once(child.stdout, 'data')
-    child.kill('SIGINT')
+    const child = spawn(process.execPath, ['--import', signalInSpawn, file], { stdio: ['ignore', 'pipe', 'ignore'] })
     const [code, signal] = await once(child, 'close')
```

**Remediation brief**

- **Design intent:** `runChild` attaches its SIGINT and SIGTERM listeners, then spawns one child. A signal that arrives before `spawn` returns waits until the function has ended, then goes to the child. With no listener, the same signal ends the launcher at once and the child lives on.
- **Full surface:** `scripts/lib/run-child.test.mjs:47-70`, one test. `scripts/lib/run-child.mjs` does not change.
- **Must preserve:** the real `spawn` runs before the signal is sent, so there is a child to leave behind. The wait is on `close` with stdout piped, and the exact `{ code: null, signal: 'SIGINT' }` check stays. The older test at `:34-45` keeps its wait for the child's first line. Dropping `echo ready` here is intended, because nothing waits for it any more.
- **Do not touch:** the 5 second limit. A longer one hides an orphan, as PR #51 says.
- **Proof:** `sh docs/reviews/riverbed-28/repro/run-mutant.sh ../../riverbed-50/repro/old-order-late-signal.patch scripts/lib/run-child.test.mjs` exits 0 now, which is the miss. That patch adds its delay to a line the fix removes, so it stops applying afterwards. After the fix, `sh docs/reviews/riverbed-28/repro/run-mutant.sh ../../riverbed-50/repro/old-order.patch scripts/lib/run-child.test.mjs` must exit non-zero, and `pnpm exec vitest run scripts/lib/run-child.test.mjs` must pass.

### 2. No test fails when the launcher stops passing on SIGTERM — LOW

- **Location:** `scripts/lib/run-child.test.mjs:34-70`. The rule is at `scripts/lib/run-child.mjs:6`.
- **Attribution:** pre-existing, exposed. The older test sent only SIGINT too. The issue names both signals, and the branch's new test covers one.
- **Real-world trigger:** a later edit to the signal list. A plain `kill` sends SIGTERM, so stopping the launcher that way would leave the dev server running. The code is right today, so it is LOW.

**Evidence**

```js
const FORWARDED = ['SIGINT', 'SIGTERM']
```

**Failure mode** — With `'SIGTERM'` taken out of that list, all five tests pass.

**Recommended fix** — Run the gap test once per signal. This goes on top of finding 1:

```diff
-  it('passes on a signal that comes while the child is still being started', async () => {
+  it.each(['SIGINT', 'SIGTERM'])('passes on a %s that comes while the child is still being started', async (sent) => {
@@
-  process.kill(process.pid, 'SIGINT')
+  process.kill(process.pid, ${JSON.stringify(sent)})
@@
-    expect({ code, signal }).toEqual({ code: null, signal: 'SIGINT' })
+    expect({ code, signal }).toEqual({ code: null, signal: sent })
```

**Remediation brief**

- **Design intent:** both signals take the same path: listen, pass on, wait for the child, take the listeners off, die of the same signal.
- **Full surface:** `scripts/lib/run-child.test.mjs:49-70`, the test finding 1 rewrites. The stand-in is written as a template string, so `sent` goes in through `JSON.stringify`.
- **Must preserve:** the two signal names are written out in the test. Importing `FORWARDED` would let the test shrink with the list. The older test at `:34-45` stays as it is.
- **Do not touch:** `scripts/lib/run-child.mjs`.
- **Proof:** `sh docs/reviews/riverbed-28/repro/run-mutant.sh ../../riverbed-50/repro/sigterm-not-forwarded.patch scripts/lib/run-child.test.mjs` exits 0 now and must exit non-zero after.

### 3. The production boot gate still starts its server before it listens for signals — LOW

- **Location:** `scripts/gate-production-boot.mjs:280` and `:303-308`
- **Attribution:** pre-existing, untouched. `git diff b77962f -- scripts/gate-production-boot.mjs` is empty. Its comment says it works "exactly as it does in `scripts/dev.mjs`", which stopped being true with this branch.
- **Real-world trigger:** a signal sent to the gate process alone while its server is being started. The server then keeps the port and the next run refuses. LOW: the gate is run by hand, the window is short, and Ctrl-C in a terminal reaches the server directly.

**Evidence**

```js
const server = spawn(process.execPath, [ENTRY], {
...
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.kill(signal)
    process.exit(130)
  })
}
```

**Failure mode** — `repro/production-boot-gap.mjs` runs these lines from the real file with a stand-in server and a signal inside `spawn`. The stand-in is still running after the gate ends, for SIGINT and for SIGTERM. With the fix it stops both times.

**Recommended fix** — Move the signal block, with its comment, above the `spawn`:

```diff
+// Ctrl-C has to reach the CHILD, exactly as it does in `scripts/dev.mjs`. Without
+// this the built server survives the interrupt, keeps this lane's port, and the
+// next run refuses on the port check for a reason the operator did not cause.
+for (const signal of ['SIGINT', 'SIGTERM']) {
+  process.on(signal, () => {
+    server.kill(signal)
+    process.exit(130)
+  })
+}
+
 const server = spawn(process.execPath, [ENTRY], {
@@
-// Ctrl-C has to reach the CHILD, exactly as it does in `scripts/dev.mjs`. Without
-// this the built server survives the interrupt, keeps this lane's port, and the
-// next run refuses on the port check for a reason the operator did not cause.
-for (const signal of ['SIGINT', 'SIGTERM']) {
-  process.on(signal, () => {
-    server.kill(signal)
-    process.exit(130)
-  })
-}
-
```

**Remediation brief**

- **Design intent:** the gate starts the built server, checks it, and stops it. An interrupted gate passes the signal to the server and exits 130. The listener can name `server` before that `const` is assigned, because no listener runs until the synchronous code after it has ended.
- **Full surface:** `scripts/gate-production-boot.mjs:280-308`. No other script both spawns a child and listens for signals.
- **Must preserve:** exit code 130 for both signals, and `stop()` with its SIGTERM, 5 second wait and SIGKILL. The gate keeps its own block and does not move to `runChild`, because it reads the server's output and goes on working while the server runs.
- **Do not touch:** `scripts/gate-content-restore.mjs`, which passes no signals on at all (see Reviewed and Dismissed).
- **Proof:** `node docs/reviews/riverbed-50/repro/production-boot-gap.mjs` exits 1 now and must exit 0 after. It needs no build and no port.

### 4. Comment hygiene — LOW

- `scripts/lib/run-child.test.mjs:39-40` — "A signal sent any earlier kills the launcher by default, which looks like a pass." → "A signal sent before `runChild` listens kills the launcher by default, which looks like a pass." A signal between the listeners and the child's first line is now passed on.

## Needs Further Investigation

### A. A signal sent to the outer launcher alone may stop at `sops`

When the encrypted env file is in use, `scripts/lib/with-env.mjs:110` puts `sops exec-env` between the outer and inner launchers. The outer one passes its signal to `sops`. In the source of `sops` 3.13.3, the version installed here, `exec-env` waits on its child with `cmd.Run()`, and neither that file nor `main.go` registers a signal handler. If so, `sops` dies and the inner launcher and the real command keep running, at any moment and not only in the gap. This is older than the branch and outside the issue.

**What would confirm it:** with the encrypted file in place, start `pnpm test`, send SIGTERM to the outer `with-env.mjs` process alone, and look for a `with-env.mjs --inner` process that is still there. If it is, `sops exec-env --same-process` is the first thing to try: it replaces `sops` with the command.

## Reviewed and Dismissed

- The new test goes red by timeout and not by its assertion — intended. An orphan holds the piped output open, so `close` never comes. It is a real failure on the old code, and the approach was set in riverbed#44.
- `child` could be undefined when a listener runs — no. Listeners run only after `runChild` has returned, and when the spawn throws, `cannotStart` exits first. Checked with a signal already waiting for ENOENT and ENOTDIR.
- Listening first could hide a command that can't start — no. Both cases still exit 1 and name the command.
- `scripts/gate-content-restore.mjs` and the suite runners that use `spawnSync` pass no signals on — a different matter from the order of two lines, and outside the issue.
- SIGHUP is not passed on — unchanged by this branch, and the issue names SIGINT and SIGTERM only.
- The test leaves a temporary folder behind — the other tests in the file do the same, and the system clears them.

## Minor / nits

- `scripts/lib/run-child.mjs:18-20` says a signal in the gap leaves the child running. That holds for a signal sent to the launcher alone. Ctrl-C in a terminal also reaches the child directly.
- A child that dies of SIGPIPE or SIGUSR1 makes the launcher exit 0, because Node does not die of either. Measured with a shell child. It is older than the branch, and no command the launcher runs is known to end that way.

## Test quality

Tests added: 1. Green against `b77962f`: 0. Tautology shapes found: 0. Removal tests: 0. To strengthen: the new test, by findings 1 and 2.

## Before opening the PR

- **CI readiness:** PR #51 is open and its checks are green at this HEAD. The unit suite, types and lint pass here too.
- **Commit hygiene:** one commit with a clear subject. This doc and its `repro/` folder are uncommitted.
- **Likely reviewer asks:** a SIGTERM case (finding 2).

## Verdict

**Ready, with follow-ups.** Nothing blocks the merge. Every "Done when" line of the issue is met, with one limit: the test hits the gap by a 300 ms margin and not by construction. Findings 1, 2 and 4 are small and all in the test file this branch already changes. Finding 3 can go with them or into its own issue.
