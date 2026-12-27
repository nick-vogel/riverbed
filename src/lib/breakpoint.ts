/**
 * The `md` breakpoint, as a media query built from the STYLESHEET rather than
 * from a number duplicated into JavaScript.
 *
 * Why this exists at all. `globals.css` declares
 * `@custom-variant md (@media (width >= theme(--breakpoint-md)))` with
 * `--breakpoint-md: 48rem`, and `rem` in a media query resolves against the
 * browser's DEFAULT font size, not the page's. So the CSS breakpoint MOVES with
 * the reader's font setting: at Chrome's "Very large" (24px) the `md` boundary
 * is 1152px, not 768px.
 *
 * Any JavaScript that has to agree with a `md:` class must therefore ask the
 * same question in the same units. A px literal silently disagrees for exactly
 * the low-vision readers most likely to have raised their font size, and the
 * disagreement is invisible at the default 16px, which is why it survived
 * review twice: the marketing drawer closed itself on every open between 768px
 * and 1152px, and the reader's sidebar rendered its desktop branch into a
 * `display:none` element, leaving the primary navigation unreachable with
 * nothing thrown and nothing logged.
 *
 * `--breakpoint-md` lives in an `@theme` block (not `@theme inline`), so
 * Tailwind emits it to `:root` and it is readable at runtime.
 *
 * Browser-only: reads `document` and `window`. Call from an effect or from a
 * `useSyncExternalStore` client snapshot, never on the server.
 */

/** Matches `--breakpoint-md` in `globals.css`. Only used if the token is unusable. */
const MD_FALLBACK = '48rem'

/**
 * Is `token` a length this browser can actually evaluate in a media query?
 *
 * Asked of the BROWSER rather than matched against a hand-written unit list.
 * The first version of this used `/^[0-9]*\.?[0-9]+(px|rem|em)$/` and review
 * caught it re-arming the very defect this module prevents: `48REM`,
 * `calc(48rem)`, `48ch`, `48vw` and `0` are all valid, all produce a working and
 * DIFFERENT breakpoint, and all were rejected and silently replaced with
 * `48rem`. Editing `globals.css` to `60REM` would have split the JS from the CSS
 * again, in the exact file this module claims to read from. A browser-asked
 * check also picks up units added after this was written.
 *
 * Two signals, because neither alone is sufficient (verified in Chromium
 * 2026-08-05):
 *
 * 1. `CSS.supports('width', …)` rejects `48remx`, `48` (unitless, non-zero), an
 *    empty value and `-5rem`. But it ACCEPTS `initial`, `inherit`, `var(--x)`
 *    and `calc(100% - 10px)`, none of which is legal in a media condition.
 * 2. Evaluating the query catches those four. A usable length makes exactly one
 *    of `min-width`/`max-width` true at any given viewport (both at the
 *    boundary); an unparseable condition makes BOTH false, always.
 *
 * What does NOT work, and reads as the obvious test: checking `mq.media` for the
 * string `'not all'`. Chromium echoes an invalid query straight back —
 * `matchMedia('(min-width: 48remx)')` reports `media === '(min-width: 48remx)'`
 * — so a guard written that way is dead code that looks like protection. It only
 * returns `'not all'` when the token breaks out of the parentheses entirely.
 */
const isUsableLength = (token: string): boolean => {
  if (!token) return false
  // A NEGATIVE LENGTH IS REJECTED OUTRIGHT, because it is the one value the
  // query leg gets wrong on its own: `(min-width: -5rem)` MATCHES, so a token of
  // `-5rem` would sail through and make `useIsMobile` permanently false. It is
  // normally caught by `CSS.supports` below, which is exactly why it needs its
  // own check — the `CSS` guard means that leg can be skipped.
  if (token.startsWith('-')) return false
  // `typeof` guarded, not because any shipping browser lacks `CSS.supports`
  // (everything with `matchMedia` has it), but because jsdom provides NEITHER.
  // The obvious thing to polyfill in a component test is `matchMedia`, and doing
  // only that would leave this throwing `CSS is not defined` inside an effect,
  // blanking the whole sidebar behind an error boundary for a reason that points
  // nowhere near here.
  //
  // With `CSS` absent the query test carries the check ALONE, and an earlier
  // version of this comment claimed that was sufficient. It is not, for the
  // negative case above and only that case — verified against `48remx`, a bare
  // `48`, `48px !important` and `-5rem`, of which the query leg catches the
  // first three and accepts the last.
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && !CSS.supports('width', token)) return false
  return window.matchMedia(`(min-width: ${token})`).matches || window.matchMedia(`(max-width: ${token})`).matches
}

/**
 * A `MediaQueryList` for "at or above the `md` breakpoint", equivalent to the
 * `md:` variant. Invert it for "below `md`" rather than building a `max-width`
 * query, so the two can never drift apart at the boundary.
 */
export const mdMediaQuery = (): MediaQueryList => {
  const token = getComputedStyle(document.documentElement).getPropertyValue('--breakpoint-md').trim()
  // VALIDATED BEFORE INTERPOLATION, because `matchMedia` fails silent rather
  // than safe: it does not throw on a malformed query, it returns one whose
  // `matches` is permanently false. Unguarded, a token of `initial` (Tailwind's
  // documented way to REMOVE a theme value) would leave the marketing drawer
  // never closing at desktop and the sidebar never switching to its mobile
  // sheet — the exact states these queries exist to prevent, reached through
  // their own input. A `|| fallback` idiom does not cover it, because the token
  // is present, just not usable.
  if (isUsableLength(token)) return window.matchMedia(`(min-width: ${token})`)

  // LOUD IN DEV, because a silent fallback is how a wrong-but-plausible
  // breakpoint would ship. An absent token is the ordinary case in a context
  // with no stylesheet and is not worth warning about; a token that is present
  // and unusable means someone edited the theme into something this cannot read,
  // and they should hear about it at the moment they do it.
  if (token && import.meta.env.DEV) {
    console.warn(
      `[breakpoint] --breakpoint-md is "${token}", which is not a length this browser can evaluate in a media query. ` +
        `Falling back to ${MD_FALLBACK}. Until this is fixed, JavaScript and the md: classes switch at DIFFERENT widths, ` +
        `which is how the mobile nav became unreachable once before.`,
    )
  }
  return window.matchMedia(`(min-width: ${MD_FALLBACK})`)
}
