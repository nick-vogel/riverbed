# Pre-PR review: riverbed#101 Scoped unread reads (adversarial)

**Branch:** `riverbed-101-scoped-read` vs `origin/main` (merge-base `ddb148d` Merge pull request #88 from nick-vogel/riverbed-86-test-purge)
**Reviewed at:** HEAD `66ac27c` (riverbed#101 pre-PR review 2), 0 uncommitted files, 8 files total (+944 / −55; 5 files under `src/`: +353 / −55)
**Reviewed against:** issue `nick-vogel/riverbed#101`, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-30
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Full unit test suite | `pnpm exec vitest run` | Pass (167 files, 2,361 tests) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (exit 0) |
| Attack 1: Real Payload MongoDB `parseParams` and Mongoose `Query.cast()` on empty `$in`, access-combined `$in`, `mongoFeedScope` nested `$or`, and `{ readAt: { $ne: null } }` | Executed standalone Node script importing `@payloadcms/db-mongodb/dist/queries/parseParams.js` and `mongoose` | Held |
| Attack 2: Differential equivalence of `computeUnreadSummary` (`HEAD` vs `$BASE` `ddb148d`) across 26 scope/store/date/`readAt`/floor/subscription/`listScope` cases on `mongo: true` and `mongo: false` (52 runs) | Executed Vitest differential harness importing `HEAD` and `$BASE` copies | Held |
| Attack 3: Differential equivalence of `POST /app-items/mark-all` (`HEAD` vs `$BASE` `ddb148d`) across 11 scopes on `mongo: true` and `mongo: false` (22 runs) plus 3-call drain of a 5,005-item backlog | Executed Vitest differential harness against real route handler and `bulkItemStates` | Held |
| Attack 4: Empty-scope edge inputs (`folder: emptyFolder` on `mongo: true`/`false`; direct `unreadItemsWhere` with `feedIds: []` against populated and empty `floorByFeed`) | Executed Vitest attack harness | Held |
| Attack 5: Issue #101 constraints (`{ readAt: { $ne: null } }` without `$exists`; scope-width gate for all-in-one folder, all-ungrouped, and single-subscription reader; `end:cursor` before `start:scope-ids` and `start:list(5000)`) | Executed Vitest attack harness inspecting live query filters and event order | Held |
| Attack 6: Failure paths and unhandled rejections on speculative `history` (`history` fails with 0 subscriptions; `history` + `newestArrivalCursor` both fail; `items.model.find` fails; `states.model.find` fails) | Executed Vitest attack harness with `process.on('unhandledRejection')` listener | Held |
| Attack 7: Concurrency / TOCTOU races on narrowed scoped read (item marked read between `scope-ids` and `item-states`; subscription access revoked before final `overrideAccess: false` `payload.find`) | Executed Vitest attack harness mutating store and access mid-flight | Held |
| Attack 8: Partial/degraded `payload.db` shapes (`undefined`, `{}`, empty `collections`, missing either `items` or `item-states` model) | Executed Vitest attack harness against `computeUnreadSummary` | Held |
| Attack 9: `listWindowFloor` boundary at the 5,000 scoped cap (`4,999`, `5,000` dated, `5,000` undated oldest, `5,001` dated) vs `$BASE` `ddb148d` | Executed Vitest differential harness at cap boundaries | Held |
| Attack 10: `payloadStandIn.ts` fails loudly on unmodelled Payload `where` (`contains`) and Mongo (`$gt`) operators | Executed Vitest attack harness | Held |
| Attack 11: Repo rule conformance on changed lines (`CLAUDE.md` `void`/`eslint-disable` policy; `.claude/rules/no-test-database.md` `WHAT THIS CANNOT OBSERVE.` notes) | Executed `git diff` + `grep` check on added lines and changed test files | Held |
| Attack 12: `mongoModel` missing `typeof model.find === 'function'` guard compared to `readActedItemIds` | Code inspection (`src/lib/unreadSummary.ts:144-149`, `:272`) + probe | Cleared |
| Attack 13: Non-string `feed` / `folder` objects in `POST /app-items/mark-all` JSON body | Code inspection (`src/app/app-items.mark-all.ts:62-71`, `src/lib/readScope.ts:46-50`) | Cleared |
| Attack 14: Live MongoDB index-coverage (`totalDocsExamined: 0` on `{ user, readAt: { $ne: null } }`) and browser/DB gates (`gate-reader-unread.mjs`, `gate-mark-all.mjs`, `gate-post-limit.mjs`) | Not executed (requires live MongoDB, dev server, and Mailpit) | Not run |

**Overall:** Eleven executed attacks (including full differential equivalence against `ddb148d` across 74 scope/adapter/backlog combinations, real `@payloadcms/db-mongodb` query translation, real Mongoose query casting, failure-path unhandled-rejection checks, and mid-flight TOCTOU races) all held with zero breaks. Two additional code-level hypotheses were cleared as unreachable under real Payload adapters and inputs. Live MongoDB `explain()` and database-backed gates were not run in this pass because no database infrastructure is started here.

## Confirmed Issues

None. No proven break.

## Reviewed and Dismissed

- held: Real `@payloadcms/db-mongodb` `parseParams` compiles `{ id: { in: [] } }` to `{ _id: { $in: [] } }` (both standalone and under `$and` with `canReadItem`), and real `mongoose` `Query.cast()` accepts `mongoFeedScope`'s nested `$or` with `{ publishedAt: null }`, `{ user, item: { $in: [...] | [] }, readAt: { $ne: null } }`, and `{ user, readAt: { $ne: null } }` with `{ item: 1, _id: 0 }`.
- held: Differential harness comparing `HEAD` (`66ac27c`) against `$BASE` (`ddb148d`) for `computeUnreadSummary` matched byte-for-byte across all 26 scope/store/date/`readAt`/floor/subscription-count/`listScope` cases on both `mongo: true` and `mongo: false` (52 runs), including `readAt` absent vs `null`, exact-floor and +/-1ms `publishedAt`, undated `null` vs missing, dangling unpopulated subscriptions, uppercase feed ids, and 0- or 1-subscription users.
- held: Differential harness comparing `HEAD` (`66ac27c`) against `$BASE` (`ddb148d`) for `POST /app-items/mark-all` matched identically across all 11 scopes on both `mongo: true` and `mongo: false` (22 runs), and three consecutive calls drained a 5,005-item narrowed feed backlog (5,000 then 5 then 0) with zero skipped items.
- held: Empty-scope reads (`folder: emptyFolder`) return `[]` on both `mongo: true` (1 query: `subscriptions`) and `mongo: false` (matches `$BASE` query behavior and result); direct `unreadItemsWhere` with `feedIds: []` returns `{ id: { in: [] } }` with zero queries when narrowed on Mongo and `{ and: [{ feed: { in: [] } }, ...] }` when `floorByFeed` is empty.
- held: Both `readActedItemIds` and `unreadIdsInFeeds` send `{ readAt: { $ne: null } }` without `$exists` and project `{ item: 1, _id: 0 }`; the narrowed path is skipped when all feeds are in one folder, all ungrouped, or the user follows only 1 feed; `end:cursor` strictly precedes `start:scope-ids`, `start:item-states`, and `start:list(5000)`.
- held: Failure-path suite produced zero `unhandledRejection` events when speculative `history` rejects before 0 subscriptions resolve, when both `history` and `newestArrivalCursor` reject, and when `items.model.find` or `states.model.find` rejects in `unreadIdsInFeeds` (downstream queries do not run).
- held: Mid-flight concurrency attacks confirmed that an item marked read between `end:scope-ids` and `start:item-states` is excluded from the returned list, and revoking feed access via `canReadItem` before the final `overrideAccess: false` `payload.find` drops all revoked items.
- held: Partial/degraded `payload.db` shapes (`undefined`, `{}`, `{ collections: {} }`, or missing either `items` or `item-states`) cleanly return `null` from `unreadIdsInFeeds` and fall back to the Local API path.
- held: `listWindowFloor` on narrowed scoped reads matches `$BASE` (`ddb148d`) identically at 4,999 items (`null`), 5,000 dated items (oldest `publishedAt`), 5,000 items with undated oldest (`null`), and 5,001 dated items (5,000th `publishedAt`).
- held: `payloadStandIn.ts` throws `unmodelled where operator` on `contains` and `unmodelled query operator` on `$gt`, satisfying `.claude/rules/no-test-database.md`.
- held: Changed lines under `src/` add zero `void` or `eslint-disable` sites, and both changed test files carry `WHAT THIS CANNOT OBSERVE.` notes naming the real-Mongo gates and manual `explain()` step.
- cleared: `src/lib/unreadSummary.ts:144-149`, `mongoModel` checks `model?.base?.Types?.ObjectId` without checking `typeof model.find === 'function'`, whereas `readActedItemIds` (`src/lib/unreadSummary.ts:272`) checks both; cleared because every Mongoose model on `@payloadcms/db-mongodb` provides `.find` and `.aggregate` and non-Mongo adapters expose no `base.Types.ObjectId`, so failing requires a manufactured partial mock.
- cleared: `src/lib/readScope.ts:46-50`, non-string `feed` or `folder` objects in `POST /app-items/mark-all` cannot inject query operators or widen outside owned feeds because `folderByFeed.has(feed)` is false for non-string keys and strict equality against `folderByFeed.get(id)` yields `[]`, returning early before `unreadItemsWhere`.
- not run: Live MongoDB index-coverage verification (`totalDocsExamined: 0` on `{ user, readAt: { $ne: null } }`) and live database/browser gates (`scripts/gate-reader-unread.mjs`, `scripts/gate-mark-all.mjs`, `scripts/gate-post-limit.mjs`) could not be executed in this pass without starting MongoDB, the dev server, and Mailpit.

## Verdict

**No proven break.** All 11 executed adversarial attacks, the full unit suite (2,361 tests), `pnpm typecheck`, and `pnpm lint` passed at HEAD `66ac27c`.
