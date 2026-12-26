# Pre-PR review: riverbed#8 Put the reading first in the reader, article, Save and Outbox (adversarial)

**Branch:** `riverbed-8-valley-reader` vs `origin/main` (merge-base `a93e9311e560b60f2df4835e0ab14aaf63f81819`)
**Reviewed at:** HEAD `eb190c58f8f0ef66ae0b71fce18e8300c08620d8` (riverbed#8 pre-PR review 2) + 0 files with uncommitted changes, 34 files total, +2074 / −557
**Reviewed against:** `nick-vogel/riverbed#8`, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-26
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: typecheck | `pnpm typecheck` | Pass (0 errors) |
| Setup: typed lint & void policy | `pnpm lint` + `git diff` scan for added `void` and `eslint-disable` | Pass (0 lint errors; all 3 new expression `void` sites carry same-line reasons; 0 `eslint-disable`) |
| Setup: unit suite | `pnpm exec vitest run` | Pass (119 test files, 1,755 tests) |
| Attack 1: stale `interruptedDrafts` after successful Retry | Executed Vitest jsdom repro against real `DemoBody` (`docs/reviews/riverbed-8/repro/interrupted-draft-retry.repro.test.tsx`) | **Broke** — reopening Save after Retry loads the superseded pre-retry draft instead of the saved Outbox text |
| Attack 2: touch drag on `Text` node or left edge inside `SaveNote` | MDN Touch Events spec check + headless Chromium `page.tap` + code inspection of `ReaderArticleSheet.tsx:233-255` | Cleared — modern browsers deliver `Element` (not `Text`) for `Touch.target`; left-edge 32px back gesture closing the note first is intentional |
| Attack 3: list `SavePrompt` surviving article open or Outbox view switch | Executed Vitest jsdom probe on `DemoBody` + `git show a93e9311` base comparison | Cleared — pre-existing untouched behaviour on `origin/main` (closing an article now cleans up a stray list prompt, improving on base) |
| Attack 4: failed save restored on list-row reopen; blank-note error while typing | Executed Vitest jsdom probe on `DemoBody` + `git show a93e9311` base comparison | Held (list draft restored on reopen) / Cleared (error persistence during typing is pre-existing untouched behaviour) |
| Attack 5: `useKeyboardLift` pinch-zoom, extreme `covered >= room`, unmount cleanup | Executed Vitest jsdom probe mounting `SaveNote` with mocked `visualViewport` and `ResizeObserver` | Held — pinch-zoom lifts 0px, extreme off-screen clamps cleanly at `--note-room: 0px`, unmount disconnects observer |
| Attack 6: `ReaderRow` + `ArticleCardBody` + `.rb-summary-fit` CSS compilation & action overlap | Inspected `.output/public/assets/globals-VrW1KzLv.css` + headless Chromium layout measurement at 1280px | Held — all Tailwind v4 selectors compiled; `"Mark unread" + Save + Undo` is 135.2px (`<= 176px`), without Undo is 105.2px (`<= 144px`), `focus-within` applies `pr-36` (144px), buttons clear headline |
| Attack 7: `ReaderOutboxView` edge inputs & confirm bar overlap | Executed Vitest jsdom probes + headless Chromium layout measurement at 640px and 1280px | Held — negative `waitingCount` clamped to 0, missing `errorReason`/`title` handled, confirm bar is 186px inside 200px actions column with zero overlap |
| Attack 8: `ReaderScopeStrip`, `ReaderShell`, `ReaderToolbar`, `ReaderArticleSheet` breakpoints & bare-URL overflow | Headless Chromium layout measurement across 360px, 390px, 1024px, 1183px, 1184px, 1280px | Held — zero horizontal overflow on 100-char bare-URL feed name and article title, `FailingMark` un-squashed (14px), exact sheet side-note switch between 1183px (below) and 1184px (beside) |
| Attack 9: IME composition (`isComposing: true`) on Enter/Escape & open-sheet shortcuts in `DemoBody` | Executed Vitest jsdom probes on `DemoBody` + `git show a93e9311` base comparison | Held (IME Enter/Escape in both `SaveNote` and list `SavePrompt`, Escape discards draft) / Cleared (`demo.tsx` `j`/`k`/`m`/`o` fallthrough behind open sheet is pre-existing untouched) |
| Attack 10: `ArticleView` missing metadata, HTML entities, `@container` callers | Executed Vitest jsdom probe + `git grep` for `ArticleView` callers | Held — fallback decodes entities cleanly; `ReaderArticleSheet` (with `@container`) is the sole caller in `src/` |
| Attack 11: live browser gate `scripts/gate-reading-first.mjs` and modified `.mjs` gate syntax | `node --check` on all 6 modified/added `.mjs` scripts + `git grep` for removed `feed-favicon` testids | Not run (live gate requires running dev server, Mongo and Mailpit, and Playwright WebKit binary in this environment fails `dyld` lookup for `_OBJC_CLASS_$__WKBrowserContext`); syntax and selector checks passed |
| Attack 12: zero publisher images / favicons drawn across reader UI | `git grep` across `src/app/_frontend/` + unit tests (`demoReading.test.tsx`, `ReaderOutboxView.test.tsx`, `ManageFeedsPanel.test.tsx`) | Held — zero `<img>` tags render favicons or story thumbnails anywhere in lists, grid, sidebar, Outbox, Manage Feeds, or search |

**Overall:** Eleven of twelve attacks held, cleared against `origin/main`, or could not run live without lane infrastructure. One executed attack broke the newly introduced `useSavePrompt` retry lifecycle: when a reader edits a failed save, pages away to stash the draft, and then completes the save via Retry, reopening Save to edit the pending Outbox capture loads the stale pre-retry draft instead of the text actually saved to the Outbox. Fix that one MEDIUM break before opening the PR.

## Confirmed Issues

### 1. Successful Retry leaves a stale interrupted draft in `useSavePrompt`, overwriting the saved Outbox note on the next Save — MEDIUM
- **Location:** `src/app/_frontend/reader/SavePrompt.tsx:71-77` (`clearFailedSave`) and `src/app/_frontend/reader/SavePrompt.tsx:65` (`startSave`)
- **Attribution:** Introduced — `git show a93e9311e560b60f2df4835e0ab14aaf63f81819:src/app/_frontend/reader/SavePrompt.tsx` has no `useSavePrompt`, `interruptedDrafts`, or `clearFailedSave`; `git log --oneline --reverse -S'interruptedDrafts' a93e9311e560b60f2df4835e0ab14aaf63f81819..HEAD` traces it to `edd8593` (`riverbed#8: put the reading first in the reader, article, Save and Outbox`) and `de6468e` (`riverbed#8 pre-PR review 1 finding 1: an open note survived paging away`).
- **Real-world trigger:** On either `/reader` or `/demo`, a reader saves an article from the open sheet, the save fails (server 500 or offline), they reopen Save and start revising their words, then page away (or click Back) without submitting or cancelling. Returning and clicking Retry on the in-sheet `sheet-save-failed` banner (or clicking Retry on the 10-second failure toast) succeeds and saves the original words to the Outbox, but the next time the reader clicks Save to inspect or amend that Outbox capture, `SaveNote` loads the abandoned pre-retry edit instead of the saved Outbox note.

**Evidence** — `src/app/_frontend/reader/SavePrompt.tsx:57-77`:
```ts
  const startSave = useCallback((itemId: string) => {
    if (savingItemId === itemId) return focusPrompt()
    const drafts = interruptedDrafts.current
    if (savingItemId && whyDraft) drafts.set(savingItemId, whyDraft)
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

**Failure mode** — Failed save with `'original saved words'` -> reopen Save, change draft to `'abandoned half-typed edit'`, page away (`interruptedDrafts.set(id, 'abandoned half-typed edit')`) -> page back and click Retry (`runSave(id, 'original saved words')` succeeds, Outbox now holds `'original saved words'`, `clearFailedSave(id)` clears `failedSaves[id]` only) -> reopen Save -> `startSave(id)` reads `drafts.get(id)` ahead of `outbox` and prefills `'abandoned half-typed edit'` instead of `'original saved words'`. Proved by execution in `docs/reviews/riverbed-8/repro/interrupted-draft-retry.repro.test.tsx`: expected `'original saved words'`, received `'abandoned half-typed edit'`.

**Recommended fix** — Clear any stashed interrupted draft for `itemId` inside `clearFailedSave` before updating `failedSaves`:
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
- **Design intent:** `useSavePrompt` keeps three sources of initial text for `startSave(itemId)` in precedence order: an interrupted draft (`interruptedDrafts`), a failed save (`failedSaves`), and an unsynced Outbox capture (`outbox`). Every successful save (whether from `doSave`, toast Retry, or in-sheet Retry) calls `clearFailedSave(itemId)` to retire client-side retry state so the newly saved Outbox capture becomes the canonical text when Save reopens. Because `Retry` calls `runSave` directly and bypasses `startSave`, any earlier `interruptedDrafts` entry for `itemId` was left behind and shadowed the real Outbox text. Deleting from `interruptedDrafts.current` at the top of `clearFailedSave` guarantees that a completed save supersedes any older unsubmitted draft for that item without affecting an actively open prompt (`whyDraft` state).
- **Full surface:**
  - `src/app/_frontend/reader/SavePrompt.tsx:71-77` — add `interruptedDrafts.current.delete(itemId)` in `clearFailedSave`.
  - `src/app/_frontend/reader.tsx:3734` — verified caller of `clearFailedSave(itemId)` on save success (no edit needed; automatically covered).
  - `src/app/_frontend/demo.tsx:1050` — verified caller of `clearFailedSave(itemId)` on save success (no edit needed; automatically covered).
  - `src/app/_frontend/demoReading.test.tsx` — add a regression test covering failed save -> edited & interrupted draft -> Retry succeeds -> reopening Save loads the saved Outbox words.
- **Must preserve:**
  - The `if (!(itemId in prev)) return prev` bailout inside `setFailedSaves` so a successful save with no prior failure triggers no extra state update.
  - Separate drafts per article when paging without saving, and discarding a draft on explicit Cancel/Escape (`src/app/_frontend/demoReading.test.tsx`).
  - Failed-save word recovery when reopening Save without clicking Retry (`src/app/_frontend/demoReading.test.tsx`).
  - Full green checks: `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run`.
- **Do not touch:** Do not alter `ReaderArticleSheet.tsx:233-255` touch ordering, `demo.tsx` open-sheet `j`/`k`/`m`/`o` shortcuts, list-row `SavePrompt` persistence across view switches, or `onChange` clearing `saveError`; all four are recorded in Reviewed and Dismissed below.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-8/repro/adversarial.vitest.config.mjs --root .` (runs `docs/reviews/riverbed-8/repro/interrupted-draft-retry.repro.test.tsx`; fails before the fix with `expected 'abandoned half-typed edit' to be 'original saved words'` and must pass after).

## Reviewed and Dismissed

- cleared: `src/app/_frontend/reader/ReaderArticleSheet.tsx:233-255`, modern browsers (including Safari/WebKit and headless Chromium, verified by `page.tap` and MDN Touch Events docs) deliver an `Element` rather than a `Text` node for `Touch.target`, and placing the 32px left-edge back gesture ahead of the `[data-save-note]` drag guard is intentional so an edge swipe closes the note first.
- cleared: `src/app/_frontend/reader/SavePrompt.tsx:43-55`, keeping a list-row `SavePrompt` open when switching to Outbox and back or opening an article from the list already existed unchanged on `origin/main` (`a93e9311:src/app/_frontend/demo.tsx` and `reader.tsx`), and closing an article now cleans up a stray list prompt via `leftArticle`.
- held: failed save from a list row restores the user's words on reopen in `DemoBody` (Vitest jsdom probe); keeping `saveError` visible while typing after a blank-note error is pre-existing untouched behaviour (`a93e9311:src/app/_frontend/reader/ReaderArticleSheet.tsx:423`).
- held: `useKeyboardLift` (`SavePrompt.tsx:217-247`) sets `--note-lift: 300px` / `--note-room: 488px` for a 300px keyboard, resets `--note-lift: 0px` under pinch-zoom (`scale: 1.5`), clamps extreme off-screen `covered >= room` cleanly to `--note-room: 0px`, and disconnects `ResizeObserver` on unmount (Vitest jsdom probe).
- held: `ReaderRow` + `ArticleCardBody` + `.rb-summary-fit` compiled all Tailwind v4 selectors in `.output/public/assets/globals-VrW1KzLv.css` and held in headless Chromium (`"Mark unread" + Save + Undo` = 135.2px `<= 176px`, without Undo = 105.2px `<= 144px`, `focus-within` applies `padding-right: 144px`, buttons clear the headline top).
- held: `ReaderOutboxView` clamped `waitingCount` at 0 when `outboxPending < failedCount`, showed `"1 waiting to sync"` for an empty list with an in-flight save, kept worded `Retry` when `errorReason` is null, and rendered `outbox-remove-confirm-bar` at 186px inside the 200px actions column at 640px and 1280px with zero overlap (Vitest + headless Chromium).
- held: `ReaderScopeStrip`, `ReaderShell`, `ReaderToolbar`, and `ReaderArticleSheet` had zero horizontal overflow across 360px, 390px, 1024px, 1183px, 1184px, and 1280px even with 100-char bare URLs, kept `FailingMark` un-squashed at 14px, and switched the note from below (1183px) to beside (1184px) cleanly (headless Chromium).
- held: IME composition (`isComposing: true`) on Enter and Escape leaves both `SaveNote` and list `SavePrompt` open, and normal Escape discards the draft while keeping the sheet open (Vitest jsdom probes); `demo.tsx` `j`/`k`/`m`/`o` shortcuts firing behind an open sheet is pre-existing untouched behaviour (`a93e9311:src/app/_frontend/demo.tsx:1335-1356`).
- held: `ArticleView` handled null `publishedAt`, null `sourceUrl`, null `bodyHtml`, and HTML entities in `summary` cleanly (Vitest jsdom probe), and `git grep` confirmed `ReaderArticleSheet` (wrapped in `@container`) is its sole caller in `src/`.
- not run: `scripts/gate-reading-first.mjs` live browser run requires a running dev server, Mongo, and Mailpit, and Playwright's cached WebKit binary in this environment fails `dyld` symbol lookup for `_OBJC_CLASS_$__WKBrowserContext` (`node --check` passed on all 6 modified/added `.mjs` scripts and `git grep` found zero stale `feed-favicon` selectors).
- held: zero `<img>` elements render feed favicons or story thumbnails anywhere in `src/app/_frontend/` (`git grep` + `demoReading.test.tsx`, `ReaderOutboxView.test.tsx`, `ManageFeedsPanel.test.tsx`).

## Verdict

**Not ready to merge as-is.** One MEDIUM break was proved by execution:

- **CRITICAL:** 0
- **HIGH:** 0
- **MEDIUM:** 1 (merge blocker — Finding 1: stale interrupted draft survives a successful Retry and prefills over the saved Outbox note on the next Save)
- **LOW:** 0

Fix Finding 1 via `/pr-review-remediate docs/reviews/riverbed-8/pre-pr-review-3.md` before merging.

## Remediation — 2026-12-26
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `7e792ce` an abandoned edit outlived the save that replaced it | red→green: `pnpm exec vitest run src/app/_frontend/demoReading.test.tsx`, and this doc's proof command | 2 in the hook | fixed |

This also closes finding 2 of `pre-pr-review-1.md`, the same defect rated LOW there.

## Approach decisions
- Retiring a draft when a save lands: only the draft that was waiting when the save started (`interruptedDraft` read at the top of `runSave`, compared by identity in `settleSaved`). This departs from the recommended fix, which deletes any draft for the item and so loses words typed while the save is in flight. From Recently read the story stays in the list during that time, so those words are reachable. Test: `keeps words typed while a save is still on its way`.
