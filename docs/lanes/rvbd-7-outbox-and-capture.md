---
updated: 2026-08-30
lane: rvbd-7-outbox-and-capture
branch: rvbd-7-outbox-and-capture
worktree: ~/Desktop/JavaScript/riverbed-rvbd-7
---

# Lane brief: RVBD-7 outbox and capture

**No `status:` frontmatter on purpose.** That field is machine-read off the handoff and means "the
loop may continue". A lane brief carrying it is a trap. This file is human-only, and it is DELETED
in the PR that merges this lane.

Scope and findings live in `docs/HANDOFF-riverbed-rvbd-7.md`. This file is operational only.

## Why isolation is not optional here

This lane was cut while the main checkout `~/Desktop/JavaScript/riverbed` was running a
dev server on port 3000 and a full `pnpm gate:reader` suite against
`mongodb://localhost:27019/riverbed`. That situation is normal in this repo rather than exceptional,
so treat it as the standing case.

**The suite opens with a prefix-wide destructive purge of its database.** Anything this lane writes
into `riverbed` is not merely a stray row: it is deleted mid-run, and it corrupts the neighbouring
run's results at the same time. Every value below exists to keep the two apart.

## `.lane-env`

Not tracked. It is listed in `.git/info/exclude`, which is shared across worktrees, so it can never
reach a commit and no future lane has to add it again.

```bash
cd ~/Desktop/JavaScript/riverbed-rvbd-7
set -a; source .lane-env; set +a
```

| Variable | Value | Why it cannot be left unset |
|---|---|---|
| `PORT` | `3332` | The main checkout owns 3000. Derived from the worktree directory name, so it is deterministic and collision-resistant. |
| `MONGODB_URL` | `mongodb://127.0.0.1:27019/riverbed-rvbd-7` | Leaving this unset used to write this lane's auth sessions and rate-limit counters into the main checkout's database, silently. The value carries the same DATABASE NAME that `scripts/lib/mongo-url.mjs` derives here, so the app and the gates address ONE database. Only the name matches: the script derives a `localhost` host and this sets `127.0.0.1`, for the reason given under the table. RVBD-70 (`src/lib/mongoUrl.ts`, merged to `main` in #55) now makes the app throw rather than fall back, so an unset value fails loudly instead of quietly. |
| `BASE_URL` | `http://localhost:3332` | Gates default to `http://localhost:3000`, which is the MAIN checkout. Unset, every gate here asserts against the neighbour's app and looks green. |
| `MAILPIT_URL` | `http://localhost:8032` | Most gates read Mailpit for the OTP login. Reproduce the count rather than trusting one written here, because a number in prose rots and this file cannot be pinned to a commit it lives in: `grep -l MAILPIT_URL scripts/gate-*.mjs \| wc -l` says 78 today. For the reader suite's own subset, take the membership from its own discovery rule with `node scripts/gate-reader-suite.mjs --list` (which exits before the purge, and needs `MONGODB_URL` only to get that far) and intersect it with that grep: 70 of its 74 members today. |
| `SMTP_HOST` / `SMTP_PORT` | `127.0.0.1` / `1032` | This lane has its own Mailpit, so OTP mail does not interleave with the neighbour's suite. |
| `ALLOW_LOOPBACK_FETCH` | `1` | The SSRF guard refuses a fixture served on loopback without it. |

`localhost` is deliberate in `BASE_URL` and `MAILPIT_URL`: the dev server binds IPv6, so
`127.0.0.1` refuses the connection there. `MONGODB_URL` uses `127.0.0.1` because Mongo binds IPv4.

## Mailpit for this lane

A dedicated container, already running:

```bash
docker run -d --name riverbed-rvbd-7-mailpit -p 1032:1025 -p 8032:8025 axllent/mailpit
```

Mongo is NOT duplicated. One server on 27019 serves both lanes, because the database NAMES differ.

## Running a gate in this lane

A single gate must NOT be given an explicit `MONGODB_URL`. It derives the database from the
script's own location through `scripts/lib/mongo-url.mjs`, which is correct by construction in every
worktree, so an explicit value can only get it wrong.

```bash
cd ~/Desktop/JavaScript/riverbed-rvbd-7
BASE_URL=http://localhost:3332 MAILPIT_URL=http://localhost:8032 ALLOW_LOOPBACK_FETCH=1 \
  node scripts/gate-outbox-view.mjs
```

The SUITE is the exception and requires one, because it opens with a destructive purge and refuses
to purge a database nobody named. Derive the value rather than typing it:

```bash
cd ~/Desktop/JavaScript/riverbed-rvbd-7
MONGODB_URL="$(node -e "const m=await import('./scripts/lib/mongo-url.mjs'); process.stdout.write(m.mongoUrl())")" \
  BASE_URL=http://localhost:3332 MAILPIT_URL=http://localhost:8032 ALLOW_LOOPBACK_FETCH=1 pnpm gate:reader
```

## Which gates this lane must run

- `scripts/gate-outbox-view.mjs` and `scripts/gate-outbox-render.mjs` are the direct targets. The
  RVBD-6 advisory sweep edited both, and it merged to `main` in #55, so work from the current `main`
  copy rather than from any earlier reading of them.
- `scripts/gate-optimistic-save.mjs` owns AC 15's badge arithmetic, and it is the only gate that
  drives two OVERLAPPING outbox refetches through the load: it routes `**/app-reader/outbox`, parks
  a nominated invocation and releases it after a later one. Any change to `readerOutboxLoad.ts` or to
  the in-flight badge has to run it.
- **Every `gate-demo-*` gate**, if and only if `ReaderOutboxView.tsx` changes. Per CLAUDE.md trap 6,
  `/demo` imports from `_frontend/reader/`, so a change there propagates. A change confined to
  `reader.tsx` does not reach the demo at all, which is why a demo assertion is a regression check
  and never a mutation target for `reader.tsx`.

## Two things still unresolved before implementation

1. **Two analytics variables have no value in a fresh worktree**, so the full suite cannot go green
   here as-is. Per CLAUDE.md trap 5, point `VITE_OPENPANEL_API_URL` at a discard port
   (`http://127.0.0.1:9/api`), never at the real host: the flag is app-wide and only two of the ~74
   members intercept `/track`, so the rest would post test traffic into production OpenPanel for the
   whole run. `gate-analytics.mjs` also DISCOVERS a published post, so seed first with
   `node scripts/seed-blog-posts.mjs` and `node scripts/seed-marketing-copy.mjs`.
2. **Nick has not been asked yet whether the RVBD-38 preview needs OpenPanel tracking.** Standing
   convention is to ask before adding any web interaction tracking.

## Teardown when this lane merges

```bash
git -C ~/Desktop/JavaScript/riverbed worktree remove ../riverbed-rvbd-7
docker rm -f riverbed-rvbd-7-mailpit
mongosh "mongodb://127.0.0.1:27019/riverbed-rvbd-7" --quiet --eval 'db.dropDatabase()'
```

Then delete the branch, local and remote. Prefer `/teardown`, which proves nothing is unmerged first.
