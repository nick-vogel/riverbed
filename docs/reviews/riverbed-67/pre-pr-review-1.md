# Pre-PR review: riverbed#67 Run the probe cadence gate on the page's clock

**Branch:** `riverbed-67-probe-cadence-clock` vs `origin/main` (merge-base `e809a2e4e47588a9aaf426f418f9107ece8afb73`, `Merge pull request #66 from nick-vogel/riverbed-65-demo-and-scripts`)
**Reviewed at:** HEAD `150d2a028711308b9719d2d6c987a740e53dcfcd` (`riverbed#67 Run the probe cadence gate on the page's clock`), no uncommitted changes and no untracked files at the start, 3 files total, +90 / −41
**Reviewed against:** `nick-vogel/riverbed#67`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rules. No plan doc or earlier review exists for this issue
**Date:** 2026-12-29
**Reviewer:** Gemini through Antigravity (Gemini Neon (High)) + verify pass

## What was verified and how

"Live" is this lane's running dev server (`http://localhost:3179`), database (`riverbed-67-probe-cadence-clock`), and Mailpit (`http://localhost:8204`).

| Check | Method | Result |
| --- | --- | --- |
| Typecheck, lint, unit suite | `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` | Typecheck clean, lint clean, 153 test files / 2,110 tests pass (including all 22 files / 434 tests under `scripts/`) |
| Live gate run | `node scripts/gate-probe-poll.mjs` | Exit 0, all 10 assertions pass (`3` visible, `3` hidden, immediate on-visible, `31` accelerated, `0` after close, `9` extended, `5` tail, `1` resumed) in 19.8s cold (7–10s warmed) |
| Hanging probe guard (AC 2) | Live proxy stalling `/app-reader/probe` at probes #1 (5 iterations), #2, #9, #10, and #15 | Every stalled post-pause probe exits 1 in ~10s with `FAIL: a probe got no answer within 10s, <X>s into the page's clock` and closes Chromium cleanly; no hang |
| Slow and failing probes | Live proxy injecting 150ms latency on every probe, and a separate run injecting HTTP 500 on probe #5 and socket abort on probe #6 | Both pass all 10 assertions (28.4s slow, 18.8s with errors) with no `inFlight` drift or hang |
| Every assertion can go red (AC 3) | 13 targeted mutants of `reader.tsx` and `useNewItemsProbe.ts` served through a live proxy to unmodified `scripts/gate-probe-poll.mjs` | 13 of 13 mutants killed: seam removal, dead loop, `STEADY_MS` 60s / 300s, hidden-tab stop, removed `onVisible`, 4s-delayed `onVisible`, `ACCEL_MS` 10s / 1s, acceleration never ending, repeat trigger ignored, repeat extending forever, and loop stopping after acceleration |
| Service worker active (AC 4) | Inspected `navigator.serviceWorker.controller` and `getRegistrations()` after `page.goto('/reader')` + `sleep(1000)` | `controller` is `http://localhost:<port>/sw.js` (`activated`); `page.on('request')` fires once per probe |
| Fast-subset membership | `gate-reader-suite.mjs --fast --list` and sum check on `scripts/gate-reader-timings.json` | `gate-probe-poll.mjs` included in the 58-member `--fast` set; sum of `gates` (`2,133,300` ms) disagrees with `totalMs` (`3,312,303` ms) by `1,179,003` ms because `19000` was hand-edited (Finding 1) |
| Scope & rules scan | `git diff e809a2e4` inspected for `src/` or CI changes, configurable durations, `void` / `eslint-disable`, and em-dashes | Zero changes to `src/` or CI; durations remain fixed; zero new `void`, `eslint-disable`, or em-dashes |
| Base checkout test run | Not run (`git worktree add` stays out of non-Claude runs, and `src/` is unchanged so `$BASE` runs the same production code) | Covered by the 13 live proxy mutants above |
| Full reader suite (`pnpm gate:reader`) | Not run (~36 minutes, 75 browser gates) | Only `gate-probe-poll.mjs`, comments in `gate-reader-suite.mjs`, and one key in `gate-reader-timings.json` changed |

**Overall:** `scripts/gate-probe-poll.mjs` meets every functional acceptance criterion in `nick-vogel/riverbed#67`. All 10 assertions pass on `page.clock` in under 20 seconds with the service worker active, every assertion goes red on a targeted mutant, and a probe that never answers fails cleanly after 10 seconds without hanging. There are zero CRITICAL, HIGH, or MEDIUM findings; two LOW items remain (a hand-rounded timing in `scripts/gate-reader-timings.json` and one stale companion comment in `scripts/gate-probe.mjs`).

## Approach decisions

- Omit `gate-probe-poll.mjs` from `scripts/gate-reader-timings.json` rather than hand-editing a rounded value into the `2026-09-14` full-suite record, mirroring `gate-reading-first.mjs` and the `$provenance` rule for `gate-demo-shell.mjs` so `--fast` runs it as unmeasured until the next complete full-suite run records a real measurement.

## Confirmed Issues

### 1. Hand-rounded runtime written into the full-suite timing record — LOW

- **Location:** `scripts/gate-reader-timings.json:40`
- **Attribution:** introduced. `git show e809a2e4:scripts/gate-reader-timings.json` has `"gate-probe-poll.mjs": 1183833`; `150d2a0` (`riverbed#67 Run the probe cadence gate on the page's clock`) replaced it with `19000` without updating `recordedAt` (`2026-09-14`) or `totalMs` (`3312303`).
- **Real-world trigger:** Running `pnpm gate:reader --fast` with `FAST_BUDGET_MS` set below 19 seconds (for example `FAST_BUDGET_MS=15000`, when warmed runs take 7–10s) excludes `gate-probe-poll.mjs` based on a hand-rounded number instead of a full-suite measurement, and any reader or check inspecting `gate-reader-timings.json` sees a rounded post-change figure sitting inside a `2026-09-14` full-suite record whose `totalMs` (`3,312,303` ms) now differs from the sum of `gates` (`2,133,300` ms) by `1,179,003` ms. LOW because at the default `30,000` ms fast budget `gate-probe-poll.mjs` still runs, and the next complete full-suite run overwrites the entry.

**Evidence**

```json
  "$comment": "Measured per-gate runtime for the reader suite, written by scripts/gate-reader-suite.mjs on a complete full-suite run. Read by --fast to derive the fast subset (see that file). Checked in so the subset is reproducible on a fresh clone rather than depending on a local run having happened. Values are milliseconds.",
  "recordedAt": "2026-09-14",
  "totalMs": 3312303,
  "gates": {
    ...
    "gate-probe-poll.mjs": 19000,
```

**Failure mode** — Violates `measured-claims` (a hand-rounded standalone number presented as measured in the `2026-09-14` full-suite run) and `nearest-in-repo-precedent`. The suite runner (`scripts/gate-reader-suite.mjs:100-103`, `:251-262`) and `$provenance` already define the mechanism for an unmeasured or newly rewritten gate: omit its key from `gates`, so `--fast` treats it as fast, prints it under `have no recorded timing and RUN anyway`, and runs it at any budget until the next complete green full-suite run writes real numbers for `gates`, `totalMs`, and `recordedAt` (`gate-reading-first.mjs` uses this today, and `5e07389292de75d04e20b702bfb7c4b0ff36b327` `riverbed#23 Remove the old capture template and its migration` deleted a stale key from `gates` the same way).

**Recommended fix**

```diff
--- a/scripts/gate-reader-timings.json
+++ b/scripts/gate-reader-timings.json
@@ -37,7 +37,6 @@
     "gate-outbox-render.mjs": 9618,
     "gate-outbox-view.mjs": 27298,
     "gate-pages-relocate.mjs": 15382,
-    "gate-probe-poll.mjs": 19000,
     "gate-pwa-shell.mjs": 13593,
     "gate-pwa-touch.mjs": 45343,
     "gate-read-answers.mjs": 15460,
```

**Remediation brief**

- **Design intent:** `scripts/gate-reader-timings.json` holds measured millisecond runtimes written by `scripts/gate-reader-suite.mjs` on a complete green full-suite run. A gate whose old timing is invalidated without running the full suite has its key removed from `gates` so `--fast` runs it unconditionally as unmeasured (`recorded[m.file] ?? 0 <= FAST_BUDGET_MS`) and announces it in the unmeasured list rather than carrying a hand-typed estimate inside an older run's record.
- **Full surface:** `scripts/gate-reader-timings.json:40` only. `git grep gate-reader-timings` confirms `scripts/gate-reader-suite.mjs:142` is the sole consumer of this file.
- **Must preserve:** `gate-probe-poll.mjs` remains selected by `pnpm gate:reader --fast --list` (58 of 75 members) and now appears in the unmeasured line alongside `gate-reading-first.mjs`; `scripts/lib/gate-suites.test.mjs` remains green; valid JSON with trailing newline.
- **Do not touch:** `recordedAt`, `totalMs`, `$provenance`, or any other gate's recorded runtime in `scripts/gate-reader-timings.json`; the next full-suite run owns updating `recordedAt` and `totalMs`.
- **Proof:** After removing the key, run:
  `BASE_URL=http://localhost:3179 MAILPIT_URL=http://localhost:8204 MONGODB_URL=mongodb://localhost:27019/riverbed-67-probe-cadence-clock FAST_BUDGET_MS=15000 node scripts/gate-reader-suite.mjs --fast --list`
  (substitute your lane's values from `pnpm lane`). Before the fix, `gate-probe-poll.mjs` appears under `EXCLUDED` (`19.0s  gate-probe-poll.mjs`) at `FAST_BUDGET_MS=15000`; after the fix, it appears under `have no recorded timing and RUN anyway` and in `resolved membership`. Also run `pnpm exec vitest run scripts/lib/gate-suites.test.mjs`.

### 2. Comment hygiene — LOW (aggregated)

- `scripts/gate-probe.mjs:10-13` — `// Cost note: this is a request/response gate and runs in seconds. The wall-clock` / `// polling behaviour (cadence, hidden tab, acceleration) is \`gate-probe-poll.mjs\`,` / `// deliberately separate so a 12-minute timing run is not a prerequisite for every` / `// shape assertion here.` → `// Cost note: this is a request/response gate and needs no browser. The polling` / `// behaviour (cadence, hidden tab, acceleration) is \`gate-probe-poll.mjs\`, which` / `// drives a page on its own clock and is kept separate so every response-shape` / `// assertion does not need a browser.` (introduced by `150d2a0` updating the symmetric header in `scripts/gate-probe-poll.mjs:3-4` without updating its counterpart here).

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Stray `/app-reader/probe` request during navigation (`pageTime = -1`) — Observed in 2 of 4 repeated proxy runs: when `page.goto('/reader')` leaves the initial `/reader` page from `otpLogin`, Chromium fires `visibilitychange` on unload while the `addInitScript` override keeps `document.visibilityState === 'visible'`, triggering one `probeOnce()` with the first page's cursor. `scripts/gate-probe-poll.mjs` handles this safely: `pageTime` stays `-1` until after `pauseAt` so `since(t0)` (`t0 >= 0`) excludes it, and navigation aborts the request (`requestfailed`) so `inFlight` returns to 0 even when a proxy stalls it.
- Updating `pageTime += step` at the bottom of the `advance` loop (`scripts/gate-probe-poll.mjs:118`) — Intentional and load-bearing: moving it above `runFor(step)` would stamp a probe from the final step of one window with the next window's `t0` (`since` uses `>=`), causing cross-window bleed. Do not reorder.
- Service worker (`public/sw.js`) interaction with `page.on('request')` and `inFlight` — Verified live that `navigator.serviceWorker.controller` is `activated` before `pauseAt`, `page.on('request')` fires once per probe (not twice), and `requestfinished`/`requestfailed` stay balanced under healthy, 150ms-slow, HTTP 500, socket-aborted, and hanging probes.
- `STEP_MS = 500` quantization in `advance` (`scripts/gate-probe-poll.mjs:96`) — Both `ACCEL_MS` (3,000 ms) and `STEADY_MS` (120,000 ms) are exact multiples of 500 ms, and mutants at 1s and 10s both fail cleanly.
- Stale "wall-clock" prose in `src/app/_frontend/useNewItemsProbe.ts:54-56` — Issue #67 explicitly mandates "No change to `src/`". Out of scope for this branch; do not touch.
- "roughly forty minutes" / "40-minute" prose in `scripts/gate-reader-suite.mjs:82,283,362,372` — Excluding `gate-probe-poll.mjs`'s old 1,183.8s leaves ~35.2 minutes of measured gates plus ~19s, `gate-reading-first.mjs`, and purge overhead (~36 minutes total), which is still roughly forty minutes. Accurate; do not touch.
- `scripts/gate-dot.mjs:10-14` reference to `gate-probe-poll.mjs` — Still accurate; `gate-probe-poll.mjs:18-22` still documents the shortened-wait mistake. Do not touch.

## Test quality

- Tests added: 0 new unit test files; 10 existing assertions in `scripts/gate-probe-poll.mjs` ported from wall-clock `sleep` to `page.clock` (`advance`), plus 1 new timeout failure path (`ANSWER_LIMIT_MS = 10_000`).
- Green against `$BASE`: not run via a base worktree (out of bounds for a non-Claude run, and `src/` is untouched so `$BASE` runs identical production code).
- Live mutation coverage: 13 of 13 targeted mutants across `reader.tsx` and `useNewItemsProbe.ts` turned the corresponding assertions red, and 9 of 9 post-pause hanging-probe trials triggered the 10-second timeout failure cleanly.
- Tautology / removal-test shapes found: 0. Every assertion grades observed `/app-reader/probe` request counts on `page.clock` without importing production constants or mocking the hook.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, and `pnpm exec vitest run` (153 files, 2,110 tests) all pass. `node scripts/gate-probe-poll.mjs` passes live in ~20s.
- **Commit hygiene:** Working tree was clean at review start (`150d2a0` is pushed to `origin/riverbed-67-probe-cadence-clock`). If you remediate the two LOW items before opening, commit each cleanly; otherwise commit this review doc only if you want it on the branch.
- **Likely reviewer asks:** None beyond why `scripts/gate-reader-timings.json` holds a hand-rounded `19000` (Finding 1) instead of omitting the key until the next full-suite run.

## Verdict

**Ready to open a PR with follow-ups.** There are zero CRITICAL, HIGH, or MEDIUM blockers. Every acceptance criterion in `nick-vogel/riverbed#67` was proved live (including all 10 assertions going red under mutation and a hanging probe failing in 10s with the service worker active). The two LOW findings (`scripts/gate-reader-timings.json:40` and `scripts/gate-probe.mjs:10-13`) are optional quick cleanups before opening or follow-up material.
