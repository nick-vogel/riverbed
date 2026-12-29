# Pre-PR review: riverbed#45 Small UI bugs, re-check of review 3 (adversarial)

**Branch:** `riverbed-45-small-ui-bugs` vs `origin/main` (merge-base `38903d7a5d00eec1fbfa89a1355bc140e0ccbecf`)
**Reviewed at:** HEAD `c5f515dd597eee3fcf9e5ff2a5309fc66d3c461b` (riverbed#45 pre-PR review 4), no uncommitted changes. No code changed after `ee71a2d`, only review docs.
**Delta under review:** `--recheck` of `docs/reviews/riverbed-45/pre-pr-review-3.md`. Its six fix commits are listed below. The closure table names the same six.
**Reviewed against:** the six findings in review 3, and what each said should change
**Date:** 2026-12-28
**Reviewer:** Opus 5.6 (effort level not visible to the reviewer), 1 reader, no agents, as a re-check asks

| Finding | Fix commit |
| --- | --- |
| 1 | `4e83515` an email submitted before the page was ready was thrown away |
| 2 | `a4335f0` pressing Remove twice reported a removed passkey as not removed |
| 3 | `59a3225` "Try again in a minute" could be wrong after a minute |
| 4 | `6bc2a17` an older move that failed late said a saved move did not save |
| 5 | `cd0c75a` pressing Unsubscribe twice said it did not complete when it did |
| 6 | `48a6a84` a rename that saved closed the next rename and dropped its text |

## What was verified and how

"Live" means a real browser against this worktree's running app and its own database, with analytics pointed at a discard port. "Parent" is the commit before a fix.

| Check | Method | Result |
| --- | --- | --- |
| Preserved repros | all six cases of `repro/live-breaks.mjs`, live | 6 of 6 exit 0 |
| Each fix's own test can fail | the fix's test file on its parent's source, six times | red all six times, each on that fix's one test |
| Tests from before each fix, on the fixed code | the parent's test file on HEAD's source, six times | all pass, except the one assertion that holds the old notice text, which finding 3 changed on purpose |
| Finding 1: type early, press Enter or click before the scripts arrive, then press once ready | live, on a first load, a reload and a return with Back, in Chromium, WebKit and Firefox | 16 of 18 keep the email and send it once. Firefox with Back loses it, both ways of pressing. Finding 1 below |
| Finding 1 in Firefox with its default back cache on | live, `repro/firefox-back.mjs` | email lost, 3 of 3. With the recommended fix, kept and sent once, 3 of 3 |
| Finding 1 in Firefox when the page comes back from the back cache, or after that cache has expired | live, expiry cut to 3 seconds | no failure. A cached page is still running, and an expired one had its button disabled |
| Finding 2: a dropped removal, a refused one, then one that works, then two passkeys at once | live | all right, one request for each press |
| Finding 4: one move that fails, an older one that fails late, the newest one that fails, and a second feed moved in between | live | all right |
| Finding 5: a dropped unsubscribe tried again, then two feeds at once, then a list reload that fails | live | all right |
| Finding 6: typing all the way through the save, by folder and A to Z, with the row moving in the list | live | every letter kept, and focus stays in the field. A saved rename still closes its own editor |
| Unit suite, typecheck, lint | two shards of `pnpm exec vitest run`, `pnpm typecheck`, `pnpm lint` | 133 files, 1819 tests, pass. No type or lint errors |
| Component repros | `pnpm exec vitest run --config docs/reviews/riverbed-45/repro/vitest.config.mjs` | 7 of 7 pass |
| Gates `waitlist`, `waitlist-anchor`, `d-passkey`, `subs`, `account-prefs`, `reddit-refresh-notice` | one at a time | all pass |
| Gate `manage-feeds` | one at a time, three runs | first run failed 2 of 33 assertions, both on the reader's sidebar unsubscribe. The next two runs passed 33 of 33. See Reviewed and Dismissed |
| Gate `analytics` | one at a time | its waitlist assertions pass. It fails on "exactly one demo_start", which is known on this branch and is not from these fixes |
| The recommended fix below | typecheck, lint on the changed file, and the component's tests, in a scratch copy. The browser effect by adding the attribute to the served page | pass |
| Safari itself, and a real phone | not available here. WebKit stood in for Safari | **NOT RUN** |

**Overall:** Five of the six findings are closed, and no fix broke anything that worked. Finding 1 is closed in Chromium and WebKit, and on a first load and a reload in Firefox. It is still open for a Firefox visitor who comes back with Back after leaving while the page was still loading. One attribute closes it.

## Prior-review closure

| Finding | Verdict | Regression check |
| --- | --- | --- |
| 1 (MEDIUM) an email submitted before the page is ready is thrown away | **not closed** in one case, finding 1 below | none found |
| 2 (MEDIUM) pressing Remove twice reports a removed passkey as not removed | closed | none found |
| 3 (LOW) "Try again in a minute" can be wrong after a minute | closed. The feed was still refused after 61 seconds, and the notice now says a few minutes | none found |
| 4 (LOW) an older move that fails late says a saved move did not save | closed | none found |
| 5 (LOW) pressing Unsubscribe twice says it did not complete when it did | closed | none found |
| 6 (LOW) a rename that finishes closes the next rename and drops its text | closed | none found |

Fully fixed: 5. Partly fixed: 1 (finding 1, all but a return in Firefox). Untouched: 0.

## Approach decisions

The decisions in reviews 1 to 4 stand. One addition:

- **A button that is disabled until hydration (finding 1):** it also carries `autocomplete="off"`, so Firefox does not bring back its earlier enabled state.

## Confirmed Issues

### 1. In Firefox, an early press after going Back still throws the email away — MEDIUM

- **Location:** `src/components/MarketingBlocks.tsx:317-321`
- **Attribution:** pre-existing. The lost email was there at the merge-base, where the button had no disabled state before hydration. `4e83515` closes it everywhere tested except here.
- **Real-world trigger:** a visitor on a slow connection opens the homepage in Firefox and leaves while its video poster, fonts or video are still loading. They come back with Back, type an email and press Enter or the button before the scripts arrive. How often this happens was not measured. The severity is review 3's, as a re-check asks, because the result is the same. The reach is much smaller than it was: one browser, and only on such a return.

**Evidence**

```tsx
      <button
        type="submit"
        data-testid="waitlist-submit"
        disabled={!ready || status === 'submitting'}
```

**Failure mode:** the server sends the button disabled, but Firefox restores the state the button had when the visitor left, which was enabled. The form has no handler yet, so the press submits it natively. The page reloads at `/?`, the field is empty, and nothing reaches the waitlist. Executed 3 of 3 times with Firefox's default back cache settings: `{"enabledEarly":true,"kept":false,"posts":0}`. When Firefox can keep the page in its back cache, the page comes back running and nothing is lost. Files that are still loading keep it out of that cache.

**Recommended fix**

```diff
         data-testid="waitlist-submit"
         disabled={!ready || status === 'submitting'}
+        {...{ autoComplete: 'off' }}
```

**Remediation brief**

- **Design intent:** the button is disabled from the server's HTML until React owns the form, because a native submit can only lose the email. The browser must not override that. `autocomplete="off"` on a button tells Firefox not to restore its disabled state. React's types have no `autoComplete` on a button, so a plain attribute does not typecheck, and the spread is how it gets through. React writes it to the HTML as `autocomplete="off"`.
- **Full surface:** `src/components/MarketingBlocks.tsx:317-321`, the one button. Add the attribute to the check in `src/components/MarketingBlocks.test.tsx`, in "cannot be submitted until hydration, when the browser would reload the page and lose the email", by reading it from the server-rendered markup. jsdom does not restore form state, so the unit test can only prove that the attribute is there.
- **Must preserve:** the first press after the page is ready sends an early email once, an empty field gets "Enter your email to join.", and a second press while sending does nothing. `src/components/MarketingBlocks.test.tsx` and `scripts/gate-waitlist.mjs` pin these. The email field keeps `autoComplete="email"`: put the attribute on the button and not on the form, or browsers stop offering the visitor's address.
- **Do not touch:** `src/hooks/use-early-text.ts`. It held in all three browsers.
- **If the fix fails:** a browser that ignores the attribute behaves as it does today.
- **Proof:** with this worktree's server running, and after `pnpm exec playwright install firefox`, run `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-45/repro/firefox-back.mjs`. The server needs the same two values. It exits 1 now and must exit 0 after. With `--try-fix` it adds the attribute to the served page, and exits 0 now.

## Reviewed and Dismissed

- held: the two failures in the first `gate-manage-feeds` run. They are on the reader's own sidebar unsubscribe in `src/app/_frontend/reader.tsx`, which none of the six fixes touch. The gate reads the result 400 ms after the press, and other heavy work was running at the time. A likely reason, not measured: the machine was slow. Two runs with nothing else of this review running passed.
- held: pressing Unsubscribe again on a row that is still listed because the reload failed. Nothing is sent, and the panel keeps saying that the list may be out of date, with "Try again" beside it. That button cleared the row.
- held: the newest move fails after an older one saved. The panel says that the move did not save, which is true of the last thing the person did.
- cleared: a passkey that can never be removed again after an error. `src/app/_frontend/AccountPanel.tsx:233` releases the guard on every outcome.
- cleared: a feed that was unsubscribed, added again, and then ignored by the guard. `src/app/_frontend/ManageFeedsPanel.tsx:152` keys the guard on the subscription, and adding the feed again makes a new one.

## Verdict

**Not ready to merge: 1 finding not closed, MEDIUM.** Five of review 3's six findings are closed and no fix caused a regression. Finding 1 needs one attribute on the waitlist button.

## Remediation: 2026-12-28

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `ebd6a1d` in Firefox, an early press after going Back threw the email away | red to green: `MarketingBlocks.test.tsx`, "cannot be submitted until hydration, when the browser would reload the page and lose the email". Live: `repro/firefox-back.mjs` exited 1 before the fix, and 0 in 3 of 3 runs after it | 2: why the attribute is a spread, and what the unit test cannot prove | proved by execution |

No agent verified this fix. It is MEDIUM and its proof was run.

Checked on the code of `ebd6a1d`:

- `pnpm typecheck`, `pnpm lint`, `pnpm build` and the unit suite in two shards (133 files, 1819 tests) pass.
- `repro/live-breaks.mjs early-press` exits 0. The gates `waitlist` and `waitlist-anchor` pass, one at a time.
- Firefox was Playwright's build, 151.0. The live runs used the dev server, with analytics pointed at a discard port.

No gate was edited.
