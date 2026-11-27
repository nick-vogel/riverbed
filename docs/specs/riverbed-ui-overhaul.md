---
title: Riverbed UI overhaul
status: approved
asana: 1216678035587607
created: 2026-07-18
updated: 2026-07-23
---

# Riverbed UI overhaul — design system, brand, blog, re-skinned showcase

## Problem / Goal

Riverbed v1 and v1.5 Phases 1-4 shipped functionally complete but visually
under-designed: the app surfaces are hand-rolled inline styles (a `RIVERBED_STYLE`
template string, no component system, despite shadcn/Tailwind being configured and
unused since scaffold), the marketing copy is placeholder-grade, and there is no brand
mark. The public showcase (v1.5 Phase 5) ships next, and everything it shows — the
homepage, the `/demo` replica, the hero walkthrough video — displays this UI. This spec
brings the whole surface up to launch quality BEFORE the public ship: a real design
system on the already-configured shadcn/Tailwind substrate, a brand identity (logo,
palette, type), redesigned app and marketing surfaces, live-quality copy, a
content-marketing blog with its own RSS feed, and a re-skinned demo + re-rendered
walkthrough video. Design direction is decided WITH Nick at explicit visual
checkpoints (screenshots/artifacts, iterate until approved), not inferred silently.

Reference materials (durable inputs for every design phase, all in
`docs/design/references/`): six Feedly views (dark sidebar-and-list UI, the
magazine/cards/article/title-only view switcher, unread filters, sort menu, the "All
done!" empty state with mascot illustration), NetNewsWire's light three-pane layout
(big article headline, generous whitespace), Lire's rounded-panel three-pane reader
(thumbnails in the list, serif reading view). Live sites to study at design time:
feedly.com, feeder.co, rss.app (product marketing; big fonts, big buttons, high
contrast), inoreader.com (the marketing-site exemplar), NetNewsWire (open source:
github.com/Ranchero-Software/NetNewsWire). The shared thread Nick called out: large
type, generous buttons, strong contrast, modern feel.

## User stories

- **S1** — As a site visitor, I want the marketing site to look like a real, current
  product (big type, strong contrast, a distinct brand mark), so that Riverbed reads
  as credible before I've read a word. → AC 3, 12, 13, 15
- **S2** — As a site visitor trying the demo or watching the hero video, I want to see
  the same polished UI the product actually has, so that the showcase isn't selling
  something that doesn't exist. → AC 20, 21
- **S3** — As Nick-the-daily-user, I want the reader to be pleasant and legible on
  desktop and phone, light and dark, so that living in it daily is a joy rather than a
  compromise. → AC 5, 6, 7, 8, 10, 11
- **S4** — As Nick-the-editor, I want blog posts managed in Payload like the marketing
  pages, so that publishing never requires a deploy. → AC 16, 17
- **S5** — As a search visitor, I want useful articles about RSS reading and
  markdown/PKM workflows, so that I discover Riverbed while solving my own problem.
  → AC 17 (sitemap), 19
- **S6** — As an RSS user, I want the blog itself to have a feed I can subscribe to,
  so that a feed reader's blog practices what it preaches. → AC 18
- **S7** — As Nick-the-design-approver, I want explicit visual checkpoints
  (screenshots or artifacts) where I give direction and approve before implementation
  continues, so that taste decisions are mine, not the model's. → AC 2, 4, 11, 14, 21
- **S8** — As Nick-the-daily-user, I want to triage fast and comfortably — keyboard-first
  on desktop, favicons and a collapsible sidebar for orientation, an article sheet that
  keeps my place in the list, and density/layout options that fit the moment — so that
  the reader works the way the best readers (Feedly) do, without leaving Riverbed.
  → AC 23, 24, 25, 26, 27, 28 (added 2026-07-18)
- **S9** — As a prospective user, I want a page that explains what Riverbed does and why,
  so that I understand the product before joining the waitlist. → AC 29, 30, 31
  (added 2026-07-23)
- *(infrastructure)* → AC 1, 9, 22

## In scope

- **Design foundation:** reference digest + 2-3 direction boards (at least one
  evolving the current river-blue/orange identity, at least one fresh from the
  references and logo); the approved direction captured as a written design brief
  (`docs/design/brief.md`) with tokens (palette light+dark, type scale, spacing,
  radii) that everything downstream consumes
- **Brand:** logo mark — working concept: three horizontal waves stacked vertically,
  tied to reading (book/page/feed motif) — explored at the direction checkpoint;
  wordmark; favicon, PWA icons, OG image regenerated from it
- **Design system adoption:** shadcn components + Tailwind v4 (both already
  configured, currently unused) become the app's component layer; the
  `RIVERBED_STYLE` inline-CSS system is removed; lucide-react is the only icon set
- **App surfaces redesigned:** `/reader` (unread list, river + triage modes, article
  view, save-with-why, undo), `/feeds`, `/login`, `/account` — every EXISTING behavior
  preserved (existing gate scripts are the regression harness); the six reader features
  below are the sanctioned additions
- **New reader features (folded in 2026-07-18, Nick's call at the Phase A checkpoint):**
  keyboard navigation (Feedly-style), feed favicons in the sidebar, collapsible sidebar,
  article-in-a-sheet, density tiers (condensed / comfortable / full), and an "article"
  third layout. Each carries its own AC and its own gate (ACs 23-28) — the existing
  gate scripts cover none of this behavior, so none may stand in as its proof
- **Marketing surfaces redesigned:** homepage blocks (hero-with-video, features, FAQ,
  waitlist CTA), privacy, FAQ, a new `/features` page (its own route plus a Features nav
  item, block-driven per ACs 29-31), plus shared nav/footer — restyled on the same system
- **Copy pass:** homepage, FAQ, privacy rewritten to launch quality ("as if we were
  going live"), superseding the v1.5 placeholder copy and its pending sign-off task
- **Blog (content marketing):** `posts` collection (drafts, SEO fields, categories),
  `/blog` index + `/blog/$slug` routes, its own RSS feed, at least 4 launch-quality
  seed posts aimed at search (RSS reading, PKM/markdown workflows, save-with-why,
  choosing a feed reader), sitemap/OG coverage
- **Showcase re-skin:** `/demo` rebuilt from the redesigned reader's components;
  Remotion walkthrough re-rendered against the new UI (motion/pacing polish included —
  the flagged non-blocking feedback on v1.5 Phase 4), embedded with poster
- **The checkpoint process itself** (see Constraints) — a named, gated step in every
  design phase

## Out of scope

- Opening registration, pricing tiers, payment surfaces → productization (unchanged
  from v1.5 spec)
- OpenPanel analytics integration → stays in v1.5 Phase 5 (its JIT review must extend
  the event set/page tracking to `/blog` routes added here)
- Narrated walkthrough video → possible follow-on after the silent loop
- Payload admin panel theming → admin stays stock; operator-only surface
- New reader features beyond ACs 23-28 (search, saved-article browsing, feed
  discovery, full view-switcher parity with Feedly beyond the "article" layout) →
  feature specs later. *(Revised 2026-07-18: the original "no new reader features"
  boundary moved — keyboard nav, favicons, collapsible sidebar, article sheet, density
  tiers, and the article layout are now IN scope as ACs 23-28. The functional additions
  of this spec are the blog and those six.)*
- Waitlist emails, blog comments, newsletter cross-posting → later (newsletter lives
  on Beehiiv; the blog is the site's own surface)
- A mobile-native app → the PWA remains the mobile story
- Ongoing blog content calendar beyond the seed posts → editorial work, not
  engineering

## Acceptance criteria

Grouped by proposed delivery phase; create-plan owns final phasing via the AC ledger.

### Phase A — design foundation and brand

1. *(infrastructure)* Reference materials live in `docs/design/references/` (8 images,
   committed) and `docs/design/brief.md` exists recording the approved direction:
   palette tokens (light + dark, as the CSS variable names the code will use), type
   scale and faces, spacing/radius scale, and one paragraph on the direction's intent.
   Verify: files present; brief names concrete values (hex, font names, px/rem), not
   adjectives.
2. Direction checkpoint passed: at least 2 distinct direction boards (rendered HTML
   artifacts or screenshots — real type, real color, sample reader-list + article
   composition; at least one evolving the current river-blue identity, at least one
   fresh) were presented; Nick picked or hybridized; the choice and his notes are
   recorded in the phase file's execution log. Verify: log entry naming the winning
   board and every correction he gave.
3. Logo shipped: an SVG mark (wave motif per In-scope, final form decided at the
   checkpoint) plus wordmark; favicon.ico/svg, PWA icons (192/512 + apple-touch,
   wired in the manifest), and the OG image rebuilt from it. Verify: files in
   `public/`, manifest references resolve, and the homepage `<head>` references the
   new OG image (validated against an OG-preview tool on the local production build;
   live-domain unfurl is deferred to the production ship, out of scope here).
4. Nick approved the assembled foundation (tokens + logo rendered together on a
   specimen page) before any app surface work started. Verify: execution-log entry.

### Phase B — app redesign (behavior-preserving)

5. `/reader` is rebuilt on the design system with every v1 behavior intact: unread
   list, river mode auto-mark + undo, triage mode, article view, save-with-why, while
   preserving the test contract defined in the "Preserved test contract" constraint
   below (the `data-testid` set, `aria-pressed` on the view/layout/theme toggles, and
   the gate-asserted rendered markup). The ONLY sanctioned behavior additions are ACs
   23-28; anything else new is scope creep to flag. The reader-facing gate scripts
   (`gate-reader-unread.mjs`, `gate-triage.mjs`, `gate-save.mjs`, `gate-templates.mjs`,
   `gate-tokens.mjs`, `access-matrix.mjs`) pass UNCHANGED — any edit to a gate script
   to make it pass is a spec violation to flag, not a fix. Verify: those scripts green,
   run listed in the execution log.
6. `/login`, `/feeds`, and `/account` are rebuilt on the same system; the
   `RIVERBED_STYLE` constant is gone AND no ad-hoc `style={{…}}`/`style="…"` inline
   style blocks remain in any redesigned app surface (the 9 files that carry them today:
   `reader.tsx`, `feeds.tsx`, `login.tsx`, `account.tsx`, `index.tsx`, `$slug.tsx`,
   `demo.tsx`, `MarketingBlocks.tsx`, `MarketingLayout.tsx`). Verify:
   `grep -rn "RIVERBED_STYLE" src/` returns nothing, AND
   `grep -rnE "style=(\{\{|\")" src/app src/components` returns nothing except entries
   on a documented allowlist recorded in the phase file (e.g. a dynamic value that
   genuinely cannot be a class, each with a one-line reason). The allowlist is for
   narrow, unavoidable exceptions only, not an escape hatch: it must be short enough to
   read at a glance, and any entry that is really "haven't converted this yet" is a
   violation, not an exception. Every app route imports components/tokens from the
   system.
7. Light and dark themes work on every app surface from ONE token set; the existing
   theme preference mechanism (system-follow + explicit override) still works.
   "Without reload artifacts" means: no flash of the wrong theme on first paint (no
   FOUC) and no unstyled flash when toggling. Verify: both themes screenshotted per
   surface at the checkpoint; toggling the stored preference flips the UI in place
   (no full reload) and a hard refresh in each stored preference paints the correct
   theme on first frame.
8. Icons are exclusively lucide-react (the logo/wordmark SVGs are the only exception,
   allowlisted by their component path in the phase file). Verify: no other icon
   package in `package.json`; `grep -rnE "<svg" src/app src/components` returns only
   the allowlisted logo paths (the allowlist is the logo/wordmark components only; any
   other hand-authored icon SVG is a violation, use a lucide-react icon instead).
9. *(infrastructure)* The PWA remains installable with the new brand: manifest name/
   icons/theme-color updated, service worker unaffected. Verify: Lighthouse
   installability check passes; installed icon shows the new mark.
10. Accessibility floor: body text and interactive chrome meet WCAG AA contrast in
    BOTH themes ("good contrast" is an explicit design goal, so it is a gate, not a
    hope); Lighthouse accessibility ≥ 95 on every redesigned app surface (`/reader`,
    `/login`, `/feeds`, `/account`). Verify: scores per surface recorded in the
    execution log. (Marketing routes are gated by AC 15; `/blog` routes by AC 17;
    `/demo` by AC 20.)
11. App checkpoint passed: reader (list + article sheet, both themes, desktop + mobile
    widths) and feeds screenshots approved by Nick, iterations and corrections
    logged — the checkpoint also demonstrates all six ACs 23-28 features (keyboard
    map confirmed here, favicons, collapsed sidebar, density tiers, article layout).
    Verify: execution-log entry.

### Phase C — marketing redesign and live copy

12. Homepage, privacy, FAQ, and shared nav/footer are restyled on the design system —
    big type, generous buttons, strong contrast per the references — while remaining
    Payload-block-driven: an admin copy edit publishes without a deploy. Verify:
    edit-publish round trip observed; checkpoint screenshots.
13. Copy is launch-grade on homepage, FAQ, and privacy: no lorem/filler, no
    em-dashes anywhere, reads as shippable ("as if we were going live"). This
    supersedes the v1.5 Phase 2 placeholder-copy sign-off (close that open Asana task
    when this AC closes). Verify: Nick sign-off recorded in the execution log.
14. Marketing checkpoint passed: homepage (both themes, desktop + mobile) approved by
    Nick, iterations logged. Verify: execution-log entry.
15. Lighthouse on `/`: accessibility ≥ 95, SEO ≥ 95, against a production build.
    Verify: scores in the execution log.

### Phase D — blog

16. *(infrastructure)* A `posts` collection exists (drafts/versions, lexical body,
    SEO fields: meta title/description, OG image, published date, categories);
    `pnpm generate:types` succeeds. Access control mirrors `marketing-pages`: public
    reads published only, drafts 404 publicly, only `admin` writes — proven by
    extending the existing access-matrix script. Verify: matrix run green.
17. `/blog` (index) and `/blog/$slug` (post) render published posts on the design
    system, with per-post meta/OG; blog URLs appear in the sitemap; editing a post in
    admin and publishing surfaces the change without a deploy (the same round trip AC
    12 proves for marketing pages, extended to posts); Lighthouse accessibility ≥ 95
    and SEO ≥ 95 on a post page against a production build. Verify: routes render a
    published post; draft URL 404s publicly; sitemap lists post URLs; the post's
    rendered `<head>` carries OG/meta tags (checked against an OG-preview validator on
    the local production build, since live-domain unfurl is blocked on production
    provisioning, out of scope here); Lighthouse a11y/SEO also run on the `/blog` index
    page, scores logged.
18. The blog has its own feed at `/blog/rss.xml` (valid RSS with full item metadata),
    linked via `<link rel="alternate">`, and Riverbed itself can subscribe to it (add
    the feed in a dev account; items poll in). Verify: feed passes a validator;
    subscription round trip observed.
19. At least 4 seed posts published at content-marketing quality, aimed at search
    around Riverbed's territory (candidate topics, final list approved by Nick before
    writing: what RSS still solves in 2026, choosing a feed reader / Feedly
    alternatives, the save-with-why idea, markdown-vault reading workflows). Each has
    real meta + OG and no em-dashes. Verify: 4+ published posts; Nick sign-off on
    topics and drafts recorded.

### Phase E — showcase re-skin (demo + video)

20. `/demo` is rebuilt from the redesigned reader's actual components against the
    existing fixture module — still client-only, zero server writes — and its existing
    gate checks (`gate-demo.mjs`, `gate-demo-fixture.mjs`) pass UNCHANGED. "Same
    system" is proven objectively, not by eye: `/demo` imports the reader's shared
    components/tokens rather than re-implementing them. Verify: `gate-demo*.mjs` green;
    a grep or import check shows `/demo` sourcing the reader's component module;
    Lighthouse a11y ≥ 95 on `/demo`, logged; the demo is also shown at the Phase E
    checkpoint for Nick's sign-off alongside AC 21.
21. The Remotion walkthrough is re-rendered against the new UI (same ~15s silent
    loop beats: add feed, read, save with why, mark read, delete), incorporating the
    motion/pacing polish Nick flagged on the v1.5 Phase 4 render; new mp4 + poster
    replace the old in `public/video/`; the homepage hero plays it. Nick approves the
    render before it's embedded. Verify: new files shipped, hero plays them,
    approval logged.
22. *(infrastructure)* Full regression on the branch: complete gate-script suite,
    `pnpm typecheck`, `pnpm build`, and `pnpm test` all green — including the new
    `gate-*` scripts ACs 23-28 introduce, which join the suite permanently. Verify: run
    listed in the execution log naming each script.

### New reader features (added 2026-07-18)

create-plan owns final phasing; expected to land with Phase B, since these are
reader-surface work on the same components.

Shared rules for ACs 23-28: every EXISTING `data-testid`/`aria-pressed`/gate contract
survives untouched (the Constraints' preserved test contract); each feature adds its own
gate script in the existing Playwright idiom (`scripts/gate-*.mjs` against the dev app);
new interactive elements get stable `data-testid`s, which join the preserved contract the
moment they land; all six render correctly in BOTH themes and meet the AC 10 contrast/
a11y floor; and all six are shown at the AC 11 app checkpoint for Nick's approval.

Terminology (the word "article" is otherwise overloaded): the **article sheet** (AC 26)
is the opened reading pane, today's `article-view`; the **article layout** (AC 28) is
the expanded-card LIST mode joining list/grid in the `layout-toggle`. Every cross-
reference in this spec uses exactly one of those two compound terms; neither reconstructs
Feedly's magazine/cards views, which stay out of scope — the AC 11 checkpoint is the
guard against `full` density or the article layout drifting that way.

23. Keyboard navigation on `/reader` (desktop): `j`/`k` move a visible selection
    down/up the unread list (selection scrolls into view in the virtualized list;
    `j` with no current selection selects the FIRST visible item), `o` or `Enter`
    opens the selected item in the article sheet (AC 26), `Esc` closes the sheet or an
    open save prompt, `m` toggles read/unread on the selected item in BOTH river and
    triage modes (river pin/undo semantics unchanged; triage's dismiss action is
    deliberately NOT keyboard-bound in this spec), `s` opens save-with-why for the
    selected item. Shortcuts are suppressed while focus is in an input, textarea, or
    contenteditable (typing a why-line never triggers them). The selection is exposed
    to assistive tech (roving focus or `aria-activedescendant` on the list — the plan
    picks one; visual highlight alone fails this AC). Virtualizer coupling: the
    `@tanstack/react-virtual` list unmounts off-window rows, so whichever mechanism is
    chosen must keep the SELECTED row mounted (scroll-into-window on selection change
    is sufficient) — an `aria-activedescendant` id or roving-focus node pointing at an
    unmounted row is a silent failure the plan must design against. A `?`-style discoverable hint is
    optional; the key map itself is confirmed at the AC 11 checkpoint. Verify: new
    `gate-keyboard.mjs` drives the full sequence (j from empty selection lands on the
    first item, j/k movement incl. across a virtualizer window, o → sheet opens, m →
    unread count changes in each mode, s → save prompt opens and typing "jkms" into
    the why field causes no navigation, Esc closes) and asserts the ARIA selection
    mechanism is present; the existing reader gates pass unchanged.
24. Feed favicons in the sidebar: each feed row shows its site's favicon, resolved and
    fetched SERVER-side (at subscribe and refresh time) and cached first-party — the
    favicon bytes are stored/proxied by Riverbed and served from Riverbed's own origin.
    The client makes NO request to any non-Riverbed host for icons: not to favicon
    services (Google/DDG) and not to the feed's origin either (hotlinking the origin's
    favicon URL would leak the reader's IP and reading session to every subscribed
    site, the exact leak the content proxy exists to prevent). Resolution runs in
    system context (`overrideAccess` — Feeds is admin-write and shared across
    subscribers; never the reader's `req`), and the favicon fetch reuses the existing
    server-side feed-fetch path and its redirect/error hardening rather than
    introducing a new outbound-fetch surface. A feed with no resolvable favicon falls
    back to a lucide glyph. Storage/serving shape (so "first-party" is buildable, not
    a vibe): favicons are per-SITE, not per-feed, and are **deduplicated by domain**
    (eTLD+1) — a domain-keyed store holds one uploaded icon per site (e.g. two feeds on
    `arstechnica.com` share one blob), and each `Feeds` doc references its domain record
    rather than carrying its own copy. So an icon is fetched and stored once per domain
    no matter how many feeds or users subscribe. The bytes land as a first-party upload
    (the existing Media collection, or a dedicated small upload collection if Media's
    `imageSizes` over-processes a 32px icon — the plan's call); the rendered `src` is
    that upload's own same-origin URL. A bare origin-URL text field cannot satisfy this
    AC, because rendering that URL is exactly the hotlink this AC forbids. Verify: new
    gate subscribes a feed with a known favicon and asserts (a) the sidebar row renders
    it, (b) the rendered icon URL is same-origin (no `http(s)://` host other than the
    app's own), (c) a second feed on the SAME domain reuses the one stored icon (no
    duplicate blob), plus the fallback path for a feed without one; `pnpm generate:types`
    green after the schema additions.
25. Collapsible sidebar: a control collapses the reader sidebar to an icon rail (mark,
    feed favicons, unread badge affordance) and back; the collapsed state persists
    across reloads on the same device; the existing mobile responsive behavior is
    unharmed; `folder-sidebar` and `folder-group` testids survive. Persistence is
    per-device (localStorage), NOT the Users collection — collapse is a viewport
    ergonomic, not an identity preference; flag at the checkpoint if Nick wants it
    cross-device instead. Verify: new gate toggles collapse, reloads, asserts the
    state held and the expand affordance works; existing reader gates pass unchanged.
26. Article-in-a-sheet: opening an item presents the article as a Feedly-style sheet —
    a panel (testid `article-sheet`) over a scrim, NOT the current full-bleed
    `position:fixed; inset:0` cover — with the list staying mounted and scroll position
    preserved on close. The distinguishing condition is objective, not taste: at a
    1280px-wide desktop viewport the sheet panel's bounding box is strictly narrower
    than the viewport (list column remains partially visible behind the scrim); on
    mobile widths full-screen is correct. The sheet is a dialog for assistive tech:
    `role="dialog"` + `aria-modal="true"`, focus moves into it on open, is trapped
    while open, and returns to the originating list row on close. `article-view`,
    `article-content`, and `close-article` testids survive on the equivalent elements;
    save-with-why, mark-unread, and the source link work from the sheet. The sheet's
    action controls REUSE the existing testids (`save`, `mark-unread`, `save-prompt`,
    `confirm-save`, …) scoped inside `article-sheet`, which carries the open item's
    `data-item-id` exactly like a list row — the existing gates' row-scoped selectors
    (`[data-item-id=…] [data-testid=…]`) stay unambiguous and the preserved contract
    keeps meaning one thing; no new names, no unscoped duplicates. Focus return edge:
    if the originating row was removed while the sheet was open (save and mark-read
    are terminal for an unread row), focus goes to the row now occupying its position,
    or the list container when the list emptied — never dropped to `body`. Verify: new
    gate opens an item and asserts (a) `article-sheet` bounding-box width < viewport
    width at 1280px, (b) the unread list remains in the DOM, (c) `role`/`aria-modal`
    present and focus lands inside the sheet, (d) close via button AND Esc, (e) focus
    returns to the originating row and list scroll position is restored, and (f) after
    a save from the sheet, close lands focus on the successor row;
    `gate-save.mjs`, `gate-reader-unread.mjs`, `gate-triage.mjs` pass unchanged.
27. Density tiers on the reader LIST layout: `condensed` / `comfortable` / `full`,
    persisted per user like `layout` (a Users select field written via the existing
    `PATCH /api/users/:id` path), toggle options carrying `aria-pressed`. Density
    applies to the `list` layout ONLY in this spec — `grid` and `article` (AC 28) each
    keep a single metric, and the density control is disabled or hidden on them (which
    of the two is a checkpoint call). This kills the 3x3 layout-by-density matrix at
    the spec level; extending density to other layouts is a later feature.
    **`comfortable` is the default and preserves the CURRENT row metrics exactly**
    (132px list rows; grid keeps its 220px estimate untouched) — this is what keeps
    the deterministic scroll math in `gate-triage.mjs` (fixed ROW_H) and the other
    reader gates passing unchanged. `condensed` tightens row height and trims meta;
    `full` adds excerpt/enclosure preview (what exactly is trimmed/added is the
    checkpoint's call; the metric ordering is fixed here). Verify: new gate flips each
    tier, asserts the row-height ordering (condensed < comfortable < full), asserts
    the control is inert on grid/article, persistence across reload and on a second
    signed-in context (same cross-device proof `gate-reader-unread.mjs` uses for
    layout); `pnpm generate:types` green after the Users `density` field addition;
    existing gates pass unchanged on the default.
28. An "article" third layout joins the `layout-toggle`: `layout-article` renders the
    unread list as expanded cards (title, byline, excerpt, image when the item has
    one) — Feedly's article view as the model; persisted through the EXISTING
    `Users.layout` select (enum extended, `pnpm generate:types` re-run, existing
    `list`/`grid` values untouched so no migration is needed); `aria-pressed` semantics
    match the current toggle. Verify: new gate selects the article layout, asserts
    expanded-card rendering and persistence across reload; `gate-reader-unread.mjs`'s
    list/grid assertions pass unchanged.

### Features page (added 2026-07-23)

Nick added a `/features` page during the Phase C/D/E design pass: the Claude Design tool
surfaced a Features nav item, so the section was designed and signed off, and the approved
`MarketingFeatures` design is pulled to `docs/design/components/`. These ACs belong to
Phase C (marketing) and close there, under the same Phase C rules (block-driven so copy
publishes without a deploy, launch-grade copy with no em-dashes, both themes, shown at the
AC 14 marketing checkpoint). They prove S9. **The pulled design copy is illustrative
placeholder, not authoritative:** the AC 13/AC 31 launch-copy pass authors the real copy
and removes any em-dashes the mockup carries (the design's own text uses em-dashes
throughout, e.g. `MarketingFeatures.jsx` lines 19 and 26 and the header subhead at line 87;
the enumeration is illustrative, not exhaustive, and the copy pass reproduces none of them).

29. A dedicated `/features` route renders on the design system per the approved
    `MarketingFeatures` design: a centered header (eyebrow, H1, subhead), three alternating
    deep-dive sections (your feeds, the save-with-why keep, your vault), a six-item capability
    grid under its own heading and sub, closing with the reused waitlist CTA band. **Data
    model:** a `features` entry in the existing `MarketingPages` collection, its body built
    from new block types for the deep-dive rows and the capability grid (exact field schema is
    the Phase 3 plan's to define), rendered by a dedicated `/features` route (not the generic
    `$slug` route, which cannot express the bespoke layout). **Editable surface:** ALL visible
    page copy is Payload-managed so an admin edit publishes without a deploy (the round trip AC
    12 proves for the homepage, extended here) — the header eyebrow, H1, and subhead, each
    deep-dive section's eyebrow/title/body/bullet points, the capability section's heading/sub
    and its six items, and the CTA band's heading/sub. The ONLY hardcoded content is the decorative row
    visuals (the markdown-card, file-tree, and density-preview illustrations), recorded on the
    phase file's allowlist with a one-line reason each. The route uses design-system classes,
    no ad-hoc inline styles (the AC 6 grep, extended to `/features`'s route file, returns
    nothing outside the documented allowlist). Verify: the route renders the header, three
    sections, and the grid on the design system; editing the hero H1 AND a deep-dive body field
    in admin and publishing surfaces both changes without a deploy; a grep confirms no visible
    copy string is hardcoded in the route source (only the decorative visuals remain); the AC 6
    inline-style grep over the route file is clean; visual fidelity is confirmed at the AC 31 /
    AC 14 checkpoint (not asserted by eye here).
30. The shared marketing nav carries a "Features" item linking `/features`, with the correct
    active state on that route, present in BOTH the desktop nav and the mobile hamburger menu,
    rendering on every page that uses `MarketingLayout` (marketing and blog). Verify: the nav
    item appears on the homepage, `/features`, a `$slug` page, and a `/blog` page; the active
    state is set only on `/features`; the mobile menu lists it.
31. `/features` meets the marketing quality floor: launch-grade copy with no em-dashes; a
    per-page title, meta description, and OG image, sourced as Payload-managed SEO fields on the
    `features` `MarketingPages` entry (like the `posts` SEO fields in AC 16, so a meta/OG change
    also publishes without a deploy) and rendered in its `<head>` (validated against an
    OG-preview validator on the local production build, matching AC 17's treatment for blog
    posts, since live-domain unfurl is out of scope here); and Lighthouse accessibility 95 or
    higher and SEO 95 or higher against a production build. It joins the Phase C marketing
    checkpoint (both themes, desktop and mobile) for Nick's sign-off. Verify: the rendered
    `<head>` carries the title/meta/OG tags (OG-preview validator); Lighthouse scores for
    `/features` recorded in the execution log; checkpoint approval logged.

## Client / external dependencies

- **Nick at every attended touchpoint** — visual checkpoints (AC 2, 4, 11, 14, 21, the
  S7 roster) plus content sign-offs (AC 13 copy, AC 19 topics + drafts) — this spec's
  design phases are ATTENDED by construction; they cannot run in
  `run-pipeline-loop.sh` unattended mode. If a checkpoint stalls, the phase parks as
  `blocked`, exactly like an external dependency. Additional reference
  screenshots/links from Nick are welcome at any checkpoint but nothing further is
  required to start — the 8 committed references plus the named live sites are
  sufficient input for Phase A.
- **Reference images already exist** (provided by Nick, committed to
  `docs/design/references/` on 2026-07-18): the six Feedly captures, NetNewsWire, and
  Lire. AC 1 does not require capturing them; it requires they are present and that
  `brief.md` is authored. No screenshot-capture dependency on anyone.
- **The v1.5 Phase 4 video feedback AC 21 must honor** is the non-blocking comment on
  the v1.5 Phase 4 Asana subtask (gid `1216673161576444`): the render was approved to
  ship but flagged for later motion/pacing/detail polish. The phase file for Phase E
  must quote that comment verbatim so the specific corrections are in front of the
  implementer.
- **Sequencing with v1.5 Phase 5:** this spec completes BEFORE v1.5 Phase 5
  (analytics + public ship) runs, so the showcase ships the new UI. Phase 5's JIT
  review must then account for the blog (OpenPanel page tracking + any event on blog
  surfaces) and the re-rendered video (its long-cache Cache-Control item covers the
  new files). Owner: the v1.5 Phase 5 review-plan pass.
- **No new infra** — all work is app-level on the existing dev setup; production
  provisioning remains the (unchanged) blocker for the ship phases of v1/v1.5, not
  for this spec.

## Constraints

- **Checkpoint mechanics (the S7 contract):** a checkpoint = rendered evidence
  (Playwright screenshots of the running dev app, or an HTML artifact for
  direction-board work) presented to Nick; he responds with corrections (text,
  annotated screenshots, or further references); iterate until he approves; the
  approval and every correction land in the phase file's execution log. Never judge
  rendered UI by curl/grep — screenshots from a real browser, always. Generalizable
  taste corrections also accumulate into `docs/design/brief.md` so later phases
  inherit them.
- **Model policy (Nick's call, 2026-07-18):** implement-plan for the visual phases
  (A, B, C, and E's demo/video work) runs on **Opus**, deviating from the pipeline's
  Sonnet default — visual judgment is the point of this work. Blog seed-post drafting
  (Phase D) and mechanical bulk may drop to the normal tiers. Review pins unchanged
  (review-code stays Opus). The `frontend-design` skill (installed 2026-07-18,
  user-level) MUST be loaded at the start of any session doing design direction or
  UI implementation under this spec.
- **Branch/PR (B4 resolved 2026-07-18):** `project/riverbed-ui-overhaul`, branched
  from `project/riverbed-v1.5` (this work builds on v1.5's surfaces, not yet merged to
  main). It is part of the v1.5 line, not a separate project: when this work's phases
  are complete it merges back INTO `project/riverbed-v1.5` (its base), and v1.5's
  single big PR to main carries it — the stacked-PR rollup pattern in PIPELINE. It does
  NOT open its own PR to main. Per-phase review-code runs on commits as they land, same
  as the rest of the v1.5 line. Sequencing still holds: these phases complete before
  v1.5 Phase 5.
- **Behavior preservation is a hard gate:** the existing gate scripts are the
  regression harness for every app-surface phase; weakening or editing them to
  accommodate the redesign is a violation to surface, never a fix. ACs 23-28 add
  behavior but change none: every existing gate must pass unchanged alongside the new
  ones, and the density default preserving current row metrics (AC 27) is what makes
  that possible for the scroll-math gates.
- **Preserved test contract (what "gates pass unchanged" actually requires):** the
  gates are coupled to markup a component rebuild would casually drop, so the redesign
  MUST carry these forward, and a phase file's design work has to treat them as
  fixed API, not incidental:
  - **`data-testid` attributes** — every `data-testid` currently in `src/` survives on
    the equivalent element after the rebuild (reader set includes `open-item`,
    `mark-read`, `mark-unread`, `dismiss`, `save`, `save-prompt`, `confirm-save`,
    `cancel-save`, `article-view`, `article-content`, `close-article`, `mode-select`,
    `layout-toggle`, `theme-toggle`, `settings-panel`, `history-list`, `history-item`,
    `folder-group`, `folder-sidebar`, `feed-unread-count`; feeds/account/token/template
    sets likewise; marketing/demo sets `block-*`, `hero-video`, `demo-banner`,
    `waitlist-cta`, etc.). A rename is a gate break.
  - **`aria-pressed`** on the reader's view toggles, layout options, theme options, and
    the read/pin item buttons (`reader.tsx` currently) — AC 7's theme mechanism and
    several gates read this.
  - **Gate-asserted rendered output** — notably `gate-pages-render.mjs` asserts the
    feature block renders `<svg class="lucide lucide-rss">`; keeping lucide-react (AC 8)
    satisfies this, but the class shape must not be wrapped away.
  The authoritative list is whatever the gate scripts currently assert; the phase file
  for each app surface enumerates the subset touching that surface before rebuild.
  ACs 23-28's new interactive elements get their own stable `data-testid`s (e.g.
  `layout-article`, density options, sidebar collapse, sheet chrome), and those JOIN
  this contract as they land — the new gates assert them, so a later rename is a gate
  break like any other.
- **The gate suite (the "complete suite" AC 22 and the reader subset AC 5 refer to):**
  the verification scripts in `scripts/` — `access-matrix.mjs`, `probe-auth.mjs`,
  `check-indexes.mjs`, and every `gate-*.mjs` (`gate-a-methods`, `gate-b-flag`,
  `gate-c-limits`, `gate-content`, `gate-d-passkey`, `gate-demo`, `gate-demo-fixture`,
  `gate-extraction`, `gate-feeds-add`, `gate-opml`, `gate-outbox-doc`,
  `gate-pages`, `gate-pages-relocate`, `gate-pages-render`, `gate-poll`,
  `gate-pwa-shell`, `gate-reader-unread`, `gate-refresh`, `gate-save`, `gate-seo`,
  `gate-subs`, `gate-templates`, `gate-tokens`, `gate-triage`, `gate-video-embed`,
  `gate-video-shared-fixture`, `gate-waitlist`). There is no single runner today; a
  phase may add one, but adding it is not editing a gate. `render-video.mjs` is a
  render tool, not a gate.
- **Copy rules:** no em-dashes in ANY produced copy (site, blog, admin labels,
  placeholder text); restructure the sentence instead. Launch-quality bar throughout.
- **Icons:** lucide-react exclusively (already a dependency).
- **Payload conventions:** generated types from `src/payload-types.ts`; `req` +
  `overrideAccess: false` on user-scoped Local API calls; admin components referenced
  as strings. Payload facts come from the Payload skill, not context7.
- **Tailwind v4 + shadcn** are the substrate (already configured in the repo —
  `components.json`, `globals.css` tokens); the overhaul adopts them rather than
  introducing a second system, and removes the inline-style layer it replaces.

## Open questions

- **Palette direction** (evolve river-blue/orange vs fresh) — owner: Nick, resolved
  at the Phase A direction checkpoint (AC 2). Both lanes must be represented in the
  boards.
- **Logo final form** (waves alone vs waves + explicit reading glyph; wordmark
  typeface) — owner: Nick, resolved at the same checkpoint (AC 2/3).
- **Reading-view typography** (the current Georgia serif article view vs the
  references' cleaner sans; Lire suggests serif reading can be the identity) —
  owner: Nick, resolved at the Phase B checkpoint (AC 11).
- **Seed post topic list** (4+ from the AC 19 candidates or Nick's own) — owner:
  Nick, approved at Phase D start before drafting.
- **Marketing default theme** (light-first like inoreader/NNW references vs
  dark-first like the Feedly views; both themes ship either way) — owner: Nick,
  Phase A/C checkpoints. *(Direction locked light-first at the Phase A checkpoint;
  final confirmation rides the Phase C checkpoint.)*
- **Keyboard map final shape** (the AC 23 defaults j/k/o/Enter/m/s/Esc vs Nick's
  preferred bindings; whether a `?` cheat-sheet ships) — owner: Nick, Phase B
  checkpoint (AC 11).
- **Density tier visuals** (exactly what `condensed` trims and what `full` previews;
  whether `full` shows images) — owner: Nick, Phase B checkpoint. The metric contract
  (comfortable = current heights, condensed < comfortable < full) is fixed by AC 27
  regardless.
- **Favicon resolution mechanics** (parse the site's `<link rel="icon">` vs
  `/favicon.ico` fallback chain) — owner: the Phase B plan (create-plan). The
  architecture question is CLOSED in AC 24 (resolved 2026-07-18 at review): bytes are
  proxied/cached and served first-party; the client never requests any non-Riverbed
  host for icons. Only the discovery chain is the plan's to pick. Flag to Nick: this
  was resolved toward the stricter privacy posture without him; veto open.
- **Sidebar collapse persistence** (AC 25 specs per-device localStorage) — Nick can
  flip it to a cross-device Users pref at the Phase B checkpoint if wanted.
- ~~**Branch/PR strategy (B4)**~~ — RESOLVED 2026-07-18: rides v1.5's PR. Merges back
  into `project/riverbed-v1.5`; v1.5's big PR to main carries it. See the Constraints
  "Branch/PR" line.
- ~~**[review-spec 2026-07-23, BLOCKING] ACs 29-31 story trace**~~ — RESOLVED 2026-07-23:
  added story S9 (prospective user wants a page explaining what Riverbed does before joining);
  ACs 29-31 cite it and it cites them.
- ~~**[review-spec 2026-07-23, BLOCKING] AC 29 editable-copy scope + verify**~~ — RESOLVED
  2026-07-23 (Nick): AC 29 rewritten. Data model = a `features` `MarketingPages` entry with new
  block types (deep-dive rows + capability grid), dedicated `/features` route. Editable surface
  widened to ALL visible page copy (header H1/subhead, each section's eyebrow/title/body/points,
  the capability heading/sub/items, the CTA band copy); only the decorative visuals hardcoded
  (allowlisted). Verify strengthened (edit the hero H1 AND a body field, both publish deploy-free;
  grep proves no visible copy string is hardcoded). Related advisories folded: by-eye verify now
  points at the AC 31/14 checkpoint; the design copy is flagged illustrative (copy pass strips
  em-dashes); AC 31 gains per-page meta/OG; AC 29 adds the inline-style re-check for the route.

## Review log

- 2026-07-18 — changes requested — 4 blocking / 10 advisory. B1 (AC 6 verify could not
  detect the condition it asserts), B2 (preserved test-contract invariant unstated),
  B3 (S2 cited wrong AC) and all 10 advisories folded in. B4 (branch/PR base) left as
  an Open question for Nick; re-review after he resolves it.
- 2026-07-18 — approved — 0 blocking / 3 advisory. Re-review confirmed B1-B4 resolved;
  3 new advisories (a11y coverage note overstated for `/demo` + `/blog` index, uncapped
  allowlists, checkpoint-roster inconsistency) all folded in. Spec approved.
- 2026-07-18 — SCOPE RE-OPENED (Nick's decision at the Phase A checkpoint, executed
  after Phase 1 closed): six new reader features folded in as ACs 23-28 (keyboard nav,
  feed favicons, collapsible sidebar, article sheet, density tiers, article layout),
  S8 added, Out-of-scope boundary redrawn, preserved-test-contract and behavior-
  preservation constraints extended to cover additive features. Status back to
  in-review pending a fresh review-spec pass. Phase 2 must be re-planned and the
  Jul 28 land date revised after approval.
- 2026-07-18 — changes requested — 2 blocking / 7 advisory (delta review). B1: AC 26's
  gate could not distinguish a real sheet from the current full-bleed overlay (every
  listed check already passes today) — AC 26 now pins an objective condition (panel
  narrower than a 1280px viewport, dialog semantics, focus return) with `article-sheet`
  testid. B2: AC 24's privacy claim was readable as either first-party-proxied bytes or
  hotlinked origin URLs — resolved to proxied/cached first-party (stricter reading;
  flagged for Nick's veto in Open questions). Advisories folded: density scoped to the
  list layout only (kills the 3x3 matrix), `m`/empty-selection semantics defined for
  both modes, ARIA selection + dialog a11y made part of ACs 23/26, "article
  sheet"/"article layout" terminology fixed, favicon writes pinned to system context +
  existing fetch hardening, boundary-drift guard noted at AC 11.
- 2026-07-18 — amendment (post-approval, per Nick): AC 24 favicons tightened to
  **domain-deduped** (a domain-keyed store, one blob per eTLD+1, feeds reference the
  domain record) after Nick confirmed the server-side first-party approach over the
  client-side options. Non-material refinement (narrows AC 24, does not change the
  privacy posture or add a feature); gate gains a same-domain-reuse assertion.
- 2026-07-18 — approved — 0 blocking / 5 advisory (re-review). Both round-1 blockers
  verified genuinely closed (the 1280px sheet-width assertion fails against today's
  full-bleed overlay; the favicon posture is single-valued) and all nine round-1
  findings confirmed resolved in the text. The 5 new advisories all folded in: favicon
  bytes stored as a first-party upload (a bare URL field cannot satisfy the AC), sheet
  controls reuse the row testids scoped under `article-sheet`'s `data-item-id`, focus
  fallback defined for close-after-terminal-action, `generate:types` added to AC 27's
  verify, and the virtualizer/ARIA mounting coupling stated in AC 23. Spec approved on
  the expanded scope.
- 2026-07-23 — SCOPE RE-OPENED (Nick's decision during the Phase C/D/E design pass): a
  `/features` page was added (a new route plus a Features nav item) after the Claude Design
  tool surfaced a Features nav item and Nick had the section designed and signed off. Folded
  in as ACs 29-31 (block-driven route, nav item, quality floor), assigned to Phase C; the
  In-scope marketing bullet updated. The approved marketing/blog/features design is pulled to
  `docs/design/components/` (prop contracts, the shared kit, and the Features page; heavier
  page mockups pulled just-in-time per phase). Status back to in-review pending a fresh
  review-spec pass. The Phase 3 (marketing) plan's AC ledger must add 29-31 at its JIT
  review-plan.
- 2026-07-23 — changes requested — 2 blocking / 6 advisory (Features scope-change re-review).
  B1: ACs 29-31 orphaned (no story trace). B2: AC 29 editable-copy scope under-specified and
  its verify too weak to prove the deploy-free-copy goal. Six advisories: by-eye "render matches
  the design" verify, unstated block/data model, em-dashes in the pulled design copy vs the
  no-em-dash rule, missing `/features` per-page meta/OG, and no inline-style re-check for the
  new Phase C route. Blockers recorded in Open questions; resolving with Nick before the spec
  edit and re-review.
- 2026-07-23 — resolutions applied (Nick's calls), re-review pending. B1: added story S9,
  ACs 29-31 traced. B2: AC 29 rewritten (features MarketingPages entry + new block types,
  dedicated route; all visible copy editable; verify strengthened). All six advisories folded:
  render-verify points at the checkpoint, block/data model stated, design copy flagged as
  illustrative placeholder (copy pass strips em-dashes), `/features` meta/OG added to AC 31,
  and the AC 6 inline-style grep extended to the new route. Re-running review-spec.
- 2026-07-23 — approved — 0 blocking / 3 advisory (re-review). Both scope-change blockers
  verified genuinely closed (S9 traces 29-31 and cites them back; AC 29 names the data model,
  widens the editable surface to all visible copy, and its verify proves no hardcoded copy
  string). The 3 new advisories folded: the em-dash pointer made non-exhaustive (adds the
  line-87 subhead), the header eyebrow added to AC 29's editable list, and `/features` meta/OG
  pinned to Payload SEO fields on the `features` entry. Spec approved on the Features scope
  addition (ACs 29-31, story S9).
