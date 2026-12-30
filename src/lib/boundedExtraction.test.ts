import { beforeEach, describe, expect, it, vi } from 'vitest'

import { runArticleJob } from './articleWorker'
import { EXTRACTION_BUDGET_MS, extractArticleBounded } from './boundedExtraction'
import { fetchPageHtml } from './feedFetcher'
import type { FetchDeps } from './feedFetcher'

// Spied, not stubbed: it delegates to the real implementation, so every test in
// this file exercises the same Readability path it always did. The spy exists
// only so the abort tests can ask whether the parse was ENTERED — the one
// question no observation of the return value can answer, since a lost race
// returns 'failed' either way.
vi.mock('./articleWorker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./articleWorker')>()
  return { ...actual, runArticleJob: vi.fn(actual.runArticleJob) }
})

// Spied the same way, and for the same reason: every test in this file keeps
// running the real fetch path, and the spy exists only so the scope test at the
// bottom can read the ARGUMENT the module passes. `defaultFetchDeps` and the
// rest of the module come through the spread untouched.
vi.mock('./feedFetcher', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./feedFetcher')>()
  return { ...actual, fetchPageHtml: vi.fn(actual.fetchPageHtml) }
})

const publicLookup = async () => ({ address: '93.184.216.34' })

// `sleep` is a no-op by default (matching feedFetcher.test.ts). politeWait's
// per-host map is module-level and shared across tests, so a real sleep makes
// every test after the first wait out PER_HOST_SPACING_MS on the same
// hostname — seconds of dead time that tell you nothing. The one test that is
// ABOUT the politeness sleep overrides it.
const mkDeps = (overrides: Partial<FetchDeps>): FetchDeps => ({
  fetchImpl: async () => new Response('', { status: 500 }),
  lookup: publicLookup,
  now: () => Date.now(),
  sleep: async () => {},
  ...overrides,
})

const ARTICLE = `<html><head><title>A real article</title></head><body><article>
<h1>A real article</h1>
${'<p>Readability needs a decent amount of prose before it will consider a page an article, so this paragraph exists to clear that bar.</p>'.repeat(6)}
</article></body></html>`

const never = new Promise<Response>(() => {})

describe('extractArticleBounded', () => {
  it('extracts a normal article within the budget', async () => {
    const result = await extractArticleBounded('https://example.com/a', 'u1', {
      deps: mkDeps({ fetchImpl: async () => new Response(ARTICLE, { status: 200 }) }),
    })
    expect(result.status).toBe('ok')
    if (result.status === 'ok') expect(result.html).toContain('Readability needs a decent amount')
  })

  it('resolves within the budget when the underlying fetch hangs far longer', async () => {
    // The property the whole module exists for. Without the race this awaits
    // the hung fetch forever and the test times out instead of failing fast.
    const started = Date.now()
    const result = await extractArticleBounded('https://example.com/hang', 'u1', {
      budgetMs: 120,
      deps: mkDeps({ fetchImpl: () => never }),
    })
    const elapsed = Date.now() - started

    expect(result.status).toBe('failed')
    expect(elapsed).toBeLessThan(2_000)
  })

  it('reports failure rather than throwing when the fetch rejects', async () => {
    const result = await extractArticleBounded('https://example.com/boom', 'u1', {
      deps: mkDeps({
        fetchImpl: async () => {
          throw new Error('socket hang up')
        },
      }),
    })
    expect(result.status).toBe('failed')
  })

  it('reports failure rather than throwing on an HTTP error', async () => {
    const result = await extractArticleBounded('https://example.com/404', 'u1', {
      deps: mkDeps({ fetchImpl: async () => new Response('nope', { status: 404 }) }),
    })
    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(result.reason).toContain('404')
  })

  it('reports failure rather than throwing when Readability finds no article', async () => {
    const result = await extractArticleBounded('https://example.com/empty', 'u1', {
      deps: mkDeps({ fetchImpl: async () => new Response('<html><body></body></html>', { status: 200 }) }),
    })
    expect(result.status).toBe('failed')
  })

  it('reports failure rather than throwing when the SSRF guard rejects the host', async () => {
    // The save route renders on the result of this call; a throw there is a
    // 500 on a save, which is the one outcome the design promises cannot
    // happen. The other three ways in (a good response, an HTTP error, a
    // rejected fetch) each have their own case above; the guard's rejection
    // arrives before any of them and had none.
    const result = await extractArticleBounded('https://internal.corp/x', 'u1', {
      budgetMs: 200,
      deps: mkDeps({ lookup: async () => ({ address: '10.1.2.3' }) }),
    })
    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(result.reason).toMatch(/forbidden target/)
  })

  it('bounds the WHOLE attempt, not just the fetch', async () => {
    // guardedFetch sleeps for per-host politeness BEFORE each hop and applies
    // its timeout per hop, so a naive per-fetch timeout permits many times the
    // budget. Here every hop resolves instantly but the politeness sleep is
    // long: a fetch-level timeout would never fire at all, and only a bound on
    // the whole attempt returns.
    const started = Date.now()
    const result = await extractArticleBounded('https://slow-sleep.example/a', 'u1', {
      budgetMs: 120,
      deps: mkDeps({
        fetchImpl: async () => new Response(ARTICLE, { status: 200 }),
        sleep: () => new Promise(() => {}),
        // Force politeWait to actually wait: a host nobody has fetched counts
        // as fetched at 0, so on this clock the spacing has not elapsed. The
        // host is this test's own, because the slots outlive a test.
        now: () => 0,
      }),
    })
    expect(result.status).toBe('failed')
    expect(Date.now() - started).toBeLessThan(2_000)
  })

  // `retryable` decides whether the outbox tries again or delivers without the article.
  describe('says whether another try could help', () => {
    const answerFor = async (fetchImpl: FetchDeps['fetchImpl'], url = 'https://example.com/a', deps: Partial<FetchDeps> = {}) =>
      extractArticleBounded(url, 'u1', { budgetMs: 120, deps: mkDeps({ fetchImpl, ...deps }) })
    // On this clock a host that nobody has fetched still owes its spacing, so the request is queued.
    const queued = { now: () => 0 }

    it('yes, when the budget ended during the parse, which then had less than its own', async () => {
      // The page arrives at once, so the budget ends during the parse.
      vi.mocked(runArticleJob).mockReturnValueOnce(new Promise(() => {}))
      expect(await answerFor(async () => new Response(ARTICLE))).toMatchObject({ status: 'failed', retryable: true })
    })

    it('yes, when no worker was free', async () => {
      vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'busy', retryable: true })
      expect(await answerFor(async () => new Response(ARTICLE))).toMatchObject({ status: 'failed', retryable: true })
    })

    it('no, when the page has no article', async () => {
      vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'no article', retryable: false })
      expect(await answerFor(async () => new Response(ARTICLE))).toMatchObject({ status: 'failed', retryable: false })
    })

    it('no, when the budget ended before the page arrived and nobody was queued for the site', async () => {
      expect(await answerFor(() => never, 'https://slow-site.example/a')).toMatchObject({ status: 'failed', retryable: false })
    })

    it('yes, when the budget ended while the request waited for its turn at the site', async () => {
      const sleep = () => new Promise<void>(() => {})
      expect(await answerFor(() => never, 'https://queued.example/a', { ...queued, sleep })).toMatchObject({
        status: 'failed',
        retryable: true,
      })
    })

    it('yes, when the request got its turn and had too little of the budget left', async () => {
      expect(await answerFor(() => never, 'https://queued-late.example/a', queued)).toMatchObject({ status: 'failed', retryable: true })
    })

    it('no, when the address answers with an error after the wait', async () => {
      const refuse = async () => new Response('', { status: 404 })
      expect(await answerFor(refuse, 'https://queued-404.example/a', queued)).toMatchObject({ status: 'failed', retryable: false })
    })

    it.each([429, 503])('yes, when the site answers %s, and it says that the site refused', async (status) => {
      expect(await answerFor(async () => new Response('', { status }))).toEqual({
        status: 'failed',
        reason: `HTTP ${status}`,
        retryable: true,
        refused: true,
        refusedBy: 'https://example.com/a',
      })
    })

    it('names the address that refused, and not the one that redirected to it', async () => {
      const redirect = async (url: unknown) =>
        String(url).startsWith('https://links.example/')
          ? new Response('', { status: 302, headers: { location: 'https://down.example/a' } })
          : new Response('', { status: 429 })
      expect(await answerFor(redirect, 'https://links.example/a')).toMatchObject({ refused: true, refusedBy: 'https://down.example/a' })
    })

    it('no, when the address answers with an error', async () => {
      expect(await answerFor(async () => new Response('', { status: 404 }))).toMatchObject({ status: 'failed', retryable: false })
    })
  })

  it('ships a 5s default budget', () => {
    expect(EXTRACTION_BUDGET_MS).toBe(5_000)
  })

  describe('cancelling the loser of the race', () => {
    // The parse spy is shared module state, and a losing attempt from an
    // EARLIER test can still be in flight when the next one starts. Clearing
    // per test keeps "was the parse entered" a question about this test only.
    beforeEach(() => {
      vi.mocked(runArticleJob).mockClear()
    })

    it('aborts an in-flight fetch when the budget expires', async () => {
      // The assertion that matters is on the SIGNAL, not on the timing. Timing
      // alone passes against the unfixed code — the race already returned on
      // time there, it just left the fetch running — so a test that only
      // checked elapsed time would prove nothing about the fix.
      let observed: AbortSignal | undefined
      let abortedDuringCall = false

      const result = await extractArticleBounded('https://example.com/hang', 'u1', {
        budgetMs: 120,
        deps: mkDeps({
          fetchImpl: (_url, init) => {
            observed = init?.signal ?? undefined
            return new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                abortedDuringCall = true
                reject(new Error('aborted'))
              })
            })
          },
        }),
      })

      expect(result.status).toBe('failed')
      expect(observed).toBeDefined()
      expect(observed?.aborted).toBe(true)
      // Not redundant with the line above: this pins that the abort was
      // delivered to the fetch WHILE it was in flight, rather than the signal
      // merely being found in an aborted state after the fact.
      expect(abortedDuringCall).toBe(true)
    })

    it('does not start the parse when the budget expired during the fetch', async () => {
      // The half the deferral notes said was the point: on a large document
      // JSDOM + Readability is the slower side, so aborting the fetch while
      // still going on to parse would have bought almost nothing.
      //
      // This is deliberately asserted on the SPY and not on the returned
      // result. The lost race resolves to 'failed' whether or not the parse
      // then runs on in the background, and `result` is an already-resolved
      // value that cannot change afterwards — so any re-check of it is vacuous
      // by construction. Only the call count distinguishes the two behaviours.
      let fetchReturned = false
      const started = Date.now()

      const result = await extractArticleBounded('https://example.com/late', 'u1', {
        budgetMs: 60,
        deps: mkDeps({
          // Resolves AFTER the budget has already expired, so the attempt
          // reaches the parse step having already lost the race.
          fetchImpl: async () => {
            await new Promise((r) => setTimeout(r, 200))
            fetchReturned = true
            return new Response(ARTICLE, { status: 200 })
          },
        }),
      })

      expect(result.status).toBe('failed')
      expect(Date.now() - started).toBeLessThan(2_000)

      // Give the losing attempt room to reach the parse it must not perform.
      await new Promise((r) => setTimeout(r, 400))

      // Anti-vacuity: the fixture really did get as far as returning a body, so
      // the attempt was alive at the point the abort had to be noticed. Without
      // this the call-count assertion below would also pass if the fetch had
      // simply failed and the parse were never reached for an unrelated reason.
      expect(fetchReturned).toBe(true)
      expect(vi.mocked(runArticleJob)).not.toHaveBeenCalled()
    })

    it('tells a parse that is running to stop when the budget expires', async () => {
      let stopped = false
      vi.mocked(runArticleJob).mockImplementationOnce(
        (_job, { signal }) =>
          new Promise((resolve) => {
            signal?.addEventListener('abort', () => {
              stopped = true
              resolve({ status: 'failed', reason: 'aborted', retryable: true })
            })
          }),
      )

      const result = await extractArticleBounded('https://example.com/parsing', 'u1', {
        budgetMs: 120,
        deps: mkDeps({ fetchImpl: async () => new Response(ARTICLE, { status: 200 }) }),
      })

      expect(result.status).toBe('failed')
      expect(stopped).toBe(true)
    })

    it('composes a caller-supplied signal rather than dropping it', async () => {
      // `signal` is a public field of FetchDeps, so a plain spread of the deps
      // would silently discard a caller's own signal. Both must reach the fetch.
      const caller = new AbortController()
      const started = Date.now()

      const result = await extractArticleBounded('https://example.com/both', 'u1', {
        // 1s, NOT the 5s default: the budget must be comfortably under vitest's
        // 5s test timeout, or a dropped signal hangs the call until the harness
        // kills the test and the assertion below never executes at all.
        budgetMs: 1_000,
        deps: mkDeps({
          signal: caller.signal,
          fetchImpl: (_url, init) => {
            return new Promise<Response>((_resolve, reject) => {
              // Listener FIRST: an abort fired before it is attached does not
              // replay, so aborting above would hang until the budget expired.
              init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
              caller.abort() // the CALLER cancels, not the budget
            })
          },
        }),
      })

      expect(result.status).toBe('failed')
      // TIMING is the assertion, and it has to be. Checking the observed
      // signal's `aborted` flag proves nothing: the signal handed to the fetch
      // is the COMPOSITE, which always carries the race controller, and
      // extractArticleBounded's `finally` aborts that controller before this
      // line runs — so it reads `true` whether or not the caller's signal was
      // composed in. Likewise `caller.signal.aborted` is true because the test
      // itself aborted it.
      //
      // Elapsed time is the only thing that separates the two behaviours. With
      // the caller's signal composed, its abort rejects the fetch immediately;
      // dropped, the injected fetch hangs and only the budget ends the call.
      //
      // The threshold must sit BELOW the budget, and the budget below vitest's
      // timeout, or the mutant is caught by the harness rather than by this
      // line. An earlier version used the 5s default budget and "failed" its
      // mutant with `Test timed out in 5000ms` — never reaching this assertion,
      // and one `testTimeout` entry in vitest.config.ts away from going green
      // on a real regression.
      expect(Date.now() - started).toBeLessThan(300)
    })

    it('still cancels on budget expiry when a caller signal is also present', async () => {
      // The OTHER half of composition, and the half nothing else covers. Every
      // race-loss case above runs with `deps.signal` undefined, so a mutation
      // keeping the caller's signal and DROPPING the race controller
      // (`base.signal ?? signal`) passes all of them — silently reverting the
      // whole race-cancellation fix for any caller that sets `deps.signal`.
      //
      // Here the caller supplies a signal and never aborts it; only the budget
      // fires. The abort must still reach the fetch.
      const caller = new AbortController() // deliberately never aborted
      let abortedDuringCall = false

      const result = await extractArticleBounded('https://example.com/budget-wins', 'u1', {
        budgetMs: 120,
        deps: mkDeps({
          signal: caller.signal,
          fetchImpl: (_url, init) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                abortedDuringCall = true
                reject(new Error('aborted'))
              })
            }),
        }),
      })

      expect(result.status).toBe('failed')
      expect(caller.signal.aborted).toBe(false) // the caller never cancelled
      expect(abortedDuringCall, 'budget expiry must still abort the fetch').toBe(true)
    })

    it('stops a cancelled attempt before it resolves the next redirect hop', async () => {
      // Guards the abort check at the TOP of guardedFetch's redirect loop,
      // which both this module and feedFetcher advertise in prose ("any FURTHER
      // redirect hop, checked at the top of the loop").
      //
      // It has to be observed through `lookup`, not through `fetchImpl`. The
      // post-politeWait check would catch an aborted attempt one line later and
      // stop the FETCH either way, so a fetch-call count cannot tell the two
      // apart. What the top check uniquely prevents is `assertSafeUrl` running
      // a DNS resolve for a hop nobody is waiting for — against a real resolver
      // that call has no timeout at all.
      let lookups = 0
      let fetchCalls = 0

      const result = await extractArticleBounded('https://redirect-a.example/start', 'u1', {
        budgetMs: 80,
        deps: mkDeps({
          lookup: async () => {
            lookups += 1
            return { address: '93.184.216.34' }
          },
          fetchImpl: async () => {
            fetchCalls += 1
            // Resolves AFTER the budget, so the attempt is already a race loser
            // by the time it comes back holding a redirect to follow.
            await new Promise((r) => setTimeout(r, 200))
            return new Response('', {
              status: 302,
              headers: { location: 'https://redirect-b.example/next' },
            })
          },
        }),
      })

      expect(result.status).toBe('failed')

      // Let the losing attempt run on to the hop it must not take.
      await new Promise((r) => setTimeout(r, 300))

      // Anti-vacuity: hop 0 really did happen, so the loop genuinely came round
      // to a second iteration holding a redirect. Without this, the assertion
      // below would also hold for an attempt that never started.
      expect(fetchCalls).toBe(1)
      expect(lookups, 'an aborted attempt must not resolve DNS for a further hop').toBe(1)
    })

    it('leaves a winning attempt untouched', async () => {
      // The abort in `finally` is unconditional, so this pins that firing it
      // after a successful attempt cannot damage the result.
      const result = await extractArticleBounded('https://example.com/fast', 'u1', {
        budgetMs: 5_000,
        deps: mkDeps({ fetchImpl: async () => new Response(ARTICLE, { status: 200 }) }),
      })
      expect(result.status).toBe('ok')
      if (result.status === 'ok') expect(result.html).toContain('Readability needs a decent amount')
      // Positive control for the spy the test above depends on. A spy that is
      // never called under ANY condition would make that assertion pass for
      // free; this proves it does register a parse when one happens.
      expect(vi.mocked(runArticleJob)).toHaveBeenCalledTimes(1)
    })

    it('stops a cancelled attempt from fetching after the politeness sleep', async () => {
      // politeWait can hold an attempt for up to PER_HOST_SPACING_MS. Without
      // the post-sleep check the attempt wakes into a request the caller
      // stopped waiting for two seconds ago.
      let fetchCalls = 0
      let releaseSleep: (() => void) | undefined

      const result = await extractArticleBounded('https://polite.example/a', 'u1', {
        budgetMs: 80,
        deps: mkDeps({
          now: () => 0,
          sleep: () =>
            new Promise<void>((resolve) => {
              releaseSleep = resolve
            }),
          fetchImpl: async () => {
            fetchCalls += 1
            return new Response(ARTICLE, { status: 200 })
          },
        }),
      })

      expect(result.status).toBe('failed')
      expect(fetchCalls).toBe(0)

      // Release the sleep the attempt is parked in, then give it room to run.
      releaseSleep?.()
      await new Promise((r) => setTimeout(r, 100))
      expect(fetchCalls).toBe(0)
    })
  })
})

// AC 10. The scope is a VALUE, and `tsc` proves only that the parameter is
// there. Flip the literal in `attempt` from 'interactive' to
// 'background' and the type checker stays silent while every save of a Reddit
// self-text post loses its article body: the background scope puts the fetch
// behind Reddit's 60-second spacing budget, and this module's own 5s race then
// returns 'extraction timed out' every single time. Deterministic, not flaky.
//
// The URL is a reddit.com one so the stake is visible in the test itself. It is
// also the reason the assertion is on the argument rather than on the call
// count: 'background' still calls the function.
describe('extractArticleBounded — fetch scope (AC 10)', () => {
  const REDDIT_POST = 'https://www.reddit.com/r/selfhosted/comments/abc123/a_self_text_post/'

  beforeEach(() => {
    vi.mocked(fetchPageHtml).mockClear()
  })

  it("asks fetchPageHtml for the 'interactive' budget, never the background one", async () => {
    const result = await extractArticleBounded(REDDIT_POST, 'u1', {
      deps: mkDeps({ fetchImpl: async () => new Response(ARTICLE, { status: 200 }) }),
    })
    expect(result.status).toBe('ok')

    expect(fetchPageHtml).toHaveBeenCalledTimes(1)
    const [url, scope] = vi.mocked(fetchPageHtml).mock.calls[0]
    expect(url).toBe(REDDIT_POST)
    expect(scope).toBe('interactive')
  })
})
