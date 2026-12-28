// The browser gates for pages that are neither `/reader` nor `/demo`: the public site
// and the admin panel (`pnpm gate:site`). The list is in `lib/gate-suites.mjs`.
//
// Not in CI, because CI installs no browser. `gate-video-embed.mjs` also needs ffprobe.
// The public pages must exist first:
//   node scripts/seed-marketing-copy.mjs
//
// Flags: `--list` prints the members. Env: GATE_ONLY=<part of a name>.
import { SITE_GATES, runMembers } from './lib/gate-suites.mjs'
import { requireLane } from './lib/lane.mjs'

if (!process.argv.includes('--list')) await requireLane({ server: true })
runMembers({ command: 'gate:site', members: SITE_GATES })
