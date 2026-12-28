import type { Where } from 'payload'
import { describe, expect, it } from 'vitest'

import { evaluateWhere } from './evaluateWhere'

const doc = { user: 'user-1', feed: 'feed-1' }
const matching: Where = { feed: { equals: 'feed-1' } }
const missing: Where = { feed: { equals: 'feed-2' } }

describe('evaluateWhere with a field beside a group', () => {
  it.each<[string, Where]>([
    ['and', { and: [matching] }],
    ['or', { or: [missing, matching] }],
  ])('reads the field beside `%s`', (_name, group) => {
    expect(evaluateWhere(doc, { ...group, user: { equals: 'user-1' } })).toBe(true)
    expect(evaluateWhere(doc, { ...group, user: { equals: 'user-2' } })).toBe(false)
  })

  it.each<[string, Where]>([
    ['and', { and: [matching] }],
    ['or', { or: [matching] }],
  ])('throws on an unmodelled operator beside `%s`', (_name, group) => {
    expect(() => evaluateWhere(doc, { ...group, user: { near: '0,0' } })).toThrow('unmodelled query operator: near')
  })

  it('requires both groups when a query has `and` and `or`', () => {
    expect(evaluateWhere(doc, { and: [matching], or: [matching] })).toBe(true)
    expect(evaluateWhere(doc, { and: [matching], or: [missing] })).toBe(false)
    expect(evaluateWhere(doc, { and: [missing], or: [matching] })).toBe(false)
  })

  it('matches everything on an empty `and` and nothing on an empty `or`', () => {
    expect(evaluateWhere(doc, { and: [] })).toBe(true)
    expect(evaluateWhere(doc, { or: [] })).toBe(false)
  })

  it.each<[string, Where]>([
    ['a matching `or` clause', { or: [matching, { user: { near: '0,0' } }] }],
    ['a failing `and` clause', { and: [missing, { user: { near: '0,0' } }] }],
    ['a failing field', { feed: { equals: 'feed-2' }, user: { near: '0,0' } }],
  ])('throws on an unmodelled operator after %s', (_name, where) => {
    expect(() => evaluateWhere(doc, where)).toThrow('unmodelled query operator: near')
  })
})
