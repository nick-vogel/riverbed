# Pre-PR review: riverbed#132 Manage Feeds counts-only read and sidebar sync (adversarial re-check of review 2)

**Branch:** `riverbed-132-counts-only` vs `origin/main` (merge-base `bc6cbd3ae1c60095adbcec4b63eb3443419e7a49`, `Merge pull request #140 from nick-vogel/riverbed-133-outbox-hidden-tab`)
**Reviewed at:** HEAD `a76b4eeb7aebb976dc162a64751f2e8fe6b76abb` (`riverbed#132 pre-PR review 2: record how findings 1 to 3 were closed`), clean working tree (0 uncommitted files, 0 untracked files at review start); branch total 18 files, +1295 / -38
**Re-checked doc:** `docs/reviews/riverbed-132/pre-pr-review-2.md` (added at `849d5e5fcfc22c9885534b54f0d18203eb581f3e`, `riverbed#132 pre-PR review 2`)
**Scope (fix commits since `849d5e5fcfc22c9885534b54f0d18203eb581f3e`):** 1 fix commit matched by `git log --reverse --format='%H %s' 849d5e5fcfc22c9885534b54f0d18203eb581f3e..HEAD --grep "pre-PR review 2 finding"` (matches the Remediation closure table in `pre-pr-review-2.md`), 6 files (`scripts/gate-manage-feeds.mjs`, `src/app/_frontend/ManageFeedsPanel.tsx`, `src/app/_frontend/reader.tsx`, `src/app/_frontend/reader/sidebarTree.ts`, `src/app/_frontend/reader/sidebarTree.test.ts`, and deleted `src/app/_frontend/readerManageFeeds.test.tsx`), +12 / -278:

- `1c4c7ad524d7b48f670e15003c11e46b041ec209` (`riverbed#132 pre-PR review 2 findings 1 and 2: Manage Feeds no longer paints its edits into the sidebar`)

Two non-fix commits also landed after `849d5e5fcfc22c9885534b54f0d18203eb581f3e` and are outside the `--grep` list: `394be49ea7fafe6308bbf52c7bfd85ed6f7fe8ab` (`riverbed#132 Check that both remaining folder reads carry names alone`, 1 file `scripts/gate-manage-feeds.mjs`, +10 / -2, noted in the Remediation prose) and `a76b4eeb7aebb976dc162a64751f2e8fe6b76abb` (`riverbed#132 pre-PR review 2: record how findings 1 to 3 were closed`, `docs/reviews/riverbed-132/pre-pr-review-2.md` only).

**Reviewed against:** `docs/reviews/riverbed-132/pre-pr-review-2.md` (Findings 1 to 3, Remediation closure table, and Approach decisions recording Nick's decision to remove scoped sidebar painting rather than guard it), `CLAUDE.md`, and `~/.claude/docs/review/recheck.md`.
**Date:** 2026-12-31
**Reviewer:** Gemini 4 Neon (high), adversarial pass (re-check)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Fix-commit surface and closure table parity | `git log --reverse --format='%H %s' 849d5e5fcfc22c9885534b54f0d18203eb581f3e..HEAD --grep "pre-PR review 2 finding"` compared against `pre-pr-review-2.md` Remediation table | Match: exact 1 fix commit (`1c4c7ad`); `394be49` (extra folder-field assertions in `scripts/gate-manage-feeds.mjs`) and `a76b4ee` (`pre-pr-review-2.md` only) are outside the `--grep` list |
| Exact base parity of reverted files | `git diff bc6cbd3ae1c60095adbcec4b63eb3443419e7a49 -- src/app/_frontend/reader.tsx src/app/_frontend/reader/sidebarTree.ts src/app/_frontend/reader/sidebarTree.test.ts` and `git diff bc6cbd3ae1c60095adbcec4b63eb3443419e7a49 -- src/app/_frontend/ManageFeedsPanel.tsx` plus `git grep` for `FeedEdit`, `showFeedEdit`, `withoutFeed`, `readerManageFeeds` | Pass: `reader.tsx`, `sidebarTree.ts`, and `sidebarTree.test.ts` have 0-byte diff vs `origin/main`; `ManageFeedsPanel.tsx` differs from `origin/main` only in narrowed query URLs and field types (zero diff in `reload`, `rename`, `move`, `doRefresh`, `unsubscribe`, or `onChanged`); 0 lingering symbols outside `docs/reviews/` |
| Preserved repros (Findings 1, 2, 3) on HEAD | `pnpm exec vitest run --config docs/reviews/riverbed-132/repro/review-2.vitest.config.ts --root .` | Verified expected main-parity red (3 files, 4 tests): Finding 1 move failed waiting for `Unsorted` (never painted on scoped view, never reverted to `Tech`); Finding 1 rename failed with `['Alpha', 'Beta']` (never painted `Second`, never reverted to `First`); Finding 2 received `{ News: ['Alpha', 'Beta'], Projects: [], Tech: ['Gamma'] }` (`Projects` was not reverted to `Work`); Finding 3 received `'f3'` instead of `'all'` (no `setSelectedFeed(null)` + redundant `?feed=f3` double-read pair) |
| Regression check: unscoped All view and `onChanged` contract | Executed 5 jsdom cases against HEAD `ReaderPage` (`/reader`, unscoped All) and `ManageFeedsPanel` (out-of-order move responses, out-of-order rename responses, move into empty folder renamed `Work` to `Projects` in sidebar, unsubscribe feed removal and `totalUnread` decrement, and `onChanged` receiving `undefined` on move and `leftFeedId` on unsubscribe after `refresh()`) | Held (5/5 passed; scratch test and config deleted after run) |
| Targeted unit suites touching changed files | `pnpm exec vitest run src/app/_frontend/ManageFeedsPanel.test.tsx src/app/_frontend/reader/sidebarTree.test.ts src/app/_frontend/readerServerAdapter.test.ts src/app/app-reader.unread.test.ts src/lib/unreadSummary.test.ts src/lib/unreadSummaryAggregation.test.ts src/app/_frontend/readerPage.test.tsx` | Pass (7 files, 200/200 tests passed) |
| Full unit and DOM test suite | `pnpm exec vitest run --reporter=dot` | Pass (184 files, 2,610/2,610 tests passed; matches prior 185 files / 2,621 tests minus deleted `readerManageFeeds.test.tsx` (10) and `withoutFeed` (1)) |
| Typecheck and typed lint | `pnpm typecheck` and `pnpm lint` | Pass (both exit 0, 0 errors) |
| Static source gates and `void` / `eslint-disable` scan | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs`, `node scripts/gate-optimistic-sources.mjs`, `node --check scripts/gate-manage-feeds.mjs`, and diff scan of `849d5e5..HEAD` | Pass (all 4 static gates exit 0; `gate-manage-feeds.mjs` syntax valid; 0 expression-position `void` or `eslint-disable` added) |
| Non-fix commit `394be49` (`scripts/gate-manage-feeds.mjs` folder-field assertions) | Code trace of `ReaderSidebar.tsx:689` -> `reader.tsx:2367-2382` (`createFolderAndMove` -> `loadFolders()` -> `fetchAllFolders()`) and `gate-manage-feeds.mjs:224-231,341-342` | Cleared (`confirm-new-folder` triggers `GET /api/folders` with `select[name]=true`; on `/feeds`, `subA` carries a populated `{ id, name }` folder while ungrouped subs carry `null`, so `fieldsOf` yields `'id,name'` when both field lists are intact and fails if either is removed) |
| Live Playwright and MongoDB gate (`scripts/gate-manage-feeds.mjs`) | Requires running dev server and MongoDB | Not run (live infrastructure is not started in this re-check pass) |

**Overall:** All three findings from `pre-pr-review-2.md` (Findings 1 and 2 MEDIUM, Finding 3 LOW) are closed by `1c4c7ad`, which implements Nick's recorded decision to remove the branch's scoped-sidebar-painting code and restore `reader.tsx`, `sidebarTree.ts`, and `ManageFeedsPanel`'s `onChanged` contract to `origin/main`. None of the three introduced defects remains reachable, no regressions were found on the unscoped All view, standalone `/feeds`, or any unit suite, and typecheck, lint, all 4 static source gates, and all 2,610 unit tests pass.

## Prior-review closure

- **Fully fixed / closed (3 of 3):**
  - **Finding 1 (MEDIUM, out-of-order `move` and `rename` PATCH responses reverting the sidebar on a scoped view):** Closed by `1c4c7ad524d7b48f670e15003c11e46b041ec209`. Removing `FeedEdit` and `showFeedEdit` restores `src/app/_frontend/reader.tsx` and `src/app/_frontend/ManageFeedsPanel.tsx`'s `reload`/`move`/`rename`/`onChanged` paths to `origin/main`. On a scoped view, late PATCH 1 responses no longer revert the sidebar; on an unscoped All view, `onChanged()` triggers `fireLoadUnread()` from the server and keeps the final server state (`Unsorted` / `Second`, proved by execution).
  - **Finding 2 (MEDIUM, moving a feed into an empty folder renamed in the sidebar reverting that folder's name):** Closed by `1c4c7ad524d7b48f670e15003c11e46b041ec209`. Running `stale-empty-folder-name.repro.test.tsx` on HEAD yields `{ News: ['Alpha', 'Beta'], Projects: [], Tech: ['Gamma'] }`: the renamed empty folder stays `Projects` and is never reverted to `Work` (the repro stays red only because it asserts scoped sidebar painting of `Alpha` into `Projects`, which `origin/main` also does not do). On an unscoped All view, moving `Alpha` into the renamed empty folder yields `{ News: ['Beta'], Projects: ['Alpha'], Tech: ['Gamma'] }`.
  - **Finding 3 (LOW, unsubscribing the selected feed firing a redundant `/app-reader/unread?feed=<deleted>` read before All):** Closed as a consequence of `1c4c7ad524d7b48f670e15003c11e46b041ec209`. Removing `showFeedEdit` removes the `setSelectedFeed(null)` call that triggered the redundant `?feed=<deleted>` plus `all` double-read pair; `reader.tsx` now has a 0-byte diff against `origin/main`.
- **Partially fixed:** 0.
- **Untouched:** 0.

## Confirmed Issues

No confirmed issues.

## Reviewed and Dismissed

- held: Finding 1 (`1c4c7ad`, `src/app/_frontend/ManageFeedsPanel.tsx` and `src/app/_frontend/reader.tsx`) — preserved repro confirms scoped views never revert to `Tech` or `First` and match `origin/main` (`reader.tsx` diff is 0 bytes); unscoped All scratch execution confirms out-of-order move and rename responses settle on `Unsorted` and `Second`.
- held: Finding 2 (`1c4c7ad`, `src/app/_frontend/reader.tsx`) — preserved repro on HEAD confirms `Projects` stays `Projects` and is never reverted to `Work`; unscoped All scratch execution confirms moving `Alpha` into the renamed empty folder yields `{ News: ['Beta'], Projects: ['Alpha'], Tech: ['Gamma'] }`.
- held: Finding 3 (`1c4c7ad`, `src/app/_frontend/reader.tsx`) — removing `showFeedEdit` eliminates the branch-introduced `setSelectedFeed(null)` + immediate `fireLoadUnread()` double-read pair (`reader.tsx` diff against `origin/main` is 0 bytes).
- held: `1c4c7ad` regression surface (`ManageFeedsPanel.tsx`, `reader.tsx`, `sidebarTree.ts`, `feeds.tsx`) — `ManageFeedsPanel` callers (`reader.tsx:5329`, `feeds.tsx:9`) match the restored `(leftFeedId?: string) => void` contract, unscoped All move/rename/unsubscribe and `onChanged` argument checks passed 5/5, `ManageFeedsPanel.test.tsx` (34 tests) and full unit suite (184 files, 2,610 tests) passed with 0 failures, and `pnpm typecheck` and `pnpm lint` exited 0.
- cleared: `394be49` (`scripts/gate-manage-feeds.mjs:224-231,341-342`) — outside the `--grep "pre-PR review 2 finding"` fix list; syntax validated with `node --check` and call path verified (`confirm-new-folder` invokes `createFolderAndMove` -> `loadFolders()` -> `GET /api/folders` with `select[name]=true`; `/feeds` `subDocs` includes populated `subA.folder` and ungrouped `null` folders).
- not run: live browser gate `scripts/gate-manage-feeds.mjs` — requires a running dev server and MongoDB, which are not started in this re-check pass.

## Verdict

**No proven break.** All 3 findings from `pre-pr-review-2.md` (2 MEDIUM, 1 LOW) are closed with **0 unclosed findings** and **0 regressions** (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW). Run `scripts/gate-manage-feeds.mjs` in the lane before merging to confirm the updated gate assertions (`394be49`) against a live server and MongoDB.
