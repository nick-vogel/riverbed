# Pre-PR review: riverbed#45 Small UI bugs, re-check of review 5 (adversarial)

**Branch:** `riverbed-45-small-ui-bugs` vs `origin/main` (merge-base `38903d7a5d00eec1fbfa89a1355bc140e0ccbecf`)
**Reviewed at:** HEAD `b46e3d7b88a74c905d32c1d3fba95ea6ef1f79a0` (riverbed#45 pre-PR review 5: record what was fixed for finding 1), no uncommitted changes. No code changed after `ebd6a1d`, only the review doc.
**Delta under review:** `--recheck` of `docs/reviews/riverbed-45/pre-pr-review-5.md`. It has one fix commit, `ebd6a1d` (in Firefox, an early press after going Back threw the email away): 2 files, +7 / −2. The closure table names the same commit.
**Reviewed against:** finding 1 in review 5, and what it said should change
**Date:** 2026-12-28
**Reviewer:** Opus 5.6 (effort level not visible to the reviewer), adversarial pass, 1 reader, no agents, as a re-check asks

## What was verified and how

"Live" means a real browser against this worktree's running dev server, with analytics pointed at a discard port. "Parent" is `ebd6a1d^`. In the live comparison, the parent is HEAD's page with the new attribute removed from both the served HTML and the component's script, which is the fix's only change to the component apart from a comment.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1's preserved repro | live, `repro/firefox-back.mjs`, with Firefox's default back cache settings | exit 0, 3 of 3. The button stays disabled on return, and the email is kept and sent once |
| Finding 1 by both ways of pressing, Enter and click | live in Firefox, parent and HEAD, one run each | parent: button enabled early, email lost, nothing sent, both ways. HEAD: email kept and sent once, both ways |
| The early press on a first load, a reload and a return with Back | live on HEAD in Chromium, Firefox and WebKit, Enter and click | 18 of 18 keep the email and send it once |
| The same early press on the parent | live in Chromium and Firefox | Chromium 6 of 6 right. Firefox 4 of 6, wrong only on Back. In WebKit the comparison is **not usable**: the script loses the email even when it re-serves HEAD's page unchanged, so it says nothing about the parent |
| An empty field, a second press while sending, and a refused email sent again | live, parent and HEAD, three browsers | the same on both sides, 9 of 9. The email field keeps `autocomplete="email"` |
| Text typed before leaving, then Back | live, parent and HEAD, Chromium and Firefox. WebKit on HEAD only | Chromium does not restore the text on either side. Firefox restores it on both, and on HEAD the first press sends it. WebKit on HEAD does not restore it |
| The first repro of the early press | live, `repro/live-breaks.mjs early-press` | exit 0 |
| The fix's test can fail | HEAD's `MarketingBlocks.test.tsx` on the parent's source | red, on that one test only: expected `null` to be `off` |
| The tests from before the fix, on the fixed code | the parent's `MarketingBlocks.test.tsx` on HEAD's source | 4 of 4 pass |
| Unit suite, typecheck, lint | `pnpm exec vitest run`, `pnpm typecheck`'s command, ESLint on the two changed files | 133 files, 1819 tests, pass. No type or lint errors |
| Gates `waitlist`, `waitlist-anchor`, `features`, `a11y` | one at a time | all pass |
| Gate `analytics` | one at a time | its waitlist assertions pass. It fails only on "exactly one demo_start", which is known on this branch and is not from this fix |
| Safari itself, and a real phone | not available here. WebKit stood in for Safari | **NOT RUN** |

**Overall:** Finding 1 is closed. The button now stays disabled when a Firefox visitor comes back with Back, and their early email is kept and sent once. No regression was found in the form, its callers or the pages that show it.

## Prior-review closure

| Finding | Verdict | Regression check |
| --- | --- | --- |
| 1 (MEDIUM) in Firefox, an early press after going Back throws the email away | closed by `ebd6a1d` | none found |

Fully fixed: 1. Partly fixed: 0. Untouched: 0.

## Confirmed Issues

## Reviewed and Dismissed

- held: the attribute stops a browser from offering the visitor's address. It is on the button only, and the email field still carries `autocomplete="email"` in all three browsers.
- held: the attribute stops Firefox from restoring text the visitor typed before leaving. Firefox still restores it, and the first press sends it.
- held: the attribute upsets the accessibility check. `gate-a11y` passes.
- held: React drops the attribute, or writes it in a form that Firefox ignores. The served HTML has `autoComplete="off"`. HTML attribute names ignore case, and Firefox obeys it in the live runs.

## Verdict

**No proven break.** Review 5's one finding is closed and its fix caused no regression that these checks could find. Nothing from this re-check blocks the merge.
