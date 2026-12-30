# Pre-PR review: riverbed#48 Share the setup that every gate copies (adversarial, re-check of review 2)

**Branch:** `riverbed-48-shared-gate-setup` vs `origin/main` (merge-base `66be499c42c7206cbd10705eaeef52dcd91304f2`, `Merge pull request #82 from nick-vogel/riverbed-81-feed-icons`)
**Reviewed at:** HEAD `fce983c85735070befe5c884993321ada8b5d9ce` (`riverbed#48 pre-PR review 3`), clean working tree (0 uncommitted files, 0 untracked files; branch total vs merge-base: 49 files, +1,219 / -767)
**Re-check of:** `docs/reviews/riverbed-48/pre-pr-review-2.md` (added at `b078ff86acfe60e15b7d168c6cce3f47cc2fe067`, `riverbed#48 pre-PR review 2`)
**Scope (fix commits):** 2 fix commits on this branch (`--first-parent`), 2 files changed, +12 / -11:
- `6aea58963f2f9f73020161c5db50f53b136b5dc5`: `riverbed#48 pre-PR review 1 finding 1: the OPML export gate left its test accounts behind when a later sign-in mail was late`
- `398705288aa1e65ebbb3da48931182e7a27d4dac`: `riverbed#48 pre-PR review 1 finding 2: a gate could read mail through the shared sign-in without declaring it`

Note on commit-list discrepancy: running `git log --reverse --format='%H %s' b078ff86acfe60e15b7d168c6cce3f47cc2fe067..HEAD --grep "pre-PR review 2 finding"` matches 7 commits from unrelated PRs (`riverbed#45`, `#53`, `#61`, `#74`) brought in by merge `5a1774db86b9945e53b9d526181ae084e52bb7e2` (`Merge remote-tracking branch 'origin/main' into riverbed-48-shared-gate-setup`), and 0 commits on `--first-parent`. Both findings in `pre-pr-review-2.md` duplicated findings 1 and 2 of `pre-pr-review-1.md`, and `pre-pr-review-2.md` records their closures inline via `**Status:** fixed in ...` annotations (added in `6d70c9e375280240271a212e51210e6571520bba`, `riverbed#48 pre-PR review 1: record the fixes`) pointing to `6aea589` and `3987052`. Those two commits are the surface checked here.

**Reviewed against:** `docs/reviews/riverbed-48/pre-pr-review-2.md` (Findings 1 and 2 remediation briefs, Must preserve, Do not touch, and Proofs).
**Date:** 2026-12-29
**Reviewer:** Gemini 4 Neon (high reasoning), adversarial pass (re-check)

## What was verified and how

Live checks ran against this worktree's running dev server (`http://localhost:3103`), Mailpit (`http://localhost:8128`, container `t3-9fc71fb0-94803de4afcd062d-mailpit-1`), and Mongo database (`t3-9fc71fb0-94803de4afcd062d`). Parent-commit comparisons extracted `git show <sha>^:<path>` into a `mktemp -d` folder without altering the worktree.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1 repro on parent (`6aea589^`) | Extracted `git show 6aea589^:scripts/gate-opml-export.mjs` in `mktemp -d` and ran `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-48/repro/lost-mail-leaves-accounts.mjs <parent copy>` | Red oracle confirmed: exit 1, gate exited 1 with `no sign-in code for ...`, `accounts left behind: 2` (`r1` and `r2`, cleaned by repro) |
| Finding 1 repro on HEAD | `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-48/repro/lost-mail-leaves-accounts.mjs` | held: exit 0, gate exited 1 with `FAIL: uncaught no sign-in code for gate-export-admin-... reached http://localhost:8128 within 10s`, `accounts left behind: 0` |
| Finding 1 regression check: happy path parent vs HEAD | Ran `6aea589^:scripts/gate-opml-export.mjs` and HEAD `scripts/gate-opml-export.mjs` live and diffed all `ok:` output lines | held: both exit 0, 21 of 21 `ok:` lines identical, both print `fixtures cleaned up ... (0 left)` and `gate-opml-export: all assertions passed` |
| Finding 2 repro on HEAD | `node docs/reviews/riverbed-48/repro/lane-scan-misses-shared-login.mjs` | held: exit 0, all 3 undeclared shared-login cases matched by both mail and server scans |
| Finding 2 selector oracle and monotonicity (`3987052^` vs HEAD) | Compared `USES_MAILPIT` and `USES_BASE` from `git show 3987052^:scripts/lib/lane.test.mjs` vs HEAD on the 3 synthetic cases and all real `scripts/*.mjs` files | held: synthetic misses dropped from 3 to 0; real-script matches unchanged (`USES_MAILPIT`: 82 -> 82, 0 dropped, 0 added; `USES_BASE`: 115 -> 115, 0 dropped, 0 added) |
| Finding 2 live test oracle on undeclared gate (`3987052^` vs HEAD) | Added a synthetic `scripts/gate-synthetic-undeclared.mjs` (`const lane = await requireLane(); const { cookieLogin } = gateSetup(lane)`) in a `mktemp -d` copy and ran `pnpm exec vitest run` on parent vs HEAD `lane.test.mjs` | held: parent passed both declaration tests; HEAD failed both (`has every one of them declare the mail it needs` and `has every one of them declare the server it needs`) naming `gate-synthetic-undeclared.mjs` |
| Setup: affected unit suites on HEAD | `pnpm exec vitest run scripts/lib/lane.test.mjs scripts/lib/gate-setup.test.mjs scripts/lib/gate-suites.test.mjs` | held: 3 files, 106 of 106 tests passed (`lane.test.mjs`: 64, `gate-setup.test.mjs`: 13, `gate-suites.test.mjs`: 29) |

**Overall:** Both LOW findings from `pre-pr-review-2.md` are closed by commits `6aea589` and `3987052`. Every preserved repro and parent-vs-HEAD oracle flips from failing to passing, `gate-opml-export.mjs` keeps all 21 check names and zero-residue cleanup on the happy path, and `lane.test.mjs`, `gate-setup.test.mjs`, and `gate-suites.test.mjs` pass all 106 tests with no regressions.

## Prior-review closure

From `docs/reviews/riverbed-48/pre-pr-review-2.md` (2 findings, both LOW):

- **Fully fixed (2 of 2):**
  - **Finding 1 (LOW)** closed by `6aea58963f2f9f73020161c5db50f53b136b5dc5` (`riverbed#48 pre-PR review 1 finding 1: the OPML export gate left its test accounts behind when a later sign-in mail was late`). Moves the three `cookieLogin` calls below `process.on('uncaughtException', ...)` at `scripts/gate-opml-export.mjs:148-152`, keeps `clearLoginLimits(MONGO)` before sign-in, leaves the throw in `mailedCode` (`scripts/lib/gate-setup.mjs:80`) untouched, preserves all 21 checks, and cleans up all previously signed-in accounts when a later sign-in mail is lost.
  - **Finding 2 (LOW)** closed by `398705288aa1e65ebbb3da48931182e7a27d4dac` (`riverbed#48 pre-PR review 1 finding 2: a gate could read mail through the shared sign-in without declaring it`). Extends `USES_MAILPIT` with `\b(cookieLogin|signInToReader)\b` (`scripts/lib/lane.test.mjs:581`) and `USES_BASE` with `\bgateSetup\(` (`scripts/lib/lane.test.mjs:631`), leaves `scripts/lib/lane.mjs` and the `scripts/lib` sweep exclusion untouched, preserves the 80 and 100 script count floors and the mail-overreach check, and catches undeclared shared-setup gates in live Vitest runs.
- **Partially fixed (0 of 2):** None.
- **Untouched (0 of 2):** None.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: Finding 1 repro (`lost-mail-leaves-accounts.mjs`) exits 1 with 2 accounts left behind on `6aea589^` and exits 0 with 0 accounts left behind on HEAD, while `gate-opml-export.mjs` still exits 1 on the missing mail.
- held: Finding 1 happy path (`gate-opml-export.mjs`) on `6aea589^` vs HEAD exits 0 on both with all 21 `ok:` lines identical and `0 left` after cleanup.
- held: Finding 2 repro (`lane-scan-misses-shared-login.mjs`) exits 0 on HEAD with all 3 undeclared shared-login spellings caught by both scans, while `3987052^` missed all 3.
- held: Finding 2 real `lane.test.mjs` run in a `mktemp -d` copy with an undeclared `gateSetup(await requireLane())` gate passes both declaration tests on `3987052^` and fails both on HEAD naming the synthetic gate; all 64 tests pass on the real tree.
- held: Finding 2 selector monotonicity on `scripts/*.mjs` shows identical matched sets between `3987052^` and HEAD (82 mail users, 115 server users, 0 dropped, 0 added), and `gate-setup.test.mjs` (13) and `gate-suites.test.mjs` (29) remain green.
- cleared: `Do not touch` boundaries in `scripts/lib/gate-setup.mjs` (the throw in `mailedCode` at line 80) and `scripts/lib/lane.mjs` (return value and `scripts/lib` exclusion) were untouched by both fix commits (`git show 6aea589 3987052` touches only `scripts/gate-opml-export.mjs` and `scripts/lib/lane.test.mjs`).

## Verdict

No proven break. Both LOW findings from `pre-pr-review-2.md` are closed and proved by execution on parent and HEAD, with no regressions.
