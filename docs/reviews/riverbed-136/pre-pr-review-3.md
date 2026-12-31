# Pre-PR review: riverbed#136 Recently Read reads its 100 rows from the index (adversarial)

**Branch:** `riverbed-136-recently-read-index` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `2a66fd77528582952e3892e4334ff0091e75db05` (`riverbed#136 pre-PR review 2`), clean working tree (0 uncommitted files, 0 untracked files at start), 10 files total, +728 / −61
**Reviewed against:** `nick-vogel/riverbed#136` ("Recently Read sorts the whole read history to show 100 rows"), `docs/specs/riverbed-reader-v3.md` AC 5, `CLAUDE.md`, and `.claude/rules/no-test-database.md`
**Date:** 2026-12-30
**Reviewer:** Gemini Neon (high reasoning), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Working surface & commit range | `review-source`, `git diff --stat` / `--name-status` / `git log --oneline` from `583bf35` to `2a66fd7` | Clean tree at start; 10 files (+728 / −61), 5 commits (`e70d595`, `3c16b9b`, `095a5e2`, `016be0f`, `2a66fd7`) |
| Typecheck & typed lint | `pnpm typecheck` (`tsc --noEmit`) and `pnpm lint` (`eslint .`) | **Pass** (0 errors) |
| Unit test suites | `pnpm exec vitest run src/lib/ src/app/app-reader.recently-read.test.ts src/app/app-reader.projections.test.ts src/app/app-items.mark-all.test.ts src/functions/readerBootstrap.functions.test.ts` | **Pass** (83 files, 1,176 tests) |
| Attack 1: `scripts/gate-recently-read.mjs` profiler isolation & cleanup on aborted run / pre-existing profiling | Executed `node docs/reviews/riverbed-136/repro/review-3.repro.mjs` running the gate's profiler block against a throwaway DB on local MongoDB `127.0.0.1:27019` | **Broke** (4/4 assertions failed red: leftover `system.profile` and pre-existing `profile: 2` both produce `stateReads.length === 2`; error in `rr2` skips `system.profile.drop()` and `mongo.close()`) |
| Attack 2: MongoDB index plan & key-scan scaling across history sizes and `readAt: null` ratios (`newestReads`) | Executed real Mongoose + MongoDB 8 explain/profiler probes on a throwaway DB with all five `ItemStates` indexes (25,668 read + 5,000 null; 50 read + 5,000 null; 0 read + 5,000 null + 1,000 missing; 5,000 read + 150 batch + 10,000 null) | **Held** (`LIMIT <- PROJECTION_COVERED <- IXSCAN(user_1_readAt_1_item_1)`, `totalDocsExamined: 0`, `totalKeysExamined`: 100 / 52 / 2 / 100) |
| Attack 3: End-to-end real Payload + MongoDB execution on 120-item tied batch, `pagination: false` limit, tenancy, and projection (`Route` `GET`) | Executed `Route` `GET` against real `getPayload` + `mongooseAdapter` with 120 tied items and 500 `readAt: null` rows | **Held** (returned 100 items in exact `readAt DESC, item DESC` order, excluded `extractedHtml` from projection and response, enforced `ownerOnly` for admin and `canReadItem` for unsubscribed feeds, covered `IXSCAN` with 100 keys / 0 docs) |
| Attack 4: Empty read history (`states = []`) calling `where: { id: { in: [] } }` (`Route` `GET`) | Executed against real Payload + MongoDB and Drizzle `parseParams` | **Held** (HTTP 200 `{ ok: true, items: [] }`; Mongo queried `_id: { $in: [] }`, Drizzle compiled `WHERE false`) |
| Attack 5: Response contract parity with `$BASE` across optional fields, untitled feeds, and deleted feeds (`Route` `GET`) | Executed against real Payload + MongoDB with normal, untitled-feed, and deleted-feed items | **Held** (exact 8 keys matching `$BASE`, ISO string `readAt`, `null` for absent `summary`/`publishedAt`, `feed.url` fallback, `''` / `'Unknown feed'` for deleted feed) |
| Attack 6: Corrupted `item-states` doc with `item: null` in MongoDB (`newestReads`) | Inserted `{ user, item: null, readAt }` directly into MongoDB ahead of 100 valid rows and called `Route` `GET` | **Held** (dropped cleanly before `payload.find`, HTTP 200 with 99 items, no `CastError`) |
| Attack 7: Failure path propagation on 401 auth and DB errors (`Route` `GET`) | Executed `Route` `GET` with 401 `Response`, rejecting `model.find().lean()`, and rejecting `payload.find('items')` | **Held** (401 passed through; both DB errors rejected rather than returning `{ ok: true, items: [] }`) |
| Attack 8: Non-Mongo / Postgres Drizzle fallback query generation (`newestReads` & `Route` `GET`) | Executed `@payloadcms/drizzle` `buildOrderBy` and `parseParams` on Postgres `item_states` and `items` table schemas | **Held** (`sort: ['-readAt', '-item']` compiled to `"item_states"."read_at" desc, "item_states"."item_id" desc, "item_states"."created_at" desc`; `id in ['42', '43']` compiled to `"items"."id" in ($1, $2)`) |
| Attack 9: `payloadStandIn` sort validation on empty store & unmodelled operator rejection (`newestFirst`) | Executed `payloadStandIn` with invalid sort on empty store and reviewed `payloadStandIn.test.ts` | **Held** (`newestFirst` rejected invalid sorts even on empty store; null/missing tiebreak values sorted last) |
| Attack 10: Non-24-hex `user.id` passed to `new model.base.Types.ObjectId(user.id)` (`newestReads`) | Code trace of `src/collections/Users/index.ts`, `src/lib/dbAdapterChoice.ts`, and `@payloadcms/drizzle` | **Cleared** (`Users` has no custom ID field; `payload.db.collections` only exists under `mongooseAdapter` where `user.id` is always a 24-hex ObjectId) |
| Attack 11: Concurrency / TOCTOU between `newestReads` and `payload.find('items')` (`Route` `GET`) | Code trace of `src/app/app-reader.recently-read.ts:57-91` and `$BASE` | **Cleared** (no shared mutable state; deleted/unsubscribed items between the two reads are dropped by `itemById.get(itemId)`, matching `$BASE`'s `depth: 2` window) |
| Attack 12: Spec & repo-rule promises (`riverbed#136`, `riverbed-reader-v3.md`, `CLAUDE.md`, `no-test-database.md`) | Read diff against issue #136 ACs, `CLAUDE.md`, `ItemStates.ts`, `check-indexes.mjs`, and `.claude/rules/no-test-database.md` | **Cleared** (all ACs, `WHAT THIS CANNOT OBSERVE.` headers, `overrideAccess: false` + `req`, and `void`/`eslint-disable` policies hold) |

**Overall:** The production route (`src/app/app-reader.recently-read.ts`), the Drizzle fallback, and the test stand-in (`src/lib/__fixtures__/payloadStandIn.ts`) held under every executed attack, including real Payload + MongoDB runs over 25,668-row histories and 120-item tied batches. One **LOW** break was proved by execution in the new MongoDB profiler block of `scripts/gate-recently-read.mjs`: it does not isolate prior `system.profile` entries and leaves `system.profile.drop()` and `mongo.close()` outside `finally`, so an interrupted run or a database with profiling already active causes assertion `(5c)` (`stateReads.length === 1`) to fail with a false negative. There are **0 CRITICAL, 0 HIGH, and 0 MEDIUM** breaks.

## Confirmed Issues

### 1. `gate-recently-read.mjs` profiler block does not isolate prior `system.profile` rows and skips cleanup on throw — LOW
- **Location:** `scripts/gate-recently-read.mjs:207-222`
- **Attribution:** Introduced by this branch in `e70d595` (`riverbed#136 Recently Read reads its 100 rows from the index`). Verified via `git show 583bf35c8faceded51f2907718fdec8a04cb1cab:scripts/gate-recently-read.mjs | grep -n "system.profile"` (no matches) and `git log --oneline --reverse -S'system.profile' 583bf35..2a66fd7` (first appears in `e70d595`).
- **Real-world trigger:** Two developer/lane paths hit this directly: (1) a run of `node scripts/gate-recently-read.mjs` fails or is interrupted while `GET /app-reader/recently-read` is executing (for example, a transient 502/HTML error causes `.json()` to throw inside `try` after Mongo ran the `item-states` query); `finally` resets `profile` to `0` but never drops `system.profile` and never closes `mongo`, so every subsequent run on that lane database sees `stateReads.length >= 2` and fails `(5c)` until `system.profile` is dropped manually; (2) if the database already has Mongo profiling enabled (`profileLevel` is `2`, or `1` with slow queries — the case lines 209 and 221 explicitly branch on `if (profileLevel === 0)` to preserve), line 159's own `GET /app-reader/recently-read` is already recorded in `system.profile`, so line 216's unfiltered query returns `stateReads.length >= 2` and fails `(5c)` on the first run. Rated **LOW** because this is confined to a local verification gate script, has no production or user impact, and clean runs on a default `profile: 0` database pass.

**Evidence** — `scripts/gate-recently-read.mjs:207-222`
```js
const mongo = await new MongoClient(MONGO).connect()
const db = mongo.db()
const { was: profileLevel } = await db.command({ profile: 2 })
let rr2
try {
  rr2 = await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())
} finally {
  await db.command({ profile: profileLevel })
}
const stateReads = await db
  .collection('system.profile')
  .find({ ns: `${db.databaseName}.item-states`, op: 'query', 'command.limit': 100 })
  .toArray()
// Left behind, it would answer for the next run too.
if (profileLevel === 0) await db.collection('system.profile').drop()
await mongo.close()
```

**Failure mode** — Any pre-existing `{ ns: '<db>.item-states', op: 'query', 'command.limit': 100 }` entry in `system.profile` (from a prior failed run at `profileLevel === 0`, or from line 159 when `profileLevel > 0`) causes `stateReads.length` to be `2` instead of `1`, failing assertion `(5c)` (`stateReads.length === 1 && stateReads[0].keysExamined <= 101 && !stateReads[0].hasSortStage`) on a healthy server. In addition, when `ctx.request.get(...).then((r) => r.json())` rejects, lines 221–222 are bypassed, leaving `system.profile` behind on the lane database and leaving the `MongoClient` socket open. Proved by `node docs/reviews/riverbed-136/repro/review-3.repro.mjs` (4/4 checks fail red on `HEAD`).

**Recommended fix** — Check the current profiling level with `profile: -1` first, drop any leftover `system.profile` when `profileLevel === 0` (matching `scripts/gate-outbox-render.mjs:145-147` and `scripts/gate-probe.mjs:543-546`), capture the latest pre-existing matching entry's Mongo-clock `ts` when `profileLevel !== 0` (avoiding host-vs-container clock skew), and put both the `profileLevel === 0` drop (ignoring `NamespaceNotFound` so it never masks an earlier error) and `mongo.close()` in the outer `finally`:
```diff
-const mongo = await new MongoClient(MONGO).connect()
-const db = mongo.db()
-const { was: profileLevel } = await db.command({ profile: 2 })
-let rr2
-try {
-  rr2 = await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())
-} finally {
-  await db.command({ profile: profileLevel })
-}
-const stateReads = await db
-  .collection('system.profile')
-  .find({ ns: `${db.databaseName}.item-states`, op: 'query', 'command.limit': 100 })
-  .toArray()
-// Left behind, it would answer for the next run too.
-if (profileLevel === 0) await db.collection('system.profile').drop()
-await mongo.close()
+const mongo = await new MongoClient(MONGO).connect()
+const db = mongo.db()
+const profileQuery = { ns: `${db.databaseName}.item-states`, op: 'query', 'command.limit': 100 }
+let profileLevel
+let rr2
+let stateReads = []
+try {
+  const { was } = await db.command({ profile: -1 })
+  profileLevel = was
+  if (profileLevel === 0) await db.collection('system.profile').drop().catch(() => {})
+  const prior =
+    profileLevel === 0
+      ? []
+      : await db.collection('system.profile').find(profileQuery).project({ ts: 1 }).sort({ ts: -1 }).limit(1).toArray()
+  await db.command({ profile: 2 })
+  try {
+    rr2 = await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())
+  } finally {
+    await db.command({ profile: profileLevel })
+  }
+  stateReads = await db
+    .collection('system.profile')
+    .find({ ...profileQuery, ...(prior[0]?.ts ? { ts: { $gt: prior[0].ts } } : {}) })
+    .toArray()
+} finally {
+  if (profileLevel === 0) await db.collection('system.profile').drop().catch(() => {})
+  await mongo.close()
+}
```

**Remediation brief**
- **Design intent:** `scripts/gate-recently-read.mjs` uses MongoDB's database profiler to prove that the single `GET /app-reader/recently-read` call at line 212 issues exactly one `item-states` `limit: 100` query that examines at most 101 index keys with no in-memory sort stage. When profiling was off (`profileLevel === 0`), the gate must leave no `system.profile` collection behind even if the request throws, and must clear any stale `system.profile` from an earlier aborted run before profiling starts. When profiling was already active (`profileLevel !== 0`), the gate must preserve both the profiling level and the existing `system.profile` collection while excluding earlier matching entries (including line 159's own `GET /app-reader/recently-read`) using MongoDB's own `ts` field rather than Node's clock. If `db.command({ profile: -1 })` itself throws, `profileLevel` remains `undefined` so `finally` skips dropping `system.profile` and still closes `mongo`; catching errors on `drop()` prevents `NamespaceNotFound` from masking the real failure when `rr2` threw before any query hit Mongo.
- **Full surface:** `scripts/gate-recently-read.mjs:206-222` (only this profiler block; sibling profiler gates `scripts/gate-outbox-render.mjs:145-156`, `scripts/gate-probe.mjs:542-562`, and `scripts/gate-probe-index.mjs:130-145` already drop before starting or filter by `ts`).
- **Must preserve:** Assertion `(5c)` (`scripts/gate-recently-read.mjs:227-231`) still checks `stateReads.length === 1 && stateReads[0].keysExamined <= 101 && !stateReads[0].hasSortStage`; profiling level is always restored to its prior value (`profileLevel`); `system.profile` is not dropped when `profileLevel !== 0`; `rr2` remains available to assertions `(5b)` and `(6)` below line 223.
- **Do not touch:** `src/app/app-reader.recently-read.ts` (all route attacks held/cleared), `src/lib/__fixtures__/payloadStandIn.ts` (held), and `docs/specs/riverbed-reader-v3.md` (cleared).
- **Proof:** `node docs/reviews/riverbed-136/repro/review-3.repro.mjs` (fails 4/4 on `HEAD` `2a66fd7`, must pass 4/4 after the fix; requires local MongoDB on `127.0.0.1:27019` and uses a disposable database dropped in `finally`).

## Reviewed and Dismissed

- held: MongoDB index plan and key-scan scaling across history sizes and `readAt: null` ratios (`src/app/app-reader.recently-read.ts:20-26`) — ran Mongoose + MongoDB 8 explain/profiler probes on a throwaway DB with all five `ItemStates` indexes across 25,668 read + 5,000 null rows (`100` keys, `0` docs), 50 read + 5,000 null (`52` keys, `0` docs), 0 read + 5,000 null + 1,000 absent (`2` keys, `0` docs), and 5,000 read + 150 tied batch + 10,000 null (`100` keys, `0` docs), all `LIMIT <- PROJECTION_COVERED <- IXSCAN(user_1_readAt_1_item_1)`.
- held: End-to-end real Payload + MongoDB execution on 120-item tied batch, `pagination: false` limit, tenancy, and projection (`src/app/app-reader.recently-read.ts:19-97`) — ran `Route` `GET` against real `getPayload` + `mongooseAdapter`; returned exactly 100 items in `readAt DESC, item DESC` order, excluded `extractedHtml` from the `items` projection and response, enforced `ownerOnly` for admin and `canReadItem` for unsubscribed feeds, and executed a covered `IXSCAN` (`100` keys, `0` docs, no sort).
- held: Empty read history (`states = []`) calling `where: { id: { in: [] } }` (`src/app/app-reader.recently-read.ts:57-72`) — ran against real Payload + MongoDB (HTTP 200 `{ ok: true, items: [] }`, Mongo `_id: { $in: [] }`) and Drizzle `parseParams` (compiled to `WHERE false`); no error or data leak.
- held: Response contract parity with `$BASE` across optional fields, untitled feeds, and deleted feeds (`src/app/app-reader.recently-read.ts:73-91`) — ran against real Payload + MongoDB; response contains the exact 8 fields (`id`, `title`, `summary`, `url`, `publishedAt`, `readAt`, `feedId`, `feedTitle`) with ISO string `readAt`, `null` for absent `summary`/`publishedAt`, `feed.url` fallback on untitled feeds, and `''` / `'Unknown feed'` on deleted feeds.
- held: Corrupted `item-states` document with `item: null` in MongoDB (`src/app/app-reader.recently-read.ts:42`) — inserted `{ user, item: null, readAt }` ahead of 100 valid rows and called `Route` `GET` against real Payload + MongoDB; dropped cleanly before `payload.find`, returning HTTP 200 with 99 items and no `CastError`.
- held: Failure path propagation on 401 auth and DB errors (`src/app/app-reader.recently-read.ts:52-72`) — ran `Route` `GET` with a 401 `Response` and rejecting `model.find().lean()` / `payload.find('items')`; 401 passed through untouched and DB rejections propagated without collapsing to `{ ok: true, items: [] }`.
- held: Non-Mongo / Postgres Drizzle fallback query generation (`src/app/app-reader.recently-read.ts:29-40, 58-72`) — ran `@payloadcms/drizzle` `buildOrderBy` and `parseParams` against Postgres `item_states` and `items` table schemas; `sort: ['-readAt', '-item']` compiled to `"item_states"."read_at" desc, "item_states"."item_id" desc, "item_states"."created_at" desc` and `id in ['42', '43']` compiled to `"items"."id" in ($1, $2)`.
- held: Stand-in sort validation on empty store and unmodelled operator rejection (`src/lib/__fixtures__/payloadStandIn.ts:107-121, 202-212`) — ran `payloadStandIn` on empty store with invalid sort `{ readAt: 1 }` and verified rejection (`unmodelled sort`), alongside `payloadStandIn.test.ts` (6/6 passing).
- cleared: `src/app/app-reader.recently-read.ts:23`, `new model.base.Types.ObjectId(user.id)` with a non-24-hex `user.id` — `src/collections/Users/index.ts` defines no custom ID field, so under `mongooseAdapter` (the only adapter where `payload.db.collections['item-states']` exists) `user.id` is always a 24-hex ObjectId string; under `vercelPostgresAdapter`, `payload.db.collections` is undefined and `newestReads` uses the `payload.find` fallback.
- cleared: `src/app/app-reader.recently-read.ts:57-91`, concurrency / TOCTOU between `newestReads` and `payload.find('items')` — `GET` holds no shared mutable state across concurrent requests, and any item deleted or feed unsubscribed between the two queries is dropped by `itemById.get(itemId)`, matching `$BASE`'s `depth: 2` populate window.
- cleared: `docs/specs/riverbed-reader-v3.md:129-140`, `src/collections/ItemStates.ts:40-43`, `src/app/app-reader.recently-read.test.ts:9-11`, `src/lib/__fixtures__/payloadStandIn.test.ts:6-7`, spec and repo-rule promises — AC 5 states the new tiebreak (line 315 is a dated `2026-07-22` historical review-log entry), `ItemStates` has no `afterRead` hooks and already indexes `{ user, readAt, item }`, both test files include `WHAT THIS CANNOT OBSERVE.` naming `scripts/gate-recently-read.mjs`, and the diff introduces zero `void` or `eslint-disable` sites.

## Verdict
**Ready to merge with 1 LOW follow-up** (0 CRITICAL, 0 HIGH, 0 MEDIUM, 1 LOW). No merge blockers; Finding 1 (`scripts/gate-recently-read.mjs` profiler isolation and `finally` cleanup) is a LOW follow-up.
