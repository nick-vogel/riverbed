# Pre-PR review: riverbed#42 Remove unused and repeated UI code (re-check of review 1)

**Branch:** `riverbed-42-unused-ui-code` vs `origin/main` (merge-base `d7a769c943f4daa929f519d1dccc4a929167edd0`)
**Reviewed at:** HEAD `9ca3dd8615bad4c89bec5754c70512348b35826f` (riverbed#42 pre-PR review 1: record what was fixed and what is open), no uncommitted changes
**Delta under review:** re-check of `docs/reviews/riverbed-42/pre-pr-review-1.md`. Only its fix commits, 9 files under `src`, +94 / −58:

- `7761979` finding 1: the waitlist form sent an empty email when the field was filled before hydration
- `00d1c37` finding 3: the theme module kept the branch that cannot run, and asked the system question twice
- `c0383b4` finding 4: two tests still covered removed code
- `e894500` finding 5: the empty state held text and a fallback that no caller reached
- `11d8cd3` finding 7: a test comment quoted a call that c62e34a moved

The closure table in review 1 names the same five commits.
**Reviewed against:** nick-vogel/riverbed#42 and the findings of review 1
**Date:** 2026-12-28
**Reviewer:** 1 re-check reader, no code-review agents

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Finding 1's repro | `pnpm exec vitest run --config docs/reviews/riverbed-42/repro/vitest.config.mjs` | 2 of 2 pass |
| Finding 1's new test can fail | the test run on a scratch copy with the component from before the fix | the hydration test fails on `{ email: '', sourcePage: '/' }`, the control passes |
| Finding 1 in a real browser | Playwright on this lane's server, scripts held back while the email is typed, Chromium and WebKit, with the check and with it stripped from the served module | with the check: no request, "Enter your email to join." Without it: an empty email is sent. Same in both browsers |
| `MarketingBlocks.tsx` against the merge-base | `git diff d7a769c HEAD -- src/components/MarketingBlocks.tsx` | no difference |
| Finding 4's kept test can fail | scratch copy, two changes to `kickWarning.ts`: no stamp on a tap, and a wait 1 ms too short | the kept test fails on both. It is the only test that fails on the second |
| Before and after the fixes | one script run on `b9bb432` and on HEAD: 36 theme cases (system setting, blocked storage, prior value, choice), 7 empty states as markup, both "Back to unread" clicks, 5 waitlist cases | identical, except the waitlist case finding 1 fixes |
| Typecheck, lint | `pnpm typecheck`, `pnpm lint` | pass |
| Unit suite | `pnpm exec vitest run` | 127 files, 1741 tests, pass |
| Gates on this lane's server, one at a time | `gate-waitlist`, `gate-waitlist-anchor`, `gate-demo-outbox`, `gate-demo-chrome` | 4 of 4 pass |
| Gates that need a mailbox, `gate-empty-states` included | this lane's Mailpit was not running, and this review starts no infrastructure | **NOT RUN** here. Review 1 records them as passed after the fixes, except `gate-fetch-status` |
| `gate-fetch-status` leg G | being run on main separately | **NOT RUN** here |
| Recommended fixes below | both applied to a scratch copy of HEAD: typecheck, lint on the two files, tests under `src/app/_frontend` and `src/providers`, the before and after script | pass, output identical |

**Overall:** The fixes hold and none of them broke anything that worked. Findings 1, 4, 5 and 7 are closed. Finding 3 is closed except for one line in `reader.tsx`, which was left on purpose until PR #27 merges. One new small leftover came from the fix for finding 5. Nothing found here blocks the PR.

## Prior-review closure

| Finding in review 1 | State |
| --- | --- |
| 1 (MEDIUM) waitlist sends an empty email | closed |
| 2 (MEDIUM) email typed before hydration is not submitted | open, as planned: a follow-up issue. A title search of the open issues for "waitlist" found none. See the correction below |
| 3 (LOW) branch that cannot run | closed in `shared.ts`, open at `reader.tsx:3104`: finding 1 below |
| 4 (LOW) tests for removed code | closed |
| 5 (LOW) empty state text and fallback | closed |
| 6 (LOW) out of date comment in `reader.tsx` | open, as planned: waits for PR #27 |
| 7 (LOW) comment hygiene | closed |

**Correction to finding 2, for the follow-up issue.** Review 1 says the visitor can still see the email in the field and has to edit it. In Chromium and WebKit the field holds `early@example.com` until the button is pressed, and is empty afterwards. So the visitor loses the text and has to type it again. This happens with and without the check, and the component is the same as at the merge-base, so this branch did not cause it. The severity stays MEDIUM. The fix must read the field's value before the first state change in `submit`, because the re-render is what clears it (inferred from the timing, not traced in React).

## Approach decisions

- The decisions in review 1 stand.
- `EmptyState`: a preset's soft link is not a prop. It comes from the preset, and the caller passes only `onLink`.

## Confirmed Issues

### 1. The fallback that cannot run is still in the reader's theme setter — LOW

- **Location:** `src/app/_frontend/reader.tsx:3104`
- **Attribution:** pre-existing. This is the rest of finding 3 in review 1. `00d1c37` made the return type `'dark' | 'light'`, so the fallback is now dead by type.
- **Real-world trigger:** none, so LOW. It is the class of code the issue asks to remove.

**Evidence**

```tsx
            document.documentElement.setAttribute('data-theme', getImplicitPreference() ?? 'light')
```

**Failure mode:** none at run time. Review 1's closure table leaves it for after PR #27, which is open and also changes this file.

**Recommended fix**

```diff
-            document.documentElement.setAttribute('data-theme', getImplicitPreference() ?? 'light')
+            document.documentElement.setAttribute('data-theme', getImplicitPreference())
```

**Remediation brief**
- **Design intent:** "system" means no stored key, and `data-theme` follows the operating system. `getImplicitPreference` always answers dark or light.
- **Full surface:** `src/app/_frontend/reader.tsx:3104`, the only caller outside `src/providers/Theme/shared.ts`. Do finding 6 of review 1 (`reader.tsx:1209-1212`) in the same pass.
- **Must preserve:** the key is removed before the attribute is set.
- **Do not touch:** the inline script in `src/providers/Theme/InitTheme/index.tsx`.
- **Proof:** `grep -n "getImplicitPreference() ??" src/app/_frontend/reader.tsx` finds one line now and nothing after. `pnpm typecheck` passes.

### 2. The empty state's `link` prop has no caller left — LOW [outside re-check]

- **Location:** `src/app/_frontend/reader/EmptyState.tsx:32-33`, `:115`
- **Attribution:** introduced, by `e894500`. It moved the link text of the only two callers that passed `link` into the presets.
- **Real-world trigger:** none, so LOW. The issue asks for props that no caller passes to be gone.

**Evidence**

```tsx
  /** low-emphasis text button, e.g. a soft "Show all" affordance */
  link?: EmptySoftLink | null
```

**Failure mode:** none at run time. All 8 callers were read, and none passes `link`.

**Recommended fix**

```diff
-  /** low-emphasis text button, e.g. a soft "Show all" affordance */
-  link?: EmptySoftLink | null
```

```diff
     action = preset.action ?? null,
-    link = preset.link ?? null,
     compact = false,
     onAction,
     onLink,
   } = props
+  const { link } = preset
```

**Remediation brief**
- **Design intent:** one component holds each variant's glyph, tone and default text. A caller overrides only what differs.
- **Full surface:** the two locations above.
- **Must preserve:** `link` in the preset type and in the `no-unread` and `no-saved` presets; `onLink`; `data-testid="empty-link"`, which `scripts/gate-empty-states.mjs` reads.
- **Do not touch:** the `title`, `body` and `action` props, which `ManageFeedsPanel.tsx:359` and `reader.tsx:6186` use, and the unused `offline` variant.
- **Proof:** `grep -n "link?: EmptySoftLink | null" src/app/_frontend/reader/EmptyState.tsx` finds one line now and nothing after. `pnpm typecheck` passes.

## Needs Further Investigation

### A. `gate-fetch-status` leg G

It failed 2 of 2 runs after the fixes, per review 1. The run on main decides it: the same failure there means the branch did not cause it. A pass there means the branch has to be looked at. The legs after the failed click have not run on this branch.

## Reviewed and Dismissed

- The new waitlist test stubs the route, so it checks only the mock. It does not: it asserts what the form sends and shows, and it fails without the fix.
- Deleting the second kick warning test lost coverage. It did not: the kept test now holds the 399 ms and 1 ms boundary.
- `getImplicitPreference` is defined below `applyThemePref`, which now calls it. It is safe: the call happens on a person's choice, after the module has loaded.

## Test quality

The fixes add one test file with 2 tests. The hydration test fails without the fix. The other is a control for the path that already worked, so it passes on both sides by design. No removal test was added.

## Before opening the PR

- **CI readiness:** typecheck, lint and the unit suite pass.
- **Gate:** settle `gate-fetch-status` leg G (A above).
- **Commit hygiene:** commit this doc.
- **Follow-up:** file finding 2 of review 1 with the correction above. Do finding 1 here and finding 6 of review 1 after PR #27 merges.

## Verdict

**Ready with follow-ups, once `gate-fetch-status` leg G is settled.** Of the five findings marked as fixed, four are closed and one is closed except for a line left on purpose. No regression was found. Neither finding here blocks the PR.
