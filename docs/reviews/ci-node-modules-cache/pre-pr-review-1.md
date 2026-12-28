# Pre-PR review: `ci-node-modules-cache` Cache the installed node_modules between CI jobs

**Branch:** `ci-node-modules-cache` vs `origin/main` (merge-base `c179f098619fbb7baffebad7955b497db82edd6c`, `Merge pull request #15 from nick-vogel/ci-app-job-boot`)
**Reviewed at:** HEAD `40965de1aadbef835549b35088b98ff3795c1db9` (`Merge remote-tracking branch 'origin/main' into ci-node-modules-cache`) + 0 files with uncommitted changes, 3 files total, +32 / −3
**Reviewed against:** PR #17 (`nick-vogel/riverbed#17`, `Cache the installed node_modules between CI jobs`), commits `dc1809fcdc42530ba4dd0eab74175890c94c403e` (`Cache the installed node_modules between CI jobs`) and `29b1571180a2c180854883c5b2f1500b392a915e` (`Name the cache ci.yml now uses`), `CLAUDE.md`, `.claude/rules/no-test-database.md`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`, and `.github/actions/setup/action.yml`.
**Date:** 2026-12-27
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon, high) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Workflow and composite schema lint | `actionlint -verbose .github/workflows/ci.yml .github/workflows/release.yml` | Pass (0 parse errors, 0 lint errors across both files and the referenced composite action) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Unit tests | `pnpm exec vitest run` | Pass (119 test files, 1,758 tests passed) |
| Static gates | `node scripts/gate-module-boundary.mjs`, `node scripts/gate-emdash-oracle.mjs` | Pass (22/22 modules on `/reader` and `/demo`; 10/10 em-dash oracle legs passed) |
| Upstream action SHA pins and contracts | Inspected `actions/cache@0057852bfaa89a56745cba8c7296529d2fc39830` (`restore/action.yml`, `save/action.yml`, `src/restoreImpl.ts`, `src/saveImpl.ts`, `src/saveOnly.ts`, `src/stateProvider.ts`) and `actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020` (`action.yml`) via GitHub API | Pass (`0057852b` resolves to tag `v4.3.0`; `setup-node` outputs `node-version`; `NullStateProvider` always emits `cache-primary-key` before restore even on miss; `saveOnlyRun` warns and exits `0` on save errors) |
| Cache key completeness and `node_modules` portability | Audited `package.json`, `pnpm-lock.yaml`, `node_modules/.modules.yaml`, `node_modules/.pnpm-workspace-state-v1.json`, checked dotfiles (`.npmrc`, `pnpm-workspace.yaml`, `.pnpmfile.cjs`), and scanned symlinks via `find node_modules -type l -lname '/*'` | Pass (0 absolute symlinks; no `.npmrc`, workspace file, pnpmfile, patches, `file:`/`link:` deps, or project lifecycle install scripts; `node_modules/.pnpm` holds 1,016 entries; Vite/Vitest write `.vite`/`.vite-temp`/`.nitro` under `node_modules` only after setup) |
| Cold-cache miss + save path in live CI | Inspected live runs `52158629605` (`workflow_dispatch`, `dc1809f`) and `52159884931` (`pull_request`, `5f032a5`) and GitHub caches API | Pass (`typecheck` missed, installed via `pnpm install --ignore-workspace --frozen-lockfile`, saved `248.89 MiB` in `5.832s` under exact key `node-modules-Linux-X64-v24.24.0-50637244...`; `typecheck` finished in 39s / 34s vs `app` 69s / 59s) |
| Warm-cache restore path in live CI | Inspected live runs `52158857314`, `52159063467`, and HEAD `52188744085` (`40965de`) across all 6 jobs | Pass (all 5 worker jobs hit exact cache, skipped install and save, executed every check including `vite build` and all 6 `app` gates cleanly, and `checks` passed; PR #17 `mergeStateStatus: CLEAN`) |
| Repo-wide stale cache references and merge audit | Grepped `.github/`, `CLAUDE.md`, and `docs/` for pnpm/setup cache references; inspected commits `dc1809f`, `29b1571`, and merges `8c6a7b8`, `5f032a5`, `40965de` | Pass (`release.yml:188` updated; no stale pnpm-cache references remain outside historical review docs; merge `40965de` cleanly preserved `origin/main`) |
| Local `pnpm build` + `gate-analytics-inlined.mjs` | Not run locally (`VITE_OPENPANEL_CLIENT_ID` and `VITE_OPENPANEL_API_URL` are not set in this shell) | Not run locally; verified in CI `build` job `161383192118` of run `52188744085` |
| Local `app` gates (Mongo, Mailpit, dev server) | Not run locally (Phase 3 rule: do not start infrastructure) | Not run locally; verified in CI `app` job `161383192244` of run `52188744085` |
| Phase 4.5 Tautology audit | Checked changed file list | Skipped (branch adds or modifies no test files) |

**Overall:** Switching `.github/actions/setup/action.yml` from `actions/setup-node`'s `cache: pnpm` store cache to an exact-key `actions/cache/restore` + `actions/cache/save` of `node_modules` is sound, minimal, and verified end-to-end on both cold and warm GitHub Actions runs. The key captures every input that affects `node_modules` in this repository, omits `restore-keys` so checks never run against stale packages, saves from a single fast job (`typecheck`) immediately after install before any tool writes into `node_modules`, and fails safely without blocking CI if a cache save errors. Zero confirmed defects were found; the branch is ready to merge as-is.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Cache key completeness (`.github/actions/setup/action.yml:28`) — the key hashes `pnpm-lock.yaml`, `package.json`, and `.github/actions/setup/action.yml` alongside `runner.os`, `runner.arch`, and `steps.node.outputs.node-version` (`v24.24.0` in live logs). The repository has no `.npmrc`, `pnpm-workspace.yaml`, `.pnpmfile.cjs`, `patchedDependencies`, `file:`/`link:` dependencies, or project `preinstall`/`install`/`postinstall`/`prepare` scripts, so nothing outside the key alters `node_modules`.
- `cache-primary-key` availability on a cache miss (`.github/actions/setup/action.yml:36-40`) — checked `actions/cache@0057852b` (`src/restoreImpl.ts` + `src/stateProvider.ts`): `restoreOnlyRun` uses `NullStateProvider`, which writes `outputs.cache-primary-key` before calling `cache.restoreCache`, so the primary key is always populated on a miss (confirmed in live cold run `52159884931`, job `161290117790`).
- `Save node_modules` error handling and failed-install guard (`.github/actions/setup/action.yml:35-40`) — `if: inputs.save-cache == 'true' && steps.modules.outputs.cache-hit != 'true'` carries GitHub Actions' implicit `success()`, so a failed `pnpm install` skips saving; and `actions/cache/save` (`src/saveImpl.ts` + `src/saveOnly.ts`) catches save errors, emits a warning, and exits `0`, so a transient cache-save failure cannot turn `typecheck` red.
- Portability of archived `node_modules` without a restored pnpm store (`.github/actions/setup/action.yml:24-32`) — `find node_modules -type l -lname '/*'` returned zero absolute symlinks, `actions/cache` archives and restores via GNU `tar` preserving symlinks and permissions, and no job step in `ci.yml` reads `node_modules/.modules.yaml`'s `storeDir` after setup (confirmed across all 5 worker jobs in warm-cache run `52188744085`).
- Cache contamination from Vite/Vitest writes under `node_modules` (`.github/actions/setup/action.yml:33-40`) — local worktree inspection confirmed `.vite`, `.vite-temp`, and `.nitro` are created under `node_modules` by tools during checks; placing `Save node_modules` inside `setup/action.yml` immediately after `Install dependencies` guarantees the saved archive contains only the clean post-install tree.
- Single-saver placement in `typecheck` (`.github/workflows/ci.yml:105-109`) — only `typecheck` sets `save-cache: 'true'`, all 5 worker jobs share the exact same draft-skip `if:` guard so `typecheck` runs whenever any other job runs, and across all 5 live runs `typecheck` finished 25s–30s ahead of `app` even on cold runs that paid the ~5.8s archive/upload.
- Stale cache-name references outside `ci.yml` (`.github/workflows/release.yml:188`) — commit `29b1571` updated the quota-eviction comment in `release.yml`, and a repo-wide grep found no remaining stale references to the old pnpm cache outside historical review docs.
- `actions/cache@v4.3.0` (`0057852bfaa89a56745cba8c7296529d2fc39830`) vs `v5`/`v6` — `v5.0.0` switched runtime metadata to `node24` and `v5.1.0` improved a warning message for read-only cache tokens on `pull_request_target` (which `ci.yml` does not use). GitHub runners already execute `v4.3.0` cleanly on Node 24 alongside the repo's other pinned v4 actions (`actions/checkout@v4.4.0`, `actions/setup-node@v4.4.0`, `pnpm/action-setup@v4.3.0`).

## Minor / nits

- `.github/actions/setup/action.yml:25,37` — `actions/cache@v4.3.0` still targets `node20` (emitting the same forced-Node-24 deprecation warning and `DEP0040` `punycode` notice already emitted by `checkout@v4.4.0`, `setup-node@v4.4.0`, and `pnpm/action-setup@v4.3.0`). Pinning `actions/cache@v5.1.0` (`caa296126883cff596d87d8935842f9db880ef25`) or upgrading all workflow actions to Node 24 together in a follow-up avoids adding another Node 20 action to clean up later.
- Remember PR #17's post-merge operational step: dispatch `ci.yml` once on `main` after merging so future PRs can read a warm `node_modules` cache from `refs/heads/main`.

## Test quality

Branch adds or modifies no test files; Phase 4.5 tautology audit skipped.

## Before opening the PR

- **CI readiness:** PR #17 (`nick-vogel/riverbed#17`) is already open and green on HEAD `40965de1aadbef835549b35088b98ff3795c1db9` (`typecheck`, `lint`, `unit`, `build`, `app`, and `checks` all passed in warm-cache run `52188744085`; `mergeStateStatus: CLEAN`). Local `actionlint`, `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (119 files, 1,758 tests), and static gates all pass.
- **Commit hygiene:** Working tree is clean (aside from this review doc). No untracked scratch files.
- **Likely reviewer asks:** None blocking. Optional follow-up to move workflow actions (`checkout`, `setup-node`, `pnpm/action-setup`, `cache`) onto their Node 24 releases together.

## Verdict

**Ready to merge / open PR as-is** (PR #17 is already open and green). Gate: zero blocking findings (**CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0**).
