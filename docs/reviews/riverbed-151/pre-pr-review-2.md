# Pre-PR review: riverbed#151 Delete the waitlist signup through Payload, so its version history goes with the account (adversarial)

**Branch:** `riverbed-151-waitlist-history` vs `origin/main` (merge-base `9315779c97eb9dde837b0a2bc5de2d0fc7d2eef7`, `Merge pull request #150 from nick-vogel/note-words`)
**Reviewed at:** HEAD `d2342ce08e40aec965a5cdd8dc35588bc9b49b14` (`riverbed#151 pre-PR review 1`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc and its repro), 5 files total, +406 / −49 (`src/lib/accountDelete.ts`, `src/lib/accountDelete.test.ts`, `src/lib/auth.ts`, `scripts/gate-account-delete.mjs`, plus `docs/reviews/riverbed-151/pre-pr-review-1.md`)
**Reviewed against:** `nick-vogel/riverbed#151` ("Deleting an account leaves the email in the waitlist's version history"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and global review rules (prior review doc skipped per adversarial pass rules)
**Date:** 2026-12-31
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Working surface & commit range | `review-source`, `git diff --stat` / `--name-status` / `git log --oneline` from `9315779` to `d2342ce` (`c1041a1` + `d2342ce`) | Clean tree before doc write; 5 files (+406 / −49) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Full unit & DOM suite | `pnpm exec vitest run --reporter=dot` | Pass (190 files, 2,918 tests) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | Pass (all 3 exit 0) |
| Attack 1: Real Payload v4 + MongoDB `deletePayloadData` (with & without `users` row, mixed-case + `+`/`.` emails, multi-version history, admin-locked waitlist doc, zero-waitlist account, bystanders + lookalikes) | Vitest harness against real `getPayload({ config })` and ephemeral MongoDB database | **Held** (all departing `users`, `_users_versions`, `waitlists`, `_waitlist_versions`, and locks removed; bystanders and lookalikes intact) |
| Attack 2: Admin edits `waitlist.email` in `/admin` before original email's account is deleted | Real Payload v4 + MongoDB probe + code inspection of `src/app/app-waitlist.ts` and `src/collections/Waitlist.ts` | **Cleared** (no app write path updates `waitlist.email`; deleting a live row's history belonging to another email would corrupt that row) |
| Attack 3: Leading/trailing whitespace in `email` passed to `deletePayloadData` | Real Payload v4 + MongoDB probe + `zod` `z.email()` check + Better Auth email-otp/magic-link inspection | **Cleared** (`z.email().safeParse(' a@b.com ').success === false`; Better Auth and Payload `Users` reject whitespace at signup) |
| Attack 4: Concurrent double `deletePayloadData` (with & without `users` row) | `Promise.allSettled([deletePayloadData, deletePayloadData])` against real Payload v4 + MongoDB | **Held** (both resolved cleanly on both paths; 0 `waitlists` and 0 `_waitlist_versions` remaining) |
| Attack 5: `payload.db.deleteMany` failure on `waitlist`, followed by retry | Real Payload v4 + MongoDB probe injecting a one-shot error on `payload.db.deleteMany` for `waitlist` | **Held** (`deletePayloadData` threw matching `/waitlist/`, `users` and `waitlists` survived, retry removed all rows and versions) |
| Attack 6: Isolated `payload.db.deleteVersions` fault while `payload.db.deleteMany` immediately succeeds | Real Payload v4 + MongoDB probe + inspection of `node_modules/payload/dist/versions/deleteCollectionVersions.js:18-24` | **Cleared** (pre-existing Payload 4.0.0-beta.15 core behavior across all 11 versioned collections in `cascadeDelete`, including `users`/`_users_versions`; untouched by this branch) |
| Attack 7: Real Better Auth `/auth/delete-user/callback` HTTP handler (`src/lib/auth.ts`) with no `users` row, plus mid-deletion failure & retry | Vitest invoking `auth.handler` with signed Better Auth session cookie against real Payload v4 + MongoDB | **Held** (302 to `/`, all waitlist/history/BA rows removed; on forced waitlist failure returns 500 with BA `user`/`session`/`waitlists` intact, second token returns 302 and cleans everything) |
| Attack 8: `scripts/gate-account-delete.mjs` `runNoUsersRow` fixture cleanup on happy path and failure path | Real Payload v4 + MongoDB + real `cleanupFixtures` (`scripts/_fixture-cleanup.mjs`) + preserved repro `docs/reviews/riverbed-151/repro/break-151.repro.test.ts` | **Broke** — Confirmed Issue 1 (**LOW**): direct Mongo `db.collection('users').deleteOne` orphans `_users_versions` on every passing run and `runNoUsersRow` has no `finally` cleanup for failure paths |
| Attack 9: `scripts/gate-account-delete.mjs` `runIsolation` `waitlistHistoryFor({ $in: emails })` cleanup query and full-run waitlist rate-limit budget | Real Payload v4 + MongoDB execution of `waitlistHistoryFor({ $in: emails })` + count of `POST /app-waitlist` calls vs `src/lib/waitlistLimit.ts` (`MAX_PER_WINDOW = 5`) | **Held** (`{ 'version.email': { $in: emails } }` removes A and B histories while preserving C; full 7-case run makes 4 submits <= 5 after `emptyCrossRunState()`) |
| Attack 10: `$BASE` discrimination oracle, Step 3 `overrideAccess: true` budget, `.claude/rules/no-test-database.md`, `void` policy, em-dash check, and `gate-suites.mjs` membership | `git show 9315779:src/lib/accountDelete.ts`, real Mongo `$BASE` deleteMany check, shell checks on `src/lib/accountDelete.ts`, `git diff`, and `scripts/lib/gate-suites.mjs` | **Held** (`$BASE` leaves `_waitlist_versions` behind; exactly 4 `overrideAccess: true` code lines; `no-test-database.md` satisfied; 0 new `void`/`eslint-disable`/em-dash; `gate-account-delete.mjs` in `readerMembers`) |

**Overall:** Every production path in `src/lib/accountDelete.ts` and `src/lib/auth.ts` holds up against real Payload v4 (`4.0.0-beta.15`), MongoDB, and Better Auth's `/auth/delete-user/callback` HTTP handler — including accounts with a `users` row, accounts with no `users` row, mixed-case and special-character emails, multi-version waitlist history, admin-locked waitlist documents, concurrent double deletion, failure-and-retry, and bystander isolation. One **LOW** introduced break was proved by execution in the new test-gate case `runNoUsersRow` (`scripts/gate-account-delete.mjs:600,621-624`), which deletes the fixture's `users` document directly in Mongo without removing `_users_versions` and without a `finally` cleanup block, leaving an orphaned `_users_versions` row after every run. There are zero merge blockers; Finding 1 can be fixed in-branch or tracked as a follow-up.

## Confirmed Issues

### 1. `gate-account-delete` `runNoUsersRow` orphans a `_users_versions` document on every passing run and leaves full fixture residue on failure — LOW
- **Location:** `scripts/gate-account-delete.mjs:600` and `scripts/gate-account-delete.mjs:621-624`
- **Attribution:** Introduced by this branch. `git show 9315779c97eb9dde837b0a2bc5de2d0fc7d2eef7:scripts/gate-account-delete.mjs` contains no `runNoUsersRow` function; commit `c1041a18c09973fa9789ea5e287f4a0087c6a4bc` (`riverbed#151 Delete the waitlist signup through Payload, so its version history goes with the account`) added `runNoUsersRow`.
- **Real-world trigger:** Every single passing run of `node scripts/gate-account-delete.mjs` (a member of `pnpm gate:reader`) or `node scripts/gate-account-delete.mjs --case=no-users-row` creates a Payload `users` document and its `_users_versions` row during `otpLogin`, deletes only `users` directly in Mongo at line 600, and then runs `cleanupRun()` (`scripts/_fixture-cleanup.mjs`), which resolves `userIds` from `db.collection('users')` and therefore never deletes the orphaned `_users_versions` row. On an early exit or failure after line 600 (e.g., when running `--case=no-users-row` against a broken deletion path), `cleanupFixtures` finds zero `users` and zero `feeds` matching the stamp, returns early at `scripts/_fixture-cleanup.mjs:184`, and also leaves behind `waitlists`, `_waitlist_versions`, Better Auth `user`, `session`, `verification`, and `authOtpCounters`. Rated **LOW** because this is test-gate fixture residue with no production user path and `scripts/purge-gate-residue.mjs --apply` still sweeps orphaned versions in dev/lane databases.

**Evidence** — `scripts/gate-account-delete.mjs:599-625`:
```js
    await page.goto('about:blank')
    await db.collection('users').deleteOne({ email: emailLc })
    const counts = async () => ({
      users: await db.collection('users').countDocuments({ email: emailLc }),
      waitlists: await db.collection('waitlists').countDocuments({ email: emailLc }),
      history: await db.collection(WAITLIST_HISTORY).countDocuments(waitlistHistoryFor(emailLc)),
    })
```
```js
  } finally {
    await browser.close()
    await mc.close()
  }
```

**Failure mode** — Proved by executing Payload `users` + `waitlist` creation, `db.collection('users').deleteOne({ email })`, `deletePayloadData`, `sweepAuthArtifacts`, and the real `cleanupFixtures({ users, feeds })` from `scripts/_fixture-cleanup.mjs` against real Payload v4 + MongoDB (`docs/reviews/riverbed-151/repro/break-151.repro.test.ts`):
- On the happy path, `cleanupFixtures` returns `{}` and `_users_versions` still contains 1 orphaned row for `{ 'version.email': email }`.
- On a failure path after line 600, `cleanupFixtures` returns `{}` and leaves 1 row each in `_users_versions`, `user`, `session`, `waitlists`, and `_waitlist_versions`.

**Recommended fix** — Remove the `_users_versions` history row alongside the manual `users` deletion in `runNoUsersRow`, and add a scoped `finally` cleanup mirroring `runIsolation` (`scripts/gate-account-delete.mjs:1018-1037`):
```diff
   const browser = await chromium.launch({ headless: true })
   const ctx = await browser.newContext({ serviceWorkers: 'block' })
   const page = await ctx.newPage()
+  let baUserId = null
   try {
     await otpLogin(page, EMAIL)
+    const baUser = await db.collection('user').findOne({ email: ciExact(EMAIL) })
+    if (baUser) baUserId = baUser._id
     const seeded = await ctx.request.post(`${BASE}/app-waitlist`, { data: { email: EMAIL } })
     assert(seeded.status() < 300, `seed via real path: POST /app-waitlist seeds a waitlist row for the same email (${seeded.status()})`)
     precondition(await requestDeletionViaPanel(page), 'fixture: the deletion request is made through the panel')
     const link = await deleteLinkFor(EMAIL)
     assert(Boolean(link), 'the deletion email carries the callback link')
     if (!link) return
 
     await page.goto('about:blank')
+    const userDoc = await db.collection('users').findOne({ email: emailLc }, { projection: { _id: 1 } })
     await db.collection('users').deleteOne({ email: emailLc })
+    if (userDoc) {
+      await db.collection(versionsCollectionForSlug('users')).deleteMany({ parent: userDoc._id })
+    }
     const counts = async () => ({
       users: await db.collection('users').countDocuments({ email: emailLc }),
       waitlists: await db.collection('waitlists').countDocuments({ email: emailLc }),
       history: await db.collection(WAITLIST_HISTORY).countDocuments(waitlistHistoryFor(emailLc)),
     })
     const before = await counts()
     assert(before.users === 0, 'before-count: the account has no Payload users row')
     assert(before.waitlists > 0, `before-count: waitlists holds ${before.waitlists} row(s) for the lowercased fixture email`)
     assert(before.history > 0, `before-count: ${WAITLIST_HISTORY} holds ${before.history} row(s) for the lowercased fixture email`)
 
     await openDeleteLink(assert, page, link)
 
     const after = await counts()
     assert(after.waitlists === 0, `no users row: waitlists: ${before.waitlists} row(s) before, ${after.waitlists} after`)
     assert(after.history === 0, `no users row: ${WAITLIST_HISTORY}: ${before.history} row(s) before, ${after.history} after`)
   } finally {
     await browser.close()
+    await db.collection('waitlists').deleteMany({ email: emailLc }).catch(() => {})
+    await db.collection(WAITLIST_HISTORY).deleteMany(waitlistHistoryFor(emailLc)).catch(() => {})
+    await db.collection('authOtpCounters').deleteMany({ email: emailLc }).catch(() => {})
+    await db.collection(versionsCollectionForSlug('users')).deleteMany({ 'version.email': emailLc }).catch(() => {})
+    await db
+      .collection('verification')
+      .deleteMany({
+        $or: [
+          ...(baUserId ? [{ value: String(baUserId) }] : []),
+          { identifier: { $regex: `-otp-${escapeRe(emailLc)}$` } },
+        ],
+      })
+      .catch(() => {})
+    if (baUserId) {
+      await db.collection('session').deleteMany({ userId: anyId(baUserId) }).catch(() => {})
+      await db.collection('account').deleteMany({ userId: anyId(baUserId) }).catch(() => {})
+      await db.collection('passkey').deleteMany({ userId: anyId(baUserId) }).catch(() => {})
+      await db.collection('user').deleteMany({ _id: baUserId }).catch(() => {})
+    }
     await mc.close()
   }
```

**Remediation brief**
- **Design intent:** `runNoUsersRow` simulates an account that exists in Better Auth with no Payload `users` document by deleting the fixture's `users` document after `otpLogin` and before opening the deletion link. Because Payload v4 defaults `versions: true` on `users`, deleting `users` straight in Mongo without deleting `_users_versions` leaves an orphaned version row that `cleanupFixtures` (`scripts/_fixture-cleanup.mjs:183-184,268-274`) cannot reach once the parent `users` row is gone. Deleting `_users_versions` alongside `users` makes the simulated no-users-row database state clean, and a scoped `finally` block (matching `runIsolation` at `scripts/gate-account-delete.mjs:1018-1037`) ensures early exits or deletion failures do not leave fixture rows behind either. Every `deleteMany` in `finally` catches errors with `.catch(() => {})` so cleanup failures never mask a real gate failure and `mc.close()` always runs; `scripts/purge-gate-residue.mjs --apply` remains the backstop if Mongo is unreachable during `finally`.
- **Full surface:** `scripts/gate-account-delete.mjs:584-627` (`runNoUsersRow`). `versionsCollectionForSlug`, `WAITLIST_HISTORY`, `waitlistHistoryFor`, `ciExact`, `anyId`, and `escapeRe` are already imported/defined in `scripts/gate-account-delete.mjs:29,129,132,135,144-145`.
- **Must preserve:** All existing assertions in `runNoUsersRow` (`before.users === 0`, `before.waitlists > 0`, `before.history > 0`, `openDeleteLink`, `after.waitlists === 0`, `after.history === 0`), the page parking (`await page.goto('about:blank')`) before removing the `users` row, and all other cases in `scripts/gate-account-delete.mjs` (`confirm`, `cascade`, `identity`, `session`, `isolation`, `privilege`) plus `pnpm exec vitest run` (`scripts/lib/gate-suites.test.mjs`, `scripts/lib/lane.test.mjs`).
- **Do not touch:** Do not alter `scripts/_fixture-cleanup.mjs` (its user-ID-keyed design is intentional per its docblock at lines 257-267), do not alter `runIsolation`'s `finally` block (verified in Attack 9), and do not change `src/lib/accountDelete.ts` or `src/lib/auth.ts` (verified in Attacks 1, 4, 5, and 7).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-151/repro/break-151.vitest.config.ts --root .` (fails red now because `runNoUsersRow` deletes `users` directly in Mongo without removing `_users_versions` and without cleaning `waitlists`/`WAITLIST_HISTORY` in `finally`; must pass green after the fix).

## Reviewed and Dismissed

- held: Attack 1 — real Payload v4 + MongoDB `deletePayloadData` removed `users`, `_users_versions`, `waitlists`, `_waitlist_versions` (multi-version), and admin `payload-locked-documents` locks for mixed-case `+`/`.` emails on both the users-row and no-users-row paths, handled zero-waitlist accounts idempotently, and left bystander and lookalike rows untouched.
- cleared: Attack 2 — `src/app/app-waitlist.ts:45-50` only creates waitlist rows (recovering duplicates without updating), so no app write path rewrites `waitlist.email`; only a manual admin edit reassigning a row to another person's address could leave an old email in a surviving row's version history, and deleting another live row's history is out of scope.
- cleared: Attack 3 — `zod` `z.email().safeParse(' a@b.com ').success` is `false` and Better Auth's email-otp/magic-link plugins plus Payload's `users.email` field reject leading/trailing whitespace before any user row can be created, so untrimmed email input cannot reach `deletePayloadData` through `src/lib/auth.ts:111`.
- held: Attack 4 — concurrent `Promise.allSettled([deletePayloadData, deletePayloadData])` against real Payload v4 + MongoDB resolved cleanly for both the users-row and no-users-row paths with zero `waitlists` and zero `_waitlist_versions` rows remaining.
- held: Attack 5 — injecting a Mongo failure on `payload.db.deleteMany` for `waitlist` made `deletePayloadData` throw matching `/waitlist/`, preserved `users` and `waitlists`, and succeeded cleanly on retry with zero rows or versions remaining.
- cleared: Attack 6 — `node_modules/payload/dist/versions/deleteCollectionVersions.js:18-24` catches and logs `payload.db.deleteVersions` errors without rethrowing or populating `result.errors`; this is pre-existing Payload 4.0.0-beta.15 core behavior shared by all 11 versioned collections in `cascadeDelete` (including `users`/`_users_versions`) and requires an isolated single-RPC failure on `deleteVersions` while the immediately following `deleteMany` on the same Mongo connection succeeds.
- held: Attack 7 — real Better Auth `auth.handler` on `GET /auth/delete-user/callback` (`src/lib/auth.ts:106-117`) for an account with no `users` row returned `302` to `/` and deleted `waitlists`, `_waitlist_versions`, `user`, `session`, `verification`, and `authOtpCounters`; when waitlist deletion failed it returned `500` leaving Better Auth `user`, `session`, and `waitlists` intact, and a retry with a fresh token returned `302` and cleared everything.
- held: Attack 9 — `waitlistHistoryFor({ $in: emails })` (`{ 'version.email': { $in: emails } }`) in `runIsolation`'s `finally` deleted only the two fixture users' `_waitlist_versions` rows in real Mongo while leaving a third user's row intact, and a full 7-case `gate-account-delete.mjs` run issues 4 `POST /app-waitlist` calls against `MAX_PER_WINDOW = 5` (`src/lib/waitlistLimit.ts:6`) after `emptyCrossRunState()`.
- held: Attack 10 — `$BASE` (`9315779`) direct Mongo `waitlists.deleteMany` leaves `_waitlist_versions` behind while HEAD removes it; `src/lib/accountDelete.ts` holds exactly 4 `overrideAccess: true` code lines; `src/lib/accountDelete.test.ts` satisfies `.claude/rules/no-test-database.md`; diff adds 0 `void`, `eslint-disable`, or em-dash strings; and `scripts/gate-account-delete.mjs` remains in `readerMembers()`.

## Verdict

Ready to open PR with 1 **LOW** follow-up (0 CRITICAL, 0 HIGH, 0 MEDIUM — zero merge blockers; 1 LOW introduced break in `scripts/gate-account-delete.mjs` `runNoUsersRow` fixture cleanup, which can be fixed now or tracked as a follow-up).
