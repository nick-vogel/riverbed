# Pre-PR review: riverbed#69 re-check of the fix for review 1

**Branch:** `riverbed-69-run-several-gates` vs `origin/main` (merge-base `e809a2e4e47588a9aaf426f418f9107ece8afb73`, `Merge pull request #66 from nick-vogel/riverbed-65-demo-and-scripts`)
**Reviewed at:** HEAD `2027b06dd61a89d1fc45ce17096daddcad1cada4` (`riverbed#69 pre-PR review 1 finding 1: record the fix`), no uncommitted changes and no untracked files at the start, 10 files total, +623 / −13
**Delta under review:** a re-check of `docs/reviews/riverbed-69/pre-pr-review-1.md` (added in `71dfe6adae21979178952be6e6f6dffbbbe8cc69`, `riverbed#69 pre-PR review 1`). The scope is `b01e7b19cdc5636e602257687bd3baa6504dbf3a` (`riverbed#69 pre-PR review 1 finding 1: a path as the second gate was skipped and the run still passed`), which changes `scripts/lib/gate-launch.mjs` and `scripts/lib/gate-launch.test.mjs`, and `2027b06dd61a89d1fc45ce17096daddcad1cada4`, which records the fix in review 1. The closure table names `b01e7b1` for finding 1 and marks findings 2 and 3 deferred (`2027b06` is the closure-table commit itself)
**Reviewed against:** finding 1 of `docs/reviews/riverbed-69/pre-pr-review-1.md` and `nick-vogel/riverbed#69`
**Date:** 2026-12-29
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how

"Parent" is `71dfe6adae21979178952be6e6f6dffbbbe8cc69` (`b01e7b1^`), read with `git show` into a temporary folder outside the repo.

| Check | Method | Result |
| --- | --- | --- |
| Preserved repro for finding 1 | `node docs/reviews/riverbed-69/repro/finding-1-path-second-arg.mjs` | All 8 checks pass (5 refused bad position-2 shapes, 3 preserved single-gate invocations), exit 0 |
| New regression tests against parent | Copied `scripts/lib/gate-launch.test.mjs` alongside `b01e7b1^:scripts/lib/gate-launch.mjs` in a temp folder and ran `pnpm exec vitest run --root "$TMP"` | 5 of 6 new tests (`it.each` refusal cases) fail on parent and pass on HEAD; 1 new preservation guard (`--case=gate-dot`) passes on both |
| Differential regression matrix | Imported `b01e7b1^:scripts/lib/gate-launch.mjs` and HEAD `scripts/lib/gate-launch.mjs` in a temp folder and compared outputs across 24 preserved cases and 10 bad position-2 shapes | 24/24 preserved single-gate, multi-gate, flag, bare-word, and error cases are identical; all 10 bad position-2 shapes (`scripts/gate-dot.mjs`, `scripts/gate-dot`, `../gate-dot`, `./gate-dot.mjs`, `gate-dot.js`, `other.mjs`, `foo/bar/gate-seo`, `gate-`, `--fast scripts/gate-dot.mjs`, `gate-seo.ts`) are refused on HEAD where they returned single-gate mode on parent |
| CLI refusal before SOPS | `node scripts/with-env.mjs gate gate-poll <bad>` for `scripts/gate-seo.mjs`, `gate-seo.js`, `../gate-seo`, and `other.mjs` | All 4 refuse in the outer step with `not a gate` and exit 2 before SOPS decrypts or any gate runs |
| Direct callers and gate argv audit | `git grep` for `gateArgv`/`gateFile`/`gate-launch` and `process.argv` across `scripts/gate-*.mjs` | Only callers are `scripts/lib/with-env.mjs:92` and `scripts/run-gates.mjs:13`; no `scripts/gate-*.mjs` accepts a bare positional argument matching `/(?:^|\/)gate-/` or `.mjs` |
| Unit tests for changed file and callers | `pnpm exec vitest run scripts/lib/gate-launch.test.mjs scripts/lib/with-env.test.mjs scripts/lib/run-gates.test.mjs` | 3 test files, 49 tests pass (`gate-launch`: 16, `with-env`: 27, `run-gates`: 6) |
| Typecheck and lint | `pnpm run typecheck`, `pnpm run lint` | Clean, zero errors |
| Not run | Full unrelated unit suite (`pnpm exec vitest run`), live gates against a dev server, Mongo, Mailpit, or `sops exec-env` decryption | The fix commit only touches `scripts/lib/gate-launch.mjs` and its test; all 3 suites covering `gate-launch` and its callers ran, plus full repo typecheck and lint |

**Overall:** finding 1 of review 1 is closed, with no regressions found. Passing a path, parent-relative path, `.js` typo, or `.mjs` file as a second gate is now refused before SOPS decrypts or any gate runs, while single-gate flags and bare mode words behave identically to before the fix. Findings 2 and 3 (LOW) remain deferred from review 1, and nothing of MEDIUM or higher is open.

## Prior-review closure

- Finding 1 (MEDIUM): fixed by `b01e7b1`. Both the preserved repro and the new tests pass on HEAD, and every trigger shape stated in review 1 is refused before anything runs.
- Findings 2 and 3 (LOW): untouched (deferred in review 1's remediation pass).

## Approach decisions

- `gateArgv` keeps bare non-gate words (`verify-persist`, `open`) in single-gate mode and treats any non-flag trailing argument matching `/(?:^|\/)gate-/` or ending in `.mjs` as a gate-list trigger (`looksLikeGate` in `scripts/lib/gate-launch.mjs:20`). Omitting the explicit `GATE_NAME` term from review 1's diff is equivalent because every bare `GATE_NAME` already starts with `gate-`.

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Dropping `GATE_NAME.test(bareName(arg))` from `looksLikeGate` relative to review 1's recommended diff: mathematically equivalent. `GATE_NAME` is `/^gate-[a-z0-9-]+$/`, and `bareName` only strips a trailing `.mjs`, so every input that matches `GATE_NAME.test(bareName(arg))` starts with `gate-` and therefore already satisfies `!arg.startsWith('-') && /(?:^|\/)gate-/.test(arg)`.
- Single-gate flags containing `gate-` or `.mjs` (such as `--case=gate-dot`, `--case=scripts/gate-dot.mjs`, `--file=other.mjs`): all stay in single-gate mode because `!arg.startsWith('-')` short-circuits first (verified in the differential matrix).
- Single-gate bare positional words (`gate-c-limits verify-persist`, `gate-b-flag open`, `closed`, `trip`): unchanged between parent and HEAD (verified in the differential matrix and against all `process.argv` readers in `scripts/gate-*.mjs`).

## Minor / nits

None.

## Test quality

Tests added in `b01e7b1`: 6 in `scripts/lib/gate-launch.test.mjs` (5 parameterized refusal cases via `it.each` and 1 flag-preservation guard). Green against `b01e7b1^`: 1 (`leaves a flag that names a gate to the gate, as its own argument`, a preservation guard rather than a vacuous test; all 5 refusal cases fail on `b01e7b1^` and pass on HEAD). Tautology shapes found: 0. Removal tests: 0.

## Before opening the PR

- **CI readiness:** `scripts/lib/gate-launch.test.mjs`, `scripts/lib/with-env.test.mjs`, and `scripts/lib/run-gates.test.mjs` (49 tests), `pnpm run typecheck`, and `pnpm run lint` are green.
- **Commit hygiene:** `b01e7b1` and `2027b06` are clean on top of `71dfe6a`; this re-check adds only `docs/reviews/riverbed-69/pre-pr-review-2.md`.
- **Likely reviewer asks:** none beyond the two deferred LOW items from review 1 (`scripts/run-gates.mjs` empty-argv handling and `runGates` throw-time listener cleanup / `child.on('error')` test).

## Verdict

**Ready to open the PR.** Finding 1 (MEDIUM) from review 1 is closed with zero regressions, and zero findings of MEDIUM or higher remain open. Findings 2 and 3 (LOW) from review 1 stay deferred and can ship as follow-up tickets if desired.
