# Pre-PR review: riverbed#100 Send only the icons a page uses (adversarial)

**Branch:** `riverbed-100-icons` vs `origin/main` (merge-base `fbb8c4c` Merge pull request #97 from nick-vogel/riverbed-96-staging-build)
**Reviewed at:** HEAD `c8e107e` (riverbed#100 pre-PR review 2), clean working tree, 10 files total (+444 / −18; 8 non-review files)
**Reviewed against:** `nick-vogel/riverbed#100`, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-30
**Reviewer:** Gemini Neon (High), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: production icon gate on branch head | `node scripts/gate-icon-library.mjs` against `.output/public` | PASS (49 of 1,668 named icons found across 127 files, 0 extra, exit 0) |
| Setup: typecheck | `pnpm typecheck` (`tsc --noEmit`) | PASS (exit 0) |
| Setup: lint | `pnpm lint` (`eslint .`) | PASS (exit 0) |
| Setup: unit test suite | `pnpm exec vitest run` | PASS (168 files, 2,367 tests) |
| Attack 1: `resolveLucideIcon` edge and non-icon inputs (built ESM + Vitest CJS) | Executed 26 edge inputs and all non-icon own properties (`default`, `module.exports`, `__esModule`, `createLucideIcon`, `icons`, `Icon`, `constructor`, `__proto__`, `Symbol.toStringTag`, non-strings, unicode, 100 KB string) against `.output/server/_ssr/lucideIcon-CQa2qgRM.mjs` and via narrowed Vitest config | held |
| Attack 2: built server bundle parity across all 5,730 `lucide-react` exports | Executed `.output/server/_ssr/lucideIcon-CQa2qgRM.mjs` for every icon export in `lucide-react`, JSON-round-tripped each `{ name, node }`, and compared `renderToStaticMarkup(createLucideIcon(...))` against `lucide-react`'s own component | held |
| Attack 3: `MarketingBlocks` SSR, hydration, and re-render transitions | Executed `renderToString` + `hydrateRoot` in jsdom across `featureSection` and `capabilityGrid` with JSON-round-tripped canonical, alias (`AlertTriangle`), digit (`ArrowDown01`), and `null` icons, plus `rerender` transitions | held |
| Attack 4: `gate-icon-library.mjs` leak detection and failure paths | Executed `scripts/gate-icon-library.mjs` in a temp copy against (a) `.output/public` with an unimported icon (`flame.js`) injected, (b) empty `.output/public/assets`, and (c) missing `.output/public` | held |
| Attack 5: `gate-icon-library.mjs` regex coverage and key collisions against `.output/public` | Scanned all 1,668 `lucide-react` icons for key format and empty nodes, verified every `lucide-react` import in `src/` against the gate's parser, and checked all 29 non-expected `key:` matches in `.output/public` against all Lucide keys | held |
| Attack 6: concurrent `resolveLucideIcon` calls on the built server module | Fired 114 concurrent `Promise.all` lookups mixing aliases (`AlertTriangle`, `TriangleAlert`, `LucideAlertTriangle`, `AlertTriangleIcon`), invalid names, `null`, and seeded/digit icons against `.output/server/_ssr/lucideIcon-CQa2qgRM.mjs` | held |
| Attack 7: `dynamicIconImports` chunk resolution for every canonical key in `.output/server` | Verified all 5,730 export lookups load their `.output/server/_ssr/*.mjs` dynamic chunk with non-empty `__iconNode` and 0 `ERR_MODULE_NOT_FOUND` errors | held |
| Attack 8: `pascalCase` collision ordering in `keyByDisplayName` | Enumerated all 1,914 keys of `lucide-react/dynamicIconImports` for `pascalCase` collisions and verified every colliding icon matches `lucide-react` markup | held |
| Attack 9: server-function constraint and caller contract (`react-dom/server` absence & `RenderedBlock` callers) | Inspected built `.output/server/_ssr/marketingPage.functions-*.mjs` and `lucideIcon-CQa2qgRM.mjs` for `react-dom/server`, and grepped all callers of `MarketingBlocks`, `getMarketingPageBySlugFn`, and `RenderedBlock` | cleared |
| Attack 10: browser bundle isolation and named-import promise | Inspected `.output/public/assets/MarketingBlocks-B7sKIfqB.js` (18.9 KB raw), scanned all `.output/public/**/*.js` for `lucideIcon.ts` symbols, and verified the 5 fixed named imports in `src/components/MarketingBlocks.tsx` | held |
| Attack 11: `scripts/gate-pages-render.mjs` live SSR run and assertion strength | Checked `MarketingLayout.tsx` vs `gate-pages-render.mjs` assertions; did not run the gate live against a server/MongoDB | not run |

**Overall:** No breaks were proven across 10 executed attacks (plus 1 cleared by source and build inspection and 1 not run because it requires a live dev server and MongoDB). Every one of the 5,730 `lucide-react` exports resolves through the built server chunk and renders byte-identical SVG markup after JSON round-tripping and React hydration, `MarketingBlocks` ships at 18.9 KB raw with no server lookup code in `.output/public`, and `scripts/gate-icon-library.mjs` fails with exit code 1 when an unimported icon or empty/missing build output is introduced. The branch is ready to merge with no blockers.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: Attack 1 (`resolveLucideIcon` edge and non-icon inputs) — ran 26 edge inputs and all non-icon own keys (`default`, `module.exports`, `__esModule`, `createLucideIcon`, `icons`, `Icon`, `constructor`, `__proto__`, `toString`, `Symbol.toStringTag`, non-strings, whitespace, unicode, 100 KB string) against `.output/server/_ssr/lucideIcon-CQa2qgRM.mjs` in Node ESM and against `src/lib/lucideIcon.ts` in Vitest CJS; 0 throws and every case returned `null`.
- held: Attack 2 (built server bundle parity across all exports) — ran `.output/server/_ssr/lucideIcon-CQa2qgRM.mjs` over all 5,730 ESM icon exports, JSON-round-tripped each `{ name, node }`, and compared `renderToStaticMarkup(createLucideIcon(...))` against `lucide-react`'s own component; 0 mismatches and 0 serialization diffs.
- held: Attack 3 (`MarketingBlocks` SSR, hydration, and re-render transitions) — ran `renderToString` + `hydrateRoot` in jsdom across `featureSection` and `capabilityGrid` with JSON-serialized `Rss`, `AlertTriangle`, `ArrowDown01`, and `null` icons plus `rerender` transitions; 0 React console errors, byte-identical `<svg>` markup, and clean DOM updates on transitions.
- held: Attack 4 (`gate-icon-library.mjs` leak and failure-path mutation test) — ran `scripts/gate-icon-library.mjs` in a temporary directory against `.output/public` with `node_modules/lucide-react/dist/esm/icons/flame.js` injected (`FAIL: no other icon is in the browser files (1 are, such as Flame)`, exit 1), with empty `.output/public/assets` (exit 1), and with `.output/public` removed (`PreconditionFailed`, exit 1).
- held: Attack 5 (`gate-icon-library.mjs` regex coverage and key collisions) — ran a Node script over all 1,668 `lucide-react` icons, every non-test `src/**/*.ts(x)` file, and `.output/public/**/*.js`; 0 empty `__iconNode` entries, 0 keys outside `[a-z0-9]+`, 0 missed named-import specifiers in `src/`, 0 quoted `"key":"..."` occurrences in `.output/public`, and 0 of the 29 non-expected `key:` matches in `.output/public` belong to any Lucide icon.
- held: Attack 6 (concurrent `resolveLucideIcon` lookups) — ran 114 parallel `Promise.all` calls on `.output/server/_ssr/lucideIcon-CQa2qgRM.mjs` mixing 4 spellings of `TriangleAlert`, invalid names, `null`, and seeded/digit icons; 0 mismatches and 0 rejections.
- held: Attack 7 (dynamic chunk resolution in `.output/server`) — verified in the exhaustive 5,730-export run against `.output/server/_ssr/lucideIcon-CQa2qgRM.mjs` that every canonical key resolves its dynamic `.mjs` chunk with a non-empty `__iconNode` array and 0 missing-module errors.
- held: Attack 8 (`pascalCase` collision ordering in `keyByDisplayName`) — enumerated all 1,914 `dynamicIconImports` keys; only 4 pairs collide (`ArrowDown01`, `ArrowDown10`, `ArrowUp01`, `ArrowUp10`), and keeping the first match (`arrow-down-0-1`, etc.) produced byte-identical markup for all 4 in Attack 2.
- cleared: Attack 9 (`react-dom/server` constraint and `RenderedBlock` caller contract) — `src/functions/marketingPage.functions.ts:78-161` and its built server chunks (`.output/server/_ssr/marketingPage.functions-*.mjs`, `.output/server/_ssr/lucideIcon-CQa2qgRM.mjs`) contain no `react-dom/server` import, and `git grep` confirmed every caller (`src/app/_frontend/index.tsx:62`, `src/app/_frontend/features.tsx:36`, `src/app/_frontend/$slug.tsx:33`, `src/components/MarketingBlocks.test.tsx:148-169`) passes `RenderedBlock` values through `tsc --noEmit` with zero errors.
- held: Attack 10 (browser bundle isolation and named-import promise) — inspected `.output/public/assets/MarketingBlocks-B7sKIfqB.js` (18.9 KB raw, containing only `createLucideIcon` plus the 5 named fixed icons from `src/components/MarketingBlocks.tsx:1`) and verified 0 files under `.output/public` reference `resolveLucideIcon`, `keyByDisplayName`, or `dynamicIconImports`.
- not run: Attack 11 (live `scripts/gate-pages-render.mjs` SSR run) — requires a running dev server and MongoDB, which this adversarial pass does not start; code inspection confirmed `MarketingLayout.tsx:514` already renders `<Rss />` in the footer, while the new `AlertTriangle` (`lucide-triangle-alert`) assertion in `scripts/gate-pages-render.mjs:138` is absent from `MarketingLayout.tsx` and therefore exercises `featureSection` icon resolution specifically.

## Verdict

Every executed attack held.

No proven break. Ready to merge with no blockers and no follow-up items.
