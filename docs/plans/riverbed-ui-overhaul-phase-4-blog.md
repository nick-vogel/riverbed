---
title: Riverbed UI overhaul — Phase 4: Blog
status: draft
spec: ../specs/riverbed-ui-overhaul.md
phase: 4
asana: 1216693376934770
created: 2026-07-18
updated: 2026-07-18
---

# Phase 4 — Blog

Add a content-marketing blog: a `posts` collection managed in Payload, public `/blog`
routes on the design system, the blog's own RSS feed (which Riverbed itself can subscribe
to), and 4+ launch-quality seed posts aimed at search. This is the one functional addition
in the overhaul. (Coarser by design; its JIT review adds detail against the post-Phase-3
codebase. Payload facts come from the Payload skill, not context7; the RSS/feed-parsing
surface may use context7.)

## AC ledger

- **Closes:** AC 16, 17, 18, 19
- **Open after this phase:** AC 20-22

## Context (verified 2026-07-18)

- The `marketing-pages` collection (v1.5) is the pattern to mirror for `posts`: drafts/
  versions enabled, admin-only writes, public reads published-only, drafts 404 publicly.
  Its access control is proven by `access-matrix.mjs` and `gate-pages*.mjs`; extend the
  matrix rather than writing a parallel harness.
- The sitemap is a DYNAMIC route (`src/app/sitemap[.]xml.ts`) already listing published
  `marketing-pages` + `/demo`, emitting fully-qualified `<loc>` via `getServerSideURL()`.
  AC 17's "blog URLs in the sitemap" extends this route to also query published posts.
- Payload's Local API calls that are user-scoped pass `req` + `overrideAccess: false`;
  the sitemap uses `overrideAccess: true` deliberately (public read of published slugs).
- Route pattern: `/blog` (index) + `/blog/$slug` (post), TanStack file routes. The
  `[.]` escape convention applies to any literal-dot route (see `/blog/rss.xml`).
- Payload v4 gotcha (CLAUDE.md): `payload.config.ts` edits are NOT hot-reloaded — restart
  `pnpm dev` before concluding a collection change is broken.

## Steps (outline)

### 1. `posts` collection (AC 16)

Add a `posts` collection: drafts/versions, lexical body, SEO fields (meta title/description,
OG image, published date), categories. Access mirrors `marketing-pages` (public reads
published only, drafts 404, admin-only writes). Run `pnpm generate:types`. Source the shape
from the Payload skill. **Gate (AC 16):** `pnpm generate:types` succeeds and the `Post`
type appears in `src/payload-types.ts`; the extended `access-matrix` run is green (reader
gets 403 on write, anon reads only published).

### 2. `/blog` routes (AC 17)

Build `/blog` (index) and `/blog/$slug` (post) on the design system, with per-post meta/OG
in the `<head>`. Extend the sitemap route to list published post URLs. Add the round-trip
check (admin edit + publish surfaces without a deploy, as AC 12 proves for pages).
**Gate (AC 17):** routes render a published post; a draft URL 404s publicly; the sitemap
lists post URLs (fully-qualified); the post `<head>` carries OG/meta (OG-preview validator
on the local production build); edit-publish round trip observed; Lighthouse a11y ≥95 and
SEO ≥95 on both a post page and the `/blog` index, logged.

### 3. Blog RSS feed + self-subscribe (AC 18)

Add `/blog/rss.xml` (valid RSS, full item metadata), linked from the site `<head>` via
`<link rel="alternate" type="application/rss+xml">`. Prove Riverbed can subscribe to its
own feed. **Gate (AC 18):** the feed passes an RSS validator; adding the feed URL in a dev
account subscribes and items poll in (round trip observed).

### 4. Seed posts (AC 19)

Get Nick's approval on the topic list FIRST (candidates: what RSS still solves in 2026,
choosing a feed reader / Feedly alternatives, the save-with-why idea, markdown-vault reading
workflows), then draft and publish 4+ posts at content-marketing quality with real meta +
OG and no em-dashes. **Gate (AC 19):** 4+ published posts; Nick sign-off on topics AND drafts
recorded in the execution log.

**Dependency (DURING Step 4):** Nick, for topic approval before drafting and draft sign-off.

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 16 | Step 1 gate (types + access matrix) |
| 17 | Step 2 gate (routes, sitemap, meta, round trip, Lighthouse) |
| 18 | Step 3 gate (feed validates + self-subscribe round trip) |
| 19 | Step 4 gate (4+ posts, topic + draft sign-off) |

## Risks

| Risk | Fallback |
| --- | --- |
| Topic approval or draft sign-off stalls | Steps 1-3 (structure + feed) are independent of content and can complete; Step 4 parks `blocked` on Nick without blocking the rest |
| RSS feed shape wrong for self-subscribe (Riverbed's own parser rejects it) | Validate against Riverbed's actual feed parser, not just a generic validator; the self-subscribe round trip is the real gate |
| `posts` access control drifts from `marketing-pages` | Extend `access-matrix` (don't fork it); the matrix is the single source of the access contract |

## Verification

`Post` type generated; extended access matrix green; `/blog` + `/blog/$slug` render on the
design system with per-post meta/OG; sitemap lists posts; `/blog/rss.xml` validates and
Riverbed subscribes to it; 4+ seed posts published with Nick's topic + draft sign-off;
Lighthouse a11y/SEO ≥95 on a post and the index; no em-dashes.

## Execution log

## Review log
