# Pre-PR review 2: riverbed#30 re-check of the review 1 fixes

**Branch:** `riverbed-30-finished-scripts` vs `origin/main` (merge-base `2679983b3bb3dacdb4dd9fbbeb12afe4a2d4dae3`, "Merge pull request #24 from nick-vogel/riverbed-22-derived-state-effects")
**Reviewed at:** HEAD `9748009a42d6da097a231c8ff3f907e3c1547e26` ("riverbed#30 pre-PR review 1 remediation record") + 0 files with uncommitted changes, 0 untracked files, 65 files total, +439 / −1371
**Re-checked doc:** `docs/reviews/riverbed-30/pre-pr-review-1.md`
**Delta under review:** the two fix commits for that doc, and nothing else. They match its closure table.
- `e72b699915057d29e3c5f40f44a9be2782a5b5c4` riverbed#30 pre-PR review 1 finding 2: the module boundary gate did not notice a reader module leaving the shared folder
- `40f74e01d41f007290d2d9d161fa315f86bc35ef` riverbed#30 pre-PR review 1 finding 1: no gate checked that an unread item stays out of Recently Read

**Reviewed against:** `nick-vogel/riverbed#30`, and the findings and briefs in review 1
**Date:** 2026-12-28
**Reviewer:** Claude (Opus 5.6), one reader, no agents (re-check)

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Finding 1, as committed | `node scripts/gate-read-model.mjs` in a scratch worktree at HEAD, with its own server, Mailpit and database | Pass, 10 of 10 assertions |
| Finding 1, rule removed | The same gate in a second scratch worktree, with `{ readAt: { exists: true } }` deleted from `src/app/app-reader.recently-read.ts` | Fails on one assertion only: "an item marked unread again is not in Recently Read" |
| Finding 1, parent side | The gate as it was at `40f74e0^`, against the server with the rule removed | Pass. So the old gate missed the fault and the new one catches it |
| Finding 2, repro at HEAD | `sh docs/reviews/riverbed-30/repro/boundary-drops-a-module.sh` | `CAUGHT`, exit 0 |
| Finding 2, repro at the parent | The same script with the argument `e72b699^` | `NOT CAUGHT`, exit 1 |
| Finding 2, each required row | The gate run 12 times through `READER_MANIFEST`, with one required row dropped each time | AC 1(e) fails all 12 times and names the dropped file |
| Finding 2, the list itself | `REQUIRED_MODULES` compared with the 12 paths in the phase file the base gate read | Identical |
| Finding 2, real tree | `node scripts/gate-module-boundary.mjs` | Pass, every AC |
| `scripts/gate-retirement.mjs` | Read the diff, plus `node --check` | One comment line changed, and the new text is correct |
| Repo checks at HEAD | `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run`, `node scripts/gate-emdash-oracle.mjs` | All pass. Unit suite: 122 files, 1738 tests. Lint does not cover `scripts/**/*.mjs` |
| Other browser gates, `pnpm gate:reader`, `pnpm gate:demo` | Outside a re-check | Not run |

**Overall:** Both fixes close their findings, and neither broke anything that worked. Nothing new was confirmed.

## Prior-review closure
- **Fully fixed: 2.** Findings 1 and 2, both MEDIUM.
- **Partially fixed: 1.** Finding 5 (LOW): the `gate-retirement.mjs:200` entry is done. The other entries are not worked.
- **Untouched: 2.** Findings 3 and 4 (LOW), deferred by the closure table. `MONGO` is still unused in `scripts/gate-waitlist.mjs:8`, the three `mode` bodies are still in `scripts/access-matrix.mjs`, and `clearToasts` is still in `scripts/gate-swipe-feedback.mjs`.

## Approach decisions
Both fixes follow the decisions in review 1. None was added or overturned.

## Confirmed Issues
None.

## Needs Further Investigation
Items A and B of review 1 stay open. They are not repeated as findings here.
- **A:** whether `scripts/migrate-layout-article.mjs` is finished too. Review 1 gives the dry run that settles it.
- **B:** whether the other changed browser gates still pass. `gate-read-model.mjs` is now proved on a live lane. The rest are not.

## Reviewed and Dismissed
- The new unread step could disturb the bulk check after it: it does not. The bulk check asserts only on its own new item, and it passed in both live runs.
- The new absence check could pass on an empty answer: it cannot. The line before it asserts the same item is in the same list, and the unread call is asserted to return 200.
- The restored AC 1(e) has no guard against an empty list, which the base version had: the list is now a constant, so it cannot parse to nothing. Review 1 dropped the guard on purpose.

## Test quality
The fixes add 4 gate assertions: 3 in `gate-read-model.mjs` and 1 in `gate-module-boundary.mjs`. Both rules under test were shown to go red. Tautology shapes found: 0.

## Before opening the PR
- **CI readiness:** typecheck, lint, the unit suite and the two static gates above pass.
- **Commit hygiene:** commit this doc.
- **Still owed from review 1:** one live `pnpm gate:reader` run plus the changed gates outside that suite (item B), and a decision on Finding 3, which is also the issue's second acceptance criterion.

## Verdict
**The re-check passes.** Findings 1 and 2, which held the PR back in review 1, are closed with no regression. This verdict covers the two fixes only. The issue's second criterion is not met while Finding 3 is open, so fix it or narrow the criterion, and run the changed browser gates on a live lane before the PR.
