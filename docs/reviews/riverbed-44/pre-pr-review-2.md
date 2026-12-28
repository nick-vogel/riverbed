# Pre-PR review: riverbed#44 Fix gate waits that don't hold and small test leftovers (adversarial)

**Branch:** `riverbed-44-gate-waits` vs `origin/main` (merge-base `38903d7a5d00eec1fbfa89a1355bc140e0ccbecf`, `Merge pull request #41 from nick-vogel/riverbed-40-unrun-gates`)
**Reviewed at:** HEAD `719ebd1268c909f44bdcb187acac335b36f823b2` (`riverbed#44 pre-PR review 1`), no uncommitted changes, 56 files total, +659 / -173
**Reviewed against:** `nick-vogel/riverbed#44`, the low findings its fourth item points to (`docs/reviews/riverbed-28`, `-30`, `-34`, `-35`), `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (effort level not visible to the session), adversarial pass

## What was verified and how

Live gates ran one at a time against this lane's own dev server, Mailpit and database, with analytics sent to a discard address. "Page-level break" means a Playwright preload that changed what the browser saw. No app file was edited.

| Check | Method | Result |
| --- | --- | --- |
| Setup: unit suite | `pnpm exec vitest run` on the branch head | 130 files, 1769 tests passed |
| Setup: types and lint | `tsc --noEmit`, `eslint .` | no findings |
| Setup: every wait passes its options in the right position | syntax-tree scan of `scripts/`, `src/` and `video/` on base and head | 40 `waitForFunction` calls on each side. Misplaced: 12 on base, 0 on head. Promise-returning predicates: 1 on base, 0 on head |
| Setup: leftover names | one-off `no-unused-vars` over `scripts/**/*.mjs` | no findings |
| Setup: static gates | `gate-emdash-oracle`, `gate-module-boundary`, `gate-capture-consumers` | passed |
| Setup: changed gates on the unbroken app, one run each | `waitlist-anchor` (3 runs), `demo-optimistic`, `video-embed` (2 runs), `mobile`, `demo-reading`, `demo-chrome`, `pwa-shell`, `outbox-render`, `blog` (2 runs), `reddit-refresh-notice`, `swipe-feedback`, `sheet-swipe`, `refresh-read`, `waitlist`, `features`, `templates`, `keyboard`, `post-limit`, `dot` | all passed |
| Setup: `gate-read-answers`, which the PR calls flaky | 6 runs | 6 of 6 passed |
| Setup: `gate-analytics` | 2 runs | the first lacked `VITE_OPENPANEL_API_URL` in the gate's own environment and failed its 2 configuration checks, a mistake in this review's command. The second passed |
| Setup: `gate-favicons` | 1 run | fails only on "the favicon URL is unchanged across the replacement", as the PR says |
| Attack 1: the source scans still depend on the checkout path | the three scan test files and `run-child` in a copy whose folder holds a space, an accent and `.test.ts`, with a folder named `looks.like.ts` inside `src/lib` | held: 53 tests passed |
| Attack 2: a restored or rewritten unit rule cannot go red | six patches from `docs/reviews/riverbed-28/repro` and three source edits, one at a time in a scratch copy | held: all nine fail in the right test |
| Attack 3: the converter reaches the video bundle unseen | seven versions of `video/` in a scratch copy, one of them clean | held: clean exits 0, five planted imports exit 1. The seventh is cleared below |
| Attack 4: late assets or late data move the form after the landing wait resolves | `gate-waitlist-anchor` with images, fonts and media held 3 s, then with fetches held 3 s, and the box measured again 5.5 s later | held: 96px and 80px, unchanged in all six landings |
| Attack 5: the form leaves view after hydration | page-level break: scroll to the top 250 ms and 900 ms after hydration | held: all three landings fail by name in both runs |
| Attack 6: `gate-demo-optimistic` accepts a late in-flight count | page-level break: the count arrives 5 s late | held: gives up at 3.0 s and fails |
| Attack 7: `gate-demo-reading` accepts a late in-flight count | the same break | held: gives up at 3.0 s and fails |
| Attack 8: `gate-video-embed` accepts a late video | page-level break: the video source is set 12 s late | held: gives up at 8.0 s and 4.0 s and fails |
| Attack 9: `gate-mobile` accepts a late River switch | page-level break: the pressed state arrives 9 s late | held: gives up at 5.0 s and fails |
| Attack 10: the service worker wait is too short or never ends | page-level break: registration 5 s late, then 40 s late | held: passes at 5 s, fails at 40 s |
| Attack 11: the outbox counter misses a read per entry in a collection nobody listed | the gate's own poll followed by one aggregate per entry on `waitlists` | held: 17 against 61 reads, the constant fan-out check fails |
| Attack 12: taking StrictMode out hides a real double event | page-level break: the served demo module calls `track('demo_start')` twice | held: "exactly one demo_start (got 2)" fails |

**Overall:** Twelve attacks ran and none produced a wrong result. Every repaired wait gives up at the time it names, and every repaired check that was attacked goes red on its break and green on the unbroken app. `gate-favicons` stays red for the reason the issue comment gives.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: the source scans pass from a folder with a space, an accent and `.test.ts` in its name, and skip a folder named like a source file. A folder with `%20` and `#` in its name stops vitest itself from finding `vitest.setup.ts`, before any test of this branch runs.
- held: the denied claim count, the missing user agent, the empty notice, the plain Reddit slot, the recovered Reddit feed and the unforwarded interrupt each fail on their patch. Dropping `createdByJob` fails both provenance tests. An export query widened with `or` fails, and one using `like` throws `unmodelled query operator`.
- held: `gate-capture-consumers.mjs` exits 1 for a converter import in `video/index.ts`, in a nested scene through one `src/` module, behind a folder import, behind a `.js` specifier and through a direct `@/` import. The folder and `.js` cases stop on a file read error, not on a named check.
- held: the waitlist form stays where the gate measured it when images, fonts, media or fetches arrive 3 seconds late.
- held: `gate-waitlist-anchor.mjs` fails all three landings when the page scrolls away 250 ms or 900 ms after hydration. A scroll that comes after the half second of stillness is outside what the wait can see. Nothing found in the app does that.
- held: `gate-demo-optimistic.mjs` gives up at 3 seconds on a count that arrives at 5.
- held: `gate-demo-reading.mjs` also gives up at 3 seconds on a count that arrives at 5, and "the sheet save is observably in flight" fails. The PR reports that its own 5 second delay did not make this gate fail.
- held: `gate-video-embed.mjs` gives up at 8 and 4 seconds on a video source set 12 seconds late.
- held: `gate-mobile.mjs` gives up at 5 seconds on a River switch that arrives at 9.
- held: `gate-pwa-shell.mjs` passes when the worker registers 5 seconds late and fails when it registers 40 seconds late.
- held: `gate-outbox-render.mjs` counts 11 reads at 6 entries and at 50 on the unbroken app, and 17 against 61 with one extra read per entry in an unlisted collection.
- held: `gate-analytics.mjs` counts one `demo_start` on the unbroken app and two when the call is doubled.
- cleared: `scripts/render-video.mjs:38`, an `@/` import from the video that reaches the converter one module down passes `gate-capture-consumers.mjs`. No file in `video/` uses `@/`, and the bundle call sets no alias for it, so such an import has no way to resolve. The bundle itself was not run.
- cleared: `src/app/_frontend/useNewItemsProbe.ts:237`, the reader page left open during `gate-outbox-render.mjs` could add reads to the count. Its probe runs on a 2 minute cadence, and the gate took 14 seconds.
- cleared: `src/functions/post.functions.ts:199`, posts are sorted by date with no filter on it, and the newest seeded post is dated 2026-08-01, so a fixture dated today stays on the first page of `/blog`.
- cleared: `scripts/lib/lane.mjs:417`, `:559` and `:614`, nothing outside the module uses the three names it no longer exports.
- cleared: `scripts/lib/feed-add.mjs:55`, no script reads the removed `durationMs`. The only file that names it is an old repro that checks it has no reader.
- cleared: `scripts/gen-brand-assets.mjs:19`, all eight callers pass `frac`, so the removed default was never used.
- not run: the landing wait running out while the form is in view, and a toast closing between two reads in `gate-read-answers.mjs`. Both are already recorded, with repros, as findings 1 and 2 of `pre-pr-review-1.md`. That document was opened for its format late in this pass, so its findings were seen and are not repeated here.
- not run: `gate-retirement.mjs`, because only a comment in it changed.

## Verdict

No proven break. Nothing in this pass blocks the PR.
