// The pieces of the `pnpm dev` launcher, separated from the spawn so they can be
// tested without starting a server.
//
// WHY `pnpm dev` IS A LAUNCHER AT ALL (RVBD-64). A lane's dev server must send
// mail to that lane's Mailpit. `src/lib/mailer.ts` now refuses an unset
// `SMTP_PORT` rather than guessing 1025, which is the main checkout's mailbox, so
// something has to supply this lane's port. That something cannot be
// `vite.config.ts`: nitro's dev server evaluates the mailer in a SEPARATE process
// that does not see a `process.env` write made in the config, measured by logging
// from both sides in one run. An ANCESTOR process does propagate, and a launcher
// is the only ancestor there is.
//
// The launcher fills the port in and never overrules one: CI names 1025 and
// production names 465, and an operator who said which mailbox they meant is
// answering the question this file exists to stop being answered by accident.
//
// `APP_URL` IS HERE FOR THE SAME REASON, ONE SERVICE OVER. Better Auth validates a
// request's `Origin` header against the `baseURL` it was configured with, and
// `src/lib/auth.ts` falls back to `http://localhost:3000` when `APP_URL` names
// nothing. That fallback is right in production and wrong in every lane: a lane
// serves on its own derived port, so the origin the browser sends never matches the
// origin the library was told about, and the passkey routes answer
// `403 {"message":"Invalid origin","code":"INVALID_ORIGIN"}`. Measured:
// `gate-d-passkey.mjs` failed on `POST /auth/passkey/verify-registration` and passed
// all 13 assertions once the server was started with this lane's `APP_URL`.
import { join } from 'node:path'

import { laneBaseUrl, laneMongoUrl, laneSmtpPort } from './lane.mjs'

const QUIET = '--disable-warning=ExperimentalWarning'

/**
 * The environment the Vite child gets: this lane's mail port, its own origin and
 * its own database, each filled in only when none was named.
 *
 * Returns a copy. Mutating the caller's environment would make the fill-in
 * invisible to anyone reading the launcher, and this is the value the whole
 * ticket turns on.
 */
export function devEnv({ env = process.env } = {}) {
  const next = { ...env }
  // Empty counts as unset: a `.env` line with nothing after the `=` produces an
  // empty string, and `Number('')` is 0, so an unchecked read makes it a port.
  if (!next.SMTP_PORT) next.SMTP_PORT = String(laneSmtpPort())
  // Same rule, same reason, for the origin Better Auth checks against. Empty is
  // unset here too, and a named value stands: production names the real host, and
  // an operator who said which origin they meant has answered the question.
  if (!next.APP_URL) next.APP_URL = laneBaseUrl()
  // The database, for the same reason again (eng-pipeline#51). `pnpm dev` runs
  // through `scripts/with-env.mjs`, whose one local env file reaches every
  // worktree (eng-pipeline#53), so it must never name the database: a set `MONGODB_URL` beats
  // the derived per-worktree name and would aim every lane at one database. The
  // app refuses an unset one (`src/lib/mongoUrl.ts`), so this is where this
  // worktree's own database is named. A named Postgres connection string is the
  // documented escape route, and `chooseDbAdapter()` prefers Mongo whenever it is
  // set, so filling it in there would quietly close that route.
  if (!next.MONGODB_URL && !next.POSTGRES_URL && !next.DATABASE_URL) {
    next.MONGODB_URL = laneMongoUrl()
  }
  // `cross-env NODE_OPTIONS=...` was the whole of `pnpm dev` before this file.
  const options = next.NODE_OPTIONS ?? ''
  if (!options.includes(QUIET)) next.NODE_OPTIONS = options ? `${options} ${QUIET}` : QUIET
  return next
}

/**
 * The arguments handed to Vite: `dev`, then everything the operator typed.
 *
 * ⚠ THE `--port` REFUSAL DEPENDS ON THE PASS-THROUGH. `portFlagFrom()` reads the
 * flag from the Vite process's own `process.argv`, so a launcher that swallowed
 * its arguments would turn that startup error into silence and quietly serve the
 * lane's port instead of the one that was asked for.
 */
export function viteArgs(argv = process.argv) {
  return ['dev', ...argv.slice(2)]
}

/**
 * Vite's own entry file, spawned as JS under this node.
 *
 * Not the `.bin` shim: on Windows that is a `.cmd`, which puts a shell between
 * the launcher and Vite, and the environment this launcher exists to set has to
 * reach the child intact.
 */
export function viteEntry(root) {
  return join(root, 'node_modules', 'vite', 'bin', 'vite.js')
}
