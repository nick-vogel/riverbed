# Pre-PR review: riverbed#98 Admin stylesheet delays first paint on every public page

**Branch:** `riverbed-98-admin-css` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, `Merge pull request #97 from nick-vogel/riverbed-96-staging-build`)
**Reviewed at:** HEAD `ea4d772977b261af02036537c4c2f1d7f5460ca5` (`riverbed#98 Load the admin stylesheet on /admin only`), clean working tree (0 uncommitted files, 0 untracked files at review start), 10 files total, +317 / -36
**Reviewed against:** issue `nick-vogel/riverbed#98` ("The admin stylesheet delays first paint on every public page"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rules (`comments-must-be-load-bearing`, `tests-can-go-red`, `tests-state-a-rule`, `whole-surface-of-a-change`, `nearest-in-repo-precedent`, `leave-the-code-better`, `measured-claims`, `test-every-fallback-path`, `card-is-one-link`). No prior `pre-pr-review-*.md` docs exist for `#98` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck & typed lint | `pnpm typecheck` (`tsc --noEmit`) and `pnpm lint` (`eslint .`) | Pass (both exit 0) |
| Full unit test suite | `pnpm exec vitest run` | Pass (168 test files, 2,352 tests passed; includes `src/lib/adminFonts.test.ts`, `src/lib/frontendBase.test.ts`, and `scripts/lib/gate-suites.test.mjs`) |
| Workflow lint | `actionlint -verbose .github/workflows/ci.yml` (`actionlint` 1.7.12) | Pass (0 parse errors, 0 lint errors) |
| Build-job CI gates (on existing `.output/` build) | `node scripts/gate-public-css.mjs`, `node scripts/gate-video-shared-fixture.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-emdash-oracle.mjs` | Pass (all 4 exit 0; `gate-public-css.mjs` gap recorded as Confirmed Issue 1) |
| Live CI run on HEAD `ea4d772` | `gh run view 52804467390 --repo nick-vogel/riverbed` | Pass (all 10 jobs green: `build`, `typecheck`, `lint`, `unit (1..2)`, `app`, `request (1..3)`, `checks`) |
| Static CSS parity & built-asset audit | PostCSS comparison of bare selectors, `@layer` blocks, custom properties, and frontend class/variable references across `.output/public/assets/*.css`, `forms.css`, `@payloadcms/ui/dist/styles.css`, `payload-foundation.css`, `payload-overrides.css`, and `frontend-base.css`; gzip sizes measured | Pass (`frontend-base-Dvv6mxW1.css` is 34,919 B raw / 6,122 B gzipped; 3 admin sheets combined are 415,424 B raw / 58,508 B gzipped; zero bare rules, classes, or custom properties used by `_frontend`, `components`, or `providers` were dropped; zero unresolved `@import`s) |
| Client-side shell swap (`MarketingHtml` -> `PayloadAdminShell`) | Standalone React 19 (`react-dom@19.3.1`) + jsdom harness mirroring `withPayloadRoot` + TanStack Router `Asset` (`precedence="default"`) | Pass (`payload-foundation.css`, `app.css`, and `payload-overrides.css` are inserted into `<head>` in exact order on client-side transition to `/admin`; all built admin CSS lives in `@layer payload-default`, none in `@layer payload`) |
| Finding 1 repro (`scripts/gate-public-css.mjs`) | `node docs/reviews/riverbed-98/repro/gate-public-css-head-links.mjs` | Confirmed RED (exits 1: `gate-public-css.mjs` prints `PASS` even when `frontend-base-*.css` contains `payload-ui-barrel-sentinel`) |
| Finding 2 repro (`src/lib/frontendBase.test.ts`) | `node docs/reviews/riverbed-98/repro/frontend-base-layer-name.mjs` | Confirmed RED (exits 1: `frontendBase.test.ts` passes even when `@layer payload-default` is renamed to `@layer wrong-unlisted-layer`) |
| Phase 4.5 Tautology audit (base-checkout oracle) | Full base-checkout run not run (non-Claude mode: no `git worktree add`). Verified against `git show fbb8c4c:<path>` and isolated temp-dir mutation checks | Static base verification passed (`adminFonts.test.ts` returns `[]` against `$BASE:src/app/_payload.tsx` which has no `head()`; `frontendBase.test.ts` fails against absent/empty `src/frontend-base.css`; no removal tests). Layer-name blind spot recorded as Confirmed Issue 2 |
| Live browser gates (`gate-admin-fonts.mjs`, `gate:site`, computed-style & first-paint timings) | Not run locally | Requires running dev/prod server, MongoDB, Mailpit, and Playwright browser; do not start local infrastructure per Phase 3. Issue `#98` also requires PR evidence (production build, first paint before/after, computed-style comparison) and a staging check before live deploy |

**Overall:** The CSS split itself is sound: `/admin` links `payload-foundation.css`, `@payloadcms/ui/css/app.css`, and `payload-overrides.css` in the original order via `/_payload`'s `head()`, public routes and the reader load `src/frontend-base.css` (34.9 KB raw, 6.1 KB gzipped) plus `globals.css` via `/_frontend`'s `head()`, `tsrStartManifest()` confirms zero admin CSS remains in `__root__` or `/_frontend*`, and static CSS parity across all frontend components holds. However, the new CI gate (`scripts/gate-public-css.mjs`) only reads `tsrStartManifest().routes[id].css`, which is empty for all 12 public routes at HEAD, and never checks the `?url` stylesheets linked from public route `head()` (`frontend-base-*.css`, `globals-*.css`), allowing an admin stylesheet pulled in via `@import` or `?url` to pass CI silently (MEDIUM). One LOW test-guard gap was also confirmed in `src/lib/frontendBase.test.ts`. Fix Finding 1 before opening/merging the PR.

## Confirmed Issues

### 1. `gate-public-css.mjs` never checks stylesheets linked by public route `head()`, leaving a silent bypass — MEDIUM
- **Location:** `scripts/gate-public-css.mjs:38-59`
- **Attribution:** introduced — `scripts/gate-public-css.mjs` is newly added in `ea4d772977b261af02036537c4c2f1d7f5460ca5` (`riverbed#98 Load the admin stylesheet on /admin only`), absent at `$BASE` `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077` (`git show "$BASE":scripts/gate-public-css.mjs` fails).
- **Real-world trigger:** A developer tries to avoid duplicating Payload's `app.css` rules by adding `@import '@payloadcms/ui/css/app.css';` into `src/frontend-base.css` or `src/globals.css`, or links `@payloadcms/ui/css/app.css?url` from `src/app/_frontend.tsx` or `src/app/__root.tsx`'s `head()`. Every public page then blocks first paint on the 378 KB admin stylesheet again while CI's `Admin stylesheet stays off the public pages` step exits 0 and prints `ok: /_frontend loads no admin sheet`.

**Evidence** — `scripts/gate-public-css.mjs:48-59`:
```js
const publicRoutes = Object.keys(routes).filter((id) => id === '__root__' || id.startsWith('/_frontend'))
assert(
  publicRoutes.includes('__root__') && publicRoutes.includes('/_frontend/reader'),
  `the manifest names the public routes (${publicRoutes.length})`,
)

for (const id of publicRoutes) {
  const css = (routes[id].css ?? []).map((link) => (typeof link === 'string' ? link : link.href))
  const admin = css.filter((href) => readFileSync(join(PUBLIC, href), 'utf8').includes(ADMIN_MARK))
  assert(admin.length === 0, `${id} loads no admin sheet${admin.length ? ` (got ${admin.join(', ')})` : ''}`)
}
```

**Failure mode** — TanStack Start's `tsrStartManifest().routes[id].css` only records CSS collected from Vite's static side-effect import graph; it does not include `?url` stylesheets returned from a route's `head()` (`src/app/_frontend.tsx:20-25`). On the current build (`.output/server/_tanstack-start-manifest_v-CLpofyyN.mjs`), `routes[id].css` is `undefined` for all 12 `publicRoutes`, so the loop reads zero CSS files while printing 12 `ok: ... loads no admin sheet` lines. Running `node docs/reviews/riverbed-98/repro/gate-public-css-head-links.mjs` poisons an isolated copy of `.output/public/assets/frontend-base-*.css` (the sheet `/_frontend`'s `head()` actually links) with `[data-test=payload-ui-barrel-sentinel]` and runs `gate-public-css.mjs`: the gate detects `frontend-base-*.css` in `sheetsWithMark`, then still prints `ok: /_frontend loads no admin sheet` and exits 0 (`gate-public-css: PASS`).

**Recommended fix** — Also load `getRouter()` from the built SSR router bundle (`.output/server/_ssr/router-*.mjs`, which requires no server, database, or env vars), evaluate each public route's `head()` stylesheet links alongside `routes[id].css`, and assert a positive control that at least one public `head()` stylesheet was actually inspected:
```diff
--- a/scripts/gate-public-css.mjs
+++ b/scripts/gate-public-css.mjs
@@ -26,6 +26,7 @@ const assert = (cond, m) => {
 }
 
 const SERVER = join(REPO_ROOT, '.output', 'server')
+const SSR = join(SERVER, '_ssr')
 const PUBLIC = join(REPO_ROOT, '.output', 'public')
 const manifestFile = existsSync(SERVER)
   ? readdirSync(SERVER).find((f) => /^_tanstack-start-manifest.*\.mjs$/.test(f))
@@ -34,8 +35,16 @@ if (!manifestFile) {
   console.error(`gate-public-css: no start manifest in ${SERVER}. Run pnpm build first.`)
   process.exit(1)
 }
+const routerFile = existsSync(SSR)
+  ? readdirSync(SSR).find((f) => /^router-.*\.mjs$/.test(f))
+  : undefined
+if (!routerFile) {
+  console.error(`gate-public-css: no SSR router bundle in ${SSR}. Run pnpm build first.`)
+  process.exit(1)
+}
 
 const { routes } = (await import(pathToFileURL(join(SERVER, manifestFile)).href)).tsrStartManifest()
+const { getRouter } = await import(pathToFileURL(join(SSR, routerFile)).href)
+const router = getRouter()
 
 // A selector only Payload's component bundle has. Payload ships it to prove that the
 // bundle loaded, so it is on no page that did not load the admin sheet.
@@ -52,11 +61,20 @@ assert(
   `the manifest names the public routes (${publicRoutes.length})`,
 )
 
+let checkedHeadSheets = 0
 for (const id of publicRoutes) {
-  const css = (routes[id].css ?? []).map((link) => (typeof link === 'string' ? link : link.href))
+  const manifestCss = (routes[id].css ?? []).map((link) => (typeof link === 'string' ? link : link.href))
+  const head = await router.routesById[id]?.options?.head?.({ loaderData: undefined, params: {} })
+  const headCss = (head?.links ?? [])
+    .filter((link) => link?.rel === 'stylesheet' && typeof link.href === 'string' && !/^https?:\/\//.test(link.href))
+    .map((link) => link.href.split('?')[0])
+  checkedHeadSheets += headCss.length
+  const css = [...new Set([...manifestCss, ...headCss])]
   const admin = css.filter((href) => readFileSync(join(PUBLIC, href), 'utf8').includes(ADMIN_MARK))
   assert(admin.length === 0, `${id} loads no admin sheet${admin.length ? ` (got ${admin.join(', ')})` : ''}`)
 }
 
+assert(checkedHeadSheets > 0, `checked ${checkedHeadSheets} stylesheet(s) linked from public route heads`)
+
 console.log(failures === 0 ? '\ngate-public-css: PASS' : `\ngate-public-css: ${failures} FAILURE(S)`)
 process.exit(failures === 0 ? 0 : 1)
```

**Remediation brief**
- **Design intent:** `scripts/gate-public-css.mjs` runs in CI's `build` job immediately after `pnpm build` (no server, database, env vars, or browser) and must fail whenever Payload's admin component CSS (`payload-ui-barrel-sentinel`) reaches any public route (`__root__` or `/_frontend*`) through either delivery channel: Vite side-effect CSS imports in `tsrStartManifest().routes[id].css` OR `?url` stylesheets returned by `Route.options.head()` (including stylesheets `@import`ed into `frontend-base.css` or `globals.css`). External `http(s)://` links are skipped rather than looked up on disk, missing local assets still throw `ENOENT` loudly, and a positive control (`checkedHeadSheets > 0`) prevents a TanStack Start router-shape change from silently skipping head inspection. Also update the header comment at `scripts/gate-public-css.mjs:9-10` and `.github/workflows/ci.yml:182-183` so they reflect checking both the start manifest and public route `head()` links.
- **Full surface:**
  - `scripts/gate-public-css.mjs:9-10,28-62` (add SSR router `head()` link inspection, missing-router guard, positive control, and update header comment)
  - `.github/workflows/ci.yml:182-183` (keep CI step comment accurate beside `node scripts/gate-public-css.mjs`)
- **Must preserve:**
  - Catching side-effect CSS imports placed in `routes[id].css` by Vite/TanStack Start (the original `#98` failure mode).
  - Running with zero env vars, no server, no Mongo, and no browser inside CI's `build` job (`pnpm build` followed by `node scripts/gate-public-css.mjs`).
  - Gate registration in `scripts/lib/gate-suites.test.mjs` (`pnpm exec vitest run scripts/lib/gate-suites.test.mjs`): do not introduce strings matching `READER_SOURCE`, `NAVIGATES`, or `SIGNS_IN_TO_READER` in `scripts/gate-public-css.mjs`.
  - Clean em-dash oracle (`node scripts/gate-emdash-oracle.mjs`).
- **Do not touch:** `src/app/_payload.tsx` and `src/app/_frontend.tsx` link wiring (see Reviewed and Dismissed).
- **Proof:**
  - Red before fix, green after fix: `node docs/reviews/riverbed-98/repro/gate-public-css-head-links.mjs`
  - Clean build pass after fix: `node scripts/gate-public-css.mjs`
  - Gate suite membership: `pnpm exec vitest run scripts/lib/gate-suites.test.mjs`

### 2. `frontendBase.test.ts` `layerRules()` ignores the `@layer` name and drops extra `@layer payload-default` blocks — LOW
- **Location:** `src/lib/frontendBase.test.ts:15-23`
- **Attribution:** introduced — `src/lib/frontendBase.test.ts` is newly added in `ea4d772977b261af02036537c4c2f1d7f5460ca5` (`riverbed#98 Load the admin stylesheet on /admin only`), absent at `$BASE` `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`.
- **Real-world trigger:** No current runtime defect (capped at LOW: `src/frontend-base.css` currently uses `@layer payload-default` and installed `@payloadcms/ui@4.0.0-beta.15` `app.css` has a single `@layer payload-default` block). Triggered on a future `@payloadcms/ui` upgrade that splits `app.css`'s global rules across two `@layer payload-default` blocks or moves them into `@layer payload`, or a typo in `src/frontend-base.css`'s `@layer` name (an unlisted layer outranks `@layer tailwind` in CSS Cascade Level 5 and breaks public-page Tailwind utilities).

**Evidence** — `src/lib/frontendBase.test.ts:15-23`:
```ts
/** Every rule inside `@layer payload-default`, one entry per rule, whitespace collapsed. */
const layerRules = (sheet: Root) => {
  const layer = sheet.nodes.find(
    (node): node is AtRule => node.type === 'atrule' && node.name === 'layer' && Boolean(node.nodes),
  )
  return (layer?.nodes ?? [])
    .filter((node) => node.type !== 'comment')
    .map((node) => node.toString().replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' '))
}
```

**Failure mode** — `layerRules` never checks `node.params` and stops at the first `@layer` at-rule with a body. Executing `node docs/reviews/riverbed-98/repro/frontend-base-layer-name.mjs` renames `@layer payload-default {` in an isolated copy of `src/frontend-base.css` to `@layer wrong-unlisted-layer {` and runs `vitest` on `src/lib/frontendBase.test.ts`: both tests pass (exit 0). Likewise, appending a second `@layer payload-default { h1 { color: red; } }` block to `app.css` leaves `layerRules(payload)` unchanged at 12 rules so the drift check passes green.

**Recommended fix** — Filter to every `@layer payload-default` block by checking `node.params.trim() === 'payload-default'` and flattening all matching blocks:
```diff
--- a/src/lib/frontendBase.test.ts
+++ b/src/lib/frontendBase.test.ts
@@ -13,12 +13,16 @@ const parse = (file: string) => postcss.parse(readFileSync(path.join(root, file)
 const base = parse('src/frontend-base.css')
 
 /** Every rule inside `@layer payload-default`, one entry per rule, whitespace collapsed. */
-const layerRules = (sheet: Root) => {
-  const layer = sheet.nodes.find(
-    (node): node is AtRule => node.type === 'atrule' && node.name === 'layer' && Boolean(node.nodes),
-  )
-  return (layer?.nodes ?? [])
+const layerRules = (sheet: Root) =>
+  sheet.nodes
+    .filter(
+      (node): node is AtRule =>
+        node.type === 'atrule' &&
+        node.name === 'layer' &&
+        node.params.trim() === 'payload-default' &&
+        Boolean(node.nodes),
+    )
+    .flatMap((layer) => layer.nodes ?? [])
     .filter((node) => node.type !== 'comment')
     .map((node) => node.toString().replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' '))
-}
```

**Remediation brief**
- **Design intent:** `src/lib/frontendBase.test.ts` guards against drift between the copied global rules in `src/frontend-base.css` and `node_modules/@payloadcms/ui/dist/css/app.css`. Checking `node.params.trim() === 'payload-default'` across all matching `@layer` blocks ensures both files keep those rules in the exact `payload-default` cascade layer (below `@layer tailwind` in `src/app/__root.tsx:72`) and catches a Payload upgrade that splits global rules across multiple blocks or renames the layer (which trips `expect(payload.length).toBeGreaterThan(5)`).
- **Full surface:** `src/lib/frontendBase.test.ts:16-23` only (no other callers of `layerRules`).
- **Must preserve:** Both existing tests in `src/lib/frontendBase.test.ts` (`pnpm exec vitest run src/lib/frontendBase.test.ts`) passing on the current `src/frontend-base.css` and installed `@payloadcms/ui@4.0.0-beta.15`.
- **Do not touch:** `fontTokens()` in `src/lib/frontendBase.test.ts:25-31` and `src/frontend-base.css` itself (verified byte-equivalent to `app.css`'s 12 `@layer payload-default` rules).
- **Proof:**
  - Red before fix, green after fix: `node docs/reviews/riverbed-98/repro/frontend-base-layer-name.mjs`
  - Unit suite pass after fix: `pnpm exec vitest run src/lib/frontendBase.test.ts`

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Spreading `...payloadLayoutRoute(...)` with a custom `head()` in `src/app/_payload.tsx:12-25` — inspected `node_modules/@payloadcms/tanstack-start/dist/adapters/layout/index.js:88-105`; `payloadLayoutRoute` returns only `{ component, loader }` and no `head`, so adding `head` clobbers nothing, and `payloadAdminIndexRoute`/`payloadAdminSplatRoute` (`dist/adapters/views/index.js:43`) keep their own child `head` for page metadata.
- Admin sheet cascade order and delivery on direct load and client-side move from a public page (`src/app/_payload.tsx:6-24`, `src/app/__root.tsx:72`) — TanStack Router's `Asset` (`node_modules/@tanstack/react-router/dist/esm/Asset.js:27-32`) assigns `precedence="default"` to `<link rel="stylesheet">`; React 19 + jsdom shell-swap repro confirmed `payload-foundation.css`, `app.css`, and `payload-overrides.css` are inserted into `<head>` in exact order when `withPayloadRoot` switches from `MarketingHtml` to `PayloadAdminShell`. Although React 19 retains `MarketingHtml`'s `<style href="frontend-layer-order">` (`payload` before `payload-default`, pre-existing at `$BASE`) in `<head>` on a client-side transition, scanning all 15 built CSS assets in `.output/public/assets/*.css` confirmed zero rules live inside `@layer payload { ... }` (every admin rule is in `@layer payload-default`), and the app has no `<Link>` to `/admin` anyway.
- Missing CSS rules on public pages from dropping `forms.css`, `@payloadcms/ui/dist/styles.css`, and `payload-overrides.css` (`src/frontend-base.css`, `src/app/_frontend.tsx`) — PostCSS audit across all files in `src/app/_frontend/`, `src/components/`, `src/providers/`, and `src/globals.css` confirmed zero rules from `forms.css`, zero classes or custom properties unique to `styles.css` (the only non-sentinel bare rules outside `frontend-base.css` are `:focus-visible` which `app.css` already overrode and is copied in `frontend-base.css`, `[data-payload-modal-slug]`, `--field-label-letter-spacing`, and `--diff-*`), and zero `.nav__link` uses outside `/admin`; `@font-face` for Geist Sans/Mono stays in `src/globals.css`.
- Duplicate ~400 KB admin CSS asset `Field-NTBVKTM3-ZFMpGnZ1.css` in `.output/public/assets/` — referenced only by `.output/public/assets/importMap-*.js` (lazy Payload admin chunk), absent from `__root__` and `/_frontend*` preloads and manifests.
- `scripts/gate-public-css.mjs` home in `scripts/lib/gate-suites.mjs` — `gatesRunBy(workflow)` recognizes `run: node scripts/gate-public-css.mjs` in `.github/workflows/ci.yml:185`, and `scripts/lib/gate-suites.test.mjs` (29/29) passes.
- Measured numbers and claims in `docs/payload-v4-feedback.md:1424-1448` (entry 26) — verified against `package.json` (`4.0.0-beta.15`, `1.169.2`, Vite 8), `node_modules/@payloadcms/ui/package.json` `exports` (`./css`, `./css/app.css`, `./css/tokens`, `./styles.css`; `preflight.css` absent), and the built `.output/` assets (415,424 B raw / 58,508 B gzipped combined across the 3 admin sheets; `routes.__root__.css` matches `tsrStartManifest()`).
- Added comments across all changed files (`comments-must-be-load-bearing`) and `void` / `eslint-disable` / em-dash rules — filtered diff check found zero added `void`, `eslint-disable`, or em-dashes; added comments in `ci.yml`, `src/app/__root.tsx`, `src/app/_frontend.tsx`, `src/app/_payload.tsx`, `src/frontend-base.css`, `src/payload-overrides.css`, and `src/lib/adminFonts.test.ts` explain non-obvious constraints or rejected alternatives.

## Minor / nits

- `src/lib/frontendBase.test.ts` pins the contents of `src/frontend-base.css` but does not assert that `src/app/_frontend.tsx` links it from `head()`. Once Finding 1's fix lands in `scripts/gate-public-css.mjs` (`checkedHeadSheets > 0`), `/_frontend`'s `head()` links are exercised against the production build in CI; optionally asserting `frontend-base.css` in a route-head unit test mirroring `src/lib/adminFonts.test.ts` would also catch accidental removal in `vitest`.

## Test quality

- Tests added/modified: 2 files (`src/lib/adminFonts.test.ts` modified 1 test; `src/lib/frontendBase.test.ts` added 2 tests) · green against `$BASE`: 0 (base-checkout worktree run not run per non-Claude mode; verified by reading `$BASE` via `git show fbb8c4c:<path>` that `adminFonts.test.ts` returns `[]` on `$BASE:src/app/_payload.tsx` and `frontendBase.test.ts` fails on absent/empty `src/frontend-base.css`) · removal tests: 0 · tautology/coverage gaps found: 1 (`layerRules()` in `src/lib/frontendBase.test.ts` ignores the `@layer` name and extra blocks — Confirmed Issue 2; plus `scripts/gate-public-css.mjs` blind spot on `?url` `head()` stylesheets — Confirmed Issue 1).

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (168 files, 2,352 tests), `actionlint`, all build-job gates, and GitHub Actions CI run `52804467390` on HEAD `ea4d772` all pass. Re-run `pnpm build` and `node scripts/gate-public-css.mjs` after remediating Finding 1.
- **Commit hygiene:** Only commit the branch's code changes (and this review doc if keeping it on the branch); leave `.output/` untracked/gitignored as usual.
- **Likely reviewer asks:** Issue `#98` explicitly requires the PR description to show a production build, first-paint before and after, and a computed-style comparison across public pages, the reader, the account page, and `/admin` in both themes at phone and desktop width, and requires checking `/admin` on staging before shipping to production.

## Verdict

**Not ready.** One Confirmed MEDIUM defect blocks the PR:

- **Gate (must fix before PR / merge):** Finding 1 (`scripts/gate-public-css.mjs` must inspect stylesheets linked by public route `head()` from the built SSR router alongside `tsrStartManifest().routes[id].css`, with a positive control).
- **Follow-up or fix alongside:** Finding 2 (LOW, `src/lib/frontendBase.test.ts` `layerRules()` checking `node.params.trim() === 'payload-default'` across all matching `@layer` blocks).

## Remediation — 2026-12-30

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `a922153` riverbed#98 pre-PR review 1 finding 1 | red→green: `node docs/reviews/riverbed-98/repro/gate-public-css-head-links.mjs` and `pnpm exec vitest run scripts/lib/gate-public-css.test.mjs` | 7 lines: the gate header (3, replacing 2), what the test's stand-in build cannot observe (3), its helper (1) | proved by execution, no verify agent (MEDIUM) |
| 2 (LOW) | not worked | | | deferred: outside this pass |

One line differs from the recommended diff. The gate reads `routesById[id].options.head?.(...)` without the optional chaining on the route, so a public route that the manifest names and the router lacks stops the gate instead of being skipped.

## Approach decisions

- **Unit test for a gate that reads a build:** run a copy of the gate in a throwaway checkout with a small stand-in build, as `scripts/lib/run-gates.test.mjs` does. CI's run of the gate on its own production build proves the real file names and shapes.
