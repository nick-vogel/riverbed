# Pre-PR review: riverbed PR 25, manual staging deploy workflow (re-check of review 1)

**Branch:** `infra/staging-workflow` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`, "Merge pull request #14 from nick-vogel/ci-unit-test-workers")
**Reviewed at:** HEAD `6d43c5e320faa0e27e631241ae5e7b391f0a8478` ("infra/staging-workflow pre-PR review 1: record the remediation of findings 1 and 2") + 0 files with uncommitted changes, 0 untracked
**Re-checked doc:** `docs/reviews/infra/staging-workflow/pre-pr-review-1.md`
**Delta under review:** the two fix commits after `e208d05` ("infra/staging-workflow pre-PR review 1"), both in `.github/workflows/staging.yml`, and nothing else:
- `1edaa6b` "infra/staging-workflow pre-PR review 1 finding 1: a redirect from the webhook was reported as a staging deploy" (+8 / −2)
- `127931d` "infra/staging-workflow pre-PR review 1 finding 2: the ref being built could read the job token" (+1 / −0)

The commit search and the doc's closure table name the same two commits.

**Reviewed against:** findings 1 and 2 of the re-checked doc, and the brief for PR 25 (`~/.claude/state/review-pass/riverbed-infra-staging-workflow-brief.md`). No issue is linked to this branch.
**Date:** 2026-12-28
**Reviewer:** 1 reader, no subagents (Claude Opus 5.6), in a fresh session

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Finding 1 repro, before the fix | `repro/webhook-non-2xx.sh` on `1edaa6b^:.github/workflows/staging.yml` | Exit 1, as expected: 301 and 302 pass, and a failed connection prints the host |
| Finding 1 repro, at HEAD | `bash docs/reviews/infra/staging-workflow/repro/webhook-non-2xx.sh` | Exit 0: all 7 cases correct |
| Finding 2 repro, before the fix | `repro/token-in-build-context.sh` on `127931d^:.github/workflows/staging.yml` | Exit 1, as expected: the fake token is readable in the build |
| Finding 2 repro, at HEAD | `bash docs/reviews/infra/staging-workflow/repro/token-in-build-context.sh` | Exit 0: no token in the build |
| Finding 2, the action itself | Read `actions/checkout` at the pinned SHA. `src/git-source-provider.ts:278-284` calls `removeAuth()` in the cleanup block when `persist-credentials` is false, and the shipped `dist/index.js:1513-1515` has the same branch | The setting does what the repro assumes |
| Regression, webhook step | The step's real script from `1edaa6b^` and from HEAD, run with `bash -e` against one local server: 200, 201, 204, 301, 307, 401, 404, 500, 503, a dropped connection, an unknown host, an empty secret, and an answer after 65 seconds. An answer after 20 seconds was run at HEAD only | No regression. See the comparison below |
| Regression, checkout | Read every later step, `Dockerfile`, `.dockerignore`, `package.json` and `vite.config.ts` for git use, and looked for submodules and LFS | None found. No later step needs the stored credentials |
| Workflow lint | `actionlint .github/workflows/staging.yml` | Pass (exit 0) |
| Existing tests on the changed file | Searched the repo for tests or scripts that read `staging.yml` | There are none |
| CI on the PR head | `gh pr view 25` | `checks` succeeded on `6d43c5e` |
| A real dispatch, image push and deploy | Not run | It would change GHCR and staging, and the workflow is not on `main` yet |

**Webhook step, before and after `1edaa6b`**
| Webhook answer | Before | After |
| --- | --- | --- |
| 200, 201, 204 | pass, "Staging deployed" | pass, "Staging deploy triggered" |
| 301, 307 | **pass**, "Staging deployed" | fail, no summary |
| 401, 404, 500, 503, dropped connection | fail, no summary | fail, no summary |
| Unknown host | fail, host printed | fail, host not printed |
| Empty secret | fail, clear message | fail, same message |
| 200 after 65 seconds | pass | fail, "did not confirm a deploy" (intended, see Dismissed) |

Each call that reached the server was one POST. The fix adds no retry and follows no redirect.

**Overall:** Both fixed findings are closed, and neither fix broke anything that worked. The branch now meets requirements 4 and 7 of the brief, the two that review 1 found unmet.

## Prior-review closure
- **Finding 1 (MEDIUM), a redirect reported as a deploy:** fully fixed by `1edaa6b`. Its two smaller faults are fixed too: the summary says "triggered", and a failed connection no longer prints the host.
- **Finding 2 (MEDIUM), the ref being built can read the token:** fully fixed by `127931d`.
- **Finding 3 (LOW), comment hygiene:** not fixed. The remediation deferred it on purpose. The comment is now at `.github/workflows/staging.yml:84-85`, and review 1 holds the corrected text.

## Approach decisions
Carried forward from review 1, and both fixes follow them:
- **Webhook success is a 2xx status, checked explicitly.** `release.yml` should follow in its own ticket.
- **A checkout of an operator-chosen ref keeps no credentials.** No later step uses git.

## Confirmed Issues
None.

## Needs Further Investigation
None.

## Reviewed and Dismissed
- **An answer slower than 60 seconds now fails the run** (executed at 65 seconds, and a 20-second answer still passes). Review 1's brief chose this limit and named this cost. The run says the deploy was not confirmed and to check Dokploy first, which is true.
- **curl's own error text is gone from the log.** This is intended, because that text held the webhook host. The status and curl's exit code are still printed, so a DNS failure (6), a timeout (28) and a dropped connection (52) can be told apart.

## Minor / nits
None.

## Test quality
The fixes add no tests, so the audit was not run. The two preserved repros are the proof, and both fail on the parent of their fix and pass at HEAD.

## Before opening the PR
- **CI readiness:** `checks` is green on `6d43c5e`. CI does not run this workflow, so the first dispatch after the merge is its first real test. Read the status that run prints: a 301 means Dokploy declined the deploy.
- **Commit hygiene:** one commit per finding, both clean. This re-check adds only this file.
- **Likely reviewer asks:** the follow-up ticket for the same two gaps in `release.yml`.

## Verdict
**Ready.** Nothing from this re-check blocks PR 25. Of review 1's three findings, two are fully fixed in code, and one LOW comment correction stays open as a follow-up. No finding was closed only by editing a comment or a doc.
