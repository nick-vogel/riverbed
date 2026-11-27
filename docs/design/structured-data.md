# Structured data (schema.org / JSON-LD) — site-wide plan

A running log of every public route and the schema.org markup that fits it, so the
whole site can be reviewed for structured-data coverage in one place. JSON-LD is
emitted as `<script type="application/ld+json">`. Absolute URLs throughout (built
from `getServerSideURL()`), per the JSON-LD spec.

Status legend: **DONE** shipped and gated · **TODO** planned, not yet built · **N/A** no useful schema.

## Coverage by route

| Route | Schema type(s) | Status | Notes |
|---|---|---|---|
| `/blog/$slug` (post) | `BlogPosting` | **DONE** (Phase 4) | headline, description (excerpt/meta), datePublished/Modified, author (Person or Org), image (OG), publisher (Organization + logo), `mainEntityOfPage`. Rendered by `postJsonLd()` in `src/functions/post.functions.ts`; gated by `gate-blog.mjs`. |
| `/blog` (index) | `Blog` + nested `BlogPosting[]` | **DONE** (Phase 4) | blog name/description/url + `blogPost` list (headline, url, datePublished). `blogJsonLd()` in `src/components/BlogIndex.tsx`; gated by `gate-blog.mjs`. |
| `/` (homepage) | `Organization` + `WebSite` | **TODO** | Organization (name, url, logo, sameAs socials once they exist); WebSite with `potentialAction` SearchAction if/when site search ships. Best placed once brand social handles are decided. |
| `/features` | `SoftwareApplication` (or `Product`) | **TODO** | Riverbed the product: name, applicationCategory (`BrowserApplication`/`ProductivityApplication`), operatingSystem, offers (once pricing exists), aggregateRating (once reviews exist). Hold until pricing/positioning is settled. |
| `/faq` | `FAQPage` with `Question`/`Answer[]` | **TODO** | The `faqList` block already holds Q&A pairs; emit an FAQPage from that block's data. High-value rich result. Do when the marketing blocks get a structured-data pass. |
| `/privacy` | `WebPage` | **N/A / low value** | A generic legal page; `WebPage` adds little. Skip unless a policy-specific type emerges. |
| `/demo` | none | **N/A** | App replica, not a content surface; noindex-adjacent. |
| Reader/app routes (`/reader`, `/feeds`, `/account`, `/login`) | none | **N/A** | Authenticated app surfaces, not for search. |

## Cross-cutting / future

- **`BreadcrumbList`** on `/blog/$slug` (Home → Blog → Post) once a breadcrumb UI exists — pairs well with the BlogPosting.
- **`Organization` logo + `sameAs`**: define once, reference from every page's publisher node (the blog posts already inline a minimal publisher; centralize when the homepage Organization lands).
- **Sitewide `WebSite` SearchAction**: only meaningful if a public site search ships.
- Validate with Google's Rich Results Test / Schema.org validator against the production build before the public launch (live-domain validation is blocked on production provisioning, same as the OG-unfurl check).

## Decisions

- **2026-07-24** — Blog structured data shipped first (Phase 4): posts carry `BlogPosting`, the index carries `Blog`. The rest of the site's schema (homepage Organization/WebSite, `/features` SoftwareApplication, `/faq` FAQPage) is logged here as TODO for a dedicated structured-data pass, so coverage is reviewed as one system rather than piecemeal.
