# Pre-PR review: riverbed#61 re-check of the fix for the late dead-link message (adversarial)

**Branch:** `riverbed-61-small-ui-bugs-3` vs `origin/main` (merge-base `2fc1c17bde632ff9253db096fc2eeb8e20478be4`, `Merge pull request #60 from nick-vogel/riverbed-58-shared-links`)
**Reviewed at:** HEAD `e900f870bb817cfddb62df81c565c9bb83a33b3e` (`riverbed#61 pre-PR review 4 finding 1: Record the fix in the review`), no uncommitted changes and no untracked files at the start
**Delta under review:** the fixes for `docs/reviews/riverbed-61/pre-pr-review-4.md`: `358e6e1` (`Drop the dead link message once a new sign-in has started`, the code and its tests) and `e900f87` (`Record the fix in the review`, the doc only). The closure table names `358e6e1`, the only one of the two that changes code
**Reviewed against:** finding 1 of review 4, `nick-vogel/riverbed#61` and `CLAUDE.md`
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6 (high effort), adversarial pass, re-check

## What was verified and how

"Live" is this lane's own dev server, Mongo and Mailpit, one run per browser and case. The answer is the reply to "who is signed in", which the browser delayed, dropped or replaced where a row says so.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1, the preserved repro | `pnpm exec vitest run --config docs/reviews/riverbed-61/repro/vitest.config.ts --root .` | 3 of 3 pass on HEAD. With the page from the parent of `358e6e1`, 2 fail |
| Finding 1, the tests the fix added | `pnpm exec vitest run src/app/_frontend/login`, on HEAD and with the parent's page | 28 of 28 pass on HEAD. With the parent's page, 8 of the 11 new tests fail and the other 20 pass |
| Finding 1, live: a new link by button, by Enter, a new code, all with the answer after 4 s, and a new link with the request dropped after 4 s | Chromium, Firefox, WebKit, send routes stubbed | No dead-link message in any of the 12 runs |
| Visitor who pressed nothing: prompt answer, after 4 s, dropped at once, dropped after 4 s, a 500 with HTML, and email typed but nothing pressed with a 4 s answer | Live, the same three browsers | Explained in all 18 runs |
| Signed-in visitor: prompt answer, after 4 s, and after 4 s with a new link already asked for | Live, the same three browsers, answer stubbed as signed in | The page asked for `/reader` in all 9 runs |
| Passkey after a dead link from the real verify route: after the explanation, and before a 3 s answer | Live, Chromium, virtual authenticator, real sign-in routes | Signed in and on `/reader` both times |
| Passkey prompt still open when the answer comes, then accepted, and then refused | The same, with the prompt held by a script in the page | Accepted: signed in, on `/reader`. Refused: only the passkey message shows |
| Theme on a page restored from the Back cache | Live, Chromium with the cache on (`/` and `/login`, theme changed on the next page or in another tab), and Firefox with the cache on (`/`) | Chromium held. Firefox: finding 1 below |
| The same in WebKit | Live | Not checked: the test build of WebKit loaded the page again in place of restoring it |
| `gate-d-passkey`, `gate-a-methods` | Live, one after the other | Both pass |
| Unit suite, typecheck, lint on HEAD | `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm exec eslint .` | 151 files and 2071 tests pass. Both others are clean |

Of the live rows, the Chromium runs for a prompt answer, 4 s, dropped, dropped after 4 s and a 500 were also done through the real verify route, with the same result. The rest opened the address that route sends people to, `/login?error=INVALID_TOKEN`, because the sign-in rate limit stops a long series of links.

**Overall:** Finding 1 of review 4 is closed, and `358e6e1` broke nothing that worked before. One LOW was seen outside the re-check, and `origin/main` has it too. Nothing here blocks the PR.

## Prior-review closure

One finding: fully fixed. The message no longer appears once the visitor has asked for a link or a code or pressed the passkey button. Everybody else still gets it.

## Confirmed Issues

### 1. In Firefox, going Back shows the old theme — LOW

- **Scope:** outside the re-check. The fix for review 4 does not touch this code, so this is a follow-up and not a fix round.
- **Location:** `src/providers/Theme/shared.ts:140` and `src/providers/Theme/shared.ts:159`
- **On `origin/main` too:** yes, so pre-existing and untouched. The branch added `followThemeOfOtherTabs` in `0293d7c` (`riverbed#61 Change the page's theme with a choice made in another tab`). With that function switched off, which is how `origin/main` behaves, the result in Firefox is the same.
- **Real-world trigger:** open the homepage, go to another marketing page, change the theme there, press Back. Firefox was run with its Back cache switched on, because the test build has it off. How often this happens to visitors was not measured.
- **Severity:** the page keeps working, all of it is in the one old theme, and a reload or a press on the switch puts it right.

**Evidence**

```ts
const notify = () => onChange(readThemePref())
window.addEventListener('storage', notify)
window.addEventListener(themeChangeEvent, notify)
```

**Failure mode** — the restored page hears of a change only through `storage`, and in Firefox that event did not reach it. Stored: dark. Shown: a light page, the switch on "system" and the light video. Chromium did update the restored page, so there the branch is right, and without `followThemeOfOtherTabs` the page stayed light with the switch on dark.

**Recommended fix** — read the stored choice again when the page is shown.

```diff
   window.addEventListener('storage', notify)
+  window.addEventListener('pageshow', notify)
   window.addEventListener(themeChangeEvent, notify)
   return () => {
     window.removeEventListener('storage', notify)
+    window.removeEventListener('pageshow', notify)
     window.removeEventListener(themeChangeEvent, notify)
   }
@@
   window.addEventListener('storage', follow)
-  return () => window.removeEventListener('storage', follow)
+  window.addEventListener('pageshow', follow)
+  return () => {
+    window.removeEventListener('storage', follow)
+    window.removeEventListener('pageshow', follow)
+  }
```

This was applied in memory only. With it, the restored Firefox page is dark, with the switch on dark and the dark video, and the 53 tests in the 7 files that touch the theme, the layout and the marketing blocks pass.

**Remediation brief**

- **Design intent:** storage holds the choice, and each page reads it again when told of a change. A page coming back from the cache is one more moment to read it.
- **Full surface:** the two functions in `src/providers/Theme/shared.ts`. The switch in `src/components/MarketingLayout.tsx:40` and the demo in `src/app/_frontend/readerFixtureAdapter.ts:436` subscribe through the first one and need no change. Tests go in `src/providers/Theme/shared.test.ts`.
- **Must preserve:** the change from another tab, the change in the same tab, and the choice kept for the page when storage is blocked. `shared.test.ts` and `MarketingLayout.test.tsx` cover the theme code. `pageshow` also fires on a normal load, where reading again gives the same value.
- **If the fix's own path fails:** when storage cannot be read, `readThemePref` already falls back to the kept choice or to system.
- **Do not touch:** `src/app/_frontend/login.tsx`. The re-check found nothing wrong there.
- **Proof:** with this lane's server running, `node docs/reviews/riverbed-61/repro/themeAfterBack.mjs` exits 1 now and must exit 0 after. Add `--as-main` for the run without `followThemeOfOtherTabs`.

## Reviewed and Dismissed

- held: a new link, a new code or Enter before a late or dropped answer. No dead-link message in three browsers.
- held: a visitor who pressed nothing. The explanation shows with a prompt, late, dropped or broken answer.
- held: a signed-in visitor. The page goes to `/reader`, also when the answer is late and a link was asked for.
- held: a passkey after a dead link, with the prompt answered before and after the late answer, and refused.
- held: the theme on a page Chromium restored from its Back cache, with the page, the switch and the video all on the new theme.
- not run: the theme on a page WebKit restores from its Back cache. The test build did not restore it.

## Verdict

Ready to open the PR. Finding 1 of review 4 is closed with no regression, and there is no proven break of MEDIUM or higher. The one LOW is a follow-up, and `origin/main` has it too.
