# Pre-PR review: fix/user-create-access user create access (adversarial, re-check of pre-pr-review-2)

**Branch:** `fix/user-create-access` vs `public/main` (merge-base `e809a2e4e47588a9aaf426f418f9107ece8afb73`, "Merge pull request #66 from nick-vogel/riverbed-65-demo-and-scripts")
**Reviewed at:** HEAD `b906212b0b3d584fcbae798eeaac733a81f50d84` ("Pre-PR review 3 of the user create access fix, re-check of review 1"), 11 files total vs base (+745 / -4); working tree clean at review start (0 modified, 0 untracked)
**Re-check of:** `docs/reviews/fix/user-create-access/pre-pr-review-2.md` (added at `ab3d955ca14c740479369abea6cfb5aba324628f`, "Pre-PR review 2 of the user create access fix, adversarial pass")
**Scope (fix commits):** `8dab89f5e55b2adcf95dcc406fd5946d5ec9fafc` ("Pre-PR review 1 finding 1: any signed-in reader could unlock any account"), 3 files changed (`src/collections/Users/index.ts`, `src/collections/Users/assignRoleOnCreate.test.ts`, `scripts/access-matrix.mjs`), +51 / -5.
Note on surface discovery: `git log --reverse --format='%H %s' ab3d955ca14c740479369abea6cfb5aba324628f..HEAD --grep "pre-PR review 2 finding"` (both case-sensitive and `-i`) returns empty, whereas the closure table recorded in `pre-pr-review-2.md` by `abcf50c40bb0ebe3c2ad7bf54add1f81f7b0881e` ("Record the unlock fix in pre-PR reviews 1 and 2") cites `8dab89f5e55b2adcf95dcc406fd5946d5ec9fafc` for Finding 1 and defers Finding 2. That mismatch happens because `8dab89f5` fixed the duplicate `Users.access.unlock` defect reported in both `pre-pr-review-1.md` (Finding 1) and `pre-pr-review-2.md` (Finding 1) in a single commit whose subject names `Pre-PR review 1 finding 1`. Because `8dab89f5` lands after `ab3d955c` and is the commit recorded for Finding 1 in `pre-pr-review-2.md`, this re-check executes both re-check questions against `8dab89f5`.
**Reviewed against:** `docs/reviews/fix/user-create-access/pre-pr-review-2.md`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, and `~/.claude/docs/review/recheck.md`
**Date:** 2026-12-29
**Reviewer:** Gemini 4 Neon (high), adversarial pass (re-check)

## What was verified and how

All live runs used `node scripts/dev.mjs` with `VITE_OPENPANEL_API_URL=http://127.0.0.1:9/api`, throwaway databases on `mongodb://127.0.0.1:27019` (dropped on exit), and local Mailpit (`http://localhost:8025`). Neither staging nor production was touched.

| Check | Method | Result |
| --- | --- | --- |
| Preserved repro for Finding 1 (`adv-unlock-access.repro.test.ts`) | `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run --config docs/reviews/fix/user-create-access/repro/adv-vitest.config.mjs --root .` | Held (1 file, 3/3 tests passed: `unlockOperation` throws `Forbidden` before `db.findOne` for a reader against both existing and non-existent emails; admin stays allowed) |
| Regression unit tests added by `8dab89f5` and adjacent access suite | `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run src/collections/Users/assignRoleOnCreate.test.ts src/access/` | Held (2 files, 17/17 tests passed, including all 3 `users unlock access` and 3 `users create access` cases) |
| Parent-vs-HEAD regression and closure check (`8dab89f5^` vs `HEAD`) | Extracted `8dab89f5^:src/collections/Users/index.ts` and `8dab89f5^:src/access/roles.ts` into `mktemp -d` and ran vitest comparing both against `HEAD` | Held (2/2 tests, 0 errors: parent let a reader unlock a locked admin and called `db.findOne`; `HEAD` refuses anonymous and reader before `db.findOne` for existing and missing emails while preserving admin unlock; `admin`, `create`, `read`, `update`, `delete` and `assignRoleOnCreate` match parent identically) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Held (exit 0, 0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Held (exit 0, 0 errors) |
| Caller audit for `unlock` | `git grep -n "unlock" src/ scripts/` plus read of `node_modules/payload/dist/auth/operations/unlock.js` | Cleared (zero non-admin callers of `/users/unlock` or `payload.unlock` in `src/` or `scripts/`; `unlockOperation` calls `executeAccess` on `collectionConfig.access.unlock` before `req.payload.db.findOne`) |
| Live `scripts/access-matrix.mjs` (regression suite updated in `8dab89f5`) | `BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 MONGODB_URL=<throwaway> node scripts/access-matrix.mjs` against live `node scripts/dev.mjs` + Mailpit | Held (exit 0, "access-matrix: all assertions passed", including 6-attempt lockout fixture, anonymous and reader REST `403` + identical missing-email body, GraphQL `unlockUser` refusal, lockout persistence, and admin REST unlock + login recovery) |
| Live targeted adversarial re-check of Finding 1 triggers (REST, GraphQL, Better Auth cookie, `GET /api/access`, Mongo state, admin recovery) | Live script in `mktemp -d` against `node scripts/dev.mjs` + throwaway MongoDB + Mailpit locking a second admin (`loginAttempts >= 5`, `lockUntil` set) and attacking as anonymous, reader JWT, and Better Auth Email OTP cookie | Held (all assertions passed: `GET /api/access` reports `collections.users.unlock` as `true` for admin and falsy for anonymous, reader JWT, and Better Auth cookie; REST `POST /api/users/unlock` returned identical `403` bodies for existing vs missing email across all three non-admin actors; GraphQL `unlockUser` returned identical `"You are not allowed to perform this action."` errors with no `data.unlockUser`; Mongo kept `loginAttempts >= 5` and `lockUntil` set and rejected victim login; admin REST `200` and admin GraphQL `true` both cleared Mongo lockout to `loginAttempts: 0` and `lockUntil: null` and restored victim login) |

**Overall:** Finding 1 (MEDIUM) from `pre-pr-review-2.md` is closed and proved closed by execution across unit, parent-vs-HEAD, and live REST, GraphQL, Better Auth cookie, and `GET /api/access` runs. Commit `8dab89f5` introduced zero regressions across `Users.access`, `assignRoleOnCreate`, admin REST and GraphQL unlock, `scripts/access-matrix.mjs`, `pnpm typecheck`, and `pnpm lint`. Finding 2 (MEDIUM, pre-existing concurrent `first-register` race on an empty database) was explicitly deferred by Nick and was not worked on this branch.

## Prior-review closure

Re-checked against `docs/reviews/fix/user-create-access/pre-pr-review-2.md`:

- **Fully fixed (1 of 2):**
  - **Finding 1 (MEDIUM, omitted `Users.access.unlock`):** Closed by `8dab89f5e55b2adcf95dcc406fd5946d5ec9fafc` ("Pre-PR review 1 finding 1: any signed-in reader could unlock any account"), which sets `unlock: isAdmin` on `Users.access` in `src/collections/Users/index.ts:41`. Proved closed against its preserved repro, the added unit and matrix assertions, and live REST, GraphQL, Better Auth cookie, and `/api/access` probes, with admin REST and GraphQL unlock preserved.
- **Partially fixed (0 of 2):** None.
- **Untouched / deferred (1 of 2):**
  - **Finding 2 (MEDIUM, pre-existing concurrent `POST /api/users/first-register` race on an empty DB):** Marked `not worked` / `deferred by Nick` in `pre-pr-review-2.md`'s remediation table; untouched on `HEAD`.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: Finding 1 preserved repro (`adv-unlock-access.repro.test.ts`) passed 3/3 on `HEAD`, confirming `unlockOperation` throws `Forbidden` before `db.findOne` for a signed-in reader against existing and non-existent emails while keeping admin unlock allowed.
- held: Live adversarial check of Finding 1 triggers over REST `POST /api/users/unlock`, GraphQL `mutation { unlockUser(email: $email) }`, and `GET /api/access` confirmed anonymous, reader JWT, and Better Auth Email OTP cookie callers all receive identical `403` / `Forbidden` refusals for existing and non-existent emails, cannot clear `loginAttempts` or `lockUntil` in MongoDB, and cannot enumerate registered addresses.
- held: Admin unlock regression check proved live that an admin can still unlock a locked account via both REST `POST /api/users/unlock` (`200`) and GraphQL `unlockUser` (`true`), clearing `loginAttempts` to `0` and `lockUntil` to `null` and restoring login, and `GET /api/access` keeps `collections.users.unlock: true` for admin.
- held: Parent-vs-HEAD regression check (`8dab89f5^` vs `HEAD` in `mktemp -d`) confirmed `Users.access.admin`, `create`, `read`, `update`, `delete`, and `assignRoleOnCreate` behave identically across all tested actor shapes, while `unlock` moved from allowing a reader on `8dab89f5^` to rejecting anonymous and reader before `db.findOne` on `HEAD`.
- held: Live `scripts/access-matrix.mjs`, unit suites (`src/collections/Users/assignRoleOnCreate.test.ts`, `src/access/subscribed.test.ts`), `pnpm typecheck`, and `pnpm lint` all passed with zero errors.
- cleared: Non-admin callers of `unlock` (`git grep -n "unlock" src/ scripts/`) and Payload's `unlockOperation` (`node_modules/payload/dist/auth/operations/unlock.js:35-43`); no application caller invokes unlock for a non-admin, and `executeAccess` runs before `req.payload.db.findOne`.

## Verdict

**No proven break.** Finding 1 (MEDIUM) from `pre-pr-review-2.md` is proved closed by execution with zero regressions from `8dab89f5`. Finding 2 (MEDIUM, pre-existing concurrent `first-register` race on an empty database) remains deferred by Nick as a follow-up.
