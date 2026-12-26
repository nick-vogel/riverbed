// The main column's toolbar: one sidebar trigger on the left, and the reading
// controls on the right.
//
// The active view arrives as `inUnread`, derived from the `activeView`
// discriminant, rather than as the view name: a shared module must never name a
// view only `/reader` has.
//
// `/demo` hides the theme control through `capabilities.themeControl`: the site
// nav owns theme there, and a second switch can visibly disagree with the first.
// The control still exists here, for `/reader`.

import React from 'react'
import { LayoutGrid, List, Monitor, Moon, Rows2, Rows3, Rows4, Sun } from 'lucide-react'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { resolveCapabilities, type ActiveView, type Density, type Layout, type Mode, type ReaderCapabilities, type ThemePref } from './adapter'

// A compact icon button for the toolbar's segmented controls (quiet neutral
// chips on a --secondary track; active = raised card + shadow). Matches the
// approved Confluence direction: chrome is the neutral shell, brand-blue is
// reserved for the logo + accents, never a painted control bar.
function segBtnClass(active: boolean): string {
  return [
    'inline-flex h-7 w-8 items-center justify-center rounded transition-colors pointer-coarse:h-9',
    active ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
  ].join(' ')
}

type ReaderToolbarProps = {
  activeView: ActiveView
  sidebarCollapsed: boolean
  defaultMode: Mode
  setDefaultModePref: (next: Mode) => void | Promise<void>
  layout: Layout
  setLayoutPref: (next: Layout) => void | Promise<void>
  density: Density
  setDensityPref: (next: Density) => void | Promise<void>
  pref: ThemePref
  setTheme: (next: ThemePref) => void | Promise<void>
  /** Disables the theme control while a preference write is in flight. */
  busy: boolean
  capabilities: ReaderCapabilities
}

export function ReaderToolbar({
  activeView,
  sidebarCollapsed,
  defaultMode,
  setDefaultModePref,
  layout,
  setLayoutPref,
  density,
  setDensityPref,
  pref,
  setTheme,
  busy,
  capabilities,
}: ReaderToolbarProps) {
  const inUnread = activeView.kind === 'shared' && activeView.view === 'unread'
  // Resolved against the exhaustive defaults table, so this module never states
  // a default of its own. Adding a capability member without a default there
  // fails `pnpm typecheck`.
  const showThemeControl = resolveCapabilities(capabilities).themeControl
  // Main-column toolbar: a single sidebar trigger — the SAME control on
  // mobile (opens the off-canvas drawer) and desktop (toggles the icon rail),
  // always in this one spot, never relocating (AC 12) — then the reading mode,
  // with the layout/density/theme controls on the right.
  return (
    <div data-testid="reader-toolbar" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-2 sm:px-4 sm:py-3">
      <SidebarTrigger data-testid="sidebar-toggle" aria-label="Toggle sidebar" aria-pressed={sidebarCollapsed} className="-ml-1" />
      {/* The reader's extra theme switch makes the controls too wide for one
          phone row. Let mode sit beside the trigger and wrap the view controls
          together. The narrower framed demo fits all controls below the trigger. */}
      <div className={`min-w-0 flex-wrap items-center gap-2 md:flex md:flex-1 md:basis-auto ${showThemeControl ? 'contents' : 'flex basis-full'}`}>
      {/* Mode/layout/density only affect the reading list, so they show ONLY in
          the unread view — in Outbox/Recently Read/Settings they'd be inert, so
          they disappear there (Nick, 2026-07-21). Theme (below) is global and
          always shown. */}
      {inUnread && (
        <>
      {/* River/Triage mode (AC 5): a LABELED switch (not an icon) so the mode is
          discoverable at a glance, and GLOBAL — feed-independent. Placement in the
          toolbar cluster is Nick's call at the AC 11 walkthrough. */}
      <div role="group" aria-label="Reading mode" className="flex items-center gap-0.5 rounded-md bg-secondary p-0.5" data-testid="mode-toggle">
        {(
          [
            ['river', 'River'],
            ['triage', 'Triage'],
          ] as const
        ).map(([opt, label]) => (
          <button
            key={opt}
            type="button"
            data-testid={`mode-${opt}`}
            title={opt === 'river' ? 'River: auto-mark items read as you scroll past' : 'Triage: you mark items read yourself'}
            onClick={() => void setDefaultModePref(opt)}
            aria-pressed={defaultMode === opt}
            className={[
              'inline-flex h-7 items-center rounded px-2.5 text-[0.78rem] font-medium transition-colors pointer-coarse:h-9',
              defaultMode === opt ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            ].join(' ')}
          >
            {label}
          </button>
        ))}
      </div>
      <p data-testid="mode-hint" className="hidden text-[0.78rem] text-muted-foreground lg:block">
        {defaultMode === 'river' ? 'Scroll past to mark as read' : 'You mark each story yourself'}
      </p>
        </>
      )}
      <div className={`flex flex-wrap items-center gap-2 ${inUnread ? 'md:ml-auto' : 'ml-auto'}`}>
      {inUnread && (
        <>
      <div role="group" aria-label="Layout" className="flex items-center gap-0.5 rounded-md bg-secondary p-0.5" data-testid="layout-toggle">
        {(
          [
            ['list', List, 'List'],
            ['grid', LayoutGrid, 'Grid'],
          ] as const
        ).map(([opt, Icon, label]) => (
          <button
            key={opt}
            type="button"
            data-testid={`layout-${opt}`}
            aria-label={label}
            title={label}
            onClick={() => void setLayoutPref(opt)}
            aria-pressed={layout === opt}
            className={segBtnClass(layout === opt)}
          >
            <Icon className="h-4 w-4" />
          </button>
        ))}
      </div>
      {/* Density applies to the list layout only (AC 27): the control is
          absent, hence inert, on grid. */}
      {layout === 'list' && (
        <div role="group" aria-label="Density" className="flex items-center gap-0.5 rounded-md bg-secondary p-0.5" data-testid="density-toggle">
          {(
            [
              ['condensed', Rows4, 'Condensed'],
              ['comfortable', Rows3, 'Comfortable'],
              ['full', Rows2, 'Full'],
            ] as const
          ).map(([opt, Icon, label]) => (
            <button
              key={opt}
              type="button"
              data-testid={`density-${opt}`}
              aria-label={label}
              title={label}
              onClick={() => void setDensityPref(opt)}
              aria-pressed={density === opt}
              className={segBtnClass(density === opt)}
            >
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </div>
      )}
        </>
      )}
      {showThemeControl && (
        // ⚠ `reader-theme-*`, NOT `theme-*`, and the prefix is load-bearing.
        // `MarketingLayout` renders its own two theme controls as `theme-toggle`
        // and `theme-toggle-mobile`, and from phase 3 it wraps `/demo`. Sharing
        // the testid made two different controls indistinguishable on one page,
        // which broke `gate-demo-shell.mjs`'s "no toolbar theme control" count
        // and, worse, made `gate-demo-stateless.mjs` click the MARKETING control
        // and fail on the `payload-theme` it legitimately writes. AC 18 asks for
        // the distinct testid by name so the two stay separable.
        <div role="group" aria-label="Theme" className="flex items-center gap-0.5 rounded-md bg-secondary p-0.5" data-testid="reader-theme-toggle">
          {(
            [
              ['system', Monitor, 'System'],
              ['light', Sun, 'Light'],
              ['dark', Moon, 'Dark'],
            ] as const
          ).map(([opt, Icon, label]) => (
            <button
              key={opt}
              type="button"
              disabled={busy}
              data-testid={`reader-theme-${opt}`}
              aria-label={label}
              title={label}
              onClick={() => void setTheme(opt)}
              aria-pressed={pref === opt}
              className={segBtnClass(pref === opt)}
            >
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </div>
      )}
    </div>
      </div>
    </div>
  )
}
