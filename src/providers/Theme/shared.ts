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
 * The last choice that storage refused to take, or null when storage holds it.
 *
 * Storage throws when the browser blocks it (Safari private browsing, a
 * cookie-blocking extension). The page still changes theme there, so the choice
 * is kept here for the life of the page and every control can still show it.
 */
let unsavedPref: ThemePref | null = null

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
      unsavedPref = null
    } catch {
      // localStorage can throw in private modes; the attribute flip still applies.
      unsavedPref = pref
    }
    document.documentElement.setAttribute('data-theme', getImplicitPreference())
  } else {
    try {
      window.localStorage.setItem(themeLocalStorageKey, pref)
      unsavedPref = null
    } catch {
      // see above
      unsavedPref = pref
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

/**
 * Read the stored theme preference.
 *
 * ABSENCE IS `'system'`, and it is the only value the key never holds: an
 * explicit light or dark choice writes the key, and choosing system REMOVES it
 * (see `applyThemePref` above). So a missing key is not a missing preference, it
 * is the system preference, and defaulting to `'light'` here would make the nav
 * and the frame disagree for every visitor who has never touched the control.
 *
 * A choice storage refused wins over storage, because it is newer than anything
 * storage can hold.
 *
 * Any OTHER value is also `'system'`. The key is shared with Payload's own theme
 * provider and is reachable from the browser console, so it is not guaranteed to
 * hold one of the three; an unrecognised string must degrade to the neutral
 * choice rather than be stamped onto `data-theme` as-is.
 */
export function readThemePref(): ThemePref {
  // The server has no stored choice to read. A component that is server rendered
  // must also pass 'system' as its server snapshot, or the first client render
  // reads the stored value and does not match the HTML.
  if (typeof window === 'undefined') return 'system'
  if (unsavedPref !== null) return unsavedPref
  let stored: string | null = null
  try {
    stored = window.localStorage.getItem(themeLocalStorageKey)
  } catch {
    // localStorage throws in some private modes. A theme read is not worth
    // failing a render over, and 'system' is the right answer when the store
    // cannot be consulted at all.
  }
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

/**
 * Subscribe to theme changes, and return an unsubscribe function.
 *
 * ⚠ TWO EVENTS, NOT ONE, AND NEITHER IS REDUNDANT.
 *
 *  * `storage` fires in OTHER documents when a tab writes the key. It is how a
 *    theme changed in a second tab reaches this one, and it is the only one of
 *    the two that crosses a document boundary.
 *  * `themeChangeEvent` fires in the SAME document, because `storage`
 *    deliberately does not. `/demo` renders the marketing nav and the framed
 *    reader in one document, and the design checkpoint left that nav as the only
 *    theme control on the page, so the same-tab path is the ONE that matters
 *    most there — and it is exactly the path a `storage`-only implementation is
 *    deaf to.
 *
 * The callback receives the re-READ value rather than the event's payload, so
 * both paths deliver the same thing and neither has to trust a `detail` field it
 * did not write.
 */
export function subscribeThemePref(onChange: (pref: ThemePref) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const notify = () => onChange(readThemePref())
  window.addEventListener('storage', notify)
  window.addEventListener(themeChangeEvent, notify)
  return () => {
    window.removeEventListener('storage', notify)
    window.removeEventListener(themeChangeEvent, notify)
  }
}

/**
 * Keep `<html>` on the theme another tab chooses, and return a function that stops.
 *
 * `applyThemePref` stamps only the page it runs in. Without this, a switch here
 * hears about the other tab's choice and shows it, on a page that did not change.
 */
export function followThemeOfOtherTabs(): () => void {
  const follow = () => {
    const pref = readThemePref()
    document.documentElement.setAttribute('data-theme', pref === 'system' ? getImplicitPreference() : pref)
  }
  window.addEventListener('storage', follow)
  return () => window.removeEventListener('storage', follow)
}

export const getImplicitPreference = (): 'dark' | 'light' =>
  window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
