---
title: Riverbed v1 — Phase 2: Passwordless auth
status: approved
spec: ../specs/riverbed-v1.md
phase: 2
asana: 1216662355052663
created: 2026-07-17
updated: 2026-07-17
---

# Phase 2 — Passwordless auth

Magic link + email OTP registration/login via Better Auth, passkey as the recommended
post-first-login step, registration flag + rate limits. Resolves the spec's open
question on the Better Auth integration shape via a timeboxed probe.

**The identity invariant (binding on every step):** the Payload `users` document remains
the single identity record, and `req.user` in every Payload context keeps resolving to a
`users` doc with a populated `role` — `src/access/roles.ts`, `src/access/subscribed.ts`,
and `src/hooks/tenantOwnership.ts` all key off it. Better Auth is the credential and
session layer only. Any registration path MUST create the Payload `users` doc through a
hook-firing `payload.create` path so `assignRoleOnCreate` (the sole source of
first-user-admin / everyone-else-reader) keeps working.

**The local-strategy stance (settles the Phase 1 password-account question):**
`Users.auth: true` (Payload's password strategy) is RETAINED for the admin panel and for
system/test bootstrap. AC 6's verbatim requirement is "no password field exists anywhere
in the **app front-end**" — the admin panel is Nick-only operator surface, not app
front-end. Consequences: Phase 1's password accounts (seeded admin + matrix readers)
keep working unchanged; the access-matrix bootstrap keeps its password path; readers
registered through the app get no password at all and authenticate exclusively
passwordless.

## AC ledger

- **Closes:** AC 6, 7, 8
- **Open after this phase:** AC 9–35 (Phase 3: 9–14, 31, 32; Phase 4: 15–20, 33–35;
  Phase 5: 21–26; Phase 6: 27–30)

## Steps

### 1. Integration probe (timeboxed: half a day)

Better Auth beside Payload (own Mongo collections via `mongodbAdapter`, bridged into
Payload by a custom auth strategy that resolves the Better Auth session to the Payload
`users` doc) vs the community `payload-auth` adapter, against the v4 internal build.
Plugin APIs verified against Better Auth docs (context7 `/better-auth/better-auth`,
2026-07-17): `magicLink({ sendMagicLink })`, `emailOTP({ sendVerificationOTP })` with a
`disableSignUp` option, `passkey` plugin, and per-plugin built-in `rateLimit`
windows. Output: a decision note in this file's Execution log + a
`docs/payload-v4-feedback.md` entry describing how auth strategies compose under v4.

**Gate (proves the invariant, not just a login):** on a fresh db, under the chosen
shape: (a) passwordless registration creates a Payload `users` doc and the FIRST such
user has `role: admin`, the second `role: reader` (assignRoleOnCreate fired); (b) an
authenticated Payload REST call using the Better Auth session resolves `req.user` with
`role` (probe: GET /api/users/me equivalent returns the role); (c) decision note
written.

### 2. Dev services + mailer module

Create `docker-compose.dev.yml` (this repo has no compose file today; the bare
`spike-mongo` docker run was spike-era): `mongo:7` on 27019 (volume-backed, keeps
`MONGODB_URL` unchanged) + `axllent/mailpit` (SMTP 1025, UI/API 8025). README note for
`docker compose -f docker-compose.dev.yml up -d`. Then `src/lib/mailer.ts`: nodemailer
over `SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS/MAIL_FROM` (provider-agnostic per spec
constraint).

**Gate:** compose up from scratch; a script sends through Mailpit and the message is
retrievable via Mailpit's REST API (`GET /api/v1/messages`) — the same API the
access-matrix rewrite (Step 5) will use.

### 3. Magic link + email OTP

`magicLink({ sendMagicLink })` and `emailOTP({ sendVerificationOTP })` dispatching
through the mailer. Registration honors `REGISTRATION_OPEN` (`disableSignUp` wiring +
clear refusal copy, no em-dashes). Rate limits per spec (5 signups/hour/IP, 5
OTP/15min/account): use the plugins' built-in rateLimit windows where they fit; verify
Better Auth's rate-limit storage options against docs at implementation (context7) —
if plugin storage is memory-only, back the counters with our own Mongo TTL collection
(spec constraint requires restart-surviving counters, never in-memory). Login and
registration UI routes in TanStack Start; no password field in any app route.

**Gates (three, separately diagnosable):**
- (a) methods: fresh browser profile registers and logs in via magic link AND via OTP
  against Mailpit; a CONSUMED magic link rejected on second use; a consumed or expired
  OTP rejected (replay safety).
- (b) flag: `REGISTRATION_OPEN=false` refuses signup with the refusal copy while an
  existing user still logs in; `=true` restores signup.
- (c) rate limits: scripted test trips the signup/IP and OTP/account limits and
  verifies the counters survive a dev-server restart.

### 4. Passkey + first-login prompt

`passkey` plugin. After first login: enrollment offered as the recommended step;
declining shows the dismissable banner (persists across sessions until enrolled or
permanently dismissed; state on the user record). Account settings list enrolled
passkeys and allow removal (the inverse transition: after removing the only passkey,
email login still works and passkey login cleanly fails). WebAuthn RP origin =
localhost for this phase (spec AC 7 note).

**Gate:** Safari (iCloud Keychain): prompt on fresh account → dismiss → banner survives
reload → permanent dismiss removes it → enroll on a second account → passkey-only login
with no email round-trip → remove the passkey → passkey login fails, OTP login works.

### 5. Session bridge hardening + gates in CI

Whatever Step 1 chose: Payload Local/REST calls carry the authenticated user (`req` +
`overrideAccess: false`), reader role still denied `/admin`. Two mechanical
deliverables this step owns explicitly:
- **Rewrite `scripts/access-matrix.mjs`**: admin/test-reader bootstrap keeps the
  retained password path (local-strategy stance above); ADD a passwordless section —
  register a fresh user via email OTP by pulling the code from Mailpit's REST API,
  assert the new user's `role: reader`, then run the tenancy assertions under the
  Better Auth session (cookie/JWT as the shape dictates).
- **CI**: add a `mailpit` service (`axllent/mailpit`) + SMTP env vars to
  `.github/workflows/ci.yml` so the matrix's passwordless section runs in CI.

**Gate:** `scripts/access-matrix.mjs` green locally AND in CI (green run on the
branch), including the new passwordless section; reader denied `/admin` re-verified in
the browser.

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 6 | Step 3 gates (a)+(b) (+ Step 5 CI run) |
| 7 | Step 4 gate |
| 8 | Step 3 gates (b)+(c) |

## Risks

| Risk | Fallback |
| --- | --- |
| Better Auth cannot compose with the v4 internal build | Spec-named fallback: magic link/OTP built directly on Payload auth strategies (custom endpoints + the retained local strategy for admin); probe result documented for the Payload team either way |
| Session bridge breaks the role-based access model | Concrete recovery, not just detection: drop the bridge and adopt the Payload-native fallback above (same UI, different credential backend); Step 5's matrix failure is the tripwire |
| Better Auth rate-limit storage is memory-only | Own Mongo TTL counter collection (designed in Step 3, load-bearing for AC 8) |
| Passkey UX untestable headless | Manual Safari check is the gate half; scripted coverage for prompt/banner state only |

## Out of scope (explicit)

- Passkey recovery beyond removal + email fallback (lost-device story is the spec's
  operator-mediated account recovery constraint; nothing extra in v1).

## Verification

Fresh db + compose services: passwordless-register first user → admin; second → reader.
Full journey on a fresh browser profile: magic link register/login, OTP login, replay
rejected, passkey enroll → passkey-only login → passkey removal. `REGISTRATION_OPEN`
both ways. Access matrix (password bootstrap + passwordless section) green locally and
in CI. Grep + UI check: no password field in any app-front-end route; admin panel
password login still works for the operator.

## Execution log

### 2026-07-17 — Step 5: session bridge + gates in CI — GATE PASSED

- `scripts/access-matrix.mjs` extended with the passwordless section: OTP pulled from Mailpit's API, sign-in yields a Better Auth session cookie, and under that cookie: role=reader resolves through Payload, zero cross-tenant reads, cross-tenant PATCH 403, feed create 403, self role escalation ignored. 31/31 locally (fresh-db self-bootstrap).
- Browser: a Better Auth session reader hitting /admin lands on /admin/unauthorized.
- CI: mailpit service + SMTP/BETTER_AUTH env added; run 29598152784 GREEN including the passwordless matrix section and the prod build step.
- Phase remaining: AC 7's manual Safari/iCloud Keychain half (Nick's hardware) — everything scripted is done.

### 2026-07-17 — Step 4: passkey + prompt — SCRIPTED GATE PASSED (Safari half pending Nick)

- `@better-auth/passkey` (server) + `passkeyClient` (client); session-aware home page with the enrollment prompt (recommended step after first login), "Not now" → persisted `passkeyPromptDeferred` banner mode, "Do not ask again" → persisted `passkeyPromptDismissed`; settings list + removal; passkey sign-in button on /login.
- `scripts/gate-d-passkey.mjs` 10/10 with Chromium's virtual WebAuthn authenticator (CDP, ctap2/internal): prompt on fresh account → Not-now banner survives reload → enroll from banner → sign-out → passkey-only sign-in with ZERO new emails → removal → passkey login cleanly fails while OTP works → permanent dismiss survives reload.
- OUTSTANDING (human hardware): AC 7's Safari/iCloud Keychain verification on Nick's devices.

### 2026-07-17 — Step 3: magic link + OTP + flag + rate limits — ALL THREE GATES PASSED

- `/login` route (TanStack): email → send-link or send-code → OTP entry; refusal/429 copy; no password field anywhere in app routes. `/auth-meta` public flag endpoint + closed-registration banner on the login page.
- Rate limits: Better Auth `rateLimit` storage 'database' (Mongo, restart-surviving; doc-verified via context7) with IP rules (magic-link 5/hr = the spec's signups/IP clause; OTP-send path 15/15min so the per-ACCOUNT limit binds first); per-account OTP limit (5/15min) via own Mongo TTL collection `authOtpCounters`, enforced in sendVerificationOTP.
- Gate (a) `scripts/gate-a-methods.mjs` 7/7: OTP and magic-link browser flows green (role=reader sessions), consumed OTP rejected (400), consumed magic link does not authenticate a second browser, zero password fields.
- Gate (b) `scripts/gate-b-flag.mjs`: closed → auth-meta false + banner, new address gets NO mail and cannot sign in (silent anti-enumeration; the "clear message" is the static banner), registered account still receives code + signs in; open → new address registers and signs in.
- Gate (c) `scripts/gate-c-limits.mjs`: 6 OTP requests deliver exactly 5 emails (send endpoint stays 200 by design, anti-enumeration; enforcement is at the mail layer), magic-link IP limit 429 at the 6th send; both survive a dev-server restart (5→5 mail, 429 persists).
- Finding worth noting: Better Auth swallows sendVerificationOTP errors (always 200) — assertions must target delivered mail, not HTTP status.

### 2026-07-17 — Step 2: dev services + mailer — GATE PASSED

- `docker-compose.dev.yml`: mongo:7 on 27019 (volume `riverbed-mongo`) + axllent/mailpit (1025 SMTP / 8025 UI+API); replaces the spike-era bare container (CLAUDE.md updated). `src/lib/mailer.ts`: nodemailer over SMTP env; `authEmail.ts` now dispatches magic-link/OTP mail through it (probe-era file capture removed).
- Evidence: compose up from scratch; probe-auth rerun through the REAL mail path green 11/11 on the fresh compose db (first passwordless user admin / second reader); Mailpit REST API returns the sent messages (`GET /api/v1/messages` → total 2, subject "Your Riverbed sign-in code: …") — same API the Step 5 matrix uses.

### 2026-07-17 — Step 1: integration probe — GATE PASSED / DECISION MADE

**Decision: Better Auth beside Payload.** better-auth@1.6.23 with `mongodbAdapter`
(own collections in the same Mongo db), mounted at `/auth/*` via a TanStack server
route (Payload owns the `/api/*` catch-all); a custom Payload auth strategy on `users`
resolves the Better Auth session (`auth.api.getSession({ headers })`) to the Payload
users doc by email. Registration fans in via `databaseHooks.user.create.after` →
`payload.create` (system context) with a random never-disclosed password satisfying the
retained local strategy. The community `payload-auth` adapter was not pursued: it
targets Payload 3 + Next, and the beside shape passed every invariant gate on the
first full run.

Gate evidence (fresh db, `scripts/probe-auth.mjs`, 11/11):
- OTP send → capture → sign-in 200 for two fresh users; session cookies set
- FIRST passwordless user: `GET /api/users/me` with the Better Auth cookie → `role: admin`
- SECOND: `role: reader` — `assignRoleOnCreate` fired through the fan-in path
- `req.user` resolves through Payload REST with role populated (identity invariant holds)

v4 feedback note: custom auth strategies on an auth collection compose cleanly with the
TanStack adapter (strategy + retained local strategy coexist); logged as feedback item 9.

## Review log

- 2026-07-17 — changes requested — 5 blocking / 6 advisory (independent review: missing
  req.user/role invariant, nonexistent dev-docker target, access-matrix.mjs
  password-login lock-in vs AC 6, no Mailpit/SMTP in CI, Phase 1 password-account fate +
  assignRoleOnCreate hook-trigger risk unaddressed)
- 2026-07-17 — revised: identity invariant + local-strategy stance added as binding
  preamble (settles findings 1+5: users doc stays the identity record, hook-firing
  create path required, admin panel keeps password login); compose file named as Step 2
  deliverable; Step 5 explicitly owns the matrix rewrite (Mailpit API OTP pull) + CI
  mailpit service; probe gate now proves role assignment through the passwordless path;
  advisories folded (concrete bridge-failure recovery, passkey removal + inverse
  transition, replay-safety gates, Step 3 split into three gates, plugin APIs cited to
  context7 docs, rate-limit storage verify-then-fallback)
- 2026-07-17 — re-review — approved — 0 blocking (independent fresh-context subagent
  verified each of the 5 original blocking findings resolved against current file text
  and live code: identity invariant is a binding preamble with a gate proving role
  assignment through the passwordless path; docker-compose.dev.yml named as a concrete,
  creatable Step 2 deliverable; local-strategy stance is textually grounded in AC 6's
  actual "app front-end" wording and Step 5 explicitly owns the access-matrix.mjs
  rewrite + CI mailpit/SMTP service with role re-verified through the real OTP flow. No
  new blocking issues found.)
- 2026-07-17 — code review — changes requested: 2 blocking (orphaned identity on mid-signup failure; email join key user-mutable = squatting + broken operator recovery) + 7 advisory — all fixed same day (strategy self-heal + race-safe fan-in, email field admin-only + matrix assertion, closed-mode magic-link mail leak found and suppressed) — re-review APPROVED, 0 blocking. Runbook debts for Phase 6 AC 30: operator email change and account deletion must touch BOTH stores (Payload doc self-heals back otherwise).
