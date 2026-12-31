# Pre-PR review: riverbed#151 Delete the waitlist signup through Payload, so its version history goes with the account

**Branch:** `riverbed-151-waitlist-history` vs `origin/main` (merge-base `9315779c97eb9dde837b0a2bc5de2d0fc7d2eef7`, `Merge pull request #150 from nick-vogel/note-words`)
**Reviewed at:** HEAD `c1041a18c09973fa9789ea5e287f4a0087c6a4bc` (`riverbed#151 Delete the waitlist signup through Payload, so its version history goes with the account`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc), 4 files total, +248 / −49
**Reviewed against:** `nick-vogel/riverbed#151`, `origin/main:docs/reviews/riverbed-135/pre-pr-review-2.md` (Finding 1 brief and preserved repro), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rules
**Date:** 2026-12-31
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Passed (exit 0) |
| Typed lint | `pnpm lint` (`eslint .`) | Passed (exit 0) |
| Full unit suite | `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run` | Passed (190 test files, 2918/2918 tests passed, including `src/lib/accountDelete.test.ts` 9/9 and `scripts/lib/collection-taxonomy.test.mjs` 54/54) |
| Source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | Passed (all exited 0) |
| Preserved repro from `riverbed#135` | Ran `origin/main:docs/reviews/riverbed-135/repro/adv-waitlist-versions-delete.repro.test.ts` against HEAD in `mktemp -d` | Passed (confirmed `waitlist` has `versions` enabled in sanitized `payload.config.ts`, `cascadeDelete` + `sweepAuthArtifacts` leave 0 `waitlists` and 0 `_waitlist_versions` rows) |
| Real Payload `deleteLocal` execution (`actingUser` present, `null`, and zero-match) | Executed `node_modules/payload/dist/collections/operations/local/delete.js` (`deleteLocal` → `createPayloadRequest` → `deleteOperation` → `deleteCollectionVersions`) with `deletePayloadData` against the real `waitlist` collection config and an in-memory `db` adapter in `mktemp -d` | Passed (4/4 sub-cases: mixed-case email with `actingUser: null`, mixed-case email with `actingUser`, and zero-match idempotent retry for both; another user's waitlist row and version row stayed intact) |
| Phase 4.5 red-at-base tautology oracle | Extracted `git show 9315779c97eb9dde837b0a2bc5de2d0fc7d2eef7:src/lib/accountDelete.ts` into `mktemp -d` (no `git worktree add`, per non-Claude reviewer rules) and ran all 6 new/modified assertions from `src/lib/accountDelete.test.ts` against it (stubbing `deletePayloadData` with `$BASE`'s `auth.ts` `beforeDelete` body so assertions ran instead of import-failing) | Held — 6/6 failed red at `$BASE` with behavioural assertion errors (0 vacuous green tests, 0 removal tests, 0 tautology shapes) |
| `void` / `eslint-disable` policy (`CLAUDE.md`) | Filtered `git diff 9315779` to changed lines (`grep -E '^[+-]' \| grep -vE '^(\+\+\+\|---)'`) and searched for `void` / `eslint-disable` | Held (only TypeScript `Promise<void>` return types; 0 expression-position `void`, 0 `eslint-disable`) |
| Live Playwright gate (`scripts/gate-account-delete.mjs`) | Checked `pnpm mail:status` and `curl -sf http://localhost:3023/api/health` (read-only) | Not run — lane Mailpit (`:8048`) and dev server (`:3023`) were not running, and this review does not start infrastructure; needs a live run (`node scripts/gate-account-delete.mjs` / CI) before merge |
| Full base-checkout test run | Not run — non-Claude reviewer runs do not create scratch worktrees with `git worktree add`; base comparison used `git show "$BASE":<path>` in `mktemp -d` instead | Recorded as not run for that reason |

**Overall:** The core fix for `riverbed#151` is sound, minimal, and matches the issue and the `riverbed#135` brief: `waitlist` deletion moved from raw MongoDB in `sweepAuthArtifacts` to Payload's Local API (`deleteWaitlistSignup`) before the `users` document is deleted, and `deletePayloadData` handles accounts without a Payload `users` row while preserving crash-biased ordering, mixed-case normalization, two-user isolation, and `no-test-database.md` compliance. Typecheck, lint, source gates, all 2918 unit tests, the `riverbed#135` repro, real Payload `deleteLocal` execution, and the Phase 4.5 red-at-base oracle all held. Two **LOW** findings remain (no CRITICAL, HIGH, or MEDIUM blockers): the new `runNoUsersRow` gate case orphans a `_users_versions` row on every run by deleting `users` straight in Mongo, and two touched comments in `src/lib/accountDelete.ts` carry stale claims.

## Approach decisions

- Gate scripts that remove a Payload document directly through MongoDB also remove its derived version history via `findOneAndDelete` + `db.collection(versionsCollectionForSlug('<slug>')).deleteMany({ parent: row._id })`, mirroring `scripts/gate-production-boot.mjs:516-517` (never hand-typing `_<slug>_versions` literals, which `scripts/lib/collection-taxonomy.test.mjs` forbids).

## Confirmed Issues

### 1. `runNoUsersRow` in `scripts/gate-account-delete.mjs` deletes the `users` doc directly in Mongo without removing `_users_versions`, leaking an orphaned version row on every run — LOW

- **Location:** `scripts/gate-account-delete.mjs:606-627` (`runNoUsersRow`)
- **Attribution:** Introduced (`git show 9315779:scripts/gate-account-delete.mjs | grep -n runNoUsersRow` returns nothing; `git log --oneline --reverse -S"runNoUsersRow" 9315779..HEAD` reports `c1041a1`)
- **Real-world trigger:** Every run of `node scripts/gate-account-delete.mjs` (both the full gate and `--case=no-users-row`, including `pnpm gate:reader`). `otpLogin(page, EMAIL)` creates a Payload `users` doc and a `_users_versions` row (`Users` keeps Payload 4's default `versions: true`). Line 607 removes only the `users` doc via raw MongoDB (`deleteOne`), leaving `_users_versions` behind. Neither `openDeleteLink` (which resolves no `users` doc) nor `cleanupRun` (`scripts/_fixture-cleanup.mjs:184,243`, which resolves `_users_versions` parent IDs only from live `users` docs) cleans that row. In addition, if `--case=no-users-row` fails or returns early after line 607, `cleanupFixtures` sees zero `feedIds` and zero `userIds` and returns early (`scripts/_fixture-cleanup.mjs:185`), leaving `user`, `session`, `waitlists`, `_waitlist_versions`, `authOtpCounters`, `verification`, and `_users_versions` behind because `runNoUsersRow`'s `finally` block does not sweep its case-scoped residue (unlike `runIsolation:1018-1037`).

**Evidence** — `scripts/gate-account-delete.mjs:606-627`:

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

**Failure mode** — Code-path trace verified against `scripts/_fixture-cleanup.mjs:184-185,243-249` and `node_modules/payload/dist/collections/config/defaults.js:128`: every passing run of `gate-account-delete.mjs` leaves 1 orphaned `_users_versions` document for `gate-account-delete-<stamp>-no-users-row@riverbed.test` in the lane database until a separate `purge-gate-residue.mjs --apply` run sweeps orphaned versions. On a failing standalone `--case=no-users-row` run after line 607, `cleanupRun()` returns early and leaks the Better Auth `user`/`session`/`verification`, `authOtpCounters`, `waitlists`, `_waitlist_versions`, and `_users_versions` rows. Rated **LOW** because it affects only gate-script teardown residue (not production deletion) and `purge-gate-residue.mjs --apply` still sweeps orphaned versions.

**Recommended fix** — Mirror `scripts/gate-production-boot.mjs:516-517` (`findOneAndDelete` + `versionsCollectionForSlug('users')`) when removing the `users` doc, and add a scoped `finally` sweep matching `runIsolation:1025-1037`:

```diff
--- a/scripts/gate-account-delete.mjs
+++ b/scripts/gate-account-delete.mjs
@@ -141,6 +141,7 @@ const OWNED_MONGO = userOwnedCollections()
 // The waitlist's version history, which holds the email as well (riverbed#151).
 // Matched by that email and not by the parent row, because a history row whose
 // parent is gone is exactly what the after-counts look for.
+const USERS_HISTORY = versionsCollectionForSlug('users')
 const WAITLIST_HISTORY = versionsCollectionForSlug('waitlist')
 const waitlistHistoryFor = (emailLc) => ({ 'version.email': emailLc })
 
@@ -604,7 +605,10 @@ async function runNoUsersRow() {
     if (!link) return
 
     await page.goto('about:blank')
-    await db.collection('users').deleteOne({ email: emailLc })
+    const removedUser = await db.collection('users').findOneAndDelete({ email: emailLc })
+    if (removedUser) {
+      await db.collection(USERS_HISTORY).deleteMany({ parent: removedUser._id })
+    }
     const counts = async () => ({
       users: await db.collection('users').countDocuments({ email: emailLc }),
       waitlists: await db.collection('waitlists').countDocuments({ email: emailLc }),
@@ -622,6 +626,23 @@ async function runNoUsersRow() {
     assert(after.history === 0, `no users row: ${WAITLIST_HISTORY}: ${before.history} row(s) before, ${after.history} after`)
   } finally {
     await browser.close()
+    const baUser = await db.collection('user').findOne({ email: ciExact(EMAIL) }).catch(() => null)
+    await db.collection('waitlists').deleteMany({ email: emailLc }).catch(() => {})
+    await db.collection(WAITLIST_HISTORY).deleteMany(waitlistHistoryFor(emailLc)).catch(() => {})
+    await db.collection('authOtpCounters').deleteMany({ email: emailLc }).catch(() => {})
+    await db
+      .collection('verification')
+      .deleteMany({
+        $or: [
+          ...(baUser ? [{ value: String(baUser._id) }] : []),
+          { identifier: { $regex: `-otp-${escapeRe(emailLc)}$` } },
+        ],
+      })
+      .catch(() => {})
+    if (baUser) {
+      await db.collection('session').deleteMany({ userId: anyId(baUser._id) }).catch(() => {})
+      await db.collection('user').deleteMany({ _id: baUser._id }).catch(() => {})
+    }
     await mc.close()
   }
 }
```

**Remediation brief**
- **Design intent:** `runNoUsersRow` synthesizes an account that has a Better Auth identity and a waitlist signup but no Payload `users` document, then deletes it through the real emailed callback link. Removing the seeded `users` doc directly in Mongo must also delete its derived `_users_versions` row (keyed by `{ parent: removedUser._id }` using `versionsCollectionForSlug('users')`, never a hand-typed literal) so the case does not orphan version history on every run, and its `finally` block must sweep case-scoped residue on error paths without masking any thrown error (`mongodb@7.9.1` `findOneAndDelete` returns `WithId<Document> | null` directly).
- **Full surface:**
  - `scripts/gate-account-delete.mjs:144-145` (define `USERS_HISTORY = versionsCollectionForSlug('users')` beside `WAITLIST_HISTORY`)
  - `scripts/gate-account-delete.mjs:607` (switch `deleteOne` to `findOneAndDelete` and delete matching `USERS_HISTORY` rows by `parent`)
  - `scripts/gate-account-delete.mjs:623-626` (add `.catch(() => {})`-guarded case-scoped cleanup in `finally` before `await mc.close()`, mirroring `runIsolation` at lines `1025-1037`)
- **Must preserve:**
  - Zero hand-typed `_<slug>_versions` literals anywhere in `scripts/` (pinned by `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run scripts/lib/collection-taxonomy.test.mjs`).
  - `before.users === 0`, `before.waitlists > 0`, `before.history > 0`, `after.waitlists === 0`, `after.history === 0` assertions in `runNoUsersRow`.
  - If `runNoUsersRow` throws before `findOneAndDelete`, `cleanupRun()` still finds the live `users` doc and cleans `users` + `_users_versions`; if cleanup queries inside `finally` fail, `.catch(() => {})` ensures `mc.close()` still runs and the original error is not masked.
- **Do not touch:** `scripts/_fixture-cleanup.mjs` (intentionally keeps per-gate sweeps keyed on live parent IDs; orphan sweeps belong to `scripts/purge-gate-residue.mjs`).
- **Proof:** Against a running lane (dev server + Mailpit + Mongo), run `node scripts/gate-account-delete.mjs --case=no-users-row` and verify `mongosh "$(pnpm lane | awk '/^database/{print $2}')" --quiet --eval "db.getCollection('_users_versions').countDocuments({'version.email': /gate-account-delete-.*-no-users-row/i})"` prints `0` (before the fix it prints `1` after every passing run); also run `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run scripts/lib/collection-taxonomy.test.mjs` and `pnpm lint`.

### 2. Comment hygiene — LOW (aggregated)

- `src/lib/accountDelete.ts:17-20` *(pre-existing, touched by re-wrap in `c1041a1`)* — `Payload defaults overrideAccess to true when the option is absent (node_modules/payload/dist/collections/operations/local/delete.js), so an omitted option would be a silent privilege escalation.` → `Payload 4 defaults overrideAccess to false when the option is absent (node_modules/payload/dist/collections/operations/local/delete.js:6), and this module still writes overrideAccess explicitly on every call so the access posture is audited at the call site.` (Verified in `node_modules/payload/dist/collections/operations/local/delete.js:6`, which sets `overrideAccess = false`, matching `src/payload.config.ts:175`.)
- `src/lib/accountDelete.ts:26-28` *(updated in `c1041a1`)* — `Anything beyond that fails the Step 3 structure checks.` → `Anything beyond that fails src/lib/accountDelete.test.ts.` (The Step 3 plan commands in `docs/plans/riverbed-accounts-auth-privacy/phase-2-account-deletion.md:371-384` are retired one-time checks that still assert 3 exports and 3 `overrideAccess: true` sites; live enforcement is `src/lib/accountDelete.test.ts`.)

## Needs Further Investigation

None. (Note: `node scripts/gate-account-delete.mjs` could not be executed in this review because lane Mailpit and the lane dev server were not running; running it live against MongoDB is a standard pre-merge/CI verification step, not an unproved defect candidate.)

## Reviewed and Dismissed

- held: `deleteWaitlistSignup` with `actingUser = null` (`src/lib/accountDelete.ts:94-105`) — executed against real Payload `deleteLocal` (`createPayloadRequest` → `deleteOperation` → `deleteCollectionVersions`); `req.user` resolves to `null`, `overrideAccess: true` bypasses `Waitlist.access.delete` (`isAdmin`), matching `waitlist` rows and `_waitlist_versions` are deleted, and zero-match retries succeed cleanly.
- held: Crash-biased ordering and retry idempotency (`src/lib/accountDelete.ts:147-157,162-166`) — `deleteWaitlistSignup` runs before `payload.delete({ collection: 'users', ... })` inside `cascadeDelete` and inside Better Auth's `beforeDelete` before BA deletes `user`/`session`/`account`; a waitlist delete error aborts deletion with the `users` doc and BA user intact for retry.
- held: Mixed-case email normalization (`src/lib/accountDelete.ts:97`, `src/collections/Waitlist.ts:15-18`, `src/app/app-waitlist.ts:40`) — both write paths store `trim().toLowerCase()`, and `deleteWaitlistSignup` normalizes with `.toLowerCase()` for both the `actingUser` and no-`users`-row paths.
- held: Document locking during `payload.delete` on `waitlist` (`node_modules/payload/dist/utilities/checkDocumentLockStatus.js:3,99`) — both `checkDocumentLockStatus` and `getLockedDocumentIds` default `overrideLock = true`, so an admin viewing a waitlist row in the admin panel cannot block account deletion.
- held: `waitlistLimits` 5/hour/IP cap in `scripts/gate-account-delete.mjs` — counted every `POST /app-waitlist` across all 7 cases (`runCascade` 1 + `runNoUsersRow` 1 + `runIsolation` 2 = 4 total), and `emptyCrossRunState()` clears `waitlistLimits` at line 1168 before any case runs (4 <= 5).
- held: `runNoUsersRow` callback race (`scripts/gate-account-delete.mjs:606-619`, `src/app/auth.$.ts`) — `page.goto('about:blank')` unloads `/account` before `users` is deleted, `/auth/delete-user/callback` goes straight to Better Auth without invoking Payload's `better-auth` auth strategy (`ensurePayloadUser`), and the session cookie is cleared before the redirect to `/`.
- held: Whole-surface search for other raw-Mongo `waitlists` deletes (`git grep -nE "waitlists|collection: 'waitlist'|deleteUser|delete-user" src/ scripts/`) — `src/lib/auth.ts` is the sole runtime caller of `accountDelete.ts`; the only other raw `waitlists` delete is `scripts/gate-production-boot.mjs:516-517`, which already deletes `versionsCollectionForSlug('waitlist')` beside it.
- held: `.claude/rules/no-test-database.md` compliance in `src/lib/accountDelete.test.ts` — both stand-in test blocks carry `WHAT THIS CANNOT OBSERVE.` comments naming `scripts/gate-account-delete.mjs` (`cascade`, `isolation`, `no-users-row`), and `mkWaitlistStore`'s `waitlist` delete evaluator throws on any query shape other than `{ email: { equals: string } }`.

## Minor / nits

None beyond the two LOW items above.

## Test quality

Tests added: 4 new parameterized cases (`2 × it.each` in `src/lib/accountDelete.test.ts:336-359`) + 2 modified existing cases (`cascadeDelete` at `:158-200`, `sweepAuthArtifacts` at `:211-252`) · green against `$BASE` (assert nothing new): 0 (all 6 assertions failed red against `$BASE`'s `src/lib/accountDelete.ts` in `mktemp -d`) · removal tests: 0 · tautology shapes found: 0. `mkWaitlistStore` validates the `{ email: { equals } }` query shape strictly and documents its limits under `WHAT THIS CANNOT OBSERVE.` per `.claude/rules/no-test-database.md`.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run` (190 files / 2918 tests), and all three source gates (`gate-emdash-oracle`, `gate-module-boundary`, `gate-capture-consumers`) pass. Run `node scripts/gate-account-delete.mjs` against a live lane (or let CI run it) to verify the Playwright + MongoDB assertions end-to-end.
- **Commit hygiene:** Working tree is clean with one focused commit (`c1041a1`). Commit this review doc separately (`riverbed#151 pre-PR review 1`) if desired.
- **Likely reviewer asks:** Confirmation that `node scripts/gate-account-delete.mjs` (including `--case=no-users-row`) passed against a live MongoDB + Mailpit lane, and optional cleanup of the two LOW items above.

## Verdict

**Ready to open a PR with follow-ups** — zero CRITICAL, HIGH, or MEDIUM findings. The only gate before merging is executing `scripts/gate-account-delete.mjs` against a live lane (or CI), since lane infrastructure was not running during this review. Both **LOW** findings (orphaned `_users_versions` cleanup in `runNoUsersRow` and two stale comments in `src/lib/accountDelete.ts`) can either be remediated before opening the PR or tracked as follow-ups.
