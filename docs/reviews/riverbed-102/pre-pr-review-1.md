# Pre-PR review: riverbed#102 Stop marks, saves and poll writes loading records nobody uses

**Branch:** `riverbed-102-fewer-reads` vs `origin/main` (merge-base `ddb148d8616511a3262b5f3f43dc59d02676f056`, `Merge pull request #88 from nick-vogel/riverbed-86-test-purge`)
**Reviewed at:** HEAD `51c24b87b4fd616c29ce4a2505e1f6ac517e8f2c` (`riverbed#102 Stop marks, saves and poll writes loading records nobody uses`), clean working tree (0 uncommitted files, 0 untracked files before writing this review doc and its repros), 10 files total, +426 / −8
**Reviewed against:** issue `nick-vogel/riverbed#102` ("Marks, saves and poll writes load records nobody uses"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and global review rules (`measured-claims`, `tests-can-go-red`, `tests-state-a-rule`, `comments-must-be-load-bearing`, `whole-surface-of-a-change`, `test-every-fallback-path`, `leave-the-code-better`, `nearest-in-repo-precedent`). No prior `pre-pr-review-*.md` docs exist for `#102` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass (exit 0) |
| Typed lint & `void` / `eslint-disable` policy | `pnpm lint` + filtered diff scan (`grep -E '^\+'` for `\bvoid\b\|eslint-disable`) | Pass (exit 0; 0 `void` or `eslint-disable` lines added) |
| Unit tests (full suite) | `pnpm test` (`node scripts/with-env.mjs test`) | Pass (170 files, 2,363 tests, exit 0) |
| Unit tests (changed files) | `pnpm exec vitest run src/app/app-items.mark.test.ts src/app/app-save.reads.test.ts src/lib/createOrRecoverFromRace.test.ts src/lib/pollFeedsReads.test.ts` | Pass (4 files, 18 tests, exit 0) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | Pass (all 3 exit 0; 0 em-dashes added across 66 string literals) |
| Payload v4 & MongoDB adapter semantics | Inspected `node_modules/@payloadcms/db-mongodb/dist/find.js`, `findOne.js`, `utilities/buildProjectionFromSelect.js`, and `node_modules/payload/dist/fields/hooks/afterRead/index.js`, `collections/operations/findByID.js`, `utilities/update.js` | Pass (`select: {}` compiles to `{ _id: true }` projection; `pagination: false` preserves `options.limit = limit`; `depth: undefined` falls back to `config.defaultDepth`; mark command counts match 9 new / 11 existing with auth) |
| Live MongoDB / browser gates (`gate-optimistic-mark`, `gate-save`, `gate-poll`) | Not run (requires local dev server + MongoDB + Mailpit infrastructure, excluded by Phase 3 no-infrastructure rule) | Not run |
| Tautology audit (Phase 4.5) | Audited all 13 new tests across 4 files against `$BASE` (`ddb148d8616511a3262b5f3f43dc59d02676f056`) by inspecting `$BASE` diffs and executing targeted probes in `mktemp -d`; full `$BASE` checkout via `git worktree add` was not run per non-Claude runner rules | 1 MEDIUM coverage gap (Finding 1); 0 removal tests; 0 tautology shapes; 4 non-vacuous access-guard tests pass green at `$BASE` (documented under Test quality) |
| Preserved repros (Phase 5) | Executed `race-recovery-count.repro.test.ts` and `counting-payload-select.repro.test.ts` via `docs/reviews/riverbed-102/repro/vitest.config.mjs` | Both fail red on `51c24b8` as expected (proving Findings 2 and 3) |

**Overall:** The production changes in `app-items.mark.ts`, `app-save.ts`, `createOrRecoverFromRace.ts`, `storeFeedItem.ts`, and `pollFeeds.ts` are sound, preserve all response shapes and access boundaries (including keeping `depth: 1` on `app-save.ts:43` so captures keep `source: feed.title` and leaving `constrainSaveItem.ts` untouched), and pass `pnpm typecheck`, `pnpm lint`, and all 2,363 unit tests. One MEDIUM test-coverage gap blocks the PR: `app-save.reads.test.ts` leaves two of the five new `depth: 0` options in `app-save.ts` (`capture-templates` at line 58 and the race-recovery `saves` update at line 240) unpinned because the fixture seeds no `capture-templates` row and has no save-race test. Two LOW findings are also recorded: `createOrRecoverFromRace.ts:63` still runs a `count` query on race recovery, and `countingPayload.ts:33-37` silently inverts exclude-mode `select`.

## Confirmed Issues

### 1. `app-save.reads.test.ts` does not pin `depth: 0` on `capture-templates` or on race-recovery save updates — MEDIUM
- **Location:** `src/app/app-save.reads.test.ts:48-87` (with fixture `src/test/countingPayload.ts:153`) covering `src/app/app-save.ts:58` and `src/app/app-save.ts:240`
- **Attribution:** introduced by `51c24b8` (`src/app/app-save.reads.test.ts` and `src/test/countingPayload.ts` are new files added in this commit; `git show ddb148d:src/app/app-save.reads.test.ts` does not exist).
- **Real-world trigger:** Any reader who has saved a custom capture template in Settings has a `capture-templates` document with a `user` relationship; a future edit that drops `depth: 0` from `src/app/app-save.ts:58` (or from the concurrent-save recovery update at `src/app/app-save.ts:240`) reintroduces `find users` (or `find users` + `find items` + `find feeds`) on production saves while `app-save.reads.test.ts` stays green. This violates issue `#102`'s constraint that a test counts or pins the options so the extra reads cannot come back unnoticed (`tests-can-go-red`, `whole-surface-of-a-change`).

**Evidence** — `src/test/countingPayload.ts:151-154` and `src/app/app-save.reads.test.ts:48-68`:
```ts
  saves: [],
  'item-states': [],
  'capture-templates': [],
```
```ts
describe('POST /app-save', () => {
  it('counts nothing and loads no user for a first save, and still names the feed as the source', async () => {
    const res = await save('worth keeping')
```

**Failure mode** — Because `oneItem()` seeds `'capture-templates': []`, `payload.find({ collection: 'capture-templates', ... })` at `src/app/app-save.ts:54-62` returns `docs: []`, so Payload's `afterRead` population never runs on any `capture-templates` row. Proved by execution against `countingPayload`: calling `payload.find` on `capture-templates` without `depth: 0` produces `["find capture-templates"]` when `'capture-templates'` is empty, versus `["find capture-templates", "find users"]` when a row `{ id: 't1', user: 'follower', ... }` exists (and `["find capture-templates"]` once `depth: 0` is present). Separately, `app-save.reads.test.ts` has no test that collides on `saves` create, so `src/app/app-save.ts:240` (`depth: 0` on the race-recovery `payload.update`) is never executed. Deleting `depth: 0` from both `src/app/app-save.ts:58` and `src/app/app-save.ts:240` leaves all 2,363 unit tests green.

**Recommended fix** — Add two tests to `src/app/app-save.reads.test.ts` (keeping the existing default-template first-save test intact): one with a `capture-templates` row seeded for `FOLLOWER`, and one that triggers a `saves` create collision mirroring `src/app/app-items.mark.test.ts:59-70`:
```diff
--- a/src/app/app-save.reads.test.ts
+++ b/src/app/app-save.reads.test.ts
@@ -86,6 +86,44 @@ describe('POST /app-save', () => {
     })
   })
 
+  it('loads no user when the reader has a custom capture template', async () => {
+    db.rows['capture-templates'].push({
+      id: 't1',
+      user: 'follower',
+      body: 'source: {{source}}\nwhy: {{why}}\n\n{{content}}',
+      filenamePattern: 'YYYY-MM-DD-capture.md',
+    })
+
+    const res = await save('worth keeping')
+
+    expect(db.rows.saves).toEqual([
+      expect.objectContaining({ renderedMarkdown: expect.stringContaining('source: Example Feed') }),
+    ])
+    expect(await res.json()).toMatchObject({ ok: true, save: { usedFallbackTemplate: false } })
+    expect(tally()).toEqual({
+      'find subscriptions': 1,
+      'find items': 3,
+      'find feeds': 1,
+      'find item-states': 1,
+      'find capture-templates': 1,
+      'find saves': 1,
+    })
+  })
+
+  it('loads no related record when it loses the race for a first save', async () => {
+    const origCreate = db.payload.db.create
+    db.payload.db.create = async (args) => {
+      if (args.collection === 'saves') {
+        db.rows.saves.push({ id: 'save-winner', user: 'follower', item: 'i1', why: 'first', suggestedFilename: 'winner.md' })
+        throw new Error('E11000 duplicate key')
+      }
+      return origCreate(args)
+    }
+
+    const res = await save('second')
+
+    expect(await res.json()).toMatchObject({ ok: true, save: { id: 'save-winner', suggestedFilename: 'winner.md' } })
+    expect(db.reads().filter((read) => read === 'find users' || read === 'find feeds')).toEqual(['find feeds'])
+    expect(db.reads().filter((read) => read === 'find items')).toHaveLength(3)
+  })
+
   it('refuses a reader who does not follow the feed, and writes nothing', async () => {
     caller = STRANGER
     expect((await save('worth keeping')).status).toBe(404)
```

**Remediation brief**
- **Design intent:** `POST /app-save` reads the item at `depth: 1` (to populate `feed.title` for `{{source}}`), then reads `capture-templates` and `saves` at `depth: 0, pagination: false` and writes `saves` (create, update, and race-recovery update) at `depth: 0` so neither `users` nor duplicate `items`/`feeds` rows are populated. Every `depth: 0` added to `app-save.ts` must fail a test in `app-save.reads.test.ts` if removed.
- **Full surface:** `src/app/app-save.reads.test.ts:48-94` (add the two tests); pins `src/app/app-save.ts:58` (`capture-templates` `depth: 0`) and `src/app/app-save.ts:240` (race-recovery `saves` update `depth: 0`). If Finding 2 (`createOrRecoverFromRace` `pagination: false`) is fixed in the same session, tighten the race test's read assertion to exclude `'count saves'` as well.
- **Must preserve:** The existing default-template first-save test (`app-save.reads.test.ts:49-69`), second-save test (`app-save.reads.test.ts:71-87`), stranger refusal test (`app-save.reads.test.ts:89-93`), and `src/app/app-save.test.ts` (all save-rule tests).
- **Do not touch:** `src/app/app-save.ts:43` (`depth: 1` on `items`, see Reviewed and Dismissed) and `src/hooks/constrainSaveItem.ts` (explicitly unchanged per `#102`).
- **Proof:** Temporarily remove `depth: 0` from `src/app/app-save.ts:58`, run `pnpm exec vitest run src/app/app-save.reads.test.ts` (passes today; must fail after with `'find users': 1`), restore line 58; then temporarily remove `depth: 0` from `src/app/app-save.ts:240`, run `pnpm exec vitest run src/app/app-save.reads.test.ts` (passes today; must fail after with `'find users'` and extra `'find items'`/`'find feeds'`), restore line 240; finally run `pnpm exec vitest run src/app/app-save.reads.test.ts` green.

### 2. `createOrRecoverFromRace` recovery lookup still runs a `count` query — LOW
- **Location:** `src/lib/createOrRecoverFromRace.ts:63` (masked by `src/app/app-items.mark.test.ts:68`)
- **Attribution:** pre-existing, untouched (`git show ddb148d:src/lib/createOrRecoverFromRace.ts` line 59 already omitted `pagination: false`; `51c24b8` edited that same line to forward `depth`, walking past `pagination: false` while stating "the lookups that want one row no longer count" — `whole-surface-of-a-change`, `leave-the-code-better`).
- **Real-world trigger:** Two concurrent mark, save, subscribe, feed-add, sign-up, or waitlist requests collide on a unique index; the loser enters the `catch` branch of `createOrRecoverFromRace` and runs `payload.find({ ..., limit: 1 })` with Payload's default `pagination: true`, sending an extra `countDocuments` command to MongoDB whose result is immediately discarded. No wrong result or access issue occurs, so severity is LOW.

**Evidence** — `src/lib/createOrRecoverFromRace.ts:62-65`:
```ts
  } catch (error) {
    const again = await payload.find({ collection, where, limit: 1, depth, overrideAccess, req, user })
    return { doc: again.docs[0], recovered: true, error }
  }
```

**Failure mode** — Proved by execution (`docs/reviews/riverbed-102/repro/race-recovery-count.repro.test.ts`): on a mark create collision, `db.reads()` returns `["find subscriptions", "find items", "find item-states", "find item-states", "count item-states", "find item-states"]`, and on a save create collision `db.reads()` includes `"count saves"`. `src/app/app-items.mark.test.ts:68` hid the count by filtering `db.reads()` to only `'find items' || 'find users'`.

**Recommended fix** — Add `pagination: false` to `src/lib/createOrRecoverFromRace.ts:63`, pin it in `src/lib/createOrRecoverFromRace.test.ts`, and assert exact reads (no `count`) in `src/app/app-items.mark.test.ts:68`:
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
```diff
--- a/src/app/app-items.mark.test.ts
+++ b/src/app/app-items.mark.test.ts
@@ -65,7 +65,7 @@ describe('POST /app-items/mark', () => {
 
     expect(states()).toEqual([expect.objectContaining({ id: 'winner', readAt: expect.any(String) })])
     expect(await res.json()).toEqual({ ok: true, state: { readAt: states()[0].readAt } })
-    expect(db.reads().filter((read) => read === 'find items' || read === 'find users')).toEqual(['find items'])
+    expect(db.reads()).toEqual(['find subscriptions', 'find items', 'find item-states', 'find item-states', 'find item-states'])
   })
```
```diff
--- a/src/lib/createOrRecoverFromRace.test.ts
+++ b/src/lib/createOrRecoverFromRace.test.ts
@@ -71,7 +71,7 @@ describe('createOrRecoverFromRace', () => {
     const result = await call()
 
     expect(result).toMatchObject({ doc: { id: 'feed-winner' }, recovered: true })
-    expect(find.mock.calls[0][0]).toMatchObject({ collection: 'feeds', where: WHERE, limit: 1 })
+    expect(find.mock.calls[0][0]).toMatchObject({ collection: 'feeds', where: WHERE, limit: 1, pagination: false })
   })
```

**Remediation brief**
- **Design intent:** `createOrRecoverFromRace` re-finds a single winning row after a unique-index collision and exposes only `again.docs[0]`, never pagination totals. In `@payloadcms/db-mongodb` (`node_modules/@payloadcms/db-mongodb/dist/find.js:113`), `limit: 1` is copied to `paginationOptions.options.limit` so `limit: 1` still bounds the query when `pagination: false` skips `countDocuments`.
- **Full surface:** `src/lib/createOrRecoverFromRace.ts:63`, `src/lib/createOrRecoverFromRace.test.ts:74`, `src/app/app-items.mark.test.ts:68` (plus the new save-race test from Finding 1 if added in `src/app/app-save.reads.test.ts`). Callers (`app-items.mark.ts:74`, `app-save.ts:223`, `app-waitlist.ts:45`, `auth.ts:59`, `feedActions.ts:128,307`) need no changes.
- **Must preserve:** `depth` default (`undefined` -> Payload's `defaultDepth`), `overrideAccess`/`req`/`user` pass-through, `limit: 1` bounding, and `{ doc, recovered, error }` return shape. Suites: `src/lib/createOrRecoverFromRace.test.ts`, `src/app/app-items.mark.test.ts`, `src/app/app-save.reads.test.ts`.
- **Do not touch:** Do not add a default `depth` to `createOrRecoverFromRace` (explicit `#102` constraint: feeds, sign-up and waitlist rely on Payload's default).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-102/repro/vitest.config.mjs docs/reviews/riverbed-102/repro/race-recovery-count.repro.test.ts` (fails red on `51c24b8` with `'count item-states'`; must pass green after the fix), followed by `pnpm exec vitest run src/lib/createOrRecoverFromRace.test.ts src/app/app-items.mark.test.ts`.

### 3. `countingPayload` `pick` silently inverts exclude-mode `select` — LOW
- **Location:** `src/test/countingPayload.ts:33-37`
- **Attribution:** introduced by `51c24b8` (`src/test/countingPayload.ts` is a new file).
- **Real-world trigger:** No current caller exercised by `countingPayload` passes a `false` or nested `select` value (all current callers pass `{}`, `{ feed: true }`, or `{ guidHash: true, title: true, publishedAt: true }`). If a future test or production query uses exclude-mode `select` (for example `select: { title: false }`), `countingPayload` will silently keep only `id` and `title` and omit `extractedHtml` from `db.loaded`, producing a false green test against a real Mongo query that loads `extractedHtml` (contrary to the fail-closed principle in `.claude/rules/no-test-database.md`).

**Evidence** — `src/test/countingPayload.ts:33-37`:
```ts
const pick = (row: Row, select?: object): Row => {
  const copy = structuredClone(row)
  if (!select) return copy
  return Object.fromEntries(Object.entries(copy).filter(([key]) => key === 'id' || key in select)) as Row
}
```

**Failure mode** — Proved by execution (`docs/reviews/riverbed-102/repro/counting-payload-select.repro.test.ts`): calling `db.payload.findByID({ collection: 'items', id: 'i1', depth: 0, select: { extractedHtml: false }, overrideAccess: false, req })` does not throw and records `'items.extractedHtml'` in `db.loaded` while dropping every other non-`id` field — the exact inverse of Payload's exclude projection.

**Recommended fix** — Fail closed on any non-`true` `select` entry (mirroring `src/test/evaluateWhere.ts`'s `throw new Error('unmodelled query operator: ...')`):
```diff
--- a/src/test/countingPayload.ts
+++ b/src/test/countingPayload.ts
@@ -33,6 +33,10 @@ export type Rows = Record<string, Row[]>
 const pick = (row: Row, select?: object): Row => {
   const copy = structuredClone(row)
   if (!select) return copy
+  for (const [key, value] of Object.entries(select)) {
+    if (value !== true) throw new Error(`unmodelled select value for ${key}: ${String(value)}`)
+  }
   return Object.fromEntries(Object.entries(copy).filter(([key]) => key === 'id' || key in select)) as Row
 }
```

**Remediation brief**
- **Design intent:** `src/test/countingPayload.ts` models only the Payload database adapter surface its callers actually use and must fail loudly on any unmodelled query option (matching `src/test/evaluateWhere.ts` and `.claude/rules/no-test-database.md`) rather than silently inverting its semantics.
- **Full surface:** `src/test/countingPayload.ts:33-37`.
- **Must preserve:** `select: undefined` returns all fields; `select: {}` returns only `{ id }`; `select: { feed: true }` and `select: { guidHash: true, title: true, publishedAt: true }` return `id` plus the named fields. Suites: `src/app/app-items.mark.test.ts`, `src/app/app-save.reads.test.ts`, `src/lib/pollFeedsReads.test.ts`.
- **Do not touch:** Do not alter `evaluateWhere.ts` or loosen `WHAT THIS CANNOT OBSERVE` in `countingPayload.ts`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-102/repro/vitest.config.mjs docs/reviews/riverbed-102/repro/counting-payload-select.repro.test.ts` (fails red on `51c24b8`; must pass green after the fix), followed by `pnpm exec vitest run src/app/app-items.mark.test.ts src/app/app-save.reads.test.ts src/lib/pollFeedsReads.test.ts`.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Issue `#102` vs `src/app/app-save.ts:43` disagreement (`"app-save.ts reads the item with depth: 0 and no count"` vs `depth: 1` kept on line 43) — code is right and the issue wording misnamed the read: `findByID` never counts (`findOne`), line 50 reads `item.feed.title` for the capture's `{{source}}` token (`src/lib/captureDefaults.ts:28`, `app-save.ts:171`), changing line 43 to `depth: 0` would silently blank `source:` on every saved note, `depth: 1` does not populate `feeds.domain` (`app-save.reads.test.ts:61-68` confirms no `find domains`), and commit `51c24b8` explicitly documents keeping `depth: 1` here while adding `depth: 0, pagination: false` to `capture-templates` and `saves` lookups and `depth: 0` to all `saves` writes.
- `src/app/app-items.mark.ts:52,62` passing `select: {}` to `payload.findByID` and `payload.find` — verified in `node_modules/payload/dist/utilities/getSelectMode.js`, `node_modules/@payloadcms/db-mongodb/dist/utilities/buildProjectionFromSelect.js`, and `findOne.js`/`find.js` that `select: {}` produces `{ _id: true }`, returns `{ id }` (truthy when found), runs `canReadItem` / `ownerScopedAccess` in the MongoDB `where` clause before projection, and matches the in-repo precedent in `src/lib/bulkItemStates.ts:162`.
- `src/lib/createOrRecoverFromRace.ts:60,63` passing explicit `depth: undefined` when callers omit `depth` — verified in `node_modules/payload/dist/fields/hooks/afterRead/index.js:15` (`incomingDepth || incomingDepth === 0 ? ... : req.payload.config.defaultDepth`) that `depth: undefined` behaves identically to omitting `depth`, so `app-waitlist.ts`, `auth.ts`, and `feedActions.ts` keep Payload's default depth unchanged.
- `src/lib/pollFeeds.ts:406` adding `depth: 0` to `runPollCycle`'s `due` feeds query — verified every field read on `feed` in `pollFeeds.ts` (`id`, `canonicalUrl`, `url`, `resolvedUrl`, `etag`, `lastModified`, `title`, `consecutiveFailures`, `pollIntervalMinutes`, `rateLimitedAt`); none reads `feed.domain`, and `pollFeedsReads.test.ts:43-45` proves `domain: 'd1'` remains intact across both updates.
- `src/app/app-items.mark.test.ts:77-85` and `src/app/app-save.reads.test.ts:89-93` passing green at `$BASE` — verified both are non-vacuous authorization guards exercising real `canReadItem` (`overrideAccess: false`) where no prior unit test covered `canReadItem` on either route (`app-items.mark.test.ts` is new; `app-save.test.ts` mocks `findByID`); removing `overrideAccess: false` turns all four tests red.
- `src/test/countingPayload.ts:46-47` (`matching` preferring `id` over `where`) — verified in `node_modules/payload/dist/collections/operations/findByID.js` and `utilities/update.js` that `findOne` passes `where` only (no `id`) and `updateOne` passes `id` only (no `where`), so access filters are never bypassed in `countingPayload`.
- `src/test/countingPayload.ts:91-93` creating a fresh `getPayload({ key: randomUUID() })` per test — only 12 tests across 3 files instantiate it, total runtime is ~0.5s across all 3 files, and vitest tears down the worker after each file.
- `src/hooks/constrainSaveItem.ts` left unchanged — explicitly required by issue `#102` ("The outbox relies on its access check").
- Added comments across all 10 files (`comments-must-be-load-bearing`) and `.claude/rules/no-test-database.md` — every new comment states a non-obvious constraint, Payload quirk, or `WHAT THIS CANNOT OBSERVE` boundary pointing to real gates (`gate-optimistic-mark.mjs`, `gate-save.mjs`, `gate-poll.mjs`, all verified present under `scripts/`).

## Minor / nits

- `src/test/countingPayload.ts:46-47` — `matching` could check both `id` and `where` when both are supplied (`(id === undefined || row.id === id) && evaluateWhere(row, where ?? {})`) rather than branching with a ternary, making it resilient if a future Payload version passes both to `updateOne`.

## Test quality

- **Tests added:** 13 (7 in `src/app/app-items.mark.test.ts`, 3 in `src/app/app-save.reads.test.ts`, 1 in `src/lib/createOrRecoverFromRace.test.ts`, 2 in `src/lib/pollFeedsReads.test.ts`; total unit suite grew from 2,350 to 2,363).
- **Red against `$BASE` (`ddb148d`):** 9 of 13 fail against `$BASE` (all read-count, projection, and `depth` forwarding assertions; full base-checkout execution via `git worktree add` was not run per non-Claude runner rules, verified by diff inspection and executed probes in `mktemp -d`).
- **Green against `$BASE` (`ddb148d`):** 4 of 13 pass unchanged at `$BASE` — the 3 `STRANGER` refusal cases (`read`, `undo`, `unread`) in `src/app/app-items.mark.test.ts:77-85` and the 1 `STRANGER` refusal case in `src/app/app-save.reads.test.ts:89-93`. Kept because they are non-vacuous authorization guards pinning `#102` Constraint 1 (`overrideAccess: false`) alongside the new `select: {}` read, with no prior unit test running `canReadItem` on either route.
- **Tautology shapes / removal tests found:** 0 removal tests, 0 self-computing/mocked-unit/assertion-free/prose tautologies.
- **Coverage gap found:** 1 (Finding 1, MEDIUM) — `src/app/app-save.reads.test.ts` seeds no `capture-templates` row and has no save-race test, leaving `depth: 0` at `src/app/app-save.ts:58` and `src/app/app-save.ts:240` unpinned.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm test` (170 files, 2,363 tests), `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all pass.
- **Commit hygiene:** Working tree was clean on `51c24b8` before this review. After remediating Finding 1 (and optionally Findings 2–3), commit the doc with `riverbed#102 pre-PR review 1` if keeping review docs on the branch.
- **Likely reviewer asks:** Confirm acceptance of keeping `depth: 1` on `src/app/app-save.ts:43` (diverging from the literal wording of issue `#102`'s second bullet so captures keep `source: feed.title`), and confirm whether to fold Finding 2 (`createOrRecoverFromRace.ts:63` `pagination: false`) into this PR or track it separately.

## Verdict

**Not ready to open a PR as-is.** Gate: fix **Finding 1 (MEDIUM)** (`src/app/app-save.reads.test.ts` pinning `depth: 0` on `capture-templates` and save race recovery) before opening the PR. Findings 2 and 3 (LOW) are optional to fix in the same pass or ship as follow-ups.

## Remediation — 2026-12-30

Scope: finding 1 only. Findings 2 and 3 are LOW and stay open, as the fix brief asked.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `2ec735b` two depth options in app-save.ts had no test | `pnpm exec vitest run src/app/app-save.reads.test.ts`: green as is (5 tests), red with `depth: 0` removed from `src/app/app-save.ts` line 58 (custom template test) and from line 240 (lost race test). Lines 151, 210 and 227 also go red when removed. | 0 | proved by execution, no agent |
| 2 (LOW) | not worked | | | deferred: below MEDIUM |
| 3 (LOW) | not worked | | | deferred: below MEDIUM |

After the fix, `pnpm typecheck`, `pnpm lint` and `node scripts/gate-emdash-oracle.mjs` exit 0, and `pnpm test` passes (170 files, 2,365 tests).

The committed tests differ from the recommended diff in two assertions, both stricter. The lost race test also checks that the winner's row holds the second why-line and keeps its own filename. The template test checks the start of the rendered note, not only that it names the feed.

## Approach decisions

- Pinning a read option on a route: seed the row that makes the option matter, then count the reads through `src/test/countingPayload.ts`. A lost race is a `db.create` that inserts the winner and throws, as in `src/app/app-items.mark.test.ts`.
