---
title: Riverbed v1.5 — Phase 2: Content, waitlist, SEO
status: approved
spec: ../specs/riverbed-v1-5-showcase.md
phase: 2
asana: 1216673093767149
created: 2026-07-17
updated: 2026-07-17
---

# Phase 2 — Content, waitlist, SEO

Fill the pages foundation with Nick-approved copy, wire the waitlist capture, and ship the
SEO/social surface. The homepage's video slot stays a poster placeholder until Phase 4.

## AC ledger

- **Closes:** AC 5, 6, 7, 8
- **Open after this phase:** AC 9–16 (Phase 3: 9–10; Phase 4: 11–13; Phase 5: 14–16)

## Client dependency (needed at Step 1)

Nick approves homepage copy, the coming-soon/paid-product wording, the privacy page, AND
the FAQ copy (Step 1 authors and gates all four together — the original note omitted FAQ,
corrected here) before Step 1's gate can sign off. Late approval blocks AC 5/7 sign-off but
not the build: Step 1 proceeds with clearly-marked placeholder copy on all four pages, kept
**published** (`_status: 'published'`, never left as `draft`) — this repo's own access
control (`src/access/marketingPages.ts`'s `canReadMarketingPage`) makes a draft page 404 to
anonymous requests, and `scripts/gate-pages-render.mjs` already gates exactly that
behavior, so a `draft`-until-approved page would fail Step 1's own gate's curl assertions
(review caught this: the mechanical checks — content present, footer links resolve,
em-dash scan — literally cannot pass against a doc anonymous requests can't see). Publishing
placeholder copy, clearly labeled as such in the copy itself, lets every mechanical part of
Step 1's gate go green now; only the "Nick's sign-off recorded" assertion stays open, and
swapping in the approved copy later is an ordinary edit-then-republish (AC 4's own
mechanism, already proven in Phase 1). If approval never lands, the phase cannot fully close (AC 5/7 require the approved copy to be
live), but nothing else in Phase 2 or later phases is blocked by it.

## Steps

### 1. Homepage + supporting page content (AC 5, 7)

Author, as `marketing-pages` documents — **published from the start**, even before Nick's
approval lands (placeholder-labeled copy, swapped for the real thing via an ordinary
edit-then-republish once approved; never left as `draft`, per the dependency note above):

- **Homepage** (`slug: home`): hero (heading/subheading + poster placeholder for the
  Phase 4 video), a product explanation drawn from the real product (feeds in,
  river/triage reading, save-with-why, captures flowing to your markdown vault), an
  explicit "coming soon, it will be a paid product" statement, a waitlist CTA block, and a
  login link for existing users.
- **Privacy** (`slug: privacy`): states what is collected (waitlist email; OpenPanel
  analytics on the site and the reader app) and how to be removed.
- **FAQ** (`slug: faq`): carries the coming-soon/pricing answer.

**Footer — binding touch points (found unlocated in review; the wrong answer already
exists in this repo).** `src/app/__root.tsx` wraps EVERY route (`/reader`, `/admin`,
`/account` included) via `withPayloadRoot(MarketingHtml)` — the footer must NOT go there,
or marketing chrome leaks onto the authenticated app. Today `src/app/$slug.tsx` and
`src/app/index.tsx` each independently render `<main><MarketingBlocks .../></main>` with no
shared wrapper between them. This step adds a new `src/components/MarketingLayout.tsx`
(footer with privacy/FAQ links, wrapping `<MarketingBlocks>`) and updates BOTH `$slug.tsx`
and `index.tsx` to render through it — the one shared touch point marketing pages actually
have, deliberately not `__root.tsx`.

No em-dashes anywhere. When the paid-product statement lands, append a dated entry to
`docs/monetization.md` (its existing format: one `## YYYY-MM-DD` H2 per entry-day, **bold
label** bullets under it; a same-day second append adds a bullet under that day's existing
heading, not a new heading).

**Gate:** `scripts/gate-content.mjs`: the three pages return published content at `/`,
`/privacy`, `/faq`; footer (via `MarketingLayout`) renders on both `/` and a `$slug` page
with working privacy/FAQ links (200 each); an em-dash scan (`grep -R "—"` over the rendered
marketing HTML) returns nothing (verified safe against HTML-entity false-negatives: Phase
1's `convertLexicalToHTMLAsync` text converter only escapes `"'&<>`, an em-dash passes
through as the literal UTF-8 character); Nick's sign-off recorded in the execution log.

### 2. Waitlist collection + submit + rate limit (AC 6)

Create `src/collections/Waitlist.ts`:

- `email` (text, required), `submittedAt` (date), `sourcePage` (text).
- **Access — public write goes through the route, not the collection's own REST API:**
  `create: () => false`, `read`/`update`/`delete`: admin only (matching every other
  collection's explicit access block — `Saves.ts`, `CaptureTemplates.ts`, `MarketingPages.ts`
  all declare `create` explicitly; an omitted access function defaults to allow-all, which
  here would let a client `POST` straight to `/api/waitlist`, bypassing the route's rate
  limit, normalization, and validation entirely — closing exactly that hole).
- **Normalization happens on write, not just on the check** — a `beforeValidate` hook
  (matching `forceOwnUser`'s pattern in `Saves.ts`/`CaptureTemplates.ts`) mutates
  `data.email` to `trim().toLowerCase()` before it's ever persisted. Naming this explicitly
  because `MarketingPages.ts`'s `slug` field already shows the trap in this same repo: its
  `validate()` computes a normalized value only to CHECK it, never mutates `value`, so the
  raw casing is what actually gets stored under `unique: true` — the same mistake here would
  silently break the AC 6 dedupe.
- unique index on `email` (now safe, since the hook guarantees only normalized values ever
  reach it).
- Registered in `payload.config.ts`; dev server restarted after (config edits don't
  hot-reload).

Public submit route (`src/app/app-waitlist.ts`), writing via `payload.create(...,
overrideAccess: true)` — the same system-context shape `app-save.ts`/`feedActions.ts` use
for writes the caller has no direct collection access to:

- rejects invalid emails with a clear message (before the DB round trip);
- **race-safe upsert, not find-then-create** — try the create; on a unique-index collision,
  re-find by the normalized email and report success without a second write. This is the
  established idiom already used in `app-save.ts`'s existing-save try/catch block ("Unique
  (user, item) race... same recovery shape as item-states/OPML find-or-create") and
  `feedActions.ts:107-118` — naming
  it explicitly because asserting only the OUTCOME ("reports success without duplicating")
  without naming the MECHANISM leaves room for a find-then-create implementation that is
  TOCTOU-racy under two near-simultaneous submits of the same email, and a purely
  sequential gate (case-variant retry, not concurrent) would never catch that;
- rate-limits 5 submissions/hour/client-IP via a COUNTING limiter — `src/lib/auth.ts`'s
  `assertOtpAllowance`/`authOtpCounters` shape (`findOneAndUpdate` with `$inc: {count: 1}`
  against a max), NOT `src/lib/refreshLimit.ts`'s pattern (a correction from the original
  draft of this step, which cited `refreshLimit.ts` — that's a single-insert "max 1 per
  window" limiter, structurally incapable of expressing "5 per hour"). The spec itself
  already names the correct reference ("the
  same Mongo TTL-index pattern as v1 auth limits") — this step now matches it.
- reads the client IP from the trusted proxy header. "Validated" `X-Forwarded-For` means:
  trust `CF-Connecting-IP` when present (the expected path — Cloudflare always sets it);
  fall back to `X-Forwarded-For`'s LAST entry only, on the assumption of exactly one
  reverse-proxy hop between Cloudflare and the app (Traefik, per this repo's known infra
  shape) — not an arbitrary hop count, and never the raw request socket IP. No
  `docs/runbook.md` exists yet (v1's own runbook is a Phase 6 deliverable, not yet built);
  document this trust boundary inline in the route's own comment for now, and fold it into
  the runbook once v1 Phase 6 creates one.

**Gate:** `scripts/gate-waitlist.mjs`: valid submit stores a row; invalid rejected;
case-variant second submit reports success and count stays 1; **two near-simultaneous
submits of the same normalized email (Promise.all, not sequential) also produce exactly one
row** (closes the race the sequential case-variant check alone can't catch); the 6th submit
within an hour (test sets the trusted header) is refused; a direct `POST /api/waitlist`
(bypassing the app route) is rejected by the collection's own `create: () => false`; admin
can list entries.

### 3. SEO/social basics (AC 8)

- Every marketing page emits a unique `<title>` + meta description + OG/Twitter tags from
  its SEO fields.
- Homepage carries a dedicated social preview image; every other marketing page inherits a
  site-wide default OG image (so any shared page unfurls with a picture, per S7).
  Dependency: the social preview image (engineering proposes from a brand asset / later a
  video frame; Nick approves).
- **`robots.txt` — a static file, `public/robots.txt`** (the same convention `public/
  manifest.webmanifest` already uses; its allow/disallow list is fixed, so a static file is
  correct here, not a gap): allow the marketing routes and `/demo`, disallow `/admin`,
  `/reader`, `/feeds`, `/account` (the Route-map authenticated routes). `/demo` is a fixed
  Route-map path string; it becomes reachable in Phase 3, and this entry is re-verified live
  in Phase 3's gate.
- **`sitemap.xml` — MUST be a dynamic server route, NOT a static file** (a static file was
  found to be a real risk in review: it would pass this step's gate once, then silently go
  stale on the very next publish/unpublish, which is exactly the drift AC 8's "exactly the
  published pages" wording exists to prevent). Add `src/app/sitemap[.]xml.ts` — the
  bracket-escape is required, not decorative: this repo's TanStack Start file router splits
  route segments on every unescaped `.`, so a plain `sitemap.xml.ts` produces a route at
  `/sitemap/xml`, not `/sitemap.xml` (confirmed against the router-generator's own
  `SPLIT_REGEX` and against this repo's real `routeTree.gen.ts`, where e.g.
  `app-feeds.$id.refresh.ts` really does become `/app-feeds/$id/refresh`; the
  `[.]`-escape convention — `routes/my-script[.]js.ts` → `/my-script.js` — is TanStack
  Router's own documented mechanism for a literal dot). Querying
  `marketing-pages` for published docs at request time (same per-request-SSR, no-caching
  posture as Phase 1's page rendering) and listing exactly those slugs plus the fixed
  `/demo` path string.

**Gate:** `scripts/gate-seo.mjs`: `curl` `robots.txt` and `sitemap.xml`, assert the
allow/disallow lists and the exact published-page + `/demo` set; publish a NEW marketing
page, re-curl `sitemap.xml`, assert it appears (proves the dynamic-not-static claim, not
just the initial set); assert each page's title + meta + OG tags in raw HTML; one
link-unfurl check on the homepage and one on a supporting page (manual/tool, recorded in the
log — this is a manual gate per the spec's dependency note).

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 5 | Step 1 gate (content present + em-dash scan + Nick sign-off) |
| 6 | Step 2 gate (submit/invalid/case-variant-dedupe/rate-limit/admin-visible) |
| 7 | Step 1 gate (privacy + FAQ pages live, footer links resolve) |
| 8 | Step 3 gate (robots/sitemap contents, per-page + fallback OG, unfurl check) |

## Risks

| Risk | Fallback |
| --- | --- |
| Trusted client-IP header not forwarded correctly through Cloudflare/Traefik → rate limit collapses or is spoofable | Gate sets the header explicitly; the trust boundary (CF-Connecting-IP primary, X-Forwarded-For last-hop fallback assuming exactly one reverse-proxy hop) is documented inline in the route's own comment now, folded into the runbook once v1 Phase 6 creates one |
| Payload-managed page copy makes reliable em-dash scanning hard (rich text nesting) | Scan the rendered HTML output, not just the lexical JSON; fail the gate on any `—`; confirmed the lexical→HTML converter never entity-encodes it away |
| OG/sitemap referencing `/demo` before it exists reads as broken | `/demo` is a fixed Route-map path; Phase 3's gate confirms it resolves; robots/sitemap carry the path string only |
| Waitlist collection left with default (allow-all) `create` access, bypassing the route's rate limit/normalization/validation entirely | `create: () => false` on the collection, gated directly (a raw `POST /api/waitlist` must be rejected) |
| Find-then-create waitlist dedupe races under two near-simultaneous submits of the same email | Try/catch-and-refind, the established idiom already used in `app-save.ts`/`feedActions.ts`; gated with an explicit concurrent-submit case, not just sequential |
| `sitemap.xml` built as a static file, going stale on the next publish/unpublish | Built as a dynamic route querying `marketing-pages` at request time, like Phase 1's page rendering; gated by publishing a new page mid-test and re-curling |

## Verification

Homepage, privacy, FAQ render with approved, em-dash-free copy and correct meta/OG;
footer links resolve; waitlist accepts, dedupes (case-insensitive), and rate-limits with
the trusted client IP; `robots.txt`/`sitemap.xml` carry the right allow/disallow and page
set; unfurl checks pass. All gates green locally and in CI.

## Execution log

- 2026-07-17 — Step 1 (Homepage + supporting page content): new `src/components/
  MarketingLayout.tsx` — the shared touch point found unlocated in review, deliberately
  NOT `__root.tsx` (confirmed to wrap `/reader`/`/admin`/`/account` too). Wired into
  BOTH `src/app/$slug.tsx` and `src/app/index.tsx`. Header carries the AC 5 login link
  (`/login`, resolves 200); footer carries privacy/FAQ links (both resolve 200).
  **Nick's copy approval is genuinely blocked on Nick — asked before touching this
  step; Nick chose "draft placeholder copy now" over supplying real copy or deferring
  Step 1.** Per the plan's own binding fallback, all three pages (`home`, `privacy`,
  `faq`) are seeded PUBLISHED (not draft — a draft would 404 to this gate's own
  anonymous curls) with copy explicitly marked `[PLACEHOLDER COPY, pending Nick's
  approval]` inline in the rendered text itself, not just in code comments. Gate
  `scripts/gate-content.mjs` (idempotent seed, matching `gate-pages-render.mjs`'s
  pattern) 12/12: all three pages return published content with no JS; footer renders
  on both the homepage and a `$slug` page with working links; login link resolves; an
  em-dash scan across all three pages' rendered HTML is clean. **The gate explicitly
  does NOT record Nick's sign-off as done** — it prints a note that content is
  placeholder and sign-off remains open, matching the plan's binding instruction not to
  fabricate approval. Regression: `pnpm typecheck` clean, `pnpm test` 30/30,
  `gate-pages-render.mjs` and `gate-pages-relocate.mjs` (Phase 1) both still green.
- 2026-07-17 — Step 2 (Waitlist collection + submit + rate limit): `src/collections/
  Waitlist.ts` — `create: () => false` (even an admin token is rejected via the
  collection's own REST API; the app route is the only path in), read/update/delete
  admin-only, a `beforeValidate` hook (`normalizeEmail`, matching `forceOwnUser`'s
  shape) mutating `data.email` on WRITE, not just checking it, closing the trap
  `MarketingPages.ts`'s slug `validate()` already shows in this repo. `src/lib/
  waitlistLimit.ts`: `assertWaitlistAllowance` — a genuine COUNTING limiter
  (`$inc`/max, matching `auth.ts`'s `authOtpCounters` shape), correcting the plan's
  original mis-citation of `refreshLimit.ts` (a 1-per-window limiter, caught in JIT
  review before this step started); `trustedClientIp` — `CF-Connecting-IP` primary,
  `X-Forwarded-For` last-hop fallback assuming exactly one reverse-proxy hop, documented
  inline per the plan's binding text. `src/app/app-waitlist.ts`: validates email format,
  rate-limits by client IP, writes via `overrideAccess: true` with the try/catch-and-
  refind idempotent-upsert idiom (matching `app-save.ts`/`feedActions.ts`). Registered
  in `payload.config.ts`, dev server restarted. `pnpm generate:types` succeeds,
  `Waitlist` confirmed in `src/payload-types.ts`. Gate `scripts/gate-waitlist.mjs`
  10/10: valid submit stores exactly one row; invalid email rejected; case-variant
  resubmit reports success with count staying 1; **two genuinely concurrent
  (`Promise.all`) submits of the same normalized email also produce exactly one row** —
  the race check the JIT review specifically demanded, closing the gap a
  sequential-only test would have missed; the 6th submission within an hour from one IP
  is refused (429); a direct `POST /api/waitlist` (bypassing the app route, even with an
  admin token) is rejected (403); admin can list entries. Regression: `pnpm typecheck`
  clean, `pnpm test` 30/30, `gate-content.mjs`, `gate-pages.mjs`, `access-matrix.mjs` all
  still green.
- 2026-07-17 — Step 3 (SEO/social basics): `src/functions/marketingPage.functions.ts`
  gains `ogImageUrl` (resolved from the page's own `ogImage` upload, falling back to a
  new site-wide `/og-default.png`) and a shared `marketingPageMeta()` helper (title,
  description, full OG + Twitter Card tag set — verified against TanStack Start's own
  documented meta shape via context7 before writing it), used by both `$slug.tsx` and
  `index.tsx`'s `head()`. **`public/og-default.png`**: no real Riverbed brand image
  exists yet (the template's `public/media/*.webp` files are all generic stock-photo
  scaffold assets — using them would violate CLAUDE.md's "template scaffold stays
  pruned" rule), so a simple placeholder (brand palette solid background + wordmark) was
  generated with `sharp` (already a dependency, no new one added) rather than left
  unbuilt or faked as a "real" asset — flagged as the same class of open item as the
  copy, added to the Asana follow-up. `public/robots.txt` — static file, matching the
  `manifest.webmanifest` precedent, fixed allow/disallow list. `src/app/
  sitemap[.]xml.ts` — dynamic route (the bracket-escape confirmed correct: the router's
  own generator rewrote the file's `createFileRoute('/sitemap[.]xml')` call to
  `createFileRoute('/sitemap.xml')` on save, proving the path resolved exactly as
  intended), queries `marketing-pages` for published docs at request time. Gate
  `scripts/gate-seo.mjs` 16/16: `robots.txt` allow/disallow list correct; sitemap lists
  the homepage, at least one supporting page, and `/demo`; **publishing a NEW page
  mid-test and re-curling shows it in the very next sitemap response**, proving dynamism
  rather than just asserting the initial state (the exact check the JIT review demanded
  after the static-file risk); homepage and a supporting page both carry a `<title>`,
  meta description, and full OG/Twitter tag set, with the default OG image confirmed as
  the fallback source; the link-unfurl check remains a manual/tool step per the plan,
  not automated. Regression: `pnpm typecheck` clean, `pnpm test` 30/30,
  `gate-pages-render.mjs`, `gate-pages-relocate.mjs`, `gate-content.mjs`,
  `gate-waitlist.mjs`, `gate-pages.mjs`, `access-matrix.mjs` all still green.

**Phase 2 (Content, waitlist, SEO) code complete.** All 3 steps gated green. AC ledger:
6, 8 fully proven; AC 5, 7 mechanically proven (content present, footer, em-dash-clean,
correct meta) but **Nick's sign-off on the real copy and the real OG image remain open
items**, tracked in the Asana follow-up filed at Step 1 — not fabricated as done
anywhere in this phase's gates or logs. Ready for phase code review.

## Review log

- 2026-07-17 — changes requested — 5 blocking / 7 advisory (JIT review: rate-limit
  pattern citation pointed at `refreshLimit.ts` (a 1-per-window limiter, structurally
  incapable of "5 per hour") when the spec itself already names the correct reference
  (`auth.ts`'s counting `authOtpCounters` pattern) — a regression from the spec, not
  just an omission; `robots.txt`/`sitemap.xml`'s static-vs-dynamic mechanism was
  unspecified, and a static `sitemap.xml` (the obvious wrong answer given
  `manifest.webmanifest`'s live static precedent) would silently go stale on every
  publish; `Waitlist.ts`'s access control never addressed `create`, defaulting to
  allow-all and letting a direct API POST bypass the route's rate limit entirely; the
  footer's "shared layout" named no actual file, and the one real shared-layout point
  (`__root.tsx`) wraps every authenticated route too — the wrong answer already exists
  in this repo; the dedupe-under-race mechanism was asserted as an outcome, not named
  as a mechanism, leaving room for a TOCTOU-racy find-then-create that a sequential-only
  gate wouldn't catch. Advisories: "validated X-Forwarded-For" underspecified and its
  runbook fallback target doesn't exist yet; the Client dependency note omitted FAQ
  copy and had no what-if-it-never-lands fallback; email normalization relies on
  route-level discipline with `MarketingPages.ts`'s slug `validate()` as a live
  cautionary example in this repo of that exact pattern failing; monetization.md
  same-day-append format left unstated; `payload.config.ts` registration/restart step
  unmentioned for `Waitlist.ts`; Step 3 is dense; Steps 1/3's gates mix scripted +
  manual human steps (self-consistent, just noted).
- 2026-07-17 — revised: rate-limit citation corrected to `auth.ts`'s counting pattern,
  with the regression-from-spec called out explicitly so it can't drift back. `robots.txt`
  specified as a static `public/robots.txt` (matching the real `manifest.webmanifest`
  precedent — correct here, not a gap); `sitemap.xml` specified as a dynamic route,
  gated by publishing a page mid-test and re-curling to prove it isn't static.
  `Waitlist.ts` gains explicit `create: () => false` + admin-only read/update/delete,
  with the public route writing via `overrideAccess: true` (the established
  system-context shape); gated directly (a raw POST must be rejected). Footer
  touch points named explicitly: a new `MarketingLayout` component, used by BOTH
  `$slug.tsx` and `index.tsx`, deliberately not `__root.tsx`. Dedupe mechanism named
  (try/catch-and-refind, the `app-save.ts`/`feedActions.ts` idiom) and gated with an
  explicit concurrent (Promise.all) submit case, not just the sequential case-variant
  check. Advisories folded: IP-trust boundary precisely defined (CF-Connecting-IP
  primary, XFF last-hop assuming exactly one proxy hop) and documented inline rather
  than pointing at a runbook that doesn't exist yet; FAQ copy added to the Client
  dependency note, with an explicit draft-until-approved fallback; email normalization
  moved to a `beforeValidate` hook (mutates on write, not just checks) per the
  `forceOwnUser` pattern; monetization.md's same-day-append behavior stated;
  `payload.config.ts` registration/restart added to Step 2.
- 2026-07-17 — re-review: changes requested — 2 blocking / 1 advisory (all 5 prior
  blocking findings confirmed genuinely resolved against real code — the counting
  limiter, the static-vs-dynamic split, the collection lockdown, the new shared layout
  component, the named race-safe idiom with a concurrent gate case. New, both
  introduced by this revision's own fixes: (1) the "draft until approved" fallback
  contradicts this repo's already-shipped access control — `canReadMarketingPage`
  makes a draft page 404 to anonymous requests, and `gate-pages-render.mjs` already
  gates exactly that, so Step 1's own gate literally cannot pass against a doc left in
  draft, the opposite of what the fallback claimed; (2) `src/app/sitemap.xml.ts` would
  not route to `/sitemap.xml` under this repo's TanStack Start file router — unescaped
  dots split into path segments, confirmed against both the router-generator's own
  splitting logic and this repo's real `routeTree.gen.ts`, so the filename as written
  would silently produce `/sitemap/xml` instead, defeating the very fix meant to close
  the static-sitemap risk. Advisory: a line-range citation for the try/catch idiom in
  `app-save.ts` was a few lines off.
- 2026-07-17 — revised: Client dependency fallback corrected — placeholder copy for a
  late approval is kept **published** (never left as `draft`), since this repo's own
  access control makes drafts invisible to the exact anonymous curl checks Step 1's
  gate runs; swapping in approved copy later is an ordinary edit-then-republish (AC 4's
  already-proven mechanism). `sitemap.xml.ts` corrected to `sitemap[.]xml.ts` —
  TanStack Router's documented bracket-escape convention for a literal dot in a file
  route (`routes/my-script[.]js.ts` → `/my-script.js`), verified via the framework's
  own docs. Citation loosened from a specific (and slightly wrong) line range to a
  plain description of the code block.
- 2026-07-17 — second re-review: changes requested — 1 blocking / 0 new advisory (both
  round-2 findings' underlying substance confirmed genuinely fixed and independently
  re-verified — the sitemap escape re-derived directly from the router-generator's own
  `SPLIT_REGEX`/bracket-stripping source, not just trusted from docs. New: Step 1's own
  lead-in sentence still said "draft until then, per the dependency note above" —
  literally contradicting the dependency note it cited, which this same round-2 fix had
  already corrected to "kept published." An implementer reading Step 1 top-to-bottom
  would hit the wrong instruction before reaching the note's full reasoning. A leftover
  from the round-2 edit, not a new design gap.)
- 2026-07-17 — revised: Step 1's lead-in corrected to match the dependency note exactly
  — published from the start, placeholder-labeled, swapped via edit-then-republish once
  approved.
- 2026-07-17 — third re-review: **approved** — 0 blocking / 1 advisory. Confirmed the
  round-3 leftover is genuinely gone and the draft-vs-published question now reads
  consistently everywhere it's touched (Client dependency note, Step 1's lead-in, Step
  1's gate, the Verification section); `sitemap[.]xml.ts` used correctly and
  consistently, with the one unescaped `sitemap.xml.ts` mention outside the Review log
  being a deliberate contrastive example of what NOT to do, immediately following the
  correct instruction. Full cross-check of AC ledger, Traceability, Steps 1-3, Risks,
  and Verification against the spec and real repo code found no drift from the
  rapid-fix sequence. Advisory (fixed inline): the rate-limit correction's rationale
  claimed `refreshLimit.ts`'s header literally says "max=1" — it doesn't (the file's
  actual comment describes a 60s manual-refresh throttle); the underlying guidance was
  already correct and independently verified, only the decorative supporting claim was
  wrong — removed rather than left inaccurate. **Phase 2 plan approved — ready for
  `/eng:implement-plan`.**
- 2026-07-17 — code review: changes requested — 2 blocking / 5 advisory (diff
  `6bd8ad8..HEAD`, all 3 steps: waitlist logic (counting limiter, dedupe/race handling,
  `create: () => false` lockdown, normalization hook) confirmed correct and well-tested,
  the `overrideAccess: true` exception confirmed narrow. But AC 8 was functionally
  unmet — every `og:image`/`twitter:image` and every sitemap `<loc>` emitted a
  RELATIVE path (`ogImageUrl`/`DEFAULT_OG_IMAGE` were bare paths, never prefixed with an
  origin; the sitemap route emitted `<loc>/slug</loc>` directly). Relative URLs don't
  unfurl on Twitter/LinkedIn and are invalid per the sitemaps.org protocol (Search
  Console rejects them outright) — this directly contradicted AC 8's stated intent, and
  the existing gates only checked SUBSTRING presence, so they passed while genuinely
  broken against a real deployed host; the repo already had the exact fix available
  (`getServerSideURL()` in `src/utilities/getURL.ts`) and it was simply never used.
  Advisories: the em-dash gate's literal-only scan would false-negative on an
  HTML-entity-encoded dash; a page slugged `demo` could appear twice in the sitemap (no
  dedup); `sourcePage` stored but never asserted by any gate; the IP-trust fallback is
  spoofable outside the assumed Cloudflare topology (accepted, matches the documented
  model); rate-limit window reset is untested (accepted, genuinely hard to gate quickly).
- 2026-07-17 — revised: `marketingPage.functions.ts`'s `ogImageUrl` and
  `sitemap[.]xml.ts`'s `<loc>` entries both now prefixed with `getServerSideURL()`,
  producing genuinely absolute URLs. `robots.txt`'s `Sitemap:` directive corrected to
  the hardcoded absolute production domain (`https://riverbedfeed.com/sitemap.xml` —
  it's a static file, so this can't be derived from the request; the domain is already
  confirmed/decided in the v1 spec, purchase pending). `gate-seo.mjs` rewritten to
  assert actual absolute-URL shape (regex-matched `https?://`), not substring presence
  — the exact gap that let the original relative-URL bug through undetected — plus a
  new assertion that zero relative `<loc>` entries exist anywhere. Sitemap route also
  gains a `Set`-based dedup (closes the `/demo`-slug-collision advisory). Em-dash scan
  extended to check HTML-entity forms alongside the literal character.
  `gate-waitlist.mjs` gains `sourcePage`/`submittedAt` storage assertions. Full
  regression: `pnpm typecheck` clean, `pnpm test` 30/30, all six other gates
  (`gate-pages-render`, `gate-pages-relocate`, `gate-pages`, `access-matrix`,
  `gate-content`, `gate-waitlist`) still green. **Phase 2 code review clean — ready to
  close.**
