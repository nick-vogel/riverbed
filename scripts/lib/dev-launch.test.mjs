import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { devEnv, viteArgs, viteEntry } from './dev-launch.mjs'
import { codeOf } from './source-scan.mjs'
import { laneBaseUrl, laneMongoUrl, laneSmtpPort } from './lane.mjs'

// WHY THIS FILE EXISTS.
//
// `pnpm dev` is a LAUNCHER, and the launcher is the only place a lane's mail port
// reaches the running app. Setting it inside `vite.config.ts` was tried and
// measured not to work: nitro evaluates `src/lib/mailer.ts` in a separate process
// that never sees a `process.env` write made in the config. An ANCESTOR process
// does propagate, which is why this shape works and that one does not.
//
// The launcher also stands between the operator and Vite, so the `--port` refusal
// added by #62 now depends on it forwarding its arguments.

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')

describe('devEnv', () => {
  it("fills an unset mail port with this lane's own", () => {
    expect(devEnv({ env: {} }).SMTP_PORT).toBe(String(laneSmtpPort()))
  })

  // An empty string is what a `.env` line with nothing after the `=` produces.
  it('treats an empty mail port as unset', () => {
    expect(devEnv({ env: { SMTP_PORT: '' } }).SMTP_PORT).toBe(String(laneSmtpPort()))
  })

  // CI names 1025 and production names 465. The launcher must never overrule an
  // operator who said which mailbox they meant.
  it('keeps a mail port that was named', () => {
    expect(devEnv({ env: { SMTP_PORT: '465' } }).SMTP_PORT).toBe('465')
  })

  // Better Auth compares a request's `Origin` against its configured `baseURL`,
  // and `src/lib/auth.ts` falls back to port 3000. In a lane that is another
  // worktree's port, so every passkey route answered 403 INVALID_ORIGIN until the
  // launcher supplied this lane's own origin.
  it("fills an unset app origin with this lane's own", () => {
    expect(devEnv({ env: {} }).APP_URL).toBe(laneBaseUrl())
  })

  // `localhost`, never `127.0.0.1`: the dev server binds IPv6 first here, and the
  // browser reaches it through `localhost`, so that is the origin it sends.
  it('names the lane origin the browser actually sends', () => {
    expect(devEnv({ env: {} }).APP_URL).toMatch(/^http:\/\/localhost:\d+$/)
  })

  it('treats an empty app origin as unset', () => {
    expect(devEnv({ env: { APP_URL: '' } }).APP_URL).toBe(laneBaseUrl())
  })

  // Production names the real host. The launcher answers only for an operator who
  // said nothing, exactly as it does for the mail port.
  it('keeps an app origin that was named', () => {
    expect(devEnv({ env: { APP_URL: 'https://riverbedfeed.com' } }).APP_URL).toBe(
      'https://riverbedfeed.com',
    )
  })

  // eng-pipeline#51. The local env file never holds the database, because a set
  // `MONGODB_URL` beats the derived per-worktree name, and one file reaches every
  // lane. The app refuses an unset one (`src/lib/mongoUrl.ts`), so the launcher is
  // what names this worktree's own database, exactly as it names the mail port.
  it("fills an unset database with this lane's own", () => {
    expect(devEnv({ env: {} }).MONGODB_URL).toBe(laneMongoUrl())
  })

  it('treats an empty database as unset', () => {
    expect(devEnv({ env: { MONGODB_URL: '' } }).MONGODB_URL).toBe(laneMongoUrl())
  })

  // CI names `riverbed-ci`, and an operator who typed a database meant it.
  it('keeps a database that was named', () => {
    expect(devEnv({ env: { MONGODB_URL: 'mongodb://127.0.0.1:27019/x' } }).MONGODB_URL).toBe(
      'mongodb://127.0.0.1:27019/x',
    )
  })

  // The Postgres escape route is reached only by naming POSTGRES_URL or
  // DATABASE_URL, and `chooseDbAdapter()` prefers Mongo whenever MONGODB_URL is
  // set. Filling it in here would quietly close that route.
  it('fills the database only when no Postgres connection string was named', () => {
    expect(devEnv({ env: {} }).MONGODB_URL).toBe(laneMongoUrl())
    expect(devEnv({ env: { POSTGRES_URL: 'postgres://x' } }).MONGODB_URL).toBeUndefined()
    expect(devEnv({ env: { DATABASE_URL: 'postgres://x' } }).MONGODB_URL).toBeUndefined()
  })

  it('carries the rest of the environment through', () => {
    expect(devEnv({ env: { REGISTRATION_OPEN: 'false' } }).REGISTRATION_OPEN).toBe('false')
  })

  it('returns a copy rather than mutating the environment it was given', () => {
    const env = {}
    devEnv({ env })
    expect(env.SMTP_PORT).toBeUndefined()
    expect(env.APP_URL).toBeUndefined()
    expect(env.MONGODB_URL).toBeUndefined()
  })

  // `cross-env NODE_OPTIONS=--disable-warning=ExperimentalWarning vite dev` was
  // the whole of `pnpm dev` before the launcher. The flag moves here, so the
  // console stays as quiet as it was.
  it('suppresses the experimental warning', () => {
    expect(devEnv({ env: {} }).NODE_OPTIONS).toContain('--disable-warning=ExperimentalWarning')
  })

  it("keeps an operator's own NODE_OPTIONS", () => {
    const options = devEnv({ env: { NODE_OPTIONS: '--inspect' } }).NODE_OPTIONS
    expect(options).toContain('--inspect')
    expect(options).toContain('--disable-warning=ExperimentalWarning')
  })

  it('does not add the flag twice', () => {
    const options = devEnv({ env: { NODE_OPTIONS: '--disable-warning=ExperimentalWarning' } }).NODE_OPTIONS
    expect(options.match(/--disable-warning=ExperimentalWarning/g)).toHaveLength(1)
  })
})

describe('viteArgs', () => {
  it('runs the dev server', () => {
    expect(viteArgs(['node', 'dev.mjs'])).toEqual(['dev'])
  })

  // THE `--port` REFUSAL DEPENDS ON THIS. `portFlagFrom()` reads the flag from
  // the Vite process's own `process.argv`, so a launcher that swallowed its
  // arguments would turn the refusal into silence and hand back the lane's port.
  it('forwards a port flag, so the lane guard still sees it', () => {
    expect(viteArgs(['node', 'dev.mjs', '--port', '3999'])).toEqual(['dev', '--port', '3999'])
  })

  it('forwards every other flag unchanged', () => {
    expect(viteArgs(['node', 'dev.mjs', '--host', '--force'])).toEqual(['dev', '--host', '--force'])
  })
})

describe('viteEntry', () => {
  // Vite is spawned as a JS FILE under this node, not as a shell command. A
  // `.bin` shim resolves differently on Windows and puts a shell between the
  // launcher and Vite, and the environment this launcher exists to set has to
  // reach the child intact.
  it('names a file that exists', () => {
    expect(() => readFileSync(viteEntry(REPO_ROOT), 'utf8')).not.toThrow()
  })
})

describe('the launcher is what `pnpm dev` runs', () => {
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'))

  // Without this, reverting the script to `vite dev` gives back the exact bug:
  // Vite is then the ancestor, nothing fills `SMTP_PORT` in, and the mailer's
  // refusal turns the silent misdelivery into a startup failure in every lane.
  //
  // eng-pipeline#53 puts the env wrapper OUTSIDE the launcher, so the launcher
  // still sees every value and builds this lane's names on top of them. The
  // wrapper's `dev` profile is the launcher (`scripts/lib/with-env.mjs`).
  it('points the dev script at the launcher, through the env wrapper', () => {
    expect(pkg.scripts.dev).toBe('node scripts/with-env.mjs dev')
  })
})

describe('the rejected alternative stays rejected', () => {
  const config = readFileSync(resolve(REPO_ROOT, 'vite.config.ts'), 'utf8')
  const code = codeOf(config)

  // Setting the mail port in the Vite config looks like the obvious fix and is
  // not one: nitro evaluates the mailer in a separate process that never sees
  // the write. Measured, reverted, and recorded in a comment at that exact spot.
  it('never writes the mail port from the Vite config', () => {
    expect(code).not.toMatch(/process\.env\.SMTP_PORT\s*(\?\?)?=/)
  })

  // The detector's own behaviour, pinned. A convention test fails silently by
  // reporting coverage, so it is checked before it is trusted.
  it('recognises the write that was measured not to work', () => {
    const hazard = /process\.env\.SMTP_PORT\s*(\?\?)?=/
    expect(hazard.test("process.env.SMTP_PORT ??= String(laneSmtpPort())")).toBe(true)
    expect(hazard.test("process.env.SMTP_PORT = '1207'")).toBe(true)
    expect(hazard.test('const port = process.env.SMTP_PORT')).toBe(false)
  })

  // Anti-vacuity for the assertion above: the comment that records WHY has to
  // still be there, or the next reader re-attempts what was already measured.
  it('keeps the comment that records why', () => {
    expect(config).toContain('`SMTP_PORT` IS NOT SET HERE, AND IT WAS TRIED')
    expect(config).toContain('scripts/dev.mjs')
  })
})
