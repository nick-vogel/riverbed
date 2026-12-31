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

describe('countingPayload.rest and deleteOne breaks', () => {
  it('Break 1: rest(user) keeps each returned fetch bound to its own user', async () => {
    const db = await countingPayload({ ...oneItem(), saves: [SAVE] })
    const asStranger = db.rest(STRANGER)
    const asFollower = db.rest(FOLLOWER)

    const strangerRes = await asStranger('/api/saves/save-1?depth=0&select[id]=true', { method: 'DELETE' })
    expect(strangerRes.status).toBe(403)
    expect(db.rows.saves).toEqual([SAVE])

    const followerRes = await asFollower('/api/saves/save-1?depth=0&select[id]=true', { method: 'DELETE' })
    expect(followerRes.status).toBe(200)
    expect(db.rows.saves).toEqual([])
  })

  it('Break 2: rest(user) accepts a Request object as defined by typeof fetch', async () => {
    const db = await countingPayload({ ...oneItem(), saves: [SAVE] })
    const asFollower = db.rest(FOLLOWER)

    const req = new Request('http://localhost/api/saves/save-1?depth=0&select[id]=true', { method: 'DELETE' })
    const res = await asFollower(req)
    expect(res.status).toBe(200)
    expect(db.rows.saves).toEqual([])
  })

  it('Break 3: deleteOne honours exclude-mode select instead of inverting it', async () => {
    const db = await countingPayload({ ...oneItem(), saves: [SAVE] })
    const asFollower = db.rest(FOLLOWER)

    const res = await asFollower('/api/saves/save-1?depth=0&select[articleMarkdown]=false', { method: 'DELETE' })
    expect(res.status).toBe(200)
    const { doc } = (await res.json()) as { doc: Record<string, unknown> }
    expect(doc).not.toHaveProperty('articleMarkdown')
    expect(doc).toMatchObject({
      id: 'save-1',
      why: 'worth keeping',
      suggestedFilename: 'a.md',
      syncError: 'disk full',
    })
  })
})
