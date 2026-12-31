# Pre-PR review: riverbed#109 Compress the site's files once, at build time

**Branch:** `riverbed-109-brotli-assets` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, `Merge pull request #97 from nick-vogel/riverbed-96-staging-build`)
**Reviewed at:** HEAD `9398a62c0f30b8a0b75d1a0b141d4c4cc2230948` (`riverbed#109 Compress the public files once, at build time`), clean working tree (0 uncommitted files, 0 untracked files), 2 files total, +90 / -1 (`vite.config.ts` +10 / -1, `scripts/gate-production-boot.mjs` +80 / -0)
**Reviewed against:** issue `nick-vogel/riverbed#109` ("Compress the site's files once, at build time"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, `Dockerfile`, `.github/workflows/ci.yml`, `node_modules/nitro` (`3.0.26122300`), and the global review rules (`comments-must-be-load-bearing`, `tests-state-a-rule`, `leave-the-code-better`, `tests-can-go-red`, `whole-surface-of-a-change`, `test-every-fallback-path`, `nearest-in-repo-precedent`, `measured-claims`). No prior `pre-pr-review-*.md` docs exist for `#109` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck & typed lint | `pnpm typecheck` (`tsc --noEmit`) and `pnpm lint` (`eslint .`) | Pass (both exit 0) |
| Full unit test suite | `pnpm exec vitest run` (includes `scripts/lib/tslib-workaround.test.mjs`, `lane.test.mjs`, `gate-suites.test.mjs`, `eslint-config.test.mjs`) | Pass (167 files, 2,350 tests passed) |
| Production boot gate (plain & `--s3`) | `node scripts/gate-production-boot.mjs` and `node scripts/gate-production-boot.mjs --s3` against `.output/server/index.mjs` on lane port `3010` | Pass (all 20 plain assertions and 22 `--s3` assertions passed: `/`, `/admin`, `client-uLXcxM0c.js` 300,999 of 1,207,040 B, `Field-NTBVKTM3-ZFMpGnZ1.css` 46,946 of 431,577 B, `Content-Type`, `immutable`, plain fallback, and `Vary: Accept-Encoding` on both) |
| Brotli quality 11 & output inventory | Node script over `.output/public` comparing every `.br` asset against `zlib.brotliCompressSync` (`BROTLI_MODE_TEXT`, quality 11 vs quality 10) and auditing all files >= 1,024 B | Pass (103/103 `.br` files in `.output/public/assets/` byte-identical to quality 11, 0 to quality 10; 1 non-asset `.br` file `.output/public/fonts/OFL.txt.br` decodes identically; 0 `.gz`/`.zst` files; no `.woff2`/`.png`/`.jpg`/`.ico`/`.mp4` compressed) |
| Live built-server HTTP matrix | Ephemeral probe against `.output/server/index.mjs` covering Chrome (`gzip, deflate, br, zstd`), Cloudflare (`br, gzip`), `gzip`, `identity`, omitted `Accept-Encoding`, `br;q=0, gzip;q=1`, `gzip;q=1.0, br;q=0.5`, `HEAD`, `If-None-Match` (both ETags), `Range`, direct `.js.br`, small hashed `<1 KB` JS, `/sw.js`, `/robots.txt`, `/manifest.webmanifest`, `/favicon.svg`, `/fonts/OFL.txt`, and `.mp4` `Range` | Pass (all hashed `/assets/**` keep `public, max-age=31536000, immutable`; `/sw.js`, `/robots.txt`, `/manifest.webmanifest`, `/favicon.svg`, and `/fonts/OFL.txt` keep `Cache-Control` unset; distinct ETags return `304` + `Vary: Accept-Encoding` on match and `200` on cross-variant mismatch; `Range` returns `200` for `br` and `206` for plain/`.mp4`) |
| `rawGet` error handling & `stop()` baseline | Ephemeral Node 26 server destroying socket mid-response (`Content-Length: 1000` truncated after 7 B) against `rawGet`'s pattern, plus `fetch`-only `SIGTERM` timing on `.output/server/index.mjs` | Pass (`rawGet` resolves cleanly with `no response (socket hang up)` without hanging or throwing; 5s `SIGTERM` -> `SIGKILL` matches `fetch`-only baseline, 5,092 ms vs 5,090 ms) |
| Nitro implementation audit | Read `node_modules/nitro/dist/_build/common.mjs:7907-8030`, `runtime/internal/static.mjs`, `runtime/internal/public-assets.mjs`, and `.output/server/index.mjs` | Pass (`DEFAULT_BROTLI_QUALITY = 10`; `{ brotli: { quality: 11 } }` leaves `gzip = false, zstd = false`; 1,024-byte threshold, `.map` exclusion, `/assets/**` immutable route rule, and `hasEncodedVariants` `Vary: Accept-Encoding` all confirmed) |
| Build-output & copy gates | `node scripts/gate-video-shared-fixture.mjs`, `node scripts/gate-emdash-oracle.mjs`, plus filtered diff ASCII scan | Pass (all assertions passed; added diff lines are ASCII clean with zero em-dashes and zero new `void` / `eslint-disable`) |
| Live CI run on HEAD `9398a62` | `gh run view 52808448236 --repo nick-vogel/riverbed` | Pass (all 10 jobs green: `typecheck`, `lint`, `unit (1)`, `unit (2)`, `build`, `app`, `request (1..3)`, `checks`) |
| Base-checkout red run of `gate-production-boot.mjs` | Not run | Base build check needs a full base checkout (`git worktree add` is excluded in non-Claude runs); verified from `static.mjs` + `public-assets.mjs` that 8 of the 16 new assertions (`content-encoding: br`, compressed size + decode, and `Vary: Accept-Encoding` on both variants across `.js` and `.css`) fail when no `.br` variants exist |
| Staging Cloudflare passthrough check | Not run | Post-deploy verification on staging (`staging.riverbedfeed.com`), explicitly deferred to staging by issue `#109` |
| Phase 4.5 Tautology audit | Checked changed file list | Skipped for unit tests (branch adds or modifies no `*.test.*` files); `gate-production-boot.mjs` assertions audited manually above |

**Overall:** Every code-level acceptance criterion in `nick-vogel/riverbed#109` holds. `vite.config.ts` enables Brotli-only precompression at quality 11 (`compressPublicAssets: { brotli: { quality: 11 } }`), Nitro writes 104 quality-11 `.br` files (93 `.js`, 10 `.css`, and `fonts/OFL.txt`) with zero `.gz`/`.zst` or binary files, hashed `/assets/**` keep `public, max-age=31536000, immutable`, unhashed files including `/sw.js` keep their existing headers, and `scripts/gate-production-boot.mjs` verifies the live built server's raw wire bytes, headers, and fallback behaviour. Typecheck, lint, all 2,350 unit tests, `gate-production-boot.mjs` (plain and `--s3`), `gate-video-shared-fixture.mjs`, `gate-emdash-oracle.mjs`, and full CI run `52808448236` on HEAD `9398a62` all pass with zero Confirmed defects. The branch is ready to open a PR as-is.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `rawGet` mid-stream failure handling and keep-alive shutdown (`scripts/gate-production-boot.mjs:405-415`) - tested against a mock server that destroys the socket mid-body (`Content-Length: 1000`, 7 B sent); Node 26 emits `res` `error` (`socket hang up`), resolving cleanly without hanging or throwing so `stop()` always runs. The 5s `SIGTERM` -> `SIGKILL` wait in `stop()` is identical with `fetch` alone (5,092 ms vs 5,090 ms), so `node:http` `get` did not regress shutdown.
- `decoded(body)` returning `Buffer.alloc(0)` on decompression failure (`scripts/gate-production-boot.mjs:417-423,449-452`) - cannot falsely pass even if `plain` were empty, because `br.body.length < plain.length` precedes `decoded(br.body).equals(plain)` and forces `plain.length >= 1`.
- Interaction of `.br` files in `.output/public` with build gates and `Dockerfile` (`scripts/gate-analytics-inlined.mjs:81`, `scripts/gate-video-shared-fixture.mjs`, `Dockerfile:92`) - `gate-analytics-inlined.mjs` filters `/\.(js|mjs)$/` (skipping `.js.br`), `gate-video-shared-fixture.mjs` passed against `.output/`, and `Dockerfile` copies `.output` verbatim.
- `tslib-workaround.test.mjs` regex against multiline `nitro({ ... })` (`vite.config.ts:51-54`, `scripts/lib/tslib-workaround.test.mjs:72`) - `traceDeps: ['tslib*']` precedes `compressPublicAssets: { brotli: { quality: 11 } }`, so `/nitro\(\s*\{[^}]*traceDeps:\s*\[\s*'tslib\*'\s*\]/` still matches and passes in `vitest`.
- Direct requests to `/assets/<file>.js.br` (`node_modules/nitro/dist/runtime/internal/public-assets.mjs:23-32`) - Nitro's `resolveCopy()` serves `.br` directly with `Content-Encoding: br` and no `Vary`, regardless of `Accept-Encoding`; nothing in the application links to `.br` paths, and this is standard Nitro runtime behaviour.
- Added comments in `vite.config.ts:46-50` and `scripts/gate-production-boot.mjs:394-404,425,442,458` - every comment carries non-obvious constraints (quality 11 vs Nitro default 10, Brotli-only for Cloudflare fallback, `node:http` vs `fetch` auto-decompression, non-rejecting `rawGet` to avoid orphaned servers, 1,024-byte threshold, Chrome's `Accept-Encoding`, shared-cache `Vary` check) and matches Nitro `3.0.26122300`.

## Minor / nits

- `scripts/gate-production-boot.mjs:460-463` - the `gzipOnly` assertion checks `gzipOnly.headers['content-encoding'] === undefined && gzipOnly.body.equals(plain)` without printing `gzipOnly.status` in the failure message (unlike `br` at line 446), so a non-200 failure would still fail the check but report `(got no encoding)` instead of the status.
- `scripts/gate-production-boot.mjs:453-456` - checks `/immutable/` on the hashed `.js` and `.css` assets and does not also assert `/sw.js` stays without `immutable`, though both hold on the built server.

## Test quality

Branch adds or modifies no `*.test.*` unit test files (`scripts/gate-production-boot.mjs` is a manual production-boot gate in `MANUAL_GATES` at `scripts/lib/gate-suites.mjs:53`). Its 16 added assertions (8 each for `.js` and `.css`) check real wire bytes and headers from `.output/server/index.mjs`, contain no tautology or removal-test shapes, and 8 of them (`content-encoding: br`, compressed length + Brotli decode, and `Vary: Accept-Encoding` on both variants) go red when `compressPublicAssets` is absent.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (2,350 passed), `node scripts/gate-production-boot.mjs` (plain and `--s3`), `node scripts/gate-video-shared-fixture.mjs`, `node scripts/gate-emdash-oracle.mjs`, and GitHub Actions CI run `52808448236` on HEAD `9398a62` all pass.
- **Commit hygiene:** Working tree is clean aside from this review doc (`docs/reviews/riverbed-109/pre-pr-review-1.md`); commit it with `riverbed#109 pre-PR review 1` if keeping the review doc on the branch.
- **Likely reviewer asks:** After deploying to staging, run the staging check from issue `#109` / PR #112 to confirm Cloudflare passes the quality-11 `.br` asset through untouched (and revert if Cloudflare re-compresses it).

## Verdict

**Ready to open a PR as-is.** Zero Confirmed defects (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW) and all `nick-vogel/riverbed#109` code and runtime acceptance criteria verified.
