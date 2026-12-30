# Pre-PR review: riverbed#100 The home page downloads the whole icon library

**Branch:** `riverbed-100-icons` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, `Merge pull request #97 from nick-vogel/riverbed-96-staging-build`)
**Reviewed at:** HEAD `6841987ca8667c419dcbcb0ce1064a59ab7ee376` (`riverbed#100 Send only the icons a page uses, not the whole icon library`), clean working tree (0 uncommitted files, 0 untracked files), 8 files total, +224 / -18
**Reviewed against:** issue `nick-vogel/riverbed#100` ("The home page downloads the whole icon library"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rules (`comments-must-be-load-bearing`, `tests-state-a-rule`, `tests-can-go-red`, `whole-surface-of-a-change`, `test-every-fallback-path`, `nearest-in-repo-precedent`, `leave-the-code-better`, `card-is-one-link`, `measured-claims`). No prior `pre-pr-review-*.md` docs exist for `#100` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Live CI run on HEAD `6841987` | `gh run view 52804051446 --repo nick-vogel/riverbed` and failed job log `163448633187` | **Fail**: `typecheck`, `lint`, `unit (1)`, `build` (including `gate-icon-library.mjs`), `app`, and `request (1..3)` (including `gate-pages-render.mjs`) all passed, but `unit (2)` failed (`Error: Test timed out in 5000ms. ❯ src/lib/lucideIcon.test.ts:45:3`), failing required `checks` |
| Typecheck & typed lint | `pnpm typecheck` (`tsc --noEmit`) and `pnpm lint` (`eslint .`) | Pass (both exit 0) |
| Full local unit suite | `pnpm exec vitest run` | Pass locally (168/168 files, 2,367/2,367 tests in 47.54s); targeted `src/lib/lucideIcon.test.ts` showed `draws every name the library exports as the library draws it` took 2,851ms locally on Apple Silicon (57% of Vitest's 5,000ms default timeout) |
| `resolveLucideIcon` lookup benchmark | Node ESM probe timing current linear scan vs module-level `Map` across all 5,730 `lucide-react` exports (plus 9 negative cases and all 4 digit-alias pairs) | Confirmed Finding 1: linear scan took 2,494ms locally (87% of the test runtime); precomputed `Map` took 1ms to build, 18ms warm / 264ms cold for all 5,730 lookups + dynamic imports, and 590ms total including all 11,460 `renderToStaticMarkup` calls with 0 mismatches |
| Production build icon gate (green & red-check) | `node scripts/gate-icon-library.mjs` on existing `.output/public`, plus temp-dir copy with one unimported icon (`Anchor`) injected | Pass (live build: 49 named icons found across 127 files, 0 extra icons, exit 0; injected-icon red-check: exit 1, `FAIL: no other icon is in the browser files (1 are, such as Anchor)`) |
| Production build bundle & server chunk inspection | Inspected `.output/public/assets/MarketingBlocks-B7sKIfqB.js`, grepped `.output/public/` for `dynamicIconImports`/`resolveLucideIcon`, and executed `.output/server/_ssr/lucideIcon-Br_eQdQN.mjs` against all 10 seeded marketing icons, aliases, and non-icon exports | Pass (`MarketingBlocks` chunk is 19,358 bytes raw / 5,368 bytes gzip; 0 leaks in `.output/public/`; built server chunk resolved all 10 seeded icons + `AlertTriangle` + `ArrowDown01` + `RssIcon` + `LucideRss`, and returned `null` for `NoSuchIcon`, `createLucideIcon`, `default`, `module.exports`, `constructor`, `icons`, `Icon`) |
| Workflow schema & em-dash / hygiene checks | `actionlint -verbose .github/workflows/ci.yml`, `node scripts/gate-emdash-oracle.mjs`, filtered diff scan for `void` / `eslint-disable` / em-dashes | Pass (0 `actionlint` findings, 10/10 em-dash oracle legs passed, 0 added `void` / `eslint-disable` / em-dashes) |
| Whole-surface callers & CMS block check | `git grep` for `lucide-react`, `MarketingBlocks`, `getMarketingPageBySlugFn`, `resolveLucideIcon`, and full read of `src/collections/MarketingPages.ts` | Pass (only `featureSection` and `capabilityGrid` carry icon fields; all 3 marketing routes load through `getMarketingPageBySlugFn`; no `react-dom/server` in server functions; all 5 fixed icons are named imports; no other namespace imports of `lucide-react` exist in browser code) |
| Local Mongo / Playwright gates (`gate-pages-render`, `gate-features`, `gate:site`) | Not run locally | Per Phase 3, do not start local infrastructure; `gate-pages-render.mjs` already ran and passed in CI run `52804051446` (`request` shards) |
| Phase 4.5 Tautology audit (base-checkout execution) | Static & stub analysis of all 17 new tests across `src/lib/lucideIcon.test.ts` (15) and `src/components/MarketingBlocks.test.tsx` (2); full `$BASE` worktree run not executed | Full base-checkout run not run (no `git worktree add` per non-Claude reviewer rules). Audited every test by hand: 0 tautology shapes, 0 removal tests, 1 null-guard test in `MarketingBlocks.test.tsx` passes at `$BASE` by design (preservation rule) and goes red if the null guard is removed |

**Overall:** The core architecture for `nick-vogel/riverbed#100` is sound and meets every functional and bundle-size requirement: `MarketingBlocks.tsx` drops the namespace import to 19 KB raw / 5.4 KB gzip, the server resolves CMS icon names to serializable shapes without `react-dom/server`, all 5 fixed icons are named imports, and `scripts/gate-icon-library.mjs` passes in CI and provably fails with exit code 1 when an unimported icon leaks into `.output/public`. However, CI run `52804051446` is **red** on `unit (2)` because `resolveLucideIcon` scans all 1,914 keys of `dynamicIconImports` with a regex on every single call, causing `src/lib/lucideIcon.test.ts:45` to time out past Vitest's 5,000ms limit on GitHub Actions. Indexing `dynamicIconImports` once into a module-level `Map` in `src/lib/lucideIcon.ts` eliminates the O(N) lookup in production and cuts the test's lookup phase by over 100x. Fix Finding 1 before merging.

## Approach decisions

- `src/lib/lucideIcon.ts` indexes `dynamicIconImports` once at module load into a `Map<string, keyof typeof dynamicIconImports>` keyed by `pascalCase(candidate)` while keeping the first matching key per display name, so `resolveLucideIcon` resolves in O(1) without scanning 1,914 regexes per call and preserves Lucide's canonical kebab key for digit-alias pairs (`ArrowDown01` -> `arrow-down-0-1`).

## Confirmed Issues

### 1. `resolveLucideIcon` scans all 1,914 `dynamicIconImports` keys with a regex on every call, timing out `src/lib/lucideIcon.test.ts:45` in CI — MEDIUM

- **Location:** `src/lib/lucideIcon.ts:28-30` (failing test at `src/lib/lucideIcon.test.ts:45`)
- **Attribution:** Introduced (`git cat-file -e fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077:src/lib/lucideIcon.ts` and `src/lib/lucideIcon.test.ts` confirm neither file existed at merge-base `fbb8c4c`; both were added in `6841987`).
- **Real-world trigger:** Live CI run `52804051446` on HEAD `6841987` failed job `unit (2)` (`ID 163448633187`) with `Error: Test timed out in 5000ms. ❯ src/lib/lucideIcon.test.ts:45:3`, which failed the required `checks` job and blocks PR #107 from merging. In production, `getMarketingPageBySlugFn` runs per-request with no caching and calls `resolveLucideIcon` for every CMS icon on `/` and `/features` (plus scans all 1,914 keys before returning `null` when `displayName` is `undefined`).

**Evidence** — `src/lib/lucideIcon.ts:22-32`:
```ts
export const resolveLucideIcon = async (name: string | null | undefined): Promise<LucideIconShapes | null> => {
  if (!name) return null
  // `hasOwn`, because every object answers to `constructor`. The library also exports things
  // that are not icons, such as `createLucideIcon`, and those have no display name.
  if (!Object.hasOwn(library, name)) return null
  const { displayName } = library[name as keyof typeof library] as { displayName?: string }
  // The first match: `ArrowDown01` is `arrow-down-0-1`, and `arrow-down-01` is its alias.
  const key = (Object.keys(dynamicIconImports) as (keyof typeof dynamicIconImports)[]).find(
    (candidate) => pascalCase(candidate) === displayName,
  )
  return key ? { name: key, node: (await dynamicIconImports[key]()).__iconNode } : null
}
```

**Failure mode** — `resolveLucideIcon` allocates `Object.keys(dynamicIconImports)` (1,914 entries) and runs `pascalCase` regex replacement linearly on every invocation. When `src/lib/lucideIcon.test.ts:45` iterates all 5,730 icon exports of `lucide-react`, that performs roughly 5.5 million regex executions sequentially:
- Measured locally on Apple Silicon: `draws every name the library exports as the library draws it` took 2,851ms out of Vitest's 5,000ms default timeout (`vitest.config.ts` sets no `testTimeout`). Node timing breakdown showed the linear scan alone accounts for 2,494ms (87% of runtime).
- Observed in GitHub Actions `ubuntu-latest` CI run `52804051446` (`unit (2)`, 4 workers sharing the runner): the test exceeded 5,000ms and aborted with `Error: Test timed out in 5000ms. ❯ src/lib/lucideIcon.test.ts:45:3`.
- Replacing the per-call scan with a module-level `Map` built once took 1ms to construct, reduced the 5,730-export lookup + dynamic-import phase from 2,494ms to 18ms warm / 264ms cold, and reduced the full 5,730-export `renderToStaticMarkup` check to 590ms locally with 0 mismatches.

**Recommended fix** — Precompute the `displayName` -> kebab-key index once at module load in `src/lib/lucideIcon.ts`, preserving first-match precedence for alias pairs:

```diff
--- a/src/lib/lucideIcon.ts
+++ b/src/lib/lucideIcon.ts
@@ -5,6 +5,11 @@ import dynamicIconImports from 'lucide-react/dynamicIconImports'
 /** What `createLucideIcon` needs to draw one icon: the library's own name for it, and its shapes. */
 export type LucideIconShapes = { name: string; node: IconNode }
 
 const pascalCase = (key: string) => key.replace(/(?:^|-)(\w)/g, (_match, first: string) => first.toUpperCase())
+const keyByDisplayName = new Map<string, keyof typeof dynamicIconImports>()
+for (const candidate of Object.keys(dynamicIconImports) as (keyof typeof dynamicIconImports)[]) {
+  const displayName = pascalCase(candidate)
+  if (!keyByDisplayName.has(displayName)) keyByDisplayName.set(displayName, candidate)
+}
 
 /**
  * The shapes of the icon an editor picked by name, or null when the name is no icon.
@@ -24,10 +29,7 @@ export const resolveLucideIcon = async (name: string | null | undefined): Promis
   // that are not icons, such as `createLucideIcon`, and those have no display name.
   if (!Object.hasOwn(library, name)) return null
   const { displayName } = library[name as keyof typeof library] as { displayName?: string }
-  // The first match: `ArrowDown01` is `arrow-down-0-1`, and `arrow-down-01` is its alias.
-  const key = (Object.keys(dynamicIconImports) as (keyof typeof dynamicIconImports)[]).find(
-    (candidate) => pascalCase(candidate) === displayName,
-  )
+  const key = displayName ? keyByDisplayName.get(displayName) : undefined
   return key ? { name: key, node: (await dynamicIconImports[key]()).__iconNode } : null
 }
```

**Remediation brief**
- **Design intent:** `src/lib/lucideIcon.ts` is a server-only module dynamically imported inside `getMarketingPageBySlugFn` (`src/functions/marketingPage.functions.ts:81`). It maps any CMS icon string accepted by `lucide-react` (canonical name, alias like `AlertTriangle`, `RssIcon`, `LucideRss`) via the component's `displayName` to its canonical kebab-case key in `lucide-react/dynamicIconImports`, and returns `{ name, node }` for `createLucideIcon` on the client. Four digit-alias pairs in `dynamicIconImports` collide under `pascalCase` (`arrow-down-0-1`/`arrow-down-01`, `arrow-down-1-0`/`arrow-down-10`, `arrow-up-0-1`/`arrow-up-01`, `arrow-up-1-0`/`arrow-up-10`); `createLucideIcon` emits both `lucide-arrow-down-01` and `lucide-arrow-down-0-1` only when given the first (hyphenated) key, so populating `keyByDisplayName` MUST keep the first match (`if (!keyByDisplayName.has(displayName))`) and MUST NOT overwrite with later keys. Keep the existing load-bearing comment about `ArrowDown01` moved beside that `if (!keyByDisplayName.has(displayName))` guard.
- **Full surface:** `src/lib/lucideIcon.ts:8-32`. No other file duplicates this lookup (`git grep` confirms `src/functions/marketingPage.functions.ts:81`, `src/lib/lucideIcon.test.ts:6`, and `src/components/MarketingBlocks.test.tsx:16` are the only callers of `resolveLucideIcon`).
- **Must preserve:**
  - Exact byte-for-byte SVG output for all 5,730 icon exports of `lucide-react`, including first-match canonical kebab keys for `ArrowDown01` (`arrow-down-0-1`), `ArrowDown10` (`arrow-down-1-0`), `ArrowUp01` (`arrow-up-0-1`), and `ArrowUp10` (`arrow-up-1-0`), pinned by `src/lib/lucideIcon.test.ts`.
  - Returning `null` for unknown names, wrong case, empty/null/undefined inputs, prototype properties (`constructor`), and non-icon library exports (`createLucideIcon`, `icons`, `Icon`, `default`, `module.exports`), pinned by `src/lib/lucideIcon.test.ts` and `scripts/gate-pages-render.mjs`.
  - Zero browser-bundle leaks of `lucide-react` or `lucideIcon.ts`, pinned by `scripts/gate-icon-library.mjs` after `pnpm build`.
  - Marketing block rendering parity in `src/components/MarketingBlocks.test.tsx`.
- **Do not touch:** Do not change `scripts/gate-icon-library.mjs`'s `keysOf` loop (runs once in ~0.46s and passes in CI; see Reviewed and Dismissed), and do not weaken or skip the 5,730-export check in `src/lib/lucideIcon.test.ts:45` (its assertions are sound once lookup is O(1)).
- **Proof:**
  - Before fix: `pnpm exec vitest run src/lib/lucideIcon.test.ts --reporter=verbose` takes ~2,851ms locally on `draws every name the library exports as the library draws it` and timed out at 5,000ms in CI run `52804051446` (`unit (2)`).
  - After fix: `pnpm exec vitest run src/lib/lucideIcon.test.ts src/components/MarketingBlocks.test.tsx --reporter=verbose && pnpm typecheck && pnpm lint && pnpm build && node scripts/gate-icon-library.mjs` must pass with `draws every name the library exports as the library draws it` dropping well below 1,000ms locally, and CI `unit (2)` / `checks` green after push.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `scripts/gate-icon-library.mjs` missing an explicit `process.exit(1)` call at EOF (`scripts/gate-icon-library.mjs:66`) - `assert` calls `countFailure()` in `scripts/lib/gate-setup.mjs:25-28`, which sets `process.exitCode = 1`; verified by execution with a leaked `Anchor` icon in a temp copy of `.output/public` (exited with status 1).
- `scripts/gate-icon-library.mjs` sequential `for (const load of Object.values(dynamicIconImports))` loop (`scripts/gate-icon-library.mjs:35-38`) - runs once over 1,914 entries in plain Node ESM without Vitest transforms or React renders; completes in ~0.46s locally and in CI run `52804051446` (`build` job).
- `scripts/gate-icon-library.mjs` regex `import \{([^}]*)\} from ['"]lucide-react['"]` missing multi-line or type imports (`scripts/gate-icon-library.mjs:42`) - `[^}]*` matches across newlines (verified on `ReaderSidebar.tsx` and `sonner.tsx`), `type LucideIcon` resolves to `undefined` and is filtered out, and `git grep` verified all 21 non-test browser `lucide-react` imports under `src/` match cleanly while `src/lib/lucideIcon.ts`'s namespace/type imports stay excluded.
- `scripts/gate-icon-library.mjs` shape-key regex `/\bkey:\s*["'`]([a-z0-9]+)["'`]/g` missing non-alphanumeric keys (`scripts/gate-icon-library.mjs:50`) - probed all 1,914 entries of `lucide-react@0.563.0` `dynamicIconImports`; 0 shape keys fall outside `/^[a-z0-9]+$/`, 0 icons have empty nodes, and 0 `IconNode` attributes are non-strings.
- `src/components/MarketingBlocks.tsx` `useMemo(() => icon && createLucideIcon(icon.name, icon.node), [icon])` (`src/components/MarketingBlocks.tsx:19-22`) - `createLucideIcon` preserves Lucide's exact `lucide-<kebab>` / `lucide-<name>` classes and SVG attributes (`createLucideIcon.js:14-26`), returns `null` cleanly when `icon` is `null`, and `MarketingBlocks-B7sKIfqB.js` stays at 19,358 bytes raw / 5,368 bytes gzip with 0 extra icons bundled.
- `src/functions/marketingPage.functions.ts` bundling `lucideIcon.ts` into the browser or importing `react-dom/server` (`src/functions/marketingPage.functions.ts:4,81`) - top-level import is type-only (`import type { LucideIconShapes }`), runtime `import('@/lib/lucideIcon')` is inside `.handler()`, `react-dom/server` is absent, and `.output/public/` contains 0 references to `resolveLucideIcon` or `dynamicIconImports`.
- `src/lib/lucideIcon.ts` destructuring `const { displayName } = library[name]` crashing on nullish exports (`src/lib/lucideIcon.ts:26`) - probed all 5,735 ESM and 5,733 CJS own properties of `lucide-react@0.563.0`; 0 exports are `null` or `undefined`, and all 5 non-icon exports (`Icon`, `createLucideIcon`, `icons`, `default`, `module.exports`) have `displayName === undefined` and resolve to `null`.
- `src/lib/lucideIcon.test.ts:46` comment claiming `default` and `module.exports` appear because tests load CommonJS - verified against Node ESM/CJS and `.output/server/_ssr/lucideIcon-Br_eQdQN.mjs`: Vitest's CJS-to-ESM namespace interop exposes `default` and `module.exports`, whereas the Rolldown server bundle exports only the ESM symbols.
- Whole-surface CMS icon coverage (`src/collections/MarketingPages.ts`) - audited all 10 block definitions in `MarketingPages.ts` and all callers of `MarketingBlocks` and `getMarketingPageBySlugFn`; only `featureSection` and `capabilityGrid` have icon fields, and all 3 marketing routes (`/`, `/features`, `/$slug`) load through `getMarketingPageBySlugFn`.

## Minor / nits

- `scripts/gate-pages-render.mjs:139-140` checks only that the feature labels for `NoSuchIcon` and `createLucideIcon` appear in the rendered HTML, not that their `<li>` elements contain no `<svg>`. Safe as-is because `src/components/MarketingBlocks.test.tsx:162-170` and `src/lib/lucideIcon.test.ts:30-42` assert `null` resolution and zero `<svg>` elements directly.

## Test quality

Tests added: 17 (`src/lib/lucideIcon.test.ts`: 15, `src/components/MarketingBlocks.test.tsx`: 2) · green against `$BASE`: 1 (audited statically; full base-checkout worktree run not executed per non-Claude reviewer rules) · tautology shapes found: 0 · removal tests found: 0.

- `src/lib/lucideIcon.test.ts` (15 tests): brand-new module absent at `$BASE`; all assertions check real `resolveLucideIcon` output against `lucide-react`'s own components and explicit canonical names (no mocks, no self-computed expectations). Finding 1 tracks the CI timeout on line 45 caused by the O(N) linear scan in `src/lib/lucideIcon.ts`.
- `src/components/MarketingBlocks.test.tsx:149-160` (`is drawn from its shapes as the library draws it, in both blocks that take one`): red at `$BASE` (prop changed from `string` to `LucideIconShapes | null` and `$BASE` renders no `<svg>` for an object); compares rendered HTML directly against `lucide-react`'s `<AlertTriangle size={20} />`.
- `src/components/MarketingBlocks.test.tsx:162-170` (`is left out when the name resolved to nothing, and the text beside it stays`): passes at `$BASE` because `icon: null` already rendered nothing before this refactor, but is not vacuous or a removal test — it pins issue `#100`'s preservation requirement and goes red if `Icon` drops its `icon &&` null guard. Keep as-is.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `node scripts/gate-icon-library.mjs`, `node scripts/gate-emdash-oracle.mjs`, and `actionlint` pass, and CI run `52804051446` passed `typecheck`, `lint`, `unit (1)`, `build`, `app`, and `request (1..3)`. However, CI `unit (2)` failed on `src/lib/lucideIcon.test.ts:45` (5,000ms timeout) and failed the required `checks` job; Finding 1 must be fixed and CI re-verified green before merging PR #107.
- **Commit hygiene:** Working tree had 0 uncommitted files at review start; commit this review doc (`docs/reviews/riverbed-100/pre-pr-review-1.md`) with `riverbed#100 pre-PR review 1` if keeping it on the branch, and remediate Finding 1 in its own commit.
- **Likely reviewer asks:** Confirm `unit (2)` and `checks` are green in CI after indexing `dynamicIconImports` in `src/lib/lucideIcon.ts`.

## Verdict

**Not ready to merge as-is.** One Confirmed **MEDIUM** defect (0 CRITICAL, 0 HIGH, 1 MEDIUM, 0 LOW) blocks the gate: `src/lib/lucideIcon.ts:28-30` scans all 1,914 `dynamicIconImports` keys with a regex on every lookup, which timed out `src/lib/lucideIcon.test.ts:45` in live CI run `52804051446` (`unit (2)` / `checks`). Fix Finding 1 via `/pr-review-remediate docs/reviews/riverbed-100/pre-pr-review-1.md` and confirm CI is green before merging.

## Remediation: 2026-12-30

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `d980994` riverbed#100 pre-PR review 1 finding 1: every icon lookup scanned all 1,914 icon keys | red: `pnpm exec vitest run src/lib/lucideIcon.test.ts --testTimeout=1500` timed out in the 5,730-export test. After: 585 to 996 ms in 10 timed runs, against 2,459 to 3,651 ms in 6 timed runs of the old code, all on a laptop with a load average of 25 to 31 | 0 new (the `ArrowDown01` comment moved with its code, as the brief asks) | proved by execution, no agent |

- **One slow run:** the first run after the fix hit the 1,500 ms limit at 1,508 ms. The 10 timed runs after it did not repeat that. A likely reason, not measured: other work on the machine. The real limit is 5,000 ms.
- **No new test:** the 5,730-export test is the one that failed in CI, so it is the failing test. The 1,500 ms limit was a flag on the command and is not in the repo.
- **First match kept:** with the `has` guard removed, two tests in `src/lib/lucideIcon.test.ts` failed (the `ArrowDown01` case and the 5,730-export test).
- **Checks after the fix:** `pnpm exec vitest run` (168 files, 2,367 tests), `pnpm typecheck`, `pnpm lint`, `pnpm build` and `node scripts/gate-icon-library.mjs` all pass.
- **Not checked:** CI on the new head, because the branch is not pushed.
