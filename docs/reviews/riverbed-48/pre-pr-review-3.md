# Pre-PR review: riverbed#48 Share the setup that every gate copies, step 1 (re-check of review 1)

**Branch:** `riverbed-48-shared-gate-setup` vs `origin/main` (merge-base `66be499c42c7206cbd10705eaeef52dcd91304f2`, `Merge pull request #82 from nick-vogel/riverbed-81-feed-icons`)
**Reviewed at:** HEAD `6d70c9e375280240271a212e51210e6571520bba` (`riverbed#48 pre-PR review 1: record the fixes`), clean working tree (0 uncommitted files, 0 untracked files; branch total vs merge-base: 48 files, +1,124 / −767)
**Re-check of:** `docs/reviews/riverbed-48/pre-pr-review-1.md` (added at `b18b8d56e683642fd2a8f138761d1f06b1dad367`, `riverbed#48 pre-PR review 1`)
**Scope (fix commits):** 4 fix commits on this branch after `b18b8d56e683642fd2a8f138761d1f06b1dad367` (`--first-parent`, excluding unrelated PRs brought in by merge `5a1774db86b9945e53b9d526181ae084e52bb7e2`), 6 files changed, +26 / −19:
- `6aea58963f2f9f73020161c5db50f53b136b5dc5` — `riverbed#48 pre-PR review 1 finding 1: the OPML export gate left its test accounts behind when a later sign-in mail was late`
- `398705288aa1e65ebbb3da48931182e7a27d4dac` — `riverbed#48 pre-PR review 1 finding 2: a gate could read mail through the shared sign-in without declaring it`
- `7ced2cfa4d10453bfc57142d6ab271e231af5752` — `riverbed#48 pre-PR review 1 finding 3: the module's tests passed when it read another person's mail or sent the wrong method`
- `0a9b64d9419874d03e09fcc25e40072a39a80187` — `riverbed#48 pre-PR review 1 finding 4: four comments said more than the code does`

Note: `docs/reviews/riverbed-48/pre-pr-review-1.md` records its closures via inline `**Status:** fixed in <sha>.` lines (added in `6d70c9e375280240271a212e51210e6571520bba`) rather than an appended remediation closure table; the four SHAs match the four `--first-parent` fix commits above.

**Reviewed against:** `docs/reviews/riverbed-48/pre-pr-review-1.md` (Findings 1 through 4 remediation briefs, Must preserve, Do not touch, and Proofs).
**Date:** 2026-12-29
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon, high reasoning) + verify pass

## What was verified and how

Live checks ran against this lane's already-running dev server (`:3103`), Mailpit (`:8128`), and Mongo database (`t3-9fc71fb0-94803de4afcd062d`). Parent comparisons ran from `git show <sha>^:<path>` in `mktemp -d` without touching the live worktree.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1 parent oracle (`6aea589^`) | Extracted `git show 6aea589^:scripts/gate-opml-export.mjs` in `mktemp -d` and ran `docs/reviews/riverbed-48/repro/lost-mail-leaves-accounts.mjs` | **Fail (exit 1)**: gate exited 1 and left 2 accounts (`r1`, `r2`) behind (repro cleaned them up), confirming pre-fix failure |
| Finding 1 repro: late `reader2` mail (HEAD) | `node docs/reviews/riverbed-48/repro/opml-export-late-mail.mjs` | **Pass (exit 0)**: gate exited 1 with `no sign-in code for gate-export-r2-...` and left `{"users":0,"user":0,"session":0,"account":0}` |
| Finding 1 repro: late `admin` mail (HEAD) | `node docs/reviews/riverbed-48/repro/lost-mail-leaves-accounts.mjs` | **Pass (exit 0)**: gate exited 1 with `no sign-in code for gate-export-admin-...` and `accounts left behind: 0` |
| Finding 1 live gate (HEAD) | `node scripts/gate-opml-export.mjs` | **Pass (exit 0)**: all 21 checks passed with `0 left` |
| Finding 2 parent oracle (`3987052^`) vs HEAD | Tested `USES_MAILPIT` and `USES_BASE` from `git show 3987052^:scripts/lib/lane.test.mjs` vs HEAD on 4 undeclared shared-setup gates in `mktemp -d` | **Red→Green**: parent missed 4 of 4; HEAD missed 0 of 4 |
| Finding 2 repros (HEAD) | `node docs/reviews/riverbed-48/repro/lane-scan-gaps.mjs` and `node docs/reviews/riverbed-48/repro/lane-scan-misses-shared-login.mjs` | **Pass (exit 0)**: all cases seen by both mail and server scans |
| Finding 2 severity-cap query (HEAD) | Compared `git grep -lE "cookieLogin|signInToReader" -- 'scripts/gate-*.mjs'` against `mail: true` | **Pass**: 7 gates use shared sign-ins, 0 miss `mail: true` |
| Finding 2 unit suite (HEAD) | `pnpm exec vitest run scripts/lib/lane.test.mjs` | **Pass (exit 0)**: 64 of 64 tests pass (including mail-overreach check and 80 / 100 floors) |
| Finding 3 mutations 1–3 on `7ced2cf^` vs HEAD | Ran `git show 7ced2cf^:scripts/lib/gate-setup.test.mjs` and HEAD's copy in `mktemp -d` against unmutated `gate-setup.mjs` and all 3 mutations (drop `to:${email}` filter; search `${base}` instead of `${mailpit}`; force `POST` when `body` is set) | **Red→Green**: unmutated PASS on both; all 3 mutations PASS on parent (`7ced2cf^`) and FAIL on HEAD |
| Finding 3 mutation 4 (`writes` regex) on `7ced2cf^` vs HEAD | Tested `writes` regex from `7ced2cf^` vs HEAD against `++failures`, `--failures`, `failures++`, `failures--`, `failures += 1`, `failures = 1`, `failures === 0`, `failures == 0`, `failures => failures`, `const x = failures` | **Red→Green**: `++failures`, `--failures`, `failures--` flip `false→true`; comparisons stay `false`; `failures => failures` no longer false-matches (`true→false`) |
| Finding 3 & 4 affected unit suites (HEAD) | `pnpm exec vitest run scripts/lib/gate-setup.test.mjs scripts/lib/gate-suites.test.mjs` | **Pass (exit 0)**: 13 + 29 tests pass |
| Finding 4 comment verification | Compared `git show 0a9b64d` line by line against all four entries of Finding 4 | **Pass**: all 4 edits match verbatim; `scripts/lib/gate-setup.mjs`, `scripts/lib/gate-suites.mjs`, `scripts/lib/gate-setup.test.mjs`, `scripts/lib/gate-suites.test.mjs` parse cleanly |
| Modified script syntax | `node --check scripts/gate-opml-export.mjs scripts/lib/gate-setup.mjs scripts/lib/gate-suites.mjs` | **Pass (exit 0)** |
| Typecheck | `pnpm typecheck` | **Pass (exit 0)** |
| Typed lint | `pnpm lint` | **Pass (exit 0)** |
| Em-dash oracle gate | `node scripts/gate-emdash-oracle.mjs` | **Pass (exit 0)** |
| Full unit suite | `pnpm exec vitest run` | **Pass (exit 0)**: 167 test files, 2,383 tests passed |

**Overall:** All four findings (all LOW) from `pre-pr-review-1.md` are fully closed by commits `6aea589`, `3987052`, `7ced2cf`, and `0a9b64d`. Every preserved repro and parent-vs-HEAD mutation oracle flips from red to green, `gate-opml-export.mjs` passes all 21 live checks with zero residue, and typecheck, lint, the em-dash oracle, and all 2,383 unit tests pass with zero regressions.

## Prior-review closure

From `docs/reviews/riverbed-48/pre-pr-review-1.md` (4 findings, all LOW; closed via inline `**Status:**` annotations in `6d70c9e` matching the four `--first-parent` fix commits):

- **Fully fixed (4 of 4):**
  - **Finding 1 (LOW)** — closed by `6aea58963f2f9f73020161c5db50f53b136b5dc5` (`riverbed#48 pre-PR review 1 finding 1: the OPML export gate left its test accounts behind when a later sign-in mail was late`). Moves the three `cookieLogin` calls below `process.on('uncaughtException', ...)` while keeping `clearLoginLimits(MONGO)` first, sign-in order unchanged, and the `finally` block untouched. Both `opml-export-late-mail.mjs` (missing `reader2`) and `lost-mail-leaves-accounts.mjs` (missing `admin`) now exit 0 with 0 accounts left behind (parent `6aea589^` left 2), and `node scripts/gate-opml-export.mjs` passes all 21 checks.
  - **Finding 2 (LOW)** — closed by `398705288aa1e65ebbb3da48931182e7a27d4dac` (`riverbed#48 pre-PR review 1 finding 2: a gate could read mail through the shared sign-in without declaring it`). Updates `USES_MAILPIT` to include `\b(cookieLogin|signInToReader)\b`, `USES_BASE` to include `\bgateSetup\(`, and the explanatory comment from three to four spellings. Both `lane-scan-gaps.mjs` and `lane-scan-misses-shared-login.mjs` exit 0, and `scripts/lib/lane.test.mjs` passes all 64 tests.
  - **Finding 3 (LOW)** — closed by `7ced2cfa4d10453bfc57142d6ab271e231af5752` (`riverbed#48 pre-PR review 1 finding 3: the module's tests passed when it read another person's mail or sent the wrong method`). Routes Mailpit to `${base}/mailbox` with strict `query === to:${EMAIL}` matching, records `req.method` and asserts a `PATCH` call with a body, and widens the `writes` regex to catch prefix/postfix `++`/`--` and compound assignments without matching comparisons or arrow functions. All four mutations pass on `7ced2cf^` and fail on HEAD; `scripts/lib/gate-setup.test.mjs` passes 13 of 13 tests.
  - **Finding 4 (LOW)** — closed by `0a9b64d9419874d03e09fcc25e40072a39a80187` (`riverbed#48 pre-PR review 1 finding 4: four comments said more than the code does`). Updates all four comments/test description verbatim (`gate-setup.mjs:24`, `gate-suites.mjs:76-77`, `gate-setup.test.mjs:16`, `gate-suites.test.mjs:88`).
- **Partially fixed (0 of 4):** None.
- **Untouched (0 of 4):** None. (Needs Further Investigation A from review 1 was already answered as an upstream Nitro dev-server connection-reuse issue, unrelated to this branch.)

## Approach decisions

Carried forward from `pre-pr-review-1.md` and followed verbatim by the fixes:

- A gate registers its cleanup before its first sign-in, because a sign-in can now throw (`scripts/gate-opml-export.mjs:141-151`, matching `gate-poll`, `gate-kick-refresh`, `gate-opml`, and `gate-demo-shell`).
- The convention scans in `scripts/lib/lane.test.mjs` find a use by its name in the gate's source; shared helpers (`cookieLogin`, `signInToReader`, `gateSetup`) are added to the scans by name, matching `readerReasons` in `gate-suites.mjs`.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `scripts/gate-opml-export.mjs:148-152` (top-level `await cookieLogin(...)` rejecting outside `try { ... }`) — verified live via both `opml-export-late-mail.mjs` and `lost-mail-leaves-accounts.mjs`: Node turns the unhandled rejection into `uncaughtException`, the registered handler runs `cleanup()` and closes Mongo before exiting 1, and zero rows remain in `users`, `user`, `session`, or `account`.
- `scripts/lib/lane.test.mjs:581,630` (false positives on non-mail or non-server scripts) — `pnpm exec vitest run scripts/lib/lane.test.mjs` passes all 64 tests, including the overreach check (`does not declare mail in a script that reads none`) and the 80 / 100 script count floors; `lane-mailpit.mjs` and `lane-info.mjs` remain excluded.
- `scripts/lib/gate-setup.test.mjs:207` (`writes` regex against non-write expressions) — verified `failures === 0`, `failures == 0`, `failures => failures`, and `const x = failures` all evaluate `false`, while `++failures`, `--failures`, `failures++`, `failures--`, `failures += 1`, and `failures = 1` all evaluate `true`.

## Minor / nits

None.

## Test quality

Tests tightened by the fixes: `scripts/lib/lane.test.mjs` (extended `USES_MAILPIT` and `USES_BASE` convention selectors), `scripts/lib/gate-setup.test.mjs` (isolated `/mailbox` path, `to:${EMAIL}` query check, `PATCH` method assertion, prefix/postfix `writes` regex), and `scripts/lib/gate-suites.test.mjs` (test title accuracy). All four Finding 3 mutations and all four Finding 2 gap cases pass on the fix commits' parents and fail on HEAD · removal tests found: 0 · tautology shapes found: 0.

## Before opening the PR

PR #49 is already open.

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `node scripts/gate-emdash-oracle.mjs`, `pnpm exec vitest run` (167 files, 2,383 tests), `node scripts/gate-opml-export.mjs`, and all preserved repros pass locally.
- **Commit hygiene:** Working tree was clean at `6d70c9e375280240271a212e51210e6571520bba` before this re-check; only `docs/reviews/riverbed-48/pre-pr-review-3.md` was added. Commit the doc with `riverbed#48 pre-PR review 3` if tracking review docs on the branch.
- **Likely reviewer asks:** Confirming PR #49's CI run on the new head is green after the Nitro dev-server flake noted in review 1.

## Verdict

**Ready to merge as-is (once PR CI is green).** All four findings from `pre-pr-review-1.md` are closed and proved by execution against both parent and HEAD, with zero confirmed issues and zero regressions.
