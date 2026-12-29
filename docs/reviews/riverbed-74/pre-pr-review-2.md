# Pre-PR review: riverbed#74 Close the five low notes from the gate speed-up reviews (adversarial)

**Branch:** `riverbed-74-gate-review-notes` vs `origin/main` (merge-base `17617388fc18510ef3ec60365527c705f5dc8b96`, `Merge pull request #72 from nick-vogel/riverbed-68-dot-gate-clock`)
**Reviewed at:** HEAD `5392237ab736a393de74481dd399c9a65f338343` (`riverbed#74 pre-PR review 1`), no uncommitted changes and no untracked files at the start, 9 files total, +218 / −38
**Reviewed against:** `nick-vogel/riverbed#74`, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-29
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Lint | `pnpm lint` | Passed, 0 errors |
| Scripts unit suite | `pnpm exec vitest run scripts/lib/` | Passed: 24 files, 469 tests |
| Saved repros from riverbed#68 | `node docs/reviews/riverbed-68/repro/hold-unawaited-probe.mjs` and `node docs/reviews/riverbed-68/repro/inflight-underflow.mjs` | Both passed on real Chromium |
| Changed script syntax | `node --check scripts/gate-dot.mjs scripts/measure-gate-residue.mjs scripts/lib/residue-attribution.mjs` | Passed |
| Attack 1: `run-gates.test.mjs` fd-leak test in isolation | `pnpm exec vitest run scripts/lib/run-gates.test.mjs -t "closes the log"` | **Broke:** failed with `AssertionError: expected 15 to be 13` (Confirmed Issue 1) |
| Attack 2: `pageClock` on 302 redirects (same-path and cross-path), HTTP 500, `page.route` abort, and `AbortController` abort | Real Chromium + local `node:http` server in scratch script | **Held:** all 5 requests settled cleanly in 303ms wall time with no orphaned `inFlight` entry |
| Attack 3: `pageClock` pre-existing request finishing mid-flight while a post-attach poll is active | Real Chromium + local `node:http` server: 400ms pre-attach fetch overlapping 900ms post-attach fetch | **Held:** `advance(500)` waited 928ms until the post-attach poll settled |
| Attack 4: `pageClock` early `+200ms` timer in `hold()`, `advance(0)`/`advance(-500)`/`advance(750)`, and second `hold()` after `release()` | Real Chromium + local `node:http` server | **Held:** 0ms page-clock drift in both `hold()` calls, `advance(0)` and `advance(-500)` were no-ops, `advance(750)` left `elapsed() === 750`, second `hold()` waited for its poll and kept `elapsed() === 750` |
| Attack 5: `pageClock` slow chunked body chaining a 3000ms follow-up timer, plus `page.goto()` aborting an in-flight poll | Real Chromium + local `node:http` server | **Held:** `advance(500)` waited for the chunked body and `res.json()` so `advance(3000)` fired the chained poll; mid-flight navigation cleared `inFlight` and subsequent `hold()` returned in 5ms |
| Attack 6: `runGates` when `print` throws on gate 1 of 2, and when `openSync` throws on gate 2 of 2 after gate 1 removes `logDir` | Direct Node execution against `scripts/lib/run-gates.mjs` | **Held:** `SIGINT`/`SIGTERM` listeners returned to baseline in both paths, gate 2 did not run after `print` threw, and repeated throws showed constant fd high-water mark after libuv signal-pipe init |
| Attack 7: `runGates` receiving `SIGINT` synchronously while child spawn fails with async `ENOENT` | Direct Node execution emitting `SIGINT` on a missing-`cwd` `runGates` call | **Held:** `child?.kill('SIGINT')` did not throw, call resolved with `interrupted: 'SIGINT'`, and both signal listeners were removed |
| Attack 8: `scripts/run-gates.mjs` receiving `SIGINT` during the last gate when that gate traps `SIGINT` and calls `process.exit(0)` | Spawned `scripts/run-gates.mjs` in scratch checkout | **Held:** runner still terminated with signal `SIGINT` (`code: null`); no real gate in `scripts/gate-*.mjs` exits `0` on `SIGINT` (`scripts/gate-production-boot.mjs:306` exits `130`) |
| Attack 9: `runGates` child writing delayed stdout and stderr (150ms) after parent's immediate `closeSync(fd)` | Direct Node execution against `scripts/lib/run-gates.mjs` | **Held:** child's duplicated fd remained valid and log file captured both `delayed-out\n` and `delayed-err\n` |
| Attack 10: `scripts/run-gates.mjs` CLI with 0 args, empty arg `""`, and invalid second arg `gate-nope`, plus `TMPDIR` leak check | Spawned `scripts/run-gates.mjs` with isolated `TMPDIR` | **Held:** all exited 1, 0-arg printed `run-gates: no gate to run...` with empty stdout, and 0 `riverbed-gates-*` temp directories were created |
| Attack 11: `runGates` preserving pre-existing `SIGINT`/`SIGTERM` listeners across passing and throwing calls | Direct Node execution with external listeners attached | **Held:** pre-existing listeners stayed attached after both runs |
| Attack 12: AC 1 red-before-fix check against merge-base `1761738` | Copied `1761738` implementations into `mktemp -d` and ran HEAD's `page-clock.test.mjs` and `run-gates.test.mjs` | **Held:** 5 of 6 new tests failed red on `1761738`; the 6th covers the pre-existing unstartable-gate path that Note 4 called untested |
| `summary({ results, total })` edge inputs (`total <= 0`, `results.length > total`) | Code trace of callers + direct execution | **Cleared:** `total: 0` returns `FAIL`; `results.length > total` and `total < 0` cannot be produced by the sole caller `scripts/run-gates.mjs:20` |
| `scripts/gate-dot.mjs` loop conversion and `hold()`/`release()` pairing | Source inspection of all `poll(` and `clock.` call sites | **Cleared:** all four polling loops hold once outside the loop and release after; remaining `poll()` calls are single non-loop waits |
| Note 5 comments and no-`src/` / no-CI boundary | `git diff --name-status 1761738` and direct file reads | **Cleared:** no files under `src/` or `.github/` changed; all three comments match Note 5 |
| Live `gate-dot` and `gate-probe-poll` runs with mutation checks (AC 3) | Requires running lane dev server, MongoDB, and Mailpit | **Not run:** live infrastructure is not started during an adversarial pass |

**Overall:** Every runtime fix in `scripts/lib/page-clock.mjs`, `scripts/lib/run-gates.mjs`, `scripts/run-gates.mjs`, and `scripts/gate-dot.mjs` held under real Playwright and Node execution, and the five regression tests for Notes 1 to 4 all went red against merge-base `1761738`. One break was proved by execution: the new file-descriptor leak test in `scripts/lib/run-gates.test.mjs` fails deterministically when run on its own with Vitest's `-t` filter because it measures raw fd numbers before Node/libuv has allocated its one-time signal-watcher pipe. Fix that test before merging.

## Confirmed Issues

### 1. New fd-leak test fails in isolation because it counts Node's one-time signal-watcher fds — MEDIUM

- **Location:** `scripts/lib/run-gates.test.mjs:88-99`
- **Attribution:** introduced. `git show 1761738:scripts/lib/run-gates.test.mjs | grep -n -A8 'closes the log'` returns no match; `git log --oneline --reverse -S'closes the log of a gate' 1761738..HEAD` points to `d866b52` (`riverbed#74 Close the five low notes from the gate speed-up reviews`).
- **Real-world trigger:** Running the test on its own (`pnpm exec vitest run scripts/lib/run-gates.test.mjs -t "closes the log"`), running Vitest with `--sequence.shuffle`, or reordering tests in `scripts/lib/run-gates.test.mjs` so this test executes before any earlier `runGates()` call in the worker process.

**Evidence** — `scripts/lib/run-gates.test.mjs:90-98`
```js
    const nextFd = () => {
      const fd = openSync(join(root, 'probe.txt'), 'w')
      closeSync(fd)
      return fd
    }
    const before = nextFd()
    const files = [join(root, 'scripts', 'gate-a.mjs')]
    await expect(runGates({ files, logDir: root, cwd: root, env: { BAD: 'a\0b' } })).rejects.toThrow(/null bytes/)
    expect(nextFd()).toBe(before)
```

**Failure mode** — When `closes the log of a gate that cannot be launched` is the first test in a worker process to call `runGates()`, `before = nextFd()` samples the lowest free fd (13) before Node/libuv has registered its first `SIGINT`/`SIGTERM` signal watcher. Inside `runGates()`, `process.on(signal, forward)` lazily opens libuv's internal signal pipe (allocating two fds that remain open for the lifetime of the process even after `process.off`), so `nextFd()` returns `15` after `runGates()` rejects and `expect(nextFd()).toBe(before)` fails (`AssertionError: expected 15 to be 13`) even though `runGates()` closed the log fd. In a full-file run the test passes only because the preceding `counts a gate that cannot start as failed` and `stops listening for Ctrl-C when the run throws` tests already initialized libuv's signal pipe in the same worker. Proved by running `pnpm exec vitest run scripts/lib/run-gates.test.mjs -t "closes the log"` on HEAD `5392237`, which exited 1 with `AssertionError: expected 15 to be 13`.

**Recommended fix**
```diff
-    const before = nextFd()
-    const files = [join(root, 'scripts', 'gate-a.mjs')]
-    await expect(runGates({ files, logDir: root, cwd: root, env: { BAD: 'a\0b' } })).rejects.toThrow(/null bytes/)
-    expect(nextFd()).toBe(before)
+    const files = [join(root, 'scripts', 'gate-a.mjs')]
+    const launch = () => runGates({ files, logDir: root, cwd: root, env: { BAD: 'a\0b' } })
+    await expect(launch()).rejects.toThrow(/null bytes/)
+    const settled = nextFd()
+    await expect(launch()).rejects.toThrow(/null bytes/)
+    expect(nextFd()).toBe(settled)
```

**Remediation brief**
- **Design intent:** `closes the log of a gate that cannot be launched` asserts that `runGates()` does not leak the log file descriptor when `spawn()` throws synchronously (triggered via `env: { BAD: 'a\0b' }`). Because POSIX `open()` reuses the lowest free fd and libuv lazily allocates its process-wide signal-watcher fds on the first `SIGINT`/`SIGTERM` registration, running the failing launch once before recording `settled = nextFd()` settles one-time runtime fds, and running it a second time proves that `runGates()` itself leaks zero fds per call. If `closeSync(fd)` is missing (as on `1761738`), the second call leaks another fd and `nextFd()` advances to `settled + 1`, so the red-before-fix guarantee still holds. If `launch()` stops throwing `/null bytes/`, both `rejects.toThrow` assertions fail immediately.
- **Full surface:** `scripts/lib/run-gates.test.mjs:88-99`. No other test in the repository probes raw file descriptors with `nextFd()` (`git grep nextFd` matches only this file).
- **Must preserve:** All 10 tests in `scripts/lib/run-gates.test.mjs` must pass (`pnpm exec vitest run scripts/lib/run-gates.test.mjs`); `closes the log of a gate that cannot be launched` must pass both standalone (`-t "closes the log"`) and in the full file, and must still fail when `try { child = spawn(...) } finally { closeSync(fd) }` is reverted (e.g. against `1761738`, where it fails `expected 17 to be 16`); `pnpm lint` must stay clean.
- **Do not touch:** `scripts/lib/run-gates.mjs` (its `try/finally` around `spawn()` already closes the log fd cleanly; see Reviewed and Dismissed for the verified `runGates` failure-path and delayed-write attacks).
- **Proof:** `pnpm exec vitest run scripts/lib/run-gates.test.mjs -t "closes the log"` (exits 1 with `AssertionError: expected 15 to be 13` on HEAD `5392237`; must exit 0 after the fix, and must still exit 1 against `1761738`'s `scripts/lib/run-gates.mjs`).

## Reviewed and Dismissed

- held: `pageClock` handled 302 redirects (to both matching and non-matching paths), HTTP 500, `page.route` abort, and `AbortController` abort on real Chromium with zero leaked `inFlight` entries (all 5 settled in 303ms wall time).
- held: `pageClock` waited 928ms for a 900ms post-attach poll even when a pre-existing 400ms poll started before `pageClock()` finished while the post-attach poll was still in flight.
- held: `pageClock` kept 0ms page-clock drift on early `+200ms` timers fired inside `hold()`, treated `advance(0)` and `advance(-500)` as no-ops, advanced exact `750ms` for `advance(750)`, and on a second `hold()` after `release()` waited for its poll while preserving `elapsed() === 750`.
- held: `pageClock` waited for a 300ms chunked response body and its `res.json()` continuation so a chained 3000ms timer fired on the next `advance(3000)`, and cleared `inFlight` via `requestfailed` when `page.goto()` aborted an in-flight poll (subsequent `hold()` returned in 5ms).
- held: `runGates` removed both `SIGINT` and `SIGTERM` listeners, stopped before gate 2, and did not leak fds when `print` threw on gate 1 of 2 or when `openSync` threw on gate 2 of 2 after gate 1 deleted `logDir`.
- held: `runGates` handled a `SIGINT` delivered synchronously while a child failed to start with async `ENOENT` without throwing in `child?.kill(signal)`, resolved with `interrupted: 'SIGINT'`, and removed both signal listeners.
- held: `scripts/run-gates.mjs` terminated with signal `SIGINT` (`code: null`) when interrupted during the final gate even if that gate trapped `SIGINT` and exited `0`; while stdout printed `gates: PASS: 2 of 2` in that synthetic fixture, no real gate in `scripts/gate-*.mjs` exits `0` on `SIGINT` (`scripts/gate-production-boot.mjs:306` exits `130`), and the `summary()` behavior predates this branch.
- held: `runGates` closing the parent's `fd` immediately in `finally` after `spawn()` did not truncate or fail delayed stdout/stderr writes (150ms) from the child process.
- held: `scripts/run-gates.mjs` exited 1 with `run-gates: no gate to run...` and empty stdout on 0 args, exited 1 on `""` and unknown gate names, and created zero `riverbed-gates-*` directories in `TMPDIR` on any rejected invocation.
- held: `runGates` removed only its own `forward` listener and left pre-existing `SIGINT`/`SIGTERM` listeners intact across both passing and throwing calls.
- held: running HEAD's `scripts/lib/page-clock.test.mjs` and `scripts/lib/run-gates.test.mjs` against merge-base `1761738` failed 5 of the 6 new tests (Notes 1 to 4 fixes) while the 6th covers the pre-existing `ENOENT` start-failure path that Note 4 reported untested.
- cleared: `scripts/lib/run-gates.mjs:57-63`, `summary({ results, total })` returns `FAIL` for `total: 0`; `results.length > total` (which can print `PASS` despite a failed entry) and negative `total` are pre-existing manufactured inputs unreachable from the sole production caller `scripts/run-gates.mjs:20`, where `total` is `files.length` and `results.length <= files.length`.
- cleared: `scripts/gate-dot.mjs:291, 407, 485, 618` are single non-loop `poll()` calls; all four polling loops (`:321-326`, `:418-423`, `:498-503`, `:647-652`) call `clock.hold()` once before the loop, `clock.advance(1000)` inside, and `clock.release()` after, and any throw inside a loop exits via `bail()` at `:244-263` and closes the browser.
- cleared: `git diff --name-status 1761738` touches no files under `src/` or `.github/`, `scripts/gate-dot.mjs:7-15` explains why the shared clock keeps app timers and gate waits synchronized, and `scripts/measure-gate-residue.mjs:5-7` and `scripts/lib/residue-attribution.mjs:89` remove `gate-dot` from the load-sensitive notes.
- not run: live `scripts/gate-dot.mjs` and `scripts/gate-probe-poll.mjs` browser runs and mutation checks (AC 3) require a running lane dev server, MongoDB, and lane Mailpit container, which this adversarial pass does not start; syntax checks and both saved Chromium repros in `docs/reviews/riverbed-68/repro/` passed.

## Verdict

Not ready to merge: 1 confirmed break (1 MEDIUM, 0 HIGH, 0 CRITICAL, 0 LOW). Finding 1 (MEDIUM) is a merge blocker; fix it via `/pr-review-remediate docs/reviews/riverbed-74/pre-pr-review-2.md`.

## Remediation — 2026-12-29
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `424c35d` riverbed#74 pre-PR review 2 finding 1 | red→green: `pnpm exec vitest run scripts/lib/run-gates.test.mjs -t "closes the log of a gate that cannot be launched"`. Three shuffled runs pass, and the test still fails with the `closeSync` removed | 1 (why it launches twice) | proved by execution |
