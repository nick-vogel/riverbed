# Pre-PR review: riverbed#68 Run the new-items dot gate on the page's clock

**Branch:** `riverbed-68-dot-gate-clock` vs `origin/main` (merge-base `7103de3c1198f31a4252e3906bc94877e30cb3b4`, `Merge pull request #71 from nick-vogel/riverbed-69-run-several-gates`)
**Reviewed at:** HEAD `1c431fb00bee6742be03db50935475a9df2f110b` (`riverbed#68 Run the new-items dot gate on the page's clock`), no uncommitted changes and no untracked files at the start, 7 files total, +152 / −114
**Reviewed against:** `nick-vogel/riverbed#68`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/reviews/riverbed-67/pre-pr-review-1.md` (Approach decisions), and the global review rules. No plan doc or earlier review exists for this issue
**Date:** 2026-12-29
**Reviewer:** Gemini through Antigravity (Gemini Neon (High)) + verify pass

## What was verified and how

"Live" is this lane's running dev server (`http://localhost:3046`), database (`riverbed-68-dot-gate-clock`), and Mailpit (`http://localhost:8071`). All fault-injection and mutation checks ran through a temporary local HTTP reverse proxy in `mktemp -d`, leaving the worktree untouched.

| Check | Method | Result |
| --- | --- | --- |
| Typecheck, lint, unit suite | `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` | Typecheck clean, lint clean, 154 test files / 2,139 tests pass |
| Live gate runs | `node scripts/gate-dot.mjs` and `node scripts/gate-probe-poll.mjs` | Both exit 0: `gate-dot` passes all 49 assertions (dot appears at `117s` of page time, 0 fixture residue) in 17.3s; `gate-probe-poll` passes all 10 assertions in 21.3s |
| Cwd independence | `(cd / && node <repo>/scripts/gate-dot.mjs)` | Exit 0, all 49 assertions pass, 0 fixture residue |
| Slow probes (in-flight pause) | Live proxy injecting 150ms latency on every `/app-reader/probe` request to `gate-dot.mjs` | Exit 0, all 49 assertions pass in 19.6s with 0 fixture residue |
| Hanging probe guard | Live proxy stalling `/app-reader/probe` forever on `gate-probe-poll.mjs` (probe #1) and `gate-dot.mjs` (probe #1 baseline and probe #4 AC 9 steady cadence) | All 3 exit 1 after ~10s (`Error: /app-reader/probe got no answer within 10s of the page's clock firing it`); `gate-dot` `bail` cleans up all fixtures (0 residue); zero orphaned Chromium processes |
| AC 2 red-checks (missing dot & slow cadence) | Live proxy mutating `useNewItemsProbe.ts` served to unmodified `gate-dot.mjs`: `dotIsUp -> false`, `STEADY_MS = 180_000`, `STEADY_MS = 130_000`, dead polling loop | 4 of 4 mutants killed (exit 1, AC 9 fails with `never appeared in 125s`, 0 fixture residue on every run) |
| AC 3 red-checks (clearing, no reappearance, read cursor, out-of-window, AC 11 toast) | Live proxy mutating `useNewItemsProbe.ts`, `reader.tsx`, `/app-reader/probe`, and `/app-reader/unread` served to unmodified `gate-dot.mjs` | 5 of 5 mutants killed: broken clear (5 fails), forced reappearance (3 fails), cursor rewind after mark (5 fails), stripped `windowFloor` for undated/backdated arrivals (1 fail), removed `Could not refresh, try again` toast (1 fail); 0 fixture residue on every run |
| Refactored `gate-probe-poll.mjs` red-check | Live proxy mutating `ACCEL_MS = 10_000` served to unmodified `gate-probe-poll.mjs` | Killed (exit 1, 3 acceleration assertions fail) |
| Assertion parity vs `$BASE` | `diff` of all `assert(` lines in `scripts/gate-dot.mjs` and `scripts/gate-probe-poll.mjs` against `7103de3` | Identical claims across every assertion; only AC 11's toast check waits up to 2s for paint instead of a one-shot `isVisible()` |
| Fast-subset membership | `node scripts/gate-reader-suite.mjs --fast --list` | 59 of 75 members selected; `gate-dot.mjs` and `gate-probe-poll.mjs` both omitted from `scripts/gate-reader-timings.json` and run under `--fast` as unmeasured alongside `gate-reading-first.mjs` |
| Scope & rules scan | `git diff 7103de3` inspected for `src/` or CI changes, `void` / `eslint-disable`, and em-dashes | Zero changes to `src/` or `.github/`; zero new `void`, `eslint-disable`, or em-dashes |
| Base checkout test run | Not run (`git worktree add` stays out of non-Claude runs, and `src/` is unchanged so `$BASE` runs identical production code) | Covered by the 10 live proxy mutants above |
| Full reader suite (`pnpm gate:reader`) | Not run (~33–34 minutes, 75 browser gates) | Only `gate-dot.mjs`, `gate-probe-poll.mjs`, `lib/page-clock.mjs`, comments, and two omitted timing keys changed |

**Overall:** `scripts/gate-dot.mjs` and the shared `scripts/lib/page-clock.mjs` helper meet the functional goals of `nick-vogel/riverbed#68`, dropping `gate-dot.mjs` from ~189s to 17.3s while keeping all 49 assertions live at the app's real 120s steady cadence. Every targeted mutant across AC 2 and AC 3 goes red, hanging probes abort cleanly in 10s with full fixture cleanup, and the branch also cleanly resolves both LOW items from `riverbed#67` (`scripts/gate-reader-timings.json` and `scripts/gate-probe.mjs`). There are zero CRITICAL, HIGH, or MEDIUM findings; one aggregated LOW comment-hygiene finding remains (bringing `gate-dot.mjs`'s header in line with AC 4 directly rather than only by pointer, and updating two sibling residue comments that still list `gate-dot` as load-sensitive).

## Approach decisions

- Carried forward from `riverbed#67`: omit rewritten timing gates (`gate-dot.mjs` and `gate-probe-poll.mjs`) from `scripts/gate-reader-timings.json` rather than hand-editing standalone runtimes into the `2026-09-14` full-suite record, so `--fast` runs both as unmeasured until the next complete green full-suite run records real numbers.
- Share `page.clock` orchestration between `scripts/gate-dot.mjs` and `scripts/gate-probe-poll.mjs` via `scripts/lib/page-clock.mjs`, holding the clock only during polling windows in `gate-dot.mjs` so animations, toasts, and Playwright clicks keep normal `requestAnimationFrame` scheduling.

## Confirmed Issues

### 1. Comment hygiene — LOW (aggregated)

- `scripts/gate-dot.mjs:8-11` (introduced by `1c431fb`) — `// AC 9 says the dot appears "within one cadence" of a server-side insert, and the` / `// steady cadence is two minutes in the source. The gate covers those two minutes, and` / `// every other stretch of polling, on the page's own clock (\`lib/page-clock.mjs\`), so` / `// the real cadence is asserted without a real wait.` → `// AC 9 says the dot appears "within one cadence" of a server-side insert, and the` / `// steady cadence is two minutes in the source. The gate covers those two minutes, and` / `// every other stretch of polling, on the page's own clock (\`lib/page-clock.mjs\`),` / `// replacing the page's Date and timers so the app's real cadence and the gate's wait` / `// stay on one clock without a real wait.` (AC 4 asks for `gate-dot.mjs`'s own header to state why the page clock keeps the gate in step with the app, matching `scripts/gate-probe-poll.mjs:25-26`.)
- `scripts/measure-gate-residue.mjs:5-7` (pre-existing, exposed by `1c431fb` updating `docs/lanes/README.md:123-125`) — `// gate:reader\` and its exit status is not a verdict on the product: \`gate-dot\`` / `// and \`gate-retirement\` are load-sensitive and a back-to-back run shows them` / `// failing with nothing wrong. \`docs/lanes/README.md\` says this again where an` → `// gate:reader\` and its exit status is not a verdict on the product: \`gate-retirement\`` / `// (and \`gate-dot\` before riverbed#68) are load-sensitive and a back-to-back run shows` / `// them failing with nothing wrong. \`docs/lanes/README.md\` says this again where an`
- `scripts/lib/residue-attribution.mjs:88-90` (pre-existing, exposed by `1c431fb` updating `docs/lanes/README.md:123-125`) — `* ⚠ **NO SETTLE DELAY SITS BETWEEN THE GATES.** Running them back to back is the` / `* load that makes \`gate-dot\` and \`gate-retirement\` fail, and a delay long enough` → `* ⚠ **NO SETTLE DELAY SITS BETWEEN THE GATES.** Running them back to back is the` / `* load that makes \`gate-retirement\` (and \`gate-dot\` before riverbed#68) fail, and a delay long enough`

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `gate-probe-poll.mjs` removing its explicit `await browser.close()` and `FAIL:` log on probe timeout (`scripts/lib/page-clock.mjs:50`) — Verified live against a proxy stalling `/app-reader/probe` on probe #1: `gate-probe-poll.mjs` exits 1 in 17.5s with `Error: /app-reader/probe got no answer within 10s of the page's clock firing it` and a stack trace naming the exact calling line (`scripts/gate-probe-poll.mjs:125:3`), and Playwright tears down Chromium with zero orphaned browser processes.
- `hold()` jumping the page clock by `+1000ms` via `page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)` (`scripts/lib/page-clock.mjs:59`) — Verified directly in Playwright that `pauseAt(now + 1000)` fires timers due in that 1s interval, and every caller (`gate-probe-poll.mjs:107`, `gate-dot.mjs:267`, `gate-dot.mjs:316`) immediately calls `advance()`, whose first 500ms step runs `answered()` and awaits any probe fired during `hold()`. The `+1000ms` offset avoids `pauseAt` racing the CDP round trip into the past, and `elapsed()`'s JSDoc explicitly scopes it to `advance()`.
- `inFlight` counter in `scripts/lib/page-clock.mjs:31-41` potentially going negative if a probe started before `pageClock()` attached — In both callers, `otpLogin()` lands on `/reader`, where `useNewItemsProbe` schedules its first probe 120s later rather than on mount, so no probe is in flight before `pageClock()` registers listeners.
- Shifted page `Date.now()` after `clock.release()` in `scripts/gate-dot.mjs` — Inspected every browser `Date.now()` / `new Date()` call in `src/app/_frontend/`; none of the assertions in `gate-dot.mjs` compare page `Date.now()` against server timestamps (cursors and `windowFloor` are server-issued, and `probesSince(t0)` uses Node's wall-clock `Date.now()`).
- "roughly forty minutes" / "40-minute" prose in `scripts/gate-reader-suite.mjs:82,283,362,372` — The 72 remaining recorded gates in `scripts/gate-reader-timings.json` sum to 32.1 minutes, plus `gate-dot.mjs`, `gate-probe-poll.mjs`, `gate-reading-first.mjs`, and purge overhead (~33–34 minutes total); still accurate as a rough order-of-magnitude until the next full-suite run records a new total.
- `docs/lanes/README.md:121-125` keeping "Five gates fail during a measurement run" above the updated `gate-dot` bullet — The heading records the historical measurement run, and the `gate-dot` bullet switches to past tense ("waited 140 real seconds ... Since riverbed#68 that wait is on the page's own clock"). Accurate.

## Minor / nits

- In `scripts/gate-dot.mjs:416-420`, `:494-498`, and `:641-645`, calling `poll(1000)` inside the 20- and 25-iteration positive-control loops calls `clock.hold()` and `clock.release()` on every iteration, advancing page time by 2,000ms per iteration (40s / 50s cap) instead of 1,000ms. Holding once around each loop (matching the AC 9 loop at lines 316-321) would avoid repeated `pauseAt`/`resume` round trips and keep the loop ceiling at 20s / 25s, though all positive controls still kill broken-dot and dead-loop mutants as written.

## Test quality

- Tests added: 0 new unit test files; 49 existing assertions in `scripts/gate-dot.mjs` and 10 in `scripts/gate-probe-poll.mjs` now share `scripts/lib/page-clock.mjs`.
- Green against `$BASE`: not run via a base worktree (`git worktree add` stays out of non-Claude runs, and `src/` is untouched so `$BASE` runs identical production code).
- Live mutation coverage: 9 of 9 targeted mutants on `gate-dot.mjs` (missing dot, `STEADY_MS = 180s`, `STEADY_MS = 130s`, dead loop, broken clear, forced reappearance, cursor rewind on read, stripped `windowFloor` for undated/backdated arrivals, removed AC 11 error toast) and 1 on `gate-probe-poll.mjs` (`ACCEL_MS = 10s`) turned their exact target assertions red, plus 3 of 3 hanging-probe trials exited 1 in ~10s with full cleanup.
- Tautology / removal-test shapes found: 0. Every assertion observes real browser DOM, accessible names, or `/app-reader/probe` requests without importing production cadence constants or mocking the probe hook.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, and `pnpm exec vitest run` (154 files, 2,139 tests) all pass. `node scripts/gate-dot.mjs` (17.3s) and `node scripts/gate-probe-poll.mjs` (21.3s) both pass live.
- **Commit hygiene:** Working tree was clean at review start (`1c431fb` is pushed to `origin/riverbed-68-dot-gate-clock`). The single aggregated LOW comment-hygiene finding is optional before opening.
- **Likely reviewer asks:** None.

## Verdict

**Ready to open a PR with follow-ups.** There are zero CRITICAL, HIGH, or MEDIUM blockers. Every acceptance criterion in `nick-vogel/riverbed#68` holds under live execution (49/49 assertions pass in 17.3s at the real 120s cadence, all AC 2 and AC 3 mutants go red, and hanging probes abort cleanly in 10s with zero fixture residue). Only one aggregated LOW comment-hygiene finding remains (`scripts/gate-dot.mjs:8-11`, `scripts/measure-gate-residue.mjs:5-7`, and `scripts/lib/residue-attribution.mjs:88-90`).
