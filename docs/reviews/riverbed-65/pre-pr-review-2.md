# Pre-PR review: riverbed#65 re-check of the fix for review 1

**Branch:** `riverbed-65-demo-and-scripts` vs `origin/main` (merge-base `323b64ddd9c1158583a4898c2acfda10ab1bcd81`, `Merge pull request #64 from nick-vogel/riverbed-63-page-feed-links`)
**Reviewed at:** HEAD `07f7e93dd3c3a7989f4ce5b303d646636beef6dc` (`riverbed#65 pre-PR review 1 finding 1: Record the fix in the review`), no uncommitted changes and no untracked files at the start, 16 files total, +734 / −26
**Delta under review:** a re-check of `docs/reviews/riverbed-65/pre-pr-review-1.md`. The scope is `e54c69f` (`riverbed#65 pre-PR review 1 finding 1: Compare what remains in the purge gate`), which changes `scripts/gate-version-orphans.mjs`, and `07f7e93`, which adds the record to the review. The closure table names the same fix commit
**Reviewed against:** finding 1 of that review and `nick-vogel/riverbed#65`
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6

## What was verified and how

"Before the fix" is the parent of `e54c69f`. All live runs used this lane's own server, database and mail, with analytics sent to a discard port. The database was restored from a dump afterwards. "Empty" is a database with its 53 collections and no rows.

| Check | Method | Result |
| --- | --- | --- |
| Does the gate fail when the summary reads live again? | The purge script changed in four ways: live counts, live user names, the kept set read live, and all of the old summary. Each on the lane's own rows and on an empty database | Yes, all 8 runs fail, in the assertion that should. The old summary fails in both assertions |
| The same for one collection only | Eight changes, each a live count for one of the collections in the summary, on an empty database | `users` and `feeds` fail. The other six pass, because the gate adds no row there that the purge takes. The summary is one loop over all of them, so this needs a special case for one collection. Accepted |
| Does it pass with the script on the branch? | The lane's own rows, and an empty database | Yes |
| Next to rows of other gates | `gate-waitlist` and `gate-opml`, then this gate, then `gate-fixture-widening`, `access-matrix`, this gate again and `check-indexes` | All pass. 3 test users deleted, the gates' admin kept, no marked row left |
| A failed run | The 10 failing runs above, and an error thrown right after the test user is added | No marked row left |
| A stopped run | SIGINT and SIGTERM to the process group during the dry run, on an empty database | **The test user stays:** finding 1 |
| Can another gate take the test user for a real one? | Every read of `users` in `scripts` and `src`, and the live runs | Gates that look a user up do it by address or id. The address matches the fixture rule, so any purge deletes it, and it has no password and no role. The one check that only asks "is there any user" is the set-up of the first admin: finding 1 |
| Rows that change between the two modes | Read only | The gate now also fails when something adds or removes a kept row between the two purge runs. In CI the steps run one after the other. Accepted |
| Unit suite, typecheck, lint | `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm exec eslint` on the gate, the purge and `scripts/lib` | 153 files, 2,110 tests pass. The others are clean |

**Overall:** finding 1 of review 1 is closed. The gate fails when the summary goes back to a live read, and passes on an empty database and beside rows of other gates. The fix has one small side effect: when the gate is stopped half way, its test user stays behind.

## Prior-review closure

- Finding 1 (MEDIUM): fixed. The change is the one the review recommended, and the wrong comment is gone.
- Findings 2, 3 and 4 (LOW): not part of this pass, still open.

## Approach decisions

- The gate still compares the whole report of both modes over one database state. Finding 1 below keeps that and changes only how a stopped run ends.

## Confirmed Issues

### 1. A stopped run leaves the test user behind, and an empty database then refuses the first admin — LOW

- **Location:** `scripts/gate-version-orphans.mjs:223-228`, with the clean-up at `:148-150` and in the `finally`
- **Attribution:** introduced by `e54c69f`. Before it, a stopped run left feeds, a post and version rows, and no user.
- **Real-world trigger:** Ctrl-C during the gate, on a local database that has no user yet. The whole run took about half a second here, so the moment is short. LOW, because it touches only a local test database, the refusal is loud, and one purge puts it right. With a user already in the database the row that stays is harmless.

**Evidence**

```js
  await db.collection('users').insertOne({
    __gateMark: MARK,
    email: `${MARK}@riverbed.test`,
```

**Failure mode:** the clean-up is in a `finally`, which does not run when a signal ends the process. Live, on an empty database:

| | Before the fix | On the branch |
| --- | --- | --- |
| Test users left after SIGINT | 0 | 1 |
| Setting up the gates' admin afterwards | 200 | 403 |
| Setting it up during a normal run of the gate | 200 | 403 |

`access-matrix` then stops with "cannot authenticate", where it passes on an empty database with no test user. After `purge-gate-residue.mjs --apply` the user is gone and the admin can be set up. The third row lasts only as long as the run, and the fix below does not change it.

**Recommended fix:** let a signal end the run through the `finally`. The full diff is `docs/reviews/riverbed-65/repro/review-2-finding-1-fix.patch`:

```diff
+let stopped = null
+for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => (stopped = signal))
+const haltIfStopped = async () => {
+  await new Promise((done) => setTimeout(done, 20))
+  if (stopped) throw new Error(`stopped by ${stopped}`)
+}
+
 try {
@@
+  await haltIfStopped()
   const applied = purge('--apply')
+  await haltIfStopped()
```

**Remediation brief**

- **Design intent:** the gate adds marked rows, runs the purge in both modes, and takes its own rows back by their mark however the run ends. `spawnSync` blocks the process, so a signal handler runs only after the child has ended. That is why the gate waits a moment and then looks.
- **Full surface:** `scripts/gate-version-orphans.mjs` only: after `clear` (`:150`), and before and after the `--apply` run.
- **Must preserve:** a stopped run does not go on to `--apply`, and exits with a code other than 0. The patch does both. All assertions stay as they are.
- **If the clean-up fails too:** SIGKILL and a lost database connection still leave the rows. The test user matches the fixture rule, so the next purge takes it.
- **Do not touch:** the test user itself. Without it the user check has nothing to lose on an empty database.
- **Proof:** `node docs/reviews/riverbed-65/repro/review-2-finding-1-stop.mjs`, on a lane database that the server has set up. It stops the gate during the dry run, counts what is left and takes it back. Now: 8 rows left, one of them in `users`, exit 1. After `git apply docs/reviews/riverbed-65/repro/review-2-finding-1-fix.patch`: 0 rows, exit 0. The patch was also run with SIGINT and SIGTERM in both purge runs, and with SIGTERM to the gate alone: no row left, exit 1 each time.

### 2. After a stopped run the gate cannot start again [outside re-check] — LOW

- **Location:** `scripts/gate-version-orphans.mjs:148-150` and the first `clear()` in the `try`
- **Attribution:** pre-existing, untouched. The same on `origin/main` and before the fix.
- **Real-world trigger:** the stop from finding 1, on any local database. The next run ends with a stack trace.

**Evidence**

```js
  for (const coll of SEEDED) await db.collection(coll).deleteMany({ __gateMark: MARK })
```

**Failure mode:** the mark holds the time of the run, so the first `clear()` never matches rows of an earlier run. The probe feed that stands for a real one has a fixed address with a unique index, and adding it again fails with `E11000 duplicate key error`. The purge keeps that feed, because it is meant to look real, so it has to be deleted by hand.

**Recommended fix:** at the start, clear by the prefix of the mark.

```diff
 try {
-  await clear()
+  for (const coll of SEEDED) await db.collection(coll).deleteMany({ __gateMark: /^gate-version-orphans-/ })
```

**Remediation brief**

- **Design intent:** only rows that this gate marked are ever taken. The prefix is its own name.
- **Full surface:** that one line. The patch for finding 1 removes the usual cause. This line also covers SIGKILL.
- **Must preserve:** the `clear()` in the `finally` stays by exact mark.
- **Do not touch:** the fixed address of the probe feed, and the purge rule that keeps it.
- **Proof:** stop the gate with `kill -9` during the dry run, then run `node scripts/gate-version-orphans.mjs`. Now it ends with `E11000`. With the line it passes and leaves no marked row (run live after a SIGINT).

## Needs Further Investigation

None.

## Reviewed and Dismissed

- The check that the reports are not empty got weaker: no. It leaves out only the counts that are always printed, and still needs two kinds of deleted rows.
- `keptUsers` could match other lines of the report: no. Only the user list starts its lines that way.
- The test user could clash with a unique index: no. The address is the only one, and it holds the time of the run.

## Test quality

The fix adds no unit test. It changes a gate, and that gate was seen failing on each way back to a live read and passing on the branch.

## Before opening the PR

- **CI readiness:** unit suite, typecheck and lint are green, and the gate passes on an empty database.
- **Commit hygiene:** one fix commit and one record. This pass adds this doc and two files under `repro/`.

## Verdict

**Ready to open the PR.** Finding 1 of review 1 is closed, and nothing of MEDIUM or higher is open. The two findings here are LOW and can go in a follow-up with findings 2, 3 and 4 of review 1.
