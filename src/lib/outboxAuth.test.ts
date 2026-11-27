import { createHash, randomBytes } from 'node:crypto'
import type { Payload, Where } from 'payload'
import { describe, expect, it } from 'vitest'

import { verifyOutboxToken } from './outboxAuth'

// Two rules are defended here, both as facts about what `verifyOutboxToken`
// RETURNS for a given set of stored token documents:
//
//   * a revoked token is rejected and a live token is accepted;
//   * the WHOLE presented string is hashed, so an `rvbd_`-prefixed token
//     (src/app/app-tokens.ts) and a bare 64-hex token, which is every token
//     already installed in a bridge client, both verify by the same path.
//
// The stub EVALUATES the `where` the function builds against seeded token
// documents rather than asserting its shape, so a `revokedAt` clause that is
// present but wrong still fails, and a deleted one fails too.
//
// WHAT THIS FILE CANNOT OBSERVE. This repository has no test database, so
// nothing here runs against Mongo. `matches()` below is a MODEL of Payload's
// query semantics, not Payload's own query builder: if the model and Mongo
// disagree, this file is green and production is wrong. The end-to-end proof
// that a real revoke really 401s the real outbox is `scripts/gate-tokens.mjs`
// (`pnpm gate:tokens`), which PATCHes `revokedAt` through the REST API and then
// asserts the next `/app-outbox` request returns 401. Run that gate for any
// change to the lookup, not this file alone.
//
// The evaluator is copied from `src/lib/newItemsProbeCycle.test.ts` rather than
// shared with it for two reasons: that copy is a local const in a file this
// change does not own, and it does not model `exists`, which is the operator
// this file turns on.

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

type TokenDoc = { id: string; tokenHash: string; user: { id: string; email: string }; revokedAt?: string | null }

const matches = (doc: TokenDoc, where: Where): boolean => {
  if (Array.isArray(where.and)) return where.and.every((w) => matches(doc, w as Where))
  if (Array.isArray(where.or)) return where.or.some((w) => matches(doc, w as Where))

  for (const [field, condition] of Object.entries(where)) {
    const value = (doc as unknown as Record<string, unknown>)[field]
    for (const [op, operand] of Object.entries(condition as Record<string, unknown>)) {
      switch (op) {
        case 'equals':
          if (String(value) !== String(operand)) return false
          break
        case 'exists': {
          // Payload treats an explicit null as "not set" for `exists`, and a
          // revoke writes a date while an unrevoked token has either no
          // property at all or a null one. Both of those are live.
          const present = value !== undefined && value !== null
          if (present !== (operand === true || operand === 'true')) return false
          break
        }
        default:
          // A new operator must be modelled here rather than silently ignored:
          // an unmodelled clause would read as "matches everything".
          throw new Error(`unmodelled query operator: ${op}`)
      }
    }
  }
  return true
}

/**
 * A payload handle that answers `find` by running the real `where` against a
 * seeded set of `api-tokens` documents, and records which documents each query
 * admitted.
 */
const mkPayload = (docs: TokenDoc[]) => {
  const admitted: string[][] = []
  return {
    admitted,
    payload: {
      find: async (args: { collection: string; where?: Where; limit?: number }) => {
        if (args.collection !== 'api-tokens') throw new Error(`unexpected find on ${args.collection}`)
        const hits = docs.filter((doc) => matches(doc, args.where as Where)).slice(0, args.limit ?? docs.length)
        admitted.push(hits.map((doc) => doc.id))
        return { docs: hits }
      },
    } as unknown as Payload,
  }
}

const requestWith = (rawToken: string) =>
  new Request('https://example.test/api/outbox', {
    headers: { authorization: `Token ${rawToken}` },
  })

const liveUser = { id: 'user_live', email: 'live@example.test' }
const revokedUser = { id: 'user_revoked', email: 'revoked@example.test' }
const strangerUser = { id: 'user_stranger', email: 'stranger@example.test' }

describe('verifyOutboxToken', () => {
  it('accepts a live token and rejects a revoked one from the same stored set', async () => {
    // The whole authorization decision, read as documents rather than as query
    // shape. Delete the `revokedAt` clause from the production code and the
    // revoked token starts resolving to its user, which fails here.
    const liveRaw = randomBytes(32).toString('hex')
    const revokedRaw = randomBytes(32).toString('hex')
    const otherRaw = randomBytes(32).toString('hex')

    const docs: TokenDoc[] = [
      { id: 'tok_live', tokenHash: sha256(liveRaw), user: liveUser },
      { id: 'tok_revoked', tokenHash: sha256(revokedRaw), user: revokedUser, revokedAt: '2026-08-01T00:00:00.000Z' },
      { id: 'tok_other', tokenHash: sha256(otherRaw), user: strangerUser },
    ]

    const live = mkPayload(docs)
    await expect(verifyOutboxToken(live.payload, requestWith(liveRaw))).resolves.toEqual(liveUser)
    expect(live.admitted).toEqual([['tok_live']])

    const revoked = mkPayload(docs)
    await expect(verifyOutboxToken(revoked.payload, requestWith(revokedRaw))).resolves.toBeNull()
    expect(revoked.admitted).toEqual([[]])
  })

  it('accepts a live token whose revokedAt is stored as an explicit null', async () => {
    // A token document can carry `revokedAt: null` rather than omitting the
    // property, and Payload counts that as not set. If the model of `exists`
    // ever diverges from that, an unrevoked token would 401.
    const rawToken = randomBytes(32).toString('hex')
    const { payload, admitted } = mkPayload([
      { id: 'tok_null', tokenHash: sha256(rawToken), user: liveUser, revokedAt: null },
    ])

    await expect(verifyOutboxToken(payload, requestWith(rawToken))).resolves.toEqual(liveUser)
    expect(admitted).toEqual([['tok_null']])
  })

  it('accepts an un-prefixed 64-hex token, which is every token already installed', async () => {
    const rawToken = randomBytes(32).toString('hex')
    expect(rawToken).toMatch(/^[0-9a-f]{64}$/)

    const { payload } = mkPayload([{ id: 'tok_bare', tokenHash: sha256(rawToken), user: liveUser }])

    await expect(verifyOutboxToken(payload, requestWith(rawToken))).resolves.toEqual(liveUser)
  })

  it('hashes the whole rvbd_-prefixed string rather than the part after the prefix', async () => {
    // The decoy document stores the hash of the token WITHOUT its prefix and
    // belongs to a different user. Verification that stripped the prefix before
    // hashing would return the stranger; verification that hashes the whole
    // presented string returns the owner.
    const body = randomBytes(32).toString('hex')
    const rawToken = `rvbd_${body}`
    expect(rawToken).toMatch(/^rvbd_[0-9a-f]{64}$/)

    const { payload, admitted } = mkPayload([
      { id: 'tok_prefixed', tokenHash: sha256(rawToken), user: liveUser },
      { id: 'tok_decoy_stripped', tokenHash: sha256(body), user: strangerUser },
    ])

    await expect(verifyOutboxToken(payload, requestWith(rawToken))).resolves.toEqual(liveUser)
    expect(admitted).toEqual([['tok_prefixed']])
  })

  it('rejects a token whose hash is not stored, prefixed or not', async () => {
    // The negative control. Without it every assertion above would still pass
    // against a stub that returned the user unconditionally.
    const { payload } = mkPayload([{ id: 'tok_other', tokenHash: sha256('some-other-token'), user: liveUser }])

    await expect(verifyOutboxToken(payload, requestWith(randomBytes(32).toString('hex')))).resolves.toBeNull()
    await expect(
      verifyOutboxToken(payload, requestWith(`rvbd_${randomBytes(32).toString('hex')}`)),
    ).resolves.toBeNull()
  })
})
