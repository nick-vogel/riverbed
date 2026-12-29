# Pre-PR review: riverbed#67 run the probe cadence gate on the page's clock (adversarial)

**Branch:** `riverbed-67-probe-cadence-clock` vs `origin/main` (merge-base `e809a2e4e47588a9aaf426f418f9107ece8afb73`, `Merge pull request #66 from nick-vogel/riverbed-65-demo-and-scripts`)
**Reviewed at:** HEAD `7d642e33dbfc756dea8d2a35e7c36832b19c11c5` (`riverbed#67 pre-PR review 1`), no uncommitted changes and no untracked files at the start, 4 files total, +201 / −41 (code and timings surface: `scripts/gate-probe-poll.mjs`, `scripts/gate-reader-suite.mjs`, `scripts/gate-reader-timings.json`; prior review doc skipped per skill)
**Reviewed against:** issue riverbed#67, `CLAUDE.md`, and `.claude/rules/`
**Date:** 2026-12-29
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

All live runs used this lane's running dev server (`http://localhost:3179`), Mailpit (`http://localhost:8204`), and lane database (`riverbed-67-probe-cadence-clock`), plus a temporary local HTTP reverse proxy in `mktemp -d` for fault injection and in-transit module mutation so the worktree stayed untouched.

| Check | Method | Result |
| --- | --- | --- |
| Setup: guard tests | `pnpm exec vitest run scripts/lib/gate-suites.test.mjs scripts/lib/lane.test.mjs scripts/lib/eslint-config.test.mjs` | 168 of 168 pass |
| Setup: typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Setup: baseline gate run | `node scripts/gate-probe-poll.mjs` on branch HEAD | 10 of 10 assertions pass (exit 0) |
| 1. Hanging probe (no headers) | Proxy hangs first `/app-reader/probe` request forever with service worker allowed | Held (exit 1 in 16.8s with 10s no-answer FAIL message) |
| 2. Hanging probe (stalled body after 200) | Proxy returns `200 OK` chunked JSON header on `/app-reader/probe` and never ends body | Held (exit 1 in 16.3s with 10s no-answer FAIL message) |
| 3. Hanging probe mid-run (steady HIDDEN) | Proxy lets 7 probes succeed and hangs probe #8 during the hidden steady window | Held (exit 1 in 21.1s with 10s no-answer FAIL message at 486s) |
| 4. Hanging probe on tab visibility (`onVisible`) | Proxy hangs probe #10 fired directly by `window.__setHidden(false)` (and separately probe #11 at 731.5s) | Held (exit 1 with 10s no-answer FAIL message at 728s and 731.5s) |
| 5. Service worker activation and `inFlight` accounting | Mirrored gate startup inspecting `navigator.serviceWorker.controller`, `ctx.serviceWorkers()`, and `request`/`requestfinished`/`requestfailed` events | Held (`/sw.js` active and controlling `/reader`; `inFlight` stayed balanced; unload probe at `pageTime = -1` aborted and excluded from `since(t0)`) |
| 6. Probe error responses (500, TCP reset, 302) | Proxy returns HTTP 500, abrupt TCP socket reset, and 302 redirect to `/login` on every probe | Held (`inFlight` stayed balanced with no hang; completed in 14.3s, 8.3s, and 21.1s) |
| 7. Slow `/reader` load, probe latency, and chunked body | Proxy adds 4s `/reader` load delay + 150ms probe latency, and separately splits probe JSON across two chunks 100ms apart | Held (all 10 assertions passed in 52.5s and 30.2s) |
| 8. Red-check mutations: liveness, visibility, hidden tab, seam | Proxy rewrites served `useNewItemsProbe.ts` / `reader.tsx` for dead loop, removed `onVisible`, 3000ms delayed `onVisible`, hidden-tab skip, and missing `__riverbedAccelerateProbe` | Held (every broken build failed its target assertion and exited 1) |
| 9. Red-check mutations: steady and accelerated cadence bounds | Proxy rewrites `STEADY_MS` to 300s and 30s, and `ACCEL_MS` to 10s and 200ms (faster than `STEP_MS = 500`) | Held (all four cadence mutations failed their target assertions and exited 1) |
| 10. Red-check mutations: window close, re-entrancy, post-accel resume | Proxy rewrites `useNewItemsProbe.ts` so acceleration never ends, repeat trigger does not extend, and loop stops when acceleration closes | Held (all three mutations failed their exact target assertions and exited 1) |
| 11. Solo wall-clock runtime and `--fast` suite inclusion | Two solo runs of `node scripts/gate-probe-poll.mjs`, plus `gate-reader-suite.mjs --fast --list` | Held (8.6s and 10.0s solo; included in the 58-member `--fast` list) |
| 12. Invoking gate from outside repo root | `(cd / && node <repo>/scripts/gate-probe-poll.mjs)` | Held (all 10 assertions passed, exit 0) |
| 13. Scope boundaries and shortening notes | Code inspection of `git diff` against merge-base and comments in `gate-probe-poll.mjs` and `gate-reader-suite.mjs` | Cleared |
| 14. `gate-reader-timings.json` `totalMs` staleness | `git grep` of all callers of `gate-reader-timings.json` and `totalMs` | Cleared |

**Overall:** all five acceptance criteria of riverbed#67 hold under execution. Every assertion goes red on its corresponding broken build, hanging probes fail cleanly within 10s whether stalled on headers, response body, steady loop, or visibility trigger, the service worker remains active and controlling `/reader`, and the gate runs in under 10s solo. No proven breaks were found.

## Confirmed Issues

None. No attack broke the branch.

## Reviewed and Dismissed

- held: hanging probe with no response headers. Running `scripts/gate-probe-poll.mjs` through a proxy that never answers `/app-reader/probe` exited 1 in 16.8s with `FAIL: a probe got no answer within 10s, 0s into the page's clock` and closed the browser cleanly.
- held: hanging probe with a stalled response body after `200 OK` chunked headers. Playwright held `requestfinished` until body completion, so `inFlight` stayed 1 and the gate exited 1 in 16.3s with the 10s timeout message.
- held: hanging probe mid-run during the hidden steady window (probe #8). Exited 1 in 21.1s with `FAIL: a probe got no answer within 10s, 486s into the page's clock`.
- held: hanging probe fired synchronously by `window.__setHidden(false)` (`onVisible`, probe #10) and on the first accelerated probe after it (probe #11). Both exited 1 with the 10s timeout message at `728s` and `731.5s`.
- held: service worker activation and `inFlight` accounting. After `otpLogin`, `page.clock.install()`, `page.goto('/reader')`, and `pauseAt`, `navigator.serviceWorker.controller` was `http://localhost:3179/sw.js` (`activated`). An unload-triggered probe during the second navigation had `pageTime = -1`, failed with `net::ERR_ABORTED`, decremented `inFlight` back to 0, and was excluded by `since(t0)` for all `t0 >= 0`; every subsequent probe paired one `request` with one `requestfinished`.
- held: probe error responses (HTTP 500, abrupt TCP socket reset, and 302 redirect to `/login`). `requestfinished` and `requestfailed` kept `inFlight` balanced with no negative drift or hang, and `useNewItemsProbe`'s loop continued scheduling as designed.
- held: slow `/reader` load (4s delay before hydration/pauseAt) combined with 150ms probe latency, and separately chunked probe JSON streaming split across 100ms. All 10 assertions passed in both runs (52.5s and 30.2s).
- held: red-check mutations for liveness, visibility, hidden tab, and dev seam. A dead loop failed `the polling loop is live` (6 failures, exit 1); removing `onVisible` and delaying `onVisible` by 3000ms each failed only `a probe fires within ~2s of the page becoming visible` (exit 1); returning early when `document.visibilityState === 'hidden'` failed only `steady cadence HIDDEN` (0 requests, exit 1); removing `w.__riverbedAccelerateProbe` failed the seam assertion and exited 1 immediately.
- held: red-check mutations for steady and accelerated cadence bounds. `STEADY_MS = 300s` (1 request) and `STEADY_MS = 30s` (12 requests) both failed steady VISIBLE/HIDDEN and post-accel resume (exit 1); `ACCEL_MS = 10s` (10 requests) and `ACCEL_MS = 200ms` (180 requests, faster than `STEP_MS = 500`) both failed `accelerated cadence` (exit 1).
- held: red-check mutations for acceleration closing, re-entrancy extension, and post-acceleration resume. Keeping acceleration active forever failed `cadence returns to steady` (10 requests), `the extended window still ends` (15 requests), and `RESUMES the steady cadence` (53 requests); ignoring repeat triggers failed only `a repeat trigger EXTENDS the window` (0 requests); stopping the loop when acceleration closes failed only `RESUMES the steady cadence` (0 requests).
- held: warm wall-clock runtime and `--fast` membership. Two solo runs of `node scripts/gate-probe-poll.mjs` finished in 8.6s and 10.0s (well under 1 minute and under `FAST_BUDGET_MS = 30_000`), and `gate-reader-suite.mjs --fast --list` included `gate-probe-poll.mjs` in its 58 resolved members.
- held: invoking `scripts/gate-probe-poll.mjs` from `/` outside the repository root passed all 10 assertions (exit 0) because `scripts/lib/lane.mjs` resolves from `import.meta.url`.
- cleared: `scripts/gate-probe-poll.mjs:15-31` and `scripts/gate-reader-suite.mjs:81-89`, `git diff` touches no files under `src/` or `.github/`, `MIN` and `ACCEL_WINDOW` remain fixed constants with no env or CLI override, and both headers state what shortening remains forbidden and why moving the page clock avoids desynchronisation (including the in-flight overlap caveat).
- cleared: `scripts/gate-reader-timings.json:4`, `totalMs` still holds the prior full-suite sum (`3312303`), while `scripts/gate-reader-suite.mjs:249-251` reads only `timingsFile.gates` for `--fast` selection and `scripts/gate-reader-suite.mjs:414-431` overwrites `totalMs` on the next complete full-suite run; nothing consumes the stale `totalMs` field.

## Verdict

**No proven break.** Ready to merge.
