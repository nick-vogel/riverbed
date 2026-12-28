# Pre-PR review: riverbed#28 Remove unit tests that repeat each other or can't fail

**Branch:** `riverbed-28-unit-test-cleanup` vs `origin/main` (merge-base `2679983b3bb3dacdb4dd9fbbeb12afe4a2d4dae3`)
**Reviewed at:** HEAD `e89127bcfb26f6a31606aec3242504a8460bbc7c` (`riverbed#28 Let the outbox load harness take overrides`) + 0 files with uncommitted changes, 0 untracked files, 58 files total, +546 / −1457
**Reviewed against:** `nick-vogel/riverbed#28`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, the global rules. No plan docs and no earlier review of this branch. Run with `--fresh`.
**Date:** 2026-12-28
**Reviewer:** 3 code-review agents + verify pass

PR #29 is already open for this branch. "Before opening" below means "before merging".

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `tsc --noEmit` at HEAD | Pass |
| Lint | `pnpm lint` | Pass |
| Unit suite | `pnpm test` | Pass: 121 files, 1,695 tests |
| No source behaviour change (issue item 4) | `git diff --name-only 2679983 -- src`, less `*.test.ts` | Pass: only 3 new files, all under `src/test/` |
| Each deleted test still covered | About 110 one-line source breaks in scratch worktrees, against the base tests and the HEAD tests | Mostly pass. Findings 1 and 6 are the gaps |
| Each "fixed" test goes red | Same method | Truncation marker, `skipIf` and coalescing keys: pass. Lane scan: partial (finding 5). Signal test: partial (finding 7) |
| Shared fakes against every copy they replaced | Read, plus breaks | No looser than the copies. Two inherited blind spots (findings 2 and 8) |
| `sourceFiles` against the three walkers it replaced | Compared the file sets on the real tree | Identical: 222, 77, 222 and 325 files. Edge cases in finding 9 |
| Coverage claims in the shared fakes | Read the assertions of the named gates | Overstated (finding 4) |
| Recommended fixes | Applied each fix marked "tested" in a scratch worktree, on clean and on broken source | Green on clean, red on broken |
| Tests against the base checkout | Not used as an oracle | The branch changes no source, so every test is green at base by design. Source breaks replace it |
| Browser and database gates (`scripts/gate-*.mjs`) | Not run | They need Docker, a seeded Mongo and a dev server. `gate-reading-first` was read only |

**Overall:** The cleanup is sound. No app code changes, and nearly every deletion is a real repeat. One deletion removed the only test of a rule that matters. Two tests the issue asked for still miss the break they name, and the shared fakes make claims about safety and coverage that do not hold. All five MEDIUM findings are small test or comment edits.

## Approach decisions
- **Lost coverage:** restore a short test under a name that states the rule, or add one assertion to the surviving test. Do not bring back the old test whole.
- **Shared fakes:** fix the fake in its one home (`src/test/`), never in a caller.
- **Limits notes:** say what the named gate asserts, then what no gate covers, then a manual step. The precedent is `src/lib/newItemsProbeCycle.test.ts:28-32` on this branch.
- **Unread clauses in the where evaluator:** read `and`, then `or`, then every remaining field, in `evaluateWhere` itself. Its own tests sit beside it in `src/test/evaluateWhere.test.ts`.
- **Lane scan spellings:** one regex lists every spelling of the server address, as `USES_MAILPIT` does for mail. `laneBaseUrl(` stays out.
- **Manual step for the lookup's `user` clause:** refresh all feeds, not only a folder. A folder has one owner, so a folder refresh looks the same with that clause gone. This replaces the folder-only step in finding 4's recommended diff.

## Confirmed Issues

### 1. Nothing now checks that the same action on two different items stays independent — MEDIUM
- **Location:** `src/app/_frontend/reader/optimisticMutation.test.ts:154` (the gap between tests 6 and 8)
- **Attribution:** introduced. Commit `0356d7d` (`riverbed#28 Test the real coalescing keys and drop doubled mutation tests`) deleted test 7.
- **Real-world trigger:** no user hits this today, because the source is right. A later edit to the coalescing rule that compares intents across keys would ship green. The user would then mark two articles read quickly, and the second would neither change on screen nor save. MEDIUM because a silent loss of a user's action sits behind it.

**Evidence** — the surviving tests miss it. Test 10 uses two keys with *different* intents (`dark`, `compact`), and the new key table only compares strings.

**Failure mode** — `repro/coalesce-across-keys.patch` makes a call join any in-flight call with the same intent. The base file goes red on test 7 ("expected to be called 1 times, but got 0 times"). At HEAD all 316 tests under `src/app/_frontend` pass.

**Recommended fix** (tested: green on clean source, red on the patch)
```diff
+  it('7. keeps the same write on two items independent', async () => {
+    const gate = deferred<{ ok: boolean }>()
+    const applyB = vi.fn()
+    const sendB = vi.fn(async () => ({ ok: true }))
+    const { mutate } = createMutator()
+
+    const a = mutate(stub({ key: markKey('a'), intent: 'read:manual', send: () => gate.promise }))
+    const b = mutate(stub({ key: markKey('b'), intent: 'read:manual', apply: applyB, send: sendB }))
+    await flush()
+
+    expect(applyB).toHaveBeenCalledTimes(1)
+    expect(sendB).toHaveBeenCalledTimes(1)
+
+    gate.resolve({ ok: true })
+    await Promise.all([a, b])
+  })
+
   it('8. does NOT drop a manual read queued behind a River auto-read', async () => {
```
**Remediation brief**
- **Design intent:** `createMutator` keeps one queue per key. Within a key, a repeat of the last pending intent joins that call. Across keys nothing is shared, so two items never wait on each other or swallow each other.
- **Full surface:** `src/app/_frontend/reader/optimisticMutation.test.ts:154` only. `markKey` is already imported there.
- **Must preserve:** test 10 (concurrency across field groups) and the `the coalescing keys` table.
- **Do not touch:** the other deletions in this file. Tests 11, 15a, 15b, 23 and the AC 16 block are covered elsewhere (see Dismissed).
- **Proof:** `sh docs/reviews/riverbed-28/repro/run-mutant.sh coalesce-across-keys.patch src/app/_frontend/reader/optimisticMutation.test.ts` exits 0 now and must exit non-zero after.

### 2. The shared query reader silently ignores any clause written beside `and` or `or` — MEDIUM
- **Location:** `src/test/evaluateWhere.ts:16-17`
- **Attribution:** pre-existing, exposed. Both base copies returned early the same way. Commit `d09c3db` (`riverbed#28 Share one where evaluator between the outbox and probe tests`) made it the one shared evaluator, with a comment that says it throws.
- **Real-world trigger:** no current query has this shape. The next edit to the outbox token lookup or the new-items probe that adds a field beside `and` would be tested as if the clause were not there. The outbox lookup is authentication, so this is not LOW.

**Evidence**
```ts
if (Array.isArray(where.and)) return where.and.every((w) => evaluateWhere(doc, w))
if (Array.isArray(where.or)) return where.or.some((w) => evaluateWhere(doc, w))
```
`.claude/rules/no-test-database.md` fails a change that "reads a query through an evaluator that silently accepts an operator it does not model".

**Failure mode** — `repro/unmodelled-clause-beside-and.patch` adds `user: { near: '0,0' }` beside `and` in `src/lib/outboxAuth.ts`. All 5 tests in `outboxAuth.test.ts` pass and nothing throws.

**Recommended fix** (tested: 13 of 13 green on clean source, `tsc` and eslint clean, and 4 of 5 outbox tests red on the patch)
```diff
-  if (Array.isArray(where.and)) return where.and.every((w) => evaluateWhere(doc, w))
-  if (Array.isArray(where.or)) return where.or.some((w) => evaluateWhere(doc, w))
+  const { and, or, ...fields } = where
+  if (and && !and.every((w) => evaluateWhere(doc, w))) return false
+  if (or && !or.some((w) => evaluateWhere(doc, w))) return false
 
-  for (const [field, condition] of Object.entries(where)) {
+  for (const [field, condition] of Object.entries(fields)) {
```
**Remediation brief**
- **Design intent:** the evaluator answers "does this document match this Payload query" for unit tests. Every clause must be read, and an unknown operator must throw, because a skipped clause looks like "matches everything".
- **Full surface:** `src/test/evaluateWhere.ts:16-19`. Callers: `src/lib/outboxAuth.test.ts:45` and `src/lib/newItemsProbeCycle.test.ts:62`.
- **Must preserve:** `not_equals` matching a document with no such field, and `exists` treating null as "not set". `and: []` still matches everything and `or: []` still matches nothing.
- **Do not touch:** the string comparison in `greater_than` and `greater_than_equal`. Callers pass ISO strings only.
- **Proof:** `sh docs/reviews/riverbed-28/repro/run-mutant.sh unmodelled-clause-beside-and.patch src/test/evaluateWhere.ts src/lib/outboxAuth.test.ts` exits 0 now and must exit non-zero after.

### 3. The test that a refresh "returns without waiting for the run" passes when it does wait — MEDIUM
- **Location:** `src/lib/jobTasksTrigger.test.ts:94`
- **Attribution:** pre-existing, untouched. The same test is at line 99 of the base file. The branch edited this file (`1f098b5`, `riverbed#28 Simplify the job trigger stub`), and "tests that should catch a break and don't are fixed" is item 2 of the issue.
- **Real-world trigger:** someone tidies the `void` in `triggerJobNow` into an `await`. Tapping Refresh then holds its request open for the whole crawl, with a green suite. `gate-kick-refresh.mjs:164` checks a 200ms limit, but a pull request does not run that gate.

**Evidence** — the stub rejects at once, so waiting for it takes no time:
```ts
runByID.mockImplementation(async () => { order.push('runByID'); throw new Error('job blew up') })
await expect(triggerJobNow(payload, 'pollFeeds', {} as never)).resolves.toBe('job-1')
```
**Failure mode** — `repro/await-the-run.patch` changes `void` to `await` at `src/lib/jobTasks.ts:63`. All 5 tests in the file pass, at base and at HEAD.

**Recommended fix** (tested: green on clean source, times out red on the patch)
```diff
-  it('returns without waiting for the run, and survives a job that fails immediately', async () => {
+  it('returns without waiting for the run', async () => {
+    runByID.mockImplementation(() => new Promise(() => {}))
+
+    await expect(triggerJobNow(payload, 'pollFeeds', {} as never)).resolves.toBe('job-1')
+  })
+
+  it('survives a job that fails immediately', async () => {
```
**Remediation brief**
- **Design intent:** `triggerJobNow` queues a job, runs an optional write that must land first, then starts the job without awaiting it. The request must not be held open by the job, and a failed job must not fail the request.
- **Full surface:** `src/lib/jobTasksTrigger.test.ts:94`.
- **Must preserve:** the failing-job case as its own test, and the `beforeEach` that resets `runByID`, so the never-settling stub does not leak.
- **Do not touch:** `src/lib/jobTasks.ts`. The source is right.
- **Proof:** `sh docs/reviews/riverbed-28/repro/run-mutant.sh await-the-run.patch src/lib/jobTasksTrigger.test.ts` exits 0 now and must exit non-zero after.

### 4. The shared fakes say a gate covers rules that no gate checks — MEDIUM
- **Location:** `src/test/scopeRefreshPayload.ts:7-10`, `src/lib/scopeRefreshScope.test.ts:21-22`, `src/test/pollCyclePayload.ts:7-11`, `src/lib/feedActions.test.ts:41-42`
- **Attribution:** introduced for the three shared notes. The sentence in `scopeRefreshScope.test.ts` was at base (line 19), and commit `57bb824` (`riverbed#28 Share one scope refresh payload and drop doubled scope tests`) copied its claim into the fake that four files now use.
- **Real-world trigger:** a maintainer changes the subscription lookup in `feedsInScope`, reads "`gate-kick-refresh.mjs` is the covering step", runs it green, and ships. That lookup's `user` clause is what keeps a refresh inside one account.

**Evidence** — what each note claims, against the gate's assertions:

| Note | Claim | What the gate asserts |
| --- | --- | --- |
| `scopeRefreshPayload.ts`, `scopeRefreshScope.test.ts` | `gate-kick-refresh.mjs` "reads which feeds were fetched" | A 403 for a feed the user does not hold, job outcomes, and `lastManualRefreshAt` on one shared feed. Its only `folder` is `folder: null` on a seeded job |
| `pollCyclePayload.ts` | `gate-poll.mjs` covers the due query the fake ignores | A feed with no subscribers is skipped. It never asserts that a subscribed feed due later is skipped, and it has no Reddit or 429 case |
| `feedActions.test.ts` | `gate-feeds-add.mjs` is the covering step | No subreddit add. `gate-reddit-subreddit-add.mjs` covers those. The note also omits that `find` ignores its `where` |

**Failure mode** — dropping the `user` clause from `feedsInScope`, or making the due clause always true, leaves the related unit tests green (executed by the review agents, at base and at HEAD). The notes then send the reader to a gate that does not check either rule.

**Recommended fix**
```diff
--- src/test/scopeRefreshPayload.ts
- * answers without reading the `where` and access control never runs.
- * `node scripts/gate-kick-refresh.mjs` is the covering step: it kicks a real scope
- * through the real server and reads which feeds were fetched.
+ * answers without reading the `where` and access control never runs.
+ * `node scripts/gate-kick-refresh.mjs` kicks one feed through the real server and
+ * checks the 403 for a feed the user does not hold. No gate covers folder scope or
+ * the lookup's `user` clause yet: by hand, refresh a folder as one of two users, and
+ * see that `lastManualRefreshAt` moves only on that user's feeds in that folder.
--- src/lib/scopeRefreshScope.test.ts
-// `node scripts/gate-kick-refresh.mjs` is the covering step: it kicks a real
-// scope through the real server and reads which feeds were fetched.
+// `src/test/scopeRefreshPayload.ts` names what the gate covers and the manual step.
--- src/test/pollCyclePayload.ts
- * `node scripts/gate-poll.mjs` is the covering step: it runs real cycles against
- * the real server and reads the feed docs back.
+ * `node scripts/gate-poll.mjs` runs real cycles and reads the feed docs back, for
+ * plain feeds. No gate covers a 429, the Reddit slot, or a subscribed feed that is
+ * not due yet: by hand, set `nextDueAt` an hour ahead, run a cycle, and see that
+ * `lastPolledAt` does not move.
--- src/lib/feedActions.test.ts
- * WHAT THIS CANNOT OBSERVE. It is a MODEL, so no unique index and no hook runs.
- * `node scripts/gate-feeds-add.mjs` is the covering step.
+ * WHAT THIS CANNOT OBSERVE. It is a MODEL, so no unique index and no hook runs, and
+ * `find` answers empty whatever the query asks. `node scripts/gate-feeds-add.mjs`
+ * covers a plain add and `node scripts/gate-reddit-subreddit-add.mjs` a subreddit.
```
**Remediation brief**
- **Design intent:** a unit test on a fake must say what the fake cannot prove, and name the gate or manual step that does (`.claude/rules/no-test-database.md`). A wrong pointer is worse than none, because it is believed.
- **Full surface:** the four sites above. `src/lib/pollFeedsRateLimit.test.ts:30-34` and `src/lib/pollFeedsThrottle.test.ts:23-28` also name `gate-poll.mjs`. Check each sentence against the gate, and correct the 429 one the same way.
- **Must preserve:** the first half of each note, which describes the fake correctly.
- **Do not touch:** the notes in `newItemsProbeCycle.test.ts` and `outboxAuth.test.ts`. `gate-probe.mjs` does cover the cursor and scope clauses.
- **Proof:** `grep -c 429 scripts/gate-poll.mjs` and `grep -ci reddit scripts/gate-poll.mjs` print 0, and `grep -n folder scripts/gate-kick-refresh.mjs` prints only the seeded `folder: null`.

### 5. The lane scan still misses scripts that reach the server by another name — MEDIUM
- **Location:** `scripts/lib/lane.test.mjs:630`
- **Attribution:** pre-existing, exposed. Base missed them too. Commit `43f46bf` (`riverbed#28 Make the lane tests skip in the open and find an undeclared script`) fixed `BASE` and `baseUrl()`. The PR text now says the scan "looks at every script that uses the lane's address".
- **Real-world trigger:** someone writes a new gate with `const lane = await requireLane()` and calls `lane.base`, with no `server: true`. Nothing flags it, so the gate skips the proof that the server and the database belong to the same worktree. That mismatch once wiped a lane's fixtures (`CLAUDE.md`, trap 4).

**Evidence**
```js
const USES_BASE = /\bBASE\b|\bbaseUrl\(/
```
`scripts/gate-lane-mismatch.mjs:55` uses `lane.base` and `scripts/gate-demo-suite.mjs:75` uses `LANE.base`. The scan selects neither.

**Failure mode** — `repro/undeclared-server.patch` removes `server: true` from `gate-lane-mismatch.mjs`. All 64 tests pass.

**Recommended fix** (tested: 64 of 64 on the clean tree, and names `gate-lane-mismatch.mjs` on the patch)
```diff
-  const USES_BASE = /\bBASE\b|\bbaseUrl\(/
+  const USES_BASE = /\bBASE(_URL)?\b|\bbaseUrl\(|\.base\b|\{[^}]*\bbase\b[^}]*\}\s*=\s*await requireLane/
```
**Remediation brief**
- **Design intent:** `requireLane({ server: true })` proves that the server under test writes to this worktree's database. The scan makes a script that uses the server without that proof fail the build.
- **Full surface:** `scripts/lib/lane.test.mjs:630`. The mail scan above it already matches `.mailpit\b`, which is the precedent.
- **Must preserve:** the floor of 100 selected scripts, and `codeOf` stripping comments first.
- **Do not touch:** `laneBaseUrl(`. `check-local-env.mjs` only compares that string and `gate-production-boot.mjs` starts its own server, so matching it would flag two correct scripts.
- **Proof:** `sh docs/reviews/riverbed-28/repro/run-mutant.sh undeclared-server.patch scripts/lib/lane.test.mjs` exits 0 now and must exit non-zero after.

### 6. Five smaller rules lost their only test, or their only unit test — LOW
- **Location:** `src/lib/pollFeedsRateLimit.test.ts:344`, `src/app/_frontend/readerFixtureAdapter.test.ts:409`, `src/lib/tokenLabel.test.ts:59`, `src/lib/feedScheduleCopy.test.ts:113`, `src/lib/redditSchedule.test.ts:62`
- **Attribution:** introduced, in commits `093700f`, `074c7e1`, `fd20f96`, `e238769` and `8621bc6`.
- **Real-world trigger:** none today. Each needs a future source edit, and the effect is small: a wrong number in a log line, a wrong status in the demo, a blank placeholder, an empty notice. The PR text says two of the deleted tests could not fail (the demo's "clears an error on retry" and the token label's "is never blank"). Both do go red.

**Failure mode** — each patch turns the deleted base test red:

| Patch in `repro/` | Rule | At HEAD |
| --- | --- | --- |
| `denied-claim-counted-as-304.patch` | A feed another run holds is not counted as a 304 | Full suite passes |
| `retry-leaves-error.patch` | Retry on a live demo save leaves it pending | All of `src/app/_frontend` passes |
| `blank-token-label.patch` | The suggested token name is never blank | Token tests pass |
| `empty-refresh-notice.patch` | The Reddit refresh notice is not empty | Copy tests pass |
| `rate-limit-flag-ignored.patch` | With no live rate limit, the plain slot applies | `redditSchedule.test.ts` passes, and two tests in `pollFeedsRedditSchedule.test.ts` catch it |

**Recommended fix** (all five tested: green on clean source, red on their patch)
```diff
--- src/lib/pollFeedsRateLimit.test.ts
     expect(summary.throttled).toBe(1)
+    expect(summary.notModified).toBe(0)
--- src/app/_frontend/readerFixtureAdapter.test.ts
+  it('a retry leaves a live save in the outbox, pending', async () => {
+    const adapter = createFixtureAdapter()
+    const { saveId } = await adapter.save(DEMO_ITEMS[0]!.id, 'why')
+    await adapter.retrySave(saveId!)
+    expect((await adapter.listOutbox()).map((s) => [s.id, s.status])).toEqual([[saveId, 'pending']])
+  })
+
--- src/lib/tokenLabel.test.ts
+  it('names the browser when there is no user agent', () => {
+    expect(defaultTokenLabel(undefined, new Date(2026, 7, 4))).toBe('Browser, 4 Aug 2026')
+  })
--- src/lib/feedScheduleCopy.test.ts
+  it('leaves no notice empty', () => {
+    for (const copy of ALL) expect(copy).not.toBe('')
+  })
+
--- src/lib/redditSchedule.test.ts
-    const now = at('2026-08-06T09:00:00.000Z')
+    const now = mostRecentSlotOccurrence('feed-abc', at('2026-08-06T12:00:00.000Z'))
```
**Remediation brief**
- **Design intent:** each rule is one line in the source, so one assertion in the nearest surviving test is enough.
- **Full surface:** the five sites above.
- **Must preserve:** the four counters already asserted in the mixed-cycle test. In `redditSchedule.test.ts` the new instant matters: at 09:00 the retry time has already passed, so the flag makes no difference and the test cannot fail.
- **Do not touch:** the other deletions in these files.
- **Proof:** run each patch with `sh docs/reviews/riverbed-28/repro/run-mutant.sh <patch> <that test file>`. Each exits 0 now and must exit non-zero after.

### 7. The interrupt test passes when the signal is never forwarded to the child — LOW
- **Location:** `scripts/lib/run-child.test.mjs:43`
- **Attribution:** pre-existing, exposed. Base passes the same break. Commit `80d65e2` (`riverbed#28 Wait for the child to start before the interrupt test signals it`) fixed the timing and left this.
- **Real-world trigger:** a later edit drops the forwarding. Ctrl-C in a terminal still reaches the child through the process group, so only a `kill` aimed at the launcher leaves the child running. LOW: developer tooling only.

**Failure mode** — `repro/signal-not-forwarded.patch` removes the forwarding loop. All 4 tests pass, and one `sleep 30` is left running. The launcher then dies of SIGINT by default, which is the outcome the test expects.

**Recommended fix** (tested: 4 of 4 on clean source, times out red on the patch)
```diff
-    const [code, signal] = await once(child, 'exit')
+    const [code, signal] = await once(child, 'close')
```
**Remediation brief**
- **Design intent:** `runChild` passes SIGINT and SIGTERM to its child, waits, then dies the same way. `close` fires only when the piped output closes, so an orphan holding that pipe keeps the test waiting.
- **Full surface:** `scripts/lib/run-child.test.mjs:43`.
- **Must preserve:** the `{ code: null, signal: 'SIGINT' }` assertion, and the wait for the child's first line.
- **Do not touch:** `scripts/lib/run-child.mjs`.
- **Proof:** `sh docs/reviews/riverbed-28/repro/run-mutant.sh signal-not-forwarded.patch scripts/lib/run-child.test.mjs` exits 0 now and must exit non-zero after.

### 8. The shared poll fake hands the cycle its live stored feeds — LOW
- **Location:** `src/test/pollCyclePayload.ts:28`
- **Attribution:** pre-existing, exposed. Three of the four base copies did this. The rate-limit file's cycle copy never merged updates, so it is newly affected.
- **Real-world trigger:** none today. `src/lib/pollFeeds.ts:457-458` depends on `feed` being the document from before the poll, and with this fake it is not. A Reddit feed that has recovered could then be polled six hours early with a green suite.

**Failure mode** — `repro/stale-rate-limit-mark.patch` ignores the fetch result when it reads the rate-limit mark. The test below passes on the broken source with the shipped fake. With a copying fake it fails: `16:20` the same day in place of `10:20` the next day.

**Recommended fix** (tested: all 55 `pollFeeds*` tests green on clean source)
```diff
--- src/test/pollCyclePayload.ts
-      if (collection === 'feeds') return { docs }
+      if (collection === 'feeds') return { docs: docs.map((d) => ({ ...d })) }
--- src/lib/pollFeedsRedditSchedule.test.ts
+  it('returns a throttled feed to its plain slot once a fetch resolves', async () => {
+    const [a] = distinctSlotIds(1)
+    const now = mostRecentSlotOccurrence(a, new Date('2026-08-06T12:00:00.000Z'))
+    vi.setSystemTime(now)
+    const { payload, docs } = mkCyclePayload([redditFeed(a, { rateLimitedAt: '2026-08-05T00:00:00.000Z' })])
+
+    await runPollCycle(payload)
+
+    expect(docs[0].rateLimitedAt).toBeNull()
+    expect(docs[0].nextDueAt).toBe(nextSlotOccurrence(a, now).toISOString())
+  })
+
   it('leaves consecutiveFailures untouched on a Reddit 429', async () => {
```
**Remediation brief**
- **Design intent:** Payload's `find` returns a snapshot. A later `update` changes the stored row and never the object the caller holds.
- **Full surface:** `src/test/pollCyclePayload.ts:28` and one new test beside `src/lib/pollFeedsRedditSchedule.test.ts:199`.
- **Must preserve:** `docs` stays the live store, because the tests read results from it. `update` still merges.
- **Do not touch:** `src/lib/pollFeeds.ts:459`. The source is right.
- **Proof:** `sh docs/reviews/riverbed-28/repro/run-mutant.sh stale-rate-limit-mark.patch src/test/pollCyclePayload.ts src/lib/pollFeedsRedditSchedule.test.ts` exits 0 now and must exit non-zero after.

### 9. The shared file walk depends on the checkout path and on file names — LOW
- **Location:** `src/lib/unreadSummary.test.ts:237-244`, `src/lib/appRouteAuth.test.ts:15`, `scripts/lib/source-scan.mjs:33-36`
- **Attribution:** introduced by commit `7d7eaa1` (`riverbed#28 Share the source file walk between three source tests`).
- **Real-world trigger:** someone clones this public repo into a folder with a space in its name, and `pnpm test` fails twice. The other two cases need a folder path that contains `.test.`, or a source folder named like `feed.ts`. Neither exists today.

**Failure mode**, all executed:
- Path with a space: `unreadSummary.test.ts` fails 2 tests at HEAD and passes at base. One side of the comparison is now decoded and the other is still percent-encoded.
- Path containing `.test.`: a planted `payload.auth(` call goes unreported, because the filter reads the whole path and drops every file.
- A folder `src/app/zz.ts/`: the scans in all three files fail with `EISDIR`.

**Recommended fix** (each part tested)
```diff
--- src/lib/unreadSummary.test.ts
-  const codeOf = (abs: URL) =>
+  const codeOf = (abs: string) =>
-  const abs = (rel: string) => new URL(`../${rel.replace(/^src\//, '')}`, import.meta.url).pathname
+  const abs = (rel: string) => fileURLToPath(new URL(`../${rel.replace(/^src\//, '')}`, import.meta.url))
-  const holds = (file: string) => matchesSentinel(codeOf(new URL(`file://${file}`)))
+  const holds = (file: string) => matchesSentinel(codeOf(file))
--- src/lib/appRouteAuth.test.ts
-    .filter((path) => !path.includes('.test.'))
+    .filter((path) => !/\.test\.tsx?$/.test(path))
--- scripts/lib/source-scan.mjs
-  readdirSync(dir, { recursive: true, encoding: 'utf8' })
-    .filter((name) => /\.tsx?$/.test(name))
-    .map((name) => join(dir, name))
+  readdirSync(dir, { recursive: true, withFileTypes: true })
+    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
+    .map((entry) => join(entry.parentPath, entry.name))
```
**Remediation brief**
- **Design intent:** three tests scan every source file for a banned pattern. A scan that reads nothing passes, so the file list must not depend on where the repo sits.
- **Full surface:** the three files above. `src/lib/smtpPort.test.ts:77-79` already uses the right filter.
- **Must preserve:** `unreadSummary` scans test files too and exempts two by exact path. `appRouteAuth` and `smtpPort` skip tests.
- **Do not touch:** `unreadSummary`'s own comment stripper. It strips trailing comments and the shared one does not.
- **Proof:** in a checkout whose path contains a space, `pnpm exec vitest run src/lib/unreadSummary.test.ts` fails 2 tests now and must pass after.

### 10. Copies of the shared fakes remain — LOW
- **Location:** `src/lib/opmlExport.test.ts:278-287`, `src/lib/jobProvenance.test.ts:53-77`, `src/lib/tokenCreate.test.ts:15` with `src/lib/tokenRevokeFlow.test.ts:12`, `src/lib/feedActionsSubreddit.test.ts:54`
- **Attribution:** pre-existing, untouched. "Copied test fakes and module imports have one home" is item 3 of the issue.
- **Real-world trigger:** none for users. A later fix to a shared fake (findings 2 and 8, for example) misses these copies.

**Evidence** — `opmlExport.test.ts` keeps an equals-only query reader with the same error text. `jobProvenance.test.ts` repeats the poll fake and adds a record of creates. `jsonResponse` is identical in both token files. `feedActionsSubreddit.test.ts:13-15` says it needs its own fake to "observe what was written", which `recordingPayload` now does.

**Recommended fix** — replace `admits` in `opmlExport.test.ts` with `evaluateWhere(row, where)` and delete the local type and function (tested: 37 of 37, `tsc` clean). Record `creates` in `mkCyclePayload` and build the provenance fake on it. Put `jsonResponse` in `src/test/`. Leave the subreddit fake, which needs an existing feed and an item pool, and correct its header.

**Remediation brief**
- **Design intent:** one fake per collection model, so a fix lands once.
- **Full surface:** the sites above.
- **Must preserve:** `jobProvenance` keeps one feed for the manual kick. Its comment explains a real mock race with two.
- **Do not touch:** the evaluator in `src/lib/pollJobRecovery.test.ts:55`. It compares with `===`, not as strings, and sits in a file this branch does not touch.
- **Proof:** `grep -rn "unmodelled query operator" src` lists only `src/test/evaluateWhere.ts`, and `pnpm test` passes.

### 11. Comment hygiene — LOW (aggregated)
- `src/lib/jobProvenance.test.ts:21,27` — "`mkPayload` in `pollFeedsThrottle.test.ts`" and "modelled on `mkPayload`" → `mkCyclePayload` in `src/test/pollCyclePayload.ts`
- `src/lib/pollFeeds.ts:368` — "the five assertions in `pollFeedsRateLimit.test.ts`" → "the deferral assertions in `pollFeedsRateLimit.test.ts`" (there are four now)
- `src/lib/feedActions.test.ts:235-238` — explains why a new subreddit is due at once, and that test is gone from this file → move it to "is due immediately" in `src/lib/feedActionsSubreddit.test.ts`
- `src/lib/faviconResolverReddit.test.ts:250-251` — "writes the replacement to `<domain>-1.ico` and repoints the doc" → "writes the replacement to `<domain>-1.ico`, repoints the doc and deletes `<domain>.ico`"
- `src/app/_frontend/reader/optimisticMutation.test.ts:14` — "One test per clause of the spec's AC 1 and AC 9" → "These cover the spec's AC 1 and AC 9"
- `src/components/ui/touchAutoDismiss.test.ts:10-11` — "leaves the spinner up until a reload" → "leaves the spinner up until a swipe or a reload"
- `src/app/_frontend/reader.tsx:790,3424` — both credit `touchAutoDismiss.test.ts` with checking the reader's toast calls → say that nothing checks this (the test file says so itself)
- `src/lib/outboxAuth.test.ts:25`, `src/lib/tokenCreate.test.ts:31`, `src/lib/tokenRevokeFlow.test.ts:29` — "`pnpm gate:tokens`" → "`pnpm gate gate-tokens`" (`package.json` has no `gate:tokens` script)
- `src/test/pollCyclePayload.ts:42` — "the one stored feed `f1`" → "one stored feed, `f1` unless `stored` names another"

## Needs Further Investigation
### A. The reading gate stops on a short article instead of counting a failure
`scripts/lib/reading-checks.mjs:56` now throws through `precondition`. From reading, the only caller (`gate-reading-first.mjs:267` and `:314`) sits inside `try/finally`, so the browser closes and cleanup runs. To confirm, run `gate-reading-first.mjs` with a short fixture article and check for a non-zero exit. The PR text says that gate's WebKit half has not been run.

## Reviewed and Dismissed
- Deleted mutation tests 11, 15a, 15b, 23 and the AC 16 overlapping saves — every break that turned them red also turns a surviving test red.
- Deleted `kickWarning`, `kickWarningVisibility`, `swipeExit`, `rowSwipeAction`, `coerceLayout`, `frameHeightKey` and canonical tests — same check, all covered.
- Deleted capture template, favicon serving, feed fetcher, Reddit budget, OPML and revoke tests — same check, all covered.
- "Starts no more workers than there are feeds" — it could not fail, so deleting it is right.
- Deleted "reveals when the generation is unchanged" (`tokenCreateFlow.test.ts`) — only a break that compares the counter with the constant 1 escapes, and lint rejects the natural form of it because `startGeneration` goes unused. No real path.
- Deleted negative failure counter, oversized seed limits, and a date typed into the copy constant — only contrived breaks escape.
- The moved favicon overwrite test — still red with the flag removed, set to `false`, or with the wrong file name.
- NUL bytes in `faviconServing.test.ts` — at base too. They are test input.
- `recordingPayload` in `feedActions.test.ts` — as strong as each stand-in it replaced.
- `outboxAuth.test.ts` no longer throws on `in`, `not_equals` or `greater_than` — the shared evaluator models them, so they are read, not skipped.
- Static imports in place of `await import` in the poll and scope tests — `vi.mock` is hoisted, so the mocks still apply.

## Minor / nits
- `scripts/gate-optimistic-save.mjs:530-532` — the rewritten comment is wrapped unevenly.
- `src/lib/tokenRevokeFlow.test.ts:127` — now only checks that a constant has no em-dash. The rules allow it.
- `scopeRefreshConcurrency`, `scopeRefreshReddit`, `pollFeedsJitter` and `pollFeedsRedditSchedule` tests keep a few `await import` calls that their neighbours dropped.

## Test quality
Tests added: the coalescing key table (7 rows) and the moved favicon test. Both go red when their source is broken. No removal tests, no snapshots and no mocked units. Every test is green against `2679983` because the branch changes no source. Tests that still miss the break they name: `jobTasksTrigger` (finding 3), the lane scan (finding 5), the interrupt test (finding 7) and the plain-slot test (finding 6).

## Before opening the PR
- **CI readiness:** typecheck, lint and the unit suite pass locally. All six checks on PR #29 passed at `e89127b`.
- **Commit hygiene:** commit this doc and its `repro/` folder.
- **PR text:** three claims in PR #29 need a correction: that the lane scan looks at "every script that uses the lane's address" (finding 5), and that "No change to the code could turn them red" for two of the three deleted tests (finding 6).
- **Likely reviewer asks:** the browser gates were not run in this review.

## Verdict
**Not ready to merge.** Findings 1 to 5 come first. All are test or comment edits, and four of the five fixes are already tested. Findings 6 to 11 can follow, though most are one-line changes in files this branch already edits. The branch does what the issue asks on item 4 (no source change), and mostly on items 1 to 3.

## Remediation — 2026-12-28

Scope: findings 1 to 5. The LOW findings (6 to 11) were left out of this pass.

**The round stopped at the tripwire.** The verify pass reported 3 introduced defects, all in the comments of finding 4, and the limit is 2. There was no rework pass.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `2f507e7` nothing checked that one write on two items stays independent | red→green: `run-mutant.sh coalesce-across-keys.patch` exited 0, now 1 on test 7 | 0 | proved by execution |
| 2 (MEDIUM) | `9c5184d` the shared query reader skipped any clause beside `and` or `or` | red→green: `evaluateWhere.test.ts` 5 of 6 red, now 6 green. `run-mutant.sh unmodelled-clause-beside-and.patch` exited 0, now 1 (4 of 5 red) | 0 | fixed for the stated defect. "Half-fixed" on throwing for every unknown operator (see Open) |
| 3 (MEDIUM) | `bd223da` the "returns without waiting" test passed when the trigger did wait | red→green: `run-mutant.sh await-the-run.patch` exited 0, now 1 (timeout) | 0 | proved by execution |
| 4 (MEDIUM) | `2402a94` the shared fakes named gates for rules those gates do not check | not executable. The brief's three greps hold | 22 changed comment lines, no code | half-fixed: the gate claims hold, three manual steps do not |
| 5 (MEDIUM) | `aba47d1` the lane scan missed scripts that reach the server by another name | red→green: `run-mutant.sh undeclared-server.patch` exited 0, now 1 and names `gate-lane-mismatch.mjs` | 0 | proved by execution |

After the last fix: `tsc --noEmit` and `pnpm lint` pass, and the unit suite passes (122 files, 1,703 tests). The browser and database gates were not run, and no manual step was performed.

### Known regressions, deferred
All three were introduced by `2402a94` and not fixed because of the tripwire.
- `src/test/pollCyclePayload.ts:12-14` (MEDIUM): "the "not due yet" step passes with the due filter removed". The first cycle takes the feed's 60-second claim, so a second cycle inside that minute is denied whatever the due filter does.
- `src/lib/pollFeedsRateLimit.test.ts:34-36` (MEDIUM): "the 429 step proves nothing on a Reddit feed". A manual refresh skips Reddit feeds before any fetch. The step also does not say that the feed must be due, or to start `consecutiveFailures` above 0.
- `src/test/pollCyclePayload.ts:12-13` (LOW): ""lands on its next daily slot" is wrong after a 429". A rate-limited Reddit feed can get a retry six hours after its last slot.

Text the verifier suggested, not applied and not re-verified:
```diff
--- src/test/pollCyclePayload.ts
- * step), the Reddit slot, or a subscribed feed that is not due yet. By hand, run a
- * cycle over a due subreddit and see `nextDueAt` land on its next daily slot, then
- * set `nextDueAt` an hour ahead, run another, and see `lastPolledAt` stay put.
+ * step), the Reddit slot, or a subscribed feed that is not due yet. By hand, run a
+ * cycle over a due subreddit that answers 200, and see `nextDueAt` equal
+ * `nextSlotOccurrence` for its id. Wait over a minute for its fetch claim to expire,
+ * set `nextDueAt` an hour ahead, run another, and see `lastPolledAt` stay put.
--- src/lib/pollFeedsRateLimit.test.ts
-// so no gate covers this yet. By hand, run a cycle over a subscribed feed whose host
-// answers 429, and see `rateLimitedAt` set and `consecutiveFailures` stay put. A
-// minute later, refresh that feed, and see `rateLimitedAt` keep the same value.
+// so no gate covers this yet. By hand, use a due, subscribed feed that is not on
+// Reddit (a refresh skips Reddit), with `consecutiveFailures` at 3 and a host that
+// answers 429. Run a cycle, and see `rateLimitedAt` set and the count still 3. Over a
+// minute later, refresh it, and see `lastManualRefreshAt` move and `rateLimitedAt` not.
```

### Open, not introduced by this round
- `src/test/evaluateWhere.ts` (LOW): an unknown operator is skipped when an earlier clause already decides the answer, for example `or: [match, { user: { near } }]`. The short-circuit was there before.
- `src/test/evaluateWhere.ts:18` (LOW): `or: []` matches nothing here, but the installed `@payloadcms/db-mongodb` adds no condition for an empty group (read in `parseParams.js:49`, not run). The brief asked to keep this, and `evaluateWhere.test.ts` now pins it.
- `src/lib/pollFeedsSubredditTitle.test.ts:28`, `src/lib/pollOutcome.test.ts:29`, `src/lib/jobTasksPollOutcome.test.ts:64`: the verifier reports the same wrong-gate claim here. They are outside finding 4's surface.

### Finding 4, second part
`0980f3b` corrects the three manual steps listed under "Known regressions, deferred". Checked by reading `feedClaim.ts`, `ttlWindow.ts`, `scopeRefresh.ts` and `redditSchedule.ts`, not performed. It uses the suggested text with one change: the steps clear the `feedFetchClaims` row instead of waiting a minute, because Mongo removes expired rows on its own timer, which can add up to another minute. Typecheck, lint, 1,703 unit tests and the static gates pass.
