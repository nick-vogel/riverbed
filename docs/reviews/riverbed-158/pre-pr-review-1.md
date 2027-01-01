# Pre-PR review: riverbed#158 Run the type check with TypeScript 7

**Branch:** `riverbed-158-typescript-7` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`, `Merge pull request #152 from nick-vogel/riverbed-151-waitlist-history`)
**Reviewed at:** HEAD `c703fbcb6113987d44757b10456f336c09b88ac9` (`riverbed#158 Run the type check with TypeScript 7`), clean working tree (0 uncommitted, 0 untracked before this doc and its repro), 3 files total, +223 / −2 (`package.json`, `tsconfig.json`, `pnpm-lock.yaml`)
**Reviewed against:** `nick-vogel/riverbed#158`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/specs/riverbed-71-typed-lint.md`, the global review rules. Run with `--fresh`. No prior review doc exists for this issue. PR #163 was already open at the same HEAD.
**Date:** 2027-01-01
**Reviewer:** Claude, 1 code-review agent + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| `pnpm typecheck` runs TypeScript 7 | Ran it, and `node node_modules/typescript-7/bin/tsc --version` | 7.1.2, exit 0 |
| The same on Linux | CI log of PR #163 at this HEAD | Ran `node node_modules/typescript-7/bin/tsc --noEmit`, success |
| TypeScript 5.7.3 accepts `tsconfig.json` and the tree | `node node_modules/typescript/bin/tsc --noEmit` | Exit 0 |
| ESLint keeps 5.7.3 | Resolved `typescript` from `typescript-eslint`'s real path; its peer range is `>=4.8.4 <6.1.0` | 5.7.3 |
| Both compilers read the same files | `--listFilesOnly` from each, diffed without the compilers' own libraries | Identical |
| Both find planted errors | Scratch copy: 5 planted files (`src` `.ts`, `.tsx`, `.test.ts`, `scripts`, `video`) plus 59 renamed fields in `payload-types.ts` | 172 error lines each, at the same 172 positions. 5 have a different code (`TS2345` in 5.7.3, `TS2741` or `TS2739` in 7), none is missing |
| Payload's CLI without `baseUrl` | Read `payload/dist/config/find.js` (`baseUrl \|\| ''`), then ran `payload generate:types` in the scratch copy | Exit 0, `payload-types.ts` byte-identical |
| Production build without `baseUrl` | `pnpm build` in the scratch copy | Exit 0 |
| Lint and its config guard | `pnpm lint`; `vitest run scripts/lib/eslint-config.test.mjs` | Exit 0; 74 of 74 pass |
| Lockfile | Diff read: additions only, and every other `typescript` peer stays on 5.7.3. The agent ran `pnpm install --frozen-lockfile --lockfile-only` in a scratch copy | Consistent, file unchanged |
| Production image | `Dockerfile` installs the runner's modules with `--prod` | The new dev dependency is not in it |
| Unit suite | Two parallel shards on this Mac | 2967 of 2969 passed. The 2 failures (`adminFonts.test.ts`, `lucideIcon.test.ts`) were 5 s timeouts at a load average near 60. `adminFonts` passed on a rerun; `lucideIcon` timed out once more, then passed with a 60 s limit. Both CI unit jobs are green at this HEAD |
| Lint gap (finding 1) | `repro/finding-1-lint-gap.sh` | Reproduced, and closed by the recommended fix in the scratch copy |
| Not run | Docker build, Remotion render, `generate:importmap`, browser gates | The diff reaches no runtime code. CI's build, app and request jobs are green at this HEAD |

**Overall:** All the testable requirements of the issue hold, and the new compiler misses nothing that 5.7.3 found in a wide set of planted errors. One LOW remains: 5.7.3 no longer runs as a type check, so the lint can go silent on code only TypeScript 7 understands. No code on the branch is affected. The merge decision is Nick's, as the issue says.

## Approach decisions

- Two compilers stay installed: `typescript` 5.7.3 for ESLint and the three gate scripts that import it, `typescript-7` for `pnpm typecheck`, called by path. This comes from the issue.
- Finding 1 is closed in CI, not in `pnpm typecheck`, so the local command keeps its full saving.

## Confirmed Issues

### 1. The lint silently skips code that only TypeScript 7 can type — LOW

- **Location:** `package.json:17`, with the statements it makes untrue at `.github/workflows/ci.yml:113-116` and `eslint.config.js:48-49`
- **Attribution:** Introduced. At the base, `git show e05ebb2:package.json` has `"typecheck": "tsc --noEmit"`, which was 5.7.3, the version ESLint uses. So CI refused any code ESLint could not type.
- **Real-world trigger:** Someone adds a call to a browser API newer than 5.7.3's DOM library (for example `cookieStore`) and forgets to await it. Nothing in the tree does this now: both compilers report 0 errors. LOW, capped: upgrade to MEDIUM if the app starts to use such an API. Check with `node node_modules/typescript/bin/tsc --noEmit`, where any error marks code the lint cannot judge.

**Evidence** — `.github/workflows/ci.yml:113-116`:
```yaml
  # Beside Typecheck since the jobs were split, no longer after it. The lint is
  # type-aware, so it builds a full TypeScript program of its own, and a type error
  # makes its findings nonsense. When both jobs are red, read Typecheck first: it
  # has the real message.
```

**Failure mode** — `cookieStore.set('a', 'b')` with no `await`:

- TypeScript 7.1.2 accepts it.
- TypeScript 5.7.3 reports `TS2304: Cannot find name 'cookieStore'`, and no CI job runs that check now.
- ESLint reports nothing, because the call has an error type. In the same file, `navigator.storage.persist()` does get `no-floating-promises`.

An unhandled promise therefore passes both required jobs. The DOM library in 7.1.2 declares 92 global names that 5.7.3 does not; only some of them return promises.

**Recommended fix** — in `.github/workflows/ci.yml`, in the `lint` job:
```diff
       - uses: ./.github/actions/setup
+      - name: Typecheck with the version ESLint uses
+        run: node node_modules/typescript/bin/tsc --noEmit
       - name: Lint
         run: pnpm lint
```

**Remediation brief**
- **Design intent:** ESLint's promise rules are only sound on a program its own TypeScript can type. Story 33 of `docs/specs/riverbed-71-typed-lint.md` relies on the lint and the type check not drifting. Running 5.7.3 as a check in the lint job restores that, and keeps "both versions accept `tsconfig.json`" true on every pull request. The accepted cost is that code must satisfy both versions until typescript-eslint supports 7.
- **Full surface:** `.github/workflows/ci.yml` (the `lint` job's steps); the comment at `.github/workflows/ci.yml:113-116`, whose "read Typecheck first: it has the real message" must point to the new step for an error only 5.7.3 reports; the comment at `eslint.config.js:48-49`, which must say that the config is shared and the compiler is not.
- **Must preserve:** `pnpm typecheck` stays on TypeScript 7 alone. `pnpm lint` stays `eslint .`. The `checks` gate needs no edit, because the step is inside a job it already waits for. `scripts/lib/eslint-config.test.mjs` stays green. The setup action's cache key does not change.
- **If the fix itself fails:** an error only 5.7.3 reports turns the lint job red before ESLint runs. That is intended, and the step's name says why.
- **Do not touch:** the `typescript` version, the `typescript-7` path in `package.json:17`, or `projectService` in `eslint.config.js` (see Reviewed and Dismissed).
- **Proof:** `bash docs/reviews/riverbed-158/repro/finding-1-lint-gap.sh` from the repo root. It runs the real commands of both CI jobs on the file. It exits 1 with `GAP` now, and must exit 0 with `CAUGHT` after.
- **Alternative:** accept the gap and correct only the two comments. Then the repro stays red by choice, and this section must say so.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Removing `baseUrl` breaks a resolver: Payload falls back to the tsconfig folder, Vite and Vitest declare their own aliases, `scripts/measure-module-graph.mjs` holds its own mapping, and the type generation and the build both pass without it.
- A new default in TypeScript 7 loosens the check: the planted errors covered strict null checks, implicit `any`, uninitialised fields, an unknown `catch` value, missing returns and an unused `@ts-expect-error`, and both versions refused each one.
- The long path in `package.json:17` should be a bare `tsc`: both packages provide that command, so the path is what makes the version certain.
- `typescript` should move to 7 as well: typescript-eslint refuses 6.1 and above, and three gate scripts import the JavaScript compiler API.
- The native binary is missing on CI or in Docker: linux-x64 and linux-arm64 are in the lockfile, and CI ran it.

## Minor / nits

- `package.json:102`: `typescript-7` is reached only by path and has no `dependencyNotes` entry, which is where this repo explains a dependency nobody imports. Removing it, or merging the two lines, fails loudly. Suggested text: "The compiler `pnpm typecheck` runs, called by path and never imported. typescript stays at 5.7.3 beside it because typescript-eslint accepts only versions below 6.1 and three gate scripts import its JavaScript API."
- `node_modules/.bin/tsc` is now 7.1.2, while `tsserver` is still 5.7.3. No script, workflow or Dockerfile calls a bare `tsc`, and the PR body says this already.
- `tsconfig.json`: TypeScript 7 does not load `@types/*` packages by itself. Node's globals reach this repo only through references in other packages' types, such as `pino-std-serializers`. If those go away, the type check fails loudly for an unrelated reason. Adding `"types": ["node"]` passes under both compilers in the scratch copy; the lint was not rerun with it.

## Test quality

The branch adds no tests, so the audit does not apply. `pnpm typecheck` is its own check.

## Before opening the PR

- **CI readiness:** PR #163 is green at this HEAD in every job. The Typecheck step took 2 s there, against 11 to 16 s in the 5 other recent successful CI runs read for comparison. Those are single runs on shared runners.
- **Commit hygiene:** commit this doc and its `repro/` folder. Nothing to drop.
- **Likely reviewer asks:** the PR body's table gives a run count for TypeScript 7 (2) and none for 5.7.3. Its "at most about 1.7 hours" covers user CPU only, and counts commands rather than type-check runs, so the text should name both limits.

## Verdict

**Ready, with one optional follow-up.** No finding blocks the PR. Finding 1 (LOW) bears on the decision the issue leaves to Nick, so put it in front of them before the merge: either add the CI step, or accept the gap and correct the two comments.
