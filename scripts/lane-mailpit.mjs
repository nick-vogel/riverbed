// This lane's Mailpit: start it, stop it, or say who is on its port.
//
// WHY A SCRIPT AND NOT A DOCUMENTED `docker compose` LINE.
//
// A lane's Mailpit needs three values that all come from the worktree directory:
// the compose PROJECT name (which is what puts the lane into the container name),
// the host SMTP port, and the host web port. Written out by hand, every one of them
// is a place to type another lane's number, and a Mailpit published on the wrong
// port is exactly the cross-lane mailbox this work exists to remove. So the three
// come from `lib/lane.mjs`, the same resolver that later refuses a container whose
// name does not match.
//
// TEARDOWN IS PART OF THE JOB. A lane that is finished with leaves a container and
// a compose project behind, holding two ports that the next lane hashing to the
// same offset would then be refused.
//
// ⚠ `down` REMOVES THE MAILPIT SERVICE, NOT THE PROJECT, and the difference is the
// main checkout's Mongo. `docker compose down` tears down every service in the
// project, and in the MAIN CHECKOUT the lane name is `riverbed`, which is the same
// project that runs the shared Mongo. So a project-level teardown there would stop
// the database every other lane is using. Naming the service is what keeps this
// command's blast radius equal to what it started.
import { execFileSync } from 'node:child_process'

import {
  containersPublishing,
  laneMailpitPort,
  laneName,
  laneSmtpPort,
  mailpitContainerFor,
} from './lib/lane.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'

runFromRepoRoot()

const lane = laneName()
const web = laneMailpitPort()
const smtp = laneSmtpPort()
const container = mailpitContainerFor(lane)
const action = process.argv[2] ?? 'up'

// `-p` is the load-bearing flag. Without it compose names the project after the
// directory, which is right in the main checkout and right in a supacode lane, and
// wrong the moment a worktree is renamed or nested. Naming it explicitly makes the
// container name and the lane name the SAME string by construction.
const compose = (...args) =>
  execFileSync('docker', ['compose', '-p', lane, '-f', 'docker-compose.dev.yml', ...args], {
    stdio: 'inherit',
    // The ports the compose file interpolates. Derived here, never typed.
    env: { ...process.env, MAILPIT_SMTP_PORT: String(smtp), MAILPIT_WEB_PORT: String(web) },
  })

const status = () => {
  const names = containersPublishing(web)
  if (names === null) return 'Docker could not be asked. Is it running?'
  if (names.length === 0) return `Nothing is published on ${web}.`
  return names.includes(container) ? `${container} is up.` : `${names.join(', ')} holds ${web}.`
}

if (action === 'up') {
  // Mailpit ALONE, never the whole file. Starting every service under a lane
  // project would give the lane its own Mongo, which the spec rules out: the
  // per-lane database name already isolates Mongo, so a second container costs
  // memory and buys nothing.
  compose('up', '-d', 'mailpit')
  console.log(`lane ${lane}: ${container} on smtp ${smtp}, web http://localhost:${web}`)
} else if (action === 'down') {
  // `rm -sf` is stop-then-force-remove of ONE service. See the header for why this
  // is not `compose('down')`.
  compose('rm', '-sf', 'mailpit')
  console.log(`lane ${lane}: ${container} removed`)
} else if (action === 'status') {
  console.log(`lane ${lane}: expects ${container} on smtp ${smtp}, web ${web}. ${status()}`)
} else {
  console.error(`unknown action ${JSON.stringify(action)}. Use up, down or status.`)
  process.exit(1)
}
