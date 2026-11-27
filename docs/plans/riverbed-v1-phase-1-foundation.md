---
title: Riverbed v1 — Phase 1: Foundation (scaffold, data model, access)
status: approved
spec: ../specs/riverbed-v1.md
phase: 1
asana: 1216662487688560
created: 2026-07-17
updated: 2026-07-17
---

# Phase 1 — Foundation

Strip the website template down to a Riverbed shell, stand up the six collections with
tenant-scoped access control, prove it in CI, and close the spike's one untested gap:
the production build.

**Interim auth note (applies to every gate in this phase):** Payload's default local
strategy (email + password, `Users.auth: true`) remains the login mechanism until
Phase 2 replaces it. Test users and the admin account authenticate with passwords in
this phase; Phase 2 owns removing that per spec AC 6. Do not build any auth here.

## AC ledger

- **Closes:** AC 1, 2, 3, 4, 5
- **Open after this phase:** AC 6–35 (Phase 2: 6–8; Phase 3: 9–14, 31, 32; Phase 4:
  15–20, 33–35; Phase 5: 21–26; Phase 6: 27–30)

## Steps

### 1. Prune the template

Remove the website-template surface in two commits so a failure localizes:

**Commit A — frontend + globals.** Delete the template's frontend route tree and its
data layer: `src/app/_frontend/` (index/home-static consumer, `posts.index.tsx`,
`posts.$slug.tsx`, `posts_.page.$pageNumber.tsx`, `search.tsx`, and the `_frontend.tsx`
layout), `src/functions/frontend.functions.ts` (queries `pages`/`posts`/`search`
slugs), the `Header`/`Footer` globals (`globals: []` in config; delete `src/Header/`,
`src/Footer/` and their revalidate hooks). Replace the frontend with one minimal
placeholder route (app name + login link) so the server still serves `/`.

**Commit B — collections, endpoints, plugins, deps.** Delete `Pages`, `Posts`,
`Categories`, heros, blocks, `src/endpoints/seed` + the `/seed` endpoint, the spike's
`/spike-job` endpoint + `spikePing` task, the `/server-info` endpoint (its dbSize logic
is a sqlite leftover), the `BeforeDashboard`/`SeedButton` admin components (the seed
CTA would 404 after this commit), all template plugins (form-builder, search,
redirects, nested-docs, seo), the vercel-blob storage wiring, and the `libsql`
dependency. Keep: `Users`, `Media`, admin shell, jobs config (empty tasks), Mongo
adapter selection. Run `pnpm generate:importmap` after pruning; restart dev (config
edits do not hot-reload under v4).

**Gate:** fresh db (`spike-mongo` container, new database `riverbed`): `pnpm dev` boots
with zero missing-import errors; `/admin` lists exactly Users + Media as collections
AND zero globals; `/` serves the placeholder route.
`grep -ri "plugin-seo\|plugin-search\|form-builder\|nested-docs\|redirects\|libsql\|server-info\|home-static" src/ package.json`
returns nothing. Any removal that exposes v4 coupling → `docs/payload-v4-feedback.md`.

### 2. Tooling + data model

Introduce the test tooling this repo lacks: `vitest` devDependency, `pnpm test`
(vitest run) and `pnpm typecheck` (tsc --noEmit) scripts.

Create collections per spec AC 2: `feeds` (canonical URL unique index, health fields:
`lastPolledAt`, `lastStatus`, `consecutiveFailures`, `etag`, `lastModified`,
`pollIntervalMinutes` override, `nextDueAt`), `subscriptions` (user + feed unique pair,
`folder`, `mode: river|triage`), `items` (feed + `guidHash` unique compound index,
title/url/summary/published/extracted content cache fields), `saves` (user + item,
`why`, `renderedMarkdown`, `suggestedFilename`, `ackedAt`), `capture-templates` (user
unique, body + filename patterns).

Roles: extend `users` with `role: admin|reader`. Mechanism (concrete): a `beforeChange`
hook on `users` assigns `admin` when the collection is empty (first registration) and
`reader` otherwise; role field is admin-only-writable thereafter.

Canonical-URL normalizer as a pure util (`src/lib/canonicalizeFeedUrl.ts`) with vitest
unit tests (lowercase scheme/host, strip fragment/trailing slash/`utm_*`, preserve
path + remaining query).

**Gate (all four checks):** (a) `pnpm generate:types` succeeds and `src/payload-types.ts`
contains all six collection types; (b) `pnpm test` green (canonicalizer suite);
(c) fresh db: first REST register → `role: admin`, second → `role: reader`;
(d) `scripts/check-indexes.mjs` asserts the `feeds.canonicalUrl` unique index and the
`items` (feed, guidHash) compound unique index exist in Mongo AND a duplicate insert of
each is rejected — this is the live test of the "dev push vs indexes" risk (the
feedback doc lists Mongo migrations as untested; whatever this reveals gets logged
there). `/admin` now lists exactly the six Riverbed collections + Media (closes the
AC 1 wording fully, post-pruning + post-model).

### 3. Access control

Owner scoping on `subscriptions`, `saves`, `capture-templates` (`overrideAccess: false`
+ `req` everywhere per CLAUDE.md). `feeds`/`items`: read gated on holding an active
subscription to the feed, write admin/system only. `users`: self-read/update, admin
full. Admin panel blocked for `reader` role. Note: `admin.hidden`/access mechanics on
the v4 TanStack adapter are only spike-verified for the email/password admin flow —
verify the reader-block behavior against the adapter (demo source / PR #16139) during
implementation and log any v4 deviation to the feedback doc.

**Gate:** `scripts/access-matrix.mjs` (two users via REST) exits 0: zero cross-tenant
docs, 403/404 on cross-tenant writes, zero items from an unsubscribed feed, reader
denied on the admin REST surface, AND the self-privilege-escalation check: a reader's
`PATCH /api/users/:id` on their own document with `{ role: 'admin' }` is rejected or
silently ignored — re-read confirms the role is unchanged. (Self-write on the role
field is a distinct case from cross-tenant writes; the whole access model hinges on
it.) The browser half of the reader-denied requirement is Step 5's Playwright check —
see traceability for AC 4.

### 4. CI skeleton

GitHub Actions: `pnpm typecheck` + `pnpm test` + access matrix against a Mongo service
container. `timeout-minutes` on every job (PIPELINE.md is binding),
`cancel-in-progress` on PRs, ubuntu runners.

**Gate:** green run on the project branch; `actionlint` clean.

### 5. Production build

`pnpm build` + `pnpm start` (the spike never tested prod mode). Playwright against the
served app: admin login succeeds and a collection list renders; a `reader`-role account
is denied `/admin` in the browser (redirect away), closing AC 4's "browser test"
wording.

**Gate:** scripted: build exits 0, server boots, admin login + collection list render,
reader browser-denied. If v4's prod build is broken: entry in
`docs/payload-v4-feedback.md` with minimal repro, then the Feedback-discipline fallback
procedure (CLAUDE.md) decides fallback vs workaround BEFORE later phases build on
dev-mode-only.

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 1 | Step 1 gate (pruned, zero globals) + Step 2 gate check (admin lists exactly the six + Media) |
| 2 | Step 2 gates (a), (b), (d) |
| 3 | Step 3 gate |
| 4 | Step 3 gate (REST denial) + Step 5 gate (browser reader-denied redirect) |
| 5 | Step 5 gate |

## Risks

| Risk | Fallback |
| --- | --- |
| v4 prod build broken under TanStack adapter (untested in spike) | Feedback-doc entry + Feedback-discipline fallback procedure; Payload 3 + Next port carries the Phase 1 config unchanged |
| Mongoose unique indexes not applied in dev push mode | Step 2 gate (d) tests index enforcement directly; if absent, explicit index creation in an init script becomes part of this step |
| Template pruning breaks admin import map | `pnpm generate:importmap` after pruning; restart dev (config edits do not hot-reload) |
| v4 admin reader-block mechanics differ from v3 | Verified against adapter source during Step 3; deviation → feedback doc + server-side redirect fallback in the app layer |

## Verification

Fresh clone, fresh Mongo database: `pnpm install --ignore-workspace && pnpm dev` boots;
admin shows exactly the six Riverbed collections + Media, zero globals; `pnpm
generate:types`, `pnpm typecheck`, `pnpm test` all clean; first-register→admin /
second→reader; `scripts/check-indexes.mjs` and `scripts/access-matrix.mjs` (including
the reader self-role-escalation rejection) green locally and in CI; `pnpm build &&
pnpm start` serves login + list + reader-denied. All gates re-run in one sitting.

## Execution log

### 2026-07-17 — Step 5: production build — GATE PASSED / PHASE COMPLETE

- `pnpm build` exits 0 (vite build + nitro output); `pnpm start` (vite preview) serves the app. Playwright against prod: admin login succeeds, Feeds collection list renders; reader account lands on `/admin/unauthorized` ("You are not allowed to access this page") — AC 4's browser half. Zero page errors.
- **The spike's untested v4 risk (prod build) closes clean** — logged as feedback item 8.
- Full verification batch re-run in one sitting against the prod server: typecheck clean, 8/8 unit tests, access-matrix 20/20 (run twice to prove idempotency — one script fix: capture-template create-or-reuse under the unique user index), check-indexes all assertions.

### 2026-07-17 — Step 4: CI skeleton — GATE PASSED

- `.github/workflows/ci.yml`: single `checks` job (ubuntu, `timeout-minutes: 15`, PR-only cancel-in-progress), mongo:7 service, steps: install → typecheck → unit tests → boot dev server → access matrix → index enforcement.
- `actionlint` clean (one shellcheck nit fixed). First run on project/riverbed-v1: green (run 29594933399, "✓ Complete job"). Annotation only: actions' Node 20 deprecation notice (upstream, cosmetic).

### 2026-07-17 — Step 3: access control — GATE PASSED

- `scripts/access-matrix.mjs` (self-bootstrapping two-reader REST matrix, env-overridable admin creds): 20/20 assertions green against the dev server. Highlights: planted user id on subscription create overridden to requester; feeds/items invisible without a subscription (0 items from unsubscribed feed); all cross-tenant PATCH/DELETE 403/404; reader cannot create feeds/items (403); users list limited to self; admin user doc unreadable (404); reader self-PATCH `role: admin` ignored — role unchanged (the load-bearing check).
- One script bug found+fixed during the gate: ADMIN_PASSWORD env was not read (hardcoded), surfaced as a bootstrap failure on a used db.
- v4 note: `admin.hidden`-style blocking not needed — `access.admin` (role check) denies readers the panel; browser half verified in Step 5.

### 2026-07-17 — Step 2: tooling + data model — GATE PASSED (all four checks)

- Tooling: vitest + mongodb devDeps; `pnpm test` (vitest run) and `pnpm typecheck` (tsc --noEmit) scripts; `vitest.config.ts` (node env, src tests only).
- Collections: Feeds (canonicalUrl unique, poll-health fields), Subscriptions (user+feed compound unique, folder, river/triage mode, forceOwnUser hook), Items (feed+guidHash compound unique, extraction cache group), Saves (required why, renderedMarkdown, suggestedFilename, ackedAt), CaptureTemplates (user unique, default body/filename patterns). Users: role select (saveToJWT, admin-only field access) + assignRoleOnCreate beforeChange hook.
- (a) `pnpm generate:types` clean; payload-types.ts contains User/Feed/Subscription/Item/Save/CaptureTemplate ✓
- (b) `pnpm test`: 8/8 canonicalizer tests green ✓
- (c) fresh db: first-register → role admin; second REST register REQUESTING role admin → forced reader (hook + field access both verified) ✓
- (d) `scripts/check-indexes.mjs`: both unique indexes exist and duplicate driver-level inserts rejected with E11000 ✓ — positive data point logged as feedback item 7 (dev-push index enforcement works)
- Bonus: `pnpm typecheck` clean after fixing InitTheme's import (pointed at deleted ThemeSelector; shared.ts already had the constants) and adding documented @ts-expect-error markers over two classes of upstream adapter typing gaps (feedback item 6). Admin browser check: nav lists exactly Users/Feeds/Subscriptions/Items/Saves/Capture Templates (+Media), no template leftovers — closes AC 1's full wording.

### 2026-07-17 — Step 1: prune the template — GATE PASSED

- Commit A: deleted `src/app/_frontend/` + `_frontend.tsx`, `frontend.functions.ts`, `src/Header/`, `src/Footer/`, globals removed from config; placeholder route `src/app/index.tsx` serves `/`.
- Commit B: deleted Pages/Posts/Categories collections, heros, blocks, search, endpoints (seed + spike-job + server-info), plugins dir, old postgres migrations, template components (kept none; `ui/` + ThemeSelector also removed — radix deps dropped), template-only deps (9 removed from package.json incl. libsql), `defaultLexical` simplified to external-only links (its LinkFeature pointed at deleted `pages`/`posts` — caught by `generate:importmap` failing, fixed).
- Evidence: fresh `riverbed` db dropped + `pnpm dev` boot: `/` HTTP 200, Playwright confirms "Riverbed / stream flows into your vault" renders, zero page errors. `/admin` 307 → create-first-user on fresh db; post-register dashboard body text: "Collections / Folders / Users" only (Media is folder-grouped; no Posts/Pages/Globals/Header/Footer). `pnpm payload generate:importmap` clean. Grep gate: `grep -ri "plugin-seo|plugin-search|form-builder|nested-docs|redirects|libsql|server-info|home-static" src/ package.json` → exit 1 (no matches).
- v4 note for feedback doc: none — no v4 coupling exposed by the prune; the one failure (lexical `enabledCollections` referencing deleted slugs) is standard Payload behavior.

## Review log

- 2026-07-17 — changes requested — 7 blocking / 6 advisory (frontend route tree + globals added to the prune step with a placeholder route; admin-seed mechanism named (first-user beforeChange hook) and gated; index enforcement gated via check-indexes script; vitest/typecheck tooling made an explicit sub-step; AC 1 re-pointed at Step 1+2 gates; AC 4 given a browser check in Step 5; interim-auth note added; dead seed button, libsql/package.json grep, admin.hidden doc-check, and procedure naming folded in)
- 2026-07-17 — changes requested (pass 2) — 1 blocking (reader self-role-escalation ungated) — fixed in Step 3 gate
- 2026-07-17 — approved — 0 blocking (all 8 blocking findings across both passes resolved)
- 2026-07-17 — code review — changes requested: 1 blocking (user field mutable on update = tenant re-home, an AC 3 breach) + advisories — fixed same day (shared tenantOwnership hook + field-level access + 3 re-home matrix assertions) — re-review APPROVED, 0 blocking. Deferred advisories: Media access posture, PAYLOAD_SECRET fail-hard (Phase 6), admin bootstrap race note, subscribed-lookup caching (Phase 4).
