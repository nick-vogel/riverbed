# Pre-PR review: riverbed#83 Update Nitro, whose dev server drops a request on an idle connection (re-check of review 1)

**Branch:** `riverbed-83-nitro-update` vs `origin/main` (merge-base `1376eceed821959d05b633fb9adf7178d0ca0f32`, `Merge pull request #84 from nick-vogel/riverbed-56-own-icons`)
**Reviewed at:** HEAD `064cf5316ce7795af2dbb8c3fc1f800806f8b1eb` (`riverbed#83 pre-PR review 1 finding 1: record the fix`), clean working tree (0 uncommitted files, 0 untracked files; branch total vs merge-base: 4 files, +176 / −352)
**Re-check of:** `docs/reviews/riverbed-83/pre-pr-review-1.md` (added at `022899d85a725aadecab3ce3a0114e6ce78129b4`, `riverbed#83 pre-PR review 1`)
**Scope (fix commits):**
- `761eb7452d6549478836515eab2cc03b201460ae` (`riverbed#83 pre-PR review 1 finding 1: an old pnpm dropped the platform marks, so the image would carry 121 MB it never uses`) — `pnpm-lock.yaml`, +54 / −0
- `064cf5316ce7795af2dbb8c3fc1f800806f8b1eb` (`riverbed#83 pre-PR review 1 finding 1: record the fix`) — `docs/reviews/riverbed-83/pre-pr-review-1.md`, +2 / −0

Note on closure table: `docs/reviews/riverbed-83/pre-pr-review-1.md` has no appended `## Remediation` table; instead `064cf53` recorded the fix inline as `**Status:** fixed in 761eb74` under Finding 1, matching the `git log` fix-commit list after `022899d85a725aadecab3ce3a0114e6ce78129b4`.
**Reviewed against:** `docs/reviews/riverbed-83/pre-pr-review-1.md` (Finding 1 remediation brief, Must preserve, Do not touch, and Proof).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Finding 1 preserved proof (HEAD) | `test "$(grep -c '^    libc:' pnpm-lock.yaml)" -eq 54 && grep -q 'env-runner: 0.3.15' pnpm-lock.yaml` | **Pass (exit 0)**: 54 `^    libc:` entries restored and `env-runner: 0.3.15` intact |
| `libc:` parity with merge-base | `diff -u <(git show 1376ece:pnpm-lock.yaml \| grep -B3 '^    libc:') <(grep -B3 '^    libc:' pnpm-lock.yaml)` | **Pass (0 diff)**: all 54 `libc: [glibc]` / `libc: [musl]` entries match `origin/main` verbatim |
| Finding 1 parent control (`761eb74^`, Linux `--prod`) | `docker run --rm node:24-slim` with `pnpm@10.34.10` (`pnpm install --ignore-workspace --frozen-lockfile --prod`) in `mktemp -d` on `git show 761eb74^:{package.json,pnpm-lock.yaml}` | **Reproduced (8 musl packages)**: `868M` `node_modules` with 8 dead musl packages (confirms the trigger still reproduces pre-fix) |
| Finding 1 live trigger on HEAD (Linux `--prod`) | Same `node:24-slim` + `pnpm@10.34.10` container with `HEAD` `package.json` and `pnpm-lock.yaml` (`--ignore-workspace --frozen-lockfile --prod`), plus `require('./node_modules/nitro/package.json').version` and `require('sharp')` | **Closed (0 musl packages)**: `748M` `node_modules` (120 MB saved), `nitro=3.0.26122300`, `typeof require('sharp') === 'function'` |
| Linux CI install on HEAD (full deps) | Same `node:24-slim` + `pnpm@10.34.10` container running `pnpm install --ignore-workspace --frozen-lockfile` (without `--prod`, matching `.github/actions/setup/action.yml:27`) | **Pass (0 musl packages)**: exit 0, `879M` `node_modules`, 0 musl packages installed |
| Local `pnpm 10.13.1` regression check | `pnpm install --ignore-workspace --frozen-lockfile --lockfile-only` in `mktemp -d` with `HEAD` `package.json` and `pnpm-lock.yaml` | **Pass (exit 0 in 219 ms)**: restored `libc:` lines do not break frozen-lockfile installs on older local `pnpm 10.13.1` |
| Scope & `Do not touch` audit | `git diff --name-status 022899d HEAD`, `git diff 1376ece -- package.json`, `git diff --stat 1376ece HEAD -- pnpm-lock.yaml` | **Pass**: only `pnpm-lock.yaml` (+54 / −0; +50 / −338 vs merge-base) and `docs/reviews/riverbed-83/pre-pr-review-1.md` (+2 / −0) changed; `package.json`, `vite.config.ts`, and `rolldown@1.2.0` untouched; local `node_modules` has `nitro@3.0.26122300` and `tslib@2.8.1` |
| Typecheck | `pnpm typecheck` | **Pass (exit 0)** |
| Typed lint | `pnpm lint` | **Pass (exit 0)** |
| `tslib` workaround unit suite | `pnpm exec vitest run scripts/lib/tslib-workaround.test.mjs` | **Pass (4/4)** |
| Unit tests (full suite) | `pnpm exec vitest run` | **Pass (167 files, 2,415 tests, exit 0)** |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-video-shared-fixture.mjs` | **Pass (3/3 exit 0)** |
| `pnpm build`, `gate-production-boot`, fresh-server `gate-poll` | Not run in this re-check | Out of `--recheck` scope and skipped to leave the live worktree untouched; `761eb74` changed only 54 `libc:` metadata lines in `pnpm-lock.yaml` with no resolved package or runtime code change |

**Overall:** Finding 1 (MEDIUM) from `pre-pr-review-1.md` is fully closed by `761eb74` and proved by execution in a `node:24-slim` Linux container with `pnpm@10.34.10`: both `--prod` (Dockerfile) and full (CI) frozen-lockfile installs now install 0 musl packages (`748M` vs `868M` on `761eb74^`) while keeping `nitro@3.0.26122300`, `env-runner@0.3.15`, and `sharp` intact. No regressions were introduced across `pnpm 10.13.1`, typecheck, lint, all 2,415 unit tests, or CI source gates. Nothing in this re-check blocks opening the PR.

## Prior-review closure

From `docs/reviews/riverbed-83/pre-pr-review-1.md` (1 finding: 1 MEDIUM; recorded inline via `064cf53` rather than an appended closure table):

- **Fully fixed (1 of 1):**
  - **Finding 1 (MEDIUM)** — closed by `761eb7452d6549478836515eab2cc03b201460ae` (`riverbed#83 pre-PR review 1 finding 1: an old pnpm dropped the platform marks, so the image would carry 121 MB it never uses`). Restores all 54 `^    libc:` lines in `pnpm-lock.yaml` identically to merge-base `1376ece`, passes the preserved proof command, drops Linux `node:24-slim` `--prod` and full musl package installs from 8 to 0 (saving 120 MB in `prod-deps`), and honours all `Must preserve` and `Do not touch` constraints.
- **Partially fixed (0 of 1):** None.
- **Untouched (0 of 1):** None.

## Approach decisions

- **Lockfile regeneration with `pnpm@10` (`>= 10.14`):** Regenerate `pnpm-lock.yaml` from merge-base using current `pnpm@10` (`10.34.10`) rather than local `pnpm 10.13.1`, preserving all `libc` platform constraints for glibc/musl optional native binaries without modifying `Dockerfile` or `.github/actions/setup/action.yml`. Matched verbatim by `761eb74`.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `pnpm-lock.yaml` compatibility with older local `pnpm 10.13.1` — tested `pnpm install --ignore-workspace --frozen-lockfile --lockfile-only` with `pnpm 10.13.1` in `mktemp -d`; exits 0 in 219 ms with no error from the restored `libc:` keys.
- `pnpm-lock.yaml` non-`libc` content in `761eb74` — `git show 761eb74` is strictly +54 / −0 (`^    libc:` lines only); `nitro@3.0.26122300`, `env-runner@0.3.15`, `package.json`, `vite.config.ts`, and `rolldown@1.2.0` were left untouched.

## Minor / nits

None.

## Test quality

Fix commits add no tests (`761eb74` updates `pnpm-lock.yaml`; `064cf53` records the fix in `docs/reviews/riverbed-83/pre-pr-review-1.md`). Tautology audit not applicable.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (167 files, 2,415 tests), all three CI source gates (`gate-emdash-oracle`, `gate-module-boundary`, `gate-video-shared-fixture`), and Linux `node:24-slim` `pnpm@10.34.10` `--frozen-lockfile` (both `--prod` and full) all pass.
- **Commit hygiene:** Working tree was clean at `064cf5316ce7795af2dbb8c3fc1f800806f8b1eb` before this re-check; only `docs/reviews/riverbed-83/pre-pr-review-2.md` was added. If not already completed after `761eb74`, run review 1's remaining release checks (`pnpm build`, `node scripts/gate-production-boot.mjs` plain and `--s3`, and `pnpm gate gate-poll` on a fresh dev server with matching `CRON_SECRET`) before merging.
- **Likely reviewer asks:** Note in the PR body that `riverbed-dev-favicons` was dropped with Playwright `gate-favicons` proof, summarise the Nitro `3.0.260610-beta` → `3.0.26122300` release-note checks, and confirm the fresh `pnpm build` / `gate-production-boot` / `gate-poll` runs.

## Verdict

**Ready to open a PR as-is.** Finding 1 (MEDIUM) from `pre-pr-review-1.md` is closed in `761eb74` and proved by execution in Linux `node:24-slim` (`pnpm@10.34.10`) with zero regressions.

- **Merge blockers:** none (0 CRITICAL, 0 HIGH, 0 MEDIUM).
- **Follow-up tickets:** none (0 LOW).
