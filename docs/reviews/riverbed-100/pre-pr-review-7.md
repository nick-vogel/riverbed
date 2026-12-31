# Pre-PR review: riverbed#100 keep-alive child runner (adversarial, re-check)

**Branch:** `riverbed-100-icons` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, `Merge pull request #97 from nick-vogel/riverbed-96-staging-build`)
**Reviewed at:** HEAD `5457f739e4c92fe620b3aaf73487be5688053c19` (`riverbed#100 pre-PR review 6 remediation record`), clean working tree at start
**Delta under review:** Re-check of `docs/reviews/riverbed-100/pre-pr-review-6.md` (added at `dad2e2c59c4d70eb1542f5191ef59756c0e17e73`, `riverbed#100 pre-PR review 6`); fix scope: `672b98344d61b1ebcdc6e6e3f473bc4c81914b35` (`riverbed#100 pre-PR review 6 finding 1: the blocking-child guard missed a reverted content gate`, 1 file changed: `scripts/lib/run-child.test.mjs`, +26 / -14), followed by `5457f739e4c92fe620b3aaf73487be5688053c19` (`docs/reviews/riverbed-100/pre-pr-review-6.md`, +21 / -0); 2 files total, +47 / -14 since `dad2e2c`
**Reviewed against:** `docs/reviews/riverbed-100/pre-pr-review-6.md` Finding 1, its remediation brief, `Differences from the brief`, `Approach decisions, added`, and closure table
**Date:** 2026-12-30
**Reviewer:** Gemini Neon (high), adversarial re-check

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Fix-commit surface match | `git log --reverse --format='%H %s' dad2e2c..HEAD --grep "pre-PR review 6 finding"` compared against the `Remediation: 2026-12-30` table in `docs/reviews/riverbed-100/pre-pr-review-6.md` | Pass (exact match: single fix commit `672b98344d61b1ebcdc6e6e3f473bc4c81914b35` touching only `scripts/lib/run-child.test.mjs`, +26 / -14; Finding 2 LOW deferred as outside this pass) |
| Finding 1 preserved repro | `node docs/reviews/riverbed-100/repro/review-6-finding-1-guard-misses-content-restore.mjs` | **Held** (exit 0: `run-child.test.mjs` caught the reverted `scripts/gate-content-restore.mjs`) |
| Finding 1 full trigger coverage (all 4 reverted gates + synthetic helper and loop shapes) | Copied `scripts/` into `mktemp -d`, restored `c8e107e0` (`riverbed#100 pre-PR review 2`) versions of `gate-analytics.mjs`, `gate-content-restore.mjs`, `gate-features.mjs`, and `gate-reader-suite.mjs`, and ran `never blocks on that child`; repeated with synthetic helper-above-spawn (`pageResponse`) and loop (`for (...) { await fetch(url); execFileSync(...); }`) scripts | **Held** (exit 1 naming all 4 reverted gates; exit 1 naming both synthetic helper-above-spawn and loop scripts) |
| Exemption guard red-checks (`gate-outbox-doc.mjs`) | In `mktemp -d`, ran `keeps the one exempted script` after (a) appending `await api("GET", "/ping")` past line 140 of `scripts/gate-outbox-doc.mjs` and (b) replacing `execFileSync(` with `await runToExit(` | **Held** (both exited 1 with the exact expected failure messages: `now makes requests after a sync spawn` and `no longer needs an exemption`) |
| Parent vs HEAD regression check (`672b983^` vs HEAD) | Extracted `git show 672b983^:scripts/lib/run-child.test.mjs` into `mktemp -d`; verified `runChild` and `runToExit` describe blocks are byte-identical, ran the parent suite (16/16 passed) vs HEAD (19/19 passed), and verified `REQUEST_AFTER_SPAWN` built from `BLOCKING_SPAWN.source` and `HTTP_REQUEST.source` matches the prior literal regex plus `pageResponse` without escaping regressions | **Held** (zero regressions; `codeOf` in `scripts/lib/source-scan.mjs` matches the prior inline comment stripper identically) |
| Changed test file and script unit suite | `pnpm exec vitest run scripts/lib/run-child.test.mjs` and `pnpm exec vitest run scripts/` | Pass (`run-child.test.mjs`: 19/19 passed; `scripts/`: 26 files, 484/484 tests passed) |
| Typed lint and typecheck | `pnpm lint` (`eslint .`) and `pnpm typecheck` (`tsc --noEmit`) | Pass (both exit 0) |

**Overall:** Commit `672b983` fully closes Finding 1 (MEDIUM) from `docs/reviews/riverbed-100/pre-pr-review-6.md`: the preserved repro now exits 0, reverting all four migrated gates (`gate-analytics.mjs`, `gate-content-restore.mjs`, `gate-features.mjs`, `gate-reader-suite.mjs`) or adding top-of-file helper and loop-ordered sync spawns fails the guard, and both directions of the `gate-outbox-doc.mjs` exemption test go red on mutation. Parent-vs-HEAD checks confirm zero regressions in `runChild`, `runToExit`, or regex matching, and `pnpm exec vitest run scripts/` (484 tests), `pnpm lint`, and `pnpm typecheck` all pass. No proven break remains for this pass; Finding 2 (LOW, pre-existing in `scripts/gate-features.mjs:64-67`) remains deferred as a follow-up per `pre-pr-review-6.md`.

## Prior-review closure

- **Fully fixed (1 of 1 worked):**
  - Finding 1 (MEDIUM, `scripts/lib/run-child.test.mjs:174-203` -> `672b983`): closed. Switched the guard to order-independent co-occurrence (`blocksInHttpScript`) using shared `codeOf` from `scripts/lib/source-scan.mjs`, added `pageResponse` to `HTTP_REQUEST`, removed the file-order negative test case as specified in the brief, exempted `gate-outbox-doc.mjs` in `SYNC_AFTER_LAST_REQUEST`, and added the two-sided exemption test (`keeps the one exempted script free of HTTP calls after its sync spawn`). Building `REQUEST_AFTER_SPAWN` from `BLOCKING_SPAWN.source` and `HTTP_REQUEST.source` (the one noted difference from the brief) produces the identical pattern without duplicating the token lists.
- **Partially fixed (0 of 1 worked):** None.
- **Untouched / deferred (1 of 2 total, outside this pass):**
  - Finding 2 (LOW, pre-existing, `scripts/gate-features.mjs:64-67`): intentionally deferred as a follow-up per `pre-pr-review-6.md` Verdict and Remediation table.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: Finding 1 preserved repro (`node docs/reviews/riverbed-100/repro/review-6-finding-1-guard-misses-content-restore.mjs`) - exited 0 on HEAD, proving `scripts/lib/run-child.test.mjs` now fails and names `gate-content-restore.mjs` when that gate is reverted to `c8e107e0` (`spawnSync`).
- held: Finding 1 trigger matrix across all four migrated gates plus helper-above-spawn and loop shapes - ran `never blocks on that child` in `mktemp -d` against `c8e107e0` copies of `gate-analytics.mjs`, `gate-content-restore.mjs`, `gate-features.mjs`, and `gate-reader-suite.mjs`, and against synthetic `pageResponse` helper and `for (...) { await fetch(url); execFileSync(...); }` scripts; exited 1 and named every offending file.
- held: `gate-outbox-doc.mjs` exemption test red-checks - ran `keeps the one exempted script` in `mktemp -d` with an appended `api()` call after line 140 (failed with `now makes requests after a sync spawn`) and with `execFileSync(` replaced by `await runToExit(` (failed with `no longer needs an exemption`), confirming both assertions go red.
- held: Parent (`672b983^`) vs HEAD (`5457f73`) regression check on `scripts/lib/run-child.test.mjs` - verified `runChild` and `runToExit` test blocks are byte-identical, parent passes 16/16 and HEAD passes 19/19, `codeOf` in `scripts/lib/source-scan.mjs` matches the removed inline comment stripper, and `REQUEST_AFTER_SPAWN` rejects property accesses (`obj.spawnSync`, `obj.fetch`) and reversed order while matching post-spawn `fetch` and `pageResponse`.
- cleared: Difference from Finding 1 brief (`REQUEST_AFTER_SPAWN` composed via `new RegExp` from `BLOCKING_SPAWN.source` and `HTTP_REQUEST.source`) - `scripts/lib/run-child.test.mjs:174-176` compiles to the exact same regex without duplicating the pattern lists, and zero comment lines were added in `672b983`.

## Verdict

No proven break: ready to merge. Finding 1 (MEDIUM) from `docs/reviews/riverbed-100/pre-pr-review-6.md` is closed with zero regressions proved across the fix commit `672b983`; Finding 2 (LOW, pre-existing in `scripts/gate-features.mjs:64-67`) remains deferred as a follow-up.
