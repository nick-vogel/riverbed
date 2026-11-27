// #128's instrument. A bounded, in-memory trace of what the retirement pass
// actually did to `scrollTop`, so a real iPhone can answer a question no gate in
// this repository can reach.
//
// WHY IT STILL SHIPS, NOW THAT #128 IS CLOSED. The mechanism is proven and
// fixed: on iOS the scrolling thread owns the scroll position for the duration
// of a touch gesture, so the pass's compensating `scrollTop` write is applied,
// reads back correct, and is then discarded by the next compositor update.
// `readerRetirement.ts` owns the pause that keeps the pass out of that race.
// This instrument stays for one reason, and it is not "we are still hunting":
// the defect is reproducible only on a device that can run only what is
// DEPLOYED, and no gate in this repository reaches the behaviour, because the
// suite's `mobile` leg is a phone-SHAPED Chromium viewport and its WebKit legs
// run the desktop scroller. A regression in this exact pass would therefore
// arrive the way the first one did, as an unreproducible report against a green
// suite. That cost six days. With the instrument already deployed it costs an
// evening, so the trade is one dark diagnostic against a repeat of that.
//
// ⚠ IT IS OFF UNLESS ASKED FOR, AND IT LATCHES FOR THE TAB. Nothing here runs,
// and nothing is recorded, until a reader loads the page with
// `?retirementTrace=1`. The flag is then held in `sessionStorage`, because two
// things strip the query parameter before the panel can read it (the reasoning
// is at `TRACE_SESSION_KEY`). So a plain RELOAD DOES NOT TURN IT OFF: it is on
// for the rest of the tab's session. The two ways off are the panel's Off
// button, which calls `disableRetirementTrace()`, and closing the tab, which
// the session scope handles with no separate action.
//
// ⚠ IT RECORDS NUMBERS, NEVER CONTENT. Item ids are the only identifiers here and
// they are already in the DOM as `data-item-id`. No title, no URL, no feed name.
// A trace is something a reader may be asked to screenshot and send, so what it
// can carry matters more than what it happens to carry today.

/**
 * Which of the removers ran.
 *
 * A closed union rather than a `string`, because the route name is the first
 * thing read off a trace line and the first thing a gate matches on. A test
 * fixture that said `'list'` while production emitted `'list-remove'` shipped
 * once and typechecked; it cannot now.
 *
 * The two `-retirement` routes are the periodic pass, which is what #128 is
 * about. The three `-remove` routes are user-initiated one-shots that reach the
 * same remover, and they are traced because they produce an entry immediately
 * instead of after a 30 second dwell, which is what makes the instrument usable
 * by hand on a phone.
 */
export type RetirementTraceSource =
  | 'list-retirement'
  | 'grid-retirement'
  | 'list-remove'
  | 'grid-remove'
  | 'save-remove'

/** One `removeWithCompensation` call, as the instrument sees it. */
export type RetirementTraceEntry = {
  /** `performance.now()` at the start of the call, in milliseconds. */
  at: number
  /** Which remover ran. The list pass and the grid pass are different code. */
  source: RetirementTraceSource
  /** `list.scrollTop` read BEFORE the flush. This is the pass's `viewportTop`. */
  scrollBefore: number
  /** The ids removed in this call. */
  removed: readonly string[]
  /**
   * Each removed row's height as the pass measured it, in the same order.
   *
   * The list takes these from the virtualizer's measurement cache and never
   * touches the DOM, so a disagreement between this and the rendered height is
   * one of the two candidate mechanisms for the undershoot.
   */
  removedHeights: readonly number[]
  /** What `shift()` returned. `null` means the pass bailed and wrote nothing. */
  moved: number | null
  /** What `compensatedScrollTop` computed, or `null` when the pass bailed. */
  target: number | null
  /** `list.scrollTop` read back IMMEDIATELY after the write. */
  appliedSync: number | null
  /**
   * `list.scrollTop` read one animation frame later.
   *
   * This is the field the whole instrument exists for. A write that reads back
   * correctly and is then overridden before paint looks identical to a correct
   * write from inside the same task, and only this read can tell them apart.
   */
  appliedNextFrame: number | null
  /**
   * Whether a finger was on the glass when the write went out, `null` when the
   * witness was not installed.
   *
   * ⚠ THIS IS THE FIELD THAT SETTLED #128, and the fix is built on it. Measured
   * on the device: every pass that ran with the finger OFF the scroller
   * corrected exactly, six of six, and every failing pass had a touch active.
   * Two touch-active passes did succeed, so a touch is necessary and not
   * sufficient, which is why `readerRetirement.ts` pauses on ANY touch rather
   * than trying to detect the exact losing case from the main thread.
   *
   * It is still recorded after the fix because it is the one field that says
   * whether the pause is actually holding: an entry reporting `touch=down` on a
   * build that has the pause is a regression report on its own.
   */
  touchActive: boolean | null
  /** Milliseconds from the last `touchend` to this call. `null` when unknown. */
  sinceTouchEnd: number | null
  /**
   * `scroll` events on the container between the write and the next-frame read.
   *
   * A revert the UA performs arrives as a scroll event. A revert some JavaScript
   * performs also fires one, so this alone does not decide it, but ZERO events
   * beside a changed position would mean the position never really took.
   */
  scrollsAfterWrite: number | null
  /** The container's `scrollTop` at the last such event. */
  scrollTopAtLastEvent: number | null
  /**
   * Milliseconds from the last `scroll` event BEFORE the write to the write.
   *
   * ⚠ RULED OUT AS A DISCRIMINATOR, AND RECORDED SO NOBODY MEASURES IT AGAIN.
   * The candidate rule was "the pass writes while the list is genuinely moving,
   * and a pass that writes into a still list is safe". The device refuted it:
   * EVERY pass, failing and succeeding alike, wrote within ten milliseconds of a
   * scroll event. The field stays because a future round would have to
   * re-establish this axis before ruling it out a second time, and re-measuring
   * it costs a device session. `null` when no scroll has ever happened.
   */
  sinceLastScroll: number | null
  /**
   * How fast the list was moving just before the write, in pixels per
   * millisecond, measured across the last two scroll events.
   *
   * ⚠ RULED OUT AS A DISCRIMINATOR, AND RECORDED SO NOBODY MEASURES IT AGAIN.
   * The two groups do not differ in speed: the highest velocity the device
   * recorded, 0.41 px/ms, was on a SUCCESS, and the failures happen on a list
   * that is very nearly STOPPED. So the compositor asserts its position over
   * the main thread whether or not the list is moving, and speed cannot be used
   * to narrow the pause. Kept for the same reason as `sinceLastScroll`.
   */
  scrollVelocity: number | null
  /**
   * Milliseconds from the last `touchstart` to the write. `null` when no touch
   * has happened.
   *
   * The AGE of a live gesture, which is a different question from whether one
   * is live. WebKit hands the scroller to the scrolling thread once a gesture
   * becomes a scroll, so a write that lands before that handover sticks while a
   * later one does not, and this is the number that would say where the
   * handover falls. The shipped fix does not need it, because it pauses on any
   * touch at all; it is what a future round would use to narrow the pause from
   * "any touch" to "a touch old enough to have been handed over".
   */
  sinceTouchStart: number | null
}

/** What the witness knows right now. */
export type ScrollWitnessReading = {
  touchActive: boolean
  sinceTouchEnd: number | null
  scrollCount: number
  lastScrollTop: number | null
  sinceLastScroll: number | null
  scrollVelocity: number | null
  sinceTouchStart: number | null
}

type Witness = ScrollWitnessReading & { detach: () => void }

let witness: Witness | null = null

/**
 * Watch the scroll container for touches and scroll events.
 *
 * ⚠ EVERY LISTENER IS PASSIVE, and that is not a micro-optimisation. A
 * non-passive touch listener on the scroller makes WebKit wait for the handler
 * before it scrolls, which changes the exact timing this instrument is trying to
 * describe. An instrument that alters the thing it measures is worse than none.
 *
 * A no-op, returning a no-op, unless the instrument is on.
 */
export function installScrollWitness(el: HTMLElement): () => void {
  if (!isRetirementTraceEnabled()) return () => {}
  witness?.detach()

  const w: Witness = {
    touchActive: false,
    sinceTouchEnd: null,
    scrollCount: 0,
    lastScrollTop: null,
    sinceLastScroll: null,
    scrollVelocity: null,
    sinceTouchStart: null,
    detach: () => {},
  }
  let lastScrollAt: number | null = null
  // The event before the last one. Velocity needs two samples, and the pair has
  // to be the two most recent: a running average would smooth away exactly the
  // "nearly stopped" state this round is trying to see.
  let prevScrollAt: number | null = null
  let prevScrollTop: number | null = null
  let lastTouchStartAt: number | null = null
  // Held as an absolute stamp and turned into an age at read time, because the
  // age is only meaningful relative to the moment the pass asks.
  let lastTouchEndAt: number | null = null

  const onTouchStart = () => {
    w.touchActive = true
    lastTouchStartAt = performance.now()
  }
  const onTouchEnd = () => {
    w.touchActive = false
    lastTouchEndAt = performance.now()
  }
  const onScroll = () => {
    prevScrollAt = lastScrollAt
    prevScrollTop = w.lastScrollTop
    w.scrollCount += 1
    w.lastScrollTop = el.scrollTop
    lastScrollAt = performance.now()
  }
  const opts = { passive: true } as const
  el.addEventListener('touchstart', onTouchStart, opts)
  el.addEventListener('touchend', onTouchEnd, opts)
  el.addEventListener('touchcancel', onTouchEnd, opts)
  el.addEventListener('scroll', onScroll, opts)
  w.detach = () => {
    el.removeEventListener('touchstart', onTouchStart)
    el.removeEventListener('touchend', onTouchEnd)
    el.removeEventListener('touchcancel', onTouchEnd)
    el.removeEventListener('scroll', onScroll)
    if (witness === w) witness = null
  }

  Object.defineProperty(w, 'sinceTouchEnd', {
    get: () => (lastTouchEndAt === null ? null : performance.now() - lastTouchEndAt),
  })
  Object.defineProperty(w, 'sinceLastScroll', {
    get: () => (lastScrollAt === null ? null : performance.now() - lastScrollAt),
  })
  Object.defineProperty(w, 'sinceTouchStart', {
    get: () => (lastTouchStartAt === null ? null : performance.now() - lastTouchStartAt),
  })
  Object.defineProperty(w, 'scrollVelocity', {
    get: () => {
      if (prevScrollAt === null || prevScrollTop === null) return null
      if (lastScrollAt === null || w.lastScrollTop === null) return null
      const dt = lastScrollAt - prevScrollAt
      // Two events in the same millisecond carry no usable rate, and dividing
      // by zero would report an infinity that reads like a wild scroll.
      if (dt <= 0) return null
      return (w.lastScrollTop - prevScrollTop) / dt
    },
  })

  witness = w
  return w.detach
}

/** The witness's current reading, or `null` when nothing installed it. */
export function readScrollWitness(): ScrollWitnessReading | null {
  if (!witness) return null
  const { touchActive, sinceTouchEnd, scrollCount, lastScrollTop, sinceLastScroll, scrollVelocity, sinceTouchStart } =
    witness
  return { touchActive, sinceTouchEnd, scrollCount, lastScrollTop, sinceLastScroll, scrollVelocity, sinceTouchStart }
}

/**
 * The bound. Small on purpose: the trace is read by a person on a phone, and a
 * hundred rows nobody scrolls through is the same as no rows at all.
 */
export const TRACE_LIMIT = 24

let entries: RetirementTraceEntry[] = []

/**
 * The sessionStorage key that makes the flag survive a navigation.
 *
 * ⚠ THE QUERY STRING ALONE IS NOT ENOUGH, and this was measured on the device
 * #128 reproduces on. Two things drop the parameter before the panel ever reads
 * it: an unauthenticated request to `/reader?retirementTrace=1` bounces through
 * sign-in and returns to a bare `/reader`, and the route's own `validateSearch`
 * returns a fresh object, so the router rewrites the address bar to exactly the
 * keys that object names. Either one leaves the reader looking at a page with no
 * panel and no explanation. The flag is therefore latched for the tab the first
 * time the parameter IS seen.
 *
 * It is session-scoped rather than local, so closing the tab turns the
 * instrument off again with no separate action.
 */
export const TRACE_SESSION_KEY = 'riverbed.retirementTrace'

/**
 * Whether the instrument is on, decided ONCE.
 *
 * Read lazily rather than at module scope so this module stays importable on the
 * server, where `location` does not exist. The result is cached, so a reader
 * cannot turn it on mid-session by editing the address bar without a reload, and
 * a pass cannot pay for a `location` read per removal.
 */
let enabled: boolean | null = null
export function isRetirementTraceEnabled(): boolean {
  if (enabled === null) {
    if (typeof location === 'undefined') return false
    const asked = new URLSearchParams(location.search).get('retirementTrace') === '1'
    // `sessionStorage` throws rather than returning null in a partitioned or
    // private context, so every touch is guarded. A storage failure degrades to
    // the query string, which is the behaviour this function had before.
    let latched = false
    try {
      latched = sessionStorage.getItem(TRACE_SESSION_KEY) === '1'
      if (asked && !latched) sessionStorage.setItem(TRACE_SESSION_KEY, '1')
    } catch {
      latched = false
    }
    enabled = asked || latched
  }
  return enabled
}

/** Turn the instrument off for this tab. Clears the latch as well as the cache. */
export function disableRetirementTrace(): void {
  enabled = false
  entries = []
  try {
    sessionStorage.removeItem(TRACE_SESSION_KEY)
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}

/**
 * Record one call. A no-op when the instrument is off.
 *
 * Oldest entries are dropped rather than newest, because the interesting event is
 * the one that just happened on screen.
 */
export function recordRetirementTrace(entry: RetirementTraceEntry): void {
  if (!isRetirementTraceEnabled()) return
  entries.push(entry)
  if (entries.length > TRACE_LIMIT) entries = entries.slice(entries.length - TRACE_LIMIT)
}

/** The trace, newest LAST. */
export function readRetirementTrace(): readonly RetirementTraceEntry[] {
  return entries
}

/** Drop everything. Exposed so a reader can clear the panel before a fresh attempt. */
export function clearRetirementTrace(): void {
  entries = []
}

/**
 * Reset the cached flag. **Tests only.** The flag is deliberately read once in
 * production, and a test that sets `location.search` needs a way to un-cache it.
 */
export function resetRetirementTraceForTests(value: boolean | null = null): void {
  enabled = value
  entries = []
  // The latch outlives a `enabled = null` reset, so a test that leaves it set
  // would turn the instrument on for every test after it.
  try {
    sessionStorage.removeItem(TRACE_SESSION_KEY)
  } catch {
    // No storage in this environment; nothing to clear.
  }
}

/**
 * The undershoot: how far the content still moved after the correction.
 *
 * Zero means the correction was exact. A POSITIVE number means the content moved
 * up further than it should have, which is the direction the recording measured.
 * `null` where the pass bailed or the readings are missing, because a missing
 * number must never render as a zero that reads like a clean result.
 */
export function traceError(entry: RetirementTraceEntry): number | null {
  if (entry.target === null || entry.appliedNextFrame === null) return null
  return entry.target - entry.appliedNextFrame
}

/**
 * One line per entry, plain text, for a reader to screenshot or copy.
 *
 * Deliberately not JSON: this is read by a person on a phone screen, and the
 * fields that matter are the four numbers at the end of each line.
 */
export function formatRetirementTrace(list: readonly RetirementTraceEntry[]): string {
  if (list.length === 0) return 'no retirement events recorded yet'
  return list
    .map((e) => {
      const err = traceError(e)
      const heights = e.removedHeights.join('+')
      return [
        `${e.at.toFixed(0)}ms ${e.source}`,
        `rows=${e.removed.length}[${heights}]`,
        `before=${e.scrollBefore.toFixed(1)}`,
        `moved=${e.moved === null ? 'bail' : e.moved.toFixed(1)}`,
        `target=${e.target === null ? '-' : e.target.toFixed(1)}`,
        `sync=${e.appliedSync === null ? '-' : e.appliedSync.toFixed(1)}`,
        `frame=${e.appliedNextFrame === null ? '-' : e.appliedNextFrame.toFixed(1)}`,
        `err=${err === null ? '-' : err.toFixed(1)}`,
        // `touch` is the field the fix is built on. `down` on a build that has
        // the pause means the pause did not hold, which is a regression.
        `touch=${e.touchActive === null ? '-' : e.touchActive ? 'down' : e.sinceTouchEnd === null ? 'never' : `${e.sinceTouchEnd.toFixed(0)}ms`}`,
        `evts=${e.scrollsAfterWrite === null ? '-' : e.scrollsAfterWrite}`,
        `last=${e.scrollTopAtLastEvent === null ? '-' : e.scrollTopAtLastEvent.toFixed(1)}`,
        // The two axes #128 ruled out, carried so a future round does not have
        // to re-measure them on a device to rule them out again.
        `scrolled=${e.sinceLastScroll === null ? '-' : `${e.sinceLastScroll.toFixed(0)}ms`}`,
        `vel=${e.scrollVelocity === null ? '-' : e.scrollVelocity.toFixed(2)}`,
        `gesture=${e.sinceTouchStart === null ? '-' : `${e.sinceTouchStart.toFixed(0)}ms`}`,
      ].join(' ')
    })
    .join('\n')
}
