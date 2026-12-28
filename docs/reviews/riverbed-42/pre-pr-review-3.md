# Pre-PR review: riverbed#42 Remove unused and repeated UI code (adversarial)

**Branch:** `riverbed-42-unused-ui-code` vs `origin/main` (merge-base `d7a769c943f4daa929f519d1dccc4a929167edd0`)
**Reviewed at:** HEAD `a65ec6e63a16a859367fca84a433c93042799994` (riverbed#42 pre-PR review 2), no uncommitted changes, 29 files total, +995 / −456. Without `docs/reviews/`: 24 files, +256 / −456.
**Reviewed against:** nick-vogel/riverbed#42 (its four "Done when" lines) and `CLAUDE.md`. No brief. The earlier review docs were not read as input.
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (low effort), adversarial pass

## What was verified and how

"Base" is the merge-base and "head" is the branch head. Both were exported with `git archive` to a scratch folder and driven by the same script.

| # | Check | Method | Outcome |
| --- | --- | --- | --- |
| Setup | Suite on the branch head | `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm exec eslint .` | 1741 of 1741 tests pass, typecheck and lint clean |
| Setup | Server | `scripts/dev.mjs` in this lane, `/src/lib/op.ts` confirmed to carry `127.0.0.1:9` | up on port 3192 |
| 1 | "Each of these is gone" | type-checker scan of every component prop and every `??` on a function call | **Broke**, finding 1 |
| 2 | "No change to what a person sees": markup | base and head HTML compared over 288 toolbar states and their clicks, the empty, failed and pending views, and 25 grid card cases | Held |
| 3 | "No change to what a person sees": style | computed styles of the same markup under each version's own compiled CSS, in Chromium and WebKit, light and dark, 390 and 1280 wide | Held, 610 of 610 the same in all 8 runs |
| 4 | "No change to what a request sends" | 12 request functions, 20 argument sets, 6 replies each (ok, `ok: false`, 500, empty, HTML 502, dropped network) | Held, 120 of 120 the same |
| 5 | Inline theme script | base and head script run in a VM with 9 stored values, including blocked storage, times 2 system themes | Held, 18 of 18 the same |
| 6 | Toast theme and touch timers | fake timers, 2 toasts, a content change, a hidden page, StrictMode on and off, 3 themes | Held, 6 of 6 the same |
| 7 | New waitlist test can go red | the empty email guard switched off in a scratch copy | Held, the test fails |
| 8 | Feed delete without the `errors` fallback | `gate-feed-cascade` | Held, 41 checks pass |
| 9 | Refresh warning without its standing flag | `gate-kick-failure` | Held, 63 checks pass |
| 10 | Sign-in without the `webauthn` token | `gate-d-passkey` | Held, 13 checks pass |
| 11 | "Every test id is still there" | test ids in the rendered markup of attack 2, base against head | Held, 38 of 38 |
| 12 | "The gates that cover the changed screens pass" | 27 more gates, one at a time | Held, all exit 0 |

The gates in attack 12: `demo-fixture`, `demo-modules`, `demo-optimistic`, `demo-outbox`, `demo-reading`, `demo-shell`, `demo-shortcuts`, `demo-stateless`, `density`, `empty-states`, `fetch-status`, `folders`, `grid`, `layout-coercion`, `manage-feeds`, `mark-all`, `mode`, `module-boundary`, `optimistic-settings`, `optimistic-sources`, `outbox-view`, `pwa-touch`, `recently-read`, `save`, `templates`, `toggle`, `waitlist`. With attacks 8 to 10 that is 30 gates. The remaining gates in `scripts/` were not run, so this is not a full `gate:reader` or `gate:demo` pass.

**Overall:** The refactor holds. No difference was found in what a person sees or what a request sends. The one break is against the ticket's first line: four unused parts of the kind it names are still in the code, two of them left by this branch. It has no effect on a user and does not block the merge.

## Confirmed Issues

### 1. Four unused parts of the kind the ticket removes are still there — LOW

- **Location:** `src/app/_frontend/reader/EmptyState.tsx:33`, `src/app/_frontend/reader.tsx:3104`, `src/app/_frontend/reader/SavePrompt.tsx:133`, `src/components/MarketingBlocks.tsx:24`
- **Attribution:**
  - `EmptyState.link`: introduced. On the base, `ReaderHistoryView` and `ReaderOutboxView` passed it. `e894500` (riverbed#42 pre-PR review 1 finding 5) moved those values into the presets and left the prop with no caller. The scan on the base does not list it.
  - `getImplicitPreference() ?? 'light'`: introduced as provably dead. `00d1c37` (riverbed#42 pre-PR review 1 finding 3) narrowed the return type from `Theme | null` to `'dark' | 'light'` and left the fallback at the caller.
  - `SavePrompt.placeholder` and `Reveal.className`: pre-existing, untouched. The scan lists both on the base too.
- **Real-world trigger:** none. No user path reaches unused code, so the severity is capped at LOW.

**Evidence**

```
fallback that cannot run  src/app/_frontend/reader.tsx:3104  getImplicitPreference() ?? 'light'
prop no caller passes     src/app/_frontend/reader/EmptyState.tsx:33  EmptyState.link
prop no caller passes     src/app/_frontend/reader/SavePrompt.tsx:133  SavePrompt.placeholder
prop no caller passes     src/components/MarketingBlocks.tsx:24  Reveal.className
4 found
```

**Failure mode**: the ticket says props that no caller passes and branches that cannot run are gone. The scan of the head finds three such props and one such branch.

**Recommended fix**

```diff
--- src/app/_frontend/reader/EmptyState.tsx
@@
   action?: EmptyAction | null
-  /** low-emphasis text button, e.g. a soft "Show all" affordance */
-  link?: EmptySoftLink | null
   /** tighter padding + smaller type for inline/panel use */
@@
     action = preset.action ?? null,
-    link = preset.link ?? null,
     compact = false,
     onAction,
     onLink,
   } = props
 
+  const { link } = preset
   const t = TONE[preset.tone]
--- src/app/_frontend/reader.tsx
@@
-            document.documentElement.setAttribute('data-theme', getImplicitPreference() ?? 'light')
+            document.documentElement.setAttribute('data-theme', getImplicitPreference())
--- src/app/_frontend/reader/SavePrompt.tsx
@@
   note?: string
-  placeholder?: string
 }
@@
   note,
-  placeholder = WHY_LABEL,
 }: SavePromptProps) {
@@
-        placeholder={placeholder}
+        placeholder={WHY_LABEL}
--- src/components/MarketingBlocks.tsx
@@
-function Reveal({ children, className = '' }: { children: React.ReactNode; className?: string }) {
+function Reveal({ children }: { children: React.ReactNode }) {
@@
-    <div ref={ref} className={`rb-reveal ${visible ? 'is-visible' : ''} ${className}`}>
+    <div ref={ref} className={`rb-reveal ${visible ? 'is-visible' : ''}`}>
```

This diff was applied to a scratch copy of the head: the scan reports 0, `tsc --noEmit` is clean, the 372 tests under `src/app/_frontend`, `src/components` and `src/providers` pass, and the markup and requests of attacks 2, 4 and 5 are unchanged. That markup check does not render `SavePrompt` or `Reveal`.

**Remediation brief**

- **Design intent:** `EmptyState` holds one preset per variant, and a caller overrides only what it needs. The soft link is now always the preset's. `getImplicitPreference` answers the system theme and always has an answer. `SavePrompt` uses one label for both its accessible name and its placeholder.
- **Full surface:** the four locations above. `EmptyState.tsx:111` to `:119` is the destructuring, and `EmptySoftLink` stays because `PRESETS` uses it. `SavePrompt.tsx:148` is the default and `:172` is the use. `MarketingBlocks.tsx:48` is the class string. The `Reveal` callers, all in `MarketingBlocks.tsx`, pass no class name.
- **Must preserve:** the "Back to unread" link in Recently read and the Outbox (`gate-empty-states`), the "Why keep this?" placeholder and accessible name (`gate-save`), the theme change to System and its rollback (`gate-optimistic-settings`), and the `rb-reveal` and `is-visible` classes. The only text that changes is a trailing space in the `Reveal` class attribute, which is intended.
- **Do not touch:** the unused `offline` variant and the second save request. See Reviewed and Dismissed.
- **Proof:** `node docs/reviews/riverbed-42/repro/unpassed-props.mjs` exits 1 with 4 found now, and must exit 0 with 0 found.

## Reviewed and Dismissed

- held: toolbar, empty states, outbox, history and grid card markup. The only differences are the removed `data-link-id` attribute, which nothing in `scripts/` or `src/` reads, and `line-clamp-3` in place of the inline style.
- held: grid card summary clamp and all other computed styles, in Chromium and WebKit.
- held: every changed request sends the same URL, method, headers, credentials and body, and reads each of the 6 replies the same way.
- held: the inline theme script sets the same theme for every stored value, including `system`, an empty string and blocked storage.
- held: toasts keep their theme and their touch timers under StrictMode, a content change and a hidden page. The base run used a stand-in for `next-themes` that answers as the library does with no provider, because the package is no longer installed.
- held: the new waitlist test fails when the empty email guard is switched off.
- held: `refuseOnError` without its fallback. `gate-feed-cascade` passes, and Payload's bulk delete builds `errors` as an array before any path that returns a result.
- held: the refresh warning without its standing flag, through `gate-kick-failure`.
- held: passkey enrolment and sign-in with the plain `email` token, through `gate-d-passkey`. No code in `src/` asks for passkey autofill.
- held: every test id rendered on the base is rendered on the head. The four toggle ids that left the source as literals now arrive through the `testid` prop.
- held: the 27 gates of attack 12.
- cleared: `src/app/_frontend/reader/EmptyState.tsx:89`, the `offline` variant also has no caller. The comment there records that it stays unused on purpose, and the ticket names one variant, `no-results`, which is gone.
- cleared: `src/app/_frontend/readerServerAdapter.ts:402`, `resaveFromOutbox` and `sendSave` still each send the save request, on one line. The repeated setup is gone. The comment above `:401` records that they read the reply differently on purpose, and `gate-optimistic-sources` counts only functions that call `fetch` themselves, so sharing the call would fail that gate.
- cleared: `src/app/_frontend/reader/ReaderOutboxView.tsx:172`, the demo's `retrySave` no longer changes a save. Retry shows only on a failed save, and the fixture creates only pending ones (`readerFixtureAdapter.ts:393`).
- cleared: `src/app/_frontend/demo.tsx:728`, the demo's `mark` no longer returns `state`. The shared modules type its result as `unknown`, and the route reads only `ok`.
- cleared: concurrency on the toolbar. `SegmentedControl` holds no state and passes each click to the same setter, and `busy` still disables only the theme control.
- cleared: `src/app/_frontend/ManageFeedsPanel.tsx:28`, `folderIdOf` is the same expression that both callers had.

## Verdict

No merge blocker. One proven break: 1 LOW, a follow-up. Ready for the PR on this pass, with the ticket's first "Done when" line not fully met until finding 1 is fixed or accepted.
