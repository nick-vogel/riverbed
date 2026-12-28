# Pre-PR review: riverbed#44 Fix gate waits that don't hold and small test leftovers (re-check)

**Branch:** `riverbed-44-gate-waits` vs `origin/main` (merge-base `38903d7a5d00eec1fbfa89a1355bc140e0ccbecf`)
**Reviewed at:** HEAD `b2f489dc6c613dcc8816945d484b039c6456f97f` (riverbed#44 pre-PR review 1: record what was fixed and what is closed), no uncommitted changes
**Re-checked doc:** `docs/reviews/riverbed-44/pre-pr-review-1.md`, five LOW findings
**Scope:** its five fix commits only, the same five its closure table names:
- `37e3342` (finding 1: the waitlist gate passed when its landing wait ran out)
- `222a164` (finding 2: a toast closing between two reads crashed the read-answers gate)
- `4c6350a` (finding 3: comments said overwriteExistingFiles keeps a favicon's URL)
- `f4e19ba` (finding 4: listed low findings were still open without a reason that holds)
- `417f18a` (finding 5: comment and doc corrections)

**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6, one reader, no agents

## What was verified and how

"Parent" is the commit just before the fix. Live gates ran one at a time on this lane's own server, Mailpit and database, with analytics sent to a discard address.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1, repro on both sides | `repro/waitlist-no-hydration.mjs` with every script on `/` blocked | parent exits 0 and prints PASS. HEAD exits 1, on exactly the three new "hydrates and stops moving in view" lines |
| Finding 1, unbroken app | `gate-waitlist-anchor`, 3 runs | 3 of 3 pass |
| Finding 2, repro on both sides | `repro/toast-dismissed-mid-read.mjs` | parent throws a `getAttribute` timeout and exits 1. HEAD answers null and exits 0 |
| Finding 2, unbroken app | `gate-read-answers`, 5 runs | 5 of 5 pass, 14 checks each |
| Finding 3, the claim in the four comments | read `buildUploadOutput.js` and `getSafeFilename.js` in the installed `4.0.0-beta.15`, and ran `gate-favicons` once | holds. The gate fails only on the URL check, with `arstechnica.com-1.ico`, as the new comments say |
| Finding 3, leftover claims | the brief's `git grep` | prints nothing |
| Finding 3, renamed test | removed the flag in a scratch copy | the renamed test fails, so it still guards the request |
| Finding 4, new `evaluateWhere` cases | the three cases against the parent helper, then HEAD | 3 fail on the parent, all pass on HEAD |
| Finding 4, `evaluateWhere` regression | parent and HEAD helper compared over 15,162 document and query pairs built from the six operators it models | no difference |
| Finding 4, new comments | searched `scripts/` for readers of `poll-outcomes`, and read the subreddit gate, the cold arrival gate, the accessibility gate and the module boundary gate | hold. `access-matrix.mjs` reads a `poll-outcomes` row, but only to prove outside writes are refused |
| Finding 4, `ci.yml` | parsed on the parent and HEAD | same content |
| Finding 5, seven entries | read each against the brief | all seven applied |
| Finding 5, script in `docs/payload-v4-feedback.md` | cut from the doc and run as written | prints `a-1.ico` and `a.ico`, as the doc says |
| Other gates the fixes touched | `pwa-shell`, `sheet-swipe`, `cold-arrival`, one run each | pass |
| Unit suite, types, lint | `pnpm exec vitest run`, `pnpm typecheck`, `pnpm lint` | 130 files, 1,772 tests pass. Types and lint clean |
| Static gates | `optimistic-sources`, `emdash-oracle`, `module-boundary`, `capture-consumers` | 4 of 4 pass |

**Overall:** All five findings are closed, and no fix broke anything that worked. The two gate fixes were proved on both sides of the change, and the query helper gives the same answers as before for every operator it models.

## Prior-review closure

| Finding | Verdict | Regression check |
| --- | --- | --- |
| 1 (LOW) | closed | none found. The path, presence and in-view checks still run after a failed wait |
| 2 (LOW) | closed | none found. The newest toast still wins, and the 1200 ms grace, the 50 ms pause and null at the deadline are unchanged |
| 3 (LOW) | closed | none possible in the app: comments and two test titles only. The option, the cache time and both assertions are unchanged |
| 4 (LOW) | closed. Eight of nine sites are fixed. The ninth, `mode` in `scripts/access-matrix.mjs`, is closed with a reason that holds: the subscriptions collection has no such field | none found |
| 5 (LOW) | closed | none possible: comments and docs only |

Fully fixed or closed: 5. Partly fixed: 0. Untouched: 0.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- The new "settled" check makes the waitlist gate fail on a correct but slow landing: the wait was already there with the same 15 second limit, and 3 of 3 runs passed. A landing that has not settled in 15 seconds is what the check is for.
- `evaluateWhere` now throws where it used to answer: only for an operator it does not model, which is the point of the fix. The three test files that call it pass.
- `gate-favicons` is still red: expected, and recorded in `docs/payload-v4-feedback.md`, item 20.

## Test quality

The fixes add three cases to `src/test/evaluateWhere.test.ts`. All three fail on the parent helper. Green against the parent: 0. Tautology shapes: 0. Removal tests: 0.

## Before merging

- **Push:** PR #47 is still at `e97d48b` (riverbed#44 Count outbox reads in every collection). The fixes are local, so the green CI there does not cover them.
- **PR text:** "Needs another PR" still lists the `gate-read-answers` race and the comments in the four files #41 and #43 touched. Both are fixed now. The `mode` line needs the reason given in `f4e19ba`. The test count is 1,772 now.

## Verdict

**Ready.** 0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW. Nothing in the fixes blocks the merge. Push them, update the PR text and wait for CI on the new head.
