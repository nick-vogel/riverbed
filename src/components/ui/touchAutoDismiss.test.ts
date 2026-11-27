import { describe, expect, it } from 'vitest'

import { AUTO_DISMISS_GRACE_MS, autoDismissDelay, toastStateKey } from './touchAutoDismiss'

const DEFAULT = 3000

describe('autoDismissDelay', () => {
  it('never dismisses a loading toast, whatever duration it carries', () => {
    expect(autoDismissDelay({ id: 1, type: 'loading' }, DEFAULT)).toBeNull()
    expect(autoDismissDelay({ id: 1, type: 'loading', duration: 1000 }, DEFAULT)).toBeNull()
  })

  it('never dismisses an explicitly infinite toast', () => {
    expect(autoDismissDelay({ id: 1, type: 'success', duration: Infinity }, DEFAULT)).toBeNull()
  })

  it("honours the toast's own duration over the default", () => {
    expect(autoDismissDelay({ id: 1, type: 'default', duration: 6000 }, DEFAULT)).toBe(6000 + AUTO_DISMISS_GRACE_MS)
  })

  it('falls back to the default duration when the toast sets none', () => {
    expect(autoDismissDelay({ id: 1, type: 'success' }, DEFAULT)).toBe(DEFAULT + AUTO_DISMISS_GRACE_MS)
  })

  it('waits longer than sonner would, so its own timer wins whenever it is running', () => {
    // The net exists only for the paused case. If it fired first it would cut
    // short every normal toast, including one a user is mid-swipe on.
    const delay = autoDismissDelay({ id: 1, type: 'success', duration: 6000 }, DEFAULT)
    expect(delay).toBeGreaterThan(6000)
  })

  it('treats a nonsense duration as the default rather than dismissing instantly', () => {
    expect(autoDismissDelay({ id: 1, duration: 0 }, DEFAULT)).toBe(DEFAULT + AUTO_DISMISS_GRACE_MS)
    expect(autoDismissDelay({ id: 1, duration: -5 }, DEFAULT)).toBe(DEFAULT + AUTO_DISMISS_GRACE_MS)
    expect(autoDismissDelay({ id: 1, duration: Number.NaN }, DEFAULT)).toBe(DEFAULT + AUTO_DISMISS_GRACE_MS)
  })

  it('returns null when even the default is unusable, instead of an instant dismiss', () => {
    expect(autoDismissDelay({ id: 1, type: 'success' }, 0)).toBeNull()
    expect(autoDismissDelay({ id: 1, type: 'success' }, Infinity)).toBeNull()
  })
})

describe('toastStateKey', () => {
  it('changes when a loading toast is rewritten into its result', () => {
    // The refresh flow updates one toast id from loading to success. The timer
    // has to re-arm at that moment; a key that ignored `type` would leave the
    // toast pinned to the loading state's "never dismiss" decision.
    const loading = toastStateKey({ id: 7, type: 'loading', title: 'Refreshing…' })
    const done = toastStateKey({ id: 7, type: 'success', duration: 3000, title: 'Up to date' })
    expect(done).not.toBe(loading)
  })

  it('changes when only the title changes', () => {
    const a = toastStateKey({ id: 7, type: 'success', title: '3 new items' })
    const b = toastStateKey({ id: 7, type: 'success', title: 'Up to date' })
    expect(a).not.toBe(b)
  })

  it('changes when only the duration changes', () => {
    const a = toastStateKey({ id: 7, type: 'default', duration: 3000, title: 'Removed' })
    const b = toastStateKey({ id: 7, type: 'default', duration: 6000, title: 'Removed' })
    expect(a).not.toBe(b)
  })

  it('is stable across re-renders of identical content, so a running timer is not restarted', () => {
    const toast = { id: 7, type: 'success' as const, duration: 3000, title: 'Up to date' }
    expect(toastStateKey(toast)).toBe(toastStateKey({ ...toast }))
  })

  it('collapses a non-string title to a marker, and says so rather than pretending to distinguish nodes', () => {
    // `not.toThrow()` used to stand here, which no plausible implementation
    // could fail. What is worth pinning is the actual contract: a React-node
    // title is NOT distinguished (keying on element identity would change the
    // key every render and re-arm forever, which is the bug this module fixes),
    // while a node is still distinguishable from having no title at all.
    const nodeA = toastStateKey({ id: 7, type: 'success', title: ['a node'] })
    const nodeB = toastStateKey({ id: 7, type: 'success', title: ['a different node'] })
    const absent = toastStateKey({ id: 7, type: 'success' })
    expect(nodeA).toBe(nodeB)
    expect(nodeA).not.toBe(absent)
  })

  it('changes when only the description changes', () => {
    // A toast that rewrites just its description by id has still changed state;
    // ignoring it would leave the timer running to the previous deadline.
    const a = toastStateKey({ id: 7, type: 'default', title: 'Folder deleted', description: 'Moved 3 feeds to Unsorted' })
    const b = toastStateKey({ id: 7, type: 'default', title: 'Folder deleted', description: 'Moved 9 feeds to Unsorted' })
    expect(a).not.toBe(b)
  })
})

describe('the coarse-pointer predicate', () => {
  it('is the same media query the CSS fixes use', async () => {
    // Tailwind's `pointer-coarse:` variant compiles to exactly
    // `@media (pointer: coarse)`. The row actions, the 16px fields and this
    // module's dismiss timer must all switch on together: an earlier version
    // tested `(hover: none) and (pointer: coarse)` here, which is strictly
    // narrower, so a hover-capable touch device got the CSS fixes and never the
    // toast fix. Playwright cannot emulate that device, so the guard is this.
    const { COARSE_POINTER } = await import('./sonner')
    expect(COARSE_POINTER).toBe('(pointer: coarse)')
  })
})

describe('resolving a loading toast needs a TYPE-SETTING variant', () => {
  // REGRESSION. A loading toast is never auto-dismissed — by sonner's own timer
  // (`toast.type === 'loading'` returns early) and by `autoDismissDelay` above.
  // The only way out is to REPLACE its type, and an update by id MERGES rather
  // than replaces. `toast.message` is the one variant that sets no `type`, so
  // `toast.message('done', { id: loadingId })` leaves `type: 'loading'` intact:
  // the words change, the spinner stays, and it sits there until the user swipes
  // it away or reloads. That shipped in this reader once, in the very commit
  // written to stop a loading toast spinning forever.
  //
  // ⚠ ITS LIMIT. What follows states the rule in terms of this module's own
  // helper. Nothing here inspects the reader's call sites, so a `toast.message`
  // aimed at a live loading id is not caught by this file. That is a lint rule
  // and belongs in ESLint; see the adoption epic, nick-vogel/riverbed#71.

  it('a loading toast rewritten to a typed variant becomes dismissable', () => {
    // The invariant stated in terms of this repo's own helper: the type is what
    // changes the outcome, not the duration.
    expect(autoDismissDelay({ id: 't1', type: 'loading', duration: 3000 }, 4000)).toBeNull()
    expect(autoDismissDelay({ id: 't1', type: 'success', duration: 3000 }, 4000)).not.toBeNull()
  })
})
