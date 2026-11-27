---
title: Riverbed v1.5 — Phase 3: Ephemeral demo
status: approved
spec: ../specs/riverbed-v1-5-showcase.md
phase: 3
asana: 1216672852234003
created: 2026-07-17
updated: 2026-07-17
---

# Phase 3 — Ephemeral demo

A logged-out `/demo` that runs the reader UI against in-browser fixture data: real look
and flows, zero accounts, zero server writes. Establishes the shared fixture module the
Phase 4 video also consumes.

## AC ledger

- **Closes:** AC 9, 10
- **Open after this phase:** AC 11–16 (Phase 4: 11–13; Phase 5: 14–16)
- Note: AC 11 (one fixture module used by BOTH demo and video) is created here but closed
  in Phase 4, where the second consumer exists and "both import the same module" becomes
  verifiable. This phase builds the module and makes the demo its first consumer.

## Demo implementation seam — DECIDED: thin replica, not reader.tsx reuse

The spec left this as the plan's call ("the seam choice is the plan's call," owner:
engineering, create-plan). A prior draft of this plan deferred the decision further, to
implementation time — a JIT review caught that the evidence to decide it is already fully
inspectable, and deferring risked an implementer burning real time attempting a "one seam"
reuse the codebase's actual shape already rules out. Decided now:

`grep -n "fetch(" src/app/reader.tsx` returns **15 independent call sites** (`refreshFeed`,
`loadUnread`, `loadHistory`, the mount effect's `/api/users/me` check, `setPasskeyPromptFlag`,
`loadSettings` ×2, `createToken`, `revokeToken`, `saveTemplate`, `setTheme`, `setLayoutPref`,
`mark`, `doSave`, `openArticle`), each inline in its own handler — there is no single
shared data-access function they route through. Reuse would ALSO require: overriding
`reader.tsx`'s route `loader` (`getReaderThemeFn`, a `createServerFn` that imports the real
`payload` runtime and does a live DB auth check on every load — a server-side Payload
coupling, not a fetch call, and a direct contradiction of "zero accounts, zero server
writes"); intercepting a hard `window.location.href = '/login'` redirect that fires on
mount for any logged-out visitor; and stripping three UI sections that have no place in a
public demo — the Settings panel (real API token + capture-template management, a
*different* endpoint family, `/api/api-tokens` and `/api/capture-templates`, from the
`/app-*` routes below), the Refresh button (hits real feed-polling machinery), and the
passkey enrollment prompt/banner (a third network mechanism, `authClient.passkey.*`).

**Decision: a thin, demo-only replica** — a new component covering exactly the five flows
AC 9 names (unread list, river auto-mark+undo, triage keep/dismiss, article view,
save-with-why), sharing `reader.tsx`'s visual language (the `[data-riverbed]` CSS custom
properties are already isolated and portable) but zero runtime code paths: no shared
component, no shared data-access function, nothing to stub. This is objectively less work
and less risk than reuse, including risk to already-shipped v1 `reader.tsx` from
introducing a "clean seam" refactor to accommodate it.

## Steps

### 1. Shared fixture module + demo types

Create `src/fixtures/demoData.ts` — **pure data + types only**, zero imports from server
code or Payload runtime (it must be consumable by the Phase 4 Remotion bundler, which runs
its own webpack). Contents: preloaded folders, feeds, and items, each item carrying a
stored article body (so the article view renders without any live fetch). Include one
river-mode feed and one triage-mode feed so both flows are demoable. Exports its own type
definitions (`DemoItem`, `DemoFolder`, `DemoFeed`, etc.) — deliberately NOT importing
`reader.tsx`'s inline, unexported `UnreadItem`/`FolderRow`/etc. types, since the replica
decision above means the demo has no reason to share `reader.tsx`'s runtime shapes, only its
visual language.

**Gate:** `pnpm typecheck` clean; `scripts/gate-demo-fixture.mjs` asserts
`src/fixtures/demoData.ts` exports the folders/feeds/items shape and has no server/Payload
imports (import-graph/grep check), so it is video-consumable.

### 2. `/demo` route — a thin replica, with the full flow (AC 9)

`src/app/demo.tsx` (`/demo`), logged-out, no server loader (a plain client component — no
`getReaderThemeFn`-style Payload coupling), renders a demo-only reader replica against the
fixture, with all mutations (mark-read, save, dismiss) resolved as **ordinary React state
scoped to this route component** (no external store needed — this is also what makes "state
resets on reload" free, per AC 10, since a fresh page load re-initializes the component from
the fixture):

- unread list grouped by folder/feed;
- river-mode scroll auto-mark-read with undo — undo reverses a specific auto-mark using the
  same client-only bookkeeping shape `reader.tsx`'s `justMarked` set already uses, purely
  against local state, no server round trip;
- triage-mode keep/dismiss;
- opening an item shows the article view rendered from the fixture's stored body (no live
  fetch of the origin URL);
- save-with-why: requires a why-line, then shows the markdown capture rendered through the
  **v1 default capture template** (`renderBody(DEFAULT_BODY_TEMPLATE, …)` from
  `src/lib/captureTemplate.ts` + `src/collections/CaptureTemplates.ts` — confirmed
  browser-bundle-safe TODAY: `renderBody` is pure, and its import chain (`DEFAULT_BODY_TEMPLATE`
  from `CaptureTemplates.ts`, which imports `adminOrOwner`/`forceOwnUser` from
  `access/roles.ts`/`hooks/tenantOwnership.ts`) DOES already reference `'payload'` in all
  three files — `import type { CollectionConfig } from 'payload'`,
  `import type { Access, PayloadRequest } from 'payload'`,
  `import type { CollectionBeforeValidateHook } from 'payload'` — but every one is a
  TYPE-ONLY import (`import type`), erased entirely at build time, so nothing from the
  real `payload` runtime package ends up in the browser bundle. The purity risk isn't
  "these files reference payload at all" (they already do, safely) — it's that a future
  edit to any of the three could add a VALUE import from `'payload'` (dropping the
  `type` keyword, or importing a runtime helper alongside a type), which would break
  browser-bundle-safety silently. Verify this stays true, not that no `'payload'`
  reference exists), computed client-side from the fixture item + typed why-line.

**Gate:** `scripts/gate-demo.mjs` (Playwright, no session) walks each flow and diffs the
shown capture against a **golden expected output that is a HAND-AUTHORED LITERAL MARKDOWN
STRING**, built from LITERAL, HARDCODED vars (title/url/source/published/why chosen by the
plan/gate author directly, not extracted programmatically from the fixture object by any
code the demo also runs) for one named fixture item. This is a stronger bar than "not
re-rendered by the demo's own code" (a prior draft's wording) — if the golden fixture were
generated by calling `renderBody(DEFAULT_BODY_TEMPLATE, vars)` with `vars` extracted via the
same helper the demo uses, the gate would only prove `renderBody` is deterministic (trivially
true), not that the demo correctly reads the fixture item's fields or threads the typed
why-line through. This exact failure class already happened once in this repo — code review
found "one tautological test assertion in `feedFetcher.test.ts`" (Phase 3 v1, see that
phase's review log) — naming the requirement precisely here is meant to prevent a repeat.
The gate also checks `src/lib/captureTemplate.ts`'s full import chain
(`CaptureTemplates.ts`, `access/roles.ts`, `hooks/tenantOwnership.ts`) for a VALUE import
from `'payload'` — **NOT any textual match on `from 'payload'`**, since all three files
already, correctly, contain `import type { ... } from 'payload'` today (type-only,
erased at build time — see the note above). A naive `grep "from 'payload'"` would match
those existing `import type` lines and fail on day one before any code changes; the check
must specifically exclude lines starting with `import type` (e.g. `grep "from 'payload'"
<file> | grep -v "^import type"` per file, asserting zero matches) so it actually
verifies "no VALUE import," the thing that would genuinely break browser-bundle-safety,
not "no reference to the string `payload` at all."

### 3. Stateless + clearly labeled (AC 10)

- A full demo walkthrough issues **zero mutating requests to the app backend** — filtered by
  **method (POST/PATCH/DELETE) + path prefix (`/app-*`, `/api/*`)**, explicitly excluding
  known dev/static traffic (`/@vite/client`, `/__vite_*`, font/image assets). "Origin" is
  NOT the right filter axis (a prior draft's wording, inherited from the spec's own
  imprecision): every real backend route in this app is a same-origin relative path in both
  dev and prod, so an origin-based filter would either catch nothing to exclude or vacuously
  pass regardless of real mutations.
- state resets on reload (free, given Step 2's plain-React-state design — no explicit reset
  logic needed);
- a persistent demo banner names it as sample data and carries a waitlist CTA linking to
  the homepage (`/`). **Unconfirmed, verify at implementation:** whether `/#waitlist`
  resolves to the homepage's `waitlistCta` block specifically — neither Phase 1 nor
  Phase 2 established an anchor id on that block, so `/` alone (no fragment) is the safe
  default unless an anchor is added as part of this step. **Banner copy needs the same
  lightweight sign-off Phase 2 established for marketing copy** (placeholder-labeled if
  approval is pending,
  Nick's real sign-off tracked as an explicit open item, never fabricated as done) — lower
  stakes than homepage copy, but still public-facing text this phase ships.

(OpenPanel is not integrated until Phase 5, so there are no analytics beacons to exclude
yet; the AC 10 assertion's method+path filter stays correct once `demo_start`/`demo_save`
beacons are added in Phase 5, since those are a different path prefix entirely.)

**Gate:** `scripts/gate-demo.mjs` (same script, statelessness section): the network log
filtered by method + path prefix (not origin) shows zero POST/PATCH/DELETE to `/app-*` or
`/api/*` across the full walkthrough; reload resets state; the demo banner is present with
its waitlist CTA; Nick's sign-off on the banner copy recorded (or explicitly left open, per
the dependency note above — not fabricated).

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 9 | Step 2 gate (each flow walked no-session + golden-oracle capture diff, golden fixture hand-authored + independent of `renderBody`'s own vars-extraction); Step 1 gate (article body from fixture, no live fetch) |
| 10 | Step 3 gate (no app-backend mutations — method + path-prefix filtered, not origin — reload reset, banner present, banner copy sign-off tracked) |

## Risks

| Risk | Fallback |
| --- | --- |
| Fixture module accidentally imports server/Payload code, breaking the Phase 4 Remotion bundle | Step 1 gate's import-graph check fails on any server import; keep the module pure data + types |
| Golden capture oracle drifts from the real v1 default template, OR the golden fixture is accidentally generated via the same `renderBody`+vars-extraction path the demo uses (tautological, proves nothing) | Golden fixture is a hand-authored literal markdown string from hardcoded vars, independent of any code the demo runs; if the v1 default template changes, regenerate the golden fixture by hand as part of that change |
| The replica's visual language drifts from `reader.tsx`'s real look, undermining AC 9's "real look and flows" intent | Both share the same `[data-riverbed]` CSS custom properties (already isolated, portable); a visual diff isn't gated here but is a natural check during Nick's own walkthrough of the shipped demo |
| `captureTemplate.ts`'s import chain (`CaptureTemplates.ts` → `access/roles.ts`/`hooks/tenantOwnership.ts`) picks up a real Payload runtime import in a future edit, breaking the demo's client-side rendering | Step 1's or Step 2's gate should re-verify this chain stays pure (no `payload` import) alongside the fixture module's own purity check, not just at plan-review time |

## Verification

`/demo` logged-out walks unread → river auto-mark + undo → triage keep/dismiss → article
view (from fixture) → save-with-why → rendered capture matching the golden oracle; the
walkthrough issues no app-backend mutations; reload resets; the sample-data banner + CTA
are present. `src/fixtures/demoData.ts` is pure and video-consumable. All gates green.

## Execution log

- 2026-07-17 — Step 1 (`src/fixtures/demoData.ts`) — done. Created the pure-data
  fixture module: `DemoFolder`/`DemoFeed`/`DemoItem` types (own definitions, not
  reused from reader.tsx), one folder ("Reading") holding one river-mode feed
  (`feed-river`, 4 items) and one triage-mode feed (`feed-triage`, 2 items),
  every item carrying a stored `articleBody` so the article view never needs a
  live fetch. `river-1` ("The Weekly Read", Example Weekly, published
  2026-01-15) is the named golden-oracle item Step 2's capture-diff gate will
  assert against.
  - `pnpm typecheck` — clean.
  - `node scripts/gate-demo-fixture.mjs` — all 16 assertions passed (0 imports
    in the file, exports present, river/triage modes both represented, 6 items
    each with articleBody, golden-fixture fields match).

- 2026-07-17 — Step 2 (`/demo` route) + Step 3 (statelessness + labeling) —
  done, implemented together (one component, one gate). Built
  `src/app/demo.tsx` as the decided thin replica: own copy of
  `[data-riverbed]` CSS custom properties (duplicated, not imported — zero
  shared runtime code path with reader.tsx), no server loader, no `fetch()`
  calls anywhere in the file. Covers all 5 AC 9 flows: unread list grouped by
  folder/feed; river-mode scroll auto-mark-read (`IntersectionObserver`,
  same "scrolled fully past" algorithm as reader.tsx) with undo (plain
  `justMarked`-shaped local state); triage-mode dismiss + keep-via-save;
  article view rendered straight from the fixture's stored `articleBody`
  (no fetch); save-with-why rendering the capture through
  `renderBody(DEFAULT_BODY_TEMPLATE, …)` imported directly from
  `src/lib/captureTemplate.ts`/`src/collections/CaptureTemplates.ts`, shown
  inline so a viewer can see the exact markdown that would be saved. AC 10:
  all mutations are plain `useState` scoped to the route component, so reload
  is a free reset; a persistent `data-testid="demo-banner"` names it as
  sample data with a waitlist CTA linking to `/`.
  - **Banner copy is placeholder** ("You're looking at sample data. Nothing
    here is saved or synced." / "Join the waitlist →"), following the same
    lightweight sign-off pattern Phase 2 established — Nick's real sign-off
    is an **open item**, not fabricated as approved.
  - Bug caught and fixed during implementation: the first version attached
    the `IntersectionObserver` only via a mount-time ref callback, which
    silently stopped observing river rows the moment the feed filter changed
    visibleItems (React reuses the DOM node by key across the filter change,
    so no remount fires, so no re-observe). Fixed by having the effect
    explicitly re-observe every currently-rendered row via
    `container.querySelectorAll('[data-item-id]')` whenever it (re)runs.
  - `pnpm typecheck` — clean.
  - `pnpm vitest run` — 30/30 passing, no regressions.
  - `node scripts/gate-demo.mjs` — all 23 assertions passed: import-chain
    purity (all 3 files, value-import check only); demo banner + waitlist CTA
    (href `/`); all 6 fixture items render; river feed isolation (4 items,
    river-1 first); scroll-driven auto-mark (river-1 marked at
    `scrollTop = ROW_H + 12`, river-2 neighbor unaffected); undo reverses
    river-1 and clears its own control; triage dismiss removes triage-1,
    leaves triage-2; article view renders fixture body text with no fetch;
    **golden-oracle capture diff matches exactly**
    (`The Weekly Read\nhttps://example.com/weekly-read\nExample Weekly -
    2026-01-15\nwhy: This is a great weekly roundup.\n`); zero
    POST/PATCH/DELETE to `/app-*` or `/api/*` across the full walkthrough;
    reload resets unread list, read state, and the prior save capture.
  - Regression: re-ran `gate-seo.mjs`, `gate-pages.mjs`, `gate-pages-render.mjs`,
    `gate-pages-relocate.mjs`, `gate-waitlist.mjs`, `gate-content.mjs` — all
    green, no interaction with the new route (sitemap already hardcoded
    `/demo` in Phase 2; robots.txt already allows it).

## Review log

- 2026-07-17 — changes requested — 3 blocking / 4 advisory (JIT review: the plan's
  central "one seam" claim was false and the evidence to know that is fully inspectable
  without writing code — `reader.tsx` has 14 independent `fetch()` call sites with no
  shared data-access function, plus a server-loader Payload coupling, a hard
  login-redirect, and three UI sections (Settings/tokens, Refresh, passkey enrollment)
  with no place in a public demo; deferring the reuse-vs-replica decision to
  implementation risked burning real time attempting an approach the codebase's shape
  already rules out, and the spec explicitly assigned this exact decision to
  create-plan, not implementation. The golden-oracle gate's wording ("not re-rendered by
  the demo's own code") left room for a tautological test — generating the golden fixture
  by calling the same `renderBody` + vars-extraction path the demo uses would only prove
  determinism, not correctness — the same failure class this repo's own v1 Phase 3 code
  review already caught once (`feedFetcher.test.ts`). AC 10's "app-backend origins"
  filter was the wrong axis — every real backend route here is same-origin in both dev
  and prod, so an origin filter either excludes nothing or vacuously passes. Advisories:
  fixture-module type-sharing with `reader.tsx`'s unexported inline types unaddressed;
  demo banner copy had no named approval step, unlike Phase 2's established pattern;
  "resolved locally against in-memory state" didn't name a mechanism.
- 2026-07-17 — revised: seam decision made now, in the plan — thin replica, not
  `reader.tsx` reuse, with the full reasoning inline (14 fetch sites, the server-loader
  coupling, the login redirect, the three out-of-place UI sections). Step 1's fixture
  module now exports its own demo-only types instead of assuming `reader.tsx`'s
  unexported ones (moot under the replica decision, folded in anyway). Step 2's gate
  rewritten: the golden fixture must be a hand-authored literal markdown string from
  hardcoded vars, independent of `renderBody`'s own vars-extraction — and the gate now
  also greps `captureTemplate.ts`'s full import chain for Payload purity, tying the
  plan's own stated risk to a concrete assertion rather than leaving it as unverified
  prose. Step 3's gate rewritten to filter by method (POST/PATCH/DELETE) + path prefix
  (`/app-*`, `/api/*`) instead of origin, with dev/static traffic explicitly excluded.
  Demo banner copy given the same lightweight Nick-sign-off pattern Phase 2 established
  (placeholder if pending, never fabricated as approved). In-memory state named
  explicitly as plain React state scoped to the route component, with undo specified as
  purely client-side bookkeeping matching `reader.tsx`'s own `justMarked` shape. Risks
  table updated to match (seam risk removed, now decided; two new risks added for the
  visual-language drift and the purity-chain fragility).
- 2026-07-17 — re-review: changes requested — 1 blocking / 2 advisory (all 3 prior
  blocking findings confirmed genuinely resolved against real code — the replica
  decision, the golden-oracle gate's hand-authored requirement, the method+path filter.
  New: the plan's own claim that `captureTemplate.ts`'s import chain had "no `payload`
  runtime import" was FALSE — all three files in the chain already contain
  `import type { ... } from 'payload'` today (type-only, erased at build, genuinely
  safe), but the plan's "one dependency away" framing implied zero connection exists,
  and the gate's own wording ("greps for a bare `from 'payload'` import") would match
  those existing type-only lines and fail on day one if implemented literally.
  Advisories: the fetch-call count was 14 where the actual, and the plan's own named
  list, total 15; the `/#waitlist` anchor target isn't confirmed to exist anywhere in
  Phase 1/2's work.)
- 2026-07-17 — revised: corrected the factual claim — the import chain already has
  type-only `'payload'` references (harmless, erased at build) and the real risk is a
  future VALUE import, not any reference at all. Gate specification corrected to check
  for a value import specifically (excluding `import type` lines), not any textual
  match on the string. Fetch count corrected to 15, matching the actual grep count and
  the plan's own named list. Waitlist CTA target softened to the homepage root (`/`),
  with the `/#waitlist` anchor explicitly flagged as unconfirmed and left for
  implementation to verify or add.
- 2026-07-17 — second re-review: **approved** — 0 blocking / 0 new advisory. Independently
  re-verified the import-chain claim against all three files' real contents (matches
  exactly); ran the gate's specified grep pattern against the real files (passes clean
  today) and against two simulated future value-import edits (both correctly caught,
  confirming the check works in both directions); confirmed the fetch count and the
  hedged waitlist-anchor language against the real repo; confirmed both round-1 Review
  log entries still accurately read "14," preserved as a historical record rather than
  retroactively corrected. **Phase 3 plan approved — ready for `/eng:implement-plan`.**

- 2026-07-17 — code review (post-implementation, diff f53751a..HEAD): 1 blocking / 3
  advisory. Blocking: `src/app/demo.tsx`'s header span rendered "Riverbed — Demo" with a
  literal em-dash, violating CLAUDE.md's no-em-dash rule for shipped UI copy (the banner
  and CTA text were already clean; only the header offended). Advisory: a dead
  `observerRef` ref left over from the reader.tsx-derived scaffolding (never read, since
  the demo re-observes via `querySelectorAll` instead of a ref-callback pattern);
  `confirmSave`'s `published` computation skips the null-guard `app-save.ts` uses,
  immaterial since `DemoItem.publishedAt` is a non-optional string on every fixture item;
  banner copy is placeholder pending Nick's sign-off (already tracked as an explicit open
  item, not a defect). Independently verified as clean: the golden-oracle capture string
  in `gate-demo.mjs` is a genuine hardcoded literal (re-derived by hand from
  `DEFAULT_BODY_TEMPLATE` + river-1's fields, matches exactly, gate never calls
  `renderBody` itself); the IntersectionObserver replica's "scrolled fully past" check is
  copied verbatim from reader.tsx and the re-observe-on-effect-rerun fix correctly covers
  every reachable state transition; zero `fetch()`/server calls and zero non-type-only
  `'payload'` imports anywhere in the diff; `demoData.ts` defines its own types, reusing
  nothing from reader.tsx.
- 2026-07-17 — fixed: header text changed to "Riverbed (Demo)" (no em-dash); removed the
  dead `observerRef`. Re-ran `pnpm typecheck` (clean), `pnpm vitest run` (30/30), and
  `node scripts/gate-demo.mjs` (23/23) — all green, no regressions from the fix.
  **Phase 3 code review clean — 0 blocking.**
