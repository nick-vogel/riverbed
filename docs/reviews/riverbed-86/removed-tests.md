# riverbed#86: which tests went, which stayed, and why

The unit suite went from 2,415 tests to 2,343: 73 are gone and 1 is new. No file under `src` changed except tests.

## How each test was judged

1. **What it has caught.** I read the 160 CI runs from 2026-12-04 to 2026-12-30 and 203 failed test runs from the agent sessions on this machine (the first is from 2026-12-26). 131 of those 203 runs were a deliberate break or a test written before its fix. Counting both sources, 387 of the 2,415 tests were seen red at least once.
2. **What it can catch.** Small agents read every test beside the code it covers and marked it keep, trim or delete, with a reason. They marked 91 of the 2,415 for a cut. I read each of the 91 and kept 12 as they were ("Kept against the agents" below). I also cut a few that they had missed, mostly tests that only check that something is gone.
3. **Proof.** For the tests of `src` code, a mutation run on the old suite broke the code in many small ways and recorded which tests saw each break. For the tests of `scripts`, I broke the rule by hand. Results are under "Proof".

## Tests that caught a real mistake

These found something nobody broke on purpose. All of them stay.

| Test | What it caught |
| --- | --- |
| `collection-taxonomy.test.mjs`, "finds collection-name literals in both the source and the scripts" and "classifies nothing that no derivation found" | A shared database client hid collection names from the scan that protects the cleanup tools. |
| `run-child.test.mjs`, "dies of the same signal when the child is interrupted" and "passes on a signal that comes while the child is still being started" | Red in CI twice on 2026-12-28. The cause was a real Ctrl-C bug, fixed in #51. |
| `readerRetirementRender.test.tsx`, "keeps every visible row mounted" | A fix for the reader list made visible rows disappear. |
| `feedFetcher.test.ts`, the relative link cases | A length limit on links refused a valid feed. |
| `unreadSummary.test.ts`, "is written out in exactly one module" | Probably a second copy of the ungrouped-folder name. The session does not say so outright. |

The first two rows are confirmed by the session or the CI log. The last three are my reading of the session.

## Removed

Each line gives the reason, and the test that still covers the rule where there is one.

### Cannot fail when our code breaks (21)

| File | Test | Reason |
| --- | --- | --- |
| `dev-launch` | the 3 tests in "the rejected alternative stays rejected" | One tested a pattern against its own examples, one read a comment, one checked that a removed line is gone. |
| `lane` | "recognises the spellings" (2), "does not flag a bare read" (2), "does not flag prose" | They tested the pattern in the test file, not the app. The scan that uses the pattern stays. |
| `smtpPort` | "recognises the spellings", "does not flag prose" | Same. |
| `unreadSummary` | "catches a redeclaration in any of the three quote styles", "does not fire on a near-miss" | Same. |
| `with-env` | "runs no script through sops directly" | Only checks that something removed is gone. |
| `Walkthrough` (video) | "shows the real article body, not the old placeholder" | Only checks that something removed is gone. "shows the article body exactly once" stays. |
| `eslint-config` | "ignores node_modules/" | ESLint ignores that folder by default. |
| `gate-setup` | "exits 1 on a throw after checks that held" | Node exits 1 on a throw by default. |
| `articleToMarkdown` | "proves the nesting bomb genuinely throws without the guard" | Tests the Turndown library alone. |
| `feedFetcherRebind` | "both fixture servers are actually up" | Tests the test's own servers. |
| `local-env` | "leaves the per-lane names out of the real list" | Compared a list with itself. |
| `residue-attribution` | "reports a different, wrong answer when the baseline does not advance" | Compared two results the test built itself. |
| `collection-taxonomy` | "makes every sweep entry state why" | Measured the length of a note nothing reads. |

### Repeats another test (36)

| File | Test | Still covered by |
| --- | --- | --- |
| `eslint-config` | "does NOT enable require-await" (8 rows) | "enables nothing beyond the four typed rules" |
| `collection-taxonomy` | "leaves an uncountable slug alone" | "agrees with mongoose for every slug in the config" |
| `gate-launch` | the `scripts/gate-dot` row | the `scripts/gate-dot.mjs` row, which becomes the same text |
| `lane` | "names all three variables in the rule" | "reads the list back as a sentence" |
| `lane` | "examines the scripts at all" (Mailpit) | the same check in the `BASE_URL` block, on the same list |
| `repo-root` | "has every one of them call runFromRepoRoot" | "calls it before the first spawn, not after", which also fails when there is no call |
| `optimisticMutation` | the mark and preference rows of "keeps ... apart" | the tests that pin both keys in full |
| `readerFixtureAdapter` | "starts with an empty outbox" | "gives each adapter its own state" |
| `articleToMarkdown` | "holds the cap when the non-content portion alone exceeds it" | the other cap tests |
| `feedHealth` | "exactly at the threshold", "one failure short" | the test that pins the threshold at 2 and checks 1 and 2 |
| `feedSeedLimit` | "is false for a subreddit listing", "returns everything when the feed has fewer entries" | the test that lists every address, and the short-feed test |
| `itemExtractionCache` | "degrades visibly, with a marker" | the cap test, which finds the marker by the same text |
| `opmlExport` | "generates byte-identical output twice" | the test that reverses the rows and compares |
| `redditCanonical` | "is idempotent", 3 `subredditOf` tests, "builds the canonical endpoint", and 4 rows | the rows for the same path. The code never reads the query. |
| `unreadSummary` | 4 tests that compared the exact shape of a query | the list tests, which run the query on rows and check which come back |

### Rows that take the same path as a row that stays (16)

`app-save` (1 of 2), `demoReading` "Full" (1), `feedActions` addresses (4 of 5, each one also in `redditCanonical`), `feedFetcher` self-closing guid (1 of 2) and wrong charset label (2 of 3), `pollJitter` (3), `redditHostClass` (4).

### Made shorter or stricter, not removed

- `feedSeedLimit`, `redditSchedule` and `feedActionsSubreddit` worked out the expected value with the function they test. The expected values are now written out.
- `touchAutoDismiss` compared two messages that differ in three ways. They now differ only in the one the test is about.
- `itemExtractionCache` no longer converts a 1 MB page to Markdown in the test of the size limit, and throws one odd error value where it threw three.
- `readerFixtureAdapter` waits on a fake clock. It took about 6 s and now takes about 0.5 s.
- `gate-suites`, `collection-taxonomy`, `demoData`, `opml`, `addFeedActions` and `articleToMarkdown` lost single lines that read a text, repeat another check or test the language.

## Left for #87

Three tests in `readerRetirement.test.ts` and one in `retirementTrace.test.ts` repeat a neighbour. They stay here because #87 replaces the code they test.

## Kept against the agents

| Test | Why |
| --- | --- |
| `outboxAuth`, a token with no prefix | Security. |
| `itemExtractionCache`, 2 hostile address rows and the style row; `articleToMarkdown`, the cap with a hostile address | Security. |
| `feedFetcherRebind`, "loopback is permitted" | It shows that the blocked cases are blocked for the right reason. |
| `devTrustedOrigins`, empty names | A security setting. |
| `redditCanonical`, trailing slash | A common way to paste the address. |
| `demoReading`, 3 shortcut rows for recently read | They run a different view. |
| `lane`, the container name for this checkout | It checks the real name, not an example. |

## Proof

**Code under `src`.** Two mutation runs (Stryker 10.3.0, on the old suite, every test run against each break) covered the modules whose tests were cut: 451 breaks in `redditCanonical`, `feedHealth` and `unreadSummary`, and 2,822 in 18 others (83 of those 2,822 were skipped by the tool). Of the breaks a test caught, none was caught only by a removed test. Limits: the run skips values set once at load, and two deep-nesting tests in `articleToMarkdown` were skipped because they do not run under the tool.

**Code under `scripts`, and tests that scan files.** I broke 11 rules by hand in a copy, one at a time: a plural `media`, a fifth lint rule, a gate name with a path, a lane rule with one variable missing, a residue baseline that never moves, a script that starts a child with no `runFromRepoRoot()`, per-lane names left in the list, a written-in default for `BASE_URL`, `MAILPIT_URL` and `SMTP_PORT`, and a second copy of the folder name. A test that stays went red each time.

## Numbers

### CI

Wall time is from the first job created to the end of `checks`. "Before" is the 29 fully green runs from 2026-12-29 14:00 UTC until this branch, all pull requests. "After" is 9 runs of commit `d8a839a`, started by hand one after the other on 2026-12-30. All 9 passed.

| Seconds | Before, median (range), n=29 | After, median (range), n=9 |
| --- | --- | --- |
| Whole run | 92 (81 to 106) | 78 (70 to 88) |
| Until the last job ends | 82 (71 to 95) | 69 (61 to 74) |
| Wait for a runner for `checks` | 7 (5 to 18) | 7 (5 to 14) |

The two sets ran on different days and the runners differ in speed, so part of the difference can be chance. The last commit puts 4 tests back, and is not in these runs.

Median job time in seconds, on the same runs:

| Job | Before | After |
| --- | --- | --- |
| request (1) | 71 | 53 |
| request (2) | 70 | 53 |
| request (3) | 60 | 61 |
| unit | 62 | 39 and 42, on two runners |
| app | 49 | 50 |
| build | 41 | 39 |
| lint | 31 | 30 |
| typecheck | 25 | 25 |

Most of the CI gain is not from the removed tests. The gates waited on the app's 2-second pause between two fetches from one host, because every test feed had the same host name. Now each feed has its own.

### The unit suite on this Mac

`CI=true`, 4 workers, 10 runs each, other work running on the machine both times.

| | Before (2,415 tests) | After (2,339 tests) |
| --- | --- | --- |
| Alone, 4 runs | 24.3 to 36.1 s | 19.1 to 30.9 s |
| Two at a time, 6 runs | 31.6 to 44.1 s | 23.8 to 25.9 s |
| Runs that failed | 2 of 10 | 0 of 10 |

Both failures were one fixed port (41877) that two runs wanted at the same time. The port is now picked by the system.

### CI runs that failed for no good reason

From 2026-12-04 to 2026-12-30: 160 runs, 169 attempts counting reruns. These red attempts were not caused by the change under test:

| Cause | Attempts | State |
| --- | --- | --- |
| `gate-poll` crash, seen on #49 (twice), #60 and #72 | 4 | A known flake, not counted against any test. #85 may have fixed it. |
| `gate-probe` time limit, seen on #54 and #71 | 2 | Fixed by #76. |
| `gate-kick-refresh` missed a 200 ms limit by 37 ms, seen on #46 | 1 | Fixed here. The gate now compares with the feed's own delay. |

So 7 of 169 attempts, about 4%. Three more red attempts on 2026-12-16 may belong here: a comment in `ci.yml` blames a refused Docker login that day, and I did not read those logs.
