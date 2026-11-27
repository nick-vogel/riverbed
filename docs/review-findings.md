# Review findings log

Append-only, chronological. One block per review round. Never deleted, never rewritten.
Format and rules: PIPELINE.md, "The review-findings log".

## 2026-08-21 — review-spec — riverbed-accounts-auth-privacy.md (round 1)
- A1. Item 2 — ACs 12, 13, 14 and 15 all name the identical command `node scripts/gate-account-delete.mjs`, distinguished only by comment text. A failing run cannot be attributed to a criterion; consider four named sub-gates or `--case` selectors. `docs/specs/riverbed-accounts-auth-privacy.md` AC12-AC15.
- A2. Item 2 — AC16's stated reason ("Cannot run meaningfully yet") is false; re-run against the current repo: `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm generate:types && git diff --exit-code --stat src/payload-types.ts` exits 0. The baseline is clean and worth recording as such. `docs/specs/riverbed-accounts-auth-privacy.md` AC16.
- A3. Item 6 — the Better Auth dependency the spec defers to phase 2 (I2, Constraints) is resolvable now, and the answer is yes: installed `better-auth@1.6.23` exposes `sendDeleteAccountVerification`, `beforeDelete`, `afterDelete` (`node_modules/better-auth/dist/api/routes/update-user.mjs`), and BA's internal adapter confirms it removes `session`, `account`, `user` rows itself (`node_modules/better-auth/dist/db/internal-adapter.mjs:148-161`). Recording the run removes the stated phase-2 stall risk.
- A4. Item 6 / Item 7 — BA's `/delete-user/callback` requires a live session in the browser that opens the email link (`update-user.mjs:357-360`); U2 only says "tells the user to check their email". Opening the link on a different device or after the session cookie expires 404s. The phase-2 Mailpit gate should fetch the link and load it in the same browser context, and U2's copy needs to say "in this browser".
- A5. Item 9 — B3 wires the deletion email "through the existing mail transport in `src/lib/authEmail.ts`", whose exported type admits only `'magic-link' | 'otp'`. The actual provider-agnostic transport is `sendMail` in `src/lib/mailer.ts`; `authEmail.ts` is a typed wrapper that must be widened.
- A6. Item 3 — AC22's second half (`git log --oneline main..HEAD  # every commit rides a code-carrying PR`) is a rubric-tier check dressed as a command; it requires a human to read a commit list and proves nothing at baseline (empty range). A command form exists: assert each commit's diff touches a non-`docs/` path.
- A7. Item 7 — D2's idempotency and crash-bias requirement ("zero-match deletes are success so a retry completes a partial run") has no acceptance criterion. AC12 proves only the happy path; a second `deleteUser` call or a mid-cascade throw-then-retry is untested.
- A8. Item 2 — AC7's `grep -c` prints `0` on a true pass but exits `1` (grep's own convention for zero matches). A harness capturing the exit code directly would read a correct pass as a failure; mirrors the repo memory "Capture a gate's exit code directly in zsh".
- A9. Item 1 — AC16 sits under the "Phase 2" heading while its own text says "becomes runnable per phase"; a planner deriving three phase files would attach it to phase 2 only, though it's schema-change-triggered and could land in any phase.
- A10. Item 2 — the spec anchors on `file:NNN` line numbers throughout (AC1, AC3, AC4, AC5, AC7, AC11, AC13, AC15, AC17, AC18, AC19, AC20, AC21, D1). All still resolve correctly today but rot silently after any edit, and `reader.tsx` is named in Constraints as a file sibling worktrees refactor in divergent directions. Matches the repo memory "Cite file and symbol, never file and line"; AC9's `src/access/roles.ts`, symbol `ownerOnly` is the form the rest should take.
- A11. Item 6 — "Client / external dependencies: None" understates the deletion flow's prod dependency: `src/lib/mailer.ts` documents that production points its env vars at Cloudflare Email Service. Deletion cannot complete without that provider delivering; worth one sentence given deletion is now email-gated.

## 2026-08-21 — review-spec — riverbed-accounts-auth-privacy.md (round 2)
- B1. Item 2 — AC1's grep (`grep -n "rvbd_" src/app/app-tokens.ts`) is not falsifiable against its own wording ("in the generation line"): it exits 0 on any occurrence, including a comment. AC2's gate does the real work, so this is belt only.
- B2. Item 2 — AC22's second command (`git log --oneline main..HEAD`) is still a rubric-tier check dressed as a command; it proved nothing at baseline (empty range) and stays unfixed. — possible regression of the 2026-08-21 (round 1) entry A6, same claim.
- B3. Item 2 — AC16's stated reason ("Cannot run meaningfully yet") is still false; the command runs today and exits 0, a recordable clean baseline. — possible regression of the 2026-08-21 (round 1) entry A2, same claim, unfixed.
- B4. Item 2 — the shared-command attribution problem got wider, not narrower: `node scripts/gate-account-delete.mjs` is now the sole check for five ACs (12, 13, 14, 15, 23, up from four), and `node scripts/gate-account-prefs.mjs` is the sole check for three (17, 18b, 20). A `--case`/`--only` selector would fix both families at once. — possible regression of the 2026-08-21 (round 1) entry A1, same underlying defect, now wider.
- B5. Item 2 — AC19's "both gates UNCHANGED by this epic" claim has no command form (asserted only in a comment), and its `&&`-chained gate invocation short-circuits, so a `gate-d-passkey.mjs` failure hides `probe-auth.mjs`'s result.
- B6. Item 2 — S4 claims "no code path may branch on the prefix (AC3 enforces this)", but AC3 greps only `src/lib/outboxAuth.ts`; a prefix branch in `app-outbox.ts` or `app-tokens.ts` would pass unnoticed. Either narrow S4 or widen AC3's grep scope.
- B7. Item 8 — AC12's gate comment under-covers D3: it names "Feeds/Items/Domains untouched" while D3 names six untouched collections (also Media, Posts, MarketingPages).
- B8. Item 6 — AC15 and AC21 require contradictory server env on the same port (`REGISTRATION_OPEN` unset vs. `=false`), and the spec's one env preamble covers neither case explicitly; a real sequencing dependency given CLAUDE.md's detached-dev-server trap.
- B9. Item 5 / Item 8 — AC20 duplicates an existing assertion: `scripts/gate-pages-relocate.mjs:105-107` already asserts logged-out `/account` redirects to `/login`, and `gate-d-passkey.mjs` carries a comment reserving that route/redirect matrix to `gate-pages-relocate.mjs` specifically to avoid duplicating assertions across gate scripts. Only AC20's `/reader` half is genuinely new.
- B10. Item 2 — D1's claim that Waitlist access "is admin-only in every operation" is slightly wrong: `src/collections/Waitlist.ts:29` sets `create: () => false`, denied to everyone including admin. The load-bearing inference (the sweep can't ride the reader-scoped Payload cascade) still holds via `delete: isAdmin`; this is a wording defect, not a logic one.
- B11. Item 6 — AC12's Waitlist fixture-seeding path is unstated: `create: () => false` means the gate cannot seed the row through Payload REST even as admin; the only paths are `POST /app-waitlist` (IP rate-limited) or a direct Mongo insert. Worth naming in the AC or phase 2's plan.
- B12. Item 1 — AC17 does not say which rendering of the account panel its gate drives; `AccountPanel` renders both standalone at `/account` and embedded from `reader.tsx` with a behavior-carrying `embedded` prop, and U1 says both get the feature while AC17 just says "from the account panel".
- B13. Item 8 — two coverage gaps carried forward unchanged: (i) D2's idempotency/crash-bias requirement ("zero-match deletes are success so a retry completes a partial run") still has no AC, AC12 proves only the happy path — possible regression of the 2026-08-21 (round 1) entry A7, same gap; (ii) B3 still wires the deletion email through `src/lib/authEmail.ts`, whose exported type `AuthMailKind` is `'magic-link' | 'otp'` and must be widened — possible regression of the 2026-08-21 (round 1) entry A5, same gap, unfixed.

## 2026-08-21 — review-spec — riverbed-accounts-auth-privacy.md (round 3)
- C3. Item 2 — S4 claims "no code path may branch on the prefix (AC3 enforces this)", but AC3 greps exactly one file (`src/lib/outboxAuth.ts`); low practical risk since that's the only verification path, fix is a repo-wide grep. — possible regression of the 2026-08-21 (round 2) entry B6, same claim, unfixed.
- C4. Item 7 — AC12's gate asserts three untouched shared collections (Feeds, Items, Domains) while D3 partitions six as shared (also Media, Posts, MarketingPages). — possible regression of the 2026-08-21 (round 2) entry B7, same gap, unfixed.
- C5. Item 3 — AC22's second line (`git log --oneline main..HEAD`) carries no pass/fail predicate and exits 0 on any range; inherently rubric tier, not command tier. — possible regression of the 2026-08-21 (round 1) entry A6 / (round 2) entry B2, same claim, unfixed across three rounds.
- C6. Item 7 — Better Auth's `/delete-user/callback` requires the emailed link be opened in the same browser holding the session (session lookup runs before the deletion hooks); not covered by U2, AC14, or AC15. Opening it elsewhere burns the verification token with no stated retry path. Elaborates on the 2026-08-21 (round 1) entry A4 (same underlying BA mechanic), now scoped to the missing retry-path gap specifically.
- C7. Item 6 — AC11(b)'s tripwire (counting `overrideAccess`/`collection:` tokens) implicitly requires `src/lib/accountDelete.ts`'s own comments to avoid those bare tokens, or the count is thrown off; this conflicts with this repo's documented convention of commenting exactly that phrase at exactly this kind of call (`src/access/roles.ts`: "asks for it explicitly with `overrideAccess: true`"; `src/lib/outboxAuth.ts`: "this lookup runs with overrideAccess: true").
- C8. Item 2 — AC11(b)'s mutation record names no module source and no command output, only a claimed PASS/FAIL/FAIL pattern; not independently reproducible from the spec text alone.
- C9. Item 7 — AC11(b)'s check uses `grep -c`, which counts matching LINES not occurrences, so two calls sharing one line would collapse to one count.
- C10. Item 1 — the Dry-run convention paragraph attributes all 2026-08-21 outputs to "checks rewritten in review round 1", but AC6 and AC11 were rewritten in round 2 and also carry that date; the attribution is now stale across three rounds of rewrites.
- C11. Item 2 — the spec still anchors on six `file:line` citations (`app-tokens.ts:45`, `outboxAuth.ts:24`, `auth.ts:23`, `auth.ts:130`, `auth.ts:124-136`, `gate-tokens.mjs:141-145`); all verify accurate today but rot silently on edit. Carries none of the three check forms (nothing wrong today). — possible regression of the 2026-08-21 (round 1) entry A10, same pattern, unfixed.

## 2026-08-21 — review-spec — riverbed-accounts-auth-privacy.md (round 4)
- D1. Item 2 — AC11a/AC11b use `grep -c`, which counts matching lines not occurrences; a second `overrideAccess: true` delete sharing a line with the bootstrap's `find` would pass both. — possible regression of the 2026-08-21 (round 3) entry C9, same primitive, unfixed (impact neutralized by fixing round 4's BLOCKING 1, the primitive itself is still wrong).
- D2. Item 2 — AC11b's count-equality check also rejects a correct module that hoists shared call options into a spread object rather than repeating them per line; B4 should state the per-call-site option shape it assumes.
- D3. Item 6 — the resolve-then-cascade seam has no unit-level oracle: AC11b's test hands `cascadeDelete` a fixture user directly, so nothing at unit level proves the id it deletes is the id the bootstrap actually resolved. Only the end-to-end gate (AC12/AC23) would catch a mismatch.
- D4. Item 4 — story 12 still maps to "AC 11", which after the split is a preamble carrying zero check blocks; should read AC11a, AC11b, 12, 13, 23.
- D5. Item 3 — AC22's second line (`git log --oneline main..HEAD`) is still a walkthrough dressed as a command, no pass condition, exits 0 on any history.
- D6. Item 2 — one exit code still serves many criteria, and the split widened the family rather than narrowing it: `gate-account-delete.mjs` is the sole check for five ACs, `gate-account-prefs.mjs` for three, and `pnpm vitest run src/lib/accountDelete.test.ts` is now the shared oracle for both AC11a and AC11b. — possible regression of the 2026-08-21 (round 1) entry A1 and (round 3) entry C4 [B4], same defect, now one family wider.
- D7. Item 10 — the approval log ends at "functional requirements" (2026-08-21) with no entry for the three product-owner decisions dated the same day that reshaped the ACs (Waitlist in the cascade, no monetization entry, the AC11 split); they are recorded inline with attribution elsewhere in the document, so this is bookkeeping rather than a gap in the record.
- D8. Item 6 — I2 and Constraints defer a Better Auth capability check to phase 2 that is runnable now and was run: installed `better-auth ^1.6.23` exposes `deleteUser.beforeDelete`/`afterDelete` and `sendDeleteAccountVerification`. Side note for D1: only the `/delete-user/callback` path (the one B3 uses) calls `deleteAccounts`; the direct `/delete-user` path deletes user and sessions only. D1's assumption holds for the chosen path.
- D9. Item 1 — D1 says the Waitlist row's access "is admin-only in every operation"; `src/collections/Waitlist.ts:29` sets `create: () => false`, stricter than admin-only. The load-bearing half (`delete: isAdmin`, so a reader-scoped cascade delete would throw Forbidden) is correct. — possible regression of the 2026-08-21 (round 2) entry B10, same wording defect, unfixed.

## 2026-08-21 — review-spec — riverbed-accounts-auth-privacy.md (round 5)
- E1. Item 2 — AC11b's static claim "any call omitting the option unbalances the counts" is false: `grep -c` counts lines not occurrences and `collection:` misses object shorthand; three formattings pass the static check while a delete omits `overrideAccess` (a hoisted rebalancing const, object shorthand, two calls on one line — the last is a real repo idiom at `src/lib/faviconResolver.ts:160,184`). Impact contained: AC11b's behavioral half still catches all three by strict equality. — possible regression of the 2026-08-21 (round 3) entry C9 and (round 4) entry D1, third round unfixed.
- E2. Item 2 — the same check false-rejects a correct module that hoists shared call options into a spread object; not a repo convention, so this stays advisory rather than blocking. — possible regression of the 2026-08-21 (round 4) entry D2, unfixed.
- E3. Item 6 — the resolve-to-cascade seam still has no unit-level oracle; `cascadeDelete`'s test receives a fixture user directly, proving nothing about whether that id matches what the bootstrap actually resolved. — possible regression of the 2026-08-21 (round 4) entry D3, unfixed.
- E4. Item 7 — the not-found path has no criterion: AC11a asserts the bootstrap's call trace and where clause, never its return value; a null return would run every cascade delete with `user: null, overrideAccess: false` (denied), while Better Auth still removes the identity, and nothing throws to trip D2's crash-bias ordering.
- E5. Item 4 — story 12 still maps to "AC 11", a preamble carrying zero check blocks after the split; should read AC11a, AC11b, 12, 13, 23. — possible regression of the 2026-08-21 (round 4) entry D4, unfixed.
- E6. Item 3 — AC22's second line (`git log --oneline main..HEAD`) is still a walkthrough dressed as a command, no pass predicate. — possible regression of the 2026-08-21 (round 1) entry A6, (round 2) entry B2, (round 3) entry C5 and (round 4) entry D5, unfixed across four rounds.
- E7. Item 2 — one exit code still serves many criteria, and the family widened again: `gate-account-delete.mjs` for five ACs, `gate-account-prefs.mjs` for three, `pnpm vitest run src/lib/accountDelete.test.ts` now for AC11a, AC11b, and the sweep. — possible regression of the 2026-08-21 (round 1) entry A1 and (round 4) entry D6, unfixed.
- E8. Item 2 — S4's enforcement claim ("no code path may branch on the prefix, AC3 enforces this") overreaches AC3's actual scope, which greps one file. — possible regression of the 2026-08-21 (round 2) entry B6 and (round 3) entry C3, unfixed.
- E9. Item 7 — AC12's gate under-covers D3's six-collection shared partition, naming only three (Feeds, Items, Domains). — possible regression of the 2026-08-21 (round 2) entry B7 and (round 3) entry C4, unfixed.
- E10. Item 1 — D1's Waitlist access description ("admin-only in every operation") is looser than reality; `create: () => false` denies admins too. Load-bearing inference still holds via `delete: isAdmin`. — possible regression of the 2026-08-21 (round 2) entry B10 and (round 4) entry D9, unfixed.
- E11. Item 6 — B3's deletion-email wiring through `src/lib/authEmail.ts` still needs its exported `AuthMailKind` type widened from `'magic-link' | 'otp'`; unstated in the spec. — possible regression of the 2026-08-21 (round 1) entry A5 and (round 2) entry B13(ii), unfixed.
- E12. Item 6 — AC15 and AC21 still require contradictory server env (`REGISTRATION_OPEN` unset vs. `=false`) on one port with no sequencing stated. — possible regression of the 2026-08-21 (round 2) entry B8, unfixed.
- E13. Item 7 — AC14's "inert until armed confirmation completes" doesn't match U2's actual flow (deletion completes only when the emailed link is opened in the same browser that holds the session); no stated retry path if opened elsewhere. — possible regression of the 2026-08-21 (round 3) entry C6, unfixed.
- E14. Item 10 — the approval log's "acceptance criteria, approved" line is dated 2026-08-19 and now predates four rounds of material AC rewrites, including the AC11 split; the three same-day product-owner decisions have no log entry, though each is attributed inline elsewhere. — possible regression of the 2026-08-21 (round 4) entry D7, unfixed.
- E15. Item 2 — the spec's six `file:line` anchors are all still accurate today but remain rot-prone against the repo's own "cite file and symbol" convention. — possible regression of the 2026-08-21 (round 1) entry A10, (round 3) entry C11, unfixed.
- E16. Item 7 — D2's idempotency requirement (zero-match deletes are success, so a retry completes a partial run) still has no AC; AC12 proves only the happy path. — possible regression of the 2026-08-21 (round 1) entry A7 and (round 2) entry B13(i), unfixed.

## 2026-08-21 — review-spec — riverbed-accounts-auth-privacy.md (round 6)
- F1. Item 6 — D1's `verification` sweep clause has no handle for magic-link rows: `identifier` is an opaque stored token and `value` is `JSON.stringify({ email })` taken un-lowercased from the request body. Neither of B4's two matching handles (lowercased email, resolved BA user id) matches. Practical residue is small (short expiry) but D1 claims coverage it cannot have.
- F2. Item 7 — D2's idempotency requirement still has no criterion; AC11c deletes once and never retries. — possible regression of the 2026-08-21 (round 1) entry A7, (round 2) B13(i) and (round 5) E16, fourth round unfixed.
- F3. Item 2 — one exit code now serves six acceptance criteria (AC11c, 12, 13, 14, 15, 23, all `gate-account-delete.mjs`). — possible regression of round 1 A1, round 4 D6 and round 5 E7, widened again.
- F4. Item 3 — AC22's second line (`git log --oneline main..HEAD`) is still a walkthrough dressed as a command, no pass predicate. — possible regression of A6, B2, C5, D5, E6, unfixed across five rounds.
- F5. Item 4 — story 12 still maps to "AC 11", which names no sub-criterion after the split; should read AC11a, AC11b, AC11c, 12, 13, 23. — possible regression of round 4 D4 and round 5 E5, unfixed.
- F6. Item 2 — S4's "no code path may branch on the prefix (AC3 enforces this)" still overreaches AC3's one-file grep scope. — possible regression of B6, C3, E8, unfixed.
- F7. Item 7 — AC12's gate names three untouched shared collections while D3 partitions six. — possible regression of B7, C4, E9, unfixed.
- F8. Item 1 — D1's "access is admin-only in every operation" is looser than `Waitlist.ts`'s `create: () => false`, which denies admins too. — possible regression of B10, D9, E10, unfixed.
- F9. Item 6 — B3's deletion email still routes through `authEmail.ts`, whose exported type must widen from `'magic-link' | 'otp'`. — possible regression of A5, B13(ii), E11, unfixed.
- F10. Item 6 — AC15 and AC21 still require contradictory `REGISTRATION_OPEN` state on one port with no sequencing stated. — possible regression of B8, E12, unfixed.
- F11. Item 7 — AC14's "inert until armed confirmation completes" still doesn't match U2's emailed-link completion flow, no retry path stated. — possible regression of C6, E13, unfixed.
- F12. Item 10 — the approval log's acceptance-criteria line is dated 2026-08-19 and now predates five rounds of material rewrites including two Nick decisions. — possible regression of D7, E14, unfixed.
- F13. Item 2 — six `file:line` anchors remain, all still accurate today but rot-prone against the repo's own convention. — possible regression of A10, C11, E15, unfixed.
- F14. Item 6 — round 5's finding that the resolve-to-cascade seam had no oracle is now genuinely CLOSED by AC11c, since the gate drives the real path end to end. Recorded so a later round does not re-raise it as open.

## 2026-08-21 — review-spec — riverbed-accounts-auth-privacy.md (round 7)
- G1. Item 2 — the widened export-count check is still evadable by an indented fourth export (`grep -c '^export'` misses anything not flush to column 0); a tab or space-indented rogue export passes and compiles clean. One-token fix: anchor on `^[[:space:]]*export` instead.
- G2. Item 1 — B4 says "three top-level functions"; the check counts three `^export` tokens of any kind, so a fourth `export type` alongside the three mandated functions satisfies B4 and fails the check (verified, exit 1) — the check is stricter than the requirement, not the usual direction of this defect class.
- G3. Item 6 — AC23's two-user fixture premise is defeated by `assignRoleOnCreate`: the first user created in an empty database becomes admin, and `adminOrSelf` returns bare `true` for an admin, so on a throwaway fixture reader A (created first) is actually an admin and the asserted 403 never fires. The gate must seed a prior user or assert both fixture users' role.
- G4. Item 2 — the FR preamble's stated reason for the email-verification flow ("a non-fresh session requires it") does not match how `better-auth@1.6.23` actually branches; the flow is unconditional once `sendDeleteAccountVerification` is configured. Design conclusion unchanged, rationale text is stale.
- G5. Item 6 — the deletion callback requires a live session in the same browser that holds the cookie (`getSessionFromCtx` throws NOT_FOUND without one); nothing in U2, S2, or I1 states this, so the phase-2 gate must open the Mailpit link in the same browser context.
- G6. Item 2 — three "unchanged by this epic" sub-claims (AC19, AC17, AC10) carry no command form; each is expressible as `git diff --exit-code main..HEAD -- <paths>`.
- G7. Item 2 — frontmatter `created: 2026-08-21` contradicts the spec's own dry-run dates, which place the original round and the correction of record at 2026-08-19.
- G8. Item 6 — the Better Auth `rateLimit` collection (`storage: 'database'`, keyed by `key`/`count`/`lastRequest`, no email or userId) sits outside D1's and D3's enumerated store lists entirely; probably correctly untouched, worth one sentence in D1 so a future reader doesn't have to rediscover it.
- G9. Item 3 — AC18(b) has no fenced check block, only prose plus a reference to AC17's gate; a command tier was available.

## 2026-08-21 — review-spec — riverbed-accounts-auth-privacy.md (round 8)
- H1. Item 7 — the deletion callback requires a live session in the same browser that holds the cookie; U2's flow never states this, and a user opening the mail on a different device gets a bare 404 instead of a clear message.
- H2. Item 7 — D2's idempotency framing ("a retry completes a partial run") doesn't survive the real callback ordering: the verification token is consumed before the cascade runs, so a mid-cascade failure leaves a dead link and no retry path, only a full restart of the email flow. The idempotency requirement itself is still correct.
- H3. Item 1 — B4's one concrete `verification` example row is the shape guaranteed NOT to be present at sweep time (it's consumed before `afterDelete` fires); the rows that actually persist (email-OTP, magic-link) key differently and need at least two match strategies. Not blocking: `verification`'s keys are explicitly deferred to phase 2 per Nick's round-6 decision, and demanding more spec-level precision here is the exact move that produced three stalls. Recorded for phase 2.
- H4. Item 7 — AC23's two-user fixture is defeated by the first-created-user-becomes-admin rule (`assignRoleOnCreate`), so the asserted 403 gets 200 against a throwaway database. Confirmed still real and confirmed correctly advisory-tier: the fixture defect fails loudly at phase 2 rather than false-passing, so the negative case still does its job. — possible regression of the 2026-08-21 (round 7) entry A3, same defect, still advisory.
- H5. Item 7 — D1's "admin-only in every operation" claim about Waitlist access is looser than reality; `create: () => false` denies admins too. Load-bearing half (reader-scoped delete throws Forbidden) still holds. — possible regression of a long chain of prior-round entries on the same wording (B10, D9, E10, F8), unfixed across six rounds, consistently advisory.
- H6. Item 7 — sweeping `authOtpCounters` on account deletion resets the OTP rate limiter for that address, so a just-deleted email immediately regains a fresh allowance of 5 codes. Almost certainly correct given story 12's promise, but an unremarked interaction with the S3 registration-silence surface, worth a sentence in phase 2.
- H7. Item 3 — AC18's client-side half is the only gate-riding assertion in the spec left unfenced (prose only, no ```check block), while every sibling AC repeats its gate command in a fence. Tier is correct; this is presentation consistency only.

## 2026-08-21 — review-plan — phase-1-tokens-and-privacy-record.md + _overview.md (round 1)
- I1. Item 11/1 (phase-1) — no step's `Files touched:` line accounts for the plan and spec documents this phase's commit must carry: `git status` shows the whole `docs/plans/riverbed-accounts-auth-privacy/` directory, `docs/specs/riverbed-accounts-auth-privacy.md` and `docs/review-findings.md` untracked, and no step declares any of them. The overview and the phase's own Verification checklist both signal this should happen, so treated as advisory rather than blocking.
- I2. Item 8, pitfall hunt (phase-1 Step 5) — `scripts/gate-token-ux.mjs` already has a revoke assertion at leg 15 (`sed -n '518,529p'`) proving a real revoke does not clobber unsaved capture-template edits. Step 5 adds a new leg that forces a failing PATCH on `/api/api-tokens/:id` via `page.route`, matching four prior uses of that idiom in the same file (always paired with an explicit `unroute`), but the plan does not state where the new leg sits relative to leg 15 or that it must `unroute` before leg 15 runs. Inserting it without unrouting would make leg 15's real revoke also 500. Flagged for `/eng:review-code` to check test ordering and unroute discipline specifically.
- I3. Item 2, staleness-shaped, carries no check form, demoted to register — phase-1 Step 2 mirrors the spec's own S4/AC3 narrow scope (AC3's grep checks only `src/lib/outboxAuth.ts` for the `rvbd_` prefix branch claim); `grep -rn "rvbd_\|startsWith('Token" src/app/app-outbox.ts` found nothing today, which is confirmation rather than a failing check, so this carries none of the three required forms. Not a phase-1 authoring defect — it is inherited from the already-approved spec's own accepted scope. — possible regression of the 2026-08-21 (round 6) entry F6, same claim, still present at the plan level.

## 2026-08-21 — review-code — phase-1 diff (round 1)
- J1. `scripts/gate-token-ux.mjs:578` — leg 16 hard-codes the literal `'Could not revoke that token. Try again.'` rather than sharing a source with `REVOKE_TOKEN_ERROR` in `src/lib/tokenRevokeFlow.ts`. A future copy change to the string fails the gate until both are edited; a `.mjs` gate cannot import the TS module without a build step, so the duplication is deliberate, not an oversight. No action required now.
- J2. `src/app/_frontend/reader.tsx` (`revokeToken`, `tokenError` state) — the revoke flow reuses the create dialog's `tokenError` state and clears it on every revoke attempt. If a revoke were ever triggerable while the create dialog is open, a create error would be wiped and a revoke error would render inside the create dialog's error slots instead of the token-list one. Currently unreachable (the dialog is modal, revoke buttons sit behind its overlay); worth a one-line comment if the panel ever becomes non-modal.
- J3. Item 8 (documentation), carries no check form, demoted to register — the phase file's Execution log Step 7 states the spec and `docs/review-findings.md` "remain untracked pending /eng:commit"; both are now committed, which is the note resolving exactly as it predicted, not a contradiction.

## 2026-08-21 — review-plan — phase-2-account-deletion.md (round 1)
- K1. Item 8, pitfall hunt — a narrow concurrent-request race in `src/collections/Users/index.ts`'s `better-auth` auth strategy: it self-heals by calling `ensurePayloadUser` whenever a valid BA session has no matching Payload `users` doc. Between `cascadeDelete` finishing (Payload doc gone) and Better Auth's own `deleteUser`/`deleteUserSessions` calls (still inside the same `beforeDelete`-then-continuation chain), a concurrent authenticated request (e.g. a second tab polling `/api/users/me`) could present the not-yet-revoked session cookie, fail the lookup, and trigger `ensurePayloadUser` to recreate a fresh empty Payload doc for the same email while the BA identity is still mid-deletion. Low probability, not addressed anywhere in the plan or spec; not blocking given this phase's own stated risk posture treats it as a hardening opportunity rather than a shipped defect.

## 2026-08-21 — review-code — phase-2 diff (round 1)
- L1. `src/collections/Users/index.ts` (`delete: adminOrSelf`) — the widening also opens a direct Payload REST self-delete (`DELETE /api/users/<own id>`), which deletes only the `users` doc: no cascade, no sweep. The reader's owned rows and Better Auth identity survive as permanently orphaned data keyed to the now-dead id, and the next sign-in mints a fresh empty doc via `ensurePayloadUser`. Not a spec violation (AC23 only covers the A-deletes-B negative), but a reader taking this path gets the opposite of the deletion promise. Hardening candidate for a future phase: a `Users` `beforeDelete` collection hook that runs the cascade for a non-admin self-delete too.

## 2026-08-21 — review-spec — riverbed-reading-experience.md (round 1)

- **The 30 s dwell has no test hook, and the retirement gate needs at least three waits around it. (Rubric 6.)** AC 20 requires *"a named exported constant in `reader/shared.ts`, so the gate and the code share one value"*. AC 21 then needs a positive dwell wait, a "less than the dwell" wait, and a "still visible regardless of elapsed time" wait. That is one to two minutes of wall clock per run, in a suite that tracks per-gate timings. No env override or shortened-dwell hook is specified.

- **AC 26's mongosh check is not runnable as written. (Rubric 2.)** `mongosh mongodb://127.0.0.1:27019/riverbed-rvbd-2 --quiet --eval 'db.saves.countDocuments({...})'` — `{...}` is a literal placeholder and a JS syntax error. The AC honestly states it cannot run until the phase lands, so this is not disqualifying, but the filter (the fixture `(user, item)` pair) needs naming before a plan derives from it.

- **AC 8 makes the action cluster permanently visible over row text with no a11y requirement. (Rubric 7.)** UI section: *"at comfortable and full the cluster becomes visible and interactive … sitting OVER the row text on its existing wash background."* The cluster's background is `linear-gradient(to left, var(--accent) 74%, transparent)` — a gradient whose transparent end sits over the summary text. No contrast or target-size requirement is stated, and `scripts/gate-a11y.mjs` is not named among the gates that must stay green.

- **Retirement's assistive-technology behaviour is unspecified. (Rubric 7.)** UI says only *"Retirement has no visible motion."* Nothing states what a screen reader observes when rows silently leave the virtualized list, nor what happens if a retired row held `document.activeElement` — AC 20 hands off `selectedId`, not DOM focus.

- **Open question 2 is larger than the spec estimates. (Rubric 6.)** The spec calls the reversal *"one expression (`scopeUnread` vs `totalUnread`) plus the gate assertion"*. If Nick answers "always the All total", AC 23's `<name> (n)` format for feed and folder scopes disappears entirely, along with its zero-suffix rule under a scoped view, and AC 24's decrement gate changes shape.

## 2026-08-21 — review-spec — riverbed-reading-experience.md (round 2)

- **A1 (rubric 6) — the 30-second dwell makes the retirement gate expensive, and no test-time affordance is specified.** AC 20 pins `READ_RETIRE_DWELL_MS` at 30 000 ms as "one value shared by code and gate". AC 20's positive case, AC 21's two negative halves, and AC 28's grid case each need a real dwell, so the gate spends roughly two minutes sleeping before its first meaningful assertion. Nothing in the spec offers an override, and an override would weaken the shared-constant claim. Say which cost is accepted so the plan author does not invent an override that breaks AC 20's wording.

- **A2 (rubric 2) — AC 13 says "the named assertion must go red" and names none.** Round 1's finding 2 was fixed for AC 4 only. AC 13 is the worst residue because its sentence is literally self-referential with no referent anywhere in the criterion. ACs 20, 21, 24 and 26 use descriptive references ("the fixed-point assertion", "the count-one assertion") that at least resolve to text in the same criterion.

- **A3 (rubric 6) — AC 23 does not address the demo's call site.** `demo.tsx` renders `<ReaderScopeStrip label={scopeLabel()} failing={scopeFailing()} />`, the same component AC 23 extends with `data-testid="scope-strip-count"`. A required prop breaks `pnpm typecheck` on the demo; an optional one leaves the demo silently countless. The Integration section lists demo propagation for `rowSwipeAction`, the reveal design and `ARTICLE_PROSE_CLASS`, but not for the scope strip. One sentence closes it. (AC 23's own verbatim claim holds: `gate-feed-health.mjs` asserts `(await stripLabel.innerText()).trim() === 'All'`, and it is the only gate that touches `scope-strip-label`; `gate-demo-reading.mjs` reads the whole strip but matches with `/verge/i`, so a count sibling does not break it.)

- **A4 (rubric 3) — AC 2's seeded-user verification is left as a manual walkthrough.** The `mongosh countDocuments` half is command tier, but "a user seeded with `layout: 'article'` before the script runs loads `/reader` in list layout AND can then save a density change" is described as a one-off manual check, is not attached to any gate, and is not in AC 25's close-out. That is the only end-to-end proof the migration works, and nothing will ever re-run it. This repo seeds disposable users in gates routinely (`gate-optimistic-settings.mjs` does exactly this), so a gate or a script-level assertion is achievable.

- **A5 (rubric 1) — quoted assertion strings carry AC numbers from a different spec.** AC 15 quotes `'AC 13: marking read from the sheet keeps the pager anchored'` and in the next clause refers to "the AC 13 assertions", meaning this spec's AC 13. AC 4 quotes several `'E (AC 18): …'` strings while this spec has its own AC 18. Both numbers belong to `riverbed-optimistic-mutations.md`. A plan author reading fast will conflate them. One parenthetical per quote ("AC 13 of the optimistic-mutations spec") removes the collision.

- **A6 (rubric 4) — AC 27 traces to no story.** It passes the rubric on its explicit "(Operational infrastructure…)" marking, so this does not block. Story 13 (the migrated user) cites only AC 2, and story 12 (the operator) cites 4, 9, 18, 25. Adding 27 to story 13 would make the trace bidirectional the way story 9 and AC 28 already are.

## 2026-08-21 — review-spec — riverbed-reading-experience.md (round 3)

- **AC 1's completeness check cannot see prose references to the removed layout. (Rubric 7.)** AC 1 checks removal with `grep -rn "'article'"`, quoted. Six comments that name the layout unquoted survive that grep and will describe a layout that no longer exists: `reader/shared.ts` `ROW_HEIGHTS` header ("Single source of truth for the LIST/ARTICLE virtualizer's row height", "article carries one height across all densities"); `reader.tsx` `useVirtualizer` block ("grid/article use their single entry", "only list/article use the virtualizer"); `reader.tsx` scroll-into-view comment ("list/article drive the virtualizer"); `ReaderItemList.tsx` header ("the virtualized list/article one"). This is the failure mode story 11 exists to prevent. One extra check closes it, for example `grep -rniE "list/article|grid/article|article (layout|carries)" src/` returns nothing after the removal.

- **AC 28's grid assertions can pass on zero removals. (Rubric 7.)** AC 28's gate case asserts "the removed count is an exact multiple of the rendered column count" and "removal stopped at the stranded unread card". Both are vacuously true if the eligible prefix truncates to zero, which the described fixture permits: a stranded unread card at index 2 with three rendered columns leaves an eligible prefix of 2, truncated down to 0. The required mutation test would eventually expose it, but that is the safety net rather than the assertion. Add "the removed count is greater than zero and equals the expected prefix multiple", and pin the stranded card's index relative to the column count in the fixture.

## 2026-08-21 — review-spec — riverbed-reading-experience.md (round 4)

- **AC 29's ordinals mislabel the blocks it targets. (Rubric 11.)** AC 29 says "the ENTIRE **first** `⚠` comment block in `scripts/gate-optimistic-settings.mjs` Case E" and "the **SECOND** `⚠` block, about the exact sample count, is left untouched." In the file, Case E's comment run holds three `⚠` paragraphs in this order: `⚠ SAMPLE ACROSS THE WINDOW WHERE THE FIRST WRITE COMPLETES…`, then `⚠ With only list/grid as layouts…`, then `⚠ The count is asserted EXACTLY…`. So the target is the second, the untouched one is the third, and the genuinely first paragraph, a true and load-bearing rationale earned by a prior review, is never mentioned. AC 29 pins the range by quoted text, which resolves it, and all three greps hold as recorded. But an implementer following the ordinal instead of the quote would delete the `SAMPLE ACROSS THE WINDOW` paragraph and all three greps would still pass.

## 2026-08-21 — review-spec — riverbed-reading-experience.md (round 5, approved)

- **Two pre-correction copies of the retirement rule survive outside the contract layer. (Rubric 11.)** Both are on the old mode axis rather than the corrected source axis. Story 9: "As Nick reading in River mode, I want **a read row** to retire from the list only after it has scrolled fully above the viewport and has been read for 30 seconds". In scope: "RVBD-18, under Nick's decision: **read rows** retire only when fully above the viewport AND read for 30 seconds". Against AC 22: "A MANUAL `'read'` mark removes the row immediately, in River exactly as in Triage… Retirement applies ONLY to `'auto'`-source marks." Both readings diverge on one concrete case, a manual mark on a visible row in River. Not blocking, because the divergence is fully resolved by the criteria the story itself links to, all four of which are unanimous. The fix is one word in each place ("an auto-read row" / "auto-read rows").

- **AC 1's completeness check cannot see three comments whose referent it deletes. (Rubric 2.)** AC 1's claim is "The `article` layout is gone from the code," checked by `grep -rn "'article'"`, which is quoted-string-scoped; AC 3's is testid-scoped. Neither sees: `reader/shared.ts` `ROW_HEIGHTS` comment ("Single source of truth for the LIST/ARTICLE virtualizer's row height", "article carries one height across all densities", the second describing the `article:` entry AC 1 deletes); and `ReaderToolbar.tsx` density-toggle comment ("the control is absent — hence inert — on grid and article"). The evidence that the natural edit misses this is already in the repo: commit `c53761e` removed the toolbar's Article icon and left that toolbar comment behind. Suggested fix: make AC 1's check a case-insensitive sweep excluding the surviving article-sheet symbols (`ArticleSheet`, `ARTICLE_PROSE_CLASS`, `ARTICLE_TITLE_CLASS`), or name the three lines the way AC 13 names its eight.

- **AC 13's index shift outgrows the gate's own fixture guard. (Rubric 11.)** `gate-keyboard.mjs` guards with `assert(riverIds.length >= 16, 'river feed has enough items for a window-boundary test')`. Today the dangling selection makes `press('j', 15)` land on `riverIds[15]`. With the advance landed, the same 15 presses land on `riverIds[16]`, so the chain's top referent becomes index 16, needing `>= 17`. The guard stays green because the fixture seeds 20 items, so it never reds and never signals, the same silent-referent failure mode AC 13 already calls out for `'the newly-selected off-window row is mounted'`. Worth adding the guard to AC 13's rewrite list as a tenth item.

## 2026-08-21 — review-plan — _overview.md + phase-1-article-layout-residue.md (round 1)

- **A version restore could reintroduce `layout: 'article'` after the migration, and nothing in the plan or spec names it. (Item 8.)** `restoreVersion` (`node_modules/payload/dist/collections/operations/restoreVersion.js`) runs through the same `beforeChange` field validation with `skipValidation` false for a non-draft collection like Users. So restoring an old snapshot whose `layout` is `'article'` fails closed rather than silently reintroducing the value, which is why this is advisory rather than blocking. But there is a live `_users_versions` collection holding 17 snapshot docs, and neither the plan nor the spec mentions it anywhere. The failure mode is loud, not silent, so it is a hardening opportunity rather than a shipped defect.

- **`gate-module-boundary.mjs --ac27-only` is a different epic's gate whose flag name collides numerically with this epic's AC 27. (Item 10.)** Phase 1 reuses it correctly and it passes today against the live server, policing exactly the direction the plan claims (a manifest module cannot reach a route or fetch, not the reverse). The collision is a coincidence of numbering, not a defect, but a later reader could mistake the flag for a reference to this spec's AC 27.

## 2026-08-21 — review-code — phase 1 diff, 3 commits (round 1)

- **Five comments still describe the article layout as live. (Rubric 7.)** The exact rot rounds 3 and 5 of review-spec predicted; the `shared.ts` copies were fixed and these were not: `src/app/_frontend/reader.tsx` ("grid/article use their single entry", "only list/article use the virtualizer", "list/article drive the virtualizer"), `src/app/_frontend/reader/ReaderItemList.tsx` ("the virtualized list/article one"), `src/app/_frontend/reader/ReaderToolbar.tsx` ("absent, hence inert, on grid and article"). Story 11's stated goal is that no future change reasons about a third layout; these five make a future reader do exactly that.

- **The new Case E comment in `scripts/gate-optimistic-settings.mjs` slightly overclaims. (Rubric 8, advisory.)** It says "That costs this gate nothing". Its end-state reasoning is correct, and the reviewer independently verified the unconditional `await reloadPref` mechanism. But the OLD comment's in-flight clause, "a sample on List is its rollback arriving early", named a discrimination the two-layout swap genuinely did lose: an erroneous early rollback now paints List, identical to the user's intent, inside the sampling window. Unavoidable with two layout values; worth one honest sentence rather than a redesign.

- **`ReaderRow`'s entire card else-branch is now unreachable. (Rubric 7.)** `ReaderItemList.tsx` routes grid to `GridCard`, so only `'list'` ever reaches `ReaderRow`. Dead code, already recorded in the phase execution log as a deferred finding. Echoed here so it is not lost when that phase file is archived.

- **`_users_versions` snapshots still hold `'article'` and the migration does not touch them. (Rubric 1, advisory.)** A version restore fails closed with a 400 rather than silently reintroducing the value, so the failure mode is loud. Already recorded in an earlier round; echoed for completeness.

## 2026-08-21 — review-code — phase 1 fix commit 36711b8 (round 2, clean)

- **AC 2's closing sentences are superseded by later evidence. (Rubric 8, advisory, not blocking.)** AC 2 ends "The production count was not verifiable this session (the prod mongosh invocation was permission-blocked)... the seeded-user check cannot run until this lands." Both are now out of date: Step 9's execution log records the production count as 0 on a database with 1 user total, verified 2026-08-21, and Step 6's re-run records the seeded-user check running and passing in full.

  **Deliberately NOT treated as blocking**, and the reasoning is worth keeping because the session initially suspected otherwise. Both halves are temporally scoped rather than false: "not verifiable this session" is scoped to the session that wrote it, dated 2026-08-19, and Step 9 ran on 2026-08-21, so both propositions hold at once. "Cannot run until this lands" is a satisfied conditional, not a falsified claim, and AC 2's own wording labels that check "Check after landing". Structurally it is by design: AC 27, in the same document, assigns the production verification to the Phase 1 execution log, and AC 27 was kept. Tidying it would replace the last sentence with the Step 9 result and drop the seeded-user clause, and must ride a code-carrying PR under the no-doc-only-PR rule.

## 2026-08-21 — review-spec — riverbed-feed-add-and-crawl-signal.md (round 1)
- FR-D2 copies `writeRefreshOutcome`'s upsert but drops its ownership guard, and two concurrent poll cycles are reachable given a 5-minute processing lease against a 15-minute cron cadence; the first cycle to finish writes `ok` while the second still crawls, re-creating the mid-crawl raise RVBD-29 exists to fix, and AC 11 does not catch it since the job is live, not dead.
- No acceptance criterion proves FR-S1 or FR-S2 (the `feed-adds`/`poll-outcomes` access rules); AC 17 only removes `access-matrix.mjs` coverage for the deleted `dots-seen` section and adds none for the two new collections, which is the repo's own established instrument for this class of defect.
- `purge-gate-residue.mjs` gains `feed-adds` per FR-I3 but nothing is said about `poll-outcomes`, and `_fixture-cleanup.mjs`/`gate-feed-cascade.mjs` are listed only as losing `dots-seens` entries, not gaining coverage for the two new collections — the same class of defect `purge-gate-residue.mjs`'s own comments warn was previously invisible for `dots-seens`/`refresh-outcomes`.
- AC 9's collision grep is run against the working name `poll-outcomes`, but the spec defers the final name to plan time while FR-D2/FR-S2/FR-I3/AC 9 all hard-code that name, so the collision evidence does not bind the name that ships.
- AC 6, AC 18 and AC 19 (regression/toolchain gates) are mapped to US-9 or left outside the traceability table's story groups without being marked infrastructure, so the table reads as coverage it does not supply.
- FR-B4 suppresses the dot for every user for as long as the singleton reads `pending` and the job is live, with no stated expected or maximum cycle duration against the 15-minute cadence, and AC 11 covers only a dead cycle, not a slow-but-healthy one.
- A page reload or navigation during a background add loses the only completion signal (`pollFeedAdd` and its toast die with the page) — the OPML flow has the same shape today, but neither an AC nor Out of scope names this for the new add path.

## 2026-08-21 — review-spec — riverbed-feed-add-and-crawl-signal.md (round 2)
- AC 17 calls the `gate-optimistic-sources.mjs` reference to `sendDotsSeen` "prose", but the same list feeds an exact-count assertion (`EXPECTED_TRANSPORTS = 19`) that will fail once `sendDotsSeen` is removed until the constant is decremented; AC 17's operative clause already forces the fix, so this is a mischaracterization rather than a hole.
- No acceptance criterion verifies FR-S1 or FR-S2 (the `feed-adds`/`poll-outcomes` access rules); every comparable collection has an `access-matrix.mjs` section and neither new one gets one. — possible regression of the 2026-08-21 entry: same finding (no AC proves FR-S1/FR-S2, `access-matrix.mjs` loses dots-seen coverage and gains none for the two new collections).
- The AC 4 "Try again" toast action's lifetime is unspecified against sonner's 3-second default toast duration and its `pointer-events-none` rule once a toast falls off the visible stack, so the retry affordance may vanish before a reader can click it.
- FR-B4's suppression reads a system-wide singleton, so a scheduled cycle overlapping a manual Refresh kick also suppresses that kick's mid-kick dot raises, while Out of scope states the manual path's mid-kick raises are left untouched; a manual kick also puts the probe on the 3s accelerated cadence, making the overlap easy to hit.
- US-8 wants the completion record to show "what it found," but AC 9 only checks `status`/`jobId`/timestamps; the `PollSummary` counts that answer "what it found" (FR-D2) are asserted by no AC.
- The AC 4 retry prefill restores only the URL; a chosen folder or post-limit from the failed submit is lost, so retrying an add meant for a new folder silently lands it at top level unless re-picked.
- FR-S1 and FR-I1 both flag an `app-feeds.import-opml.ts` fix ("adjacent cleanup the plan may pick up") that is neither in-scope nor out-of-scope, unbounded and unowned.
- The `poll-outcomes` collection slug is left open ("final name at plan time") while AC 9/FR-D2/FR-S2/FR-I2 all hard-code it, so a rename at plan time would silently invalidate AC 9's recorded collision evidence. — possible regression of the 2026-08-21 entry: same finding (working name vs. hard-coded uses across four sections).

## 2026-08-21 — review-spec — riverbed-feed-add-and-crawl-signal.md (round 3)
- US-8 wants the completion record to show "when a cycle last finished and what it found," and FR-D2 requires seven `PollSummary` count fields, but no AC checks them (AC 9's check only asserts pending-then-terminal writes). — possible regression of the 2026-08-21 entry: same finding (US-8's "what it found" clause unproven by any AC).
- AC 7's stated reason for not executing ("requires a running dev server plus Docker") is the same reason round 2 rejected on AC 13, and this worktree now has a proven recipe for standing both up; AC 7's primary reason (the gate does not exist yet in its updated form) is genuine, but there is no recorded baseline that today's `gate-feeds-add.mjs` passes, so "updated ... and passes" has no control to compare against.
- Moving the add-failure surface from an in-dialog `role="alert"` element to a sonner toast drops the live-region announcement a screen-reader user gets today; the repo's own `kick-outcome` region exists specifically because sonner's toast is not a live region, and the spec states no live region for the add outcome and no focus-return rule for the "Try again" reopen.
- AC 11's liveness check (row gone / `completedAt` / `hasError`) does not cover an abandoned-but-unexpired job: after a container death mid-cycle the job row persists with neither field set until the 5-minute processing lease elapses, so the `startedAt` bound keeps applying for up to five minutes past the actual death.
- Neither FR-B4 nor FR-P2 states that the `payload-jobs` liveness read needs `overrideAccess: true` (that collection is locked to `read: isAdmin`); a naive implementation fails open, silently disabling the liveness guard rather than erroring.
- FR-D2 asserts a singleton "never append" but states no rule for two overlapping scheduled cycles (a lease-expiry re-run can overlap a still-live process); the second cycle's `pending` write would overwrite `startedAt` and the first cycle's terminal write would lift the bound mid-second-cycle, a flicker of exactly the US-6 shape.

## 2026-08-21 — review-spec — riverbed-feed-add-and-crawl-signal.md (round 4)
- The manual path's job-id tagging (`scopeRefreshHandler` threading its own job id) is functionally inert: FR-B4 treats "untagged" and "tagged with any other job" identically, so nothing distinguishes a manual kick's items from any other non-cycle item, and AC 12's check would pass even with an untagged item — the tagging work has no observable effect and no test needs it.
- FR-B3 names only `runPollCycle` and `fetchAndPersistFeed` as widening signatures to thread the job id, but `scopeRefreshHandler` reaches `fetchAndPersistFeed` through `runScopeRefresh` (`src/lib/scopeRefresh.ts`), which must widen too and is not named.
- FR-D4's enumeration of untagged item-creation paths omits `src/app/app-feeds.$id.refresh.ts` (the per-feed Manage Feeds refresh, explicitly out of scope), which also calls `fetchAndPersistFeed` with no job id; the resulting behavior is correct (untagged items raise the dot) but the list reads as exhaustive without it.
- AC 11's liveness check (row gone / `completedAt` / `hasError`) does not cover an abandoned-but-unexpired job: after a container death mid-cycle the job row persists with neither field set until the processing lease elapses, so the cycle's exclusion (now job-id-tagging, not a time bound) keeps applying for that window. — possible regression of the 2026-08-21 entry: same underlying gap (AC 11 does not cover a live-but-abandoned job), previously described against the time-bound mechanism and now against the tagging mechanism.
- AC 1's post-work check names a bare `curl` invocation with no session, token, or fixture URL, against an endpoint that calls `payload.auth({ headers })` and returns 401 before anything else runs.
- US-8 wants the completion record to show "what it found," and FR-D2 still requires the seven `PollSummary` count fields, but no AC checks them. — possible regression of the 2026-08-21 entry: same finding, third occurrence (US-8's "what it found" clause remains unproven by any AC across rounds 2, 3 and 4).
- FR-S1 and FR-I1 both still flag an `app-feeds.import-opml.ts` fix as "adjacent cleanup the plan may pick up," neither in-scope nor out-of-scope, unbounded and unowned; FR-I1's flagged hazard (an OPML import can execute an uncapped `runPollCycle` inline) is a live one with no ticket. — possible regression of the 2026-08-21 entry: same finding, unchanged since round 2.
- The `poll-outcomes` collection slug is still deferred to plan time ("final name at plan time") while AC 9/FR-D2/FR-S2/FR-I2 all hard-code it. — possible regression of the 2026-08-21 entry: same finding, unchanged since round 2.

## 2026-08-21 — review-spec — riverbed-feed-add-and-crawl-signal.md (round 5)
- AC 9a's "reads the created items docs back" names a test harness (`pollFeedsThrottle.test.ts`'s hand-built `mkPayload`, whose `create` discards its arguments) that cannot actually execute the assertion as described; no test file in the repo instantiates a real Payload. The fix's substance is unharmed (a spy on the `create` call argument would catch a skipped threading equally well), but the mechanism as specified needs restating.
- No acceptance criterion verifies FR-S1 or FR-S2 (the `feed-adds`/`poll-outcomes` access rules); `access-matrix.mjs` loses its `dots-seen` section (AC 17) and gains no equivalent for either new collection. — possible regression of the 2026-08-21 entry: same finding, fourth occurrence (rounds 1, 2, 3 and now 5).
- AC 1's post-work `curl` recipe omits authentication against an endpoint that 401s without a session; the recipe as written cannot be run. — possible regression of the 2026-08-21 entry: same finding, second occurrence.
- AC 3's "the loading toast appears" is racy: FR-U1 puts the same marker class on every toast state (loading and both settled states), so a fast add (a subreddit, or a warm feed) can settle before the loading-state assertion runs, and no slow fixture or stabilisation is named to prevent it.
- FR-U1's rationale for why a buried "Try again" toast eventually resurfaces ("every other toast in this app is timed") is undercut by this spec's own AC 4, which sets the error toast to `duration: Infinity`; two failed adds in a row produce two persistent, untimed toasts, and past sonner's three-visible cap the buried one's action stays inert with nothing timed left in front of it to clear. No `closeButton` is configured either, so a fine-pointer user's only non-action dismissal is a drag-swipe.
- US-8 wants the completion record to show "what it found," and FR-D2 still requires the seven `PollSummary` count fields, but no AC checks them. — possible regression of the 2026-08-21 entry: same finding, fourth occurrence across rounds 2, 3, 4 and now 5.
- AC 11 (a dead cycle cannot wedge the dot) is traced to US-8 (the operator's durable record) in the traceability line, but its actual failure mode is the reader's dot never re-appearing, which is US-6's territory, not US-8's.
- AC 7 declines to execute for the same reason ("requires a running dev server plus Docker") the pipeline already rejected on AC 13, and this worktree now has a proven recipe for standing both up; no baseline exists for today's `gate-feeds-add.mjs`, so "updated ... and passes" has no control to compare against. — possible regression of the 2026-08-21 entry: same finding, second occurrence.
- AC 8's "no second synchronous code path survives" clause has no check at any tier; a grep for a remaining awaited `addFeedForUser` call in `src/app/` would be command-tier and is not named.

## 2026-08-21 — review-spec — riverbed-feed-add-and-crawl-signal.md (round 6)
- AC 7's stated reason for not executing ("requires a running dev server plus Docker") is contradicted by AC 13, which records exactly that setup standing up on this lane; AC 7's other stated reason (cannot run in its updated form) is sufficient on its own, so this does not block, but no baseline proves today's `gate-feeds-add.mjs` is green against its live reference feeds. — possible regression of the 2026-08-21 entry: same finding, third occurrence.
- AC 1's post-work check names a slow-fixture URL and a `curl` invocation the repo does not contain a recipe for, against an endpoint that 401s unauthenticated with no auth path named.
- Two ACs assert on literal names their own FRs mark provisional: AC 4 selects a literal `riverbed-add-toast` class while FR-U1 gives it only as an example, and AC 9 calls `poll-outcomes` a working name while FR-D2/AC 9 itself hard-codes it elsewhere; if the plan renames either, the checks as written go stale.
- No acceptance criterion verifies FR-S1 or FR-S2 (the `feed-adds`/`poll-outcomes` access rules); mitigating, the two collections they mirror (`opml-imports`, `refresh-outcomes`) have no `access-matrix.mjs` section either, so this matches existing precedent rather than introducing a new gap. — possible regression of the 2026-08-21 entry: same finding, fifth occurrence.
- AC 11's three liveness rules do not cover a job whose process died but whose lease has not yet expired (the row persists with neither `completedAt` nor `hasError`), so the exclusion keeps suppressing the dot for up to the processing lease's duration; bounded and self-healing, but stronger than AC 11's "cannot wedge" language implies.
- FR-I3 requires `purge-gate-residue.mjs` to gain `feed-adds` to its residue lists, but no AC verifies that addition landed, so gate-created `feed-adds` docs could accumulate in the dev database uncaught. — possible regression of the 2026-08-21 entry: related pattern (a residue-list gap for the new collections previously flagged for `poll-outcomes`, now also unverified for `feed-adds`).
- AC 4's retry prefills the failed URL but neither AC 4 nor FR-U1 says whether the folder choice from AC 5 survives the retry, so a user who picked a folder may silently re-pick it.
- FR-P2's "cost class unchanged in both states" claim is questionable (the probe's `sort: '-createdAt', limit: 1` query must walk past a pending cycle's own items to return false, where today it short-circuits on the first match), but no command demonstrates a regression and the repo already treats comparable residual clauses as cheap, so this is downgraded to advisory per C3 rather than blocked.
- The approval log's first two gate dates (2026-08-19) precede the frontmatter's `created: 2026-08-21`; a metadata contradiction only.

## 2026-08-21 — review-spec — riverbed-feed-add-and-crawl-signal.md (round 7) — 0 blocking, 2 advisories
- The chosen folder is held only in client memory (FR-D1's `feed-adds` doc has no folder field; `moveSubscriptionFolder` runs client-side after `done`), so a reload or navigation during a background add silently lands the subscription at top level with no way to recover the intended folder — a different trigger than the already-logged retry-prefill folder loss, but the same underlying gap (the folder choice is never persisted server-side).
- AC 9a's third bullet (the `addFeed` job's seeds staying untagged) adds a Phase 2 group B assertion to a test file Phase 1 creates under AC 6, so create-plan needs to sequence a Phase 2 edit back into a Phase 1 artifact; harmless in order, just worth naming explicitly in the phase plan.

## 2026-08-21 — review-plan — phase-1-add-feed-background-job.md + _overview.md (round 1)
- Step 2's handler text doesn't name that `addFeedForUser` requires a resolved `User` object as its third argument, not just a `req`; the one existing job-side caller (`runOpmlImport`) resolves this by loading the user via `payload.findByID` before building the req, a pattern Step 2 should mirror explicitly rather than leave implicit. `tsc` would catch a missing argument, but the step should name the pattern.
- The overview's cross-epic overlap table lists `AddFeedDialog.tsx` as "Owned by: riverbed-rvbd-2" with the same flat confidence as `reader.tsx`, but that lane's own handoff states its territory as `reader.tsx` and `reader/` only, not `AddFeedDialog.tsx`; the underlying rebase risk is still real, the "Owned by" framing overstates what's actually claimed.
- Step 9 describes the current gate helper as waiting "for the dialog to close," but the actual code waits for close-or-inline-error, not close alone; doesn't change what Step 9 must build since the function is being fully rewritten.
- Step 3's enqueue call omits the `as never` cast that all three existing `payload.jobs.queue` call sites use without exception; likely self-corrects at the Step 11 typecheck gate, but worth naming so the implementer isn't surprised.
- Step 7 replaces the `onChanged` add path but doesn't say to remove the now-dead `onChanged` prop from `AddFeedDialog`'s interface and its call site in `reader.tsx`, which becomes a live but never-invoked prop after this step.

## 2026-08-21 — implement-plan — phase-1-add-feed-background-job.md — 0 blocking, 2 advisories
- `scripts/gate-feeds-add.mjs`'s OPML-tab check `a progress toast appears for the background import` is a bare `.count() >= 1` assertion with no wait built in, run immediately after the dialog-close wait resolves; it failed once and passed clean on an immediate re-run. Confirmed byte-identical to the pre-phase file, so this is a pre-existing flake, not something this phase introduced.
- `scripts/gate-analytics.mjs` fails widely on marketing/blog page checks (`/`, `/features`, `/faq`, `/privacy`, `/blog/:id`) and `VITE_OPENPANEL_API_URL`, all 404s or nulls, eventually timing out on a missing blog-post fixture locator. This worktree appears to lack seeded marketing-page/blog-post fixtures and/or the env var; the two assertions in this phase's actual scope (the `feed_added` call-site list and event set) both passed. Not chased down, since none of that surface belongs to RVBD-26.

## 2026-08-21 — review-code — phase-1-add-feed-background-job.md, commit range 138b7f1..HEAD (round 1)
- `scripts/gate-analytics.mjs`'s `feed_added` case (`fixture: the gate feed was accepted, not rejected`, asserting `add-error` count is 0) can no longer fail: adds now fail via the toast, not the inline `add-error` element, so this assertion is structurally always true. The property it guards still survives via a separate `expectExactlyOne` assertion, so this is a dead assertion with a misleading message, not a coverage hole.
- AC 1's dialog-close-independent-of-fetch-timing claim has no automated check: `submitUrl` calls `onAddFeed` without awaiting, so `DIALOG_CLOSE_MS = 1500` in `gate-feeds-add.mjs` cannot fail even if the endpoint reverted to awaiting the fetch inline (both the dialog-close and toast-sequence assertions would still pass, just later, well inside the gate's settle deadline).
- `pollFeedAdd` in `src/lib/addFeedActions.ts` discards `moveSubscriptionFolder`'s boolean result; a failed folder move still resolves to a plain "Feed added." toast with the feed at top level and no signal the chosen folder wasn't applied. Carried over verbatim from the old `submitUrl`.
- `runAddFeed` in `src/app/_frontend/reader.tsx` has no rejection guard; if `addFeed`'s fetch itself throws (offline, DNS), the promise rejects unhandled and no toast appears at all, since the dialog has already closed. `runOpmlImport` shares the same shape, so this is consistent rather than novel, but the old inline path at least left the dialog open with visible state.
- The two `app-feeds.import-opml.ts` fixes (threading `req`, `runByID` instead of bare `jobs.run()`) are correct and match `app-feeds.kick-refresh.ts`, but sit outside phase 1's AC 1-8 and no test or gate assertion distinguishes the old trigger from the new.

## 2026-08-21 — review-code — phase-1-add-feed-background-job.md, commit range 138b7f1..HEAD (round 2)
- AC 8's own post-work check (`grep -rn "addFeedForUser" src/app/`) now returns one line: a comment in `reader.tsx` explaining the reused-toast fix, which mentions `addFeedForUser` by name. The substance of AC 8 still holds (no call path, just prose), but anyone re-running the spec's own check gets a false-positive hit.
- `addFeedHandler`'s replay guard covers the finished-then-reselected window but not the window between `payload.jobs.queue` and `runByID`'s claim: `addFeed` shares the `default` queue with `pollFeeds`, so a concurrent cron `/run` can select a `queued` job before `runByID` claims it, both runs call `addFeedForUser`, and the loser writes `failed` after the winner wrote `done` — a specific, trustworthy-looking error for a feed that is actually subscribed. Small window, and `importOpml` has had the identical shape for some time, so not new in kind.
- `addFeed` jobs land on the same `default` queue as `pollFeeds`; a burst of queued adds could consume the runner's default `limit: 10` for one cycle, normally invisible since `runByID` claims each add immediately. Checked and ruled out as a poll-suppression risk: `ensurePollJobQueued` scopes its pending count to `taskSlug: 'pollFeeds'` specifically.
- The retry's `initialUrl` prefill restores only the URL; `folderChoice` has already reset to the default by the time the dialog reopens, and `findOrCreateFolder` already ran and committed the folder before the failed handoff — so a user who chose a new folder, failed, and retried gets the feed at top level while an empty folder is left behind. Predates this phase's folder-creation ordering, but the closed dialog now makes it less visible than before.

## 2026-08-21 — review-code — phase-1-add-feed-background-job.md, commit range 138b7f1..HEAD (round 3)
- `pollFeedAdd`'s `fetch` call is unguarded (only `res.json()` has a `.catch`); a network blip during the up-to-60s poll window rejects the promise with nothing awaiting it downstream, orphaning the "Adding that feed…" loading toast permanently, since sonner skips the dismiss timer entirely for `type: 'loading'` and no `closeButton` is configured. The more severe sibling of round 1's rejection-guard finding, which only covered the pre-toast throw. `pollOpmlImport` has the identical shape.
- The chosen folder is applied only if the client survives the poll: `folderId` never reaches the server (`FeedAdds` has no folder field), so closing the tab or reloading during a background add leaves the feed at top level with no signal. The exposure predates this phase, but the old inline-await dialog held the user in place for the whole wait; the new "close immediately, keep reading" design makes navigating away the expected behavior.
- A genuine re-subscribe (re-adding a feed the user already has) now reads "Feed added." rather than the round-1 false "already subscribed" — `addFeedForUser`'s unique-index catch treats it as reuse and returns ok. No AC requires distinguishing the two, and the round-1 commit message documents the tradeoff; the new gate assertion (a first-time-subscriber case) does not block a future real per-user signal.
- `POST /app-feeds/add` now returns in milliseconds with no per-user cap, unlike `kick-refresh.ts`'s deliberate one-outstanding-kick-per-user collapse; the request itself used to be its own backpressure (held the socket for the full fetch). Correctness is unaffected (the unique-index catch keeps duplicate adds idempotent); resource-exhaustion note only.

## 2026-08-21 — review-code — phase-1-add-feed-background-job.md, commit range 138b7f1..HEAD (round 4)
- `src/lib/faviconResolver.ts` and its test still contrast the add path as "interactive" against `resolveMissingFavicons`'s background loop; the claim is still literally true (the add path does pass `'interactive'`) but the contrast no longer distinguishes anything now that the add path is also a background job. Round 3's sweep targeted the "synchronous" phrase specifically and didn't reach this framing.
- `AddFeedDialog.tsx`'s `initialUrl` effect is keyed on the closed-to-open transition, so clicking "Try again" while the dialog is somehow already open would set the prefill state without seeding the field. Practically unreachable (Radix's modal overlay blocks pointer events on the toast), noted for completeness only.
- `scripts/access-matrix.mjs` gains no `feed-adds` row. — possible regression of the 2026-08-21 entry: same finding, sixth occurrence (rounds 1, 2, 3, 5, and now review-code round 4); mitigating, `opml-imports` has no row either, and the positive path is covered end-to-end by `gate-feeds-add.mjs`.
- `addFeedHandler`'s `createLocalReq({ user: user as never }, payload)` uses the same "most permissive cast in the language" `faviconResolver.ts` itself names, but it's a verbatim copy of `runOpmlImport`'s established job-side pattern, not a new deviation.

## 2026-08-21 — review-code — phase-1-add-feed-background-job.md, commit range 138b7f1..HEAD (round 5) — 0 blocking, 4 advisories
- Round 1's `gate-analytics.mjs` advisory ("not a coverage hole") is slightly understated: under one specific regression (`feed_added` moving back to fire at enqueue instead of on completion), both `add-error` count 0 and the event count 1 would pass even for a feed that was later rejected. Narrow, and `addFeedActions.test.ts` covers the ordering at unit tier; worth a positive precondition rather than the dead `add-error` check if this gate is revisited.
- The 15-gate fix (commit `41a8e75`) has no recorded run evidence in the phase file's Execution log, unlike every earlier step; the reviewer independently verified four of the fifteen gates green, so the claim holds, but the written record does not exist.
- Round 2's AC 8 grep advisory is wider than logged: the plan file's own verification checklist and two recorded evidence blocks also state the grep returns nothing, which is now false (one comment hit in `reader.tsx`); the adjacent `jobs.run()` checklist line already carries the annotation that would fix this one too.
- `scripts/gate-dots-baseline.mjs`'s `clearFeedClaims` block comment still says add-feed goes through the same `loadUnread()` `onChanged` seam; `onChanged` was removed from `AddFeedDialog` this phase (survives only on `ManageFeedsPanel`). The gate still passes; it now also leaves a `duration: Infinity` error toast on screen for the rest of its run, since the `.invalid` URL case fails via toast instead of inline.

## 2026-08-23 — review-plan — phase-3-preferences-and-verify-existing.md (round 1)
- M1. Item 1 — Step 3's client-side email check ("no input or select element on the account page carries the email as its value") is a literal DOM-element check; a hidden autofill input, a legitimate accessibility/password-manager pattern, would trip it even though it is not user-editable. Not materially divergent, flagged as an implementer note for `--case=email`.
- M2. Item 8, pitfall hunt — the plan does not state that `gate-registration-closed.mjs`'s unregistered-email fixture must be freshly generated (e.g. timestamped) to avoid a stale Mailpit inbox producing a false result. Implicit given the established pattern in `gate-token-ux.mjs`/`probe-auth.mjs` (both use `Date.now()`-suffixed addresses), but worth stating in the gate rather than relying on precedent alone.

## 2026-08-23 — review-plan — phase-2 plan (round 1)

- **Risk 3 (reveal className map) has no `Fallback:` line, unlike the other two named risks. (Item 7, advisory.)** Risks section, third bullet ("The reveal className map is a single long Tailwind arbitrary-variant string..."). The first two risks each end with an explicit `**Fallback:**`; this one ends on "which is why step 6(b) re-aims the precondition rather than deleting it" with no fallback stated. Minor inconsistency; the gate assertions do function as a build-time catch, so no runtime fallback is strictly needed, but the asymmetry is worth normalizing.

- **Step 2's verification claims failures may land in "the density block" before step 5 (density fix) has landed. (Item 3, advisory.)** Step 2, Verification: "...the failures are confined to the read-row block and the density block." Verified against `scripts/gate-swipe-feedback.mjs`'s `item B` block: it reads `clusterOpacity` off the hover-action cluster (`[data-testid="save"]`'s closest `div`), which step 2 does not touch (only step 5 does). At the point step 2's own verification runs, density-block assertions have no mechanism to fail. The claim is technically a non-falsified superset bound ("failures, if any, are confined to...") rather than a false assertion, so not blocking, but it could mislead an implementer into expecting density failures that will not occur at this checkpoint.

- **Step 4's "already-saved" prompt note has no automated gate or testid, only a hand-verification. (Item 3, advisory.)** Step 4, Verification: "...swipe the same row again before the outbox drains, and the prompt carries the update note; swipe a never-saved row and it does not." No `data-testid` is specified for the note (unlike every other UI element referenced elsewhere in this file), and step 8's automated gate only checks database and outbox counts, never the note text itself. This mirrors the spec's own AC 26 gate description (which also stops at the count/database check), so it is not a plan-introduced gap, but it leaves the actual user-facing "will update" copy with zero regression protection.

- **The `if (!action)` guard in `ReaderRow.tsx`'s `onTouchEnd` becomes dead code after step 1, unaddressed. (Item 8, advisory.)** Before this phase, `rowSwipeAction` returned `null` in `onTouchEnd` via the `dx < 0 && isRead` no-op case (reachable at `|dx| >= SWIPE_THRESHOLD_PX`). After step 1, `rowSwipeAction` returns `null` only for `dx === 0`, which `onTouchEnd` can never reach (it only calls `rowSwipeAction` after `Math.abs(dx) >= SWIPE_THRESHOLD_PX` filters out zero). The `if (!action) { settleRowSwipe(); return }` branch in `onTouchEnd` is therefore unreachable going forward. Harmless (defensive dead code), not a correctness bug, but the plan does not note the simplification opportunity even though it explicitly hunts for and removes other now-false comments and branches (for example the "NOT GATED" note).

## 2026-08-23 — review-plan — phase-2 plan (round 2, approved)

- **The "even a two-site mutation" line overgeneralizes if read broadly. (Item 1, advisory.)** Risk entry "The amend guarantee is defence in depth..." and the matching Clarifications note. As scoped to the one named two-site combination (unconditional create plus a catch that rethrows), the claim is correct: that combination leaves the count at 1. But a different two-site combination, removing the unique index in `Saves.ts` AND forcing an unconditional create in `app-save.ts`, would red count-one directly, since nothing then stops the duplicate insert. The plan does not propose or run this combination, so nothing actionable is wrong, but tightening "even then" to name the specific mutation it is about (rather than reading as "any two-site mutation") would remove the ambiguity.

- **The approved spec's AC 26 mutation sketch is now known-wrong and stays uncorrected. (Item 2, advisory.)** The Clarifications note says this plan "supersedes AC 26's own mutation sketch in the spec... the spec is not edited from this plan." CLAUDE.md allows spec edits to ride the next PR that carries code, and this phase's PR carries exactly the `app-save.ts` change in question. Leaving the approved spec's AC 26 text describing a self-healing, non-functional mutation test is a missed opportunity to keep the spec accurate in the same PR that discovered the flaw.

## 2026-08-23 — review-code — phase 2 diff, commit dd892cd (round 1)

- **`readSaveReveal?.bg !== RIVER` is decoration by the file's own standard. (Rubric 7, advisory.)** `scripts/gate-swipe-feedback.mjs`, immediately after the assertion that `bg === EMBER_STRONG`. The second assertion cannot fail unless the first already has. The same file deleted a same-shaped assertion with the stated reason "it passes for every plausible mutant ... It read as a second oracle while being decoration." Applying that standard inconsistently 700 lines apart is the thing worth normalizing, not the assertion count.

- **The item B density block's anti-vacuity claim is refuted by its own next clause, and the real control lives in another file. (Rubric 8, advisory.)** `scripts/gate-swipe-feedback.mjs`, the `item B` comment says the unchanged condensed assertion "is what keeps the two inverted ones honest: if the cluster were simply always visible for some unrelated reason (a dropped `opacity-0` base class, say) all three would read 1 and this block would prove nothing about the density gate." Under the new contract all three assertions are `=== 1` on the same element, so condensed discriminates nothing and the sentence contradicts itself. The mutant it worries about IS caught, but by `scripts/gate-pwa-touch.mjs`'s `desktop: row actions stay hidden until hover (opacity 0)`, not by the condensed line. Point the comment there.

- **A stale in-row Undo survives the new leftward unread commit. (Rubric 1, advisory, pre-existing.)** `src/app/_frontend/reader.tsx`, the mark mutation's `apply`, with `ReaderRow.tsx`'s `justMarked` handling. `setJustMarked(...).delete(itemId)` runs for `action === 'read'` and `action === 'undo'`, never for `'unread'`. So River auto-reads row X (`justMarked` gains X, the `undo` button renders, the cluster is pinned `opacity-100`), the new leftward swipe commits `'unread'`, the row un-dims and offers Mark read again, and it STILL renders an Undo button for a read that no longer exists, with its cluster permanently pinned visible instead of following the hover and coarse-pointer rule. Reachable before this diff via the row's `mark-unread` button and via the old rightward-on-read cell, so it is pre-existing rather than introduced. But this phase promotes the leftward swipe to THE read/unread affordance, and the new block's own assertion (`the 'unread' action COMMITS, and the row's toggle offers Mark read again`) walks past it.

- **`AC 26 outbox-one` and `count-one` both stay green if the second save never reaches the server. (Rubric 6, advisory.)** `scripts/gate-swipe-feedback.mjs`, the AC 26 block. `waitForOutbox` returns what it has at the 20s deadline rather than throwing (deliberate, and stated, so mutation 4 reds an assertion instead of crashing), so a second save that 500s leaves the outbox holding only why-line one: length 1 and countDocuments 1 both pass, and only `second-why-line` reds. The `AC 26 precondition` control proves the FIRST save landed; nothing proves the second request succeeded independently of the assertion it feeds. One red is enough to fail the gate, so this is a diagnosis-quality issue rather than a correctness one, but the comment's "asserted three ways" reads stronger than the three assertions are.

- **`NO_PENDING_SAVES` is an exported mutable `Set<string>` shared by two components. (Rubric 7, advisory.)** `src/app/_frontend/reader/shared.ts`. A single stray `.add()` anywhere would poison both defaults. The prop type forces `Set<string>` rather than `ReadonlySet<string>`, so this is a note rather than a change request.

- **`onTouchEnd`'s `if (!action)` guard is confirmed unreachable and deliberately kept. (Rubric 7, advisory.)** `src/app/_frontend/reader/ReaderRow.tsx`. This RESOLVES the 2026-08-23 review-plan round 1 entry that raised the same guard as unaddressed. No action needed: the comment above it now states plainly that it guards nothing at today's constants and names the two changes that would revive it (a threshold of `0`, or a fourth null cell). Recorded so a later reviewer does not re-raise it a third time.

## 2026-08-23 — review-code — phase 2 fix commit 88c42b5 (round 2, approved)

- **`AC 26 note-absent` can go green when there is no prompt at all. (Rubric 6, advisory.)** `scripts/gate-swipe-feedback.mjs`, the `AC 26 note-absent` assertion. `sheetNote().count()` returns 0 both when the prompt is open and correctly noteless, and when the prompt never opened. The preceding `assert(firstOpened, ...)` names that case but does not halt, because this harness accumulates failures rather than throwing. So a broken `save-top` yields a GREEN `note-absent` line inside a red run, claiming a never-saved prompt was inspected when none existed. Contained, because `firstOpened` reds in the same run and the gate exits 1, which is why this is advisory and not blocking. One conjunct closes it: `assert(firstOpened && noteBeforeFirst === 0, ...)`. Worth doing because this is the exact shape round 1 was about.

- **`confirmSheetPrompt` reintroduces a crash-instead-of-red path that `saveFromSheet` deliberately prevented. (Rubric 7, advisory.)** Same block. The old helper carried `if (!opened) return false`, so a prompt that failed to open skipped the fill and let every downstream assertion report red. The split removed that guard: `openSheetPrompt()` returning false is asserted but execution continues into `confirmSheetPrompt`, whose `fill('[data-testid="why-input"]')` then times out and rejects at top level. The run aborts before `browser.close()` (leaking a chromium on a shared machine) and before the `if (failures > 0)` summary, so the accumulated failure list is lost. Exit code is still non-zero, so the gate fails closed. This contradicts the principle the same block states for `waitForOutbox`: "It RETURNS what it has when the deadline passes rather than throwing ... a route that froze the why-line must red the named assertion below, not crash the run before it is reached." Gating both `confirmSheetPrompt` calls on their `*Opened` boolean restores it.

- **`AC 26 note-present` has no mutation that reds it. (Rubric 6, advisory.)** The recorded mutation for round 1's finding 1 changes `AMEND_SAVE_NOTE`'s copy, which by construction leaves the element rendered and reds only `note-wording`. So the assertion that actually closes round 1's stated failure scenario (drop the `note={...}` pass-through) is the one with no red run behind it. Mitigated rather than open: `note-wording`'s measured value proves the `sheetNote()` locator resolves to the live element, so the element vanishing would red both. A second mutation (`note={undefined}` at `ReaderArticleSheet.tsx`'s `SavePrompt` call, expecting `note-present` and `note-wording` red and `note-absent` green) would close it properly, and is the cheapest of the phase's mutations to run.

- **`AC 26 note-wording` trims both sides. (Rubric 7, advisory.)** `((await sheetNote().textContent()) ?? '').trim()` compared against an untrimmed literal means padding added to `AMEND_SAVE_NOTE` would ship while the gate stayed green. Trivial in practice; noted only because the assertion's stated purpose is to make the constant load-bearing exactly as written.

- **The fix commit's message credits `gate-pwa-touch.mjs` with three opacity assertions and it has two. (Rubric 8, advisory.)** `fullCluster` is computed and used only inside a precondition's message string, never asserted. That is the correct division of labour, because `gate-swipe-feedback.mjs` asserts full-density opacity and the new comment says so accurately. Only the commit message's count is off, and a commit message cannot be edited after the fact on a pushed branch.

## 2026-08-23 — review-plan — phase-3 plan (round 1)

- **No locator strategy is specified for opening the new overflowing fixture item. (Item 1, advisory.)** Steps 1 and 3 add a fixture item and a paging assertion against it, but the gate's only navigation helper, `openFromList()` in `scripts/gate-sheet-swipe.mjs`, clicks `.first()` of `[data-testid="unread-item"]`. The plan does not say where in the fixture sequence the new item goes, nor how the new assertion reaches it specifically (by index, by title text, or by a new testid), against a five-item indexed setup whose last two items are pre-marked read for the Recently Read case. Resolvable by a competent implementer, but left implicit.

- **The Verification checklist implies a history-branch backward-close proof that no step adds. (Item 3, advisory.)** Checklist item "A backward swipe past the first item does not close, in either source" covers both the unread branch, already asserted in `gate-sheet-swipe.mjs`, and the history branch. Step 4's own verification names only the new forward-close assertion plus the existing history paging one. Step 4 does not touch `navigateSheet`'s `targetH < 0` path, so the behaviour is arguably covered by the code being unchanged there, but the checklist implies a dedicated proof that no step instructs.

- **Step 2's clip-versus-contain risk states a detection method where a fallback belongs. (Item 7, advisory.)** Risks section, first bullet ("Forbidding horizontal overflow at the sheet body could clip rather than contain"). It ends on "Step 2's verification checks the table and the `<pre>` still scroll inside their own boxes, which is what separates containment from clipping", which says how the defect would be caught and not what to do once it is. Low impact, because the intended mechanism (horizontal overflow forbidden on the panel, `overflow-x-auto` retained on `pre` and `table`) is standard. — possible regression of the 2026-08-23 phase-2 plan round 1 entry: a named risk whose closing sentence points at a check instead of stating a corrective fallback, there because Risk 3 carried no `Fallback:` line at all while its siblings did.

## 2026-08-23 — review-plan — phase-3 plan (round 2)

- **Traceability's AC 12 row undercounts the assertions it names. (Item 4, advisory.)** The row says "Step 4's two assertions", and step 4's body quotes three assertion strings: `'(AC 12) a BACKWARD swipe...'`, `'(AC 12) and it stays on the same history item...'`, and `'(AC 12, RVBD-13) swiping forward past the last Recently Read item closes the sheet'`. Two behaviours, three strings. Cosmetic, and it changes neither what gets built nor what gets gated.

- **The `(AC N)` assertion-prefix convention is spelled three ways across the sibling gates the plan cites as precedent. (Item 10, advisory.)** `gate-demo-reading.mjs` uses a bare `'AC 8: ...'`, `gate-optimistic-settings.mjs` uses `'A1 (AC 18): ...'`, and phase 3's new assertions use `'(AC 10) ...'`. All three avoid a bare number, which is the point the plan is actually making, because a bare `(10)` would collide with `gate-sheet-swipe.mjs`'s existing `(16)` prefix meaning reader-v3's AC 16. Not a functional problem, just three spellings of one convention.

- **Round-1 record: two of round 1's three blocking findings were WITHDRAWN by the reviewer on round 2**, after it read the code the plan author cited. Round 1's mutation-1 finding claimed the mutation had to revert both halves of the step 2 fix; the reviewer withdrew it, on the ground that `ReaderArticleSheet.tsx`'s `onTouchEnd` yield walk is `while (scroller && scroller !== e.currentTarget)` and so never examines the panel itself, which makes the panel's own overflow rule incapable of stealing the gesture. Round 1's touch-origin finding was withdrawn as adequately closed. Recorded here because a withdrawn blocking finding leaves no other trace, and because the same misreading (treating an app-level JS yield rule as a browser scroll hijack) is available to the next reviewer of this file.

## 2026-08-23 — review-code — phase 3 diff, commit 0f10c24 (round 1)

- **`isScrollBox` exempts `hidden` and `clip` boxes, which assertion C's message calls "contained scroll boxes". (Rubric 7, advisory.)** `scripts/gate-sheet-swipe.mjs`, the `isScrollBox` helper, `getComputedStyle(el).overflowX !== 'visible'`. The same commit's own comment in `ReaderArticleSheet.tsx` establishes that a `clip` box has no scrolling box at all, so it is precisely not a contained scroll box. Failure scenario: a future containment fix that puts `overflow-x: hidden` on a wrapper `div` or a `figure` inside `article-content` destroys reachability and is exempted from C by ancestry, while D and E cover only `table` and `pre`. Tightening to `['auto','scroll'].includes(overflowX)` would make the predicate match the message and give C the clip guard the plan currently assigns only to D and E.

- **The AC 11 block can still crash instead of reporting, which is the defect this phase fixed only for `sheetItemId`. (Rubric 7, advisory.)** `scripts/gate-sheet-swipe.mjs`, the AC 11 setup: `preBlock.scrollIntoViewIfNeeded()` carries a 30 second default timeout and then throws, and `originOf(await preBlock.boundingBox())` throws a `TypeError` on a null box. Both run before any liveness read, so a mutation that closes the sheet earlier in the file kills the run with a stack trace and no failure summary. — possible regression of the 2026-08-23 phase-2 review-code round 1 entry: `confirmSheetPrompt` reintroducing a crash-instead-of-red path that the helper it replaced deliberately prevented, aborting before `browser.close()` and losing the accumulated failure list.

- **`'(AC 12) precondition: the Recently Read sheet is LIVE and on the LAST history item before the swipe past the end'` reads "not the first", not "is the last". (Rubric 7, advisory.)** `scripts/gate-sheet-swipe.mjs`, the Recently Read block: `Boolean(rrLastItem) && rrLastItem !== rrItem`. Equivalent to the claim only because the fixture seeds exactly two history items. The unread twin does it properly, comparing `atLast === lastListedId`, and `page.locator('[data-testid="history-item"]').last()` is available for the same treatment.

- **Assertion J's message has two clauses and its predicate asserts one. (Rubric 7, advisory.)** `scripts/gate-sheet-swipe.mjs`, the J assertion, `'(AC 11) a swipe that STARTS inside the wide code block does not page; the box keeps its own gesture'`, reads only `sheetItemId()` unchanged. A defect that swallowed the gesture entirely, neither paging nor scrolling the `<pre>`, would leave J green while its second clause is false. Reading `pre.scrollLeft` before and after would close it.

- **ArrowRight at the end of HISTORY is ungated, and this diff is what made that a risk. (Rubric 6, advisory.)** `gate-swipe-feedback.mjs` asserts the unread twin, `'item C: ArrowRight at the END does NOT close the sheet'`, and there is no history equivalent. Before commit `0f10c24` the history branch could not close at all, so the property was structural; it is now conditional on `closeAtEnd` staying `false` at the keydown call site in `reader.tsx`. The phase file discloses this in its Risks section and the call-site census was verified complete, so this is recorded because the risk profile changed rather than because anything is currently wrong.

- **Not a finding, recorded because it is a live trap for the next fixture change.** `unreadRows.last()` and `lastListedId` in `scripts/gate-sheet-swipe.mjs` read the last MOUNTED row of a virtualized list. With four unread items every row is mounted, so both are correct today. A future fixture growth past the virtualizer window would silently retarget both the third placement precondition and the at-end case, with no assertion noticing.

## 2026-08-23 — review-code — phase 3 diff, commits 0f10c24 and d13c4fc (round 2)

- **Two of the 29 id comparisons lack the guard the sweep's own comment claims all of them carry. (Rubric 7, advisory.)** `scripts/gate-sheet-swipe.mjs`, the sweep comment states "Every id comparison in this file carries a `Boolean(...)` term on the reading that could be null." Two do not: `(await sheetItemId()) === firstId` on `'(16) and it stays on the same article rather than paging somewhere'`, and `(await sheetItemId()) === rrItem` on `'(AC 12) and it stays on the same history item rather than paging somewhere'`. Both are `null === null`-satisfiable. Neither is independently exploitable, because a sibling assertion reds first in each case, but sibling rescue is the reasoning this phase rejected for assertion H, and the comment is false about the file it sits in. — possible regression of this same round's round-1 entry on `isScrollBox`, in that both are a comment or message claiming a property the predicate beside it does not have.

- **Assertion F's message asserts something F does not read. (Rubric 7, advisory.)** `scripts/gate-sheet-swipe.mjs`, assertion F, whose message ends "expected about `${videoExpectedH}` and never the declared 180" while the predicate is `Math.abs(videoH - videoExpectedH) <= 2` against a value derived from the RENDERED width. If the video's width cap ever went away, `videoW` is 1200, `videoExpectedH` is 180, `videoH` is 180, and F prints green with a message reading "expected about 180 and never the declared 180". Not silently reachable today, because assertion C reds on an uncapped video, which is sibling rescue again. A `videoW === 334` term or an explicit `videoH !== 180` would make the message true of the predicate. Verified NOT problems in the same review: the plus or minus 2 tolerance is defensible, since the two competing wrong values are 100 and 130 pixels outside the window, and deriving the expected height from the rendered width is not circular, because 180 and 1200 are the fixture's declared attributes written as literals.

- **Assertion F's own reads are unbounded, in the same file where the block below it was just bounded. (Rubric 7, advisory.)** `scripts/gate-sheet-swipe.mjs`, F's `renderedBox` helper uses `loc.evaluate(...)` at the 30 second default, twice, immediately after the AC 11 block was bounded at 4 seconds on the stated principle "Same rule as `sheetItemId` returning null: report, never crash." F sits before that block and inherits none of it. Low risk, because assertions A to E have just measured the same open sheet, but it is the one remaining 30-second-then-crash path in the file. — possible regression of the 2026-08-23 phase-3 round-1 entry on the AC 11 block's unbounded waits, which was itself flagged as a possible regression of phase 2's `confirmSheetPrompt` entry.

- **The plan's new precondition-prefix rule does not describe the file it governs. (Rubric 7, advisory.)** The phase plan states "A PRECONDITION inherits the prefix of the assertion it guards, whatever that prefix is." Three preconditions in `scripts/gate-sheet-swipe.mjs` contradict it: two are prefixed `(AC 11)` while their messages name the plain pair they guard, whose assertions carry `(16)`, and the at-end one carries no prefix at all. The resolution the rule was written to justify is correct, and the reviewer withdrew its round-1 flag on it; the rule as stated is a rationalisation fitted to the one disputed case. Wording that describes all five: "A precondition prefixed `(AC N)` makes a claim of its own about AC N; otherwise it takes the guarded assertion's prefix."

- **Round-1 advisory 5 WITHDRAWN by the reviewer on re-checking.** It claimed ArrowRight at the end of history was ungated. `scripts/gate-swipe-feedback.mjs` presses ArrowRight at the end of the unread list and asserts the sheet stays visible, so the realistic mutation, adding `{ closeAtEnd: true }` at the keydown call site in `reader.tsx`, is source-blind and does red in the suite. The history-only variant would require threading source-awareness into the keydown handler and is not a plausible edit. Recorded because a withdrawn advisory otherwise leaves no trace of the reasoning.

## 2026-08-23 — review-plan — phase-2-crawl-complete-signal.md (round 1) — no advisories raised

## 2026-08-23 — review-plan — phase-2-crawl-complete-signal.md (round 2, pass cap reached) — no advisories raised

## 2026-08-23 — review-code — phase-2-crawl-complete-signal.md, commit range a7fc351..2f73551 (round 1) — 1 blocking, 7 advisories
- `src/lib/jobTasks.ts`'s `catch` block in `pollFeedsHandler` runs `await stillOwnsTheClaim()` unguarded; a connection or cast error from that `findByID` (not `NotFound`, which `disableErrors: true` already covers) throws out of the catch, discarding the original cycle error and skipping the `failed` write, leaving the singleton stuck `pending` until the liveness guard fires.
- The `ok` write sits inside the same `try` as the cycle itself in `pollFeedsHandler`, so a transient `poll-outcomes` write failure after a successful cycle gets caught and rewritten as `{ status: 'failed' }`. Same shape as `scopeRefreshHandler`, so not new in kind, but the phase deliberately moved the `pending` write outside its `try` for this exact reason and did not apply the same fix to the terminal write.
- `pollFeedsHandler`'s `pending` write is now the first statement, unguarded and outside the `try`: a transient write failure aborts the whole poll cycle before any feed is fetched. New coupling, not previously possible, and not named in the phase's Risks table.
- `src/lib/pollOutcome.ts`'s create-race `catch` doesn't inspect the error (no duplicate-key check), so any create failure while a concurrent writer creates the row gets silently treated as a race and converted into an update of that other writer's row.
- AC 9a's third bullet names `jobTasksAddFeed.test.ts` ("the addFeed job's test") as the assertion's home; it correctly lives in `feedActions.test.ts` instead per Step 4's own reasoning, but the AC text itself was never amended to match.
- No test asserts that a terminal write from a stale/zombie cycle leaves a DIFFERENT, currently-pending cycle's row alone — the direct regression-test gap for this round's blocking finding.
- `newItemsProbe.ts`'s `liveCycleJobId` reads `payload-jobs` with no `depth: 0` and no `select`, on the reader's hot polling path; `readPendingKick` has the identical shape so this is consistent with existing code, but the row carries a full `input`/`log` array FR-P2 doesn't account for.
- `PollOutcomes.ts`'s `admin` block (`defaultColumns`, `group: 'Riverbed'`) and several field descriptions describe an operator view that can never render, since all four access rules are `() => false` per FR-S2 and the collection never appears in the admin panel for anyone.

## 2026-08-23 — review-code — phase-2-crawl-complete-signal.md, commit range a7fc351..aae72e1 (round 2) — 3 blocking, 4 new advisories (round 1's 8 re-judged and re-affirmed, not re-logged)
- `src/lib/pollOutcome.ts`'s row-ownership guard is read-then-write, not atomic: a stale invocation's `findExisting()` can pass the guard just before the live cycle's own update lands, and the stale `update` then still clobbers the live row. Narrows round 1's unconditional clobber to one awaited-DB-op window; `writeRefreshOutcome` has the identical shape. Closable with a single conditional bulk update instead of read-then-check-then-write, or accept and state the residual the way Step 6 already states its own analogous one.
- `writePollOutcome`'s guard drops a stale terminal write silently, with no log line, on the one path that intentionally discards a completed cycle's counts; an operator has no signal the report was dropped rather than never written.
- The guard's create-branch fallback stamps `startedAt: now` when a terminal write reaches an empty row, labelling the cycle's END as its start; only reachable when the row was deleted mid-cycle, and the alternative (failing validation) is worse, but the mislabelling is unnoted anywhere.
- `scripts/access-matrix.mjs` still carries no `poll-outcomes` row, so FR-S2's four `() => false` rules have no automated verification at any tier. — possible regression of the 2026-08-21 entry: same finding, now confirmed against shipped code rather than spec text (rounds 1-5 of spec/plan review, round 1 of this code review, now round 2).

## 2026-08-23 — review-code — phase-2-crawl-complete-signal.md, commit range a7fc351..f71e078 (round 3) — 2 blocking, 1 new advisory (4 re-judged and re-affirmed from rounds 1-2, not re-logged individually)
- `src/lib/newItemsProbe.ts`'s `liveCycleJobId`, the `if (!job) return null` branch is unreachable: that `findByID` deliberately omits `disableErrors`, so a missing job row throws rather than returning null, per the function's own docblock. Dead code that reads as a second liveness rule.
- The row-ownership guard's read-then-write shape (TOCTOU window) — possible regression of the 2026-08-23 round-2 entry: same finding, independently re-judged this round rather than rubber-stamped, still advisory on probability not consequence.
- The guard's silent drop with no log line — possible regression of the 2026-08-23 round-2 entry: same finding, unchanged.
- The create-branch `startedAt` mislabeling — possible regression of the 2026-08-23 round-2 entry: same finding, unchanged.
- The unguarded `await stillOwnsTheClaim()` inside `pollFeedsHandler`'s catch — possible regression of the 2026-08-23 round-1 entry: same finding, unchanged across two rounds.

## 2026-08-23 — review-code — phase-2-crawl-complete-signal.md, commit range a7fc351..c69b1b4 (round 4) — 0 blocking, 3 new advisories
- `poll-outcomes`'s `_poll-outcomes_versions` sidecar collection materializes and grows unconditionally on every `payload.update`, even though the collection declares no `versions` key, because `sanitize.js`'s `maxPerDoc = 100` trim only applies when `versions` is truthy. Repo-wide, pre-existing phenomenon (confirmed on `refresh-outcomes`, `feeds`, `items`, `dots-seen` too), but `poll-outcomes` is the only single-immortal-row collection written at cron cadence, so its sidecar grows unbounded at roughly 2 rows per cycle. No correctness or security impact (no endpoint is registered for it, no user data). Filed to `docs/payload-v4-feedback.md` per the repo's feedback discipline.
- Spec AC 9/FR-D2, the plan's Step 1/Step 6, and `PollOutcomes.ts`'s own field comment all still say a non-ok write carries "no counts"/"absent counts" where the shipped mechanism writes explicit `null`. Judged advisory not blocking: no consumer distinguishes the two (the generated type is `number | null` either way, `readPollOutcome` never selects the counts), `clearedCounts`'s own docblock already reconciles the discrepancy for a reader of the implementing module, and the regression path (an eighth count field, key omitted) is closed mechanically by `COUNT_FIELDS`'s exhaustive `Record` type failing `tsc`.
- `src/lib/pollOutcome.ts`'s `clearedCounts`, the `if (data.status === 'ok') return {}` early return is redundant with its own loop (an `ok` write today always supplies all seven counts) and contradicts the function's stated "only counts the caller did not provide are cleared" rule: an `ok` write that omitted one count would leave a stale value on the row. Deleting the branch makes the rule uniform with no behavior change today.

## 2026-08-23 — review-plan — phase-3-sidebar-dot-removal.md (round 1) — 1 blocking, 1 advisory
- A browser tab still running the pre-deploy bundle across this phase's deploy would call `sendDotsSeen()`, which posts to `/app-reader/dots-seen` — a route this phase deletes outright. The plan does not discuss this explicitly. Verified benign: the call site in `reader.tsx` (`advanceDotsBaseline`) already wraps the fetch in try/catch with the comment "a missed advance is the safe direction," so the failure mode (a 404, the dot simply doesn't advance) is identical to today's documented-safe degradation. Documentation gap, not a defect.

## 2026-08-23 — review-plan — phase-3-sidebar-dot-removal.md (round 2, verification of round 1's fix) — no advisories raised

## 2026-08-23 — review-code — phase-3-sidebar-dot-removal.md, commit range 4adc209..HEAD (round 1) — 0 blocking, 3 advisories
- `src/app/_frontend/reader.tsx`'s `appliedScope` state (declared ~407, written ~1037) is now written but never read — its only reader was `dotScopeFeedIds`, which this phase's Step 1 deleted. The phase file's Step 3 explicitly claims "`appliedScope` itself has other consumers and STAYS" — that claim is now false; `stateById` and `folders` do have other consumers, `appliedScope` does not. No wrong output (the state update just forces an unconsumed re-render), but its two explanatory comments now describe a mechanism with no downstream reader.
- `docs/specs/riverbed-feed-add-and-crawl-signal.md`'s AC 16 still states the post-work grep "matches only `scripts/purge-gate-residue.mjs`," but it now also matches two comment-only lines (`access-matrix.mjs:447`, `gate-optimistic-sources.mjs:518`) that the phase file itself ratified with documented rationale (verified independently via `git blame`: one is phase 2's pluralization warning preserved by Step 4's deletion boundary, the other is Step 4's own required `EXPECTED_TRANSPORTS` changelog entry). The phase file was amended to reflect the 3-file result; the spec was not, and `docs/specs/` is outside this diff. Documented deviation, not a regression, but the next reader running the spec's own command will see what reads as a false positive.
- `scripts/_fixture-cleanup.mjs`'s `requireCollections` throw message lost its pluralization remediation hint when the `dots-seen`-specific narrative was generalized out of the guard's rule comment (a prior, ratified judgment call this phase made to preserve the load-bearing design-rule comment). The rule survives in `access-matrix.mjs`/`purge-gate-residue.mjs`, but not at the point the error actually fires, and all eleven surviving `plan` entries happen to already end in `s`, so the next slug that doesn't will hit the same silent-no-op class this guard exists to convert into a loud one.

## 2026-08-24 — review-code — phase 3 diff, commits 0f10c24, d13c4fc and da16f02 (round 3, approved, 0 blocking)

- **Assertion F's `[-1, -1]` fallback satisfies F's own video clause. (Rubric 7, advisory.)** `scripts/gate-sheet-swipe.mjs`, `renderedBox` and assertion F. The bounded read added in round 2 falls back to `[-1, -1]`, which correctly reds F for the iframe and the object, because `-1 === 180` is false, but is ABSORBED by the video clause, because `videoExpectedH` derives from the same sentinel: `Math.round((-1 * 180) / 1200)` is `-0`, and `Math.abs(-1 - -0)` is `1`, inside the plus-or-minus-2 window. Measured: a missing video gives `videoW=-1 videoH=-1 expected=0` and the video clause PASSES. A `videoH > 0` term closes it. Sibling-rescued by assertion A's `acVideos === 1` three lines earlier, which is the same sibling-rescue argument this phase rejected when it added `videoH !== 180`, and the reviewer said so. Cannot mask a product defect: every product mutation of the video rule still reds F, and the only unrejected state is the fixture element being absent.

- **Four unbounded element-waiting reads remain in the AC 10 block, beside the one that was bounded. (Rubric 7, advisory.)** `scripts/gate-sheet-swipe.mjs`: assertion A's `sheetContent.innerText()`, assertion B's `sheetPanel.evaluate`, and the `measureBox` helper used by D and E. Round 2 bounded F at 4 seconds on the stated principle that a missing element must red by name rather than throw an uncaught `TimeoutError` 30 seconds later and kill the run before its summary. Four more reads in the same block sit at the 30 second default, and B runs before C, so a sheet that vanished before the AC 10 block still kills the run with no summary. Not reachable on a correct build, because the block opens the sheet immediately above it. — possible regression of the 2026-08-23 phase-3 round-1 entry on the AC 11 block's unbounded waits, which was itself a possible regression of phase 2's `confirmSheetPrompt` entry. This is the third appearance of the crash-instead-of-report shape in two phases.

- **The phase file's round-1 execution-log entry states a mechanism the round-2 entry corrects, with no marker at the site. (Rubric 8, advisory.)** The round-1 entry says `src/globals.css`'s scoped preflight capped the video and that the fixture exercises one of the four selectors. Both are false and both are corrected in the round-2 entry immediately below. An append-only dated log is a legitimate convention and the entry should not be rewritten, but this same file applies a stricter rule to strings, requiring a renamed string discussed under its old name to be marked superseded at the quote. Extending that rule here costs one parenthetical. **Acted on by the session** rather than carried, because the execution log is the session's own audit record and an unmarked superseded claim in it misleads exactly the reader the log exists for.

## 2026-08-26 — review-code — phase-3 diff (round 1)
- N1. Item 1 — `src/app/_frontend/AccountPanel.tsx` `changePref`/`prefBusy` — `prefBusy` is a single field name; `finally { setPrefBusy(null) }` from the first request clears the marker a second, different-field request just set, so pressing Layout then Density quickly re-enables Density's buttons mid-flight and the last PATCH response, not the last press, can decide the stored value. Fix: `setPrefBusy((b) => (b === field ? null : b))`.
- N2. Item 1 — `AccountPanel.tsx` `changePref` / Payload REST — four preference fields are each a separate partial `PATCH /api/users/:id`; Payload's update is read-merge-write, so two overlapping single-field PATCHes can lose one another's value. Pre-existing by design (the reader's own `userPrefKey` coalescing already allows this), but the new panel makes it easier to trigger than the toolbar does.
- N3. Item 2/3 — `scripts/gate-registration-closed.mjs` (AC21 coverage) — the gate exercises only the magic-link button. The email-OTP path (`better-auth@1.6.23`, `plugins/email-otp/routes.mjs:100-104`) also returns a uniform response for an unknown address under `disableSignUp`, so a single OTP request does not leak either, BUT it returns before `sendVerificationOTP`'s `assertOtpAllowance` (`src/lib/auth.ts:26`) runs, so the per-account rate-limit counter increments only for known addresses. Six "Email me a code" presses in 15 minutes yield `TOO_MANY_REQUESTS` for a registered address and six successes for an unregistered one, a multi-request enumeration oracle on the closed server. Not introduced by this diff, arguably outside AC21's stated single-request/UI-plus-mailbox scope, but AC21's headline claim ("closed registration leaks nothing") is broader than what the gate proves.
- N4. Item 6 — `AccountPanel.tsx` `changePref`/`revert` — the rollback-on-server-rejection branch had no coverage from the step's own gate or mutation control (which forced a local no-op, not a genuine 4xx/5xx). Not blocking: the reviewer executed the missing case directly and confirmed it works correctly (`page.route`-forced 500 → UI reverts to the prior value and shows "That preference did not save. Try again."; server value unchanged). A `page.route`-forced-500 leg in the gate would close the gap in coverage, matching the precedent already set by `gate-token-ux.mjs`'s forced-500 leg (finding I2).
- N5. Item 1 — `scripts/gate-account-prefs.mjs` `runEmail` — review finding M1 (hidden-autofill-input edge case) remains unaddressed, honestly recorded as such in the phase file's own Review log entry rather than falsely claimed fixed. Worth noting for later: the census enumerates `input`/`select`/`textarea` in the top-level document only, so a `contenteditable` element, an iframe, or a control behind a state toggle (e.g. an unopened delete-confirmation panel) is out of scope. Currently the census returns 0 controls on `/account`, so the assertion is true but thin; its real value today is the mutation control, which does fire correctly.
- N6. Item 8, demoted to register (form c would require the doc's claim and a genuinely disagreeing artifact; this is an internal date inconsistency, not a code contradiction) — `docs/plans/riverbed-accounts-auth-privacy/phase-3-preferences-and-verify-existing.md` frontmatter `updated: 2026-08-21` predates every Execution log entry (all dated 2026-08-26) and the same-commit `draft → approved` status change. Cosmetic.

## 2026-08-26 — review-code — phase-3 diff (round 2)
- O1. Item 1 — `AccountPanel.tsx` `changePref`/`prefBusy` — a narrower, same-field race survives the N1 fix: pressing a *different* control moves the busy lock and re-enables the first control while its own PATCH is still in flight (Layout=Grid in flight, press Density, Layout re-enabled, press Layout=Article again with a stale `previous`). If the first PATCH fails and the second succeeds, `revert()` can paint a stale value over a server that holds the newer one. Narrower than N2 and strictly better than pre-N1, but the panel bypasses the repo's own `optimisticMutation` core (`reader/mutationKeys.ts` `userPrefKey`, `reader.tsx` `mutatePref`/`reloadPref`) built for exactly this. — possible regression of the 2026-08-26 (round 1) entry N1, same root mechanism (a single shared busy-lock field), narrowed rather than closed.
- O2. Item 7 — `AccountPanel.tsx`'s header comment (near the top of the file) still enumerates "the passkey list/add/remove management UI, the OPML export control, and sign-out" as a closed list, omitting both `data-testid="reading-preferences"` (this phase) and `data-testid="delete-account"` (phase 2). Partly pre-existing; this diff makes it staler.
- O3. Item 7 — the reading-preferences section comment correctly scopes the remaining reader-embedded lag to layout/density/mode (now that theme reflects live), leaving one preference live and three lagged; worth a follow-up to close the asymmetry rather than leaving it as the resting state.

## 2026-08-26 — review-code — phase-3 diff (round 3) — 0 blocking, CLEAN
- P1. Item 8, documentation accuracy, advisory (not blocking, no reproducible three-form check needed since the assertion itself is confirmed correct) — `scripts/gate-account-prefs.mjs` `runEmail`'s header comment names Step 2's preference controls as the "live example" motivating a total DOM census, but those controls are `<Button>` elements the `input, select, textarea` selector cannot see anyway. The census is still correct and non-vacuous (AC18b's own oracle); the example named in the comment is just the wrong one. Overlaps N5.
- P2. Item 8, documentation accuracy, advisory, low confidence — `scripts/gate-registration-closed.mjs`'s residue-assertion comment claims renaming the fixture out of `FIXTURE_RE` would also be caught; in fact a rename would make both the cleanup sweep and the residue count miss the row identically, so that specific failure mode would green on a leak. The comment's other claim (dropping the Payload seed) is genuinely caught.
- P3. Item 7, readability/flake, advisory — the new theme-rollback leg's dark-mode click is a single swallowed `.catch(() => {})` rather than the retry pattern the case's earlier legs use; safe direction (a swallowed failure reads as a failed assertion, not a false pass), confirmed stable across 3 consecutive runs.
## 2026-08-26 — review-plan — phase-4 plan (round 1)

- **Conditionally-rendered target lists (`history-list`, `outbox-list`) are not addressed for mount-timing. (Item 8, advisory.)** `ReaderHistoryView`/`ReaderOutboxView`/`ReaderItemList` are mutually exclusive branches gated on `view` in `reader.tsx`. Selecting "Recently read" or "Outbox" from the mobile drawer must both switch `view` and close the drawer via `setOpenMobile(false)`. If both come from the same synchronous click handler (the natural implementation, since `onSelectSharedView('history')` is already a single callback prop in `ReaderSidebar.tsx`), React batches the state updates and the new list mounts well before Radix's async `onCloseAutoFocus` fires after the close animation, so the risk is low in practice. The plan states no reasoning about this ordering at all, for the two of five targets that require a newly-mounted region rather than the already-mounted `unread-list`.

- **The mechanism carrying "which scoped list to focus" from `ReaderSidebar.tsx` into `ui/sidebar.tsx`'s `onCloseAutoFocus` is unspecified. (Items 1 and 9, advisory.)** Step 3's `Files touched:` list includes `src/components/ui/sidebar.tsx` again, beyond step 2's edit, implying the selection-driven focus target and the suppression marker both route through it. The plan never states how a generic UI primitive, reusable outside the reader, learns which of `unread-list`/`history-list`/`outbox-list` to focus for a given close. Plausible designs (a ref set by `ReaderSidebar.tsx` right before `setOpenMobile(false)`, a data-attribute convention, a context extension) diverge in cleanliness and are all consistent with the stated verification, so this is likely to resolve during implementation rather than genuinely block it.

- **No stance on `onCloseAutoFocus` firing from a full unmount (route change) rather than a tracked close. (Item 8, advisory.)** Radix's `FocusScope`/`Dialog.Content` unmount-time focus callback can fire on any unmount of the content, not only on an `open` to `false` transition the app explicitly drove. If the whole reader tree unmounts while the drawer is open, the new `onCloseAutoFocus` would attempt to focus a possibly-detached captured opener. `.focus()` on a disconnected element is a harmless no-op, so this is unlikely to visibly break anything, but the plan's Risks table does not name it.

- **Radix `onOpenAutoFocus`/`onCloseAutoFocus` semantics are asserted without a library-doc citation. (Item 10, advisory.)** Step 2's claims about Radix's timing and default behaviour ("It fires BEFORE focus moves", "An effect will not do: child effects run first", Radix's default `preventDefault()` plus `triggerRef.current?.focus()`) are load-bearing for the whole mechanism. They match what the pre-existing `ui/sidebar.tsx` comment already records as empirically measured, so they are well grounded in this codebase's own prior verification, but no Radix documentation reference is cited anywhere.

- **Step 3 bundles several distinct behaviours behind one composite verification. (Item 9, advisory.)** Step 3 covers wiring `useSidebar`/`setOpenMobile` into `ReaderSidebar.tsx`, per-target close and no-close discrimination across five positive and several negative targets, `tabIndex` additions in two other files, and the suppression-marker mechanism for AC 17 and AC 19 coexistence: four files and several independent claims, under one Verification paragraph. The phase explicitly declares itself "deliberately coarser than phases 1 and 2", so this is likely an accepted tradeoff rather than an oversight, but it is a candidate for splitting.

## 2026-08-26 — review-plan — phase-4 plan (round 2)

- **The mandated md-widen comment rewrite risks re-introducing an inaccurate claim, contradicted by the plan's own new Risks entry. (Item 8, advisory.)** Step 2 instructs: "this frame is the fallback that covers the case where the handler does not run at all." Read literally, that frames the frame's activity as conditional on the handler's absence. The plan's own new Risks entry describes the actual mechanism as unconditional: "the restore frame runs BEFORE Radix's `setTimeout(0)` ... So on that path the frame sees `<body>` and focuses the trigger, and the new `onCloseAutoFocus` then moves focus on to the opener." The frame runs and moves focus on every md-widen close, and is inert only through its own `!== document.body` guard, which cannot have been satisfied yet at the frame's earlier moment. No mechanical check pins the NEW comment's wording; the `grep -c` check pins only the removal of the old phrase. — possible regression of the 2026-08-23 phase-3 review-code round 2 entry on the 29 id comparisons, and of the 2026-08-23 round 1 entry on `isScrollBox`: all three are a comment or a message claiming a property the code beside it does not have. **Acted on by the session** in the same edit that fixes the round-2 blocking finding, because the inaccurate instruction came from the session's own packaged input rather than from the plan author.

- **`_overview.md`'s AC rollup mutation counts are now stale for AC 17 and AC 19. (Item 4, advisory.)** The rollup states for AC 19 "`gate-sidebar.mjs` mobile viewport; two mutation tests", while the phase file's Traceability table now proves AC 19 with mutations 2, 3 and 4, and AC 17 gained mutation 5 beside mutation 1. This is a strict increase in rigour discovered during the just-in-time review, not an ownership dispute, and `_overview.md` is out of scope for re-review after phase 1. The counts will still read as authoritative to a future reader.

- **The new Risks entry's causal chain may describe Radix's bypassed internal default rather than the now-active custom handler. (Item 10, advisory.)** The entry carries over, verbatim from the pre-existing `src/components/ui/sidebar.tsx` comment, the chain "Radix calls `preventDefault()` on the close-autofocus event unconditionally and then focuses `triggerRef.current`, which is null". That comment describes Radix's behaviour with NO consumer-supplied `onCloseAutoFocus`. Once step 2 installs a handler that itself calls `preventDefault()`, Radix's internal default-restore path is arguably superseded and may not run at all. The timing conclusion, that the requestAnimationFrame still beats whichever handler resolves focus, is very likely still valid. No Radix documentation is cited for either reading.

## 2026-08-26 — review-code — phase 4 diff, commit dc941e3 (round 1)

- **A second selection inside the 300ms exit animation lands focus on the trigger instead of the region it scoped. (Rubric 1, advisory.)** `src/components/ui/sidebar.tsx`, `closeMobileForSelection`'s `if (!isMobile || !openMobile) return` guard. The Sheet's exit animation is 300ms (`src/components/ui/sheet.tsx`, `data-[state=closed]:duration-300`) and `DismissableLayer` keeps the drawer's pointer events live for that window, so a second tap lands. Tap "Recently read" then "Outbox" within 300ms: tap 1 stores the `history-list` resolver and sets `openMobile` false; tap 2 switches the view for real, so `history-list` unmounts; tap 2's `closeDrawerInto('outbox')` hits the guard and returns without replacing the resolver; `onCloseAutoFocus` resolves `history-list`, gets null, and falls to the trigger. End state is the correct view with focus on the toggle rather than `outbox-list`. Not a leak, since the resolver is consumed, but it is AC 19's focus clause failing on a reachable input, and no assertion covers a second selection inside the close window. Storing the resolver before the guard, or dropping `!openMobile` from it, would make the last selection win.

- **Three host nav rows leave the drawer covering the panel they just opened. (Rubric 1, advisory.)** `src/app/_frontend/reader.tsx`, the `hostNavItems` entries whose `onClick` is `setView('manage-feeds')`, `setView('settings')` and `setView('account')`. On a phone each swaps the main pane and nothing closes the drawer, so the reader faces a scrim over the panel they asked for and must tap the scrim to see it. Outside AC 19's enumerated target list, so not an AC failure, but it is the same defect AC 19 names, on three more rows.

- **Comment rot in `scripts/gate-pwa-touch.mjs`, a gate the phase's own blast-radius measurement named. (Rubric 8, advisory.)** Its comment reads "The mobile sidebar is a modal drawer: leaving it open puts a scrim over the outbox and every later click is intercepted by it." `nav-outbox` now calls `closeDrawerInto('outbox')`, so the click closes the drawer by itself and the following `keyboard.press('Escape')` has nothing to close. The gate still passes at 45 assertions, so this is prose only. Step 4 reconciled the identical stale comment in the sibling gate `gate-demo-swipe.mjs` and left this one, which is what this lane's own memory means by a diff-scoped review being unable to see rot.

- **Two of AC 17's three non-selection close paths have no opener-restore assertion. (Rubric 6, advisory.)** `scripts/gate-sidebar.mjs`. AC 17 names the md-widen unmount, Esc and the scrim. The gate proves the opener restore on md-widen only; the Escape leg deliberately deletes the opener first and asserts the trigger fallback instead; nothing exercises the scrim, which is the commonest way a phone user dismisses a drawer. The three paths share one handler so the marginal value is low, but a scrim leg is the only one that would red if link 1b were ever made conditional on the resize path.

- **Every AC 19 assertion runs at 1000x840 and never at a phone width. (Rubric 6, advisory.)** `scripts/gate-sidebar.mjs`, the big-font block. AC 19 says "On a mobile viewport". The block reaches the mobile branch by lowering the css md with a 24px default font at 1000px, which is an established and well-argued mechanism in this file, but it is not a phone. If the layout below `sm` ever put a selection region in a `position: fixed` box, `isFocusRestorable`'s `offsetParent !== null` test would reject it and all six legs would still pass at 1000px. Partially mitigated by step 4's recorded 390x844 probe on `/demo`, which is a measurement rather than an assertion, so nothing reds if it stops being true.

- **The AC 17 fallback leg detaches a React-rendered node and then depends on the app still rendering. (Rubric 6, advisory.)** `scripts/gate-sidebar.mjs`, the fallback block's `document.querySelector('[data-focus-probe="fallback"]')?.remove()`. The Escape immediately after triggers a `setOpenMobile(false)` re-render, and if React's reconciler touches that node it throws `NotFoundError`, which can blank the tree behind an error boundary and red `fallback.onTrigger` against correct product code. The block's comment mitigates by ordering it last, which protects everything after it but not the two assertions inside it. Setting `style.display = 'none'` instead proves the same branch, because `isFocusRestorable` rejects it through `offsetParent !== null`, and React never sees a foreign mutation.

- **The md-widen comment asserts an ordering nothing can falsify, and it is probably the wrong one. (Rubric 7, advisory.)** `src/components/ui/sidebar.tsx`, the restore frame's comment opening "THIS RUNS FIRST, AND `onCloseAutoFocus` RUNS AFTER IT." The frame is scheduled with `requestAnimationFrame` from a passive effect; Radix schedules the unmount autofocus with `setTimeout(..., 0)` in `FocusScope`'s cleanup, verified in `@radix-ui/react-focus-scope@1.1.12`. A 0ms timer normally fires before the next animation frame, so the stated order is likely reversed. Behaviour is identical either way, because the frame's `if (focused && focused !== document.body) return` guard makes it inert once the handler has run, which is also why no assertion can ever red on the claim and why mutation 1's `resting on sidebar-toggle` evidence is consistent with both orders. — possible regression of the 2026-08-26 review-plan phase-4 round 2 entry on the Risks entry's causal chain, which recorded the opposite timing conclusion ("the requestAnimationFrame still beats whichever handler resolves focus, is very likely still valid") as probably safe; this entry is the same claim examined against the library source and reaching the other answer.

## 2026-08-26 — review-spec — riverbed-reading-experience AC 19 amendment (round 1)

- **Settings and Account are unclassified, and the arrival rule classifies them as closers while the code does not close. (Advisory.)** The spec never mentions either row. Both swap the main pane through `setView('settings')` and `setView('account')` in `reader.tsx`'s `hostNavItems`, so the arrival test makes them closers, and neither has a close call. This is a gap rather than a contradiction, because the spec makes no claim to quote against, but it is exactly the case the amendment promised the rule would settle without another amendment. — possible regression of this same day's review-code phase-4 round 1 entry on the three host nav rows, which recorded the behaviour; this entry records that the amendment changed what the SPEC says about it.

- **User story 5 still carries the five-target list. (Advisory.)** `docs/specs/riverbed-reading-experience.md`, story 5: "I want the drawer to close after I select a feed, folder, All, Recently read, or Outbox". Not a negative claim, so it does not contradict the amendment, but it is a third site holding the pre-amendment membership while the Approval log says "both sites now name it". One clause closes it.

- **`_overview.md`'s AC 19 rollup still says two mutation tests, and the obligation is now three. (Advisory.)** The amended AC 19 names three mutations. AC 25's wording, "each mutation test named in ACs … 19", absorbs the third without edit, so AC 25 is consistent, but the rollup count is now stale against the SPEC and not only against the phase file. — possible regression of the 2026-08-26 review-plan phase-4 round 2 entry on the same rollup counts; the amendment promoted that divergence from plan-level to spec-level.

- **The amended paragraph keeps a pre-implementation baseline the amendment itself disproves. (Advisory.)** AC 19 still reads "today `ReaderSidebar.tsx` references neither `useSidebar` nor `setOpenMobile` (grep returns nothing), so the drawer stays open", one clause before the amendment marker that cites shipped commit `dc941e3`. `grep -c "useSidebar" src/app/_frontend/reader/ReaderSidebar.tsx` returns `2`. Undated "today" baselines are a spec-wide convention here and AC 17 carries one too, so this is not unique to the amendment, but this is the one paragraph where a stale baseline sits inside a sentence discussing shipped code by SHA.

- **AC 19's mechanism clause names the call the primitive tells callers not to make. (Advisory.)** AC 19 says the drawer closes "via the `useSidebar` context's `setOpenMobile(false)`". The shipped closers call `closeMobileForSelection`, whose own doc comment in `src/components/ui/sidebar.tsx` reads "Use this instead of `setOpenMobile(false)` from any affordance that scopes the surface behind the drawer, and only from those." Still true one level down, since `closeMobileForSelection` ends in `setOpenMobile(false)`, and the text is unchanged by the amendment, but AC 19 is now the criterion a reader consults for how to wire a new closer.

## 2026-08-26 — review-spec — riverbed-reading-experience AC 19 amendment (round 2, approved, 0 blocking)

- **AC 19's known-gap statement points at the wrong comment. (Advisory.)** It ends "the comment above the host rows in `ReaderSidebar.tsx` records the same gap in the code". The comment immediately above the host rows is the `SidebarGroup` block comment, which says nothing about the gap; the comment that does record it sits BELOW them, on the `nav-recently-read` `SidebarMenuButton`. Two of the host rows render after that comment, so no single position is "above the host rows" at all. Nothing false is asserted about the code, only the locator misdirects. Citing the symbol rather than the position fixes it, which is also this repo's own citation rule, because a positional locator rots as silently as a line number.

- **"the three host nav rows" is a third, different count of the host rows. (Advisory.)** Both amended sites use the definite phrase. `ReaderSidebar.tsx`'s module header says "The six HOST rows (Add feed, Manage feeds, Settings, Account, Reload app, Log out)", its `SidebarGroup` comment says "Four of the six are HOST rows", and `hostNavItems` in `reader.tsx` holds six entries. The membership the statement asserts is correct and exhaustive, verified by `grep -n "setView(" src/app/_frontend/reader.tsx` returning seven hits of which exactly three sit in `hostNavItems`, so no fourth host row escapes the gap and none of the three belongs outside it. What the definite article does is claim a population size the code contradicts, and a reader who greps `hostNavItems` first finds six. "Three of the host nav rows" removes the collision without touching the meaning.

## 2026-08-26 — review-code — phase 4 fix diff on dc941e3 (round 2)

- **The new comment says six affordances "arrive", then names three more that arrive and do not close. (Rubric 8, advisory.)** `src/app/_frontend/reader/ReaderSidebar.tsx`, the `closeDrawerInto` rule comment. It reads "Six affordances arrive somewhere", then four lines later "Manage feeds, Settings and Account replace the main pane exactly as these two nav rows do, and they do not close the drawer". Under the rule the same block states, nine affordances arrive and six of them close, so "six arrive" is the count of CLOSERS wearing the label of arrivers. One word, and the correcting paragraph sits four lines below naming all three exceptions, so it cannot mislead anyone about what the code does. The spec gets the distinction right, saying the six "close the drawer" and then that the rule "classifies them as closers, and today they do not close".

- **"The six closes themselves stayed green" contradicts a red reported two clauses earlier. (Rubric 8, advisory.)** `docs/plans/riverbed-reading-experience/phase-4-sidebar-close-and-focus.md`, the mutation 4 paragraph. It reports `focused false, body false, resting on sidebar-toggle` on the mobile leg and then says the six closes stayed green. That mobile leg IS the fifth of the six `selectionCloses` calls, so five stayed green. Inherited from the pre-fix text, where it was ambiguous too. "The drawer still closed in all six legs" makes it true and keeps the distinction the paragraph is drawing.
||||||| 138b7f1

## 2026-08-26 — review-plan — phase-5 plan (round 1)

- **The marked row and the selected row can differ, and the plan takes no stance. (Item 8, advisory.)** `onKey`'s list-context `m` branch always operates on the currently selected row, so for the keyboard path the two are the same by construction. The button click and the swipe are different: neither sets `selectedId` before marking, and `grep -n setSelectedId src/app/_frontend/reader.tsx` finds only two call sites, both in keyboard and sheet-pager code. So a mouse click on Mark read for a row far from the keyboard cursor relocates `selectedId` to follow the clicked row, abandoning wherever the cursor was. The spec settles it, saying `selectedId` moves to the item that followed the REMOVED row, so this is not ambiguous; it is unstated in the plan and reachable in a mixed keyboard and mouse session.

- **Undo's selection claim has no gate coverage anywhere in this phase. (Item 6, advisory.)** The Risks section says "Undo restores the row; the selection does not jump back" and that it "is easy to implement the other way by symmetry", then cites `gate-optimistic-mark.mjs` as covering the undo path. That gate's undo assertions concern a rollback badge and `aria-activedescendant` generally, not `selectedId` around an undo click. `gate-mode.mjs` and `gate-mark-all.mjs` test river auto-mark undo and batch undo, which are different mechanisms. Tracing the code, the swipe path's Undo toast calls `mark(item.id, 'undo')` then `loadUnread()`, which replaces `items` via `setItems(fresh)` without touching `selectedId`, so the claim is probably true and nothing asserts it.

- **`data-testid="mark-read"` does not exist as a literal string. (Item 10, advisory.)** `grep -rn 'data-testid="mark-read"' src/app/_frontend/` returns nothing. The testid is built by a shared factory, `readToggle` in `reader.tsx`, as `data-testid={isRead ? 'mark-unread' : 'mark-read'}`, called from `ReaderRow.tsx` and from the grid card path in `ReaderItemList.tsx`. Not a defect, since the literal value renders and a Playwright selector resolves it. Recorded because it is the same interpolation trap that has now bitten this lane twice. — possible regression of the 2026-08-26 review-code phase-4 round 2 entries on the `feed-row` grep, which is the same shape: an identifier that exists only after interpolation and is therefore invisible to an anchored pattern.

## 2026-08-26 — review-plan — phase-5 plan (round 2, approved, 0 blocking)

- **Step 1's larger-or-smaller dichotomy has a real gap, though the operative stop condition does not. (Items 1 and 4, advisory.)** The mismatch rule maps every deviation to one of two causes by COUNT: a larger reddened set means an assertion outside the eight now depends on the shift, and a smaller set means the advance is not firing on the path the gate exercises. It misses a third cause: a larger count can also come from a plain code defect unrelated to the index model, an exception or a knock-on failure in the same Playwright session. An implementer hitting that would misdiagnose a bug as a model problem and route it to a plan re-review instead of fixing the code. **The control itself is safe**, because the governing instruction is an IDENTITY check, "if the reddened set is not those eight, stop", not a count check, and it halts correctly whatever the cause, including the same-count-wrong-identity case that the ninth assertion separately guards. Only the accompanying causal explanation is incomplete.

- **Step 2 may over-declare `src/app/_frontend/reader.tsx`. (Item 11, advisory.)** Step 2 states "The two hook points are step 1's: the click removes the row in `apply`'s final `else`, the swipe removes it in `finishExit`", attributing both production hook points to step 1. Its own body then describes no further `reader.tsx` change, only the marked-versus-selected clarification and the gate and context requirements, yet its `Files touched:` still lists `reader.tsx` beside the gate. If step 1 finishes the mechanism, step 2 touching only the gate would be accurate, matching step 3's pattern. Over-declaring costs far less than the under-declaring round 1 fixed, so this is advisory. — related to the 2026-08-26 phase-4 round 1 entry on step 3's `Files touched:` implying a mechanism the plan never specified; both are the declared set and the prose disagreeing about what a step actually does.

## 2026-08-26 — implement-plan — phase-5 step 1 (two judgment calls resolved from the documents)

- **The advance is unconditional, so `mark-read` with no prior selection now CREATES one. (Advisory.)** `src/app/_frontend/reader.tsx`, `advanceSelectionPastRemoved`. Clicking the Mark read button while `selectedId` is `null` lands the selection on the row that followed the one removed. The spec's sentence is unconditional, saying `selectedId` moves to the item that followed the removed row, and the plan explicitly forbids inventing a "only advance if the marked row was selected" guard, so the implementer did not add one. Recorded because a reader who has never touched the keyboard now acquires a keyboard selection from a mouse click, which is a small surprise nobody has ruled on.

- **`doSave` also removes a row from `items` and does NOT advance. (Advisory.)** No AC, spec bullet or plan step names the save path, so it was left entirely alone and no comment was added about it. This is the correct call for phase 5's scope, and it leaves the product with two removers that behave differently: a manual read advances the selection, and a save does not. Worth a decision before the epic closes, since the asymmetry is invisible in the code and nothing asserts it either way.

## 2026-08-26 — review-code — phase 5 diff, commit b4544e0 (round 1)

- **The sheet path defers the removal and then drops the selection with it. (Rubric 1, advisory.)** `src/app/_frontend/reader.tsx`, the `pendingSheetRemovalRef` drain effect. Select a row with `j`, press `o`, press `m` (deferred, correctly no advance per AC 15), press Escape. The drain removes the row from `items`, `selectedId` still points at it, and the next `j` restarts from index 0. The gate's own AC 15 leg performs exactly this sequence and then asserts nothing about it, only waiting for the sheet to detach. AC 15 says the deferral behaves "exactly as today", so this is not an unmet AC; it is the same user-visible defect AC 13 names, surviving one door over.

- **The unconditional advance can drag the cursor BACKWARDS. (Rubric 1, advisory.)** Selection on row 8 via `j`, then a mouse click on Mark read on row 2: the selection jumps back to row 3 and the reader re-treads six rows. The spec sentence is unconditional and the no-guard decision is deliberate, and this log already carries the null-selection variant, where a click with no prior selection creates one. This is the same class and the more annoying of the two in a mixed keyboard and mouse session. **Worth a ruling before the epic closes.**

- **The `selDesc` comment claims a coverage it does not have. (Rubric 8, advisory.)** `scripts/gate-keyboard.mjs` says of the tolerant read: "The TOLERANT read of the same thing, used by every block this phase added." The AC 13 block was added by this phase and uses the bare, throwing `activeDesc()` twice. Harm today is nil, and precisely so: `page.$eval` throws immediately rather than waiting, and two pre-existing bare reads earlier in the file would already have killed the run before either new one is reached. It becomes a live crash-instead-of-report the moment those earlier assertions move or are made tolerant.

- **AC 15's twin is not "beside the AC 13 assertions" as AC 15 words it. (Rubric 2, advisory.)** The twin sits at the end of the file on the third fixture feed. The substance of AC 15 is met and the Execution log gives a sound reason for the move, namely that placing an `o`/`m`/`Escape` mid-chain would have perturbed the eight index-keyed assertions before step 5 rewrote them. Recorded because the AC text and the file now disagree about location, and the AC text is what the next phase reads.

- **The AC 14 button leg's scope click has no positive confirmation. (Rubric 6, advisory.)** After `page.goto(reader)` the unscoped list already renders river and triage rows, so the `waitForSelector('[data-testid="unread-item"]')` resolves whether or not the feed-row click landed, with a `sleep(400)` as the only synchronisation. If the click misses, `advIds` is populated from the unscoped list and every assertion in the block still passes while testing a different feed. Nothing downstream breaks today only because the block is last. Asserting `advIds.length === 5`, or that the rendered ids belong to the advance feed, would make the scope a checked precondition rather than a timing assumption.

- **"index N" in the eight rewritten messages means the `riverIds` subscript, not the visible index. (Rubric 7, advisory.)** After the advance, visible index k is `riverIds[k + 1]`, so "selection at index 16" describes a selection sitting at visible index 15. The convention is stated in the block comment and every message's number matches its predicate's subscript, which is the property that matters and which the reviewer verified one by one. Flagged because a reader landing on the assertion without the comment reads it as a position on screen.

- **The pre-existing sheet block carries eighteen unbounded `article-sheet` reads and waits. (Rubric 6, advisory.)** Out of phase 5's scope and deliberately untouched. They are the reason a mutation run dies before its summary if it perturbs anything above them, which is how this phase's own crash was masked until mutation testing exposed it.

## 2026-08-26 — review-code — phase 5 fix diff, commit 4f6cca7 (round 2)

- **The rewritten JSDoc's "known ones" list omits `loadUnread`, the most frequent remover of all. (Rubric 8, advisory.)** `grep -n "setItems(" src/app/_frontend/reader.tsx` returns eight call sites, two of them rollback restores. Of the six that can drop a row, the list names five and omits `loadUnread`'s `setItems(fresh)`, which replaces the list wholesale on every poll and can drop any row the server no longer reports. The omission is inconsistent by the list's own standard, since `markAllInScope` IS included and excused for being a wholesale replace, which is word for word `loadUnread`'s situation. Advisory rather than blocking because the paragraph no longer claims completeness: it says not to read the pair as proof a third remover cannot exist, and tells the reader to grep. That was the harmful part and it is gone.

- **The history guard trades a visible regression for an invisible residue, and its comment names only half. (Rubric 1, advisory.)** The guard returns BEFORE the removal happens, so in the same race the row still leaves `items` and `selectedId` is left pointing at it. Cursor on row X, swipe X, switch to Recently Read before the mark settles, switch back: the cursor dangles on a removed id and the next `j` restarts at index 0. The trade is the right one, since a blanked highlight the reader can see is worse than a stale id that `onKey`'s `cur < 0` already absorbs, and the comment is honest that doing nothing is what the code did before the advance existed. It just does not say that doing nothing leaves the unread cursor dangling, which is what somebody debugging that restart will want to find there.

- **Clearing the batch Set during render is destructive where the mirrors beside it are idempotent. (Rubric 1, advisory.)** `itemsRef`, `visibleItemsRef` and `viewRef` are idempotent assignments, so a discarded or doubled render pass costs nothing. `pendingAdvanceRemovalsRef.current.clear()` destroys information that cannot be recomputed, so it is safe only under the invariant "a render implies every queued removal is reflected in the mirror". That holds everywhere reachable today, since `grep` finds no `startTransition`, `useDeferredValue` or `useTransition` in `reader.tsx`. The residual hole is a lane split: a timer-driven `finishExit` followed by a discrete click removal inside a one-macrotask window renders the sync-lane update first, clearing the Set while the timer's removal is unreflected. Pruning the Set to ids still present in `visibleItems`, rather than clearing it, would not depend on the invariant at all.

- **Two links of the exhaustion chain are timed rather than observed. (Rubric 6, advisory.)** Every other removal in the new edge block waits on a bounded detach and reds by name. Two middle marks use a bare `press('m')` followed by `sleep(400)`. On a slow run a mark that has not applied leaves the cursor where it was, the next `m` re-marks the same row, `mark`'s in-flight guard swallows it, and the chain arrives one row short. That reds a precondition rather than an assertion under test, so it fails safe and prints both numbers. Recorded because this block is the ONLY coverage those two branches have, and a flake there reads as a product failure to whoever sees it next.

## 2026-08-26 — review-code — phase 5 fix diff, commit e61c296 (round 3)

- **The batch set's WIRING is the half the extraction cannot reach, and one line at the call site still reintroduces the regression. (Rubric 6, advisory.)** The module now owns the arithmetic and has 13 cases. The caller still owns three things it cannot see: `pendingAdvanceRemovalsRef` itself, the `goneThisBatch.add(removedId)` before the call, and the `clear()` during render. Replace the third argument with `new Set([removedId])` and **all 1127 tests and all 83 gate assertions stay green**, with the batch regression back in full, because the unit tests build their own sets and no gate leg produces two removals in one flush. **Deliberately not blocked on, and the reasoning is the point:** the part that was wrong twice is the arithmetic, and that now has an oracle. What remains is plumbing whose only faithful test is the two-swipe browser leg that was refused for a good reason, since a browser assertion that cannot prove the two calls batched is indistinguishable from the untested state. No component-test harness for `reader.tsx` exists today, and building one for a route component of that size to cover one `add` call is not proportionate. Closing it structurally, by having `decideSelectionAdvance` record `removedId` into the set it is handed, would leave nothing separate to delete.

- **Two new unbounded clicks in a block whose own comment declares the opposite rule. (Rubric 6, advisory, fixed in the same round.)** The N1 leg's `nav-recently-read` and `feed-row-all` clicks carried no timeout and no catch, while every other read this phase added is bounded. Both testids exist today so there was no live risk, but a rename would make Playwright wait its 30 second default and throw, killing the run before its summary. That is the crash-instead-of-report shape this phase logged four times and swept for, reappearing in the last block it added.

## 2026-08-26 — review-code — phase 5, the B1 fix (round 4, CONVERGED, 0 blocking)

- **The pin's message says "below" while one of the two assertions it vouches for is above it. (Rubric 6, advisory, fixed in the same round.)** The ordering is forced and correct: the history read must happen while Recently Read is on screen, and the pin must happen after the All click. Only the word was wrong. It under-claims rather than over-claims, which is the safe direction, but it tells someone triaging a red pin that the green assertion beside it is outside the pin's scope when it is equally unvouched.

- **Two of `otpLogin`'s four failures absorb a swallowed step and then assert that step succeeded. (Rubric 6, advisory, deliberately NOT fixed.)** The `goto`, the email fill and the "Email me a code" click are all caught, so all three land in one failure whose message appends "so no sign-in code was ever requested". That inference is true for a failed goto or fill and false if the click landed and mail was sent but the code form failed to render. The same shape appears at the other end, where a swallowed "Sign in" click reports as "the code was submitted but the reader never loaded". Both name their symptom correctly and only the appended clause can mislead, and **the split that mattered is right**: "no code arrived" versus "the code arrived but the form vanished" are genuinely distinct, and the second is the one the real failure hit.

- **One recorded reason for keeping the 4 second OTP budget was factually wrong. (Rubric 8, advisory, fixed in the same round.)** The header said "A longer window would slow all three logins on every clean run". The loop exits on the first poll that finds the code and sleeps only when it does not, so a clean run pays at most one 400ms interval whatever the budget is. A longer window costs nothing on a clean run and is paid only on the failure path. **The conclusion still stands on its other leg**, which is sound: Mailpit is local, the observed failure had the code form vanish while the code had already arrived, and no amount of extra polling reaches that. Corrected because a false cost argument is what a future reader inherits and reuses.

## 2026-08-26 — review-plan — phase-6 read-row retirement plan (round 1)

- **`ReaderItemList.tsx` is in step 6's declared set without a stated reason, and it is a SHARED component. (Rubric 11, advisory.)** `docs/plans/riverbed-reading-experience/phase-6-read-row-retirement.md`, step 6 `Files touched:`. `reader.tsx` already holds `scrollRef` (the outer container, `ReaderItemList.tsx:152`), the grid's inner container already carries `data-testid="grid"` (`ReaderItemList.tsx:174`) and each card `data-testid="grid-card"`, so the measured-anchor compensation can query all of them from `reader.tsx` without touching the shared component. `ReaderItemList.tsx` is imported by `demo.tsx:17`, so an edit there for reader-only retirement logic reaches `/demo`. Either justify the edit explicitly or drop the file from the declared set.

- **The coarse shared interval has no stated gating or cleanup. (Rubric 8, advisory, hardening.)** `reader.tsx:2199-2201`'s outbox poller is the established local pattern for exactly this shape: a `useEffect` gated on `view`, with `clearInterval` on cleanup. Step 2 proposes a new coarse shared interval and references neither that pattern nor any mode/view scoping nor an unmount teardown. React's own effect cleanup makes a visible defect unlikely, but the plan states no stance and the repo already has the idiom.

- **`ReaderItemList.tsx:63`'s own doc comment misdescribes `rowRef`, and an implementer trusting it would be misled. (Rubric 10, advisory.)** The comment reads "The virtualizer's `measureElement`, which returns a cleanup in React 19". The actual wiring at `reader.tsx:3926-3930` is the auto-mark `IntersectionObserver`'s `observe`/`unobserve`, not `virtualizer.measureElement`. `grep -rn measureElement src/` finds only comments, so **the plan's own claim that "there is no `measureElement`" is CORRECT** and step 2's exact-arithmetic premise holds. Recorded because the stale comment sits directly on the ref the retirement pass will reason about.

- **Step 6 bundles four things into one step and one gate. (Rubric 9, advisory.)** The grid predicate, the prefix-truncation rule, the measured-anchor compensation, and the full gate case (unequal-summary fixture, stranded unread card, three assertions) all land in step 6. Splitting the mechanism from its gate case would make the prefix rule verifiable in isolation, which matters because the plan's own Risks section names "remove all eligible, count is a multiple" as the wrong implementation a naive gate still passes.

- **No generation-counter guard is specified for retirement's two independent triggers. (Rubric 8, advisory, hardening.)** `reader.tsx` already carries the `listGenRef`/`genAtApply` idiom for exactly this class of stale-computation race, at `2743-2746`, `2815`, `3121` and `3145`. Step 2 gives retirement two triggers, the virtualizer range change and the coarse interval, and states no guard between them. Two overlapping passes could each compute and apply a `scrollTop` compensation for rows the other already removed, double-counting the offset. Blast radius is visual jitter that self-corrects on the next scroll, which is why it is advisory, but the codebase has the idiom and the plan does not invoke it.

## 2026-08-26 — review-plan — phase-6 read-row retirement plan (round 2)

- **Step 2's sheet-pause ordering names the wrong ref direction, and the ordering guarantee itself rests on an unstated mechanism. (Rubric 2 and rubric 1, advisory.)** `docs/plans/riverbed-reading-experience/phase-6-read-row-retirement.md`, step 2. The plan says the restore effect "writes `scrollTopAtOpenRef.current` synchronously and again inside one `requestAnimationFrame`". The effect at `reader.tsx:3416-3425` does `list.scrollTop = scrollTopAtOpenRef.current`, so it READS that ref and WRITES `list.scrollTop`; nothing in it ever assigns to `scrollTopAtOpenRef.current`. The plan's third claim checked out exactly: `scrollTopAtOpenRef` has a single write site in `openArticle` and a single read site in that effect. The weaker half is the guarantee "the post-close pass is requested from a frame AFTER that one": a nested `requestAnimationFrame` guarantees the next frame, while a second same-commit `useEffect` calling `requestAnimationFrame` directly runs in the SAME frame, ordered only by React's effect-declaration order, which the plan does not pin. Not provably reversed, so advisory. — possible regression of the 2026-08-26 review-code phase-4 entry on `src/components/ui/sidebar.tsx`'s "THIS RUNS FIRST, AND `onCloseAutoFocus` RUNS AFTER IT" comment, which is the same shape: a stated ordering that no assertion can falsify and whose mechanism was never pinned.

- **`autoReadSettledAtRef` reintroduces the orphaned-entry shape `optimisticMutation.ts` already documents. (Rubric 8, advisory, hardening.)** The plan claims the map is "bounded to this session's live auto-reads", which holds only for the two paths it wires: the single-item `'unread' | 'undo'` delete, and the retirement pass deleting what it retires. A row leaving `visibleItems` by any third path leaves its stamp orphaned for the session, including `markAllInScope`, a scope or feed change reloading through `loadUnread`, and any other bulk `setItems` replacement. `optimisticMutation.ts`'s own `size()` comment already warns about exactly this for its pending-call registry: "an ORPHANED entry has no behavioral signature at all... A reading session marks thousands of items, so an entry that outlives its chain is an unbounded map." Memory only, not correctness on its own, which is why it is separate from round 2's blocking `markAllInScope` finding.

## 2026-08-26 — review-spec — opml-import-reused-tally.md (round 1) — 7 advisories
- The spec violates its own no-em-dash constraint: `docs/specs/opml-import-reused-tally.md` lines 419-421 (the Approval log) carry six em dashes, and the document carries seven total, also contrary to the global CLAUDE.md rule.
- AC 3's regex guard `^[^/*]*\breused\b` (`docs/specs/opml-import-reused-tally.md` AC 3) is evadable by any executable line containing a slash or asterisk before the identifier; pair it with a direct check that `reader.tsx` no longer contains the literal string "already subscribed", the claim actually being retired.
- AC 7 (`docs/specs/opml-import-reused-tally.md`) has no positive "the toast was found" half: `/import complete/i` and NOT `/already subscribed/i` both pass on empty selector text. Require the assertion to fail when no settled import toast is located.
- AC 4 (`docs/specs/opml-import-reused-tally.md`) names "the RVBD-89 branch," which does not exist locally or on origin; the lane is `RVBD-4-feeds-and-polling`. State which branch this lands on.
- FR-3/FR-4 (`docs/specs/opml-import-reused-tally.md`) do not pin the empty-OPML and all-skipped copy variants (`{0,0,0}` and `{0,0,skipped}`), though AC 2 claims to pin exact copy character for character.
- AC 8's walkthrough (`docs/specs/opml-import-reused-tally.md`) proves the new gate assertion fails under mutation but has no step confirming the rest of the suite would have missed it, so "nothing else in the suite may be relied on to catch it" is asserted, not checked.
- The spec anchors on "at its line 32" (`docs/specs/opml-import-reused-tally.md` AC 1) as a forward-looking reference; the repo convention is to cite file and symbol, since a line number rots silently.

## 2026-08-26 — review-spec — opml-import-reused-tally.md (round 1) — 6 blocking (full text presented to Nick, not duplicated here; see the spec's Open questions section and the round's Review log line)

## 2026-08-26 — review-spec — decode-entities-corrections.md (round 1) — 7 advisories
- AC 2's oracle (`docs/specs/decode-entities-corrections.md` AC 2) exits 0 today, before any fix, since `grep -n "s.replace(/&" src/lib/textDecode.ts` matches the current unfixed pattern too; a mechanical alternative (`grep -c` on the tightened alternation) is available and stronger.
- AC 4 and AC 8 (`docs/specs/decode-entities-corrections.md`) cite the 154-test baseline as "AC 13's 154"; it is recorded in AC 10. Two cross-references need fixing.
- AC 13 (`docs/specs/decode-entities-corrections.md`) names three grep commands and records output for only one; the other two conclusions are correct but unrecorded, weaker than the file's neighbouring criteria.
- AC 12's "Recorded (pre-fix)" block (`docs/specs/decode-entities-corrections.md`) is a curated excerpt presented as raw output; the real `grep -rn "nbsp" src` emits 16 lines including `articleToMarkdown.ts` sites, omitted with no ellipsis marker, working against AC 13's own argument that those sites are ruled out.
- The em-dash constraint does not say what happens to em-dashes already inside the two comments this change rewrites (`src/lib/opmlExport.ts` and `src/lib/opml.test.ts:239` both carry one); the spec's own single em-dash is a correct verbatim quote of an existing describe-block name.
- AC 3's exhaustive sweep (`docs/specs/decode-entities-corrections.md`) covers only 1-3 character numeric bodies inside a bare `&#body;` string; no regression found, but the criterion should state the bound rather than imply exhaustiveness over all inputs.
- No AC exercises the `cleanExcerpt` inheritance path for the nbsp fix (FR-1.5); one assertion in the new nbsp test, routed through `cleanExcerpt` instead of `decodeEntities` directly, would close it.

## 2026-08-26 — review-spec — decode-entities-corrections.md (round 1) — 5 blocking (full text presented to Nick, not duplicated here; see the spec's Open questions section and the round's Review log line)

## 2026-08-26 — review-spec — opml-import-reused-tally.md (round 2) — 6 new advisories (7 round-1 advisories re-confirmed unchanged, not re-logged)
- The redraw caveat's pronoun lost its antecedent in the redesign: `docs/specs/opml-import-reused-tally.md` FR-4 row 4 now reads "Import complete: 1 skipped. Refresh to see them.", where "them" grammatically attaches to the skipped rows rather than the (now absent) added feeds; the `{3,0,0}`+redrawFailed combination yields "Import complete. Refresh to see them." with no antecedent at all. Cheaper to fix before AC 2 freezes it as an exact-string test.
- Prose rot in three untouched sections: the Performance FR still describes "replacing an inline array build with an equivalent one" though FR-3 now says no array/segment-list is built; the API FR still says the fix changes "how one already-fetched number is rendered" though two numbers are now dropped; Problem/Goal still describes the work as removing only the "already subscribed" claim with no mention the added count also goes.
- The Approval log (`docs/specs/opml-import-reused-tally.md`) was not re-dated after a material post-approval redesign; all three gate lines still read 2026-08-26 and predate a rewrite of the ACs, copy tables, and one user story.
- Maintainer story 2 ("the single-feed and OPML paths state the same rule") is only half-proven: AC 10's grep checks for the "not a per-user subscription record" phrase but never checks for the required cross-reference to `runAddFeed`.
- The spec's own advisory summary (Open questions) is stale: it says "7 em dashes, 6 in the Approval log" but the count is now 9, since the new Review log line added two more.
- The `daringfireball.net` fixture swap (AC 7) trades one live fetch for three (page URL fails, `fetchAndDiscover` runs, then the discovered URL fetches), a bounded but real risk increase to the OPML gate section's reliability, already accepted since `p1` exercises the identical path elsewhere in the file.

## 2026-08-26 — review-spec — opml-import-reused-tally.md (round 2) — 3 blocking (full text presented to Nick, not duplicated here; see the spec's Open questions section and the round's Review log line)

## 2026-08-26 — review-spec — decode-entities-corrections.md (round 2) — 6 new advisories (7 round-1 advisories re-confirmed unchanged, not re-logged)
- AC 8's test-3 oracle (`docs/specs/decode-entities-corrections.md`) records no pre-fix baseline for `pnpm vitest run src/lib/opml.test.ts`, unlike its sibling oracle for tests 1 and 2; the real starting count is 42.
- The infrastructure marker was inserted mid-sentence in AC 14 and AC 17 (`docs/specs/decode-entities-corrections.md`), breaking the prose into two fragments around a dropped-in italic line, with stray double blank lines on AC 5, AC 6, AC 14, AC 16 and AC 17 from the same edit.
- The maintainer story about `NAMED_ENTITIES` agreeing with the HTML spec "for every entry it contains" cites AC 5 and AC 6, but AC 5 proves only `nbsp` and AC 6 proves only that nothing else changed; all 16 entries were hand-verified correct, so this is citation strength, not a defect.
- The Review log's closing claim ("no reference to 1,099 survives anywhere in this spec") is falsified by its own grep, which returns 2 hits inside that same paragraph; the requirements themselves are consistently 1100.
- The Approval log was not updated after AC 8, AC 9, AC 12 and AC 15 changed materially, including a new required test and a moved suite target; it still asserts gate 2 was approved "on the first round, no adjustments."
- FR-6.2 names only the OPML export path as the compensating control for C0/surrogate code points; the import path (`parseOpml` → `addFeedForUser` → `Subscriptions`/`Folders`) has no equivalent strip and a well-formed `&#0;` in an `xmlUrl` still reaches it unchanged.

## 2026-08-26 — review-spec — decode-entities-corrections.md (round 2) — 4 blocking (full text presented to Nick, not duplicated here; see the spec's Open questions section and the round's Review log line)

## 2026-08-26 — review-spec — decode-entities-corrections.md (round 3) — 6 new advisories (13 prior advisories re-confirmed unchanged, not re-logged)
- AC 10's new folder-gate assertion (`docs/specs/decode-entities-corrections.md`) is unfalsifiable in isolation (`undefined?.trim()` is also falsy), saved only by the neighbouring assertion pinning the value exists and is U+00A0; the "Its limits" paragraph doesn't name this dependency, and AC 9 explicitly exempts it from mutation testing.
- AC 10's claim that the characterization block "holds no entity assertions" is imprecise; two of its five existing tests reason explicitly about decodeEntities in negative form. The conclusion (test 3 belongs in the entity block) is still right.
- Test 3's negative control (`&amp;amp;` still decodes) duplicates an existing parameterised test row a few lines above it in the entity-decoding block; harmless, worth knowing.
- The header-comment quote in AC 10 silently substitutes a comma for the source's em-dash, while the same spec preserves an em-dash verbatim elsewhere when quoting a describe-block name; inconsistent quotation convention.
- The round-1 log row for B3 is stale in the present tense, describing the pre-widening `grep -rn "textDecode.ts:12"` oracle that round 2 superseded; a reader scanning for the current requirement finds the old one first.
- Round-2 advisories remain open, consistent with C3, not new: AC 8 test-3's oracle still has no recorded baseline; AC 14/AC 17 still carry a mid-sentence infrastructure-marker splice; the NAMED_ENTITIES maintainer story is still over-cited to AC 5/AC 6; the Approval log still asserts no adjustments after three rounds of AC edits; FR-6.2 still names only the export path as the compensating control.

## 2026-08-26 — review-spec — decode-entities-corrections.md (round 3) — 1 blocking (full text presented to Nick, not duplicated here; see the spec's Open questions section and the round's Review log line)

## 2026-08-26 — review-spec — decode-entities-corrections.md (round 4) — 4 new advisories (19 prior advisories re-confirmed unchanged, not re-logged)
- FR-2's (`docs/specs/decode-entities-corrections.md`) backfill conclusion rests on a feeds-only production scan, but FR-2's own field table names a fourth field, `folders.name`, that the scan never touched and defect 1 can reach via an interior malformed reference (`"Tech&#12a;News"` survives its `entry.folder?.trim()` gate). The reviewer ran the missing scan (4 folders, 0 corrupted) and the conclusion holds; paste the numbers in.
- The recorded production command block shows a `.find(...).toArray()` call but reports two summary lines that command cannot emit; not re-runnable as printed, same curated-output pattern as round 1's AC 12 advisory, more consequential here since it's FR-1.4's load-bearing measurement.
- The "defect 1 has corrupted nothing in production" claim has no stated validity window; it is true as of a single 2026-08-26 read, but the old decoder stays deployed until this fix ships, so a new OPML import in that window could still corrupt a row.
- Advisories from rounds 1 through 3 remain open, consistent with C3: AC 8 test-3's oracle still has no recorded baseline; AC 14/AC 17 still carry a mid-sentence infrastructure-marker splice; the NAMED_ENTITIES maintainer story is still over-cited; AC 10's folder-gate assertion is still unfalsifiable in isolation; FR-6.2 still names only the export path; the Approval log still asserts no adjustments after four review rounds.

## 2026-08-26 — review-spec — decode-entities-corrections.md (round 4) — 1 blocking, bookkeeping only (full text presented to Nick, not duplicated here; see the spec's Open questions section and the round's Review log line)

## 2026-08-26 — review-spec — decode-entities-corrections.md (round 5) — 1 new advisory, 0 blocking, APPROVED
- The in-document round tally (`docs/specs/decode-entities-corrections.md` Open questions, "review-spec rounds 1 to 4 raised 5, 4, 1 and 1 blocking findings respectively") is a recurring staleness liability, having already gone stale once (the B11 deletion would have left "rounds 1, 2 and 3" behind if uncaught); the Review log is the authoritative record and updates naturally, so the tally sentence is redundant risk. Not worth its own round.

## 2026-08-26 — review-spec — decode-entities-corrections.md (round 5) — 24 total advisories across 5 rounds remain recorded and unapplied per C3

## 2026-08-26 — review-spec — opml-import-reused-tally.md (round 3) — 2 new advisories (13 prior advisories re-confirmed unchanged, not re-logged)
- The spec's own advisory summary (`docs/specs/opml-import-reused-tally.md` Open questions) is stale again: it says "7 em dashes, 6 in the Approval log" but the real count is now 11, since the Review log has gained two more lines carrying two each.
- AC 7 (`docs/specs/opml-import-reused-tally.md`) has grown into a design document, roughly fifty lines carrying a fixture rationale, a placement decision, a sampling interval, a deadline, a selector decision and two rejected alternatives; the reasoning is sound but a criterion should state the check and defer the mechanism to a functional requirement. Presentation, not correctness.

## 2026-08-26 — review-spec — opml-import-reused-tally.md (round 3) — 3 blocking (full text presented to Nick, not duplicated here; see the spec's Open questions section and the round's Review log line)

## 2026-08-26 — review-spec — opml-import-reused-tally.md (round 4) — 4 new advisories (15 prior advisories re-confirmed unchanged, not re-logged)
- AC 11's `grep -c` (`docs/specs/opml-import-reused-tally.md`) counts bare `IMPORT_TOAST_CLASS` occurrences, but FR-5's mandated comment (mirroring the RVBD-79 precedent, which names its constant in prose) will very likely add a fifth match, failing the count of 4 for a reason unrelated to the requirement. Count `className: IMPORT_TOAST_CLASS` instead.
- AC 7 misdescribes the `addViaDialog` precedent it invokes: that function's evaluate returns dialog visibility and toast type only, reading text separately after the loop, while this spec's design (better) captures text inside the same evaluate. Correct the description so an implementer copying `addViaDialog` verbatim doesn't drop `textContent` from the evaluate.
- Replacing the section's `waitForFunction` costs diagnosis latency: a hung dialog today throws at 10000ms, but under the new loop structure the same failure surfaces only after the full 200000ms capture window. Correctness unaffected; worth one sentence in AC 7.
- The spec's own advisory summary is now badly stale (still "7 em dashes, 6 in the Approval log"); the real count is 13, three rounds of drift.

## 2026-08-26 — review-spec — opml-import-reused-tally.md (round 4) — 1 blocking, recurring pattern flagged (full text presented to Nick, not duplicated here; see the spec's Open questions section and the round's Review log line)

## 2026-08-26 — review-spec — opml-import-reused-tally.md (round 5) — 2 new advisories, 0 blocking, APPROVED
- `docs/specs/opml-import-reused-tally.md`'s In scope bullet 4 ("confined to its existing OPML section") is slightly tighter than AC 7 needs: AC 7 requires transcribing the marker selector "per the rule already stated in that file's header for the add axis," and that header/constant lives ~386 lines above the OPML section, outside the stated confinement. AC 7's authorization clause covers it; only the location qualifier doesn't.
- The spec's own em-dash self-report has drifted to nearly double: still says "7 em dashes, 6 in the Approval log," real count is 15.
- Two carried advisories flagged by the reviewer as cheap to close before implementation despite being non-blocking: the dangling "them" pronoun in `Import complete: 1 skipped. Refresh to see them.` (no antecedent once the added-count is dropped), and AC 11's `grep -c` counting raw `IMPORT_TOAST_CLASS` occurrences rather than `className:` occurrences, which will over-count once FR-5's mirrored comment names the constant in prose.

## 2026-08-26 — review-spec — opml-import-reused-tally.md (round 5) — 21 total advisories across 5 rounds remain recorded and unapplied per C3

## 2026-08-26 — review-spec — poll-cycle-per-feed-jitter.md (round 1) — 12 advisories
- AC 5's second grep (`docs/specs/poll-cycle-per-feed-jitter.md`) already passes today (`grep -c "const now = new Date()" src/lib/pollFeeds.ts` returns 2 unmodified) and is evadeable by `const t = now.valueOf()`; the spec is honest this is a shape check paired with AC 6/7, so noted rather than blocked.
- AC 8's "differ by exactly 45 minutes" (`docs/specs/poll-cycle-per-feed-jitter.md`) holds only under a frozen clock; if its fixture advances `vi.setSystemTime` like AC 6's, the difference is 45 minutes plus elapsed time. State the fixture must hold the clock still.
- AC 6 (`docs/specs/poll-cycle-per-feed-jitter.md`) requires three ids sharing bucket 0 but names none; `feed-1, feed-4, feed-9, feed-11, feed-20` are the bucket-0 ids among `feed-1..feed-20`.
- AC 2 (`docs/specs/poll-cycle-per-feed-jitter.md`) cites a recorded output line ("repeat call equal: true") that does not appear in its own output block, though the property holds.
- AC 2's oracle command (`docs/specs/poll-cycle-per-feed-jitter.md`) is elided (`node -e '…pollJitterMinutes…'`) and not re-runnable as written.
- AC 11's oracle (`docs/specs/poll-cycle-per-feed-jitter.md`) requires invoking "the exported `defaultValue` function directly" but its code block defines it as an inline arrow inside the field config; say it must be extracted and exported.
- The recorded baseline (`docs/specs/poll-cycle-per-feed-jitter.md`) mis-cites `scripts/gate-poll.mjs`'s criterion as AC 13; it is AC 14 (AC 13 is `addFeedForUser`).
- FR-F1 (`docs/specs/poll-cycle-per-feed-jitter.md`) is stated absolutely ("must occupy all four buckets") where AC 3 and AC 16 scope it to populations of 60+; add the population floor to FR-F1.
- AC 17's oracle (`docs/specs/poll-cycle-per-feed-jitter.md`) permits zero growth ("at least 1097 tests") though its own heading and the Constraints require growth; should read `&gt; 1097` tests and `75` files.
- AC 2 (`docs/specs/poll-cycle-per-feed-jitter.md`) claims all four jitter properties are "each asserted separately below," but quantisation to 15 minutes has no separate assertion, only implied by the literal tables.
- `hashBucket` (`docs/specs/poll-cycle-per-feed-jitter.md` FR-A1) has no stated guard for `buckets &lt;= 0`, which returns `NaN`; not currently reachable from `pollJitterMinutes`, but the helper is specified as a shared public function with no precondition.
- AC 14 (`docs/specs/poll-cycle-per-feed-jitter.md`) cites `gate-poll.mjs` line 203; accurate today but violates the repo's own cite-symbol-not-line convention.

## 2026-08-26 — review-spec — poll-cycle-per-feed-jitter.md (round 1) — 6 blocking (full text presented to Nick, not duplicated here; see the spec's Open questions section and the round's Review log line)

## 2026-08-26 — review-spec — poll-cycle-per-feed-jitter.md (round 2) — 6 new advisories (12 round-1 advisories re-confirmed unchanged, not re-logged)
- The Open questions section (`docs/specs/poll-cycle-per-feed-jitter.md`) still lists all six round-1 findings as open and "pending Nick's decision," though the Review log two pages later says all six are resolved; only B4 ever needed Nick and its decision is recorded inline.
- FR-A4 says "It must satisfy four properties" and then lists five (the new cap-agnostic bullet); AC 2 correctly says five.
- AC 2's canonical-URL table has five rows but only three are used across AC 11 and AC 13; the other two (theverge.com, blog.example.com) are unreferenced.
- AC 8's oracle 2 cites "(recorded run: `feed-2 1440m -> +45m`)," but no recorded block in the spec contains that line; the value is correct, only the citation is to a record that doesn't exist.
- The Approval log's gate-2 line still reads "Approved on the first round, no adjustments" though AC 3, 8, 11, 13, 14, 15 and 16 have been materially rewritten since.
- AC 14 attributes the daily-cap assertion's survival to "AC 2's fifth property" (cap-agnostic) when the clamp in FR-A7 is what actually makes it hold; attribution muddle rather than error, both are named.

## 2026-08-26 — review-spec — poll-cycle-per-feed-jitter.md (round 2) — 1 blocking (full text presented to Nick, not duplicated here; see the spec's Open questions section and the round's Review log line)

## 2026-08-26 — review-spec — poll-cycle-per-feed-jitter.md (round 3) — 3 advisories, 0 blocking, APPROVED
- The Approval log (`docs/specs/poll-cycle-per-feed-jitter.md`) carries a residue of the retired cap framing: it says jitter is clamped "exactly as FR-A8 already protects the rate-limited branch," but under the rewritten FR-A8 that branch receives no jitter at all, so nothing is being clamped there and the analogy no longer holds.
- The Review log ends with two contradictory round-2 status lines (one says "addressed same day," another says "changes requested," the heading says "resolved"); keep one.
- The Review log says all 6 round-2 advisories were "deliberately not applied," but one was applied (the stale Open questions rewrite); the change itself is an improvement, only the bookkeeping line is wrong.

## 2026-08-26 — review-plan — decode-entities-corrections phase-1 + overview (round 1) — 1 blocking, 0 advisories
(No advisories this round; the round's one finding is BLOCKING and is presented to Nick directly, not duplicated here.)

## 2026-08-26 — review-plan — riverbed-opml-import-reused-tally phase-1 + overview (round 1) — 0 blocking, 3 advisories, APPROVED
- Phase-1 Step 5's "5a/5b" preamble anchors the section to rewrite at the `const OPML = ...` fixture, but 5b's instruction to edit the "no new live domain is fetched" comment sits above that anchor line; the anchor phrase technically excludes the very comment 5b requires changing. 5b's explicit instruction resolves it in practice.
- Phase-1 Step 4 writes no code and exists solely to assert AC 4/5/6 before the browser work starts; small enough that folding it into Step 3's or Step 5's gate list is a reasonable alternative, though standing alone is not incorrect.
- Phase-1 Step 1's "add `formatOpmlImportSummary` beside the `OpmlReport` type it already exports" doesn't specify before or after `OpmlReport` in file order; immaterial to any gate.

## 2026-08-26 — review-plan — riverbed-poll-cycle-jitter phase-1 + overview (round 1) — 0 blocking, 2 advisories, APPROVED
- Phase-1 Step 2 (`src/lib/pollJitter.ts`) has no verification subsection of its own, unlike Step 1's explicit "Verification, and why it is sufficient" block; its correctness is established only indirectly by Step 3's tests two steps later and by the phase's Verification checklist item 3.
- Phase-1 Step 1's "Why this extraction exists" paragraph claims `scripts/stagger-next-due.ts` records that "a `.mjs` version of it had to hand-copy the hostname test," but the actual file's comment (lines 43-47) states this as prescriptive rationale for a design choice, not a historical record of a real past `.mjs` version. Cosmetic only, feeds a new docblock in `src/lib/scheduleHash.ts`, not load-bearing for any gate or test.

## 2026-08-26 — review-plan — decode-entities-corrections phase-1 + overview (round 2) — no advisories raised

## 2026-08-26 — review-code — decode-entities-corrections phase-1, commit range ee159e4..fb1c587 (round 1) — no advisories raised, APPROVED

## 2026-08-26 — review-code — riverbed-opml-import-reused-tally phase-1, commit range ee159e4..d117aa7 (round 1) — 5 advisories, APPROVED
- `formatOpmlImportSummary`'s `redrawFailed` caveat ("Refresh to see them.") has a dangling pronoun once the added-count segment is dropped: nothing in the sentence names what "them" refers to, and with a skip present it reads as "refresh to see the skipped rows," the opposite of its intent. The implementation is faithful to the spec's pinned copy (AC 2, FR-3, FR-4); the defect is in the pinned copy itself and needs a spec amendment, not a code fix.
- The phase file's Execution log (step 6, third bullet) mischaracterizes its own deviation: it says it deviated from "the literal instruction to leave `MONGODB_URL` unset," but the cited instruction actually SET `MONGODB_URL` to the shared database, and the real (correct) deviation was replacing that shared value with an isolated lane database. The substantive evidence is self-consistent; only the description of what was deviated from is backwards.
- The spec's AC 6 (`docs/specs/opml-import-reused-tally.md`) still requires the stale baseline `72 files / 1097 tests`, while the phase file's own "Baseline correction" section correctly re-derives `75 files / at least 1115 tests`; the spec text was never updated to match, and the phase file's own restated number is already stale again after two later lane merges (now 76/1145).
- `scripts/gate-feeds-add.mjs`'s import sampling loop derives `dialogUp` the same way as the deleted `waitForFunction` it replaces: false both when the dialog closed and when the testid simply doesn't match (e.g. after a rename), so `importClosedAt` could read near-zero and pass silently under a rename. Unreachable today because the surrounding steps throw first if the dialog is absent; carried over from pre-existing code, not introduced by this diff.
- Step 6's first live `gate-feeds-add.mjs` run hit `reader direct POST /api/feeds still 403 (201)`, caused by `assignRoleOnCreate` auto-promoting the gate's first-registered user to admin on a brand-new, empty database. Diagnosed and confirmed as an environment artifact of this being a freshly isolated database, not a regression from this fix. — possible regression of the 2026-08-23 entry H4 (and its own prior chain back to riverbed-accounts-auth-privacy round 7's A3), same `assignRoleOnCreate` first-user-becomes-admin mechanism defeating a fixture's assumed non-admin role on a cold database.

## 2026-08-26 — review-code — riverbed-poll-cycle-jitter phase-1, commit range ee159e4..b8c982d (round 1) — 2 blocking, 4 advisories
- `scheduleHash.ts`'s docblock generalizes a Reddit-specific claim (the 36-feeds-into-72-slots collision estimate) to the shared helper, but that estimate is a property of the Reddit caller's population and slot count, not of `hashBucket` itself, which takes an arbitrary bucket count.
- A design comment justifies itself partly by naming a grep gate that currently checks for it, rather than by the durable reason the property exists; the grep gate can be edited or removed later without anyone noticing the comment's justification went with it.
- `hashBucket`/`jitterBucketCount` have no guard against `buckets` or `intervalMinutes` being `NaN`; currently unreachable from any real call site, so not a live bug, but worth a guard or a comment if a future caller passes unvalidated input.
- A ternary branch in `pollJitterMinutes` (the `buckets <= 1 ? 0 : ...` short-circuit) is partly redundant with what `hashBucket(seed, 1)` would already return, though keeping it explicit is arguably clearer than relying on that.

## 2026-08-26 — review-code — riverbed-poll-cycle-jitter phase-1, commit 2f58242 (round 2) — 1 blocking, 1 new advisory (2 round-1 blocking findings fixed; round-1's 4 advisories carried forward unchanged, not re-logged)
- `src/lib/scheduleHash.test.ts`'s docblock comment hard-coded "the whole 1145-test suite," a count measured in a different worktree with other lanes merged in; this branch's own suite was 1140 before the fix and 1141 after. The claim was true, the attached number was not this repository's own.

## 2026-08-26 — review-code — riverbed-poll-cycle-jitter phase-1, commit bb02e25 (round 3) — 0 blocking, 2 advisories, APPROVED (round 2's 1145 advisory fixed; round 1's 4 advisories carried forward unchanged, not re-logged)
- The Verification checklist's risk-table row ("the four files in the Files-touched lines above") and Step 4's instruction ("after this phase's one new test file the count should read 76 files") were not swept along with the round-2 fix's four other spots; the round-2 fix added a fifth source file and a second test file, so both are stale arithmetic. Neither is a live gate; both are recorded facts elsewhere in the same file (lines 449 and 540 at review time).

## 2026-08-26 — review-plan — riverbed-poll-cycle-jitter phase-2 (pass 1) — no advisories raised beyond the register-only item folded into the fix

## 2026-08-26 — review-plan — riverbed-poll-cycle-jitter phase-2 (pass 2, cap reached) — no advisories raised, APPROVED

## 2026-08-26 — review-code — riverbed-poll-cycle-jitter phase-2, commit range 61dc174..c087a65 (round 1) — 0 blocking, 5 advisories, APPROVED
- `src/lib/pollFeedsJitter.test.ts:183`'s new comment contains two em-dashes. Demoted from a literal rubric-5 BLOCKING reading to advisory: em-dashes in source comments are settled repo practice (193 files carry them at the base commit), and CLAUDE.md's ban scopes to produced copy (fixture text, admin labels, UI strings, client-facing writing), not code comments.
- `src/lib/pollFeeds.ts`'s new `const deferral` (and the rate-limited branch's `stampedAt`) compute unconditionally, including on the Reddit arm where the ternary discards the value; one wasted SHA-256 (or `Date.now()`) per Reddit feed per poll cycle. No functional impact, just avoidable work proportional to the Reddit population.
- The pre-existing comment above the normal-outcome `nextDueAt` ("`new Date()` rather than the cycle's `now`...") now describes only the Reddit arm below it, since the non-Reddit arm this diff touches no longer uses `new Date()` at all; a maintainer grepping for `new Date()` on the comment's strength could wrongly conclude the fresh-clock fix was reverted.
- The phase file's Step 4 opening line and Verification checklist item 4 both still say "four named tests" / "all four named tests," though Step 6 extended the file to six; the Step 6 Execution log entry in the same file explains the extension, so a top-to-bottom reader is not misled, but the stale count sits in a section a skimming reader might stop at.
- The spec's AC 10 part 1 still says the four Reddit files pass "with those files unedited," which this phase's own approved correction (documented in its "Spec correction owned by this phase" section) makes false for one of the four; the spec text itself was never updated to match. Flagging for phase 4's prose sweep.

## 2026-08-27 — review-code — phase 6 read-row retirement, 6a38b43..HEAD (round 1)

- **The grid pass commits the removal BEFORE its anchor bail-outs, so those paths remove cards with no compensation. (Rubric 1, advisory.)** `src/app/_frontend/reader.tsx`, `runGridRetirementPass`: the `flushSync` that removes the prefix precedes both `if (!anchorId) return` and `if (!anchorEl) return`. If the card scan breaks at `if (!el) break` at any index past 0, `candidates` is non-empty while `anchorId` is null, so cards are removed and `scrollTop` is never adjusted, which is exactly the jump AC 28 forbids, and silently. Reachability is narrow because the grid renders every item, but the fix is free: compute the bail before the flush.

- **`overflowAnchor: 'none'` reaches `/demo`, and nothing argues that side. (Rubric 1, advisory.)** `src/app/_frontend/reader/ReaderItemList.tsx`, the grid container. `demo.tsx` imports the component and removes items from above the viewport in four places with no compensation of its own. Where Chromium previously anchored the demo grid through a mark-all or a sheet-close removal, it now jumps by the removed rows' height. The comment argues only the reader's case, and the phase log calls it "a single style property". Either scope the property to the reader through a prop, or state the demo consequence where the property is set. **Recorded rather than fixed because the reader defect it closes is real and cross-engine**, and `/demo` is a marketing surface with no retirement, so the trade is deliberate rather than overlooked.

- **`decideListRetirement`'s distinguishing property has no unit case. (Rubric 6, advisory.)** `src/app/_frontend/readerRetirement.test.ts`. Every list case passes zero or one candidate, so a mutant that made `decideListRetirement` stop at the first ineligible row, meaning behave like the grid prefix, passes all eight. The behaviour is pinned only by block A of the browser gate. One mixed multi-candidate case would cost nothing and would move the pin from a 30 second browser dwell to a millisecond unit case.

- **`Math.max(1, Math.floor(columns))` is unreachable defensive code with no oracle. (Rubric 7, advisory.)** `src/app/_frontend/readerRetirement.ts`, `decideGridRetirement`. The only caller derives `columns` from a whitespace split of a laid-out `grid-template-columns`, which is always an integer of at least 1, so no case reaches 0 or a fraction. Either test it or drop it.

- **A failed `'unread'` or `'undo'` never restores the settle stamp its `apply` deleted. (Rubric 1, advisory.)** `src/app/_frontend/reader.tsx`, `mark`'s `rollback` restores `readAt` but not `autoReadSettledAtRef`. The row goes back to dimmed and then never retires for the rest of the mount. It fails SAFE, which is why it is advisory, but silently, and it is one more way the two pieces of read state can disagree, which is a risk the phase file already names.

- **`retirementSelectionHandoff` lacks the history-view guard its sibling carries. (Rubric 1, advisory.)** `src/app/_frontend/reader.tsx`: `advanceSelectionPastRemoved` opens with `if (viewRef.current === 'history') return` and the new handoff does not. It is currently unreachable only because `scrollRef.current` is null while Recently Read renders, so the safety rests on an implicit dependency on the render tree rather than on a stated rule.

- **A range-change pass writes `scrollTop` mid-fling. (Rubric 1, advisory.)** `src/app/_frontend/reader.tsx`: the pass is scheduled from the virtualizer's range change, which fires during momentum scrolling, and the pass then assigns `list.scrollTop`. On iOS Safari a programmatic `scrollTop` write cancels the fling. No gate drives touch momentum, so nothing in this repo would catch it. — related to the same engine gap as this phase's `overflow-anchor` finding: WebKit's scrolling behaviour is the axis no gate here observes.

- **A comment claims the list pass "performs no DOM read at all", and the same function reads `list.scrollTop`. (Rubric 8, advisory.)** `src/app/_frontend/reader.tsx`, `runRetirementPass`'s docblock against its own `const viewportTop = list.scrollTop`, which is a layout-forcing read, and its later write of the same property. The claim intends "no PER-ROW DOM read", which is true and is the property that matters; as written a reader inherits a stronger statement than the code supports.

- **A comment bounds the grid pass's cost by "the reading done in this scope rather than the length of the list", and the pass queries every rendered card. (Rubric 8, advisory.)** `src/app/_frontend/reader.tsx`, `runGridRetirementPass` builds `cardById` from `container.querySelectorAll('[data-item-id]')`, and the grid is not virtualized, so that part is O(list) every 5 seconds. It is not a LAYOUT read, which is presumably what the sentence means, but the sentence does not say so.

## 2026-08-27 — review-code — phase 6 read-row retirement, round 2 (2 blocking, both in the evidence rather than the product)

- **The epoch is never decremented on a failed `'unread'` or `'undo'`, and monotonic is the right choice rather than a gap to close. (Rubric 1, advisory.)** `src/app/_frontend/reader.tsx`: `mark`'s `rollback` restores `readAt` but does not undo the epoch bump, so a failed un-mark permanently refuses the stamp for whichever auto mark was in flight at that instant. The blast radius is exactly one mark, because `epochAtIssue` is captured per mark and every later mark reads the bumped value, so the row loses its retirement for the session and nothing else. It fails in the same safe direction as round 1's advisory about `rollback` not restoring the deleted stamp. **A decrement is not obviously safe**: it would reintroduce an accept path for a settle landing after the rollback, and the only thing making that unreachable today is the mutator's per-key serialization, which is a property of a different module. Recorded so the monotonic behaviour reads as chosen rather than as a known gap.

- **Block G's overlap argument rests on a layout clause that does not deliver what it is placed to deliver. (Rubric 8, advisory, fixed in the round that raised it.)** `scripts/gate-retirement.mjs`, block G part 1's header claimed "block F runs in GRID layout, where `runRetirementPass` returns early on `isGrid`, so not one list pass can run inside block F's window". The first half is literally true and the conclusion does not follow: `reader.tsx`'s branch is `if (isGrid) { runGridRetirementPass(list, viewportTop); return }`, so a GRID pass runs throughout block F and it does retire rows. What actually makes the overlap safe is the clause beside it: block F scopes to `gridFeed` and block G owns `undoFeed`, so block G's rows are not in `visibleItems` during block F's window. As written, a later edit giving the two blocks one feed would have read the paragraph as a licence.

- **The rejection of the simpler settle-stamp fix reaches the right conclusion by a thinner argument than it states. (Rubric 8, advisory.)** `src/app/_frontend/reader.tsx`, the comment justifying the per-item epoch over "refuse the stamp when the row is not read at settle time". Its named case (undo, then a MANUAL read, then the settle) does write a stamp under the simpler option, so the comment is not false. What it omits is that a manual read removes its own row in every branch except the deferred-sheet one, and that branch removes it on close, so the stamp would be orphaned rather than acted on. **The case that actually breaks the simpler option needs no manual read**: auto mark 1 held, undo, auto mark 2 issued so `readAt` is truthy again, then mark 1 settles. The simpler option stamps at mark 1's settle, starting the dwell for a read whose own server write has not landed, which defeats clarification 1 by up to a full round trip. The choice is right and only the argument is thin.
## 2026-08-27 — review-plan — riverbed-poll-cycle-jitter phase-3 (round 1) — 2 blocking, 2 advisories
- Steps 1-4 (unlike Steps 5-6) fold their gate into the closing Verification checklist rather than ending each step with its own inline command/expected-result pair. Matches the pattern already approved in phases 1 and 2 of this same project, so not blocking, just noted for consistency.
- The "Spec correction" section's claim that an admin-panel create has neither `data` nor `req.data` populated, because "the prefill is computed at form-init time, before any `canonicalUrl` has been typed," carries no direct code citation, unlike the Local-API/REST claims in the same section which cite three verified files. Not load-bearing to the core decision, since that rests on the verified Local API path.

## 2026-08-27 — review-plan — riverbed-poll-cycle-jitter phase-3 (round 2, cap reached) — no advisories raised, APPROVED

## 2026-08-27 — review-code — riverbed-poll-cycle-jitter phase-3, commit range 5f3046e..db648b9 (round 1) — 0 blocking, 10 advisories, 2 register, APPROVED
- `src/lib/pollFeeds.ts`'s `fetchAndPersistFeed` header comment claims a manual refresh's `payload.update` "deliberately does NOT touch `consecutiveFailures`, `nextDueAt`, or `lastPolledAt`" so "a manual refresh sharing them would let one subscriber's flaky click inflate the shared feed's backoff for everyone," but the new `nextDueAtDefault` fires on any write (including this update) that omits `nextDueAt` and finds no stored value, so an unstamped shared feed's manual refresh now backfills `+60m` onto it, on one subscriber's click, the exact coupling the comment says is prevented. Same reach at `src/lib/faviconResolver.ts`'s two `feeds` updates, `src/app/app-feeds.$id.refresh.ts`'s header, and the spec's FR-C manual-refresh row ("that isolation must survive this change unchanged"). Not blocking: once-per-feed, moves the feed later not earlier, and is the documented intent of AC 11/S5; `gate-refresh.mjs` stays green because it `$set`s `nextDueAt` before asserting it unchanged.
- `scripts/stagger-next-due.ts`'s header still asserts "`Feeds.nextDueAt` has no `defaultValue`," falsified by this diff's `defaultValue: nextDueAtDefault`. Phase 4 Step 1 owns and gates this fix (`grep -c 'has no \`defaultValue\`'` expect 0), so it's a known planned follow-up, but the epic PR must not merge with only phase 3 landed and this comment still false in the tree.
- `docs/specs/poll-cycle-per-feed-jitter.md` is now false in six places against the shipped code (AC 11's jittered-default snippet, FR-B2/FR-B5's "never fires on update"/"never rewrites an existing document," FR-B3's canonicalUrl-seed claim, FR-B4's fallback chain, AC 13's "lands in the same bucket" claim) and no phase step owns fixing the spec prose (phase 4's only spec-touching step changes only the status frontmatter). Either add a spec-prose sweep to phase 4 or accept the merged spec disagrees with the merged code in six places.
- `scripts/gate-feed-cascade.mjs`'s comment "since a brand-new feed has no `nextDueAt` and is due immediately" is now false for feeds it creates via `POST /feeds` (which now get `+60m` from the default); the gate still passes since the sentence documents an environmental caveat rather than an assertion, but the caveat it warns about no longer exists.
- `src/collections/Feeds.ts`'s `nextDueAtDefault` docblock cross-references "`addFeedForUser` (Step 3 of this same phase)" with no plan path or phase number, so the reference has no anchor once this merges to `main` and the phase context is gone.
- `src/collections/Feeds.ts`'s comment above `type NextDueAtDefaultArgs` ("`DefaultValue` joins the existing `import type {...}`") is an implementer instruction copied verbatim from the plan into the product file, describing an edit that already happened rather than the code beneath it.
- `src/collections/Feeds.defaultValue.test.ts`'s three tests all assert the same frozen literal under one fixed system time; mutating the product to a hardcoded literal return value would still pass all three, including 2a's "arithmetic" assertion, since `NOW.getTime() + ONE_HOUR_MS` evaluates to the same instant. A second fake-timer instant with a different expected stamp would close this.
- The plan's risk-table mitigation for someone re-adding `req?.data?.canonicalUrl` seeding claims test 2c catches it, but 2c supplies a top-level `data` key, never `req.data`; a reintroduced `req?.data?.canonicalUrl` read would optional-chain to `''`, caught only incidentally because `hashBucket('', 4)` happens to land on a bucket that produces a different stamp. Had that hash landed on bucket 0, the guard would not have caught it.
- `src/collections/Feeds.ts`'s `nextDueAtDefault`: Payload's `beforeValidate` chain gates on `typeof siblingData[field.name] === 'undefined'`, and `typeof null === 'object'`, so an incoming write carrying an explicit `nextDueAt: null` bypasses the default and stores a null. An admin clearing the prefilled date field in the admin panel (the docblock's own named bypass path) reproduces the original bug this phase exists to close.
- The phase's Verification checklist covers `pnpm test`/`typecheck`/`generate:types` but none of the four gates CI actually runs on a diff touching `src/` (`gate-analytics-inlined.mjs`, `gate-module-boundary.mjs`, `access-matrix.mjs`, `check-indexes.mjs`); the reviewer ran the one browserless/database-free one (`gate-module-boundary.mjs`, PASS) and confirmed by inspection the other three don't read `nextDueAt` or the index set.

## 2026-08-27 — review-plan — riverbed-poll-cycle-jitter phase-4 (round 1) — 4 blocking, 2 advisories
- `docs/specs/poll-cycle-per-feed-jitter.md` is still false in six places against the shipped code and no phase step owns fixing the spec prose; phase 4's only spec-touching step changes only the status frontmatter. — possible regression of the 2026-08-27 entry: riverbed-poll-cycle-jitter phase-3 review-code round 1 raised the identical defect (same six places, same "no owning step" gap), still unaddressed.
- Step 5 item 2's "explicitly not touched" absence check named only three of the four files in `_overview.md`'s list, missing `src/app/app-feeds.$id.refresh.ts`. Folded into the same round's blocking fix (item 2 was rescoped for an unrelated unsatisfiability, and the fourth file was added at the same time), not left open.

## 2026-08-27 — review-plan — riverbed-poll-cycle-jitter phase-4 (round 2, cap reached) — 0 blocking, 1 new advisory (round 1's spec-staleness advisory carried forward unchanged, not re-logged), APPROVED pending Gate A
- Step 5 item 2's rescoped absence check trusts every commit touching the four forbidden files to be tagged `RVBD-32` in its message; an untagged commit that touched one would evade detection. No such commit exists today and no phase-4 step touches any of the four files, so this is a hardening note, not a live defect.

## 2026-08-27 — review-plan — riverbed-poll-cycle-jitter phase-4 Step 6 (round 3, post-Gate-A) — 1 blocking, 1 advisory
- The new `coalesceClearedNextDueAt` hook's JSDoc says the hook's `undefined` passthrough branch "is what lets Payload's own fallback keep resolving an absent field," but in the everyday create/update path Payload pre-resolves the fallback into a real ISO string before the hook ever runs, so the hook rarely receives a literal `value: undefined` (only reachable via a version-restore skip this collection can't hit). Behavior and the unit test covering this branch are correct regardless, since the hook's `else` branch passes any non-null value through unchanged either way; documentation-precision nit only.

## 2026-08-27 — implement-plan — riverbed-poll-cycle-jitter phase-4 Step 6 (mutation control M3) — 1 advisory
- On this repo's installed vitest 4.1.10, `expect(undefined).toContain(<a function reference>)` does not throw, unlike `expect(undefined).toContain(<a string>)`, which correctly does. `toContain`'s haystack-must-be-iterable guard appears not to run when the needle is a function value. Found because it made `Feeds.defaultValue.test.ts`'s wiring test pass vacuously under mutation M3 (the field's `hooks` key deleted, the hook export kept); fixed there by asserting `Array.isArray` first. Not checked elsewhere in the repo; worth a grep for other `toContain` assertions whose needle is a function reference.

## 2026-08-27 — review-code — riverbed-poll-cycle-jitter phase-4, commit range 2073dc8..fbbd794 (round 1) — 1 blocking, 5 advisories
- Spec `docs/specs/poll-cycle-per-feed-jitter.md` FR-B7's present-tense claim `grep -rn "nextDueAt: *null" src/ scripts/` returns nothing is now false: this same diff's own `coalesceClearedNextDueAt` JSDoc in `src/collections/Feeds.ts:61` contains the literal string, so the grep now returns one hit (the hook's own comment). The substantive claim, that no other write path needs the treatment, still holds; the hit is the diff's own prose describing itself. Per this repo's standing pattern (`prose-quoting-its-own-file-falsifies-itself`), pin such claims to a commit rather than stating them in the present tense.
- `src/collections/Feeds.ts:76-78` and spec FR-B7 both claim `coalesceClearedNextDueAt` reproduces `getFallbackValue` "exactly," but they diverge for a document whose stored value is literal `null`: `getFallbackValue` would return that stored `null` unchanged (`typeof null !== 'undefined'`), while the hook's `previousValue ?? nextDueAtDefault()` returns a fresh stamp instead. The divergence is in the safe direction (heals a legacy stored null rather than propagating it), and the phase file's own outcome table already records the correct real behavior; wording only.
- `Feeds.defaultValue.test.ts` test 4's comment ("Returning the default here instead would break the absent case") describes a path that is not the everyday one: in the ordinary absent-field flow Payload pre-resolves the fallback before the hook runs, so `value` there is a real ISO string, not `undefined`; the hook only receives a literal `undefined` via the `isRestoringVersion` version-restore skip. Already logged under phase-4 round 3 (2026-08-27); re-raised for completeness, not a new finding.
- `src/collections/Feeds.ts`'s new `NextDueAtValue` type restates the generated field shape by hand (`Date | null | string | undefined`) rather than deriving from `Feed['nextDueAt']` (`?: string | null`). Not blocking: the `Date` member is a genuine widening needed for Local API callers that the generated type alone would not cover.
- `scripts/stagger-next-due.ts`'s rewritten prose ("`runPollCycle` now stamps with a fresh clock plus a per-feed jitter offset") states this without qualification, though the rate-limited branch and both Reddit branches are deliberately jitter-free by design. Summary-level imprecision in a script header; the fresh-clock half is universally true.

## 2026-08-27 — review-code — riverbed-poll-cycle-jitter phase-4, commit range 2073dc8..517e952 (round 2) — 0 blocking, 2 advisories, APPROVED
- The round-1 fix's new sentence in `scripts/stagger-next-due.ts` adds an unverified empirical claim, "every feed in this population already carries a value, which is precisely the case the default leaves alone." Nothing in this project establishes that: the script's own probe handles an absent `nextDueAt` explicitly (`priorValue ?? null`, an `$unset` branch), the script's post-write gate asserts zero nulls (which would be vacuous if a null were impossible), and the plan's own outcome table for Step 6 explicitly contemplates an "update, none (a pre-phase-3 row), null" case. Not blocking: the load-bearing claim (a default never rewrites an existing stamp) is correct; if this supporting clause is wrong the consequence is benign, a `+60m` backfill.
- The same new sentence names two of the three conditions Payload's `promise.js` fallback gate actually checks (incoming data omits the field, and the stored document omits it), dropping the third (`!req.context?.isRestoringVersion`). Phrased as a necessary-condition claim, so not falsified by the omission, and unreachable for `Feeds` today since the collection has no `versions` config. The same omission already exists in `Feeds.ts`'s own docblock, which this sentence cites as its authority.

## 2026-08-27 — review-code — phase 6 read-row retirement, round 3, post-merge (1 blocking, classified as a STALL)

- **The merge adds a second automatic repeating `fireLoadUnread()`, and two comments in this diff say no such thing exists. (Rubric 8, advisory, comment corrected.)** `src/app/_frontend/reader.tsx`: `runAddFeed` now hands `pollFeedAdd` an `onTick` that calls `fireLoadUnread()`, and `pollFeedAdd` polls 30 times at 2000ms, so every tick reaches `loadUnread`'s `listGenRef.current += 1`. Against that, `runRetirementPass`'s own comment says "Every existing bump is user-driven; this pass is periodic", and the plan's Risks says "The bumps are all user-driven, not periodic". **Concretely:** a reader who adds a feed and keeps reading loses the retirement stamp of any auto mark whose settle straddles a tick, for up to a minute; those rows stay dimmed in place and never retire for the session, and an in-flight auto-read row returned by a tick's refetch comes back listed, dimmed and unread on the server, which is the KNOWN GAP shape the phase already records for mark-all Undo. **It fails safe in both directions**, since a refused stamp means a row does not retire and never that one retires early, which is why the guard is unchanged and only the sentence moved. `runOpmlImport` already had this shape at 90 ticks, so the merge widens a pre-existing inaccuracy rather than creating one.

- **Step 8's certificate went one commit behind again, and nothing said why that was still fine. (Rubric 8, advisory, closed in the round that raised it.)** `docs/plans/riverbed-reading-experience/phase-6-read-row-retirement.md`, step 8 pins its baseline to the `reader.tsx` blob at `bd9bf19`, which verifies, but `7dfb26c` has since changed that file. By step 8's own opening argument that is exactly the condition that forced step 8 to exist, so the entry reopened its own recursion. It needs no third battery, and the check that settles it is now written into the entry: `git diff bd9bf19..HEAD -- src/app/_frontend/reader.tsx` grepped for every construct any mutation targets returns nothing, so no mutation target moved.

**Round 3 was classified as a STALL, not as slow progress, and the loop's response was a design change rather than another round.** Rounds 1, 2 and 3 each found the same root cause: a measured number written into prose that a later step is told to consume, gone stale on the next commit. Round 1 found a stale md5 baseline; round 2 found that the FIX to it was stale in the same round it was written; round 3 found the gate header's dwell count stale, and the plan's copy of it with it. Correcting the number a third time would have produced a fourth instance. **The decision: a derivable number is not recorded in prose at all, and what is recorded instead is the overlap REASONING, which no run can recover.** Phase 7 already derives the timings entry from a measured run. Any number that must appear is pinned to the commit it was measured at, because a commit id does not rot.

## 2026-08-27 — review-code — phase 6 read-row retirement, round 4 (CONVERGED, 0 blocking)

- **The gate header's scope clause leans on a generalisation that is false, though the half it needs is true. (Rubric 8, advisory.)** `scripts/gate-retirement.mjs`, the rewritten header says the G/H sharing "rests on SCOPE: **every block owns its own feed**, both retirement passes iterate `visibleItemsRef.current`, and a block's rows are not in that list at all while another block holds the scope." Blocks A and B share `mainFeed`: block B destructures `const [, , , , , , mB6, mB7, mB8, mB9] = mainIds` and its assertions reach `mA3`, one of block A's own rows. **Nothing breaks**, because G and H rest only on THEIR feeds being exclusively theirs, `undoFeed` and `settledFeed`, which is true, and on the intervening blocks holding a different scope, which is also true. The risk is a later reader taking "every block owns its own feed" as a described invariant of the gate and concluding any two blocks are automatically scope-disjoint. Narrowing it to "G and H each own a feed no other block scopes to" would say exactly what carries the argument.

- **Step 8's construct list omitted mutation 4's target, so the written check covered ten of eleven rows rather than all of them. (Rubric 8, advisory, list corrected after the clean round.)** `docs/plans/riverbed-reading-experience/phase-6-read-row-retirement.md`, step 8's merge check. Mutation 4 replaces the manual-read branch of `mark`'s `apply`, whose constructs are `advanceSelectionPastRemoved(itemId)` and the `setItems((prev) => prev.filter((i) => i.id !== itemId))` beside it, and neither term was in the list. **The conclusion holds and was checked rather than assumed**: grepping the merge diff for `advanceSelectionPastRemoved`, that filter, `source === 'manual'` and `action === 'read' && source` returns nothing, so mutation 4's target did not move either. Noted separately: `isRetirable` is a no-op term against a `reader.tsx`-scoped diff since it lives in `readerRetirement.ts`, which is harmless, and mutations 2 and 3 need no merge check at all because `readerRetirement.ts` has exactly one commit on this branch.

## 2026-08-27 — review-spec — riverbed-reading-experience, scoped review of the AC 30 amendment (round 1)

- **RVBD-91 is not a child of RVBD-2 in Jira, though the amended spec lists it among the epic's child issues. (Advisory.)** `docs/specs/riverbed-reading-experience.md`, Integration section, the Jira bullet. `parent = RVBD-2` returns RVBD-11, 12, 13, 14, 15, 16, 17, 18, 21, 66 and 76, which is every other issue that bullet names, and `getJiraIssue RVBD-91` returns no `parent` field. The issue itself is real and matches the amendment exactly. An action for the session rather than a spec ambiguity.

- **The focus move AC 30 promises has no accessible name behind it, and the gate cannot detect a silent landing. (Rubric 7, advisory.)** All three focus targets are bare `<div>`s with no `role` and no `aria-label`: `ManageFeedsPanel.tsx`'s embedded branch, `AccountPanel.tsx`'s embedded branch, and `reader.tsx`'s `view === 'settings'` branch. `selectionCloses` in `scripts/gate-sidebar.mjs` asserts only `document.activeElement === target`, so an assistive technology that announces nothing on a nameless focused container passes the gate. This is identical to what phase 4 shipped for `history-list` and `outbox-list`, so it is a consistency point rather than a regression, but AC 30 states the screen-reader benefit as its reason and pins nothing that proves it.

- **AC 30 claimed mutation (c) classifies `reload-app` and `logout`, and it does not. (Accuracy, advisory, ACTED ON in round 1 rather than carried.)** `docs/specs/riverbed-reading-experience.md`, AC 30. Mutation (c) moves `arrivesAt` onto the `add-feed` entry, not onto either footer row, so nothing in the proposed gate would go red if a future editor put `arrivesAt` on `logout`. AC 30's honest statement that neither footer row gets a gate leg is correct and stands; the claim that mutation (c) classifies them was the false part. Routed to the spec's pinned author with BLOCKING 1 because it is an accuracy defect with a determined fix, not a preference.

- **AC 30 sits under the spec's `### Phase 4 — Selection and focus` heading while declaring itself phase 7. (Advisory.)** `docs/specs/riverbed-reading-experience.md`. The spec's acceptance-criteria sections run Phase 1 to Phase 5 only; phases 6 and 7 exist in the plan and never in the spec. AC 30 discloses the placement in its own first parenthesis, so nothing is hidden, but the spec now holds a criterion whose section heading names a phase it is not in, and a phase number the spec never defines.

- **The Approval log records no 2026-08-27 amendment. (Advisory.)** `docs/specs/riverbed-reading-experience.md`, Approval log. The 2026-08-26 AC 19 amendment added a dated entry. This amendment changed `status` to `in-review` and updated `updated:` and left both logs untouched.

- **The `/demo` scope claim is prose where a command was available, and the command already exists. (Rubric 3, advisory.)** `docs/specs/riverbed-reading-experience.md`, AC 30, the clause reading that `/demo` supplies no host nav items. The claim is true: `readerFixtureAdapter.ts` sets `hostNavItems: []`, and `readerFixtureAdapter.test.ts` already asserts `expect(createFixtureAdapter().hostNavItems).toEqual([])`. Citing that existing unit test would have put the claim at test tier for free.

- **REGISTER, upheld, not applied as a change.** AC 30's heading uses `**AC 30: ...**` where every other heading in the file uses `**AC n — Title.**` with an em-dash separator. The reviewer judged the colon correct: AC 30's body carries no em-dash, so the heading is consistent with the rest of the new copy, and the standing no-em-dash rule outranks a cosmetic separator convention. Recorded because register is raised on round 1 only and never re-reviewed.

## 2026-08-27 — review-spec — riverbed-reading-experience, scoped review of the AC 30 amendment (round 2)

**Round 1 was classified as SLOW PROGRESS, not a stall.** Both round-1 findings were new, both had determined fixes, and neither was a repeat. BLOCKING 2 came back CONFIRMED FIXED, verified by enumeration rather than by trusting the plan's own claim: the spec's 29 AC headings and `_overview.md`'s 29 rollup rows are the identical set, and phase 7's ledger owns every criterion exactly once, so "Open after this phase: NONE" survives. BLOCKING 1 came back STILL BLOCKING, and it is recorded below because the way it failed is the finding.

- **A pin to a commit is only as good as the commit, and round 1's fix pinned a true statement to a tree where it is false. (Accuracy, BLOCKING at round 2, recorded here for the pattern.)** `docs/specs/riverbed-reading-experience.md`, AC 19. Round 1 correctly replaced a stale present-tense claim with a pinned record, which is the right instrument. It then chose `f08a2cd` as the anchor, reasoning that the merge sits between `20b2c2c` and `18cd8e2`. That is positionally true and semantically wrong: all three are phase 4 commits, so the merge sits INSIDE the phase 4 run. `git merge-base --is-ancestor dc941e3 f08a2cd` returns true, so the anchor is AFTER the commit whose absence it records, and counting references in `ReaderSidebar.tsx` at that tree gives `useSidebar=2` and `closeDrawerInto=7` against a record asserting neither exists. The anchor's own date disproves it too: the sentence says "measured 2026-08-21" and every commit it names was authored 2026-08-26. **Possible regression of this same day's phase 6 review-code round 3 stall entry, which established that a number in prose is pinned to the commit it was measured at, because a commit id does not rot.** That rule is right and it is incomplete in exactly this way: pinning does not verify, and the pin must be a commit on which the pinned claim is actually true. The correct anchor was already in the file, in the preamble that names `138b7f1` and `c53761e` for AC 19, so the fix also created a second contradictory anchor for one criterion.

- **`18cd8e2` is named twice as a commit that shipped AC 19, and it shipped none of it. (Accuracy, advisory, routed with the blocking fix because it sits in the same sentence.)** `docs/specs/riverbed-reading-experience.md`, AC 19, the pinned record and the LANDED line. `git show --stat 18cd8e2` touches neither `ReaderSidebar.tsx`, nor `components/ui/sidebar.tsx`, nor `scripts/gate-sidebar.mjs`, and its own subject says it repairs article-layout residue, which belongs to phase 1's criteria. `dc941e3` and `20b2c2c` both touch `ReaderSidebar.tsx` and `gate-sidebar.mjs`. Over-attribution rather than a divergence a planner would act on.

- **Roughly fourteen landed criteria still carry pre-implementation reads and a now-false "Cannot run until this lands". (Advisory, ruled ADVISORY by the reviewer rather than blocking, and escalated to its own Jira issue.)** `docs/specs/riverbed-reading-experience.md`, the criteria belonging to phases 1 through 6. AC 17 is the sharpest case and was verified rather than taken on report: it says the mobile sidebar `SheetContent` "today has no `onOpenAutoFocus`/`onCloseAutoFocus`" and that a grep "returns nothing", while `grep -c "onOpenAutoFocus" src/components/ui/sidebar.tsx` returns `2`. The reviewer's reasoning for advisory over blocking, recorded because it is the useful part: what made the AC 19 case block was never staleness on its own, but that AC 19 and AC 30 contradicted each other inside one diff, four lines apart, about one file, with AC 30's whole mechanism argument depending on AC 19's read being wrong. Nothing in the amendment asserts the opposite of AC 17, phase 4 falsified it on 2026-08-26 before this amendment existed, and the amendment supplies the convention that fixes the class. **Related to the 2026-08-21 entry on AC 2's superseded closing sentences, which deliberately did NOT treat "Cannot run until this lands" as blocking on the ground that a satisfied conditional is not a falsified claim.** That reasoning still holds for the conditional itself and does not reach the present-tense reads beside it, which are plainly false rather than satisfied.

- **REGISTER, ruled once, not applied as a change.** The phase 7 plan now mixes heading separators: steps 1 to 3 and 8 to 10 keep `### Step N — Title` and the new steps 4 to 7 use `### Step N: Title`. The reviewer ruled the mixed state correct and told the loop to keep it. New copy must not add an em-dash, and shipped headings should not be churned to satisfy a style rule retroactively, especially in a file whose step numbers were renumbered in the same change. The seam is legible: a colon marks what 2026-08-27 added.

## 2026-08-27 — review-spec — riverbed-reading-experience, scoped re-review of the AC 30 amendment (round 3) — APPROVED, 0 blocking

**Round 2 was classified as SLOW PROGRESS with a caution, and round 3 cleared it.** The caution was on the record because round 1's fix carried the next defect in AC 19, which is one occurrence of the stall's second shape. A second occurrence in the same criterion would have made this a stall and stopped the loop for a design decision instead of a fourth round. The reviewer was asked to rule on that explicitly and ruled that no defect was carried again. The fix that closed it removed AC 19's own anchor rather than correcting it, on the reasoning that a second anchor can only agree with the shared one or contradict it, and the first attempt contradicted it.

- **The two-commit descriptor in AC 19 is true collectively and false distributively. (Accuracy, advisory, not looped on.)** `docs/specs/riverbed-reading-experience.md`, AC 19. It names `dc941e3` and `20b2c2c` as "the two that touch `ReaderSidebar.tsx`, `src/components/ui/sidebar.tsx` and `scripts/gate-sidebar.mjs`". `dc941e3` touches all three; `20b2c2c` touches `ReaderSidebar.tsx` and `gate-sidebar.mjs` but not `ui/sidebar.tsx`. Read as "the pair that between them touch these three files" the clause is true, and it correctly excludes `18cd8e2`, which touches none of the three. Read as "each of which touches all three", one cell is false. The reviewer judged this a gloss wanting six more words rather than the defect pattern repeating, because the substantive claim is now correct, nothing downstream acts on the clause, and the two prior defects were each contradicted by the repo under their only available reading.

- **Recorded for the method, not as a finding: the embedded check now carries its own positive control, and that is what makes it safe.** AC 19 embeds `git grep -c -E "useSidebar|closeMobileForSelection|closeDrawerInto|setOpenMobile" <commit> -- src/app/_frontend/reader/ReaderSidebar.tsx`, stating both halves of the expected result: nothing at `c53761e`, and matches from `dc941e3` onward. **Both the author and the reviewer independently hit the same fail-open trap earlier in this loop**, using `git show "<commit>:<path>"` in a shell loop, where the interpolation mangled the argument (`fatal: ambiguous argument 'c53761eeader/ReaderSidebar.tsx'`) and every iteration returned a uniform `0` that matched the hypothesis being tested. The replacement passes the commit and the path as separate arguments, so a mangled commit now errors at exit 128 instead of returning a passing-looking zero. A wrong path still returns silently, and the stated positive half is what catches that: a bad path silences both halves at once and the pair then disagrees with its own recorded result. A check with only a negative half proves nothing when it breaks.

## 2026-08-27 — review-plan — riverbed-reading-experience phase 7 and _overview (round 1) — BOTH APPROVED, 0 blocking

- **`gate-a11y.mjs` cannot see the three panel containers, so it cannot verify the `tabIndex` treatment the plan says it verifies. (Rubric 8 and rubric 3, advisory.)** `docs/plans/riverbed-reading-experience/phase-7-ribbon-count-and-close-out.md`, step 5's Verification and its Risks entry, which say the gate is "green, on the list for the same reason phase 4 put it there, which is that elements gained a tabIndex and others deliberately did not". `scripts/gate-a11y.mjs` is a generic axe-core WCAG scan that visits `/reader`, `/feeds`, `/account` and `/login` at their default states. It never switches `reader.tsx`'s internal `view` to `'manage-feeds'`, `'settings'` or `'account'`, so the embedded panel containers never render during its run and the gate passes whether or not the `tabIndex` change is correct. **Not a new phase 7 defect: phase 4 made the identical claim for `history-list` and `outbox-list` and it shipped with a recorded `EXIT=0`.** The real oracle for AC 30's focus landing is `gate-sidebar.mjs`'s three new focus assertions, which mutation (b) exists to prove, since focus cannot land on a container that carries no `tabIndex`. What is overstated is the extra a11y claim, not the coverage.

**Both files approved on round 1. No bucket-B items were produced, so Gate A was skipped.** The phase 7 plan's other claims were verified rather than accepted: every named symbol, testid, assertion string and file location the reviewer checked matched the repo, including `gate-feed-health.mjs`'s exact label assertion, `closeMobileForSelection`'s `!isMobile || !openMobile` guard (which gives repeat-tap idempotency for free), the six-row `HOST_NAV_TESTIDS` array in `gate-demo-shell.mjs`, and the css `md` breakpoint at 768px separating the below-md gates from the above-md ones in the plan's blast-radius sweep. `arrivesAt` was confirmed absent from the repo, so no step has been implemented ahead of its plan.

## 2026-08-27 — implement-plan — phase 7 step 1, plan drift found and corrected

- **AC 23 and phase 7 steps 1 and 3 named a fixture property that cannot make their own mutation red. (Accuracy, found during implementation, escalated to Nick and corrected on his decision.)** All three said the gate must run "against a fixture holding BOTH read and unread items so the unread count and the item count differ", and step 3 added that "under a fixture where every item is unread, `visibleItems.length` equals `scopeUnread` and the mutation passes". **The stated reason is false in the other direction too.** `computeUnreadSummary` in `src/lib/unreadSummary.ts` excludes a read item from the LIST as well as from the count: the list query carries `id: { not_in: actedItemIds }`, built from every `item-states` doc with `readAt` set. Marking items read removes them from both numbers at once, so below the cap the two are equal by construction however many items are read, and mutation 1 would have PASSED against the fixture the spec describes. **What actually separates the two numbers is the river cap**: in the same function `listLimit` caps the list query while the unread figures are separate count queries the cap does not touch. Verified independently by the session by reading the function, not taken on the implementer's report.

  **The implementer found this before writing the gate, said so, and built the stronger fixture rather than the specified one**, seeding the cap plus a margin of unread items alongside read ones, parsing the cap's value out of the source rather than transcribing it, and measuring the real `/app-reader/unread` response size so the precondition is proved rather than assumed. It then ran mutation 1 in advance and recorded the red: `strip "(500)" vs sidebar "540"`. Step 3 still owes its own run.

  **Recorded because of what the near miss was.** A gate written literally from AC 23 would have passed, would have looked like coverage, and would have caught nothing, which is the assertion-that-proves-nothing shape this epic has now hit repeatedly. It was caught only because the implementer checked the spec's stated reason against the code instead of implementing the sentence. **The lesson is narrower than "verify the spec": a criterion that names a FIXTURE PROPERTY as its oracle is asserting a claim about the product's data flow, and that claim needs the same check any other repo claim gets.** A mutation test is the thing that would have caught it later, at much higher cost, which is the argument for running the mutation while building the gate rather than in a separate step afterwards.

## 2026-08-27 — review-spec — riverbed-reading-experience, scoped review of the AC 23 fixture-oracle correction (round 1) — APPROVED, 0 blocking

- **AC 23 says `actedItemIds` holds the ids of the `item-states` docs, and it holds the ITEM ids those docs point at. (Accuracy, advisory.)** `docs/specs/riverbed-reading-experience.md`, AC 23, which reads "the list query and the count query BOTH exclude `actedItemIds`, the ids of every `item-states` doc for this user carrying `readAt`". `src/lib/unreadSummary.ts` builds it as `actedStates.docs.map((d) => String(typeof d.item === 'object' && d.item ? d.item.id : d.item))`, fed by a `select: { item: true }`. It must be the item ids, because the clause is applied against the `items` collection where an `item-states` doc id would match nothing. The described behaviour is right and nothing acts on the imprecision. Raised only because the clause's whole job is to explain a mechanism that was already misstated once. The phase 7 plan states it correctly, so the two files differ in this phrasing alone.

**AC 24 was checked for the same defect and is confirmed free of it, and the reason is worth keeping because it is the general rule.** AC 23's discrimination was a relationship between TWO DATA SOURCES, a rendered number against a computed one, so it could only discriminate if the fixture forced those sources apart, which is why a fixture property was load-bearing and why the wrong property made it vacuous. AC 24's discrimination is a relationship between TWO MOMENTS on one element: read the count, mark a row read, read it again. The mutant freezes the rendered value at its bootstrap number, so the second read equals the first while a correct build shows one fewer. That comparison holds for every starting value, so no fixture property enters it, and the cap does not reach it either because the optimistic patch moves the client value directly whether or not the list was truncated. **A criterion whose oracle is a relationship between two sources needs a fixture property and must state one that is true; a criterion whose oracle is a change over time does not.**

The correction itself was verified against the code rather than accepted: the `id: { not_in: actedItemIds }` clause is present in both the list `find` and the per-feed `count`, `actedItemIds` is built from `readAt: { exists: true }`, the count query carries no `limit`, `listLimit` is applied to the list alone, and both cap constants are function-local with no `export`, which is why the gate parses the source rather than importing. A sweep confirmed no cap value entered prose in either the spec or the plan, and the old false wording is fully retired from `docs/specs` and `docs/plans`.

## 2026-08-27 — review-spec — riverbed-reading-experience, scoped review of the AC 30 mutation (b) retarget (round 1) — APPROVED, 0 blocking

- **The settings panel's `tabIndex={-1}` is now knowingly unguarded, and a command-tier guard is cheaply available. (Rubric 3, advisory, optional hardening rather than a gap in the criterion.)** Both documents establish that no behavioural assertion can protect that attribute, which is correct: `grep -niE "tabindex" scripts/gate-sidebar.mjs` returns nothing, because the gate asserts only through `document.activeElement`, and Chrome's free focusability on that scroll container masks its absence. The consequence is that deleting it leaves every gate green while planting the latent defect the same paragraph describes. Today the only protection is prose in four places: the `reader.tsx` comment, the spec's mutation (b) note, plan step 5's warning, and a verification checklist line. A presence assertion, `getAttribute('tabindex') === '-1'` on the three regions, in `gate-sidebar.mjs` or `gate-a11y.mjs`, would move that protection from prose to command without touching the behavioural legs or the mutation set. Not blocking, because AC 30's own criterion, that focus lands on the panel, is fully gate-proved for all three panels today and the documents overclaim nothing.

**The reviewer's verdict on the load-bearing question is worth keeping in full, because the wrong answer was the dangerous one.** The argument that `tabIndex={-1}` must STAY on the settings panel HOLDS. The settings panel's content is variable in the product, since a user with no API tokens has materially less of it, so without the attribute whether focus lands would depend on how much content that user happens to have. That is a data-dependent behaviour difference inside the app's own state space, not a theoretical margin. The engine contingency compounds it: this ships as a PWA, and Blink's keyboard-focusable-scroller behaviour is not something WebKit guarantees. **"Inert mutant" and "redundant attribute" are different claims**, and both documents correctly refuse to slide from the first to the second. In the gate's own conditions, a mobile viewport at `defaultFontSize=24` where that panel certainly overflows, the two mechanisms simply coincide.

Everything else was verified rather than accepted: the assertion string exists verbatim in `scripts/gate-sidebar.mjs`; `isFocusRestorable` tests only `instanceof HTMLElement`, `isConnected` and `offsetParent !== null` and never focusability, so the mutant's focus call is a silent no-op and the predicate fails on `onRegion` with `drawerGone` true, a genuinely different term from mutation (a)'s; both quoted class strings are byte-exact, and `settings-panel` is the only one of the three with `overflow-auto` on the container carrying the testid; and the spec carries no assertion count, exit code or checksum, with the numeric evidence sitting in the plan's execution log where it belongs.

## 2026-08-27 — implement-plan — phase 7 step 8, a two-phase-old regression found by the close-out suite run

- **`gate-optimistic-sources.mjs` had been RED on this branch since phase 5, survived a merge with `main`, and nothing caught it for two phases.** `origin/main` is clean. Phase 5's `b4544e0` produced 2 offenders, `e61c296` a third, and phase 6's `034f761` took it to 6. It was found only by AC 25's close-out full-suite run, which is the last possible moment. **No correctness bug**, verified rather than assumed: the failure is marker drift, one gate matcher defect, and two legitimate exemptions nobody declared.

  The invariant is real and was never violated. `listGenRef` marks FOREIGN writers, and `restoreRemovedRow` in `reader/mutationKeys.ts` returns the current list unchanged when `listReplaced` is true, so a mutation that bumped the generation on its OWN removal would make its own rollback decline and the row would never come back. The three drifted sites all still carry their marker; phase 5's `advanceSelectionPastRemoved(itemId)` and its comment were inserted BETWEEN the marker and the `setItems`, pushing it outside the gate's deliberate two-line adjacency window. The two retirement writers are genuinely exempt because `isRetirable` in `readerRetirement.ts` refuses any candidate whose `settledAt` is null, so a retirement pass cannot race a live mutation.

  **The cheap fix was rejected in favour of the strong one.** Adding `advanceSelectionPastRemoved(itemId)` as an exemption marker would have gone green, but that string means "a mark removed a row" rather than "the generation was captured", so a future removal path calling it without capturing the generation would have been silently excused and the gate would then have hidden a real bug. Widening the adjacency window was rejected for the same reason, since it weakens every site at once. **The fix restores adjacency by moving product statements instead**, and at two of the three sites only a COMMENT moved, so behaviour preservation is not an argument but the absence of a change.

- **The root cause is that CI never ran this gate, and the reason it was excluded turns out to be wrong.** `.github/workflows/ci.yml` runs only the gates needing no seeded database and no browser. `gate-optimistic-sources.mjs` needs neither, so it qualifies under CI's own stated criterion and was simply missed. **But it has a fourth dependency nobody had named: git history.** Its em-dash check runs `git merge-base main HEAD`, and `actions/checkout@v4` clones at depth 1 single-branch, where the name `main` does not resolve at all.

  **This was proved rather than reasoned**, by making a `--depth 1 --single-branch` clone and running the gate in it: `merge-base` exited 128 with `fatal: Not a valid object name main`, and the gate failed 4 assertions, failing closed by design. Adding the step alone would have put a permanently red check on all four active lanes. The fix is `fetch-depth: 0` on the shared checkout step, measured at 675 commits and a 23MB pack, so seconds against a multi-minute commit stage. **"Needs no services" and "runs on a shallow clone" are different properties, and the second is the one that bites.**

- **The process failure is worth more than either fix.** Two phases closed as clean while the branch was red, because a phase's own gate list is not CI's gate list and this gate was on neither. The epic's close-out rollup is what caught it, which means the mechanism worked, but at the maximum possible distance from the commit that caused it. The gate now joins CI, so the same class of defect fails at the push that introduces it.

## 2026-08-27 — implement-plan — phase 7 step 8, a product defect found while diagnosing a gate flake

- **`relativeTime` reads `Date.now()` during render, so an article row can fail hydration. (Product defect, escalated to RVBD-100, not fixed in this phase.)** `src/app/_frontend/reader/shared.ts`, called from `ArticleCardBody.tsx`'s list-layout branch inside a `<time>` element. Reading `Date.now()` during render is verbatim the second bullet in React's own hydration-mismatch message, so the server's instant and the client's instant can produce different strings. Observed for real in the dev log as two `[Unhandled error] Hydration failed` entries mismatching `now` against `10m`, on a row carrying `gate-cursor-clock.mjs`'s fixture, which skews its browser clock ten minutes fast. **The test environment made a latent defect visible rather than creating one.** In production the window is only network and hydration latency, so it needs the value to cross a boundary in that window and will bite rarely. It is out of phase 7's write scope and the fix is a real choice between three approaches, which is why it is an issue rather than a fix.

- **Recorded for the method, because the first answer was wrong and got retracted.** The same two hydration errors were initially offered as the likely cause of a `vite-error-overlay` that flaked `gate-manage-feeds.mjs` in suite run 2. **Mapping cumulative gate durations onto wall-clock time disproved it**: the hydration errors landed inside `gate-keyboard.mjs`'s window, the overlay landed in `gate-manage-feeds.mjs`'s window minutes later, and the one `[vite] Internal server error: read ECONNRESET` landed later still. **The dev log holds no server-side event at all inside the failing gate's window**, so that overlay's cause remains unidentified and is not reproducible: the gate is 5 of 5 clean standalone with zero overlays. The useful part is the technique. **A log entry and a failure in the same run are not the same event, and cumulative durations turn a suite log into a timeline that can tell them apart.** Two plausible causes were eliminated by arithmetic rather than by argument, and a genuine unrelated defect was the residue.

## 2026-08-27 — review-spec — riverbed-reading-experience, scoped review of the AC 26 and AC 15 close-out corrections (round 1) — 1 blocking, no advisories raised

The blocking finding is recorded here rather than only in the spec's Review log, because what it caught is a pattern this session hit twice.

- **AC 15 claimed `demo.tsx` "imports nothing from `./reader`", stamped verified, and the claim was false while the check behind it was true.** The author had run `grep -nE "from '\./reader'"`, which matches the exact specifier `./reader` and therefore only `reader.tsx` itself. It correctly returned nothing. But `grep -cE "from '\./reader/"` returns 17, across 16 distinct modules including `shared`, `ReaderRow`, `ReaderItemList`, `optimisticMutation`, `swipeExit` and `ReaderArticleSheet`. **The spec contradicted itself two sections away**, where the Integration bullet correctly records that the demo renders the reader's own code and that changes propagate to it automatically.

  **It blocked rather than reading as a quibble because of where it sat.** The false premise was the stated ground for a GENERAL RULE about which mutations can reach demo assertions, inside the criterion written precisely because this epic named a demo assertion as a mutation target twice. Read literally it licensed "no mutation to any reader module can reach a demo assertion", which is exactly the coupling that has already bitten this epic. A future editor mutating `reader/shared.ts` and skipping the demo gates would have been following the spec.

  **The fix went further than the minimum.** The premise was narrowed to `reader.tsx` ITSELF, both checks are now named with the reason both appear, six shared modules are named as checkable referents, and the passage now cites the Integration section and agrees with it. The dangerous inference is not merely unlicensed; it is refused, with the affirmative instruction that the demo gates must be run for a mutation to a shared module.

- **A deliberate omission, upheld on review and worth recording as a rule.** The corrected clause names the directory check and six modules but does NOT transcribe the count 17. The reviewer agreed and said it would have been a blocking finding if present: a derived value with no stability, which the next module extraction changes while nothing in the spec is edited, so the claim quietly stops being measured. **Writing one into this criterion would be self-undermining**, since its whole subject is a claim that outran its check. The counter-argument, that a reader can re-derive it, cuts the other way: if the reader must re-run the command to trust the number, the command is the load-bearing artefact and the number is decoration that can only rot. This is the same resolution AC 23 reached about the river cap, where the answer was to make the gate PARSE the value rather than transcribe it.

**The session-level pattern, which is the reusable part.** This was the SECOND time in one session that a real command produced a true result and a false sentence. The first was a `git show "<commit>:<path>"` loop whose argument was mangled by the shell, returning a uniform zero that matched the hypothesis being tested and would have confirmed a wrong commit anchor. **The gap between "my command returned nothing" and "nothing exists" is invisible afterwards, because the command and its output both look correct.** A claim stamped "verified" has to name a check that establishes THAT claim, not a narrower one, and where a document already states something nearby, the new claim is checked against it.

## 2026-08-27 — review-spec — riverbed-reading-experience, scoped re-review of the AC 15 premise (round 2) — APPROVED, no advisories raised

## 2026-08-27 — review-code — phase 7, commits 3f57335 and beb5f88 (round 1) — 1 blocking, 2 advisory

The blocking finding is recorded here as well as in the commit that fixed it, because of how close it came to merging.

- **BLOCKING, fixed in `d8989c3`: adding `gate-optimistic-sources.mjs` to CI broke the release path.** `.github/workflows/ci.yml`, the new `Optimistic mutations` step, interacting with the gate's `if (!diff.trim())` branch. `ci.yml`'s own `workflow_dispatch` comment states the release procedure: merge the version bump, dispatch this workflow on `main`, publish once green. **On a dispatch against `main`, `HEAD` and `main` are the same commit**, so `merge-base` returns `HEAD`, the diff is empty, and the gate's AC 22 block exits 1 because an empty diff is a FAILURE and not a skip. `release.yml` refuses any tag whose `checks` conclusion is not success, so no release could be cut from a green run, and the only way past would have been the `skip_ci_gate` override that `ci.yml` itself calls "how the gate stops meaning anything". **Caught by simulating a post-merge `main` rather than by reasoning about it**, with repo content equal to the branch and `HEAD == main == origin/main`. **The pull_request path was correct throughout; what was new was putting a branch-diff gate on a workflow deliberately dispatched on `main`.**

- **`scripts/gate-ribbon.mjs` leaks one Better Auth `user` row per run. (Rubric 7, advisory.)** Its `finally` hand-rolls cleanup instead of calling `cleanupFixtures` from `scripts/_fixture-cleanup.mjs`, whose header documents this exact class: "Every OTP-logging gate creates a row in `user` … a cleanup that took only the Payload doc left the bigger half behind". It deletes `items`, `item-states`, `subscriptions`, `folders`, `feeds` and the Payload `users` doc, and nothing in the `user` or `session` store. Measured after a green run: two `user` rows matching `gate-ribbon-` survive, one per run so far, with zero sessions. The residue is small and the gate is otherwise correct, so this is a hygiene defect rather than a correctness one.

- **`ReaderScopeStrip.tsx`'s sibling-element comment cites a demo assertion that does not assert what the comment says. (Rubric 8, advisory, and the correct fact was already in this log.)** The comment claims the strip's innerText "still reads `All (5)`, which is what `gate-demo-reading.mjs` matches against". That gate's only strip read asserts `/verge/i` against a FEED-SCOPED strip on `/demo`, and `demo.tsx` passes no `unread`, so no count element renders on that route at all. **The comment's substantive point is true**, that the count sits outside the label so an innerText match survives; the cited example is not what that gate asserts. **Related to the 2026-08-21 entry A3 on AC 23's demo call site**, which recorded the correct mechanism verbatim, including that `gate-demo-reading.mjs` "reads the whole strip but matches with `/verge/i`". **The accurate fact was already written down, in this file, and the comment written later got it wrong anyway.** That is worth more than the finding: a durable record only helps the reader who consults it, and a code comment is authored at a distance from the log.

## 2026-08-27 — review-code — phase 7, commit d8989c3 (round 2) — APPROVED, 0 blocking, no advisories raised

## 2026-08-30 — review-code — RVBD-31 outbox refetch race, branch `rvbd-7-outbox-and-capture` (round 1)

- **The in-flight badge dips by one on the ordinary "save, then open the Outbox" flow, because the new guard drops a superseded response's DATA but keeps its SIDE EFFECT.** `runOutboxLoad` in `src/app/_frontend/readerOutboxLoad.ts`; the arithmetic is `outboxPending = outbox.length + inFlightSaves.size` in `reader.tsx`. Sequence, all ordinary: the save's response lands and `settleInFlightSave` stamps `clearFromSeq = S`; the save's own `void loadOutbox()` dispatches at S+1; the user clicks Outbox and the view effect dispatches at S+2. The S+1 response arrives first, which is the common case because it started first. It is superseded, so `applyRows` is skipped and `outbox` still holds the pre-save rows, but `reconcile` runs unguarded with `dispatchedAt = S+1 > clearFromSeq = S`, so the in-flight entry is deleted. The badge goes N+1, then N, then N+1. Before this change that response applied its rows and cleared together, so no dip existed. The comment above `reconcileInFlightSaves` claims "Comparing dispatch order makes it unreachable whatever the settle order", which this path defeats by a different mechanism. Self-heals when the S+2 response lands, so the exposure is one request latency, but if that response also fails the list stays stale until the next 4-second poll, and the poll only runs on the Outbox view. **Routed back to the implementer in round 1 rather than carried, because it shares its root cause with a blocking finding in the same function.**
- **`docs/lanes/rvbd-7-outbox-and-capture.md` claimed the `.lane-env` value "matches exactly what `scripts/lib/mongo-url.mjs` derives here", and only the database name matches.** `node -e "const m=await import('./scripts/lib/mongo-url.mjs'); console.log(m.mongoUrl())"` prints `mongodb://localhost:27019/riverbed-rvbd-7`; the file sets `mongodb://127.0.0.1:27019/riverbed-rvbd-7`. The same file's next paragraph then says the `127.0.0.1` is deliberate, which is the contradiction. Harmless in practice, since Docker publishes 27019 on both stacks, but "matches exactly" invites someone to paste one where the other is required.
- **The lane brief's "which gates this lane must run" list omitted `scripts/gate-optimistic-save.mjs`, which is the only gate that can observe the badge dip above.** It routes `**/app-reader/outbox`, parks overlapping refetches, and asserts AC 15's "the badge never decreased between the response and the refetch that reconciles it". It is a reader-suite member and it was not run for this diff.
- **`src/app/_frontend/readerOutboxLoad.ts` is 87 lines, roughly 55 of them comment, across three blocks that restate the same two rules, with a fourth copy at the call site in `reader.tsx`.** Each copy is an independent rot surface, and one of them had already rotted into a blocking finding this round (the test header's claim that no browser gate can reach the window, contradicted by `scripts/gate-optimistic-save.mjs`).

## 2026-08-30 — review-code — RVBD-31 outbox refetch race, branch `rvbd-7-outbox-and-capture` (round 2)

- **The two exit paths of `runOutboxLoad` disagree, so a load that REJECTS after a newer load already painted answers `false` and sends Undo to "Restored. Refresh to see it." over a list that already shows the row.** `src/app/_frontend/readerOutboxLoad.ts`: the fulfilled path returns `appliedSeqRef.current >= dispatchedAt`, the rejected path returns a flat `false`. In the mirror situations the list is in the identical state and the answers differ, shown by two probes against the shipped function: rejected-but-overtaken answers `false` while `appliedSeqRef 2 >= 1`, and resolved-but-overtaken answers `true`. The direction is safe, since a spurious refresh instruction is not a lie, but the expression on the fulfilled path would answer it correctly, and the docblock says "Resolves true when the list in front of the user reflects this load", which in that case it does. **Carried, not fixed: the direction is safe and the change is not free.**
- **`mayClear: true` on a rejected NEWEST load clears without painting, which is the exact unsoundness `mayClear` was introduced to remove, and the comment defending it overstates the recovery.** The docblock gives `mayClear`'s whole reason as "both are unsound for a response whose rows were never painted", and this path clears without painting, dipping the badge below the truth right after a save the server accepted (probe: rejected-newest badge 2 to 1). The comment says the alternative is "a badge one high until the user reloads", and a reload is not the only recovery: if the rejection left the entry alone, the next ordinary load clears it through clause 2 (probe: entry after the next load, 0, cleared), and that next load is routine, on mount, on a change to the Outbox view, or on the 4-second poll. So the real trade is "one high until the next load" versus "one low until the next load", and after a save the server accepted, one high is the truthful value. **Pre-existing behaviour, not a regression of this change, and reversing it is a behaviour decision Nick has not been asked to make. Carried.**
- **The `.catch` also catches throws from the `.then` body and reports them as a failed fetch, clearing the badge on rows the server never sent. (Routed back and fixed in round 2.)** `j?.items ?? []` does not check that `items` is an array, so a JSON error page with a non-array `items`, or a server shape change, makes the row mapping throw inside the fulfilled handler. The rejected handler then fires with fabricated empty rows and `mayClear: true`, on a rationale that reasons about the network rather than about our own code. Probe: `applyRows` threw, `appliedSeqRef` was never written, and the entry was cleared as though the fetch had failed. The shape is inherited from `origin/main`, but this file is now the concurrency oracle, so it is the place it matters.
- **The test header's count of the gate's arranged orderings was wrong. (Routed back and fixed in round 2.)** It said `scripts/gate-optimistic-save.mjs` "holds ONE arranged ordering per run"; that gate arms two, `parkNext = 1` for Case E(3) and `parkNext = 2` for Case E(5), each disarmed after. Meets check form (c) and was not blocked on, because the sentence is a count inside a rationale with no operational consequence and the argument it carries is sound.
- **The seam comment in `readerServerAdapter.ts` described the pre-`mayClear` behaviour. (Routed back and fixed in round 2.)** It said `loadOutbox` "still reconciles in-flight saves on every response, including a superseded or a rejected one", while `reconcileInFlightRows` returns `prev` untouched when `mayClear` is false, and `mayClear` is bound to whether the response painted. A superseded response makes the call and reconciles nothing. That file is what a future author reads before moving anything across the seam.

**Worth keeping from this round's verification, because it is the strongest evidence the design is right rather than merely untested:** the reviewer ran 4000 random interleavings of 2 to 5 overlapping loads, with random resolve, reject and settle order, against the real `runOutboxLoad` and `reconcileInFlightRows` over a model of `outbox` plus `inFlightSaves`, and found no stuck badge, no double count and no lying boolean. It also diffed the extracted `reconcileInFlightRows` body against the `origin/main` closure it came from and confirmed the 14 lines of logic are byte-identical apart from the removed `setInFlightSaves` wrapper and the added `|| !mayClear`.

## 2026-08-30 — review-code — RVBD-31 outbox refetch race, branch `rvbd-7-outbox-and-capture` (round 3) — 0 blocking at close, 3 rounds

Round 3 opened with one BLOCKING finding, and it was the SESSION'S OWN, not the implementer's: the
lane brief's `MONGODB_URL` row had a new sentence appended saying RVBD-70 had merged, while the
premise it replaced ("on `main` the app-side modules still fall back to
`mongodb://localhost:27019/riverbed`") was left standing three sentences above it. Merged `main`'s
`src/lib/mongoUrl.ts` has no fallback at all, and merged `CLAUDE.md` says so. The cell therefore told
a lane operator the failure mode was silent contamination of the neighbouring database when it is now
a loud boot failure, which sends someone hunting for rows that can no longer be written. Corrected by
deleting the stale premise before the push. **Recorded because the defect is the pattern, not the
sentence: appending a correction without retiring the claim it corrects leaves both readings in one
paragraph, and the stale half is the one a reader acts on.**

- **A 401 from the outbox route paints an EMPTY outbox over the user's real rows, clears every in-flight badge entry, and answers `true`.** `src/app/app-reader.outbox.ts` returns `Response.json({ ok: false, error: 'unauthorized' }, { status: 401 })` on an expired session, and `fetchOutbox` in `src/app/_frontend/readerServerAdapter.ts` never looks at the status: it is `const res = await fetch(...); return res.json()`. That body reaches the fulfilled handler, the new `Array.isArray(j?.items) ? j.items : []` yields `[]`, `painted` is true, and the load reports success. Probed against the shipped function: `items: undefined`, `null`, `{}` and `"oops"` all answer `true` with `[]` applied and `mayClear: true`. **Pre-existing on `origin/main`, not a regression of this change, and `readerOutboxLoad.test.ts` pins the behaviour deliberately.** Raised because the new array guard's own comment names "a 4xx or 5xx error page can still parse as JSON" as its reason for existing, and the only 4xx this route emits is the one it still lets through. The fix is a `res.ok` check in `fetchOutbox`, which is outside this change's scope.
- **The trailing `.catch`'s comment claims more than the code does, in two ways.** It says "It answers false, because nothing was painted, and it clears NOTHING". First, "nothing was painted" is false on one of its own listed paths: `applyRows` runs and `appliedSeqRef` is written BEFORE `reconcile`, so if `reconcile` throws, the list was painted (probe: `painted=true appliedSeqRef=1 answered=false`). The answer is conservative rather than wrong, but the stated reason is not the operative one. Second, the `reconcile` half of that protection is illusory in the real wiring: `reader.tsx` passes `setInFlightSaves((prev) => reconcileInFlightRows(...))`, and React runs that updater during render rather than synchronously inside the promise, so a throw inside `reconcileInFlightRows` surfaces as a render error and never reaches this handler.

**Worth keeping from this round's verification.** `inFlightSaves` cannot be left half-updated by a throw anywhere, by construction rather than by luck: `reconcileInFlightRows` reads `prev` and mutates only its copy (`const next = new Map(prev)`), so there is no intermediate state to observe even if it threw mid-loop. And "resolves rather than rejects" holds on every path including compound failures (fetch rejects, `applyRows` throws, `reconcile` throws, `getRetrying` throws, and fetch-rejects-AND-reconcile-throws all answer false without rejecting), which matters because three of the call sites are `void`-ed.

## 2026-08-31 — code-review — RVBD-63 per-lane Mailpit, branch `riverbed-61-lane-isolation` (round 1) — all fixed before commit

- **`pnpm mail:down` would have stopped the main checkout's Mongo. (Blocking, fixed.)** `scripts/lane-mailpit.mjs` ran `docker compose -p <lane> down`, which is a PROJECT teardown. In the main checkout the lane name is `riverbed`, which is the same compose project that runs the shared Mongo, so the command every lane is told to run at teardown would have stopped the database every other lane uses. The file's own header and `docs/lanes/README.md` both asserted the opposite ("it can never stop the main checkout's Mongo"), which is the more useful half of the finding: the claim was written from the intent rather than from the command. Now `docker compose -p <lane> rm -sf mailpit`, verified by running it in this lane and counting the surviving Mongo containers.

- **Deriving `SMTP_PORT` in the Vite config does not reach the app, and it was tried. (Fixed by reverting, with the measurement recorded in the config.)** The reading half of the mailbox split works: each lane's gates read that lane's Mailpit. The SENDING half is not guarded, because `src/lib/mailer.ts` reads `SMTP_PORT` and defaults to 1025, so a lane server started without it posts every magic link into the main checkout's mailbox. Setting `process.env.SMTP_PORT ??= String(laneSmtpPort())` inside the serve-only plugin looked like the fix and does not work: **nitro's dev server evaluates the mailer in a separate process, which does not see a `process.env` mutation made in the config.** Measured directly, by logging from both sides in one run: the Vite process held `1207` while the mailer logged `SMTP_PORT undefined`, and the mail landed on 8025. The spec also puts it out of scope ("the running app does not learn its lane", RVBD-70), so the value stays operator-supplied and `pnpm lane` prints the whole command with it filled in. **Recorded because the false start is the useful part: a `process.env` write in `vite.config.ts` looks process-wide and is not.**

- **The Docker ownership check compares against the WORKTREE even when `MAILPIT_URL` is explicit, and a reviewer correctly read that as a contradiction of the all-or-none decision.** It is not, and the distinction is now written into `assertMailpitBelongsToLane` and pinned by a test. The all-or-none rule governs three STRINGS and asks only that they name one install, which is why an explicit `MONGODB_URL` may name `riverbed-ci`. The ownership check asks whose CONTAINER holds a port, and the issue words it as "prove the Mailpit container belongs to my lane". A checkout is the only lane identity that exists; no variable names one, and adding one would be a second source of truth about the lane.

- **Three refusal messages had been left describing two values after `LANE_VARS` grew to three. (Fixed.)** `proveServerPairsWithDatabase` said "unset both", `gate-demo-suite.mjs`'s header said "Set both by hand, or set neither", and an inserted `.env.example` paragraph ran on into an unrelated production TLS sentence. Small individually; together they are the same failure as the round-3 entry above, which is that a correction appended without retiring the claim it corrects leaves both readings standing.

- **Three duplications collapsed after review, none of them behavioural:** `appPort` and `mailpitPort` shared a URL-to-port body, now `portOf`; the `mail` and `server` branches of `requireLane` were byte-identical refusal wrappers, now `refuseOn`; and `lane-info.mjs` reached the derived database by passing a fake empty environment to `mongoUrl`, which is now the env-blind `laneMongoUrl()` beside `lanePort()` and `laneSmtpPort()`.

## 2026-08-31 — code-review — RVBD-64 lane-aware mail, branch `riverbed-61-lane-isolation` (round 1) — all fixed before commit

**The live proof of the acceptance criterion, recorded here because the handoff is gitignored.** The
lane's dev server was started with `SMTP_PORT` and `SMTP_HOST` explicitly REMOVED from the
environment (`env -u SMTP_PORT -u SMTP_HOST … pnpm dev`), and one sign-in code was requested through
`POST /auth/email-otp/send-verification-otp`. This lane's Mailpit on 8207 reported `"total":1` for
that address; the main checkout's Mailpit on 8025 reported `"count":0` for it against 500 stored
messages. Before this change the same run delivered to 8025. `node scripts/access-matrix.mjs`, which
signs in through the same mail path, passed against that server, and `node
scripts/gate-lane-mismatch.mjs` passed with all nine refusals.

- **`.env.example` shipped `SMTP_PORT=1025` under a new paragraph telling a lane not to set it.
  (Fixed.)** Both review axes found it independently, and it is the whole bug walking back in through
  the file a lane COPIES: the launcher fills the port in only when it is unset, so a copied literal is
  the main checkout's mailbox arriving in every worktree. The line is gone; the production block still
  names 465, and the main checkout now derives the 1025 the line used to carry.

- **Two sentences in `docs/plans/riverbed-v1-phase-6-deploy.md` still described the deleted
  expression** `Number(SMTP_PORT) === 465`. Corrected to name the resolver, and the plan now also
  records that production has NO fallback and that the refusal arrives on the first send rather than
  at boot, which is the operational consequence of building the transport lazily.

- **The lazy transport's trade-off was in the code comment but in no document. (Fixed.)** An
  import-time throw would fail anything that merely reaches the mailer in the module graph, a
  production build included, so the refusal is deferred to the first send. `docs/lanes/README.md` now
  says so, and says a mail change is not done until one real sign-in code has been sent.

- **The comment-stripping helper the convention scans share had reached three copies. (Fixed.)** It is
  now `scripts/lib/source-scan.mjs`, imported by `scripts/lib/lane.test.mjs`,
  `scripts/lib/dev-launch.test.mjs` and `src/lib/smtpPort.test.ts`. These scans exist to catch a
  detector that has quietly stopped matching, so a detector that disagrees with its own twin is
  exactly the failure they are for.

## 2026-09-09 — code-review — RVBD #106 source-reading gate assertions, branch `riverbed-103-audit-findings` (round 1) — all fixed before push

Two axes ran in parallel against `a253c87`. Standards found five hard violations and four
judgement calls; Spec found four. Every one is fixed in the follow-up commit on this branch.

- **`gate-features.mjs`'s header still promised assertions the same commit deleted, and still
  deferred one it retired. (Fixed.)** It advertised a hardcoded-copy scan and an inline-style scan
  over the route source, both of which had become observations on the served HTML and on the Payload
  edit round trip, and it still said the /blog nav check was "deferred to Phase 4, proven by
  inspection" while a comment 200 lines below said `gate-blog.mjs` discharges it live. The same shape
  appeared in `gate-optimistic-save.mjs`'s anchor comment, which described a `slice(0, undefined)`
  failure mode for an assertion that no longer existed. **This is the round's lesson: a commit that
  converts an assertion has to re-read the block comment ABOVE it and the file header, because
  neither shows up in the hunk being edited.**

- **Four comments narrated the diff rather than naming the constraint. (Fixed.)** `CODING_STANDARDS.md`
  rule 1 forbids "a description of what the diff changed", and "a `NAV_ITEMS` source scan stood here
  while /blog did not yet exist" is exactly that, as is "that sentence is the naming RVBD #106 asks
  for". The rewrite rule applied throughout: state what the check holds and why nothing at run time
  can state it, never what used to be in its place.

- **Two duplicate assertions survived the conversion. (Fixed.)** In `gate-optimistic-save.mjs`, making
  the `!outcome.ok` anchor a precondition silently turned `trackAt !== -1` into a subset of
  `trackAt > guardAt`. In `gate-demo-fixture.mjs`, importing the fixture produced a
  `DEMO_ITEMS.length > 0` line twelve lines above a `>= 5` one. Both are the same trap: a conversion
  strengthens one assertion and leaves its weaker neighbour standing.

- **`gate-probe.mjs` judged two sites in one block by two different standards. (Fixed.)** The
  behavioural assertion that replaced them proves no EXCLUSION is applied, which discharges the
  `not_in` site and cannot touch the `collection: 'item-states'` one: a probe that READS those rows
  without excluding on them returns an identical body. That is the same "a fan-out is a COST rather
  than an outcome" argument the same commit used to KEEP the `payload.count` check. The
  `item-states` assertion is restored beside it, with the cost argument written out.

- **The AC 14 position check went the whole way rather than half.** The review noticed that a
  surviving source assertion greps `reader.tsx` for the ORDER of a `track()` call relative to a
  guard, while its neighbour had just been deleted on the argument that the runtime half states the
  same rule better. Re-examined and deleted: firing at dispatch, from `apply`, from `rollback`, from
  `onError`, or not at all each turns one of three runtime beacon counts red. The surviving
  structural assertion is the call-SITE count, which is the one thing a runtime count cannot see.

- **The two `\sstyle="` conversions gained breadth and lost branch coverage, and now say so.**
  `CODING_STANDARDS.md` rule 2 requires a test to state its own limits. One server-rendered response
  is one branch, so an inline style on a client-only render or behind the open mobile drawer passes.
  Both comments name the limit and name the manual step that covers it today. **Phase 3's Step 5 is
  NOT that step**, which a first draft claimed: Step 5 is the production Lighthouse a11y/SEO run and
  it closed on 2026-07-24.

- **A pre-existing `gate-features.mjs` defect, recorded because it was found rather than looked for.**
  The `editorialQuote` emphasis check compared the raw stored phrase against rendered HTML. React
  escapes `'`, so the seeded "it isn't your fault" reaches the page as `it isn&#x27;t your fault` and
  the gate reported a missing highlight against a page that renders one correctly. It would have
  passed only for a phrase with no punctuation in it. Fixed by escaping the stored phrase first.

- **Three duplications collapsed, none of them behavioural:** the precondition call-site paragraph had
  been written out near-verbatim at eight sites while `scripts/lib/precondition.mjs`'s own header
  already carried the argument, so each site now states only its site-specific reason plus a pointer;
  `gate-capture-consumers.mjs` extracted one literal through `readSingleQuoted` and the next by
  inline regex, and now uses the helper for both; and three assertion messages carried a `?.` on a
  value the destructuring `await import()` above them had already proved.

## 2026-09-11 — cross-lane finding — epic #66, `riverbed-66-removal` lane, relayed to the integration branch

Not a review round. One finding, raised by the lane implementing #82 and recorded here rather than in
`CLAUDE.md`, because it is needed when a gate is written and not on every session.

- **A scroll container left at the default `overflow-anchor: auto` can keep a scroll-position promise
  on the application's behalf, so a mutation test passes against code that does nothing. (Advisory,
  test-validity.)** Hit for real, not reasoned: the outbox removal mutant SURVIVED `gate-mode` until
  the lane set `overflow-anchor: none` on the outbox scroll container, because Chromium was
  performing the compensation for free. WebKit implements no scroll anchoring at all, so the desktop
  run was flattering a build that would jump on a phone. The rule that follows: **where an assertion
  turns on a scroll position holding still, prove WHICH mechanism holds it before trusting the
  mutation.** `scripts/gate-mode.mjs`'s mutation-testing header records the INCIDENT (the outbox
  mutant survived, the container now opts out, `ReaderOutboxView` carries the argument); it does not
  yet state the rule, and the lane has been asked to add it. Until it does, this entry is the only
  place the rule is written down. — related to the 2026-08-27 review-code phase-6
  entry on `overflowAnchor: 'none'` reaching `/demo`, which is the same property seen from the
  opposite side: that entry argues the cost of setting it, this one the cost of leaving it unset.
- **The measurement that backs the epic's rejection of CSS scroll anchoring as the compensation
  mechanism, recorded because it was previously only a code comment.** On `ReaderItemList.tsx`'s grid
  container, removing one row moved `scrollTop` from 400 to 244 under `auto`, and moved the anchor
  156px under `none`. That is why the grid container sets `overflow-anchor: none` deliberately: its
  gate measures the application's own correction rather than the browser's.

## 2026-09-11 — cross-lane finding — epic #66, `riverbed-66-removal` lane, follow-up to the entry above

Appended rather than folded into the entry above, because this log is append-only and an earlier
entry is never edited to reflect a later understanding.

- **Correction to the entry above: the rule now IS stated in `scripts/gate-mode.mjs`'s header.** That
  entry says the header records only the incident and that the log is the sole place the rule is
  written down. Both halves stopped being true at `0142bb7` in the `riverbed-66-removal` lane, read
  back and verified. The header states the rule in its own right, names both engines, and cites
  `ReaderItemList.tsx`'s grid comment as the standard.
- **The bound on that rule, which is not obvious and which the entry above does not carry.
  (Advisory.)** It does NOT follow that every scroll container should opt out of scroll anchoring.
  Proving which mechanism holds a scroll position can also answer "the browser's, and it cannot act
  here at all". #90's diagnosis measured exactly that on the unread list: the virtualizer's rows are
  absolutely positioned and moved by `transform`, which scroll anchoring does not track. With the
  application's own compensation suppressed and `overflow-anchor` left at `auto`, the content jumped
  the full 520px and `scrollTop` did not move one pixel; forcing `overflow-anchor: none` changed no
  measurement across eight legs, and WebKit behaved identically. **Adding it there would change
  nothing and a gate asserting it would pass vacuously**, which is the outcome #90 set out to avoid.
  Prove it per container; do not generalise from either answer.
- **The grid's compensation carries a stated tolerance of about 2px per pass, and #90 did not probe
  the grid. (Advisory, for anyone asserting on grid scroll position.)** The grid's compensation is
  MEASURED rather than computed, which is where the tolerance comes from. #90's diagnosis is about
  the list, which is what its hypothesis named.
- **#90's reported jitter did not reproduce as displacement, and the frame cost did. (Advisory,
  recorded because it redirects where a timing assertion should look.)** Eight legs, two engines,
  about 45,000 frames, zero frames of unexplained movement. What reproduces is cost: the retirement
  pass performs a `flushSync` commit, a forced layout and a scroll write once per RETIRING ROW, at a
  cadence set by the virtualizer's range change, which is the reader's own scrolling rather than the
  dwell. Write frames took 78ms against a median of 8ms, and one batch of six expired dwells was
  answered by anywhere from 1 to 72 separate passes. Full numbers at
  `docs/diagnoses/riverbed-90-jitter.md`, committed at `f299fa4` in that lane.
- **#90 is NOT closed by that measurement.** Nick reports that the items did visibly move up for him.
  The lane is chasing the gap between the measurement and the report. Recorded so a later reader does
  not mistake "no displacement measured" for "no defect".

## 2026-09-11 — cross-lane finding — epic #66, `riverbed-66-removal` lane, second follow-up

Appended, not folded in. The block above must not be read on its own after this one exists.

- **Correction to the block above: the frame cost is NO LONGER offered as an explanation of what the
  reporter saw, and #90 is a confirmed DISPLACEMENT.** The block above says #90's jitter did not
  reproduce as displacement and records the frame cost beside it, which reads as the leading
  explanation. Nick has since answered the one question only he could: the items VISIBLY MOVED UP, on
  his phone, AS HE SCROLLED. Frame cost moves nothing, so it is provably not what he saw. The correct
  reading of the block above is now "displacement confirmed by the reporter, on a platform the probe
  could not reach", never "no displacement, therefore no defect". Amended in the lane at `5f36767`,
  read back and verified; the diagnosis carries it as section 7.
- **Why the probe missed it, recorded because it is a standing limit of this repo's gate suite rather
  than a defect in the probe. (Advisory.)** The `mobile` leg ran Playwright's Chromium at 390x844
  driven by `Input.synthesizeScrollGesture`, which is a phone-SHAPED viewport with synthesised touch,
  and the WebKit legs ran DESKTOP WebKit, which is the engine without the platform's scroller. No leg
  covered a compositor-driven momentum scroll on a real device. Section 6 of the diagnosis recorded
  that gap BEFORE the reporter's answer arrived, which is what makes this an amendment and not a
  correction.
- **The epic's accepted-proof order INVERTS for #90 alone.** This epic accepts Chromium at 390px as
  proof, with Nick's phone as final acceptance. For this one defect the phone is the ONLY proof,
  because the observable cannot be produced in this suite at all. #90's acceptance criteria therefore
  cannot be written until Nick makes one observation on his own device against `0142bb7` or later.
- **The frame cost is a separate ticket, and its observable is already written and build
  independent.** Section 5's Observable A: count the `removeWithCompensation` calls answering ONE
  batch of expired dwells, and assert ONE rather than N. Block A of `gate-retirement.mjs` already
  stands where that is measurable. Today the count is 1 to 72 depending on how the reader scrolls,
  because trigger 1 is the virtualizer's range change and the pass's own `scrollTop` write changes
  that range.
- **Prefer the COUNT to the milliseconds in that ticket. (Advisory, measurement validity.)** Every leg
  ran against the dev server's React DEVELOPMENT build, with `runWithFiberInDEV` in the captured
  stacks, so the 78ms against an 8ms median recorded in the block above is an UPPER BOUND rather than
  the shipped cost. The ratio is the finding; the absolute numbers are not.

## 2026-09-11 — suite run — epic #66 integration branch, the 74-member reader suite (run 1)

74 gates in 60.7 minutes. 73 members exited 0 on their first run. `gate-kick-failure.mjs` exited 1 and
passed on the suite's own classifying retry, which the suite deliberately does not let make the run
green: the exit code reflects the FIRST result.

- **`gate-kick-failure.mjs` case 6 was a hand-tuned window, and the two numbers that made it one were
  written independently. (Advisory, test-validity, FIXED in this run.)** The leg holds
  `/app-reader/unread` open for 25 000ms and waited 20 000ms for the failure text, so only 5 000ms of
  the hold remained for the rest of the leg to overrun in. Delivery rides `useNewItemsProbe`, which
  polls at `ACCEL_MS` 3 000ms inside a 90 000ms window after a Refresh, so the margin LOOKED enormous.
  Under the loaded 74-member run it was consumed. The wait is now 10 000ms against a delivery measured
  at about 2 000ms, the hold is unchanged, and the file states that neither number may be edited alone.
- **The same leg could not distinguish "the product delivered nothing" from "the poll never ran", and
  that ambiguity cost a run to classify. (Advisory, FIXED.)** A `requestfinished` counter on
  `/app-reader/probe` now runs across the wait and is asserted before the delivery assertion, so a bare
  timeout is attributable. The threshold is ONE tick, not two: the wait returns the moment the failure
  appears, so demanding two would assert that the product was SLOW.
- **The leg's teardown waited on a number rather than on the event. (Advisory, FIXED.)** It was
  `await sleep(26_000)`, tied by hand to the 25 000ms hold and needing a matching edit every time the
  hold moved. It now polls the flag the route handler itself sets, with a deadline only so a handler
  that never runs cannot hang the gate.
- **`gate-kick-failure.mjs` IS NOT RE-RUNNABLE BACK TO BACK, and this cost a wrong diagnosis before it
  was understood. (Advisory, NOT fixed.)** A repeated run exhausts the manual-refresh throttle and case
  7 then fails with `got all-throttled`, which does not name the throttle as the cause. Three
  consecutive runs while fixing case 6 produced that failure, and the first inference drawn from it was
  that a longer hold had broken case 7 through `cursorRef` moving under `nextProbeState`. **That
  inference was wrong and was nearly committed to the gate as fact.** The gate clears `feedFetchClaims`
  and `refresh-outcomes` at each case and does not clear the manual-refresh limit. In the suite it runs
  once after a prefix-wide purge, so the suite never sees it.

## 2026-09-13 — implement — #133, the render-test harness (riverbed-95)

Two findings, both measured, both changing what the ticket said would happen.

- **`vitest.config.ts` COULD NOT STAY UNCHANGED, and the ticket's AC 2 is wrong rather than
  unmet.** Vitest loads `vitest.config.ts` INSTEAD of `vite.config.ts` rather than merging the two,
  so the project's `@/` → `src/` alias does not exist in a test run. The 67 pure-unit files never
  noticed because every one of them imports by relative path. The first render test mounts real
  components, and `src/app/_frontend/reader/ReaderShell.tsx` imports `@/components/ui/sidebar`, which
  failed to resolve: `Failed to resolve import "@/components/ui/sidebar" ... Does the file exist?`.
  The fix is one `resolve.alias` entry restating the mapping `vite.config.ts` already declares. That
  mapping is now written in three places (vitest config, vite config, `tsconfig.json` paths) and the
  vitest config says so, because a change to one alone splits the test run from the build.

- **THE MUTATION THE TICKET NAMES NO LONGER FAILS, AND THE DEFECT IT NAMES IS NO LONGER
  REACHABLE.** Both historical forms of the `useRef` resolution were restored by hand in
  `src/app/_frontend/demo.tsx` (`portalContainer: frameRef`, the exact shape at `9f4a4a1`, and
  `portalContainer: () => frameRef.current`). The test PASSED against both. The cause is a second,
  unrelated change: `ReaderSidebar` now calls `useSidebar()` for AC 19's selection focus, which it did
  not at `9f4a4a1`. `openMobile` is in that context value, so opening the drawer re-renders
  `ReaderSidebar` itself, which re-runs `resolveContainmentFrom` and re-reads the ref after it has
  attached. The stale `container={null}` prop the original defect turned on cannot form.

  **The `useState` form stays.** The resolution is correct today only by an accident in a different
  module, and one edit to `ReaderSidebar`'s context use would re-arm the defect silently.

  **⚠ SO #95's MOTIVATING DEFECT IS STILL UNWITNESSED BY ANY TOOL, and the substitute mutation below
  is not of equal value.** It witnesses the stale-container defect CLASS; it does not witness the
  specific `useRef` form, because that form cannot be made to fail today. The `useState` shape is
  still guarded by a comment alone. Whoever re-opens this should look for a test that removes
  `ReaderSidebar` from the path, not read this entry as the job being done.

  **A real mutation was found and the test fails on it**: drop `frameEl` from the `capabilities`
  memo's dependency list in `demo.tsx`. The memo then keeps the closure that captured `frameEl` as
  null, `portalContainer()` answers null forever, `Sidebar` renders nothing, and the test fails with
  `TestingLibraryElementError: Unable to find an accessible element with the role "dialog" and name
  "Sidebar"`. That dependency carries a comment calling itself load-bearing; this is the first test
  that makes the comment checkable.

  **Consequence for the demo gate retirement audit (#134, #136, #137): unchanged.** This finding
  narrows what the render test witnesses, it does not widen it. No gate is cleared by it.

- **The accessibility prerequisite (#132) was already satisfied and was closed without a code
  change.** `src/components/ui/sidebar.tsx` has rendered an `sr-only` `SheetTitle` reading "Sidebar"
  since `6d46480`, the shadcn `Sidebar` migration. Radix 1.1.19 sets `aria-labelledby` on the dialog
  content unconditionally. The spec's "the drawer renders as a dialog with no title" was stale when it
  was written.

## 2026-09-13 — gate run — `pnpm gate:demo` in lane riverbed-95 (during #133)

- **`gate-waitlist-anchor.mjs`'s MOBILE leg is a fixed-time wait and it is FLAKY. (Advisory, NOT
  fixed, and deliberately not: #133 states that no gate is modified in that ticket.)** Measured on the
  same tree, in one sitting: FAIL, FAIL, PASS. Both failures were
  `mobile CTA reaches a page that has a #waitlist element`, with `top nullpx`, meaning `#waitlist` was
  absent from the document entirely rather than out of view. The leg clicks
  `marketing-waitlist-cta-mobile`, then `await sleep(1200)`, then measures. Nothing waits for the
  landing page, so a dev server that compiles `/` slowly is measured mid-navigation and reads as a
  broken anchor. The desktop leg has the same shape and showed the same instability from the other
  side: one run reported `top -215px`, an element scrolled well past the viewport, and PASSED because
  its box still intersected.

  The fix is to wait for `#waitlist` rather than for a number, on all three legs.
  `gate-kick-failure.mjs`'s teardown entry above is the same defect and the same correction.

  The gate PASSES at the branch point `f351589` and PASSES on this branch, so this is not a
  regression from the render harness. It is a pre-existing timing window that the harness work
  happened to expose by running the suite in a cold lane.

## 2026-09-13 — audit — #134, the five large demo gates against the retirement rule (riverbed-95)

Five verdicts, one per gate, under #134's rule: a demo gate is retired only when it is DEAD (it
asserts a fact about code that no longer exists) or SUPERSEDED (every one of its assertions is free
of measured boxes, computed styles, scroll positions and touch-only affordances, AND the render test
from #133 now holds its fact). One geometric assertion keeps the whole gate.

**No gate script was read for retirement outside this batch, and none was modified or deleted.** The
deletions #137 performs are justified by these records; this entry performs none of them.

**⚠ THE SECOND CONDITION CANNOT BE MET BY ANY GATE TODAY, AND THAT IS THE HEADLINE, NOT A DETAIL.**
#133 shipped ONE render test, `src/app/_frontend/demo.test.tsx`, holding ONE fact: on a phone,
`/demo`'s navigation drawer is in the demo frame's subtree before any feed data arrives. "Superseded"
requires a render test that HOLDS the gate's fact, and coverage overlap is explicitly not evidence
here, so no gate in this batch clears clause B regardless of what clause A says about it. Four of the
five also fail clause A outright, and those four would stay whatever the render suite grows into.
The fifth, the outbox gate, fails clause B ALONE, which makes it the only member of this batch a
future render test could ever retire.

### 1. `scripts/gate-demo-reading.mjs` (883 lines) — KEEP

`AC 8: list/comfortable rows are 104px`.

The row's rendered CSS height is read with `getBoundingClientRect()` and compared to `ROW_HEIGHTS`'
entry exactly, at all three densities. The gate's own comment states why the equality is the product
fact and not a styling detail: nothing wires up `measureElement`, so a virtualized row whose real
height disagrees with the declared one is never corrected and the rows overlap. jsdom performs no
layout, so a render test reads no height at all and cannot distinguish 48 from 104 from 144.

### 2. `scripts/gate-demo-outbox.mjs` (317 lines) — KEEP

`AC 14: the rendered capture matches the hand-authored golden markdown exactly`.

**⚠ THIS IS THE ONLY GATE IN THE BATCH THAT PASSES CLAUSE A.** It measures no box, reads no computed
style, scrolls nothing and emulates no touch; the whole gate is presence, text and status attributes
plus `page.clock`. It is kept on clause B alone: the golden comparison is the fact this gate exists
for, nothing else in the repository holds it against the demo's rendered output, and the render suite
is one test about a drawer.

Two things a future superseding test must carry, recorded here so #137 does not read "passes clause
A" as "retire":

- **The comparison is `textContent` against the WHOLE string, never `innerText` and never
  fragments.** `innerText` is layout-aware and collapses the blank line separating the header block
  from the body, which is the separator the comparison exists to hold. jsdom does not implement
  `innerText` faithfully, so a render test that reaches for it holds nothing.
- **The save is reached through a HOVER-REVEALED control.** The row's `save` sits in a container that
  is `opacity-0` with `pointer-events: none` until `group-hover`. That is not one of the four
  disqualifiers clause A lists, so it does not keep the gate by itself. It does mean a render test
  would click a control that jsdom makes unconditionally present, and would therefore stop proving
  the control is reachable at all.

### 3. `scripts/gate-demo-phone.mjs` (364 lines) — KEEP

`AC 21: the drawer lies inside the frame`.

The assertion compares the drawer's `getBoundingClientRect()` against the frame's on all four edges
with a 2px tolerance, after waiting for the entrance transform to settle to `none`. It is a different
claim from the subtree check beside it (`the drawer is portalled into the frame`), and the subtree
check is the one the #133 render test now holds. The gate's own header already says it cannot prove
what a reader might assume it proves; this record does not widen it. Measured at 400ms the drawer
sits at left 20 against a frame at left 24 on a completely correct build, which is exactly the
distinction jsdom has no instrument for.

### 4. `scripts/gate-demo-chrome.mjs` (289 lines) — KEEP

`the shell fills the frame even when the viewport is shorter than the frame`.

Two measured heights required to agree within 2px, at a 375x400 viewport chosen so that `h-dvh` and
`h-full` diverge. The gate records that deleting `sizing` from the capability object passed all
twenty-four assertions above this one, so this is the single assertion holding `layout.sizing`.

### 5. `scripts/gate-demo-swipe.mjs` (249 lines) — KEEP

`AC 11: the row follows the finger during the gesture`.

Sampled MID-GESTURE, with the finger still down, through CDP touch events, and asserted as a computed
`transform` that is not `none`. It is a computed style and a touch-only affordance at once, and it
reads no box. A tap has no mid-gesture to sample and a release settles the row back, so even a real browser
cannot hold this fact without the held touch; jsdom has neither touch nor transform.

### The suite run

`pnpm gate:demo` in lane riverbed-95, on this tree, twice: **16 members selected both times, floor 16,
15 of 16 green both times.** The one failure is `gate-waitlist-anchor.mjs` on each run, which is the
pre-existing flake already written up in the 2026-09-13 gate-run entry above, with the same `top
nullpx` signature meaning `#waitlist` was absent from the document rather than out of view. This
ticket changes no executable code at all, so the run confirms the tree is unmoved rather than
exercising anything new.

**⚠ THE FLAKE IS NOT RANDOM, AND THE NEW MEASUREMENT NARROWS IT: IT FAILS UNDER SUITE LOAD AND PASSES
ALONE.** Run alone on the same tree, three times in a row: PASS, PASS, PASS. Run as the sixteenth
member of the suite, twice: FAIL, FAIL. The failing LEG moves between runs (the banner CTA once, the
desktop and mobile CTAs the next time) while the signature does not, which is what a fixed `sleep`
measured on a loaded machine looks like. The fifteen gates ahead of it leave the machine busy and the
1200ms wait expires mid-navigation. The correction is the one already recorded: wait for `#waitlist`
rather than for a number, on all three legs.

**IT IS NOT FIXED HERE, AND THAT IS A CHOICE THE TICKET MAKES.** #134's acceptance criteria forbid
deleting or modifying any gate script, without qualification, so the fix belongs to its own ticket.
`gate-waitlist-anchor.mjs` is also not in this batch, and it runs in no CI workflow, so it blocks no
pull request.

**⚠ AND #134 ALSO FORBIDS OPENING THE TICKET THAT FIX BELONGS TO ("No new issue is opened by this
work"), WHICH LEAVES THE DEFECT WITH NOWHERE TO GO.** Two acceptance criteria point in opposite
directions here and a record that says "someone else's ticket" without naming one is how a defect
gets lost. **So THIS ENTRY is the carry-forward, and it is the only durable one.** `docs/HANDOFF-*.md`
is gitignored (`.gitignore:11`), so the lane handoff repeats it for whoever works in this worktree
and dies with the worktree; this file is committed and merges by union, so it reaches `main`.

**The obligation, stated so it can be checked: whoever opens this lane's pull request opens the issue
for `gate-waitlist-anchor.mjs` and names it in the body.** This ticket may not open it.

## 2026-09-14 — audit — #136, the nine smaller demo gates against the retirement rule (riverbed-95)

Nine verdicts, one per gate, under #136's rule: a demo gate is retired only when it is DEAD (it
asserts a fact about code that no longer exists) or SUPERSEDED (every one of its assertions is free
of measured boxes, computed styles, scroll positions and touch-only affordances, AND the render test
from #133 now holds its fact). One geometric assertion keeps the whole gate.

**No gate script was modified or deleted, and no gate outside the demo fence was AUDITED.** The
deletions #137 performs are justified by these records; this entry performs none of them. One
out-of-fence script, `scripts/gate-optimistic-save.mjs`, is CITED by line in verdict 6, purely to
close a standing confusion between two similarly named files. It receives no verdict and no clause A
or clause B analysis, and nothing in it is touched.

**The citing convention below is the line of the `assert(` CALL, not the line of its message.** A
multi-line `assert(` puts the message one or two lines lower, and citing the message instead makes a
verdict look off by one against `sed -n`. Every line number here was re-read against the file after
the verdicts were written.

**⚠ THIS BATCH INVERTS #134's, AND THAT IS THE HEADLINE. SIX OF THE NINE PASS CLAUSE A.** In #134
four of five gates carried a measured box, a computed style or a touch gesture, and would stay
whatever the render suite grew into. Here only three do: the frame gate, the accessibility gate and
the shortcuts gate. The other six (shell, modules, stateless, optimistic, fixture, banner) measure no
box, read no computed style, scroll nothing and emulate no touch. **All nine are still KEEP**,
because clause B is unmet for every one of them: #133 shipped ONE render test,
`src/app/_frontend/demo.test.tsx`, holding ONE fact, and coverage overlap is explicitly not evidence
here. So six of these nine are gates a FUTURE render test could retire, against one of five in #134,
and that is where #137's successors should look.

**⚠ SIX PASSING CLAUSE A IS NOT SIX READY TO GO, AND THE REASON IS THE HARNESS CONTRACT ITSELF.**
`src/test/renderDom.ts` lines 7 to 31 permit exactly five assertable things: presence, absence,
accessible name, visible text and containment. It forbids implementation identifiers and internal
state outright, and it states that `data-testid` is a locator of last resort and never the subject of
an assertion. Three of the six clause-A passers assert subjects that contract forbids today (the
modules gate's `present(testid)` calls, the optimistic gate's `data-count` value, the stateless
gate's `localStorage` snapshot), and two assert facts that have no DOM existence at all. Clause A
measures the INSTRUMENT. The contract measures whether the fact is even expressible. Both have to
clear before a retirement.

### 1. `scripts/gate-demo-frame.mjs` (236 lines) — KEEP

`the desktop sidebar rail lies inside the frame` (L167).

Fails clause A outright: eight computed-style and measured-box reads, including the frame's
`position: relative` (L131) and `contain: paint` (L134). The named assertion is the sharp one because
the rail is NOT portalled, so subtree membership says nothing about it, and the only observable that
separates an honoured `containment: 'framed'` from a dropped one is the rail's laid-out box against
the frame's. jsdom evaluates no stylesheet, so `h-svh`, `absolute` and the frame's border box all
resolve to zero-sized rects and the containment check would pass on every build. The #133 render test
says exactly this about itself at its lines 53 to 57.

### 2. `scripts/gate-demo-shell.mjs` (232 lines) — KEEP

`AC 12 positive control: ${testid} IS present on /reader` (L214).

Passes clause A. Kept on clause B alone. The assertion is a CROSS-ROUTE PAIRING measured in one run:
each of the six host-only testids must be absent on `/demo` (L141) and present on `/reader` (L215),
in a second browser context signed in over real OTP mail. A render test renders one component tree
against a mocked adapter, so it can neither authenticate a user nor bring up the server-backed
`/reader` route, and therefore cannot express the pairing at all. Without the pairing the six absence
checks stop testing anything the moment somebody renames a testid, which is the documented 2026-08-10
escape recorded in the gate's own header.

**⚠ TWO ABSENCE CHECKS IN THIS GATE ARE PERMANENTLY VACUOUS AND ARE LEFT IN PLACE ON PURPOSE.**
`data-testid="dismiss"` (L164) and `data-testid="demo-capture"` (L166) exist nowhere in `src/`,
verified by grep, so neither can fail again. They are not a retirement argument: an absence check
whose subject is gone is doing the job it was written for. L165 is L164's live positive control and
must stay with it. Recorded here so #137 does not rediscover them as a finding.

### 3. `scripts/gate-demo-shortcuts.mjs` (215 lines) — KEEP

`AC 20(d): nav-mobile-toggle is not actionable behind the frame drawer` (L196).

**A grep for the four disqualifiers returns nothing in this file, and the gate still fails clause A
on substance.** `actionable()` at L80 is `page.click(sel, { trial: true })`, which runs Playwright's
full actionability wait: visible with a non-empty bounding box, stable across animation frames, and
receiving pointer events by hit test. The library performs the measurement instead of the gate, which
is the same shape as the accessibility gate below. The fact asserted is modality, decided by paint
order, the overlay's box and `elementFromPoint`. jsdom has no layout and no hit testing, so every
element there is equally clickable, and a render test could only assert `aria-hidden` or a prop,
which is a weaker and different fact.

### 4. `scripts/gate-demo-modules.mjs` (210 lines) — KEEP

`AC 26(b): the sequence reached every rendersDom module in the manifest` (L197).

Passes clause A. Kept on clause B. The path to `empty-state` (L179 to L194) goes `row.hover()` then
click `mark-read`, and `ReaderRow.tsx:717` gates those buttons behind `opacity-0` with
`group-hover:[&_button]:pointer-events-auto`. jsdom evaluates no stylesheet, so `pointer-events` does
not exist there and the click succeeds whether or not the affordance is reachable by a person.

**⚠ ONE ASSERTION IN THIS GATE IS UNSUPERSEDABLE BY ANY RENDER TEST IN ANY ENVIRONMENT.** L111 pins
the set of manifest testids emitted by more than one module, and it does so by reading each module's
FILE off disk (L105), not by opening a page. A testid in the DOM carries no record of which module
emitted it. If #137's successors ever retire this gate, that assertion has to MOVE, not be dropped.

### 5. `scripts/gate-demo-stateless.mjs` (211 lines) — KEEP

`AC 16: the pass issued zero writes to the app origin` (L186).

Passes clause A. Kept on clause B. jsdom has no network stack and no request-interception surface, so
a render test can only observe traffic by replacing the transport with a mock, at which point it
asserts the mock and not the route. The assertion is also a whole-session property across about
twenty interactions plus a reload (L189), and jsdom performs no navigation, which takes the reload
assertions at L192 and L199 with it.

**The theme block at L87 to L118 is INERT BUT NOT DEAD, and its skipped state is not evidence it can
go.** `demo.tsx:1520` still passes `setTheme={NOOP}` because `capabilities.themeControl` is false, so
`reader-theme-dark` does not render on `/demo` and the `count()` guard skips every run. It is the only
place that would notice that `NOOP` becoming a real writer, and it costs one `count()` call.

### 6. `scripts/gate-demo-optimistic.mjs` (175 lines) — KEEP

`AC 28: two overlapping marks on ONE item are counted as two` (L156).

Passes clause A. Kept on clause B, and it is the most plausible future supersession candidate in this
batch, because its fact is about state transitions rather than network, files or navigation. Two
things block it today. The subject is the numeric value of `data-count`, which the `renderDom.ts`
contract forbids twice over, as internal state and as a testid used as a subject. Mechanically the
assertion samples every animation frame from INSIDE the page during a 300ms window opened by two
un-awaited real clicks (L147 and L148), and jsdom has no paint loop to reproduce that overlap.

**This gate has NO analytics dependency, and the confusion is worth closing.** The gate that needs
beacons is `scripts/gate-optimistic-save.mjs`, at its L212 and L480. This one reads a plain DOM
attribute rendered at `demo.tsx:1382` and `:1383`, so it runs in a worktree with no analytics env. Its whole
oracle is `FIXTURE_WRITE_SETTLE_MS = 300` at `readerFixtureAdapter.ts:248`: anything that makes the
fixture adapter resolve synchronously reduces every assertion in the file to a tautology.

### 7. `scripts/gate-demo-fixture.mjs` (149 lines) — KEEP

`no import statements at all in src/fixtures/demoData.ts` (L73).

Passes clause A completely, because there is no page, no viewport and no DOM anywhere in the file.
Kept on clause B. The assertion's live counterpart is the bare-Node `await import()` at L49, and that
PAIR is what no render test can reproduce: a render test runs inside Vitest's Vite pipeline with this
app's resolver, aliases and `src/` module graph available, so a server-only import in `demoData.ts`
would resolve cleanly there and score as a pass. The rule being defended is consumability by the
Remotion webpack bundler, which has none of that, and the only instrument that imposes the condition
is loading the module in a bare Node process outside any bundler.

Three facts here are not render facts at all and would have to be carried elsewhere: the type
declarations (L74 to L79) have no runtime existence, AC 17's positional pins (L126 to L129) protect
`video/Walkthrough.tsx` which is not React DOM, and the L138 drift check already lives in Vitest.

### 8. `scripts/gate-demo-a11y.mjs` (135 lines) — KEEP

`AC 24: no WCAG A/AA violations at ${width.name} in ${theme}` (L120).

Fails clause A, and the library performs the read on the gate's behalf. `TAGS` at L46 pins
`wcag2aa`, which includes axe-core's `color-contrast` rule: axe resolves foreground and background
colour, opacity and font size against the real cascade, and uses element geometry for overlap and
visibility. jsdom evaluates no stylesheet and runs no cascade, so `getComputedStyle` there returns
declared inline values and not the resolved colours the rule needs. The assertion is additionally a
four-point fact across two viewport widths and two themes (L104 to L126), and jsdom has no viewport
and no media-query evaluation.

Two traps for anything that ever carries the landmark half: the axe tag filter ALONE passes a page
with two `main` elements, because the landmark rules are tagged `best-practice` and fall outside the
four pinned tags, so L94 and L95 must both be asserted; and the region label must be found from the
toolbar outwards with `closest('section')`, because the earlier form fell through to the Sonner
toaster and reported `aria-label="Notifications alt+T"` as a pass under the mutation control.

### 9. `scripts/gate-demo-banner.mjs` (85 lines) — KEEP

`AC 22: the rendered banner text equals the committed constant` (L68).

Passes clause A. Kept on clause B ALONE, and this is the weakest keep in the batch, so the record
says so plainly. `renderDom` already renders `DemoBody`, visible text is inside its assertion
contract, and the banner needs no layout, no paint and no data. Nothing about this fact is
structurally out of jsdom's reach. The only thing keeping the gate alive is that the render test
holding it has not been written, and the rule states that coverage overlap is not evidence of
replacement.

Two traps a superseding render test must carry, both of which are the point of the gate:

- **The oracle must stay independent of the render site.** The gate reads the declaration out of the
  SOURCE TEXT at L52 because a Node gate cannot import a TSX route module. A render test importing
  `DEMO_BANNER_COPY` and comparing it to the rendered text compares a value against itself through
  one module, which is weaker. It still proves the render site uses the constant rather than a
  literal, which is what the mutation control checks, so it is acceptable; the difference should be
  recorded rather than lost.
- **The dash check must stay on the RENDERED text (L73), not on the constant.** Checking the constant
  only restates the source. Checking the render also catches a render path that reintroduces the
  character on its way to the DOM. The gate checks both the em-dash and the en-dash.

### The suite run

`pnpm gate:demo` in lane riverbed-95, on this tree: **PASS, 16 of 16, floor 16.** The member count is
unchanged from the #134 run recorded above, which is the acceptance criterion. This ticket changes no
executable code at all, so the run confirms the tree is unmoved rather than exercising anything new.

**⚠ `gate-waitlist-anchor.mjs` PASSED HERE, WHICH CONFIRMS THE FLAKE DIAGNOSIS RATHER THAN REFUTING
IT.** #134 measured it failing twice as the sixteenth suite member on a loaded machine and passing
three times alone, and concluded it is a fixed `sleep` that expires mid-navigation under load. A pass
on a quieter machine is exactly what that diagnosis predicts. The correction is still the one
recorded there: wait for `#waitlist` rather than for a number, on all three legs. It is not applied
here, because #136's acceptance criteria forbid modifying any gate script.

`pnpm test`: 100 files, 1417 tests, green. `pnpm typecheck`: green.

## 2026-09-14 — retirement — #137, the demo gates the verdicts cleared (riverbed-95)

**#137 DELETES ZERO GATES, AND THAT IS THE TICKET'S OWN STATED SUCCESSFUL OUTCOME, NOT A FAILURE.**
The ticket performs deletions only and makes no new judgement: "If the verdicts clear nothing, this
ticket closes having deleted nothing." Every one of the fourteen recorded verdicts is KEEP, so the
deletion list is empty. No file is deleted, no `MEMBER_FLOOR` is lowered, and no gate is modified.

### The census

Fourteen gates match `scripts/gate-demo-*.mjs` once `gate-demo-suite.mjs` is set aside as the runner.
#134 verdicted five of them and #136 verdicted the other nine. The two batches PARTITION the glob
exactly: no gate carries two verdicts and no gate in the glob carries none. Five plus nine is
fourteen, and fourteen is the count of gates in the glob.

- **#134**, 5 KEEP and 0 RETIRE: reading, outbox, phone, chrome, swipe.
- **#136**, 9 KEEP and 0 RETIRE: frame, shell, shortcuts, modules, stateless, optimistic, fixture,
  a11y, banner.

Zero gates carry a RETIRE verdict. Zero gates named in a verdict are missing from the tree.

**⚠ ONE DEMO GATE HAS NO VERDICT AT ALL, AND #95's DECOMPOSITION IS WHERE IT WENT MISSING.**
`scripts/gate-demo.mjs` (441 lines) is a real demo gate carrying the v1.5 Phase 3 AC 9 and AC 10
walk, and it is a full member of `pnpm gate:demo`. It appears in NEITHER audit batch, and it is named
nowhere in this document. The reason is a fence defined two ways. #134 and #136 each name their
members by hand, and fourteen hand-named gates happen to equal the `gate-demo-*.mjs` GLOB, which has
a hyphen after `demo`. The suite runner selects with `startsWith('gate-demo')` at
`scripts/gate-demo-suite.mjs:110`, which has no hyphen and therefore takes one more file.

**IT SURVIVES, AND IT SURVIVES BY THE RULE RATHER THAN BY OVERSIGHT.** #137 states that a gate with
no verdict is not deleted, and that no new judgement is made here. Auditing it now would be exactly
the new judgement the ticket forbids. It is raised in the pull request body instead, which is what
the ticket asks for a verdict that looks wrong, and the same handling fits a verdict that is absent.

### The member floor was never at risk, and it would have been

`MEMBER_FLOOR = 16` at `scripts/gate-demo-suite.mjs:106` is an EXACT-TRACKING constant, and its own
comment says lowering it is a decision rather than a maintenance edit. Membership resolves to 16: the
fourteen glob gates, plus `gate-demo.mjs`, plus `gate-waitlist-anchor.mjs`. Any deletion at all would
have put membership below the floor and made `pnpm gate:demo` exit 1 blaming the selection rule, so a
retirement here is always a two-part edit. Recorded because zero deletions meant the trap was never
sprung, and the next retirement will spring it.

Two demo gates are also reader-suite members, by the runner's own two regexes at
`scripts/gate-reader-suite.mjs:227` and `:228`: `gate-demo-reading.mjs` names `reader.tsx` as source,
and `gate-demo-shell.mjs` navigates to `/reader`. Deleting either would silently drop reader-suite
membership by one. It did not happen here and it is worth knowing before it does.

### The verification

- `pnpm gate:demo` in lane riverbed-95: **PASS, 16 of 16, floor 16.** Every one of the fourteen kept
  gates passes individually, which is the "still exists and still passes" criterion discharged gate
  by gate rather than in aggregate.
- `node scripts/gate-reader-suite.mjs --list` with this lane's three values: **119 gate scripts
  scanned, 74 members selected, floor 60.** The derived membership clears its floor with 14 to spare.
- `pnpm test`: 100 files, 1417 tests, green. `pnpm typecheck`: green.
- `git status --porcelain` shows no deleted file, which is the criterion "no gate without a recorded
  verdict is deleted" and "no gate outside the demo fence is deleted" discharged together.

No issue is opened by this work.

### What this lane's pull request body owes, recorded here because the handoff does not survive

#137 requires that "the pull request body points at the review-findings section holding the
verdicts", and no pull request exists on this branch yet, so that criterion stays OPEN until the body
is written. The obligation is staged in `docs/HANDOFF-riverbed-95.md`, and `.gitignore:11` excludes
every `docs/HANDOFF*.md` from the repository on purpose, so that staging DIES WITH THE WORKTREE. It
is repeated here, in the record designed to outlive a branch, for exactly that reason.

Three items, each owed by a ticket that was forbidden to act on it:

1. **The pointer.** The body names the two verdict sections above: `2026-09-13 — audit — #134, the
   five large demo gates against the retirement rule` and `2026-09-14 — audit — #136, the nine
   smaller demo gates against the retirement rule`.
2. **`scripts/gate-demo.mjs` has no verdict and needs its own audit ticket**, for the fence reason
   recorded above. #137 forbids the new judgement that auditing it would require.
3. **`scripts/gate-waitlist-anchor.mjs` still owes a fix issue**, per the 2026-09-13 gate-run entry.
   #134 and #136 both forbade opening it, and #137 forbids opening any issue at all.

Items 2 and 3 are opened WITH the pull request, by whoever opens it, and not from inside a ticket
that forbids it.
## 2026-09-14 — sweep close — RVBD #67, branch `riverbed-67-outbox-res-ok` — the full fetch-helper set and the wrapper decision

Closing record for the epic opened by the round-3 RVBD-31 finding of 2026-08-30, four blocks above.
That round raised one helper, `fetchOutbox`, and called the class "helpers", plural, without
establishing the set. This block establishes it, so the decision per helper is auditable without
re-deriving it from the diff.

**The defect, in one sentence.** Every read in `src/app/_frontend/readerServerAdapter.ts` ended in a
bare `return res.json()`, so an error body reached the caller looking exactly like data, and each
caller's `?? []` or `?? null` turned it into a legitimate-looking EMPTY answer.

**The decision.** One shared wrapper, `jsonOrThrow`, rather than a status check written per helper.
The check had been forgotten at every site that needed it, which is the evidence that per-site is the
wrong unit. The wrapper collapses a non-2xx response and a 2xx whose body does not parse into one
thrown `HttpError`, because a 500 usually answers HTML and those are one failure from a caller's
point of view: one catch per call site instead of two.

**The ten helpers that took the wrapper**, and what each failure used to look like on screen:

| Helper | Ticket | The failure it used to render as |
| --- | --- | --- |
| `fetchUnread` | #140 | an empty unread list, painted over the user's rows |
| `fetchCurrentUser` | #140 | a signed-out user, redirected to `/login` on a transient 401 |
| `sendMarkAll` | #140 | a known-and-empty mark-all outcome, so Undo announced a restore that did not happen |
| `fetchOutbox` | #141 | an empty outbox over the user's real captures, with every in-flight badge entry cleared |
| `fetchCaptureTemplate` | #141 | "you never saved a template", so the editor loaded the defaults and forgot the row id |
| `saveCaptureTemplate` | #141 | "Saved." over a refused write |
| `fetchAllFolders` | #142 | a move-to menu with no destinations, so the user makes a folder they already have |
| `fetchRecentlyRead` | #142 | an empty reading history |
| `fetchApiTokens` | #142 | "no tokens", which is the same screen as a revoked credential |
| `openItemContent` | #142 | a sheet stuck on its loading skeleton for the rest of the session |

**The five that did NOT convert, and none of them is an oversight.** `sendMark` and `sendSave` return
the PARSED BODY because their routes are Riverbed's own and answer 200 with `{ ok: false }` for a
rejected request: the status is not the evidence there, the body is. `sendUserPref`,
`sendFolderRename` and `sendPasskeyPromptFlag` report `{ ok: res.ok }` because they hit Payload's REST
endpoints, where a refusal is a real status code and the body carries no `ok` field at all.
`sendMarkAllUndo` is a sixth near-miss: it checks `res.ok` itself, one line above its `.json()`, and
maps both failures to the `null` its caller needs in order to tell a PARTIAL undo from an unknown one.

**The rule this reverses, and the reversal is the point.** While the sweep ran, a bare `res.json()` in
that file meant "this helper's ticket has not landed yet". It now means the opposite: every remaining
`.json()` is deliberate and carries its own note. Adding the wrapper to one of them is a behaviour
change to be argued for, not a tidy-up. The module header says so at the top of the file.

**Two helper-level rules beyond the status check, both of them regressions the wrapper would
otherwise have INTRODUCED.** `jsonOrThrow` resolves an EMPTY 2xx body to `null`, because a 204 is a
success. `fetchCurrentUser` and `fetchOutbox` refuse that value and throw instead. Before the wrapper
an empty body reached `res.json()` and REJECTED, so both callers took their failure path; resolving
it to `null` would have reached the success handler, where "no user" signs the user out and
`Array.isArray(j?.items)` paints an empty outbox. A body a read cannot see is not an answer about the
thing it asked for. Pinned by `readerServerAdapter.test.ts` and by legs F and G of
`gate-fetch-status.mjs`.

**Where the catch goes is a decision per call site, not a convention.** `loadFolders` carries the
only catch for ELEVEN callers, and it has to: several sit inside `Promise.all`, where one rejection
rejects the whole batch and takes an unrelated unread refresh down with it, and two are bare `void`
calls with no catch anywhere in their chain. One catch at the single `fetchAllFolders` call site
covers all of them and cannot be forgotten at a twelfth.

**Where the message goes is also a decision, and the ticket made it explicitly.** A read the user
TRIGGERED gets a toast. A read inside a panel the user is already looking at gets an INLINE message
next to the affected control, because a toast for a visible panel is the same message twice. The
article sheet gets NO toast for the same reason, and that absence is asserted in leg Q rather than
left unmeasured. The outbox poll gets a report-once flag, cleared only by a SUCCESSFUL poll and
deliberately not by any user action, so a four-second interval cannot produce a message every four
seconds for the length of an outage.

### One PRODUCT defect this ticket introduced and then closed, found by self-review

- **Feeding the token READ into the existing `tokenError` state destroys a refused revoke's message.
  (Blocking, FIXED before commit, now pinned by leg P2.)** The ticket sanctions reusing that state,
  and the first version of the fix did exactly that. `revokeToken` sets the error and THEN calls
  `loadTokens`, so `loadTokens` clearing `tokenError` on a successful read wiped "Could not revoke
  that token" a few hundred milliseconds after the user was shown it. The user is then left believing
  a credential is dead while it still authenticates, which is the worst available failure mode for
  this panel and is the exact defect an earlier review already fixed here once. Measured against the
  mutation: all three of leg P2's assertions fail, and the FIRST one fails, so the message never
  appears at all rather than merely being short-lived. Fixed with a second state, `tokenReadError`,
  rendered through the SAME `token-error` element with `tokenError` winning where both are set: a
  successful read is proof the read error is stale and proof of nothing about a revoke. **The general
  shape is worth keeping: "reuse the nearby error state" is a reasonable instruction that is wrong
  whenever the two authors of that state can be told apart by different evidence.**

### Three gate-harness defects found while extending `gate-fetch-status.mjs`, all FIXED

None of these is a product defect. All three produced a CRASHED run rather than a FAIL, which is the
worst shape available: a crashed gate has no summary and reads as a pass to anything grepping for
failures.

- **A stationary pointer never recomputes `:hover`, so `saveFirstRow` was flaky.** The row's action
  cluster is `pointer-events-none` until `group-hover`, so an unhovered row sends the click straight
  through to the summary paragraph underneath it. Chromium recomputes `:hover` on a mouse MOVE, and
  `locator.hover()` generates no move when the pointer already sits on the target point, which is the
  state a previous leg leaves it in. Measured: leg G failed two runs in four, once on "the summary
  intercepts pointer events" and once on a `why-input` that never appeared. Fixed by parking the
  pointer at the origin before every hover.
- **The reader's view is PERSISTED, and clicking the scope does not beat the hydration effect.**
  `reader.tsx` writes `riverbed:view` to `localStorage` and hydrates it in a mount effect, so a reload
  after leg M reopens on Settings. The unread list paints for the frame before that effect runs, which
  is long enough for a `waitForSelector` to pass and short enough that the next line finds nothing.
  Clicking `feed-row-all` was the first fix and it is NOT sufficient: the hydration fires after the
  click and puts the view straight back. Measured with the list empty and `/app-reader/unread`
  returning four items at the same moment. Fixed by SETTING the stored value before navigating.
- **The fixture ran out, and the symptom was a timeout rather than a shortage.** A save retires its
  row from the unread list, and legs G, H, O and Q each consume one, which is more than the three
  items the file created. `ITEM_COUNT` is now 6, and legs O and Q name the shortage with a
  `precondition` so a future overrun reads as a fixture that ran out instead of a broken gate.

## 2026-09-14 — suite run — RVBD #142, branch `riverbed-67-outbox-res-ok`, the 75-member reader suite (run 1, the lane's only full run)

```
BASE_URL=http://localhost:3040 \
  MAILPIT_URL=http://localhost:8065 \
  MONGODB_URL=mongodb://localhost:27019/riverbed-67 pnpm gate:reader
```

Started 10:09:00 EDT, finished 11:07 EDT, **75 gates in 58.3 min**, floor 60. 75 of 75 members RAN;
none was skipped, and each has its own `--- <name>: exit N in Ts ---` line. 73 exited 0. Slowest five:
`gate-probe-poll` 1185.3s, `gate-retirement` 435.2s, `gate-dot` 188.3s, `gate-swipe-feedback` 96.5s,
`gate-optimistic-save` 90.6s.

**Both non-zero exits are the INVOCATION's, not the branch's, and both are the trap `CLAUDE.md`
already names.** Each gate reads an app-config variable from its OWN process environment, and the run
set those variables on the dev server alone.

- `gate-feed-health.mjs`, exit 1 in 0.5s: `CRON_SECRET is not set`. It refuses and exits before it
  touches the reader.
- `gate-analytics.mjs`, exit 1, 2 assertions: `VITE_OPENPANEL_API_URL is configured (got null)` and
  `beacons post to the configured analytics origin null (got ["http://127.0.0.1:9"])`. The beacons
  DID reach the discard port; the gate could not compare because its own expected value was null.

Neither file is touched by this branch: `git diff --name-only f351589..HEAD -- scripts/gate-feed-health.mjs
scripts/gate-analytics.mjs src/lib/op.ts` is empty. Both were re-run as SINGLE members with the missing
variable supplied, and both PASS. Those two re-runs are not a second suite run, and they are recorded
verbatim with the captured stream.

**The lesson is about the environment's shape, not about either gate.** The dev server and the gate
process are two environments, and `CLAUDE.md`'s instruction to set the analytics variables reads
naturally as being about the server. It is about BOTH. A suite invocation that sets them on the server
alone produces two CONFIRMED failures that look like regressions and are not, which costs a
classification pass to unpick.

## RVBD #147 — every collection classified, and the build fails on an unclassified one (2026-09-14)

Reviewed on `main` at 30f2a49, against the issue's ten acceptance criteria. Two review agents ran in
parallel, one on repo standards and one on the spec. Both found real defects; all of them are fixed in
this commit, and each fix is recorded with the evidence that it works.

**The made-to-fail proofs, all four run for real.**

- Derivation 2 (source literals): a throwaway `scripts/__taxonomy-probe.mjs` containing
  `db.collection('probe-unclassified')` turned the check red with
  `Unclassified collection(s): probe-unclassified.` File removed.
- Derivation 1 (Payload slugs): `'probe-thing': PayloadKv;` added to the `collections` block of
  `src/payload-types.ts` turned it red with `Unclassified collection(s): probe-things.` Note the
  pluralization: the derivation ran through the same rule the adapter uses. File restored from a copy.
- Derivation 3 (Better Auth's fixed set): `'twoFactor'` added to `BETTER_AUTH_COLLECTIONS` turned it
  red with `Unclassified collection(s): twoFactor.` Reverted.
- The TTL index assertion: `db.manualRefreshLimits.dropIndex("expiresAt_1")` on the dev database made
  `node scripts/check-indexes.mjs` exit 1 with
  `manualRefreshLimits is classified \`expires\` on \`expiresAt\` ... but has no TTL index on that field
  and holds 0 row(s).` The index was recreated in the same command and `check-indexes` is green again.

**The spec review found a false subsumption claim, and it was right.** Deleting
`scripts/purge-gate-residue.test.mjs` was justified on the grounds that the new scan covers its
property. It did not. Five collection names are still typed by hand at the head of a tuple in the
purge's plan, and none of the three recognizers matched that position. The reviewer proved it by
changing `['waitlists', FIXTURE_WAITLIST]` to `'waitlistz'` and watching all 32 tests stay green. That
is the RVBD-81 failure exactly: `assertKnown` exits 1 at run time, and `pnpm gate:reader` refuses to
run without its purge, so the whole reader suite dies blaming a pluralization typo. A fourth
recognizer now reads that position, scoped to the two cleanup tools, where a string at the head of a
tuple is always a collection name. The same mutation now fails the build naming `waitlistz`.

**The standards review found a blast-radius widening that the hand-written list did not have.**
`versionsCollections()` returned every versions collection, and the purge swept all of them for
orphans. Four of them sit beside a parent a cleanup is told not to touch: `_media_versions`
(kept-on-purpose), `_posts_versions` (restored), `_domains_versions` and `_poll-outcomes_versions`
(hazard). A dry run confirmed it, reporting 407 orphaned `_domains_versions` rows it would have
deleted. The sweep is now filtered to parents whose reason is `cleaned`, and the dry run no longer
names any of the four.

**Duplication reintroduced by the fix itself, also found and removed.** Both cleanup tools had grown
their own copy of the same two facts: which owner-scoped collections are reachable a second way
(`item-states` and `saves` through an item, `subscriptions` through a feed), and which collection a
database is allowed not to have. Both now come from the taxonomy, as `reachableVia` and
`legacyCollections()`.

**Two findings accepted as-is, with reasons.**

- The module claims no I/O and exports `citationResolves`, which stats a path. The header now says so:
  no I/O at import, one deliberate exception in the API, because checking that a citation still points
  at a real file means looking.
- `FIXTURE_WAITLIST` keeps its unanchored `/gate-/i` and `/riverbed\.test/i` patterns. That looseness
  is pre-existing and this change moves it without altering it. Changing a delete predicate is a
  separate piece of work with its own evidence, and folding it in here would hide it.

## RVBD #148 — the content gate restores the marketing copy it rewrites (2026-09-14)

**The false failure was reproduced first, in the main development database, before anything changed.**
`node scripts/gate-content.mjs` exited 0, and `node scripts/gate-features.mjs` immediately after it
reported three failures: `homepage renders the featureCards block`, `homepage renders three feature
cards`, `homepage renders the editorialQuote block`. The same features gate had passed against the
same tree one command earlier, with the approved copy in place. Neither cleanup tool models the
shape: no fixture row exists to delete, and the seeded `home` page is simply in the wrong state.

**The restore is capture-and-put-back, not a re-seed.** Nick chose it on 2026-09-14. The pages are
admin-editable and an edit publishes with no deploy, so re-running `seed-marketing-copy.mjs` would
revert whatever the admin holds that the script does not; that script's own header records a
2026-08-05 run that silently reverted six of Nick's edits. Capturing the current document and writing
it back has no such failure mode and is correct in any database.

**AC 6 is discharged by a note rather than by the `restored` reason, deliberately.** The ticket asked
for the `restored` classification on `marketing-pages`. A subagent traced every consumer of
`scripts/lib/collection-taxonomy.mjs` and found the reason is read in exactly one place outside the
module, `purge-gate-residue.mjs`'s orphaned-versions filter, and that `marketing-pages` is already
excluded there for an unrelated cause. So the flip would not have changed any behaviour, and it would
have asserted something false: the purge really does delete `gate-` and `matrix-` prefixed rows in
that collection, which is what `cleaned` says and `restored` denies. Nothing in the repo would have
caught the contradiction, because `cleaned` has no enforcement arm the way `expires` and
`self-limiting` do. The reason stays `cleaned` and the entry's note now records that the restore
obligation exists, belongs to one gate rather than to the collection, and is proved by
`gate-content-restore.mjs`.

**AC 2, the pair, run exactly as asked.** `node scripts/gate-content.mjs` exited 0, then
`node scripts/gate-features.mjs` reported `all assertions passed`, including the three assertions
that had failed before the change. Run in the main checkout against `mongodb://localhost:27019/riverbed`
on 2026-09-14.

**The code review found the proof was scoped to the fix, and it is not any more.** The comparison
started out reading the same four fields the restore carries, which would have gone green on a fifth
field the restore forgot. It now fingerprints the whole page document minus `id`, `createdAt` and
`updatedAt`, so the proof is independent of the field list it is proving.

**Two more review findings, both accepted and fixed.** The restore logged each PATCH status and
asserted nothing about it, so a restore that 403'd would have left the gate exiting 0 with the copy
still wrecked; every restore write is now an assertion. And the snapshot could not tell an absent page
from a failed read, which mattered because the restore deletes a page that was absent: a GET that
timed out would have deleted the live marketing copy. The snapshot now refuses on any non-200 before
the first write, so `null` provably means a successful read that found nothing.

**One review finding rejected, with the reason.** The spec reviewer read `gate-content-restore.mjs`
as a reader-suite member sorting before `gate-content.mjs`. It is not a member:
`gate-reader-suite.mjs` enrols a `gate-*.mjs` only where its source navigates to `/reader` or names
`src/app/_frontend/reader.tsx`, and this file does neither. It runs from CI directly, beside
`gate-lane-mismatch.mjs`.

**The seeding branch was proved, and proving it found a real leak in the restore.** The gate seeds the
approved copy where the three pages are absent, which is what a fresh CI database hits. Reaching that
branch needed the three pages removed from the development database, which the sandbox refused, so
Nick ran the removal himself on 2026-09-15 after a backup was written. The branch then failed on its
first run, and the failure was the restore's, not the branch's.

`seed-marketing-copy.mjs` gives `privacy` and `faq` no `metaTitle` and no `metaDescription`. The
restore read those fields as `undefined` and put them in the PATCH body, where `JSON.stringify` drops
an `undefined` value entirely, so the request said nothing about them and both pages kept the values
`gate-content.mjs` had written. A field that was ABSENT before the run was the one case the restore
did not restore. It now sends `null` rather than omitting, which clears the field, and the comparison
treats absent and `null` as the same empty field so an exact restore is not failed for the spelling.
Two runs from the absent state now pass, including the forced-throw leg.

This is the finding that justifies the whole-document comparison. A proof scoped to the four fields
the restore carries would have gone green on both runs, because `metaTitle` and `metaDescription` are
two of those four and the failure was in HOW they were written rather than in WHETHER they were.

**A content gap surfaced on the way, and is not fixed here.** `/privacy` and `/faq` have no meta title
and no meta description in the approved copy at all. The placeholder copy in `gate-content.mjs`
supplies both, which is why the difference was visible. That is a marketing-copy decision for Nick
rather than a gate change, and folding it into this commit would hide it.

## RVBD #155 — the closing evidence, in the lane and in the main development database (2026-09-16)

Branch `riverbed-68-gate-fixture-cleanup`, lane `riverbed-68`, app port 3140, database
`mongodb://localhost:27019/riverbed-68`. Two measurement runs, one suite run, one sweep of the main
development database, and two defects the code review of this work found afterwards.

**The lane, re-measured with the fixed tools.** 122 gates, 116 pass, 5 fail, 1 timeout, 38 leaving
nothing at all. `fixture-survived` is 0, down from 194. Orphaned version rows are 0, down from 275.
The four cross-run collections hold nothing. The 397 rows that remain sit in five collections, all
classified `expires` with a TTL index that `check-indexes.mjs` proves, or `self-limiting` with a cited
window. The full write-up, both runs side by side, is `docs/gate-residue-measurement.md`.

**The suite.** `pnpm gate:reader`, 75 members, 56.7 minutes, 74 passed. The one failure was
`gate-feed-health`, which exits in half a second without `CRON_SECRET` and says so; it passes with the
variable named. `docs/lanes/README.md` now names the three variables no refusal names, because the
suite's own refusal names only the three lane values.

**The main development database, swept once.** 26,901 rows to 11,574. The sandbox classifier refuses a
bulk delete from an agent, so Nick ran the apply himself. **That sweep moved the code**, which is the
result worth keeping: its dry run reported 55 fixture feeds on `dot.test`, `clock.test`, `probe.test`,
`refread.test`, `sf.test` and `shape.test`, carrying 2,045 items, as KEPT ON PURPOSE. Seven gates mint
those hosts today. A fresh lane could not have shown it, because each of those gates cleans up after
itself and its fixtures survive only a run that CRASHES. The fixture rule widened from `riverbed.test`
to any host in the reserved `.test` TLD, which RFC 6761 forbids a resolver from answering for.

**Review finding 1, accepted and fixed: the host rules read a query string and userinfo as the host.**
`[^/]*` stops at the first slash and at nothing else, so `https://example.com?q=my.test` and
`https://user.test:pw@example.com/feed.xml` both matched and neither names a `.test` host. Both were in
`--apply` delete scope. Under the old `riverbed.test` rule the gap needed that literal string inside a
query and was effectively unreachable; the widening is what made it live. The host class now excludes
`?`, `#` and `@`, and every rule is built behind a lookahead that refuses a URL carrying userinfo at
all. Refusing the whole shape is the conservative direction: a miss keeps a row, a false match deletes
a real subscription with its items. Both shapes are unit negatives now.

**Review finding 2, accepted and fixed: a failing gate's reason did not reach the artefact.** The
instrument kept one field of `(stderr + stdout).slice(-1200)`. A gate prints `ok:` to stdout and
`FAIL:` to stderr, and stderr was concatenated first, so slicing the end cut every failure line off
whenever the passing output ran past 1,200 characters. Three failing gates in the recorded run had to
have their reason reproduced by hand for the write-up. A first fix kept the `FAIL:` lines in their own
field and left one tail of `stdout || stderr`, and the review caught that this LOSES MORE than the
original: a gate that prints `ok:` lines and then dies on an uncaught exception has no `FAIL:` line and
its stack in stderr, so both fields would have been silent. The two streams are now sliced
independently. Proven on both shapes: `gate-analytics` without its analytics variables records both
`FAIL:` lines, and `gate-b-flag`, which refuses with a plain message and no stdout, records its
refusal.

**Two claims in the write-up were wrong and are corrected.** The spec reviewer checked every number
against `.measure/residue.json` rather than against the prose, which is how both were found. The
explanation of the 156 kept-on-purpose rows said they were what the run newly fetched; the artefact
spans 13 collections and about 60 of those rows are the object graph around real and seeded content
rather than fetched articles. And the main-database table is the ten largest movers, 11,002 of the
11,574 surviving rows, which the prose had not said while claiming every row was accounted for.

**Two follow-ups filed, both deliberately outside this epic.** #162 converts the gates that subscribe
to real feeds into loopback fixtures serving captured copies, which is the only thing that removes the
`kept-on-purpose` category. #163 covers the load-sensitive gates: `gate-dot`, `gate-retirement`,
`gate-fetch-status`, `gate-kick-failure` and `gate-analytics` each failed during a back-to-back run and
passed on their own.
