# Pre-PR review: riverbed#34 Fix gate checks that can't fail, part 1 (adversarial)

**Branch:** `riverbed-34-gate-checks-1` vs `origin/main` (merge-base `d3c837d9497f33a6229a5afd27f0fa74293e143d`)
**Reviewed at:** HEAD `8b466b48ef5032621dd6eb4843bb554229abe254` ("riverbed#34 pre-PR review 3: record the remediation of finding 1") + 0 files with uncommitted changes, 35 files total, +1012 / −293
**Delta under review:** re-check of `docs/reviews/riverbed-34/pre-pr-review-3.md`. The scope is its one fix commit, `5554b3a454db754871bb7ff44a013fad5a22252e` ("riverbed#34 pre-PR review 3 finding 1: the phone gate passed when the server refused every mark"), 1 file, +9 / −1. The closure table in that doc names the same commit.
**Reviewed against:** finding 1 of `pre-pr-review-3.md`
**Date:** 2026-12-28
**Reviewer:** claude-opus-5-6 (effort level not visible to the session), adversarial pass, re-check

## What was verified and how

All gate runs used one live server from this worktree at HEAD, on its own port, database and Mailpit. It was started with `node scripts/dev.mjs` and explicit values, not `pnpm dev`, and the served `src/lib/op.ts` carried `http://127.0.0.1:9/api` as the analytics address before any gate ran. "Parent" is `97a1f93517984947dd63fc85beed70a5573fb02a` ("riverbed#34 pre-PR review 3"), exported to a temporary folder. Its gate ran against the same server, since the fix changes no app code.

| Check | Method | Result |
| --- | --- | --- |
| Closed: the preserved repro, marks refused with 500 | `refuse-marks.mjs` with `scripts/gate-mobile.mjs` at HEAD | Exit 1. The only failure is `flow 3: the server stores the mark at 375px (unread true -> true)` |
| Closed: the same repro before the fix | `refuse-marks.mjs` with the parent's gate | Exit 0 with 1 mark refused, so the repro still shows the original defect |
| Closed: the server answers 200 but stores nothing | A temporary copy of the repro that answers `{"ok":true}`, HEAD's gate | Exit 1 on the same single check, so the gate reads stored state and not the response status |
| Regression: healthy server at HEAD | `scripts/gate-mobile.mjs`, run twice | Exit 0 both times, 26 checks pass, `unread true -> false` |
| Regression: healthy server at the parent | The parent's gate | Exit 0, 25 checks pass. The fix adds one check and drops none: the label check stays, under a message that claims only the label |
| Regression: tests that read the gate scripts | `pnpm exec vitest run scripts/lib/lane.test.mjs scripts/lib/collection-taxonomy.test.mjs scripts/lib/repo-root.test.mjs` | 126 of 126 passed |
| Regression: lint | `pnpm exec eslint scripts/gate-mobile.mjs` | Clean |
| Not run: full unit suite, typecheck, `pnpm gate:reader` | The fix changes one gate script and nothing imports it | The remediation records 1706 of 1706 unit tests and a clean typecheck. Not repeated here |
| Not checked: finding 2 of review 3 | Its closure row says "not worked", deferred as LOW | Still open as a follow-up. No fix exists to check |

**Overall:** Finding 1 is closed. The gate goes red when the server refuses the mark, and also when the server accepts it and stores nothing. The fix broke nothing that worked before it.

## Prior-review closure
- Finding 1 (MEDIUM): fully fixed by `5554b3a`.
- Finding 2 (LOW): untouched, deferred by the remediation.

## Confirmed Issues
None.

## Reviewed and Dismissed
- held: marks answered with 500, HEAD's gate exits 1 and the parent's exits 0.
- held: marks answered with 200 and not stored, HEAD's gate exits 1.
- held: on a healthy server HEAD's gate exits 0 twice, and every check the parent's gate made still runs.

## Verdict
No proven break. The re-check finds no merge blocker. Finding 2 of review 3 stays a LOW follow-up.
