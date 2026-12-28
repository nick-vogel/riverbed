# Pre-PR review: riverbed#40 Run the gates that nothing runs

**Branch:** `riverbed-40-unrun-gates` vs `origin/main` (merge-base `24f0dd5f74bac9ff29166216798431f9ed74015e`, `Merge pull request #36 from nick-vogel/riverbed-34-gate-checks-1`)
**Reviewed at:** HEAD `66d3e4726627424572a3a00e820ddb93629064db` (`riverbed#40 Run the request gates and the bundle scan in CI`) + 0 files with uncommitted changes, 0 untracked files, 24 files total, +666 / −329
**Reviewed against:** `nick-vogel/riverbed#40`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, the global rules, and the body of PR #41, which is already open at this HEAD. No plan or prior review doc exists for this issue.
**Date:** 2026-12-28
**Reviewer:** 2 code-review agents + verify pass (Claude Opus 5.6), run with `--fresh`

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Types | `pnpm exec tsc --noEmit` | no findings |
| Lint | `pnpm lint` | no findings |
| Unit suite | `pnpm exec vitest run` | 125 files, 1725 tests passed |
| CI at this HEAD | Read the jobs and log of run 52353888634 | all jobs passed, the three `request` shards ran 5 of 5 gates each |
| Every gate has a home | The new test against the base tree, in a scratch copy | red there, naming the unlisted gates |
| Suite membership | One agent recomputed the reader rule on both sides, and read the demo list | reader 75 and 75, demo 16 |
| `GATE_ONLY` and `--shard` | Ran the runners with `--list`. For the demo runner, in a scratch copy with only its lane proof stubbed | findings 3 and 4 |
| Shard cover | Ran `pickShard` over `REQUEST_GATES` | 15 of 15 with today's matrix, fewer when the two numbers differ (finding 2) |
| Magic-link allowance | `repro/magic-link-allowance.mjs`, the installed Better Auth with the rule from `src/lib/auth.ts` | finding 1 |
| Palette test | Changed one dark colour in a scratch copy | red, naming `ember` |
| No live site in the request suite | Searched each member for URLs | loopback and reserved names only. `riverbedfeed.com` in `gate-canonical.mjs` is compared as text |
| OPML gate without a redirect | Changed `addFeedForUser` in a scratch copy to store the redirect target as `url` | `src/lib/feedActionsSubreddit.test.ts` goes red, so the rule is still covered |
| YAML anchors | One agent parsed the workflow, and CI ran it | `request` gets the env and five steps of `app` |
| Merge with `origin/main` | `git merge-tree`, 28 commits ahead of the merge-base | clean, no new gate file without a home |
| Bundle scan | CI log, `build` job | ran after the build and passed |
| `gate:request`, `gate:reader`, `gate:demo` and `gate:site`, live on a lane | **Not run.** They need a dev server, and this review starts no infrastructure | `gate:request` is covered by CI. `gate:site` 4 of 4 is taken from the PR, not confirmed here |
| Outside hosts the server contacts | **Not run** | the PR reports one, Payload's own telemetry |

**Overall:** The branch does what the issue asks, and CI shows the new job working. One problem should be fixed before the merge: running the request suite on a lane makes the reader suite fail if it runs within the next hour. The other findings are small and sit in the runners and their comments. No app code changed.

## Approach decisions

- **A gate that signs in clears the sign-in counters first, for itself.** The precedent is the block in `scripts/gate-article.mjs:60-66`, also used by `gate-poll.mjs` and `gate-opml.mjs`. A gate does not clean up its counters for the next one.
- **`GATE_ONLY` is checked against the whole suite, then narrowed.** The precedent is `gate-reader-suite.mjs`, which picks from all members first and applies `--fast` after, with its own message for an empty result.
- **Fixture feeds come from `scripts/lib/feed-fixture.mjs` on a free port, under a path that carries the run's stamp.**
- **A gate that must see a state before a job finishes serves that job's feed late,** with `{ body, delayMs }` in `feed-fixture.mjs`. The check itself keeps its limit.
- **The shard count comes from `strategy.job-total`,** so the matrix list is the only place it is written.

## Confirmed Issues

### 1. Running the request suite makes the reader suite fail for the next hour — MEDIUM

- **Location:** `scripts/lib/gate-suites.mjs:43` (`gate-c-limits.mjs` as a suite member) and `scripts/gate-a-methods.mjs:41`
- **Attribution:** pre-existing, exposed. `gate-a-methods.mjs` never cleared the counters, and `gate-c-limits.mjs` always left them spent. At the base no script ran `gate-c-limits.mjs`: `git grep gate-c-limits 24f0dd5 -- package.json .github scripts/gate-reader-suite.mjs scripts/gate-demo-suite.mjs` finds nothing. This branch puts it at the end of `pnpm gate:request`.
- **Real-world trigger:** on one lane, `pnpm gate:request` and then `pnpm gate:reader` within the hour. Both are routine before a merge. CI is not affected, because each shard has its own database.

**Evidence**

```js
 * `--shard=i/3` deals them out evenly. `gate-c-limits` is last because it spends the
 * hour's magic-link allowance for this machine.
```

**Failure mode** — `gate-c-limits.mjs` sends seven magic links and leaves the counter at its limit of five an hour. In development every local caller shares one counter. `gate-a-methods.mjs` is the first member of the reader suite, asks for a magic link and gets a 429, so no mail arrives and it fails. The suite's retry fails too and prints `CONFIRMED: ... this is a regression, not a flake`. The purge at the start does not help, because `rateLimit` is not one of the collections it empties. Signing in by magic link by hand on that lane is refused for the same hour. A code by email still works.

The repro replays both gates' requests: `200,200,200,200,200,429,429`, then `429, mail delivered: false`. With the counters cleared in between, the last one is `200, mail delivered: true`.

`gate-b-flag.mjs`, which is run by hand, has the same gap with a worse result. Its closed-mode check wants no mail for an unknown address, and a 429 also sends no mail, so the check passes without testing anything.

**Recommended fix**

In `scripts/gate-a-methods.mjs`:

```diff
 import { chromium } from 'playwright'
-import { requireLane } from './lib/lane.mjs'
+import { MongoClient } from 'mongodb'
+import { mongoUrl, requireLane } from './lib/lane.mjs'
```

```diff
+{
+  const pre = new MongoClient(mongoUrl())
+  await pre.connect()
+  await pre.db().collection('rateLimit').deleteMany({})
+  await pre.db().collection('authOtpCounters').deleteMany({})
+  await pre.close()
+}
+
 const browser = await chromium.launch({ headless: true })
```

In `scripts/gate-b-flag.mjs`, the same two imports and the same block, placed before `const meta = await fetch(...)`.

**Remediation brief**
- **Design intent:** Better Auth keeps its limits in the `rateLimit` collection, and the app keeps the per-address code limit in `authOtpCounters`. They must survive a server restart, which is what `gate-c-limits.mjs` proves. Gates share these counters on a lane, so each gate that signs in empties them before it starts.
- **Full surface:** `scripts/gate-a-methods.mjs` and `scripts/gate-b-flag.mjs`. A search of `scripts/gate-*.mjs` for magic-link sends finds four files. The other two, `gate-c-limits.mjs` and `gate-registration-closed.mjs`, already clear.
- **Must preserve:** `gate-c-limits.mjs` leaves its counters spent on purpose, for the by-hand `verify-persist` run after a restart. Do not clear them at its end. Clearing in `gate-a-methods.mjs` costs that run nothing new: later reader members such as `gate-a11y.mjs` already clear them. If Mongo cannot be reached the block throws and the gate fails, which is right, and it runs before the browser opens so nothing is left running.
- **Do not touch:** the order of `REQUEST_GATES`. `gate-c-limits.mjs` stays last.
- **Proof:** with this lane's dev server and Mailpit up, `GATE_ONLY=gate-c-limits pnpm gate:request` and then `pnpm gate gate-a-methods`. The second fails today at `magic-link mail received with URL` and must pass after. `node docs/reviews/riverbed-40/repro/magic-link-allowance.mjs` shows the cause with no server, and `--cleared` shows the fix. That script does not read the gates, so its result does not change when they are fixed.

### 2. Changing the number of CI runners can silently skip gates — LOW

- **Location:** `.github/workflows/ci.yml`, the `request` job: `shard: [1, 2, 3]` and `--shard=${{ matrix.shard }}/3`
- **Attribution:** introduced, commit `66d3e47` (`riverbed#40 Run the request gates and the bundle scan in CI`)
- **Real-world trigger:** none today, since 15 of 15 run. It happens when someone changes one of the two numbers and not the other, for example to shorten the run. LOW because it needs that future edit.

**Failure mode** — with three runners and a divisor of 4, 12 of 15 gates run. With two runners and a divisor of 3, 10 of 15 run. Every runner prints PASS, and `gate-suites.test.mjs` stays green because it only checks that CI names the suite. That is the silence this issue set out to end.

**Recommended fix**

```diff
-        run: node scripts/gate-request-suite.mjs --shard=${{ matrix.shard }}/3
+        run: node scripts/gate-request-suite.mjs --shard=${{ matrix.shard }}/${{ strategy.job-total }}
```

**Remediation brief**
- **Design intent:** each runner takes every n-th gate, so the divisor must equal the number of runners. GitHub's contexts reference documents `strategy.job-total` as that number, counted from one and not zero.
- **Full surface:** that one line. The comment above the job says "three runners each take a third", which stays true with three.
- **Must preserve:** the shard list starts at 1 with no gaps. A gap makes `pickShard` refuse the flag, so it fails loudly.
- **Do not touch:** `pickShard` in `scripts/lib/gate-suites.mjs`.
- **Proof:** in the next CI run, the three `Request-only gates` steps show `--shard=1/3`, `2/3` and `3/3`, and each ends `gate:request: PASS: 5 of 5`.

### 3. The demo suite's `--list` accepts a `GATE_ONLY` typo — LOW

- **Location:** `scripts/gate-demo-suite.mjs:85-88`
- **Attribution:** introduced, commit `0002466` (`riverbed#40 Add suites for the gates that nothing ran`). The base demo suite ignored `GATE_ONLY` everywhere. The branch made it work for a run and left `--list` behind.
- **Real-world trigger:** checking a `GATE_ONLY` value with `--list` before a run. A real run with the same typo fails correctly.

**Evidence**

```js
for (const m of members) console.log(`  ${m}`)
console.log('')

if (process.argv.includes('--list')) process.exit(0)
```

**Failure mode** — `GATE_ONLY=typo` with `--list` prints all 16 members and exits 0, where the other suites refuse. A valid value also lists all 16. The `--list` handling in `runMembers` is never reached.

**Recommended fix**

```diff
 console.log(`gate:demo — ${members.length} member(s) (floor ${MEMBER_FLOOR})`)
-for (const m of members) console.log(`  ${m}`)
-console.log('')
-
-if (process.argv.includes('--list')) process.exit(0)
 
 if (members.length < MEMBER_FLOOR) {
```

**Remediation brief**
- **Design intent:** `runMembers` owns selection, `--list`, the loop and the exit code. A suite file keeps only what is its own, here the lane proof and the member floor.
- **Full surface:** `scripts/gate-demo-suite.mjs:85-88`. Add `GATE_ONLY` and `--list` to that file's header, as the other two suites do.
- **Must preserve:** the floor check stays before `runMembers`. Two behaviours are dropped on purpose: a run no longer prints its member list first, and `--list` below the floor now fails.
- **Do not touch:** `demoMembers`. Its 16 members match the base.
- **Proof:** with this lane's dev server up, `GATE_ONLY=typo pnpm gate:demo --list`. It exits 0 today and must exit 1 with `matches no gate in scripts/`. Checked in a scratch copy with the lane proof stubbed.

### 4. `GATE_ONLY` with `--shard` gives a false reason — LOW

- **Location:** `scripts/lib/gate-suites.mjs:149`
- **Attribution:** introduced, commit `0002466`
- **Real-world trigger:** rerunning one gate with the shard flag copied from CI. It fails either way, so only the message misleads.

**Failure mode** — `GATE_ONLY=gate-seo node scripts/gate-request-suite.mjs --list --shard=1/3` prints `It does match gate-seo.mjs, which this suite does not run.` The suite does run it, in shard 2.

**Recommended fix**

```diff
-    selected = pickOnly({ command, members: pickShard({ members, argv }), only })
+    const inShard = pickShard({ members, argv })
+    selected = pickOnly({ command, members, only }).filter((f) => inShard.includes(f))
```

**Remediation brief**
- **Design intent:** `pickOnly` explains a name against the suite's full list, so it must see the full list. An empty result after that means the gate is in another shard.
- **Full surface:** that line, and the `selected.length === 0` message below it, which now also covers this case. Name the cause there: `GATE_ONLY names no gate in this shard`.
- **Must preserve:** the order inside a shard, a refusal for a bad `--shard`, a refusal for a typo, and exit 1 on an empty set. `scripts/lib/gate-suites.test.mjs` covers these, and its 17 tests pass with this change.
- **Do not touch:** `pickShard` and `pickOnly` themselves.
- **Proof:** the command above must stop saying the suite does not run the gate, and still exit 1. With `--shard=2/3` it must list `gate-seo.mjs`. Add a test that drives `runMembers` with both options. Its `run` helper passes fixed `argv` and `only`, so it needs both as parameters.

### 5. Comment hygiene — LOW (aggregated)

- `scripts/gate-cold-arrival.mjs:53` — "See the header for why a local fixture is not an option." → "A live feed, on purpose. The header says why, and that a loopback fixture is now possible." The header says the opposite of the current line, and this branch rewrote it.
- `scripts/gate-poll.mjs:248-251` — "those are reused across the other phase-3 gates, which leave their own readers subscribed forever" → "A dedicated fixture, not one of the three reference feeds: later runs still need A subscribed to those." The reference feeds now belong to one run.
- `scripts/gate-analytics-inlined.mjs:4-9` — "THIS IS THE ONE GATE IN THIS REPO THAT RUNS IN CI ... Every other `gate-*.mjs` here is a Playwright gate" and "the `checks` job already performs" the build → say it runs in the `build` job after `pnpm build`, and drop the claim about the other gates. It was already false at the base, and it is one of the CI comments this issue is about.
- `.github/workflows/ci.yml`, the comment in "Boot dev server" — "CI's Mongo is ephemeral and never seeded" → "CI's Mongo is ephemeral and not seeded yet". The `request` job shares this step and seeds later.
- `docs/lanes/outbox.md:187-189` — "`pnpm lint` no longer exists" and "No `gate-*.mjs` runs in CI" → mark the paragraph as a dated record, or remove both claims.

## Needs Further Investigation

### A. Two timing checks now run on shared CI machines — more runs would settle it

`gate-kick-refresh.mjs` wants a reply in under 200 ms, and wants to see the outcome still `pending` right after it. The feed now answers from loopback instead of a live site, which leaves less time for the second check. The one CI run read here measured 49 ms and saw `pending`. That is one sample. If either check fails in later CI runs without a cause in the app, give the fixture a delayed route and use it for `shared.xml`.

## Reviewed and Dismissed

- The OPML gate no longer imports a feed that redirects (HubSpot answers 301) — a unit test already goes red when the redirect target is stored as the feed's `url`.
- The poll gate's fixtures carry no RSS `<guid>`, so its duplicate check goes through the link — `feedFetcher.test.ts` covers which field is used, and the stored hash and unique index are the same for both.
- The fixture sends no `Last-Modified` — `feedFetcher.test.ts` covers that header, and the gate still proves a 304 through the ETag.
- Nothing enforces "no live site" in the request suite — the issue asks that none does, and none does. `CLAUDE.md` now states the rule.
- `gatesRunBy` would count a gate named in an `echo` or a step with `if: false` — neither exists in `ci.yml`.
- `ALLOW_LOOPBACK_FETCH` and `CRON_SECRET` also reach the `app` job — no gate there checks that loopback is refused.
- Payload's telemetry from the CI server — it comes from the server start, which `app` already did, and the PR declares it. It is not the app's analytics.
- CI takes longer, 48 to 79 seconds for the slowest job — the issue allows it when the PR says by how much, and it does. The job times match the two runs it compares.
- `gate-video-shared-fixture.mjs` no longer builds — intended, and its header says so.
- The palette test replaces a longer gate — it compares whole objects, so a missing or extra key fails in either direction.

## Minor / nits

- `atomFeed` takes a `count` that no caller passes.
- `gate:request` and `gate:site` check the server before they check `GATE_ONLY`, so with no server a typo is reported as a missing server.
- `runMembers` prints only FAIL when a gate is killed. The signal would help.
- `gate-content.mjs` is marked as run by a fixed line in the test. Tie it to `gate-content-restore.mjs` being a CI step.
- `gate-post-limit.mjs` and `gate-refresh.mjs` each still have their own fixture server. They could move to `feed-fixture.mjs` later.
- Follow-up in the app, already at the base: the parser gives an Atom entry's `<id>` as `id`, and `fetchFeed` reads only `guid`, so Atom entries are matched by link. Two entries with one link would count as one story. Seen in the parser's output, not tried in the app.

## Test quality

Tests added: 19, of which 17 in `gate-suites.test.mjs` and 2 in `palette.test.ts`. Against the base tree, with the new module copied in, 4 fail as they should. Another 13 test functions the base does not have, so they pass once the module is there. The 2 palette tests pass at the base because they carry over an existing gate, and one goes red on a changed colour. Tautology shapes found: 0. Removal tests: 0. Worth adding: the test named in finding 4.

## Before opening the PR

- **CI readiness:** PR #41 is already open and green at this HEAD. Types, lint and the unit suite also pass here. The branch merges cleanly with `origin/main`.
- **Commit hygiene:** one commit per finding. Commit this doc and its `repro/` script.
- **Likely reviewer asks:** why `gate-c-limits.mjs` is in a suite that people run by hand (finding 1).

## Verdict

**Not ready to merge until finding 1 is fixed.** It is a small change to two gate scripts. Findings 2 to 5 are LOW and do not block. They are each a few lines, so fixing them in the same pass is cheaper than a follow-up.

## Remediation: 2026-12-28

Scope: findings 1 to 5 and item A. The minor notes were left out on purpose.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `b786385` | red to green: `gate-c-limits` through the request suite, then `gate-a-methods`. `gate-b-flag closed` after the same: its magic-link send answered 429 before and 200 after, with no mail either way | 0 | proved by execution |
| 2 (LOW) | `ca5da32` | `pickShard` over `REQUEST_GATES`: 12 of 15 with 3 runners and a divisor of 4, 15 of 15 when the two match. GitHub's contexts reference gives `strategy.job-total` as the number of jobs in the matrix, not zero-based | 0 | open until the next CI run shows 1/3, 2/3 and 3/3 |
| 3 (LOW) | `cfd42c4` | red to green: `GATE_ONLY=typo node scripts/gate-demo-suite.mjs --list` exited 0, now 1 | 2, the header lines the brief asks for | proved by execution |
| 4 (LOW) | `1dba4e7` | red to green: `scripts/lib/gate-suites.test.mjs`, the test for a gate in another shard | 0 | proved by execution |
| 5 (LOW) | `9625b2f` | each text read against the code it describes | text corrections only | not needed |
| A | `b8405ae` | red to green: a scratch copy of the gate that waits 2.1 s before the kick and 300 ms before the read, 2 of 2 red without the delay and 2 of 2 green with it. Unit test in `scripts/lib/feed-fixture.test.mjs` | 3, the reason for the delay | proved by execution |

Item A, what was measured: with no delay, `pending` lasted 1439 to 1672 ms in 3 local runs, because the app spaces requests to one host by 2 seconds and the gate has just added a feed there. The check fails only when that spacing runs out before the kick. With the one-second delay it lasted 1078 to 2569 ms in 3 runs.

After the last fix: `pnpm typecheck`, `pnpm lint` and `pnpm test` (126 files, 1728 tests) passed. Live on this lane, `gate-c-limits` then `gate-a-methods` passed, the request suite passed 15 of 15, and `gate-kick-refresh` passed three more times. `--list` exits 0 for all four suites: 75 reader, 16 demo, 15 request and 4 site members. The reader suite needs `BASE_URL`, `MAILPIT_URL` and `MONGODB_URL` named even for `--list`.
