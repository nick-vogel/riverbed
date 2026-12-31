# Pre-PR review: riverbed#99 Pages with no reader load the reader's main code

**Branch:** `riverbed-99-demo-chunk` vs `origin/main` (merge-base `ddb148d8616511a3262b5f3f43dc59d02676f056`, `Merge pull request #88 from nick-vogel/riverbed-86-test-purge`)
**Reviewed at:** HEAD `bfca76cd9fe1b2066d2f3fd57f9be42f96df6479` (`riverbed#99 Leave readerRetirement.ts to #87, which deletes it`), clean working tree (0 uncommitted files, 0 untracked files), 23 files total, +1,798 / −1,720
**Reviewed against:** issue `nick-vogel/riverbed#99` ("Pages with no reader load the reader's main code"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and global review rules (`tests-can-go-red`, `tests-state-a-rule`, `comments-must-be-load-bearing`, `whole-surface-of-a-change`, `test-every-fallback-path`, `leave-the-code-better`, `nearest-in-repo-precedent`, `card-is-one-link`). No prior `pre-pr-review-*.md` docs exist for `#99` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0) |
| Typed lint & `void` / `eslint-disable` policy | `pnpm lint` (`eslint .`) + filtered diff scan (`grep -E '^\+'` for `\bvoid\b\|eslint-disable`) | Pass (exit 0; 0 `void` or `eslint-disable` lines added) |
| Unit tests (full suite) | `pnpm exec vitest run --reporter=dot` | Pass (167 files, 2,350 tests, exit 0; includes `demo.test.tsx`, `demoReading.test.tsx`, `demoTheme.test.tsx`, `gate-suites.test.mjs`, `gate-capture-consumers.test.mjs`) |
| Production bundle chunk gate | `node scripts/gate-reader-chunk.mjs` (from repo root and from `/tmp`) | Pass (exit 0; both `/_frontend/reader` and `/_frontend/demo` load 17 of 17 marked reader modules; all 8 non-reader pages load 0 disallowed reader modules) |
| Production manifest & chunk inspection | Parsed `.output/server/_tanstack-start-manifest_v-CtNKnCIR.mjs`, inspected all `.output/public/assets/*.js`, verified lazy `import('./demo-CH_HRbK7.js')` in entry chunk `index-zSNMaxXv.js`, and checked static imports across preloaded chunks | Pass (`mutationKeys-DrU0NkwS.js` 223.6 KB, `demo-CH_HRbK7.js` 23.4 KB, and `reader-lE1JWpif.js` 78.6 KB stay off `__root__`, `/_frontend`, `/`, `/blog`, `/login`, `/account`, `/features`, `/$slug`, `/blog/$slug`; `/feeds` preloads only `EmptyState-BhQ-s0rp.js` 4.4 KB; 0 static imports outside manifest `preloads`; Brotli-4 JS+CSS totals: `/` 350.2 KB, `/blog` 207.3 KB, `/login` 232.0 KB) |
| `gate-reader-chunk.mjs` mutation controls (in `mktemp -d`) | Tested 4 mutants against copied `.output` and gate script: (1) missing `.output/server`, (2) `"reader-shell"` appended to `/_frontend/` preload chunk, (3) `"reader-shell"` appended to `__root__` entry chunk, (4) renamed testid in `reader-modules.json` | Pass: all 4 failed with exit 1 (`PreconditionFailed` on missing build, 1 failure on `/_frontend/`, 8 failures across all non-reader pages on `__root__` leak, and 2 positive-control failures on `/_frontend/reader` and `/_frontend/demo`) |
| CI source & build gates | `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs`, `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-video-shared-fixture.mjs` | Pass (all 4 exit 0) |
| AC 3 boundary mutation test (banner copy constraint) | In `mktemp -d`, added `import { DEMO_BANNER_COPY } from '../DemoPage'` to `src/app/_frontend/reader/EmptyState.tsx` and ran `gate-module-boundary.mjs` | Pass: failed with exit 1 on AC 3 (3 manifest modules reaching route file `DemoPage.tsx`) and AC 4(a) (3 env-read violations via `op.ts`) |
| Exact `demo.tsx` → `DemoPage.tsx` move verification | `diff -u` of `git show ddb148d:src/app/_frontend/demo.tsx` vs `src/app/_frontend/DemoPage.tsx` | Pass: identical page/component code; only `createFileRoute`/`canonicalLink`/`Route` removed, `export` added to `DemoPage`, and one banner comment updated (`route file` → `page's own file`) |
| Source-reading gates re-pointed from `demo.tsx` | Executed TypeScript AST check matching `gate-analytics.mjs` (`EXPECTED_CALL_SITES` + ASCII sort order), regex check from `gate-demo-banner.mjs`, and AC 8 / AC 3 / `rowRef` checks from `gate-demo-reading.mjs` against `DemoPage.tsx` and `reader.tsx` | Pass: all 4 call sites and 5 events match in sorted order; `DEMO_BANNER_COPY` extracts cleanly; `104` hits only `reader/shared.ts`; two-way `runSave` citations and `rowRef` unobserve cleanup all hold |
| CI workflow run on HEAD `bfca76c` | `gh run list` and `gh run view 52797997582` | Pass: all 10 jobs green (`typecheck`, `lint`, `unit (1)`, `unit (2)`, `build`, `app`, `request (1..3)`, `checks`) |
| Live-server browser demo/analytics gates (`pnpm gate:demo`, `gate-demo-banner`, `gate-demo-reading`, `gate-analytics`) | Checked requirements (`requireLane({ server: true })`, dev server, Mongo, Playwright) | Not run locally: requires live dev server and Mongo infrastructure, which Phase 3 does not start. All static source checks in those gates were executed directly above, and `DemoPage`/`DemoBody` code is unchanged from `$BASE`. |
| Tautology audit (Phase 4.5) | Inspected all 3 modified test files (`demo.test.tsx`, `demoReading.test.tsx`, `demoTheme.test.tsx`) | Branch adds no unit tests (only updates `import { DemoBody } from './DemoPage'` across the 3 existing test files). New gate `scripts/gate-reader-chunk.mjs` was mutation-tested above and proven red across 4 failure modes. |

**Overall:** Every requirement and constraint in issue `#99` holds. `src/app/_frontend/demo.tsx` now contains only the TanStack route definition, `src/app/_frontend/DemoPage.tsx` holds the moved page code with zero behavioural changes, TanStack Start splits `/demo` into a lazy chunk (`demo-CH_HRbK7.js`) so `/`, `/blog`, `/login`, and the other 5 non-reader pages no longer preload the 223.6 KB reader chunk, `scripts/measure-module-graph.mjs` still enforces AC 3 against importing `DemoPage.tsx` from shared `reader/` modules, all four text-reading gates (`gate-demo-banner`, `gate-demo-reading`, `gate-analytics`, `gate-capture-consumers`) are re-pointed at `DemoPage.tsx`, and `scripts/gate-reader-chunk.mjs` runs in CI's `build` job and fails loudly on leaks. No Confirmed defects were found, and CI run `52797997582` on HEAD `bfca76c` is green across all 10 jobs. The branch is ready to open a PR as-is.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `scripts/gate-reader-chunk.mjs:66` omitting an explicit `process.exit(1)` — verified in `scripts/lib/gate-setup.mjs:24-33` that `assert()` calls `countFailure()`, which sets `process.exitCode = 1`; confirmed by execution across all 4 failure mutants (exit code 1).
- `scripts/gate-reader-chunk.mjs` omitting `runFromRepoRoot()` — uses absolute paths derived from `REPO_ROOT` (`scripts/lib/repo-root.mjs`) and spawns no subprocesses; verified clean exit 0 when invoked from `/tmp`.
- `scripts/gate-reader-chunk.mjs` home in `scripts/lib/gate-suites.mjs` — `gatesRunBy` detects `run: node scripts/gate-reader-chunk.mjs` in `.github/workflows/ci.yml:191`, `readerReasons` returns `{ navigates: false, readsSource: false }`, and `gate-suites.test.mjs` passes.
- `scripts/gate-analytics.mjs:102,273-275` exact sorted JSON array comparison after renaming `'src/app/_frontend/demo.tsx'` to `'src/app/_frontend/DemoPage.tsx'` — verified `'D'` (68) still sorts before `'r'` (114), so `EXPECTED_CALL_SITES` remains in strict `.sort()` order and matches the TypeScript AST walk of `src/`.
- `scripts/gate-capture-consumers.mjs:125-126` keeping both `src/app/_frontend/demo.tsx` and `src/app/_frontend/DemoPage.tsx` in `SRC_ENTRIES` — intentional and harmless: checks bundle purity from both entry points (52 and 50 reachable files), while the capture-path absence assertions at lines 170–172 read `DemoPage.tsx` directly so they cannot pass vacuously on the slim route file.
- `scripts/gate-module-boundary.mjs:337` and `scripts/measure-module-graph.mjs:362` still entering `demoReach` at `src/app/_frontend/demo.tsx` — `demo.tsx` statically imports `DemoPage.tsx`, so AC 26(a) still traces all 23 manifest modules through `demo.tsx → DemoPage.tsx → reader/*` and still fails if `demo.tsx` stops importing `DemoPage.tsx` or `DemoPage.tsx` drops a manifest module.
- Remaining `demo.tsx` comments in `src/app/_frontend/readerOutboxLoad.ts:11`, `src/app/_frontend/RetirementTracePanel.tsx:18`, `src/app/_frontend/readerSelectionAdvance.ts:14`, and `scripts/gate-demo-modules.mjs:5` — all four describe AC 26(a) manifest reachability from `demo.tsx`, which remains true.
- `src/app/_frontend/readerRetirement.ts:10` left mentioning `demo.tsx` — intentionally reverted in `bfca76c` (`riverbed#99 Leave readerRetirement.ts to #87, which deletes it`) to avoid a merge conflict with `#87`.
- `docs/reviews/riverbed-{8,22,38}/repro/*.repro.test.tsx` still importing `DemoBody` from `src/app/_frontend/demo` — historical preserved repro artifacts from closed reviews, excluded from `vitest` and outside the live codebase.

## Minor / nits

- `scripts/gate-reader-chunk.mjs:41` — `filesOf` hardcodes `['__root__', '/_frontend', page]`, which matches the entire current route tree in `_tanstack-start-manifest` (all 10 frontend routes sit directly under `/_frontend`). Walking ancestor `children` pointers from `__root__` would stay accurate automatically if an intermediate layout route (e.g. `/_frontend/blog`) is added later.
- `scripts/measure-module-graph.mjs:399` — the human-readable CLI header still prints `route files (createFileRoute)` even though `DemoPage.tsx` is now included without a `createFileRoute` call.

## Test quality

- **Tests added:** 0 unit tests (only import-path updates `from './demo'` → `from './DemoPage'` in `src/app/_frontend/demo.test.tsx`, `demoReading.test.tsx`, and `demoTheme.test.tsx`).
- **New build gate:** `scripts/gate-reader-chunk.mjs` (66 lines), verified red against 4 mutants in `mktemp -d` (missing `.output`, `/_frontend/` leak, `__root__` leak, and broken positive-control testid).
- **Green against `$BASE` / tautology shapes / removal tests:** 0.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (167 files / 2,350 tests), `gate-reader-chunk`, `gate-module-boundary`, `gate-capture-consumers`, `gate-emdash-oracle`, `gate-video-shared-fixture`, and full CI workflow run `52797997582` on HEAD `bfca76c` all pass.
- **Commit hygiene:** Clean working tree before writing this review doc; no scratch files or stray edits. Commit `docs/reviews/riverbed-99/pre-pr-review-1.md` with `riverbed#99 pre-PR review 1` if keeping the review doc on the branch.
- **Likely reviewer asks:** Note that live Playwright demo gates (`pnpm gate:demo`, `gate-demo-banner`, `gate-demo-reading`, `gate-analytics`) were not run locally in this headless review pass because they require a live dev server and Mongo, though all static checks in those gates were verified directly and `DemoPage.tsx` moves the existing `/demo` code verbatim.

## Verdict

**Ready to open a PR as-is.** Zero Confirmed defects (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW), all `#99` requirements and constraints verified, and full CI is green on HEAD `bfca76c`.
