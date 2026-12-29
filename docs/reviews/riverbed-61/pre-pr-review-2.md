# Pre-PR review 2: riverbed#61 re-check of the fix for the sixth sign-in code

**Branch:** `riverbed-61-small-ui-bugs-3` (PR #62) vs `origin/main` (merge-base `2fc1c17bde632ff9253db096fc2eeb8e20478be4`, `Merge pull request #60 from nick-vogel/riverbed-58-shared-links`)
**Reviewed at:** HEAD `9513021c4efde460b31c6215e5b52aa1cc051d85` (`riverbed#61 pre-PR review 1 finding 1: Record the fix in the review`), no uncommitted changes and no untracked files
**Re-checked doc:** `docs/reviews/riverbed-61/pre-pr-review-1.md`
**Scope:** `61c1af6` (`riverbed#61 pre-PR review 1 finding 1: Say why a sixth sign-in code was not sent`), `src/lib/auth.ts` and `src/lib/authCodeLimit.test.ts`. `9513021` changes only the review doc. The closure table names the same fix commit
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6, one reader, no subagents (`--recheck`)

## What was verified and how

"Live" is this lane's own dev server, Mongo and Mailpit. "In memory" is the real Better Auth handler with stand-ins for Mongo and mail, run on the fix and on its parent. Better Auth is 1.6.23.

| Check | Method | Result |
| --- | --- | --- |
| Six codes for one new address on `/login` | Live, one run each in Chromium and WebKit | Five 200s, then 429. The page stays on the email step, keeps the address and shows the message. 5 mails |
| The fifth code after the refusal | Live, both browsers | Still signs in. On the parent a sixth request replaced the stored code, in memory |
| When the hook runs | Read, and live | Once for each request, after the limit per visitor and before a code is made or stored. A request refused by the visitor limit is not counted for the address |
| Ways to write the address of the send route | Live: trailing slash, capitals, encoded hyphen, encoded slash, double slash, dot segments, a query, `;x`, GET, PUT, HEAD, and under `/api` | Those that reach the route are counted once. The others answer 404 or 400 and are not counted |
| Call from server code | In memory | Counted once. The sixth call gets the refusal |
| A Payload plugin around Better Auth | Search of `src` and `package.json` | None. The only other use is reading the session |
| Two password-reset routes, and the callback with no context or an unknown path | In memory, the branch's tests | Still stop at five mails |
| Capitals | Live | One counter row for both spellings |
| 12 requests at once for one address | Live, registration open and closed | Five 200s and seven 429s, one counter row. 5 mails when open |
| Six requests with and without an account, on the send route alone | Live, registration open and closed | Same statuses. The first and the sixth answer have the same body and headers |
| Time of a refusal, with and without an account | Live, median of 25 each | 6.3 and 6.6 ms when open, 7.0 and 6.8 ms when closed |
| Slow Mongo | Live, the count held for 5 s by a proxy in front of this lane's connection | The request waits, then answers 200 |
| Failing Mongo | Live in Chromium and WebKit, the connection dropped on the count | 500. The page says "Something went wrong. Try again." and the button works again. No mail, and in memory no code stored |
| Malformed address, a list as address, a foreign origin | Live | 400, 400, 403. The foreign origin's address was not counted |
| Session, sign-out, sign-in link | Live, both browsers | Work. A link is still sent while codes are refused |
| Gates | `gate-a-methods`, `gate-d-passkey`, `gate-c-limits` (trip, then `verify-persist` after a restart), `gate-registration-closed` | All pass |
| Unit suite, types, lint | `vitest run`, `tsc --noEmit`, `eslint` on the two changed files | 151 files, 2,060 tests pass. Clean |
| The new test file on the parent | In memory | 4 red, 7 green, as the closure table says |
| Production build | `vite build` in a scratch copy of HEAD | Passes, with the two new imports |

**Overall:** finding 1 of review 1 is closed. The fix brought one regression, in how it works together with two routes that the app does not use. It should be fixed before the merge, and the change is one line of configuration plus a test change.

## Prior-review closure

- Finding 1 (MEDIUM): fully fixed.
- Findings 2 and 3 (LOW): left open on purpose. Not checked again.

## Approach decisions

- Carried forward: a refusal on a sign-in route reaches the page as a status and a message. The hook counts the send route, and the callback counts every other caller.
- New: a Better Auth route that no page uses, and that shares state with a sign-in route, is switched off with `disabledPaths`.

## Note on finding 1 below

The reason for its rating, and the steps that show it, were given directly to the person who asked for this review. They are left out of this file on purpose.

## Confirmed Issues

### 1. Two unused password-reset routes still share the limit on sign-in codes — MEDIUM

- **Location:** `src/lib/auth.ts:132-141` (the hook) and `src/lib/auth.ts:158-162` (the callback)
- **Attribution:** introduced by `61c1af6`. The routes and the shared counter were there before. The regression comes from counting the send route in a new place while these two are still counted in the old one.
- **Real-world trigger:** requests to a reset route and to the send route within 15 minutes. No page of the app does this.

**Evidence**

```ts
if (ctx?.path !== SEND_CODE_PATH) await assertOtpAllowance(email)
```

**Failure mode:** proved on the parent and on the fix in memory, and on the fix live, with registration open and closed. See the note above for the steps.

**Recommended fix:** password sign-in is off, and nothing in `src` or `scripts` outside the new test names either route. Switch them off.

```diff
   basePath: '/auth',
+  disabledPaths: ['/email-otp/request-password-reset', '/forget-password/email-otp'],
```

Tried in memory on a copy of HEAD: both routes answer 404, the regression is gone, and the other nine cases of `authCodeLimit.test.ts` pass. Not run on the live server.

**Remediation brief**

- **Design intent:** one address gets at most 5 codes in 15 minutes, counted in Mongo. An answer must not say whether an address has an account. `emailAndPassword` is disabled, so a reset code has no use in the app. `disabledPaths` works on HTTP requests only. A call from server code still works.
- **Full surface:** `src/lib/auth.ts:80` (the option goes beside `basePath`), and `src/lib/authCodeLimit.test.ts`, the two cases `%s shares the limit of five`. They fail with the diff, because the routes answer 404.
- **Must preserve:** the hook, and the check in the callback for a call with no context or an unknown path, both held by `authCodeLimit.test.ts`. Five mails for six requests, held by `gate-c-limits`. The same answers with registration closed, held by `gate-registration-closed`.
- **Dropped on purpose:** the two routes no longer send a reset code.
- **Do not touch:** the limits, and the order of the count and the send.
- **Proof:** replace the two cases with one that follows the steps given with this review. It must be red on `61c1af6` and green after. Then run `pnpm exec vitest run src/lib/authCodeLimit.test.ts`.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Better Auth can be set to send its own verification codes. That calls the send route without the hook, so neither place would count it. The option (`overrideDefaultEmailVerification`) is not set here.
- The refusal has no header that says when to try again. The message says "in a few minutes", and the page does not read a header.
- A request with an invalid `type` is counted. Review 1 records it, and the sign-in page never sends one.
- The hook runs for every Better Auth route. It returns at once for any path but one, and passkey, link, session and sign-out were run live.
- With Mongo fully down, the limit per visitor needs Mongo too and runs first, so this fix does not change that case.

## Minor / nits

None.

## Test quality

11 test cases added by the fix. 4 are red on the parent. The other 7 hold behaviour that must not change, and the closure table says each went red under a deliberate break. That was not repeated here. No tautology and no removal test was found. No case mixes a reset route with the send route, which is why finding 1 was not seen.

## Before opening the PR

- **CI readiness:** unit suite, types, lint on the changed files and the production build pass locally. CI has not run on the fix, because it is not pushed.
- **Commit hygiene:** nothing to drop.
- **Likely reviewer asks:** none beyond finding 1.

## Verdict

**Not ready to merge: finding 1 first.** The finding from review 1 is closed and the sign-in page now does what the issue asks. One finding is confirmed, MEDIUM, introduced by the fix.

## Remediation: 2026-12-29

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `9766f56` riverbed#61 pre-PR review 2 finding 1: Switch off the two reset routes the app does not use | red to green: `pnpm exec vitest run src/lib/authCodeLimit.test.ts`, and live with registration open and closed | 0 | proved by execution |

The recommended diff was used as written. The two test cases were replaced. The test helper now also reads an answer that is not JSON, because a route that is switched off answers with plain text.

### What was run on the fix

| Check | Result |
| --- | --- |
| `authCodeLimit.test.ts`, 11 tests | 2 red and 9 green before the fix, 11 green after |
| One request to a reset route, then six to the send route, live, for each reset route, registration open and closed | The reset route answers 404. The send route answers 200 five times, then 429, in every run |
| 32 spellings of each reset route's address, live: plain, trailing slash, capitals, encoded characters, double slash, dot segments, a query, a backslash and others | None reaches the route or is counted. 31 answer 404. A double slash in front of `/auth` redirects to the plain address, which answers 404 |
| GET, HEAD and PUT on both reset routes, live | GET and HEAD answer 404. PUT gets a page of the app, as it does on the send route. None is counted |
| Every Better Auth route that is mounted here, in memory, signed in and signed out, registration open and closed | The send route is the only one that sends a code or adds to the limit |
| `gate-c-limits` (trip), `gate-a-methods`, `gate-d-passkey`, `gate-account-delete`, `gate-registration-closed` | All pass |
| Sign-in in Chromium, once with a code and once with a link | Both reach `/reader` |
| `vitest run`, `tsc --noEmit`, `eslint .` | 151 files, 2,060 tests pass. Clean |

### What calls `sendVerificationOTP` in Better Auth 1.6.23

| Caller | State here |
| --- | --- |
| `/email-otp/send-verification-otp` | In use. The hook counts every request with a valid address |
| `/email-otp/request-password-reset` and `/forget-password/email-otp` | Switched off by this fix |
| `/email-otp/request-email-change` | Needs a session, then answers 400, because `changeEmail` is not turned on |
| After a sign-up | Not active: `sendVerificationOnSignUp` is not set |
| Better Auth's own verification mail | Not active: `overrideDefaultEmailVerification` is not set |

Not run: `gate-c-limits verify-persist`, which needs a restart by hand. The counter did not change.
