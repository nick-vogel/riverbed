// Resolve the SMTP port this process sends through. FAILS CLOSED: throws when
// `SMTP_PORT` is missing, empty or not a TCP port, rather than guessing.
//
// WHY GUESSING IS UNSAFE (RVBD-64, and RVBD-70 in a second place). `mailer.ts`
// used to read `Number(process.env.SMTP_PORT || 1025)`, and 1025 is the address
// of the MAIN CHECKOUT's Mailpit SMTP port (`docker-compose.dev.yml` binds it
// there). A lane worktree with no `.env` is the NORMAL state of a fresh
// worktree, so starting a lane's dev server without that variable did not fail:
// it posted every magic link into the main checkout's mailbox while that lane's
// gates read its own Mailpit and found nothing. The guessed value was reachable
// and working, which is exactly what made it quiet. RVBD-63 split the mailbox
// for READING and could not see this, because its guard inspects the port the
// gates read and never the port the app writes to.
//
// Deriving a per-worktree port here is not the right fix, for the same reason
// `mongoUrl.ts` gives: the app is long-lived and user-facing, so a silently
// derived mail target is just a quieter version of the same bug, and the epic's
// spec has the running app refuse to learn its lane. The lane's port is supplied
// by the `pnpm dev` launcher (`scripts/dev.mjs`), which is an ancestor process
// and therefore propagates; `vite.config.ts` is not, and that false start is
// recorded at the exact spot where it was tried.
// The parameter is the narrow shape this function reads, NOT `NodeJS.ProcessEnv`.
// That type is augmented in this project with several REQUIRED keys, so a caller
// passing a one-key object to test the refusal cannot type-check against it.
export const resolveSmtpPort = (env: { SMTP_PORT?: string } = process.env): number => {
  const raw = env.SMTP_PORT
  const port = Number(raw)
  if (!raw || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `SMTP_PORT is ${raw ? `'${raw}', which is not a TCP port` : 'unset or empty'}. ` +
        'Set it to the mailbox this process sends to, e.g.:\n' +
        '  SMTP_PORT=465 (production, which is also what selects implicit TLS)\n' +
        "  pnpm dev (a lane's launcher fills in that lane's Mailpit port)\n" +
        "  pnpm lane (prints this worktree's ports for any other launcher)\n" +
        'A worktree with no .env has no default: guessing one previously posted a ' +
        "lane's magic links into the main checkout's mailbox.",
    )
  }
  return port
}
