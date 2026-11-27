---
title: 'decodeEntities corrections: plan overview'
status: approved
spec: docs/specs/decode-entities-corrections.md
jira: RVBD-36
created: 2026-08-26
updated: 2026-08-26
---

# decodeEntities corrections: plan overview

The cross-phase reference for `docs/specs/decode-entities-corrections.md` (RVBD-36). One phase, so
the only cross-phase decisions here are the branch, the lane plan and the AC rollup.

## Integration branch

**Integration branch: `RVBD-4-feeds-and-polling`.** This is the existing project branch for the batch
of work in the `riverbed-rvbd-4` worktree, and it is what collects this fix and carries it to `main`.

No new `project/decode-entities-corrections` branch is cut from `main`, and that is a decision rather
than an omission. The pipeline rule is that `main` is never the integration branch, because branch
protection means `main` only accepts the finished PR; the branch that collects the work is the project
branch. `docs/HANDOFF-riverbed-rvbd-4.md` states plainly that "This branch **is** the project branch
for the batched spec below; no separate branch was cut", and it lists RVBD-36 as one of three approved
bug specs in its "Remaining child issues" section. Cutting a fresh project branch from `main` for a
three-file bugfix would contradict a decision already recorded there.

**Lane branch: `RVBD-36-decode-entities-corrections`, in its own git worktree.** Per Nick's 2026-08-26
decision recorded in the same handoff, the three approved bug specs run fully in parallel from
create-plan onward, using an isolated worktree per fix, each merged back into the project branch and
pushed once its own review-code goes clean. The lane branch opens with its Jira issue key per the
`<KEY>-<slug>` rule, and that key also opens the first line of every commit message on the branch. The
key is the entire linkage: the GitHub for Jira app matches on it, and a forgotten key is a silent
failure that looks exactly like success.

The three parallel specs were verified not to overlap on files. This one touches only
`src/lib/textDecode.ts`, `src/lib/textDecode.test.ts`, `src/lib/opml.test.ts`,
`src/lib/opmlExport.ts` and `src/lib/opmlExport.test.ts`.

## Phase ledger

| Phase | Name | Jira | Delivers |
| --- | --- | --- | --- |
| 1 | Correct decodeEntities and every site that pins the old behavior | RVBD-92 | `decodeEntities` matches its own doc comment and the HTML specification, three mutation-tested regression tests pin both defects and the import composition, and no test or comment in `src` still asserts the old plain-space or partial-decode behavior. |

**Why one phase.** The whole change is two edits to one 68-line module plus the comment and test
corrections those edits force. Nothing here has a second deliverable that could stand alone, and every
downstream correction is unverifiable until the module edit lands. A phase boundary anywhere in this
work would either split a single verifiable outcome in half or park the repo in the state the
maintainer story forbids, with `src/lib/opml.test.ts` asserting the old behavior while
`src/lib/textDecode.ts` implements the new one. Capturing that red state is required evidence under
AC 10, so it is a step gate inside phase 1, never a commit boundary.

## AC rollup

Every acceptance criterion in the spec, and the phase that owns it. The final phase leaves none open.

| AC | Subject | Owning phase |
| --- | --- | --- |
| AC 1 | Malformed numeric reference returned verbatim | 1 |
| AC 2 | Rejection happens in the outer regex, not in `parseInt` | 1 |
| AC 3 | No previously valid entity stops decoding, and none starts | 1 |
| AC 4 | Out-of-range guard untouched and still holds | 1 |
| AC 5 | `&nbsp;` decodes to U+00A0 | 1 |
| AC 6 | `nbsp` is the only `NAMED_ENTITIES` value that changes | 1 |
| AC 7 | U+00A0 still counts as blank to `String.prototype.trim()` | 1 |
| AC 8 | Three named regression tests added | 1 |
| AC 9 | All three mutation-tested before being trusted | 1 |
| AC 10 | `opml.test.ts` assertion flipped, folder-gate assertion added, comment corrected | 1 |
| AC 11 | `opmlExport.test.ts` assertion unchanged, comment corrected | 1 |
| AC 12 | `opmlExport.ts` doc comment corrected, both line citations become symbol citations | 1 |
| AC 13 | Repo-wide sweep finds no other dependent site | 1 |
| AC 14 | Historical `docs/plans/` records not rewritten | 1 |
| AC 15 | `pnpm test` green, count up by exactly three | 1 |
| AC 16 | `pnpm typecheck` exit 0 | 1 |
| AC 17 | `pnpm generate:types` not run | 1 |

**Open after phase 1: none.**

## Lane plan

**No parallel lanes. The work is a single sequential phase, and this is stated as a decision rather
than left implicit.**

Within phase 1 there is no fan-out either. Steps 5, 6 and 7 touch disjoint files, but each depends on
step 2's corrected values already being in the tree, and each is a few lines of edit, so concurrency
would cost coordination and buy nothing.

No prep commits are needed before the phase starts. The landing order is therefore trivial: phase 1
lands into `RVBD-4-feeds-and-polling` once its own review-code goes clean.

This spec does, separately, run in parallel with the other two approved bug specs (RVBD-32 and
RVBD-89) at the project level, one worktree each. That is a cross-spec arrangement recorded in
`docs/HANDOFF-riverbed-rvbd-4.md`, not a lane plan inside this spec.

## File ownership

One phase owns everything, so there is nothing to divide. Recorded for the cross-spec parallel run, so
another lane can check for overlap in one place:

| File | Change |
| --- | --- |
| `src/lib/textDecode.ts` | The two corrections: the outer regex and `NAMED_ENTITIES.nbsp` |
| `src/lib/textDecode.test.ts` | Two new regression tests, count 11 to 13 |
| `src/lib/opml.test.ts` | One assertion flipped, one added, one comment rewritten, one new test, count 42 to 43 |
| `src/lib/opmlExport.ts` | The `toExportRows` doc comment, resolution 1 |
| `src/lib/opmlExport.test.ts` | One comment, no assertion change, count unchanged at 42 |

Explicitly NOT touched: `src/lib/articleToMarkdown.ts` (it does not import `decodeEntities` and its
U+00A0 stripping is deliberate), `src/lib/opml.ts`, `stripIllegal` and its comment in
`src/lib/opmlExport.ts`, `src/payload-types.ts`, anything under `scripts/`, and the four historical
phase records named in AC 14.

## Approval log

- 2026-08-26 — phase breakdown and AC ownership — approved

## Review log

- 2026-08-26 — changes requested — 1 blocking / 0 advisory (round 1)

- 2026-08-26 — approved — 0 blocking / 0 advisory (round 2, fix verified independently at byte level)
