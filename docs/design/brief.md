# Riverbed design brief — Confluence

The approved visual direction and the token spec every later phase builds against. Approved
at the Phase 1 direction checkpoint 2026-07-18 (Confluence; logo Option 2, the fat-center
penstroke with ember-as-bed). Values are hex here for readability; `globals.css` may express
them as oklch, but the mapping must be exact. This brief is the source of truth for the
tokens; the vault `brand-guide.md` is the become-u-style summary that points here.

## Intent

Riverbed is an RSS reader that saves what you keep to your own markdown vault. The identity
is water and earth: **blue is the water** (the river, the waves, most navigation and primary
actions), **ember is the earth** (the bed beneath the water, and the one warm point reserved
for the save-with-why gesture, so a spot of ember always means "you kept this"). Reading is
treated as editorial: the article surface uses a serif and the most typographic care.
Light-first, with a fully designed dark mode (Nick reads in dark).

## Type

- **Chrome / UI:** Geist Sans (already shipped in the repo at `public/fonts/`). Tight,
  modern, used for navigation, lists, buttons, labels.
- **Reading / article body + headline:** a serif. Production face: **Source Serif 4**
  (self-host via `@font-face`, same pattern as Geist); Georgia is the acceptable fallback and
  the system stand-in. The serif is Riverbed's reading identity (the Lire reference confirmed
  serif reading can be the brand); it appears in the article view and the save-with-why
  why-line, not in chrome.
- **Mono:** Geist Mono (shipped) for any code/token/URL display.
- Scale (rem): display 2.5 / h1 2.0 / h2 1.5 / h3 1.25 / body 1.0 / small 0.8125. Headings
  get `text-wrap: balance`; reading body caps near 60ch.

## Radius & spacing

- `--radius: 0.625rem` (unchanged from the current shadcn base; Confluence keeps a soft,
  not-pill radius). Derived: sm `calc(--radius - 4px)`, md `-2px`, lg `--radius`, xl `+4px`.
- Spacing follows the Tailwind 4-point scale. **Density note (for the expanded scope):** the
  reader's condensed / comfortable / full tiers are row-padding presets — condensed ~6px,
  comfortable ~11px, full ~16px vertical — all off the same scale, no new color tokens.

## Focus & motion

- **Focus ring:** `--ring` at 2px offset, visible on every interactive element (keyboard nav
  is now in scope, so `:focus-visible` is a first-class state, not an afterthought).
- Motion: subtle. The active-feed "current" (a river-to-ember gradient marker) and the
  save-to-vault confirmation are the only expressive moments; respect
  `prefers-reduced-motion`.

## Tokens — LIGHT (`:root`)

| Token | Value | Notes |
| --- | --- | --- |
| `--background` | `#FBFCFD` | cool near-white ground |
| `--foreground` | `#14232B` | deep slate ink |
| `--card` | `#F1F5F7` | raised surface |
| `--card-foreground` | `#14232B` | |
| `--popover` | `#FFFFFF` | |
| `--popover-foreground` | `#14232B` | |
| `--primary` | `#0E4D6E` | river — primary actions, active nav |
| `--primary-foreground` | `#FFFFFF` | |
| `--secondary` | `#E8EFF3` | river-tinted chip |
| `--secondary-foreground` | `#143038` | |
| `--muted` | `#EEF3F6` | |
| `--muted-foreground` | `#5A6B73` | ~5:1 on background (AA body) |
| `--accent` | `#E1EAEF` | subtle hover surface (shadcn semantic, NOT the ember) |
| `--accent-foreground` | `#14232B` | |
| `--destructive` | `#B4402E` | |
| `--destructive-foreground` | `#FFFFFF` | |
| `--border` | `#DBE4E8` | |
| `--input` | `#DBE4E8` | |
| `--ring` | `#0E4D6E` | |
| `--chart-1..5` | `#0E4D6E` `#2E8F8A` `#D5772C` `#6B8CAE` `#B99A46` | river, teal, ember, slate, gold |
| `--sidebar` | `#EEF3F6` | |
| `--sidebar-foreground` | `#14232B` | |
| `--sidebar-primary` | `#0E4D6E` | |
| `--sidebar-primary-foreground` | `#FFFFFF` | |
| `--sidebar-accent` | `#E1EAEF` | |
| `--sidebar-accent-foreground` | `#14232B` | |
| `--sidebar-border` | `#DBE4E8` | |
| `--sidebar-ring` | `#0E4D6E` | |
| `--success` | `#2E7D57` | |
| `--warning` | `#C98A2B` | |
| `--error` | `#B4402E` | |
| **`--ember`** (new) | `#D5772C` | earth/bed + decorative fills (NOT button text) |
| **`--ember-strong`** (new) | `#A85517` | readable ember: Save button fill + ember text; white fg ~5.2:1 |
| **`--ember-foreground`** (new) | `#FFFFFF` | white text on `--ember-strong` |
| **`--byline`** (new) | `#3C4C54` | author/source lines (~7:1, stronger than muted) |

## Tokens — DARK (`[data-theme='dark']`)

| Token | Value | Notes |
| --- | --- | --- |
| `--background` | `#0C1417` | |
| `--foreground` | `#E7EEF1` | |
| `--card` | `#111C22` | |
| `--card-foreground` | `#E7EEF1` | |
| `--popover` | `#111C22` | |
| `--popover-foreground` | `#E7EEF1` | |
| `--primary` | `#58A6C9` | river, lifted for dark |
| `--primary-foreground` | `#06121A` | |
| `--secondary` | `#17262E` | |
| `--secondary-foreground` | `#E7EEF1` | |
| `--muted` | `#152229` | |
| `--muted-foreground` | `#8497A0` | |
| `--accent` | `#17262E` | |
| `--accent-foreground` | `#E7EEF1` | |
| `--destructive` | `#E0644E` | |
| `--destructive-foreground` | `#1A0906` | |
| `--border` | `#213139` | |
| `--input` | `#213139` | |
| `--ring` | `#58A6C9` | |
| `--chart-1..5` | `#58A6C9` `#57C4BC` `#E68A45` `#8FB0CE` `#D8B863` | |
| `--sidebar` | `#0A1013` | |
| `--sidebar-foreground` | `#E7EEF1` | |
| `--sidebar-primary` | `#58A6C9` | |
| `--sidebar-primary-foreground` | `#06121A` | |
| `--sidebar-accent` | `#17262E` | |
| `--sidebar-accent-foreground` | `#E7EEF1` | |
| `--sidebar-border` | `#213139` | |
| `--sidebar-ring` | `#58A6C9` | |
| `--success` | `#4FB07E` | |
| `--warning` | `#E0A94A` | |
| `--error` | `#E0644E` | |
| **`--ember`** | `#E68A45` | decorative fills, the bed |
| **`--ember-strong`** | `#B4601C` | Save button fill + ember text; white fg ~4.5:1 (AA) |
| **`--ember-foreground`** | `#FFFFFF` | white text on `--ember-strong` |
| **`--byline`** | `#A9BCC4` | |

## Contrast watch (verified at Phase 2 AC 10, flagged here)

- **Ember button (resolved 2026-07-18):** white on bright ember (#D5772C) is ~3.4:1 (fail);
  dark-on-bright passes (~5.3:1) but reads muddy (Nick flagged it). Resolved by giving the
  Save button white text on `--ember-strong` (#A85517 light ~5.3:1 / #B4601C dark ~4.5:1,
  both AA), keeping
  bright `--ember` for the bed and decorative fills. The kept-pill label also uses
  `--ember-strong` so ember-as-text passes on light surfaces. Phase 2 AC 10 re-verifies.
- `--muted-foreground` is the floor for body text (~5:1 light, check dark). Author/source
  lines use the stronger `--byline`, resolving the checkpoint's contrast note on the byline.

## Logo

Option 2 (fat-center penstroke). Three stacked horizontal waves, each with a calligraphic
belly tapering to fine points: top two waves in river `#0E4D6E` (water), bottom wave in
ember `#D5772C` (the bed). App tile: river-blue ground, waves in `#FBFCFD` white with the
ember bed wave. Production SVG lives at `public/brand/riverbed-mark.svg`; favicon, PWA icons,
and OG are generated from it in Step 4. Dark-surface variant swaps river to `#58A6C9`, ember
to `#E68A45`, waves-on-tile stay white.

## Change log

- 2026-07-18 — created. Confluence approved; Option 2 logo; full token set light + dark;
  ember-button contrast flagged; density/focus notes added for the expanded reader scope.
- 2026-07-24 — Phase 3 marketing checkpoint (Nick), `/features` taste decisions:
  - **Serif is allowed on the `/features` page headings** (H1, deep-dive titles, capability
    heading), matching the Claude Design mockup. A deliberate exception to the "serif = reading
    view only, chrome stays Geist Sans" rule: `/features` reads as editorial, so serif headings
    fit there. Chrome (nav/footer) and the homepage stay sans.
  - No decorative RSS icon on the `/features` header eyebrow (read as clutter).
  - Decorative example content stays **neutral/universal**, never niche or personal (the "keep"
    card uses a generic tech article, not a niche personal post); same for the vault file-tree sample.
  - **Theme toggle reuses the app's segmented system / light / dark control** (Monitor/Sun/Moon)
    in the marketing chrome, per the design, sharing the `payload-theme` key with the app. On
    mobile it stays visible in the header (outside the nav collapse), with no "Theme" label.
  - **Mobile nav** is an animated drawer: hamburger morphs to an X, the drawer slides down on
    open and back up on close over a tap-to-close scrim; all animation is reduced-motion safe.
  - Marketing copy claims must stay true to an undecided monetization model: no "opening in
    waves" (not doing waves), "keyboard-friendly" not "keyboard-first" (shortcuts are optional),
    and no "no ads" claim (the business model is undecided).
