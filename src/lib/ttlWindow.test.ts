import type { Collection } from 'mongodb'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

// One row for each key: what a caller of `ensureUniqueKeyIndex` is told when a step fails.
// Each Mongo call is a stand-in that answers as the test says.
//
// WHAT THIS CANNOT OBSERVE. That Mongo refuses a second row for a key, that it reports rows
// that share a key as code 11000, and that the row with the highest count is kept.
// `scripts/gate-visitor-limits.mjs` proves all three against a real Mongo.

const createIndex = vi.fn()
const toArray = vi.fn()
const deleteMany = vi.fn()
const collection = {
  collectionName: 'counts',
  createIndex,
  aggregate: () => ({ toArray }),
  deleteMany,
} as unknown as Collection

const sharedKey = () => Object.assign(new Error('two rows share a key'), { code: 11000 })
const ensure = async () => (await import('./ttlWindow')).ensureUniqueKeyIndex(collection, 'key')

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.stubEnv('MONGODB_URL', 'mongodb://127.0.0.1:1/never-connected')
  createIndex.mockResolvedValue('key_1')
  toArray.mockResolvedValue([{ ids: ['kept', 'extra'] }])
  deleteMany.mockResolvedValue({ deletedCount: 1 })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('ensureUniqueKeyIndex', () => {
  it('lets no caller through before the index is there', async () => {
    let built = () => {}
    createIndex.mockReturnValue(new Promise<void>((resolve) => (built = resolve)))
    let through = 0
    const callers = [ensure(), ensure()].map((caller) => caller.then(() => through++))

    await vi.waitFor(() => expect(createIndex).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(through).toBe(0)

    built()
    await Promise.all(callers)
    expect(through).toBe(2)
  })

  it('removes the extra rows of a key, and then builds the index', async () => {
    createIndex.mockRejectedValueOnce(sharedKey())

    await ensure()

    expect(deleteMany).toHaveBeenCalledExactlyOnceWith({ _id: { $in: ['extra'] } })
    expect(createIndex).toHaveBeenCalledTimes(2)
  })

  it('removes no row when the index fails for another reason, and tells the caller', async () => {
    createIndex.mockRejectedValueOnce(new Error('no connection'))

    await expect(ensure()).rejects.toThrow('no connection')
    expect(deleteMany).not.toHaveBeenCalled()
  })

  it.each([
    ['the first build', () => createIndex.mockRejectedValueOnce(new Error('step failed'))],
    [
      'the search for extra rows',
      () => {
        createIndex.mockRejectedValueOnce(sharedKey())
        toArray.mockRejectedValueOnce(new Error('step failed'))
      },
    ],
    [
      'the removal of extra rows',
      () => {
        createIndex.mockRejectedValueOnce(sharedKey())
        deleteMany.mockRejectedValueOnce(new Error('step failed'))
      },
    ],
    [
      'the second build',
      () => {
        createIndex.mockRejectedValueOnce(sharedKey()).mockRejectedValueOnce(new Error('step failed'))
      },
    ],
  ])('tells the caller when %s fails, and tries again for the next one', async (_, fail) => {
    fail()

    await expect(ensure()).rejects.toThrow('step failed')
    await expect(ensure()).resolves.toBeUndefined()
  })
})
