import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { gateSetup } from './gate-setup.mjs'
import { gateFiles } from './gate-suites.mjs'
import { REPO_ROOT } from './repo-root.mjs'
import { codeOf } from './source-scan.mjs'

// WHAT THIS CANNOT OBSERVE. The server below stands in for the app and for Mailpit, and the
// page for a browser. That the real routes, the real mail subject and the real login form
// match them is proved by `gate-poll.mjs` (no browser) and `gate-demo-shell.mjs` (a browser).
// `clearLoginLimits` needs a real Mongo, so only the gates that call it cover it.

const EMAIL = 'gate-setup@riverbed.test'
const MAIL_WAIT_MS = 400

let server
let base
/** Every request the stand-in got, and the mail it holds. */
let seen
let mail

beforeEach(async () => {
  seen = []
  mail = []
  server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    seen.push({ method: req.method, path: req.url, auth: req.headers.authorization, body: body && JSON.parse(body) })
    if (req.url.startsWith('/mailbox/api/v1/search')) {
      const query = new URL(req.url, base).searchParams.get('query')
      return res.end(JSON.stringify({ messages: query === `to:${EMAIL}` ? mail : [] }))
    }
    if (req.url === '/auth/sign-in/email-otp') {
      res.setHeader('Set-Cookie', ['session=abc; Path=/; HttpOnly', 'cache=xyz; Path=/'])
      return res.end('{}')
    }
    if (req.url === '/api/users/login') {
      const right = JSON.parse(body).password === 'right'
      res.statusCode = right ? 200 : 401
      return res.end(JSON.stringify(right ? { token: 'jwt-1' } : { errors: [] }))
    }
    if (req.url === '/api/html') return res.end('<html>')
    res.end('{"ok":true}')
  })
  await new Promise((resolve) => server.listen(0, 'localhost', resolve))
  base = `http://localhost:${server.address().port}`
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await new Promise((resolve) => server.close(resolve))
})

const setup = () => gateSetup({ base, mailpit: `${base}/mailbox` })

/**
 * Make each wait for the mail instant, and return the list of them. Every other timer keeps
 * its own time, because `fetch` sets some.
 */
const instantWaits = () => {
  const real = setTimeout
  const waits = []
  vi.stubGlobal('setTimeout', (fn, ms, ...args) => {
    if (ms !== MAIL_WAIT_MS) return real(fn, ms, ...args)
    waits.push(ms)
    return real(fn, 0)
  })
  return waits
}

/** A page that records what was typed where, and which address it waited for. */
const fakePage = () => {
  const page = { typed: {}, waitedFor: null }
  page.goto = page.click = page.waitForSelector = async () => {}
  page.fill = async (selector, value) => void (page.typed[selector] = value)
  page.waitForURL = async (url) => void (page.waitedFor = url)
  return page
}
const CODE_FIELD = 'input[inputmode="numeric"]'

describe('api and adminLogin', () => {
  it('sends the token, and answers null for a body that is not JSON', async () => {
    const { api } = setup()
    expect(await api('GET', '/feeds', { token: 'jwt-1' })).toEqual({ status: 200, json: { ok: true } })
    expect(seen[0]).toMatchObject({ path: '/api/feeds', auth: 'JWT jwt-1' })
    expect(await api('GET', '/html')).toEqual({ status: 200, json: null })
    expect(seen[1].auth).toBeUndefined()
    await api('PATCH', '/feeds/1', { body: { title: 'x' } })
    expect(seen[2]).toMatchObject({ method: 'PATCH', path: '/api/feeds/1', body: { title: 'x' } })
  })

  it('returns the token of a password sign-in, and null when it is refused', async () => {
    const { adminLogin } = setup()
    expect(await adminLogin({ email: EMAIL, password: 'right' })).toBe('jwt-1')
    expect(await adminLogin({ email: EMAIL, password: 'wrong' })).toBeNull()
  })
})

describe('a sign-in with a mailed code', () => {
  beforeEach(() => {
    mail = [{ Subject: 'Welcome, code: 111111' }, { Subject: 'Your Riverbed sign-in code: 482913' }]
  })

  it('sends the code from the sign-in mail, and returns the session as one Cookie header', async () => {
    expect(await setup().cookieLogin(EMAIL)).toBe('session=abc; cache=xyz')
    expect(seen.at(-1)).toMatchObject({ path: '/auth/sign-in/email-otp', body: { email: EMAIL, otp: '482913' } })
  })

  it('types the code into the login page, and waits for the reader', async () => {
    const page = fakePage()
    await setup().signInToReader(page, EMAIL)
    expect(page.typed).toEqual({ 'input[type="email"]': EMAIL, [CODE_FIELD]: '482913' })
    expect(page.waitedFor).toBe(`${base}/reader`)
  })

  it('keeps looking until the mail arrives', async () => {
    const late = mail
    mail = []
    const waits = instantWaits()
    server.on('request', () => waits.length >= 3 && (mail = late))
    await setup().cookieLogin(EMAIL)
    expect(waits.length).toBeGreaterThanOrEqual(3)
    expect(seen.at(-1).body.otp).toBe('482913')
  })
})

describe('a sign-in whose mail never arrives', () => {
  it('gives up after ten seconds with an error that names the address', async () => {
    const waits = instantWaits()
    await expect(setup().cookieLogin(EMAIL)).rejects.toThrow(`no sign-in code for ${EMAIL}`)
    expect(waits.reduce((a, b) => a + b, 0)).toBe(10_000)
    expect(seen.map((r) => r.path)).not.toContain('/auth/sign-in/email-otp')
  })

  it('types nothing into the code field', async () => {
    instantWaits()
    const page = fakePage()
    await expect(setup().signInToReader(page, EMAIL)).rejects.toThrow(EMAIL)
    expect(page.typed).not.toHaveProperty([CODE_FIELD])
  })
})

describe('how a gate ends', () => {
  // A gate ends its process, so each one is run as a process.
  const run = (body) => {
    const code = `import { assert, countFailure, failures, gateSetup } from './scripts/lib/gate-setup.mjs'\n${body}`
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
    return { status, stdout, stderr }
  }
  const SUMMARY = "\nconsole.log(failures === 0 ? 'PASS' : `FAIL (${failures})`); process.exit(failures === 0 ? 0 : 1)"

  it('exits 0 when every check holds', () => {
    expect(run(`assert(true, 'one'); assert(true, 'two', 'why')${SUMMARY}`)).toEqual({
      status: 0,
      stdout: 'ok: one\nok: two (why)\nPASS\n',
      stderr: '',
    })
  })

  it('exits 1 on a failed check, and the gate reads the count for its own summary', () => {
    expect(run(`assert(false, 'one', 'why'); countFailure(); assert(true, 'two')${SUMMARY}`)).toEqual({
      status: 1,
      stdout: 'ok: two\nFAIL (2)\n',
      stderr: 'FAIL: one (why)\n',
    })
  })

  it('exits 1 on a failed check in a gate with no summary', () => {
    expect(run(`assert(false, 'one'); console.log('gate-x: done')`).status).toBe(1)
  })

  it('exits 1 on a throw after checks that held', () => {
    const { status, stdout, stderr } = run(`assert(true, 'one'); throw new Error('the page went away')${SUMMARY}`)
    expect({ status, stdout }).toEqual({ status: 1, stdout: 'ok: one\n' })
    expect(stderr).toContain('the page went away')
  })

  it('exits 1 when the setup stops early because no sign-in code arrives', () => {
    // The mailbox stays open and empty, as a real one does.
    const { status, stdout, stderr } = run(`
      import { createServer } from 'node:http'
      const real = setTimeout
      globalThis.setTimeout = (fn, ms, ...args) => real(fn, ms === ${MAIL_WAIT_MS} ? 0 : ms, ...args)
      const empty = createServer((_req, res) => res.end('{"messages":[]}'))
      await new Promise((resolve) => empty.listen(0, 'localhost', resolve))
      const at = 'http://localhost:' + empty.address().port
      await gateSetup({ base: at, mailpit: at }).cookieLogin('${EMAIL}')
      assert(true, 'one')${SUMMARY}`)
    expect({ status, stdout }).toEqual({ status: 1, stdout: '' })
    expect(stderr).toContain(`no sign-in code for ${EMAIL}`)
  })
})

describe('the shared count', () => {
  it('is never written by a gate that imports it, because that throws in the one run that fails', () => {
    const importers = gateFiles()
      .map((file) => ({ file, code: codeOf(readFileSync(join(REPO_ROOT, 'scripts', file), 'utf8')) }))
      .filter(({ code }) => code.includes("from './lib/gate-setup.mjs'"))
    expect(importers.length).toBeGreaterThan(0)
    const writes = /(\+\+|--)\s*failures\b|\bfailures\s*(\+\+|--|[-+*/]=|=[^=>])/
    expect(importers.filter(({ code }) => writes.test(code)).map(({ file }) => file)).toEqual([])
  })
})
