import { beforeEach, describe, expect, it, vi } from 'vitest'

import { REDDIT_NON_FETCH_OUTCOME } from '../lib/redditHostClass'

// AC 11's second half: the PER-FEED refresh endpoint, POST /app-feeds/:id/refresh.
//
// Until this file existed, nothing in the suite named this route or the
// `REDDIT_NON_FETCH_OUTCOME` constant. The scope-kick half of AC 11 was covered
// by scopeRefreshReddit.test.ts, so the whole suite stayed green with the
// endpoint's Reddit branch removed, inverted, or moved.
//
// Two defects this file exists to catch, both of which shipped green:
//
//   1. Inverting the `isRedditUrl` guard. Every Reddit feed would then be
//      fetched on demand, and a repeated tap on Refresh would break the
//      once-per-day contract the whole spec exists to establish, spending the
//      day's Reddit allowance against a host that is already throttling us.
//   2. Moving the Reddit check BELOW `assertRefreshAllowance`. The response
//      would look identical, so no outcome assertion can see it, while the tap
//      spends the user's 60-second per-(user, feed) budget on a request that is
//      never made. That is why the ordering gets an assertion of its own.
//
// The route is exercised through its real handler, reached at
// `Route.options.server.handlers.POST`, so the test runs the same code the
// server runs. Only the route's dynamic `await import(...)` targets are
// replaced.
//
// WHAT THIS CANNOT OBSERVE. The handler is real, but the Payload stand-in below
// is a MODEL of its data layer: this repository has no test database, so the
// subscription and feed the handler reads are the ones this file handed it, and
// nothing here proves the route is MOUNTED at the path a client posts to.
// `node scripts/gate-reddit-refresh-notice.mjs` is the covering step: it taps
// Refresh on a real subreddit in a browser and reads the notice back.

const auth = vi.fn()
const find = vi.fn()
const findByID = vi.fn()

vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({ auth, find, findByID })),
  createPayloadRequest: vi.fn(async () => ({})),
}))

// The route imports the real Payload config purely to build the client. Nothing
// here reads it, and loading the real one would pull the whole CMS into a unit
// test.
vi.mock('@payload-config', () => ({ default: {} }))

const assertRefreshAllowance = vi.fn(async (..._args: unknown[]) => true)
vi.mock('../lib/refreshLimit', () => ({
  assertRefreshAllowance: (...args: unknown[]) => assertRefreshAllowance(...args),
}))

type PersistResult = {
  status: number
  notModified: boolean
  newItems: number
  throttled: boolean
  error?: string
}
const OK_RESULT: PersistResult = { status: 200, notModified: false, newItems: 3, throttled: false }

const fetchAndPersistFeed = vi.fn(async (..._args: unknown[]): Promise<PersistResult> => OK_RESULT)
vi.mock('../lib/pollFeeds', () => ({
  fetchAndPersistFeed: (...args: unknown[]) => fetchAndPersistFeed(...args),
}))

const resolveFeedFavicon = vi.fn(async (..._args: unknown[]) => {})
vi.mock('../lib/faviconResolver', () => ({
  resolveFeedFavicon: (...args: unknown[]) => resolveFeedFavicon(...args),
}))

// Deliberately NOT stubbed. The host-class predicate is the thing under test
// here, so the route must run the real one; a hand-written stand-in would let
// the class and the route drift apart, which is the exact failure
// redditHostClass.ts's own docblock says a second definition causes.
vi.mock('../lib/redditHostClass', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/redditHostClass')>()
  return { ...actual }
})

type PostHandler = (ctx: { request: Request; params: { id: string } }) => Promise<Response>

const postHandler = async (): Promise<PostHandler> => {
  const mod = await import('./app-feeds.$id.refresh')
  const options = (mod.Route as unknown as { options: { server: { handlers: { POST: PostHandler } } } }).options
  return options.server.handlers.POST
}

const call = async (id: string): Promise<Response> => {
  const handler = await postHandler()
  return handler({ request: new Request('https://riverbedfeed.com/app-feeds/f1/refresh', { method: 'POST' }), params: { id } })
}

const REDDIT_FEED = { id: 'f-reddit', url: 'https://www.reddit.com/r/selfhosted/top/.rss?t=day' }
const BLOG_FEED = { id: 'f-blog', url: 'https://simonwillison.net/atom/everything/' }

const signedIn = () => auth.mockResolvedValue({ user: { id: 'u1' } })
const subscribed = () => find.mockResolvedValue({ docs: [{ id: 'sub1' }] })

describe('POST /app-feeds/:id/refresh — Reddit exclusion (AC 11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    assertRefreshAllowance.mockResolvedValue(true)
    fetchAndPersistFeed.mockResolvedValue(OK_RESULT)
    resolveFeedFavicon.mockResolvedValue(undefined)
    signedIn()
    subscribed()
  })

  it('performs no fetch for a Reddit-hosted feed and reports the once-daily outcome', async () => {
    findByID.mockResolvedValue(REDDIT_FEED)

    const res = await call('f-reddit')
    const body = await res.json()

    expect(fetchAndPersistFeed).not.toHaveBeenCalled()
    expect(res.status).toBe(200)
    // `ok: true`, never `ok: false`: the panel trips 'Refresh did not complete.'
    // on a falsy `ok`, and the feed is working exactly as designed.
    expect(body.ok).toBe(true)
    expect(body.outcome).toBe(REDDIT_NON_FETCH_OUTCOME)
    expect(body.newItems).toBe(0)
    expect(body.notModified).toBe(false)
  })

  it('does not spend the refresh allowance on a Reddit-hosted feed', async () => {
    // THE ORDERING GUARD. Move the Reddit check below `assertRefreshAllowance`
    // and the response above is byte-identical, so only this assertion sees it.
    // The cost of the regression is real: the user's 60-second budget for this
    // feed is consumed by a tap that never reaches the network, so a subsequent
    // refresh of the SAME feed is refused with a 429 for no reason at all.
    findByID.mockResolvedValue(REDDIT_FEED)

    await call('f-reddit')

    expect(assertRefreshAllowance).not.toHaveBeenCalled()
  })

  it('still fetches a non-Reddit feed', async () => {
    // The anti-vacuity half. A route that returned the Reddit outcome for every
    // feed would satisfy both assertions above.
    findByID.mockResolvedValue(BLOG_FEED)

    const res = await call('f-blog')
    const body = await res.json()

    expect(assertRefreshAllowance).toHaveBeenCalledTimes(1)
    expect(fetchAndPersistFeed).toHaveBeenCalledTimes(1)
    // THE SCOPE IS ASSERTED ON THE COLLABORATOR, DELIBERATELY. `'manual'` names
    // which host-group budget the fetch spends, and that choice is consumed
    // entirely inside `fetchAndPersistFeed`, which is stubbed here. It reaches
    // neither this response body nor any document the route writes, so there is
    // no output to read it off. Same class of rule as the budget in
    // `src/lib/extraction.test.ts`. `scripts/gate-refresh.mjs` is the end-to-end
    // proof that a real tap refreshes on the interactive allowance.
    expect(fetchAndPersistFeed.mock.calls[0][2]).toBe('manual')
    expect(body.ok).toBe(true)
    expect(body.outcome).toBe('ok')
    expect(body.newItems).toBe(3)
  })
})

// A light regression net around the paths this route already had, since this
// file is the first test to reach it at all. These are not AC 11; they are the
// access checks the Reddit branch now sits behind, and they must keep holding
// after it.
describe('POST /app-feeds/:id/refresh — access checks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    assertRefreshAllowance.mockResolvedValue(true)
    resolveFeedFavicon.mockResolvedValue(undefined)
  })

  it('rejects an unauthenticated caller with 401 and never loads the feed', async () => {
    auth.mockResolvedValue({ user: null })

    const res = await call('f-reddit')
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body).toEqual({ ok: false, error: 'unauthorized' })
    expect(findByID).not.toHaveBeenCalled()
    expect(fetchAndPersistFeed).not.toHaveBeenCalled()
  })

  it('rejects a caller with no subscription to the feed with 403', async () => {
    // Checked BEFORE the Reddit branch, so a stranger cannot use a Reddit feed
    // id to learn whether that feed exists.
    signedIn()
    find.mockResolvedValue({ docs: [] })

    const res = await call('f-reddit')
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body).toEqual({ ok: false, error: 'not subscribed' })
    expect(findByID).not.toHaveBeenCalled()
    expect(fetchAndPersistFeed).not.toHaveBeenCalled()
  })

  it('returns 429 when a non-Reddit feed is refreshed inside its allowance window', async () => {
    signedIn()
    subscribed()
    findByID.mockResolvedValue(BLOG_FEED)
    assertRefreshAllowance.mockResolvedValue(false)

    const res = await call('f-blog')
    const body = await res.json()

    expect(res.status).toBe(429)
    expect(body).toEqual({ ok: false, error: 'rate limited' })
    expect(fetchAndPersistFeed).not.toHaveBeenCalled()
  })

  it('reports a claim-denied non-Reddit fetch as all-throttled, not as a failure', async () => {
    signedIn()
    subscribed()
    findByID.mockResolvedValue(BLOG_FEED)
    fetchAndPersistFeed.mockResolvedValue({ status: 0, notModified: false, newItems: 0, throttled: true })

    const res = await call('f-blog')
    const body = await res.json()

    expect(body).toEqual({ ok: true, outcome: 'all-throttled', newItems: 0, notModified: false })
    expect(resolveFeedFavicon).not.toHaveBeenCalled()
  })
})
