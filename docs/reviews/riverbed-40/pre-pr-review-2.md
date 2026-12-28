# Pre-PR review: riverbed#40 re-check of the fixes for review 1

**Branch:** `riverbed-40-unrun-gates` vs `origin/main` (merge-base `24f0dd5f74bac9ff29166216798431f9ed74015e`, `Merge pull request #36 from nick-vogel/riverbed-34-gate-checks-1`)
**Reviewed at:** HEAD `c5d0174b72a1ea6ea9ab5f649fd900ff3bce8a3f` (`riverbed#40 pre-PR review 1: record the remediation`) + 0 files with uncommitted changes, 0 untracked files
**Re-checked doc:** `docs/reviews/riverbed-40/pre-pr-review-1.md`, added in `b52e168` (`riverbed#40 pre-PR review 1`)
**Scope:** the five commits whose subject has `pre-PR review 1 finding`:

- `b786385` finding 1: running the request suite makes the reader suite fail for an hour
- `ca5da32` finding 2: changing the number of CI runners can skip gates silently
- `cfd42c4` finding 3: the demo suite's --list accepts a GATE_ONLY typo
- `1dba4e7` finding 4: GATE_ONLY with --shard gives a false reason
- `9625b2f` finding 5: five comments no longer match the code

**Differs from the closure table:** the table also names `b8405ae` for item A. Its subject says `item A`, not `finding`, so it is outside this list and got no before and after run here. Its unit test passes in the full suite.
**Reviewed against:** `nick-vogel/riverbed#40` and the findings of review 1
**Date:** 2026-12-28
**Reviewer:** 1 reader, no agents (Claude Opus 5.6), run with `--recheck`

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Finding 1, preserved repro | `repro/magic-link-allowance.mjs`, plain and with `--cleared` | 429 and no mail, then 200 and mail. It shows the cause and does not read the gates |
| Finding 1, `gate-a-methods.mjs` | Live on this lane, after `gate-c-limits` through the request suite each time. The parent's file, then HEAD's | parent: exit 1, no "Check your email". HEAD: exit 0, all 7 checks |
| Finding 1, `gate-b-flag.mjs closed` | Live, server started with `REGISTRATION_OPEN=false`, after `gate-c-limits` spent the allowance | parent: its magic-link send got 429, so the check proved nothing. HEAD: 200 and no mail |
| Finding 1, reader suite order | `gate-reader-suite.mjs --list` | 75 members, `gate-a-methods.mjs` still first |
| Finding 1, other senders | Searched `scripts/gate-*.mjs` for magic-link sends | four files, and all four now clear the counters |
| Finding 2 | `pickShard` over `REQUEST_GATES` with the divisor equal to the runner count, 1 to 5 runners | 15 of 15 each time |
| Finding 2, in CI | **Not run.** The fixes are not pushed: PR #41 is still at `66d3e47` | the next CI run must show `1/3`, `2/3`, `3/3` with 5 of 5 each |
| Finding 3 | `GATE_ONLY=typo` with `--list`, live on this lane | parent: exit 0. HEAD: exit 1, `matches no gate in scripts/` |
| Finding 3, regression | Full `--list` on both sides, and `GATE_ONLY=gate-demo-shell --list` on HEAD | the same 16 members, and the one match |
| Finding 4, its test | HEAD's `gate-suites.test.mjs` against the parent's module | 1 of 19 red, the new test for a gate in another shard |
| Finding 4, regression | `runMembers` with `--list` on both sides, 112 combinations of members, shard and `GATE_ONLY` | 7 differ, all of them the false reason replaced by the true one. Every exit code is the same |
| Finding 5 | Each new text read against the code it describes | all five are correct |
| Types and lint | `pnpm exec tsc --noEmit`, `pnpm exec eslint .` | no findings |
| Unit suite | `pnpm exec vitest run` | 126 files, 1728 tests passed |
| Merge with `origin/main` | `git merge-tree`, 28 commits ahead | clean |
| The full request, reader, demo and site suites | **Not run.** This re-check ran only the gates the fixes changed | the remediation reports the request suite at 15 of 15 |

**Overall:** All five findings are closed in the code, and no fix broke something that worked. Finding 2 still needs its proof from the next CI run, because only GitHub fills in the runner count.

**A mistake in this run:** the first attempt at the before side ran in scratch copies that resolved to the main checkout's lane, `riverbed` on port 3000. The old `gate-a-methods.mjs` and `gate-b-flag.mjs`, and the old demo suite's `--list` twice, ran against that server at about 14:41 local time. Those results are not used above, and the before side was run again on this lane.

- **Left in the main dev database:** the accounts `gate-a-otp-1798486886516@riverbed.test`, `gate-a-link-1798486886516@riverbed.test` and `gate-b-closed-1798486898538@riverbed.test`, with their sessions and counters. Nothing was deleted there, because another job's gate rows are in the same database.
- **Not known:** whether that server carried the production analytics address. `gate-a-methods.mjs` opens the sign-in and reader pages in a browser, so a few page views may have been sent. The server had stopped before this could be read.

## Approach decisions

The five decisions in review 1 stand. The fixes follow them.

## Prior-review closure

Fully fixed in the code: 5 of 5. Partially fixed: 0. Untouched: 0. Finding 5 was about comments, so it is the only one closed by editing text.

## Confirmed Issues

None.

## Test quality

The five commits add 2 tests, both in `scripts/lib/gate-suites.test.mjs`. One goes red against the parent. The other, a `GATE_ONLY` match listed from the shard that holds it, passes on both sides and guards behaviour that must stay. Findings 1 and 3 have no unit test: their proof is the gates themselves, run live.

## Before opening the PR

- **CI readiness:** PR #41 is open and green at `66d3e47`, which is before these fixes. Push, then read the three `Request-only gates` steps.
- **Commit hygiene:** commit this doc.

## Verdict

**Ready to merge once CI is green on the pushed fixes and its three `Request-only gates` steps show `1/3`, `2/3` and `3/3` with 5 of 5 each.** No finding blocks it.
