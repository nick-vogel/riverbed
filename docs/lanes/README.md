# Lane conventions

A lane is a git worktree. Everything a lane needs that another lane must not share is derived from
the worktree's directory name by `scripts/lib/lane.mjs`, and nothing is assigned by hand.

Read this beside the "Local environment traps" section of `CLAUDE.md`, which carries the traps
themselves. This file is the lifecycle: what a lane owns, how to start it, and how to give it back.

## What a lane owns

| Value | Main checkout | A lane | Derived by |
|---|---|---|---|
| Database name | `riverbed` | the directory name | `scripts/lib/mongo-url.mjs` |
| App port | 3000 | 3001..3199 | `lanePort()` |
| Mailpit SMTP port | 1025 | 1026..1224 | `laneSmtpPort()` |
| Mailpit web port | 8025 | 8026..8224 | `laneMailpitPort()` |
| Mailpit container | `riverbed-mailpit-1` | `<lane>-mailpit-1` | `mailpitContainerFor()` |

The three ports are one offset added to three bases, and the offset is a deterministic hash of the
same string that names the database. So a lane's server, its mailbox and its database cannot end up
in different lanes by derivation. Print this worktree's values with:

```
pnpm lane
```

**Mongo is shared; Mailpit is not.** The per-lane database name already separates two lanes inside
one Mongo, so a Mongo container per lane would cost memory and buy nothing. Mailpit had no such
separation: one instance on 1025 and 8025 served every worktree, so a gate in one lane could match a
magic link another lane had created, and every request in that failure succeeded.

## Starting a lane

Three services, in this order.

1. Mongo, once per machine, from the main checkout:
   `docker compose -f docker-compose.dev.yml up -d mongo`
2. This lane's Mailpit: `pnpm mail:up`
3. This lane's dev server: run `pnpm lane` and paste the command it prints.

`pnpm mail:up` runs `docker-compose.dev.yml` under a compose project named for the lane, which is
what puts the lane into the container name. It starts the `mailpit` service alone, never the whole
file, so it cannot give the lane a second Mongo.

`pnpm mail:status` says which container currently holds this lane's Mailpit port, and names the
holder when it is somebody else's.

### The dev server sends to this lane's Mailpit, and nobody types the port

`pnpm dev` is not `vite dev`. It is `scripts/dev.mjs`, a launcher that resolves this worktree's
Mailpit SMTP port, puts it in the Vite child's environment as `SMTP_PORT`, and forwards every
argument it was given.

Two properties make it the whole fix rather than half of one.

- **It fills a port in, and never overrules one.** CI names 1025 and production names 465, and an
  operator who said which mailbox they meant is answering the question the launcher exists to stop
  being answered by accident.
- **Bypassing it fails closed.** `src/lib/mailer.ts` reaches the port through `src/lib/smtpPort.ts`,
  which throws and names the variable rather than falling back to 1025. The old fallback was the main
  checkout's Mailpit: reachable, working, and therefore silent. A lane server started without the
  variable posted every magic link there while that lane's gates read its own mailbox and found
  nothing.

The refusal fires on the FIRST SEND, not at boot, because the transport is built lazily: an
import-time throw would fail anything that merely reaches the mailer in the module graph, a
production build included. So a server with no mail port starts, serves, and then fails the first
sign-in email. That is the trade-off the lazy build buys, and it is why a mail change is not done
until one real sign-in code has been sent.

**Setting the port in `vite.config.ts` was tried and measured not to work.** Nitro's dev server
evaluates the mailer in a SEPARATE process, which does not see a `process.env` write made in the
config: in one run the Vite process held the derived port while the mailer logged `SMTP_PORT
undefined`, and the mail landed in the main checkout's mailbox. An ancestor process does propagate,
which is why the launcher works and that shape does not. The comment at that exact spot in
`vite.config.ts` records it, and a test in `scripts/lib/dev-launch.test.mjs` fails if either the
write or the comment comes back.

## Running the suite in a lane: three variables the refusal does not name

`pnpm gate:reader` prints this lane's `BASE_URL`, `MAILPIT_URL` and `MONGODB_URL` when it refuses to
start, and those three are the ones it checks. Three more are needed and are NOT named by any refusal,
because each belongs to one member rather than to the suite:

- `CRON_SECRET`. `gate-feed-health` exits 1 in half a second without it, saying "the real-poll clear
  cannot be exercised". Measured 2026-09-16: it was the only failing member of an otherwise green
  75-member run, and the cause was the caller's environment rather than the product.
- `VITE_OPENPANEL_API_URL`, pointed at a discard port such as `http://127.0.0.1:9/api`. `gate-analytics`
  asserts it is configured. **Never point it at the real host**: the flag is app-wide and only two
  members intercept the `/track` route, so every other member would post test traffic into the
  production OpenPanel instance for the length of the run.
- `VITE_OPENPANEL_CLIENT_ID`, any non-empty value. `disabled: !clientId` in `src/lib/op.ts` suppresses
  every beacon without it, which `gate-optimistic-save` needs.

## Measuring what the gates leave behind

`scripts/measure-gate-residue.mjs` runs every gate in turn against this lane's database and reports
what survives `purge-gate-residue.mjs --apply`. `docs/gate-residue-measurement.md` is the write-up it
produced, and riverbed#68 was reshaped around it.

**It is a MEASUREMENT INSTRUMENT, not a suite runner.** `pnpm gate:reader` is the suite, it gives a
verdict on the product, and it is the thing to run before a merge. This gives a number, and its exit
status says whether the measurement completed rather than whether the app works. Nothing is wired to
it in CI, and nothing should be.

Run `pnpm lane`. It prints the command for this worktree with the database filled in, beside the
server command. The database is the one value this tool insists on being NAMED, because it runs a
prefix-wide purge between gates and a derived target is still an inferred one.

**It reports three categories rather than one total** (riverbed#154). Real content the cleanup keeps
on purpose, fixture rows a cleanup tool claims and missed, and rows in collections nothing sweeps.
Only the middle category is a defect. One total read as 1,237 rows of leakage for a month, and 194 of
those rows were the defect. `scripts/lib/residue-categories.mjs` holds the rule, and the rule stays
negative: anything no fixture predicate matches is kept.

**Mongo's own `system.*` collections are excluded from the snapshot** (riverbed#155). The database
profiler's output is not a row this application wrote, no cleanup tool should delete it, and the
taxonomy does not classify it, so counting it could only ever inflate the one category a reader is
meant to act on.

**Five gates fail during a measurement run with nothing wrong, and all five pass on an idle machine.**

- `gate-dot` waited 140 real seconds for a dot raised by a 120-second client poll, so it held 20
  seconds of slack. The failing run burned 23.5 seconds more wall clock than a passing one. Since
  riverbed#68 that wait is on the page's own clock, so wall clock no longer counts against it.
- `gate-retirement` failed twice when another Playwright gate had just finished, and passed twice
  when none had.
- `gate-fetch-status` failed in the 2026-09-16 run on a Playwright click that retried and timed out
  inside `saveFirstRow`, and passed on its own immediately afterwards.
- `gate-kick-failure` failed twice at case 7, which allows 20 seconds for a re-raised toast, then
  passed on the third attempt with nothing changed. It also passes in the main checkout, and this
  branch changes neither that gate nor any application source, so the branch is not the cause.
- `gate-analytics` failed in the 2026-09-16 run and once again on its own, then passed on the next
  attempt. The failing leg is the waitlist resubmit, which waits 10 seconds for the already-joined
  state. **The limiter allowance is proven not to be the cause**: the `waitlistLimits` row read
  `count: 1` of the allowed five after the failure, so the cross-run sweep had done its job.

This instrument runs the gates back to back, which is exactly that load. **No settle delay is added
between gates, deliberately.** A delay long enough to matter lengthens an already hour-long run, and
it would hide a real fragility rather than record it. Converting those five gates to a deterministic
wait is its own piece of work, and riverbed#155 filed it as riverbed#163.

The run costs about an hour and holds this lane's Mongo for all of it. Detach it from the session
(`nohup ... &` then `disown`): a session-owned run is killed mid-suite and records mass false
failures. It writes `.measure/residue.json` after every gate, so an interrupted run keeps everything
measured so far. That file is git-excluded, because it names ids in one throwaway database.

## Tearing a lane down

`pnpm mail:down` removes this lane's Mailpit container, and only that service. It is deliberately not
a project-level `docker compose down`: in the main checkout the lane name is `riverbed`, which is the
same compose project that runs the shared Mongo, so a project teardown there would stop the database
every other lane is using.

**Do this when a lane is finished with, before removing the worktree.** A container left running
holds two host ports, and a later lane whose directory name hashes to the same offset would then be
refused rather than quietly sharing them. `/teardown` should run it as part of retiring a worktree.

Removing the worktree without stopping the Mailpit leaves an orphan whose name no longer matches any
checkout. `docker ps` still shows it, and `docker rm -f <name>` removes it.

## Why the guard refuses instead of warning

`requireLane({ server: true })` proves the server writes to the database, by writing through the
server and reading the document back out of the connected Mongo. `requireLane({ mail: true })` asks
Docker which container publishes the resolved Mailpit port and compares its name against the lane.

Both are refusals, not warnings, and Docker being unavailable is one of them: a check that cannot be
completed is not a check that passed. Every message names the container to start and the command
that starts it.

`node scripts/gate-lane-mismatch.mjs` breaks each of these on purpose and asserts the refusal. It
runs in CI on every pull request, because a guard that has never failed has not been shown to work.
