// Every lane-scoped value, resolved from one source, plus the refusals that stop a
// script writing to one lane while asserting against another.
//
// WHY THIS EXISTS
//
// Riverbed's tooling addresses three separate services: the app server through
// `BASE_URL`, the database through `MONGODB_URL`, and the mail server through
// `MAILPIT_URL`. Those three values defaulted INDEPENDENTLY. `mongo-url.mjs`
// derived a per-worktree database name; `BASE_URL` fell back to the literal
// `http://localhost:3000` in 116 places, and `MAILPIT_URL` to
// `http://localhost:8025` in 83 more. Nothing checked that the three named the
// same install.
//
// The failure is on the record. A bare run from a worktree on :3001 wiped that
// lane's fixtures and left a stray subscription in a neighbouring project's
// database. `gate-post-limit.mjs` carried the incident in a comment and defended
// against it with a bespoke probe, and only that one script did.
//
// Two properties made the failure quiet rather than loud:
//
//   1. Every value was individually VALID, so no single check could see the
//      mismatch. Only the PAIR is wrong.
//   2. A port that answers is not a port that belongs to the lane. Playwright's
//      `reuseExistingServer` already graded another project's dev server in this
//      codebase and produced over 100 false failures.
//
// THE RULES
//
//   1. ALL OR NONE. Set `BASE_URL`, `MAILPIT_URL` and `MONGODB_URL`, or set none
//      of them. A partial set is a startup error, because a partial set is exactly
//      the failure above.
//   2. DERIVE FROM THE WORKTREE. With none set, all three come from this module's
//      own directory: one lane name feeds the database name, the app port AND the
//      two Mailpit ports, so they cannot disagree by construction.
//   3. PROVE, DO NOT COMPARE. A string comparison cannot see a dev server that was
//      STARTED with the wrong environment, which is the original failure. A script
//      that declares it needs the server writes through that server and reads the
//      result back out of the connected database before it is allowed to continue.
//      A script that declares it needs mail asks Docker which container publishes
//      the resolved Mailpit port, and compares that container's name against this
//      lane. A port that ANSWERS is not a port that BELONGS, so answering is not
//      the check.
//
// WHY NOT EXTEND `mongo-url.mjs` IN PLACE. This module resolves a URL, a port and
// a lane name, and a file called `mongo-url` misdescribes all but one of them. A
// misdescribed module is an invitation to put the fourth value somewhere else,
// which is how two sources of truth about one lane appeared in the first place.
// `mongo-url.mjs` keeps the database derivation and this module owns the policy.

import { execFileSync } from 'node:child_process'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { findWorktree, resolveDatabaseName, mongoUrl as rawMongoUrl } from './mongo-url.mjs'

/** The directory this file lives in. See `mongo-url.mjs` for why nothing else. */
const MODULE_DIR = dirname(fileURLToPath(import.meta.url))

/** The lane name granted only to this project's main checkout. */
const MAIN_LANE = 'riverbed'

/**
 * The derived app port for a lane: `APP_PORT_BASE + offset`, offset in 1..SPAN.
 *
 * 3001..3199 is chosen so a derived port is recognisably "the app" at a glance and
 * cannot reach 3200, which seven demo scripts used as a hand-assigned second port
 * before this module existed.
 */
const APP_PORT_BASE = 3000
const LANE_SPAN = 199

/**
 * The two Mailpit ports for a lane: base + the SAME offset the app port uses.
 *
 * One offset for all three ports, not three hashes. A lane's app port, its Mailpit
 * SMTP port and its Mailpit web port are then readable off one number, and no
 * derivation can put two of them in different lanes. 1025 and 8025 are the ports
 * `docker-compose.dev.yml` has always published, so the main checkout's block is
 * unchanged and every document naming them stays correct.
 */
const MAILPIT_SMTP_BASE = 1025
const MAILPIT_WEB_BASE = 8025

/**
 * How far apart two lanes' fixture ports are. The gates' own ports span 39281 to 39291,
 * so a step of 20 keeps every gate of every lane on a port of its own.
 */
const FIXTURE_LANE_STEP = 20

/** The three values that must be set together or not at all. */
export const LANE_VARS = ['BASE_URL', 'MAILPIT_URL', 'MONGODB_URL']

/** `a, b and c`, so a refusal reads as a sentence however long LANE_VARS gets. */
export function listVars(names = LANE_VARS) {
  if (names.length < 2) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * A URL with any credentials removed, for printing in a refusal.
 *
 * A refusal names both conflicting values, and `MONGODB_URL` routinely carries a
 * password in production and on shared boxes. A guard that leaks a password into a
 * CI log has traded one incident for another.
 */
export function redact(url) {
  return String(url).replace(/\/\/[^/@]*@/, '//')
}

/**
 * The lane this checkout is, as one name.
 *
 * DELIBERATELY the same function that names the database. The port and the
 * database name are derived from one string, so no derivation can put them in
 * different lanes. It throws for the same inputs `resolveDatabaseName` throws for:
 * a main worktree of some other project, an unusable directory name, a lane named
 * after the canonical database, a name MongoDB reserves.
 */
export function laneName() {
  const worktree = findWorktree(MODULE_DIR)
  if (!worktree) {
    throw new Error(
      'this file is not inside a git checkout, so there is no lane to derive. ' +
        `Set ${listVars()} explicitly.`,
    )
  }
  return resolveDatabaseName(worktree)
}

/** The worktree root this module belongs to, or null when there is not one. */
export function laneRoot() {
  return findWorktree(MODULE_DIR)?.root ?? null
}

/**
 * FNV-1a, 32-bit. A hash, not a cryptographic one: the requirement is that the
 * same directory name always produces the same port and that two names spread out,
 * and FNV-1a is the smallest thing that does both without a dependency.
 */
function fnv1a(text) {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

/**
 * The port offset for a lane name, in 1..LANE_SPAN. The main lane is offset 0.
 *
 * DETERMINISTIC, and it never walks to the next free port. Walking looks friendly
 * and breaks the one property this module sells: two processes in the same lane
 * must compute the same answer. The suite spawns ~74 members as separate
 * processes, and a resolver that answered "the next free port" would hand the
 * first member a port and every later member a different one.
 */
export function laneOffset(name) {
  if (name === MAIN_LANE) return 0
  return (fnv1a(name) % LANE_SPAN) + 1
}

/** The derived app port for a lane name. Pinned for the main checkout. */
export function appPortFor(name) {
  return APP_PORT_BASE + laneOffset(name)
}

/** The derived Mailpit web port for a lane name. 8025 for the main checkout. */
export function mailpitWebPortFor(name) {
  return MAILPIT_WEB_BASE + laneOffset(name)
}

/** The derived Mailpit SMTP port for a lane name. 1025 for the main checkout. */
export function mailpitSmtpPortFor(name) {
  return MAILPIT_SMTP_BASE + laneOffset(name)
}

/**
 * The Docker container that serves a lane's Mailpit.
 *
 * The lane runs `docker-compose.dev.yml` under a COMPOSE PROJECT named for the
 * lane, and compose names a container `<project>-<service>-<index>`. So the lane
 * name is carried by the container name, which is what makes ownership a question
 * Docker can answer. The main checkout's project is already `riverbed`, because
 * compose derives the project from the directory, so its container is already
 * `riverbed-mailpit-1` and nothing about it changes.
 */
export function mailpitContainerFor(name) {
  return `${name}-mailpit-1`
}

/**
 * All or none, across `BASE_URL`, `MAILPIT_URL` and `MONGODB_URL`.
 *
 * WHY NOT "explicit beats derived, per value". Because that is the bug. Each value
 * is individually valid either way, so a half-set environment reads as fine and
 * points the two halves at different installs. This is the rule the incident note
 * asked for.
 *
 * WHY NOT "an explicit value must match the directory derivation". Because CI
 * legitimately names a database (`riverbed-ci`) that no directory here can
 * produce. The requirement is that the two name the same lane, not that either
 * matches a path.
 *
 * FALSY, not `undefined`. `BASE_URL= pnpm gate:reader` sets an empty string, and
 * an empty string is not a value.
 */
export function assertLaneEnv({ env = process.env } = {}) {
  const set = LANE_VARS.filter((name) => Boolean(env[name]))
  if (set.length === 0 || set.length === LANE_VARS.length) return

  const missing = LANE_VARS.filter((name) => !env[name])
  throw new Error(
    `lane environment is part set: ${listVars(set)} is set but ${listVars(missing)} is not. ` +
      'Set all three, so the app server, the mail server and the database name the same lane, ' +
      'or set none of them and let all three derive from this worktree.',
  )
}

/**
 * The MongoDB URL for this lane.
 *
 * The same answer `mongo-url.mjs` gives, with the all-or-none rule in front of it.
 * Every script in `scripts/` imports it from here for exactly that reason.
 */
export function mongoUrl({ env = process.env } = {}) {
  assertLaneEnv({ env })
  return rawMongoUrl({ env })
}

/**
 * The app's base URL for this lane, with no trailing slash.
 *
 * `localhost` rather than `127.0.0.1` on purpose: the dev server binds IPv6 first
 * here, so `127.0.0.1` refuses the connection while `localhost` resolves to `::1`.
 */
export function baseUrl({ env = process.env } = {}) {
  assertLaneEnv({ env })
  if (env.BASE_URL) return String(env.BASE_URL).replace(/\/+$/, '')
  return `http://localhost:${appPortFor(laneName())}`
}

/**
 * The Mailpit web API base for this lane, with no trailing slash.
 *
 * `localhost` for the same reason `baseUrl()` uses it, and the port is derived from
 * the SAME lane name that derives the app port, so a gate cannot read mail from one
 * lane while driving another lane's server.
 */
export function mailpitUrl({ env = process.env } = {}) {
  assertLaneEnv({ env })
  if (env.MAILPIT_URL) return String(env.MAILPIT_URL).replace(/\/+$/, '')
  return `http://localhost:${mailpitWebPortFor(laneName())}`
}

/**
 * The three lane variables as an object, ready to spread into a child's `env`.
 *
 * ⚠ **A CHILD GETS ALL THREE OR NONE.** `assertLaneEnv` refuses a part set in
 * either direction, so a child handed only `MONGODB_URL` throws before it does
 * any work, on stderr, and a parent that reads only the exit status calls the run
 * healthy. `measure-gate-residue.mjs` lost a whole smoke run to that: 24 rows of
 * "leak" that were really one purge which never started.
 *
 * Two callers built this object by zipping `LANE_VARS` against a positional
 * array. That is correct only while the order of the two agrees, and reordering
 * `LANE_VARS` would have pointed `BASE_URL` at a Mongo URL in both of them
 * without a test noticing. The names are bound to their resolvers here instead.
 *
 * Pass this to a child that must NOT derive its own lane, such as
 * `purge-gate-residue.mjs`, whose `--apply` demands a database someone named. A
 * child that should derive its own gets `LANE_VARS` deleted from its env rather
 * than this.
 *
 * @returns {{BASE_URL: string, MAILPIT_URL: string, MONGODB_URL: string}}
 */
export function laneEnv({ env = process.env } = {}) {
  return { BASE_URL: baseUrl({ env }), MAILPIT_URL: mailpitUrl({ env }), MONGODB_URL: mongoUrl({ env }) }
}

/**
 * The port a URL addresses, with the scheme's default when it names none.
 *
 * Shared by `appPort()` and `mailpitPort()`, which asked the same question of two
 * URLs. Written twice, the two answers could drift, and a lane whose server port
 * and mailbox port are read by different rules is the disagreement this module
 * exists to remove.
 */
function portOf(url) {
  const parsed = new URL(url)
  if (parsed.port) return Number(parsed.port)
  return parsed.protocol === 'https:' ? 443 : 80
}

/** The port `mailpitUrl()` resolves to, as a number. */
export function mailpitPort({ env = process.env } = {}) {
  return portOf(mailpitUrl({ env }))
}

/** The port a gate serves its fixture feed on in a lane. `port` is the gate's own, kept by the main checkout. */
export function fixturePortFor(name, port) {
  return port + laneOffset(name) * FIXTURE_LANE_STEP
}

/**
 * `fixturePortFor` for THIS WORKTREE, so two lanes can run one gate at once (riverbed#155).
 *
 * Derived, and not a free port from the system: the address is the identity of the feed
 * document, so the same one on every run reuses that document, and a new one on every run
 * would leave a feed and its items behind each time.
 */
export function laneFixturePort(port) {
  return fixturePortFor(laneName(), port)
}

/**
 * The Mailpit SMTP port THIS WORKTREE owns, derived from its directory.
 *
 * The dev server sends through it, so it is the value `SMTP_PORT` takes when
 * starting a lane's server. Deliberately blind to the environment, like
 * `lanePort()`: it answers "which mailbox is this lane's", not "which mailbox was
 * someone told to use".
 */
export function laneSmtpPort() {
  return mailpitSmtpPortFor(laneName())
}

/** The Mailpit web port THIS WORKTREE owns, derived from its directory. */
export function laneMailpitPort() {
  return mailpitWebPortFor(laneName())
}

/**
 * The database THIS WORKTREE owns, derived from its directory.
 *
 * The env-blind sibling of `lanePort()`, `laneSmtpPort()` and `laneMailpitPort()`,
 * and it exists so a caller that wants the derived answer does not have to pass a
 * fake empty environment to get past the all-or-none rule. That idiom worked and
 * had to be decoded by every reader.
 */
export function laneMongoUrl() {
  return rawMongoUrl({ env: {} })
}

/**
 * The port THIS WORKTREE serves, derived from its directory and nothing else.
 *
 * Deliberately blind to `BASE_URL`, unlike `appPort()` below. This is the answer
 * the dev server binds, and a server that took its port from an environment
 * variable could be pointed at another lane's port while writing to this lane's
 * database, which is the pairing failure with the two halves swapped.
 */
export function lanePort() {
  return appPortFor(laneName())
}

/**
 * The origin THIS WORKTREE serves, derived from its directory and nothing else.
 *
 * The env-blind sibling of `baseUrl()`, in the same relation `lanePort()` has to
 * `appPort()`. It exists because the app itself needs its own origin as a string:
 * Better Auth compares a request's `Origin` header against its configured
 * `baseURL`, and a lane whose server took the fallback in `src/lib/auth.ts` was
 * told it lived on 3000 while serving on its own port, so every passkey route
 * answered `403 INVALID_ORIGIN`. `pnpm dev` fills `APP_URL` from here.
 *
 * `localhost` rather than `127.0.0.1`, for the reason `baseUrl()` gives: the dev
 * server binds IPv6 first here, so the numeric address refuses the connection.
 */
export function laneBaseUrl() {
  return `http://localhost:${lanePort()}`
}

/**
 * The port an operator asked for on the command line, or undefined.
 *
 * ⚠ READ FROM `process.argv`, NOT FROM VITE'S MERGED CONFIG, and the difference is
 * whether `pnpm dev` starts at all in a lane.
 *
 * The first version of the dev-server guard compared `userConfig.server?.port`
 * inside a plugin `config()` hook, reasoning that a value there could only have come
 * from the operator. It could not: Vite passes each plugin the config accumulated
 * from the plugins BEFORE it, and one of this project's upstream plugins injects
 * `server.port: 3000` of its own. So every worktree read as "asked for 3000",
 * disagreed with its derived port, and refused to boot. The guard against a wrong
 * port had become a guard against any port.
 *
 * The command line is the only place that answers the question actually being
 * asked, which is whether a PERSON named a port. Both spellings Vite accepts are
 * read, and a flag with no number is ignored rather than read as NaN.
 */
export function portFlagFrom(argv = process.argv) {
  const args = argv.slice(2)
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--port' || arg === '-p') {
      const next = args[i + 1]
      if (next !== undefined && /^\d+$/.test(next)) return Number(next)
      continue
    }
    const inline = /^(?:--port|-p)=(\d+)$/.exec(arg)
    if (inline) return Number(inline[1])
  }
  return undefined
}

/** The port `baseUrl()` resolves to, as a number. */
export function appPort({ env = process.env } = {}) {
  return portOf(baseUrl({ env }))
}

// --- who is on the port ------------------------------------------------------

/**
 * The pid listening on a TCP port, or null.
 *
 * `lsof` rather than a bind attempt. A bind attempt answers "busy", which is the
 * useless half of the question: the port is SUPPOSED to be busy when this lane's
 * own dev server is running. The question is whose.
 *
 * An unavailable or unhappy `lsof` returns null, and a null makes the caller say
 * "something is on the port and I cannot say what". That is honest. Treating
 * "cannot tell" as "it is mine" is how a foreign server gets graded.
 */
export function portListenerPid(port) {
  try {
    const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const pid = out.split('\n').map((l) => l.trim()).filter(Boolean)[0]
    return pid ? Number(pid) : null
  } catch {
    return null
  }
}

/** The working directory of a pid, or null when it cannot be read. */
function processCwd(pid) {
  try {
    const out = execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const line = out.split('\n').find((l) => l.startsWith('n'))
    return line ? line.slice(1) : null
  } catch {
    return null
  }
}

/** Is `dir` this worktree, or inside it? */
function insideLane(dir, root) {
  if (!dir || !root) return false
  const a = resolve(dir)
  const b = resolve(root)
  return a === b || a.startsWith(b + sep)
}

/**
 * The lane a directory belongs to, or null.
 *
 * The occupant of a port is reported by LANE and not merely by path, because the
 * lane name is what a developer acts on: it is the worktree they stop, and it is
 * the same string that names that lane's database. A directory below a worktree
 * root resolves to the same lane, so the occupant's `cwd` need not be its root.
 */
export function laneOf(dir) {
  try {
    const worktree = findWorktree(dir)
    return worktree ? resolveDatabaseName(worktree) : null
  } catch {
    // An unusable directory name, or a main worktree of some other project.
    // Neither is this lane, and neither has a name worth printing.
    return null
  }
}

/**
 * Who holds this lane's app port: `{ state, pid, cwd, lane }`.
 *
 * `state` is `'free'`, `'lane'` (this worktree's own server), `'foreign'` (another
 * checkout's), or `'unknown'` (something listens and `lsof` could not say whose).
 * `lane` names the foreign occupant when it is itself a checkout, and is null when
 * it is not one or cannot be read.
 */
export function portHolder(port, { root = laneRoot() } = {}) {
  const pid = portListenerPid(port)
  if (pid === null) return { state: 'free', pid: null, cwd: null, lane: null }
  const cwd = processCwd(pid)
  if (!cwd) return { state: 'unknown', pid, cwd: null, lane: null }
  if (insideLane(cwd, root)) return { state: 'lane', pid, cwd, lane: laneOf(cwd) }
  return { state: 'foreign', pid, cwd, lane: laneOf(cwd) }
}

/** How to refer to a port's occupant in a refusal, best available detail first. */
export function describeHolder(holder) {
  if (holder.lane) return `lane ${holder.lane} (${holder.cwd})`
  if (holder.cwd) return `the checkout at ${holder.cwd}`
  return `pid ${holder.pid}`
}

/**
 * Refuse to bind this lane's port when someone else's checkout already holds it.
 *
 * Called at DEV SERVER START, where it is the only check available: there is no
 * server yet to prove anything through, and Vite's own answer to a busy port is to
 * pick a different one, which silently pairs a wrong port with a derived database.
 */
export function assertPortFree({ port = lanePort() } = {}) {
  const holder = portHolder(port)
  if (holder.state === 'free' || holder.state === 'lane') return port
  throw new Error(
    `port ${port} belongs to this lane (${laneName()}) but ${describeHolder(holder)} is already ` +
      'listening on it. ' +
      'Stop that server, or rename this worktree so it derives a different port. This resolver ' +
      'will not move to the next free port, because two processes in one lane must compute the ' +
      'same port.',
  )
}

// --- who owns the mailbox ----------------------------------------------------

/** The pnpm script that starts this lane's Mailpit, named in every refusal. */
const MAIL_UP = 'pnpm mail:up'

/**
 * The container names Docker publishes a host port from, or null when Docker
 * cannot be asked.
 *
 * NULL IS NOT AN EMPTY LIST, and the difference is the whole point. An empty list
 * means Docker answered and nothing it manages holds the port, which is a real
 * finding: something outside compose is on it. Null means the question could not be
 * put, and a guard that treats "cannot tell" as "it is mine" is the warning this
 * epic exists to replace.
 */
export function containersPublishing(port) {
  try {
    const out = execFileSync('docker', ['ps', '--filter', `publish=${port}`, '--format', '{{.Names}}'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return out.split('\n').map((l) => l.trim()).filter(Boolean)
  } catch {
    // Docker absent, Docker daemon stopped, or the CLI refused. All three mean
    // the same thing to a caller: this check cannot be completed.
    return null
  }
}

/**
 * Prove the Mailpit answering this lane's `MAILPIT_URL` belongs to this lane.
 *
 * WHY THE CONTAINER NAME AND NOT A MAIL ROUND TRIP. Sending a probe message
 * through the app needs a working app AND a working mailer in order to check a
 * mail server, so one broken part hides the other. It also puts a message into the
 * very mailbox the gates are about to search. The container name is a fact Docker
 * already holds, and it carries the lane because the lane runs compose under its
 * own project name.
 *
 * WHY ANSWERING IS NOT THE CHECK. Before this, one Mailpit on 1025 and 8025 served
 * every worktree, so two lanes running at once shared a mailbox and a gate in one
 * could match a magic link the other created. Every one of those requests
 * succeeded. A reachable port proves something is listening, never whose.
 *
 * EVERY UNANSWERABLE CASE IS A STARTUP ERROR, never a warning: Docker stopped, a
 * Mailpit started by hand outside compose, or a neighbouring lane's container on
 * this port. Each message names the container this lane needs and the command that
 * starts it.
 *
 * ⚠ THE EXPECTED CONTAINER COMES FROM THE WORKTREE, EVEN WHEN `MAILPIT_URL` IS
 * EXPLICIT, and that is deliberate rather than an oversight of the all-or-none
 * rule. Those are two different questions. The all-or-none rule governs three
 * STRINGS and says only that they must name one install, which is why an explicit
 * `MONGODB_URL` may name `riverbed-ci`, a database no directory can produce. This
 * asks whose CONTAINER is on the port, and the issue words it as "prove the Mailpit
 * container belongs to MY LANE" — my lane being the worktree I am standing in. A
 * checkout is the only lane identity there is; no variable names one, and inventing
 * one would be the second source of truth this module exists to remove.
 */
function assertMailpitBelongsToLane({ env = process.env } = {}) {
  const url = mailpitUrl({ env })
  const port = mailpitPort({ env })
  const lane = laneName()
  const want = mailpitContainerFor(lane)

  const names = containersPublishing(port)
  if (names === null) {
    throw new Error(
      `cannot ask Docker which container publishes port ${port}, so ${url} cannot be shown to ` +
        `belong to lane ${lane}. Start Docker, then start this lane's Mailpit (${want}) with ` +
        `${MAIL_UP}.`,
    )
  }
  if (names.length === 0) {
    throw new Error(
      `no Docker container publishes port ${port}, which ${url} names. A Mailpit started outside ` +
        `compose cannot be shown to belong to lane ${lane}, because it carries no lane in its ` +
        `name. Start this lane's Mailpit (${want}) with ${MAIL_UP}.`,
    )
  }
  if (!names.includes(want)) {
    throw new Error(
      `port ${port} is published by ${names.join(', ')}, but lane ${lane} needs ${want}.\n` +
        `  mailbox: ${url}\n` +
        `  lane:    ${lane}\n` +
        `Set ${listVars()} to one lane, or unset all three and start this lane's Mailpit with ` +
        `${MAIL_UP}.`,
    )
  }
  return { url, port, container: want }
}

// --- the live proof ----------------------------------------------------------

const ADMIN = () => ({
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
})

/**
 * Prove the server at `base` writes to the database at `mongo`.
 *
 * GENERALISED FROM `gate-post-limit.mjs`, which is the only script that ever had
 * this check and the only one that survived the incident. Nothing a server exposes
 * says which database it uses, and adding a field to `/api/health` would publish
 * the install's identity to every stranger in production. So the proof is a write:
 * post a structurally valid, EMPTY OPML through the server, then read the
 * `opml-imports` document the server created back out of the Mongo connection this
 * process holds. If it is there, the two are the same install.
 *
 * ON FAILURE IT DOES NOT DELETE. The document is not in that server's database, so
 * there is nothing of the server's to clean up, and a delete against the wrong
 * database is the exact class of write this module exists to prevent.
 */
async function proveServerPairsWithDatabase({ base, mongo }) {
  const health = await fetch(`${base}/api/health`)
    .then((r) => r.text())
    .catch(() => null)
  if (health === null) {
    throw new Error(
      `nothing is serving ${base}. Start this lane's dev server, or set ${listVars()} ` +
        'to a lane that is running.',
    )
  }

  const { MongoClient, ObjectId } = await import('mongodb')
  const client = new MongoClient(mongo)
  try {
    await client.connect()
  } catch (err) {
    // REDACTED, and this is the one error path that would otherwise leak. A
    // driver error quotes the connection string it failed on, password and all,
    // and this message goes straight into a CI log.
    throw new Error(`cannot reach the database at ${redact(mongo)}: ${redact(err.message)}`)
  }
  try {
    const token = await adminToken(base)
    if (!token) {
      throw new Error(
        `cannot authenticate against ${base}, so the server cannot be paired with ` +
          `${redact(mongo)}. Set ADMIN_EMAIL and ADMIN_PASSWORD, or seed the admin user.`,
      )
    }

    const res = await fetch(`${base}/app-feeds/import-opml`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `JWT ${token}` },
      body: JSON.stringify({ opml: PROBE_OPML }),
    })
    const importId = await res
      .json()
      .then((j) => j?.importId)
      .catch(() => null)

    const imports = client.db().collection('opml-imports')
    const seen = importId ? await imports.findOne({ _id: new ObjectId(String(importId)) }) : null
    if (!seen) {
      throw new Error(
        `${base} does not write to ${redact(mongo)}: ${describeMismatch(base)}\n` +
          `  server:   ${base}\n` +
          `  database: ${redact(mongo)}\n` +
          `Set ${listVars()} to the same install, or unset all three and let this ` +
          'worktree derive them.',
      )
    }
    // LET THE PROBE'S OWN JOB FINISH BEFORE CLEANING UP, and clean the job row
    // as well as the document. Both halves are load-bearing:
    //
    //   * The import route fires `runByID` immediately, and Payload's
    //     `deleteJobOnComplete` defaults to true, so the `payload-jobs` row
    //     appears and then VANISHES a moment later. `gate-opml.mjs` counts that
    //     collection either side of a rejected upload and asserts the count did
    //     not move, so a probe job still in flight when that gate starts makes a
    //     correct product report a failure.
    //   * Deleting the import document while its job is still running would fail
    //     the job on a document that is gone, which is noise this probe has no
    //     business creating.
    //
    // A job that ERRORS keeps its row, so the wait is bounded and the delete
    // afterwards is unconditional.
    const jobs = client.db().collection('payload-jobs')
    const belongsToProbe = { 'input.importId': String(importId) }
    for (let i = 0; i < 60; i++) {
      if ((await jobs.countDocuments(belongsToProbe)) === 0) break
      await new Promise((r) => setTimeout(r, 100))
    }
    await jobs.deleteMany(belongsToProbe)
    // Only on success. See the docblock.
    await imports.deleteOne({ _id: new ObjectId(String(importId)) })
  } finally {
    await client.close()
  }
}

/** A minimal OPML the import route accepts and which subscribes to nothing. */
const PROBE_OPML =
  '<?xml version="1.0"?><opml version="1.0"><head><title>lane pairing probe</title></head><body></body></opml>'

/**
 * Log in as the gates' admin, registering it when the database has no user yet.
 *
 * The bootstrap is what `gate-post-limit.mjs` and `access-matrix.mjs` already do,
 * and it is what lets this proof run against a fresh CI database.
 */
async function adminToken(base) {
  const creds = ADMIN()
  const login = async () => {
    const res = await fetch(`${base}/api/users/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(creds),
    })
    return res
      .json()
      .then((j) => j?.token ?? null)
      .catch(() => null)
  }

  const first = await login()
  if (first) return first

  const registered = await fetch(`${base}/api/users/first-register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...creds, name: 'Matrix Admin' }),
  })
    .then((r) => r.json())
    .then((j) => j?.token ?? null)
    .catch(() => null)

  return registered ?? (await login())
}

/**
 * The best available sentence about WHO is on the port, for a failed proof.
 *
 * A mismatch and a foreign server look identical from the outside, and the useful
 * half is the occupant's directory. This is where the port-holder check earns its
 * cost: it runs once, on a failure, rather than once per process.
 */
function describeMismatch(base) {
  let port = null
  try {
    port = Number(new URL(base).port)
  } catch {
    return 'they are different installs.'
  }
  if (!port) return 'they are different installs.'
  const holder = portHolder(port)
  if (holder.state === 'free') return 'they are different installs.'
  return `port ${port} is served by ${describeHolder(holder)}.`
}

// --- the entry point every script uses ---------------------------------------

/**
 * Resolve this lane, and refuse when its parts disagree.
 *
 * `server: true` and `mail: true` are DECLARATIONS, written at each call site
 * rather than inferred. Inference cannot see a `BASE_URL` read inside a helper, and
 * a declaration is greppable, so `lane.test.mjs` can check every script has one. A
 * script that needs no server does not pay for the live pairing probe, and a script
 * that reads no mail does not pay for the Docker check.
 *
 * THE MAIL CHECK RUNS FIRST because it is local and cheap: a script pointed at the
 * wrong lane's mailbox fails in milliseconds rather than after a round trip through
 * the app and the database.
 *
 * EVERY PROCESS PROVES INDEPENDENTLY. The reader suite spawns ~74 members as
 * separate processes and each one repeats this. A proof token passed down from the
 * suite was rejected: it would be a second source of truth about the lane, and two
 * sources of truth disagreeing is the whole reason this module exists.
 */
export async function requireLane({ server = false, mail = false, env = process.env } = {}) {
  assertLaneEnv({ env })
  const base = baseUrl({ env })
  const mongo = mongoUrl({ env })
  const mailpit = mailpitUrl({ env })

  if (mail) await refuseOn(() => assertMailpitBelongsToLane({ env }))
  if (server) await refuseOn(() => proveServerPairsWithDatabase({ base, mongo }))

  return { base, mongo, mailpit, port: appPort({ env }), name: laneName() }
}

/**
 * Run one proof, and turn a failure into a labelled refusal and a non-zero exit.
 *
 * ONE COPY, so a third declaration cannot arrive with a message that reads
 * slightly differently from the other two. `gate-lane-mismatch.mjs` asserts on the
 * literal `REFUSING TO START` label, and a stack trace where a refusal belongs is
 * the failure mode this module was written to replace.
 */
async function refuseOn(proof) {
  try {
    await proof()
  } catch (err) {
    console.error(`lane: REFUSING TO START — ${err.message}`)
    process.exit(1)
  }
}
