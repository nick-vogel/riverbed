import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { REPO_ROOT } from './repo-root.mjs'

// riverbed#65. The real seed scripts, against a stand-in for Payload's REST API.
//
// WHAT THIS CANNOT OBSERVE. The stand-in finds a row by the slug in the query and
// accepts any body, so it does not show that Payload accepts the seeded copy, that a
// slug is unique, or that a write reaches Mongo. For the marketing pages the `request`
// job in CI shows that: it seeds a real database and runs `gate-features.mjs` on it.
// No gate runs the blog seed. Run it by hand on a lane and open /blog.

const BLOG_SLUGS = [
  'what-rss-still-solves',
  'choosing-a-feed-reader',
  'save-with-why',
  'markdown-vault-reading-workflows',
  'hidden-rss-feeds-reddit-github-youtube-and-more',
  'why-i-built-my-own-rss-reader',
  'rss-to-obsidian-reading-workflow',
]

let dir
let server
/** Slug to title, as the stand-in database holds it. */
let rows
/** Slugs whose write is refused with a 400. */
let refused

beforeEach(async () => {
  rows = new Map()
  refused = new Set()
  server = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    const body = text ? JSON.parse(text) : {}
    const url = new URL(req.url, 'http://stand-in')
    const answer = (status, json) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(json))

    if (url.pathname === '/api/users/login') return answer(200, { token: 'token' })
    if (req.method === 'GET') {
      const slug = url.searchParams.get('where[slug][equals]')
      return answer(200, { docs: rows.has(slug) ? [{ id: slug }] : [] })
    }
    const slug = req.method === 'PATCH' ? url.pathname.split('/').at(-1) : body.slug
    if (refused.has(slug)) return answer(400, { errors: [{ message: 'refused by the test' }] })
    rows.set(slug, body.title)
    answer(200, { doc: { _status: 'published' } })
  }).listen(0)
  await once(server, 'listening')

  // The lane check needs a real app server and Mongo, so the copy gets a plain address.
  dir = mkdtempSync(join(tmpdir(), 'seed-scripts-'))
  mkdirSync(join(dir, 'lib'))
  writeFileSync(
    join(dir, 'lib', 'lane.mjs'),
    `export const requireLane = async () => ({ base: 'http://localhost:${server.address().port}' })\n`,
  )
})

afterEach(() => {
  server.close()
  rmSync(dir, { recursive: true, force: true })
})

const run = async (script, ...args) => {
  cpSync(join(REPO_ROOT, 'scripts', script), join(dir, script))
  const child = spawn(process.execPath, [join(dir, script), ...args])
  let out = ''
  child.stdout.on('data', (chunk) => (out += chunk))
  child.stderr.on('data', (chunk) => (out += chunk))
  const [status] = await once(child, 'close')
  return { status, out }
}

describe.each([
  ['seed-blog-posts.mjs', 'save-with-why', BLOG_SLUGS.length],
  ['seed-marketing-copy.mjs', 'faq', 4],
])('%s', (script, slug, total) => {
  it('names a write that failed and exits 1, and exits 0 once a second run writes it', async () => {
    refused.add(slug)
    const failed = await run(script)
    expect(failed.out).toContain(`1 of ${total} writes failed: ${slug} (400)`)
    expect(failed.status).toBe(1)
    expect(rows.size).toBe(total - 1)

    refused.clear()
    expect((await run(script)).status).toBe(0)
    expect(rows.size).toBe(total)
  })
})

describe('seed-blog-posts.mjs, with a post that was edited in the admin', () => {
  beforeEach(() => rows.set('save-with-why', 'Edited in the admin'))

  it('leaves it alone, says so, and creates the others', async () => {
    const { status, out } = await run('seed-blog-posts.mjs')
    expect(status).toBe(0)
    expect(rows.get('save-with-why')).toBe('Edited in the admin')
    expect([...rows.keys()].sort()).toEqual([...BLOG_SLUGS].sort())
    expect(out).toMatch(/left alone\s+save-with-why/)
  })

  it('writes it, and only it, when its slug is named', async () => {
    const { status } = await run('seed-blog-posts.mjs', 'save-with-why')
    expect(status).toBe(0)
    expect([...rows.keys()]).toEqual(['save-with-why'])
    expect(rows.get('save-with-why')).not.toBe('Edited in the admin')
  })

  it('refuses a slug it does not know, and writes nothing', async () => {
    const { status, out } = await run('seed-blog-posts.mjs', 'save-with-why', 'save-with-wy')
    expect(status).toBe(1)
    expect(out).toContain('unknown post(s): save-with-wy. Known: ')
    expect([...rows]).toEqual([['save-with-why', 'Edited in the admin']])
  })
})
