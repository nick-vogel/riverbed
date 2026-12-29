# Pre-PR review: riverbed#73 measure gate-probe's margin in database reads (adversarial)

**Branch:** `riverbed-73-probe-speed-check` vs `origin/main` (merge-base `17617388fc18510ef3ec60365527c705f5dc8b96`, `Merge pull request #72 from nick-vogel/riverbed-68-dot-gate-clock`)
**Reviewed at:** HEAD `d46c234defee9949a5557782a8f6a753266902ab` (`riverbed#73 pre-PR review 1: record the fixes`), no uncommitted changes to tracked files + 1 untracked file (`docs/reviews/riverbed-73/pre-pr-review-2.md`, there before this pass and not read), 5 files total, +351 / −19. The only code file is `scripts/gate-probe.mjs`, +55 / −19.
**Reviewed against:** issue `nick-vogel/riverbed#73`, the text of pull request #76, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6, adversarial pass

## What was verified and how

Setup: the unchanged branch ran on this worktree's own lane. Every changed probe ran on a scratch copy of the worktree, with its own server and its own database, both removed afterwards. "Old gate" is `scripts/gate-probe.mjs` at the merge-base, run on the same copy. The machine's load average was about 22 to 52 on this Mac during the runs.

| Check | Method | Result |
| --- | --- | --- |
| Setup: the gate on the branch head | `node scripts/gate-probe.mjs` on the lane | exit 0: probe 8 reads, 9 queries; summary 7,031 reads |
| Setup: CI on pull request #76 | `gh pr checks 76` | all 9 jobs pass |
| Attack 1: probe with no `limit: 1` | gate with the changed probe, 5 runs; old gate, 1 run | **broke**: passes 5 of 5 (finding 1) |
| Attack 2: probe that runs 20 extra queries | the same | **broke**: passes 5 of 5 (finding 2) |
| Attack 3: probe that reads all items through `$unionWith` | the same | **broke**: passes 5 of 5 (finding 3) |
| Attack 4: probe that loads the read states with a raw Mongoose query | gate, 1 run | held: fails on 508 reads and on 3 queries |
| Attack 5: probe that waits 12 ms | gate, 1 run | held in that run: fails on time |
| Attack 6: unrelated newer items in the database | gate with 45, then 205, then 5,205 such items, in that order | held: 3 of 3 pass, 0 probe reads |
| Attack 7: a busy machine | 12 runs in a row at load 22 to 24 | held: 12 of 12 pass |
| Attack 8: a database that never had a profile collection | first run on the new copy | held: exit 0 |
| Attack 9: profiler left on by a stopped run | `lane-state.mjs profiler-on`, then the gate | held: exit 0 |
| Attack 10: a reader tab that polls every 3 s | a polling script beside 15 gate runs | held: 15 of 15 pass |
| Attack 11: two copies of the gate at once on one lane | 3 pairs on the head, 1 pair of the old gate | held: parallel runs already fail on the base |
| Attack 12: a poll cycle that is still pending | read, not run | cleared |
| Attack 13: other users of the profiler and of this gate | read, not run | cleared |

**Overall:** The unchanged probe did not fail the new check in any single run of the gate, under load, with extra rows, or with other traffic. Three probes that do much more work still pass it. None of the three is a merge blocker: each is a gap in what the gate can see, each was also missed by the old gate in the one run I made of it, and the shipped probe has none of these defects.

## Confirmed Issues

### 1. The gate measures the probe only when nothing is new, so a probe with no `limit: 1` passes — LOW

- **Location:** `scripts/gate-probe.mjs:542` (the cursor) and `scripts/gate-probe.mjs:589` (the count)
- **Attribution:** pre-existing, untouched. The merge-base measured with the same cursor (`git show 17617388:scripts/gate-probe.mjs`, line 543 and line 555), and the old gate also passed this probe.
- **Real-world trigger:** somebody edits the `items` query in `src/lib/newItemsProbe.ts` and drops `limit: 1`. A reader then pays for every new item on each probe while the dot is up. LOW: no user is affected until that edit is made, and the answer stays correct.

**Evidence**

```js
const costCursor = (await listRead(costToken)).json?.cursor
...
} = await costOf(() => probe(costCursor, costToken))
```

**Failure mode.** The cursor comes from a list read, so no item is newer than it, and the `items` query returns 0 rows with or without a limit. With `limit: 1` removed, the gate printed `8 reads` and `1 queries` and passed 5 of 5. For a reader with 1,500 new items, `probe-cost.mjs` shows what the same change costs:

| Probe | Reads on `items` | Items returned |
| --- | --- | --- |
| Unchanged | 2 | 1 |
| Without `limit: 1` | 3,000 | 1,500 |

**Recommended fix.** Count a second probe whose cursor is older than every seeded item.

```diff
   } = await costOf(() => probe(costCursor, costToken))
+  const { reads: behindReads } = await costOf(() => probe(new Date(base - 1000).toISOString(), costToken))
   const { reads: summaryReads } = await costOf(() => listRead(costToken))
```

```diff
     `and cheaper by a real margin, not a hair (${probeReads} item and read-state reads, under a twentieth of the summary's ${summaryReads})`,
   )
+  assert(
+    behindReads < summaryReads / 20,
+    `and as cheap when all ${COST.items} items are new (${behindReads} item and read-state reads, under a twentieth of the summary's ${summaryReads})`,
+  )
```

I ran the diffs of all three findings together on the scratch copy. The unchanged probe passed 3 of 3, with 10 reads on this new line. The probe with no limit failed it, with 3,008 reads.

**Remediation brief**

- **Design intent:** The probe asks whether one newer item exists, never how many. Its cost must not grow with the number of new items. The gate counts what Mongo reads for one request and compares it with the summary read, because counts do not change with the load on the machine.
- **Full surface:** `scripts/gate-probe.mjs:589` (add the count beside it) and `scripts/gate-probe.mjs:601` (add the assertion after this one). `base` is already in scope in the same block. No change to `src/`.
- **Must preserve:** the count at the current cursor and its three assertions, the order of profiler off, drop, plan cache clear and profiler on inside `costOf`, and the later check that an already-read item still raises the dot, which uses `costCursor`.
- **Do not touch:** the time check on `probeMs < summaryMs` (attack 7).
- **If the fix itself fails:** `costOf` turns the profiler off in its `finally`, and a throw reaches the gate's `bail`, which cleans up and exits 1. The new call needs nothing more.
- **Proof:** with this lane's server running, from the repo root:
  1. `git apply docs/reviews/riverbed-73/repro/no-limit-probe.patch`
  2. `node scripts/gate-probe.mjs` (exits 0 now, must exit 1 after the fix)
  3. `node docs/reviews/riverbed-73/repro/probe-cost.mjs` (shows the 3,000 reads)
  4. `git apply -R docs/reviews/riverbed-73/repro/no-limit-probe.patch`
  5. `node scripts/gate-probe.mjs` (must exit 0)

### 2. The query limit is 30 and the probe runs 9, so 20 extra queries pass — LOW

- **Location:** `scripts/gate-probe.mjs:605`
- **Attribution:** pre-existing, untouched. The old gate also passed this probe. The counter that could see it is new in `09e0109a18ca150eaa7f5887ab37b59fbc9ad3ec` (`riverbed#73 pre-PR review 1 finding 1`), and its limit is too wide.
- **Real-world trigger:** a query for each item of a set smaller than the feed list, such as only the feeds with a history floor, or each folder. The gate's reader has no floors and no folders, so those two would need the fixture to grow as well. LOW: no user is affected until such an edit is made.

**Evidence**

```js
assert(probeQueries < COST.feeds, `the probe runs no query per feed (${probeQueries} queries for ${COST.feeds} feeds)`)
```

**Failure mode.** With one `feeds` query for each of the first 20 feeds, the gate printed `ok: the probe runs no query per feed (29 queries for 30 feeds)` and passed 5 of 5. That is more than three times the queries of the unchanged probe.

**Recommended fix.** Use a fixed limit just above the real count.

```diff
-  assert(probeQueries < COST.feeds, `the probe runs no query per feed (${probeQueries} queries for ${COST.feeds} feeds)`)
+  assert(probeQueries <= 12, `the probe runs at most 12 queries in all (${probeQueries} queries for ${COST.feeds} feeds)`)
```

On the scratch copy the unchanged probe passed 3 of 3 with 9 queries, and this probe failed with 29.

**Remediation brief**

- **Design intent:** One probe costs a fixed number of queries. The 9 are: `users` twice, `subscriptions` three times, and `feeds`, `refresh-outcomes`, `poll-outcomes` and `items` once each. A pending poll cycle adds one `payload-jobs` lookup, so 10 is a correct count too.
- **Full surface:** `scripts/gate-probe.mjs:605` only.
- **Must preserve:** a query for every feed still fails, since 39 is over 12. The unchanged probe must pass with a pending poll cycle (10 queries). The assertion on `probeLargeQueries` at line 604 stays.
- **Do not touch:** the choice to leave the rows of small collections out of the read count. Those follow what other gates left in the database.
- **Proof:** with this lane's server running, from the repo root:
  1. `git apply docs/reviews/riverbed-73/repro/twenty-queries-probe.patch`
  2. `node scripts/gate-probe.mjs` (exits 0 now, must exit 1 after the fix)
  3. `git apply -R docs/reviews/riverbed-73/repro/twenty-queries-probe.patch`
  4. `node scripts/gate-probe.mjs` (must exit 0)

### 3. Items read through `$unionWith` are not counted — LOW

- **Location:** `scripts/gate-probe.mjs:565`
- **Attribution:** pre-existing, untouched. The old gate also passed this probe. The search inside pipelines is new in `09e0109a18ca150eaa7f5887ab37b59fbc9ad3ec` and covers only `"from"`, which `$lookup` and `$graphLookup` use.
- **Real-world trigger:** none known. Nothing in the probe uses an aggregation today. Capped at LOW: upgrade if the probe or a query it calls starts to use `$unionWith`, check with `git grep -n unionWith -- src`.

**Evidence**

```js
const touches = (op, name) =>
  op.ns === `${db.databaseName}.${name}` || JSON.stringify(op.command?.pipeline ?? []).includes(`"from":"${name}"`)
```

**Failure mode.** Mongo books an aggregation to the collection it starts from, and `$unionWith` names the other collection under `coll`. A pipeline that starts at `subscriptions` and joins all items this way read 6,001 documents and keys in `probe-cost.mjs`. The gate printed `8 reads` and `1 queries` and passed 5 of 5.

**Recommended fix.** Match the two ways `$unionWith` names a collection as well.

```diff
   const touches = (op, name) =>
-    op.ns === `${db.databaseName}.${name}` || JSON.stringify(op.command?.pipeline ?? []).includes(`"from":"${name}"`)
+    op.ns === `${db.databaseName}.${name}` || new RegExp(`"(from|coll|\\$unionWith)":"${name}"`).test(JSON.stringify(op.command?.pipeline ?? []))
```

On the scratch copy the unchanged probe passed 3 of 3, and this probe failed with 6,009 reads and 2 queries. The short form `{ $unionWith: 'items' }` is in the pattern and was not run.

**Remediation brief**

- **Design intent:** Every read of `items` and `item-states` counts for the probe, whichever collection the query starts from.
- **Full surface:** `scripts/gate-probe.mjs:565`. `touches` has one caller, line 578.
- **Must preserve:** a `$lookup` on either large collection still counts, also inside a nested pipeline. The unchanged probe still counts exactly one query on the large collections.
- **Do not touch:** `scripts/gate-probe-index.mjs`, which reads the profiler for one plain query and needs no pipeline search.
- **Proof:** with this lane's server running, from the repo root:
  1. `git apply docs/reviews/riverbed-73/repro/union-probe.patch`
  2. `node scripts/gate-probe.mjs` (exits 0 now, must exit 1 after the fix)
  3. `git apply -R docs/reviews/riverbed-73/repro/union-probe.patch`
  4. `node scripts/gate-probe.mjs` (must exit 0)

## Reviewed and Dismissed

- held: a probe that loads every read state through a raw Mongoose query, which the source check cannot see, fails the gate on 508 reads and on 3 queries. The old gate passed the same probe in its one run.
- held: a probe that waits 12 ms failed the time check in one run (24.7 ms against 19.9 ms). Pull request #76 states that waits of 10 to 15 ms can pass, and one run does not contradict that.
- held: 45, 205 and 5,205 unrelated newer items, added in steps so an old query plan could survive, gave 0 probe reads and 7,031 summary reads each time.
- held: 12 runs in a row on a busy Mac all passed. The fastest probe of each run was 11.0 to 16.0 ms, and the fastest summary read 20.4 to 26.8 ms.
- held: the first run on a database with no `system.profile` passed, so dropping a collection that does not exist is safe here.
- held: with the profiler left on at level 2, the gate passed, and it left the profiler off.
- held: a script that polled the probe every 3 s, as an open reader tab does after a refresh, did not disturb 15 runs. A poll that lands inside the short time a count is open would still be counted. That did not happen here.
- held: two copies at once on one lane fail, and two copies of the old gate failed too. Both share the admin's rows, so parallel runs were never supported.
- cleared: `src/lib/newItemsProbe.ts:228`, a pending poll cycle adds one lookup, which makes 10 queries against a limit of 30, and none on the two large collections.
- cleared: `scripts/gate-probe-index.mjs:130` and `scripts/gate-outbox-render.mjs:141`, both turn the profiler off before they turn it on, so the state this gate leaves cannot break them. Nothing imports `gate-probe.mjs`; `scripts/lib/gate-suites.mjs:42` only runs it.

## Verdict

Three proven breaks, all LOW: 0 CRITICAL, 0 HIGH, 0 MEDIUM, 3 LOW. No merge blocker. The three are follow-ups, and one small change to `scripts/gate-probe.mjs` closes them together.
