# Riverbed

RSS reader that saves to your markdown vault. Built for Nick first, productizable second.
The save action captures a URL/title plus a why-line typed at save time; saves land in a
generic outbox API rendered through a per-user markdown template, and bridge clients
(Obsidian companion plugin first) drain the outbox into the user's vault.

Jira project: RVBD
Second brain: /Users/nick/Library/Mobile Documents/iCloud~md~obsidian/Documents/Knowsmore/personal/riverbed

## Stack

- **Payload v4 (`4.0.0-beta.15`) on TanStack Start** — scaffolded
  from `payloadcms/payload-tanstack-demo` (the framework-adapter experiment, PR payloadcms/payload#16139).
  This is EXPERIMENTAL. Fallback, if a blocker is validated: Payload 3 + Next (config ports).
- DB: MongoDB via `mongooseAdapter` (local dev: `docker compose -f docker-compose.dev.yml up -d`
  = mongo on :27019 + Mailpit SMTP :1025 / UI+API :8025 in the MAIN CHECKOUT; a lane gets its own
  Mailpit on its own ports through `pnpm mail:up`, and shares that one Mongo; prod: shared Mongo on
  main-box). `MONGODB_URL` selects Mongo. There is no silent fallback: with no database named
  at all, `src/lib/dbAdapterChoice.ts` throws before `buildConfig` runs. The demo's
  `vercelPostgresAdapter` is still reachable, and only by naming `POSTGRES_URL` or
  `DATABASE_URL` on purpose.
- Auth (planned): passwordless via Better Auth — magic link + email OTP, passkey upgrade.
  No Google OAuth.
- Deploy (planned): Dokploy on main-box; linux/amd64 image → GHCR (`ghcr.io/nlvogel/riverbed`) → deploy webhook.

## Payload v4 gotchas (re-verified 2026-08-12 on `4.0.0-canary.27`, see docs/payload-v4-feedback.md)

- **`payload.config.ts` edits ARE hot-reloaded now.** This was the opposite until
  `4.0.0-canary.27`; the dev server now logs `payload config changed, reloading Payload`. The old
  "restart before concluding your change is broken" rule no longer applies.
- **The admin panel is CSS, not SCSS.** The entry is `@payloadcms/ui/css/app.css`; the
  `scss/app.scss` export is gone and asking for it 500s `/admin`.
- **A stale `src/importMap.js` is a hard boot failure, not a warning.** It breaks the Vite
  dependency scan. Run `pnpm generate:importmap` after any config change that touches a plugin or
  a storage adapter.
- **The queue has a built-in lease.** `jobs.processingLease: { duration, safetyBuffer }` defaults
  to 20 minutes / 30 seconds and heartbeats at a third of the duration. The jobs collection no
  longer has a `processing` field; it has `processingUntil` and `processingToken`.
- **CJS in a TanStack server route still crashes** with `__cjs_module_runner_transform`. Load such
  packages with `createRequire(import.meta.url)`. Not fixed on canary.27.
- `payload@4.0.0-beta.15` requires Node `^24.22.3 || >=26.13.1`.
- Jobs queue works (queue/run + REST `/api/payload-jobs/run` with the CRON_SECRET pattern).
- Full spike evidence: docs/spike-report.md.

## Local environment traps

Extracted from the `reddit-feeds` lane handoff when that lane merged, because both are repo-wide and
a lane handoff dies with its branch. Both were hit for real.

**0. Local values come from the secrets repo through `scripts/with-env.mjs` (eng-pipeline#53).**
The encrypted files are not in this repo. They live in the private `nick-vogel/secrets` repo,
cloned at `~/.config/sops/envs`, as `riverbed/local.env` and `riverbed/prod.env`. The standard is
`~/.claude/docs/secrets.md`; read it before you touch an env file, the wrapper or a push.

- `pnpm dev`, `pnpm test`, `pnpm start`, `pnpm migrate`, both `generate:*` scripts and `pnpm gate`
  run `node scripts/with-env.mjs <profile>`. The order is the SOPS file, then `.env`, then the
  shell. It fails on a name from `.env.example` with no value, and names it. It runs a fixed
  command per profile, so it refuses any other command.
- An agent runs those `pnpm` scripts and never types `sops`: the global deny rules refuse
  `sops decrypt`, `sops edit` and a direct `sops exec-env`. Nick edits the files from the secrets
  repo root with `sops edit riverbed/local.env`.
- The file never holds a per-lane name (`PER_LANE_NAMES` in `scripts/lib/local-env.mjs`), because a
  set value beats the derived one in every lane. `pnpm dev` names this worktree's database, origin
  and mail port itself.
- `pnpm test <file>` runs one test file. A repro that a review keeps in `docs/reviews/<branch>/repro/`
  runs the same way when you name it, so it needs no Vitest config of its own. `pnpm gate <gate> [flags]` runs one
  `scripts/gate-*.mjs` file with its flags. `pnpm gate <gate> <gate> ...` runs several, one after the
  other: a line each with the result, the time and its log file, then a total, and exit 1 when any
  failed. Do not write a loop for this. Start a long list in the background and wait for it to exit,
  rather than sleep for a guessed time. The four suites go through it: `pnpm gate:reader`, `pnpm gate:demo`,
  `pnpm gate:request` (no browser, and CI runs it on every pull request) and `pnpm gate:site`
  (a browser, on the public pages and the admin panel).
- CI holds no age key and no `.env`. It runs `pnpm exec vitest run` and `node scripts/dev.mjs` with
  its own job env. The recipients check runs in the secrets repo, not here.
- `pnpm env:check` reports by name only any name from `.env.example` the source lacks, any per-lane
  name it holds, and any value wrapped in quotes, then confirms `pnpm dev` still names this
  worktree's database and origin.
- Prod values are pushed from the secrets repo root with `pnpm secrets:push riverbed`, a dry run,
  then `--apply`. Nick runs both in his own terminal.

**1. `pnpm generate:types` needs the database named, and naming nothing is a refusal.**
`src/payload.config.ts` calls `chooseDbAdapter()` from `src/lib/dbAdapterChoice.ts` before
`buildConfig`, and that function throws when neither `MONGODB_URL` nor a Postgres connection string
is named. The command exits non-zero and `src/payload-types.ts` is left untouched. It used to build a
Postgres adapter from an undefined connection string instead, which did not fail, and that run
rewrote `id: string` to `id: number` across every collection. Always:

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm generate:types
```

In a worktree, `pnpm lane` prints that worktree's own database.

**2. The dev server needs env vars in a worktree with no `.env`, does NOT take a port, and binds
IPv6-only.** Everything reaches the app through `localhost`, which resolves to `::1`; the equivalent
`127.0.0.1` address refuses the connection. `MONGODB_URL` is not optional here: `src/lib/mongoUrl.ts`
makes `auth.ts`, `feedClaim.ts`, `refreshLimit.ts` and `waitlistLimit.ts` throw rather than fall back
to the main checkout's database when it is unset (RVBD-70), so a worktree with no `.env` refuses to
serve instead of quietly writing into the main checkout's data.

**`SMTP_PORT` IS NO LONGER YOURS TO TYPE, and it is no longer allowed to be missing** (RVBD-64).
`pnpm dev` is a launcher, `scripts/dev.mjs`, which resolves this worktree's Mailpit SMTP port and
sets `SMTP_PORT` in the Vite child before spawning it. A launcher is an ANCESTOR of the process that
evaluates `src/lib/mailer.ts`, which is the one position where the value propagates; a
`process.env` write inside `vite.config.ts` is not, was tried, and was measured not to reach the
mailer. The launcher never overrules a value that was named, so CI keeps 1025 and production keeps
465, and it forwards its arguments, so the `--port` refusal below still fires.

Start the server any OTHER way and `src/lib/mailer.ts` now REFUSES an unset `SMTP_PORT` instead of
falling back to 1025 (`src/lib/smtpPort.ts`). 1025 is the main checkout's Mailpit, so the old
fallback was reachable and working, and it posted a lane's magic links into the main checkout's
mailbox while that lane's gates read its own and found nothing. That is RVBD-70's shape in the mail
path, and it is closed the same way: fail closed, name the variable.

**`APP_URL` IS THE SAME STORY, AND THE LAUNCHER FILLS IT TOO** (found by #111). `src/lib/auth.ts`
falls back to `http://localhost:3000` when `APP_URL` names nothing, and Better Auth validates a
request's `Origin` header against that value. A lane serves on its own derived port, so the fallback
told the library the app lived in the MAIN CHECKOUT while it served here, and every passkey route
answered `403 INVALID_ORIGIN`. `gate-d-passkey.mjs` failed on it for real. `scripts/dev.mjs` now sets
`APP_URL` from `laneBaseUrl()` beside `SMTP_PORT`, and it never overrules a value that was named, so
production keeps the real host. Start the server any OTHER way and the passkey routes refuse again.

Do not guess any of these numbers. Print them, then paste:

```
pnpm lane
```

That prints this worktree's app port, its two Mailpit ports, its database, and the exact `pnpm dev`
command with every value filled in.

**`PORT` IS GONE, AND `--port` NOW REFUSES.** `vite.config.ts` takes the port from
`scripts/lib/lane.mjs`, which derives it from the worktree directory: the main checkout keeps 3000,
and every lane gets its own port in 3001..3199 with nothing to assign by hand. A `--port` that
disagrees with the lane is a startup error rather than a second source of truth about which server is
this lane's. That flag is read from the COMMAND LINE and not from Vite's merged config, because an
upstream plugin injects `server.port: 3000` there and comparing against it once made every lane
refuse to boot.

`ALLOW_LOOPBACK_FETCH=1` is required by any gate whose fixture serves on loopback, since the SSRF
guard refuses it otherwise. Docker must be up. In the MAIN CHECKOUT that is
`docker compose -f docker-compose.dev.yml up -d`, giving Mongo on `:27019` and Mailpit on `:1025` and
`:8025`. In a LANE it is `pnpm mail:up`, which starts only that lane's Mailpit, on that lane's ports,
under a compose project named for the lane; the lane keeps using the main checkout's Mongo, because
the per-lane database name already separates them. `pnpm mail:down` removes it again, and leaving it
running holds two ports another lane may want.

**3. Detach a long-running dev server from the session** (`nohup … &` then `disown`). A
session-owned server is killed mid-suite, and the gates then record mass false failures.

**4. `BASE_URL`, `MAILPIT_URL` and `MONGODB_URL` are ALL OR NONE, `pnpm gate:reader` needs all
three, and a single gate must have none of them.** The three rules point in different directions and
all three are right.

`scripts/lib/lane.mjs` is the single entry point for every lane-scoped value, and it refuses a part
set: naming the database while letting the server derive is the wiring that once wiped a lane's
fixtures and left a stray subscription in a neighbouring project's database. `MAILPIT_URL` came under
the same rule in RVBD-63, because a set of two read as complete while the mailbox quietly fell back
to a Mailpit shared by every worktree on the machine. Set all three, or set none.

A SINGLE GATE should set none of them. It derives all three from the script's own location, which is
correct by construction in every worktree, so an explicit value can only get it wrong:

```
node scripts/gate-folders.mjs
```

The SUITE opens with a prefix-wide destructive purge and refuses to purge a database nobody named, so
it needs the database typed, and therefore the server and the mailbox too. Run it with no variables
once and it prints the exact set for this worktree:

```
pnpm gate:reader
```

A guarded script proves the lane rather than trusting it, and each declaration buys one proof. Any
script that declares `requireLane({ server: true })` writes an empty OPML through the server and reads
the resulting document back out of the connected database before it does anything else, so a server
started with the wrong environment is a startup error rather than a wrong verdict. Any script that
declares `mail: true` asks Docker which container publishes the resolved Mailpit port and compares
that container's name against this lane, because a port that ANSWERS is not a port that BELONGS: one
Mailpit served every worktree, and every cross-lane read succeeded. Docker being unavailable, or a
Mailpit started by hand outside compose, is a refusal naming the container to start, never a warning.
`node scripts/gate-lane-mismatch.mjs` breaks both on purpose and asserts the refusals; it runs in CI
on every pull request.

That proof authenticates as the gates' admin (`matrix-admin@riverbed.test`, overridable with
`ADMIN_EMAIL` and `ADMIN_PASSWORD`), so a database that holds users but not that admin makes every
guarded script refuse until the credentials are named.

**5. Two suite members need analytics env that no worktree has, and two need seeded content.**
`gate-analytics.mjs` asserts `VITE_OPENPANEL_API_URL` is configured, and `gate-optimistic-save.mjs`
needs beacons to fire at all, which `disabled: !clientId` in `src/lib/op.ts` suppresses. A worktree
with no `.env` fails both, so the suite can never go green there. **Point the API URL at a discard
port, never at the real host:** that flag is app-wide and only two of the ~74 members intercept the
`/track` route, so the other members would post test traffic into the production OpenPanel instance
for the length of the run. `http://127.0.0.1:9/api` keeps every assertion meaningful (the gate's
origin check is self-consistent, and no gate asserts the literal host) and nothing leaves the machine.
`gate-analytics.mjs` also DISCOVERS an existing published post rather than creating one, so a fresh
lane needs `node scripts/seed-blog-posts.mjs` and `node scripts/seed-marketing-copy.mjs` first.
`gate-a11y.mjs` needs `node scripts/seed-marketing-copy.mjs` too.

**6. `/demo` carries its OWN copy of the reader's mutation machinery.** `DemoPage.tsx` imports many
modules from `_frontend/reader/`, so a change to one of THOSE propagates and the demo gates must run
for it. But it imports nothing from `reader.tsx` itself and holds its own `mark`, so a mutation
confined to `reader.tsx` leaves every `gate-demo-*` assertion green. **A demo assertion is available
as a regression check and never as a mutation target for `reader.tsx`.**

**7. The reader's pass-through SERVICE WORKER re-issues POSTs from its own thread** and defeats
`page.route` entirely. A gate leg that holds or inspects a request must set `serviceWorkers: 'block'`
on the browser context. Separately, `route.continue()` does not wait for a response, so where an
assertion turns on something having LANDED, listen to `requestfinished` as its own axis.

**8. `docs/review-findings.md` conflicts on every merge and the resolution is ALWAYS the union.** It
is append-only and chronological, so both sides only ever add blocks and the heading sets are
disjoint. Merge it by script, verify every heading from both sides survives, and never resolve it by
hand. Losing a block is the one unacceptable outcome for an audit record.

**9. A construct check over a diff must filter to CHANGED LINES first.** `git diff | grep -F '<term>'`
matches context lines, which are unchanged code the diff prints for orientation, and that has already
produced a false "this moved" report here. Pipe through
`grep -E '^[+-]' | grep -vE '^(\+\+\+|---)'` first.

## Production access

Production Mongo is reachable over Tailscale at `100.77.21.103:27017` and requires auth. The
connection string lives at `~/.config/riverbed/prod-mongo-url`, mode `600`, outside the repo:

```
mongosh "$(cat ~/.config/riverbed/prod-mongo-url)" --quiet --eval '...'
```

**Do not write it as `VAR="$(cat …)" mongosh "$VAR"`.** A variable-assignment prefix does not affect
how the same command line expands that variable, so mongosh receives an empty string and fails
silently.

`ssh main-box` works. Docker there does not: the account is not in the `docker` group and `sudo`
needs a password. Use the Dokploy dashboard instead.

## Monetization ledger

The monetization ledger is an append-only, dated record of monetizable decisions and
ideas. It lives outside this repo, in Nick's vault at `personal/riverbed/monetization-ledger.md`,
because this repo is going public. Whenever a design choice has pricing implications (tiers,
gating, ad surface, self-host posture), tell Nick so the entry lands there. Never write pricing
notes into this repo.

## Feedback discipline

While on v4, every Payload bug/friction found goes into `docs/payload-v4-feedback.md`
immediately: exact versions, minimal repro, expected vs actual, workaround. Entries must be
independently verifiable end-to-end. If we fall back to Payload 3, the blocker gets
validated, written up, and sent to the Payload team — the fallback is a deliverable.

## Conventions

- pnpm. `pnpm install --ignore-workspace` (demo convention, kept).
- Eng pipeline per `~/.claude/skills/eng-pipeline-shared/PIPELINE.md`: spec in `docs/specs/`,
  phase files in `docs/plans/`, each spec gets its own long-lived project branch, one big PR to
  main per branch at the end.

  **⚠ `project/riverbed-v1.5` is ORPHANED. Do not branch from it** (2026-08-03). It is 0 commits
  ahead of `main` and 405 behind. The v1.5 showcase phases A to D actually landed via
  `project/riverbed-reader-v3`'s PR #1, and `main` has since taken the UI overhaul, reader v2 and
  v3, capture-format and the background-poll epic, none of which that branch has. Branching from it
  silently reverts all of it. The remaining v1.5 work branches from `main` as `feat/v1-5-analytics`.

- **No doc-only PRs on this repo.** `pull_request` CI is unconditional and each run bills roughly
  three minutes, and `main` is protected so a direct push is rejected. Spec, plan and handoff
  updates ride the next PR that carries code.
- Lane-scoped values come from `scripts/lib/lane.mjs`, never from an inline default. A script that
  needs the app server declares it with `requireLane({ server: true })`, and a script that reads a
  mailbox adds `mail: true`. Each declaration buys one live proof and a script pays only for what it
  declares. `scripts/lib/lane.test.mjs` fails the build if an inline `BASE_URL` or `MAILPIT_URL`
  default returns, if a script reads mail without declaring it, or if a script reaches past the
  resolver to `mongo-url.mjs`.
- Every collection this app writes is classified in `scripts/lib/collection-taxonomy.mjs`, with
  exactly one reason for what happens to its rows (`cleaned`, `expires`, `self-limiting`,
  `kept-on-purpose`, `hazard`, `restored`). That module also owns the fixture predicates, so the two
  cleanup tools cannot disagree about what a fixture is, and `collection-taxonomy.test.mjs` fails the
  build when a collection appears that nobody has classified. Add a collection, classify it there.
- Server work that goes on after its request (a job, a mail) goes through `trackRunningWork` in
  `src/lib/runningWork.ts`. A server that is told to stop waits only for open requests and for
  what is registered there, then ends itself (`src/lib/cleanExitPlugin.ts`, riverbed#126).
- Every `scripts/gate-*.mjs` file has a home: a suite, a CI step, or `MANUAL_GATES` with the reason
  nothing runs it. The lists are in `scripts/lib/gate-suites.mjs`, and `gate-suites.test.mjs` fails
  the build on a gate with none. A gate in the request suite runs in CI, so it never reads a live site.
- Per-lane services and their teardown are in `docs/lanes/README.md`. A lane that is finished with
  runs `pnpm mail:down`; a Mailpit left running holds two ports another lane may derive.
- Payload types come from generated `src/payload-types.ts` (`pnpm generate:types`).
  Pass `req` + `overrideAccess: false` for user-scoped Local API calls. Admin components
  referenced as strings, never imported.
- **A change in behaviour leaves untrue sentences behind, often in files the diff does not touch.**
  Comments, test titles, gates and docs here describe behaviour in words, and a stale one is the most
  common review finding (38 of the 67 branches with a record under `docs/reviews/`). So:
  - Search `src/`, `scripts/`, `docs/` and `README.md` for the old behaviour by its name, its value and
    the words for it. List the files first (`grep -rlE`) and never cut that list with `head`: a match
    past the cut is one nobody sees. A comment wraps, so search for a word or two and not for a phrase.
  - After the edit, run the same search again. Each line it still finds is one you keep on purpose.
    `docs/reviews/` and `docs/plans/` are records and stay as they are.
  - Read the top comment of each file you changed, and run each unit test file that the search named.
- **Typed lint.** `pnpm lint` runs ESLint with typescript-eslint, type-aware, and CI fails a pull
  request on any finding (the `lint` job in `ci.yml`, which the required `checks` job waits
  for). The rule set is four correctness rules, all `error`: `no-floating-promises`,
  `no-misused-promises`, `await-thenable`, `no-unused-vars` (typed, `^_` exempt). That list is
  for orientation only; the linter enforces it, so a review does not re-check it. The one part
  no tool can check is the **`void` policy**, and a review does check that:
  - The default fix for a floating promise is `await`, or a rejection handler.
  - A `void` prefix is still a valid fire-and-forget idiom (`ignoreVoid: true`), but a NEW
    `void` needs a same-line comment (or a comment on the line directly above, when the line
    would exceed the column width) giving the reason the result is not awaited. Typing `void`
    in front of a real bug is not a fix.
  - An `eslint-disable` directive of any form needs a reason on the directive's own line too.
    One policy covers both escape hatches, so nobody reaches zero by silencing rather than
    fixing. `reportUnusedDisableDirectives` is `error`, so a stale directive is a finding.
  - The `void` sites that existed at the epic's branch point (nick-vogel/riverbed#71, commit
    22edc00) are exempt. They carry no reason comment and stay as they are. The spec counts
    109 of them; a grep for expression-position `void` at that commit finds 82, and the
    exemption is defined by the commit, not by the number.
  The rule set is guarded by `scripts/lib/eslint-config.test.mjs`, which asks ESLint for the
  resolved config of real paths, so a rule that is quietly deleted or widened fails `pnpm test`.
  Widening the set is a decision with its own finding count, not a config edit.
