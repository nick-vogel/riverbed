---
title: Riverbed v1.5 — Phase 5: Analytics, the themed walkthrough, and ship
status: approved
spec: ../specs/riverbed-v1-5-showcase.md
phase: 5
asana: 1216672949618538
created: 2026-07-17
updated: 2026-08-03
---

# Phase 5 — Analytics, the themed walkthrough, and ship

The last phase of v1.5. It does three things: finishes the walkthrough video that phases D
left half-done against a dark-mode site, puts OpenPanel on every surface with a fixed event
set that can actually be trusted, and ships the whole showcase to production with a
Lighthouse gate.

> **Rewritten 2026-08-03 by `/eng:create-plan`.** The previous version of this file was
> authored 2026-07-17 and its just-in-time review returned **8 blocking findings**, past the
> pipeline's escape hatch. Four were defects in the spec rather than the plan and were fixed
> there (spec re-approved the same day, 4 review passes). This rewrite is against the
> amended spec and current `main`. **The `## Clarifications` block below is binding** — it
> holds five decisions Nick took at the gate, and they are not re-litigated here.

**Branch: `feat/v1-5-analytics`, cut from `main`. One PR.**
⚠ **NOT `project/riverbed-v1.5`**, which is orphaned 0 commits ahead of `main` and 405
behind. Phases A to D landed via `project/riverbed-reader-v3`'s PR #1, and `main` has since
taken the UI overhaul, reader v2 and v3, capture-format and the background-poll epic.
Branching from the old project branch silently reverts all of it.

## AC ledger

- **Closes:** AC 12's reopened half, AC 13's reopened half plus its two deferred halves,
  AC 14, AC 15, AC 16.
- **Open after this phase:** none. This is the final phase, and v1.5 is complete when it
  closes.

**AC 12 and AC 13 were reopened on 2026-08-03 and moved here from Phase D.** Phase D is
merged and its review was clean for what it built, so what it satisfied stays closed and is
NOT rebuilt:

| | Closed in Phase D, do not rebuild | Open, owned by this phase |
|---|---|---|
| **AC 12** | the Remotion project, the shared fixture, the real-UI replica, no title card, the clean loop point, the 3-beat composition | light and dark variants with matching posters; a palette sourced from the design tokens; a parity gate; an exact 270-frame assertion |
| **AC 13** | the embed, autoplay/muted/loop/`playsinline`, poster-first lazy loading, the reduced-motion fallback, the ≤ 8 MB budget | theme selection of the video `src` AND of the poster `background-image`; swap-on-toggle rather than first paint only; plus the two halves already deferred here (iOS Safari device check, long-cache `Cache-Control`) |

## Client / external dependencies

Each is attached to the step that needs it, with the slip consequence stated. Nothing is
piled at the end.

- **Two GitHub repository VARIABLES** (Nick/operator, **blocks Step 4**):
  `VITE_OPENPANEL_CLIENT_ID` and `VITE_OPENPANEL_API_URL` on `nick-vogel/riverbed`. Neither
  is a secret (a public client id and a public API URL), so repository *variables* are the
  honest home, not secrets. Values are already in the repo's local `.env`.
  https://github.com/nick-vogel/riverbed/settings/variables/actions
  **Slip consequence: this fails SILENTLY.** Without them the release build inlines an empty
  client id, the site deploys, everything looks correct, and nothing is ever reported. Step 4
  exists specifically so that cannot happen unnoticed.
- **Cross-origin beacon acceptance** (Nick/operator, **blocks Step 6**): the OpenPanel
  Riverbed project must accept the `riverbedfeed.com` origin, since the page is served from
  `riverbedfeed.com` and the beacon posts to `https://analytics.nlvcodes.com/api`. The
  service worker is already cleared (`public/sw.js` is a pure passthrough `fetch` handler);
  the origin is not. Slip consequence: Step 6's dashboard half cannot go green, and the
  failure looks identical to the missing-variable failure above, which is why Step 4 proves
  inlining separately.
- **Nick's review of both renders** (Nick, **blocks Step 2's exit**): AC 12 requires it, and
  there are now two artifacts, not one. Slip consequence: Step 3 can proceed in parallel;
  only the phase close waits.
- **A real iOS device and a logged-in production session** (Nick, **Step 6**): the iOS Safari
  autoplay check and the authenticated-reader page-view check cannot be scripted.
- **Proxy or CDN access** (Nick/operator, **Step 5**): the long-cache header for the video is
  set at Traefik or Cloudflare, because Phase D proved three app-level mechanisms cannot
  reach these files in this app's static-asset path.
- **OpenPanel instance:** MET. Self-hosted at `https://analytics.nlvcodes.com`, Riverbed
  project created 2026-07-18. Do not propose standing one up.

## Steps

Six steps. Steps 1 and 2 are the video; 3 and 4 are analytics; 5 and 6 are ship. The video
half and the analytics half are independent and may be built in either order, but each step
inside a half gates the next.

### 1. One palette source, and a gate that fails when the video drifts from it

**The defect this closes:** `video/Walkthrough.tsx:18-34` declares a `const C = {…}` of
sixteen literal hex values, and its own comment admits they were "resolved to literal hex
from globals.css's **light** tokens". Nothing checks them. That duplication is what produced
a light-only video against a themed site, so a second copy for dark without a check would
reproduce the defect in a new place.

Create `video/palette.ts` exporting a light map and a dark map keyed exactly as `C` is
today (`bg`, `fg`, `card`, `primary`, `primaryFg`, `muted`, `mutedFg`, `accent`, `accentFg`,
`border`, `ember`, `emberStrong`, `emberFg`, `emberText`, plus the two font stacks, which are
theme-independent and stay as they are). Each key maps to one CSS custom property:

| palette key | CSS token |
|---|---|
| `bg` | `--background` |
| `fg` | `--foreground` |
| `card` | `--card` |
| `primary` | `--primary` |
| `primaryFg` | `--primary-foreground` |
| `muted` | `--muted` |
| `mutedFg` | `--muted-foreground` |
| `accent` | `--accent` |
| `accentFg` | `--accent-foreground` |
| `border` | `--border` |
| `ember` | `--ember` |
| `emberStrong` | `--ember-strong` |
| `emberFg` | `--ember-foreground` |
| `emberText` | `--ember-text` |

`Walkthrough.tsx` takes a `theme: 'light' | 'dark'` prop and reads its palette from that
module instead of the inline `const C`.

**This is a larger touch than one line, so budget for it.** `C` is referenced by five
module-level helpers declared outside the `Walkthrough` component (`pill`, `Chrome`,
`Sidebar`, `Row`, `ArticleView`), none of which currently receives a theme or a palette.
Thread the resolved palette to each as a parameter or prop. Any competent restructure
satisfies the gate; what matters is not discovering the fan-out mid-step.

**Seam decision (Clarification 3 left this to the plan): hand-maintained module plus a
parity gate, NOT codegen.** Codegen from `src/globals.css` would need a CSS parser in the
build path for fourteen values that change roughly never, and it hides the values from the
person editing the composition. A hand-maintained module with a gate that reads
`src/globals.css` as the source of truth gives the same guarantee with no build-time
machinery. The gate is what makes it safe; the module alone would not be.

**Gate:** `scripts/gate-video-palette.mjs` parses the `[data-theme='light']` and
`[data-theme='dark']` blocks out of `src/globals.css`, and asserts that for **both themes**,
every one of the fourteen mapped keys in `video/palette.ts` equals the corresponding token,
case-insensitively on the hex. It asserts the key sets match exactly in both directions, so
neither a token added to the map nor one dropped from it passes. **Mutation-check it:**
change a single value in `src/globals.css`, confirm the gate goes red naming that key, and
restore the file **by file copy, never `git checkout --`**. `pnpm typecheck` clean.

### 2. Light and dark renders, and a hero that swaps with the theme

`video/Root.tsx` currently registers one `Composition` with `id="walkthrough"`. Register the
same component twice, `walkthrough-light` and `walkthrough-dark`, each passing its `theme`
through `defaultProps`, so both are selectable by id and neither depends on render-time
input props being threaded correctly.

`scripts/render-video.mjs` renders both compositions and both posters, to
`public/video/riverbed-walkthrough-{light,dark}.mp4` and
`riverbed-walkthrough-{light,dark}-poster.jpg`. **Keep `POSTER_FRAME = 8` and the existing
no-`browserExecutable` decision** (Phase D found that reusing Playwright's Chromium hangs
indefinitely after a session of gate scripts; that comment stays).

`src/components/MarketingBlocks.tsx`'s `HeroVideo` selects by theme:

- Read the active theme the way `MarketingLayout.tsx` already does, from `data-theme` on
  `<html>`, and subscribe to changes with a `MutationObserver` on that attribute. **The
  toggle writes the attribute directly, so an observer on it catches both the toggle and the
  system-preference path with one mechanism.**
- The poster is a CSS `background-image` on the container, not the `src`
  (`MarketingBlocks.tsx:94`), deliberately, to keep the video off the LCP path. **Both must
  swap.** Under `prefers-reduced-motion` the poster is the ONLY thing a visitor ever sees, so
  swapping the mp4 alone leaves a reduced-motion dark-mode visitor with exactly the defect
  this phase exists to fix.
- Only the active variant is ever fetched. The unused `src` is never assigned.

**Decided, so it is not left to discover: swapping the theme mid-playback restarts the loop
from frame 0, and that is accepted.** Assigning a new `src` makes the browser reload the
resource, so an explicit toggle produces a visible restart. The alternative, rendering both
`<video>` elements and toggling visibility, would fetch both variants and break the
only-one-fetched rule AC 13 now states. A theme toggle is a rare, deliberate action on a 9
second silent loop, so a restart is the cheaper cost. **Flag it at the walkthrough** rather
than presenting it as invisible; if it reads badly to Nick, the fallback is to preload the
second variant only after a first toggle, which trades the restart for one extra fetch by
visitors who actually switch.

Because the poster path is now dynamic, it can no longer live in a `bg-[url(…)]` Tailwind
utility. **Move it to an inline `style={{ backgroundImage: … }}`** and record the deviation:
AC 6 of the UI overhaul wanted classes over inline styles, but a per-theme URL is not a
static class, and the video-embed gate asserts the *computed* `background-image`, which an
inline style satisfies identically.

**Gate:** `pnpm video:render` produces four files. `scripts/gate-video-embed.mjs` extended
(it already reads `getComputedStyle(el.parentElement).backgroundImage`) to assert, for
`data-theme='light'` and again for `data-theme='dark'`: the video `src` and the computed
`background-image` both name that theme's file; toggling the theme control changes **both**
without a reload; and across the whole session only the active variant's mp4 is ever
requested (assert by network capture, not by reading the attribute). Plus, with
`prefers-reduced-motion: reduce` emulated in dark mode, the poster is the dark one and no mp4
is requested at all. Each variant's mp4 is ≤ 8 MB, and `ffprobe` reports **270 frames** for
both (assert the frame count, not the container duration — a correct artifact reports
`9.045333`, so an equality check against `9.0` would go red on a good file).

**Then Nick reviews both renders.** This is a real human gate, not a scripted one.

### 3. OpenPanel on every surface, with a gate that counts

Add `@openpanel/web`. Create `src/lib/op.ts`.

**⚠ It must NEVER construct on the server.** This app server-renders per request, and
`MarketingBlocks.tsx` — which holds the `waitlist_submit` site — is exactly the component
that produces AC 4's initial HTML. A module-scope `new OpenPanel(...)` in a file the server
renders would run the constructor during SSR, and the SDK patches the History API for
`trackScreenViews`, so it touches browser globals at construction. OpenPanel's own Remix
guide keeps the instance in a client-only module loaded by dynamic `import()` for this
reason. This repo already has the convention: `src/utilities/canUseDOM.ts`, and
`typeof window === 'undefined'` guards in `reader.tsx`, `MarketingLayout.tsx` and
`sonner.tsx`. Use it.

```ts
import { OpenPanel } from '@openpanel/web'

let instance: OpenPanel | null = null

/**
 * Browser-only accessor. Returns null during SSR, so every call site is inert on
 * the server without each one needing its own guard.
 */
export function op(): OpenPanel | null {
  if (typeof window === 'undefined') return null
  if (instance) return instance

  const clientId = import.meta.env.VITE_OPENPANEL_CLIENT_ID
  instance = new OpenPanel({
    clientId,
    apiUrl: import.meta.env.VITE_OPENPANEL_API_URL,
    // ⚠ AMENDED 2026-08-03, see "Step 3 amendment" below. This was `true`; it is
    // now FALSE, and one reporter in `_frontend.tsx` owns page views instead.
    trackScreenViews: false,
    // Both default to TRUE. Left off on purpose: AC 14 fixes the event set to five
    // named events and page views, and these two would emit more.
    trackOutgoingLinks: false,
    trackAttributes: false,
    // No client id means no build-arg injection reached this bundle. Fail quiet and
    // inert rather than posting to an endpoint that will reject it. Step 4 is what
    // makes sure this branch is never taken in production.
    disabled: !clientId,
  })
  return instance
}
```

Call sites use `op()?.track('event_name', …)`.

#### Step 3 amendment — one reporter owns page views, and it reports the PATH (2026-08-03)

**Why the original rule is reversed.** The plan said `trackScreenViews: true` and NO PageTracker,
citing OpenPanel's docs that a manual tracker alongside it double-counts. That reasoning is sound and
is preserved: the failure mode is TWO SOURCES running at once, not a manual source as such. But
`trackScreenViews`'s listener always calls `screenView()` with `window.location.href`, and
`screenView` dedupes on that full string — so while it owns page views there is no way to report a
path without its search string. `reader.tsx:1825` syncs the selected feed into the URL with
`navigate({ search, replace: true })`, so `/reader?feed=A` and `/reader?feed=B` count as two views
and a session with twenty filter clicks reports twenty-one. Nick decided on 2026-08-03 that the
`/reader` number must mean visits.

**The design.** `trackScreenViews: false`, and ONE reporter in `src/app/_frontend.tsx` calling
`op()?.screenView(pathname)` with the pathname only. Passing an explicit path makes `screenView`
dedupe on THAT string rather than on the href, which is exactly the semantics wanted: a search-only
change is not a new path, so it reports nothing. Still one source, so the double-count the original
rule guarded against remains impossible — and it is now impossible by construction rather than by
convention, because the SDK's own listener is switched off.

**The pathname comes from the router (`useRouterState`), not from `window.location`.** In this app
the two are equivalent today: there is exactly ONE `navigate()` call in `src/` and it changes only
the search, and there is no `<Link>` from `@tanstack/react-router` anywhere, so every page transition
is a document load and a mount-only effect would behave identically. Subscribing to the router costs
one hook and means the reporter keeps working the day someone adds router links, instead of silently
reporting nothing — the same silent-no-page-views failure this phase already hit once.

**⚠ Honest coverage limit.** Because the app has no pathname-changing client-side navigation, the
gate CANNOT drive one, so the router-subscription branch ships unexercised. That is recorded here and
in the gate rather than papered over with an assertion that would pass regardless — the previous
review round failed this file for exactly that sin. What the gate does assert:

1. Every document load reports exactly one view, labelled with the bare pathname.
2. **No reported path ever contains a `?`**, across the entire run, both contexts.
3. **Filter clicks in the reader produce ZERO additional page views**, driven by clicking real feed
   rows, with the URL confirmed to have actually changed so the assertion cannot pass because
   nothing happened.

**Mutation checks:** restore `trackScreenViews: true` and confirm the reader case goes red on the
extra views; change the reporter to pass `window.location.href` instead of the pathname and confirm
the no-`?` assertion goes red.

**This accessor is NOT the "analytics abstraction layer" AC 14 forbids, and the distinction
is what the gate checks.** Forbidden is indirection that hides which event fires where: a
module exporting event-named helpers (`trackDemoSave()`), or a generic
`trackEvent(name, props)` funnel. Permitted is an accessor returning the SDK instance or
null, because the event name still appears literally at its own call site and nothing sits
between the site and `.track`.

Also add both variables to `.env.example`, which is this repo's single documented contract
for what the app and the build read, and which already carries a comment predicting this
phase's build-arg trap by name.

Fire exactly five events, by **direct `op.track` call at each site, with no wrapper module**.
All five call sites already exist and are caller-owned, so **no shared component is
modified**:

| Event | Site |
|---|---|
| `waitlist_submit` | `src/components/MarketingBlocks.tsx`, the success branch after `POST /app-waitlist` |
| `demo_start` | `src/app/_frontend/demo.tsx`, on mount |
| `demo_save` | `src/app/_frontend/demo.tsx:94`, `confirmSave` |
| `save_created` | `src/app/_frontend/reader.tsx`, `doSave` |
| `feed_added` | `src/app/_frontend/AddFeedDialog.tsx:149`, the success branch after `addFeed` |

**Why no component changes (Clarification 4).** `SavePrompt` is shared by `/demo` and the
reader, which is what made cross-contamination possible. But it already takes `onConfirm`
from its caller: the reader passes `() => void doSave(item.id)` and the demo passes
`() => confirmSave(item)`. The caller therefore already owns the completion path, and
`SavePrompt` stays analytics-free with no signature change at all.

**Gate:** `scripts/gate-analytics.mjs`, Playwright with network capture, asserting **counts**
rather than presence, because a presence assertion is the vacuous shape this repo has been
bitten by repeatedly:

1. Each of the five actions fires **exactly one** matching event.
2. A page view fires **exactly once** per navigation, on a static route AND on a
   `/blog/$slug` post. Once, not zero and not two.
3. A save on `/demo` fires one `demo_save` and **zero** `save_created`; a save in the
   authenticated reader fires one `save_created` and **zero** `demo_save`.
4. **No abstraction layer**, checked concretely rather than by a vague grep: every
   occurrence of `.track(` across `src/` is a call on `op()` with a **string literal** first
   argument (no variable, no template literal), and the only file importing `@openpanel/web`
   is `src/lib/op.ts`. Both are parse-level facts, not regex guesses.
5. Page views fire on `/`, `/features`, `/faq`, `/privacy`, `/blog`, a post, `/demo`, and the
   authenticated reader.
6. **No beacon is emitted during SSR.** Fetch `/` and `/demo` server-side with JavaScript
   disabled and assert zero requests to the OpenPanel endpoint, and that neither route 500s.

**Mutation-check four ways:** swap `demo_save` and `save_created` and confirm 3 goes red;
add a manual page-view call alongside `trackScreenViews` and confirm 2 goes red on the
double-count; set `trackOutgoingLinks: true` and confirm the event-set assertion goes red;
introduce a `trackEvent(name)` funnel in a new module and confirm 4 goes red.

**And mutation-check the SSR guard specifically:** remove the `typeof window` check from
`op()`, confirm the SSR assertion (6) goes red or the route 500s, then restore **by file
copy, never `git checkout --`**. A guard nobody has seen fail is not a guard.

⚠ **Run every gate that drives a route this step touches**, not only the ones written here.
An error-contract change to a call site has broken unrelated gates in this repo before.

### 4. Make the client id reach the SHIPPED bundle

**The trap, which this repo predicted by name.** Vite inlines `VITE_*` at `pnpm build`. The
image is built once in `release.yml` by `docker/build-push-action@v6` with **no
`build-args`**, and `Dockerfile:21-23` states as a deliberate posture that nothing there
takes a build arg. Dokploy never builds; it redeploys an image built in CI. So a Dokploy
environment variable reaches `process.env` at runtime and **never** reaches the already-baked
client bundle. `.env.example:5-8` says exactly this, and names v1.5 phase 5.

Per Clarification 1:

- Add `ARG VITE_OPENPANEL_CLIENT_ID` / `ARG VITE_OPENPANEL_API_URL` plus matching `ENV` lines
  to the **`build` stage** of the `Dockerfile`, before `RUN pnpm build`.
- **Amend the Dockerfile's no-build-arg comment** so it says what it actually means: no
  *secret* is baked into a layer. A public client id is not a secret. Without this edit the
  next reader treats the rule as absolute and reverts the change.
- Add `build-args:` to `release.yml`'s build step, fed from `vars.VITE_OPENPANEL_CLIENT_ID`
  and `vars.VITE_OPENPANEL_API_URL`.
- Add the same two to `ci.yml`'s `checks` job env, **and add an actual
  `run: node scripts/gate-analytics-inlined.mjs` step after the existing `pnpm build`.**
  Without that step the variables would sit in the job serving nothing.

**This is the ONLY gate in this phase that runs in CI, and that is deliberate.** No
`gate-*.mjs` script is invoked by any workflow in this repo today (`ci.yml`'s `checks` job
runs typecheck, tests, build, a dev-server boot probe, `access-matrix.mjs` and
`check-indexes.mjs`, and nothing else). This one earns the exception because it is not a
Playwright gate: it is a grep over `.output/` riding a `pnpm build` that `checks` already
performs, so it costs almost nothing, **and because the failure it detects is silent.** A
missing repository variable produces a site that deploys, looks correct and reports
nothing; a human is exactly the wrong detector for that. The other four gates stay local,
matching every prior phase in this repo.

**Gate:** `scripts/gate-analytics-inlined.mjs`. After `pnpm build`, grep the built client
assets under `.output/` for the literal client id and assert it is present. Then, to prove
the gate can fail, run a build with the variable unset and assert the gate goes red **and**
that `op` is constructed `disabled`. This is the whole point of the step: a green analytics
gate on a dev server proves nothing about an image built in CI, and the failure mode is
silent.

### 5. Deploy, and long-cache the video at the proxy

Cut the release. **⚠ Merging does NOT deploy this repo.** `release.yml` fires on
`release: published` or a manual `workflow_dispatch` with a tag, never on a push to `main`.
The release gate also fails closed on a tag whose commit has no CI run, so the version bump
goes through a PR to earn one, and `gh release create --target` needs a **full** SHA.

**Long-cache headers for the four video files and their posters (AC 13's deferred half).**
Phase D tried three app-level mechanisms (Nitro `routeRules` exact and wildcard, Nitro
`publicAssets`, a dedicated TanStack Start server route) and confirmed each fails to reach
these files in this app's static-asset path. Configure it at the infrastructure layer
instead: a Traefik middleware or Cloudflare Cache Rule matching `/video/*` on
`riverbedfeed.com`, setting `Cache-Control: public, max-age=31536000, immutable`. That is
the production-correct layer for this regardless of the app-level gap.

**Gate:** CI green on the branch; the Release published and the deploy proven to have
flipped **by content, not by a green checkmark** — build the released tag locally and confirm
a content-hashed asset that exists only in this build is being served (a byte-identical asset
proves nothing). `curl -I` on the deployed `/video/riverbed-walkthrough-light.mp4` shows
`Cache-Control` with `max-age` set.

### 6. Production verification and Lighthouse

On the deployed host, with the OpenPanel origin dependency satisfied:

- Perform each of the five actions and confirm they appear in the OpenPanel dashboard,
  including the authenticated-reader page view, which needs Nick's logged-in session. **This
  half proves the beacons reach the real instance from the real origin. It proves no count,
  and must not be recorded as if it does** — Step 3 owns the counts.
- Run the production pass over the exhaustive route set: `/`, `/features`, `/faq`,
  `/privacy`, `/blog`, one `/blog/$slug` post, `/demo`, and `/login` (reachability only).
  Authenticated routes (`/reader`, `/feeds`, `/account`, `/admin`) are checked only for the
  redirect behaviour AC 3 defines. **One pass/fail row per route, recorded.** "The AC 3-14
  happy paths" is not a gate and must not appear as one.
- Manual iOS Safari check on Nick's device: autoplay, muted, `playsinline`, in both themes.
- The OG-unfurl check from Phase B against the live host.
- Lighthouse CLI, mobile emulation, on the production homepage.

**Gate:** every route row recorded with its real result; the dashboard shows all five events
plus page views on both surfaces; Lighthouse meets performance ≥ 85, accessibility ≥ 90,
SEO ≥ 90, with the scores pasted into the Execution log. If performance falls short, apply
the spec's collision priority: performance first, then file size, then per-scene detail.
**Duration is not the slack variable** — it has been re-negotiated twice already.

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 12 (reopened half) | Step 1 gate (palette parity for both themes, mutation-checked) + Step 2 gate (four artifacts, 270 frames each) + Nick's review of both renders |
| 13 (reopened half) | Step 2 gate (video `src` AND computed poster `background-image` both swap with the theme, swap-on-toggle without reload, only the active variant fetched, reduced-motion dark case) |
| 13 (deferred halves) | Step 5 gate (`Cache-Control` at the proxy on the deployed file) + Step 6 (manual iOS Safari check) |
| 14 | Step 3 gate (exact counts, both cross-contamination directions, page views on static and dynamic routes, no wrapper, three mutation checks) + Step 4 gate (the id reaches the shipped bundle) + Step 6 (events visible in the production dashboard) |
| 15 | Step 5 gate (green CI, Release published, deploy proven by content, not a checkmark) + Step 6 (per-route pass/fail rows over the exhaustive set) |
| 16 | Step 6 gate (production Lighthouse ≥ 85 / ≥ 90 / ≥ 90, scores recorded) |

## Risks

| Risk | Fallback |
| --- | --- |
| The GitHub repository variables are never created, and the failure is silent | Step 4's gate is the detector, and it runs in CI. It fails the build rather than shipping an inert `op`. `disabled: !clientId` also makes the degraded state inert rather than noisy. |
| The theme observer misses a transition, so the hero keeps a stale variant | Observe `data-theme` on `<html>`, which is the single attribute both the toggle and the system path write (`MarketingLayout.tsx:31-48`). Step 2's gate asserts the swap happens without a reload, which a first-paint-only implementation fails. |
| A second video variant pushes the homepage under the Lighthouse floor | Only one variant is ever fetched, so the per-visitor payload is unchanged from today. Step 2's gate asserts this by network capture. If Lighthouse still falls short, the spec's collision priority applies. |
| `trackScreenViews` double-counts | It is the documented cause when a manual tracker is added alongside it, so no `PageTracker` exists here. Step 3's gate asserts a count of exactly one and is mutation-checked by adding a manual call. |
| Ad-blockers suppress beacons and make Step 6 look broken | Run the production check in a clean profile. This affects the manual half only; Step 3's scripted counts run in Playwright, unblocked. |
| The palette module drifts from `globals.css` in a later redesign | That is precisely what Step 1's gate exists to catch, and it is mutation-checked. It reads `globals.css` as the source of truth, so a redesign that changes a token fails the gate until the module follows. |
| `op` constructs during SSR and 500s every marketing route | `op()` is a browser-only accessor returning null on the server, per this repo's existing `canUseDOM`/`typeof window` convention. Step 3's gate asserts no beacon during a JS-disabled fetch and that the route does not 500, and the guard is mutation-checked by removing it. |
| A gate script's default env is not a known environment | Run every gate with `BASE_URL`, `MONGODB_URL` and `MAILPIT_URL` set. One script of the suite defaults to port 3200, and trusting defaults has turned a config disagreement into a phantom regression here before. |

## Verification

Fresh clone, fresh Mongo: `pnpm install --ignore-workspace` and `pnpm dev` boot;
`pnpm generate:types`, `pnpm typecheck` and `pnpm test` clean; `gate-video-palette`,
`gate-video-embed`, `gate-analytics` and `gate-video-shared-fixture` green **locally**, each
mutation-checked as its step specifies, with the real output pasted into the Execution log;
`gate-analytics-inlined` green **in CI**, which is the one gate this phase wires into
`ci.yml` and the only one that runs there; `pnpm video:render` produces four artifacts,
270 frames each, ≤ 8 MB each; the
deployed `riverbedfeed.com` serves the homepage, `/features`, `/faq`, `/privacy`, `/blog`, a
post, `/demo`, the themed hero video, and the waitlist; the five events and both-surface page
views appear in the OpenPanel dashboard from production; production Lighthouse meets
perf ≥ 85 / a11y ≥ 90 / SEO ≥ 90.

**Then v1.5 is complete**, and the last phase's clean review closes the parent Asana task.

## Clarifications

### Session 2026-08-03

Decisions taken at the review-plan gate. These are binding on the `/eng:create-plan` rewrite.

1. **The OpenPanel client ID reaches the browser as a Docker BUILD ARG.** Nick's call. Add
   `VITE_OPENPANEL_CLIENT_ID` and `VITE_OPENPANEL_API_URL` as `build-args` on the
   `docker/build-push-action@v6` step in `release.yml`, with matching `ARG`/`ENV` lines in the
   `Dockerfile` build stage, so Vite inlines them during `pnpm build` inside the image build.

   **Why this does not violate the Dockerfile's no-build-arg rule.** That rule (`Dockerfile:21-23`)
   exists to keep **secrets** out of image layers. An OpenPanel client ID is a public identifier: it
   is inlined into the client bundle and readable in any browser's network tab, so a build arg leaks
   nothing that serving the site does not already leak. **Amend the Dockerfile comment to say this
   explicitly**, so the next reader does not treat the rule as absolute and undo the change.

   **Why not runtime injection.** Serving the config and reading it at boot puts an ordering problem
   in front of analytics: the first page view can fire before the config arrives, or not fire at all.
   That is a new seam needing its own gate, against one edit to `release.yml`.

   **The accepted cost:** the value is baked per image, so changing the client ID needs a rebuild. A
   client ID does not rotate, so this is cheap.

   **The gate this needs:** proving the value reached the SHIPPED bundle, not just the local build.
   Grep the built client assets in `.output/` for the client ID after `pnpm build`, and confirm on
   the deployed host that the beacon actually fires. Setting the var and seeing green locally is the
   exact false pass this finding is about.

2. **The 9-second walkthrough render STANDS. Amend AC 12 to match what ships.** Nick's call. AC 12
   fixed duration at ~15s on 2026-07-18 after he rejected a 36s render. The live artifact is
   `9.045s / 995 KB`, tightened by the UI overhaul's phase 5 re-skin to a three-beat flow (open
   article, save-with-why, mark read) using real `/demo` UI, recorded in `video/constants.ts:7-10`.
   That was a deliberate re-negotiation, not drift. **The re-plan verifies against 9s**, and the
   spec's AC 12 text plus the Constraints collision-priority paragraph both get corrected so the
   record stops disagreeing with the artifact.

3. **The walkthrough video gets a DARK variant, folded into this phase.** Nick's call, raised by him
   on 2026-08-03, not by the review. **This is a live defect, not a future one:** the marketing pages
   already support dark mode fully (`src/globals.css` carries a complete `[data-theme='dark']` token
   set; `src/components/MarketingLayout.tsx` ships a system/light/dark toggle that writes
   `data-theme` on `<html>`), but `video/Walkthrough.tsx:19-32` hardcodes the LIGHT palette as
   duplicated hex and `src/components/MarketingBlocks.tsx` hardcodes exactly one mp4 and one poster.
   A visitor in dark mode gets a bright light-mode video in a dark hero, today.

   Scope added to this phase:
   - the video's palette comes from a shared token source instead of duplicated hex,
   - `pnpm video:render` produces a light AND a dark mp4 plus matching posters,
   - the hero block selects by `data-theme` and **swaps when the toggle changes**, not only on first
     paint.

   **The seam is the re-plan's call, but a parity gate is mandatory either way.** Remotion renders
   server-side and cannot read CSS custom properties, so the tokens have to reach `video/` as data.
   Whatever the mechanism (a hand-maintained TS palette module, or generating it from
   `src/globals.css`), **duplicated hex with no gate is what produced this defect**, so the phase
   must ship a check that fails when the video palette and the CSS tokens disagree. Verify that gate
   by mutation: change one token and confirm it goes red.

   **AC 12 and AC 13 both grow**, so the spec needs the amendment alongside the AC 12 duration
   correction in decision 2. Watch AC 13's ≤ 8 MB budget and AC 16's Lighthouse floor against a
   second video file: only one is fetched per visitor, so the budget is per-file, but say so
   explicitly rather than leaving it to be argued later.

4. **The CALLER fires the analytics event, never the shared component.** Nick's call. `SavePrompt`
   (and any other component `/demo` and `/reader` now share) stays analytics-free and reports
   completion through a callback such as `onSaved`. `src/app/_frontend/demo.tsx` fires
   `op.track('demo_save', …)`; the reader fires `op.track('save_created', …)`. Each is a direct call
   at its own site, so Step 1's "no analytics abstraction layer" rule holds literally rather than
   being satisfied by a dual-purpose call site.

   **Why not the alternative:** letting `SavePrompt` fire the event and choose the name from a prop
   is one touch point, but it makes the shared component the analytics decision-maker, which is
   exactly the abstraction the rule exists to prevent, and it puts the two event names one wrong prop
   apart.

   **The gate must test for CROSS-CONTAMINATION, not just presence.** Asserting "an event named
   `demo_save` fired" is the vacuous shape this repo has been bitten by repeatedly. Assert both
   directions: a save on `/demo` fires `demo_save` and **zero** `save_created`; a save in the
   authenticated reader fires `save_created` and **zero** `demo_save`. Mutation-check it by swapping
   the two names and confirming the gate goes red.

5. **`/blog`, `/blog/$slug` and `/features` are IN SCOPE, fully.** Nick's call. Page-view tracking
   covers every public route, and the production happy-path pass loads them like any other marketing
   surface. They are live, indexed in `https://riverbedfeed.com/sitemap.xml`, and taking real
   traffic, so leaving them unmeasured and unverified would make AC 15's "the full production
   surface functions" claim false on the day it is signed off.

   **The spec's own out-of-scope line (`docs/specs/riverbed-v1-5-showcase.md:93`, "Blog/changelog/
   posts → later") is now WRONG and must be corrected**, not quietly ignored. The blog shipped
   anyway, via the UI overhaul, so the spec is describing a decision that reality reversed.

   Note for the re-plan: `/blog/$slug` is a dynamic route with seven live posts. The gate should
   assert page views fire on a post route, not only on the `/blog` index, since a per-post path is
   where a screen-view implementation is most likely to fire zero times or twice.

## Decisions still open, NOT taken here

- **Supporting-pages final set:** privacy and FAQ are live; there is no `/terms`. Deferring terms of
  service to productization is the de facto state, unconfirmed.
- **Waitlist consent wording:** the form stores emails and sends nothing. What the label promises
  decides whether a confirmation email is needed before the first real send.
- **Video refresh cadence:** re-render whenever a surface the loop shows changes materially, or
  batch? Newly relevant, since decision 3 makes every render produce two files.

- **DECIDED 2026-08-03 (Nick): leave the shared client id as is.** The OpenPanel project is
  configured with the production URLs, so it does not track dev traffic. No second project.
  ⚠ **Two consequences to carry into Step 6, neither assumed here.** First, that same origin
  configuration is operator action 2 (the `riverbedfeed.com` beacon acceptance Step 6 depends on),
  so Step 6 must confirm the allowed origins directly rather than treat it as already handled.
  Second, if the project rejects non-production origins then dev beacons have been rejected all
  along — which changes nothing for `gate-analytics`, because it intercepts and fulfils every beacon
  locally and never depended on delivery.
- ~~**Dev and gate traffic reaches the PRODUCTION OpenPanel project**~~ (raised 2026-08-03, Step 3;
  resolved above the same day).
  The local `.env` carries the same client id as the repository variable, so every browser gate that
  loads `/`, `/demo`, `/reader` or a marketing page now posts real beacons from this machine.
  `gate-analytics` intercepts and fulfils its own, so it contributes nothing, but no other gate does.
  The standard fix is a second OpenPanel project ("Riverbed dev") whose client id lives in the local
  `.env` while production keeps getting its id from the repository variable. Nick's call, because it
  needs a project created in OpenPanel. Not blocking: it dirties the dashboard, it does not break a
  build.
- **DECIDED 2026-08-03 (Nick): a filter click is NOT a page view. Count visits only.** The `/reader`
  number must mean visits, so the reported path drops the search string.
  ⚠ **This is not a one-line change, and the reason matters.** `screenView()` dedupes on the FULL
  URL and the SDK's own `trackScreenViews` listener always calls it with `window.location.href`, so
  there is no way to strip the search while that listener owns page views. Reporting a stripped path
  manually ALONGSIDE it is strictly worse: the SDK would then see `/reader` and `/reader?feed=A` as
  two different paths and fire both. Doing this properly means turning `trackScreenViews` OFF and
  calling `screenView(pathname)` from one place on route change — which reverses the plan's
  "`trackScreenViews: true`, and NO PageTracker" rule. That rule exists to prevent DOUBLE COUNTING
  from two sources running at once; a single manual source does not double count, and it is the only
  arrangement that can express "visits, not filter clicks". The plan must be amended to say so
  before the code changes, and the gate needs new assertions plus mutation checks — the
  `expectExactlyOnePageView` totals stay, and a new case must prove that N filter clicks produce
  ZERO additional views while a genuine navigation still produces exactly one.
- ~~**Does a reader filter click count as a page view?**~~ (raised 2026-08-03, Step 3 review;
  resolved above the same day.)
  `reader.tsx:1823` syncs the selected feed/folder into the URL with `navigate({ replace: true })`.
  That calls `history.replaceState`, which the SDK patches, and `screenView()` dedupes on the full
  URL *including the search string* — so `/reader?feed=A` then `/reader?feed=B` are two page views.
  A session with 20 filter clicks reports 21 `/reader` views, and `/reader` will dominate the
  dashboard measuring filter clicks rather than visits. Three options: leave it (filter changes are
  genuine navigation), stop syncing the filter into the URL (loses shareable/restorable state), or
  drop the search string before the view is reported. Not blocking, and deliberately not decided in
  the gate: asserting the current behaviour would freeze the answer.
- **The rrweb session-replay chunk ships unused** (raised 2026-08-03, Step 3). `@openpanel/web`
  dynamically imports its replay recorder, so the bundler emits it: ~182 KB client, ~331 KB server.
  It is gated on `sessionReplay.enabled`, which this app never sets, so it never loads at runtime and
  costs nothing on the wire. Aliasing it out is possible but adds build config for no user-visible
  gain. Left as is unless someone wants the build output smaller.

Neither of the first two blocks the phase 5 re-plan. The third should be settled while the video work
is open. The two added above are both non-blocking for Step 4.

## Execution log

- 2026-08-03 — **Step 1 (one palette source + parity gate) DONE.** Built in a worktree at
  `~/Desktop/JavaScript/riverbed-v1-5` on `feat/v1-5-analytics`, branched from
  `ci/dedupe-main-push-suite` rather than `main` so the approved spec and plan are in-tree.
  - `video/palette.ts`: light and dark maps plus `TOKEN_FOR_KEY`, the mapping the gate reads, so
    the mapping and the values cannot drift apart. Fonts stay outside the gated palette (they are
    theme-independent).
  - `video/Walkthrough.tsx`: `const C` replaced by a `PaletteContext` and a `usePalette()` hook.
    The palette travels by context rather than as a prop, so all 46 existing `C.` references are
    unchanged and theming cannot be applied to some helpers and not others. `pill()` takes the
    palette as a parameter, being a plain function rather than a component. The hook sits BEFORE
    `ArticleView`'s early return, so hook order is stable.
  - `scripts/gate-video-palette.mjs`: **33/33**, exit 0.
  - **The gate failed on its own first run, and the cause is kept in a comment.** A plain
    `indexOf("[data-theme='dark']")` matched line 23's
    `@custom-variant dark (&:is([data-theme='dark'] *));`, not the declaration block, so the brace
    walk started from the wrong opening brace and returned nothing. Fixed by anchoring the
    selector to the start of a line followed by `{`. The same trap applies to
    `html[data-theme='dark'] [data-frontend]` further down the file.
  - **Mutation-checked four ways, all killed.** (1) changed `--ember-text` in the dark block →
    FAIL naming the key and both values; (2) added an unmapped palette key → FAIL; (3) deleted a
    mapping → FAIL; (4) removed a key from the dark palette only → FAIL on two assertions.
    Restored by FILE COPY each time, then `git diff --stat src/globals.css` confirmed pristine.

- 2026-08-03 — **Step 2 (light and dark renders + hero theme swap) DONE.**
  - `video/Root.tsx`: two compositions, `walkthrough-light` and `walkthrough-dark`, with the theme
    in `defaultProps`. Deliberately NOT one composition driven by a render-time input prop: an
    input prop must reach BOTH `selectComposition` and `renderMedia`, and reaching only one is a
    silent wrong-palette render. Phase 4 lost a render to that same class of mistake.
  - `scripts/render-video.mjs`: loops both themes, four artifacts. Kept `POSTER_FRAME = 8` and the
    no-`browserExecutable` decision.
  - `pnpm video:render` → `riverbed-walkthrough-{light,dark}.mp4` + matching posters.
    **light 1.02 MB / 270 frames, dark 0.95 MB / 270 frames.** Both well under the 8 MB per-file
    budget. Superseded single-variant assets deleted.
  - **Verified by eye, not only by numbers:** extracted the dark poster and the dark save-beat
    frame (185) and viewed them. Dark chrome, dark article sheet, ember on the kicker, "Read at
    source" and "Saved to your vault", dark capture card. A dark render that was secretly light
    would pass every frame-count and size assertion, so this check is the one that matters.
  - `src/components/MarketingBlocks.tsx`: `VIDEO_SRC`/`POSTER_SRC` become per-theme maps; a new
    `useDocumentTheme()` reads `data-theme` on `<html>` and follows it with a `MutationObserver`
    filtered to that attribute. That one attribute is what BOTH the explicit toggle and the
    resolved system preference write, so one mechanism catches every transition, and `InitTheme`'s
    blocking script sets it before hydration so there is no unset-attribute flash. `HeroVideo`
    now tracks WHETHER to load (`playing`) rather than WHICH file, so a theme change swaps the
    source without re-deciding the reduced-motion question.
  - **Recorded deviation from AC 6 (classes over inline styles):** the poster moves from a
    `bg-[url(...)]` utility to an inline `backgroundImage`, because a per-theme URL is not a
    static class. It costs nothing in verification: the gate asserts the COMPUTED
    `background-image`, which an inline style satisfies identically.
  - `scripts/gate-video-embed.mjs` extended from 16 to **30 assertions, exit 0**: per-file size
    and exact 270-frame count for both variants; per-theme src AND poster; only the active variant
    ever fetched (measured by network capture, not inferred from the attribute); swap-on-toggle
    without a reload; and reduced-motion-in-dark, where no mp4 is fetched at all and the DARK
    poster is shown.
  - **A mutant SURVIVED, and the reason was not the assertion.** Removing the `MutationObserver`
    (leaving first-paint-only selection) initially passed with exit 0. The cause was the Vite
    watcher not serving the edit, the documented gotcha in this repo. After restarting the dev
    server the same mutant was killed: exit 1, 25 ok instead of 30. **Recorded because a survival
    is not evidence until the mechanism is proven**, and the first plausible answer here (a weak
    assertion) was wrong.
  - **That mutation run also exposed a real gate defect.** The kill arrived as a thrown Playwright
    `TimeoutError`, which ended the run before case 5 ever executed. A partial run reads like a
    pass at a glance. The wait is now guarded, and the re-run reports two clean failures naming
    the exact defect with case 5 still exercised.
  - Regression: `pnpm typecheck` clean; `pnpm test` **483/483 across 33 files**;
    `gate-video-palette` 33/33; `gate-video-shared-fixture` 7/7 (re-run because `video/` changed,
    and it confirms no Remotion code reaches the app bundle).
  - **Nick reviewed both renders on 2026-08-03 and approved them**, driving the live homepage at
    `http://localhost:3100` rather than viewing the files in isolation, so the theme swap and the
    accepted mid-playback restart were both seen in place. **Step 2 is fully closed, human gate
    included.** AC 12's reopened half and AC 13's theme-swap half are proven; AC 13's iOS Safari
    and `Cache-Control` halves remain with Steps 5 and 6.

- 2026-08-03 — **Step 3 (OpenPanel, five events, count gate) DONE.** `@openpanel/web@1.4.1`,
  `src/lib/op.ts`, five call sites, `scripts/gate-analytics.mjs` at **57/57, exit 0**.
  `pnpm typecheck` clean; `pnpm test` **484/484 across 34 files** (up from 483/33, the new file
  being `src/lib/op.test.ts`).

  - **PLAN CORRECTION — a lazy accessor alone reports NO page views, and the plan did not say
    where to wake it.** The plan specified `op()` as a lazy browser-only accessor and
    `trackScreenViews: true`, and left every caller as one of the five events. Reading the shipped
    SDK shows why that cannot work: `trackScreenViews()` patches the History API and queues the
    first `screen_view` **inside the constructor**, so a page that never calls `op()` reports
    nothing. Under the plan as written, `/features`, `/faq`, `/privacy` and `/blog` — which fire
    no event — would have been permanently silent, and AC 14's page-view half would have shipped
    broken while every named-event assertion passed. Fixed with ONE `useEffect(() => { op() }, [])`
    in `src/app/_frontend.tsx`. That is not a PageTracker and never calls `screenView()`; the SDK
    still owns every view. It sits on the `_frontend` layout rather than `__root` for the same
    reason `globals.css` does: `/admin` is a Payload surface and must not be instrumented.
  - **`disabled` does not mean what the plan's comment implied.** In this SDK `disabled: true`
    queues events until `ready()` is called, rather than switching tracking off. This app never
    calls `ready()`, so the net effect matches the intent — nothing is ever posted — but the code
    comment now says "held forever", not "kill switch", so the next reader is not misled.
  - **The gate intercepts and fulfils every beacon (200) instead of letting it out.** Two reasons:
    the dev server reads a real client id from `.env`, so an un-intercepted run would post gate
    traffic into the production OpenPanel project; and the SDK retries a failed post three times,
    so aborting would inflate counts and make "exactly one" unprovable. `serviceWorkers: 'block'`
    on every context, per the Phase 4 failure where interception never fired at all.
  - **The SSR guard is proven by `src/lib/op.test.ts`, not by the browser gate, and the browser
    half is documented as weak on purpose.** A JavaScript-disabled page load cannot tell a guarded
    accessor from an unguarded one, because with JS off no client code runs either way — the
    vacuous shape this repo has hit four times. vitest runs `environment: 'node'`, so `window` is
    genuinely undefined there and the test is a real SSR simulation. The gate runs that test as
    its case 6, so the gate still covers the guard end to end.

  **Mutation results — five run, four killed, one survivor with its mechanism proven.** Every
  runtime mutant was judged only AFTER a dev-server restart, with the SERVED module fetched and
  grepped to prove the edit was actually being served. Restored by FILE COPY throughout; all four
  touched files diffed clean against their pristine snapshots afterwards.

  | Mutation | Result | Detector |
  |---|---|---|
  | Swap `demo_save` / `save_created` | **KILLED** — 4 assertions, both directions | case 3; case 4 stayed green by design, which is exactly why case 3 exists |
  | `trackEvent(name)` funnel module | **KILLED** — 3 assertions, naming the file and line | case 4 (non-literal arg + the call-site file set) |
  | `trackOutgoingLinks: true` | **KILLED** — 1 assertion | the op.ts config parse. The runtime event-set sweep did NOT catch it, because the gate never clicks an outgoing link — recorded rather than glossed |
  | Remove the `typeof window` guard | **KILLED** | `op.test.ts` went red immediately |
  | Manual page-view call alongside `trackScreenViews` | **SURVIVED (a), KILLED (b)** | see below |

  **The survivor, and why it is not a gate weakness.** The plan asked for "a manual page-view call
  alongside `trackScreenViews`" and predicted a double count. Adding `op()?.screenView()` produces
  **no double count at all** in `@openpanel/web@1.4.1`: `screenView()` dedupes on `lastPath`
  (the full URL), so the manual call sets it and the constructor's own `setTimeout(…, 0)` call is
  then skipped. Proven twice — the restarted server served the edit (verified by fetching the
  transformed module), and the SDK source gates every view behind `this.lastPath !== n`. The
  documented double-count risk is therefore already handled by the SDK, and the mutant describes a
  defect that does not exist. The shape that DOES double count is a direct
  `op()?.track('screen_view', …)`, which bypasses `lastPath` entirely — that one was **killed on
  all nine page-view surfaces**, plus 2 parse assertions.

  **⚠ That second variant first exposed a hole in the gate itself, and it is the finding most
  worth keeping.** Page views were counted by matching `properties.__path` against the route. The
  duplicate beacon carries `__path: ""`, which matches no route, so it was silently skipped: nine
  green "exactly one page view" assertions against a build emitting two beacons per page. Every
  page-view check now asserts the path-matched count AND the TOTAL `screen_view` count in the same
  window, whatever its path. The path check answers "did this route report a view"; the total
  answers "and nothing else did".

  **Three gate defects found by re-running the gates this step TOUCHED, not the gate it wrote.**

  1. **`gate-analytics` could only run twice an hour.** `src/lib/waitlistLimit.ts` allows five
     submits per IP per hour in its OWN collection, `waitlistLimits` — not `rateLimit`, which is
     what every other browser gate here clears. This gate spends two of the five per run. The
     third run inside an hour got rejected, the form showed an error instead of the already-joined
     state, and an unguarded wait THREW, killing the run and hiding it. Now cleared at bootstrap,
     and the wait is guarded with a message naming the allowance.
  2. **`gate-demo` failed on a path collision.** Its "zero mutating requests to the app backend"
     check filtered by path only, and deliberately not by origin — the comment argued an origin
     filter "would either exclude nothing or vacuously pass". OpenPanel's beacon posts to
     `https://analytics.nlvcodes.com/api/track`, whose PATHNAME is `/api/track`, so three beacons
     read as three writes to the app. Scoped to the app's own origin, which costs nothing (every
     mutation it hunts is same-origin) and restores its stated meaning. **Mutation-checked:** with
     the demo made to `POST /app-save`, the scoped assertion still fails. 25/25.
  3. **`gate-video-shared-fixture` cried wolf.** Its Remotion detector treated a bare
     `registerRoot(` as proof of a leak. PostCSS has a `registerRoot` too, and `@openpanel/web`
     pulls in rrweb, which bundles PostCSS into a lazily-imported session-replay chunk. Tightened
     so the call-site heuristic must co-occur with a Remotion-only API name; the two package-level
     patterns are unchanged. **Mutation-checked with a genuine leak** (a `src/` module importing
     `registerRoot` from `remotion`, reachable from the app): still caught, hits named. 7/7.
     *Noted, not acted on:* that replay chunk is ~182 KB client / ~331 KB server of dead weight in
     the build output. It is behind a dynamic `import()` gated on `sessionReplay.enabled`, which
     this app never sets, so it never loads at runtime.

  **`gate-save` was found ALREADY BROKEN on the branch point, and is fixed here.** It crashed on
  its UI-driven save: the reader reveals per-row actions on hover, so the row's summary paragraph
  covers the save button and an unguarded click times out. A Playwright throw ends the run, so it
  reported "26 ok" and exited 1 with no FAIL line — half the gate was not running. **Confirmed
  pre-existing by control:** the same gate fails identically against the unmodified branch point in
  the second checkout (`~/Desktop/JavaScript/riverbed`, `ci/dedupe-main-push-suite`,
  port 3000). Hovering the row first fixes it, and un-blinded 28 assertions that had not been
  running: **26 → 54/54**.

  - Regression set, all against `http://localhost:3100`: `gate-analytics` **57/57**,
    `gate-save` **54/54**, `gate-demo` **25/25**, `gate-video-embed` **30/30**,
    `gate-feeds-add` **20/20**, `gate-pages-render` **17/17**, `gate-waitlist` **16/16**,
    `gate-video-palette` **33/33**, `gate-video-shared-fixture` **7/7**. Every one exit 0.

  - **Two decisions left for Nick, neither blocking step 4** (both recorded under "Decisions still
    open"): whether dev and gate traffic should stop reaching the production OpenPanel project, and
    whether the rrweb replay chunk should be aliased out of the build.

- 2026-08-03 — **Step 3 review round 1: 2 BLOCKING, both fixed; gate 57/57 → 63/63.** Both findings
  were assertions that could not fail — in the gate written to prevent exactly that. Recorded in
  full because the pattern keeps recurring here.

  **Blocking 1 — the "configured analytics origin" check passed for the wrong reason.** It asserted
  only "one origin, and not the app's own". `@openpanel/sdk`'s Api constructor is
  `baseUrl: e.apiUrl || 'https://api.openpanel.dev'`, so dropping or misspelling
  `VITE_OPENPANEL_API_URL` does not error — it silently retargets every beacon at OpenPanel CLOUD,
  which is one origin and is not the app's, so the check passed while the counts stayed green
  against a build whose analytics landed nowhere. That is the silent-failure class Step 4 exists to
  prevent, reproduced inside the gate meant to catch it. Now compares the beacon origin to the
  configured `VITE_OPENPANEL_API_URL`, read from the process env or `.env`. **Mutation-checked:**
  the dev server restarted with `VITE_OPENPANEL_API_URL=https://wrong.example.test/api` — verified
  by probe that the beacons actually moved — and the gate goes red naming both origins.

  **Blocking 2 — "client-side navigation" was a full document load.** `BlogIndex.tsx` renders posts
  as plain `<a href>`, and there is no `<Link>` from `@tanstack/react-router` anywhere in `src/`, so
  the post click was a document load. Its assertion — "the navigation does not replay the page it
  left" — was therefore structurally incapable of failing: a document load builds a fresh JS context
  where `lastPath` starts empty. Worse, it made the gate *claim* History-API coverage while having
  none: all nine page-view assertions were `page.goto`, so the `pushState`/`replaceState` patch, the
  `locationchange` listener and the 50ms debounce were never exercised. Replaced with a real drive of
  `history.pushState`, `history.replaceState`, and a same-URL push that must emit nothing (the
  `lastPath` dedupe). Not synthetic: `reader.tsx` syncs its feed filter into the URL with
  `navigate({ replace: true })`. The link click is kept, relabelled as the document load it is.

  **Advisories actioned in the same pass:**
  - **`disabled` had no detector at all** — the option carrying the most weight, since it is the
    whole reason a bundle built without the client id fails quiet. `op.test.ts` now asserts the
    constructed option object in both directions (client id present → `disabled: false`; absent →
    `disabled: true` and `clientId: ''`), plus the three tracking flags and the instance cache.
    **Mutation-checked:** `disabled: false` turns it red. 4 tests, 484 → 487 total.
  - **Three AST evasion shapes closed**, each verified by an independent reviewer against the real
    check: a dynamic `import('@openpanel/web')` (an `ImportKeyword` CallExpression, not an
    ImportDeclaration — and the shape OpenPanel's own Remix guide teaches, which the plan cites),
    computed access `op()?.['track'](name)` (an ElementAccessExpression), and a bound method
    `op()?.track.bind(op())`. **Mutation-checked:** a module carrying all three now fails five
    assertions and names the file and line for each.
  - **The `gate-video-shared-fixture` mutation had tested the wrong branch.** The earlier mutant
    imported `registerRoot` from `remotion`, which carries `from "remotion"` and is caught by the
    package-level pattern that did NOT change. Re-run against the branch that did: a module whose
    bundled output carries `registerRoot(` and `delayRender(` with no import specifier — the
    minified-leak shape the co-occurrence heuristic exists for. Caught, hits named.

  **Advisories accepted and NOT actioned**, each with its reason:
  - **Every sidebar filter click in the reader emits a page view.** `navigate({ replace: true })`
    calls `replaceState`, and `screenView()` dedupes on the FULL URL including search, so
    `/reader?feed=A` and `/reader?feed=B` are two views. A session with 20 filter clicks reports 21
    `/reader` views. Whether a search-param sync counts as a navigation under AC 14 is a judgement
    call, and gating the current behaviour would freeze a decision that is Nick's. **Raised under
    "Decisions still open".**
  - **No gate runs in CI**, so the no-abstraction-layer rule is a local check. Step 4 is the step
    that adds the one CI gate, by design; not re-litigated here.
  - **`demo_start` ships `__path: ""`** because child effects run before parent effects, so the
    track call beats the constructor's `setTimeout(…, 0)` that populates `lastPath`. Cosmetic — the
    event only ever fires on one route, and the total-count assertion is what guards the shape that
    mattered.

- 2026-08-03 — **Step 3 review round 2: APPROVED, 0 blocking.** Both round-1 findings confirmed
  genuinely resolved rather than relabelled, each re-proven by the reviewer independently: the origin
  assertion goes red on a mis-targeted build and only that assertion, and the same-URL dedupe check
  goes red when the third push is changed to a different path (so it is not vacuous). The reviewer
  also confirmed what the fix rests on: Vite's `loadEnv` applies `.env` first and then `process.env`,
  so the gate's precedence matches the app's; TanStack's history looks up `history.pushState` at CALL
  time, so a real `navigate()` goes through the SDK's wrapper — the same chain the gate now drives;
  `vi.resetModules()` is load-bearing (removing it reddens two tests); and `vi.stubEnv` does reach
  `import.meta.env` inside `op.ts`. Gate 63/63, 487/487 tests, typecheck clean.

  **Two advisories actioned**, both on the assertion that had been blocking:
  - `new URL(CONFIGURED_API_URL)` threw on a path-only value such as `/api/op` — a real shape for a
    same-origin proxy that dodges ad blockers. A throw there ends the run with a stack trace instead
    of a FAIL line, leaking the browser, the fixture server and the Mongo client. Now guarded, with
    its own assertion that the configured URL is absolute. 63 → 64 assertions.
  - The helper's comment overclaimed, saying it read what the running build uses. It reads `.env` at
    gate time, which is a PROXY: Vite inlines `VITE_*` at server start, this repo's watcher is known
    not to serve edits reliably, and `.env.local` outranks `.env`. **I tried to close the gap for
    real by reading `import.meta.env` from the page and it cannot be done** — `import.meta` is legal
    only inside a module, so `page.evaluate` is a syntax error there, and an injected module script
    is not processed by Vite so its `import.meta.env` is undefined. The dead branch was removed
    rather than shipped behind a misleading "the page could not answer" message, and the comment now
    states the limitation and the symptom to look for.

  **Advisories accepted, not actioned:** the retained link-click block partly duplicates the public
  sweep (~3s, keeps working for free if the blog ever moves to router links); the history drive uses
  root-relative paths, which only breaks under a `BASE_URL` with a path prefix that already breaks
  the rest of the gate; `trackRefs` would false-positive if any unrelated object in `src/` ever
  exposes a `.track` member (loud, names file:line, zero hits today across all 201 files); and
  `const { track } = op() ?? {}` still escapes all four AST checks, which is acceptable because that
  shape is non-functional — the SDK's `track()` reads `this.lastPath`, so a detached reference
  throws.

- 2026-08-03 — **Step 3 amendment DONE: page views report the path, and a filter click is not a
  view.** `trackScreenViews: false`; `_frontend.tsx` reports `op()?.screenView(pathname)` with the
  pathname from `useRouterState`. `gate-analytics` **65/65** (was 64), `pnpm test` 487/487,
  typecheck clean, and `gate-demo` 25/25, `gate-pages-render` 17/17, `gate-waitlist` 16/16 re-run
  because the `_frontend` layout wraps every route they drive.
  - Three new assertions, all in the gate: filter clicks add **zero** page views (with the URL
    confirmed to have actually changed first, so it cannot pass because nothing happened); **no**
    reported path anywhere in the run contains a `?`; and every reported path is a bare pathname
    rather than a full href.
  - `pathOf` now accepts a bare path. Its absolute-URL branch is kept deliberately: if anyone
    restores the SDK's own tracker, its beacons carry an href, and without that branch every
    page-view assertion would fail as a mystery instead of as the regression it is.
  - **Three mutation checks, all killed, each by a different assertion — the layering is real and
    was not obvious.**
    1. `trackScreenViews` back to `true` → **22 failures**. Every surface double counts (the SDK's
       listener plus the reporter), the six filter clicks produce six views, and a
       `/reader?feed=…` path is reported. This is the defect Nick's decision was about, made visible.
    2. Reporter passes `window.location.href` → caught by the bare-pathname assertion **only**. The
       no-`?` assertion did NOT fire, because the effect's `pathname` dependency independently stops
       the filter re-fire. Worth knowing: two separate mechanisms protect this, and one mutation
       tests one of them.
    3. The naive implementation (`useRouterState` keyed on `href` AND reporting `href`) → all three
       new assertions red, including the search-string one. This is what proves the no-`?`
       assertion is not vacuous, which mutation 2 alone would have left unproven.
  - **Recorded coverage gap, not papered over:** the router-subscription branch ships unexercised,
    because the app has no pathname-changing client-side navigation to drive — one `navigate()` call
    in all of `src/`, changing only the search, and no `<Link>` anywhere. The gate says so in place
    of an assertion that would pass regardless. Two earlier attempts to dress this same gap up as
    coverage were caught in review; this is the honest version.

- 2026-08-03 — **Step 4 (the client id reaches the SHIPPED bundle) DONE.**
  `scripts/gate-analytics-inlined.mjs` **8/8, exit 0**; typecheck clean; `pnpm test` 487/487;
  `gate-analytics` 65/65 and `gate-video-shared-fixture` 7/7 re-run. `actionlint` clean on both
  workflows.
  - `Dockerfile`'s `build` stage takes `ARG` + `ENV` for both `VITE_OPENPANEL_*` values before
    `RUN pnpm build`. **`ARG` alone is not enough and that is the trap:** an ARG is a build-time
    substitution variable, while Vite reads `VITE_*` from the process ENVIRONMENT, so each needs a
    matching `ENV` line or the build silently inlines nothing. Both default to `""`, so a local
    `docker build` with no args still succeeds and simply ships analytics inert.
  - The Dockerfile's "nothing here takes a build arg" comment is corrected rather than deleted. It
    always meant "no SECRET in a layer"; read as absolute it would have had the next person revert
    this. Neither value is secret — both are visible in the shipped bundle by design, which is also
    why they are repository *variables*.
  - `release.yml` passes both as `build-args` from `vars.*`; `ci.yml`'s `checks` job carries the same
    two in `env` and runs the new gate straight after `pnpm build`. The chain that makes this bite:
    a missing variable reddens `checks`, and `release.yml`'s existing gate refuses to build a tag
    whose commit has no passing `checks` run.
  - **Proven end to end against a REAL `docker build`, not just `pnpm build`.** With both args, the
    id lands in `.output/public/assets/op-*.js` inside the image. With no args, the image builds
    successfully, the id is absent, and the op chunk constructs `disabled` — the exact silent-failure
    image this step exists to prevent, reproduced deliberately so the claim is not theoretical.
  - **Three mutation checks.** (1) Build with the variables unset → the two inlined assertions go
    red, exit 1, while `pnpm build` itself still exits 0 — which is the whole point. (2)
    `disabled: !clientId` hardcoded to `true` with the id present → the constructed-disabled
    assertion goes red naming the exact chunk, exit 1. (3) Restored → 8/8, exit 0.
  - **One assertion was reporting `ok:` while inert and is now honest.** The constructed-disabled
    check only inspects files containing the client id, so when the id is missing entirely it cannot
    speak — yet it printed a green line. It now prints `skip:` with the reason. A green line that
    proves nothing is the exact shape two review rounds already caught in this phase.
  - Searching `.output/public` and not `.output`: the app server-renders, so `op.ts` is compiled into
    the server bundle too and the id would appear there regardless. Searching everything would pass a
    build that inlined server-side only, which is precisely the build that reports nothing from a
    visitor's browser.

## Review log

- 2026-08-03 — JIT review-plan on the rewrite: **changes requested — 2 blocking / 5 advisory**,
  all resolved the same pass. Under the ~4-blocking escape hatch, so patched rather than
  re-planned, and **zero bucket-B items**, so no decision gate was needed.
  **Blocking 1: no SSR guard.** The `op.ts` snippet constructed `new OpenPanel(...)` at module
  scope, in an app that server-renders per request, in a file chain that includes
  `MarketingBlocks.tsx` (the `waitlist_submit` site and the component producing AC 4's initial
  HTML). The SDK patches the History API for `trackScreenViews`, so it touches browser globals
  at construction, and OpenPanel's own Remix guide uses a client-only dynamic import for exactly
  this reason. Fixed with a browser-only accessor following this repo's existing
  `canUseDOM`/`typeof window` convention, plus a new gate assertion that no beacon fires during a
  JS-disabled fetch and neither route 500s, plus a mutation check that removes the guard.
  **Blocking 2: a "green in CI" claim nothing backed.** The Verification section said five gates
  run in CI. No `gate-*.mjs` is invoked by any workflow in this repo, and Step 4 added env vars to
  `ci.yml` "so the gate can run there" without ever adding a `run:` step. That is precisely how a
  green result gets written into an Execution log without anyone having seen it. Resolved by
  scoping it honestly: `gate-analytics-inlined` genuinely does go into CI, because it is a grep
  riding a `pnpm build` the `checks` job already performs and because the failure it detects is
  silent, so a human is the wrong detector. The other four stay local, matching every prior phase.
  Advisories folded: the "no wrapper" assertion became two parse-level facts instead of a vague
  grep; `.env.example` added to Step 3; Step 1's palette fan-out across five module-level helpers
  named so it is not discovered mid-step; and the theme-swap-restarts-playback question decided
  explicitly with its fallback, rather than left undecided.
  **Verified correct by the reviewer and worth not re-checking:** all fourteen palette values
  against `[data-theme='light']`, the completeness of `[data-theme='dark']`, the single
  composition in `Root.tsx`, the poster being a real `background-image` that
  `gate-video-embed.mjs:44` already reads, all five analytics call sites including `SavePrompt`'s
  caller-supplied `onConfirm` in both files, the absent `build-args` and `ARG`, the AC ledger split
  against the spec and all four sibling phases, and two pitfalls that turn out NOT to apply here:
  Docker layer caching (this build runs with no cache, deliberately) and SDK request batching
  (`@openpanel/web` issues one POST per `track`, so network-capture counting is sound).
- 2026-08-03 — pass 2 (cap reached): **approved — 0 blocking / 0 new advisory.** Both fixes
  verified at their anchors. The accessor genuinely prevents SSR construction, because
  `new OpenPanel(...)` runs only inside the function body behind the `typeof window` guard, so
  importing `{ op }` into a server-rendered file no longer executes it and every call site sits in
  an event handler or mount effect. The "not an abstraction layer" line holds against both AC 14's
  wording and Clarification 4, which defines the forbidden shape as the shared component choosing
  the event name. `ci.yml`'s job-level `env:` reaches the pre-existing `pnpm build` and the new
  grep step without a second build, and Step 4, the Verification section and the workflow all
  agree. **Phase 5 plan approved — ready for `/eng:implement-plan`.**

> **Line numbers in the 2026-08-03 JIT entry below refer to the PRE-REWRITE file** and will not
> resolve against the current text. The entry is kept verbatim as the record of what was found and
> why this plan was rewritten rather than patched; it is history, not a map of the file above.

- 2026-08-03 — JIT review-plan: **changes requested — 8 blocking / 3 advisory.** Eight exceeds the
  pipeline's ~4-blocking escape hatch, so this plan is **not JIT-patchable**. It needs a real
  `/eng:create-plan` pass against current `main`. The plan was authored 2026-07-17; since then phases
  1 to 4 merged AND reader v2, reader v3, the UI overhaul, capture-format and the background-poll
  epic all landed on top of them. The findings below are the input to that re-plan. Each was
  independently re-verified against the tree before being recorded here.

  **Blocking, and needing Nick's decision (bucket B):**

  1. **`VITE_OPENPANEL_*` cannot reach the client bundle through the current pipeline, and the repo
     predicted this exact trap by name.** Vite inlines `VITE_*` at `pnpm build`. The image is built
     once in `release.yml` by `docker/build-push-action@v6` (line 150) with **no `build-args` key**,
     and `Dockerfile:21-23` states as a deliberate posture: "Nothing here takes a build arg: no
     secret is baked into a layer." Dokploy never builds; it redeploys a built image. So setting the
     vars in Dokploy reaches `process.env` at runtime and never reaches the already-baked client
     bundle. `.env.example:5-8` says it outright: "any variable named `VITE_*` IS inlined into the
     client bundle when `pnpm build` runs, so when analytics lands (v1.5 phase 5) its client id has
     to reach the image build, not just the running container." **This plan's Risks table (line 125)
     names the risk and then gives a fallback that is impossible.** The decision is which seam to
     use, because an OpenPanel client ID is a public identifier rather than a secret, so the
     Dockerfile's no-build-arg rule was written for a case this is not.
  2. **AC 12's "~15 seconds" no longer describes the shipping artifact.** `ffprobe` on
     `public/video/riverbed-walkthrough.mp4` reports **9.045s / 995 KB**. Phase 4 built and reviewed
     a 15.06s / 977 KB render. The live file was replaced by
     `riverbed-ui-overhaul-phase-5-showcase-reskin.md` Step 4, reviewed under a different spec's
     review-code pass, never against v1.5's AC 12 or AC 13. Duration was fixed at ~15s by Nick's
     direct call (spec Review log, 2026-07-18), so 9s is a second re-negotiation that this project
     never recorded. Does ~15s still bind, or does the 9s re-render supersede it?
  3. **The demo and the real reader now share the save UI, which collides with the "no analytics
     abstraction layer" rule.** Phase 3's "thin replica, zero shared runtime code" premise is dead:
     `src/app/_frontend/demo.tsx:9-12` imports `ArticleCardBody`, `ArticleView` and `SavePrompt` from
     `./reader/` (UI overhaul phase 5, 2026-07-24). Step 1 mandates direct `op.track` calls at each
     site, but `demo_save` (fixture) and `save_created` (real) would now originate from one shared
     component. Instrumenting it directly is already an implicit dual-purpose call site. Step 1's
     gate asserts only that one event with the right name fires, so a **wrongly-named** event from
     correctly-behaving code passes it. This corrupts the exact funnel AC 14 exists to measure.
  4. **`/blog`, `/blog/$slug` and `/features` are live, indexed public surfaces that no step names.**
     They did not exist when the spec was written, and the spec lists a blog as explicitly OUT of
     scope (line 93). They are in the production `sitemap.xml` today. As the final phase, this plan's
     Verification claims the full production surface is proven while its gates can be satisfied
     without touching either surface. Are they in scope for analytics and the production pass?

  **Blocking, closable by the re-plan without a decision (bucket A):**

  5. **The branch this plan assumes is orphaned.** `project/riverbed-v1.5` is **0 commits ahead of
     `main` and 405 behind**. Phases 1 to 4 landed via `project/riverbed-reader-v3`'s PR #1, never on
     this branch. The plan (line 133) and the spec's Constraints (line 283) both still name it. An
     implementer following them literally would branch 405 commits into the past. **Recommendation:
     branch `feat/v1-5-analytics` from `main`, one PR, and correct the spec's Constraints line.**
  6. **AC 13's traceability names the wrong closing review.** Line 113 credits Phase 4 with closing
     the embed and "every other AC 13 criterion." The embed mechanism is intact
     (`src/components/MarketingBlocks.tsx:56-94` still carries `autoplay muted loop playsinline`,
     the poster and the reduced-motion fallback), but the artifact it embeds was replaced under
     another project's review. The ledger must cite the review that actually covers what ships.
  7. **"Run the AC 3-14 happy paths on the production URL" is a vague gate.** Line 100 spans twelve
     ACs across four closed phases with no script, no checklist and no pass criterion. Phases 1 to 4
     each name concrete gate scripts; this one names none, and no sibling gate is cited as reusable
     against a production base URL.
  8. **`trackScreenViews` against TanStack Router is unsourced and load-bearing.** Lines 53-56 defer
     the mechanism to implementation ("whichever the adapter supports cleanly") with no doc
     reference for whether `@openpanel/web` fires on History API navigations or only full page
     loads. AC 14 is one of three ACs this final phase must close. Settle it with context7 at
     re-plan, not at implementation.
  9. **Nothing asserts a page view fires exactly ONCE per navigation.** Step 1's gate counts the five
     named actions only. This repo has no `StrictMode`, which rules out the dev double-invoke, but
     not a route re-render: `_frontend/index.tsx:43-49`'s post-mount auth-check `useEffect`
     re-renders the tree. A presence-not-count assertion is the exact failure class this repo has
     already hit repeatedly. Shipping it ships a corrupted traffic count.

  **Advisory:**

  10. The Lighthouse fallback (line 123) still calls duration a non-slack variable fixed at ~15s.
      Already re-negotiated to 9s outside this pipeline. Direction of the tradeoff still holds.
  11. "green CI run on the project branch (`actionlint` clean)" (line 88) names a check that does not
      exist: `grep -n actionlint .github/workflows/*.yml` returns nothing. Inherited from v1 phase 6,
      which did touch `release.yml`. Phase 5 touches no workflow file.
  12. Confirmed NOT a risk, recorded so it is not re-checked: `public/sw.js:13-15` is a pure
      passthrough `fetch` handler, so the service worker will not intercept OpenPanel beacons.
