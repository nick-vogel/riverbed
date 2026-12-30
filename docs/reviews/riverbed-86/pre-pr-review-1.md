# Pre-PR review: riverbed#86 Remove tests that prove nothing, and make CI faster

**Branch:** `riverbed-86-test-purge` vs `origin/main` (merge-base `df3f59f04b8550542bd262911202eeb2cac82267`, `Merge pull request #85 from nick-vogel/riverbed-83-nitro-update`)
**Reviewed at:** HEAD `c37a2818e500a6fce96ed1c354af288d1124254b` (`riverbed#86 Put back 7 checks that nothing else covered, and share one loopback port helper`), clean working tree (0 uncommitted files, 0 untracked files), 48 files total, +543 / −594
**Reviewed against:** issue `nick-vogel/riverbed#86` ("Remove tests that prove nothing, and make CI faster"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/specs/riverbed-background-poll-refresh.md` (AC 13), `docs/reviews/riverbed-86/removed-tests.md`, and global review rules (`measured-claims`, `tests-can-go-red`, `tests-state-a-rule`, `comments-must-be-load-bearing`, `whole-surface-of-a-change`, `test-every-fallback-path`, `leave-the-code-better`, `nearest-in-repo-precedent`). No prior `pre-pr-review-*.md` docs exist for `#86` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass (exit 0) |
| Typed lint & `void` / `eslint-disable` policy | `pnpm lint` + filtered diff scan (`grep -E '^\+'` for `\bvoid\b\|eslint-disable`) | Pass (exit 0; 0 `void` or `eslint-disable` lines added) |
| Unit tests (full suite) | `pnpm test` (`node scripts/with-env.mjs test`) | Pass (167 files, 2,350 tests, exit 0) |
| Vitest shard completeness | `pnpm exec vitest list --shard=1/2` + `--shard=2/2` vs unsharded `vitest list` | Pass (`1034 + 1316 = 2350`, exact partition of all 2,350 tests) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | Pass (all 3 exit 0; `gate-video-shared-fixture.mjs` source checks passed and only the `.output` build-dir check failed because `pnpm build` was not run in this worktree) |
| `src/` behaviour-unchanged constraint | `git diff --name-only df3f59f -- src/ \| grep -v '\.test\.'` | Pass (0 non-test files under `src/` touched) |
| Concurrent unit-suite safety (no fixed ports) | `git grep -n '\.listen(' src/**/*.test.* scripts/**/*.test.* video/**/*.test.*`, 10× loop of `scripts/lib/feed-fixture.test.mjs`, and concurrent dual `vitest run` of `src/lib/feedFetcherRebind.test.ts` + `scripts/lib/feed-fixture.test.mjs` | Pass (all unit-test listeners use ephemeral port `0`; 10/10 stress pass; concurrent runs exited `0 0`) |
| Differential check on `scripts/measure-module-graph.mjs` | Compared four single `--from` runs vs one combined multi-`--from` run in `mktemp -d` with `diff -u` | Pass (byte-identical output across all 4 entry points) |
| CI workflow & live Mongo/Mailpit gates | Inspected `node_modules/payload/dist/index.js` `getPayload` retry behaviour on init error, verified all 9 `d8a839a` runs via `gh api`, and inspected HEAD `c37a281` workflow run `52779100258` | Pass (all 10 jobs green on HEAD including `unit (1)`, `unit (2)`, `app`, `request (1..3)`, `build`, `checks`; `d8a839a` medians and ranges in `removed-tests.md` match GitHub API data to the second). Local dev-server/Mongo gate runs were not started per Phase 3 no-infrastructure rule. |
| Tautology audit (Phase 4.5) | Read all 3 new tests in `scripts/lib/feed-fixture.test.mjs` and every modified test for tautology shapes and removal tests; compared `$BASE` exports of `scripts/lib/feed-fixture.mjs` in `mktemp -d` | Pass (0 tautologies, 0 removal tests; `$BASE` lacks `listenOnLoopback` and `origins`, so all 3 new tests fail on `$BASE`. Full base-checkout test execution via `git worktree add` was not run per non-Claude runner rules.) |

**Overall:** Every acceptance criterion in issue `#86` holds: 68 redundant, library-only, self-testing, or removal tests were deleted and 3 new tests were added for the shared dual-stack loopback helper (2,415 → 2,350), every security and real-bug regression test stayed intact, all 36 modified test files are accounted for in `docs/reviews/riverbed-86/removed-tests.md`, no non-test file under `src/` changed, and CI wall time dropped from 92s to 78s median with every reported metric matching the GitHub Actions API. No Confirmed defects were found across the 48-file diff, and HEAD `c37a281` already passed a full CI run (`52779100258`). The branch is ready to open a PR as-is.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `scripts/gate-kick-refresh.mjs:155` relaxing the AC 13 `< 200ms` latency assertion (`docs/specs/riverbed-background-poll-refresh.md:326`) to `< FEED_DELAY_MS` (`1000ms`) — explicitly requested by issue `#86` ("a time limit that a slow runner misses" after `#46` missed 200ms by 37ms), proves the fetch is off the request path because `serveFeedFixtures` delays both 200 and 304 responses by `FEED_DELAY_MS`, and openly documents the divergence from AC 13 in both the gate comment and `docs/reviews/riverbed-86/removed-tests.md:161`.
- `.github/workflows/ci.yml:308-323` firing `/api/health` and `POST /app-feeds/import-opml` in a background subshell while Mongo may still be starting — verified in `node_modules/payload/dist/index.js:739-750` that `getPayload` clears `cached.promise` and deletes the cache entry on init failure so subsequent requests reconnect cleanly; verified green across 9 `d8a839a` runs and HEAD run `52779100258`.
- `.github/workflows/ci.yml:136-148` Vitest sharding (`--shard=1/2` and `--shard=2/2` with `fail-fast: false`) — verified `1034 + 1316 = 2350` equals the full unsharded test count (`2350`), and `checks` aggregates `needs.unit.result` across both matrix legs.
- `src/lib/articleToMarkdown.test.ts` removal of `'holds the cap when the non-content portion alone exceeds it'` (`cap = 20`) — verified `truncateRendered`'s `budget <= 0` branch (`src/lib/articleToMarkdown.ts:255`) is still exercised by `'holds the cap across a sweep of caps and content sizes'` (`cap` values `10` and `50`, both smaller than `marker.length`).
- `src/lib/unreadSummary.test.ts` removal of 4 query-shape tests for `itemAtOrAfter` and `feedScopeWithFloors` — verified `src/lib/unreadSummaryAggregation.test.ts` runs both Mongo aggregation and Payload `feedScopeWithFloors` against fixture documents covering floored feeds, unfloored feeds (`seededFrom` absent → `null`), `undated-null`, and `undated-missing`, while `unreadSummary.test.ts` still pins the per-feed `{ or: [{ publishedAt: { greater_than_equal } }, { publishedAt: { exists: false } }] }` structure directly.
- `src/lib/feedFetcher.test.ts` trimming `['ISO-8859-1', 'windows-1251', 'Shift_JIS']` to `'ISO-8859-1'` — verified `decodeText` (`src/lib/feedFetcher.ts:546`) returns `bytes.toString('utf8')` on `isMostlyUtf8(bytes)` before inspecting `contentType` labels, so all three labels took the exact same branch without ever constructing a `TextDecoder`.
- `src/app/_frontend/demoReading.test.tsx` removing `'Full'` from `'stories are text'` — verified `ArticleCardBody.tsx:100-146` renders `'comfortable'` and `'full'` through the identical JSX branch (differing only in the `<h3>` `line-clamp` class) with the same `<p>{feedTitle}</p>` and no publisher image.
- `src/app/app-save.test.ts` trimming `it.each([true, false])` on conversion failure to `retryable: true` — verified `src/app/app-save.ts:121-130` checks only `job.status === 'ok'` and never reads `job.retryable`.
- `src/app/_frontend/readerFixtureAdapter.test.ts` enabling `vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })` with `vi.setTimerTickMode('nextTimerAsync')` — verified `listRecentlyRead` ordering test (`readerFixtureAdapter.test.ts:421-432`) advances the faked `Date` across each `mark` and `setTimeout(..., 2)`, preserving strict newest-first timestamp ordering.
- `src/lib/itemExtractionCache.test.ts:284-292` removing `convertArticleHtml(out)` from `'holds at the real production cap'` — verified `convertArticleHtml` (`src/lib/articleToMarkdown.ts:201-208`) has no size-dependent branching, and the 8 cut-placement + 7 hostile-URL tests directly above it assert marker and body survival through `convertArticleHtml` at `CAP = 8000`.
- `scripts/lib/feed-fixture.mjs:49-77` three loopback origins (`127.0.0.1`, `localhost`, `[::1]`) and `src/lib/feedFetcherRebind.test.ts:73` (`req.socket.localAddress === '::1'`) — verified `FIXTURE_HOST_RULES` in `scripts/lib/collection-taxonomy.mjs:593` matches all three loopback spellings, `listen(port, '::1')` binds an explicit IPv6 socket whose `localAddress` is `'::1'`, and `feed-fixture.test.mjs` passed 10/10 stress runs.
- `scripts/lib/gate-setup.test.mjs` removal of `'exits 1 on a throw after checks that held'` — verified `scripts/lib/gate-setup.mjs` registers no `uncaughtException`, `beforeExit`, or `exit` listeners that could alter Node's default exit code 1 on an unhandled throw.
- `scripts/lib/collection-taxonomy.test.mjs` removal of `window` truthiness and `note.length > 40` assertions — verified in `scripts/lib/collection-taxonomy.mjs` that both are prose notes read by no production or cleanup code (prose assertions prohibited by `tests-can-go-red`).
- `scripts/lib/dev-launch.test.mjs`, `scripts/lib/with-env.test.mjs`, and `video/Walkthrough.test.ts` removal-test deletions — all three asserted only the continued absence of removed code (`vite.config.ts` `SMTP_PORT` write, direct `sops` scripts, `<full article content as markdown>` placeholder), none guarded a security boundary (all security checks in `with-env.test.mjs` stay intact, and `gate-capture-consumers.mjs:185` still checks the video placeholder), and `docs/lanes/README.md:76` was updated to drop the stale reference to `dev-launch.test.mjs`.
- `docs/reviews/riverbed-86/removed-tests.md` numbers and `measured-claims` compliance — verified all 36 modified test files are accounted for (17 + 35 + 16 = 68 removed, 3 added, 2,415 → 2,350), all 7 remaining fixed-port gates match `git grep '\.listen(' scripts/gate-*.mjs`, `d8a839a` `whole` (`78`, `70..88`), `untilLast` (`69`, `61..74`), and `checks` wait (`7`, `5..14`) match the GitHub Actions API exactly, and all savings/caveats are properly scoped.

## Minor / nits

- `scripts/lib/feed-fixture.mjs:53` — `server.once('error', reject)` stays registered after `server.listen` invokes its callback (same pattern as `$BASE`); detaching it on listen would keep a rare post-bind server error from being absorbed by the settled promise.
- `scripts/lib/lane.test.mjs:469` — `'does not flag prose about the hazard'` remains in the `BASE_URL` block while the symmetric prose tests in the `MAILPIT_URL` block and `src/lib/smtpPort.test.ts` were removed; harmless asymmetry.

## Test quality

- **Tests added:** 3 (all in `scripts/lib/feed-fixture.test.mjs`: multi-hostname serving under `127.0.0.1` / `localhost` / `[::1]`, retry and IPv4 socket release when `::1` returns `EADDRINUSE`, and `EADDRINUSE` propagation when retries are exhausted).
- **Green against `$BASE`:** 0 (all 3 exercise `origins` and `listenOnLoopback`, neither of which exists at `$BASE`; verified via `git show df3f59f:scripts/lib/feed-fixture.mjs` in `mktemp -d`. Full base-checkout vitest execution was not run per non-Claude runner rules that disallow `git worktree add`).
- **Tautology shapes / removal tests found:** 0. Several pre-existing self-referential expectations in `feedSeedLimit.test.ts`, `redditSchedule.test.ts`, `feedActionsSubreddit.test.ts`, `unreadSummary.test.ts`, and `touchAutoDismiss.test.ts` were tightened to literal expected values or single-axis diffs.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm test` (167 files / 2,350 tests), `gate-emdash-oracle`, `gate-module-boundary`, `gate-capture-consumers`, and full CI workflow run `52779100258` on HEAD `c37a281` all pass.
- **Commit hygiene:** Clean working tree before writing this review doc; no scratch files or stray edits. Commit `docs/reviews/riverbed-86/pre-pr-review-1.md` with `riverbed#86 pre-PR review 1` if keeping the review doc on the branch.
- **Likely reviewer asks:** Confirm acceptance of `scripts/gate-kick-refresh.mjs` dropping AC 13's hard 200ms wall-clock ceiling in favour of `< FEED_DELAY_MS` (1000ms) to stop CI runner flakes, and point reviewers to `docs/reviews/riverbed-86/removed-tests.md` for the per-test rationale and before/after CI timing tables.

## Verdict

**Ready to open a PR as-is.** Zero Confirmed defects (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW) and all `#86` acceptance criteria verified.
