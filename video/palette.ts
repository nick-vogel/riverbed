// The video's colours, one entry per theme.
//
// WHY THIS FILE EXISTS. Until 2026-08-03 `Walkthrough.tsx` carried an inline
// `const C` of literal hex values, copied by hand out of globals.css's LIGHT
// tokens, with nothing checking them. That is how the walkthrough ended up
// light-only on a site that had grown a full dark theme and a theme toggle: a
// dark-mode visitor got a bright loop sitting in a dark hero. Adding a second
// hand-copied block for dark would have reproduced exactly that failure in a
// new place, so the duplication is now gated instead of merely repeated.
//
// `scripts/gate-video-palette.mjs` parses `[data-theme='light']` and
// `[data-theme='dark']` out of `src/globals.css` and fails when any value here
// disagrees, in EITHER direction (a key added here that no token backs, or a
// token that changed without this file following). src/globals.css is the
// source of truth; this file follows it.
//
// Remotion renders server-side and cannot read CSS custom properties, which is
// why these have to exist as data at all rather than being resolved from the
// stylesheet at render time.

/** Every key maps to one CSS custom property. See TOKEN_FOR_KEY below. */
export interface VideoPalette {
  bg: string
  fg: string
  card: string
  primary: string
  primaryFg: string
  muted: string
  mutedFg: string
  accent: string
  accentFg: string
  border: string
  ember: string
  emberStrong: string
  emberFg: string
  emberText: string
}

export type VideoTheme = 'light' | 'dark'

/**
 * The gate reads this map to know which token backs which key. Keeping it here
 * rather than in the gate means the mapping and the values cannot drift apart.
 */
export const TOKEN_FOR_KEY: Record<keyof VideoPalette, string> = {
  bg: '--background',
  fg: '--foreground',
  card: '--card',
  primary: '--primary',
  primaryFg: '--primary-foreground',
  muted: '--muted',
  mutedFg: '--muted-foreground',
  accent: '--accent',
  accentFg: '--accent-foreground',
  border: '--border',
  ember: '--ember',
  emberStrong: '--ember-strong',
  emberFg: '--ember-foreground',
  emberText: '--ember-text',
}

const light: VideoPalette = {
  bg: '#fbfcfd',
  fg: '#14232b',
  card: '#f1f5f7',
  primary: '#0e4d6e',
  primaryFg: '#ffffff',
  muted: '#eef3f6',
  mutedFg: '#5a6b73',
  accent: '#e1eaef',
  accentFg: '#14232b',
  border: '#dbe4e8',
  ember: '#d5772c',
  emberStrong: '#a85517',
  emberFg: '#ffffff',
  emberText: '#a85517',
}

const dark: VideoPalette = {
  bg: '#0c1417',
  fg: '#e7eef1',
  card: '#111c22',
  primary: '#58a6c9',
  primaryFg: '#06121a',
  muted: '#152229',
  mutedFg: '#8497a0',
  accent: '#17262e',
  accentFg: '#e7eef1',
  border: '#213139',
  ember: '#e68a45',
  emberStrong: '#b4601c',
  emberFg: '#ffffff',
  emberText: '#ec9b5e',
}

export const PALETTES: Record<VideoTheme, VideoPalette> = { light, dark }

// Type stacks are theme-independent, so they stay out of the gated palette and
// are not compared against any token.
export const FONT_SANS = "'Geist Sans', ui-sans-serif, system-ui, sans-serif"
export const FONT_SERIF = "'Source Serif 4', Georgia, 'Times New Roman', serif"
