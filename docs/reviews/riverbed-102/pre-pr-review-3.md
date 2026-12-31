# Pre-PR review: riverbed#102 Marks, saves and poll writes load records nobody uses (adversarial)

**Branch:** `riverbed-102-fewer-reads` vs `origin/main` (merge-base `ddb148d8616511a3262b5f3f43dc59d02676f056`)
**Reviewed at:** HEAD `23bc530c06a7d8450bb93f305f4c43e1e6cf7d55` (riverbed#102 pre-PR review 2), 15 files total, +866 / −8
**Reviewed against:** `nick-vogel/riverbed#102`, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-30
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Full unit test suite | `pnpm exec vitest run` | Passed (170 files, 2365 tests) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Passed |
| Typed lint | `pnpm lint` (`eslint .`) | Passed |
| Attack 1: `createOrRecoverFromRace` race-recovery pagination count on mark and save | Executed `docs/reviews/riverbed-102/repro/adv-race-recovery-pagination.repro.test.ts` | **Broke** (`count item-states` and `count saves` still emitted on race recovery) |
| Attack 2: `countingPayload` `select` projection vs real `@payloadcms/db-mongodb` `buildProjectionFromSelect` | Executed `docs/reviews/riverbed-102/repro/adv-counting-payload-select.repro.test.ts` | **Broke** (exclude-mode `select` inverted and `undefined` keys treated as loaded) |
| Attack 3: `app-items.mark.ts` `select: {}` projection, `canReadItem`/`ownerOnly` access, admin/follower/stranger, invalid `itemId` and `'save'` route rejection | Executed against real Payload + `buildProjectionFromSelect` on `Items`/`ItemStates` | **Held** |
| Attack 4: `app-save.ts` `depth: 0` and `pagination: false` across first save, re-save, frozen `suggestedFilename`, held `articleMarkdown` fallback, and custom template | Executed through real `POST /app-save` and `countingPayload` | **Held** |
| Attack 5: `createOrRecoverFromRace` default `depth` when omitted (`feeds.domain` populated on create and recovery) | Executed through real Payload and `countingPayload` | **Held** |
| Attack 6: `pollFeeds.ts` `depth: 0` across 200, 304, 429, transport error, thrown write + `pollOne` reschedule, and manual refresh | Executed through `runPollCycle` and `fetchAndPersistFeed` with `countingPayload` | **Held** |
| Attack 7: `storeFeedItem.ts` `depth: 0` across `'created'` (with/without `createdByJob`), Payload duplicate `ValidationError`, and generic error | Executed through `storeFeedItem` with `countingPayload` | **Held** |
| Attack 8: Non-duplicate `create` failure paths (empty recovery) on `POST /app-items/mark` and `POST /app-save` | Executed through both route handlers with `countingPayload` | **Held** |
| Attack 9: `app-save.ts` keeping `depth: 1` on `items` `findByID` vs issue #102 wording | Code inspection of `src/app/app-save.ts:43,50,169` and `app-save.reads.test.ts` | **Cleared** |
| Attack 10: Issue #102 constraints (`overrideAccess: false` kept, `constrainSaveItem.ts` unchanged, `no-test-database` disclosures) | `git diff ddb148d -- src/hooks/constrainSaveItem.ts` and code inspection | **Cleared** |

**Overall:** Every production read-reduction path in marks, saves, polling, and item storage holds across access control, response shapes, relationship preservation, and failure paths, with zero CRITICAL, HIGH, or MEDIUM breaks. Two LOW defects were proved by execution: `createOrRecoverFromRace` still omits `pagination: false` on its `limit: 1` recovery query (issuing a discarded `countDocuments` on duplicate-key races), and the new `countingPayload` test helper inverts Payload's exclude-mode `select` and treats `undefined` include entries as loaded. Neither blocks merge; both are ready as follow-ups.

## Confirmed Issues
### 1. `createOrRecoverFromRace` omits `pagination: false` on its `limit: 1` recovery `find`, running a discarded `count` query on every race — LOW
- **Location:** `src/lib/createOrRecoverFromRace.ts:63`
- **Attribution:** pre-existing, untouched — `git show ddb148d8616511a3262b5f3f43dc59d02676f056:src/lib/createOrRecoverFromRace.ts | grep -n -A8 'payload.find'` shows line 58 on `$BASE` already omitted `pagination: false`. Commit `51c24b8` (`riverbed#102 Stop marks, saves and poll writes loading records nobody uses`) edited that line to add `depth`, and the branch's new race tests (`src/app/app-items.mark.test.ts:67`, `src/app/app-save.reads.test.ts:124`) loosened their read assertions to filter or `toMatchObject`, masking the `count` command.
- **Real-world trigger:** Two concurrent requests for the same user and item collide on the unique `(user, item)` index in `POST /app-items/mark` or `POST /app-save` (or two concurrent submits collide in `POST /app-waitlist`, `addFeedForUser`, or Better Auth user creation). The loser enters `createOrRecoverFromRace`'s `catch` branch and runs both `find` and `countDocuments` (`count item-states` / `count saves`), discarding `totalDocs` immediately. Consequence is one extra indexed count query on a rare race path, with no wrong data or response change, so severity stays LOW.

**Evidence**
```ts
  } catch (error) {
    const again = await payload.find({ collection, where, limit: 1, depth, overrideAccess, req, user })
    return { doc: again.docs[0], recovered: true, error }
  }
```

**Failure mode** — When `payload.create` throws a unique-index collision on `POST /app-items/mark` or `POST /app-save`, Payload's `findLocal` defaults `pagination` to `true`, so `@payloadcms/db-mongodb` runs `Model.paginate` with `pagination: true` and executes `countDocuments` alongside `find`. Executed repro `docs/reviews/riverbed-102/repro/adv-race-recovery-pagination.repro.test.ts` fails with `expected [ 'count item-states' ] to deeply equal []` on `/app-items/mark` and `expected [ 'count saves' ] to deeply equal []` on `/app-save`.

**Recommended fix**
```diff
--- a/src/lib/createOrRecoverFromRace.ts
+++ b/src/lib/createOrRecoverFromRace.ts
@@ -60,7 +60,7 @@ export const createOrRecoverFromRace = async <TSlug extends CollectionSlug>(
     const doc = await payload.create({ collection, data: create, depth, overrideAccess, req, user })
     return { doc, recovered: false }
   } catch (error) {
-    const again = await payload.find({ collection, where, limit: 1, depth, overrideAccess, req, user })
+    const again = await payload.find({ collection, where, limit: 1, depth, pagination: false, overrideAccess, req, user })
     return { doc: again.docs[0], recovered: true, error }
   }
 }
```

**Remediation brief**
- **Design intent:** `createOrRecoverFromRace` is the shared unique-index race recovery helper for five write sites (`item-states`, `saves`, `waitlist`, `users`, `feeds`/`subscriptions`). It returns only `{ doc: again.docs[0], recovered: true, error }` and never exposes pagination metadata. Verified against `node_modules/@payloadcms/db-mongodb/dist/find.js:97-100` and `mongoose-paginate-v2/dist/index.js:126,204` that passing `pagination: false` with `limit: 1` skips `countDocuments` while still passing `limit: 1` through `queryOptions` to `model.find`. If `payload.find` rejects (database outage) or returns empty `docs`, failure propagation and `{ doc: undefined, recovered: true, error }` are unchanged.
- **Full surface:**
  - `src/lib/createOrRecoverFromRace.ts:63` (add `pagination: false`)
  - `src/lib/createOrRecoverFromRace.test.ts:70` (assert `pagination: false` on the recovery `find` call)
  - `src/app/app-items.mark.test.ts:67` (tighten the race-path read assertion to forbid `count` queries)
  - `src/app/app-save.reads.test.ts:124` (tighten the race-path read assertion to forbid `count` queries)
- **Must preserve:** All 6 callers (`src/app/app-items.mark.ts:74`, `src/app/app-save.ts:223`, `src/app/app-waitlist.ts:45`, `src/lib/auth.ts:59`, `src/lib/feedActions.ts:128,307`), optional `depth` defaulting to `undefined` so Payload's default depth still applies when omitted, and exact pass-through of `overrideAccess`, `req`, `user`, and `where`. Pinned by `src/lib/createOrRecoverFromRace.test.ts`, `src/app/app-items.mark.test.ts`, and `src/app/app-save.reads.test.ts`.
- **Do not touch:** Do not set a default for `depth` or `overrideAccess` in `createOrRecoverFromRace` (explicitly required by issue #102 and the helper's contract; see Dismissed Attack 5).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-102/repro/adv-vitest.config.ts --root . docs/reviews/riverbed-102/repro/adv-race-recovery-pagination.repro.test.ts` (fails red on HEAD `23bc530`; must pass after the fix).

### 2. `countingPayload`'s `pick()` inverts Payload's exclude-mode `select` and treats `undefined` keys as loaded — LOW
- **Location:** `src/test/countingPayload.ts:32-36`
- **Attribution:** introduced — `git log --oneline --reverse -S'const pick' ddb148d8616511a3262b5f3f43dc59d02676f056..HEAD` points to `51c24b8` (`riverbed#102 Stop marks, saves and poll writes loading records nobody uses`), which added `src/test/countingPayload.ts`.
- **Real-world trigger:** Test-harness only, with no production user path (`src/test/countingPayload.ts` is imported only by unit tests, and current production callers pass `select: {}` or `select: { feed: true }`). Severity is capped at LOW accordingly. Any future test or route change using exclude-mode `select` (such as `{ feed: false }` or `{ extractedHtml: false }`) or a conditional include key whose value is `undefined` gets inverted field projection and false `db.loaded` reporting from `countingPayload`, allowing a test like `never loads the stored article` to pass when real MongoDB does load `extractedHtml`.

**Evidence**
```ts
const pick = (row: Row, select?: object): Row => {
  const copy = structuredClone(row)
  if (!select) return copy
  return Object.fromEntries(Object.entries(copy).filter(([key]) => key === 'id' || key in select)) as Row
}
```

**Failure mode** — For `select: { feed: false }`, real `@payloadcms/db-mongodb`'s `buildProjectionFromSelect` returns `{ _id: true, ..., extractedHtml: true, title: true, extractionStatus: true }` (omitting only `feed`), whereas `countingPayload`'s `pick()` keeps only `id` and `feed`, omits `items.extractedHtml` from `db.loaded`, and drops `title`/`extractedHtml`/`extractionStatus` before `afterRead` (causing `findByID` to return `{ id: 'i1', extractionStatus: 'none' }`). For `select: { title: true, extractedHtml: undefined }`, `'extractedHtml' in select` is `true`, so `db.loaded` falsely records `items.extractedHtml` even though real MongoDB projects `{ _id: true, title: true }`. Executed repro `docs/reviews/riverbed-102/repro/adv-counting-payload-select.repro.test.ts` fails both assertions on HEAD.

**Recommended fix**
```diff
--- a/src/test/countingPayload.ts
+++ b/src/test/countingPayload.ts
@@ -2,6 +2,7 @@ import { randomUUID } from 'node:crypto'
 
 import { buildConfig, createDatabaseAdapter, createPayloadRequest, getPayload } from 'payload'
 import type { DatabaseAdapter, Payload, PayloadRequest, Where } from 'payload'
+import { getSelectMode } from 'payload/shared'
 
 import { CaptureTemplates } from '../collections/CaptureTemplates'
 import { Domains } from '../collections/Domains'
@@ -29,10 +30,16 @@ import { evaluateWhere } from './evaluateWhere'
 type Row = Record<string, unknown> & { id: string }
 export type Rows = Record<string, Row[]>
 
-const pick = (row: Row, select?: object): Row => {
+const pick = (row: Row, select?: Record<string, unknown>): Row => {
   const copy = structuredClone(row)
   if (!select) return copy
-  return Object.fromEntries(Object.entries(copy).filter(([key]) => key === 'id' || key in select)) as Row
+  const mode = getSelectMode(select as never)
+  return Object.fromEntries(
+    Object.entries(copy).filter(([key]) => {
+      if (key === 'id') return true
+      const entry = select[key]
+      return mode === 'exclude' ? entry !== false : Boolean(entry)
+    }),
+  ) as Row
 }
 
 export const countingPayload = async (seed: Rows) => {
@@ -42,7 +49,7 @@ export const countingPayload = async (seed: Rows) => {
   /** Every `<collection>.<field>` a read handed back. */
   const loaded = new Set<string>()
 
-  type Args = { collection: string; where?: Where; select?: object; limit?: number; pagination?: boolean; data?: object; id?: string }
+  type Args = { collection: string; where?: Where; select?: Record<string, unknown>; limit?: number; pagination?: boolean; data?: object; id?: string }
   const matching = ({ collection, where, id }: Args) =>
     (rows[collection] ?? []).filter((row) => (id === undefined ? evaluateWhere(row, where ?? {}) : row.id === id))
   const read = (args: Args, row: Row) => {
```

**Remediation brief**
- **Design intent:** `src/test/countingPayload.ts` is the shared in-memory Payload adapter that tests rely on to assert both query counts (`db.reads()`) and projected fields (`db.loaded`). Payload's own `getSelectMode` from `payload/shared` classifies `{}` and positive-field maps as `'include'` and any map containing a `false` entry as `'exclude'`. Using `getSelectMode` keeps `select: {}` returning only `{ id }`, keeps `select: { feed: true }` returning `{ id, feed }`, keeps `select: { feed: false }` loading every field except `feed` (matching Mongo's `buildProjectionFromSelect`), and ignores keys set to `undefined` in include mode. Nested field-level excludes (e.g. `{ group: { nested: false } }`) still keep the top-level object in `pick` and let Payload's `afterRead` strip the nested key.
- **Full surface:** `src/test/countingPayload.ts:32-36,45` (no other file implements `pick`).
- **Must preserve:** All existing consumers of `countingPayload`: `src/app/app-items.mark.test.ts`, `src/app/app-save.reads.test.ts`, and `src/lib/pollFeedsReads.test.ts`.
- **Do not touch:** `src/test/evaluateWhere.ts` (already throws on unmodelled query operators per `.claude/rules/no-test-database.md`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-102/repro/adv-vitest.config.ts --root . docs/reviews/riverbed-102/repro/adv-counting-payload-select.repro.test.ts` (fails red on HEAD `23bc530`; must pass after the fix).

## Reviewed and Dismissed
- held: Attack 3 (`app-items.mark.ts` `select: {}` projection, access control, and edge inputs) — real `@payloadcms/db-mongodb` `buildProjectionFromSelect` projects `{ _id: true }` for both `Items` and `ItemStates`; `POST /app-items/mark` enforced `canReadItem`/`ownerOnly` across admin, follower, and stranger, created `readAt: null` on first-time `undo`, updated `readAt` on re-read, returned 404 for an object `itemId`, and returned 400 for `action: 'save'`.
- held: Attack 4 (`app-save.ts` `depth: 0` and `pagination: false`) — first save and re-save preserved `source` (`Example Feed`), froze `suggestedFilename`, fell back to `articleMarkdown` when extraction failed, worked with custom templates, and ran zero `count`, `find users`, or `find domains` queries.
- held: Attack 5 (`createOrRecoverFromRace` default `depth` when omitted) — omitting `depth` still populated `feeds.domain` on both the `create` and duplicate-key recovery `find` paths through real Payload.
- held: Attack 6 (`pollFeeds.ts` `depth: 0` across outcome branches) — `runPollCycle` (200, 304, 429, transport error `status: 0`, and thrown write caught by `pollOne`'s reschedule) and `fetchAndPersistFeed(..., 'manual')` preserved `feed.domain` and emitted zero `find domains` queries.
- held: Attack 7 (`storeFeedItem.ts` `depth: 0`) — returned `'created'` (omitting `createdByJob` when absent and setting it when present), `'duplicate'` on Payload's duplicate `ValidationError`, and `'failed'` on generic errors with zero reads.
- held: Attack 8 (non-duplicate `create` failures on `POST /app-items/mark` and `POST /app-save`) — when `create` threw without a winner row, both routes returned 500 JSON (`state write failed` / `save write failed`).
- cleared: Attack 9 (`src/app/app-save.ts:43,50,169`) — keeping `depth: 1` on `items` `findByID` is required so `item.feed.title` populates `source` in rendered captures without loading `domains` or running a count; changing line 43 to `depth: 0` would blank `source` in every saved capture.
- cleared: Attack 10 (`src/app/app-items.mark.ts:52`, `src/hooks/constrainSaveItem.ts`, `src/test/countingPayload.ts:22-27`) — `overrideAccess: false` remains on the mark item read, `constrainSaveItem.ts` is untouched in `git diff ddb148d`, and `countingPayload.ts` carries a `WHAT THIS CANNOT OBSERVE.` block naming `scripts/gate-optimistic-mark.mjs`, `gate-save.mjs`, and `gate-poll.mjs` (all present).

## Verdict
Ready to merge with follow-ups: 0 CRITICAL, 0 HIGH, 0 MEDIUM merge blockers; 2 LOW findings (`createOrRecoverFromRace` recovery `pagination: false` and `countingPayload` exclude-mode `select`) tracked as follow-ups.
