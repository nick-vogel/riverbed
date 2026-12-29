# Pre-PR review: riverbed `fix/user-create-access`, re-check of pre-PR review 1

**Branch:** `fix/user-create-access` vs `public/main` (merge-base `e809a2e4e47588a9aaf426f418f9107ece8afb73`, "Merge pull request #66 from nick-vogel/riverbed-65-demo-and-scripts")
**Reviewed at:** HEAD `abcf50c40bb0ebe3c2ad7bf54add1f81f7b0881e` ("Record the unlock fix in pre-PR reviews 1 and 2") + 0 files with uncommitted changes, 0 untracked at review start
**Re-check of:** `docs/reviews/fix/user-create-access/pre-pr-review-1.md` (added at `46ef959de63b6dfc50eb047280c944a1546ce927`, "Pre-PR review 1 of the user create access fix")
**Scope (fix commits):** `8dab89f5e55b2adcf95dcc406fd5946d5ec9fafc` ("Pre-PR review 1 finding 1: any signed-in reader could unlock any account"), 3 files changed, +51 / −5. Note: `git log "$DOC_AT"..HEAD --grep "pre-PR review 1 finding"` returned empty because the commit subject starts with capital `Pre-PR`; with `-i` it resolves to `8dab89f5`, matching the closure table in `pre-pr-review-1.md` (which cites `8dab89f5` for findings 1 and 2, and defers finding 3).
**Reviewed against:** `docs/reviews/fix/user-create-access/pre-pr-review-1.md`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, and `~/.claude/docs/review/recheck.md`
**Date:** 2026-12-29
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how

All live runs used `node scripts/dev.mjs` with `VITE_OPENPANEL_API_URL=http://127.0.0.1:9/api`, throwaway databases on `mongodb://localhost:27019` (dropped after each run), and local Mailpit (`http://localhost:8025`). Neither staging nor production was touched.

| Check | Method | Result |
| --- | --- | --- |
| Preserved repro 1 (`pre-pr-review-1.md` Finding 1) | `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run --config docs/reviews/fix/user-create-access/repro/vitest.config.mjs` | Pass: 2 files, 5 tests passed (`reader-unlock-users.repro.test.ts` 2/2 and `adv-unlock-access.repro.test.ts` 3/3) |
| Preserved repro 2 (`pre-pr-review-2.md` Finding 1) | `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run --config docs/reviews/fix/user-create-access/repro/adv-vitest.config.mjs --root .` | Pass: 1 file, 3 tests passed (`unlockOperation` rejects reader with `Forbidden` before `db.findOne`, allows admin) |
| Regression unit tests (`Users`) | `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run src/collections/Users/assignRoleOnCreate.test.ts` | Pass: 11/11 tests passed (including all 3 `users create access` and all 3 `users unlock access` cases) |
| Finding 2 limit-statement check | `grep -n "WHAT THIS CANNOT OBSERVE" src/collections/Users/assignRoleOnCreate.test.ts` + manual read of lines 24-48 | Pass: line 30 carries `WHAT THIS CANNOT OBSERVE.` stating no Payload/DB is present, pointing to `node scripts/access-matrix.mjs`, and naming manual checks for GraphQL/admin panel user creation |
| Parent-vs-HEAD regression & oracle check | Compared `8dab89f5^:src/collections/Users/index.ts` against `HEAD` in `mktemp -d` via vitest | Pass (3/3): `admin`, `create`, `read`, `update`, `delete` and `assignRoleOnCreate` match byte-for-byte; `unlock` allowed a reader on `8dab89f5^` (`true`), refuses anonymous/reader on `HEAD` (`false`), and preserves admin (`true`) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (exit 0); no new `void` or `eslint-disable` |
| Full unit suite | `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run`, plus solo re-run of `src/app/_frontend/readerRetirementRender.test.tsx` | Pass: 152/153 files passed in the parallel run; `readerRetirementRender.test.tsx` (untouched by this branch) hit a mount timeout under parallel load and passed 17/17 on immediate solo re-run (2,116 tests total) |
| Live access matrix (`scripts/access-matrix.mjs`) | Ran against live `node scripts/dev.mjs` + throwaway MongoDB (`REGISTRATION_OPEN=true`) | Pass: all assertions passed, including locked-account fixture, anonymous and reader `POST /api/users/unlock` 403 + identical JSON on missing email, GraphQL `unlockUser` refusal, account staying locked, admin REST unlock 200 + login recovery, and fixture cleanup |
| Targeted live unlock re-check (JWT, Better Auth cookie, GraphQL, `/api/access`) | Live requests against `node scripts/dev.mjs` + throwaway MongoDB on a locked second admin | Pass: `GET /api/access` reports `collections.users.unlock` as `true` for admin and `undefined` (falsy) for JWT reader and Better Auth cookie reader; reader JWT and Better Auth cookie both get `403` with identical bodies on REST `POST /api/users/unlock` (existing vs missing email) and identical `Forbidden` errors on GraphQL `unlockUser` while victim stays locked; admin GraphQL `unlockUser` returns `true` and restores login |
| Caller audit for `unlock` | `git grep -n unlock src/ scripts/` + inspected `node_modules/payload/dist/auth/operations/unlock.js` | Pass: zero non-admin callers of `/users/unlock` or `payload.unlock` in `src/` or `scripts/`; `unlockOperation` runs `executeAccess(..., collectionConfig.access.unlock)` before `req.payload.db.findOne` |
| Production build & full `gate:request` / `gate:reader` / `gate:site` suites | Not run | Outside `--recheck` scope; `8dab89f5` only adds `unlock: isAdmin` to `Users.access` plus its unit and `access-matrix.mjs` coverage |

**Overall:** Both findings marked fixed in `pre-pr-review-1.md` (Finding 1 HIGH and Finding 2 LOW) are closed and proved by execution, and the fix commit `8dab89f5` introduced zero regressions. All preserved repros, the new unit and live matrix assertions, `GET /api/access`, Better Auth cookie checks, admin REST and GraphQL unlock, `pnpm typecheck`, `pnpm lint`, and the unit suite are green. Finding 3 (LOW comment hygiene) remains deferred as recorded in `pre-pr-review-1.md`'s closure table.

## Prior-review closure

Re-checked against `docs/reviews/fix/user-create-access/pre-pr-review-1.md`:

- **Fully fixed (2 of 3):**
  - **Finding 1 (HIGH):** Closed by `8dab89f5` (`Users.access.unlock = isAdmin`). Proved closed across REST `POST /api/users/unlock`, GraphQL `unlockUser`, `GET /api/access`, anonymous callers, reader Payload JWTs, and reader Better Auth session cookies, with identical refusal responses for existing and missing emails and with admin REST and GraphQL unlock preserved.
  - **Finding 2 (LOW):** Closed by `8dab89f5`. `src/collections/Users/assignRoleOnCreate.test.ts:30-33` now carries a `WHAT THIS CANNOT OBSERVE.` statement naming the missing Payload/database runtime, `node scripts/access-matrix.mjs`, and the manual checks for GraphQL and admin-panel user creation.
- **Partially fixed (0 of 3):** None.
- **Untouched / deferred (1 of 3):**
  - **Finding 3 (LOW, Comment hygiene):** Deferred as recorded in `pre-pr-review-1.md`'s remediation table (`scripts/access-matrix.mjs:803-805`).

(Note: `8dab89f5` also closed the duplicate unlock finding in `pre-pr-review-2.md` Finding 1; `pre-pr-review-2.md` Finding 2, the pre-existing empty-DB `first-register` concurrency race, was deferred by Nick.)

## Confirmed Issues
None.

## Needs Further Investigation
None.

## Reviewed and Dismissed
- **Finding 1 (`Users.access.unlock`) left reachable via REST, GraphQL, or Better Auth session cookie** — Cleared. `unlockOperation` (`node_modules/payload/dist/auth/operations/unlock.js:35-43`) runs `executeAccess` against `Users.access.unlock` (`isAdmin`) before `req.payload.db.findOne`. Proved live for anonymous, reader JWT, and Better Auth cookie callers across REST and GraphQL with identical responses for existing and missing emails.
- **Admin unlock broken by adding `unlock: isAdmin`** — Cleared. Proved live over both REST `POST /api/users/unlock` (`access-matrix.mjs`) and GraphQL `mutation { unlockUser(email: ...) }` (targeted live check), and verified `GET /api/access` keeps `collections.users.unlock: true` for admin.
- **Regression in other `Users.access` rules or `assignRoleOnCreate`** — Cleared. Parent-vs-HEAD comparison (`8dab89f5^` vs `HEAD`) proved identical outputs for `admin`, `create`, `read`, `update`, `delete`, and `assignRoleOnCreate`, and `git grep -n unlock src/ scripts/` confirmed zero non-admin callers.
- **Finding 2 (`WHAT THIS CANNOT OBSERVE.` conformance)** — Cleared. `src/collections/Users/assignRoleOnCreate.test.ts:30-33` satisfies `.claude/rules/no-test-database.md` in the same concise format as `src/access/subscribed.test.ts:15-17`.
- **Parallel-run failure in `src/app/_frontend/readerRetirementRender.test.tsx`** — Cleared as unrelated load flakiness. The file is untouched on this branch and passed 17/17 immediately when run solo.

## Minor / nits
None.

## Test quality
Tests added in `8dab89f5`: 3 unit tests (`src/collections/Users/assignRoleOnCreate.test.ts` — `users unlock access`: anonymous, reader, admin) and 11 live assertions (`scripts/access-matrix.mjs` — locked-account fixture, anonymous/reader REST refusal and non-enumeration, GraphQL refusal, lockout persistence, admin unlock and login recovery). Verified red on `8dab89f5^` (reader unlock returned `true` on the parent) and green on `HEAD`, with the `WHAT THIS CANNOT OBSERVE.` limit statement present; 0 tautology shapes and 0 removal tests found.

## Before opening the PR
- **Security / publication posture:** Unreleased security fix on a public repo. Keep the branch local until Nick coordinates release.
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, all 153 unit test files (2,116 tests), both preserved repro suites, and `node scripts/access-matrix.mjs` are green on `HEAD` `abcf50c4`.
- **Commit hygiene:** Working tree had 0 uncommitted changes at review start; this re-check adds only `docs/reviews/fix/user-create-access/pre-pr-review-3.md`.

## Verdict
**Ready to open the PR** (subject to Nick's release timing for a security fix on a public repo). Zero confirmed issues remain from this re-check: `pre-pr-review-1.md` Findings 1 (HIGH) and 2 (LOW) are proved closed with zero regressions, while Finding 3 (LOW comment hygiene) and `pre-pr-review-2.md` Finding 2 (pre-existing empty-DB `first-register` race) remain explicitly deferred as follow-ups.
