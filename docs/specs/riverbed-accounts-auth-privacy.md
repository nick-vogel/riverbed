---
title: Accounts, auth and privacy (Epic RVBD-5)
status: approved
created: 2026-08-21
updated: 2026-08-21
---

# Accounts, auth and privacy

Jira: Epic [RVBD-5](https://nlvogel.atlassian.net/browse/RVBD-5), covering child issues RVBD-52
(account routes, deletion, preferences UI), RVBD-53 (feed privacy, decided), RVBD-55 (token
prefix, decided), and RVBD-56 (silent revoke failure). One spec for the whole epic; the phase
Tasks are created by create-plan. The `jira` frontmatter key is deliberately absent for now: the
Atlassian connection dropped mid-session, and create-plan fills it in when it creates the phase
Tasks.

## Problem / Goal

Riverbed's auth backend is substantially built (Better Auth with magic link, OTP and passkey; a
Payload `users` collection as the identity record; `/login` and `/account` routes already on
`main`), but three account-lifecycle gaps remain user-visible: there is no way to delete an
account at all, the account page has no controls for the four persisted reading preferences, and
a failed API-token revoke fails silently so the user cannot tell a live token from a dead one.
Alongside those, two settled decisions need to land as a durable record and a one-line change:
feed privacy rests on access control rather than encryption at rest (RVBD-53), and newly issued
API tokens gain an `rvbd_` prefix for identifiability (RVBD-55). The goal is an account lifecycle
that keeps the site's own promise ("your reading stays yours") from sign-in through deletion,
with every safeguard documented rather than implied.

**Correction of record (2026-08-19, kept because it re-scopes the epic):** the epic brief
described `/login` and `/account` as missing. They exist on `main` with magic link, OTP, passkey
sign-in, a registration-closed notice, passkey management, OPML export and sign-out. The real
remaining RVBD-52 gap is account deletion and account-page preference controls; the login and
account stories below are therefore "verify and keep", not "build".

## User stories

Roles: **reader** (any signed-in account holder, including Nick when he is reading), **visitor**
(someone not signed in, known or unknown email), **operator** (Nick administering the deployed
instance), **bridge client user** (a reader operating the Obsidian companion plugin or another
outbox consumer with an API token).

### Sign-in and registration (RVBD-52)

1. As a visitor, I want a single `/login` route where I enter my email and then choose magic
   link, email OTP, or passkey, so that I can reach my reader without a password and without
   hunting across separate login and signup screens. → AC 19
2. As a reader who has registered a passkey, I want to sign in with that passkey directly from
   `/login`, so that returning to Riverbed on my own device takes one gesture instead of a round
   trip through my inbox. → AC 19
3. As a visitor whose email is not yet registered, when registration is open, I want completing
   the `/login` email flow to create my account, so that joining Riverbed is the same motion as
   signing in and no separate signup form exists. → AC 19, 21
4. As a visitor whose email is not yet registered, when registration is closed, I want the login
   flow to behave identically to the registered-email case (no send, no distinguishing error), so
   that the closed instance does not leak which email addresses have accounts. → AC 21
5. As an operator, I want the `REGISTRATION_OPEN` gate reflected in the `/login` UI (via the
   existing `auth-meta` `registrationOpen` flag), so that a closed instance sets honest
   expectations for visitors instead of silently swallowing their sign-up attempt. → AC 19, 21
6. As a visitor who navigates to a signed-in-only page (the reader, the account page), I want to
   be sent to `/login` and returned to where I was headed after signing in, so that a cold link
   into the app never dead-ends on a blank or broken page. → AC 20
7. As a reader, I want a visible sign-out action, so that I can end my session on a shared or
   borrowed machine. → AC 19 (sign-out exists on the account panel today; AC 19's named gates
   keeps the panel intact)

### Account page and preferences (RVBD-52)

8. As a reader, I want a dedicated account route (one place, separate from the in-reader
   tokens/template panel) that shows who I am signed in as and holds my preferences and account
   actions, so that account-level concerns have a stable home as the product grows. → AC 17, 18
9. As a reader, I want to edit my reading preferences (layout, density, theme, default mode)
   from the account page and have them persist to my user record, so that my reader looks the
   same on every device without touching the Payload admin panel. → AC 17
10. As a reader, I want the account page to show my email as read-only, so that I understand my
    sign-in identity cannot be self-changed (protection against self-lockout and address
    squatting, as already enforced in the Users collection). → AC 18
11. As a reader, I want my passkey enrollment manageable from the account page (add a passkey,
    see that one exists), so that upgrading from email-based sign-in is something I choose in
    settings rather than only via a prompt. → AC 19 (exists today; AC 19's named gates prove it
    stays)

### Account deletion (RVBD-52)

12. As a reader, I want to permanently delete my account from the account page, with the
    deletion cascading to my subscriptions, API tokens, saves, read state, and my Better Auth
    identity, so that when I leave, nothing about my reading lingers on the server, matching the
    site's own promise that my reading stays mine. → AC 11, 12, 13, 23
13. As a reader, I want deletion to require an explicit confirmation step that makes the
    irreversibility clear, so that a stray click cannot destroy my account and its history.
    → AC 14
14. As a reader who has just deleted my account, I want my session ended and my email treated as
    unregistered afterward (subject to the registration gate), so that deletion is observably
    complete and re-registering later starts genuinely fresh. → AC 15
15. As an operator, I want deletion to remove every owned record rather than orphaning rows
    keyed to a dead user ID, so that the database never accumulates unreachable data that access
    control no longer meaningfully protects. → AC 12, 13

### Feed privacy, decided posture (RVBD-53)

16. As a reader, I want my subscription list and reading activity readable only by me, invisible
    to other users and to the admin's own app-level queries (the existing `ownerOnly` guarantee),
    so that which feeds I read stays private without depending on encryption. → AC 9
17. As an operator, I want the decided privacy posture (no encryption at rest on `main-box`;
    access control is the safeguard; revisit if the app moves hosts or gains more than one real
    user) recorded in the spec with its rationale, so that a future contributor or a future me
    can re-evaluate the decision from its stated conditions instead of rediscovering it. → AC 9
18. As an operator, I want the public privacy copy to remain accurate against this posture (it
    claims no data selling and no ad trackers, and it never claims encryption), so that the site
    never promises a safeguard the deployment does not have. → AC 10

### Token prefix (RVBD-55)

19. As a bridge client user, I want newly issued API tokens to begin with `rvbd_`, so that a
    token leaked into a repo, log, or paste is immediately identifiable as a Riverbed credential
    and catchable by secret scanners. → AC 1, 2
20. As a bridge client user holding an older, un-prefixed token, I want that token to keep
    verifying exactly as before (hash-of-whole-string lookup, no format validation), so that
    adopting the prefix breaks nothing I already have installed. → AC 3, 4

### Revoke failure feedback (RVBD-56)

21. As a reader revoking an API token from the settings panel, I want a failed revoke to surface
    a visible error in the same way token-creation failures already do (the `tokenCreate.ts`
    discriminated-result pattern and existing toast mechanism), so that I never walk away
    believing a still-live token is dead. → AC 5, 6
22. As a reader, I want a successful revoke to be reflected in the token list I am looking at,
    so that success and failure are visibly distinct outcomes rather than the identical silence
    they are today. → AC 6, 7

### Admin boundary (cross-cutting)

23. As an operator, I want to retain admin visibility of user account docs (the deliberate
    `adminOrSelf` exception) while still having no app-level view into any user's subscriptions
    or reading, so that I can support accounts without being able to observe what anyone reads.
    → AC 9 (the decision record documents the boundary; the `ownerOnly` mechanism enforcing it
    is pre-existing and regression-covered by the existing access-matrix script)

ACs 8, 16 and 22 are infrastructure criteria (suite health, generated types, PR discipline) with
no single motivating story; marked as such per the pipeline convention.

## In scope

- The `rvbd_` prefix on newly issued API tokens (RVBD-55), with no verification-side change.
- User-visible failure handling for token revoke (RVBD-56), via a flow module mirroring the
  existing `tokenCreate.ts` / `tokenCreateFlow.ts` pattern.
- Account deletion end to end (RVBD-52): Better Auth `deleteUser` with email verification, the
  Payload cascade across all nine owner-scoped collections, Better Auth identity removal, the
  email-keyed Waitlist row (Nick 2026-08-21, see D1), and the account-page UI for it.
- Preference controls (layout, density, theme, default mode) on the account panel (RVBD-52).
- The Users collection `delete` access change from `isAdmin` to `adminOrSelf` that makes
  self-deletion legal under access control.
- The RVBD-53 decision record (this spec's "Privacy decision record" section). No
  `docs/monetization.md` entry: decided by Nick 2026-08-21, see B5.
- Gate coverage for all of the above: extensions to `scripts/gate-tokens.mjs` and
  `scripts/gate-token-ux.mjs`; three new gates, `scripts/gate-account-delete.mjs`,
  `scripts/gate-account-prefs.mjs`, and `scripts/gate-registration-closed.mjs`; three new unit
  test files, `src/lib/outboxAuth.test.ts`, `src/lib/tokenRevokeFlow.test.ts`, and
  `src/lib/accountDelete.test.ts`. One pre-existing assertion in `gate-token-ux.mjs` (the raw
  token reveal regex) is updated for the prefix (AC6); existing `gate-d-passkey.mjs` and
  `probe-auth.mjs` are run, never modified.

## Out of scope

- Encryption at rest, database-level or field-level. Decided against for now (RVBD-53); the
  decision and its revisit triggers are recorded below. Deferred to: a future host move or a
  second real user, whichever comes first.
- Any change to public privacy or marketing copy. Verified unnecessary: the live copy makes no
  encryption claim. Deferred to: nowhere; there is nothing to do.
- Retrofitting the `rvbd_` prefix onto already-issued tokens. Impossible by design (only the
  hash is stored). Deferred to: never; old tokens verify unchanged for their lifetime.
- Token-format validation keyed on the prefix. Explicitly forbidden (AC 3, FR S4). Deferred to:
  never.
- A redesign of the existing `/login` or `/account` UI. They exist and work; phase 3 touches
  them only where the gates reveal gaps. Deferred to: a future design pass if one is ever
  scheduled.
- Profile fields beyond email display (display name editing, avatars). Deferred to: a future
  RVBD issue when profiles matter.
- Soft delete, deletion grace periods, or data export before deletion. Nick chose hard delete,
  cascade everything. Deferred to: a future issue if a real user ever asks; OPML export already
  exists on the account panel for the subscriptions themselves.
- Routing deletion through the Payload jobs queue. Declined on scale grounds (FR, Performance).

## Acceptance criteria

Phasing: three phases. Phase 1 ships RVBD-55 + RVBD-56 (one code area: tokens) with the RVBD-53
decision documentation riding along (no doc-only PR rule). Phase 2 ships account deletion.
Phase 3 ships account-page preferences and closes out the verify-existing stories.

Dry-run convention: every command-shaped criterion below was executed against the repo when
written; each records its own dated output (2026-08-19 for the original round, 2026-08-21 for
checks rewritten in review round 1; branch `RVBD-5-accounts-auth-privacy`, even with `main`
throughout) and that output is the baseline. Criteria that cannot run until the work exists say so and name what makes them
runnable. Gate scripts run with the worktree env from CLAUDE.md:
`MONGODB_URL=mongodb://127.0.0.1:27019/riverbed ALLOW_LOOPBACK_FETCH=1 CRON_SECRET=<any>
PORT=3000`, Docker compose up for Mongo :27019 and Mailpit :1025/:8025.

### Phase 1 — Tokens (RVBD-55, RVBD-56) and the privacy decision record (RVBD-53)

**AC1.** Newly issued API tokens carry the `rvbd_` prefix in the generation line.

```check
grep -n "rvbd_" src/app/app-tokens.ts    # exit 0, matches the generation line
```

Dry-run 2026-08-19: `grep -rn "rvbd_" src/` returned zero matches (exit 1); the current
generation line is `src/app/app-tokens.ts:45: const rawToken = randomBytes(32).toString('hex')`.
Passes when the check above matches the template literal prefixing that same line and AC2 passes.

**AC2.** A token created through the UI flow starts with `rvbd_` and still authenticates the
outbox end to end.

```check
node scripts/gate-tokens.mjs    # exit 0, including a new assertion: raw token matches /^rvbd_[0-9a-f]{64}$/
```

Cannot run yet: needs the prefix change plus a running dev server. Becomes runnable when phase 1
lands. The gate's existing create-authenticate-revoke-401 sequence (lines 141-145 today,
verified by grep 2026-08-19) must stay green in the same run.

**AC3.** No token-format validation is introduced: `outboxAuth.ts` never mentions the prefix,
and the header-scheme check it does have is still present (positive control, so an emptied file
cannot false-pass).

```check
! grep -q "rvbd_" src/lib/outboxAuth.ts && grep -q "startsWith('Token ')" src/lib/outboxAuth.ts    # exit 0
```

Dry-run 2026-08-21: exit 0 today (`grep -c "rvbd_"` prints 0; the header check matches line 15
only, correcting the round-0 record which wrongly claimed a second match on line 16). The
criterion is that this stays exit 0 after B1 lands.

**AC4.** Pre-prefix tokens keep verifying. This criterion owns its own test file,
`src/lib/outboxAuth.test.ts` (not AC5's file): it stubs the payload handle, builds an
un-prefixed 64-hex raw token, stores `sha256(raw)` as `tokenHash`, and asserts
`verifyOutboxToken` accepts it; a sibling case asserts a `rvbd_`-prefixed token verifies by the
same whole-string hash.

```check
pnpm vitest run src/lib/outboxAuth.test.ts    # exit 0
```

Cannot run yet: the file does not exist. Dry-run 2026-08-21 of the command: exit 1, vitest
reporting its include pattern (`src/**/*.test.ts`, ...) with no matching file. Becomes runnable
when phase 1 adds the file. The lookup shape it pins (`tokenHash` equals + `revokedAt exists:
false`) was confirmed present at `src/lib/outboxAuth.ts:24` on 2026-08-19.

**AC5.** A failed revoke is user-visible: `revokeToken` no longer ignores the response. The flow
module's tests live in `src/lib/tokenRevokeFlow.test.ts` (AC5's own file, distinct from AC4's)
and cover the discriminated result `{ ok: true } | { ok: false, error }`, the single uniform
`REVOKE_TOKEN_ERROR` string, and all three failure shapes: non-2xx status, thrown fetch, and
malformed body.

```check
pnpm vitest run src/lib/tokenRevokeFlow.test.ts    # exit 0
```

Cannot run yet: the file does not exist. Dry-run 2026-08-21 of the command: exit 1, vitest
reporting its include pattern with no matching file. The current defect it fixes, recorded
2026-08-19: `revokeToken` (reader.tsx, symbol `revokeToken`) is a bare `await fetch(...PATCH...)`
with no status check, then unconditional `loadTokens()`. Passes when (a) the file-scoped run
above exits 0 and (b) `revokeToken` renders the error through the panel's existing
`setTokenError` surface instead of silence (proven in-browser by AC6).

**AC6.** Revoke failure feedback is proven in the browser, not just in units. Phase 1 also
updates this gate's PRE-EXISTING raw-token reveal assertion (the assert whose message is "the
raw token is revealed", currently `/^[0-9a-f]{64}$/`) to expect `/^rvbd_[0-9a-f]{64}$/`,
because B1's prefix would otherwise fail it forever the moment phase 1 ships; this is the
`gate-token-ux.mjs` counterpart of the protection AC2 gives `gate-tokens.mjs` by name.

```check
node scripts/gate-token-ux.mjs    # exit 0, including: (a) a new assertion that forces a failing
                                  # PATCH on /api/api-tokens/:id, sees the error text appear, and
                                  # the token row does NOT silently vanish; (b) the pre-existing
                                  # reveal assertion updated to /^rvbd_[0-9a-f]{64}$/
```

Cannot run yet: needs the fix and the assertion update. Becomes runnable when phase 1 lands,
same env as AC2. The colliding assertion was verified 2026-08-21: `grep -n "0-9a-f"
scripts/gate-token-ux.mjs` returns exactly the reveal assert with the un-prefixed regex.

**AC7.** Revoke success still refreshes only the token list (regression guard on the documented
capture-template data-loss fix inside `revokeToken`). The check strips comment lines first,
because the function's own comment names `loadSettings` while the code must not, and it carries
a positive control (`loadTokens()` present) so a broken awk range cannot false-pass on empty
output.

```check
B=$(awk '/const revokeToken = async/,/^  }$/' src/app/_frontend/reader.tsx | grep -v '^[[:space:]]*//') && echo "$B" | grep -q "loadTokens()" && ! echo "$B" | grep -q "loadSettings"    # exit 0
```

Dry-run 2026-08-21: exit 0 (the round-0 form without the comment filter printed 1, not 0, and
was unsatisfiable; corrected). Passes if this stays exit 0 after the AC5 fix.

**AC8.** The unit suite stays green and grows by exactly the files this spec names: the check
asserts the two phase-1 files exist by name, so growth cannot be satisfied by an unrelated new
test file anywhere else.

```check
test -f src/lib/outboxAuth.test.ts && test -f src/lib/tokenRevokeFlow.test.ts && pnpm test    # exit 0, test count strictly greater than 1090
```

Dry-run 2026-08-19 (suite baseline): 69 files, 1090 tests, all passed, 7.86s. Dry-run
2026-08-21 of the full check: exit 1 at the first `test -f` (neither file exists yet), which is
the honest current state; the check becomes green when phase 1 adds both files and the suite
passes above the baseline count.

**AC9 (RVBD-53).** The spec file records the decision: no encryption at rest on `main-box` (root
fs is ext4 on vda2, no LUKS, verified via SSH 2026-08-19), access control (`ownerOnly`,
`src/access/roles.ts`, symbol `ownerOnly`) is the safeguard, revisit triggers are a host move or
a second real user.

The check is scoped to the decision-record section itself (a whole-file grep passed even with
the section deleted, since "encryption" appears elsewhere in this spec) and asserts the three
load-bearing facts inside it: the decision, the safeguard mechanism, and the revisit triggers.

```check
S=$(awk '/^## Privacy decision record/,/^## Client/' docs/specs/riverbed-accounts-auth-privacy.md) && echo "$S" | grep -q "no encryption at rest" && echo "$S" | grep -q "ownerOnly" && echo "$S" | grep -q "Revisit triggers"    # exit 0
```

Dry-run 2026-08-21: exit 0 against this file as written; deleting the section makes the awk
extraction empty and the check exit non-zero.

**AC10 (RVBD-53).** No public copy change is needed or shipped. The oracle is the hermetic
in-repo source of the marketing copy, `scripts/seed-marketing-copy.mjs` (the round-0 live-curl
check false-passed whenever the network was down, since a dead host also yields zero matches).

```check
! grep -qi "encrypt" scripts/seed-marketing-copy.mjs    # exit 0
```

Dry-run 2026-08-21: exit 0 (zero matches in the seed copy). The live page was additionally
spot-checked 2026-08-19 with zero "encrypt" matches, recorded as context, not as the oracle.
Passes when the check stays exit 0 at epic close and the epic's diff contains no privacy or
marketing copy edits made for this reason.

### Phase 2 — Account deletion (RVBD-52)

**AC11.** Split into AC11a and AC11b by Nick's decision (2026-08-21), resolving a confirmed
three-round stall per PIPELINE.md's re-review-loop rule: rounds 1 and 2 each fixed AC11's check
and each fix carried the next defect, because the criterion stated one blanket rule ("every
call: `overrideAccess: false` + acting user") over a cascade that necessarily contains two
DIFFERENT kinds of Payload call. No implementation could satisfy the blanket rule and be
correct: at the moment Better Auth's `beforeDelete` fires there is no session user, `Users`
read access is `adminOrSelf`, and `adminOrSelf` returns false with no user, so a bootstrap
lookup obeying the blanket rule throws Forbidden and deletes nothing. The split follows the
repo's own documented precedent for exactly this situation, `src/lib/outboxAuth.ts`: "No
session exists yet at this point in the request, so this lookup runs with overrideAccess: true
— there is nothing to scope it to." To make the two kinds checkable, FR B4 mandates the module
structure: `src/lib/accountDelete.ts` exports exactly three top-level functions,
`resolvePayloadUserForDeletion` (the one bootstrap lookup), `cascadeDelete` (every Payload call
after resolution), and `sweepAuthArtifacts` (the D1 Mongo-layer sweep, which is deliberately
NOT a Payload surface), each declared in the exact form B4 states; the checks are scoped by
those names and that form, so they reflect and reinforce the structure. The three-export claim
is itself asserted, so a fourth export cannot live outside every scoped check (round 5,
finding 3). The check counts every top-level `export` token of ANY form and pins the three
names, rather than trying to positively enumerate declaration syntaxes (round 6 showed the
enumeration form missed `export function` and `export { name }`):

```check
test "$(grep -c '^export' src/lib/accountDelete.ts)" -eq 3 && grep -q '^export const resolvePayloadUserForDeletion' src/lib/accountDelete.ts && grep -q '^export const cascadeDelete' src/lib/accountDelete.ts && grep -q '^export const sweepAuthArtifacts' src/lib/accountDelete.ts    # exit 0
```

(Mutation-tested 2026-08-21 against synthetic modules: the compliant three-export file PASSES;
a rogue fourth export FAILS in all four tried forms, `export async function`,
`export function`, `export { name }` after a local const, and `export * from`. Cannot run
against the real module yet: the file does not exist.)

**Division of proof (Nick's decision, 2026-08-21, resolving the SECOND stall in this family):**
after five review rounds, every mock-based check in this family had repeated one defect class:
naming the target surface without asserting the actual constraint on it. The proof of the
family's SECURITY property (deletion removes exactly the deleting user's data and nobody
else's) therefore no longer rests on unit-level mocks at all: it rests on AC11c's two-user
assertion against REAL database state in `scripts/gate-account-delete.mjs`, where there is no
mock to be vacuous against. AC11a and AC11b remain as fast-feedback REGRESSION GUARDS on the
module's structure (which functions exist, what they are called with, and where each
`overrideAccess: true` exemption lives; three in the module since the 2026-08-21 phase-2
amendment, the bootstrap's plus the cascade's two, see B4); they are deliberately NOT the proof, and a future review round should not treat a gap
in them as a gap in the property's proof, only in the guardrail.

**AC11a (structure guard; the property's proof is AC11c).** The ONE bootstrap lookup
(resolving the Payload `users` doc by the Better Auth
session's lowercased email, inside `resolvePayloadUserForDeletion`) runs with
`overrideAccess: true` BY DESIGN; it is one of exactly THREE `overrideAccess: true`
occurrences in the module's CODE (amended 2026-08-21 during phase 2: the other two are
`cascadeDelete`'s documented `dots-seen` and `refresh-outcomes` exceptions, pinned by AC11b;
comment lines are stripped before counting, so the module may and should document each
exemption in a comment exactly the way `outboxAuth.ts` does); and the bootstrap's body contains
nothing destructive alongside it.

```check
B=$(awk '/^export const resolvePayloadUserForDeletion/,/^}/' src/lib/accountDelete.ts | grep -v '^[[:space:]]*//') && echo "$B" | grep -q "overrideAccess: true" && ! echo "$B" | grep -qE '\.delete\(|\.update\(|\.create\(' && test "$(grep -v '^[[:space:]]*//' src/lib/accountDelete.ts | grep -c "overrideAccess: true")" -eq 3    # exit 0
```

Behavioral half, in `src/lib/accountDelete.test.ts`: a fake payload handle records EVERY method
call (find, delete, update, create, all of them); the test asserts the bootstrap run's trace is
exactly one `find`, against `users`, with `overrideAccess === true` and a where clause on the
lowercased fixture email, and ZERO calls of any other kind, so a destructive call hiding inside
the bootstrap function fails even if a grep misses its spelling.

```check
pnpm vitest run src/lib/accountDelete.test.ts    # exit 0 (shared with AC11b; the file carries both criteria's named cases)
```

**AC11b (structure guard; the property's proof is AC11c).** Every Payload call in
`cascadeDelete` (the nine owner-scoped deletes plus the
`users` doc delete; the Waitlist row is NOT here, it rides `sweepAuthArtifacts`, D1's
Mongo-layer afterDelete sweep, because its admin-only access makes a reader-scoped Payload
delete throw Forbidden, the exact defect class round 3 caught) threads the resolved acting user
and writes `overrideAccess` explicitly, whichever value it takes. Eight of the ten runtime
deletes (the seven owner-deletable slugs plus the `users` doc) set `overrideAccess: false`; the
two `dots-seen` and `refresh-outcomes` call sites carry the scoped, documented
`overrideAccess: true` exception (amended 2026-08-21, see B4's correction of record: both
collections declare `delete: () => false` for everyone, so `false` there throws Forbidden and
aborts every deletion). The static tripwire is scoped to the `cascadeDelete` block by name and
counts CODE lines only (comment lines stripped), so the bootstrap's `overrideAccess: true`
cannot count toward it, and ordinary comments cannot unbalance it. The invariant is
`C - T == O` with `T` pinned to exactly 2 (C counts delete call SITES: four sites for ten
runtime deletes — the seven-slug loop, `dots-seen`, `refresh-outcomes`, `users`): any call
omitting the option (Payload defaults it to `true` when absent, verified in
`node_modules/payload/dist/collections/operations/local/delete.js`) lowers `O` without
lowering `C`, exception sites included, and a non-exception site flipped to `true` raises `T`.
A second block pins each of the two `true`s to its own named call site (comment lines are
stripped BEFORE the window is cut, so a justification comment mentioning the option cannot
satisfy the grep; the call objects write `collection` first and `overrideAccess` last, which is
what closes each awk window correctly): a `true` that migrated to any other call site leaves
one of these windows without one while part 1's `T` still reads 2, so this block catches it.

```check
K=$(awk '/^export const cascadeDelete/,/^}/' src/lib/accountDelete.ts | grep -v '^[[:space:]]*//'); C=$(echo "$K" | grep -c "collection:"); T=$(echo "$K" | grep -c "overrideAccess: true"); O=$(echo "$K" | grep -c "overrideAccess: false"); test "$C" -gt 0 && test "$T" -eq 2 && test "$O" -gt 0 && test "$((C - T))" -eq "$O"    # exit 0
S=$(grep -v '^[[:space:]]*//' src/lib/accountDelete.ts) && echo "$S" | awk "/collection: 'dots-seen'/,/\}\)/" | grep -q "overrideAccess: true" && echo "$S" | awk "/collection: 'refresh-outcomes'/,/\}\)/" | grep -q "overrideAccess: true"    # exit 0
```

Behavioral half, in the same `src/lib/accountDelete.test.ts`: the fake handle records every
`delete` call from a `cascadeDelete` run for a fixture acting user; the test asserts every one
of the nine owned slugs plus `users` received a delete; `overrideAccess` is asserted on ALL
TEN by strict equality with a per-collection expected value: `dots-seen` and
`refresh-outcomes` must be `true`, the other eight must be `false` (an omitted option records
`undefined`, which is neither, so it fails on the two exception calls exactly as loudly as on
the other eight); the exception set itself is asserted so it cannot quietly grow: exactly two
recorded calls have `overrideAccess === true`, and their slugs are exactly `dots-seen` and
`refresh-outcomes`; every recorded options object's `user` IS the fixture acting user; and the deletes
target that user's id (owned deletes' where clause on the acting user's id, the `users` delete
on `actingUser.id`), so a cascade running against the wrong user fails even though no static
check can see it. The same test file also carries a structure guard on the third export: a
`sweepAuthArtifacts` run against a fake db handle must target exactly D1's enumerated stores
(`passkey`, `verification`, `authOtpCounters`, `waitlist`) and nothing else, and every
`deleteMany` filter must reference the correct identifying key for THAT store's real schema,
per the same per-store enumeration B4 states: the lowercased email for email-keyed stores
(`waitlist`, `authOtpCounters`), `user.id` for `userId`-keyed stores (`passkey` has no email
field at all, round 6's correction), and `verification` by its actual schema
(`identifier`/`value`/`expiresAt`, which carries neither an email nor a `userId` field),
pinned at phase 2 per AC11c's deferral. Never an unscoped `{}`. Round 4's "empty payload-handle trace"
assertion is DROPPED as vacuous: the function never receives the fake handle, so the trace
read empty for correct and broken sweeps alike, and the structural claim behind it was false
anyway (any function can obtain a handle via `getPayload({ config })`, the idiom
`src/lib/auth.ts` itself uses, whatever its parameters say). What actually proves the sweep
deletes the right rows and only the right rows is AC11c, where there is no mock to be vacuous
against.

Neither AC11a nor AC11b can run yet: `ls src/lib/accountDelete.ts src/lib/accountDelete.test.ts`
(dry-run 2026-08-21) reports "No such file or directory" for both. The check pair itself was
adversarially mutation-tested twice. Round 3's set (five synthetic modules, including round 3's
own killer): compliant module PASSED both; bootstrap with `overrideAccess: false` (the
Forbidden-at-runtime bug) FAILED 11a; cascade omitting the option FAILED 11b; cascade with
`overrideAccess: true` FAILED both; a second `overrideAccess: true` helper outside both
functions (exemption creep) FAILED 11a. Round 4's set re-ran all five under the rewritten
checks with identical outcomes, and added three: a compliant three-export module whose
bootstrap comments the exemption exactly as `outboxAuth.ts` does and whose cascade comment
contains the bare word `collection:` PASSED both (the round-3 form false-failed it, which was
round 4's finding 3); a `payload.delete` hidden inside the bootstrap with
`overrideAccess: true` FAILED 11a; the same hidden delete with `overrideAccess: false` (dodging
the exactly-one count) also FAILED 11a. Recorded outputs 2026-08-21: r4-good: 11a=PASS
11b=PASS; r4-boot-delete: 11a=FAIL; r4-boot-delete-false: 11a=FAIL; s-good: 11a=PASS 11b=PASS;
s-boot-false: 11a=FAIL; s-omit: 11b=FAIL; s-cascade-true: 11a=FAIL 11b=FAIL; s-creep:
11a=FAIL. (That record is for the pre-amendment check pair, whose budget was one
`overrideAccess: true` and whose cascade rule was a flat zero.) The 2026-08-21 amendment's
cascade checks were re-mutation-tested during phase 2 against a synthetic module of the
amended shape, recorded in the phase-2 plan's Step 3: correct shape reads C=4 T=2 O=2 and
PASSES; the loop call's `overrideAccess: false` omitted reads O=1 and FAILS; `dots-seen`'s
`overrideAccess: true` omitted reads T=1 and FAILS; the loop call flipped to `true` reads T=3
and FAILS; the `users` call's option omitted reads O=1 and FAILS. Run against the real shipped
module 2026-08-21: AC11a's amended check and both AC11b blocks exit 0 (C=4 T=2 O=2). The two
checks are a pair and both must pass; each kills constructions the other
cannot see, but they guard structure only; the property's proof is AC11c. The access
constraint this family sits on: `src/collections/Users/index.ts` sets `delete: isAdmin` today
(verified); FR B4 changes it to `adminOrSelf`, and deletion routes through Better Auth's
`deleteUser` (FR B3), so no bespoke deletion route exists to audit. The self-vs-other negative
case is AC23.

**AC11c (the proof of the AC11 family's security property; shape deliberately deferred to
phase 2 by Nick's decision 2026-08-21, ending a three-stall loop).** The INVARIANT, stated in
prose because rounds 3, 5 and 6 each proved that pre-specifying its exact mechanics at spec
level produces checks that name surfaces without pinning constraints:

Deleting one user removes ALL of that user's rows from every store D1 lists (the nine
owner-scoped collections, the Payload `users` doc, the Better Auth `session`/`account`/`user`
rows, and the four sweep stores `passkey`/`verification`/`authOtpCounters`/`waitlist`), each
matched by THAT store's actual identifying key in its real schema (NOT assumed to be
email-keyed uniformly; round 6 established `passkey`, `session` and `account` key on
`userId`), and leaves every other user's rows in those same stores intact. The proof runs
against real database state in `scripts/gate-account-delete.mjs`, never against mocks, and
must be non-vacuous: a store asserted gone or intact must actually have held the relevant
user's rows before the deletion, so "zero before, zero after" reads as an unpopulated fixture
failure, not a pass.

What this spec deliberately does NOT specify, and why: the exact fixture population (how many
rows per store, for which users, and how each is created through the real signup/usage paths)
and the exact per-store matching key are phase 2's implementation responsibility, verified by
review-code reading the real code and the real test output. The real Better Auth schema is
directly visible only in running code; round 6 demonstrated that inferring it at
spec-authoring time from `node_modules` produced wrong keys and a fixture that vacuously
passed. One piece of guidance survives from the earlier drafts because it is about the
invariant, not the fixture shape: for email-keyed stores, a fixture email that arrives
mixed-case and is stored lowercased surfaces normalization failures that a lowercase-only
fixture hides.

```check
node scripts/gate-account-delete.mjs    # exit 0; the gate must prove the two-user isolation
                                        # invariant stated above against real database state,
                                        # non-vacuously; its exact fixture and per-store keys are
                                        # phase 2's responsibility, judged at review-code; same
                                        # script and fixtures as AC12/AC13/AC14/AC15/AC23
```

Cannot run yet: the gate does not exist (`ls scripts/gate-account-delete.mjs`, dry-run
2026-08-21: "No such file or directory"). Evidence that the two-user assertion SHAPE can catch
the target defect classes: executed 2026-08-21 against the real local Mongo
(`127.0.0.1:27019`, throwaway database, dropped afterward) with four sweep variants — correct
scoped sweep PASS; unscoped `deleteMany({})` FAIL at the intact-half; non-normalizing sweep
FAIL at the gone-half; wrong-row sweep FAIL at the gone-half — with the round-6 caveat
recorded honestly: that exercise's fixture assumed email-keyed stores, which the real schema
contradicts, which is exactly why the key matching is deferred to where the real schema is
visible.

**AC12.** Deletion cascades to every owner-scoped collection and touches nothing shared.

```check
node scripts/gate-account-delete.mjs    # exit 0: after deleting a fixture user, zero remaining docs
                                        # for that user id in each of: ApiTokens, CaptureTemplates,
                                        # DotsSeen, Folders, ItemStates, OpmlImports, RefreshOutcomes,
                                        # Saves, Subscriptions; the Waitlist row matched by the deleted
                                        # email (seeded in the gate's setup) is gone; Feeds/Items/
                                        # Domains untouched (counts unchanged)
```

Cannot run yet: gate and cascade do not exist; runnable when phase 2 lands. The nine-collection
list is the dry-run output of `grep -l "name: 'user'" src/collections/*.ts` on 2026-08-19;
Waitlist joins the cascade by Nick's decision 2026-08-21 (it is keyed by `email`, `unique:
true`, not by a `user` field, hence its absence from that grep; see D1).

**AC13.** Deletion removes the Better Auth identity.

```check
node scripts/gate-account-delete.mjs    # exit 0, including: Better Auth collections user, session,
                                        # account, verification, passkey hold no rows for the deleted
                                        # user, matched by each collection's actual identifying key
                                        # (email is only the key where the schema has one; session/
                                        # account/passkey key on userId), and the Payload users doc
                                        # is gone
```

Cannot run yet: same dependency as AC12. The `user` collection handle was verified at
`src/lib/auth.ts:130` on 2026-08-19.

**AC14.** Deletion requires explicit confirmation, and dismissing it deletes nothing.

```check
node scripts/gate-account-delete.mjs    # exit 0, including: the destructive control is inert until
                                        # the armed confirmation completes; dismissing the armed state
                                        # leaves all row counts unchanged
```

Cannot run yet: UI does not exist. The armed-step precedent is `tokenCloseArmed` in reader.tsx.

**AC15.** Deletion ends the session and frees the email.

```check
node scripts/gate-account-delete.mjs    # exit 0, including: after deletion GET /api/users/me no longer
                                        # returns the user, and a fresh /login pass with the same email
                                        # (REGISTRATION_OPEN unset = open) registers a brand-new account
                                        # with no prior data
```

Cannot run yet: same dependency. The open-by-default posture (`!== 'false'`) was verified in
`src/app/auth-meta.ts` on 2026-08-19.

**AC16.** `src/payload-types.ts` is regenerated and committed for any schema change in this epic.

```check
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm generate:types && git diff --exit-code src/payload-types.ts    # exit 0
```

Cannot run meaningfully yet: no schema change exists; becomes runnable per phase, and MUST use
the `MONGODB_URL` form (the unset-URL ID-corruption failure mode is documented in CLAUDE.md and
has been reproduced).

**AC23.** The `Users.delete` widening to `adminOrSelf` (FR B4) grants self-deletion and nothing
else: reader A cannot delete reader B. (Numbered 23 to avoid renumbering the approved ACs; it
belongs to phase 2.)

```check
node scripts/gate-account-delete.mjs    # exit 0, including: with reader A's session,
                                        # DELETE /api/users/<idB> returns 403 and reader B's users doc
                                        # and owned rows are unchanged; and B can still sign in after
                                        # A's own deletion completes
```

Cannot run yet: the gate does not exist (dry-run 2026-08-21: `ls scripts/gate-account-delete.mjs`
reports "No such file or directory"). Becomes runnable when phase 2 lands. This is the epic's
one privilege-widening change, so the negative case is asserted, not assumed.

### Phase 3 — Account-page preferences and verify-existing closure (RVBD-52)

**AC17.** The account page gains controls for the four persisted preferences. The oracle is a
NEW gate, `scripts/gate-account-prefs.mjs` (named here to remove the round-0 "account family"
ambiguity; `gate-d-passkey.mjs` is NOT extended and stays as it is).

```check
node scripts/gate-account-prefs.mjs    # exit 0: change each of layout, density, theme, defaultMode
                                       # from the account panel, reload, assert the new value is
                                       # served back from /api/users/me
```

Cannot run yet: the gate does not exist (dry-run 2026-08-21: `ls scripts/gate-account-prefs.mjs`
reports "No such file or directory") and `AccountPanel.tsx` has no preference controls (dry-run
2026-08-19 across its 195 lines: passkeys, sign-out, OPML export, email line only). The field
set and options are anchored in `src/collections/Users/index.ts` (fields `layout`, `density`,
`theme`, `defaultMode`, verified present).

**AC18.** Email stays read-only on the account page. Two oracles, replacing the round-0 greps
(one of which also matched the unrelated `role` field's access line, and the other of which
could pass with an editable input rendered beside the text):

(a) Server side, scoped to the `email` field block specifically:

```check
awk "/name: 'email'/,/^    },$/" src/collections/Users/index.ts | grep -q "isAdminUser"    # exit 0
```

Dry-run 2026-08-21: exit 0; the extracted block is exactly the email field (name through its
closing brace, ending before `name` and `role`), containing `update: ({ req }) => isAdminUser(req)`.

(b) Client side, as a browser assertion in `scripts/gate-account-prefs.mjs`: the signed-in line
(`data-testid="signed-in"`) shows the email as text, and no input or select element on the
account page carries the email as its value. Cannot run yet: same gate dependency as AC17. A
grep cannot express "no editable control for this value", which is why this half is a gate
assertion rather than a command.

**AC19.** The existing login capabilities remain intact after any phase-3 touch. Four separate
assertions replace the round-0 alternation grep, which exited 0 on any single match rather than
all four.

```check
grep -q "magic-link" src/app/_frontend/login.tsx && grep -q "email-otp" src/app/_frontend/login.tsx && grep -q "signIn.passkey" src/app/_frontend/login.tsx && grep -q "registrationOpen" src/app/_frontend/login.tsx    # exit 0
node scripts/gate-d-passkey.mjs && node scripts/probe-auth.mjs    # exit 0 on the phase branch, both gates UNCHANGED by this epic
```

Dry-run 2026-08-21: the chained grep exits 0 (all four present: lines 59, 68/77, 137,
47-52/92). The gate runs need a dev server, same env as AC2, and cannot be dry-run against a
cold repo; both scripts exist today (verified by ls 2026-08-19).

**AC20.** Unauthenticated visitors to signed-in surfaces still land on `/login`. The assertion
lives in the NEW `scripts/gate-account-prefs.mjs` (same gate as AC17/AC18b; `gate-d-passkey.mjs`
is not touched).

```check
node scripts/gate-account-prefs.mjs    # exit 0, including: load /reader and /account with no
                                       # session, assert arrival at /login
```

Code anchor verified 2026-08-19: reader.tsx redirects to `/login` at both of its guard sites
(symbol `revokeToken`'s neighborhood aside, the two `window.location.href = '/login'`
occurrences), and `src/app/_frontend/account.tsx` documents the contract. The gate assertion
cannot run until phase 3 creates the gate (see AC17's dry-run of the `ls`).

**AC21.** Closed-registration behavior leaks nothing. The oracle is a NEW gate,
`scripts/gate-registration-closed.mjs` (replacing the round-0 literal `<gate run>` placeholder).
It runs against a dev server started with `REGISTRATION_OPEN=false`; because the env var
belongs to the server and not the gate, the gate's first assertion is that `/auth-meta` reports
`registrationOpen: false`, and it aborts non-zero otherwise, so it can never green-light the
wrong server.

```check
node scripts/gate-registration-closed.mjs    # exit 0: /auth-meta reports registrationOpen: false
                                             # (guard, aborts otherwise); then the /login flow for an
                                             # unknown email produces the same UI outcome, timing
                                             # aside, as for a known email, and no email for the
                                             # unknown address lands in Mailpit
```

Cannot run yet: the gate does not exist (dry-run 2026-08-21: `ls
scripts/gate-registration-closed.mjs` reports "No such file or directory"). The server-side
suppression branch it exercises was verified present at `src/lib/auth.ts:124-136` on 2026-08-19.

### Cross-phase

**AC22.** Every phase lands with the unit suite green and no doc-only PR; the epic merges as one
PR per the pipeline convention.

```check
pnpm test    # exit 0 at every phase close (baseline 1090, see AC8)
git log --oneline main..HEAD    # every commit rides a code-carrying PR; RVBD-53's documentation rides phase 1
```

Dry-run 2026-08-19: `pnpm test` green at 1090; `main..HEAD` empty (branch even with main).

## Functional requirements

A design decision this section settles (flagged open in AC11): account deletion goes through
Better Auth's own `user.deleteUser` mechanism rather than a hand-rolled route. Verified against
current Better Auth docs via context7 on 2026-08-21: `user.deleteUser.enabled: true` exposes
`authClient.deleteUser()`; for a passwordless app a non-fresh session requires the
`sendDeleteAccountVerification` email flow; BA's internal `deleteUser` removes sessions,
`account` rows, and the `user` row itself, and provides `beforeDelete`/`afterDelete` callbacks.
The Payload cascade rides `beforeDelete`; residual sweeps ride `afterDelete`. This reuses BA's
session revocation and identity removal instead of reimplementing them.

### Data

- **D1.** Deletion removes, for the deleting user only: all docs in the nine owner-scoped
  Payload collections (ApiTokens, CaptureTemplates, DotsSeen, Folders, ItemStates, OpmlImports,
  RefreshOutcomes, Saves, Subscriptions), then the Payload `users` doc, then (by Better Auth
  itself) the BA `session`, `account`, and `user` rows, then (afterDelete sweep) any remaining
  `passkey` rows (keyed by the BA user id) and `verification` rows (keyed per that store's own
  schema, see AC11b), that lowercased email's rows in the `authOtpCounters` TTL collection
  (`src/lib/auth.ts:23`), and the `waitlist` row matched by the lowercased email (Nick's
  decision 2026-08-21). The Waitlist row rides the afterDelete sweep
  rather than the Payload cascade because it is keyed by `email` with no `user` field, its
  access is admin-only in every operation (so the reader-as-acting-user cascade could never
  legally touch it), and leaving it would keep the departed user's email stored, against story
  12's promise, and would collide with any future waitlist re-signup under its `unique: true`
  constraint.
- **D2.** Ordering is deliberate and crash-biased: owned collections first, Payload user doc
  second, BA identity last. Rationale: if the operation dies partway, the worst residue is a BA
  identity whose next sign-in recreates a fresh, empty Payload user via `ensurePayloadUser`
  (`src/lib/auth.ts`, symbol `ensurePayloadUser`); the reverse order could let a surviving
  Payload doc be re-adopted by email with its data intact, silently undoing the deletion. The
  cascade must be idempotent (zero-match deletes are success) so a retry completes a partial run.
- **D3.** Shared, non-owned data is never touched by deletion: Feeds, Items, Domains, Media,
  Posts, MarketingPages. RefreshOutcomes docs owned by the user are deleted; the feed docs they
  reference are not. D1 and D3 together partition all seventeen collections in
  `src/collections/` exhaustively: nine owner-scoped (deleted by cascade), Users (deleted),
  Waitlist (swept by email), six shared (untouched). A collection added later must be assigned
  to one side of this partition as part of adding it.
- **D4.** The `users` collection schema is unchanged for preferences (the four fields already
  exist: `layout`, `density`, `theme`, `defaultMode`). If any schema does change in this epic,
  `src/payload-types.ts` is regenerated per AC16 and the UI consumes the generated `User` type's
  option unions rather than hand-copied literals.
- **D5.** ApiTokens data model is unchanged. The raw token value remains unstored (hash only,
  `tokenHash` sha256); the prefix lives only inside the hashed string. No migration exists or is
  attempted for previously issued tokens.

### Business logic

- **B1 (RVBD-55).** Token generation in the `POST /app-tokens` handler changes from
  `randomBytes(32).toString('hex')` (`src/app/app-tokens.ts`) to the same value prefixed with
  `rvbd_`. Verification logic is untouched: `verifyOutboxToken` continues to hash the entire
  presented string and look it up by `tokenHash` + `revokedAt exists: false`
  (`src/lib/outboxAuth.ts`), with no format or prefix validation, so pre-prefix tokens verify
  identically forever.
- **B2 (RVBD-56).** A new flow module `src/lib/tokenRevokeFlow.ts` mirrors `tokenCreateFlow.ts`:
  it takes a fetch-like function and a token id, issues the PATCH setting `revokedAt`, and
  returns a discriminated result `{ ok: true } | { ok: false; error: string }`. All failure
  shapes (non-2xx status, thrown network error, malformed body) collapse to one uniform
  user-facing string exported as `REVOKE_TOKEN_ERROR`, in the style of `CREATE_TOKEN_ERROR`
  (`src/lib/tokenCreate.ts`), with no em-dash in the copy. Unit tests live beside it as
  `tokenRevokeFlow.test.ts`, matching the sibling test files.
- **B3 (RVBD-52 deletion).** `src/lib/auth.ts` gains `user.deleteUser` with: `enabled: true`;
  `sendDeleteAccountVerification` wired through the existing mail transport in
  `src/lib/authEmail.ts` (deletion for a passwordless account is confirmed by email link, which
  also covers non-fresh sessions); `beforeDelete` running the D1/D2 Payload cascade;
  `afterDelete` running the passkey/verification/otpCounters/waitlist sweep via the Mongo
  client handle already used for `authOtpCounters`. Both callbacks are thin: the cascade and
  the sweep are implemented and exported by a dedicated module, `src/lib/accountDelete.ts`,
  which `auth.ts` imports; this keeps the deletion logic unit-addressable and gives AC11 a
  scoped audit target. The deletion email copy follows the no-em-dash rule.
- **B4.** `src/lib/accountDelete.ts` exports exactly three top-level functions, and the
  distinction between them is load-bearing (the two Payload kinds resolved AC11's three-round
  stall, Nick 2026-08-21; the third gives the sweep a home outside both, closing round 4's
  B3/B4 contradiction):
  - `resolvePayloadUserForDeletion(payload, email)` performs the ONE bootstrap lookup: the
    Payload `users` doc by the Better Auth session's lowercased email (same normalization as
    `ensurePayloadUser`), with `overrideAccess: true` by design. No session user exists yet
    when `beforeDelete` fires, and `Users` read access (`adminOrSelf`) denies anonymous reads,
    so scoping this lookup is impossible; this is the repo's established pattern for exactly
    this situation, documented in `src/lib/outboxAuth.ts` ("No session exists yet at this
    point in the request... this lookup runs with overrideAccess: true"). It is one of exactly
    three `overrideAccess: true` occurrences permitted in the module's code (the other two are
    the cascade's `dots-seen` and `refresh-outcomes` exceptions, per the correction of record
    below), it should carry an `outboxAuth.ts`-style comment saying why, and its body contains
    nothing but that lookup (AC11a).
  - `cascadeDelete(payload, actingUser)` performs every Payload call after resolution: the
    nine owner-scoped deletes and the `users` doc delete, every one through the Local API with
    the resolved user threaded as the acting user, never as an anonymous override, and
    `overrideAccess` written explicitly on every call: `false` on eight of the ten runtime
    deletes (the seven owner-deletable slugs plus the `users` doc), `true` on the two
    exception call sites per the correction of record below (AC11b).
  - `sweepAuthArtifacts(db, user)` performs D1's Mongo-layer afterDelete sweep and nothing
    else. Its second parameter is the full BA `User` object that Better Auth's `afterDelete`
    hook receives, because the sweep needs BOTH identifying values and cannot re-derive either:
    the BA `user` row is already deleted when `afterDelete` fires, so an email-only signature
    strands the `userId`-keyed stores. Each store is filtered by ITS OWN real schema key, per
    the AC11b/AC13 enumeration: `waitlist` and `authOtpCounters` by the lowercased
    `user.email`; `passkey` by `user.id` (it has no email field); `verification` by whatever
    its actual schema requires (`identifier`/`value`/`expiresAt`; this app's own deletion-flow
    row is `{ value: session.user.id, identifier: 'delete-account-<token>' }`), pinned at
    phase 2 per AC11c's deferral. Never an unscoped filter. No structural no-Payload claim is
    made for it (a parameter list prevents nothing: any function can obtain a handle via
    `getPayload({ config })`, the idiom `src/lib/auth.ts` itself uses); that the sweep deletes
    the right rows and only those is proven by AC11c's two-user real-data assertion, not by
    its signature.
  Declaration form is mandated because AC11's checks key on it: each export is declared
  `export const <name> = async (...) => { ... }` with its closing brace in column 0, and the
  module uses `//` line comments only (the checks strip comment lines line-wise; a block
  comment would evade the strip). To make the self-delete of the `users` doc legal under
  access control, Users `delete` access changes from `isAdmin` to `adminOrSelf` (already
  imported in that file); AC23 proves the widening grants nothing beyond self.

  **Correction of record (2026-08-21, found during phase 2's review-code pass; the spec was
  the stale artifact, fixed to match the shipped, Nick-approved implementation):** this
  section originally closed with "Owned-collection deletes need no access change: they are
  `ownerOnly` already." That is true of seven of the nine and false of two.
  `src/collections/DotsSeen.ts` and `src/collections/RefreshOutcomes.ts` both declare
  `delete: () => false`, which is closed to EVERYONE, an admin included; only their `read` is
  `ownerOnly`. A cascade delete against either with `overrideAccess: false` throws Forbidden
  even when the user owns no rows there (Payload evaluates delete access before matching any
  document), so account deletion aborted partway, for every account, on every attempt; found
  by running the real gate, not by reading. Nick's decision (2026-08-21, recorded in the
  phase-2 plan's Clarifications): `delete: () => false` stays exactly as written on both
  collections and is correct for all normal use; neither collection file changes, and nothing
  about the normal API changes. Instead `cascadeDelete` carries two scoped, documented
  `overrideAccess: true` exceptions, one per collection, each on its own call site with the
  slug as a literal (`collection: 'dots-seen'` / `collection: 'refresh-outcomes'`), the acting
  user still threaded, and its own one-line `//` comment naming that collection, its
  `delete: () => false` rule, and why this path is exempt: this is a system-mediated deletion
  path, not a user-initiated one, so the standing lockdown does not apply to it. The seven
  collections whose `delete` really is `ownerOnly` (`api-tokens`, `capture-templates`,
  `folders`, `item-states`, `opml-imports`, `saves`, `subscriptions`) need no access change.
  AC11a's module-wide budget is therefore three `overrideAccess: true` code-line occurrences,
  and AC11b pins the cascade's two to those two named call sites.
- **B5 (RVBD-53).** No code. This spec's "Privacy decision record" section is the deliverable.
  No `docs/monetization.md` entry is made for this decision. CLAUDE.md's monetization-ledger
  rule names self-host posture, so the rule technically applies here; Nick reviewed exactly
  that tension and closed it on 2026-08-21: no entry, decided, not discretionary. Recorded so
  no future reader rediscovers the tension.

### API

- **A1.** One new HTTP surface, and it is Better Auth's, not ours: enabling `deleteUser`
  activates BA's own delete-user endpoints under the existing `/auth/*` mount
  (`src/app/auth.$.ts`). No new `app-*.ts` route is created for deletion.
- **A2.** Preference edits reuse the existing Payload REST surface: `PATCH /api/users/:id` with
  one field group per request, exactly the pattern the reader already uses (`sendUserPref`, the
  "four preference PATCHes" block in `src/app/_frontend/reader.tsx`). No new preferences
  endpoint.
- **A3.** Token creation and revocation keep their existing surfaces (`POST /app-tokens`;
  `PATCH /api/api-tokens/:id`). RVBD-55 and RVBD-56 add zero new endpoints.

### UI

- **U1.** `AccountPanel.tsx` gains a preferences section with controls for `layout`, `density`,
  `theme`, and `defaultMode`, labeled and optioned from the generated `User` type, persisting
  via A2 and reflecting the server value on load from `/api/users/me` (the panel already fetches
  it). Both renderings of the panel get this for free: the standalone `/account` route and the
  in-reader main-pane entry, which the account route documents as the primary entry
  (`src/app/_frontend/account.tsx`).
- **U2.** `AccountPanel.tsx` gains a delete-account section: a destructive action gated by an
  in-app armed confirmation (precedent: the `tokenCloseArmed` two-step in reader.tsx), which
  then calls `authClient.deleteUser({ callbackURL })` and tells the user to check their email;
  the emailed link completes the deletion. Dismissing the armed state does nothing server-side.
  After completed deletion the user lands on a signed-out page (callback URL on the marketing
  homepage `/`), and the dead session redirects any protected route to `/login` as today.
- **U3.** `revokeToken` in reader.tsx calls the B2 flow module; on `{ ok: false }` it renders
  `REVOKE_TOKEN_ERROR` through the panel's existing `setTokenError` surface, and on any outcome
  refreshes via `loadTokens()` only, preserving the documented capture-template data-loss fix.
  Success and failure are visibly distinct: failure shows the error and the still-live row;
  success shows the row's revoked state.
- **U4.** Existing login UI is not redesigned; phase 3 changes to `login.tsx` are limited to
  whatever the gates in AC19-AC21 reveal as gaps, if any. Email remains display-only on the
  account page (AC18).

### Security

- **S1.** The deletion path's Payload calls come in two kinds, and the rule differs by kind
  (the blanket "every call: `overrideAccess: false` + acting user" version of this requirement
  caused AC11's three-round stall; split per Nick, 2026-08-21):
  - **The bootstrap lookup** (`resolvePayloadUserForDeletion`, B4): `overrideAccess: true` by
    design, because no session user exists yet to thread; it is read-only and single, and the
    module's total `overrideAccess: true` budget is three code-line occurrences, this one plus
    the cascade's two exception call sites (AC11a). Precedent: `src/lib/outboxAuth.ts`.
  - **Every call after resolution** (`cascadeDelete`, B4, and every other Payload Local API
    call this epic adds anywhere): the acting user threaded and `overrideAccess` explicit on
    every call, never anonymous-with-override (AC11b). Eight of the cascade's ten runtime
    deletes set `overrideAccess: false`; the `dots-seen` and `refresh-outcomes` call sites
    carry the scoped, documented `overrideAccess: true` exception (B4's correction of record,
    2026-08-21), because both collections close `delete` to everyone, admins included, and the
    cascade is a system-mediated deletion path the standing lockdown does not govern.
    Everywhere else, access-control legality comes from the declarative change in B4, not from
    overrides.
  The one deliberate layer below Payload is the `afterDelete` sweep (`sweepAuthArtifacts`, B4,
  per D1), which operates on the Mongo client handle against rows Payload access control does
  not govern for the reader anyway (Better Auth's collections, `authOtpCounters`) plus the
  admin-only `waitlist` row. Its target list is exactly D1's enumeration and each filter is
  scoped to the deleted user by THAT store's actual identifying key (the per-store enumeration
  in B4 and AC11b: lowercased email where the schema has one, `user.id` for `userId`-keyed
  stores, `verification` per its own schema); both facts are PROVEN by AC11c's two-user
  real-data gate assertion (the untouched second user's rows must read back intact), with
  `src/lib/accountDelete.test.ts` as a fast structure guard only.
- **S2.** The deletion confirmation email proves control of the mailbox, which is the account's
  root credential in a passwordless system; this is why deletion is not completable from a
  possibly-stolen cookie alone.
- **S3.** Registration-closed silence is preserved: nothing in this epic adds a response that
  distinguishes registered from unregistered emails (the suppression branch in `src/lib/auth.ts`
  is untouched; `/auth-meta` continues to expose only the boolean posture).
- **S4.** The `rvbd_` prefix is identifiability only, never authorization: no code path may
  branch on the prefix (AC3 enforces this), so its absence on old tokens grants and denies
  nothing.
- **S5.** The revoke-failure error string stays uniform across causes (B2), matching the create
  path's deliberate refusal to leak transport or server detail to the UI.

### Performance

Largely not applicable, with one bounded note: this is a single-operator instance with a handful
of users; no new hot paths are added. The only unbounded-looking operation is the deletion
cascade, which is nine `deleteMany`-shaped operations keyed on an indexed owner field and runs
once per account lifetime; no pagination, queueing, or job-runner involvement is warranted, and
this spec explicitly declines to route deletion through the Payload jobs queue.

### Integration

- **I1.** Mailpit (dev compose, SMTP :1025, API :8025) carries the deletion-verification email
  locally; the phase-2 gate reads the Mailpit API to fetch the deletion link, following the
  existing auth-gate pattern (`scripts/probe-auth.mjs` precedent). `ALLOW_LOOPBACK_FETCH=1` and
  the worktree env from CLAUDE.md apply.
- **I2.** Better Auth version pin: `deleteUser` behavior (fresh-session rule, verification flow,
  which rows BA removes itself) was verified against current BA docs; the implementation phase
  must confirm the installed `better-auth` version exposes `user.deleteUser` with
  `beforeDelete`/`afterDelete` before building on it, and the afterDelete sweep exists precisely
  because BA core is only documented to remove `session`, `account`, and `user` rows, not the
  passkey plugin's or stale verification rows.
- **I3.** The Obsidian bridge and any other outbox consumer are unaffected by RVBD-55/56: header
  format (`Authorization: Token <raw>`), endpoint, and verification are unchanged; consumers
  only ever echo the token back opaquely.

## Privacy decision record (RVBD-53)

Decided, 2026-08-19, logged as a Jira comment on RVBD-53 and made durable here.

- **Decision:** no encryption at rest for feed, subscription, or reading data. Access control is
  the safeguard.
- **Facts underneath it:** production runs on `main-box` (RackNerd VPS `racknerd-dc936e6`),
  whose root filesystem is ext4 directly on vda2 with no LUKS layer (verified via SSH `lsblk -f`
  on 2026-08-19), so application-level encryption would be the only real option and would break
  query-by-owner semantics for marginal benefit at current scale. The access-control layer is
  already strict: `ownerOnly` (`src/access/roles.ts`) scopes Subscriptions, read state, saves,
  tokens and the other owner-scoped collections to `req.user.id`, including against the admin's
  own app-level queries (the 2026-08-08 tenancy fix is documented at the symbol). The one
  deliberate exception is `adminOrSelf` on user account docs, so the operator can administer
  accounts without any view into what anyone reads.
- **Public copy:** verified 2026-08-19 that `riverbedfeed.com/privacy` and the homepage claim no
  encryption and promise none ("we don't sell your data", "no third-party ad trackers", "your
  saved articles never reach our servers as content"). Nothing to change (AC10). **Corrected
  2026-12-27 (#19):** this check covered encryption only. The saved-articles line was false, because
  the server fetches and stores the article, and the copy now says so.
- **Revisit triggers:** the app moves off `main-box`, or the instance gains more than one real
  user. Either reopens the question; until then the decision stands.

## Client / external dependencies

None. This is Nick's own product on his own infrastructure; no client, no third-party approval,
no external data source is on the critical path. The only external surface touched is the
already-deployed Better Auth dependency (see Constraints for the version-confirmation caveat)
and Mailpit, which is already in the dev compose file.

## Constraints

- Repo conventions bind throughout (CLAUDE.md): pnpm; `MONGODB_URL` MUST be set for
  `pnpm generate:types` (the unset fallback corrupts every ID); Payload admin components
  referenced as strings; `req` (or the acting user) + `overrideAccess: false` on user-scoped
  Local API calls (the two documented cascade exceptions in B4's correction of record are the
  only deviations); no em-dashes in any shipped copy (UI strings, error strings, the deletion
  email); no doc-only PRs, so the RVBD-53 record rides phase 1's code PR; one epic PR to `main`
  from the project branch `RVBD-5-accounts-auth-privacy`.
- Payload v4 canary (`4.0.0-canary.27`) gotchas apply: regenerate the import map after
  plugin-touching config changes; Node >= 24.15.0; CJS in TanStack server routes needs
  `createRequire`.
- **Better Auth version confirmation (from I2):** before building phase 2, confirm the installed
  `better-auth` version exposes `user.deleteUser` with `enabled`,
  `sendDeleteAccountVerification`, `beforeDelete`, and `afterDelete`. If it does not, the phase
  blocks on a dependency decision (upgrade vs. bespoke route) rather than silently hand-rolling
  the cascade.
- **reader.tsx contention:** reader.tsx has historically been refactored by sibling worktrees in
  divergent directions (the RVBD-2 coordination note; also the recorded lesson to merge `main`
  into long branches on a schedule). This epic's only reader.tsx touch point is `revokeToken`
  plus its `setTokenError` wiring (verified at gate 2), which keeps the collision surface small,
  but the schedule-merge discipline still applies for the life of the project branch.
- Gate runs need the worktree env (`MONGODB_URL`, `ALLOW_LOOPBACK_FETCH=1`, `CRON_SECRET`,
  `PORT`) and a detached dev server, per CLAUDE.md's local-environment traps.

## Open questions

Every question raised through the create-spec gates and review-spec rounds 1 through 7 is
settled and recorded in place: the Better Auth `deleteUser` routing (Functional requirements
preamble), the Users `delete` access change and its negative-case proof (B4, AC23), the
deletion ordering (D2), the Waitlist row's fate (D1, Nick 2026-08-21), and the
monetization-ledger question (B5, closed by Nick 2026-08-21: no entry). Round 1 (14 blocking)
resolved 2026-08-21 in that round's rewrite; round 2 (2 blocking: AC6's colliding reveal regex,
AC11's omission-blind check) resolved 2026-08-21 in round 2's rewrite; round 3 (AC11 confirmed
STALLED per PIPELINE.md's re-review-loop rule after the same criterion carried a defect three
rounds running, plus AC8's unattributed growth check) resolved 2026-08-21 by NICK'S DECISION,
not a routine fix: AC11 split into AC11a (the one bootstrap lookup, `overrideAccess: true` by
design, `outboxAuth.ts` precedent) and AC11b (everything after resolution, acting user +
explicit `overrideAccess: false`), with S1 and B4 restated in the same two-kinds form — the
blanket single rule was unsatisfiable by any correct implementation, which is why the shape of
AC11 differs from every other criterion. Round 4 (4 blocking, all mechanical; the reviewer
independently confirmed the AC11 split holds and the stall's root cause is resolved) resolved
2026-08-21 in round 4's rewrite: a zero-non-`find` assertion on the bootstrap's own body, a
third export `sweepAuthArtifacts` resolving the B3/B4 contradiction over where the sweep lives,
comment-stripped counting so the module may document the exemption the way `outboxAuth.ts`
itself does, and the function-declaration form the checks key on stated explicitly in B4.
Round 5 (SECOND stall in the AC11 family: the round-4 sweep export repeated the same defect
class one level down, checks naming surfaces without asserting constraints) resolved
2026-08-21 by NICK'S DECISION: change what proves the property rather than patch the mocks
again. The proof moved to AC11c, a two-user assertion against real database state in
`scripts/gate-account-delete.mjs` (deleted user's rows gone, untouched user's rows intact,
mixed-case fixture email); AC11a/AC11b were demoted to structure guards and say so; the
vacuous payload-trace assertion was dropped with its false structural claim (any function can
`getPayload({ config })`); and B4's three-export claim gained a real count check. Round 6
(THIRD stall on the family: the round-5 gate spec named stores without requiring rows to exist
in them, and inferred per-store keys the real Better Auth schema contradicts) resolved
2026-08-21 by NICK'S DECISION, ending the loop: AC11c no longer pre-specifies the gate's exact
fixture and assertion shape at spec level. It states the security invariant in prose
(per-store two-user isolation, keyed to each store's REAL schema, proven non-vacuously against
real data) and defers the exact fixture population and per-store matching keys to phase 2's
implementation and review-code, where the real schema is visible in running code. This is why
AC11c is deliberately less fully specified than every other criterion in this spec: three
successive attempts to pin its mechanics from the spec each produced a differently-hollow
check, and the deferral is the fix, not an omission. The same round also corrected AC11b's and
AC13's store-key wording (email is not the key for `passkey`/`session`/`account`) and widened
the export-count check to catch all rogue-export forms. Round 7 (2 blocking, mechanical
propagation gaps, and the reviewer's confirmation that AC11c converges and the three-stall arc
is closed) resolved 2026-08-21 in round 7's rewrite: B4 and S1 now carry the same per-store key
enumeration AC11b and AC13 gained in round 6 (dropping the stale blanket "lowercased email or
BA user id" clause AC11b had back-referenced, since `verification` carries neither field), and
`sweepAuthArtifacts`'s mandated signature widened from `(db, email)` to `(db, user)`, the full
BA `User` object `afterDelete` receives, because the BA `user` row is already gone when the
hook fires and an email-only signature strands the `userId`-keyed stores. After approval, one
correction of record landed 2026-08-21 out of phase 2's review-code pass (B4: the "ownerOnly
already" premise was false for DotsSeen and RefreshOutcomes, whose `delete` is closed to
everyone; the cascade carries two scoped `overrideAccess: true` exceptions, Nick-approved, and
AC11a/AC11b were amended to the shipped shape). See Review log.

## Approval log

- 2026-08-19 — user stories — approved
- 2026-08-19 — acceptance criteria — approved (includes the corrected repo-state scoping and the three-phase split)
- 2026-08-21 — functional requirements — approved (includes the Better Auth deleteUser routing decision)

## Review log

- 2026-08-21 — changes requested — 14 blocking / 11 advisory (round 1)
- 2026-08-21 — changes requested — 2 blocking / 13 advisory (round 2)
- 2026-08-21 — STALLED, escalated to Nick — 2 blocking / 9 advisory (round 3, AC11 confirmed stall per PIPELINE.md)
- 2026-08-21 — changes requested — 4 blocking / 9 advisory (round 4, split verdict: holds, not a second stall)
- 2026-08-21 — SECOND STALL, escalated to Nick — 3 blocking / 16 advisory (round 5, AC11-family, `sweepAuthArtifacts`)
- 2026-08-21 — THIRD STALL, escalated to Nick — 6 blocking / 14 advisory (round 6, same recurring pattern, more precisely diagnosed)
- 2026-08-21 — changes requested — 2 blocking / 9 advisory (round 7, AC11c converges; remaining gap is a propagation miss in B4/S1, not a new stall)
- 2026-08-21 — approved — 0 blocking / 7 advisory (round 8, propagation fix confirmed complete and consistent across all six locations)
- 2026-08-21 — correction of record — found during phase 2's review-code pass: B4's "ownerOnly already" premise was false for DotsSeen and RefreshOutcomes (`delete: () => false` for everyone), and AC11a/AC11b's checks failed against the shipped, Nick-approved module (three `overrideAccess: true` occurrences, not one). B4, S1, AC11a, AC11b and Constraints amended to mirror the phase-2 plan's already-verified text and checks; amended checks run against the real module, all exit 0.
