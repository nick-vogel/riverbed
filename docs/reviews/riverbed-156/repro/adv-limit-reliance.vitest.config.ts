import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import base from '../../../../vitest.config'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const FETCH = "const fetched = await fetchPageHtml(url, 'interactive', { ...base, signal: composed, onQueued })"

const MUTANTS: Record<string, { file: string; now: string; broken: string }> = {
  // A connection that failed is tried again until the save's time is up.
  retry: {
    file: '/src/lib/boundedExtraction.ts',
    now: FETCH,
    broken: `${FETCH.replace('const', 'let')}
    while ('error' in fetched && fetched.status === undefined && !/forbidden/.test(fetched.error) && !signal.aborted && !base.signal?.aborted) {
      await new Promise((again) => setTimeout(again, 250))
      fetched = await fetchPageHtml(url, 'interactive', { ...base, signal: composed, onQueued })
    }`,
  },
  // A parse that found no free worker waits for one until the save's time is up.
  busy: {
    file: '/src/lib/boundedExtraction.ts',
    now: "if (parsed.status !== 'ok') return parsed",
    broken: "if (parsed.status !== 'ok') return parsed.retryable && !signal.aborted ? new Promise(() => {}) : parsed",
  },
  // A page with no article never gets its answer.
  noArticle: {
    file: '/src/lib/boundedExtraction.ts',
    now: "if (parsed.status !== 'ok') return parsed",
    broken: "if (parsed.status !== 'ok') return new Promise(() => {})",
  },
  // A caller that gives up does not stop its job.
  abort: {
    file: '/src/lib/articleWorker.ts',
    now: "signal?.addEventListener('abort', abort, { once: true })",
    broken: '',
  },
}
const mutant = MUTANTS[process.env.MUTANT ?? '']
if (!mutant) throw new Error(`MUTANT must be one of ${Object.keys(MUTANTS).join(', ')}`)

// Runs the real tests against one broken version of a module.
export default defineConfig({
  ...base,
  root,
  plugins: [
    {
      name: 'broken-module',
      enforce: 'pre',
      transform(code, id) {
        if (!id.split('?')[0].endsWith(mutant.file)) return
        if (!code.includes(mutant.now)) throw new Error('the code has changed, so this repro changes nothing')
        return { code: code.replace(mutant.now, () => mutant.broken), map: null }
      },
    },
    ...(base.plugins ?? []),
  ],
})
