// The `nextDueAt` collection default, invoked directly.
//
// WHY THIS FILE EXISTS IN THE SHAPE IT DOES. The spec's original oracle for AC 11 invoked
// the default with a `data` argument and asserted a jittered stamp seeded from
// `data.canonicalUrl`. Payload never supplies `data` to a `defaultValue`, so that test
// would have gone green while the product ignored the seed entirely — the vacuous-pass
// class this repo's review history keeps finding. The three tests below replace it:
// one pins the value, one pins the real framework call shape, one is the regression
// guard against someone quietly re-adding the dead `data?.canonicalUrl` seeding.
import type { Field, PayloadRequest } from 'payload'

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

import { Feeds, coalesceClearedNextDueAt, nextDueAtDefault } from './Feeds'

/** The whole contract: one hour past the moment of the write. */
const ONE_HOUR_MS = 60 * 60 * 1000

/** Arbitrary fixed instant, so the expected stamp is a literal rather than a re-computation. */
const NOW = new Date('2026-08-27T12:00:00.000Z')
const ONE_HOUR_OUT = '2026-08-27T13:00:00.000Z'

describe('nextDueAtDefault', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('a create that omits nextDueAt gets a stamp exactly one hour out', () => {
    expect(nextDueAtDefault()).toBe(ONE_HOUR_OUT)
    // Stated twice on purpose: the literal above is the human-readable assertion, this
    // one is the arithmetic one, so a wrong constant cannot pass by matching a typo.
    expect(Date.parse(nextDueAtDefault())).toBe(NOW.getTime() + ONE_HOUR_MS)
  })

  it('is called with the arguments Payload actually passes, and needs none of them', () => {
    // `getDefaultValue.js` on payload@4.0.0-canary.27 calls `defaultValue({ locale, req, user })`.
    // The runtime value of the first key is `locale: req.locale || ''`, but it is NOT passed
    // here: this repo configures no localization, so `TypedLocale` resolves to `null | undefined`
    // and `locale: ''` fails to compile (TS2322: Type 'string' is not assignable to type
    // 'null | undefined'). `locale` is optional in the type, so omitting it still exercises the
    // real call shape and keeps `pnpm typecheck` green.
    const req = {} as PayloadRequest
    expect(nextDueAtDefault({ req, user: req.user })).toBe(ONE_HOUR_OUT)
  })

  it('ignores any incoming document data, because Payload never supplies it', () => {
    // The guard that stops someone re-introducing `data?.canonicalUrl` seeding without
    // noticing the framework never populates it. Three independent pieces of evidence,
    // all against the installed payload@4.0.0-canary.27:
    //   1. `node_modules/payload/dist/types/index.d.ts`, type `DefaultValue`: the argument
    //      object is `{ locale?, req, user }`, with no `data` key.
    //   2. `node_modules/payload/dist/fields/getDefaultValue.js` calls
    //      `defaultValue({ locale, req, user })` at runtime, never with `data`.
    //   3. `req.data` is assigned only by `utilities/addDataAndFileToRequest.js` and
    //      `handleEndpoints.js`, both REST-only; `collections/operations/local/create.js`
    //      never sets it. So a Local API create carries neither key.
    const req = {} as PayloadRequest
    // `data` is deliberately excess: canary.27 never supplies it. A named object,
    // not a fresh literal, so the excess key is allowed through without a cast.
    const argsWithData = { req, user: req.user, data: { canonicalUrl: 'https://example.com/rss' } }
    expect(nextDueAtDefault(argsWithData)).toBe(ONE_HOUR_OUT)
  })
})

type HookArgs = Parameters<typeof coalesceClearedNextDueAt>[0]

/**
 * The hook reads two of the twenty-odd keys Payload passes. Building the rest would test
 * the cast rather than the hook, so this fills in only what is read, exactly as the
 * `{} as PayloadRequest` casts in the block above do.
 *
 * `as unknown as HookArgs` rather than a plain `as`, deliberately: the literal supplies
 * three of the twenty-odd keys `FieldHookArgs` declares, and `operation: 'create'` widens
 * to `string` in a plain object literal. Both make a single-step assertion a coin flip on
 * the compiler's comparability rule, and AC 18 requires a green typecheck.
 */
const hookArgs = (over: Partial<HookArgs>): HookArgs =>
  ({ operation: 'create', req: {} as PayloadRequest, siblingData: {}, ...over }) as unknown as HookArgs

/** An arbitrary stored stamp, far enough from NOW that a wrong branch cannot coincide with it. */
const STORED = '2026-09-01T09:30:00.000Z'

describe('coalesceClearedNextDueAt', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('an explicit null on create resolves to the same stamp an absent field gets', () => {
    // Two assertions, so a hard-coded literal in the hook cannot pass by matching the
    // constant: the first pins the value, the second pins it to `nextDueAtDefault` itself
    // under the same frozen clock.
    expect(coalesceClearedNextDueAt(hookArgs({ value: null }))).toBe(ONE_HOUR_OUT)
    expect(coalesceClearedNextDueAt(hookArgs({ value: null }))).toBe(nextDueAtDefault())
  })

  it('an explicit null on update keeps the stored stamp, exactly as an absent field would', () => {
    expect(
      coalesceClearedNextDueAt(
        hookArgs({ operation: 'update', previousValue: STORED, value: null }),
      ),
    ).toBe(STORED)
  })

  it('a real incoming stamp is passed through untouched', () => {
    // `previousValue` is deliberately set and deliberately not returned.
    expect(
      coalesceClearedNextDueAt(
        hookArgs({
          operation: 'update',
          previousValue: STORED,
          value: '2026-09-02T04:05:06.000Z',
        }),
      ),
    ).toBe('2026-09-02T04:05:06.000Z')
  })

  it('an undefined value is passed through, so Payload resolves it with its own fallback', () => {
    // `promise.js` only calls `getFallbackValue` after the hooks when
    // `siblingData[field.name]` is still undefined, and it only overwrites
    // `siblingData[field.name]` when the hook returned something other than `undefined`.
    // Returning the default here instead would break the absent case.
    expect(coalesceClearedNextDueAt(hookArgs({ value: undefined }))).toBeUndefined()
  })

  it('is wired onto the nextDueAt field itself, so the export is not dead code', () => {
    const pollHealth = Feeds.fields.find(
      (field): field is Extract<Field, { type: 'collapsible' }> =>
        field.type === 'collapsible' && field.label === 'Poll health',
    )
    expect(pollHealth).toBeDefined()

    const nextDueAtField = pollHealth?.fields.find(
      (field): field is Extract<Field, { name: string; type: 'date' }> =>
        'name' in field && field.name === 'nextDueAt',
    )
    expect(nextDueAtField).toBeDefined()

    // `Array.isArray` first, and it is load-bearing rather than defensive. On the installed
    // vitest 4.1.10, `expect(undefined).toContain(fn)` passes silently when the needle is a
    // function: the matcher's "haystack must be iterable" guard rejects a string needle but
    // never runs for a function one. So `toContain` alone is vacuous for exactly this needle
    // whenever the whole `hooks` key is missing, which is the mutation this test exists to
    // catch. The isArray assertion is what fails when the wiring is deleted.
    const beforeValidateHooks = nextDueAtField?.hooks?.beforeValidate
    expect(Array.isArray(beforeValidateHooks)).toBe(true)
    expect(beforeValidateHooks).toContain(coalesceClearedNextDueAt)
    // The last assertion stops the fix being "implemented" by replacing the default.
    expect(nextDueAtField?.defaultValue).toBe(nextDueAtDefault)
  })
})
