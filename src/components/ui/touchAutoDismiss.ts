// Auto-dismiss rules for toasts on a touch device.
//
// WHY THIS EXISTS. Sonner pauses a toast's dismiss timer while
// `expanded || interacting || isDocumentHidden`, and `expanded` is set by the
// toaster's onMouseEnter/onMouseMove and cleared only by onMouseLeave. A touch
// platform emits compatibility mouse events when you tap but does NOT emit a
// leave until you tap somewhere else, so on a phone a tapped toast pauses and
// never comes back. Measured on this app: a bubbling mouseover+mousemove at the
// toast leaves a 3-second toast alive past 9 seconds, while the untouched
// control toast dismisses on time.
//
// Pause-on-hover is a pointer affordance, so on a coarse pointer there is
// nothing to preserve: the host component arms an independent timer per toast
// and dismisses it when the timer is up, whatever sonner's internal pause state
// says. Fine-pointer devices are untouched and keep hover-to-pause.
//
// The delay is kept as a pure function so it can be tested without a DOM.
import type { ToastT } from 'sonner'

/**
 * The shape this module needs off a sonner toast. Derived from sonner's own
 * `ToastT` rather than hand-written, so a field rename upstream is a compile
 * error here instead of a silently dead comparison. Widened on `type` because
 * sonner types it as a union this module deliberately treats as an open string.
 */
export type DismissibleToast = Pick<ToastT, 'id' | 'duration' | 'title' | 'description'> & {
  type?: string
}

/**
 * Wait a little longer than sonner would, so its own timer wins whenever it is
 * running normally and this net only fires when that timer was paused.
 */
export const AUTO_DISMISS_GRACE_MS = 500

/**
 * How long to leave a toast on screen, or `null` when it must never be
 * auto-dismissed: a loading toast (it ends when its operation ends) and an
 * explicitly infinite one.
 */
export function autoDismissDelay(toast: DismissibleToast, defaultDuration: number): number | null {
  if (toast.type === 'loading') return null
  if (toast.duration === Infinity) return null
  const duration = typeof toast.duration === 'number' && toast.duration > 0 ? toast.duration : defaultDuration
  if (!Number.isFinite(duration) || duration <= 0) return null
  return duration + AUTO_DISMISS_GRACE_MS
}

/**
 * Identity of a toast's CURRENT content. A toast is updated in place by id (the
 * refresh flow starts one as `loading` and later rewrites it to `success`), and
 * an update restarts the clock — so the timer has to be re-armed whenever this
 * key changes, and left alone when it does not.
 */
export function toastStateKey(toast: DismissibleToast): string {
  // `description` is in the key because a toast that rewrites only its
  // description by id has still changed, and a key that ignored it would leave
  // the timer running to the PREVIOUS state's deadline.
  return [toast.type ?? 'default', toast.duration ?? '', part(toast.title), part(toast.description)].join('|')
}

/**
 * KNOWN LIMIT, chosen deliberately: a non-string title or description collapses
 * to one marker, so two DIFFERENT React nodes with the same type and duration
 * produce the same key, the timer is not re-armed, and that toast dismisses on
 * the previous state's deadline.
 *
 * The alternative is worse. A React element is a fresh object on every render,
 * so keying on its identity would change the key every render, re-arm the timer
 * every render, and recreate exactly the never-dismissing toast this module
 * exists to fix. Every toast in this app has a string title; a future one with a
 * node title gets a slightly stale deadline rather than a stuck toast.
 */
function part(value: unknown): string {
  if (typeof value === 'string') return value
  if (value == null) return ''
  return '#node'
}
