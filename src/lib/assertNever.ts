/**
 * Proof to the compiler that a `switch` has no unhandled union member: the
 * argument is `never` only while every member is handled above, so adding a
 * member to the union turns the CALL into a compile error.
 *
 * That compile error is the product. The throw is only the answer for a value
 * that reached here at runtime anyway, which takes a cast or untyped data.
 */
export const assertNever = (value: never, message: string): never => {
  throw new Error(`${message}: ${JSON.stringify(value)}`)
}

/**
 * The same compile-time proof WITHOUT the throw, for a site whose runtime
 * answer to an unknown member should stay graceful.
 *
 * `MarketingBlocks.tsx` renders nothing for a block it does not recognise, and
 * `assertNever` there would take a public marketing page down over a case the
 * server function has already refused upstream. The compile-time half is what
 * that site actually wants, and it is available separately.
 */
export const checkNever = (value: never): void => {
  void value
}
