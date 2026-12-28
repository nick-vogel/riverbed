# Pre-PR review: riverbed#28 Remove unit tests that repeat each other or can't fail (adversarial)

**Branch:** `riverbed-28-unit-test-cleanup` vs `origin/main` (merge-base `2679983b3bb3dacdb4dd9fbbeb12afe4a2d4dae3`)
**Reviewed at:** HEAD `603cbae8825cd6dbedb00da17b8fa5f4380c70df` (`riverbed#28 pre-PR review 2`) + 0 files with uncommitted changes, 73 files total, +1335 / −1457
**Reviewed against:** nick-vogel/riverbed#28, `CLAUDE.md`, `.claude/rules/no-test-database.md`. The prior reviews' findings were not used to pick attacks. The opening table of review 2 was seen while matching house style, the saved patches in `repro/` were seen in the file list, and one of them confirmed finding 1. Finding titles were read at the end, to cross-reference.
**Date:** 2026-12-28
**Reviewer:** Claude (Opus 5.6), adversarial pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Setup: unit suite at HEAD | `vitest run` in the worktree | 122 files, 1703 tests, all pass |
| Setup: typecheck, lint | `tsc --noEmit`, `eslint .` | Both exit 0 |
| 1. A removed test took a rule with it | 1075 generated single-point changes over 25 source modules, each run against that module's mapped test files at HEAD. Each one HEAD missed was run against the same files from the merge-base | HEAD missed 356. The base tests missed 355 of those too. **Broke: 1 lost** (finding 1). The set flips operators, conditions, booleans and numbers and drops statements. It has no edits to strings, so it says nothing about lost checks on copy |
| 2. The interrupt test with forwarding removed | Deleted the line that forwards signals, ran `run-child.test.mjs` at HEAD and base | **Broke:** passes at both (finding 2) |
| 3. The shared poll fake returns live documents | Loaded a feed, wrote to it through the fake, read the loaded copy again. Then a seeded cycle with the slot rule broken | **Broke:** the loaded copy changes, and the broken rule passes (finding 3) |
| 4. A checkout path with a space | Ran the three source scans from `a space/`, HEAD and base | **Broke:** HEAD 2 failed of 49, base 49 pass (finding 4) |
| 5. Test order | The 48 changed `src` test files, tests shuffled, seeds 1 to 3 at HEAD and seed 1 at base | Held: 776 pass on each HEAD seed |
| 6. Interrupt test timing | `run-child.test.mjs` 24 times, 3 at once, on a loaded machine | Held: 24 of 24 pass |
| 7. The shared query reader on edge queries | 14 queries: missing `where`, empty groups, nested groups, upper-case `AND`, absent and null fields, boundary dates, an unknown operator at depth | Held |
| 8. The shared file walk against the walk it replaced | Compared file lists over `src` | Held: identical |
| 9. The reading check's precondition | Fake page with a scroll range of 0, 2000, NaN and 2001 | Held |
| 10. The lane scan on other spellings | Ran the HEAD pattern over six ways to reach the server | Held for every script in the repo, with a limit noted below |
| Recommended fixes | Applied each in a scratch copy, and ran the affected tests with and without the break | Each goes red on the break and green without it |
| Browser and database gates | Not run | They need a server, Mongo and browsers. This pass attacked the unit suite |

**Overall:** No break reaches the app: the branch changes no app source. Four LOW breaks are proven, all in tests or test helpers. Two are introduced by the branch (1 and 4), one is an old weakness the branch spreads (3), and one was there before (2). They match open LOW findings of `pre-pr-review-1.md`: finding 1 here is part of its finding 6, 2 is its 7, 3 is its 8, and 4 is part of its 9. File one follow-up for each pair, not two.

## Confirmed Issues

### 1. Nothing checks that a feed skipped by a denied claim stays out of the "304" count — LOW
- **Location:** `src/lib/pollFeedsRateLimit.test.ts:346-349`. The rule is at `src/lib/pollFeeds.ts:327-330`.
- **Attribution:** introduced. `git show 2679983:src/lib/pollFeedsThrottle.test.ts` line 90 holds `expect(summary.notModified).toBe(0)`. `093700f` (`riverbed#28 Share one poll cycle payload and drop doubled poll tests`) removed it, and no test under `src` now reads `summary.notModified`.
- **Real-world trigger:** a later edit to the cycle's counting. The operator then reads a wrong "304" number in the `poll: cycle done` log line. No reader of the app sees it, so it is LOW.

**Evidence**
```ts
expect(summary.fetched).toBe(1)
expect(summary.failed).toBe(1)
expect(summary.throttled).toBe(1)
expect(summary.rateLimited).toBe(1)
```

**Failure mode** — With `summary.notModified += 1` added to the denied-claim branch, all 1299 tests under `src` pass at HEAD. The base `pollFeedsThrottle.test.ts` fails with `expected 1 to be +0`.

**Recommended fix**
```diff
     expect(summary.throttled).toBe(1)
     expect(summary.rateLimited).toBe(1)
+    expect(summary.notModified).toBe(0)
 
     const done = info.mock.calls.map(([line]) => String(line)).find((l) => l.startsWith('poll: cycle done'))
```

**Remediation brief**
- **Design intent:** each polled feed lands in exactly one bucket of the cycle summary: fetched, notModified, failed, throttled (our own claim denied) or rateLimited (the host answered 429). The log line is where an operator sees why a cycle did nothing.
- **Full surface:** `src/lib/pollFeedsRateLimit.test.ts:349`, in the test "lands a mixed cycle in four distinct buckets and logs the rate-limited count". No source change.
- **Must preserve:** the order of the four feeds in that test, with the rate-limited one first, which also catches a cycle that stops at a 429.
- **Do not touch:** `src/lib/pollFeeds.ts`. The ticket forbids behaviour changes, and the counting is right today.
- **Proof:** `sh docs/reviews/riverbed-28/repro/run-mutant.sh denied-claim-counted-as-304.patch src/lib/pollFeedsRateLimit.test.ts src/lib/pollFeedsThrottle.test.ts` must exit non-zero after the fix. This pass applied the same patch in a plain copy of HEAD, because the script adds a git worktree: those tests pass today and fail with the fix.

### 2. The interrupt test passes when the launcher never forwards the signal — LOW
- **Location:** `scripts/lib/run-child.test.mjs:36-45`. The rule is at `scripts/lib/run-child.mjs:28`.
- **Attribution:** pre-existing, untouched in effect. The branch rewrote this test's timing, and both the base and HEAD versions pass 4 of 4 with forwarding removed.
- **Real-world trigger:** a later edit to `runChild`. A signal sent to the launcher alone, such as `kill <pid>`, then ends the launcher and leaves the dev server or gate running. The code is right today, so it is LOW.

**Evidence**
```js
const file = launcher('/bin/sh', ['-c', 'echo ready; exec sleep 30'])
const child = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'ignore'] })
await once(child.stdout, 'data')
child.kill('SIGINT')
const [code, signal] = await once(child, 'exit')
expect({ code, signal }).toEqual({ code: null, signal: 'SIGINT' })
```

**Failure mode** — Remove the `process.on(signal, forward)` line. The launcher has no listener, so SIGINT ends it by default. That gives the same `{ code: null, signal: 'SIGINT' }` the test expects, while `sleep` runs on.

**Recommended fix**
```diff
-    const file = launcher('/bin/sh', ['-c', 'echo ready; exec sleep 30'])
+    const file = launcher('/bin/sh', ['-c', 'echo $$; exec sleep 30'])
@@
-    await once(child.stdout, 'data')
+    const [line] = await once(child.stdout, 'data')
     child.kill('SIGINT')
     const [code, signal] = await once(child, 'exit')
     expect({ code, signal }).toEqual({ code: null, signal: 'SIGINT' })
+    expect(() => process.kill(Number(line), 0)).toThrow('ESRCH')
```

**Remediation brief**
- **Design intent:** `runChild` passes SIGINT and SIGTERM to its one child, waits for it to exit, then dies the same way. The child's death always comes first, so the child's process id is gone by the time the launcher exits.
- **Full surface:** `scripts/lib/run-child.test.mjs:37`, `:41` and `:44`. `exec` keeps the shell's process id, so `$$` is the id of `sleep`. Production callers, unchanged: `scripts/with-env.mjs:36`, `scripts/dev.mjs:24`.
- **Must preserve:** the wait for the child's first output line before the signal, and the exact `{ code: null, signal: 'SIGINT' }` check, which catches a launcher that reports 0 after an interrupt.
- **Do not touch:** the exit-code and cannot-start tests in the same file.
- **Proof:** `sh docs/reviews/riverbed-28/repro/run-mutant.sh signal-not-forwarded.patch scripts/lib/run-child.test.mjs` must exit non-zero after the fix. This pass made the same one-line removal in a plain copy: exit 0 today, exit 1 with the fix, and exit 0 with the fix and no break.

### 3. The shared poll fake changes a feed the cycle has already loaded — LOW
- **Location:** `src/test/pollCyclePayload.ts:32` and `:37-38`
- **Attribution:** pre-existing, exposed. At the base, the fakes in `pollFeedsThrottle.test.ts`, `pollFeedsJitter.test.ts` and `pollFeedsRedditSchedule.test.ts` already returned their live documents. The cycle fake in `pollFeedsRateLimit.test.ts` did not merge writes, so a loaded feed stayed as it was. `093700f` (`riverbed#28 Share one poll cycle payload and drop doubled poll tests`) made the live version the only one.
- **Real-world trigger:** a developer changes how the cycle reads a feed after its own write. No test at HEAD seeds that state, so nothing passes wrongly because of it today. LOW.

**Evidence**
```ts
if (collection === 'feeds') return { docs }
// ...
const doc = args.collection === 'feeds' && docs.find((d) => d.id === args.id)
if (doc) Object.assign(doc, args.data)
```

**Failure mode** — `src/lib/pollFeeds.ts:459` decides the Reddit retry from `feed.rateLimitedAt`, and its comment says that is right "precisely because `feed` is the pre-poll document". Change the line to `const markLive = feed.rateLimitedAt != null` and poll a marked subreddit that answers 200. With a fake that returns copies, the next poll lands 6 hours after the slot in place of 24, and the test fails (`expected '2026-08-06T18:00:00.000Z' to be '2026-08-07T12:00:00.000Z'`). With the shared fake the same test passes, because the cycle's own write already cleared the mark on its loaded copy.

**Recommended fix** — return copies, and add the test the copies make possible, in `src/lib/pollFeedsRedditSchedule.test.ts` before "ignores a sub-daily pollIntervalMinutes override":
```diff
-      if (collection === 'feeds') return { docs }
+      if (collection === 'feeds') return { docs: docs.map((d) => ({ ...d })) }
```
```ts
  it('gives a marked feed that answers 200 its plain slot, not the bounded retry', async () => {
    const [a] = distinctSlotIds(1)
    const now = mostRecentSlotOccurrence(a, new Date('2026-08-06T12:00:00.000Z'))
    vi.setSystemTime(now)
    const { payload, docs } = mkCyclePayload([redditFeed(a, { rateLimitedAt: '2026-08-01T00:00:00.000Z' })])

    await runPollCycle(payload)

    expect(docs[0].nextDueAt).toBe(nextSlotOccurrence(a, now).toISOString())
  })
```

**Remediation brief**
- **Design intent:** `docs` is the store, meaning what a later cycle would load. A `find` hands the cycle a snapshot, and an `update` changes the store only. The cycle relies on that gap when it reads the pre-poll feed after writing.
- **Full surface:** `src/test/pollCyclePayload.ts:32`, plus the new test. Importers: `pollFeedsJitter`, `pollFeedsRateLimit`, `pollFeedsRedditSchedule`, `pollFeedsSubredditTitle` and `pollFeedsThrottle` (all `src/lib/*.test.ts`). `mkFeedPayload` wraps the same function and needs no edit.
- **Must preserve:** `docs` stays the live store, because the tests read results from it. `update` keeps merging, so an omitted key and a null one still end differently. A second cycle over the same payload still sees the first one's writes ("recurs at exactly 1440 minutes a day later, with no drift").
- **Do not touch:** `src/lib/pollFeeds.ts:459`, which is correct.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-28/repro/vitest.config.ts --root .` fails now and must pass after. With the fix, all 55 tests in `src/lib/pollFeeds*.test.ts` pass, and with the line above broken as well, the new test fails.

### 4. The sentinel scan fails in a checkout whose path contains a space — LOW
- **Location:** `src/lib/unreadSummary.test.ts:243`, against `:237` where the file list is built
- **Attribution:** introduced by `7d7eaa1` (`riverbed#28 Share the source file walk between three source tests`). At the base both sides used `URL.pathname`, so both were percent-encoded and agreed. The shared walk returns plain paths, and `abs` still encodes.
- **Real-world trigger:** a contributor clones into a folder such as `My Projects/`, or any path with a character a URL encodes. Two tests fail with a message about the sentinel, not the path. CI and the current worktree paths are not affected. It fails loudly and protects no less, so it is LOW.

**Evidence**
```ts
const files = sourceFiles(fileURLToPath(ROOT))
const abs = (rel: string) => new URL(`../${rel.replace(/^src\//, '')}`, import.meta.url).pathname
```

**Failure mode** — From `a space/`, `files` holds `/a space/...` and `DEFINITION_PATH` holds `/a%20space/...`. "finds the source tree at all" fails, and "is written out in exactly one module" reports three allowed files as offenders. The base passes from the same folder.

**Recommended fix**
```diff
-  const abs = (rel: string) => new URL(`../${rel.replace(/^src\//, '')}`, import.meta.url).pathname
+  const abs = (rel: string) => fileURLToPath(new URL(`../${rel.replace(/^src\//, '')}`, import.meta.url))
```

**Remediation brief**
- **Design intent:** the scan exempts files by exact path, so the walk and the exemption list must spell a path the same way.
- **Full surface:** `src/lib/unreadSummary.test.ts:243`, which feeds `DEFINITION_PATH` and `TEST_EXEMPT`. `fileURLToPath` is already imported there. The other two callers of `sourceFiles`, `src/lib/appRouteAuth.test.ts` and `src/lib/smtpPort.test.ts`, build plain paths and pass from a spaced folder.
- **Must preserve:** exact-path exemptions, never suffixes, and the by-name list of exempt tests.
- **Do not touch:** `scripts/lib/source-scan.mjs`. Plain paths are the right thing for it to return.
- **Proof:** `sh docs/reviews/riverbed-28/repro/spaced-path.sh` exits 1 now (2 of 29 fail) and must exit 0 after.

## Reviewed and Dismissed
- held: shuffled test order. The 48 changed `src` test files pass in three random orders at HEAD, so moving imports to the top of the files left no state shared between tests.
- held: the interrupt test's timing. 24 runs of `run-child.test.mjs`, three at a time on a loaded machine, all pass.
- held: `src/test/evaluateWhere.ts` on 14 edge queries. A missing `where`, upper-case `AND` and an unknown operator inside nested groups all throw. Null, absent and boundary values answer as the file says. It stops at the first deciding clause, so an unknown operator after one is not reached, as at the base.
- held: `sourceFiles` returns the same list as the walk it replaced, over all of `src`.
- held: `checkSaveHoldsTheArticle` in `scripts/lib/reading-checks.mjs` throws `PreconditionFailed` at a scroll range of 0, 2000 and NaN, and continues at 2001.
- held: the server-declaration scan in `scripts/lib/lane.test.mjs`. It would miss `const { base } = lane` on its own line, `laneBaseUrl()` and `APP_URL`, but no script reaches the lane server through any of them. `scripts/check-local-env.mjs` calls `laneBaseUrl()` and opens no connection, so matching that name would flag it wrongly.
- cleared: app behaviour changed under `src`. `git diff --name-status 2679983 HEAD -- src` lists only test files and the three new helpers in `src/test/`, which only tests import.
- cleared: a stale reference to the deleted `faviconResolverOverwrite.test.ts`. `git grep` finds none outside `docs/reviews/`, and `docs/payload-v4-feedback.md:439` names the new home.
- cleared: the fakes naming a gate that does not cover the rule. The named gates exist, no `scripts/gate-*.mjs` mentions `createdByJob`, and the only 429 in the refresh gates is the app's own rate limit (`scripts/gate-refresh.mjs:216`).
- cleared: a double submit or two writers. The branch changes no code that writes, and the shared fakes run in one process with no parallel writer.
- not run: `gate-optimistic-save.mjs` and `gate-reading-first.mjs` end to end. They need a server, a seeded Mongo and browsers. The first changed only a comment, and the changed line of the second was attacked directly above.
- not run: "copied fakes have one home" across the whole suite. Ten other test files still build their own stand-in, and whether two of them are copies is a reading question with nothing to execute.

## Verdict
**Four proven breaks: 0 CRITICAL, 0 HIGH, 0 MEDIUM, 4 LOW.** No merge blocker from this pass. The four LOW findings are follow-ups, and each one overlaps an open LOW finding in `pre-pr-review-1.md`, so they need no new entries beyond those.
