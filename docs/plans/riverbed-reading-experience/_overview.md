---
title: Reading experience (epic RVBD-2) — plan overview
status: approved
jira: RVBD-2
spec: ../../specs/riverbed-reading-experience.md
created: 2026-08-21
updated: 2026-08-27
---

# Reading experience (epic RVBD-2) — plan overview

The cross-phase reference for `docs/specs/riverbed-reading-experience.md`. Everything here spans
more than one phase, which is exactly why it is not in a phase file.

## Integration branch

**`RVBD-2-reading-experience`.** It already exists and it already carries one commit, `c53761e`
("RVBD-2 RVBD-11: drop the article layout toggle"), cut from `origin/main` at `138b7f1`.

**There is no `project/<slug>` branch to cut, and none should be created.** PIPELINE.md's rule is
that the project branch takes the key of the issue the project serves, so `project/<slug>` becomes
`<KEY>-<slug>`; the branch that already exists IS that branch for epic RVBD-2. Cutting a second one
would split the epic across two branches and break the GitHub-for-Jira linkage that the issue key in
the branch name provides.

`main` is never the integration branch. It is protected and accepts only the finished PR.

**One PR for the whole epic**, per Nick's instruction ("this whole ticket needs to be one PR", "the
epic is one spec"). Every phase lands as commits on `RVBD-2-reading-experience`. Commits stay
unpushed until that phase's `review-code` goes clean; then that phase's commits push together, once,
opening the epic's PR on phase 1 and updating it on every phase after. Every commit subject opens
with an RVBD key.

## Lanes: none

**The work is sequential in one worktree.** There are no parallel lanes, no second worktree, no
second port and no second database. This is a decision, not an omission: phases of one spec are
sequential by construction, every phase after the first reads a codebase an earlier phase changed,
and four of the seven phases touch `src/app/_frontend/reader.tsx`. No phase in this plan declares a
fan-out either; every step in every phase runs sequentially.

## Phase ledger

| # | Name | Delivers |
|---|---|---|
| 1 | `article` layout residue | Removes the dead `article` layout from the type system, the row, the bootstrap guard, the Users select and the generated types, ships the mandatory `scripts/migrate-layout-article.mjs` data repair, and corrects the false Case E comment. |
| 2 | Row swipe directions and touch targets | Gives each swipe direction one fixed meaning (rightward always saves and amends, leftward always toggles read state) and makes the row action cluster hittable at comfortable and full density on a coarse pointer. |
| 3 | Article sheet containment and end-of-list paging | Stops any wide element in the sheet from stealing the paging gesture, and makes a forward swipe past the last Recently Read item close the sheet. |
| 4 | Sidebar drawer close and focus restore | Closes the mobile drawer on a scope or view selection and lands focus in the newly scoped list, while a non-selection close (md widen, Esc, scrim) restores the captured opener. |
| 5 | Selection advance on mark read | Advances the selection when a list-context mark read removes a row, leaves a sheet-originated mark anchored, and pins River's auto-read as moving neither the selection nor the row. |
| 6 | Read-row retirement | Retires auto-read rows only when fully above the viewport and read for 30 seconds, with scroll compensation in list and measured prefix compensation in grid. |
| 7 | Ribbon unread count and suite close-out | Renders the current scope's unread count in the scope strip from `scopeUnread`, keeps it live on mark and undo, closes the mobile drawer from the three host nav rows (Manage feeds, Settings, Account) with focus landing on the panel each one opens, and closes the epic with a green full-suite run and timings entries. |

## AC rollup

The spec carries 29 acceptance criteria, numbered 1-3, 5-29 and 30. **AC 4 was deliberately deleted**
and AC 29 records why (a density-based chained-write case would not discriminate, because
`mutatePref` awaits `reloadPref` unconditionally). **AC 30 was ADDED on 2026-08-27**, when Nick pulled
RVBD-91 into this epic (https://nlvogel.atlassian.net/browse/RVBD-91). It is numbered 30 rather than
inserted beside AC 19, so the approved numbering stays stable, and it is owned by PHASE 7 rather than
by phase 4, because phase 4 had already closed when it arrived. Every AC below is owned by exactly one
phase, and phase 7 leaves none open. This table is the cross-file check; the phase ledgers must agree
with it.

| AC | Phase | Owned by | Proof |
|---|---|---|---|
| 1 | 1 | `article` layout residue | `grep` returns one surviving `og:type` line; `pnpm typecheck` |
| 2 | 1 | `article` layout residue | Unit test on the guard's `'article'` → `null`; `mongosh` count `0`; seeded user loads and saves |
| 3 | 1 | `article` layout residue | `grep` over `scripts/` and `src/`; three layout gates pass unmodified |
| 27 | 1 | `article` layout residue | **Pre-deploy half only** (see "AC 27 splits across two moments" below) |
| 29 | 1 | `article` layout residue | Three named greps; `gate-optimistic-settings.mjs` behavior byte-identical |
| 5 | 2 | Row swipe directions and touch targets | `pnpm test`, rewritten `rowSwipeAction` describe block |
| 6 | 2 | Row swipe directions and touch targets | Reveal slots follow direction; asserted through AC 7's gate |
| 7 | 2 | Row swipe directions and touch targets | `gate-swipe-feedback.mjs` deliberate rewrite; two mutation tests |
| 8 | 2 | Row swipe directions and touch targets | `elementFromPoint` resolves to the button at comfortable and full |
| 9 | 2 | Row swipe directions and touch targets | `gate-pwa-touch.mjs` off its condensed-only workaround; one mutation test |
| 26 | 2 | Row swipe directions and touch targets | Same gate, extended: one outbox entry, `saves` count `1`; one mutation test |
| 10 | 3 | Article sheet containment and end-of-list paging | `scrollWidth === clientWidth`; asserted through AC 11's gate |
| 11 | 3 | Article sheet containment and end-of-list paging | `gate-sheet-swipe.mjs` overflowing-item paging assertion; one mutation test |
| 12 | 3 | Article sheet containment and end-of-list paging | `gate-sheet-swipe.mjs` new history end-of-list assertion; one mutation test |
| 17 | 4 | Sidebar drawer close and focus restore | Verified through AC 18's rewritten assertion |
| 18 | 4 | Sidebar drawer close and focus restore | `gate-sidebar.mjs` documented-not-desired assertion flips; one mutation test |
| 19 | 4 | Sidebar drawer close and focus restore | `gate-sidebar.mjs` mobile viewport; two mutation tests |
| 13 | 5 | Selection advance on mark read | `gate-keyboard.mjs`: new named assertion plus the eight index-keyed rewrites, **final here**; one mutation test |
| 14 | 5 | Selection advance on mark read | Same gate, button and swipe paths; one mutation test |
| 15 | 5 | Selection advance on mark read | `gate-demo-reading.mjs` anchored assertion stays green plus a reader-side twin; one mutation test |
| 16 | 5 | Selection advance on mark read | New named river assertion in `gate-keyboard.mjs`; one mutation test. Lands with ACs 13 and 14, as the spec requires. **Re-verified green in phase 6, not re-owned.** |
| 20 | 6 | Read-row retirement | Retirement gate, list layout fixed-point assertion; one mutation test |
| 21 | 6 | Read-row retirement | Same gate, both negative halves in list plus their `'grid: '` twins. Costs two real 30-second wall-clock dwells; two mutation tests |
| 22 | 6 | Read-row retirement | Same gate, manual mark in River detaches immediately; one mutation test |
| 28 | 6 | Read-row retirement | Same gate, grid section: anchor holds position, removal is a column-count multiple, removal stops at the stranded unread card; one mutation test |
| 23 | 7 | Ribbon unread count and suite close-out | New named equality assertion against a mixed read/unread fixture; one mutation test |
| 24 | 7 | Ribbon unread count and suite close-out | Decrement without navigation, undo restores; one mutation test |
| 25 | 7 | Ribbon unread count and suite close-out | `pnpm gate:reader` green, timings entries written, `pnpm test` and `pnpm typecheck` clean, every mutation test recorded in its own phase's execution log |
| 30 | 7 | Ribbon unread count and suite close-out | `gate-sidebar.mjs` mobile viewport: a positive leg each for Manage feeds, Settings and Account, plus an Add feed negative, added beside AC 19's legs and reusing its `selectionCloses` and `tapInDrawer` helpers; the mutation tests AC 30 names. Added 2026-08-27 with RVBD-91 |

## Child issues closed per phase

Each child issue of RVBD-2 is finished by exactly one phase. **The plan does not author Jira issues.**
The session created each phase's task and wrote its key into that phase file's `jira:` frontmatter,
and it carries the epic key here; both are session duties, not plan content. The keys are recorded
below so a reader can get from a phase to its issue without searching Jira by name.

`_overview.md` carries `jira: RVBD-2`, the epic.

| Phase | Phase issue | Closes |
|---|---|---|
| 1 | RVBD-82 | RVBD-11 residue |
| 2 | RVBD-83 | RVBD-16, RVBD-17 |
| 3 | RVBD-84 | RVBD-12, RVBD-13 |
| 4 | RVBD-85 | RVBD-15, RVBD-14 |
| 5 | RVBD-86 | RVBD-76 |
| 6 | RVBD-87 | RVBD-18 |
| 7 | RVBD-88 | RVBD-66, RVBD-91 |

## Cross-phase facts

Three things span phases and therefore cannot live inside one phase file.

### 1. AC 27 splits across two moments, and only one of them closes a phase

**Phase 1 closes on the PRE-deploy half only.** Nick runs
`MONGODB_URL="$(cat ~/.config/riverbed/prod-mongo-url)" node scripts/migrate-layout-article.mjs`
against production over Tailscale BEFORE the narrowed config deploys, and the before and after
counts land in Phase 1's execution log. That log is in-repo and reachable, because it rides the
epic's own code PR.

**The POST-deploy half gates the RELEASE, not any phase.** After the deploy,
`mongosh "$(cat ~/.config/riverbed/prod-mongo-url)" --quiet --eval 'db.users.countDocuments({ layout: "article" })'`
must return `0`, re-running the script and re-checking if it does not. That result is recorded as a
comment on `https://nlvogel.atlassian.net/browse/RVBD-2` (Nick's decision, 2026-08-21), NOT in the
repo, because the deploy is post-merge and this repo forbids doc-only PRs, so no in-repo record of a
post-merge fact is reachable.

The window between the two is open by construction: production runs the old build until the release,
so a user can select Article again in that window. Idempotence makes the post-deploy re-run harmless.
**Phase 1 is not held open waiting for the release half.**

### 2. Phase 5's eight index-keyed rewrites in `gate-keyboard.mjs` are FINAL

AC 13 rewrites eight currently-green index-keyed assertions in `scripts/gate-keyboard.mjs`, because
the selection advance shifts the whole downstream index chain by one. Those rewrites happen ONCE, in
phase 5, and nothing later re-owns them: under AC 22 a manual mark removes its row immediately in
every mode, so phase 6's retirement shifts no index.

**Phase 6 re-runs `gate-keyboard.mjs` and requires it green; it does not re-write and does not
re-revert those eight assertions.** The only thing that re-run can legitimately catch is retirement
disturbing AC 16's scroll-past assertion inside the dwell. A phase-6 diff that touches those eight
assertion strings is a defect, not a correction.

### 3. Phase 4's `gate-sidebar.mjs` selection legs are FINAL, and phase 7 only ADDS beside them

AC 30 puts phase 7 back into `scripts/gate-sidebar.mjs` and into
`src/app/_frontend/reader/ReaderSidebar.tsx`, both of which phase 4 finished. The same rule applies
here as applies to phase 5's index-keyed rewrites: the earlier phase's assertions are settled, and a
later phase's diff that modifies one is a defect rather than a correction.

**What phase 7 must not modify.** The five `selectionCloses` legs phase 4 committed at the gate's
mobile viewport (Recently read, Outbox, All, a folder row, a feed row), the `open-feed` positive, the
`rename-feed` negative that pairs with it, and the AC 17 fallback leg that runs LAST in that block. The
`SELECTION_CLOSE_WINDOW_MS` constant and the inverted-wait shape of the negative are settled too; phase
7's own negative reuses both rather than writing a second mechanism. Phase 7 also does not change
`closeDrawerInto`, `SELECTION_TARGET_TESTID` or `SharedView`, because the host views are not shared
views and AC 30 routes them through `closeMobileForSelection` directly.

**What phase 7 does add.** New `HostNavItem` wiring, an `arrivesAt` call in `HostNavRow`, `tabIndex={-1}`
on three panel containers, and new gate legs appended inside phase 4's mobile block ahead of the AC 17
fallback leg. Phase 7's plan carries the detail; this entry exists so the boundary is visible from
outside that file.

## Files by phase (reference, not a lane map)

There are no lanes, so this is not a file ownership map and it carries no landing order. It is here
so each phase's just-in-time `review-plan` can see at a glance where the phases overlap and read the
current state of a file before approving.

| Phase | Principal files |
|---|---|
| 1 | `reader/shared.ts`, `reader/ReaderRow.tsx`, `functions/readerBootstrap.functions.ts`, `collections/Users/index.ts`, `payload-types.ts`, `scripts/migrate-layout-article.mjs`, `scripts/gate-optimistic-settings.mjs` |
| 2 | `reader/shared.ts`, `reader/shared.test.ts`, `reader/ReaderRow.tsx`, `reader/SavePrompt.tsx`, `scripts/gate-swipe-feedback.mjs`, `scripts/gate-pwa-touch.mjs` |
| 3 | `reader/shared.ts`, `reader/ReaderArticleSheet.tsx`, `reader.tsx`, `scripts/gate-sheet-swipe.mjs` |
| 4 | `components/ui/sidebar.tsx`, `reader/ReaderSidebar.tsx`, `reader/ReaderHistoryView.tsx`, `reader/ReaderOutboxView.tsx`, `scripts/gate-sidebar.mjs` |
| 5 | `reader.tsx`, `scripts/gate-keyboard.mjs` |
| 6 | `reader.tsx`, `reader/shared.ts`, `reader/ReaderItemList.tsx`, a new retirement gate |
| 7 | `reader.tsx`, `reader/ReaderScopeStrip.tsx`, a new ribbon gate, `scripts/gate-reader-timings.json`, and for AC 30: `reader/ReaderSidebar.tsx`, `reader/adapter.ts`, `ManageFeedsPanel.tsx`, `AccountPanel.tsx`, `scripts/gate-sidebar.mjs` |

`src/app/_frontend/reader.tsx` and `src/app/_frontend/reader/shared.ts` are each touched by four
phases. Sequential execution is what makes that free; it would be the whole cost of this epic under
lanes, which is one more reason there are none.

**`reader/ReaderSidebar.tsx` and `scripts/gate-sidebar.mjs` are the phase 4 and phase 7 overlap**, and
that pair is the one place where a later phase edits a mechanism and a gate block an earlier phase
already finished. AC 30 EXTENDS what phase 4 built rather than revising it, so phase 7's edits to both
are additive. Cross-phase fact 3 above states the part of each file phase 7 must leave alone.

## Approval log

2026-08-21 — phase breakdown and AC ownership — approved (round 1, no adjustments)

2026-08-27, AMENDED and returned to `in-review`. The spec gained AC 30 when Nick pulled RVBD-91 into
this epic, and this file contradicted that on three counts: the criteria count and numbering range, the
absence of an AC 30 row and owner, and phase 7's child-issue and file rows. All three are corrected
above, plus the phase 7 ledger line, the phase 4 and phase 7 file overlap, and cross-phase fact 3. The
approval this file carried was for the seven-phase breakdown, which is unchanged; the re-review is for
the AC 30 ownership.

## Review log

2026-08-21 — changes requested — 1 blocking / 2 advisory (round 1)
2026-08-21 — approved — 0 blocking / 0 advisory (round 2)
2026-08-27 — approved — 0 blocking / 0 advisory (re-reviewed because the AC 30 amendment changed the phase set, round 1)
