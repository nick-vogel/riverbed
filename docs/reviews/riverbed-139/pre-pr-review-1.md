# Pre-PR review: riverbed#139 Send the renewed cookie when a session is renewed

**Branch:** `riverbed-139-renewed-cookie` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `03ff3f8990c77d40ab17eaf38b4ed5ed3e62181c` (`riverbed#139 Send the renewed cookie when a session is renewed`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc), 4 files total, +203 / −5
**Reviewed against:** `nick-vogel/riverbed#139` ("Readers are signed out every 7 days, even when they use the app daily"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, global review rules (`~/.claude/rules/`, `~/.claude/docs/review/rules/`). No separate spec or plan doc exists for `#139`.
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Working surface & commit range | `review-source`, `git diff --stat` / `--name-status`, `git status --porcelain`, `git log --oneline` from `583bf35` to `03ff3f8` | Clean tree before doc write; 4 files (+203 / −5), 1 commit (`03ff3f8`) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | **Pass** (0 errors) |
| Typed lint & `void` / `eslint-disable` / em-dash policy | `pnpm lint` (`eslint .`) + filtered added-line diff scan over all 4 files | **Pass** (0 lint errors; 0 `void`, 0 `eslint-disable`, 0 em-dashes in added lines) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | **Pass** (all 3 exit 0) |
| Full unit & DOM test suite | `pnpm exec vitest run --reporter=dot` | **Pass** (166 files, 2,359 tests, exit 0) |
| Better Auth → TanStack Start cookie serialization round-trip | Executed `parseSetCookieHeader` + `toCookieOptions` (`better-auth@1.6.23`) → `serializeCookie` (`cookie-es`) across HTTP live, HTTPS `__Secure-` live (with `%2B`, `%2F`, `%3D` in signature), HTTP `Max-Age=0`, and HTTPS `__Secure-` `Max-Age=0` | **Pass** (4/4 byte-identical `Set-Cookie` output; `Max-Age=0` preserved) |
| Plugin internals, route surfaces, and header merging | Inspected `better-auth/dist/integrations/tanstack-start.mjs`, `api/routes/session.mjs`, `api/routes/sign-out.mjs`, `cookies/index.mjs`, `api/middlewares/origin-check.mjs`, `@tanstack/start-server-core/src/internal-request-response.ts`, `payload/dist/auth/executeAuthStrategies.js`, `@payloadcms/tanstack-start`, and `.output/server/_ssr/auth-*.mjs` | **Pass** (`tanstackStartCookies()` placed last, skips `_flag === "router"`, merges via `setCookieBehavior = "merge"` preserving sibling cookies like `payload-token`, bundled cleanly in `.output/server/`) |
| `lane.test.mjs` Mailpit guard check (Phase 5) | Evaluated `USES_MAILPIT` and `DECLARES_MAIL` regexes from `scripts/lib/lane.test.mjs:554-555` against a `mailSignIn` caller in Node | **Confirmed LOW** (`mailSignIn` not matched by `USES_MAILPIT`) |
| Test quality & tautology audit (Phase 4.5) | Inspected every assertion in `scripts/gate-session-renewal.mjs` against `$BASE` (`583bf35`) and all `tests-can-go-red` / `tests-state-a-rule` criteria; full base-checkout run not executed because lane server/Mailpit are not running and non-Claude reviewer rules omit `git worktree add` | **Pass** (0 removal tests, 0 tautologies; 9 assertions fail red at `$BASE` matching commit message) |
| Live `scripts/gate-session-renewal.mjs` (HTTP and manual HTTPS) | Not run locally (lane Mailpit `t3-c7ba7ca3-211fb964a6bda4eb-mailpit-1` and dev server on `:3040` are not running; review does not start infrastructure) | Not run locally; HTTP leg runs in CI `request` shard 3/3 and must pass before merge |

**Overall:** The fix itself (`tanstackStartCookies()` last in `src/lib/auth.ts`'s plugins list) and the new `scripts/gate-session-renewal.mjs` gate are clean, minimal, and satisfy every acceptance criterion in `nick-vogel/riverbed#139` with zero regressions across typecheck, lint, source gates, and all 2,359 unit tests. There are **0 CRITICAL, 0 HIGH, and 0 MEDIUM** findings. Two **LOW** introduced hygiene items were found in the test-tooling surface around the new `mailSignIn` helper (`scripts/lib/lane.test.mjs` does not include `mailSignIn` in its Mailpit-usage regex, and `scripts/lib/gate-setup.mjs:49` still says "two sign-ins"); the branch is **ready to open a PR** (with optional cleanup of the two LOW items and confirmation that `gate-session-renewal.mjs` passes in CI's `request` job).

## Approach decisions

- **Forwarding renewed session cookies across TanStack Start routes and server functions:** Register Better Auth's `tanstackStartCookies()` as the last plugin in `src/lib/auth.ts` (`03ff3f8`), rather than manually threading `responseHeaders` out of Payload's `better-auth` strategy (which would miss TanStack Start server functions such as `getReaderBootstrapFn` and `/app-*` handlers).

## Confirmed Issues

### 1. `scripts/lib/lane.test.mjs` Mailpit-declaration guard does not recognize the new `mailSignIn` helper — LOW
- **Location:** `scripts/lib/lane.test.mjs:554` (and its explanatory comment at `scripts/lib/lane.test.mjs:548`)
- **Attribution:** **Introduced** by `03ff3f8990c77d40ab17eaf38b4ed5ed3e62181c` (`riverbed#139 Send the renewed cookie when a session is renewed`). At `$BASE` (`583bf35c8faceded51f2907718fdec8a04cb1cab`), `git show 583bf35:scripts/lib/lane.test.mjs | grep -n -C 2 'USES_MAILPIT'` lists `cookieLogin|signInToReader`, which matched all Mailpit-reading helpers exported by `scripts/lib/gate-setup.mjs` until `03ff3f8` added `mailSignIn`.
- **Real-world trigger:** Any future gate (or a refactor of `gate-session-renewal.mjs`) that calls `mailSignIn` via `const { base, mailpit } = await requireLane(...)` or `gateSetup(await requireLane(...))` without binding an uppercase `MAILPIT` identifier will bypass the missing-`mail: true` guard if it omits `mail: true`, or fail the `does not declare mail in a script that reads none` overreach test if it properly declares `mail: true`. Rated **LOW** because no current gate triggers it (`gate-session-renewal.mjs:22` binds uppercase `MAILPIT`) and it affects only local/CI script guard tests, not production auth or user traffic.

**Evidence** — `scripts/lib/lane.test.mjs:545-555`:
```js
  // FOUR spellings: the swept gates bind a `MAILPIT` const,
  // `gate-lane-mismatch.mjs` reads `lane.mailpit`, `gate-reader-suite.mjs`
  // prints `MAILPIT_URL` in the pair it asks the operator to type, and a gate on
  // the shared setup calls one of its two sign-ins, which read the mailbox for it.
  //
  // Deliberately NOT a bare `/mailpit/i`: `lane-mailpit.mjs` and `lane-info.mjs`
  // name the container and its ports without ever opening the mailbox, and
  // `lane-mailpit.mjs` is the script that STARTS it, so requiring it to prove the
  // container already exists would be circular.
  const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b|\b(cookieLogin|signInToReader)\b/
  const DECLARES_MAIL = /requireLane\(\{[^)]*mail:\s*true/
```

**Failure mode** — Proved by executing the regexes from `scripts/lib/lane.test.mjs:554-555` in Node:
- On `const { base, mailpit } = await requireLane({ server: true }); const { mailSignIn } = gateSetup({ base, mailpit })`, `USES_MAILPIT.test(code)` returns `false`, so `has every one of them declare the mail it needs` fails to catch the missing `mail: true`.
- On `const { base, mailpit } = await requireLane({ server: true, mail: true }); const { mailSignIn } = gateSetup({ base, mailpit })`, `!USES_MAILPIT.test(code) && DECLARES_MAIL.test(code)` returns `true`, so `does not declare mail in a script that reads none` falsely rejects a valid script.

**Recommended fix** — Add `mailSignIn` to `USES_MAILPIT` in `scripts/lib/lane.test.mjs`:
```diff
-  const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b|\b(cookieLogin|signInToReader)\b/
+  const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b|\b(cookieLogin|mailSignIn|signInToReader)\b/
```

**Remediation brief**
- **Design intent:** `scripts/lib/lane.test.mjs` enforces the `CLAUDE.md` rule that every script reading Mailpit declares `requireLane({ ..., mail: true })` and no script that never reads Mailpit pays the Docker check cost. Because `gateSetup` hides the Mailpit fetch behind its sign-in helpers, `USES_MAILPIT` explicitly enumerates every mail-reading sign-in helper exported by `scripts/lib/gate-setup.mjs` (`cookieLogin`, `mailSignIn`, `signInToReader`).
- **Full surface:** `scripts/lib/lane.test.mjs:548` (update "two sign-ins" to "three sign-ins") and `scripts/lib/lane.test.mjs:554` (add `mailSignIn` to `USES_MAILPIT`). Checked `scripts/lib/gate-suites.mjs` (`readerReasons` only cares about `signInToReader`, which navigates to `/reader`) and `scripts/lib/gate-suites.test.mjs` (no change required).
- **Must preserve:** Both directions of `describe('a script that reads mail declares it')` in `scripts/lib/lane.test.mjs` (`has every one of them declare the mail it needs` and `does not declare mail in a script that reads none`), and `lane-mailpit.mjs` / `lane-info.mjs` staying excluded from `USES_MAILPIT`.
- **Do not touch:** Do not widen `USES_MAILPIT` to `/mailpit/i` (the comment at `scripts/lib/lane.test.mjs:550-553` explains why `lane-mailpit.mjs` and `lane-info.mjs` must stay excluded).
- **Proof:**
  ```sh
  node --input-type=module -e "import { readFileSync } from 'node:fs'; const m = readFileSync('scripts/lib/lane.test.mjs', 'utf8').match(/const USES_MAILPIT = (\/.*\/)/); const re = eval(m[1]); const ok = re.test('const { mailSignIn } = gateSetup({ base, mailpit })'); console.log({ pattern: m[1], matchesMailSignIn: ok }); process.exit(ok ? 0 : 1)"
  ```
  (Exits 1 now with `matchesMailSignIn: false`; must exit 0 after the fix, followed by `pnpm exec vitest run scripts/lib/lane.test.mjs`.)

### 2. Comment hygiene — LOW (aggregated)
- `scripts/lib/gate-setup.mjs:49` — ``/** The calls that need an address. `mailpit` is only for the two sign-ins that read a code. */`` → ``/** The calls that need an address. `mailpit` is only for the three sign-ins that read a code. */`` (introduced by `03ff3f8`, which added `mailSignIn` alongside `cookieLogin` and `signInToReader`; violates `comments-must-be-load-bearing`).

## Needs Further Investigation

None. (Live execution of `scripts/gate-session-renewal.mjs` against a running server, Mongo, and Mailpit was not run locally because this lane's services are stopped; CI's `request` job shard 3/3 runs it automatically on the PR.)

## Reviewed and Dismissed

- `tanstackStartCookies()` plugin order and `/auth/*` router interaction (`src/lib/auth.ts:168`) — cleared: placed last in `plugins` (passes `warnIfCookiePluginNotLast`), and `tanstackStartCookies` returns early when `ctx._flag === "router"`, so `/auth/*` endpoints (`auth.handler(request)`) emit their own `Set-Cookie` headers once without duplication.
- Cookie value/attribute fidelity under HTTP and HTTPS (`__Secure-`, `Secure`, `Max-Age=604800`, `Max-Age=0`, URL-encoded HMAC signatures with `+`, `/`, `=`) — cleared by execution: `parseSetCookieHeader` + `toCookieOptions` → `cookie-es` `serializeCookie` produces byte-identical `Set-Cookie` headers across all four cases, including `Max-Age=0` when clearing expired sessions.
- Coexistence with Payload `Set-Cookie` headers (such as `payload-token` on `/api/users/login` or `/api/users/logout`) — cleared: `@tanstack/start-server-core`'s `setCookie` sets `state.setCookieBehavior = 'merge'`, and `applyHeaderState` merges distinct cookie names instead of replacing existing `Response` `Set-Cookie` headers.
- Concurrent `signOut` racing with `auth.api.getSession` renewal (`session.mjs` throwing `APIError("UNAUTHORIZED", FAILED_TO_GET_SESSION)` when `updateSession` returns `null`) — cleared: Payload's `executeAuthStrategies` catches strategy errors and returns `{ user: null }` (401 on `/app-*`, `{ user: null }` on `/api/users/me`, redirect on `/admin`), and Better Auth's `updateSession` does not upsert deleted session rows.
- `tanstackStartCookies()` in Vitest / non-request contexts (`src/lib/authCodeLimit.test.ts`) and production Nitro bundle — cleared: `setCookie` is inside `try { ... } catch {}`, all 166 Vitest files / 2,359 tests pass, and `.output/server/_ssr/auth-*.mjs` already bundles `tanstack-start-cookies`.
- Public route SSR handlers (`/login`, `/blog`, `/demo`) — cleared: none of the three call `payload.auth` or `auth.api.getSession` during SSR (client-side `fetch('/api/users/me')` on `/` and `/login` runs after mount as a separate `/api/users/me` request).
- `/admin` refusal check in `assertDead` for non-admin user `second` (`scripts/gate-session-renewal.mjs:39, 179-186`) — cleared: verified via `scripts/gate-admin-fonts.mjs:71` that a signed-in `reader` receives `/admin/unauthorized`, not `/admin/login`, so `/\/admin\/login/.test(location)` discriminates a signed-out reader from a signed-in reader.
- `REQUEST_GATES` ordering and rate-limit interaction (`scripts/lib/gate-suites.mjs:44`) — cleared: `gate-session-renewal.mjs` clears login limits at start (`clearLoginLimits`), spends 2 OTP sign-ins (under the 5/hour IP limit), sits before `gate-c-limits.mjs` (keeping `gate-c-limits.mjs` last), and lands in CI shard 3/3.
- Passkey list renewal sending no cookie and late-response sign-out race after immediate re-sign-in — cleared: both are explicitly documented under `## Accepted, on purpose` in `nick-vogel/riverbed#139`.
- `APP_URL=https://riverbed.test pnpm gate gate-session-renewal` manual HTTPS check in `scripts/gate-session-renewal.mjs:8-15` — cleared: `APP_URL` is in `PER_LANE_NAMES` so `with-env.mjs` passes the shell value through; `mailSignIn` sends no `Cookie`/`Origin`/`Sec-Fetch-*` headers so Better Auth's `validateFormCsrf` allows it; `signOut` sends `Origin: ORIGIN` matching `baseURL`, and Better Auth's `createCookieGetter` derives `__Secure-` / `Secure` from `baseURL.startsWith('https://')`.

## Minor / nits

- `scripts/lib/gate-setup.test.mjs` covers `mailSignIn` only indirectly through `cookieLogin` (which strips cookie attributes); adding a direct assertion that `mailSignIn(EMAIL)` returns the `Response` with full `Set-Cookie` attributes would pin its exported contract directly.

## Test quality

- **Tests added / modified:** 1 new live request gate (`scripts/gate-session-renewal.mjs`, 191 lines, registered in `REQUEST_GATES` in `scripts/lib/gate-suites.mjs`); 0 unit test files modified.
- **Green against `$BASE` (`583bf35`):** 0 tautologies. Tracing every assertion against `$BASE` (without `tanstackStartCookies()`): 9 assertions fail red at `$BASE` (2 cookie assertions on each of the 4 `PRIVATE` routes + 1 `late?.pair === signedIn.pair` assertion in the sign-out leg), matching the commit message. Live base-checkout execution was not run locally because lane services are stopped and non-Claude reviewer rules omit `git worktree add`.
- **Tautology shapes / removal tests found:** 0 removal tests, 0 tautology shapes. The gate states its HTTP-only CI limit and gives the exact manual HTTPS verification command in its header, per `tests-state-a-rule`.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (166 files / 2,359 tests), `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all pass. Confirm CI's `build` and `request` jobs (especially `gate-session-renewal.mjs` in shard 3/3) go green on the PR.
- **Commit hygiene:** Commit `docs/reviews/riverbed-139/pre-pr-review-1.md` with subject `riverbed#139 pre-PR review 1`. Optionally fix the 2 LOW items above via `/pr-review-remediate` or as follow-ups.
- **Likely reviewer asks:** Confirmation that `gate-session-renewal.mjs` ran green locally (both HTTP and the manual `APP_URL=https://riverbed.test` production-build check) and in CI.

## Verdict

**Ready to open a PR** (with optional cleanup or follow-ups for the 2 **LOW** findings above, and subject to `gate-session-renewal.mjs` passing in CI's `request` job). Zero CRITICAL, zero HIGH, and zero MEDIUM issues were found (0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 LOW).
