# Pre-PR review: riverbed#139 Send the renewed cookie when a session is renewed (adversarial, re-check)

**Branch:** `riverbed-139-renewed-cookie` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `39df41c611d66fa6ed1ab42dc15b06c9f62754a6` (`riverbed#139 pre-PR review 2: record the fix of finding 1`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc)
**Re-check scope:** `docs/reviews/riverbed-139/pre-pr-review-2.md` (added at `70b54bcb278849c9497090114634ea2857121acd`, `riverbed#139 pre-PR review 2`); 1 fix commit: `6b84a1a9bcd07978cb73ef1a8cfc36d6008379db` (`riverbed#139 pre-PR review 2 finding 1: Log out in the admin panel left a Riverbed sign-in active`, 3 files, +144 / −3: `src/collections/Users/index.ts`, `src/collections/Users/logout.test.ts`, `scripts/gate-session-renewal.mjs`)
**Reviewed against:** `docs/reviews/riverbed-139/pre-pr-review-2.md` (Finding 1 closure and regression check per `recheck.md`)
**Date:** 2026-12-31
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning), adversarial pass (re-check)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Re-check surface & closure table alignment | `git log --diff-filter=A --format=%H -1 -- docs/reviews/riverbed-139/pre-pr-review-2.md` (`70b54bc`), `git log --reverse --format='%H %s' 70b54bc..HEAD --grep "pre-PR review 2 finding"`, `git show 6b84a1a` | Matches closure table: 1 fix commit (`6b84a1a`) for Finding 1 (MEDIUM); Finding 2 (LOW) deferred |
| Preserved repro for Finding 1 | `pnpm exec vitest run --config docs/reviews/riverbed-139/repro/break-139.vitest.config.ts --root . -t "Finding 1"` | **Held** (1 passed, 1 skipped) |
| New regression test (`logout.test.ts`) | `pnpm exec vitest run src/collections/Users/logout.test.ts` | **Held** (3/3 passed: due session, non-due session, password-only) |
| Existing tests touching changed files | `pnpm exec vitest run src/collections/Users/ scripts/lib/` | **Held** (28 files, 484/484 tests passed, including `assignRoleOnCreate.test.ts`, `lane.test.mjs`, `gate-suites.test.mjs`, `gate-setup.test.mjs`) |
| Typecheck, typed lint, and source gates | `pnpm typecheck`, `pnpm lint`, `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | **Held** (all exited 0) |
| Parent (`6b84a1a^`) vs HEAD closure & regression comparison | Vitest harness in `mktemp -d` importing `git show 6b84a1a^:src/collections/Users/index.ts` alongside HEAD `src/collections/Users/index.ts` through real Payload `executeAuthStrategies` + `logoutOperation` and real `src/lib/auth.ts`: HTTP due session, HTTPS (`__Secure-`) due session, both cookies (`better-auth.session_token` + `payload-token`) with foreign `Origin`, password-only (`local-jwt`), and missing `req.headers` | **Held** (5/5 passed: parent kept session row and re-sent 7d cookie on HTTP & HTTPS; HEAD cleared cookie with `Max-Age=0` and `Secure` on HTTPS and deleted session row; password-only output identical on parent and HEAD; missing `req.headers` no-op) |
| Live production bundle `POST /api/users/logout` (HTTP & HTTPS) | Booted `.output/server/index.mjs` (containing `signOutBetterAuth` in both SSR/RSC chunks) against isolated throwaway MongoDB database (dropped on exit) for `APP_URL=http://localhost:3941` and `APP_URL=https://riverbed.test`: Riverbed-only due session, both cookies (`[__Secure-]better-auth.session_token` + `payload-token`), and password-only (`payload-token`) | **Held** (both HTTP and HTTPS passed: Riverbed-only returned 200 with `[__Secure-]better-auth.session_token=; Max-Age=0` (+ `Secure` on HTTPS), deleted DB row, and `/api/users/me` returned `user: null`; both-cookies cleared both cookies and deleted DB row; password-only cleared only `payload-token=;` and left unrelated Better Auth session row intact) |
| `scripts/gate-session-renewal.mjs` admin bootstrap check | Inspected `scripts/gate-session-renewal.mjs:188-212`, `scripts/lib/lane.mjs:595-696`, and `node_modules/payload/dist/index.js:476-501` | **Cleared** (`requireLane({ server: true, mail: true })` runs `adminToken` which bootstraps `matrix-admin@riverbed.test` via `/api/users/first-register` on a fresh DB before `adminLogin` runs; Payload registers custom `better-auth` strategy ahead of `local-jwt`; `no-test-database.md` `WHAT THIS CANNOT OBSERVE.` block present in `logout.test.ts:7-13`) |

**Overall:** Commit `6b84a1a` cleanly closes Finding 1 (MEDIUM) from `pre-pr-review-2.md` with zero regressions. Verified by the preserved repro, the new unit suite, parent-vs-HEAD execution across HTTP and HTTPS (`__Secure-`), and live `.output/server/index.mjs` runs for Riverbed-only, combined Riverbed+password, and password-only logouts. Ready to merge.

## Prior-review closure

- **Finding 1 (MEDIUM — `POST /api/users/logout` renewed a Better Auth session and sent a 7-day cookie):** **Closed** by `6b84a1a9bcd07978cb73ef1a8cfc36d6008379db`. Verified on HTTP and HTTPS (`__Secure-`), with due and non-due sessions, with combined cookies, and against the live production server bundle.
- **Finding 2 (LOW — `scripts/lib/lane.test.mjs` `USES_MAILPIT` omits `mailSignIn`):** Deferred in `pre-pr-review-2.md` (below MEDIUM, outside that remediation pass); remains a follow-up.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: Finding 1 closure (preserved repro) — `pnpm exec vitest run --config docs/reviews/riverbed-139/repro/break-139.vitest.config.ts --root . -t "Finding 1"` passed on HEAD (`better-auth.session_token` cleared with `Max-Age=0`, 0 live cookies, 0 session rows remaining).
- held: Finding 1 closure (unit suite & parent-vs-HEAD diff) — `src/collections/Users/logout.test.ts` (3/3) and the side-by-side `6b84a1a^` vs HEAD Vitest check (5/5) confirmed HTTP and HTTPS (`__Secure-`) due sessions are deleted and cleared with `Max-Age=0` (and `Secure` on HTTPS), including when both `better-auth.session_token` and `payload-token` cookies and a foreign `Origin` header are sent.
- held: Finding 1 closure (live production bundle) — Live `.output/server/index.mjs` runs on `http://localhost:3941` and `https://riverbed.test` confirmed `POST /api/users/logout` returns 200, deletes the MongoDB session row, clears `[__Secure-]better-auth.session_token` (with `Secure` on HTTPS) and `payload-token`, and causes subsequent `/api/users/me` calls to return `user: null`.
- held: Regression check on password-only (`local-jwt`) logout and existing suites — Parent-vs-HEAD Vitest comparison and live HTTP/HTTPS `.output/server/index.mjs` runs showed password-only `POST /api/users/logout` emits only `payload-token=;` and leaves unrelated Better Auth session rows untouched; missing `req.headers` in `afterLogout` is a safe no-op; `src/collections/Users/` + `scripts/lib/` (28 files, 484 tests), `pnpm typecheck`, `pnpm lint`, and all 3 CI source gates passed.
- cleared: `scripts/gate-session-renewal.mjs` `adminLogin` precondition on a fresh DB — `scripts/lib/lane.mjs:678-696` (`requireLane({ server: true, mail: true })` → `proveServerPairsWithDatabase` → `adminToken`) bootstraps `matrix-admin@riverbed.test` via `/api/users/first-register` before line 200 runs `adminLogin`, so the new gate check cannot fail for a missing seed admin on a clean CI database.

## Verdict

**No proven break** — Finding 1 (**MEDIUM**) from `docs/reviews/riverbed-139/pre-pr-review-2.md` is closed and `6b84a1a` introduced zero regressions. Ready to merge (Finding 2 **LOW** from `pre-pr-review-2.md` remains an already-deferred follow-up).
