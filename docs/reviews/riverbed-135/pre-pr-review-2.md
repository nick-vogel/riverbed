# Pre-PR review: riverbed#135 Stop writing version history for feeds, items and poll outcomes (adversarial)

**Branch:** `riverbed-135-no-machine-history` vs `origin/main` (merge-base `fbb8c4cf`, Merge pull request #97 from nick-vogel/riverbed-96-staging-build)
**Reviewed at:** HEAD `05180de2` (riverbed#135 pre-PR review 1), 9 files total (+219 / −41)
**Reviewed against:** issue `nick-vogel/riverbed#135`, PR `#137`, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-30
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Passed (0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Passed (0 errors) |
| Unit test suite | `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run` | Passed (168 files, 2,353 tests) |
| Production build | `pnpm build` (`vite build`) | Passed |
| Attack 1: PR #137 one-time `mongosh` clean-up command | Executed the exact `mongosh` snippet from PR `#137` against a throwaway MongoDB with 5-minute-old rows, 30-minute-old rows, and already-dropped collections; inspected real `_<slug>_versions` documents and indexes in local `riverbed` DB | Held (refused with 0 drops when a row was 5 min old; dropped all three and printed `still there: 0` at 30 min; idempotent on second run; real Payload version rows store BSON `Date` on indexed `updatedAt`) |
| Attack 2: All live write paths on `feeds`, `items`, `poll-outcomes` + legacy rows resilience | Live dev server on throwaway DB (`adv_135_live`): REST create/update/bulk update, Local API `pollFeeds` and `/app-save` extraction, GraphQL `createFeed`/`updateFeed`/`createItem`/`updateItem`, GraphQL schema introspection, REST `/api/<slug>/versions`, and updates/deletes (`cascadeOnFeedDelete`) with pre-existing legacy version rows | Held (0 version collections created across all write paths; REST `/versions` returned `404` on all three and `200` on `users`/`subscriptions`/`saves`; GraphQL omitted all Feed/Item/PollOutcome version ops; pre-existing legacy rows did not break updates or feed-delete cascade, and cascade still cleared `_item-states_versions` and `_subscriptions_versions`) |
| Attack 3: Concurrent writes and poll cycles | Live dev server: `Promise.all` of 10 parallel `PATCH /api/feeds/:id`, 10 parallel `PATCH /api/items/:id`, and 5 parallel `GET /api/payload-jobs/run` | Held (0 HTTP 500s; `_feeds_versions`, `_items_versions`, `_poll-outcomes_versions` remained absent; `poll-outcomes` remained a singleton with 1 row) |
| Attack 4: Account deletion across all kept versioned user-data collections | Live dev server + Mailpit: signed up a reader via OTP, seeded all owned stores plus `/app-waitlist`, confirmed non-zero version rows across all 10 collections, completed real `POST /auth/delete-user` + emailed callback, then inspected every `_<slug>_versions` collection; preserved vitest repro in `docs/reviews/riverbed-135/repro/adv-waitlist-versions-delete.repro.test.ts` | **Broke** (pre-existing, untouched: all 9 collections deleted via Payload Local API dropped to `0` version rows, but `_waitlist_versions` kept `1` row holding the deleted user's email because `sweepAuthArtifacts` deletes `waitlists` directly via raw MongoDB) |
| Attack 5: Taxonomy, cleanup helpers, and residue classification on fresh vs legacy DB | Executed `collection-taxonomy.mjs`, `residue-categories.mjs`, `_fixture-cleanup.mjs`, and `purge-gate-residue.mjs` (dry-run and `--apply`) against both a fresh DB (missing the three version collections) and a legacy DB (with live, fixture, and orphan rows in all three) | Held (`versions: 'old-rows'` stayed truthy across every derivation; fresh DB skipped absent collections without creating them; legacy DB swept fixture and orphan rows while preserving live parents' rows) |
| Attack 6: `scripts/gate-poll.mjs` version assertions on a DB with pre-existing legacy rows | Executed `gate-poll.mjs`'s `poll-outcomes` reset, poll cycles, item edit, and `historyRows` assertions against a live server whose throwaway DB was pre-seeded with a stale `poll-outcomes` doc and legacy rows in all three `_<slug>_versions` collections | Held (`subscriptions` positive control held at `1`, and `feeds`, `items`, `poll-outcomes` all reported `0` new version rows without false-failing on legacy rows) |
| Attack 7: `src/collections/versions.test.ts` and `buildConfig` edge cases | Executed vitest probes loading `payload.config.ts` with `POSTGRES_URL` also set, checking all `payload-*` internals, and running `buildConfig` directly with omitted `versions` vs `versions: false` | Held (all 6 `payload-*` collections resolved `versions` off; omitted `versions` resolved `{ drafts: false, maxPerDoc: 100 }` while `versions: false` deleted the key; `MONGODB_URL` took precedence over `POSTGRES_URL`) |
| Attack 8: `GET /api/access` and Admin panel routes (including bookmarked `/versions` URLs) | Live dev server authenticated as admin: queried `GET /api/access` and fetched `/admin/collections/feeds`, `/admin/collections/feeds/:id`, `/admin/collections/items/:id`, `/admin/collections/feeds/:id/versions`, `/admin/collections/items/:id/versions` | Held (`readVersions` absent on `feeds`, `items`, `poll-outcomes` and present on `saves`; all 5 admin routes returned HTTP `200` with no 500 errors) |
| Attack 9: Live MongoDB profiler command counts (AC 4) | Live dev server with MongoDB profiling level 2: ran 2 poll cycles with 0 new items and 2 cycles with 1 new item, counting non-system collection commands | Held (`0` version commands issued; 0-new-item cycles issued 37 commands vs 39 with 1 new item, confirming the exact `+2` delta per new item; extra commands over PR's 34/36 accounted for by JWT auth `users` queries and domain check) |
| Attack 10: `docs/payload-v4-feedback.md` entry 22 citations and 100-version cap | Verified exact lines in `node_modules/payload/dist/collections/config/defaults.js:128`, `sanitize.js:264-270,293`, `deleteByID.js:136`, `delete.js:234,336`; executed 1 create + 105 `PATCH /api/folders/:id` updates on live server | Held (all citations match installed `payload@4.0.0-beta.15`; `_folders_versions` stayed capped at exactly `100` rows) |
| Attack 11: `scripts/gate-version-orphans.mjs` and `scripts/check-indexes.mjs` | Executed `node scripts/gate-version-orphans.mjs` and `node scripts/check-indexes.mjs` against the lane DB | Held (both exited `0`, all assertions passed) |

**Overall:** Every change and acceptance criterion introduced by `riverbed-135-no-machine-history` held under execution across REST, Local API, GraphQL, concurrent writes, Admin routes, MongoDB profiling, cleanup tools, and the PR clean-up command. One **pre-existing, untouched** **MEDIUM** defect was proved outside this branch's diff: account deletion removes `waitlists` rows directly via the raw MongoDB driver in `sweepAuthArtifacts`, bypassing Payload's version cleanup and leaving the deleted user's email behind in `_waitlist_versions` even though `waitlist` keeps version history on. Because this branch neither introduced nor widened it, it is follow-up ticket material rather than a merge blocker for `riverbed#135`.

## Confirmed Issues

### 1. Account deletion leaves the deleted user's email behind in `_waitlist_versions` — MEDIUM

- **Location:** `src/lib/accountDelete.ts:155-163` (`sweepAuthArtifacts`), called from `src/lib/auth.ts:110-112` (`user.deleteUser.afterDelete`)
- **Attribution:** Pre-existing, untouched (`git show fbb8c4cf:src/lib/accountDelete.ts` shows `await db.collection('waitlists').deleteMany({ email })` was already on `origin/main`, last touched prior to `ef9dede`; `git log --oneline -S"db.collection('waitlists').deleteMany" fbb8c4cf..HEAD` returns empty). This branch kept `waitlist` versioned (`src/collections/versions.test.ts:46`), matching `$BASE`, so it neither created nor widened the defect.
- **Real-world trigger:** Any reader who joined the waitlist via `/app-waitlist` before signing up and later deletes their account through `/account`. Better Auth runs `beforeDelete` (`cascadeDelete`) and `afterDelete` (`sweepAuthArtifacts`), which deletes the live `waitlists` document via raw MongoDB while leaving its `_waitlist_versions` document (holding `version.email`) permanently in the database.

**Evidence** — `src/lib/accountDelete.ts:155-163` deletes `waitlists` directly through the MongoDB driver, bypassing Payload's `delete` operation (`node_modules/payload/dist/collections/operations/delete.js:336`, `if (collectionConfig.versions) await deleteCollectionVersions(...)`):

```ts
export const sweepAuthArtifacts = async (db: Db, user: { id: string; email: string }): Promise<void> => {
  const email = user.email.toLowerCase()
  await db.collection('passkey').deleteMany({ userId: { $in: idMatchers(user.id) } })
  await db.collection('verification').deleteMany({
    $or: [{ value: user.id }, { identifier: { $regex: `-otp-${escapeRegex(email)}$` } }],
  })
  await db.collection('authOtpCounters').deleteMany({ email })
  await db.collection('waitlists').deleteMany({ email })
}
```

**Failure mode** — Proved both live against the running server (Attack 4) and in the preserved vitest repro (`docs/reviews/riverbed-135/repro/adv-waitlist-versions-delete.repro.test.ts`):
1. Live run: signed up `adv135-del-1798685628172@riverbed.test`, seeded all owned stores plus `POST /app-waitlist`, verified all 10 version collections had `>= 1` row (`_waitlist_versions: 1`), completed `POST /auth/delete-user` + emailed callback (`302 /account?deleted=1`). Afterwards, all 9 collections deleted via Payload (`_users_versions`, `_subscriptions_versions`, `_saves_versions`, `_item-states_versions`, `_api-tokens_versions`, `_folders_versions`, `_capture-templates_versions`, `_opml-imports_versions`, `_refresh-outcomes_versions`) had `0` matching rows, while `_waitlist_versions` still held `1` row with `version.email === 'adv135-del-1798685628172@riverbed.test'`.
2. Preserved vitest repro fails on line 57: `AssertionError: expected [ { _id: 'wlv-1', …(2) } ] to have a length of +0 but got 1`.

**Recommended fix** — Route `waitlist` deletion through Payload's Local API (`payload.delete`) instead of raw MongoDB so Payload removes `_waitlist_versions` alongside the `waitlists` row, and cover the rare case where a Better Auth user has no mirrored Payload `users` doc yet:

In `src/lib/accountDelete.ts`:

```diff
+export const deleteWaitlistForEmail = async (payload: Payload, email: string): Promise<void> => {
+  const normalized = email.toLowerCase()
+  const result = await payload.delete({
+    collection: 'waitlist',
+    where: { email: { equals: normalized } },
+    overrideAccess: true,
+  })
+  if (result.errors.length > 0) {
+    throw new Error(`Account deletion failed while removing waitlist rows for ${normalized}`)
+  }
+}
+
 export const cascadeDelete = async (payload: Payload, actingUser: User): Promise<void> => {
   for (const slug of OWNER_DELETABLE_COLLECTIONS) {
     const result = await payload.delete({
@@ -122,6 +133,7 @@ export const cascadeDelete = async (payload: Payload, actingUser: User): Promise
   if (feedAddsResult.errors.length > 0) {
     throw new Error(`Account deletion failed while removing feed-adds rows for user ${actingUser.id}`)
   }
+  await deleteWaitlistForEmail(payload, actingUser.email)
   const userResult = await payload.delete({
     collection: 'users',
     where: { id: { equals: actingUser.id } },
@@ -159,5 +171,4 @@ export const sweepAuthArtifacts = async (db: Db, user: { id: string; email: stri
     $or: [{ value: user.id }, { identifier: { $regex: `-otp-${escapeRegex(email)}$` } }],
   })
   await db.collection('authOtpCounters').deleteMany({ email })
-  await db.collection('waitlists').deleteMany({ email })
 }
```

And in `src/lib/auth.ts:104-108` so a Better Auth user with no Payload `users` doc still deletes their waitlist signup and its versions:

```diff
-        const actingUser = await resolvePayloadUserForDeletion(payload, user.email)
-        if (actingUser) await cascadeDelete(payload, actingUser)
+        const actingUser = await resolvePayloadUserForDeletion(payload, user.email)
+        if (actingUser) {
+          await cascadeDelete(payload, actingUser)
+        } else {
+          await deleteWaitlistForEmail(payload, user.email)
+        }
```

**Remediation brief**
- **Design intent:** Every Payload collection that keeps version history (`versions: true`) must be deleted through Payload's Local API so Payload's `delete` operation removes the corresponding `_<slug>_versions` rows automatically. Do NOT add a hand-typed `'_waitlist_versions'` literal in `sweepAuthArtifacts`, because `scripts/lib/collection-taxonomy.test.mjs:306-315` intentionally fails the build on any literal `_*_versions` string under `src/` or `scripts/`. Moving `waitlist` deletion to `payload.delete({ collection: 'waitlist', where: { email: { equals: email.toLowerCase() } }, overrideAccess: true })` follows the same documented `overrideAccess: true` pattern used for `refresh-outcomes` and `feed-adds` (whose `delete` access is closed to readers), stays idempotent on zero-match retries, preserves crash-biased ordering (runs in `beforeDelete` before the `users` doc and Better Auth identity are deleted), and handles `actingUser === null` via the `else` branch in `src/lib/auth.ts`. Note that `payload.delete` deletes version rows only for live `waitlists` parents; any already-orphaned `_waitlist_versions` rows in production from accounts deleted prior to this fix require a one-time orphan sweep (rows whose `parent` no longer exists in `waitlists`).
- **Full surface:**
  - `src/lib/accountDelete.ts:9-60,92-163` (add `deleteWaitlistForEmail`, call it from `cascadeDelete` before deleting `users`, remove `db.collection('waitlists').deleteMany({ email })` from `sweepAuthArtifacts`, and update the module's `overrideAccess: true` budget note from three to four documented sites)
  - `src/lib/auth.ts:9,105-107` (import `deleteWaitlistForEmail` and call it when `actingUser` is null)
  - `src/lib/accountDelete.test.ts:10,122,160-258` (include `'waitlist'` in `OVERRIDE_EXEMPT_SLUGS` and key check on `email` in `cascadeDelete` test, add a unit test for `deleteWaitlistForEmail`, and remove `'waitlists'` from `sweepAuthArtifacts`'s expected store list)
  - `scripts/gate-account-delete.mjs:620-630,900-960` (assert `_waitlist_versions` holds `> 0` row(s) before deletion and `0` after in `runCascade`, and `0` for A / intact for B in `runIsolation`, deriving the collection name via `versionsCollectionForSlug('waitlist')` from `scripts/lib/collection-taxonomy.mjs`)
- **Must preserve:**
  - Crash-biased ordering (`users` deleted last in `cascadeDelete`, Better Auth identity deleted after `beforeDelete`).
  - Mixed-case emails still normalized via `.toLowerCase()` before matching `waitlist.email`.
  - Two-user isolation: deleting user A removes only user A's `waitlists` and `_waitlist_versions` rows, leaving user B's intact.
  - Zero hand-typed `_*_versions` string literals in `src/` or `scripts/`.
  - Suites: `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run` (including `src/lib/accountDelete.test.ts` and `scripts/lib/collection-taxonomy.test.mjs`), `pnpm typecheck`, `pnpm lint`, and `node scripts/gate-account-delete.mjs`.
- **Do not touch:** `src/collections/Waitlist.ts` (`versions` stays enabled per `riverbed#135` AC 3 and `src/collections/versions.test.ts:46`), `src/collections/Feeds.ts`, `src/collections/Items.ts`, `src/collections/PollOutcomes.ts`, and `scripts/lib/collection-taxonomy.mjs`.
- **Proof:** `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run --config docs/reviews/riverbed-135/repro/vitest.config.ts --root .`

## Reviewed and Dismissed

- held: Attack 1 — PR `#137`'s one-time `mongosh` clean-up command refused without dropping when any row was 5 minutes old, dropped all three collections (`still there: 0`) once all rows were 30 minutes old, ran idempotently a second time, and inspected real `riverbed` MongoDB `_<slug>_versions` collections confirming `updatedAt` is an indexed BSON `Date`.
- cleared: Attack 1 ISO-string `updatedAt` edge case (`+(isoString)` yields `NaN`, which would bypass `Date.now() - newest < 20 * 60 * 1000`) — manufactured input with no writer in the system: Payload's Mongoose timestamps schema writes `updatedAt` exclusively as a BSON `Date` (verified on real `_<slug>_versions` rows in local MongoDB).
- held: Attack 2 — live REST create/update/bulk update, Local API `pollFeeds` and `/app-save` extraction, and GraphQL `createFeed`/`updateFeed`/`createItem`/`updateItem` created zero `_feeds_versions`, `_items_versions`, or `_poll-outcomes_versions` collections; REST `/versions` returned `404` on all three and `200` on `users`/`subscriptions`/`saves`; GraphQL introspection showed zero Feed/Item/PollOutcome version operations; pre-existing legacy version rows did not break updates or `cascadeOnFeedDelete`, and cascade still deleted `_item-states_versions` and `_subscriptions_versions`.
- held: Attack 3 — 10 parallel `PATCH /api/feeds/:id`, 10 parallel `PATCH /api/items/:id`, and 5 parallel `GET /api/payload-jobs/run` requests produced 0 HTTP 500s, created none of the three version collections, and kept `poll-outcomes` at 1 document.
- held: Attack 5 — `collection-taxonomy.mjs`, `residue-categories.mjs`, `_fixture-cleanup.mjs`, and `purge-gate-residue.mjs` (dry-run and `--apply`) cleanly skipped absent `_feeds_versions`/`_items_versions`/`_poll-outcomes_versions` on a fresh DB without creating them, and swept fixture and orphaned rows while keeping live-parent rows on a legacy DB.
- held: Attack 6 — `scripts/gate-poll.mjs`'s `poll-outcomes` reset, item edit, and `historyRows` assertions passed against a live DB pre-seeded with stale `poll-outcomes` and legacy rows in all three version collections (`subscriptions` positive control held at `1`; all three disabled collections reported `0` new rows).
- not run: full `node scripts/gate-poll.mjs` via lane Mailpit — `pnpm mail:up` failed with Docker host error `all predefined address pools have been fully subnetted`, preventing the lane-owned Mailpit container required by `requireLane({ mail: true })` from starting; the new version-history block and `poll-outcomes` reset were executed directly against the live dev server and MongoDB in Attack 6, and Attack 2 exercised the full poll cycle.
- held: Attack 7 — vitest probes against `payload.config.ts` and `buildConfig` confirmed all 6 `payload-*` internal collections have versions off, omitted `versions` defaults to `{ drafts: false, maxPerDoc: 100 }`, `versions: false` deletes `versions` on the sanitized config, and `MONGODB_URL` takes precedence over `POSTGRES_URL`.
- held: Attack 8 — `GET /api/access` omitted `readVersions` on `feeds`, `items`, and `poll-outcomes` while keeping it on `saves`; all 5 tested Admin panel routes (including bookmarked `/admin/collections/feeds/:id/versions` and `/admin/collections/items/:id/versions`) returned HTTP `200` with no 500 errors.
- held: Attack 9 — live MongoDB profiling (level 2) over 4 poll runs confirmed `0` version-collection commands and an exact `+2` command delta for one new item (`37 -> 39`, matching PR `#137`'s `+2` new-item delta).
- held: Attack 10 — every code citation in retracted `docs/payload-v4-feedback.md` entry 22 matched installed `payload@4.0.0-beta.15` (`defaults.js:128`, `sanitize.js:264-270,293`, `deleteByID.js:136`, `delete.js:234,336`), and 1 create + 105 live `PATCH /api/folders/:id` updates stayed capped at exactly `100` rows in `_folders_versions`.
- held: Attack 11 — `node scripts/gate-version-orphans.mjs` and `node scripts/check-indexes.mjs` both exited `0` with all assertions passing against the lane DB.

## Verdict

**No proven breaks introduced by `riverbed-135-no-machine-history`.** All five acceptance criteria of `nick-vogel/riverbed#135` held under execution.

One **MEDIUM** **pre-existing, untouched** break was proved outside this branch's diff:

1. **Finding 1 (MEDIUM, pre-existing, untouched):** Account deletion removes `waitlists` rows directly through the raw MongoDB driver in `sweepAuthArtifacts`, bypassing Payload's version cleanup and leaving the deleted user's email behind in `_waitlist_versions`. Because this branch did not introduce or widen the defect, it is follow-up ticket material rather than a merge blocker for `riverbed#135` / PR `#137`.
