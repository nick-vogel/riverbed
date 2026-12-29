# Pre-PR review: riverbed#61 ten small bugs on sign-in, the marketing pages and the demo

**Branch:** `riverbed-61-small-ui-bugs-3` (PR #62) vs `origin/main` (merge-base `2fc1c17bde632ff9253db096fc2eeb8e20478be4`, `Merge pull request #60 from nick-vogel/riverbed-58-shared-links`)
**Reviewed at:** HEAD `d4a4e4a76d6983d01f3ba4beee6baaac7afa3528` (`riverbed#61 Say when copying the trace failed`), no uncommitted changes and no untracked files, 18 files total, +628 / -77
**Reviewed against:** `nick-vogel/riverbed#61`, the text of PR #62, and the repo's own rules. No plan or spec was found for this issue
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6, one finder agent on the marketing files + verify pass (`--fresh`)

## What was verified and how

"Live" is this lane's own dev server, Mongo and Mailpit, driven by Playwright. Each live check is one run in each engine named.

| Check | Method | Result |
| --- | --- | --- |
| Sign in with a link and with a code | Live, Chromium and WebKit | Works. Enter sends the link, and Enter signs in on the code step |
| Used, unknown and expired links, signed out | Live, Chromium and WebKit. The expired one had its time moved back in the database | The page says the link has expired or was already used. The address ends as `/login` |
| Reload after that message | Live, Chromium and WebKit | The message does not come back |
| Used link while signed in | Live, Chromium and WebKit | Lands in the reader. Back shows `/login` and stays there. No loop |
| Link opened in another browser than the one that asked | Live, Chromium and WebKit | Signs in there. The first page keeps "Check your email" |
| Registration closed, new address | Live, Chromium and WebKit | A link from before closing gives "did not work" beside the line that registration is closed. A new request shows the same page as for a known address, and no mail is sent |
| Registration closed, known address | Live, Chromium and WebKit | Signs in with a code |
| Double Enter | Live, Chromium and WebKit | Two fast Enter keys send one request |
| Enter with a code of 3 digits | Live, Chromium and WebKit | Nothing is sent |
| Way back while a sign-in request runs | Live, Chromium and WebKit, request held for 1.5 s | The button is off until the answer arrives |
| Reload on the code step, Back from the reader | Live, Chromium and WebKit | An empty email step |
| Email typed before hydration | Live, Chromium, WebKit and Firefox, scripts held back | Enter does nothing, the email stays, and it is sent on the next Enter |
| JavaScript off | Live, Chromium, WebKit and Firefox | Enter does nothing |
| Email or code in an address, a request address or a referrer | Live, every request and navigation of one early-typing run in each of three engines, and of one code sign-in in Chromium and WebKit | None. In Firefox a script that submits the form early gives `/login?` with nothing after it |
| Other values in `error` | Live, three engines: HTML, two values, broken encoding, extra `next` and `callbackURL` | Only the two fixed sentences appear. Nobody is sent anywhere but the reader |
| Sending again up to the limits | Live, Chromium and WebKit | The sixth link shows the limit message and keeps the email. The sixth code does not: finding 1 |
| `/home` | `curl` with GET and HEAD: plain, with a query, with a trailing slash, in capitals | 308 to `/`, query kept as written |
| Links to `/home` | Search of `src`, the sitemap as served | None. The sitemap lists `/`. The admin has no preview address for these pages, and nothing navigates to `/home` in the app |
| Hero posters and videos | Live, Chromium and WebKit: stored light, stored dark, system light, system dark, each with and without reduced motion | One poster on the first load, the right one. No video file with reduced motion until play is pressed. After a switch the other pair loads and plays |
| Browser that refuses autoplay | Live, Firefox with autoplay blocked | Poster stays, no play button. See the notes |
| Theme picked in another tab | Live, Chromium and WebKit, on `/`, `/features`, `/faq`, `/privacy`, `/blog`, a post, `/demo` and `/login`: dark, light, system | Page and both switches follow every time |
| Pages without the marketing layout | Read | `/reader`, `/account` and the admin do not mount it, so nothing changes there |
| `</script>` in a title or excerpt | The branch's test, which reads the page with a real HTML parser. Search of `src` for other JSON in script tags | Held. The post and the index are the only two places |
| Bugs 8 and 9, already fixed on `main` | 8 live in three engines with a stored theme. 9 by the existing test in the unit suite | No hydration error. Test passes |
| Unit suite, types, lint | `vitest run`, `tsc --noEmit`, `eslint` on the changed files | 150 files, 2,049 tests pass. Clean |
| New tests against `main` | The new test files on the source of the merge-base, with a stub for the `/home` route | 22 red, 1 green. See "Test quality" |
| Gates | a-methods, c-limits, d-passkey, video-embed, canonical, seo, blog, waitlist, features, demo-chrome, pages-render, registration-closed | All pass |
| CI on PR #62 | Read once | All 9 checks pass |
| Pages restored from the browser's back-forward cache | Not run: no test browser used that cache here | Open, see A |
| Real password managers, Firefox restoring a button after Back | Not run | Early text and scripted submits were covered above |
| Production build | Not run here | CI builds it |

**Overall:** every bug in the issue is fixed at its own trigger, and signing in works in every path tried. One old gap in the code limit is now easy to reach through the new button and should be closed first. The other two findings are small.

## Approach decisions

- A refusal on a sign-in route reaches the page as a status and a message, and `friendlyError` shows it. The limit on links already works this way, and finding 1 follows it.
- A value from the address picks a fixed sentence and is never shown (`signInLinkError`).
- The limit on codes is checked in a `before` hook for the route the sign-in page uses, and in `sendVerificationOTP` for every other route and for a call with no context. One request is counted once.

## Notes on `/home`

A 308 may be kept by a browser for a long time. That is safe here: the slug `home` always means the homepage, so no other page can have that address later. `POST /home` still renders the page, and nothing in the app posts there.

## Confirmed Issues

### 1. After five codes the page says a sixth was emailed, and no mail is sent — MEDIUM

- **Location:** `src/lib/auth.ts:143-146`, reached through `src/app/_frontend/login.tsx:115-125`
- **Attribution:** pre-existing, exposed. `src/lib/auth.ts` is unchanged on this branch. On `main` a person had to reload the page and type the address again for each new code. Now it takes two presses, and the button says "Send again".
- **Real-world trigger:** mail is slow, so the person presses "Send again or change email" and "Email me a code" until they have asked six times for one address in 15 minutes.

**Evidence**

```ts
sendVerificationOTP: async ({ email, otp }) => {
  await assertOtpAllowance(email)
  await sendAuthEmail(email, 'otp', otp)
},
```

Better Auth catches an error from this callback, logs it, and answers 200. So the message "Too many codes requested for this address. Try again in a few minutes." never reaches the page.

**Failure mode:** live in Chromium and WebKit, six requests gave 5 mails. After the sixth, the page said "Enter the code we emailed to" with the address, and showed no error. The person waits for a mail that does not come, and nothing says to wait or to use the link instead.

**Recommended fix:** check the allowance in a `before` hook, where a refusal does reach the page.

```diff
+import { createAuthMiddleware } from 'better-auth/api'
 import { emailOTP, magicLink } from 'better-auth/plugins'
@@
+  hooks: {
+    before: createAuthMiddleware(async (ctx) => {
+      if (ctx.path !== '/email-otp/send-verification-otp') return
+      const email: unknown = ctx.body?.email
+      if (typeof email === 'string') await assertOtpAllowance(email)
+    }),
+  },
   plugins: [
     passkey(),
@@
       sendVerificationOTP: async ({ email, otp }) => {
-        await assertOtpAllowance(email)
         await sendAuthEmail(email, 'otp', otp)
       },
```

This was tried outside the repo. The hook with Better Auth's in-memory store gave 200 five times and then 429 with the message. The diff on a copy of HEAD passes `tsc --noEmit`. It was not run on the live server.

**Remediation brief**

- **Design intent:** one address gets at most 5 codes in 15 minutes, counted in Mongo so a restart does not reset it. The limit per visitor (15 in 15 minutes) runs before any hook and stays. An answer must not say whether an address has an account.
- **Full surface:** `src/lib/auth.ts:4` (import), `src/lib/auth.ts:127` (`hooks` beside `plugins`), `src/lib/auth.ts:143-146` (the callback). `src/app/_frontend/login.tsx:88-95` already shows the message of a refusal and needs no change. The comment in `scripts/gate-c-limits.mjs` that says the route answers 200 regardless becomes wrong. The gates are being changed in #49, so correct it there.
- **Must preserve:** exactly 5 mails for 6 requests, held by `gate-c-limits`. The same answer for a known and an unknown address with registration closed, held by `gate-registration-closed`. The hook counts every address, known or not, so the 429 says nothing about accounts. Sign-in with a code, held by `gate-a-methods`.
- **Changed on purpose:** if Mongo fails while counting, the request now fails and the page says so. Today it answers 200 and sends nothing.
- **Do not touch:** the limits themselves, and the silent answer for a new address while registration is closed. See "Reviewed and Dismissed".
- **Proof:** with this lane's server and Mailpit running and registration open, open `/login`, enter one new address, and press "Email me a code" then "Send again or change email" five times, then "Email me a code" once more. Now the page asks for the emailed code and the mailbox holds 5 mails. After the fix the page stays on the email step and shows "Too many codes requested for this address. Try again in a few minutes." The unit suite has no database, so it cannot show this. Then run `node scripts/gate-c-limits.mjs`, `node scripts/gate-a-methods.mjs` and, on a server with registration closed, `node scripts/gate-registration-closed.mjs`.

### 2. The message about a dead link can appear after a new link was sent — LOW

- **Location:** `src/app/_frontend/login.tsx:64-72`
- **Attribution:** introduced by `1018747` (`riverbed#61 Say why a sign-in link did not work`).
- **Real-world trigger:** a dead link opens the sign-in page on a slow connection. The email is filled in early, and the person presses Enter before the account request has answered. That answer took 18 to 973 ms over 15 requests on the dev server (5 in each of three engines). LOW, because signing in still works and the overlap is short. Upgrade if that request is often slower than two seconds in production.

**Evidence**

```ts
const explain = () => setError(signInLinkError(linkError))
fetch(ACCOUNT_REQUEST, { credentials: 'include' })
```

`sendMagicLink` clears the error when it starts, but the late answer sets it again.

**Failure mode:** live in Chromium, WebKit and Firefox with that answer held for 4 seconds, the card showed "Check your email for the sign-in link." and under it "This sign-in link has expired or was already used. Enter your email to get a new one." The person may think the new link is dead too.

**Recommended fix**

```diff
-import React, { useEffect, useState } from 'react'
+import React, { useEffect, useRef, useState } from 'react'
@@
   const [busy, setBusy] = useState(false)
+  const triedAgain = useRef(false)
@@
-    const explain = () => setError(signInLinkError(linkError))
+    const explain = () => {
+      if (!triedAgain.current) setError(signInLinkError(linkError))
+    }
@@
   const sendMagicLink = async () => {
+    triedAgain.current = true
     setBusy(true)
@@
   const sendCode = async () => {
+    triedAgain.current = true
     setBusy(true)
@@
                   onClick={asVoidHandler(async () => {
+                    triedAgain.current = true
                     setError(null)
```

**Remediation brief**

- **Design intent:** the message explains why the person landed here. It is of no use once they have started a new sign-in. A person who is already signed in goes to the reader without seeing it.
- **Full surface:** `src/app/_frontend/login.tsx:2`, `:46`, `:64`, `:75` (link), `:88` (code) and `:194` (passkey). These three are the only ways to start a sign-in from the email step.
- **Must preserve:** the message when nothing was started, the cleaned address, and the jump to the reader for a signed-in person, all held by `loginLinkError.test.tsx`. The three sign-in test files pass with this diff on a copy of HEAD.
- **Do not touch:** the check of the account request before the message. Without it a signed-in person sees an error for a moment.
- **Proof:** add a case to `src/app/_frontend/loginLinkError.test.tsx`: open `/login?error=INVALID_TOKEN` with an answer for the account request that the test releases by hand, send a link, then release it, and expect no alert. It must fail before the fix. Run `pnpm exec vitest run src/app/_frontend/loginLinkError.test.tsx`.

### 3. Comment hygiene — LOW

- `src/components/MarketingBlocks.tsx:115-118`: the comment says a CSS background image is "explicitly excluded from LCP candidacy per the spec", so the heading is the largest paint. That is not what Chromium does. In one live load in each theme, the last entry was the poster frame. Corrected text: "The poster is a CSS background image so that the `<video>` element is not the largest paint. Chromium still counts the frame that carries it." Pre-existing, in a comment block this branch edits.

## Needs Further Investigation

### A. A marketing page restored by Back may keep an old theme

A page kept in the browser's back-forward cache may miss a theme change made on the next page. It would then return in the old theme until a reload. The test browsers loaded the page again on Back, and there the theme was right. To settle it, open `/faq` in Safari on a phone, go to `/privacy`, pick the other theme, and go back. This is the same on `main`.

## Reviewed and Dismissed

- A new address sees "Check your email" while registration is closed, and gets nothing. On purpose: the page must not tell who has an account, and it shows that registration is closed.
- "Enter your email to get a new one" after a link refused because registration closed. The line about closed registration is on the same page, and it needs a link sent less than five minutes before closing.
- Two scripted submits in one tick send two mails. No keyboard, button or browser does this. Two real Enter keys send one.
- `error=` with no value stays in the address. No sender produces it, and nothing is shown.
- The page trusting the account request could loop with the reader. It cannot: the reader sends a visitor to `/login` with no error, and `/login` alone never sends anybody on.
- The hero video starts from the beginning after a theme change. It is another file, and it did that before without reduced motion.
- A theme from another tab is ignored after this tab's own choice could not be stored. It needs storage that refuses one write and then accepts another tab's.
- `void` in `MarketingLayout.test.tsx:40` has no reason. There is no promise there, and the policy is about results that are not awaited.

## Minor / nits

- The email field stays editable while a code is being sent. An edit in that moment makes the next step name the wrong address. The same on `main`.
- Focus falls back to the page when a step changes, also with the new button. The same on `main` for the two send buttons.
- If the browser refuses to play, the play button is already gone. The same on `main`.
- Switching the theme starts a video again that the visitor paused through the browser's own menu. With reduced motion that is new. The page has no pause button.
- With "System" chosen, a marketing page does not follow a change of the system's theme until a reload. The reader does. The same on `main`.
- "Enter on a bad address" now shows the browser's own hint, while the code button shows "Invalid email" from the server. Both are clear.

## Test quality

23 test cases added. 22 are red on the source of the merge-base. The one that is green, `says nothing to a visitor who opens the page itself`, guards the normal page against the new message and is worth keeping. No tautology and no removal test was found. The files say what jsdom cannot show and give the manual step. No gate covers `/home`, a dead link, or the list of posters, which the PR says.

## Before opening the PR

- **CI readiness:** green on HEAD.
- **Commit hygiene:** eight commits, one for each fix. Nothing to drop.
- **Likely reviewer asks:** the PR lists the sixth code under "Left open". Finding 1 asks to close it here, because the new button leads to it.

## Verdict

**Not ready to merge: finding 1 first.** It is a small change in one server file. Findings 2 and 3 can ship as they are or go along with it. Everything else in the issue is done and holds in the browsers tried.

## Remediation: 2026-12-29

Scope: finding 1 only. Findings 2 and 3 are LOW and were not approved for this pass.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `61c1af6` riverbed#61 pre-PR review 1 finding 1: Say why a sixth sign-in code was not sent | red to green: `pnpm exec vitest run src/lib/authCodeLimit.test.ts`, and live in Chromium and WebKit | 3 in `auth.ts`, plus the note the test rule asks for | proved by execution |
| 2 (LOW) | skipped | | | not approved |
| 3 (LOW) | skipped | | | not approved |

### Correction to finding 1

The recommended diff was not used. It took the check out of `sendVerificationOTP`, and two other routes share the limit through that callback: `/email-otp/request-password-reset` and `/forget-password/email-otp`. With that diff they would no longer stop at five. It also counted malformed addresses, so the sixth try with one got the limit message in place of "Invalid email". **Full surface** and **Must preserve** should have named both.

The version in `61c1af6` keeps the check in the callback for every path but the one the hook counts, and the hook counts only an address that passes the plugin's own check.

One small change is left as it is: a request with an invalid `type` is counted, so its sixth try gets 429 in place of 400. The sign-in page never sends one.

### What was run on the fix

| Check | Result |
| --- | --- |
| `authCodeLimit.test.ts`, 11 tests | Before the fix, 4 red and 7 green. The 7 hold behaviour that must not change. Each of the 11 went red under at least one of six deliberate breaks of the code or on the old code |
| Six codes for one new address on `/login`, one run each in Chromium and WebKit | Five 200s, then 429. The page stays on the email step with the address kept and shows the message. 5 mails |
| Six codes with registration closed, by HTTP, one known and one new address | The same six answers for both. No mail to the new address |
| `gate-c-limits` (trip), `gate-a-methods`, `gate-d-passkey`, `gate-registration-closed` | All pass |
| `vitest run`, `tsc --noEmit`, `eslint .` | 151 files, 2,060 tests pass. Clean |

Not run: `gate-c-limits verify-persist`, which needs a restart by hand. The counter itself did not change. The comment in `scripts/gate-c-limits.mjs` that says the route answers 200 regardless is now wrong, and is left for #49.
