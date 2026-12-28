import { expect, it } from 'vitest'

import { mkCyclePayload, redditFeed } from '../../../../src/test/pollCyclePayload'

it('a feed the cycle loaded does not change when the cycle writes to it', async () => {
  const marked = '2026-08-01T00:00:00.000Z'
  const { payload, docs } = mkCyclePayload([redditFeed('f1', { rateLimitedAt: marked })])

  const loaded = (await payload.find({ collection: 'feeds' })).docs[0]
  await payload.update({ collection: 'feeds', id: 'f1', data: { rateLimitedAt: null } })

  expect(docs[0].rateLimitedAt).toBeNull()
  expect(loaded.rateLimitedAt).toBe(marked)
})
