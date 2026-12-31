import { useCallback, useInsertionEffect, useRef } from 'react'

/**
 * A handler whose identity never changes and which always runs the latest
 * render's closure. It is what lets `/reader` hand its handlers to a memoized
 * component without wrapping each one in a `useCallback` with its own list of
 * dependencies to get wrong.
 *
 * ⚠ FOR EVENT HANDLERS ONLY, NEVER FOR A FUNCTION A CHILD CALLS WHILE IT
 * RENDERS. The latest closure is stored when the render commits, so a call made
 * during a child's render still reaches the PREVIOUS render's closure and paints
 * stale values. `readToggle` and `saveBusy` are called that way by the article
 * sheet, which is why neither goes through here.
 *
 * It lives outside `reader/` because only `/reader` uses it. See the header of
 * `readerSelectionAdvance.ts` for what that directory's contract is.
 */
export function useStableCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result,
): (...args: Args) => Result {
  const latest = useRef(callback)
  useInsertionEffect(() => {
    latest.current = callback
  })
  return useCallback((...args: Args) => latest.current(...args), [])
}
