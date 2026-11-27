import { Check, MailOpen, Rss, Search, Star, TriangleAlert, type LucideIcon } from 'lucide-react'
import React from 'react'

// The empty-state surface (AC 22), built to the signed-off Claude Design
// component (docs/design/components/EmptyState.d.ts + .jsx). One flexible
// component with seven stock variants; the load-bearing nuance is no-feeds (a CTA
// that fixes it) vs all-caught-up (deliberately no action, a satisfied state).
// A large serif headline + a sans body + a tinted glyph, optionally a primary
// CTA and/or a low-emphasis soft link.

type EmptyStateVariant = 'no-feeds' | 'all-caught-up' | 'no-unread' | 'no-results' | 'no-saved' | 'offline' | 'error'
type EmptyTone = 'primary' | 'success' | 'ember' | 'destructive' | 'muted'
type Glyph = 'feeds' | 'caught' | 'read' | 'search' | 'star' | 'offline' | 'error'

interface EmptyAction {
  label: string
  id?: string
  /** "secondary" renders an outline button; default is the filled primary */
  variant?: 'primary' | 'secondary'
  /** set false to drop the leading "+" glyph */
  icon?: boolean
}
interface EmptySoftLink {
  label: string
  id?: string
}
interface EmptyStateProps {
  variant?: EmptyStateVariant
  glyph?: Glyph
  tone?: EmptyTone
  title?: string
  body?: string
  /** primary CTA button; all-caught-up intentionally has none */
  action?: EmptyAction | null
  /** low-emphasis text button, e.g. a soft "Show all" affordance */
  link?: EmptySoftLink | null
  /** tighter padding + smaller type for inline/panel use */
  compact?: boolean
  onAction?: (id?: string) => void
  onLink?: (id?: string) => void
}

const GLYPH_ICON: Record<Glyph, LucideIcon> = {
  feeds: Rss,
  caught: Check,
  read: MailOpen,
  search: Search,
  star: Star,
  offline: TriangleAlert,
  error: TriangleAlert,
}

// The tinted glyph square: fg is the tone's own color, bg a soft wash of it.
// color-mix keeps the wash tied to the token so it tracks theme automatically.
const TONE: Record<EmptyTone, { fg: string; bg: string }> = {
  primary: { fg: 'var(--primary)', bg: 'var(--accent)' },
  success: { fg: 'var(--success)', bg: 'color-mix(in oklab, var(--success) 15%, transparent)' },
  ember: { fg: 'var(--ember-strong)', bg: 'color-mix(in oklab, var(--ember) 20%, transparent)' },
  destructive: { fg: 'var(--destructive)', bg: 'color-mix(in oklab, var(--destructive) 14%, transparent)' },
  muted: { fg: 'var(--muted-foreground)', bg: 'var(--muted)' },
}

const PRESETS: Record<EmptyStateVariant, { glyph: Glyph; tone: EmptyTone; title: string; body: string; action?: EmptyAction; link?: EmptySoftLink }> = {
  'no-feeds': {
    glyph: 'feeds',
    tone: 'primary',
    title: 'No feeds yet',
    body: 'Subscribe to a site or import an OPML file and its stories will collect here.',
    action: { label: 'Add your first feed', id: 'add-feed' },
  },
  'all-caught-up': {
    glyph: 'caught',
    tone: 'success',
    title: "You're all caught up",
    body: 'Nothing new since your last visit. New stories will appear here as your feeds refresh.',
    // no action, by design
  },
  'no-unread': {
    glyph: 'read',
    tone: 'muted',
    title: 'Nothing unread here',
    body: 'Every story in this feed has been read. Switch to All to see them again.',
    link: { label: 'Show all stories', id: 'show-all' },
  },
  'no-results': {
    glyph: 'search',
    tone: 'muted',
    title: 'No matches',
    body: 'No stories match your search. Try a different term or clear the filter.',
    link: { label: 'Clear search', id: 'clear-search' },
  },
  'no-saved': {
    glyph: 'star',
    tone: 'ember',
    title: 'Nothing saved',
    body: "Star a story while reading and it'll be waiting for you here.",
  },
  // RVBD #140. A read that FAILED, which is a different claim from `offline`
  // below and must not borrow it. A status code does not prove the browser lost
  // its network, and a 500 from a server that answered is not an offline
  // browser; `offline` stays unused and unchanged until something can prove what
  // it asserts.
  error: {
    glyph: 'error',
    tone: 'destructive',
    title: 'Could not load your items.',
    body: 'The list could not be read from the server.',
    action: { label: 'Try again', id: 'retry', variant: 'secondary', icon: false },
  },
  offline: {
    glyph: 'offline',
    tone: 'destructive',
    title: "Can't reach your feeds",
    body: 'You appear to be offline. Cached stories are still readable; new ones will sync when you reconnect.',
    action: { label: 'Try again', id: 'retry', variant: 'secondary' },
  },
}

export function EmptyState(props: EmptyStateProps) {
  const preset = PRESETS[props.variant ?? 'all-caught-up']
  const {
    glyph = preset.glyph,
    tone = preset.tone,
    title = preset.title,
    body = preset.body,
    action = preset.action ?? null,
    link = preset.link ?? null,
    compact = false,
    onAction,
    onLink,
  } = props

  const t = TONE[tone]
  const Icon = GLYPH_ICON[glyph]

  return (
    <div
      role="status"
      data-testid="empty-state"
      data-variant={props.variant ?? 'all-caught-up'}
      className={`flex h-full w-full flex-col items-center justify-center bg-background text-center font-sans text-foreground ${
        compact ? 'px-6 py-8' : 'px-8 py-12'
      }`}
    >
      <div
        aria-hidden
        className={`grid place-items-center rounded-xl ${compact ? 'mb-4 h-[52px] w-[52px]' : 'mb-[22px] h-[68px] w-[68px]'}`}
        // allowlist: tone tint is a runtime color-mix on a CSS var, not a static class
        style={{ background: t.bg, color: t.fg }}
      >
        <Icon className={compact ? 'h-[22px] w-[22px]' : 'h-[26px] w-[26px]'} strokeWidth={1.6} />
      </div>

      <h2
        data-testid="empty-title"
        className={`m-0 text-balance font-serif font-bold tracking-[-0.02em] text-foreground ${compact ? 'text-xl leading-tight' : 'text-[1.55rem] leading-tight'}`}
      >
        {title}
      </h2>

      {body ? (
        <p className={`mt-2 max-w-[380px] text-pretty leading-relaxed text-muted-foreground ${compact ? 'text-sm' : 'text-[0.95rem]'}`}>{body}</p>
      ) : null}

      {action ? (
        <button
          type="button"
          data-testid="empty-action"
          data-action-id={action.id}
          onClick={() => onAction?.(action.id)}
          className={`inline-flex items-center gap-2 whitespace-nowrap rounded-md font-semibold transition-[filter] hover:brightness-95 ${
            compact ? 'mt-3.5 px-4 py-2 text-[0.8rem]' : 'mt-[22px] px-5 py-2.5 text-sm'
          } ${
            action.variant === 'secondary'
              ? 'border border-border bg-card text-foreground'
              : 'bg-primary text-primary-foreground'
          }`}
        >
          {action.icon !== false ? <span className="-mt-px text-base leading-none">+</span> : null}
          {action.label}
        </button>
      ) : null}

      {link ? (
        <button
          type="button"
          data-testid="empty-link"
          data-link-id={link.id}
          onClick={() => onLink?.(link.id)}
          className={`rounded-sm px-1.5 py-1 font-semibold text-primary hover:underline ${compact ? 'mt-3 text-[0.8rem]' : 'mt-[18px] text-sm'}`}
        >
          {link.label}
        </button>
      ) : null}
    </div>
  )
}
