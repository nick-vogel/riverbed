// riverbed#99: a page with no reader on it does not load the reader's code.
//
// The build decides which files a page loads, and nothing a visitor sees says when it
// decides badly. `/demo` once kept its whole page in its route file, which exported more
// than `Route`. The router then left that file in the entry bundle, the entry imported the
// reader, and `/`, `/blog` and `/login` all downloaded a reader they never rendered.
//
// This reads the production build: the router's own manifest for the files each page
// loads, and `reader-modules.json` for the testid that marks each reader module inside
// those files. A chunk's NAME proves nothing, because the bundler picks it.
//
// IT DOES NOT BUILD. Run `pnpm build` first, or it judges the build before your change. CI
// runs it straight after its own build. It needs no server, no database and no browser.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { assert, failures } from './lib/gate-setup.mjs'
import { precondition } from './lib/precondition.mjs'
import { REPO_ROOT } from './lib/repo-root.mjs'

const SERVER_DIR = join(REPO_ROOT, '.output/server')
const PUBLIC_DIR = join(REPO_ROOT, '.output/public')

/** The two pages that render the reader. They are also the proof that the search finds it. */
const READER_PAGES = ['/_frontend/reader', '/_frontend/demo']

/** The reader modules another page renders for itself. `/feeds` lists feeds with the reader's icon and empty state. */
const ALSO_USED_BY = { '/_frontend/feeds': ['EmptyState.tsx', 'FeedIcon.tsx'] }

const manifests = existsSync(SERVER_DIR)
  ? readdirSync(SERVER_DIR).filter((f) => f.startsWith('_tanstack-start-manifest'))
  : []
precondition(manifests.length === 1, `one router manifest in ${SERVER_DIR} (found ${manifests.length}; run pnpm build first)`)
const { routes } = (await import(pathToFileURL(join(SERVER_DIR, manifests[0])).href)).tsrStartManifest()

const { modules } = JSON.parse(readFileSync(join(REPO_ROOT, 'src/app/_frontend/reader-modules.json'), 'utf8'))
const marked = modules.filter((m) => m.testid)

/** The JavaScript a page loads: the root's, the public layout's and its own. */
const filesOf = (page) => [...new Set(['__root__', '/_frontend', page].flatMap((id) => routes[id]?.preloads ?? []))]

/** Each reader module whose testid is a whole string in one of the page's files. */
const readerModulesOn = (page) => {
  const sources = filesOf(page).map((file) => readFileSync(join(PUBLIC_DIR, file), 'utf8'))
  return marked
    .filter(({ testid }) => sources.some((s) => ['"', "'", '`'].some((q) => s.includes(q + testid + q))))
    .map(({ path }) => path.split('/').pop())
}

for (const page of READER_PAGES) {
  const found = readerModulesOn(page)
  assert(found.length === marked.length, `${page} loads every marked reader module`, `${found.length} of ${marked.length}`)
}

const otherPages = Object.keys(routes).filter((id) => id.startsWith('/_frontend/') && !READER_PAGES.includes(id))
for (const page of ['/_frontend/', '/_frontend/blog/', '/_frontend/login']) {
  assert(otherPages.includes(page), `${page} is one of the ${otherPages.length} pages checked`)
}
for (const page of otherPages) {
  const allowed = ALSO_USED_BY[page] ?? []
  const found = readerModulesOn(page).filter((name) => !allowed.includes(name))
  assert(found.length === 0, `${page} loads no reader module${allowed.length ? ` but ${allowed.join(' and ')}` : ''}`, found.join(', '))
}

console.log(failures === 0 ? '\ngate-reader-chunk: PASS' : `\ngate-reader-chunk: ${failures} FAILURE(S)`)
