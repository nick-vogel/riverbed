---
title: Per-feed poll jitter (thundering herd) plan overview
status: approved
spec: ../../specs/poll-cycle-per-feed-jitter.md
jira: RVBD-32
created: 2026-08-26
updated: 2026-08-27
---

# Per-feed poll jitter (thundering herd): plan overview

Four phases, delivered in order, on one branch. The spec (RVBD-32) replaces `runPollCycle`'s
single cycle-start clock with a per-feed completion instant plus a deterministic, hash-derived
jitter quantised to the 15-minute cron tick.

## Integration branch

**No new branch is cut. All four phases commit to `RVBD-4-feeds-and-polling`,** the branch this
worktree (`~/Desktop/JavaScript/riverbed-rvbd-4`) is already on, at `ee159e4`.

This was raised as an explicit question at the gate-4 approval, because PIPELINE.md's rule reads
"each spec gets its own long-lived project branch". The call is to ride the existing epic branch,
and the reasoning is below so it is not re-opened later.

**Why the existing branch is correct here.**

1. **The operative unit in this repo is the epic, not the spec.** The previous plan on this same
   branch (`docs/plans/riverbed-feed-add-and-crawl-signal/_overview.md`) states the same thing in
   its own integration-branch section: the worktree is the epic's lane, and every phase of a spec
   inside that epic commits to it with one PR at the end. `/worktree-bootstrap` creates a worktree
   per epic for the same reason. This spec is a child of RVBD-4 (feeds and polling), not a new
   project.
2. **The file overlap is total, not incidental.** This spec edits `src/lib/pollFeeds.ts`,
   `src/collections/Feeds.ts`, `src/lib/feedActions.ts` and `scripts/stagger-next-due.ts`. Every
   one of those is inside RVBD-4's stated territory and three of the four were edited by the
   phases already on this branch. A separate `project/riverbed-poll-cycle-jitter` cut from `main`
   would fork the same files away from the lane that owns them and guarantee a conflict on
   `pollFeeds.ts`, which is the file this whole spec turns on.
3. **A second PR for one epic defeats the rule it would be obeying.** PIPELINE.md pairs
   "one long-lived branch" with "one big PR to main per branch". Cutting a fresh branch produces
   two PRs into `main` for RVBD-4, both touching `pollFeeds.ts`, and forces the second to rebase
   onto the first.
4. **No doc-only PR is possible on this repo.** `pull_request` CI is unconditional and `main` is
   protected, so these five plan files have to ride a PR that carries code. The RVBD-4 branch is
   already that PR.

**The one condition that flips this call.** If `RVBD-4-feeds-and-polling` has already opened its
PR and that PR is under review when this spec starts, do not push these phases into it. Adding a
fifth subject to a PR mid-review invalidates the review that has already happened. In that case,
cut `project/riverbed-poll-cycle-jitter` from `main` **after** RVBD-4 merges, never from
`RVBD-4-feeds-and-polling` and never from `project/riverbed-v1.5`, which is orphaned. Check with
`gh pr list --head RVBD-4-feeds-and-polling` before phase 1 starts.

Isolation (database name `riverbed-rvbd-4`, gate ports) derives from the worktree directory
through `scripts/lib/mongo-url.mjs`. Nothing to configure and nothing to override on a dev-server
command line.

## Phase ledger

| Phase | Name | Delivers | ACs |
|---|---|---|---|
| 1 | The shared hash bucket and the jitter function | `src/lib/scheduleHash.ts` exporting `hashBucket`, `slotOf` refactored onto it with byte-identical output, `src/lib/pollJitter.ts` exporting `jitterBucketCount` and `pollJitterMinutes`, and `src/lib/pollJitter.test.ts` pinning the full fixture table. No caller yet, so the phase is behaviour-inert. Review-code round 2 added a second test file, `src/lib/scheduleHash.test.ts`. | 1, 2, 3, 4 |
| 2 | The per-cycle clock sites and the clamped jitter in `runPollCycle` | All three per-cycle `now` reads in `src/lib/pollFeeds.ts` become fresh clocks; the normal-outcome non-Reddit stamp gains `min(interval + jitter, BACKOFF_CAP_MINUTES)`; the rate-limited branch and both Reddit branches are proven jitter-free. New `src/lib/pollFeedsJitter.test.ts`, plus AC 7's three-mutation negative control run and recorded. | 5, 6, 7, 8, 9, 10 |
| 3 | The creation-time gap: the collection default and the add path | `Feeds.nextDueAt` gains an exported `defaultValue` function (flat, unjittered, per the FR-B4 correction below), new `src/collections/Feeds.defaultValue.test.ts`, `addFeedForUser`'s flat `+60m` becomes jittered on `canonicalUrl`, and `src/payload-types.ts` regenerates with no diff. | 11, 12, 13 |
| 4 | Prose, existing gates, the production population, green, and the explicit-null hole | `scripts/stagger-next-due.ts` header rewritten, `scripts/gate-poll.mjs` re-verified with zero edits, the attended production Mongo population check, the full suite plus typecheck green, and one code fix: `Feeds.nextDueAt` gains a `beforeValidate` field hook so an explicit `null` resolves the same way an absent field does. | 14, 15, 16, 17, 18, 19 |

### Why these boundaries

**Phase 1 splits from phase 2 because AC 1's oracle is "the Reddit tests pass unedited".** That is
a clean signal only in a diff that touches nothing else. Merged into phase 2, a behaviour-
preserving refactor of the Reddit scheduler would sit inside a diff that changes poll-cycle
behaviour, and a reviewer could not tell the two apart. Phase 1 also commits the exact fixture
literals that phases 2 and 3 then cite instead of re-deriving. Review round 1 of the spec lost two
of its six blocking findings to re-derived fixtures (B2 and B3), so this is a known failure mode
on this specific piece of work.

**Phase 2 splits from phase 3 for three reasons.** They have different oracles: phase 2 is unit
tests over a mocked Payload double, phase 3 is a directly-invoked pure function plus a captured
Local API create. They have different environment needs: only phase 3 requires Mongo up for
`pnpm generate:types` (AC 12). And AC 7 requires mutating `pollFeeds.ts` three times and reverting
each one, and the standing rule on this repo is that a `git checkout` revert takes uncommitted work
with it. The safe shape is for the poll-cycle work to be committed before any other file in the
tree is dirty.

**Phase 4 splits from phase 3 because it is the only attended phase.** AC 14 needs a detached dev
server plus Mongo plus `ALLOW_LOOPBACK_FETCH=1`. AC 16 needs Nick at the keyboard for `mongosh`
over Tailscale, which the permission classifier refuses. Phases 1 to 3 run unattended end to end.
Folding phase 4 into phase 3 would stall a code phase on human availability. AC 14, 17 and 18 also
all want the complete change in place, which only the last phase has.

**Phase 4 also carries one code change, added on 2026-08-27 and not in the original breakdown.**
AC 19 closes the explicit-null hole phase 3's review-code round 1 found in the collection default.
It sits here rather than in a reopened phase 3 because phase 3 is committed and pushed, and because
AC 19's real-path oracle needs the same detached dev server AC 14 already brings up. The boundary
reasoning above is unaffected: the phase is still the attended one, and the code change is two
files, both of which phase 3 already touched.

**Why not fewer than four.** Two or three phases would put the negative control, the collection
default and the attended production check into one review. **Why not more.** No further split has a
distinct oracle. Phase 3's two halves share one seed rule and one agreement property between the
create path and the default path, and splitting them would let the two disagree across a phase
boundary with nothing testing the pair.

## AC rollup

Every acceptance criterion in the spec, and the phase that owns it. No AC is shared between
phases, and phase 4 leaves none open.

| AC | What it pins | Phase |
|---|---|---|
| 1 | `hashBucket` exists in `src/lib/scheduleHash.ts`; `slotOf` delegates to it with byte-identical output | 1 |
| 2 | `pollJitterMinutes` signature, formula, five load-bearing properties and the recorded fixture table | 1 |
| 3 | The spread is multinomial, not an even partition; the two fixed-population count objects | 1 |
| 4 | Effective period becomes 60/75/90/105; the offset is never negative and never above 45, at any interval from 1 to 1440 | 1 |
| 5 | All three `runPollCycle` per-cycle `now` sites read a fresh clock (code-shape check) | 2 |
| 6 | A feed later in the `due.docs` loop is stamped from its own completion instant | 2 |
| 7 | Negative control: reverting each of the three sites individually fails a named assertion | 2 |
| 8 | The normal-outcome non-Reddit stamp is jittered and clamped under `BACKOFF_CAP_MINUTES` | 2 |
| 9 | The rate-limited branch gets the fresh clock but not the jitter | 2 |
| 10 | Reddit feeds are wholly unaffected, all three parts | 2 |
| 11 | `Feeds.nextDueAt` gains a `defaultValue` function rather than a `beforeChange` hook | 3 |
| 12 | Regenerating types after the `Feeds.ts` change produces no diff | 3 |
| 13 | `addFeedForUser`'s flat `+60m` becomes jittered, and no existing assertion regresses | 3 |
| 14 | `scripts/gate-poll.mjs` passes against the new arithmetic with zero edits | 4 |
| 15 | `scripts/stagger-next-due.ts` loses the prose that asserts this bug | 4 |
| 16 | The production population is checked once by hand, graded probabilistically | 4 |
| 17 | `pnpm test` passes with a net increase and nothing skipped | 4 |
| 18 | `pnpm typecheck` exits 0 | 4 |
| 19 | An explicit `nextDueAt: null` on a write resolves exactly as an absent field does, so the collection default cannot be bypassed by clearing the field | 4 |

## Lane plan

**No parallel lanes. The four phases are sequential by construction.** PIPELINE.md puts lanes
inside a phase or across independent features, never across the phases of one spec, and here the
dependency is also literal rather than conventional: phases 2 and 3 both import
`pollJitterMinutes` from the module phase 1 creates, and phase 4's ACs 14, 17 and 18 assert green
against all three preceding phases at once. There is one worktree and nothing to fan out to.

## Spec corrections carried into the plan

Two places where the approved spec does not match the repository or the installed framework. Both
were found while authoring this plan, both were decided by Nick on 2026-08-26, and both are written
into the owning phase's step detail rather than absorbed silently.

### Correction 1: FR-B4's premise is false on `payload@4.0.0-canary.27`. Owned by phase 3.

The spec's FR-B1 and AC 11 seed the collection default on `data?.canonicalUrl`, with FR-B4 naming
`req?.data?.canonicalUrl` as a fallback and an unjittered `+60m` as a second fallback. Verified in
this worktree against the installed `payload@4.0.0-canary.27`, in three independent places:

- `node_modules/payload/dist/types/index.d.ts`, type `DefaultValue`: the argument object is
  `{ locale?, req, user }`. There is no `data` property, so `defaultValue: ({ data }) => ...` does
  not typecheck, and AC 18 requires a green typecheck.
- `node_modules/payload/dist/fields/getDefaultValue.js` calls `defaultValue({ locale, req, user })`.
  `data` is never passed at runtime either.
- `req.data` is assigned only by `addDataAndFileToRequest.js` and `handleEndpoints.js`, both
  REST-only. `collections/operations/local/create.js` never sets it.

So the fallback chain is not a fallback, it is the only branch on every path that matters: a Local
API create, and an admin-panel create, whose prefill is computed at form-init time before any
`canonicalUrl` has been typed.

**Nick's decision, 2026-08-26: option (a).** Keep the `defaultValue` mechanism (do not switch to a
hook, FR-B2 stands) and drop the jitter from it. The default becomes a flat, unjittered `+60m`.
That still fixes the defect story S5 rests on, which is a null reading as immediately due, and
`addFeedForUser` keeps its jitter and carries the real add and OPML volume, which is the mechanism
that actually delivers dispersion. AC 11's named test is rewritten to assert Payload's real
argument shape on canary.27, so it cannot pass vacuously against an argument the framework never
supplies.

### Correction 2: the recorded suite baseline is stale, and was restated once more after phase 1.

The spec records 72 files and 1097 tests. That was already stale when this plan was written.
Measured on `RVBD-4-feeds-and-polling` at `ee159e4` on 2026-08-26, before any phase ran:

```
 Test Files  75 passed (75)
      Tests  1113 passed (1113)
```

**Restated 2026-08-26, after phase 1 landed.** Phase 1 shipped **two** new test files, not the one
this plan originally assumed: `src/lib/pollJitter.test.ts` at its phase close, and
`src/lib/scheduleHash.test.ts` added during its review-code round 2, which fixed a blocking finding
that the `slotOf` and `hashBucket` refactor had no direct test coverage. Measured at `61dc174`:

```
 Test Files  77 passed (77)
      Tests  1146 passed (1146)
```

So the file ledger for the rest of the project is:

| Point | Files | Adds |
|---|---|---|
| After phase 1 (measured, `61dc174`) | 77 | `pollJitter.test.ts`, `scheduleHash.test.ts` |
| After phase 2 | 78 | `src/lib/pollFeedsJitter.test.ts` |
| After phase 3 | 79 | `src/collections/Feeds.defaultValue.test.ts` |
| After phase 4 (final, what AC 17 asserts) | 79 | none |

**Pin the file count, treat the test total as a floor.** AC 17's oracle is a one-sided floor and
the spec's "at least 1097" is now far too low to catch anything. The number to hold the work to is
79 files and more than 1146 tests. The test total is the less reliable of the two: other lanes
commit into this same worktree, and it moved from 1141 to 1146 between phase 1's close and phase 2's
start with no file-count change. Each phase measures its own starting count rather than trusting a
literal written here.

## Environment every phase assumes

```
docker compose -f docker-compose.dev.yml up -d          # mongo :27019, Mailpit :1025 / :8025

# unit tests, in THIS worktree
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test

# type generation, in THIS worktree (phase 3 only)
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm generate:types

# dev server, detached from the session (nohup ... & then disown). Phase 4 only.
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=<any> PORT=<free port> pnpm dev
```

Five traps, all hit for real on this repo:

- `pnpm generate:types` without `MONGODB_URL` falls back to the demo's Postgres adapter and
  rewrites `id: string` to `id: number` across every collection. Recover with
  `git checkout src/payload-types.ts`.
- The dev server binds IPv6-only. Use `localhost`, never `127.0.0.1`, in `BASE_URL`.
- Detach the dev server from the session, or it is killed mid-suite and the gates record mass
  false failures. Kill it afterwards by exact PID, never by pattern: sibling worktrees are each
  running a `vite dev`.
- Never override this lane's database or port on a command line. A green run against a neighbouring
  lane looks exactly like a correct one.
- Capture a gate's exit code directly. A pipe or an `if` wrapper resets `$pipestatus`, and a
  harness has reported PASS on this repo while the gate failed ten assertions.

## Files this plan touches, and files it must not

**Touched, by phase:**

| File | Phase | Nature |
|---|---|---|
| `src/lib/scheduleHash.ts` | 1 | New |
| `src/lib/pollJitter.ts` | 1 | New |
| `src/lib/pollJitter.test.ts` | 1 | New |
| `src/lib/scheduleHash.test.ts` | 1 | New. Added during phase 1's review-code round 2, which found the `slotOf` and `hashBucket` refactor had no direct test coverage. Not in the original plan, which is why the counts below were restated. |
| `src/lib/redditSchedule.ts` | 1 | Refactor, behaviour-preserving |
| `src/lib/pollFeeds.ts` | 2 | Code |
| `src/lib/pollFeedsJitter.test.ts` | 2 | New |
| `src/collections/Feeds.ts` | 3, 4 | Code. Phase 3 added the `nextDueAt` `defaultValue`; phase 4's Step 6 adds the `beforeValidate` field hook that closes the explicit-null hole in it (AC 19). |
| `src/collections/Feeds.defaultValue.test.ts` | 3, 4 | New in phase 3. Phase 4's Step 6 **extends** it rather than adding a file, deliberately: a new test file would move the suite to 80 and force an edit to AC 17's pinned count, this table's ledger and every phase file that cites it. |
| `src/lib/feedActions.ts` | 3 | Code |
| `src/lib/feedActions.test.ts` | 3 | One new test, one rename |
| `src/payload-types.ts` | 3 | Regenerated, expected to be a no-op |
| `scripts/stagger-next-due.ts` | 4 | Prose only |

**Explicitly not touched, and each for a stated reason:**

- `src/lib/staggerPlan.ts`. Checked line by line during spec review round 1. `planStagger` is
  unchanged and its prose describes the script's own spread rather than asserting the poller bug,
  so it stays true after this lands. Naming it was blocking finding B5; do not repeat it.
- `scripts/gate-poll.mjs`. AC 14 requires `git diff --exit-code scripts/gate-poll.mjs` to exit 0.
- `src/lib/redditSchedule.ts`'s `redditNextDueAt`, and both of its call sites. FR-A9.
- `src/lib/opml.ts`. It calls `addFeedForUser` per entry and inherits the jitter for free, which is
  the whole reason the fix lands in `addFeedForUser`. Confirmed by reading it: the only relevant
  line is its `addFeedForUser` call, and it writes no `nextDueAt` of its own.
- `src/lib/effectiveIntervalMinutes` (in `pollFeeds.ts`). Keeps its current signature and body.
  Moving the clamp or the jitter inside it is the rejected alternative in FR-A7.
- `src/app/app-feeds.$id.refresh.ts` and the manual-refresh path. It already never writes
  `nextDueAt` and that isolation must survive.
- `CLAUDE.md`, `.github/workflows/*`, `pnpm-lock.yaml`, any `docs/HANDOFF-*.md` other than
  `docs/HANDOFF-riverbed-rvbd-4.md`.

## Approval log

- 2026-08-26: Gate 4, phase breakdown and AC ownership map. Approved as presented, no adjustments.
  Four sequential phases, ACs 1-4 / 5-10 / 11-13 / 14-18.
- 2026-08-26: FR-B4 resolved by Nick as option (a): keep `defaultValue`, drop the jitter from it,
  rewrite AC 11's test to Payload's real argument shape. Recorded above as correction 1.
- 2026-08-26: The stale suite baseline correction (75 files / 1113 tests, growing to 78) approved
  for folding into the plan. Recorded above as correction 2.
- 2026-08-26: Correction 2 restated after phase 1 landed, following a blocking finding in phase 2's
  review-plan round. Phase 1 shipped two test files rather than one, so the measured post-phase-1
  baseline is 77 files / 1146 tests and the final target is **79 files**, not 78. Phase 2, phase 3
  and phase 4 all had their expected counts corrected; phase 1's own file was left alone, because
  its Execution log is the record of what actually happened and must not be rewritten.
- 2026-08-27: Gate A of phase 4. **Nick decided to fix the explicit-`nextDueAt: null` hole inside
  phase 4** rather than defer it to a follow-up ticket, which expands that phase past prose and
  gates into one code change. The spec gained **AC 19** and **FR-B7**; this file gained the AC 19
  rollup row, the phase-4 ledger entry above, and the two "3, 4" rows in the touched table. The
  touched table stays at **thirteen rows**, because Step 6 edits two files phase 3 already listed
  and adds none, so phase 4's Step 5 item 1 subset check is unaffected.

## Review log

- 2026-08-26 — approved — 0 blocking / 2 advisory (round 1)
