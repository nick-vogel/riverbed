# Pre-PR review: riverbed#98 Admin stylesheet delays first paint on every public page (re-check of review 1)

**Branch:** `riverbed-98-admin-css` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, `Merge pull request #97 from nick-vogel/riverbed-96-staging-build`)
**Reviewed at:** HEAD `045ee88d119f85ab0c99dbdb528d87f2f1d90e8c` (`riverbed#98 pre-PR review 1: record the fix of finding 1`), clean working tree (0 uncommitted files, 0 untracked files at review start), 14 files total, +759 / -36
**Re-checked doc:** `docs/reviews/riverbed-98/pre-pr-review-1.md`
**Delta under review:** the single fix commit after `4dfe97e3964650842340ff3ed24d7fe1ffde5803` (`riverbed#98 pre-PR review 1`), 3 files (`.github/workflows/ci.yml`, `scripts/gate-public-css.mjs`, `scripts/lib/gate-public-css.test.mjs`), +129 / -5:

- `a92215323429b3590fe002b0fa430830f0247f41` (`riverbed#98 pre-PR review 1 finding 1: the admin CSS gate never read the sheets a public route links from its head`)

The commit search (`git log "$DOC_AT"..HEAD --grep "pre-PR review 1 finding"`) matches the closure table in `pre-pr-review-1.md`.

**Reviewed against:** Finding 1 of `docs/reviews/riverbed-98/pre-pr-review-1.md`. Finding 2 (LOW, `src/lib/frontendBase.test.ts` `layerRules()`) was deferred there and is out of scope for this re-check.
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass (1 reader, no subagents, `--recheck`)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Finding 1 preserved repro | `node docs/reviews/riverbed-98/repro/gate-public-css-head-links.mjs` | Pass (GREEN): gate exits 1 with `FAIL: /_frontend loads no admin sheet (got /assets/frontend-base-Dvv6mxW1.css)` |
| New regression test suite at HEAD | `pnpm exec vitest run scripts/lib/gate-public-css.test.mjs` | Pass (8/8 tests passed) |
| New regression test suite on `a922153^` | Copied `a922153^:scripts/gate-public-css.mjs` + `gate-public-css.test.mjs` into `mktemp -d` and ran `vitest` | Confirmed RED on parent (5 failed, 3 passed: fails on head-linked admin sheet, missing head asset `ENOENT`, zero head sheets, missing router route, and missing SSR router bundle) |
| Gate on real `.output` build with empty env | `env -i PATH="$PATH" HOME="$HOME" node scripts/gate-public-css.mjs` | Pass (exit 0; checked 12 public routes and 2 stylesheets linked from public route heads with no env vars, server, or database) |
| Parent (`a922153^`) vs HEAD comparison across closure triggers and regression inputs | Ran `git show a922153^:scripts/gate-public-css.mjs` and HEAD side by side in `mktemp -d` across 6 cases | Clean real `.output` build: both exit 0. Manifest side-effect CSS on `__root__` (string and `{ href }` object): both exit 1 with `FAIL: __root__ loads no admin sheet`. Missing manifest: both exit 1 with `no start manifest`. Poisoned `globals-*.css` on real build and `__root__` `head()` linking `/assets/app-1.css?v=1`: parent exited 0 (false pass), HEAD exits 1 naming the offending route and sheet |
| Existing tests touching changed files | `pnpm exec vitest run scripts/lib/gate-suites.test.mjs` | Pass (29/29 tests passed) |
| Em-dash oracle | `node scripts/gate-emdash-oracle.mjs` | Pass (all assertions passed) |
| Workflow lint | `actionlint -verbose .github/workflows/ci.yml` | Pass (0 parse errors, 0 lint errors) |
| Typecheck & typed lint | `pnpm typecheck` and `pnpm lint` | Pass (both exit 0) |
| Live CI run on HEAD `045ee88` | `gh run view 52806910934 --repo nick-vogel/riverbed` | Pass (all 10 jobs green: `build`, `typecheck`, `lint`, `unit (1)`, `unit (2)`, `app`, `request (1)`, `request (2)`, `request (3)`, `checks`) |

**Overall:** Finding 1 of review 1 is closed across every trigger it stated (side-effect manifest CSS, `@import` into `frontend-base.css` or `globals.css`, and `?url` links from `/_frontend` or `__root__` `head()`), and `a922153` introduced no regressions. All local checks and GitHub Actions CI run `52806910934` on HEAD `045ee88` are green.

## Prior-review closure

Fully fixed: 1 (Finding 1). Partially fixed: 0. Untouched: 1 (Finding 2, LOW, deferred on purpose in review 1). None was closed only by editing a comment or a doc.

| Finding | Verdict | Regression check |
| --- | --- | --- |
| 1 (MEDIUM), `gate-public-css.mjs` never checks `head()` stylesheets | **Closed** by `a922153` | None found. Manifest side-effect checks (string and `{ href }` object), missing-manifest error, clean `.output` build under an empty env, `gate-suites.test.mjs`, `actionlint`, `typecheck`, `lint`, and live CI `build`/`unit` all hold. |
| 2 (LOW), `frontendBase.test.ts` `layerRules()` layer name and extra blocks | **Deferred** (untouched, out of scope for re-check) | N/A |

## Approach decisions

Carried forward from review 1 without change; `a922153` follows it:

- **Unit test for a gate that reads a build:** run a copy of the gate in a throwaway checkout with a small stand-in build, as `scripts/lib/run-gates.test.mjs` does. CI's run of the gate on its own production build proves the real file names and shapes.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Dropping optional chaining on `routesById[id]` (`routesById[id].options.head?.(...)` in `scripts/gate-public-css.mjs:67`, differing from review 1's recommended `router.routesById[id]?.options?.head?.(...)`) — intentional tightening recorded in review 1's remediation note and pinned by `scripts/lib/gate-public-css.test.mjs:92-95`; all 12 public routes in `.output/server/_tanstack-start-manifest*.mjs` exist in `routesById` on the real build (verified locally and in CI run `52806910934`), so a missing route fails loudly instead of silently skipping `head()` inspection.
- `scripts/lib/gate-public-css.test.mjs` uses a synthetic stand-in build rather than `.output/` — documented in the file header comment (`scripts/lib/gate-public-css.test.mjs:10-12`), matches the recorded approach decision (`scripts/lib/run-gates.test.mjs`), and is complemented by CI's `build` job running `node scripts/gate-public-css.mjs` against the real production build plus the preserved repro `docs/reviews/riverbed-98/repro/gate-public-css-head-links.mjs`.

## Minor / nits

None.

## Test quality

- Tests added in the fix commit: 1 file (`scripts/lib/gate-public-css.test.mjs`, 8 tests).
- Red against parent (`a922153^`): 5 of 8 tests fail against `a922153^:scripts/gate-public-css.mjs` (every new head-link and failure-mode check goes red); the remaining 3 tests pin preserved behaviors (clean pass, manifest entry CSS failure, external stylesheet URL ignored).
- Removal tests: 0. Tautology shapes: 0.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `actionlint`, `gate-emdash-oracle.mjs`, `gate-public-css.mjs`, `gate-public-css.test.mjs`, `gate-suites.test.mjs`, and GitHub Actions CI run `52806910934` on HEAD `045ee88` all pass.
- **Commit hygiene:** commit this re-check doc if keeping review docs on the branch; leave `.output/` untracked/gitignored.
- **Likely reviewer asks:** same as review 1 (issue `#98` asks for production build, first-paint before/after, and computed-style comparison across public pages, reader, account page, and `/admin` in both themes at phone and desktop width in the PR description, plus a staging check before live deploy).

## Verdict

**Ready to merge (ready with follow-up).** Finding 1 (MEDIUM) from review 1 is closed with no regressions, and nothing blocks the PR. Finding 2 (LOW, `src/lib/frontendBase.test.ts` `layerRules()`) remains open as a non-blocking follow-up.
