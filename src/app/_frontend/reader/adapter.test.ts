// The capability seam's resolution rules (AC 4(b)).
//
// The COMPLETENESS half of AC 4(b) is enforced by the compiler — see
// `READER_CAPABILITY_DEFAULTS` and `READER_LAYOUT_DEFAULTS`, both typed
// `Required<…>`, which is what makes `pnpm typecheck` fail when a member is
// added without a default. That property cannot be asserted at runtime, and it
// does not need to be: a test that could observe it would mean the type had
// already failed to.
//
// What runtime CAN check is what the compiler cannot: how a partial object
// resolves against those defaults. Both cases below were found by the phase-1
// review rather than by design, and neither is visible to the type system.

import { describe, expect, it } from 'vitest'

import {
  frameHeightClass,
  frameHeightKey,
  READER_CAPABILITY_DEFAULTS,
  READER_LAYOUT_DEFAULTS,
  resolveCapabilities,
  resolveContainment,
} from './adapter'

// The frame-height lookup, which phase 3 wires and which fails SILENTLY when it
// fails: an undeclared pair yields no class, the frame gets no height rule, and
// it renders 0px tall with every type satisfied.
describe('frameHeightClass', () => {
  it('returns the literal class for a declared pair', () => {
    expect(frameHeightClass(frameHeightKey({ heightPx: 540, heightPxAtMd: 520 }))).toBe('h-[540px] md:h-[520px]')
  })

  // ⚠ `null`, NOT `undefined`. Indexing the table directly types as `string` for
  // any well-formed key, because a pattern template literal makes the record
  // index-signature-like, so an undeclared pair used to hand back `undefined`
  // while the compiler said `string`.
  it('returns null for a pair nobody declared a class for', () => {
    expect(frameHeightClass(frameHeightKey({ heightPx: 600, heightPxAtMd: 580 }))).toBeNull()
  })

  it('builds the key from the pair, in order', () => {
    expect(frameHeightKey({ heightPx: 540, heightPxAtMd: 520 })).toBe('540/520')
  })
})

describe('resolveCapabilities', () => {
  // `/reader` passes exactly this, and it is what keeps AC 2 true: the route
  // that already exists steers no flag, so every default IS the reader's
  // current behaviour.
  it('resolves an empty object to every default', () => {
    const caps = resolveCapabilities({})
    expect(caps.themeControl).toBe(true)
    expect(caps.refresh).toBe(true)
    expect(caps.outboxStallMarker).toBe(true)
    expect(caps.folderEditing).toBe(true)
    expect(caps.folderDetail).toBe(true)
    expect(caps.layout.sizing).toBe('viewport')
    expect(caps.layout.containment).toBe('viewport')
    expect(caps.layout.landmark).toBe('main')
  })

  it('honours an explicit override', () => {
    expect(resolveCapabilities({ refresh: false }).refresh).toBe(false)
    expect(resolveCapabilities({ themeControl: false }).themeControl).toBe(false)
  })

  // ⚠ THE DEFECT THE REVIEW FOUND. `exactOptionalPropertyTypes` is off, so
  // `{ refresh: undefined }` compiles, and a bare spread writes that
  // present-but-undefined key OVER the default. Every consumer then reads it
  // falsy and Refresh disappears from a route that asked for nothing. Absent and
  // undefined mean the same thing to a caller, so they must mean the same thing
  // here.
  it('treats an explicit undefined as absent, not as false', () => {
    const caps = resolveCapabilities({ refresh: undefined, themeControl: undefined })
    expect(caps.refresh).toBe(true)
    expect(caps.themeControl).toBe(true)
  })

  it('treats an explicit undefined inside layout as absent too', () => {
    const caps = resolveCapabilities({ layout: { landmark: undefined, containment: 'framed' } })
    expect(caps.layout.landmark).toBe('main')
    expect(caps.layout.containment).toBe('framed')
  })

  // MERGED, NOT REPLACED. A route setting one layout member must not silently
  // drop the other three — `/demo` sets `containment` and `landmark` and still
  // needs a `portalContainer`.
  it('merges layout rather than replacing it', () => {
    const caps = resolveCapabilities({ layout: { landmark: { kind: 'region', label: 'Riverbed demo' } } })
    expect(caps.layout.landmark).toEqual({ kind: 'region', label: 'Riverbed demo' })
    expect(caps.layout.sizing).toBe('viewport')
    expect(caps.layout.containment).toBe('viewport')
    expect(caps.layout.portalContainer).toBe(READER_LAYOUT_DEFAULTS.portalContainer)
  })

  it('does not mutate the shared defaults', () => {
    resolveCapabilities({ refresh: false, layout: { landmark: { kind: 'region', label: 'x' } } })
    expect(READER_CAPABILITY_DEFAULTS.refresh).toBe(true)
    expect(READER_LAYOUT_DEFAULTS.landmark).toBe('main')
  })

  // A GETTER, not `document.body`. These routes SSR, so evaluating `document`
  // while the module loads would throw on the server.
  it('defaults portalContainer to a getter, not an element', () => {
    expect(typeof READER_LAYOUT_DEFAULTS.portalContainer).toBe('function')
  })
})

// `resolveContainment` — the resolver both portalled surfaces drive.
//
// ⚠ THE NULL CASE IS THE ONE WORTH TESTING, and it is the one no gate can
// reach. Every containment gate measures AFTER mount, when the frame ref has
// resolved, so the branch that decides "do not render" is only ever exercised on
// the render before that. Radix treats a nullish `container` as `document.body`,
// so a resolver that returned a fallback here would portal the demo's sheet over
// the marketing nav on exactly that render, and every gate in the suite would
// still pass.
describe('resolveContainment', () => {
  it('resolves a getter to its element', () => {
    const el = { tagName: 'DIV' } as unknown as HTMLElement
    expect(resolveContainment({ layout: { portalContainer: () => el } }).container).toBe(el)
  })

  it('resolves a ref to its current value', () => {
    const el = { tagName: 'DIV' } as unknown as HTMLElement
    expect(resolveContainment({ layout: { portalContainer: { current: el } } }).container).toBe(el)
  })

  // The unresolved frame, which is the state on every render before mount.
  it('returns null for a ref that has not resolved, and never a fallback', () => {
    expect(resolveContainment({ layout: { portalContainer: { current: null } } }).container).toBeNull()
  })

  it('returns null for a getter that answers null, and never a fallback', () => {
    expect(resolveContainment({ layout: { portalContainer: () => null } }).container).toBeNull()
  })

  // `framed` is a boolean the callers switch a class name on, so the two string
  // values are asserted rather than assumed. A resolver that returned the raw
  // string would be truthy for BOTH, which is the failure this shape prevents.
  it("reports framed for 'framed'", () => {
    expect(resolveContainment({ layout: { containment: 'framed' } }).framed).toBe(true)
  })

  it("reports not framed for 'viewport'", () => {
    expect(resolveContainment({ layout: { containment: 'viewport' } }).framed).toBe(false)
  })

  // `/reader` passes an empty object. Its defaults must be the viewport surface
  // and a container that resolves without a frame, or AC 2 is broken by the seam
  // rather than by any route.
  it('defaults an empty capability object to the unframed surface', () => {
    expect(resolveContainment({}).framed).toBe(false)
  })
})
