# Pre-PR review: riverbed#23 Remove unused server code and its tests

**Branch:** `riverbed-23-dead-server-code` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`)
**Reviewed at:** HEAD `45e00e61b11ce65719c8af2e6e7a860ae7dc3f8e` (`riverbed#23 Remove an admin table override that changes nothing`) + 0 files with uncommitted changes, 103 files total (27 commits), +700 / −1949
**Reviewed against:** `nick-vogel/riverbed#23` ("Remove unused server code and its tests"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rules (`~/.claude/rules/`, `~/.claude/docs/review/rules/`). No spec or plan docs for `#23` under `docs/specs/` or `docs/plans/`.
**Date:** 2026-12-27
**Reviewer:** Gemini through Antigravity (Gemini Neon (High)) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass (exit 0) |
| Typed lint + `void` policy | `pnpm lint` + diff scan of added lines under `src/` and `scripts/` for `void` / `eslint-disable` | Pass (exit 0; 0 new expression-position `void` calls, 0 new `eslint-disable` directives) |
| Unit tests | `pnpm exec vitest run` | Pass (118 test files, 1727 tests passed, including `collection-taxonomy.test.mjs`) |
| Production build | `pnpm build` | Pass (exit 0) |
| Compiled CSS audit | Inspected `.output/public/assets/globals-q7oRIUkE.css` after `pnpm build` | Pass (`--breakpoint-md: 48rem`, `--breakpoint-2xl: 86rem`, and `@media(min-width:40rem|48rem|64rem)` variants all compiled) |
| Capture consumers gate | `node scripts/gate-capture-consumers.mjs` | Pass (exit 0) |
| Demo fixture gate | `node scripts/gate-demo-fixture.mjs` | Pass (exit 0; includes `demoData.test.ts` 3/3) |
| Reader module boundary | `node scripts/gate-module-boundary.mjs` | Pass (exit 0; `reader.tsx` and `demo.tsx` both reach 22/22 manifest modules) |
| Em-dash oracle | `node scripts/gate-emdash-oracle.mjs` | Pass (exit 0; 10/10 legs, 116 added string literals checked, 0 em-dashes) |
| Templates gate | `node scripts/gate-templates.mjs` | Pass (exit 0) |
| Video palette & shared fixture gates | `node scripts/gate-video-palette.mjs` and `node scripts/gate-video-shared-fixture.mjs` | Pass (exit 0 on both) |
| Optimistic mutation sources gate | `node scripts/gate-optimistic-sources.mjs` | **FAIL (exit 1)** — AC 21 derived 22 transports instead of 24; `renameSubscription` and `moveSubscriptionFolder` vanished (Finding 1) |
| Pure core differential harness (Phase 5) | Temporary Vitest harness comparing `git show 4ca487d:<path>` vs HEAD across `decodeEntities`, `pollJitterMinutes`, `canonicalizeFeedUrl`, `faviconContentType`, `newestItems`/`seedFloorFrom`, `truncateRendered`, `clampExtractedHtml`, `pageMeta`/`resolveOgImage`, and `scopeFeedIds` | Pass (8/8 suites byte-identical across matrix; scratch deleted after run) |
| Base-checkout test oracle (Phase 4.5) | Not run | Non-Claude review path keeps `git worktree add` out of the run; all 29 modified/deleted test files were audited manually for removal tests and tautology shapes |
| Live server / DB gates (`scripts/access-matrix.mjs`, `scripts/check-indexes.mjs`, `pnpm gate:reader`, `pnpm gate:demo`) | Not run | Require live dev server, MongoDB, and Mailpit infrastructure (not started during review). Note: Issue `#23` Done-when requires the access matrix to pass |

**Overall:** The 27-commit cleanup is disciplined and well-factored: typecheck, typed lint, all 118 unit test files (1727 tests), production build, compiled Tailwind output, and a differential byte-identity check across the refactored pure helpers all pass cleanly. One MEDIUM regression was caught by execution: folding `renameSubscription` and `moveSubscriptionFolder` through a local `patchSubscription` helper broke `scripts/gate-optimistic-sources.mjs` (exit 1) and silently removed both transports from AC 21's bypass list. Fix Finding 1 and run the live access matrix (`scripts/access-matrix.mjs`) before opening the PR; Findings 2 and 3 are LOW.

## Approach decisions
- **Transport derivation in `scripts/gate-optimistic-sources.mjs`:** Follow the gate's own contract ("if one VANISHED, fix the DERIVATION, never the count") by teaching AC 21's AST walker to trace module-local helper calls to `fetch` (such as `patchSubscription`) rather than reverting the deduplication in `src/lib/feedManageActions.ts` or lowering `EXPECTED_TRANSPORTS`.
- **Race-safe creates in `src/lib/`:** Route unique-key create-catch-refind flows through `createOrRecoverFromRace` (`src/lib/createOrRecoverFromRace.ts`), matching `ensurePayloadUser` in `src/lib/auth.ts:56-69`.

## Confirmed Issues

### 1. Refactoring `renameSubscription` and `moveSubscriptionFolder` through `patchSubscription` breaks `gate-optimistic-sources.mjs` and drops both transports from AC 21 bypass checks — MEDIUM
- **Location:** `scripts/gate-optimistic-sources.mjs:369-410` (triggered by `src/lib/feedManageActions.ts:24-40`)
- **Attribution:** Introduced (`git log --oneline --reverse -S 'patchSubscription' 4ca487d..HEAD` → `5688aa2 riverbed#23 Fold the repeated fetch, subscription patch and OPML decode code`; `git show 4ca487d:src/lib/feedManageActions.ts` lines 24-41 declared both as `export async function` calling `fetch(...)` directly).
- **Real-world trigger:** Running `node scripts/gate-optimistic-sources.mjs` directly or as part of `pnpm gate:reader` exits 1 immediately. In addition, AC 21 Check 3 exists specifically to forbid unwrapped calls to `renameSubscription` and `moveSubscriptionFolder` in `src/app/_frontend/reader.tsx` (`scripts/gate-optimistic-sources.mjs:354-357`); dropping both names from `BYPASS_NAMES` blinds Check 3 to the exact bypass it guards.
**Evidence** — `src/lib/feedManageActions.ts:24-40`:
```ts
const patchSubscription = async (subscriptionId: string, body: Record<string, string | null>): Promise<boolean> => {
  const res = await fetch(subscriptionRoute(subscriptionId), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  })
  return res.ok
}

export const renameSubscription = (subscriptionId: string, title: string): Promise<boolean> =>
  patchSubscription(subscriptionId, { title: title.trim() || null })

export const moveSubscriptionFolder = (subscriptionId: string, folderId: string | null): Promise<boolean> =>
  patchSubscription(subscriptionId, { folder: folderId })
```
**Failure mode** — `collectExports` in `scripts/gate-optimistic-sources.mjs:391-409` requires every derived transport to carry the `async` modifier AND contain a direct `fetch(...)` call inside its own AST body (`issuesRequest`). Neither `renameSubscription` nor `moveSubscriptionFolder` is `async` and neither calls `fetch` directly (both delegate to module-local `patchSubscription`), so both drop out of `BYPASS_NAMES`. Proved by execution (`node scripts/gate-optimistic-sources.mjs`, exit 1):
```text
FAIL: AC 21: derived 22 transport(s) from src/app/_frontend/readerServerAdapter.ts + src/lib/feedManageActions.ts, expected 24 (sendMark, sendSave, sendUserPref, sendFolderRename, fetchUnread, fetchRecentlyRead, fetchOutbox, fetchAllFolders, sendMarkAll, sendMarkAllUndo, clearSaveSyncError, deleteSave, resaveFromOutbox, openItemContent, fetchCurrentUser, sendPasskeyPromptFlag, fetchApiTokens, fetchCaptureTemplate, saveCaptureTemplate, sendContentTokenNudgeDismissal, unsubscribeFeed, refreshFeedNow). If a transport was added, update the count; if one VANISHED, fix the DERIVATION, never the count.
```
**Recommended fix** — Pre-collect module-level function declarations and function-valued `const` bindings in `scripts/gate-optimistic-sources.mjs`, make `issuesRequest` follow calls to those module-local helpers transitively (with a `seen` cycle guard), and include any exported function/arrow whose body reaches `fetch` directly or via a module-local helper:
```diff
--- a/scripts/gate-optimistic-sources.mjs
+++ b/scripts/gate-optimistic-sources.mjs
@@ -370,39 +370,45 @@
   for (const rel of transportSources) {
     const mod = ts.createSourceFile(rel, readFileSync(join(ROOT, rel), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
     const isExported = (node) => (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) !== 0
-    const issuesRequest = (fn) => {
+    const locals = new Map()
+    for (const stmt of mod.statements) {
+      if (ts.isFunctionDeclaration(stmt) && stmt.name) locals.set(stmt.name.text, stmt)
+      if (ts.isVariableStatement(stmt)) {
+        for (const decl of stmt.declarationList.declarations) {
+          if (
+            ts.isIdentifier(decl.name) &&
+            decl.initializer &&
+            (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
+          ) {
+            locals.set(decl.name.text, decl.initializer)
+          }
+        }
+      }
+    }
+    const issuesRequest = (fn, seen = new Set()) => {
       let found = false
       const walk = (node) => {
         if (found) return
-        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'fetch') found = true
-        else ts.forEachChild(node, walk)
+        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
+          const name = node.expression.text
+          if (name === 'fetch') {
+            found = true
+            return
+          }
+          if (locals.has(name) && !seen.has(name)) {
+            seen.add(name)
+            if (issuesRequest(locals.get(name), seen)) {
+              found = true
+              return
+            }
+          }
+        }
+        ts.forEachChild(node, walk)
       }
       walk(fn)
       return found
     }
-    const collectExports = (node) => {
-      if (ts.isFunctionDeclaration(node) && node.name && isExported(node)) {
-        const isAsync = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
-        if (isAsync && issuesRequest(node)) BYPASS_NAMES.push(node.name.text)
-      }
-      if (ts.isVariableStatement(node) && isExported(node)) {
-        for (const decl of node.declarationList.declarations) {
-          if (!ts.isIdentifier(decl.name) || !decl.initializer) continue
-          const init = decl.initializer
-          if (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) continue
-          if (init.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) && issuesRequest(init)) BYPASS_NAMES.push(decl.name.text)
-        }
-      }
-      ts.forEachChild(node, collectExports)
-    }
-    collectExports(mod)
+    for (const stmt of mod.statements) {
+      if (ts.isFunctionDeclaration(stmt) && stmt.name && isExported(stmt) && issuesRequest(stmt)) {
+        BYPASS_NAMES.push(stmt.name.text)
+      }
+      if (ts.isVariableStatement(stmt) && isExported(stmt)) {
+        for (const decl of stmt.declarationList.declarations) {
+          if (!ts.isIdentifier(decl.name) || !decl.initializer) continue
+          const init = decl.initializer
+          if (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) continue
+          if (issuesRequest(init)) BYPASS_NAMES.push(decl.name.text)
+        }
+      }
+    }
   }
```
**Remediation brief**
- **Design intent:** `scripts/gate-optimistic-sources.mjs` derives `BYPASS_NAMES` from the AST of `readerServerAdapter.ts` and `feedManageActions.ts` so every exported network transport is automatically forbidden outside `.mutate(...)` hooks in `reader.tsx`. A thin exported wrapper that delegates its `fetch` call to a module-local helper (`patchSubscription`) is still a network transport and must be derived without requiring a redundant `async` keyword or duplicating the `fetch` call.
- **Full surface:**
  - `scripts/gate-optimistic-sources.mjs:369-410` (transport derivation loop and adjacent explanatory comments at lines 387-402, which currently claim `async` is required).
  - Verified consumers (no change needed): `src/lib/feedManageActions.ts:24-40` keeps its deduplicated `patchSubscription` helper; `scripts/gate-emdash-oracle.mjs:281-305` spawns `gate-optimistic-sources.mjs` in leg 10.
- **Must preserve:**
  - Non-request exports in `src/app/_frontend/readerServerAdapter.ts` (`HttpError`, `jsonOrThrow`, `serverThemeSlice`) and any pure key-builder / reconciler exports remain excluded from `BYPASS_NAMES`.
  - Exact derived count remains `EXPECTED_TRANSPORTS = 24` (20 from `readerServerAdapter.ts` + 4 from `feedManageActions.ts`, including `renameSubscription` and `moveSubscriptionFolder`).
  - Helper-call cycles in a module cannot recurse infinitely (`seen` guard), and a module-local helper declared after an exported caller still resolves because `locals` is populated before scanning exports.
  - `node scripts/gate-optimistic-sources.mjs` (AC 7, AC 21 Checks 1-3, AC 22) and `node scripts/gate-emdash-oracle.mjs` (legs 1-10) both pass.
- **Do not touch:** Do not lower `EXPECTED_TRANSPORTS` from 24 to 22, and do not remove `src/lib/feedManageActions.ts` from `transportSources`.
- **Proof:**
  ```sh
  node scripts/gate-optimistic-sources.mjs && node scripts/gate-emdash-oracle.mjs
  ```
  Currently exits 1 with `FAIL: AC 21: derived 22 transport(s) ... expected 24`; must exit 0 with `ok: AC 21: 24 transports derived from their modules` including both `renameSubscription` and `moveSubscriptionFolder`.

### 2. `writeRefreshOutcome` in `src/lib/scopeRefresh.ts` still hand-rolls create-or-recover instead of calling `createOrRecoverFromRace` — LOW
- **Location:** `src/lib/scopeRefresh.ts:346-357`
- **Attribution:** Pre-existing, untouched (`git show 4ca487d:src/lib/scopeRefresh.ts` lines 369-380 already wrote the inline `try { payload.create } catch { findExisting; update }`; this branch refactored `writeRefreshOutcome` in `d22d10c` and extended `createOrRecoverFromRace` in `bc1b085` specifically so callers can rethrow the original error when recovery finds nothing, walking past this copy in the same `src/lib/` folder per `whole-surface-of-a-change` and `leave-the-code-better`).
- **Real-world trigger:** Maintenance drift only (no current runtime defect; `refresh-outcomes.user` has a unique index and the inline catch behaves identically). Capped at LOW because there is no broken user path.
**Evidence** — `src/lib/scopeRefresh.ts:346-357`:
```ts
  try {
    await payload.create({ collection: 'refresh-outcomes', data, overrideAccess: true })
  } catch (err) {
    const raced = await findExisting()
    if (!raced) throw err
    await payload.update({ collection: 'refresh-outcomes', id: raced.id, data, overrideAccess: true })
  }
```
**Failure mode** — `src/lib/` still holds a second manual copy of the unique-key create-catch-refind pattern alongside `createOrRecoverFromRace`, leaving Issue `#23`'s "Copied helpers in `src/lib` have one home" criterion incomplete in a function this branch already modified.
**Recommended fix** — Route the create-or-recover step in `writeRefreshOutcome` through `createOrRecoverFromRace` and drop the single-use `findExisting` closure:
```diff
--- a/src/lib/scopeRefresh.ts
+++ b/src/lib/scopeRefresh.ts
@@ -2,6 +2,7 @@
 
 import type { RefreshOutcome } from './newItemsProbe'
 import type { ReadScope } from './readScope'
+import { createOrRecoverFromRace } from './createOrRecoverFromRace'
 import { outstandingJob } from './outstandingJob'
 import { fetchAndPersistFeed } from './pollFeeds'
 import { isRedditUrl } from './redditHostClass'
@@ -306,19 +307,15 @@
 ): Promise<void> => {
   const data = { user: userId, status, ...(jobId ? { jobId } : {}) }
 
-  const findExisting = async () =>
-    (
-      await payload.find({
-        collection: 'refresh-outcomes',
-        where: { user: { equals: userId } },
-        limit: 1,
-        depth: 0,
-        pagination: false,
-        overrideAccess: true,
-      })
-    ).docs[0]
-
-  const existing = await findExisting()
+  const where = { user: { equals: userId } }
+  const existing = (
+    await payload.find({
+      collection: 'refresh-outcomes',
+      where,
+      limit: 1,
+      depth: 0,
+      pagination: false,
+      overrideAccess: true,
+    })
+  ).docs[0]
 
   if (status !== 'pending' && jobId && existing?.jobId && existing.jobId !== jobId) return
 
@@ -347,12 +344,14 @@
-  try {
-    await payload.create({ collection: 'refresh-outcomes', data, overrideAccess: true })
-  } catch (err) {
-    const raced = await findExisting()
-    if (!raced) throw err
-    await payload.update({ collection: 'refresh-outcomes', id: raced.id, data, overrideAccess: true })
+  const { doc, recovered, error } = await createOrRecoverFromRace(payload, {
+    collection: 'refresh-outcomes',
+    where,
+    create: data,
+    overrideAccess: true,
+  })
+  if (!doc) throw error
+  if (recovered) {
+    await payload.update({ collection: 'refresh-outcomes', id: doc.id, data, overrideAccess: true })
   }
 }
```
**Remediation brief**
- **Design intent:** `writeRefreshOutcome` upserts one `refresh-outcomes` row per user (`user` unique). When no row exists yet, two concurrent kicks can race on `create`; `createOrRecoverFromRace` handles the create, catches the unique-key collision, and returns the winning doc plus the original error so callers either apply their update to the winner or rethrow a genuine create failure.
- **Full surface:**
  - `src/lib/scopeRefresh.ts:3-6, 305-357` (`writeRefreshOutcome`).
  - Verified other `payload.create` sites in `src/lib/`: `faviconResolver.ts:163` uploads a `file` blob (explicitly documented as incompatible in `createOrRecoverFromRace.ts:34-35`); `feedActions.ts:219` and `pollFeeds.ts:227` ignore duplicate item inserts without recovery; `pollOutcome.ts:119` has no unique index.
- **Must preserve:**
  - Ownership guard still runs before any update (`status !== 'pending' && jobId && existing?.jobId && existing.jobId !== jobId`).
  - When `create` succeeds (`!recovered`), no extra `payload.update` call is issued.
  - When `create` fails and recovery finds no row (`!doc`), the original `error` is rethrown unchanged.
  - `src/lib/jobTasks.test.ts`, `src/lib/scopeRefresh.test.ts`, `src/lib/scopeRefreshReddit.test.ts`, and `src/lib/createOrRecoverFromRace.test.ts` all pass.
- **Do not touch:** Do not alter `src/lib/faviconResolver.ts:162-180` (upload create cannot use `createOrRecoverFromRace`) or `src/lib/scopeRefresh.ts:95-123` (`feedsInScope` — dismissed below).
- **Proof:**
  ```sh
  pnpm typecheck && pnpm exec vitest run src/lib/jobTasks.test.ts src/lib/scopeRefresh.test.ts src/lib/scopeRefreshReddit.test.ts src/lib/createOrRecoverFromRace.test.ts
  ```

### 3. Comment hygiene — LOW
Aggregated stale comments and descriptions pointing at files, fields, or symbols deleted or renamed on this branch (`5e07389`, `ae78382`, `a9e5a81`, `f0cccb2`):
- `src/collections/CaptureTemplates.ts:34-52` (and regenerate `src/payload-types.ts:563`) — `'Set by scripts/migrate-capture-templates.mjs on a customized template that predates the {{content}} token. Cleared when the user dismisses the nudge in Settings.'` → remove the reference to deleted `scripts/migrate-capture-templates.mjs` (or state that it is a legacy flag cleared when dismissed in Settings; see also Minor / nits on retiring the field itself).
- `src/app/_frontend/reader.tsx:1327-1330` — `// Set by scripts/migrate-capture-templates.mjs on a customized template that...` → update to drop the deleted script reference.
- `src/app/_frontend/reader/adapter.ts:137-141` — `// ARRIVAL time. Not rendered — it is what the probe cursor is derived from (see probeCursor.ts).` → mirror `src/lib/unreadSummary.ts:56-57`: `// Arrival time, not publication time: the tiebreak when two items share a publishedAt (compareUnreadOrder). The reader does not render it.`
- `scripts/access-matrix.mjs:354,357` — `` `canReadPost` `` → `` `publishedOrAdmin` `` (`src/access/posts.ts` was deleted in `a9e5a81`).
- `video/Walkthrough.tsx:33-34` — `// 'The Verge', river mode` and `// 'Ars Technica', triage mode` → `// 'The Verge'` and `// 'Ars Technica'` (per-feed `mode` was dropped from `DemoFeed` in `f0cccb2`).

## Needs Further Investigation
None. (Live-infrastructure gates, including `scripts/access-matrix.mjs`, could not be run without starting MongoDB, Mailpit, and the dev server; see the verification table and "Before opening the PR".)

## Reviewed and Dismissed
- `src/lib/scopeRefresh.ts:95-123` (`feedsInScope`) not calling `scopeFeedIds` — deliberately different on an unsubscribed `feed` id: `feedsInScope` returns `[]` so a background refresh kick never fetches a foreign feed or falls back to all feeds, whereas `scopeFeedIds` falls back to all subscribed feeds for reader URL navigation.
- `src/hooks/constrainSaveItem.ts:45-52` and `src/app/app-outbox.ts:88-95` (`idOf`) vs `src/lib/relId.ts` — `constrainSaveItem` runs as a `beforeValidate` security hook on untrusted `unknown` REST input and guards against objects lacking `.id`; neither file was touched by this branch.
- `src/lib/textDecode.ts:41` removing `!Number.isFinite(code) || code < 0` — the regex `/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi` requires at least one digit with no sign, so `parseInt` cannot return `NaN` or negative values and `Infinity > MAX_CODE_POINT` is `true`; proven byte-identical to `$BASE` by differential harness.
- `src/lib/pollJitter.ts:81-82` removing `buckets <= 1 ? 0 : ...` — `jitterBucketCount` clamps with `Math.max(1, ...)` and `hashBucket(seed, 1)` evaluates `hash % 1 === 0`; proven byte-identical to `$BASE` by differential harness.
- `src/lib/pollOutcome.ts:69,119` removing the duplicate-key `create` catch and replacing `clearedCounts` with `{ ...(data.status === 'ok' ? {} : NO_COUNTS), ...data }` — `src/collections/PollOutcomes.ts` declares no unique field so Mongo never raises `E11000`, and all callers (`src/lib/jobTasks.ts:172,180,188`) pass object literals without `undefined` count keys.
- `src/lib/authErrors.ts:17-20` removing `SIGNUP_DISABLED_RE` — verified in `node_modules/better-auth/dist/plugins/email-otp/routes.mjs:100,405`, `magic-link/index.mjs:128`, and `src/lib/auth.ts:130-150` that closed registration returns HTTP 200 on send routes and `INVALID_OTP` on OTP verify; the login page displays closed registration from `/auth-meta`.
- `src/lib/refreshLimit.ts:13-20` calling `ensureWindowIndexes` outside `try` before `claimOnce` — preserves `$BASE`'s error contract where index creation throws while `insertOne` errors return `false`, and the inner call hits `indexed.has(...)` immediately.
- `src/globals.css` and `tailwind.config.mjs` cleanup (`ea06289`) — `pnpm build` passes, compiled `globals-*.css` retains `--breakpoint-md: 48rem`, `--breakpoint-2xl: 86rem`, and `sm`/`md`/`lg` media queries, and grep confirms zero JSX `className` usages of `.prose`, `.container`, or removed safelist utilities.
- `src/lib/articleToMarkdown.ts:205,225` and `src/lib/itemExtractionCache.ts:84,94,143` removing runtime non-string / bad-cap guards — all callers (`app-items.$id.open.ts`, `app-save.ts`, `app-outbox.ts`) pass typed strings (guarded by `if (!item.url)` or `item.url ?? ''`) and constant positive caps; proven byte-identical to `$BASE` by differential harness.
- `src/lib/feedFetcher.ts:670` removing `{ timeout: FETCH_TIMEOUT_MS }` from `new Parser()` — verified in `node_modules/rss-parser/lib/parser.js:26,76,100-107` that `options.timeout` is read only by `parseURL`, and `feedFetcher.ts` calls `parseString` only.
- `src/lib/unreadSummary.ts:411-422` sidebar `payload.count` delegating to `feedScopeWithFloors([feedId], floorByFeed)` — produces equivalent Mongo filter bounds and keeps sidebar counts aligned with the list query.
- `src/lib/scopeRefresh.ts:42-67,164-175` removing `skipped` from `PerFeedResult` — Reddit feeds still push `{ throttled: false, failed: false, rateLimited: false, newItems: 0 }`, so `aggregateOutcome` returns `'ok'` identically and `scopeRefreshReddit.test.ts` still asserts zero fetches.
- `src/access/subscribed.ts:9` not merged into `src/lib/subscribedFeedIds.ts` — `src/access/subscribed.ts` is user-scoped (`overrideAccess: false, req`) whereas `src/lib/subscribedFeedIds.ts` is system-wide (`overrideAccess: true`) for background poll and favicon jobs.

## Minor / nits
- **Dead `contentTokenNudge` surface after `5e07389`:** Commit `5e07389` deleted `scripts/migrate-capture-templates.mjs` and `scripts/gate-capture-migration.mjs` ("which only the migration could turn on"). No writer anywhere in the repo sets `contentTokenNudge: true`, leaving the checkbox field in `src/collections/CaptureTemplates.ts:33-53`, `sendContentTokenNudgeDismissal` in `src/app/_frontend/readerServerAdapter.ts:638-645`, and the Settings banner in `src/app/_frontend/reader.tsx:1331,2721,2919,6026-6052` unreachable and untested. Worth a small follow-up ticket to retire the field, UI, transport, and `EXPECTED_TRANSPORTS` (24 → 23) together once confirmed no live DB row holds `contentTokenNudge: true`.
- **`src/app/_frontend/blog.index.tsx:28-46`:** Hand-assembles the same OG/Twitter head tags and `${origin}/og-default.png` fallback that `src/functions/pageMeta.ts` now owns (and omits `twitter:description`). Outside `#23`'s server-code scope; candidate for a follow-up.

## Test quality
- **Tests added:** 1 moved case (`src/lib/pollFeedsJitter.test.ts:396-401`, `effectiveIntervalMinutes` caps a 2880m override at 1440m, preserved when `pollFeedsRedditFloor.test.ts` was deleted); 1 strengthened assertion (`src/lib/createOrRecoverFromRace.test.ts:87-88` asserts the returned `error` reference); 1 replaced assertion (`src/lib/captureTemplate.test.ts:275-276` checks rendered `markdown`/`filename` in place of removed per-half flags). 1 test file deleted (`src/lib/pollFeedsRedditFloor.test.ts`), and dead-branch / mock-scaffolding cases removed across 28 other modified test files.
- **Green against `$BASE` (assert nothing new):** Base-checkout oracle not run (non-Claude review path avoids `git worktree add`). By manual inspection, the new `error` assertion in `createOrRecoverFromRace.test.ts` would fail against `$BASE` (which did not return `error`), and the moved `effectiveIntervalMinutes` case guards an existing production invariant (`BACKOFF_CAP_MINUTES`) that would otherwise have lost direct unit coverage when `pollFeedsRedditFloor.test.ts` was deleted.
- **Removal tests / tautology shapes found:** 0. No new test asserts only an absence, mocks its unit under test, computes expectations from the unit under test, or asserts only call shape/prose. Payload stand-in tests touched by this branch (`pollOutcome.test.ts`, `pollJobRecovery.test.ts`, `jobProvenance.test.ts`) retain their `WHAT THIS CANNOT OBSERVE` / gate-coverage documentation and strict operator allow-lists (`.claude/rules/no-test-database.md`).

## Before opening the PR
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (118/118 files, 1727/1727 tests), `pnpm build`, `gate-module-boundary.mjs`, `gate-emdash-oracle.mjs`, `gate-capture-consumers.mjs`, `gate-demo-fixture.mjs`, `gate-templates.mjs`, `gate-video-palette.mjs`, and `gate-video-shared-fixture.mjs` all pass. `scripts/gate-optimistic-sources.mjs` **fails** (Finding 1) and must be fixed first.
- **Live gates still required before merge:** Run `scripts/access-matrix.mjs` (explicitly required by Issue `#23`'s Done-when checklist) and `scripts/check-indexes.mjs` against a booted dev server + Mongo + Mailpit, plus `node scripts/gate-optimistic-sources.mjs` after fixing Finding 1.
- **Commit hygiene:** Working tree is clean (0 uncommitted files before this review doc). Commit the review doc separately or drop/commit per team preference (`riverbed#23 pre-PR review 1`).
- **Likely reviewer asks:** Confirmation that `scripts/access-matrix.mjs` and `scripts/gate-optimistic-sources.mjs` ran green after the final commit, and whether `contentTokenNudge` should be retired in a follow-up ticket.

## Verdict
**Not ready to open a PR.** Fix **Finding 1 (MEDIUM)** so `node scripts/gate-optimistic-sources.mjs` passes with all 24 transports derived (restoring `renameSubscription` and `moveSubscriptionFolder` to AC 21 Check 3), and run the live `scripts/access-matrix.mjs` check required by Issue `#23`. **Findings 2 and 3 (LOW)** can be fixed alongside or tracked as follow-ups.

## Remediation: 2026-12-27

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `1c47cbb` folding two feed requests hid them from the optimistic source gate | red→green: `node scripts/gate-optimistic-sources.mjs` (22 of 24 transports before, 24 after). `gate-emdash-oracle`, `gate-module-boundary`, typecheck, lint and 1,727 tests pass. | 0 | proved by execution |
| 2 (LOW) | skipped | | | deferred: findings below MEDIUM stay out of the fix pass |
| 3 (LOW) | skipped | | | deferred: findings below MEDIUM stay out of the fix pass |

## Approach decisions

- Finding 1: `src/lib/feedManageActions.ts` goes back to its text on main, instead of the recommended change to the gate. The gate's rule that a transport is an exported async function that calls `fetch` itself is on purpose, and the fold saved a few lines. Loosening a safety check for that is a bad trade, and it does not belong in a cleanup.
