import { parentPort } from 'node:worker_threads'

import { convertArticleHtml, convertArticleToWords } from './articleToMarkdown'
import type { ArticleJob, ArticleJobAnswer, ArticleWorkerMessage } from './articleWorker'
import { extractFromHtml, loadJsdom } from './extractFromHtml'
import { liveSpotsOf } from './noteCheck'

// The worker thread's whole script. `articleWorker.ts` starts it and sends one job
// at a time. It is bundled on its own, so an import here never reaches the server's
// main thread, and a type-only import keeps the host out of this bundle.

// Four times what either stored field holds (`captureLimits.ts`), so only a page built
// to grow reaches it. Such a result is refused and not cut: where to cut is a per-user
// decision the caller makes (`conversionCache.ts`).
const MAX_OUTPUT = 4_000_000

const work = (job: ArticleJob): ArticleJobAnswer => {
  if (job.kind === 'convert') return { status: 'ok', output: convertArticleHtml(job.html) }
  if (job.kind === 'words') return { status: 'ok', output: convertArticleToWords(job.html) }
  if (job.kind === 'check') return { status: 'ok', output: JSON.stringify(liveSpotsOf(job.note)) }
  const parsed = extractFromHtml(job.html, job.url)
  return parsed.status === 'ok'
    ? { status: 'ok', output: parsed.html }
    : { status: 'failed', reason: 'extraction produced no article' }
}

const run = (job: ArticleJob): ArticleJobAnswer => {
  const answer = work(job)
  return answer.status === 'ok' && answer.output.length > MAX_OUTPUT
    ? { status: 'failed', reason: 'the result is too long' }
    : answer
}

const warm = (): void => {
  try {
    loadJsdom()
  } catch {
    // The page that follows meets the same error, and gets its answer from there.
  }
}

parentPort?.on('message', (message: ArticleWorkerMessage) => {
  if (message.kind === 'warm') warm()
  else parentPort?.postMessage(run(message))
})
