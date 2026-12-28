# Pre-PR review: riverbed#42 Remove unused and repeated UI code

**Branch:** `riverbed-42-unused-ui-code` vs `origin/main` (merge-base `d7a769c943f4daa929f519d1dccc4a929167edd0`)
**Reviewed at:** HEAD `4c8d953f7da78616017ab7886523641b7d5c206d` (riverbed#42 Read a subscription's folder id in one place), no uncommitted changes, 23 files, +172 / −408
**Reviewed against:** nick-vogel/riverbed#42, `CLAUDE.md`, `.claude/rules/`, the global rules. No plan docs. First review of this branch (`--fresh`).
**Date:** 2026-12-28
**Reviewer:** 2 code-review agents + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | pass |
| Lint | `pnpm lint` | pass |
| Unit suite | `pnpm exec vitest run` | 126 files, 1740 tests, pass |
| Production build | `vite build` in a scratch checkout of HEAD | pass |
| Lockfile | `pnpm install --frozen-lockfile --lockfile-only` on a scratch copy | in step with `package.json` |
| Email typed before hydration | Playwright on the lane's server with scripts held back, Chromium and WebKit; then the repro test on HEAD and at the merge-base | regression, finding 1 |
| Grid summary clamp | `/demo` grid at 1280 and 390 px, Chromium and WebKit: computed style and height under `line-clamp-3` against the old inline style | identical. No demo summary was long enough to be cut, so a cut summary was compared by its declarations only |
| Toolbar markup | agent, 288 prop combinations rendered at base and HEAD, class and attribute order normalised | identical |
| Server adapter requests | agent, 15 calls at base and HEAD: URL, method, headers, credentials, body, result | identical |
| Inline theme script | agent, 45 combinations of stored value and `matchMedia` shape at base and HEAD | identical |
| Empty state markup | agent, 6 variants, normal and compact | only `data-link-id` is gone, and nothing selects on it |
| Bulk delete's `errors` | agent, read in the installed payload 4.0.0-beta.15 | always an array on a resolved delete |
| Login `webauthn` token | agent, installed passkey client: autofill defaults to off, and nothing turns it on | token had no effect |
| Gates that need no mailbox | one at a time on this lane's server: `optimistic-sources`, `capture-consumers`, `module-boundary`, `emdash-oracle`, `waitlist`, `waitlist-anchor`, `demo`, `demo-modules`, `demo-fixture`, `demo-outbox`, `demo-optimistic`, `demo-reading`, `demo-shortcuts`, `demo-stateless`, `demo-swipe`, `demo-phone`, `demo-chrome`, `demo-frame`, `demo-banner`, `demo-a11y`, `features`, `feed-cascade`, `pages-render`, `templates` | 24 of 24 pass |
| Gates that need this lane's Mailpit | the container was not running, and this review starts no infrastructure | **NOT RUN**, listed under "Before opening the PR" |
| Firefox | not installed for Playwright | not run |
| New tests against the base | the branch adds no test | not applicable |
| Recommended fixes | `repro/recommended-fixes.patch` applied to a scratch checkout of HEAD: typecheck, lint on the changed files, full suite, repro | all pass (1739 tests, one duplicate removed) |

**Overall:** The clean-up holds almost everywhere. One removal is wrong: the waitlist's empty-email check can run, and without it the form sends an empty request and shows a different message. Fix that, and run the mailbox gates, before the PR opens. The rest is small leftovers of the same clean-up.

## Approach decisions

- Waitlist: restore the check as it was, and hold it with a hydration test. Precedent for the test: `src/app/_frontend/demoTheme.test.tsx`. Reading the field's own value is finding 2, a behaviour change with its own issue.
- The save call: `sendSave` and `resaveFromOutbox` stay two functions that share `jsonInit`. They read the reply differently on purpose (`src/app/_frontend/readerServerAdapter.ts`, comment above `resaveFromOutbox`), so merging them would change behaviour.
- Waitlist test: the stubbed route refuses the email, because an accepted one also fires the `waitlist_submit` analytics event.
- System theme: `getImplicitPreference` is the one place the theme module asks. The inline script keeps its own copy, because it runs before any module loads.

## Confirmed Issues

### 1. The waitlist form sends an empty email when the field was filled before the page became interactive — MEDIUM

- **Location:** `src/components/MarketingBlocks.tsx:210`
- **Attribution:** introduced, by `c1c84a7` (riverbed#42 Remove the waitlist's empty email message, which the browser never lets show). `git show d7a769c:src/components/MarketingBlocks.tsx` holds the check.
- **Real-world trigger:** a visitor on a slow connection types an email before the scripts load, then presses the button. Browser autofill in the same window is a likely second path, not tested.

**Evidence**

```tsx
    const value = email.trim()
    setStatus('submitting')
```

**Failure mode:** The browser validates the text in the field. `submit` reads React state. Text entered before hydration is in the field and never reaches state, so `required` passes and `value` is `''`.

| Code | Request sent | Message shown |
| --- | --- | --- |
| merge-base | none | "Enter your email to join." |
| HEAD | `{"email":"","sourcePage":"/"}` | "A valid email address is required" |

Both rows were seen in real Chromium and WebKit with `early@example.com` visible in the field. The merge-base row there is HEAD with the check put back into the served module; the repro test covers the true merge-base. The route refuses the empty email with a 400 before the rate limiter, so no row is written and no allowance is spent. It still breaks the issue's first criterion on both halves: what a person sees and what a request sends. The commit's claim that the browser never lets the message show is false.

**Recommended fix**

```diff
     const value = email.trim()
+    if (!value) {
+      setError('Enter your email to join.')
+      setStatus('error')
+      return
+    }
     setStatus('submitting')
```

Move the repro test into `src/components/MarketingBlocks.test.tsx`, so the check is not removed again as dead code.

**Remediation brief**
- **Design intent:** the marketing pages are server rendered, so the form can be used before React owns it. The check is the only thing between an empty state value and the network.
- **Full surface:** `src/components/MarketingBlocks.tsx:210`; new `src/components/MarketingBlocks.test.tsx`. `WaitlistForm` is the only caller of `/app-waitlist` in the app.
- **Must preserve:** a filled field still posts the trimmed email; typing clears the error; `data-testid="waitlist-error"`; `scripts/gate-waitlist.mjs` and `scripts/gate-waitlist-anchor.mjs`.
- **Do not touch:** `required` and `type="email"`, which still stop an empty field.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-42/repro/vitest.config.mjs`. Today 1 failed, 1 passed. After the fix 2 passed. It passes 2 of 2 at the merge-base.

### 2. An email typed before the page became interactive is never submitted — MEDIUM

- **Location:** `src/components/MarketingBlocks.tsx:210`
- **Attribution:** pre-existing, untouched. The merge-base run in finding 1 shows it: the field holds a valid email and the form still says "Enter your email to join."
- **Real-world trigger:** as finding 1.

**Evidence:** `const value = email.trim()` reads state, which holds `''` while the field holds the email.

**Failure mode:** the visitor is told to enter an email they can see in the field, and has to edit it before the button works. Some will leave. How many meet this was not measured.

**Recommended fix:** a follow-up issue, not this branch, because it changes what a person sees. Read the submitted value from the field itself, through a ref or the form's data.

**Remediation brief**
- **Design intent:** the field is controlled by React state, and hydration does not copy existing field text into state.
- **Full surface:** `src/components/MarketingBlocks.tsx:210` and the field in the same component. The login page's email field (`src/app/_frontend/login.tsx`) is also controlled and its buttons read the same kind of state; it was not tested.
- **Must preserve:** the check from finding 1 for a value that really is empty.
- **Do not touch:** anything on this branch.
- **Proof:** the second test in `docs/reviews/riverbed-42/repro/waitlist-before-hydration.repro.test.tsx`. That fix changes its expectation to one request that carries `early@example.com`.

### 3. The branch that cannot run was removed from the inline script and left in its twin — LOW

- **Location:** `src/providers/Theme/shared.ts:149`, `src/app/_frontend/reader.tsx:3104`, `src/providers/Theme/shared.ts:64`
- **Attribution:** pre-existing. `e7cd66d` edited this function's signature and `2ea55c1` removed the same branch from `src/providers/Theme/InitTheme/index.tsx`.
- **Real-world trigger:** none, so LOW. It is the class of code the issue asks to remove.

**Evidence**

```ts
export const getImplicitPreference = (): 'dark' | 'light' | null => {
  const hasImplicitPreference = typeof mql.matches === 'boolean'
  if (hasImplicitPreference) {
    return mql.matches ? 'dark' : 'light'
  }
  return null
}
```

**Failure mode:** `matches` is always a boolean, so `return null` and the caller's `?? 'light'` cannot run. `applyThemePref` in the same file writes the same question out again.

**Recommended fix**

```diff
-export const getImplicitPreference = (): 'dark' | 'light' | null => {
-  const mediaQuery = '(prefers-color-scheme: dark)'
-  const mql = window.matchMedia(mediaQuery)
-  const hasImplicitPreference = typeof mql.matches === 'boolean'
-
-  if (hasImplicitPreference) {
-    return mql.matches ? 'dark' : 'light'
-  }
-
-  return null
-}
+export const getImplicitPreference = (): 'dark' | 'light' =>
+  window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
```

In `applyThemePref`, replace the `dark` constant and its use with `document.documentElement.setAttribute('data-theme', getImplicitPreference())`. In `reader.tsx:3104`, drop `?? 'light'`.

**Remediation brief**
- **Design intent:** "system" means no stored key, and `data-theme` follows the operating system. The inline script asks the same question on its own, because it runs before any module loads.
- **Full surface:** the three locations above. `reader.tsx:3104` is the only outside caller.
- **Must preserve:** `applyThemePref` writes the attribute after the storage attempt and before the change event; `src/providers/Theme/shared.test.ts`, `src/app/_frontend/demoTheme.test.tsx`.
- **Do not touch:** the inline script, which cannot import this function.
- **Proof:** `grep -n "hasImplicitPreference" -r src` finds one function now and nothing after. `pnpm typecheck` and `pnpm exec vitest run src/providers/Theme src/app/_frontend/demoTheme.test.tsx` stay green.

### 4. Two tests still cover removed code — LOW

- **Location:** `src/app/_frontend/readerFixtureAdapter.test.ts:400-409`, `src/app/_frontend/kickWarning.test.ts:68`
- **Attribution:** introduced, by `9873e71` (riverbed#42 Reduce the demo's save retry to the nothing it can do) and `ede7aaf` (riverbed#42 Stop tracking whether a kick warning stands, which nothing reads).
- **Real-world trigger:** none, so LOW. It leaves the issue's third criterion partly open.

**Evidence**

```ts
  // The Remove/Retry pair is reachable in either order from a stale render, so
  // both take an id the outbox no longer holds.
    await adapter.retrySave('no-such-save')
```

**Failure mode:** the demo's `retrySave` is now `() => Promise.resolve()`, so that line cannot fail. Its comment also says Retry is reachable, and the adapter's new comment at `readerFixtureAdapter.ts:406` correctly says it is not. In `kickWarning.test.ts`, "defers a raise that follows a tap which DID dismiss a standing warning" differed from the test at line 48 only by the standing state. That state is gone, so both drive one path. Only the 399 ms and 1 ms boundary is its own.

**Recommended fix:** drop the `retrySave` line, and name the test and its comment for Remove alone. Move the 399 ms and 1 ms boundary into the test at `kickWarning.test.ts:48` and delete the one at line 68. The exact edits are in `repro/recommended-fixes.patch`.

**Remediation brief**
- **Design intent:** every tap opens the 400 ms window, whether or not a warning was up. The test at line 48 is the one that holds this rule.
- **Full surface:** the two locations above.
- **Must preserve:** the `removeSave('no-such-save')` half; the test at line 48 with its comment; the later test "waits only the REMAINING window when the enqueue itself took time".
- **Do not touch:** `retrySave` itself. It is a required member of `ReaderAdapter`.
- **Proof:** `pnpm exec vitest run src/app/_frontend/kickWarning.test.ts src/app/_frontend/readerFixtureAdapter.test.ts` passes. With the `lastDismissAt = now` line removed from `noteKickWarningDismissedByTap`, the test at line 48 has to fail.

### 5. The empty state still carries text and a fallback that no caller reaches — LOW

- **Location:** `src/app/_frontend/reader/EmptyState.tsx:27`, `:74`, `:81`, `:109`, `:127`
- **Attribution:** pre-existing. `ac60891` (riverbed#42 Remove the empty state options that no caller uses) edited the unused link and kept it.
- **Real-world trigger:** none, so LOW. It is the class of code the issue asks to remove.

**Evidence**

```tsx
    title: 'Nothing unread here',
    body: 'Every story in this feed has been read. Switch to All to see them again.',
    link: { label: 'Show all stories' },
```

**Failure mode:** `no-unread` has one caller (`ReaderHistoryView.tsx:55`) and `no-saved` has one (`ReaderOutboxView.tsx:138`). Each overrides the title and body, and passes its own link. All 8 callers pass `variant`, so both `?? 'all-caught-up'` fallbacks cannot run.

**Recommended fix:** move the two callers' text and link into the presets, drop the overrides, and make `variant` required. The exact edits are in `repro/recommended-fixes.patch`.

**Remediation brief**
- **Design intent:** one component holds each variant's glyph, tone and default text. A caller overrides only what differs.
- **Full surface:** the five lines above, `ReaderHistoryView.tsx:55-61`, `ReaderOutboxView.tsx:138-144`.
- **Must preserve:** the words on screen, exactly; `data-variant`, `empty-title` and `empty-link`, which `scripts/gate-empty-states.mjs` reads; the `title`, `body` and `action` props, which `ManageFeedsPanel.tsx:359` and `reader.tsx:6186` use.
- **Do not touch:** the unused `offline` variant. The comment above `error` keeps it on purpose.
- **Proof:** `grep -n "Nothing unread here\|Nothing saved" src/app/_frontend/reader/EmptyState.tsx` finds two lines now and nothing after. `pnpm typecheck` and `node scripts/gate-empty-states.mjs` pass.

### 6. A comment in the reader describes the kick warning's old, buggy rule — LOW

- **Location:** `src/app/_frontend/reader.tsx:1209-1212`
- **Attribution:** pre-existing, exposed. The reason it gives was already out of date. `ede7aaf` made its first clause false too, and did not touch this file.
- **Real-world trigger:** a maintainer who trusts it could make the stamp conditional again. `kickWarning.ts` records that rule as a bug. The test at `kickWarning.test.ts:48` would catch it, so LOW.

**Evidence**

```tsx
    // Before the dismiss: this reads whether a warning stood, which is what
    // decides if a `delete: true` flag can exist for the next raise to collide
    // with. It also cancels any raise still waiting out its defer
```

**Failure mode:** the function reads nothing and returns nothing. It opens the window on every tap.

**Recommended fix**

```tsx
    // Opens the window the next raise waits out, whether or not a warning stood,
    // and cancels any raise still waiting: that raise describes the tap before
    // this one.
```

**Remediation brief**
- **Design intent:** as finding 4.
- **Full surface:** `src/app/_frontend/reader.tsx:1209-1212`, the only caller of `noteKickWarningDismissedByTap`.
- **Must preserve:** the call order in `clearKickStatusForTap`.
- **Do not touch:** the long comment above `noteKickWarningDismissedByTap`, which is correct.
- **Proof:** `grep -n "reads whether a warning stood" -r src` finds one line now and nothing after.

### 7. Comment hygiene — LOW (aggregated)

- `src/app/_frontend/reader/optimisticMutation.test.ts:456` — "The caller is `void setTheme(opt)` and it re-enables its own control after the await" → "The toolbar does not await `setTheme`, which re-enables its own control after the await". `c62e34a` moved that call into `SegmentedControl` as `void onChange(opt)`.

## Needs Further Investigation

### A. The signed-in reader's screens in a browser

The gates for them need this lane's Mailpit. Markup and requests matched at base and HEAD outside a browser, and the shared parts passed on `/demo`. The commands under "Before opening the PR" settle it.

## Reviewed and Dismissed

- The save call is still made in two places — both are one line now, and they read the reply differently on purpose. Say in the PR body that this item was kept, with that reason.
- `sendUserPref` and `sendPasskeyPromptFlag` have the same body — their types differ, and `gate-optimistic-sources.mjs` expects 24 named transports.
- `jsonInit` could hold the `fetch` too — `gate-optimistic-sources.mjs` finds each transport by the `fetch` call inside it.
- Removing `next-themes` changes the toast theme — the one `<Toaster>` (`ReaderShell.tsx:164`) always passes its own theme.
- `scheduleKickWarning` returns a value only tests read — its comment says so, and that value is how the tests see the wait.
- `void onChange(opt)` hides a failure — each setter in `reader.tsx` reports its own, and the demo's setters only set state.
- `ManageFeedsPanel.tsx` and `MarketingLayout.tsx` have similar button groups — different sizes, labels and test ids, and outside the issue's list.
- `docs/design/components/*.d.ts` still names removed options — it is the signed-off design record.
- The toast timer map under React's double mount — the cleanup empties it and the first effect fills it again, as before (read, not run).

## Minor / nits

- `src/components/ui/sonner.tsx:108` keeps a changing `Map` in `useState`. The repo's other maps of this kind are refs (`reader.tsx:1054`, `demo.tsx:310`).
- `GridCard`'s `unread` and `read` are always opposites (`ReaderItemList.tsx:212`), so one would do.
- `src/app/_frontend/kickWarning.test.ts:181` runs past the comment width around it.
- `reader.tsx:3114` and `src/providers/Theme/shared.test.ts:50` mention "InitTheme's truthiness test". The script compared exact values before this branch too.

## Test quality

The branch adds no tests, so the base-checkout check does not apply. It removes two tests that covered only removed code, correctly, and edits several in `kickWarning.test.ts`. Two leftovers are finding 4. No removal test was added.

## Before opening the PR

- **CI readiness:** typecheck, lint, the unit suite and the build pass.
- **Mailbox gates, not run:** start this lane's Mailpit with `pnpm mail:up`, then run these one at a time: `gate-empty-states`, `gate-outbox-view`, `gate-grid`, `gate-density`, `gate-mode`, `gate-layout-coercion`, `gate-manage-feeds`, `gate-optimistic-settings`, `gate-optimistic-save`, `gate-optimistic-mark`, `gate-mark-all`, `gate-recently-read`, `gate-kick-failure`, `gate-kick-quiet`, `gate-kick-refresh`, `gate-fetch-status`, `gate-pwa-touch`, `gate-a-methods`, `gate-d-passkey`, `gate-a11y`. The issue's fourth criterion stays open until they pass.
- **Commit hygiene:** commit this folder. Findings 1, 3, 4, 5, 6 and 7 are together in `repro/recommended-fixes.patch` (`git apply docs/reviews/riverbed-42/repro/recommended-fixes.patch`). Split it into one commit per finding. It does not hold finding 1's new test file.
- **Follow-up issue:** finding 2.

## Verdict

**Not ready.** Finding 1 has to be fixed, and the mailbox gates have to pass. Findings 3 to 7 are small and belong on this branch, because they finish what the issue asks for, but none of them blocks the PR. Finding 2 is a follow-up issue.

## Remediation: 2026-12-28

Scope for this round: findings 1, 3, 4, 5 and 7.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `7761979` the waitlist form sent an empty email when the field was filled before hydration | red to green: `pnpm exec vitest run src/components/MarketingBlocks.test.tsx`, and the repro | 0 in the component; the new test file has a header and one line on its stub | proved by execution |
| 2 (MEDIUM) | none | none | 0 | skipped: a follow-up issue, because it changes what people see |
| 3 (LOW) | `00d1c37` the theme module kept the branch that cannot run | the brief's grep finds nothing; theme tests pass | 0 | proved by execution, except `reader.tsx:3104`, left for after PR #27 |
| 4 (LOW) | `c0383b4` two tests still covered removed code | both files pass; without `lastDismissAt = now` in `noteKickWarningDismissedByTap` the kept test fails | 0 (one reworded) | proved by execution |
| 5 (LOW) | `e894500` the empty state held text and a fallback that no caller reached | the brief's grep finds nothing; typecheck and `gate-empty-states` pass | 0 | proved by execution |
| 6 (LOW) | none | none | 0 | skipped: `reader.tsx` waits for PR #27 |
| 7 (LOW) | `11d8cd3` a test comment quoted a call that moved | read against `ReaderToolbar.tsx:42` | 0 (one corrected) | not applicable |

No verify agent ran: no fix is HIGH or CRITICAL, none touches a shared computation core, and each behaviour proof was executed.

**Checks after the fixes:** typecheck, lint and the production build pass. `pnpm test` passes, 127 files and 1741 tests, on lane values rather than the secrets file.

**Gates, one at a time on this lane's server:** 22 of 23 pass: every gate under "Before opening the PR" except `gate-fetch-status`, plus `gate-waitlist`, `gate-waitlist-anchor` and `gate-demo-chrome`.

**Open: `gate-fetch-status` failed 2 of 2 runs.** Legs A to F pass. Leg G stops both times at the click on a row's Save button, because the row's text covers the button. Leg G is known to be flaky on main, but main was not run here, so this does not show that the branch is clear. The legs after that click did not run.
