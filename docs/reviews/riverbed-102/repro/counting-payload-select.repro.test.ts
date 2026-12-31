import { describe, expect, it } from 'vitest'

import { countingPayload, FOLLOWER, oneItem } from '../../../../src/test/countingPayload'

describe('repro: countingPayload pick silently inverts exclude-mode select', () => {
  it('rejects or honours exclude-mode select instead of loading the excluded field', async () => {
    const db = await countingPayload(oneItem())
    const req = await db.as(FOLLOWER)

    let threw = false
    try {
      await db.payload.findByID({
        collection: 'items',
        id: 'i1',
        depth: 0,
        select: { extractedHtml: false },
        overrideAccess: false,
        req,
      })
    } catch {
      threw = true
    }

    expect(threw || !db.loaded.has('items.extractedHtml')).toBe(true)
  })
})
