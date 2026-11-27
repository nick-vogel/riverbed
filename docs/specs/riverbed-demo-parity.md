---
title: Demo parity and re-entry
status: approved
asana: 1217226262467993
created: 2026-08-05
updated: 2026-08-10
---

# Riverbed — /demo parity and re-entry

## ⚠ AMENDMENT, 2026-08-08 — the base moved, and phases 1 and 2 are re-applied onto it

**Status returns to `in-review` for this amendment.** Nothing below it is retracted: the deliverable,
the user stories and AC 7 to AC 27 stand as written. What changed is the tree the work sits on, and
that changes AC 1, AC 2 and AC 4.

### What happened

Phases 1 and 2 were built and reviewed on a branch off a `reader.tsx` that `main` has since replaced.
`main` merged **PR #40, "Optimistic mutations across the reader"** (+12,442 lines), which added
roughly 1,280 lines to `reader.tsx` and extracted its OWN modules: `sidebarTree.ts`,
`optimisticMutation.ts`, `mutationTransports.ts` and `swipeExit.ts`. Phase 1 had meanwhile moved
roughly 2,760 lines OUT of the same file into presentational modules.

Two large refactors, one file, different directions. `git merge origin/main` produces ten conflicts,
two of them several hundred lines, and the conflicting regions are exactly the code each side moved.

**Decision (Nick, 2026-08-08): re-apply phases 1 and 2 onto `main`, rather than replay `main` onto the
branch.** `main` is shipped and its optimistic-mutation work is correct and gated; this branch is not
shipped. Re-extracting from `main`'s newer `reader.tsx` is work we have now done once and understand,
and phase 2's route, fixture adapter and gates carry over nearly unchanged. The superseded branch
stays on GitHub as `feat/demo-parity` (PR #39), so nothing is lost.

Work continues on `feat/demo-parity-on-main`, in the `demo-rebase` worktree.

### AC 1 — the manifest inventory grows, and one file is SPLIT rather than moved

`main`'s three PURE modules become manifest modules. They render no DOM, so `rendersDom: false`, and
AC 26(b) exempts them from the runtime testid assertion exactly as it exempts `shared.ts`. The
qualifying test is the one **AC 1(d) and AC 4(a) actually run, and this sentence no longer restates
it** *(the restatement was deleted 2026-08-10; see "The boundary rule has ONE statement" below)*. Read
those two criteria. All three modules were checked against `main` at `7899ff9` and all three pass.
*(This sentence used to credit AC 26(b) with the JSX test. AC 26(b) runs a runtime testid assertion;
the JSX half belongs to AC 1(d).)*

| Module | Why it qualifies |
|---|---|
| `reader/sidebarTree.ts` | pure tree reconcilers and the three sidebar row types; no DOM, no fetch, no environment read |
| `reader/optimisticMutation.ts` | the pure mutation state machine; it names the transport only in comments |
| `reader/swipeExit.ts` | the pure swipe-exit decision |

`sidebarTree.ts` has no import statements at all today. That stops being true under this work, because
collision 1 below moves its three exported types to `reader/adapter.ts` and it imports them back, so
the import count is deliberately not the criterion above.

**`reader/mutationTransports.ts` is SPLIT THREE WAYS, not two** *(decided by Nick 2026-08-08; the
first draft of this amendment moved the file whole, the second split it in two, and BOTH still put
`fetch` in the manifest graph. The three-way split is the first version measured rather than
reasoned. See "Measured, not reasoned" below.)*

The file is not purely a transport. Of its **fifteen exports**, four call `fetch`: `sendMark`,
`sendSave`, `sendUserPref` and `sendFolderRename`. The other eleven are pure and are used throughout
the mark and save flows that become manifest modules: the key builders `markKey`, `saveKey`,
`userPrefKey`, `subscriptionKey` and `folderNameKey`, the reconcilers `restoreRemovedRow` and
`markCountDelta`, and the types `MarkAction`, `SaveResponse`, `UserPrefField` and `SubscriptionField`.
`reader.tsx` imports **fourteen** of them from one place today.

**Why two halves are not enough, and this is the measured part.** Every key builder needs the route
string its request uses, which is the whole point of building the key from the same constant.
`MARK_ROUTE`, `SAVE_ROUTE`, `userRoute` and `folderRoute` are private locals in the file, but
**`subscriptionRoute` is imported from `src/lib/feedManageActions.ts`, which calls `fetch` four
times.** So a two-way split hands `subscriptionKey` to the pure manifest module and drags a fetching
module in behind it. `node scripts/measure-module-graph.mjs` reports exactly this and nothing else:
`mutationTransports.ts` is the ONLY file under `reader/` whose transitive graph reaches the network,
and it reaches it twice, once through its own four calls and once through `feedManageActions.ts`.

**The route strings become their own pure module**, which both sides import:

| Destination | Contents | Manifest? |
|---|---|---|
| `src/app/_frontend/readerRoutePaths.ts` **(new)** | `MARK_ROUTE` and `SAVE_ROUTE` (constants) plus `userRoute`, `subscriptionRoute` and `folderRoute` (builders) — five pure route paths, zero imports | not a manifest module, but legal in the graph: it is pure, so AC 4(a) is satisfied. **It is NOT a route file under AC 3**, which means a file calling `createFileRoute`; it is named `RoutePaths` rather than `Routes` so the two cannot be confused |
| `src/app/_frontend/reader/mutationKeys.ts` **(new)** | `markKey`, `saveKey`, `userPrefKey`, `subscriptionKey`, `folderNameKey`, `restoreRemovedRow`, `markCountDelta`, and the types `MarkAction`, `SaveResponse`, `UserPrefField`, `SubscriptionField` | **yes**, at `rendersDom: false` |
| `src/app/_frontend/readerServerAdapter.ts` **(new)** | `sendMark`, `sendSave`, `sendUserPref`, `sendFolderRename`, plus the read operations | no — it fetches, and it sits outside `reader/` for that reason |

`src/lib/feedManageActions.ts` **stops declaring `subscriptionRoute` and imports it** from
`readerRoutePaths.ts`, so there is one home for the string and no cycle: `readerRoutePaths.ts` imports
nothing, and nothing pure imports `feedManageActions.ts`.

**The route module sits at `src/app/_frontend/readerRoutePaths.ts`, NOT under `src/lib/`, and the reason
is mechanical** *(placement decided 2026-08-08 after review round 3)*.
`scripts/gate-optimistic-sources.mjs` walks `CLIENT_TREE = 'src/app/_frontend'` and nothing else, and
it **fails outright** when the `'/app-items/mark'` literal occurs zero times in the files it walked,
with the message "the literal does NOT occur in … — the check above is passing vacuously". Put
`MARK_ROUTE` under `src/lib/` and the gate can no longer see the literal anywhere, so its
anti-vacuity half fires and no re-pointing of `ALLOWED` can satisfy it. Inside `_frontend/` the gate
sees it, `ALLOWED` re-points to this file, and the vacuity check keeps working. It sits one level
above `reader/` for the same reason the two adapters do: AC 1(b)'s directory sweep never sees it. `src/lib/unreadOrder.ts`, which
`restoreRemovedRow` needs, was measured as a clean leaf with no edges at all, so it carries no risk.

`optimisticMutation.test.ts` imports `markCountDelta` and `restoreRemovedRow` from the split file, so
it re-points to `reader/mutationKeys.ts` in the same commit. `optimisticMutation.ts` itself imports
nothing from any of the three and is unaffected.

*Verify:* **AC 3 and AC 4(a) pass over the post-split tree** *(restatement deleted 2026-08-10; this
clause used to spell the marker list out, and it went stale when AC 4(a)'s marker set changed. See
"The boundary rule has ONE statement" below)*. Before the split, exactly one module under `reader/`
fails them, and that one is the file this split dissolves.

### Measured, not reasoned — how the remaining structural claims were established

**This amendment stalled twice for the same reason, and the fix was a decision about method, not
about topology** (Nick, 2026-08-08, after review round 2 declared a stall under PIPELINE.md). Round 1
found three claims about `main` that were false. Round 2 found the same class of error inside the
corrections for them. Both rounds' root cause was identical: the structural claims were reasoned
rather than executed.

So the claims below come from **`scripts/measure-module-graph.mjs`**, run against `main` at
`7899ff9`. It resolves every static `import`/`export ... from` in `src/` (including the `@/*` and
`@payload-config` aliases), walks the transitive graph, and reports per module what it reaches. It is
the measurement half of the gate AC 3, AC 4(a), AC 26 and AC 27 all need; **Phase 1 turns it into
`scripts/gate-module-boundary.mjs`**, which reads the manifest and fails. It is checked in
deliberately: a gate that grows out of a measurement can be trusted, and one written from prose that
was already wrong twice cannot.

What it measured, all of which the ACs below now state as fact rather than expectation:

- **`mutationTransports.ts` is the only module under `reader/` that fails AC 3 or AC 4(a).** The other
  eight pass both *(marker list deleted 2026-08-10; it restated AC 4(a) and went stale when AC 4(a)'s
  marker set changed. See "The boundary rule has ONE statement" below)*. That is a
  stronger result than the amendment previously claimed for three modules and had not checked for
  the other five.
- **`demo.tsx` reaches 4 of the 9 modules; `reader.tsx` reaches 8 of 9.**
- **`ArticleView.tsx` is imported ONLY by `demo.tsx`, and `KeyboardHint.tsx` ONLY by `reader.tsx`.**
  Both are listed in this spec as existing modules that join the manifest as-is, so **AC 26 and AC 27
  each fail against `main` today, on one module apiece.** Neither review round found this; nothing
  short of walking the graph would. See AC 26 and AC 27, which now carry it as the gate's negative
  control rather than as a surprise for the planner.
- **There are no dynamic imports with a computed specifier anywhere in `src/`**, so the graph walk is
  complete and the measurement has no blind spot to disclose.
- **39 route files** carry `createFileRoute`, which is AC 3's mechanical definition.
- **The tool's boundary is `src/` only.** `video/` and `scripts/` are not walked, so an AC 17-style
  claim about `video/Walkthrough.tsx` is outside what it measures and still needs its own check. The
  standing rule below is therefore scoped to claims about `src/`.
- **Four test files** sit under `reader/`, all `*.test.ts`. There is no `*.test.tsx` yet, which is why
  AC 1(b)'s exclusion rule had to be widened before Phase 1 creates the first one rather than after.

**`readerServerAdapter.ts` does NOT exist on `main` and is CREATED by the re-applied Phase 1**
*(correcting the first draft of this amendment, which asserted it already existed; it existed only on
the superseded `feat/demo-parity` branch)*. Verified at `7899ff9`:
`grep -rn "readerServerAdapter\|ReaderAdapter" src/ scripts/` returns zero hits. Its exact path is
`src/app/_frontend/readerServerAdapter.ts`, deliberately one level above `reader/` so that AC 1(b)'s
"every file under `src/app/_frontend/reader/`" sweep never sees it and AC 3's import-boundary walk
never has to special-case it. **Ordering constraint for the planner: the adapter exists before the
four `send*` functions can fold into it**, so Phase 1 creates it as part of the seam work rather than
as a side effect of the split. AC 5 names the file in its Verify clause so the deliverable is
checkable rather than implied.

The split earns the thing the wholesale move was reaching for: the fixture adapter can supply the
same four operations, so **`/demo` gets the optimistic behaviour too**, instead of being the one route
where a mutation waits on a round trip it does not have. That is now a stated deliverable with its own
acceptance criterion (**AC 28**) and its own line in the budget, rather than a benefit claimed in
prose and proven by nothing.

### AC 2 — five gates join, one is rewritten, and the derived total is 65

`main` added `gate-optimistic-mark`, `gate-optimistic-save`, `gate-optimistic-settings`,
`gate-optimistic-sources` and `gate-optimistic-feeds`, and rewrote `gate-swipe-feedback`.
`gate-swipe-feedback` already navigated to `/reader`, so it was already a member and the suite grows
by **five, not six**. They are named here because they are the sharpest test of this reconciliation:
they assert optimistic behaviour that must survive being re-expressed across `ReaderSidebar`,
`ReaderRow`, `ReaderItemList` and `ReaderToolbar`.

**No rule changes, but the membership was recomputed rather than assumed.** Applying AC 2's derived
rule mechanically to `scripts/` at `7899ff9` gives **63 gates that navigate to a `/reader` URL plus 2
that read `src/app/_frontend/reader.tsx` as a file without navigating, so 65 members.** The old count
reproduces exactly on the old base (59 + 1 = 60), which is what makes 65 trustworthy rather than
merely recomputed.

**`gate-optimistic-sources.mjs` does NOT navigate** *(correcting the first draft of this amendment,
which said all six drive `/reader`)*. It has no `goto` and no `waitForURL`. It reads `reader.tsx` as a
file and parses it as a TypeScript AST, so it joins through the SECOND half of the derived rule.
There are therefore **two** pure static members, not one, and AC 2's parenthetical is corrected to
name both: `gate-capture-consumers.mjs` and `gate-optimistic-sources.mjs` spawn no browser and make no
HTTP call, so neither needs the seeded server.

**That gate is also the one this work cannot avoid editing, and the edits are substantive.** It pins
path literals, derived counts, a map of function names and an anchor ordering, all against files this
work moves. **The couplings are enumerated in the Appendix, not here**, because they are gate
internals and AC 2 no longer names any as an acceptance criterion; the Appendix is their single home,
and an earlier version of this paragraph disagreed with it about which file `ALLOWED` re-points to.
What AC 2 requires is the property: the phase file enumerates the couplings before editing anything,
records each edit and its reason, and re-runs the gate green.

**The baseline to hold is `main`'s, not the superseded branch's.** The first draft of this amendment
recorded `pnpm test` as **744 passed / 49 files** on `main` at `7899ff9` with `pnpm typecheck` at
exit 0. The 49-file half is confirmed (`find src -name "*.test.ts*"` returns 48 plus one under
`video/`); **the 744 test count is NOT independently confirmed** and must not be treated as measured.
Phase 1 pastes the actual `pnpm test` and `pnpm typecheck` output at `7899ff9` into the phase file
**before any code moves**, so the floor is evidence rather than assertion. A lower test count after
the re-application means something from `main` was dropped.

### AC 4 — the seam now covers mutation, not only reads

Folding the four `send*` functions into the adapter extends `ReaderAdapter` past reads and item
actions to the optimistic mutation surface. **AC 4(b)'s divergence RULE is unchanged** — the two
routes still differ only through adapter-supplied nav items and the typed capability object — but
**AC 4(b) gained a new requirement in this amendment**: capability completeness is compiler-enforced,
which is Phase 1 work. It was promoted there from an ungated note, and saying "AC 4(b) is unchanged"
would put it straight back into the state that promotion exists to fix.

**AC 4(a) needs no exemption for the split, which is the point of the split** *(reworded 2026-08-09;
this sentence used to say "gains no allowlist entry", which presupposed an allowlist artefact that
never existed, and AC 4(a) now states outright that there is none)*. `readerServerAdapter.ts`
fetches and is never a manifest module, so it never enters the manifest's transitive import graph;
`reader/mutationKeys.ts` is pure and is safe to be in it. Had the transport moved whole, the pure key
builders would have arrived inside a fetching file and AC 4(a) would have needed weakening to
accommodate the fix meant to preserve it.

### The manifest gains two modules the first draft did not list

Both are `rendersDom: false`, and both are required by decisions this amendment makes rather than by
anything `main` did:

- **`reader/adapter.ts`** — collision 1 below names it as the new home of `FolderRow`, `FolderOption`
  and `FeedRow`, but the "Modules to create" list never carried it, so AC 1's gate (b) would flag it
  as an unlisted file under `reader/`. It is added to that list.
- **`reader/mutationKeys.ts`** — the pure half of the split in AC 1 above.

**The two adapters both sit OUTSIDE `reader/`, and neither is a manifest module**
*(the fixture adapter's disposition added 2026-08-08; only the server one had been named)*:

| File | Role | Why it is not a manifest module |
|---|---|---|
| `src/app/_frontend/readerServerAdapter.ts` | the fetching implementation of the seam, and the home of the four `send*` transports | it fetches, which AC 4(a) forbids anywhere in the manifest graph |
| `src/app/_frontend/readerFixtureAdapter.ts` | the in-memory implementation, including AC 28's four mutation operations and its `defer` hook | manifesting it would make AC 27 require `/reader` to import the DEMO's fixture adapter |

Both sit one level above `reader/` so AC 1(b)'s directory sweep never sees them and AC 3's
import-boundary walk never has to special-case them. The manifest modules import the seam's TYPES
from `reader/adapter.ts`; neither adapter implementation is ever imported by a manifest module.

### One collision the planner must size (the second was not real)

1. **`FolderRow`, `FolderOption` and `FeedRow` have two homes.** `main` declares all three in
   `sidebarTree.ts`, and `reader.tsx` imports them from there; this work declares them in
   `reader/adapter.ts`. `adapter.ts` wins, because AC 3 requires the shapes to live where every shared
   module can import them without reaching a route file. `sidebarTree.ts` imports them from there,
   which is why its "no imports at all" property is not the criterion in the AC 1 table.
2. ~~`reader/shared.ts` was extended independently on both sides.~~ **Withdrawn: there is no
   collision.** `shared.ts` was last changed by `e215933` (PR #34), and PR #40 added seven files under
   `reader/` without touching it. Only this work extends it, so the branch's additions apply cleanly.
   `shared.ts` on `main` still exports `rowSwipeAction` and does **not** yet carry `ROW_HEIGHTS`,
   `SWIPE_MAX_TRAVEL_PX` or `OUTBOX_STALLED_AFTER_MS`, exactly as the module manifest section assumes.

### ⚠ The base moved by FOUR merges, not one — PR #38 deleted the breakpoint this spec pins to

The first draft of this amendment addressed PR #40 alone. `main` at `7899ff9` also carries **PR #37**,
**PR #38** and **PR #41**. One of them invalidates an approved AC.

**`MOBILE_BREAKPOINT` no longer exists.** `grep -rn "MOBILE_BREAKPOINT" src/` returns nothing. PR #38
(`5d8c7b7`, merged *before* #40) replaced the px literal in `src/hooks/use-mobile.tsx` with
`mdMediaQuery()` from `src/lib/breakpoint.ts`, which reads `--breakpoint-md: 48rem` off the stylesheet
at runtime. That was deliberate and is documented in the module: `rem` in a media query resolves
against the browser's default font size, so at Chrome's "Very large" (24px) the `md` boundary is
**1152px, not 768px**, and a px literal silently disagrees for exactly the low-vision readers most
likely to have raised their font. The same PR records what the old literal cost: the reader's sidebar
rendered its desktop branch into a `display:none` element and the primary navigation became
unreachable, with nothing thrown and nothing logged.

**So the design checkpoint's "768 is the switch, matching `MOBILE_BREAKPOINT`, so the CSS and the gate
agree on one number" is no longer true, and there is no single number to agree on.** The reasoning
behind that bullet survives intact and in fact gets stronger: the frame's height switch must fire at
the same boundary the sidebar's drawer switch fires at, or the frame changes height at one width while
the sidebar flips at another. Only the mechanism changes.

**Resolution (Nick, 2026-08-08): the frame follows the `md` boundary, not a px literal.**

- The 520/540 switch is expressed as the Tailwind **`md:` variant** on the frame's height class, so it
  is the same `@custom-variant md (@media (width >= theme(--breakpoint-md)))` the rest of the app
  uses. This composes with the existing `layout.sizing` rule that the class must be a **literal in
  scanned source**, never interpolated from the numbers.
- Any JavaScript that must agree with it calls **`mdMediaQuery()`**, never `innerWidth` against a
  literal — the rule `src/lib/breakpoint.ts` exists to enforce.
- **AC 18 and AC 21 are amended** to assert at the boundary the stylesheet defines rather than at a
  hard 768. Their gates derive the boundary the same way, so a future theme edit moves the assertion
  with the product instead of against it.
- `useIsMobile()` still returns `false` on first render (its state starts `undefined` and the hook
  returns `!!isMobile`), so the existing argument for why the route must not derive the frame height
  by reading width at runtime is unchanged and still correct.
- The **PR #38 dependency is discharged** by this amendment. It merged, and this spec now sits on it.

PR #37 (landing copy) and PR #41 (admin fonts) are merged and carry no AC consequence; #37's own
dependency entry is updated to record that it landed.

### The branch and the lane brief are renamed

The work is on **`feat/demo-parity-on-main`**, in the `demo-rebase` worktree, off `main` at `7899ff9`.
Constraints and Decisions both still said `feat/demo-parity`, and both named a lane brief at
`docs/lanes/demo-parity.md` that does not exist in this worktree (`docs/lanes/` holds only
`outbox.md`) — which made AC 23's "the lane brief is deleted" unrunnable. **Resolution (Nick,
2026-08-08): this worktree gets `docs/lanes/demo-rebase.md`**, carrying the superseded lane's durable
findings forward, and AC 23 re-points at it. That keeps PIPELINE.md's extract-before-delete
precondition satisfiable rather than discarding findings the superseded branch holds.

The superseded branch stays on GitHub as `feat/demo-parity` (PR #39, draft), so nothing is lost.

### What this amendment does NOT change

AC 3, AC 5, AC 6 and AC 7 through AC 27 stand as written, except that **AC 5 gains a Verify clause
naming `readerServerAdapter.ts`**, **AC 18 and AC 21 swap their 768 literal for the `md` boundary**,
**AC 23 re-points its lane brief**, and **AC 26 is restated as a property with the reachability
gaps owned by the phase file**. **AC 28 is added** to Phase 2. The deliverable is unchanged: `/demo` renders the
product through a data seam, with every difference expressed as a capability flag or an absent adapter
item.

## Problem / Goal

The StoryBrand brief rests the entire authority argument on `/demo`: registration sits behind a
waitlist, so "the product is the proof" only works if the demo IS the product. It is not. `/demo`
was hand-rebuilt during the UI overhaul (Phase 5, commit `53a39fe`) and has not tracked the reader
since: it still shows per-feed River/Triage modes (removed by reader v2), still ships a "Dismiss"
button the product deleted, has no density or layout controls, no keyboard shortcuts, no swipe, no
toolbar, no scope strip, and a sidebar missing every nav row, favicon, dot and health mark. It
ignores the marketing theme toggle, has zero responsive classes (a fixed 224px sidebar on a 375px
viewport), and the only link out is the waitlist CTA — a visitor cannot leave gracefully
(Asana `1217199819184404`).

The root cause is structural. `/demo` is a parallel hand-built shell sharing only five components
with the reader, so every reader change silently widens the gap. This spec fixes the structure:
componentize the reader's reading surface, put a data-adapter seam behind it, render `/demo` as the
real reader against an in-memory fixture adapter, and wrap it in the marketing site's chrome. One
implementation, two adapters, with an import-boundary rule that makes a future re-fork fail to
build rather than merely fail a grep.

Driving Asana tasks: `1217199819184404` (no way back to the homepage) and Nick's report that
`/demo` no longer matches the product (2026-08-05; no vault note existed, captured here). Related
but excluded: `1217199819162278` (homepage never links `/demo`) is in flight as PR #37;
`1216915654884291` (demo video dark mode) shipped in v1.5 Phase 5 and was closed 2026-08-05.

## User stories

- **S1 — As a site visitor**, I want the demo to be the actual current reader running on sample
  data, so that what convinces me is the real product, not a stale replica. → AC 7–15, 17, 28
- **S2 — As a visitor on a phone** (most arrivals from a shared link), I want the demo to work at
  phone width with the same touch interactions as the product, and to be usable with assistive
  technology, so that the authority proof is not a broken layout. → AC 11, 12, 20, 21, 24
- **S3 — As a visitor who has seen enough**, I want a plain way back to the rest of the site that
  is not the waitlist CTA, and a waitlist link that actually lands where it says, so that leaving
  the demo does not require pretending to convert. → AC 18, 19, 25
- **S4 — As a visitor who chose a theme** on the marketing site, I want `/demo` to respect that
  choice, so that the site reads as one product. → AC 6
- **S5 — As Nick-as-operator**, I want the demo and the reader to be one implementation behind a
  data seam, with a boundary the compiler enforces, so that every future reader feature reaches the
  demo with zero extra work and the demo cannot silently re-fork.
  → AC 1–6, 26, 27 (infrastructure ACs, motivated by this story)
- **S6 — As Nick-as-marketer**, I want the demo to stay stateless and correctly instrumented
  (`demo_start` / `demo_save`, never `save_created`), so that funnel analytics stay honest and the
  "nothing here is saved" promise stays true. → AC 15, 16, 22

## In scope

- **Componentizing the reader's reading surface.** `src/app/_frontend/reader.tsx` is today a single
  `ReaderPage()` function with 78 `useState` calls and 22 inline `fetch(` calls. The
  views `/demo` needs become modules under `src/app/_frontend/reader/`, listed by exact path in the
  module manifest (AC 1). That manifest IS the budget.
- A data-adapter seam behind those modules: `/reader` uses the server adapter, `/demo` an
  in-memory fixture adapter. The adapter also supplies the theme preference (AC 6).
- An **import-boundary rule** enforced by a source-level gate: no manifest module may import a
  route file (AC 3). This is what makes the parity structural rather than declarative.
- `/demo` rebuilt on the shared modules, replacing the hand-built body of `demo.tsx`.
- Full mobile parity for `/demo`, including the off-canvas sidebar drawer and swipe.
- `/demo` rendered inside `MarketingLayout` (`src/components/MarketingLayout.tsx`) — nav, wordmark
  → `/`, footer, theme toggle — with the demo banner and its waitlist CTA retained inside the demo
  surface. `MarketingLayout` gains a published drawer-open signal (AC 20); `menuOpen` is private
  state today (`MarketingLayout.tsx`'s `menuOpen`).
- Fixing the site's bare waitlist anchors so the demo's exit link lands (AC 19).
- A reader regression suite runner (none exists today) plus rewrites of the gates coupled to
  `demo.tsx`'s or `reader.tsx`'s current shape.
- Closing Asana `1217199819184404`.

### The module manifest (this IS the budget)

A single checked-in manifest at **`src/app/_frontend/reader-modules.json`** lists **exact file
paths**, not prose. AC 1, AC 3, AC 4, AC 26 and AC 27 all read that one file, so there is no glob
whose extension filter is load-bearing and no second list to drift. The manifest sits one level
above the directory it enumerates, so it never has to list or exclude itself.

**Citations in this spec are file plus SYMBOL, not file plus line** *(changed 2026-08-08)*. The
original citation set was verified against the pre-#40 base and every `reader.tsx` line anchor in it
had silently rotted by `7899ff9` — several resolving to unrelated code rather than failing to resolve,
which nothing mechanical catches. `reader.tsx` went from ~5,300 to **6,390 lines**. A symbol anchor
survives the next base move; a line anchor will not.

**Shared constants move with the modules.** `ROW_HEIGHTS`, `SWIPE_MAX_TRAVEL_PX` and
`OUTBOX_STALLED_AFTER_MS` are unexported locals in `reader.tsx` today, consumed by code that becomes
manifest modules (the virtualizer's `rowEstimate`, the row swipe handler, the outbox stall marker).
Since AC 3 forbids a manifest module from importing a route file, they relocate into
`src/app/_frontend/reader/shared.ts` — which already exports `rowSwipeAction` — and that becomes their
single home. `main` has not touched `shared.ts`, so the relocation applies cleanly. The comments
pointing at their old location in `gate-density.mjs` and `gate-article-layout.mjs` re-point in the
same commit, and the phase file records both under AC 2's diff-evidence property. `gate-demo.mjs` is
left alone: its `ROW_H` pin cites `demo.tsx`'s own `ROW_HEIGHT` rather than `reader.tsx` directly, and
AC 23 rewrites that gate wholesale, so re-pointing it in Phase 1 would be redundant churn.
`gate-mode.mjs` mentions `ROW_HEIGHTS` too ("fixed 104px rows (list/comfortable `ROW_HEIGHTS`; no
virtualizer re-measure)"), and is **also left alone**: its mention is location-free, so the
relocation does not falsify it. It is named because a reader who finds a fourth mention should see it
was considered rather than missed.

**Modules to create** (the reading surface `/demo` renders): app shell/layout wrapper, sidebar,
toolbar (mode, layout, density, theme), scope strip, action bar, list container, row, article
sheet, outbox view, **and the Recently-read history view** *(added 2026-08-08)*. The history view is
listed because AC 12 requires Recently read to be present and reachable on `/demo`, so it is a tenth
DOM module and "the manifest IS the budget" means it has to be in the budget. **It is built for
`/demo` from `reader.tsx`'s implementation, like the other nine.** The superseded branch's
`reader/ReaderHistoryView.tsx` is the design to port, and it is real
(`git show feat/demo-parity:src/app/_frontend/reader/ReaderHistoryView.tsx`). *(An earlier draft
called this the cheapest of the ten, because the superseded branch found the view byte-identical in
both routes. That is not true of THIS base: `/demo` at `7899ff9` has no history surface at all. The
claim was inherited rather than measured, which is what standing rule 1 exists to stop.)* On `/demo` the theme control and Refresh are absent via adapter capability
flags, so the demo's toolbar is mode/layout/density and its action bar is Mark all read only — see
the design checkpoint outcome. Both controls still exist in the shared modules, for `/reader`.

Two further modules to create carry no DOM and are `rendersDom: false`
*(added by the 2026-08-08 amendment)*:

- **`reader/adapter.ts`** — the seam's types, and the single home for `FolderRow`, `FolderOption` and
  `FeedRow`, which `main` declares in `sidebarTree.ts`.
- **`reader/mutationKeys.ts`** — the pure half of `mutationTransports.ts`, **all eleven exports**:
  `markKey`, `saveKey`, `userPrefKey`, `subscriptionKey`, `folderNameKey`, `restoreRemovedRow`,
  `markCountDelta`, and the types `MarkAction`, `SaveResponse`, `UserPrefField` and
  `SubscriptionField`. *(`SubscriptionField` was missing from this list while the AC 1 table carried
  it; it is the one export `reader.tsx` does not import, so it is exactly the one a planner working
  from this list alone would leave homeless while AC 5 requires the old file to stop existing.)*

**Modules that already exist** in `src/app/_frontend/reader/` and join the manifest as-is:
`ArticleCardBody.tsx`, `ArticleView.tsx`, `KeyboardHint.tsx`, `SavePrompt.tsx`, `shared.ts`, and the
three pure modules `main` added in PR #40 — `sidebarTree.ts`, `optimisticMutation.ts` and
`swipeExit.ts`, all three at `rendersDom: false`.

**Test files under `reader/` are excluded by a stated rule, not one by one** *(corrected 2026-08-08;
the exclusion list said `shared.test.ts` was the only one, and `main` now has four)*. The rule is
**`*.test.ts` and `*.test.tsx` under `src/app/_frontend/reader/`, because a test is not a shipped
module**, and it
currently covers `shared.test.ts`, `optimisticMutation.test.ts`, `sidebarTree.test.ts` and
`swipeExit.test.ts`. A rule rather than a list means the next test added does not fail AC 1's gate on
its first run. The exclusion is still expressed in the manifest, not by an extension filter in the
gate — that distinction is what round 3 settled and it stands.

**Modules that move into `src/app/_frontend/reader/`** as part of this work, because both routes
need them: `src/app/_frontend/EmptyState.tsx` (imported by both `reader.tsx` and `demo.tsx`) and
`src/app/_frontend/GridCard.tsx` (imported by `reader.tsx`). `src/components/ui/sonner.tsx` (the
toaster) **stays where it is** as a shadcn primitive and is not a manifest module; the shell mounts
it. `src/app/_frontend/readerServerAdapter.ts` is **created** by this work, sits one level above
`reader/`, fetches, and is never a manifest module.

### The design checkpoint outcome (2026-08-05, both open questions closed)

Frames live in the **Riverbed** Claude Design project: `boards/demo-direction-b.html`,
`boards/demo-sidebar-recently-read.html`, `boards/demo-frames.css`. The rejected direction A is kept
at `boards/demo-direction-a.html` for the record. Implementation reads geometry off those frames;
this section is the binding summary.

**Q1 — direction B, a contained fixed-height frame.** The demo is a framed region in normal page
flow, not a viewport-height surface.

- Frame height is **fixed: 520px at or above the `md` breakpoint, 540px below it**. *(Amended
  2026-08-08. This bullet used to pin the switch to a literal 768px "matching `MOBILE_BREAKPOINT` in
  `src/hooks/use-mobile.tsx`". PR #38 deleted that constant. See "The base moved by FOUR merges" in
  the amendment.)* The switch is the **`md:` variant**, so it is the same
  `@custom-variant md (@media (width >= theme(--breakpoint-md)))` the rest of the app uses, and any
  JavaScript that must agree with it calls `mdMediaQuery()` from `src/lib/breakpoint.ts` rather than
  comparing `innerWidth` to a literal. The reasoning is unchanged and stronger: `md` is where the
  sidebar flips to the drawer, so the frame and the drawer switch together at every font size,
  including the enlarged settings where `md` is 1152px rather than 768px. The frame owns its geometry,
  which is the point: the current demo breaks because it computes list height from an assumed 106px
  banner+header, and a fixed frame makes banner wrapping at 375 change nothing inside it.
- **The banner sits ABOVE the frame, at page level**, between the site nav and the frame — not
  inside the demo surface. The waitlist CTA sits in that banner.
- The wave footer sits **directly beneath the frame**. The page keeps one scroll context; the list
  scrolls inside the frame. The frames claim the whole page fits one 812px screen with no fold;
  **that claim is dropped as unverified.** `MarketingLayout.tsx`'s footer gives the footer `mt-20`
  (80px), so header (~57px) + banner + 540px frame + 80px already passes 690px before any footer
  content, and `FooterWaves` plus the link columns exceed the remainder. The footer being reachable
  in one short scroll is the actual benefit over direction A, and that is what AC 18 asserts.
  Overriding `mt-20` on `/demo` is NOT authorized here; if the plan wants it, it comes back as a
  scope change.
- At 375 the drawer, its scrim and the toolbar all stay **inside the frame bounds** (via
  `layout.portalContainer` + `layout.containment`), so opening the sidebar never swallows the site
  nav. The frame's own sidebar trigger is separate from the site nav's hamburger. The frames drew
  the drawer at 250px; that number is **illustrative, not normative** — the shared primitive is
  `SIDEBAR_WIDTH_MOBILE = "18rem"` / `w-72` (288px, `ui/sidebar.tsx`'s `SIDEBAR_WIDTH_MOBILE` and the
  mobile `SheetContent`) and it stays, since changing it would move `/reader`'s drawer too.
- At 375 the toolbar wraps to its own row beneath the scope strip.
- Desktop cost is roughly 90px of chrome and padding, leaving the reader a 520px working area,
  which is more than the current live demo gives it.

**Q2 — keep Recently Read.** It is the recovery path for the demo's riskiest moment: River marks
items read as they scroll past, which reads as loss to a first-time visitor, and Recently Read is
where the demo proves nothing disappeared. It is not a server row, so it never dead-ends on
fixtures.

**But the frames drew a sidebar the product does not have, and the product wins** (decided
2026-08-05). The frames show a Library group of All feeds / Recently read / Outbox above a separate
Feeds group, with a count on Recently read. The shipped reader puts Recently read (`reader.tsx`'s Recently read row)
and Outbox in the FIRST nav group, labels the row **"All"** not "All feeds",
has **no separate Feeds group** (the Library group is `All` plus the
folder/feed tree), and gives Recently read **no badge at all** — `SidebarMenuBadge` exists only on
Outbox and All. Adopting the frames' shape would either change `/reader`'s
sidebar (forbidden) or be demo-only divergence that is neither a nav item nor a capability
(forbidden by AC 4(b)). So the frames are approximate on this point, the product's real structure
stands, and **the Recently-read count is dropped** — it does not exist and adding it is product work
this spec is not doing.

**The layout capability — a named exception to "no reader changes" (the first of the four listed
under Out of scope), decided 2026-08-05.**
Direction B cannot be built without it, and the amendment review proved why: the article sheet
(`reader.tsx`'s `DialogPrimitive.Portal`, its overlay's `fixed inset-0 z-50`, its content's
`fixed right-0 top-0 h-full`), the mobile drawer (`ui/sidebar.tsx`'s mobile `Sheet` branch through
`ui/sheet.tsx`'s `SheetPortal`, both `fixed`) and the desktop sidebar (`ui/sidebar.tsx`'s
`fixed inset-y-0 h-svh`) are all
Radix portals into `document.body` with viewport-`fixed` positioning. A DOM parent does not contain
a `fixed` element, and a portal removes the parent anyway, so the sheet would paint over the site
nav the moment the reader's sheet renders inside `MarketingLayout`
(`MarketingLayout.tsx`'s `sticky top-0 z-50` header header is `sticky z-50`; the sheet is `z-50` later in DOM order). Today
neither route shows this: `/demo` renders its own overlay and does not import `MarketingLayout`, and
`/reader` has no site nav. Separately the shell root is `h-dvh overflow-hidden` (`reader.tsx`'s `data-reader-root` element,
rationale in the comment beside it), so wrapping it in a 520px div yields a viewport-tall shell overflowing a
box, not a frame.

**Containment is not modality, and only containment is in scope** (settled 2026-08-05 after the
re-review raised it). The sheet and drawer stay **modal**, exactly as the product has them: Radix
traps focus, sets `pointer-events: none` on the body, applies `aria-hidden` to everything outside,
and locks body scroll. While one is open the visitor is reading, not browsing, on `/demo` as on
`/reader`. So there is **no `layout.modal` member**, no divergence in behavior, and no loss of the
focus trap AC 13 already requires. What `layout` controls is purely *where the boxes sit*.

**The adapter's capability object gains a `layout` member**, and shared modules read it:

- `layout.sizing`: `'viewport'` (default) or a **responsive pair**, `{ heightPx, heightPxAtMd }`.
  One number cannot express the frame, which is 540px below the `md` breakpoint and 520px at or above
  it *(reworded 2026-08-08; this bullet kept a 768px literal after PR #38 deleted the constant and
  AC 18 forbade a gate hard-coding a pixel width, which is why the field is named `heightPxAtMd`)*, and the
  route must not derive this by reading width at runtime: `useIsMobile()` returns `false` on
  first render (`use-mobile.tsx`'s `useIsMobile` — the state starts `undefined` but the hook returns `!!isMobile`), so a naive derivation flickers the frame height on hydration.
  The shell expresses `'viewport'` as `h-dvh` and the pair as a CSS class carrying both values at
  the `md` breakpoint, so no runtime width read is involved. **That class must be a literal in
  scanned source** — a lookup keyed by the pair, or the adapter supplying the literal class string —
  and never interpolated from the numbers. An interpolated `` `h-[${heightPx}px]` `` is invisible to
  Tailwind v4's source scan, so no rule is emitted and the frame silently gets no height;
  `ui/sidebar.tsx`'s zero-height arbitrary-value comment is a checked-in comment recording the same silent-failure symptom in this
  project (an arbitrary-value class that emits no rule and resolves to 0px) by a different
  mechanism — its case is the bare-custom-property bracket shorthand, and the comment says so, so
  read it as a precedent for the symptom rather than for interpolation specifically. Literal arbitrary values do compile, as `reader.tsx`'s `max-w-[40rem]` sheet content's `max-w-[40rem]`
  shows. AC 18's computed-height assertion fails closed on this, so it is a trap rather than an
  unverifiable AC.
- `layout.portalContainer`: **a `RefObject<HTMLElement | null>` or `() => HTMLElement | null`**, not
  an element value. These routes SSR, so `document` does not exist when the adapter is constructed,
  and the frame element is `null` until after mount. **Defined null behavior: while it resolves
  `null`, the sheet and drawer do not render at all** — they must never silently fall back to
  `document.body`, which is the exact escape this member exists to prevent. Default is a getter
  returning `document.body`.
- `layout.containment`: `'viewport'` (default) or `'framed'`. Named for what it does rather than for
  one CSS property, because it swaps **both** the positioning and the viewport-relative size tokens.
  `'framed'` turns `fixed` into `absolute` **and** replaces `h-svh`/`h-full`-against-viewport with
  `h-full` against the frame on the sheet, drawer, scrim and desktop sidebar. The token swap is the
  load-bearing half: an absolutely positioned box with `top`, `bottom` and `height` all set is
  over-constrained, `bottom` is ignored, and `ui/sidebar.tsx`'s desktop `fixed inset-y-0 h-svh`'s `h-svh` would stay viewport-tall.
  The frame declares **`contain: paint`** — pinned, not "or a transform", because a transform
  establishes a containing block but does not clip, so the sidebar would visibly overflow while
  AC 18 asserts bounding boxes. `contain: paint` also makes the frame a containing block for `fixed`
  descendants on its own, which is why positioning alone was never the real work.
- `layout.landmark`: `'main'` (default) or `'region'` — see AC 24. `MarketingLayout.tsx`'s `<main>` already
  renders a `<main>` and the shell renders its own at `reader.tsx`'s shell `<main>`, so `/demo` would otherwise
  nest one inside the other. **`'region'` carries an `aria-label` of "Riverbed demo"**: a `section`
  with no accessible name is not exposed as a landmark at all, so without the label the member would
  be an a11y no-op.

**Two shadcn primitives are modified in place to accept it**, and they are named here because they
are files `/reader` renders and they belong to no other list: `src/components/ui/sheet.tsx`
(`SheetContent` renders `SheetPortal` with no `container` prop and no passthrough) and
`src/components/ui/sidebar.tsx` (its mobile branch hardcodes the drawer's Sheet, and its desktop
branch carries the `fixed h-svh` classes). Neither becomes a manifest module. Blast radius is nil outside the reader:
`ui/sidebar.tsx` is imported only by `reader.tsx`'s `ui/sidebar` import, and `ui/sheet.tsx` only by `ui/sidebar.tsx`.

**`/reader` passes no `layout`, takes every default, and renders byte-identical DOM**, which is what
keeps AC 2 true. (AC 2's actual verification is the suite plus the `scripts/` diff, not a byte
comparison of output.) This is an exception to "no reader visual changes" in the sense that shared
modules and these two primitives gain parameters; it is not a change to what `/reader` renders.

**Three gaps the frames left open, decided by Nick 2026-08-05:**

- **One theme control visible, owned by the site nav.** The frames drew a second one inside the demo
  toolbar.
  It is cut: the nav owns theme on every marketing page and AC 6 makes the demo follow that choice,
  so a second switch is redundant and can visibly disagree with the first. **The toolbar in the
  module boundary therefore ships mode, layout and density, not theme, on `/demo`** — the control
  still exists in the shared module for `/reader`, and its absence on `/demo` comes from an adapter
  capability flag, per AC 4(b).
- **The article sheet stays the product's right-hand sheet at the 520px frame height.** No frame
  drew it. Faithfulness wins over comfort, and the frame keeps fixed geometry, which was direction
  B's main argument.
- **The action bar is Mark all read only.** Refresh is cut: there is no server to poll, and a
  refresh that cannot fetch implies the demo does. This also removes `useNewItemsProbe`'s adapter
  surface (cursor, window floor, kick outcome, probe acceleration) from the extraction, which is a
  real reduction in the action bar's cost.

**Deferrable tail.** The shell, sidebar, list, row, sheet, outbox view and Recently-read history view
are the irreducible core, **and so is the action bar** *(the shell, outbox view and history view named
2026-08-08; they were in neither the core nor the tail, and the tail's "only" made them
non-deferrable by accident rather than by decision)*: after the checkpoint cut Refresh, the action bar on `/demo` is the single `mark-all-read`
button (`reader.tsx`'s `mark-all-read` button), which AC 16's scripted pass names as a step, so deferring it would take
that step with it. The tail is therefore the toolbar and the scope strip only.

**Trigger for cutting it:** if the core is not extracted with
AC 2's suite green by the end of Phase 1's **third** working session, the tail defers — first to a
second commit within the phase, and if the core itself is still not green, out of this spec
entirely into a follow-up, with `/demo` shipping without the toolbar and scope strip.

**The trigger was re-sized on 2026-08-08, from two sessions to three, and the seam work is excluded
from it.** The original two-session budget was set against a ~5,300-line `reader.tsx` and an
extraction that did nothing else. The base is now 6,390 lines, and Phase 1 must additionally
**create `readerServerAdapter.ts`**, **split `mutationTransports.ts`**, thread `createMutator`
through the shared modules, re-point `gate-optimistic-sources.mjs`, and keep five new optimistic
gates green. Left at two sessions the trigger would fire on sheer volume and cut the toolbar for a
reason that has nothing to do with the toolbar, which makes it a stopwatch rather than a budget
control. **The adapter creation and the transport split are NOT part of the tail and cannot be
deferred by this trigger** — AC 4(a), AC 5 and AC 28 all depend on them, and deferring them would
land Phase 1 with `fetch` inside the manifest graph.

Because that
trigger is the one path that gives without re-running review-spec, its full ripple is listed here:
**AC 7 defers with the toolbar** (the River/Triage control lives in the toolbar branch at
`reader.tsx`'s `view === 'unread'` toolbar branch); **AC 8 reduces** to the densities the row already supports; **AC 16's scripted
pass drops its mode-switch step**, which is that same control; **AC 21 drops the toolbar-wrap
clause and its assertion**; **AC 18's theme-suppression clause reduces to the visibility
assertion alone**, since a toolbar that never ships cannot carry a control to suppress; and
**AC 28's user-preference operation stops being reachable on `/demo`** *(added 2026-08-08)*, because
the mode, layout and density controls are the only `/demo` surface that issues one and they live in
the toolbar. AC 28 still closes on mark and save, which are the two operations its Verify clause
actually drives; and **AC 1(e)'s expected-module list loses the toolbar and the scope strip** in the
same commit, with the removal and its reason recorded in the phase file.

**NOT extracted — stays inline in `reader.tsx`**, reached only from `/reader`: settings,
manage-feeds, account, API tokens, capture templates, OPML import/export, Add feed, passkey/auth
surfaces.

### Who owns `view` (settled here, because the boundary cuts through it)

`reader.tsx`'s `view` state holds one `useState<'unread' | 'history' | 'settings' | 'outbox' | 'manage-feeds'
| 'account'>`. Three values are shared views and three are not.

**The shell renders for ALL views, not only shared ones.** This is load-bearing: `SidebarProvider`
opens in `reader.tsx`, and `<Sidebar>`, `SidebarInset` and the toolbar all follow it, while the
`view` branch does not begin until below all four. The code states the reason in the comment beside
the nav rows: "every other row switches the main-pane view rather than navigating, so the sidebar
never disappears." A shell that rendered only in shared views would delete the sidebar and theme
control from Settings, Manage feeds and Account — a `/reader` regression AC 2 forbids.

**Settled design:**
- The shell takes a **main-pane `children` slot** plus a discriminated
  `{ kind: 'shared', view: SharedView } | { kind: 'host' }`, where `SharedView` is
  `'unread' | 'history' | 'outbox'`. "A host view is active" is therefore representable, which is
  what `reader.tsx`'s toolbar, scope strip and action bar branch on today when they gate the mode/layout/density
  controls, the scope strip and the action bar on `view === 'unread'`.
- `reader.tsx` owns the full six-value state and passes the discriminant down; it renders its own
  views into the children slot.
- Sidebar entries for server-only views are **adapter-supplied nav items**: label, icon, click
  handler, plus an opaque **`active: boolean`** and a `pressed` passthrough, so the selected-row
  highlight and `aria-pressed` survive (`reader.tsx`'s nav rows sets both today). The shared sidebar
  renders these without interpreting them, so no manifest module names `'settings'`,
  `'manage-feeds'` or `'account'`. The fixture adapter supplies no such items, which is why they
  are absent on `/demo` (AC 4), with no conditional in shared code.

## Out of scope

- **The homepage entry link to `/demo`** — in flight as PR #37 (`feat/landing-copy-sb7`); closes
  via that PR's merge **plus a release cut** (merging main deploys nothing). Assumed merged before
  Phase 3. Asana `1217199819162278`.
- **The walkthrough video** — the dark variant shipped (Asana `1216915654884291` closed
  2026-08-05). Re-rendering it against the new shell is a follow-up task.
- **Reader bugs surfaced during research** (e.g. the refresh dot appearing per-feed) — own tasks.
- **Waitlist and conversion copy beyond the demo banner** — owned by the SB7 landing-copy work.
- **Adopting eslint** (Asana `1216916833400530`). The import-boundary rule in AC 3 is enforced by a
  standalone source-level gate, deliberately so that it does not wait on that task. Re-expressing
  the rule as a lint rule later is a follow-up, not this work.
- **Reader behavior or visual changes.** The extraction is behavior-preserving for `/reader`; AC 2
  is the gate. **Four deliberate exceptions.** The first is the `layout` capability that the shared
  modules and two shadcn primitives gain (`src/components/ui/sheet.tsx` and
  `src/components/ui/sidebar.tsx`, modified in place, neither a manifest module) so the demo frame
  can contain them: `/reader` passes none of it, takes every default, and renders byte-identical
  DOM, so what `/reader` renders does not change. See the design checkpoint outcome. The other three
  are `MarketingLayout` changes: the bare waitlist anchors (AC 19), the drawer-open signal (AC 20),
  and the same-tab notification `applyThemePref` (`MarketingLayout.tsx`'s `applyThemePref`) must emit so the demo
  frame can subscribe to the nav's theme choice (AC 6).
- **Extracting settings / manage-feeds / account / token surfaces** — see the manifest.

## Decisions (recorded so the plan does not re-litigate them)

- **Parity mechanism: shared modules behind a data adapter**, chosen 2026-08-05 over re-syncing
  `demo.tsx` and over chrome-only fixes. Re-confirmed by Nick after review round 1 revealed the
  componentization cost.
- **Enforcement: an import-boundary rule, not a naming rule.** Decided 2026-08-05 after review
  round 3 flagged AC 3 as a stall (two consecutive rounds where the fix carried the next defect:
  a `grep "demo"` that false-positived on comments and was defeatable by renaming, then a `*.tsx`
  glob that silently exempted `shared.ts`). The underlying question — what is the enforceable unit
  of "shared module" — is answered by making route identity **unreachable** rather than
  un-nameable: a manifest module that imports a route file fails the gate, so a re-fork cannot
  compile its way around it.
- **Chrome: full `MarketingLayout`**, chosen 2026-08-05 over a minimal wordmark header.
- **The Outbox IS present** — the product's real save destination and a better proof than the
  current inline overlay. It **starts empty**; the visitor's own save populating it is the proof. A
  demo capture shows the product's ordinary **`pending`** status, which is what the real product
  shows before a bridge client drains it.
- **Statelessness is absolute for app-origin writes**; third-party analytics beacons are required
  and explicitly excluded from that assertion (AC 16).
- **Analytics stay caller-fired**: manifest modules remain analytics-free (v1.5 constraint,
  2026-07-24); the route fires `demo_start` / `demo_save`; `save_created` is never emitted.
- **Branch `project/demo-parity`**, one branch from `main` at `7899ff9`, one PR, three phases as
  commits, in the `demo-rebase` git worktree with a lane brief at `docs/lanes/demo-rebase.md`.
  **Every commit is pushed as it lands, so CI runs per commit** (`.github/workflows/ci.yml`'s push
  trigger is `branches: ['project/**']`). Phase boundaries are commits, never deploys, and the PR
  opens only when the last phase's review-code comes back clean.
  *(Renamed twice on 2026-08-08. The original `feat/demo-parity` carried phases 1 and 2 to a clean
  review and then stopped merging with `main`; it stays on GitHub as draft PR #39. The re-application
  started on `feat/demo-parity-on-main`, and Nick moved it to `project/demo-parity` at create-plan,
  before any commit landed, so the work gets per-commit CI. The earlier "CI runs once, at PR time"
  reasoning was set when minutes were the binding cost, and that cost was settled on 2026-08-07.)*
- **Re-apply, do not merge** (Nick, 2026-08-08). `git merge origin/main` on `feat/demo-parity`
  produces ten conflicts, two of them several hundred lines, in exactly the regions PR #40 and
  phase 1 each moved. It was attempted and deliberately aborted. The direction is `main` first, and
  the superseded branch is read with `git show feat/demo-parity:<path>` rather than merged.

## Acceptance criteria

Grouped by delivery phase. Each is independently verifiable.

### Phase 1 — componentize + seam (no visible change)

1. **AC 1 — The module manifest exists and matches the tree.** *(See the 2026-08-08 amendment: the
   inventory grows by three pure modules from `main` plus `reader/adapter.ts` and
   `reader/mutationKeys.ts`, and `mutationTransports.ts` is SPLIT rather than moved.)* The checked-in
   manifest at
   `src/app/_frontend/reader-modules.json` lists one exact path per shared module, covering every
   entry in the manifest lists above. Each entry carries a **`rendersDom` flag**, which
   AC 26(b) reads to decide which modules can carry a runtime testid assertion. *Verify:* a
   source-level gate asserts
   (a) every path in the manifest resolves, (b) every file under `src/app/_frontend/reader/` is
   either in the manifest or covered by a stated exclusion, so a module added later cannot silently
   escape AC 3 and AC 4, and
   (c) `EmptyState.tsx` and `GridCard.tsx` no longer exist at their old `src/app/_frontend/` paths,
   and **(d) every entry's `rendersDom` flag is DERIVED from the source and matches what the file
   actually does** *(added 2026-08-08)*. Without (d) the flag is a hand-written boolean that nothing
   checks, and writing `rendersDom: false` on the shell or the row makes AC 26(b) skip that module
   entirely while the gate still reports green — an escape hatch inside the drift guard, and a
   violation of this spec's own standing rule that a fact needed in several places is derived rather
   than restated. **The rule: a module renders DOM if it RETURNS JSX.** That is stricter than "the
   file contains a `<`", which `scripts/measure-module-graph.mjs` currently approximates and which
   also matches a generic annotation such as `Array<Foo>`, so a JSX-free `.tsx` helper would be
   flagged and half (b) would then demand a testid it cannot have. *Verify (d):* the phase file records
   the derivation it implemented, **and** flips one entry's flag to require the gate to fail. The flip
   test alone passes against any derivation, correct or not, which is why both are needed.

   **(e) Every module "Modules to create" names is present in the manifest, BY PATH** *(added
   2026-08-08; restated after review round 6 showed the first version counted the wrong thing)*.
   Without (e) the checks are manifest-to-tree in both directions and say nothing about a module that
   was never built: an implementation that leaves the Recently-read view inline in `demo.tsx` and
   never manifests it passes (a), (b), AC 26 and AC 27 while AC 12 still shows Recently read. The
   ten-module budget was enforced by prose alone.

   **A count is the wrong check and would not have caught that case.** The manifest holds **sixteen**
   `rendersDom: true` entries — the ten to create, the four that already exist (`ArticleCardBody.tsx`,
   `ArticleView.tsx`, `KeyboardHint.tsx`, `SavePrompt.tsx`) and the two that move in (`EmptyState.tsx`,
   `GridCard.tsx`) — so a floor of ten passes with six of the ten never built, including the exact
   Recently-read case. *Verify (e):* the gate holds the **checked-in list of expected module paths**
   for the modules this work creates, and fails on any that the manifest does not contain. The phase
   file carries the same list as a closing gate. **When the deferrable tail fires**, the toolbar and
   the scope strip come off that list in the same commit, and the phase file records the removal with
   its reason, exactly as the tail's other ripples are recorded.

   **The exclusion is a RULE, not a list** *(corrected 2026-08-08)*: **`*.test.ts` AND `*.test.tsx` under
   `src/app/_frontend/reader/`, because a test is not a shipped module.** It covers `shared.test.ts`,
   `optimisticMutation.test.ts`, `sidebarTree.test.ts` and `swipeExit.test.ts` today. The spec
   previously named `shared.test.ts` as the only exclusion at the outset, which `main` falsified: PR
   #40 added three more test files under that directory, so the gate would have failed on its first
   run. A rule also means the next test added does not fail the gate. Any exclusion that is NOT a
   test file still needs its own stated reason, which is what stops the rule being an escape hatch.
2. **AC 2 — Zero `/reader` regression.** *(See the 2026-08-08 amendment: five gates from `main` join
   the suite, one already-member gate was rewritten, the derived total is 65, and the unit baseline
   must be re-measured rather than assumed.)* A reader regression suite runner exists as a `gate:reader`
   package script; no `gate*` script exists in `package.json` today. Its **membership rule is
   derived, not frozen**: every `scripts/gate-*.mjs` that either navigates to a `/reader` URL
   (`goto` or `waitForURL`) **or names the literal path `src/app/_frontend/reader.tsx`** — **65 files
   as of 2026-08-08** (63 navigate; `gate-capture-consumers.mjs` and `gate-optimistic-sources.mjs`
   name the path without navigating) — minus an explicit exclusion list with stated reasons. The rule
   was recomputed against `main` at `7899ff9` rather than adjusted arithmetically, and it reproduces
   the old 59 + 1 = 60 exactly on the old base, which is what makes 65 trustworthy.

   **"Names the literal path", not "reads the file"** *(tightened 2026-08-08)*. The looser wording was
   ambiguous about whole-tree walks, and one gate sits exactly on the ambiguity:
   `gate-video-shared-fixture.mjs` does a `walk('src')` and reads every `.ts`/`.tsx` file, `reader.tsx`
   among them, to assert that nothing imports from `video/`. It neither navigates nor names the path,
   and it is not coupled to `reader.tsx`'s shape, so **under the tightened wording it is simply not a
   member** — that is the rule not selecting it, which is different from the exclusion list, and the
   distinction matters because a phase file could otherwise put it on that list unnecessarily. The
   rule yields 65 under the tightened wording and 66 under the loose one. AC 17 separately says that
   gate stays green untouched, and the two statements now agree.

   **`gate-module-boundary.mjs` IS on the exclusion list, with its reason** *(added 2026-08-08 after
   review round 6)*. It must name the literal path `src/app/_frontend/reader.tsx` to implement AC 27,
   so the derived rule selects it the moment Phase 1 creates it. But **AC 26's `demo.tsx` half cannot
   pass until Phase 3**, because `demo.tsx` is not rebuilt on the shared modules until Phase 2. Left in
   the suite it would make "the suite runs green at every phase commit" unsatisfiable from Phase 1
   onward, and it would do so by design rather than by regression. **The stated reason: it is the
   deliverable under construction, not a `/reader` regression check.** Its own ACs (AC 3, AC 26,
   AC 27) verify it, at the phase deadlines they each state, and CI runs it on every PR because it is
   browserless. It joins AC 2's suite once AC 26 is green, which is the Phase 3 commit. The
   source-reading gates are in the suite precisely because Phase 1 is a source refactor, and a
   runtime-navigation rule would exclude the gates it is most likely to break. Either
   `DEFAULT_BODY_TEMPLATE_PREVIEW` stays in `reader.tsx`, or `gate-capture-consumers.mjs`
   re-points in the same commit that moves it. The runner runs serially against a seeded dev server
   and runs **`node scripts/purge-gate-residue.mjs --apply`** once before the suite — the `--apply`
   flag is required, since `purge-gate-residue.mjs`'s `APPLY` reads
   `const APPLY = process.argv.includes('--apply')` and its header says it "runs DRY by default",
   so the bare invocation prints a plan and deletes nothing. It is run once before the suite rather
   than between gates because `scripts/_fixture-cleanup.mjs` takes run-scoped regexes, returns `{}`
   when called with no arguments, and its header forbids prefix-wide deletes since parallel
   runs would tear out each other's fixtures. Because the purge IS prefix-wide and destructive, it
   runs against this lane's own database (see Constraints), never a shared one. *Verify:* the
   runner exits 0, and it **exits non-zero if `MONGODB_URL` is unset** rather than falling back to
   `purge-gate-residue.mjs`'s default of the shared `riverbed` database — `docs/lanes/outbox.md`
   records that a partially-set env has already wiped a neighbouring lane's fixtures in this repo,
   so the lane database is a check, not a convention. (Most of the suite needs the seeded server;
   **two members are pure static source checks** that spawn no browser and make no HTTP call, so
   neither needs it: `gate-capture-consumers.mjs` and `gate-optimistic-sources.mjs`. The spec
   previously named only the first, before `main` added the second.) Second, `git diff main...<phase-1 final
   commit> -- scripts/` shows no modification to any suite gate beyond the modifications the phase
   file records, per the property below. **The same diff runs at EVERY phase commit**, against that
   phase's final commit *(corrected 2026-08-08; it named only the Phase 1 diff, while Phase 2 rewrites
   two suite members under AC 14 and AC 15 and Phase 3 re-runs the suite, so an unrecorded or weakening
   gate edit in those phases had no diff check at all)*.

   **The diff-evidence check is a PROPERTY, not an enumerated list** *(changed 2026-08-08 after the
   exception list carried a defect in three consecutive review rounds. Rounds 2, 3 and 4 each found
   the list wrong in a different way — a missing coupling, a misquoted instruction, a re-point aimed
   at the wrong file. An exhaustive list of gate internals is plan-level detail, and PIPELINE.md puts
   plan-level detail in the phase file, which is re-derived per phase and reviewed just-in-time
   against the real tree.)*

   The property: **no suite gate is modified except where the phase file records the modification,
   its reason, and the gate re-run green afterwards.** An unrecorded gate edit fails this AC. A
   recorded one does not, whatever it touches, because the record is what makes it reviewable.

   Two duties follow, and both belong to the phase file rather than to this spec:
   - **Enumerate the couplings before editing anything.** For each suite gate the phase touches, the
     phase file states what the gate pins to `reader.tsx` or to a moved file — path literals, derived
     counts, function-name maps, anchor ordering — and how the edit preserves the gate's meaning
     rather than merely its exit code.
   - **Never edit a count to match an observation.** Where a gate derives a number, the phase file
     records the re-derivation, not the new value alone. A count edited to match what was seen is the
     vacuous-assertion failure this project has recorded three times.

   The Appendix carries what is known today about these couplings, as create-plan input rather than
   as acceptance criteria. It is explicitly expected to be stale by the time Phase 1 runs, and to be
   re-measured then.

   Adding the runner is expected. Evidence pasted into the phase file. The suite runs green at
   **every phase commit** — which is why the two gates Phase 2 breaks are rewritten in Phase 2
   (AC 14, AC 15) rather than deferred to AC 23. Typecheck, unit tests and `pnpm build` pass locally
   at every phase commit and in CI at PR time.

   **The unit baseline is measured, not assumed** *(corrected 2026-08-08)*. Phase 1 pastes the actual
   `pnpm test` and `pnpm typecheck` output at `7899ff9` into the phase file **before any code moves**.
   The amendment's first draft recorded 744 passed / 49 files; the 49-file half is confirmed, the 744
   count is not, and a floor that was never measured cannot detect a dropped test.
3. **AC 3 — The import boundary holds** *(replaces the naming rule that stalled)*. No module listed
   in the AC 1 manifest imports a route file, directly or transitively. **A route file is defined
   mechanically as one that calls `createFileRoute`, equivalently one enumerated by the generated
   `src/routeTree.gen.ts`** — not "any file under `src/app/_frontend/`", which also holds six
   non-route components (`AccountPanel.tsx`, `AddFeedDialog.tsx`, `EmptyState.tsx`,
   `FailingMark.tsx`, `GridCard.tsx`, `ManageFeedsPanel.tsx`). The definition matters: the shared
   scope strip renders `<FailingMark />`, which is legal under this definition
   and would be forbidden under a directory-based one.
   **Type-only edges count**, because AC 3 is about what a module may KNOW about, and a type import
   of a route file is exactly the knowledge this forbids *(restated here 2026-08-09; the sentence
   carrying it was deleted by the 2026-08-08 amendment, leaving AC 4(a)'s reversal citing a rationale
   AC 3 no longer contained)*. AC 4(a) now walks this same graph, so this reasoning covers both.
   *Verify:* a source-level gate walks each manifest module's import graph and fails on any edge
   reaching a route file. It needs no browser and no database, so it **runs in CI on every PR**
   (precedent: `gate-analytics-inlined.mjs` is the one gate CI already runs). The gate is
   demonstrated to fail against a deliberately added violating import, once, in the phase file.
   The deliberate note at `reader.tsx`'s deliberate note must be **updated** to point at the new demo
   route, since its closing line reads "see the matching note in demo.tsx" and Phase 2 replaces
   that file's body.
4. **AC 4 — The adapter is the only data path, and the only source of divergence.** *(See the 2026-08-08 amendment: the seam now covers optimistic mutation as well as reads.)* Two claims,
   each with its own check.
   (a) *Data:* no manifest module reaches the network, and none derives route identity from the
   environment. **⚠ TYPE-ONLY EDGES COUNT, and this clause walks the same graph AC 3 walks — see the
   reversal notice at the end of this clause** *(the notice and the environment check were both filed
   under clause (b) until 2026-08-10, while every sentence describing them attributed the rule to (a);
   both now live here)*.
   *Verify (network):* **no file in a manifest module's transitive graph calls `fetch`, `useQuery` or
   `axios`** — the same graph AC 3 walks, not just the manifest's own files. *(Stated as a property
   rather than as a literal `git grep -nE "fetch\(|useQuery|axios"` on 2026-08-10. The grep string and
   the gate disagreed on real input: the grep matched a bare identifier, the gate required a call, so
   an aliasing re-export such as `export const reQ = useQuery` passed the gate while failing the
   criterion's own command. A criterion states what must be true; the gate owns how it is detected.)*
   *Verify:* **one mutation control per marker** — adding a `fetch(`, a `useQuery(` and an `axios`
   call to a file inside a manifest module's graph must each make AC 4(a) fail, naming that marker.
   The controls are pinned here for the same reason the environment half's control is: this clause
   has now had an unstated narrowing found in BOTH halves, the environment half in the scoped
   review's round 1 and the network half in its round 2, and a fix that closes one instance without
   pinning a control leaves the class open. **There is NO allowlist** *(settled 2026-08-09; the clause used to read
   "minus a stated allowlist" and the reversal used to offer "one allowlist line" as the escape, and
   no allowlist existed in this spec, in `reader-modules.json` or in the gate)*. The remedy when a
   manifest module needs a shape out of a fetching file is to **move that shape into
   `reader/adapter.ts`**, which is what that module is for and what the tree already demonstrates.
   Two measurements make the absence safe rather than optimistic: **no manifest module reaches the
   network by ANY edge, which `gate-module-boundary.mjs` re-checks on every run rather than a dated
   commit having once shown it** *(reworded 2026-08-10; the claim was pinned to `4017fb3`, and a
   dated anchor decays while the property it asserts is in fact continuously enforced)*, and every
   `import type` under `reader/` targets `react`, `@/payload-types` or another manifest module. A remedy is also cheaper than an allowlist here
   because the violation is not local: a single type-only edge into a fetching file from
   `reader/shared.ts` was measured to produce **fifteen** AC 4(a) violations, one per module whose
   graph reaches `shared.ts`, so an allowlist keyed on the module would need fifteen entries to
   settle one edge. **If a case ever genuinely needs an exemption, it comes back as a spec change,
   not as a line someone adds to a gate** — a manifest module can otherwise reach the
   network through a non-manifest helper (`reader.tsx` already imports `lib/feedManageActions` and
   `lib/addFeedActions`, both of which fetch). A third helper sits closer to the boundary and is
   named so the planner sizes it honestly: `src/app/_frontend/useNewItemsProbe.ts` fetches
   `/app-reader/probe`, is consumed at `reader.tsx`'s `useNewItemsProbe` call, and renders its pill at `reader.tsx`'s probe pill
   — inside the action bar, which the manifest lists as a module to create. Its adapter surface
   (cursor, window floor, kick outcome, probe acceleration) is reachable only from Refresh, and the
   design checkpoint cut Refresh from `/demo`, so the fixture adapter never implements it. The
   extraction still has to keep it working for `/reader`, but it is no longer demo-facing cost.

   **All three markers are checked, not just `fetch(`** *(pinned 2026-08-10 after the scoped review's
   round 2)*. The gate implemented `fetch(` alone while the criterion named three, so a `useQuery(`
   call that three manifest modules reached transitively passed AC 4(a) green under a mutation
   control. The oracle had counted `useQuery` and `axios` per file from the start and never surfaced
   them. Neither library is in `src/` or in `package.json` today, so the hole was latent rather than
   live, and it is closed by reporting the two counts rather than by narrowing the criterion.

   *Verify (environment):* **no manifest module's transitive graph reaches a route-identity read of
   `window.location`, `import.meta.env` or `process.env`** (mechanical, and not a string-match on
   "demo", which is the rule that stalled), with AC 26(b)'s runtime render assertion as the backstop.
   **This check walks the graph, exactly as the network check does, and it exempts the four
   build-invariant Vite members** *(settled 2026-08-09 after the scoped review)*. The clause used to
   read "no manifest module **references** …", which is per-file, while the gate walked the graph, and
   the two readings disagreed about the real tree: `ReaderShell.tsx`, `ReaderSidebar.tsx` and
   `ReaderToolbar.tsx` contain no environment read of their own, yet all three reach
   `import.meta.env.DEV` four hops away, through `ui/sidebar.tsx` → `use-mobile.tsx` →
   `src/lib/breakpoint.ts`. The graph reading is the correct one, because it is the one AC 3 and this
   clause's network check already use, and a per-file reading would let a manifest module derive route
   identity through any one-line helper.

   **`import.meta.env.DEV`, `.PROD`, `.MODE` and `.SSR` are exempt; every other member, including
   every `VITE_*`, is a violation.** The four are build-mode invariants and are identical on both
   routes, so none of them can express route identity, which is the only thing this clause forbids.
   The exemption is stated here, as criterion content, rather than left as a constant inside a gate,
   because the gate carried it un-stated. **The exempt edge is permanent from Phase 1 onward, and not
   by anything Phase 3 does** *(citation corrected 2026-08-10; this sentence used to attribute it to
   AC 18 and AC 21, and both of those ACs say outright that their gates do NOT call `mdMediaQuery()`,
   since a Node-side gate cannot reach a browser-only export)*. `ReaderSidebar.tsx` IS the sidebar, so
   it must import `ui/sidebar.tsx`, which this spec names as modified in place, and that import
   reaches `use-mobile.tsx` → `src/lib/breakpoint.ts` on its own. The design checkpoint's separate
   rule that any JavaScript agreeing with the frame boundary calls `mdMediaQuery()` keeps the edge in
   place for Phase 3 too, but the edge does not wait for it.
   *Verify:* the gate prints every exemption it applies on each run, naming the exempt member and
   printing it whatever the file's own verdict is, so an exemption cannot become a silently disabled
   rule; and a mutation adding a non-exempt member, `import.meta.env.VITE_IS_DEMO`, to a file inside a
   manifest module's graph makes AC 4(a) fail. *(The print rule gained "whatever the file's own
   verdict is" on 2026-08-10: the exemption was computed as a net subtraction, so a file carrying both
   an exempt and a non-exempt member printed no note at all while still applying the exemption.)*

   **⚠ TYPE-ONLY EDGES DO COUNT FOR AC 4(a).
   AC 4(a) AND AC 3 WALK THE SAME GRAPH** *(reversed 2026-08-09, Nick's decision, superseding the
   2026-08-08 statement below)*.

   The 2026-08-08 rule said the opposite, and its reasoning was sound: `import type` is erased at
   build, so it cannot reach the network, and AC 4(a) is about reaching the network. **Implementing
   it was the problem, not justifying it.** It cost three consecutive phase-1 review rounds and was
   still wrong at the end of the third: round 1 made the tag load-bearing, round 2 found the regex
   tagging a VALUE import as type-only because its match spanned two statements, and round 3 found
   the AST replacement blind to `await import('x')` — already dropping a real module from the
   reader's measured graph. Every failure went the SAME way: an unrecognised syntactic form became
   "type-only", which makes AC 4(a) blind rather than noisy. The design enumerated forms and each
   round found one more.

   So the two ACs now walk one graph. **This is deliberately over-strict**: a manifest module that
   `import type`s a shape out of a fetching file will fail a check about reaching the network. That
   has never happened in this tree, and it is measured rather than assumed — no manifest module
   reaches `fetch`, `useQuery` or `axios` by any edge, and every `import type` under `reader/` targets
   `react`, `@/payload-types` or another manifest module. **When it does happen the failure is loud
   and the remedy is to move the shape into `reader/adapter.ts`** *(corrected 2026-08-09; this
   sentence used to offer "one allowlist line", and this clause now records why no allowlist exists
   and why an allowlist would have been the wrong shape of remedy anyway)*. A check that is too strict
   says so; a check that is blind does not. AC 3 gives the reasoning for counting a type edge and it
   now covers both ACs: **a type import of a route file is exactly the knowledge AC 3 forbids**, and a
   check that walks one graph cannot be blinded by a syntactic form it failed to recognise.

   The environment half is the residual hole the import boundary alone does not close: identity can
   reach a module as a value even when it cannot reach it as an import. It is a narrower hole than a
   fork, because one implementation still compiles and renders on both routes, which is what S5 is
   actually protecting.
   (b) *Divergence:* differences between the two routes are expressed **only** through
   adapter-supplied nav items and a typed capability object — including its `layout` member
   (`sizing`, `portalContainer`, `containment`, `landmark`), which is how the demo frame's geometry
   and containment are expressed rather than by conditionals on route identity. Conditionals **on
   those values are permitted and expected** — a capability flag is inert without one, and AC 14
   requires exactly that for the stall marker. What is forbidden is a manifest module deriving route identity for
   itself. **Completeness is compiler-enforced, not review-enforced** *(promoted into this AC
   2026-08-08 from an ungated note, which had made a hard-won gate optional; restated 2026-08-08 after
   review round 6 showed the first wording claimed more than any type can deliver)*.

   The property: **every capability member appears in an EXHAUSTIVE DEFAULTS TABLE, so adding a member
   fails `pnpm typecheck` until that table is updated.** The wording is deliberate and narrow. The
   members are optional-with-defaults by design — `sizing` defaults to `'viewport'`, `landmark` to
   `'main'`, `portalContainer` to a getter returning `document.body`, AC 28's affordance to off, and
   `/reader` passes no `layout` at all — so an optional member never fails to compile at a *consumer*,
   and a property demanding that "every consumer handles it" would be unsatisfiable. What a type CAN
   force is that the one place enumerating the members stays exhaustive. **It applies to the nested
   layout members too**, which is where this work adds four; one table over `keyof ReaderCapabilities`
   would not reach them. The expressions that achieve it today are
   `Record<keyof ReaderCapabilities, …>` and `Record<keyof ReaderLayoutCapability, …>`, recorded in the
   Appendix because an expression may change while the property may not. Three regex attempts at this
   each proved defeatable before a type replaced them. *Verify:* add a member and require `pnpm
   typecheck` to fail until the defaults table is updated.

   **The environment-read check lives in clause (a), not here** *(moved there 2026-08-10 after the
   scoped review's round 2)*. It was stated under this clause while every sentence describing it,
   including its own pinned mutation, attributed the failure to AC 4(a) — so a reader who opened (a)
   to confirm the rule found nothing, and a reader who opened (b) found a check whose failure lands
   on the other clause.
5. **AC 5 — `/reader` runs on the server adapter**, with no direct data access left in the
   manifest modules. *(Amended 2026-08-08: the adapter is named, because it does not exist on `main`
   and this AC previously implied it did.)* The server adapter is
   **`src/app/_frontend/readerServerAdapter.ts`**, **created by this phase**, sitting one level above
   `reader/` so it is never swept by AC 1(b) and never special-cased by AC 3. It is the fetching
   implementation of the seam and is **never a manifest module**. It owns the four transport
   functions the AC 1 split moves into it — `sendMark`, `sendSave`, `sendUserPref` and
   `sendFolderRename` — alongside the read operations. **Ordering constraint:** the adapter exists
   before the split lands, so the four functions have a destination rather than a forward reference.
   *Verify:* `src/app/_frontend/readerServerAdapter.ts` exists and exports the four transport
   operations; **`src/app/_frontend/readerRoutePaths.ts` exists and is the only declaration site of the
   five route paths**, with `src/lib/feedManageActions.ts` importing `subscriptionRoute` from it rather
   than declaring it *(added 2026-08-08; the third destination of the three-way split was pinned
   nowhere normative, though the Appendix's boundary states deliverable file identities are)*;
   `src/app/_frontend/reader/mutationTransports.ts` no longer exists; AC 4's grep passes
   over the manifest's transitive import graph; and AC 2's suite passes.
6. **AC 6 — Theme is adapter-supplied** *(in Phase 1 because it is part of the seam, not the
   chrome; leaving it to Phase 3 would let Phase 2 hoist a global `<html>` theme stamp onto
   `/demo`)*. The theme preference reaches the shell through the adapter: the server adapter reads
   the user record, the fixture adapter reads `payload-theme` localStorage. The shell's
   `<html>`-level stamping at `reader.tsx`'s `<html>`-level theme stamp — which fires whenever `pref === 'system'`, with
   `pref` initialized from the server user record, never from `payload-theme` — is
   routed through the adapter rather than left to fire globally. **The fixture adapter's theme is a
   subscription, not a one-shot read.** This matters because the design checkpoint cut the in-frame
   theme control, leaving the site nav as the only switch: `applyThemePref`
   (`MarketingLayout.tsx`'s `applyThemePref`) writes `payload-theme` and stamps `documentElement` but fires no
   event, while the shell stamps its own subtree from state seeded once at `reader.tsx`'s `pref` initializer. Without
   a subscription the nav and the frame visibly disagree after the first toggle, which is the exact
   failure cutting the second control was meant to avoid. The adapter therefore listens for the
   `storage` event and for a same-tab notification that `applyThemePref` emits. *Verify:* AC 2's
   suite proves `/reader` is unchanged; a unit test proves the fixture adapter returns the
   `payload-theme` value for each of system, light and dark. The live nav-to-frame follow can only
   be observed once `MarketingLayout` wraps `/demo`, which is Phase 3, so **that assertion belongs
   to AC 18 and is listed there**; AC 6 closes in Phase 1 on the suite plus the adapter unit test,
   and AC 18 is where the end-to-end behavior is proven. A getter test alone would pass while the
   live behavior is broken, which is why AC 18 carries it explicitly rather than by reference.

### Phase 2 — /demo on the shared modules

7. **AC 7 — Global mode toggle.** `/demo` shows the reader's River/Triage segmented control; it is
   global (not per-feed) and switching it changes list behavior. The demo's initial global mode is
   **River**. *Verify:* gate toggles it and asserts auto-mark on scroll in River, none in Triage.
8. **AC 8 — Density and layout controls.** Condensed/comfortable/full densities and
   list/grid/article layouts render on `/demo`. *Verify:* gate cycles all six states and asserts
   the row height and layout change; and, **among the manifest modules and `demo.tsx`**, the value `104`
   appears in exactly one file: `src/app/_frontend/reader/shared.ts`, the single home for
   `ROW_HEIGHTS` and `SWIPE_MAX_TRAVEL_PX` once they relocate out of `reader.tsx` per the manifest
   section (AC 3 forbids a manifest module importing them from `reader.tsx`). *(Scoped 2026-08-08.
   The clause used to say "exactly one file" repo-wide, which is unsatisfiable and always was: at
   `7899ff9` the literal `104` also occurs in `src/components/MarketingLayout.tsx`, inside the SVG
   path `C240,48 480,104 720,76`, and in `reader/shared.test.ts`'s `[1, 8, 60, 104, 500]` — the
   latter now explicitly a non-manifest file under AC 1(b)'s exclusion rule. An assertion that cannot
   pass is not a gate.)*
9. **AC 9 — Current read model.** No "Dismiss" control anywhere on `/demo` (`demo.tsx` ships
   `data-testid="dismiss"` today); rows carry the product's Mark read/unread toggle, Save and Undo;
   auto-read rows dim in place; undo toasts render. *Verify:* gate asserts the dismiss testid is
   absent and the read toggle and toast layer are present. **Every absence assertion is paired with a
   positive control** *(added 2026-08-08)*: the same testid is asserted PRESENT somewhere it must be,
   in the same run. An absent-testid check passes just as happily when the testid was renamed, so on
   its own it stops testing anything the moment someone renames it.
10. **AC 10 — Keyboard shortcuts.** `j`/`k`/`o`/`m`/`s`/`Esc` behave on `/demo` as on `/reader`.
    *Verify:* gate drives key events and asserts selection, sheet open/close, read state and save
    prompt. (Drawer interaction is AC 20, in Phase 3, because `MarketingLayout` does not wrap
    `/demo` until then.)
11. **AC 11 — Swipe.** Touch swipe on rows shows the motion feedback and reveal labels and performs
    the action at the reader's thresholds. *Verify:* gate with touch emulation at phone width.
12. **AC 12 — Real sidebar.** `/demo`'s sidebar is the reader's: collapsible with icon rail and
    trigger, clickable folders (folder-scoped reading), feed favicons from fixture data, badge
    counts, and the off-canvas drawer on mobile. **Absent** because the fixture adapter supplies no
    nav item for them (AC 4): Add feed, Manage feeds, Settings, Account, Log out, and **Reload app**
    (`reader.tsx`'s Reload app row, a PWA escape hatch that on `/demo` would silently reset the demo).
    **Present** and working on fixtures: Outbox and Recently Read. Each nav item's `active` /
    `aria-pressed` state tracks the active view on **both** routes (the opaque passthrough in "Who
    owns `view`"); axe cannot detect a missing pressed state on a control that renders, so this is
    asserted directly. *Verify:* gate walks each row asserting scope changes and `aria-pressed`,
    and asserts the absent rows by testid, **each paired with the same testid asserted PRESENT on
    `/reader` in the same run** *(added 2026-08-08)*. Without the control, renaming a nav row's testid
    in the shared sidebar satisfies every absence check on `/demo` while the row still renders there,
    which is the failure this AC exists to prevent. **The sidebar keeps the product's existing structure and
    labels** — Recently read and Outbox in the first nav group, the row labelled "All", the Library
    group being All plus the folder/feed tree, and no badge on Recently read. The design frames drew
    a different grouping; the product wins, per the design checkpoint outcome. Recently read is
    present, is reachable, and lists the items auto-read in River. *Verify also:* the gate asserts
    Recently read is empty on arrival and lists two items after two are auto-read.
13. **AC 13 — Real article sheet, inside the frame.** Opening an item shows the reader's right-hand
    sheet (scrim, slide-in, focus trap, Esc) with the pager ("N of total"), mark-read toggle and
    read-time estimate. Per the design checkpoint it stays the product's **right-hand sheet at the
    520px frame height** rather than becoming a full-frame overlay: faithfulness wins over comfort,
    and the frame keeps the fixed geometry that is direction B's whole argument. No frame drew this,
    so it is the one surface implemented from the reader's own behavior rather than from a drawing.
    Containment is achieved by `layout.portalContainer` and `layout.containment` (see the design
    checkpoint outcome), NOT by nesting: the sheet is a Radix portal with `fixed` positioning
    (`reader.tsx`'s `DialogPrimitive.Portal`, its overlay and its content) and would otherwise escape any container and paint over
    the site nav. **The sheet stays modal**, exactly as on `/reader` — focus trapped, page behind
    inert — so this AC constrains where its box sits, not whether the rest of the page stays usable.
    *Verify:* gate opens the sheet and asserts each element and
    Esc-to-close; asserts the sheet's bounding box lies within the frame's, so it overlays neither
    the site nav, the banner nor the footer; asserts the frame's height does not change when it
    opens; and asserts `/reader`'s sheet is unchanged via AC 2's suite.
14. **AC 14 — Save lands in the demo outbox.** The outbox starts empty. Completing save-with-why
    marks the item read, removes it from the unread list (the product's terminal save), fires
    `demo_save`, and the capture — rendered through the current header-block template with the
    item's real extraction state — appears in the Outbox view with status **`pending`**.
    `save_created` is never emitted. The 24h stall marker (`OUTBOX_STALLED_AFTER_MS`, relocated to
    `reader/shared.ts` per the manifest section, rendered at `reader.tsx`'s `outbox-stalled` marker) is suppressed
    by a capability flag, since a demo capture is never drained. *Verify:* gate performs a save and
    asserts the outbox row, its `pending` status, and the rendered markdown against the golden
    fixture; then **advances the page clock** past `OUTBOX_STALLED_AFTER_MS` and asserts
    `outbox-stalled` still does not render. Clock advancement, not a seeded old row, is the
    mechanism — a seeded row would contradict "starts empty", and asserting the marker's absence on
    a fresh save proves nothing since a current `savedAt` never triggers it. **The mechanism is
    named because both obvious spellings fail:** the marker is computed at render time
    (`reader.tsx`'s `outbox-stalled` marker), so `clock.setFixedTime` alone fires no re-render and the assertion passes
    whether or not the flag exists, while a bare `clock.fastForward('24:00:01')` fires every pending
    timer — including the 4-second outbox poll installed at `reader.tsx`'s 4-second outbox poll while the Outbox
    view is open — for roughly 21,600 callbacks. Install the clock before navigation, use
    `setFixedTime` past the threshold, then force a re-render by leaving the Outbox view and
    returning to it. Fix the clock at `savedAt + OUTBOX_STALLED_AFTER_MS + ε`, not at an absolute
    time — the save must happen before the clock is fixed, or `Date.now() - savedAt` is zero.
    (`page.clock.setFixedTime` keeps timers running and does not require `install()`; installing
    before navigation is the documented load-safe habit, not the thing that makes it work.
    `package.json` carries `"playwright": "^1.61.1"`, and `page.clock` shipped in 1.45.)
    The fixture adapter exposes no outbox poll interval, asserted by the adapter unit test that
    AC 6 already requires. **This AC also owns the `gate-capture-consumers.mjs` rewrite**
    (it reads `demo.tsx` and asserts it contains `articleBodyMarkdown`, satisfied today only via that
    file's inline capture `<pre>`): that gate is an AC 2 suite member (one of the two pure static ones), and this AC is what breaks it, so
    it is repaired in this phase rather than left red until Phase 3.
15. **AC 15 — Analytics correctness.** `demo_start` fires once on mount and `demo_save` on each
    save confirm, both from the route; no manifest module emits any event. **This AC owns the
    `gate-analytics.mjs` rewrite**: its `EXPECTED_CALL_SITES` pins the literal path `demo.tsx`,
    and its `/demo` block waits on `[data-testid="demo-capture"]`, the inline `<pre>` AC 14 replaces.
    The gate is an AC 2 suite member (it navigates to `/reader` four times) and its `/demo` cases run
    *before* its reader cases, so
    leaving the rewrite to Phase 3 would abort the file before its reader coverage ran and land
    Phase 2 on a red suite. *Verify:* the rewritten gate asserts the call sites and beacon
    payloads, and AC 2's suite is re-run green after it.
16. **AC 16 — Statelessness.** A scripted full pass (browse, mode switch, saves, mark-all, then a
    page reload — **not** a Refresh control, which the design checkpoint cut from `/demo`)
    issues zero POST/PATCH/DELETE to the app origin (`/app-*`, `/api/*`); third-party analytics
    beacons are excluded and are required by AC 15. A reload restores the initial fixture state.
    *Verify:* gate intercepts traffic **filtered to the app origin** and asserts request methods;
    reloads and re-asserts initial counts. (An unscoped filter previously read the three analytics
    beacons as app writes and failed an unrelated gate — `gate-demo.mjs`'s traffic filter.)
17. **AC 17 — One fixture module, shared with the video.** All demo data still comes from
    `src/fixtures/demoData.ts`. `video/Walkthrough.tsx` indexes `DEMO_FEEDS[0]`,
    `DEMO_FEEDS[1]`, `DEMO_ITEMS[0]`, `DEMO_ITEMS[1]` **positionally**, and both are plain arrays
    (`demoData.ts`'s `DEMO_FEEDS` and `DEMO_ITEMS`), not tuples — so a reorder is type-identical, `pnpm typecheck` would
    NOT catch it, and the video would silently change content. *Verify:* an order assertion folded
    into `scripts/gate-demo-fixture.mjs`, checking the identity of the first two feeds and first
    two items by `id`. The per-feed `mode`
    field is **retained as dead fixture data** even though AC 7 makes
    mode global, because `gate-demo-fixture.mjs`'s `mode` assertions check the source for at least one
    feed carrying `mode: 'river'` and one `mode: 'triage'`, and that gate is not in AC 23's rewrite
    list. `gate-video-shared-fixture.mjs` and `gate-demo-fixture.mjs` stay green untouched.

The last of Phase 2's criteria is numbered **28** rather than 18, because Phase 3 already owns 18 to
27 and an AC number is an identity the phase files cite, not a position. It starts its own list so
the number renders as written.

28. **AC 28 — `/demo` gets the optimistic behaviour too** *(added by the 2026-08-08 amendment;
    decided in scope by Nick. Numbered 28 and owned by Phase 2; the ledger is by owner, not by
    ordering.)* → S1. `main`'s optimistic mutation is not a `/reader` privilege. The fixture adapter
    implements the same four operations the server adapter does — mark, save, user preference and
    folder rename — so a mutation on `/demo` applies immediately and reconciles through the same
    `createMutator` state machine, rather than being the one route where the shared code takes a
    different path. This is what makes the AC 1 split earn its keep instead of merely complying with
    AC 4(a).

    **Which of the four operations are reachable on `/demo`** *(corrected 2026-08-08 after review
    round 2; the first draft named theme, which the design checkpoint removed)*:
    - **mark** — reachable, via AC 9's read toggle and AC 7's auto-mark.
    - **save** — reachable, via AC 14.
    - **user preference** — reachable via the toolbar's **mode, layout and density** controls only
      (AC 7, AC 8). **NOT via theme.** The design checkpoint cut the in-frame theme control, and AC 6
      makes the demo's theme a *read plus subscription* to `payload-theme` that
      `MarketingLayout`'s `applyThemePref` writes. There is therefore no `/demo` surface that issues
      a theme preference mutation through the adapter, and a gate must not go looking for one.
    - **folder rename** — **NOT reachable**, because AC 12 declares Manage feeds absent. The fixture
      adapter implements it as a no-op that satisfies the type rather than as behaviour.

    **The AC states the property; the WIRING is create-plan input** *(changed 2026-08-08 after AC 28
    carried a defect in three consecutive review rounds — a mechanism with no owner, then a getter
    with no subscription. Each fix specified the wiring more precisely and each was wrong in a new
    place, because the wiring is implementation detail this spec cannot settle.)*

    **The property: the gate must FAIL if the optimistic path is removed.** That is the whole
    requirement, and it is mutation-testable, which is what makes it worth having. The fixture adapter
    resolves synchronously, so an assertion that merely checks the UI updated would pass against an
    implementation that awaits the resolve first. The gate must therefore observe the UI in its
    updated state **while the operation is still in flight**, for **both** mark and save, and observe
    the in-flight state clear afterwards.

    Three constraints on however that is built, because each one already caused a defect:
    - **The in-flight state must be observable from a Playwright gate.** `Mutator.pending` is
      `(key: string) => number`, per key, and a gate does not know the key.
    - **Whatever exposes it must be push-based, not a getter.** Nothing on the mark success path
      writes React state, so a pull-based reading of an in-flight count never re-renders back to zero
      and the "cleared afterwards" half can never be observed. AC 6 was made explicit about exactly
      this hazard for theme; the same applies here.
    - **`/reader` keeps its current DOM.** Any attribute or element added for this is off by default
      and is expressed through the capability object, per AC 4(b), so `/reader` passes nothing and
      renders as it does today.

    *Verify:* the phase file records the mechanism it chose, and demonstrates the gate **failing**
    against a deliberately non-optimistic build of the same route, once. Without that demonstration
    this AC asserts nothing, which is the failure mode this spec has recorded three times. The
    Appendix carries a worked mechanism as create-plan input; it is a starting point, not a
    requirement.

    *Also verify:* **AC 16 still passes with the chosen deferral affordance active**, for both mark
    and save. Optimistic behaviour must not introduce an app-origin write on `/demo`, and the fixture
    adapter's operations are in-memory by construction. Whatever affordance the phase chooses is a
    test affordance and not a second code path: it changes **when** a resolve happens, never what it
    does, and AC 16 is what proves that.

### Phase 3 — chrome, theme, mobile, copy

18. **AC 18 — MarketingLayout chrome, direction B geometry.** `/demo` renders inside
    `MarketingLayout`: site nav with the brand lockup linking to `/`, footer, and the theme toggle,
    which is **the page's only visible theme control** (the reader toolbar's own is suppressed on `/demo` by
    an adapter capability flag, per the design checkpoint). Per direction B the page reads, top to
    bottom: **site nav, then the sample-data banner at page level, then the fixed-height demo frame,
    then the footer directly beneath it**. The banner is NOT inside the demo surface, and it carries
    `data-testid="waitlist-cta"` whose href is exactly `/#waitlist`. The frame is **520px tall at or
    above the `md` breakpoint**, sits in normal page flow via
    `layout.sizing: { heightPx, heightPxAtMd }`, and the page
    keeps one scroll context while the item list scrolls inside the frame.

    **The boundary is `md`, never a px literal** *(amended 2026-08-08; this AC previously said "at or
    above 768px width")*. PR #38 deleted `MOBILE_BREAKPOINT` and replaced it with `mdMediaQuery()`,
    which reads `--breakpoint-md: 48rem` off the stylesheet, so the boundary moves with the reader's
    font setting and is 1152px at Chrome's "Very large". The `heightPxAtMd` half of `layout.sizing`
    is therefore expressed as the Tailwind **`md:` variant** on a class that is a **literal in
    scanned source**. A gate that hard-codes 768 passes at the default font size and
    silently stops testing anything at any other, which is the same class of defect PR #38 fixed.

    **The gate does NOT call `mdMediaQuery()`** *(corrected 2026-08-08 after review round 2)*. That
    function is a module export in `src/lib/breakpoint.ts`, and its own docblock says it is
    browser-only and must be called from an effect; a Playwright gate runs in Node, and nothing
    exposes the module on `window`, so a gate cannot reach it. **The gate follows the precedent this
    repo already set** in `scripts/gate-sidebar.mjs` and `scripts/gate-features.mjs`: inside
    `page.evaluate`, read `--breakpoint-md` via
    `getComputedStyle(document.documentElement).getPropertyValue('--breakpoint-md')`, **assert the
    token equals `48rem`**, then query at that boundary and read `matches`. **The pin is deliberate
    and it FAILS on a theme edit**, which is the opposite of absorbing one: if someone changes
    `--breakpoint-md`, the frame's geometry assumptions need re-deciding, not silently re-basing.
    What the gate must never do is hard-code a **pixel** width, because that disagrees with the CSS
    for any reader whose browser font is not 16px. `scripts/gate-sidebar.mjs` does exactly this: it
    reads the token, asserts `48rem`, and queries `(min-width: 48rem)`. Note also that a media query
    cannot yield a viewport width: the gate **chooses** the two viewports and uses the query as a
    **precondition** confirming which branch is under test, never as the source of the widths.

    *Verify:* gate asserts
    nav, footer, the wordmark href, the banner testid **and the CTA's literal href** (today it is
    `/` and `gate-demo.mjs`'s CTA href assertion asserts that, so the assertion changes with it); asserts the banner
    is a sibling above the frame rather than a descendant of it; **asserts, at a desktop viewport
    where the in-page `matchMedia` precondition reports at-or-above `md`, that the frame's computed
    height is 520px** (AC 21 asserts the 540px branch below `md`); asserts the footer's
    top edge sits within one viewport-height of the frame's
    bottom, which is direction B's actual benefit over A; asserts the desktop sidebar is contained
    by the frame (`ui/sidebar.tsx`'s desktop branch is `fixed inset-y-0 h-svh` by default and would otherwise span
    the viewport, which `layout.containment: 'framed'` fixes by swapping the height token as well as
    the positioning); asserts the document does not scroll horizontally; **and toggles the site
    nav's theme control and asserts the demo frame's resolved theme follows within the same page
    session** — this is AC 6's end-to-end proof, which can only run once `MarketingLayout` wraps
    `/demo`, and the subscription in AC 6 is what makes it pass.
    **On theme controls:** `MarketingLayout` always renders TWO `ThemeToggle`s — one desktop
    and one mobile (`data-testid="theme-toggle"` and `theme-toggle-mobile`), both in the DOM
    at every width with CSS hiding one — and the reader's own control reuses the **same** testid
    (`reader.tsx`'s `theme-toggle` control). So a literal "exactly one theme control" count fails on a correct build.
    The assertion is instead: **exactly one theme control is visible at each tested width, and no
    element bearing the reader toolbar's theme-control testid renders inside the demo frame.** The
    reader toolbar's control is given a distinct testid so the two are separable.
19. **AC 19 — The waitlist anchor actually lands.** `MarketingLayout.tsx`'s desktop nav and its mobile
    drawer both use a bare `href="#waitlist"`, which on any page without a waitlist
    section — `/demo` included — resolves to `/that-page#waitlist` and goes nowhere. The footer already uses the correct `/#waitlist`. Both bare anchors become `/#waitlist`.
    *Precondition:* the gate runs against a database seeded with the `home` marketing page, since
    `id="waitlist"` lives in `src/components/MarketingBlocks.tsx`'s waitlist section and `/` 404s unseeded.
    *Verify:* from `/demo`, clicking the nav waitlist link and the banner CTA each navigate to the
    homepage **and leave the `#waitlist` element in the viewport** after navigation settles — not
    merely a URL containing the fragment. The phase file records the reproduction before the fix.
    If the element is still not in view once the hrefs are correct, the secondary suspect is
    `scrollRestoration: true` (`src/router.tsx`'s `scrollRestoration`) resetting scroll on hydration; investigate and
    record the actual cause rather than assuming it.
20. **AC 20 — Shortcuts yield to the drawer.** `MarketingLayout` publishes a drawer-open signal
    (`menuOpen` is private state today, `MarketingLayout.tsx`'s `menuOpen`, with no context or callback), and
    the shell suppresses its shortcuts while the drawer is open. The real collision is narrow: the
    drawer binds only `Escape`, on `window`, only while open (`MarketingLayout.tsx`'s drawer Escape listener);
    `j`/`k`/`o`/`m`/`s` collide with nothing. `/demo` has two drawers — the site nav's
    (`MarketingLayout.tsx`'s mobile drawer) and the demo frame's own sidebar drawer (a Radix `Sheet`,
    `ui/sidebar.tsx`'s mobile `Sheet`, which handles Escape itself via DismissableLayer) — but **the modality
    decision means they cannot both be open by pointer, in either order**, so no two-layer Escape
    case is specified. Opening the site drawer first puts its scrim
    (`MarketingLayout.tsx`'s drawer scrim, `fixed inset-0 z-40`) over the whole viewport, so the frame's
    trigger is not clickable; opening a frame surface first makes it modal, so
    `nav-mobile-toggle` is not clickable. The only route to both is `Cmd/Ctrl+B`
    (`ui/sidebar.tsx`'s `Cmd/Ctrl+B` window listener, a `window` listener in the shadcn primitive that fires through the
    scrim), which **is in the suppression set** along with `j`/`k`/`o`/`m`/`s`, so the state stays
    unreachable by design rather than by accident. *Verify:* gate opens the site drawer at phone
    width and asserts (a) `j`, `o` and `Cmd/Ctrl+B` do nothing — selection does not move, no sheet
    opens, no frame drawer opens; (b) `Escape` closes the site drawer; and (c) with the site drawer
    closed, `Escape` closes the frame's sheet or drawer and nothing else. **Modality is asserted
    directly:** with the frame's drawer open, `nav-mobile-toggle` is not actionable.
21. **AC 21 — Phone width works.** At 375×812: no horizontal overflow on `/demo`, the sidebar is
    the off-canvas drawer and opens and closes, rows are actionable by touch, and the article sheet
    is usable. Per the design checkpoint the frame is **540px tall below the `md` breakpoint**
    *(amended 2026-08-08; this AC previously said "below 768px width" — see AC 18's boundary note and
    the amendment's "The base moved by FOUR merges")*, and the
    drawer, its scrim and the toolbar all render **inside the frame bounds** via
    `layout.portalContainer` + `layout.containment` — the drawer must not paint over the site nav.
    The drawer keeps the shared primitive's 288px width. The toolbar wraps to its own row beneath
    the scope strip. **The drawer stays modal**, so while it is open the page behind it is inert by
    design; the assertion is about where its box sits, never about the nav remaining clickable.
    375×812 is below `md` at every font size this project supports, so it remains a valid phone
    viewport; what changes is that the gate **confirms** "below `md`" from the stylesheet token
    rather than asserting a 768 literal, so it still tests the right branch when the boundary moves.
    It reads the token and builds `matchMedia` in-page exactly as AC 18 describes, following
    `scripts/gate-sidebar.mjs`; it does not call `mdMediaQuery()`, which a Node-side gate cannot
    reach.
    *Verify:* a `/demo` phone-width gate asserting
    `document.documentElement.scrollWidth <= innerWidth`; asserting the in-page `matchMedia` reports
    below `md` at this viewport, so the 540px branch is the one under test, and asserting the frame's
    computed height is 540px; driving the drawer open and closed;
    asserting the drawer's and scrim's bounding boxes lie within the frame's, and that the site
    nav's box is not overlaid by either, **measured at page scroll 0** (`MarketingLayout.tsx`'s header is
    `sticky top-0 z-50`, so once the page scrolls the header's rect legitimately overlaps the
    frame's region and the test would fail on a correct build); asserting the toolbar occupies its
    own row below the scope strip; and completing a save.
22. **AC 22 — Banner copy is a committed constant.** The banner renders from a named exported
    constant `DEMO_BANNER_COPY` **declared in the demo route file, not in a manifest module**,
    replacing the placeholder flagged at `gate-demo.mjs`. *Verify:* the gate asserts the
    rendered text equals the constant's value, so the wording can change without reopening this AC.
23. **AC 23 — `gate-demo.mjs` rewritten and the suite re-run** *(infrastructure)*. `gate-demo.mjs`
    is rewritten against the new structure, including its `ROW_H = 104` pin. It navigates
    only to `/demo`, so it is not an AC 2 suite member and can safely land here; the two gates that
    ARE suite members are rewritten in Phase 2 by AC 14 and AC 15, because that is the phase that
    breaks them. **AC 2's suite is re-run after this phase** and the new evidence pasted. This AC
    also carries the two deliverables Constraints mandate: the dated `docs/monetization.md` entry
    and the deletion of the lane brief in the merging PR — deleted only **after its
    durable findings are extracted into the PR body**, which PIPELINE.md states is not optional,
    because the brief holds what was reproduced before any code changed and the per-round review
    decisions that a diff does not carry. **The brief is `docs/lanes/demo-rebase.md`, not
    `docs/lanes/demo-parity.md`** *(corrected 2026-08-08; the old path names the superseded worktree
    and does not exist here, which made this Verify clause unrunnable)*. It is created at the start of
    the re-application and carries the superseded lane's durable findings forward, so nothing the
    abandoned branch learned is lost when its brief goes with it. *Verify:* `gate-demo.mjs` passes,
    AC 2's suite passes, the ledger entry exists, the PR body carries the extracted findings, and
    `docs/lanes/demo-rebase.md` is deleted.
24. **AC 24 — Accessibility.** axe-core against `/demo` at desktop and phone width, in both themes,
    reports zero violations tagged `wcag2a`, `wcag2aa`, `wcag21a` or `wcag21aa` — the same four
    tags `scripts/gate-a11y.mjs` already pins, since WCAG 2.1 is where reflow (1.4.10),
    orientation (1.3.4) and the pointer/target criteria (2.5.x) live, which are exactly S2's
    phone-parity claims. The list keeps working grid semantics (`tabIndex`,
    `aria-activedescendant`, `aria-selected`), and `MarketingLayout`'s header and footer landmarks
    are now inside the scanned page. **The shell takes `layout.landmark: 'region'` on `/demo`**, so
    the page has exactly one `main` — `MarketingLayout.tsx`'s `<main>` already renders one and the shell
    renders its own at `reader.tsx`'s shell `<main>`, which would otherwise nest. `/reader` keeps
    `layout.landmark: 'main'` by default. *Verify:* the axe step, **plus an explicit assertion that
    `/demo` contains exactly one `main` landmark** — the nested-main rules
    (`landmark-no-duplicate-main`, `landmark-main-is-top-level`, `landmark-unique`) are axe
    best-practice rules and this AC pins only the four WCAG tags, so the tag filter alone would pass
    a page with two mains.
25. **AC 25 — Graceful exit.** From `/demo`, a visitor reaches `/` via the wordmark and the site
    nav without touching the waitlist CTA. *Verify:* gate clicks the wordmark and asserts
    navigation.
26. **AC 26 — `/demo` imports and renders the shared modules** *(infrastructure, the drift guard)*.
    **Half (a) CLOSED IN PHASE 2 on 2026-08-10, ahead of its planned phase**, by Nick's decision
    during that phase's second review stall: `/demo`'s `mark` and `runSave` were ported onto the
    shared `reader/optimisticMutation.ts` core, which was the last manifest module the route did not
    reach. `gate-module-boundary.mjs` passes without `--ac27-only` from that commit, and
    `measure-module-graph.mjs` reports `demo.tsx reaches 22/22`. Half (b) and the gate's move onto
    AC 2's suite stay with Phase 3. The phasing moved; the criterion below did not.
    Two halves, because an import-graph walk alone cannot tell a rendered module from a dead
    import. *Verify:* (a) the AC 3 source-level gate, extended to assert `demo.tsx`'s import graph
    reaches **every** manifest module, transitively — no browser, so it runs in CI on every PR; and
    (b) the browser suite asserts that the testids of every manifest module flagged `rendersDom`
    (AC 1) are present on `/demo` at runtime. **Every `rendersDom` entry carries a stable testid that is
    UNIQUE ACROSS THE MANIFEST, and AC 1's gate requires both** *(added 2026-08-08; strengthened to
    uniqueness after review round 6)*. Stability alone is not enough: `data-testid="open-item"` is
    `ArticleCardBody.tsx`'s only testid at `7899ff9`, and the same literal occurs in `GridCard.tsx` and
    twice in `reader.tsx`'s row markup, so a non-unique testid lets half (b) pass against a build that
    bypasses the module and inlines the same markup — which is the drift this guard exists to catch.
    Half (b) drives the interaction sequence AC 7 to AC 14 already specify and asserts each module's
    unique testid at the point that module renders. **Five modules render only under a condition** and
    the sequence must reach each: `SavePrompt.tsx` during a save, `ArticleView.tsx` in article layout,
    the article sheet when an item is open, `EmptyState.tsx` on an empty list, and `GridCard.tsx` in
    grid layout. Modules flagged otherwise are exempt: `shared.ts` is
    132 lines of class strings and pure functions with no JSX, so no runtime assertion can reach
    it, and half (a)'s import-graph walk is its only coverage. Half (a) fails
    against a stub demo that bypasses the modules, demonstrated once in the phase file.

    **Reachability is a DELIVERABLE of this work, not a property of `main`.**
    `node scripts/measure-module-graph.mjs` at `7899ff9` reports `demo.tsx` reaching **4 of 9**
    modules under `reader/` and `reader.tsx` reaching **8 of 9**. So this AC does not describe a state
    that holds and must be preserved; it describes one the extraction must **create**.

    **This AC states a property and carries no per-module disposition** *(changed 2026-08-08 after it
    carried a defect
    in four consecutive review rounds — a module with no importer, a claim about helpers never called
    on `/demo`, a list of five where the manifest has six, then a gap count that was wrong again. Each
    fix was a new hand-written enumeration, and each was wrong somewhere else. Which modules are
    unreached is a fact about the tree on the day, so it belongs to the phase file. The modules this AC
    still names are **measured negative controls**, which is a different thing from a disposition: they
    are evidence that the gate can fail, not a list the gate reads.)*

    The property, in three parts:
    1. **The gate enumerates `reader-modules.json`**, never a paragraph, and requires each entry to be
       reachable from **`demo.tsx`**. A module added later therefore cannot escape the check by being
       absent from an explanation. **AC 27 is the `reader.tsx` half of this same rule** and owns it;
       the two are stated once each rather than once and a half, because one requirement in two places
       is what caused the round-3 stall.
    2. **The phase file names the importer for every module the measurement reports unreached**, one
       line each, checked against the tool's output rather than asserted. That list is re-derived per
       phase, because it changes as the extraction proceeds.
    3. **Reachability is created by adding an IMPORTER, never by moving a DECLARATION out of a
       module.** Moving a symbol out to "put it where it is used" makes its module less reachable and
       breaks its unit test, which is the opposite of the goal. A shared module that needs a pure
       helper imports it; the declaration stays put.

    **Which phase this closes in.** Half (a) requires `demo.tsx` to reach the whole manifest, and
    `demo.tsx` is not rebuilt on the shared modules until Phase 2, so **this AC is first required
    green at the Phase 3 commit that owns it**. A partial demonstration lands at the Phase 2 commit
    and is recorded there. **AC 27 is first required green at the Phase 1 commit**, since
    Phase 1 is what rebuilds `reader.tsx`. *(Both ACs remain OWNED by Phase 3 in the ledger, which is
    where they are verified and closed. "First required green" is a stricter earlier deadline, not a
    change of owner.)*

    **The negative control is real code, not a stub.** `KeyboardHint.tsx` is imported only by
    `reader.tsx` at `7899ff9`, so **this AC fails against `main` today** and the phase file records
    that failure and its later pass. (`ArticleView.tsx` is the mirror case and belongs to AC 27.) Both
    are modules this spec lists as joining the manifest as-is, which is what makes them honest
    controls. Together they replace the stub demo the spec previously had to construct in order to
    prove the gate could fail.

    **One cross-AC dependency, recorded because neither AC shows it alone:**
    `reader/optimisticMutation.ts` is reachable from `demo.tsx` only because AC 28 puts optimistic
    behaviour there. Its sole non-test importer on `main` is `reader.tsx`, a route file. Cutting
    AC 28 later would break AC 26.

27. **AC 27 — `/reader` imports the same modules** *(infrastructure)*. **This AC is the `reader.tsx`
    half of AC 26's rule 1**, and it owns that half outright: the gate enumerates
    `reader-modules.json` and requires each entry to be reachable from `reader.tsx`. AC 26 states the
    `demo.tsx` half. They are written once each rather than once and a half, because one requirement
    living in two places is what caused the round-3 stall on this document.

    `ArticleView.tsx` is the measured negative control for THIS half: it is imported only by
    `demo.tsx` at `7899ff9`, so this AC fails against `main` today and the phase file records that
    failure and its later pass. **This AC is first required green at the Phase 1 commit**, since
    Phase 1 is what rebuilds `reader.tsx` on the shared modules; AC 26's `demo.tsx` half waits for
    Phase 3, because `demo.tsx` is not rebuilt until Phase 2. It stays **owned by Phase 3** in the
    ledger, where it is verified and closed. *Verify:* the same gate, in CI.

## Client / external dependencies

- ~~**PR #37 merged**~~ — **DISCHARGED 2026-08-08.** #37 (homepage "Try it yourself" → `/demo`) is
  merged and is in `main` at `7899ff9`. The funnel story is still incomplete until **a release is
  cut**, which merging does not do; that remains Nick's, and it is outside this spec.
- ~~**PR #38 (`chore/carried-advisories`)**~~ — **DISCHARGED 2026-08-08, and it changed an AC.** #38
  is merged (`5d8c7b7`). It did the px-vs-rem breakpoint split this entry anticipated: it **deleted
  `MOBILE_BREAKPOINT`** and replaced it with `mdMediaQuery()` in `src/lib/breakpoint.ts`. AC 18 and
  AC 21 pinned their frame geometry to a literal 768 that no longer exists anywhere in the product,
  so both were amended to derive the boundary from the stylesheet. See "The base moved by FOUR
  merges" in the amendment. This entry is the record that the dependency was flagged, deferred to
  Phase 3, and then came due at the amendment instead.
- **PR #41 merged** (admin panel fonts and collection labels) — in `main` at `7899ff9`. No AC
  consequence; recorded so the base is fully accounted for.
- **Banner copy wording** (AC 22) — Nick, any time before project close. The constant ships with
  the current text if no new wording is given, and the AC still closes.
- **Claude Design checkpoint** — UI-heavy work, so per the pipeline a design pass with Nick's
  sign-off happened on **2026-08-05**. Both open questions are answered, the answers are folded into
  AC 12, AC 21 and AC 24, and no AC remains provisional. See "The design checkpoint outcome". This
  dependency is **discharged**; the frames are an input to create-plan.
- **Seeded database** for the AC 19 gate (the `home` marketing page with the waitlist block).
- **Asana** — close `1217199819184404` at review-code on the phase carrying AC 25, per the
  pipeline (subtasks close on a clean review, not inside an AC). `1216915654884291` closed
  2026-08-05. `1217199819162278` closes via PR #37 plus a release, outside this spec.

## Constraints

- **Behavior-preserving for `/reader`** (AC 2). `reader.tsx` is **6,390 lines** in one function
  *(updated 2026-08-08; it was ~5,300 before PR #40)*; the
  plan must slice the extraction so every phase commit keeps the reader suite green. Nothing lands
  on a broken build (CLAUDE.md).
- **CI runs on EVERY COMMIT** *(changed 2026-08-08 at create-plan; this said "once, at PR time")*.
  `.github/workflows/ci.yml`'s push trigger is `branches: ['project/**']` and this work moved onto
  **`project/demo-parity`**, so every phase commit gets a commit-stage run. The old constraint was set
  when the branch was `feat/**` and CI minutes were the binding cost; that cost was settled on
  2026-08-07 (a $15/month limit buying roughly 2,500 minutes on top of Pro's 3,000, against a commit
  stage of three to four minutes), and PIPELINE.md now treats a commit the commit stage has never run
  against as not integrated. Phases 1 and 2 still paste local gate evidence into the phase files,
  because the browser gates do not run in CI, but they are no longer the ONLY automated feedback.
  CI runs typecheck, unit tests, `pnpm build`, `gate-analytics-inlined.mjs`,
  `scripts/access-matrix.mjs`, `scripts/check-indexes.mjs` and a dev-server boot; it **does**
  provision Mongo 7 and Mailpit, so the reason the browser gates are excluded is the browser plus
  PIPELINE.md's commit-stage rule, not the database. Phases 1 and 2 rely on local gate evidence
  pasted into phase files. The AC 3 / AC 26 / AC 27 source-level gate is browserless and is added
  to CI.
- **Branch `project/demo-parity`** from `main` at `7899ff9`, one PR, three phases as commits, in
  the `demo-rebase` worktree, with a lane brief at **`docs/lanes/demo-rebase.md`** deleted in the
  merging PR (AC 23). *(Amended twice on 2026-08-08. It was `feat/demo-parity` with a brief at
  `docs/lanes/demo-parity.md`; that branch is superseded, and its brief does not exist in this
  worktree, which made AC 23 unrunnable. It then became `feat/demo-parity-on-main`, and at create-plan
  Nick moved it to `project/demo-parity` so the `project/**` push trigger gives per-commit CI. The
  superseded branch stays on GitHub as PR #39.)* Do NOT branch from `project/riverbed-v1.5` (orphaned,
  405 commits behind — CLAUDE.md), and do NOT branch from `feat/demo-parity`, which no longer merges
  with `main`.
- **The lane runs on its own database and ports**, following the convention `docs/lanes/outbox.md`
  already sets: a dedicated `MONGODB_URL` such as
  `mongodb://localhost:27019/riverbed_demo_parity`, its own dev-server port and its own Mailpit.
  **This worktree has no port and no dev server yet, and 3002 is taken by the `demo-work` worktree**,
  so the brief assigns a free one before any browser gate runs.
  This is a hard requirement rather than tidiness, because AC 2's suite opens with a prefix-wide
  destructive `purge-gate-residue.mjs --apply`, and running that against a shared database would
  tear out a parallel lane's fixtures mid-assertion. The lane brief records the literal values.
- **No doc-only PRs**; this spec rides the branch's PR.
- **Manifest modules stay analytics-free** (v1.5 constraint, 2026-07-24).
- **`demo` stays** in the reserved-slug denylist (`src/collections/MarketingPages.ts`), in
  `robots.txt` (`Allow: /demo`) and in the sitemap. No SEO surface changes.
- **Theme mechanism is the existing one**: `payload-theme` localStorage + `InitTheme` +
  `html[data-theme]` tokens in `globals.css`. No new theming system, no `dark:` variants.
- **Payload conventions:** generated types from `src/payload-types.ts`; `req` +
  `overrideAccess: false` on user-scoped Local API calls; admin components as strings.
- **No em-dashes in any UI string this work ships** (banner copy, empty states, toasts).
- **Append a dated `docs/monetization.md` entry** (AC 23): this work makes `/demo` the primary
  pre-registration conversion surface while registration stays gated, which is a gating and funnel
  decision the ledger exists to remember (CLAUDE.md).

## Appendix — topology input for `/eng:create-plan`. NOT acceptance criteria.

**Nothing in this appendix is gated, and nothing in it is a commitment.** It is what was measured or
read on 2026-08-08, recorded so create-plan does not rediscover it. **It is expected to be stale by
the time each phase runs, and the phase file re-measures rather than trusting it.**

This section exists because the amendment stalled three times, and round 4 showed why: the spec was
pinning implementation topology, which literal lives in which file, which functions must stay
declared in `reader.tsx` and in what order, which modules are unreached this week. PIPELINE.md puts
that class of fact in the phase file, which is re-derived per phase and reviewed just-in-time against
current reality. Holding it here, ungated, is the structural fix.

**The boundary, stated precisely, because the first version of this sentence overclaimed and was
false.** Above this line, **no AC names a gate's internal constants, its coupling lists, or a
per-module disposition as an acceptance criterion**. That is the class of fact that stalled this
document three times. **Deliverable file identities REMAIN normative and are meant to**: AC 5 requires
`readerServerAdapter.ts` to exist and `mutationTransports.ts` not to, AC 1 requires the manifest and
the two moved components, AC 8 pins where `104` may occur among manifest modules, and AC 23 pins
`gate-demo.mjs`'s own `ROW_H`. Those are what the work delivers, not how a gate is wired. AC 2 also
still quotes two script behaviours as requirements — `purge-gate-residue.mjs`'s `--apply` flag and
`_fixture-cleanup.mjs`'s no-argument return — because both are reasons the suite would silently delete
nothing or delete a neighbouring lane's fixtures, which is a correctness property rather than a
coupling.

### Re-measure first

```
node scripts/measure-module-graph.mjs
node scripts/measure-module-graph.mjs --json
```

Its boundary is `src/` only. `video/` and `scripts/` are outside it, and vite-only aliases are not
resolved.

### The `mutationTransports.ts` split, as understood on 2026-08-08

Fifteen exports; four call `fetch` (`sendMark`, `sendSave`, `sendUserPref`, `sendFolderRename`). The
other eleven are pure. `subscriptionRoute` is imported from `src/lib/feedManageActions.ts`, which
fetches four times, so a two-way split leaves the pure half reaching the network. Hence three ways:
the five route paths to `src/app/_frontend/readerRoutePaths.ts`, the eleven pure exports to
`src/app/_frontend/reader/mutationKeys.ts`, the four `send*` to
`src/app/_frontend/readerServerAdapter.ts`. `feedManageActions.ts` imports `subscriptionRoute` back.

**Why the route paths sit inside `_frontend/` and not `src/lib/`:**
`scripts/gate-optimistic-sources.mjs` walks `CLIENT_TREE = 'src/app/_frontend'` only, and **fails
outright** when the `'/app-items/mark'` literal occurs zero times in what it walked. Under `src/lib/`
the literal becomes invisible to it and no re-pointing satisfies it.

### Suite-gate couplings known on 2026-08-08

AC 2 requires the phase file to enumerate these before editing anything. What was found:

- **`gate-optimistic-sources.mjs`** — `ALLOWED` names the one file where `'/app-items/mark'` may
  occur, and after the split that is **`readerRoutePaths.ts`**, where `MARK_ROUTE` lands, not the
  adapter. `transportSources` names where the transports are derived from, and that becomes
  **`readerServerAdapter.ts` plus `src/lib/feedManageActions.ts`**; dropping the second would
  silently stop covering `renameSubscription` and `moveSubscriptionFolder`. `EXPECTED_TRANSPORTS` is
  an exact count derived from top-level exported `async function` and `export const … = async` forms;
  whether it moves depends on how the adapter exposes its read operations, so re-derive it and record
  the derivation either way. The derived set also doubles as the forbidden-bypass set. `GRADED` maps
  ten function names that must resolve in `reader.tsx` (`doSave`, `runSave`, `setTheme`, `mutatePref`,
  `setLayoutPref`, `setDensityPref`, `setDefaultModePref`, `renameFeed`, `renameFolder`, `moveFeed`),
  with `EXPECTED_GRADED = 10`. `EXEMPT_WRITERS = 5` and a `setItems(` line scan complete it.
- **`gate-optimistic-save.mjs`** — requires `const runSave = async (` to resolve and anchors the end
  of its body on the literal `const autoMarkRead = (` **appearing after it**, then asserts
  `op()?.track('save_created')` occurs exactly once. `autoMarkRead` is River's auto-mark and is a
  natural candidate to move in a list-container extraction; if it moves, or is merely reordered
  before `runSave`, this gate breaks and nothing else in the suite will say why.
- **`gate-capture-consumers.mjs`** — reads `reader.tsx` for `DEFAULT_BODY_TEMPLATE_PREVIEW`, and
  reads `demo.tsx` for `articleBodyMarkdown`.
- **`gate-density.mjs`, `gate-article-layout.mjs`** — comment-only references to `ROW_HEIGHTS`.
  **`gate-mode.mjs`** mentions it too but location-free, so the relocation does not falsify it.
  **`gate-demo.mjs`** pins `demo.tsx`'s own `ROW_HEIGHT`, and AC 23 rewrites it wholesale.
- **`gate-video-shared-fixture.mjs`** — reads `reader.tsx` only as part of a `walk('src')`, so it is
  outside AC 2's membership rule and stays untouched.

### A worked mechanism for AC 28, offered not required

The route reads a `?defer=<operation>` search param and passes a deferral hook into the fixture
adapter's constructor, so no manifest module learns anything about it. The adapter **pushes** its
in-flight count into shell state on every change, rather than exposing a getter, because nothing on
the mark success path writes state and a pull-based read would never re-render back to zero. The
shell renders it on its root, gated by a capability member defaulting off so `/reader` is unchanged.
The gate then asserts the UI updated while the count is non-zero, and that it returns to zero.
`?defer` needs to cover **save as well as mark**, since save's plain-`/demo` assertion is vacuous on
a synchronous adapter, and the release needs to be deterministic so the gate knows how long to wait.

Also unresolved and worth an early decision: AC 26(b) asserts the testids of every `rendersDom`
module are present on `/demo`, but `SavePrompt.tsx` renders only during a save, `ArticleView.tsx` only
in article layout, and the article sheet only when an item is open. Half (b) has to drive the
interaction sequence AC 8 to AC 14 already specify, and assert each testid at the point its module
renders.

### Three proven designs that live only in the lane brief

AC 23 deletes `docs/lanes/demo-rebase.md` at merge, and the PR body is not a spec, so these are
recorded here too: the folder-detail surface is off on `/demo` via a **`folderDetail` capability**,
not by feeding a shared module a null value; the fixture adapter is a **lazy `useState` initializer,
not `useMemo`**, because it holds the demo's data state; and capability completeness is enforced by
**`Record<keyof ReaderCapabilities, …>`**, a type that fails to compile, after three regex attempts
each proved defeatable. That last one is why any new capability member is compiler-enforced rather
than review-enforced.

## Open questions

**None open. No live items.** Each round's findings are recorded below with its resolution attached,
as a dated record rather than as a queue *(made round-agnostic 2026-08-10; the header named only the
round that had most recently closed, and round 1's own A3 was that same header going stale)*.

The scoped review ran three rounds against the 2026-08-09 AC 4(a) reversal, returning 2 blocking each
time. It was scoped on purpose: the reversal, every clause depending on it, and the AC ledger. It did
not re-audit the 28 ACs, which twelve earlier rounds had. **Round 3 was a declared stall, and it was
resolved structurally rather than by a fourth round** — see "The boundary rule has ONE statement"
above, and the Review log. What each round swept, and the negative results it reached, are in its own
Review log entry.

### B1 — the allowlist AC 4(a) names as its remedy does not exist

AC 4 clause (a) defines its check as the graph "minus a stated allowlist", and the reversal paragraph
says "when it does the failure is loud and one allowlist line settles it". The amendment's AC 4
section adds "AC 4(a) gains no allowlist entry, which is the point of the split", which presupposes an
artefact with entries. **There is no allowlist**: `grep -rn "allowlist\|ALLOWLIST\|ALLOWED"` over
`scripts/gate-module-boundary.mjs`, `scripts/measure-module-graph.mjs` and
`src/app/_frontend/reader-modules.json` returns two hits, both prose comments.
`gate-module-boundary.mjs` pushes every `reachesFetch` entry into `offenders` unconditionally, so
there is no structure an allowlist line could be added to.

**"One allowlist line" is also the wrong shape.** The reviewer mutation-tested the exact case the
reversal describes, appending a type-only import of a fetching module to `reader/shared.ts`:
`node scripts/gate-module-boundary.mjs --ac27-only` reported `FAIL: AC 4(a): 15 violation(s)`, one per
module whose graph reaches `shared.ts`. An allowlist keyed on the offending MODULE needs fifteen
lines; only one keyed on the EDGE, source to target, needs one. The spec does not say which.

**RESOLVED (Nick, 2026-08-09): there is no allowlist, and the phrase is deleted from all three
places.** AC 4(a) now states the absence outright, states the remedy the tree already demonstrates
(move the shape into `reader/adapter.ts`), records both measurements that make the absence safe rather
than optimistic, and states that a genuine future exemption returns as a spec change rather than as a
line someone adds to a gate. The fifteen-violation measurement is kept in the clause, because it is
the reason an allowlist would have been the wrong shape of remedy even if one had existed.

### B2 — AC 4(a)'s environment clause is per-file in the spec and transitive in the gate

AC 4 clause (b)'s Verify says "no manifest module **references** `window.location`,
`import.meta.env` or `process.env`", which reads per-file, and the amendment's AC 1
qualifying-test sentence repeats that form. The shipped gate walks the graph instead, and the two
readings diverge materially.

Under the spec's literal wording nothing in the tree violates the clause:
`grep -n "window.location\|import.meta.env\|process.env"` over `ReaderShell.tsx`, `ReaderSidebar.tsx`
and `ReaderToolbar.tsx` returns nothing. Under the shipped reading all three violate it, four hops
away through `ui/sidebar.tsx` → `use-mobile.tsx` → `src/lib/breakpoint.ts`, whose `import.meta.env.DEV`
is the flagged read. The gate stays green only through `ROUTE_INVARIANT_ENV`, which exempts
`import.meta.env.DEV|PROD|MODE|SSR` and **appears in no acceptance criterion**. Its three exemptions
are printed by the run.

**This is not a phase-1 accident Phase 3 can drop.** `ui/sidebar.tsx` is a file this spec names as
modified in place, and the design checkpoint mandates `mdMediaQuery()` from `src/lib/breakpoint.ts`
for the frame boundary, so AC 18 and AC 21 make the edge recur by design.

**RESOLVED (Nick, 2026-08-09): the environment check walks the graph, and the exemption becomes
criterion content.** AC 4(a) now says the check walks the same transitive graph as the fetch check,
exempts `import.meta.env.DEV`, `.PROD`, `.MODE` and `.SSR` as build-mode invariants that cannot
express route identity, and makes every other member including every `VITE_*` a violation. It also
requires the gate to PRINT every exemption it applies, and pins a mutation control
(`import.meta.env.VITE_IS_DEMO` inside a manifest module's graph must make AC 4(a) fail). The graph
reading won because it is the reading AC 3 and AC 4(a)'s fetch check already use, and because a
per-file reading would let a manifest module derive route identity through any one-line helper.

### The four advisories, all folded in 2026-08-09

- **A1** — the reversal says "the reasoning AC 3 gives for counting them is unchanged and now covers
  both", and AC 3 no longer carries that reasoning: the same edit deleted the sentence
  (`git show 4017fb3` removes "a type import of a route file is exactly the knowledge it forbids").
  Restate the clause inside AC 3, or drop the cross-reference.
- **A2** — the amendment's manifest-qualification test is per-file where the real check is transitive,
  and the reversal widened the gap: `adapter.ts` goes from a one-file graph to six, `sidebarTree.ts`
  from two to eight, purely because type-only edges now count. Reword to "its transitive graph reaches
  no `fetch`, no route file and no route-identity environment read".
- **A3** — this section's own 2026-08-08 header said "none open. The spec is `approved`", which the
  reversal falsified. Fixed by this entry; the frontmatter was already correct at `in-review`.
- **A4** — the reversal notice sits inside clause (b), after two Verify clauses, while clause (a) is
  the clause it governs and carries no pointer to it. Move it, or leave a cross-reference in (a).

### Round 2's findings, all resolved 2026-08-10

Round 2 returned 2 blocking and 4 advisory. **One is shape (b) under PIPELINE.md** — the round-1 B1
fix carried the next defect, in the same AC — and it is recorded as one occurrence rather than a
declared stall, since round 1's own findings were not carried by any earlier fix.

- **B1 (shape (b))** — the round-1 B1 sweep deleted the allowlist from the spec's three sections and
  missed the same sentence in two CHECKED-IN artefacts: `scripts/measure-module-graph.mjs`'s comment
  above `edgesOf`, and `docs/plans/riverbed-demo-parity/phase-1-componentize-and-seam.md`. The script
  comment is the worse of the two, because it is the text an implementer reads at the exact moment
  the over-strict failure fires, and it instructed the remedy AC 4(a) now forbids. **RESOLVED:** both
  reworded to the real remedy, and the script comment gained an explicit "there is no allowlist, and
  do not add one here". The round-1 review-log claim "all three places it appeared" is corrected to
  the three spec sections it actually swept.
- **B2** — AC 4(a) names three network markers and the gate implemented `fetch(` alone. A mutation
  adding a `useQuery(` call to a file three manifest modules reach transitively passed AC 4(a) green,
  while the gate's own header comment claimed all three were covered. The oracle had counted
  `useQuery` and `axios` per file since it was written and never surfaced them. **RESOLVED (Nick,
  2026-08-10): extend the gate rather than narrow the criterion**, because the measurement already
  existed. `reachesUseQuery` and `reachesAxios` are now separate report keys, deliberately not folded
  into `reachesFetch`, whose numbers steps 0, 2 and 3 recorded evidence against. Both mutation
  controls now fail the gate.
- **A3** — the environment criterion was stated inside clause (b) while every sentence describing it,
  including its pinned mutation, attributed the failure to AC 4(a). **RESOLVED:** the environment
  check, its exemption, the type-only reversal notice and the residual-hole paragraph all moved into
  clause (a), and clause (b) carries a one-line pointer.
- **A4** — the exemption was computed as a net subtraction, so a file carrying both an exempt and a
  non-exempt member printed no exemption note while still applying the exemption. **RESOLVED:** the
  gate returns both counts, prints one note per exempt member whatever the file's verdict is, and
  names the member. Mutation-tested both ways, including a negative control that removes the exempt
  member and confirms zero notes print.
- **A5** — AC 4(a) justified the permanent exempt edge by "AC 18 and AC 21 require `mdMediaQuery()`",
  and both of those ACs say outright that their gates do NOT call it. **RESOLVED:** re-pointed at the
  durable reason, which is that `ReaderSidebar.tsx` must import `ui/sidebar.tsx`, so the edge exists
  from Phase 1 and does not wait for Phase 3.
- **A6** — the no-allowlist decision rested on a measurement anchored to `4017fb3`. **RESOLVED:**
  restated as a property `gate-module-boundary.mjs` re-checks on every run.

### Round 3's findings, all resolved 2026-08-10, and the stall it declared

Round 3 returned 2 blocking and 4 advisory, so the scoped review's blocking count is **flat at 2, 2,
2**. **STALL DECLARED and the loop stopped**, per PIPELINE.md's shape (b): round 1's fixes carried
round 2's defects, and round 2's fixes carried round 3's, which is twice running. Five of round 3's
six findings are that shape.

**The root cause is the one this spec already declared on 2026-08-08**: one fact restated in several
hand-maintained places, so an edit reaches some and misses others. What is new is where it spread. The
2026-08-08 stall was inside the spec; this one crosses into `scripts/measure-module-graph.mjs` and the
phase-1 file, which the earlier sweeps never treated as part of the document.

- **B1 (shape (b))** — round 2's marker-set fix reached AC 4(a) and the gate, and missed the AC 1
  amendment's "qualifying test" sentence, which restates the rule and named one marker. Measured, not
  argued: a module whose graph reaches `useQuery` satisfies that sentence and fails the gate with 15
  violations. **RESOLVED by deletion, not correction** — see "The boundary rule has ONE statement".
  Three restatements were deleted: that sentence, the three-way split's Verify clause, and the
  "Measured, not reasoned" bullet.
- **B2** — the network Verify was a literal `git grep` string that disagreed with the gate on real
  input: the grep matches a bare identifier and the gate requires a call, so `export const reQ =
  useQuery` passed the gate and failed the criterion's own command. Round 2 had also closed the
  marker instance without pinning a control, leaving the class open in a clause that has now had an
  unstated narrowing found in BOTH halves. **RESOLVED:** the Verify is a property, and one mutation
  control per marker is pinned, matching the environment half's shape.
- **A1 (shape (b))** — round 2's clause move left `AC 4(b)'s residual hole` in
  `measure-module-graph.mjs`. **RESOLVED**, and the new standing rule now binds script comments.
- **A2** — the marker fix reached the JSON report and the default report, not `--from`, which is the
  mode an implementer uses to trace one module. **RESOLVED.**
- **A3 (shape (b))** — the phase-1 file recorded neither code change, and its three pasted AC 4(a)
  success lines no longer reproduce. **RESOLVED:** a dated section records both changes and all four
  mutation controls, and the pasted lines are marked as pre-2026-08-10 output.
- **A4 (shape (b))** — the Open questions header named only round 1, which is round 1's own A3
  decaying one round later. **RESOLVED:** the header is round-agnostic.

**Round 3's negative results, recorded so a later round does not re-derive them.** The reviewer
exercised rather than read both code fixes: `useQuery` and `axios` mutations each fail the gate naming
the right marker; the exemption print was confirmed positive, negative and restored; and the oracle's
recorded numbers did not move (39 route files, `reader.tsx` reaching 22 of 22, `demo.tsx` 5 of 22,
zero `reachesFetch` entries, and byte-identical JSON once the two new keys are stripped). A5's
replacement claim was measured true: the exempt edge exists at Phase 1 through
`ReaderSidebar.tsx` → `ui/sidebar.tsx` → `use-mobile.tsx` → `breakpoint.ts`, with nothing from
Phase 3. The A3 clause move broke no cross-reference. The ledger is intact, and no unstated obligation
reaches phases 2 or 3.

### One out-of-scope finding, for Nick to judge separately

The branch head records a red suite (`6195ae2`), against AC 2's "green at every phase commit" and
CLAUDE.md's no-broken-build rule. It is an implementation state, not a spec defect, and it belongs to
the phase-1 close rather than to this pass. **Round 2 repeated it**, so it is now recorded twice and
is the phase-1 close's first item.

### The 2026-08-08 state, superseded above

**None open at that date. The spec was `approved` by owner decision, not by a zero-blocking review
round, and the distinction is recorded here on purpose.**

Round 6's 6 blocking and 8 advisory are all resolved. Blocking across the amendment's rounds:
**8, 10, 5, 7, 4, 6.**

**Nick's decision, 2026-08-08: stop reviewing the spec and create the plan.** The reasoning, so a
later reader does not mistake this for the loop having converged:

- Six rounds drove the **design** defects out. The last three rounds found refinements, dangling
  references and arithmetic, not disagreements about what the work is.
- The count stopped falling. A ~1,940-line document with 28 interlocking criteria generates new
  surface with every fix, and rounds 4, 5 and 6 each found at least one defect introduced by the
  previous round's fix.
- **What remains is topology and gate wiring, which the phase files own.** PIPELINE.md already routes
  that class of fact through `review-plan`, just-in-time, against the real tree. Implementation is a
  better oracle for it than a seventh reviewer, and it is the oracle the pipeline was designed to use.

### Round 6's findings, all resolved

| # | Finding | Resolved by |
|---|---|---|
| B1 | AC 1(e)'s floor of ten could not detect a missing module, since the manifest holds sixteen DOM entries | (e) now holds a **checked-in list of expected module paths** and fails on any the manifest lacks; the deferrable tail removes two from that list in the same commit |
| B2 | `data-testid="open-item"` is not unique to `ArticleCardBody.tsx`, so half (b) passed against a build that inlines the same markup | testids must be **unique across the manifest**, and AC 1's gate requires it |
| B3 | AC 4(b)'s completeness said "every consumer", which no type can enforce over optional-with-defaults members | restated as what a type CAN force: every member appears in an **exhaustive defaults table**, including one over `keyof ReaderLayoutCapability`, so adding a member fails `pnpm typecheck` |
| B4 | `gate-module-boundary.mjs` joins AC 2's derived suite at Phase 1 while AC 26 cannot pass until Phase 3 | it is on AC 2's **exclusion list with its stated reason** — it is the deliverable under construction, not a `/reader` regression check — and joins once AC 26 is green |
| B5 | a 768px literal survived in the `layout.sizing` bullet | reworded to the `md` breakpoint, matching `heightPxAtMd` |
| B6 | the amendment claimed "AC 4(b) is unchanged" after AC 4(b) gained the completeness gate | the sentence now names what AC 4(b) gained, since the old wording put a promoted gate straight back into the state the promotion fixed |
| A1 | the amendment's exception list omitted AC 27 | added |
| A2 | the diff-evidence check named only the Phase 1 diff | it runs at **every phase commit** |
| A3 | the AC 1 table credited AC 26(b) with the JSX test | re-pointed at AC 1(d), using (d)'s stricter "returns JSX" rule |
| A4 | AC 26(b)'s conditional-render list omitted `EmptyState.tsx` and `GridCard.tsx` | all five conditional modules named |
| A5 | the tail ripple did not reach AC 1(e) | it now removes the toolbar and scope strip from the expected-module list |
| A6 | `gate-video-shared-fixture.mjs` was called "deliberately excluded" when the rule never selected it | reworded; "exclusion list" is reserved for members removed with a reason |
| A7 | nothing normative required `readerRoutePaths.ts` to exist | AC 5's Verify now pins it and the `feedManageActions.ts` re-import |
| A8 | the absence assertions in AC 9 and AC 12 had no positive control | each is paired with the same testid asserted **present**, so a rename fails instead of silently passing |

### The boundary rule has ONE statement, and it is AC 3 plus AC 4(a)

*(Added 2026-08-10, as the resolution of the scoped review's stall. It is standing rule 2 applied to
the one fact that kept breaking it, and it is the direct analogue of the 2026-08-08 round-4 fix, which
resolved a stall by DELETING text rather than by editing it a fifth time.)*

**No other sentence in this spec, in a gate, in a script comment or in a phase file may restate what
the module boundary forbids.** Everything else says "AC 3 and AC 4(a)" and stops. Where a reader needs
the list, they read the criterion or run `node scripts/gate-module-boundary.mjs`.

The rule exists because restating it failed three rounds running, always the same way. The scoped
review's round 1 changed what AC 4(a)'s environment half measures, round 2 changed which network
markers it checks, and each change reached the criterion and the gate while a restatement three
sections away kept the old list and became a second, disagreeing definition. Round 3's B1 was exactly
that: a module whose graph reaches `useQuery` satisfied the restated test in the AC 1 section and
failed the real gate, measured with a mutation. **Three restatements were deleted rather than
corrected** — the AC 1 amendment's "qualifying test" sentence, the three-way split's Verify clause, and
the "Measured, not reasoned" bullet.

**This binds the checked-in artefacts too**, which is what round 2 and round 3 both found the previous
sweep missing. A comment in `scripts/measure-module-graph.mjs` is as capable of contradicting AC 4(a)
as a paragraph here is, and it is worse, because it is what an implementer reads at the moment the
check fires.

### The four standing rules this amendment leaves behind

1. **A structural claim about `src/` enters this spec only once
   `scripts/measure-module-graph.mjs` (or its successor gate) has produced it.**
2. **A fact needed in several places is DERIVED from the enumerable artefact, never restated in
   prose.** The manifest is that artefact, and for the module boundary the criterion is — see the
   section immediately above, which is this rule made unbreakable for the one fact that kept breaking
   it.
3. **An acceptance criterion states a property and a check that can fail. Implementation topology
   belongs to the phase file**, re-derived per phase and reviewed just-in-time.
4. **When text is deleted, sweep for every reference to it before the next review, INCLUDING every
   checked-in script and phase file.** Four of round 5's findings were one missed sweep, and the
   scoped review's rounds 2 and 3 each found a sweep that stopped at the spec's own edges.

### What create-plan must carry forward

The Appendix is create-plan input and is expected to be stale; re-measure before trusting it. Beyond
that, three things this review surfaced belong in Phase 1's plan and nowhere else:

1. **Run `node scripts/measure-module-graph.mjs` first**, and paste its output plus the real
   `pnpm test` and `pnpm typecheck` results at `7899ff9` into the phase file **before any code moves**.
2. **Enumerate every suite-gate coupling before editing a gate**, per AC 2's property. The Appendix
   lists what was known on 2026-08-08, including `gate-optimistic-save.mjs`'s `autoMarkRead` anchor,
   which no review round before the fifth had named.
3. **Mutation-test each new gate**: break the product and require the named assertion to fail. Three
   of this project's recorded gate defects were assertions that passed while proving nothing.

## Review log

> **Citations in entries dated before 2026-08-08 are `file:line` against the PRE-#40 base and no
> longer resolve.** They are left as written because this section is a dated record of what each
> round found, not a live reference. The spec BODY was re-anchored to file plus symbol on 2026-08-08;
> read it, not this log, for a current pointer.

- 2026-08-05 — changes requested — 11 blocking / 9 advisory (independent review, opus)
- 2026-08-05 — revised — all 11 round-1 blocking addressed; 9 advisory folded in.
- 2026-08-05 — changes requested — 11 blocking / 10 advisory (round 2, opus). Two were regressions
  from round-1 fixes.
- 2026-08-05 — revised — all 11 round-2 blocking addressed; 10 advisory folded in.
- 2026-08-05 — changes requested — 10 blocking / 11 advisory (round 3, opus). **Stall declared on
  AC 3** per PIPELINE.md: two consecutive rounds where the fix carried the next defect (round-1
  `grep "demo"` → round-2 finding; round-2 `*.tsx` glob → round-3 finding, since `shared.ts`
  already exists in that directory and matched neither AC 3 nor AC 4). Loop stopped and escalated
  to Nick rather than patched a third time.
- 2026-08-05 — revised — stall resolved by decision, not by patch: AC 3 is now an **import-boundary
  rule** enforced by a browserless source-level gate that runs in CI, so route identity is
  unreachable rather than un-nameable, and the manifest replaces the glob as the single enforceable
  unit read by AC 1, 3, 4, 26 and 27. Other round-3 blocking resolved: the `view` ownership design
  re-settled after the shell was shown to render for all six views (`reader.tsx:3021-3673` vs the
  branch at `:3828`), with nav items gaining an opaque `active`/`pressed` passthrough to preserve
  the highlight and ARIA state; the manifest changed from a prose list to exact paths, with the
  five pre-existing modules, `EmptyState.tsx`, `GridCard.tsx` and `sonner.tsx` each given a stated
  disposition; the unsatisfiable per-view testid clause dropped; the fixture-cleanup mechanism
  corrected to `purge-gate-residue.mjs` once before the suite, since `_fixture-cleanup.mjs` is a
  no-op without run-scoped regexes; the `mode` field retained as dead data because
  `gate-demo-fixture.mjs:45-46` asserts it; the outbox stall assertion switched to clock
  advancement so "starts empty" holds; AC 2's membership rule extended to source-reading gates (60
  files) with the `DEFAULT_BODY_TEMPLATE_PREVIEW` disposition named; AC 20 attached to S2; the CI
  clause corrected to PR-time-only per Nick's branch decision. 11 advisory folded in.
- 2026-08-05 — changes requested — 5 blocking / 7 advisory (round 4, opus). Three were new defects
  carried by round-3 fixes, none a design question. Structural checks all passed: 27 ACs, every one
  traced to a story or marked infrastructure, each owned by exactly one phase, none left open by
  Phase 3, no contradiction with CLAUDE.md or PIPELINE.md, and all ~40 file:line citations verified
  to resolve.
- 2026-08-05 — revised — all 5 round-4 blocking resolved, 7 advisory folded in. The purge gained
  its required `--apply` flag (without it the script runs dry and deletes nothing, the same
  silently-inert class round 3 removed from `_fixture-cleanup.mjs`); AC 14's clock assertion gained
  its mechanism, since the stall marker is computed at render time so a fixed clock alone asserts
  nothing while a bare fast-forward fires roughly 21,600 outbox-poll callbacks; `ROW_HEIGHTS`,
  `SWIPE_MAX_TRAVEL_PX` and `OUTBOX_STALLED_AFTER_MS` were given a home inside the manifest, since
  the import boundary had made AC 8's stated "legitimate homes" in `reader.tsx` unreachable;
  "route file" gained a mechanical definition (`createFileRoute` / `routeTree.gen.ts`) that keeps
  the shared scope strip's `FailingMark` import legal; and AC 4 was split so that conditionals on
  adapter capability values are explicitly permitted (AC 14 requires one) while a module deriving
  route identity for itself is checked by a `window.location` / `import.meta.env` / `process.env`
  assertion. That last item is the honest boundary of the import rule: it closes the re-fork
  problem, not the narrower case of identity arriving as a value.
- 2026-08-05 — changes requested — 2 blocking / 8 advisory (round 5, opus). Both blocking were
  one-clause scheduling contradictions, not design questions, and the reviewer noted it would not
  expect a further round after them.
- 2026-08-05 — revised — both round-5 blocking resolved, 8 advisory folded in. The two gates Phase 2
  actually breaks (`gate-analytics.mjs`, `gate-capture-consumers.mjs`) moved out of AC 23 and into
  AC 15 and AC 14, because both are members of AC 2's reader suite and leaving their rewrites in
  Phase 3 would have landed Phase 2 on a red suite in direct contradiction of "green at every phase
  commit"; AC 2's diff-evidence check gained the two comment-only gate re-points the constants
  relocation requires, which the round-4 fix had silently made mandatory; the suite runner now
  fails closed on an unset `MONGODB_URL` rather than defaulting to the shared dev database, a
  failure this repo has already had once (`docs/lanes/outbox.md:46-47`); AC 14's clock reference
  point pinned to `savedAt + threshold + ε`; AC 26(b) scoped to modules that render DOM, since
  `shared.ts` has no runtime surface; and `useNewItemsProbe.ts` named as the third fetching helper,
  so the action bar's true cost is visible to the deferrable-tail trigger.
- 2026-08-05 — **approved** — 0 blocking / 6 advisory (round 6, opus), all six folded in. The
  reviewer independently confirmed the ledger is coherent (27 ACs, each owned by exactly one phase,
  none left open by Phase 3, no story/AC orphans, infrastructure ACs marked), found no editing
  damage, and swept `scripts/` to confirm AC 2's exception list is complete rather than one file
  short. Blocking counts across the six rounds: 11, 11, 10, 5, 2, 0.

- 2026-08-05 — **design checkpoint closed, spec amended.** Nick chose direction B (contained
  fixed-height frame: 520px desktop, 540px at 375, banner above the frame at page level, footer
  directly beneath, drawer and scrim inside the frame bounds) and kept Recently Read with its count
  hidden until nonzero *(superseded — the count is dropped entirely; see the amendment-review entry
  below)*. Three gaps the frames left open were decided at the same time: one theme
  control in the site nav only, so the reader toolbar's own is suppressed on `/demo` by a capability
  flag; the article sheet stays the product's right-hand sheet at the 520px frame height; and the
  action bar is Mark all read only, with Refresh cut because there is no server to poll. AC 12,
  AC 21 and AC 24 lost their provisional markers, AC 13 and AC 18 gained the frame geometry, and
  both open questions are closed. Frames are in the Riverbed Claude Design project under `boards/`.
- 2026-08-05 — amendment review — 7 blocking / 5 advisory (opus), all resolved. The amendment's
  containment claims were unsatisfiable as written: the article sheet, mobile drawer and desktop
  sidebar are all Radix portals into `document.body` with viewport-`fixed` positioning, so no DOM
  parent contains them and the sheet already paints over the site nav today; and the shell root is
  `h-dvh overflow-hidden`, so no stated route existed from it to a 520px frame. Nick's call was to
  add a **`layout` capability** to the adapter (sizing, portalContainer, positioning, landmark) as a
  third named exception to the no-reader-changes rule, with `/reader` taking every default and
  compiling byte-identical, which keeps AC 2 true. Also resolved: the design frames drew a sidebar
  grouping, an "All feeds" label and a Recently-read count that the product does not have, and the
  product wins, so AC 12 now describes the real structure and the count is dropped; the theme
  read became a subscription, since cutting the in-frame control left the nav and frame able to
  disagree with nothing to correct it; "exactly one theme control" was rewritten as a visibility
  assertion, because `MarketingLayout` always renders two toggles and the reader reuses the same
  testid; AC 24 pins `layout.landmark: 'region'` plus an explicit single-`main` assertion, since the
  nested-main axe rules are best-practice and outside the four pinned tags; AC 16's "refresh" step
  became a page reload; the 520/540 switch is pinned to 768 to match `MOBILE_BREAKPOINT`; the
  drawer stays the shared 288px rather than the frames' illustrative 250px; the no-fold claim is
  dropped as arithmetically unverified against the footer's `mt-20`; AC 20 gained the two-drawer
  Escape case; and the action bar moved into the irreducible core, since cutting it would take
  `mark-all-read` and with it a step AC 16 names.
- 2026-08-05 — amendment re-review — 6 blocking / 8 advisory (opus), all resolved. **A second stall
  was declared and escalated**: the fix for "Radix containment is unsatisfiable" carried the next
  Radix-containment defect, because a modal Radix surface sets `pointer-events: none` on the body,
  `aria-hidden` on everything outside and a scroll lock, so AC 21's "the site nav stays clickable"
  could not hold wherever the element was portalled. The root cause was an authoring error, not a
  design one: containment (where the box sits) had been conflated with modality (whether the rest of
  the page stays usable). Nick's decision was that **the sheet and drawer stay modal, exactly as the
  product has them**, so no `layout.modal` member exists, no behavior diverges, and the focus trap
  AC 13 requires is kept; the ACs now constrain only where boxes sit. In the same pass `layout` was
  fully specified rather than sketched: `sizing` became a responsive pair expressed as a CSS class,
  because one number cannot carry both 520 and 540 and `useIsMobile()` is `undefined` on first
  render; `portalContainer` became a ref or getter with defined null behavior, because these routes
  SSR and the frame element does not exist on first render, and a silent fallback to `document.body`
  is the exact escape the member exists to prevent; `positioning` became `containment`, because the
  real work is swapping the viewport-relative height tokens (`sidebar.tsx:247`'s `h-svh` would
  otherwise stay viewport-tall under `absolute`, since `top`+`bottom`+`height` is over-constrained
  and `bottom` loses), with `contain: paint` pinned over "or a transform" because a transform does
  not clip; and `landmark: 'region'` gained an `aria-label`, without which it is not a landmark at
  all. Also resolved: `sheet.tsx` and `sidebar.tsx` gained an explicit disposition as
  modified-in-place non-manifest files, since the capability cannot be threaded without them; AC 6's
  theme-follow clause moved into AC 18's own Verify list, since it pointed at an assertion AC 18 did
  not contain and could not run in AC 6's own phase; and the deferrable-tail trigger gained its full
  ripple list, since it had been updated for the action bar but not for the three other clauses the
  toolbar carries. Nine drifted line citations corrected; "byte-identical output" reworded to
  "byte-identical DOM"; the "paints over the nav today" present tense corrected, since neither route
  shows it today.
- 2026-08-05 — amendment re-review, pass 3 — 2 blocking / 6 advisory (opus), all resolved. The
  reviewer independently confirmed the modality decision composes with containment: Radix's
  `FocusScope` is scoped to the content node so the focus trap works under a non-body portal;
  `hideOthers()` walking up from a mid-page container is correct modal semantics rather than
  harmful; and the CSS reasoning holds (`contain: paint` both establishes a containing block for
  `fixed` descendants and clips, where a transform would not; `top`+`bottom`+`height` is
  over-constrained so `h-svh` must be swapped, not merely re-positioned). Both blocking findings
  were single-location misses from the previous pass: AC 20 still assumed the retired non-modal
  reading, so it was rewritten around what modality actually makes reachable — the two drawers
  cannot both be open by pointer in either order, `Cmd/Ctrl+B` is named and put inside the
  suppression set so the state is unreachable by design, and modality itself is now asserted
  directly; and the `positioning` → `containment` rename had not reached AC 4(b)'s member list,
  where building the stale name would have reintroduced the `h-svh` defect the rename exists to fix.
  Advisories folded: the `sizing` class must be a literal in scanned source, since an interpolated
  arbitrary value is invisible to Tailwind v4's scan and silently yields no height, a failure
  `sidebar.tsx:227-236` already records in this project; AC 18's member reference corrected to the
  responsive pair; `useIsMobile()` returns `false` not `undefined` on first render, which
  strengthens rather than weakens the argument; the `applyThemePref` notification added as a fourth
  named exception; the nav-overlap assertion pinned to page scroll 0 against the sticky header; five
  residual citations corrected.
- 2026-08-05 — **amendment confirmed sound** — 0 blocking / 2 advisory (opus, confirmation pass),
  both advisories folded in. The reviewer verified every AC edit, all six advisory fixes, the full
  citation set and the ledger (27 ACs, Phase 1 owns 1-6, Phase 2 owns 7-17, Phase 3 owns 18-27,
  none open after Phase 3, no orphans). Amendment blocking counts across the three passes: 7, 6, 2,
  0. **The spec remains `approved`; the design checkpoint is discharged and no AC is provisional.**
  `/eng:create-plan` is the next step.
- 2026-08-08 — **amended for a moved base**, status returned to `in-review`. `main` merged PR #40
  (optimistic mutations), which refactored the same `reader.tsx` in a different direction from
  phase 1. The branch and `main` no longer merge. Decision: re-apply phases 1 and 2 onto `main`.
  AC 1, AC 2 and AC 4 are amended; AC 3, AC 5, AC 6 and AC 7-27 stand. `/eng:review-spec` is the next
  step, then the phase files are re-reviewed against the new text per PIPELINE.md.
- 2026-08-08 — changes requested — 8 blocking / 6 advisory (amendment review, opus, round 1 of the
  2026-08-08 amendment). Not a stall: this is the first round against new text, and every finding is
  a new defect in the amendment rather than a returning root cause. The review ran against the real
  `main` tree at `7899ff9` and checked the amendment's factual claims rather than only its internal
  consistency, which is what found B1 and B7. Themes: the amendment asserts three things about `main`
  that are not true of `main` (`readerServerAdapter.ts` exists, all six new gates navigate to
  `/reader`, `shared.ts` was extended on both sides); it addresses PR #40 while the base actually
  moved by #37, #38, #40 and #41, and #38 deleted the `MOBILE_BREAKPOINT` constant that AC 18 and
  AC 21 pin their geometry to; and it names a benefit for `/demo` that no AC proves and no budget
  carries. The whole `reader.tsx` citation set has rotted, several citations now resolving silently
  to unrelated code. B5, B7 and B8 need Nick's decision; B1 to B4, B6 and the six advisories are
  corrections. Findings are in Open questions.
- 2026-08-08 — **revised** — all 8 blocking and 6 advisory resolved, plus one further blocking defect
  (**B9**) found while applying the fixes and decided by Nick in the same sitting. Nick's three
  decisions: `/demo` optimistic behaviour is **in scope** (new **AC 28**); the frame geometry follows
  the **`md` boundary** via `mdMediaQuery()` rather than a dead 768 literal; and the lane brief
  becomes **`docs/lanes/demo-rebase.md`**. **B9 is the round's real lesson.** The amendment proposed
  moving `mutationTransports.ts` whole into `readerServerAdapter.ts`. Only four of that file's
  exports call `fetch`; the other nine are pure key builders and reconcilers that `reader.tsx` uses
  throughout the mark and save flows, which become manifest modules. The wholesale move would
  therefore have put `fetch` back inside the manifest's transitive import graph — the exact violation
  AC 4(a) exists to prevent, re-created by the fix meant to preserve it, and guaranteed to bite once
  AC 28 put optimistic behaviour on `/demo`. Nick's call was to **split** the file: the four `send*`
  functions to `readerServerAdapter.ts` (non-manifest, fetching), the pure half to
  `reader/mutationKeys.ts` (manifest, `rendersDom: false`). B1 and B9 share one root cause — the
  amendment was drafted from the superseded branch's facts rather than from `main` — which is why
  every remaining claim it makes about `main` was re-checked against `7899ff9` in this pass. Also in
  this pass: the manifest gained `reader/adapter.ts` and `reader/mutationKeys.ts`; AC 1(b)'s
  exclusion became a rule after `main` falsified its list; AC 2's derived membership was recomputed
  to 65 and its diff-evidence exception list gained `gate-optimistic-sources.mjs` as the first
  **substantive** exception; AC 5 named the adapter it had only implied; AC 26 gained a reachability
  disposition for all five `rendersDom: false` modules; the deferrable-tail trigger was re-sized from
  two sessions to three with the seam work excluded from it; PR #37, #38 and #41 were marked
  discharged; the branch and worktree names were corrected throughout; and **the entire spec body was
  re-anchored from `file:line` to file plus symbol**, since every `reader.tsx` anchor had rotted and
  several resolved silently to unrelated code. The Review log keeps its original anchors by design,
  under the note at the top of this section.

- 2026-08-08 — changes requested — **10 blocking / 8 advisory (amendment review round 2, opus).
  STALL DECLARED, loop stopped, escalated to Nick** per PIPELINE.md's "The re-review loop". Four of
  the ten blocking are shape (b): the previous round's FIX carried the next defect, in four separate
  areas at once. B1 carries round-1 B9 (the split still reaches `fetch`, via
  `mutationTransports.ts`'s import of `subscriptionRoute` from the four-times-fetching
  `src/lib/feedManageActions.ts` — independently confirmed against `7899ff9`); B4 carries round-1 B7
  (a Playwright gate cannot call `mdMediaQuery()` in-page, and "derive the viewport from the query"
  is circular); B7 carries round-1 B4 (the `sidebarTree.ts` reachability claim names helpers that are
  called only from the feed-management handlers AC 12 declares absent); B10 carries round-1 B3 (the
  `*.test.ts` rule misses the `*.test.tsx` files Phase 1 creates). The root cause is the one round 1
  already named and the fixes did not change: **the amendment states structural facts about `main`
  that were reasoned rather than executed.** Round 1 found three such claims false; round 2 found the
  same class of error inside the corrections. Per PIPELINE.md the loop stops here and the underlying
  thing gets a decision, rather than a third round being fired at the same text. All 18 findings are
  in Open questions and none is resolved.

- 2026-08-08 — **revised, stall resolved by decision rather than by patch.** All 10 blocking and 8
  advisory from round 2 are addressed. Nick's call was **not** to re-edit the prose a third time but
  to build the measurement the prose kept getting wrong: `scripts/measure-module-graph.mjs` is
  checked in, resolves every static import in `src/` including the `@/*` alias, walks the transitive
  graph, and reports per module what it reaches. Every structural claim in the amendment is now its
  output. This mirrors how the AC 3 stall was resolved on 2026-08-05 — by making the failure
  mechanically impossible rather than by rewording the rule a third time.

  **The measurement found what two review rounds could not.** `ArticleView.tsx` is imported only by
  `demo.tsx` and `KeyboardHint.tsx` only by `reader.tsx`, so **AC 26 and AC 27 each fail against
  `main` at `7899ff9`**, on one module apiece, and both modules are listed in this spec as joining
  the manifest as-is. That pair is now the gate's negative control, replacing the stub demo the spec
  previously had to construct. It also showed the round-1 two-way split still reached `fetch`:
  `mutationTransports.ts` imports `subscriptionRoute` from the four-times-fetching
  `src/lib/feedManageActions.ts`, so `subscriptionKey` would have dragged it into the manifest graph.
  Hence the **three-way** split, with the five route strings moving to a new pure
  `src/lib/readerRoutes.ts` that `feedManageActions.ts` imports back.

  Also resolved: AC 2's exception 4 now enumerates all four of `gate-optimistic-sources.mjs`'s
  couplings rather than one, and corrects the misquoted `EXPECTED_TRANSPORTS` instruction, which is
  conditional and which AC 5 guarantees will fire; AC 18 and AC 21 follow `gate-sidebar.mjs`'s
  established in-page `--breakpoint-md` read instead of asking a Node-side gate to call a browser-only
  module export, and no longer claim a media query can yield a viewport width; AC 28 gained a real
  deferral mechanism (`?defer=mark` at route level, `data-pending` as the observable) and lost its
  claim that theme is a mutation surface on `/demo`; the fixture adapter was named and given a
  disposition; the membership rule was tightened to "names the literal path" so a whole-tree walk
  cannot join by accident; AC 1(b)'s exclusion widened to `*.test.tsx`; AC 8's repo-wide `104` count
  scoped, since it was unsatisfiable at `7899ff9` and always had been; and six further advisories
  folded in. Blocking counts across the amendment's rounds: 8, 10, and the standing rule that a
  structural claim enters this spec only after the measurement produces it.

- 2026-08-08 — changes requested — **5 blocking / 8 advisory (amendment review round 3, opus).
  Blocking is down from 10, and the reviewer independently REPRODUCED every measured claim** —
  39 route files, four `reader/` test files, `mutationTransports.ts` as the only unclean module,
  `demo.tsx` 4/9, `reader.tsx` 8/9, `ArticleView.tsx` demo-only, `KeyboardHint.tsx` reader-only,
  63 + 2 = 65 members. That is the evidence the round-2 method decision worked: the class of defect
  that caused that stall does not appear in this round at all.

  B1 and B5 plus all eight advisories are resolved. B1 was worth the round on its own: the prescribed
  re-point of `gate-optimistic-sources.mjs` would have made it FAIL, because that gate walks
  `CLIENT_TREE = 'src/app/_frontend'` and fails outright when the `'/app-items/mark'` literal occurs
  zero times in what it walked — so putting `MARK_ROUTE` under `src/lib/` hides the literal from it
  entirely and no re-pointing can satisfy it. The route module therefore sits at
  `src/app/_frontend/readerRoutePaths.ts`. The measurement tool also gained four fixes: comment-stripping
  before edge extraction (a commented-out import could have become a real edge), out-of-tree targets
  recorded rather than traversed, an honest statement of its `src/`-only boundary and its unresolved
  vite aliases, and a corrected account of what its type-only test actually covers. Re-run after the
  fixes: every measured number unchanged, which is the point of making them.

  **B2, B3 and B4 are OPEN and escalated to Nick as a second stall, on a DIFFERENT root cause.**
  AC 26 has carried a defect in three consecutive rounds and AC 28 in two. The cause is no longer
  unexecuted claims about `main`; it is that the spec keeps one fact in several hand-maintained lists,
  so an edit reaches one and misses the others. Round 3's own findings demonstrate it:
  `SubscriptionField` was corrected in the AC 1 table but not the manifest list, and AC 26's
  disposition names five `rendersDom: false` modules where there are six. Per PIPELINE.md the loop
  stops rather than patching a fourth prose list. Findings and the recommendation are in Open
  questions.

- 2026-08-08 — **revised — all 5 blocking and 8 advisory from round 3 resolved, and the SECOND stall
  resolved by decision rather than by patch** (Nick). AC 26 had carried a defect in three consecutive
  rounds and AC 28 in two, on a root cause distinct from the round-2 stall: the spec kept one fact in
  several hand-maintained lists, so an edit reached one and missed the others. Round 3 demonstrated it
  twice in a single pass — `SubscriptionField` was corrected in the AC 1 table but not the manifest
  list, and AC 26's disposition named five `rendersDom: false` modules where the manifest has six.

  **AC 26's per-module disposition is DELETED.** The gate now enumerates `reader-modules.json` and
  requires each entry to be reachable from both route files, so a module added later cannot be
  omitted from a paragraph and thereby escape the check; the phase file, which is re-derived per
  phase, carries the one-line-per-module importer plan. AC 26 also gained the rule that reachability
  is created by adding an **importer**, never by moving a **declaration** out of a module — the
  literal reading of the previous "MUST move `sortFolders`" wording would have made `sidebarTree.ts`
  less reachable and broken its unit test. **AC 28's observable gained an owner**: the adapter
  exposes `pendingTotal()`, the shell renders `data-pending`, and a new top-level
  `exposePendingCount` capability (default false) keeps `/reader` byte-identical while leaving
  AC 4(b)'s `layout` enumeration untouched.

  B1 was worth the round on its own: the previously prescribed re-point would have made
  `gate-optimistic-sources.mjs` FAIL, because it walks `CLIENT_TREE = 'src/app/_frontend'` and fails
  outright when the `'/app-items/mark'` literal occurs zero times in what it walked. Putting
  `MARK_ROUTE` under `src/lib/` hides it from that gate entirely, so the route module sits at
  `src/app/_frontend/readerRoutePaths.ts` instead. The measurement tool gained four fixes of its own
  (comment-stripping before edge extraction, out-of-tree targets recorded rather than traversed, an
  honest statement of its `src/`-only boundary and unresolved vite aliases, and a corrected account of
  its type-only test); every measured number was unchanged afterwards, which is the point of making
  them. Blocking across the amendment's rounds: 8, 10, 5.

- 2026-08-08 — changes requested — **7 blocking / 8 advisory (amendment review round 4, opus).
  THIRD STALL DECLARED, loop stopped, escalated to Nick.** Four of the seven blocking are round-3
  fixes carrying the next defect. AC 26 has now carried a defect in four consecutive rounds, AC 28 in
  three, and AC 2's exception list in three. Blocking across the amendment's rounds: 8, 10, 5, 7.

  **Both earlier method decisions HELD and neither is the cause.** For the second round running, an
  independent reviewer reproduced every measured claim from `scripts/measure-module-graph.mjs` —
  39 route files, 9 modules and 4 tests under `reader/`, `mutationTransports.ts` the only unclean
  module, `demo.tsx` 4/9, `reader.tsx` 8/9, `ArticleView.tsx` demo-only, `KeyboardHint.tsx`
  reader-only, 63 + 2 = 65 members, 15 exports of which 4 fetch, `Mutator.pending` per-key,
  `reader.tsx` at 6,390 lines. Deriving AC 26's check from the manifest was also correct. Round 4
  found nothing wrong with either.

  **What round 4 supports is a third and different diagnosis:** the spec is pinning implementation
  topology that only the plan and the implementation can settle — which literal lives in which file,
  which functions must stay declared in `reader.tsx` and in what order, which modules are unreached
  this week, how a test affordance is wired and released. PIPELINE.md assigns that class of fact to
  the phase file, which is re-derived per phase and reviewed just-in-time against current reality.
  Carrying it in the spec means every edit to one topology statement can falsify another three
  sections away, which is exactly the observed failure and is not fixable by more care inside the
  spec. Round 4's B1 is the clean example: the round-3 placement decision was right, and the sentence
  three sections away that names the same two arrays was not updated with it.

  Findings are in Open questions and none is resolved.

- 2026-08-08 — **revised — all 7 blocking and 8 advisory from round 4 addressed, and the THIRD stall
  resolved structurally** (Nick). AC 26 had carried a defect in four consecutive rounds, AC 28 in
  three, AC 2's exception list in three. The two earlier method decisions both held and neither was
  reverted; round 4's reviewer reproduced every measured number again, for the second round running.
  The remaining churn was a third, different cause: **the spec was pinning implementation topology**,
  which literal lives in which file, which functions must stay declared in `reader.tsx` and in what
  order, which modules are unreached this week, how a test affordance is wired. PIPELINE.md assigns
  that to the phase file, which is re-derived per phase and reviewed just-in-time against current
  reality. Holding it in the spec meant an edit to one topology statement falsified another three
  sections away, which is precisely what rounds 2, 3 and 4 each found, and which no amount of care
  inside the spec prevents.

  **The fix is structural, not another edit.** A new **Appendix**, explicitly NOT acceptance criteria
  and explicitly expected to go stale, now carries the topology as create-plan input: the three-way
  split and why the route paths must sit inside `CLIENT_TREE`, every known suite-gate coupling
  including `gate-optimistic-save.mjs`'s `autoMarkRead` anchor that no previous round had named, a
  worked AC 28 mechanism, and the three proven designs that otherwise die with the lane brief. Above
  that line, **AC 2 is now a property** (no gate is modified except where the phase file records the
  modification, its reason and the re-run) **plus two phase-file duties**; **AC 26 names no modules**
  and states the enumerate-the-manifest rule, the importer-not-declaration rule and the phase-file gap
  list; **AC 28 names no wiring** and states the one property that matters, that the gate must FAIL if
  the optimistic path is removed, with three constraints that each caused a real defect. Four of round
  4's seven blocking dissolve with the text that carried them.

  Three findings were genuine spec-level gaps and are fixed in place: **AC 1 gains clause (d)**, which
  derives `rendersDom` from source and mutation-tests it, closing an escape hatch where one
  hand-written boolean could make AC 26(b) skip a module while the gate reported green; the
  **Recently-read history view joins "Modules to create"** as the tenth DOM module, since AC 12
  requires it on `/demo` and the manifest is the budget; and **AC 26's phase ownership is corrected**
  to Phase 3, because half (a) needs `demo.tsx` rebuilt and Phase 2 is what rebuilds it. All eight
  advisories folded in, including renaming the route module to `readerRoutePaths.ts` so it cannot be
  misread as an AC 3 route file. Blocking across the amendment's rounds: 8, 10, 5, 7.

- 2026-08-08 — changes requested — **4 blocking / 8 advisory (amendment review round 5, opus)**.
  Blocking across the rounds: 8, 10, 5, 7, 4. **The round-4 restructure worked**: the reviewer swept
  all 28 ACs and confirms they state properties rather than topology, and it reproduced the measured
  numbers again (63 + 2 = 65, `shared.ts` at 132 lines). It also confirms the restructure did not
  hollow the ACs out, which was the specific way it could have failed.

  **By the letter this is a fourth stall** — AC 2 and AC 28 have each carried a defect in four
  consecutive rounds — **but every round-5 finding is a dangling reference from a deletion**, not a
  design defect. Moving the topology out left behind text that still points at it: the amendment's
  AC 2 section keeps the old re-point sentence the Appendix corrects (B1, round-4 B1 fixed in one
  place only); AC 2's Verify clause still cites "the named exceptions below" after the list became a
  property, and three sections still assert that list exists (B2); AC 28 disclaims its wiring and then
  requires `?defer=mark` in its Also-verify clause (B3); and the Appendix's boundary sentence claims
  no AC names a gate internal or file layout, which AC 2, AC 5, AC 8 and AC 23 each falsify (B4).
  None needs a decision and all four are findable by grep, which distinguishes this round from every
  earlier one. Findings are in Open questions.

- 2026-08-08 — **revised — all 4 blocking and 8 advisory from round 5 resolved.** Handled as a
  consistency sweep rather than a fourth escalation, with Nick's agreement and for a stated reason:
  AC 2 and AC 28 had each carried a defect in four consecutive rounds, which is the letter of shape
  (b), but every round-5 finding was a **dangling reference from the round-4 deletion** rather than a
  design defect. The reviewer had independently confirmed the restructure worked — it swept all 28 ACs
  and found them stating properties rather than topology, and specifically confirmed they had not been
  hollowed out, which was the way that change could have failed. What the restructure had not done was
  sweep for text still pointing at the deleted material.

  B1 was the clearest instance: the corrected `gate-optimistic-sources.mjs` coupling went into the
  Appendix while the amendment kept the old sentence sending both arrays to the adapter, which would
  make that gate fail twice over. That paragraph no longer enumerates couplings at all. AC 2's Verify
  clause and three cross-references were re-pointed at the property; AC 28's Also-verify was restated
  against the property instead of the Appendix's suggested `?defer=mark`; and the Appendix's boundary
  sentence was narrowed from a false absolute to what is true — no AC names a gate's internal
  constants, coupling lists or per-module dispositions, while **deliverable file identities remain
  normative and are meant to**.

  Two advisories were worth more than their tag. **A6**: `Record<keyof ReaderCapabilities, …>`
  completeness had ended up only in the ungated Appendix, so a gate that survived three defeated regex
  attempts had quietly become optional; it is now a property in AC 4(b), with the type expression left
  in the Appendix because the expression may change and the property may not. **A7**: AC 1's checks
  were manifest-to-tree in both directions and could not detect a module that was never built, so an
  implementation leaving the Recently-read view inline in `demo.tsx` would have passed AC 1, AC 26 and
  AC 27 while AC 12 still rendered it; clause (e) now requires the manifest to hold at least the ten
  DOM modules. Also: AC 27 was given the `reader.tsx` half of AC 26's rule 1 outright, with one
  measured negative control each, since one requirement living in two places is what caused the round-3
  stall; and the history view's inherited "byte-identical in both routes" claim was dropped, because
  `/demo` at `7899ff9` has no history surface at all. Blocking across the rounds: 8, 10, 5, 7, 4.

- 2026-08-08 — changes requested — **6 blocking / 8 advisory (amendment review round 6, opus).
  Escalated to Nick, not for a stall but because the loop is not converging.** Blocking across the
  rounds: 8, 10, 5, 7, 4, 6. Two of the six are again the previous round's fix carrying the next
  defect: B1 from round-5 A7 (AC 1(e)'s floor of ten cannot detect a missing module, because the
  manifest holds 16 DOM entries, so six could go unbuilt and still clear it) and B3 from round-5 A6
  (AC 4(b)'s completeness property says "every consumer", but the capability members are
  optional-with-defaults, so an optional member never fails to compile anywhere, and the named type
  forces one defaults table rather than every consumer, and does not reach the nested `layout`
  members).

  The rest are real and mostly cheap: `data-testid="open-item"` is not unique to
  `ArticleCardBody.tsx`, so AC 26(b) passes against a build that inlines the same markup (B2); a 768px
  literal survived in the `layout.sizing` bullet after the amendment removed the constant everywhere
  else (B5); the amendment still claims "AC 4(b) is unchanged" after AC 4(b) gained the completeness
  gate (B6). B4 is the one worth reading twice: `gate-module-boundary.mjs` must name `reader.tsx` to
  implement AC 27, so it joins AC 2's derived suite as soon as Phase 1 creates it, while AC 26(a)
  cannot pass until Phase 3 — the deliverable under construction becomes a member of the suite that
  must be green at every phase commit.

  **The escalation is about instrument, not about any finding.** Six rounds have driven the design
  defects out; what remains are refinements in a ~1,940-line document with 28 interlocking criteria,
  where each fix creates new surface. Findings are in Open questions and none is resolved.

- 2026-08-08 — **APPROVED by owner decision (Nick), with 0 open findings and 6 review rounds behind
  it.** All 6 blocking and 8 advisory from round 6 resolved first. Blocking across the amendment's
  rounds: 8, 10, 5, 7, 4, 6.

  **This is not a zero-blocking round and must not be read as one.** The loop stopped converging: six
  rounds drove out the design defects, and rounds 4, 5 and 6 each found at least one defect introduced
  by the previous round's fix, in a ~1,940-line document with 28 interlocking criteria. What remained
  was topology and gate wiring, which PIPELINE.md routes through `review-plan` just-in-time against the
  real tree. Nick's call was that implementation is the better oracle for that class of fact, and it is
  the oracle the pipeline was designed to use.

  Round 6's substantive fixes: AC 1(e) became a checked-in list of expected module paths after a count
  was shown unable to detect a missing module (the manifest holds sixteen DOM entries, so a floor of
  ten passes with six unbuilt); manifest testids must now be **unique**, since `data-testid="open-item"`
  is shared by `ArticleCardBody.tsx`, `GridCard.tsx` and `reader.tsx`'s row markup and half (b) would
  have passed against a build that inlined it; AC 4(b)'s completeness property was restated as an
  exhaustive **defaults table** over both `keyof ReaderCapabilities` and `keyof ReaderLayoutCapability`,
  because the members are optional-with-defaults and no type can make an optional member fail at every
  consumer; and `gate-module-boundary.mjs` went onto AC 2's exclusion list with its reason, since it
  must name `reader.tsx` to implement AC 27 and would otherwise be a suite member that is red by design
  from Phase 1 until Phase 3. The absence assertions in AC 9 and AC 12 gained positive controls, which
  is the same mutation-testing discipline the phase files carry.

  `/eng:create-plan` is next. The three phase files currently in `docs/plans/riverbed-demo-parity/`
  describe the pre-#40 base and are **re-derived, not edited**.
- 2026-08-08 — **amended at create-plan, by owner decision, without re-running review-spec.** Nick
  moved the branch from `feat/demo-parity-on-main` to **`project/demo-parity`** before any commit
  landed, so `.github/workflows/ci.yml`'s `branches: ['project/**']` push trigger gives **per-commit
  CI** instead of one run at PR time. Constraints and Decisions are updated. **This is a delivery
  mechanism change, not a scope change** — no AC, story, or deliverable moves, and PIPELINE.md's
  re-review requirement is for material scope changes. It is recorded here rather than folded in
  silently so a reader can judge that call for themselves. The old reasoning was correct when it was
  written: it assumed CI minutes were the binding cost, and that cost was settled on 2026-08-07.


- 2026-08-09 — **AC 4(a) REVERSED, and the spec is back to `in-review` because of it.** Type-only
  edges now count for AC 4(a), which walks the same graph as AC 3; the 2026-08-08 rule said the
  opposite. **This IS a material change** — it changes what an acceptance criterion measures, not how
  it is delivered — so `status` drops from `approved` and **`/eng:review-spec` is owed before any
  further phase work**. Recorded rather than folded in, so the call is judgeable: the old rule was
  right in principle and wrong in practice, costing three consecutive phase-1 review rounds and still
  being wrong at the end of the third, each failure making AC 4(a) blind rather than noisy. Nick took
  the decision as a stall escalation on 2026-08-09. Phase 1's execution log carries the three rounds
  in full. **Phases 2 and 3 are drafts and must be re-read against this text**, since both inherit
  AC 4(a)'s boundary rule.

- 2026-08-09 — changes requested — **2 blocking / 4 advisory (scoped review of the AC 4(a)
  reversal, opus)**, plus one out-of-scope finding. **This round was SCOPED by owner decision and its
  count is not comparable to the amendment's rounds.** It reviewed the reversal, every clause
  depending on it and the AC ledger; it did not re-audit the 28 ACs, because six rounds already had
  and the 2026-08-08 approval was taken precisely because that loop had stopped converging.

  **The reversal itself is sound and matches what shipped.** `measure-module-graph.mjs`'s `SPEC_RE`
  and `edgesOf` carry no type-only tag, and `gate-module-boundary.mjs` consumes one report for both
  AC 3 and AC 4(a), so "one graph" is literally true of the implementation rather than merely
  asserted. The reviewer mutation-tested it: a type-only import of a fetching module appended to
  `reader/shared.ts` makes AC 4(a) FAIL, and the tree is clean afterwards. **AC 4(a) is not redundant
  with AC 3** — they share the graph and ask different questions of it, `reachesRouteFile` against
  `reachesFetch`/`reachesEnvRead`, implemented as two checks with two failure messages. The reversal
  also removed a pre-existing contradiction: clause (a) already said it walks "the same transitive
  import graph AC 3 walks", which the 2026-08-08 carve-out falsified.

  **Both blocking findings are things the reversal exposed rather than caused.** B1: AC 4(a) names an
  allowlist as the remedy for its new over-strictness, and no allowlist exists in the spec, the
  manifest or the gate — and the measured blast radius is fifteen violations for one offending edge,
  so "one allowlist line settles it" is wrong about the remedy's shape as well as its existence. B2:
  the environment clause reads per-file in the spec and walks the graph in the gate, and the gate
  carries a `ROUTE_INVARIANT_ENV` narrowing that no AC states, which Phase 3's `mdMediaQuery()`
  requirement guarantees will recur. Both need a decision; neither is a wording nit.

  **Two measured negative results, recorded so a later round does not re-derive them.** No manifest
  module reaches `fetch` by any edge at HEAD, so the reversal's "that has never happened in this
  tree" is measured true rather than reasoned; every `import type` under `reader/` targets `react`,
  `@/payload-types` or another manifest module. And no surviving paragraph still justifies AC 4(a) by
  "value edges only" or "erased at build" outside the reversal's own account of the superseded rule.
  The ledger is intact: 28 ACs, the overview's 6 / 12 / 10 rollup matches, each AC owned by exactly
  one phase, none open after Phase 3, no story or AC orphans, AC 23 marked infrastructure. The
  Appendix contains no statement about edge types, so the reversal made nothing in it misleading as
  create-plan input.

  Findings are in Open questions and none is resolved.

- 2026-08-10 — **revised — both blocking and all four advisories from the scoped round are resolved**
  (Nick's two decisions, taken in the same sitting the round reported in). Neither was a wording fix,
  and both closed a gap by DELETING an escape rather than by documenting one.

  **B1: there is no allowlist, and the phrase is gone from the three SPEC sections it appeared in**
  *(narrowed 2026-08-10; this sentence originally said "all three places it appeared", and round 2
  found the same sentence surviving in two checked-in artefacts this sweep never reached)*. AC 4(a)
  had defined its check as the graph "minus a stated allowlist" and offered "one allowlist line" as
  the remedy for its new over-strictness, while no allowlist existed in this spec, in
  `reader-modules.json`, or in `gate-module-boundary.mjs`, which pushes every `reachesFetch` entry
  into `offenders` unconditionally. Nick's call was to state the absence rather than build the
  artefact, on two measured grounds: no manifest module reaches `fetch` by any edge, and every
  `import type` under `reader/` targets `react`, `@/payload-types` or another manifest module. The
  remedy is now the one the tree already demonstrates, moving the shape into `reader/adapter.ts`, and
  a genuine future exemption returns as a spec change rather than as a line in a gate. The round's
  fifteen-violation measurement stays in the clause, because it shows an allowlist would have been
  the wrong SHAPE of remedy as well as a missing one: a single type-only edge from `reader/shared.ts`
  produces fifteen AC 4(a) violations, one per module whose graph reaches it, so a module-keyed
  allowlist needs fifteen entries to settle one edge.

  **B2: AC 4(a)'s environment check walks the graph, and its exemption is now criterion content.**
  The clause read "no manifest module **references** …", which is per-file, while the gate walked the
  graph, and the two readings disagreed about the real tree: `ReaderShell.tsx`, `ReaderSidebar.tsx`
  and `ReaderToolbar.tsx` contain no environment read of their own and all three reach
  `import.meta.env.DEV` four hops away through `ui/sidebar.tsx` → `use-mobile.tsx` →
  `src/lib/breakpoint.ts`. The gate stayed green only through a `ROUTE_INVARIANT_ENV` constant that
  no AC stated. **This is not a phase-1 accident Phase 3 can drop** — AC 18 and AC 21 require
  `mdMediaQuery()` from that same module, so the exempt edge recurs by design. The four
  build-invariant Vite members are now exempt in the AC itself, every other member including every
  `VITE_*` is a violation, the gate must PRINT each exemption it applies, and a mutation control is
  pinned (`import.meta.env.VITE_IS_DEMO` inside a manifest module's graph must make AC 4(a) fail).

  Advisories folded: AC 3 regained the one clause the 2026-08-08 amendment deleted, so the reversal's
  cross-reference to it resolves again; the amendment's manifest-qualification test was reworded from
  per-file to transitive, a gap the reversal widened (`adapter.ts` from a one-file graph to six,
  `sidebarTree.ts` from two to eight); the Open questions header no longer claims the spec is
  approved; and clause (a) gained a cross-reference to the reversal notice filed under clause (b),
  which is the placement that let B2's ambiguity survive a scan of the clause it governs.

- 2026-08-10 — changes requested — **2 blocking / 4 advisory (scoped review, round 2, opus)**, plus
  the same out-of-scope red-suite finding round 1 raised. **Classified as SLOW PROGRESS with one
  occurrence of shape (b), not as a stall.** Round 2's B1 is the round-1 B1 fix carrying the next
  defect in the same AC, which is shape (b); but round 1's own findings were not carried by any
  earlier fix, so the "twice running" condition PIPELINE.md sets is not met. The classification is
  recorded before the next round rather than after it, per "The re-review loop".

  **The round-1 resolutions were both confirmed correct against the tree**, and the reviewer
  reproduced the numbers they rest on: fifteen of the twenty-two manifest modules have
  `reader/shared.ts` in their graph, so the fifteen-violation argument is measured; `reader/adapter.ts`
  is itself a manifest module with a six-file clean graph, so naming it the universal remedy cannot
  be circular; and `ROUTE_INVARIANT_ENV` is exactly the four members AC 4(a) names, no more and no
  fewer. The pinned `VITE_IS_DEMO` mutation control runs and fails the gate as specified.

  **B1 is the interesting one and it is a sweep failure, not a design failure.** Deleting the
  allowlist concept reached the spec's three sections and missed the same sentence in
  `measure-module-graph.mjs` and in the phase-1 file. The script comment matters more than its size
  suggests: it is the text an implementer reads at the moment the over-strict failure fires, and it
  told them to add the gate line that AC 4(a) had just forbidden. **B2 is the environment half's
  defect repeated in the network half**: AC 4(a) names `fetch`, `useQuery` and `axios`, the gate
  implemented `fetch(` alone, and its header comment claimed otherwise. A `useQuery(` call reached by
  three manifest modules passed green under a mutation control. Neither library is in the tree or in
  `package.json`, so the hole was latent.

  Findings are in Open questions.

- 2026-08-10 — **revised — both blocking and all four advisories from round 2 are resolved**, and two
  of the six fixes are in code rather than in prose.

  **B2 was fixed by extending the gate, not by narrowing the criterion** (Nick, 2026-08-10). The
  oracle had counted `useQuery` and `axios` per file since it was written and simply never surfaced
  them, so closing the hole cost two report keys. They are deliberately SEPARATE keys rather than
  folded into `reachesFetch`, because steps 0, 2 and 3 recorded evidence against `reachesFetch`'s
  numbers and the oracle's existing numbers must not move. Both markers now fail the gate under
  mutation, and the gate's header comment no longer claims coverage it lacks.

  **A4 turned out to be a real hole in the exemption print, not a formatting nit.** The exemption was
  computed as `all - invariant`, a net, so a file carrying an exempt member AND a non-exempt one went
  straight into the offender list and printed no exemption note at all — while still applying the
  exemption. The gate now returns both counts, prints one note per exempt member whatever the file's
  own verdict is, and names the member instead of saying "build-mode only". Mutation-tested in both
  directions, including a negative control that replaces `import.meta.env.DEV` and confirms zero
  notes print, which is what stops the note becoming decoration.

  **A5 was a citation this spec asserted and its own ACs contradict.** AC 4(a) justified the permanent
  exempt edge by "AC 18 and AC 21 require `mdMediaQuery()`", and both ACs state that their gates do
  NOT call it, because a Node-side gate cannot reach a browser-only export. The durable reason is
  structural and stronger: `ReaderSidebar.tsx` IS the sidebar, so it must import `ui/sidebar.tsx`,
  which reaches `use-mobile.tsx` → `src/lib/breakpoint.ts` at Phase 1 without Phase 3 doing anything.

  Also resolved: the allowlist sentence is gone from `measure-module-graph.mjs` and the phase-1 file,
  with the script comment gaining an explicit instruction not to add one back (B1); the round-1 log
  claim is narrowed from "all three places" to the three spec sections it actually swept; the whole
  environment check, its exemption, the type-only reversal notice and the residual-hole paragraph
  moved from clause (b) into clause (a), which is the clause every sentence describing them already
  named (A3); and the `4017fb3` anchor became a property the gate re-checks on every run (A6).

- 2026-08-10 — changes requested — **2 blocking / 4 advisory (scoped review, round 3, opus). STALL
  DECLARED, loop stopped, escalated to Nick** per PIPELINE.md's "The re-review loop". Blocking across
  the scoped rounds: **2, 2, 2** — flat. Round 1's fixes carried round 2's defects and round 2's
  carried round 3's, which is shape (b) twice running, and five of round 3's six findings are that
  shape.

  **Both of round 2's code fixes were confirmed correct by execution rather than by reading**, which
  is worth recording because it locates the failure precisely. The reviewer ran the `useQuery` and
  `axios` mutations and got the right failure each time; ran the exemption print positive, negative
  and restored; measured that the oracle's recorded numbers did not move (byte-identical JSON once the
  two new keys are stripped); and measured A5's replacement claim true. **Nothing that was fixed was
  fixed wrongly. What kept failing was the sweep**, and it failed in the same direction every round.

  **The root cause is the one this spec declared on 2026-08-08** — one fact restated in several
  hand-maintained places — and what round 3 adds is its range. Round 2 found it crossing into
  `scripts/measure-module-graph.mjs` and round 3 found it there again plus in the phase-1 file. The
  earlier sweeps treated "the spec" as the document; the fact lives in four artefacts.

  Findings are in Open questions.

- 2026-08-10 — **APPROVED. The stall is resolved by DELETION, and `status` moves to `approved`**
  (Nick's decision, 2026-08-10). All 2 blocking and 4 advisory from round 3 are fixed first, and no
  fourth round is run, because PIPELINE.md's answer to a stall is a decision about the underlying
  thing rather than another round fired at the same text.

  **The decision is the direct analogue of the 2026-08-08 round-4 fix, which also resolved a stall by
  deleting text rather than editing it again.** A new section, "The boundary rule has ONE statement",
  makes AC 3 plus AC 4(a) the only place in this project that says what the module boundary forbids.
  Three restatements were **deleted rather than corrected**: the AC 1 amendment's "qualifying test"
  sentence, the three-way split's Verify clause, and the "Measured, not reasoned" bullet. Everything
  else now says "AC 3 and AC 4(a)" and stops. **The rule binds the checked-in artefacts too** — a
  script comment can contradict an AC exactly as a paragraph can, and it is worse, because it is what
  an implementer reads at the moment the check fires. That is the half both earlier sweeps missed.

  Round 3's other fixes: AC 4(a)'s network Verify became a property with one pinned mutation control
  per marker, after the literal `git grep` string was shown to disagree with the gate on real input
  (`export const reQ = useQuery` passes the gate and fails the grep); `measure-module-graph.mjs`'s
  `--from` diagnostic gained the two markers it was missing, having printed a clean line for a module
  the gate was failing; its `envRead` comment was re-pointed from AC 4(b) to AC 4(a); the phase-1 file
  gained a dated section recording both code changes and all four mutation controls, with its three
  stale pasted lines marked as pre-2026-08-10 output; and the Open questions header became
  round-agnostic.

  **Why approve here rather than run a fourth round.** The scoped review did its job: round 1 found
  that AC 4(a)'s stated remedy did not exist and that its environment clause and its gate disagreed,
  and round 2 found the network half of the same clause checking one marker of three. Those are real
  defects and they are closed, each with a control that fails. Round 3 found no new defect of that
  kind; it found the previous rounds' sweeps stopping at the spec's edges. Deleting the restatements
  removes the surface that failure needs. What remains is topology and gate wiring, which PIPELINE.md
  routes through `review-plan`, just-in-time against the real tree — and phases 2 and 3 must be
  re-read against this text before either is implemented, since both inherit AC 4(a)'s boundary rule.

  `/eng:review-plan docs/plans/riverbed-demo-parity/phase-2-demo-on-shared-modules.md` is next for the
  spec's own pipeline. **The phase-1 close is a separate and earlier obligation**: the full 65-gate
  suite is red at `6195ae2` and nothing lands until it is green.
