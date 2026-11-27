---
title: Riverbed v1.5 — public showcase
status: approved
asana: 1216672949506544
created: 2026-07-17
updated: 2026-08-03
---

# Riverbed v1.5 — public showcase (marketing site, demo, walkthrough video)

## Problem / Goal

Riverbed v1 makes the product real for Nick, but nothing public explains or shows it:
`riverbedfeed.com` greets a logged-out visitor with a login screen, and registration is
closed. v1.5 gives Riverbed a public face built from the actual product, not the template
scaffold Phase 1 deliberately pruned (commit `1f420b1`): a marketing homepage and
supporting pages managed in Payload, an ephemeral in-browser demo so visitors can feel
the reader without an account, a silent Remotion walkthrough loop in the hero, a
waitlist that becomes the invite list when registration opens, and OpenPanel analytics
on every surface from day one, so that when the product opens there is already an
audience and a measured funnel.

## User stories

- **S1** — As a site visitor, I want the homepage to show me what Riverbed is and see it
  in motion, so that I understand the product in under a minute without signing up.
  → AC 4, 5, 12, 13
- **S2** — As a site visitor, I want to try the reader against sample data right in the
  browser, so that I can feel the river/triage/save flows before the product opens.
  → AC 9, 10
- **S3** — As a prospective subscriber, I want to join a waitlist and see plainly that
  the product is coming soon and will be paid, so that I can register interest without
  being surprised later. → AC 5, 6, 7
- **S4** — As an existing user, I want to reach login and my reader from the public
  homepage without confusion, so that the marketing site never gets in my way.
  → AC 3, 5
- **S5** — As Nick-the-editor, I want marketing copy editable in Payload admin, so that
  wording changes never require a deploy. → AC 1, 2, 4, 7
- **S6** — As Nick-the-operator, I want page views and conversion events in OpenPanel
  across the site and the app from day one, so that launch traffic and funnel behavior
  are measured, not guessed. → AC 14
- **S7** — As a visitor sharing a link, I want pages to unfurl with proper titles and a
  preview image, so that shares look intentional. → AC 8
- *(infrastructure)* → AC 11, 15, 16

## In scope (v1.5)

- A `marketing-pages` collection (drafts enabled) with a small, purpose-built block set
  derived from Riverbed's product; public routes rendering published pages
- Homepage: hero with the walkthrough video, product explanation from real features,
  explicit coming-soon + paid-product statement, waitlist CTA, login link
- Supporting pages (minimum: privacy, FAQ) as editable pages
- Waitlist: rate-limited email capture into a Payload collection (no emails sent in v1.5)
- Ephemeral client-side demo at `/demo`: the reader UI against in-browser fixture data,
  no accounts, no server writes
- Remotion walkthrough video: silent ~9s loop, three beats (open an article, save with why, mark
  read), a faithful render of the actual reader UI against mocked data (not an
  abstract/typographic mockup), rendered from a project inside this repo, embedded in
  the hero, in **light and dark variants** (see AC 12)
- OpenPanel analytics on all surfaces (every public marketing route, including `/features`, `/blog`
  and `/blog/$slug`, plus the logged-in reader) with a
  minimal named event set
- SEO/social basics: per-page meta, OG tags + social image, robots.txt, sitemap
- Relocating the manage-existing-passkeys UI off `/` (its current v1 home) to a new
  `/account` route, so `/` can become the public homepage. The v1 AC 7 post-login
  enrollment prompt and persistent reminder banner stay on the reader and are not touched

### Route map (post-v1.5)

These are the exact route names the ACs below reference. `/reader` and `/feeds` already
exist as v1 routes; `/account` is new in v1.5; `/` changes owner from the authenticated
home to the public homepage.

- `/` — public marketing homepage (was: authenticated home + passkey management in v1)
- `/reader` — the reader PWA (unchanged; still carries the v1 AC 7 enrollment prompt and
  reminder banner)
- `/feeds` — feed management (unchanged v1 route)
- `/account` — NEW: authenticated account page; the manage-existing-passkeys UI moves here
- `/login` — login (unchanged)
- `/demo` — NEW: ephemeral public demo
- `/admin` — Payload admin (unchanged)

**Added 2026-08-03.** These three shipped after this spec was written, via the UI overhaul rather
than this project, and are live and indexed in the production `sitemap.xml`. They are public
marketing surfaces and this spec now owns them for analytics and the production pass:

- `/features` — public features page
- `/blog` — blog index
- `/blog/$slug` — blog posts (seven live at the time of writing)

## Out of scope (v1.5)

- Opening registration (`REGISTRATION_OPEN` stays `false`; flipping it is the
  productization act, not part of this spec)
- Pricing tiers, a pricing page, or any payment surface → productization
  (`docs/monetization.md` continues as the ledger; site copy stays non-specific)
- Waitlist confirmation/double-opt-in emails, or any mailing to the waitlist → decided
  when registration opens (see Open questions)
- A narrated walkthrough video → possible follow-on once the silent loop ships; would be
  its own small increment
- Server-side ephemeral demo accounts → not planned; the client-side demo is the bet
- ~~Blog/changelog/posts → later, only if publishing cadence appears (the block set should
  not preclude it)~~ **REVERSED 2026-08-03: the blog shipped anyway**, built by the UI overhaul, and
  `/blog` plus seven posts are live and in the production sitemap. This line described a decision
  that reality overturned, so it is struck rather than deleted. The blog is not built by this spec,
  but it IS a public surface this spec's analytics (AC 14) and production pass (AC 15) now cover.
  **The boundary that replaces the struck line:** no new posts, no blog features, no changelog and
  no editorial work land in v1.5. The blog is measured and verified, not developed.
- PostHog or deeper product telemetry (session replay, retention, flags) → revisit at
  productization; OpenPanel is the deliberate v1.5 choice
- Restoring the template's `_frontend`/blocks/heros scaffold → permanently rejected;
  v1.5 builds purpose-built pages instead (this spec IS the replacement)

## Acceptance criteria

Grouped by proposed delivery phase; create-plan owns final phasing via the AC ledger.

### Phase A — marketing pages foundation

1. *(infrastructure)* A `marketing-pages` collection exists with drafts/versions enabled
   and a purpose-built block set (at minimum: hero-with-video, feature section, rich
   text, FAQ list, waitlist CTA); `pnpm generate:types` succeeds and the types appear in
   `src/payload-types.ts`. Verify: create, draft-preview, and publish a page in admin.
2. Access control: anonymous visitors can read only published marketing pages; draft
   pages return not-found to the public; only `admin` role can create/mutate pages
   (a `reader` account gets 403 on write). Verify: scripted REST test added to the
   existing access matrix.
3. `/` serves the marketing homepage to logged-out visitors; any logged-in user (reader
   or admin role) landing on `/` is redirected to `/reader`. The manage-existing-passkeys
   UI that lived on `/` in v1 moves to the new `/account` route (reachable when logged
   in). The v1 AC 7 behaviors stay exactly where v1 put them: the post-login enrollment
   prompt and the persistent reminder banner remain on the reader (`/reader`) and are not
   moved to `/account`; only the list/add/remove-passkey management UI relocates.
   `/account` requires authentication: a logged-out visitor hitting `/account` is
   redirected to `/login`, and both reader and admin roles can reach it when logged in.
   (Admins landing on `/` also redirect to `/reader`; `/admin` remains directly reachable
   for content management.) Verify: browser test for both logged-out (`/` = homepage) and
   logged-in (`/` → `/reader`) states, `/account` requires auth (logged-out → `/login`)
   and shows passkey management when authenticated, and a full re-run of the v1 AC 7
   passkey checks (prompt after first login, banner on the reader, decline → banner
   persists across reload, enroll → banner gone, passkey-only login) passes unchanged.
4. Marketing pages render per-request server-side at `/<slug>` (the homepage is the page
   whose canonical route is `/`; no ISR/CDN HTML caching of the page body, so a content
   change is live on the next request) with their content
   and per-page `<title>`/meta description present in the initial HTML, and editing then
   re-publishing a page's copy in admin is reflected on the public route without a code
   deploy (S5's promise; because drafts are enabled per AC 1, "live" means the published
   version, and an unpublished draft edit does NOT change the public route). Verify:
   `curl` the homepage and one supporting page (content and meta visible without JS); then
   edit and re-publish a page's body in admin, re-`curl` the route, and confirm the change
   is live with no rebuild/redeploy; edit a draft without publishing and confirm the
   public route is unchanged.

### Phase B — content, waitlist, SEO

5. The homepage presents, in Nick-approved copy: what Riverbed is (feeds in, river/triage
   reading, save-with-why, captures flowing to your markdown vault), an explicit
   statement that the product is coming soon and will be paid, a waitlist CTA, and a
   login link for existing users. No em-dashes anywhere in site copy. Verify: Nick
   sign-off + a copy scan for em-dashes across marketing pages.
6. Waitlist submissions store email + timestamp + source page in a `waitlist` collection:
   invalid emails are rejected with a clear message; email is normalized (trimmed +
   lowercased) before the uniqueness check, so `Nick@x.com` and `nick@x.com` are the same
   entry; resubmitting an existing (normalized) email reports success without creating a
   duplicate; and submissions are rate-limited (5 per hour per client IP via the same
   Mongo TTL-index pattern as v1 auth limits). Because production sits behind
   Cloudflare/Traefik, the client IP is read from the trusted proxy header
   (`CF-Connecting-IP`, falling back to the last hop of a validated `X-Forwarded-For`),
   not the raw socket IP, so the limit is neither collapsed to one proxy IP nor spoofable
   via a forged header. Entries are visible in admin. Verify: scripted
   submit / case-variant-duplicate / rate-limit test (rate-limit test sets the trusted
   header).
7. Privacy and FAQ pages exist as editable marketing pages linked from the site footer:
   privacy states what is collected (waitlist email, OpenPanel analytics on site and
   app) and how to get removed; FAQ carries the coming-soon/pricing answer. Verify:
   pages live, footer links resolve, Nick approves the copy.
8. SEO/social basics: every marketing page has a unique title and meta description and
   OG/Twitter tags; the homepage carries a dedicated social preview image and every other
   marketing page inherits a site-wide default OG image (so any shared page unfurls with a
   picture, per S7); `robots.txt` allows marketing routes and `/demo` and disallows the
   authenticated routes named in the Route map (`/admin`, `/reader`, `/feeds`,
   `/account`); `sitemap.xml` lists exactly the published marketing pages (which
   includes `/features`, a `marketing-pages` entry reached through that query, not a hardcoded
   one), `/demo`, **and `/blog` plus every published `/blog/$slug` post**, and no authenticated
   route. Only `/demo`, `/blog` and the post loop are hardcoded in `src/app/sitemap[.]xml.ts`; do
   not add `/features` there, it is already covered and the `Set` would simply dedupe it. *(Corrected 2026-08-03: the blog shipped after this criterion was
   written and `src/app/sitemap[.]xml.ts` emits its posts deliberately, so the original wording is
   false against production. **Do not "fix" production to match the old wording; that would
   de-index seven live posts.**)*
   Verify: curl each artifact, assert the sitemap contains the blog posts and no authenticated
   route, one unfurl check on the homepage and one on a supporting page.

### Phase C — ephemeral demo

9. `/demo` runs the reader UI logged-out against in-browser fixture data: preloaded
   folders/feeds/items; river scroll auto-mark-read (with undo), triage keep/dismiss, and
   opening an item shows the article view rendered from the fixture's stored article body
   (no live fetch of the origin URL). Save-with-why ends by showing the markdown capture
   rendered through the v1 default capture template (the same default template AC 22 of
   v1 defines), computed client-side from the fixture item and the typed why-line, so the
   output matches what the outbox would emit for that default template. Verify: scripted
   browser test walks each flow with no session and diffs the shown capture against a
   golden expected output derived independently from the v1 default-template definition
   (a committed fixture, not the demo's own renderer, so the test is not comparing the
   implementation to itself) for the fixture item.
10. The demo is stateless and clearly labeled: a full demo walkthrough issues zero
    mutating requests to the app backend (no POST/PATCH/DELETE to any Riverbed API route;
    the OpenPanel analytics beacons from AC 14 are the only permitted outbound writes and
    are excluded from this assertion), state resets on reload, and a persistent demo
    banner names it as sample data with a waitlist CTA. Verify: network assertion in the
    scripted test (filtered to app-backend origins) + reload check.
11. *(infrastructure)* One fixture dataset module is the single source for both the demo
    and the Remotion video; neither embeds its own copy of the sample feeds/items.
    Verify: both import the same module (grep/import-graph check recorded in the phase
    gate).

### Phase D — walkthrough video

> **⚠ AC 12 AND AC 13 were both REOPENED on 2026-08-03 and are owned by Phase E, not Phase D.**
> Phase D is merged and its review was clean for what it built; the light/dark obligations are new
> work, and new work belongs to the open phase. **Phase E's AC ledger must claim both**, and
> everything Phase D already satisfied stays closed and is not rebuilt.
>
> - **AC 12 — closed:** the Remotion project, the shared fixture, the real-UI replica, no title
>   card, the clean loop point. **Open:** the light and dark variants, the token-sourced palette,
>   the parity gate, and the exact frame-count assertion.
> - **AC 13 — closed:** the embed itself, autoplay/muted/loop/`playsinline`, poster-first lazy
>   loading, the reduced-motion fallback, and the ≤ 8 MB budget. **Open:** theme selection of the
>   video `src`, theme selection of the poster `background-image`, the swap-on-toggle behaviour,
>   plus the two halves already deferred into Phase E (the iOS Safari device check and the
>   long-cache `Cache-Control` header).
>
> **Do not read AC 13 as fully closed because Phase D's plan says so.** It said so before this
> amendment existed.

12. A Remotion project inside this repo renders a silent **~9 second** loop showing a three-beat
    signature flow, in order: open an article, save with a typed why-line, mark read. It uses the
    shared fixture data and the current design tokens, rendered as a faithful replica of the actual
    reader UI (the real chrome, sidebar, item rows, article view, save-with-why panel, matching the
    `/demo` route's real layout, not an abstract or typographic mockup), with no intro or title
    card, and first/last frames composing a clean loop.

    **The render produces TWO variants, light and dark**, each with a matching poster, because the
    marketing pages carry a full `[data-theme='dark']` token set and a system/light/dark toggle
    while the video does not, so a dark-mode visitor currently gets a bright light-mode loop in a
    dark hero.

    **The contract, not the mechanism:** every colour the video renders must equal the
    corresponding site token for that theme, and a gate must fail when the two disagree. **How the
    tokens reach the Remotion project is the plan's call** (Remotion renders server-side and cannot
    read CSS custom properties, so they must arrive as data; generating them from
    `src/globals.css` and hand-maintaining a module beside a parity check are both acceptable).
    What is NOT acceptable is the current state: duplicated hex with nothing checking it, which is
    what produced this defect.

    Verify: one render command produces both mp4s and both posters; the composition is exactly 270
    frames at 30fps for both variants (**assert the frame count, not the container duration** —
    `ffprobe` reports `9.045333` on a correct artifact, so an equality check against `9.0` would go
    red on a good file; `video/constants.ts` fixes the frame number, and this duration has been
    re-negotiated twice already, so a tolerance is the wrong instrument);
    every colour in the video's palette matches the corresponding site token, proven by a check that
    goes red when a single token is changed; Nick reviews both renders before they ship.

    *(Revised 2026-07-18: Nick's review of the first render called out that it was not "actual UI"
    and was too long at 36s. Revised again 2026-08-03: the duration is ~9s, not ~15s. The ~15s
    figure was Nick's 2026-07-18 call and phase 4 built to it, but the UI overhaul's re-skin later
    tightened the loop to three beats at 9.045s and that is the artifact serving in production. Nick
    confirmed on 2026-08-03 that the 9s render stands, so this criterion was the stale side, not the
    file. The light/dark requirement is new on 2026-08-03, raised by Nick.)*
13. The homepage hero embeds the rendered mp4: autoplay, muted, looping, `playsinline`
    (iOS), with a poster image; the video does not block LCP (lazy/poster-first), the
    file is ≤ 8 MB and served with long-cache headers; `prefers-reduced-motion` shows
    the poster with a manual play control instead of autoplaying.

    **The hero selects the light or dark variant from the active `data-theme`, and swaps when the
    theme toggle changes, not only on first paint.** The ≤ 8 MB budget is **per file**, since a
    visitor fetches exactly one variant; the second variant must never be fetched by a visitor who
    will not see it, so the unused src is never assigned.

    Verify: iOS Safari + desktop check, Lighthouse LCP element is not the video, reduced-motion
    emulation, and a theme-swap check that asserts the video `src` **and the poster** both change
    when the toggle moves between light and dark, and that only one variant is ever requested per
    theme state.

    **The poster must swap too, and it is not the `src`.** It is rendered as a CSS
    `background-image` on the container (`src/components/MarketingBlocks.tsx:94`), deliberately, to
    keep the video off the LCP path. Under `prefers-reduced-motion` the poster is the ONLY thing a
    visitor ever sees, so a spec that swaps the mp4 alone leaves a dark-mode reduced-motion visitor
    looking at a bright poster in a dark hero: the exact defect this amendment exists to fix. Assert
    the container's **computed `background-image`** per theme, which the existing video-embed gate
    already reads.

### Phase E — analytics and ship

14. OpenPanel is live on all surfaces: page views on **every public marketing route, including
    `/features`, `/blog` and `/blog/$slug`**, AND the authenticated reader, plus exactly this named
    event set: `waitlist_submit`, `demo_start`, `demo_save` (marketing) and `save_created`,
    `feed_added` (app). Keep it to this list; no analytics abstraction layer.

    **A page view fires exactly ONCE per navigation**, not zero times and not twice. Assert the
    count, not the presence, and assert it on a dynamic route (`/blog/$slug`) as well as a static
    one, since a per-post path is where a screen-view implementation is most likely to miscount.

    **`demo_save` and `save_created` must not cross.** `/demo` and the reader now render through the
    same shared save components, so the event is fired by the CALLER, never by the shared component:
    a save on `/demo` fires `demo_save` and zero `save_created`, and a save in the reader fires
    `save_created` and zero `demo_save`. Assert both directions.

    **The client id must reach the SHIPPED bundle, which the deploy pipeline does not do by
    default** (see Client / external dependencies). Verifying analytics locally proves nothing about
    production here.

    Verify, in two halves, because a dashboard sighting cannot prove a count:
    - **Scripted, pre-production:** a browser gate with network capture asserts the exact number of
      beacons. Each of the five named actions fires exactly one matching event; a page view fires
      exactly once per navigation on a static route AND on a `/blog/$slug` post; a `/demo` save
      fires one `demo_save` and **zero** `save_created`, and a reader save the reverse.
      Mutation-check it by swapping the two event names and confirming the gate goes red.
    - **Manual, on production:** perform each action on the deployed host (the authenticated-reader
      page-view check needs a logged-in production session) and confirm the events appear in the
      OpenPanel dashboard. This half proves the beacons reach the real instance from the real
      origin. It does not prove any count, and must not be recorded as if it does.
15. *(infrastructure)* The showcase ships to production on `riverbedfeed.com` through
    the existing CI pipeline (every job still carries `timeout-minutes`); homepage,
    supporting pages, **`/features`, `/blog` and a `/blog/$slug` post**, `/demo`, video, waitlist,
    and analytics all function on the deployed host.

    **"The AC 3-14 happy paths" is not a gate on its own.** The phase that owns this criterion names
    a concrete checklist or script, with a pass/fail result per route.

    **The route set is exactly:** `/`, `/features`, `/faq`, `/privacy`, `/blog`, one `/blog/$slug`
    post, and `/demo`. `/login` gets a row too (it is public, and S4 depends on an existing user
    reaching it from the homepage), checked for reachability only. The authenticated routes
    (`/reader`, `/feeds`, `/account`, `/admin`) are checked only for the redirect behaviour AC 3
    defines. Naming the set exhaustively here, because "every route in the Route map" left
    `/privacy` and `/faq` out by accident and left `/login`'s treatment undefined.

    **The deploy is publishing a GitHub Release, not merging.** `release.yml` fires on
    `release: published` or a manual `workflow_dispatch` with a tag, and its own header says merging
    to `main` deploys nothing. Combined with the build-arg change, the client id reaches production
    only when a version tag is released. Attempting AC 14's production verification before that
    tests an image predating the change.

    Verify: that named production pass, recorded with its actual results, run against the released
    build.
16. *(infrastructure)* Lighthouse on the production homepage (mobile emulation): performance ≥ 85,
    accessibility ≥ 90, SEO ≥ 90. Verify: `lighthouse` CLI run, scores recorded in the
    phase gate.

## Client / external dependencies

- **Riverbed v1 shipped** (prerequisite): v1's Phase F deployed on `riverbedfeed.com`
  and the `project/riverbed-v1` PR merged. v1.5 does not start before this.
- **OpenPanel instance + project** (Nick/operator): **the INSTANCE is met; delivery to production is
  NOT.** Read the next two bullets before treating analytics as unblocked. Nick self-hosts OpenPanel at
  `https://analytics.nlvcodes.com`, shared across several projects, with a Riverbed project created
  2026-07-18. `VITE_OPENPANEL_CLIENT_ID` and `VITE_OPENPANEL_API_URL` are in the repo's local `.env`.
  Do not propose standing up a new instance or evaluating OpenPanel Cloud.

- **⚠ The client id cannot reach production through the deploy pipeline as it stands** (engineering,
  decided 2026-08-03). Vite inlines `VITE_*` into the client bundle at `pnpm build`. The image is
  built once in `release.yml` by `docker/build-push-action@v6` with **no `build-args`**, and
  `Dockerfile:21-23` states as a deliberate posture that nothing there takes a build arg. Dokploy
  never builds; it redeploys an image built in CI. So a Dokploy environment variable reaches
  `process.env` at runtime and **never reaches the already-baked client bundle**. `.env.example:5-8`
  predicted this trap by name for this phase.

  **Resolution, Nick's call 2026-08-03: pass the two `VITE_OPENPANEL_*` values as Docker BUILD
  ARGS**, with matching `ARG`/`ENV` lines in the Dockerfile build stage. This does not violate the
  no-build-arg rule, which exists to keep **secrets** out of image layers: an OpenPanel client id is
  a public identifier, inlined into the client bundle and readable in any browser's network tab, so
  a build arg leaks nothing that serving the site does not already leak. **Amend the Dockerfile
  comment to say so**, or the next reader treats the rule as absolute and reverts it. Accepted cost:
  changing the client id needs a rebuild, which is cheap for a value that does not rotate. Runtime
  injection was rejected because reading config at boot puts an ordering problem in front of
  analytics, where the first page view can fire before the config arrives or not fire at all.

- **⚠ The build-arg decision creates a NEW credential dependency that nobody has satisfied yet**
  (Nick/operator, blocks the release build). A GitHub Actions build cannot read the local `.env`.
  Both values must exist as **repository secrets or variables**, and `release.yml` today references
  exactly one repository secret (`DOKPLOY_WEBHOOK_URL`). They are also needed in `ci.yml`'s `checks`
  job if the phase gates the inlining by grepping the built assets. **Neither value is a secret** (a
  client id and a public API URL), so repository *variables* are the honest home. Until they exist,
  the release build inlines an empty client id and **fails silently**: the site deploys, looks
  correct, and reports nothing.

- **Cross-origin beacon acceptance** (Nick/operator, unverified). The page is served from
  `riverbedfeed.com` and the beacon posts to `https://analytics.nlvcodes.com/api`. That requires the
  OpenPanel project to accept the `riverbedfeed.com` origin, and requires no Content-Security-Policy
  `connect-src` to block it. The service worker is already cleared (`public/sw.js` is a passthrough
  `fetch` handler), but the origin is not. Check it before the production pass, not during it.

- **Video review** (Nick, **Phase E**, moved 2026-08-03): approve **both** rendered loops, light and
  dark, before they ship. AC 12's reopening puts this human gate in the remaining phase, not the
  closed one.
- **Post-deploy / manual verification gates**: several checks require the deployed
  production host or a real device and cannot run as scripted per-phase CI gates — the
  OG-unfurl checker (AC 8), iOS Safari video behavior (AC 13), and the Lighthouse CLI run
  (AC 16). create-plan should sequence these against the deployed host (after AC 15),
  with the phase gates that own them noting they are manual/production checks.
- **Copy approvals** (Nick, Phase B kickoff): homepage copy, the coming-soon/pricing
  wording, and the privacy page. Late approval blocks AC 5/7 sign-off but not Phase A.
- ~~**Video review** (Nick, Phase D): approve the rendered loop before it embeds.~~ *(Superseded
  2026-08-03; re-listed above against Phase E, which is where the renders now happen.)*
- **Brand assets** (settled, still live): the brand palette is already approved from v1 Phase D, and
  PWA icon/wordmark assets reuse v1's. This is a standing fact, not part of the retired bullet
  above.
- **Social preview image** (engineering proposes, Nick approves): can derive from a
  video frame or brand assets; needed for AC 8.

## Constraints

- Same stack and disciplines as v1: Payload v4 internal build on TanStack Start, Mongo
  via `mongooseAdapter`, pnpm `--ignore-workspace`, types via `pnpm generate:types`,
  `req` + `overrideAccess: false` on user-scoped Local API calls, admin components as
  strings, and every v4 issue logged in `docs/payload-v4-feedback.md` with a repro.
- The template's pruned scaffold stays pruned: no restoring `_frontend/*`, template
  Header/Footer, or the template block library. v1.5's block set is designed from
  Riverbed's actual sections, small on purpose.
- No em-dashes in any site copy, UI string, or page content (hard rule).
- Pricing copy stays non-specific ("coming soon, it will be a paid product"); when that copy
  lands, append a dated entry to `docs/monetization.md` recording the public paid-product statement.
- The Remotion project lives in this repo (e.g. `video/`), not in `remotion-overlays`
  (that repo is channel/client overlay tooling; this is a product asset that must share
  the demo's fixture module). **The rendered mp4s and posters are committed to the repo.** Today
  that is two files (one mp4 at 995 KB, one poster at 38 KB); once AC 12's light/dark requirement
  lands it becomes four, roughly 1 MB of binary churn per variant per re-render. Rendering is
  a documented local command, not a CI step. "Re-rendered rarely" is the assumption the still-open
  video-refresh-cadence question is testing, so treat the churn figure as real, not hypothetical.
- No intro/title card on the video (standing rule for all of Nick's video output).
- The video's constraints interact: ~9s duration (AC 12, as re-confirmed 2026-08-03), ≤ 8 MB **per
  file** (AC 13), two variants to render and keep in sync (AC 12), and homepage performance ≥ 85
  (AC 16). If they collide, resolve in this priority: performance budget first (the hero must not
  tank LCP), then file size, then simplify per-scene detail (fewer visual elements, lower frame rate
  if needed) before sacrificing render quality. **Duration is not the slack variable.** It has now
  been re-negotiated twice (36s to ~15s, then to ~9s) and is short enough that further trimming
  costs comprehension rather than bytes. The light and dark renders are the same composition, so
  they collapse or grow together; do not let them diverge in length.
- The demo must never create accounts or server state; fixture data is the only content
  it can show. If the demo reuses real reader components, mutations must be stubbed at
  one seam, not scattered. **It does reuse them, as of 2026-07-24:**
  `src/app/_frontend/demo.tsx` imports `ArticleCardBody`, `ArticleView` and `SavePrompt` from
  `./reader/`, reversing phase C's original thin-replica decision. Anything shared between `/demo`
  and the reader therefore stays free of analytics: **the caller fires the event, never the shared
  component** (see AC 14).
- Waitlist rate limiting reuses the v1 Mongo TTL-index pattern (no in-memory counters).
- Drafts-enabled collections carry the known Payload gotchas (existing docs get no
  `_status`; access must allow published-OR-`_status` missing) — plan for them, do not
  rediscover them.
- Eng pipeline conventions (PIPELINE.md): per-phase review-code, one PR to main; no AI mentions
  anywhere GitHub-visible; CI `timeout-minutes` on every job; tests must pass before commit.

  **⚠ `project/riverbed-v1.5` is ORPHANED. Do not branch from it** (corrected 2026-08-03). It is
  **0 commits ahead of `main` and 405 behind**. Phases A to D actually landed via
  `project/riverbed-reader-v3`'s PR #1, never on this branch, and `main` has since taken the UI
  overhaul, reader v2 and v3, capture-format and the background-poll epic. Branching from it would
  silently revert all of that. The remaining phase branches from `main` as `feat/v1-5-analytics`,
  one PR.

- **Doc-only PRs are not opened on this repo** (2026-08-03). `pull_request` CI is unconditional and
  each run bills roughly three minutes, and `main` is protected so a direct doc push is rejected.
  Spec, plan and handoff updates ride the next PR that carries code.

## Open questions

- **Supporting-pages final set** (owner: Nick, Phase B kickoff): privacy + FAQ are the
  floor; add terms of service now or at productization?
- ~~**Waitlist consent wording** (owner: Nick, Phase B kickoff): the form stores emails
  and sends nothing in v1.5; what the label promises ("we'll email you when it opens")
  determines whether a confirmation email is needed before the first real send.~~
  **CLOSED, 2026-09-11.** The form's own success copy ("You're on the list. We'll be in
  touch.") is the promise, so issue #89 settled on a plain confirmation email and
  explicitly against double opt-in: no token, no confirm route, no pending state. The
  signup is confirmed the moment the row is written. `src/lib/waitlistEmail.ts` sends it,
  and `src/collections/Waitlist.ts`'s create-only `afterChange` hook is the seam.
- ~~**Demo implementation seam** (owner: engineering, create-plan): reuse the real reader
  components with a stubbed data layer vs a thin replica.~~ **CLOSED, answered twice.** Phase C
  chose the thin replica with zero shared runtime code. The UI overhaul reversed it on 2026-07-24
  and the reuse version is what ships. See the Constraints note above for what that costs AC 14.
- **Video refresh cadence** (owner: Nick, STILL OPEN): when the reader UI changes visibly, does the
  loop get re-rendered as part of that work or batched? Suggestion: re-render whenever a surface the
  video shows changes materially; it is one command by design. **Newly sharper as of 2026-08-03**,
  since every render now produces a light and a dark variant, so the cost of a re-render doubled and
  the cost of forgetting one is a mismatched pair.

## Review log

- 2026-07-17 — changes requested — 4 blocking / 9 advisory (all resolved same pass from
  the v1 contract + codebase, no new product decisions needed): added an explicit Route
  map; AC 3 now names `/reader` and `/account`, splits the v1 AC 7 prompt/banner (stay on
  the reader) from the manage-passkeys UI (moves to `/account`), and handles admin
  redirect; AC 8 references the named routes (`/reader` and `/feeds` confirmed as existing
  v1 routes); AC 9 names the v1 default capture template and requires the article view to
  render from the fixture (no live fetch); AC 4 adds a published-copy-edit-without-deploy
  check; AC 6 specifies email normalization; S1/S4 traces corrected; video size/perf/
  duration tradeoff and OpenPanel hard-predecessor + manual-gate sequencing folded in
- 2026-07-17 — changes requested (pass 2) — 3 blocking / 7 advisory (pass-1 route blockers
  confirmed closed; all pass-2 items resolved same pass): AC 10 now excludes analytics
  beacons so it no longer contradicts AC 14; S5 cites AC 4 (its no-deploy proof); AC 12
  added to S1 and AC 16 marked infrastructure (orphans closed); AC 9 uses an independent
  golden oracle; AC 4 specifies edit-and-re-publish + per-request SSR (drafts trap); AC 6
  reads the trusted Cloudflare/Traefik client-IP header; AC 8 adds a site-wide OG fallback
  for S7; AC 3 pins `/account` auth (logged-out → `/login`) and admin redirect
- 2026-07-17 — approved — 0 blocking / 4 advisory (pass 3 confirmation: all pass-1 and
  pass-2 blockers verified closed, AC-to-story trace clean with no orphans, every AC
  independently verifiable; 2 advisories folded in — `/` named as the homepage's canonical
  route in AC 4, authenticated-reader page-view check noted as needing a logged-in prod
  session in AC 14; the other 2 advisories left as non-blocking notes)
- 2026-07-18 — client feedback on Phase 4's first render (36s, abstract typographic
  scenes): "Not a very compelling walkthrough. It should be actual UI... and it should be
  like 15 seconds." AC 12 revised: duration ~15s (was 30-60s, now fixed by direct call,
  not a tunable range), and the video must render a faithful replica of the actual reader
  UI (real chrome/sidebar/item rows/article view/save panel, matching `/demo`'s real
  layout) rather than an abstract mockup. The Constraints section's collision-priority
  text updated to match (duration is no longer the slack variable; simplify per-scene
  detail instead). Re-render in progress against the revised AC.
- 2026-08-03 — **amended, status returned to `in-review`.** Phase E's just-in-time plan review
  returned 8 blocking findings, past the pipeline's escape hatch, and four of them were defects in
  THIS spec rather than in the plan. Phases A to D are built, reviewed and live; only Phase E
  remains. Amendments, each from a decision Nick took the same day:
  (1) **AC 12's duration corrected to ~9s.** The ~15s figure was Nick's 2026-07-18 call and Phase D
  built to it, but the UI overhaul's re-skin later tightened the loop to a three-beat flow at
  9.045s, which is what production serves. Nick confirmed the render stands, so the criterion was
  the stale side.
  (2) **AC 12 and AC 13 grow a light/dark requirement**, raised by Nick, not by the review: the
  marketing pages carry a full dark token set and a theme toggle while the single hardcoded-palette
  video does not, so a dark-mode visitor gets a bright loop in a dark hero on the live site today.
  The video's palette now comes from the shared tokens with a parity gate, since duplicated hex with
  nothing checking it is what produced the defect.
  (3) **The blog out-of-scope line is struck and `/features`, `/blog`, `/blog/$slug` are added to
  the Route map**, in scope for AC 14 tracking and the AC 15 production pass. They shipped via the
  UI overhaul and are live and indexed, so leaving them unmeasured would have made AC 15's claim
  false on the day it was signed off.
  (4) **The OpenPanel client id is delivered as a Docker build arg.** The previous text assumed
  Dokploy provisioning would work; it cannot, because Vite inlines `VITE_*` at build and the image
  is built once in CI with no build args. `.env.example` had predicted this trap by name.
  Also corrected: `project/riverbed-v1.5` named as the working branch when it is orphaned 405
  commits behind `main`; the demo's thin-replica premise, reversed on 2026-07-24; AC 14 tightened to
  count page views rather than detect them, and to assert `demo_save`/`save_created` cannot cross
  now that both run through one shared component; AC 15's "AC 3-14 happy paths" called out as not a
  gate on its own.
- 2026-08-03 — review pass 2: **changes requested — 7 blocking / 9 advisory**, all resolved the same
  pass. The reviewer independently re-verified every factual claim the amendment introduced (the
  9.045s render, the light-only video palette against a complete dark token set and a working
  toggle, `demo.tsx`'s reuse of `./reader/`, the missing `build-args` on `release.yml:150` against
  `Dockerfile:21-23`, the 0-ahead/405-behind orphan branch, and all three routes live with seven
  posts in the sitemap) and found them all correct, with the AC-to-story trace clean and neither
  scope addition judged as creep. **What the amendment had not done was finish the edit.** Closed:
  the In-scope bullet still said ~15s and five beats; AC 8 still said the sitemap lists "exactly"
  the marketing pages and `/demo`, which is false against production and would have de-indexed
  seven live posts if "fixed" the wrong way; AC 14 gained count and cross-contamination obligations
  but kept a dashboard-sighting verify that cannot prove either, now split into a scripted half and
  a manual half; AC 13's theme swap covered the mp4 but not the poster, which is a CSS
  `background-image` and is the ONLY thing a reduced-motion visitor sees, so the original defect
  survived for exactly that visitor; the build-arg decision created an unlisted GitHub
  secrets/variables dependency whose absence fails silently; and reopened AC 12 belonged to no
  phase ledger. Two findings the reviewer flagged as needing a decision were resolved on principle
  instead: **AC 12's palette clause was over-specified at the mechanism level** and is now stated as
  a contract (colours must equal the site tokens, a gate must prove it) with the seam left to the
  plan, per this repo's spec-altitude rule; and **AC 12's new obligations belong to Phase E**,
  because Phase D's review was clean for what it built and new work goes to the open phase. Also
  folded: the production route set now names `/privacy` and `/faq` explicitly, the deploy is named
  as publishing a Release rather than merging, the cross-origin beacon is listed as an unverified
  dependency, the video review moved to Phase E, the committed-artifact line corrected, an explicit
  replacement boundary added for the struck blog line, and the repo `CLAUDE.md`
  corrected in the same pass so it no longer points at the orphaned branch.
- 2026-08-03 — review pass 3: **1 blocking / 8 advisory**, all resolved the same pass. The blocker
  was the same incomplete-edit shape as pass 2, one level down: pass 2's ownership fix was applied
  to AC 12 and not to **AC 13**, which grew theme-swap obligations in the same amendment, and the
  phase-5 plan's Traceability row still read "every other AC 13 criterion, closed in Phase 4". An
  implementer working from that table would have built only the two deferred halves and skipped the
  theme swap, reinstating the exact dark-mode defect the amendment exists to close. Both documents
  corrected: the Phase D blockquote now enumerates the closed and open parts of AC 12 **and** AC 13,
  and the plan's Traceability rows for 12 and 13 now say plainly that no step delivers the reopened
  work yet. Advisories folded, including two factual slips introduced by pass 2 itself: the
  committed-artifact line asserted four files as the CURRENT state when today there are two, and
  AC 12's verify implied an equality check against `9.0` when `ffprobe` reports `9.045333` on a
  correct artifact, so the assertion is now explicitly on the frame count. Also: `/features`
  reclassified as a `marketing-pages` entry rather than a hardcoded sitemap route (with a note not
  to add it to `sitemap[.]xml.ts`, where the `Set` would merely dedupe it); AC 15's route set
  enumerated exhaustively with `/login` given a defined treatment; the brand-assets sentence lifted
  out of the struck video-review bullet where it read as retired; the OpenPanel dependency no longer
  opens with the word "MET" while two unsatisfied dependencies follow it; and this Review log
  reordered chronologically after two same-day edits left it out of sequence.
- 2026-08-03 — **approved — 0 blocking / 0 new advisory** (pass 4, confirmation on the delta). Every
  fix confirmed at its anchor, and the AC 12 and AC 13 open/closed enumerations compared item by
  item across the spec and the phase-5 plan and found identical. Every factual claim added during
  the amendment re-verified against the tree: the two committed video files at 995,184 and 38,269
  bytes, `ffprobe`'s `9.045333`, the sitemap's hardcoded set against `src/app/sitemap[.]xml.ts`,
  the `features` slug seeded by `scripts/seed-marketing-copy.mjs`, and the release trigger. Story
  to AC trace clean with no orphans. **The lesson from this amendment, worth carrying:** three of
  the four passes found the same defect shape, an edit that corrected one instance of a fact and
  left its siblings behind (AC 12 fixed while AC 13 was not; the spec fixed while the plan's
  traceability row was not). When an amendment changes a fact, grep for every sentence that
  asserts it before calling the edit done.

  **Two PLAN-side items are stale against this approved spec and must not survive the
  `/eng:create-plan` rewrite:** the phase-5 Risks table still offers "provision them as build/runtime
  env in Dokploy", the fallback this spec replaced with build args; and its Verification section
  still says "the AC 3-14 happy paths pass on prod", the phrasing AC 15 now forbids. Neither is a
  spec defect; both are recorded here so the rewrite cannot inherit them.
