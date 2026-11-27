# Reference digest — Riverbed UI overhaul

Concrete patterns pulled from 8 reference screenshots and the named live sites, to feed the
Phase 1 direction boards. The screenshots are third-party app UI and are not kept in this
repository; the file names below identify them. Reader-app observations come from the
screenshots directly (high confidence). Marketing-site rows are directional: they
capture the brief's stated thread (large type, generous buttons, strong contrast) and each
product's known marketing shape, not a fresh pixel audit — Phase 3 (marketing) does the
close read when its turn comes.

Riverbed's own vocabulary to protect while borrowing: the **river** (auto-marking flow) and
**triage** modes, **save-with-why** (the reaction typed at save), and the markdown-vault
destination. The reference readers are all "inbox of articles"; Riverbed is that plus a
deliberate keep-with-a-reason gesture. The design should make the save-with-why feel like a
first-class moment, which none of the references have.

## Reader apps (from screenshots)

### NetNewsWire — three-pane, light (`netnewswire-three-pane-light.png`)
1. **Three-pane on a light ground with heavy whitespace.** Thin left sidebar (Smart Feeds:
   Today / All Unread / Starred, then account-grouped feeds), a middle article list, a wide
   reading pane. The reading pane is the star and gets the most air.
2. **Big article headline.** The open article leads with a large bold headline (~2rem, heavy
   weight), source name + author set small and muted above it, and a caps/tracked date line
   under it. Hierarchy is unmistakable at a glance.
3. **List row = favicon + two lines + right-aligned time.** Each row: source favicon thumb,
   bold title line, muted excerpt/source line, timestamp pinned right. Unread = a blue dot;
   selected row = solid accent-blue fill with white text.
4. **Quiet toolbar of single-purpose icons** across the top (sidebar toggle, refresh, add,
   mark-read, star, share). Monochrome, evenly spaced, no labels.

### Lire — rounded floating panels, light (`lire-reader-rounded-panels.png`)
1. **Panels float as rounded cards** on a light gray backdrop, inside dark window chrome —
   the three panes read as separate surfaces, not one flat grid. Soft radius everywhere.
2. **Date-grouped list with right-side thumbnails.** Group headers ("Saturday, 30 August
   2025"), rows carry a small image on the RIGHT edge (opposite NNW/Feedly), title bold,
   one-line muted excerpt, source + time small.
3. **Reading pane leans editorial/serif**, with a prominent "Summarize" affordance, source
   + author byline, a large headline, and a full-bleed article image with a caption line.
4. **Segmented All / Unread / Starred control** anchored at the list's foot — a persistent
   filter, always one tap away.

### Feedly — dark, six views (`feedly-*.png`)
1. **Near-black shell, content-forward.** Left nav ("Today", "Follow sources", "Create AI
   Feed", "Search", "Go to", then Read later / Recently read, then Feeds grouped into
   folders with per-feed favicons + unread counts). The one saturated color is the green
   brand accent (Upgrade pill, primary buttons, checked filters).
2. **Feed header block** above the list: title, follower count, cadence ("1 article per
   month"), hashtag tags (#fintech #finance). Gives a feed an identity, not just a name.
3. **A view switcher is core, not a setting** (`feedly-view-switcher.png`,
   `feedly-title-only-view.png`): Magazine / Cards / Article view / Title-Only, each with an
   icon. Density is a first-class user choice: Cards = 3-col image grid; Title-Only = dense
   single-line rows (title + inline muted excerpt + right timestamp).
4. **Empty state does real work** (`feedly-empty-state-filters.png`): a centered mascot
   illustration, a bold "All done!", a plain-spoken subline ("All articles have either been
   read by you or are more than 30 days old"), and a single green "View all articles"
   button. Emptiness is treated as a moment, not a blank.
5. **Filter/sort live in small popovers** (`feedly-sort-options.png`): Unread Only (checkbox,
   green when on), Show Muted Articles; sort = Most Shared / + Newest / Newest / Oldest.
   Controls stay out of the way until summoned.
6. **Article rows are thumbnail-left, date-grouped**, bold white title, muted byline +
   excerpt, with a "You might also like" right rail on a feed page.

## Cross-reader patterns worth stealing
1. **The reading pane is where type quality shows.** All three give the open article a large
   headline, a small muted source/author line, and a caps or muted date. Riverbed's article
   view should be the most typographically considered surface.
2. **List rows are two lines + a right-aligned time + a leading mark** (favicon or unread
   dot). Consistent across all three; a safe, legible baseline.
3. **Selected/active state is a solid fill**, not a border — high contrast, unambiguous.
4. **Density is a real choice** (Feedly's view switcher). Riverbed already has river vs
   triage modes; the reference is that offering a compact vs comfortable list is expected,
   not exotic.
5. **Monochrome icon toolbars with one brand accent** reserved for the primary action. Maps
   directly to lucide-react + a single Riverbed accent token.

## Marketing sites (fetched 2026-07-18)

### inoreader.com — the named exemplar
1. **Hero = short imperative headline + dual-device mockup.** "Build your own newsfeed", a
   3-4 sentence subhead, primary "Create account" + secondary "View features". The product
   shown as paired desktop + mobile mockups above the fold.
2. **Text-driven feature blocks, stacked, no per-section image.** Four value props as
   bold-heading + 1-2 sentence subtext, single column. Imagery is concentrated in the hero
   and the discovery/social sections, not sprinkled per feature.
3. **Discovery + social proof do the closing work.** A "Discover" band of topic collections
   with scrollable feed previews (80x80 publication logos), then press mentions + user
   tweets in a two-column layout, then a bottom CTA. Section order: hero → features →
   intelligence → case studies → feature grid → discover → social proof → CTA → footer.
4. Blue primary accent throughout.

### feedly.com — NOTE: pivoted to B2B threat-intel
The public homepage is now "The fastest way to track emerging threats with AI" (a CTI
product for security teams), NOT the consumer reader in the screenshots. Deep-crimson
accent, gradient hero with a Collect → Analyze → Deliver workflow, problem-quotes → three
solution pillars, "trusted by 380 CTI teams" logo grid, a 30-day onboarding timeline.
**Takeaway for Riverbed:** treat the consumer-reader screenshots (the 6 Feedly
images) as the product reference, and inoreader as the consumer-marketing reference; do NOT
model the homepage on feedly.com's current B2B page.

### feeder.co
1. **Hero: "Your favorite content. All in one place"** + one-line subhead + dual CTA ("Sign
   up for free" / "Open Feeder"), dashboard screenshot above the fold.
2. **Alternating text-image blocks** repeated 3+ times down the page (copy paired with an
   illustration, sides alternating).
3. **Icon + headline + description triptych** for the three compact features, plus an
   enterprise logo carousel for social proof and a repeated signup form near the footer.
4. Blue accent throughout.

### rss.app
1. **Hero: a plain product-noun headline** ("The All-in-One RSS Feed Generator") + one CTA
   ("Create RSS Feed") + a rating trust signal, on a clean high-whitespace layout.
2. **Three-column feature grid**, each card = icon + headline + ~15-20 word description +
   a screenshot.
3. **A big-number metric row** ("400,000+/mo RSS Feeds Created") for credibility, plus an
   integration logo carousel.
4. Blue accent, minimal/tech-forward.

**Marketing throughline for Phase 3:** short imperative hero headline, a real product shot
(Riverbed's own redesigned reader) above the fold, a dual CTA (waitlist primary + a quiet
secondary), text-forward stacked feature blocks, and one honest social/credibility band —
big type, generous buttons, strong contrast, as Nick specified. Every reference leans blue;
Riverbed can differentiate on accent (the direction boards explore this). None of them
foreground a save-to-your-own-files promise, which is Riverbed's headline opening.

## What NONE of the references have (Riverbed's opening)
- A **save-with-why** gesture. The references save/star silently; Riverbed captures a
  reaction. That moment (the why-input, the confirm) is Riverbed's signature and should be
  designed as a small deliberate interaction, not a hidden menu item.
- A **markdown-vault destination**. The value isn't "read later" but "keep to my own files."
  The brand can lean on that ownership idea (the wave/feed-into-vault motif for the logo).
