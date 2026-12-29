# Pre-PR review: riverbed#50 Listen for Ctrl-C before the child starts (adversarial)

**Branch:** `riverbed-50-signal-before-spawn` vs `origin/main` (merge-base `b77962f26d47a250fd144ec7c8bfff8a90800ae9`, `Merge pull request #47 from nick-vogel/riverbed-44-gate-waits`)
**Reviewed at:** HEAD `94d47cd50b5435afc69b14a9d129a5b9c6ff1c76` (`riverbed#50 pre-PR review 1`), no uncommitted changes, 8 files total, +459 / -4. The code is two files: `scripts/lib/run-child.mjs` and `scripts/lib/run-child.test.mjs`.
**Reviewed against:** `nick-vogel/riverbed#50`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global rules `tests-can-go-red` and `whole-surface-of-a-change`
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (effort level not visible to the session), adversarial pass

## What was verified and how

"In the gap" means a preload held the launcher inside `spawn` until the real child had written its process id, then sent the signal, all before `spawn` returned. The base launcher is `run-child.mjs` at the merge-base. The first base run was thrown away because the file had been extracted wrongly; the results below are from the rerun.

| Check | Method | Result |
| --- | --- | --- |
| Setup: lint and tests at HEAD | `pnpm exec eslint` on the two code files, `pnpm exec vitest run` | clean; 130 files, 1773 tests pass |
| 1. SIGINT or SIGTERM in the gap | one launch per signal, on each launcher | Held: HEAD leaves no child and dies of the same signal. Base leaves the child running both times |
| 2. Ctrl-C to the whole process group in the gap | launcher in its own group, signal sent to the group | Held: no child left, launcher dies of SIGINT |
| 3. SIGINT, SIGINT, SIGTERM in the gap | child that cleans up for 400 ms, then exits 3 | Held: launcher waits and exits 3 |
| 4. A command that cannot start, with a signal already waiting | ENOENT with each signal, ENOTDIR, and an argument with a null byte | Held: exit 1 and the command named, 4 of 4 |
| 5. The child finishes with 0 before the waiting signal is handled | signal in the gap, child already done | Held: exits 0, the child's own status |
| 6. A launcher that starts a launcher | 80 launches, 4 at a time, one signal to the outer one 20 to 150 ms after the start | Held: 0 processes left. Base also left 0, so this sweep does not tell the two apart |
| 7. The new test must fail before the fix, every time | new test against the base launcher: 20 runs, then 28 runs beside 28 busy processes on 14 cores | Held: red 48 of 48 |
| 8. The new test must not fail at random after the fix | new test at HEAD: 25 runs, then 30 under the same load | Held: green 55 of 55 |
| 9. The launcher stops listening for SIGTERM | removed SIGTERM from the list in a copy, ran the test file | **Broke:** all 5 tests pass (finding 1) |
| 10. A command that cannot start exits 0 | changed the exit code in a copy, ran the test file | Held: 2 tests go red |
| 11. The same gap in another script | the spawn-to-listener lines of `gate-production-boot.mjs`, unchanged, with a stand-in for the server | **Broke:** server left running for both signals (finding 2) |

**Overall:** The fix does what the issue asks. No signal in the gap left a child behind, and the new test is red without the fix on every run. Two LOW gaps remain: nothing tests the SIGTERM half of the rule, and one gate script still has the original bug.

## Confirmed Issues

### 1. No test fails when the launcher stops passing on SIGTERM — LOW

- **Location:** `scripts/lib/run-child.test.mjs:49-70`. The rule is at `scripts/lib/run-child.mjs:6`.
- **Attribution:** pre-existing, exposed. The test file at the merge-base has no SIGTERM either (`git show b77962f:scripts/lib/run-child.test.mjs | grep -c SIGTERM` prints 0). This branch adds the test for the issue's first criterion, which names both signals, and sends only SIGINT.
- **Real-world trigger:** a later edit to the signal list or to the listener. `kill <pid>` on the launcher would then leave the dev server or the test run going, with a green suite. The code is right today, so it is LOW.

**Evidence**

```js
const FORWARDED = ['SIGINT', 'SIGTERM']
```

```js
child.kill('SIGINT')
const [code, signal] = await once(child, 'close')
expect({ code, signal }).toEqual({ code: null, signal: 'SIGINT' })
```

**Failure mode:** with `'SIGTERM'` removed from the list, all 5 tests in the file pass.

**Recommended fix:** run the gap test once per signal.

```diff
-  it('passes on a signal that comes while the child is still being started', async () => {
+  it.each(['SIGINT', 'SIGTERM'])('passes on a %s that comes while the child is still being started', async (sent) => {
@@
-    child.kill('SIGINT')
+    child.kill(sent)
     const [code, signal] = await once(child, 'close')
-    expect({ code, signal }).toEqual({ code: null, signal: 'SIGINT' })
+    expect({ code, signal }).toEqual({ code: null, signal: sent })
```

**Remediation brief**

- **Design intent:** `runChild` listens for both signals, then spawns one child, passes a signal on, waits for the child, and dies the same way. If a signal is not listened for, the launcher dies at once and the child keeps the test's output pipe open, so `close` does not come and the test times out. That timeout is the red.
- **Full surface:** `scripts/lib/run-child.test.mjs:49`, `:67` and `:69`. In the same edit, correct the comment at `:39-40`: "A signal sent any earlier kills the launcher by default" is no longer true for the time between the listeners and the child's first line. Say "A signal sent before `runChild` listens kills the launcher by default".
- **Must preserve:** the 300 ms hold after the real `spawn`, the wait for the child's `ready` line, and the test at `:36`, which covers a signal after the start. The other four tests stay as they are.
- **Do not touch:** `scripts/lib/run-child.mjs`.
- **Proof:** `sh docs/reviews/riverbed-50/repro/adversarial-drop-sigterm.sh` exits 0 now, which is the miss, and must exit 1 after. `pnpm exec vitest run scripts/lib/run-child.test.mjs` must pass. This diff was run on a copy: 6 of 6 pass at HEAD, the SIGTERM case fails with SIGTERM dropped, and both cases fail on the base launcher.

### 2. The production boot gate still starts its server before it listens for Ctrl-C — LOW

- **Location:** `scripts/gate-production-boot.mjs:280` (spawn) and `:303-308` (listeners)
- **Attribution:** pre-existing, untouched. `git diff b77962f -- scripts/gate-production-boot.mjs` is empty. It is reported because `whole-surface-of-a-change` asks for every place the problem lives. The issue names only `runChild`.
- **Real-world trigger:** `kill <pid>` on the gate in the moment between the spawn and the listeners. The gate ends, the built server keeps the port, and the next run refuses to start. Ctrl-C in a terminal reaches the server directly as well, so it is not affected. The moment is short and only a developer or CI job meets it, so it is LOW.

**Evidence**

```js
const server = spawn(process.execPath, [ENTRY], {
```

```js
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.kill(signal)
    process.exit(130)
  })
}
```

**Failure mode:** a signal that arrives before `spawn` returns ends the gate by that signal, not with its own 130, and the server is left running. Shown for both signals with the gate's own lines and a `sleep` in place of the server. The full gate was not run.

**Recommended fix:** move the listener block, with its comment and otherwise unchanged, to just above the spawn.

```diff
+for (const signal of ['SIGINT', 'SIGTERM']) {
+  process.on(signal, () => {
+    server.kill(signal)
+    process.exit(130)
+  })
+}
+
 const server = spawn(process.execPath, [ENTRY], {
@@
-for (const signal of ['SIGINT', 'SIGTERM']) {
-  process.on(signal, () => {
-    server.kill(signal)
-    process.exit(130)
-  })
-}
-
```

**Remediation brief**

- **Design intent:** the gate starts the built server, watches its output while it probes it, and must take the server down with it. A listener runs only after the current synchronous code ends, and everything from the listeners to the spawn is synchronous, so `server` is set by the time a listener reads it. If `spawn` throws, the gate ends on that error before any listener runs.
- **Full surface:** `scripts/gate-production-boot.mjs:280` and `:300-308`. The other launcher, `scripts/lib/run-child.mjs`, is already fixed.
- **Must preserve:** exit code 130 for both signals, and `stop()` at `:293` with its SIGTERM, 5 second wait and SIGKILL. The comment at `:300-302` moves with its block.
- **Do not touch:** `scripts/gate-content-restore.mjs`. See its line under Reviewed and Dismissed.
- **Proof:** `node docs/reviews/riverbed-50/repro/adversarial-gate-boot-gap.mjs` exits 1 now and must exit 0 after. It finds the lines by the `// --- boot ---` and `// The captured output is the whole value` comments, so keep both. The move was run on a copy: the repro exits 0, and the gate ends with 130 for both signals.

## Reviewed and Dismissed

- held: SIGINT or SIGTERM in the gap. HEAD left no child and died of the same signal; the base launcher left the child running for both.
- held: Ctrl-C to the whole process group in the gap. No child left, and the launcher died of SIGINT.
- held: three signals in the gap with a child that cleans up. The launcher waited for the child and exited with its code, 3.
- held: a command that cannot start while a signal is waiting. ENOENT, ENOTDIR and a null byte in an argument all exit 1 and name the command. The base launcher died of the signal and named nothing.
- held: a child that ends with 0 before the waiting signal is handled. The launcher exits 0 where the base died of SIGINT. The function promises the child's own status, and the child did finish.
- held: a launcher inside a launcher. 80 launches left 0 processes. The base also left 0, so this shows no regression and is not proof of the fix.
- held: the new test against the base launcher. Red in 48 of 48 runs, 28 of them under heavy load.
- held: the new test at HEAD. Green in 55 of 55 runs, 30 of them under heavy load.
- held: the third criterion's tests. Two go red when a command that cannot start exits 0.
- cleared: the callers. `scripts/with-env.mjs:36` and `scripts/dev.mjs:24` ignore the return value, and the arguments, the return value and the exit codes are unchanged.
- cleared: `scripts/gate-content-restore.mjs:228` also spawns a child. It never listens for a signal, so it has no order to get wrong.
- not run: the real chain through `sops` and Vite. This run was not allowed to start `sops` or `pnpm dev`. The nested launcher sweep stands in for the two wrapper steps, without `sops` between them.

## Verdict

No merge blocker. Two proven breaks, both LOW, so both are follow-ups: the untested SIGTERM half (finding 1) and the same gap in the production boot gate (finding 2). The three criteria of riverbed#50 hold.
