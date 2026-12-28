# Pre-PR review 2: riverbed#35 Fix gate checks that can't fail, part 2 (re-check)

**Branch:** `riverbed-35-gate-checks-2` vs `origin/main` (merge-base `d3c837d9497f33a6229a5afd27f0fa74293e143d`, `Merge pull request #17 from nick-vogel/ci-node-modules-cache`)
**Reviewed at:** HEAD `93ef8cade0afed4e21c114ae85139d21e05dcca5` (`riverbed#35 pre-PR review 1: record the remediation`) + 0 files with uncommitted changes, 0 untracked files, 30 files total, +645 / -122
**Delta under review:** the fixes for `docs/reviews/riverbed-35/pre-pr-review-1.md` only, 9 gate scripts, +61 / -33. The commit list matches that doc's closure table:

- `551b95c` riverbed#35 pre-PR review 1 finding 1: make both dedupe checks read a full fetch
- `14cff43` riverbed#35 pre-PR review 1 finding 2: ask the server whether logout ended the session
- `d42afcb` riverbed#35 pre-PR review 1 finding 3: prove the thing was there before saying it is absent or last
- `4e4ed3b` riverbed#35 pre-PR review 1 finding 4: report a missing row by name instead of crashing

**Reviewed against:** findings 1 to 4 of `pre-pr-review-1.md`. Findings 5 to 8 were deferred there and are out of scope.
**Date:** 2026-12-28
**Reviewer:** 1 reader, no sub-agents (Claude Opus 5.6), run with `--recheck`

## What was verified and how

"Old" is the gate code at `389f5bf`, the parent of the first fix. "New" is HEAD. For findings 2, 3 and 4 the changed block was cut out of each version of the real file and run on the same inputs, in a temporary folder that is now deleted.

| Check | Method | Result |
| --- | --- | --- |
| Preserved repros | All three files in `repro/` run at HEAD | same output as review 1: Ars and xkcd answer 304 on a second read, a session survives a refused delete, an unbounded read throws. They show the original causes and do not import the gates |
| Finding 1 | Read `scripts/gate-poll.mjs`, `fetchFeed` and the insert loop in `src/lib/pollFeeds.ts` | with no validators the request is unconditional, so every item reaches the insert, and the new 200 check proves it did |
| Finding 1, live break | **Not rerun.** The closure table reports 20 -> 20 before and 20 -> 40 after with an unstable `guidHash` | taken from the table, consistent with the code |
| Finding 2 | Old and new block against the installed Better Auth over HTTP | normal logout: both pass. Refused session delete: old passes, new fails. Logout that does nothing: both fail. 429 after logout: old passes, new fails |
| Finding 3, read-time | Old and new block on a page with a row, no rows, and a row showing a read-time | no rows: old passes, new fails. The other two agree |
| Finding 3, swipe | Old and new block with Next disabled and enabled | middle row: old passes, new fails. Last row: both pass |
| Finding 3, video | Old and new block with the own file, no file, and both files requested | no file: old passes, new fails after 8 seconds. The other two agree |
| Finding 3, homepage | Old and new block with the page restored, an error page, no homepage before, and the fixture left behind | error page: old passes, new fails. The other three agree |
| Finding 3, two deletions | Read | the scrolled case in `gate-sheet.mjs` and the count check in `gate-optimistic-mark.mjs` are still there, and so is the focus-return check |
| Finding 4 | Old and new `openReader`, row read and Case H check on three pages | nothing left, or a feed with no rows: old crashes, new prints `FAIL: Case H: a target row is present` and goes on. With a row: both pass |
| Types, lint, syntax | `pnpm typecheck`, `npx eslint` and `node --check` on the 9 files | clean |
| Script unit tests | `pnpm exec vitest run scripts` | 17 files, 400 tests passed |
| The 9 gates, live | **Not run here.** This lane's server and Mailpit are down, and a review starts no infrastructure | the closure table reports all of them passing |
| App behaviour | `git diff d3c837d..HEAD -- src` | empty |

**Overall:** All four findings are closed, and no fix broke a check that worked. The one limit is that the full gates were not run live in this pass.

## Prior-review closure

Fully fixed: 4 (findings 1 to 4). Partially fixed: 0. Untouched: 4 (findings 5 to 8, all LOW, deferred on purpose). None was closed only by editing a comment or a doc.

| Finding | Verdict | Regression check |
| --- | --- | --- |
| 1, polling dedupe | closed | none found. xkcd keeps its 304 check, and its two count checks were dropped on purpose. Runs 3 to 6 read nothing the fix changed |
| 2, logout | closed | none found. A working logout still passes, and `signOut` waits for the server before it moves to `/login`, so the read cannot come too early |
| 3, six weak checks | closed, all six | none found. Every input that passed correctly before still passes |
| 4, Case H row | closed | none found. All 14 reads use the bounded helper, and the `!==` comparisons and `if` guards are intact |

## Approach decisions

Carried forward from review 1 without change. The fixes follow all five.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `openReader` waits 5 seconds for the feed click where it used to wait 30: a miss is a named failure and the gate still exits red, so no break can hide. The page has already gone quiet before the click.
- `openReader` continues after a failed click, so later reads could see another feed's rows: the gate's user subscribes to the fixture feed only, and the failure is already counted.
- Next is also disabled when the sheet cannot place its article in the list: the swipe check still compares the article id too.
- The homepage status is read before the `try` block: nothing has been changed at that point, so there is nothing to restore if it throws.

## Minor / nits

None.

## Test quality

Unit tests added: 0, so the base-checkout audit does not apply. Each repaired check in findings 2, 3 and 4 was seen to fail on the broken input its old version passed. The finding 1 check was judged by reading, with its live proof taken from the closure table.

## Before opening the PR

- **CI readiness:** typecheck, lint and the script tests pass here. HEAD is 6 commits ahead of `origin/riverbed-35-gate-checks-2`, so CI has not seen the fixes.
- **Commit hygiene:** add this doc.
- **Likely reviewer asks:** review 1 asked for a corrected `optimistic-save` row in the PR's break table. This pass did not read the PR body.

## Verdict

**Ready to merge as far as review 1 goes**, once the 6 commits are pushed and CI is green. No finding blocks it. Findings 5 to 8 of review 1 remain open as LOW follow-ups.
