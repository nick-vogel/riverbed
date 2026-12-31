# Pre-PR review: riverbed#96 Staging builds skip the two speedups the release build has

**Branch:** `riverbed-96-staging-build` vs `origin/main` (merge-base `ddb148d8616511a3262b5f3f43dc59d02676f056`, `Merge pull request #88 from nick-vogel/riverbed-86-test-purge`)
**Reviewed at:** HEAD `2bdb955daf65a342eb3f57f92cd30eb075e12f85` (`riverbed#96 Give the staging build the zstd layers and kept builder the release build has`), clean working tree (0 uncommitted files, 0 untracked files), 1 file total, +6 / -1
**Reviewed against:** issue `nick-vogel/riverbed#96` ("Staging builds skip the two speedups the release build has"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, `.github/workflows/release.yml`, prior review docs (`docs/reviews/ci-release-image-export/pre-pr-review-1.md`, `pre-pr-review-2.md`, `docs/reviews/infra/staging-workflow/pre-pr-review-1.md`, `pre-pr-review-2.md`), and the global review rules (`comments-must-be-load-bearing`, `whole-surface-of-a-change`, `nearest-in-repo-precedent`, `leave-the-code-better`, `measured-claims`). No prior `pre-pr-review-*.md` docs exist for `#96` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Workflow schema & expression lint | `actionlint -verbose .github/workflows/staging.yml .github/workflows/release.yml .github/workflows/ci.yml` (`actionlint` 1.7.12) | Pass (0 parse errors, 0 lint errors across all 3 workflows) |
| Parsed YAML parity with `release.yml` & preserved settings | Ruby `YAML.load_file` comparison of `.github/workflows/staging.yml` and `.github/workflows/release.yml` | Pass (`docker/setup-buildx-action@8d2750c68a42422c14e847fe6c8ac0403b4cbd6f` pins match with `cleanup: false`; `docker/build-push-action@10e90e3645eae34f1e60eeb005ba3a3d33f178e8` pins match with `outputs: type=image,push=true,compression=zstd,compression-level=3`; `push` key removed; `tags` keep `:staging` and `:staging-sha-<short>`; `build-args` absent so analytics stay empty; `provenance: false`, `sbom: false`, `platforms: linux/amd64`, and `persist-credentials: false` preserved) |
| Existing staging workflow security & webhook repros | `bash docs/reviews/infra/staging-workflow/repro/webhook-non-2xx.sh .github/workflows/staging.yml` and `bash docs/reviews/infra/staging-workflow/repro/token-in-build-context.sh .github/workflows/staging.yml` | Pass (both exit 0; all 7 webhook status/connection cases pass, `persist-credentials: false` stays effective, and no token reaches the local buildx build) |
| Live release precedent verification | Audited live `release.yml` run `52758613034` (`v1.10.3`, `df3f59f`, 2026-12-30) running the identical action pins, `cleanup: false`, and zstd `outputs:` line | Pass (`exporting layers 3.8s done`, single `application/vnd.oci.image.manifest.v1+json` manifest verified by `Inspect the pushed manifest`, `Post Log in to GHCR` ran before `Post Run docker/setup-buildx-action`, and `Post Run docker/setup-buildx-action` completed in <1s) |
| Live CI run on HEAD `2bdb955` | `gh run view 52794040373 --repo nick-vogel/riverbed` | Pass (all 10 jobs green: `typecheck`, `lint`, `unit (1)`, `unit (2)`, `build`, `app`, `request (1..3)`, `checks`) |
| Typecheck & typed lint | `pnpm typecheck` (`tsc --noEmit`) and `pnpm lint` (`eslint .`) | Pass (both exit 0) |
| Em-dash & ASCII hygiene | `node scripts/gate-emdash-oracle.mjs` + filtered diff scan (`grep -E '^\+'` for non-ASCII) | Pass (10/10 gate legs passed; added lines in `.github/workflows/staging.yml` are ASCII clean with zero em-dashes) |
| Whole-surface workflow check | `git grep -n 'setup-buildx\|build-push-action\|staging\.yml'` across the repo | Pass (`release.yml` and `staging.yml` are the only workflows using `setup-buildx-action` and `build-push-action`; `ci.yml` does not build container images) |
| Live staging dispatch & Dokploy pull | Not run | Explicitly excluded by issue `#96` ("The next staging deploy is the live check. Nobody dispatches one only for this."); staging host already runs zstd release images (`v1.10.0` to `v1.10.3`) on Docker 29.4.2 |
| Local `pnpm test` / Mongo / Mailpit gates | Not run locally | Branch modifies only `.github/workflows/staging.yml` (no application or script code); do not start local infrastructure per Phase 3. Full CI run `52794040373` already passed `unit (1..2)`, `build`, `app`, and `request (1..3)` on HEAD `2bdb955` |
| Phase 4.5 Tautology audit | Checked changed file list | Skipped (branch adds or modifies no test files) |

**Overall:** Every acceptance criterion in issue `nick-vogel/riverbed#96` holds. `.github/workflows/staging.yml` now mirrors `.github/workflows/release.yml` (introduced in `ab386637685497648457dd07368eda47ee61f80f`, `Export the release image as zstd and skip the builder teardown`) on the exact same pinned action SHAs with `cleanup: false` and `outputs: type=image,push=true,compression=zstd,compression-level=3`, while keeping staging's image tags, omitted analytics build args, `provenance: false`, `sbom: false`, `persist-credentials: false`, and webhook check intact. `actionlint`, both existing staging repro scripts, local typecheck/lint, and full CI run `52794040373` on HEAD `2bdb955` all pass with zero Confirmed defects. The branch is ready to open a PR as-is.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Replacing `push: true` with `outputs: type=image,push=true,compression=zstd,compression-level=3` while keeping `tags:`, `provenance: false`, and `sbom: false` (`.github/workflows/staging.yml:75-91`) - exact same pinned `docker/build-push-action@10e90e3645eae34f1e60eeb005ba3a3d33f178e8` (`v6.19.2`) and `outputs:` value as `.github/workflows/release.yml:160-169`; `docker/buildx` merges every `--tag` entry into `name=` on `type=image`, pushing both `:staging` and `:staging-sha-<short>` to one `application/vnd.oci.image.manifest.v1+json` manifest with zero attestations, verified live on `release.yml` run `52758613034` and in `docs/reviews/ci-release-image-export/pre-pr-review-2.md` (Attacks 1 to 4).
- Omitting `oci-mediatypes=true` and `force-compression=true` from `outputs:` (`.github/workflows/staging.yml:81`) - `docker/setup-buildx-action@8d2750c68a42422c14e847fe6c8ac0403b4cbd6f` (`v3.12.0`) runs BuildKit `v0.35.2` on `ubuntu-latest`, which emits `application/vnd.oci.image.manifest.v1+json` by default and writes mixed `tar+gzip` base layers + `tar+zstd` app layers, confirmed both in `docs/reviews/ci-release-image-export/pre-pr-review-2.md` (Attack 2) and live on `v1.10.0` through `v1.10.3` running on the same Docker 29.4.2 host.
- Skipping builder teardown via `cleanup: false` on a workflow that accepts arbitrary refs (`.github/workflows/staging.yml:62-65`) - `runs-on: ubuntu-latest` (`staging.yml:35`) is a fresh ephemeral GitHub-hosted VM discarded at job end, `concurrency: { group: staging-deploy, cancel-in-progress: false }` serializes runs, `persist-credentials: false` (`staging.yml:60`) keeps the job token out of the build context (re-verified via `token-in-build-context.sh`), and GitHub Actions runs `Post Build and push` and `Post Log in to GHCR` (`docker logout`) before `Post Run docker/setup-buildx-action` exits early.
- Added cross-reference comments pointing to `release.yml` (`.github/workflows/staging.yml:64,79-80`) - both comments are load-bearing (preventing a future reader from re-adding `push: true` or dropping `cleanup: false`) and accurately point to `.github/workflows/release.yml:147-150` and `:164-168`, which hold the rationale, Docker 23.0+ requirement, and gzip rollback instructions without duplicating numbers across two files.
- Whole-surface parity across `.github/workflows/` - `git grep` confirms `ci.yml` does not use `setup-buildx-action` or `build-push-action`; `staging.yml` was the only remaining image build workflow on gzip and builder teardown.

## Minor / nits

- `.github/workflows/staging.yml:88-89` (pre-existing, untouched by this branch) still says "with no orphan untagged package versions in GHCR", which `docs/reviews/infra/staging-workflow/pre-pr-review-1.md` Finding 3 previously noted and PR #25 explicitly deferred (re-deploying the same commit moves both tags and leaves the earlier digest untagged; attestations are only what `provenance: false` and `sbom: false` avoid). Outside this branch's diff; no action required here.

## Test quality

Branch adds or modifies no test files; Phase 4.5 tautology audit skipped.

## Before opening the PR

- **CI readiness:** `actionlint`, `pnpm typecheck`, `pnpm lint`, `node scripts/gate-emdash-oracle.mjs`, both staging workflow repro scripts, and full GitHub Actions CI run `52794040373` on HEAD `2bdb955` all pass.
- **Commit hygiene:** Working tree is clean aside from this review doc (`docs/reviews/riverbed-96/pre-pr-review-1.md`); commit it with `riverbed#96 pre-PR review 1` if keeping the review doc on the branch.
- **Likely reviewer asks:** Confirm on the next natural staging deploy (not dispatched solely for this change, per issue `#96`) that `Inspect the pushed manifest` prints a single `application/vnd.oci.image.manifest.v1+json` manifest, layer export drops to single-digit seconds, `Post Run docker/setup-buildx-action` finishes immediately, and Dokploy pulls the updated `:staging` image cleanly.

## Verdict

**Ready to open a PR as-is.** Zero Confirmed defects (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW) and all `nick-vogel/riverbed#96` acceptance criteria verified.
