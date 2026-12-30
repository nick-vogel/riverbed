# Pre-PR review: riverbed#101 Opening a feed loads the reader's whole read history

**Branch:** `riverbed-101-scoped-read` vs `origin/main` (merge-base `ddb148d8616511a3262b5f3f43dc59d02676f056`, `Merge pull request #88 from nick-vogel/riverbed-86-test-purge`)
**Reviewed at:** HEAD `eba1683f29c548bacae4632cd3dcc4ae610cf8ed` (`riverbed#101 Read the history beside the subscriptions when no scope is set`), clean working tree (0 uncommitted files, 0 untracked files at start), 5 files total, +312 / −52
**Reviewed against:** issue `nick-vogel/riverbed#101` ("Opening a feed loads the reader's whole read history"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and global review rules (`tests-can-go-red`, `tests-state-a-rule`, `comments-must-be-load-bearing`, `whole-surface-of-a-change`, `test-every-fallback-path`, `leave-the-code-better`, `nearest-in-repo-precedent`). No prior `pre-pr-review-*.md` docs exist for `#101` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0) |
| Typed lint & `void` / `eslint-disable` / em-dash policy | `pnpm lint` (`eslint .`) + filtered diff scan (`git diff ddb148d \| grep -E '^[+-]' \| grep -vE '^(\+\+\+\|---)'`) + `node scripts/gate-emdash-oracle.mjs` | Pass (exit 0; 0 new `void`, `eslint-disable`, or em-dash lines) |
| Targeted unit suites | `pnpm exec vitest run src/lib/unreadSummaryAggregation.test.ts src/app/app-items.mark-all.test.ts` | Pass (2 files, 25/25 tests, exit 0) |
| Full unit suite | `pnpm exec vitest run` | Pass (167 files, 2,360/2,360 tests, exit 0) |
| Differential check against `$BASE` (`ddb148d`) | Executed Node harness in `mktemp -d` importing `git show ddb148d:src/lib/unreadSummary.ts` beside HEAD across 20 `computeUnreadSummary` scenarios (unscoped, single feed, quiet feed, folder with ties, ungrouped, empty folder, stranger feed, all-in-one folder, `listScope`, zero subscriptions; both `mongo: true` and `mongo: false`) plus `readActedItemIds` (with `readAt` date, `null`, and absent key) | Pass (22/22 byte-identical outputs, `DIVERGENCES=0`) |
| Payload Mongo `{ id: { in: [] } }` translation | Executed `@payloadcms/db-mongodb/dist/queries/parseParams.js` directly on `{ id: { in: [] } }` | Pass (produces `{"_id":{"$in":[]}}`, matching 0 documents) |
| Early `history` rejection propagation when `subscriptions` succeeds | Executed harness with `item-states.find` rejecting at 1ms while `subscriptions` resolves at 15ms | Pass (`outcome=rejected:item-states-boom`, 0 unhandled rejections) |
| Tautology audit — base-checkout oracle (Phase 4.5) | Copied `$BASE`'s `src/lib/unreadSummary.ts` and `src/app/app-items.mark-all.ts` (via `git show`) beside HEAD's tests in `mktemp -d` and ran Vitest (`git worktree add` not used per non-Claude runner rules) | Pass on base-redness (10/10 new tests failed, 15/15 pre-existing tests passed; 0 removal tests) |
| Mutation audit of new tests (Phase 4.5 / Phase 5) | Executed `docs/reviews/riverbed-101/repro/prove-test-blind-spots.mjs` against two mutants (`scoped-states` and `swallow-history`) | **2 blind spots confirmed:** both mutants survived all 25/25 tests (Findings 1 and 2) |
| CI run on HEAD `eba1683` | `gh run view 52819358142` | Pass (all 10 jobs green: `typecheck`, `lint`, `build`, `unit (1..2)`, `app`, `request (1..3)`, `checks`) |
| Local live-Mongo gates (`gate-reader-unread`, `gate-post-limit`, `gate-mark-all`) and `explain()` plan verification | Checked gate references in `WHAT THIS CANNOT OBSERVE.` comments; did not start local Mongo/dev-server infrastructure per Phase 3 no-infrastructure rule | Not run locally (covered by CI run `52819358142` for request gates; index `explain()` remains manual on a seeded database as documented) |

**Overall:** The production changes in `src/lib/unreadSummary.ts` and `src/app/app-items.mark-all.ts` satisfy every functional requirement and constraint of issue `#101`, match `$BASE` byte-for-byte across all 22 differential scenarios (both Mongo and non-Mongo fallback), and already pass CI run `52819358142`. Two MEDIUM test-coverage defects block the PR: the new scoped-read tests stay green even if `unreadIdsInFeeds` drops its `item: { $in: ... }` filter and reads the whole history again (`tests-can-go-red`), and the new `.catch(() => {})` on the early `history` read has no test confirming an `item-states` failure still surfaces when `subscriptions` succeeds (`test-every-fallback-path`). One LOW walked-past refactor remains in `readActedItemIds` (`leave-the-code-better`).

## Approach decisions

- Observe evaluated `item-states` reads through `payloadStandIn` (`stateItemsRead`), mirroring `payloadStandIn`'s existing `loaded` and `events` observation channels, rather than inspecting mock call arguments directly — keeping tests anchored to which fixture rows the query actually admitted (`tests-can-go-red`).
- Test the early `history` rejection guard in `src/lib/unreadSummaryAggregation.test.ts` by exercising both failure orderings (`subscriptions` fails first with both failing, and `item-states` fails first while `subscriptions` succeeds) in the same `describe` block (`test-every-fallback-path`).
- Unify Mongoose model resolution in `src/lib/unreadSummary.ts` on `mongoModel`, preserving `typeof model.find === 'function'` from `readActedItemIds` so all three Mongoose model callers share one lookup and `ObjectId` coercion helper (`leave-the-code-better`).

## Confirmed Issues

### 1. Scoped-read tests never prove that `item-states` filters to the scope's items — MEDIUM

- **Location:** `src/lib/unreadSummaryAggregation.test.ts:231-246`, `src/app/app-items.mark-all.test.ts:132-145`, `src/lib/__fixtures__/payloadStandIn.ts:189-198`
- **Attribution:** Introduced — added by `072f926f1a89b4370eb4a376461ef8c6df0c14a5` (`riverbed#101 Open a feed or folder without loading the whole read history`); `git show ddb148d8616511a3262b5f3f43dc59d02676f056:src/lib/unreadSummaryAggregation.test.ts` ends at line 199 before `describe('computeUnreadSummary with a scope')`.
- **Real-world trigger:** Test-coverage blind spot (`tests-can-go-red`). Production code at `src/lib/unreadSummary.ts:321` currently sends `item: { $in: inScope.map((row) => row._id) }`, so no live user hits this today; if a future refactor drops or widens that filter, every scoped feed/folder load and mark-all silently regresses to reading the reader's entire read history while both unit suites stay green.

**Evidence** — `src/lib/unreadSummaryAggregation.test.ts:239-246` and `src/app/app-items.mark-all.test.ts:132-137`:
```ts
  ])('lists the unread items of %s from the states of its own items', async (_name, scope, expected) => {
    const { titles, ran } = await read(scope)

    expect(titles).toEqual(expected)
    // One read of the scope's ids, and states for those ids only.
    expect(ran()).toEqual({ subscriptions: 1, cursor: 1, 'scope-ids': 1, 'item-states': 1, 'list(5000)': 1 })
    // An adapter with no Mongoose model still excludes the history, to the same answer.
    expect((await read(scope, { mongo: false })).titles).toEqual(expected)
  })
```
```ts
  it('reads the states of the scope’s own items, and the whole history only for All', async () => {
    const queries = async (scope: object) => {
      usePayload({ mongo: true })
      await post({ action: 'read', ...scope })
      return ran()['scope-ids'] ?? 0
    }
```

**Failure mode** — Removing `item: { $in: inScope.map((row) => row._id) },` from `src/lib/unreadSummary.ts:321` makes `unreadIdsInFeeds` query `{ user, readAt: { $ne: null } }` (the user's entire read history), yet `inScope.filter((id) => !readIds.has(id))` still produces the exact same unread ids and `payloadStandIn` still logs `'scope-ids': 1` and `'item-states': 1`. Proved by running `node docs/reviews/riverbed-101/repro/prove-test-blind-spots.mjs scoped-states`: all 25/25 tests in `unreadSummaryAggregation.test.ts` and `app-items.mark-all.test.ts` passed despite the mutant (`EXIT=1`, `SURVIVED [scoped-states]`).

**Recommended fix** — Record which `item-states` item ids the evaluated Mongo query actually returned in `payloadStandIn`, and assert in both test suites that narrowed scopes read only state rows for items inside that scope (never out-of-scope read states such as `readOpen` / `readFloored` / `alreadyRead`):

```diff
--- a/src/lib/__fixtures__/payloadStandIn.ts
+++ b/src/lib/__fixtures__/payloadStandIn.ts
@@ -122,6 +122,7 @@ export const payloadStandIn = (store: Store, { mongo }: { mongo: boolean }) => {
   const events: string[] = []
   /** Every `<collection>.<field>` a query handed back, populated documents included. */
   const loaded = new Set<string>()
+  const stateItemsRead: string[] = []
 
   const timed = async <T>(label: string, run: () => T): Promise<T> => {
@@ -190,9 +191,11 @@ export const payloadStandIn = (store: Store, { mongo }: { mongo: boolean }) => {
               base: { Types: { ObjectId } },
               find: (filter: Record<string, unknown>, projection: Record<string, 0 | 1>) => ({
                 lean: () =>
-                  timed('item-states', () =>
-                    (store['item-states'] ?? []).filter((d) => matchesMongo(d, filter)).map((d) => project(d, projection)),
-                  ),
+                  timed('item-states', () => {
+                    const matched = (store['item-states'] ?? []).filter((d) => matchesMongo(d, filter))
+                    stateItemsRead.push(...matched.map((d) => String(d.item)))
+                    return matched.map((d) => project(d, projection))
+                  }),
               }),
             },
           },
@@ -204,6 +207,7 @@ export const payloadStandIn = (store: Store, { mongo }: { mongo: boolean }) => {
     payload: payload as unknown as Payload,
     events,
     loaded,
+    stateItemsRead,
     /** How many times each query ran. */
     ran: () => {
```
```diff
--- a/src/lib/unreadSummaryAggregation.test.ts
+++ b/src/lib/unreadSummaryAggregation.test.ts
@@ -231,15 +231,16 @@ describe('computeUnreadSummary with a scope', () => {
   it.each([
     // Above the floor, at it, and undated. One was marked unread again, so its
     // state row has no `readAt`, and one was read by somebody else only.
-    ['a feed', { feed: floored.toHexString() }, FEED],
+    ['a feed', { feed: floored.toHexString() }, FEED, 1],
     // Equal dates, newest arrival first.
-    ['a folder', { folder: folder.toHexString() }, FOLDER],
-    ['the feeds in no folder', { folder: UNGROUPED_FOLDER }, ['old-but-unfloored']],
-    ['a feed with no items', { feed: quiet.toHexString() }, []],
-  ])('lists the unread items of %s from the states of its own items', async (_name, scope, expected) => {
-    const { titles, ran } = await read(scope)
+    ['a folder', { folder: folder.toHexString() }, FOLDER, 1],
+    ['the feeds in no folder', { folder: UNGROUPED_FOLDER }, ['old-but-unfloored'], 1],
+    ['a feed with no items', { feed: quiet.toHexString() }, [], 0],
+  ])('lists the unread items of %s from the states of its own items', async (_name, scope, expected, statesRead) => {
+    const { titles, ran, stateItemsRead } = await read(scope)
 
     expect(titles).toEqual(expected)
     // One read of the scope's ids, and states for those ids only.
     expect(ran()).toEqual({ subscriptions: 1, cursor: 1, 'scope-ids': 1, 'item-states': 1, 'list(5000)': 1 })
+    expect(stateItemsRead).toHaveLength(statesRead)
     // An adapter with no Mongoose model still excludes the history, to the same answer.
     expect((await read(scope, { mongo: false })).titles).toEqual(expected)
   })
```
```diff
--- a/src/app/app-items.mark-all.test.ts
+++ b/src/app/app-items.mark-all.test.ts
@@ -65,6 +65,7 @@ const applyItemStateAction = vi.fn(async (..._args: unknown[]) => ({ ok: true })
 const find = vi.fn()
 let payload: Record<string, unknown>
 let ran: () => Record<string, number>
+let stateItemsRead: string[]
 
 const usePayload = ({
   mongo,
@@ -75,8 +76,9 @@ const usePayload = ({
   data?: Store
   readableFeeds?: ObjectId[]
 }) => {
-  const { payload: standIn, ran: queries } = payloadStandIn(data, { mongo })
+  const { payload: standIn, ran: queries, stateItemsRead: statesRead } = payloadStandIn(data, { mongo })
   ran = queries
+  stateItemsRead = statesRead
   const states = standIn.db.collections?.['item-states']
   if (states) Object.assign(states, { bulkWrite })
   find.mockImplementation((args: { collection: string; where: Where; overrideAccess?: boolean; req?: unknown }) => {
@@ -133,15 +135,15 @@ describe('POST /app-items/mark-all', () => {
     const queries = async (scope: object) => {
       usePayload({ mongo: true })
       await post({ action: 'read', ...scope })
-      return ran()['scope-ids'] ?? 0
+      return { scopeIds: ran()['scope-ids'] ?? 0, states: stateItemsRead }
     }
     expect([
       await queries({ feed: floored.toHexString() }),
       await queries({ folder: folder.toHexString() }),
       await queries({}),
       // Not followed, so it widens to every feed.
       await queries({ feed: stranger.toHexString() }),
-    ]).toEqual([1, 1, 0, 0])
+    ]).toEqual([
+      { scopeIds: 1, states: [id('alreadyRead')] },
+      { scopeIds: 1, states: [] },
+      { scopeIds: 0, states: [id('alreadyRead')] },
+      { scopeIds: 0, states: [id('alreadyRead')] },
+    ])
   })
```

**Remediation brief**
- **Design intent:** `unreadIdsInFeeds` (`src/lib/unreadSummary.ts:306-327`) exists specifically so opening or marking a single feed/folder queries `item-states` only for items in that scope (`item: { $in: inScope }`) rather than the user's entire read history. `payloadStandIn` evaluates real Mongo filters against fixture documents; exposing the matched `item-states` item ids (`stateItemsRead`) lets both test suites prove that out-of-scope read states (e.g. `readOpen` when reading `floored`, `readFloored` when reading `UNGROUPED_FOLDER`, both when reading `quiet`, and `alreadyRead` when marking `folder`) are never returned by the `item-states` query. Note that `stateItemsRead` only records Mongoose `item-states.find` reads (`mongo: true`), which is the only path where `unreadIdsInFeeds` runs.
- **Full surface:** `src/lib/__fixtures__/payloadStandIn.ts:122-212`, `src/lib/unreadSummaryAggregation.test.ts:231-246` (and optionally assert `stateItemsRead` has length 2 for `notFollowed`/`allInOne` and length 1 for `narrower` at `:259-261`), `src/app/app-items.mark-all.test.ts:65-85,132-145`.
- **Must preserve:** Existing `events` labels (`'item-states'`, `'scope-ids'`) and `ran()` shapes in `src/lib/unreadSummaryAggregation.test.ts`, `src/app/app-items.mark-all.test.ts`, `src/functions/readerBootstrap.functions.test.ts`, and `src/app/app-reader.projections.test.ts` — do NOT rename the `'item-states'` event label (doing so would break `startsEarly` at `src/lib/unreadSummaryAggregation.test.ts:306-310`, where `indexOf('start:item-states') === -1` is less than `indexOf('end:subscriptions')`).
- **Do not touch:** `src/lib/unreadSummary.ts:318-326` (production query is already correct; see Reviewed and Dismissed).
- **Proof:** Before fix, `node docs/reviews/riverbed-101/repro/prove-test-blind-spots.mjs scoped-states` exits 1 (`SURVIVED [scoped-states]`). After fix, it must exit 0 (`KILLED [scoped-states]`), and `pnpm exec vitest run src/lib/unreadSummaryAggregation.test.ts src/app/app-items.mark-all.test.ts` must pass 25/25.

---

### 2. Early `history` read's `.catch(() => {})` has no test proving an `item-states` failure still surfaces when `subscriptions` succeeds — MEDIUM

- **Location:** `src/lib/unreadSummary.ts:480-482`, `src/lib/unreadSummaryAggregation.test.ts:288-327`
- **Attribution:** Introduced — added by `eba1683f29c548bacae4632cd3dcc4ae610cf8ed` (`riverbed#101 Read the history beside the subscriptions when no scope is set`).
- **Real-world trigger:** Test-coverage gap on a new rejection handler (`test-every-fallback-path`). Production code currently preserves `history`'s rejection because `history` keeps the original promise rather than the `.catch()` return value (verified directly in our harness: `outcome=rejected:item-states-boom`, 0 unhandled rejections). If a later edit rewrites lines 480-482 as `const history = isScoped ? null : readActedItemIds(...).catch(() => [])`, any transient Mongo error on `item-states` silently delivers wrong results to users (every previously read item reappears as unread in the river and counts) with all 25/25 tests still green.

**Evidence** — `src/lib/unreadSummary.ts:480-482` and `src/lib/unreadSummaryAggregation.test.ts:288-327`:
```ts
  const history = isScoped ? null : readActedItemIds({ payload, req, user })
  // It is awaited below. This is for when the subscriptions fail first.
  history?.catch(() => {})
```
```ts
  it('leaves no unhandled rejection when both reads fail', async () => {
    const unhandled: unknown[] = []
    const collect = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', collect)
    try {
      const { events, outcome } = await run(undefined, true)
      await new Promise((resolve) => setTimeout(resolve, 30))

      expect(outcome).toBe('subscriptions')
      expect(events).toContain('start:item-states')
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', collect)
    }
  })
```

**Failure mode** — Replacing lines 480-482 in `src/lib/unreadSummary.ts` with `const history = isScoped ? null : readActedItemIds({ payload, req, user }).catch(() => [])` swallows `item-states` failures silently, yet `run(undefined, true)` fails `subscriptions` at 1ms and still produces `outcome === 'subscriptions'` and `unhandled === []`. Proved by running `node docs/reviews/riverbed-101/repro/prove-test-blind-spots.mjs swallow-history`: all 25/25 tests passed despite the mutant (`EXIT=1`, `SURVIVED [swallow-history]`).

**Recommended fix** — Add a test in `src/lib/unreadSummaryAggregation.test.ts` where `item-states` rejects (at 1ms) while `subscriptions` succeeds (at 10ms), asserting that `computeUnreadSummary` rejects with `'item-states'` and emits no `unhandledRejection`:

```diff
--- a/src/lib/unreadSummaryAggregation.test.ts
+++ b/src/lib/unreadSummaryAggregation.test.ts
@@ -286,18 +286,24 @@ describe('computeUnreadSummary with a scope', () => {
 })
 
 describe('the read history of an unscoped summary', () => {
-  const run = async (scope: { feed?: string } | undefined, failing = false) => {
+  const run = async (scope: { feed?: string } | undefined, failing?: 'both' | 'history') => {
     const { payload, events } = payloadStandIn(store(), { mongo: true })
     if (failing) {
       const refuse = (message: string, ms: number) => async () => {
         events.push(`start:${message}`)
         await new Promise((resolve) => setTimeout(resolve, ms))
         throw new Error(message)
       }
-      // The subscriptions fail first, so nobody is waiting when the history fails.
-      Object.assign(payload, { find: refuse('subscriptions', 1) })
-      Object.assign(payload.db.collections['item-states'], { find: () => ({ lean: refuse('item-states', 10) }) })
+      if (failing === 'both') {
+        Object.assign(payload, { find: refuse('subscriptions', 1) })
+        Object.assign(payload.db.collections['item-states'], { find: () => ({ lean: refuse('item-states', 10) }) })
+      } else {
+        const origFind = payload.find
+        Object.assign(payload, {
+          find: async (args: unknown) => {
+            await new Promise((resolve) => setTimeout(resolve, 10))
+            return origFind(args as never)
+          },
+        })
+        Object.assign(payload.db.collections['item-states'], { find: () => ({ lean: refuse('item-states', 1) }) })
+      }
     }
     const summary = computeUnreadSummary({ payload, req: {} as PayloadRequest, user: { id: USER.toHexString() }, scope })
     return { events, outcome: await summary.then(() => 'answered', (error: Error) => error.message) }
@@ -315,7 +321,7 @@ describe('the read history of an unscoped summary', () => {
     const collect = (reason: unknown) => unhandled.push(reason)
     process.on('unhandledRejection', collect)
     try {
-      const { events, outcome } = await run(undefined, true)
+      const { events, outcome } = await run(undefined, 'both')
       await new Promise((resolve) => setTimeout(resolve, 30))
 
       expect(outcome).toBe('subscriptions')
@@ -325,4 +331,19 @@ describe('the read history of an unscoped summary', () => {
       process.off('unhandledRejection', collect)
     }
   })
+
+  it('still rejects with the history error when subscriptions succeed, with no unhandled rejection', async () => {
+    const unhandled: unknown[] = []
+    const collect = (reason: unknown) => unhandled.push(reason)
+    process.on('unhandledRejection', collect)
+    try {
+      const { outcome } = await run(undefined, 'history')
+      await new Promise((resolve) => setTimeout(resolve, 30))
+
+      expect(outcome).toBe('item-states')
+      expect(unhandled).toEqual([])
+    } finally {
+      process.off('unhandledRejection', collect)
+    }
+  })
 })
```

**Remediation brief**
- **Design intent:** In `computeUnreadSummary` (`src/lib/unreadSummary.ts:480-482`), `history` starts concurrently with `subscriptions` on unscoped reads and attaches a no-op rejection handler (`history?.catch(() => {})`) so a rejection while `subscriptions` is still awaited (or after `subscriptions` fails) never triggers Node's `unhandledRejection`. Because `history` retains the original promise, `await Promise.all([newestArrivalCursor(...), history])` at line 589 MUST still reject with `history`'s error whenever `subscriptions` succeeds.
- **Full surface:** `src/lib/unreadSummaryAggregation.test.ts:288-327`.
- **Must preserve:** Both existing tests in `describe('the read history of an unscoped summary')` (`is read beside the subscriptions, and a scope still waits for them` and `leaves no unhandled rejection when both reads fail`) and the `events` ordering assertions in `src/lib/unreadSummaryAggregation.test.ts`.
- **Do not touch:** `src/lib/unreadSummary.ts:480-482` (production code already propagates `history`'s rejection cleanly; see Reviewed and Dismissed).
- **Proof:** Before fix, `node docs/reviews/riverbed-101/repro/prove-test-blind-spots.mjs swallow-history` exits 1 (`SURVIVED [swallow-history]`). After fix, it must exit 0 (`KILLED [swallow-history]`), and `pnpm exec vitest run src/lib/unreadSummaryAggregation.test.ts` must pass 15/15.

---

### 3. `readActedItemIds` duplicates the newly extracted `mongoModel` helper — LOW

- **Location:** `src/lib/unreadSummary.ts:264-281` (beside `mongoModel` at `src/lib/unreadSummary.ts:144-149`)
- **Attribution:** Pre-existing, exposed — `git show ddb148d8616511a3262b5f3f43dc59d02676f056:src/lib/unreadSummary.ts` lines 245-260 held the inline lookup before this branch; commit `072f926f1a89b4370eb4a376461ef8c6df0c14a5` extracted `mongoModel(payload, 'items' | 'item-states')` and edited `readActedItemIds` at line 278 without unifying `readActedItemIds` onto `mongoModel` (`leave-the-code-better`).
- **Real-world trigger:** No production failure today (Mongoose models always provide `.find` and `.aggregate`). Two inline copies of the same collection lookup and 24-hex `ObjectId` coercion regex in one file risk future drift; additionally, `mongoModel` omits `typeof model.find === 'function'` that `readActedItemIds` checks.

**Evidence** — `src/lib/unreadSummary.ts:144-149` and `src/lib/unreadSummary.ts:264-281`:
```ts
function mongoModel(payload: Payload, slug: 'items' | 'item-states') {
  const model = (payload.db as Partial<Payload['db']> | undefined)?.collections?.[slug] as Model | undefined
  const ObjectId = model?.base?.Types?.ObjectId
  if (!model || !ObjectId) return null
  return { model, toId: (id: string | number) => (/^[0-9a-f]{24}$/i.test(String(id)) ? new ObjectId(String(id)) : id) }
}
```
```ts
  const model = (payload.db as Partial<Payload['db']> | undefined)?.collections?.['item-states'] as
    | {
        base?: { Types?: { ObjectId?: new (id: string) => unknown } }
        find?: (
          filter: Record<string, unknown>,
          projection: Record<string, 0 | 1>,
        ) => { lean: () => Promise<Array<{ item?: unknown }>> }
      }
    | undefined
  const ObjectId = model?.base?.Types?.ObjectId
  if (model && typeof model.find === 'function' && ObjectId) {
    const rawId = String(user.id)
    const userId = /^[0-9a-f]{24}$/i.test(rawId) ? new ObjectId(rawId) : user.id
```

**Failure mode** — Code duplication across the same module (`leave-the-code-better`); a partial test double exposing `base.Types.ObjectId` without `find` (such as the shape in `src/lib/bulkItemStates.test.ts:32`) would fall back in `readActedItemIds` while throwing `TypeError` in `unreadIdsInFeeds`.

**Recommended fix** — Guard `typeof model.find === 'function'` inside `mongoModel` and use `mongoModel(payload, 'item-states')` inside `readActedItemIds`:

```diff
--- a/src/lib/unreadSummary.ts
+++ b/src/lib/unreadSummary.ts
@@ -144,7 +144,7 @@ type Model = Payload['db']['collections'][string]
 function mongoModel(payload: Payload, slug: 'items' | 'item-states') {
   const model = (payload.db as Partial<Payload['db']> | undefined)?.collections?.[slug] as Model | undefined
   const ObjectId = model?.base?.Types?.ObjectId
-  if (!model || !ObjectId) return null
+  if (!model || typeof model.find !== 'function' || !ObjectId) return null
   return { model, toId: (id: string | number) => (/^[0-9a-f]{24}$/i.test(String(id)) ? new ObjectId(String(id)) : id) }
 }
@@ -261,22 +261,11 @@ export async function readActedItemIds(opts: {
   user: { id: string | number }
 }): Promise<string[]> {
   const { payload, req, user } = opts
-  const model = (payload.db as Partial<Payload['db']> | undefined)?.collections?.['item-states'] as
-    | {
-        base?: { Types?: { ObjectId?: new (id: string) => unknown } }
-        find?: (
-          filter: Record<string, unknown>,
-          projection: Record<string, 0 | 1>,
-        ) => { lean: () => Promise<Array<{ item?: unknown }>> }
-      }
-    | undefined
-  const ObjectId = model?.base?.Types?.ObjectId
-  if (model && typeof model.find === 'function' && ObjectId) {
-    const rawId = String(user.id)
-    const userId = /^[0-9a-f]{24}$/i.test(rawId) ? new ObjectId(rawId) : user.id
-    const rows = await model
-      .find({ user: userId, readAt: { $ne: null } }, { item: 1, _id: 0 })
-      .lean()
+  const states = mongoModel(payload, 'item-states')
+  if (states) {
+    const rows = await states.model
+      .find({ user: states.toId(user.id), readAt: { $ne: null } }, { item: 1, _id: 0 })
+      .lean<{ item?: unknown }[]>()
     return rows.map((row) => String(row.item))
   }
```

**Remediation brief**
- **Design intent:** `mongoModel` is the single helper in `src/lib/unreadSummary.ts` that resolves a Mongoose model from `payload.db.collections` and wraps its BSON `ObjectId` constructor. `aggregateUnreadCounts`, `readActedItemIds`, and `unreadIdsInFeeds` should all go through it, keeping the `typeof model.find === 'function'` guard so partial doubles fall back cleanly to the Local API.
- **Full surface:** `src/lib/unreadSummary.ts:144-149,261-281`.
- **Must preserve:** Local API fallback when `payload.db` or `collections['item-states']` is missing or lacks `.find`; exact `{ user, readAt: { $ne: null } }` filter and `{ item: 1, _id: 0 }` projection; all tests in `src/lib/unreadSummaryAggregation.test.ts`, `src/lib/unreadSummary.test.ts`, `src/app/app-items.mark-all.test.ts`, and `src/functions/readerBootstrap.functions.test.ts`.
- **Do not touch:** `src/lib/unreadSummary.ts:283-294` (Local API fallback for non-Mongo adapters).
- **Proof:** `pnpm typecheck && pnpm lint && pnpm exec vitest run src/lib/unreadSummaryAggregation.test.ts src/lib/unreadSummary.test.ts src/app/app-items.mark-all.test.ts src/functions/readerBootstrap.functions.test.ts` exits 0.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `unreadItemsWhere` returning `{ id: { in: [] } }` when a narrowed scope has 0 unread items (`src/lib/unreadSummary.ts:348`) — verified directly by running `@payloadcms/db-mongodb/dist/queries/parseParams.js` that `{ id: { in: [] } }` compiles to `{"_id":{"$in":[]}}` (matches 0 documents, never drops the clause), and non-Mongo adapters fall back to `notYetRead` so Postgres never receives it.
- Dropping `$exists: true` from `readActedItemIds` (`src/lib/unreadSummary.ts:278`) and `unreadIdsInFeeds` (`src/lib/unreadSummary.ts:321`) — verified in MongoDB semantics and in our differential harness (with `readAt: Date`, `readAt: null`, and missing `readAt` key) that `{ readAt: { $ne: null } }` matches the exact same documents as `{ readAt: { $exists: true, $ne: null } }` on scalar date fields while letting Mongo cover the query from `{ user, readAt, item }` without fetching documents.
- `history?.catch(() => {})` in `computeUnreadSummary` (`src/lib/unreadSummary.ts:480-482`) potentially swallowing `item-states` failures — verified by execution (`outcome=rejected:item-states-boom`, `unhandled=0`) that `history` holds the original promise, so `await Promise.all([..., history])` still rejects with `history`'s error when `subscriptions` succeeds (missing test coverage is tracked in Finding 2).
- `computeUnreadSummary` returning early when a user has 0 subscriptions (`src/lib/unreadSummary.ts:542-545`) while an unscoped `history` read is still in flight — `history?.catch(() => {})` guards against unhandled rejections, `payload.db` is a long-lived pool, and the early start is the explicit trade-off of `eba1683`.
- `listScope` inside an unscoped `computeUnreadSummary` (`src/lib/unreadSummary.ts:651`) using `notYetRead` instead of `unreadItemsWhere` — intentional because the unscoped summary (`readerBootstrap.functions.ts`) already loaded `actedItemIds` for the river and counts, and `readerBootstrap.functions.test.ts:74` pins the single-pass query budget.
- BSON `$in` size in `unreadIdsInFeeds` (`src/lib/unreadSummary.ts:321`) — issue `#101` benchmarked this exact mechanism on 29,465 items across 49 feeds (up to a 28-feed folder); even 100,000 ObjectIds is ~1.8 MB (well below Mongo's 16 MB BSON limit) and strictly smaller than the previous unbounded `$nin` over all read history.
- Concurrent arrivals, read-state mutations, and unsubscribes during `unreadIdsInFeeds` — `newestArrivalCursor` completes before `unreadItemsWhere` (pinned by `never issues a cursor ahead of an item the list missed`), `mark-all` never marks items arriving after `inScope` is read, and both callers execute the final `items` read through Payload with `overrideAccess: false, req` (`canReadItem`).
- `WHAT THIS CANNOT OBSERVE.` gate citations in `src/lib/unreadSummaryAggregation.test.ts:13-19` and `src/app/app-items.mark-all.test.ts:17-20` — verified `scripts/gate-reader-unread.mjs:219`, `scripts/gate-post-limit.mjs:221,271`, and `scripts/gate-mark-all.mjs` exist and exercise single-feed `?feed=` reads, floors, and `/app-items/mark-all` against real Mongo, and the comment explicitly notes that folder ordering and index `explain()` are not covered by a gate.

## Minor / nits

- `src/lib/unreadSummary.ts:318-324` — when `inScope.length === 0` (e.g. a quiet feed or all items below floor), `unreadIdsInFeeds` still runs `states.model.find({ ..., item: { $in: [] } })` before returning `[]` (and `unreadSummaryAggregation.test.ts:244` currently asserts `'item-states': 1` for the quiet feed).
- `src/lib/unreadSummary.ts:635-640` — for a scoped empty folder (`inScope.length === 0`) on a non-Mongo adapter (`mongo: false`), `unreadItemsWhere` runs `readActedItemIds` before `readList` returns early on `listFeedIds.length === 0` (identical to `$BASE`, not a regression).

## Test quality

- **Tests added:** 10 test cases (2 in `src/app/app-items.mark-all.test.ts`, 8 across 5 `it`/`it.each` blocks in `src/lib/unreadSummaryAggregation.test.ts`).
- **Green against `$BASE` (assert nothing new):** 0 — all 10 new test cases failed against `$BASE` (`ddb148d`) in the isolated base-checkout oracle (`10 failed | 15 passed`).
- **Removal tests found:** 0.
- **Tautology / coverage gaps found:** 2 (Findings 1 and 2, both proved by executed mutation harness `docs/reviews/riverbed-101/repro/prove-test-blind-spots.mjs`).
  - Strengthen `src/lib/unreadSummaryAggregation.test.ts:231-246` and `src/app/app-items.mark-all.test.ts:132-145` (via `stateItemsRead` on `payloadStandIn`) so dropping `item: { $in: ... }` from `unreadIdsInFeeds` turns both suites red.
  - Add a failure-propagation test in `src/lib/unreadSummaryAggregation.test.ts:288-327` so swallowing `history`'s rejection into `[]` turns the suite red.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (167 files / 2,360 tests), `node scripts/gate-emdash-oracle.mjs`, and GitHub Actions CI run `52819358142` on HEAD `eba1683` all pass.
- **Commit hygiene:** Working tree was clean at review start; `docs/reviews/riverbed-101/pre-pr-review-1.md` and `docs/reviews/riverbed-101/repro/prove-test-blind-spots.mjs` are untracked under `docs/reviews/`.
- **Likely reviewer asks:** Confirm that the two MEDIUM test-coverage gaps (Findings 1 and 2) are closed before opening the PR, and optionally include the `readActedItemIds` cleanup onto `mongoModel` (Finding 3).

## Verdict

**Not ready to open a PR yet.** All production behaviour and issue `#101` constraints hold (0 CRITICAL, 0 HIGH), but **2 MEDIUM** findings block the PR under `tests-can-go-red` and `test-every-fallback-path`:

- **Must fix before PR:** Finding 1 (MEDIUM) and Finding 2 (MEDIUM).
- **Optional / follow-up:** Finding 3 (LOW).

## Remediation — 2026-12-30

Scope: Findings 1 and 2. Finding 3 (LOW) was outside this pass.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `bf5af21` riverbed#101 pre-PR review 1 finding 1: Prove a scoped read loads only the states of its own items | red→green: `node docs/reviews/riverbed-101/repro/prove-test-blind-spots.mjs scoped-states` (SURVIVED, then KILLED). With the mutant applied, both suites fail on their own (4 summary tests, 1 mark-all test) | 0 | proved by execution |
| 2 (MEDIUM) | `a55468f` riverbed#101 pre-PR review 1 finding 2: Prove a failed history read still surfaces when the subscriptions succeed | red→green: `node docs/reviews/riverbed-101/repro/prove-test-blind-spots.mjs swallow-history` (SURVIVED, then KILLED). Removing the handler altogether also fails the new test | 0 (1 existing comment re-indented) | proved by execution |
| 3 (LOW) | not worked | n/a | n/a | deferred: below MEDIUM |

Checks on `a55468f`'s tree: full unit suite (167 files, 2,361 tests), `pnpm typecheck`, `pnpm lint` and `node scripts/gate-emdash-oracle.mjs` all pass. No production code changed. No verify agent was used, because both findings are MEDIUM with an executed proof.

### Known regressions, deferred

None.

### Rework briefs

None.
