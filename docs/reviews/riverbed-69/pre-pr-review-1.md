# Pre-PR review: riverbed#69 Run several gates with one command

**Branch:** `riverbed-69-run-several-gates` vs `origin/main` (merge-base `e809a2e4e47588a9aaf426f418f9107ece8afb73`, `Merge pull request #66 from nick-vogel/riverbed-65-demo-and-scripts`)
**Reviewed at:** HEAD `b9f9f810d33eb5a55936eba817432882b6264941` (`riverbed#69 Run several gates with one command`), no uncommitted changes and no untracked files at the start, 7 files total, +235 / −13
**Reviewed against:** `nick-vogel/riverbed#69`. No plan or earlier review names it
**Date:** 2026-12-29
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how

"Base" is the code at `e809a2e4e47588a9aaf426f418f9107ece8afb73` (`origin/main`), read with `git show` into a temporary folder outside the repo.

| Check | Method | Result |
| --- | --- | --- |
| Full unit suite | `pnpm exec vitest run` | 154 test files, 2,120 tests pass |
| Typecheck and lint | `pnpm run typecheck`, `pnpm run lint` | Clean, zero errors |
| Tautology audit: `gate-launch.test.mjs` | Ran the branch's test file against `$BASE`'s `scripts/lib/gate-launch.mjs` in a temp folder | 6 pre-existing pass; 3 of 4 new tests fail in assertions; 1 new test (`leaves a word that is not a gate name to the gate`) passes at base as a preservation guard for single-gate positional modes (`gate-c-limits verify-persist`) |
| Tautology audit: `run-gates.test.mjs` | Ran all 6 new tests against no-op stubs of `scripts/run-gates.mjs` and `scripts/lib/run-gates.mjs` in a temp folder | All 6 fail (assertions and missing log/order files); 0 removal tests, 0 tautology shapes |
| End-to-end `with-env.mjs` multi-gate run | Temp copy of `with-env.mjs`, `run-gates.mjs`, `scripts/lib/*`, `.env.example` as `.env`, and stub gates (`gate-a`, `gate-b`, `gate-fail`) with `SOPS_ENV_DIR` unset | All-pass run prints 2 gate lines + `gates: PASS: 2 of 2`, exit 0. Mixed run prints all 3 lines + `gates: FAIL: 2 of 3 passed, failed: gate-fail`, exit 1. Bad second path (`gate-a scripts/gate-b.mjs`) runs only `gate-a` and exits 0 (finding 1) |
| CLI refusal before SOPS | `node scripts/with-env.mjs gate gate-poll gate-nope` and `... gate-poll gate-seo --list` | Both refuse with exit 2 in the outer step before decrypting or running any gate |
| Argument parsing matrix | `node docs/reviews/riverbed-69/repro/finding-1-path-second-arg.mjs` | Confirmed 5 path/extension shapes in position 2 silently run single-gate mode (finding 1) |
| Direct empty invocation | `node scripts/run-gates.mjs` | Prints `gates: PASS: 0 of 0`, leaves an empty temp dir, exits 0 (finding 2) |
| Signal forwarding & error cleanup | `node docs/reviews/riverbed-69/repro/finding-3-listener-leak.mjs` and a 2-of-2 interrupted-exit-0 harness | Confirmed `openSync` throw leaks `SIGINT` and `SIGTERM` listeners (+1 each); `child.on('error')` works on missing `cwd` (`could not start (ENOENT)`) and is untested (finding 3) |
| Gate CLI arg, stdin, and signal audit | `git grep` across all `scripts/gate-*.mjs` for `argv`, `stdin`, `isTTY`, `SIGINT`, `SIGTERM` | Only 2 gates take bare positional words (`gate-b-flag`, `gate-c-limits`); only `gate-production-boot` traps `SIGINT`/`SIGTERM` (exits 130); no top-level gate reads its own stdin |
| Not run | Live gates against a running dev server, Mongo, Mailpit, or `sops exec-env` decryption | No lane server or Mailpit is running in this worktree, and no real gate or SOPS wrapper logic changed. Full base-checkout run via `git worktree add` was not used per non-Claude reviewer rules (`git show` into a temp dir covered the standalone module audit) |

**Overall:** the multi-gate runner meets the core requirements cleanly: sequential execution, continuing past failures, per-run log files, non-zero exit on any failure, Ctrl-C forwarding with cleanup wait, and `CLAUDE.md` documentation. One MEDIUM defect should be fixed before opening the PR: passing a path or misspelled filename as the second gate (such as tab-completed `scripts/gate-seo.mjs`) silently falls back to single-gate mode and exits 0 without running the second gate. Two LOW hygiene findings round out the list.

## Approach decisions

- `gateArgv` keeps bare non-gate words like `verify-persist` and `open` in single-gate mode so `pnpm gate gate-c-limits verify-persist` and `pnpm gate gate-b-flag open` continue to work without coupling `gate-launch.mjs` to a per-gate mode table. Finding 1 widens only the multi-gate trigger to catch arguments that look like gate paths or `.mjs` files (`/(?:^|\/)gate-/` or `.mjs` suffix, excluding flags).
- `scripts/run-gates.mjs` refuses an empty gate list rather than printing PASS, mirroring `runMembers` in `scripts/lib/gate-suites.mjs:153-156`.

## Confirmed Issues

### 1. A path or misspelled gate filename in position 2 silently skips the second gate and exits 0 — MEDIUM

- **Location:** `scripts/lib/gate-launch.mjs:42`
- **Attribution:** introduced by `b9f9f81` (`riverbed#69 Run several gates with one command`). `git show e809a2e:scripts/lib/gate-launch.mjs` had only single-gate mode; `git log --oneline --reverse -S'rest.some' e809a2e..HEAD` names `b9f9f81`.
- **Real-world trigger:** Nick or an agent runs `pnpm gate gate-poll scripts/gate-seo.mjs` (for example by tab-completing the second gate from the repo root, or pasting paths from a suite list or review doc), or `pnpm gate gate-poll gate-seo.js` (`.js` extension typo), or `pnpm gate gate-poll ../gate-seo`. Because the second argument does not match `GATE_NAME`, `gateArgv` falls back to single-gate mode, runs only `gate-poll.mjs` with the second argument ignored by `gate-poll`, and exits 0. The same argument is refused in position 1 (`pnpm gate scripts/gate-seo.mjs`) and in position 3 beside another bare gate name (`pnpm gate gate-poll gate-dot scripts/gate-seo.mjs`), but silently dropped in a two-gate call.

**Evidence**

```js
  const [first, ...rest] = argv
  const file = gateFile({ root, name: first })
  if (!rest.some((arg) => GATE_NAME.test(bareName(arg)))) return [execPath, file, ...rest]
  const flag = rest.find((arg) => arg.startsWith('-'))
  if (flag) throw new Error(`${flag} cannot go with several gates. Run the gate that takes it on its own.`)
  for (const name of rest) gateFile({ root, name })
  return [execPath, join(root, 'scripts', 'run-gates.mjs'), ...argv.map(bareName)]
```

**Failure mode:** `node docs/reviews/riverbed-69/repro/finding-1-path-second-arg.mjs` fails on all 5 bad position-2 shapes (`scripts/gate-dot.mjs`, `scripts/gate-dot`, `../gate-dot`, `gate-dot.js`, `other.mjs`), returning `[execPath, '<root>/scripts/gate-poll.mjs', '<bad>']` instead of throwing. End-to-end against `scripts/with-env.mjs gate gate-a scripts/gate-b.mjs` in a temp checkout with stub gates, only `gate-a` ran and the command exited 0.

**Recommended fix**

```diff
 const bareName = (arg) => (arg.endsWith('.mjs') ? arg.slice(0, -4) : arg)
+const looksLikeGate = (arg) =>
+  !arg.startsWith('-') && (GATE_NAME.test(bareName(arg)) || /(?:^|\/)gate-/.test(arg) || arg.endsWith('.mjs'))
@@
-  if (!rest.some((arg) => GATE_NAME.test(bareName(arg)))) return [execPath, file, ...rest]
+  if (!rest.some(looksLikeGate)) return [execPath, file, ...rest]
```

And add cases in `scripts/lib/gate-launch.test.mjs` covering `['gate-poll', 'scripts/gate-dot.mjs']`, `['gate-poll', '../gate-dot']`, `['gate-poll', 'gate-dot.js']`, and `['gate-poll', 'other.mjs']` (all throwing `/not a gate/`), plus a case verifying a flag containing `gate-` (`['gate-poll', '--case=gate-dot']`) still stays in single-gate mode.

**Remediation brief**

- **Design intent:** `gateArgv` sits inside the env wrapper's outer and inner steps, validates every gate name before SOPS decrypts anything or any gate runs, and dispatches either a single gate with its flags/mode word (`gate-c-limits verify-persist`, `gate-b-flag open`) or `scripts/run-gates.mjs` for a list of bare gate names. Any non-flag argument after the first gate that looks like a gate name, a path to a `gate-*` file, or a `.mjs` file enters the list branch so `gateFile` rejects invalid forms before anything runs. Plain non-gate words like `verify-persist` or `open` still pass through to the single gate.
- **Full surface:** `scripts/lib/gate-launch.mjs:18` (add `looksLikeGate`), `scripts/lib/gate-launch.mjs:42` (use `looksLikeGate` in `rest.some`), and `scripts/lib/gate-launch.test.mjs:71-78` (add the 2-arg refusal cases and `--case=gate-dot` preservation case). No other caller builds gate argv (`git grep gateArgv` shows only `scripts/lib/with-env.mjs:92` and `scripts/lib/gate-launch.test.mjs`).
- **Must preserve:** single-gate arguments across all 9 `argv`-reading gates in `scripts/gate-*.mjs`: bare mode words (`verify-persist`, `open`, `closed`, `trip`), flags (`--fast`, `--list`, `--s3`, `--shard=1/3`, `--case=<name>` including `--case=gate-dot`), and arbitrary flag-followed words (`['gate-poll', '--fast', 'two words']`). Pinned by `scripts/lib/gate-launch.test.mjs` and `scripts/lib/with-env.test.mjs`.
- **Do not touch:** the refusal order for flags beside several gates (`scripts/lib/gate-launch.mjs:43-44`) and the bare-word pass-through for `verify-persist` (`scripts/lib/gate-launch.test.mjs:64-70`). See Reviewed and Dismissed on bare words like `env` in position 2.
- **Proof:** `node docs/reviews/riverbed-69/repro/finding-1-path-second-arg.mjs` (exits 1 with 5 FAIL lines now; must exit 0 after the fix), plus `pnpm exec vitest run scripts/lib/gate-launch.test.mjs scripts/lib/with-env.test.mjs`.

### 2. Running `scripts/run-gates.mjs` directly with no gate names prints `gates: PASS: 0 of 0` and exits 0 — LOW

- **Location:** `scripts/run-gates.mjs:13-19` and `scripts/lib/run-gates.mjs:51-57`
- **Attribution:** introduced by `b9f9f81` (`riverbed#69 Run several gates with one command`). Both files are new on this branch.
- **Real-world trigger:** someone runs `node scripts/run-gates.mjs` directly with no arguments (or with a shell variable that expanded to empty), mirroring how `CLAUDE.md` invokes `node scripts/<script>.mjs` directly. It creates an empty `riverbed-gates-*` temp directory, prints `gates: PASS: 0 of 0`, and exits 0. Cannot occur through the documented `pnpm gate` entry point because `gateArgv` refuses an empty list first; violates `nearest-in-repo-precedent` (`scripts/lib/gate-suites.mjs:153-156` and `scripts/lib/gate-suites.test.mjs:119-123` explicitly fail on an empty gate list so zero gates never report PASS).

**Evidence**

```js
// scripts/run-gates.mjs:12-19
const root = runFromRepoRoot()
const files = process.argv.slice(2).map((name) => gateFile({ root, name }))
const logDir = mkdtempSync(join(tmpdir(), 'riverbed-gates-'))
const { results, interrupted } = await runGates({ files, logDir, cwd: root })
const line = summary({ results, total: files.length })
console.log(line)
if (interrupted) process.kill(process.pid, interrupted)
else process.exitCode = line.startsWith('gates: PASS') ? 0 : 1
```

```js
// scripts/lib/run-gates.mjs:51-54
export function summary({ results, total }) {
  const failed = results.filter((r) => !r.passed).map((r) => r.name)
  const passed = results.length - failed.length
  if (passed === total) return `gates: PASS: ${passed} of ${total}`
```

**Failure mode:** `node scripts/run-gates.mjs` prints `gates: PASS: 0 of 0`, creates an orphan directory under `tmpdir()`, and exits `0`.

**Recommended fix**

```diff
// scripts/run-gates.mjs
 const root = runFromRepoRoot()
 const files = process.argv.slice(2).map((name) => gateFile({ root, name }))
+if (files.length === 0) {
+  console.error('run-gates: FAIL: no gate to run, so a PASS here would mean nothing.')
+  process.exit(1)
+}
 const logDir = mkdtempSync(join(tmpdir(), 'riverbed-gates-'))
```

```diff
// scripts/lib/run-gates.mjs
-  if (passed === total) return `gates: PASS: ${passed} of ${total}`
+  if (total > 0 && passed === total) return `gates: PASS: ${passed} of ${total}`
```

Add one test in `scripts/lib/run-gates.test.mjs` running `run(root, [])` and asserting `status === 1` and `stderr` matching `/no gate to run/`.

**Remediation brief**

- **Design intent:** `scripts/run-gates.mjs` is directly executable (`#!/usr/bin/env node`, calls `runFromRepoRoot()` and validates names with `gateFile`), so it should uphold the repo's gate-runner invariant from `scripts/lib/gate-suites.mjs:153-156` that an empty run never prints PASS or exits 0, and never allocates a log directory before checking input.
- **Full surface:** `scripts/run-gates.mjs:13-14`, `scripts/lib/run-gates.mjs:53`, and `scripts/lib/run-gates.test.mjs`.
- **Must preserve:** all 6 existing cases in `scripts/lib/run-gates.test.mjs`, including `gates: PASS: 2 of 2`, `gates: FAIL: 1 of 2 passed, failed: gate-a`, and `not run: 1`.
- **Do not touch:** `gateArgv`'s empty-argument error in `scripts/lib/gate-launch.mjs:37-39` (it still guards `pnpm gate` before SOPS runs).
- **Proof:** `node scripts/run-gates.mjs` (prints `gates: PASS: 0 of 0` and exits 0 now; must print `run-gates: FAIL: no gate to run...` to stderr and exit 1 after), plus `pnpm exec vitest run scripts/lib/run-gates.test.mjs`.

### 3. `runGates` leaks `SIGINT`/`SIGTERM` listeners on throw and leaves its `child.on('error')` path untested — LOW

- **Location:** `scripts/lib/run-gates.mjs:26-47` and `scripts/lib/run-gates.test.mjs`
- **Attribution:** introduced by `b9f9f81` (`riverbed#69 Run several gates with one command`). Both files are new on this branch.
- **Real-world trigger:** (1) if `openSync(log, 'w')` or `print` throws (for example when a programmatic caller passes a missing `logDir`), `process.off(signal, forward)` at line 47 is skipped and the `SIGINT`/`SIGTERM` listeners stay attached for the rest of the process lifetime. In the CLI (`scripts/run-gates.mjs`), the uncaught error exits the process immediately, so this only affects in-process callers of the exported `runGates` helper. (2) Line 36 (`child.on('error', ...)`) is an error-handling path that converts a spawn failure into a per-gate `FAIL` so subsequent gates still run (`test-every-fallback-path`), and `scripts/lib/run-gates.test.mjs` has no test covering it.

**Evidence**

```js
  for (const signal of FORWARDED) process.on(signal, forward)

  for (const [i, file] of files.entries()) {
    if (interrupted) break
    const name = basename(file, '.mjs')
    const log = join(logDir, `${String(i + 1).padStart(2, '0')}-${name}.log`)
    const fd = openSync(log, 'w')
    const started = Date.now()
    const outcome = await new Promise((resolve) => {
      child = spawn(process.execPath, [file], { cwd, env, stdio: ['ignore', fd, fd] })
      child.on('error', (error) => resolve(`could not start (${error.code ?? error.message})`))
      child.on('exit', (code, signal) => resolve(signal ? `killed by ${signal}` : `exit ${code}`))
    })
    child = null
    closeSync(fd)
```

**Failure mode:** `node docs/reviews/riverbed-69/repro/finding-3-listener-leak.mjs` fails with `FAIL: leaked listeners after throw (SIGINT +1, SIGTERM +1)`.

**Recommended fix**

```diff
   for (const signal of FORWARDED) process.on(signal, forward)

-  for (const [i, file] of files.entries()) {
-    if (interrupted) break
-    const name = basename(file, '.mjs')
-    const log = join(logDir, `${String(i + 1).padStart(2, '0')}-${name}.log`)
-    const fd = openSync(log, 'w')
-    const started = Date.now()
-    const outcome = await new Promise((resolve) => {
-      child = spawn(process.execPath, [file], { cwd, env, stdio: ['ignore', fd, fd] })
-      child.on('error', (error) => resolve(`could not start (${error.code ?? error.message})`))
-      child.on('exit', (code, signal) => resolve(signal ? `killed by ${signal}` : `exit ${code}`))
-    })
-    child = null
-    closeSync(fd)
-    const passed = outcome === 'exit 0'
-    results.push({ name, passed })
-    const seconds = ((Date.now() - started) / 1000).toFixed(1)
-    print(`${passed ? 'PASS' : 'FAIL'}  ${name}  ${outcome}  ${seconds}s  ${log}`)
-  }
-
-  for (const signal of FORWARDED) process.off(signal, forward)
+  try {
+    for (const [i, file] of files.entries()) {
+      if (interrupted) break
+      const name = basename(file, '.mjs')
+      const log = join(logDir, `${String(i + 1).padStart(2, '0')}-${name}.log`)
+      const fd = openSync(log, 'w')
+      const started = Date.now()
+      let outcome
+      try {
+        outcome = await new Promise((resolve) => {
+          child = spawn(process.execPath, [file], { cwd, env, stdio: ['ignore', fd, fd] })
+          child.on('error', (error) => resolve(`could not start (${error.code ?? error.message})`))
+          child.on('exit', (code, signal) => resolve(signal ? `killed by ${signal}` : `exit ${code}`))
+        })
+      } finally {
+        child = null
+        closeSync(fd)
+      }
+      const passed = outcome === 'exit 0'
+      results.push({ name, passed })
+      const seconds = ((Date.now() - started) / 1000).toFixed(1)
+      print(`${passed ? 'PASS' : 'FAIL'}  ${name}  ${outcome}  ${seconds}s  ${log}`)
+    }
+  } finally {
+    for (const signal of FORWARDED) process.off(signal, forward)
+  }
   return { results, interrupted }
```

Add unit tests in `scripts/lib/run-gates.test.mjs` calling `runGates` directly to cover: (1) missing `cwd` produces `FAIL  gate-a  could not start (ENOENT)` and continues to any following gate, and (2) a throw from missing `logDir` still removes the `SIGINT`/`SIGTERM` listeners.

**Remediation brief**

- **Design intent:** `runGates` installs temporary `SIGINT`/`SIGTERM` forwarders and opens one log file descriptor per gate; both resources belong strictly to the `runGates` call and must be released on normal return and on exception alike. When `spawn` emits `'error'`, `runGates` turns it into a per-gate `FAIL` outcome so later gates can still run.
- **Full surface:** `scripts/lib/run-gates.mjs:26-47` and `scripts/lib/run-gates.test.mjs`.
- **Must preserve:** exact output line format, sequential execution, and Ctrl-C forwarding + cleanup wait pinned by `scripts/lib/run-gates.test.mjs`. If `openSync` throws, `fd` was never opened so `closeSync` must not run for it, while the outer `finally` still detaches `FORWARDED`.
- **Do not touch:** `process.execPath` as the spawned binary (it is absolute, so `run-child.mjs`'s PATH `ENOTDIR` caveat does not apply here).
- **Proof:** `node docs/reviews/riverbed-69/repro/finding-3-listener-leak.mjs` (exits 1 with leaked listeners now; must exit 0 after the fix), plus `pnpm exec vitest run scripts/lib/run-gates.test.mjs`.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Bare non-gate word in position 2 (`pnpm gate gate-poll env` or `pnpm gate gate-poll verify-persist`): deliberate design trade-off. `gate-c-limits.mjs` takes `verify-persist` and `gate-b-flag.mjs` takes `open`/`closed` as bare `argv[2]` words (`git grep argv scripts/`), so `gateArgv` passes a bare word that does not look like a gate name to the single gate rather than maintaining a per-gate mode table. Finding 1 narrows the fix to path and `.mjs` shapes that no single gate accepts.
- Interrupted last gate exiting 0 prints `gates: PASS: N of N` before `run-gates.mjs` kills itself with `SIGINT`: checked all ~125 `scripts/gate-*.mjs` files (`git grep -E 'SIGINT|SIGTERM' scripts/`); only `gate-production-boot.mjs` traps `SIGINT`/`SIGTERM` and it exits `130`, never `0`. In real runs, `exit 0` during an interrupt can only happen if the last gate legitimately finished before the signal landed, and `run-gates.mjs` still dies by the signal.
- `leaves a word that is not a gate name to the gate` in `scripts/lib/gate-launch.test.mjs:64-70` passes unchanged on `$BASE`: not vacuous. None of the 6 pre-existing tests placed a bare non-flag word in `argv[1]` (the existing test had `--fast` before `'two words'`), so this test pins single-gate positional arguments against a regression in the new multi-gate check.
- `stdio: ['ignore', fd, fd]` breaking a gate that reads stdin or checks TTY: checked all `scripts/gate-*.mjs` (`git grep -E 'stdin|isTTY' scripts/gate-*.mjs`); only `gate-content.mjs` reads stdin and it is spawned by `gate-content-restore.mjs` with its own piped stdin, never run directly.
- Security invariant ("runs `scripts/gate-*.mjs` files and nothing else"): verified. `gateFile` enforces `/^gate-[a-z0-9-]+$/` plus `existsSync(join(root, 'scripts', ...))` on every argument in both `with-env.mjs` (outer and inner steps) and `scripts/run-gates.mjs`, blocking path traversal, flags beside several gates, and non-gate binaries.
- `scripts/run-gates.mjs` omitted from `scripts/lib/gate-suites.test.mjs` and `scripts/lib/repo-root.test.mjs` static check: expected. `gate-suites.test.mjs` covers `gate-*.mjs` files; `scripts/run-gates.mjs` calls `runFromRepoRoot()` on line 12 even though `spawn` lives in `scripts/lib/run-gates.mjs` (same split as `scripts/with-env.mjs` and `scripts/lib/run-child.mjs`).
- `scripts/lib/gate-launch.mjs:11-12` ("The first argument must name a `scripts/gate-*.mjs` file by its bare name"): pre-existing phrasing on `origin/main`; lines 32-34 directly below state the full multi-gate rule, so no maintainer is misled.
- `docs/reviews/riverbed-69` or CI/suite changes: verified `git diff --name-status` touches no CI workflow and no suite runner.

## Minor / nits

- `CLAUDE.md:67-68` summarizes the per-gate line as "the result, the time and its log file" without mentioning the exit code/signal or that flags cannot be combined with several gates; the refusal error message itself is clear when hit.
- `scripts/lib/run-gates.mjs:29` pads the log index with `padStart(2, '0')`; runs of 100+ gates stay unique (`100-...`) though lexicographical listing sorts `100-` before `11-`.

## Test quality

Tests added: 10 (4 in `scripts/lib/gate-launch.test.mjs`, 6 in `scripts/lib/run-gates.test.mjs`). Green against `$BASE`: 1 (`leaves a word that is not a gate name to the gate`, a valid regression guard for `gate-c-limits verify-persist` rather than a vacuous test; the other 3 in `gate-launch.test.mjs` fail on `$BASE` and all 6 in `run-gates.test.mjs` fail against a stub). Tautology shapes found: 0. Removal tests: 0. Gap: `child.on('error')` and throw-time listener cleanup in `scripts/lib/run-gates.mjs` are untested (finding 3), and 2-arg path/extension inputs in `gateArgv` are untested (finding 1).

## Before opening the PR

- **CI readiness:** full unit suite (154 files, 2,120 tests), `pnpm run typecheck`, and `pnpm run lint` are green.
- **Commit hygiene:** one clean commit (`b9f9f81`) with no stray files; this `docs/reviews/riverbed-69/` folder is the only addition from the review.
- **Likely reviewer asks:** handling path-prefixed or misspelled second gate names (finding 1).

## Verdict

**Ready after finding 1.** Finding 1 (MEDIUM) is the only blocker before opening the PR. Findings 2 and 3 (LOW) are small and can be taken in the same pass or as follow-ups. Zero CRITICAL or HIGH findings. Five of the six acceptance criteria in `nick-vogel/riverbed#69` hold in full, and criterion 5 ("A name that is not a gate is refused before anything runs") holds except for the two-argument path/extension gap in finding 1.

## Remediation — 2026-12-29
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `b01e7b1` riverbed#69 pre-PR review 1 finding 1 | red→green: `pnpm exec vitest run scripts/lib/gate-launch.test.mjs`, and `node docs/reviews/riverbed-69/repro/finding-1-path-second-arg.mjs` exits 0 | 0 | proved by execution |
| 2 (LOW) | not worked | | | deferred, LOW |
| 3 (LOW) | not worked | | | deferred, LOW |

`looksLikeGate` leaves out the recommended diff's `GATE_NAME` test: every bare gate name already matches its `gate-` pattern.
