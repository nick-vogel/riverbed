import { runArticleJob } from './articleWorker'
import type { ArticleExtraction } from './boundedExtraction'
import { EXTRACTION_BUDGET_MS, pageFailure } from './boundedExtraction'
import { defaultFetchDeps, fetchPageHtml } from './feedFetcher'

// Server-side extraction on first open, cached by the caller on the item.
// Honest anonymous fetch (no cookie pass-through, no archive-service
// laundering) via the SAME guarded fetch feeds use. A paywalled/hostile
// source simply fails to extract, which the caller falls back from; this
// never tries harder than a plain GET.
//
// `fetchSignal` ends the fetch only. The parse always gets its whole budget, so a page
// that needs more ends as not `retryable` and an outbox entry cannot wait for it for ever.
// A fetch that the signal ended is `retryable` only when it waited for its turn at the
// site, because then the page had less than its full time.
export const extractArticle = async (
  url: string,
  owner: string,
  fetchSignal?: AbortSignal,
): Promise<ArticleExtraction> => {
  let queued = false
  const onQueued = () => {
    queued = true
  }
  // `interactive`: this is reached from POST /app-items/:id/open, which carries
  // no bound of its own, so a background budget here would be the whole wait a
  // reader sees on opening a Reddit self-text post.
  const fetched = await fetchPageHtml(url, 'interactive', { ...defaultFetchDeps, signal: fetchSignal, onQueued })
  if ('error' in fetched) return pageFailure(fetched, queued && fetchSignal?.aborted === true)
  // The budget covers the parse, not the fetch above, which has its own timeouts.
  const parsed = await runArticleJob(
    { kind: 'extract', html: fetched.html, url: fetched.finalUrl },
    { owner, budgetMs: EXTRACTION_BUDGET_MS },
  )
  return parsed.status === 'ok' ? { status: 'ok', html: parsed.output } : parsed
}
