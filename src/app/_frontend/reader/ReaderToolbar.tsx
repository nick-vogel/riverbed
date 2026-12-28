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
import { LayoutGrid, List, Monitor, Moon, Rows2, Rows3, Rows4, Sun, type LucideIcon } from 'lucide-react'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { resolveCapabilities, type ActiveView, type Density, type Layout, type Mode, type ReaderCapabilities, type ThemePref } from './adapter'

// One of the toolbar's segmented controls (quiet neutral chips on a --secondary
// track; active = raised card + shadow). Matches the approved Confluence
// direction: chrome is the neutral shell, brand-blue is reserved for the logo +
// accents, never a painted control bar. An option with an icon shows only the
// icon and takes its name from the label. One without shows the label as text.
function SegmentedControl<T extends string>({ label, testid, optionTestid, options, value, onChange, disabled }: {
  label: string
  testid: string
  /** Each option's test id is this, a hyphen and the option's value. */
  optionTestid: string
  options: readonly { value: T; label: string; title?: string; Icon?: LucideIcon }[]
  value: T
  onChange: (next: T) => void | Promise<void>
  disabled?: boolean
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-0.5 rounded-md bg-secondary p-0.5" data-testid={testid}>
      {options.map(({ value: opt, label: name, title = name, Icon }) => (
        <button
          key={opt}
          type="button"
          disabled={disabled}
          data-testid={`${optionTestid}-${opt}`}
          aria-label={Icon && name}
          title={title}
          onClick={() => void onChange(opt)} // the setter reports its own failure
          aria-pressed={value === opt}
          className={[
            'inline-flex h-7 items-center rounded transition-colors pointer-coarse:h-9',
            Icon ? 'w-8 justify-center' : 'px-2.5 text-[0.78rem] font-medium',
            value === opt ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
          ].join(' ')}
        >
          {Icon ? <Icon className="h-4 w-4" /> : name}
        </button>
      ))}
    </div>
  )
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
      <SegmentedControl
        label="Reading mode"
        testid="mode-toggle"
        optionTestid="mode"
        options={[
          { value: 'river', label: 'River', title: 'River: auto-mark items read as you scroll past' },
          { value: 'triage', label: 'Triage', title: 'Triage: you mark items read yourself' },
        ]}
        value={defaultMode}
        onChange={setDefaultModePref}
      />
      <p data-testid="mode-hint" className="hidden text-[0.78rem] text-muted-foreground lg:block">
        {defaultMode === 'river' ? 'Scroll past to mark as read' : 'You mark each story yourself'}
      </p>
        </>
      )}
      <div className={`flex flex-wrap items-center gap-2 ${inUnread ? 'md:ml-auto' : 'ml-auto'}`}>
      {inUnread && (
        <>
      <SegmentedControl
        label="Layout"
        testid="layout-toggle"
        optionTestid="layout"
        options={[
          { value: 'list', label: 'List', Icon: List },
          { value: 'grid', label: 'Grid', Icon: LayoutGrid },
        ]}
        value={layout}
        onChange={setLayoutPref}
      />
      {/* Density applies to the list layout only (AC 27): the control is
          absent, hence inert, on grid. */}
      {layout === 'list' && (
        <SegmentedControl
          label="Density"
          testid="density-toggle"
          optionTestid="density"
          options={[
            { value: 'condensed', label: 'Condensed', Icon: Rows4 },
            { value: 'comfortable', label: 'Comfortable', Icon: Rows3 },
            { value: 'full', label: 'Full', Icon: Rows2 },
          ]}
          value={density}
          onChange={setDensityPref}
        />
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
        <SegmentedControl
          label="Theme"
          testid="reader-theme-toggle"
          optionTestid="reader-theme"
          options={[
            { value: 'system', label: 'System', Icon: Monitor },
            { value: 'light', label: 'Light', Icon: Sun },
            { value: 'dark', label: 'Dark', Icon: Moon },
          ]}
          value={pref}
          onChange={setTheme}
          disabled={busy}
        />
      )}
    </div>
      </div>
    </div>
  )
}
