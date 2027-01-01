# Pre-PR review: riverbed#145 re-check of the fixes for review 1

**Branch:** `riverbed-145-sidebar-edits` vs `origin/main` (merge-base `d060dbe7414376086a55c56a356db27fb259a82d`, `Merge pull request #169 from nick-vogel/notes-as-words`)
**Reviewed at:** HEAD `229984d2c9accec9be717cffbac969ca3d3c8ac0` (`riverbed#145 pre-PR review 1: closure table`), 0 files with uncommitted changes, 0 untracked files
**Re-checked doc:** `docs/reviews/riverbed-145/pre-pr-review-1.md`, added in `531c71ad58726033fef3cf81c1e4f43301485744`
**Scope:** the two fix commits only, 3 files, +54 / -10. The closure table names the same two.
- `be9628a081369213537ddc0f83f7ddad2d20a9e2` `riverbed#145 pre-PR review 1 finding 1: the source gate counts the new sidebar read`
- `49d9623d86a0945adccc9535221900ae42487c05` `riverbed#145 pre-PR review 1 finding 2: a new feed shows in the sidebar while a feed or folder is selected`

**Reviewed against:** findings 1 and 2 of review 1, as that doc states them
**Date:** 2027-01-01
**Reviewer:** 1 reader, no agents (`--recheck`)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Finding 1's proof | `node scripts/gate-optimistic-sources.mjs` | Pass, exit 0. It derives 25 transports, `fetchSidebar` among them |
| Finding 2's preserved repro | `pnpm exec vitest run --config docs/reviews/riverbed-145/repro/review-1.vitest.config.ts --root . -t "an added feed"` | Pass, 3 of 3 |
| The other preserved repros | The same config with no filter | 4 of 8 red. All 4 belong to findings 3, 4 and 5, which the closure table marks as not fixed |
| Finding 2's regression tests | `pnpm exec vitest run src/app/_frontend/readerManageFeeds.test.tsx` | Pass, 28 of 28 |
| The same tests without the fix | HEAD's test file on `49d9623^`, in a scratch worktree | 4 of 28 red: the added feed and the imported file, each with a feed and with a folder selected |
| Regression check on `49d9623` | A temporary stubbed probe on `49d9623^` and on HEAD: 2 ways to add, 3 selections, 6 conditions (normal, and a failed or unanswered read), 36 cases | No regression. See Reviewed and Dismissed for the one difference in the message |
| Counts on screen | The same probe, with a newer count on the server for a feed already shown | The count already on screen stays, as review 1's Approach decisions require |
| Typecheck and lint | `pnpm typecheck`, `pnpm lint` | No findings |
| Tests around the changed files | `pnpm exec vitest run src/app/_frontend scripts/lib` | Pass, 1,151 of 1,151 in 65 files |
| The rest of the unit suite | None | Not run: no fix touches it. CI runs it |
| Browser gates, including `gate-manage-feeds`, `gate-feeds-add` and `gate-opml` | None | **Not run:** they need a dev server and a browser |
| CI | `gh pr list` | No PR for this branch yet |

**Overall:** Both fixes close their findings, and neither breaks anything that worked. The branch can go to a PR.

## Prior-review closure

| Finding | Verdict |
| --- | --- |
| 1, the source gate expects 24 transports (MEDIUM) | **Closed.** The count is 25, and the list in the comment matches what the gate derives. The derivation and its three checks are unchanged |
| 2, an added feed does not show with a feed or folder selected (MEDIUM) | **Closed.** Both sites have the light read, for one feed and for an OPML import. `listRead` is still first, so the "Refresh to see" wording still follows the list read alone. Both comments are corrected, and the two `onTick` handlers are unchanged, as the brief asked |
| 3 to 7 (LOW) | **Open**, as the closure table says. Finding 3 now also covers the two sites of finding 2, as its brief already lists |

## Confirmed Issues

None.

## Reviewed and Dismissed

- The "Feed added." and "Import complete." messages now also wait for the light sidebar read when a feed or folder is selected. In the probe, a light read that never answers leaves the loading message up, and on `49d9623^` the message finished. The folder list read in the same wait already holds the message in the same way on both sides, and a failed light read does not hold it. This comes with the fix that review 1 recommended.
- A feed seen first with 0 unread, by an edit made during an import, would keep that 0 after the import. The probe shows it when the stub raises the count between the two reads, and the feed is not listed before the fix either. An import does not do that to its own feeds: `addFeedForUser` stores a new feed's articles before it creates the subscription (`src/lib/feedActions.ts`).

## Test quality

- **Tests added by the fixes:** 6, in one `describe.each`.
- **Green without the fix:** 2, the two cases with All selected. Keep them: they are the control for the view that already worked, and they fail if the list of All stops bringing the sidebar.
- **Tautology shapes found:** 0. The expected sidebar is written out and read from the rendered page.

## Before opening the PR

- **Run first:** `pnpm gate gate-manage-feeds` with the lane's server up. The branch adds a block to it, and neither review ran it.
- **Commit hygiene:** this doc is the only new file.

## Verdict

**Ready to open a PR, with follow-ups.** Both MEDIUM findings are closed, with 0 regressions. Findings 3 to 7 of review 1 are LOW and stay open as follow-ups. Findings 4 and 5 go together.
