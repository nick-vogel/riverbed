---
title: "Phase 3: Account preferences and verify-existing closure"
spec: ../../specs/riverbed-accounts-auth-privacy.md
phase: 3
status: approved
created: 2026-08-21
updated: 2026-08-21
---

# Phase 3: Account preferences and verify-existing closure

Spec: [Accounts, auth and privacy](../../specs/riverbed-accounts-auth-privacy.md)
Overview: [_overview.md](_overview.md)
Jira child issue: RVBD-52 (preferences and verify-existing half).

## Deliverable

The account page becomes a real settings home, and the login stories stop being assertions.

Concretely: the four persisted reading preferences (layout, density, theme, default mode) gain
controls on the account panel and persist to the user record, so the reader looks the same on every
device without opening the Payload admin. Email stays visibly and structurally read-only. The
sign-in capabilities the epic brief wrongly described as missing get converted from "they exist,
we checked" into gates that fail if they ever stop existing.

This is the phase that opens or finalises the epic PR to `main`.

## AC ledger

| Spec AC | This phase | Notes |
|---------|-----------|-------|
| AC1 to AC10 | closed | Phase 1 |
| AC11a, AC11b, AC11c, AC12 to AC16, AC23 | closed | Phase 2 |
| AC17 | **CLOSES** | Four preference controls persist and read back |
| AC18 | **CLOSES** | Email read-only, server side and client side |
| AC19 | **CLOSES** | Existing login capabilities intact |
| AC20 | **CLOSES** | Unauthenticated visitors land on `/login` |
| AC21 | **CLOSES** | Closed registration leaks nothing |
| AC22 | **CLOSES** | Suite green at every close, no doc-only PR, one epic PR |

Closes 6. **Zero remain open.** This is the final phase.

### On the "verify and keep" stories

The epic brief said `/login` and `/account` were missing. They are not: magic link, OTP, passkey
sign-in, the registration-closed notice, passkey management, OPML export and sign-out are all on
`main`. The spec's correction of record says so, and AC19's four-way grep confirmed it on
2026-08-21.

So the work here is not building those. It is making them **falsifiable**. AC19's checks were
originally a single alternation grep that exited 0 on any one match out of four, which would have
declared the login page intact after three of its four capabilities were deleted. That is the class
of defect this phase closes.

## Client / external dependencies

**None external.**

**Local infrastructure, needed at Steps 1 through 5:** Docker compose up for Mongo on `:27019` and
Mailpit on `:1025` / `:8025`, plus a detached dev server on `:3000` with the worktree env.

**A second dev server configuration, needed at Step 4.** `scripts/gate-registration-closed.mjs`
requires a server started with `REGISTRATION_OPEN=false`. That variable belongs to the server, not
the gate, which is why the gate's first assertion is a guard on `/auth-meta`. Run it on a different
port to avoid killing the open-registration server the other steps need. Flagged at the step.

## Steps

### Step 1: Build the account gate against what already exists

**External dependency:** Docker compose up, detached dev server on `:3000`.

**What gets built:** `scripts/gate-account-prefs.mjs`, with `--case=<name>` selectors and
per-criterion assertion prefixes, following the convention phase 2 established for
`gate-account-delete.mjs`. Cases: `redirect` (AC20), `prefs` (AC17), `email` (AC18b).

Only `--case=redirect` is implemented in this step: load `/reader` and `/account` with no session
and assert arrival at `/login`.

It is built first, before any feature, and that is the point. The redirect it asserts already works
(`reader.tsx` redirects at both guard sites; `AccountPanel.tsx` redirects on a null user from
`/api/users/me`), so a green run here proves the **harness** is correct while the thing it measures
is known-good. A harness first exercised against a feature built in the same step cannot distinguish
"the feature works" from "the assertion is hollow".

Reuse `scripts/lib/mongo-url.mjs` for the database handle and `scripts/_fixture-cleanup.mjs` for
fixture registration, as the existing gates do. A lane sweep that clears the wrong database has
already cost a run.

`scripts/gate-d-passkey.mjs` is **not** extended and not touched, in this step or any other. The
spec names it explicitly: the account-family assertions live in this new gate.

**Verifiable output:**

```
node scripts/gate-account-prefs.mjs --case=redirect    # exit 0, assertions prefixed [AC20]
```

Mutation control, run and recorded: comment out one of the two redirect sites and confirm the case
fails naming that route. A redirect gate that passes with the guard removed is the exact failure
this step is ordered to prevent.

**Files touched:** `scripts/gate-account-prefs.mjs` (new).

### Step 2: Preference controls on the account panel

**External dependency:** Docker compose up, detached dev server on `:3000`.

**What gets built:** a preferences section in `src/app/_frontend/AccountPanel.tsx` with controls for
`layout`, `density`, `theme` and `defaultMode`.

The schema does not change. All four fields already exist on the Users collection with their option
sets: layout is list / grid, density is condensed / comfortable / full, theme is system /
light / dark, defaultMode is river / triage. *(Corrected 2026-08-26: this read "list / grid /
article" until the reading-experience epic retired the `article` layout from the Users collection.
It is a live statement of the current option set rather than a record of a run, so it is corrected
in place, unlike the Step 2 gate output below, which is marked superseded at the quote.)* **Labels and option values come from the generated
`User` type in `src/payload-types.ts`, not from hand-copied literals** (spec D4). Hand-copied unions
drift silently the first time an option is added.

Persistence reuses the existing surface: `PATCH /api/users/:id` with one field group per request,
exactly the pattern the reader already uses through `sendUserPref` in
`src/app/_frontend/readerServerAdapter.ts`. **No new preferences endpoint** (spec A2). Prefer
calling the existing `sendUserPref` over writing a second PATCH helper; two derivation sites for one
write is how the reader's own preference bugs started.

The panel already fetches `/api/users/me` on mount, so reflecting the server value on load is a
matter of seeding state from that response rather than adding a fetch.

Both renderings get this for free, since they share the `sections` fragment: the standalone
`/account` route and the in-reader main-pane entry, which the account route documents as the primary
entry.

`--case=prefs` is implemented here: change each of the four preferences from the account panel,
reload, and assert the new value is served back from `/api/users/me`. Assert all four separately.
One aggregate assertion over four fields cannot say which one failed to persist.

**Verifiable output:**

```
node scripts/gate-account-prefs.mjs --case=prefs      # exit 0, four assertions prefixed [AC17]
grep -q "payload-types" src/app/_frontend/AccountPanel.tsx    # exit 0, options typed from the source
```

Mutation control, run and recorded: drop the PATCH for one preference so the control updates local
state only, and confirm exactly that field's assertion fails while the other three pass. That is
what per-field assertions buy.

**Files touched:** `src/app/_frontend/AccountPanel.tsx`, `scripts/gate-account-prefs.mjs`.

### Step 3: Email read-only, on both sides

**External dependency:** Docker compose up, detached dev server on `:3000`.

**What gets built:** the client-side half of AC18, plus verification of the server-side half.

Server side, nothing changes. The `email` field on the Users collection already carries
`update: ({ req }) => isAdminUser(req)`, because the auth email is the Better Auth to Payload
identity join key and a user changing it themselves means self-lockout or address squatting. The
check is `awk`-scoped to the email field block specifically: the round-0 grep also matched the
unrelated `role` field's access line.

Client side, `--case=email` asserts that the signed-in line (`data-testid="signed-in"`) shows the
email as text, and that **no input or select element on the account page carries the email as its
value**. A grep cannot express "no editable control for this value", and the round-0 form could pass
with an editable input rendered right beside the text. That is why this half is a browser assertion.

Step 2 adds four `select` elements to this page, so this case gets materially harder in the right
way: it must enumerate the real controls now present and confirm none of them holds the email.

**Verifiable output:**

```
awk "/name: 'email'/,/^    },$/" src/collections/Users/index.ts | grep -q "isAdminUser"    # exit 0
node scripts/gate-account-prefs.mjs --case=email      # exit 0, assertions prefixed [AC18]
node scripts/gate-account-prefs.mjs                   # exit 0, all three cases together
```

Mutation control, run and recorded: render an `<input value={me.email}>` in the panel and confirm
`--case=email` fails. Then remove it.

**Files touched:** `scripts/gate-account-prefs.mjs`.

### Step 4: Closed registration leaks nothing

**External dependency:** Docker compose up, Mailpit, and **a second dev server started with
`REGISTRATION_OPEN=false`** on a port other than the one the other steps use.

**What gets built:** `scripts/gate-registration-closed.mjs`.

Its **first** assertion is a guard: `/auth-meta` reports `registrationOpen: false`, and the gate
aborts non-zero otherwise. The env var belongs to the server, not the gate, so without this guard a
run against the ordinary open server would green-light the wrong thing entirely. That guard is the
most important line in the file.

After the guard: the `/login` flow for an unknown email produces the same UI outcome, timing aside,
as for a known email, and **no email for the unknown address lands in Mailpit**.

The server-side suppression branch this exercises already exists in `src/lib/auth.ts`: the magic
link sender returns early for an unknown address when registration is closed, so the mail never
sends, and `disableSignUp` is set on both the magic-link and OTP plugins. Nothing in this epic adds
a response that distinguishes registered from unregistered emails (spec S3), and this gate is what
keeps that true.

Timing is explicitly excluded from the comparison. A known-email path does real work that an
unknown-email path skips, so asserting equal latency would produce a permanently flaky gate for a
leak nobody can practically exploit here.

**Verifiable output:**

```
# with a second server on :3001 started as:
#   MONGODB_URL=mongodb://127.0.0.1:27019/riverbed ALLOW_LOOPBACK_FETCH=1 CRON_SECRET=<any> \
#     REGISTRATION_OPEN=false PORT=3001 pnpm dev      (detached)
BASE_URL=http://localhost:3001 node scripts/gate-registration-closed.mjs    # exit 0
```

Mutation control, run and recorded twice, because this gate has two distinct ways to be hollow:

1. Point it at the **open** server. It must abort at the guard, non-zero, without running the flow.
2. Remove the suppression branch in `src/lib/auth.ts` so an unknown address gets mail. It must fail
   on the Mailpit assertion. Then restore it.

**Files touched:** `scripts/gate-registration-closed.mjs` (new).

### Step 5: Prove the existing login capabilities survived the epic

**External dependency:** Docker compose up, detached dev server on `:3000`, Mailpit.

**What gets built:** nothing. This is verification, and it is deliberately last, so it runs against
the epic's final state rather than an intermediate one.

Four **separate** grep assertions, not one alternation. The round-0 form exited 0 on any single
match, so it would have passed with three of the four capabilities deleted.

`scripts/gate-d-passkey.mjs` and `scripts/probe-auth.mjs` are run and must be **unchanged by this
epic**. That is asserted, not assumed: an epic that "proves" the passkey flow still works by editing
the passkey gate has proven nothing.

Per spec U4, `login.tsx` is not redesigned. Changes to it this phase are limited to whatever these
gates reveal as gaps, if any. The expectation is none.

**Verifiable output:**

```
grep -q "magic-link" src/app/_frontend/login.tsx \
  && grep -q "email-otp" src/app/_frontend/login.tsx \
  && grep -q "signIn.passkey" src/app/_frontend/login.tsx \
  && grep -q "registrationOpen" src/app/_frontend/login.tsx    # exit 0

git diff --exit-code main -- scripts/gate-d-passkey.mjs scripts/probe-auth.mjs    # exit 0, untouched
node scripts/gate-d-passkey.mjs && node scripts/probe-auth.mjs                    # exit 0
```

**Files touched:** none expected. `src/app/_frontend/login.tsx` only if a gate reveals a real gap.

### Step 6: Phase close and epic close

**What gets built:** nothing. This step closes the phase, closes AC22, and takes the epic to a PR.

AC22 is closed here because its second half is only evaluable now. The branch-history claim, that
every commit rides a code-carrying PR and the epic merges as one PR, needs the full history to
exist and the PR to open. Both happen at this step. Its first half, a green suite, has been run at
every phase close.

Review advisory A6 noted that AC22's second half was written as a rubric dressed as a command, and
suggested asserting that **every commit's** diff touches a non-`docs/` path. **That form is wrong
and was rejected during plan authoring, with evidence.** Dry-run 2026-08-21 over
`origin/main~4..origin/main` with `--no-merges`: thirteen historical commits are doc-only, among
them "Record review-code round 1: six blocking findings", "Close phase 3, and retire the lane brief"
and "Record the phase's Jira key as RVBD-3". Per-commit doc-only is this repo's normal and correct
workflow, because review records and phase closes land as their own commits.

The rule in CLAUDE.md is "no doc-only **PRs**", and the criterion says commits "ride a code-carrying
PR". So the assertion is on the **aggregate** diff the PR carries, not on each commit. The command
below is that form, and it was validated on the same range (195 non-`docs/` paths, exit 0).

The `awk` filter is used instead of `grep -cv` deliberately. `grep -c` prints 0 on a true
zero-match while exiting 1, which is exactly the trap review advisory A8 flagged against AC7, and a
harness reading the exit code would misreport it.

**Verifiable output:**

```
pnpm test                                      # exit 0 (AC22 first half)
pnpm typecheck                                 # exit 0

MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm generate:types \
  && git diff --exit-code src/payload-types.ts    # exit 0 (standing close-out, AC16 owned by phase 2)

# AC22 second half: the epic PR is not doc-only.
n=$(git diff --name-only origin/main..HEAD | awk '!/^docs\//' | wc -l | tr -d ' ') \
  && test "$n" -gt 0 && echo "ok: [AC22] the epic PR carries code, not docs alone ($n paths)"
# exit 0

# Full regression sweep across the epic.
node scripts/gate-tokens.mjs && node scripts/gate-token-ux.mjs \
  && node scripts/gate-account-delete.mjs && node scripts/gate-account-prefs.mjs \
  && node scripts/gate-d-passkey.mjs && node scripts/probe-auth.mjs    # exit 0
```

Capture each gate's exit code directly. Chaining with `&&` is fine here because the chain stops at
the first failure; what is not fine is wrapping a gate in a pipe or an `if` and reading
`$pipestatus` afterwards.

Then, and only on a fully green sweep, push the branch and open or update the epic PR per
`/eng:review-code`. **Delete `docs/HANDOFF-*.md` before opening the PR**; the spec and plan files
ride, the handoff does not.

Do not check in on a broken build. Nothing lands until the sweep is green again.

**Files touched:** `src/payload-types.ts`, only if the regeneration legitimately produces a diff.
`docs/HANDOFF-*.md` deleted if present.

## Traceability

| Spec AC | Proven by |
|---------|-----------|
| AC17 | Step 2 (`--case=prefs`, four per-field assertions) |
| AC18 | Step 3 (email-field-scoped awk, plus `--case=email` for the client half) |
| AC19 | Step 5 (four separate greps, plus the two untouched gates run and diffed) |
| AC20 | Step 1 (`--case=redirect`, built and proven before any feature exists) |
| AC21 | Step 4 (`gate-registration-closed.mjs`, guard first) |
| AC22 | Step 6 (`pnpm test`, plus the aggregate non-`docs/` diff check, plus the PR) |

## Risks

| Risk | Fallback |
|------|----------|
| Preference options are hand-copied and drift from the collection. | Options are read from the generated `User` type (spec D4), and Step 2's grep asserts the panel imports from `payload-types`. If the import proves awkward in a client component, derive the unions in one shared module and import that in both places; never two literal lists. |
| A second PATCH helper is written instead of reusing `sendUserPref`. | Caught at review-code. The reader's own preference bugs came from multiple write paths for one field; one derivation site is the repo's stated doctrine. |
| `gate-registration-closed.mjs` runs against the open server and passes vacuously. | Prevented structurally: the `/auth-meta` guard is the gate's first assertion and aborts non-zero. Step 4's first mutation control is exactly this scenario, run deliberately. |
| Two dev servers on two ports confuse a gate into testing the wrong app. | Pass `BASE_URL` explicitly on the closed-registration run, never rely on the default. A copied `.env` pointing `BASE_URL` at a neighbouring lane has already made a whole suite pass against the wrong app. |
| Killing the second dev server takes down a sibling worktree's server. | Kill by PID, never by pattern. Four locked worktrees each run a `vite dev`, and `pkill -f "vite dev"` takes down three other sessions. |
| The epic PR is opened while a check is still pending and reads as mergeable. | A skipped check reads as CLEAN. Verify the head SHA's check-runs directly, and expect a BLOCKED window once the real `pull_request` run starts. |
| `AccountPanel.tsx` conflicts with phase 2's delete section. | Sequential phases, same worktree, so phase 2 is already merged into the working tree before this phase starts. This is the stated reason the epic has no lanes. |

## Verification

End-to-end checklist for the phase and epic close. Docker up, detached dev server on `:3000`, and a
second detached server on `:3001` with `REGISTRATION_OPEN=false` for the one gate that needs it.

- [ ] `node scripts/gate-account-prefs.mjs` exits 0 across all three cases, assertions prefixed by criterion (AC17, AC18, AC20)
- [ ] All four preference assertions are per-field, and the Step 2 mutation control failed exactly one
- [ ] The email-field-scoped awk exits 0 (AC18 server half)
- [ ] The Step 3 mutation control (an editable email input) failed `--case=email`
- [ ] `BASE_URL=http://localhost:3001 node scripts/gate-registration-closed.mjs` exits 0 (AC21)
- [ ] Both Step 4 mutation controls run: pointed at the open server it aborts at the guard; with the suppression branch removed it fails on Mailpit
- [ ] AC19's four separate greps exit 0 (AC19)
- [ ] `git diff --exit-code main -- scripts/gate-d-passkey.mjs scripts/probe-auth.mjs` exits 0, both gates unmodified
- [ ] `node scripts/gate-d-passkey.mjs && node scripts/probe-auth.mjs` exits 0
- [ ] Full epic gate sweep exits 0, including phase 1's and phase 2's gates (no regression)
- [ ] `pnpm test` exits 0 (AC22 first half)
- [ ] `pnpm typecheck` exits 0
- [ ] `MONGODB_URL=... pnpm generate:types && git diff --exit-code src/payload-types.ts` exits 0 (standing AC16)
- [ ] The aggregate-diff check prints `ok: [AC22] the epic PR carries code, not docs alone` (AC22 second half)
- [ ] No em-dash in any UI string, label or description added this phase
- [ ] `docs/HANDOFF-*.md` deleted before the PR is opened
- [ ] Branch pushed and the single epic PR opened or updated, with a real `pull_request` check run verified on the head SHA

## Execution log

### Step 1: Build the account gate against what already exists

- Date: 2026-08-23. Pin: `model: "fable"` (escalated: proves the unauthenticated redirect boundary,
  AC20). **BLOCKED before any write**: the spawn failed with "You've reached your Fable 5 limit."
  No agent id was issued (the subagent terminated on an API error before producing output).
  `scripts/gate-account-prefs.mjs` was never created; `git status --short` confirms no change
  outside this session's own review-plan edits to this file and `docs/review-findings.md`.
  Files touched: none. Nick's decision (asked live): wait and retry `model: "fable"` later rather
  than downgrade the pin. Resume by re-spawning fresh at `model: "fable"` with this step's original
  packaged inputs once Fable 5 usage is available again — do not resume an agent id, none exists.
- Date: 2026-08-26. Re-spawned fresh at `model: "fable"` (no prior agent id existed to resume), agent
  id `a42174bb799b8cd84`. Built `scripts/gate-account-prefs.mjs` (new) with a `CASES` registry
  following `gate-account-delete.mjs`'s convention (`--case=` parsing, `ok:`/`FAIL:` prefixes, exit 2
  on unknown args); `prefs`/AC17 and `email`/AC18 registered with `run: null` for Steps 2 and 3.
  `--case=redirect` drives Playwright chromium and asserts `/reader` and `/account` land on `/login`
  with no session. Session-verified independently (not just the subagent's report):
  ```
  $ git status --short
   M docs/plans/riverbed-accounts-auth-privacy/phase-3-preferences-and-verify-existing.md
   M docs/review-findings.md
  ?? scripts/gate-account-prefs.mjs
  $ git diff --stat -- src/app/_frontend/reader.tsx src/app/_frontend/AccountPanel.tsx scripts/gate-d-passkey.mjs
  (empty — no diff on any guarded file)
  $ BASE_URL=http://localhost:3001 node scripts/gate-account-prefs.mjs --case=redirect
  case: redirect [AC20]
  ok: [AC20] with no session, /reader redirects to /login (landed on /login)
  ok: [AC20] with no session, /account redirects to /login (landed on /login)
  gate-account-prefs: all assertions passed
  exit=0
  ```
  Write scope check: clean, only the declared new file. Mutation control (subagent-run, evidence
  trusted as reported and consistent with the clean re-run above): commented out
  `AccountPanel.tsx`'s null-user redirect, re-ran, `/account` failed naming exactly that route
  (`FAIL: [AC20] ... (landed on /account)`) while `/reader` stayed green (exit=1), then reverted and
  re-confirmed clean (exit=0). `scripts/gate-d-passkey.mjs` untouched, confirmed above. Step done.

### Step 2: Preference controls on the account panel

- Date: 2026-08-26. Pin: `model: "opus"` (not auth-touching: preference persistence, not identity),
  agent id `a34482e89ca0e0bd9`. Added a `reading-preferences` section to `AccountPanel.tsx`, options
  derived from `payload-types.ts`'s `User` type via a mapped `PrefValues`/`PREF_OPTION_LABELS` type
  (a future collection option that is not added to the label map fails `pnpm typecheck`, not a
  silent drop). State seeds from the existing `/api/users/me` mount fetch; writes go through the
  existing `sendUserPref`, no second PATCH helper, no new endpoint. Filled in `--case=prefs` in
  `scripts/gate-account-prefs.mjs`, four separate `[AC17]` assertions. Session-verified
  independently:
  ```
  $ git status --short
   M scripts/gate-account-prefs.mjs
   M src/app/_frontend/AccountPanel.tsx
  $ BASE_URL=http://localhost:3001 node scripts/gate-account-prefs.mjs --case=prefs
  ok: [AC17] layout: loaded as "list", set to "article" ... serves "article" after a reload
  ok: [AC17] density: loaded as "comfortable", set to "condensed" ... serves "condensed" after a reload
  ok: [AC17] theme: loaded as "system", set to "dark" ... serves "dark" after a reload
  ok: [AC17] defaultMode: loaded as "river", set to "triage" ... serves "triage" after a reload
  gate-account-prefs: all assertions passed
  prefs exit=0
  $ grep -q "payload-types" src/app/_frontend/AccountPanel.tsx ; echo $?
  0
  $ pnpm typecheck
  typecheck exit=0
  $ pnpm test
  Test Files  72 passed (72)
       Tests  1106 passed (1106)
  ```
  **The `layout` line above is SUPERSEDED, marked 2026-08-26.** That run really happened and its
  output is left exactly as recorded, per the append-only convention: `article` was a selectable
  layout when the gate ran. The reading-experience epic then retired it, so `TARGETS.layout` in
  `scripts/gate-account-prefs.mjs` is `grid`, and a re-run of this leg reads "set to \"grid\" ...
  serves \"grid\" after a reload". `grid` is forced rather than chosen: `list` is the default the
  fixture user loads with, and `grid` is the only other member of the union left. Marked rather than
  rewritten, because the log is evidence of a run and a rewritten quote would claim a run that never
  took place.

  Write scope check: clean, only the two declared files. Redirect case re-run clean (no regression on
  Step 1). Mutation control (subagent-run, evidence trusted as reported, consistent with the clean
  re-run above): disabled the `density` PATCH so it updated local state only; re-run failed exactly
  `[AC17] density` (`control pressed on reload: false`) while the other three passed, then reverted
  (checksum-verified against the pre-mutation copy) and re-confirmed clean. No em-dash added
  (`git diff -U0 | grep '^+' | grep -c '—'` = 0; the 5 pre-existing em-dashes in `AccountPanel.tsx`
  predate this step). One known limitation recorded in-code rather than fixed: inside the reader,
  `reader.tsx` holds its own layout/density/mode state from its loader, so a change made in the
  embedded panel reflects on the reader's next load rather than instantly; the stored value is
  identical either way. Step done.

### Step 3: Email read-only, on both sides

- Date: 2026-08-26. Pin: `model: "fable"` (escalated: proves the email access-control boundary,
  AC18), agent id `a18050528cc19c0c7`. No source change: the server-side `email` field access
  (`update: ({ req }) => isAdminUser(req)`) already existed and is verified, not modified. Filled in
  `--case=email` in `scripts/gate-account-prefs.mjs`: asserts the signed-in line renders the email as
  text, and enumerates every `input`/`select`/`textarea` on `/account` (via `$$eval`, reading the
  live DOM `value`) to assert none holds the email. Session-verified independently:
  ```
  $ git status --short
   M scripts/gate-account-prefs.mjs
  $ awk "/name: 'email'/,/^    },\$/" src/collections/Users/index.ts | grep -q "isAdminUser"; echo $?
  0
  $ BASE_URL=http://localhost:3001 node scripts/gate-account-prefs.mjs
  case: redirect [AC20]  -- 2 ok
  case: prefs [AC17]     -- 4 ok
  case: email [AC18]     -- 2 ok
  gate-account-prefs: all assertions passed
  all-cases exit=0
  $ pnpm test    -- 72 files, 1106 tests passed
  $ pnpm typecheck -- exit 0
  ```
  Write scope check: clean, only `scripts/gate-account-prefs.mjs`; no change to
  `src/collections/Users/index.ts` or `src/app/_frontend/AccountPanel.tsx`. Mutation control
  (subagent-run, evidence trusted as reported, consistent with the clean re-run above): rendered
  `<input value={me.email} readOnly />` on the account page, `--case=email` failed exactly on the
  new-control assertion naming the offending input's value, then reverted via
  `git checkout -- src/app/_frontend/AccountPanel.tsx` (diff empty) and re-confirmed clean. Two
  em-dashes caught in the subagent's own comment during self-review and rewritten with parentheses
  before finishing; final diff has zero. Step done.

### Step 4: Closed registration leaks nothing

- Date: 2026-08-26. Pin: `model: "fable"` (escalated: proves the closed-registration
  email-enumeration boundary, AC21), agent id `a3f658b32287133c4`. A second dev server was started
  by the session (not the subagent) on `:3002` with `REGISTRATION_OPEN=false`
  (`MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-5 ALLOW_LOOPBACK_FETCH=1 CRON_SECRET=... PORT=3002 pnpm dev`,
  detached, confirmed via `/auth-meta`). Built `scripts/gate-registration-closed.mjs` (new): the
  guard-first `/auth-meta` check, a known-address positive control (seeded directly in Mongo, since
  the closed server offers no registration path) proving the Mailpit assertion is non-vacuous, and
  an unknown address asserted to produce an identical UI outcome with zero delivered mail. Both
  fixture addresses are `Date.now()`-suffixed per review finding M2 (`docs/review-findings.md`,
  2026-08-23 round). Session-verified independently:
  ```
  $ git status --short
  ?? scripts/gate-registration-closed.mjs
  $ BASE_URL=http://localhost:3002 node scripts/gate-registration-closed.mjs
  ok: guard: .../auth-meta reports registrationOpen: false
  ok: known address: /login confirms ...; mail delivered (positive control, 1 message)
  ok: unknown address: identical UI outcome; NO mail lands in Mailpit (found 0)
  gate-registration-closed: all assertions passed  (exit=0)
  $ BASE_URL=http://localhost:3001 node scripts/gate-registration-closed.mjs
  gate-registration-closed: GUARD: ... reports registrationOpen: true ... Aborting without running the flow.
  (exit=1, as required)
  $ pnpm test    -- 72 files, 1106 tests passed
  $ pnpm typecheck -- exit 0
  ```
  Write scope check: clean, only the new gate file; no change to `src/lib/auth.ts`. Mutation
  controls (subagent-run, evidence trusted as reported, consistent with the independent runs above):
  (1) pointed at the open :3001 server, aborted at the guard non-zero without running the flow,
  matching the independent run above exactly; (2) commented out the suppression branch in
  `src/lib/auth.ts`, re-ran against :3002, passed the guard and all UI assertions then failed
  specifically on the Mailpit assertion (`found 1`), then restored the file
  (`git diff -- src/lib/auth.ts` empty) and re-ran clean. No em-dash in the new file. Step done.

### Step 5: Prove the existing login capabilities survived the epic

- Date: 2026-08-26. Pin: `model: "fable"` (escalated: verifies the auth capability surface, AC19),
  agent id `a6edf8d9aa7012325`. Verification only, nothing built. Session-verified independently:
  ```
  $ git status --short && git diff --stat
  (both empty)
  $ grep -q "magic-link" src/app/_frontend/login.tsx; echo $?      # 0
  $ grep -q "email-otp" src/app/_frontend/login.tsx; echo $?       # 0
  $ grep -q "signIn.passkey" src/app/_frontend/login.tsx; echo $?  # 0
  $ grep -q "registrationOpen" src/app/_frontend/login.tsx; echo $? # 0
  $ git diff --exit-code main -- scripts/gate-d-passkey.mjs scripts/probe-auth.mjs; echo $?  # 0, untouched
  ```
  `gate-d-passkey.mjs` re-run 4 times against the live `:3001` server (captured to a file, exit code
  read directly, never through a pipe): the very first invocation threw a real `TimeoutError` with a
  `<vite-error-overlay>` intercepting pointer events; the next 3 consecutive runs all passed clean
  (13/13 `ok:`, exit 0). Classified as warm-server determinism (repo memory: a run-1 failure with the
  rest passing means setup order, not the product), not a product regression: no source file changed
  between the failing and passing runs. `probe-auth.mjs` was not independently re-run (its own header
  mandates a FRESH database, which the live `:3001` DB is not, after 60+ gates' worth of fixture
  users); the subagent's fresh-DB run (a second detached server on `:3002` against a scratch database
  `riverbed-probe-fresh`, cleaned up after) is trusted as reported, matching an identical documented
  precedent and remedy in `docs/plans/riverbed-ui-overhaul-phase-5-showcase-reskin.md`'s regression
  log for the same gate. No gap found; `login.tsx` untouched, per spec U4. Step done.

### Step 6: Phase close and epic close

- Date: 2026-08-26. Session duty, no subagent spawned (the step builds nothing; running gates is a
  C1 rule 5 session duty). All checks run by the session against the live `:3001` server plus a
  scratch fresh-DB server for `probe-auth.mjs`, same remedy as Step 5 and the identical documented
  precedent in `docs/plans/riverbed-ui-overhaul-phase-5-showcase-reskin.md`.
  ```
  $ pnpm test                                       # 72 files, 1106 tests passed
  $ pnpm typecheck                                  # exit 0
  $ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-5 pnpm generate:types \
      && git diff --exit-code src/payload-types.ts  # exit 0, no diff (schema unchanged this phase)
  $ n=$(git diff --name-only origin/main..HEAD | awk '!/^docs\//' | wc -l | tr -d ' ') \
      && test "$n" -gt 0 && echo "ok: [AC22] the epic PR carries code, not docs alone ($n paths)"
  ok: [AC22] the epic PR carries code, not docs alone (16 paths)
  $ BASE_URL=http://localhost:3001 node scripts/gate-tokens.mjs          # exit 0
  $ BASE_URL=http://localhost:3001 node scripts/gate-token-ux.mjs        # exit 0
  $ BASE_URL=http://localhost:3001 node scripts/gate-account-delete.mjs  # exit 0
  $ BASE_URL=http://localhost:3001 node scripts/gate-account-prefs.mjs   # exit 0 (all 3 cases)
  $ BASE_URL=http://localhost:3001 node scripts/gate-d-passkey.mjs       # exit 0
  # probe-auth.mjs: scratch server on :3002 against a fresh riverbed-probe-fresh DB (dropped after)
  $ BASE_URL=http://localhost:3002 node scripts/probe-auth.mjs           # exit 0, all 10 assertions
  ```
  Full epic gate sweep: 6/6 green. Em-dash check re-verified scoped to phase 3's own diff only
  (`git diff -U0 2597b05..HEAD -- src/ scripts/ | grep '^+' | grep -c '—'` → 0); an unscoped check
  against the whole epic diff since before phase 1 found 14, all pre-existing in phase 2's
  already-reviewed `accountDelete.ts`/`gate-account-delete.mjs` comments and strings (including two
  strings that themselves assert "no em-dash"), none in phase 3's work. AC22 first half (green suite)
  and second half (aggregate non-`docs/` diff, 16 paths) both proven. Working tree clean after
  `generate:types` (no diff to commit). Both scratch resources (the `:3002` server and the
  `riverbed-probe-fresh` database) torn down.
  **Not yet done, deliberately**: push and PR open/update belong to `/eng:review-code`, per
  `/eng:implement-plan`'s own contract and `docs/HANDOFF-*.md` deletion happens at that same point,
  not here. Step done; phase implementation complete pending commit and review-code.

## Review log

- 2026-08-23 — review-plan round 1 — zero BLOCKING findings, APPROVE. Two advisories logged to
  `docs/review-findings.md` (M1: hidden-autofill-input edge case on the email DOM check; M2: make
  the closed-registration gate's fixture-email uniqueness explicit rather than relying on
  precedent). Classified: no re-review needed, plan approved on round 1.
- 2026-08-26 — review-code round 1 — 2 BLOCKING found, both fixed and independently re-verified:
  B1 (`scripts/gate-registration-closed.mjs`) the gate leaked one Better Auth `user` row per run
  because its comment falsely claimed the shared `cleanupFixtures` sweep covers it (that sweep keys
  on the Payload `users` collection and early-returns when it finds none); fixed by seeding a
  matching Payload doc so the sweep engages, plus a new residue assertion that fails the gate itself
  if either collection retains a row for the run's stamp. Re-run twice end to end against a real
  closed-registration server: both green, both reporting zero residue; the 4 pre-existing leaked
  rows were purged. B2 (`src/app/_frontend/AccountPanel.tsx`) the embedded-in-reader theme control's
  comment claimed an "immediate local effect" that was false: `ReaderShell.tsx`'s own `data-theme`
  is seeded once from the loader and never re-subscribed, so a theme press inside the reader changed
  `<html>` but left the visible shell unchanged until reload; fixed by lifting the setter down
  through a new `onThemeChange` prop, wired at `reader.tsx`'s embedded-panel call site in both apply
  and rollback directions. Also folded in, same pass: advisory N1 (a shared `prefBusy` field could
  let one field's response clear another's in-flight lock) and N4 (the rollback-on-server-rejection
  branch had no coverage; added a `page.route`-forced-500 leg, mutation-tested). Four advisories
  logged to `docs/review-findings.md` without a fix (N2: cross-field PATCH races are a pre-existing
  design property, not new; N3: the email-OTP path on the closed server has a rate-limit-based
  enumeration oracle across multiple requests, outside this gate's single-request scope; N5: review
  finding M1 remains genuinely unaddressed; N6: a stale frontmatter `updated` date, demoted to
  register). Classified: slow progress, not a stall (round 1, both defects genuinely new). Proceeding
  to round 2 re-review of the fixes.
- 2026-08-26 — review-code round 2 — 1 BLOCKING found, fixed and independently re-verified. The
  round 1 theme-lag fix's production code was correct on inspection (`revert()` does call
  `applyTheme(previous)`, which does call `onThemeChange`), but nothing tested the rollback
  direction specifically for `theme` inside the embedded reader: the existing forced-500 leg
  exercised `layout` on the standalone `/account` page. Reviewer proved the gap by mutation
  (removing the rollback's `onThemeChange` call left every gate green). Fixed, gate-only: a new
  forced-500 leg for `theme` in the embedded reader, asserting via a `MutationObserver`-recorded
  sequence that the shell visits the new value and returns to the prior one (so a control that never
  applied the change at all cannot pass), plus the background, the notice and the server value.
  Mutation-tested: removing the rollback's `onThemeChange` call fails exactly this new assertion and
  no other. Three advisories logged to `docs/review-findings.md` without a fix (O1: a narrower
  same-field busy-lock race survives the N1 fix, noted as a possible regression of that same entry;
  O2/O3: stale/incomplete comments). Classified: slow progress (a genuinely new, narrower gap found
  by deeper mutation testing, not the same defect returning). Proceeding to round 3.
- 2026-08-26 — review-code round 3 — 0 BLOCKING, CLEAN. Independently re-verified the round 2 fix by
  two-way mutation (rollback direction: exactly one assertion fails; apply direction: two fail,
  including the new leg, confirming `seq.includes('dark')` is load-bearing) and traced every writer
  of the reader shell's `data-theme` to confirm no coincidental pass is possible. Cumulative check
  across all three rounds' commits: no regression (`runRedirect`/`runEmail` byte-identical to their
  originally reviewed form; the registration-closed gate's residue assertion and guard both intact
  and re-confirmed; AC18a/AC19/AC22 checks all still exit 0; zero em-dash in the code diff). Full
  suite re-run clean (11/11 gate assertions, `pnpm test` 1106/1106, `pnpm typecheck` 0). Three
  advisories logged to `docs/review-findings.md` without a fix (P1/P2: minor comment inaccuracies in
  the two new gates; P3: a swallowed click in the new leg, safe direction, stable across repeats).
  Round 2's O1/O2/O3 re-checked and confirmed still genuinely advisory-shaped. Classified: converged
  (round 3 found nothing new after two genuine fix rounds). **Review-code loop ends here: zero
  blocking findings across 3 rounds.**
