// Shared presentational primitives for the reader's read-only surface.
//
// Extracted from reader.tsx (Phase 5, 2026-07-24) so the public /demo renders
// the SAME system as the reader instead of re-implementing it: the token-class
// helpers, the relative-time stamp, and the article-body prose typography all
// live here once and are imported by both reader.tsx and demo.tsx. Nothing in
// this module touches server actions, Payload, or fetch — it is pure UI, safe
// for the client-only demo. Colors come from the Phase 1 Confluence tokens in
// globals.css (river-blue = --primary, ember = --ember/--ember-strong).

// A compact pill button for the per-item Save/Cancel/Undo actions (active =
// filled ember, quiet = bordered neutral).
//
// `[&_svg]:size-3` is not decoration. Lucide renders at 24px by default, and
// this pill sets 0.72rem (11.5px) text, so ANY icon put inside one of these
// came out roughly twice the height of the label beside it. `ui/button.tsx`
// already pins `[&_svg]:size-4` for exactly this reason; this pill is the
// smaller sibling and never had the equivalent rule, so the first icon added
// to one (the token Copy button, 2026-08-04) exposed it. Fixing it here rather
// than at the one call site means the next icon in a pill is right by default.
// `shrink-0` stops a long label squashing the glyph into an ellipse.
export function itemBtnClass(active: boolean): string {
  return [
    'inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[0.72rem] cursor-pointer transition-colors disabled:opacity-50 [&_svg]:size-3 [&_svg]:shrink-0',
    active
      ? 'bg-ember-strong text-ember-foreground border-transparent'
      : 'border-border bg-transparent text-muted-foreground hover:bg-muted',
  ].join(' ')
}

// The text input used by the save-with-why prompt, and by every other text
// field in the reader shell (folder rename, token label, template editor, add
// feed) — one class, so a fix here reaches all of them.
//
// `pointer-coarse:text-[1rem]` is not a taste choice: iOS Safari ZOOMS the page
// whenever a focused text input renders below 16px, and that zoom reflows
// everything under the field — the "layout shift while typing in the save box"
// this class was changed for. 0.8rem is 12.8px. The compact size is kept on
// fine pointers, where no browser does this. The alternative fix, pinning
// `maximum-scale=1` in the viewport meta, would disable pinch-zoom for
// everyone and is an accessibility regression.
export const fieldClass =
  'w-full rounded-md border border-border bg-transparent px-2 py-1.5 text-[0.8rem] pointer-coarse:text-[1rem] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'

/**
 * The empty-set default for the `pendingSaveItemIds` prop (AC 26), which names
 * the items whose save is still sitting in the outbox so a save prompt can say
 * the commit will amend that save rather than add a second one.
 *
 * ⚠ ONE CONSTANT, IMPORTED TWICE, rather than a copy per component. Both
 * `ReaderItemList` and `ReaderArticleSheet` declare the prop OPTIONAL, because
 * `demo.tsx` renders both and is out of scope on this branch, so both need the
 * same default. Two module-scope copies would be two places for the reasoning
 * below to rot, and this file is already where the reader's cross-component
 * constants live.
 *
 * ⚠ MODULE SCOPE, NOT `= new Set()` IN THE DESTRUCTURING. A default expression
 * is evaluated on every render, and both components re-render on every scroll
 * frame of a virtualized list, so an inline literal would allocate a set per
 * frame for the one route that never uses it.
 *
 * Defaulting to EMPTY is the correct fail-open reading, not a placeholder: a
 * caller with no answer means "no item is known to have a pending save", so the
 * note is simply absent and the save still commits. AC 26's guarantee does not
 * rest on this set at all — `app-save.ts` amends on a unique `(user, item)`
 * index — so an absent note costs a sentence of explanation, never a capture.
 */
export const NO_PENDING_SAVES: Set<string> = new Set()

/**
 * The amend note's copy (AC 26): what the save prompt says when the item already
 * has a save waiting in the outbox.
 *
 * ⚠ LOAD-BEARING STRING. Step 8's gate asserts this WORDING, not just the
 * presence of `data-testid="save-note"`, so changing it here changes what that
 * gate must expect. It lives in one place because it is rendered from two —
 * `ReaderRow` (the never-saved negative case) and `ReaderArticleSheet` (the
 * reachable positive one) — and two hand-synchronised literals behind one gate
 * assertion is a defect waiting for the first edit that touches only one of
 * them.
 *
 * The wording is deliberate on two counts: it names what will happen to the
 * EXISTING save rather than describing the mechanism, and it carries no dash,
 * per this project's copy rule.
 */
export const AMEND_SAVE_NOTE = 'Already saved. This will update the existing save, not create a second one.'

// A relative "3m / 4h / 2d / Apr 1" stamp for list rows.
//
// ⚠ THE OLD CLAIM HERE WAS FALSE AND LOAD-BEARING. It read "client-only; rows
// render after the client fetch, never during SSR", which is why nobody worried
// about the `Date.now()` below. The reader route has an SSR loader
// (`getReaderBootstrapFn`) that seeds the unread list precisely so the first
// paint is not empty, so rows DO render on the server and then hydrate, at two
// different instants. The mismatch was observed for real (#80): "now" against
// "10m" in a dev log.
//
// This function is still the right shape — a caller that wants one instant for a
// whole pass should pass it, and none does. The mismatch is handled where it
// surfaces, with `suppressHydrationWarning` on the element that shows the value:
// ArticleCardBody's two `<time>` elements and GridCard's time span. Every new
// call site that renders this string during an SSR-reachable render needs the
// same attribute.
export function relativeTime(iso?: string | null): string {
  if (!iso) return ''
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ''
  const min = Math.floor((Date.now() - then) / 60_000)
  if (min < 1) return 'now'
  if (min < 60) return `${min}m`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h`
  const day = Math.floor(hr / 24)
  if (day < 7) return `${day}d`
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// The opened-article headline. Shared because the reader's sheet and the demo's
// ArticleView had drifted into two verbatim copies of this string, so a fix
// applied to one silently left the other broken. The wrap rule is load-bearing:
// a title that is a bare URL has no space to wrap at, and a real one from the
// feeds ('http://twitter.com/DivyanshT91162/status/2073482228638916901') runs
// 469px past a 632px column, sliced mid-URL with the tail unreachable.
//
// `wrap-anywhere` is the value here, NOT `break-words`. `break-words` is
// `overflow-wrap: break-word`, which breaks a word that cannot fit a line but does
// NOT count mid-word breaks when the browser computes the element's intrinsic
// minimum width. This title sits inside the sheet panel's flex column, so its
// min-content width is what sizes it, and under `break-word` a bare URL therefore
// makes the flex item wider than the column instead of breaking inside it: no line
// ever has to fit, so no break is ever taken. `wrap-anywhere` is
// `overflow-wrap: anywhere`, which does count them, and Tailwind's own v4.1 note
// says it replaces the need for `min-width: 0` on the flex child for exactly this
// case. Ordinary titles are unaffected, because both values break only where a
// word cannot fit.
export const ARTICLE_TITLE_CLASS =
  'mb-3 wrap-anywhere text-[2rem] font-semibold leading-[1.15] [text-wrap:balance]'

// The article-body prose typography for a rendered article's HTML. Shared so
// the reader's sheet and the demo's article view read identically.
//
// Split across lines because the containment rules below are easy to drop when
// this is one long string. Feed HTML is arbitrary: it carries code blocks,
// tables and bare URLs that have no break opportunity, and the column is only
// ~630px wide. Without the `pre`/`table`/`break-words` rules a single long
// code line pushed the body 256px past its container and the tail was simply
// unreachable (measured on `tanstack.com/blog/who-owns-the-tree`). Anything
// that can be wider than the column has to scroll INSIDE its own box rather
// than widen the article.
export const ARTICLE_PROSE_CLASS = [
  'text-[1.15rem] leading-relaxed',
  // Break only where a word genuinely cannot fit, so ordinary prose is
  // untouched but a 60-character URL wraps instead of overflowing.
  //
  // `wrap-anywhere`, NOT `break-words`. Both break a word that cannot fit a line,
  // so ordinary prose reads identically under either. They differ in INTRINSIC
  // SIZING: `overflow-wrap: break-word` does not count mid-word breaks when the
  // browser computes this element's minimum content width, and
  // `overflow-wrap: anywhere` does. That matters because the article sits in the
  // sheet panel's flex column, where min-content width is what sizes the item, so
  // under `break-word` a bare URL widens the flex item past the column instead of
  // breaking inside it: no line ever has to fit, so no break is ever taken.
  // Tailwind's v4.1 release note states the same thing, and says `wrap-anywhere`
  // replaces the need for `min-width: 0` on the flex child.
  //
  // ⚠ NO CHROMIUM GATE PROVES THIS ONE, by decision (Nick). #98 is reported on iOS
  // Safari and does NOT reproduce in the headless Chromium these gates run in:
  // measured at a 334px column, #98's own 96-character `preview.redd.it` URL lays
  // out in 3 line boxes with a widest line of 330 under `break-word`, under
  // `anywhere`, and under no rule at all. A WebKit gate was considered and refused
  // as too expensive for two assertions. Nick's phone is this rule's only proof, so
  // do not delete it for being unfalsifiable here.
  //
  // `pre` is unaffected: `white-space: pre` does not wrap at all, so neither value
  // reaches it, and the code block keeps the sideways scroll that assertions E and J
  // in `gate-sheet-swipe.mjs` depend on.
  'wrap-anywhere',
  '[&_a]:text-primary [&_a]:underline',
  '[&_blockquote]:my-4 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_blockquote]:italic',
  '[&_h1]:mb-3 [&_h1]:mt-8 [&_h1]:text-2xl [&_h1]:font-semibold',
  '[&_h2]:mb-3 [&_h2]:mt-8 [&_h2]:text-2xl [&_h2]:font-semibold',
  '[&_h3]:mb-2 [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-semibold',
  '[&_h4]:mb-2 [&_h4]:mt-5 [&_h4]:text-lg [&_h4]:font-semibold',
  '[&_h5]:mb-1 [&_h5]:mt-4 [&_h5]:text-base [&_h5]:font-semibold',
  '[&_h6]:mb-1 [&_h6]:mt-4 [&_h6]:text-sm [&_h6]:font-semibold [&_h6]:uppercase [&_h6]:tracking-wide [&_h6]:text-muted-foreground',
  '[&_img]:my-4 [&_img]:rounded-md [&_img]:max-w-full [&_img]:h-auto',
  // WIDTH ONLY, and capping the width is the whole of what these three are for.
  // A feed's <iframe>/<object>/<embed> carries its own `width` attribute (a
  // 1200px player is ordinary), and the app's preflight caps `img` and `video`
  // and nothing else: these three get `display: block` from it and no width
  // rule, so they arrive uncapped. A replaced element
  // does not report its own overflow, so an uncapped one widens
  // `article-content` and `article-view` instead, and those are what the sheet's
  // touch pager reads when it decides a horizontal gesture belongs to a sideways
  // scroller. An uncontained embed does not merely look wrong, it eats the
  // swipe.
  //
  // ⚠ NO `h-auto` ON THESE, and `video` below is deliberately not grouped with
  // them. Only `img` and `video` derive an `aspect-ratio` from their
  // `width`/`height` content attributes; `iframe`, `object` and `embed` compute
  // `aspect-ratio: auto` no matter what those attributes say. On the three,
  // `height: auto` therefore falls back to the default replaced-element height
  // of 150px and throws the declared height away. Measured in Chromium 149 at a
  // 334px column: an ordinary YouTube embed (`<iframe width="560" height="315">`)
  // renders 334x150 under `h-auto` on its own, against
  // 334x315 with the width cap alone, and `<object width="1200" height="180">`
  // renders 334x150 against 334x180. Neither number is the 334x188 (or 334x50)
  // the declared ratio wants, and no static class can get there, so the rule
  // keeps the author's declared height rather than substituting a worse one.
  // `embed` is the one case that measurement could not exercise, because an
  // `<embed>` with no resource lays out at 0x0; it is capped with the other two
  // because it is the same kind of box and takes the same width attribute.
  // `iframe` is EXEMPT from that no-height rule, which still holds for `object` and
  // `embed`. A width cap on its own is not enough for an iframe: a real YouTube embed
  // is `<iframe width="560" height="315">`, and at a 334px column the cap alone
  // renders it 334x315. That is the right width and a ratio of 1.06 against the
  // source's 1.78, so the player is not cut off, it is squashed, and its title bar
  // and its share control are unusable. A 1200x180 fixture cannot express that,
  // because 180px of declared height survives a width cap looking correct.
  //
  // `aspect-video h-auto` renders the same embed 334x188. `h-auto` ALONE is the 150px
  // regression the paragraph above measures, because an iframe computes
  // `aspect-ratio: auto` whatever its attributes say; the two tokens are one rule and
  // neither is safe without the other.
  //
  // 16/9 IS HARDCODED, AND THAT IS THE TRADE. CSS cannot read an iframe's own
  // `width` and `height` attributes into `aspect-ratio`, so a static class has to
  // pick a ratio. 16/9 is what YouTube's and Vimeo's own copy-embed markup emits,
  // which is nearly every iframe a feed carries. A non-16/9 embed is letterboxed
  // or cropped by the ratio instead of being squashed by the column, which is the
  // worse case for a smaller number of embeds. Accepted for #97.
  '[&_iframe]:max-w-full [&_iframe]:aspect-video [&_iframe]:h-auto',
  '[&_object]:max-w-full',
  '[&_embed]:max-w-full',
  // `svg` is #97's fifth element, and it needed a rule of its own: Tailwind's
  // preflight gives an `svg` `display: block` and `vertical-align: middle`, and its
  // `max-width: 100%` rule names `img` and `video` only, so an `<svg width="1200">`
  // in feed HTML arrived uncapped exactly as the iframe did. `h-auto` IS safe here,
  // unlike on the three above: an `svg` with `width` and `height` attributes carries
  // an intrinsic ratio, so it scales rather than falling back to 150px.
  '[&_svg]:max-w-full [&_svg]:h-auto',
  // `video` is listed apart from the three above because it is the one element
  // here that DOES derive an aspect ratio from its attributes (computed
  // `aspect-ratio: auto 1200 / 180`), so `h-auto` is safe on it and scales a
  // 1200x180 video to 334x50 rather than to the 150px default.
  //
  // ⚠ THIS LINE IS DEAD, AND IT IS KEPT ANYWAY. The preflight's
  // `img, video { max-width: 100%; height: auto }` is UNSCOPED, so it follows a
  // video everywhere, including this sheet: the sheet portals to
  // `document.body` (`READER_LAYOUT_DEFAULTS.portalContainer` in `adapter.ts`)
  // and `data-frontend` is a div inside body (`_frontend.tsx`), so the article
  // renders OUTSIDE the `[data-frontend]` block in `globals.css` on every open.
  // Measured in that portal scope in Chromium 149, at a 334px column, with no
  // class at all: a 1200x180 video already renders 334x50, identical to what it
  // renders with these two tokens. Both surfaces this repo has are covered
  // without it, so it catches nothing today.
  //
  // Kept deliberately, and NOT to be deleted for being unfalsifiable: this is
  // the same posture phase 3 records for the sheet's own `overflow-x-hidden`.
  // It costs nothing, it states at the point of use that a video is capped, and
  // it means an edit to the preflight cannot silently uncap one. Do not go
  // hunting for a mutation that reds it; there is not one.
  '[&_video]:max-w-full [&_video]:h-auto',
  '[&_li]:mb-1.5',
  '[&_ol]:mb-4 [&_ol]:list-decimal [&_ol]:pl-5',
  '[&_p]:mb-4',
  '[&_ul]:mb-4 [&_ul]:list-disc [&_ul]:pl-5',
  // Code was previously unstyled entirely, so it rendered in the body serif
  // with no box and no scroll container.
  '[&_pre]:my-4 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3',
  '[&_pre]:font-mono [&_pre]:text-[0.85rem] [&_pre]:leading-normal',
  '[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.9em]',
  // A <code> inside <pre> already sits in the block's box; drop the inline pill
  // styling so it does not double up.
  '[&_pre_code]:rounded-none [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-inherit',
  // `display:block` is what makes overflow-x-auto apply to a table at all.
  //
  // `wrap-normal` UNDOES the root's `wrap-anywhere` for the table alone, and it is
  // load-bearing rather than tidy. `overflow-wrap` inherits, so the `wrap-anywhere`
  // added for #98 reached the cells and let them break mid-word. That collapsed the
  // table's intrinsic width onto the column: measured in `gate-sheet-swipe.mjs`, the
  // 20-cell fixture table went from `scrollWidth` 560 against `clientWidth` 334 to
  // 334 against 334, so the sideways scroll this line exists to give it had nothing
  // left to scroll and assertion E red. A table is the one element here whose columns
  // carry meaning, so it keeps its width and scrolls, exactly as the `pre` does.
  '[&_table]:my-4 [&_table]:block [&_table]:w-full [&_table]:overflow-x-auto [&_table]:wrap-normal',
].join(' ')

// What a horizontal swipe on a list row does, derived from the direction and
// the row's current read state. ONE function, kept here rather than inline in
// reader.tsx, so the label revealed under the finger and the action that fires
// on release come from the same call and cannot disagree — a reveal promising
// "Save" while the release marks read is worse than no reveal at all. Being
// pure and dependency-free also makes it unit-testable without mounting the
// reader.
//
// ONE meaning per direction, always (Nick, 2026-08-21). Left to right is Save;
// right to left is the read/unread toggle. The rule is that the hand must never
// need to know a row's state to predict what the gesture will do, so the two
// state-dependent cells this table used to carry are gone.
//
// Rightward is state-independent BY CONSTRUCTION, not by agreement: the branch
// does not read `isRead` at all, so there is no cell left for a later edit to
// make conditional. It takes the direction that used to mean "mark unread" on a
// read row and nothing on an unread one, which is exactly the state-dependence
// the rule removes. A read row is where saving matters most: an item River
// auto-read while Nick scrolled past it is now saved by the same gesture that
// saves everything else, rather than needing the article reopened.
//
// Leftward does consult `isRead`, and that is not the same thing. It is ONE
// operation, the toggle, whose effect depends on the state being toggled; the
// meaning of the direction does not change. Mark-unread lives here now, on the
// direction that already carried the read state, so nothing that existed is
// lost.
//
// `null` survives for `dx === 0` alone: no direction, so nothing to look up.
// Every real direction commits something on every row, which is why the surface
// always follows the finger.
type RowSwipeAction = 'read' | 'unread' | 'save'

export function rowSwipeAction(dx: number, isRead: boolean): RowSwipeAction | null {
  if (dx === 0) return null
  if (dx < 0) return isRead ? 'unread' : 'read'
  return 'save'
}

// Constants relocated out of `reader.tsx` (demo-parity phase 1, step 2).
//
// All three were unexported locals in the route file and are consumed by code
// that becomes a manifest module under `reader/`. AC 3 forbids a manifest module
// importing a route file, so leaving them where they were would have forced the
// list container, the row and the outbox view each to import `reader.tsx` — the
// exact edge the boundary gate exists to reject. They land HERE rather than in a
// new file because `shared.ts` is already the reader's dependency-free leaf:
// it imports nothing at all, so nothing that moves into it can create a cycle.

// `ROW_HEIGHTS` is keyed on both of these, so they move with it. They are bare
// string unions with no dependencies of their own, and `reader.tsx` now imports
// them back rather than re-declaring them — a second declaration would be free
// to drift from the one `ROW_HEIGHTS` is typed against, and `tsc` would not
// notice, because two structurally identical unions are assignable either way.
export type Layout = 'list' | 'grid'
export type Density = 'condensed' | 'comfortable' | 'full'

// The runtime guard for `Layout`, kept HERE beside the type rather than inline
// at the one server call site that needs it. The union and its guard were two
// separate declarations in two files, and nothing checked that they agreed: the
// stored `layout` preference kept accepting a third value (`article`) for as
// long as the bootstrap's own copy of the list said it could, months after the
// layout itself was gone. Beside the type, a value the union drops is a value
// this function stops returning, in one edit.
//
// `unknown` in, because the input is a persisted user field: it may be any
// value an older schema wrote, including `article`. Anything not in the union
// returns null, and the reader then falls back to its own default rather than
// rendering a layout that no longer exists.
//
// Safe for a server module to import: `shared.ts` imports nothing at all, so
// pulling it in from the bootstrap cannot create a cycle.
export function coerceLayout(value: unknown): Layout | null {
  return value === 'list' || value === 'grid' ? value : null
}

// Single source of truth for the LIST virtualizer's row height, keyed on
// BOTH layout and density (AC 28 / AC 27). Grid is a pure-CSS layout, not
// virtualized, so it does not use this. The rendered row's CSS height MUST equal
// its entry — there is no `measureElement`, so nothing corrects a mismatch and
// the deterministic-scroll gates would fail. Density applies to the LIST layout
// only. The list tiers differ by how much they show: condensed is a single line
// (source + title + time), comfortable stacks title over source + a 2-line
// summary, full a 3-line summary (see the list row's line-clamp). Each height
// reserves exactly that content.
// The shell is locked to the viewport (h-dvh, no body scroll), so the visible
// pane honestly fits 7 comfortable rows at 1440×900 — AC 20's original 8 only
// "fit" because the pre-lock list overflowed below the fold (the double-scroll
// bug). gate-density.mjs mirrors these and must move in lockstep.
export const ROW_HEIGHTS: Record<Layout, Record<Density, number>> = {
  // condensed is a single Feedly-style line (source + title + time inline), so it
  // packs tight; comfortable/full stack the title over the source + a clamped
  // summary (2/3 lines).
  list: { condensed: 48, comfortable: 104, full: 144 },
  grid: { condensed: 220, comfortable: 220, full: 220 },
}

// List rows follow the finger so the gesture shows what it is about to do
// (Nick, 2026-07-27: a swipe that commits with no motion reads as a dead
// swipe). Capped well short of the row width on purpose — the point is to
// uncover the action label underneath, not to throw the row off screen.
export const SWIPE_MAX_TRAVEL_PX = 104

// The rest of the gesture constants, relocated from `reader.tsx` in step 5 for
// the same reason `SWIPE_MAX_TRAVEL_PX` moved in step 2: the extracted row and
// the extracted article sheet own the gestures now, and neither may import a
// route file (AC 3). Their comments come with them, because each records a
// measurement or a decision that is not re-derivable from the number.

// Touch gestures. One threshold for every horizontal swipe in the reader (the
// article sheet's pager and the list rows' mark), so the two never drift apart
// in the hand. A completed swipe is followed by a synthetic click on touch
// platforms; SWIPE_CLICK_SUPPRESS_MS is how long that click is ignored for.
export const SWIPE_THRESHOLD_PX = 60

export const SWIPE_CLICK_SUPPRESS_MS = 500

// A swipe starting this close to the left edge means "back", the iOS
// convention, and closes the article sheet instead of paging it.
export const EDGE_SWIPE_ZONE_PX = 32

// Horizontal travel needed before the row takes the gesture over from
// scrolling. The surface carries `touch-pan-y`, so the browser keeps vertical
// panning and hands us the horizontal axis; that is what makes following the
// finger safe here. `preventDefault` is NOT an option and must not be
// reintroduced: React attaches touchmove passively, so the call is ignored with
// a console warning and the page scrolls under the gesture anyway.
export const SWIPE_LOCK_PX = 8

// How long the surface takes to settle once the finger lifts, whether it
// commits or springs back.
//
// Raised from 180ms to 240ms on 2026-08-06, from the phase 1b attended
// walkthrough on a real phone: 180ms read as a little fast.
//
// This value is NOT coupled to the AC 5 gate's frame count, and an earlier
// version of this comment claimed it was. `slidOut()` passes on a
// strictly-increasing |dx|, which needs two frames of MOTION, not a sampling
// window that outlasts the settle. Measured rather than assumed: headless
// Chromium ticks rAF at ~8.3ms, not the 16.7ms the old note assumed, so the
// recorder never spanned this constant at any value it has had.
//
// That is the whole of it. A previous revision went on to claim a longer window
// was "the riskier direction" and cited the wrong trap for it; both were
// unverified, which is the same defect this paragraph exists to correct. If you
// change this value, nothing in the gate needs to move with it.
export const SWIPE_SETTLE_MS = 240

// How long a save may sit unsynced before the Outbox says so. A pending entry and a
// permanently STUCK one render identically today — both are just "Pending" — so an entry
// that can never sync looks merely slow, which is exactly how a real stranded capture went
// unnoticed (Nick, 2026-07-27). This does not claim an error, because there may not be one:
// nothing has failed, nobody has collected it. It reports the fact.
//
// A day, not an hour: bridge clients sync on their own schedule and a laptop that was shut
// for the evening is not a fault. Short enough that a genuinely stuck capture surfaces the
// next day rather than never.
export const OUTBOX_STALLED_AFTER_MS = 24 * 60 * 60 * 1000

// How long a River auto-read row waits, once it is fully above the viewport,
// before retirement takes it off the list (AC 20). The dwell is measured from
// the moment that auto mark SETTLED ok, never from its optimistic write
// (clarification 1, 2026-08-26).
//
// ⚠ ONE VALUE, AND THE RETIREMENT GATE PARSES IT OUT OF THIS FILE rather than
// restating `30000`. Lowering it for a gate run would prove the gate and not
// the product, and it would also reach far outside this phase:
// `gate-swipe-feedback.mjs` and `gate-keyboard.mjs` both produce River
// auto-read rows and then interact with them within seconds, and this dwell is
// the only thing keeping those rows on the list while they do.
//
// It lives here, in the shared module, rather than beside the predicate in
// `readerRetirement.ts`: that module imports nothing at all so its arithmetic
// can be unit-tested against small synthetic dwells, so the constant travels to
// it as a parameter from the call site.
export const READ_RETIRE_DWELL_MS = 30_000
