# Pre-PR review: riverbed#132 Manage Feeds and a folder rename load the whole list to update a few numbers

**Branch:** `riverbed-132-counts-only` vs `origin/main` (merge-base `bc6cbd3ae1c60095adbcec4b63eb3443419e7a49`, `Merge pull request #140 from nick-vogel/riverbed-133-outbox-hidden-tab`)
**Reviewed at:** HEAD `f65cb3f089d6a7fca54c33a090888b7be0cabf51` (`riverbed#132 The counts-only read uses the history read that is already running`) + 0 files with uncommitted changes + 1 untracked file (`docs/reviews/riverbed-132/pr-text.md`), 14 tracked files changed, +542 / −49
**Reviewed against:** issue `nick-vogel/riverbed#132` (including Nick's scope comment of 2026-12-31 keeping folder rename on the full list read), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and global review rules (`tests-can-go-red`, `tests-state-a-rule`, `comments-must-be-load-bearing`, `whole-surface-of-a-change`, `test-every-fallback-path`, `leave-the-code-better`, `nearest-in-repo-precedent`, `card-is-one-link`, `measured-claims`). No prior `pre-pr-review-*.md` docs exist for `#132` (`--fresh` run).
**Date:** 2026-12-31
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0) |
| Typed lint & `void` / `eslint-disable` / em-dash policy | `pnpm lint` (`eslint .`) + filtered diff scan (`git diff "$BASE" -- 'src/**' 'scripts/**' \| grep -E '^\+' \| grep -vE '^\+\+\+'`) | Pass (exit 0; 0 new `void`, 0 `eslint-disable`, 0 em-dashes in added `src/`/`scripts/` lines) |
| Unit tests (full suite) | `pnpm test` (`vitest run`) | Pass (185 files, 2,621 tests, exit 0; includes `app-reader.unread.test.ts`, `ManageFeedsPanel.test.tsx`, `sidebarTree.test.ts`, `readerManageFeeds.test.tsx`, `unreadSummary.test.ts`, `unreadSummaryAggregation.test.ts`) |
| Static source & suite-wiring gates | `node scripts/gate-module-boundary.mjs`, `gate-capture-consumers.mjs`, `gate-optimistic-sources.mjs`, `gate-emdash-oracle.mjs`; `pnpm exec vitest run scripts/lib/gate-suites.test.mjs scripts/lib/eslint-config.test.mjs` | Pass (all 4 gates exit 0; 103/103 tests pass) |
| Differential harness on `src/lib/unreadSummary.ts` (Phase 5 step 6) | Extracted `$BASE:src/lib/unreadSummary.ts` into `mktemp -d` and ran HEAD vs `$BASE` across 11 non-`countsOnly` cases (unscoped river, scoped feed, scoped folder, `__ungrouped__`, `listScope` feed/folder, empty subscriptions, floored + undated items, failing + rate-limited feeds, summary cut; both Mongo and non-Mongo fallback) plus 3 `countsOnly` equivalence/scope-ignoring cases | Pass (14/14: every non-`countsOnly` cell deeply equal with identical `standIn.ran()` query counts; `countsOnly` matches `{ ok, folders, totalUnread }` on both Mongo and non-Mongo and ignores `scope`) |
| Payload `select`/`populate` & upload URL source audit | Inspected `node_modules/payload/dist/collections/endpoints/find.js`, `dataloader.js`, `operations/find.js`, `utilities/sanitizePopulateParam.js`, `uploads/getBaseFields.js`, `utilities/appendUploadSelectFields.js`, and `@payloadcms/plugin-cloud-storage/dist/{plugin,hooks/afterRead,utilities/getStorageLocationSelect}.js` against `src/payload.config.ts` and `src/collections/{Subscriptions,Feeds,Folders,Domains}.ts` | Pass: REST `populate[domains][url]=true` parses to boolean `true`, `s3Storage` augments `select` with `['filename', 'prefix', '_objectKey', '_stored']` via `getStorageLocationSelect` in production, local dev gets `filename` from `SUBS_READ`, and `docs/payload-v4-feedback.md` item 27 matches Payload source |
| Phase 4.5 test quality & base-red audit | Read all 14 new tests across 4 files for tautology shapes and removal tests; executed `app-reader.unread.test.ts`'s 2 assertions against `$BASE`'s `app-reader.unread.ts` + `unreadSummary.ts` in `mktemp -d` | Pass: 0 tautology shapes, 0 removal tests; both `app-reader.unread.test.ts` cases proved red at `$BASE`. Full base-checkout test run for UI tests not run because `git worktree add` stays out of non-Claude runs (verified by reading: `ManageFeedsPanel.test.tsx`, `sidebarTree.test.ts`, and `readerManageFeeds.test.tsx` all assert new behaviours absent at `$BASE`) |
| Finding 1 preserved repro | `pnpm exec vitest run --config docs/reviews/riverbed-132/repro/review-1.vitest.config.mjs --root .` | Confirmed RED (exits 1: expected `{ News: ['Beta'], Tech: ['Gamma'], Unsorted: ['Alpha'] }`, received `{ News: ['Beta'], Tech: ['Alpha', 'Gamma'] }`) |
| Live-server Playwright gates (`gate-manage-feeds`, `gate-favicons`, `gate-reader-unread`, `gate-feed-health`, `gate-reddit-manage-state`, `gate-folders`, `gate-folder-kebab`, `gate-optimistic-feeds`, `gate-fetch-status`) | Checked preconditions (`requireLane({ server: true })`) | Not run locally: require live dev server, MongoDB, and Mailpit, which Phase 3 does not start. All modified gate scripts were inspected line-by-line for fixture cleanup, assertion specificity, and interaction with surrounding legs |

**Overall:** The branch delivers the scoped requirements of `nick-vogel/riverbed#132` (as amended by Nick's 2026-12-31 comment keeping folder rename on the full list read): `/app-reader/unread?counts=only` returns `{ ok, folders, totalUnread }` while skipping the list and cursor queries and reusing the in-flight read-history lookup, Manage Feeds switches to `?counts=only` and narrows its `/api/subscriptions` and `/api/folders` reads to the fields it uses (including `filename` for local Payload upload URLs), `fetchAllFolders` narrows `/api/folders` to `id` and `name`, and embedded Manage Feeds edits update the sidebar immediately when a feed or folder is selected without dismissing stale-list notices. Zero CRITICAL, HIGH, or MEDIUM defects were found; one LOW race condition was proved where out-of-order `PATCH` responses on overlapping moves of the same feed leave the sidebar showing the stale folder while Manage Feeds shows the server's final folder. Ready to open a PR with follow-ups.

## Confirmed Issues

### 1. Out-of-order move responses in Manage Feeds overwrite the sidebar with the stale folder when a feed or folder is selected — LOW

- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:147-155`
- **Attribution:** Introduced in `e0b591294fab207d3f8e003f34a1ce0abb86465e` (`riverbed#132 Manage Feeds reads counts and its own fields alone, and the sidebar shows its edits with a feed or folder selected`). At `$BASE` (`bc6cbd3ae1c60095adbcec4b63eb3443419e7a49`), `move` passed no `FeedEdit` to `reload()` (`ManageFeedsPanel.tsx:131`).
- **Real-world trigger:** A user has a single feed or folder selected, opens Manage Feeds in the reader, changes one feed's folder selector twice before the first `PATCH /api/subscriptions/:id` returns, and the first PATCH's HTTP response arrives after the second's. Rated LOW because it requires overlapping moves of the same feed with reordered responses, causes no server data loss, and resolves on switching back to All or reloading.

**Evidence** — `src/app/_frontend/ManageFeedsPanel.tsx:147-155`
```tsx
  const latestMove = useRef(new Map<string, number>())
  const move = async (subId: string, folderId: string | null) => {
    clearMessages()
    const nth = (latestMove.current.get(subId) ?? 0) + 1
    latestMove.current.set(subId, nth)
    const ok = await moveSubscriptionFolder(subId, folderId).catch(() => false)
    if (!ok && latestMove.current.get(subId) === nth) setError('Move did not save. Try again.')
    if (ok) await reload({ subscriptionId: subId, folder: folders.find((f) => f.id === folderId) ?? null })
  }
```

**Failure mode** — With feed `f3` selected and `f1` ("Alpha") in folder `News`, moving `f1` to `Tech` (`nth = 1`) and immediately to Top level (`null`, `nth = 2`) sends two concurrent `PATCH /api/subscriptions/s1` calls. When the server commits move 1 then move 2 (final server state: `folder: null`), if move 2's response arrives before move 1's response, move 2 paints `Alpha` under `Unsorted` and `refresh()` shows Top level in Manage Feeds, and then move 1's late response unconditionally calls `reload({ subscriptionId: 's1', folder: { id: 'tech', name: 'Tech' } })`. `onChanged` calls `showFeedEdit`, moving `Alpha` back into `Tech` in the sidebar, while `fireLoadUnread()` reloads `/app-reader/unread?feed=f3` (which returns no sidebar) and move 1's `refresh()` still shows Top level in Manage Feeds. Proved by `docs/reviews/riverbed-132/repro/out-of-order-move.repro.test.tsx`: Manage Feeds' selector stays `""` (Top level) and the server holds `folder: null`, while the sidebar renders `{ News: ['Beta'], Tech: ['Alpha', 'Gamma'] }` instead of `{ News: ['Beta'], Tech: ['Gamma'], Unsorted: ['Alpha'] }`.

**Recommended fix**
```diff
--- a/src/app/_frontend/ManageFeedsPanel.tsx
+++ b/src/app/_frontend/ManageFeedsPanel.tsx
@@ -151,7 +151,12 @@ export function ManageFeedsPanel({ embedded = false, onChanged }: { embedded?: b
     latestMove.current.set(subId, nth)
     const ok = await moveSubscriptionFolder(subId, folderId).catch(() => false)
     if (!ok && latestMove.current.get(subId) === nth) setError('Move did not save. Try again.')
-    if (ok) await reload({ subscriptionId: subId, folder: folders.find((f) => f.id === folderId) ?? null })
+    if (ok) {
+      const edit =
+        latestMove.current.get(subId) === nth
+          ? { subscriptionId: subId, folder: folders.find((f) => f.id === folderId) ?? null }
+          : undefined
+      await reload(edit)
+    }
   }
```

**Remediation brief**
- **Design intent:** `ManageFeedsPanel` tracks per-subscription move sequence numbers in `latestMove` so a superseded move's late completion cannot overwrite UI state owned by a newer move. When an older move returns `ok` after a newer move for the same subscription has already started, omitting the `FeedEdit` prevents `showFeedEdit` from repainting the sidebar with the stale folder while still letting `reload(undefined)` trigger `onChanged()` (`fireLoadUnread` + `loadFolders`) and `refresh()` to sync with the server. Note that if the server itself commits the two concurrent PATCHes in reverse arrival order (move 1 wins on the server after move 2), `refresh()` shows move 1 in Manage Feeds while the sidebar keeps move 2 until the next All read; avoiding that case too would require serializing moves per subscription rather than only guarding `latestMove`.
- **Full surface:** `src/app/_frontend/ManageFeedsPanel.tsx:147-155` (`move`), plus a regression test in `src/app/_frontend/readerManageFeeds.test.tsx`.
- **Must preserve:** Every existing test in `src/app/_frontend/ManageFeedsPanel.test.tsx` (especially `two actions that overlap` for `latestMove` error suppression and cross-feed error preservation) and `src/app/_frontend/readerManageFeeds.test.tsx` (including single moves with feed/folder selected, empty `Unsorted` cleanup, and late `/api/subscriptions` panel reads). `reload()` must still run `onChanged()` and `refresh()` on every `ok` move even when `edit` is `undefined`.
- **Do not touch:** `ManageFeedsPanel.tsx:119-124` (`reload` calling `onChanged` before `await refresh()`, covered by `readerManageFeeds.test.tsx:165`), `ManageFeedsPanel.tsx:135-145` (`rename`), and `ManageFeedsPanel.tsx:182-193` (`unsubscribe` guarded by `leaving`).
- **Proof:**
  - Red before fix, green after fix: `pnpm exec vitest run --config docs/reviews/riverbed-132/repro/review-1.vitest.config.mjs --root .`
  - Suites: `pnpm exec vitest run src/app/_frontend/ManageFeedsPanel.test.tsx src/app/_frontend/readerManageFeeds.test.tsx`

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Folder rename in `src/app/_frontend/reader.tsx:2291` still calling `loadUnreadQuietly()` instead of `?counts=only` — explicitly scoped out on issue `nick-vogel/riverbed#132` by Nick's 2026-12-31 comment ("The folder rename keeps its list read... That is the problem that stopped #141, and it could not be made safe in a few lines. A rename is rare, so the full read stays.").
- `ManageFeedsPanel.tsx:36` requesting only `populate[domains][url]=true&populate[domains][filename]=true` without `prefix` under production R2 (`s3Storage`) — verified in Payload source (`parseParams` -> `sanitizePopulateParam` converts `'true'` to boolean `true`, `dataloader.js` calls `payload.find`, `find.js` runs `resolveSelect`, and when `s3Storage` is enabled `plugin-cloud-storage` registers `getStorageLocationSelect` which automatically adds `['filename', 'prefix', '_objectKey', '_stored']` whenever `select.url === true`).
- `ManageFeedsPanel.tsx:26-37` (`SUB_FIELDS`, `FEED_FIELDS`, `FOLDERS_READ`) and `readerServerAdapter.ts:330` (`fetchAllFolders`) missing any field read by UI, helpers, hooks, or access control — verified against `ManageFeedsPanel.tsx`, `feedHealth.ts` (`isFeedFailing`), `feedScheduleCopy.ts` (`throttledNoticeFor`), `redditHostClass.ts`, `reader.tsx` (`loadFolders`), `Subscriptions.ts`, `Feeds.ts`, `Folders.ts`, `Domains.ts`, `roles.ts` (`ownerScopedAccess`), and `subscribed.ts` (`canReadFeed`).
- `src/lib/unreadSummary.ts:597-601` (`countsOnly` early return) leaking into non-`countsOnly` callers or issuing duplicate `item-states` reads — verified by commit `f65cb3f` (`await (history ?? readActedItemIds(...))`), `app-reader.unread.test.ts`, and the 14-case differential harness against `$BASE`.
- `src/lib/unreadSummary.ts:509` + `598` starting `history` before checking `feedIds.length === 0` — pre-existing behaviour shared with the non-`countsOnly` empty-subscriptions branch (`unreadSummary.ts:603`) and guarded by `history?.catch(() => {})` (`unreadSummary.ts:511`).
- Stale-list notice preservation ("A counts-only read does not remove a notice that the list could not reload") — `ManageFeedsPanel.tsx:89` is the sole caller of `/app-reader/unread?counts=only` and never touches `reader.tsx`'s `dismissStaleListNotices()`.
- `scripts/gate-manage-feeds.mjs:415-417` adding `feedE` / `subE` / 3 items in the new `scoped-edit` leg without leaking fixtures — `makeFeed('scoped-edit')` creates `canonicalUrl: gate-manage-feeds-${stamp}-scoped-edit.invalid/f`, which matches `cleanupRun`'s `new RegExp(\`gate-manage-feeds-${stamp}\`)` at line 66.
- `scripts/gate-favicons.mjs:244-247` navigating `page` to `/feeds` before step `(e)` — step `(e)` uses `api()`, `ctx.request.post()`, and `fetchBytes()`/`fetchImageBytes()` and does not depend on `page`'s current route.
- `docs/payload-v4-feedback.md` item 27 source claims — verified `node_modules/payload/dist/uploads/getBaseFields.js:128-135` computes `url` from `data?.filename || originalDoc?.filename` and `appendUploadSelectFields.js` is only re-exported in `exports/shared.js` with no caller on the read path.

## Minor / nits

- `src/app/_frontend/reader.tsx:2440` + `5358-5362` — when unsubscribing the currently selected feed from embedded Manage Feeds, `showFeedEdit` calls `setSelectedFeed(null)` (which updates `selectedFeedRef.current` on the next render) and `onChanged` immediately calls `fireLoadUnread()`, sending one superseded `GET /app-reader/unread?feed=<leftFeedId>` right before the `[selectedFeed, selectedFolder]` effect sends `GET /app-reader/unread` (All). Mirrors pre-existing sidebar `unsubscribe` at `reader.tsx:2420`; safe because `loadSeqRef` discards the stale response.
- `src/app/_frontend/readerManageFeeds.test.tsx:141` — test `'a move, with its unread articles'` asserts `sidebar()` (total `all` count and folder feed lists) rather than individual folder unread badges (`News: 5`, `Tech: 10`), though `sidebarTree.test.ts` asserts `withFeedMoved`'s `folderUnread` arithmetic and a jsdom probe confirmed the rendered DOM badges update to `News5` and `Tech10`.
- `src/app/_frontend/ManageFeedsPanel.tsx:34` — `only('populate[folders]', ['name'])` still populates each subscription's `folder` relationship even though `ManageFeedsPanel` reads only `s.folder.id` (`folderIdOf`, line 52) and looks up folder names from `FOLDERS_READ`.
- `src/app/_frontend/reader.tsx:5353-5355` — pre-existing comment above `<ManageFeedsPanel>` says "reload the unread tree + folders so renames/moves/unsubscribes reflect in the sidebar immediately", whereas under a feed/folder scope `showFeedEdit` paints the sidebar while `fireLoadUnread()` reloads only the scoped list.
- `docs/reviews/riverbed-132/pr-text.md` (untracked draft) — references "item 26 in `docs/payload-v4-feedback.md`" (renumbered to item 27 in `523212e`), cites base commit `30346d6` (branch now merges `bc6cbd3`), and says "The gates ran before the last commit, which only moves a type" (predates `523212e` and `f65cb3f`). Update before using as the PR body.

## Test quality

- **Tests added:** 14 (`src/app/app-reader.unread.test.ts`: 2; `src/app/_frontend/ManageFeedsPanel.test.tsx`: 1; `src/app/_frontend/reader/sidebarTree.test.ts`: 1; `src/app/_frontend/readerManageFeeds.test.tsx`: 10).
- **Green against `$BASE` (assert nothing new):** 0. Both tests in `src/app/app-reader.unread.test.ts` were executed directly against `$BASE`'s route and `unreadSummary.ts` in `mktemp -d` and failed red on keys and query counts; the 12 UI/helper tests were verified by reading against `$BASE` (full base-checkout execution not run because `git worktree add` stays out of non-Claude runs).
- **Tautology shapes / removal tests found:** 0. All stand-in tests (`app-reader.unread.test.ts`, `readerManageFeeds.test.tsx`, `ManageFeedsPanel.test.tsx`) include `WHAT THIS CANNOT OBSERVE.` statements naming their matching Mongo/browser gates (`no-test-database`).

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm test` (185 files, 2,621 tests), and all 4 static source gates pass on HEAD `f65cb3f`. Live-server gates (`gate-manage-feeds`, `gate-favicons`, `gate-reader-unread`, `gate-feed-health`, `gate-reddit-manage-state`, `gate-folders`, `gate-folder-kebab`, `gate-optimistic-feeds`, `gate-fetch-status`) were not re-run in this headless review; note that `523212e` (merge `main`) and `f65cb3f` (`history ?? readActedItemIds`) landed after the gate run recorded in `pr-text.md`, so re-running at least `gate-reader-unread` (or CI `gate:request` + `gate-manage-feeds`) against HEAD is good hygiene.
- **Commit hygiene:** Do not commit the untracked draft `docs/reviews/riverbed-132/pr-text.md`. Commit `docs/reviews/riverbed-132/pre-pr-review-1.md` and `docs/reviews/riverbed-132/repro/` only if keeping the review trail on the branch (`riverbed#132 pre-PR review 1`).
- **Likely reviewer asks:** Refresh `docs/reviews/riverbed-132/pr-text.md` (item 27, updated HEAD/base SHAs, and re-run note after `f65cb3f`) before pasting it as the PR description; confirm whether Finding 1 (LOW) should be fixed in-branch or tracked as a follow-up.

## Verdict

**Ready to open a PR with follow-ups.** Zero blocking findings (0 CRITICAL, 0 HIGH, 0 MEDIUM, 1 LOW). Finding 1 (LOW) can be fixed via `/pr-review-remediate docs/reviews/riverbed-132/pre-pr-review-1.md` or filed as a follow-up ticket; no finding blocks opening the PR.
