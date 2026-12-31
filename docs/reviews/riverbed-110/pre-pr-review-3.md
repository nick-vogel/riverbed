# Pre-PR review: riverbed#110 Lean reads for refresh, synced save and outbox buttons (adversarial)

**Branch:** `riverbed-110-lean-reads` vs `origin/main` (merge-base `bc6cbd3ae1c60095adbcec4b63eb3443419e7a49`)
**Reviewed at:** HEAD `a74e04352b06f4754714c947cf8788dbe99e7f23` (`riverbed#110 pre-PR review 2`), 11 files changed, +530 / −13 (clean tree at start: 0 uncommitted, 0 untracked)
**Reviewed against:** `nick-vogel/riverbed#110` ("A refresh, a synced save and two outbox buttons load records nobody uses"), `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-31
**Reviewer:** Gemini Neon (high reasoning effort), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Full unit suite on branch HEAD | `pnpm exec vitest run --reporter=dot` | Pass (184 files, 2616 tests) |
| Typecheck on branch HEAD | `pnpm typecheck` | Pass |
| Typed lint on branch HEAD | `pnpm lint` | Pass |
| Optimistic sources & em-dash gate | `node scripts/gate-optimistic-sources.mjs` | Pass (AC 7, AC 21, AC 22) |
| Rules compliance (`CLAUDE.md` `void` policy, `.claude/rules/no-test-database.md`) | Diff grep + verified all 6 named `scripts/gate-*.mjs` files exist | Pass (0 new `void` / `eslint-disable`, all 6 gates present) |
| Attack 1: `clearSaveSyncError('')` / `deleteSave('')` empty ID against Payload REST | Executed via vitest against `countingPayload.rest(FOLLOWER)` | held (400 `"Missing 'where' query..."`, saves intact, swallowed) |
| Attack 2: Rich 60 KB save Retry/Remove preservation, response size, admin & stranger isolation | Executed via vitest against `countingPayload.rest(...)` | held (all fields preserved, response <200 B `{ id }`, admin & stranger 403, no extra reads) |
| Attack 3: Concurrent Retry + Remove and double Remove on same save | Executed via vitest (`Promise.all`) against `countingPayload.rest(FOLLOWER)` | held (both resolve `undefined`, target removed, sibling save intact) |
| Attack 4: Failure paths (500 HTML, 401 JSON, 404, network `TypeError`) on Retry/Remove | Executed via vitest stubbing `globalThis.fetch` | held (all swallowed, resolve `undefined`) |
| Attack 5: `updateUnackedSave` with `{ syncError }` & `{ ackedAt }`, admin/stranger/unauth isolation, already-acked no-op, `forceOwnUser` & `constrainSaveItem` under `depth: 0` | Executed via vitest against `countingPayload` | held (`['find saves', 'find saves']` on unacked write, `['find saves']` on acked, admin/unauth/stranger return `false`, hooks enforced) |
| Attack 6: `updateUnackedSave` when `payload.update` throws after `findByID` succeeds | Executed via vitest injecting `db.updateOne` throw | held (rejects with DB error, does not silently return `true`) |
| Attack 7: `runScopeRefresh` per-feed failure isolation (DB throw + dangling `NotFound` + healthy feed) | Executed via vitest against `countingPayload` | held (healthy feed fetched & stored, zero `find domains`, `'failed'` on DB throw, `'ok'` on `NotFound`-only) |
| Attack 8: `runScopeRefresh` concurrency (>4 feeds including Reddit & domain-less) and empty scope | Executed via vitest against `countingPayload` | held (5 normal feeds fetched once, Reddit skipped, zero `find domains`, empty scope returns `ok`) |
| Attack 9: `countingPayload.rest(user)` caller identity isolation across two handles | Executed via vitest (`docs/reviews/riverbed-110/repro/counting-payload-rest.repro.test.ts`) | **broke** (Confirmed Issue 1) |
| Attack 10: `countingPayload.rest(user)` called with a `Request` object (`typeof fetch` contract) | Executed via vitest (`docs/reviews/riverbed-110/repro/counting-payload-rest.repro.test.ts`) | **broke** (Confirmed Issue 2) |
| Attack 11: `countingPayload.deleteOne` / `pick` with exclude-mode `select` (`?select[articleMarkdown]=false`) | Executed via vitest (`docs/reviews/riverbed-110/repro/counting-payload-rest.repro.test.ts`) | **broke** (Confirmed Issue 3) |
| Attack 12: Mutation check that branch tests fail when extra reads return | Executed via vitest simulating omitted `depth: 0` / `select[id]=true` | held (dropping `depth: 0` on refresh/update or query on Retry/Remove trips the branch tests) |
| Cleared A: URL-meta characters (`?`, `#`) in `saveId` for `saveRoute` | Code inspection (`readerRoutePaths.ts`, `Saves.ts`) | cleared (MongoDB ObjectIds are 24-hex strings; no writer produces `?` or `#`) |
| Cleared B: `updateUnackedSave` callers' return-value contract | Code inspection (`src/app/app-outbox.$id.ack.ts:17`, `src/app/app-outbox.$id.error.ts:34`) | cleared (both callers check only the boolean `found` return value) |
| Cleared C: `updateUnackedSave` read-then-write TOCTOU concurrency | Code inspection (`src/lib/updateUnackedSave.ts:24-33`, `$BASE` diff) | cleared (`depth: 0` does not change or widen the pre-existing `findByID`-then-`update` sequence) |
| Cleared D: `runScopeRefresh` downstream callers reading `feed.domain` | Code inspection (`src/lib/pollFeeds.ts:51-62`, `src/lib/storeFeedItem.ts:58-98`) | cleared (`FeedForFetch` and `storeFeedItem` never read `feed.domain`) |

**Overall:** Every production change on this branch (`scopeRefresh.ts`, `updateUnackedSave.ts`, and `readerServerAdapter.ts`) held under every executed attack across edge inputs, concurrency, failure paths, caller contracts, and the promises of `riverbed#110`. All three proven breaks live inside the shared test stand-in `src/test/countingPayload.ts` (`rest(user)` auth-strategy clobbering, `rest(user)` rejecting `Request` inputs, and `deleteOne`/`pick` inverting exclude-mode `select`) and carry LOW severity with no production user path. The branch has zero merge blockers and is ready to open a PR, with the three test-helper issues tracked as follow-ups.

## Confirmed Issues

### 1. `countingPayload.rest(user)` mutates shared `payload.authStrategies`, breaking caller identity isolation — LOW

- **Location:** `src/test/countingPayload.ts:131-141`
- **Attribution:** Introduced — `git log --oneline --reverse -S'const rest =' bc6cbd3ae1c60095adbcec4b63eb3443419e7a49..HEAD` traces `rest` to `f65ac5d` (`riverbed#110 Stop a refresh, a synced save, Retry and Remove loading records nobody uses`). `rest` did not exist at `$BASE` (`bc6cbd3`).
- **Real-world trigger:** A unit test using the shared `countingPayload` helper binds two REST clients upfront (`const asStranger = db.rest(STRANGER); const asFollower = db.rest(FOLLOWER)`) mirroring `db.as(FOLLOWER)` / `db.as(STRANGER)`, or issues concurrent requests as two users via `Promise.all`. Capped at LOW because `src/test/countingPayload.ts` is a test-only helper with no production user path and its sole current caller (`src/app/_frontend/readerServerAdapter.reads.test.ts`) calls `db.rest` sequentially via `signInAs(...)`. Upgrade to MEDIUM if any test in the suite holds two `db.rest(...)` handles simultaneously or runs concurrent multi-user REST calls.

**Evidence** — `src/test/countingPayload.ts:130-141`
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

**Failure mode** — Creating `asStranger = db.rest(STRANGER)` followed by `asFollower = db.rest(FOLLOWER)` overwrites `payload.authStrategies` on the single shared `payload` instance so `asStranger('/api/saves/save-1?depth=0&select[id]=true', { method: 'DELETE' })` authenticates as `FOLLOWER`, answers HTTP `200` instead of `403`, and deletes `FOLLOWER`'s save. Proved by `Break 1` in `docs/reviews/riverbed-110/repro/counting-payload-rest.repro.test.ts` (`AssertionError: expected 200 to be 403`).

**Recommended fix** — Register one auth strategy per `countingPayload` instance that authenticates each request from a per-client UUID token in a private header (combining with Issue 2's `Request` construction so both issues use one mechanism):
```diff
+  const restUsers = new Map<string, User>()
+  payload.authStrategies = [
+    {
+      name: 'test',
+      authenticate: ({ headers }) => {
+        const token = headers.get('x-counting-payload-user')
+        return { user: token ? (restUsers.get(token) ?? null) : null }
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
+      const request =
+        input instanceof Request
+          ? new Request(input, init)
+          : new Request(new URL(String(input), 'http://localhost'), init)
+      request.headers.set('x-counting-payload-user', token)
+      return handleEndpoints({
         config: payload.config,
         payloadInstanceCacheKey: key,
-        request: new Request(new URL(String(input), 'http://localhost'), init),
+        request,
       })
+    }
   }
```

**Remediation brief**
- **Design intent:** `countingPayload` provides an in-memory Payload instance for unit tests. `db.as(user)` produces an isolated `PayloadRequest` for Local API calls, and `db.rest(user)` is its REST counterpart: each returned `fetch` function must stay permanently bound to the `user` passed when it was created, including across interleaved or concurrent calls, without mutating shared auth state on `payload`. Setting `x-counting-payload-user` on the cloned `Request` via `headers.set` overrides any caller-supplied value so the bound `user` always wins, and requests carrying no token authenticate as `{ user: null }` rather than inheriting an earlier `rest()` call.
- **Full surface:** `src/test/countingPayload.ts:130-141` (only definition; sole current caller `src/app/_frontend/readerServerAdapter.reads.test.ts:28-35` needs no change).
- **Must preserve:** All existing `countingPayload` consumers must stay green: `src/app/_frontend/readerServerAdapter.reads.test.ts`, `src/app/app-items.mark.test.ts`, `src/app/app-save.reads.test.ts`, `src/lib/pollFeedsReads.test.ts`, and `src/lib/updateUnackedSave.test.ts`. Preserving `init.headers` (such as `Content-Type: application/json`) on `PATCH`/`POST` calls and keeping `db.as(user)` unaffected are required.
- **Do not touch:** `src/app/_frontend/readerServerAdapter.ts`, `src/lib/scopeRefresh.ts`, and `src/lib/updateUnackedSave.ts` (all production paths held under Attacks 1-8 and 12).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-110/repro/vitest.review3.config.ts --root .` (`Break 1` in `docs/reviews/riverbed-110/repro/counting-payload-rest.repro.test.ts` fails red `expected 200 to be 403` on HEAD and must pass green after the fix).

---

### 2. `countingPayload.rest(user)` breaks when called with a `Request` object despite typing as `typeof fetch` — LOW

- **Location:** `src/test/countingPayload.ts:131, 139`
- **Attribution:** Introduced — `git log --oneline --reverse -S'const rest =' bc6cbd3ae1c60095adbcec4b63eb3443419e7a49..HEAD` traces `rest` to `f65ac5d` (`riverbed#110 Stop a refresh, a synced save, Retry and Remove loading records nobody uses`). `rest` did not exist at `$BASE` (`bc6cbd3`).
- **Real-world trigger:** A unit test stubs `globalThis.fetch` with `db.rest(user)` (the exact pattern in `readerServerAdapter.reads.test.ts`) and exercises any client helper or library that passes a `Request` instance to `fetch(req)`. Capped at LOW because `src/test/countingPayload.ts` is a test-only helper with no production user path and no current caller passes a `Request` object. Upgrade to MEDIUM if any test stubs `fetch` with `db.rest` for code that calls `fetch(new Request(...))`.

**Evidence** — `src/test/countingPayload.ts:131-141`
```ts
  const rest = (user: { id: string; role: string }): typeof fetch => {
    ...
    return (input, init) =>
      handleEndpoints({
        config: payload.config,
        payloadInstanceCacheKey: key,
        request: new Request(new URL(String(input), 'http://localhost'), init),
      })
  }
```

**Failure mode** — Calling `db.rest(FOLLOWER)(new Request('http://localhost/api/saves/save-1?depth=0&select[id]=true', { method: 'DELETE' }))` evaluates `String(input)` to `"[object Request]"`, creating a `GET http://localhost/[object%20Request]` request that drops the original URL, method, headers, and body, returning HTTP `404` and leaving `save-1` undeleted. Proved by `Break 2` in `docs/reviews/riverbed-110/repro/counting-payload-rest.repro.test.ts` (`AssertionError: expected 404 to be 200`).

**Recommended fix** — Construct the cloned `Request` directly from `input` when `input instanceof Request`, using the same `request` builder as Issue 1:
```diff
-        request: new Request(new URL(String(input), 'http://localhost'), init),
+      const request =
+        input instanceof Request
+          ? new Request(input, init)
+          : new Request(new URL(String(input), 'http://localhost'), init)
```

**Remediation brief**
- **Design intent:** `rest(user)` is typed as `typeof fetch` and used to stub `globalThis.fetch`, so it must accept all three `RequestInfo | URL` input forms (`string`, `URL`, and `Request`) while preserving relative URL resolution against `http://localhost` for string paths and keeping `input`'s method, headers, and body when `input` is a `Request`. Passing `(input, init)` to `new Request(input, init)` clones `input` without mutating the caller's `Request` and applies any `init` overrides per the Fetch spec; if `input` had an already-disturbed body stream, `new Request(input, init)` throws a `TypeError` matching standard `fetch`.
- **Full surface:** `src/test/countingPayload.ts:131-141` (fix together with Issue 1 in the same `rest` implementation).
- **Must preserve:** Relative string URLs (`/api/saves/save-1?depth=0&select[id]=true`), `URL` objects, and `init` (`method`, `headers`, `body`, `credentials`) in `src/app/_frontend/readerServerAdapter.reads.test.ts`.
- **Do not touch:** `src/app/_frontend/readerServerAdapter.ts` (held under Attacks 1-4).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-110/repro/vitest.review3.config.ts --root .` (`Break 2` in `docs/reviews/riverbed-110/repro/counting-payload-rest.repro.test.ts` fails red `expected 404 to be 200` on HEAD and must pass green after the fix).

---

### 3. `countingPayload`'s `pick` (used by newly added `deleteOne`) treats exclude-mode `select` as include-mode — LOW

- **Location:** `src/test/countingPayload.ts:36-40, 86`
- **Attribution:** Pre-existing, exposed — `git show bc6cbd3ae1c60095adbcec4b63eb3443419e7a49:src/test/countingPayload.ts` shows `pick` at lines 33-37 already existed on `$BASE` for `find`/`findOne`, and `git log --oneline --reverse -S'deleteOne:' bc6cbd3ae1c60095adbcec4b63eb3443419e7a49..HEAD` shows `f65ac5d` added `deleteOne` calling `pick(row, args.select)`, exposing the same inverted projection on REST/Local deletes.
- **Real-world trigger:** A unit test exercises a query or REST delete/find using Payload's exclude-mode `select` (such as `?select[articleMarkdown]=false` or `{ articleMarkdown: false }`) against `countingPayload`. Capped at LOW because `src/test/countingPayload.ts` is a test-only helper with no production user path and no current test uses exclude-mode `select`. Upgrade to MEDIUM if any test relies on `countingPayload` to assert fields returned by an exclude-mode `select`.

**Evidence** — `src/test/countingPayload.ts:36-40, 81-87`
```ts
const pick = (row: Row, select?: object): Row => {
  const copy = structuredClone(row)
  if (!select) return copy
  return Object.fromEntries(Object.entries(copy).filter(([key]) => key === 'id' || key in select)) as Row
}
```
```ts
    deleteOne: async (args: Args) => {
      commands.push(`delete ${args.collection}`)
      const row = matching(args)[0]
      if (!row) return null
      rows[args.collection] = rows[args.collection].filter((other) => other !== row)
      return pick(row, args.select)
    },
```

**Failure mode** — Calling `DELETE /api/saves/save-1?depth=0&select[articleMarkdown]=false` through `db.rest(FOLLOWER)` passes `select: { articleMarkdown: false }` to `deleteOne`. Because `'articleMarkdown' in select` is `true`, `pick` drops every other field (`why`, `user`, `item`, `renderedMarkdown`, `suggestedFilename`, `syncError`) and returns only `{ id, articleMarkdown }`; Payload's `afterRead` then strips `articleMarkdown`, leaving `doc` with only `id` and schema-default fields (`articlePending`, `refusedPolls`). Proved by `Break 3` in `docs/reviews/riverbed-110/repro/counting-payload-rest.repro.test.ts` (missing `why`, `suggestedFilename`, `syncError`).

**Recommended fix** — Match Payload's `getSelectMode` (`node_modules/payload/dist/utilities/getSelectMode.js`: exclude mode if any entry is `false`, else include mode):
```diff
-const pick = (row: Row, select?: object): Row => {
+const pick = (row: Row, select?: Record<string, unknown>): Row => {
   const copy = structuredClone(row)
   if (!select) return copy
-  return Object.fromEntries(Object.entries(copy).filter(([key]) => key === 'id' || key in select)) as Row
+  const exclude = Object.values(select).some((value) => value === false)
+  return Object.fromEntries(
+    Object.entries(copy).filter(([key]) =>
+      key === 'id' || (exclude ? select[key] !== false : Boolean(select[key])),
+    ),
+  ) as Row
 }
```

**Remediation brief**
- **Design intent:** `countingPayload`'s in-memory adapter models Payload's field projection on `find`, `findOne`, and `deleteOne` so unit tests can assert which fields a query loads and returns (`db.loaded` and REST `doc`). Payload's `getSelectMode` treats a `select` object as exclude-mode whenever any value is `false` (returning all fields except those set to `false`, always keeping `id`) and as include-mode otherwise (returning only `id` plus truthy selected keys, including empty `{}` returning only `id`). Note that nested object selects on groups/blocks are still flat-keyed here; if a future test uses nested exclude selects, it will need recursive handling matching `buildProjectionFromSelect`.
- **Full surface:** `src/test/countingPayload.ts:36-40` (shared by `read` at line 52 for `find`/`findOne`, and `deleteOne` at line 86) and `Args['select']` type at line 48 (`select?: Record<string, unknown>`).
- **Must preserve:** Include-mode `select` (`{ id: true }`, `{ feed: true, folder: true }`, `{ guidHash: true, title: true, publishedAt: true }`), empty `{}` returning `{ id }`, `undefined` returning the full row, and `db.loaded` field tracking in `src/app/app-items.mark.test.ts`, `src/app/app-save.reads.test.ts`, `src/lib/pollFeedsReads.test.ts`, `src/lib/updateUnackedSave.test.ts`, and `src/app/_frontend/readerServerAdapter.reads.test.ts`.
- **Do not touch:** `src/test/evaluateWhere.ts` (correctly throws on unmodelled operators per `.claude/rules/no-test-database.md`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-110/repro/vitest.review3.config.ts --root .` (`Break 3` in `docs/reviews/riverbed-110/repro/counting-payload-rest.repro.test.ts` fails red on HEAD with missing `why`/`suggestedFilename`/`syncError` and must pass green after the fix).

## Reviewed and Dismissed

- held: Attack 1 (`clearSaveSyncError('')` and `deleteSave('')` against Payload REST) — both hit Payload's collection-level handler without a `where` clause, answered HTTP `400`, left all seeded saves untouched, and swallowed the error cleanly.
- held: Attack 2 (rich 60 KB save Retry/Remove via `countingPayload.rest`) — `clearSaveSyncError` returned <200 B `{ doc: { id: 'save-1' } }`, preserved all 60 KB markdown and metadata fields, left sibling saves untouched, and ran only `['find saves', 'find payload-locked-documents']`; `deleteSave` returned <200 B `{ doc: { id: 'save-1' } }` with the same reads; admin and stranger attempts both returned `403` and left `save-1` intact.
- held: Attack 3 (concurrent `Promise.all([clearSaveSyncError, deleteSave])` and double `deleteSave`) — all calls resolved `undefined` with no unhandled rejection, deleted only the target save, and left sibling saves intact.
- held: Attack 4 (failure paths: 500 HTML, 401 JSON, 404, and rejected `fetch`) — both `clearSaveSyncError` and `deleteSave` swallowed every failure and resolved `undefined`.
- held: Attack 5 (`updateUnackedSave` with `{ syncError }` and `{ ackedAt }` patches, admin/stranger/unauthenticated `req`, empty/missing ID, already-acked save, and `forceOwnUser` / `constrainSaveItem` hooks under `depth: 0`) — unacked updates performed only `['find saves', 'find saves']` and preserved 60 KB fields; already-acked performed `['find saves']` with no write; admin, stranger, unauthenticated, and empty/missing IDs returned `false`; `forceOwnUser` kept `user: 'follower'` and `constrainSaveItem` threw 403 on an unreadable item.
- held: Attack 6 (`updateUnackedSave` when `db.updateOne` throws after `findByID` succeeds) — rejected with the database error rather than silently returning `true`.
- held: Attack 7 (`runScopeRefresh` with one throwing feed read, one dangling `NotFound` subscription, and one healthy feed) — healthy feed still fetched and stored its new item, `db.reads()` contained zero `find domains`, status was `'failed'` when the DB throw occurred and `'ok'` when only `NotFound` occurred.
- held: Attack 8 (`runScopeRefresh` with 6 feeds exceeding `SCOPE_REFRESH_CONCURRENCY` = 4, including Reddit and domain-less feeds, plus empty scope) — all 5 non-Reddit feeds fetched once each, Reddit skipped without fetch, zero `find domains`, and empty scope returned `{ status: 'ok', feeds: 0, newItems: 0 }` with `['find subscriptions']`.
- held: Attack 12 (mutation check of the branch's three read tests) — omitting `depth: 0` on `scopeRefresh`'s `findByID` adds `find domains` (tripping `pollFeedsReads.test.ts`); omitting `depth: 0` on `updateUnackedSave`'s `update` adds `find users`, `find subscriptions`, `find items` (tripping `updateUnackedSave.test.ts`); omitting `?depth=0&select[id]=true` on `saveRoute` returns the full save doc (tripping `readerServerAdapter.reads.test.ts`).
- cleared: Cleared A (`src/app/_frontend/readerServerAdapter.ts:371`) — URL-meta characters (`?`, `#`) in `saveId` cannot be produced by MongoDB ObjectIds (`[0-9a-f]{24}`), and the same unencoded interpolation already existed at `$BASE` and across `src/app/_frontend/readerRoutePaths.ts`.
- cleared: Cleared B (`src/app/app-outbox.$id.ack.ts:17`, `src/app/app-outbox.$id.error.ts:34`) — both callers of `updateUnackedSave` consume only its boolean `found` return value and never inspect the updated document.
- cleared: Cleared C (`src/lib/updateUnackedSave.ts:24-33`) — adding `depth: 0` to `payload.update` does not alter or widen the pre-existing `findByID`-then-`update` sequence.
- cleared: Cleared D (`src/lib/pollFeeds.ts:51-62`, `src/lib/storeFeedItem.ts:58-98`) — `FeedForFetch` and `storeFeedItem` consume only `id`, `canonicalUrl`, `url`, `etag`, `lastModified`, and `title`, never `feed.domain`.

## Verdict

Ready to open PR with follow-ups — **0 CRITICAL, 0 HIGH, 0 MEDIUM, 3 LOW**. Zero merge blockers: all production changes held under execution, and the 3 LOW breaks are isolated to the shared test helper `src/test/countingPayload.ts` and can be addressed as follow-ups.
