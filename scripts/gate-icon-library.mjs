// riverbed#100: the browser gets the icons the source names, and not the whole icon library.
//
// An editor can pick any of over 1,600 icons by name. The server looks the name up and sends
// the shapes (`src/lib/lucideIcon.ts`). One `import * as` of `lucide-react` in a component, or
// that lookup called from one, puts every icon in the page's JavaScript, about 600 KB. The page
// looks the same, so nothing else says so.
//
// This reads the production build. Each shape of a Lucide icon carries a short key that the
// bundler keeps, so the keys in the browser's files say which icons are there. Icons share some
// shapes, so it asks for keys that belong to no icon named in an import under `src/`.
//
// IT DOES NOT BUILD. Run `pnpm build` first, or it judges the build before your change. CI
// runs it straight after its own build. It needs no server, no database and no browser.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import * as library from 'lucide-react'
import dynamicIconImports from 'lucide-react/dynamicIconImports.mjs'

import { assert, failures } from './lib/gate-setup.mjs'
import { precondition } from './lib/precondition.mjs'
import { REPO_ROOT } from './lib/repo-root.mjs'

const PUBLIC_DIR = join(REPO_ROOT, '.output/public')
precondition(existsSync(PUBLIC_DIR), `the browser's build output is at ${PUBLIC_DIR} (run pnpm build first)`)

/** Every file under `dir` whose name matches, as text. */
const read = (dir, name) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && name.test(entry.name))
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8'))

// The keys of each icon's shapes, by the name its component carries.
const keysOf = new Map()
for (const load of Object.values(dynamicIconImports)) {
  const { default: icon, __iconNode } = await load()
  keysOf.set(icon.displayName, __iconNode.map(([, attributes]) => attributes.key))
}

const named = new Set(
  read(join(REPO_ROOT, 'src'), /(?<!\.test)\.tsx?$/)
    .flatMap((source) => [...source.matchAll(/import \{([^}]*)\} from ['"]lucide-react['"]/g)])
    .flatMap(([, names]) => names.split(','))
    .map((name) => library[name.trim().split(' as ')[0]]?.displayName)
    .filter((name) => keysOf.has(name)),
)
const expected = new Set([...named].flatMap((name) => keysOf.get(name)))

const scripts = read(PUBLIC_DIR, /\.m?js$/)
const shipped = new Set(scripts.flatMap((source) => [...source.matchAll(/\bkey:\s*["'`]([a-z0-9]+)["'`]/g)].map(([, key]) => key)))

// Without these two, a search that finds nothing would pass.
assert(named.size > 0, 'the source names icons', `${named.size} of the library's ${keysOf.size}`)
const missing = [...named].filter((name) => !keysOf.get(name).every((key) => shipped.has(key)))
assert(missing.length === 0, 'the search finds each of them in the browser files', missing.join(', ') || `${scripts.length} files`)

const extra = [...keysOf]
  .filter(([, keys]) => keys.every((key) => shipped.has(key)) && !keys.every((key) => expected.has(key)))
  .map(([name]) => name)
assert(
  extra.length === 0,
  'no other icon is in the browser files',
  extra.length ? `${extra.length} are, such as ${extra.slice(0, 5).join(', ')}` : '',
)

console.log(failures === 0 ? '\ngate-icon-library: PASS' : `\ngate-icon-library: ${failures} FAILURE(S)`)
