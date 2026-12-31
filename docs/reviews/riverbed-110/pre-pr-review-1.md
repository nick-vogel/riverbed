# Pre-PR review: riverbed#110 Stop a refresh, a synced save, Retry and Remove loading records nobody uses

**Branch:** `riverbed-110-lean-reads` vs `origin/main` (merge-base `bc6cbd3ae1c60095adbcec4b63eb3443419e7a49`, `Merge pull request #140 from nick-vogel/riverbed-133-outbox-hidden-tab`)
**Reviewed at:** HEAD `f65ac5d7e2b8ac26b5c063ef5f7b865821b8cdf0` (`riverbed#110 Stop a refresh, a synced save, Retry and Remove loading records nobody uses`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc and its repro), 7 files total, +154 / −8
**Reviewed against:** issue `nick-vogel/riverbed#110` ("A refresh, a synced save and two outbox buttons load records nobody uses"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/reviews/riverbed-102/pre-pr-review-1.md` (Approach decisions), and global review rules (`measured-claims`, `tests-can-go-red`, `tests-state-a-rule`, `comments-must-be-load-bearing`, `whole-surface-of-a-change`, `test-every-fallback-path`, `leave-the-code-better`, `nearest-in-repo-precedent`). No prior `pre-pr-review-*.md` docs exist for `#110` (`--fresh` run).
**Date:** 2026-12-31
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0) |
| Typed lint & `void` / `eslint-disable` policy | `pnpm lint` (`eslint .`) + filtered diff scan (`git diff bc6cbd3 -- src/` added lines for `\bvoid\b\|eslint-disable`) | Pass (exit 0; 0 `void` or `eslint-disable` lines added) |
| Targeted unit tests | `pnpm exec vitest run src/app/_frontend/readerServerAdapter.reads.test.ts src/lib/pollFeedsReads.test.ts src/lib/updateUnackedSave.test.ts` | Pass (3 files, 15 tests, exit 0) |
| Full unit & DOM test suite | `pnpm exec vitest run` | Pass (184 files, 2,616 tests, exit 0) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs`, `node scripts/gate-optimistic-sources.mjs` | Pass (all 4 exit 0; 0 em-dashes across 11 added string literals) |
| Payload v4 REST & MongoDB adapter semantics | Inspected `node_modules/payload/dist/collections/endpoints/{updateByID,deleteByID}.js`, `operations/{updateByID,deleteByID}.js`, `operations/utilities/update.js`, `utilities/{parseParams/index,sanitizeSelectParam}.js`, `@payloadcms/tanstack-start/dist/routes/rest/{index,handler.server}.js`, and `@payloadcms/db-mongodb/dist/{updateOne,deleteOne,utilities/buildProjectionFromSelect}.js`; executed probe against `buildProjectionFromSelect` in `mktemp -d` | Pass (`?depth=0&select[id]=true` parses to `depth: 0, select: { id: true }`, compiles to Mongo projection `{ _id: true }`, preserves all other save fields on PATCH, and skips relationship population on both PATCH and DELETE) |
| Tautology audit (Phase 4.5) | Audited all 9 new tests across 3 files for removal tests and tautology shapes; executed probes against `$BASE` behaviour in `mktemp -d` (`git worktree add` base-checkout run not executed per non-Claude reviewer rules) | Pass (0 removal tests, 0 tautology shapes; 4 tests fail red at `$BASE`, 5 are non-vacuous access/swallow guards documented under Test quality) |
| Preserved repro (Phase 5) | `pnpm exec vitest run --config docs/reviews/riverbed-110/repro/vitest.config.mjs docs/reviews/riverbed-110/repro/rest-auth-isolation.repro.test.ts` | Fails red on `f65ac5d` as expected (proves Finding 2) |
| Live MongoDB / browser gates (`gate-kick-refresh.mjs`, `gate-outbox-doc.mjs`, `gate-outbox-view.mjs`) | Not run locally (Phase 3 no-infrastructure rule: requires running lane dev server, MongoDB, and Mailpit); static review completed | Not run locally; confirmed all three gates exist and cover the modified paths without brittle `/api/saves` query-string matchers |

**Overall:** Every production change in `src/lib/scopeRefresh.ts`, `src/lib/updateUnackedSave.ts`, and `src/app/_frontend/readerServerAdapter.ts` is sound, meets all requirements of `riverbed#110`, preserves existing hooks, access checks, save fields, and error swallowing, and passes `pnpm typecheck`, `pnpm lint`, all four CI source gates, and all 2,616 unit tests. One MEDIUM compliance finding blocks the PR under `.claude/rules/no-test-database.md`: the new REST reads test file (`readerServerAdapter.reads.test.ts`) and the new refresh block in `pollFeedsReads.test.ts` defer their `WHAT THIS CANNOT OBSERVE.` disclosure to `src/test/countingPayload.ts`, which names no covering live-Mongo gate for outbox Retry/Remove (`scripts/gate-outbox-view.mjs`) or manual scope refresh (`scripts/gate-kick-refresh.mjs`) and omits the route-mount limit of the new `rest()` helper. One LOW test-harness finding is also recorded for `countingPayload.rest(user)` mutating shared auth strategies eagerly.

## Approach decisions

- Pinning read counts and REST projections on a route or library function: drive real Payload over `src/test/countingPayload.ts` with seeded related rows so removing `depth: 0` or `select[id]=true` fails the test (carried forward from `riverbed#102`).
- Disclosing stand-in limits for `countingPayload` tests (`no-test-database`): `src/test/countingPayload.ts` states the shared adapter and `handleEndpoints` limits (including that `rest()` does not prove TanStack Start's `/_payload/api/$` route mount), and each test file names the specific `scripts/gate-*.mjs` gate covering the flows it exercises against real Mongo.

## Confirmed Issues

### 1. New `countingPayload` tests omit covering live-Mongo gates and `rest()` route-mount disclosure required by `no-test-database` — MEDIUM
- **Location:** `src/app/_frontend/readerServerAdapter.reads.test.ts:6-8`, `src/lib/pollFeedsReads.test.ts:9-11,52`, `src/test/countingPayload.ts:24-28`
- **Attribution:** introduced — `git log --oneline --reverse -S'What Retry and Remove' bc6cbd3ae1c60095adbcec4b63eb3443419e7a49..HEAD` and `git log --oneline --reverse -S'what a refresh reads' bc6cbd3ae1c60095adbcec4b63eb3443419e7a49..HEAD` both resolve to `f65ac5d` (`riverbed#110 Stop a refresh, a synced save, Retry and Remove loading records nobody uses`), and `git show bc6cbd3ae1c60095adbcec4b63eb3443419e7a49:src/app/_frontend/readerServerAdapter.reads.test.ts` does not exist.
- **Real-world trigger:** A maintainer or reviewer following the pointer `"That file says what it leaves unproven"` in `readerServerAdapter.reads.test.ts` or `pollFeedsReads.test.ts` reads `src/test/countingPayload.ts:24-28`, runs the three gates named there (`gate-optimistic-mark.mjs`, `gate-save.mjs`, `gate-poll.mjs`), and believes outbox Retry/Remove and manual scope refresh were exercised against real Mongo when none of those three gates runs Retry, Remove, or `runScopeRefresh`. Separately, `countingPayload.ts` added `rest()` invoking `handleEndpoints` directly without noting that it does not prove the `/_payload/api/$` route mount. Fails the repo rule `.claude/rules/no-test-database.md` ("A review fails a change that: adds a test that drives a Payload stand-in with no statement of what the stand-in cannot prove; names no gate or manual step for the database behaviour the test leaves uncovered"). Capped at MEDIUM (rule-compliance / test-documentation gap; no production runtime defect).

**Evidence** — `src/app/_frontend/readerServerAdapter.reads.test.ts:6-8`, `src/lib/pollFeedsReads.test.ts:9-11`, and `src/test/countingPayload.ts:24-28`:
```ts
// What Retry and Remove in the outbox make the server load and send, through Payload's
// own REST routes over the in-memory database of `test/countingPayload.ts`. That file
// says what it leaves unproven. Both ignore the answer, so it holds the id and no more.
```
```ts
// What a poll reads, with the real Payload over the in-memory database of
// `test/countingPayload.ts`. That file says what it leaves unproven. A poll ignores what
// each of its writes answers, so none of them loads the feed or the domain behind the row.
```
```ts
 * WHAT THIS CANNOT OBSERVE. The database adapter is a MODEL of the Mongo one. It
 * records one command per adapter call, and a `count` beside a paginated find, which is
 * what the Mongo adapter sends. It enforces no unique index, and it does not show the
 * queries of the sign-in. `node scripts/gate-optimistic-mark.mjs`, `gate-save.mjs` and
 * `gate-poll.mjs` run the same writes against Mongo.
```

**Failure mode** — Verified against `scripts/`: `gate-save.mjs:376-390` tests direct `PATCH /api/saves/:id` item-repoint rules, not outbox Retry (`clearSaveSyncError`) or Remove (`deleteSave`); `gate-poll.mjs` tests scheduled polling, not `runScopeRefresh`; `gate-optimistic-mark.mjs` tests marks only. The real covering gates in `scripts/` are `scripts/gate-outbox-view.mjs` (lines 172 and 194-211 click `[data-testid="outbox-retry"]` and `[data-testid="outbox-remove"]` / `outbox-remove-confirm` against a live server and Mongo) and `scripts/gate-kick-refresh.mjs` (runs `runScopeRefresh` through `/app-feeds/kick-refresh` against Mongo).

**Recommended fix** — State the `rest()` route-mount limitation in `src/test/countingPayload.ts` alongside the shared Mongo adapter caveats, and name the exact covering gates in `src/app/_frontend/readerServerAdapter.reads.test.ts` and `src/lib/pollFeedsReads.test.ts`:
```diff
--- a/src/test/countingPayload.ts
+++ b/src/test/countingPayload.ts
@@ -23,9 +23,11 @@ import { evaluateWhere } from './evaluateWhere'
  * WHAT THIS CANNOT OBSERVE. The database adapter is a MODEL of the Mongo one. It
  * records one command per adapter call, and a `count` beside a paginated find, which is
  * what the Mongo adapter sends. It enforces no unique index, and it does not show the
- * queries of the sign-in. `node scripts/gate-optimistic-mark.mjs`, `gate-save.mjs` and
- * `gate-poll.mjs` run the same writes against Mongo.
+ * queries of the sign-in. `rest()` calls Payload's `handleEndpoints` directly, so it
+ * does not prove that TanStack Start mounts `/api/...` where the client requests it or
+ * how Mongo runs `updateOne`/`deleteOne` projections. `node scripts/gate-optimistic-mark.mjs`,
+ * `gate-save.mjs`, `gate-poll.mjs`, `gate-kick-refresh.mjs`, `gate-outbox-doc.mjs` and
+ * `gate-outbox-view.mjs` run the same operations against Mongo.
  */
 type Row = Record<string, unknown> & { id: string }
 export type Rows = Record<string, Row[]>
```
```diff
--- a/src/app/_frontend/readerServerAdapter.reads.test.ts
+++ b/src/app/_frontend/readerServerAdapter.reads.test.ts
@@ -4,8 +4,11 @@ import { countingPayload, FOLLOWER, oneItem, STRANGER } from '../../test/countin
 import { clearSaveSyncError, deleteSave } from './readerServerAdapter'
 
 // What Retry and Remove in the outbox make the server load and send, through Payload's
-// own REST routes over the in-memory database of `test/countingPayload.ts`. That file
-// says what it leaves unproven. Both ignore the answer, so it holds the id and no more.
+// own REST routes over the in-memory database of `test/countingPayload.ts`. Both ignore
+// the answer, so it holds the id and no more.
+//
+// WHAT THIS CANNOT OBSERVE. See `test/countingPayload.ts` for the in-memory adapter and
+// `handleEndpoints` limits. `node scripts/gate-outbox-view.mjs` runs Retry and Remove
+// against the live server and real Mongo.
 
 const SAVE = {
```
```diff
--- a/src/lib/pollFeedsReads.test.ts
+++ b/src/lib/pollFeedsReads.test.ts
@@ -6,9 +6,13 @@ import { runPollCycle } from './pollFeeds'
 import { runScopeRefresh } from './scopeRefresh'
 import { storeFeedItem } from './storeFeedItem'
 
-// What a poll reads, with the real Payload over the in-memory database of
-// `test/countingPayload.ts`. That file says what it leaves unproven. A poll ignores what
-// each of its writes answers, so none of them loads the feed or the domain behind the row.
+// What a poll and a manual refresh read, with the real Payload over the in-memory
+// database of `test/countingPayload.ts`. Neither uses the feed's domain record, so
+// neither loads it.
+//
+// WHAT THIS CANNOT OBSERVE. See `test/countingPayload.ts` for the in-memory adapter
+// limits. `node scripts/gate-poll.mjs` and `node scripts/gate-kick-refresh.mjs` run the
+// scheduled poll and manual scope refresh against real Mongo.
 
 vi.mock('./feedClaim', () => ({ claimFeedForFetch: vi.fn(async () => true) }))
```

**Remediation brief**
- **Design intent:** `.claude/rules/no-test-database.md` requires every vitest file that drives a Payload stand-in to state what the stand-in cannot prove (including route mounting when REST handlers are called directly) and to name the specific `scripts/gate-*.mjs` script that verifies the behaviour against real Mongo. Keeping each test file's covering gate named beside its tests prevents stale pointers when new flows share `src/test/countingPayload.ts`.
- **Full surface:**
  - `src/test/countingPayload.ts:24-28` (add the `rest()` / `handleEndpoints` route-mount caveat and the three additional covering gates)
  - `src/app/_frontend/readerServerAdapter.reads.test.ts:6-8` (add `WHAT THIS CANNOT OBSERVE.` naming `node scripts/gate-outbox-view.mjs`)
  - `src/lib/pollFeedsReads.test.ts:9-11` (add `WHAT THIS CANNOT OBSERVE.` naming `node scripts/gate-poll.mjs` and `node scripts/gate-kick-refresh.mjs`)
  - `src/lib/updateUnackedSave.test.ts:20-23` already carries `WHAT THIS CANNOT OBSERVE.` naming `node scripts/gate-outbox-doc.mjs` and needs no change.
- **Must preserve:** All existing gate names (`gate-optimistic-mark.mjs`, `gate-save.mjs`, `gate-poll.mjs`), zero em-dashes, and all tests in `src/app/_frontend/readerServerAdapter.reads.test.ts`, `src/lib/pollFeedsReads.test.ts`, and `src/lib/updateUnackedSave.test.ts`.
- **Do not touch:** `src/app/app-items.mark.test.ts` and `src/app/app-save.reads.test.ts` (outside this branch; both are covered by `gate-optimistic-mark.mjs` and `gate-save.mjs` already named in `countingPayload.ts`).
- **Proof:** `git grep -n 'gate-outbox-view\|gate-kick-refresh' src/app/_frontend/readerServerAdapter.reads.test.ts src/lib/pollFeedsReads.test.ts src/test/countingPayload.ts` (returns no matches today; must match all three files after the fix), followed by `pnpm exec vitest run src/app/_frontend/readerServerAdapter.reads.test.ts src/lib/pollFeedsReads.test.ts src/lib/updateUnackedSave.test.ts`, `pnpm lint`, and `node scripts/gate-emdash-oracle.mjs`.

### 2. `countingPayload.rest(user)` mutates `payload.authStrategies` eagerly, overwriting earlier REST clients' identity — LOW
- **Location:** `src/test/countingPayload.ts:128-138`
- **Attribution:** introduced — `git log --oneline --reverse -S'const rest =' bc6cbd3ae1c60095adbcec4b63eb3443419e7a49..HEAD` resolves to `f65ac5d` (`riverbed#110 Stop a refresh, a synced save, Retry and Remove loading records nobody uses`); `git show bc6cbd3ae1c60095adbcec4b63eb3443419e7a49:src/test/countingPayload.ts` has no `rest` helper.
- **Real-world trigger:** Test-harness only, with no production user path and no failing test on HEAD (`readerServerAdapter.reads.test.ts` stubs `globalThis.fetch` with one `db.rest(user)` handle at a time). Severity is capped at LOW accordingly. Any future test using `countingPayload` to compare two users (`const asStranger = db.rest(STRANGER); const asFollower = db.rest(FOLLOWER)`) or run concurrent requests across two users silently runs the earlier handle under the later user's identity.

**Evidence** — `src/test/countingPayload.ts:127-138`:
```ts
  /** A `fetch` that Payload's own REST routes answer, signed in as `user`. */
  const rest = (user: { id: string; role: string }): typeof fetch => {
    payload.authStrategies = [
      { name: 'test', authenticate: () => ({ user: { ...user, collection: 'users' } as unknown as User }) },
    ]
    return (input, init) =>
      handleEndpoints({
        config: payload.config,
        payloadInstanceCacheKey: key,
        request: new Request(new URL(String(input), 'http://localhost'), init),
      })
  }
```

**Failure mode** — Proved by execution (`docs/reviews/riverbed-110/repro/rest-auth-isolation.repro.test.ts`): creating `const asStranger = db.rest(STRANGER)` followed by `const asFollower = db.rest(FOLLOWER)` and calling `await asStranger('/api/saves/save-1?depth=0&select[id]=true', { method: 'DELETE' })` returns HTTP `200` and deletes `FOLLOWER`'s save instead of returning `403`, because `db.rest(FOLLOWER)` overwrote `payload.authStrategies`. Separately, passing a `Request` instance to `rest(user)` (permitted by its `typeof fetch` return type) passes `'[object Request]'` to `new URL(...)` and throws `TypeError: Invalid URL`.

**Recommended fix** — Register one header-keyed auth strategy on `payload.authStrategies` once per `countingPayload` instance, bind each `rest(user)` handle to its own token header, and preserve `Request` inputs:
```diff
--- a/src/test/countingPayload.ts
+++ b/src/test/countingPayload.ts
@@ -124,17 +124,25 @@ export const countingPayload = async (seed: Rows) => {
   const as = (user: { id: string; role: string }): Promise<PayloadRequest> =>
     createPayloadRequest({ payload, user: { ...user, collection: 'users' } as unknown as User })
 
+  const restUsers = new Map<string, User>()
+  payload.authStrategies = [
+    {
+      name: 'test',
+      authenticate: ({ headers }) => {
+        const token = headers.get('x-counting-payload-user')
+        return { user: (token ? restUsers.get(token) : null) ?? null }
+      },
+    },
+  ]
+
   /** A `fetch` that Payload's own REST routes answer, signed in as `user`. */
   const rest = (user: { id: string; role: string }): typeof fetch => {
-    payload.authStrategies = [
-      { name: 'test', authenticate: () => ({ user: { ...user, collection: 'users' } as unknown as User }) },
-    ]
-    return (input, init) =>
-      handleEndpoints({
+    const token = randomUUID()
+    restUsers.set(token, { ...user, collection: 'users' } as unknown as User)
+    return (input, init) => {
+      const request = new Request(input instanceof Request ? input : new URL(String(input), 'http://localhost'), init)
+      request.headers.set('x-counting-payload-user', token)
+      return handleEndpoints({
         config: payload.config,
         payloadInstanceCacheKey: key,
-        request: new Request(new URL(String(input), 'http://localhost'), init),
+        request,
       })
+    }
   }
 
   /** The reads of this app's own rows, without the ones Payload does for its version history. */
```

**Remediation brief**
- **Design intent:** `countingPayload.rest(user)` returns a `typeof fetch` bound to `user` for the lifetime of that function value. Payload's `AuthStrategyFunctionArgs` (`node_modules/payload/dist/auth/types.d.ts:169-178`) always passes `headers: Request['headers']` to `authenticate`. Registering a single strategy once and tagging each outgoing `Request` with a per-handle token header isolates multiple and concurrent `db.rest(...)` handles on the same `db` instance without affecting `db.as(user)` (which passes `user` directly via `createPayloadRequest`). If a caller passes no header (for example a direct `handleEndpoints` call), `authenticate` returns `{ user: null }` rather than granting another handle's identity.
- **Full surface:** `src/test/countingPayload.ts:127-138` (sole definition of `rest`).
- **Must preserve:** Single-user `db.rest(FOLLOWER)` and `db.rest(STRANGER)` behaviour, `Content-Type` and custom headers passed in `init`, `db.as(user)` Local API auth, and all suites using `countingPayload` (`src/app/_frontend/readerServerAdapter.reads.test.ts`, `src/app/app-items.mark.test.ts`, `src/app/app-save.reads.test.ts`, `src/lib/pollFeedsReads.test.ts`, `src/lib/updateUnackedSave.test.ts`).
- **Do not touch:** `src/test/evaluateWhere.ts` and `src/test/countingPayload.ts:33-37` (`pick` exclude-mode follow-up is tracked under `riverbed#102`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-110/repro/vitest.config.mjs docs/reviews/riverbed-110/repro/rest-auth-isolation.repro.test.ts` (fails red on `f65ac5d` with `expected 200 to be 403`; must pass green after the fix), followed by `pnpm exec vitest run src/app/_frontend/readerServerAdapter.reads.test.ts src/app/app-items.mark.test.ts src/app/app-save.reads.test.ts src/lib/pollFeedsReads.test.ts src/lib/updateUnackedSave.test.ts`.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `src/lib/scopeRefresh.ts:158` (`depth: 0` on `feeds` `findByID`) — cleared: verified every field read on `feed` in `runScopeRefresh` and `fetchAndPersistFeed` (`id`, `canonicalUrl`, `url`, `etag`, `lastModified`, `title`); `domain` is the only relationship on `Feeds`, neither path reads `feed.domain`, `fetchAndPersistFeed`'s partial `update` preserves the stored `domain` id (`pollFeedsReads.test.ts:67-70`), and the per-feed `try`/`catch` loop stays intact (`scopeRefreshScope.test.ts:95-145`).
- `src/lib/updateUnackedSave.ts:31` (`depth: 0` on `saves` `update`) — cleared: `updateUnackedSave` discards the returned document, keeps `overrideAccess: false, req` on both `findByID` (already `depth: 0`) and `update`, serves both `POST /app-outbox/:id/ack` and `POST /app-outbox/:id/error` identically, and leaves `forceOwnUser`, `constrainSaveItem`, and the `ackedAt` no-op guard unchanged.
- `src/app/_frontend/readerServerAdapter.ts:371,379,386` (`?depth=0&select[id]=true` on `clearSaveSyncError` and `deleteSave`) — cleared: verified in Payload's `updateByID.js`, `update.js`, `deleteByID.js`, `parseParams`, and `@payloadcms/db-mongodb`'s `buildProjectionFromSelect` that `PATCH` still loads and validates the full existing save (preserving `why`, `renderedMarkdown`, `articleMarkdown`, `item`, `user`, `suggestedFilename`, `ackedAt`), `DELETE` projects `{ _id: true }` in Mongo, both return `{ doc: { id }, message }` without populating `user`/`item`/`feed`/`domain`, and both keep `.catch(() => null)` failure swallowing.
- `select[id]=true` alone without `depth=0` in `saveRoute` — cleared: execution probe showed `select[id]=true` alone already prevents relationship population; keeping `depth=0` alongside it matches issue `#110`'s exact required query string (`?depth=0&select[id]=true`) and is harmless belt-and-braces.
- Compatibility with `src/app/_frontend/readerPage.test.tsx:790` (`routes['/api/saves/save-1']`) and Playwright gates in `scripts/` — cleared: `readerPage.test.tsx:138` dispatches stubs on `url.pathname` (query string ignored; all 78 tests pass), and `git grep` across `scripts/` found no `page.route` or `waitForResponse` matching `/api/saves/` by exact URL.
- Keeping `saveRoute` local in `src/app/_frontend/readerServerAdapter.ts:371` rather than moving it to `src/app/_frontend/readerRoutePaths.ts` — cleared: `/api/saves/${saveId}` was already local to `readerServerAdapter.ts`, no module under `reader/` or `feedManageActions.ts` imports it, and `gate-optimistic-sources.mjs` passes.
- `src/lib/scopeRefresh.ts:340,349,353` (`writeRefreshOutcome` omitting `depth: 0`) and other REST writes in `readerServerAdapter.ts` (`sendUserPref`, `sendFolderRename`, `sendPasskeyPromptFlag`, `sendContentTokenNudgeDismissal`) — cleared: pre-existing and deliberately outside `#110`'s scope (none is in a per-feed loop or carries a 60 KB article payload).
- Five new tests passing green at `$BASE` (`updateUnackedSave.test.ts:103`, `readerServerAdapter.reads.test.ts:54,63` ×2) — cleared: all five are non-vacuous behavioural guards directly pinning `#110`'s Expected bullets (real `ownerScopedAccess` refusal and network-throw swallowing) where no prior unit test covered them; see Test quality.
- Comment rules (`comments-must-be-load-bearing`), `void` / `eslint-disable` policy, and em-dash rule — cleared: `saveRoute`'s comment explains Payload's REST empty-`select` quirk; 0 `void`, 0 `eslint-disable`, and 0 em-dashes were added.

## Minor / nits

- `src/test/countingPayload.ts:78-84` — `deleteOne` calls `pick(row, args.select)` directly instead of `read(args, row)`, so `db.loaded` does not record fields returned by a delete; no test currently inspects `db.loaded` after `deleteOne`.
- `src/test/countingPayload.ts:33-37` — `pick` still carries the pre-existing `riverbed#102` LOW follow-up (silently inverting exclude-mode `select`), unaffected here because `deleteOne` receives include-mode `{ id: true }`.
- `src/lib/updateUnackedSave.test.ts:20-23` — the file-top `WHAT THIS CANNOT OBSERVE.` sentence (`nothing here proves that ownerOnly actually refuses another user's save`) describes the mock `describe` block above line 85, while the new `countingPayload` block below runs real `ownerOnly` against the in-memory model; `gate-outbox-doc.mjs` remains the real-Mongo covering gate.

## Test quality

- **Tests added:** 9 (1 in `src/lib/pollFeedsReads.test.ts`, 2 in `src/lib/updateUnackedSave.test.ts`, 6 in `src/app/_frontend/readerServerAdapter.reads.test.ts` via `describe.each` over Retry and Remove × 3 tests; total unit suite is 184 files / 2,616 tests).
- **Red against `$BASE` (`bc6cbd3`):** 4 of 9 fail against `$BASE` — `pollFeedsReads.test.ts:53` (`what a refresh reads > reads each feed by itself and loads no domain`), `updateUnackedSave.test.ts:93` (`what an acknowledged save reads > loads the save and no user, item or feed behind it`), and `readerServerAdapter.reads.test.ts:45` for both Retry and Remove (`gets the id back and loads no record behind the save`). Verified by executing probes against `$BASE` behaviour in `mktemp -d`; a full `$BASE` checkout via `git worktree add` was not run per non-Claude reviewer rules.
- **Green against `$BASE` (`bc6cbd3`):** 5 of 9 pass unchanged at `$BASE` — `updateUnackedSave.test.ts:103` (`STRANGER` refusal through real `ownerScopedAccess`), `readerServerAdapter.reads.test.ts:54` (Retry & Remove `STRANGER` 403 + swallow), and `readerServerAdapter.reads.test.ts:63` (Retry & Remove network-throw swallow). All 5 are kept because they are non-vacuous guards pinning `#110`'s explicit requirements ("The owner check on an acknowledged save stays in the query", "and a failed request is still swallowed") where no prior unit test ran real `ownerScopedAccess` or tested `clearSaveSyncError`/`deleteSave` network throws.
- **Removal tests / tautology shapes found:** 0 removal tests, 0 self-computing, mocked-unit, call-only, unread-snapshot, assertion-free, or prose-only tautologies.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (184 files, 2,616 tests), and all four CI source gates (`gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, `gate-capture-consumers.mjs`, `gate-optimistic-sources.mjs`) pass.
- **Commit hygiene:** Working tree was clean on `f65ac5d` before this review. After remediating Finding 1 (and optionally Finding 2), commit the review doc with subject `riverbed#110 pre-PR review 1` if keeping review docs on the branch.
- **Likely reviewer asks:** Confirm `node scripts/gate-kick-refresh.mjs`, `node scripts/gate-outbox-doc.mjs`, and `node scripts/gate-outbox-view.mjs` pass in a live lane before merging.

## Verdict

**Not ready to open a PR as-is.** Gate: fix **Finding 1 (MEDIUM)** (`.claude/rules/no-test-database.md` covering gates and `rest()` route-mount disclosure in `readerServerAdapter.reads.test.ts`, `pollFeedsReads.test.ts`, and `countingPayload.ts`) before opening the PR. Finding 2 (LOW) can be fixed in the same pass or tracked as a follow-up. All production read-reduction changes are verified sound; run the three live Mongo gates (`gate-kick-refresh.mjs`, `gate-outbox-doc.mjs`, `gate-outbox-view.mjs`) in a lane before merging.

## Remediation: 2026-12-31

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `fcff5e4` riverbed#110 pre-PR review 1 finding 1: name the gates that cover Retry, Remove and a refresh | red to green: `git grep -n 'gate-outbox-view\|gate-kick-refresh'` over the three files found nothing before and matches in all three after | 18 lines, all in the three notes the finding asks for | proved by execution, no agent |
| 2 (LOW) | not worked | none | none | deferred: this round covers MEDIUM and above |

- **Gates checked in source:** `gate-outbox-view` clicks Retry and Remove, which call `clearSaveSyncError` and `deleteSave`. `gate-kick-refresh` posts to `/app-feeds/kick-refresh`, and its job calls `runScopeRefresh`. `gate-poll` runs the poll through the cron route. `gate-outbox-doc` acknowledges a save.
- **Gates run:** `pnpm gate gate-outbox-view gate-kick-refresh gate-outbox-doc gate-poll gate-save gate-optimistic-mark` passed, 6 of 6, against this lane's server and database.
- **Mailbox:** `pnpm mail:up` failed because Docker had no free network address range. The same compose service ran on Docker's default bridge network for this run, through a temporary override file outside the repo.
- **One change from the recommended diff:** the note in `pollFeedsReads.test.ts` keeps the sentence that a poll ignores what its writes answer. The diff dropped it, and it is still the reason for the test.
- **Checks after the fix:** `pnpm typecheck`, `pnpm lint`, `node scripts/gate-emdash-oracle.mjs` and `pnpm exec vitest run` (184 files, 2,616 tests) pass.
- **Not checked:** CI on the new head, because the branch is not pushed.
