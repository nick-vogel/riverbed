---
title: "Phase 2: Account deletion"
spec: ../../specs/riverbed-accounts-auth-privacy.md
phase: 2
status: approved
created: 2026-08-21
updated: 2026-08-21
---

# Phase 2: Account deletion

Spec: [Accounts, auth and privacy](../../specs/riverbed-accounts-auth-privacy.md)
Overview: [_overview.md](_overview.md)
Jira child issue: RVBD-52 (deletion half).

## Deliverable

A reader can permanently delete their account from the account page, and when they do, nothing about
their reading is left on the server.

Deletion runs through Better Auth's own `deleteUser` with an emailed confirmation, cascades across
the nine owner-scoped Payload collections plus the `users` doc, and sweeps the four remaining
Mongo-layer stores. The proof that it removes exactly the departing user's rows and nobody else's
runs against real database state, not mocks.

This is the highest-risk phase in the epic and the one that widens a permission. Treat every step's
mutation control as load-bearing.

## AC ledger

| Spec AC | This phase | Notes |
|---------|-----------|-------|
| AC1 to AC10 | closed | Phase 1 |
| AC11a | **CLOSES** | Bootstrap lookup structure guard |
| AC11b | **CLOSES** | Cascade structure guard, with the two named `overrideAccess: true` exceptions (`dots-seen`, `refresh-outcomes`) pinned rather than forbidden |
| AC11c | **CLOSES** | **The security property.** Two-user isolation, real data, non-vacuous |
| AC12 | **CLOSES** | Owner-scoped cascade plus the Waitlist row; shared data untouched |
| AC13 | **CLOSES** | Better Auth identity removed |
| AC14 | **CLOSES** | Explicit armed confirmation; dismissing deletes nothing |
| AC15 | **CLOSES** | Session ends, email freed |
| AC16 | **CLOSES** | `payload-types.ts` regenerated and committed (owned here) |
| AC23 | **CLOSES** | `adminOrSelf` widening grants self-deletion and nothing else |
| AC17 to AC22 | open | Phase 3 |

Closes 9. **Six remain open**, all in phase 3.

### Read this before writing any check in this phase

The spec is explicit and it took three confirmed stalls to get there. **AC11a and AC11b are
structure guards. They are deliberately NOT the proof.** They pin which functions exist, what they
are called with, and where each `overrideAccess: true` exemption lives. There are **three** of
them in `src/lib/accountDelete.ts`, not one: the bootstrap lookup's, plus the two the DotsSeen and
RefreshOutcomes access defect forced into the cascade on 2026-08-21 (Step 3, and Clarifications).
The security property,
that deletion removes exactly the deleting user's data and nobody else's, is proven only by AC11c,
against real database state, where there is no mock to be vacuous against.

A review round that finds a gap in AC11a or AC11b has found a gap in the guardrail, not in the
proof. Do not respond to such a finding by adding another mock assertion. That exact move failed
five rounds running.

Equally: do not re-litigate the split itself. The blanket rule "every Payload call uses
`overrideAccess: false` and an acting user" is **unsatisfiable by any correct implementation**,
because at the moment `beforeDelete` fires there is no session user, `Users` read access is
`adminOrSelf`, and `adminOrSelf` returns false with no user. A bootstrap lookup obeying the blanket
rule throws Forbidden and deletes nothing. The repo's own precedent for this situation is
`src/lib/outboxAuth.ts`.

## Client / external dependencies

**None external.**

**This worktree's dev server runs on port `3001`, not `3000`.** Port 3000 belongs to a sibling
worktree (`riverbed-rvbd-2`) and answering on it does not mean this lane is up; phase 1's Execution
log established this by walking the listener's parent chain. Every command in this file that talks to
the app therefore uses `http://localhost:3001`, and every gate invocation passes
`BASE_URL=http://localhost:3001` explicitly, which is the convention phase 1 already runs under.
Phase 3 inherits the same port.

**Local infrastructure, needed at Steps 5 through 7:** Docker compose up for Mongo on `:27019` and
Mailpit on `:1025` / `:8025`, plus a detached dev server on `:3001` with the worktree env. The gate
signs fixture users in through the real OTP flow and reads the deletion link out of the Mailpit API.

**Production note carried from review advisory A11:** `src/lib/mailer.ts` documents that production
points its SMTP env vars at Cloudflare Email Service. Deletion is email-gated, so in production it
cannot complete unless that provider delivers. This is a deployment fact to record, not a phase-2
task.

## Clarifications

### Session 2026-08-21

- **A mid-cascade deletion failure is handled with UI copy only, and that copy lives only in the
  pre-click panel.** Raised by review-plan round 1, then **halved by review-plan round 2**. Better
  Auth's `/auth/delete-user/callback` consumes the single-use verification row before it runs
  `beforeDelete`, so a cascade that throws partway fails the request cleanly but leaves the emailed
  link already spent. Decision (Nick, round 1): the recovery is UI copy telling the reader to return
  to `/account` and request deletion again, and saying that starting over is safe because spec D2
  makes every delete idempotent. **No admin log row, no server-side flag, no operator alert**,
  explicitly considered and declined.
- **The callback-page half of that copy was descoped on 2026-08-21 (Nick), after round 2 found it
  unbuildable as designed.** Round 1's plan had `beforeDelete` rethrow a shared constant so Better
  Auth would surface the same sentence on the failed callback. Two findings killed it, both confirmed
  in source:
  1. **There is no callback page to render on.** `/auth/delete-user/callback` returns JSON or a
     redirect, never HTML, and no route or component in this repo catches it. Worse, better-call
     turns any non-`APIError` throw into `new Response(null, { status: 500 })`
     (`node_modules/.pnpm/better-call@1.3.7_zod@4.4.3/node_modules/better-call/dist/router.mjs`,
     the `processRequest` catch): a **null body**, so a rethrown message reaches nobody. Building a
     real failure surface would mean a new frontend route, which is out of scope for this phase and
     would breach spec A1's "one new HTTP surface, and it is Better Auth's own".
  2. **The reader is not stranded anyway.** `beforeDelete` runs before `deleteUser`,
     `deleteUserSessions` and `deleteAccounts`, so on a mid-cascade throw the account and the session
     both survive intact. The reader is still signed in, still has an account, and can simply open
     `/account` and press the button again.
  So sub-requirement 5a is now **only** the pre-click panel copy: the confirmation panel warns, before
  the reader ever opens the emailed link, that if something goes wrong afterwards their account will
  still be there and they can just delete it again. Gated inside `--case=confirm` and carried in the
  risks table. No `ACCOUNT_DELETE_RETRY_COPY` module, no rethrow, no `try`/`catch` in `beforeDelete`
  for copy purposes.
- **Step 4's gate is a structure check, not a live request. The `curl` form was vacuous.** Round 1
  gated Step 4 on `curl -X POST /auth/delete-user` returning anything other than 404. Round 2 read
  the route source and found the check cannot fail for the reason it claims: `deleteUser` is declared
  `use: [sensitiveSessionMiddleware]`, and that middleware throws `UNAUTHORIZED` before the handler
  body runs, so the handler's `enabled` guard is unreachable without a session. Every unauthenticated
  request gets 401 or 415, correct config or not. Replaced with a grep over the `deleteUser` config
  block for its four required keys, in the same spirit as AC11a and AC11b, with the behavioral proof
  left where it belongs: Steps 6 and 7, which drive a real authenticated session.
- **This worktree's dev server port is 3001.** Phase 1's Execution log established it and this file
  had gone stale on `:3000`, which is a sibling worktree's server. Every app-facing command here now
  uses `http://localhost:3001` and every gate invocation passes `BASE_URL` explicitly, so a green run
  cannot come from the wrong app.
- **`better-auth`'s version is read from the manifest file, not through the module resolver.** The
  installed package's `exports` map does not publish the `./package.json` subpath, so the old
  `require('better-auth/package.json')` form in Step 1 exited non-zero with
  `ERR_PACKAGE_PATH_NOT_EXPORTED` and would have failed the step for the wrong reason.
- **Two of the nine owned collections are closed to `delete` for everyone, so the cascade gets two
  scoped `overrideAccess: true` exceptions. The standing access rule does not change.** This is a
  real product defect found while implementing Step 6, by running
  `scripts/gate-account-delete.mjs --case=cascade --case=identity --case=session` against real
  seeded data (22 failures), then reproduced directly through the Local API:
  `dots-seen: THREW Forbidden`, `refresh-outcomes: THREW Forbidden`, while a control `saves` delete
  succeeded. It is not a plan-authoring mistake; the plan inherited a wrong premise from the spec.
  - **The wrong premise.** The spec's B-section states: *"Owned-collection deletes need no access
    change: they are `ownerOnly` already"* (`docs/specs/riverbed-accounts-auth-privacy.md`, B4).
    That holds for seven of the nine. It is false for the other two.
    `src/collections/DotsSeen.ts` and `src/collections/RefreshOutcomes.ts` both declare
    `delete: () => false` in their `access` block. Only their `read` is `ownerOnly`. `() => false`
    is closed to **everyone**, an admin included, so `cascadeDelete`'s delete against either of
    them with `overrideAccess: false` throws Forbidden and account deletion aborts partway through,
    for every account, on every attempt.
  - **Nick's decision (2026-08-21): a scoped override in the cascade, not a widened access rule.**
    `delete: () => false` **stays exactly as written** on both collections and is correct for all
    normal use: nobody, not even an admin, may delete one of those rows through the normal API.
    Neither collection file is edited by this phase. Instead `cascadeDelete` carries two documented
    `overrideAccess: true` exceptions, one per collection, each on its own call site with its own
    one-line justification comment naming the collection, in the same `outboxAuth.ts` style
    `resolvePayloadUserForDeletion` already uses for its own exemption. The justification is that
    this is a **system-mediated deletion path, not a user-initiated one**, so the standing lockdown
    does not apply to it. Explicitly rejected: changing either collection's `delete` to `ownerOnly`
    or `adminOrSelf`, which would open a user-facing delete path that neither collection wants.
  - **What this changes in the guards.** `src/lib/accountDelete.ts` now holds **three**
    `overrideAccess: true` occurrences on code lines, not one, and two of them are inside
    `cascadeDelete`. Step 3's file-wide budget goes from 1 to 3, and its cascade check can no longer
    assert a flat "zero `overrideAccess: true` inside the cascade". The replacement pins the two
    exceptions to those two named collections and requires every other cascade call site to carry an
    explicit `overrideAccess: false`, so an **omitted** option still fails on all ten calls, which is
    the whole reason AC11b exists. Full checks in Step 3.

## Steps

### Step 1: Pin the Better Auth deletion contract against the installed version

**What gets built:** nothing. This step discharges the spec's I2 constraint by reading running code,
and it comes first because every later step's shape depends on the answers.

The spec says phase 2 must confirm the installed `better-auth` exposes `user.deleteUser` with
`enabled`, `sendDeleteAccountVerification`, `beforeDelete` and `afterDelete` before building on it,
and blocks on a dependency decision if it does not.

Plan-authoring already ran this on 2026-08-21 and the answer is yes, at `better-auth@1.6.23`. Re-run
it anyway. The findings below are what to expect, not what to assume; a mismatch is a real signal.

- `POST /auth/delete-user` with `sendDeleteAccountVerification` configured writes a verification row
  `{ identifier: 'delete-account-<token>', value: session.user.id }`, mails the link, returns
  `{ success: true, message: 'Verification email sent' }`, and **deletes nothing yet**. Neither
  callback fires on this request.
- `GET /auth/delete-user/callback?token=...&callbackURL=...` calls `getSessionFromCtx` and throws
  `NOT_FOUND` without a session. **The emailed link must be opened in the same browser context that
  still holds the session cookie.** This is review advisory A4, confirmed in source. It constrains
  both the gate (Step 6) and the UI copy (Step 5).
- The callback **consumes the verification row first**, via
  `consumeVerificationValue('delete-account-<token>')`, and only then runs `beforeDelete(user,
  request)`, `deleteUser`, `deleteUserSessions`, `deleteAccounts`, clears the session cookie, runs
  `afterDelete(user, request)`, and redirects to `callbackURL`. Note that `deleteAccounts` runs on
  this path but not on the non-verification path, so using verification is what gets the `account`
  rows removed for free.
- **That ordering is what makes the emailed link single-use in the failure case too.** The token is
  already burned when the cascade runs, so a cascade that throws partway leaves the reader holding a
  dead link. Be precise about what survives, because review round 2 corrected an earlier reading of
  this: `beforeDelete` runs **before** `deleteUser`, `deleteUserSessions` and `deleteAccounts`, so a
  throw inside it leaves the Better Auth user row, the session cookie and the `account` rows entirely
  intact. The reader is **not** logged out and their account is **not** deleted; the only residue is
  that some owned Payload rows may already be gone. Better Auth turns the throw into an error
  response and there is no built-in retry, so the recovery is simply to request deletion again from
  `/account`. Step 5's sub-requirement 5a says so in the panel copy **before** the reader ever opens
  the link, because that error response is not a surface this phase can write to (see
  Clarifications).
- Both callbacks receive the full Better Auth `user` object. This is what makes the spec's mandated
  `sweepAuthArtifacts(db, user)` signature work: the BA `user` row is already gone when `afterDelete`
  fires, so an email-only signature would strand the `userId`-keyed stores.
- `callbackURL` passes through `originCheck`. Use a relative `/`.

**Verifiable output:**

```
# Read the manifest as a FILE, never as a module specifier. `require('better-auth/package.json')`
# throws ERR_PACKAGE_PATH_NOT_EXPORTED on the installed copy, because its "exports" map does not
# publish the ./package.json subpath. Confirmed against the real node_modules on 2026-08-21.
node -e "console.log(JSON.parse(require('fs').readFileSync('node_modules/better-auth/package.json')).version)"
# exit 0, prints 1.6.23 or later
grep -n "beforeDelete\|afterDelete\|sendDeleteAccountVerification\|deleteUserCallback" \
  node_modules/better-auth/dist/api/routes/update-user.mjs           # exit 0, all four present
grep -n "getSessionFromCtx" node_modules/better-auth/dist/api/routes/update-user.mjs   # exit 0
```

Paste the outputs into the Execution log. If any is absent, **stop and escalate**: the spec says
this blocks on a dependency decision (upgrade versus bespoke route) rather than silently
hand-rolling the cascade.

**Files touched:** none (verification only).

### Step 2: Widen the mail transport for the deletion email

**What gets built:** `src/lib/authEmail.ts` currently types `AuthMailKind` as
`'magic-link' | 'otp'`, so the deletion mail has no legal kind. Widen it with a third kind and its
copy. The provider-agnostic transport underneath, `sendMail` in `src/lib/mailer.ts`, does not
change: swapping providers stays an env change, never a code change.

This is review advisory A5. Spec B3 says the deletion mail goes "through the existing mail transport
in `src/lib/authEmail.ts`", and that file's exported type would have rejected it.

The copy states plainly that the link permanently deletes the account and that it must be opened
**in this browser**, per Step 1's session finding. **No em-dash in it.**

**Verifiable output:**

```
grep -q "delete" src/lib/authEmail.ts && pnpm typecheck    # exit 0

# No em-dash in the new copy. Written as a NEGATED -q, not `grep -c`: grep exits 1
# on zero matches, so a `grep -c` form prints 0 on a true pass while exiting 1, and
# a harness reading the exit code would score a correct file as a failure.
! grep -q "$(printf '—')" src/lib/authEmail.ts    # exit 0
```

**Files touched:** `src/lib/authEmail.ts`.

### Step 3: Build `accountDelete.ts` and its structure guards

**What gets built:** `src/lib/accountDelete.ts`, exporting **exactly three** top-level functions,
each declared `export const <name> = async (...) => { ... }` with its closing brace in column 0, and
using `//` line comments only. The declaration form is mandated because the checks key on it, and a
block comment would evade the line-wise comment strip.

- `resolvePayloadUserForDeletion(payload, email)`: the ONE bootstrap lookup. Finds the Payload
  `users` doc by the Better Auth session's lowercased email, same normalization as
  `ensurePayloadUser`, with `overrideAccess: true` **by design**. It carries an
  `outboxAuth.ts`-style comment saying why. Its body contains that lookup and nothing else.
- `cascadeDelete(payload, actingUser)`: every Payload call after resolution. The nine owner-scoped
  deletes (ApiTokens, CaptureTemplates, DotsSeen, Folders, ItemStates, OpmlImports, RefreshOutcomes,
  Saves, Subscriptions) and the `users` doc delete, each through the Local API with the resolved
  user threaded. Eight of those ten carry `overrideAccess: false` set explicitly. The other two,
  DotsSeen and RefreshOutcomes, carry a documented `overrideAccess: true`, for the reason set out
  under "The DotsSeen and RefreshOutcomes exception" below.
- `sweepAuthArtifacts(db, user)`: the Mongo-layer `afterDelete` sweep over `passkey`, `verification`,
  `authOtpCounters` and `waitlist`, and nothing else.

`overrideAccess` must be written explicitly on every cascade call, whichever value it takes. Payload
defaults it to `true` when the option is absent
(`node_modules/payload/dist/collections/operations/local/delete.js`), so an omitted option is a
silent privilege escalation, and AC11b's count invariant exists to catch exactly that. An omission
is `undefined`, which is neither `false` nor `true`, so it fails on the two exception calls below
just as it fails on the other eight.

**The DotsSeen and RefreshOutcomes exception (amended 2026-08-21, after a real defect).** The spec's
B4 says *"Owned-collection deletes need no access change: they are `ownerOnly` already"*. That is
true of seven of the nine and false of two. `src/collections/DotsSeen.ts` and
`src/collections/RefreshOutcomes.ts` both declare `delete: () => false`, which is closed to
**everyone**, an admin included; only their `read` is `ownerOnly`. A cascade delete against either
with `overrideAccess: false` therefore throws Forbidden, and Payload evaluates delete access
**before** it matches any document (`node_modules/payload/dist/collections/operations/delete.js`
calls `executeAccess` ahead of `payload.db.find`, and `executeAccess` throws `Forbidden` on a false
result), so it throws even when the user owns no rows in that collection. Account deletion aborts
partway through, for every account, every time. Found by running `--case=cascade` at Step 6, not by
reading.

**Nick's decision (2026-08-21): a scoped override in the cascade, not a widened access rule.**
`delete: () => false` stays exactly as written on both collections and is correct for all normal
use. Neither collection file is edited by this phase, and nothing about the normal API changes.
Build the exception like this:

- Keep the seven collections whose `delete` access really is `ownerOnly` (`api-tokens`,
  `capture-templates`, `folders`, `item-states`, `opml-imports`, `saves`, `subscriptions`) in the
  existing loop over a module-level constant, with `overrideAccess: false` written once. Rename that
  constant so it states what the list now is, for example `OWNER_DELETABLE_COLLECTIONS`, and take
  `dots-seen` and `refresh-outcomes` out of it.
- Give `dots-seen` and `refresh-outcomes` **one explicit `payload.delete({ ... })` call site each**,
  with the slug written as a literal `collection: 'dots-seen'` / `collection: 'refresh-outcomes'`,
  the acting user still threaded, `overrideAccess: true` **on its own line**, and directly above the
  call a one-line `//` comment naming that collection, its `delete: () => false` rule, and why this
  path is exempt. The justification is the `outboxAuth.ts` one that
  `resolvePayloadUserForDeletion` already carries, adapted: this is a **system-mediated deletion
  path, not a user-initiated one**, so the standing lockdown does not apply to it. One comment per
  call, naming its own collection, so neither exception can be read as covering the other.
- Keep both exception deletes among the owned-collection deletes and **before** the `users` doc, so
  spec D2's crash-biased ordering still holds, and keep the `users` doc delete last with
  `overrideAccess: false`.
- Inside each call object write the keys in the existing order, `collection` first and
  `overrideAccess` last. The structure checks key on that order, the same way the declaration form
  is mandated above.
- Update the module's header comment. It currently says `resolvePayloadUserForDeletion` is "the only
  place in this module allowed to use `overrideAccess: true`", which this amendment makes false.

That leaves `cascadeDelete` with **four textual call sites** (the seven-slug loop, `dots-seen`,
`refresh-outcomes`, `users`) making **ten runtime delete calls**, and the module with **three**
`overrideAccess: true` occurrences on code lines: the bootstrap's one, plus these two. The checks
below are written against exactly that shape.

The Waitlist row is **not** in `cascadeDelete`. It rides the sweep, because it is keyed by `email`
with no `user` field, its access is admin-only in every operation, and a reader-as-acting-user
Payload delete against it would throw Forbidden. That is the defect class review round 3 caught, and
the DotsSeen and RefreshOutcomes exception above is the same class again, caught later and by a real
run rather than by reading: an owned-looking collection whose access rule does not permit the
reader-as-acting-user delete the cascade assumes.

Ordering inside the cascade is crash-biased and deliberate (spec D2): owned collections first,
Payload `users` doc second, Better Auth identity last. If the operation dies partway, the worst
residue is a BA identity whose next sign-in recreates a fresh empty Payload user via
`ensurePayloadUser`. The reverse order could let a surviving Payload doc be re-adopted by email with
its data intact, silently undoing the deletion. Every delete is idempotent: a zero-match delete is
success, so a retry completes a partial run.

`src/lib/accountDelete.test.ts` carries both structure guards' behavioral halves:

- AC11a: a fake payload handle records **every** method call. The bootstrap run's trace is exactly
  one `find`, against `users`, with `overrideAccess === true` and a where clause on the lowercased
  fixture email, and **zero calls of any other kind**. A destructive call hiding inside the
  bootstrap fails this even if a grep misses its spelling.
- AC11b: the fake handle records every `delete` from a `cascadeDelete` run, all ten of them. Every
  one of the nine slugs plus `users` received a delete; every options object's `user` **is** the
  fixture acting user; and the deletes target that user's id. `overrideAccess` is asserted on **all
  ten** by **strict equality**, but the expected value is now per-collection: `dots-seen` and
  `refresh-outcomes` must be `true`, the other eight must be `false`. Strict equality is what keeps
  an omission failing on **every one of the ten, the two exceptions included**, because an omitted
  option records `undefined`, which is neither `true` nor `false`. Assert the exception set itself
  too, so it cannot quietly grow: exactly two recorded calls have `overrideAccess === true`, and
  their slugs are exactly `dots-seen` and `refresh-outcomes`.
- The third export's guard: a `sweepAuthArtifacts` run against a fake db handle targets exactly
  `passkey`, `verification`, `authOtpCounters`, `waitlist` and nothing else, and every `deleteMany`
  filter references the correct identifying key for that store. **Never an unscoped `{}`.**

Do not add a "the sweep touches no payload handle" assertion. Round 4 tried it and it was vacuous:
the function never receives the fake handle, so the trace read empty for correct and broken sweeps
alike, and the structural claim behind it was false anyway, since any function can obtain a handle
via `getPayload({ config })`, the idiom `src/lib/auth.ts` itself uses.

**Verifiable output:**

```
test "$(grep -c '^export' src/lib/accountDelete.ts)" -eq 3 \
  && grep -q '^export const resolvePayloadUserForDeletion' src/lib/accountDelete.ts \
  && grep -q '^export const cascadeDelete' src/lib/accountDelete.ts \
  && grep -q '^export const sweepAuthArtifacts' src/lib/accountDelete.ts    # exit 0

# AC11a: the bootstrap's own exemption, plus the module-wide budget for the option.
# The budget is THREE code-line occurrences, not one (amended 2026-08-21): the
# bootstrap's, and the dots-seen and refresh-outcomes exceptions inside cascadeDelete.
# The next two blocks pin the other two to their own named call sites, so between the
# three blocks every occurrence is accounted for and a stray fourth fails here.
B=$(awk '/^export const resolvePayloadUserForDeletion/,/^}/' src/lib/accountDelete.ts | grep -v '^[[:space:]]*//') \
  && echo "$B" | grep -q "overrideAccess: true" \
  && ! echo "$B" | grep -qE '\.delete\(|\.update\(|\.create\(' \
  && test "$(grep -v '^[[:space:]]*//' src/lib/accountDelete.ts | grep -c "overrideAccess: true")" -eq 3    # exit 0

# AC11b, part 1: the cascade's option budget. C counts delete call SITES in the window
# (four sites for ten runtime deletes: the seven-slug loop, dots-seen, refresh-outcomes,
# users). Exactly two sites carry the exception, and every remaining site must carry an
# explicit `overrideAccess: false`, which is what C - T == O asserts. This replaces the
# old flat "no overrideAccess: true in the cascade", which the exception makes
# unsatisfiable. It still catches an OMITTED option, the case AC11b exists for: an
# omission lowers O without lowering C, on any of the four sites, exception sites
# included. It also catches a NON-exception site flipped to true, which raises T.
K=$(awk '/^export const cascadeDelete/,/^}/' src/lib/accountDelete.ts | grep -v '^[[:space:]]*//'); \
  C=$(echo "$K" | grep -c "collection:"); T=$(echo "$K" | grep -c "overrideAccess: true"); \
  O=$(echo "$K" | grep -c "overrideAccess: false"); \
  test "$C" -gt 0 && test "$T" -eq 2 && test "$O" -gt 0 && test "$((C - T))" -eq "$O"    # exit 0

# AC11b, part 2: those two exceptions are those two collections and nothing else. Each
# awk window runs from the literal `collection: '<slug>'` line to the `})` that closes
# that call, which is why the call object writes `collection` first and `overrideAccess`
# last. Comment lines are stripped BEFORE the window is cut, so a justification comment
# mentioning the option cannot satisfy the grep. A `true` that moved to any other call
# site leaves one of these windows without one, and part 1's T count still reads 2, so
# this block is the one that catches it.
S=$(grep -v '^[[:space:]]*//' src/lib/accountDelete.ts) \
  && echo "$S" | awk "/collection: 'dots-seen'/,/\}\)/" | grep -q "overrideAccess: true" \
  && echo "$S" | awk "/collection: 'refresh-outcomes'/,/\}\)/" | grep -q "overrideAccess: true"    # exit 0

pnpm vitest run src/lib/accountDelete.test.ts    # exit 0
```

The spec records these checks as already adversarially mutation-tested twice against synthetic
modules, with eight recorded outcomes. The amended cascade checks were re-tested during this
amendment against a synthetic module carrying the shape above: correct shape reads `C=4 T=2 O=2` and
passes; the loop call's `overrideAccess: false` omitted reads `O=1` and fails; `dots-seen`'s
`overrideAccess: true` omitted reads `T=1` and fails; the loop call flipped to `true` reads `T=3`
and fails; the `users` call's option omitted reads `O=1` and fails.

Re-run at least these three killers against the **real** module, each of which must fail **both**
halves, the shell check and the vitest case:

1. the bootstrap with `overrideAccess: false` must fail 11a;
2. one of the eight non-exception cascade calls with the option omitted must fail 11b;
3. **one of the two exception calls with the option omitted must fail 11b.** This one is new with
   the amendment and it is the one that proves the exception did not open a hole. An omission there
   records `undefined`, not `true`, so it must fail exactly as loudly as case 2 does.

**Files touched:** `src/lib/accountDelete.ts` (new), `src/lib/accountDelete.test.ts` (new).

### Step 4: Widen `Users.delete`, and wire Better Auth to the module

**External dependency:** none. Round 1 listed Docker and a dev server here for the sake of a `curl`
that turned out to prove nothing; the replacement check is static, so this step runs against the
source tree alone. The running app comes back at Step 5.

**What gets built:** two small changes and nothing else.

In `src/collections/Users/index.ts`, `delete: isAdmin` becomes `delete: adminOrSelf`. `adminOrSelf`
is already imported in that file. This is the epic's one privilege widening, which is why AC23
exists to assert the negative case rather than assume it.

In `src/lib/auth.ts`, the `betterAuth({ ... })` config gains `user.deleteUser` with `enabled: true`,
`sendDeleteAccountVerification` routed through Step 2's widened `sendAuthEmail`, `beforeDelete`
running the cascade, and `afterDelete` running the sweep. **Both callbacks stay thin**: they resolve
and delegate to `accountDelete.ts`, which is what keeps the deletion logic unit-addressable and
gives AC11 a scoped audit target.

`beforeDelete` receives the BA user, so it calls `resolvePayloadUserForDeletion` and then
`cascadeDelete`. `afterDelete` receives the same object and passes it whole to `sweepAuthArtifacts`,
per Step 1's finding that the BA `user` row is already gone by then.

No new `app-*.ts` route is created. Enabling `deleteUser` activates Better Auth's own endpoints under
the existing `/auth/*` mount (`src/app/auth.$.ts`); spec A1 is explicit that the one new HTTP
surface is Better Auth's, not ours.

`src/lib/auth.ts` is **finished at this step.** Round 1's plan left a `try`/`catch` inside
`beforeDelete` for Step 5 to add; round 2 descoped that (see Clarifications), so nothing in Step 5
comes back to this file.

**Verifiable output:**

```
grep -q "delete: adminOrSelf" src/collections/Users/index.ts    # exit 0

# The deleteUser config block actually carries all four keys, and the callbacks delegate
# to accountDelete.ts. A fixed line window, not an awk brace range: `deleteUser` sits two
# levels inside the betterAuth object literal, where the closing brace column is a
# formatting accident. The window also has to be wide enough to hold four callback bodies.
D=$(grep -A 40 "deleteUser:" src/lib/auth.ts | grep -v '^[[:space:]]*//') \
  && echo "$D" | grep -q "enabled: true" \
  && echo "$D" | grep -q "sendDeleteAccountVerification" \
  && echo "$D" | grep -q "beforeDelete" \
  && echo "$D" | grep -q "afterDelete"    # exit 0

grep -q "accountDelete" src/lib/auth.ts    # exit 0
```

**This is a structure check, not a behavior check, and that is deliberate.** It is the same species
as AC11a and AC11b: it pins that the config exists and has the right shape, so a later behavioral
failure has a named cause rather than a mystery. **The real proof that deletion works end to end is
Steps 6 and 7**, where the gate drives a real authenticated browser session through the emailed link
and reads the resulting database state. Do not read a gap here as a gap in the proof; that confusion
is the one this file's "Read this before writing any check in this phase" section exists to prevent.

**Do not substitute an unauthenticated `curl` for this.** Round 1's plan asserted that
`curl -X POST http://localhost:3001/auth/delete-user` returning anything other than 404 proves the
feature is enabled. It proves nothing. The route is declared `use: [sensitiveSessionMiddleware]`
(`node_modules/better-auth/dist/api/routes/update-user.mjs`, symbol `deleteUser`), and that
middleware throws `UNAUTHORIZED` unconditionally for a request with no session
(`node_modules/better-auth/dist/api/routes/session.mjs`, symbol `sensitiveSessionMiddleware`).
The handler's own `if (!options.user?.deleteUser?.enabled) throw NOT_FOUND` line never runs. An
unauthenticated curl therefore returns 401, or 415 if the body media type is rejected first, whether
the feature is configured correctly, configured with `enabled: false`, or not configured at all. The
check could not distinguish a correct implementation from a broken one.

Polarity of the replacement was verified during plan authoring on 2026-08-21, against the real
pre-implementation `src/lib/auth.ts`: it exits **1** today, because the config does not exist yet,
which is the correct and expected result before Step 4 runs. Two mutations of a synthetic correct
config (`enabled: true` flipped to `false`; the `afterDelete` key removed) each exit 1 as well, so
the check is not passing on its own shape.

**Files touched:** `src/collections/Users/index.ts`, `src/lib/auth.ts`.

### Step 5: The account panel's delete section, and the confirmation gate

**External dependency:** Docker compose up, detached dev server on `:3001`, Mailpit.

**What gets built, first:** `scripts/gate-account-delete.mjs`, the gate five acceptance criteria
share. Because they share one command, **the gate is built with per-criterion attribution from the
start**, which is review advisory A1's fix and a standing requirement of this phase:

- The script accepts `--case=<name>`, repeatable, defaulting to all cases when omitted. Cases:
  `confirm` (AC14), `cascade` (AC12), `identity` (AC13), `session` (AC15), `isolation` (AC11c),
  `privilege` (AC23).
- **Every assertion message is prefixed with its owning criterion**, for example
  `ok: [AC12] saves: 3 rows before, 0 after` and
  `FAIL: [AC11c] passkey: user B had 1 row before, 0 after (collateral deletion)`.
- The failure summary groups counts by criterion and prints them before exiting non-zero, so
  `gate-account-delete: 2 failure(s) [AC11c x1, AC13 x1]` attributes a red run without reading the
  log.
- Fixtures register through `onExitCleanupFixtures` (`scripts/_fixture-cleanup.mjs`), as the
  existing gates do, and the Mongo URL comes from `scripts/lib/mongo-url.mjs` so a lane sweep does
  not clear the wrong database.

Model the harness on `scripts/gate-token-ux.mjs`: Playwright plus a direct Mongo client, an
`otpLogin` helper driving the real `/login` flow and reading the code out of the Mailpit API.

**What gets built, second:** the delete section in `src/app/_frontend/AccountPanel.tsx`. A
destructive control gated by an in-app armed confirmation, following the `tokenCloseArmed` two-step
precedent in `reader.tsx`. Arming reveals the irreversibility; confirming calls
`authClient.deleteUser({ callbackURL: '/' })` and tells the user to check their email **and to open
the link in this browser** (Step 1's session constraint, review advisory A4). Dismissing the armed
state does nothing server-side.

Both renderings of the panel get this: the standalone `/account` route and the in-reader main-pane
entry, because they share the `sections` fragment.

**Sub-requirement 5a: pre-click reassurance copy in the panel.** Step 1 established that
`/auth/delete-user/callback` consumes the single-use verification row **before** it runs the cascade.
So if the cascade throws partway, for example on a transient Mongo error during one of the ten
Payload deletes, the request fails on the server and the emailed link is already spent. What the
reader actually gets is an opaque error response. Their account and session are in fact untouched,
because `beforeDelete` runs before `deleteUser` and `deleteUserSessions`, but nothing on screen tells
them that, and they have no way to tell a failed deletion from a completed one.

Nick's decision (2026-08-21, revised after review-plan round 2): **one piece of copy, in the panel,
before the link is ever clicked.** No admin log row, no server-side flag, no operator alert. And
**nothing on the callback**: round 2 confirmed there is no callback page to render on, and that a
throw from `beforeDelete` leaves the account and session intact anyway. The full reasoning is under
Clarifications. Build it like this:

- Define the sentence once as a module-level `export const DELETE_RETRY_NOTE` in
  `src/app/_frontend/AccountPanel.tsx` itself. It has exactly one render site now, so a separate
  `src/lib/accountDeleteCopy.ts` module would buy nothing, and it must not go in
  `src/lib/accountDelete.ts` because Step 3's AC11a check pins that module at exactly three exports.
  Exporting it rather than keeping it local is what lets the gate match the real string instead of a
  retyped one.
- The copy says three things and nothing more: **if something goes wrong after you click the link**,
  your account will still be here, you can delete it again from `/account`, and **doing that is
  safe**. It is safe because spec D2 makes every delete idempotent, so re-running the cascade against
  rows that are already gone is a no-op. Write it in the future conditional, not the past tense: the
  reader is reading this *before* anything has failed. Say the safety part plainly, so they are not
  afraid to press the button a second time. **No em-dash in it.**
- The delete section renders it as part of the confirmation panel, from the armed state onward and
  alongside the check-your-email instruction, so the reader has read it before they ever open the
  link. That is the only place it appears.

The `confirm` case asserts the destructive control is inert until the armed confirmation completes,
and that dismissing the armed state leaves every row count unchanged. It also asserts sub-requirement
5a's copy, per the extra assertions listed below.

**Verifiable output:**

```
BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs --case=confirm
# exit 0, every assertion prefixed [AC14]

# Sub-requirement 5a: the sentence exists as one exported constant in the panel, names the
# recovery route, and states the retry is safe. One file, one render site: there is
# deliberately no second surface to cross-check against (see Clarifications).
#
# SCOPED to the constant, not the whole file, and comment lines stripped. AccountPanel.tsx
# already contains the literal "/account" twice today, both inside `//` comments about the
# standalone route. A whole-file `grep -q "/account"` would therefore pass on a copy string
# that never names the route at all. Verified against the real file on 2026-08-21.
N=$(grep -A 4 "export const DELETE_RETRY_NOTE" src/app/_frontend/AccountPanel.tsx \
      | grep -v '^[[:space:]]*//') \
  && echo "$N" | grep -q "/account" \
  && echo "$N" | grep -qi "safe"    # exit 0

# No em-dash in any of the panel's CODE lines, which covers the delete section's new
# strings without scoping to one constant. Comment lines MUST be stripped first: the file
# already carries five em-dashes today, all inside `//` comments (the header block, and
# four inline notes). A whole-file form exits 1 on the untouched file and would fail this
# step for a pre-existing reason that has nothing to do with the new copy. Confirmed
# against the real file on 2026-08-21: whole-file exits 1, comment-stripped exits 0.
# Negated -q, not `grep -c`, for the reason Step 2 gives.
! grep -v '^[[:space:]]*//' src/app/_frontend/AccountPanel.tsx \
    | grep -q "$(printf '—')"    # exit 0
```

Note what is **not** here any more, so a later round does not re-add it: there is no
`ACCOUNT_DELETE_RETRY_COPY` module, no `grep` for it in `src/lib/auth.ts`, and no windowed check that
`beforeDelete` has a `catch` reaching for it. Round 1 specified all three; round 2 established that
better-call converts a non-`APIError` throw into a **null-bodied 500**, so the rethrown sentence
reaches no one, and that the whole failure surface it was written for does not exist. Re-adding those
greps would pin a mechanism that cannot work.

`--case=confirm` gains two assertions for 5a, both prefixed `[AC14]` like the rest of the case: with
the armed confirmation on screen, the panel's rendered text contains the reassurance sentence, and
that text contains no em-dash. The gate matches the **real** string, not a retyped copy: it reads the
`DELETE_RETRY_NOTE` literal out of `src/app/_frontend/AccountPanel.tsx` with `readFileSync` at run
time, because a `.mjs` gate cannot import a `.tsx` module under plain node. For that extraction to be
one regex rather than a parser, **write the constant as a single quoted string literal, not a `+`
concatenation and not a template with interpolation.** The `grep -A 4` window above assumes the same
shape. If the sentence is long enough that the formatter wants to wrap it, let the line be long.

Capture the exit code directly, not through a pipe or an `if` wrapper. `BASE_URL` is written out on
every gate line in this file on purpose: the default points at `:3000`, which is a sibling worktree.

Mutation control, run and recorded: remove the armed step so the button deletes on first click, and
confirm `--case=confirm` fails. An armed-confirmation assertion that passes against an unarmed
button is proving nothing.

Second mutation control for 5a, run and recorded: keep `DELETE_RETRY_NOTE` defined and exported but
stop rendering it in the panel, then confirm `--case=confirm` fails on the copy assertion
specifically. This is the control that matters most now that 5a is a single-surface requirement: the
grep above would still pass on a constant that is declared and never rendered, so the browser
assertion is the only thing standing between "the sentence exists in the source" and "the reader
actually sees it".

**Files touched:** `scripts/gate-account-delete.mjs` (new), `src/app/_frontend/AccountPanel.tsx`.
`src/lib/auth.ts` is **not** touched by this step; round 1 had 5a reach back into it and round 2
descoped that.

### Step 6: Prove the deletion happy path end to end

**External dependency:** Docker compose up, detached dev server on `:3001`, Mailpit.

**What gets built:** three more cases in `scripts/gate-account-delete.mjs`.

The fixture user must be **populated before deletion and populated through real paths**, not
inserted straight into Mongo. A store asserted gone must actually have held rows, or "zero before,
zero after" reads as a pass when it is an unpopulated-fixture failure. Concretely: sign the fixture
in through OTP (which creates `user`, `session`, `verification` and `authOtpCounters` rows), create
an API token, subscribe to a feed, save an item, mark something read, create a folder, create a
capture template, and seed a `waitlist` row for the same email. Record the before-counts and assert
they are non-zero **as their own assertions**, not as setup.

Use a **mixed-case fixture email**. A lowercase-only fixture hides normalization failures in the
email-keyed stores, and normalization is exactly where this cascade can silently miss.

- `--case=cascade` (AC12): after deletion, zero remaining docs for that user id in each of the nine
  owner-scoped collections; the `waitlist` row matched by the deleted email is gone; and Feeds,
  Items and Domains counts are **unchanged**, proving shared data was not touched.
- `--case=identity` (AC13): the Better Auth `user`, `session`, `account`, `verification` and
  `passkey` stores hold no rows for the deleted user, **each matched by that store's actual
  identifying key**, and the Payload `users` doc is gone. Email is only the key where the schema has
  one. `session`, `account` and `passkey` key on `userId`.
- `--case=session` (AC15): after deletion, `GET /api/users/me` no longer returns the user, and a
  fresh `/login` pass with the same email (with `REGISTRATION_OPEN` unset, so open by default per
  `src/app/auth-meta.ts`) registers a brand-new account with no prior data.

**The `verification` store needs a decision recorded, not a guess.** Plan-authoring read the real
schemas on 2026-08-21:

- this app's deletion row is `{ identifier: 'delete-account-<token>', value: <BA user id> }`, and
  the callback consumes it, so it is normally already gone;
- email-OTP rows carry the lowercased email inside `identifier`, via
  `toOTPIdentifier('email-verification', email)`;
- **magic-link rows key on the stored random token alone and carry neither the email nor the user
  id.** They cannot be matched to a departed user by any filter.

So the sweep matches `verification` by `value === user.id` and by the OTP identifier form, and
magic-link rows are left to expire. Record that residue honestly in the module's comment and in the
Execution log. Do not paper over it with an unscoped filter: an unscoped `deleteMany({})` would
delete other users' rows and Step 7 exists to catch precisely that.

**This step is where the DotsSeen and RefreshOutcomes access defect surfaced (2026-08-21), and its
fix lands in Step 3's module, not here.** The first real run of
`--case=cascade --case=identity --case=session` failed with 22 failures because `cascadeDelete` threw
Forbidden on those two collections; the amended Step 3 is the fix, and this step's cases are
unchanged in shape by it. Nothing structural moves here: `--case=cascade` still asserts zero
remaining docs in all nine owner-scoped collections after deletion, `dots-seen` and
`refresh-outcomes` included, and it is exactly the case that catches a regression in the exception.
Two things to be deliberate about while re-running it:

- **The exception path is exercised even when those two stores start empty.** Payload evaluates
  delete access before matching any document (`node_modules/payload/dist/collections/operations/delete.js`,
  which calls `executeAccess` ahead of `payload.db.find`), so a zero-match delete against a
  `delete: () => false` collection still throws. `--case=cascade` therefore fails on a regression
  here whatever the fixture holds, which is why this defect could not hide.
- **The standing non-vacuity rule still applies to the after-counts.** A store asserted gone must
  have held rows, so populate both through real paths where practical: a reader view produces the
  `dots-seen` baseline row, a feed refresh produces the `refresh-outcomes` row. Where a real path
  cannot produce one inside the gate's runtime, record that honestly in the Execution log and lean
  on the point above rather than reporting a hollow "zero before, zero after" as a pass.

**Verifiable output:**

```
BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs \
  --case=cascade --case=identity --case=session
# exit 0; assertions prefixed [AC12], [AC13], [AC15]; before-counts asserted non-zero
```

**Files touched:** `scripts/gate-account-delete.mjs`, and `src/lib/accountDelete.ts` if the real
schemas or the real access rules force a correction. Both happened: `verification`'s filter, and the
two `delete: () => false` collections whose exception the amended Step 3 specifies. Neither
`src/collections/DotsSeen.ts` nor `src/collections/RefreshOutcomes.ts` is touched, by decision.

### Step 7: Prove isolation and the privilege boundary

**External dependency:** Docker compose up, detached dev server on `:3001`, Mailpit.

**What gets built:** the two cases that carry this phase's actual security weight.

`--case=isolation` (AC11c) is **the proof of the AC11 family's property**, and the only one. Two
fixture users, A and B, both populated through the real paths of Step 6, in every store the sweep
and cascade touch. Delete A. Then assert, per store, both halves:

- **the gone half:** every row of A's is gone, matched by that store's real key;
- **the intact half:** every row of B's is still there, by count and by identity.

Both halves are non-vacuous by construction: the before-counts for **both** users are asserted
non-zero as their own assertions first. A store where B had zero rows to begin with cannot testify
that B's rows survived.

The spec deliberately does not pre-specify the fixture population or the per-store matching key
here, and says why: three successive attempts to pin the mechanics at spec level each produced a
differently-hollow check. The shape is this phase's responsibility and is judged at review-code
against the real code and the real output. What is not negotiable is the invariant: A's rows gone,
B's rows intact, per store, real schema keys, real database, no mocks.

`--case=privilege` (AC23) asserts the widening grants self-deletion and nothing else: with reader
A's session, `DELETE /api/users/<idB>` returns **403**, reader B's `users` doc and owned rows are
unchanged, and B can still sign in after A's own deletion completes.

**Verifiable output:**

```
BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs --case=isolation --case=privilege
# exit 0; assertions prefixed [AC11c] and [AC23]; both users' before-counts asserted non-zero

BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs
# exit 0; all six cases in one run, which is the form the phase-close checklist uses
```

**Mutation controls, all four run and recorded.** The spec already executed this shape against a
throwaway local database on 2026-08-21 with these outcomes, so a run that does not reproduce them
means the gate is weaker than the spec's prototype:

| Mutation | Must fail at |
|----------|--------------|
| Sweep uses an unscoped `deleteMany({})` | the intact half (B's rows destroyed) |
| Sweep does not lowercase the email before matching | the gone half (A's rows survive) |
| Sweep filters on the wrong row | the gone half |
| Cascade runs against the wrong user id | the gone half, and the intact half |

**Files touched:** `scripts/gate-account-delete.mjs`.

### Step 8: Phase close

**What gets built:** nothing.

**Verifiable output:**

```
pnpm test                                      # exit 0, count above phase 1's closing number
pnpm typecheck                                 # exit 0

MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-5 pnpm generate:types \
  && git diff --exit-code src/payload-types.ts    # exit 0 (AC16, owned by this phase)

BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs    # exit 0, all six cases
BASE_URL=http://localhost:3001 node scripts/gate-tokens.mjs \
  && BASE_URL=http://localhost:3001 node scripts/gate-token-ux.mjs    # exit 0, phase 1 not regressed
```

AC16 is owned here because this phase carries the epic's only collection-level change. The
`Users.delete` access change alters no field, so the expected result is a **clean**
`git diff --exit-code`. If the diff is non-empty, the regenerated types are committed as part of
this phase rather than left to drift: after a version bump, a stale `payload-types.ts` once kept
`tsc` and 1073 tests green while the app threw at boot.

The `MONGODB_URL=` prefix is mandatory. Without it the config falls back to Postgres and rewrites
`id: string` to `id: number` across every collection. Recover with
`git checkout src/payload-types.ts`.

**Files touched:** `src/payload-types.ts`, only if the regeneration legitimately produces a diff.

## Traceability

| Spec AC | Proven by |
|---------|-----------|
| AC11a | Step 3 (scoped awk on the bootstrap, plus the zero-non-`find` trace case) |
| AC11b | Step 3 (the `C - T == O` count invariant with `T` pinned at the two named exception call sites, plus the per-collection strict-equality options assertions over all ten recorded deletes) |
| AC11c | Step 7 (`--case=isolation`, two users, real data, both halves non-vacuous) |
| AC12 | Step 6 (`--case=cascade`) |
| AC13 | Step 6 (`--case=identity`) |
| AC14 | Step 5 (`--case=confirm`, including sub-requirement 5a's two panel-copy assertions) |
| AC15 | Step 6 (`--case=session`) |
| AC16 | Step 8 (`generate:types` plus `git diff --exit-code`) |
| AC23 | Step 7 (`--case=privilege`) |

Step 1, Step 2 and Step 4 close no criterion directly. Step 1 discharges the spec's I2 constraint,
Step 2 removes the type barrier that would block the deletion email, and Step 4 makes the deletion
endpoint exist at all. Each is a prerequisite whose absence makes a later step's gate unrunnable
rather than merely unproven.

Sub-requirement 5a closes no criterion of its own either. It is a recovery-UX decision taken during
review-plan round 1, halved in round 2, and recorded under Clarifications; it rides AC14's gate case
because that is the case that already drives the panel through the armed confirmation, and adding a
seventh case for two copy assertions would buy nothing. Since round 2 it is a **single-surface**
requirement: panel copy only, nothing on the callback.

## Risks

| Risk | Fallback |
|------|----------|
| The installed Better Auth does not expose the callbacks the spec assumes. | Step 1 catches it before any code is written, and the spec says to **stop and escalate** for a dependency decision (upgrade versus bespoke route), not to hand-roll the cascade. Verified as present at 1.6.23 during plan authoring, so this is a guard, not an expectation. |
| The emailed deletion link is opened in a context without the session and 404s. | Known and confirmed in source (Step 1). The gate opens the link in the same browser context; the UI copy tells the user to do the same. If a real user hits it anyway, they re-arm and request a new link; the verification row expires on its own after 24 hours by default. |
| Magic-link `verification` rows cannot be matched to the departed user. | Accepted and recorded, not swept. Those rows carry a random token and nothing else, and they expire. The alternative, a broad filter, would delete other users' rows and is exactly what `--case=isolation` fails on. |
| A partial cascade leaves the account half-deleted. | Spec D2's ordering makes the residue benign: owned rows first, Payload user second, BA identity last, so the worst case is a BA identity whose next sign-in makes a fresh empty Payload user. Every delete is idempotent, so a retry completes the run. |
| The cascade throws mid-run and the emailed link is already spent, so the reader cannot retry that link. | Confirmed in source at Step 1: the callback consumes the verification row before `beforeDelete`. Smaller than it looks, also confirmed in source: `beforeDelete` runs before `deleteUser` and `deleteUserSessions`, so the reader keeps both their account and their session and can just request deletion again from `/account`. Step 5's sub-requirement 5a says exactly that in the confirmation panel, **before** the link is ever clicked, and says the retry is safe. Panel copy only. No callback-side copy (round 2: there is no callback page, and a rethrow yields a null-bodied 500), no admin log, no flag. Decided by Nick 2026-08-21, revised the same day after round 2, recorded under Clarifications. |
| A gate passes against a sibling worktree's app on `:3000`. | Every app-facing command in this file names `:3001`, and every gate invocation sets `BASE_URL` explicitly. A green suite run against the wrong port and database looks exactly like a correct one, which is why the port is stated once at the top and never defaulted. |
| The `adminOrSelf` widening lets one reader delete another. | `--case=privilege` asserts the 403 and B's untouched rows. This is the epic's one privilege widening, which is why the negative case is asserted rather than assumed. |
| The cascade's two `overrideAccess: true` exceptions are read as a licence to add more, or hide an omitted option. | The exceptions are pinned three ways, not described: the module-wide budget is exactly 3, the cascade's count is exactly 2, and each of the two is required inside an awk window cut at `collection: 'dots-seen'` and `collection: 'refresh-outcomes'`. Every other cascade call site must still carry an explicit `overrideAccess: false` (`C - T == O`), and the vitest half asserts all ten recorded calls by strict equality, so an omission records `undefined` and fails on the exception calls too. A third mutation killer was added to Step 3 for exactly that case. Decided by Nick 2026-08-21 after the defect was found at Step 6; recorded under Clarifications. |
| The two collections' `delete: () => false` gets "fixed" by widening it instead. | Explicitly rejected. The standing rule is correct and stays: nobody, admin included, may delete a `dots-seen` or `refresh-outcomes` row through the normal API. Widening it would open a user-facing delete path neither collection wants, to serve one system-mediated path. Neither collection file is in any step's `Files touched`, so a diff that edits them is out of scope by construction. |
| A structure-guard gap is mistaken for a proof gap in review. | Stated at the top of this file and in the spec: AC11a and AC11b are guardrails, AC11c is the proof. Five rounds were spent learning this. Do not add mock assertions in response to such a finding. |
| A gate assertion names a store without pinning a constraint on it. | The recurring defect class of this whole family. Every assertion in this gate states a before-count and an after-count, and the before-counts are themselves assertions. |
| `reader.tsx` or `AccountPanel.tsx` is refactored by a sibling worktree mid-phase. | Merge `main` into this branch on a schedule. Phase 3 also edits `AccountPanel.tsx`, which is why the phases are sequential rather than laned. |

## Verification

End-to-end checklist for the phase close. Docker up, this worktree's detached dev server on `:3001`,
Mailpit reachable. Every gate line below runs with `BASE_URL=http://localhost:3001`.

- [x] Step 1's version read and three greps recorded, `better-auth` at 1.6.23 or later, all four options present
- [x] `pnpm typecheck` exits 0 with the widened `AuthMailKind` (Step 2)
- [x] `grep -c '^export' src/lib/accountDelete.ts` is exactly 3, and the three names match (AC11a, AC11b)
- [x] AC11a's scoped awk exits 0, and the module's total code-line `overrideAccess: true` count is exactly **3** (the bootstrap's, plus `dots-seen` and `refresh-outcomes` in the cascade)
- [x] AC11b part 1 exits 0: inside `cascadeDelete`, `overrideAccess: true` appears exactly **twice**, and `C - T` equals the `overrideAccess: false` count
- [x] AC11b part 2 exits 0: the two `true` occurrences sit inside the `collection: 'dots-seen'` and `collection: 'refresh-outcomes'` call windows, comment lines stripped first
- [x] Neither `src/collections/DotsSeen.ts` nor `src/collections/RefreshOutcomes.ts` appears in the diff; both still read `delete: () => false`
- [x] `pnpm vitest run src/lib/accountDelete.test.ts` exits 0 (AC11a, AC11b behavioral halves), with `overrideAccess` asserted by strict equality on all ten recorded deletes, `true` on exactly those two slugs
- [x] All **three** structure-guard mutation killers re-run against the real module and failed correctly, the third being an **exception** call with its option omitted
- [x] `grep -q "delete: adminOrSelf" src/collections/Users/index.ts` exits 0
- [x] Step 4's `deleteUser` structure check exits 0: the config block carries `enabled: true`, `sendDeleteAccountVerification`, `beforeDelete` and `afterDelete`, and `src/lib/auth.ts` references `accountDelete`. **Not** an unauthenticated curl; `sensitiveSessionMiddleware` makes that vacuous (Step 4)
- [x] `BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs` exits 0 across all six cases, every assertion prefixed with its criterion
- [x] The failure summary format was checked by forcing one failure and reading the grouped counts
- [x] All four Step 7 mutation controls run and recorded as failing at the stated half
- [x] Sub-requirement 5a: `DELETE_RETRY_NOTE` is exported from `AccountPanel.tsx`, names `/account`, states the retry is safe, and is written in the future conditional (the reader sees it before anything has failed)
- [x] Sub-requirement 5a: `--case=confirm` asserts the sentence is actually **rendered** with the armed confirmation on screen, matched against the literal read out of the source file, and its mutation control (exported but not rendered) was run and recorded
- [x] Sub-requirement 5a: nothing was re-added on the callback side. No `ACCOUNT_DELETE_RETRY_COPY` module, no rethrow-for-copy `catch` in `beforeDelete` (descoped in round 2)
- [x] Both fixture users' before-counts asserted non-zero in every store (non-vacuity)
- [x] Fixture email is mixed-case
- [x] `BASE_URL=http://localhost:3001 node scripts/gate-tokens.mjs` and the same for `scripts/gate-token-ux.mjs` still exit 0 (no phase 1 regression)
- [x] `pnpm test` exits 0 above phase 1's closing count (standing AC22)
- [x] `MONGODB_URL=... pnpm generate:types && git diff --exit-code src/payload-types.ts` exits 0 (AC16)
- [x] No em-dash in the deletion email copy or any UI string added this phase
- [x] Nick's own captures and account were never touched by a fixture run

## Execution log

### Step 1: Pin the Better Auth deletion contract against the installed version

- Date: 2026-08-21. Run by the session directly (verification only, nothing built).
  ```
  node -e "console.log(JSON.parse(require('fs').readFileSync('node_modules/better-auth/package.json')).version)"
  # 1.6.23 — exit 0
  grep -n "beforeDelete\|afterDelete\|sendDeleteAccountVerification\|deleteUserCallback" \
    node_modules/better-auth/dist/api/routes/update-user.mjs    # all four present — exit 0
  grep -n "getSessionFromCtx" node_modules/better-auth/dist/api/routes/update-user.mjs    # exit 0
  ```
  Confirms: `better-auth@1.6.23` installed; `deleteUserCallback` calls `getSessionFromCtx` (session
  required); `beforeDelete`/`afterDelete` both wired into the callback path. Dependency decision not
  triggered, proceeding to Step 2.

### Step 2: Widen the mail transport for the deletion email

- Date: 2026-08-21. Pin: `model: "opus"`, agent id `aed15733c25dbd5d8`.
- `src/lib/authEmail.ts`: `AuthMailKind` widened from `'magic-link' | 'otp'` to
  `'magic-link' | 'otp' | 'account-delete'`. New branch mirrors the existing pattern, copy states
  the link permanently deletes the account and must be opened in the same browser that requested
  it (Step 1's session constraint), no em-dash.
- Verification (re-run independently by the session):
  ```
  grep -q "delete" src/lib/authEmail.ts && pnpm typecheck    # exit 0
  ! grep -q "$(printf '—')" src/lib/authEmail.ts             # exit 0
  ```
- Write scope check: `git status --short` shows exactly `src/lib/authEmail.ts` modified beyond the
  pre-existing dirty plan/findings docs. Matches declared `Files touched:` exactly.

### Step 3: Build `accountDelete.ts` and its structure guards

- Date: 2026-08-21. Pin: `model: "fable"` (escalated: the deletion cascade module itself), agent id
  `a7912e0d8cfaace59`.
- New `src/lib/accountDelete.ts`, exactly 3 exports: `resolvePayloadUserForDeletion` (one `find` on
  `users` by lowercased email, `overrideAccess: true` with an `outboxAuth.ts`-style comment),
  `cascadeDelete` (nine owner-scoped deletes plus `users`, each `overrideAccess: false` explicit,
  `users` last per D2's crash-bias ordering), `sweepAuthArtifacts` (four scoped `deleteMany` calls:
  `passkey` by `userId`, `verification` by value-or-OTP-identifier match, `authOtpCounters` and
  `waitlists` by lowercased email).
- **Deviation from the plan's literal text, corrected in code:** the plan names the fourth sweep
  store `waitlist`; the real Mongo collection (mongoose-pluralized) is `waitlists`, confirmed against
  this worktree's live database (`db.getCollectionNames()` → `['waitlists']`, no `waitlist`). Using
  the literal plan name would have swept an empty collection and silently failed Step 6's cascade
  case. Code-level correction, not a plan defect requiring the plan author (no gate or Files-touched
  entry depends on the literal string).
- New `src/lib/accountDelete.test.ts`: 3 tests covering the bootstrap trace (exactly one `find`,
  `overrideAccess === true` strict), the cascade trace (10 deletes, all `overrideAccess === false`
  strict, correct acting user and target id, `users` last), and the sweep's four-store scope with
  per-store key assertions (including OTP-identifier regex behavior).
- Verification (re-run independently by the session):
  ```
  test "$(grep -c '^export' src/lib/accountDelete.ts)" -eq 3 && ...   # 3 named exports — exit 0
  B=$(awk '/^export const resolvePayloadUserForDeletion/,/^}/' ...)  # bootstrap guard — exit 0
  K=$(awk '/^export const cascadeDelete/,/^}/' ...)                  # C=2 O=2 — exit 0
  pnpm vitest run src/lib/accountDelete.test.ts                      # 3 passed (3) — exit 0
  ```
- Mutation controls (required by the plan, run against the real module, re-verified by the session):
  bootstrap flipped to `overrideAccess: false` → structure check exit 1 AND vitest fails
  (`expected false to be true`). Cascade call's `overrideAccess: false` omitted → count-equality
  exit 1 (C=2 O=1) AND vitest fails (`expected undefined to be false`). Both killed by both halves;
  restored, byte-identical, re-confirmed green.
- Write scope check: `git status --short` shows exactly the two declared new files beyond Steps 1-2's
  state. Matches declared `Files touched:` exactly.
- **Superseded in part, 2026-08-21 (plan amendment).** The run recorded above is accurate for the
  plan text as it stood, but that text carried the spec's wrong premise that all nine owned
  collections are `ownerOnly` on `delete`. Step 6 then found `dots-seen` and `refresh-outcomes` are
  `delete: () => false`, so the cascade threw Forbidden on both. Step 3 is now reopened against the
  amended text above: the cascade gains two scoped `overrideAccess: true` exceptions, the module-wide
  budget goes from 1 to 3, the cascade's check goes from `C == O` with zero `true` to `T == 2` plus
  `C - T == O` plus the two named call windows, and the vitest half asserts `overrideAccess`
  per-collection. The `C=2 O=2` reading above belongs to the pre-amendment shape; the amended shape
  reads `C=4 T=2 O=2`. A third mutation killer is now required.
- **Step 3 re-implemented against the amended text, 2026-08-21.** Re-spawned at the same pin
  (`model: "fable"`; the original agent id `a7912e0d8cfaace59` was no longer resumable in this
  session), agent id `a6f02eded72a742eb`. Loop constant renamed `OWNER_DELETABLE_COLLECTIONS` (the
  seven true `ownerOnly` slugs). Two explicit call sites added for `dots-seen` and
  `refresh-outcomes`, each `overrideAccess: true` on its own line with a one-line justification
  comment mirroring `resolvePayloadUserForDeletion`'s own comment (system-mediated deletion, not
  user-initiated), both before the `users` delete which stays last at `overrideAccess: false`.
  Module header comment updated to state the budget of three. `accountDelete.test.ts`'s AC11b now
  asserts `overrideAccess` per-collection by strict equality across all ten recorded deletes, plus a
  growth guard that exactly two calls are `true` and their slugs are exactly `dots-seen` and
  `refresh-outcomes`.
  - Verification (re-run independently by the session): all four shell blocks (3 exports; AC11a +
    module budget of 3; AC11b part 1, `C=4 T=2 O=2`; AC11b part 2, both exception windows) exit 0;
    `pnpm vitest run src/lib/accountDelete.test.ts` — 3 passed (3), exit 0.
  - Mutation controls (three, required by the amended plan, run by the implementer, re-verified via
    independent re-check of the restored file's shell blocks and vitest): bootstrap flipped to
    `overrideAccess: false` fails AC11a both halves; loop's `overrideAccess: false` omitted fails
    AC11b part 1 both halves (`C=4 T=2 O=1`); `dots-seen`'s `overrideAccess: true` omitted (the new
    third killer, an omission at an exception site) fails AC11b parts 1 and 2 both halves
    (`C=4 T=1 O=2`, missing window) and vitest (`Expected: true / Received: undefined`). All three
    restored, byte-identical (sha256-confirmed).
  - Write scope check: `git status --short` shows only `src/lib/accountDelete.ts` and
    `src/lib/accountDelete.test.ts` modified by this fix, beyond the other steps' already-dirty
    files. Matches declared `Files touched:` exactly.

### Step 4: Widen `Users.delete`, and wire Better Auth to the module

- Date: 2026-08-21. Pin: `model: "fable"` (escalated: the epic's one privilege widening plus auth
  config wiring), agent id `ad743e91b3a4e2ae5`.
- `src/collections/Users/index.ts`: `delete: isAdmin` → `delete: adminOrSelf` (`isAdmin` removed
  from the import, its only remaining use).
- `src/lib/auth.ts`: `user.deleteUser` config added to `betterAuth({...})` with `enabled: true`,
  `sendDeleteAccountVerification` calling `sendAuthEmail(user.email, 'account-delete', url)`,
  `beforeDelete` resolving via `resolvePayloadUserForDeletion` then `cascadeDelete` (skips the
  cascade if no Payload doc resolves, an orphaned-identity edge case with nothing owned to remove),
  `afterDelete` calling `sweepAuthArtifacts(client.db(), user)`. Both callbacks stay thin, delegating
  entirely to `accountDelete.ts`. No new route; rides the existing `/auth/*` mount per spec A1.
- Verification (re-run independently by the session):
  ```
  grep -q "delete: adminOrSelf" src/collections/Users/index.ts    # exit 0
  D=$(grep -A 40 "deleteUser:" src/lib/auth.ts | grep -v '^[[:space:]]*//') && ...   # exit 0
  grep -q "accountDelete" src/lib/auth.ts                          # exit 0
  pnpm typecheck                                                   # exit 0
  ```
- Write scope check: `git status --short` shows exactly `src/collections/Users/index.ts` and
  `src/lib/auth.ts` modified beyond Steps 1-3's state. Matches declared `Files touched:` exactly.

### Step 5: The account panel's delete section, and the confirmation gate

- Date: 2026-08-21. Pin: `model: "fable"` (escalated: wires the destructive `deleteUser()` call),
  agent id `acdaef444ba773224`.
- New `scripts/gate-account-delete.mjs`: `--case` scaffold with a `CASES` registry (`confirm`→AC14
  built now, `cascade`→AC12, `identity`→AC13, `session`→AC15, `isolation`→AC11c, `privilege`→AC23
  left for Steps 6/7), per-criterion `[ACxx]` prefixing, grouped failure summary, fixture cleanup
  via `onExitCleanupFixtures`, Mongo URL via `scripts/lib/mongo-url.mjs`. Requesting an unbuilt case
  explicitly fails loud rather than passing vacuously; the default all-cases run skips them loudly
  and still exits 0 once `confirm` passes.
- `src/app/_frontend/AccountPanel.tsx`: delete section in the shared `sections` fragment (both
  `/account` and the in-reader rendering get it), two-step armed confirmation mirroring `reader.tsx`'s
  `tokenCloseArmed`. Confirming calls `authClient.deleteUser({ callbackURL: '/' })`, tells the user
  to check email and open the link in this browser. `export const DELETE_RETRY_NOTE` (single quoted
  literal) renders from the armed state onward per sub-requirement 5a, panel copy only.
- Verification (re-run independently by the session):
  ```
  BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs --case=confirm
  # 13 [AC14] assertions, all ok — exit 0
  N=$(grep -A 4 "export const DELETE_RETRY_NOTE" ...) && ...   # /account + safe present — exit 0
  ! grep -v '^[[:space:]]*//' src/app/_frontend/AccountPanel.tsx | grep -q "—"    # exit 0
  pnpm typecheck    # exit 0
  ```
- Mutation controls (required by the plan, run by the implementer, re-verified by the session):
  armed step removed → 2 failures `[AC14 x2]`, exit 1. `DELETE_RETRY_NOTE` exported but not
  rendered → fails specifically on the two copy assertions (the grep alone would have passed this
  mutant), exit 1. Both restored, byte-identical.
- Write scope check: `git status --short` shows exactly `scripts/gate-account-delete.mjs` (new) and
  `src/app/_frontend/AccountPanel.tsx` (modified) beyond Steps 1-4's state. Matches declared
  `Files touched:` exactly.

### Step 6: Prove the deletion happy path end to end

- Date: 2026-08-21. Pin: `model: "fable"` (escalated: proves the deletion cascade against real
  seeded data), agent id `ad81ea58ce25118e2`.
- Added `--case=cascade` (AC12), `--case=identity` (AC13), `--case=session` (AC15) to
  `scripts/gate-account-delete.mjs`. Fixture populated through real HTTP paths only (OTP login,
  API token, subscription, save, dots-seen mark, folder, capture template, OPML import, feed
  refresh polled to a terminal outcome, waitlist row), mixed-case email, every before-count
  asserted non-zero as its own assertion.
- **Found a real, blocking product defect, not a plan or implementation mistake:**
  `src/collections/DotsSeen.ts` and `src/collections/RefreshOutcomes.ts` both declare
  `delete: () => false` (closed to everyone, admins included), contradicting the spec's stated
  premise that all nine owned collections are `ownerOnly`. Every account deletion aborted partway
  through, every time, for every account: `cascadeDelete`'s delete call against either collection
  threw `Forbidden` (Payload evaluates access before matching documents, so it throws even against
  zero owned rows), api-tokens and capture-templates deletes had already landed (they precede
  dots-seen in slug order), and the emailed verification link was already spent. Confirmed by the
  gate (22 failures, `[AC12 x9, AC13 x7, AC15 x6]`) and by a direct Local API repro
  (`dots-seen: THREW Forbidden`, `refresh-outcomes: THREW Forbidden`, a `saves` control call
  succeeding). Escalated to Nick (see below); resolved by amending Step 3 (see that step's entry)
  before Step 6 could close.
- Nick's decision (2026-08-21, relayed to the plan author, applied in Step 3): a scoped
  `overrideAccess: true` exception inside `cascadeDelete` for exactly these two collections,
  framed as a system-mediated deletion path. `delete: () => false` stays unchanged on both
  collections for all normal use; neither collection file was touched.
- Verification, re-run by the session after Step 3's fix landed:
  ```
  BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs \
    --case=cascade --case=identity --case=session
  ```
  All assertions `ok`, prefixed `[AC12]`/`[AC13]`/`[AC15]`; every before-count non-zero; all nine
  owner-scoped collections (including `dots-seens` and `refresh-outcomes`) and the `waitlists` row
  gone after deletion; Feeds/Items/Domains counts unchanged; BA `user`/`session`/`verification`/
  `authOtpCounters` gone by their real keys (`account`/`passkey` correctly asserted empty
  before-and-after, no OAuth/WebAuthn path exists); Payload `users` doc gone; `/api/users/me`
  stops returning the user; a fresh `/login` with the same email registers a brand-new account
  with zero prior data. `gate-account-delete: all assertions passed`, exit 0.
- Write scope check: `git status --short` shows only `scripts/gate-account-delete.mjs` modified by
  this step beyond Step 3's amended-and-fixed state. Matches declared `Files touched:` (the plan's
  amendment: real schemas or real access rules, neither collection file touched).

### Step 7: Prove isolation and the privilege boundary

- Date: 2026-08-21. Pin: `model: "fable"` (escalated: the phase's actual security proof), agent id
  `a0b5d211bf5aac23a`.
- `--case=isolation` (AC11c): two fixture users, A and B, both populated through every real path
  the cascade and sweep touch (nine owned collections, `passkey` via a real enrolled passkey,
  `verification`, `authOtpCounters`, `waitlists`), before-counts asserted non-zero for both. A
  requests deletion twice (exercising the sweep's `verification` filter, since only the opened
  link's row is consumed by the callback). Deletes A. Asserts both halves per store: A gone by that
  store's real key, B intact by count and by row identity (sorted id comparison, not just count).
- `--case=privilege` (AC23): `DELETE /api/users/<idB>` with A's session returns 403 (Payload's
  `adminOrSelf` where-clause miss throwing `Forbidden`), B's doc and owned rows unchanged by
  identity, B signs back in to the same Payload doc id with all rows intact after A's own deletion
  completes.
- Verification (re-run independently by the session):
  ```
  BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs --case=isolation --case=privilege
  # ~127 assertions, all ok, [AC11c]/[AC23] — exit 0
  BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs
  # all six cases in one run — exit 0
  ```
- Mutation controls (all four required, run by the implementer, re-verified by the session via
  checksum and a full clean gate re-run): unscoped sweep `deleteMany({})` fails the intact half x4;
  sweep filtering the wrong row fails the gone half; cascade run against the wrong user id fails
  both halves x12 (gone x10, intact x2, landing specifically on the two `overrideAccess: true`
  exception sites, since the seven-slug loop and `users` delete are neutralized to zero-match by
  Payload's own merged access where-clause). **The "sweep does not lowercase the email" mutation is
  a genuine equivalent mutant at the end-to-end gate**: `better-auth@1.6.23`'s own
  `internalAdapter` lowercases every stored email at user creation (confirmed:
  `node_modules/better-auth/dist/db/internal-adapter.mjs:65,83`, `email: user.email?.toLowerCase()`),
  so the sweep's real input is already lowercase through every real path regardless of whether the
  sweep itself lowercases. No end-to-end gate on this dependency version can distinguish this
  mutant. It is killed instead by `pnpm vitest run src/lib/accountDelete.test.ts`, which feeds the
  sweep a mixed-case email directly and fails (`expected true to be false`) without the lowercase
  step. All four restored, sha256-confirmed byte-identical (`379ec666...`), re-confirmed via a
  clean six-case gate run.
- Write scope check: `git status --short` shows only `scripts/gate-account-delete.mjs` modified by
  this step beyond Step 6's state. Matches declared `Files touched:` exactly.

### Step 8: Phase close

- Date: 2026-08-21. Run by the session directly (verification only, nothing built).
  ```
  pnpm test                                      # 72 files (69+3), 1106 tests (1103+3) — exit 0
  pnpm typecheck                                 # exit 0
  MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-5 pnpm generate:types \
    && git diff --exit-code src/payload-types.ts    # exit 0, clean (AC16: access change alters no field)
  BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs    # all six cases — exit 0
  BASE_URL=http://localhost:3001 node scripts/gate-tokens.mjs \
    && BASE_URL=http://localhost:3001 node scripts/gate-token-ux.mjs    # phase 1 not regressed — exit 0
  ```
- No em-dash in any UI string or email copy added this phase (Step 2's email copy, Step 5's
  `DELETE_RETRY_NOTE`, both gate-asserted).
- Nick's own captures and account: this worktree's fixture runs all target the isolated
  `riverbed-rvbd-5` database, never the shared/main database; no fixture touched Nick's own data.

## Review log

- 2026-08-21 — review-plan (round 1) — blocking, fixed — 3 blocking (broken version-check command,
  6 stale `:3000` references, missing mid-cascade recovery UX) / 1 advisory (self-heal race in
  `Users`' auth strategy, logged to `docs/review-findings.md`). 1 bucket-B decision (Nick: UI copy
  only, no admin log for a mid-cascade failure).
- 2026-08-21 — review-plan (round 2) — blocking, fixed — 3 blocking, all inside round 1's own fixes
  (Step 4's replacement gate was itself vacuous against an unauthenticated request; sub-requirement
  5a's callback-copy design was unbuildable, no HTML surface exists and better-call nulls a
  non-APIError throw's body). 1 bucket-B decision (Nick: drop the callback-page copy, keep only the
  pre-arm panel copy). Cap of 2 review-plan passes reached; both fixes re-verified directly by the
  session (grep polarities, mutation exit codes) rather than a third adversarial pass — approved.
- 2026-08-21 — review-code (round 1) — blocking, fixed — 1 blocking (`docs/specs/...md`'s B4 prose
  and AC11a/AC11b check blocks had gone stale against the shipped DotsSeen/RefreshOutcomes
  exception; the code was correct, the spec was not) / 3 advisory (one loggable: `Users.delete`
  widening lets a reader self-delete via raw REST, bypassing the cascade entirely, logged to
  `docs/review-findings.md`; two were confirmation notes on the review's own thoroughness, not
  independent findings, so not separately logged). Fixed by resuming the spec's pinned author
  (Fable) to amend B4/AC11a/AC11b to match the already-approved, already-shipped design; committed
  separately (`4430d6f`) so the spec correction stays independently revertible from the phase's own
  commit.
- 2026-08-21 — review-code (round 2) — clean — 0 blocking. Fact-checked the spec fix specifically
  (both amended checks re-run against the real module, exit 0; swept the rest of the spec for any
  remaining stale claim, found none) rather than re-reviewing the whole diff from scratch, per this
  loop's own convergence design. Slow progress, not a stall (round 2 found the fix genuinely holds).
  Phase clean to push.
