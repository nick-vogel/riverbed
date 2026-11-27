// Every value this worktree derives, printed, so no document has to carry a
// placeholder a reader must fill in.
//
// The lane traps in `CLAUDE.md` used to name literal ports, which were correct for
// the main checkout and wrong for every worktree. A reader who substitutes the
// wrong number gets a server on one lane's port writing to another lane's database,
// which is the incident this whole feature closes. So the documentation now says
// "run this", and this prints the answer for whichever worktree it is run from.
import {
  laneMailpitPort,
  laneMongoUrl,
  laneName,
  lanePort,
  laneSmtpPort,
  mailpitContainerFor,
} from './lib/lane.mjs'

const lane = laneName()
const mongo = laneMongoUrl()

console.log(`lane               ${lane}`)
console.log(`app port           ${lanePort()}`)
console.log(`mailpit web port   ${laneMailpitPort()}`)
console.log(`mailpit smtp port  ${laneSmtpPort()}`)
console.log(`mailpit container  ${mailpitContainerFor(lane)}`)
console.log(`database           ${mongo}`)
console.log('')
console.log("Start this lane's Mailpit:")
console.log('  pnpm mail:up')
console.log("Start this lane's server:")
// `SMTP_PORT` IS NO LONGER IN THIS COMMAND, and its absence is the point.
// `pnpm dev` is a launcher (`scripts/dev.mjs`) that fills in this lane's Mailpit
// SMTP port itself, so nobody types a mail port and nobody can mistype one. The
// port is still printed above, for anyone starting the server another way, and
// `src/lib/mailer.ts` refuses an unset one rather than falling back to 1025.
//
// The database and the secrets are not in it either (eng-pipeline#51). `pnpm dev`
// runs through `scripts/with-env.mjs`, which supplies the secrets (#53), and
// the launcher names this lane's database the way it names the mail port. A
// secret typed here would lose to the file: SOPS puts the decrypted values after
// the inherited ones.
console.log('  ALLOW_LOOPBACK_FETCH=1 pnpm dev')
// THE MEASUREMENT INSTRUMENT, FILLED IN HERE FOR THE SAME REASON AS THE SERVER.
// It is the one tool that demands the database be NAMED rather than derived,
// because it runs a prefix-wide purge between gates, and a document that carried
// the database as a placeholder would be asking the reader to type the value this
// file exists to print. `docs/lanes/README.md` says what it measures and why its
// exit status is not a verdict on the product.
console.log("Measure what the gates leave behind in this lane (about an hour, not a suite run):")
console.log(`  MONGODB_URL=${mongo} node scripts/measure-gate-residue.mjs`)
