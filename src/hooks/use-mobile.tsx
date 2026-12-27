import * as React from "react"

import { mdMediaQuery } from "../lib/breakpoint"

/**
 * "Is the viewport below the `md` breakpoint?" — the JS half of a switch whose
 * other half is a `md:` class, so the two MUST ask the same question.
 *
 * This used to hardcode `768` and read `window.innerWidth`, which disagreed with
 * the CSS for any reader whose browser default font size is not 16px, because
 * `md` is declared in `rem` and a media query resolves `rem` against that
 * default. At Chrome's "Very large" (24px) the CSS `md` is 1152px, so in a
 * 1000px window this hook returned false, `Sidebar` rendered its DESKTOP branch,
 * and that branch's root is `hidden ... md:block` — which did not apply either.
 * The reader's entire primary navigation (feeds, folders, All Unread, Saved,
 * Outbox, settings) was unreachable: the mobile `Sheet` was never rendered and
 * the lone `SidebarTrigger` toggled a `display:none` element. Nothing threw.
 *
 * Derived by INVERTING the `md:` query rather than building a `max-width` one,
 * so the boundary cannot drift by a pixel between the two.
 */
export function useIsMobile(): boolean {
  // `false` on the server and during hydration, so the first client render
  // matches the server's HTML.
  return React.useSyncExternalStore(subscribe, isBelowMd, () => false)
}

// The query the live subscription watches. `mdMediaQuery` reads a computed style
// to build it, which is too much to repeat on every render of the sidebar.
let watched: MediaQueryList | null = null

// Read from the query, never from `innerWidth`: comparing that against a px
// literal disagrees with the `md:` classes at a raised font size.
const isBelowMd = (): boolean => !(watched ?? mdMediaQuery()).matches

function subscribe(onChange: () => void): () => void {
  const query = mdMediaQuery()
  watched = query
  query.addEventListener("change", onChange)
  return () => {
    query.removeEventListener("change", onChange)
    if (watched === query) watched = null
  }
}
