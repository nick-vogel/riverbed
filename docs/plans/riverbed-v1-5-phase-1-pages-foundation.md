---
title: Riverbed v1.5 — Phase 1: Marketing pages foundation
status: approved
spec: ../specs/riverbed-v1-5-showcase.md
phase: 1
asana: 1216673161588944
created: 2026-07-17
updated: 2026-07-17
---

# Phase 1 — Marketing pages foundation

Stand up a `marketing-pages` collection (drafts enabled, purpose-built blocks) with
public SSR rendering and correct access control, then hand `/` to the public homepage by
relocating the authenticated home surface. Closes the routing/data foundation the rest of
v1.5 builds on.

## Starting-state correction (read before Step 4)

The spec's AC 3 assumed the v1 AC 7 passkey **prompt + reminder banner already live on
`/reader`** and only the *management* UI sits on `/`. The actual v1 code is different:
`src/app/index.tsx` (the `/` route) hosts ALL of it — the post-login enrollment prompt,
the deferred reminder banner, the list/add/remove-passkey management, and sign-out — and
`scripts/gate-d-passkey.mjs` logs in and asserts against `${BASE}/` (login redirects to
`/`). `src/app/reader.tsx` has no passkey prompt/banner today.

So handing `/` to the public homepage means relocating the WHOLE authenticated home, not
just the management UI:

- post-login enrollment prompt + persistent reminder banner → **`/reader`** (finally
  matching v1 AC 7's original "top of the reader" wording),
- list/add/remove-passkey management + sign-out → new **`/account`**,
- login success redirect `/` → **`/reader`**,
- any logged-in user hitting `/` → redirect **`/reader`** (`/admin` still reachable
  directly).

The v1 AC 7 *behaviors* are preserved unchanged; only their routes move. `gate-d-passkey.mjs`
is therefore updated to the new routes (same assertions, new URLs), which is what AC 3's
"full re-run of the v1 AC 7 passkey checks passes unchanged" means in practice. This is a
starting-state accuracy correction, not a scope change: the delivered end state is exactly
what AC 3 specifies.

## AC ledger

- **Closes:** AC 1, 2, 3, 4
- **Open after this phase:** AC 5–16 (Phase 2: 5–8; Phase 3: 9–10; Phase 4: 11–13;
  Phase 5: 14–16)

## Steps

### 1. `marketing-pages` collection + block set

Create `src/collections/MarketingPages.ts` and register it in `payload.config.ts`
`collections` array. Fields:

- `title` (text, required), `slug` (text, required, unique, indexed, compared
  case-insensitively against the denylist below — a slug's own value is otherwise
  unconstrained beyond Payload's normal text validation, but the app never generates
  slugs containing `/`) — the public route key; `home` is the reserved slug for the
  homepage (see Step 3). Validated against a reserved-word denylist covering EVERY
  existing single-segment route in `src/app/` (checked directly against the route file
  list, not assumed): `reader`, `feeds`, `login`, `account`, `demo`, `admin`, `app-save`,
  `app-tokens`, `auth-meta`, `app-outbox`, `api`, `auth`, plus `home` may ONLY be used by
  exactly one page — the homepage. (Two-segment routes — `app-feeds/*`, `app-items/*`,
  `app-reader/*` — are safe by construction: there is no bare single-segment route
  registered for those prefixes, so a `$slug` match can't collide with them; no denylist
  entry needed for the prefixes themselves.) A page can never be published under a slug
  an app route already owns; TanStack Router's static-route precedence means such a
  collision would otherwise silently mask the page (it would simply never render, no
  error), undermining AC 4's "publish is live" promise for that slug.
- SEO group: `metaTitle` (text), `metaDescription` (text, `maxLength: 300` — plenty for
  a meta description, bounded per CLAUDE.md's `defaultMaxTextLength` gotcha), `ogImage`
  (upload → `media`).
- `layout` (blocks) with the purpose-built set, each block a config-only definition (no
  custom admin components, so nothing to register as a string). All heading/label/button
  fields are `text` (short, no `maxLength` needed); any richText or long-copy field gets
  an explicit bound:
  - `heroWithVideo` (`heading` text, `subheading` text, `ctaLabel`/`ctaHref` text; the
    video source is wired in Phase 4, a poster placeholder until then),
  - `featureSection` (`heading` text, `body` richText, optional icon/label repeater —
    repeater `label` text, `icon` text — a Lucide icon NAME (this repo already depends
    on `lucide-react`, per `package.json`), not an upload; the rendering route looks the
    name up in Lucide's icon map, no new admin component or upload field needed),
  - `richText` (lexical — Payload's lexical editor has its own storage shape, not a
    plain textarea, so the `defaultMaxTextLength` trap doesn't apply here),
  - `faqList` (array of `question` text, `answer` richText),
  - `waitlistCta` (`heading` text, `blurb` textarea with `maxLength: 1_000`, `buttonLabel`
    text; the submit wiring lands in Phase 2).
- `versions: { drafts: true }` (drafts/versions enabled).

Drafts gotcha: this is a brand-new collection so there are no pre-existing docs missing
`_status`; the published-OR-`_status`-missing read rule still goes in for correctness
(Step 2). Run `pnpm generate:importmap` then `pnpm generate:types`; restart dev (v4 config
edits do not hot-reload).

**Gate:** `pnpm generate:types` succeeds and `src/payload-types.ts` contains
`MarketingPage` with the five block types; `scripts/gate-pages.mjs` (self-bootstrapping
admin, like `access-matrix.mjs`) creates a page as admin, saves it as a draft, then
publishes it, asserting the draft→published `_status` transition via REST; also asserts
the denylist mechanism itself, not just its downstream effect — a create attempt with
`slug: 'admin'` (and one other denylisted word) is rejected by validation directly, not
only inferred later from a route never rendering. `pnpm typecheck`
clean.

### 2. Access control

`MarketingPages` access: `read` = published (`_status: 'published'`) OR admin (drafts and
unpublished pages are invisible to the public and to readers); `create`/`update`/`delete`
= admin only. Extend `scripts/access-matrix.mjs` with a marketing-pages block: anonymous
reads return only published pages; a draft page is not-found to the public; a `reader`
account gets 403 on create/update/delete.

**Gate:** `scripts/access-matrix.mjs` exits 0 with the new assertions (anon sees published
only, draft hidden, reader write denied), run against the dev server.

### 3. Public SSR rendering + `/` serves the homepage (unconditionally — see the note below on why auth-awareness is Step 4's job)

**Sequencing note (resolved a real Step 3/Step 4 circular dependency found in review):** `src/app/index.tsx` is TanStack Start's actual `/` route file today (confirmed in `src/routeTree.gen.ts` — `IndexRouteImport` → `path: '/'`); a `$slug.tsx` dynamic-segment file cannot match the empty root path on its own, so `/` cannot serve marketing content until `index.tsx` itself is replaced. Rather than leave that replacement to Step 4 (which would make Step 3's own gate un-passable — it curls `/` and asserts marketing content, which can't exist until `index.tsx` is swapped), Step 3 does the `index.tsx` swap itself, UNCONDITIONALLY (no auth-check yet — every visitor, logged in or not, sees the marketing homepage at this point in the phase). This is an accepted, deliberately temporary intra-phase state: it never ships or gets reviewed on its own, only Step 4's end state does. Step 4 then layers the auth-redirect and the passkey-surface relocation on top of the now-real `/` route.

Add public route(s) rendering **published** marketing pages server-side:

- a slug route `src/app/$slug.tsx` (or equivalent under the public tree) that loads the
  published page by slug and renders its blocks, with per-page `<title>` and meta
  description emitted in the route `head()` so they appear in the initial HTML;
- Replace `src/app/index.tsx` with this same renderer, loading the page whose slug is
  `home` (the homepage's canonical route is `/`, not `/home`) — unconditionally, with no
  auth check. `login.tsx`'s three existing post-auth redirect targets (`callbackURL: '/'`
  and two `window.location.href = '/'` calls) are left untouched in this step; they still
  land on `/`, which after this step shows the marketing homepage to EVERYONE including a
  freshly-logged-in user — that gap is exactly what Step 4's auth-redirect closes, not a
  bug introduced here.

Rendering is **per-request SSR** — no ISR/CDN HTML caching of the page body — so a
publish is live on the next request. Only the published version renders; an unpublished
draft edit does not change the public route.

**Gate:** `scripts/gate-pages-render.mjs`: `curl` `/` and one supporting page (created in
the gate), assert the page content AND `<title>`/meta description are present in the raw
HTML with JS disabled; then edit + **re-publish** a page body via REST, re-`curl`, assert
the change is live with no rebuild/redeploy; edit a draft **without** publishing and
assert the public route is unchanged. (No auth-state assertions here by design — `/` has
no auth-awareness until Step 4.)

### 4. Relocate the authenticated home; `/` gains auth-awareness (see Starting-state note)

Pure relocation + auth-redirect — Step 3 already made `/` a real (if auth-blind) homepage:

- Move the post-login enrollment prompt + persistent reminder banner out of
  `src/app/index.tsx` (already replaced by Step 3 — pull this content from the pre-Step-3
  version, e.g. via git history, or do Steps 3 and 4 as one working session) into
  `src/app/reader.tsx` (top of the reader, above its existing content — `reader.tsx`
  today has no other top-of-page notice besides the AC 23 `templateFallbackWarning`
  banner from v1 Phase 5, so place the passkey prompt/banner above that, not nested
  inside it), preserving the exact state machine (`showPrompt`/`showBanner` from
  `passkeyPromptDismissed`/`passkeyPromptDeferred`, enroll/defer/dismiss transitions).
- Create `src/app/account.tsx` (`/account`): auth-guarded (logged-out → redirect
  `/login`), hosting the list/add/remove-passkey management + sign-out. Both `reader` and
  `admin` roles reach it.
- Add the auth-redirect to the `/` route (built in Step 3): any authenticated user
  (reader OR admin role — assert both in the gate, not just one) hitting `/` redirects to
  `/reader`; `/admin` remains directly reachable for admins. `login.tsx`'s existing
  post-auth redirects to `/` are left as-is (per Step 3's note) — they now correctly
  chain through this new check straight to `/reader`, so no change to `login.tsx` itself.
- Update `scripts/gate-d-passkey.mjs`: same v1 AC 7 assertions, retargeted — prompt after
  first login now on `/reader`, banner persistence across reload on `/reader`,
  decline→banner / enroll→banner-gone / passkey-only login unchanged; login redirect
  expectation `/` → `/reader` (via the new auth-redirect, not a direct login-time change).

**Gate:** updated `scripts/gate-d-passkey.mjs` green (Chromium virtual WebAuthn
authenticator) AND `scripts/gate-pages-relocate.mjs` (Playwright) asserts: logged-out `/`
= public homepage (no passkey UI), logged-in `/` → `/reader` for BOTH a `reader`-role and
an `admin`-role account (two-fixture check, matching `access-matrix.mjs`'s established
`ADMIN`/`R1`/`R2` pattern), logged-out `/account` → `/login`, logged-in `/account` shows
passkey management. The Safari/iCloud-Keychain half of AC 7 stays a manual check on
Nick's hardware (unchanged from v1).

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 1 | Step 1 gate (types + draft/publish create) |
| 2 | Step 2 gate (access-matrix marketing-pages block) |
| 3 | Step 3 gate proves `/` serves the homepage (unconditionally, at that point in the phase); Step 4 gate proves the full AC — auth-redirect for both roles, `/account` relocation + auth guard, retargeted passkey checks |
| 4 | Step 3 gate (SSR content + meta in HTML, edit→re-publish live without deploy, draft not public) |

## Risks

| Risk | Fallback |
| --- | --- |
| Relocating the passkey surface silently breaks the v1 AC 7 state machine | `gate-d-passkey.mjs` is retargeted and must stay green; the move preserves the exact `showPrompt`/`showBanner` logic, only the host route changes |
| v4 drafts/versions on the Mongo adapter behave unlike documented (existing drafts-trap memory) | New collection has no legacy docs; read rule allows published-OR-`_status`-missing (harmless defensive code for a fresh collection, confirmed in review — kept per the drafts-trap memory's own instruction to plan for it rather than rediscover it); any deviation → `docs/payload-v4-feedback.md` with repro |
| TanStack Start slug route conflicts with an existing app route — checked directly against `src/app/`'s full route list, not assumed: `/feeds`, `/reader`, `/login`, `/admin`, `/app-save`, `/app-tokens`, `/auth-meta`, `/app-outbox`, `/api`, `/auth`; `/account` created THIS phase; `/demo` does not exist yet (created in v1.5 Phase 3, not currently in the repo). Two-segment routes (`/app-feeds/*`, `/app-items/*`, `/app-reader/*`) are safe by construction — no bare route exists for those prefixes. | Reserved route files take precedence over the `$slug` catch-all (confirmed against TanStack Router's own route-matching precedence); the Step 1 slug denylist covers every single-segment route above (this list is now identical to Step 1's denylist — kept in sync deliberately, since a mismatch here already recurred once in review), preventing a marketing page from ever being published under a reserved word in the first place, rather than only detecting a collision after the fact; assert each existing route still resolves in the Step 4 gate |
| SSR `head()` meta not in initial HTML under the v4 TanStack adapter | Step 3 gate curls with JS disabled; if meta is client-only, render it server-side in the route loader → feedback doc |
| The new SSR page-rendering loader pulls in a transitive CJS dependency and hits this repo's CONFIRMED `__cjs_module_runner_transform` crash class (already hit twice: `rss-parser`, `jsdom`'s transitive `whatwg-url`) | Budget for the `createRequire` native-load workaround by default if any new dependency is added for richText-to-HTML rendering, rather than discovering it via a 500 — `docs/payload-v4-feedback.md` item 10 |

## Verification

Fresh clone, fresh Mongo db: `pnpm install --ignore-workspace && pnpm dev` boots;
`pnpm generate:types`/`typecheck`/`test` clean; `gate-pages`, `gate-pages-render`,
`gate-pages-relocate`, updated `gate-d-passkey`, and extended `access-matrix` all green
locally and in CI; logged-out `/` is the public homepage, logged-in `/` → `/reader`,
`/account` hosts passkey management, the v1 AC 7 behaviors pass on their new routes.

## Execution log

- 2026-07-17 — Step 1 (`marketing-pages` collection + block set): `src/collections/
  MarketingPages.ts` (all 5 blocks: `heroWithVideo`, `featureSection`, `richText`,
  `faqList`, `waitlistCta`; `versions: { drafts: true }`), `src/access/marketingPages.ts`
  (`canReadMarketingPage`, used later by Step 2 too). Slug field carries the full,
  directly-verified reserved-word denylist as inline `validate`. `metaDescription`
  `maxLength: 300`, `waitlistCta.blurb` `maxLength: 1_000`; `featureSection.icon` typed
  as a `lucide-react` icon-name string. Registered in `payload.config.ts`; dev server
  restarted (config edits don't hot-reload). `pnpm generate:types` succeeds,
  `MarketingPage` + all 5 block interfaces (`HeroWithVideo`, `FeatureSection`,
  `RichText`, `FaqList`, `WaitlistCta`) confirmed present in `src/payload-types.ts`.
  `pnpm typecheck` clean. Gate `scripts/gate-pages.mjs` 6/6: draft creates with
  `_status: 'draft'`; publish transitions to `'published'`; create with slug `admin` and
  `app-tokens` both rejected by validation (the denylist mechanism itself, not just its
  downstream route effect); a non-reserved slug still creates fine (denylist isn't
  over-broad).
- 2026-07-17 — Step 2 (Access control): access control was already correct as shipped in
  Step 1 (`canReadMarketingPage`: published-or-admin; `isAdmin` on create/update/delete) —
  this step is `access-matrix.mjs`'s new marketing-pages block, extending the existing
  self-bootstrapping admin/reader fixtures. 6 new assertions: admin creates one published
  + one draft page; anonymous list excludes the draft; anonymous direct-read of the draft
  by ID is not-found (404); reader gets 403 on create/update/delete. Full
  `access-matrix.mjs` run: 40/40 (34 pre-existing + 6 new), no regressions.
- 2026-07-17 — Step 3 (Public SSR rendering + `/` serves the homepage unconditionally):
  `src/functions/marketingPage.functions.ts` (`getMarketingPageBySlugFn`, converts every
  richText block to HTML server-side via `convertLexicalToHTMLAsync` — first-party,
  already-shipped with `@payloadcms/richtext-lexical`, no new dependency, sidesteps the
  CJS-in-server-route crash class), `src/components/MarketingBlocks.tsx` (shared
  renderer for all 5 block types, `lucide-react` icon lookup by name). `src/app/
  $slug.tsx` (public slug route) and `src/app/index.tsx` (replaced — `/` now
  unconditionally renders the `home`-slug page, no auth-check, per the binding
  sequencing note; the pre-Step-3 passkey-UI content is preserved in git history for
  Step 4 to pull from). Both routes `throw notFound()` on a missing/draft page.
  **Real Payload drafts gotcha hit and resolved while writing the gate** (not a Payload
  bug — my own first test used the wrong mechanism): editing a draft-without-publishing
  must go through `PATCH ?draft=true` (creates a new unpublished revision, current
  `_status` value `'changed'`), NOT a data-field write of `_status: 'draft'` (which
  actually unpublishes the doc, destroying the previously-served published snapshot —
  confirmed this really does empty the public route when done wrong). Verified against
  the docs correctly on retry; not logged to `docs/payload-v4-feedback.md` since this is
  expected, documented Payload behavior, not friction with the framework itself.
  Confirmed existing routes (`/reader`, `/feeds`, `/login`) still resolve, unshadowed by
  the `$slug` catch-all. Gate `scripts/gate-pages-render.mjs` 11/11: homepage + a
  supporting page both serve content AND `<title>`/meta description in raw HTML (no JS,
  plain `fetch`); edit-then-republish is live on the next request with no rebuild; old
  content stops serving after republish; an unpublished draft edit (`?draft=true`) never
  leaks to the public route, which keeps serving the last published content unchanged.
  `pnpm typecheck` clean, `pnpm test` 30/30 (no regressions). `gate-d-passkey.mjs` is
  EXPECTED broken right now (`index.tsx` no longer has passkey UI) — Step 4 retargets it;
  not run this step.
- 2026-07-17 — Step 4 (Relocate the authenticated home; `/` gains auth-awareness):
  Prompt/banner moved from the old `index.tsx` into `src/app/reader.tsx` (top of the
  page, above the existing `templateFallbackWarning` banner) — same state machine
  (`passkeyPromptDismissed`/`passkeyPromptDeferred` → `showPasskeyPrompt`/
  `showPasskeyBanner`), reusing the reader's existing `/api/users/me` fetch rather than
  a second one. New `src/app/account.tsx` (`/account`): passkey list/add/remove +
  sign-out, auth-guarded (logged-out → `/login`). `src/app/index.tsx` gains the
  auth-redirect layered on Step 3's route: an authenticated visitor's marketing content
  still renders unconditionally in SSR (a client `useEffect` redirects AFTER render, not
  a render gate — gating render behind the auth check would have broken Step 3's
  already-proven no-JS SSR guarantee for every visitor, not just fixed it for logged-in
  ones; caught and fixed before shipping it that way). `login.tsx`'s three existing
  `/`-redirects left untouched, as planned — they now correctly chain through the new
  check to `/reader`.

  `scripts/gate-d-passkey.mjs` retargeted (prompt/banner assertions now check `/reader`;
  enroll-from-banner asserts the banner clearing, not an inline list, since the list
  lives on `/account` now; sign-out/passkey-sign-in/remove all navigate through
  `/account` first) — trimmed the route-matrix assertions out entirely once
  `scripts/gate-pages-relocate.mjs` (new, Step 4's own gate) was written to own that
  half exclusively, so the two scripts don't duplicate assertions. `gate-pages-relocate.mjs`
  asserts the full route matrix for BOTH roles: logged-out `/` = homepage (no passkey
  UI) and `/account` → `/login`; a reader-role account's `/` → `/reader` and `/account`
  shows management; the SAME session promoted to admin (via the admin JWT, no re-login
  needed — a role change takes effect on the next `/api/users/me` fetch) confirms `/` →
  `/reader` holds for admin too and `/admin` stays directly reachable.

  Two real bugs found and fixed while writing these gates (not Payload/framework issues
  — both were on the gate-script side): (1) my retargeted `gate-d-passkey.mjs` initially
  clicked "Sign in with a passkey" immediately after `waitForURL` landed on `/login`,
  without waiting for the page to actually finish loading/hydrating — added
  `waitForLoadState('networkidle')` after each post-sign-out landing on `/login`, matching
  the original v1 gate's more careful pattern I'd initially dropped. (2) this gate script
  alone (unlike every other gate in this repo) never reset the `rateLimit`/
  `authOtpCounters` Mongo collections before running; it had been silently relying on
  low-enough IP-wide OTP-send counts, and finally hit the real limit after this session's
  cumulative OTP volume across all of v1 + v1.5 — added the same reset preamble every
  other gate already uses.

  Gates: `gate-d-passkey.mjs` 13/13, `gate-pages-relocate.mjs` 10/10. Regression: `pnpm
  typecheck` clean, `pnpm test` 30/30, and — since `reader.tsx` changed substantially —
  explicitly re-ran every v1 gate that exercises it: `gate-triage.mjs`,
  `gate-reader-unread.mjs`, `gate-save.mjs`, `gate-tokens.mjs`, `gate-pwa-shell.mjs`, all
  still green, no regressions. Full v1.5 Phase 1 battery re-confirmed green:
  `gate-pages.mjs`, `access-matrix.mjs`, `gate-pages-render.mjs`.

**Phase 1 (Marketing pages foundation) code complete.** All 4 steps gated green.
AC ledger: 1, 2, 3, 4 fully proven, no open items. Ready for phase code review.

## Review log

- 2026-07-17 — changes requested — 1 blocking / 8 advisory (JIT review: Step 3's gate
  curls `/` and asserts marketing content, but `/` is `src/app/index.tsx` — a
  `$slug.tsx` catch-all can't match the empty root path — and the plan left the actual
  `index.tsx` replacement to Step 4, making Step 3's own gate unpassable in isolation, a
  real circular dependency, not a documentation nit. Advisories: `login.tsx`'s three
  `/`-redirects unmentioned in Step 4's file list; no slug-collision guard against
  reserved app-route words; several block sub-fields left untyped with no `maxLength`;
  Risks table listed `/demo` as a currently-existing route (it doesn't exist until v1.5
  Phase 3); AC 3's admin-redirect clause not distinctly gated (only reader-role implied);
  the published-OR-`_status`-missing rule confirmed harmless-but-unnecessary for a fresh
  collection (self-identified correctly by the plan already); Step 4 sized larger than
  the other three; the CJS-in-server-route crash class unmentioned for the new SSR
  loader. Starting-state correction (index.tsx hosts everything, reader.tsx has nothing,
  gate-d-passkey.mjs targets `/`) confirmed accurate against the real code.
- 2026-07-17 — revised: resolved the circular dependency by moving the `index.tsx`
  swap into Step 3 itself, unconditionally (no auth-check yet — an accepted, deliberately
  temporary intra-phase state, never shipped or reviewed on its own). Step 4 becomes pure
  relocation: prompt/banner into `reader.tsx`, `account.tsx`, the auth-redirect layered
  onto Step 3's now-real `/` route, retargeted `gate-d-passkey.mjs`. Traceability updated
  to match. Advisories folded: `login.tsx`'s three redirect targets named explicitly and
  left untouched by design (they now correctly chain through the new auth-redirect); a
  slug reserved-word denylist added to Step 1 (prevents the TanStack-precedence masking
  risk structurally rather than only detecting it after the fact); block sub-fields typed
  explicitly with `maxLength` on the two textarea-shaped fields; Risks table corrected on
  `/demo`'s actual status and gains the slug-denylist + CJS-crash-class rows; Step 4's
  gate now explicitly asserts both `reader`- and `admin`-role redirects.
- 2026-07-17 — re-review: changes requested — 1 blocking / 2 advisory (prior blocking
  finding confirmed resolved: Step 3's `index.tsx` swap is genuinely self-contained, no
  other test/script asserts against `/` or `index.tsx` besides `gate-d-passkey.mjs`. New:
  the Step 1 denylist, checked directly against `src/app/`'s real route list rather than
  assumed, was missing `app-save`, `app-tokens`, `auth-meta`, `app-outbox`, `api`, and
  `auth` — each a real single-segment route a marketing-page slug could silently mask,
  exactly the failure mode the denylist exists to prevent. Advisories: the
  `featureSection` icon sub-field still had no declared type; no stated
  case-sensitivity/slash rule for the denylist comparison.
- 2026-07-17 — revised: denylist and the Risks table's parallel route list both
  corrected to the full, directly-checked route set; noted that two-segment `app-*`
  prefixes are safe by construction (no bare route exists for them). `icon` typed as a
  Lucide icon-name string (`lucide-react` already a dependency) rather than left
  unspecified. Slug comparison specified as case-insensitive; slug values noted as never
  containing `/` in practice.
- 2026-07-17 — second re-review: changes requested — 1 blocking / 0 new advisory (round
  2's denylist-completeness finding independently re-verified resolved against the full,
  freshly-enumerated route list; `icon` typing and case-sensitivity advisories both
  confirmed folded). New, in the exact section just fixed: the Risks table's parallel
  route list — meant to mirror Step 1's denylist — omitted `/admin`, even though `/admin`
  is a real route (`admin.index.tsx`/`admin.$.tsx`) and IS in Step 1's own denylist one
  paragraph earlier. A non-blocking note also flagged that no gate directly asserts the
  denylist's rejection behavior itself (only inferred downstream from route resolution).
- 2026-07-17 — revised: `/admin` added to the Risks table row, with a note that the two
  lists are now identical and kept in sync deliberately (a mismatch here recurred once
  already). Step 1's gate gains a direct assertion: creating a page with a denylisted
  slug is rejected by validation, not only inferred later from a route never rendering.
- 2026-07-17 — third re-review: **approved** — 0 blocking / 0 new advisory. Both
  previously-recurring issues given one final independent, from-scratch verification:
  the route denylist (fresh enumeration from `src/app/`, `src/app/_payload/`, and
  `src/routeTree.gen.ts` — 10 real single-segment routes, matching Step 1's paragraph
  and the Risks table row exactly, no gaps or phantom entries) and the Step 3/Step 4
  sequencing (Step 3 genuinely self-contained — its gate depends on nothing Step 4
  provides; Step 4 depends only on Step 3's now-real `/` route). Also confirmed: the new
  slug-denylist gate assertion doesn't conflict with Step 2's access-control model
  (field-level validation vs. access control are orthogonal); `reader.tsx`'s
  `templateFallbackWarning` genuinely is the only existing top-of-page banner, consistent
  with Step 4's placement instruction; AC ledger and Traceability read as fully
  self-consistent across the current Step 1-4 text. **Phase 1 plan approved — ready for
  `/eng:implement-plan`.**
- 2026-07-17 — code review: **approved** — 0 blocking / 5 advisory (diff `4dea21f..HEAD`,
  all 4 steps: the two highest-risk items both verified correct — `getMarketingPageBySlugFn`
  uses `overrideAccess: false` (not `true`), so anonymous requests are genuinely
  constrained to published-only, no draft leak; `index.tsx` renders `<MarketingBlocks>`
  unconditionally with the auth-redirect isolated in a post-mount `useEffect`, preserving
  the no-JS SSR guarantee for every visitor, not just fixing the redirect for logged-in
  ones. No new npm dependency added; the relocated passkey state machine verified
  identical to the v1 original via `git show`; generated Payload types back every
  block-field access. 2 advisories fixed inline (not deferred): `MarketingBlocks.tsx`'s
  `featureSection`/`faqList`/`waitlistCta` render paths had zero committed gate
  coverage (only `richText` and a content-unasserted `heroWithVideo` were ever
  constructed by any gate) — `gate-pages-render.mjs`'s `home` fixture now uses all 5
  block types with a marker assertion per type, including a real lucide-react `<svg>`
  render check for the icon lookup (16/16, up from 11/11); `access-matrix.mjs`'s
  anonymous-draft-read assertion accepted `[403, 404]` where AC 2 specifies exactly 404
  — pinned to the precise status. 3 advisories accepted as non-blocking (all cosmetic,
  confirmed already gate-covered where it matters): the unknown-`blockType` throw in
  `marketingPage.functions.ts` is currently unreachable (Payload's schema constrains
  `blockType` to the 5 defined blocks) and asymmetric with the client's graceful skip;
  `account.tsx` briefly paints an empty shell before its redirect fires for an
  unauthenticated visitor (the guard itself works, confirmed by
  `gate-pages-relocate.mjs`); the slug denylist omits `/_payload` (a `_payload` slug is
  far-fetched and would just be unreachable under TanStack's static-route priority, not
  a real collision). **Phase 1 code review clean — ready to close.**
