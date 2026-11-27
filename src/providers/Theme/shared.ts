import type { Theme } from './types'

export const themeLocalStorageKey = 'payload-theme'

/**
 * The same-tab notification that the theme preference changed.
 *
 * ⚠ THIS EXISTS BECAUSE `storage` DOES NOT FIRE IN THE TAB THAT WROTE IT. That
 * is the whole of the DOM `storage` event's contract: it notifies OTHER
 * documents, never the one that called `setItem`. So a listener on `storage`
 * alone sees a theme change made in another tab and is deaf to the one made
 * three elements away in its own.
 *
 * That gap is load-bearing on `/demo` (demo-parity AC 6). The design checkpoint
 * cut the in-frame theme control, leaving the marketing nav as the only switch,
 * so the nav and the framed reader sit in ONE document. Without this event the
 * two would visibly disagree after the first toggle, which is the exact failure
 * that cutting the second control was meant to avoid.
 *
 * Every writer of `themeLocalStorageKey` must dispatch it; every same-document
 * reader listens for it AND for `storage`, so both the same-tab and cross-tab
 * paths are covered.
 */
export const themeChangeEvent = 'riverbed:theme-change'

export type ThemePref = 'system' | 'light' | 'dark'

/**
 * Apply a theme preference: write the shared key, stamp `<html>`, announce it.
 *
 * ⚠ THE CANONICAL WRITER, AND IT LIVES BESIDE THE CONTRACT ON PURPOSE. It was a
 * private function inside `src/components/MarketingLayout.tsx`, which made two
 * things impossible: nothing could unit-test that the announcement is actually
 * dispatched, and a SECOND writer added elsewhere had no obvious thing to reuse.
 * The rule under `themeChangeEvent` says every writer must announce; a rule with
 * no shared implementation is a rule someone forgets.
 *
 * Found by mutation-testing step 6's gate: deleting the `dispatchEvent` call
 * from the old private version failed NOTHING, because the subscriber's test
 * raised the event itself. A test that raises the event it is checking for
 * proves the listener works and says nothing about the writer.
 *
 * An explicit choice writes `data-theme` plus the shared `payload-theme` key;
 * `system` REMOVES the key and follows `prefers-color-scheme`. The key is shared
 * with the app, so a choice made in the marketing chrome carries into the reader
 * and back.
 */
export function applyThemePref(pref: ThemePref): void {
  if (pref === 'system') {
    try {
      window.localStorage.removeItem(themeLocalStorageKey)
    } catch {
      // localStorage can throw in private modes; the attribute flip still applies.
    }
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
  } else {
    try {
      window.localStorage.setItem(themeLocalStorageKey, pref)
    } catch {
      // see above
    }
    document.documentElement.setAttribute('data-theme', pref)
  }
  // Dispatched AFTER the write and the stamp, in BOTH branches, so a listener
  // that re-reads storage on this event can never observe the previous value.
  // The `system` branch removes the key, and that is a change subscribers must
  // hear about too — announcing only on the explicit branches would leave a
  // subscriber stuck on the last explicit choice when the control returns to
  // system.
  window.dispatchEvent(new CustomEvent(themeChangeEvent, { detail: pref }))
}

export const defaultTheme = 'light'

export const getImplicitPreference = (): Theme | null => {
  const mediaQuery = '(prefers-color-scheme: dark)'
  const mql = window.matchMedia(mediaQuery)
  const hasImplicitPreference = typeof mql.matches === 'boolean'

  if (hasImplicitPreference) {
    return mql.matches ? 'dark' : 'light'
  }

  return null
}
