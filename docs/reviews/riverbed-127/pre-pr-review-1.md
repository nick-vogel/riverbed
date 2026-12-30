# Pre-PR review: riverbed#127 The silent home page video downloads a third of its size as silence

**Branch:** `riverbed-127-video-audio` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, `Merge pull request #97 from nick-vogel/riverbed-96-staging-build`)
**Reviewed at:** HEAD `abb003e64f437d7de40cd4ce16b215be28d07346` (`riverbed#127 Render the home page video with its silent audio at 8 kbps`), clean working tree (0 uncommitted files, 0 untracked files), 7 files total, +80 / -9 (including 2 renamed/re-rendered `.mp4` binaries)
**Reviewed against:** issue `nick-vogel/riverbed#127` ("The silent home page video downloads a third of its size as silence"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/review-findings.md`, and the global review rules (`comments-must-be-load-bearing`, `tests-can-go-red`, `tests-state-a-rule`, `whole-surface-of-a-change`, `leave-the-code-better`, `nearest-in-repo-precedent`, `test-every-fallback-path`, `measured-claims`). No prior `pre-pr-review-*.md` docs exist for `#127` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Media streams, frame counts, file sizes, and box layout | Extracted `$BASE` MP4s via `git show fbb8c4c:...` into `mktemp -d`; ran `ffprobe -count_frames -show_format -show_streams` and parsed MP4 boxes in Node on `$BASE` vs `HEAD` for both themes | Pass (light: `1,075,034` B to `726,789` B, `-348,245` B / `-32.4%`; dark: `996,164` B to `647,919` B, `-348,245` B / `-35.0%`; both have `270` h264 video frames, `1` AAC LC stereo 48 kHz audio track of `424` frames at `10,875` bps / `12,296` B sample data vs `358,845` B at `$BASE`, and top-level boxes `ftyp`, `moov`, `free`, `mdat` with `moov` before `mdat`) |
| Decoded frame bit-identity vs `$BASE` | `ffmpeg -i <file> -map 0:v:0 -f framemd5 - \| shasum -a 256` on `$BASE` vs `HEAD` in both themes | Pass (light SHA-256 `4327d407c99518c8efcac8df6fb196f1cc9631b37fa5e86d62a3e7e11f2f1a3d` identical; dark SHA-256 `0e938bace5408e91b0499d1871f3ecc9ff8c9abc9c12fe152c8276ef87e29cc0` identical; video stream byte sizes `704,518` B and `625,520` B unchanged) |
| Audio track silence check | `ffmpeg -i <file> -map 0:a:0 -af volumedetect -f null -` on both new MP4s | Pass (both report `mean_volume: -91.0 dB` and `max_volume: -91.0 dB`) |
| WebKit 1.6 Mbps startup latency (with stripped-audio negative control) | Throttled local Range-capable HTTP server (`200,000` B/s, 4 KB chunks) in `mktemp -d`, Playwright WebKit headless, n=3 per file measuring `playing` after `v.src` assignment | Pass (`old-light`: `[704, 632, 635]` ms, median `635` ms vs `new-light`: `[631, 633, 625]` ms, median `631` ms; `old-dark`: `[631, 626, 630]` ms, median `630` ms vs `new-dark`: `[629, 632, 631]` ms, median `631` ms; stripped-audio `noaudio-light` negative control: `[3864, 3855, 3835]` ms, median `3,855` ms, reproducing the WebKit stall) |
| Browser playback and loop wrap (WebKit and Chromium) | Local HTTP server + Playwright WebKit and Chromium, seeking to `duration - 0.35s` and verifying wrap to `< 1.0s` with zero `error` events | Pass (both `riverbed-walkthrough-2-light.mp4` and `riverbed-walkthrough-2-dark.mp4` loop cleanly in WebKit and Chromium) |
| Remotion renderer option verification | Inspected `node_modules/@remotion/renderer/dist/` (`render-media.d.ts`, `render-has-audio.js`, `options/enforce-audio.js`, `options/audio-bitrate.js`, `stitch-frames-to-video.js`, `mux-video-and-audio.js`) | Pass (`enforceAudioTrack: true` explicitly overrides `DEFAULT_ENFORCE_AUDIO_TRACK = false` to guarantee a silent audio track; `audioBitrate: '8k'` is a valid `Bitrate` option; h264 muxing passes `-movflags faststart`) |
| Whole-surface reference search | `git grep` for `riverbed-walkthrough`, `/video/`, `public/video`, `.mp4`, and `walkthrough` outside `docs/`, plus inspection of `public/video/`, `public/sw.js`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.js`, and `.github/workflows/ci.yml` | Pass (all 4 non-doc code sites updated to `riverbed-walkthrough-2-{light,dark}.mp4`; old MP4s removed; posters intentionally kept at `riverbed-walkthrough-{light,dark}-poster.jpg`) |
| Typecheck, typed lint, and targeted unit tests | `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run video/walkthroughFiles.test.ts src/components/MarketingBlocks.test.tsx` | Pass (typecheck 0 errors, lint 0 errors, 2 test files / 12 tests passed) |
| Em-dash & ASCII hygiene | `node scripts/gate-emdash-oracle.mjs` + filtered diff scan on non-binary added lines | Pass (10/10 oracle legs passed; zero em-dashes in added lines) |
| Phase 4.5 Tautology audit (base oracle) | Extracted `$BASE` MP4s into `mktemp -d` and ran `video/walkthroughFiles.test.ts` against them via `vitest run` (without `git worktree add`); checked `MarketingBlocks.test.tsx` diff against `$BASE` | Pass with notes (2 of 6 tests in `walkthroughFiles.test.ts` fail red at `$BASE` with `expected 358845 to be less than 25000`; 4 pass green at `$BASE` as real non-regression guards for explicit `#127` invariants; `MarketingBlocks.test.tsx` modified assertion fails red at `$BASE`; 0 tautology shapes, 0 removal tests) |
| Live GitHub Actions CI on HEAD `abb003e` | `gh run view 52840989068 --repo nick-vogel/riverbed` and log check for `walkthroughFiles.test.ts` / `MarketingBlocks.test.tsx` | Pass (all 10 jobs green: `typecheck`, `lint`, `unit (1)`, `unit (2)`, `build`, `app`, `request (1..3)`, `checks`; `unit (2)` ran both `MarketingBlocks.test.tsx` and `video/walkthroughFiles.test.ts`) |
| Live `scripts/gate-video-embed.mjs` against lane dev server | Not run locally | Requires starting the lane dev server and Mongo (`requireLane({ server: true })`); do not start local infrastructure per Phase 3. File size and 270-frame `ffprobe` checks were verified directly; Playwright playback and looping verified against a local HTTP server |
| Staging Safari and Chrome looping check | Not run | Post-merge / staging deployment constraint in issue `#127` ("On staging: the video loops in Safari and in Chrome, in both themes") |

**Overall:** Every acceptance criterion in `nick-vogel/riverbed#127` holds and was verified by execution. Both walkthrough videos were re-rendered with `enforceAudioTrack: true` and `audioBitrate: '8k'` under new filenames (`riverbed-walkthrough-2-light.mp4` and `riverbed-walkthrough-2-dark.mp4`), cutting `348,245` bytes from each file while keeping bit-identical decoded video frames, `270` frames, `moov` before `mdat`, silent AAC audio, and WebKit 1.6 Mbps startup parity (`631 ms` vs `630-635 ms` at `$BASE`). Every non-doc reference (`scripts/render-video.mjs`, `src/components/MarketingBlocks.tsx`, `src/components/MarketingBlocks.test.tsx`, `scripts/gate-video-embed.mjs`) was updated, and `video/walkthroughFiles.test.ts` guards the committed binaries in CI. Zero Confirmed defects; ready to open a PR as-is.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Four tests in `video/walkthroughFiles.test.ts:50-63` (`is one file` and `has its index before its media, so it plays before it is complete`, for light and dark) passing green against `$BASE`'s MP4s - not a tautology and not a removal test. Both read real committed files on disk and fail immediately if a future render leaves an old `-light.mp4`/`-dark.mp4` behind (`files.length !== 1`) or writes an MP4 without faststart (`moov` after `mdat`). They guard explicit `#127` invariants that previously had no CI check (`gate-video-embed.mjs` runs only locally in `SITE_GATES` and checks neither).
- `order.indexOf('moov') < order.indexOf('mdat')` returning `-1 < index` when `moov` is missing (`video/walkthroughFiles.test.ts:62`) - unreachable because `read()` (`video/walkthroughFiles.test.ts:38`) already calls `inside(buf, 'moov')`, which throws if `moov` is absent; if `mdat` is absent, `indexOf('mdat')` is `-1` and the assertion fails cleanly.
- Keeping poster filenames unchanged (`riverbed-walkthrough-{light,dark}-poster.jpg`) while renaming only the MP4s (`scripts/render-video.mjs:22-23`, `src/components/MarketingBlocks.tsx:67-75`) - intentional and matches `#127`. Decoded video frames are bit-identical to `$BASE`, so poster frame 8 did not change, and 38 KB JPEGs are not subject to Range-cached MP4 byte-splicing errors.
- Adding `enforceAudioTrack: true` alongside `audioBitrate: '8k'` (`scripts/render-video.mjs:60-61`) - load-bearing rather than extra scope. In `@remotion/renderer@4.0.490`, `DEFAULT_ENFORCE_AUDIO_TRACK` is `false`, so setting it explicitly prevents a future Remotion change from dropping the silent audio track and reintroducing the 3.9 s WebKit startup stall.
- Added comments in `scripts/render-video.mjs:19-21,58-59` and `video/walkthroughFiles.test.ts:1-2,16,27,52-53` - all pass `comments-must-be-load-bearing`: each explains an external browser/CI/MP4-box constraint that a future reader could not infer from the code alone, with no changelog narration or code restatement.

## Minor / nits

- `video/walkthroughFiles.test.ts:57` asserts `expect(audioBytes).toBeLessThan(25_000)` without a `> 0` lower bound (actual value is `12,296` B), and `boxes()` (`video/walkthroughFiles.test.ts:12-21`) does not throw if a box's declared size runs past `buf.length`. Neither affects valid Remotion outputs; no action needed.

## Test quality

Tests added: 6 (3 per theme in `video/walkthroughFiles.test.ts`, plus 1 updated filename expectation in `src/components/MarketingBlocks.test.tsx`) · red against `$BASE`: 2 new (`carries a silent audio track that costs next to nothing`, light and dark, failing with `expected 358845 to be less than 25000`) plus 1 modified (`src/components/MarketingBlocks.test.tsx:117`) · green against `$BASE`: 4 (`is one file` and `has its index before its media, so it plays before it is complete`, light and dark; kept as real non-regression guards for explicit `#127` invariants that previously had no CI check) · tautology shapes found: 0 · removal tests found: 0.

Note: running the base oracle for `video/walkthroughFiles.test.ts` used `git show "$BASE":public/video/...` into a temporary directory rather than `git worktree add`, per the non-Claude review procedure.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, targeted `vitest`, `node scripts/gate-emdash-oracle.mjs`, and full GitHub Actions CI run `52840989068` on HEAD `abb003e` all pass.
- **Commit hygiene:** Working tree was clean at review start; commit this review doc (`docs/reviews/riverbed-127/pre-pr-review-1.md`) with `riverbed#127 pre-PR review 1` if keeping review docs on the branch.
- **Likely reviewer asks:** After deploying to staging, verify the `#127` staging constraint: the home page hero video loops cleanly in Safari and Chrome in both light and dark themes (and optionally run `pnpm gate gate-video-embed` against a running local lane server if not already run before merge).

## Verdict

**Ready to open a PR as-is.** Zero Confirmed defects (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW) and all code/media acceptance criteria in `nick-vogel/riverbed#127` verified by execution.
