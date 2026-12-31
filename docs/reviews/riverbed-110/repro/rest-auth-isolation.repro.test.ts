import { describe, expect, it } from 'vitest'

import { countingPayload, FOLLOWER, oneItem, STRANGER } from '../../../../src/test/countingPayload'

const SAVE = {
  id: 'save-1',
  user: 'follower',
  item: 'i1',
  why: 'worth keeping',
  renderedMarkdown: 'The article.',
  articleMarkdown: 'The article.',
  suggestedFilename: 'a.md',
  syncError: 'disk full',
}

describe('countingPayload.rest() per-client auth isolation', () => {
  it('keeps an earlier rest(STRANGER) client unauthorized after creating rest(FOLLOWER)', async () => {
    const db = await countingPayload({ ...oneItem(), saves: [SAVE] })
    const asStranger = db.rest(STRANGER)
    const asFollower = db.rest(FOLLOWER)
    expect(asFollower).toBeTypeOf('function')

    const res = await asStranger('/api/saves/save-1?depth=0&select[id]=true', { method: 'DELETE' })

    expect(res.status).toBe(403)
    expect(db.rows.saves).toEqual([SAVE])
  })
})
