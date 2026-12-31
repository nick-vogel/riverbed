# Pre-PR review: riverbed#136 Recently Read reads its 100 rows from the index

**Branch:** `riverbed-136-recently-read-index` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `e70d5954b002106629e6eee87fec76321adcf58d` (`riverbed#136 Recently Read reads its 100 rows from the index`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc and its repro), 5 files total, +293 / −61
**Reviewed against:** `nick-vogel/riverbed#136` ("Recently Read sorts the whole read history to show 100 rows"), `docs/specs/riverbed-reader-v3.md` (AC 5), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and global review rules (`comments-must-be-load-bearing`, `tests-state-a-rule`, `leave-the-code-better`, `tests-can-go-red`, `whole-surface-of-a-change`, `test-every-fallback-path`, `nearest-in-repo-precedent`)
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Working surface & commit range | `git diff --stat` / `--name-status` / `git log --oneline` from `583bf35c8faceded51f2907718fdec8a04cb1cab` to `e70d5954b002106629e6eee87fec76321adcf58d`; SHAs verified with `git cat-file -t` | Clean tree before doc write; 5 files (+293 / −61), 1 commit (`e70d595`) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | **Pass** (0 errors) |
| Typed lint & `void` / `eslint-disable` / em-dash policy | `pnpm lint` (`eslint .`) + filtered added-line diff scan over `src/` and `scripts/` | **Pass** (0 lint errors; 0 `void`, 0 `eslint-disable`, 0 em-dashes in added `src/` and `scripts/` lines) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | **Pass** (all 3 exit 0) |
| Targeted & full unit test suites | `pnpm exec vitest run src/app/app-reader.recently-read.test.ts` and `pnpm exec vitest run` | **Pass** (11/11 targeted; 167 files, 2,370 tests full suite) |
| Payload & Mongoose internals | Read `src/collections/ItemStates.ts`, `src/collections/Items.ts`, `src/access/roles.ts`, `src/access/subscribed.ts`, `src/fields/ownerField.ts`, `@payloadcms/db-mongodb/dist/{find,queries/buildSortParam,queries/sanitizeQueryValue}.js`, `@payloadcms/drizzle/dist/queries/{buildOrderBy,operatorMap}.js`, `mongoose-paginate-v2/dist/index.js` | Confirmed `{ user, readAt, item }` index exists, `ItemStates` read access is `ownerOnly` with no `afterRead` hooks, `payload.db.collections` is absent on Drizzle/Postgres, `pagination: false` skips counting, and `buildSortParam` appends `-createdAt` |
| Phase 4.5 base-checkout test oracle | Ran `src/app/app-reader.recently-read.test.ts` in `mktemp -d` against `git show 583bf35:src/app/app-reader.recently-read.ts` (no `git worktree add` per non-Claude reviewer rules) | 5/11 failed red at `$BASE`, 6/11 passed green (all 6 verified as valid regression/tenancy/null-item guards; 0 removal tests) |
| Phase 5 mutation & stand-in repro | Mutated `src/app/app-reader.recently-read.ts:24` in `mktemp -d` to `.sort({ readAt: 1, item: 1 })` against `app-reader.recently-read.test.ts`; preserved stand-in repro at `docs/reviews/riverbed-136/repro/review-1.repro.test.ts` | Confirmed Finding 1 (**MEDIUM**): all 11 tests passed green on inverted `.sort({ readAt: 1, item: 1 })`; both repro cases (`Finding 1a`, `Finding 1b`) fail red on HEAD |
| Live Mongo / Playwright gate (`scripts/gate-recently-read.mjs`) | Not run locally (requires running lane dev server with `ALLOW_LOOPBACK_FETCH=1`, Mailpit, and MongoDB; infrastructure not started per review rules) | Not run locally; must be confirmed green in the lane before merge |

**Overall:** The core change in `src/app/app-reader.recently-read.ts` is sound: it queries `item-states` backwards over the existing `{ user, readAt, item }` index with `{ user: ObjectId, readAt: { $ne: null } }`, `.sort({ readAt: -1, item: -1 }).limit(100)`, preserves owner scoping and Payload `overrideAccess: false` item loading with the exact existing response shape, keeps the non-Mongo Local API fallback, and updates `docs/specs/riverbed-reader-v3.md` cleanly. However, one introduced **MEDIUM** defect was proved by execution: the new `sort` handler in `src/lib/__fixtures__/payloadStandIn.ts` ignores sort direction values completely (violating `.claude/rules/no-test-database.md` and `tests-can-go-red`), so inverting `.sort({ readAt: -1, item: -1 })` to `.sort({ readAt: 1, item: 1 })` still passes all 11 unit tests, and its comparator mis-sorts `null` ahead of valid ObjectIds. Two **LOW** issues were also found: `scripts/gate-recently-read.mjs` leaves `system.profile` vulnerable to stale entries or skipped cleanup on error (departing from `gate-outbox-render.mjs` and `gate-probe-index.mjs`), and one JSDoc sentence in `app-reader.recently-read.ts` misstates why `payload.find` cannot serve the query. Fix Finding 1 before opening the PR, and confirm `node scripts/gate-recently-read.mjs` plus the before/after query measurement required by issue #136 AC 6.

## Approach decisions

- **Direct Mongoose read with Local API fallback (`newestReads`):** Mirrors `src/lib/unreadSummary.ts` (`readActedItemIds`) and `src/lib/bulkItemStates.ts`: reads `item-states` through `payload.db.collections['item-states']` with `model.base.Types.ObjectId` when the Mongoose adapter is active, and falls back to `payload.find` with `overrideAccess: false, req` otherwise; items always load through `payload.find` with `overrideAccess: false, req`.
- **Fail-closed stand-in query evaluation (`payloadStandIn.ts`):** Every clause evaluator in `payloadStandIn.ts` (`matchesWhere`, `matchesMongo`, `runPipeline`, `project`) throws `unmodelled ...` on any operator, projection, or sort direction it does not explicitly model (`.claude/rules/no-test-database.md`), and compares nullable values with `?? ''` so `null`/`undefined` sort last in descending order (`compare` at `:159`).

## Confirmed Issues

### 1. `payloadStandIn` ignores sort direction values and sorts `null` ahead of ObjectIds on descending tiebreaks — MEDIUM
- **Location:** `src/lib/__fixtures__/payloadStandIn.ts:106-110, 191-198`
- **Attribution:** Introduced by `e70d595` (`riverbed#136 Recently Read reads its 100 rows from the index`). Verified with `git show 583bf35:src/lib/__fixtures__/payloadStandIn.ts`: neither `newestFirst` nor `.sort(...)` on `item-states.find` existed at `$BASE`.
- **Real-world trigger:** Any developer or CI run relying on `src/app/app-reader.recently-read.test.ts` to verify Mongo sort order on `GET /app-reader/recently-read`. Because `payloadStandIn` casts its stand-in `as unknown as Payload` (`:212`), Mongoose's `sort` accepts `1` or `-1` at compile time, and at runtime `sort` drops the direction values and only forwards `Object.keys(order)` to `newestFirst`. Violates `.claude/rules/no-test-database.md` ("reads a query through an evaluator that silently accepts an operator it does not model") and `tests-can-go-red`.

**Evidence** — `src/lib/__fixtures__/payloadStandIn.ts:106-110` and `:191-200`:
```ts
/** A Mongo sort where every key is descending. Ids and dates only, so their text sorts as they do. */
const newestFirst = (fields: string[]) => (a: Doc, b: Doc) => {
  const differs = fields.find((f) => plain(a[f]) !== plain(b[f]))
  return differs === undefined ? 0 : String(plain(a[differs])) < String(plain(b[differs])) ? 1 : -1
}
```
```ts
                sort: (order: Record<string, -1>) => ({
                  limit: (limit: number) => ({
                    lean: () =>
                      timed(`newest-states(${limit})`, () =>
                        (store['item-states'] ?? [])
                          .filter((d) => matchesMongo(d, filter))
                          .sort(newestFirst(Object.keys(order)))
                          .slice(0, limit)
                          .map((d) => project(d, projection)),
                      ),
                  }),
                }),
```

**Failure mode** — Two concrete failures, both proved by execution:
1. Mutating `src/app/app-reader.recently-read.ts:24` from `.sort({ readAt: -1, item: -1 })` to `.sort({ readAt: 1, item: 1 })` (completely reversing both the primary order and tiebreak) leaves all 11 tests in `src/app/app-reader.recently-read.test.ts` passing (`11 passed (11)`). Calling `.sort({ readAt: 1, item: 1 })` or `.sort({ readAt: -1, item: 1 })` on the stand-in resolves in descending order instead of throwing `unmodelled sort` (`Finding 1a` fails red: `promise resolved "[ { …(2) }, { …(2) } ]" instead of rejecting`).
2. `String(plain(a[differs]))` lacks `?? ''` (unlike `compare` at `:159`), so `null` becomes `'null'` and `undefined` becomes `'undefined'`. Both are lexicographically greater than hex ObjectId strings (`'0'..'f'`) and ISO dates (`'2...'`), sorting `item: null` ahead of valid ObjectIds on a tied `readAt` instead of last as MongoDB does (`Finding 1b` fails red: `expected null to deeply equal ObjectId`).

**Recommended fix** — Validate that `order` is non-empty and every sort direction is `-1` (throwing `unmodelled sort: ...` otherwise, matching `project` at `:99-104`), and coalesce `null`/`undefined` to `''` (matching `compare` at `:159`):
```diff
-const newestFirst = (fields: string[]) => (a: Doc, b: Doc) => {
-  const differs = fields.find((f) => plain(a[f]) !== plain(b[f]))
-  return differs === undefined ? 0 : String(plain(a[differs])) < String(plain(b[differs])) ? 1 : -1
+const newestFirst = (order: Record<string, unknown>) => {
+  const entries = Object.entries(order)
+  if (entries.length === 0 || entries.some(([, dir]) => dir !== -1)) {
+    throw new Error(`unmodelled sort: ${JSON.stringify(order)}`)
+  }
+  const fields = entries.map(([field]) => field)
+  return (a: Doc, b: Doc) => {
+    for (const f of fields) {
+      const x = String(plain(a[f]) ?? '')
+      const y = String(plain(b[f]) ?? '')
+      if (x !== y) return x < y ? 1 : -1
+    }
+    return 0
+  }
 }
```
```diff
-                sort: (order: Record<string, -1>) => ({
+                sort: (order: Record<string, unknown>) => ({
                   limit: (limit: number) => ({
                     lean: () =>
                       timed(`newest-states(${limit})`, () =>
                         (store['item-states'] ?? [])
                           .filter((d) => matchesMongo(d, filter))
-                          .sort(newestFirst(Object.keys(order)))
+                          .sort(newestFirst(order))
                           .slice(0, limit)
                           .map((d) => project(d, projection)),
                       ),
                   }),
                 }),
```

**Remediation brief**
- **Design intent:** `payloadStandIn` models only the exact query shapes and operators the code under test uses and throws `unmodelled ...` on any other, so a widened or inverted query fails loudly in Vitest (`.claude/rules/no-test-database.md`). `newestFirst(order)` runs inside `timed(...)` so invalid sort directions reject `.lean()` just like `matchesMongo` and `project`, and coalesces `null`/`undefined` to `''` so null values sort last in descending order like `compare` (`:159`) and MongoDB.
- **Full surface:** `src/lib/__fixtures__/payloadStandIn.ts:106-110` (`newestFirst`) and `:191-198` (`item-states.find(...).sort(...)`). Verified via `git grep -n "newestFirst\|newest-states" src/`: no other file calls `newestFirst`; `src/app/app-reader.recently-read.ts:24` is the sole production caller (passing `{ readAt: -1, item: -1 }`).
- **Must preserve:** All existing stand-in callers and suites (`src/app/app-reader.recently-read.test.ts`, `src/app/app-reader.projections.test.ts`, `src/lib/unreadSummaryAggregation.test.ts`, `src/app/app-items.mark-all.test.ts`, `src/functions/readerBootstrap.functions.test.ts`). Valid `{ readAt: -1, item: -1 }` sorts over `Date` and `ObjectId` fields must keep identical ordering.
- **Do not touch:** Do not alter `compare` (`:153-163`), `project` (`:99-104`), or `matchesMongo` (`:56-83`), which already enforce `unmodelled` checks and `?? ''` null handling.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-136/repro/review-1.vitest.config.ts --root .` (both `Finding 1a` and `Finding 1b` fail red now and must pass after the fix), followed by `pnpm exec vitest run src/app/app-reader.recently-read.test.ts`.

### 2. `gate-recently-read.mjs` reads `system.profile` without clearing prior entries or scoping to its own request, and skips cleanup on error — LOW
- **Location:** `scripts/gate-recently-read.mjs:206-222`
- **Attribution:** Introduced by `e70d595` (`riverbed#136 Recently Read reads its 100 rows from the index`). Verified with `git show 583bf35:scripts/gate-recently-read.mjs`: `$BASE` did not open `system.profile`.
- **Real-world trigger:** Re-running `node scripts/gate-recently-read.mjs` in a lane database after an earlier interrupted/failed run (or while Mongo profiling is already enabled at level 1 or 2). Because `system.profile` is not dropped before enabling `profile: 2`, `find` carries no `ts` filter, and both `.drop()` and `mongo.close()` sit outside `finally`, a leftover `item-states` `limit: 100` entry from a previous run makes `stateReads.length === 1` fail falsely on a healthy server (or, if a broken route stops sending `limit: 100`, lets a single stale entry pass `(5c)`). Departs from in-repo precedents `scripts/gate-outbox-render.mjs:145-147`, `scripts/gate-probe.mjs:543-546`, and `scripts/gate-probe-index.mjs:132,141` (`nearest-in-repo-precedent`). Rated **LOW** because clean CI/lane runs start without stale `item-states` profiler entries and this affects only the gate script, not production code. (Verified statically against control flow and in-repo precedents; live Mongo execution was not run locally.)

**Evidence** — `scripts/gate-recently-read.mjs:207-222`:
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

**Failure mode** — If `ctx.request.get` throws (or the process exits between `:212` and `:221`), `finally` restores `profileLevel` but skips `.drop()` at `:221` and `mongo.close()` at `:222`, leaking the connection and leaving `system.profile` populated. On the next run (or whenever `profileLevel !== 0` on entry), `:216-219` reads stale `item-states` queries alongside the current run's query and fails `(5c)` on `stateReads.length === 1`.

**Recommended fix** — Mirror `gate-outbox-render.mjs` and `gate-probe-index.mjs`: drop any stale `system.profile` before enabling `profile: 2` when `profileLevel === 0`, filter by `ts` when profiling was already active, and put `system.profile` cleanup and `mongo.close()` inside `finally`:
```diff
 const mongo = await new MongoClient(MONGO).connect()
-const db = mongo.db()
-const { was: profileLevel } = await db.command({ profile: 2 })
 let rr2
+let stateReads = []
 try {
-  rr2 = await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())
-} finally {
-  await db.command({ profile: profileLevel })
+  const db = mongo.db()
+  const { was: profileLevel } = await db.command({ profile: 0 })
+  if (profileLevel === 0) await db.collection('system.profile').drop().catch(() => {})
+  const profileStart = new Date()
+  await db.command({ profile: 2 })
+  try {
+    rr2 = await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())
+  } finally {
+    await db.command({ profile: profileLevel })
+  }
+  try {
+    stateReads = await db
+      .collection('system.profile')
+      .find({
+        ns: `${db.databaseName}.item-states`,
+        op: 'query',
+        'command.limit': 100,
+        ...(profileLevel !== 0 ? { ts: { $gte: profileStart } } : {}),
+      })
+      .toArray()
+  } finally {
+    if (profileLevel === 0) await db.collection('system.profile').drop().catch(() => {})
+  }
+} finally {
+  await mongo.close()
 }
-const stateReads = await db
-  .collection('system.profile')
-  .find({ ns: `${db.databaseName}.item-states`, op: 'query', 'command.limit': 100 })
-  .toArray()
-// Left behind, it would answer for the next run too.
-if (profileLevel === 0) await db.collection('system.profile').drop()
-await mongo.close()
```

**Remediation brief**
- **Design intent:** Profiler-based gate assertions must only observe queries issued by the current request, must restore the database's prior `profileLevel` and drop `system.profile` when profiling was off (using `.catch(() => {})` so a missing collection never masks the original error), and must always close the Mongo client.
- **Full surface:** `scripts/gate-recently-read.mjs:206-222`. No other file shares this helper.
- **Must preserve:** Assertions `(5b)` and `(5c)` at `scripts/gate-recently-read.mjs:224-234`, and preserving a pre-existing `system.profile` when `profileLevel !== 0`.
- **Do not touch:** Do not alter `scripts/gate-outbox-render.mjs`, `scripts/gate-probe.mjs`, or `scripts/gate-probe-index.mjs` (out of scope).
- **Proof:** In a running lane, seed a leftover `system.profile` entry (e.g., enable `profile: 2`, call `/app-reader/recently-read`, reset `profile: 0` without dropping `system.profile`), then run `node scripts/gate-recently-read.mjs`: fails red on `(5c)` (`stateReads.length === 2`) before the fix, passes green after.

### 3. Comment hygiene — LOW (aggregated)
- `src/app/app-reader.recently-read.ts:13-14` — `It asks the model, because Payload's \`exists\` adds an \`$exists\` that makes Mongo fetch every document, and its \`find\` also counts the history.` → `It asks the model, because Payload's \`exists\` adds an \`$exists\` that forces document fetches and its Mongo adapter appends \`-createdAt\` to the sort, which breaks the index order and sorts the whole history.` (`mongoose-paginate-v2/dist/index.js:173-174` already skips counting when `pagination: false` is passed, while `@payloadcms/db-mongodb/dist/queries/buildSortParam.js:116-123` appends `-createdAt` and prevents index-order serving.)

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `newestReads` Mongoose bypass tenancy (`src/app/app-reader.recently-read.ts:20-26`) — cleared: `ItemStates.access.read` is `ownerOnly` (`src/collections/ItemStates.ts:15`, `src/access/roles.ts:34-37`), `ownerField` adds only `access.update` (`src/fields/ownerField.ts:18-24`), and `ItemStates` has no `afterRead` hooks, so filtering by `{ user: new model.base.Types.ObjectId(user.id), readAt: { $ne: null } }` is strictly access-equivalent.
- Mongo `{ user: ObjectId, readAt: { $ne: null } }` with `.sort({ readAt: -1, item: -1 }).limit(100)` and `{ item: 1, readAt: 1, _id: 0 }` — cleared: matches `{ fields: ['user', 'readAt', 'item'] }` (`src/collections/ItemStates.ts:43`) read backwards across `(null, MaxKey]` then `[MinKey, null)` without a blocking sort stage, excludes both `readAt: null` and missing `readAt`, and is covered by the index.
- Non-Mongo adapter fallback (`src/app/app-reader.recently-read.ts:28-40`) — cleared: verified `@payloadcms/drizzle` exposes no `payload.db.collections`, so Postgres falls back to `payload.find` with `overrideAccess: false, req`, `pagination: false`, `depth: 0`, and `sort: ['-readAt', '-item']`, and both `mongo: true` and `mongo: false` branches are exercised in `app-reader.recently-read.test.ts`.
- Item loading, field shape, and projection (`src/app/app-reader.recently-read.ts:59-88`) — cleared: loads items via `payload.find` with `overrideAccess: false, req`, `depth: 1`, `select` excluding `extractedHtml`, `populate: { feeds: { title: true, url: true } }`, preserves `states` order via `states.flatMap`, and drops deleted/unsubscribed items while keeping orphaned-feed items with `feedId: ''` and `feedTitle: 'Unknown feed'`, matching `$BASE` and pinned by `app-reader.projections.test.ts`.
- `docs/specs/riverbed-reader-v3.md:129-140` — cleared: accurately documents the new `readAt` desc then `item` desc tiebreak, the 2026-12-30 change (`riverbed#136`), the index-backed read, and the new `gate-recently-read.mjs` batch check; line 315's mention of the old tiebreak sits in the historical 2026-07-22 Review log and should stay unchanged.
- `scripts/gate-recently-read.mjs:184-204` (`N_BATCH = 120` seeding & AC 6 pager check at `:255`) — cleared: `batchIds` are checked with `precondition(batchIds.every(Boolean))`, sequential `POST /item-states` over `newestFirst` builds `batchStateIds` running opposite to item ids (checked by `precondition`), and AC 6's `ArrowRight` check compares against `rr2.items[1].id`.

## Minor / nits

- `src/app/app-reader.recently-read.ts:58-72` — when `states.length === 0` (a reader with no read history), the route still calls `payload.find({ collection: 'items', where: { id: { in: [] } }, ... })`, running a `subscriptions` access lookup and an empty `items` query before returning `[]`. Safe on both Mongo (`$in: []`) and Drizzle (`inArray(col, [])` emits `false`), so a short-circuit `if (states.length === 0) return Response.json({ ok: true, items: [] })` is optional.

## Test quality

- **Tests added:** 11 test cases in `src/app/app-reader.recently-read.test.ts` (plus updated batch and profiler assertions in `scripts/gate-recently-read.mjs`).
- **Green against `$BASE` (`583bf35`):** 6 of 11 cases passed against `$BASE` (`orders by when an article was read...`, `lists only the signed-in reader’s reads...`, and `drops a read that names no article`, each for `mongo: true` and `mongo: false`); 5 of 11 failed red against `$BASE` (`lists the newest 100 reads...` ×2, `drops a deleted article...` ×2, `reads 100 states from the model...` ×1). All 6 green-at-base cases are justified regression/tenancy/null-item guards for the new Mongoose bypass and two-query split, **except** that the `mongo: true` ordering tests cannot go red on inverted sort direction until Finding 1 is fixed.
- **Tautology shapes / removal tests found:** 0 removal tests; 1 stand-in blind spot (Finding 1: `payloadStandIn`'s `sort` ignores direction values, leaving all 11 tests green if `.sort({ readAt: -1, item: -1 })` is mutated to `.sort({ readAt: 1, item: 1 })`).
- **`.claude/rules/no-test-database.md` compliance:** `src/app/app-reader.recently-read.test.ts:9-11` includes the required `WHAT THIS CANNOT OBSERVE` comment naming `node scripts/gate-recently-read.mjs`, but `src/lib/__fixtures__/payloadStandIn.ts:191-198` fails the rule's unmodelled-operator check (Finding 1).

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, full Vitest suite (167 files / 2,370 tests), `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all pass. Run `node scripts/gate-recently-read.mjs` (and the reader suite) against a live lane server and MongoDB after fixing Finding 1.
- **Commit hygiene:** Fix Finding 1 (and optionally Findings 2–3), then commit `docs/reviews/riverbed-136/pre-pr-review-1.md` and `docs/reviews/riverbed-136/repro/review-1.{repro.test.ts,vitest.config.ts}` with subject `riverbed#136 pre-PR review 1`.
- **Likely reviewer asks:** Include the before/after query time and history size in the PR description per issue #136 AC 6 ("The PR gives the query time before and after with the size of the history it was measured on"), along with the live `gate-recently-read.mjs` pass output.

## Verdict

**Not ready to open a PR.** Gate: fix **Finding 1 (MEDIUM)** in `src/lib/__fixtures__/payloadStandIn.ts` so the stand-in rejects unmodelled sort directions and orders `null` after valid ObjectIds, verify `docs/reviews/riverbed-136/repro/review-1.repro.test.ts` turns red→green, confirm `node scripts/gate-recently-read.mjs` passes against live MongoDB, and include the before/after query timing and history size in the PR description (AC 6). Findings 2 and 3 are **LOW** and may be fixed in the same pass or tracked as follow-ups. Counts: **0 CRITICAL, 0 HIGH, 1 MEDIUM, 2 LOW**.

## Remediation: 2026-12-30

Scope: finding 1. Findings 2 and 3 are LOW and were deferred. The full suite (168 files, 2,376 tests), `pnpm typecheck` and `pnpm lint` passed on the fix. A three-line comment trim in the new test file followed, and the two affected test files and eslint on `src/lib/__fixtures__` passed again after it. `node scripts/gate-recently-read.mjs` was not run.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `095a5e2` | red then green: `pnpm exec vitest run src/lib/__fixtures__/payloadStandIn.test.ts` (6 tests), and the preserved repro (2 tests). With the route's sort changed to `{ readAt: 1, item: 1 }`, 6 of 11 tests in `src/app/app-reader.recently-read.test.ts` fail, where all 11 passed before | 2 lines, the `WHAT THIS CANNOT OBSERVE` note that `.claude/rules/no-test-database.md` requires | proved by execution |
| 2, 3 (LOW) | not worked | | | deferred |

The 5 route tests that still pass on the reversed sort are the `mongo: false` cases, which use the Local API fallback and its own sort.

### Known regressions, deferred
None introduced.
