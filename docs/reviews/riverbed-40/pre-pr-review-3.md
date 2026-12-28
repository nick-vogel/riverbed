# Pre-PR review: riverbed#40 Run the gates that nothing runs (adversarial)

**Branch:** `riverbed-40-unrun-gates` vs `origin/main` (merge-base `24f0dd5f74bac9ff29166216798431f9ed74015e`)
**Reviewed at:** HEAD `e8d1b9e4406ff4dc25909f9e68830ddbfb3ee6b7` (riverbed#40 pre-PR review 2), no uncommitted changes, 31 files total, +1101 / −349
**Reviewed against:** issue nick-vogel/riverbed#40, `CLAUDE.md`, `.claude/rules/no-test-database.md`. Prior review docs were not read for findings.
**Date:** 2026-12-28
**Reviewer:** Opus 5.6 (`claude-opus-5-6`; effort level not visible to the session), adversarial pass

## What was verified and how

All server runs used this lane's own server, Mailpit and database, with analytics pointed at `http://127.0.0.1:9/api`.

| Check | Method | Result |
| --- | --- | --- |
| Setup: unit tests on HEAD | `node node_modules/vitest/vitest.mjs run` | 126 files, 1728 tests, pass |
| Setup: lint | `eslint scripts video` | pass |
| Setup: CI state | `gh pr checks 41` | green, but on `66d3e47`, the last pushed commit. The nine commits after it have not run in CI |
| Attack 1: a timing assertion in the required check | `gate-probe.mjs` 12 times directly, then through a proxy that adds an equal delay to every request | **Broke** (1 red of 12 direct runs; 2 red of 2 at +60 ms; 0 red of 2 at +0 ms) |
| Attack 2: a gate that is only mentioned gets a home | `gatesRunBy` on a trailing comment and on a step name | **Broke** |
| Attack 3: request suite twice on one database | `gate-request-suite.mjs` run twice in a row | Held, apart from the attack 1 red in run 2 |
| Attack 4: a CI gate reads a live site or posts analytics | Every outside host the server looked up or connected to, logged over both suite runs | Held |
| Attack 5: `GATE_ONLY` that matches nothing | Typo, another suite's gate, a path, a space and a runner's name, on the four suites | Held |
| Attack 6: shards drop or repeat a gate | Union of the three shards, an empty shard, a malformed flag | Held |
| Attack 7: Remotion leaks into the bundle unseen | Production build of a scratch copy that imports `remotion` in `MarketingLayout.tsx`, then the CI scan | Held |
| Attack 8: palette drift passes the unit test | Changed token, unknown token, extra key, brace in a comment | Held |
| Attack 9: the site suite does not run from one command | `gate-site-suite.mjs` | Held |
| Attack 10: the limits gate starves the next sign-in | `gate-c-limits.mjs`, then `gate-a-methods.mjs` | Held |
| Attack 11: an interrupted gate poisons the next run | SIGINT at 6 seconds in the three converted gates, then each gate again | Held |
| Attack 12: CI time not reported | `gh run view 52353888634` against the PR body | Held |

**Overall:** The suites, the shards, the `GATE_ONLY` refusal, the bundle scan, the palette test and the loopback feeds do what the issue asks. One gate that this branch moves into the required CI check compares wall-clock times in a way that a slower machine turns red with no change to the app. Fix that before the merge. The second break is a small hole in the "every gate has a home" rule.

## Confirmed Issues

### 1. `gate-probe.mjs` turns the required CI check red when every request is equally slower — MEDIUM

- **Location:** `scripts/gate-probe.mjs:567-570`, brought into CI by `scripts/lib/gate-suites.mjs:42` and the `request` job in `.github/workflows/ci.yml`
- **Attribution:** pre-existing, exposed. The assertion is on the base (`git show 24f0dd5f:scripts/gate-probe.mjs` holds `probeMs < summaryMs / 2`, from `ef9dede` "Riverbed, the first public commit"), where nothing ran it. `0002466` "Add suites for the gates that nothing ran" put it in the request suite, and `66d3e47` "Run the request gates and the bundle scan in CI" made that suite part of `checks`.
- **Real-world trigger:** a pull request whose `request (2)` runner is slow or busy. It happened here with no injected delay: in the second suite run on a loaded Mac, the probe took 72.4 ms against a limit of 70.3 ms. That was 1 red in 12 direct runs. The one CI run so far measured 38.1 ms against a limit of 66.4 ms, so by arithmetic about 57 ms more on every request would turn it red. One CI sample says nothing about how often that will happen. `release.yml` also refuses to build a commit whose `checks` did not succeed.

**Evidence**

```js
const probeMs = await timeOf(() => probe(costCursor, costToken))
const summaryMs = await timeOf(() => listRead(costToken))
assert(
  probeMs < summaryMs / 2,
```

**Failure mode:** both numbers include the same fixed cost for the connection, authentication and the server's own overhead. When that cost grows by `d`, the left side grows by `d` and the right side by `d / 2`, so the assertion fails with no change in the probe or the summary. Executed through a proxy that delays every request equally:

| Added delay | Probe | Half the summary | Exit |
| --- | --- | --- | --- |
| 0 ms | 28.3 ms | 36.1 ms | 0 |
| 60 ms | 92.4 ms | 69.5 ms | 1 |
| 60 ms | 87.9 ms | 63.8 ms | 1 |
| 0 ms | 17.4 ms | 30.5 ms | 0 |

**Recommended fix:** measure the fixed cost and take it off both sides. A probe with no cursor passes authentication and is then refused with a 400 before any query (`src/app/app-reader.probe.ts`), so it costs one bare authenticated request.

```diff
   const summaryMs = await timeOf(() => listRead(costToken))
+  const floorMs = await timeOf(() => app('/app-reader/probe', costToken))
@@
   assert(
-    probeMs < summaryMs / 2,
-    `and cheaper by a real margin, not a hair (probe ${probeMs.toFixed(1)}ms vs half the summary's ${(summaryMs / 2).toFixed(1)}ms)`,
+    probeMs - floorMs < (summaryMs - floorMs) / 2,
+    `and cheaper by a real margin, not a hair (above a ${floorMs.toFixed(1)}ms bare request: probe ${(probeMs - floorMs).toFixed(1)}ms vs half the summary's ${((summaryMs - floorMs) / 2).toFixed(1)}ms)`,
   )
```

This diff was run on a scratch copy of the gate against the same server. It passed at 0, 60, 0, 60, 120 and 0 ms of added delay, with the probe between 8.3 and 15.3 ms above the floor against limits between 23.2 and 30.9 ms.

**Remediation brief**

- **Design intent:** the probe replaces a full unread summary read in a poll that every open tab makes, so it must stay a small bounded question. The assertion exists to catch a probe that got several times more expensive, which the plain `probe < summary` check would miss. It should answer that question about the queries, not about the machine.
- **Full surface:** `scripts/gate-probe.mjs:557-570` only. No other request gate compares two timings. `gate-kick-refresh.mjs` has a fixed 200 ms limit and measured 20 and 22 ms here and 49 ms in CI.
- **Must preserve:** the `probeMs < summaryMs` assertion at line 566, the two fixture assertions above it (`costItemIds.length` and `readRows`), and the `cost @ reference fixture` line. The new limit is looser than the old one by half the floor (about 5 ms here), which is intended. If a stall hits three of the five probe samples and nothing else, the gate can still go red. The median covers a shorter stall. If the bare request ever stops answering 400, the existing "a probe with no cursor is refused (400)" assertion in the same gate goes red.
- **Do not touch:** `gate-probe-index.mjs`, which is on the manual list for a different flake.
- **Proof:** start this lane's Mailpit and server, then run `DELAY_MS=60 PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-40/repro/probe-margin-latency.mjs`. It exits 1 now and must exit 0 after the fix. `DELAY_MS=0` is the control and exits 0 both ways.

### 2. A gate that `ci.yml` only mentions counts as a gate that CI runs — LOW

- **Location:** `scripts/lib/gate-suites.mjs:106-110`
- **Attribution:** introduced, by `0002466` "Add suites for the gates that nothing ran".
- **Real-world trigger:** none known. All nine matches in `ci.yml` today are real steps. It needs someone to replace a step and leave the old command in a comment on the same line, or in a step name. LOW because no current file does this.

**Evidence**

```js
/** The gates a workflow file runs. A gate named in a comment is not one it runs. */
export const gatesRunBy = (workflow) =>
  workflow
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .flatMap((line) => [...line.matchAll(/\bnode scripts\/(gate-[a-z0-9-]+\.mjs)/g)].map((m) => m[1]))
```

**Failure mode:** `run: echo ok # was: node scripts/gate-x.mjs` returns `["gate-x.mjs"]`, and so does `- name: Stand-in for node scripts/gate-x.mjs`. The homeless-gate test then passes for a gate that nothing runs, which is the state the issue set out to make impossible.

**Recommended fix:** count a command only where it starts the line or the `run:` value.

```diff
 export const gatesRunBy = (workflow) =>
   workflow
     .split('\n')
-    .filter((line) => !line.trim().startsWith('#'))
-    .flatMap((line) => [...line.matchAll(/\bnode scripts\/(gate-[a-z0-9-]+\.mjs)/g)].map((m) => m[1]))
+    .flatMap((line) => /^\s*(?:- )?(?:run: )?node scripts\/(gate-[a-z0-9-]+\.mjs)/.exec(line)?.[1] ?? [])
```

Run against today's `ci.yml`, this returns the same nine gates as the current code.

**Remediation brief**

- **Design intent:** `gatesRunBy` is the CI half of the rule that every gate has a home: a suite, a CI step or the manual list. A false "CI runs it" makes a gate silent again.
- **Full surface:** `scripts/lib/gate-suites.mjs:106-110`, and its two uses in `scripts/lib/gate-suites.test.mjs` (`ciGates` and the comment test at line 59). Add the trailing comment and the step name to that test.
- **Must preserve:** whole-line comments still count for nothing (the anchor covers this, so the dropped `filter` is intended), and flags after the file name are still allowed. Dropped on purpose: a second gate chained on one line with `&&` is no longer counted. No step does that, and the failure would be a loud "nothing runs it".
- **Do not touch:** the hard-coded home for `gate-content.mjs` in the test. `gate-content-restore.mjs` runs it.
- **Proof:** `node docs/reviews/riverbed-40/repro/gate-home-trailing-comment.mjs` exits 1 now and must exit 0 after the fix.

## Reviewed and Dismissed

- held: the request suite run twice on one database. All 15 gates passed in run 1. In run 2, 14 passed and `gate-probe` failed as break 1. No other gate depended on a fresh database.
- held: no CI gate reads a live site or posts analytics. Over two suite runs the server asked for loopback, `.invalid`, `.test` and `.example` names, plus `telemetry.payloadcms.com` once, which is Payload's own start-up telemetry and not a gate's request. The request suite opens no browser, so the browser-only OpenPanel client never starts.
- held: `GATE_ONLY`. A typo exits 1 with the reason in the reader, demo, request and site suites. Another suite's gate is named as such, and a path, a space or a runner's own name also exits 1.
- held: shards. The three lists hold each of the 15 gates exactly once, an empty shard exits 1, and `--shard 1/3` exits 1 with the right form. The reader and demo suites still resolve 75 and 16 members.
- held: the bundle scan. A production build with `remotion` imported from `MarketingLayout.tsx` made `gate-video-shared-fixture.mjs` exit 1 and name both the client chunk and the server chunk.
- held: the palette test. A changed dark token, an unknown token name and an extra palette key each went red. A comment with braces inside the token block also goes red, which fails closed, and the stylesheet has none.
- held: `gate-site-suite.mjs` ran its four gates from one command, 4 of 4 passed.
- held: sign-in after the limits gate. `gate-c-limits.mjs` spent the magic-link allowance (five 200s, then 429s) and `gate-a-methods.mjs` passed straight after it. `gate-b-flag.mjs open` passed too.
- held: interrupted gates. SIGINT leaves the run's rows behind, because `onExitCleanupFixtures` covers throws and not signals and says so. `gate-poll`, `gate-opml` and `gate-kick-refresh` each passed on the database those leftovers were in.
- held: CI time. The PR body reports the slowest job going from 48 to 79 seconds, one run each, and run 52353888634 shows `request (1)` at 79 seconds.
- cleared: `scripts/lib/gate-suites.mjs`, `runMembers`: a member killed by a signal has a `null` status, which is not 0, so it counts as a failure.
- cleared: `.github/workflows/ci.yml`, the `checks` job: `request` is in `needs` and every result must be `success`, so one red shard blocks the merge.

## Verdict

Two proven breaks: one MEDIUM and one LOW.

- **Merge blocker:** 1 (MEDIUM), the timing comparison in `gate-probe.mjs`.
- **Follow-up:** 2 (LOW), the mention that counts as a run.

## Remediation: 2026-12-28

Scope: findings 1 and 2, one commit each.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `d1fbbcb` | red to green: `DELAY_MS=60` with `repro/probe-margin-latency.mjs` exited 1, now 0. The 0 ms control exits 0 both ways | 0 | proved by execution |
| 2 (LOW) | `5a7efc1` | red to green: `repro/gate-home-trailing-comment.mjs` exited 1, now 0. Two of the three unit cases in `gate-suites.test.mjs` were red before. `ci.yml` gives the same nine gates | 0 | proved by execution |

Finding 1, the deliberate breaks in `app-reader.probe.ts`, one run each, all restored:

| Break | Added delay | Probe above the bare request | Limit | Margin check |
| --- | --- | --- | --- | --- |
| summary read as well as its own queries | 0 ms | 64.1 ms | 26.6 ms | red |
| summary read as well as its own queries | 60 ms | 70.2 ms | 29.7 ms | red |
| summary read in place of its own queries | 0 ms | 46.3 ms | 24.1 ms | red |
| summary read in place of its own queries | 60 ms | 55.0 ms | 31.4 ms | red |
| its own queries four times | 0 ms | 21.9 ms | 22.9 ms | green |
| its own queries four times | 60 ms | 29.4 ms | 27.2 ms | red |

So the check catches a probe that does the summary's work, and a probe that costs four times as much sits right at the limit. In place of its own queries, the plain `probe < summary` check stayed green and only the margin check failed.

After the fixes: `pnpm typecheck`, `pnpm lint` and `pnpm test` (126 files, 1730 tests) passed. `gate-probe` passed five direct live runs, with the probe 6.6 to 8.7 ms above the bare request against limits of 22.0 to 25.4 ms. The request suite passed 15 of 15 in one run.

## Approach decisions

- A gate that compares two request times takes the time of a bare authenticated request off both sides first, so a slower machine moves neither.
- `gatesRunBy` counts a command only where it starts the line or the `run:` value.
