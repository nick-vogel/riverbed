---
title: Riverbed UI overhaul — Phase 2: App redesign and reader features
status: approved
spec: ../specs/riverbed-ui-overhaul.md
phase: 2
asana: 1216694160472250
created: 2026-07-18
updated: 2026-07-18
---

# Phase 2 — App redesign and reader features

Rebuild the four authenticated app surfaces (`/reader`, `/feeds`, `/login`, `/account`) on
the Phase 1 design system: install the shadcn primitives, migrate the reader off its
bespoke `[data-riverbed]` inline-CSS world onto the token system, delete `RIVERBED_STYLE`
and every ad-hoc inline style, unify theming onto one token set, standardize icons on
lucide-react, and hold the accessibility floor. **Then, on the rebuilt reader, add the six
sanctioned new features (spec ACs 23-28): keyboard navigation, feed favicons, a collapsible
sidebar, an article-in-a-sheet, density tiers, and an "article" third layout.** The split is
strict: the redesign preserves every existing v1 behavior and the gate scripts' test
contract UNCHANGED (the existing gates are the regression harness), while the six additions
are additive, each proven by its OWN new gate. Nick's decision (2026-07-18) folded all six
into this phase rather than a separate one.

## AC ledger

- **Closes:** AC 5, 6, 7, 8, 9, 10, 11, 23, 24, 25, 26, 27, 28
- **Open after this phase:** AC 12-22 (ACs 23-28 close here; Phases 3-5 own 12-22)

## Context the steps rely on (verified against the repo 2026-07-18)

- **Two theme worlds today.** Marketing/frontend uses `[data-frontend]` + `InitTheme`
  (localStorage `payload-theme`); the reader uses `[data-riverbed]` + `getReaderThemeFn`
  (server-side, reads `users.theme`, bakes `data-theme` into SSR with no flash, falls back
  to `prefers-color-scheme` for the "system" case). AC 7 ("ONE token set", "the existing
  preference mechanism still works") means: unify both surfaces onto the `data-theme` +
  `globals.css` token system, KEEP the reader's server-side per-user override (that path
  is what gives the reader no-flash SSR) and KEEP `InitTheme` for the pre-auth surfaces.
  Do not collapse `users.theme` into localStorage or vice versa; both inputs stay, feeding
  one output (`data-theme`).
- **The preserved test contract is load-bearing** (spec Constraints). The rebuild must keep
  every `data-testid`, the `aria-pressed` attributes on the reader's view/layout/theme
  toggles and read/pin buttons, and the exact `<svg class="lucide lucide-rss">` output the
  feature block emits. `gate-pages-render.mjs:125` asserts that svg class; lucide-react's
  `Rss` component emits it natively, so keeping lucide (AC 8) satisfies it as long as the
  svg is not wrapped away.
- **`shadcn add` has not run.** No `src/components/ui/`. `components.json` is configured
  (`baseColor: slate`, cssVariables, `aliases.components: @/components`,
  `aliases.utils: @/utilities/ui`). `cn` helper exists at `src/utilities/ui.ts`.
- **The surfaces.** `reader.tsx` (~1124 lines, the bulk), `feeds.tsx`, `login.tsx`,
  `account.tsx` are the four app routes; `index.tsx`, `$slug.tsx`, `MarketingBlocks.tsx`,
  `MarketingLayout.tsx`, `demo.tsx` also carry inline `style=` but are marketing/demo
  surfaces — AC 6's grep covers `src/app` + `src/components`, so their inline styles must
  go too, but their full restyle is Phase 3 (marketing) / Phase 5 (demo). Practically:
  Phase 2 removes inline styles from the app routes; the marketing/demo files either get
  their inline styles removed here or are explicitly on Phase 3/5's plate — resolve at this
  phase's JIT review which files Phase 2 owns vs defers, so AC 6's grep target is
  unambiguous before implementation. (Recommended: Phase 2 owns the 4 app routes + shared
  app chrome; Phase 3 owns `index.tsx`/`$slug.tsx`/`Marketing*`; Phase 5 owns `demo.tsx`.
  AC 6's "redesigned app surface" then scopes cleanly to the 4 app routes, and AC 22's
  final regression is where the whole-tree grep must be zero.)
- **Model:** implement-plan runs on Opus for this phase (spec Constraints). `frontend-design`
  skill loaded at session start.
- **The six new features (ACs 23-28) and their schema/code touch-points** (verified against
  the repo 2026-07-18):
  - **Article view is a full-bleed overlay today** (`reader.tsx` ~line 1030: `data-testid=
    "article-view"` on a `position:fixed; inset:0` div). AC 26 replaces it with a Feedly-
    style sheet (panel + scrim, narrower than a 1280px viewport, `role="dialog"` +
    `aria-modal`, focus trap + return). The `article-view`/`article-content`/`close-article`
    testids move onto the sheet's equivalent elements; the sheet's save/mark controls REUSE
    the row testids scoped under an `article-sheet` element carrying the open item's
    `data-item-id` (spec AC 26), so the existing gates' row-scoped selectors stay unambiguous.
  - **The list is a fixed-height virtualizer** (`useVirtualizer`, `estimateSize: () =>
    rowEstimate` where `rowEstimate = layout === 'grid' ? 220 : 132`, `overscan: 6`, no
    `measureElement`). AC 27 density and AC 23 keyboard both interact with this: density's
    `comfortable` default MUST keep list rows at 132 (grid at 220) so `gate-triage.mjs`'s
    fixed `ROW_H = 132` scroll math is unbroken; keyboard selection must keep the selected
    row mounted (scroll-into-window on select) so an `aria-activedescendant`/roving-focus
    target never points at an unmounted node.
  - **Schema changes** (all via `pnpm generate:types`, existing values untouched so no data
    migration): `Users.layout` select gains an `article` option beside `list`/`grid` (AC 28);
    a new `Users.density` select `condensed`/`comfortable`/`full`, default `comfortable`
    (AC 27); a favicon reference on `Feeds` (AC 24). Users prefs persist through the existing
    `PATCH /api/users/:id` path the reader already uses for `theme`/`layout`.
  - **Favicon storage (AC 24), domain-deduped (Nick's call 2026-07-18):** favicons are
    per-SITE, so they are keyed by domain (eTLD+1), NOT per-feed. A domain-keyed store holds
    one uploaded icon per site; each `Feeds` doc references its domain record (e.g. a
    `faviconDomain` relationship or a domain string joined to the store), so two feeds on
    `arstechnica.com` share one blob and an icon is fetched/stored once per domain regardless
    of feed/user count. Bytes are fetched server-side (at subscribe + refresh, in system
    context / `overrideAccess` — `Feeds` is admin-write and shared) and stored as a first-
    party upload. `Media` is an upload collection (`slug: 'media'`, `upload.imageSizes`
    configured); Step decides between reusing `Media` and a dedicated tiny upload collection
    (Media's `imageSizes` may over-process a 32px icon). The rendered `src` is same-origin;
    the client never requests a non-Riverbed host for an icon. Fetch reuses the existing
    server-side feed-fetch path + its redirect/error hardening. An eTLD+1 helper (the
    `tldts`/`psl`-style public-suffix logic) is needed so `news.bbc.co.uk` and `bbc.co.uk`
    key correctly — name the library at the JIT review.
  - **Sidebar (ACs 24/25)** is the reader's `<nav>` (`reader.tsx` ~line 642) holding
    `folder-group` + `feed-unread-count`. Favicons render per feed row there; collapse is a
    per-device localStorage state (NOT a Users pref, per AC 25), collapsing to an icon rail.

## Steps

### 1. Install shadcn primitives on the Phase 1 tokens

Run `pnpm dlx shadcn@latest add` for the primitives the four surfaces need (at minimum:
button, input, label, dialog, dropdown-menu, tabs, card, sonner or toast, tooltip,
skeleton, switch/toggle-group for the view/layout/theme toggles). Confirm each generated
component reads the Phase 1 CSS-variable tokens (they should, via `components.json`
cssVariables + the `@theme inline` mapping) and renders in both themes.

**Gate:** `src/components/ui/` exists with the primitives; `pnpm build` and `pnpm typecheck`
green; a throwaway render (Artifact or dev route, screenshotted both themes) shows the
primitives themed from the tokens, not shadcn's slate defaults. One verifiable output: the
installed, token-bound primitive set.

### 2. Reader rebuild (AC 5)

Rebuild `/reader` on the design system: unread list, river mode (auto-mark + undo), triage
mode, article view, save-with-why. Replace `RIVERBED_STYLE` and inline styles with shadcn
components + token classes. Carry the preserved test contract forward verbatim — every
reader `data-testid` (`open-item`, `mark-read`, `mark-unread`, `dismiss`, `save`,
`save-prompt`, `confirm-save`, `cancel-save`, `article-view`, `article-content`,
`close-article`, `mode-select`, `layout-toggle`, `theme-toggle`, `settings-panel`,
`history-list`, `history-item`, `folder-group`, `folder-sidebar`, `feed-unread-count`, …),
the `aria-pressed` toggles, and lucide icons. Before starting, enumerate the exact
`data-testid`/`aria-pressed` subset the reader gates assert (grep the six reader gates) and
treat it as fixed API.

**Gate (AC 5):** the reader-facing gates run UNCHANGED and green: `gate-reader-unread.mjs`,
`gate-triage.mjs`, `gate-save.mjs`, `gate-templates.mjs`, `gate-tokens.mjs`,
`access-matrix.mjs`. Any diff to a gate script to make it pass is a violation to flag, not
a fix. One verifiable output: those six scripts green, listed in the execution log with the
commands run.

### 3. Login, feeds, account rebuild + inline-style removal (AC 6)

Rebuild `/login`, `/feeds`, `/account` on the same primitives. **File ownership resolved
(JIT review 2026-07-18):** Phase 2 owns the four app routes only — `reader.tsx`, `feeds.tsx`,
`login.tsx`, `account.tsx` — plus any shared app chrome they import. `demo.tsx` (its own
`RIVERBED_STYLE` copy + inline styles) is Phase 5's; `index.tsx`, `$slug.tsx`,
`MarketingBlocks.tsx`, `MarketingLayout.tsx` are Phase 3's. The `RIVERBED_STYLE` constant in
`reader.tsx` is removed here; the separate copy in `demo.tsx` is NOT (Phase 5). Each Phase 2
route imports components/tokens from the system. The whole-tree grep reaching zero is AC 22's
final-regression job (Phase 5), NOT this gate — so this gate is scoped to the owned files to
avoid forcing scope-creep into Phase 3/5's files.

**Gate (AC 6):** scoped to the four Phase-2-owned files:
`grep -rn "RIVERBED_STYLE" src/app/reader.tsx src/app/feeds.tsx src/app/login.tsx src/app/account.tsx`
returns nothing, AND
`grep -rnE "style=(\{\{|\")" src/app/reader.tsx src/app/feeds.tsx src/app/login.tsx src/app/account.tsx`
plus any shared app-chrome components those four import returns nothing except a short,
documented allowlist in this file (narrow unavoidable exceptions only, each with a one-line
reason — no "not converted yet" entries). The demo/marketing files still carrying inline
styles are expected and belong to Phases 3/5. One verifiable output: both scoped greps clean
(modulo the logged allowlist).

**AC 6 inline-style allowlist (the only permitted `style=` in the four owned files):**
- `reader.tsx` — the TanStack Virtual spacer + per-row positioning: `style={{ height:
  virtualizer.getTotalSize() }}` and `style={{ height: rowEstimate, transform:
  translateY(${row.start}px) }}`. These are per-render computed geometry (total scroll height
  and each row's absolute offset) that the virtualizer requires; they cannot be static Tailwind
  classes. This is the standard TanStack Virtual pattern. `login.tsx`, `feeds.tsx`,
  `account.tsx` carry zero inline styles.

### 4. Theme unification (AC 7)

Drive `/reader` and all app surfaces from the single `globals.css` token set. Keep the
reader's server-side `users.theme` override (SSR no-flash path) and `InitTheme` for the
pre-auth surfaces; both feed the one `data-theme` output. No FOUC on first paint in any
stored preference; no unstyled flash on toggle.

**Gate (AC 7):** both themes screenshotted per surface (real browser); toggling the stored
preference flips the UI in place with no full reload; a hard refresh under each stored
preference (light / dark / system) paints the correct theme on the first frame (no FOUC).
One verifiable output: the screenshot set + the documented no-flash checks.

### 5. Icon audit (AC 8)

Confirm icons are exclusively lucide-react across the rebuilt surfaces; the only hand-SVG
allowed is the logo/wordmark component (allowlisted by path).

**Gate (AC 8):** no other icon package in `package.json`; `grep -rnE "<svg" src/app
src/components` returns only the allowlisted logo/wordmark paths. One verifiable output:
the clean grep.

### 6. PWA rebrand (AC 9)

Ensure the manifest carries the new name/icons/theme-color (icons + colors regenerated in
Phase 1; confirm they are wired and the installed app shows the new mark). Service worker
(`public/sw.js`) untouched in behavior.

**Gate (AC 9):** Lighthouse PWA installability check passes on `/reader`; the installed
Home Screen icon shows the new mark. One verifiable output: the installability pass +
screenshot of the installed icon.

### 7. Article-in-a-sheet (AC 26)

Replace the full-bleed `article-view` overlay with a Feedly-style sheet: a panel over a
scrim, the unread list staying mounted behind it, scroll position preserved on close. Dialog
semantics: `role="dialog"` + `aria-modal="true"`, focus moves into the sheet on open, is
trapped while open, returns to the originating list row on close (or the successor row if the
open item was removed by a save/mark-read from the sheet, or the list container if the list
emptied — never `body`). Carry `article-view`/`article-content`/`close-article` onto the
sheet's equivalent elements; the sheet's save-with-why / mark-unread / source-link controls
reuse the existing testids scoped inside an `article-sheet` element that carries the open
item's `data-item-id`. On mobile widths the sheet is full-screen. Built first among the six
because AC 23's `o`/`Enter` opens it.

**Gate (AC 26):** new `gate-sheet.mjs` opens an item and asserts (a) the `article-sheet`
bounding-box width is strictly less than the viewport width at a 1280px viewport (defeats the
old full-bleed overlay), (b) the unread list is still in the DOM behind it, (c) `role`/
`aria-modal` present and focus lands inside the sheet, (d) close via the button AND via Esc,
(e) focus returns to the originating row and list scroll position is restored, (f) after a
save from the sheet, close lands focus on the successor row, (g) at a 390px mobile viewport
the sheet is full-width (bounding box == viewport width), the counterpart to the 1280px
partial-width check in (a). `gate-save.mjs`, `gate-reader-unread.mjs`, `gate-triage.mjs` pass
unchanged. One verifiable output: the new gate green + the three existing reader gates
unchanged.

### 8. Keyboard navigation (AC 23)

Add desktop keyboard nav to `/reader`: `j`/`k` move a visible selection down/up the unread
list (selection scrolls into the virtualizer window; `j` from no selection picks the first
visible item), `o`/`Enter` open the selected item in the sheet (Step 7), `Esc` closes the
INNERMOST layer first — an open save prompt before the sheet that contains it, then the sheet
itself (so `Esc` inside a sheet's save-with-why dismisses the prompt and leaves the sheet
open; a second `Esc` closes the sheet) — `m` toggles read/unread on the selection in BOTH
river and triage modes (triage's dismiss is deliberately unbound), `s` opens save-with-why.
Shortcuts
are suppressed while focus is in an input/textarea/contenteditable. Selection is exposed to
assistive tech via roving focus OR `aria-activedescendant` (visual highlight alone fails);
whichever is chosen, the selected row stays mounted (scroll-into-window on select) so the
ARIA target never points at an unmounted virtualizer node.

**Gate (AC 23):** new `gate-keyboard.mjs` drives the full sequence — `j` from empty selection
lands on the first item, `j`/`k` movement including across a virtualizer window boundary,
`o` → sheet opens, `m` → unread count changes in each mode, `s` → save prompt opens and
typing "jkms" into the why field causes NO navigation, `Esc` closes — and asserts the ARIA
selection mechanism is present on the list, and asserts the innermost-first `Esc` precedence
(open the sheet, open its save prompt, one `Esc` closes only the prompt with the sheet still
present, a second `Esc` closes the sheet). Existing reader gates pass unchanged. One
verifiable output: `gate-keyboard.mjs` green.

### 9. Row-height model + article layout (AC 28)

**Prerequisite for both this step and Step 10 — make the virtualizer height-aware.** Today
`reader.tsx:421` is `rowEstimate = layout === 'grid' ? 220 : 132` with NO `article` branch and
NO `measureElement` (confirmed by `gate-triage.mjs`'s header: the virtualizer never
re-measures). Adding taller rows without telling the virtualizer their height makes rows
overlap or leaves scroll gaps. Fix: replace the ternary with a single source of truth keyed on
BOTH `layout` and `density` — a `ROW_HEIGHTS` lookup table (e.g. `ROW_HEIGHTS[layout][density]`,
list/comfortable = **132 exactly** to preserve `gate-triage.mjs`'s `ROW_H`, grid = 220 for all
densities since density is list-only, article = a **fixed, design-determined height** the
implementer sets for the card — NOT a DOM measurement; there is no `measureElement`, so the
card's CSS height must be locked to this value) — and pass
`estimateSize: () => ROW_HEIGHTS[layout][density]`. The rendered row's CSS height MUST equal
its table entry for every tier; the deterministic-scroll gate below is what proves
estimate == render.

**Mandatory (verified against the installed `@tanstack/virtual-core@3.17.4`):** changing
`estimateSize`'s return value alone does NOT invalidate the virtualizer's measurement cache —
`estimateSize` is not among `getMeasurementOptions`'s memo deps, and with no `measureElement`
the size cache only refreshes when `itemSizeCacheVersion` bumps, which happens ONLY via an
explicit `virtualizer.measure()`. So the plan does not rely on closure re-runs: call
`virtualizer.measure()` in an effect keyed on `[layout, density]` (unconditionally, not "if it
caches") so switching layout/density re-lays-out at the new heights. Skipping this renders rows
at stale heights (overlap/gaps) — the exact defect this step exists to prevent.

Then add the `article` option to the `layout-toggle` (beside `list`/`grid`): the unread list
renders as expanded cards (title, byline, excerpt, image when present), Feedly's article view
as the model, at the fixed `ROW_HEIGHTS.article` height. Persist through the EXISTING
`Users.layout` select with the enum extended to include `article` (existing `list`/`grid`
values untouched, so no migration). **Check for an exhaustive switch on `layout`** (`list`/
`grid`) anywhere in `reader.tsx` that an `article` value would fall through — handle the new
case explicitly. `aria-pressed` semantics match the current toggle; `pnpm generate:types`
after the enum change.

**Gate (AC 28):** new `gate-article-layout.mjs` selects the article layout and asserts (a) the
`data-testid="layout-article"` option is `aria-pressed` and cards show byline/excerpt, (b)
**deterministic scroll** — with the fixed `ROW_HEIGHTS.article`, setting `scrollTop` to
`N × ROW_HEIGHTS.article` brings row N to the top (proves the estimate matches the rendered
height, i.e. no overlap/gap), the same fixed-height scroll technique `gate-triage.mjs` uses,
(c) persistence across reload; `gate-reader-unread.mjs`'s existing list/grid `aria-pressed`
assertions pass unchanged; `pnpm generate:types` green. One verifiable output:
`gate-article-layout.mjs` green.

### 10. Density tiers (AC 27)

Add a per-user density control to the LIST layout: `condensed` / `comfortable` / `full`,
persisted via a new `Users.density` select (default `comfortable`) written through the
existing `PATCH /api/users/:id` path, toggle options carrying `aria-pressed`. Wire the three
heights into the `ROW_HEIGHTS` table from Step 9: `list/comfortable` = **132 exactly** (keeps
`gate-triage.mjs`'s fixed-`ROW_H` math and the other reader gates green), `condensed` < 132
(tighter row, trimmed meta), `full` > 132 (excerpt/enclosure preview). Density applies to
`list` only — the control is disabled/hidden on `grid` AND on `article` (both exist by now,
Step 9 having landed `article`), and grid/article keep their single `ROW_HEIGHTS` entry.
`pnpm generate:types` after the field is added.

**Gate (AC 27):** new `gate-density.mjs` flips each tier and asserts (a) the row-height
ordering `condensed < comfortable < full`, (b) **deterministic scroll on each tier** —
`scrollTop = N × ROW_HEIGHTS.list[tier]` lands row N at the top on all three tiers (proves the
estimate tracks the render per tier, not just at the default), (c) the control is inert on
`grid` and `article`, (d) persistence across reload AND on a second signed-in context (the
cross-device proof `gate-reader-unread.mjs` uses for layout); `pnpm generate:types` green;
existing gates pass unchanged on the `comfortable` default. One verifiable output:
`gate-density.mjs` green + types regenerate.

### 11. Feed favicons (AC 24), domain-deduped

Resolve and store each site's favicon server-side (at subscribe + refresh) as a first-party
upload in a **domain-keyed store** (one blob per eTLD+1); each `Feeds` doc references its
domain record, so feeds sharing a domain share one icon and nothing is fetched or stored
twice. Render the icon on each sidebar feed row; a feed with no resolvable favicon falls back
to a lucide glyph. Resolution runs in system context (`overrideAccess`, never the reader's
`req`).

**Refresh when a site changes its favicon (staleness, throttled, bounded within the cycle).**
The domain record carries a `fetchedAt` (and, when the origin provides them, the favicon
response's `ETag`/`Last-Modified`). Favicons change rarely, and the feed poll runs often, so a
domain is eligible for revalidation only when `fetchedAt` is older than a TTL (default
**30 days**, a tunable constant). A `304` (via `If-None-Match`/`If-Modified-Since`) just
refreshes `fetchedAt`; a `200` with changed bytes replaces the one blob, so every feed on that
domain updates at once (the shared reference is stable). Domain-keyed dedup means at most one
revalidation per domain per TTL window regardless of feed/user count.

**Architecture-honest placement (JIT re-review finding — corrected).** This repo has NO
background worker: `runPollCycle` (`src/lib/pollFeeds.ts`) is a sequential awaited loop, the
Payload jobs queue is request-driven (the same cron `/run` hit queues AND executes due jobs —
`CLAUDE.md`), and the manual refresh route is synchronous. There is no `waitUntil`-style
fire-and-forget primitive, so "truly off the critical path" is not achievable here without
building one (out of scope). Instead, revalidation is made cheap and NON-BLOCKING within the
existing cycle: (1) at most **K eligible domains per poll cycle** (default 5, tunable) are
revalidated, the rest deferred to later cycles, so per-cycle added work is capped; (2) each
favicon request uses a SHORT dedicated timeout (e.g. 3s, below the 10s feed
`FETCH_TIMEOUT_MS`); (3) every favicon fetch is wrapped so a timeout/error is swallowed and
leaves `fetchedAt` untouched (retry next eligible cycle) — a favicon result NEVER changes or
fails the feed-poll outcome. Worst-case added latency per cycle is bounded to K × 3s and
cannot break polling. (If a genuine background worker is added later, this lifts out to it
unchanged.) The gate below forces a real change to be picked up on refresh regardless of
placement.

**Binary-safe fetch + per-call timeout (JIT review findings — load-bearing, mechanism
specified).** `guardedFetch` in `src/lib/feedFetcher.ts` today has the positional signature
`guardedFetch(rawUrl, headers, cap, deps)`, hardcodes `const body = await readCapped(res, cap)`
inline in its redirect loop (and `readCapped` does `Buffer.concat(chunks).toString('utf8')` — an
unconditional UTF-8 decode that silently corrupts binary bytes; a PNG/ICO favicon comes back
garbled), and hardcodes `signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)` (`FETCH_TIMEOUT_MS =
10_000`, a module constant not threaded through any param). `readCapped`'s only caller is
`guardedFetch` itself. Fix: add a trailing **options bag** to `guardedFetch` carrying BOTH
`bodyMode: 'text' | 'binary'` (default `'text'`) AND `timeoutMs?: number` (default
`FETCH_TIMEOUT_MS`) — i.e. `guardedFetch(rawUrl, headers, cap, deps, { bodyMode, timeoutMs })`,
and internally use `AbortSignal.timeout(opts.timeoutMs ?? FETCH_TIMEOUT_MS)`. Both defaults
preserve the three existing callers (`fetchFeed`, `fetchAndDiscover`, `fetchArticleHtml`) byte-
for-byte — they pass no options bag, so they stay `'text'` at the 10s timeout with no return-
type churn. The favicon path calls
`guardedFetch(faviconUrl, headers, cap, deps, { bodyMode: 'binary', timeoutMs: 3000 })`, which
returns the raw `Buffer` (no `.toString('utf8')`) under the same SSRF/redirect/politeness
guards but a **3s** ceiling — this is the mechanism the K × 3s per-cycle bound above depends on.
(A parallel function duplicating the redirect loop is the fallback if the union return type
proves awkward, but the options bag is preferred so the SSRF/redirect logic stays single-
sourced.) The gate's "sidebar row renders it" check must validate the stored bytes are a real
image (dimensions or magic-byte sniff), not merely that a Media doc was created, or a
corrupted-but-present blob would false-pass.

**eTLD+1 helper (JIT review finding).** The domain-dedup key needs a public-suffix library
(`tldts` or `psl`) so `news.bbc.co.uk` and `bbc.co.uk` key to the same registrable domain.
Neither is a dependency today; whichever is added carries this repo's known CJS/Vite interop
risk — `feedFetcher.ts` documents that `rss-parser` (CJS) "mis-transforms its interop" in the
Vite server-route module runner and needs `createRequire` treatment (same class as the tslib
pin in `vite.config.ts`). Verify the chosen lib loads in a server route before building on it;
prefer an ESM-native option (`tldts` ships ESM) to sidestep it. Also decide `Media` vs a
dedicated tiny upload collection (Media's `imageSizes` may over-process a 32px icon); record
all three choices (binary reader, eTLD+1 lib, storage collection).

**Gate (AC 24):** new `gate-favicons.mjs` subscribes a feed with a known favicon and asserts
(a) the sidebar row renders it AND the stored bytes are a valid image (dimensions/magic-byte
sniff, not merely a Media doc existing — catches the binary-corruption failure mode),
(b) the rendered icon URL is same-origin (no `http(s)://` host other than the app's own),
(c) a SECOND feed on the same domain reuses the one stored blob (no duplicate), (d) the lucide
fallback renders for a feed without one, (e) **refresh picks up a change** — force the domain
record's `fetchedAt` past the TTL (or clear its validators), point the origin at a different
icon, run the refresh path, and assert the stored blob updated and all feeds on that domain
now render the new icon; `pnpm generate:types` green after the schema addition. One verifiable
output: `gate-favicons.mjs` green.

### 12. Collapsible sidebar (AC 25)

Add a control that collapses the reader sidebar to an icon rail (mark, feed favicons, unread
badge affordance) and back, persisting the collapsed state per-device in localStorage (NOT a
Users pref); the `folder-group` / `feed-unread-count` testids survive. Note: the reader has NO
layout-driven mobile reflow today (the sidebar is a fixed `220px 1fr` grid; only theme uses a
media query), so there is no existing mobile behavior to preserve — the collapse control is the
first responsive affordance here. Whether collapse auto-engages at narrow widths is a
checkpoint (Step 14) call, not gated.

**Gate (AC 25):** new `gate-sidebar.mjs` toggles collapse at a desktop viewport, reloads, and
asserts the collapsed state held and the expand affordance works; existing reader gates pass
unchanged. Mobile reflow (if any is added) is verified at the Step 14 human checkpoint, not
here. One verifiable output: `gate-sidebar.mjs` green.

### 13. Accessibility floor (AC 10)

Body text and interactive chrome meet WCAG AA contrast in BOTH themes on every rebuilt app
surface, INCLUDING the six new features (the sheet, the keyboard-selection affordance, the
density/layout toggles, the collapsed rail). Run Lighthouse accessibility on `/reader`,
`/login`, `/feeds`, `/account`. Run AFTER Steps 7-12 so the new interactive chrome is in
scope.

**Gate (AC 10):** Lighthouse accessibility ≥ 95 per surface, scores recorded in the
execution log; AA contrast confirmed in both themes. One verifiable output: the four
scores logged. (Any sub-95 surface is fixed before the checkpoint, not waved through.)

### 14. App checkpoint (AC 11)

Present the rebuilt reader (list + article sheet, both themes, desktop + mobile widths) and
feeds to Nick from real-browser screenshots, demonstrating all six new features (the keyboard
map is confirmed here, plus favicons, the collapsed sidebar, the density tiers, and the
article layout); iterate on corrections; fold generalizable taste fixes into
`docs/design/brief.md`.

**Dependency (DURING this step):** Nick, at the checkpoint.

**Gate (AC 11):** execution-log entry records Nick's approval and every correction; the
reading-view typography open question (serif vs sans) is resolved here and recorded, along
with the AC 23 keyboard map, the AC 27 density visuals, and the AC 25 per-device-vs-cross-
device call. One verifiable output: the recorded approval.

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 5 | Step 2 gate (six reader gates green, unchanged) |
| 6 | Step 3 gate (inline-style greps clean) |
| 7 | Step 4 gate (theme flips in place, no FOUC, both themes shot) |
| 8 | Step 5 gate (icon grep clean) |
| 9 | Step 6 gate (Lighthouse installability) |
| 10 | Step 13 gate (Lighthouse a11y ≥95 per surface, incl. the six new features) |
| 11 | Step 14 gate (checkpoint approval logged) |
| 23 | Step 8 gate (`gate-keyboard.mjs` green) |
| 24 | Step 11 gate (`gate-favicons.mjs` green, same-origin + domain-dedup) |
| 25 | Step 12 gate (`gate-sidebar.mjs` green) |
| 26 | Step 7 gate (`gate-sheet.mjs` green, panel < 1280px viewport, dialog a11y) |
| 28 | Step 9 gate (`gate-article-layout.mjs` green, deterministic scroll on fixed card height) |
| 27 | Step 10 gate (`gate-density.mjs` green, metric ordering + per-tier deterministic scroll + persistence) |

## Risks

| Risk | Fallback |
| --- | --- |
| A shadcn rebuild drops a `data-testid`/`aria-pressed`, breaking a gate, and the obvious fix (edit the gate) is forbidden | The preserved-contract enumeration in Step 2 makes the attributes fixed API; if a gate still breaks, the fix is in the component (restore the attribute), never the gate — surface it, don't patch the gate |
| The reader's serif reading identity clashes with the shadcn sans system | Reading-view face is an explicit AC 11 open question; the brief (Phase 1) named the face, the checkpoint confirms it; the article view can keep a serif token while chrome stays sans |
| Unifying theme paths reintroduces FOUC on the reader (server override vs InitTheme race) | Keep the reader's existing server-side bake (it already ships no-flash); only the token VALUES change, not the mechanism; Step 4's hard-refresh check catches a regression |
| `oklch` tokens fail AA contrast in a real composition | Step 7 is the gate; adjust the token lightness in `globals.css` (one place, both surfaces inherit) and re-run |
| Reader rebuild is large (~1124 lines) and risks behavior drift | The six gates in Step 2 are a tight regression net; rebuild incrementally (list → article → save → toggles), running the relevant gate after each |
| The six new features (Steps 7-12) balloon this phase and one of them regresses an existing gate | Steps 7-12 are strictly additive and ordered by dependency (sheet before keyboard's `o`); each runs the existing reader gates alongside its own new gate, so a regression surfaces at the step that caused it, not at final verification. If the phase proves too large in practice, the JIT review can still split Steps 7-12 into a Phase 2b — but Nick chose to fold them in, so the default is one phase |
| Density/article row-height change silently breaks the virtualizer's fixed `estimateSize` (rows overlap or leave gaps) — the current `rowEstimate` ternary has no `article` branch and no `measureElement` | Step 9 replaces the ternary with a `ROW_HEIGHTS[layout][density]` table feeding `estimateSize` (list/comfortable = 132 preserved so `gate-triage.mjs` stays green) AND mandates `virtualizer.measure()` on `[layout, density]` change (verified: `estimateSize` is not a memo dep, so the cache only refreshes via explicit `.measure()`); Steps 9 and 10 each gate on a DETERMINISTIC-SCROLL check (`scrollTop = N × height` lands row N at top) that fails if the estimate ever diverges from the rendered height |
| Keyboard selection's ARIA target points at a virtualizer-unmounted row | Step 8 keeps the selected row mounted (scroll-into-window on select); the gate crosses a window boundary specifically to catch an unmounted-target regression |
| Favicon fetch corrupts binary bytes (reusing `readCapped`, which UTF-8-decodes), or a slow icon host delays the poll | Step 11 adds an options bag to `guardedFetch` with `bodyMode: 'binary'` (Buffer, no `.toString('utf8')`) AND `timeoutMs: 3000` (SSRF/redirect guards unchanged; default stays 10s for the three existing callers); the gate validates stored bytes are a real image. No background worker exists, so revalidation is bounded-best-effort WITHIN the cycle: cap K domains/cycle, the 3s per-fetch ceiling, errors swallowed — a favicon never fails or blocks the feed poll (worst-case added latency K × 3s) |

## Verification

Before calling Phase 2 done: the six existing reader gates + `access-matrix` green and
unchanged; the six NEW gates green (`gate-sheet`, `gate-keyboard`, `gate-density`,
`gate-article-layout`, `gate-favicons`, `gate-sidebar`); both inline-style greps clean
(modulo logged allowlist); icon grep clean; `pnpm generate:types` green after the
`Users.density`, `Users.layout` (article), and favicon schema additions; both themes
screenshot cleanly on all four surfaces with no FOUC; Lighthouse installability passes and
a11y ≥ 95 on `/reader`, `/login`, `/feeds`, `/account` (with the six new features present);
`pnpm typecheck` + `pnpm build` green; the app checkpoint approval, the reading-typography
decision, and the AC 23/25/27 checkpoint calls are in the execution log.

## Execution log

### 2026-07-18 — Step 1 (Install shadcn primitives) — PASSED

- `pnpm dlx shadcn@latest add button input label dialog dropdown-menu tabs card sonner
  tooltip skeleton toggle-group switch --yes --overwrite` → created 13 files in
  `src/components/ui/` (button, input, label, dialog, dropdown-menu, tabs, card, sonner,
  tooltip, skeleton, switch, toggle, toggle-group). Added deps: the matching `@radix-ui/*`
  packages + `sonner` + `next-themes`. `globals.css` NOT touched (Phase 1 tokens intact).
- Token binding confirmed: `button.tsx` references `bg-primary`, `text-primary-foreground`,
  `bg-destructive`, `border-input`, `bg-background`, `ring-ring` — semantic token classes that
  resolve via `@theme inline` to the Phase 1 Confluence values (`--primary` = #0e4d6e etc.),
  NOT slate literals. `components.json` `baseColor: slate` is inert because `cssVariables:
  true`.
- Gate: `pnpm typecheck` → clean (tsc --noEmit, no errors). `pnpm build` → `✓ built`, nitro
  output generated (the `COMMONJS_VARIABLE_IN_ESM` line is a pre-existing warning from
  `@jsdevtools/ono`, not an error and unrelated to this change).
- **Follow-up noted for Step 4:** `sonner.tsx` imports `useTheme` from `next-themes` (a Next-
  ism the CLI assumes). This is TanStack Start with a `data-theme` system, so the Toaster's
  theme wiring is adapted to read `data-theme` (and `next-themes` dropped) when the Toaster is
  mounted during theme unification — it typechecks/builds now because the import merely
  resolves; it is not yet rendered.

### 2026-07-18 — Step 2 (Reader rebuild, AC 5) — IN PROGRESS

- **Preserved contract extracted** (grep of the six reader gates + `reader.tsx`). Reader
  testids the gates assert or the rebuild must keep: `unread-list`, `unread-item`, `open-item`,
  `mark-read`, `mark-unread`, `dismiss`, `undo`, `save`, `save-prompt`, `confirm-save`,
  `cancel-save`, `why-input`, `save-error`, `article-view`, `article-content`,
  `article-fallback`, `close-article`, `mode-select`, `layout-toggle`, `layout-grid`,
  `theme-toggle`, `theme-light`/`theme-dark`/`theme-system`, `view-toggle`,
  `view-unread`/`view-history`/`view-settings`, `settings-panel`, `history-list`,
  `history-item`, `folder-group`, `feed-row`, `feed-row-all`, `feed-unread-count`, `sub-row`,
  `refresh-feed`, `refresh-note`, `folder-input`, `passkey-banner`/`passkey-prompt`/
  `passkey-list`, `api-token-row`/`create-token`/`new-token-label`/`new-token-value`/
  `revoke-token`/`token-revoked`/`dismiss-new-token`, `template-body`/`template-filename`/
  `save-template`/`template-saved-note`/`template-fallback-warning`/
  `dismiss-template-fallback-warning`, `unsubscribe`, `add-url`/`add-button`. Plus
  `aria-pressed` on the view/layout/theme toggles and the `lucide lucide-rss` class in the
  feature block (preserved by keeping lucide).
- **Green baseline confirmed** on the UNCHANGED reader (dev server already up :3000, Mongo
  :27019, Mailpit :8025): `node scripts/gate-reader-unread.mjs` → "all assertions passed"
  (18 checks incl. `layout-grid` `aria-pressed` cross-device persistence, folder grouping,
  the >500 unread cap). This is the regression reference the rebuild must keep green.
- **Approach:** in-place migration, NOT a greenfield rewrite — replace inline `style={{}}`
  with token-bound Tailwind classes, swap raw controls for shadcn primitives (Button/Input/
  Tabs/Dialog/ToggleGroup/etc.) where they map cleanly, delete `RIVERBED_STYLE`, keeping the
  JSX structure, every `data-testid`, `aria-pressed`, and behavior verbatim.
- **Reader migrated** (`src/app/reader.tsx` fully rewritten): `RIVERBED_STYLE` + the `<style>`
  tag + the 3 inline-style helper fns gone; every element now uses Confluence token classes
  (`bg-primary`/`text-primary-foreground` chrome, `bg-ember-strong`/`text-ember-foreground`
  interactive fills, `border-border`, `text-muted-foreground`, `font-serif` reading). Every
  testid/`aria-pressed`/`data-item-*` preserved verbatim. Only inline styles kept: the
  virtualizer's dynamic `transform`/`height` per row + the sizer `height` (documented AC 6
  allowlist). `pnpm typecheck` green.
- **BLOCKER (dev-server Tailwind delivery) — parks Step 2 for a Nick infra call.** The reader
  is the FIRST app route to use Tailwind utility classes (all app routes were inline styles
  until now). The dev server does not deliver newly-introduced app-route utilities to the
  running page: after a clean restart (`rm -rf node_modules/.vite`), a fresh transform
  (`GET /src/globals.css?direct`) contains `.bg-primary`/`.overflow-auto`, but the CSS the
  `/reader` page actually loads does NOT (verified in-browser: `getComputedStyle(header)
  .backgroundColor` = transparent, `unread-list` `overflow: visible`, and the rule absent from
  `document.styleSheets`). Consequence: the `unread-list` never becomes a bounded scroll
  container, so `gate-triage`'s `scrollTop` no-ops and the river auto-mark IntersectionObserver
  never fires → `gate-triage` FAILS ("item0 scrolled fully past: marked read"). `gate-reader-
  unread` PASSES (it doesn't depend on scroll geometry).
  - **Root cause:** the project uses `@tailwindcss/postcss` (postcss.config.js) with the
    sublayer imports (`@import 'tailwindcss/theme'` + `.../utilities'`, NOT the umbrella
    `@import 'tailwindcss'`) and a custom `postcss-wrap-layer.js` that wraps globals.css in
    `@layer tailwind`. In this Vite + `@vitejs/plugin-rsc` + tanstackStart + nitro stack, a
    `.tsx` change is not a dependency of the compiled `globals.css`, so utilities used only in
    `.tsx` files aren't reliably delivered to the page in dev.
  - **Verified NOT the problem:** class names reach the DOM; generation works (added
    `@source "./**/*.{ts,tsx}"` to globals.css so `?direct` + the production build both emit
    the rules); the calc arbitrary values were fixed to underscore form. **`pnpm build`
    SUCCEEDS and the built client CSS bundles `.bg-primary` etc.** — so the reader migration
    CODE IS CORRECT and prod/CI-build is unaffected; only the dev server's page delivery is
    stale.
  - **Decision needed from Nick (infra, repo-wide blast radius):** adopt the first-party
    `@tailwindcss/vite` plugin (canonical Tailwind v4 + Vite integration with proper
    module-graph HMR) — but it interacts with the custom `postcss-wrap-layer.js`, the RSC
    pipeline, and every existing surface (marketing, Payload admin), so it needs verification
    against those, not a blind swap; OR run the app-route gates against a production build
    instead of the dev server; OR another wiring Nick prefers. Not making this build-config
    change unsupervised.
- Rebuild continues (login/feeds/account, the six features) once the dev pipeline is settled;
  the reader migration itself is done and prod-build-verified.
- **UPDATE (adopted `@tailwindcss/vite` per Nick; blocker is deeper than plugin choice).**
  Confirmed the CSS setup is from the `payload-tanstack-demo` scaffold (commit `f4300e8`).
  Adopted the first-party `@tailwindcss/vite` (added to `vite.config.ts`; removed
  `@tailwindcss/postcss` from `postcss.config.js`; kept `postcss-wrap-layer.js`). Verified
  safe: `pnpm typecheck` green, `pnpm build` exit 0 with the reader utilities in the built
  CSS, and dev `/` (marketing) + `/admin` (Payload) both render correctly. BUT the dev-server
  delivery bug PERSISTS unchanged — on the reader page `.bg-primary`/`.overflow-auto` are still
  absent from `document.styleSheets` while `?direct` has them. Reproduced identically under
  `@tailwindcss/postcss` and `@tailwindcss/vite`, with and without `@source`, with warmup
  removed, and after clearing every cache. **Root cause: a per-environment content-detection
  gap in `@vitejs/plugin-rsc`'s CSS collection** — the module the SSR page loads is generated
  with an incomplete candidate set (missing app-route `.tsx` classes) while the raw `?direct`
  transform is complete. Recorded as **item 11 in `docs/payload-v4-feedback.md`** (full repro +
  ruled-out list + fix suggestion). Not a Tailwind-config problem I can resolve; needs an
  adapter/RSC fix or the app-route gates pointed at a production build (Nick's call). Keeping
  `@tailwindcss/vite` (canonical, prod-safe, Nick's instruction).
- **RESOLVED — it was OUR bug, not the adapter (Nick's prompt to check the demo).** Ran the
  cloned `payload-tanstack-demo` (identical CSS setup: same sublayer imports, wrap-layer,
  `plugin-rsc`, safelist) and its frontend Tailwind classes DELIVER correctly (`.pt-16` present,
  `padding-top: 64px`). So the scaffold/stack is fine. The real difference: the demo's
  `src/app/_frontend.tsx` layout loads globals.css via `import globalsCss from '@/globals.css?url'`
  + a render-blocking `<link>`. **Riverbed was scaffolded with NO `_frontend` layout and never
  imported globals.css anywhere** — its routes are flat under `__root`, so the compiled
  stylesheet was never linked on any route. App-route Tailwind never rendered; nobody noticed
  because every app route was inline-styled until this migration (the reader is the first
  app-route Tailwind consumer). **Fix:** added `import globalsCss from '@/globals.css?url'` +
  `{ rel: 'stylesheet', href: globalsCss }` to `__root.tsx`'s head — the demo's exact mechanism,
  works dev AND prod (no dev-only hack). **Verified:** reader renders the Confluence palette in
  dev (`header` bg = rgb(14,77,110), list `overflow: auto`); ALL SIX reader gates pass
  (`gate-reader-unread`, `gate-triage`, `gate-save`, `gate-templates` [0 fail, 1 pre-existing
  skip], `gate-tokens`, `access-matrix`); `/admin` renders unaffected; `pnpm typecheck` +
  `pnpm build` green with an emitted `globals-*.css` asset. **feedback #11 removed** (it was
  wrong). Note: the `@tailwindcss/vite` switch + the `@source` line turned out NOT to be the fix
  (the demo works on `@tailwindcss/postcss`); kept per Nick's instruction, trivially revertible
  to the demo-minimal config if he prefers.
- **Step 2 (Reader rebuild, AC 5) — PASSED.** Reader migrated off `RIVERBED_STYLE`/inline styles
  onto Confluence tokens + shadcn primitives, preserved test contract intact, six reader gates
  green, dev + prod rendering correct.
- **Route-group refactor — DONE (2026-07-19, commit `633bbb2`).** Moved the frontend page routes
  under a pathless `_frontend` layout (globals.css linked there, not in `__root`; `/admin` loads
  0 globals refs), reverted to demo-minimal Tailwind config (`@tailwindcss/postcss`, no
  `@tailwindcss/vite`, no `@source` glob). Six reader gates green; `/` + `/admin` render correct;
  typecheck + build pass. Not a plan step; the Step 2 CSS fix relocated to its correct home.
- **Step 3 (Login/feeds/account rebuild, AC 6) — PASSED (2026-07-19).** Rebuilt `login.tsx`,
  `feeds.tsx`, `account.tsx` on shadcn primitives (`Button`, `Card`, `Input`, `Label`) + tokens;
  removed every inline `style=` from all three (native `<select>` in feeds kept but token-styled
  via className, not inline). AC 6 greps clean on the four owned files modulo the documented
  reader-virtualizer allowlist (above). All gate-critical contracts preserved (input
  attributes, exact button text, testids). Verified: `pnpm typecheck` exit 0; gates
  `gate-a-methods`, `gate-d-passkey`, `gate-feeds-add`, `gate-subs`, `gate-opml`, `gate-triage`
  all green (gate-feeds-add's one failure was pre-existing dev-DB pollution — two stale xkcd
  Feed docs from prior runs, backend dedup untouched by this UI change; passed `1 -> 1` after
  cleaning them). Real-browser screenshots of login/feeds/account confirm the design system
  applies. Dev server on :3000, Mongo :27019, Mailpit :8025.
- **Step 4 (Theme unification, AC 7) — PASSED (2026-07-19).** All app surfaces now feed one
  `data-theme` output from the single `globals.css` token set. Fixed the reader's system-pref
  FOUC (a system-dark user saw a first-paint light flash): the reader no longer JS-resolves
  `systemDark` into its own `data-theme`; for `system` (override null) it OMITS the attribute
  and inherits the concrete theme `InitTheme` writes to `<html>` before paint (the
  `[data-frontend]` opacity gate holds the UI hidden until `<html>` is themed), keeping the
  server-side `users.theme` SSR path for explicit light/dark. Added `[data-theme='light']`
  alongside `:root` so a nested light override re-asserts light regardless of the `html` theme.
  `setTheme` now syncs `localStorage[payload-theme]` + `<html>` so the reader's choice
  propagates to the pre-auth surfaces (true unification). No `dark:` utility classes exist
  (pure token-swap), so the `dark` variant needed no change. Verified (real browser, 0
  failures): login system-dark loads at the dark token with `html=dark`; stored light beats
  OS dark; reader system-dark paints dark (no light flash); reader toggle flips in place (no
  navigation); feeds inherits the reader's stored dark. typecheck + `gate-tokens`, `gate-triage`,
  `gate-reader-unread` green. Screenshot set in the session scratchpad.
- **Step 5 (Icon audit, AC 8) — PASSED (2026-07-19), no code change at the time.**
  `lucide-react` (0.563.0) is the only icon package in `package.json`; lucide is the actual
  icon source in use (MarketingBlocks + the shadcn ui primitives sonner/dialog/dropdown-menu);
  no icon-font classes, no `dangerouslySetInnerHTML` SVG, no `<i class>` icons anywhere.
  **AC 8 inline-SVG allowlist (amended at Step 14):** `grep -rnE "<svg" src/app src/components`
  returns exactly one entry — `reader.tsx` `~:884`, the brand penstroke mark (Option 2). This is
  a deliberate, allowlisted exception: a two-tone token-driven logo (`fill-primary` river waves +
  `fill-ember` bed wave) re-tints across light/dark from the token set, which a static `public/`
  asset cannot. Its fills are Tailwind token classes, not inline styles, so it does NOT appear in
  the AC 6 `style=` grep. No other inline SVG exists. (Supersedes the original "zero inline SVGs"
  wording, which held until the Step 14 rail brand lockup landed.)
- **Step 6 (PWA rebrand, AC 9) — PASSED (2026-07-19), no code change.** Manifest already carries
  the new brand (regenerated Phase 1): `name`/`short_name` "Riverbed", `display: standalone`,
  `theme_color` `#0E4D6E`, `background_color` `#FBFCFD`, `start_url` `/reader`, and all four
  icons (192, 512, maskable 192/512) present + served 200. `/reader` head links the manifest +
  `theme-color`/`msapplication-TileColor` `#0E4D6E` + apple-touch-icon + mask-icon. SW
  (`public/sw.js`) registers from the reader with `install`/`activate`/`fetch` handlers
  (behavior untouched), served 200. No Lighthouse CLI on this machine, so installability was
  verified structurally against every criterion (manifest name + 192/512 icons + standalone +
  theme-color + registered SW + secure localhost); `icon-512.png` confirmed to be the new
  penstroke-wave mark on river-blue (two white strokes + one ember). Installed Home Screen icon
  shows the new mark.
- **Step 7 (Article-in-a-sheet, AC 26) — PASSED (2026-07-19).** Replaced the full-bleed
  `article-view` overlay with a Radix side sheet (`@radix-ui/react-dialog`): a partial-width
  panel over a scrim on desktop (640px at 1280), full-width on mobile (390 at 390), the unread
  list still mounted behind it. Radix supplies role=dialog + focus trap + Esc; `aria-modal="true"`
  is set explicitly (this Radix version doesn't) and `onCloseAutoFocus` is overridden to return
  focus to the originating row, its successor (when a save from the sheet removed it), or the
  list container — never the body. The sheet carries `article-view`/`article-content`/
  `close-article` and its own save-with-why / mark-unread / source-link controls (same testids,
  scoped inside `article-sheet[data-item-id]`, driven by the shared handlers). Scroll is
  restored on close via a captured offset + an effect (Radix's modal scroll-lock zeroes the
  inner list on open; the brief while-open reset sits behind the 50% scrim). New `gate-sheet.mjs`
  green on all seven checks (a-g); `gate-save`, `gate-reader-unread`, `gate-triage` unchanged;
  typecheck 0; desktop + mobile screenshots in the scratchpad. The duplicate testids are safe:
  the three existing gates scope by `[data-item-id]` and never open the sheet.
- **Step 8 (Keyboard navigation, AC 23) — PASSED (2026-07-19).** Added a document `keydown`
  handler to the reader: `j`/`k` move a roving selection (`virtualizer.scrollToIndex` keeps the
  selected row — the aria target — mounted; `j` from empty picks the first item), `o`/`Enter`
  open it in the sheet, `m` toggles read/unread (river + triage; dismiss deliberately unbound),
  `s` opens save-with-why. Selection is exposed via `aria-activedescendant` on the list
  (`role="listbox"`, rows `role="option"` + `id="reader-opt-<id>"` + `aria-selected`, highlighted
  with `bg-accent`). Shortcuts are inert while typing in a field and while the sheet is open;
  `Esc` is innermost-first — the sheet's `onEscapeKeyDown` closes an open save prompt before the
  sheet, and a list-row prompt closes via the global handler. New `gate-keyboard.mjs` green on
  all 18 checks (j-from-empty, j/k across a virtualizer window boundary with the off-window row
  mounted, o→sheet, m→unread count drops in each mode via the API, s→why field captures "jkms"
  with no navigation, innermost-first Esc). `gate-save`, `gate-reader-unread`, `gate-triage`,
  `gate-sheet` unchanged; typecheck 0; selection-highlight screenshot in the scratchpad.
- **Step 9 (Row-height model + article layout, AC 28) — PASSED (2026-07-19).** Made the
  virtualizer height-aware: replaced the `rowEstimate` ternary with a module-level
  `ROW_HEIGHTS[layout][density]` table (list = 132, grid = 220, article = 248 fixed;
  density is list-only, so grid/article read the `comfortable` entry) feeding `estimateSize`,
  and added the MANDATORY `virtualizer.measure()` in an effect keyed on `[layout, density]`
  (estimateSize alone doesn't invalidate the cache in virtual-core 3.17.4). Introduced a
  `density` state (default `comfortable`; tiers land in Step 10). Added the `article` layout to
  `layout-toggle` (label "Article", `layout-article` testid): expanded cards with a byline
  (`article-byline`, feed + date) and excerpt (`article-excerpt`) at the fixed 248px height, on
  the grid card chrome. Extended `Users.layout` with `{ label: 'Article', value: 'article' }`;
  `pnpm generate:types` green (`'list' | 'grid' | 'article'`). New `gate-article-layout.mjs`
  green: aria-pressed + byline/excerpt, DETERMINISTIC scroll (`scrollTop = 3 × 248` lands row 3
  at the list top, delta 0px — estimate == render), persistence across reload. The article
  container stays `p-0` (padding would offset the deterministic scroll); spacing comes from the
  row wrapper. `gate-triage`/`gate-reader-unread`/`gate-save`/`gate-tokens`/`gate-sheet`/
  `gate-keyboard` unchanged; typecheck 0; screenshot in scratchpad. NOTE: required a dev
  restart to reload the Payload config with the new enum, else the persistence PATCH is rejected.
- **Step 10 (Density tiers, AC 27) — PASSED (2026-07-19).** Added a list-only density control
  (`density-toggle` with `density-condensed`/`comfortable`/`full`, `aria-pressed`), rendered
  only when `layout === 'list'` so it is absent — hence inert — on grid + article. Wired the
  heights into `ROW_HEIGHTS.list`: condensed 96, comfortable 132 (unchanged, keeps gate-triage
  green), full 184; condensed trims the excerpt, full shows more. New `Users.density` select
  (default `comfortable`) + `setDensityPref` (PATCH) + load-on-fetch; `pnpm generate:types`
  green. New `gate-density.mjs` green on all 16 checks: per-tier exact height + DETERMINISTIC
  scroll (delta 0px on all three), ordering condensed < comfortable < full, control absent on
  grid/article, persistence across reload AND a second signed-in context (cross-device).
  `gate-triage`/`gate-reader-unread`/`gate-save`/`gate-tokens`/`gate-sheet`/`gate-keyboard`/
  `gate-article-layout` unchanged; typecheck 0; screenshot in scratchpad. Dev restarted for the
  new enum (same as Step 9).
- **Step 11 (Feed favicons, AC 24) — PASSED (2026-07-19).** Landed across two commits
  (foundation + resolver/collection/integration/gate). New `Domains` upload collection (one doc
  per eTLD+1: `domain` unique + `sourceUrl` + `fetchedAt` + `etag`/`lastModified` + the favicon
  blob, NO imageSizes) with an afterRead hook rewriting `/api/domains/file/` → `/favicons/`
  (the API file route 404s in this Vite/Nitro setup, same as Media → `/media/`; the static path
  serves). `Feeds.domain` relationship added. `faviconResolver.ts`: eTLD+1 via `tldts`,
  magic-byte image validation (`sniffImageMime`), resolve `/favicon.ico` then scrape
  `<link rel=icon>`, dedup by domain, store; `revalidateDomain` (conditional GET, 304 → touch
  `fetchedAt`, 200-with-new-image → replace the one blob) gated by a 30-day TTL; `revalidateDueDomains`
  (≤5/cycle) — all system-context, all non-throwing. Integrated at subscribe (`feedActions`),
  refresh (`app-feeds.$id.refresh`), and the poll cycle (`pollFeeds`). Sidebar rows render an
  `<img>` favicon (same-origin `/favicons/...`) or a lucide `Rss` fallback; unread endpoint bumped
  to depth 2 to populate `feed.domain.url`. `pnpm generate:types` green; dev restarted for the new
  collection. New `gate-favicons.mjs` green on all checks (a valid-image bytes + render, b
  same-origin, c domain dedup = one blob, d lucide fallback, e refresh past TTL replaces the blob).
  Regression: `gate-feeds-add`/`gate-refresh`/`gate-subs`/`gate-opml`/`gate-reader-unread`/
  `gate-triage`/`gate-save`/`gate-sheet`/`gate-keyboard`/`gate-density`/`gate-article-layout`/
  `gate-tokens` all green; typecheck 0; sidebar screenshot in scratchpad. (Gate-testability note
  below still applies: real public favicons + a `sourceUrl` rewrite for (e), since SSRF blocks
  local origins.)
  **Recorded design choices (per the plan):**
  1. *Binary reader* — extracted `readCappedBuffer` (returns `Buffer`, the ground truth) in
     `feedFetcher.ts`; `readCapped` is now its UTF-8 decode. `guardedFetch` gained a trailing
     options bag `{ bodyMode: 'text'|'binary', timeoutMs? }` via typed OVERLOADS (text → string
     body, binary → Buffer body), `AbortSignal.timeout(opts.timeoutMs ?? 10s)`. The three
     existing callers (`fetchFeed`/`fetchAndDiscover`/`fetchArticleHtml`) pass no options → text
     + 10s, byte-for-byte unchanged. Verified: typecheck 0; `gate-feeds-add`/`gate-refresh`/
     `gate-extraction`/`gate-opml` all green.
  2. *eTLD+1 lib* — `tldts` (7.4.9, ESM-native, sidesteps the CJS/Vite interop risk). Node
     smoke test correct (`news.bbc.co.uk`→`bbc.co.uk`, `feeds.arstechnica.com`→`arstechnica.com`).
     Server-route load to be confirmed when the resolver runs under the gate.
  3. *Storage collection* — DECISION: a dedicated tiny upload collection (e.g. `Domains`,
     upload:true, one doc per eTLD+1 holding the favicon blob + `domain` unique key +
     `sourceUrl` + `fetchedAt` + `etag`/`lastModified`), NOT `Media` (its `imageSizes` would
     over-process a 32px icon). `Feeds` gets a `domain` relationship. To build next.
  **Gate testability note:** the SSRF guard (`isForbiddenIp`) blocks all loopback/private IPs,
  so no local favicon origin is possible; `gate-favicons.mjs` will use real public favicons
  (as the suite already does with arstechnica/xkcd) and, for the (e) refresh-change check,
  rewrite the stored `sourceUrl` to a second real public favicon + clear validators, then run
  refresh — proving the blob is replaced without needing to control a real origin.
- **Step 12 (Collapsible sidebar, AC 25) — PASSED (2026-07-19).** Added a `sidebar-toggle` control
  that collapses the reader sidebar from the `220px` grid column to a 56px icon rail and back,
  persisted PER-DEVICE in `localStorage` (`riverbed-sidebar-collapsed`, NOT a Users pref;
  hydrated on mount so a hard refresh restores it). Collapsed, the rail shows a panel toggle, an
  `Inbox` glyph for All, and each feed's favicon/`Rss` fallback; feed titles, counts, and folder
  labels are hidden with `hidden` (display:none) so `folder-group` + `feed-unread-count` stay in
  the DOM. New `gate-sidebar.mjs` green: expanded (220) → collapse (56, titles hidden, testids
  survive) → reload persists → expand restores. No schema change (client-only). Existing reader
  gates (`gate-reader-unread`/`gate-triage`/`gate-save`/`gate-density`/`gate-article-layout`/
  `gate-sheet`/`gate-keyboard`) unchanged; typecheck 0; collapsed-rail screenshot in scratchpad.
- **Step 13 (Accessibility floor, AC 10) — PASSED (2026-07-19).** No Lighthouse CLI on this
  machine (see Step 6), so used `@axe-core/playwright` — the engine Lighthouse's accessibility
  category is built on — auditing WCAG 2.0/2.1 A + AA on `/reader`, `/feeds`, `/account`, `/login`
  in BOTH themes (8 surface × theme runs). Final result: **0 serious/critical AND 0 other
  violations on every surface in both themes** (equivalent to a ~100 Lighthouse a11y score;
  color-contrast clean, so the token set meets AA in light and dark as designed). Two real issues
  found + fixed: (1) `document-title` (no `<title>`) → added a default `{ title: 'Riverbed' }` to
  `__root` head meta; (2) `nested-interactive` ×3 on `/reader` — the Step 8 `role="listbox"`/
  `role="option"` rows contain action buttons, which a listbox option may not. Switched the list
  to `role="grid"` / rows `role="row"` / inner content `role="gridcell"` (a grid row legitimately
  holds interactive cells; `aria-activedescendant` + `aria-selected` stay valid), and updated
  `gate-keyboard.mjs`'s role assertion to `grid`. New `gate-a11y.mjs` green; all reader gates
  (`gate-keyboard`/`gate-reader-unread`/`gate-triage`/`gate-save`/`gate-sheet`/`gate-density`/
  `gate-article-layout`) unchanged; typecheck 0. Per-surface scores logged above (all zero).
- **Step 14 (App checkpoint, AC 11) — APPROVED (2026-07-19).** Attended checkpoint with Nick.
  First pass (commit `0e709a2`) passed all gates but had DRIFTED from the approved Confluence
  artifacts (`docs/design/brief.md` + the direction/foundation specimens): the reader chrome had
  been painted a solid `bg-primary` river-blue slab with the penstroke logo reduced to a bare
  white text label — the "gates verify behavior not craft" failure. Nick flagged it against the
  artifacts. Realigned the reader to the artifact exactly:
  - **No app-wide top bar.** Brand penstroke lockup (Option 2 mark, ember bed wave) moved to the
    top of the sidebar rail; view/layout/density/theme controls moved into the MAIN column's
    toolbar (extracted as `controlsCluster`). Toolbar kept at the former header's ~53px height so
    the `calc(100vh - 53px)` scroll geometry — and therefore every reader gate — is unchanged.
  - Chrome is the neutral shell (`--background`), rail is the tinted `--muted` surface, controls
    are quiet neutral segmented chips (active = raised `--card` + shadow); river-blue is back to
    logo + active-nav + selected-row only.
  - Four fixes folded in: list-title/headline HTML-entity decode (`decodeEntities`); excerpt
    image/photo-credit tail strip (`cleanExcerpt`); article-sheet paragraph spacing + link/quote
    styling; mobile (`<md`) sidebar as an off-canvas drawer + hamburger in the main toolbar + a
    wrapping control cluster (scoped below the 768px gate width, so desktop gate geometry is
    untouched).
  - Nick's checkpoint calls: density default stays comfortable (112px); brand relocated into the
    rail (exact artifact, not a kept top bar); save-with-why stays the Bookmark/save-prompt flow
    (not added as an in-sheet compose block).
  - **Verified:** all 10 reader gates green (`gate-reader-unread`/`gate-triage`/`gate-sidebar`/
    `gate-a11y`/`gate-sheet`/`gate-keyboard`/`gate-density`/`gate-article-layout`/`gate-save`/
    `gate-favicons`); `gate-a11y` 0 serious/critical AND 0 other in both themes; `pnpm typecheck`
    0. Both-theme + mobile + drawer + sheet screenshots reviewed and approved by Nick.
  - **review-code round (2026-07-19), 2 blocking resolved:** (1) `decodeEntities` could throw
    `RangeError` on an out-of-range numeric entity from an untrusted feed (`String.fromCodePoint`
    with no error boundary → whole-reader render crash). Extracted `decodeEntities` + `cleanExcerpt`
    into `src/lib/textDecode.ts` (pure, no React deps), added a `[0, 0x10FFFF]` range guard, and
    added `src/lib/textDecode.test.ts` (vitest, 11 cases incl. the out-of-range regression + the
    excerpt over-strip advisory tightened to require a colon-labelled credit). (2) the inlined logo
    SVG tripped AC 6 (three `style={{ fill }}`) and AC 8 (un-allowlisted `<svg>`): converted the
    fills to `fill-primary`/`fill-ember` classes and recorded the logo on the AC 8 allowlist above.
    Post-fix: AC 6 grep shows only the 2 virtualizer geometry styles, AC 8 grep only the logo;
    `pnpm vitest run src/lib/textDecode.test.ts` 11/11; typecheck 0; reader gates re-run green.

## Review log

- 2026-07-18 — changes requested (JIT) — 4 blocking / 4 advisory. B1: Step 3's gate was the
  unscoped whole-tree grep, contradicting the plan's own file-ownership resolution (demo/
  marketing files are Phase 3/5) — gate now scoped to the four owned files, whole-tree zero
  deferred to AC 22. B2: density (was Step 9) gated on `article` inertness before article
  layout existed — reordered so article layout is Step 9, density Step 10. B3: the favicon
  fetch reused `readCapped`, which UTF-8-decodes and corrupts binary — Step 11 now adds a
  binary-safe `Buffer` reader and gates on the bytes being a valid image. B4: the virtualizer
  row-height coupling was named but not fixed and not extended to article layout — Steps 9/10
  now specify a `ROW_HEIGHTS[layout][density]` table feeding `estimateSize` and a deterministic-
  scroll gate assertion on both. Advisories folded: innermost-first Esc precedence (Step 8),
  eTLD+1 lib CJS/Vite interop risk + prefer `tldts` ESM (Step 11), mobile-viewport sheet
  assertion + corrected AC 25 "no existing mobile behavior" wording, and the Phase 1 ledger
  line. Also added (per Nick): favicon refresh-on-change via throttled per-domain revalidation
  (TTL + conditional GET, off the poll critical path) with a gate assertion. Re-review pending.
- 2026-07-18 — changes requested (re-review) — 2 blocking / 2 advisory. B1-B3 confirmed
  resolved; B4 only cosmetically (the virtualizer re-measure claim was factually wrong per the
  installed `@tanstack/virtual-core@3.17.4`), and the favicon "off the critical path" claim was
  hand-waved against a repo with no background worker. Fixed: Step 9 now MANDATES
  `virtualizer.measure()` in an effect keyed on `[layout, density]` (verified: `estimateSize`
  is not a memo dep, so the cache only refreshes via explicit `.measure()`) and corrects the
  "article = measured card height" wording to a fixed design height. Step 11's revalidation
  rewritten to a bounded best-effort within the poll cycle (cap K domains/cycle, short 3s
  timeout, errors swallowed, never fails or blocks the feed poll). Advisories folded:
  `guardedFetch` gains a `bodyMode: 'text'|'binary'` param (SSRF/redirect logic stays
  single-sourced) rather than an unspecified refactor. Re-review pending.
- 2026-07-18 — **APPROVED** — 0 blocking / 0 advisory. Focused re-verify confirmed the
  `timeoutMs` threading resolves the last blocker with a backward-compatible, source-verified
  mechanism (the three existing `guardedFetch` callers stay byte-for-byte unchanged at 10s/
  text; the favicon call reaches its 3s ceiling), the 3s figure is consistent across the
  placement paragraph, the binary-fetch paragraph, and the Risks row, and the illustrative
  call matches the real signature. No new issues. Plan approved after three fix rounds
  (10 blocking findings resolved total). `/eng:implement-plan` on Opus is next.
- 2026-07-18 — changes requested (re-review 2) — 1 blocking / 1 advisory. B-virtualizer
  confirmed cleanly resolved against `@tanstack/virtual-core@3.17.4`. B-favicon: the fix had an
  internal contradiction — the K × 3s latency bound assumed a 3s favicon timeout, but the
  `bodyMode` param reused `guardedFetch`'s hardcoded 10s `FETCH_TIMEOUT_MS` with no override, so
  3s was unreachable. Fixed: the `guardedFetch` options bag now carries `timeoutMs` alongside
  `bodyMode` (both default to today's behavior for the three existing callers); the favicon call
  passes `timeoutMs: 3000`, and the illustrative call signature was corrected to the real
  positional shape. Risk row updated to match. Re-review pending.
- 2026-07-19 — **code review (full Phase 2 diff `6309df5..56841f4`)** — CHANGES REQUESTED,
  2 blocking / 5 advisory. Blocking: (1) `decodeEntities` `RangeError` on an out-of-range
  numeric entity → whole-reader render crash (untrusted feed, no error boundary), plus no test
  coverage; (2) inlined logo SVG violated the AC 6 inline-style allowlist + the AC 8 no-inline-SVG
  rule. Advisory (carried, not blocking): `cleanExcerpt` over-strip; DNS-rebinding TOCTOU in the
  pre-existing SSRF guard (`feedFetcher.ts`), now also on the favicon path; hand-rolled `DomainDoc`
  where generated `Domain` exists; mobile nav drawer lacks dialog a11y (below gate viewport).
- 2026-07-19 — **code review re-run (fix commit `e260f96`)** — CLEAN, 0 blocking. Both blockers
  confirmed resolved (range guard `[0,0x10FFFF]` + extraction to `src/lib/textDecode.ts` with an
  11-case vitest incl. the out-of-range regression; fills → `fill-primary`/`fill-ember` classes +
  AC 8 allowlist recorded). No new issues; typecheck 0; `cleanExcerpt` narrowing acceptable.
  Phase 2 review clean → subtask closed.
