# Pre-PR review: `ci-parallel-jobs` Run the CI checks in parallel jobs behind one required check

**Branch:** `ci-parallel-jobs` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`, `Merge pull request #14 from nick-vogel/ci-unit-test-workers`)
**Reviewed at:** HEAD `10b41b5486aa7deafdaa9d018f65c0418e3e4914` (`Merge remote-tracking branch 'origin/main' into ci-parallel-jobs`) + 0 files with uncommitted changes, 4 files total, +204 / −98
**Reviewed against:** PR #11 (`nick-vogel/riverbed#11`, `Run the CI checks in parallel jobs behind one required check`), commits `2918958ff77acbf5ea1e7a18a8f9d3266175fbb8`, `d457d95cd843ec5a5e1512af9e71a3f76b98eb21`, `a69437b885022f6e3d2fd7934c44ae7cdfe7ffab`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, `.github/workflows/release.yml`, `docs/specs/riverbed-71-typed-lint.md`, and GitHub ruleset `28249402` (`main: pull requests with green CI only`).
**Date:** 2026-12-27
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon, high) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Workflow schema & expression lint | `actionlint .github/workflows/ci.yml .github/workflows/release.yml` | Pass (0 errors, 0 warnings) |
| Shell script lint on CI `run:` blocks | Extracted all 4 multi-line bash blocks from `.github/workflows/ci.yml` to a temp dir and ran `shellcheck -x` | Pass (0 warnings) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Unit tests (matching `unit` job's empty `env:`) | `pnpm exec vitest run` | Pass (119 test files, 1,757 tests passed) |
| Static gates locally | `node scripts/gate-module-boundary.mjs`, `node scripts/gate-emdash-oracle.mjs` | Pass (22/22 modules on `/reader` and `/demo`; 10/10 em-dash oracle legs) |
| Gate `jq` predicate edge cases | Ran `jq -e 'all(.[]; .result == "success")'` locally against `success`, `failure`, `cancelled`, `skipped`, `null`, and empty input | Pass (exit 0 only when all results are `success`; non-zero on every other state) |
| Step parity & cross-job dependency audit | Diffed all steps, action SHA pins, and `env:` blocks against merge-base `4ca487d2917f07077b018342b74208333abf3fd3`; grepped `src/` and `scripts/` for env/artifact dependencies; audited merge commit `10b41b5486aa7deafdaa9d018f65c0418e3e4914` | Pass (all 19 steps preserved across 5 parallel jobs + `.github/actions/setup`; identical SHA pins; no dropped env/artifact dependencies; PR #12 and PR #14 changes intact) |
| Live CI run on HEAD `10b41b5` | `gh run view 52183815037` + job logs + `gh pr view 11` | Pass (`typecheck`, `lint`, `unit`, `build`, `app`, and `checks` all succeeded; `gate-analytics-inlined` and all 6 `app` gates passed; PR #11 `mergeStateStatus: CLEAN`) |
| Live draft, cancel, and `workflow_dispatch` gate paths | Inspected GitHub Actions runs `52159583800` (draft on `d457d95`), `52159618564` (cancelled on `d457d95`), `52159591529` (`workflow_dispatch` on `360cce2`), ruleset `28249402`, and `release.yml`'s `check-runs?check_name=checks&per_page=100` API query | Pass (draft run never emits a `checks` check run; cancelled run forces `checks` to `failure`; `workflow_dispatch` emits `checks: success`; ruleset and `release.yml` query resolve as expected) |
| Local `pnpm build` + `gate-analytics-inlined.mjs` | Not run locally (`VITE_OPENPANEL_CLIENT_ID` and `VITE_OPENPANEL_API_URL` are not set in this shell) | Not run locally; verified in CI `build` job of run `52183815037` |
| Local `app` gates (Mongo, Mailpit, dev server) | Not run locally (Phase 3 rule: do not start infrastructure) | Not run locally; verified in CI `app` job of run `52183815037` |
| Phase 4.5 Tautology audit | Checked changed file list | Skipped (branch adds or modifies no test files) |

**Overall:** Splitting the monolithic CI job into five parallel jobs (`typecheck`, `lint`, `unit`, `build`, `app`) behind a fail-closed `checks` aggregator job preserves every check from `origin/main`, keeps both the `main` ruleset and `release.yml`'s `checks` gate working without settings changes, and closes the draft-PR skipped-check race. Zero CRITICAL, HIGH, or MEDIUM defects were found. The only confirmed finding is a LOW aggregated comment-hygiene item on two small prose mismatches introduced or exposed by the diff; the branch is ready to merge as-is (or after an optional comment-hygiene pass).

## Confirmed Issues

### 1. Comment hygiene — LOW (aggregated)
- `.github/actions/setup/action.yml:2` — `description: pnpm, Node and the locked install, shared by every job in ci.yml.` → `description: pnpm, Node and the locked install, shared by the five check jobs in ci.yml.` (`checks` does not call this action; introduced in `2918958ff77acbf5ea1e7a18a8f9d3266175fbb8`.)
- `.github/workflows/ci.yml:72,76` — `# A DRAFT pull request does not bill a run. Everything else still does.` and `# convention bills a full suite on every push to a branch that is by` → `# A DRAFT pull request skips CI. Everything else still runs.` and `# convention runs a full suite on every push to a branch that is by` (pre-existing on `4ca487d2917f07077b018342b74208333abf3fd3`, exposed in the same comment block edited at lines 95–99 right below the newly added `The runners are free: the repository is public.` at lines 68–69.)

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `checks` gate failure/cancellation semantics (`.github/workflows/ci.yml:398-411`) — `needs: [typecheck, lint, unit, build, app]` lists every parallel job, `if: always() && (github.event_name != 'pull_request' || github.event.pull_request.draft == false)` forces the gate to run and fail rather than skip when any upstream job fails or is cancelled, and `jq -e 'all(.[]; .result == "success")'` fails closed on `failure`, `cancelled`, `skipped`, `null`, and empty input (verified locally and on live runs `52183815037` and `52159618564`).
- Draft-PR check-name bypass window (`.github/workflows/ci.yml:399`) — on a draft PR (`d457d95`, run `52159583800`), GitHub skips the job without evaluating `name:` and records the raw expression string rather than `checks` (and if GitHub later evaluates `name:` on skipped jobs, it resolves to `checks (draft)`), so marking a draft ready never inherits a skipped `checks` check run; on ready PRs and `workflow_dispatch` runs, `name:` resolves to `checks`, matching ruleset `28249402` and `release.yml:102`.
- Concurrency-cancelled PR runs triggering `always()` on `checks` (`.github/workflows/ci.yml:55-57,401`) — verified on run `52159618564` (superseded by `a69437b`): `checks` runs for ~1s and records `failure` on the superseded commit while the workflow run itself concludes `cancelled`. This is the intentional fail-closed trade-off because `!cancelled()` would let a cancelled run on a PR's HEAD emit `checks: skipped`, which GitHub counts as satisfying a required check.
- Background `docker compose up -d` race and error handling in `app` (`.github/workflows/ci.yml:262-302`) — redirecting `> "$RUNNER_TEMP/compose.log" 2>&1 < /dev/null &` closes inherited FDs so the step returns immediately while the pull overlaps `./.github/actions/setup` (confirmed in run `52183815037`); `set +e` inside the subshell preserves non-zero exit codes into `compose-status`; `Wait for Mongo and Mailpit` dumps `compose.log` and fails closed on non-zero status, empty status file, or 300s timeout; and a decimal exit code write can never falsely read as `"0"` because no non-zero bash exit code starts with `0`.
- Cross-job env and build-artifact isolation across `unit`, `build`, and `app` (`.github/workflows/ci.yml:125-373`) — `unit` runs all 119 test files (1,757 tests) with no `env:` block locally and in CI; `build` runs `pnpm build` and the three static/build gates with only `VITE_OPENPANEL_*`; `app` runs `scripts/dev.mjs` and all six DB/server gates without `.output` or `VITE_OPENPANEL_*`, and `docker-compose.dev.yml` has no bind mounts that could collide with `pnpm install`.
- Composite action pinning and cache save (`.github/actions/setup/action.yml:1-15`) — pins match `origin/main` verbatim (`pnpm/action-setup@b906aff...`, `actions/setup-node@49933ea...`, `node-version: 24` resolving `v24.24.0` within `package.json` `engines`, `pnpm install --ignore-workspace --frozen-lockfile`), and `Post Run ./.github/actions/setup` executes normally in CI.
- Merge commit `10b41b5486aa7deafdaa9d018f65c0418e3e4914` — clean merge of `origin/main` (`4ca487d`) preserving PR #12 (`scripts/gate-content*.mjs`) and PR #14 (`vitest.config.ts`) with no dropped lines or conflict residue.

## Minor / nits

- Pre-existing untouched billing/count comments outside the diff: `CLAUDE.md:262-263` (`each run bills roughly three minutes`) and `.github/workflows/ci.yml:166-170` (`The two gate scripts this repo runs in CI`, while `build` runs three and `app` runs six) pre-date this branch and were not modified here.
- `.github/workflows/ci.yml:115` (`# Beside Typecheck since the jobs were split, no longer after it.`) carries a small bit of changelog phrasing (`since the jobs were split, no longer after it`) beside the load-bearing warning to read `Typecheck` first when both jobs are red.

## Test quality

Branch adds or modifies no test files; Phase 4.5 tautology audit skipped.

## Before opening the PR

- **CI readiness:** PR #11 (`nick-vogel/riverbed#11`) is already open and green on HEAD `10b41b5486aa7deafdaa9d018f65c0418e3e4914` (`typecheck`, `lint`, `unit`, `build`, `app`, and `checks` all passed in run `52183815037`; `mergeStateStatus: CLEAN`). Local `actionlint`, `shellcheck`, `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run`, and static gates all pass.
- **Commit hygiene:** Working tree is clean (aside from this review doc). No untracked scratch files.
- **Likely reviewer asks:** None blocking. Optional cleanup of the two LOW comment-hygiene entries if desired.

## Verdict

**Ready to merge / open PR as-is** (PR #11 is already open and green). Gate: zero blocking findings (**CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 1** aggregated comment hygiene).
