import { useEffect, useState } from 'react'

import {
  clearRetirementTrace,
  disableRetirementTrace,
  formatRetirementTrace,
  isRetirementTraceEnabled,
  readRetirementTrace,
} from './retirementTrace'

// #128's read-out. The instrument's numbers only help if the device that
// reproduces the defect can show them, and that device is a phone with no
// developer tools attached.
//
// ⚠ IT LIVES OUTSIDE `reader/` DELIBERATELY, for the reason `readerRetirement.ts`
// gives in its own header: everything under `reader/` is shared by BOTH routes,
// `reader-modules.json` enforces that a module there is reachable from
// `demo.tsx`, and this is a `/reader` diagnostic that `/demo` does not implement.
// Filing it in there fails CI on whichever clause is left unsatisfied.
//
// ⚠ IT RENDERS NOTHING unless the reader loaded the page with
// `?retirementTrace=1`. It ships to production because the only device that
// reproduces #128 can only run what is deployed, so "off unless asked for" is the
// property that has to hold rather than "absent from the bundle".

/**
 * How often the panel re-reads the trace.
 *
 * The trace is a module-level array rather than React state, on purpose: the
 * instrument must not cause a render inside the pass it is measuring, because a
 * render there would change the thing being measured. Polling is the cost of
 * that, and 500ms is far below a reader's patience and far above the pass's
 * cadence.
 */
const POLL_MS = 500

export function RetirementTracePanel() {
  // Held in state rather than read on every render, because the Off button
  // changes the answer and the panel has to re-render when it does.
  const [on, setOn] = useState(isRetirementTraceEnabled)
  const [text, setText] = useState('')
  const [copyLabel, setCopyLabel] = useState('Copy')

  useEffect(() => {
    if (!on) return
    const read = () => setText(formatRetirementTrace(readRetirementTrace()))
    read()
    const timer = setInterval(read, POLL_MS)
    return () => clearInterval(timer)
  }, [on])

  if (!on) return null

  return (
    <div
      data-testid="retirement-trace"
      className="fixed inset-x-0 bottom-0 z-[9999] max-h-[45vh] overflow-auto border-t border-neutral-700 bg-black/95 p-2 font-mono text-[10px] leading-tight text-neutral-200"
    >
      <div className="mb-1 flex items-center gap-2">
        <strong className="text-neutral-400">#128 retirement trace</strong>
        <button
          type="button"
          className="rounded border border-neutral-600 px-2 py-1"
          onClick={() => {
            clearRetirementTrace()
            setText(formatRetirementTrace(readRetirementTrace()))
            setCopyLabel('Copy')
          }}
        >
          Clear
        </button>
        <button
          type="button"
          className="rounded border border-neutral-600 px-2 py-1"
          onClick={() => {
            // `navigator.clipboard` is absent on an insecure origin and can
            // reject when the page is not focused, so the failure is reported
            // rather than swallowed: a Copy button that silently does nothing is
            // worse than no Copy button, because the reader believes they sent
            // the trace.
            const failed = () => setCopyLabel('Copy failed')
            if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => setCopyLabel('Copied'), failed)
            else failed()
          }}
        >
          {copyLabel}
        </button>
        {/* The flag latches for the tab, so leaving the page is no longer enough
            to turn the instrument off. This is the way back, and it is the only
            way back short of closing the tab. `gate-mode.mjs` block (g) presses
            it to hand the page back to the routes that follow, because this
            panel is `fixed bottom-0 z-[9999]` and intercepts their clicks. */}
        <button
          type="button"
          data-testid="retirement-trace-off"
          className="rounded border border-neutral-600 px-2 py-1"
          onClick={() => {
            disableRetirementTrace()
            setOn(false)
          }}
        >
          Off
        </button>
      </div>
      {/* `err` is the field that matters: target minus the position one frame
          later. A dash means a reading is missing and NOT that the correction
          was exact. */}
      <pre className="whitespace-pre-wrap break-all">{text}</pre>
    </div>
  )
}
