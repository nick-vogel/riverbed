import {
  CircleCheck,
  Info,
  LoaderCircle,
  OctagonX,
  TriangleAlert,
} from "lucide-react"
import { useTheme } from "next-themes"
import React from "react"
import { Toaster as Sonner, toast, useSonner } from "sonner"

import { autoDismissDelay, toastStateKey, type DismissibleToast } from "./touchAutoDismiss"

type ToasterProps = React.ComponentProps<typeof Sonner>

// The house default. Shared by sonner's own timer and the touch net below so
// the two never disagree about how long a toast should live.
const DEFAULT_DURATION = 3000

// MUST match the CSS predicate the touch fixes use. Tailwind's `pointer-coarse`
// variant is `@media (pointer: coarse)` and nothing more, so testing
// `(hover: none) and (pointer: coarse)` here was strictly narrower: a
// hover-capable coarse device (a touchscreen laptop, a tablet with a trackpad)
// got the always-visible row actions and the 16px fields from CSS while this
// effect stayed off and its toasts never dismissed. One predicate, both places.
export const COARSE_POINTER = "(pointer: coarse)"

// THE READ AXIS WEARS A MARKER SO A GATE CAN FIND IT BY NAME.
//
// Sonner PREPENDS: its new-toast branch returns `[toast, ...toasts]` and the
// `<ol>` renders in array order, so `document.querySelector('[data-sonner-toast]')`
// and Playwright's `.first()` both return the NEWEST toast, not the oldest.
// `gate-refresh-read` times AC 11's sub-second budget by watching the read's
// toast settle out of `loading`; once the kick raises warnings of its own
// (AC 34), a positional selector can settle on a warning that landed in front of
// the read and report a falsely FAST pass. The failure is silent and in the
// passing direction, which is the worst shape a gate defect can have.
//
// A class rather than a `data-` attribute because that is the seam sonner
// actually has: `toast.className` is composed into the `<li data-sonner-toast>`
// element's class list (verified in sonner 2.0.7), while arbitrary DOM
// attributes from a call site are not forwarded at all.
//
// Purely a test seam — it carries no styling, and nothing may hang layout off
// it. Every call that writes the read toast's id sets it, including the settle
// states, so the marker cannot be lost partway through the measurement.
export const READ_TOAST_CLASS = "riverbed-read-toast"

// THE ADD-FEED AXIS WEARS THE SAME KIND OF MARKER, FOR THE SAME REASON.
//
// A class, not a `data-testid`, because sonner forwards no arbitrary DOM
// attributes from a call site; only `toast.className` is composed onto the
// `<li data-sonner-toast>` element (verified in sonner 2.0.7), as the note above
// records. Gates therefore select `[data-sonner-toast].riverbed-add-toast`,
// exactly as `gate-refresh-read.mjs` already selects the read toast.
//
// Purely a test seam. No styling hangs off it, and nothing may start hanging
// layout off it.
export const ADD_TOAST_CLASS = "riverbed-add-toast"

// THE OPML-IMPORT AXIS WEARS ITS OWN MARKER, ON THE SAME REASONING.
//
// A class rather than a `data-` attribute because that is the seam sonner
// actually has: `toast.className` is composed onto the `<li data-sonner-toast>`
// element (verified in sonner 2.0.7), while arbitrary DOM attributes from a
// call site are not forwarded at all. Gates therefore select
// `[data-sonner-toast].riverbed-import-toast`.
//
// EVERY `toast` call in the client `runOpmlImport` (in
// `src/app/_frontend/reader.tsx`) sets this class, including BOTH error states,
// not just the loading and success pair. A gate samples the import in a loop
// until it settles, so a class dropped on one settle state loses the marker
// partway through the measurement.
//
// Purely a test seam. No styling hangs off it, and nothing may start hanging
// layout off it.
export const IMPORT_TOAST_CLASS = "riverbed-import-toast"

// THE OUTBOX-REFRESH AXIS WEARS ONE TOO (RVBD #141).
//
// Same seam and same reason as the three above: sonner composes only
// `toast.className` onto the `<li data-sonner-toast>` element, so a class is the
// only marker a call site can put there. `gate-fetch-status.mjs` selects
// `[data-sonner-toast].riverbed-outbox-toast`.
//
// This gate COUNTS these, which the other three do not, so the marker carries
// more weight here than elsewhere. The reader reports the first failed outbox
// poll and stays silent for every later one, so "exactly one of these on screen"
// IS the assertion; a second one means the report-once flag stopped working.
// Nothing else in the app may use this class.
//
// Purely a test seam. No styling hangs off it.
export const OUTBOX_TOAST_CLASS = "riverbed-outbox-toast"

// Dismiss each toast on an independent timer when the pointer is coarse.
//
// Sonner's timer is paused while `expanded` is set, and `expanded` is set by
// the toaster's onMouseEnter/onMouseMove and cleared only by onMouseLeave. A
// touch platform emits those compatibility mouse events when you tap but emits
// no leave until you tap elsewhere, so on a phone a tapped toast pauses and
// never resumes. See ./touchAutoDismiss for the measurement. Hover-to-pause has
// nothing to preserve without a hover, so overriding it here costs nothing;
// fine-pointer devices never run this effect and keep sonner's behaviour.
function TouchAutoDismiss() {
  const { toasts } = useSonner()
  // Each entry owns BOTH its timer and any visibilitychange listener it parked,
  // so cleanup can cancel both. Tracking only the timer leaked a listener that
  // outlived the component and could re-arm a toast that no longer exists.
  // Lazily initialised: `useRef(new Map())` builds and discards a Map on every
  // render, and this component re-renders on every toast change.
  const timersRef = React.useRef<Map<number | string, { key: string; timer: ReturnType<typeof setTimeout>; onVisible?: () => void }> | null>(
    null,
  )
  timersRef.current ??= new Map()
  const timers = timersRef as React.RefObject<
    Map<number | string, { key: string; timer: ReturnType<typeof setTimeout>; onVisible?: () => void }>
  >

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia?.(COARSE_POINTER).matches) return
    const pending = timers.current
    const drop = (id: number | string) => {
      const existing = pending.get(id)
      if (!existing) return
      clearTimeout(existing.timer)
      if (existing.onVisible) document.removeEventListener("visibilitychange", existing.onVisible)
      pending.delete(id)
    }

    const arm = (entry: DismissibleToast) => {
      const delay = autoDismissDelay(entry, DEFAULT_DURATION)
      if (delay === null) {
        drop(entry.id)
        return
      }
      const key = toastStateKey(entry)
      // Unchanged content: leave the running timer alone. Re-arming on every
      // render would hold a toast open for as long as anything else on the page
      // kept re-rendering.
      if (pending.get(entry.id)?.key === key) return
      drop(entry.id)
      pending.set(entry.id, {
        key,
        timer: setTimeout(() => {
          // A backgrounded app must not burn a toast the user never saw. Sonner
          // pauses while the document is hidden; this does the same by re-arming
          // from scratch once the app is visible again.
          if (document.hidden) {
            const onVisible = () => {
              if (document.hidden) return
              // Re-armed through `drop`, so a content change that landed while
              // the app was hidden cannot leave two timers on one id.
              drop(entry.id)
              arm(entry)
            }
            const current = pending.get(entry.id)
            if (current) current.onVisible = onVisible
            document.addEventListener("visibilitychange", onVisible)
            return
          }
          pending.delete(entry.id)
          toast.dismiss(entry.id)
        }, delay),
      })
    }

    for (const t of toasts) arm(t)

    // Forget toasts that are already gone (dismissed by hand, swiped away, or
    // replaced) so neither the map nor its listeners grow across a long session.
    const live = new Set(toasts.map((t) => t.id))
    for (const id of [...pending.keys()]) if (!live.has(id)) drop(id)
  }, [toasts])

  React.useEffect(() => {
    const pending = timers.current
    return () => {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer)
        if (entry.onVisible) document.removeEventListener("visibilitychange", entry.onVisible)
      }
      pending.clear()
    }
  }, [])

  return null
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <>
      <TouchAutoDismiss />
      <Sonner
        theme={theme as ToasterProps["theme"]}
        className="toaster group"


        // TWO TOASTS MUST BOTH BE READABLE (AC 34, found at the 2026-08-02
        // walkthrough: "the toast stacking isn't working, it just looks like
        // there's an error and no success").
        //
        // Sonner COLLAPSES a stack by default: the front toast renders at full
        // size and every toast behind it is scaled to 0.95 and translated up, so
        // only a couple of pixels of its top edge show. Measured on this app
        // before the fix — the read's "Nothing new" was present at opacity 1 with
        // `transform: matrix(0.95, 0, 0, 0.95, 0, -14)`, entirely hidden behind
        // the kick's warning. Both toasts existed; only one could be read.
        //
        // That defeats the whole two-axis design. The read answers the question
        // the tap asked and the kick reports a failure the reader might act on;
        // collapsing them means the answer is always the one that disappears,
        // because sonner PREPENDS and the warning always lands last.
        //
        // `expand` lays every toast out at full size. It does NOT freeze the
        // dismiss timer, which is the thing to check before reaching for it:
        // sonner's pause condition is `expanded || interacting ||
        // isDocumentHidden`, where `expanded` is the toaster's own HOVER state —
        // `expandByDefault` only feeds `data-expanded` and the layout. Verified
        // at source in 2.0.7 before this was set, because a permanently paused
        // timer would silently break AC 34's ceiling.
        expand

        icons={{
          success: <CircleCheck className="h-4 w-4" />,
          info: <Info className="h-4 w-4" />,
          // THE ONLY COLOUR A TYPE CARRIES HERE. The wrapper below forces every
          // toast to `bg-background`/`text-foreground`/`border-border`, so
          // sonner's per-type colouring is flattened and a `warning` differs
          // from a `success` by GLYPH SHAPE alone. Shape is a thin signal for
          // "something is wrong", so the warning's icon is coloured explicitly.
          // `--warning-strong` is the same token AC 38's per-feed mark uses, and
          // it clears 3:1 against this toast's `--background` in both themes.
          warning: <TriangleAlert className="h-4 w-4 text-warning-strong" />,
          error: <OctagonX className="h-4 w-4" />,
          loading: <LoaderCircle className="h-4 w-4 animate-spin" />,
        }}
        toastOptions={{
          // Sonner's own default is 4000ms, which reads as lingering. 3000 is
          // what this codebase already picks deliberately wherever a toast sets
          // its own duration, so this makes the default match the house choice
          // rather than introducing a third number. Call sites that pass a
          // `duration` (the refresh and undo toasts) still win over this.
          duration: DEFAULT_DURATION,
          classNames: {
            toast:
              "group toast group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
            description: "group-[.toast]:text-muted-foreground",
            // ⚠ `pointer-events-auto` on the ACTION BUTTON ONLY, and the scope
            // is the whole point.
            //
            // A Radix modal (the reader's article sheet) sets
            // `pointer-events: none` on the BODY and re-enables it only inside
            // the dialog, so a toast raised over a sheet was VISIBLE BUT DEAD —
            // a save's Retry could be seen and not clicked, and the click went
            // to the layer beneath. `pointer-events` is inherited, so a
            // descendant may re-enable what an ancestor turned off; that is the
            // escape used here.
            //
            // It was first applied to the whole toaster, and that was worse than
            // the bug. The toaster is bottom-right and the article sheet is a
            // full-height right-hand panel, so the toast sits INSIDE the
            // sheet's footprint — a live toast body swallowed clicks and wheel
            // meant for the article underneath it. `toast.loading` never
            // auto-dismisses (sonner disables the timer for that type), and the
            // OPML import raises exactly that, with copy telling the user to
            // keep reading. So the escape is scoped to the one element that
            // exists to be clicked; the body stays inert, as it was.
            //
            // Sonner's own toaster already sits at `z-index: 999999999`, well
            // above every `z-50` in this app, so no z-index change is needed —
            // an earlier version set one and silently LOWERED sonner's default.
            //
            // ⚠ AND INERT AGAIN when its toast is off the visible stack. Sonner
            // renders at most three toasts and marks the rest
            // `data-visible=false`, whose only job is `opacity: 0;
            // pointer-events: none` — but that rule sits on the toast `<li>`,
            // and the escape above is on a DESCENDANT, so it re-enabled hit
            // testing for a button at zero opacity. With `expand` set, a fourth
            // toast still occupies real screen area, so a click in what looks
            // like blank page could fire an Undo or a Retry the user never saw.
            // The reader stacks four action-bearing toasts, so this is reachable
            // in ordinary use with no modal involved.
            actionButton:
              "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground pointer-events-auto [[data-visible=false]_&]:pointer-events-none",
            cancelButton:
              "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
          },
        }}
        {...props}
      />
    </>
  )
}

export { Toaster }
