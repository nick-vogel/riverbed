---
title: Phase 3 — the per-feed sidebar dot subsystem is removed
status: approved
spec: ../../specs/riverbed-feed-add-and-crawl-signal.md
jira: RVBD-81
phase: 3
created: 2026-08-21
updated: 2026-08-23
---

# Phase 3 — the per-feed sidebar dot subsystem is removed

Nick's decision at the approval interview: **clean removal, no replacement indicator.** The
per-feed row simply loses its dot. Unread-count badges remain the sidebar's only per-feed signal,
and the action-bar dot (which phase 2 just fixed) becomes the single new-items signal in the app.

The removal takes the whole subsystem, not just the rendering, because once the render site goes
every layer behind it has zero consumers while still costing a query per read: the derivation
(`dotRule.ts`), the server verdict (`dottedFeedIds` in `computeUnreadSummary`), and the entire
`dots-seen` baseline machinery (collection, module, route, and the `dotsSeenAt` threading through
the bootstrap, the unread route and three reader adapters).

**Terminology warning, and it runs through the whole codebase.** There are TWO unrelated dots:

| | Sidebar dot (THIS phase) | Action-bar dot (phase 2, NOT touched here) |
|---|---|---|
| testid | `sidebar-new-dot` | `new-items-dot` |
| colour token | `bg-ember-strong` | `bg-ember` |
| rendered in | `reader/ReaderSidebar.tsx` | `reader/ReaderActionBar.tsx` |
| gates | `gate-sidebar-dots.mjs`, `gate-dots-a11y.mjs`, `gate-dots-baseline.mjs` (all deleted) | `gate-dot.mjs`, `gate-probe*.mjs` (all KEPT) |

Their comments cross-reference each other. Read the testid before deleting anything.

## AC ledger

- **Closes:** AC 14, 15, 16, 17, 18, 19
- **Closed before this phase:** AC 1-8 (phase 1), AC 9-13 (phase 2)
- **Open after this phase:** none. This phase closes the spec.

## Design questions from the spec

None. The one open question that touches this phase (whether to drop the orphaned `dots-seens`
Mongo collection in dev and prod) is explicitly OUT of scope: the code and config removal lands
here, the data drop is a separate operational step owned by Nick. The risk table below records what
would break if he takes it later.

## Steps

### Step 1 — The sidebar stops rendering the dot  **[claude]**

**Output:** `grep -rn "sidebar-new-dot\|NewDot" src` returns nothing, and `pnpm typecheck` passes.

- `src/app/_frontend/reader/ReaderSidebar.tsx`: delete the `NewDot` function and its docblock,
  both call sites (one on the folder row between the collapsed-rail icon and the folder name, one
  on the feed row between the favicon and the feed title), and the two REQUIRED props
  `folderDots: Map<string, boolean>` and `feedDots: Map<string, boolean>` from
  `ReaderSidebarProps`, the destructure, and every use.
- `src/app/_frontend/reader.tsx`: delete the two `useMemo` call sites that build `feedDots` and
  `folderDots`, the `computeFeedDots` / `computeFolderDots` import, the prose comment that
  references `dotRule.ts`, and the two props passed to `<ReaderSidebar>`.
- `src/app/_frontend/demo.tsx`: delete the `EMPTY_DOTS` constant and the two props it feeds. That
  constant exists only to satisfy `ReaderSidebar`'s two required props and has no other use, so it
  becomes dead the moment they go.
- `src/app/_frontend/FailingMark.tsx`: it carries a PROSE comment cross-referencing `NewDot`'s
  a11y-naming mistake. The file survives; the reference does not. Update the sentence so it no
  longer names a component that no longer exists.

⚠ The `FailingMark.tsx` edit is comment rot, and a diff-scoped review cannot see it. Sweep by
symbol name (`NewDot`), not by reading the diff.

Unread-count badges, favicons, folder chevrons and every other sidebar affordance are untouched.
`ManageFeedsPanel.tsx` is untouched (Nick's decision 4).

**Files touched:** `src/app/_frontend/reader/ReaderSidebar.tsx`, `src/app/_frontend/reader.tsx`,
`src/app/_frontend/demo.tsx`, `src/app/_frontend/FailingMark.tsx`.

### Step 2 — `dotRule.ts` is deleted and the derivation leaves the summary  **[claude]**

**Output:** `grep -rln "dotRule" src scripts` returns nothing (AC 15's command), and
`MONGODB_URL=…/riverbed-rvbd-4 npx vitest run src/lib/unreadSummary.test.ts` passes.

Delete `src/lib/dotRule.ts` and `src/lib/dotRule.test.ts` outright. Per FR-B5 they go OUTRIGHT: no
dead parameters, no empty-map shims, no stubbed exports. AC 15's grep is the proof.

**`isAfter` is the one export with a consumer outside the dot subsystem**, and it is a trap worth
naming. `src/lib/unreadSummary.ts` imports it. But its only call site there is the
new-subscription disjunct inside the `dottedFeedIds` derivation, which this same step deletes, so
after the derivation goes `isAfter` has zero consumers and the file can be deleted whole. **Verify
this before deleting, do not assume it:** `grep -n "isAfter" src/lib/unreadSummary.ts` must show
exactly the import and that one call site. If a second consumer has appeared since, relocate
`isAfter` rather than deleting it.

In `src/lib/unreadSummary.ts`, remove:

- the `dotsSeenAt` parameter from `computeUnreadSummary`'s options and its `normaliseDotsBaseline`
  call, and the exported `normaliseDotsBaseline` itself;
- the arrival-query block that builds `dottedByArrival`;
- the new-subscription block that builds `dottedByNewSub`;
- the `dottedFeedIds` binding and its appearance in all three return sites (the no-subscriptions
  early return, the scoped return, the unscoped return);
- `dottedFeedIds` from BOTH branches of the `UnreadSummary` union.

`subscribedAt` on `SummaryFeed` and `FolderRow` STAYS. It is a plain data field that the adapter's
`FeedRow` also exposes; only the dot rule read it for a verdict.

In `src/lib/unreadSummary.test.ts`, remove the `describe('normaliseDotsBaseline')` block, its
import, and the dangling `'src/lib/dotRule.test.ts'` entry in the `TEST_EXEMPT` array. That entry
is path-existence-agnostic, so it will not throw, which is exactly why it would rot silently.

In `src/app/_frontend/reader/adapter.ts`, remove `UnreadPage.dottedFeedIds` and the comment on
`FeedRow.subscribedAt` that points at `dotRule.ts`.

**Files touched:** `src/lib/dotRule.ts` (deleted), `src/lib/dotRule.test.ts` (deleted),
`src/lib/unreadSummary.ts`, `src/lib/unreadSummary.test.ts`,
`src/app/_frontend/reader/adapter.ts`.

### Step 3 — The `dots-seen` baseline subsystem is deleted end to end  **[claude]**

**Output:** `grep -rln "dots-seen\|dotsSeen\|DotsSeen\|dottedFeedIds\|dotsSeenAt\|sendDotsSeen" src`
returns nothing except the two generated files, which Step 5 regenerates; and
`grep -rn "dotScopeFeedIds\|readItemIds" src scripts` returns nothing. The second grep only comes
clean once Step 2 has also run: `readItemIds` is a parameter name inside `dotRule.ts` and
`dotRule.test.ts`, which Step 2 deletes outright.

Delete outright:

- `src/collections/DotsSeen.ts`, and its import plus its entry in the `collections` array in
  `src/payload.config.ts`;
- `src/lib/dotsSeen.ts` and `src/lib/dotsSeen.test.ts` (exports `readDotsSeenAt` and
  `advanceDotsSeenAt`, with no consumers left after this step);
- `src/app/app-reader.dots-seen.ts`, the whole `POST /app-reader/dots-seen` route (FR-A4).

Strip the threading:

- `src/functions/readerBootstrap.functions.ts` (note the path: `src/functions/`, not `src/app/`):
  the `dotsSeenAt` and `dottedFeedIds` fields on `ReaderBootstrap`, their appearance in the
  unauthenticated early-return object, the `readDotsSeenAt` dynamic import and call, the
  `dotsSeenAt` argument on the unscoped `computeUnreadSummary` call, the `dottedFeedIds`
  derivation, and both appearances of the two fields in the returned object (they are plain
  object-literal properties in both return statements, not a spread).
- `src/app/app-reader.unread.ts`: the `dotsSeenAt: url.searchParams.get('dotsSeenAt')` property and
  its comment. Everything else in that 41-line file is scope handling and stays.
- `src/app/_frontend/readerServerAdapter.ts`: the `dotsSeenAt` member of `fetchUnread`'s scope
  argument and the `dotsParam` it builds, and the whole `sendDotsSeen` transport.
- `src/app/_frontend/reader/adapter.ts`: `listUnread`'s dot-only SECOND positional parameter
  (`dotsSeenAt`), and the optional `markDotsSeen?()` member with its `// --- feed-health dots ---`
  banner.
- `src/app/_frontend/readerFixtureAdapter.ts`: the `dottedFeedIds: []` in its `listUnread` resolve,
  the comment justifying `createdAt: item.publishedAt` by the dot rule being off on `/demo`, and
  the comment block explaining the deliberately-absent `markDotsSeen`.
- `src/app/_frontend/reader.tsx`: the `sendDotsSeen` import, the loader destructure of
  `dotsSeenAt` / `dottedFeedIds`, the `dotsBaseline` and `serverDots` state, the `dotsAdvancedRef`,
  the `dotsSeenAt: dotsBaseline` argument on `fetchUnread`, the `setServerDots` from the response,
  the `await sendDotsSeen()` call, and the two `import.meta.env.DEV` test seams
  `window.__riverbedDotsBaseline` and `window.__riverbedAdvanceDotsBaseline` (their only consumers
  are two gates Step 4 deletes).
- `src/app/_frontend/reader.tsx`, **the two `useMemo` locals orphaned by Step 1** (added during
  implementation, 2026-08-23). Step 1 deletes the `feedDots` / `folderDots` `useMemo` call sites,
  and these two existed only to feed them, so they are left with zero consumers and no step named
  them:
  - `dotScopeFeedIds` — the `useMemo` deriving the applied scope's feed-id set, together with the
    long docblock above it (from "when the selection changes" through "permanently, if the incoming
    read then failed", including the naming note about the separate mark-all `scopeFeedIds`
    helper). Delete the docblock with the binding; it documents a dot-resurrection bug in code that
    no longer exists.
  - `readItemIds` — the `useMemo` deriving read-item ids from `stateById`, with its two-line
    comment above it ("Read state is `stateById`, NOT the absence of a row...").
  - the dangling cross-reference in the `appliedScope` docblock, whose last sentence is
    "See `dotScopeFeedIds`." Strike that sentence only. `appliedScope` itself has other consumers
    and STAYS, as do `stateById` and `folders`.

  **Verify zero consumers before deleting, do not assume it:**
  `grep -n "dotScopeFeedIds\|readItemIds" src/app/_frontend/reader.tsx` must show only the two
  declarations plus the one comment reference. If `riverbed-rvbd-2`'s reader restructure has landed
  in the meantime and given either one a new consumer, stop and re-scope rather than deleting.

Surgical edits in shared files that SURVIVE (do not delete these files):

- `src/lib/adminLabels.test.ts`: remove the `DotsSeen` import and the one `expect` asserting its
  labels. The rest of the file covers other collections.
- `src/app/_frontend/readerFixtureAdapter.test.ts`: remove the assertions that `markDotsSeen` is
  `undefined` and that `dottedFeedIds` is always `[]` scoped and unscoped, and drop the now-extra
  second argument from its 16 `listUnread(<scope>, null)` call sites.
- `src/app/_frontend/demo.tsx`: the same mechanical fix at its TWO `await adapter.listUnread(<scope>,
  null)` call sites (one passing `scopeRef.current`, one passing `{ feed: null, folder: null }`).
  Drop the `, null` second argument at both. ⚠ **Sweep every `listUnread(` call site in `src`, not
  only the files this step already names.** Dropping the second positional parameter from
  `ReaderAdapter` is a signature change, so it breaks callers anywhere; `demo.tsx` is one and was
  found by typecheck rather than by the plan (added during implementation, 2026-08-23). Step 1
  also edits `demo.tsx`, for the unrelated `EMPTY_DOTS` constant.
- `src/access/roles.ts`: PROSE only, inside `ownerOnly`'s docblock. Strike `dotsSeen.ts` from the
  list of callers that carry their own `where` clause. `ownerOnly` itself is used by many other
  collections and does not change.

FR-I4 (demo parity) is satisfied by the fixture-adapter edits: `/demo` keeps running the reader's
own modules.

**Files touched:** `src/collections/DotsSeen.ts` (deleted), `src/lib/dotsSeen.ts` (deleted),
`src/lib/dotsSeen.test.ts` (deleted), `src/app/app-reader.dots-seen.ts` (deleted),
`src/payload.config.ts`, `src/functions/readerBootstrap.functions.ts`,
`src/app/app-reader.unread.ts`, `src/app/_frontend/reader.tsx`,
`src/app/_frontend/readerServerAdapter.ts`, `src/app/_frontend/readerFixtureAdapter.ts`,
`src/app/_frontend/readerFixtureAdapter.test.ts`, `src/app/_frontend/reader/adapter.ts`,
`src/app/_frontend/demo.tsx`, `src/lib/adminLabels.test.ts`, `src/access/roles.ts`.

### Step 4 — The three gates retire, and the harness references follow  **[claude]**

**Output:** `ls scripts/gate-sidebar-dots.mjs scripts/gate-dots-a11y.mjs scripts/gate-dots-baseline.mjs`
reports "No such file" for all three, `grep -rn "gate-sidebar-dots\|gate-dots-a11y\|gate-dots-baseline" src scripts`
returns nothing, and `access-matrix.mjs`, `gate-optimistic-sources.mjs` and `gate-feed-cascade.mjs`
each exit 0.

Delete `scripts/gate-sidebar-dots.mjs` (768 lines), `scripts/gate-dots-a11y.mjs` (269) and
`scripts/gate-dots-baseline.mjs` (340). **Suite membership needs no list edit**:
`scripts/gate-reader-suite.mjs` derives members by scanning the directory for `gate-*.mjs` files
that either navigate to `/reader` or name the reader source, and its `EXCLUSIONS` table is empty.
Deletion removes them automatically.

Then five reference updates. **Three of these are hard couplings that fail closed**, found by
reading the scripts rather than by reasoning about them:

1. **`scripts/gate-optimistic-sources.mjs`** holds `EXPECTED_TRANSPORTS = 19`, an EXACT count whose
   surrounding comment explicitly forbids using a floor. Removing `sendDotsSeen` from
   `readerServerAdapter.ts` drops the derived count to 18, so this gate FAILS until the constant
   becomes 18. Also update the prose list of transports (which names `sendDotsSeen`) and the
   "readerServerAdapter.ts (15)" tally, which becomes 14.
2. **`scripts/_fixture-cleanup.mjs`** carries `['dots-seens', byUser]` in its ordered `plan` array,
   and `requireCollections(plan.map(...))` THROWS on a collection it cannot find. Remove that
   entry, plus the warning comment whose entire subject is the `dots-seen` to `dots-seens`
   pluralization and the same warning repeated inside the error message.
3. **`scripts/gate-feed-cascade.mjs`** has four coupled sites: the `dots-seens` cleanup
   `deleteMany`, the `leftoverDots` count, its addition into the `residue` total, and its
   appearance in the failure message string. Remove all four together; removing fewer leaves an
   undefined in the message.
4. **`scripts/access-matrix.mjs`**: remove the whole `dots-seen` section, one contiguous block
   from its `// --- background-poll Phase 4: the dots-seen baseline (AC 21)` banner to just before
   the `// --- feed-add & crawl-signal Phase 2: the poll-outcomes singleton (FR-S2)` banner that
   follows it. ⚠ **The boundary is the `poll-outcomes` banner, NOT the
   `// --- passwordless section (Phase 2)` banner further down.** Phase 2 of this same epic
   inserted the `poll-outcomes` block between the two, so deleting "up to passwordless" would take
   the access-control block phase 2 just added with it. Verify the banner text in the file before
   cutting; the `poll-outcomes` section is the next banner after `dots-seen` today.
   **Both constants defined inside the `dots-seen` block STAY**: `ADMIN_UNMASKED` (the surviving
   `poll-outcomes` block interpolates it into its own admin-create and admin-delete assertion
   messages, and a comment there explains why one assertion deliberately does not use it) and
   `ABSENT_ID` (the `poll-outcomes` block builds its absent-id PATCH and DELETE paths from it).
   Move both definitions to the top of the `poll-outcomes` block, or leave them where the deletion
   boundary keeps them defined before first use; either way `node scripts/access-matrix.mjs` must
   still exit 0. Everything the block consumes from above (`api`, `assert`, the three tokens, the
   two reader ids, `BASE`) is used elsewhere and stays. FR-S4: one authenticated write endpoint
   disappears from the matrix.
5. **`scripts/gate-reader-timings.json`**: remove the `alwaysRun` entry for `gate-sidebar-dots.mjs`
   and the three timing keys for the deleted gates. ⚠ **KEEP `"gate-dot.mjs"`.** It is the OTHER
   dot. A stale timings key is harmless on its own (an unknown gate simply runs), but the
   `alwaysRun` entry names a file that no longer exists.

**Prose references to the deleted gate FILENAMES: six files, and they span `src` as well as
`scripts`** (widened during implementation, 2026-08-23; the plan originally named only
`gate-cursor-clock.mjs`, and the other five were found by grepping). Find them all with:

```
grep -rn "gate-sidebar-dots\|gate-dots-a11y\|gate-dots-baseline" src scripts
```

⚠ **None of Step 6's ACs would catch these.** AC 16's pattern is `dots-seen|dotsSeen|DotsSeen`,
which does not match `gate-sidebar-dots` or `gate-dots-a11y`; the hyphenation and word order
differ. AC 14's string is `sidebar-new-dot`, different again. The grep above is the only instrument.

- `scripts/gate-cursor-clock.mjs` — names `gate-sidebar-dots` and `gate-dots-a11y` in a comment
  about database state left for them to read.
- `scripts/gate-manage-feeds.mjs` — `serviceWorkers: 'block'`, "matching gate-sidebar-dots and for
  the same reason".
- `scripts/gate-mark-all.mjs` — "Matches gate-sidebar-dots, gate-manage-feeds and
  gate-kick-outcome-latency."
- `scripts/gate-feed-health.mjs` — "the discipline gate-dots-a11y applies to `--ember`".
- `src/app/_frontend/reader/ReaderActionBar.tsx` — the `kick-outcome` JSX comment block, whose
  `role="status"` paragraph ends "`gate-dots-a11y` covers the dot, not this, so nothing else would
  catch its loss."
- `src/app/_frontend/reader/ReaderArticleSheet.tsx` — the comment above `data-sheet-source`, citing
  "gate-sidebar-dots' RESTORE 4" as the gate that exercises the history path.

In every case confirm the reference is comment-only before editing, then reword so the sentence no
longer names a deleted file WITHOUT dropping the reason it exists. Each of these comments justifies
a piece of code that stays; strike the whole sentence and the next reader deletes the code it was
defending. Where the comment's point was "a named gate covers this", the honest rewording is that
NO gate covers it any more.

⚠ **`ReaderArticleSheet.tsx` is more than rot: `gate-sidebar-dots` was the only reader of
`data-sheet-source`.** After the deletion `grep -rn "data-sheet-source" src scripts` shows one write
site and zero readers, so the comment's claim that "without this a gate cannot tell the two paths
apart" becomes false. **Keep the attribute** and say so in the reworded comment, the same posture
the neighbouring `data-outcome` comment already takes for a single-valued attribute. Removing it is
NOT this phase's business. Note the distinction: the `sheetSource` STATE is load-bearing app logic
in `reader.tsx` and `demo.tsx` and is untouched; only the DOM attribute lost its consumer.

**`scripts/purge-gate-residue.mjs` KEEPS its `dots-seens` entries** (the `plan` entry, the
`['_dots-seen_versions', 'dots-seens']` versions pair, and the orphaned-owner sweep list). This is
deliberate and is one of the three files AC 16's expected result records: raw-Mongo residue cleanup
for a collection whose rows survive the code removal. (The other two are comment-only and are
listed in Step 6.) Note the asymmetric naming, which any data step must respect:
the physical collection is `dots-seens` (mongoose pluralizes the slug) while the versions table is
`_dots-seen_versions`.

Do NOT delete `scripts/gate-dot.mjs`, `scripts/gate-probe.mjs` or `scripts/gate-probe-poll.mjs`.

**Files touched:** `scripts/gate-sidebar-dots.mjs` (deleted), `scripts/gate-dots-a11y.mjs`
(deleted), `scripts/gate-dots-baseline.mjs` (deleted), `scripts/access-matrix.mjs`,
`scripts/gate-optimistic-sources.mjs`, `scripts/_fixture-cleanup.mjs`,
`scripts/gate-feed-cascade.mjs`, `scripts/gate-reader-timings.json`,
`scripts/gate-cursor-clock.mjs`, `scripts/gate-manage-feeds.mjs`, `scripts/gate-mark-all.mjs`,
`scripts/gate-feed-health.mjs`, `src/app/_frontend/reader/ReaderActionBar.tsx`,
`src/app/_frontend/reader/ReaderArticleSheet.tsx` (the last six are comment-only rewords).

### Step 5 — Regenerate, and typecheck  **[claude]**

**Output:** `pnpm typecheck` passes with `DotsSeen` absent from `src/payload-types.ts`, and AC 16's
grep over `src` returns nothing.

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm generate:types
pnpm generate:importmap
pnpm typecheck
```

`src/routeTree.gen.ts` regenerates from the deleted route file (TanStack picks it up on the next
dev-server start or route generation, so start the dev server once if the file has not moved).

Neither generated file is hand-edited. Regenerating is also the correct way to resolve a merge
conflict in either of them.

⚠ The regeneration CANNOT run before Step 3 removes the collection, and a green typecheck against a
STALE `payload-types.ts` is not evidence: after a version bump on this repo a stale generated file
once kept `tsc` and 1,073 tests green while the app threw at boot. Regenerate first, then check.

**Files touched:** `src/payload-types.ts` (generated), `src/routeTree.gen.ts` (generated),
`src/importMap.js` (generated).

### Step 6 — Phase close, and the spec closes with it  **[claude]**

**Output:** the five commands below recorded green in the execution log.

```
# AC 14
grep -rln "sidebar-new-dot" src scripts          # expect: no output, exit 1

# AC 15
grep -rln "dotRule" src scripts                  # expect: no output, exit 1

# AC 16
grep -rln "dots-seen\|dotsSeen\|DotsSeen" src scripts
# expect: exactly THREE lines, all in scripts/, all comment-only:
#   purge-gate-residue.mjs      — its dots-seens / _dots-seen_versions entries are
#                                 KEPT on purpose: the physical collection outlives
#                                 the code removal (see Step 4).
#   access-matrix.mjs           — the mongoose-pluralization warning inside the
#                                 SURVIVING poll-outcomes block, added by phase 2
#                                 (commit c69b1b4). It uses `dots-seen` as the worked
#                                 example that justifies the live collection-name
#                                 check right below it. Step 4 item 4 orders the
#                                 deletion boundary to stop before this block, so
#                                 preserving it is this plan's own instruction.
#   gate-optimistic-sources.mjs — the dated EXPECTED_TRANSPORTS changelog entry for
#                                 the 19 → 18 drop, naming `sendDotsSeen` as what
#                                 left. Written BY Step 4 item 1, because that
#                                 constant's own docblock requires a dated entry
#                                 whenever a transport is added or removed.
# AC 16's intent is that no LIVE reference survives. All three are prose. Ratified
# 2026-08-23 as the same call already made for _fixture-cleanup.mjs: keep genuine
# documentation over a literal grep count.

# AC 17's rot half: no comment anywhere still names a deleted gate FILE.
# Not covered by AC 14's or AC 16's patterns, which is why it is its own command.
grep -rn "gate-sidebar-dots\|gate-dots-a11y\|gate-dots-baseline" src scripts
# expect: no output, exit 1

# AC 19. Spec baseline: 69 files, 1090 tests, all passed.
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test
```

The AC 19 count moves in both directions and both are expected: `dotRule.test.ts` and
`dotsSeen.test.ts` leave, and phase 1's and phase 2's new test files arrive. Record the new figures
rather than comparing to 69 / 1090.

**A full `gate:reader` suite run is NOT required by any AC**, and it costs many minutes across
about 69 members. Step 4 runs the three gates that this phase actually edits. If a full sweep is
wanted before the PR, run it as a separate deliberate pass with the lane's own `MONGODB_URL` set
(the suite fails closed without it), and expect the member count to land near 69, above the
`FLOOR_DEFAULT` of 60.

**Files touched:** none.

## Traceability

| Spec AC | Proved by |
|---|---|
| AC 14 | Step 6's `sidebar-new-dot` grep (Step 1 clears `src`, Step 4 clears `scripts`) |
| AC 15 | Step 6's `dotRule` grep, and the two file deletions in Step 2 |
| AC 16 | Step 6's `dots-seen` grep, after Steps 3 and 5, returning exactly three comment-only files: `purge-gate-residue.mjs` (residue entries kept on purpose), `access-matrix.mjs` (phase 2's pluralization warning inside the surviving `poll-outcomes` block, which Step 4 item 4 orders preserved), and `gate-optimistic-sources.mjs` (the `EXPECTED_TRANSPORTS` changelog entry Step 4 item 1 requires). No LIVE reference survives, which is the AC's intent. |
| AC 17 | Step 4's `ls` reporting three missing files, plus the three named gates each exiting 0, plus Step 6's `gate-sidebar-dots\|gate-dots-a11y\|gate-dots-baseline` grep over `src scripts` returning nothing |
| AC 18 | Step 5's regenerate-then-typecheck |
| AC 19 | Step 6's `pnpm test` |

## Risks

| Risk | Why it is real | Mitigation |
|---|---|---|
| `EXPECTED_TRANSPORTS = 19` in `gate-optimistic-sources.mjs` | An EXACT count, and its own comment forbids a floor. It breaks the moment `sendDotsSeen` disappears. | Step 4 item 1 changes it to 18 in the same commit, and the gate is run |
| `requireCollections` / `assertKnown` throw or exit on a missing collection | `_fixture-cleanup.mjs` and `purge-gate-residue.mjs` both fail closed, and every gate that cleans up would fail with them | Step 4 item 2 removes the `_fixture-cleanup.mjs` entry in the same commit. `purge-gate-residue.mjs` KEEPS its entries and still passes, because the physical `dots-seens` collection survives the code removal. |
| Nick later drops the `dots-seens` Mongo collection | `purge-gate-residue.mjs`'s `assertKnown()` would then `process.exit(1)`, since it deliberately still lists it | Flag it as part of the drop: dropping the collection means removing `dots-seens` and `_dots-seen_versions` from `purge-gate-residue.mjs` at the same time. Recorded here because the drop is a separate step owned by Nick. |
| Wrong dot deleted | `gate-dot.mjs` and `gate-dots-*.mjs` differ by four characters, and their comments cross-reference each other | The terminology table at the top of this file. Check the testid (`new-items-dot` vs `sidebar-new-dot`) before deleting anything. |
| Comment rot outside the diff | `FailingMark.tsx`, `access/roles.ts`, `readerFixtureAdapter.ts` and `gate-cursor-clock.mjs` all carry PROSE about mechanisms this phase deletes, and a diff-scoped review cannot see rot in files the diff does not touch | Sweep the repo by symbol name (`NewDot`, `dotsSeen`, `dotRule`, `dotScopeFeedIds`) AND by deleted-gate FILENAME (`gate-sidebar-dots`, `gate-dots-a11y`, `gate-dots-baseline`), over `src` and `scripts` both, not by re-reading the diff. The filename class matches none of the AC greps. |
| `reader.tsx`, `ReaderSidebar.tsx` and `demo.tsx` collide with `riverbed-rvbd-2` | That lane owns `reader.tsx` and `reader/` and is restructuring them in a different direction. Two refactors of `reader.tsx` in different directions once cost a full re-do of two reviewed phases. | If rvbd-2's PR lands first, merge `main` in and re-run the reader gates before opening the PR. See the overview's lane plan. |
| A green typecheck against a stale `payload-types.ts` | It happened on this repo: 1,073 tests and `tsc` stayed green while the app threw at boot | Step 5 regenerates BEFORE it checks, and the checklist requires the regeneration to be evidenced |
| `ABSENT_ID` and `ADMIN_UNMASKED` in `access-matrix.mjs` deleted while still used | Both are defined inside the `dots-seen` block being removed, and the `poll-outcomes` block that phase 2 added below it uses both (absent-id PATCH/DELETE paths, and two assertion messages) | Step 4 item 4 requires both to survive the deletion, and `node scripts/access-matrix.mjs` exiting 0 is the proof |
| A future re-run reads AC 16's 3-file grep as a regression and "cleans up" the two prose hits | Step 4's own required documentation permanently moved this grep from 1 file to 3: item 1 mandates the `EXPECTED_TRANSPORTS` changelog entry naming `sendDotsSeen`, and item 4 mandates preserving the `poll-outcomes` block that carries phase 2's pluralization warning. The count is correct, not rotten, and deleting either comment removes a load-bearing justification. Note this is the OPPOSITE instruction to the comment-rot row above; the two are told apart by provenance, not by pattern. | Ratified 2026-08-23, matching the earlier `_fixture-cleanup.mjs` call: prose keeps its documentation value. Before treating any match here as a regression, run `git blame` on the lines and confirm whether they are dated rationale or live wiring. Only a LIVE reference violates AC 16. |
| The `dots-seen` deletion overshoots into `poll-outcomes` | The plan's original boundary named the `passwordless` banner, which was correct only until phase 2 inserted `poll-outcomes` between the two | Step 4 item 4 now names the `poll-outcomes` banner as the boundary and requires reading the banner text in the file before cutting |

## Verification checklist

- [ ] `grep -rln "sidebar-new-dot" src scripts` returns nothing
- [ ] `grep -rln "dotRule" src scripts` returns nothing
- [ ] `grep -rln "NewDot" src` returns nothing (including the `FailingMark.tsx` prose)
- [ ] `grep -rn "dotScopeFeedIds\|readItemIds" src scripts` returns nothing, including the
      "See `dotScopeFeedIds`." sentence in `reader.tsx`'s `appliedScope` docblock
- [ ] `grep -rln "dots-seen\|dotsSeen\|DotsSeen\|dottedFeedIds\|dotsSeenAt\|sendDotsSeen" src scripts`
      returns exactly three files, all in `scripts/` and all comment-only:
      `purge-gate-residue.mjs`, `access-matrix.mjs`, `gate-optimistic-sources.mjs`
- [ ] each of those three matches is confirmed prose, not wiring: the `access-matrix.mjs` hit is
      inside the surviving `poll-outcomes` block and the `gate-optimistic-sources.mjs` hit is
      inside the `EXPECTED_TRANSPORTS` docblock
- [ ] `ls scripts/gate-sidebar-dots.mjs scripts/gate-dots-a11y.mjs scripts/gate-dots-baseline.mjs` reports three missing files
- [ ] `grep -rn "gate-sidebar-dots\|gate-dots-a11y\|gate-dots-baseline" src scripts` returns
      nothing (six files carried these names in prose; `src` counts, not just `scripts`)
- [ ] `ReaderArticleSheet.tsx` still has `data-sheet-source`, with a comment that no longer claims
      a gate reads it
- [ ] `scripts/gate-dot.mjs`, `scripts/gate-probe.mjs` and `scripts/gate-probe-poll.mjs` still exist
- [ ] `EXPECTED_TRANSPORTS` is 18 and `gate-optimistic-sources.mjs` exits 0
- [ ] `access-matrix.mjs` exits 0 with the `dots-seen` section gone, the `poll-outcomes` section
      still present and still asserted, and `ADMIN_UNMASKED` / `ABSENT_ID` still defined
- [ ] `gate-feed-cascade.mjs` exits 0 with all four `dots-seens` sites removed
- [ ] `node scripts/purge-gate-residue.mjs` still exits 0 with its `dots-seens` entries retained
- [ ] `MONGODB_URL=…/riverbed-rvbd-4 pnpm generate:types` was run BEFORE the typecheck, and `DotsSeen` is absent from `src/payload-types.ts`
- [ ] `pnpm generate:importmap` was run after the `payload.config.ts` change
- [ ] `src/routeTree.gen.ts` no longer carries `/app-reader/dots-seen`
- [ ] `pnpm typecheck` passes
- [ ] `MONGODB_URL=…/riverbed-rvbd-4 pnpm test` passes; new file and test counts recorded
- [ ] `/demo` still loads and its sidebar renders with no dot and no console error
- [ ] The detached dev server started for any gate run was killed by exact PID

## Execution log

### Step 1 — 2026-08-23 — pin: opus (agent adc6efc3ff416d13c)

Implemented as written: `NewDot` and its docblock, both call sites, and the two required props
deleted from `ReaderSidebar.tsx`/`ReaderSidebarProps`; the two `useMemo` sites, the
`computeFeedDots`/`computeFolderDots` import, the `dotRule.ts`-referencing comment, and the two
props to `<ReaderSidebar>` deleted from `reader.tsx`; `EMPTY_DOTS` and its two props deleted from
`demo.tsx`; `FailingMark.tsx`'s prose updated to name the action-bar dot instead of `NewDot`.

Gate:
```
$ grep -rn "sidebar-new-dot\|NewDot" src
(no output, exit 1)
$ pnpm typecheck
(clean, exit 0, no new errors)
```
Tests: `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test` — 74 files, 1146 tests, all
passed.

Write-scope check: `git diff --stat -- src/` touched exactly the four declared files.

**Plan defect found and closed before continuing:** the implementer flagged that deleting the two
`feedDots`/`folderDots` `useMemo` sites orphaned two further `reader.tsx` locals
(`dotScopeFeedIds`, `readItemIds`, plus their docblocks and a dangling cross-reference comment)
that no step's file inventory named. Verified independently (`grep -n "dotScopeFeedIds\|readItemIds"
src/app/_frontend/reader.tsx` showed zero other consumers). Resumed the pinned plan author
(agent aa7f55c9ad0e84ef3) to amend Step 3's `reader.tsx` instructions, Output line, Verification
checklist, and Risks table to cover the removal. Amendment applied and verified by the author
against the live file. This is a plan-body edit, not a review round, so it carries no Review log
entry.

### Step 2 — 2026-08-23 — pin: opus (agent ad1b54a4fe1505af5)

`src/lib/dotRule.ts` and `src/lib/dotRule.test.ts` deleted outright, after confirming the `isAfter`
trap: `grep -n "isAfter" src/lib/unreadSummary.ts` showed exactly the import and the one
new-subscription call site the plan named, and a repo-wide `grep -rn "isAfter" src scripts` found no
consumer outside the two deleted files. In `unreadSummary.ts`: removed the `dotsSeenAt` parameter
and `normaliseDotsBaseline` (export and call), the arrival- and new-subscription `dottedFeedIds`
blocks, and `dottedFeedIds` from all three return sites and both `UnreadSummary` union branches;
`subscribedAt` kept. In `unreadSummary.test.ts`: removed the `normaliseDotsBaseline` describe block
and the `dotRule.test.ts` `TEST_EXEMPT` entry. In `adapter.ts`: removed `UnreadPage.dottedFeedIds`
and its docblock bullet, and the `dotRule.ts`-pointing comment on `FeedRow.subscribedAt` (repointed
the `UnreadItem.createdAt` comment at `probeCursor.ts`, the surviving consumer). Also cleared two
`dottedFeedIds`-naming prose comments in `unreadSummary.ts` inside this step's own declared files,
required for Step 3's whole-repo grep to come clean later.

Gate:
```
$ grep -rln "dotRule" src
(no output, exit 1)
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 npx vitest run src/lib/unreadSummary.test.ts
Test Files  1 passed (1) — Tests  30 passed (30)
```
`grep -rln "dotRule" src scripts` still matches `scripts/gate-sidebar-dots.mjs` (a prose comment) —
expected: that file is deleted by Step 4, and the plan's own Traceability table assigns AC 15's full
`src scripts` proof to Step 6, not Step 2.

Full suite: `MONGODB_URL=…/riverbed-rvbd-4 pnpm test` — 73 files, 1110 tests, all passed (the drop
from Step 1's 74/1146 is exactly `dotRule.test.ts` leaving). `pnpm typecheck` fails with 5 errors, all
in Step 3's declared files (`readerFixtureAdapter.test.ts`, `app-reader.unread.ts`,
`readerBootstrap.functions.ts`) referencing symbols this step removed from `unreadSummary.ts`'s
consumers — expected intermediate state per the plan's own sequencing (typecheck is Step 5's gate,
not Step 2's).

Write-scope check: `git diff --stat` touched exactly the five declared paths (two deletions, three
edits).

### Step 3 — 2026-08-23 — pin: opus (agent a63507f4c6eff2a94)

Deleted outright: `DotsSeen.ts`, `dotsSeen.ts`, `dotsSeen.test.ts`, `app-reader.dots-seen.ts`.
Stripped the `dotsSeenAt`/`dottedFeedIds` threading from `payload.config.ts`,
`readerBootstrap.functions.ts`, `app-reader.unread.ts`, `readerServerAdapter.ts` (incl. the whole
`sendDotsSeen` transport), `reader/adapter.ts` (`listUnread`'s second parameter, `markDotsSeen?()`),
`readerFixtureAdapter.ts`, and `reader.tsx` (all `dotsBaseline`/`serverDots` state, the two DEV test
seams, `advanceDotsBaseline`, and the Step-1-orphaned `dotScopeFeedIds`/`readItemIds` locals plus
their docblocks, verified zero-consumer first per the plan's instruction). Surgical edits landed in
`adminLabels.test.ts`, `readerFixtureAdapter.test.ts` (also dropped the now-invalid second `null`
argument at all 16 remaining `listUnread` call sites), and `access/roles.ts`.

**Second plan defect found and closed:** the `listUnread` signature change broke two call sites in
`src/app/_frontend/demo.tsx`, which was not in Step 3's original file list (present only in Step 1's,
for the unrelated `EMPTY_DOTS`). Resumed the pinned plan author (agent aa7f55c9ad0e84ef3) to add
`demo.tsx` and its two-line fix to Step 3; verified independently. Implementer then applied the fix
and swept `src` for any other multi-argument `listUnread` call — none found.

Gate:
```
$ grep -rln "dots-seen\|dotsSeen\|DotsSeen\|dottedFeedIds\|dotsSeenAt\|sendDotsSeen" src
src/payload-types.ts
src/routeTree.gen.ts
$ grep -rn "dotScopeFeedIds\|readItemIds" src scripts
(no output, exit 1)
```
Both as expected — only the two generated files Step 5 regenerates.

Full suite: `MONGODB_URL=…/riverbed-rvbd-4 pnpm test` — 72 files, 1097 tests, all passed (drop from
Step 2's 73/1110 is `dotsSeen.test.ts` leaving, 12 tests, plus the removed `dottedFeedIds` test).
`pnpm typecheck` — **0 errors** (the 5 known-expected errors from Step 2 are gone; `DotsSeen` still
appears in the stale `src/payload-types.ts` but produces no error since nothing references it —
Step 5's regeneration remains genuinely outstanding, not masked).

Write-scope check: `git status --short` shows exactly the 15 amended-scope paths (4 deletions, 11
edits), matching Step 3's Files touched list as amended.

Flagged for Step 4/5: the checklist item "`/demo` still loads and its sidebar renders with no dot
and no console error" needs a running dev server and is still unverified — will confirm before
phase close.

### Step 4 — 2026-08-23 — pin: opus (agent a51a58b6ed5560aaf)

Deleted `gate-sidebar-dots.mjs` (768), `gate-dots-a11y.mjs` (269), `gate-dots-baseline.mjs` (340);
confirmed `gate-reader-suite.mjs` membership is genuinely directory-derived (73 → 70 members, floor
60 untouched). `EXPECTED_TRANSPORTS` 19 → 18 in `gate-optimistic-sources.mjs`, re-derived
independently (14 `readerServerAdapter.ts` exports + 4 `feedManageActions.ts` exports), prose list
and tally updated. `_fixture-cleanup.mjs`: removed the `dots-seens` plan entry; kept the surviving
`⚠ A COLLECTION NAME THAT DOES NOT EXIST IS AN ERROR, NOT A SKIP` design-rule comment in generic
form rather than deleting it whole as the plan's literal wording suggested, since the plan's real
target (the pluralization narrative) was only that comment's illustration, not its load-bearing
subject — **ratified as correct**, verified myself that no `dots-seen` text remains
(`grep -n "COLLECTION NAME\|dots-seen\|pluraliz" scripts/_fixture-cleanup.mjs` shows only the
generic rule). `gate-feed-cascade.mjs`: all four coupled `dots-seens` sites removed together.
`access-matrix.mjs`: the `dots-seen` block (verified live banner boundaries, lines 397-474) deleted
up to the `poll-outcomes` banner per the corrected Step 4 item 4; `ADMIN_UNMASKED`/`ABSENT_ID`
re-declared at the head of the surviving `poll-outcomes` block, all 6 consumption sites confirmed
resolving before and after. `gate-reader-timings.json`: `alwaysRun` entry and three timing keys
removed; `gate-dot.mjs`'s own key untouched.

**Third plan defect found and closed:** a prose sweep for dangling references to the three deleted
gate FILENAMES (as opposed to the `dots-seen`/`NewDot`/`dotRule` SYMBOLS Steps 1-3 already swept)
turned up six files, not the one (`gate-cursor-clock.mjs`) Step 4 originally named:
`gate-manage-feeds.mjs`, `gate-mark-all.mjs`, `gate-feed-health.mjs` in `scripts/`, plus two in
`src/` the scripts-only sweep would have missed — `ReaderActionBar.tsx` and `ReaderArticleSheet.tsx`.
The `ReaderArticleSheet.tsx` one was a real finding, not cosmetic rot: its comment claimed a gate
distinguished two code paths via `data-sheet-source`, but that gate (`gate-sidebar-dots.mjs`) was
the attribute's only reader, so the claim is now false. Resumed the pinned plan author (agent
aa7f55c9ad0e84ef3) to amend Step 4 with all six files, reworded comments preserving each one's
underlying rationale, and two new Step 6 checklist lines (a `gate-sidebar-dots|gate-dots-a11y|
gate-dots-baseline` sweep over `src scripts`, and a `data-sheet-source` check). Implementer applied
all five remaining fixes (the sixth, `gate-cursor-clock.mjs`, was already done) and reworded
`ReaderArticleSheet.tsx`'s comment to drop the false claim while keeping `data-sheet-source` and
`sheetSource` state intact, per the plan's explicit scoping (removing the attribute is out of scope
for this phase).

Gate:
```
$ ls scripts/gate-sidebar-dots.mjs scripts/gate-dots-a11y.mjs scripts/gate-dots-baseline.mjs
(all three: No such file or directory, exit 1)
$ node scripts/gate-optimistic-sources.mjs   → PASS, exit 0 (18 transports)
$ node scripts/access-matrix.mjs             → all assertions passed, exit 0 (97 assertions)
$ node scripts/gate-feed-cascade.mjs         → 0 failure(s), exit 0
$ grep -rn "gate-sidebar-dots\|gate-dots-a11y\|gate-dots-baseline" src scripts
(no output, exit 1)
$ grep -rn "data-sheet-source" src scripts
src/app/_frontend/reader/ReaderArticleSheet.tsx:161: (one write site, zero readers, as expected)
```
`pnpm typecheck` — 0 errors, run twice (against both the stale and a transiently-regenerated
`payload-types.ts`/`routeTree.gen.ts`, both reverted since Step 5 owns them; the dev-server boot that
regenerated them showed only `dots-seen`-removal content, no unrelated changes — Step 5 is
effectively pre-proven).

Dev server: needed for `access-matrix.mjs`/`gate-feed-cascade.mjs`. Ports 3000/3001 held by sibling
worktrees (`riverbed-rvbd-2`, `riverbed-rvbd-5`), so ran on port 3007 both rounds
(`BASE_URL=http://localhost:3007`). Detached (`nohup … & disown`), parent chain walked to PPID 1 to
confirm detachment before each kill. Round 1 killed PIDs 28572/28566/28541; round 2 killed
45367/45361/45336 — both by exact PID, port 3007 clear after each, sibling servers on 3000/3001
confirmed still listening throughout.

Write-scope check: `git status --short` shows exactly the 14 fully-amended-scope paths (2
deletions, 12 edits). `purge-gate-residue.mjs`, `gate-dot.mjs`, `gate-probe.mjs`,
`gate-probe-poll.mjs`, `reader.tsx`, `demo.tsx` confirmed untouched.

### Step 5 — 2026-08-23 — pin: opus (agent ab85cc9ebbebbbfd9)

`MONGODB_URL=…/riverbed-rvbd-4 pnpm generate:types` then `pnpm generate:importmap` then
`pnpm typecheck`, in order. `payload-types.ts`: 35 lines removed (0 added) — `DotsSeen`/
`DotsSeenSelect` interfaces, the `'dots-seen'` entries in both `Config` collection maps, the
`PayloadLockedDocument` union arm, and the two admin-widget slug unions. No other collection
changed; `id: number` count is 0, confirming the Postgres-fallback corruption did not occur.
`routeTree.gen.ts`: 21 lines removed (0 added) — every `AppReaderDotsSeenRoute` occurrence across
the route map, the type unions, `RootRouteChildren`, and the `declare module` block. Needed a
detached dev server (port 3007, siblings held 3000/3001) to trigger regeneration; parent chain
walked to `launchd` before killing the three exact PIDs. `importMap.js` unchanged (`No new imports
found` — expected, the deleted collection had no custom admin components).

Gate:
```
$ pnpm typecheck                                → exit 0, no output
$ grep -rln "dots-seen\|dotsSeen\|DotsSeen" src → no output, exit 1 (fully clean, no exception)
$ grep -n "DotsSeen" src/payload-types.ts       → no output, exit 1
$ MONGODB_URL=…/riverbed-rvbd-4 pnpm test        → 72 files, 1097 tests, all passed
```

Note (not a defect, already accounted for by the plan): `scripts/` still carries `dots-seen`
strings — `purge-gate-residue.mjs`'s deliberate residue-cleanup entries (per its own Risks-table
row) and two explanatory comments in `gate-optimistic-sources.mjs`/`access-matrix.mjs`. AC 16's full
`src scripts` proof and its expected single-match result are Step 6's, not Step 5's.

Write-scope check: `git status --short` shows exactly the two declared generated files.

### Step 6 — 2026-08-23 — pin: opus (agent a28dfab5db96a191c)

Phase-close verification. All five Output commands and all 19 Verification checklist items run for
real, evidence recorded per item. Full results (five commands, then the checklist) in the agent's
report; summarized here.

**Four of five Output commands passed as expected:** AC 14's `sidebar-new-dot` grep (exit 1), AC
15's `dotRule` grep (exit 1), the deleted-gate-filename grep (exit 1), and AC 19's full suite (72
files, 1097 tests, all passed — up from the spec's 69/1090 baseline as expected, `dotRule.test.ts`
and `dotsSeen.test.ts` leaving and phases 1/2's new files arriving).

**Fourth plan defect found and closed:** AC 16's grep returned 3 files, not the expected 1
(`purge-gate-residue.mjs` plus `access-matrix.mjs:447` and `gate-optimistic-sources.mjs:518`).
Verified both extras are comment-only (zero code references) and both are deliberate consequences
of the plan's OWN Step 4 instructions: `access-matrix.mjs`'s pluralization warning is phase 2's
(commit `c69b1b4`), preserved intact because Step 4 item 4 stopped the deletion boundary at the
`poll-outcomes` banner; `gate-optimistic-sources.mjs`'s changelog entry is Step 4's OWN required
documentation of the 19→18 count change (commit `a094d11`). Confirmed via `git blame` on both
ranges. Resumed the pinned plan author (agent aa7f55c9ad0e84ef3) to amend AC 16's expected result
(Step 6 Output, Traceability table, Verification checklist) from "1 file" to "3 files, with
provenance", and to add a Risks-table row distinguishing this preserve-and-document case from the
comment-rot sweep-and-delete case, since the two give opposite instructions on similar-looking
evidence. Amendment verified by the author against both `git blame` results.

**The `/demo` browser check (the one item still open going into this step) — performed for real and
passed.** Headless Chromium via Playwright against a detached dev server: 0 `sidebar-new-dot`
elements, 0 `bg-ember*`-classed elements inside the sidebar, a computed-style sweep of all 4
rows found no small round textless child on any row, 0 console errors/warnings/uncaught
exceptions/failed requests. Screenshot confirmed visually: unread badges intact, favicons and
titles adjacent with nothing between them.

**Every other checklist item passed on independently-run evidence** (not re-derived from the five
Output commands): the three deleted gate files absent (`ls`, exit 1 for all three);
`gate-dot.mjs`/`gate-probe.mjs`/`gate-probe-poll.mjs` present; `EXPECTED_TRANSPORTS` is 18 and its
gate exits 0; `access-matrix.mjs` exits 0 with `poll-outcomes` intact and both constants defined
before use; `gate-feed-cascade.mjs` exits 0; `purge-gate-residue.mjs` exits 0 with its entries
retained (live scan found `dots-seens`/`_dots-seen_versions` rows, `assertKnown` did not throw);
`generate:types`/`generate:importmap` both independently re-run to zero diff, proving currency
rather than staleness; `routeTree.gen.ts` clean; `pnpm typecheck` exit 0; dev server killed by exact
PID (walked to `launchd`), sibling worktrees' servers on 3000/3001 confirmed unaffected.

**Spec baseline for the log: 72 files, 1097 tests** (was 69/1090 at spec time).

Write-scope check: `git status --short` empty — this step writes no code, per its own declaration.

## Review log

- 2026-08-23 — review-plan round 1 — REQUEST CHANGES — 1 blocking, 1 advisory, 1 register. Blocking: Step 4 item 4's `access-matrix.mjs` block-boundary and `ADMIN_UNMASKED` claims were stale (phase 2 round 3 inserted a new `poll-outcomes` access block between the boundary the plan named). Fixed by the pinned plan author. Advisory logged to `docs/review-findings.md`. Register (Step 3 "spreads" wording) applied once.
- 2026-08-23 — review-plan round 2 (verification of round 1's fix) — APPROVE — 0 blocking, 0 advisory. Confirmed the new block boundary, `ADMIN_UNMASKED`/`ABSENT_ID` disposition, and Step 3 wording all match the live `scripts/access-matrix.mjs` and `readerBootstrap.functions.ts`, with no new ambiguity introduced.
- 2026-08-23 — review-code round 1 (commit range `4adc209..HEAD`) — APPROVE — 0 blocking, 3 advisories, 1 register. Independently re-verified every Execution-log claim (isAfter, dotScopeFeedIds/readItemIds, ADMIN_UNMASKED/ABSENT_ID, data-sheet-source, EXPECTED_TRANSPORTS=18) and every AC 14-19 proof command; whole-repo symbol sweep found zero surviving references outside the two ratified `access-matrix.mjs`/`gate-optimistic-sources.mjs` comment lines. Advisories (orphaned `appliedScope` state, spec AC 16's stale expected-result text, `_fixture-cleanup.mjs`'s lost remediation hint) logged to `docs/review-findings.md`. Register (`FailingMark.tsx` antecedent/wrap) applied once. This closes the epic's last phase; the spec closes with it.
