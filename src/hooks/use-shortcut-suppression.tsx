import * as React from "react"

/**
 * "Does an outer surface own the keyboard right now?" (AC 20).
 *
 * `/demo` puts the reading surface inside `MarketingLayout`, so at phone width
 * the page has TWO drawers: the site nav's, and the reader's own sidebar drawer
 * inside the frame. While the site nav's drawer is open, the reader's keyboard
 * shortcuts must do nothing, or a visitor pressing `Cmd/Ctrl+B` behind an open
 * site drawer reaches a two-drawer state the modality decision says is
 * unreachable.
 *
 * ⚠ A CONTEXT RATHER THAN A PROP, AND THE REASON IS STRUCTURAL. `MarketingLayout`
 * takes `children` as an already-instantiated `React.ReactNode`, so it has no
 * element to hand a prop to; `SidebarProvider` is rendered by `ReaderShell` from
 * deep inside that tree. `SidebarInset`'s `as` prop is not a precedent, because
 * `ReaderShell` renders `SidebarInset` in its own return statement, which is the
 * easy same-tree case.
 *
 * ⚠ THE `false` DEFAULT IS WHAT KEEPS AC 2 TRUE, and it is reached structurally
 * rather than by anyone remembering to pass it. `/reader` never renders
 * `MarketingLayout`, so there is no provider above it, so every consumer reads
 * `false` and neither the DOM nor the shortcuts move. Do not replace this with a
 * route check inside a shared primitive.
 *
 * ⚠ NAMED FOR THE PROPERTY, NOT FOR THE OWNER. An earlier draft called this the
 * site-drawer signal, which would have put marketing identity inside
 * `ui/sidebar.tsx`. The primitive does not need to know WHICH surface has the
 * viewport, only that one does.
 */
const ShortcutSuppressionContext = React.createContext(false)

export function ShortcutSuppressionProvider({
  suppressed,
  children,
}: {
  suppressed: boolean
  children: React.ReactNode
}) {
  return <ShortcutSuppressionContext.Provider value={suppressed}>{children}</ShortcutSuppressionContext.Provider>
}

export function useShortcutsSuppressed(): boolean {
  return React.useContext(ShortcutSuppressionContext)
}
