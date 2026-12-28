# Pre-PR review: riverbed#22 Replace nine useEffects that only copy state

**Branch:** `riverbed-22-derived-state-effects` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`, `Merge pull request #14 from nick-vogel/ci-unit-test-workers`)
**Reviewed at:** HEAD `6fae3092cd9277348c8b8331d2f6455bf79a663f` (`riverbed#22 Read the phone breakpoint without copying it to state`) + 0 files with uncommitted changes, 19 files total, +666 / -434
**Reviewed against:** `nick-vogel/riverbed#22` ("Replace nine useEffects that only copy state"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, global rules (`tests-can-go-red`, `comments-must-be-load-bearing`, `tests-state-a-rule`, `leave-the-code-better`, `whole-surface-of-a-change`, `test-every-fallback-path`, `nearest-in-repo-precedent`, `card-is-one-link`), and the eight commit messages in `4ca487d..6fae309`. No plan/spec docs or prior review docs exist for `#22`.
**Date:** 2026-12-27
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon, high) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Full unit test suite | `pnpm test` (`node scripts/with-env.mjs test`) | Pass (123 test files, 1,765 tests passed) |
| Static boundary, em-dash, and optimistic-source gates | `node scripts/gate-module-boundary.mjs`, `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-optimistic-sources.mjs` | Pass (all assertions passed; 96 added string literals clean) |
| Diff `void` / `eslint-disable` policy audit | Filtered `git diff 4ca487d` to added/removed lines for `void` and `eslint-disable` | Pass (no new expression-position `void` or `eslint-disable` directives introduced) |
| Issue `#22` conformance (9 effects + 4 bug tests + SSR parity) | Full line-by-line audit of all 19 changed files, all 8 commits, and direct callers across `src/` and `docs/design/components/` | Pass on all 9 effects and server HTML parity; 1 test-quality gap (Finding 1) and 1 fast-reopen edge case (Finding 2) |
| Phase 4.5 base-checkout oracle (`git worktree add` at `$BASE`) | Not run | Not run: `git worktree add` stays out of a non-Claude reviewer run. Base code was inspected via `git show 4ca487d:<path>`, all 6 touched test files were audited by reading for removal tests and tautology shapes, and a mutation check was executed in a temporary directory. |
| Phase 4.5 / Phase 5 mutation proof on `useNewItemsProbe.test.ts` and `newItemsDotScope.test.tsx` | Mutated `nextProbeState` in a temp dir from `!sameQuestion(issuedFor, current)` to `issuedFor.cursor !== current.cursor` and ran both test files | Confirmed Finding 1: all 12/12 tests (10 in `useNewItemsProbe.test.ts` + 2 in `newItemsDotScope.test.tsx`) passed on the mutant. Preserved as `docs/reviews/riverbed-22/repro/probe-scope-mutant.repro.test.ts` (fails red on HEAD). |
| Phase 5 execution proof on `AddFeedDialog` fast reopen during exit animation | Rendered `AddFeedDialog` with `getComputedStyle(dialog).animationName` reporting `'exit'` while `data-state="closed"` (matching `DialogContent`'s `duration-200 data-[state=closed]:animate-out`) and reopened before `animationend` | Confirmed Finding 2: reopened dialog stayed on `'Folder X'` instead of `'Folder Y'`. Preserved as `docs/reviews/riverbed-22/repro/add-feed-fast-reopen.repro.test.tsx` (fails red on HEAD). |
| Phase 5 React 19 hydration verification for `demoTheme.test.tsx` | Executed a minimal `renderToString` + `hydrateRoot` attribute-mismatch probe in jsdom under React 19 | Cleared `demoTheme.test.tsx`: React 19 leaves the mismatched `data-theme` attribute `null` and logs `"A tree hydrated but some attributes..."` to `console.error`, so both assertions genuinely go red on a mismatch. |
| Live Playwright browser gates (`scripts/gate-*.mjs` requiring server/Mongo/Mailpit) | Not run | Not run: integration/browser gates require running infrastructure (`pnpm dev`, Mongo, Mailpit), which review does not start. |

**Overall:** All nine derived-state `useEffect` calls are removed or reduced to their real job (`MarketingLayout` keeps only its close-animation unmount timer), server HTML stays unchanged across all four `useSyncExternalStore` conversions and the token placeholder, and `pnpm typecheck`, `pnpm lint`, the full 1,765-test unit suite, and all static gates pass. One confirmed MEDIUM test-quality finding blocks the PR: the new unit test for `nextProbeState`'s scope guard wraps the result in `dotIsUp`, so every probe test stays green even when `nextProbeState` ignores `scope` completely. One confirmed LOW edge case exists in `AddFeedDialog` when reopened within Radix's 200ms exit animation window.

## Approach decisions

- **Resetting `AddFeedDialog` form state on open:** `AddFeedForm` lives inside Radix `DialogContent` so ordinary close/reopen cycles remount it cleanly without a `setTimeout` reset timer; keying `AddFeedForm` on a monotonic `false -> true` opening counter closes the 200ms `unmountSuspended` reopen window without reintroducing a `useEffect` or flashing fields blank during the exit animation.
- **Testing `nextProbeState` superseded guards (`src/app/_frontend/useNewItemsProbe.test.ts`):** assert directly on the returned `ProbeAnswer` fields (`hasNew`, `question`), matching the existing cursor-superseded tests at lines 26-38, and cover both directions (no-raise and no-lower) across scope changes so `dotIsUp` cannot mask a broken `superseded` check in `nextProbeState`.

## Confirmed Issues

### 1. `useNewItemsProbe.test.ts` cannot detect a missing scope check in `nextProbeState` (tautological wrapper assertion) — MEDIUM

- **Location:** `src/app/_frontend/useNewItemsProbe.test.ts:82-85`
- **Attribution:** Introduced in `b2d4709a45dc0a4fb4deabbd4b8b84eb0070bc4e` (`riverbed#22 Clear the new-items dot when the scope changes`). `git show 4ca487d2917f07077b018342b74208333abf3fd3:src/app/_frontend/useNewItemsProbe.test.ts` ends at the null-cursor test; lines 82-85 were added on this branch.
- **Real-world trigger:** Any future refactor that reverts `nextProbeState`'s `superseded` comparison (`src/app/_frontend/useNewItemsProbe.ts:123`) back to cursor-only (`issuedFor.cursor !== current.cursor`) passes all 10 tests in `useNewItemsProbe.test.ts` and both tests in `newItemsDotScope.test.tsx`. In production, if a reader switches from `All` to a single feed sharing the same newest cursor, receives a dot on that feed, and a slow `{ hasNew: false }` from the earlier `All` probe resolves, a cursor-only `nextProbeState` overwrites `answer` with `{ hasNew: false, question: All }` and silently clears the feed's live dot. (Violates `tests-can-go-red` and `tautology-audit.md`.)

**Evidence** - `src/app/_frontend/useNewItemsProbe.test.ts:82-85`:
```ts
  it('does NOT raise the dot from an answer about another scope at the same cursor', () => {
    const feedX: ProbeQuestion = { cursor: AT_A.cursor, scope: { feed: 'feed-x', folder: null } }
    expect(dotIsUp(nextProbeState(quiet, { hasNew: true }, AT_A, feedX), feedX)).toBe(false)
  })
```

**Failure mode** - Mutating `src/app/_frontend/useNewItemsProbe.ts:123` from `const superseded = !sameQuestion(issuedFor, current)` to `const superseded = issuedFor.cursor !== current.cursor` causes `nextProbeState(quiet, { hasNew: true }, AT_A, feedX)` to return `{ hasNew: true, question: AT_A, outcome: null, outcomeJobId: null }` (accepting a superseded answer) and causes `nextProbeState(feedXDotUp, { hasNew: false }, AT_A, feedX)` to overwrite `feedX`'s raised dot with `{ hasNew: false, question: AT_A }`. Because line 84 wraps `nextProbeState(...)` in `dotIsUp(..., feedX)`, `dotIsUp` independently filters out `question: AT_A` and still returns `false`. Executed proof (`docs/reviews/riverbed-22/repro/probe-scope-mutant.repro.test.ts`) ran the full `useNewItemsProbe.test.ts` (10/10) and `newItemsDotScope.test.tsx` (2/2) against that mutant and all 12 tests passed (`exitCode === 0`).

**Recommended fix**
```diff
-  it('does NOT raise the dot from an answer about another scope at the same cursor', () => {
-    const feedX: ProbeQuestion = { cursor: AT_A.cursor, scope: { feed: 'feed-x', folder: null } }
-    expect(dotIsUp(nextProbeState(quiet, { hasNew: true }, AT_A, feedX), feedX)).toBe(false)
-  })
+  it('does NOT raise the dot from an answer about another scope at the same cursor', () => {
+    const feedX: ProbeQuestion = { cursor: AT_A.cursor, scope: { feed: 'feed-x', folder: null } }
+    const out = nextProbeState(quiet, { hasNew: true }, AT_A, feedX)
+    expect(out.hasNew).toBe(false)
+    expect(out.question).toBeNull()
+  })
+
+  it('does NOT clear the dot from an answer about another scope at the same cursor', () => {
+    const feedX: ProbeQuestion = { cursor: AT_A.cursor, scope: { feed: 'feed-x', folder: null } }
+    const feedXDotUp: ProbeAnswer = { hasNew: true, question: feedX, outcome: null, outcomeJobId: null }
+    const out = nextProbeState(feedXDotUp, { hasNew: false }, AT_A, feedX)
+    expect(dotIsUp(out, feedX)).toBe(true)
+    expect(out.question).toEqual(feedX)
+  })
```

**Remediation brief**
- **Design intent:** `useNewItemsProbe` separates two responsibilities: `dotIsUp(answer, current)` hides any stored answer whose `(cursor, scope)` does not match the active view, while `nextProbeState(prev, res, issuedFor, current)` prevents a superseded in-flight response from overwriting `prev.hasNew` or `prev.question` in either direction (neither raising a dot nor lowering an active dot on the current scope). Both directions must be tested directly on `nextProbeState`'s output so `dotIsUp` cannot hide a broken `superseded` check.
- **Full surface:** `src/app/_frontend/useNewItemsProbe.test.ts:82-85`. No production code change is needed (`src/app/_frontend/useNewItemsProbe.ts:123` already uses `!sameQuestion(issuedFor, current)`).
- **Must preserve:** All 9 existing `nextProbeState` tests in `src/app/_frontend/useNewItemsProbe.test.ts`, both hook tests in `src/app/_frontend/newItemsDotScope.test.tsx`, `src/lib/newItemsProbeCycle.test.ts`, and `dotIsUp` import usage (`pnpm lint` enforces `@typescript-eslint/no-unused-vars`).
- **Do not touch:** `src/app/_frontend/useNewItemsProbe.ts` (its implementation is correct; see Dismissed on switching `All -> Feed X -> All`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.config.mjs --root . -t "Finding 1"` fails red today (`expected +0 not to be +0`) and passes green once `src/app/_frontend/useNewItemsProbe.test.ts` kills the cursor-only mutant; also run `pnpm test src/app/_frontend/useNewItemsProbe.test.ts`.

---

### 2. Reopening `AddFeedDialog` within Radix's 200ms exit animation skips remount and keeps stale form state — LOW

- **Location:** `src/app/_frontend/AddFeedDialog.tsx:90-115`
- **Attribution:** Introduced in `f8cf72196fa5faab299d07fa6e2fe10ab362584c` (`riverbed#22 Preselect the current folder each time Add feed opens`). On `$BASE` (`4ca487d2917f07077b018342b74208333abf3fd3:src/app/_frontend/AddFeedDialog.tsx:142`), closing ran an uncancelled `setTimeout(reset, 200)`; this commit replaced that with reliance on Radix `DialogContent` unmounting `AddFeedForm` on close.
- **Real-world trigger:** `DialogContent` (`src/components/ui/dialog.tsx:33`) applies `duration-200 data-[state=closed]:animate-out`. While closing in a real browser, Radix `@radix-ui/react-presence` holds `DialogContent` (and `AddFeedForm`) mounted in `unmountSuspended` until `animationend` (~200ms). If `open` flips back to `true` before `animationend` (for example, pressing Escape with the cursor over "+ Add feed" and clicking immediately, or an automated Playwright step that closes and reopens without sleeping past 200ms), Radix transitions `unmountSuspended -> mounted` without unmounting `AddFeedForm`, leaving stale `url`, `folderChoice`, `tab`, `postLimit`, `urlError`, and `opmlText` in place and ignoring the new `defaultFolderId` / `initialUrl`. Capped at LOW because closing, switching folders, and reopening in under 200ms is not realistically human-attainable, and the prior `$BASE` implementation also broke inside the same 200ms window. (Also note that `src/app/_frontend/AddFeedDialog.test.tsx` runs in jsdom where CSS animations do not execute, so Radix unmounts synchronously and the test does not note that limit per `tests-state-a-rule`.)

**Evidence** - `src/app/_frontend/AddFeedDialog.tsx:96-114`:
```tsx
export function AddFeedDialog({
  open,
  onOpenChange,
  ...form
}: AddFeedFormProps & {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]" data-testid="add-feed-dialog">
        ...
        <AddFeedForm {...form} close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
```

**Failure mode** - Open `AddFeedDialog` with `defaultFolderId="folder-x"`, set `open={false}` while `DialogContent` has a non-`'none'` exit `animationName`, then set `open={true}` with `defaultFolderId="folder-y"` before `animationend`. Radix cancels unmount, so `AddFeedForm` does not remount and the folder `<select>` remains `"Folder X"`. Executed proof (`docs/reviews/riverbed-22/repro/add-feed-fast-reopen.repro.test.tsx`) fails red on HEAD with `AssertionError: expected 'Folder X' to be 'Folder Y'`.

**Recommended fix**
```diff
 export function AddFeedDialog({
   open,
   onOpenChange,
   ...form
 }: AddFeedFormProps & {
   open: boolean
   onOpenChange: (open: boolean) => void
 }) {
+  const [opening, setOpening] = useState({ open, count: 0 })
+  if (opening.open !== open) {
+    setOpening({ open, count: open ? opening.count + 1 : opening.count })
+  }
+
   return (
     <Dialog open={open} onOpenChange={onOpenChange}>
       <DialogContent className="sm:max-w-[460px]" data-testid="add-feed-dialog">
         <DialogHeader>
           <DialogTitle>Add feed</DialogTitle>
           <DialogDescription className="sr-only">
             Subscribe to a feed by URL, or import many feeds from an OPML file.
           </DialogDescription>
         </DialogHeader>
-        <AddFeedForm {...form} close={() => onOpenChange(false)} />
+        <AddFeedForm key={opening.count} {...form} close={() => onOpenChange(false)} />
       </DialogContent>
     </Dialog>
   )
 }
```

**Remediation brief**
- **Design intent:** Each `false -> true` transition of `open` starts a fresh `AddFeedForm` seeded from the current `defaultFolderId` and `initialUrl`, without resetting fields during the `true -> false` exit animation (no blank flash on close) and without resetting on re-renders while `open` remains `true` (so user typing is preserved). Incrementing a render-tracked opening counter only on `false -> true` and passing it as `AddFeedForm`'s `key` guarantees a fresh mount even if Radix Presence is still in `unmountSuspended`, with no `useEffect`. Update the comment above `<AddFeedForm>` at `src/app/_frontend/AddFeedDialog.tsx:107-111` to reflect that the `key` handles reopens during the exit animation, and add a test case in `src/app/_frontend/AddFeedDialog.test.tsx` (plus a note on jsdom not evaluating CSS animations).
- **Full surface:** `src/app/_frontend/AddFeedDialog.tsx:90-115`, `src/app/_frontend/AddFeedDialog.test.tsx:26-49`. Caller `src/app/_frontend/reader.tsx:5744-5758` needs no change.
- **Must preserve:** Both existing tests in `src/app/_frontend/AddFeedDialog.test.tsx` (folder preselection across openings, failed-URL retry prefill preserved while typing and cleared on the next opening), non-blank exit animation while closing (`count` must NOT increment on `true -> false`), and zero `useEffect` calls in `AddFeedDialog.tsx`.
- **Do not touch:** `src/app/_frontend/reader.tsx:5744-5758` (`onOpenChange` clearing `addFeedPrefill` only on `!next`) and `src/components/ui/dialog.tsx`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.config.mjs --root . -t "Finding 2"` fails red today (`expected 'Folder X' to be 'Folder Y'`) and passes green after the fix; also run `pnpm test src/app/_frontend/AddFeedDialog.test.tsx`.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `docs/design/components/RefreshMarkControls.jsx:39-42` (removing `useEffect` syncing `openProp` into `toast`) - cleared: every `setToast` call in the component (lines 52 and 84) is already guarded by `if (openProp == null)`, so `openProp ?? toast` matches `dialogOpen` right above it and preserves controlled/uncontrolled behaviour identically.
- `src/app/_frontend/reader.tsx:5930` (`placeholder={defaultTokenLabel(navigator.userAgent, new Date())}` without SSR guard or `'Obsidian on my Mac'` fallback) - cleared: `tokenStep` initializes to `null` (`reader.tsx:1266`) and is only set to `'name'` on click (`reader.tsx:2821`), so the `tokenStep === 'name'` branch never runs during SSR; `defaultTokenLabel` always returns a non-empty string (`src/lib/tokenLabel.ts:43,57`), so the old `'Obsidian on my Mac'` fallback only existed for the pre-effect render.
- `src/app/_frontend/useNewItemsProbe.ts:198` (switching `All -> Feed X -> All` while `answer` still holds `{ hasNew: true, question: { T1, All } }`) - cleared: `newestArrivalCursor` (`src/lib/unreadSummary.ts:133-156`) is read-state-independent (`sort: '-createdAt'`), so `loadUnread` for `All` advances the cursor to `T2` once the new item is loaded; keeping `{ T1, All }` raised while `All` is still at `T1` (or if the reload fails) truthfully reflects that `All` still has unseen arrivals past `T1`.
- `src/app/_frontend/demo.tsx:256-260` (`useSyncExternalStore(adapter.subscribeTheme ?? NEVER_CHANGES, adapter.getThemePref, () => 'system')`) - cleared: `adapter` is held in a lazy `useState` initializer (`demo.tsx:218`), `readThemePref` and `subscribeThemePref` are standalone functions with no `this` dependency, `() => 'system'` matches SSR HTML during hydration, and `demoTheme.test.tsx` was verified under React 19 jsdom to catch both the missing `data-theme` attribute and the `console.error` hydration warning.
- `src/components/MarketingLayout.tsx:178-198,234-243,398` (setting `menuOpen` and `rendered` together in `openMenu` and replacing functional toggle with `menuOpen ? closeMenu : openMenu`) - cleared: the drawer uses `@keyframes` animations (`animate-in`/`animate-out`), reopening mid-close cancels the unmount timer via effect cleanup, `wasOpen.current = true` still runs before the defensive `if (!rendered) return` guard, and React flushes discrete click events synchronously.
- `src/components/MarketingBlocks.tsx:88-102` (`useDocumentTheme` via `useSyncExternalStore`) - cleared: `() => 'light'` preserves SSR and hydration output identically to `useState('light')`, `MutationObserver` on `data-theme` updates after hydration and on toggles, and `HeroVideo`'s remaining `useEffect` (lines 137-141) intentionally defers video `src` assignment until after mount for LCP.
- `src/components/MarketingLayout.tsx:34` + `src/providers/Theme/shared.ts:57-149` (shared theme store across desktop and mobile toggles, including blocked `localStorage`) - cleared: `applyThemePref` updates `unsavedPref` when storage throws and clears it when storage succeeds, dispatches `themeChangeEvent` after the write in all branches, and `MarketingLayout.test.tsx` proves both normal and blocked-storage synchronization.

## Minor / nits

- `src/hooks/use-mobile.tsx:29-43`: `watched` is a single module-level `MediaQueryList` slot rather than a ref-counted subscription; if two components ever mounted `useIsMobile()` concurrently and the second unmounted first, `if (watched === query) watched = null` would clear the cache for the surviving subscriber and fall back to calling `mdMediaQuery()` on each render (still returning the right boolean). Currently unreachable because `src/components/ui/sidebar.tsx:128` is the only caller in `src/`.
- `src/providers/Theme/shared.ts:109,140-149`: if `localStorage.setItem` threw transiently (for example `QuotaExceededError`) so `unsavedPref` was populated, and another tab later wrote `payload-theme` and dispatched a `storage` event, `subscribeThemePref` does not clear `unsavedPref` on matching `storage` events so `readThemePref()` would keep returning `unsavedPref`. Unlikely in practice (private modes block storage across all tabs, and Riverbed stores only a few small keys).
- `src/app/_frontend/demoTheme.test.tsx:32-37`: `afterEach` clears `localStorage` but does not remove `data-theme` stamped on `document.documentElement` by `applyThemePref('dark')` (harmless with one test in the file; worth resetting if more tests are added).

## Test quality

- **Tests added / modified:** 8 new tests across 4 new files (`AddFeedDialog.test.tsx`: 2, `demoTheme.test.tsx`: 1, `newItemsDotScope.test.tsx`: 2, `MarketingLayout.test.tsx`: 2) plus 1 new test in `useNewItemsProbe.test.ts` (9 new tests total; `readerFixtureAdapter.test.ts` only updated its import path).
- **Base-checkout oracle (`git worktree add` at `$BASE`):** Not run (`git worktree add` stays out of a non-Claude reviewer run). Inspection of `$BASE` via `git show 4ca487d:<path>` confirms the four bug suites (`AddFeedDialog.test.tsx`, `demoTheme.test.tsx`, `newItemsDotScope.test.tsx`, `MarketingLayout.test.tsx`) target real behaviours that were broken on `$BASE`.
- **Removal tests found:** 0 (every new test asserts a live behaviour, not an absence).
- **Tautology shapes found:** 1 (Finding 1, MEDIUM): `src/app/_frontend/useNewItemsProbe.test.ts:82-85` wraps `nextProbeState(...)` in `dotIsUp(..., feedX)`, so both `useNewItemsProbe.test.ts` and `newItemsDotScope.test.tsx` stay green even when `nextProbeState`'s scope check is deleted. Strengthen line 84 to assert directly on `nextProbeState`'s return fields and add the symmetric no-lower test.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm test` (123 files, 1,765 tests), and static gates (`gate-module-boundary.mjs`, `gate-emdash-oracle.mjs`, `gate-optimistic-sources.mjs`) all pass. Live browser gates (`gate-feeds-add.mjs`, `gate-dot.mjs`, `gate-features.mjs`, `gate-demo-chrome.mjs`, `gate-mobile.mjs`, `gate-token-ux.mjs`) were not run here and will run in CI or in a lane with infrastructure up.
- **Commit hygiene:** Working tree had 0 uncommitted changes before review. After fixing Finding 1 (and optionally Finding 2), keep or remove `docs/reviews/riverbed-22/` per normal review-doc practice (commit the review doc as `riverbed#22 pre-PR review 1`).
- **Likely reviewer asks:** Confirming `useNewItemsProbe.test.ts` kills a cursor-only mutant of `nextProbeState` (Finding 1), and confirming live browser gates pass for the Add feed dialog, marketing drawer/toggles, `/demo` hydration, and mobile sidebar.

## Verdict

**Not ready to open PR as-is.**

- **Must fix before PR opens:** Finding 1 (MEDIUM) - strengthen `src/app/_frontend/useNewItemsProbe.test.ts:82-85` and add the symmetric no-lower scope test so `nextProbeState`'s scope guard is actually exercised (proved by `docs/reviews/riverbed-22/repro/probe-scope-mutant.repro.test.ts`).
- **Optional / follow-up:** Finding 2 (LOW) - key `AddFeedForm` on open transitions in `src/app/_frontend/AddFeedDialog.tsx` to cover reopens within Radix's 200ms exit animation (`docs/reviews/riverbed-22/repro/add-feed-fast-reopen.repro.test.tsx`).

## Remediation: 2026-12-27

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `3f1a068` the probe's scope test passed without the scope check | red→green: `pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.config.mjs --root . -t "Finding 1"`. Typecheck, lint and 1,766 tests pass. | 0 | proved by execution |
| 2 (LOW) | skipped | | | deferred: findings below MEDIUM stay out of the fix pass |

## Approach decisions

- Tests of `nextProbeState` read its returned fields, as the cursor tests in the same file do. `dotIsUp` hides a wrong answer, so it can't be the only assertion.
