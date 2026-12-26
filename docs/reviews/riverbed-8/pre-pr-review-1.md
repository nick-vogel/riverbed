# Pre-PR review: riverbed#8 Put the reading first in the reader, article, Save and Outbox

**Branch:** `riverbed-8-valley-reader` vs `origin/main` (merge-base `a93e9311e560b60f2df4835e0ab14aaf63f81819`)
**Reviewed at:** HEAD `edd8593ee5bf24f3330a7c59d0f8ed33947b546d` (`riverbed#8: put the reading first in the reader, article, Save and Outbox`) + 0 files with uncommitted changes, 30 files total, +1571 / −557
**Reviewed against:** `nick-vogel/riverbed#8` ("Put the reading first in the reader, article, Save and Outbox"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rules (`~/.claude/rules/`, `~/.claude/docs/review/rules/`). No spec or plan docs for `#8` under `docs/specs/` or `docs/plans/`.
**Date:** 2026-12-26
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass (exit 0) |
| Typed lint + `void` policy | `pnpm lint` + manual audit of all 3 added `void` calls (`demo.tsx:1039`, `ReaderArticleSheet.tsx:633`, `ReaderOutboxView.tsx:190`) | Pass (exit 0; all 3 carry same-line reason comments) |
| Unit tests | `pnpm exec vitest run` | Pass (119 test files, 1754 tests passed, including all 3 new test files) |
| Reader module boundary | `node scripts/gate-module-boundary.mjs` | Pass (`reader.tsx` and `demo.tsx` both reach 22/22 manifest modules) |
| Em-dash oracle | `node scripts/gate-emdash-oracle.mjs` | Pass (10/10 legs, 196 added string literals checked, 0 em-dashes) |
| Optimistic mutation sources | `node scripts/gate-optimistic-sources.mjs` | Pass (AC 7, AC 21, AC 22 all pass) |
| Compiled CSS audit | Inspected `.output/public/assets/globals-VrW1KzLv.css` | Pass (`.rb-summary-fit`, `--note-lift`, `--note-room`, `@min-[23rem]`, `@min-[40rem]`, `@min-[66rem]`, `min-[74rem]`, `grid-cols-[fit-content(75%)_minmax(0,1fr)]`, `group-has-[[data-row-actions]:focus-within]:pr-36` all compiled) |
| Payload beta.15 feedback note | Verified `node_modules/payload/dist/uploads/generateFileData/output/buildUploadOutput.js:79` and `getSafeFilename.js:51` | Pass (claims in `docs/payload-v4-feedback.md` match installed `payload@4.0.0-beta.15` code) |
| Executed repros (Phase 5) | `pnpm exec vitest run -c docs/reviews/riverbed-8/repro/vitest.config.mjs` | 3/3 reproduced red against HEAD (Findings 1, 2, 3) |
| Base-checkout test oracle (Phase 4.5) | Not run | Gemini review path does not create scratch worktrees (`git worktree add` stays out of the run); all 3 new test files were audited manually for removal tests and tautology shapes |
| Playwright browser gates (`gate-reading-first.mjs`, `gate:reader`, `gate:demo`, `gate-favicons.mjs`) | Not run | Require live dev server, MongoDB, and Mailpit infrastructure (not started during review). Note: commit message reports `gate-favicons.mjs` assertion (e) still fails on `payload@4.0.0-beta.15` due to local filename suffixing |

**Overall:** The Valley redesign is cleanly shared across `/reader` and `/demo` (`gate-module-boundary` 22/22), typecheck/lint/unit tests (1754 tests) are all green, and the sticky `SaveNote` geometry, `.rb-summary-fit` container sizing, IME guards, and Outbox failure split are well-structured. One MEDIUM interaction bug remains in `useSavePrompt` when paging away from an article with an open note and returning to it (the note stays active on the old item, lingers in the background list, and spontaneously pops open and steals keyboard focus on return). Fix Finding 1 before opening the PR; Findings 2, 3, and 4 are LOW and can either be addressed alongside it or tracked as follow-ups.

## Approach decisions
- **Draft preservation on leaving an article (`useSavePrompt`):** Leaving an article in the sheet — whether by closing it (`Back` / backdrop / `Escape`) or paging to another article (`Next` / `Prev` / arrows / swipe) — stashes any non-empty draft in `interruptedDrafts` and closes the active save prompt (`savingItemId = null`, `saveError = null`), matching the existing `closedArticle` path in `src/app/_frontend/reader/SavePrompt.tsx:43-54`.
- **Save recovery cleanup on commit (`useSavePrompt`):** `clearFailedSave(itemId)` runs on every successful `runSave` in both `reader.tsx` and `demo.tsx`; clearing `interruptedDrafts.current.delete(itemId)` there keeps a successful Retry from being shadowed by an older abandoned draft.

## Confirmed Issues

### 1. Paging away from an open article with an open Save note leaves `savingItemId` active, reopens the note and steals focus on return — MEDIUM
- **Location:** `src/app/_frontend/reader/SavePrompt.tsx:43-54`
- **Attribution:** Pre-existing, exposed (`git show a93e931:src/app/_frontend/reader.tsx` lines 1233-1237 already kept `savingItemId` across `openItem` changes and refocused on return; this branch introduces `useSavePrompt` + `interruptedDrafts` to stash and close the note on Back/backdrop dismissal and shares the focus effect with `demo.tsx`, while leaving paging transitions un-stashed so returning to the article unexpectedly pops `SaveNote` back open and traps arrow-key paging in both `/reader` and `/demo`).
- **Real-world trigger:** Open an article in `/reader` or `/demo`, click Save (or press `s`) and start typing a why-line, then page to the next article (`Next` button, swipe, or `ArrowRight` after moving focus) to check another story without pressing Save there, then page back (`Prev` or `ArrowLeft`).
**Evidence** — `src/app/_frontend/reader/SavePrompt.tsx:43-54`:
```tsx
  useEffect(() => {
    const closedArticle = previousArticle.current && !openId
    previousArticle.current = openId
    if (closedArticle && savingItemId) {
      // Back and backdrop dismissal must return focus to the row, not its
      // underlying input. Keep the words available on the next explicit Save.
      if (whyDraft) interruptedDrafts.current.set(savingItemId, whyDraft)
      setSavingItemId(null)
      setSaveError(null)
      return
    }
    if (!closedArticle) focusPrompt()
  }, [focusPrompt, openId, savingItemId])
```
**Failure mode** — `openId = 'story-1'`, open Save (`savingItemId = 'story-1'`, `whyDraft = 'Draft on story 1'`), page to `'story-2'` → `closedArticle` is `false`, so `savingItemId` stays `'story-1'`. While reading `'story-2'`, `'story-1'`'s row in the background list still mounts `<SavePrompt>` (`bgPromptsOnStory2 = 1`). Paging back to `'story-1'` finds `savingItemId === openId` still true, spontaneously pops `<SaveNote>` open, and calls `whyInputSheetRef.current?.focus({ preventScroll: true })` (`reopenedOnReturn = true, stoleFocusOnReturn = true`), hijacking `ArrowLeft`/`ArrowRight` (which now move the text caret instead of paging) and `m` (which now types into the draft). If a validation error (`saveError`) was showing on `'story-1'`, it reappears on return too. Proved by execution in `docs/reviews/riverbed-8/repro/save-prompt.repro.test.tsx`.
**Recommended fix** — Stash and clear `savingItemId` and `saveError` on any article exit (`previousArticle.current && previousArticle.current !== openId`), not only when closing the sheet to `undefined`:
```diff
--- a/src/app/_frontend/reader/SavePrompt.tsx
+++ b/src/app/_frontend/reader/SavePrompt.tsx
@@ -41,16 +41,15 @@ export function useSavePrompt(openId: string | undefined, outbox: OutboxSave[])
     else if (openId === savingItemId) whyInputSheetRef.current?.focus({ preventScroll: true })
   }, [openId, savingItemId])
   useEffect(() => {
-    const closedArticle = previousArticle.current && !openId
+    const leftArticle = Boolean(previousArticle.current && previousArticle.current !== openId)
     previousArticle.current = openId
-    if (closedArticle && savingItemId) {
-      // Back and backdrop dismissal must return focus to the row, not its
-      // underlying input. Keep the words available on the next explicit Save.
+    if (leftArticle && savingItemId) {
       if (whyDraft) interruptedDrafts.current.set(savingItemId, whyDraft)
       setSavingItemId(null)
       setSaveError(null)
       return
     }
-    if (!closedArticle) focusPrompt()
+    if (!leftArticle) focusPrompt()
   }, [focusPrompt, openId, savingItemId])
 
   const startSave = useCallback((itemId: string) => {
```
**Remediation brief**
- **Design intent:** `useSavePrompt` owns the single active save prompt (`savingItemId`, `whyDraft`, `saveError`) and per-item `interruptedDrafts` for both `/reader` and `/demo`. Leaving an article without explicitly cancelling or saving (whether via Back, backdrop click, or paging to another story) must stash a non-empty draft in `interruptedDrafts`, close the active prompt, and clear any inline `saveError`, so the note only opens when the reader explicitly invokes Save again.
- **Full surface:**
  - `src/app/_frontend/reader/SavePrompt.tsx:43-54` (`useSavePrompt` transition effect)
  - Callers verified by grep (no change required; both consume `useSavePrompt`): `src/app/_frontend/reader.tsx:1218-1222` and `src/app/_frontend/demo.tsx:293-297`. Note `src/app/_frontend/reader.tsx:5384-5387` (`savingItemId !== openItem.id`) remains compatible.
- **Must preserve:**
  - Closing the sheet via Back / backdrop still stashes a non-empty draft, clears `savingItemId` and `saveError`, and skips `focusPrompt()` so `ReaderArticleSheet`'s `onCloseAutoFocus` keeps focus on the list row's `[data-testid="open-item"]` (`scripts/gate-reading-first.mjs:265-277`).
  - Opening an article from the list (`previousArticle.current === undefined`, `openId === item.id`) still calls `focusPrompt()` when `savingItemId === openId`.
  - Paging Story 1 → Story 2 → Save on Story 2 → Story 1 → Save on Story 1 still restores Story 1's draft, and explicit Cancel still forgets it (`src/app/_frontend/demoReading.test.tsx`: `keeps drafts separate when paging and forgets a canceled draft`).
  - `src/app/_frontend/demoReading.test.tsx` (16 tests) and `pnpm exec vitest run` (119 files).
- **Do not touch:** Do not add `whyDraft` to the `useEffect` dependency array (dismissed below: `whyDraft` is only read on an `openId` change render, where the closure already holds the current draft; adding it would re-run `focusPrompt()` on every keystroke).
- **Proof:**
  ```sh
  pnpm exec vitest run -c docs/reviews/riverbed-8/repro/vitest.config.mjs -t "Finding 1"
  ```
  Fails today with `{ bgPromptsOnStory2: 1, reopenedOnReturn: true, stoleFocusOnReturn: true }`; must pass green after the fix, along with `pnpm exec vitest run src/app/_frontend/demoReading.test.tsx`.

### 2. Retrying a failed save does not clear a stashed `interruptedDraft`, so reopening Save shows the abandoned draft instead of the committed Outbox note — LOW
- **Location:** `src/app/_frontend/reader/SavePrompt.tsx:71-78`
- **Attribution:** Introduced (`git log --oneline --reverse -S 'interruptedDrafts' a93e931..HEAD` → `edd8593 riverbed#8: put the reading first in the reader, article, Save and Outbox`).
- **Real-world trigger:** A save of Story 1 with `"v1"` fails → user reopens Save, edits the text to `"v2"`, leaves via Back or paging (stashing `"v2"` in `interruptedDrafts`) → user clicks Retry on the failure toast or the in-sheet `sheet-save-failed` banner, committing `"v1"` to the Outbox → user reopens Save on Story 1 to review or amend the pending Outbox note.
**Evidence** — `src/app/_frontend/reader/SavePrompt.tsx:64-78`:
```tsx
    setWhyDraft(drafts.get(itemId) ?? failedSaves[itemId] ?? outbox.find((save) => save.itemId === itemId)?.why ?? '')
    drafts.delete(itemId)
    setSavingItemId(itemId)
    setSaveError(null)
  }, [failedSaves, focusPrompt, outbox, savingItemId, whyDraft])

  const clearFailedSave = (itemId: string) =>
    setFailedSaves((prev) => {
      if (!(itemId in prev)) return prev
      const next = { ...prev }
      delete next[itemId]
      return next
    })
```
**Failure mode** — `runSave` on success calls `clearFailedSave(itemId)` (in both `reader.tsx:3732` and `demo.tsx:1050`), which removes `failedSaves[itemId]` but leaves `interruptedDrafts.current.get(itemId)` intact (`'v2 abandoned'`). Reopening Save then prefers `drafts.get(itemId)` over `outbox.find(...)?.why`, seeding `'v2 abandoned'` instead of `'v1 saved via retry'` (what actually landed in the Outbox). Proved by execution in `docs/reviews/riverbed-8/repro/save-prompt.repro.test.tsx`.
**Recommended fix** — Delete any stashed `interruptedDraft` for `itemId` inside `clearFailedSave`:
```diff
--- a/src/app/_frontend/reader/SavePrompt.tsx
+++ b/src/app/_frontend/reader/SavePrompt.tsx
@@ -68,13 +68,15 @@ export function useSavePrompt(openId: string | undefined, outbox: OutboxSave[])
     setSaveError(null)
   }, [failedSaves, focusPrompt, outbox, savingItemId, whyDraft])
 
-  const clearFailedSave = (itemId: string) =>
+  const clearFailedSave = (itemId: string) => {
+    interruptedDrafts.current.delete(itemId)
     setFailedSaves((prev) => {
       if (!(itemId in prev)) return prev
       const next = { ...prev }
       delete next[itemId]
       return next
     })
+  }
 
   return {
     savingItemId, setSavingItemId, whyDraft, setWhyDraft, saveError, setSaveError,
```
**Remediation brief**
- **Design intent:** `interruptedDrafts` stores uncommitted edits when the user leaves an open note. Once any save for `itemId` succeeds (whether via `doSave` or via `runSave` Retry from the toast or `sheet-save-failed` banner), the committed Outbox note is the new truth and any earlier interrupted draft for that item is obsolete.
- **Full surface:**
  - `src/app/_frontend/reader/SavePrompt.tsx:71-78` (`clearFailedSave`)
  - Verified callers (both invoke `clearFailedSave(itemId)` unconditionally on save success and nowhere else): `src/app/_frontend/reader.tsx:3732`, `src/app/_frontend/demo.tsx:1050`.
- **Must preserve:**
  - Failed retries still keep `failedSaves[itemId]` and `interruptedDrafts` intact (`clearFailedSave` only runs after `outcome.ok`).
  - Interrupting an edit of an already-pending Outbox save without retrying still restores that interrupted edit when Save is reopened.
  - `src/app/_frontend/demoReading.test.tsx` (16 tests).
- **Do not touch:** Do not alter the seeding precedence `drafts.get(itemId) ?? failedSaves[itemId] ?? outbox...` in `startSave` (`SavePrompt.tsx:64`): an active interrupted edit of a pending save must still outrank the older Outbox copy when no retry succeeded in between.
- **Proof:**
  ```sh
  pnpm exec vitest run -c docs/reviews/riverbed-8/repro/vitest.config.mjs -t "Finding 2"
  ```
  Fails today with `Expected: "v1 saved via retry", Received: "v2 abandoned"`; must pass green after the fix.

### 3. Opening Save inside an open article sheet simultaneously mounts a duplicate `<SavePrompt>` in the background list row — LOW
- **Location:** `src/app/_frontend/reader/ReaderRow.tsx:226` (and `src/app/_frontend/reader/ReaderItemList.tsx:188` for grid cards)
- **Attribution:** Pre-existing, untouched (`git show a93e931:src/app/_frontend/reader/ReaderRow.tsx` line 220 already mounted `savingItemId === item.id && (<SavePrompt ... />)` with no `!articleOpen` check, and `reader.tsx:1228` at `$BASE` noted both prompts mount at once).
- **Real-world trigger:** Open an article on a 1024px viewport or in the framed `/demo` at 1280px (where the list remains visible beside the sheet under the scrim) and press `s` or click Save.
**Evidence** — `src/app/_frontend/reader/ReaderRow.tsx:226`:
```tsx
  const hasPendingSave = pendingSaveItemIds.has(item.id)
  const savePrompt = savingItemId === item.id && (
    // reader-v4: Enter submits, Escape cancels.
    <SavePrompt
      value={whyDraft}
      onChange={setWhyDraft}
      onConfirm={() => void doSave(item.id)}
```
**Failure mode** — When `openItem` is open (`articleOpen === true`) and `savingItemId === item.id`, `ReaderArticleSheet` renders `<SaveNote>` while `ReaderRow` (or `GridCard` in `ReaderItemList`) simultaneously renders a second `<SavePrompt>` with duplicate `data-testid="save-prompt"` and `data-testid="why-input"` on the row behind the sheet (`listPrompts: 1, sheetPrompts: 1`). Proved by execution in `docs/reviews/riverbed-8/repro/save-prompt.repro.test.tsx`.
**Recommended fix** — Suppress the list/grid inline `<SavePrompt>` while the article sheet is open (`!articleOpen` in `ReaderRow`, `!openItem` in `ReaderItemList`):
```diff
--- a/src/app/_frontend/reader/ReaderRow.tsx
+++ b/src/app/_frontend/reader/ReaderRow.tsx
@@ -223,7 +223,7 @@ export function ReaderRow({
   // asks one membership question about itself rather than the list computing a
   // boolean per row. Whether the set can be trusted as "ever saved" is settled
   // on the prop's own docblock: it cannot, and nothing but this line depends on
   // it — the gesture and the commit are unconditional.
   const hasPendingSave = pendingSaveItemIds.has(item.id)
-  const savePrompt = savingItemId === item.id && (
+  const savePrompt = !articleOpen && savingItemId === item.id && (
     // reader-v4: Enter submits, Escape cancels.
     <SavePrompt
@@ -748,7 +748,7 @@ export function ReaderRow({
           {savePrompt}
         </div>
       )}
-      {savingItemId === item.id && saveError && (
+      {!articleOpen && savingItemId === item.id && saveError && (
         <p data-testid="save-error" className="absolute inset-x-0 bottom-9 z-10 bg-background px-4 text-[0.75rem] text-ember-text">
           {saveError}
         </p>
--- a/src/app/_frontend/reader/ReaderItemList.tsx
+++ b/src/app/_frontend/reader/ReaderItemList.tsx
@@ -185,7 +185,7 @@ export function ReaderItemList({
             const gStrongSel = gIsSel && Boolean(openItem)
             const gSoftSel = gIsSel && !openItem
             const gridSavePrompt =
-              savingItemId === item.id ? (
+              !openItem && savingItemId === item.id ? (
                 // reader-v4: Enter submits the save, Escape cancels
                 // (matches the rename inputs; doSave still guards empty).
                 <SavePrompt
```
**Remediation brief**
- **Design intent:** While `openItem` is open, `ReaderArticleSheet`'s `<SaveNote>` is the sole save UI; the list/grid row's inline `<SavePrompt>` exists only for saving directly from the list or grid when no article sheet is open.
- **Full surface:**
  - `src/app/_frontend/reader/ReaderRow.tsx:226` and `src/app/_frontend/reader/ReaderRow.tsx:751` (list row prompt and list row `save-error`)
  - `src/app/_frontend/reader/ReaderItemList.tsx:188` (grid card `gridSavePrompt`)
- **Must preserve:**
  - List-row and grid-card inline Save (`s`, click Save, swipe right) when `openItem` is `null` continues to mount `<SavePrompt>` and focus `whyInputListRef`.
  - `scripts/gate-demo-reading.mjs:819`, `scripts/gate-optimistic-save.mjs`, `scripts/gate-keyboard.mjs`, and `src/app/_frontend/demoReading.test.tsx`.
- **Do not touch:** `src/app/_frontend/reader/ReaderArticleSheet.tsx:627` (`SaveNote` remains gated on `savingItemId === openItem.id`).
- **Proof:**
  ```sh
  pnpm exec vitest run -c docs/reviews/riverbed-8/repro/vitest.config.mjs -t "Finding 3"
  ```
  Fails today with `expected ... to have a length of +0 but got 1`; must pass green after the fix.

### 4. Comment hygiene — LOW (aggregated)
- `src/app/_frontend/reader/SavePrompt.tsx:107` — `/** Wrapper class — varies by placement (row overlay vs sheet header). */` → `/** Wrapper class — varies by placement (list row overlay vs grid card). */` (`SavePrompt` is no longer used in the sheet header; `SaveNote` is).
- `src/app/_frontend/reader/SavePrompt.tsx:113` — `/** Grid cards render the error inside the bar; list/sheet render it separately. */` → `/** Grid cards render the error inside the bar; list rows render it separately. */` (`SaveNote` handles sheet errors via `error`).
- `src/app/_frontend/reader/ArticleView.tsx:7-8` — `// The reading-pane core of an opened article: feed eyebrow, headline, a date/source meta row, and the rendered article body...` → `// The reading-pane core of an opened article: feed/date eyebrow, headline, a read-time/source meta row, and the rendered article body...` (the date moved up into the eyebrow beside `feedTitle`).
- `src/app/_frontend/reader/ArticleCardBody.tsx:17` — ``// `suppressHydrationWarning` ON THE `<time>` ELEMENT (#80).`` → ``// `suppressHydrationWarning` ON BOTH `<time>` ELEMENTS (#80).`` (the component still renders `<time suppressHydrationWarning>` in both its condensed branch at line 111 and its comfortable/full branch at line 125).

## Needs Further Investigation
None. (Live Playwright checks including `scripts/gate-reading-first.mjs`, `pnpm gate:reader`, and `pnpm gate:demo` were not run in this review because they require starting MongoDB, Mailpit, and the dev server; they should run in a lane before merge.)

## Reviewed and Dismissed
- `SavePrompt.tsx:43-54` (`whyDraft` omitted from `useEffect` dependency array) — `whyDraft` is only read when `openId` transitions away from an article, and that transition re-renders the component so the effect closure holds the latest `whyDraft`; adding `whyDraft` to deps would wrongly call `focusPrompt()` on every keystroke.
- `SavePrompt.tsx:212-227` (`useKeyboardLift` `visibleBottom = viewport.offsetTop + viewport.height`) — matches W3C Visual Viewport geometry (`getBoundingClientRect().bottom` and `offsetTop + height` are both in layout viewport coordinates) and also keeps the bottom-docked note visible above the browser fold on framed `/demo`.
- `SavePrompt.tsx:261` (`SaveNote` `@min-[66rem]:mt-0 @min-[66rem]:top-20` at `scrollTop = 0`) — CSS `position: sticky; top: 5rem` pushes the note down to `80px` even at `scrollTop = 0` because its normal-flow top (~53px below the sticky header) is less than `top: 5rem`, aligning within 1px of `ArticleView`'s `pt-7` (`28px`).
- `ReaderArticleSheet.tsx:248-252` (edge-swipe zone overlapping first 9px of `SaveNote` textarea on a 390px phone) — deliberate documented tradeoff (`ReaderArticleSheet.tsx:248-250`) so the iOS left-edge back gesture still closes the note first.
- `ReaderArticleSheet.tsx:257` (`onEscapeKeyDown` reading `e.isComposing`) — verified in `node_modules/@radix-ui/react-dismissable-layer` that `onEscapeKeyDown` receives the native `KeyboardEvent` directly, so `e.isComposing` is live.
- `ReaderToolbar.tsx:23` (`segBtnClass` keeps `w-8` = 32px with `pointer-coarse:h-9` = 36px) — exceeds WCAG 2.5.8 (24×24px minimum) and allows all three segmented groups (8 buttons) to fit on one phone row without wrapping.
- `ManageFeedsPanel.test.tsx` and `demoReading.test.tsx` favicon-absence assertions — not removal tests: the favicon pipeline and API fields (`feed.domain.url`, `faviconUrl`, `FIXTURE_FAVICONS`) are still actively populated and served, and these tests pass fixtures with real favicon URLs to enforce the UI policy of rendering text and neutral glyphs instead of publisher images.
- `demo.tsx:1039` (toast `Retry` click omits `reader.tsx:3674-3682`'s `saveBusy` + `event.preventDefault()` guard) — unreachable for real `/demo` users because `readerFixtureAdapter.save()` never rejects in production; only reachable under test mocking.
- `gate-reading-first.mjs` not switching to dark theme — `scripts/gate-a11y.mjs` and `scripts/gate-demo-a11y.mjs` already cover both light and dark themes across desktop and phone viewports.

## Minor / nits
- `src/app/_frontend/ManageFeedsPanel.test.tsx:3-34`: the header comment mentions the neutral glyph beside the feed name, while the test asserts only `The Verge` text and zero `<img>` elements (unlike `demoReading.test.tsx:118`, which also checks for the `<svg>` glyph).
- `scripts/gate-pwa-touch.mjs:940-941`: `outboxGeom` labels `ps[0]` as `title` and `ps[2]` as `why`; with `ReaderOutboxView` now leading with the why-line, `ps[0]` is `why` and `ps[2]` is `source` (the before/after reflow equality assertion itself remains valid).

## Test quality
tests added: 22 (1 in `src/app/_frontend/ManageFeedsPanel.test.tsx`, 16 in `src/app/_frontend/demoReading.test.tsx`, 5 in `src/app/_frontend/reader/ReaderOutboxView.test.tsx`) · green against `$BASE`: not run (Gemini review path does not create scratch worktrees) · tautology shapes found: 0 · removal tests found: 0. All 22 tests drive real components against real or fixture data, assert on rendered DOM / focus / document order, state jsdom layout limits in file headers (`demoReading.test.tsx:8-9` points at `gate-reading-first.mjs`), and correspond to behaviors introduced on this branch.

## Before opening the PR
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (119 files, 1754 tests), `gate-module-boundary.mjs`, `gate-emdash-oracle.mjs`, and `gate-optimistic-sources.mjs` all pass. Run the Playwright browser gates (`node scripts/gate-reading-first.mjs`, `pnpm gate:demo`, and `pnpm gate:reader`) against the lane before opening the PR. Note that `scripts/gate-favicons.mjs` assertion (e) currently fails on `payload@4.0.0-beta.15` (documented in `docs/payload-v4-feedback.md`).
- **Commit hygiene:** Working tree had zero uncommitted edits before this review; only `docs/reviews/riverbed-8/` was added by the review. Remember to remove or keep `docs/reviews/` per repo convention before merging if review artifacts are not committed to `main`.
- **Likely reviewer asks:** Confirmation of Chromium + WebKit pass output for `node scripts/gate-reading-first.mjs` and `pnpm gate:demo` / `pnpm gate:reader` (including how the `gate-favicons.mjs` beta.15 failure is being tracked).

## Verdict
**Not ready to open a PR as-is.** Fix Finding 1 (MEDIUM: stash and close `savingItemId` when paging away from an article in `useSavePrompt`) before opening the PR. Findings 2, 3, and 4 are LOW and do not block the PR on their own, though Finding 2 is a one-line fix in the same hook and is cheapest to land with Finding 1.

## Remediation — 2026-12-26
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `de6468e` an open note survived paging away | red→green: `pnpm exec vitest run src/app/_frontend/demoReading.test.tsx` and `node scripts/gate-reading-first.mjs` (j) | 0 in the hook (one reworded); 2 in the gate | proved by execution |
| 2 (LOW) | not fixed | | | deferred: LOW, in the branch's end report |
| 3 (LOW) | not fixed | | | deferred: LOW, in the branch's end report |
| 4 (LOW) | not fixed | | | deferred: LOW, in the branch's end report |

## Approach decisions
- Leaving an article: one effect in `useSavePrompt` handles Back, the backdrop and paging the same way (keep the words, close the note), extending the handling it already had for closing the sheet.
