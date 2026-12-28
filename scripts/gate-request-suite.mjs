// The gates that need a server, Mongo and Mailpit but no browser (`pnpm gate:request`).
// CI runs them on every pull request. The list is in `lib/gate-suites.mjs`.
//
// The server needs `ALLOW_LOOPBACK_FETCH=1` and a CRON_SECRET, and this process needs
// the same CRON_SECRET. The public pages must exist first:
//   node scripts/seed-marketing-copy.mjs
//
// Flags: `--list` prints the members, `--shard=1/3` runs a third of them.
// Env: GATE_ONLY=<part of a name> runs the members that match.
import { REQUEST_GATES, runMembers } from './lib/gate-suites.mjs'
import { requireLane } from './lib/lane.mjs'

if (!process.argv.includes('--list')) await requireLane({ server: true })
runMembers({ command: 'gate:request', members: REQUEST_GATES })
