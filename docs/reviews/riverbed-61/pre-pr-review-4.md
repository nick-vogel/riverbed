# Pre-PR review: riverbed#61 ten small bugs on sign-in, the marketing pages and the demo (adversarial)

**Branch:** `riverbed-61-small-ui-bugs-3` vs `origin/main` (merge-base `2fc1c17bde632ff9253db096fc2eeb8e20478be4`, `Merge pull request #60 from nick-vogel/riverbed-58-shared-links`)
**Reviewed at:** HEAD `96a05ae5ddce842c709263a792c7a084afa8a724` (`riverbed#61 pre-PR review 3`), no uncommitted changes and no untracked files, 23 files total, +1296 / -79
**Reviewed against:** `nick-vogel/riverbed#61`, `CLAUDE.md` and `.claude/rules/no-test-database.md`. The earlier review docs were not used, apart from the header and check table of review 3, read for the format.
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6 (high effort), adversarial pass

## What was verified and how

"Live" is this lane's own dev server, Mongo and Mailpit. Each live check is one run per browser or case named. "Stubbed" means the browser answered the auth routes in place of the server. The browser is Chromium unless a row names others.

| Check | Method | Result |
| --- | --- | --- |
| Setup: unit suite on HEAD | `pnpm exec vitest run` | 151 files and 2060 tests pass |
| Setup: typecheck on HEAD, with the repro files present | `pnpm exec tsc --noEmit` | Passes |
| Setup: lint of the repro files | `pnpm exec eslint docs/reviews/riverbed-61/repro` | Not checked: the lint config ignores this folder |
| 1. The "are you signed in" answer arrives after the visitor asked for a new link or code | Live page, stubbed send routes: Chromium with a 4 s delay (link and code). Chromium, Firefox and WebKit with a 600 ms delay (link). Repro test for link and code | **Broke**, every time. Finding 1 |
| 2. Odd error values: markup, empty, two values with a hash, a malformed escape | Live | Held |
| 3. Double submit: Enter pressed several times, a double click, Enter while a request is out, a three-digit code | Live page, stubbed auth routes, Chromium, Firefox and WebKit | Held |
| 4. A failed send: dropped request, a 500 with HTML, a 429 | Live page, stubbed auth routes | Held |
| 5. Enter with JavaScript off, and before it has loaded | Live, Chromium, Firefox and WebKit | Held |
| 6. Back and forward after a link was sent | Live page, stubbed auth routes, Chromium, Firefox and WebKit | Held |
| 7. `/home` with odd queries, a trailing slash, capitals, an encoded letter, HEAD | Live, `curl` | Held |
| 8. Six titles and excerpts with closing tags, comment openers, line separators, escapes and an emoji, on `/blog` and the post page | Live, with the text written to the lane's database and put back after | Held |
| 9. Hero: stored and system themes, three quick changes, reduced motion with play and then a theme change, theme and motion changed before the scripts load | Live | Held |
| 10. Theme changed in another tab, with `/`, `/login` and `/demo` open, and with storage blocked | Live | Held |
| 11. Six code requests at once for one address in two spellings, and malformed bodies | Live | Held |
| 12. Real sign-in with a code after a refused sixth request and a wrong code, and a real link opened twice | Live | Held |

**Overall:** One break. The new message for a dead sign-in link can appear after the visitor has already asked for a new link or code, and then it reads as if the new one had expired. The rest of the branch held under every other attack that ran. Fix finding 1 before the merge.

## Confirmed Issues

### 1. A new sign-in link or code is followed by a message that the link has expired — MEDIUM

- **Location:** `src/app/_frontend/login.tsx:64`
- **Attribution:** introduced. `origin/main` does not have it: the sign-in page there never reads an error value. `git log -S'signInLinkError(linkError)'` names `1018747` (`riverbed#61 Say why a sign-in link did not work`).
- **Real-world trigger:** somebody opens an expired link on a slow connection. The page is served as HTML, so they can type or autofill their email before the scripts are ready. They press "Email me a sign-in link" as soon as the button works, before the page knows whether they are signed in. With a 600 ms delay on both requests and a click 300 ms after the button turned on, it happened in Chromium, Firefox and WebKit. How often real visitors are this quick was not measured.
- **Severity:** the result is a wrong message, and signing in still works, so on consequence alone this is LOW. It is MEDIUM because of the rule that a confirmed failure in the sign-in flow with a real user path is never LOW.

**Evidence**

```tsx
const explain = () => setError(signInLinkError(linkError))
fetch('/api/users/me', { credentials: 'include' })
  .then((r) => r.json())
  .then((j) => {
    if (j?.user) window.location.href = POST_AUTH_DESTINATION
    else explain()
  })
  .catch(explain)
```

**Failure mode** — `explain` runs whenever the answer arrives, whatever the visitor has done since. `sendMagicLink` and `sendCode` clear the error when they start, and a later `explain` sets it again. The page then shows both of these, and the message stays until the visitor presses something:

> Check your email for the sign-in link.
> This sign-in link has expired or was already used. Enter your email to get a new one.

The email field it points to is not on that step. The code step shows the same message under "Enter the code we emailed to ...".

**Recommended fix** — remember that the visitor has started a sign-in, and drop the late explanation.

```diff
-import React, { useEffect, useState } from 'react'
+import React, { useEffect, useRef, useState } from 'react'
@@
+  const acted = useRef(false)
   const [registrationOpen, setRegistrationOpen] = useState(true)
@@
-    const explain = () => setError(signInLinkError(linkError))
+    const explain = () => {
+      if (!acted.current) setError(signInLinkError(linkError))
+    }
@@
   const sendMagicLink = async () => {
+    acted.current = true
     setBusy(true)
@@
   const sendCode = async () => {
+    acted.current = true
     setBusy(true)
@@
                   onClick={asVoidHandler(async () => {
+                    acted.current = true
                     setError(null)
```

This diff was applied in memory only. With it, the three repro tests and the three existing `login*.test.tsx` files pass (20 tests in 4 files).

**Remediation brief**

- **Design intent:** a dead link sends the visitor to the sign-in page with an error value. The page removes the value from the address, sends a signed-in visitor on to the reader, and explains the dead link to everybody else. The explanation answers the visit, so it is out of date once the visitor has started another way in. A ref, not state, because the pending answer must read the current value.
- **Full surface:** `src/app/_frontend/login.tsx:2` (import), `:47` (the ref, beside the other state), `:64` (`explain`), `:75` (`sendMagicLink`), `:88` (`sendCode`), `:194` (the passkey button). `submitCode` needs no line, because the code step is reached only through `sendCode`. Move the repro cases into `src/app/_frontend/loginLinkError.test.tsx`. No other page reads the error value.
- **Must preserve:** a visitor who has done nothing still gets the explanation, also when the request fails. A signed-in visitor still goes to the reader, also when the answer is late. The value still leaves the address at once. A failed send still shows its own error. `loginLinkError.test.tsx`, `loginForms.test.tsx` and `loginEarlyEmail.test.tsx` pin the first, second (with a prompt answer), third and fourth, except that no test covers a failed "are you signed in" request.
- **If the fix's own path fails:** when the send fails after the visitor acted, the page shows the send error and not the dead-link message. That is intended, because the send error is about the thing they just did.
- **Do not touch:** the form markup, the `autoComplete` spread and the disabled first button. Attacks 3, 5 and 6 held on them.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-61/repro/vitest.config.ts --root .` runs `docs/reviews/riverbed-61/repro/lateLinkError.test.tsx`. Now: 2 red, 1 green. After the fix: 3 green.

## Reviewed and Dismissed

- held: odd error values. Each value that is not empty gives one of the two fixed sentences and leaves the address. An empty value shows nothing. The rest of the query and the hash stay.
- held: double submit. One request each for the link, the code and the sign-in, in all three browsers. A three-digit code sends nothing.
- held: failed sends. Each shows a message, keeps the email and turns the button back on.
- held: Enter with JavaScript off or late. The address does not change, the email stays in the field, and with late scripts the button then turns on.
- held: Back and forward after a link was sent. The page comes back on the email step with working buttons.
- held: `/home`. Every GET and HEAD spelling that matches the route ends at `/` with the query as written. `//home` takes one extra step through `/home`.
- held: structured data. One script tag per page, no injected code ran, no hydration error, and the text reads back the same. A seventh title with half of a surrogate pair did not match, and the page heading did not match it either, so the text was already changed before the script tag was written.
- held: the hero. The poster and the video match the theme each time, the video plays again after each change, and with reduced motion the play button stays until it is pressed. Without a theme change only one poster is loaded.
- held: theme across tabs. All three pages and both switches follow dark, light and system. `/demo` with a stored dark theme logs no hydration error, only analytics calls that this lane points at a dead port. With storage blocked, the tab that was changed stays consistent, and a second tab cannot hear about it.
- held: six codes at once. Five answers of 200, one of 429, and five mails. Malformed bodies answer 400 and are not counted.
- held: real sign-in. The fifth code works after a refused sixth request and a wrong code. The first use of a link reaches `/reader`, and the second reaches `/login` with the error value.
- cleared: a sign-in request sent twice from one script step, before React renders. A browser sends each key press and click as its own event, and attack 3 used real ones.
- cleared: `src/app/_frontend/RetirementTracePanel.tsx:82`, copying with no clipboard or a refused write. `RetirementTracePanel.test.tsx` covers both and a second press, and passed in the suite run.
- cleared: the new posts dot (item 9 of the issue). This branch does not change that code, and `newItemsDotScope.test.tsx` is on `origin/main` already and passed in the suite run.
- cleared: opening `/home` through the router in the browser, where a server-only route would show nothing. No link in `src/` points to `/home`, and the site's menus use plain links.
- not run: the theme on a page the browser brings back from its cache. The Chromium run loaded the page again in place of using the cache, so it does not cover that case.
- not run: a sign-in with a passkey. The branch does not change its request.

## Verdict

Not ready: one MEDIUM break, finding 1, blocks the merge. There are no other proven breaks.

## Remediation: 2026-12-29

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `358e6e1` riverbed#61 pre-PR review 4 finding 1: Drop the dead link message once a new sign-in has started | red to green: `pnpm exec vitest run src/app/_frontend/loginLinkError.test.tsx`, the repro, and live in three browsers | 0 in the page, 2 in the test | proved by execution |

The recommended diff was used as written.

### What was run on the fix

"Live" is this lane's own server, one run per browser and case. The page was opened through a dead link on the real verify route. The delays were added in the browser, and the sends went to the real server.

| Check | Result |
| --- | --- |
| `loginLinkError.test.tsx`, 18 tests, 11 of them new | 8 red and 10 green before the fix, 18 green after |
| The repro, 3 tests | 2 red before the fix, 3 green after |
| Live, Chromium, Firefox and WebKit: a new link and a new code, with 600 ms on both requests, and with 4 s on the "who is signed in" request | The message appeared in all 12 runs before the fix and in none after |
| Live, all three: no delay, visitor does nothing | Explained, before and after |
| Live, all three: the request fails, visitor does nothing | Explained, before and after |
| Live, all three: the request fails after 4 s, visitor asked for a link | Message before the fix, none after |
| Live, all three: asked for a link, went back to the email step, waited for the 4 s answer | Message before the fix, none after. The email is not asked for again, and both send buttons are there |
| Live, Chromium: a passkey that did not complete, then the 4 s answer | The passkey message was replaced before the fix and stays after |
| `gate-a-methods`, `gate-d-passkey`, `gate-registration-closed` (its own server, registration closed) | All pass |
| `vitest run`, `tsc --noEmit`, `eslint .`, `gate-optimistic-sources` | 151 files, 2,071 tests pass. All clean |

### Seen and not changed

- A passkey prompt that is still open when the visitor asks for a link can fail later and put "Passkey sign-in did not complete. Use email instead." under "Check your email for the sign-in link." Seen live in Chromium with a passkey route that answers late. The passkey button on `origin/main` has the same handler.

## Approach decisions

- A late answer on the sign-in page: a ref records that the visitor started a sign-in, and the late explanation checks it. A ref and not state, because the pending answer has to read the current value.
