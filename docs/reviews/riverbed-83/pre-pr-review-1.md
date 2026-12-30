# Pre-PR review: riverbed#83 Update Nitro, whose dev server drops a request on an idle connection

**Branch:** `riverbed-83-nitro-update` vs `origin/main` (merge-base `1376eceed821959d05b633fb9adf7178d0ca0f32`, `Merge pull request #84 from nick-vogel/riverbed-56-own-icons`)
**Reviewed at:** HEAD `9efec6a71dd43eb1375b6549c26156c8c7e84da9` (`riverbed#83 Update Nitro to 3.0.26122300`), clean working tree (0 uncommitted files, 0 untracked files), 3 files total, +51 / −406
**Reviewed against:** issue `nick-vogel/riverbed#83` ("Update Nitro, whose dev server drops a request on an idle connection"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, global review rules (`whole-surface-of-a-change`, `comments-must-be-load-bearing`, `leave-the-code-better`, `nearest-in-repo-precedent`, `tests-can-go-red`, `tests-state-a-rule`, `test-every-fallback-path`), Nitro release notes `v3.0.260610-beta` → `v3.0.26122300`, `nitrojs/nitro#4693`, and `unjs/env-runner#118`. No plan/spec docs or prior review docs exist for `#83` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass (exit 0) |
| Typed lint & `void` / `eslint-disable` policy | `pnpm lint` + diff review of `vite.config.ts` | Pass (exit 0; no `void` or `eslint-disable` lines added) |
| Unit tests (full suite) | `pnpm exec vitest run` | Pass (167 files, 2,415 tests, exit 0; includes `scripts/lib/tslib-workaround.test.mjs` 4/4) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-video-shared-fixture.mjs` | Pass (all 3 exit 0) |
| Upstream fix presence & idle pooled socket reuse | Inspected `node_modules/.pnpm/env-runner@0.3.15/node_modules/env-runner/dist/_chunks/common-worker-utils.mjs` (`keepAliveTimeout: 0`) and ran `NodeWorkerEnvRunner` in `mktemp -d` across a 6.5s idle pause | Pass (`req1` 200 and `req2` after 6.5s idle 200 on the same pooled socket, `remotePort: 53177`, `sameSocket: true`) |
| Dev server behaviour & idle pause | Probed running lane dev server on `http://localhost:3015` (PID 77728): `/login`, `/api/health` (with 6.5s pause), `/robots.txt`, `/manifest.webmanifest`, `/sw.js`, `HEAD` requests, `/../etc/passwd`, `/foo\bar`, `/app-favicons?f=...` with and without `Sec-Fetch-Dest: image`, and `X-Forwarded-For` | Pass (`/app-favicons?f=arstechnica.com-1.ico` with `Sec-Fetch-Dest: image` returns `200 image/x-icon` and full security headers without `riverbed-dev-favicons`; 6.5s idle pause returns `200`; `X-Forwarded-For` blocked with `403 x-dev-access: blocked` in dev only per Nitro `#5300`) |
| Dev request & favicon gates | `pnpm gate gate-seo gate-pages-render gate-waitlist gate-blog-rss`; `pnpm gate gate-favicons` | `gate-seo`, `gate-pages-render`, `gate-waitlist`, `gate-blog-rss` 4/4 PASS; `gate-favicons` passed all favicon-serving and Playwright `<img>` render assertions (`{"icon":true,"glyph":false}`) and failed only on the documented Payload v4 local-storage rename assertion (item 20 in `docs/payload-v4-feedback.md`) |
| `gate-poll` on newly started dev servers | Not run cleanly on a fresh server (`pnpm gate gate-poll` ran against pre-existing PID 77722/77728 on port 3015 which held a different `CRON_SECRET` than SOPS `riverbed/local.env`, so `/api/payload-jobs/run` answered 401; all non-cron assertions passed with 0 `ECONNRESET`; pre-existing lane server was left untouched per live-worktree rules) | Partial — cron polling loop on fresh dev servers must be confirmed after stopping/restarting the lane server with matching env |
| Production server boot (plain & `--s3`) and E2E surface | Inspected `.output/nitro.json` (`nitro@3.0.26122300`) and `.output/server/node_modules/tslib/modules/index.js`; booted `.output/server/index.mjs` on port 3199 with dummy `S3_*` env and plain env; tested public pages (`/`, `/features`, `/demo`, `/blog`, `/privacy`, `/faq`), `/admin`, `/login`, Better Auth OTP sign-in via Mailpit (`:8040`), `/reader`, `/app-reader/unread`, `POST /api/media` (`multipart/form-data`), `/app-favicons?f=...` (with/without `Sec-Fetch-Dest: image`), static assets + `Range: bytes=0-99` on `/video/riverbed-walkthrough-light.mp4`, `HEAD`, `Vary`, `X-Forwarded-For`, `/../etc/passwd`, and `/foo\bar` | Pass (S3 boot 200 on `/`, `/admin`, `/login`, `/api/health`; plain boot 200 on all public pages, OTP sign-in, `/reader`, `/app-reader/unread`, `/app-favicons` with `Sec-Fetch-Dest: image`, `201` on multipart `/api/media`, `206` on video `Range`, `200` with `X-Forwarded-For`, `400` on dot-segment and backslash paths, no unexpected `Vary: Cookie`). Note: `node scripts/gate-production-boot.mjs` itself was not run directly because PID 77728 held port 3015 and `.output/server/index.mjs` mtime (`23:30`) predates `package.json`/`pnpm-lock.yaml`/`vite.config.ts` (`23:34`) |
| Docker / CI Linux `--frozen-lockfile --prod` install | Ran `pnpm@10.34.10` (`npm install -g pnpm@10`, matching `Dockerfile:48` and `.github/actions/setup/action.yml:11`) inside `node:24-slim` on `HEAD` vs `$BASE` `pnpm-lock.yaml` in `mktemp -d`, plus local `npx -y pnpm@10 install --ignore-workspace --lockfile-only` regeneration check | **Failed (Finding 1, MEDIUM):** `HEAD`'s `pnpm-lock.yaml` stripped all 54 `libc:` constraints, causing `node:24-slim` `--prod` to install 8 dead musl packages (**121 MB** of 868 MB `node_modules`) vs **0** on `$BASE` |
| Tautology audit (Phase 4.5) | Skipped | Branch adds no tests |

**Overall:** The Nitro upgrade (`3.0.260610-beta` → `3.0.26122300`, resolving `env-runner@0.3.15`) delivers the upstream idle keep-alive fix (`keepAliveTimeout: 0` behind the runner proxy, proved across a 6.5s idle pause), safely drops the `riverbed-dev-favicons` dev workaround (proved in Nitro's `vite.dev.mjs` and live Playwright `gate-favicons`), preserves both halves of the `tslib` workaround, and holds up across all Nitro release-note behaviour changes on both the dev and built production servers. One **MEDIUM** deploy defect blocks opening the PR: `pnpm-lock.yaml` was regenerated with `pnpm 10.13.1`, stripping all 54 `libc:` platform constraints and causing Linux glibc Docker and CI installs to ship **121 MB** of dead musl native binaries. Regenerate `pnpm-lock.yaml` with current `pnpm@10`, then re-run `pnpm build` and `node scripts/gate-production-boot.mjs` (plain and `--s3`) and `gate-poll` on a clean dev server before opening the PR.

## Confirmed Issues

### 1. `pnpm-lock.yaml` stripped all 54 `libc` platform constraints, shipping 121 MB of dead musl binaries into Linux Docker builds and CI — MEDIUM

**Status:** fixed in `761eb74`. The lockfile was made again from main's with pnpm 10.34.10, and holds all 54 `libc` lines.

- **Location:** `pnpm-lock.yaml` (54 `packages:` entries across `@img/sharp*`, `@parcel/watcher*`, `@remotion/compositor*`, `@rolldown/binding*`, `@rspack/binding*`, and `lightningcss*`)
- **Attribution:** introduced in `9efec6a71dd43eb1375b6549c26156c8c7e84da9` (`riverbed#83 Update Nitro to 3.0.26122300`). Verified with `git show 1376eceed821959d05b633fb9adf7178d0ca0f32:pnpm-lock.yaml | grep -c '^    libc:'` → `54`, versus `grep -c '^    libc:' pnpm-lock.yaml` at HEAD → `0`.
- **Real-world trigger:** deterministic on every production Docker image build (`Dockerfile:52` `deps` and `Dockerfile:78` `prod-deps`, which run `npm install -g pnpm@10` then `pnpm install --ignore-workspace --frozen-lockfile [--prod]` on `node:24.24.0-bookworm-slim`, glibc Linux) and every GitHub Actions CI cache build (`.github/actions/setup/action.yml:11,27`, `pnpm/action-setup` `version: 10` on `ubuntu-latest`, glibc Linux). Rated MEDIUM rather than LOW because it directly affects the production deploy image and CI cache on every build.

**Evidence**

`git diff 1376ece -- pnpm-lock.yaml` (excerpt; same deletion repeats 54 times across all Linux glibc/musl native packages):
```yaml
   '@img/sharp-linuxmusl-x64@0.35.5':
     resolution: {integrity: sha512-4KOphqB035HrVdqLZfCgMzzERrQkkzOwRhl4OAkRO1YCldbaFjySXMaK534Mo0V+LndnlJk+sbUyLeU0ULyD1A==}
     engines: {node: '>=20.9.0'}
     cpu: [x64]
     os: [linux]
-    libc: [musl]
```

**Failure mode**

Local `pnpm` on the workstation is `10.13.1`, which drops `libc` fields when rewriting `pnpm-lock.yaml`. When current `pnpm@10` (`10.34.10` in Docker `node:24-slim` and CI) runs `pnpm install --ignore-workspace --frozen-lockfile --prod`, optional Linux musl packages no longer declare `libc: [musl]`, so pnpm matches them on `os: [linux]` + `cpu` and installs them into the glibc container.

Executed proof in `docker run --rm node:24-slim` with `pnpm@10.34.10` (`pnpm install --ignore-workspace --frozen-lockfile --prod`):
- At `$BASE` (`1376ece`): **0** musl packages installed.
- At `HEAD` (`9efec6a`): **8** dead musl packages installed into `prod-deps` (**121 MB** out of 868 MB `node_modules`, copied verbatim into the production `runner` image by `Dockerfile:86`):
  - `@img+sharp-libvips-linuxmusl-arm64@1.3.4` (18M)
  - `@img+sharp-linuxmusl-arm64@0.35.5` (348K)
  - `@parcel+watcher-linux-arm64-musl@2.5.6` (480K)
  - `@rolldown+binding-linux-arm64-musl@1.1.5` (17M)
  - `@rolldown+binding-linux-arm64-musl@1.2.0` (17M)
  - `@rspack+binding-linux-arm64-musl@1.7.11` (52M)
  - `lightningcss-linux-arm64-musl@1.32.0` (8.5M)
  - `lightningcss-linux-arm64-musl@1.33.0` (8.5M)
- On CI (`deps` without `--prod`), `@remotion/compositor-linux-*-musl@4.0.490` is also installed into the cached `node_modules`.
- `require('sharp')` on glibc still resolves the glibc binary via `detect-libc` (verified in `node:24-slim`), so the server does not crash at boot; the defect is pure production-image and CI-cache bloat plus unnecessary native artifact exposure.

**Recommended fix**

Restore `pnpm-lock.yaml` from the merge-base and regenerate it with current `pnpm@10` (`>= 10.14`, tested on `10.34.10`), keeping `package.json` unchanged:

```sh
git show 1376eceed821959d05b633fb9adf7178d0ca0f32:pnpm-lock.yaml > pnpm-lock.yaml
npx -y pnpm@10 install --ignore-workspace
```

Verified locally in `mktemp -d`: `npx -y pnpm@10 install --ignore-workspace --lockfile-only` (pnpm `10.34.10`) resolves `nitro@3.0.26122300` and `env-runner@0.3.15` while preserving all 54 `^    libc:` lines (`pnpm-lock.yaml` diff shrinks from +50/−392 to +50/−338).

**Remediation brief**
- **Design intent:** `pnpm-lock.yaml` is the locked dependency graph consumed verbatim with `--frozen-lockfile` by both `.github/actions/setup/action.yml` and `Dockerfile` (`deps` and `prod-deps` stages). Platform metadata (`os`, `cpu`, `libc`) on optional native packages is what prevents glibc Linux images and CI caches from downloading and shipping musl native binaries. If `npx -y pnpm@10` cannot reach the npm registry or resolves to an older pnpm 10 before `libc` support, fail closed instead of re-running local `pnpm 10.13.1`, and confirm `grep -c '^    libc:' pnpm-lock.yaml` reports `54`.
- **Full surface:** `pnpm-lock.yaml` (all 54 `^    libc:` entries across `@img/sharp*`, `@parcel/watcher*`, `@remotion/compositor*`, `@rolldown/binding*`, `@rspack/binding*`, and `lightningcss*`, plus syncing local `node_modules`). Consumers `Dockerfile:52,78` and `.github/actions/setup/action.yml:27` need no edits.
- **Must preserve:** `nitro@3.0.26122300` and `env-runner@0.3.15` in `pnpm-lock.yaml`; only `nitro` changed in `package.json` (no other direct dependency update); `scripts/lib/tslib-workaround.test.mjs` (4/4), full `pnpm exec vitest run`, `pnpm typecheck`, `pnpm lint`, and a fresh `pnpm build` + `node scripts/gate-production-boot.mjs` (plain and `--s3`).
- **Do not touch:** `package.json`, `vite.config.ts` (removal of `riverbed-dev-favicons` and retention of `traceDeps: ['tslib*']` and the `/^tslib$/` alias are both verified — see Reviewed and Dismissed), and `rolldown@1.2.0`'s `@rolldown/pluginutils: 1.1.2` + `optional: true` snapshot adjustment (also emitted by `pnpm 10.34.10` — see Reviewed and Dismissed).
- **Proof:**
  ```sh
  test "$(grep -c '^    libc:' pnpm-lock.yaml)" -eq 54 && grep -q 'env-runner: 0.3.15' pnpm-lock.yaml
  ```
  Red on HEAD (`grep -c '^    libc:' pnpm-lock.yaml` returns `0`), green after regeneration with `pnpm@10` (`54`, with `env-runner: 0.3.15` intact and 0 musl packages installed in `node:24-slim` `--frozen-lockfile --prod`).

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `vite.config.ts` removal of `riverbed-dev-favicons` plugin (added in `891500455536287c1bffba5bf4de72de04092a23`) — verified safe by both source inspection (`node_modules/nitro/dist/_build/vite.dev.mjs:318-355`: opaque catch-all handlers mark `req._nitroAssetCheck = true` and only fall through on `2xx text/html`, so non-HTML image responses and 404s from `/app-favicons` are served) and execution (`curl -H 'Sec-Fetch-Dest: image' http://localhost:3015/app-favicons?f=arstechnica.com-1.ico` returns `200 image/x-icon` with all security headers; Playwright `gate-favicons` passed all icon render assertions `{"icon":true,"glyph":false}`). No stale references to `riverbed-dev-favicons` remain in the repo.
- `vite.config.ts` `tslib` workaround (`traceDeps: ['tslib*']`, `/^tslib$/` alias, and direct `"tslib": "2.8.1"` in `package.json`) — intentionally preserved per issue `#83` constraint; `scripts/lib/tslib-workaround.test.mjs` passes (4/4), `.output/server/node_modules/tslib/modules/index.js` is traced, and the built production server boots cleanly in both plain and `--s3` modes. Historical measurement comment at `vite.config.ts:196` accurately records the `2026-09-14` measurement on `nitro 3.0.260610-beta`.
- `pnpm-lock.yaml` `rolldown@1.2.0` snapshot change (`@rolldown/pluginutils: 1.0.1` → `1.1.2`, `optional: true`) — reproduced identically by `pnpm 10.34.10`; `@rolldown/pluginutils@1.1.2` was already in the lockfile and `rolldown@1.2.0` became optional-only once `nitro@3.0.26122300` dropped its peer/direct dependency on it. No other direct dependency was added or bumped.
- Nitro `v3.0.261211-rc` / `srvx 1.0.9` `400` on paths with raw `\` or dot segments — verified `400` on built production server for `/../etc/passwd` and `/foo\bar`; `/app-favicons?f=..%2Ffoo.ico` carries traversal in the query string and still reaches `faviconServing.ts` (`404 text/plain`); no Riverbed route or gate uses backslash or dot-segment URL paths.
- Nitro `v3.0.261211-rc` (`#5100`) `HEAD` routing changes — verified `HEAD /login` → `200` (0B), `HEAD /robots.txt` → `200` (0B, with ETag), `HEAD /api/health` → `404` (0B, pre-existing Payload endpoint `method: 'get'`; `Dockerfile` `HEALTHCHECK` uses `GET` via `fetch`, and no script or monitor issues `HEAD`).
- Nitro `v3.0.261211-rc` / H3 `2.1.2` `Vary: Cookie` and `readBody()` `415` on `multipart/form-data` — Riverbed does not import `h3` directly; verified on built production server that public pages, `/auth/sign-in/email-otp`, `/reader`, and `/app-favicons` emit no unexpected `Vary: Cookie`, and `POST /api/media` with `multipart/form-data` returns `201`.
- Nitro `v3.0.26122300` static file headers (`#5087`, `#5065` Range requests, ETag v2, brotli precompression) — verified on built production server for `/robots.txt`, `/sw.js`, `/manifest.webmanifest`, and `/video/riverbed-walkthrough-light.mp4` (`Range: bytes=0-99` returns `206 Partial Content` with `content-range: bytes 0-99/1075034`).
- Nitro `v3.0.261221-rc` (`#5300` / `292512c2`) dev server access control — verified dev server returns `403 x-dev-access: blocked` when `X-Forwarded-For` is sent, while direct loopback (`localhost`) works normally and the built production server returns `200` with `X-Forwarded-For`. No gate or script sends `X-Forwarded-For` to the dev server (`src/lib/authCodeLimit.test.ts` is a unit test).
- Built production server staying alive after `SIGTERM` (until `SIGKILL`) — confirmed pre-existing by comparing `srvx@0.11.22` (`src/_plugins.ts`) against `srvx@1.0.11` (`_plugins.mjs`): both close the HTTP server without calling `process.exit(0)`, so Mongoose's open pool socket keeps the process alive (already handled by `scripts/gate-production-boot.mjs`'s `SIGKILL` fallback).
- `nitro@3.0.26122300` `engines.node` bump (`>=22.22.0`) — satisfied by `package.json` (`^24.22.3 || >=26.13.1`), `Dockerfile` (`node:24.24.0-bookworm-slim`), and CI (`node-version: 24`).

## Minor / nits

None.

## Test quality

Branch adds no tests (3 files changed: `package.json`, `pnpm-lock.yaml`, `vite.config.ts`). Phase 4.5 tautology audit skipped.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (167 files / 2,415 tests), and all three CI source gates (`gate-emdash-oracle`, `gate-module-boundary`, `gate-video-shared-fixture`) pass.
- **Commit hygiene:** Regenerate `pnpm-lock.yaml` with current `pnpm@10` (Finding 1), then rebuild (`pnpm build`) and run `node scripts/gate-production-boot.mjs` (both plain and `--s3`) and repeated `pnpm gate gate-poll` runs against freshly started dev servers with matching `CRON_SECRET`. Clean working tree otherwise.
- **Likely reviewer asks:** Note in the PR body that `riverbed-dev-favicons` was dropped with Playwright `gate-favicons` proof, summarise the Nitro `3.0.260610-beta` → `3.0.26122300` release-note checks, and confirm the `pnpm build` / `gate-production-boot` / `gate-poll` runs.

## Verdict

**Not ready to open a PR yet.** One **MEDIUM** gate must be fixed first:

- **Fix before PR (1 MEDIUM):** Finding 1 (`pnpm-lock.yaml` missing all 54 `libc:` platform constraints, adding 121 MB of dead musl binaries to Linux Docker builds and CI).
- **Follow-up tickets:** None (0 CRITICAL, 0 HIGH, 0 LOW).
