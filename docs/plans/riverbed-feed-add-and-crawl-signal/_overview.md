---
title: Feed-add feedback and crawl-complete signaling — plan overview
status: approved
spec: ../../specs/riverbed-feed-add-and-crawl-signal.md
jira: RVBD-4
created: 2026-08-21
updated: 2026-08-21
---

# Feed-add feedback and crawl-complete signaling — plan overview

Three phases, delivered in order, on one branch. The spec batches two children of the RVBD-4
epic; this plan splits the second one, which the spec explicitly permits.

## Integration branch

**No new branch is cut.** This worktree
(`~/Desktop/JavaScript/riverbed-rvbd-4`) is already the epic's own lane, on
`RVBD-4-feeds-and-polling`, off `origin/main` at `138b7f1`. That branch IS the project branch for
this spec: all three phases commit directly to it, and one PR opens against `main` at the end,
per the eng pipeline.

Isolation (database name `riverbed-rvbd-4`, gate ports) derives automatically from the worktree
directory through `scripts/lib/mongo-url.mjs`. Nothing to configure, and nothing to override on a
dev-server command line.

## Phase ledger

| Phase | Name | Jira | Delivers | ACs |
|---|---|---|---|---|
| 1 | Add-feed runs as a background job with toast feedback | RVBD-26 | `POST /app-feeds/add` enqueues an `addFeed` task and returns, the dialog closes immediately, and a loading toast resolves to success or to a persistent error carrying a retry that prefills the URL | 1-8 |
| 2 | Crawl-complete signal for the scheduled poll cycle | RVBD-29 | A `poll-outcomes` singleton records the cycle, every item the cycle persists carries `items.createdByJob`, and the probe holds back only that cycle's own arrivals until it finishes | 9, 9a, 10, 10a, 11, 12, 13 |
| 3 | The per-feed sidebar dot subsystem is removed | RVBD-29 | `sidebar-new-dot`, `dotRule.ts`, the `DotsSeen` collection and the whole `dots-seen` baseline path, and the three dot gates are deleted with no replacement indicator | 14-19 |

### Why phase 2 is split from phase 3

The spec proposed two delivery phases and left the group B / group C split to create-plan. It is
taken, for three reasons.

1. **The subsystems are disjoint.** Phase 2 touches `pollFeeds.ts`, `jobTasks.ts`,
   `scopeRefresh.ts`, `newItemsProbe.ts` and two collections. Phase 3 touches `ReaderSidebar.tsx`,
   `unreadSummary.ts`, the three reader adapters and about ten scripts. The one shared file is
   `unreadSummary.ts`, and each phase touches different symbols in it: phase 2 only imports
   `feedScopeWithFloors` and `floorsFromSubscriptions` from it, phase 3 deletes the
   `dottedFeedIds` derivation inside `computeUnreadSummary`.
2. **Review signal.** The FR-B4 suppression mechanism carried a new defect in three review rounds
   running, and the spec flagged the pattern. It earns its own focused code review. Phase 3
   deletes roughly 1,377 lines of gate script plus references across 25 files; merged, the
   delicate logic would sit inside a mechanical deletion diff where nobody can see it.
3. **Ordering falls out correctly.** AC 18 (regenerate, typecheck) and AC 19 (full suite green
   after all three groups) want to run last, and phase 3 is last.

### Why RVBD-26 is NOT split

A server-only half of phase 1 is buildable and would leave a working app, but the intermediate
shape has `submitUrl` awaiting the completion poll inline, which phase 1's second half throws
away. The churn is not worth an extra review cycle.

## AC rollup

Every acceptance criterion in the spec, and the phase that owns it. No AC is shared between
phases.

| AC | What it pins | Phase |
|---|---|---|
| 1 | `POST /app-feeds/add` returns after enqueue, never awaits `addFeedForUser` | 1 |
| 2 | The dialog closes within about one second of Subscribe | 1 |
| 3 | A loading toast carries the in-flight add and resolves on success | 1 |
| 4 | Failure resolves to a persistent (`duration: Infinity`) error toast with the server's reason and a retry that prefills the URL | 1 |
| 5 | Pre-submit validation stays inline; folder move and `feed_added` run on the completion path, track before move | 1 |
| 6 | `feedActions` / `feedActionsSubreddit` / `addFeedActions` tests stay green, plus new handler and polling tests | 1 |
| 7 | `scripts/gate-feeds-add.mjs` is rewritten to the new sequence and passes | 1 |
| 8 | Subreddit adds ride the same job path; `grep -rn "addFeedForUser" src/app/` returns nothing | 1 |
| 9 | `poll-outcomes` written `pending` then terminal, terminal on throw, the recorded job id equals the one passed into `runPollCycle`, and the `ok` write carries the summary's counts | 2 |
| 9a | The real write paths tag items: `runPollCycle` and `runScopeRefresh` creates carry their own job id, `addFeed` creates carry none | 2 |
| 10 | The probe excludes only the pending cycle's own items, and answers unfiltered after the terminal write | 2 |
| 10a | A dot raised before the cycle started stays raised through the cycle | 2 |
| 11 | A dead `pending` cycle does not filter the query (liveness guard) | 2 |
| 12 | Manual Refresh behaviour unchanged, including a kick overlapping a scheduled cycle | 2 |
| 13 | `scripts/gate-dot.mjs` still passes unchanged | 2 |
| 14 | `grep -rln "sidebar-new-dot" src scripts` returns nothing | 3 |
| 15 | `dotRule.ts` and its test are deleted and unreferenced | 3 |
| 16 | The whole `dots-seen` subsystem is removed; only `scripts/purge-gate-residue.mjs` still matches | 3 |
| 17 | The three dot gates are deleted and the harness references are updated | 3 |
| 18 | Types, importmap and route tree regenerate; `pnpm typecheck` passes with `DotsSeen` absent | 3 |
| 19 | `MONGODB_URL=… pnpm test` is green after all three phases | 3 |

### One AC that spans a file boundary, stated so it is not lost

AC 9a's third bullet asserts that the `addFeed` job's seed creates carry NO `createdByJob`. The
`addFeed` handler and its test are built in **phase 1** (AC 6); the `createdByJob` field does not
exist until **phase 2**. So phase 2 Step 4 EXTENDS the phase 1 test file
(`src/lib/jobTasksAddFeed.test.ts`) with that one assertion. Phase 2 owns AC 9a; phase 1 must not
try to write that assertion early, where it would pass vacuously against a field that does not
exist.

## Lane plan

**No parallel lanes within this spec.** The three phases are sequential by construction: phase 2
adds `items.createdByJob`, which phase 3's regeneration of `payload-types.ts` must already
contain; phase 3's AC 19 is "green after all three groups". They are also all in one worktree, so
there is nothing to fan out to.

### Cross-epic file overlap, and the rebase it may force

This is a real merge risk, and it is not something this plan can resolve. Four files this spec
edits sit inside the stated territory of a DIFFERENT epic's lane:

| File | Edited by | Owned by |
|---|---|---|
| `src/app/_frontend/reader.tsx` | phases 1 and 3 | `riverbed-rvbd-2` (RVBD-2 reading experience) |
| `src/app/_frontend/AddFeedDialog.tsx` | phase 1 | `riverbed-rvbd-2` |
| `src/app/_frontend/reader/ReaderSidebar.tsx` | phase 3 | `riverbed-rvbd-2` |
| `src/app/_frontend/reader/ReaderActionBar.tsx` | read only, per FR-U3 no edit is expected | `riverbed-rvbd-2` |

`riverbed-rvbd-2` owns `src/app/_frontend/reader.tsx` and `src/app/_frontend/reader/`. Its handoff
said "no overlap expected" with the feeds and polling lane, and that turned out to be wrong for
this spec.

**What to do about it.** If `riverbed-rvbd-2`'s PR lands on `main` before this epic's PR does,
merge `main` into `RVBD-4-feeds-and-polling` and RE-RUN the gates that touch those files before
opening or updating the PR: `gate-feeds-add.mjs` (phase 1), `gate-dot.mjs` (phase 2), and the
reader gate suite (phase 3). Do not assume a clean textual merge means a clean behavioural one.
`reader.tsx` is 4,517 lines and both lanes are restructuring it in different directions, which is
the exact shape that cost a full re-do of two reviewed phases once before.

Phase 3 additionally edits `src/app/_frontend/demo.tsx` (its `EMPTY_DOTS` constant exists only to
satisfy `ReaderSidebar`'s two required dot props). That file is outside `reader/` and outside
`rvbd-2`'s stated territory, but it is a reader-adjacent file and belongs on the same watch list.

### Shared cross-lane files this plan touches

- `src/payload.config.ts`: all three phases (phase 1 adds a collection and a task, phase 2 adds a
  collection, phase 3 removes one). Sequential within this lane, so no internal conflict, but it
  is a common rebase point across lanes.
- `src/payload-types.ts`, `src/routeTree.gen.ts`, `src/importMap.js`: generated, regenerated in
  phases 1, 2 and 3. Never hand-edited. Regenerate rather than resolving a merge conflict in them.
- `docs/HANDOFF-riverbed-rvbd-4.md`: this lane's only handoff file. Do not touch any other
  `docs/HANDOFF-*.md`.
- Not touched by any phase, and to be left alone: `CLAUDE.md`, `.github/workflows/ci.yml`,
  `.github/workflows/release.yml`, `pnpm-lock.yaml`.

## Decisions carried into the plan

These are settled. They are recorded here so they are not re-opened at implement-plan time.

1. **`feed_added` stays success-only. There is NO `feed_add_failed` OpenPanel event.** Confirmed by
   Nick, 2026-08-21. The spec listed this as an open question; it is now closed. Phase 1 adds no
   new analytics event of any kind.
2. **No Playwright gate for the mid-crawl suppression.** The spec left this to create-plan. A
   browser gate would need a multi-feed staggered fixture plus a way to hold a cycle `pending`, and
   would cost suite minutes for a behaviour that is fully pinned at unit level by AC 9a, 10, 10a,
   11 and 12. `gate-dot.mjs` continues to guard the unsuppressed path (AC 13).
3. **The two adjacent cleanups the spec permits are taken, in phase 1**: thread `req` on
   `app-feeds.import-opml.ts`'s `payload.create`, and change its bare `payload.jobs.run()` to
   `runByID`. Both are one-line fixes in the file phase 1 mirrors, and the bare `run()` can execute
   an uncapped `runPollCycle` inside an upload request.
4. **Dropping the orphaned `dots-seens` Mongo collection is NOT in this plan.** The spec puts it out
   of scope and leaves the decision with Nick. Phase 3's risk table records what would break if it
   is dropped later.

## Environment every phase assumes

Recorded once here rather than repeated in each phase file.

```
docker compose -f docker-compose.dev.yml up -d          # mongo :27019, Mailpit :1025 / :8025

# type generation, in THIS worktree
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm generate:types

# dev server, detached from the session (nohup … & then disown)
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=<any> PORT=<free port> SMTP pointed at Mailpit :1025 pnpm dev
```

Four traps, all hit for real on this repo:

- `pnpm generate:types` without `MONGODB_URL` falls back to the demo's Postgres adapter and
  rewrites `id: string` to `id: number` across every collection. Recover with
  `git checkout src/payload-types.ts`.
- The dev server binds IPv6-only. Use `localhost`, never `127.0.0.1`, in `BASE_URL`.
- Detach the dev server from the session, or it is killed mid-suite and the gates record mass
  false failures. Kill it afterwards by exact PID, never by pattern: three sibling worktrees are
  each running a `vite dev`.
- Never override this lane's database or port on the dev command. A green suite run against a
  neighbouring lane looks exactly like a correct one.

## Approval log

- 2026-08-21 — phase breakdown and AC ownership — approved

## Review log

- 2026-08-21 — reviewed alongside phase 1 (round 1) — 0 blocking / 1 advisory
