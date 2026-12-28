---
title: Typed lint (ESLint + typescript-eslint, narrow type-aware rule set)
status: in-progress
issue: nick-vogel/riverbed#71
created: 2026-09-18
updated: 2026-09-21
---

# Typed lint: ESLint + typescript-eslint with a narrow, type-aware rule set

Issue: nick-vogel/riverbed#71 (`kind:epic`)
Grilled and settled: 2026-09-17. Spec written: 2026-09-18.

## Problem Statement

Riverbed's recurring defect class is async correctness: a promise nobody awaits, an async
function passed where a void-returning one is expected, an `await` on a value that is not a
thenable. The deferred hardening batch was three of these. The poll deadlock before it was a
fourth. Each one shipped green: `tsc --noEmit` with `strict: true` cannot see any of them,
the unit suite does not exercise the path, and a human reviewer reads an unawaited write as
a normal statement.

The cost is not theoretical. An unawaited database write produces a response that says the
work happened before it happened, and the failure surfaces later as data that does not match
what the user saw. The repo has no tool that looks for this class at all: there is no ESLint,
no typescript-eslint, no flat config, and no `lint` script. The dead `lint`/`lint:fix`
scripts were removed on 2026-07-27 precisely because they invoked an ESLint that was never
installed.

## Solution

Adopt ESLint with typescript-eslint, configured as a type-aware linter with a deliberately
narrow rule set: four rules that catch the async-correctness class, plus unused-variable
detection. Not `recommendedTypeChecked` wholesale, which across 300+ source files would
produce hundreds of findings and become a suppression graveyard.

The work runs in two movements. First, measure: install the tooling, apply the narrow set,
and report the finding count per rule. The count is a deliverable in its own right, and it is
the input to the second movement. Then fix: drive the count to zero, and only then wire the
lint into CI, so the check is green from the moment it exists and `main` is never broken.

A developer gets one new command, `pnpm lint`, that answers one question: does this tree
contain an async-correctness defect of a kind the compiler cannot see?

## User Stories

1. As the Riverbed developer, I want a linter that flags an unawaited promise, so that an
   unawaited database write is caught before review rather than after a data mismatch.
2. As the Riverbed developer, I want `no-misused-promises` enabled, so that an async function
   passed to a void-returning callback position is reported rather than silently dropped.
3. As the Riverbed developer, I want `await-thenable` enabled, so that an `await` on a
   non-promise tells me the call I meant to await is not the call I wrote.
4. As the Riverbed developer, I want `no-unused-vars` from typescript-eslint, so that a
   variable left behind by a refactor is reported without the base rule's TypeScript
   false positives.
5. As the Riverbed developer, I do NOT want `require-await`, so that an async function
   required by a Payload hook signature is not reported as a defect.
6. As the Riverbed developer, I want every rule set to `error`, so that a local run and a CI
   run give the same verdict and there is one source of truth about pass and fail.
7. As the Riverbed developer, I want the finding count measured and reported before anything
   is fixed, so that I decide to widen or narrow the rule set against a real distribution
   rather than a guess.
8. As the Riverbed developer, I want the lint scope to cover `src`, so that product code, the
   place where an unawaited write actually costs data, is fully covered.
9. As the Riverbed developer, I want `scripts/**/*.ts` in scope, so that the backfill and
   migration scripts, which write to the database, get the same guarantee as product code.
10. As the Riverbed developer, I want `video/**` in scope, so that the Remotion composition is
    not the one corner of typed source with no lint.
11. As the Riverbed developer, I want the three root config files in scope, so that no typed
    file in the repo sits outside the check by accident.
12. As the Riverbed developer, I want `vitest.config.ts` and `vitest.setup.ts` added to the
    tsconfig include list, so that they carry type information rather than a silent gap.
13. As the Riverbed developer, I want the 142 untyped `.mjs` gate scripts out of scope, so
    that the adoption does not stall on code whose failures are already loud in their own run.
14. As the Riverbed developer, I want generated files ignored, so that a finding I cannot fix
    by hand, and which returns on the next generate, never appears.
15. As the Riverbed developer, I want build output ignored, so that the lint measures my code
    rather than the bundler's emitted JavaScript.
16. As the Riverbed developer, I want test files held to the same rules as product code, so
    that a floating promise cannot turn a test into a silent false pass.
17. As the Riverbed developer, I want a `void` prefix to remain a valid fire-and-forget idiom,
    so that the 109 existing sites do not become 109 findings on day one.
18. As the Riverbed developer, I want a NEW `void` prefix to carry a same-line reason comment,
    so that nobody reaches zero findings by typing `void` in front of every real bug.
19. As the Riverbed developer, I want an `eslint-disable` comment to carry a same-line reason,
    so that a suppression states its own justification in the code.
20. As the Riverbed developer, I want unused disable directives reported, so that a
    suppression left behind after its finding is fixed does not accumulate.
21. As the Riverbed developer, I want a single `lint` script and no `lint:fix`, so that I do
    not reintroduce the dead script this repo already deleted once.
22. As the Riverbed developer, I want no pre-commit hook, so that a slow typed run is not
    something I learn to bypass with `--no-verify`.
23. As the Riverbed developer, I want the lint step added to CI only when the count is zero,
    so that nothing lands on a broken build.
24. As the Riverbed developer, I want the lint step inside the existing `checks` job, so that
    the install and the Node setup are paid for once rather than twice.
25. As the Riverbed developer, I want a test that asserts the four rules are present and set
    to `error`, so that a future change cannot quietly delete a rule and leave CI green.
26. As the Riverbed developer, I want that test to read the RESOLVED config for a real source
    file, so that it cannot pass on a string that appears only in a comment.
27. As the Riverbed developer, I want that test to run inside the existing vitest suite, so
    that the protection costs no new CI step and no new runner.
28. As the Riverbed developer, I want `CLAUDE.md` to record `pnpm lint` and the `void` policy,
    so that a fresh session after a context clear follows the policy rather than rediscovering
    it.
29. As a future agent working in this repo, I want the rule list itself left out of the
    standards document, so that I do not review by hand what tooling already enforces.
30. As the Riverbed developer, I want no lint cache, so that a stale cache cannot produce a
    green verdict on a tree that does not deserve one.
31. As the Riverbed developer, I want ESLint 10 rather than ESLint 9, so that adoption does
    not buy a major-version migration later.
32. As the Riverbed developer, I want the flat config written in JavaScript rather than
    TypeScript, so that the setup carries no `jiti` dependency and no module-loading surprise.
33. As the Riverbed developer, I want type information resolved through `projectService`, so
    that the lint reads the same `tsconfig.json` the typecheck reads and the two cannot drift.

## Implementation Decisions

**Dependencies.** `eslint` at 10.x and `typescript-eslint` at 8.x, both as dev dependencies.
typescript-eslint 8.70 declares an `eslint` peer range of `^8.57.0 || ^9.0.0 || ^10.0.0`, so
ESLint 10 is supported. No `jiti`. No `eslint-config-prettier`: the rule set contains no
formatting rules, so it would disable nothing today, and `prettier` stays exactly as it is at
`^3.4.2`. No Biome: its `noFloatingPromises` documents catching roughly 75% of what
typescript-eslint catches because it uses its own inference rather than the TS compiler, and
that one rule is the entire reason to adopt a linter here.

**Config file.** A single flat config at the repo root, in JavaScript (`eslint.config.js`).
ESLint applies no type checking to the config file itself, so a TypeScript config would buy
nothing and cost a dependency.

**Type information.** `projectService: true`, resolving against the existing `tsconfig.json`.
No `tsconfig.eslint.json`. This keeps one type-program definition in the repo, shared with
`pnpm typecheck`.

**tsconfig change.** `vitest.config.ts` and `vitest.setup.ts` join the `include` array.
`vite.config.ts`, `src/**/*`, `scripts/**/*.ts` and `video/**` are already there. `allowJs` is
already true.

**Rule set.** Exactly five entries, every one at `error`:

- `@typescript-eslint/no-floating-promises`, with `ignoreVoid: true` (the default).
- `@typescript-eslint/no-misused-promises`, with default `checksVoidReturn`, so JSX
  attributes are checked.
- `@typescript-eslint/await-thenable`.
- `@typescript-eslint/no-unused-vars`, with `argsIgnorePattern`, `varsIgnorePattern` and
  `caughtErrorsIgnorePattern` all set to `^_`.
- The base `no-unused-vars` explicitly off, replaced by the typed rule above.

`require-await` is deliberately excluded: it reports async functions with no `await`, which is
a style signal rather than a correctness bug, and Payload hook signatures produce many of them.

**Linter options.** `reportUnusedDisableDirectives` on, so a suppression that no longer
suppresses anything is itself a finding.

**Scope.** Linted: `src/**`, `scripts/**/*.ts`, `video/**`, `vite.config.ts`,
`vitest.config.ts`, `vitest.setup.ts`. Not linted: the 142 `.mjs` files under `scripts/`.
Those are gate scripts whose async failures surface loudly in their own run, and bringing them
in would mean a second type program for untyped JavaScript. If they are ever wanted, that is
its own issue.

**Ignores.** `src/payload-types.ts`, `src/importMap.js`, `src/routeTree.gen.ts`, `.output`,
`.tanstack`, `node_modules`. The first three are generated, so a suppression written inside
one does not survive the next generate.

**No test override.** `*.test.ts` and `*.test.tsx` are held to the same rules as product code.
A floating promise inside a test produces a passing test that asserts nothing, which is worse
than a failing one.

**Scripts.** `package.json` gains `"lint": "eslint ."` and nothing else. No `lint:fix`: none
of the four correctness rules are auto-fixable, and a fix script that fixes nothing is the dead
script this repo deleted on 2026-07-27. No `--cache`: the cache goes stale when the config
changes, and a wrong green verdict costs more than the seconds it saves.

**No git hook.** No husky, no lefthook, no lint-staged. CI is the enforcement point.

**Measure before fixing.** The first deliverable is the per-rule finding count across the full
scope, recorded in the work's own notes. Nick reads the distribution and decides whether to
widen the set, narrow it, or fix as-is. There is no pre-set numeric threshold, deliberately:
a number chosen before seeing the distribution is a guess.

**What a legitimate fix looks like.** The default fix for a floating promise is `await`. A
`void` prefix stays valid, because 109 sites already use it and `ignoreVoid` accepts it, but a
NEWLY added `void` needs a same-line comment giving the reason the result is not awaited. Where
the line would exceed the column width, the comment sits on the line directly above instead
(amended 2026-09-21, after #168's review moved one such comment for exactly that reason). The
same rule covers an `eslint-disable` directive of any form: allowed, with a reason on the
directive's own line. One policy covers both escape hatches, so a fixer cannot reach zero by
silencing rather than fixing.

**CI.** One new step in the existing `checks` job in `.github/workflows/ci.yml`, placed after
`Typecheck` and before `Unit tests`, running `pnpm lint`. Not a separate job: a parallel job
repeats the install and the Node setup, which costs more total minutes than it saves in wall
clock. The step is added only once the count is zero. Budget for the cost: a type-aware run
builds a full TS program, so it costs roughly what `pnpm typecheck` costs, on a `pull_request`
run that already bills about three minutes.

> Superseded 2026-12-27: lint is now its own job. The reason above was billed minutes, and the
> repository has since gone public, where standard runners are free. Wall clock is what is left.

**Documentation.** `CLAUDE.md` gains a Conventions entry naming `pnpm lint`, the four rules in
one line, and the `void` reason-comment policy. No new `docs/coding-standards.md`: `CLAUDE.md`
already carries every other convention in this repo, and a second standards file splits the
source in two. The rule list is recorded for orientation only; the `/code-review` Standards
brief says to skip anything tooling enforces, so the reviewable part of the entry is the `void`
policy, which no tool can check.

## Testing Decisions

A good test here asserts external behaviour: what the linter DOES to a real file, never what
the config file says. `scripts/lib/tslib-workaround.test.mjs` records this lesson from #84 in
its own header: a detector that reads the raw file passes on a comment alone, which is the
exact shape of a guard that guards nothing. That file strips comments before asserting, for
that reason.

Two seams, both already existing in the repo. No third seam.

**Seam 1: the `pnpm lint` command.** Every observation about findings goes through it: the
first measurement, the drive to zero, and the CI check. It needs no new code and no new
harness. The CI step IS the assertion that the tree is clean.

**Seam 2: `scripts/lib/eslint-config.test.mjs`, inside the existing vitest suite.** The
`vitest.config.ts` include glob already collects `scripts/**/*.test.mjs`, and CI already runs
`pnpm test`, so this protection costs no new CI step and no new runner. Prior art for a
repo-invariant assertion living in that glob: `scripts/lib/tslib-workaround.test.mjs` (a
config invariant whose removal broke production) and `scripts/lib/lane.test.mjs` (which fails
the build when an inline `BASE_URL` default returns).

The test loads ESLint through its Node API and asks for the RESOLVED configuration of a real
source file path, rather than reading `eslint.config.js` as text. Assertions:

- For a representative `src` `.tsx` file, each of the four correctness rules resolves to
  severity `error`, and `no-unused-vars` resolves to `error` with the `^_` patterns.
- For a `scripts/**/*.ts` path and a `video/**` path, the same four rules resolve to `error`,
  proving the scope decision rather than trusting the glob.
- For each of the three generated files, the resolved config reports the file as ignored.
- The base `no-unused-vars` resolves to `off`.
- `require-await` resolves to `off` or absent, so a later `recommendedTypeChecked` creeping in
  is caught as a change rather than absorbed silently.

That last assertion is the one that makes the test a rule-set guard and not just a presence
check: it fails on widening as well as on narrowing, so any change to the set is a deliberate
edit to this file.

No test asserts a finding count. The count is a measurement, not an invariant, and freezing it
would be the baseline file this spec rejects.

## Out of Scope

- The 142 untyped `.mjs` scripts under `scripts/`. A separate issue if wanted later.
- `recommendedTypeChecked`, `strictTypeChecked`, or any stylistic rule set.
- React-specific plugins (`eslint-plugin-react-hooks`, `eslint-plugin-jsx-a11y`) and import
  ordering plugins. Each is its own adoption decision with its own finding count.
- Biome, in either half. The formatter half is redundant against Prettier, and the linter half
  misses roughly a quarter of the one rule that justifies this work.
- `eslint-config-prettier`, unless and until a formatting rule is ever enabled.
- Any editor or IDE integration, including the ESLint MCP server.
- Auto-fix of any kind.
- A lint cache.
- A pre-commit hook.
- Changing, deleting or rewriting any of the 109 existing `void`-prefixed call sites purely to
  satisfy a style preference. They are valid under `ignoreVoid: true` and stay as they are.

## Further Notes

The file count in the original issue body is stale twice over. The description cites 168
source files, the 2026-08-30 re-verification found 289, and the count on 2026-09-17 is 305
TypeScript files under `src`. Step 3 of the original approach, where the finding count decides
whether to widen or narrow, matters more at this size, not less.

Ordering note for the CI step: it goes after `Typecheck` deliberately. A type error makes the
type-aware lint report nonsense findings, so failing on the compiler first gives the clearer
signal.

The `void` policy is the only part of this work a human or an agent has to hold in their head.
Everything else is enforced by the linter or by Seam 2. That asymmetry is why `CLAUDE.md` gets
the `void` policy in full and the rule list in one line.

