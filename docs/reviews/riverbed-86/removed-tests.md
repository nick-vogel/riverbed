# riverbed#86: which tests went, which stayed, and why

The unit suite went from 2,415 tests to 2,350: 68 are gone and 3 are new. No file under `src` changed except tests.

## How each test was judged

1. **What it has caught.** I read the 160 CI runs from 2026-12-04 to 2026-12-30 and 203 failed test runs from the agent sessions on this machine (the first is from 2026-12-26). 131 of those 203 runs were a deliberate break or a test written before its fix. Counting both sources, 387 of the 2,415 tests were seen red at least once.
2. **What it can catch.** Small agents read every test beside the code it covers and marked it keep, trim or delete, with a reason. They marked 91 of the 2,415 for a cut. I read each of the 91 and kept 12 as they were ("Kept against the agents" below). I also cut a few that they had missed, mostly tests that only check that something is gone. A code review of the result then put 7 checks back ("Put back after review").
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

### Tests a library or itself, reads only text, or only checks that something is gone (17)

| File | Test | Reason |
| --- | --- | --- |
| `dev-launch` | the 3 tests in "the rejected alternative stays rejected" | One checked that a removed line is gone, one tested the pattern that looked for it, one read a comment. The first can still fail, if somebody adds that line again. |
| `lane` | "does not flag a bare read" (2), "does not flag prose" (Mailpit) | They tested that a pattern in the test file does not match too much. If it did, the scan that uses it would go red on the real scripts, which hold such lines. |
| `smtpPort` | "does not flag prose" | Same. |
| `unreadSummary` | "does not fire on a near-miss" | Same. |
| `with-env` | "runs no script through sops directly" | Only checks that something removed is gone. It can still fail, if somebody adds it again. |
| `Walkthrough` (video) | "shows the real article body, not the old placeholder" | Only checks that something removed is gone. "shows the article body exactly once" stays. |
| `eslint-config` | "ignores node_modules/" | ESLint ignores that folder by default. |
| `gate-setup` | "exits 1 on a throw after checks that held" | Node exits 1 on a throw by default. |
| `articleToMarkdown` | "proves the nesting bomb genuinely throws without the guard" | Tests the Turndown library alone. |
| `feedFetcherRebind` | "both fixture servers are actually up" | Tests the test's own servers. |
| `local-env` | "leaves the per-lane names out of the real list" | Compared a list with itself. |
| `residue-attribution` | "reports a different, wrong answer when the baseline does not advance" | Compared two results the test built itself. |
| `collection-taxonomy` | "makes every sweep entry state why" | Measured the length of a note nothing reads. |

### Repeats another test (35)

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
| `redditCanonical` | "is idempotent", 3 `subredditOf` tests, "builds the canonical endpoint", and 3 rows | the rows for the same path. The code never reads the query. |
| `unreadSummary` | 4 tests that compared the exact shape of a query | the list tests, which run the query on rows and check which come back |

### Rows that take the same path as a row that stays (16)

`app-save` (1 of 2), `demoReading` "Full" (1), `feedActions` addresses (4 of 5, each one also in `redditCanonical`), `feedFetcher` self-closing guid (1 of 2) and wrong charset label (2 of 3), `pollJitter` (3), `redditHostClass` (4).

### Made shorter or stricter, not removed

- `feedSeedLimit`, two tests in `redditSchedule`, `feedActionsSubreddit` and the floor test in `unreadSummary` worked out the expected value with the code they test. The expected values are now written out.
- `touchAutoDismiss` compared two messages that differ in three ways. They now differ only in the one the test is about.
- `itemExtractionCache` no longer converts a 1 MB page to Markdown in the test of the size limit, and throws one odd error value where it threw three.
- `readerFixtureAdapter` waits on a fake clock. It took about 6 s and now takes about 0.5 s.
- `articleToMarkdown`: the test of a table with no rows had 5 inputs and has 1. The code only asks for the first row, which is missing in all 5. A table with only a caption has its own test.
- `collection-taxonomy` no longer checks a note that nothing reads. `opml` no longer checks how JavaScript trims a space. `demoData` no longer checks that a string is a string. `addFeedActions` lost a row that takes the same path as another.

### Put back after review

The review broke rules that I had left with no test, so these are back: the 4 tests that show the scans for `BASE_URL`, `MAILPIT_URL`, `SMTP_PORT` and the ungrouped-folder name can find something, the row for `wiki.rss` in `redditCanonical`, the reason each manual gate must give in `gate-suites`, and the check in `demoData` that no body is empty.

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

**Code under `src`.** Two mutation runs (Stryker 10.3.0, on the old suite, every test run against each break) covered the modules whose tests were cut: 451 breaks in `redditCanonical`, `feedHealth` and `unreadSummary`, and 2,822 in 18 others (83 of those 2,822 were skipped by the tool). Of the breaks a test caught, none was caught only by a removed test. Limits: the run skips values set once at load. Three of the tests that only look for removed lines have no code to break. Two deep-nesting tests in `articleToMarkdown` were skipped because they do not run under the tool.

**Code under `scripts`, and tests that scan files.** I broke 11 rules by hand in a copy, one at a time: a plural `media`, a fifth lint rule, a gate name with a path, a lane rule with one variable missing, a residue baseline that never moves, a script that starts a child with no `runFromRepoRoot()`, per-lane names left in the list, a written-in default for `BASE_URL`, `MAILPIT_URL` and `SMTP_PORT`, and a second copy of the folder name. A test that stays went red each time. The review broke more rules in the same way, and what it found is under "Put back after review".

## Numbers

### CI

Wall time is from the first job created to the end of `checks`. "Before" is the 29 fully green runs from 2026-12-29 14:00 UTC until this branch. "After" is 14 runs started by hand one after the other on 2026-12-30: 9 of commit `d8a839a`, 1 of `c37a281` and 4 of `8d5c174`. All 14 passed.

| Seconds | Before, median (range), n=29 | After, median (range), n=14 |
| --- | --- | --- |
| Whole run | 92 (81 to 106) | 80.5 (70 to 96) |
| Until the last job ends | 82 (71 to 95) | 68.5 (61 to 74) |
| Wait for a runner for `checks` | 7 (5 to 18) | 6.5 (5 to 21) |

The two sets ran on different days and the runners differ in speed, so part of the difference can be chance. The first 9 runs had 2,339 tests and the other 5 had 2,350.

Median job time in seconds, on the same runs:

| Job | Before | After |
| --- | --- | --- |
| request (1) | 71 | 53 |
| request (2) | 70 | 55 |
| request (3) | 60 | 59.5 |
| unit | 62 | 38.5 and 41, on two runners |
| app | 49 | 50.5 |
| build | 41 | 39 |
| lint | 31 | 30.5 |
| typecheck | 25 | 24 |

The gain comes from three changes, and little of it is from the removed tests:

- The gate step of the three request jobs took 32, 33 and 23 s before and 18, 21 and 21 s after (medians, same runs). `gate-poll`, `gate-opml` and `gate-post-limit` served all their feeds from one host name, and the app leaves 2 seconds between two fetches from one host. Each feed now has its own name.
- The unit tests run on two runners. The test step alone took 50 s on one.
- The API routes compile while the server starts. The seed step after it went from 9, 7 and 7 s to 5, 5 and 5.5 s. The start itself did not get faster, so the gain is a few seconds at most.

### The unit suite on this Mac

`CI=true`, 4 workers, 10 runs each, other work running on the machine both times.

These are from commit `d8a839a`, with 2,339 tests. The branch now has 2,350.

| | Before (2,415 tests) | After (2,339 tests) |
| --- | --- | --- |
| Alone, 4 runs | 24.3 to 36.1 s | 19.1 to 30.9 s |
| Two at a time, 6 runs | 31.6 to 44.1 s | 23.8 to 25.9 s |
| Runs that failed | 2 of 10 | 0 of 10 |

Both failures were one fixed port (41877) that two runs wanted at the same time. The port is now picked by the system. Seven gates still serve on a fixed port: `analytics`, `feed-health`, `feeds-add`, `kick-failure`, `kick-outcome-latency`, `kick-quiet` and `refresh`. `gate-refresh` says why: a stable address uses the same feed row on every run. Two worktrees that run one of these at the same moment can still collide.

### CI runs that failed for no good reason

From 2026-12-04 to 2026-12-30: 160 runs, 169 attempts counting reruns. These red attempts were not caused by the change under test:

| Cause | Attempts | State |
| --- | --- | --- |
| `gate-poll` crash, seen on #49 (twice), #60 and #72 | 4 | A known flake, not counted against any test. #85 may have fixed it. |
| `gate-probe` time limit, seen on #54 and #71 | 2 | Fixed by #76. |
| `gate-kick-refresh` missed a 200 ms limit by 37 ms, seen on #46 | 1 | Fixed here. The gate now checks that the kick answers before the feed can, which takes 1 s. It no longer checks the 200 ms that AC 13 of `docs/specs/riverbed-background-poll-refresh.md` asks for. |

So 7 of 169 attempts, about 4%. Three more red attempts on 2026-12-16 may belong here: a comment in `ci.yml` blames a refused Docker login that day, and I did not read those logs.
