---
title: "OPML import's reused tally, plan overview"
status: approved
spec: docs/specs/opml-import-reused-tally.md
jira: RVBD-89
created: 2026-08-26
updated: 2026-08-26
---

# OPML import's reused tally, plan overview

One phase, on the branch this worktree is already on. The spec is a single contained bug fix: the
OPML import-complete toast claims "N already subscribed" from a `reused` count that reports shared
feed-document reuse, not this user's subscription history. RVBD-79 fixed the identical defect on
the single-feed add path; this applies the same fix to the bulk path.

## Integration branch

**No new branch is cut.** This worktree is already the epic's own lane, on
`RVBD-4-feeds-and-polling`, which was cut from `main` and is the active project branch for this
repository's in-flight epic. That branch IS the project branch for this spec: the phase commits
directly to it, and it rides the epic's existing PR to `main` rather than opening one of its own.

Do not create `project/riverbed-opml-import-reused-tally` or any other new branch. Note also the
standing repository warning that `project/riverbed-v1.5` is orphaned and must never be branched
from.

Isolation (database name, gate ports) derives automatically from the worktree directory through
`scripts/lib/mongo-url.mjs`. Nothing to configure, and nothing to override on a dev-server command
line.

## Phase ledger

| Phase | Name | Delivers |
|---|---|---|
| 1 | Drop the reused claim | The pure `formatOpmlImportSummary` formatter with its two unit tests, the `IMPORT_TOAST_CLASS` marker, the rewritten `runOpmlImport` call site with FR-5's comment, and the rewritten OPML section of `scripts/gate-feeds-add.mjs`, proved by the two attended browser gates and by AC 8's mutation walkthrough. |

### Why this is one phase and not two

The obvious split is the unit-level formatter work against the Playwright gate rework. It was
considered and rejected, for three reasons.

1. **Neither half ships on its own.** The gate assertion cannot exist before the marker class and
   the copy change exist, because it selects the toast by the class and asserts the new copy. A
   phase that delivered only the formatter would leave the branch with a user-visible change and no
   browser evidence, which is the exact gap that let this claim return once already after the
   neighbouring path was fixed.
2. **AC 8 spans both halves and cannot close in either.** The mutation proof requires the unit test
   and the gate assertion present in the same tree, and asserts that BOTH fail against the mutated
   formatter. Splitting would leave AC 8 homeless.
3. **The surface is smaller than one sibling phase.** The whole change is one new pure function,
   two tests in an existing test file, one exported constant, one call-site block and one gate
   section. Sibling phase files in `docs/plans/` each cover a subsystem at four to eight steps. A
   split would buy two Jira issues, two review-plan passes and two review-code passes for roughly
   one hundred lines.

The seven steps inside phase 1 carry the sequencing that a split would have encoded, and each one
ends in a verifiable output that gates the next.

## AC rollup

| Spec AC | Owning phase |
|---|---|
| AC 1, no "already subscribed" text at any `reused` value | 1 |
| AC 2, the four exact copy variants | 1 |
| AC 3, `reader.tsx` reads `reused` in no executable line | 1 |
| AC 4, `opml.ts` and `OpmlImports.ts` byte-identical to `main` | 1 |
| AC 5, the operator keeps `reused` in the admin view | 1 |
| AC 6, the repository stays green | 1 |
| AC 7, browser proof through the real dialog | 1 |
| AC 8, the new gate assertion is mutation-proved | 1 |
| AC 9, the server-side tally still measures what it measured | 1 |
| AC 10, FR-5's comment exists inside `runOpmlImport` | 1 |
| AC 11, the marker class is on every state of the import toast | 1 |

Phase 1 leaves none open.

## Lane plan

**Sequential, single-lane. No parallel lanes, and none are available to open.**

There is no independently parallelizable surface here. The work is one causal chain across five
files: the formatter must exist before the call site can call it, the marker constant must exist
before the call site can apply it, the class must be applied before the gate can select it, and the
gate must assert before the mutation proof can break it. Every candidate split shares a file or an
ordering dependency with its neighbour.

Two further reasons a second lane would cost more than it saved:

- **The attended steps need one shared resource.** Steps 6 and 7 both drive a single dev server on
  `:3000` against this worktree's database. Two lanes would contend for that port and that
  database, and this repository has already recorded a full false-green suite run caused by a gate
  pointed at a neighbouring lane's server.
- **The total surface does not justify the coordination.** Five files, roughly one hundred lines.

## Baseline note carried to the phase file

The spec's AC 6 pins `Test Files 72 passed (72)` and `Tests 1097 passed (1097)`, recorded at the
spec dry run. Re-measured on this branch at plan-authoring time on 2026-08-26, the tree reads
`Test Files 75 passed (75)` and `Tests 1113 passed (1113)`, with `pnpm test` and `pnpm typecheck`
both exiting 0. The branch moved between the two measurements, so the literal 72 is unsatisfiable
today.

The phase file enforces the RULE AC 6 states rather than its two numbers: the file count must not
rise, because both new tests land in the existing `src/lib/addFeedActions.test.ts`, and the test
count must rise by at least two. Step 1 re-measures the baseline as its first action, so the check
stays anchored even if `main` merges in mid-phase. AC 6 in the spec is a candidate for a
numbers-only correction on the next pass over that document.

## Approval log

- 2026-08-26 — phase breakdown and AC ownership — approved

## Review log

- 2026-08-26 — approved — 0 blocking / 3 advisory (round 1)
