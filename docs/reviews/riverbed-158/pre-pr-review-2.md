# Pre-PR review: riverbed#158 Run the type check with TypeScript 7 (adversarial)

**Branch:** `riverbed-158-typescript-7` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`, `Merge pull request #152 from nick-vogel/riverbed-151-waitlist-history`)
**Reviewed at:** HEAD `6a8faac1ddacd2c08edb94dfa2b50e6acca10a31` (`riverbed#158 pre-PR review 1`), clean working tree, 5 files total, +351 / −2 (`package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `docs/reviews/riverbed-158/pre-pr-review-1.md`, `docs/reviews/riverbed-158/repro/finding-1-lint-gap.sh`)
**Reviewed against:** `nick-vogel/riverbed#158` and `CLAUDE.md`. Review 1 was not opened. One line of it, on `node_modules/.bin/tsc`, appeared in a repo-wide search for `tsc` callers. Its repro's file name suggests it may cover the same gap as Finding 1 below, which was proved here independently.
**Date:** 2027-01-01
**Reviewer:** Claude Opus 5.6 (high effort), adversarial pass

## What was verified and how

All planted files lived in temporary copies of HEAD. The main copy had its own frozen install. Machine: macOS arm64, Node 26.3.0, under heavy load from other work.

| Check | Method | Result |
| --- | --- | --- |
| Setup: type check on HEAD | `pnpm typecheck` (7.1.2), and 5.7.3 on the same `tsconfig.json` | Both exit 0 |
| Setup: same files checked | `--listFilesOnly` from both compilers, compared | The same 5,775-file count, and the lists differ only in paths under a `typescript` package |
| Setup: CI on this HEAD | Checks on PR #163, head `6a8faac` | All 10 checks pass, including type check, lint, unit and build on Linux |
| Setup: cost claim in the ticket | `/usr/bin/time -l`, one run each on HEAD | 7.1.2: 3.5 s CPU, 756 MB peak. 5.7.3: 13.4 s CPU, 1,366 MB peak |
| Setup: lockfile against the registry | `npm view` integrity for `typescript@7.1.2` and its `linux-x64`, `linux-arm64`, `darwin-arm64` packages | All four match |
| Attack 1: code only TypeScript 7 understands, seen by ESLint | Preserved repro, `pnpm typecheck` and `pnpm lint` | **Broke**: Confirmed Issue 1 (LOW) |
| Attack 2: an error 5.7.3 reports and 7.1.2 misses | 29 planted files in `src/`, `scripts/` and `video/`, both compilers | Held |
| Attack 3: syntax errors, including in `.js` files | 3 planted files, both compilers | Held |
| Attack 4: a change to the Payload types, across the real source | Two mutations of `src/payload-types.ts`, both compilers | Held |
| Attack 5: Payload generators without `baseUrl` | `payload generate:types` and `generate:importmap` | Held |
| Attack 6: two type checks at once, and files left behind | Two parallel `pnpm typecheck` runs | Held |
| Attack 7: native compiler killed midway | `kill -9` on the native process | Held |
| Attack 8: native package missing | Platform package moved away | Held |
| Attack 9: branch pulled without a new install | `node_modules/typescript-7` moved away | Held |
| Attack 10: other readers of `typescript` get version 7 | Resolved versions, `node scripts/gate-module-boundary.mjs` | Held |
| Attack 11: fresh frozen install with two `tsc` binaries | `pnpm install --ignore-workspace --frozen-lockfile` | Held |
| Attack 12: production image gains the compiler | Read `Dockerfile` and `package.json` | Cleared |
| Attack 13: a bare `tsc` caller changes version | Searched for callers | Cleared |

**Overall:** The ticket's three technical promises hold: `pnpm typecheck` runs 7.1.2, ESLint keeps 5.7.3, and both versions accept the config and find planted errors. Every file where 5.7.3 reported an error in attacks 2 to 4 also had one under 7.1.2. One LOW break was proved: code that only TypeScript 7 understands can hide an unawaited promise from ESLint while both checks pass. Nothing blocks the merge. The ticket reserves the merge decision for Nick.

## Confirmed Issues

### 1. An unawaited promise passes both checks when TypeScript 5.7.3 cannot type the call — LOW
- **Location:** `package.json:17` and `package.json:18`
- **Attribution:** introduced. On `e05ebb2`, `typecheck` is `tsc --noEmit` and `typescript` 5.7.3 is the only compiler, so the type check rejects this code. 5.7.3 with the base `tsconfig.json` exits 2 on the `cookieStore` case. `git log -S'node_modules/typescript-7/bin/tsc' origin/main..HEAD -- package.json` names `c703fbc` (`riverbed#158 Run the type check with TypeScript 7`).
- **Real-world trigger:** a developer calls a browser API that is in TypeScript 7's DOM types and absent from 5.7.3's, such as `cookieStore.set(...)`, and forgets the `await`. HEAD has no such code: 5.7.3 reports no error on it. LOW because the result is one missed lint finding in future code, not a failure in the app today.

**Evidence**
```json
"typecheck": "node node_modules/typescript-7/bin/tsc --noEmit",
"lint": "eslint .",
```
`.github/workflows/ci.yml:113-116` states the dependency: the lint "builds a full TypeScript program of its own, and a type error makes its findings nonsense. When both jobs are red, read Typecheck first".

**Failure mode:** `cookieStore.set('theme', theme)` with no `await` gives `pnpm typecheck` exit 0 and `pnpm lint` exit 0. 5.7.3 reports `TS2304: Cannot find name 'cookieStore'`, but nothing runs it as a check any more. ESLint therefore has no promise type, and `no-floating-promises` stays silent. A second planted case, a method whose parameter type only version 7 infers, behaves the same way. A control with `readFile('x')` is reported, so the rule itself works.

**Recommended fix**
```diff
-    "lint": "eslint .",
+    "lint": "node node_modules/typescript/bin/tsc --noEmit && eslint .",
```
Run against the repro, this makes `pnpm lint` exit 2 with both errors. On a clean tree it exits 0.

**Remediation brief**
- **Design intent:** ESLint's typed rules are only as good as the types 5.7.3 can build. Before this branch, the type check proved that program had no errors. The lint command should prove it for itself now, so a clean lint again means the promise rules could see every call. `pnpm typecheck` stays on version 7 alone.
- **Full surface:** `package.json:18`. The comment at `.github/workflows/ci.yml:113-118` changes with it, because the lint job can now be red alone with a 5.7.3 type error. `CLAUDE.md:293` ("`pnpm lint` runs ESLint with typescript-eslint") needs the added compiler step. `.github/workflows/ci.yml:127` and `README.md:92` call `pnpm lint` and need no change.
- **Must preserve:** `pnpm typecheck` on 7.1.2, ESLint on 5.7.3, and a non-zero exit on any ESLint finding. `scripts/lib/eslint-config.test.mjs` pins the ESLint config, which this leaves alone. Two behaviours change on purpose: ESLint does not run when 5.7.3 reports a type error, and code must satisfy both compilers until typescript-eslint supports version 7. If 5.7.3 is missing, the command fails before ESLint, and that failure must stay visible.
- **Cost:** it adds one 5.7.3 run to each lint, measured once here at 13.4 s of CPU. That gives back the ticket's CPU saving for anyone who runs both commands. Accepting the gap and recording it in the ci.yml comment is the cheaper alternative, and the choice is Nick's.
- **Do not touch:** the direct path in the `typecheck` script. See the `tsc` binary bullet below.
- **Proof:** `bash docs/reviews/riverbed-158/repro/adversarial-1-lint-blind.sh` from the repo root. It exits 1 and prints `BROKE` now, and must exit 0 and print `HELD` after. It reads the working tree's `package.json` and works in a temporary copy.

## Reviewed and Dismissed
- held: 29 planted semantic files. Each file with an error under 5.7.3 had one under 7.1.2, 48 errors against 49. The extra one is a missing side-effect import (`TS2882`), which only version 7 reports.
- held: 3 planted syntax files, two of them `.js`. Both compilers reported the same three errors at the same positions, and `pnpm typecheck` exited 2.
- held: `src/payload-types.ts` with `id: number` gave 43 identical errors from each compiler. With every optional and null removed, 5.7.3 gave 108 and 7.1.2 gave 110, in the same set of files.
- held: both Payload generators exited 0 without `baseUrl`, and `src/payload-types.ts` and `src/importMap.js` came out byte-identical.
- held: two type checks at once both exited 0 and wrote no file outside `node_modules`.
- held: a native compiler killed with `kill -9` made `pnpm typecheck` exit 137, not 0.
- held: with the platform package missing, `pnpm typecheck` exited 1 and named the package.
- held: with `typescript-7` not installed, `pnpm typecheck` exited 1 with `Cannot find module`. It did not fall back to 5.7.3.
- held: `import 'typescript'` from the repo root and from typescript-eslint both resolve to 5.7.3, and `gate-module-boundary.mjs`, which imports it, passes.
- held: a fresh frozen install finished, and the `typecheck` script's direct path ran 7.1.2. Both packages declare a `tsc` binary, and the script does not depend on which one pnpm links.
- cleared: `Dockerfile:84`, the runtime image installs with `--prod`, and `typescript-7` is a dev dependency (`package.json:102`).
- cleared: `package.json:17`, the only script that runs a type check names version 7 by path. `pnpm exec tsc` appears only in past reviews, specs and plans, and now runs 7.1.2, the version CI uses.

## Verdict

One LOW break, no merge blocker. Finding 1 is a follow-up, or a one-line change here if Nick accepts its cost.
