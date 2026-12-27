# Pre-PR review: riverbed#18 Account deletion leaves submitted feed URLs behind

**Branch:** `riverbed-18-account-delete-feed-adds` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`)
**Reviewed at:** HEAD `07420b614bcf3c5fbcb2a63404f3e97bc023b4a3` (`riverbed#18 check feed-adds in the account deletion gate`) + 0 files with uncommitted changes, 3 files total, +124 / −76
**Reviewed against:** GitHub issue `nick-vogel/riverbed#18`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/specs/riverbed-accounts-auth-privacy.md` (AC11a/AC11b/AC11c/AC12), `docs/specs/riverbed-feed-add-and-crawl-signal.md` (FR-D1/FR-S1), and global review rules
**Date:** 2026-12-27
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon, high) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Account delete unit suite | `pnpm exec vitest run src/lib/accountDelete.test.ts` | Pass (4/4 tests) |
| Collection taxonomy & convention scans | `pnpm exec vitest run scripts/lib/collection-taxonomy.test.mjs` | Pass (55/55 tests) |
| Full unit suite | `pnpm exec vitest run` | Pass (119 test files, 1,758 tests) |
| Em-dash static oracle | `node scripts/gate-emdash-oracle.mjs` | Pass (10/10 legs; 2 added string literals clean) |
| Gate script syntax | `node --check scripts/gate-account-delete.mjs` | Pass |
| Spec AC11a/AC11b static tripwires | `grep`/`awk` checks from `docs/specs/riverbed-accounts-auth-privacy.md` on `src/lib/accountDelete.ts` | Pass (3 exports; 3 `overrideAccess: true` code lines total; 2 `true` + 2 `false` inside `cascadeDelete`) |
| Phase 4.5 base-code tautology check | Ran HEAD `src/lib/accountDelete.test.ts` against `git show 4ca487d:src/lib/accountDelete.ts` in a `mktemp -d` folder (no `git worktree add` used per non-Claude rule) | Pass: `cascadeDelete` test failed red on missing `"feed-adds"` (3 passed, 1 failed); new collection-discovery test passed at `$BASE` as an anti-vacuity guard on `loadCollections()` vs `registeredAppSlugs()` |
| `traverseFields` & taxonomy spot-check | `node --input-type=module` importing `traverseFields` from `payload` and `userOwnedCollections()` from `scripts/lib/collection-taxonomy.mjs` | Pass: `traverseFields` visits nested/polymorphic `users` relationships; `userOwnedCollections().filter(c => !c.legacy)` returns all 9 active owned collections including `feed-adds` |
| Whole-surface audit | `git grep` across `src/` and `scripts/` for owned-collection lists, `accountDelete`, `cascadeDelete`, `feed-adds`, and `app-feeds/add`; inspected `FeedAdds.ts`, `auth.ts`, `app-feeds.add.ts`, `jobTasks.ts`, `feedActions.ts`, `feedFetcher.ts`, `_fixture-cleanup.mjs`, and `payload@4.0.0-beta.15` `deleteLocal`/`createPayloadRequest` | Pass: no remaining hand-maintained copies of the owned-collections list; `feed-adds` is deleted before `users` with `overrideAccess: true` and strict `where: { user: { equals: actingUser.id } }` |
| Live account deletion gate | `node scripts/gate-account-delete.mjs` | Not run: requires a running lane dev server, MongoDB, and Mailpit (infrastructure is not started during review) |

**Overall:** Both commits (`0a9f1caff19a2f40e5a75f2b8491eb6cd0728c99` and `07420b614bcf3c5fbcb2a63404f3e97bc023b4a3`) cleanly close all four acceptance criteria of `riverbed#18` with zero confirmed defects. `cascadeDelete` removes the deleting user's `feed-adds` rows before the `users` document, the unit test now discovers every collection referencing `users` directly from `src/collections/` cross-checked against `src/payload-types.ts` (and fails red against `$BASE`), and `scripts/gate-account-delete.mjs` derives its owned collections from `collection-taxonomy.mjs` and seeds a real `.invalid` feed-add to terminal `failed` status. The branch is ready to open a PR as-is; CI's live gate run (or a local `node scripts/gate-account-delete.mjs`) will provide the remaining live-Mongo execution of the updated gate script.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `src/lib/accountDelete.ts:115-121` (`req: { user: actingUser }` passed alongside `user: actingUser` only on the `feed-adds` delete) — verified in `node_modules/payload/dist/collections/operations/local/delete.js` and `createPayloadRequest.js` that `createPayloadRequest` defaults `req = {}` and overwrites `req.user` from `options.user`, hydrating both forms identically with zero behavioural or security difference.
- `src/lib/accountDelete.test.ts:149-151` (`sees every registered app collection, so an owned one cannot hide from the test below` passes green against `$BASE`) — not a tautology or removal test; it is an anti-vacuity cross-check between two independent derivations (`src/collections/**/*.ts` dynamic imports vs `src/payload-types.ts` `Config['collections']`), mirroring `scripts/lib/collection-taxonomy.test.mjs` and `scripts/lib/lane.test.mjs`, and goes red whenever a registered collection is added outside `src/collections/` or `loadCollections()` stops matching.
- `src/lib/accountDelete.test.ts:97-107` (`ownersOf` using `traverseFields` and `owners.set(slug, field.name)`) — verified against `payload`'s `traverseFields` that top-level, nested (`group`), and polymorphic (`relationTo: ['users', ...]`) relationships are all discovered; no current collection carries multiple `users` relationships or nested `users` fields, and any new collection with an owner causes `cascadeDelete`'s collection-set assertion to fail red immediately.
- `scripts/gate-account-delete.mjs:250-251` (seeding `feed-adds` with `https://gate-account-delete-add-${stamp}.invalid/feed` for both users in `runIsolation`) — traced `POST /app-feeds/add` -> `addFeedHandler` -> `addFeedForUser` -> `fetchFeed`/`fetchAndDiscover` -> `assertSafeUrl`; `.invalid` fails DNS before `politeWait` and before any `feeds`/`domains`/`subscriptions` write, `addFeedHandler` writes `status: 'failed'` and returns without throwing (so `payload-jobs` deletes the finished job), `feed-adds` has no uniqueness constraint on `user` or `url`, and `_fixture-cleanup.mjs` reads `userOwnedCollections()` so user B's surviving `feed-adds` row is cleaned up on exit.
- `scripts/gate-account-delete.mjs:142-144` (`OWNED_MONGO` drops `ownerField` and queries `{ user: anyId(...) }`) — every current entry in `userOwnedCollections()` uses `ownerField: 'user'`, and any future collection with a different owner field would fail loudly on `before-count` rather than passing vacuously.
- `src/lib/accountDelete.ts:122-124` (no new unit test for `feedAddsResult.errors.length > 0`) — matches the existing unit-test scope of `accountDelete.test.ts` (none of the four `errors.length > 0` throws are unit-tested, and this is a straight-line check rather than a new catch/fallback/retry path).

## Minor / nits

- `src/lib/accountDelete.ts:118` — `req: { user: actingUser }` is redundant with `user: actingUser` and absent from the sibling `refresh-outcomes`, `OWNER_DELETABLE_COLLECTIONS`, and `users` delete calls in the same function.
- `scripts/gate-account-delete.mjs:142-144` — `userOwnedCollections()` already exposes `ownerField`; keeping `{ name, ownerField }` would mirror `scripts/_fixture-cleanup.mjs:214` instead of assuming `user` in `ownedCounts` and `runIsolation`'s `snapshot`.
- `src/lib/accountDelete.ts:17-19` (pre-existing, untouched) — the comment above `sweepAuthArtifacts` still says `node_modules/payload/dist/collections/operations/local/delete.js` defaults `overrideAccess` to `true`, whereas `payload@4.0.0-beta.15` defaults `overrideAccess = false`. Keeping `overrideAccess` explicit at every call site remains worthwhile.

## Test quality

Tests added: 1 (`sees every registered app collection, so an owned one cannot hide from the test below`) · tests modified: 1 (`cascadeDelete` main test) · green against `$BASE` (assert nothing new): 0 production-behaviour tests (the 1 newly added test passes at `$BASE` as an intentional anti-vacuity guard on the test's own collection loader, and the modified `cascadeDelete` test fails red against `$BASE` on missing `"feed-adds"`) · tautology shapes found: 0 · removal tests found: 0. `WHAT THIS CANNOT OBSERVE.` is present beside the `cascadeDelete` test per `.claude/rules/no-test-database.md` and points to `scripts/gate-account-delete.mjs` for real-Mongo proof.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (119 files, 1,758 tests), and `node scripts/gate-emdash-oracle.mjs` all pass. `scripts/gate-account-delete.mjs` was not executed locally (no live lane running) and will run in CI's reader gate suite.
- **Commit hygiene:** Working tree had 0 uncommitted changes at review start; two focused commits (`0a9f1ca` and `07420b6`) with clean messages and no AI attribution. Commit this review doc if keeping it on the branch (`riverbed#18 pre-PR review 1`).
- **Likely reviewer asks:** Confirmation that `node scripts/gate-account-delete.mjs` (especially `--case=cascade` and `--case=isolation`) passes in CI against live MongoDB.

## Verdict

**Ready to open a PR as-is.** Zero blocking findings (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW).
