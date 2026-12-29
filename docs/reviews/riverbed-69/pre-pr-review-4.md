# Pre-PR review: riverbed#69 re-check of review 3 (adversarial)

**Branch:** `riverbed-69-run-several-gates` vs `origin/main` (merge-base `e809a2e4e47588a9aaf426f418f9107ece8afb73`, `Merge pull request #66 from nick-vogel/riverbed-65-demo-and-scripts`)
**Reviewed at:** HEAD `adfb279cd3b5ec50e2d9d43659a6506374e95051` (`riverbed#69 pre-PR review 3 finding 1: record the fix`), no uncommitted changes and no untracked files at the start, 15 files total, +1188 / -15
**Delta under review:** re-check of `docs/reviews/riverbed-69/pre-pr-review-3.md` (added in `364487eecb0d9a0b9c5312d3401031e1625945b5`, `riverbed#69 pre-PR review 3`). Scope commits: `953d9780267e98f567d8df98d2c326b27f473d2e` (`riverbed#69 pre-PR review 3 finding 1: a misspelled second gate was skipped and the run still passed`, changing `scripts/lib/gate-launch.mjs`, `scripts/lib/gate-launch.test.mjs`, and the two preserved repro scripts) and `adfb279cd3b5ec50e2d9d43659a6506374e95051` (recording the fix in review 3's closure table). Matches review 3's closure table (`953d978` for finding 1; findings 2 and 3 deferred, LOW).
**Reviewed against:** finding 1 of `docs/reviews/riverbed-69/pre-pr-review-3.md` and issue `nick-vogel/riverbed#69`
**Date:** 2026-12-29
**Reviewer:** Gemini Neon (high), adversarial pass (re-check)

## What was verified and how

"Parent" is `364487eecb0d9a0b9c5312d3401031e1625945b5` (`953d978^`), extracted via `git show` into a temporary directory outside the repository.

| Check | Method | Result |
| --- | --- | --- |
| Preserved repro for review 3 finding 1 | `node docs/reviews/riverbed-69/repro/review-3-finding-1-second-gate-skip.mjs` | Held: all 8 checks pass (6 bad second-gate shapes refused with exit 2 before running `gate-poll`, 2 preserved single-gate invocations pass), exit 0 |
| Preserved repro for review 1 finding 1 | `node docs/reviews/riverbed-69/repro/finding-1-path-second-arg.mjs` | Held: all 7 checks pass (5 bad position-2 shapes refused, 2 preserved single-gate invocations pass), exit 0 |
| New regression tests against parent | Copied HEAD `scripts/lib/gate-launch.test.mjs` alongside `953d978^:scripts/lib/gate-launch.mjs` in a `mktemp -d` folder and ran `pnpm exec vitest run --root "$TMP"` | Held: 11 tests fail on parent (`other.js`, `dot`, `dott`, `Gate-dot`, `gate_dot`, `./dot`, `scripts/with-env`, `verify-persist`, `""`, unknown mode word, and `--fast dot`) and all 29 pass on HEAD |
| Differential regression matrix (parent vs HEAD) | Imported `953d978^:scripts/lib/gate-launch.mjs` and HEAD `scripts/lib/gate-launch.mjs` in a `mktemp -d` folder across 31 preserved invocations and 18 invalid second-arg triggers | Held: 31 of 31 preserved single-gate, mode, flag, multi-gate, and error cases are identical; 18 of 18 invalid bare-word/path/typo/flag-mix triggers are refused on HEAD |
| CLI refusal before SOPS | `SOPS_ENV_DIR="$TMP" node scripts/with-env.mjs gate ...` across 10 invalid invocations (`dot`, `Gate-dot`, `gate_dot`, `scripts/with-env`, `./dot`, `other.js`, `dott`, `gate-b-flag opne`, `gate-b-flag open dot`, `gate-poll --fast dot`) | Held: all 10 exit 2 with a refusal error before SOPS decrypts or any gate runs |
| Repo-wide gate `process.argv` and caller audit | `git grep -n 'process\.argv' -- scripts/` and inspection of `gate-b-flag.mjs`, `gate-c-limits.mjs`, `gate-account-delete.mjs`, `gate-account-prefs.mjs`, `gate-production-boot.mjs`, `gate-reader-suite.mjs`, `gate-demo-suite.mjs`, `gate-request-suite.mjs`, `gate-site-suite.mjs`, and `scripts/lib/gate-suites.mjs` | Cleared: only `gate-b-flag` (`open`, `closed`) and `gate-c-limits` (`trip`, `verify-persist`) read a bare positional word; every other gate either ignores argv or takes `-`-prefixed flags only (`--case=...`, `--s3`, `--fast`, `--list`, `--shard=...`) |
| Unit suites for changed file and callers | `pnpm exec vitest run scripts/lib/gate-launch.test.mjs scripts/lib/with-env.test.mjs scripts/lib/with-env-cli.test.mjs scripts/lib/run-gates.test.mjs` | Held: 4 test files, 65 of 65 tests pass (`gate-launch`: 29, `with-env`: 27, `with-env-cli`: 3, `run-gates`: 6) |
| Typecheck and lint | `pnpm typecheck && pnpm lint` | Held: both pass with zero errors |

**Overall:** finding 1 (MEDIUM) of review 3 is closed, and the fix introduces no regressions. Switching `gateArgv` from heuristic gate-shape matching to an explicit `MODES` allowlist (`gate-b-flag`: `open`, `closed`; `gate-c-limits`: `trip`, `verify-persist`) refuses every stated trigger from finding 1 as well as arbitrary misspelled bare words before SOPS decrypts or any gate runs, while preserving every real gate's flags and modes across all 127 gate scripts. Findings 2 and 3 (LOW) remain deferred from review 3.

## Prior-review closure

- Finding 1 (MEDIUM): fully fixed by `953d978`. Both preserved repros pass, 11 regression tests fail on `953d978^` and pass on HEAD, and all 18 tested trigger shapes are refused before anything runs.
- Findings 2 and 3 (LOW): untouched (deferred in review 3's remediation pass).

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: review 3 finding 1 closure, preserved repro (`docs/reviews/riverbed-69/repro/review-3-finding-1-second-gate-skip.mjs`) and review 1 finding 1 repro (`docs/reviews/riverbed-69/repro/finding-1-path-second-arg.mjs`) both pass on HEAD; all 6 stated triggers (`dot`, `Gate-dot`, `gate_dot`, `scripts/with-env`, `./dot`, `other.js`) and 12 additional bare-word/typo/flag-mix triggers (`dott`, `gat-dot`, `verify-persist` on `gate-poll`, `""`, NUL byte, `gate-b-flag opne`, `gate-b-flag open dot`, `gate-b-flag open gate-dot`, `gate-b-flag open closed`, `gate-c-limits trip verify-persist`, `gate-poll --fast dot`, `gate-poll gate-dot dot`) are refused before SOPS or any gate runs.
- held: parent-vs-HEAD regression check against `953d978^`, 31 of 31 preserved invocations (single-gate flags, all 4 modes with and without `.mjs`, multi-gate lists, and existing error cases) match identically between `953d978^` and HEAD, and all 65 tests across `gate-launch`, `with-env`, `with-env-cli`, and `run-gates` plus `pnpm typecheck` and `pnpm lint` pass.
- cleared: `scripts/lib/gate-launch.mjs:21`, restricting single-gate bare words to `MODES` breaks no real gate in `scripts/gate-*.mjs`; every `process.argv` reader across all 127 gate scripts and `scripts/lib/gate-suites.mjs` was audited and only `gate-b-flag` (`open`, `closed`) and `gate-c-limits` (`trip`, `verify-persist`) accept a bare positional word, while all flag-taking gates use `-`-prefixed flags with `=` values (`--case=...`, `--shard=...`, `--s3`, `--fast`, `--list`).
- cleared: `scripts/lib/gate-launch.mjs:48`, prototype-property lookup on `MODES[bareName(first)]` cannot match `Object.prototype` keys because `gateFile({ root, name: first })` at line 47 enforces `GATE_NAME = /^gate-[a-z0-9-]+$/` before `MODES` is indexed.
- cleared: repro script edits in `953d978` (`review-3-finding-1-second-gate-skip.mjs` and `finding-1-path-second-arg.mjs`) only updated synthetic single-gate preservation fixtures (`['gate-poll', 'verify-persist']` to `['gate-c-limits', 'verify-persist']`, and `['gate-poll', '--fast', 'two words']` to `['gate-poll', '--fast', '--case=two words']`) to match actual repo gates; none of the refusal assertions were weakened.

## Verdict

**No proven break: ready to merge.** Finding 1 (MEDIUM) from review 3 is closed with zero regressions, and zero MEDIUM-or-higher findings remain open. Findings 2 and 3 (LOW) from review 3 remain deferred follow-ups.
