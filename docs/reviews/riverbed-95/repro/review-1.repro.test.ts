import { describe, expect, it } from 'vitest'

import { computeUnreadSummary } from '../../../../src/lib/unreadSummary'

describe('riverbed#95 review-1 repro', () => {
  it('Finding 1: listSummary leaves a dangling ZWJ (U+200D) before the ellipsis instead of matching cutTo', async () => {
    const zwjSummary = 'a'.repeat(1497) + '👩\u200d💻 and more'
    const payload = {
      find: async ({ collection }: { collection: string }) => {
        if (collection === 'subscriptions') return { docs: [{ id: 's1', feed: { id: 'f1', url: 'https://a.test/f' } }] }
        if (collection === 'items') return { docs: [{ id: 'i1', title: 'A', feed: 'f1', summary: zwjSummary }] }
        return { docs: [] }
      },
      count: async () => ({ totalDocs: 1 }),
    }
    type Opts = Parameters<typeof computeUnreadSummary>[0]
    const { items } = await computeUnreadSummary({
      payload: payload as unknown as Opts['payload'],
      req: {} as Opts['req'],
      user: { id: 'u1' },
    })

    expect(items[0].summary).toBe('a'.repeat(1497) + '👩…')
    expect(items[0].summaryCut).toBe(true)
  })
})
