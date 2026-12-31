import { Readability } from '@mozilla/readability'
import { createRequire } from 'node:module'

// ⚠ FOR THE WORKER ONLY (`articleWorker.entry.ts`), and tests. This is synchronous
// and has no point at which it can be stopped, so on the main thread one page holds
// up every request until it ends. Server code calls `runArticleJob`.
//
// jsdom is CJS and pulls in whatwg-url, which breaks the Vite server-route
// module runner's CJS interop (__cjs_module_runner_transform TypeError),
// the same class of problem rss-parser hit in feedFetcher.ts. Loaded
// natively via createRequire so jsdom's own internal requires go through
// Node's real module resolution, not Vite's dev-time transform. Loaded on the
// first call, because the same worker also converts to markdown and jsdom is most
// of its start time.
const nativeRequire = createRequire(import.meta.url)
export const loadJsdom = () => nativeRequire('jsdom') as typeof import('jsdom')

export type ExtractResult = { status: 'ok'; html: string } | { status: 'failed' }

// Parse already-fetched HTML into clean article HTML.
export const extractFromHtml = (html: string, url: string): ExtractResult => {
  try {
    const { JSDOM } = loadJsdom()
    // jsdom disables script execution and remote resource fetching by
    // default (Readability's own docs: keep it that way). We already have
    // the HTML in hand, this is pure parsing, no second network surface.
    const dom = new JSDOM(html, { url })

    // Neutralize heading CLASS before Readability scores the DOM. Some sites
    // carry classes on their section headings (e.g. a blog whose <h2>s
    // have class="scroll-mt-40") that Readability's class-weight heuristic
    // penalizes. It then drops the section headings from the extracted article
    // while keeping every paragraph, so the reader loses the article's structure
    // (AC 9). We render headings with our own CSS, so the source class is pure
    // noise here; stripping it makes Readability keep the headings without
    // changing any prose. The `id` is deliberately KEPT so in-article anchor
    // links / tables of contents (href="#section") still resolve.
    dom.window.document.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => {
      h.removeAttribute('class')
    })

    const article = new Readability(dom.window.document).parse()
    if (!article?.content || article.content.trim().length === 0) return { status: 'failed' }
    return { status: 'ok', html: article.content }
  } catch {
    return { status: 'failed' }
  }
}
