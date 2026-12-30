import { runArticleJob } from './articleWorker'
import type { FetchDeps } from './feedFetcher'
import { defaultFetchDeps, fetchPageHtml } from './feedFetcher'

// Extraction under a wall-clock bound on the WHOLE attempt.
//
// A fetch timeout is not sufficient, and that is the entire reason this module
// exists. `guardedFetch` applies `AbortSignal.timeout` PER HOP across up to 6
// hops (`MAX_REDIRECTS = 5`), each preceded by a `politeWait` sleep of
// `PER_HOST_SPACING_MS = 2_000` or more, since callers queued on one host wait
// for the first free gap. None of that covers JSDOM construction or the
// Readability parse. A 5s fetch timeout therefore permits 42 seconds and up,
// while a user sits waiting for their save to return.
//
// The save route calls this. Its guarantee is that a save always returns
// promptly. An article that got no fair try is extracted by a later outbox poll.

/**
 * `retryable` means what it means on `ArticleJobResult`: the article got no fair try.
 * `refused` says that the site itself asked us to come back later. Such a site can say so
 * for ever, so whoever tries again needs a limit. `refusedBy` is the address that said
 * it, which after a redirect is not the one that was asked for.
 */
export type ArticleExtraction =
  | { status: 'ok'; html: string }
  | { status: 'failed'; reason: string; retryable: boolean; refused?: true; refusedBy?: string; queued?: true }

export const pageFailure = (
  page: { error: string; status?: number; finalUrl?: string },
  retryable: boolean,
): ArticleExtraction =>
  page.status === 429 || page.status === 503
    ? { status: 'failed', reason: page.error, retryable: true, refused: true, refusedBy: page.finalUrl }
    : retryable && page.status === undefined
      ? { status: 'failed', reason: page.error, retryable: true, queued: true }
      : { status: 'failed', reason: page.error, retryable: false }

// 5s: long enough for a normal article on a normal connection, short enough
// that a save never feels hung.
export const EXTRACTION_BUDGET_MS = 5_000

// The attempt itself. TOTAL by contract, like the converter: it resolves to a
// `failed` result for every input rather than throwing, because the caller is
// a save path that must not 500 on a hostile or malformed page.
//
// `extractArticle` (the open route and the outbox poll) is deliberately NOT wrapped: it
// reads the same two pieces, `fetchPageHtml` and `runArticleJob`, with the same budget
// on the parse and no bound on the whole attempt.
const attempt = async (
  url: string,
  owner: string,
  deps: FetchDeps | undefined,
  signal: AbortSignal,
  onQueued: () => void,
  onFetched: () => void,
): Promise<ArticleExtraction> => {
  try {
    // The signal rides on the deps, so it reaches `guardedFetch` whether the
    // caller injected deps or not. Spreading the real defaults (rather than
    // branching on `deps`) keeps one code path and cannot drift from them.
    //
    // A caller-supplied `deps.signal` is COMPOSED, never overwritten. `signal`
    // is a public field of `FetchDeps` now, so a plain spread would silently
    // drop whatever a caller set — no cancellation, no error, no clue. That is
    // a trap for the next caller rather than a bug today, since none sets it.
    const base = deps ?? defaultFetchDeps
    const composed = base.signal ? AbortSignal.any([base.signal, signal]) : signal
    // `interactive`: this path is POST /app-save, Riverbed's core save action.
    const fetched = await fetchPageHtml(url, 'interactive', { ...base, signal: composed, onQueued })
    if ('error' in fetched) return pageFailure(fetched, false)
    onFetched()

    if (signal.aborted) return { status: 'failed', reason: 'extraction aborted', retryable: true }

    // The signal reaches the parse as well, so a race lost in the middle of it ends
    // the worker's thread.
    const parsed = await runArticleJob(
      { kind: 'extract', html: fetched.html, url: fetched.finalUrl },
      { owner, budgetMs: EXTRACTION_BUDGET_MS, signal },
    )
    if (parsed.status !== 'ok') return parsed
    return { status: 'ok', html: parsed.output }
  } catch (err) {
    return { status: 'failed', reason: err instanceof Error ? err.message : String(err), retryable: false }
  }
}

export const extractArticleBounded = async (
  url: string,
  owner: string,
  { budgetMs = EXTRACTION_BUDGET_MS, deps }: { budgetMs?: number; deps?: FetchDeps } = {},
): Promise<ArticleExtraction> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let notNow = false
  const expiry = new Promise<ArticleExtraction>((resolve) => {
    // A page that waited for its turn at the site, or a parse that began late, had less
    // than its full time.
    timer = setTimeout(() => resolve({ status: 'failed', reason: 'extraction timed out', retryable: notNow }), budgetMs)
  })
  const controller = new AbortController()

  try {
    // The race is the mechanism. Remove it and the save inherits the 42s-plus
    // worst case above.
    const markNotNow = () => {
      notNow = true
    }
    return await Promise.race([attempt(url, owner, deps, controller.signal, markNotNow, markNotNow), expiry])
  } finally {
    clearTimeout(timer)
    // Cancels the ATTEMPT as well as the timer. Unconditional on purpose: if
    // the attempt won the race its fetch has already completed and aborting is
    // a no-op, so there is no branch here to get wrong.
    controller.abort()
  }
}

// WHAT LOSING THE RACE STOPS:
//   - an in-flight fetch, at whatever hop it has reached (the signal is
//     composed with the per-hop timeout inside `guardedFetch`);
//   - a politeness sleep, which the abort ends, so a cancelled attempt sitting
//     in `politeWait` does not go on to make its request;
//   - any FURTHER redirect hop, checked at the top of the loop;
//   - the JSDOM construction and the Readability parse, before they start or
//     while they run. They are synchronous with no point at which they can be
//     asked to stop, so `articleWorker.ts` runs them on a thread it can end.
