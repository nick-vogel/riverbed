---
title: Riverbed v1 — Phase 4: Reader PWA
status: approved
spec: ../specs/riverbed-v1.md
phase: 4
asana: 1216662478545723
created: 2026-07-17
updated: 2026-07-17
---

# Phase 4 — Reader PWA

The daily-driver surface: installable PWA, river/triage flows with the scrolled-past
rule and manual-unread pin, full-text extraction with the paywall-respecting fallback,
manual refresh, layouts, light/dark.

**Kickoff dependencies (Nick), each attached to the step that needs it:**
- **Palette approval — RESOLVED 2026-07-17.** Four rounds against a live mockup
  (rejected a warm cream surface as a generic-AI-design tell; pushed the chrome blue
  from muted teal through a too-indigo/SaaS-reading saturated blue to a hue-shifted
  peacock-blue that reads as water; replaced Charter with Georgia for reading — wide
  and open rather than economy-drawn). Final tokens, implemented as CSS custom
  properties in Step 1, both themes:

  ```
  Light: chrome #1B5278 (fg #EAF1F4) · accent #C97B4A (fg #2B1A0E)
         surface bg #F0F2F5 · text #20242B · muted #666B72 · border #DCE0E5
  Dark:  chrome #123F5C (fg #DCEAF0) · accent #D98F5C (fg #241407)
         surface bg #15171A · text #E7E8EA · muted #9A9DA3 · border #2A2D32

  Reading face: Georgia, 'Iowan Old Style', serif
  Chrome face:  'Avenir Next', 'Segoe UI', system-ui, sans-serif
  ```
- **iPhone (iOS Safari) time**, before Step 1's and Step 2's phone checks: install
  verification (AC 15) and the second-device layout/theme persistence spot-check
  (AC 34). Slip consequence: each step's scripted (Playwright/desktop) half of its gate
  can still pass and land; the phone half stays open until device time is available,
  same as Phase 2's passwordless phone check was sequenced. The phase's closing
  Verification section also exercises Steps 3-5 (triage, extraction, refresh) on the
  phone, but those steps' own gates are fully scripted/local — the end-to-end phone
  pass folding all five steps together is a separate, final Verification-section check,
  not a per-step gate dependency the way Steps 1/2 are.

**Scope decision (Nick, this session): triage "keep" is Phase 5's save flow, not
Phase 4's.** AC 16 literally defines triage-mode keep as save ("explicit keep (save)"),
and Phase 5's plan already implements "triage keep = save" in its Step 2. Building a
throwaway keep action here that Phase 5 immediately replaces was rejected. Phase 4
therefore implements triage-mode **dismiss only**; triage's "keep" transition doesn't
exist until Phase 5 ships. AC 16 is split across the two phases — see AC ledger.

**Scope decision (Nick, this session): iOS PWA session continuity is a documented flow,
not new engineering.** Magic links and OTP land in Safari, not the installed Home
Screen app; if WKWebView storage is isolated from Safari's, a session created via a
magic link tapped in Mail never reaches an already-installed PWA. Rather than building
a same-context handoff trick, the supported flow is: **sign in in Safari first, then
install to Home Screen from the already-authenticated tab.** This is a Verification
step and a Risks-table entry, not a code change.

## Access + reuse boundaries (binding)

**New per-user item state — `item-states` collection.** `items`/`feeds`/`subscriptions`
carry no read/unread/pin/dismiss fields (verified against the current schema; Phase 1-3
never added them). A new collection carries per-`(user, item)` state, lazily created on
first interaction (no state doc = unread, unpinned, not dismissed — the default, so
river-mode scrolling through untouched items never pre-creates rows for items the user
never reaches):

```
item-states
  user        relationship → users, required, index
  item        relationship → items, required, index
  readAt      date | null   — set on auto-mark (scroll-past), explicit mark-read, or dismiss
  pinned      checkbox, default false — true = "manual-unread pin," set by the
              explicit "Mark unread" control (Step 3); auto-mark is suspended for
              this item while true; cleared by the next "Mark read," dismiss, or
              save — see Step 3's shared terminal-action rule, which is where this
              is actually implemented, not just asserted
  dismissedAt date | null   — triage-mode dismiss; item leaves the unread view,
              retrievable via the history/archive view (AC 17)
```

Access: `create: Boolean(req.user)`, `read/update/delete: adminOrOwner`, `forceOwnUser`
beforeValidate hook, unique index `(user, item)` — the exact `saves`/`subscriptions`
pattern (owner-scoped collection, upsert-shaped writes race-safe the same way OPML/feed
find-or-create already handles unique-index collisions: catch, re-find, treat as
success). No new access primitive; reuses `adminOrOwner` + `forceOwnUser` from
`src/access/roles.ts` / `src/hooks/tenantOwnership.ts` as-is.

**Users collection — two new self-editable fields**, no field-level access override
needed (unlike `email`/`role`, these aren't identity- or privilege-bearing, so the
existing collection-level `adminOrSelf` update access already covers them):

```
layout   select 'list' | 'grid', default 'list'   (AC 34 — "compact list" / "card/grid")
theme    select 'system' | 'light' | 'dark', default 'system'   (AC 35)
```

**Feeds collection — one new field**, added in Step 5 alongside the existing "Poll
health" group: `lastManualRefreshAt` (date). Deliberately separate from `lastPolledAt`
— see the Manual refresh boundary below for why the two must never share a write.

**Extraction fetches reuse the feed fetcher's SSRF guard — binding, not optional.**
Article URLs come from RSS `<link>` values, i.e. externally-supplied URLs fetched
server-side: the exact SSRF surface Phase 3's `assertSafeUrl`/`guardedFetch` exist to
close, and there is no reason extraction should be less guarded than feed fetching.
`guardedFetch` currently lives unexported in `src/lib/feedFetcher.ts` (only reachable
via the test-only `_internals` export). Step 4 promotes it to a real export — add
`fetchArticleHtml(url): Promise<{ html: string; finalUrl: string } | { error: string }>`
that calls the same `guardedFetch` (same DNS-resolve-then-reject-private-ranges guard,
same per-host politeness spacing, same redirect re-validation), sized with a new
`ARTICLE_BODY_CAP` (2 MB, matching the existing autodiscovery HTML cap — article pages
are the same order of magnitude as autodiscovery pages, not feed XML). No parallel
raw-fetch path for article HTML anywhere in this phase.

**Extraction writes are system-context, like poll writes.** `items.access.update` is
`isAdmin` (Phase 1); a reader opening an item cannot itself PATCH `extractedHtml`. The
"open an item" flow needs a server route (`/app-items/:id/open` or equivalent) that:
verifies the requester is subscribed to the item's feed (matching `canReadItem`'s own
subscription check, so this route can't be used to force-extract items outside the
caller's subscriptions), then does the extraction fetch + `payload.update` on `items`
with `overrideAccess: true` (system context, same shape as `pollFeeds`' item writes) —
never a reader-scoped write to `items`.

**Manual refresh (AC 33) — auth boundary, code reuse, rate-limit scope + store.**
- **Auth:** caller must hold an active subscription to the target feed (same
  subscription lookup `canReadFeed` already does, scoped to `req.user`,
  `overrideAccess: false`) — not just "any logged-in user," which the original draft
  left unstated.
- **Code reuse, WITHOUT sharing backoff/scheduling state OR the cron-liveness signal:**
  a manual refresh must not feed `consecutiveFailures`/`nextDueAt` (the *scheduled
  poller's* bookkeeping, AC 32 — one flaky interactive click from one subscriber must
  not inflate the shared feed's backoff for every subscriber, nor push out the
  scheduled cron's next due time), and must not advance `lastPolledAt` either —
  `lastPolledAt` is specifically what Phase 6's AC 29 gate watches for 48h to prove the
  *unattended cron* is alive; a manual refresh advancing it would let that gate pass
  even with a silently dead cron. So the reused unit is split at exactly those two
  boundaries. Step 5 extracts the "fetch + dedupe + observation" half of
  `runPollCycle`'s per-feed body — currently inline in its loop — into an exported
  `fetchAndPersistFeed(payload, feed, source: 'scheduled' | 'manual'): Promise<{
  status: number; error?: string; notModified: boolean; newItems: number }>` in
  `src/lib/pollFeeds.ts`. It calls `fetchFeed`, creates new items (guidHash dedupe,
  same as today), and always writes the caller-agnostic observation fields (`etag`,
  `lastModified`, `resolvedUrl`, `lastStatus`) — but `lastPolledAt` is written ONLY
  when `source === 'scheduled'`. When `source === 'manual'`, it instead writes a new
  `lastManualRefreshAt` field on `feeds` (added this step, alongside `lastPolledAt` in
  the "Poll health" group — same shape, different meaning: "last time ANY subscriber's
  interactive refresh touched this feed," never read by AC 29's gate or the scheduler).
  The return's `notModified` is the same boolean `runPollCycle`'s loop already gets
  from `fetchFeed`'s result — plumbed through, not recomputed, so the caller can still
  build the exact `fetched`-vs-`304` split the `poll: cycle done (...)` log line (which
  Phase 6's AC 30 runbook reads) depends on today. `consecutiveFailures`/`nextDueAt`
  computation (`effectiveIntervalMinutes` and the write that follows it) stays in
  `runPollCycle`'s loop, called with `source: 'scheduled'`, immediately after
  `fetchAndPersistFeed` returns, and ONLY there — it is not a parameter or return value
  of `fetchAndPersistFeed` itself. The manual-refresh route calls
  `fetchAndPersistFeed(payload, feed, 'manual')` and stops: it never touches
  `consecutiveFailures`, `nextDueAt`, or `lastPolledAt`, so a manual refresh — flaky or
  not — has zero effect on the scheduled poller's backoff state AND zero effect on
  AC 29's cron-liveness signal. This is the only path either caller uses to
  fetch-and-persist a feed's items/observation fields — no second implementation of the
  fetch/dedupe logic for the manual path — but scheduling bookkeeping and the
  cron-liveness timestamp remain exclusively the scheduled poller's. (Note: on the
  scheduled path this is now two `payload.update` calls per feed instead of today's
  one — `fetchAndPersistFeed`'s write, then the loop's backoff write. A crash between
  them leaves `consecutiveFailures`/`nextDueAt` stale for one cycle; low-risk and
  self-healing on the next scheduled run, not worth the complexity of forcing both into
  one write.)
- **Execution model:** synchronous within the request, not the jobs queue. A manual
  refresh is an interactive action expecting an immediate result; `fetchFeed` already
  bounds itself (10s timeout, size cap), so blocking the request is the right shape
  (spinner in the UI), unlike OPML's necessarily-async multi-hundred-feed import.
- **Rate-limit scope:** **per `(user, feed)`**, not global-per-feed — a global limit
  would mean user B's refresh silently no-ops because user A refreshed the same shared
  feed 10 seconds ago, which is a worse UX than the AC asks for and isn't required by
  AC 14 (AC 14 governs the scheduled poll cycle's single-fetch-per-cycle guarantee, not
  interactive per-user actions layered on top of it).
- **Store:** a raw Mongo collection with a TTL index, the same SHAPE as
  `authOtpCounters` in `src/lib/auth.ts` (not a Payload collection, not in-memory —
  matching the spec's binding rate-limit-store constraint), though the limit itself
  differs: `authOtpCounters` is a sliding count-to-5-over-15min limiter, while this is a
  simpler "any hit within 60s blocks" rule (effectively max 1 per window). New
  `manualRefreshLimits` collection, key `${userId}:${feedId}`, one document per key,
  60s TTL, `findOneAndUpdate` upsert following the same pattern at max=1; a hit inside
  the window returns 429.

## AC ledger

- **Closes:** AC 15, 16 *(river-mode auto-mark/pin/undo mechanics + triage-mode's
  unacted/dismissed states — the "keep" transition is Phase 5's, see AC ledger there)*,
  17, 18, 19, 20, 33, 34, 35
- **Open after this phase:** AC 16 *(triage-keep half, closed by Phase 5)*, AC 21–30
  (Phases 5–6)

## Steps

### 1. PWA shell + theme

Manifest (name, icons, `start_url`, `display: standalone`, theme/background color from
the approved palette), a minimal service worker registered for installability only (no
offline caching — spec scope, and the Risk below explains why iOS makes more not worth
attempting). Light/dark: `theme` field added to `users` (see boundary above);
unauthenticated/default render follows `prefers-color-scheme`; an authenticated
override persists server-side and wins over the system preference on next load.

**Gate:** `scripts/gate-pwa-shell.mjs` (Playwright, local): Lighthouse (or
`web-app-manifest`/service-worker-registered checks via Playwright's CDP session)
confirms installability criteria met; theme toggle round-trip — toggle to dark, reload,
still dark; toggle to light, reload, still light; clear the override (back to
`system`), spoof `prefers-color-scheme: dark` via Playwright's `colorScheme` emulation,
confirm dark renders with no override set. **Phone half (manual, on approval): install
to Home Screen on Nick's iPhone per the sign-in-in-Safari-first flow above; confirms
standalone launch + icon.**

### 2. Unread reader

New route (not `/feeds.tsx`, which is subscription management — folder/mode/unsubscribe
from Phase 3 — and stays as-is): the actual item-reading surface, grouped by
folder/feed, server-computed unread counts per feed and per folder. "Unread" has no
precedent query pattern elsewhere in the codebase — it means an item with either no
`item-states` doc at all, or one whose `readAt`/`dismissedAt` are both null; the unread
count query is an exclusion/anti-join against `item-states`, not a simple field filter.
`layout` field added to `users` (see boundary above); list view and card/grid view
render the same item set.

**Gate:** `scripts/gate-reader-unread.mjs` (Playwright, local): seed a subscribed feed
with several items in mixed read/unread `item-states`; the unread list shows only
unread items, grouped correctly, counts match; switch layout, reload, layout persists
(AC 34 scripted half); log in as the same user from a second Playwright browser
context, confirm layout AND theme both carry over (AC 34's actual cross-device claim —
the original draft's "second browser" language, made concrete). **Phone half (manual,
after Step 1's install): triage a real morning's feeds on Nick's iPhone — completes
AC 15.**

### 3. River + triage flows

River mode: `IntersectionObserver` on each item's bottom edge; crossing above the
viewport top with the item previously below it (not merely visible, not merely
scrolled-adjacent) sets `readAt` via an `item-states` upsert. A transient undo
affordance appears immediately after auto-mark; clicking it within the same session
clears `readAt` on that item's state doc (undo is NOT the pin — it's a plain reversal
of the just-made mark, no `pinned` flag involved).

Every item, in both modes, carries a **pair of explicit per-item controls** in the
list UI (this is where "explicit mark-read" and "mark unread" concretely live — neither
existed as a named control before this revision):
- **"Mark unread"** — sets `pinned: true` and clears `readAt`. While `pinned` is true,
  the `IntersectionObserver` handler is a no-op for that item even if scrolled past
  again (river mode).
- **"Mark read"** — sets `readAt` (if not already set) and, critically, **clears
  `pinned: false`** unconditionally. This is the ONLY place `pinned` is cleared by an
  explicit read action; it is what makes the "next explicit read/save/dismiss clears
  the pin" rule below concrete rather than asserted.

Both dismiss (below) and Phase 5's save ALSO clear `pinned: false` when they fire —
stated once here as the operative rule, not per-action prose: **any of the three
terminal actions (mark read, dismiss, save) on an item always writes `pinned: false`
in the same `item-states` update, regardless of the pin's current value.** This is a
single shared write path (one `item-states` upsert helper each of the three call), not
three independent implementations that could drift.

Triage mode (dismiss only this phase, see the scope decision above): items stay
unread-and-listed until explicitly dismissed; dismiss sets `dismissedAt` AND
`pinned: false` (per the shared rule above), without touching `readAt` (no save, per
AC 17 — the "keep" half that WOULD set `readAt` via a save doesn't exist until Phase
5). A history/archive view lists dismissed items (`dismissedAt` not null), independent
of read state. The "Mark read"/"Mark unread" controls from above are NOT river-only —
they're available in triage mode too, and Step 2's unread-view definition (`readAt`
OR `dismissedAt` set = not unread) already covers both: an explicitly-marked-read
triage item leaves the unread view the same way a dismissed one does, without needing
mode-specific logic.

**Gate:** `scripts/gate-triage.mjs` (Playwright, local, deterministic scroll driver —
fixed viewport + fixed item heights per the Risks table, not real scroll-timing): (a)
river — item visible-but-not-passed stays unread; scrolled fully past marks read; undo
within the session reverts it. (b) pin, checked as two SEPARATE claims rather than one
chained UI trick (chaining "pin → scroll → explicit action → scroll again" can't
distinguish "the observer fired" from "the explicit click already set `readAt`," since
nothing resets `readAt` to null in between) — pin an item, scroll past it, assert via
`item-states` (REST, not inferred from the DOM) that `pinned === true` AND `readAt` is
still null (proves suspension, independent of any explicit action); separately, on a
freshly-pinned item, click "Mark read," assert via `item-states` directly that
`pinned === false` AND `readAt` is now set in the SAME check (proves the clear-on-read
write, without relying on a confounded third scroll to infer it behaviorally) — AC 16
river half. (c) triage — item stays unread with no action; dismiss removes it from the
unread view; dismissed item appears in the history view — AC 16 triage-unacted-state
half + AC 17 full.

### 4. Extraction

Server-side Mozilla Readability on first open, via `fetchArticleHtml` (see boundary
above). **DOM dependency — verify at implementation, don't assume:** Readability's own
docs pair it with `jsdom`; this phase's original draft assumed `linkedom` (lighter,
faster) without checking compatibility. Check via context7 (Readability + jsdom docs;
search for linkedom compatibility reports) before writing code; if `linkedom` doesn't
work cleanly with Readability's DOM API surface, `jsdom` is the fallback — heavier, but
documented and correct, and extraction is not a hot path (once per item, cached
after). Cache result on the item (`items.extractionStatus`/`extractedHtml`/
`extractedAt` — **already exist as fields**, scaffolded in Phase 1's `Items` collection
and unused until now; no new schema here, unlike Step 1/2/3's additions). Failure (fetch
error, empty extraction, or a hostile/paywalled response) falls back to the feed's
`summary` field plus a prominent link out — no error surface, no distinction shown to
the user between "extraction failed" and "extraction not attempted."

**Gate:** `scripts/gate-extraction.mjs` (Playwright, local): open a known-extractable
article (reference: a Wikipedia article — stable, extractable, no paywall) — full text
renders, `extractionStatus` becomes `ok`. Open a known-hostile reference (a
`bloomberg.com` article; substitute + record here if it stops being paywalled/bot-walled)
— summary + link out renders, no visible error, `extractionStatus` becomes `failed`.
Reopen the extractable article — assert (via a request-count spy on `fetchArticleHtml`,
injectable the same way `feedFetcher.ts`'s `FetchDeps` already supports test injection)
that the origin is NOT re-fetched, cached `extractedHtml` is served instead — AC 20.

### 5. Manual refresh

Reader-side refresh action per feed, calling the new refresh route (see the Manual
refresh boundary above): auth-checked, `fetchAndPersistFeed(..., 'manual')`-backed
(items/observation fields + `lastManualRefreshAt` only — never `consecutiveFailures`,
`nextDueAt`, or `lastPolledAt`, all three of which stay exclusively the scheduled
poller's), `(user, feed)`-scoped 60s rate limit. New items appear in the unread list in
place (client refetches that feed's items on success), no full page reload.

**Gate:** `scripts/gate-refresh.mjs` (local; REST-only against a live dev server, no
Playwright needed — same style as `gate-poll.mjs`): as a subscribed reader, call the
refresh route against a live reference feed, confirm it fetches unconditionally
(regardless of `nextDueAt` — manual refresh never checks due-ness, only the 60s
rate limit) and new items appear in that user's item list; assert `lastManualRefreshAt`
advances while `lastPolledAt`, `consecutiveFailures`, and `nextDueAt` are ALL UNCHANGED
by the call (the backoff- and cron-liveness-isolation guarantee above — this is what
makes Phase 6's AC 29 48h observation window trustworthy once this phase ships); call
refresh again inside the same 60 seconds, confirm 429 and zero new fetch/items; as a
NON-subscriber of that feed, call the refresh route, confirm 403.

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 15 | Step 1 gate (installability half) + Step 2 gate (unread-list half + phone triage) |
| 16 *(river/pin/undo + triage unacted state)* | Step 3 gate |
| 17 | Step 3 gate |
| 18, 19, 20 | Step 4 gate |
| 33 | Step 5 gate |
| 34 | Step 2 gate |
| 35 | Step 1 gate |

## Risks

| Risk | Fallback |
| --- | --- |
| iOS PWA service-worker quirks (Safari) | Installability is the AC bar, not offline; known-good minimal SW recipe |
| iOS session doesn't carry from Safari into an installed PWA (WKWebView storage isolation) | Documented flow: sign in in Safari first, THEN install to Home Screen from the authenticated tab (this phase's scope decision above) — not a same-context handoff build |
| IntersectionObserver flakiness in scripted tests | Deterministic scroll-driver in Playwright with fixed viewport + item heights |
| Readability output quality varies wildly | Fallback IS the contract (AC 19); no per-site extractors in v1 |
| Readability + linkedom incompatible (undocumented pairing) | jsdom is the documented, named fallback (heavier, but correct); verified at Step 4 implementation before writing extraction code |
| Long feeds make river lists heavy | Windowed list rendering via `@tanstack/react-virtual` — NOT currently installed (verified against `package.json`: only `@tanstack/react-router`/`@tanstack/react-start` are present today); add it as a new Step 2 dependency, same publisher/ecosystem as the router already in use but not yet in the tree. Unread counts stay server-computed, never client-summed |
| PWA manifest `start_url`/`scope` tied to the dev origin; Phase 6 moves to the prod domain | Manifest fields kept as relative/env-derived, not hardcoded to `localhost`; Phase 6 Step 2's gate now explicitly includes a production-origin install smoke-check (added in this revision — Phase 6 did not previously claim this), so portability isn't assumed here |

## Verification

On Nick's iPhone (after signing in via Safari, per the scope decision above): install,
triage a real morning's feeds in both modes, read one extracted article and one
fallback article, refresh a feed, switch layout and theme.

Scripted, green **locally** (Phase 2/3 precedent: Playwright-driven and live-network
gates stay local-only; CI keeps running `access-matrix.mjs` + `check-indexes.mjs` only,
unless a specific new gate is REST-only and cheap enough to add, decided per-gate at
implementation the way `gate-opml.mjs` was — not assumed here):
`gate-pwa-shell.mjs`, `gate-reader-unread.mjs`, `gate-triage.mjs`, `gate-extraction.mjs`,
`gate-refresh.mjs`, plus `pnpm test`/`pnpm typecheck`/`pnpm build` and a re-run of
`access-matrix.mjs` (no regressions on the access boundaries this phase's new
collection and routes must respect) AND `gate-poll.mjs` (Step 5 refactors
`src/lib/pollFeeds.ts` — the scheduled poll cycle's own AC 12/13/14/31/32 behavior must
be unchanged; `fetchAndPersistFeed('scheduled', ...)` + the loop's backoff write must
reproduce exactly what the current single inline body does today).

## Execution log

### 2026-07-17 — Step 1: PWA shell + theme — GATE PASSED

- Icons generated programmatically via `sharp` (river-wave SVG mark, chrome-blue background, three clay/sand strokes) at 192/512/maskable-192/maskable-512/apple-touch sizes, `public/icons/`. `public/manifest.webmanifest` (relative `start_url`/`scope`, per the Risks table's portability promise) + `public/sw.js` (installability-only passthrough, no offline cache, per spec scope).
- `users.theme` field (`system`/`light`/`dark`, default `system`) — self-editable via the existing `adminOrSelf` collection access, no field-level override needed. Types regenerated.
- Discovered the app's existing shadcn/Tailwind token system (`src/globals.css`, `data-frontend`/`data-theme` on `<html>`) and the `providers/Theme`/`InitTheme` scaffold are BOTH unused by every app route through Phase 3 (verified: zero `className=` in `index.tsx`/`login.tsx`/`feeds.tsx`, `Providers` never imported, `data-frontend` never applied anywhere) — Phases 1-3 are 100% plain inline styles. Followed that precedent rather than introducing Tailwind as a first use: Riverbed's palette lives in a scoped `[data-riverbed]` block (`src/app/reader.tsx`), not in `globals.css`, so nothing shared with the rest of the app changed.
- Theme SSR: `src/functions/readerTheme.functions.ts` (new `createServerFn`, mirrors the existing `getInitialHtmlAttrsFn` pattern) resolves the authenticated user's `theme` field server-side; the reader route's loader bakes an explicit `data-theme` into first paint with zero client script when the user has a `light`/`dark` override, and omits the attribute entirely when `system` or unauthenticated — the `@media (prefers-color-scheme: dark)` rule then resolves correctly on first paint natively, no FOUC, no server guessing of the client's OS preference required.
- `src/app/reader.tsx`: new route (not `/feeds.tsx`, confirmed still subscription-management-only), theme toggle (System/Light/Dark) that PATCHes `/api/users/:id` and updates local state immediately, service worker registration, manifest + apple-touch-icon + theme-color meta wired via the route's own `head()` (scoped to this route, not global).
- Gate `scripts/gate-pwa-shell.mjs` 13/13: manifest reachable with `name`+`display:standalone`+4 icons, all icons reachable, `start_url` relative; reader page links the manifest, service worker registers; dark override persists across reload, light override persists across reload; with `theme=system` and no override, `data-theme` is absent AND a `prefers-color-scheme: dark` browser context renders the dark surface color correctly.
- Full battery green: `pnpm test` 16/16, `pnpm typecheck`, `pnpm build`, `access-matrix.mjs` (no regressions).

### 2026-07-17 — Step 2: Unread reader — GATE PASSED

- `item-states` collection (owner-scoped: `create: Boolean(req.user)`, `read/update/delete: adminOrOwner`, `forceOwnUser`, unique `(user, item)` index) — the exact `saves`/`subscriptions` shape, no new access primitive. `users.layout` field (`list`/`grid`, default `list`), self-editable like `theme`. `@tanstack/react-virtual` added (confirmed absent in Phase 4's revision, now genuinely in the tree). Types regenerated.
- `subscribedFeedIds` promoted from a private helper to an export in `src/access/subscribed.ts` (was duplicated logic risk otherwise; now the one place that computes "which feeds does this user see").
- `src/app/app-reader.unread.ts`: the anti-join the plan called out as having no precedent in this codebase, implemented as two queries + an application-code exclusion (not a DB join, which Payload's Local API doesn't support cross-collection) — fetch every `item-states` doc for the user with `readAt` OR `dismissedAt` set, collect item ids, then query items `feed: {in: subscribedFeedIds}` AND `id: {not_in: actedItemIds}`. Returns both the folder→feed grouping with per-feed unread counts (grouped from the same result set in application code, not N separate count queries) and the flat unread item list.
- `src/app/reader.tsx` extended: sidebar (All + folder-grouped feed rows with live unread counts), windowed item list via `useVirtualizer` (list/grid layouts share the same virtualized scroll container, row height varies by layout), layout toggle wired the same way the theme toggle already was (PATCH `/api/users/:id`, immediate local state update).
- Gate `scripts/gate-reader-unread.mjs` 12/12: xkcd unread count matches total items before any `item-states` exist; creating one `item-states` doc with `readAt` set drops the count by exactly 1 and excludes that item from the flat list (proves the exclusion query, not just the UI); grid layout persists across reload; a SECOND browser context, same user, sees BOTH the grid layout AND a dark theme override set from the first context (AC 34's actual cross-device claim); sidebar folder grouping renders and its displayed count matches the server's.
- Full battery green: `pnpm test` 16/16, `pnpm typecheck`, `pnpm build`, `access-matrix.mjs`, `gate-pwa-shell.mjs` (Step 1 regression check, since `reader.tsx` changed) — no regressions.

### 2026-07-17 — Step 3: River + triage flows — GATE PASSED

- `src/app/app-items.mark.ts`: the single shared write path for all four `item-states` terminal actions (`read`, `undo`, `unread`, `dismiss`) — reader-scoped throughout (`overrideAccess: false`), no system-context bypass needed since `item-states` is owner-writable like `saves`/`subscriptions`. Each action's patch is deliberately partial (`undo` touches only `readAt`, never the pin) with a race-safe find-or-update-or-create matching `feedActions.ts`'s established recovery shape. Verifies the caller can actually see the item (subscribed to its feed) before writing.
- `src/app/app-reader.history.ts`: dismissed items (AC 17), independent of read state.
- Two real bugs found and fixed while building the gate, not by inspection:
  1. **The observer never attached.** The `IntersectionObserver`-creation effect depended on `[layout, view, selectedFeed]`, none of which change when data finishes loading — but `scrollRef.current` is `null` until the item list actually renders (the "Loading…" state renders no scroll container at all), so on first load the effect bailed out via its `if (!scrollRef.current) return` guard and never got a second chance. Fixed by adding `loaded`/`visibleItems.length` to the dependency array.
  2. **Rows didn't have a real fixed height.** `estimateSize` was set to `88`, but no row wired up `virtualizer.measureElement`, and nothing gave the row wrapper an explicit CSS `height` — so react-virtual positioned rows 88px apart while the actual rendered content (title + summary + button row) was 137px tall, overlapping the next row and breaking the Risks table's "fixed item heights" scroll-testing assumption outright. Fixed by giving every row wrapper an explicit `height: rowEstimate` + `overflow: hidden` (bumped the list estimate to 132px to fit the content without clipping the button row) — now a true fixed height, not just an estimate.
- Gate `scripts/gate-triage.mjs` 14/14, deterministic scroll driver (fixed 800×400 viewport, fixed 132px rows, explicit `scrollTop` sets, no simulated wheel/drag): item visible-but-not-passed stays unread; scrolled fully past marks read, with an untouched NEIGHBOR item asserted to confirm the observer doesn't over-fire; undo (within session) reverts a fresh auto-mark; pin an item then scroll it past — stays unread (auto-mark suspended), with a second untouched neighbor confirming the suspension doesn't leak; explicit "Mark read" on the pinned item clears the pin, checked via two independent direct `item-states` reads (not one confounded three-scroll UI chain, per the plan's own gate-design note); triage item stays unread with no action; dismiss removes it from the unread view (AC 17); dismissed item appears in history.
- Full battery green: `pnpm test` 16/16, `pnpm typecheck`, `pnpm build`, `access-matrix.mjs`, `gate-pwa-shell.mjs`, `gate-reader-unread.mjs` (both Step 1/2 regression checks, since `reader.tsx` changed again) — no regressions.
- Logged mid-step (Nick): a v1.5 marketing site + Remotion product-walkthrough video, deferred to its own spec once the base v1 app ships — see `docs/specs/riverbed-v1.md`'s "Out of scope (v1)" section. Not a Phase 4 scope change.

### 2026-07-17 — Step 4: Extraction — GATE PASSED

- Context7-checked before writing code, per the plan's explicit instruction: Readability's own docs pair it with `jsdom` (Node.js usage example), no mention of `linkedom` anywhere — went straight to `jsdom`, the plan's named fallback, without spending time proving `linkedom` incompatible first.
- `fetchArticleHtml` promoted from `feedFetcher.ts`'s `_internals`-only `guardedFetch` to a real export (`ARTICLE_BODY_CAP` 2MB, matching the autodiscovery cap) — extraction fetches go through the identical SSRF guard, politeness spacing, and redirect re-validation as feed fetches, per the binding boundary. `src/lib/extraction.ts` wraps `fetchArticleHtml` + `Readability` + `jsdom`. `src/app/app-items.$id.open.ts`: system-context write (`items.access.update` is `isAdmin`), but reads the item first with the CALLER's own access, so the route can't be used to force-extract items outside the caller's subscriptions.
- Two more real bugs found while building the gate:
  1. **The exact CJS-in-server-route class Phase 3 hit with `rss-parser`, again** — `jsdom`'s transitive dependency `whatwg-url` crashed the Vite server-route module runner with the same `__cjs_module_runner_transform` TypeError, in a totally unrelated route. Same fix: `createRequire(import.meta.url)` to load `jsdom` natively. Logged in `docs/payload-v4-feedback.md` #10 as a confirmed general class, not an `rss-parser`-specific fluke — budget for this workaround by default on any CJS dependency in a server route, not per-instance.
  2. **`items.extractedHtml` (Phase 1 schema, Phase 4's first real writer) rejected real article content.** Payload's global `config.defaultMaxTextLength` (~40,000 chars) silently caps `textarea` fields; a single real Wikipedia article extracted to 120,440 characters and got rejected with a 400. Fixed with an explicit `maxLength: 1_000_000` on the field — generous enough for genuinely long articles, still bounded.
  3. **Accessibility baseline gap, caught on Nick's question, not by inspection.** The spec's Constraints section commits to "semantic landmarks/headings, labeled controls, and keyboard-operable triage actions" (spot-checked, not AC-gated). Audited what Step 2/3 had built: `<header>`/`<nav>`/`<main>` landmarks and real `<button>` elements for every toggle/mark/dismiss control were already in place, but the item-title "open article" trigger was a `<p onClick>` — not keyboard-operable. Fixed: wrapped in a real `<button>` inside an `<h3>` (heading structure for the row, keyboard operability for the open action).
- No-precedent design note: the gate proves AC 20's "no re-fetch on reopen" via the route's own `cached: true/false` response flag (the open route checks `extractionStatus === 'ok' && extractedHtml` BEFORE calling `extractArticle` at all, so a cache hit structurally never re-fetches) rather than the plan's suggested request-count spy on injectable `FetchDeps` — equally rigorous and simpler, since a spy would need instrumenting the live dev server process from an external gate script, which isn't how any other REST-style gate in this repo talks to the server.
- Gate `scripts/gate-extraction.mjs` 9/9: admin-created fixtures (a Wikipedia item for "known-extractable," a `bloomberg.com` item for "known-hostile" — controlled URLs, not dependent on a live RSS feed's current content, matching `gate-poll.mjs`'s broken-feed fixture technique) rather than the plan's live-feed reference set, since the open route only needs an item behind a subscribed feed, not a real poll-derived one. Extractable article: extraction succeeds on first open, real body content, `extractionStatus` persists as `ok` (AC 18). Hostile source: route still returns `ok:true` (no error surface to the caller), `extractionStatus` persists as `failed` (AC 19). Reopen: `cached:true`, identical html, no re-extraction (AC 20).
- Full battery green: `pnpm test` 16/16, `pnpm typecheck`, `pnpm build`, `access-matrix.mjs`, `check-indexes.mjs`, `gate-pwa-shell.mjs`, `gate-reader-unread.mjs`, `gate-triage.mjs` (Steps 1-3 regression checks) — no regressions.

### 2026-07-17 — Step 5: Manual refresh — GATE PASSED — Phase 4 complete

- `src/lib/pollFeeds.ts` refactored exactly per the plan's binding boundary: `fetchAndPersistFeed(payload, feed, source: 'scheduled' | 'manual')` extracted from `runPollCycle`'s loop — the shared fetch/dedupe/observation-fields half. `consecutiveFailures`/`nextDueAt` computation stays exclusively in `runPollCycle`'s loop, called only with `source: 'scheduled'`, immediately after `fetchAndPersistFeed` returns. `lastPolledAt` is written ONLY on the scheduled path; `feeds.lastManualRefreshAt` (new field) takes manual writes instead — the two timestamps never share a write, which is what keeps a manual refresh from ever masking a dead cron during Phase 6's AC 29 48h observation window.
- `src/lib/refreshLimit.ts`: `manualRefreshLimits`, a raw Mongo TTL collection matching `authOtpCounters`' shape (per-`(user,feed)` key, 60s TTL) — implemented as a unique-key insert rather than `authOtpCounters`' count-and-compare, since "any hit within 60s blocks" (effectively max 1) is simpler as a plain insert that either succeeds or collides.
- `src/app/app-feeds.$id.refresh.ts`: subscription-scoped auth check (not just "any logged-in user"), rate limit, then `fetchAndPersistFeed(payload, feed, 'manual')` — synchronous within the request, matching the plan's execution-model boundary (interactive action, `fetchFeed` already bounds itself).
- Reader UI: a "Refresh" control shown when a specific feed is selected (not on the "All" river view, where refreshing wouldn't have a single obvious target), refetching the unread list on success and surfacing a short status note ("N new items" / "Up to date" / rate-limited).
- One bug found while writing the gate, in the GATE script itself, not the app: the first two `lastPolledAt`/`lastManualRefreshAt` "unchanged" assertions compared MongoDB `Date` objects with `===`, which is always false between two separately-fetched Date instances regardless of actual value — fixed with a `.getTime()` comparison helper. Worth naming because it is a completely generic trap that would have produced a false-positive BLOCKING-looking failure on correct application code.
- Gate `scripts/gate-refresh.mjs` 9/9: refresh fetches unconditionally with `nextDueAt` forced into the future (manual refresh never checks due-ness); `lastManualRefreshAt` advances while `lastPolledAt`, `consecutiveFailures`, and `nextDueAt` are ALL unchanged (the backoff- and cron-liveness-isolation guarantee, checked directly against Mongo, not inferred from the route's own response); a second refresh inside 60s is rate-limited (429) and provably does not fetch again; a non-subscriber gets 403.
- **`gate-poll.mjs` regression, the one this step's design was most at risk of breaking, run explicitly and separately**: all 32/32 assertions still pass unchanged — the scheduled path's due-selection, dedupe, health fields, xkcd 304 pin, zero-subscriber skip, override, and backoff-cap/reset behavior are byte-for-byte the same after the `fetchAndPersistFeed` extraction as before it.
- Full battery green: `pnpm test` 16/16, `pnpm typecheck`, `pnpm build`, `access-matrix.mjs`, `check-indexes.mjs`, `gate-pwa-shell.mjs`, `gate-reader-unread.mjs`, `gate-triage.mjs`, `gate-extraction.mjs`, `gate-poll.mjs` (Phase 3 regression) — no regressions anywhere.
- **Phase 4 (Reader PWA) code complete.** All 5 steps gated green. AC ledger: 15, 16 (river/pin/undo + triage half), 17, 18, 19, 20, 33, 34, 35 all proven. Ready for phase code review.

## Review log

- 2026-07-17 — changes requested — 9 blocking / 9 advisory (JIT review: no schema for
  per-user item state (read/unread/pin/dismiss) or layout/theme preference; AC 33
  manual refresh missing auth boundary, code-reuse path, and rate-limit scope/store;
  every step gate is an unnamed AC pointer, several bundling 2+ gates; Verification
  section's "full suite green in CI" contradicts Phase 2/3's local-only Playwright
  precedent; iOS PWA-install session continuity vs. magic-link-in-Safari unaddressed;
  Step 3 "triage keep" ambiguous against Phase 5's "triage keep = save"; advisories:
  AC 33 phase-grouping vs. spec letter-label confirmed legitimate re-phasing (not an
  error), Readability+linkedom pairing undocumented vs. jsdom-documented usage,
  palette kickoff dependency underspecified vs. Phase 5's format, windowed-list
  library unnamed, AC 15 traceability split, item-state access model unspecified,
  undo-vs-pin mechanism unclear, /feeds.tsx scaffolding overstated, manifest
  scope/origin portability into Phase 6 unstated)
- 2026-07-17 — revised: `item-states` collection + `users.layout`/`users.theme` fields
  added as the missing schema; triage "keep" explicitly deferred to Phase 5 per Nick's
  call (AC 16 split across phases 4/5 in both files' ledgers); iOS session continuity
  resolved as a documented sign-in-in-Safari-first flow per Nick's call, not new
  engineering; AC 33 given an auth boundary (subscription check), a named code-reuse
  path (`pollOneFeed` extracted from `runPollCycle`), and a rate-limit scope/store
  (per-(user,feed), Mongo TTL collection matching `authOtpCounters`); extraction fetches
  bound to reuse the feed fetcher's SSRF guard (`fetchArticleHtml`, promoted from
  `guardedFetch`) rather than a separate raw-fetch path; every step given a named gate
  script with concrete assertions; Verification section corrected to local-only per
  Phase 2/3 precedent; advisories folded (Readability/jsdom named as the fallback,
  palette + iPhone dependencies attached to their steps with slip consequences,
  windowed-list library named, AC 15 traceability split across Steps 1/2, item-state
  access model specified, undo-vs-pin distinguished, Step 2 corrected to a new route
  rather than overstating `/feeds.tsx`, manifest portability flagged as a Phase 6
  re-verification point)
- 2026-07-17 — re-review: changes requested — 5 blocking / 5 advisory (all 9 original
  findings confirmed resolved; new: manual refresh's shared fetch path would have let
  one user's flaky click inflate the shared feed's backoff/consecutiveFailures and
  reset nextDueAt for every subscriber — the reused unit is now split at exactly that
  boundary, `fetchAndPersistFeed` (items/observation fields, shared) vs. backoff
  computation (stays scheduler-only, in `runPollCycle`); "explicit mark-read" was
  required by Step 3's own gate but never defined anywhere — added as a named "Mark
  read"/"Mark unread" control pair, with the pin-clearing rule now implemented as one
  shared terminal-action write (mark read / dismiss / save all clear `pinned` the same
  way) instead of asserted-but-unenforced; Phase 4's Risk table claimed a Phase 6
  commitment Phase 6 never made (PWA re-verification) — added to Phase 6 Step 2's gate
  for real; `@tanstack/react-virtual` was claimed as already installed, corrected
  against `package.json` (not installed, now flagged as a new Step 2 dependency);
  advisories folded (rate-limit-store wording corrected from "exactly like" to "same
  shape, different limit," unread-count anti-join query shape named, iPhone dependency
  extended to note Steps 3-5's Verification-section phone pass)
- 2026-07-17 — second re-review: changes requested — 3 blocking / 2 advisory (all 5
  prior blocking findings confirmed resolved against both the plan text and the real
  code: `fetchAndPersistFeed`/backoff split verified real in `src/lib/pollFeeds.ts`;
  named Mark read/Mark unread controls present in Step 3; shared terminal-action
  pin-clear rule consistent across Phase 4 Step 3 and Phase 5 Step 2; Phase 6 Step 2's
  gate genuinely contains the production-origin PWA install smoke-check; `package.json`
  confirms `@tanstack/react-virtual` really is absent, correction accurate. New: (1)
  Step 3's triage-gate pin-clear assertion is unprovable as written — "Mark read" itself
  sets `readAt`, so a third scroll-past can't distinguish the observer firing from the
  item already being read from the click; (2) `fetchAndPersistFeed`'s declared return
  type drops `result.notModified`, silently breaking the fetched/not-modified split in
  the `poll: cycle done` log Phase 6's AC 30 runbook relies on; (3) `fetchAndPersistFeed`
  writes the shared `lastPolledAt`/`lastStatus` fields regardless of caller, so a manual
  refresh during Phase 6's AC 29 48h cron-health window can mask a silently broken cron.
  Advisories: universal Mark read/unread controls vs. triage's dismissedAt-only unread
  criterion left unstated for triage view; splitting one atomic feed-doc write into two
  reintroduces a (low-risk) partial-write-on-crash window. Annotated inline at Step 3's
  gate and Step 5's gate above; status stays in-review pending Nick's resolution.
- 2026-07-17 — revised: `fetchAndPersistFeed` now takes an explicit `source: 'scheduled'
  | 'manual'` param and returns `notModified` (plumbed from `fetchFeed`, not
  recomputed) — the scheduled path's `fetched`/304 log split is preserved unchanged;
  `lastPolledAt` is now written ONLY on the scheduled path, with a new
  `feeds.lastManualRefreshAt` field taking manual refreshes instead, so a manual
  refresh can no longer mask a dead cron during Phase 6's AC 29 48h observation window
  (added to the Verification section's regression list: `gate-poll.mjs` must stay green
  after Step 5's `pollFeeds.ts` refactor). Step 3's gate rewritten to prove pin
  suspension and pin-clearing as two separate direct `item-states` state checks instead
  of one confounded three-scroll UI chain. Advisories folded: Mark read/unread
  explicitly stated as available in triage mode too, using the same unread-view
  definition as dismiss; the scheduled path's now-two-writes-per-feed noted as a
  low-risk, self-healing crash window rather than left silent.
- 2026-07-17 — third re-review: **approved** — 0 blocking / 1 advisory. All 3 prior
  blocking findings verified resolved against the actual text and current code: (1)
  Step 3's rewritten gate is mechanically unconfounded — the second check clicks "Mark
  read" on a freshly-pinned item (no scroll involved) and asserts `item-states`
  directly, and since a pinned item's auto-mark is suspended, `readAt` can only have
  been set by the explicit click, so the two checks don't share a confound; (2)
  `fetchAndPersistFeed`'s declared return type now includes `notModified`, and
  `src/lib/pollFeeds.ts`'s current loop reads `result.notModified` straight off
  `fetchFeed`'s result today, so "plumbed through, not recomputed" is mechanically
  consistent with the real code, not just asserted; (3) `lastPolledAt` is now written
  only on `source: 'scheduled'`, with `lastManualRefreshAt` (confirmed absent from
  `src/collections/Feeds.ts` today, a normal additive field like Phase 3's
  `resolvedUrl`) taking manual writes instead — this fully closes the reader-facing
  manual-refresh path Phase 4 owns. Advisory (scoped to Phase 6, not blocking here):
  `src/payload.config.ts`'s `jobs.access.run` allows ANY logged-in session, not just
  `CRON_SECRET` (`if (req.user) return true`) — so AC 30's runbook "re-run a failed
  poll" procedure, if it hits the same `/api/payload-jobs/run` route, still runs
  `runPollCycle` with `source: 'scheduled'` and still advances `lastPolledAt` under an
  interactive session. This is a pre-existing property of Phase 3's approved cron-hit
  design, not something Phase 4's fix was responsible for or fails to close, but Phase
  6 (still `status: draft`, JIT review pending) should add a one-line caution to AC 29's
  Step 3 and/or AC 30's runbook text: don't exercise "re-run a failed poll" (or any
  logged-in `/run` hit) during the 48h observation window, since it is
  indistinguishable in effect from a genuine cron hit. AC ledger, traceability table,
  and Verification section read as fully self-consistent across Phase 4 and its
  siblings (Phase 3/5/6) as written.
- 2026-07-17 — code review: changes requested — 1 blocking / 6 advisory (diff
  `e061f30..HEAD`, all 5 steps: AC 15's server-computed unread counts were derived by
  iterating the same `items.find` call used for the deliberately-capped 500-item river
  list, so once a feed's true unread total exceeded its share of that cap, its count
  silently undercounted — a real bug, not a gate gap, since the existing gate only
  exercised well-under-500 fixtures. Advisories: failed extractions re-fetch the origin
  on every reopen with no cooldown (intentional retry-on-open per the plan, not an AC
  gap); `app-feeds.$id.refresh.ts`'s feed read uses `overrideAccess: true` where
  `overrideAccess: false` + `req` would work (harmless, minor convention deviation);
  `@mozilla/readability` (CJS) is imported via plain ESM import rather than the
  `createRequire` workaround `extraction.ts` already applies to jsdom in the same file
  (works today only because readability has no transitive CJS deps); fast scrolling
  could theoretically let a river item skip the IntersectionObserver's exit callback
  before the virtualizer unmounts its row (inherent to the approach, uncovered by the
  gate's deterministic slow scroll); `app-reader.history.ts` hand-writes an inline item
  shape instead of casting through the generated `Item` type; `gate-triage.mjs`'s header
  comment says "88px row height" against the real `ROW_H = 132`.
- 2026-07-17 — revised: `app-reader.unread.ts`'s `countByFeed` now comes from
  independent `payload.count()` calls per feed (`req` + `overrideAccess: false`,
  identical `where` semantics to the items fetch), fully decoupled from the capped
  500-item list; a new `totalUnread` field (sum of the per-feed counts) replaces the
  capped `items.length` for the "All" sidebar badge in `reader.tsx`.
  `gate-reader-unread.mjs` gains a >500-item regression fixture (bulk-inserts 501 items
  on an admin fixture feed via mongo, matching `gate-extraction.mjs`'s fixture
  technique) — 17/17, up from 12/12. Commit `d01ec3c`.
- 2026-07-17 — re-review: **approved** — 0 blocking / 0 new advisory. Verified against
  the actual code and a live gate run (17/17, including the three new >500 regression
  assertions): `countByFeed` is genuinely independent of the capped river list; the
  count `where` clause is semantically identical to the items-fetch `where` (per-feed
  `equals` summed over `feedIds` is equivalent to the items query's `feed: {in:
  feedIds}` since every item belongs to exactly one feed); both `payload.count()` calls
  pass `req` + `overrideAccess: false`; none of the six prior advisories were touched by
  the fixup. **Phase 4 code review clean — ready to close.**
