// Gate: the lane guard REFUSES when the app server, the mailbox and the database
// name different lanes, and it says which of them disagree.
//
// WHY THIS GATE EXISTS, AND WHY IT IS THE ONE PROCESS-LEVEL TEST OF THIS FEATURE.
//
// A guard that has never failed has not been shown to work. `lib/lane.mjs` is
// unit-tested for its derivation and its all-or-none rule, but the failure this
// whole feature exists to close was never a wrong FUNCTION — it was wrong WIRING:
// a script that read `BASE_URL` from one place and `MONGODB_URL` from another, a
// dev server that answered on the right port while writing somewhere else, and a
// Mailpit that answered every lane at once. No unit test sees that, because every
// part is individually correct.
//
// So this gate breaks the lane ON PURPOSE, at the level the incident happened —
// a real script, spawned as a real process, with a real environment — and asserts
// it exits non-zero and names the conflict.
//
// THE POSITIVE CONTROL COMES FIRST. Every assertion below is about a script
// FAILING, and a script that is broken for any unrelated reason fails too. So this
// gate opens by proving, through the same live checks the guard uses, that THIS
// environment's server and database really are paired and that its mailbox really
// is this lane's container. If that proof cannot pass, the gate refuses rather than
// reporting that its refusals worked.
//
// Browserless, and it seeds nothing, so it runs in CI on every pull request beside
// the two gates already there. It needs the dev server, Mongo and Mailpit, all
// three of which CI already has up by the time it runs.
import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { mailpitContainerFor, requireLane, redact } from './lib/lane.mjs'
import { REPO_ROOT, runFromRepoRoot } from './lib/repo-root.mjs'

runFromRepoRoot()

// The script the mismatch is aimed at. A REAL one, deliberately: the wiring is
// what failed, so a purpose-built stub would test the wrong thing. This one is
// chosen because it declares BOTH `server: true` and `mail: true` and imports
// nothing heavy, so a refusal costs a process start and nothing else.
const TARGET = join(REPO_ROOT, 'scripts', 'gate-b-flag.mjs')

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

// --- positive control --------------------------------------------------------

const lane = await requireLane({ server: true, mail: true })
console.log(
  `gate-lane-mismatch: lane ${lane.name} — ${lane.base} is paired with ${redact(lane.mongo)}, ` +
    `mailbox ${lane.mailpit} is ${mailpitContainerFor(lane.name)}`,
)

// --- the harness -------------------------------------------------------------

/**
 * Run the target with an environment built from scratch.
 *
 * `env` REPLACES the inherited one rather than extending it, apart from the few
 * variables node itself needs. An inherited `MONGODB_URL` would quietly repair the
 * very mismatch each case is constructing, and the case would then pass for the
 * wrong reason.
 */
const run = (env) => {
  const res = spawnSync('node', [TARGET], {
    encoding: 'utf8',
    cwd: REPO_ROOT,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_OPTIONS: '', ...env },
  })
  return { status: res.status, output: `${res.stdout ?? ''}${res.stderr ?? ''}` }
}

// --- all or none -------------------------------------------------------------

/** The three values, complete and mutually paired. Every case below breaks one. */
const WHOLE = { BASE_URL: lane.base, MAILPIT_URL: lane.mailpit, MONGODB_URL: lane.mongo }

{
  const { status, output } = run({ MONGODB_URL: lane.mongo })
  assert(status !== 0, `naming the database alone refuses (exit ${status})`)
  assert(/part set/.test(output), 'the refusal says the lane environment is part set')
  assert(/BASE_URL/.test(output), 'the refusal names the variables that are missing')
  assert(/MAILPIT_URL/.test(output), 'the refusal names the mailbox among them')
}

{
  const { status, output } = run({ BASE_URL: lane.base })
  assert(status !== 0, `naming the server alone refuses (exit ${status})`)
  assert(/MONGODB_URL/.test(output), 'the reverse refusal names the other missing variables')
}

// TWO OF THREE IS STILL PART SET, and this is the leg #63 adds. Before the third
// value came under the rule, this environment read as complete: the server and the
// database agreed, and the mailbox quietly defaulted to a Mailpit shared by every
// worktree on the machine.
{
  const { status, output } = run({ BASE_URL: lane.base, MONGODB_URL: lane.mongo })
  assert(status !== 0, `a paired server and database with no mailbox refuses (exit ${status})`)
  assert(/part set/.test(output), 'the refusal says the lane environment is part set')
  assert(/MAILPIT_URL/.test(output), 'the refusal names the mailbox as the missing value')
}

// --- the deliberate mismatch -------------------------------------------------
//
// Both values are set, both are individually valid, and both point at a real
// service. Only the PAIR is wrong, which is exactly the shape of the incident:
// nothing a string comparison can see.

{
  const other = new URL(lane.mongo)
  other.pathname = `/${lane.name}-not-this-lane`
  const { status, output } = run({ ...WHOLE, MONGODB_URL: other.toString() })

  assert(status !== 0, `a server and a database from different lanes refuse (exit ${status})`)
  assert(
    output.includes(lane.base) && output.includes(`${lane.name}-not-this-lane`),
    'the refusal names BOTH conflicting values, so it can be acted on',
  )
  assert(
    /REFUSING TO START/.test(output),
    'the refusal is labelled as a refusal rather than a stack trace',
  )
}

// --- a refusal never prints a password ---------------------------------------
//
// `MONGODB_URL` routinely carries one, and this message goes into a CI log. The
// database below is unreachable on purpose (port 1 refuses), because the driver's
// own connection error is the message that quotes the connection string verbatim.

{
  const secret = 's3cr3t-lane-probe'
  const { status, output } = run({
    ...WHOLE,
    MONGODB_URL: `mongodb://prober:${secret}@127.0.0.1:1/${lane.name}?serverSelectionTimeoutMS=1500`,
  })
  assert(status !== 0, `an unreachable database refuses (exit ${status})`)
  assert(!output.includes(secret), 'the refusal does not print the password')
  assert(output.includes('127.0.0.1:1'), 'the refusal still names the host it could not reach')
}

// --- a missing server ---------------------------------------------------------

{
  const { status, output } = run({ ...WHOLE, BASE_URL: 'http://127.0.0.1:1' })
  assert(status !== 0, `a server that is not there refuses (exit ${status})`)
  assert(/nothing is serving/.test(output), 'the refusal says nothing is serving that URL')
}

// --- the mailbox belongs to the lane -----------------------------------------
//
// THE POINT OF THIS LEG: a port that ANSWERS is not a port that BELONGS. One
// Mailpit on 8025 served every worktree, so a gate in one lane could match a magic
// link another lane created, and every request in that failure succeeded. So
// ownership is asked of Docker, by container name, and both ways of not owning the
// port are checked: a container that is somebody else's, and no container at all.

const WANT_CONTAINER = mailpitContainerFor(lane.name)

/**
 * A host port published by some container that is NOT this lane's Mailpit.
 *
 * Discovered rather than hardcoded: the gate runs on a laptop with several
 * projects up and in CI with only this compose file, and a fixed port would be
 * right in one and absent in the other. Compose's own Mongo satisfies it
 * everywhere, which is why a null here is a failure and not a skip.
 */
const foreignPublishedPort = () => {
  let rows = ''
  try {
    rows = execFileSync('docker', ['ps', '--format', '{{.Names}} {{.Ports}}'], { encoding: 'utf8' })
  } catch {
    return null
  }
  for (const row of rows.split('\n').filter(Boolean)) {
    const name = row.split(' ')[0]
    if (name === WANT_CONTAINER) continue
    const port = row.match(/:(\d+)->/)?.[1]
    if (port) return { name, port: Number(port) }
  }
  return null
}

{
  const foreign = foreignPublishedPort()
  assert(
    foreign !== null,
    'Docker publishes some other container to point the mailbox at ' +
      '(start it with: docker compose -f docker-compose.dev.yml up -d mongo)',
  )
  if (foreign) {
    const { status, output } = run({ ...WHOLE, MAILPIT_URL: `http://localhost:${foreign.port}` })
    assert(status !== 0, `a mailbox on another container's port refuses (exit ${status})`)
    assert(
      output.includes(foreign.name) && output.includes(WANT_CONTAINER),
      'the refusal names the container that holds the port AND the one this lane needs',
    )
    assert(/REFUSING TO START/.test(output), 'the mailbox refusal is labelled as a refusal')
  }
}

// A Mailpit started by hand, outside compose, carries no lane in its name, so it
// cannot be shown to belong here. Docker knowing nothing about the port is the
// same finding, and port 1 is guaranteed to be one of those.
{
  const { status, output } = run({ ...WHOLE, MAILPIT_URL: 'http://localhost:1' })
  assert(status !== 0, `a mailbox no container publishes refuses (exit ${status})`)
  assert(
    output.includes(WANT_CONTAINER),
    'the refusal names the container this lane needs, so it can be started',
  )
  assert(/pnpm mail:up/.test(output), 'the refusal names the command that starts it')
}

if (failures > 0) {
  console.error(`gate-lane-mismatch: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-lane-mismatch: all assertions passed')
