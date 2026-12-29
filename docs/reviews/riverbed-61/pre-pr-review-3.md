# Pre-PR review 3: riverbed#61 re-check of the two reset routes, and one look at the whole diff

**Branch:** `riverbed-61-small-ui-bugs-3` (PR #62) vs `origin/main` (merge-base `2fc1c17bde632ff9253db096fc2eeb8e20478be4`, `Merge pull request #60 from nick-vogel/riverbed-58-shared-links`)
**Reviewed at:** HEAD `147a8372bed8a491d27fdb3645d3244be7a1efc8` (`riverbed#61 pre-PR review 2 finding 1: Record the fix in the review`), no uncommitted changes and no untracked files, 22 files total, +1214 / -79
**Re-checked doc:** `docs/reviews/riverbed-61/pre-pr-review-2.md`
**Scope:** `9766f56` (`riverbed#61 pre-PR review 2 finding 1: Switch off the two reset routes the app does not use`), `src/lib/auth.ts` and `src/lib/authCodeLimit.test.ts`. `147a837` changes only the review doc. The closure table names the same fix commit. The person who asked also wanted one look at the whole diff against `origin/main`, so that is included
**Reviewed against:** `nick-vogel/riverbed#61`, reviews 1 and 2, the text of PR #62, and the repo's own rules
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6, one reader, no subagents (`--recheck`)

## What was verified and how

"Live" is this lane's own dev server, Mongo and Mailpit. Each live check is one run in each browser or mode named. Better Auth is 1.6.23.

| Check | Method | Result |
| --- | --- | --- |
| The new test file on the parent of the fix (`13029ed`) and on HEAD | `vitest run src/lib/authCodeLimit.test.ts`, the parent in a scratch copy | Parent: 2 red, 9 green. The 2 are the new cases. HEAD: 11 green |
| One request to a reset route, then six to the send route | Live, both routes, registration open and closed | The reset route answers 404 and is not counted. The send route answers 200 five times, then 429, every time |
| 48 spellings of the two addresses (24 each) with POST, GET and PUT: trailing and double slashes, capitals, encoded characters, dot segments, a query, a backslash and others | Live, registration open and closed | No POST answers 200. Nothing is counted and no mail is sent |
| How the routes are switched off | Read in the library | The check runs before the limit per visitor and before any hook. It drops the query and trailing slashes |
| Use of the two routes in the app, the gates, the scripts and the docs | Search of every tracked file for the addresses and for the library's client and server names | None outside `auth.ts`, its test and the review docs |
| Other callers of `sendVerificationOTP` | Read | The callback still counts any path but the send route. The two cases for it pass |
| Six codes on `/login` | Live, Chromium and WebKit | The sixth shows the message, the address is kept, 5 mails |
| Sign-in with a link and with a code, both sent with Enter or a button | Live, Chromium and WebKit | Both reach `/reader` |
| A used link, signed out and signed in | Live, Chromium and WebKit | Signed out: the message, `/login` as the address, and no message after a reload. Signed in: the reader |
| `/home` with a query | Live, `curl` and both browsers | 308 to `/`, query kept |
| Hero poster and video: light and dark, with and without reduced motion | Live, Chromium and WebKit | One poster on the first load, the right one. After a theme change the other video plays, also after pressing play with reduced motion |
| Theme picked in another tab: dark, light, system | Live, Chromium and WebKit, `/privacy` to `/faq` | The page follows each time |
| `/demo` with a stored theme | Live, Chromium and WebKit | No hydration error. The only errors are the analytics calls, which this lane points at a dead port |
| `</script>` in a title or excerpt | The branch's test, and a search for JSON in script tags | Held. `JsonLd` is the only place left that writes one |
| Copy failure in the trace panel | The branch's test, and read | Held |
| Gates | c-limits (trip), a-methods, d-passkey, account-delete, video-embed, canonical, seo, blog, blog-rss, features, pages-render, waitlist, and registration-closed on a server with registration closed | All pass |
| Unit suite, types, lint | `vitest run`, `tsc --noEmit`, `eslint .` | 151 files, 2,060 tests pass. Clean |
| Production build | `vite build` in a scratch copy of HEAD | Passes |
| Not run | `gate-c-limits verify-persist` and `gate-b-flag`, which nothing runs and which need a restart by hand. The demo and reader suites. Firefox | The fix touches none of the demo or reader code. Reviews 1 and 2 cover Firefox and the restart |

**Overall:** the finding from review 2 is closed, and the fix brings in nothing new. The look at the whole diff found no new defect. The branch does what the issue asks.

## Prior-review closure

- Review 2, finding 1 (MEDIUM): fully fixed by `9766f56`.
- Review 1, finding 1 (MEDIUM): still fixed. The live run above repeats it.
- Review 1, findings 2 and 3 (LOW): left open on purpose. Not checked again.

## Approach decisions

- Carried forward: a refusal on a sign-in route reaches the page as a status and a message. The hook counts the send route, and the callback counts every other caller.
- Carried forward: a Better Auth route that no page uses, and that shares state with a sign-in route, is switched off with `disabledPaths`.

## Confirmed Issues

None.

## Needs Further Investigation

None new. Item A of review 1 (a page restored by Back may keep an old theme) is still open, and is the same on `main`.

## Reviewed and Dismissed

- `disabledPaths` compares plain text, so another spelling could get past it. None of the 48 tried does.
- `/email-otp/reset-password` is still on. It sends no code and does not touch the limit.
- The callback's own check looks unused now that both routes are off. It still covers a call with no context or an unknown path, and two tests hold it.
- The new test does not assert the 404. It asserts the rule that matters, that a reset request takes nothing from the five codes, and it is red on the parent.
- `/home` builds its target from the request. Only the query is copied, after a fixed `/`, so it cannot lead to another site.

## Minor / nits

- The comment in `scripts/gate-c-limits.mjs` that says the send route answers 200 regardless is wrong since `61c1af6`. Review 1 leaves it for #49.

## Test quality

The fix replaces 2 cases. Both are red on the parent and green on HEAD. No tautology and no removal test was found. The other new tests on the branch were audited in reviews 1 and 2, and only read here.

## Before opening the PR

- **CI readiness:** unit suite, types, lint and the production build pass locally. CI has not run on the commits after `d4a4e4a`, because they are not pushed.
- **Commit hygiene:** nothing to drop.
- **Likely reviewer asks:** the text of PR #62 still lists the sixth code under "Left open" and says the server code is left alone. Both stopped being true with `61c1af6`. The text also needs the new message for the sixth code under "New text on screen", and a line on the two routes that are switched off.

## Verdict

**Ready to merge once the branch is pushed, CI is green on it and the PR text is corrected.** No finding is open at MEDIUM or higher.
