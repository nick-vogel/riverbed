# Pre-PR review: riverbed#73 measure gate-probe's margin in database reads

**Branch:** `riverbed-73-probe-speed-check` vs `origin/main` (merge-base `17617388fc18510ef3ec60365527c705f5dc8b96`, `Merge pull request #72 from nick-vogel/riverbed-68-dot-gate-clock`)
**Reviewed at:** HEAD `a2b114dd84138cb5737d28013d50d77619663cc0` (`riverbed#73 gate-probe: measure the margin in database reads, not in time`), no uncommitted changes and no untracked files, 1 file total, +35 / −15
**Reviewed against:** issue `nick-vogel/riverbed#73`, the text of pull request #76, `CLAUDE.md`. No plan or spec names this issue.
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6, 1 code-review agent + verify pass

## What was verified and how

Live checks ran on this lane's own server, Mailpit and database. The machine was a busy Mac (load average 60 to 300 where it was read), so times below are only compared inside one run. "The fixture" is the gate's own: 30 feeds, 1,500 items, 500 read.

| Check | Method | Result |
| --- | --- | --- |
| Branch gate, app unchanged | `node scripts/gate-probe.mjs`, once on an empty lane database | Pass. Probe 0 reads, summary 7,031 |
| Same check in this branch's CI run | Log of run 52552597750, `request (2)` | Pass. Probe **0** reads, summary 7,031 |
| Is the count stable, and is the last profile entry ever missing | 40 profiled probes and 10 profiled summary reads, one fixture | Held. 9 operations and 0 reads in all 40; 12 operations and 7,031 reads in all 10 |
| Does the profile fill up | `collStats` on `system.profile` after a summary read | Held. About 97 KB of 1 MB |
| Do background jobs write to the profile | 20 s with the profiler on, no request, straight after `gate-opml` (a gate that runs before this one in the same CI shard) | Held. 0 operations |
| Another client during the window | One summary read beside one profiled probe | The probe is charged 7,031 reads. It fails, it does not pass (see Dismissed) |
| Profiler records nothing for either request | Scratch copy of the gate with the profiler never turned on | Held. Fails: `0 < 0` is false |
| Profiler records nothing for the probe only | Profiled a refused probe (401, and 400) | **Broke.** 0 reads, which passes (finding 1) |
| Profiler left on by an earlier run | Level set to 2, then the real gate | **Broke.** Aborts with a misleading message, on every run (finding 3) |
| Other gates' rows, fresh query plan | 0 to 5,000 unrelated items newer than the cursor, plan cache cleared at each of 9 sizes | Held. At most 40 reads |
| Other gates' rows, plan kept from an earlier run | Real gate at 20 such items, then at 180 | **Broke.** 368 reads against a limit of 351, app unchanged (finding 2) |
| Missing `{feed, createdAt}` index | Index dropped on the lane, then restored | 3,001 reads with 5,000 unrelated items (fails), 0 with none (passes). See Dismissed |
| Probe loads the 500 read states | App changed on the lane, 6 rounds and the whole gate | Held. The read margin failed 6 of 6, and the whole gate failed |
| Probe runs one query per feed | App changed on the lane, 6 rounds and the whole gate, on `items` and on `feeds` | **Broke.** The whole gate passed both times (finding 1) |
| Probe reads all 1,500 items through a `$lookup` | App changed on the lane, 6 rounds and the whole gate | **Broke.** The whole gate passed (finding 1) |
| Figures in the pull request, CI part | Logs of the measurement runs 52549250281 and 52550378423 | Counts match: old 0 of 24, 1 of 24, 6 of 72; new 0 of 24, 0 of 24, 0 of 72; 90 earlier runs; all 210 at 8 and 7,031 |
| Figures in the pull request, Mac part, and "46 gate runs" | Not rerun. No log to check them against | Not verified |
| `pnpm typecheck`, ESLint on the gate | Run once | Pass |
| Unit suite | `pnpm exec vitest run` | 2,123 of 2,139 passed. All 16 failures were in `readerRetirementRender.test.tsx`, during a load average above 200. The file passed alone, 17 of 17, and this branch does not touch it |

**Overall:** The change does what the issue asks for first: the margin no longer depends on how busy the machine is. A probe that reads history directly from `items` or `item-states` now fails every time. The count has one real gap. It adds up rows examined, so 30 extra queries that find nothing cost 0, and those pass the whole gate. Fix finding 1 before the merge. The same small edit closes findings 2 and 3.

**The stated weakness (10 to 15 ms of extra time without extra reads now passes): acceptable.** This gate exists to stop the probe from doing the summary's work, and that work is database work. A limit tight enough to see 10 ms on a shared runner is what made the old check fail without cause. The condition is that database work is really counted, which is finding 1.

## Approach decisions
- Cost is measured from Mongo's profiler, not from time. This review keeps that and adds the number of queries beside the number of rows. Precedent: `pollCountingFinds` in `scripts/gate-outbox-render.mjs`.
- The profiler is turned off before its collection is dropped, as `scripts/gate-outbox-render.mjs` already does.
- The rows-examined total stays limited to `items` and `item-states`, for the reason in the pull request. The number of queries does not depend on other gates' rows, so it covers all collections.

## Confirmed Issues

### 1. The margin counts rows, so 30 extra queries per probe, or items read through a lookup, pass the whole gate — MEDIUM
- **Location:** `scripts/gate-probe.mjs:572-575` and `:586-589`
- **Attribution:** introduced. `origin/main` does not have it: its margin was on time, which saw this work, though noisily. In 6 rounds each on the busy Mac the old margin failed 5 (query per feed on `items`), 4 (on `feeds`) and 4 (lookup). It also failed 2 of 6 with the app unchanged, so part of that is noise.
- **Real-world trigger:** somebody changes the probe to ask each feed in turn, which is the per-feed fan-out that `newItemsProbe.ts` says it exists to avoid. The source check only looks for the text `payload.count`, so `payload.find` in a loop passes it. The probe runs every two minutes in every open tab.

**Evidence**
```js
const ops = await profile.find({ ns: { $in: [`${db.databaseName}.items`, `${db.databaseName}.item-states`] } }).toArray()
return ops.reduce((n, op) => n + (op.docsExamined ?? 0) + (op.keysExamined ?? 0), 0)
```

**Failure mode.** At this cursor nothing is new, so each per-feed query examines 0 rows.

| Probe | Operations | Counted reads | Read margin failed | New time check failed | Whole gate |
| --- | --- | --- | --- | --- | --- |
| Unchanged | 9 | 0 | 0 of 6 | 0 of 6 | pass |
| One `items` query per feed, in parallel | 39 | 0 | 0 of 6 | 0 of 6 | **pass** |
| One `feeds` query per feed, in parallel | 39 | 0 | 0 of 6 | 1 of 6 | **pass** |
| One `feeds` query per feed, one after the other | 69 | 0 | 0 of 6 | 6 of 6 | fail, on time |
| All 1,500 items through a `$lookup` | 10 | 0 | 0 of 6 | 1 of 6 | **pass** |

The lookup examined 3,060 rows and keys. Mongo books them to the collection the pipeline starts from, so the filter on `ns` drops them. No code in `src/` uses a pipeline today.

The same gap means "0 reads" does not show that anything was measured. A refused probe also counts 0, and 0 is the healthy value in this branch's own CI run. If the profiler records nothing at all, the check does fail, because the summary is 0 too.

**Recommended fix.** Count queries as well as rows. This diff also closes findings 2 and 3.
```diff
--- a/scripts/gate-probe.mjs
+++ b/scripts/gate-probe.mjs
@@ -561,19 +561,25 @@
   const profile = db.collection('system.profile')
-  const readsOf = async (fn) => {
+  const large = ['items', 'item-states']
+  const touches = (op, name) =>
+    op.ns === `${db.databaseName}.${name}` || JSON.stringify(op.command?.pipeline ?? []).includes(`"from":"${name}"`)
+  const costOf = async (fn) => {
+    await db.command({ profile: 0 })
     await profile.drop()
+    await db.command({ planCacheClear: 'items' })
     await db.command({ profile: 2 })
     try {
       await fn()
     } finally {
       await db.command({ profile: 0 })
     }
-    const ops = await profile.find({ ns: { $in: [`${db.databaseName}.items`, `${db.databaseName}.item-states`] } }).toArray()
-    return ops.reduce((n, op) => n + (op.docsExamined ?? 0) + (op.keysExamined ?? 0), 0)
+    const all = await profile.find().toArray()
+    const ops = all.filter((op) => large.some((name) => touches(op, name)))
+    return { queries: all.length, largeQueries: ops.length, reads: ops.reduce((n, op) => n + (op.docsExamined ?? 0) + (op.keysExamined ?? 0), 0) }
   }
-  const probeReads = await readsOf(() => probe(costCursor, costToken))
-  const summaryReads = await readsOf(() => listRead(costToken))
+  const { queries: probeQueries, largeQueries: probeLargeQueries, reads: probeReads } = await costOf(() => probe(costCursor, costToken))
+  const { reads: summaryReads } = await costOf(() => listRead(costToken))
   await profile.drop()
@@ -583,3 +589,5 @@
   assert(probeMs < summaryMs, `the probe is cheaper than the summary read it replaces (${probeMs.toFixed(1)}ms < ${summaryMs.toFixed(1)}ms)`)
+  assert(probeLargeQueries === 1, `the probe asks the items once and the read states never (${probeLargeQueries} queries)`)
+  assert(probeQueries < COST.feeds, `the probe runs no query per feed (${probeQueries} queries for ${COST.feeds} feeds)`)
```
Run in a scratch copy, once per state. It passed unchanged, with the profiler left on, and at 20 and 180 unrelated items. It failed for each of: both parallel per-feed probes, the lookup, the read-state list, and a profiler that records nothing.

**Remediation brief**
- **Design intent:** the probe asks one bounded question, "is one item newer than the cursor", with one query on `items` and none on `item-states`. The summary read does the expensive work. The gate must fail when the probe starts to do work that grows with feeds or history, on any machine at any load.
- **Full surface:** `scripts/gate-probe.mjs:560-589` only. `readsOf` has no other caller.
- **Must preserve:** the time check at line 583, the twentieth at line 587, the `finally` that turns the profiler off, and the last `profile.drop()` at line 577. A healthy probe runs 9 operations. A scheduled poll in progress adds at most a few (`liveCycleJobId`), which stays far under 30.
- **Do not touch:** the two source checks at lines 434 to 446, and the limit itself.
- **Proof:** with this lane's server running, apply the patch, run the gate, and take the patch out again. Both patches pass today and must fail after the fix.
  ```sh
  git apply docs/reviews/riverbed-73/repro/query-per-feed-probe.patch
  node scripts/gate-probe.mjs
  git apply -R docs/reviews/riverbed-73/repro/query-per-feed-probe.patch
  ```
  The same with `docs/reviews/riverbed-73/repro/lookup-probe.patch`.

### 2. The unchanged probe can fail the read margin when Mongo reuses an old query plan — LOW
- **Location:** `scripts/gate-probe.mjs:564-575`
- **Attribution:** introduced. `origin/main` does not count reads, so it does not have this one.
- **Real-world trigger:** the gate runs on a lane that holds about 20 items from other gates, those gates add about 160 more, and the gate runs again. Capped at LOW: it needs those two sizes, and CI starts from an empty database with one run of this gate. Raise it if a CI log shows a probe count above 100.

**Evidence** and **failure mode.** On a small database Mongo may answer from the `{createdAt: 1}` index, which walks every newer item of every feed. It keeps that plan until a query costs about ten times what it first cost. Two runs of the real gate, app unchanged:
```
20 unrelated items:  probe 28.9ms, 48 reads   0 failure(s)
180 unrelated items: probe 23.1ms, 368 reads  FAIL: ... under a twentieth of the summary's 7031
```
Running it again does not help, because each run reuses the plan. The pull request says the two large collections did not move when other gates left rows. That was measured with extra subscriptions, not with extra items.

**Recommended fix.** Clear the plan cache for `items` before each count, as in the diff under finding 1. With a fresh plan the count was at most 40 at all 9 sizes from 0 to 5,000 items.

**Remediation brief**
- **Design intent:** the count must describe the probe's query, not which plan an earlier run left behind.
- **Full surface:** the one line `await db.command({ planCacheClear: 'items' })` in the counting helper. It must come after the 15 timed turns, which fill the cache.
- **Must preserve:** the summary is counted the same way, so both start from a fresh plan.
- **Do not touch:** the limit. A higher one would only move the range where this happens.
- **Proof:** the second gate run fails today and must pass after the fix.
  ```sh
  node docs/reviews/riverbed-73/repro/lane-state.mjs forget-plans
  node docs/reviews/riverbed-73/repro/lane-state.mjs rows 20
  node scripts/gate-probe.mjs
  node docs/reviews/riverbed-73/repro/lane-state.mjs rows 160
  node scripts/gate-probe.mjs
  node docs/reviews/riverbed-73/repro/lane-state.mjs clean
  ```

### 3. A profiler left on by a stopped run makes every later run abort, with a message about something else — LOW
- **Location:** `scripts/gate-probe.mjs:565`
- **Attribution:** introduced. `origin/main` does not use the profiler in this gate.
- **Real-world trigger:** Ctrl-C while the profiler is on, in this gate or in `gate-probe-index.mjs` or `gate-outbox-render.mjs`. LOW because it fails loudly, the window is short, and CI starts fresh.

**Evidence** and **failure mode.** Mongo refuses to drop `system.profile` while the profiler is on, and the drop comes first. The real gate with the level at 2:
```
gate-probe aborted (uncaught exception): This MongoDB deployment does not support retryable writes. Please add retryWrites=false to your connection string.
0 failure(s) — aborted before the end
```
It exits 1 and leaves the profiler on, so the next run does the same.

**Recommended fix.** Turn the profiler off before the drop, as in the diff under finding 1.

**Remediation brief**
- **Design intent:** a run starts from a known profiler state, whatever the last run left.
- **Full surface:** one line before `profile.drop()` in the counting helper.
- **Must preserve:** the `finally` that turns it off after the request.
- **Do not touch:** the other two gates. They already turn it off first.
- **Proof:** the gate aborts today and must pass after the fix.
  ```sh
  node docs/reviews/riverbed-73/repro/lane-state.mjs profiler-on
  node scripts/gate-probe.mjs
  node docs/reviews/riverbed-73/repro/lane-state.mjs profiler-off
  ```

### 4. The pull request text claims more than its figures show — LOW
- **Location:** the text of pull request #76
- **Attribution:** introduced. `origin/main` is not affected.
- **Real-world trigger:** a reader decides from it what the gate still protects.

**Evidence** and **failure mode.** Three sentences go past the data beside them:
- "So the new check is weaker for one kind of change." Its own table shows two more: 170 more items read went from 7 of 10 to 0 of 10, and its own queries four times from 10 of 10 to 8 of 10. Finding 1 adds queries that find nothing.
- "A probe that costs as much as the summary read in the database is caught every time." That was one such probe, in 10 rounds, reading the collections directly. Reads through a lookup are not counted.
- "In all 210 of those CI runs the probe read 8" is right for those runs. This branch's own CI run read 0, and the text does not say so. It matters because 0 is also what an unmeasured probe gives.

The rest holds up. Each table row names its set and its number of runs, the cause of the failures on #54 and #71 is marked as likely and not measured, and the CI wait figures are marked as an estimate.

**Recommended fix.** Reword the first two, and add the CI value of 0 to the third. When finding 1 is fixed, add the per-feed and lookup probes to the table.

**Remediation brief**
- **Design intent:** each figure keeps the set it was measured on.
- **Full surface:** the sections "The app unchanged" and "The probe made slow on purpose" in the pull request text.
- **Must preserve:** the tables and the stated 10 to 15 ms weakness.
- **Do not touch:** the CI counts. They match the logs.
- **Proof:** read the changed sentences against the table under finding 1.

### 5. Comment hygiene — LOW (aggregated)
- `scripts/gate-probe.mjs:430-433`: "The timing comparison in the cost block bounds the TOTAL but cannot name which mechanism spent it, and a 30-feed / 1,500-item fixture is small enough that either read could hide inside the margin. Source is the only instrument for either." is no longer true for the read states: the count in the cost block fails on them every time (6 of 6 rounds). With finding 1 fixed it is untrue for the fan-out too. Corrected text, for after that fix: "The cost block below counts the queries and rows of one probe, which catches both. These two source checks name the mechanism." `origin/main` has the old text, where it was still true.

## Needs Further Investigation
None.

## Reviewed and Dismissed
- **The last profile entry is written late.** 40 of 40 probes and 10 of 10 summaries had every operation.
- **The profile is capped and could drop entries.** One summary read uses about a tenth of it, and it is dropped before each count.
- **Background jobs or earlier gates in the shard add reads.** No operation in 20 s after `gate-opml`, and no scheduler runs in the dev server. CI runs the gates one after the other.
- **Another client is counted too.** True, for an open reader tab on the same lane. It fails, and does not hide a slow probe, unless it lands on the summary's count. The window is one request, and the next run clears it.
- **A missing `{feed, createdAt}` index passes on an empty database.** True, 0 reads. `check-indexes.mjs` checks that index in CI, and with other rows present this gate now fails too (3,001 reads). The old check did not aim at it either.
- **A probe that returns much but examines little.** Nothing is newer than the cursor here, so removing `limit: 1` or the `select` costs nothing in either version. Already so on `origin/main`.
- **The limit moves with the summary.** The summary read 7,031 to 7,033 in every run here, so the limit is 351, under one pass over the read states (1,000).
- **The time check that stays can fail without cause.** It needs all 15 probes to be slower than the fastest summary. It failed 0 of 8 rounds with the app unchanged on the busy Mac, and 0 of the 120 paired CI runs.
- **The `finally` can hide the first error.** Only when Mongo itself is gone, and the run still aborts.

## Minor / nits
- `scripts/lib/collection-taxonomy.test.mjs:147` names `gate-probe-index.mjs` as the gate that reads the profiler. There are now three.

## Test quality
The branch adds no test file. It replaces one gate assertion and changes another. The new read margin can go red: it failed 6 of 6 rounds and the whole gate when the probe loaded the read states. It cannot go red for the probes in finding 1.

## Before opening the PR
The pull request (#76) is already open.
- **CI readiness:** all checks are green on `a2b114d`. Typecheck and lint pass here.
- **Commit hygiene:** one commit, one file, nothing to drop.
- **Likely reviewer asks:** the query count from finding 1.

## Verdict
**Not ready to merge yet.** One gate: finding 1, because the issue asks that the check still fails when the probe really gets more expensive, and one query per feed is the case the endpoint was built to avoid. Findings 2, 3 and 5 are lines in the same few places and belong in the same edit. Finding 4 is a change to the pull request text only. Nothing in `src/` is affected.

## Remediation: 2026-12-29
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `09e0109` | red→green: the gate with `query-per-feed-probe.patch`, with the same patch on `feeds`, and with `lookup-probe.patch`. Each passed before (the `feeds` one per the table above) and failed 6 of 6 after. App unchanged: passed 6 of 6, 9 queries | 1 comment reworded | proved by execution |
| 2 (LOW) | `8989fc8` | red→green: `lane-state.mjs rows 20`, gate, `rows 160`, gate. Second run 368 reads before, 0 after | 0 | proved by execution |
| 3 (LOW) | `4c94462` | red→green: `lane-state.mjs profiler-on`, gate. Aborted before, passed after | 0 | proved by execution |
| 4 (LOW) | none, text of pull request #76 | Changed sentences read against the table under finding 1. "What changed" also describes the query count now | 0 | read, no executable proof |
| 5 (LOW) | `9edbd2a` | Read against the code | 1 comment reworded | read, no executable proof |

No verify agent ran: every code fix is MEDIUM or LOW, in one gate script, with an executed proof.
Typecheck, ESLint and the unit suite (2,139 of 2,139) pass, and so do `gate-optimistic-sources`,
`gate-emdash-oracle`, `gate-module-boundary` and `gate-capture-consumers`.

### Known regressions, deferred
None.
