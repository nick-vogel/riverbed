---
title: API token creation UX (the pattern, and Riverbed's implementation)
status: implemented
asana: 1216878934354676
created: 2026-08-04
updated: 2026-08-04
---

# API token creation UX

Asana: [Riverbed — improve the API token creation experience](https://app.asana.com/1/1212911291748732/project/1216862089782589/task/1216878934354676)

This is a **reference** as much as a spec. Riverbed is not the last place that will issue a
credential, and the industry pattern below is worth writing down once rather than re-deriving.

## The pattern (what credential-issuing products converged on)

Every mature API-key UI does the same five things. Sourced from Stripe's own key documentation
and the general best-practice writeups, checked 2026-08-04:

1. **Name the credential at creation, and require it.** A key is identified only by its name once
   it is in the list. "Show a label, let users name keys at creation" is the explicit
   recommendation. An unnamed key makes revocation guesswork the moment there are two.
2. **Show the secret exactly once, and say so.** Stripe: "When you create a secret API key in the
   Stripe Dashboard, you see it one time. Immediately store the key in your platform's secrets
   vault." The UI must state that it cannot be retrieved and that the remedy is to revoke and
   reissue, not to go looking for it.
3. **Give it a copy button.** The guidance is to avoid making the user read or hand-select the
   value at all. Hand-selecting a 64-character hex string is the single worst moment to add
   friction, because it is the only moment the value exists.
4. **The list shows name and creation date, never the secret.** Stripe's dashboard "lists your
   managed API keys but doesn't expose complete keys."
5. **Prefix the token so it is greppable.** Stripe's `sk_live_` / `rk_live_` exist so you can audit
   "source code, configuration files, and CI/CD pipelines" for leaked keys. This is the one item
   Riverbed does NOT do — see Out of scope.

Sources: [Stripe, API keys](https://docs.stripe.com/keys) ·
[Stripe, keys best practices](https://docs.stripe.com/keys-best-practices) ·
[Zuplo, API key best practices](https://zuplo.com/blog/api-key-best-practices) ·
[freeCodeCamp, best practices for building API keys](https://www.freecodecamp.org/news/best-practices-for-building-api-keys-97c26eabfea9/)

## Problem / Goal

Riverbed's create-token screen (Settings → API tokens) is the first thing any bridge-client user
touches, and it broke four of the five. Surfaced 2026-07-24 while creating a token for the
obsidian-riverbed plugin walkthrough, described again by Nick on 2026-08-04:

- The name was **optional** and Create was always enabled, so the natural one-click path produced
  rows the list could only render as `(unlabeled)`.
- The revealed token had **no copy affordance at all** — only a button reading "Done, I've copied
  it", asking the user to confirm an action the UI never offered, on a value shown exactly once.
- The name field sat **detached below** the token it had just named, reading as an unrelated
  second step.
- A **failed create returned silently**: the button moved, no token appeared, nothing said why.

## In scope

- A two-step **dialog**: name it, then reveal it once. Replaces the inline form.
- Name required; the suggestion appears as a placeholder, never as a value.
- Copy as the primary action on the reveal step, with a text confirmation.
- A guard on leaving the reveal step uncopied.
- Name and creation date in the token list.
- Error surfacing on a failed create and on a denied clipboard write.

## Out of scope

- **Token prefixes** (item 5 above, e.g. `rvbd_`). Genuinely valuable — it is what makes a leaked
  token greppable in a dotfile or a vault — but it changes the token format and belongs with the
  auth path, not with this screen. Deferred to its own task.
- **Renaming an existing token.** The list has no rename affordance. Not needed once the name is
  required at creation, and adding one would be the larger change that the rejected
  generate-then-rename design implied.
- **Revealing an existing token.** Impossible by construction: only the sha256 hash is persisted
  (`src/collections/ApiTokens.ts`). This is correct and stays.
- **Scoping or expiry on tokens.** Riverbed's tokens are already outbox-only by construction.

## Acceptance criteria

All verified by `scripts/gate-token-ux.mjs` unless noted. Assertion counts are
deliberately not restated here — they drift, and the gate's own output is the
authority.

1. Settings offers a Create token button and no inline name field.
2. The dialog's name field opens empty, with a non-empty placeholder suggestion.
3. Create is disabled until a name is typed, including for a whitespace-only name.
4. Enter in the name field submits, so the flow needs no mouse.
5. The reveal step shows the raw 64-character token and names the token it just made.
6. The reveal step states that this is the only time the token is shown.
7. Escape (and the overlay, and the corner X, which share one handler) does not close the reveal
   step while the token is uncopied; it warns first. A second attempt closes.
8. Copy puts the exact revealed token on the clipboard and confirms in text, in a live region, not
   by colour or icon alone.
9. Copying retracts the uncopied warning, and Done then closes in one press.
10. The token appears in the list under its name with its creation date, never as `(unlabeled)`.
11. Reopening the dialog returns to the name step with no stale secret and no previous name.
12. Cancel closes without creating anything.
13. The suggestion string is stable, locale-independent and never blank, and contains no em-dash.
    Verified by `src/lib/tokenLabel.test.ts`. The branch order is pinned against real mobile
    user-agents (every iOS UA contains "like Mac OS X", which the Mac branch matches), and the
    known limit is pinned too: desktop-mode iPadOS is byte-identical to a Mac and is suggested as
    "Mac".
14. The name is required **server-side** as well as in the dialog: `POST /app-tokens` trims the
    label and returns 400 for a missing, empty or whitespace-only one. A rule enforced only by a
    disabled button is one a direct POST ignores.
15. A create that fails is always reported, never silent — HTTP failure, 401, a 200 carrying
    `ok:false`, a non-JSON body, a transport throw, and a success missing its token all surface the
    same message. Verified by `src/lib/tokenCreate.test.ts`.
16. A failed refresh of the token list after a **successful** create never reports the create as
    failed. Verified by `src/lib/tokenCreateFlow.test.ts`.
17. A create the user abandoned (cancelled, with or without reopening the dialog) never reveals its
    token, never overwrites what is being typed, and never reopens a closed dialog — but the list
    is still refreshed, so the credential it minted stays visible and revocable. Verified by
    `src/lib/tokenCreateFlow.test.ts` and two gate legs, one of which exists specifically to
    isolate the close-side guard.

## Constraints

- The reveal-step guard must **not** be a hard trap. Escape has to keep working for keyboard use;
  losing a token the user can simply reissue is a smaller harm than a dialog they cannot leave.
- Icons inside `itemBtnClass` pills need `[&_svg]:size-3`; lucide's 24px default is roughly twice
  the pill's 0.72rem text. Fixed in the helper, not at the call site.
- Repo copy rule: no em-dashes in UI strings.

## Open questions

- Token prefix (`rvbd_…`) — decided 2026-08-14: worth doing, prefix confirmed as `rvbd_`. Still its own task (RVBD-55), not yet implemented.

## Review log

- **Round 1** (2026-08-04): 2 BLOCKING, 7 ADVISORY. Blocking — `loadSettings()` sat inside the
  create's try/catch, so a failed list refresh reported the CREATE as failed under a token that
  had just been created; and the fixed silent-failure bug had no test (reverting it left the suite
  green). Both fixed. 6 of 7 advisories also actioned, including a **fabricated test fixture**: the
  iPad user-agent in `tokenLabel.test.ts` was one no real device sends, and its comment gave the
  wrong reason for the branch order.
- **Round 2** (2026-08-04): 2 BLOCKING, 3 ADVISORY. **Round 1's own fix was wrong.** The staleness
  guard asked "is the dialog closed now", which is false again the moment the user reopens it, so
  cancel-then-retry (the natural response to a slow create) revealed the abandoned token in the new
  dialog under the old name; the reopened dialog was also stuck on a disabled "Creating…" button.
  Replaced with a generation counter, and the whole flow extracted to `lib/tokenCreateFlow.ts` so
  it is testable. Advisories actioned: the stale path now refreshes the list too (an abandoned
  token was live but invisible, so unrevocable), the gate uses the repo's `onExitCleanupFixtures`
  helper instead of a partial hand-rolled block, and `CreateTokenResult` dropped an unread `id`
  that could serialize as the string "undefined".
- **Round 3** (2026-08-04): 2 BLOCKING, 2 ADVISORY, both blockers reproduced against the live app,
  and **both introduced by round 2's fixes** — the third round in a row where the fix carried the
  next defect. (1) `setCreatingToken(false)` was cleared unconditionally after the flow, to unstick
  a reopened dialog. But an abandoned request's continuation then cleared the flag belonging to the
  RETRY that replaced it: the button flipped back to "Create token" mid-request, a second click
  minted a duplicate, and both reveals landed in the same dialog, silently swapping the secret on
  screen. Now cleared only when the generation still matches; `openTokenDialog` already covers the
  reopen case. (2) The refresh-even-when-stale added in round 2 called the whole of `loadSettings`,
  which also rewrites the capture-template editor from the server — so a late-landing abandoned
  create destroyed unsaved edits one section down. Split `loadTokens()` out and pass that.
  Advisories actioned: the walk-away gate leg had no interception-took assertion (it could crash
  rather than fail), and the stranded `creatingToken` on the walk-away path is now documented.
- **Round 4** (2026-08-04): the round-3 fixes were confirmed CORRECT, and both mutations that
  should catch them do. Two remaining gaps, neither introduced by round 3. (1) AC 7's second
  sentence, "a second attempt closes", was claimed as gate-verified and was verified by nothing:
  every leg either copied before leaving or ended with the dialog still up. Proven by deleting
  `&& !tokenCloseArmed` — turning the reveal step into a dialog that can never be left uncopied,
  which the Constraints section explicitly forbids — and watching the whole gate stay green. Now
  pinned by its own leg. (2) `revokeToken` still called the whole of `loadSettings`, so revoking a
  token destroyed unsaved capture-template edits: byte-for-byte the same data loss round 3 blocked
  on, one handler away, behind a comment in the round-3 fix that wrongly claimed the other callers
  were unaffected. Being user-initiated was never the protection; the user initiated a revoke, not
  a template reload. Pre-existing on `main`, fixed on sight because it is the same failure class.
- **Known and accepted, not fixed:** two concurrent `loadTokens` calls are last-write-wins on
  `setApiTokens`, so if an older GET resolves later the list can briefly omit the newest token. The
  window is milliseconds, it self-heals on the next refresh, and it was not reproducible; adding an
  ordering guard was judged more risk than the defect.
- **AC 17's letter versus its spirit** is why round 3 caught (2): the gate proved the *dialog's own*
  field survived an abandoned create, and the damage was one section away, outside what the
  assertion looked at. A passing assertion bounded to the wrong surface reads exactly like a
  passing assertion.
- Two mutation-testing notes worth keeping. A locator matching nothing THROWS, and a thrown gate
  prints no FAIL line, so a crash reads as a pass to anything grepping — two assertions were
  rewritten to resolve through `count()` first. And the reader's service worker re-issues every
  request including POSTs from its own thread, so `page.route` never sees them; the cancel-then-retry
  leg silently asserted nothing until the context was given `serviceWorkers: 'block'`.
