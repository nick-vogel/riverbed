# Pre-PR review: riverbed#74 Close the five low notes from the gate speed-up reviews

**Branch:** `riverbed-74-gate-review-notes` vs `origin/main` (merge-base `17617388fc18510ef3ec60365527c705f5dc8b96`, `Merge pull request #72 from nick-vogel/riverbed-68-dot-gate-clock`)
**Reviewed at:** HEAD `d866b52b734fb04c2e1b3bf17e7eace665d42e9e` (`riverbed#74 Close the five low notes from the gate speed-up reviews`), no uncommitted changes and no untracked files at review start, 8 files total, +143 / −38
**Reviewed against:** `nick-vogel/riverbed#74`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/reviews/riverbed-68/pre-pr-review-1.md`, `docs/reviews/riverbed-68/pre-pr-review-2.md`, `docs/reviews/riverbed-69/pre-pr-review-1.md`, `docs/reviews/riverbed-69/pre-pr-review-3.md`, and the global review rules (`tests-can-go-red`, `tests-state-a-rule`, `comments-must-be-load-bearing`, `whole-surface-of-a-change`, `test-every-fallback-path`, `nearest-in-repo-precedent`, `leave-the-code-better`). No plan doc or earlier review exists for `#74` (`--fresh` run).
**Date:** 2026-12-29
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how

"Live" is this lane's running dev server (`http://localhost:3151`), database (`mongodb://localhost:27019/riverbed-74-gate-review-notes`), and Mailpit (`http://localhost:8176`, container `riverbed-74-gate-review-notes-mailpit-1`). All base-code tests, mutation proxies, and helper checks ran in `mktemp -d` outside the repo, leaving the worktree untouched.

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Targeted unit suites | `pnpm exec vitest run scripts/lib/page-clock.test.mjs scripts/lib/run-gates.test.mjs` | Pass: 2 files, 12 of 12 tests |
| Full unit suite | `pnpm exec vitest run` (initial run had 3 unrelated `src/` 5s timeouts under parallel lint/Playwright load: `articleToMarkdown.test.ts`, `opmlImportConcurrency.test.ts`, `loginForms.test.tsx`), followed by isolated re-run `pnpm exec vitest run scripts/lib/ src/lib/articleToMarkdown.test.ts src/lib/opmlImportConcurrency.test.ts src/app/_frontend/loginForms.test.tsx` | Pass: 152 of 155 on loaded run; 27 of 27 files (538 of 538 tests, covering all 24 `scripts/lib/` files and all 3 timed-out `src/` files) on re-run |
| Saved repros from `riverbed#68` | `node docs/reviews/riverbed-68/repro/hold-unawaited-probe.mjs` and `node docs/reviews/riverbed-68/repro/inflight-underflow.mjs` | Both exit 0: `0ms drift` while `hold()`-fired probe was in flight; `advance(500)` waited `1258ms` for the 1200ms probe to settle |
| Saved repros from `riverbed#69` | `node docs/reviews/riverbed-69/repro/finding-3-listener-leak.mjs`, `review-3-finding-2-empty-run.mjs`, and `review-3-finding-3-cleanup-leak.mjs` | All 3 exit 0: zero-arg CLI refuses with exit 1 and no temp dir, `summary({ results: [], total: 0 })` returns `FAIL`, and `openSync`/`spawn`/`print` throws clean up listeners and fd |
| Live gate runs | `node scripts/gate-dot.mjs` and `node scripts/gate-probe-poll.mjs` | Both exit 0: `gate-dot` passes 49 of 49 assertions (AC 9 dot at `117s` page time, 0 fixture residue); `gate-probe-poll` passes 10 of 10 assertions |
| AC 3 live red-checks (missing dot, slow cadence, dead loop) | Temporary HTTP reverse proxy in `mktemp -d` mutating Vite-served `useNewItemsProbe.ts` against unmodified `gate-dot.mjs` and `gate-probe-poll.mjs`: `dotIsUp -> false`, `STEADY_MS = 18e4` (`gate-dot`) / `30e4` (`gate-probe-poll`), and `probeOnce -> return` | 5 of 5 mutants killed (all exit 1): `missing-dot` (10 fails on `gate-dot`), `slow-180s` (5 fails on `gate-dot`), `dead-loop` (14 fails on `gate-dot`), `slow-300s` (3 fails on `gate-probe-poll`), `dead-loop` (7 fails on `gate-probe-poll`); 0 fixture residue on every `gate-dot` run |
| Delayed child output after parent `closeSync(fd)` | Direct Node check calling `runGates` on a child that writes stdout and stderr after 250ms | Pass: child succeeded and both `late-out\n` and `late-err\n` landed in the log |
| Phase 4.5 tautology audit (base oracle) | Copied `$BASE` (`1761738`) versions of `page-clock.mjs`, `run-gates.mjs`, `scripts/run-gates.mjs`, `gate-launch.mjs`, and `repo-root.mjs` into `mktemp -d` with `git show`, ran HEAD's `page-clock.test.mjs` and `run-gates.test.mjs` via vitest; plus mutated `run-gates.mjs` to delete `child.on('error')` | 5 of 6 new tests went RED on `$BASE`; the 6th (`counts a gate that cannot start as failed, and goes on to the next`) tests pre-existing `child.on('error')` requested by note 4 and went RED (uncaught `ENOENT` + timeout) when that listener was removed |
| Scope, rules, and comment surface scan | `git diff --name-status 1761738`, changed-line grep for `void` / `eslint-disable` / em-dashes, `git grep` for `gate-dot` load-sensitive notes across `scripts/` and `docs/` | Zero changes to `src/`, `.github/`, or any `assert(...)` claim; zero new `void`, `eslint-disable`, or em-dashes; all live `gate-dot` load-sensitive notes updated |
| Base checkout via `git worktree add` | Not run (`git worktree add` stays out of non-Claude runs) | Replaced by `git show "$BASE"` base-oracle harness in `mktemp -d` above |
| Full reader suite (`pnpm gate:reader`) | Not run (~33–34 minutes, 75 browser gates) | Only `scripts/gate-dot.mjs`, `scripts/lib/page-clock.mjs`, `scripts/run-gates.mjs`, `scripts/lib/run-gates.mjs`, two unit tests, and two residue comments changed; both browser gates using `page-clock.mjs` ran live |

**Overall:** All five low notes from the `riverbed#68` and `riverbed#69` reviews are cleanly closed, all five saved repros across `#68` and `#69` pass, all six new unit tests are proved to be live guards, and both `gate-dot.mjs` and `gate-probe-poll.mjs` pass live and kill missing-dot, slow-cadence, and dead-loop mutants with zero fixture residue. There are zero CRITICAL, HIGH, or MEDIUM findings; only one LOW comment-hygiene item remains (`scripts/lib/page-clock.test.mjs` names that `page` is a stand-in but omits what the stand-in cannot observe and which browser gates cover it). The branch is ready to open a PR as-is or after that one-comment polish.

## Approach decisions

- Carried forward from `riverbed#68` and `riverbed#69`: track `inFlight` requests by Playwright `Request` object identity in a `Set` inside `scripts/lib/page-clock.mjs`, await `answered()` inside `hold()` before advancing `elapsed` from `-1` to `0`, and hold once around each polling loop in `scripts/gate-dot.mjs`.
- Close the child log `fd` in the parent's `finally` immediately after `spawn()` returns (`scripts/lib/run-gates.mjs:35-39`) rather than after the child exits, so the parent never leaks or holds an open descriptor while the child runs (POSIX/libuv duplicates `fd` synchronously inside `spawn()`).

## Confirmed Issues

### 1. Comment hygiene — LOW (aggregated)

- `scripts/lib/page-clock.test.mjs:6-7` (introduced by `d866b52`, per `tests-state-a-rule` and `nearest-in-repo-precedent` in `scripts/lib/seed-scripts.test.mjs:11-16` and `scripts/lib/eslint-config.test.mjs:26-29`) — `// riverbed#74. Page time stands still while a poll the clock fired waits for its` / `// answer. The page here is a stand-in: CI's unit job has no browser.` → `// riverbed#74. Page time stands still while a poll the clock fired waits for its` / `// answer. The page here is a stand-in: CI's unit job has no browser.` / `//` / `// WHAT THIS CANNOT OBSERVE. The stand-in emits the same request object on` / `// request and requestfinished and runs no real browser timers, so it does not` / `// prove Playwright's clock firing or Request identity across events. Those are` / `// covered by scripts/gate-dot.mjs, scripts/gate-probe-poll.mjs, and the two` / `// browser repros in docs/reviews/riverbed-68/repro/.`

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `scripts/lib/run-gates.mjs:35-39` closing `fd` inside `finally` immediately after `spawn()` returns rather than after `child` exits — Cleared by execution: POSIX/libuv duplicates `fd` synchronously into the child during `spawn()`, so closing the parent's descriptor immediately avoids holding an open fd while the child runs; a child writing stdout and stderr after a 250ms delay still flushed both lines to its log, and all 10 tests in `scripts/lib/run-gates.test.mjs` pass.
- `scripts/lib/run-gates.test.mjs:70-77` (`counts a gate that cannot start as failed, and goes on to the next`) passing green against `$BASE` — Cleared: `child.on('error')` already existed on `$BASE`, and `nick-vogel/riverbed#74` note 4 explicitly asked for a test covering that untested path; deleting `child.on('error')` in a temporary copy turned the test red with an uncaught `ENOENT` and timeout.
- `scripts/lib/run-gates.test.mjs:79-86` exercising listener cleanup via `openSync` throw only (not `print` throw), and `scripts/run-gates.mjs:16` exiting `1` instead of `2` on zero arguments — Cleared: `openSync`, `spawn`, and `print` share the same outer `try { ... } finally { process.off(...) }` block in `scripts/lib/run-gates.mjs:28-55`, and `review-3-finding-3-cleanup-leak.mjs` passes all three throw paths; exiting `1` matches `scripts/run-gates.mjs`'s exit status on invalid gate names and failed runs while `pnpm gate` continues to exit `2` via `with-env.mjs`.
- `scripts/lib/run-gates.mjs:60` checking `total > 0 && passed === total` without an explicit `&& failed.length === 0` — Cleared: `runGates` pushes at most one entry per file in `files` and `scripts/run-gates.mjs` passes `total: files.length`, so `results.length <= total` is an invariant and `passed === total` implies `failed.length === 0`.
- `scripts/lib/page-clock.mjs:39` omitting `if (polls(r))` in `const settled = (r) => inFlight.delete(r)` — Cleared: `inFlight` only ever receives requests matching `polls(r)` from the `request` listener, so `delete(r)` on any other or pre-existing request is a safe no-op.
- `scripts/lib/page-clock.mjs:59-61` calling `await answered()` before `elapsed = Math.max(elapsed, 0)` and `scripts/gate-dot.mjs:418-423,498-503,647-652` holding across `dot.isVisible()` loops — Cleared: keeping `elapsed` at `-1` during any probe fired by the first `hold()` preserves the documented contract (`elapsed()` stays `< 0` until the first `hold()` finishes), and holding once around the three positive-control loops restores their intended 20s/25s page-time ceilings with all 49 `gate-dot` assertions passing and all 3 AC 3 mutants killed.
- `docs/gate-residue-measurement.md:208` still naming `gate-dot` as load-sensitive — Cleared: that file is the dated `2026-09-14` historical measurement report at `30f2a49`; all live operational docs and script headers (`docs/lanes/README.md`, `scripts/measure-gate-residue.mjs`, `scripts/lib/residue-attribution.mjs`) are updated.
- Three `src/` test timeouts in the initial full `vitest` run (`src/lib/articleToMarkdown.test.ts:238`, `src/lib/opmlImportConcurrency.test.ts:82`, `src/app/_frontend/loginForms.test.tsx:106`) — Cleared: this branch touches nothing under `src/`, and re-running all three files with `scripts/lib/` passed 27 of 27 files and 538 of 538 tests; the initial 5s timeouts were CPU contention from concurrent lint and Playwright runs.

## Minor / nits

- `scripts/lib/page-clock.mjs:22-24` documents that `hold()` stops the clock one second on and warns to hold once around a loop, without mentioning that `hold()` also waits for any poll fired by that jump (whereas `advance(ms)` documents waiting). Low impact; no action needed.

## Test quality

- Tests added: 6 (2 in `scripts/lib/page-clock.test.mjs`, 4 in `scripts/lib/run-gates.test.mjs`).
- Green against `$BASE` (`1761738`): 1 of 6 (`counts a gate that cannot start as failed, and goes on to the next` in `scripts/lib/run-gates.test.mjs:70-77`), because `child.on('error')` already existed on `$BASE` and `#74` note 4 specifically asked for test coverage of that untested path; confirmed as a live guard by removing `child.on('error')`, which turns the test red. The other 5 of 6 new tests fail on assertion against `$BASE`.
- Tautology / removal-test shapes found: 0. Every test asserts real outcomes (returned arrays/elapsed values, CLI exit codes/stderr, listener counts, OS file descriptors); the one stand-in file (`scripts/lib/page-clock.test.mjs`) is covered by Finding 1 for its `WHAT THIS CANNOT OBSERVE` disclosure.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, all 155 unit test files (2,145 tests across the suite and isolated re-run), all 5 saved repros from `#68` and `#69`, live `gate-dot.mjs` (49/49), live `gate-probe-poll.mjs` (10/10), and all 5 AC 3 proxy mutants are green.
- **Commit hygiene:** Working tree had no uncommitted changes before this review doc; `d866b52` is already pushed to `origin/riverbed-74-gate-review-notes`.
- **Likely reviewer asks:** None.

## Verdict

**Ready to open a PR as-is (with one optional LOW comment-hygiene follow-up).** All 5 prior low notes from `riverbed#68` (reviews 1 and 2) and `riverbed#69` (reviews 1 and 3) are fully resolved (5 of 5 closed, 0 left open, 0 resolved only via comments where code was asked). Zero CRITICAL, HIGH, or MEDIUM findings exist; only one LOW comment-hygiene item remains (`scripts/lib/page-clock.test.mjs:6-7`).
