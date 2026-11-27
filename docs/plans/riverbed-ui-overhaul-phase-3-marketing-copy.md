---
title: Riverbed UI overhaul — Phase 3: Marketing redesign and live copy
status: approved
spec: ../specs/riverbed-ui-overhaul.md
phase: 3
asana: 1216694160446877
created: 2026-07-18
updated: 2026-07-24
---

# Phase 3 — Marketing redesign and live copy

Restyle the public marketing surfaces on the Phase 1/2 design system, replace the v1.5
placeholder copy with launch-grade writing, and add the new `/features` page. The pages stay
Payload-block-driven so copy edits publish without a deploy. (Coarser than Phases 1-2 by
design; its just-in-time review-plan pass adds detail against the codebase as it stands.)

**Resumed 2026-07-23 after the reader-v2/v3/v4 detour, and re-scoped.** Steps 1-2 (marketing
restyle AC 12, launch copy AC 13) were completed 2026-07-19 and are in the tree (commits
`b71eaea`, `53956fa`); Step 3 (the marketing checkpoint) was WIP when the project paused to
pivot to reader-v2 (`5868ee2`). Resuming now folds in the `/features` page added at the
2026-07-23 design pass: ACs 29-31 join this phase, a new build step (Step 3) is inserted, and
the checkpoint + Lighthouse steps (renumbered 4 and 5) extend to cover `/features`.

## AC ledger

- **Closes:** AC 12, 13, 14, 15, 29, 30, 31
- **Open after this phase:** AC 16-22

## Context (verified 2026-07-18; JIT-reconfirmed against the post-Phase-2 repo 2026-07-19)

- Marketing pages render from the `MarketingPages` collection (v1.5 Phase 1;
  `versions: { drafts: true }`) through the block set: hero-with-video, feature, rich
  text, FAQ list, waitlist CTA. Routes: `/` (homepage) and `/$slug` (privacy, FAQ).
- **Exact file paths in the current repo (the four Phase 3 owns to restyle + de-inline):**
  - `src/app/_frontend/index.tsx` — homepage route
  - `src/app/_frontend/$slug.tsx` — privacy/FAQ route
  - `src/components/MarketingLayout.tsx` — shared nav/footer chrome (used ONLY by the two
    `_frontend` routes, not `__root.tsx`, so restyling it carries no risk to the authed app
    surfaces)
  - `src/components/MarketingBlocks.tsx` — block renderers
- **Second block-registration point (added at the 2026-07-24 JIT review, B1):**
  `src/functions/marketingPage.functions.ts` — the server-side loader every marketing route
  renders through. It carries the `RenderedBlock` discriminated union AND the `switch` in
  `getMarketingPageBySlugFn` that converts raw Payload blocks to rendered ones, guarded by
  `default: throw new Error("Unknown marketing page block type: …")` (~lines 114-118). Step 3's
  new block types MUST extend both the union and the switch here, or the `features` route 500s on
  the first deep-dive/grid block. Not one of the four restyle files, but Step 3 owns editing it.
- All four still carry inline `style=` today (JIT-confirmed 2026-07-19 via
  `grep -rnE "style=(\{\{|\")" src/app src/components`); Phase 2 deliberately left them, its
  AC 6 allowlist covering only the four app surfaces. De-inlining them is Phase 3's job.
- Tailwind renders on these routes already (Phase 1/2 shipped Tailwind-styled surfaces under
  the same `__root.tsx` + `globals.css?url` `_frontend` wiring), so moving inline styles to
  classes is not a new-rendering risk.
- v1.5 Phase 2 shipped the placeholder copy with Nick's real-copy sign-off tracked as a
  separate open Asana task; AC 13 supersedes and closes it.
- Copy rule (global + spec): no em-dashes anywhere; restructure the sentence.
- **Marketing regression harness (must survive the restyle unchanged):** the existing gates
  that assert against these four files and the preserved test contract are
  `gate-pages-render.mjs` (block testids `block-hero`/`block-feature`/`block-richtext`/
  `block-faq`/`block-waitlist-cta`, the `<svg class="lucide lucide-rss">` shape, and the
  draft-vs-published round trip), `gate-pages-relocate.mjs` (`marketing-page` testid),
  `gate-content.mjs` (rendered-HTML em-dash scan `EM_DASH_RE` + `marketing-footer` testid),
  `gate-video-embed.mjs` (`hero-video`/`hero-video-play`, LCP-not-video), `gate-seo.mjs`
  (title/meta/OG), and `gate-waitlist.mjs`. These are the regression set Steps 1-2 re-run.

### `/features` context (added 2026-07-23)

- **Staleness check for the JIT review-plan:** reader-v2/v3/v4 landed on top of this branch
  since 2026-07-19 but did NOT touch the four marketing files (verified: `git log
  project/riverbed-ui-overhaul..project/riverbed-reader-v3 -- <the four files>` is empty), so
  Steps 1-2's output stands. The design-system `globals.css` did move twice in the reader work
  (article-sheet contrast), so the review-plan must reconfirm the marketing tokens the restyle
  relies on are unchanged before trusting the Step 1-2 green state.
- **Approved design** is pulled to `docs/design/components/`: `MarketingFeatures.jsx`/`.d.ts`
  (the full page: centered header, three deep-dive rows, six-item capability grid, reused
  waitlist band), `MarketingLayout.d.ts` (the nav now takes a `nav` array + `active` label and
  a theme toggle), `WaitlistCTA.d.ts`, and the shared `marketingKit.jsx` (tokens/logo/motif/
  icons/button styles). Heavier page mockups (`MarketingHome`, full `MarketingLayout`, etc.)
  pull just-in-time at implement if needed. **The pulled copy is illustrative placeholder and
  carries em-dashes (spec AC 29 note); the launch copy for `/features` is authored em-dash-free
  in this phase.**
- **`/features` data model (spec AC 29):** a `features` entry in the existing `MarketingPages`
  collection (drafts/versions, admin-only writes, public reads published-only, same access
  control the regression `access-matrix`/`gate-pages*` already prove), its body built from NEW
  block types for the three deep-dive rows and the six-item capability grid, plus the existing
  waitlist-cta block. It renders through a dedicated `/features` route, NOT the generic
  `$slug` route (which cannot express the bespoke layout). `pnpm generate:types` after the
  block-type change; Payload facts from the Payload skill, not context7.
- **Editable surface (spec AC 29):** ALL visible page copy is Payload-managed (header eyebrow/
  H1/subhead, each deep-dive eyebrow/title/body/points, the capability heading/sub and six
  items, the CTA band copy, plus the per-page title/meta/OG as SEO fields). The ONLY hardcoded
  content is the three decorative row visuals (markdown-card, file-tree, density-preview), which
  go on the AC 6 allowlist with a one-line reason each.
- **Nav (spec AC 30):** `MarketingLayout` gains a Features item linking `/features`, active on
  that route, in BOTH desktop and mobile chrome; it renders on every marketing AND blog page.

## Steps (outline)

### 1. Restyle marketing surfaces (AC 12)

Restyle the homepage blocks, privacy, FAQ, and shared nav/footer on the design system (big
type, generous buttons, strong contrast per the references), keeping them block-driven. The
restyle must preserve every marketing testid and the `lucide-rss` svg shape (the regression
gates below are the guard). **Gate (AC 12):**
- (a) an admin copy edit publishes and appears on the page without a deploy (the draft-vs-
  published round trip `gate-pages-render.mjs` already exercises, observed);
- (b) `grep -rnE "style=(\{\{|\")" src/app src/components` returns nothing in the four
  marketing files (`src/app/_frontend/index.tsx`, `src/app/_frontend/$slug.tsx`,
  `src/components/MarketingLayout.tsx`, `src/components/MarketingBlocks.tsx`), with no new
  entries added to the Phase 2 allowlist;
- (c) the marketing regression suite passes unchanged: `gate-pages-render.mjs`,
  `gate-pages-relocate.mjs`, `gate-content.mjs`, `gate-video-embed.mjs`, `gate-seo.mjs`,
  `gate-waitlist.mjs` all green.

Restyle screenshots (pre-copy, both themes, desktop + mobile) are captured here for use at
the Step 4 checkpoint, but Step 1 closes on (a)-(c) alone; Nick's screenshot approval is the
Step 4 gate, not this one.

### 2. Launch copy pass (AC 13)

**Establish the Riverbed marketing voice first.** The register is currently only sketched in
`personal/riverbed/design/brand-guide.md` (Voice section: plain, active, specific; no
em-dashes), which explicitly defers the full register to this phase. Flesh that section **in place inside
`brand-guide.md`** (a short marketing-voice register: landing-page / SaaS voice, distinct
from the vault's other writing registers, none
of which fit marketing copy) before drafting, so Phase 4 (blog) reuses the same file. Then
rewrite homepage, FAQ, and privacy to shippable quality (no lorem, no em-dashes). **Gate
(AC 13):**
- (a) `gate-content.mjs` green — its `EM_DASH_RE` scan over the rendered marketing HTML
  enforces the no-em-dash rule mechanically, so the copy cannot ship with one. (Only this
  gate re-runs here, not Step 1's full six: the copy pass is a data-only edit in the
  `MarketingPages` collection and touches no component, testid, or block markup, so the
  other five gates' surface is unchanged from Step 1's green run.)
- (b) Nick sign-off on the copy recorded in the execution log;
- (c) on close, complete the v1.5 Phase 2 placeholder-copy Asana task.

### 3. Build the `/features` page (ACs 29, 30, and AC 31's copy + meta) — NEW 2026-07-23

Build the Features page per the approved `MarketingFeatures` design (pulled to
`docs/design/components/`). Read `MarketingFeatures.jsx` for structure; reuse `marketingKit`
patterns already mirrored in the Step 1 restyle. Sub-parts, each contributing to the Step 3
gate:
- (a) **Block types + collection entry:** add new Payload block types to the `MarketingPages`
  block set for the deep-dive row (eyebrow, title, body, bullet points, a `visual` key naming
  which decorative illustration to render) and the capability grid (heading, sub, six items),
  reusing the existing waitlist-cta block for the closing band. Create the `features` entry.
  `pnpm generate:types` clean. Access control unchanged (mirrors `MarketingPages`).
  > [!review] BLOCKING (review-plan 2026-07-24, B1): block types must ALSO be registered in
  > `src/functions/marketingPage.functions.ts` — it carries a second, independent registration
  > point: the `RenderedBlock` discriminated union AND the server-side `switch` in
  > `getMarketingPageBySlugFn` that converts raw Payload blocks to rendered ones, with an
  > exhaustiveness guard `default: throw new Error("Unknown marketing page block type: …")`
  > (~lines 114-118). Both `index.tsx` and `$slug.tsx` (and the new `features.tsx`) render THROUGH
  > this function. Extend the union + switch here for each new block type, or `/features` throws a
  > 500 on first render of a deep-dive/grid block. Add this file to the Context inventory too.
- (b) **Route + renderers:** a dedicated `src/app/_frontend/features.tsx` route that loads the
  `features` entry via `getMarketingPageBySlugFn` and renders its blocks on the design system
  (new renderers in `MarketingBlocks.tsx` or a features-scoped renderer), no ad-hoc inline
  `style=`. Because that loader is the render path, the `RenderedBlock` union + conversion switch
  in `src/functions/marketingPage.functions.ts` must be extended for the new block types as part
  of this sub-part (see Context / B1) — verify `/features` renders without the unknown-block-type
  throw. The three decorative visuals (markdown-card, file-tree, density-preview) are the ONLY
  hardcoded content and go on the AC 6 allowlist with a one-line reason each. Stable
  `data-testid`s on the header, each section, and the grid.
- (c) **Nav system + Features item:** `MarketingLayout.tsx` today is a SINGLE fixed header with
  no `nav` array, no `active` prop, and no mobile/hamburger chrome (one DOM tree for every
  viewport). The approved `MarketingLayout.d.ts` introduces `nav: MarketingNavItem[]`, `active`,
  and a `mobile?` variant where the mobile menu is a SEPARATE rendered tree (a hamburger/drawer),
  not responsive CSS on the one tree. So this sub-part is **build the nav-array + mobile-menu
  system per the approved design, then add the Features item** (→ `/features`), active on that
  route, present in BOTH the desktop nav and the mobile drawer, rendered on every marketing AND
  blog page. **Testid strategy (pins B2):** the two trees carry DISTINCT testids —
  `nav-features` on the desktop nav item, `nav-features-mobile` on the drawer item — so
  `gate-features.mjs`'s Playwright queries never hit strict-mode "multiple elements match." The
  Step 3 gate's nav checks below query each tree by its own testid. (Sizing note, A3: this is a
  nav-system build, not a one-line item addition.)
- (d) **Copy + meta:** author launch-grade `/features` copy (em-dash-free, in the marketing
  register from Step 2's `brand-guide.md`) into the `features` entry, and per-page title/meta/OG
  as SEO fields; extend `scripts/seed-marketing-copy.mjs` so the approved copy is a
  version-controlled seed like the other pages. **Ordering (A2):** that script is PATCH-only
  today (`idFor(slug)` then update; it `process.exit(1)`s if the doc is missing, no create
  branch), so the `features` entry must already exist from sub-part (a) before the extended seed
  first runs — either create the entry in (a) first, or add a create-if-missing/upsert branch to
  the script so it is re-run-idempotent.

**Gate (ACs 29, 30, 31-copy/meta):** a new `scripts/gate-features.mjs` (Playwright, dev app)
asserts, all green:
- the route renders the header, three deep-dive sections, and the six-item grid on the design
  system, with the stable testids;
- editing the hero H1 AND a deep-dive body field in admin and publishing surfaces both changes
  with no deploy (the round trip `gate-pages-render.mjs` models);
- a grep confirms NO visible copy string is hardcoded in `features.tsx` (only the three
  decorative visuals remain), AND `grep -nE "style=(\{\{|\")" src/app/_frontend/features.tsx`
  is clean (no new AC 6 allowlist entries beyond the three visuals);
- the Features nav item (`nav-features`) renders on the homepage, `/features`, and a `$slug`
  page, active only on `/features`; the mobile drawer item (`nav-features-mobile`) renders and is
  reachable via the hamburger. **The `/blog` sub-check (spec AC 30) is proven by inspection this
  phase (A1, Nick's call 2026-07-24):** `/blog` does not exist until Phase 4, so the gate asserts
  the nav is emitted by the shared `MarketingLayout` that every marketing AND blog page renders
  through (a code-level check that the blog routes will inherit it); the LIVE `/blog` render of
  the item is deferred to Phase 4's review-plan/gate. Recorded in the Traceability table;
- the rendered `/features` HTML has no em-dashes (an `EM_DASH_RE` scan like `gate-content.mjs`);
- the `<head>` carries the per-page title/meta/OG (checked against an OG-preview validator on a
  local production build).

Plus: `pnpm generate:types`, `pnpm typecheck`, `pnpm test` green, and the Step 1 marketing
regression suite still green (the new block types must not break the existing pages). Restyle
screenshots of `/features` (both themes, desktop + mobile) captured here for the Step 4
checkpoint.

### 4. Marketing checkpoint (AC 14, and AC 31's checkpoint) — was Step 3

Present the homepage AND `/features` (both themes, desktop + mobile, using the Step 1/Step 3
restyle screenshots refreshed with the launch copy) to Nick; iterate; fold taste fixes into
`docs/design/brief.md`. **Gate (AC 14 + AC 31 checkpoint):** execution-log entry with approval +
corrections covering both the homepage and `/features`.

### 5. Production Lighthouse (AC 15, and AC 31's Lighthouse) — was Step 4

Serve a production build (`pnpm build`, then serve the built output) and run Lighthouse.
**Gate (AC 15 + AC 31 Lighthouse):** `npx lighthouse http://localhost:<port>/ --output=json
--chrome-flags="--headless"` returns accessibility ≥ 95 and SEO ≥ 95 on BOTH `/` and
`/features`, scores in the execution log. Also run the accessibility audit on one supporting
page (`/privacy` or `/faq`) so AC 12's "strong contrast" claim for the privacy/FAQ/nav/footer
surfaces is actually verified, not just asserted; log that score too. (Lighthouse CLI via `npx` was
confirmed working on this machine at the Phase 3 JIT review, superseding Phase 2's
"no Lighthouse CLI" note. Fallback if it proves unavailable in the live session:
`gate-seo.mjs` for the SEO category plus axe-core for accessibility, recorded as an explicit
substitution in the log.)

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 12 | Step 1 gate (edit-publish round trip + de-inlined + marketing regression suite green) |
| 13 | Step 2 gate (em-dash scan + copy sign-off; v1.5 task closed) |
| 14 | Step 4 gate (checkpoint approval, home + `/features`) |
| 15 | Step 5 gate (Lighthouse a11y/SEO ≥95 on `/` and `/features` + a11y on one supporting page) |
| 29 | Step 3 gate (`/features` route + block-driven entry + all-copy-editable round trip + no hardcoded copy + no inline styles) |
| 30 | Step 3 gate (Features nav item + active state, desktop `nav-features` + mobile `nav-features-mobile`, live on marketing routes; the `/blog` render proven by shared-`MarketingLayout` inspection this phase, live-verified in Phase 4 — A1) |
| 31 | Step 3 gate (`/features` meta/OG + em-dash-clean copy) + Step 4 (checkpoint) + Step 5 (Lighthouse ≥95) |

## Risks

| Risk | Fallback |
| --- | --- |
| Marketing checkpoint (Step 3) stalls | Phase parks `blocked` per the attended-checkpoint rule |
| Copy sign-off (Step 2) stalls | Phase parks `blocked`; note that this also leaves the v1.5 Phase 2 placeholder-copy Asana task carried open until the sign-off lands |
| SEO score gated by something set outside this phase (meta, OG from Phase 1) | Phase 1 shipped OG/meta; if a specific SEO item is missing, fix it here as part of Step 5 rather than deferring |
| New `/features` block types break the existing marketing pages | Step 3 gate re-runs the Step 1 marketing regression suite; a break fails the gate before the checkpoint |
| New block type registered in the collection but NOT in `marketingPage.functions.ts` → `/features` 500s on the unknown-block-type throw (B1) | Step 3(b) extends the `RenderedBlock` union + switch in that file and the gate verifies `/features` renders without the throw; the exhaustiveness `default` makes a miss a loud immediate failure, not a silent one |
| Same nav testid in the desktop + mobile trees → `gate-features.mjs` Playwright strict-mode collision (B2) | Distinct testids `nav-features` / `nav-features-mobile`; the gate queries each tree by its own |
| `/features` bespoke layout tempts inline styles or hardcoded copy | Step 3 gate greps `features.tsx` for both (inline `style=` and any hardcoded visible copy string); only the three allowlisted decorative visuals may remain |
| Lighthouse CLI unavailable in the live session | Substitute `gate-seo.mjs` (SEO) + axe-core (a11y), recorded as an explicit substitution in the log |

## Verification

Marketing surfaces restyled with no inline `style=`; copy launch-grade and em-dash-free with
Nick's sign-off; the `/features` page built (block-driven, all copy editable, Features nav item,
per-page meta/OG, em-dash-free) and gated by `gate-features.mjs`; homepage AND `/features`
checkpoint approved; production Lighthouse a11y ≥95 and SEO ≥95 on `/` and `/features`; the v1.5
placeholder-copy Asana task closed.

## Execution log

### Step 1 — Restyle marketing surfaces (AC 12) — DONE 2026-07-19

Restyled the four marketing files onto the Confluence design system (Geist Sans chrome,
river-blue primary, ember reserved for the save-with-why accent), keeping every block
Payload-driven and every preserved testid intact. Signature: the river-to-ember "current"
(a gradient rule) echoing the reader's active-feed marker, used once on the footer and once
on the waitlist card. Files touched (all four, exclusively):
`src/components/MarketingLayout.tsx` (sticky brand-lockup nav + footer), `src/components/MarketingBlocks.tsx`
(hero/feature/richText/faq/waitlist), `src/app/_frontend/index.tsx` + `src/app/_frontend/$slug.tsx`
(de-inlined the `notFoundComponent` styles). Copy is still the v1.5 placeholder (DB-driven;
Step 2 replaces it).

- **AC 8 allowlist:** the marketing brand mark is one allowlisted inline logo SVG, defined
  as a local `Mark` component in `MarketingLayout.tsx` (used by nav + footer). Same
  justification the reader's logo carries: a two-tone token-driven mark (`fill-primary` /
  `fill-ember`) that re-tints in dark mode, which a static asset cannot. No other hand-authored
  `<svg>` added; feature icons remain lucide-react via the `Icon` lookup.
- **AC 6 allowlist:** unchanged. The four marketing files now contain ZERO inline `style=`
  (no new allowlist entries). The poster on the hero video stays a real CSS background-image
  but as a Tailwind utility (`bg-[url(/video/riverbed-walkthrough-poster.jpg)]`), so it is a
  class, not an inline style, and still satisfies gate-video-embed's computed-background check.

**Gate (a) — edit-publish round trip:** `node scripts/gate-pages-render.mjs` →
`ok: edited + re-published content is live with no rebuild`, `ok: old content no longer served
after republish`, `ok: unpublished draft edit does not leak to the public route`. PASS.

**Gate (b) — no inline style in the four files:**
`grep -nE "style=(\{\{|\")" src/app/_frontend/index.tsx src/app/_frontend/$slug.tsx src/components/MarketingLayout.tsx src/components/MarketingBlocks.tsx`
→ no matches. (The only inline styles left in `src/` are `demo.tsx` — Phase 5's to de-inline —
and `reader.tsx`'s two dynamic virtualizer values, Phase 2's recorded allowlist.) PASS.

**Gate (c) — marketing regression suite unchanged, all green:**
- `gate-pages-render.mjs` → all assertions passed (incl. `<svg class="lucide lucide-rss">` shape)
- `gate-pages-relocate.mjs` → all assertions passed
- `gate-content.mjs` → all mechanical assertions passed (em-dash scan green; Nick sign-off is Step 2)
- `gate-video-embed.mjs` → all assertions passed (poster-as-CSS-bg preserved, LCP is not the video)
- `gate-seo.mjs` → all scripted assertions passed
- `gate-waitlist.mjs` → all assertions passed

**Also:** `pnpm typecheck` → 0 errors; `pnpm test` (vitest) → 41/41 passed. Screenshots
captured (home light+dark desktop, home mobile 390px, /faq, /privacy) at `/tmp/rb-shots/after/`
for the Step 3 checkpoint. Hero poster renders in both themes; both themes drive from the one
token set. **Step 1 gate satisfied.**

### Step 2 — Launch copy pass (AC 13) — DONE 2026-07-19

- **Voice register established** in `personal/riverbed/design/brand-guide.md` (Voice section):
  a marketing/site register on top of the vault universal rules (product voice, second person,
  sentence case, lead with what it does, no fake urgency / invented social proof, honesty as a
  selling point). Grep pass + `gate-content.mjs` enforce the no-em-dash rule.
- **Nick signed off on the copy 2026-07-19** ("Approve the copy, keep the hero headline").
  Launch copy covers home (hero "Read the river. Save it to your vault." + subheading, feature
  section + 4 labels, a values richText beat, waitlist CTA), FAQ (expanded 2 → 4 Q&A), privacy,
  and the home meta title/description. Contractions restored to match approval; em-dash-clean.
- **Published to the marketing-pages collection** and captured as a reproducible, version-
  controlled seed at `scripts/seed-marketing-copy.mjs` (the pages are DB-driven and admin-
  editable, but the approved starting copy lives in the repo so it survives dev churn and is
  re-appliable for the prod deploy). Verified via the anonymous published read that the page
  loader serves the real copy on all three pages, and by rendered screenshots (`/tmp/rb-shots/final/`).

**Gate (a) — `gate-content.mjs` green:** the em-dash scan (`EM_DASH_RE`) over the rendered
homepage, privacy, and FAQ passed (`ok: ... has no em-dashes` x3). NOTE: `gate-content.mjs`
SEEDS its own `[PLACEHOLDER COPY]` fixtures as setup, so a later run reverts the dev DB to
placeholder; re-run `scripts/seed-marketing-copy.mjs` to restore the real copy. The real copy
is the approved artifact (seed script + this log), not the transient dev-DB state.
**Gate (b) — Nick sign-off:** recorded above.
**Gate (c) — v1.5 Phase 2 placeholder-copy Asana task closed:** subtask `1216673493866863`
("Riverbed v1.5: approve homepage/privacy/FAQ copy + coming-soon wording") completed with a
note. **Step 2 gate satisfied.**

### Step 3 — Build the `/features` page (ACs 29, 30, 31-copy/meta) — DONE 2026-07-24

Built on branch `project/riverbed-reader-v3` (the stack tip). Dev server on `:3200`, restarted
after the collection change (the documented `payload.config.ts`-not-hot-reloaded gotcha bit once:
the first render returned an empty shell until the restart picked up the new block schema).

- **(a) Block types + registration (B1):** added three block types to `MarketingPages.layout` —
  `featuresHeader` (eyebrow/heading/subheading), `featureDeepDive` (eyebrow/title/richText body/
  points array/`visual` select feeds|keep|vault/`flip`), `capabilityGrid` (heading/sub/items
  array of icon+title+body). Registered them in BOTH places: the `RenderedBlock` union AND the
  conversion `switch` in `src/functions/marketingPage.functions.ts` (the second registration point
  B1 flagged). `pnpm generate:types` clean; generated shapes match the switch reads
  (`points[].point`, `items[]`, `visual`, `flip`). Access control unchanged (inherits
  `MarketingPages`).
- **(b) Route + renderers:** `src/app/_frontend/features.tsx` (a dedicated STATIC route, wins over
  `$slug`) loads slug `features` via `getMarketingPageBySlugFn` and renders `MarketingBlocks`.
  Three new renderer cases in `MarketingBlocks.tsx` (header, deep-dive row, capability grid), all
  on design-system tokens, no inline `style=`. The three decorative visuals (density-preview,
  markdown-card with the ember why-line, file-tree) are Tailwind-classed components in
  `MarketingBlocks.tsx` — the only hardcoded content, allowlisted. Stable testids:
  `block-features-header`, `block-feature-deepdive` (×3, each with `data-visual`),
  `block-capability-grid`, `capability-item` (×6).
- **(c) Nav system (B2, A3):** rebuilt `MarketingLayout` from a single fixed header into the
  approved nav-array + mobile-drawer design. `NAV_ITEMS` drives both trees; desktop bar
  (`hidden md:flex`) carries `nav-features`, the mobile hamburger (`nav-mobile-toggle`) opens a
  drawer carrying `nav-features-mobile` — distinct testids, so Playwright never hits a strict-mode
  collision. `active="features"` sets `aria-current="page"`. Existing testids preserved
  (`theme-toggle`, `marketing-login-link`, `marketing-footer`, footer links).
- **(d) Copy + meta + seed (A2):** authored em-dash-free launch copy in the marketing register
  into the `features` entry (header, three rows, six capability items, reused waitlist band) +
  per-page metaTitle/metaDescription (OG inherits the absolute site default). Extended
  `scripts/seed-marketing-copy.mjs` with a create-if-missing branch (was PATCH-only) so the
  net-new `features` entry is created idempotently; ran it against `:3200` (POST 201 → published,
  re-runs PATCH).

**Gate — `node scripts/gate-features.mjs` (BASE_URL=:3200): all 41 assertions passed.** Covers:
render (header + 3 deep-dive rows + 6-item grid + reused CTA, all testids, all three visuals, **no
unknown-block-type throw — B1 verified live**); the edit-publish round trip (edited the header H1
AND a deep-dive body, both live with no deploy, old H1 gone, approved copy restored); source
discipline (features.tsx has no inline `style=` and hardcodes none of the page copy — AC 6/AC 29);
nav (renders on `/`, `/features`, `/privacy`; active only on `/features`; in the mobile drawer
after opening the hamburger; the `/blog` sub-check of AC 30 proven by inspection — the item lives
in the shared `MarketingLayout` NAV_ITEMS every marketing+blog page renders through — with the
live `/blog` render deferred to Phase 4 per Nick's 2026-07-24 call); no em-dashes in the rendered
HTML; per-page `<title>` + meta description + absolute og/twitter image tags, title distinct from
the homepage's.

**Also green:** `pnpm generate:types` (clean), `pnpm typecheck` (0 errors), `pnpm test`
(44/44), and the Step 1 marketing regression suite unchanged — `gate-pages-render`,
`gate-pages-relocate`, `gate-content`, `gate-video-embed`, `gate-seo`, `gate-waitlist` all pass
(the new block types do not break the existing pages). Real approved copy re-seeded after
`gate-content` reverted the dev DB to placeholder.

**Screenshots for the Step 4 checkpoint:** `/features` captured both themes × desktop/mobile at
`/tmp/rb-shots/features/` (reduced-motion emulated so the `Reveal` scroll-in sections show in a
full-page shot). Both themes drive from the one token set; the ember accent lands only on the
"keep" row and the CTA current. **Open taste question for the checkpoint:** the approved Claude
Design mockup uses a serif for the `/features` headings, but `brief.md` scopes the serif to the
reading view only (chrome stays Geist Sans); this build follows the brief (sans headings,
consistent with the restyled homepage) and flags the serif-vs-sans call for Nick.

**Step 3 gate satisfied. Steps 4 (checkpoint) and 5 (Lighthouse) are attended and remain.**

### Step 4 — Marketing checkpoint (AC 14, AC 31 checkpoint) — `/features` APPROVED w/ corrections 2026-07-24; homepage REOPENED

Homepage AND `/features` presented to Nick, both themes × desktop/mobile. **`/features`: approved**
("features looks good... this gives me a good look"; copy he will fine-tune later). His corrections
were applied this session and re-verified (gate-features green, typecheck clean, marketing
regression suite green):

- Removed the decorative RSS icon from the header eyebrow.
- **Serif** on the `/features` headings (H1, deep-dive titles, capability heading) — Nick chose
  serif over the brief's sans default; recorded as an allowed `/features` exception in `brief.md`.
- Swapped the too-niche example for a neutral one (the-web-we-lost.md / wired.com)
  in the "keep" card and the vault file-tree.
- Copy truth fixes (an undecided monetization model): dropped "opening in waves" (capability item
  + CTA blurb), "keyboard-first" → "keyboard-friendly" (shortcuts are optional), and "no ads, no
  tracking" → "no algorithm" (the business model is undecided).
- **Theme toggle** now reuses the app's segmented system/light/dark control in the marketing chrome
  (per the design); on mobile it stays in the header outside the nav collapse, no "Theme" label.
- **Nicer mobile nav:** animated drawer (hamburger→X, slide down on open / slide up on close, over
  a tap-to-close scrim), reduced-motion safe.

Taste decisions recorded in `docs/design/brief.md` (2026-07-24 change-log entry).

**Homepage: REOPENED then REBUILT (2026-07-24).** Nick: "the homepage looks nothing like the Claude
Design." The old homepage was the Steps 1-2 restyle (2026-07-19), predating the 2026-07-23 Claude
Design pass. **Rebuilt this session to the approved MarketingHome design** (pulled via DesignSync
from the "Riverbed" project): a two-column hero (serif H1, primary + ghost "Watch the tour" CTA, a
trust line, the real HeroVideo on the right, glow backdrop), a `featureCards` band (eyebrow + serif
H2 "A reader with one strong opinion." + three motif-tile cards), and an `editorialQuote` band (the
centered serif "Blue is the water... Ember is the earth..." statement with the ember phrase
highlighted), then FAQ + waitlist unchanged. Two new block types (`featureCards`, `editorialQuote`)
added to `MarketingPages` + registered in the render switch; the hero keeps `heroWithVideo` (so
`gate-video-embed` still passes). All copy em-dash-free and truth-checked (no "opening in waves").
Verified: marketing regression suite green (incl. `gate-video-embed`, `gate-pages-render`),
`gate-features` green, typecheck + types clean, and **production Lighthouse re-run: `/` = 100 a11y /
100 SEO** (AC 15 holds on the redesign).

**APPROVED by Nick 2026-07-24** — clicked through `/` and `/features` live, "looks good." **AC 14 +
AC 31 checkpoint CLOSED.** With Steps 1-5 all satisfied, Phase 3 is code-complete (ACs 12, 13, 14,
15, 29, 30, 31 all proven). Next: `/eng:review-code` on the phase commits (`a1fc2b8` → `ad3cb5e`),
which closes the Phase 3 Asana subtask (`1216694160446877`) on a clean review. The homepage-redesign
task (`1216837806284194`) is Nick's to close.

### Step 5 — Production Lighthouse (AC 15, AC 31 Lighthouse) — DONE 2026-07-24

Ran against a real production build: `pnpm build` (nitro output generated) served via `pnpm start
--port 3300`; `/features` confirmed rendering on the prod build (header/grid/nav present).
Lighthouse CLI 13.4.1 via `npx`, Chrome = Playwright's bundled Chromium (`CHROME_PATH`),
`--only-categories=accessibility,seo --chrome-flags="--headless=new --no-sandbox"`:

| Page | Accessibility | SEO |
| --- | --- | --- |
| `/` | **100** | **100** |
| `/features` | **100** | **100** |
| `/privacy` (supporting, AC 12 contrast) | **100** | 100 |

Both `/` and `/features` clear the ≥95 a11y and ≥95 SEO floors (AC 15 + AC 31 Lighthouse); the
supporting-page a11y run verifies AC 12's "strong contrast" claim for the privacy/FAQ/nav/footer
surfaces, not just asserts it. **Step 5 gate satisfied.**

## Review log

- 2026-07-24 — review-code APPROVED — 0 blocking / 5 advisory (Opus, phase diff `bcef233..bed4b4d`).
  The phase code reviewed clean: correctness risks (editorialQuote emphasis split, deep-dive flip
  order, mobile-drawer close/reopen race) all sound; NO em-dashes in any product/seed/admin string
  (only code comments); `MarketingPages` access unchanged and correct (isAdmin writes, published-only
  reads; loader `overrideAccess:false` with no user); `RenderedBlock` is a legitimate rendered
  projection, not a hand-rolled generated type; `payload-types.ts` + `routeTree.gen.ts` regenerated,
  not hand-edited. **Advisory 1 CLOSED here** (gate coverage for the new home blocks): `gate-features`
  now asserts `featureCards` + `editorialQuote` render on `/` (no unknown-block throw) and the
  `editorialQuote` emphasis lands in an ember span. Surviving advisories, noted on the Asana subtask:
  (2) `features.tsx` `notFoundComponent` renders one hardcoded error-state string ("The features page
  has not been published yet.") — an error state, not marketing copy, so **allowlisted and outside
  AC 29's editable-copy surface**; (3) the feeds-visual swatch dots use fixed hex (theme-invariant by
  design, inside an allowlisted decorative illustration, not an AC 6 inline-style violation); (4) the
  hero "Watch the tour" label + trust line are hardcoded (AC 12 permits it — only AC 29 requires
  all-copy-editable, and only on `/features`); (5) a harmless dead-defensive ternary. **Phase 3
  subtask (`1216694160446877`) closed on this clean review.**
- 2026-07-24 — approved — 0 blocking / 0 advisory (re-review). Both blockers verified genuinely
  closed against the repo: B1 — the plan now names `src/functions/marketingPage.functions.ts` in
  Context, Step 3(b), and Risks, and the real file's `switch (block.blockType)` (line 86) +
  `default: throw` (line 122) exhaustiveness guard matches. B2 — Step 3(c) states `MarketingLayout`
  has no nav system today (confirmed against the file) and pins distinct `nav-features` /
  `nav-features-mobile` testids the gate queries separately (the design's `.d.ts` genuinely
  introduces `nav`/`active`/`mobile?`). A1 — Step 3 gate + AC 30 Traceability row consistently say
  prove-by-inspection this phase, live `/blog` check deferred to Phase 4 (which owns `/blog`), no
  leftover stub ambiguity; AC 30 is not silently left open (real owner). A2 — create-before-seed
  ordering noted (script confirmed PATCH-only). A3 — sizing acknowledged. No new findings; no
  Context/Steps/Risks/Traceability contradictions. Plan approved.
- 2026-07-24 — changes requested — 2 blocking / 3 advisory (JIT review-plan against the current
  post-reader-v3 repo). **Staleness check PASSED:** `globals.css` moved twice in reader-v3
  (`fd1ee4e`, `16b0bfc`) but ADDITIVELY only (a new `--ember-text`/`--color-ember-text` pair and a
  `.rb-skel` class); every marketing token the restyle relies on (`--primary`, `--ember`,
  `--ember-strong`, `--foreground`, `--card`, `--border`, chart/sidebar) is unchanged in name and
  theme-block structure; the four marketing files are untouched since Steps 1-2
  (`project/riverbed-ui-overhaul..project/riverbed-reader-v3 -- <four files>` empty) and still carry
  the restyle (no inline `style=`, `.rb-current` gradient present); all six regression gates exist
  and assert the claimed markup; `MarketingPages` block set + design components + seed script +
  `brand-guide.md` voice register all confirmed present. So Steps 1-2's green state is trusted.
  **B1 (annotated at Step 3a):** new block types must also register in
  `src/functions/marketingPage.functions.ts` (a second registration point: `RenderedBlock` union +
  a throw-on-unknown switch every marketing route renders through) or `/features` 500s. **B2
  (annotated at Step 3c):** `MarketingLayout` has no nav-array/active/mobile system today; the
  approved design's mobile menu is a separate tree, so the plan must pin distinct desktop/mobile
  nav testids to keep `gate-features.mjs` out of Playwright strict-mode collisions. Advisories:
  A1 — the Step 3 gate's "nav renders on a `/blog` page" sub-check has no `/blog` route until
  Phase 4 (resolve: build a minimal stub, or prove-by-inspection + defer live check to Phase 4);
  A2 — `seed-marketing-copy.mjs` is PATCH-only (no create branch), so the `features` entry must be
  created (3a) before the extended seed runs, or add an upsert; A3 — Step 3c sizing understated.
  Re-review pending resolution.
- 2026-07-19 — changes requested — 3 blocking / 3 advisory (JIT review against the
  post-Phase-2 repo). B1: Step 1's gate demanded "checkpoint screenshots" but the checkpoint
  is Step 3 (sequencing inversion) — Step 1 now closes on round-trip + de-inline + regression
  suite only; screenshot approval is Step 3's gate. B2: no step re-ran the existing marketing
  regression gates that guard the preserved testids + `lucide-rss` svg — the named suite
  (`gate-pages-render`, `gate-pages-relocate`, `gate-content`, `gate-video-embed`,
  `gate-seo`, `gate-waitlist`) is now in Step 1's gate and enumerated in Context. B3: "load
  the relevant voice guidance" was dangling (no marketing register exists) — Step 2 now points
  at `personal/riverbed/design/brand-guide.md`'s Voice section and owns fleshing it into a
  marketing-voice note before drafting. Advisories folded: Step 4 names the exact Lighthouse
  command + production-serve step + fallback (superseding Phase 2's stale "no Lighthouse CLI"
  note) and extends the a11y audit to one supporting page so AC 12's contrast claim is gated;
  a copy-sign-off-stall risk line added with its carried-open-Asana consequence. Context
  reconfirmed against current repo: exact file paths pinned, `MarketingPages` drafts + the
  `_frontend`/Tailwind wiring verified as non-stale. Re-review pending.
- 2026-07-19 — approved — 0 blocking / 2 advisory (re-review). B1-B3 verified genuinely
  closed against the repo (the six regression gates exist and assert the claimed markup;
  `brand-guide.md`'s Voice section reads as described; Step 1/Step 3 sequencing no longer
  circular). Both new advisories folded: Step 2 now says the marketing-voice register is
  expanded in place inside `brand-guide.md` (Phase 4 reuses it), and states why only
  `gate-content.mjs` re-runs after the copy pass (data-only `MarketingPages` edit, no markup
  surface touched). Plan approved.
- 2026-07-23 — re-scoped for the `/features` page (spec ACs 29-31, added at the 2026-07-23
  design pass) and resumed after the reader-v2/v3/v4 detour. Steps 1-2 (restyle AC 12, copy
  AC 13) remain DONE and in the tree (`b71eaea`, `53956fa`); the WIP marketing checkpoint
  (`5868ee2`) resumes as Step 4. Inserted Step 3 (the `/features` build: new deep-dive + grid
  block types, dedicated `/features` route, Features nav item, copy + meta, `gate-features.mjs`);
  renumbered the checkpoint (Step 4) and Lighthouse (Step 5) and extended both to cover
  `/features`. AC ledger now closes 12, 13, 14, 15, 29, 30, 31. Status set to `draft` pending a
  fresh JIT review-plan against the current post-reader-v3 repo (which must reconfirm the
  marketing tokens survived the reader work's `globals.css` changes before trusting Steps 1-2).
