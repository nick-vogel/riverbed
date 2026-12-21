import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { addFeedForUser } from './feedActions'
import { addFeedHandler } from './jobTasks'

// The `addFeed` task handler, at the same tier as `jobTasks.test.ts`: a Payload
// stand-in plus a mocked `addFeedForUser`, so what is measured is the HANDLER's
// contract and nothing behind it.
//
// Four properties are pinned here, and each of them is a way a user-visible
// promise breaks:
//
//   * the `done` write carries the subscription through, so the client's poll
//     has something to move into a folder;
//   * a THROWN add still writes a terminal status, so the poll does not bound
//     out on a doc stuck at `queued`;
//   * the REPLAY GUARD issues no second write, so a re-executed job cannot
//     overwrite a real `done` with a transient second-run failure;
//   * a subreddit URL reaches `addFeedForUser` UNCHANGED, because
//     canonicalization is that function's job (AC 8) and a handler that
//     "helpfully" rewrote it would move the one place the rule holds.

vi.mock('./feedActions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./feedActions')>()),
  addFeedForUser: vi.fn(async () => ({
    ok: true as const,
    feedId: 'feed-1',
    feedTitle: 'Feed One',
    subscriptionId: 'sub-1',
    reused: false,
  })),
}))

// The handler reaches for `createPayloadRequest` through a dynamic import. The
// original module is spread in rather than replaced wholesale, so any OTHER
// runtime import from `payload` in this graph still fails loudly instead of
// silently becoming `undefined` (the shape `pollJobRecovery.test.ts` uses).
const LOCAL_REQ = { marker: 'local-req' }
vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('payload')>()),
  createPayloadRequest: vi.fn(async () => LOCAL_REQ),
}))

type FeedAddDoc = {
  id: string
  user: string | { id: string }
  url: string
  postLimit?: number | null
  status: 'queued' | 'done' | 'failed'
}

const USER = { id: 'user-1', email: 'reader@example.com' }

/**
 * A payload stand-in holding THE `feed-adds` DOCUMENT, so every status rule can
 * be read back off the row the client polls rather than off the update call.
 *
 * `update` merges, as Payload's does, and a second execution of the handler sees
 * whatever the first one left — which is what makes the replay guard testable at
 * all.
 *
 * WHAT THIS CANNOT OBSERVE. There is no test database here, so this models
 * Payload's read and write semantics rather than running them. The end-to-end
 * proof that a real add leaves a real `done` row is `scripts/gate-feeds-add.mjs`.
 */
const mkPayload = (seed: FeedAddDoc) => {
  let doc: Record<string, unknown> = { ...seed }
  const payload = {
    // The catch path logs before it writes the failed status, so a stand-in
    // without a logger would throw a DIFFERENT error there and the assertion
    // under test would never run.
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    findByID: async ({ collection, id }: { collection: string; id: string | number }) => {
      if (collection === 'feed-adds') return doc
      if (collection === 'users') return USER
      throw new Error(`unexpected findByID on ${collection}/${String(id)}`)
    },
    update: async ({ collection, id, data }: { collection: string; id: string | number; data: Record<string, unknown> }) => {
      if (collection !== 'feed-adds') throw new Error(`unexpected update on ${collection}`)
      if (id !== doc.id) throw new Error(`update of a doc that does not exist: ${String(id)}`)
      doc = { ...doc, ...data }
      return doc
    },
  }
  return { payload: payload as unknown as Payload, doc: () => doc }
}

// `job` and `req` are cast because the handler args are DERIVED from Payload's
// `TaskHandlerArgs`, which wants a full `Job` and a full `PayloadRequest`.
// `input` is deliberately NOT cast, so a drift in the generated `TaskAddFeed`
// input still fails this file.
const run = (payload: Payload, addId: string) =>
  addFeedHandler({ input: { addId }, job: { id: 'job-1' } as never, req: { payload } as never })

beforeEach(() => {
  vi.mocked(addFeedForUser)
    .mockReset()
    .mockResolvedValue({ ok: true, feedId: 'feed-1', feedTitle: 'Feed One', subscriptionId: 'sub-1', reused: false })
})

describe('addFeed task handler — the done path', () => {
  it('leaves the doc at `done`, carrying the subscription the client moves into a folder', async () => {
    const { payload, doc } = mkPayload({
      id: 'add-1',
      user: 'user-1',
      url: 'https://example.com/feed.xml',
      postLimit: 10,
      status: 'queued',
    })

    const result = await run(payload, 'add-1')

    expect(doc()).toMatchObject({ id: 'add-1', status: 'done', subscriptionId: 'sub-1', reused: false })
    expect(doc().error).toBeUndefined()
    expect(result).toEqual({ output: { ok: true, subscriptionId: 'sub-1', reused: false } })
  })

  it('runs the add as the DOC OWNER, not as whoever the job runner is', async () => {
    // ASSERTED ON THE COLLABORATOR, DELIBERATELY. Access control is enforced
    // inside `addFeedForUser` against the req and user it is handed, and that
    // function is stubbed here, so which identity the add ran under leaves no
    // trace on the `feed-adds` doc and none in the output. The rule is worth its
    // own test even so: the handler runs on the queue with no request user, and
    // a req built for anyone but the doc's owner would subscribe the wrong
    // account. `scripts/gate-feeds-add.mjs` is the end-to-end proof.
    const { payload } = mkPayload({
      id: 'add-1',
      user: 'user-1',
      url: 'https://example.com/feed.xml',
      status: 'queued',
    })

    await run(payload, 'add-1')

    const [, threadedReq, user] = vi.mocked(addFeedForUser).mock.calls[0]
    expect(threadedReq).toBe(LOCAL_REQ)
    expect(user).toBe(USER)
  })

  it('carries `reused: true` onto the doc rather than flattening it', async () => {
    const { payload, doc } = mkPayload({ id: 'add-2', user: { id: 'user-1' }, url: 'https://example.com/f.xml', status: 'queued' })
    vi.mocked(addFeedForUser).mockResolvedValueOnce({
      ok: true,
      feedId: 'feed-9',
      feedTitle: 'Shared',
      subscriptionId: 'sub-9',
      reused: true,
    })

    await run(payload, 'add-2')

    expect(doc()).toMatchObject({ status: 'done', subscriptionId: 'sub-9', reused: true })
  })

  it('coerces an unrecognized stored postLimit back to the default rather than trusting it', async () => {
    // `defaultValue` applies at row creation only, so a doc can carry no limit
    // at all, and nothing stops a stored 10000 from riding an old row.
    //
    // ASSERTED ON THE COLLABORATOR, DELIBERATELY: the limit governs how much
    // `addFeedForUser` fetches, and that function is stubbed here, so the value
    // reaches no return value and no document. This is the same class of rule as
    // the budget in `extraction.test.ts`.
    const { payload } = mkPayload({ id: 'add-3', user: 'user-1', url: 'https://example.com/f.xml', postLimit: 10000, status: 'queued' })

    await run(payload, 'add-3')

    const [, , , , postLimit] = vi.mocked(addFeedForUser).mock.calls[0]
    expect(postLimit).toBe(25)
  })
})

describe('addFeed task handler — the failure paths', () => {
  it('leaves the doc at `failed` with the server reason VERBATIM on an { ok: false } result', async () => {
    const { payload, doc } = mkPayload({ id: 'add-4', user: 'user-1', url: 'https://example.com/nope', status: 'queued' })
    vi.mocked(addFeedForUser).mockResolvedValueOnce({ ok: false, error: 'That page has no feed we could find.' })

    await run(payload, 'add-4')

    // Verbatim, because the UI renders this string. A generic substitution here
    // costs the user the only actionable detail they get.
    expect(doc()).toMatchObject({ status: 'failed', error: 'That page has no feed we could find.' })
  })

  it('leaves the doc at `failed` even when the add THROWS, and rethrows', async () => {
    // Without this the doc sits at `queued` forever. The client's poll bounds
    // out on `queued` and the user is left with a toast that says nothing.
    const { payload, doc } = mkPayload({ id: 'add-5', user: 'user-1', url: 'https://example.com/boom', status: 'queued' })
    vi.mocked(addFeedForUser).mockRejectedValueOnce(new Error('socket hang up'))

    await expect(run(payload, 'add-5')).rejects.toThrow('socket hang up')

    expect(doc()).toMatchObject({ status: 'failed', error: 'socket hang up' })
  })
})

describe('addFeed task handler — the replay guard', () => {
  it('keeps a `done` doc at `done` when the job is executed a second time', async () => {
    // Any job can be executed twice: a handler that resolves and writes `done`
    // before the container dies leaves a claimed-but-uncompleted `payload-jobs`
    // row, which the runner reselects once the lease expires. The hazard is
    // stated exactly as it happens: the SECOND run's add fails transiently, so
    // an unguarded replay would overwrite a real success with a specific,
    // trustworthy-looking error the user then acts on.
    const { payload, doc } = mkPayload({ id: 'add-6', user: 'user-1', url: 'https://example.com/f.xml', status: 'queued' })

    await run(payload, 'add-6')
    expect(doc()).toMatchObject({ status: 'done', subscriptionId: 'sub-1' })

    vi.mocked(addFeedForUser).mockResolvedValueOnce({ ok: false, error: 'Could not reach that site.' })
    const replay = await run(payload, 'add-6')

    expect(replay).toEqual({ output: {} })
    expect(doc()).toMatchObject({ status: 'done', subscriptionId: 'sub-1' })
    expect(doc().error).toBeUndefined()
  })

  it('does NOT guard a `failed` doc, because a replay can only improve it', async () => {
    // Deliberately asymmetric, matching `runOpmlImport`. Widening the guard to
    // `!== 'queued'` would strand a doc that could still succeed.
    const { payload, doc } = mkPayload({ id: 'add-7', user: 'user-1', url: 'https://example.com/f.xml', status: 'failed' })

    await run(payload, 'add-7')

    expect(doc()).toMatchObject({ status: 'done', subscriptionId: 'sub-1' })
  })
})

describe('addFeed task handler — a subreddit input', () => {
  it('hands the subreddit listing URL to addFeedForUser UNCHANGED', async () => {
    // AC 8: canonicalization to the single `top/.rss?t=day` endpoint happens
    // inside `addFeedForUser`, which is the one place every add path routes
    // through. A handler that rewrote it here would move that rule out of the
    // only place it holds, and the poller would keep fetching the wrong URL.
    //
    // ASSERTED ON THE COLLABORATOR, DELIBERATELY. The rule is about what the
    // handler does NOT do to the URL on its way past, and the URL it hands over
    // appears in no return value and on no document — `feed-adds` stores the URL
    // the user submitted, not the one the add was run with.
    const { payload, doc } = mkPayload({
      id: 'add-8',
      user: 'user-1',
      url: 'https://www.reddit.com/r/rss/',
      postLimit: 50,
      status: 'queued',
    })
    vi.mocked(addFeedForUser).mockResolvedValueOnce({
      ok: true,
      feedId: 'feed-r',
      feedTitle: 'r/rss',
      subscriptionId: 'sub-r',
      reused: true,
    })

    await run(payload, 'add-8')

    const [, , , url, postLimit] = vi.mocked(addFeedForUser).mock.calls[0]
    expect(url).toBe('https://www.reddit.com/r/rss/')
    expect(postLimit).toBe(50)
    expect(doc()).toMatchObject({ status: 'done', subscriptionId: 'sub-r', reused: true })
  })
})
