# Pre-PR review: riverbed `fix/user-create-access`, admin-only user creation on Payload API

**Branch:** `fix/user-create-access` vs `main` (merge-base `e809a2e4e47588a9aaf426f418f9107ece8afb73`, "Merge pull request #66 from nick-vogel/riverbed-65-demo-and-scripts")
**Reviewed at:** HEAD `7964a21a3d5d6714accd2b3fa0fb6ad3bb1b0935` ("Let only an admin create a user through Payload's API") + 0 files with uncommitted changes, 0 untracked at review start, 3 files total, +40 / −4
**Reviewed against:** the brief `/Users/nick/.claude/state/review-pass/riverbed-fix-user-create-access-brief.md` (5 requirements; no issue is linked because this is an unreleased security fix on a public repo), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rules (`~/.claude/rules/` and `~/.claude/docs/review/rules/`). Run with `--fresh`.
**Date:** 2026-12-29
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how

All live runs used `node scripts/dev.mjs` with `VITE_OPENPANEL_API_URL=http://127.0.0.1:9/api`, throwaway databases on `mongodb://localhost:27019` (dropped after each run), and local Mailpit (`http://localhost:8025`). Neither staging nor production was touched.

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (exit 0); no new `void` or `eslint-disable` |
| Unit suite | `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run` | Pass: 153 files, 2,113 tests passed |
| Base oracle (Phase 4.5) | Ran `assignRoleOnCreate.test.ts` against `$BASE` (`e809a2e4`) `Users/index.ts` in a temporary directory | 2 of 3 new tests red at `$BASE` (`refuses an anonymous caller`, `refuses a signed-in reader`); `allows an admin` green as the positive control |
| Access matrix (`REGISTRATION_OPEN=true`) | `node scripts/access-matrix.mjs` against throwaway MongoDB | Pass: all assertions passed, cleanup swept both `matrix-pwless-*` and `matrix-signup-admin-*` |
| Empty DB and first-register (both modes) | Live REST, GraphQL and Playwright `/admin` → `/admin/create-first-user` on fresh empty DBs (`REGISTRATION_OPEN=true` and `false`) | Pass: anonymous `POST /api/users` (403) and GraphQL `createUser` (Forbidden) refused with 0 rows; `POST /api/users/first-register` and `/admin/create-first-user` UI created the first `admin`; subsequent `first-register` calls refused (403, 0 rows) for both anonymous and reader |
| All Payload user-creating routes on used DB (both modes) | Live HTTP + MongoDB `countDocuments` checks for anonymous and signed-in reader (`REGISTRATION_OPEN=true` and `false`) | Pass: `POST /api/users` (incl. `?overrideAccess=true` / body `overrideAccess: true` / `role: "admin"`) → 403, 0 rows; schema-valid GraphQL `createUser` → 403 Forbidden, 0 rows (admin positive control succeeded, 1 row); `POST /api/users/:id/duplicate` → 404 (Payload defaults `disableDuplicate: true` on auth collections) and GraphQL omits `duplicateUser`; `PATCH /api/users?upsert=true`, `PATCH /api/users/:missingId?upsert=true`, and GraphQL `updateUser` on missing ID wrote 0 rows; `POST /api/users/first-register` → 403, 0 rows |
| Admin create via API and Admin Panel | Live REST `POST /api/users` (reader and admin roles), GraphQL `createUser`, and Playwright `/admin/collections/users/create` | Pass: all created rows in MongoDB and admin-created accounts logged in |
| Better Auth sign-up and session self-heal | Live email OTP (`access-matrix.mjs`), magic link sign-up (Mailpit verify), and self-heal after deleting Payload `users` doc directly in Mongo (`REGISTRATION_OPEN=true` and `false`) | Pass: OTP and magic link created Payload `users` docs with `role: "reader"`; deleting Payload `users` doc and calling `GET /api/users/me` with Better Auth cookie recreated the doc with `role: "reader"` in both modes |
| Closed-registration gate (`REGISTRATION_OPEN=false`) | `node scripts/gate-registration-closed.mjs` against throwaway MongoDB | Pass: all assertions passed, 0 residue |
| Other `Users` access rules (`read`, `update`, `delete`) | Live REST + `GET /api/access` + `access-matrix.mjs` | Pass: read, update and delete stay `adminOrSelf`; reader updates/deletes self and is denied on other users |
| Adjacent auth surface probe (`POST /api/users/unlock`, GraphQL `unlockUser`) | Live REST + GraphQL + `GET /api/access` as signed-in reader, plus preserved unit repro | **Fail (Finding 1, pre-existing, untouched):** reader got `200` for existing admin email vs `403` for missing email, and unlocked a locked admin account (`loginAttempts: 5 -> 0`, `lockUntil: null`) over both REST and GraphQL |
| Production build & full `gate:request` / `gate:reader` / `gate:site` suites | Not run | Only `Users` create access and its tests changed; every caller of `POST /api/users` in `src/` and `scripts/` was verified by `git grep` to pass `adminToken` |

**Overall:** Every one of the five requirements in the brief holds and was proved by live execution in both `REGISTRATION_OPEN=true` and `REGISTRATION_OPEN=false`. No defects were introduced in the production change (`Users.access.create = isAdmin`), and all unit tests, typecheck, lint, `access-matrix.mjs` and `gate-registration-closed.mjs` pass. The review surfaced one **HIGH pre-existing auth hole** outside this branch's scope (`Users.access.unlock` is omitted, letting any signed-in reader enumerate accounts and unlock locked admin accounts), plus two **LOW** test/comment hygiene items in the touched files.

## Confirmed Issues

### 1. Any signed-in reader can enumerate registered emails and unlock locked accounts (including the admin) via `POST /api/users/unlock` and GraphQL `unlockUser` — HIGH
- **Location:** `src/collections/Users/index.ts:29-41` (`Users.access` omits `unlock`)
- **Attribution:** Pre-existing, untouched. `git show e809a2e4:src/collections/Users/index.ts` shows `Users.access` already omitted `unlock` at `$BASE`. Per the brief ("Outside this branch: any other hardening of sign-in, rate limits or password login. Report a real hole you prove there as a separate finding, not as a failure of this branch"), this does **not** block this branch and should be fixed in a separate security commit/branch.
- **Real-world trigger:** Any signed-in reader (registered while `REGISTRATION_OPEN=true`, or any existing reader when registration is closed) holds a valid Better Auth session cookie or Payload JWT and sends `POST /api/users/unlock` or GraphQL `mutation { unlockUser(email: "...") }`. Any target email can be tested for existence (breaking the non-enumeration posture), and calling `unlock` on the admin's email between every 4 failed password guesses resets `loginAttempts` and clears `lockUntil`, neutralizing Payload's `maxLoginAttempts: 5` / `lockTime: 10 min` brute-force lockout against the admin password login.

**Evidence**
```ts
export const Users: CollectionConfig = {
  slug: 'users',
  access: {
    admin: ({ req }) => isAdminUser(req),
    create: isAdmin,
    delete: adminOrSelf,
    read: adminOrSelf,
    update: adminOrSelf,
  },
```
In `node_modules/payload/dist/collections/config/defaults.js:75`, an omitted `access.unlock` defaults to `defaultUnlockAccess` (`node_modules/payload/dist/auth/defaultUnlockAccess.js:1-6`), which returns `user.collection === payload.config.admin.user` (`'users'`), granting unrestricted unlock access to every authenticated `users` document regardless of role.

**Failure mode** — Proved by execution against the live server and by the preserved repro:
- `GET /api/access` as a signed-in reader reports `collections.users.unlock: true`.
- Signed-in reader `POST /api/users/unlock` with `{"email":"matrix-admin@riverbed.test"}` returned `200 {"message":"Success"}`; with a nonexistent address it returned `403 {"errors":[{"message":"You are not allowed to perform this action."}]}`.
- After locking a second admin account with 6 failed `POST /api/users/login` attempts (`loginAttempts: 5`, `lockUntil` set, valid password login refused with `401`), the signed-in reader called `POST /api/users/unlock` with that admin's email: the server returned `200`, reset `loginAttempts` to `0`, cleared `lockUntil` to `null`, and the admin's password login immediately succeeded (`200`).
- Repeating after re-locking via GraphQL `mutation { unlockUser(email: $e) }` as the reader returned `{"data":{"unlockUser":true}}`.

**Recommended fix**
```diff
--- a/src/collections/Users/index.ts
+++ b/src/collections/Users/index.ts
@@ -37,6 +37,7 @@ export const Users: CollectionConfig = {
     delete: adminOrSelf,
     read: adminOrSelf,
     update: adminOrSelf,
+    unlock: isAdmin,
   },
```
Pair with unit tests in `src/collections/Users/assignRoleOnCreate.test.ts` (asserting `Users.access.unlock` refuses anonymous and reader callers and allows admin) and a live check in `scripts/access-matrix.mjs` (asserting reader `POST /api/users/unlock` returns `403` for both existing and missing emails).

**Remediation brief**
- **Design intent:** `Users` is both the admin auth collection and the reader collection, distinguished only by `role`. Payload's `defaultUnlockAccess` assumes any user in the admin auth collection is an admin, so `Users.access.unlock` must explicitly require `isAdmin`, matching `create` and `admin`.
- **Full surface:** `src/collections/Users/index.ts:29-41` (`Users.access`), `src/collections/Users/assignRoleOnCreate.test.ts` (unit coverage), and `scripts/access-matrix.mjs` (live REST coverage). `git grep -n unlock src/ scripts/` confirmed zero legitimate callers of `/users/unlock` or `payload.unlock` in `src/` or `scripts/`.
- **Must preserve:** Admin unlock via the admin panel, `POST /api/users/unlock`, and GraphQL `unlockUser` must keep working (`isAdmin` returns `true` for `role === 'admin'`). All existing `access-matrix.mjs` and `assignRoleOnCreate.test.ts` assertions must stay green.
- **The fix's own failure:** None introduced. If a lone admin locks themselves out, `lockTime` expires automatically after 10 minutes (Payload default), or an operator clears `lockUntil` in Mongo; a reader was never supposed to unlock an admin.
- **Do not touch:** `Users.access.read`, `Users.access.update`, `Users.access.delete` (`adminOrSelf`), or `Users.auth.useSessions: false`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/fix/user-create-access/repro/vitest.config.mjs` exits 1 today (`refuses a signed-in reader` receives `true`) and must exit 0 after adding `unlock: isAdmin`. On a live server, a signed-in reader `POST /api/users/unlock` must return `403` for both an existing admin email and a nonexistent email.

### 2. `src/collections/Users/assignRoleOnCreate.test.ts` omits a `WHAT THIS CANNOT OBSERVE.` statement naming its covering gate — LOW
- **Location:** `src/collections/Users/assignRoleOnCreate.test.ts:1-40`
- **Attribution:** Introduced for the new `users create access` block (lines 24-40); pre-existing in the same file for `assignRoleOnCreate` (lines 7-16, 42-70), brought into scope by `leave-the-code-better`.
- **Real-world trigger:** A maintainer reads the new tests framed around `POST /api/users` and `REGISTRATION_OPEN`, sees them green in vitest, and treats the unit file as proof that Payload's HTTP/GraphQL routes enforce `Users.access.create` and that `first-register` / `ensurePayloadUser` bypass it, without running `node scripts/access-matrix.mjs`. LOW, because `scripts/access-matrix.mjs` does cover the live route and runs in CI (`ci.yml:374`), so no runtime or security gap exists; this is a `.claude/rules/no-test-database.md` and `tests-state-a-rule` conformance omission.

**Evidence**
```ts
const run = (totalDocs: number, user: { role?: string } | null = null) => {
  const count = vi.fn(async () => ({ totalDocs }))
  const req = { user, payload: { count } }
...
describe('users create access', () => {
  const canCreate = (user: { role?: string } | null) => Users.access!.create!({ req: { user } } as never)
```
Neither `WHAT THIS CANNOT OBSERVE.` nor `scripts/access-matrix.mjs` appears anywhere in the file. Compare the nearest in-repo precedent `src/access/subscribed.test.ts:15-17`, which explicitly documents what its stand-in cannot prove and points to `node scripts/access-matrix.mjs`.

**Failure mode** — Vitest runs the access predicate and hook directly against stub objects with no Payload runtime or MongoDB. It cannot observe that Payload wires `Users.access.create` into REST/GraphQL create handlers, that `first-register` and Better Auth's `ensurePayloadUser` bypass it with `overrideAccess: true`, or that `assignRoleOnCreate`'s `count` runs inside the create transaction.

**Recommended fix** — Add a concise `WHAT THIS CANNOT OBSERVE.` note beside the tests in `src/collections/Users/assignRoleOnCreate.test.ts`, mirroring `src/access/subscribed.test.ts:15-17`: state that there is no database or Payload runtime here (so the tests do not prove Payload enforces `Users.access.create` on REST/GraphQL routes, that `first-register` and `ensurePayloadUser` bypass it via `overrideAccess: true`, or that `count` stays inside the create transaction), point to `node scripts/access-matrix.mjs` for REST `POST /api/users`, `first-register` and OTP sign-up, and note that GraphQL `createUser` and admin-panel user creation have no automated gate and are checked manually.

**Remediation brief**
- **Design intent:** `.claude/rules/no-test-database.md` and `tests-state-a-rule` require every vitest file that drives Payload stand-ins or tests Payload config outside a database to state what the stand-in cannot observe and name the gate or manual step that proves it against a real MongoDB.
- **Full surface:** `src/collections/Users/assignRoleOnCreate.test.ts` only.
- **Must preserve:** All 8 existing assertions in `assignRoleOnCreate.test.ts` and the load-bearing `REGISTRATION_OPEN` explanation on lines 24-25.
- **Do not touch:** `src/collections/Users/index.ts`.
- **Proof:** `grep -n "WHAT THIS CANNOT OBSERVE" src/collections/Users/assignRoleOnCreate.test.ts` prints nothing now and must print the limit statement naming `scripts/access-matrix.mjs` after; `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run src/collections/Users/assignRoleOnCreate.test.ts` must continue to pass 8 of 8.

### 3. Comment hygiene — LOW (aggregated)
- `scripts/access-matrix.mjs:803-805` — `"The passwordless section registers a THROWAWAY account per run (\`matrix-pwless-<stamp>\`), which is a genuine per-run leak and is cleaned; measured 2026-08-03, the users count rose by one on every run without this."` → Update beside `await cleanupRun()` to note that the regex at line 128 now also cleans the throwaway `matrix-signup-<actor>-<stamp>` account created by the admin `POST /api/users` check at line 399.

## Needs Further Investigation
None.

## Reviewed and Dismissed
- **Anonymous or reader `POST /api/users/:id/duplicate` or GraphQL `duplicateUser`** — Payload's collection sanitizer (`node_modules/payload/dist/collections/config/sanitize.js:167,187`) defaults `disableDuplicate = true` on auth collections, omitting the REST route (proved `404`) and omitting `duplicateUser` from the GraphQL schema; even if re-enabled, `duplicateOperation` delegates to `createOperation` without `overrideAccess`, which enforces `Users.access.create` (`isAdmin`).
- **Payload REST/GraphQL upsert creating a user via `PATCH /api/users` or `updateUser`** — Payload exposes no upsert parameter on REST `update`/`updateByID` or GraphQL `updateUser` (verified in `node_modules/payload/dist/collections/endpoints/` and proved live: 0 rows written for anonymous and reader).
- **`POST /api/users/first-register` on a used database** — `registerFirstUserOperation` queries `payload.db.findOne` before creating and throws `403 Forbidden` whenever any user document exists (proved live for both anonymous and reader, in both `REGISTRATION_OPEN` modes, with 0 rows written).
- **`first-register` broken by `create: isAdmin` on an empty database** — `registerFirstUserOperation` calls `payload.create({ ..., overrideAccess: true })`, and `assignRoleOnCreate` calls `req.payload.count({ ..., overrideAccess: true, req })`, so both `POST /api/users/first-register` and the `/admin/create-first-user` UI create the first admin cleanly on an empty database (proved live in both `REGISTRATION_OPEN` modes).
- **Better Auth sign-up and session self-heal broken by `create: isAdmin`** — `ensurePayloadUser` in `src/lib/auth.ts:45-73` passes `overrideAccess: true` to both `payload.find` and `createOrRecoverFromRace` (`payload.create`), so email OTP sign-up, magic link sign-up, and the `better-auth` strategy's session self-heal in `src/collections/Users/index.ts:74-76` all create/recreate the Payload `users` doc with `role: "reader"` (proved live).
- **`POST /api/users/validate` leaking or writing rows** — `Users.access.validate` inherits `access.update` (`adminOrSelf`), `validateOperation` rejects `id === undefined` under a `Where` policy (`403` for readers, `403` for anonymous), and `assertNoValidationWrite` blocks writes (proved live: 0 rows written).
- **Other scripts broken by tightening `POST /api/users`** — `git grep` across `src/` and `scripts/` found only `scripts/access-matrix.mjs`, `scripts/gate-feed-cascade.mjs`, `scripts/gate-probe-index.mjs`, and `scripts/gate-probe.mjs` posting to `/users`; every legitimate call already passes `adminToken`.
- **`Users.access.admin` kept as `({ req }) => isAdminUser(req)` instead of `isAdmin`** — Payload types `access.admin` as returning `boolean | Promise<boolean>`, whereas `isAdmin` is typed as `Access` (which may return a `Where` clause); keeping `({ req }) => isAdminUser(req)` is required for typechecking.
- **`scripts/access-matrix.mjs:391-405` asserting `login(creds)` rather than querying MongoDB directly for refused rows** — In `createOperation`, `executeAccess` runs before hooks and persistence, so a `403` cannot write a partial row; the login assertion directly matches its comment and goes red on `$BASE`.

## Minor / nits
- `scripts/access-matrix.mjs` currently tests only REST `POST /api/users`; GraphQL `createUser` and `POST /api/users/first-register` on a used database are not asserted in that script (both were proved live in this review).

## Test quality
Tests added: 3 (`src/collections/Users/assignRoleOnCreate.test.ts` — `users create access`: `refuses an anonymous caller`, `refuses a signed-in reader`, `allows an admin`) · live assertions added: 6 (`scripts/access-matrix.mjs` — status and login for anonymous, reader, admin) · green against `$BASE` (assert nothing new): 1 of 3 unit tests (`allows an admin`, intentionally kept as the positive control for Requirement 2; the other 2 fail red against `$BASE`, and the anonymous/reader assertions in `access-matrix.mjs` fail red against `$BASE`) · tautology shapes found: 0 · removal tests found: 0. One conformance gap: `assignRoleOnCreate.test.ts` lacks a `WHAT THIS CANNOT OBSERVE.` statement naming `scripts/access-matrix.mjs` (Finding 2).

## Before opening the PR
- **Security / publication posture:** Per the brief, this is an unreleased security fix on a public repo. Keep the branch local until ready to ship; do not push, open an issue/PR, or mention the hole publicly until Nick coordinates the release.
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run`, `node scripts/access-matrix.mjs`, and `node scripts/gate-registration-closed.mjs` are all green on HEAD `7964a21a`.
- **Commit hygiene:** The branch's single commit `7964a21a` is clean and minimal. This review adds only `docs/reviews/fix/user-create-access/`.
- **Likely reviewer asks:** Follow up in a separate (private-until-release) security fix for Finding 1 (`Users.access.unlock: isAdmin`).

## Verdict
**Ready with follow-ups.** All five brief requirements are proved by live execution, with zero blocking findings introduced by this branch. Findings 2 and 3 are LOW test/comment hygiene items that can be cleaned up before shipping or deferred. Finding 1 (`POST /api/users/unlock` and GraphQL `unlockUser` open to signed-in readers) is a confirmed **HIGH** pre-existing auth hole outside this branch's scope per the brief; fix it in a separate security commit/branch rather than blocking this fix.

## Remediation: 2026-12-29

Scope, decided by Nick: the unlock finding (review 1 finding 1, review 2 finding 1) is fixed on this branch. The first-register race (review 2 finding 2) is deferred to a later follow-up: it needs a database with no users, and a new field.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (HIGH) | `8dab89f5` | red then green: `node scripts/access-matrix.mjs` (4 failures before, 0 after, REST and GraphQL), `npx vitest run src/collections/Users`, and `repro/` | 1 line in the config, test headers | fixed, proved by execution. The independent re-check follows |
| 2 (LOW) | `8dab89f5` | the new tests needed the limit statement, so it is in the file | in the test header | fixed |
| 3 (LOW) | not worked | | | deferred |

Checks: 2116 unit tests, typecheck, lint, the build and the access matrix pass. 14 of the 15 request gates passed together. `gate-kick-refresh` read 210 ms against its 200 ms limit on a loaded machine, and passes alone.

### Known regressions, deferred
None introduced.
