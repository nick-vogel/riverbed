import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

import {
  appPort,
  appPortFor,
  assertLaneEnv,
  baseUrl,
  LANE_VARS,
  describeHolder,
  laneName,
  laneOf,
  laneOffset,
  laneRoot,
  listVars,
  portFlagFrom,
  mailpitContainerFor,
  mailpitPort,
  mailpitSmtpPortFor,
  mailpitUrl,
  mailpitWebPortFor,
  mongoUrl,
  portHolder,
  portListenerPid,
  redact,
} from './lane.mjs'
// Comment lines stripped, so a mention in prose is never read as code. These
// files are DENSE with prose about the very hazard being detected — the string
// `process.env.BASE_URL ||` appears in several explanatory comments — so a
// detector that skips this step reports every one of them as an offender and gets
// relaxed by the next person who trips it. SHARED, because three scans now need
// it and a detector that disagrees with its twin is the failure being caught.
import { codeOf } from './source-scan.mjs'

// WHY THIS FILE EXISTS.
//
// `lane.mjs` decides which server ~116 scripts measure and which database ~92 of
// them write to, and several of those open with a prefix-wide destructive purge. A
// defect here does not fail a test run: it grades the wrong app, or deletes from
// the wrong database, and exits 0.
//
// The shape follows `mongo-url.test.mjs` and `repo-root.test.mjs`, which are the
// prior art in this directory: pin the RULES by reproducing the conditions, not by
// reading the implementation, and give every convention scan an anti-vacuity floor
// so a detector that has quietly stopped matching fails instead of reporting a
// clean sweep over nothing.
//
// NOTHING HERE MAY NAME A PATH ON ONE MACHINE. `pnpm test` runs on ubuntu in CI,
// where no path from this laptop exists.

const SCRIPTS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = resolve(SCRIPTS_DIR, '..')

/** Every `.mjs` in `scripts/`, excluding the `lib/` helpers themselves. */
const scriptFiles = readdirSync(SCRIPTS_DIR)
  .filter((f) => f.endsWith('.mjs'))
  .map((f) => ({ name: f, source: readFileSync(join(SCRIPTS_DIR, f), 'utf8') }))

/**
 * The scripts plus `vite.config.ts`.
 *
 * The Vite config is in the sweep because it is the OTHER place that used to name
 * a port as a literal, and a reintroduced default there would put the dev server
 * and the gates on different ports, which is the same disagreement from the
 * server's side.
 */
const sweptFiles = [
  ...scriptFiles,
  { name: 'vite.config.ts', source: readFileSync(join(REPO_ROOT, 'vite.config.ts'), 'utf8') },
]


// --- the derivation ----------------------------------------------------------

describe('the lane name is the database name', () => {
  // The single most important property in the module: ONE string feeds both the
  // database name and the port, so no derivation can put them in different lanes.
  it('derives a lane name for the checkout this test lives in', () => {
    expect(laneName()).toMatch(/^[a-z0-9][a-z0-9_-]*$/)
  })

  it('names the database after the same lane', () => {
    expect(mongoUrl({ env: {} })).toBe(`mongodb://localhost:27019/${laneName()}`)
  })

  it('finds the worktree root that contains this file', () => {
    expect(laneRoot()).toBe(resolve(SCRIPTS_DIR, '..'))
  })
})

describe('the port derivation', () => {
  // The main checkout keeps the port every document in this repo already names.
  it('pins the main checkout to 3000', () => {
    expect(laneOffset('riverbed')).toBe(0)
    expect(appPortFor('riverbed')).toBe(3000)
  })

  // DETERMINISM IS THE PROPERTY, not uniqueness. The reader suite spawns ~74
  // members as separate processes; a resolver that walked to the next free port
  // would hand the first member one port and every later member another.
  it('gives one name the same port every time', () => {
    const first = appPortFor('riverbed-61-lane-isolation')
    for (let i = 0; i < 50; i++) expect(appPortFor('riverbed-61-lane-isolation')).toBe(first)
  })

  it('keeps every derived port inside 3001..3199', () => {
    for (const name of ['a', 'riverbed-61', 'riverbed-rvbd-30', 'z'.repeat(63), 'lane_9']) {
      const port = appPortFor(name)
      expect(port).toBeGreaterThanOrEqual(3001)
      expect(port).toBeLessThanOrEqual(3199)
    }
  })

  // 3200 was a hand-assigned second port in seven demo scripts before this module
  // existed. A derived port that could reach it would resurrect that collision.
  it('never derives 3200 or 3000 for a lane', () => {
    for (let i = 0; i < 500; i++) {
      const port = appPortFor(`riverbed-lane-${i}`)
      expect(port).not.toBe(3000)
      expect(port).not.toBe(3200)
    }
  })

  // ONE OFFSET, THREE PORTS. The app port, the Mailpit web port and the Mailpit
  // SMTP port are the same offset added to three bases, so no derivation can put
  // two of a lane's services in different lanes.
  it('derives all three ports from one offset', () => {
    for (const name of ['riverbed-61', 'riverbed-rvbd-30', 'lane_9']) {
      const offset = laneOffset(name)
      expect(appPortFor(name)).toBe(3000 + offset)
      expect(mailpitWebPortFor(name)).toBe(8025 + offset)
      expect(mailpitSmtpPortFor(name)).toBe(1025 + offset)
    }
  })

  // The main checkout keeps the block every document and every running container
  // already names, which is what makes this change need no migration.
  it('pins the main checkout to 1025 and 8025', () => {
    expect(mailpitSmtpPortFor('riverbed')).toBe(1025)
    expect(mailpitWebPortFor('riverbed')).toBe(8025)
  })

  it('keeps every derived Mailpit port inside its own block', () => {
    for (const name of ['a', 'riverbed-61', 'z'.repeat(63), 'lane_9']) {
      expect(mailpitSmtpPortFor(name)).toBeGreaterThanOrEqual(1026)
      expect(mailpitSmtpPortFor(name)).toBeLessThanOrEqual(1224)
      expect(mailpitWebPortFor(name)).toBeGreaterThanOrEqual(8026)
      expect(mailpitWebPortFor(name)).toBeLessThanOrEqual(8224)
    }
  })

  // The container name is what the Docker ownership check compares against, and it
  // is a compose fact: `<project>-<service>-<index>`. The main checkout's project is
  // already `riverbed`, so its container name does not move.
  it('names a lane container after the lane', () => {
    expect(mailpitContainerFor('riverbed')).toBe('riverbed-mailpit-1')
    expect(mailpitContainerFor('riverbed-61')).toBe('riverbed-61-mailpit-1')
  })

  it('spreads different lane names across the block', () => {
    const seen = new Set(Array.from({ length: 60 }, (_, i) => appPortFor(`riverbed-${i}`)))
    // Anti-vacuity: a hash that returned a constant would pass every assertion
    // above and put every lane on one port.
    expect(seen.size).toBeGreaterThan(30)
  })
})

// --- all or none -------------------------------------------------------------

describe('all or none, across BASE_URL, MAILPIT_URL and MONGODB_URL', () => {
  /** A complete, mutually consistent explicit set, for the cases that need one. */
  const ALL = {
    BASE_URL: 'http://localhost:3600',
    MAILPIT_URL: 'http://localhost:8600',
    MONGODB_URL: 'mongodb://x/y',
  }

  it('names all three variables in the rule', () => {
    expect(LANE_VARS).toEqual(['BASE_URL', 'MAILPIT_URL', 'MONGODB_URL'])
  })

  it('reads the list back as a sentence', () => {
    expect(listVars()).toBe('BASE_URL, MAILPIT_URL and MONGODB_URL')
    expect(listVars(['BASE_URL'])).toBe('BASE_URL')
    expect(listVars(['BASE_URL', 'MONGODB_URL'])).toBe('BASE_URL and MONGODB_URL')
  })

  it('accepts none set', () => {
    expect(() => assertLaneEnv({ env: {} })).not.toThrow()
  })

  it('accepts all three set', () => {
    expect(() => assertLaneEnv({ env: ALL })).not.toThrow()
  })

  // THE THIRD VALUE IS UNDER THE SAME RULE, and this is what #63 adds. Two of three
  // set is the same shape of half-set environment that wiped a lane's fixtures:
  // every value individually valid, the set as a whole pointing at two installs.
  it('refuses two of the three, and names the missing one', () => {
    expect(() =>
      assertLaneEnv({ env: { BASE_URL: ALL.BASE_URL, MONGODB_URL: ALL.MONGODB_URL } }),
    ).toThrow(/MAILPIT_URL/)
    expect(() =>
      assertLaneEnv({ env: { BASE_URL: ALL.BASE_URL, MAILPIT_URL: ALL.MAILPIT_URL } }),
    ).toThrow(/MONGODB_URL/)
    expect(() =>
      assertLaneEnv({ env: { MAILPIT_URL: ALL.MAILPIT_URL, MONGODB_URL: ALL.MONGODB_URL } }),
    ).toThrow(/BASE_URL/)
  })

  it('refuses the mailbox alone', () => {
    expect(() => assertLaneEnv({ env: { MAILPIT_URL: ALL.MAILPIT_URL } })).toThrow(/part set/)
  })

  // THE ORIGINAL INCIDENT, in one assertion. A bare run from a worktree on :3001
  // wiped that lane's fixtures and left a stray subscription in a neighbouring
  // project's database, because the database was named and the server was not.
  it('refuses the database without the server, and names what is missing', () => {
    expect(() => assertLaneEnv({ env: { MONGODB_URL: 'mongodb://x/y' } })).toThrow(/BASE_URL/)
  })

  it('refuses the server without the database', () => {
    expect(() => assertLaneEnv({ env: { BASE_URL: 'http://localhost:3600' } })).toThrow(/MONGODB_URL/)
  })

  // `BASE_URL= pnpm gate:reader` sets an EMPTY STRING, which is not a value. The
  // reader suite's own guard is falsy for the same reason.
  it('treats an empty value as unset', () => {
    expect(() => assertLaneEnv({ env: { BASE_URL: '', MONGODB_URL: 'mongodb://x/y' } })).toThrow(
      /BASE_URL/,
    )
  })

  it('applies the rule to the resolvers, not only to the assertion', () => {
    expect(() => baseUrl({ env: { MONGODB_URL: 'mongodb://x/y' } })).toThrow(/part set/)
    expect(() => mongoUrl({ env: { BASE_URL: 'http://localhost:3600' } })).toThrow(/part set/)
    expect(() => mailpitUrl({ env: { BASE_URL: 'http://localhost:3600' } })).toThrow(/part set/)
  })
})

// --- the resolved values -----------------------------------------------------

/** A complete explicit set. Anything less is a refusal, so every case needs one. */
const explicit = (over = {}) => ({
  BASE_URL: 'http://localhost:3600',
  MAILPIT_URL: 'http://localhost:8600',
  MONGODB_URL: 'mongodb://x/y',
  ...over,
})

describe('baseUrl', () => {
  it('derives this lane when nothing is set', () => {
    expect(baseUrl({ env: {} })).toBe(`http://localhost:${appPortFor(laneName())}`)
  })

  it('uses an explicit set verbatim', () => {
    const env = explicit()
    expect(baseUrl({ env })).toBe('http://localhost:3600')
    expect(mailpitUrl({ env })).toBe('http://localhost:8600')
    expect(mongoUrl({ env })).toBe('mongodb://x/y')
  })

  // CI names `riverbed-ci`, a database no directory here can produce. The rule is
  // that the three name one lane, NOT that any of them matches a path.
  it('does not require an explicit value to match the directory derivation', () => {
    const env = explicit({
      BASE_URL: 'http://localhost:3000',
      MAILPIT_URL: 'http://localhost:8025',
      MONGODB_URL: 'mongodb://localhost:27019/riverbed-ci',
    })
    expect(() => assertLaneEnv({ env })).not.toThrow()
    expect(appPort({ env })).toBe(3000)
    expect(mailpitPort({ env })).toBe(8025)
  })

  it('strips a trailing slash so a caller can concatenate a path', () => {
    expect(baseUrl({ env: explicit({ BASE_URL: 'http://localhost:3600/' }) })).toBe('http://localhost:3600')
    expect(mailpitUrl({ env: explicit({ MAILPIT_URL: 'http://localhost:8600/' }) })).toBe(
      'http://localhost:8600',
    )
  })

  it('reads the port back out of an explicit URL', () => {
    expect(appPort({ env: explicit() })).toBe(3600)
    expect(appPort({ env: explicit({ BASE_URL: 'https://riverbedfeed.com' }) })).toBe(443)
  })
})

describe('mailpitUrl', () => {
  it('derives this lane when nothing is set', () => {
    expect(mailpitUrl({ env: {} })).toBe(`http://localhost:${mailpitWebPortFor(laneName())}`)
  })

  // The two derived values come from ONE lane name, which is the property that
  // makes a cross-lane mailbox impossible to reach by accident rather than merely
  // detectable after the fact.
  it('derives the mailbox from the same lane as the server', () => {
    const port = Number(new URL(mailpitUrl({ env: {} })).port)
    expect(port).toBe(mailpitWebPortFor(laneName()))
    expect(port - 8025).toBe(Number(new URL(baseUrl({ env: {} })).port) - 3000)
  })

  it('reads the port back out of an explicit URL', () => {
    expect(mailpitPort({ env: explicit() })).toBe(8600)
  })
})

describe('the container a lane expects', () => {
  // PINNED BECAUSE IT LOOKS LIKE AN INCONSISTENCY AND IS NOT. An explicit
  // `MONGODB_URL` may name a database no directory can produce, so a reader
  // reasonably asks why an explicit `MAILPIT_URL` cannot point at any container.
  // The two are different questions: the all-or-none rule is about three strings
  // naming one install, while this is about whose container holds a port, and a
  // checkout is the only lane identity that exists.
  it('names the worktree container whatever MAILPIT_URL says', () => {
    const explicitElsewhere = {
      BASE_URL: 'http://localhost:3600',
      MAILPIT_URL: 'http://localhost:8600',
      MONGODB_URL: 'mongodb://localhost:27019/riverbed-ci',
    }
    // The mailbox resolves to whatever was set...
    expect(mailpitPort({ env: explicitElsewhere })).toBe(8600)
    // ...and the container it must be served by is still this checkout's.
    expect(mailpitContainerFor(laneName())).toBe(`${laneName()}-mailpit-1`)
  })
})

describe('the port an operator asked for on the command line', () => {
  // THE REGRESSION THIS PINS, IN ONE SENTENCE: the dev-server guard used to read
  // the asked-for port out of the config Vite hands a plugin `config()` hook, and
  // one of this project's upstream plugins injects `server.port: 3000` into that
  // config. So every worktree read as "asked for 3000", disagreed with its derived
  // port, and `pnpm dev` refused to boot in every lane. The command line is the
  // only place that says whether a PERSON named a port.
  it('reads nothing when no port was named', () => {
    expect(portFlagFrom(['node', 'vite', 'dev'])).toBeUndefined()
  })

  it('reads both spellings vite accepts', () => {
    expect(portFlagFrom(['node', 'vite', 'dev', '--port', '3999'])).toBe(3999)
    expect(portFlagFrom(['node', 'vite', 'dev', '--port=3999'])).toBe(3999)
    expect(portFlagFrom(['node', 'vite', 'dev', '-p', '3999'])).toBe(3999)
    expect(portFlagFrom(['node', 'vite', 'dev', '-p=3999'])).toBe(3999)
  })

  // A flag with nothing usable after it is not a request for a port, and reading it
  // as `NaN` would refuse every start with a nonsense number in the message.
  it('ignores a flag with no number after it', () => {
    expect(portFlagFrom(['node', 'vite', 'dev', '--port'])).toBeUndefined()
    expect(portFlagFrom(['node', 'vite', 'dev', '--port', '--host'])).toBeUndefined()
  })

  it('does not mistake another flag for the port', () => {
    expect(portFlagFrom(['node', 'vite', 'dev', '--host', '3999'])).toBeUndefined()
    expect(portFlagFrom(['node', 'vite', 'preview', '--strictPort'])).toBeUndefined()
  })
})

describe('a refusal never prints a password', () => {
  it('strips credentials from a URL', () => {
    expect(redact('mongodb://user:hunter2@host:27017/riverbed')).toBe('mongodb://host:27017/riverbed')
  })

  it('leaves a URL with no credentials alone', () => {
    expect(redact('mongodb://localhost:27019/riverbed')).toBe('mongodb://localhost:27019/riverbed')
  })
})

// --- who holds the port ------------------------------------------------------

/** Is `lsof` on this machine at all? CI images vary, and a missing tool is not a bug. */
const hasLsof = (() => {
  try {
    execFileSync('lsof', ['-v'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

const servers = []
afterAll(() => {
  for (const s of servers) s.close()
})

/** Listen on an ephemeral port and return it. */
const listen = async () => {
  const server = createServer()
  servers.push(server)
  await new Promise((res) => server.listen(0, '127.0.0.1', res))
  return server.address().port
}

describe('portHolder', () => {
  it('reports a port nobody listens on as free', async () => {
    const port = await listen()
    await new Promise((res) => servers.pop().close(res))
    expect(portHolder(port).state).toBe('free')
  })

  it('recognises this checkout as the holder of its own port', async () => {
    const port = await listen()
    if (!hasLsof) {
      // Anti-vacuity in the honest direction: without `lsof` the module cannot
      // name an occupant, and it says so rather than guessing "mine".
      expect(portListenerPid(port)).toBeNull()
      expect(portHolder(port).state).toBe('free')
      return
    }
    expect(portListenerPid(port)).toBe(process.pid)
    expect(portHolder(port).state).toBe('lane')
  })

  it.skipIf(!hasLsof)('calls a listener outside this checkout foreign', async () => {
    const port = await listen()
    expect(portHolder(port, { root: '/definitely-not-this-checkout' }).state).toBe('foreign')
  })

  // THE OCCUPANT IS NAMED BY LANE, not only by path. The lane name is what a
  // developer acts on: it is the worktree they stop, and it is the same string
  // that names that lane's database.
  it.skipIf(!hasLsof)('names the lane a foreign occupant belongs to', async () => {
    const port = await listen()
    const holder = portHolder(port, { root: '/definitely-not-this-checkout' })
    expect(holder.lane).toBe(laneName())
    expect(describeHolder(holder)).toContain(`lane ${laneName()}`)
  })

  it('falls back to the path, then to the pid, when there is no lane to name', () => {
    expect(describeHolder({ state: 'foreign', pid: 7, cwd: '/tmp/x', lane: null })).toBe(
      'the checkout at /tmp/x',
    )
    expect(describeHolder({ state: 'unknown', pid: 7, cwd: null, lane: null })).toBe('pid 7')
  })
})

describe('laneOf', () => {
  it('names the lane containing a directory below its root', () => {
    expect(laneOf(SCRIPTS_DIR)).toBe(laneName())
  })

  // A directory with no checkout above it is not a lane, and saying so is more
  // useful than throwing inside a refusal that is already reporting a failure.
  it('returns null rather than throwing outside a checkout', () => {
    expect(laneOf('/')).toBeNull()
  })
})

// --- the conventions ---------------------------------------------------------

/** An inline default for the lane's base URL, in any of the spellings that work. */
const INLINE_BASE_DEFAULT = /process\.env\.BASE_URL\s*(\|\||\?\?)/

describe('no script carries an inline BASE_URL default', () => {
  // ANTI-VACUITY, and it is the whole reason this block can be trusted. There were
  // 116 of these defaults before the sweep. If this scan ever examines an empty
  // list — a renamed directory, a changed extension, a broken read — every
  // assertion below passes by finding nothing.
  it('examines the scripts at all', () => {
    expect(scriptFiles.length).toBeGreaterThanOrEqual(100)
  })

  // The detector's own behaviour, pinned. A convention test fails silently by
  // reporting coverage, so the detector is checked before it is trusted.
  it('recognises the spellings that would reintroduce the hazard', () => {
    expect(INLINE_BASE_DEFAULT.test("const BASE = process.env.BASE_URL || 'http://localhost:3000'")).toBe(true)
    expect(INLINE_BASE_DEFAULT.test("const BASE = process.env.BASE_URL ?? 'http://localhost:3200'")).toBe(true)
  })

  it('does not flag prose about the hazard', () => {
    const prose = "// const BASE = process.env.BASE_URL || 'http://localhost:3000'\nconst x = 1"
    expect(INLINE_BASE_DEFAULT.test(codeOf(prose))).toBe(false)
  })

  // A bare read with no default is still allowed: `stagger-next-due.ts` requires
  // the variable and dies without it, which is stricter than this rule, not looser.
  it('does not flag a bare read', () => {
    expect(INLINE_BASE_DEFAULT.test('const BASE = process.env.BASE_URL')).toBe(false)
  })

  it('finds none in scripts/, nor in the Vite config', () => {
    const offenders = sweptFiles.filter((f) => INLINE_BASE_DEFAULT.test(codeOf(f.source))).map((f) => f.name)
    expect(offenders).toEqual([])
  })

  // The Vite config's port, pinned to the resolver rather than to a literal. It
  // read `port: 3000` before this work, which is what put a lane's dev server on
  // the main checkout's port.
  it('has the Vite config take its port from the resolver', () => {
    const config = sweptFiles.find((f) => f.name === 'vite.config.ts').source
    const code = codeOf(config)
    // The port is assigned from the resolver's answer, and there is no numeric
    // port literal left anywhere in the file. `port: 3000` is what put a lane's
    // dev server on the main checkout's port.
    expect(code).toContain('const want = lanePort()')
    expect(code).toContain('port: want')
    expect(code).not.toMatch(/port:\s*\d/)
  })

  // The other half of the same regression: the config must ask the COMMAND LINE
  // which port was requested, never the config object Vite hands the hook, because
  // an upstream plugin puts `server.port: 3000` there and made every lane refuse.
  it('reads the asked-for port from the command line, not from the merged config', () => {
    const code = codeOf(sweptFiles.find((f) => f.name === 'vite.config.ts').source)
    expect(code).toContain('portFlagFrom()')
    expect(code).not.toMatch(/userConfig\.server\?\.port/)
  })

  // REGRESSION, AND IT BREAKS THE RELEASE IMAGE RATHER THAN A TEST.
  //
  // `lanePort()` walks up for a `.git` entry and `.dockerignore` excludes `.git`,
  // so the call THROWS inside the production image. Written directly in the config
  // body it is evaluated for `vite build` too, and the release build fails. It has
  // to sit inside the `apply: 'serve'` plugin, which a build filters out entirely.
  it('never calls the resolver outside the serve-only plugin', () => {
    const config = codeOf(sweptFiles.find((f) => f.name === 'vite.config.ts').source)
    const serveOnly = config.indexOf("apply: 'serve'")
    expect(serveOnly).toBeGreaterThan(-1)
    // Anti-vacuity: the call this is guarding must actually be in the file.
    expect(config).toContain('lanePort()')
    expect(config.indexOf('lanePort()')).toBeGreaterThan(serveOnly)
  })
})

/** An inline default for the lane's mailbox, in any of the spellings that work. */
const INLINE_MAILPIT_DEFAULT = /process\.env\.MAILPIT_URL\s*(\|\||\?\?)/

describe('no script carries an inline MAILPIT_URL default', () => {
  // THE SAME ANTI-VACUITY FLOOR AS THE BASE_URL SCAN, and for the same reason:
  // there were 83 of these defaults before the sweep, every one of them pointing
  // every worktree at one shared mailbox on 8025. A scan that examines an empty
  // list passes by finding nothing.
  it('examines the scripts at all', () => {
    expect(scriptFiles.length).toBeGreaterThanOrEqual(100)
  })

  it('recognises the spellings that would reintroduce the hazard', () => {
    expect(
      INLINE_MAILPIT_DEFAULT.test("const MAILPIT = process.env.MAILPIT_URL || 'http://localhost:8025'"),
    ).toBe(true)
    expect(
      INLINE_MAILPIT_DEFAULT.test("const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025'"),
    ).toBe(true)
  })

  it('does not flag prose about the hazard', () => {
    const prose = "// const MAILPIT = process.env.MAILPIT_URL || 'http://localhost:8025'\nconst x = 1"
    expect(INLINE_MAILPIT_DEFAULT.test(codeOf(prose))).toBe(false)
  })

  it('does not flag a bare read', () => {
    expect(INLINE_MAILPIT_DEFAULT.test('const MAILPIT = process.env.MAILPIT_URL')).toBe(false)
  })

  it('finds none in scripts/, nor in the Vite config', () => {
    const offenders = sweptFiles
      .filter((f) => INLINE_MAILPIT_DEFAULT.test(codeOf(f.source)))
      .map((f) => f.name)
    expect(offenders).toEqual([])
  })
})

describe('a script that reads mail declares it', () => {
  // The SECOND declaration, beside `server: true`, and the reason it is separate:
  // the mail check costs a Docker call, and a gate that never opens a mailbox
  // should not need Docker running to start. Declared rather than inferred, for
  // the same reason `server` is: inference cannot see a `MAILPIT` read inside a
  // helper, and a declaration is greppable.
  // FOUR spellings: the swept gates bind a `MAILPIT` const,
  // `gate-lane-mismatch.mjs` reads `lane.mailpit`, `gate-reader-suite.mjs`
  // prints `MAILPIT_URL` in the pair it asks the operator to type, and a gate on
  // the shared setup calls one of its two sign-ins, which read the mailbox for it.
  //
  // Deliberately NOT a bare `/mailpit/i`: `lane-mailpit.mjs` and `lane-info.mjs`
  // name the container and its ports without ever opening the mailbox, and
  // `lane-mailpit.mjs` is the script that STARTS it, so requiring it to prove the
  // container already exists would be circular.
  const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b|\b(cookieLogin|signInToReader)\b/
  const DECLARES_MAIL = /requireLane\(\{[^)]*mail:\s*true/

  const users = scriptFiles.filter((f) => USES_MAILPIT.test(codeOf(f.source)))

  it('finds the scripts that read mail at all', () => {
    expect(users.length).toBeGreaterThanOrEqual(80)
  })

  it('has every one of them declare the mail it needs', () => {
    const offenders = users.filter((f) => !DECLARES_MAIL.test(codeOf(f.source))).map((f) => f.name)
    expect(offenders).toEqual([])
  })

  // The declaration is not free, so it must not spread to scripts that never open
  // a mailbox: those would then need Docker up to run at all.
  it('does not declare mail in a script that reads none', () => {
    const overreach = scriptFiles
      .filter((f) => !USES_MAILPIT.test(codeOf(f.source)))
      .filter((f) => DECLARES_MAIL.test(codeOf(f.source)))
      .map((f) => f.name)
    expect(overreach).toEqual([])
  })
})

describe('every script reaches the database through lane.mjs', () => {
  // Importing `mongo-url.mjs` directly gets the database WITHOUT the all-or-none
  // rule, which is half a lane and therefore the hazard. `lane.mjs` is the one
  // module allowed to reach past itself.
  const DIRECT = /from '\.\/lib\/mongo-url\.mjs'/

  it('examines the scripts at all', () => {
    const importers = scriptFiles.filter((f) => /from '\.\/lib\/lane\.mjs'/.test(codeOf(f.source)))
    expect(importers.length).toBeGreaterThanOrEqual(90)
  })

  it('finds no direct importer', () => {
    const offenders = scriptFiles.filter((f) => DIRECT.test(codeOf(f.source))).map((f) => f.name)
    expect(offenders).toEqual([])
  })
})

describe('a script that needs the server declares it', () => {
  // The declaration is written at the call site rather than inferred, because
  // inference cannot see a `BASE_URL` read inside a helper — and because a
  // declaration is greppable, which is what makes this test possible at all.
  //
  // Selected on the USE alone. Also asking for a `requireLane` call would drop the
  // script that forgot it, which is the one this looks for.
  const USES_BASE = /\bBASE(_URL)?\b|\bgateSetup\(|\bbaseUrl\(|\.base\b|\{[^}]*\bbase\b[^}]*\}\s*=\s*await requireLane/
  const DECLARES = /requireLane\(\{\s*server:\s*true/

  const users = scriptFiles.filter((f) => USES_BASE.test(codeOf(f.source)))

  it('finds the scripts that use the lane server at all', () => {
    expect(users.length).toBeGreaterThanOrEqual(100)
  })

  it('has every one of them declare the server it needs', () => {
    const offenders = users.filter((f) => !DECLARES.test(codeOf(f.source))).map((f) => f.name)
    expect(offenders).toEqual([])
  })
})
