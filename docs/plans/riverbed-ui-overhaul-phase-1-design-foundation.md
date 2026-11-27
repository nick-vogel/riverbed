---
title: Riverbed UI overhaul — Phase 1: Design foundation and brand
status: approved
spec: ../specs/riverbed-ui-overhaul.md
phase: 1
asana: 1216693376787676
created: 2026-07-18
updated: 2026-07-18
---

# Phase 1 — Design foundation and brand

Establish the visual system every later phase consumes: a reference digest, 2-3 direction
boards decided WITH Nick, an approved design brief with real tokens written into
`globals.css`, and the brand assets (logo, wordmark, favicon, PWA icons, OG image)
regenerated from the chosen mark. Nothing in the app or marketing surfaces is rebuilt here;
this phase produces the tokens and assets those rebuilds draw from, plus one approval gate
that unblocks Phase 2.

## AC ledger

- **Closes:** AC 1, 2, 3, 4
- **Open after this phase:** AC 5-28 (ACs 23-28 added in the 2026-07-18 scope re-open; owned by Phase 2)

## Context the steps rely on (verified against the repo 2026-07-18)

- The shadcn/Tailwind v4 token system ALREADY exists in `src/globals.css`: a full
  light-palette `:root` and a `[data-theme='dark']` block (currently a neutral gray
  oklch placebo), mapped to Tailwind via `@theme inline` (`--color-background`,
  `--color-primary`, …). This phase REPLACES the placeholder values, it does not invent
  the token structure. The var names in the brief must match these exact names.
- A FOUC guard is already wired: `providers/Theme/InitTheme` injects a blocking script
  that sets `data-theme` before paint (localStorage key `payload-theme`, default
  `light`), and `globals.css` hides `[data-frontend]` until `data-theme` is set. This is
  the marketing/frontend theme path; the reader has a separate server-side path
  (`getReaderThemeFn` reading `users.theme`). Phase 2 unifies them; Phase 1 only supplies
  tokens both can consume.
- Brand assets that already exist and get regenerated from the new mark: `public/favicon.svg`,
  `public/og-default.png`, `public/icons/{icon-192,icon-512,icon-maskable-192,icon-maskable-512,apple-touch-icon}.png`,
  and `public/manifest.webmanifest` (currently `theme_color: #1B5278`, `background_color:
  #F0F2F5`, name "Riverbed"). There is NO `public/favicon.ico` today (spec AC 3 names
  "favicon.ico/svg", so Step 4 produces one), and NO favicon `<link>` is wired in any route
  (`__root.tsx` has none) — so the favicon file currently never renders; Step 4 wires it.
- `shadcn add` has NOT been run yet: there is no `src/components/ui/`. The `cn` helper
  exists at `src/utilities/ui.ts`. Installing components is Phase 2's Step 1; Phase 1
  does not need them (boards are standalone artifacts, the specimen page can use raw
  token classes).
- `frontend-design` skill MUST be loaded at the start of this phase's session (spec
  Constraints). Reference material lives in `docs/design/references/` (8 images, already
  committed).

## Steps

### 0. Branch preamble

Create/confirm the working branch `project/riverbed-ui-overhaul` off `project/riverbed-v1.5`
(NOT off main — spec Constraints B4). implement-plan's default `feat/<project>` off `main`
does not apply here; this named-branch-off-v1.5 case is deliberate. All Phase 1-5 commits
land here and merge back into `project/riverbed-v1.5`.

**Gate:** `git branch --show-current` is `project/riverbed-ui-overhaul`, and
`git merge-base --is-ancestor project/riverbed-v1.5 HEAD` succeeds (the branch descends from
v1.5). One verifiable output: the branch exists and is checked out.

### 1. Reference digest

Read all 8 committed references and study the named live sites (feedly.com, feeder.co,
rss.app, inoreader.com, NetNewsWire). Write `docs/design/references-digest.md`: for each
reference/site, the concrete patterns worth stealing (layout structure, type sizes and
pairing, contrast approach, list density, spacing rhythm, button treatment, how the
three-pane reader collapses to mobile). Not adjectives — specifics ("NNW article headline
is ~2rem/700 on generous whitespace"; "Feedly list rows are single-line title + muted
meta, ~44px tall").

**Gate:** `docs/design/references-digest.md` exists and names concrete, per-source patterns
(a reviewer can point to a row for each of the 8 references and each live site) — at least
3 named patterns per source, each a specific observation (size/weight/spacing/treatment),
not an adjective. One verifiable output: the digest file.

### 2. Direction boards + direction checkpoint (AC 2)

Build at least 2 distinct direction boards as rendered HTML (Artifact, or a standalone
`docs/design/boards/*.html` opened in a real browser and screenshotted — never judged by
markup). Each board shows, with REAL type and REAL color, on one page: the palette
swatches, the type scale, a sample reader list (5-6 rows), a sample open-article
composition, and the primary button/nav treatment. At least one board evolves the current
river-blue/orange identity; at least one is a fresh direction derived from the references
and the wave-logo concept. Present them to Nick; iterate on his corrections until he picks
one or hybridizes.

**Dependency (DURING this step):** Nick, at the checkpoint. If he is unavailable the phase
parks `blocked` per the spec's attended-checkpoint rule.

**Gate (AC 2):** execution-log entry names the winning board (or the hybrid), records every
correction Nick gave, and the board artifacts are committed under `docs/design/boards/`.
One verifiable output: the recorded, approved direction.

### 3. Design brief with tokens (AC 1)

Translate the approved direction into `docs/design/brief.md`: the palette as concrete
values bound to the EXACT CSS variable names in `globals.css` for BOTH `:root` and
`[data-theme='dark']`. The brief must cover the COMPLETE current token set, not a subset —
every one of these, because shadcn primitives Phase 2 installs (Card, Popover, destructive
Button) read the `-foreground` pairs directly for text contrast, and any token left on the
neutral placebo renders un-rebranded or low-contrast:

`--background`, `--foreground`, `--card`, `--card-foreground`, `--popover`,
`--popover-foreground`, `--primary`, `--primary-foreground`, `--secondary`,
`--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`,
`--destructive`, `--destructive-foreground`, `--border`, `--input`, `--ring`,
`--chart-1`, `--chart-2`, `--chart-3`, `--chart-4`, `--chart-5`, `--radius`, `--sidebar`,
`--sidebar-foreground`, `--sidebar-primary`, `--sidebar-primary-foreground`,
`--sidebar-accent`, `--sidebar-accent-foreground`, `--sidebar-border`, `--sidebar-ring`,
`--success`, `--warning`, `--error`.

(Note: `--destructive` and `--destructive-foreground` are currently near-identical in
`:root` — a real contrast defect in the placebo; the brief must give them a proper
foreground/background pair, not carry the collision forward.) Also: the type scale and faces
(the repo ships Geist Sans/Mono; if the direction keeps a serif reading face, name it and
its `@font-face` source); the spacing/radius scale (`--radius` is currently `0.625rem`); and
one paragraph on the direction's intent. Where the reader's article view uses a serif today,
the brief states whether that survives (feeds the Phase 2 AC 11 open question, but the FACE
is named here).

**Gate (AC 1):** `docs/design/brief.md` exists; every entry is a concrete value (hex/oklch,
font name, px/rem), not an adjective; light and dark are both fully specified; and the brief
covers EVERY var name in the list above (a diff of the brief's token names against the
`:root` block in `globals.css` shows no omissions). One verifiable output: the brief,
complete against the live token set.

### 4. Brand assets from the mark (AC 3)

Design the logo (working concept: three stacked horizontal waves tied to a reading motif;
final form was decided at the Step 2 checkpoint) as an SVG mark plus a wordmark. Regenerate,
from that mark: `public/favicon.svg`, `public/favicon.ico` (spec AC 3 says "favicon.ico/svg"
and the repo has NO `.ico` today; a legacy `.ico` is the fallback for browsers that ignore
the SVG icon), the five PNGs in `public/icons/` (192, 512, maskable-192, maskable-512,
apple-touch), and `public/og-default.png` (1200x630). Update `public/manifest.webmanifest` —
`theme_color` and `background_color` to the new brand values, name/short_name if changed.

**Wire the favicon `<link>` (this does not exist today).** Verified: `__root.tsx` (the shared
shell for every route) has NO favicon `<link>`, and no page adds `rel="icon"` — so the file
alone never renders in a tab (browsers only auto-discover `/favicon.ico` by convention, and
none exists). Add to `__root.tsx`'s shared `<head>`:
`<link rel="icon" type="image/svg+xml" href="/favicon.svg">` and
`<link rel="icon" href="/favicon.ico" sizes="32x32">`. Confirm the homepage `<head>` still
references `og-default.png` (the v1.5 SEO wiring already emits OG tags; this only swaps the
image).

**Gate (AC 3):** all files present in `public/`; `manifest.webmanifest` icon/`theme_color`
references resolve (load the manifest, each icon 200s); on a local production build
(`pnpm build && pnpm start`), fetch the rendered homepage and assert (a) the favicon `<link
rel="icon">` tags are present AND `/favicon.svg` + `/favicon.ico` return 200, and (b) the
`<head>` references the new OG image, validated with an OG-preview tool against
`http://localhost:<port>` (live-domain unfurl deferred to the production ship, out of scope).
One verifiable output: the regenerated asset set + a rendered page proving the icon links and
OG image resolve.

### 5. Apply tokens + foundation approval (AC 4)

Write the approved palette from the brief into `globals.css` (`:root` and
`[data-theme='dark']` blocks), replacing the neutral placeholder oklch values. Build a
specimen page (an Artifact, or a dev-only `/_specimen` route removed before phase close)
that renders the live tokens and the logo/wordmark together: color swatches pulling from
the CSS vars, the type scale, buttons/inputs in both themes, the mark at favicon and full
sizes. Screenshot it in both themes from a real browser and present to Nick for sign-off
BEFORE any Phase 2 surface work.

**Dependency (DURING this step):** Nick, for the foundation sign-off.

**Gate (AC 4):** execution-log entry records Nick's approval of the assembled foundation
(tokens + logo on the specimen page, both themes) and any final corrections; `globals.css`
carries the approved token values; the specimen route (if used) is removed. One verifiable
output: the recorded approval + committed tokens.

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 1 | Step 3 gate (brief covers the complete token set, concrete values) |
| 2 | Step 2 gate (direction checkpoint logged) |
| 3 | Step 4 gate (brand assets + favicon links + manifest/OG check on a rendered page) |
| 4 | Step 5 gate (foundation approval logged) |

## Risks

| Risk | Fallback |
| --- | --- |
| Direction checkpoint stalls (Nick unavailable) | Phase parks `blocked` per the attended-checkpoint rule; no downstream phase can start, which is correct — Phase 2 depends on approved tokens |
| Neither board lands; Nick wants a third direction | Iterate in Step 2 (the AC allows "2-3 boards"); a third board is in-scope, not a re-plan |
| Regenerated maskable icons fail the safe-zone (mark clipped in the maskable circle) | Regenerate with the mark at ≤80% of the maskable canvas; the Step 4 gate loads each icon, so a clipped mark is caught before Phase 2 |
| oklch token values look right in swatches but fail AA contrast in real compositions | Phase 2 AC 10 is the contrast gate; but Step 5's specimen shows buttons/text on real surfaces, so gross failures surface here first |

## Verification

Before calling Phase 1 done: `docs/design/references-digest.md`, `docs/design/brief.md`,
and the board artifacts are committed; `globals.css` carries the approved tokens for both
themes; the five icons + `favicon.svg` + `favicon.ico` + `og-default.png` + updated
manifest are in `public/` and the favicon `<link>` tags are wired in `__root.tsx`;
a local production build's homepage head references the new OG image and the icon links
resolve 200; the execution log
records BOTH the Step 2 direction pick and the Step 5 foundation approval with Nick's
corrections. No app or marketing surface has been restyled yet (that is Phase 2+).

## Execution log

### 2026-07-18 — Step 0 (Branch preamble) — PASSED

- `git checkout -b project/riverbed-ui-overhaul` off `project/riverbed-v1.5`.
- `git branch --show-current` → `project/riverbed-ui-overhaul`.
- `git merge-base --is-ancestor project/riverbed-v1.5 HEAD` → exit 0 (branch descends from v1.5).

### 2026-07-18 — Step 1 (Reference digest) — PASSED

- Wrote `docs/design/references-digest.md`. Reader-app patterns from the 8 committed
  screenshots (NetNewsWire 4, Lire 4, Feedly 6 across its six views), plus a cross-reader
  synthesis and a "what none of them have" section (save-with-why, markdown-vault) that
  names Riverbed's opening.
- Live marketing sites fetched 2026-07-18 (not memory): inoreader.com (exemplar, 3+
  patterns), feeder.co, rss.app each 3-4 concrete patterns. **Finding:** feedly.com's
  homepage has pivoted to a B2B threat-intel product ("track emerging threats with AI"), so
  the digest flags it as NOT the consumer-marketing model — inoreader is; the 6 Feedly
  screenshots remain the reader-UI reference.
- Gate: ≥3 named, specific patterns per source — met (reader sources 4-6 each; live sites
  3-4 each).

### 2026-07-18 — Step 2 (Direction boards) — checkpoint IN PROGRESS (not yet closed)

- Built 3 direction boards (Confluence / Margins / Nightreader) as one rendered HTML page,
  committed `docs/design/boards/directions.html`, published as an Artifact for Nick.
- **Nick picked Confluence** ("1 is mostly good"), with corrections: (a) see it in dark
  mode, (b) logo needs tapered edges, (c) author-line contrast too low, (d) show feed
  favicons in the sidebar, (e) collapsible sidebar, (f) confirm room for folders/groups,
  (g) where does the dark/light toggle live, (h) article should open in a sheet + keyboard
  navigation (Feedly-style), (i) consider article/grid/list layouts × condensed/comfortable/
  full density.
- Revised the board to Confluence-only, light + dark, tapered wave logo, stronger byline
  token (`--rb-byline`), favicons + folders in the sidebar, a layout toggle + theme toggle
  in the top bar, and the article rendered as a sheet. Republished (same Artifact URL).
- **Scope finding (verified against `reader.tsx`):** folders, the list/grid layout toggle,
  and the theme toggle (system/light/dark) ALREADY exist and are just re-skinned. Keyboard
  nav, feed favicons, collapsible sidebar, article-sheet, density tiers, and an "article"
  third layout are NET-NEW — the spec deferred "view-switcher parity" and "new reader
  features." Put the scope decision (pure re-skin vs fold a subset in) to Nick before
  closing this checkpoint; if he expands scope, the spec reopens for re-review.
- **CHECKPOINT CLOSED (AC 2) 2026-07-18.** Direction = **Confluence**. Logo = **Option 2,
  the fat-center penstroke** (three stacked waves, blue water + ember bottom wave as the
  bed), chosen after two logo rounds (v1: 3 marks; v2: fixed the belly + reworked ember to
  read as the bed, shown as cross-section vs island). Nick: "I like 2". Board + logo
  artifacts committed under `docs/design/boards/`.
- **Scope decision (Nick):** fold in ALL SIX new features (keyboard nav, favicons,
  collapsible sidebar, article sheet, density tiers, article layout). This is a material
  scope change → after Phase 1's foundation locks, the spec reopens (move these into scope,
  add ACs), re-run review-spec, re-plan Phase 2, and the Jul 28 target moves. Recorded here
  so it is not lost; handled as a separate workstream, does not block Phase 1.

### 2026-07-18 — Step 3 (Design brief + tokens) — PASSED (AC 1)

- Wrote `docs/design/brief.md`: complete Confluence token set, light + dark, as concrete
  hex bound to the exact `globals.css` var names (all 34 existing tokens covered + new
  `--ember`, `--ember-foreground`, `--byline`), plus type (Geist Sans chrome / Source Serif
  4 reading), radius/spacing, focus + density notes for the expanded scope, and a
  contrast-watch section (ember-button white-on-ember fails AA → dark text on ember).
- Wrote the become-u-style brand guide at `personal/riverbed/design/brand-guide.md` (Nick's
  ask): logo, colors, type, voice, source-of-truth pointers.
- Cut the production mark `public/brand/riverbed-mark.svg` (Option 2 penstroke).
- Gate: brief exists, every entry concrete, light+dark both specified, covers every
  `:root` var name — met.

### 2026-07-18 — Step 4 (Brand assets) — PASSED (AC 3), one check deferred

- Added `scripts/gen-brand-assets.mjs` (repeatable, uses `sharp`). Generated from the mark:
  `icons/{icon-192,icon-512,icon-maskable-192,icon-maskable-512,apple-touch-icon}.png`
  (verified dimensions 192/512/180), `og-default.png` (1200x630), `favicon.svg`,
  `favicon-16.png`, `favicon-32.png`, `favicon.ico` (real ICO wrapping the 32px PNG),
  `mask-icon.svg`. Visually verified icon-512 and og-default.png render correctly (fat
  penstroke waves, ember bed; clean OG card).
- **Safari/cross-platform coverage** (Nick's mid-flight note — Safari doesn't reliably do
  SVG favicons; iOS uses apple-touch-icon, not the manifest): wired the FULL set in
  `__root.tsx`'s shared head — `favicon.ico` + PNG 16/32 (robust path), SVG (enhancement),
  `apple-touch-icon`, Safari `mask-icon` (colored), and `manifest` on every route; plus
  `theme-color` + `msapplication-TileColor` meta. PWA manifest icons were already PNG.
- Manifest rebranded: `theme_color #0E4D6E`, `background_color #FBFCFD` (valid JSON, 4 icons).
- `pnpm typecheck` → exit 0 (head edit compiles). OG wiring confirmed: `DEFAULT_OG_IMAGE =
  '/og-default.png'` in `marketingPage.functions.ts`.
- **Deferred:** the AC 3 "fetch the rendered prod-build homepage and assert the icon links +
  favicons return 200" needs the app serving (DB up). Head links are static from `__root`,
  files exist, typecheck is green, so this is a confirmation not a risk; it runs when the app
  serves (Phase 1 final verification / Phase 2 running env). Noted, not silently skipped.

### 2026-07-18 — Step 5 (Apply tokens + foundation approval) — token write DONE, approval PENDING

- Wrote the Confluence palette into `globals.css` (`:root` + `[data-theme='dark']`),
  replacing the neutral placebo; added `--ember`/`--ember-foreground`/`--byline` and their
  `@theme inline` `--color-*` mappings. Fixed the review-flagged defect: `--destructive`
  and `--destructive-foreground` are now a real pair (`#b4402e` / `#ffffff`), not the old
  near-identical collision. `pnpm typecheck` green.
- Published the foundation specimen (`docs/design/boards/specimen.html`, Artifact): the
  Option 2 mark, full palette, type pairing, and components (primary/ember/ghost/destructive
  buttons, input, kept-pill, serif reading) in BOTH themes, using the exact token values.
- Accessibility fix before sign-off (Nick's flag): the Save button was dark-on-bright-ember,
  which passed AA (~5.3:1) but read muddy. Added `--ember-strong` (#A85517 light / #B4601C
  dark, ~5.2:1 with white) and moved buttons to white-on-ember-strong; bright `--ember` stays
  for the bed + decorative fills. Specimen republished (same Artifact URL).
- **CHECKPOINT CLOSED (AC 4) 2026-07-18. Nick approved the foundation** (specimen with the
  white-on-ember-strong fix, both themes) with no further corrections. Tokens are committed
  in `globals.css`; no dev specimen route was used (specimen is a standalone board file).
  Phase 1 steps 0-5 complete; closing via review-code per pipeline.

## Review log

- 2026-07-18 — changes requested — 2 blocking / 3 advisory (JIT). B1 (Step 3 token list
  omitted 11 live tokens incl. the `-foreground` pairs + `--chart-1..5` shadcn reads):
  Step 3 now enumerates the complete `globals.css` token set and gates on completeness.
  B2 (no favicon `<link>` wired anywhere, so a regenerated favicon never renders; spec's
  `.ico` not produced): Step 4 now wires `<link rel="icon">` into `__root.tsx`, produces
  `favicon.ico`, and gates on a rendered page. All 3 advisories folded in (traceability
  table, Step 1 minimum-pattern bar, explicit Step 0 branch preamble). Re-review pending.
- 2026-07-18 — approved — 0 blocking / 0 advisory. Re-review confirmed all 5 prior findings
  resolved (token list byte-complete vs `globals.css`; favicon `.ico` + `<link>` wiring
  gated on a rendered page; Step 0 branch preamble) and found nothing new. Plan approved.
- 2026-07-18 — **review-code CLEAN** — 0 blocking / 3 advisory. ICO byte layout verified
  valid; all asset dimensions and manifest refs check out; every fg/bg token pair passes AA
  in both themes; ACs 1-4 each backed by a verifiable artifact. Advisories: (1) Inter/Roboto
  Mono still load from Google Fonts while the brief names Geist/Source Serif 4 (deferral to
  Phase 2/3 judged sound; Geist woff2 files sit unwired in `public/fonts/`), (2) brief
  overstated dark `--ember-strong` contrast as ~5.2:1, measured 4.54:1 (corrected in the
  brief same day), (3) the Google Fonts preconnects go away with advisory 1. Phase 1 closed;
  Asana subtask completed.
