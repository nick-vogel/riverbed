# Pre-PR review: fix/user-create-access user create access (adversarial)

**Branch:** `fix/user-create-access` vs `public/main` (merge-base `e809a2e4`, Merge pull request #66 from nick-vogel/riverbed-65-demo-and-scripts)
**Reviewed at:** HEAD `46ef959d` (Pre-PR review 1 of the user create access fix), 6 files total (3 code/test files: `src/collections/Users/index.ts`, `src/collections/Users/assignRoleOnCreate.test.ts`, `scripts/access-matrix.mjs`; 3 prior review artifacts under `docs/reviews/`), +218 / −4
**Reviewed against:** `/Users/nick/.claude/state/review-pass/riverbed-fix-user-create-access-brief.md`, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-29
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Unit test suite | `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run` | Passed (153 files, 2,113 tests) |
| Typecheck | `pnpm typecheck` | Passed (`tsc --noEmit`, 0 errors) |
| Typed lint | `pnpm lint` | Passed (`eslint .`, 0 errors) |
| Attack 1: REST `POST /api/users` refusal and no row written | Live `node scripts/dev.mjs` against throwaway Mongo DBs with both `REGISTRATION_OPEN=true` and `REGISTRATION_OPEN=false`; sent requests as anonymous, reader JWT, reader Better Auth cookie, smuggled `overrideAccess: true` + `role: 'admin'`, malformed JWT, and outbox `Token` scheme; checked Mongo `users` count delta | Held (all returned `403`, `rowsDelta: 0`; admin returned `201`) |
| Attack 2: GraphQL `createUser` mutation | Live `POST /api/graphql` with valid `mutationUserInput` (`role: reader` / `role: admin`) as anonymous, reader JWT, reader Better Auth cookie, and admin; checked Mongo `users` count delta | Held (anonymous and both reader auth methods returned `"You are not allowed to perform this action."`, `blockedRowsDelta: 0`; admin created both `reader` and `admin`, `adminRowsDelta: 2`) |
| Attack 3: REST duplicate, GraphQL `duplicateUser`, and `PATCH`/`PUT` upsert attempts | Live `POST /api/users/:id/duplicate` (anonymous, reader own id, reader admin id, Better Auth cookie), GraphQL `duplicateUser`, `PATCH /api/users/:absentId`, `PATCH /api/users?where=...&upsert=true`, `PUT /api/users`, `PUT /api/users/:absentId`; checked Mongo `users` count delta | Held (duplicate disabled by Payload on auth collections: REST `404`, absent from GraphQL `Mutation`; `PATCH`/`PUT` wrote `0` rows) |
| Attack 4: `POST /api/users/first-register` on empty DB then used DB | Live `POST /api/users/first-register` on fresh empty throwaway DBs under both `REGISTRATION_OPEN=true` and `REGISTRATION_OPEN=false`, followed by anonymous, reader, and admin attempts once populated | Held (empty DB returned `200` and created `role: 'admin'` even with `REGISTRATION_OPEN=false`; subsequent attempts all returned `403`, `rowsDelta: 0`) |
| Attack 5: Concurrent `POST /api/users/first-register` on an empty DB | Live `Promise.all` of two distinct-email `POST /api/users/first-register` requests against a fresh empty throwaway DB on standalone MongoDB (`:27019`), preserved in `adv-first-register-race.repro.mjs` | **Broke** (pre-existing, untouched: both returned `200`, writing 2 users, both with `role: 'admin'`) |
| Attack 6: Admin panel access contract (`GET /api/access`, `POST /api/users/access`, admin role creation) | Live requests as anonymous, reader, and admin plus admin `POST /api/users` with `role: 'admin'` and GraphQL `createUser` | Held (`canAccessAdmin: true` and `users.create: true` for admin only; admin created both `reader` and `admin` users) |
| Attack 7: Better Auth sign-up (Email OTP and Magic Link) and session self-heal | Live OTP and Magic Link sign-ups via Mailpit with `REGISTRATION_OPEN=true`; closed-mode OTP check with `REGISTRATION_OPEN=false`; deleted Payload `users` doc in Mongo and called `GET /api/users/me` under both `REGISTRATION_OPEN=true` and `REGISTRATION_OPEN=false` | Held (both OTP and Magic Link created `role: 'reader'` docs when open; closed mode sent no code; self-heal recreated missing doc with `role: 'reader'` under both modes) |
| Attack 8: Remaining `Users` access rules (`read`, `update`, `delete` = `adminOrSelf`) | Live REST `GET`, `PATCH`, `DELETE` against own and foreign user docs as anonymous, reader, and admin | Held (anonymous `403`; reader read/updated/deleted self only and got `403`/`404` on admin; field locks on `role` and `email` held) |
| Attack 9: Separate auth hole on `Users.access.unlock` (`POST /api/users/unlock` and GraphQL `unlockUser`) | Locked a victim admin via 6 failed logins (`loginAttempts: 5`, `lockUntil` set); called `POST /api/users/unlock` and GraphQL `unlockUser` as a signed-in reader (JWT and Better Auth cookie) against existing and non-existent emails; preserved vitest repro in `adv-unlock-access.repro.test.ts` | **Broke** (pre-existing, untouched, outside branch scope: reader reset admin `loginAttempts` to `0` and `lockUntil` to `null` with `200`, and enumerated registered vs unregistered emails via `200`/`true` vs `403`/`Forbidden`) |
| Attack 10: Edge inputs on `Users.access.create` (`isAdmin`) | Executed vitest probe over 10 `req.user` shapes (`null`, `undefined`, `{}`, `{ role: null }`, `{ role: '' }`, `'ADMIN'`, `'admin '`, `['admin']`, `'reader'`, `'admin'`) | Held (10/10 passed; only strict `'admin'` returned `true`) |
| Attack 11: Caller contract and live `scripts/access-matrix.mjs` run | Executed `node scripts/access-matrix.mjs` against live server + throwaway DB + Mailpit, and queried Mongo `users` for `matrix-signup-*` residue after exit | Held (exit `0`, all assertions passed, `signupResidueCount: 0`) |
| Attack 12: Concurrent Better Auth session self-heal (`ensurePayloadUser` / `createOrRecoverFromRace`) | Deleted Payload `users` doc for an active Better Auth session and fired 5 parallel `GET /api/users/me` requests | Held (all 5 returned `200` with `role: 'reader'`, `idsUnique: 1`, `countAfterHeal: 1`) |

**Overall:** Every promise in the branch brief held under live execution against throwaway MongoDB instances under both `REGISTRATION_OPEN=true` and `REGISTRATION_OPEN=false`, and zero breaks were introduced by `fix/user-create-access`. Two pre-existing, untouched auth/concurrency breaks were proved outside the branch's diff: (1) omitting `Users.access.unlock` lets any signed-in reader unlock any locked account (including admins) and enumerate registered emails via REST and GraphQL, and (2) concurrent `POST /api/users/first-register` requests on a completely empty database race and create two admin accounts. Neither is a regression of this branch; both are documented below as separate findings with preserved repros.

## Confirmed Issues

### 1. Omitted `Users.access.unlock` lets any signed-in reader reset admin lockouts and enumerate registered user emails — MEDIUM

- **Location:** `src/collections/Users/index.ts:29-41`
- **Attribution:** Pre-existing, untouched (`git show e809a2e4:src/collections/Users/index.ts` shows `Users.access` already omitted `unlock` on `public/main`; `7964a21a` only changed `create` from `() => true` to `isAdmin`). Explicitly outside this branch's scope per the brief ("Outside this branch: any other hardening of sign-in, rate limits or password login. Report a real hole you prove there as a separate finding, not as a failure of this branch.").
- **Real-world trigger:** Any signed-in reader (including an ordinary Better Auth passwordless user holding a browser session cookie) sends `POST /api/users/unlock` or GraphQL `mutation { unlockUser(email: "...") }` with a target email. Against an admin account under password brute-force, this clears `loginAttempts` and `lockUntil` on demand, removing Payload's `maxLoginAttempts` lockout. Against arbitrary addresses, it returns `200`/`true` for every registered email in `users` and `403`/`Forbidden` for unregistered addresses, bypassing `Users.access.read: adminOrSelf`.

**Evidence** — `src/collections/Users/index.ts:29-41` omits `unlock`, so Payload's `addDefaultsToCollectionConfig` (`node_modules/payload/dist/collections/config/defaults.js:72`) supplies `defaultUnlockAccess` (`node_modules/payload/dist/auth/defaultUnlockAccess.js:1-6`), which returns `user.collection === payload.config.admin.user` (`true` for every signed-in user in `users`, regardless of `role`):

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

**Failure mode** — Proved live against the running server (Attack 9) and in the preserved vitest repro (`adv-unlock-access.repro.test.ts`):
1. After 6 failed `POST /api/users/login` attempts locked a victim admin (`loginAttempts: 5`, `lockUntil: "2026-12-29T14:12:19.291Z"`, valid password rejected with `401`), a signed-in reader sent `POST /api/users/unlock` with `{ email: victimAdmin }` -> HTTP `200`, Mongo updated to `loginAttempts: 0, lockUntil: null`, and subsequent login succeeded (`200`).
2. With both a reader Payload JWT and a reader Better Auth session cookie, `POST /api/users/unlock` returned `200` for an existing email (`matrix-admin@riverbed.test`) and `403` for a non-existent email; GraphQL `mutation { unlockUser(email: "...") }` returned `{"data":{"unlockUser":true}}` vs `"You are not allowed to perform this action."`. `GET /api/access` also reported `collections.users.unlock: true` for a reader.
3. Preserved vitest repro fails 2 of 3 tests: `unlockOperation` resolves `true` for a reader unlocking an admin, and calls `db.findOne` before rejecting when a reader probes a non-existent email.

**Recommended fix** — Restrict `Users.access.unlock` to `isAdmin`:

```diff
   access: {
     admin: ({ req }) => isAdminUser(req),
     create: isAdmin,
     delete: adminOrSelf,
     read: adminOrSelf,
+    unlock: isAdmin,
     update: adminOrSelf,
   },
```

**Remediation brief**
- **Design intent:** `Users` is both the admin-panel auth collection and the app reader collection, distinguished by `role` (`'admin'` vs `'reader'`). Every collection-level access rule on `Users` must be explicitly scoped by role rather than relying on Payload's `defaultAccess`/`defaultUnlockAccess` (which only checks `user.collection === 'users'` and therefore treats readers as admins). Setting `unlock: isAdmin` causes `executeAccess` in `unlockOperation` to reject non-admins with `Forbidden` before `db.findOne` executes, closing both lockout bypass and email enumeration on REST and GraphQL alike.
- **Full surface:**
  - `src/collections/Users/index.ts:29-41` (add `unlock: isAdmin` to `Users.access`)
  - `src/collections/Users/assignRoleOnCreate.test.ts:26-40` (add unit assertions for `Users.access.unlock`: anonymous -> `false`, reader -> `false`, admin -> `true`)
  - `scripts/access-matrix.mjs:391-405` (add live assertions that a reader's `POST /api/users/unlock` is refused `403` for both existing and non-existent emails, while an admin can still unlock)
- **Must preserve:**
  - Admins retain the ability to unlock locked accounts via REST, GraphQL, and the admin panel (`isAdmin` returns `true` for `{ role: 'admin' }`).
  - Existing `Users.access` rules (`admin`, `create`, `read`, `update`, `delete`) stay unchanged.
  - Suites: `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run`, `pnpm typecheck`, `pnpm lint`, and `node scripts/access-matrix.mjs`.
- **Do not touch:** `Users.auth.useSessions: false` and the `better-auth` strategy in `src/collections/Users/index.ts:46-85` (Attack 7 and Attack 12 held).
- **Proof:** `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run --config docs/reviews/fix/user-create-access/repro/adv-vitest.config.mjs --root .`

### 2. Concurrent `POST /api/users/first-register` on an empty database creates two admin accounts — MEDIUM

- **Location:** `src/collections/Users/index.ts:7-24` (`assignRoleOnCreate`), interacting with Payload's `registerFirstUserOperation` (`node_modules/payload/dist/auth/operations/registerFirstUser.js:26-42`)
- **Attribution:** Pre-existing, untouched (`git show e809a2e4:src/collections/Users/index.ts` shows `assignRoleOnCreate` is byte-identical on `public/main`; `registerFirstUserOperation` calls `payload.create({ overrideAccess: true })`, so `7964a21a`'s `create: isAdmin` change did not introduce or widen this race).
- **Real-world trigger:** During the initial bootstrap window of a brand-new, completely empty database before the first admin user is committed, two concurrent `POST /api/users/first-register` requests carrying different email addresses arrive together (for example, an automated request racing an operator's initial setup on a freshly exposed self-hosted instance, or two concurrent setup submissions). MEDIUM, capped: pre-existing, untouched, and reachable only during the empty-DB first-boot window; upgrade to HIGH only if uninitialized instances expose `/api/users/first-register` to untrusted traffic before bootstrap completes.

**Evidence** — `src/collections/Users/index.ts:7-24` performs an unguarded count before insert, matching Payload's unguarded `findOne` before `payload.create({ overrideAccess: true })`:

```ts
const assignRoleOnCreate: CollectionBeforeChangeHook = async ({ data, operation, req }) => {
  if (operation !== 'create') return data
  const { totalDocs } = await req.payload.count({
    collection: 'users',
    overrideAccess: true,
    req,
  })
  if (totalDocs === 0) {
    data.role = 'admin'
  } else if (!isAdminUser(req)) {
    data.role = 'reader'
  }
  return data
}
```

**Failure mode** — Proved by executing `node docs/reviews/fix/user-create-access/repro/adv-first-register-race.repro.mjs` against a fresh empty throwaway database on standalone MongoDB (`:27019`) with `REGISTRATION_OPEN=false`: two parallel `POST /api/users/first-register` requests with distinct emails both returned HTTP `200`, and MongoDB `users` ended with 2 documents, both having `role: "admin"`:
`{"statusA":200,"statusB":200,"userCount":2,"users":[{"_id":"6b33be4f367cdbc744916982","role":"admin","email":"race-a-1798553125962@riverbed.test"},{"_id":"6b33be4f367cdbc744916984","role":"admin","email":"race-b-1798553125962@riverbed.test"}]}`.
MongoDB's unique index is on `email`, so two distinct emails never collide; on standalone MongoDB `initTransaction` is a no-op, and even on a replica set MongoDB snapshot isolation allows write skew across two inserts with distinct keys unless both contend on a shared unique key.

**Recommended fix** — Enforce at-most-one first-admin bootstrap at the database unique-index layer via a hidden, optional, sparse-unique `firstAdminSlot` field on `Users` that `assignRoleOnCreate` sets to `'singleton'` only when `totalDocs === 0` and deletes otherwise:

```diff
   if (totalDocs === 0) {
     data.role = 'admin'
+    data.firstAdminSlot = 'singleton'
   } else if (!isAdminUser(req)) {
     data.role = 'reader'
+    delete data.firstAdminSlot
+  } else {
+    delete data.firstAdminSlot
   }
   return data
```

And add the field to `Users.fields` in `src/collections/Users/index.ts`:

```diff
+    {
+      name: 'firstAdminSlot',
+      type: 'text',
+      unique: true,
+      hidden: true,
+      admin: { hidden: true },
+      access: {
+        create: () => false,
+        read: () => false,
+        update: () => false,
+      },
+    },
```

**Remediation brief**
- **Design intent:** Payload's `@payloadcms/db-mongodb` adapter automatically marks optional (`required !== true`) `unique: true` fields as `sparse: true` (`node_modules/@payloadcms/db-mongodb/dist/models/buildSchema.js:17-22`). When `totalDocs === 0`, `assignRoleOnCreate` stamps `firstAdminSlot: 'singleton'`; on two concurrent empty-DB `first-register` calls, MongoDB's unique index commits exactly one insert and rejects the second with `E11000`. On every subsequent create (`totalDocs > 0`), `delete data.firstAdminSlot` leaves the field absent (`undefined`), so the sparse unique index allows unlimited subsequent readers and admin-created admins. If two Better Auth sign-ups ever race on an empty DB, the winner claims the admin slot and the loser's session self-heal retries on its next request with `totalDocs >= 1`, omitting `firstAdminSlot` and becoming a `reader`. If the fix's index fails to build on an existing DB, `scripts/check-indexes.mjs` should catch it; add an index check for `users.firstAdminSlot` (`unique: true, sparse: true`). Also record the upstream Payload core TOCTOU in `docs/payload-v4-feedback.md` per `CLAUDE.md`.
- **Full surface:**
  - `src/collections/Users/index.ts:7-24` and `src/collections/Users/index.ts:87-177` (update `assignRoleOnCreate` and add hidden sparse-unique `firstAdminSlot` field)
  - `src/payload-types.ts` (regenerate via `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm generate:types`)
  - `src/collections/Users/assignRoleOnCreate.test.ts` (assert `firstAdminSlot: 'singleton'` is set when `totalDocs === 0` and omitted/deleted when `totalDocs > 0` for both reader and admin callers)
  - `scripts/check-indexes.mjs` (verify `users` carries the `unique: true, sparse: true` index on `firstAdminSlot`)
- **Must preserve:**
  - Sequential `POST /api/users/first-register` on an empty DB still returns `200` and assigns `role: 'admin'`.
  - Admins can still create multiple additional `admin` and `reader` users once `totalDocs > 0` (`firstAdminSlot` must be omitted, never `null`, on subsequent rows so the sparse index does not reject them).
  - Deleting all users returns `totalDocs` to `0` and frees the slot for a fresh bootstrap.
  - Suites: `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run`, `pnpm typecheck`, `pnpm lint`, `node scripts/access-matrix.mjs`, `node scripts/check-indexes.mjs`.
- **Do not touch:** `Users.access.create: isAdmin` and `Users.auth.strategies` self-heal (both held).
- **Proof:** `node docs/reviews/fix/user-create-access/repro/adv-first-register-race.repro.mjs` (requires local Mongo on `:27019` and port `3000` free; creates and drops its own throwaway DB).

## Reviewed and Dismissed

- held: Attack 1 — live `POST /api/users` under both `REGISTRATION_OPEN=true` and `REGISTRATION_OPEN=false` returned `403` and wrote `0` rows to MongoDB for anonymous, reader JWT, reader Better Auth cookie, smuggled `overrideAccess: true` / `role: 'admin'`, malformed JWT, and outbox `Token` scheme, while admin returned `201`.
- held: Attack 2 — live `POST /api/graphql` `createUser` with valid `mutationUserInput` (`role: reader`) returned `"You are not allowed to perform this action."` and wrote `0` rows for anonymous, reader JWT, and reader Better Auth cookie, while admin created both `reader` and `admin` accounts.
- held: Attack 3 — live `POST /api/users/:id/duplicate` returned `404` for all actors (Payload disables duplicate on auth collections per `node_modules/payload/dist/collections/config/sanitize.js:187`), `duplicateUser` is absent from the GraphQL `Mutation` schema, and `PATCH`/`PUT` upsert attempts on `/api/users` and absent IDs wrote `0` rows.
- held: Attack 4 — live `POST /api/users/first-register` succeeded (`200`, `role: 'admin'`) on a fresh empty database under both `REGISTRATION_OPEN=true` and `REGISTRATION_OPEN=false`, and returned `403` with `0` rows written for anonymous, reader, and admin once a user existed.
- held: Attack 6 — live `GET /api/access` and `POST /api/users/access` granted `canAccessAdmin: true` and `users.create: true` to admin only (both absent/false for anonymous and reader), and admin created both `reader` and `admin` users via REST and GraphQL.
- held: Attack 7 — live Better Auth Email OTP and Magic Link sign-ups created Payload `users` docs with `role: 'reader'` when `REGISTRATION_OPEN=true`; closed mode (`REGISTRATION_OPEN=false`) suppressed OTP mail for unknown addresses; deleting the Payload `users` doc and hitting `GET /api/users/me` with the Better Auth session cookie recreated the doc with `role: 'reader'` under both `REGISTRATION_OPEN=true` and `REGISTRATION_OPEN=false`.
- held: Attack 8 — live `GET`, `PATCH`, and `DELETE` on `/api/users` confirmed `read`, `update`, and `delete` remain `adminOrSelf` and field-level locks on `email` and `role` remain enforced.
- held: Attack 10 — vitest edge-input sweep over `Users.access.create` (`isAdmin`) passed 10/10 cases (`null`, `undefined`, `{}`, `{ role: null }`, `{ role: '' }`, `'ADMIN'`, `'admin '`, `['admin']`, `'reader'`, `'admin'`).
- held: Attack 11 — live `node scripts/access-matrix.mjs` exited `0` ("access-matrix: all assertions passed") and `cleanupRun` left `0` `matrix-signup-*` rows in MongoDB; `git grep` confirmed every other script calling `POST /users` (`gate-feed-cascade.mjs`, `gate-probe-index.mjs`, `gate-probe.mjs`) already authenticates with `adminToken`.
- held: Attack 12 — 5 parallel `GET /api/users/me` self-heal requests after deleting a Better Auth user's Payload doc all returned `200` with `role: 'reader'`, resolved to 1 unique `id`, and left exactly 1 row in MongoDB (`createOrRecoverFromRace`).
- cleared: `POST /api/users/:id/validate` (`node_modules/payload/dist/collections/operations/validate.js`) and `POST /api/users/forgot-password` — neither creates a user; `validate` currently returns HTTP `500` for both reader and admin due to an upstream Payload 4.0.0-beta.15 / `srvx` body-cloning `TypeError` (`cloneValidationRequest.js:21`), and `forgot-password` only sets a reset token on an existing user via Payload's local strategy.
- cleared: `restoreVersionUser` / `POST /api/users/versions/:id` (`node_modules/payload/dist/collections/operations/restoreVersion.js:75-110`) — requires an existing parent document authorized by `Users.access.update` (`adminOrSelf`) and runs field-level access in `beforeChange`, so it cannot create a user or escalate `role`/`email`.
- cleared: Payload admin server functions (`node_modules/@payloadcms/ui/dist/serverFunctions/handler.js`) — every non-custom server function requires `req.user && permissions.canAccessAdmin`, except `form-state` during first-user setup, which renders form state only and writes no documents.

## Verdict

**No proven breaks introduced by `fix/user-create-access`.** All 5 promises in the brief held under live execution against throwaway MongoDB instances under both `REGISTRATION_OPEN=true` and `REGISTRATION_OPEN=false`.

Two **MEDIUM** **pre-existing, untouched** auth/concurrency breaks were proved outside this branch's diff:

1. **Finding 1 (MEDIUM, pre-existing, untouched, outside branch scope):** `Users.access.unlock` is omitted and defaults to Payload's `defaultUnlockAccess`, allowing any signed-in reader to unlock locked accounts (including admins) and enumerate registered emails. Per the brief's scope clause and `conventions.md`, this is a separate follow-up finding (not a failure of `fix/user-create-access`), though the fix (`unlock: isAdmin`) is one line if Nick wants to fold it in before landing.
2. **Finding 2 (MEDIUM, capped, pre-existing, untouched, outside branch scope):** Concurrent `POST /api/users/first-register` calls on a completely empty database race and create two admin accounts. Follow-up ticket material rather than a merge blocker for this branch.

## Remediation: 2026-12-29

Scope, decided by Nick: the unlock finding (review 1 finding 1, review 2 finding 1) is fixed on this branch. The first-register race (review 2 finding 2) is deferred to a later follow-up: it needs a database with no users, and a new field.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `8dab89f5` | the same proof as review 1 finding 1, and `repro/adv-unlock-access.repro.test.ts` (3 pass) | 1 line in the config, test headers | fixed, proved by execution. The independent re-check follows |
| 2 (MEDIUM) | not worked | | | deferred by Nick |

Checks: 2116 unit tests, typecheck, lint, the build and the access matrix pass. 14 of the 15 request gates passed together. `gate-kick-refresh` read 210 ms against its 200 ms limit on a loaded machine, and passes alone.

### Known regressions, deferred
None introduced.
