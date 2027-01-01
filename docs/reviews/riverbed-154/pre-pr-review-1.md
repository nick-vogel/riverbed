# Pre-PR review: riverbed#154 Reuse the last type check

**Branch:** `riverbed-154-typecheck-reuse` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`, `Merge pull request #152 from nick-vogel/riverbed-151-waitlist-history`)
**Reviewed at:** HEAD `30bf6fbfe36b7413da8d1336a6486a0516a7e20f` (`riverbed#154 Reuse the last type check`), clean working tree (0 uncommitted, 0 untracked before this doc and its repro), 1 file total, +2 / −0 (`tsconfig.json`)
**Reviewed against:** `nick-vogel/riverbed#154` ("Every type check starts from nothing"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, the global review rules
**Date:** 2027-01-01
**Reviewer:** Claude Opus 5.6, one reviewer, no finder agents (a two-line diff) + verify pass

## What was verified and how

"Real copies" are three scratch copies of this branch with their own `node_modules`. "Full check" is the same compiler with `--incremental false --tsBuildInfoFile null`. Each comparison runs both on the same tree and compares the sorted error lines.

| Check | Method | Result |
| --- | --- | --- |
| Same errors on the real source | 23 comparisons on real copies: first run, second run, a type error added, run again and undone, a deleted module, run again and restored, generated Payload types changed and undone, the Payload augmentation emptied and undone, ambient module files deleted or changed, the global types file emptied | 20 of 23 same. The 3 that differ are all the emptied global types file: Confirmed Issue 1 |
| Same errors on small projects | Two import chains of five and six files edited several times, a deleted and re-created file, `.ts` replaced by a folder, JSON, a dependency's types changed, moved and removed, `paths`, `lib`, strictness and `exclude` changes, a syntax error | Error lines all same |
| Known upstream gaps | `sh docs/reviews/riverbed-154/repro/cached-vs-full.sh` | 6 of 10 steps differ: Confirmed Issue 1 |
| Damaged cache, real size (1,888,350 bytes) | Cut to 0, to half, to one byte short, and with a second writer's tail appended | 4 of 4 find the error a full check finds |
| Damaged cache, small project | 24 cut points, a zero-filled file, and 9 other bad contents (empty, one byte, `{}`, `null`, `[]`, random bytes, version only, two more cuts), plus another compiler version | All find the expected error |
| Not tracked by git | `git check-ignore -v node_modules/.cache/tsc/tsconfig.tsbuildinfo` | Ignored by `.gitignore:1` |
| CI does not cache the file | Read `.github/actions/setup/action.yml` and every `actions/cache` use | Holds. CI does cache `node_modules`, but the save step is inside the setup action, before the Typecheck step writes the file |
| Docker image | `.dockerignore` and `Dockerfile` | `node_modules` is not in the build context, and the image build runs no type check |
| Work saved | 3 full and 3 second runs, alternating, on one real copy, nothing edited between runs | Median CPU 12.7 s full, 7.2 s second run (n=3 each). Peak memory about 1,290 MB and 937 MB. The machine was under load (load average 31 to 42 at start and end), so wall times are not quoted |
| Lint | `pnpm lint` | Pass |
| Unit suite | `pnpm exec vitest run --reporter=dot` | 2,966 of 2,969 pass. 3 tests hit their 5 s timeout while the machine was loaded (`adminFonts`, `articleWorker`, `lucideIcon`). Those three files pass alone (26 of 26). No test reads `tsconfig.json`'s new lines |
| Browser and request gates | Not run | They need a server and a database, and the diff changes no runtime code |

**Overall:** The cache does what the issue asks in every ordinary case: a second run is cheaper, damaged files lead to a full check, git and CI are clean. It does not keep the promise "finds the same errors after an edit" without exception. TypeScript 5.7.3 itself misses a few kinds of edit, and one of them is reachable in this repo today. The required CI check starts from nothing, so a missed error cannot merge.

## Approach decisions
- The cache stays in `tsconfig.json`, because the issue asks for plain `tsc --noEmit` to reuse it too. A wrapper script cannot cover that.
- The compiler gaps are handled by a documented full check that deletes the cache, not by a patched compiler. A one-hunk `pnpm` patch was tried: it closes the global-types gap only, leaves the other two, and needs the `patches/` folder copied in two Dockerfile stages (the frozen install exits 254 without it).

## Confirmed Issues

### 1. After some edits the cached check gives a different answer from a full check, and keeps giving it — MEDIUM
- **Location:** `tsconfig.json:11-12`
- **Attribution:** Introduced. `git show e05ebb2:tsconfig.json | grep -c incremental` prints 0. The defect is in TypeScript, and this branch is what makes `pnpm typecheck` depend on it.
- **Real-world trigger:** Someone removes the `declare global` block from `src/environment.d.ts`, for example to replace it with an imported type. It is the only file in the repo with such a block. This is rare: the file has one commit in the public history. MEDIUM and not LOW because the issue names this behaviour as a requirement, and the wrong "no errors" is silent and repeats on every later run. It is not higher because CI runs a full check on every ready pull request.

**Evidence**, TypeScript 5.7.3, `node_modules/typescript/lib/_tsc.js:124451`:
```js
  if (useOldState && forEachEntry(oldState.fileInfos, (info, sourceFilePath) => {
    if (state.fileInfos.has(sourceFilePath)) return false;
    if (info.affectsGlobalScope) return true;
```
A file that had global types rechecks everything only when it is deleted. When it still exists but is no longer global, the files that used those types are not rechecked.

**Failure mode**, executed on a real copy: with `src/environment.d.ts` reduced to `export {}`, the cached check exits 0 with no output. A full check exits 2 with two errors, in `src/lib/dbAdapterChoice.ts:32` and `src/lib/smtpPort.ts:25`. An unrelated edit afterwards does not clear it.

Two more gaps were proved on small projects only, and no current file in this repo was found that triggers them:
- **A stale error that stays.** A file adds a `declare module './x'` block that clashes with an export of `./x`, then the block is removed. The cached check still reports the clash. Upstream: https://github.com/microsoft/TypeScript/issues/65717 (open). The repo's augmentations all target packages, not local modules.
- **A missed error after a UMD global type changes.** Upstream: https://github.com/microsoft/TypeScript/issues/64967 (open).

The global-types case also fails on 5.9.3 and passes on 7.1.2. Moving to 7.1.2 was not assessed.

**Recommended fix** — add a full check that also repairs the cache, and write the limit down where agents read it:
```diff
--- a/package.json
+++ b/package.json
     "typecheck": "tsc --noEmit",
+    "typecheck:full": "rm -f node_modules/.cache/tsc/tsconfig.tsbuildinfo && tsc --noEmit",
```
```diff
--- a/CLAUDE.md
+++ b/CLAUDE.md
@@ end of "Local environment traps", after item 9
+**10. `pnpm typecheck` reuses the last run, and TypeScript 5.7.3 misses a few edits.** Run
+`pnpm typecheck:full` after you remove a `declare global` or `declare module` block, after you add
+an import or export to a global `.d.ts`, after a dependency update, or when an error makes no
+sense. It deletes the cache and checks everything. CI always checks everything.
+`docs/reviews/riverbed-154/repro/cached-vs-full.sh` shows the gaps (riverbed#154).
```
This does not make the cached check exact. The issue's second requirement then needs Nick's agreement to read "the same errors, except the cases in CLAUDE.md". If Nick does not agree, the two added lines in `tsconfig.json` have to go, because no setting closes all three gaps on 5.7.3.

**Remediation brief**
- **Design intent:** One cache file per checkout, inside ignored `node_modules`, used by `pnpm typecheck` and plain `tsc --noEmit`. CI starts with no cache file and is the final word. Deleting the file is always safe and gives a full check.
- **Full surface:** `package.json:17` (the `typecheck` script), `CLAUDE.md` "Local environment traps" after item 9, `README.md:91` (the list of checks, one line for the new script). `.github/workflows/ci.yml:111` stays as it is.
- **Must preserve:** `pnpm typecheck` stays exactly `tsc --noEmit`, and plain `tsc --noEmit` keeps reusing the cache. The save step in `.github/actions/setup/action.yml` stays before any type check. Editing `package.json` changes that action's cache key, so the next CI run does one fresh install.
- **Do not touch:** the cache path (see the dismissed CI and git candidates below).
- **Proof:** Before: `sh docs/reviews/riverbed-154/repro/cached-vs-full.sh` exits 1 and shows the six differing steps. It still exits 1 after the fix, because the compiler does not change. After, in a scratch copy of the repo, never this tree: run `pnpm typecheck`, replace `src/environment.d.ts` with `export {}`, and run `pnpm typecheck` (exit 0, wrong), then `pnpm typecheck:full` (two errors), then `pnpm typecheck` (the same two errors, so the cache is repaired).

## Needs Further Investigation
None.

## Reviewed and Dismissed
- CI stores the cache file, because it caches the whole `node_modules` folder — the save runs in the setup action right after the install, before the type check, and is skipped on a cache hit.
- A lost error through a long import chain, because `isolatedModules` is on — five and six file chains, edited up to four times before the breaking edit, all matched.
- The Payload types augmentation goes stale — emptying it gave the same 62 errors both ways.
- Two checks running at once corrupt the file — the overlap was simulated by an appended tail, and the next run did a full check. Two live processes were not raced.
- A new TypeScript version reads the old file — a version mismatch leads to a full check.
- `pnpm install` breaks the cache — the folder survived a second install in a small project, and a missing file is only a first run.
- No new test on the branch — the diff adds configuration and no code of its own.

## Minor / nits
- A failing run that is repeated with no edit exits 1 where a full check exits 2. Both are failures, and nothing in the repo reads the number.
- When the cache file cannot be written, `tsc` adds `error TS5033` and exits 2 even with no type errors. This matters only to a reviewer with a read-only checkout.

## Test quality
The branch adds no tests, so the audit was not run.

## Before opening the PR
- **CI readiness:** type check and lint pass locally. The unit suite passes apart from three load timeouts that pass alone.
- **Commit hygiene:** one commit, one file. This doc and its repro are the only untracked files.
- **Likely reviewer asks:** the exceptions to "finds the same errors", and the measured saving with its sample size.

## Verdict
**Not ready.** One gate: Finding 1, which needs the two small additions above and Nick's agreement to the narrower requirement. Nothing else blocks the PR.
