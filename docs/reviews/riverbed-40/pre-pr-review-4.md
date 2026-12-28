# Pre-PR review: riverbed#40 Run the gates that nothing runs (adversarial, re-check of review 3)

**Branch:** `riverbed-40-unrun-gates` vs `origin/main` (merge-base `24f0dd5f74bac9ff29166216798431f9ed74015e`)
**Reviewed at:** HEAD `d729c2f98cd0fb5f5d7ef3fe1a44e6a5e33808c0` (riverbed#40 pre-PR review 3: record the remediation), no uncommitted changes, 35 files total, +1351 / −351
**Delta under review:** only the fixes for `docs/reviews/riverbed-40/pre-pr-review-3.md`, 3 files, +10 / −6:

- `d1fbbcb` riverbed#40 pre-PR review 3 finding 1: a slower machine turns gate-probe red with a correct app
- `5a7efc1` riverbed#40 pre-PR review 3 finding 2: a gate that ci.yml only mentions counts as one it runs

The closure table in review 3 names the same two commits.
**Reviewed against:** issue nick-vogel/riverbed#40, `CLAUDE.md`, and findings 1 and 2 of review 3
**Date:** 2026-12-28
**Reviewer:** Opus 5.6 (`claude-opus-5-6`; effort level not visible to the session), adversarial pass, re-check

## What was verified and how

Server runs used this lane's own server, Mailpit and database, with analytics pointed at `http://127.0.0.1:9/api`. "Parent" is the commit before each fix.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1: preserved repro on HEAD | `repro/probe-margin-latency.mjs`, one run each at 0, 60 and 120 ms of added delay | Closed: exit 0 at all three |
| Finding 1: control on the parent | The parent's `gate-probe.mjs` through the same repro, one run each at 0 and 60 ms | Exit 0 at 0 ms, exit 1 at 60 ms (probe 89.3 ms against a limit of 68.4 ms), so the repro still detects the defect |
| Finding 1: the fixed gate with no proxy | `node scripts/gate-probe.mjs`, 10 runs | 10 of 10 passed |
| Finding 1: regression, a probe that really costs more | The repro's proxy with extra time added only to a probe that carries a cursor, two runs each at +0, +10, +20 and +30 ms | No regression: the old and the new check gave the same answer in all 8 runs |
| Finding 2: preserved repro on HEAD | `node docs/reviews/riverbed-40/repro/gate-home-trailing-comment.mjs` | Closed: exit 0, both mentions return no gate, `ci.yml` gives nine gates |
| Finding 2: regression test the fix added | `node node_modules/vitest/vitest.mjs run scripts/lib/gate-suites.test.mjs` | 21 of 21 passed |
| Finding 2: regression, real workflow files | Parent and HEAD `gatesRunBy` on every committed version of the files in `.github/workflows` reachable from HEAD | No regression: 21 versions, no line gives a different answer |
| Whole unit suite on HEAD | `node node_modules/vitest/vitest.mjs run` | 126 files, 1730 tests, passed |
| Lint | `eslint` on the three changed files only | Passed |
| Not run | The other 14 request gates, `pnpm typecheck` and CI | Neither fix touches the other gates. CI has not been checked for this HEAD, which is 14 commits ahead of the pushed branch |

**Overall:** Both findings are closed, and neither fix broke something that worked. Nothing in this re-check blocks the PR.

## Prior-review closure

| Finding in review 3 | Fix | Verdict |
| --- | --- | --- |
| 1 (MEDIUM), an equal delay on every request turns `gate-probe.mjs` red | `d1fbbcb` | Closed, proved by execution |
| 2 (LOW), a gate that `ci.yml` only mentions counts as one it runs | `5a7efc1` | Closed, proved by execution |

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: an equal delay on every request. The probe was 9.8, 15.1 and 12.7 ms above the bare request at 0, 60 and 120 ms of added delay, against limits of 25.2, 32.1 and 32.4 ms.
- held: the check still catches a probe that costs more. With +10 ms on the probe alone, both the old and the new check passed. With +20 and +30 ms, both failed, and the plain `probe < summary` check stayed green. The added time stands in for a costlier probe, no app code was changed. The new limit is looser by half the bare request, 4.2 to 4.9 ms in these eight runs, so a probe that lands inside that band passes now and failed before. Review 3 declares that as intended.
- held: every workflow line this repo has ever committed on this history reads the same before and after the second fix.
- held: command forms that no workflow uses. `FOO=1 node scripts/gate-a.mjs`, a quoted command, and a gate after `&&` counted on the parent and do not count now. This follows the recorded decision that a command counts only where it starts the line or the `run:` value. A gate whose only home is such a line makes the homeless-gate test fail and name it, so the gate cannot go silent.

## Verdict

No proven break. Both fixes hold, with no regression found.

- **Merge blockers:** none.
- **Follow-ups:** none.
