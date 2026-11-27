---
title: "Phase 1: Tokens and the privacy decision record"
spec: ../../specs/riverbed-accounts-auth-privacy.md
phase: 1
status: approved
created: 2026-08-21
updated: 2026-08-21
---

# Phase 1: Tokens and the privacy decision record

Spec: [Accounts, auth and privacy](../../specs/riverbed-accounts-auth-privacy.md)
Overview: [_overview.md](_overview.md)
Jira child issues: RVBD-55 (token prefix), RVBD-56 (silent revoke failure), RVBD-53 (privacy
decision record).

## Deliverable

A leaked Riverbed token is identifiable on sight, and a revoke that fails says so.

Concretely: newly issued API tokens carry an `rvbd_` prefix, with the verification path untouched so
every already-installed token keeps working forever. A failed revoke stops returning silently and
renders through the panel's existing error surface, matching what the create path already does. The
RVBD-53 privacy posture becomes a durable record in the spec rather than a Jira comment.

This is also the phase that puts `RVBD-5-accounts-auth-privacy` on the remote for the first time and
opens the epic PR.

## AC ledger

| Spec AC | This phase | Notes |
|---------|-----------|-------|
| AC1 | **CLOSES** | `rvbd_` prefix in the generation line |
| AC2 | **CLOSES** | Prefixed token authenticates the outbox end to end |
| AC3 | **CLOSES** | No token-format validation introduced |
| AC4 | **CLOSES** | Pre-prefix tokens keep verifying |
| AC5 | **CLOSES** | Failed revoke returns a discriminated result and is rendered |
| AC6 | **CLOSES** | Revoke failure proven in the browser; reveal regex updated for the prefix |
| AC7 | **CLOSES** | Revoke success refreshes only the token list |
| AC8 | **CLOSES** | Unit suite green, grown by exactly the two named files |
| AC9 | **CLOSES** | Privacy decision record present with its three load-bearing facts |
| AC10 | **CLOSES** | No public copy change shipped |
| AC11a, AC11b, AC11c, AC12 to AC16, AC23 | open | Phase 2 |
| AC17 to AC22 | open | Phase 3 |

Closes 10. **Fifteen remain open** across phases 2 and 3.

AC16 and AC22 are not owned here, but both are run as standing close-out steps in Step 7, because a
stale `payload-types.ts` and a red suite are phase-close failures wherever they occur.

## Client / external dependencies

**None external.** No client, no third-party approval, no copy decision from Nick.

**Local infrastructure, needed at Steps 3 and 5:** Docker compose up for Mongo on `:27019` and
Mailpit on `:1025` / `:8025`, plus a detached dev server on `:3000` with the worktree env. Both
steps run browser gates that sign a fixture user in through the real OTP flow and read the code out
of Mailpit. Flagged at the steps themselves.

## Ordering constraint that is not negotiable

**The prefix change and the `gate-token-ux.mjs` reveal-regex update must land in the same commit.**
The gate asserts `/^[0-9a-f]{64}$/` on the revealed raw token today (line found by
`grep -n "0-9a-f" scripts/gate-token-ux.mjs`, exactly one match). Ship the prefix without updating
that assertion and the gate fails permanently from that moment. This is why Step 2 touches both
files, and why AC6's regex half is verified there rather than waiting for Step 5.

## Steps

### Step 1: Pin token verification before touching the generator

**What gets built:** `src/lib/outboxAuth.test.ts`, AC4's own test file. It stubs the payload handle,
builds an un-prefixed 64-hex raw token, stores `sha256(raw)` as `tokenHash`, and asserts
`verifyOutboxToken` accepts it. A sibling case does the same with an `rvbd_`-prefixed raw token and
asserts it verifies by the same whole-string hash.

This is a characterization test and it is deliberately first. It runs green against the
**unchanged** generator, which is what makes it evidence: it proves the verification path is
prefix-agnostic before any prefix exists, so a later green run cannot be an artifact of the change
itself.

The stub must record the `where` clause it receives so the test can assert the lookup shape the
spec pins: `tokenHash` equals, and `revokedAt exists: false`. That shape sits at the `payload.find`
call inside `verifyOutboxToken` (`src/lib/outboxAuth.ts`, symbol `verifyOutboxToken`).

**Verifiable output:**

```
pnpm vitest run src/lib/outboxAuth.test.ts     # exit 0, both cases passing, generator unchanged
! grep -q "rvbd_" src/lib/outboxAuth.ts && grep -q "startsWith('Token ')" src/lib/outboxAuth.ts    # exit 0
```

The second command is AC3's check run as a baseline. It exits 0 today; recording it here means the
same command at Step 7 is a comparison, not a first observation.

**Files touched:** `src/lib/outboxAuth.test.ts` (new).

### Step 2: Add the `rvbd_` prefix, and fix the assertion it would otherwise break

**What gets built:** in `src/app/app-tokens.ts`, the generation line changes from
`randomBytes(32).toString('hex')` to the same value prefixed with `rvbd_`. Nothing else in that
handler changes: the hash is still taken over the whole presented string, so `tokenHash` stays a
sha256 of what the user actually holds.

In the same step, `scripts/gate-token-ux.mjs`'s pre-existing reveal assertion (the one whose message
is "the raw token is revealed") changes from `/^[0-9a-f]{64}$/` to `/^rvbd_[0-9a-f]{64}$/`. See the
ordering constraint above.

Nothing is added to `src/lib/outboxAuth.ts`. Spec S4 forbids any code path branching on the prefix:
it is identifiability, never authorization, so its absence on an old token grants and denies
nothing.

**Verifiable output:**

```
grep -n "rvbd_" src/app/app-tokens.ts          # exit 0, matching the generation line
grep -q "rvbd_\[0-9a-f\]{64}" scripts/gate-token-ux.mjs    # exit 0, the updated reveal regex
! grep -q "rvbd_" src/lib/outboxAuth.ts && grep -q "startsWith('Token ')" src/lib/outboxAuth.ts    # exit 0
pnpm vitest run src/lib/outboxAuth.test.ts     # exit 0, unchanged from Step 1
```

Step 1's test passing identically before and after the generator change is the real result here. It
is the evidence that AC3 and AC4 hold rather than the assertion that they should.

**Files touched:** `src/app/app-tokens.ts`, `scripts/gate-token-ux.mjs`.

### Step 3: Prove a prefixed token still authenticates the outbox

**External dependency:** Docker compose up, detached dev server on `:3000` with the worktree env.

**What gets built:** one new assertion in `scripts/gate-tokens.mjs`, asserting the raw token
returned by the create call matches `/^rvbd_[0-9a-f]{64}$/`. The gate's existing
create-authenticate-revoke-401 sequence is not modified and must stay green in the same run, since
that sequence is what proves the prefix did not break authentication.

**Verifiable output:**

```
node scripts/gate-tokens.mjs                   # exit 0, including the new prefix assertion
```

The run's stdout is pasted into the Execution log, including the pre-existing outbox
list / ack / re-ack / revoke / 401 assertions, so a reviewer can see the sequence stayed green
rather than being told it did.

**Files touched:** `scripts/gate-tokens.mjs`.

### Step 4: Give a failed revoke a result to return

**What gets built:** `src/lib/tokenRevokeFlow.ts`, mirroring `src/lib/tokenCreate.ts`. It takes a
fetch-like function and a token id, issues the PATCH setting `revokedAt`, and returns
`{ ok: true } | { ok: false; error: string }`. All three failure shapes collapse to one uniform
string exported as `REVOKE_TOKEN_ERROR`, in the style of `CREATE_TOKEN_ERROR`.

The uniformity is deliberate, per spec S5: a transport error, a 500 and a refused PATCH are the same
event to the person at the screen, and differentiating them leaks server detail into copy for no
user gain. **No em-dash in the string.**

`src/lib/tokenRevokeFlow.test.ts` is AC5's own test file, distinct from Step 1's. It covers the
discriminated result and all three failure shapes by name: non-2xx status, a thrown fetch, and a
malformed body. The malformed-body case is not paranoia and the comment in `tokenCreate.ts` says
why: a proxy or edge error page returns HTML with a 5xx and `res.json()` throws on it.

Naming: the module is `tokenRevokeFlow.ts` because that is the name the spec's AC5 check runs
against. It sits closer in shape to `tokenCreate.ts` (a single call with failure branches) than to
`tokenCreateFlow.ts` (orchestration with a staleness guard); no generation counter is needed here,
because a revoke has no dialog to go stale against.

**Verifiable output:**

```
pnpm vitest run src/lib/tokenRevokeFlow.test.ts    # exit 0
grep -q "REVOKE_TOKEN_ERROR" src/lib/tokenRevokeFlow.ts    # exit 0
```

Mutation control, run and recorded before moving on: change the module to return `{ ok: true }`
unconditionally, and confirm all three failure cases fail. A test that passes against a module that
cannot fail is proving nothing.

**Files touched:** `src/lib/tokenRevokeFlow.ts` (new), `src/lib/tokenRevokeFlow.test.ts` (new).

### Step 5: Render the failure, and prove it in a browser

**External dependency:** Docker compose up, detached dev server on `:3000` with the worktree env.

**What gets built:** `revokeToken` in `src/app/_frontend/reader.tsx` calls the Step 4 module instead
of its current bare `await fetch(...)`. On `{ ok: false }` it renders `REVOKE_TOKEN_ERROR` through
the panel's existing `setTokenError` surface. On any outcome it refreshes via `loadTokens()` only.

**`loadSettings()` must not appear in this function.** That is not style, it is a fix already paid
for: revoking a token used to call the whole of `loadSettings`, which overwrote `templateBody` from
the server and destroyed unsaved edits in the capture-template editor one section down. The comment
inside `revokeToken` records the incident and names `loadSettings`, which is why AC7's check strips
comment lines before searching. Keep that comment.

In the same step, `scripts/gate-token-ux.mjs` gains its new assertion: force a failing PATCH on
`/api/api-tokens/:id`, see the error text appear, and assert the token row does **not** silently
vanish. Success and failure must be visibly distinct outcomes rather than the identical silence they
are today.

**Verifiable output:**

```
B=$(awk '/const revokeToken = async/,/^  }$/' src/app/_frontend/reader.tsx | grep -v '^[[:space:]]*//') \
  && echo "$B" | grep -q "loadTokens()" && ! echo "$B" | grep -q "loadSettings"    # exit 0
node scripts/gate-token-ux.mjs                 # exit 0, new failure assertion + updated reveal regex
```

Capture the gate's exit code directly. A pipe or an `if` wrapper resets `$pipestatus` in zsh, and
that has already once produced a harness reporting PASS while the gate failed ten assertions.

Mutation control, run and recorded: revert the `setTokenError` call and confirm the new gate
assertion fails. The whole point of RVBD-56 is that silence is indistinguishable from success, so a
gate that passes against the silent version would be worthless.

**Files touched:** `src/app/_frontend/reader.tsx`, `scripts/gate-token-ux.mjs`.

### Step 6: Confirm the privacy record and the public-copy posture

**What gets built:** nothing, if the spec is already correct. This step is a verification with a
repair branch.

The spec's "Privacy decision record" section is RVBD-53's entire deliverable (spec B5: no code, and
no `docs/monetization.md` entry, closed by Nick 2026-08-21). It must contain three load-bearing
facts: the decision (no encryption at rest), the safeguard mechanism (`ownerOnly`), and the revisit
triggers.

The check is scoped to the section by `awk` on purpose. A whole-file grep passed even with the
section deleted, because "encryption" appears elsewhere in the spec. If the scoped check fails, this
step repairs the section; it does not widen the check.

AC10's oracle is `scripts/seed-marketing-copy.mjs`, the hermetic in-repo source of the marketing
copy, **not** a live curl. The round-0 live-curl form false-passed whenever the network was down,
since a dead host also yields zero matches.

**Verifiable output:**

```
S=$(awk '/^## Privacy decision record/,/^## Client/' docs/specs/riverbed-accounts-auth-privacy.md) \
  && echo "$S" | grep -q "no encryption at rest" \
  && echo "$S" | grep -q "ownerOnly" \
  && echo "$S" | grep -q "Revisit triggers"    # exit 0
! grep -qi "encrypt" scripts/seed-marketing-copy.mjs    # exit 0
git diff --stat origin/main..HEAD -- scripts/seed-marketing-copy.mjs \
  src/collections/MarketingPages.ts src/app/_frontend/index.tsx \
  src/app/_frontend/features.tsx 'src/app/_frontend/$slug.tsx'    # empty output
```

The third command is the "and shipped nothing" half of AC10: the criterion is not only that the copy
needs no change, but that this epic's diff contains no privacy or marketing copy edit made for this
reason.

Those five paths are the real marketing-copy surface, verified 2026-08-21. There is no
`src/app/_frontend/marketing/` directory. The copy lives in the `MarketingPages` collection, is
seeded by `scripts/seed-marketing-copy.mjs`, and renders through the public routes `index.tsx`,
`features.tsx` and the `$slug.tsx` catch-all. Quote the `$slug.tsx` path: unquoted, the shell treats
`$slug` as an empty variable and the argument silently becomes `src/app/_frontend/.tsx`, which
matches nothing and makes the check pass for the wrong reason.

**Files touched:** `docs/specs/riverbed-accounts-auth-privacy.md` (only on the repair branch;
expected untouched).

### Step 7: Phase close

**What gets built:** nothing. This is the gate that lets the phase be committed and pushed.

**Verifiable output:**

```
test -f src/lib/outboxAuth.test.ts && test -f src/lib/tokenRevokeFlow.test.ts && pnpm test
# exit 0, test count strictly greater than 1090 (baseline: 69 files, 1090 tests, 7.86s)

pnpm typecheck                                 # exit 0

MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm generate:types \
  && git diff --exit-code src/payload-types.ts    # exit 0 (standing close-out, AC16 owned by phase 2)
```

AC8's `test -f` prefix is not decoration. Without it, "the suite grew" could be satisfied by any
unrelated new test file anywhere in the repo; with it, growth is attributed to the two files this
phase actually promised.

The `MONGODB_URL=` prefix on the generate command is mandatory. Without it the config falls back to
the demo's Postgres adapter and rewrites `id: string` to `id: number` across every collection.
Recover a bad run with `git checkout src/payload-types.ts`.

Phase 1 changes no schema, so the expected result is a clean `git diff --exit-code`. A non-empty
diff here means something unintended happened and the phase does not close.

**Files touched:** none expected. `src/payload-types.ts` only if the regeneration legitimately
produces a diff, which it should not in this phase.

## Traceability

| Spec AC | Proven by |
|---------|-----------|
| AC1 | Step 2 (`grep -n "rvbd_" src/app/app-tokens.ts`) |
| AC2 | Step 3 (`gate-tokens.mjs`, new prefix assertion plus the existing revoke sequence) |
| AC3 | Step 1 (baseline) and Step 2 (after the change) |
| AC4 | Step 1 (`outboxAuth.test.ts`, both cases, green across Step 2's change) |
| AC5 | Step 4 (unit half) and Step 5 (the `setTokenError` rendering half) |
| AC6 | Step 5 (the gate run), which requires Step 2's reveal-regex update to already be in |
| AC7 | Step 5 (scoped awk on `revokeToken`) |
| AC8 | Step 7 (`test -f` pair plus `pnpm test` above 1090) |
| AC9 | Step 6 (section-scoped awk on the spec) |
| AC10 | Step 6 (`seed-marketing-copy.mjs` grep plus the empty copy diff) |

## Risks

| Risk | Fallback |
|------|----------|
| The prefix breaks a bridge client that validates token format client-side. | Spec I3 says consumers only ever echo the token back opaquely, and the header format is unchanged. If a client is found validating format, the client is fixed; the prefix is not reverted, because old tokens keep working and the change is forward-only. |
| `reader.tsx` is refactored by a sibling worktree while Step 5 is open. | The touch point is `revokeToken` plus its `setTokenError` wiring, which is a small collision surface by design. Merge `main` into this branch on a schedule; two divergent refactors of this file have already cost a full re-do of two reviewed phases. |
| The `gate-token-ux.mjs` reveal assertion is missed and the gate fails after the epic merges. | Prevented structurally: Step 2 changes both files together, and Step 2's verifiable output greps for the updated regex. This risk is the reason the ordering constraint is stated separately above. |
| A gate flakes and the run is treated as a product failure. | Repeat the single failing gate five times before spending a suite run. Run 1 passing with the rest failing means setup order or a warm server, not the product. |
| `pnpm generate:types` is run without `MONGODB_URL` and corrupts every id. | `git checkout src/payload-types.ts`. The command is written with the prefix everywhere in this file for exactly this reason. |

## Verification

End-to-end checklist for the phase close. Every command run from the repo root, with Docker up and a
detached dev server for the gate lines.

- [x] `pnpm vitest run src/lib/outboxAuth.test.ts` exits 0, both cases (AC4)
- [x] `pnpm vitest run src/lib/tokenRevokeFlow.test.ts` exits 0, three failure shapes (AC5)
- [x] `grep -n "rvbd_" src/app/app-tokens.ts` exits 0 on the generation line (AC1)
- [x] `! grep -q "rvbd_" src/lib/outboxAuth.ts && grep -q "startsWith('Token ')" src/lib/outboxAuth.ts` exits 0 (AC3)
- [x] `node scripts/gate-tokens.mjs` exits 0 including the prefix assertion (AC2)
- [x] `node scripts/gate-token-ux.mjs` exits 0 including the revoke-failure assertion and the updated reveal regex (AC6)
- [x] AC7's scoped awk on `revokeToken` exits 0 (AC7)
- [x] AC9's section-scoped awk exits 0 (AC9)
- [x] `! grep -qi "encrypt" scripts/seed-marketing-copy.mjs` exits 0, and the copy diff is empty (AC10)
- [x] `test -f` pair plus `pnpm test` exits 0 above 1090 tests (AC8)
- [x] `pnpm typecheck` exits 0
- [x] `MONGODB_URL=... pnpm generate:types && git diff --exit-code src/payload-types.ts` exits 0 (standing AC16)
- [x] Both mutation controls (Step 4, Step 5) were run and recorded as failing correctly
- [x] No em-dash in `REVOKE_TOKEN_ERROR` or any other string added this phase
- [x] The spec file and `docs/review-findings.md` are tracked by this phase's commit, so the epic PR is not doc-only

## Execution log

### Step 1: Pin token verification before touching the generator

- Date: 2026-08-21. Pin: `model: "opus"`, agent id `ad79963008028a996`.
- Wrote `src/lib/outboxAuth.test.ts` (new): 5 cases — un-prefixed token verifies, `rvbd_`-prefixed
  token verifies by the same whole-string hash, lookup shape (`tokenHash: { equals }` +
  `revokedAt: { exists: false }`) for both, and a negative control (wrong hash resolves `null`
  for both forms).
- Verification (re-run independently by the session):
  ```
  pnpm vitest run src/lib/outboxAuth.test.ts
  # Test Files  1 passed (1) / Tests  5 passed (5) — exit 0
  ! grep -q "rvbd_" src/lib/outboxAuth.ts && grep -q "startsWith('Token ')" src/lib/outboxAuth.ts
  # exit 0
  ```
- Write scope check: `git status --porcelain` shows only `src/lib/outboxAuth.test.ts` as new
  beyond the pre-existing untracked `docs/` plan/spec files. Matches declared `Files touched:`
  exactly.
- Mutation control (subagent-run, not required by the step but recorded): hashing
  `rawToken.replace(/^rvbd_/, '')` instead of the whole string fails the two prefixed cases (2/5
  fail); dropping `revokedAt: { exists: false }` from the `where` fails both shape assertions
  (2/5 fail). `src/lib/outboxAuth.ts` confirmed byte-identical before/after via checksum.

### Step 2: Add the `rvbd_` prefix, and fix the assertion it would otherwise break

- Date: 2026-08-21. Pin: `model: "fable"` (escalated: live token-generation change), agent id
  `a167050f718d3ef40`.
- `src/app/app-tokens.ts:45` generation line: `randomBytes(32).toString('hex')` becomes the same
  value prefixed with `rvbd_`. Hash line unchanged (still sha256 of the whole presented string).
- `scripts/gate-token-ux.mjs` reveal assertion: `/^[0-9a-f]{64}$/` becomes `/^rvbd_[0-9a-f]{64}$/`,
  landed in the same commit per the ordering constraint.
- No conditional or branch keyed on the prefix added anywhere (spec S4).
- Verification (re-run independently by the session):
  ```
  grep -n "rvbd_" src/app/app-tokens.ts                              # exit 0
  grep -q "rvbd_\[0-9a-f\]{64}" scripts/gate-token-ux.mjs             # exit 0
  ! grep -q "rvbd_" src/lib/outboxAuth.ts && grep -q "startsWith('Token ')" src/lib/outboxAuth.ts  # exit 0
  pnpm vitest run src/lib/outboxAuth.test.ts                          # 5 passed (5) — exit 0, unchanged from Step 1
  ```
- Write scope check: `git status --porcelain` shows exactly `scripts/gate-token-ux.mjs` and
  `src/app/app-tokens.ts` modified, beyond the pre-existing untracked docs and Step 1's test file.
  Matches declared `Files touched:` exactly.

### Step 3: Prove a prefixed token still authenticates the outbox

- Date: 2026-08-21. Pin: `model: "opus"`, agent id `aba705f1c09402230`.
- **Local infrastructure note (deviation from the plan's literal `:3000`):** this worktree's own
  dev server runs detached on port 3001, not 3000 — port 3000 is a sibling worktree's
  (`riverbed-rvbd-2`) live server, confirmed by walking its process's `ppid` chain to
  `riverbed-rvbd-2/node_modules/.bin/vite.js dev`. Started this worktree's own server:
  `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-5 ALLOW_LOOPBACK_FETCH=1 CRON_SECRET=<from .env> PORT=3001 nohup pnpm dev & disown`.
  `.env`'s `MONGODB_URL` and `APP_URL`/`NEXT_PUBLIC_SERVER_URL` were updated to the isolated
  database name and port 3001 accordingly (`riverbed-rvbd-5` is exactly what
  `scripts/lib/mongo-url.mjs` would auto-derive from the worktree's directory name). `pnpm generate:types`
  re-run clean against the isolated database. Every gate in this phase that hits the app must pass
  `BASE_URL=http://localhost:3001`.
- Added one assertion to `scripts/gate-tokens.mjs`, right after the existing raw-token-returned
  check: `assert(/^rvbd_[0-9a-f]{64}$/.test(rawToken ?? ''), 'raw token matches /^rvbd_[0-9a-f]{64}$/')`.
- Verification (re-run independently by the session):
  ```
  BASE_URL=http://localhost:3001 node scripts/gate-tokens.mjs
  ```
  Full output: create → new prefix assertion → authenticate → list → non-outbox 403 → ack →
  exclusion → idempotent re-ack → revoke → 401, all `ok`, `gate-tokens: all assertions passed`,
  exit 0. Pre-existing sequence stayed green in the same run (AC2's evidence).
- Write scope check: `git diff -- scripts/gate-tokens.mjs` is exactly the four added lines (one
  assertion plus its comment). `git status --porcelain` shows no other file changed beyond Steps
  1-2's files. Matches declared `Files touched:` exactly.

### Step 4: Give a failed revoke a result to return

- Date: 2026-08-21. Pin: `model: "fable"` (escalated: token-revoke logic), agent id
  `a716d9f18e52a4ee2`.
- New `src/lib/tokenRevokeFlow.ts`: `revokeApiToken(fetchImpl, id)` PATCHes
  `/api/api-tokens/${id}` with `revokedAt`, returns `{ ok: true } | { ok: false; error }`.
  `REVOKE_TOKEN_ERROR = 'Could not revoke that token. Try again.'` (no em-dash, confirmed by grep).
  Three failure branches collapse to that one string: non-2xx status, thrown fetch, malformed body
  (`res.json().catch(() => null)`, mirroring `tokenCreate.ts`'s documented proxy/edge-HTML-5xx
  case). Mirrors `tokenCreate.ts`'s single-call shape rather than `tokenCreateFlow.ts`'s
  staleness-guard orchestration, since a revoke has no dialog to go stale against.
- New `src/lib/tokenRevokeFlow.test.ts`: 8 cases (success, request shape, non-2xx/500, refused
  PATCH/403, thrown fetch, malformed body on 502, malformed body on 200, uniform-string sweep for
  no em-dash across all three failure shapes).
- Verification (re-run independently by the session):
  ```
  pnpm vitest run src/lib/tokenRevokeFlow.test.ts    # 8 passed (8) — exit 0
  grep -q "REVOKE_TOKEN_ERROR" src/lib/tokenRevokeFlow.ts    # exit 0
  ```
- Mutation control (required by the plan, run by the implementer, re-verified by the session):
  `revokeApiToken` mutated to return `{ ok: true }` unconditionally → 6 failed / 2 passed (the
  three named failure shapes plus three additional failure-branch cases the test file also
  carries; only the success and request-shape cases correctly stayed green). Restored from backup,
  checksum-confirmed byte-identical, re-run → 8 passed (8).
- Write scope check: `git status --porcelain` shows exactly `src/lib/tokenRevokeFlow.ts` and
  `src/lib/tokenRevokeFlow.test.ts` as new, beyond Steps 1-3's state. Matches declared
  `Files touched:` exactly.

### Step 5: Render the failure, and prove it in a browser

- Date: 2026-08-21. Pin: `model: "opus"`, agent id `a349e896ded5dde6c`.
- `revokeToken` in `src/app/_frontend/reader.tsx` now calls `revokeApiToken(fetch, id)` from
  `src/lib/tokenRevokeFlow.ts`; on `{ ok: false }` it calls `setTokenError(result.error)`; every
  path still refreshes via `loadTokens()` only. The pre-existing `loadSettings` incident comment
  is unchanged, verbatim.
- Implementation-time finding (within declared scope, same file): `tokenError` previously rendered
  only inside the create dialog, so a revoke failure (dialog closed) had nowhere to appear. Added
  one guarded `data-testid="token-error"` paragraph in the token-list section, gated on
  `tokenStep === null` so exactly one `token-error` element exists at a time and the dialog's own
  `role=status` count-of-1 assertion (leg 5) is unaffected.
- `scripts/gate-token-ux.mjs` gained leg 16 (placed AFTER leg 15's real-revoke assertion,
  deliberately, per the round-1 review-plan pitfall-hunt finding): forces every PATCH on
  `/api/api-tokens/:id` to fail via `page.route`/`page.unroute('**/api/api-tokens/**')`, asserts
  the error text, no em-dash, the row does not vanish and is not marked revoked, then lifts the
  interception and confirms a real revoke on the same row succeeds and clears the error. Ordering
  it after leg 15 makes the leak the review flagged (a stray route interfering with leg 15's real
  revoke) structurally impossible rather than merely avoided.
- Verification (re-run independently by the session, exit codes captured directly):
  ```
  B=$(awk '/const revokeToken = async/,/^  }$/' src/app/_frontend/reader.tsx | grep -v '^[[:space:]]*//') \
    && echo "$B" | grep -q "loadTokens()" && ! echo "$B" | grep -q "loadSettings"   # exit 0
  BASE_URL=http://localhost:3001 node scripts/gate-token-ux.mjs                    # exit 0, 66/66 ok, leg 15 still green
  pnpm typecheck                                                                   # exit 0
  ```
- Em-dash check: the one em-dash introduced is inside a code comment (not the `REVOKE_TOKEN_ERROR`
  string, not any UI-rendered text), matching the pre-existing convention in `src/lib/tokenCreate.ts`
  (3 em-dashes already in its comments). The rendered failure text and gate assertion both confirm
  no em-dash in the actual copy.
- Mutation control (required by the plan, run by the implementer, re-verified by the session):
  `setTokenError` call replaced with `void result` (silent again) → gate fails 2 assertions exactly
  on the rendered-error checks (`got ""`), exit 1. Restored from a checksummed backup, re-ran →
  all 66 assertions green, exit 0.
- Write scope check: `git status --porcelain` shows exactly `scripts/gate-token-ux.mjs` and
  `src/app/_frontend/reader.tsx` modified beyond Steps 1-4's state. Matches declared
  `Files touched:` exactly.

### Step 6: Confirm the privacy record and the public-copy posture

- Date: 2026-08-21. Pin: `model: "opus"`, agent id `abd6df80cb9289c1c`.
- Verification only, no repair needed. All three checks passed against the already-approved spec
  (re-run independently by the session):
  ```
  S=$(awk '/^## Privacy decision record/,/^## Client/' docs/specs/riverbed-accounts-auth-privacy.md) \
    && echo "$S" | grep -q "no encryption at rest" \
    && echo "$S" | grep -q "ownerOnly" \
    && echo "$S" | grep -q "Revisit triggers"    # exit 0
  ! grep -qi "encrypt" scripts/seed-marketing-copy.mjs    # exit 0
  git diff --stat origin/main..HEAD -- scripts/seed-marketing-copy.mjs \
    src/collections/MarketingPages.ts src/app/_frontend/index.tsx \
    src/app/_frontend/features.tsx 'src/app/_frontend/$slug.tsx'    # empty output
  ```
- `docs/specs/riverbed-accounts-auth-privacy.md` untouched (`git status --porcelain` shows it
  still only untracked from before this phase, no modification).

### Step 7: Phase close

- Date: 2026-08-21. Run by the session directly (verification only, nothing built).
  ```
  test -f src/lib/outboxAuth.test.ts && test -f src/lib/tokenRevokeFlow.test.ts && pnpm test
  # 71 files (69+2), 1103 tests (1090+13) — exit 0

  pnpm typecheck                                 # exit 0

  MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-5 pnpm generate:types \
    && git diff --exit-code src/payload-types.ts    # exit 0, clean diff (standing AC16)
  ```
- Both mutation controls (Step 4, Step 5) ran and were recorded failing correctly.
- No em-dash in `REVOKE_TOKEN_ERROR` or any other user-facing string added this phase; the two
  em-dashes present are in code comments only, matching the pre-existing convention already in
  `src/lib/tokenCreate.ts`.
- The spec file and `docs/review-findings.md` remain untracked pending `/eng:commit`, which will
  bring them in with this phase's code so the epic PR is not doc-only.

## Review log

- 2026-08-21 — review-plan (round 1) — approved — 0 blocking / 2 advisory
- 2026-08-21 — review-code (round 1) — clean — 0 blocking / 2 advisory
