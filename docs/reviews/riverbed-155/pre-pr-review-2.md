# Pre-PR review: riverbed#155 fixture feed ports per worktree (adversarial)

**Branch:** `riverbed-155-fixture-ports` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`, Merge pull request #152)
**Reviewed at:** HEAD `0fd134948afa39b1a7694d4266ab58b2024461a7` (riverbed#155 pre-PR review 1: record the gate run), no uncommitted changes, 13 files total, +255 / −15
**Reviewed against:** issue nick-vogel/riverbed#155 and `CLAUDE.md`. No brief. The prior review doc was not read.
**Date:** 2027-01-01
**Reviewer:** Claude Opus 5.6 (high effort), adversarial pass

## What was verified and how

The gates ran against this lane's own server (3067), Mailpit and database, while a separate process
held 127.0.0.1 ports 39281, 39282, 39284, 39285, 39286, 39288 and 39291 and logged each request.

| Check | Method | Result |
| --- | --- | --- |
| Setup: unit tests | `pnpm exec vitest run scripts/lib/lane.test.mjs scripts/lib/collection-taxonomy.test.mjs` | 114 of 114 passed |
| 1. Each gate runs while its old port is held | `pnpm gate` with all seven gates, one after the other | held: 6 of 7 passed in the first run. `gate-analytics` failed there on a page-view count and passed in 2 of 2 reruns. See below |
| 2. Traffic still goes to an old port | request log of the process holding the seven ports | held: 0 requests |
| 3. Port clash between any two gates of any two offsets | script over the ports read from the gates' source, for all 200 offsets | held: 1,400 distinct ports, highest 43271 |
| 4. The port moves with cwd, `GIT_DIR` or the lane variables | script run from three folders and with a part set and a full set of variables | held: 40621 each time |
| 5. A second run makes a second feed | `pnpm gate gate-refresh` again, feed ids compared | held: same id, 3 items |
| 6. Clean-up misses a feed on a new port | fixture predicates over all 1,400 ports, then a dry run of `scripts/purge-gate-residue.mjs` | held |
| 7. The `gate-kick-quiet` clean-up pattern matches another gate's feed | its pattern against every other port | held: 0 cross matches |
| 8. Real worktrees that share an offset | offsets of the 44 worktrees on this machine, then a second server on one lane's port | held: the second server refuses to start |
| 9. A folder name no lane can derive, with all three variables set | `requireLane()` from base and from head in such a folder | held: both throw the same refusal first |
| 10. The unit test accepts too small a step | clash count for steps 1, 5, 10, 11, 12 and 20 | held: 1, 5 and 10 clash, so the test's uniqueness check would fail |
| 11. Assertions changed | changed lines of the seven gates | cleared |
| 12. Bind failure names the wrong port | read the seven error messages | cleared |
| 13. Old feed records on 392xx ports | read the clean-up rule | cleared |
| 14. Port range meets the system's own | read the system setting and the test | cleared |
| 15. The same gate twice at once in one worktree | read | cleared |
| 16. The same gate live in two worktrees at once | none | not run |

**Overall:** No attack produced a wrong result caused by this branch. Each of the seven gates
completed with its old port held by another process. The one failed gate run was on a step that does
not use the fixture port, and its cause was not found.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: each gate with its old port held. First run: `gate-refresh`, `gate-kick-quiet`, `gate-kick-outcome-latency`, `gate-kick-failure`, `gate-feeds-add` and `gate-feed-health` passed. `gate-analytics` failed one assertion, "clicking through to /blog/save-with-why: exactly one page view beacon in total" (got 2), then passed in both reruns with the ports still held. That step runs before the gate submits its fixture feed (`scripts/gate-analytics.mjs:829`), and the fixture step passed in all three runs. The cause of the extra page view is not known. The base version was not run, so this is not shown to be pre-existing.
- held: requests to an old port. The holder logged 0 across all gate runs, so no address was left behind.
- held: port clashes. 7 gates by 200 offsets gives 1,400 distinct ports, 39281 to 43271.
- held: stability of the port. Same value from the repo, from `/`, and from the main checkout with `GIT_DIR` set, and with one or all three lane variables set.
- held: feed reuse. `gate-refresh` ran twice and kept one feed record with the same id.
- held: clean-up. Every one of the 1,400 addresses matches the feed rule (`url` and `canonicalUrl`) and the item rule. The dry run ran without error and listed 8 fixture feeds. `--apply` was not run.
- held: the `gate-kick-quiet` clean-up pattern has no end anchor, and it still matches none of the other 1,399 addresses.
- held: worktrees that share an offset. 5 of the 44 worktrees here do (three on offset 110, two on 45), so they also share fixture ports, and the letter of "each worktree gets its own port" is not met for them. They share the app port too (3110 and 3045), and a second server on a taken port exits with "Port 3067 is already in use" (tried on this lane's port). All seven gates need their own server, so the fixture clash is never reached. The 199-offset limit is on the base and this branch does not change it.
- held: a folder name that cannot be a lane. `requireLane()` already refuses it on the base, before the new call is reached, so the branch adds no new refusal.
- held: the unit test's strength. A step of 1, 5 or 10 makes ports clash, which its uniqueness check rejects. This was computed, the test itself was not mutated.
- cleared: changed assertions. In the seven gates the diff holds only the import, the port constant and one comment.
- cleared: bind failure messages. All seven `could not bind` messages print `FIXTURE_PORT`, so they name the derived port.
- cleared: feed records left by older runs on 392xx ports. `scripts/lib/collection-taxonomy.mjs`, `FIXTURE_HOST_RULES`, matches the loopback host on any port, so the clean-up tools still claim them.
- cleared: overlap with system-assigned ports. They start at 49152 on this Mac, above the highest fixture port (43271), and `scripts/lib/lane.test.mjs` pins that limit.
- cleared: the same gate twice at once in one worktree. Both copies want one port, as on the base. The ticket asks for separation between worktrees only.
- not run: the same gate live in two worktrees at once. It would need a run inside another session's worktree and database. Holding the old ports covers the ticket's own criterion, and attack 3 covers the port separation.

## Verdict

No proven break. Nothing here blocks the merge.
