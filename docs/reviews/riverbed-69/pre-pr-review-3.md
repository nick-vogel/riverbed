# Pre-PR review: riverbed#69 Run several gates with one command (adversarial)

**Branch:** `riverbed-69-run-several-gates` vs `origin/main` (merge-base `e809a2e4e47588a9aaf426f418f9107ece8afb73`, `Merge pull request #66 from nick-vogel/riverbed-65-demo-and-scripts`)
**Reviewed at:** HEAD `acbd26452d58e3171da0eb9d6de2d7f23f5b4210` (`riverbed#69 pre-PR review 2`), no uncommitted changes and no untracked files at the start, 11 files total, +689 / −13
**Reviewed against:** issue riverbed#69, `CLAUDE.md` and `.claude/rules/`
**Date:** 2026-12-29
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: gate and env unit suites | `pnpm exec vitest run` on `gate-launch`, `run-gates`, `with-env`, `with-env-cli`, `gate-suites`, `local-env` | 102 of 102 pass |
| Setup: guard suites | `pnpm exec vitest run` on `repo-root`, `eslint-config`, `run-child` | 95 of 95 pass |
| Setup: typecheck and lint | `pnpm typecheck && pnpm lint` | Both pass |
| 1. Security / arbitrary command execution | 16 traversal, shell-meta, newline, NUL, and non-gate inputs against `gateArgv`, `scripts/run-gates.mjs`, and `outerSpawn` | Held |
| 2. Near-miss second gate names | Unprefixed existing gate (`dot`), case/separator typos (`Gate-dot`, `gate_dot`), non-`gate-` paths (`scripts/with-env`, `./dot`), and `.js` extension via `with-env.mjs gate` | **Broke** (finding 1) |
| 3. Zero arguments to `scripts/run-gates.mjs` and `summary` | Direct `node scripts/run-gates.mjs` with no args and `summary({ results: [], total: 0 })` | **Broke** (finding 2) |
| 4. Signal forwarding and interruption | `SIGTERM` default kill, full `with-env.mjs` -> `run-gates.mjs` -> gate `SIGINT` chain, slow-spawn `SIGINT` gap, and last-gate trap-exit-0 | Held |
| 5. Synchronous throws in `runGates` | Missing `logDir` (`openSync`), NUL byte in `env` (`spawn`), throwing `print`, and missing `cwd` (async spawn error) | **Broke** (finding 3) |
| 6. Output capture, encoding, and log permissions | 847 KB interleaved stdout+stderr with unicode and no trailing newline, empty gate, `TMPDIR` with spaces, `logDir` mode | Held |
| 7. Invocation from outside repo root | `node .../scripts/run-gates.mjs` from `/tmp` and from a deleted working directory | Held |
| 8. End-to-end `with-env.mjs` integration | Single-gate flags, multi-gate `.mjs` names, and 5 refusal cases verifying first gate never runs | Held |
| 9. Concurrency, lingering grandchild, and 105-gate run | Two parallel `run-gates.mjs` processes, detached grandchild inheriting stdio, and 105-gate run | Held |
| 10. Real `pnpm gate` / `pnpm gate:request` CLI and `CLAUDE.md` | Refusal exit codes, `--` handling, empty `pnpm gate`, and `pnpm gate:request --list` | Held |
| 11. Gate reading `process.stdin` under `stdio: ['ignore', fd, fd]` | Grep all `scripts/gate-*.mjs` for `stdin` and inspect `scripts/gate-content.mjs` | Cleared |
| 12. CI workflows, suites, and `gate-suites.mjs` unchanged | Inspect `git diff --name-status` against `$BASE` and `gateFiles()` filter | Cleared |

**Overall:** the core sequential runner, log capture, security boundary, and single-gate compatibility hold. One MEDIUM break remains in multi-gate argument detection: omitting the `gate-` prefix on an existing second gate (`pnpm gate gate-poll dot`), mistyping its case or separator (`Gate-dot`, `gate_dot`), or passing a non-`gate-` path or `.js` file silently falls back to running only the first gate and exits 0. Two LOW breaks affect direct callers of `scripts/run-gates.mjs` (zero args prints `gates: PASS: 0 of 0` and exits 0) and programmatic callers of `runGates` (leaked signal listeners and log `fd` on synchronous throws).

## Confirmed Issues

### 1. Second gate omitted prefix, case/separator typo, or non-`gate-` path is silently skipped and the run exits 0 — MEDIUM

- **Location:** `scripts/lib/gate-launch.mjs:20` and `:44`
- **Attribution:** introduced by `b9f9f81` (`riverbed#69 Run several gates with one command`), narrowed but still reachable after `b01e7b1` (`riverbed#69 pre-PR review 1 finding 1: a path as the second gate was skipped and the run still passed`). `looksLikeGate` does not exist on `e809a2e4e47588a9aaf426f418f9107ece8afb73` (`origin/main`), where `pnpm gate` accepted one gate only.
- **Real-world trigger:** a developer or agent runs `pnpm gate gate-poll dot` (dropping the repeated `gate-` prefix for an existing gate `scripts/gate-dot.mjs`), `pnpm gate gate-poll gate_dot`, `pnpm gate gate-poll Gate-dot`, `pnpm gate gate-poll scripts/with-env`, `pnpm gate gate-poll ./dot`, or `pnpm gate gate-poll other.js`. Almost every `scripts/gate-*.mjs` script ignores `process.argv`, so the first gate runs, ignores the second argument, and exits 0 even when the skipped gate would fail. MEDIUM because it silently delivers a false green exit code in a local gate runner and violates issue #69's promise that a non-gate name is refused before anything runs; not HIGH because stdout shows raw single-gate output rather than the multi-gate summary and it is a local verification tool.

**Evidence**

```js
const looksLikeGate = (arg) => !arg.startsWith('-') && (/(?:^|\/)gate-/.test(arg) || arg.endsWith('.mjs'))
...
  const [first, ...rest] = argv
  const file = gateFile({ root, name: first })
  if (!rest.some(looksLikeGate)) return [execPath, file, ...rest]
```

**Failure mode:** `looksLikeGate` returns `false` for `'dot'`, `'Gate-dot'`, `'gate_dot'`, `'scripts/with-env'`, `'./dot'`, and `'other.js'`. `gateArgv` therefore returns `[execPath, '.../scripts/gate-poll.mjs', second]` instead of refusing. Running `with-env.mjs gate gate-poll <second>` executes `gate-poll.mjs`, ignores `<second>`, skips `gate-dot.mjs` (which exits 1 in the repro), and exits 0.

**Recommended fix**

```diff
--- a/scripts/lib/gate-launch.mjs
+++ b/scripts/lib/gate-launch.mjs
@@ -17,7 +17,12 @@
 
 const bareName = (arg) => (arg.endsWith('.mjs') ? arg.slice(0, -4) : arg)
 
-const looksLikeGate = (arg) => !arg.startsWith('-') && (/(?:^|\/)gate-/.test(arg) || arg.endsWith('.mjs'))
+const looksLikeGate = (arg, root) =>
+  !arg.startsWith('-') &&
+  (/[\\/]/.test(arg) ||
+    /^gate[-_]/i.test(arg) ||
+    /\.[cm]?[jt]sx?$/i.test(arg) ||
+    (/^[a-z0-9-]+$/i.test(arg) && existsSync(join(root, 'scripts', `gate-${arg.toLowerCase()}.mjs`))))
 
 /** The path of the gate called `name`. Throws on anything that is not an existing gate. */
 export function gateFile({ root, name: arg }) {
@@ -41,7 +46,7 @@
   }
   const [first, ...rest] = argv
   const file = gateFile({ root, name: first })
-  if (!rest.some(looksLikeGate)) return [execPath, file, ...rest]
+  if (!rest.some((arg) => looksLikeGate(arg, root))) return [execPath, file, ...rest]
   const flag = rest.find((arg) => arg.startsWith('-'))
   if (flag) throw new Error(`${flag} cannot go with several gates. Run the gate that takes it on its own.`)
   for (const name of rest) gateFile({ root, name })
```

**Remediation brief**

- **Design intent:** `gateArgv` dispatches `pnpm gate <first> [rest...]` to either one gate with its own flags/mode word (`gate-c-limits verify-persist`, `gate-b-flag closed`, `gate-account-delete --case=gate-dot`) or to `scripts/run-gates.mjs` for a list of validated bare gate names. Any non-flag argument after the first that looks like a file path, a script file, a `gate-`/`gate_` name in any case, or an existing gate's suffix without `gate-` must enter the multi-gate path so `gateFile` refuses invalid spellings before anything runs. Guarding the `existsSync` probe with `/^[a-z0-9-]+$/i` ensures malformed strings (such as NUL bytes) never reach `fs.existsSync`.
- **Full surface:** `scripts/lib/gate-launch.mjs:20` (`looksLikeGate`) and `:44` (`gateArgv`). `scripts/lib/gate-launch.test.mjs:76-82` holds the second-gate refusal table and is the place to add cases for `dot`, `Gate-dot`, `gate_dot`, `scripts/with-env`, `./dot`, and `other.js`.
- **Must preserve:** single-gate positional mode words (`gate-c-limits verify-persist`, `gate-b-flag closed`, `gate-b-flag open`), single-gate flags whose value names a gate (`gate-poll --case=gate-dot`), multi-word args (`gate-poll --fast 'two words'`), and all 16 existing tests in `scripts/lib/gate-launch.test.mjs` plus `scripts/lib/with-env.test.mjs`.
- **Not covered:** an arbitrary non-gate bare word that neither starts with `gate[-_]` nor matches an existing `scripts/gate-<word>.mjs` nor contains a path/extension (such as `pnpm gate gate-poll gat-dot` or `pnpm gate gate-poll env`), because it is indistinguishable from a single gate's positional mode word (`verify-persist`) without per-gate argument schemas.
- **Do not touch:** `GATE_NAME`, `gateFile`, and `outerSpawn` in `scripts/lib/with-env.mjs` (Attack 1 held).
- **Proof:** `node docs/reviews/riverbed-69/repro/review-3-finding-1-second-gate-skip.mjs`. On HEAD: prints 6 `WRONG:` lines showing exit 0 and `gate-poll` executed, exits 1. With the recommended diff: all 8 checks print `ok:` and exit 0.

### 2. Zero arguments to `scripts/run-gates.mjs` and `summary` report `gates: PASS: 0 of 0` and exit 0 — LOW

- **Location:** `scripts/run-gates.mjs:13-19` and `scripts/lib/run-gates.mjs:51-57`
- **Attribution:** introduced by `b9f9f81` (`riverbed#69 Run several gates with one command`). Neither file exists on `e809a2e4e47588a9aaf426f418f9107ece8afb73`.
- **Real-world trigger:** someone invokes `node scripts/run-gates.mjs` directly with no arguments (to inspect usage or from a shell variable that expanded to empty), or a caller invokes `summary({ results: [], total: 0 })`. LOW because the documented `pnpm gate` entry point refuses an empty argument list in `gateArgv` before `scripts/run-gates.mjs` is ever spawned.

**Evidence**

```js
// scripts/run-gates.mjs:13-19
const files = process.argv.slice(2).map((name) => gateFile({ root, name }))
const logDir = mkdtempSync(join(tmpdir(), 'riverbed-gates-'))
const { results, interrupted } = await runGates({ files, logDir, cwd: root })
const line = summary({ results, total: files.length })
console.log(line)
if (interrupted) process.kill(process.pid, interrupted)
else process.exitCode = line.startsWith('gates: PASS') ? 0 : 1
```

```js
// scripts/lib/run-gates.mjs:51-57
export function summary({ results, total }) {
  const failed = results.filter((r) => !r.passed).map((r) => r.name)
  const passed = results.length - failed.length
  if (passed === total) return `gates: PASS: ${passed} of ${total}`
```

**Failure mode:** running `node scripts/run-gates.mjs` with no arguments creates an empty `riverbed-gates-*` directory in `tmpdir()`, prints `gates: PASS: 0 of 0`, and exits 0. Separately, `summary({ results: [], total: 0 })` returns `gates: PASS: 0 of 0`, contradicting the repo's vacuous-pass rule (`scripts/lib/gate-suites.mjs:142`).

**Recommended fix**

```diff
--- a/scripts/run-gates.mjs
+++ b/scripts/run-gates.mjs
@@ -10,7 +10,12 @@
 import { runGates, summary } from './lib/run-gates.mjs'
 
 const root = runFromRepoRoot()
-const files = process.argv.slice(2).map((name) => gateFile({ root, name }))
+const names = process.argv.slice(2)
+if (names.length === 0) {
+  console.error('Usage: pnpm gate <gate-name> <gate-name> ..., e.g. gate-poll gate-dot')
+  process.exit(2)
+}
+const files = names.map((name) => gateFile({ root, name }))
 const logDir = mkdtempSync(join(tmpdir(), 'riverbed-gates-'))
 const { results, interrupted } = await runGates({ files, logDir, cwd: root })
 const line = summary({ results, total: files.length })
--- a/scripts/lib/run-gates.mjs
+++ b/scripts/lib/run-gates.mjs
@@ -52,7 +52,8 @@
 export function summary({ results, total }) {
   const failed = results.filter((r) => !r.passed).map((r) => r.name)
   const passed = results.length - failed.length
-  if (passed === total) return `gates: PASS: ${passed} of ${total}`
+  if (total === 0) return 'gates: FAIL: 0 of 0, no gates to run'
+  if (passed === total && failed.length === 0) return `gates: PASS: ${passed} of ${total}`
   const notRun = total - results.length
   return `gates: FAIL: ${passed} of ${total} passed${failed.length ? `, failed: ${failed.join(', ')}` : ''}${notRun ? `, not run: ${notRun}` : ''}`
 }
```

**Remediation brief**

- **Design intent:** running zero gates must never look like a passing run, matching `scripts/lib/gate-launch.mjs:39` (usage error, exit 2 via `with-env.mjs`) and `scripts/lib/gate-suites.mjs:142` (non-zero refusal when no gates are selected). Checking `names.length === 0` before `mkdtempSync` also avoids creating an empty temp directory.
- **Full surface:** `scripts/run-gates.mjs:13` and `scripts/lib/run-gates.mjs:55`. Add tests in `scripts/lib/run-gates.test.mjs`.
- **Must preserve:** all 6 tests in `scripts/lib/run-gates.test.mjs` and the `gates: PASS: N of N` / `gates: FAIL: ...` output format for every non-empty run (`total > 0`).
- **Do not touch:** `runFromRepoRoot()` ordering at `scripts/run-gates.mjs:12` (Attack 7 held).
- **Proof:** `node docs/reviews/riverbed-69/repro/review-3-finding-2-empty-run.mjs`. On HEAD: prints 3 `WRONG:` lines and exits 1. With the recommended diff: prints 3 `ok:` lines and exits 0.

### 3. `runGates` leaks signal listeners and the log file descriptor when `openSync`, `spawn`, or `print` throws — LOW

- **Location:** `scripts/lib/run-gates.mjs:25-47`
- **Attribution:** introduced by `b9f9f81` (`riverbed#69 Run several gates with one command`). `scripts/lib/run-gates.mjs` does not exist on `e809a2e4e47588a9aaf426f418f9107ece8afb73`.
- **Real-world trigger:** a programmatic caller or test imports `runGates`, catches a rejection (missing/unwritable `logDir`, a synchronous `spawn` throw such as a NUL byte in `env`, or a throwing `print` callback), and continues executing. LOW because the sole CLI caller (`scripts/run-gates.mjs`) exits immediately on an uncaught rejection and the OS reclaims the listeners and file descriptor.

**Evidence**

```js
  for (const signal of FORWARDED) process.on(signal, forward)

  for (const [i, file] of files.entries()) {
    ...
    const fd = openSync(log, 'w')
    ...
    const outcome = await new Promise((resolve) => {
      child = spawn(process.execPath, [file], { cwd, env, stdio: ['ignore', fd, fd] })
      ...
    })
    child = null
    closeSync(fd)
    ...
    print(`${passed ? 'PASS' : 'FAIL'}  ${name}  ${outcome}  ${seconds}s  ${log}`)
  }

  for (const signal of FORWARDED) process.off(signal, forward)
```

**Failure mode:** if `openSync` throws, both `SIGINT` and `SIGTERM` listeners remain registered on `process`. If `spawn` throws synchronously, `fd` is never closed (leaking an open file descriptor) and both signal listeners remain registered. If `print` throws, both signal listeners remain registered. Any leaked `SIGINT`/`SIGTERM` listener intercepts future signals and prevents default termination of the caller process.

**Recommended fix**

```diff
--- a/scripts/lib/run-gates.mjs
+++ b/scripts/lib/run-gates.mjs
@@ -25,26 +25,32 @@
   }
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
   }
-
-  for (const signal of FORWARDED) process.off(signal, forward)
   return { results, interrupted }
 }
```

**Remediation brief**

- **Design intent:** `runGates` owns both the temporary `SIGINT`/`SIGTERM` forwarders and each iteration's log file descriptor, so both must be released on normal return and on any thrown error without double-closing `fd` if `openSync` itself failed.
- **Full surface:** `scripts/lib/run-gates.mjs:25-48`. Add a unit test in `scripts/lib/run-gates.test.mjs` covering listener and `fd` cleanup on error.
- **Must preserve:** async spawn `'error'` events (such as a missing `cwd`) still resolve to `FAIL  <name>  could not start (...)` and continue to the remaining gates; `SIGINT`/`SIGTERM` forwarding while a gate runs and listener removal before returning; all 6 existing tests in `scripts/lib/run-gates.test.mjs`.
- **Do not touch:** the `'exit'` listener (switching to `'close'` would hang on detached grandchildren that inherit stdio, verified in Attack 9).
- **Proof:** `node docs/reviews/riverbed-69/repro/review-3-finding-3-cleanup-leak.mjs`. On HEAD: prints 3 `WRONG:` lines showing `SIGINT`/`SIGTERM` count growth and an open fd leak, exits 1. With the recommended diff: prints 3 `ok:` lines and exits 0.

## Reviewed and Dismissed

- held: security and arbitrary command execution — all 16 traversal, shell-metacharacter, newline, NUL, and non-gate inputs were refused by `gateArgv` and `scripts/run-gates.mjs`, and `outerSpawn` single-quoted shell metacharacters safely.
- held: signal forwarding and interruption — `SIGTERM` default termination, full `with-env.mjs` -> `run-gates.mjs` -> gate `SIGINT` chain (with `exit 130` cleanup, matching `scripts/gate-production-boot.mjs`), and `SIGINT` during a 250ms slow-spawn gap all forwarded the signal, skipped remaining gates, and killed the runner with the signal. If a mock last gate traps `SIGINT` and calls `process.exit(0)`, `summary` prints `gates: PASS: 2 of 2` before `run-gates.mjs` still dies with `SIGINT`; no real gate in `scripts/` exits 0 on `SIGINT`/`SIGTERM` (`gate-production-boot.mjs` exits 130).
- held: output capture, encoding, and permissions — an 847 KB interleaved stdout/stderr gate with unicode and no trailing newline flushed completely to its log with zero lost lines, an empty gate produced a 0-byte log, `logDir` mode was `700`, and a `TMPDIR` containing spaces worked.
- held: invocation from outside repo root — `node .../scripts/run-gates.mjs` run from `/tmp` and from a deleted working directory both resolved `process.cwd()` inside the gate to `REPO_ROOT`.
- held: end-to-end `with-env.mjs` integration — all 5 refusal cases exited 2 before executing the first gate, single-gate flags and decrypted env passed directly to the gate, and `.mjs`-suffixed multi-gate runs printed per-gate lines and summary.
- held: concurrency, lingering grandchild, and scale — two simultaneous `run-gates.mjs` runs got distinct `logDir` folders, a detached grandchild inheriting stdio did not hang the runner (615ms total), and 105 sequential gates produced 105 distinct logs (`01-`..`105-`) and `gates: PASS: 105 of 105`.
- held: real `pnpm gate` and `pnpm gate:request` CLI — invalid second gate, flag beside several gates, leading `--`, and empty `pnpm gate` all exited 2 before running any gate, and `pnpm gate:request --list` exited 0.
- cleared: `scripts/gate-content.mjs:290-296`, only reads `process.stdin` when `GATE_CONTENT_THROW_AFTER_SEED` is set by `gate-content-restore.mjs`, so `stdio: ['ignore', fd, fd]` in `runGates` affects no gate run through `pnpm gate`.
- cleared: `git diff --name-status` against `e809a2e4e47588a9aaf426f418f9107ece8afb73` touches no CI workflow and no `scripts/gate-*.mjs` file, and `scripts/run-gates.mjs` does not match `gate-*.mjs` in `scripts/lib/gate-suites.mjs:67`.

## Verdict

**Not ready to merge: 1 MEDIUM merge blocker (finding 1), plus 2 LOW follow-ups (findings 2 and 3).** Fix finding 1 before merging; findings 2 and 3 can be addressed alongside it or tracked as follow-ups.

## Remediation — 2026-12-29
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `953d978` riverbed#69 pre-PR review 3 finding 1 | red→green: `pnpm exec vitest run scripts/lib/gate-launch.test.mjs` (10 failed before), and `node docs/reviews/riverbed-69/repro/review-3-finding-1-second-gate-skip.mjs` exits 0 | 1 (why most bare words are refused) | proved by execution |
| 2 (LOW) | not worked | | | deferred, LOW |
| 3 (LOW) | not worked | | | deferred, LOW |

## Approach decisions
- A bare word after a gate: it must name a gate, unless it is a mode in the `MODES` map in `scripts/lib/gate-launch.mjs`. This replaces both reviews' approach of matching what looks like a gate name, which needs no map but lets any other misspelling through (`dott`, `gat-dot`). A new gate with a mode word that is missing from the map is refused with a message, never skipped.
- A word after a flag is refused too. Every gate that takes a flag value takes it with an equals sign.
