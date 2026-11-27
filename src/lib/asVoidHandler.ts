/**
 * Adapt an async handler to a position that discards its return value: a JSX
 * event attribute, a toast action, a timer callback.
 *
 * Those positions are typed `() => void`, and an `async` function there is a
 * promise nobody holds. `no-misused-promises` reports every such site, and
 * this is the ONE answer to it. `() => void run()` is the fire-and-forget
 * idiom, and it says nothing about where a rejection goes; #167 forbids adding
 * a new one.
 *
 * The contract: the handler's own body is where a failure is handled, with
 * the UI answer that site needs (a notice, a toast, a cleared busy flag). A
 * rejection that reaches this adapter is therefore a bug in that body, and it
 * is reported to `console.error` with the rejection attached, so the body can
 * be found. It is never rethrown: an "Uncaught (in promise)" names no handler.
 */
export const asVoidHandler =
  <A extends unknown[]>(run: (...args: A) => Promise<unknown>): ((...args: A) => void) =>
  (...args) => {
    run(...args).catch((error: unknown) => {
      console.error(
        '[asVoidHandler] an async handler rejected; its body should have caught this',
        error,
      )
    })
  }
