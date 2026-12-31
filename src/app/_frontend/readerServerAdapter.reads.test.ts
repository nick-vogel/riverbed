import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { countingPayload, FOLLOWER, oneItem, STRANGER } from '../../test/countingPayload'
import { clearSaveSyncError, deleteSave } from './readerServerAdapter'

// What Retry and Remove in the outbox make the server load and send, through Payload's
// own REST routes over the in-memory database of `test/countingPayload.ts`. Both
// ignore the answer, so it holds the id and no more.
//
// WHAT THIS CANNOT OBSERVE. `test/countingPayload.ts` lists the limits of the database and
// of the direct call to the routes. `node scripts/gate-outbox-view.mjs` clicks Retry and
// Remove against a running server and a real Mongo.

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

let db: Awaited<ReturnType<typeof countingPayload>>
let answers: Response[]

const signInAs = (user: typeof FOLLOWER) => {
  const rest = db.rest(user)
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const res = await rest(input, init)
    answers.push(res)
    return res
  })
}

beforeEach(async () => {
  answers = []
  db = await countingPayload({ ...oneItem(), saves: [SAVE] })
  signInAs(FOLLOWER)
})

afterEach(() => vi.unstubAllGlobals())

describe.each([
  { name: 'Retry', run: clearSaveSyncError, after: [expect.objectContaining({ ...SAVE, syncError: null })] },
  { name: 'Remove', run: deleteSave, after: [] },
])('$name on a save in the outbox', ({ run, after }) => {
  it('gets the id back and loads no record behind the save', async () => {
    await run('save-1')

    expect(answers.map((res) => res.status)).toEqual([200])
    expect((await answers[0].json()).doc).toEqual({ id: 'save-1' })
    expect(db.rows.saves).toEqual(after)
    expect(db.reads()).toEqual(['find saves', 'find payload-locked-documents'])
  })

  it('leaves the save of another reader alone, and swallows the refusal', async () => {
    signInAs(STRANGER)

    await expect(run('save-1')).resolves.toBeUndefined()

    expect(answers.map((res) => res.status)).toEqual([403])
    expect(db.rows.saves).toEqual([SAVE])
  })

  it('swallows a request that never reached the server', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(run('save-1')).resolves.toBeUndefined()
  })
})
