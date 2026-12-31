# Pre-PR review: riverbed#139 Send the renewed cookie when a session is renewed (adversarial)

**Branch:** `riverbed-139-renewed-cookie` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `9d24d4690c0210d6901610bdd26b4ea787d62cd6` (`riverbed#139 pre-PR review 1`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc and its repros), 5 files total, +314 / −5 (`src/lib/auth.ts`, `scripts/gate-session-renewal.mjs`, `scripts/lib/gate-setup.mjs`, `scripts/lib/gate-suites.mjs`, plus `docs/reviews/riverbed-139/pre-pr-review-1.md`)
**Reviewed against:** `nick-vogel/riverbed#139` ("Readers are signed out every 7 days, even when they use the app daily"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and global review rules (prior review doc skipped per adversarial pass rules)
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Working surface & commit range | `review-source`, `git diff --stat` / `--name-status` / `git log --oneline` from `583bf35` to `9d24d46` (`03ff3f8` + `9d24d46`) | Clean tree before doc write; 5 files (+314 / −5) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Full unit & DOM suite | `pnpm exec vitest run --reporter=dot` | Pass (166 files, 2,359 tests) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | Pass (all 3 exit 0) |
| Attack 1: Cookie serialization & encoding round-trip (HTTP & HTTPS) | Plain Node script over 400 Better Auth signed cookies (212 `+`, 210 `/`, 400 `=`) through `parseSetCookieHeader` + `toCookieOptions` + `cookie-es` `serializeCookie`, plus live `.output/server/index.mjs` HTTP & `APP_URL=https://riverbed.test` sign-in vs renewal | **Held** (0 mismatches; byte-identical name, value, encoding, and attributes on HTTP and HTTPS) |
| Attack 2: Cross-user concurrent request isolation | Live `.output/server/index.mjs` (HTTP & HTTPS) with 30 interleaved concurrent requests: User A (2d old, due), User B (1h old, fresh), User C (anonymous) | **Held** (0 leaks to B, 0 leaks to C, 0 wrong cookies on A) |
| Attack 3: Full private, admin, and reader route matrix on production build | Live `.output/server/index.mjs` (HTTP & HTTPS, covering both SSR `auth-CnKDae1d.mjs` and RSC `auth-Bt-da_VD.mjs` chunks): `/reader`, `/app-reader/unread`, `/app-reader/recently-read`, `/app-reader/outbox`, `/app-reader/probe`, `/api/users/me`, `/admin`, `/admin/collections/users`, `/admin/login` (307 redirect), and non-admin reader on `/admin` (307 redirect) | **Held** (all 10 paths renew DB row and emit exact matching cookie on HTTP and HTTPS) |
| Attack 4a: `/auth/sign-out` racing 15 concurrent renewing requests | Live `.output/server/index.mjs` (HTTP & HTTPS) `Promise.all([POST /auth/sign-out, ...15 GET /app-reader/unread])` | **Held** (sign-out 200 with `Max-Age=0`, gets `[200, 401]` with zero 500s, DB row deleted, follow-up 401) |
| Attack 4b: `POST /api/users/logout` with a 2-day-old Better Auth session | Live `.output/server/index.mjs` (HTTP & HTTPS) + preserved Vitest repro `docs/reviews/riverbed-139/repro/break-139.repro.test.ts` | **Broke** — Confirmed Issue 1 (**MEDIUM**): responds `200 Logout successful` while renewing DB row and sending a 7-day `[__Secure-]better-auth.session_token` cookie |
| Attack 5: Better Auth `/auth/*` router endpoints & duplicate `Set-Cookie` check | Live `.output/server/index.mjs` (HTTP & HTTPS) on `/auth/get-session` and `/auth/passkey/list-user-passkeys` | **Held** (`/auth/get-session` sets 1 cookie, no duplicate; `/auth/passkey/list-user-passkeys` renews DB row with 0 cookies per ticket's Accepted, on purpose) |
| Attack 6: Expired (8d), revoked, tampered, malformed, and boundary-age cookies | Live `.output/server/index.mjs` (HTTP & HTTPS) across `/reader`, `/app-reader/unread`, `/api/users/me`, `/admin` at 8d, tampered, malformed, 23h55m, 24h05m, 7d−10s, 7d+10s | **Held** (expired refused, row deleted, cleared via `Max-Age=0` including `Secure` on HTTPS; tampered/malformed 401 with 0 cookies; exact 24h/7d boundaries hold) |
| Attack 7: Public pages with due (2d) and expired (8d) session cookies | Live `.output/server/index.mjs` (HTTP & HTTPS) across `/login`, `/blog`, `/demo`, `/features`, `/auth-meta`, `/blog/rss.xml`, `/sitemap.xml`, `/home`, `/` | **Held** (0 `Set-Cookie` headers and DB `expiresAt` untouched on all 9 routes) |
| Attack 8: `auth.api.getSession` outside TanStack Start & mid-renewal `updateSession` returning `null` | Vitest against real `src/lib/auth.ts` with in-memory adapter and TanStack Start `AsyncLocalStorage` | **Held** (swallows missing `StartEvent` outside Start; `updateSession` returning `null` throws `UNAUTHORIZED`, emits `Max-Age=0`, and emits 0 live cookies) |
| Attack 9: `scripts/gate-session-renewal.mjs` `/reader` refusal regex & `$BASE` discrimination | Live `.output/server/index.mjs` `/reader` HTML check against `/\bunread:null\b/` + `git show 583bf35:src/lib/auth.ts` | **Held** (`/\bunread:null\b/` matches anonymous `/reader` and not authenticated `/reader` in prod build; `$BASE` omits `tanstackStartCookies()` so sends 0 renewed cookies) |
| Attack 10: Client-side TanStack Start server function RPC (`/_serverFn/` for `getReaderBootstrapFn`) | Live `.output/server/index.mjs` `GET /_serverFn/a214d76b42eebd10a8829b79cb26d474ca047f1a5cfca2e36306f54e7c7ea25f` with 2-day-old session | **Held** (status 200, DB row renewed, exact matching renewed `Set-Cookie` returned) |
| Attack 11: `scripts/lib/lane.test.mjs` mail-declaration guard vs new `mailSignIn` export | Preserved Vitest repro `docs/reviews/riverbed-139/repro/break-139.repro.test.ts` | **Broke** — Confirmed Issue 2 (**LOW**): `USES_MAILPIT` misses `mailSignIn` when passed `await requireLane({ server: true })` without `mail: true` |
| Attack 12: `scripts/lib/gate-suites.mjs` `REQUEST_GATES` home, non-browser check, and sharding | Code inspection + `gate-suites.test.mjs` (in Vitest run) + `pickShard` inspection | **Cleared** (`gate-session-renewal.mjs` has no Playwright import, sits before `gate-c-limits.mjs` in shard 3/3, and passes `gate-suites.test.mjs`) |

**Overall:** The core session-renewal path via `tanstackStartCookies()` in `src/lib/auth.ts` holds up across HTTP and HTTPS (`__Secure-`), production SSR and RSC chunks, client-side `/_serverFn/` RPCs, cross-user concurrency, `/auth/sign-out` races, expired/tampered/boundary cookies, and all public routes. Two breaks were proved by execution: one **MEDIUM** auth-logout break (`POST /api/users/logout` in Payload Admin responds `200 Logout successful` while renewing a Better Auth session and sending a fresh 7-day session cookie — pre-existing for DB renewal and non-revocation, widened by this branch to re-issue the 7-day browser cookie), and one **LOW** introduced test-guard gap (`scripts/lib/lane.test.mjs`'s `USES_MAILPIT` guard omits the new `mailSignIn` helper exported by `scripts/lib/gate-setup.mjs`). Fix Finding 1 before merge; Finding 2 can be fixed alongside it or as a follow-up.

## Confirmed Issues

### 1. `POST /api/users/logout` responds `200 Logout successful` while renewing a Better Auth session and sending a fresh 7-day session cookie — MEDIUM
- **Location:** `src/collections/Users/index.ts:59-83` (`better-auth` strategy) and `src/collections/Users/index.ts:180-182` (`hooks`)
- **Attribution:** Pre-existing, exposed (widened by this branch). On `$BASE` (`583bf35c8faceded51f2907718fdec8a04cb1cab`), `git show 583bf35:src/collections/Users/index.ts` already registers the `better-auth` auth strategy calling `auth.api.getSession({ headers })` with only `beforeChange: [assignRoleOnCreate]` in `hooks` (no `afterLogout` hook), so `POST /api/users/logout` already left the Better Auth session active and renewed its MongoDB `expiresAt` to +7 days while returning `200 Logout successful`. Commit `03ff3f8990c77d40ab17eaf38b4ed5ed3e62181c` (`riverbed#139 Send the renewed cookie when a session is renewed`) added `tanstackStartCookies()` in `src/lib/auth.ts`, which now causes `POST /api/users/logout` to also emit `Set-Cookie: [__Secure-]better-auth.session_token=<token>.<sig>; Max-Age=604800` on the logout response itself, actively extending the browser cookie by 7 days on an explicit logout action.
- **Real-world trigger:** An admin signed into Riverbed via Better Auth (email OTP, magic link, or passkey) opens `/admin` (which authenticates via `Users`'s `better-auth` strategy) and clicks Payload Admin's Log Out button, which posts to `POST /api/users/logout` (`@payloadcms/ui` `AuthProvider`). Whenever the session is at least 1 day old (due for renewal), the logout response sends `200 {"message":"Logout successful."}` together with a renewed 7-day `[__Secure-]better-auth.session_token` cookie, leaving the admin signed in across both `/admin` and `/reader`. Rated **MEDIUM** because it is an auth logout path with a real admin user path (never LOW per the auth severity rule), while capped below HIGH because reader sign-out uses `/auth/sign-out` (which works) and `/admin` is admin-only.

**Evidence** — `src/collections/Users/index.ts:59-66` and `:180-183`:
```ts
        name: 'better-auth',
        authenticate: async ({ headers, payload }) => {
          const { auth, ensurePayloadUser } = await import('../../lib/auth')
          const session = await auth.api.getSession({ headers })
          const email = session?.user?.email?.toLowerCase()
```
```ts
  hooks: {
    beforeChange: [assignRoleOnCreate],
  },
```

**Failure mode** — When `POST /api/users/logout` runs with a 2-day-old Better Auth session cookie:
1. Payload's `handleEndpoints` authenticates the request via `Users`'s `better-auth` strategy, calling `auth.api.getSession({ headers })`.
2. Better Auth renews the session row in MongoDB to `now + 7d`, and `tanstackStartCookies()` writes `Set-Cookie: [__Secure-]better-auth.session_token=<token>.<sig>; Max-Age=604800; Path=/; HttpOnly; [Secure;] SameSite=Lax` into TanStack Start's per-request `event.responseState.headers`.
3. `logoutOperation` runs no `afterLogout` hook, and `logoutHandler` sets only `Set-Cookie: payload-token=; Expires=...`.
4. TanStack Start merges distinct cookie names, returning `200 {"message":"Logout successful."}` with both `payload-token=; Expires=...` and `[__Secure-]better-auth.session_token=...; Max-Age=604800`. Proved both live against `.output/server/index.mjs` (HTTP and `APP_URL=https://riverbed.test`) and in the preserved Vitest repro (`break-139.repro.test.ts`).

**Recommended fix** — Add an `afterLogout` hook on `Users` that calls `auth.api.signOut({ headers: req.headers })` when the request authenticated through the `better-auth` strategy:
```diff
-import type { CollectionBeforeChangeHook, CollectionConfig } from 'payload'
+import type { CollectionAfterLogoutHook, CollectionBeforeChangeHook, CollectionConfig } from 'payload'
```
```diff
+const signOutBetterAuth: CollectionAfterLogoutHook = async ({ req }) => {
+  if (req.user?._strategy !== 'better-auth' || !req.headers) return
+  const { auth } = await import('../../lib/auth')
+  await auth.api.signOut({ headers: req.headers })
+}
+
 export const Users: CollectionConfig = {
```
```diff
   hooks: {
+    afterLogout: [signOutBetterAuth],
     beforeChange: [assignRoleOnCreate],
   },
```

**Remediation brief**
- **Design intent:** `Users` accepts both Payload's local JWT strategy (`_strategy === 'local-jwt'`, used by admin password login and system/gate scripts) and the custom `better-auth` strategy (`_strategy === 'better-auth'`, used by browser sessions). When `POST /api/users/logout` runs on a `better-auth` session, `auth.api.getSession` runs during request authentication and `tanstackStartCookies()` stages any renewed session cookie in TanStack Start's `event.responseState` (`mergeStartSetCookieValues`, keyed by `(name, domain, path)`). Calling `auth.api.signOut({ headers: req.headers })` in `afterLogout` deletes the Better Auth session row and calls `deleteSessionCookie`, which `tanstackStartCookies()` merges via `setCookie(..., '', { maxAge: 0 })`, replacing the earlier `Max-Age=604800` entry on both HTTP (`better-auth.session_token`) and HTTPS (`__Secure-better-auth.session_token`) so zero live session cookie leaves the server. Because `auth.api.signOut` is invoked directly with `{ headers }` and no `request`, Better Auth's `originCheckMiddleware` skips origin checks cleanly. If MongoDB fails during `deleteSession`, Better Auth's `signOut` catches and logs the error while still calling `deleteSessionCookie`, matching `/auth/sign-out`; if `auth.api.signOut` itself throws, `logoutOperation` aborts and returns a 500 rather than falsely returning `200 Logout successful`.
- **Full surface:** `src/collections/Users/index.ts:1` (hook type import; note `CollectionAfterLogoutHook` / `AfterLogoutHook` — verify the exact exported name in `payload`), `src/collections/Users/index.ts:59-83` (`better-auth` strategy sets `_strategy: 'better-auth'`), and `src/collections/Users/index.ts:180-182` (`hooks.afterLogout`). Also consider extending `scripts/gate-session-renewal.mjs` with a live check that `POST /api/users/logout` on a 2-day-old session clears the cookie and ends the session row.
- **Must preserve:** Pure local-JWT logouts (`_strategy !== 'better-auth'`, e.g. password-authenticated admin sessions with no Better Auth cookie) must skip `auth.api.signOut` and continue emitting only Payload's expired `payload-token` cookie; Better Auth `/auth/sign-out` must continue working unchanged; all existing tests (`pnpm exec vitest run`) and `scripts/gate-session-renewal.mjs` must stay green.
- **Do not touch:** Do not remove `tanstackStartCookies()` from `src/lib/auth.ts`, do not move `tanstackStartCookies()` above other plugins in `src/lib/auth.ts`, and do not change `/auth/passkey/list-user-passkeys` (explicitly accepted on purpose in `riverbed#139` and verified in Attack 5).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-139/repro/break-139.vitest.config.ts --root . -t "Finding 1"` (fails red now with `better-auth.session_token=...; Max-Age=604800` still in `event.responseState` and 1 session row remaining; must pass after the fix).

### 2. `scripts/lib/lane.test.mjs` mail-declaration guard omits the new `mailSignIn` export from `scripts/lib/gate-setup.mjs` — LOW
- **Location:** `scripts/lib/lane.test.mjs:548-555` (`USES_MAILPIT`) and `scripts/lib/gate-setup.mjs:49,84-87,104`
- **Attribution:** Introduced by this branch. Commit `03ff3f8990c77d40ab17eaf38b4ed5ed3e62181c` (`riverbed#139 Send the renewed cookie when a session is renewed`) extracted and exported `mailSignIn` in `scripts/lib/gate-setup.mjs` (`git log --oneline --reverse -S'mailSignIn' 583bf35..HEAD`), which reads Mailpit via `mailedCode`, without adding `mailSignIn` to `USES_MAILPIT` in `scripts/lib/lane.test.mjs`.
- **Real-world trigger:** A future gate script writes `const { mailSignIn } = gateSetup(await requireLane({ server: true }))` and calls `mailSignIn(email)`. Because `requireLane({ server: true })` returns `{ base, mongo, mailpit, port, name }` (`scripts/lib/lane.mjs:782`), `mailSignIn` runs and queries Mailpit without `mail: true` (skipping Docker container ownership verification), and `scripts/lib/lane.test.mjs` passes instead of failing the build as promised by `CLAUDE.md`. Rated **LOW** because no current gate hits this (`scripts/gate-session-renewal.mjs` declares `mail: true` and binds `MAILPIT`), there is no production/user path, and it only affects future test-gate authoring.

**Evidence** — `scripts/lib/lane.test.mjs:554-555` and `scripts/lib/gate-setup.mjs:83-87`:
```js
  const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b|\b(cookieLogin|signInToReader)\b/
  const DECLARES_MAIL = /requireLane\(\{[^)]*mail:\s*true/
```
```js
  const mailSignIn = async (email) => {
    await post('/auth/email-otp/send-verification-otp', { email, type: 'sign-in' })
    return post('/auth/sign-in/email-otp', { email, otp: await mailedCode(email) })
  }
```

**Failure mode** — `USES_MAILPIT.test(...)` returns `false` for a script calling `mailSignIn` through `gateSetup(await requireLane({ server: true }))` without naming `MAILPIT` or declaring `mail: true`, whereas the identical pattern using `cookieLogin` or `signInToReader` returns `true` and fails the unit suite. Proved by execution in `break-139.repro.test.ts` (Finding 2).

**Recommended fix** — Add `mailSignIn` to `USES_MAILPIT` in `scripts/lib/lane.test.mjs` and update the stale "two sign-ins" comments in both files:
```diff
--- a/scripts/lib/lane.test.mjs
+++ b/scripts/lib/lane.test.mjs
@@ -551,7 +551,7 @@
-  const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b|\b(cookieLogin|signInToReader)\b/
+  const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b|\b(cookieLogin|mailSignIn|signInToReader)\b/
```

**Remediation brief**
- **Design intent:** `scripts/lib/lane.test.mjs` enforces `CLAUDE.md`'s lane-guard invariant that every script reading Mailpit declares `requireLane({ ..., mail: true })` so Docker verifies the Mailpit container belongs to this lane before the script runs. `USES_MAILPIT` explicitly enumerates every Mailpit-reading helper exported by `scripts/lib/gate-setup.mjs` so indirect calls via `gateSetup(await requireLane({ server: true }))` cannot bypass the check.
- **Full surface:** `scripts/lib/lane.test.mjs:548,554` (`USES_MAILPIT` and its "two sign-ins" comment) and `scripts/lib/gate-setup.mjs:49` ("two sign-ins" comment -> three sign-ins: `mailSignIn`, `cookieLogin`, `signInToReader`).
- **Must preserve:** All assertions in `scripts/lib/lane.test.mjs` (both the missing-declaration check and the no-overreach check) and `scripts/lib/gate-setup.test.mjs`.
- **Do not touch:** Do not add `mailSignIn` to `SIGNS_IN_TO_READER` in `scripts/lib/gate-suites.mjs` — `mailSignIn` is browserless and does not navigate to `/reader` (like `cookieLogin`, it stays out of `readerMembers()`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-139/repro/break-139.vitest.config.ts --root . -t "Finding 2"` (fails red now with `false`; must pass after the fix).

## Reviewed and Dismissed

- held: Attack 1 — 400 Better Auth signed cookies across HTTP and HTTPS (`__Secure-`, covering 212 `+`, 210 `/`, and 400 `=`) round-tripped through `parseSetCookieHeader` + `toCookieOptions` + `cookie-es` `serializeCookie` with 0 mismatches, and live `.output/server/index.mjs` renewal responses matched the sign-in cookie byte-for-byte on both HTTP and `APP_URL=https://riverbed.test`.
- held: Attack 2 — 30 interleaved concurrent requests on live `.output/server/index.mjs` (HTTP and HTTPS) across a due user (2d old), a fresh user (1h old), and an anonymous caller produced 0 cross-user cookie leaks (0 cookies on the fresh user and 0 on anonymous).
- held: Attack 3 — Live `.output/server/index.mjs` (HTTP and HTTPS, exercising both SSR `auth-CnKDae1d.mjs` and RSC `auth-Bt-da_VD.mjs` chunks) renewed the DB row and emitted the exact matching `Set-Cookie` on all 10 tested routes (`/reader`, `/app-reader/unread`, `/app-reader/recently-read`, `/app-reader/outbox`, `/app-reader/probe`, `/api/users/me`, `/admin`, `/admin/collections/users`, `/admin/login` 307 redirect, and non-admin reader on `/admin` 307 redirect).
- held: Attack 4a — `POST /auth/sign-out` racing 15 concurrent `GET /app-reader/unread` requests with a 2-day-old session on live `.output/server/index.mjs` (HTTP and HTTPS) returned 200 with `Max-Age=0`, produced only `[200, 401]` (zero 500s) on the concurrent reads, deleted the DB session row without resurrection, and returned 401 afterward.
- held: Attack 5 — On live `.output/server/index.mjs` (HTTP and HTTPS), `GET /auth/get-session` returned exactly one renewed `Set-Cookie` (no duplicate from `tanstackStartCookies()`, guarded by `ctx._flag === "router"`), and `GET /auth/passkey/list-user-passkeys` renewed the DB row with 0 cookies (matching the ticket's "Accepted, on purpose").
- held: Attack 6 — On live `.output/server/index.mjs` (HTTP and HTTPS), 8-day expired cookies were refused on `/reader`, `/app-reader/unread`, `/api/users/me`, and `/admin` with DB row deleted and cleared via `Max-Age=0` (with `Secure` on HTTPS); tampered and malformed cookies returned 401 with 0 cookies; boundary ages 23h55m (0 cookies), 24h05m (1 live cookie), 7d−10s (1 live cookie), and 7d+10s (refused, 0 live cookies) all behaved accurately.
- held: Attack 7 — All 9 public routes (`/login`, `/blog`, `/demo`, `/features`, `/auth-meta`, `/blog/rss.xml`, `/sitemap.xml`, `/home`, `/`) returned 0 `Set-Cookie` headers and left the DB session row's `expiresAt` untouched when called with both a 2-day-old session and an 8-day expired session on HTTP and HTTPS.
- held: Attack 8 — Vitest against real `src/lib/auth.ts` confirmed `auth.api.getSession` renews cleanly outside TanStack Start request scope (swallowing missing `StartEvent`), and when `updateSession` returns `null` mid-renewal (concurrent deletion) inside a Start scope it throws `UNAUTHORIZED`, emits `Max-Age=0`, and emits 0 live cookies.
- held: Attack 9 — Live `.output/server/index.mjs` confirmed `scripts/gate-session-renewal.mjs`'s `/reader` refusal check (`/\bunread:null\b/`) matches anonymous `/reader` HTML (`true`) and does not match authenticated `/reader` HTML (`false`), and `git show 583bf35:src/lib/auth.ts` lacks `tanstackStartCookies()` so `$BASE` fails the gate's renewed-cookie assertions.
- held: Attack 10 — Client-side TanStack Start server function RPC (`GET /_serverFn/a214d76b42eebd10a8829b79cb26d474ca047f1a5cfca2e36306f54e7c7ea25f` for `getReaderBootstrapFn`) with a 2-day-old session on live `.output/server/index.mjs` returned 200, renewed the DB row, and sent the exact matching renewed `Set-Cookie`.
- cleared: Attack 12 — `scripts/lib/gate-suites.mjs:44` and `scripts/lib/gate-suites.test.mjs` confirm `gate-session-renewal.mjs` has no Playwright import, is placed in `REQUEST_GATES` ahead of `gate-c-limits.mjs` (shard 3/3 under `--shard=i/3`), and passes the suite-membership checks.

## Verdict

**Not ready to merge** — 2 proven breaks (1 **MEDIUM**, 1 **LOW**):

- **Merge blocker:** Finding 1 (**MEDIUM**) — `POST /api/users/logout` must not renew and re-issue a 7-day Better Auth session cookie on a logout response.
- **Follow-up:** Finding 2 (**LOW**) — add `mailSignIn` to `USES_MAILPIT` in `scripts/lib/lane.test.mjs` (and update the "two sign-ins" comments).

## Remediation — 2026-12-30
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `6b84a1a` Log out in the admin panel left a Riverbed sign-in active | red→green: `pnpm exec vitest run src/collections/Users/logout.test.ts`, the repro (`-t "Finding 1"`), and `pnpm gate gate-session-renewal` against a running server | 9: the limits of the stand-in, which `no-test-database` asks for, and three labels | proved by execution |
| 2 (LOW) | — deferred | — | — | below MEDIUM, outside this pass |

What "Log out" in the admin panel does, in Chromium against the dev server, with a session last renewed 2 days before:

| Signed in with | Before | After |
| --- | --- | --- |
| Riverbed only | still signed in, cookie sent again for 7 days | signed out, session row gone |
| Password only | signed out | signed out, same single cookie cleared |
| Both | password cookie cleared, still signed in through Riverbed | signed out of both |

`gate-session-renewal` also passed against the production build with `APP_URL=https://riverbed.test`, so the `__Secure-` cookie is cleared too.

## Approach decisions
- Ending a Riverbed session from Payload's log out: an `afterLogout` hook on `Users` calls Better Auth's own sign-out, and only when the `better-auth` strategy identified the caller. Better Auth's cookie plugin then replaces the renewed cookie in the same answer.
