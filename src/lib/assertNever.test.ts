import { describe, expect, it } from 'vitest'

import { assertNever, checkNever } from './assertNever'

// The two exhaustiveness guards. Their PRIMARY product is a compile error, which
// `pnpm typecheck` is the gate for and no runtime test can observe. What is left
// is the runtime half, and the two guards differ there on purpose, which is the
// only reason there are two of them.
//
// The pair is what carries the rule. A single guard would either take a public
// marketing page down over a block type the server function already refused, or
// leave the server function returning a silently unrendered block.

describe('assertNever', () => {
  it('throws, so a value that reached an impossible arm cannot be rendered as nothing', () => {
    // Reachable at runtime only through a cast or untyped data, which is
    // exactly what this arm exists to catch: the cast it replaced in
    // `marketingPage.functions.ts` made the arm compile whatever the block was.
    expect(() => assertNever('carousel' as never, 'Unknown marketing page block type')).toThrow(
      'Unknown marketing page block type: "carousel"',
    )
  })

  it('names the offending value in the message', () => {
    // The message is the only diagnostic a production hit leaves behind. Without
    // the value in it, an operator learns that SOME block type is unhandled and
    // not which one.
    expect(() => assertNever({ blockType: 'carousel' } as never, 'Unknown block')).toThrow(/"blockType":"carousel"/)
  })
})

describe('checkNever', () => {
  it('does not throw, so an unrecognised block leaves the rest of the page standing', () => {
    // `MarketingBlocks.tsx` returns null beside this call. Throwing here would
    // take a public marketing page down over a case the server function has
    // already refused upstream, which is a worse outcome than one missing block.
    expect(() => checkNever('carousel' as never)).not.toThrow()
    expect(checkNever('carousel' as never)).toBeUndefined()
  })
})
