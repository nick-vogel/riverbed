import { describe, expect, it } from 'vitest'

import { buildProjectionFromSelect } from '../../../../node_modules/@payloadcms/db-mongodb/dist/utilities/buildProjectionFromSelect.js'
import { countingPayload, FOLLOWER, oneItem } from '../../../../src/test/countingPayload'

describe('countingPayload select projection matches Payload and Mongo', () => {
  it('handles exclude-mode select ({ feed: false }) by loading non-excluded fields like Mongo does', async () => {
    const db = await countingPayload(oneItem())
    const req = await db.as(FOLLOWER)
    const itemsConfig = db.payload.collections['items'].config

    const realProj = buildProjectionFromSelect({
      adapter: { payload: db.payload },
      fields: itemsConfig.flattenedFields,
      select: { feed: false },
    })
    expect(realProj).toHaveProperty('extractedHtml', true)
    expect(realProj).not.toHaveProperty('feed')

    const doc = await db.payload.findByID({
      collection: 'items',
      id: 'i1',
      depth: 0,
      select: { feed: false },
      overrideAccess: false,
      req,
    })

    expect(doc.title).toBe('An article')
    expect(doc.extractedHtml).toBe('<p>Body text.</p>')
    expect(doc.extractionStatus).toBe('ok')
    expect('feed' in doc).toBe(false)
    expect([...db.loaded]).toContain('items.extractedHtml')
    expect([...db.loaded]).not.toContain('items.feed')
  })

  it('does not treat undefined keys in include-mode select as loaded', async () => {
    const db = await countingPayload(oneItem())
    const req = await db.as(FOLLOWER)
    const select = { title: true, extractedHtml: undefined } as unknown as Record<string, boolean>

    await db.payload.findByID({
      collection: 'items',
      id: 'i1',
      depth: 0,
      select,
      overrideAccess: false,
      req,
    })

    expect([...db.loaded].filter((field) => field.startsWith('items.'))).toEqual(['items.id', 'items.title'])
  })
})
