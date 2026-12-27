# Pre-PR review: `ci-release-image-export` Export the release image as zstd and skip the builder teardown

**Branch:** `ci-release-image-export` vs `origin/main` (merge-base `c179f098619fbb7baffebad7955b497db82edd6c`, `Merge pull request #15 from nick-vogel/ci-app-job-boot`)
**Reviewed at:** HEAD `b359690ebe495d3c245faf16c28551d73fbfc197` (`Merge remote-tracking branch 'origin/main' into ci-release-image-export`) + 0 files with uncommitted changes, 1 file total, +11 / −1
**Reviewed against:** PR #13 (`nick-vogel/riverbed#13`, `Export the release image as zstd and skip the builder teardown`), commit `ab386637685497648457dd07368eda47ee61f80f` (`Export the release image as zstd and skip the builder teardown`), `CLAUDE.md`, `.claude/rules/no-test-database.md`, `Dockerfile`, `.github/workflows/release.yml`, `docs/plans/riverbed-v1-phase-6-deploy.md`, and live release run `50843854054` (`v1.9.0`)
**Date:** 2026-12-27
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon, high) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Workflow schema & expression lint | `actionlint -verbose .github/workflows/release.yml` | Pass (0 parse errors, 0 lint errors) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Live CI run on HEAD `b359690` | `gh pr view 13` + `gh run view 52188744740` | Pass (`typecheck`, `lint`, `unit`, `build`, `app`, and `checks` all succeeded; `mergeStateStatus: CLEAN`) |
| Pinned action source audit (`setup-buildx-action` & `build-push-action`) | Inspected exact pinned commits `docker/setup-buildx-action@8d2750c68a42422c14e847fe6c8ac0403b4cbd6f` (`action.yml`, `src/context.ts`, `src/main.ts`) and `docker/build-push-action@10e90e3645eae34f1e60eeb005ba3a3d33f178e8` (`src/context.ts`, `src/main.ts`, `src/state-helper.ts`) via `gh api` | Pass (`cleanup: false` skips only post-step teardown after `Post Build and push` and `Post Log in to GHCR`; `outputs` parses single comma-separated entry with `ignoreComma: true`; `--iidfile`, `--metadata-file`, `--tag`, and `--attest disabled=true` flags are all preserved) |
| Buildx & BuildKit exporter semantics | Audited `docker/buildx` (`commands/build.go`, `build/opt.go`, `util/buildflags/export.go`) and `moby/buildkit@v0.35.2` (`exporter/containerimage/export.go`, `opts.go`, `util/compression/compression.go`, `zstd.go`, `solver/llbsolver/solver.go`, `compat/compat.go`) | Pass (`opt.Tags` populates `name=` on `type=image` so all three tags push; BuildKit `v0.35.2` defaults `compatibilityVersion` to `CompatibilityVersion031`, enabling OCI media types even with zero attestations; `unpack` defaults to `false`; dropping the two compression keys cleanly reverts to `gzip`) |
| Local BuildKit zstd export shape | Ran `docker buildx build --platform linux/amd64 --provenance=false --sbom=false --output type=oci,dest=...,compression=zstd,compression-level=3` on a scratch Dockerfile (`FROM busybox:1.37` + `RUN`) in `mktemp -d` and inspected the emitted manifest | Pass (emitted `application/vnd.oci.image.manifest.v1+json` with base layer `application/vnd.oci.image.layer.v1.tar+gzip` and newly built layer `application/vnd.oci.image.layer.v1.tar+zstd`) |
| Docker Engine zstd pull compatibility | Audited `moby/moby@v23.0.0` `pkg/archive/archive.go` + Docker Engine 23.0 release notes | Pass (per-layer magic-byte detection and `klauspost/compress/zstd` decompression supported since Docker Engine 23.0, including mixed gzip + zstd OCI manifests) |
| Baseline `v1.9.0` timings & live manifest verification | Audited `gh run view 50843854054` logs/step timings and `docker buildx imagetools inspect --raw ghcr.io/nick-vogel/riverbed:v1.9.0` | Pass (confirmed `BuildKit v0.35.2`, `MediaType: application/vnd.oci.image.manifest.v1+json`, `exporting layers 33.9s`, `Post Run docker/setup-buildx-action` `23s`, job duration `2m37s`, and 10 layers totaling ~353 MB with `node_modules` at 254 MB) |
| Whole-surface & comment-hygiene check | `git grep` across repo for `release.yml`, `setup-buildx`, `build-push-action`, `zstd`, `dokploy`, `ghcr`; reviewed merge commit `b359690ebe495d3c245faf16c28551d73fbfc197` | Pass (`.github/workflows/release.yml` is the only workflow using buildx/build-push; no conflicting comments or docs; merge cleanly brings in `origin/main`) |
| End-to-end GHCR push + Dokploy pull on `main-box` | Not run (running `release.yml` pushes to production GHCR and triggers the Dokploy deploy webhook; `main-box` Docker daemon is inaccessible without sudo) | Not run; PR #13 records a probe on GitHub runners pushing to a throwaway registry, pulling back, and booting (`/login` 200), and `main-box` on Docker Engine 29.4.2 |
| Local `pnpm exec vitest run` / `pnpm build` / `app` gates | Not run locally (branch touches only `.github/workflows/release.yml`, no application or script code; do not start local infrastructure per Phase 3) | Not run locally; all six CI jobs passed in run `52188744740` |
| Phase 4.5 Tautology audit | Checked changed file list | Skipped (branch adds or modifies no test files) |

**Overall:** Both changes in `.github/workflows/release.yml`—skipping Buildx builder teardown on the ephemeral GitHub-hosted runner (`cleanup: false`) and switching newly built image layers to zstd level 3 via `outputs: type=image,push=true,compression=zstd,compression-level=3`—preserve all three pushed tags, single-manifest OCI output without attestations, GHCR logout order, and build metadata/summary generation. Every timing claim in the added comments matches the live `v1.9.0` release run (`50843854054`). Zero confirmed defects were found; the branch is ready to merge as-is, with the normal caveat that the first real release is the first live exercise against GHCR and `main-box`.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Omitting `oci-mediatypes=true` from `outputs: type=image,push=true,compression=zstd,compression-level=3` (`.github/workflows/release.yml:169`) — `docker/setup-buildx-action@8d2750c68a42422c14e847fe6c8ac0403b4cbd6f` creates a `docker-container` builder on `moby/buildkit:buildx-stable-1` (`v0.35.2` in run `50843854054`); in BuildKit `v0.31+`, `DefaultOCITypes` returns `true` by default even with `provenance: false` and `sbom: false` (`solver/llbsolver/solver.go:261-263`, `exporter/containerimage/export.go:576-581`, and confirmed live on `ghcr.io/nick-vogel/riverbed:v1.9.0` which already has `application/vnd.oci.image.manifest.v1+json`).
- Omitting `force-compression=true` resulting in a mixed gzip + zstd OCI manifest (`.github/workflows/release.yml:169`) — keeping base `node:24.24.0-bookworm-slim` layers as `application/vnd.oci.image.layer.v1.tar+gzip` while compressing newly built layers (`node_modules`, `.output`, `package.json`, `mkdir`) as `application/vnd.oci.image.layer.v1.tar+zstd` is valid per OCI Image Spec v1.1, is handled per-layer by Docker Engine 23.0+ (`moby/moby@v23.0.0` `pkg/archive/archive.go:185-288`), avoids spending CI CPU recompressing ~81 MB of base layers on every release, and preserves base-layer digest reuse on `main-box`.
- Replacing `push: true` with `outputs: type=image,push=true,...` dropping tags, attestations settings, `iidfile`/`metadata-file`, or changing `unpack` behaviour (`.github/workflows/release.yml:169`) — `docker/build-push-action@10e90e3645eae34f1e60eeb005ba3a3d33f178e8` parses `outputs` with `ignoreComma: true`, keeps `--iidfile`, `--metadata-file`, `--tag` (all 3 tags), and `--attest type=provenance,disabled=true` / `type=sbom,disabled=true`; `docker/buildx` merges all `--tag` entries into `name=` on `type=image` (`build/opt.go:431-445`) so BuildKit pushes `:tag`, `:sha-<short>`, and `:latest` (`export.go:286-415`); `unpack` defaults to `false` in BuildKit's image exporter (`export.go:179`).
- Skipping builder teardown via `cleanup: false` breaking post-steps or leaking credentials (`.github/workflows/release.yml:150`) — GitHub Actions runs post-steps in reverse order, so `Post Build and push` (`docker buildx history export` + artifact upload) and `Post Log in to GHCR` (`docker logout ghcr.io`) both finish before `Post setup-buildx-action` returns early; `DOKPLOY_WEBHOOK_URL` is scoped only to the deploy step, `github.token` is not passed to BuildKit (`context: .`) and expires at job end, and `runs-on: ubuntu-latest` discards the VM immediately after job completion.
- Rollback / undo instruction in comment (`.github/workflows/release.yml:167`) — dropping `compression=zstd,compression-level=3` leaves `outputs: type=image,push=true`, which defaults to `compression.Default` (`Gzip`) in BuildKit (`exporter/containerimage/export.go:81`, `util/compression/compression.go:78`), restoring gzip exports cleanly.

## Minor / nits

- Explicitly adding `oci-mediatypes=true` to `outputs:` (`.github/workflows/release.yml:169`) is unnecessary on `ubuntu-latest`'s BuildKit `v0.35.2` (where OCI media types are already the default since `v0.31`), but would defensively guarantee OCI media types if the workflow were ever run against an older pinned BuildKit `< v0.31`. No action required on the current setup.

## Test quality

Branch adds or modifies no test files; Phase 4.5 tautology audit skipped.

## Before opening the PR

- **CI readiness:** PR #13 (`nick-vogel/riverbed#13`) is already open and green on HEAD `b359690ebe495d3c245faf16c28551d73fbfc197` (`typecheck`, `lint`, `unit`, `build`, `app`, and `checks` all passed in run `52188744740`; `mergeStateStatus: CLEAN`). Local `actionlint`, `pnpm typecheck`, and `pnpm lint` all pass.
- **Commit hygiene:** Working tree is clean (aside from this review doc). No untracked scratch files.
- **Likely reviewer asks:** On the next real release (`v1.10.0` or equivalent), confirm `Inspect the pushed manifest` shows a single `application/vnd.oci.image.manifest.v1+json` manifest on GHCR and verify the running container digest on Dokploy after the webhook fires.

## Verdict

**Ready to merge / open PR as-is** (PR #13 is already open and green). Gate: zero blocking findings (**CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0**).
