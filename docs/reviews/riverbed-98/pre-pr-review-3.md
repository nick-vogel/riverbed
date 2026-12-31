# Pre-PR review: riverbed#98 Load the admin stylesheet on /admin only (adversarial)

**Branch:** `riverbed-98-admin-css` vs `origin/main` (merge-base `fbb8c4c`)
**Reviewed at:** HEAD `70143b6` (riverbed#98 pre-PR review 2) + 0 files with uncommitted changes, 15 files total, +838 / −36
**Reviewed against:** `nick-vogel/riverbed#98`, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-30
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass |
| Typed lint | `pnpm lint` | Pass |
| Full unit test suite | `pnpm exec vitest run` | Pass (169 files, 2,360 tests) |
| Build-time public CSS gate | `node scripts/gate-public-css.mjs` on `.output/` | Pass (12 public routes, 2 head stylesheets checked) |
| Production server boot | `node scripts/gate-production-boot.mjs` | Pass (`/` 200, `/admin` 200, clean exit) |
| Attack 1: Direct load of `/admin` surfaces on built production server | Playwright against `.output/server/index.mjs` on `/admin`, `/admin/collections/api-tokens`, `/admin/collections/waitlist`, `/admin/account`, `/admin/login` | Held (all 5 surfaces HTTP 200, exact 3-sheet order, 0 wrong fonts, 0 frontend sheets, 0 failed asset requests) |
| Attack 2: Client-side move from public page to `/admin` (light & dark) | Playwright `router.navigate` from `/login` to `/admin/login` and authenticated `/admin` dashboard on `.output/server/index.mjs`, diffing computed styles against direct load | Held (0 diffs across 66 elements on `/admin/login` and 352 elements on `/admin` in both light and dark themes) |
| Attack 3: Vite dev server `?url` CSS imports and SPA move | Playwright against `scripts/dev.mjs` on `/login`, `/admin/login`, and SPA move `/login -> /admin/login` | Held (all stylesheet and `@import` requests HTTP 200, rules loaded, Geist Sans applied) |
| Attack 4: Public pages and reader computed-style parity vs base sheets | Playwright on `/`, `/login`, `/demo`, `/features`, `/blog`, `/account` (light & dark, 375px & 1280px) comparing HEAD sheets against base sheets, plus static scan of `src/` for all 152 removed CSS custom properties and gzip size check | Held (0 computed-style diffs, 0 references to removed Payload vars/classes, `frontend-base-*.css` 6,122 bytes gzipped) |
| Attack 5: Unmatched multi-segment 404 route (`/no/such/page`) | SSR HTML and Playwright inspection on `.output/server/index.mjs` | Held (HTTP 404 with `frontend-base-*.css` and `globals-*.css`, no admin sheet) |
| Attack 6: `scripts/gate-public-css.mjs` route coverage on manifest-pruned and non-`/_frontend` public routes | Executed `docs/reviews/riverbed-98/repro/adversarial-gate-route-coverage.mjs` | Broke (Finding 1, LOW) |
| Attack 7: `src/lib/frontendBase.test.ts` layer-name and multi-block drift detection | Executed `docs/reviews/riverbed-98/repro/adversarial-frontend-base-layer-blocks.mjs` | Broke (Finding 2, LOW) |
| Attack 8: `scripts/gate-public-css.mjs` non-canonical link forms and multiple `_ssr/router-*.mjs` chunks | Executed `docs/reviews/riverbed-98/repro/adversarial-gate-link-edge-cases.mjs` | Broke (Finding 3, LOW) |
| Attack 9: `scripts/gate-public-css.mjs` `loaderData`-gated stylesheet link in `head()` | Code inspection of route `head()` implementations and gate contract | Cleared (DB-free gate passes `{ loaderData: undefined }` by design; no route gates stylesheets on `loaderData`) |
| Attack 10: `src/app/_payload.tsx` spread clobbering an adapter-provided `head()` | Read `node_modules/@payloadcms/tanstack-start/dist/adapters/layout/index.js:97-105` | Cleared (`payloadLayoutRoute` returns only `{ component, loader }`, no `head`) |
| Attack 11: `src/lib/adminFonts.test.ts` link order and font-file checks | `pnpm exec vitest run src/lib/adminFonts.test.ts` and code review | Held (3/3 passed; asserts exact 3-sheet link order via `Route.options.head` and woff2 disk presence) |
| Attack 12: Repo rules conformance (`CLAUDE.md`, `no-test-database.md`, copy/void rules) | `gate-suites.test.mjs`, diff scan for added `void` and em-dashes, rule check on new tests | Held (29/29 `gate-suites.test.mjs`, 0 added `void`, 0 added em-dashes, `WHAT THIS CANNOT OBSERVE.` present) |
| Attack 13: Production server SIGTERM exit during browser probes | `node scripts/gate-production-boot.mjs` and diff inspection | Cleared (branch changes no server/shutdown code; probe hang was caused by the harness checking `server.killed` instead of the `exit` event) |

**Overall:** The core change holds under production and dev execution: public pages and the reader drop Payload's 415 KB admin stylesheet for the 6.1 KB gzipped `frontend-base.css` with zero computed-style regressions across light/dark themes and phone/desktop widths, and `/admin` loads its three sheets in exact order on both direct loads and client-side navigations. Three LOW blind spots were proved in the branch's new static guards (`scripts/gate-public-css.mjs` and `src/lib/frontendBase.test.ts`), none of which affects current routes or blocks merge.

## Confirmed Issues

### 1. `scripts/gate-public-css.mjs` skips public routes pruned from `tsrStartManifest().routes` and public routes outside `/_frontend` — LOW
- **Location:** `scripts/gate-public-css.mjs:60-74`
- **Attribution:** Introduced — `scripts/gate-public-css.mjs` does not exist at merge-base `fbb8c4c` (`git show fbb8c4c:scripts/gate-public-css.mjs` fails); added in `ea4d772` (`riverbed#98 Load the admin stylesheet on /admin only`) and updated in `a922153` (`riverbed#98 pre-PR review 1 finding 1: the admin CSS gate never read the sheets a public route links from its head`).
- **Real-world trigger:** TanStack Start's `buildStartManifest` (`manifestBuilder.js:105-111`) deletes every route entry that has no static `scripts`, `css`, or `preloads` — which already strips `/_payload` and its children on this build. A future public route under `/_frontend` that has only a lazy component or pathless layout and links the admin stylesheet from `head()`, or any public page mounted directly under `src/app/` outside `/_frontend`, is omitted by `Object.keys(routes).filter((id) => id === '__root__' || id.startsWith('/_frontend'))` and passes CI silently. All 12 current public routes live under `__root__` or `/_frontend` and have static `preloads`, so no existing route is missed today.

**Evidence**
```js
const publicRoutes = Object.keys(routes).filter((id) => id === '__root__' || id.startsWith('/_frontend'))
assert(
  publicRoutes.includes('__root__') && publicRoutes.includes('/_frontend/reader'),
  `the manifest names the public routes (${publicRoutes.length})`,
)

let checkedHeadSheets = 0
for (const id of publicRoutes) {
  const manifestCss = (routes[id].css ?? []).map((link) => (typeof link === 'string' ? link : link.href))
  const head = await routesById[id].options.head?.({ loaderData: undefined, params: {} })
```

**Failure mode** — A build where `/_frontend/pricing` exists in `routesById` (linking `/assets/app-1.css` from `head()`) but was pruned from `tsrStartManifest().routes`, or where `/pricing` exists outside `/_frontend` (linking `/assets/app-1.css` in manifest `css` and `head()`), exits `0` (`gate-public-css: PASS`). Proved by `docs/reviews/riverbed-98/repro/adversarial-gate-route-coverage.mjs`.

**Recommended fix**
```diff
-const publicRoutes = Object.keys(routes).filter((id) => id === '__root__' || id.startsWith('/_frontend'))
+const isAdminRoute = (id) => id === '/_payload' || id.startsWith('/_payload/')
+const publicRoutes = [...new Set([...Object.keys(routes), ...Object.keys(routesById)])].filter(
+  (id) => !isAdminRoute(id),
+)
 assert(
   publicRoutes.includes('__root__') && publicRoutes.includes('/_frontend/reader'),
   `the manifest names the public routes (${publicRoutes.length})`,
 )
 
 let checkedHeadSheets = 0
 for (const id of publicRoutes) {
-  const manifestCss = (routes[id].css ?? []).map((link) => (typeof link === 'string' ? link : link.href))
+  const manifestCss = (routes[id]?.css ?? []).map((link) => (typeof link === 'string' ? link : link.href))
   const head = await routesById[id].options.head?.({ loaderData: undefined, params: {} })
```

**Remediation brief**
- **Design intent:** `scripts/gate-public-css.mjs` is the CI build gate ensuring no non-admin route loads Payload's component stylesheet through either TanStack Start's start manifest (`routes[id].css`) or a route's `head()` (`routesById[id].options.head`). Because `buildStartManifest` drops routes with empty static asset lists, the route set must be the union of manifest routes and router routes excluding `/_payload` and `/_payload/*`.
- **Full surface:**
  - `scripts/gate-public-css.mjs:60-67` (route discovery and `routes[id]?.css`)
  - `scripts/lib/gate-public-css.test.mjs` (add cases for a manifest-pruned `/_frontend/*` route and a non-`/_frontend` public route linking `ADMIN`)
- **Must preserve:**
  - All 8 existing tests in `scripts/lib/gate-public-css.test.mjs`, especially `fails when the router does not have a public route that the manifest names` (keeping `routesById[id].options.head` non-optional on `routesById[id]` so a manifest route absent from `routesById` still fails loudly).
  - Running `node scripts/gate-public-css.mjs` against a real `pnpm build` (verified that all 36 non-`/_payload` routes in the real built `routesById`, including `/app-*`, `/home`, `/sitemap.xml`, `/blog/rss.xml`, and `/auth/$`, evaluate `options.head?.(...)` without error).
- **Do not touch:** `src/app/_payload.tsx`, `src/app/_frontend.tsx`, `src/frontend-base.css`, and the `loaderData: undefined` invocation of `head()` (Dismissed: Attack 9).
- **Proof:** `node docs/reviews/riverbed-98/repro/adversarial-gate-route-coverage.mjs` (exits 1 on HEAD, must exit 0 after fix), plus `pnpm exec vitest run scripts/lib/gate-public-css.test.mjs` and `node scripts/gate-public-css.mjs`.

### 2. `src/lib/frontendBase.test.ts` ignores the `@layer` name and any `@layer payload-default` block after the first — LOW
- **Location:** `src/lib/frontendBase.test.ts:15-23`
- **Attribution:** Introduced — `src/lib/frontendBase.test.ts` does not exist at merge-base `fbb8c4c` (`git show fbb8c4c:src/lib/frontendBase.test.ts` fails); added in `ea4d772` (`riverbed#98 Load the admin stylesheet on /admin only`).
- **Real-world trigger:** Either (a) editing `src/frontend-base.css` to place the copied rules inside a different layer such as `@layer tailwind` (which changes cascade priority against Tailwind utilities), or (b) a future Payload release adding a second `@layer payload-default { ... }` block to `node_modules/@payloadcms/ui/dist/css/app.css`. Both files currently have one `@layer payload-default` block on `4.0.0-beta.15`, so there is no runtime failure today.

**Evidence**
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

**Failure mode** — Renaming `@layer payload-default {` to `@layer tailwind {` in `src/frontend-base.css`, or appending a second `@layer payload-default { h1 { color: red; } }` block to `node_modules/@payloadcms/ui/dist/css/app.css`, still passes `src/lib/frontendBase.test.ts` (exit 0). Proved by `docs/reviews/riverbed-98/repro/adversarial-frontend-base-layer-blocks.mjs`.

**Recommended fix**
```diff
 const layerRules = (sheet: Root) => {
-  const layer = sheet.nodes.find(
-    (node): node is AtRule => node.type === 'atrule' && node.name === 'layer' && Boolean(node.nodes),
-  )
-  return (layer?.nodes ?? [])
+  return sheet.nodes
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
 }
```

**Remediation brief**
- **Design intent:** `src/lib/frontendBase.test.ts` guards the copied `@layer payload-default` block in `src/frontend-base.css` against drift from `node_modules/@payloadcms/ui/dist/css/app.css`. Checking `node.params.trim() === 'payload-default'` ensures the layer name itself matches, and `.filter(...).flatMap(...)` collects every `@layer payload-default` block while still ignoring statement-only `@layer payload-default, payload;` declarations (which have no `nodes`).
- **Full surface:**
  - `src/lib/frontendBase.test.ts:16-23`
- **Must preserve:**
  - Both existing tests in `src/lib/frontendBase.test.ts` pass against the current `src/frontend-base.css`, `src/payload-overrides.css`, and `@payloadcms/ui@4.0.0-beta.15`'s `app.css`.
  - Statement-only `@layer payload-default, payload;` on line 1 of Payload's `app.css` remains excluded by `Boolean(node.nodes)`.
- **Do not touch:** `src/frontend-base.css` (already uses `@layer payload-default` and matches `app.css`) and `src/lib/adminFonts.test.ts` (Dismissed: Attack 11).
- **Proof:** `node docs/reviews/riverbed-98/repro/adversarial-frontend-base-layer-blocks.mjs` (exits 1 on HEAD, must exit 0 after fix), plus `pnpm exec vitest run src/lib/frontendBase.test.ts`.

### 3. `scripts/gate-public-css.mjs` misses uppercase `rel` and crashes on protocol-relative URLs, `#hash` fragments, `manifest.css` query strings, or extra `_ssr/router-*.mjs` chunks — LOW
- **Location:** `scripts/gate-public-css.mjs:38-47`, `scripts/gate-public-css.mjs:65-71`
- **Attribution:** Introduced — `scripts/gate-public-css.mjs` does not exist at merge-base `fbb8c4c` (`git show fbb8c4c:scripts/gate-public-css.mjs` fails); added in `ea4d772` and updated in `a922153`.
- **Real-world trigger:** Synthetic or future-build edge cases: a route returning `{ rel: 'STYLESHEET', href: ... }` (HTML `rel` is ASCII case-insensitive), a protocol-relative external stylesheet `//cdn.example.com/...`, a `#hash` fragment on a stylesheet URL, a `?query` on a manifest `css` entry, or Vite emitting a helper chunk matching `/^router-.*\.mjs$/` that sorts before the router entry exporting `getRouter`. None of these occurs in the current build (Vite emits a single `router-C6hCONeL.mjs` and clean `/assets/*.css` URLs, and all links use lowercase `rel: 'stylesheet'`), so severity is capped at LOW.

**Evidence**
```js
const routerFile = existsSync(SSR) ? readdirSync(SSR).find((f) => /^router-.*\.mjs$/.test(f)) : undefined
if (!routerFile) {
  console.error(`gate-public-css: no SSR router bundle in ${SSR}. Run pnpm build first.`)
  process.exit(1)
}
...
const { getRouter } = await import(pathToFileURL(join(SSR, routerFile)).href)
...
  const manifestCss = (routes[id].css ?? []).map((link) => (typeof link === 'string' ? link : link.href))
  const head = await routesById[id].options.head?.({ loaderData: undefined, params: {} })
  const headCss = (head?.links ?? [])
    .filter((link) => link?.rel === 'stylesheet' && typeof link.href === 'string' && !/^https?:\/\//.test(link.href))
    .map((link) => link.href.split('?')[0])
```

**Failure mode** — `rel: 'STYLESHEET'` linking the admin sheet exits `0` (`PASS`); protocol-relative `//cdn.example.com/x.css`, `#v1` on a head stylesheet, and `?v=1` on a manifest CSS entry throw `ENOENT`; an extra `_ssr/router-0-helper.mjs` chunk throws `TypeError: getRouter is not a function`. Proved by `docs/reviews/riverbed-98/repro/adversarial-gate-link-edge-cases.mjs`.

**Recommended fix**
```diff
-const routerFile = existsSync(SSR) ? readdirSync(SSR).find((f) => /^router-.*\.mjs$/.test(f)) : undefined
-if (!routerFile) {
+const routerFiles = existsSync(SSR) ? readdirSync(SSR).filter((f) => /^router-.*\.mjs$/.test(f)) : []
+let getRouter
+for (const file of routerFiles) {
+  const mod = await import(pathToFileURL(join(SSR, file)).href)
+  if (typeof mod.getRouter === 'function') {
+    getRouter = mod.getRouter
+    break
+  }
+}
+if (!getRouter) {
   console.error(`gate-public-css: no SSR router bundle in ${SSR}. Run pnpm build first.`)
   process.exit(1)
 }
 
 const { routes } = (await import(pathToFileURL(join(SERVER, manifestFile)).href)).tsrStartManifest()
-const { getRouter } = await import(pathToFileURL(join(SSR, routerFile)).href)
 const { routesById } = getRouter()
```
And in the route loop:
```diff
+const isExternalHref = (href) => /^(?:https?:)?\/\//.test(href)
+const stripQueryAndHash = (href) => href.split(/[?#]/)[0]
+
 let checkedHeadSheets = 0
 for (const id of publicRoutes) {
-  const manifestCss = (routes[id]?.css ?? []).map((link) => (typeof link === 'string' ? link : link.href))
+  const manifestCss = (routes[id]?.css ?? [])
+    .map((link) => (typeof link === 'string' ? link : link.href))
+    .filter((href) => typeof href === 'string' && !isExternalHref(href))
+    .map(stripQueryAndHash)
   const head = await routesById[id].options.head?.({ loaderData: undefined, params: {} })
   const headCss = (head?.links ?? [])
-    .filter((link) => link?.rel === 'stylesheet' && typeof link.href === 'string' && !/^https?:\/\//.test(link.href))
-    .map((link) => link.href.split('?')[0])
+    .filter(
+      (link) =>
+        typeof link?.rel === 'string' &&
+        link.rel.toLowerCase() === 'stylesheet' &&
+        typeof link.href === 'string' &&
+        !isExternalHref(link.href),
+    )
+    .map((link) => stripQueryAndHash(link.href))
```

**Remediation brief**
- **Design intent:** `scripts/gate-public-css.mjs` should locate the SSR chunk that actually exports `getRouter` (rather than assuming the first alphabetical `router-*.mjs` file is it), match HTML's case-insensitive `rel="stylesheet"`, skip both `http(s)://` and protocol-relative `//` external hosts, and strip both `?query` and `#hash` before resolving local assets under `.output/public`. If a router candidate file fails to import cleanly, letting the import error surface fails the gate loudly rather than skipping it silently.
- **Full surface:**
  - `scripts/gate-public-css.mjs:38-47`, `scripts/gate-public-css.mjs:65-71`
  - `scripts/lib/gate-public-css.test.mjs` (add test coverage for these cases)
- **Must preserve:**
  - All 8 existing tests in `scripts/lib/gate-public-css.test.mjs`, including the `'no SSR router bundle'` stderr message when no `_ssr/router-*.mjs` exports `getRouter` and the `ENOENT` failure when a local linked stylesheet is missing from `.output/public`.
  - Real build run `node scripts/gate-public-css.mjs` exits 0.
- **Do not touch:** `ADMIN_MARK` sentinel check and `checkedHeadSheets > 0` anti-vacuity assertion in `scripts/gate-public-css.mjs`.
- **Proof:** `node docs/reviews/riverbed-98/repro/adversarial-gate-link-edge-cases.mjs` (exits 1 on HEAD, must exit 0 after fix), plus `pnpm exec vitest run scripts/lib/gate-public-css.test.mjs` and `node scripts/gate-public-css.mjs`.

## Reviewed and Dismissed
- held: Attack 1 (direct load of `/admin`, `/admin/collections/api-tokens`, `/admin/collections/waitlist`, `/admin/account`, `/admin/login` on built production server) — all 5 surfaces returned HTTP 200 with exact 3-sheet order (`payload-foundation`, `app`, `payload-overrides`), 0 wrong fonts, 0 frontend sheets, and 0 failed asset requests.
- held: Attack 2 (client-side `router.navigate` from `/login` to `/admin/login` and authenticated `/admin` dashboard in light and dark themes) — all three admin sheets loaded in order with 0 computed-style diffs across 66 elements on `/admin/login` and 352 elements on `/admin` vs direct load.
- held: Attack 3 (Vite dev server `?url` CSS imports on `/login`, `/admin/login`, and SPA move `/login -> /admin/login`) — all linked sheets and `@import` chains returned HTTP 200, rules parsed, and Geist Sans loaded on `/admin/login`.
- held: Attack 4 (public pages and reader computed-style parity vs base sheets across `/`, `/login`, `/demo`, `/features`, `/blog`, `/account` in light/dark themes and 375px/1280px viewports, plus static scan of `src/` for all 152 removed Payload CSS custom properties and compressed size check) — 0 computed-style diffs, 0 references to removed vars/classes, and `frontend-base-*.css` is 6,122 bytes gzipped (within the ~6.6 KB target).
- held: Attack 5 (unmatched multi-segment 404 route `/no/such/page`) — returned HTTP 404 with `frontend-base-*.css` and `globals-*.css` linked and no admin sheet.
- cleared: Attack 9 (`scripts/gate-public-css.mjs:66` passing `{ loaderData: undefined, params: {} }` to `head()`) — the gate is explicitly database-free and cannot execute route loaders; checking all route `head()` functions in `src/app/_frontend/` confirmed none conditionally attaches stylesheets based on `loaderData`.
- cleared: Attack 10 (`src/app/_payload.tsx:11-24` spreading `payloadLayoutRoute(...)` before `head:`) — `node_modules/@payloadcms/tanstack-start/dist/adapters/layout/index.js:97-105` returns only `{ component, loader }`, so no adapter `head()` is overwritten.
- held: Attack 11 (`src/lib/adminFonts.test.ts`) — 3/3 unit tests pass, pinning the exact 3-sheet link order off `Route.options.head`, Geist font tokens, and on-disk woff2 files.
- held: Attack 12 (repo rules conformance: `CLAUDE.md`, `.claude/rules/no-test-database.md`, `void` policy, em-dash copy rule) — `gate-public-css.mjs` is registered in `.github/workflows/ci.yml` (`gate-suites.test.mjs` 29/29 passed), 0 added `void` expressions, 0 added em-dashes, and `scripts/lib/gate-public-css.test.mjs` states `WHAT THIS CANNOT OBSERVE.`.
- cleared: Attack 13 (production server not exiting on `SIGTERM` during ad-hoc Playwright probes) — `node scripts/gate-production-boot.mjs` passes and shuts down cleanly, the branch modifies no server/shutdown code, and the probe hang was caused by the harness checking `server.killed` (true immediately after `kill('SIGTERM')`) instead of waiting on the `exit` event before sending `SIGKILL`.

## Verdict
**Ready to merge with follow-ups** — 0 CRITICAL, 0 HIGH, 0 MEDIUM (no merge blockers), 3 LOW follow-ups (guard blind spots in `scripts/gate-public-css.mjs` and `src/lib/frontendBase.test.ts`).
