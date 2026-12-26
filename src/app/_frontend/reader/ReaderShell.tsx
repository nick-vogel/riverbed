// The reading surface's SHELL: the root box, the sidebar frame, the main
// column's chrome, and the slot the main pane renders into.
//
// EXTRACTED VERBATIM from `reader.tsx` at `918705e`. Every class string on every
// element here is the one the route rendered; what changed is that the parts
// which differ between the two routes arrive as SLOTS rather than being written
// out inline.
//
// WHY A `children` SLOT AND NOT A VIEW SWITCH. `/reader` has six views and
// `/demo` has three. A shell that switched on the view would have to name
// `'settings' | 'manage-feeds' | 'account'`, which is route identity inside a
// shared module and exactly what AC 3 forbids. So the host renders its own views
// into `children`, and the only thing this module learns is `activeView`: which
// of the three SHARED views is open, or merely that a host view is.
//
// That discriminant is not decoration. It decides whether the scope strip and
// the action bar render at all, because both are meaningless outside the unread
// view. Whether they render WHEN it is the unread view stays with the caller:
// `reader.tsx` also requires the user to have folders, and that is the route's
// knowledge.
//
// ⚠ `data-testid="reader-shell"` is NEW, on the root that had none, and
// `data-reader-root` stays exactly where it was. Several gates select on
// `[data-reader-root]` and one asserts the viewport lock it carries.

import React from 'react'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { Toaster } from '@/components/ui/sonner'
import { resolveCapabilities, type ActiveView, type ReaderCapabilities, type ThemePref } from './adapter'

type ReaderShellProps = {
  activeView: ActiveView
  /**
   * The resolved light/dark override, stamped on the root as `data-theme`.
   *
   * `null` means "follow the system", which renders NO attribute rather than
   * `data-theme="system"` — the CSS keys off the attribute's presence.
   */
  themeOverride: 'dark' | 'light' | null
  /** The preference the toaster is themed with; 'system' when there is no override. */
  themePref: ThemePref | 'system'

  sidebarOpen: boolean
  onSidebarOpenChange: (open: boolean) => void

  /** Host-owned strips above the shell body: the passkey prompts, the template warning. */
  banners?: React.ReactNode
  sidebar: React.ReactNode
  toolbar: React.ReactNode
  /** Rendered only in the unread view; pass null to withhold it there too. */
  scopeStrip?: React.ReactNode
  /** Rendered only in the unread view; pass null to withhold it there too. */
  actionBar?: React.ReactNode
  /** The main pane. The host renders its own views here. */
  children: React.ReactNode
  /** Portals and dialogs the host owns: the add-feed dialog, the article sheet. */
  overlays?: React.ReactNode

  capabilities: ReaderCapabilities
}

export function ReaderShell({
  activeView,
  themeOverride,
  themePref,
  sidebarOpen,
  onSidebarOpenChange,
  banners,
  sidebar,
  toolbar,
  scopeStrip,
  actionBar,
  children,
  overlays,
  capabilities,
}: ReaderShellProps) {
  const inUnread = activeView.kind === 'shared' && activeView.view === 'unread'
  // ⚠ THIS PROP WAS REQUIRED AND UNREAD until the phase-1 review caught it, and
  // an ignored capability is worse than an absent one: a route could pass
  // `layout: { landmark: 'region' }` and get a `<main>` anyway, with nothing to
  // say so. `landmark` and `sizing` are honoured HERE because they describe the
  // shell's own root box.
  //
  // ⚠ `containment` AND `portalContainer` ARE DELIBERATELY NOT READ IN THIS
  // FILE, and their absence is not an oversight to fix. They describe surfaces
  // that leave this subtree through a portal — the article sheet and the mobile
  // sidebar drawer — and neither is rendered here: the sheet arrives through
  // the `overlays` slot, and the drawer lives inside `ui/sidebar.tsx` under the
  // `sidebar` slot. `ReaderArticleSheet` and `ReaderSidebar` read them instead,
  // both through `resolveContainment`. Reading them here would give this module
  // two members it could only pass along, and a reader looking for who honours
  // them would stop at the wrong file.
  const { landmark, sizing } = resolveCapabilities(capabilities).layout
  // ⚠ `sizing` DECIDES WHETHER THE SHELL MEASURES ITSELF AGAINST THE VIEWPORT OR
  // ITS PARENT, and nothing else here changes.
  //
  // `'viewport'` is `/reader`: the shell IS the page, so `h-dvh` locks it to the
  // window and the content area is the only scroller. A framed host has already
  // sized the box this renders into, so `h-dvh` would overflow it by exactly the
  // difference between the viewport and the frame — a 520px frame with a
  // window-tall shell spilling out of it, which reads as a broken page rather
  // than as a missing capability.
  //
  // The ROUTE owns the frame's own height, because the frame is the route's
  // layout; this member only tells the shell to stop claiming the viewport. The
  // two must agree, which is why the route passes the same pair it sizes with.
  //
  // ⚠ BOTH CLASS NAMES STAY WHOLE STRING LITERALS. Tailwind v4 scans source
  // text, so `h-${x}` would emit no rule and silently give the shell no height.
  // The ternary is what keeps them scannable; do not "simplify" it into an
  // interpolation. `reader/adapter.ts`'s `FRAME_HEIGHT_CLASSES` carries the same
  // warning for the frame's own height.
  const framed = sizing !== 'viewport'
  const rootHeightClass = framed ? 'h-full' : 'h-dvh'
  // `'region'` CARRIES AN ACCESSIBLE NAME OR IT IS AN A11Y NO-OP: a `section`
  // with no name is not exposed as a landmark at all. The NAME comes from the
  // capability rather than from here, so this module never learns which route it
  // is rendering for.
  const Landmark = landmark === 'main' ? 'main' : 'section'
  const landmarkProps = landmark === 'main' ? {} : { 'aria-label': landmark.label }
  return (
    <div data-testid="reader-shell" data-reader-root data-theme={themeOverride ?? undefined} className={`flex ${rootHeightClass} flex-col overflow-hidden bg-background text-foreground`}>
      {banners}

      <SidebarProvider open={sidebarOpen} onOpenChange={onSidebarOpenChange} className="!min-h-0 min-w-0 flex-1">
        {sidebar}

        {/* ⚠ `as="div"` IS LOAD-BEARING. `SidebarInset` is a `<main>` by
            default, and the landmark element below is the one that honours
            `capabilities.layout.landmark`. Leaving the default gave `/reader`
            two nested `<main>` elements and left `/demo` with a `<main>` it had
            explicitly asked not to have — the capability defeated by its own
            wrapper. Only the tag name changes; the element, its classes and its
            children are the same. */}
        <SidebarInset as="div" className="min-h-0 min-w-0 overflow-hidden">
        <Landmark {...landmarkProps} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden font-sans">
          {toolbar}
          {/* Where you are, how much is left, and what you can do about it, as ONE
              head. The two stay separate modules in this order (scope name, then
              actions, then the list); what they share is the row, and the
              actions drop under the name when a phone has no room for both. */}
          {inUnread && (scopeStrip || actionBar) && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3 sm:py-5">
              {scopeStrip}
              {actionBar}
            </div>
          )}
          {/* The content area fills the remaining height and is the ONLY thing
              that scrolls, so the browser never double-scrolls. What the shell
              is locked TO depends on `rootHeightClass` above and the two are not
              interchangeable: `h-dvh` on `/reader` locks it to the viewport,
              while `h-full` under `containment: 'framed'` locks it to the
              frame the route sized. `overflow-hidden` is what both branches
              share. */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {children}
          </div>
        </Landmark>
        </SidebarInset>
      </SidebarProvider>

      {/* Toast host (OPML import progress runs here, not in the dialog). Themed
          to match the reader's own light/dark override. */}
      <Toaster theme={themePref} position="bottom-right" />

      {overlays}
    </div>
  )
}
