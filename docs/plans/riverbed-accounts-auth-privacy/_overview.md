---
title: "Accounts, auth and privacy: plan overview"
spec: ../../specs/riverbed-accounts-auth-privacy.md
status: approved
branch: RVBD-5-accounts-auth-privacy
epic: RVBD-5
created: 2026-08-21
updated: 2026-08-21
---

# Accounts, auth and privacy: plan overview

Spec: [Accounts, auth and privacy](../../specs/riverbed-accounts-auth-privacy.md) (`status: approved`,
8 review rounds, 3 confirmed stalls resolved by Nick's decisions).

Epic: [RVBD-5](https://nlvogel.atlassian.net/browse/RVBD-5). All three phase Tasks parent to that
existing Epic. No duplicate Epic is created (Nick, 2026-08-21). Jira was unreachable when this plan
was written, so no phase file carries a `jira:` key yet; the session fills each one in after it
creates the issues.

## Deliverable

An account lifecycle that keeps the site's own promise, "your reading stays yours", from sign-in
through deletion. Three phases: identifiable and honestly-failing API tokens plus the durable
privacy decision record; account deletion that provably removes one user's data and nobody else's;
and the account page reaching feature parity with the reader's own preferences, with the
verify-existing login stories converted from assertion into proof.

## Integration branch

`RVBD-5-accounts-auth-privacy`, cut from `main`, already checked out in this worktree.

Verified 2026-08-21: the branch tracks `origin/main` and is 0 ahead / 0 behind it, and
`git ls-remote --heads origin RVBD-5-accounts-auth-privacy` returns nothing. **The branch exists
locally only and has never been pushed.** Phase 1's `/eng:review-code` close is the first push, and
it is the push that opens the epic PR.

`docs/specs/riverbed-accounts-auth-privacy.md` and `docs/review-findings.md` are currently
untracked. They become tracked on phase 1's commit, which is what keeps the repo's no-doc-only-PR
rule satisfied.

## Lanes

**Sequential, no lanes.** One worktree, one branch, phases 1 then 2 then 3 in order.

The reason is concrete rather than stylistic: phase 2 and phase 3 both edit
`src/app/_frontend/AccountPanel.tsx`, a 195-line file that gains a delete section in phase 2 and a
preferences section in phase 3. Parallel worktrees would produce a guaranteed conflict in that file
and buy nothing, because there is no third stream of work to overlap them with.

Phase 1 is independent of both in code terms (it touches `src/app/app-tokens.ts`, `src/lib/`, and
`revokeToken` in `reader.tsx`) but still runs first, because it is the smallest phase, it carries
the RVBD-53 documentation that cannot ride a doc-only PR, and it is the phase that establishes the
branch on the remote.

`main` is merged into this branch on a schedule for the life of the project branch, per the
recorded lesson and the spec's reader.tsx contention constraint.

## Phase ledger

| Phase | File | Jira child issues | Closes | Status |
|-------|------|-------------------|--------|--------|
| 1 | [phase-1-tokens-and-privacy-record.md](phase-1-tokens-and-privacy-record.md) | RVBD-55, RVBD-56, RVBD-53 | AC1 to AC10 | draft |
| 2 | [phase-2-account-deletion.md](phase-2-account-deletion.md) | RVBD-52 (deletion) | AC11a, AC11b, AC11c, AC12 to AC16, AC23 | draft |
| 3 | [phase-3-preferences-and-verify-existing.md](phase-3-preferences-and-verify-existing.md) | RVBD-52 (preferences, verify-existing) | AC17 to AC22 | draft |

Each phase gets its own just-in-time `/eng:review-plan` pass immediately before implementation, per
the pipeline. Phase 2's and phase 3's step detail is written to be reviewed against what the
preceding phase actually shipped, not against what this file predicted.

## AC rollup

The durable ownership reference. Every acceptance criterion in the spec is owned by exactly one
phase. AC11 is split into AC11a, AC11b and AC11c by the spec itself.

| AC | Subject | Phase | Oracle |
|----|---------|-------|--------|
| AC1 | `rvbd_` prefix in the generation line | 1 | grep, `src/app/app-tokens.ts` |
| AC2 | Prefixed token authenticates the outbox end to end | 1 | `scripts/gate-tokens.mjs` |
| AC3 | No token-format validation introduced | 1 | grep pair, `src/lib/outboxAuth.ts` |
| AC4 | Pre-prefix tokens keep verifying | 1 | `src/lib/outboxAuth.test.ts` |
| AC5 | Failed revoke returns a discriminated result | 1 | `src/lib/tokenRevokeFlow.test.ts` |
| AC6 | Revoke failure visible in browser; reveal regex updated | 1 | `scripts/gate-token-ux.mjs` |
| AC7 | Revoke success refreshes only the token list | 1 | scoped awk, `reader.tsx` |
| AC8 | Unit suite green, grown by exactly the two named files | 1 | `pnpm test`, count above 1090 |
| AC9 | Privacy decision record present with its three facts | 1 | scoped awk, the spec file |
| AC10 | No public copy change shipped | 1 | grep, `scripts/seed-marketing-copy.mjs` |
| AC11a | Bootstrap lookup is the only `overrideAccess: true`, non-destructive (structure guard) | 2 | scoped awk + `accountDelete.test.ts` |
| AC11b | Cascade threads the acting user with explicit `overrideAccess: false` (structure guard) | 2 | scoped awk + `accountDelete.test.ts` |
| AC11c | **The security property.** Two-user isolation across every store, real data, non-vacuous | 2 | `gate-account-delete.mjs --case=isolation` |
| AC12 | Cascade covers nine owner-scoped collections plus the Waitlist row; shared data untouched | 2 | `gate-account-delete.mjs --case=cascade` |
| AC13 | Better Auth identity removed across `user`, `session`, `account`, `verification`, `passkey` | 2 | `gate-account-delete.mjs --case=identity` |
| AC14 | Explicit armed confirmation; dismissing deletes nothing | 2 | `gate-account-delete.mjs --case=confirm` |
| AC15 | Session ends and the email is freed | 2 | `gate-account-delete.mjs --case=session` |
| AC16 | `src/payload-types.ts` regenerated and committed for any schema change | 2 | `pnpm generate:types` + `git diff --exit-code` |
| AC17 | Four preference controls persist and read back | 3 | `gate-account-prefs.mjs --case=prefs` |
| AC18 | Email read-only, server side and client side | 3 | scoped awk + `gate-account-prefs.mjs --case=email` |
| AC19 | Existing login capabilities intact | 3 | four-way grep + `gate-d-passkey.mjs`, `probe-auth.mjs` |
| AC20 | Unauthenticated visitors land on `/login` | 3 | `gate-account-prefs.mjs --case=redirect` |
| AC21 | Closed registration leaks nothing | 3 | `scripts/gate-registration-closed.mjs` |
| AC22 | Suite green at every close; no doc-only PR; one epic PR | 3 | `pnpm test` + branch commit history |
| AC23 | `adminOrSelf` widening grants self-deletion and nothing else | 2 | `gate-account-delete.mjs --case=privilege` |

Totals: phase 1 closes 10, phase 2 closes 9, phase 3 closes 6. Twenty-five entries covering
AC1 to AC23 with AC11 split three ways. **Zero criteria are unowned and none is owned twice.**

### Two ownership decisions worth stating once

**AC16 is owned by phase 2, and repeated as a standing close-out step in phases 1 and 3.** Review
advisory A9 correctly noticed that AC16 sits under the spec's phase-2 heading while its own text
says "becomes runnable per phase". Phase 2 owns it because phase 2 carries the epic's only
collection-level change (`Users.delete` widening to `adminOrSelf`), so a schema drift would surface
there. Every phase still runs the regeneration command at close, because any phase could in
principle touch schema and a stale `payload-types.ts` has already once kept `tsc` and 1073 tests
green while the app threw at boot. Ownership is singular; the habit is universal.

**AC22 is closed by phase 3.** Its first half, `pnpm test` green, is an obligation at every phase
close and appears as a close-out step in all three files. Its second half is not: the branch-history
claim (every commit rides a code-carrying PR, the epic merges as one PR) is only evaluable once the
full branch history exists and only satisfiable at the moment the single epic PR opens. Both happen
at phase 3. Closing it earlier would be a partial reading dressed as a verdict.

## Verified facts carried into the plan

Recorded here once so no phase file re-derives them and no reviewer re-litigates them. All verified
2026-08-21 against this worktree.

**The spec's phase-2 dependency risk is already discharged.** Installed `better-auth` is `1.6.23`
(range `^1.6.23`). `node_modules/better-auth/dist/api/routes/update-user.mjs` exposes
`user.deleteUser` with `enabled`, `sendDeleteAccountVerification`, `beforeDelete`, `afterDelete` and
`deleteTokenExpiresIn`. Phase 2 does not block on a dependency decision. Phase 2 Step 1 re-runs the
confirmation anyway rather than trusting this line.

**The verification flow's real shape**, read from that same file, because it dictates the phase-2
gate's mechanics:

- `POST /auth/delete-user` with `sendDeleteAccountVerification` configured writes a verification row
  `{ identifier: 'delete-account-<token>', value: session.user.id }`, mails the link, and returns
  `{ success: true, message: 'Verification email sent' }`. It does **not** run `beforeDelete` or
  `afterDelete` at this point and deletes nothing.
- `GET /auth/delete-user/callback?token=...&callbackURL=...` calls `getSessionFromCtx` and throws
  `NOT_FOUND` when there is no session. **The link must be opened in the same browser context that
  still holds the session cookie.** This confirms review advisory A4 and is a hard constraint on the
  phase-2 Mailpit gate and on U2's copy.
- The callback path runs `beforeDelete(user, request)`, then `internalAdapter.deleteUser`,
  `deleteUserSessions`, `deleteAccounts`, clears the session cookie, runs
  `afterDelete(user, request)`, and redirects to `callbackURL`. Both callbacks receive the full
  Better Auth `user` object, which is what makes the spec's mandated
  `sweepAuthArtifacts(db, user)` signature workable: `user.id` and `user.email` are both in hand
  after the `user` row is gone.
- `callbackURL` passes through `originCheck`, so a relative `/` is safe and an arbitrary absolute
  URL is not.

**The `verification` store's real keys**, which the spec deliberately deferred to phase 2 and which
are now known from running code:

- This app's own deletion row: `identifier` is `delete-account-<token>`, `value` is the BA user id.
  The callback consumes it, so it is normally gone already by `afterDelete`.
- Email OTP rows: `identifier` is `toOTPIdentifier('email-verification', email)`, so the lowercased
  email is embedded in the identifier string.
- Magic link rows: `identifier` is the stored random token
  (`node_modules/better-auth/dist/plugins/magic-link/index.mjs`). **A magic-link verification row
  carries neither the email nor the user id and cannot be matched to a departed user at all.** Phase
  2 records this as a known, bounded residue rather than pretending to sweep it. Those rows expire
  on their own.
- `passkey` keys on `userId` and has no email field
  (`node_modules/@better-auth/passkey/dist/index.mjs`, schema block).

**The nine owner-scoped collections** confirm exactly as spec D1 lists them:
ApiTokens, CaptureTemplates, DotsSeen, Folders, ItemStates, OpmlImports, RefreshOutcomes, Saves,
Subscriptions (`grep -l "name: 'user'" src/collections/*.ts`).

**AC22's "no doc-only PR" half is a claim about the PR, not about each commit.** Review advisory A6
proposed asserting that every commit's diff touches a non-`docs/` path. Dry-run over
`origin/main~4..origin/main` with `--no-merges` found thirteen historical doc-only commits, all
legitimate: review-round records, phase closes, Jira-key corrections. Per-commit doc-only is this
repo's normal workflow. The assertion therefore runs on the aggregate `origin/main..HEAD` diff.
Phase 3 Step 6 carries the validated command and the reasoning. The filter is `awk`, not
`grep -cv`, because `grep -c` prints 0 on a true zero-match while exiting 1, which is review
advisory A8's trap.

**The marketing copy surface is five paths, and none of them is a `marketing/` directory.** The copy
lives in the `MarketingPages` collection, is seeded by `scripts/seed-marketing-copy.mjs`, and
renders through `src/app/_frontend/index.tsx`, `features.tsx` and the `$slug.tsx` catch-all. Phase 1
Step 6 uses those paths for AC10's "and shipped nothing" half.

**The mail transport needs widening before the deletion email can send.** `sendAuthEmail` in
`src/lib/authEmail.ts` accepts `AuthMailKind = 'magic-link' | 'otp'` only. The provider-agnostic
transport underneath it is `sendMail` in `src/lib/mailer.ts`. This is review advisory A5 and it is
phase 2 Step 2.

## Environment for every gate run

Per CLAUDE.md, unchanged for all three phases:

```
docker compose -f docker-compose.dev.yml up -d          # Mongo :27019, Mailpit :1025 / :8025
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=<any> PORT=3000 pnpm dev
```

The dev server is detached from the session (`nohup ... &` then `disown`) or run by Nick in his own
terminal. A session-owned server is killed mid-suite and the gates then record mass false failures.
Kill dev servers by PID, never by pattern: sibling worktrees each run their own `vite dev`.

## Approval log

- 2026-08-21 - phase breakdown and AC ownership - approved (no adjustments)

## Review log

- 2026-08-21 — review-plan (round 1, phase-1 pass) — approved — 0 blocking / 0 advisory
