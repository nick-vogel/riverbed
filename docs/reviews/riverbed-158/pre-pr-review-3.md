# Pre-PR review: riverbed#158 Run the type check with TypeScript 7 (adversarial)

**Branch:** `riverbed-158-typescript-7` vs `6a8faac1ddacd2c08edb94dfa2b50e6acca10a31` (merge-base `6a8faac1ddacd2c08edb94dfa2b50e6acca10a31`, "riverbed#158 pre-PR review 1")
**Reviewed at:** HEAD `5bf986a6dbf9471b059b06a7e3295b966df57766` (riverbed#158 Check the code with ESLint's TypeScript in CI's lint job) + 0 files with uncommitted changes, 4 files total, +133 / −4
**Surface:** `.github/workflows/ci.yml`, `eslint.config.js`, `docs/reviews/riverbed-158/pre-pr-review-2.md`, `docs/reviews/riverbed-158/repro/adversarial-1-lint-blind.sh`. The compiler swap itself (`c703fbc`, "riverbed#158 Run the type check with TypeScript 7") is below the given base. Its promises were still tested, because the changed CI step depends on them.
**Reviewed against:** nick-vogel/riverbed#158, `CLAUDE.md`
**Date:** 2027-01-01
**Reviewer:** claude-opus-5-6 (effort not shown to the session), adversarial pass

## What was verified and how

Each planted case ran in its own temporary copy of HEAD (`git archive`), with the worktree's `node_modules` linked in. "5.7.3 step" is the command read out of the lint job in `ci.yml`: `node node_modules/typescript/bin/tsc --noEmit`.

| Check | Method | Result |
| --- | --- | --- |
| Attack 1: a false red on the branch as it stands | 5.7.3 step, `pnpm typecheck`, `pnpm lint` on a clean copy | held: exit 0, 0, 0 |
| Attack 2: a planted type error that one compiler misses | `export const n: number = 'x'` | held: both compilers exit 2 with TS2322 |
| Attack 3: unawaited promises only TypeScript 7 understands | the two snippets in `adversarial-1-lint-blind.sh` | held: 5.7.3 step exits 2 on both, while `pnpm typecheck` and `pnpm lint` exit 0 |
| Attack 4: a typed path ESLint lints and the 5.7.3 step skips | the same call in `src` `.mts`, `.cts` and `.tsx`, `scripts/*.ts`, `video/*.tsx`, and the three root config files | held: 8 of 8 rejected by the 5.7.3 step |
| Attack 5: files a compiler loads but does not type-check | 7-only code in a `.js` file and behind a `.d.ts` file | **broke**: all three checks exit 0 (issue 1) |
| Attack 6: a library function that returns a promise in 7 and something else in 5.7.3, with no error | compared interface members and global functions in `lib.dom.d.ts`, `lib.es5.d.ts` and the four `lib.es*.promise.d.ts` files of both versions | held: 0 such members in those files |
| Attack 7: an installed dependency whose types 5.7.3 cannot resolve | both compilers with `--skipLibCheck false` | held: no unresolved name or module that only 5.7.3 reports |
| Attack 8: ESLint picks up TypeScript 7 | resolved `typescript` from each typescript-eslint package and `ts-api-utils` | held: 5.7.3 in all 7 |
| Attack 9: a red lint job that still passes the `checks` gate | ran the gate's `jq` test with lint as `failure`, `cancelled` and `skipped` | held: exit 1 for each |
| Attack 10: the new step pushes the job past its 10 minute limit | step times of the CI run on HEAD | held: 14 s for the new step, 48 s for the job |
| Setup: tests that read `ci.yml` or the ESLint config | `pnpm exec vitest run scripts/lib/eslint-config.test.mjs scripts/lib/gate-suites.test.mjs` | 103 passed |
| Setup: CI on HEAD | `gh pr checks 163` | every job passed |
| Full unit suite | not run locally | both CI `unit` jobs passed on this HEAD |

**Overall:** The new step does its job for every typed path ESLint covers, and a red lint job blocks the merge. One gap is left, in `.js` and `.d.ts` files. It is the same gap `main` has today, and no file in the repo falls into it.

## Confirmed Issues

### 1. Code only TypeScript 7 knows still passes CI in silence when it sits in a `.js` or `.d.ts` file — LOW
- **Location:** `.github/workflows/ci.yml:129`, with the claim at `.github/workflows/ci.yml:115-117`
- **Attribution:** pre-existing, untouched. `origin/main` (`6eb2d5a`) pins TypeScript 5.7.3 and runs `tsc --noEmit` as its type check, which is the same check as the new step, with the same `allowJs` and `skipLibCheck` and no `checkJs` in `tsconfig.json`. This branch neither causes nor widens the gap.
- **Real-world trigger:** someone adds a hand-written `.js` file under `src/`, or a `.d.ts` file that names a browser type newer than 5.7.3, and calls a promise-returning method from it without `await`. None exists today: the only `.js` file ESLint's globs match is the generated `src/importMap.js`, which ESLint ignores, and the three `.d.ts` files under `src/` name no such type. LOW, capped: no user path today. Upgrade if `git ls-files 'src/**/*.js' 'src/**/*.mjs' 'src/**/*.jsx' 'src/**/*.cjs'` shows a hand-written file.

**Evidence**

```yaml
      - name: Typecheck with the version ESLint uses
        run: node node_modules/typescript/bin/tsc --noEmit
```

```json
    "allowJs": true,
    "skipLibCheck": true,
```

**Failure mode** — TypeScript 5.7.3 reports no type errors in a `.js` file without `checkJs`, or in a `.d.ts` file under `skipLibCheck`. A name it does not know there, such as `cookieStore` or `CookieStore`, gets no error and no usable type. ESLint then cannot see that the call returns a promise. In the executed run, `cookieStore.set(...)` in a `.js` file and `store.set(...)` on a value typed in a `.d.ts` file passed the 5.7.3 step, `pnpm typecheck` and `pnpm lint`, each with exit 0.

**Recommended fix** — State the limit in the comment, and change no command. Both flags that would close the gap fail on the clean tree: `--checkJs` reports errors across `scripts/lib/*.mjs`, and `--skipLibCheck false` reports 412 errors.

- `.github/workflows/ci.yml:115-117` — current: "this job checks the code with 5.7.3 first: on code only 7 knows, the lint finds nothing and says nothing (riverbed#158)." → corrected: "this job checks the code with 5.7.3 first: on code only 7 knows, the lint finds nothing and says nothing (riverbed#158). That check reports no type errors in `.js` or `.d.ts` files, so such code there still passes in silence."

**Remediation brief**
- **Design intent:** ESLint's promise rules need types, and typescript-eslint uses TypeScript 5.7.3 while `pnpm typecheck` runs 7.1.2. When 5.7.3 cannot type an expression, those rules report nothing. The 5.7.3 step turns that silence into a red job by rejecting code 5.7.3 cannot type, so it protects only files whose type errors 5.7.3 reports.
- **Full surface:** `.github/workflows/ci.yml:115-117`. The comment at `eslint.config.js:48-50` names the same step and makes no claim about coverage, so it stays.
- **Must preserve:** the step's command, its place before Lint, and the rest of the comment, which tells a reader which job to read first.
- **Do not touch:** `allowJs` and `skipLibCheck` in `tsconfig.json`, which both compilers read.
- **Proof:** `bash docs/reviews/riverbed-158/repro/adversarial-2-unchecked-files.sh` from the repo root prints `BROKE` and exits 1 on this HEAD. The recommended fix documents the limit, so the script still exits 1 after it. It exits 0 only if a later change closes the gap.

## Reviewed and Dismissed
- held: attack 1, clean HEAD passes the 5.7.3 step, `pnpm typecheck` and `pnpm lint`, so both versions accept `tsconfig.json`.
- held: attack 2, both compilers reject a planted type error, as the ticket asks. `pnpm typecheck` runs 7.1.2 and ESLint's copy is 5.7.3.
- held: attack 3, the 5.7.3 step rejects both snippets from `adversarial-1-lint-blind.sh`. That script runs only `pnpm typecheck` and `pnpm lint`, never the CI step, and both still exit 0 on its snippets. So it still reports the break, and a developer who runs only those two commands sees green until CI.
- held: attack 4, the 5.7.3 step rejects 7-only code in all 8 typed paths tried.
- held: attack 6, no interface member or global function in the compared library files went from a non-promise to a promise. Of the promise-returning members in 7, 44 are absent from 5.7.3's copies of those files.
- held: attack 7, the errors only 5.7.3 reports in dependency types are constraint, index and abstract-member errors, with no missing name or module among them.
- held: attack 8, all 7 packages resolve TypeScript 5.7.3.
- held: attack 9, the `checks` gate fails when lint is failed, cancelled or skipped, and no step in `ci.yml` sets `continue-on-error`.
- held: attack 10, the lint job took 48 s on HEAD against a 10 minute limit.
- cleared: two writers, `.github/workflows/ci.yml:128-131`, the two steps run one after the other, and `--noEmit` with no `incremental` setting writes no file.
- cleared: a second `tsconfig.json` that ESLint would read in place of the root one, `eslint.config.js:51`, the repo tracks only the root file.
- cleared: a suppression comment that hides a 5.7.3 error from the new step, `src/routeTree.gen.ts:3`, this is the only `@ts-ignore`, `@ts-expect-error` or `@ts-nocheck` in `src`, `scripts` and `video`, and ESLint ignores that generated file.

## Verdict
One proven break: 1 LOW, pre-existing and untouched by this branch. It is a follow-up and blocks nothing. No MEDIUM or higher break was found.
