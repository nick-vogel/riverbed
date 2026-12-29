import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ⚠ `vi.hoisted`, not a plain const. `vi.mock` is hoisted above the imports and
// its factory runs while `./addFeedActions` is being imported, which is BEFORE a
// top-level `const` in this file has initialised. Referencing one from the
// factory throws "Cannot access before initialization" rather than failing a
// test, which reads as the module under test being broken.
const spies = vi.hoisted(() => {
  // The single shared ledger both mocks append to. The ordering assertion below
  // is only meaningful because ONE array records BOTH calls: two separate
  // `toHaveBeenCalled` checks pass under either order and prove nothing.
  const order: string[] = []
  // ⚠ `trackSpy`, NOT `track`, and the name is load-bearing rather than a style
  // choice. `scripts/gate-analytics.mjs` walks every `.ts`/`.tsx` file under
  // `src/` — test files included — and fails on any `.track` PROPERTY ACCESS
  // that is not itself a call, which is how it catches a bound or aliased
  // tracker (`const send = op()?.track.bind(op())`). `expect(spies.trackSpy)` is
  // exactly that shape, so a spy named `track` would fail a real analytics
  // assertion from a test file that has nothing to do with the funnel it
  // guards. Only the value ASSIGNED to the mock's `track` key is a bare
  // property assignment, which the gate correctly ignores.
  const trackSpy = vi.fn((name: string) => {
    order.push(`track:${name}`)
  })
  const moveSubscriptionFolder = vi.fn(async (_subscriptionId: string, _folderId: string | null) => {
    order.push('move')
    return true
  })
  return { order, trackSpy, moveSubscriptionFolder }
})

vi.mock('./op', () => ({ op: () => ({ track: spies.trackSpy }) }))
vi.mock('./feedManageActions', () => ({ moveSubscriptionFolder: spies.moveSubscriptionFolder }))

import { addFeed, findOrCreateFolder, formatOpmlImportSummary, importOpml, pollFeedAdd, pollOpmlImport, serverReason } from './addFeedActions'
import type { OpmlReport } from './addFeedActions'

// The regression net under the folder-creation bug (Asana 1216984828423290).
// The access fault that caused it is fixed in `hooks/tenantOwnership.ts`; this
// covers the second half — that a failed folder create now SAYS why. The exact
// bodies below are what the dev server actually answered on 2026-08-03, not
// invented shapes: the 400 is a verbatim capture of the admin's failing create.
const response = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

describe('serverReason', () => {
  it('prefers the summary, which names the field, over the nested message, which does not', async () => {
    const payloadValidation = {
      errors: [
        {
          name: 'ValidationError',
          data: { collection: 'folders', errors: [{ label: 'User', message: 'This field is required.', path: 'user' }] },
          message: 'The following field is invalid: User',
        },
      ],
    }
    const reason = await serverReason(response(400, payloadValidation))
    // The distinction the ordering exists for: the fallback alone would not
    // have told anyone which field was at fault, which is how the bug hid.
    expect(reason).toBe('The following field is invalid: User')
  })

  it('falls back to the nested field message when there is no summary', async () => {
    const body = { errors: [{ data: { errors: [{ message: 'This field is required.' }] } }] }
    expect(await serverReason(response(400, body))).toBe('This field is required.')
  })

  it('reads an access denial, which carries only a summary', async () => {
    const body = { errors: [{ message: 'You are not allowed to perform this action.' }] }
    expect(await serverReason(response(403, body))).toBe('You are not allowed to perform this action.')
  })

  it('is empty rather than throwing on a body that is not JSON', async () => {
    expect(await serverReason(response(502, '<html>Bad Gateway</html>'))).toBe('')
  })

  it('is empty on a JSON body with no errors array, so the caller keeps its own wording', async () => {
    expect(await serverReason(response(500, { ok: false }))).toBe('')
    expect(await serverReason(response(500, { errors: [] }))).toBe('')
    expect(await serverReason(response(500, { errors: 'nope' }))).toBe('')
  })

  // ⚠ This case exists because the obvious version of it could not fail.
  // Asserting `{ errors: 'nope' }` was the first attempt, and it passed with the
  // `Array.isArray` guard REMOVED — indexing a string yields the character 'n',
  // which has no `.message`, so both versions returned ''. A guard whose removal
  // changes no test is not being tested. This shape is the one that separates
  // them: a truthy non-array that DOES answer to [0].
  it('ignores an errors value that is not an array, even when indexing it would yield a message', async () => {
    const notAnArray = { errors: { 0: { message: 'a message from a shape Payload never sends' } } }
    expect(await serverReason(response(500, notAnArray))).toBe('')
  })
})

// The background add: enqueue, then poll (phase 1 of the feed-add spec).
//
// `/app-feeds/add` no longer performs the fetch inside the request, so the
// completion side effects moved off `AddFeedDialog.submitUrl` and onto
// `pollFeedAdd`. This block is what pins them there, and pins their ORDER.

const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>()

// A `feed-adds` doc as Payload's REST read answers it.
const feedAddDoc = (doc: Record<string, unknown>) => response(200, doc)

beforeEach(() => {
  spies.order.length = 0
  spies.trackSpy.mockClear()
  spies.moveSubscriptionFolder.mockClear()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('addFeed', () => {
  it('returns the add id the enqueue answers with, and tracks nothing', async () => {
    fetchMock.mockResolvedValueOnce(response(200, { ok: true, addId: 'add-1' }))

    const result = await addFeed('https://example.com/rss', 20)

    expect(result).toEqual({ ok: true, addId: 'add-1' })
    expect(fetchMock.mock.calls[0][0]).toBe('/app-feeds/add')
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      url: 'https://example.com/rss',
      postLimit: 20,
    })
    // The add has not happened yet. Enqueuing one is not adding one, and an
    // event fired here would count every rejected URL as a success.
    expect(spies.trackSpy).not.toHaveBeenCalled()
  })

  it('reports the server reason when the enqueue itself is refused', async () => {
    fetchMock.mockResolvedValueOnce(response(400, { ok: false, error: 'url is required' }))

    expect(await addFeed('')).toEqual({ ok: false, error: 'url is required' })
    expect(spies.trackSpy).not.toHaveBeenCalled()
  })
})

describe('pollFeedAdd', () => {
  it('fires feed_added BEFORE the folder move, so a failed move cannot erase the add', async () => {
    fetchMock.mockResolvedValueOnce(
      feedAddDoc({ id: 'add-1', status: 'done', subscriptionId: 'sub-9', reused: false }),
    )

    const result = await pollFeedAdd('add-1', { folderId: 'folder-3', tries: 3, intervalMs: 1 })

    expect(result).toEqual({ ok: true, subscriptionId: 'sub-9', reused: false })
    // THE ASSERTION. One ledger, both calls, exact sequence. Swapping the two
    // statements in `pollFeedAdd` flips this array and fails here; a pair of
    // `toHaveBeenCalled` checks would stay green under both orders.
    expect(spies.order).toEqual(['track:feed_added', 'move'])
    expect(spies.moveSubscriptionFolder).toHaveBeenCalledWith('sub-9', 'folder-3')
  })

  it('runs no move when no folder was chosen, and still tracks the add', async () => {
    fetchMock.mockResolvedValueOnce(
      feedAddDoc({ id: 'add-1', status: 'done', subscriptionId: 'sub-9', reused: true }),
    )

    const result = await pollFeedAdd('add-1', { tries: 3, intervalMs: 1 })

    expect(result).toEqual({ ok: true, subscriptionId: 'sub-9', reused: true })
    expect(spies.order).toEqual(['track:feed_added'])
    expect(spies.moveSubscriptionFolder).not.toHaveBeenCalled()
  })

  it('keeps re-reading the SAME doc until it goes terminal, and ticks between polls', async () => {
    // A stand-in for Payload's REST read rather than a queue of canned answers:
    // only `/api/feed-adds/add-1` exists, and it reports `queued` twice before
    // going `done`. A poll aimed anywhere else, or one that stopped after the
    // first read, therefore ends in `ok: false` instead of the subscription.
    let reads = 0
    fetchMock.mockImplementation(async (url: string) => {
      if (url !== '/api/feed-adds/add-1') return response(404, { errors: [{ message: 'not found' }] })
      reads += 1
      return reads < 3
        ? feedAddDoc({ id: 'add-1', status: 'queued' })
        : feedAddDoc({ id: 'add-1', status: 'done', subscriptionId: 'sub-9' })
    })
    const onTick = vi.fn()

    const result = await pollFeedAdd('add-1', { tries: 5, intervalMs: 1, onTick })

    expect(result).toMatchObject({ ok: true, subscriptionId: 'sub-9' })
    // Once per non-terminal poll, never after the terminal one: the caller
    // redraws the sidebar itself on completion.
    expect(onTick).toHaveBeenCalledTimes(2)
  })

  it('returns the server error verbatim on a failed doc, and fires nothing', async () => {
    fetchMock.mockResolvedValueOnce(
      feedAddDoc({ id: 'add-1', status: 'failed', error: 'No feed found at that URL.' }),
    )

    const result = await pollFeedAdd('add-1', { folderId: 'folder-3', tries: 3, intervalMs: 1 })

    // Verbatim, not a house string. AC 4 renders exactly this to the user, and
    // "Could not add that feed." is the message this replaces.
    expect(result).toEqual({ ok: false, error: 'No feed found at that URL.' })
    expect(spies.order).toEqual([])
  })

  it('bounds out on a doc that never leaves queued, and fires nothing', async () => {
    // A FACTORY, not `mockResolvedValue(feedAddDoc(...))`. A `Response` body can
    // be read once; handing the same instance back four times makes reads 2-4
    // throw, the helper's `.catch(() => ({}))` swallows it, and the test then
    // passes off an empty doc rather than off a genuinely queued one.
    fetchMock.mockImplementation(async () => feedAddDoc({ id: 'add-1', status: 'queued' }))

    const result = await pollFeedAdd('add-1', { folderId: 'folder-3', tries: 4, intervalMs: 1 })

    expect(result).toEqual({ ok: false, error: 'Adding that feed timed out.' })
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(spies.order).toEqual([])
  })
})

// A DROPPED REQUEST, as distinct from a refused one (#167). `fetch` rejects
// when the network is down or the tab is offline, and every one of these four
// used to let that rejection out. Their callers in the reader are toast
// handlers that nothing awaits, so the user watched the dialog close and then
// saw nothing at all: no toast, no retry, and no way to tell whether the add
// went in. Each function now answers a dropped request the way it answers a
// refused one, with an `ok: false` the caller already renders, and a dropped
// POLL is not terminal: the job is still running on the server, so the poll
// keeps going until the doc goes terminal or the tries run out.
describe('a dropped request', () => {
  it('addFeed reports it as a refused enqueue, and tracks nothing', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))

    expect(await addFeed('https://example.com/rss')).toEqual({
      ok: false,
      error: 'Could not reach the server. Try again.',
    })
    expect(spies.trackSpy).not.toHaveBeenCalled()
  })

  it('importOpml reports it as a refused enqueue', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))

    expect(await importOpml('<opml/>')).toEqual({ ok: false, error: 'Could not reach the server. Try again.' })
  })

  it('pollFeedAdd keeps polling past it, because the job is still running', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(feedAddDoc({ id: 'add-1', status: 'done', subscriptionId: 'sub-1' }))

    const result = await pollFeedAdd('add-1', { tries: 3, intervalMs: 1 })

    expect(result).toEqual({ ok: true, subscriptionId: 'sub-1', reused: false })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(spies.trackSpy).toHaveBeenCalledWith('feed_added')
  })

  it('pollOpmlImport keeps polling past it, for the same reason', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(response(200, { id: 'imp-1', status: 'done', created: 2, reused: 1, skipped: 0 }))

    const result = await pollOpmlImport('imp-1', { tries: 3, intervalMs: 1 })

    expect(result).toEqual({ ok: true, report: { created: 2, reused: 1, skipped: 0 } })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

// The OPML import summary sentence.
//
// The defect this covers: the toast read "N already subscribed" off
// `report.reused`, which counts whether the SHARED feed document already
// existed, not whether THIS user had subscribed before. The claim was false for
// a first-time importer of any feed another account already reads.

describe('formatOpmlImportSummary', () => {
  it('never claims the importing user was already subscribed, at any reused count', () => {
    // A spread, not one value. The false claim scaled with the count, so one
    // sample could pass against a formatter that only special-cased zero.
    for (const reused of [1, 5, 150]) {
      const out = formatOpmlImportSummary({ created: 0, reused, skipped: 0 })
      // Exact equality, not `not.toContain`. A substring check stays green
      // against any reworded version of the same false claim.
      expect(out).toBe('Import complete.')
    }
  })

  it('reports only the skipped rows, never a count of feeds added, and appends the redraw caveat only when the redraw failed', () => {
    const cases: { report: OpmlReport; redrawFailed: boolean; expected: string }[] = [
      { report: { created: 3, reused: 0, skipped: 0 }, redrawFailed: false, expected: 'Import complete.' },
      { report: { created: 2, reused: 0, skipped: 1 }, redrawFailed: false, expected: 'Import complete: 1 skipped.' },
      { report: { created: 0, reused: 5, skipped: 0 }, redrawFailed: false, expected: 'Import complete.' },
      {
        report: { created: 2, reused: 5, skipped: 1 },
        redrawFailed: true,
        expected: 'Import complete: 1 skipped. Refresh to see them.',
      },
    ]
    for (const { report, redrawFailed, expected } of cases) {
      expect(formatOpmlImportSummary(report, { redrawFailed })).toBe(expected)
    }
  })
})

describe('findOrCreateFolder, when the create is refused', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each<[string, () => Promise<Response>]>([
    ['finds no such folder', async () => Response.json({ docs: [] })],
    ['is refused', async () => new Response('<html>', { status: 502 })],
    ['answers with a page', async () => new Response('<html>')],
    ['is dropped', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])("gives the server's reason when the lookup %s", async (_how, lookup) => {
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? Promise.resolve(Response.json({ errors: [{ message: 'Name is too long.' }] }, { status: 400 })) : lookup(),
    )
    await expect(findOrCreateFolder('News', [])).resolves.toEqual({
      ok: false,
      error: 'Could not create that folder. Name is too long.',
    })
  })
})
