# Pre-PR review: riverbed#18 delete feed-adds with account (adversarial)

**Branch:** `riverbed-18-account-delete-feed-adds` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`)
**Reviewed at:** HEAD `a615a5015688627285aee611d6404a1fbdbc88f7` (riverbed#18 pre-PR review 1), 0 uncommitted changes, 4 files total, +187 / -76 (3 code files: `src/lib/accountDelete.ts`, `src/lib/accountDelete.test.ts`, `scripts/gate-account-delete.mjs`, +124 / -76)
**Reviewed against:** `nick-vogel/riverbed#18` ("Account deletion leaves submitted feed URLs behind"), `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-27
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Setup: unit suite (`accountDelete.test.ts`) | `pnpm exec vitest run src/lib/accountDelete.test.ts` | pass (4/4) |
| Setup: script tests (`scripts/lib/`) | `pnpm exec vitest run scripts/lib/` (includes `collection-taxonomy.test.mjs`, `lane.test.mjs`, `eslint-config.test.mjs`) | pass (17 files, 400/400) |
| Setup: typecheck and lint | `pnpm typecheck && pnpm lint` | pass (0 errors) |
| Setup: gate script syntax | `node --check scripts/gate-account-delete.mjs` | pass |
| Setup: live Playwright gate (`scripts/gate-account-delete.mjs`) | Checked `http://localhost:3181/api/health` | not run (no lane dev server or Mailpit running; infrastructure not started) |
| Attack 1: `cascadeDelete` bulk delete (25 `feed-adds` rows across all statuses, admin-locked doc, frozen `actingUser` via `req`, User B isolation, idempotent retry) | Real Payload (`getPayload` + `src/payload.config.ts`) against a throwaway MongoDB database | held |
| Attack 2: `cascadeDelete` failure paths (`feed-adds` returning non-empty `errors` or rejecting) and D2 ordering before `users` delete | Vitest probe against `src/lib/accountDelete.ts` | held |
| Attack 3: concurrency between in-flight or post-delete `addFeedHandler` and `cascadeDelete` | Real Payload + local HTTP server pausing feed fetch across `cascadeDelete` against a throwaway MongoDB database | held |
| Attack 4: `cascadeDelete` caller contract (`src/lib/auth.ts`) and AC11a/AC11b `overrideAccess` structure budget | Node audit on `src/lib/accountDelete.ts` + inspection of `createPayloadRequest.js` and `src/lib/auth.ts` | held |
| Attack 5: `accountDelete.test.ts` red-against-`$BASE` proof for missing `feed-adds` | Vitest probe comparing `git show 4ca487d:src/lib/accountDelete.ts` against `HEAD` | held |
| Attack 6: `ownersOf` field discovery across top-level non-`user`, polymorphic, `row`, named `group`, `array`, named `tab`, `blocks`, and multi-owner shapes | Node script running `ownersOf` with real Payload `traverseFields` | held |
| Attack 7: `registeredAppSlugs` regex against `src/payload-types.ts` and non-kebab slug edge cases | Node script against real `src/payload-types.ts` and synthetic Config blocks | held |
| Attack 8: `accountDelete.test.ts` under a stripped CI environment (no `MONGODB_URL` or `.env`) | `env -i PATH="$PATH" HOME="$HOME" pnpm exec vitest run src/lib/accountDelete.test.ts` | held (4/4) |
| Attack 9: `gate-account-delete.mjs` `OWNED_MONGO` taxonomy parity with `src/collections/` | Node script comparing `userOwnedCollections().filter((c) => !c.legacy)` against collection configs | held |
| Attack 10: `populateOwnedStores` `.invalid` feed-add seed behavior and `addFeedAndWait` terminal/error states | Real `addFeedForUser` against Payload + MongoDB, plus Node probe of `addFeedAndWait` | held |
| Attack 11: `gate-account-delete.mjs` `anyId` query matching ObjectId and string `feed-adds.user` values | Node script against throwaway MongoDB database | held |
| Attack 12: post-gate `cleanupFixtures` removal of surviving User B `feed-adds` rows | Real `cleanupFixtures` (`scripts/_fixture-cleanup.mjs`) against throwaway MongoDB database | held |

**Overall:** All twelve adversarial attacks across `cascadeDelete`, the collection-ownership unit guard, and `scripts/gate-account-delete.mjs` held against real Payload, real MongoDB, and stripped-environment unit runs. No break was proved against `HEAD`, so nothing blocks the PR.

## Confirmed Issues
None. No proven break.

## Reviewed and Dismissed
- held: Attack 1 (`cascadeDelete` real Payload + MongoDB bulk delete, lock, frozen user, isolation, retry) — deleted all 25 of User A's `feed-adds` rows (`queued`/`done`/`failed`, past Payload's default page size of 10, including one admin-locked doc in `payload-locked-documents`) with a frozen `actingUser` passed to `req: { user: actingUser }`, left all 3 of User B's rows (with matching URLs) intact by ID, and succeeded on an idempotent second call with 0 rows remaining.
- held: Attack 2 (`cascadeDelete` failure paths and D2 ordering) — when `payload.delete` for `feed-adds` returns non-empty `errors` or rejects, `cascadeDelete` throws before deleting `users`, and a subsequent retry completes cleanly with `users` deleted last.
- held: Attack 3 (in-flight and post-delete `addFeedHandler` racing `cascadeDelete`) — `feedAddsLeft` was 0 in both timings because `addFeedHandler` only calls `payload.update({ collection: 'feed-adds', id: addId })` (throwing `NotFound` without recreating a row). Note as an out-of-scope observation that untouched `addFeedForUser` (`src/lib/feedActions.ts`) still inserts an orphaned `subscriptions` row (`subsLeft: 1`) if an in-flight fetch finishes after `cascadeDelete`; this behavior is pre-existing and identical on `$BASE`.
- held: Attack 4 (AC11a/AC11b structure budget and caller contract) — `src/lib/accountDelete.ts` has exactly 3 code-line `overrideAccess: true` occurrences (1 bootstrap, 2 cascade exceptions), `C - T === O` (`4 - 2 === 2`) in `cascadeDelete`, `src/lib/auth.ts` continues to guard on `if (actingUser)`, and Payload's `createPayloadRequest` normalizes `req: { user: actingUser }` identically to omitting `req`.
- held: Attack 5 (`accountDelete.test.ts` red-against-`$BASE`) — `git show 4ca487d2917f07077b018342b74208333abf3fd3:src/lib/accountDelete.ts` omits `feed-adds` from `cascadeDelete` calls while `HEAD` includes it, confirming the ownership guard fails on `$BASE` and passes on `HEAD`.
- held: Attack 6 (`ownersOf` with real `traverseFields`) — all 8 synthetic shapes (top-level non-`user`, polymorphic, `row`, named `group`, `array`, named `tab`, `blocks`, and multi-owner) were detected and added to `owners`, so any new collection referencing `users` fails `accountDelete.test.ts` if missed by `cascadeDelete`. Nested fields record leaf `field.name` rather than dotted `parentPath + field.name`, which would fail loudly rather than pass silently if a nested owner field were added later.
- held: Attack 7 (`registeredAppSlugs` regex) — matched all 18 registered app collections in `src/payload-types.ts`; `[a-z0-9-]+` would skip uppercase or underscore slugs if one were ever registered outside `src/collections/`, but every slug in the repo is kebab-case and `loadCollections()` still loads every file under `src/collections/`.
- held: Attack 8 (stripped CI environment) — `src/lib/accountDelete.test.ts` passed 4/4 with `env -i` (no `MONGODB_URL` or `.env`), confirming `loadCollections()` does not trigger `chooseDbAdapter()`.
- held: Attack 9 (`gate-account-delete.mjs` `OWNED_MONGO` parity) — `userOwnedCollections().filter((c) => !c.legacy)` returns the exact 9 non-legacy owned collections including `feed-adds`, all using `ownerField: 'user'`. Hardcoding `{ user: anyId(...) }` in `ownedCounts` and `runIsolation` rather than reading `ownerField` holds for all current collections and would fail `before-count > 0` loudly if a differently named field were added.
- held: Attack 10 (`populateOwnedStores` `.invalid` seed and `addFeedAndWait`) — `addFeedForUser` failed DNS on `https://gate-account-delete-add-<stamp>.invalid/feed` in 115ms with `{ ok: false }` and created 0 `feeds`, 0 `items`, and 0 `domains`; `addFeedAndWait` returned `status: 'failed'` on failed jobs and surfaced `not-queued` and `timeout` without silent passes.
- held: Attack 11 (`gate-account-delete.mjs` `anyId` filter on `feed-adds`) — matched both ObjectId-stored and string-stored `feed-adds.user` rows in real MongoDB (`countBefore: 1`, `countBoth: 2`).
- held: Attack 12 (post-gate `cleanupFixtures` on User B's surviving `feed-adds`) — `cleanupFixtures` removed User B's `feed-adds` row (`deleted['feed-adds'] === 1`, `countAfter === 0`), leaving no isolation residue behind.

## Verdict
No proven break. All 12 adversarial attacks held (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW). Ready to merge.
