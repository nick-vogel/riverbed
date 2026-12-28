# Pre-PR review: riverbed#22 Replace nine useEffects that only copy state (adversarial)

**Branch:** `riverbed-22-derived-state-effects` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`, `Merge pull request #14 from nick-vogel/ci-unit-test-workers`)
**Reviewed at:** HEAD `93e2513559b3713c55358c3c812227a6eca93218` (`riverbed#22 pre-PR review 2`) + 0 files with uncommitted changes, 24 files total, +1072 / -434
**Reviewed against:** `nick-vogel/riverbed#22` ("Replace nine useEffects that only copy state"), `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-27
**Reviewer:** Gemini Neon (High), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck baseline on HEAD | `pnpm typecheck` | Pass (exit 0) |
| Typed lint baseline on HEAD | `pnpm lint` | Pass (exit 0) |
| Branch unit suites on HEAD | `pnpm exec vitest run src/app/_frontend/AddFeedDialog.test.tsx src/app/_frontend/demoTheme.test.tsx src/app/_frontend/newItemsDotScope.test.tsx src/app/_frontend/readerFixtureAdapter.test.ts src/app/_frontend/useNewItemsProbe.test.ts src/components/MarketingLayout.test.tsx` | Pass (6 files, 53 tests) |
| Attack 1: `AddFeedDialog` fast reopen during 200ms CSS exit animation | Executed repro in jsdom with Radix `Presence` active exit animation (`getComputedStyle.animationName`) | **Broke** (Finding 1, MEDIUM) |
| Attack 2: `Theme/shared.ts` cross-tab `storage` update after transient `localStorage.setItem` throw | Executed repro in jsdom throwing `QuotaExceededError` once then dispatching cross-tab `StorageEvent` | **Broke** (Finding 2, LOW) |
| Attack 3: `useNewItemsProbe` stale `hasNew` resurrection on scope round-trip `ALL -> FEED_X (T2) -> ALL (T1)` | Executed repro in jsdom with fake timers and `renderHook` | **Broke** (Finding 3, LOW) |
| Attack 4: `useIsMobile` multi-consumer unmount clearing module-level `watched` `MediaQueryList` | Executed repro in jsdom spying on `window.getComputedStyle` across two mounted consumers | **Broke** (Finding 4, LOW) |
| Attack 5: `DemoBody` passing unbound `adapter.getThemePref` / `adapter.subscribeTheme` to `useSyncExternalStore` | Executed repro in jsdom mocking `createFixtureAdapter` with `this`-bound methods | **Broke** (Finding 5, LOW) |
| Attack 6: `AddFeedDialog` async `findOrCreateFolder` racing dialog close and reopen | Executed repro in jsdom with deferred `findOrCreateFolder` promise | **Broke** (Finding 6, LOW, pre-existing untouched) |
| Attack 7: Full `/demo` `<MarketingLayout><DemoBody /></MarketingLayout>` SSR + `InitTheme` dark + `hydrateRoot` + cross-control sync | Executed in jsdom (`renderToString` + `applyThemePref('dark')` + `hydrateRoot` + toggle click) | **Held** |
| Attack 8: Node SSR without `window`/`document` globals for `MarketingBlocks` (`HeroVideo`) and `useIsMobile` | Executed in Vitest node environment (`renderToString`, asserting `document`/`window` undefined) | **Held** |
| Attack 9: `MarketingBlocks` `HeroVideo` hydration with `<html data-theme="dark">`, no light mp4 fetch, and live `MutationObserver` swap | Executed in jsdom (`renderToString` + `hydrateRoot` + `setAttribute` spy + live attribute flip) | **Held** |
| Attack 10: `MarketingLayout` drawer single-render mount, rapid open/close/reopen cancelling 200ms timer, reduced motion, and Escape focus restore | Executed in jsdom with fake timers and `document.activeElement` assertions | **Held** |
| Attack 11: `useNewItemsProbe` concurrent `visibilitychange` + timer probes, caller-mutated `scope` object, and `cursor -> null` | Executed in jsdom with fake timers and deferred `fetch` promises | **Held** |
| Attack 12: `RefreshMarkControls` uncontrolled mark-all/Undo/6s timer and controlled `open` prop transitions | Executed in jsdom with fake timers across controlled and uncontrolled renders | **Held** |
| Attack 13: `ReaderPage` token label placeholder SSR reachability and empty user-agent fallback | Static trace of `src/app/_frontend/reader.tsx:1266,5897,5930` and `src/lib/tokenLabel.ts:36-58` | **Cleared** |

**Overall:** Six attacks broke the code under execution, five introduced by this branch and one pre-existing and untouched. One break is a MEDIUM merge blocker: `AddFeedDialog` relies solely on Radix `DialogContent` unmounting to reset its form, so reopening within the dialog's 200ms CSS exit animation skips the unmount and leaves the prior folder, typed URL, and post limit in place while dropping any retry `initialUrl`. The remaining five breaks are LOW follow-ups; all SSR, hydration, drawer animation/focus, and probe concurrency checks held.

## Confirmed Issues

### 1. `AddFeedDialog` skips form reset and drops `defaultFolderId` / `initialUrl` when reopened during the 200ms CSS exit animation — MEDIUM

- **Location:** `src/app/_frontend/AddFeedDialog.tsx:90-115` (coupled with `src/components/ui/dialog.tsx:36`)
- **Attribution:** Introduced by `f8cf72196fa5faab299d07fa6e2fe10ab362584c` (`riverbed#22 Preselect the current folder each time Add feed opens`). On `$BASE` (`git show 4ca487d:src/app/_frontend/AddFeedDialog.tsx`), `AddFeedDialog` tracked `wasOpen` in a `useEffect` to apply `initialUrl` on every closed-to-open transition and reset fields via `setTimeout(reset, 200)`. Commit `f8cf721` removed both and relied solely on Radix unmounting `DialogContent` on close.
- **Real-world trigger:** In a real browser (Chromium, Safari, Firefox), `DialogContent` (`src/components/ui/dialog.tsx:36`) applies `duration-200 data-[state=closed]:animate-out ...`. When `open` changes from `true` to `false`, Radix `Presence` inspects `getComputedStyle(node).animationName`, sees an active exit animation, and keeps `DialogContent` and its child `AddFeedForm` mounted in `unmountSuspended` until `animationend` (~200ms). Any user (or Playwright test without an artificial sleep) who closes Add feed and reopens it within 200ms, such as hitting Escape and clicking Add feed in another folder or clicking "Try again" on an immediate enqueue failure, cancels the pending unmount and reuses the stale `AddFeedForm` instance.

**Evidence**
```tsx
// src/app/_frontend/AddFeedDialog.tsx:90-115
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

**Failure mode** — Open `AddFeedDialog` with `defaultFolderId="folder-x"`, type `https://stale.example`, set post limit to `50`, close (`open={false}`), then reopen before `animationend` with `defaultFolderId="folder-y"` and `initialUrl="https://failed.example"`. Radix stays mounted without remounting `AddFeedForm`, so the folder picker stays on `Folder X` instead of `Folder Y`, the URL input keeps `https://stale.example` instead of `https://failed.example`, and the post limit stays `50`. Submitting files the new subscription into the wrong folder with the wrong seed limit. Proven by `docs/reviews/riverbed-22/repro/adversarial-add-feed-exit-reopen.repro.test.tsx` (`Expected: "Folder Y", Received: "Folder X"`).

**Recommended fix**
```tsx
export function AddFeedDialog({
  open,
  onOpenChange,
  ...form
}: AddFeedFormProps & {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [session, setSession] = useState({ open, id: 0 })
  if (open !== session.open) {
    setSession({ open, id: open ? session.id + 1 : session.id })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]" data-testid="add-feed-dialog">
        <DialogHeader>
          <DialogTitle>Add feed</DialogTitle>
          <DialogDescription className="sr-only">
            Subscribe to a feed by URL, or import many feeds from an OPML file.
          </DialogDescription>
        </DialogHeader>
        <AddFeedForm key={session.id} {...form} close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
```

**Remediation brief**
- **Design intent:** Every `false -> true` transition of `open` must mount a fresh `AddFeedForm` seeded with the current `defaultFolderId` and `initialUrl`, without re-introducing a `useEffect`. Closing (`true -> false`) must leave `session.id` unchanged so the exiting form keeps its visible values during the 200ms close animation rather than flashing blank, and re-renders while `open` stays `true` must not reset the form or overwrite what the user is typing.
- **Full surface:**
  - `src/app/_frontend/AddFeedDialog.tsx:90-115` (`AddFeedDialog` session counter and `key={session.id}` on `AddFeedForm`, plus updating the comment at lines 107-111 so it explains both unmount-on-exit and the open-session key)
  - `src/app/_frontend/AddFeedDialog.test.tsx` (add regression test covering reopen while exit animation is active)
  - Caller verified: `src/app/_frontend/reader.tsx:5744-5758` (only production caller; no change needed)
- **Must preserve:**
  - `src/app/_frontend/AddFeedDialog.test.tsx` (preselecting current folder across openings, seeding `initialUrl` on retry without overwriting typing during an open re-render, blank next opening).
  - No blank-field flash during the `true -> false` exit animation (`session.id` only increments on `false -> true`, never on `true -> false`).
  - Zero `useEffect` calls in `AddFeedDialog.tsx` (`nick-vogel/riverbed#22` acceptance criterion).
- **Do not touch:** Do not remove `duration-200 data-[state=closed]:animate-out` from `src/components/ui/dialog.tsx:36` (shared primitive used by all dialogs).
- **Proof:**
  ```sh
  pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.adversarial.config.ts --root . docs/reviews/riverbed-22/repro/adversarial-add-feed-exit-reopen.repro.test.tsx
  ```

---

### 2. `unsavedPref` overrides newer cross-tab `storage` theme updates forever after a single `localStorage` write failure — LOW

- **Location:** `src/providers/Theme/shared.ts:35, 109, 140-149`
- **Attribution:** Introduced by `399638d3529860ce1090693d626a0cd42c56c6e9` (`riverbed#22 Read the theme choice from one store`). On `$BASE` (`git show 4ca487d:src/providers/Theme/shared.ts`), `unsavedPref` did not exist and `readThemePref` read `localStorage` directly.
- **Real-world trigger:** A user has two Riverbed tabs open. In Tab 1, `localStorage.setItem` throws transiently (e.g. `QuotaExceededError` when origin storage is full), setting module-scoped `unsavedPref = 'dark'`. Later, Tab 2 frees space and changes the theme to `'light'` (or `'system'`), writing `payload-theme` and firing a cross-tab `storage` event in Tab 1. Because `subscribeThemePref`'s `storage` listener never clears `unsavedPref`, Tab 1 stays permanently stuck on `'dark'` in `ThemeToggle` and `/demo`'s `DemoBody` until the page reloads.

**Evidence**
```ts
// src/providers/Theme/shared.ts:104-110, 140-149
export function readThemePref(): ThemePref {
  if (typeof window === 'undefined') return 'system'
  if (unsavedPref !== null) return unsavedPref
  ...
}

export function subscribeThemePref(onChange: (pref: ThemePref) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const notify = () => onChange(readThemePref())
  window.addEventListener('storage', notify)
  window.addEventListener(themeChangeEvent, notify)
  ...
```

**Failure mode** — `localStorage.setItem` throws once during `applyThemePref('dark')` -> `unsavedPref` becomes `'dark'` -> another tab writes `payload-theme='light'` and fires `StorageEvent('storage', { key: 'payload-theme', newValue: 'light' })` -> `readThemePref()` and `subscribeThemePref` still report `'dark'` instead of `'light'`. Proven by `docs/reviews/riverbed-22/repro/adversarial-theme-unsaved-storage.repro.test.ts` (`Expected: "light", Received: "dark"`).

**Recommended fix**
```ts
export function subscribeThemePref(onChange: (pref: ThemePref) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onThemeChange = () => onChange(readThemePref())
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== themeLocalStorageKey) return
    unsavedPref = null
    onChange(readThemePref())
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(themeChangeEvent, onThemeChange)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(themeChangeEvent, onThemeChange)
  }
}
```

**Remediation brief**
- **Design intent:** `unsavedPref` exists only to hold a same-tab choice that storage refused to persist. A cross-tab `storage` event for `themeLocalStorageKey` (or `key === null` from `localStorage.clear()`) is strictly newer and proves storage is writable again, so it must supersede `unsavedPref` while unrelated `storage` keys and same-tab `themeChangeEvent` notifications leave `unsavedPref` intact.
- **Full surface:**
  - `src/providers/Theme/shared.ts:140-149` (`subscribeThemePref`)
  - `src/providers/Theme/shared.test.ts` or `src/app/_frontend/readerFixtureAdapter.test.ts` (add regression test for cross-tab `storage` recovery after transient `setItem` throw)
  - Callers verified: `src/components/MarketingLayout.tsx:34`, `src/app/_frontend/readerFixtureAdapter.ts:451-452` (no caller edits needed)
- **Must preserve:**
  - `src/components/MarketingLayout.test.tsx` (both toggles stay in sync when storage is completely blocked by `SecurityError`).
  - `src/providers/Theme/shared.test.ts` and `src/app/_frontend/readerFixtureAdapter.test.ts` (same-tab `themeChangeEvent`, cross-tab `StorageEvent` with `{ key: themeLocalStorageKey }`, ignoring untrusted `detail`, clean unsubscribe).
  - Failure of the fix itself: if `localStorage.getItem` still throws after a cross-tab `storage` event for `themeLocalStorageKey`, clearing `unsavedPref` degrades to `'system'` rather than sticking on the superseded value.
- **Do not touch:** Same-tab `themeChangeEvent` handling in `applyThemePref` (`src/providers/Theme/shared.ts:57-85`) and `MarketingLayout` hydration (see Reviewed and Dismissed Attack 7).
- **Proof:**
  ```sh
  pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.adversarial.config.ts --root . docs/reviews/riverbed-22/repro/adversarial-theme-unsaved-storage.repro.test.ts
  ```

---

### 3. `useNewItemsProbe` resurrects a stale pre-switch `hasNew` dot when returning to a previous `(cursor, scope)` — LOW

- **Location:** `src/app/_frontend/useNewItemsProbe.ts:147-152, 198`
- **Attribution:** Introduced by `b2d4709a45dc0a4fb4deabbd4b8b84eb0070bc4e` (`riverbed#22 Clear the new-items dot when the scope changes`). On `$BASE` (`git show 4ca487d:src/app/_frontend/useNewItemsProbe.ts`), `useEffect(() => setState((prev) => (prev.hasNew ? { ...prev, hasNew: false } : prev)), [cursor])` permanently cleared `hasNew` whenever `cursor` moved. On HEAD, `answer` retains `{ hasNew: true, question: { cursor: T1, scope: ALL } }` across switches until another probe response overwrites it.
- **Real-world trigger:** While on All (`cursor = T1`), a probe raises the dot because Feed Z received a new item. The user switches to another feed/folder (cursor moves to `T2`, dot clears), unsubscribes from Feed Z (or switches briefly to a feed sharing `T1` and clicks back to All while `loadUnread(ALL)` is in flight or returns `T1`). Returning to `(T1, ALL)` immediately flips `dotIsUp(answer, current)` back to `true` from the old pre-switch answer, leaving a stale dot up for up to 2 minutes (`STEADY_MS`) even after a fresh list read of All.

**Evidence**
```ts
// src/app/_frontend/useNewItemsProbe.ts:147-152, 198
const [answer, setAnswer] = useState<ProbeAnswer>({
  hasNew: false,
  question: null,
  outcome: null,
  outcomeJobId: null,
})
...
const hasNew = dotIsUp(answer, { cursor, scope })
```

**Failure mode** — Probe raises dot for `(T1, ALL)` -> `rerender({ cursor: T2, scope: FEED_X })` lowers dot -> `rerender({ cursor: T1, scope: ALL })` without any new probe immediately resurrects `hasNew === true` from the stale stored `answer`. Proven by `docs/reviews/riverbed-22/repro/adversarial-probe-roundtrip-resurrect.repro.test.tsx` (`Expected: false, Received: true`).

**Recommended fix**
```ts
const current: ProbeQuestion = { cursor, scope }
if (answer.hasNew && (answer.question === null || !sameQuestion(answer.question, current))) {
  setAnswer((prev) => ({ ...prev, hasNew: false, question: null }))
}
const hasNew = dotIsUp(answer, current)
```

**Remediation brief**
- **Design intent:** Leaving a `(cursor, scope)` question invalidates any stored `hasNew` answer for that question permanently rather than merely hiding it while away, without re-introducing a `useEffect`. `outcome` and `outcomeJobId` are kick-derived rather than question-derived and must be preserved when `hasNew` and `question` reset.
- **Full surface:**
  - `src/app/_frontend/useNewItemsProbe.ts:198` (`useNewItemsProbe`)
  - `src/app/_frontend/newItemsDotScope.test.tsx` (add round-trip test `ALL(T1) -> FEED_X(T2) -> ALL(T1)`)
  - Caller verified: `src/app/_frontend/reader.tsx:681-685` (no caller changes needed)
- **Must preserve:**
  - `src/app/_frontend/useNewItemsProbe.test.ts` (all 11 pure `nextProbeState` / `dotIsUp` tests) and `src/app/_frontend/newItemsDotScope.test.tsx` (immediate dot clear on shared-cursor scope switch and ignoring late old-scope responses).
  - `outcome` and `outcomeJobId` stay intact across cursor/scope changes.
  - Zero `useEffect` added for clearing the dot (`nick-vogel/riverbed#22` acceptance criterion).
- **Do not touch:** The polling `useEffect` (`src/app/_frontend/useNewItemsProbe.ts:200-282`) and `scopeRef` primitive copying (see Reviewed and Dismissed Attack 11).
- **Proof:**
  ```sh
  pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.adversarial.config.ts --root . docs/reviews/riverbed-22/repro/adversarial-probe-roundtrip-resurrect.repro.test.tsx
  ```

---

### 4. `useIsMobile` clears module-level `watched` when one of multiple consumers unmounts, recomputing `mdMediaQuery()` on every render — LOW

- **Location:** `src/hooks/use-mobile.tsx:30-43`
- **Attribution:** Introduced by `6fae3092cd9277348c8b8331d2f6455bf79a663f` (`riverbed#22 Read the phone breakpoint without copying it to state`). On `$BASE` (`git show 4ca487d:src/hooks/use-mobile.tsx`), each consumer kept its own `MediaQueryList` in a `useEffect` closure and never called `mdMediaQuery()` during render.
- **Real-world trigger:** Low attainability today because `src/components/ui/sidebar.tsx:128` (`SidebarProvider`) is the only production caller of `useIsMobile()`, and pages mount one sidebar at a time. When two components calling `useIsMobile()` overlap (or during a transition/second consumer mount-unmount), unmounting the second consumer nulls module-level `watched`, defeating the hook's own caching guard and forcing `getComputedStyle(document.documentElement)` + `matchMedia` on every subsequent render of the surviving consumer.

**Evidence**
```ts
// src/hooks/use-mobile.tsx:30-43
let watched: MediaQueryList | null = null
const isBelowMd = (): boolean => !(watched ?? mdMediaQuery()).matches

function subscribe(onChange: () => void): () => void {
  const query = mdMediaQuery()
  watched = query
  query.addEventListener("change", onChange)
  return () => {
    query.removeEventListener("change", onChange)
    if (watched === query) watched = null
  }
}
```

**Failure mode** — Mount Consumer A (`watched = queryA`), mount Consumer B (`watched = queryB`), unmount Consumer B (`watched` becomes `null`), then re-render Consumer A twice -> `window.getComputedStyle` is called 4 times instead of 0 even though Consumer A still holds an active subscription. Proven by `docs/reviews/riverbed-22/repro/adversarial-use-mobile-multi-consumer.repro.test.tsx` (`expected "bound " to be called +0 times, but got 4 times`).

**Recommended fix**
```ts
let watched: MediaQueryList | null = null
let subscribers = 0

const isBelowMd = (): boolean => !(watched ?? mdMediaQuery()).matches

function subscribe(onChange: () => void): () => void {
  const query = watched ?? mdMediaQuery()
  watched = query
  subscribers += 1
  query.addEventListener("change", onChange)
  return () => {
    query.removeEventListener("change", onChange)
    subscribers -= 1
    if (subscribers === 0) watched = null
  }
}
```

**Remediation brief**
- **Design intent:** All live `useIsMobile` subscribers share one cached `MediaQueryList` so `mdMediaQuery()` (`getComputedStyle`) does not re-run during renders while any subscriber is mounted, and `watched` resets to `null` only once the last subscriber unmounts so tests that swap `window.matchMedia` between clean renders stay isolated.
- **Full surface:**
  - `src/hooks/use-mobile.tsx:30-43` (`watched`, `subscribers`, `subscribe`)
  - Caller verified: `src/components/ui/sidebar.tsx:128` (no caller changes needed)
- **Must preserve:**
  - `useIsMobile` returns `false` on the server and during hydration (no `window`/`document` access in Node SSR, see Reviewed and Dismissed Attack 8).
  - Unmounting all consumers still resets `watched` to `null` so consecutive tests using `renderDom`/`stubMatchMedia` do not leak stale `MediaQueryList` stubs across tests.
- **Do not touch:** `src/lib/breakpoint.ts` (`mdMediaQuery` and `isUsableLength`).
- **Proof:**
  ```sh
  pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.adversarial.config.ts --root . docs/reviews/riverbed-22/repro/adversarial-use-mobile-multi-consumer.repro.test.tsx
  ```

---

### 5. `DemoBody` passes `adapter.getThemePref` and `adapter.subscribeTheme` unbound to `useSyncExternalStore` — LOW

- **Location:** `src/app/_frontend/demo.tsx:256-260`
- **Attribution:** Introduced by `399638d3529860ce1090693d626a0cd42c56c6e9` (`riverbed#22 Read the theme choice from one store`). On `$BASE` (`git show 4ca487d:src/app/_frontend/demo.tsx`), lines 253-254 invoked `adapter.getThemePref()` and `adapter.subscribeTheme?.(setPref)` as bound method calls on `adapter`.
- **Real-world trigger:** Capped at LOW with no current production user path: `DemoBody` only constructs `createFixtureAdapter()`, whose `getThemePref` and `subscribeTheme` are standalone functions (`readThemePref`, `subscribeThemePref`) that do not read `this`. Upgrade if a class-based or `this`-dependent `ReaderAdapter` implementation is wired into `DemoBody` (check via `git grep -n "getThemePref\|subscribeTheme" src/`).

**Evidence**
```tsx
// src/app/_frontend/demo.tsx:256-260
const pref = useSyncExternalStore<ThemePref>(
  adapter.subscribeTheme ?? NEVER_CHANGES,
  adapter.getThemePref,
  () => 'system',
)
```

**Failure mode** — Passing an adapter whose `getThemePref()` or `subscribeTheme()` method accesses `this` throws `TypeError: Cannot read properties of undefined` inside `useSyncExternalStore` because the function references are detached from `adapter`. Proven by `docs/reviews/riverbed-22/repro/adversarial-demo-unbound-adapter.repro.test.tsx` (`TypeError: Cannot read properties of undefined (reading '_pref')`).

**Recommended fix**
```tsx
const subscribeTheme = useCallback(
  (onStoreChange: () => void) => adapter.subscribeTheme?.(onStoreChange) ?? NOOP,
  [adapter],
)
const getThemePref = useCallback(() => adapter.getThemePref(), [adapter])
const pref = useSyncExternalStore<ThemePref>(subscribeTheme, getThemePref, () => 'system')
```
Also remove the now-unused `NEVER_CHANGES` constant at `src/app/_frontend/demo.tsx:135-136` so `pnpm lint` (`no-unused-vars`) stays green.

**Remediation brief**
- **Design intent:** `ReaderAdapter` declares `getThemePref(): ThemePref` and `subscribeTheme?(onChange): () => void` as object methods (`src/app/_frontend/reader/adapter.ts:724,747`), so consumers should invoke them on `adapter` rather than detaching them as bare function pointers, while keeping stable callback identities across renders (`useCallback` keyed on `[adapter]`, which is held in lazy `useState`).
- **Full surface:**
  - `src/app/_frontend/demo.tsx:135-136, 256-260` (wrap in `useCallback` and remove unused `NEVER_CHANGES`)
- **Must preserve:**
  - `src/app/_frontend/demoTheme.test.tsx` (zero hydration mismatch with stored `'dark'` theme) and `src/app/_frontend/demo.test.tsx`.
  - `pnpm lint` (`no-unused-vars` fails if `NEVER_CHANGES` is left behind).
- **Do not touch:** `src/app/_frontend/readerFixtureAdapter.ts:451-452` and `src/app/_frontend/readerServerAdapter.ts:172`.
- **Proof:**
  ```sh
  pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.adversarial.config.ts --root . docs/reviews/riverbed-22/repro/adversarial-demo-unbound-adapter.repro.test.tsx
  ```

---

### 6. Closing `AddFeedDialog` while `findOrCreateFolder` is in flight does not cancel submission and closes a reopened dialog — LOW

- **Location:** `src/app/_frontend/AddFeedDialog.tsx:147-180`
- **Attribution:** Pre-existing, untouched. `git show 4ca487d:src/app/_frontend/AddFeedDialog.tsx` lines 160-195 contained the identical unguarded `await findOrCreateFolder(...)` followed by `onAddFeed(...)` and `close()`. This branch moved `submitUrl` verbatim into `AddFeedForm` without changing its cancellation behaviour. Follow-up ticket material rather than a merge blocker for this branch.
- **Real-world trigger:** User enters a URL, selects "+ New folder...", clicks Subscribe, then cancels/closes the dialog while the folder creation request is slow and reopens Add feed before it resolves. When `findOrCreateFolder` finishes, the stale `submitUrl` closure still calls `onAddFeed` with the abandoned URL and calls `close()` (`onOpenChange(false)`), unexpectedly dismissing the newly opened dialog.

**Evidence**
```tsx
// src/app/_frontend/AddFeedDialog.tsx:153-179
if (folderChoice === NEW_FOLDER) {
  const created = await findOrCreateFolder(newFolderName, folders)
  if (!created.ok || !created.id) {
    setAdding(false)
    setUrlError(created.error || 'Could not create that folder.')
    return
  }
  folderId = created.id
}
...
onAddFeed(url, effectivePostLimit(url, postLimit), folderId)
setAdding(false)
close()
```

**Failure mode** — Start `submitUrl` with `folderChoice === NEW_FOLDER`, close the dialog (`open={false}`), reopen it (`open={true}`), then resolve `findOrCreateFolder` -> `onAddFeed` is called with the abandoned URL and `onOpenChange(false)` closes the reopened dialog. Proven by `docs/reviews/riverbed-22/repro/adversarial-add-feed-async-close.repro.test.tsx` (`expected "vi.fn()" to not be called at all, but actually been called 1 times`).

**Recommended fix**
Guard the post-`await` continuation in `AddFeedForm` with a mounted ref (or `AbortController` cleaned up on unmount) so an unmounted `AddFeedForm` never calls `onAddFeed`, `setAdding`, `setUrlError`, or `close()` after the dialog has closed:
```tsx
const aliveRef = useRef(true)
useEffect(() => () => {
  aliveRef.current = false
}, [])
```
Check `if (!aliveRef.current) return` immediately after `await findOrCreateFolder(newFolderName, folders)` (and after `await file.text()` in `acceptFile`). Note: because this adds a cleanup `useEffect` and is pre-existing untouched, file as a follow-up rather than folding into `riverbed#22` unless desired.

**Remediation brief**
- **Design intent:** Cancelling or closing `AddFeedDialog` while async folder resolution or file reading is in flight must abort the handoff so a discarded opening cannot enqueue a feed or close a subsequent opening.
- **Full surface:**
  - `src/app/_frontend/AddFeedDialog.tsx:147-196` (`submitUrl` and `acceptFile` in `AddFeedForm`)
- **Must preserve:**
  - `src/app/_frontend/AddFeedDialog.test.tsx` and normal `NEW_FOLDER` creation + subscribe flow when the dialog stays open.
  - Note: this defect is pre-existing and untouched by `riverbed#22`; file as a follow-up ticket if keeping `riverbed#22` strictly scoped to the nine removed effects.
- **Do not touch:** `src/lib/addFeedActions.ts` (`findOrCreateFolder`).
- **Proof:**
  ```sh
  pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.adversarial.config.ts --root . docs/reviews/riverbed-22/repro/adversarial-add-feed-async-close.repro.test.tsx
  ```

## Reviewed and Dismissed

- held: Full `/demo` composition (`<MarketingLayout><DemoBody /></MarketingLayout>`) rendered via `renderToString`, pre-stamped with `applyThemePref('dark')`, and hydrated via `hydrateRoot` produced zero hydration warnings, synchronized both header toggles and `[data-reader-root][data-theme="dark"]`, and propagated a mobile toggle click to the desktop toggle, reader root, and `<html>`.
- held: Node SSR (`renderToString` with `typeof window === 'undefined'` and `typeof document === 'undefined'`) rendered `MarketingBlocks` `heroWithVideo` with the light poster and no video `src`, and rendered `useIsMobile()` as `false`, without throwing.
- held: `MarketingBlocks` `HeroVideo` hydrated with `<html data-theme="dark">` pre-stamped switched to `riverbed-walkthrough-dark-poster.jpg` and `riverbed-walkthrough-dark.mp4` without ever assigning `riverbed-walkthrough-light.mp4`, had no theme/poster hydration mismatch (only React's pre-existing `<video muted>` SSR quirk), and swapped live back to light when `data-theme` mutated.
- held: `MarketingLayout` mobile drawer mounted on the first open render, focused its first link, cancelled the 200ms unmount timer on rapid close-and-reopen within 100ms, unmounted immediately under `prefers-reduced-motion: reduce` while restoring focus to the hamburger trigger, and left focus alone on Escape after tabbing out to page content.
- held: `useNewItemsProbe` ignored a stale `ALL` response arriving after a newer `FEED_X` response triggered via `visibilitychange`, isolated itself from in-place mutation of the caller's `scope` object, and dropped `hasNew` immediately when `cursor` became `null`.
- held: `RefreshMarkControls` (`docs/design/components/RefreshMarkControls.jsx`) handled uncontrolled Mark all read, Undo dismissal, and 6s auto-dismiss timer, and followed controlled `open` transitions directly without Undo overriding a controlled `open={true}` (switching controlled `open={true}` to uncontrolled `open={undefined}` is unsupported in React and already matches `dialogOpen` on line 37).
- cleared: `src/app/_frontend/reader.tsx:1266,5897,5930` and `src/lib/tokenLabel.ts:36-58`, `tokenStep` initializes to `null` so `defaultTokenLabel(navigator.userAgent, new Date())` inside the `tokenStep === 'name'` branch never runs during SSR, and `clientFromUserAgent` always falls back to `'Browser'` so the placeholder is never empty.

## Verdict

**Not ready to merge**: 1 MEDIUM merge blocker, 5 LOW follow-ups (4 introduced by this branch, 1 pre-existing and untouched).

- **Merge blocker (must fix before merge):** Finding 1 (MEDIUM) — `AddFeedDialog` fails to reset form state, folder preselection, and retry `initialUrl` when reopened during the 200ms CSS exit animation.
- **Follow-ups (non-blocking LOW):** Findings 2, 3, 4, 5 (introduced, LOW) and Finding 6 (pre-existing untouched, LOW).

## Remediation: 2026-12-27

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `e6f7a6c` a quick reopen of Add feed kept the last form | red→green: the new test "starts fresh when reopened before the closing animation ends" in `src/app/_frontend/AddFeedDialog.test.tsx` failed before and passes now, and `adversarial-add-feed-exit-reopen.repro.test.tsx` passes. Typecheck, lint, 1,767 tests, and the em-dash, module-boundary and optimistic-sources gates pass. | 1 added, 1 rewritten | proved by execution |
| 2 to 6 (LOW) | skipped | | | deferred: findings below MEDIUM stay out of the fix pass |

## Approach decisions

- Form reset: the form is keyed by a count of openings, set during render. Closing doesn't change the key, so the fields keep their values through the exit animation. No effect was added back.
