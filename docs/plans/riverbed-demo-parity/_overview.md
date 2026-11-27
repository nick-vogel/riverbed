---
title: Demo parity — project overview
status: approved
spec: ../../specs/riverbed-demo-parity.md
created: 2026-08-08
updated: 2026-08-08
---

# Demo parity — overview

The one cross-phase reference. A phase file is the HOW for a single increment, so no decision spanning
phases can live in one; those live here. This is also the only artefact a reviewer can check the whole
project against at once.

## Integration branch

**`project/demo-parity`**, cut from `main` at `7899ff9`, in the worktree
`~/.supacode/repos/riverbed/demo-rebase`. `main` is never the integration branch; it only
accepts the finished PR.

**Every commit is pushed as it lands**, so `.github/workflows/ci.yml`'s `branches: ['project/**']`
push trigger runs the commit stage per commit. **The branch moved here at create-plan** (Nick,
2026-08-08), from `feat/demo-parity-on-main`, before any commit landed. The spec's earlier "CI runs
once, at PR time" was set when CI minutes were the binding cost; that cost was settled on 2026-08-07,
and PIPELINE.md now treats a commit the commit stage has never run against as saved rather than
integrated.

**Two branches must not be confused with this one.** `feat/demo-parity` carries the superseded phases
1 and 2 and is open as draft PR #39; it no longer merges with `main`, and `git merge origin/main` on
it was attempted and deliberately aborted. `project/riverbed-v1.5` is orphaned and 405 commits behind.
Branch from neither.

## Phase ledger

| Phase | Name | Delivers |
|---|---|---|
| 1 | componentize + seam | The reader's reading surface becomes modules behind a data adapter, with an import boundary the compiler enforces. `/reader` looks and behaves identically. No visible change. |
| 2 | /demo on the shared modules | `demo.tsx`'s hand-built body is replaced by the real reader running on an in-memory fixture adapter, including the optimistic behaviour `main` gave `/reader`. |
| 3 | chrome, theme, mobile, copy | `MarketingLayout` wraps `/demo` at direction B's geometry, the nav's theme reaches the frame, phone parity and accessibility land, and the project closes. |

## AC rollup

Every spec AC, and the phase that owns it. This is the cross-file check written down once, so
review-plan has a single place to look.

| Phase | Owns | Count |
|---|---|---|
| 1 | AC 1, 2, 3, 4, 5, 6 | 6 |
| 2 | AC 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 28 | 12 |
| 3 | AC 18, 19, 20, 21, 22, 23, 24, 25, 26, 27 | 10 |

**28 ACs, each owned by exactly one phase, and Phase 3 leaves none open.**

**AC 28 is numbered 28 but owned by Phase 2.** Phase 3 already owned 18 to 27 when the amendment added
it, and an AC number is an identity the phase files cite, not a position.

### Two ACs whose "first required green" is earlier than their owner

Ownership is where an AC is verified and closed. These two are required green sooner, and that is a
stricter deadline rather than a change of owner. Recorded here because neither phase file shows both
sides.

| AC | Owned by | First required green | Why |
|---|---|---|---|
| AC 27 | Phase 3 | **Phase 1's final commit** | Phase 1 is what rebuilds `reader.tsx` on the shared modules. Negative control: `ArticleView.tsx`, imported only by `demo.tsx` at `7899ff9`. |
| AC 26 | Phase 3 | Phase 3 | Needs `demo.tsx` rebuilt, which is Phase 2. A partial demonstration is recorded at Phase 2's final commit. Negative control: `KeyboardHint.tsx`, imported only by `reader.tsx`. |

## The gate that is not a suite member until Phase 3

`scripts/gate-module-boundary.mjs` is created in Phase 1 and must name the literal path
`src/app/_frontend/reader.tsx` to implement AC 27 — which means AC 2's derived membership rule selects
it the moment it exists. **It is on AC 2's exclusion list from Phase 1 to Phase 2, with its reason
stated: it is the deliverable under construction, not a `/reader` regression check.** Left in the
suite it would make "the suite runs green at every phase commit" unsatisfiable by design rather than
by regression, because AC 26's `demo.tsx` half cannot pass until Phase 3. **It joins the suite at the
Phase 3 commit.** CI runs it on every PR throughout, because it is browserless.

This is the only cross-phase exception in the project, which is why it is here rather than in a phase
file.

## Lanes

**None. The work is sequential, and that is a decision rather than an omission.**

The three phases of one spec are sequential by construction: Phase 2 renders `/demo` on modules Phase 1
creates, and Phase 3 wraps a route Phase 2 rebuilds. There is no independent feature to run beside
them, and the one shared file everything touches is `reader.tsx`, which is precisely what makes
parallel work on this spec unsafe. That lesson is already paid for: `feat/demo-parity` and `main`
refactored `reader.tsx` in different directions and stopped merging, which is why this project exists
in its current form.

**One isolation requirement survives even without lanes**, because three sibling worktrees are live in
this repo. This lane runs on its own port and database:

```
MONGODB_URL=mongodb://localhost:27019/riverbed_demo_parity
BASE_URL=http://localhost:3600
APP_URL=http://localhost:3600
MAILPIT_URL=http://localhost:8025
```

Port 3600, because 3002 belongs to the `demo-work` worktree. This is a hard requirement, not tidiness:
AC 2's suite opens with a prefix-wide destructive `purge-gate-residue.mjs --apply`, and running that
against a shared database tears out a neighbouring lane's fixtures mid-assertion. It has happened once
in this repo already. Never kill a dev server by pattern; `pkill -f "vite dev"` takes down three other
sessions.

## Standing rules this project inherited, and why

These came out of six review rounds on the spec. They bind the phase files.

1. **A structural claim about `src/` enters an artefact only once
   `scripts/measure-module-graph.mjs` (or `gate-module-boundary.mjs`) has produced it.** Reasoning
   about this import graph was wrong three rounds running.
2. **A fact needed in several places is DERIVED from the enumerable artefact, never restated in
   prose.** `reader-modules.json` is that artefact.
3. **An acceptance criterion states a property and a check that can fail. Implementation topology
   belongs to the phase file**, re-derived per phase and reviewed just-in-time.
4. **When text is deleted, sweep for every reference to it before the next review.**
5. **Mutation-test every gate before trusting it.** Break the product and require the *named*
   assertion to fail. Three of this project's recorded gate defects were assertions that passed while
   proving nothing.

## Review log

- 2026-08-08 — **approved** — 0 blocking / 0 advisory against this file (first-pass review-plan,
  sonnet, covering phase 1 and the overview together). The reviewer confirmed the AC rollup is
  internally consistent with all three phase files' own ledgers: **28 ACs, a 6 / 12 / 10 split, each
  owned by exactly one phase, none open after Phase 3**, and AC 28 owned by Phase 2 despite its number.
  It confirmed the integration branch is `project/demo-parity` rather than `main`, and that the
  "no lanes, the work is sequential" statement is present and correctly reasoned.

  **Not re-reviewed for phases 2 and 3.** Per PIPELINE.md this file is reviewed once, on the phase-1
  pass, and again only if the phase set or the lane plan changes. One cross-phase fact was added to
  the phase files as a result of this pass and did not change either: Phase 1 creates
  `readerFixtureAdapter.ts` with its theme slice, and Phase 2 extends the same file.
