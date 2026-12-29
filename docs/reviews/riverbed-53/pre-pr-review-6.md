# Pre-PR review: riverbed#53 re-check of the last fix pass

**Branch:** `riverbed-53-reader-shortcuts` (PR #55) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`)
**Reviewed at:** HEAD `fa1cdd952ec31a59680e4315dcc058af85869fba` ("riverbed#53 pre-PR review 5 findings 1 and 2: record the fixes of this pass"), no uncommitted changes
**Re-checked doc:** `docs/reviews/riverbed-53/pre-pr-review-2.md`
**Scope:** the two fix commits of review 2, which are the ones its closure table names, and the other commits of the same pass (`94743f8..fa1cdd9`), as asked for this run:

- `678a2a5` review 2 finding 1, the reload that threw away newer reads
- `62bc32c` review 2 finding 2, the arrows behind an open dialog
- `8c95dd6` review 1 finding 4, the "could not reload" notice that stayed up
- `0ef512d` review 1 finding 6, letters typed in a menu or dialog
- `35f896b` review 3 finding 7, Enter held on "Try again"
- `f54eee2` review 5 finding 1, articles that flew past
- `1e76438` review 5 finding 2, one article too many after a reload
- `b08b68f` the mark route as a constant in the page tests

`fa1cdd9` only records them.
**Reviewed against:** reviews 1 to 5, issue #53 as those reviews quote it, `CLAUDE.md`
**Date:** 2026-12-29
**Reviewer:** Opus 5.6, 1 reader, no subagents

## Verdict

**Ready to merge from this re-check.** All seven findings are closed, within the parts of review 1 finding 4 that were approved. No regression was found, and nothing MEDIUM or higher is open from this pass. The one finding below is LOW and is about a missing test, not about behaviour.

## Prior-review closure

| Finding | Commit | Closed | How it was shown |
| --- | --- | --- | --- |
| Review 2, 1 | `678a2a5` | yes | Undo while a feed is added: "Restored" after 4.4 seconds in both browsers, no false notice. Refresh keeps its own answer |
| Review 2, 2 | `62bc32c`, now carried by `0ef512d` | yes | the selection stays put behind Add feed in both browsers. Its test still guards it |
| Review 1, 4 | `8c95dd6` | yes, except the two parts already known as open | the notice goes after Refresh in All, and does not appear over a list that a newer read loaded, both browsers |
| Review 1, 6 | `0ef512d` | yes | 10 unread before and after the letter, in the menu and in the dialog, both browsers |
| Review 3, 7 | `35f896b` | yes | 1 request and the dialog stays open, both browsers |
| Review 5, 1 | `f54eee2` | yes | 0 missed in every fast scroll case, both browsers. The case that reloads during scrolling missed 1 of 54 in WebKit, which is review 4 finding 2 |
| Review 5, 2 | `1e76438` | yes | 0 marked wrongly while the list reloads during scrolling, both browsers |
| Test constant | `b08b68f` | yes | `gate-optimistic-sources` passes |

## What was verified and how

"Live" means real keys, clicks and scrolling in a real browser, against the running app and a real Mongo. "Page test" means the real page in jsdom with a stubbed server. Live scripts ran once for each browser unless a row says otherwise.

| Check | Method | Result |
| --- | --- | --- |
| Unit suite, typecheck, lint | `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm exec eslint src/app/_frontend` | 145 files, 2012 tests, pass. No type errors. Lint was limited to the front-end folder and is clean |
| Each fix has a test that fails without it | the test file of each of the seven commits, run on the code of its parent | 1 or 2 tests fail each time, and only the ones the commit added or rewrote |
| Review 2, both findings | `recheck-live.mjs`, both browsers | 4 of 4 `ok` in each |
| Mark all read, its reload, Undo, the notice, arrows after a click, letters in a menu | `reader-live.mjs`, all cases in Chromium, 7 in WebKit | `ok`, except the three cases that show findings already known as open. Those ran in Chromium only |
| Enter held on "Try again" | `adversarial-live.mjs` with `"Enter held"`, both browsers | `ok` |
| River and fast scrolling | `fast-scroll-live.mjs` | 8 of 8 in Chromium, 6 of 6 in WebKit |
| River and a page that changes shape | `shape-live.mjs`, `reflow-live.mjs` | 38 of 38 and 5 of 5 in each browser. See the note on `shape-live.mjs` below |
| River and a list that reloads | `reload-paths-live.mjs`, `adversarial-live.mjs` with `"articles on screen"` | 8 of 8 in WebKit. 7 of 8 and then 8 of 8 in Chromium, see below. 0 marked without scrolling in both |
| Keys pressed right after an article closes | a scratch script: `j` and the right arrow 0 to 500 ms after Escape, from the list and from Recently read, with and without the new check, both browsers | the selection moved every time, the same with and without it |
| Keys pressed right after Add feed closes with Escape | same script | ignored for about the first 200 ms, the same with and without the new check |
| Which parts of the fixes a test guards | 8 parts taken out one at a time in a scratch copy, then `readerPage.test.tsx` | 5 make a test fail. The other 3 are under Test quality |
| Gates, one at a time | keyboard, mark-all, refresh-read, feeds-add, retirement, mode, grid, sheet, article, optimistic-mark, recently-read, swipe-feedback, pwa-touch, a11y, optimistic-feeds, scope-persist, density | all 17 pass. refresh-read failed its first run on a check about a toast and passed the second, which is known on `main` too |
| Merge with `origin/main` at `f74df59` | `git merge-tree` | no conflicts. The merged code was not tested |
| `origin/main` in a browser | not run | **NOT RUN**. What is said about `main` comes from its code and from the earlier reviews |
| Firefox, a real phone, a screen reader | not run | **NOT RUN** |

### Notes on the runs

- `shape-live.mjs` stopped at sign-in three times while another browser script ran beside it. Vite shows its error overlay on every open page when one page drops a request, and the overlay blocked the click. No case had failed before that. The complete runs are 38 of 38 in each browser.
- `reload-paths-live.mjs` stopped one Chromium case on its first run with "the page is not in triage", before it measured anything. The case passed when the whole script ran again.

### What was read for regressions

- **The reload.** Only `loadUnread` advances the read number, and it stores its promise in the same step, so "newest read" and "read that may change the list" cannot disagree. A caller's own failed read still reaches its notice. Two callers at once each start one read and each get a true answer. A newer read that fails leads to one more read, so an empty list is not called current.
- **The notice.** Its number is stored only after a real failure, and it is removed where fresh counts are stored. In one feed the counts are read only after the rows have loaded, so the notice cannot go while the rows are missing.
- **Focus and arrows.** The new check applies only when no article is open, so the open article keeps its keys. Focus leaves a closing article at once, so nothing is lost there.
- **River.** The place of an article and the scroll position now come from the same moment. During a change of shape the reported place is still used, and a test fails when that is taken out.

## Approach decisions

Unchanged from reviews 2, 4 and 5. This re-check adds none.

## Confirmed Issues

### 1. No test guards an article scrolled exactly to the edge when the page changes shape — LOW

- **Location:** `src/app/_frontend/reader.tsx:5551`
- **Attribution:** introduced, by `1e76438`. Outside the re-check: the code is right, and only its test is missing. `origin/main` does not have this line, so it does not have the gap.
- **Real-world trigger:** none today. It matters when someone changes this line later: River is on, an article has its bottom edge exactly on the top edge of the screen, and the window or the text size changes. LOW, because that article would only stay unread.

**Evidence**

```tsx
for (const [id, bottom] of before) if (!seen.has(id) && bottom <= list.scrollTop) seen.set(id, bottom)
```

**Failure mode**: `1e76438` changed `<` to `<=` here, so that the stricter check at `:5500` does not lose an article scrolled exactly to the edge. With `<` put back, all 69 tests in `readerPage.test.tsx` still pass, but the article is no longer marked in the grid or the list.

**Recommended fix**: add this test to "River and a list that moves by itself" in `src/app/_frontend/readerPage.test.tsx`, before `leaves the articles on screen unread when another column moves them up`:

```tsx
it.each(['grid', 'list'] as const)('marks an article scrolled exactly to the edge before the page changed shape, in the %s', async (layout) => {
  await mountRiver(layout, 'river')
  await scrollTo(CARD * 2)
  await reshape(() => {})
  await scrollTo(CARD * 2 + 10)
  expect(marked).toEqual(['item-0', 'item-1'])
})
```

**Remediation brief**

- **Design intent:** an article counts as on screen only when some of it shows. One that the person scrolled exactly to the edge shows nothing, but it was scrolled past, so a change of shape must not forget it.
- **Full surface:** `src/app/_frontend/readerPage.test.tsx:862`, the place for the test. No product code changes.
- **Must preserve:** the test `leaves an article unread that a reload put just above the screen while the list was scrolling`. It guards the other half of the same commit.
- **Do not touch:** the `<=` at `reader.tsx:5551` and the `>` at `:5500`.
- **Proof:** `pnpm exec vitest run src/app/_frontend/readerPage.test.tsx -t "exactly to the edge"`. Both cases pass on this code and both fail with `<` put back at `:5551`. Both were run.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Shortcuts lost while an article slides away: focus has already left it, and the keys work at once in both browsers.
- Shortcuts ignored for a moment after Add feed closes with Escape: focus is in its address field, where the keys were already ignored. After Cancel the new check should add the same short wait, which was not measured. It is the intended rule, because the dialog still covers the list.
- Enter ignored in the address field when the key repeats: a normal press still sends the address once.
- Two reloads at once, where the newer one fails, by reading only: its notice offers "Try again", and it goes when the older caller's next read brings the counts.
- An article that enters the screen and is moved above it by the page before the browser's report is delivered, with no size report first: it needs two events inside one frame, and an article seen earlier keeps its old place. Not reproduced, and not seen in any of the live River runs.

## Minor / nits

- `[role^="menu"]` in `ARROW_CONTROL_SELECTOR` no longer does anything, because the overlay check returns first.

## Test quality

These commits add 9 test cases, rewrite 1 and rename 1. Each commit's new tests fail on the code before it. No tautologies were found.

Three of the eight parts taken out left every test green:

- the `<=` in finding 1;
- the check for a row that has left the page (`reader.tsx:5511`). By reading, the place is measured again when the row returns, so little depends on it;
- the flag that saves a second read of the counts. Without it the result is the same, with one more request.

## Before merging

- **CI readiness:** unit suite, typecheck and front-end lint pass here at HEAD. The branch is 22 commits ahead of its remote, so the checks on the PR have not run on this code.
- **Commit hygiene:** commit this doc. This run left no other files.
