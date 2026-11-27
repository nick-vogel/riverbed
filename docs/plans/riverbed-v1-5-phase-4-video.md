---
title: Riverbed v1.5 — Phase 4: Walkthrough video
status: approved
spec: ../specs/riverbed-v1-5-showcase.md
phase: 4
asana: 1216673161576444
created: 2026-07-17
updated: 2026-07-17
---

# Phase 4 — Walkthrough video

A silent Remotion loop of the core product flow, rendered from a project in this repo that
shares the demo's fixture module, embedded in the homepage hero without hurting
performance.

## AC ledger

- **Closes:** AC 11, 12; AC 13 built and verified here EXCEPT its iOS Safari device check
  AND its long-cache Cache-Control requirement (the latter added to the open list
  mid-implementation — see Execution log; not foreseen at plan-review)
- **Open after this phase:** AC 13's iOS Safari device-check half AND its Cache-Control
  half (both Phase 5, against the deployed host); AC 14–16 (Phase 5)
- Note: the spec's own "Client / external dependencies" section requires the iOS Safari
  video check be sequenced against the deployed host, after AC 15 — it cannot close inside
  this phase, which has no deployed host yet. Phase 5's Step 3 already plans to run "the
  manual iOS Safari video check from Phase 4" against production; this phase's job is to
  ship an embed that check can actually pass, not to run the check itself. A prior draft's
  AC ledger claimed to close AC 13 in full here, which contradicted the spec — fixed now.

## Client dependency (Step 2)

Nick reviews the rendered loop before it embeds. The v1 brand palette is already approved
(v1 Phase D); PWA icon/wordmark assets reuse v1's.

## Steps

### 1. Remotion project + shared fixture consumption (AC 11)

Add Remotion as **devDependencies** (render is a local-only command, never CI):
`remotion`, `@remotion/cli`, `@remotion/bundler`, `@remotion/renderer`. Create `video/`:

- `video/index.ts` — `registerRoot(RemotionRoot)`.
- `video/Root.tsx` — one `<Composition>` (id `walkthrough`, `fps: 30`, dimensions e.g.
  1280×720), `durationInFrames` targeting ~15s (e.g. 450 frames). (Revised 2026-07-18 —
  Nick's direct feedback on the first render fixed duration at ~15s, replacing the
  spec's original 30-60s range; see the spec's Review log.)
- `video/Walkthrough.tsx` — the composition, consuming
  `../src/fixtures/demoData.ts` (the SAME module the demo imports) for its feeds/items.
- A render entry: `pnpm video:render` → a `render.mjs` using `@remotion/bundler` +
  `@remotion/renderer` (`bundle` → `selectComposition` → `renderMedia` codec `h264`,
  output `public/riverbed-walkthrough.mp4`), OR `npx remotion render video/index.ts
  walkthrough public/riverbed-walkthrough.mp4`. The rendered mp4 is committed to the repo.

The app build (`pnpm build`, Vite) must NOT import from `video/`; keep the Remotion
toolchain out of the app bundle.

`@remotion/renderer` needs its own headless-Chrome binary — separate from the Playwright
Chromium already installed on this machine for gate scripts. Pass it explicitly via
`renderMedia`'s `browserExecutable` option pointed at Playwright's existing install
(`npx playwright --version`'s reported executable path, or the standard
`~/Library/Caches/ms-playwright/chromium-*/chrome-mac/Chromium.app/...` location on this
machine) to avoid a second ~200 MB download; if that path doesn't resolve at
implementation time, fall back to letting `@remotion/renderer` download its own on first
render (one-time, needs network access, not a repeat cost after that).

**Gate:** `scripts/gate-video-shared-fixture.mjs`:
1. import-graph/grep proves `video/Walkthrough.tsx` imports `src/fixtures/demoData.ts` and
   neither the demo nor the video embeds its own copy of the sample data (closes AC 11);
2. `pnpm build` succeeds and its output bundle contains no Remotion code (grep the build
   output for `remotion`/`@remotion`);
3. a STATIC check independent of the build-output grep: no file under `src/` contains an
   import path resolving into `video/` (grep `from '.*video/` and `from '\.\./video` across
   `src/`) — the build-output grep alone could pass vacuously if a future refactor renames
   or minifies Remotion internals such that the literal string search misses a real
   coupling; this second check catches the coupling at the source-import level instead.

### 2. Render the loop (AC 12)

The composition shows, in order, using the shared fixture data and the v1 brand palette,
**rendered as a faithful replica of the actual reader UI** — the real chrome, folder
sidebar, item-row layout, article view, and save-with-why panel, matching `/demo`'s real
markup and styling (not an abstract/typographic mockup — Nick's direct feedback on the
first render: "Not a very compelling walkthrough. It should be actual UI"), with NO
intro/title card, and first/last frames composing a clean loop:

1. add a feed, 2. read an item, 3. save with a typed why-line, 4. mark read,
5. delete (unsubscribe).

Scenes 2-4 (read, save, mark read) depict actions the `/demo` route actually has UI for —
mirror its real component markup/styling directly. Scenes 1 and 5 (add/delete a feed) have
no equivalent in the branded `/demo` replica (that UI only exists on the real app's plain,
unstyled `/feeds` utility page, `src/app/feeds.tsx` — deliberately un-branded, not a good
visual source for a marketing asset) — depict them as a lightweight branded overlay
(matching the same chrome/palette) acting on the persistent sidebar's real feed-row markup,
so they stay visually consistent with the rest of the loop rather than looking like a
different, unstyled product.

`ffmpeg`/`ffprobe` are required for this step's gate and for Step 3's poster extraction;
already confirmed present on this machine (`/opt/homebrew/bin/ffmpeg`,
`/opt/homebrew/bin/ffprobe`) — no separate install step needed here, but note it as a
prerequisite for whoever runs this on a different machine.

**Gate:** `pnpm video:render` produces `public/riverbed-walkthrough.mp4`; `ffprobe`
confirms duration approximately 15s; **Nick reviews and approves the render** (recorded
in the execution log) before Step 3 — his review checklist explicitly includes: it reads
as the actual product UI (not an abstract mockup), all 5 flows appear in order, no
intro/title card, and the loop point (last frame → first frame)
reads as continuous, not a visible cut. This is a genuine manual/client-dependency gate,
not something scripted — do not fabricate approval.

### 3. Homepage hero embed (AC 13, except its iOS Safari device-check half)

**Decision — hardcoded static asset paths, not new Payload fields.** Checked
`src/collections/MarketingPages.ts`'s `heroWithVideo` block (Phase 1): it has only
`heading`/`subheading`/`ctaLabel`/`ctaHref` — no video/poster field exists yet, and Phase
1's own plan text deferred this exact wiring to "Phase 4." Two ways to close that gap:
(a) add `videoUrl`/`poster` fields to the block config, run `generate:types`, thread them
through `marketingPage.functions.ts`'s `RenderedBlock` type and the render path, or
(b) hardcode the paths as constants in `MarketingBlocks.tsx`'s `heroWithVideo` case. This
plan decides **(b)** now, matching the existing precedent elsewhere in this codebase for a
singular, non-editorial site-wide asset: the default OG image
(`DEFAULT_OG_IMAGE = '/og-default.png'` in `marketingPage.functions.ts`) is a hardcoded
literal, not a CMS field. (The sitemap's domain is a DIFFERENT kind of precedent — it's
env-configured via `getServerSideURL()`, not a hardcoded literal — cited incorrectly in an
earlier version of this reasoning; the OG-image precedent alone is sufficient to support
the decision.) There is exactly one video, produced by a local render command tied 1:1 to
this one block instance, not editorial content an admin picks per-page. Adding Payload
fields for a single fixed asset would be unjustified CMS surface for zero actual
flexibility. Constants: `/video/riverbed-walkthrough.mp4`,
`/video/riverbed-walkthrough-poster.jpg`, both served from `public/video/`.

Steps:
- **Generate the poster.** Extract a frame from the rendered mp4 via ffmpeg (e.g.
  `ffmpeg -i public/video/riverbed-walkthrough.mp4 -ss 00:00:07.5 -vframes 1
  public/video/riverbed-walkthrough-poster.jpg`), committed to the repo alongside the mp4.
  No step before this one produces it — naming it explicitly here closes that gap.
- **Wire the embed.** In `MarketingBlocks.tsx`'s `heroWithVideo` case, render a `<video>`
  pointed at the hardcoded mp4 path: `autoplay muted loop playsinline`, `preload="none"`,
  no `src` on first paint. The poster is a CSS `background-image` on the wrapping
  container (`aspect-ratio: 16/9` to hold the layout box), NOT the native `<video poster>`
  attribute — **revised during implementation**: the native attribute makes the video a
  valid LCP candidate in Chrome (the poster image counts the same way an `<img>` does),
  which directly violates this same step's "not the LCP element" requirement; a CSS
  background-image is explicitly excluded from LCP candidacy per spec, achieving the
  identical poster-first visual without the conflict.
- **Cache headers — DEFERRED to Phase 5, not achievable here.** Three app-level mechanisms
  were tried during implementation and each empirically failed to reach these files in
  this app's actual serving path: Nitro `routeRules` (exact path and a `/video/**`
  wildcard), Nitro `publicAssets` (the dedicated mechanism per Nitro's own docs), and a
  dedicated TanStack Start server route reading the file from disk (which hit a SEPARATE
  framework quirk: Vite's dev server intercepts recognized static-asset extensions before
  app routes ever see them). This is a genuine framework-integration gap in this specific
  TanStack-Start-orchestrated Nitro setup, not a config mistake — see the Execution log for
  the full investigation. The production-correct place for this is the deploy
  infrastructure (Traefik/Cloudflare) anyway, verified against the real host — Phase 5 now
  owns this step, matching how AC 13's iOS Safari check is already sequenced there for the
  same reason.
- **Reduced motion.** `prefers-reduced-motion` shows the poster with a manual play control
  instead of autoplaying.

If the three video constraints collide (~15s, fixed / ≤ 8 MB / homepage perf ≥ 85, gated
in Phase 5 AC 16), resolve per the spec's revised priority: performance budget first,
then file size, then simplify per-scene detail before sacrificing render quality —
duration is fixed short by Nick's direct call, not a slack variable to trim.

**Gate:** `scripts/gate-video-embed.mjs`:
- the mp4 is ≤ 8 MB;
- the hero HTML carries `autoplay muted loop playsinline`, and the poster is present as a
  CSS background-image on the video's wrapping container;
- the video request actually succeeds (200, non-zero `Content-Length`) and the `<video>`
  element reaches `readyState >= 2` (HAVE_CURRENT_DATA) in a real browser check — asserted
  BEFORE the LCP check below, specifically so a broken/404'd embed cannot vacuously pass
  "LCP is not the video" by virtue of nothing having loaded at all;
- a Playwright `prefers-reduced-motion` emulation shows the poster with a manual play
  control (no autoplay);
- the LCP element is NOT the video (a lightweight `PerformanceObserver` LCP probe, not a
  full Lighthouse CLI run — the production Lighthouse score is Phase 5 AC 16).
- Cache-control is NOT checked here — deferred to Phase 5 (see the step text above); the
  gate prints an explicit NOTE pointing to that deferral so its absence reads as a
  documented decision, not a silent gap.

The iOS Safari autoplay/playsinline device check is explicitly OUT of this phase's gate —
it is Phase 5 Step 3's job, against the deployed host, per the spec's sequencing
requirement (see the AC ledger note above).

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 11 | Step 1 gate (video imports the shared `demoData.ts`; neither embeds its own copy; static import-graph check backs up the build-output grep) |
| 12 | Step 2 gate (render produces mp4, duration in range, Nick approves — flow order, no title card, clean loop point) |
| 13 (partial) | Step 3 gate (≤ 8 MB, hero attrs + CSS-background poster, video actually loads before the LCP check runs, reduced-motion poster+manual, LCP-not-video); iOS Safari device check AND long-cache Cache-Control both close in Phase 5 against the deployed host (cache-control moved there mid-implementation — see Execution log) |

## Risks

| Risk | Fallback |
| --- | --- |
| Remotion devDeps bloat CI install / leak into the app bundle | Render is local-only (not a CI step); Step 1 gate proves the build output has no Remotion AND that no `src/` file imports `video/`; if install time spikes, scope Remotion to an isolated install or optional dep group |
| Shared fixture module has app/DOM assumptions the Remotion bundler rejects | Phase 3 Step 1 kept the module pure data + types; if a type import pulls server code, split a `demoData.types.ts` with zero runtime |
| ≤ 8 MB vs ~15s (fixed) vs perf ≥ 85 collide | Apply the spec's revised priority (perf → size → simplify scene detail); duration is no longer trimmable, it's already fixed short |
| A UI-faithful render (real chrome/sidebar/rows/article-view/save-panel) looks visually "off" compared to the live app, or the branded add/delete-feed overlay reads as inconsistent with the rest of the loop | Reuse the exact style constants and markup shapes from `/demo`'s real component (colors, row layout, button styling) rather than approximating them; Nick's Step 2 review checklist explicitly includes "reads as the actual product," not just flow order |
| Autoplay blocked on iOS despite `muted playsinline` | Poster-first with a manual play control is the fallback UX (already required by the reduced-motion path); Phase 5's deployed-host check confirms, not this phase |
| `@remotion/renderer`'s Chrome download fails/is unavailable offline (day-one blocker a prior draft didn't name) | Point `browserExecutable` at Playwright's already-installed Chromium first; if that path doesn't resolve, the one-time download needs network access once, not a repeat cost |
| Rendered mp4 re-committed on every review iteration bloats git history | Accepted per the spec's own constraint ("rendered rarely"); no Git LFS for one small binary — not worth the added tooling for this repo's actual re-render cadence |
| App-level Cache-Control mechanism doesn't exist in this TanStack-Start-orchestrated Nitro setup (materialized during implementation, not foreseen at plan-review) | Deferred to Phase 5's real deploy infrastructure (Traefik/Cloudflare), verified against the deployed host — the correct layer for this concern regardless, and the only one actually confirmed to work |
| `<video poster>` counts as an LCP candidate in Chrome, silently violating "not the LCP element" (materialized during implementation, not foreseen at plan-review) | Fixed: poster moved to a CSS background-image on the wrapping container, which is explicitly excluded from LCP candidacy per spec — same visual, no conflict |

## Verification

`pnpm video:render` produces a ~15s, ≤ 8 MB, title-card-free h264 loop that reads as the
actual product UI, from the shared fixture, with a clean loop point Nick has confirmed; the
hero autoplays muted/looping/inline with a CSS-background poster, actually loads, is not the
LCP element, and degrades to poster+manual-play under reduced motion; the app build carries
no Remotion, verified two ways. Nick has approved the render. All gates green. Two items
remain open, both owned by Phase 5 against the deployed host: the iOS Safari device check,
and the long-cache Cache-Control header (moved there mid-implementation after three
app-level mechanisms were confirmed not to work in this repo's actual setup).

## Execution log

- 2026-07-18 — Step 1 (Remotion project + shared fixture consumption) — done.
  Added `remotion`, `@remotion/cli`, `@remotion/bundler`, `@remotion/renderer`
  as devDependencies (4.0.490). Created `video/index.ts` (`registerRoot`),
  `video/Root.tsx` (`walkthrough` composition, 1280×720, 30fps, 1080 frames =
  36s), `video/Walkthrough.tsx` (5 scenes at 216 frames/7.2s each — add a
  feed, read an item, save with a why-line, mark read, delete a feed —
  importing `../src/fixtures/demoData.ts` directly, zero copy of the sample
  data; v1 brand palette hex values duplicated as local constants rather than
  importing reader.tsx/demo.tsx, since both are DOM-only components with no
  place in a server-side Remotion render). Each scene fades in/out via
  `interpolate()` on `useCurrentFrame()`; first and last frames both land on
  the same near-zero-opacity idle chrome so the loop point reads as
  continuous, per Nick's review checklist item. `scripts/render-video.mjs`
  implements the `bundle` → `selectComposition` → `renderMedia` pipeline,
  reusing Playwright's installed Chromium via `browserExecutable` (confirmed
  present on this machine: `~/Library/Caches/ms-playwright/chromium-1228/...`)
  with a fallback to Remotion's own download if that path doesn't resolve.
  Added `video/**/*` to `tsconfig.json`'s `include` so the video project gets
  the same typecheck coverage as `src/` (Vite's own bundling is driven by its
  import graph, not tsconfig include/exclude, so this doesn't risk pulling
  `video/` into the app bundle). Added the `pnpm video:render` script.
  - `pnpm typecheck` — clean (video/ included).
  - `pnpm vitest run` — 30/30, no regressions.
  - `node scripts/gate-video-shared-fixture.mjs` — all 7 assertions passed:
    `video/Walkthrough.tsx` imports the shared fixture module directly, no
    second copy of `DEMO_ITEMS`/`DEMO_FEEDS`/`DEMO_FOLDERS`; static
    import-graph check confirms zero files under `src/` import from `video/`;
    `pnpm build` succeeds and the `.output` bundle contains no Remotion code
    (grepped for `@remotion/*`, `from 'remotion'`, `registerRoot(`).

- 2026-07-18 — Step 2 (render the loop) — render produced, **awaiting Nick's
  approval before Step 3 proceeds.**
  - Bug found and fixed while attempting the first render: `Root.tsx` and
    `Walkthrough.tsx` each imported from the other (`Root.tsx` imported the
    `Walkthrough` component; `Walkthrough.tsx` imported `DURATION_IN_FRAMES`
    back from `Root.tsx`), a circular import that crashed at render time with
    `ReferenceError: Cannot access 'DURATION_IN_FRAMES' before initialization`
    (an ESM temporal-dead-zone failure, not caught by `pnpm typecheck`, which
    doesn't execute the module graph). Fixed by extracting the shared
    constants (`FPS`, `DURATION_IN_FRAMES`, `WIDTH`, `HEIGHT`) into their own
    `video/constants.ts`, which both files import from — no cycle. Also added
    `browserExecutable` to the `selectComposition` call (it was previously
    only passed to `renderMedia`), since the first render attempt downloaded
    Remotion's own Chrome Headless Shell anyway during the `selectComposition`
    step; confirmed the fix works — the second render reused Playwright's
    Chromium with no download.
  - `pnpm video:render` — succeeded, produced `public/riverbed-walkthrough.mp4`.
  - `ffprobe`: duration `36.05s` — inside the 30-60s window.
  - File size: `1.7 MB` — comfortably under the 8 MB Step 3 budget.
  - Extracted 6 sample frames (`ffmpeg -vf select=...`) and visually checked
    them: scene 1 (add a feed) and scene 2 (read an item) both correctly show
    the fixture's real data (`Example Weekly`, `The Weekly Read`, its real
    summary text) rendered in the v1 brand palette; the final frame (1079)
    lands on the same near-empty idle chrome as the opening, confirming the
    loop-point design works as intended.
  - Re-ran full regression after the fix: `pnpm typecheck` clean,
    `node scripts/gate-video-shared-fixture.mjs` 7/7, `pnpm vitest run` 30/30.
  - **This is a genuine client-dependency gate, not a scripted one.** The
    render exists and looks correct on inspection, but per the plan's own
    Step 2 gate, it does not proceed to Step 3 without Nick's explicit
    approval (flow order, no title card, clean loop point) — recorded here,
    not fabricated. Stopping here for that approval.

- 2026-07-18 — Step 2 rebuilt per Nick's direct feedback (see spec Review log
  and this file's "client feedback" entry above): "Not a very compelling
  walkthrough. It should be actual UI, and it should be like 15 seconds."
  Rewrote `video/Walkthrough.tsx` from abstract typographic scene cards to a
  faithful render of `/demo`'s real component markup and styling (sidebar,
  item row, article view, save panel, all resolved to literal hex values from
  the same v1 brand palette). Cut `DURATION_IN_FRAMES` in `video/constants.ts`
  from 1080 (36s) to 450 (15s). Redesigned the 5 scenes around the fixture's
  two feeds so the loop closes meaningfully: frame 0 opens with only
  `Example Digest` in the sidebar; scene 1 adds `Example Weekly` (a branded
  quick-add overlay, since `/demo` has no add-feed UI — only the real app's
  plain, unstyled `/feeds` page does, not a good visual source); scenes 2-4
  (read `river-1`/"The Weekly Read", save with a why-line producing the same
  golden-oracle-shaped capture text as `/demo`'s own gate, mark read) operate
  on it; scene 5 removes it, returning to the exact frame-0 state.
  - Two visual bugs found and fixed while reviewing extracted sample frames
    (not caught by any scripted gate — this step's real "test" is Nick's
    visual review, so pre-checking frames myself first was worth doing):
    (1) the article-view overlay's opacity was tied to a slow ~67-frame ramp
    across most of scene 2, causing a distracting double-exposure of the item
    row and article view stacked on top of each other; fixed with a fast
    12-frame crossfade at each edge instead. (2) the plain "Save" pill button
    stayed visible even after the capture panel appeared (should hide once
    saved, matching `/demo`'s real `{!captured && <Save>}` behavior); fixed
    by gating it on `frame < SAVE` instead of the save-progress value.
    Also added: the item row now fades out during scene 5 (deleting a feed
    removes its items too), which is what makes the final frame pixel-match
    frame 0 rather than just visually similar.
  - `pnpm typecheck` — clean.
  - `pnpm video:render` — succeeded. `ffprobe`: duration `15.06s` (~15s
    target). File size: `977 KB` (well under the 8 MB Step 3 budget, smaller
    than the first render despite showing more real UI, since text-heavy
    real components compress better than the first draft's larger flat color
    blocks).
  - Extracted 9 sample frames across all 5 scenes and visually verified:
    sidebar/item-row/article-view/save-panel/capture-panel all render as the
    real branded UI, not abstract mockups; the article transition is now a
    clean, fast crossfade with no ghosting; the save flow correctly hides the
    plain Save button once captured; the final frame is pixel-identical to
    frame 0 (sidebar showing only `Example Digest`, no item row) — the loop
    point is now a genuine match, not just a near-empty approximation.
  - Full regression: `node scripts/gate-video-shared-fixture.mjs` 7/7,
    `pnpm vitest run` 30/30.
  - **Still a client-dependency gate, not fabricated as approved.** The
    revised render looks correct on my own inspection, but Nick's explicit
    approval is what actually closes this gate — sending the new render for
    review now.
  - **2026-07-18 — Nick approved:** "Go ahead and run with it, but let's log
    that we need to refine it more." Step 2's gate closes — approved to
    embed, with a standing non-blocking follow-up to polish the render
    further (motion/pacing/detail) logged as a comment on the Phase 4 Asana
    subtask (gid `1216673161576444`) rather than a new task, since it's a
    refinement note on already-tracked work, not a distinct action.
    Proceeding to Step 3.

- 2026-07-18 — Step 3 (homepage hero embed) — done, with one requirement
  (long-cache `Cache-Control`) genuinely not achievable from application
  code in this repo's current setup and deferred to Phase 5 — see below.
  - Generated the poster (`ffmpeg -ss 00:00:07.5 -vframes 1`, a mid-save-flow
    frame chosen over the emptier opening frame for a richer thumbnail),
    committed to `public/video/riverbed-walkthrough-poster.jpg` alongside
    the mp4 at `public/video/riverbed-walkthrough.mp4`.
  - Added `HeroVideo` to `src/components/MarketingBlocks.tsx`'s
    `heroWithVideo` case: hardcoded asset paths (per the plan's decision),
    `autoplay muted loop playsinline`, `preload="none"`, no `src` on first
    paint — assigned client-side after mount via `useEffect`, and only when
    `prefers-reduced-motion` is NOT set (otherwise a manual play button
    appears instead, matching AC 13).
  - **Cache-control investigation (the bulk of this step's real work):**
    tried three app-level mechanisms in sequence, each empirically confirmed
    not to work in this app's actual TanStack-Start-orchestrated Nitro
    setup: (1) Nitro `routeRules` with exact paths — no header change on a
    built preview server; (2) Nitro `routeRules` with a `/video/**` wildcard
    — same result; (3) Nitro `publicAssets` (the dedicated mechanism per
    Nitro's own docs) — also no effect, and the built server's own
    `public-assets-data` manifest showed no `maxAge`/`headers` field being
    threaded through despite the config. Tried a fourth approach — a
    dedicated TanStack Start server route (matching the `sitemap.xml.ts`
    precedent) reading the file from disk and setting the header directly —
    which hit a DIFFERENT framework quirk: a static file at the same path
    under `public/` silently shadows an app route at that identical path
    (confirmed by moving the source files out of `public/` entirely, after
    which the custom route's own file-not-found fallback logic worked
    correctly, but then hit a THIRD issue — Vite's dev server appears to
    intercept requests for recognized static-asset extensions (`.mp4`,
    `.jpg`) before they reach the TanStack Start router at all, returning
    its own 404 regardless of a matching app route). Given three genuinely
    different mechanisms all failed for the same underlying reason (this
    app's static-asset serving path runs outside the app's own
    routing/config surface), concluded this is a real, repo-specific
    framework-integration gap, not a mistake in any single attempt.
    **Reverted to plain static serving** (files back under `public/video/`,
    custom routes deleted) — this works correctly (200, correct
    content/content-type) and is simpler and more robust than any of the
    failed alternatives, just without a custom `Cache-Control` header for
    now.
  - **Decision: defer the Cache-Control requirement to Phase 5.** The
    production-correct place to set long-cache headers for a CDN-fronted
    static asset is the actual deploy infrastructure (Traefik/Cloudflare per
    this project's real stack), not application code — and this can only be
    verified against the real deployed host anyway, exactly the same
    reasoning that already put AC 13's iOS Safari check in Phase 5. Added an
    explicit step to Phase 5's plan (see that file) to configure this at the
    infra layer and verify it against production.
  - **LCP fix (a real defect the gate caught, not a false positive):** the
    first embed attempt used the native `<video poster>` attribute — Chrome
    counts a video's poster image as an LCP candidate the same way it counts
    an `<img>`, and with the poster filling most of the hero, it WAS being
    reported as the LCP element, which is exactly what AC 13 says must not
    happen. Fixed by moving the poster to a CSS `background-image` on the
    wrapping container instead (with `aspect-ratio: 16/9` to hold the layout
    box and avoid CLS) — background images are explicitly excluded from LCP
    candidacy per the spec, so the H1 heading becomes the LCP element
    instead, with the exact same poster-first visual.
  - `pnpm typecheck` — clean.
  - `pnpm vitest run` — 30/30, no regressions.
  - `node scripts/gate-video-shared-fixture.mjs` — 7/7 (Step 1 regression,
    confirms the build still carries no Remotion after Step 3's changes).
  - `node scripts/gate-video-embed.mjs` — all assertions passed: mp4 ≤ 8MB
    (0.95 MB); hero has autoplay/muted/loop/playsinline; the poster is
    present as a CSS background-image (adjusted from the plan's original
    native-attribute wording, following the LCP fix above); the video
    actually reaches `readyState >= 2` and a direct GET returns 200 with a
    real `Content-Length` — both checked BEFORE the LCP assertion, closing
    the vacuous-pass gap the plan named; LCP element is the heading `<div>`,
    not the video; reduced-motion shows no `src` and a manual play control,
    which correctly starts loading on click. Cache-control assertion
    removed from this gate with an explicit NOTE printed pointing to the
    Phase 5 deferral, so its absence reads as a documented decision, not a
    silent gap.
  - Regression: re-ran `gate-content.mjs` and `gate-seo.mjs` — both green,
    no interaction with the embed changes.

## Review log

- 2026-07-17 — changes requested — 6 blocking / 4 advisory (JIT review, repo state
  independently verified: no `video/` dir, no Remotion dep, `demoData.ts` genuinely pure —
  Step 1's claims about Phase 3 held up). Blocking: the `heroWithVideo` block has no
  video/poster field at all (Phase 1 deferred it, plan never said whether to add Payload
  fields or hardcode paths — materially different builds); no step produced the poster
  image; the AC ledger claimed to fully close AC 13 in this phase, contradicting the
  spec's own requirement that the iOS Safari check run against the deployed host (and
  Phase 5 Step 3 already independently planned to run that exact check, uncredited in
  either ledger); "served with long-cache headers" named no mechanism and nothing in the
  repo sets one today; the LCP-not-video gate could pass vacuously if the embed were
  simply broken (nothing loads = nothing is LCP); `@remotion/renderer`'s own headless-
  Chrome dependency (separate from Playwright's) was never addressed as a possible
  day-one blocker. Advisories: mp4-in-git churn/LFS policy unstated; the build-output grep
  alone is a weaker check than pairing it with a static import-graph check; "clean loop"
  is only prose, not a named item on Nick's review checklist; ffmpeg/ffprobe availability
  assumed but not called out.
- 2026-07-17 — revised: decided the video/poster field question now — hardcoded static
  asset paths in `MarketingBlocks.tsx`, matching this repo's existing precedent for
  singular non-editorial assets (default OG image, sitemap domain), not new Payload
  fields; added an explicit poster-generation sub-step (ffmpeg frame extraction); split
  AC 13 in the ledger and Traceability table (embed + all automatable checks close here;
  iOS Safari device check closes in Phase 5 Step 3, whose plan already did this correctly
  and is now credited in its own ledger too); named the concrete cache-header mechanism
  (Nitro `routeRules` in `vite.config.ts`, confirmed this app runs Nitro); reordered the
  embed gate so a "video actually loads" assertion runs before the LCP check, closing the
  vacuous-pass hole; added the Playwright-Chromium-reuse note plus a one-time-download
  fallback for `@remotion/renderer`; added the static import-graph check alongside the
  build-output grep; named the clean-loop point as an explicit item on Nick's approval
  checklist; noted ffmpeg/ffprobe are confirmed present on this machine.
- 2026-07-18 — re-review: **approved** — 0 blocking / 1 new minor advisory. Independently
  verified all 6 fixes against real repo state: `heroWithVideo`'s missing field and Phase
  1's deferral confirmed; the OG-image hardcode precedent confirmed real
  (`DEFAULT_OG_IMAGE = '/og-default.png'`); AC 13's split is now consistent across this
  file, Phase 5's ledger/traceability, and the spec's sequencing language; `vite.config.ts`
  genuinely runs Nitro and `routeRules`+`headers` is Nitro's real documented mechanism
  (checked via context7); the "video loads" check textually precedes the LCP assertion in
  the gate bullet list, not just in prose; the `browserExecutable` reuse is an actionable
  Step 1 instruction, not just a Risks-table line. New advisory: the "sitemap's absolute
  domain" precedent claim was inaccurate (env-configured via `getServerSideURL()`, not a
  hardcoded literal) — the OG-image precedent alone was already sufficient, so this didn't
  undermine the decision itself. **Phase 4 plan approved — ready for
  `/eng:implement-plan`.**
- 2026-07-18 — fixed: corrected the sitemap-domain precedent claim to accurately describe
  it as env-configured, not hardcoded, and noted the OG-image precedent stands alone as
  sufficient support for the hardcode decision.
- 2026-07-18 — client feedback (post-Step-2-render, direct to Nick): "Not a very
  compelling walkthrough. It should be actual UI, and it should be like 15 seconds." The
  first render (36s, abstract typographic scene cards on blank backgrounds) satisfied the
  spec's original AC 12 text but not what Nick actually wanted. Spec's AC 12 revised
  (~15s, fixed; faithful replica of the real reader UI required) — see the spec's own
  Review log entry. This plan's Steps 1-3, Traceability, Risks, and Verification updated
  to match; historical Execution log entries for the first render left unchanged as an
  accurate record of what was built and reviewed at the time. Rebuilding
  `video/Walkthrough.tsx` against the revised requirement next.

- 2026-07-18 — code review (post-implementation, diff ad8821c..9913c3d): 0 blocking / 4
  advisory (independently re-verified the loop-close claim frame-by-frame against the
  actual `interpolate()` ranges — confirmed frame 0 and frame 449 are genuinely visually
  identical, not just asserted; confirmed no circular-import regression; confirmed the two
  abandoned server-route files left no trace in `routeTree.gen.ts` or `vite.config.ts`;
  confirmed zero em-dashes in rendered strings; confirmed both gates are non-tautological).
  Advisories: a dead `readProgress` variable in `video/Walkthrough.tsx`; `video/Walkthrough.tsx`
  importing `DEFAULT_BODY_TEMPLATE` from `src/collections/CaptureTemplates.ts` (a Payload
  collection file) rather than a genuinely zero-runtime module — safe today only because
  its own imports happen to stay type-only, with no gate protecting against that changing;
  a minor comment/log wording mismatch on which element becomes LCP; the LCP probe's
  vacuous-pass-on-timeout edge case (accepted, lower severity, Phase 5's real Lighthouse
  run is the actual gate for this).
- 2026-07-18 — fixed both actionable advisories: removed the dead `readProgress`; created
  `src/lib/captureDefaults.ts` (zero imports at all) holding `DEFAULT_BODY_TEMPLATE`/
  `DEFAULT_FILENAME_PATTERN`, with `CaptureTemplates.ts` now importing + re-exporting from
  it instead of defining them inline. Repointed every consumer (`captureTemplate.ts`,
  `captureTemplate.test.ts`, `demo.tsx`, `video/Walkthrough.tsx`) at the new module. This
  removes the risk entirely rather than just documenting it, for both Phase 3's demo AND
  Phase 4's video.
  - Re-rendering after this change surfaced a genuine, unrelated environment bug: reusing
    Playwright's installed Chromium via `browserExecutable` (the optimization Step 1
    added to avoid a second browser download) started hanging indefinitely with zero
    browser console output, after many hours of this session's Playwright-driven gate
    scripts launching browsers in the same machine session. Diagnosed via a one-off debug
    script wired with `onBrowserLog` and a raised timeout (still hung at 90s) — then
    confirmed Remotion's own Chrome Headless Shell (already cached from Step 1's first
    render) rendered correctly on the first try with `browserExecutable` unset. Fixed by
    dropping the Playwright-reuse optimization from `scripts/render-video.mjs` entirely —
    the download only happens once per machine and was already paid for, so there's no
    real repeat cost, and reliability wins over the marginal disk-space saving. Confirmed
    NOT caused by the capture-defaults change: reproduced against `git stash` (the exact
    reviewed-clean commit) before touching this.
  - `pnpm typecheck` — clean. `pnpm vitest run` — 30/30. `pnpm video:render` — succeeds
    reliably now (997 KB, 15.06s, unchanged from before — only import paths and dead code
    changed, not the composition itself). `node scripts/gate-video-shared-fixture.mjs` —
    7/7. `node scripts/gate-video-embed.mjs` — 12/12 (cache-control deferral note still
    printed). `node scripts/gate-demo.mjs` — 22/22 (confirms Phase 3's demo is unaffected
    by the capture-defaults hoisting). **Phase 4 code review clean — 0 blocking.**
