import { extractFromHtml } from './extraction'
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
// promptly; the article is best-effort, and a later poll self-heals a miss.

type BoundedExtractResult =
  | { status: 'ok'; html: string }
  | { status: 'failed'; reason: string }

// 5s: long enough for a normal article on a normal connection, short enough
// that a save never feels hung. Cutting it costs nothing permanent, because a
// missed extraction is picked up on a later outbox read.
export const EXTRACTION_BUDGET_MS = 5_000

// The attempt itself. TOTAL by contract, like the converter: it resolves to a
// `failed` result for every input rather than throwing, because the caller is
// a save path that must not 500 on a hostile or malformed page.
//
// `extractArticle` is deliberately NOT wrapped. It takes no deps
// (extraction.ts:51-55), which is exactly what makes it untestable under a
// bound, so this composes the same two pieces it composes — `fetchPageHtml`
// (which does accept deps) and `extractFromHtml`. Leaving `extractArticle`
// untouched also keeps the open route on precisely the code it runs today, so
// this phase cannot regress it.
const attempt = async (url: string, deps: FetchDeps | undefined, signal: AbortSignal): Promise<BoundedExtractResult> => {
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
    const fetched = await fetchPageHtml(url, 'interactive', { ...base, signal: composed })
    if ('error' in fetched) return { status: 'failed', reason: fetched.error }

    // The one place the parse can be stopped. `extractFromHtml` is synchronous
    // JSDOM + Readability with no interruption point inside it, so once it has
    // started it runs to completion no matter what. Checking HERE is what makes
    // the abort worth having: on a large document the parse is the slower half,
    // and a race we lost during the fetch now never starts it at all.
    if (signal.aborted) return { status: 'failed', reason: 'extraction aborted' }

    const parsed = extractFromHtml(fetched.html, fetched.finalUrl)
    if (parsed.status !== 'ok') return { status: 'failed', reason: 'extraction produced no article' }
    return { status: 'ok', html: parsed.html }
  } catch (err) {
    return { status: 'failed', reason: err instanceof Error ? err.message : String(err) }
  }
}

export const extractArticleBounded = async (
  url: string,
  { budgetMs = EXTRACTION_BUDGET_MS, deps }: { budgetMs?: number; deps?: FetchDeps } = {},
): Promise<BoundedExtractResult> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expiry = new Promise<BoundedExtractResult>((resolve) => {
    timer = setTimeout(() => resolve({ status: 'failed', reason: 'extraction timed out' }), budgetMs)
  })
  const controller = new AbortController()

  try {
    // The race is the mechanism. Remove it and the save inherits the 42s-plus
    // worst case above.
    return await Promise.race([attempt(url, deps, controller.signal), expiry])
  } finally {
    clearTimeout(timer)
    // Cancels the ATTEMPT as well as the timer. Unconditional on purpose: if
    // the attempt won the race its fetch has already completed and aborting is
    // a no-op, so there is no branch here to get wrong.
    controller.abort()
  }
}

// THE LOSER OF THE RACE IS NOW CANCELLED — but be precise about how far that
// goes, because "aborting the fetch" alone was explicitly called out as the
// version not worth shipping.
//
// What losing the race stops:
//   - an in-flight fetch, at whatever hop it has reached (the signal is
//     composed with the per-hop timeout inside `guardedFetch`);
//   - a politeness sleep, which is re-checked on waking, so a cancelled
//     attempt sitting in `politeWait` no longer goes on to make its request;
//   - any FURTHER redirect hop, checked at the top of the loop;
//   - the JSDOM construction and the Readability parse, PROVIDED they have not
//     started yet — which is the common case, since the budget usually expires
//     while the fetch is still outstanding.
//
// What it does not stop: a parse ALREADY IN PROGRESS. `extractFromHtml` is
// synchronous JSDOM + Readability with no interruption point, so once it is
// running it occupies the thread until it finishes; there is nothing to signal.
// Interrupting that would mean moving the parse off-thread (a worker), which is
// a different change with its own cost, and is NOT done here.
//
// So the residual window is: budget expires strictly after the parse has begun.
// That window is bounded by the parse's own duration on a body already capped
// at 2MB, rather than by the 42s-plus fetch chain this module exists to hide.
