---
title: Phase 6 — read-row retirement (RVBD-18)
status: approved
jira: RVBD-87
spec: ../../specs/riverbed-reading-experience.md
phase: 6
created: 2026-08-21
updated: 2026-08-26
---

# Phase 6 — read-row retirement (RVBD-18)

**Removed 2026-12-30 (riverbed#87).** This plan was built and shipped, and what it built is gone: read
articles now stay until a refresh. Read it as history. AC 20 of the spec says what is true now and why.

River auto-reads a row as you scroll past it, and the row then sits on the list, dimmed, until a
reload. This phase drains the list between reloads without anything visible ever moving under the
reader.

**The predicate is one rule; the compensation is per layout.** A row retires if and only if ALL THREE
hold, over a candidate that carries a `readAt` at all (an unread row is not a candidate):

1. its auto mark has SETTLED ok, which is the moment the server took the write and not the moment the
   optimistic write applied (clarification 1, 2026-08-26);
2. `now − settledAt ≥ READ_RETIRE_DWELL_MS` (30 000 ms, a new exported constant so the code and the
   gate share one value);
3. its bottom edge is fully above the scroll container's visible top.

**No condition alone ever retires anything**, which is AC 21. The shipped `isRetirable` in
`src/app/_frontend/readerRetirement.ts` tests them in exactly that order; step 2 carries the mechanism
and clarification 1 carries the evidence. **Read step 2, not this paragraph, when the two ever
disagree**: this is a summary and it has been wrong once already, having stated the pre-clarification
two-condition form for three steps after the clarification landed.

List compensates `scrollTop` by exact virtualizer arithmetic; grid removes only a contiguous prefix
truncated to a multiple of the rendered column count and compensates by measurement. **No pass runs at
all while the article sheet is open** (clarification 2).

**Sequenced after phase 5 on purpose.** Retirement removes rows from the same list the selection
advance walks, so the advance's contract is pinned first and this phase's gate runs against it.

**This file is deliberately coarser than phases 1 and 2** and gets its own just-in-time `review-plan`
pass immediately before implementation.

Closes child issue: **RVBD-18**.

## AC ledger

**Closes in this phase:** AC 20, AC 21, AC 22, AC 28.

**Closed already:** AC 1, 2, 3, 27 (pre-deploy half), 29 (phase 1); AC 5, 6, 7, 8, 9, 26 (phase 2);
AC 10, 11, 12 (phase 3); AC 17, 18, 19 (phase 4); AC 13, 14, 15, 16 (phase 5).

**Open for later phases:** AC 23, 24, 25 (phase 7).

**AC 16 is re-verified in this phase, not re-owned.** Phase 5 owns it. Step 1 below re-runs its named
river assertion and requires it green; that is a regression check on this phase's work, and it closes
nothing.

## Phase 5's gate rewrites are not revisited here

`gate-keyboard.mjs`'s eight index-keyed assertions were rewritten in phase 5 and are FINAL. Under
AC 22 a manual mark removes its row immediately in every mode, so retirement shifts no index. **Re-run
that gate; do not re-write it and do not re-revert it.** The only thing the re-run can legitimately
catch is retirement disturbing AC 16's scroll-past assertion inside the dwell. A diff in this phase
touching those eight assertion strings is a defect. See `_overview.md` → "Cross-phase facts".

## Clarifications

### Session 2026-08-26

Two decisions taken at this phase's just-in-time `review-plan` pass, both from evidence measured
against the shipped phase 1 to 5 code rather than against this file's own prose. **Neither re-owns an
acceptance criterion.** The first fixes the ORIGIN of AC 20's dwell clock; the second bounds WHEN
AC 20's "removal and compensation land in the same update" promise is allowed to fire. AC ownership,
the ledger and the traceability table are unchanged.

**1. The dwell starts when the auto mark SETTLES successfully, not when its optimistic write
applies.** (Nick's decision.) Retirement never removes a row whose mark is still in flight, and never
removes a row whose mark failed. The cost is a settled indicator on the client, and building it is
this phase's work; step 2 carries it.

The evidence, each item verified in the tree at this branch's head:

- `MUTATION_TIMEOUT_MS` in `src/app/_frontend/reader/optimisticMutation.ts` is `30_000`. That is the
  same magnitude as `READ_RETIRE_DWELL_MS`, for the exact request whose optimistic write seeds
  `readAt`.
- `mark`'s `apply` in `src/app/_frontend/reader.tsx` computes `optimisticReadAt` and writes
  `stateById[itemId].readAt` synchronously at call time. A predicate clocked on `readAt` therefore
  starts the dwell and the mutation's worst-case in-flight window together, and they are the same
  length.
- `mark`'s `source === 'auto'` branch sets only `justMarked`. It never sets `removedFrom`, unlike the
  manual branch.
- `mark`'s `rollback` restores a removed row only when `removedFrom` is truthy, so for an auto mark it
  never touches `items`. A row retirement already removed cannot come back that way.
- `mark`'s `onError` returns early for `source === 'auto'`, deliberately, so the reader gets no signal
  at all that an auto mark failed.
- `ItemLocalState` in `src/app/_frontend/reader/adapter.ts` is `{ readAt: string | null }`. Nothing on
  it can tell a settled mark from an in-flight one.

Read together: a `readAt`-clocked predicate can retire a row whose write never reached the server,
with no rollback able to restore it and no toast to explain it.

**2. No retirement pass runs while the article sheet is open. Exactly one pass runs after it
closes.** (Nick's decision.)

The evidence, same tree:

- `navigateSheet` in `reader.tsx` finds the open article by id in `visibleItems` and returns when the
  lookup fails. Retiring OTHER rows is therefore safe. Retiring the OPEN article's row makes prev and
  next both silent no-ops, with no feedback.
- The open article reaches that state through ordinary use. Paging forward in River auto-marks the
  article being left (`autoMarkRead(openItem.id)` in `navigateSheet`), and paging back re-opens an
  article that now carries an auto `readAt` and can sit above the viewport.
- The effect directly below `navigateSheet`, commented "Restore the list scroll offset across the
  sheet's open/close", writes `list.scrollTop = scrollTopAtOpenRef.current` synchronously and again
  inside one `requestAnimationFrame`. Rows retiring while the sheet is open make that captured offset
  stale, so the restore lands on the wrong content.

The list is scroll locked while the sheet is open, so the only thing that changes during that window
is dwell expiry. Pausing removes the dead pager and the stale offset together, and costs one deferred
pass.

## Steps

### Step 1 — Re-verify the phase 5 river contract before writing any retirement code

Run `gate-keyboard.mjs` and confirm
`'river: scrolling past rows auto-marks them read but moves neither the selection nor the rows'` is
green on the unmodified build, and record it. It is the baseline this phase must not move, and a
baseline recorded after the change is not a baseline.

**Files touched:** none

### Step 2 — The constant, the predicate's home, and the settled indicator

**The constant stays in `reader/shared.ts`, and it survives the module boundary.**
`READ_RETIRE_DWELL_MS = 30_000` becomes a named export in `src/app/_frontend/reader/shared.ts`, as
AC 20 requires, so code and gate share one value rather than restating `30000`. Measured on this
branch 2026-08-26: appending that export to `shared.ts` leaves `node scripts/gate-module-boundary.mjs`
at PASS, exit 0 (the probe export was reverted immediately after). `shared.ts` is already a manifest
module reachable from both routes, and an exported number adds no JSX, no route edge and no network or
environment read, so no clause of that gate can see it.

**How the gate gets the value: it PARSES `shared.ts`, and the reason is coupling, not capability.**
A `.mjs` gate CAN import that module today, measured twice on this branch 2026-08-26:
`node -e "import('./src/app/_frontend/reader/shared.ts')…"` resolves and reports 17 exports, because
`shared.ts` carries only erasable syntax and imports nothing, Node strips types unflagged since 23.6,
CI pins `node-version: 24` and `package.json` engines require `>=24.15.0`. An earlier revision of this
plan claimed the import was impossible. It is not, and that sentence is deleted rather than softened.

The parse is chosen anyway, for one reason this phase can defend: **an import binds a browserless gate
to the app's module graph, and that graph is not this gate's to control.** `shared.ts` imports nothing
today, but four phases of this epic alone touch it, and one future VALUE import of a `.tsx` module
would break every gate that imports it, at load, with a failure that names the gate rather than the
change that caused it (JSX is not erasable syntax, so type stripping does not carry it). Parsing reads
one declaration out of one file and can be broken only by that declaration changing.
`gate-demo-reading.mjs` already reads `ROW_HEIGHTS`' `104` out of the source this way, so the shape has
precedent here.

What the parse must NOT claim is a loudness advantage over the import: a named import of a renamed
export is a link-time error, so both mechanisms fail loudly on a rename. What the parse has to earn
for itself is anti-vacuity, and the rule is the same one AC 1(e) and AC 1(f) already use in
`gate-module-boundary.mjs`: the parse fails the gate when it finds no declaration, or more than one.
A parse that finds nothing and carries on would assert against `undefined` and pass.

**The predicate is a pure module, and it lives OUTSIDE `reader/`:**
`src/app/_frontend/readerRetirement.ts`, beside `readerSelectionAdvance.ts`, `readerServerAdapter.ts`
and `readerRoutePaths.ts`. The reason is the one `readerSelectionAdvance.ts`'s own header states, and
CI has already proved once on the first push of phase 5: everything under
`src/app/_frontend/reader/` is shared by BOTH `/reader` and `/demo`, and
`src/app/_frontend/reader-modules.json` enforces that through two clauses no reader-only module can
satisfy at once. Retirement is a `/reader`-only rule. ACs 20, 21, 22 and 28 name no demo surface, and
`demo.tsx` implements no retirement (it holds no retirement code and no reference to the dwell).
Both clauses were measured on this branch 2026-08-26, each probe reverted immediately after: a file
under `reader/` with no manifest entry fails
`AC 1(b): 1 file(s) under src/app/_frontend/reader/ are NOT in the manifest`, and the same file WITH a
manifest entry fails `AC 26(a): demo.tsx reaches 22 of 23 manifest modules`. Filing the predicate in
there fails whichever of the two is left unsatisfied, so do not "tidy" it in later.

The module exports two pure decision functions, named after this repo's existing pure reconcilers
(`decideSelectionAdvance`, `decideExit`): `decideListRetirement` for AC 20 and `decideGridRetirement`
for AC 28's prefix rule. It imports nothing, `READ_RETIRE_DWELL_MS` included: the dwell arrives as a
parameter, so the call site passes the shared constant while the unit test passes small synthetic
values.

**The retirement predicate**, applied in River mode only, to `'auto'`-source marks only. A row retires
if and only if all three hold:

- its bottom edge is fully above the scroll container's visible top, AND
- its auto mark has SETTLED ok, AND
- `now − settledAt ≥ READ_RETIRE_DWELL_MS`.

`readAt` from the existing `stateByIdRef` mirror still gates candidacy, because a row with no `readAt`
has no read to retire. It is no longer the CLOCK. That is clarification 1, and the reason is in that
section: `readAt` is written optimistically at call time, so a `readAt` clock and
`MUTATION_TIMEOUT_MS` are the same 30 000 ms starting at the same instant, and the loser is a row that
retires on a write the server never took.

**The settled indicator: a reader-owned ref, not a widened `ItemLocalState`.** `autoReadSettledAtRef`,
a `useRef<Map<string, number>>` in `reader.tsx`, holding `Date.now()` per item whose `'auto'` `'read'`
mark resolved ok. It is WRITTEN in `autoMarkRead`, which today is `void mark(itemId, 'read', 'auto')`
and gains a `.then` that stamps only on `outcome.ok`; `mutate` resolves `{ ok: boolean }`, and a
coalesced duplicate resolves with the call it merged into, so a repeat cannot stamp early. It is
DELETED in `mark`'s `apply` on the `'unread' | 'undo'` branch, beside the existing
`pendingSheetRemovalRef.current.delete(itemId)`, so a row toggled back to unread loses its clock
instead of carrying a stale one into its next auto read.

Both alternatives were checked before inventing anything, and both are worse:

- **`ItemLocalState`** is `{ readAt: string | null }` and is read by the row surface, the sheet's
  read/unread toggle, the count arithmetic and Recently Read's seeding. A second field there widens
  what all of those readers have to reason about, for a fact only retirement uses.
- **`justMarked`** already exists in `reader.tsx` and is already auto-only, but it is written inside
  `apply`, at optimistic time, which is the exact instant this decision moves away from. It is also
  cleared on the `'undo'` branch and not on the `'unread'` one. It answers "show the in-row Undo", not
  "the server has this".

The ref is client-only session state, it dies with the mount, and nothing outside retirement reads it.

**The stamp write is GUARDED by the list generation, and that guard is the fix for mark-all, not the
delete below it.** `autoMarkRead` captures `listGenRef.current` when it issues the mark, and the
`.then` refuses to stamp when `listGenRef.current` has moved. This is `mark`'s own precedent, one
function away: its `rollback` compares `listGenRef.current !== genAtApply` and hands the answer to
`restoreRemovedRow`, for exactly the question "was the list replaced under this mutation".

**The retirement pass itself takes NO `listGenRef` bump, and the omission is deliberate rather than
forgotten.** Every existing bump site is user-driven: a scope change or refresh through `loadUnread`, a
mark-all sweep, a sheet-removal flush. The pass is PERIODIC, so bumping there would refuse the stamp of
any auto mark in flight whenever an unrelated row's dwell happened to expire, and the guard above would
start eating legitimate stamps at a rate set by `RETIREMENT_TICK_MS`. Nothing needs the bump either:
`restoreRemovedRow` splices by the list's own comparator rather than by a captured snapshot, so a
rollback landing after a retirement still reinserts correctly. **Any later change that bumps the
generation from the pass re-opens this, and it re-opens it silently**, because the symptom is rows
quietly never retiring rather than anything going red.

The failure it closes, and the entry condition stated precisely because it is narrower than it first
looks. `markAllInScope` never calls `mark()`: it removes rows directly with
`setItems((prev) => prev.filter((i) => !inScope.has(i.feedId)))`, reaches the server through
`sendMarkAll`, and its Undo handler calls `sendMarkAllUndo(ids)` then `await loadUnread()`. Neither
path writes `stateById`; none of the file's six `setStateById` call sites is inside it, and
`loadUnread` replaces `items` without touching `stateById` at all. An ALREADY-SETTLED auto-read row is
safe here for a reason worth stating: its read is on the server, so `sendMarkAll` does not mark it, its
id is not in `markedIds`, Undo does not restore it, and the reloaded unread list does not contain it.
The reachable case is the RACE: the auto mark is still in flight when mark-all sweeps, so the server
does mark that row, its id IS in `markedIds`, Undo restores it as unread, `loadUnread` brings it back
carrying the truthy optimistic `readAt` nothing rolled back, and the auto mark then settles ok. Without
the guard that settle stamps a genuinely unread row whose clock is already running, and the next pass
retires it. The window is a round trip wide and the toast holds Undo open for six seconds, so it is
narrow, not closed.

**A clear inside `markAllInScope` cannot be that fix, and the plan says so rather than shipping a
guard that looks sufficient.** The sweep happens BEFORE the settle, so any entry it deletes is simply
re-created by the `.then` a moment later. The clear is still worth making, for the map's bound rather
than for correctness: `markAllInScope` deletes the stamps of the ids it sweeps, in its optimistic
clear, beside the `listGenRef.current += 1` already there, computing them from `itemsRef.current`
filtered by the same `inScope` set it filters `items` with.

**`stateById` is deliberately NOT reset on the Undo path**, and this is the choice the finding left
open. Clearing the stamp and guarding the write is what makes retirement safe, because the predicate
cannot fire without a stamp. The stale truthy `readAt` a restored row keeps is a PRE-EXISTING
`markAllInScope` defect: `loadUnread` has never written `stateById`, so a restored row already renders
dimmed today, before this phase adds anything. Fixing it means writing `stateById` from a path that
has never written it, with no AC in this spec holding the result. **KNOWN GAP, recorded rather than
missed:** a row restored by mark-all Undo renders dimmed while the server reports it unread, and in
River the auto-read observer skips it (`!s?.readAt`), so it will not be re-marked and, having no stamp,
will not retire either. The failure is cosmetic and it degrades to AC 16's pre-retirement behaviour,
which is why it is out of scope here rather than folded in.

The three delete sites (unread/undo, the sweep, and the pass deleting what it retires) plus the
generation guard bound the map to this session's live auto-reads on every path but one; the exception
is in Risks, with a stance.

**Retirement stores nothing.** The server already holds the read mark from the mark that preceded it,
and a reload rebuilds the list without the row naturally. No new field, no new endpoint; the settle
stamp above is a client ref, not persisted state.

**Performance shape, which is part of the contract, not an optimisation:** no per-row timers. One
evaluation pass, run when the virtualizer's visible range changes and on one coarse shared interval to
catch dwell expiry while the list is idle. **That interval is `RETIREMENT_TICK_MS = 5_000`, a module
constant in `reader.tsx` as of step 3.** It is NOT the dwell and it is not derived from it:
`READ_RETIRE_DWELL_MS` decides whether a row retires, `RETIREMENT_TICK_MS` decides how soon after that
the idle list notices. A tick per row, or a timer per read row, would be thousands of timers in a
reading session. Its value is also what a gate can sample against: a removal that only lands after two
ticks did not land in one pass. Each pass scans only rows above the viewport and computes
positions from the virtualizer's own offsets (`ROW_HEIGHTS` is exact; there is no `measureElement`),
so list layout performs no DOM reads. One pass produces ONE `setItems` and ONE `scrollTop` adjustment,
applied together, however many rows retired.

**Both triggers are gated on the sheet, per clarification 2.** A pass returns immediately while
`openItem` is set, and exactly one pass runs after the sheet closes.

**The order against the scroll restore is defined, not raced, and the mechanism is named because the
obvious reading of "afterwards" does not deliver it.** The effect commented "Restore the list scroll
offset across the sheet's open/close" keys on `[openItem]`, READS `scrollTopAtOpenRef.current` and
WRITES `list.scrollTop` from it, once synchronously and once inside a `requestAnimationFrame`. It
never assigns to that ref; the ref has exactly one write site, in `openArticle`, and this effect is its
only reader, so the post-close pass leaves it alone.

The post-close pass must run after the SECOND of those two writes. **The mechanism is a nested
`requestAnimationFrame`, requested from inside the restore's own rAF callback**, which is scheduled
for the following frame and therefore cannot run before it. **A second `useEffect` calling
`requestAnimationFrame` directly does NOT give this guarantee**: both callbacks are queued for the same
frame and run in declaration order, so a later edit reordering the effects silently reverses them, and
nothing observable says so. Requested any earlier than the restore's second write, the restore
overwrites the pass's compensation and the anchor jumps, which is the defect the pause exists to
prevent arriving through a different door. Cancel bookkeeping travels with the nesting: the effect's
cleanup cancels whichever handle is outstanding.

**Verification:** `pnpm test`, with a new unit test file `src/app/_frontend/readerRetirement.test.ts`
beside the module. Vitest collects `src/**/*.test.ts` (`vitest.config.ts`), so `pnpm test` runs it with
no config change; `readerSelectionAdvance.test.ts` and the `restoreRemovedRow` block in
`reader/optimisticMutation.test.ts` are the shape to follow. Expected result: the whole suite green,
these named cases included, and the run's test count recorded in the execution log against the
spec's 1090-test baseline.

`decideListRetirement`:

1. above the viewport and past the dwell: retires.
2. above the viewport, inside the dwell: does not retire. AC 21's second negative half, as arithmetic.
3. past the dwell, bottom at or below the viewport top: does not retire. AC 21's first negative half,
   as arithmetic.
4. the dwell boundary is inclusive: `now − settledAt === dwellMs` retires, `dwellMs − 1` does not.
5. the position boundary: a bottom edge exactly equal to the viewport top counts as fully above; one
   pixel below does not.
6. **no settle stamp never retires, however old `readAt` is.** Clarification 1's arithmetic half, and
   the case a `readAt` clock gets wrong.
7. `readAt` null never retires, even with a stamp still present, so a rolled-back mark cannot retire
   on a stale clock.
8. an empty candidate list returns nothing. Anti-vacuity: cases 2, 3, 6 and 7 all assert an EMPTY
   result, so a function that always returns `[]` passes four of them, and case 1 plus this one are
   what stop that reading as coverage.

`decideGridRetirement`:

9. removal stops at the first ineligible card, however long the cards after it have been read.
10. the prefix truncates DOWN to a multiple of the column count: 5 eligible, 3 columns, 3 retired.
11. a prefix shorter than one full row retires nothing: 2 eligible, 3 columns, 0 retired.
12. one column degenerates to the plain prefix.
13. **a card with no settle stamp TERMINATES the prefix rather than being skipped over.** Skipping it
    retires a non-contiguous set and shifts survivors' columns, which is exactly the defect the prefix
    rule exists to prevent, arriving through a new door that clarification 1 opened.

**Two rules are deliberately NOT in the pure module and have no unit case**, because neither is
arithmetic and both live at the call site in `reader.tsx`:

- **the sheet pause**, a condition on `openItem`. A pass with its guard deleted keeps all thirteen
  cases above green. Its proof is step 3(b), held honest by mutation 7.
- **the generation guard on the stamp write**, a comparison against `listGenRef`. Stamping
  unconditionally also keeps all thirteen green, because the pure predicate is handed a stamp and has
  no way to ask where it came from. Its proof is step 3(c), held honest by mutation 8.

Say both out loud here, because "the unit tests are green" is exactly the sentence that would otherwise
cover them.

**Files touched:** `src/app/_frontend/readerRetirement.ts` (new),
`src/app/_frontend/readerRetirement.test.ts` (new), `src/app/_frontend/reader/shared.ts`,
`src/app/_frontend/reader.tsx`

### Step 3 — List retirement with exact scroll compensation (AC 20)

In River's list layout, retirement removes the eligible rows and compensates `scrollTop` by the
removed height, in the same update, so the anchor content is stationary.

If the retired row was selected, the selection moves to the next remaining item, consistent with
AC 13.

**Verification:** the gate asserts that the element at a fixed viewport point is the SAME item before
and after, and that the virtualized list's scroll offset moved by exactly the retired rows' height.

Grid makes no appearance in this criterion. It retires under its own rule and its own compensation,
AC 28.

**The same gate carries the two clarifications' integration halves**, because step 2's unit cases
prove the arithmetic and nothing else can prove the wiring. It is `scripts/gate-retirement.mjs`, and it
runs as three blocks, A, B and C, each spending ONE real dwell. `scripts/gate-optimistic-mark.mjs`
already intercepts `**/app-items/mark` with `page.route`, so this gate does the same, per row, with a
policy map: normal, `{ "ok": false }`, or held.

**(a) The settle rule, clarification 1, riding block A's own dwell.** Six rows are scrolled fully past
the top in one gesture. Three mark normally and are the rows that must retire; they are also the PIN,
because "the row is still listed" passes on a build where nothing ever retires. The other three carry
this case, and **it takes three rows rather than one, for a reason that must survive later tidying**:

- **m1**, answered `{ "ok": false }`, so its mark never settles ok. It carries
  `'an auto mark that failed never retires its row'`.
- **m2**, HELD for the whole window and never settled. It carries
  `'an auto mark still in flight does not retire its row when the dwell elapses'`.
- **m3**, HELD and RELEASED 20 seconds in, so its dwell restarts there. It carries
  `'the dwell restarts when the mark settles, so the row does not retire on release'`.

**Why m2 and m3 cannot be one row.** `MUTATION_TIMEOUT_MS` is the same 30 000 ms as the dwell, which is
clarification 1's own evidence pointing the other way. A row held past a full dwell has therefore
already timed out: its rollback has run, `readAt` is back to null, and `readAt` gates candidacy on
every build INCLUDING the mutant, so a release-then-assert on that one row leaves mutation 6 green and
proves nothing. Splitting the row is what creates the gap the mutation falls into. The sample comes one
dwell plus a margin after the scroll that issued the marks, so at sample time m3's settle is 20 seconds
old while its optimistic write is 40 seconds old: a build clocked from the settle keeps the row, a
build clocked from the write has already retired it. **Do not merge m2 and m3 back together, and do not
move the release later than the client's own timeout.** Either edit disarms mutation 6 silently.

The 20 second release also states m2's assertion honestly rather than pretending the request is what is
being tested: thirty seconds after an auto mark that never settled, the row has not retired, whether
the reader is still waiting or has already given up on it.

**(b) The sheet pause, clarification 2, spending its own dwell.** It cannot reuse (a)'s: the only rows
with elapsed dwells after block A are the ones that retired, and the rows (a) keeps are exactly the
rows that must never become eligible. So block B scrolls a FRESH batch past the top and pays for its
own dwell.

The last row of that batch is opened through `dispatchEvent('click')` rather than a Playwright click,
and that is load-bearing: a normal click scrolls the row into view first, the article would then open
on a visible row, its row would never be retirable, and a pass running while the sheet was open could
not kill the pager this case tests. The dwell then elapses entirely with the sheet open, which is the
only thing that changes in that window, because the list is scroll locked behind the modal. Assert:

- `'no row retires while the article sheet is open'`, over the open row and the rows above it;
- `'the sheet pager still pages after the dwell elapses with the sheet open'`, pressing next and then
  prev and requiring the open article to change both times, which is what dies when the open article's
  own row is retired out from under `navigateSheet`;

then close the sheet and assert
`'the post-close pass retires the waiting rows and the restored offset holds the anchor'`: the waiting
rows are gone, and the item at a fixed viewport point is unchanged across the close.

**The anchor baseline is RE-SAMPLED after the pager, not taken before the sheet opened**, and the
reason is in the product. `navigateSheet` calls `virtualizer.scrollToIndex(target, { align: 'auto' })`,
so paging deliberately moves the list behind the sheet and re-captures the offset the close will
restore. A pre-open baseline therefore reds against CORRECT code. The claim is about the CLOSE, that
the restored offset and the post-close pass agree, so its baseline is the offset the close will
actually restore. The "one pass" half is proved by sampling sooner than one retirement tick after the
close: rows that only go over two ticks did not go in one pass.

**(c) The mark-all Undo race, from the settled indicator's generation guard, spending its own dwell.**
It runs in a SECOND feed, because block C presses Mark all read and a scope-wide sweep must not reach
the rows blocks A and B are standing on. A row's auto mark is held in flight while Mark all read
sweeps the scope; press the toast's Undo, which sends `sendMarkAllUndo` and reloads through
`loadUnread`; release the held response only after the reload has landed, so the settle arrives against
a list two generations on. Then wait a FULL dwell measured from the release and assert
`'a row restored by mark-all Undo does not retire'`. It has to be a full dwell: a wrongly written stamp
starts its clock at the release, so a short margin cannot tell a refused stamp from a young one.

**Files touched:** `src/app/_frontend/reader.tsx`, `scripts/gate-retirement.mjs` (new)

### Step 4 — Neither condition alone retires anything, in BOTH layouts (AC 21)

Two negative halves, and the sampling discipline is what makes them non-vacuous.

**(a) A read row still visible in the viewport does not retire, however long it has been read.** It
stays dimmed at `opacity-60`. **This must be sampled only AFTER `READ_RETIRE_DWELL_MS` has elapsed for
that row**, or it proves nothing. The dwell cannot be seeded through data: `stateById` initialises to
`{}` in `reader.tsx` and holds `readAt` only for this session's marks. So the mechanism is: in River,
scroll past the row so the exit observer auto-marks it (a MANUAL mark would remove it immediately,
AC 22), scroll back so the dimmed row is again in the viewport, wait out the 30 seconds plus a margin
in wall clock, then sample. The margin also absorbs clarification 1's shift of the clock's origin: the
dwell now starts when that auto mark SETTLES, one round trip after the scroll-past, so the wait runs
from the settle and not from the gesture. Assertion name:
`'a read row still on screen does not retire, however long it has been read'`.

**(b) A read row scrolled above the viewport for less than the dwell does not retire until the dwell
elapses.** Assertion name: `'a read row above the viewport does not retire before the dwell elapses'`.

Both run in the list layout and again as `'grid: '`-prefixed twins in AC 28's grid section.

**An accepted cost, recorded in the spec:** this phase's gate carries real 30-second wall-clock dwells,
one in list and one in grid. Carry them into the gate's `scripts/gate-reader-timings.json` entry in
phase 7 so the suite's budgeting is honest. Do not try to shorten them by lowering the constant for the
gate run; the gate importing the same constant is what keeps code and gate in step, and a gate-only
value would prove the gate, not the product.

**Amended 2026-08-26 after step 3 shipped, and the paragraph above is wrong on both the count and the
distribution.** "One in list and one in grid" was this plan's arithmetic; the built gate is the
measurement. **`scripts/gate-retirement.mjs` carries THREE real dwells as of step 3**, one per block:
block A (AC 20's fixed point, carrying step 3(a)'s three settle assertions on that same dwell), block B
(the sheet pause, which cannot reuse an elapsed dwell and pays for its own), block C (the mark-all Undo
race, in its own feed). The measured run is about 2 minutes 20 seconds of browser time, taken twice
back to back.

**This step and step 6 then add their own on top, and this plan does not predict the total.** The
phase's real wall-clock cost is settled by measurement at phase 7, not by arithmetic here, for the same
reason the count above was wrong: every case that turns out to need its own rows needs its own dwell,
and which those are is discovered in the wiring. What the plan does fix is the rule.
**Phase 7's `scripts/gate-reader-timings.json` entry is written from a full-suite run that includes
every dwell this gate ends up carrying**, counted from that run rather than from any number written
here. An entry taken from a two-dwell run budgets a gate that no longer exists.

A later case MAY overlap an earlier one's dwell in wall clock, on one condition: the rows involved must
be disjoint, so neither case can retire, sweep or restore a row the other is sampling. Block C already
takes the stronger form of that rule, running in a second feed because Mark all read is scope-wide.
Overlapping is an option for the implementer, never an assumption for the timings entry.

**⚠ AMENDED AGAIN 2026-08-27, AND THIS TIME THE RULE CHANGES RATHER THAN THE NUMBER. NO DWELL COUNT
AND NO RUNTIME IS RECORDED IN PROSE ANYWHERE, INCLUDING ABOVE.** Three consecutive `review-code` rounds
found the same root cause: a measured number written into prose that a later step is told to consume,
gone stale on the next commit. Round 1 found a stale md5 baseline in step 7; round 2 found that the FIX
to that baseline was itself stale in the same round it was written; round 3 found the gate header's
dwell count stale, and the count in this very paragraph with it. **That is a stall under the pipeline's
own definition, so the count is removed rather than corrected a third time**, which would only have
produced a fourth instance.

**The distinction that matters is DERIVABLE versus NOT.** A dwell count and a runtime are derivable:
anyone can run the gate and measure them, and phase 7 is already required to write
`scripts/gate-reader-timings.json` from a measured full-suite run rather than from any number written
down. **The overlap REASONING is not derivable from a run**, which is the whole reason a written record
exists, so that is what both this plan and the gate's header now carry, per block, with no total and no
seconds.

**The three overlap clauses, which is what a later reader actually needs:**

1. **Disjoint ROWS.** One case may ride another's dwell when neither can retire, sweep or restore a row
   the other samples. AC 21's two halves share one dwell this way, one row on screen and one above the
   viewport.
2. **Disjoint SURFACE.** The layout control is global, so a case that switches layout mid-sample
   replaces the list geometry every other case asserts against. Rows being disjoint is not enough.
3. **Disjoint SCOPE.** Both passes iterate `visibleItemsRef.current`, so a case whose feed is not the
   selected scope is out of reach of any pass, however long its rows have been read. This is the
   strongest of the three and it is what lets a case age a stale stamp for free while other cases run.

**A number that must appear anywhere is pinned to the commit it was measured at**, because a commit id
does not rot. The Execution log entries below record counts and runtimes as they stood at each step's
close; they are dated point-in-time evidence, not a current statement, and a later entry supersedes an
earlier one without either being wrong.

**Files touched:** `scripts/gate-retirement.mjs`

### Step 5 — Retirement's scope is the MARK SOURCE, not the mode (AC 22)

A MANUAL `'read'` mark removes the row immediately, in River exactly as in Triage. `mark`'s `apply`
has no mode branch for a manual read, and **this epic adds none**. Retirement applies ONLY to
`'auto'`-source marks, which exist only in River's scroll-past. Recently Read is unaffected.

The check discriminates by SOURCE within River, which is what makes it non-vacuous: assert, under the
name `'a manual mark in River removes the row immediately, with no retirement dwell'`, that a manually
marked River row detaches at mark time while an auto-read row beside it stays dimmed in place. The
existing suite members covering Triage marks stay green.

**Files touched:** `src/app/_frontend/reader.tsx`, `scripts/gate-retirement.mjs`

### Step 6 — Grid retires under its own rule and its own MEASURED compensation (AC 28)

Grid is a pure-CSS responsive grid: no JS column measurement, no bucketing, no virtualizer, cards
sized to their own content. AC 20's exact-height arithmetic is undefined there.

**The rule:** the predicate is identical, but removal is restricted to the longest ELIGIBLE CONTIGUOUS
PREFIX of the list, truncated down to a multiple of the rendered column count (read once per pass from
the container's computed `grid-template-columns`). Everything past the first ineligible card waits,
however long its own dwell has run.

**The prefix restriction is load-bearing, not decorative.** A survivor at index `j` keeps its column
only when the number of removals BEFORE `j` is a multiple of the column count, so removing a
non-contiguous eligible set shifts survivors' columns even when the TOTAL is a clean multiple. And
non-prefix eligible sets arise normally: the auto-read observer fires only on "was intersecting, then
exits", so a fling strands unread cards above the viewport between read ones, and phase 2's leftward
swipe can mark a read card unread in place. With the prefix rule every removal shifts every survivor
by whole rows, no surviving card changes column, and only vertical movement remains.

**Compensation is MEASURED, never assumed**: `scrollTop` is adjusted by the measured change in the
anchor card's document offset, where the anchor is the first card at or below the viewport top.
Measurement is once per pass, never per card per frame.

**Promised, honestly:** the anchor card keeps its viewport position within ±2px, and no surviving card
changes column. **NOT promised, equally honestly:** cards below the anchor may shift by sub-row
amounts when the removed rows' heights differ, exactly because grid rows are content-sized. A
zero-shift guarantee for every card does not exist in a multi-column reflow and this plan does not
claim one.

**The gate case** seeds cards with deliberately unequal summary lengths AND one unread card stranded
between eligible read cards above the viewport, records the anchor card's id and
`getBoundingClientRect().top` before retirement, then asserts:

- `'grid: the anchor card holds its viewport position through retirement'` (id and top, within ±2px);
- the removed count is an exact multiple of the rendered column count;
- removal stopped at the stranded unread card, and nothing after it retired.

This section also carries AC 21's two `'grid: '`-prefixed negative halves.

**The prefix arithmetic itself is already unit-tested by step 2**, in `decideGridRetirement`'s cases 9
to 13, so this step wires that decision to the DOM and the browser case proves integration rather than
arithmetic. Case 13 is the one to keep in view here: a card whose auto mark has not settled terminates
the prefix, exactly as an unread card does.

**Files touched:** `src/app/_frontend/reader.tsx`, `src/app/_frontend/reader/ReaderItemList.tsx`,
`scripts/gate-retirement.mjs`

### Step 7 — Mutation tests and phase close

| # | Mutation | Assertion that MUST go red |
|---|---|---|
| 1 | Remove the list scroll compensation | the fixed-point assertion from step 3 |
| 2 | Drop the above-viewport condition, so the timer alone retires. **TWO edits, both required** (see the note below): `isRetirable`'s `return c.bottom <= view.viewportTop` in `readerRetirement.ts`, AND the candidate loop's `if (measurement.end > viewportTop) break` in `reader.tsx` | `'a read row still on screen does not retire, however long it has been read'` |
| 3 | Drop the dwell condition, so scroll-out alone retires | `'a read row above the viewport does not retire before the dwell elapses'` |
| 4 | Route manual marks through the retirement dwell | `'a manual mark in River removes the row immediately, with no retirement dwell'` |
| 5 | Remove the measured grid compensation while keeping the removal | `'grid: the anchor card holds its viewport position through retirement'` |
| 6 | Clock the dwell from `mark`'s `apply` (the optimistic write) instead of from the settle | `'the dwell restarts when the mark settles, so the row does not retire on release'` |
| 7 | Delete the pass's `openItem` guard, so passes run while the sheet is open | `'the sheet pager still pages after the dwell elapses with the sheet open'` |
| 8 | Stamp the settle unconditionally, dropping the `listGenRef` guard in `autoMarkRead`'s `.then` | `'a row restored by mark-all Undo does not retire'` |

**A RULE ENFORCED AT TWO SITES MUST BE MUTATED AT BOTH, or the mutant is inert and the run is a lie.**
Added 2026-08-26 after step 4 measured it. A single-site mutant of a two-site rule produces a GREEN
run, and green here reads as "the assertion is vacuous", which sends the next person to fix a working
assertion. That is the inverse of what this table exists to catch and it is the worse direction,
because a red run gets investigated and a green one gets believed. Before recording any row's result,
check whether its rule is also enforced at the call site, and apply the edit at every site that
enforces it.

**Mutation 2 is the only row of that shape among the rows whose code has shipped**, checked against the
tree at step 4's close, row by row:

- **2** is two-site. The position rule is duplicated because the call-site loop uses it as its SCAN
  TERMINATION: it walks rows in order and breaks at the first one not fully above the top, so the
  geometry is both the rule and the loop's exit. Mutating only the pure module leaves a call site that
  never puts an on-screen row into the candidate list, so nothing changes.
- **3** is single-site, and the asymmetry has a cause rather than being an oversight. The dwell is
  tested only in `isRetirable`; the call-site loop judges nothing about time, it reads `settledAt` and
  `readAt` and passes them straight through. There is no ordering in the dwell for a loop to exploit
  the way it exploits position, so no dwell test could live there.
- **1** is single-site: the compensation is `runRetirementPass`'s business and the pure module has none.
- **6** is single-site, and either site works on its own: stamp at apply time in `autoMarkRead`, or
  clock `isRetirable` off `readAt`. Pick one and say which.
- **7** is single-site: the guard is `if (openItemRef.current) return`, the first line of
  `runRetirementPass`. Neither trigger carries a second copy.
- **8** is single-site, with the trap already noted below: the site is the guard, not the sweep clear.
- **4 and 5** target steps 5 and 6, which were not closed when this note was written. Apply the same
  check to them as they land rather than inheriting this conclusion.

**Mutation 3's blast radius is WIDE, and that is expected.** Step 4 measured it: exit 1 with 13
failures, of which the named row is one. The other 12 are collateral, because dropping the dwell drains
the list so fast that step 4's on-screen row is never auto-marked at all. This table requires the NAMED
assertion to go red and says nothing about the others; a wide red is not evidence that the mutation was
applied wrongly, and a mutation should not be narrowed to tidy its blast radius. What would be evidence
of a problem is the opposite: the named assertion green, or the orthogonal pin red.

Mutations 6, 7 and 8 come from the 2026-08-26 clarifications and the review round that followed them.
They guard this phase's MECHANISM rather than an acceptance criterion of their own; they own no AC and
appear in no traceability row. Mutation 6 also reds the two other step 3(a) assertions, and mutation 7
also reds step 3(b)'s post-close assertion; the row names the one that MUST go red, since it is the one
that cannot pass by accident. **Mutation 6's named assertion lives on block A's row m3**, the row held
and released 20 seconds in, and only there: run against m2, the row held for the whole window, the
mutant stays green, because m2 has timed out and rolled back by then and `readAt` gates candidacy on
every build. Step 3(a) carries the full reason. **Mutation 8 must target the GUARD, not the sweep
clear.** Deleting only
`markAllInScope`'s stamp clear leaves the assertion green, because the guard alone is what refuses the
stamp; mutating that instead records a red run that never happened. The green is not a defect in the
assertion, it is the sweep clear being a bound rather than a fix, exactly as step 2 states.

Copy the file aside before each negative control; never revert with `git checkout`.

**Verification:** eight recorded red runs; then `pnpm test`, `pnpm typecheck`,
`node scripts/gate-module-boundary.mjs`, `pnpm build`, and the new retirement gate,
`gate-keyboard.mjs`, `gate-mode.mjs`, `gate-grid.mjs`, `gate-density.mjs`, `gate-swipe-feedback.mjs`
all green.

`gate-swipe-feedback.mjs` is on the list because its read-row cases reach a River auto-read row that
retirement can now remove out from under them.

`gate-module-boundary.mjs` and `pnpm build` are on the list because CI runs both unconditionally and
this phase ADDS files under `src/app/_frontend/`: `readerRetirement.ts` and its test. A phase that
adds or moves a file there runs both before pushing, whatever the phase's own gate list would
otherwise be. The module-boundary gate is the one that answers whether the new file was filed
somewhere CI accepts, and it is browserless, database-free and fast.

**Files touched:** none

## Traceability

| AC | Step whose gate proves it |
|---|---|
| 20 | Step 3, with mutation 1 in step 7 |
| 21 | Step 4 (both halves, list and grid), with mutations 2 and 3 in step 7 |
| 22 | Step 5, with mutation 4 in step 7 |
| 28 | Step 6, with mutation 5 in step 7 |

This table is unchanged by the 2026-08-26 clarifications and by the review round that followed them,
and deliberately. Neither decision owns an AC: the settle rule fixes the origin of AC 20's dwell clock
and the sheet pause bounds when AC 20's same-update compensation may fire, so both are proved inside
AC 20's own step, by step 2's unit cases and step 3's assertions, with mutations 6, 7 and 8 behind
them. Mutation 8's `markAllInScope` guard belongs to the same AC 20 predicate: it decides when a stamp
exists at all, which is one third of that predicate.

## Risks

**A 30-second dwell makes every iteration expensive and every flake ambiguous.** A gate that takes a
minute of wall clock to tell you whether a change worked invites guessing. Mitigation: build the
predicate as a pure function first and unit-test it against synthetic clock and offset values (the
settle stamps, per clarification 1, not `readAt`), so the browser gate is proving integration rather
than arithmetic; step 2 carries that as a step with its own gate. If the gate goes flaky, repeat ONE
gate five times before spending a suite run; run 1 passing and the rest failing means setup order, not
the product.

**Retirement removing a row a neighbouring gate is standing on.** `gate-swipe-feedback.mjs` and
`gate-keyboard.mjs` both produce River auto-read rows and then interact with them, within seconds. The
30-second dwell is what keeps them safe, and it is the reason AC 16's assertion samples "within
seconds". Any change that shortens the dwell breaks gates far from this phase.

**The grid prefix rule is easy to implement as "remove all eligible, count is a multiple".** That
passes a naive gate and shifts survivors' columns in exactly the stranded-card case the fixture seeds.
The "removal stopped at the stranded unread card" assertion is what discriminates; without it,
mutation 5 is the only real check in the grid section.

**Grid is not virtualized and this phase gives it a per-pass DOM measurement.** Keep it once per pass,
never per card per frame, and keep the pass off the scroll frame path beyond the range-change check
itself.

**The dwell and `MUTATION_TIMEOUT_MS` are the same 30 000 ms, and a `readAt` clock starts them
together.** Clarification 1 removes the collision by clocking from the settle, but the fix has a
maintenance edge of its own: the settle stamp is a SECOND piece of per-item read state beside `readAt`,
and the two can disagree. The rules that keep them honest are small and scattered, which is the risk:
the `'unread' | 'undo'` branch of `mark`'s `apply` deletes the stamp beside the
`pendingSheetRemovalRef` delete it already does; `markAllInScope` deletes the swept ids' stamps beside
its `listGenRef.current += 1`; the pass deletes what it retires; and `autoMarkRead`'s `.then` refuses
to stamp at all when `listGenRef` has moved. Miss the first and a row marked unread, then auto-read
again, retires on the clock of its previous read. Miss the last and the mark-all Undo race in step 2
retires a row the server reports unread. Step 2's unit case 7 catches the arithmetic half of the
first; mutation 8 catches the last; nothing catches a missing delete except reading the branch.

**The generation guard is deliberately conservative, and its false negatives are silent.** Any
`listGenRef` bump between an auto mark and its settle refuses that stamp, and the ref is bumped by
`loadUnread`, by `markAllInScope` and by the sheet-removal flush effect. A refresh or a scope change
landing mid-flight therefore costs the row its retirement for the session. That is the right way to
fail: the row stays dimmed in place, which is AC 16's behaviour before this phase existed, and after a
`loadUnread` a settled row is usually gone from the refetched list anyway. The bumps are all
user-driven, not periodic; the new-items probe surfaces an affordance rather than reloading, so
ordinary reading inside one scope leaves the generation still.

**The stamp map has one path that orphans entries, and this phase accepts it with a bound.** The
deletes cover unread/undo, mark-all's sweep and retirement itself, but a row leaving `visibleItems`
through any other bulk `setItems` replacement (a scope change, a refresh, an OPML import tick) leaves
its stamp behind for the rest of the session. `optimisticMutation.ts` documents this exact shape for
its own registry, in the comment on `size()`: "an ORPHANED entry has no behavioral signature at all"
and "a reading session marks thousands of items, so an entry that outlives its chain is an unbounded
map". The stance here: **accepted**, because the shape differs where it matters. An orphaned stamp is
one number keyed by an id the reader has already auto-read, so the map is bounded by the auto-reads in
one mount rather than by the marks in a session; it holds no promise, wedges no queue and cannot be
read by anything (the predicate only ever asks about rows that are IN the list); and it dies with the
mount. If a later phase gives the reader a long-lived list, revisit this line before that phase ships,
because the bound is the mount and nothing else.

**The sheet pause is invisible to every unit test.** It is a call-site condition, so `pnpm test` stays
green with the guard deleted and the failure only appears as a dead pager and a jumped anchor in the
browser. Treat step 3(b)'s three assertions as the sole proof, and run mutation 7 rather than
reasoning that the guard is obviously there.

**Retirement changes `visibleItems.length`, which re-creates the auto-read observer.** The
`IntersectionObserver` effect in `reader.tsx` lists `visibleItems.length` in its dependency array and
clears `wasVisibleRef` on every re-creation, deliberately, so a re-mounted row already above the
viewport cannot satisfy "was visible, then exited" and auto-mark something the reader never passed.
Every retirement pass therefore resets that map. Re-observation re-establishes `true` for rows that are
actually intersecting, so the intended behavior holds, but any change to the pass that makes it fire
more often is also a change to how often River's auto-mark loses its memory. `gate-keyboard.mjs`'s
river assertion is the one that would notice.

## Verification checklist

- [ ] `READ_RETIRE_DWELL_MS` is exported from `reader/shared.ts`, the gate parses it out of that file rather than restating `30000`, and the parse FAILS the gate on no declaration or more than one
- [ ] `decideListRetirement` and `decideGridRetirement` live in `src/app/_frontend/readerRetirement.ts`, OUTSIDE `reader/`, and `pnpm test` runs all thirteen named cases green
- [ ] An auto-read row retires only when its mark has SETTLED, AND the dwell has elapsed since that settle, AND it is fully above the viewport (three conditions over a row that carries a `readAt`, in `isRetirable`'s order)
- [ ] The dwell is measured from the mark's SETTLE, never from the optimistic write
- [ ] A row whose auto mark is still in flight does not retire, however long the dwell has run
- [ ] A row whose auto mark failed never retires
- [ ] The settle case uses THREE rows (failed, held throughout, held and released INSIDE the client's own 30 000 ms timeout), because one held row times out before the sample and disarms mutation 6
- [ ] The stamp write is REFUSED when `listGenRef` moved between the auto mark and its settle
- [ ] A row restored by mark-all Undo does not retire, and `markAllInScope` clears the swept ids' stamps
- [ ] No retirement pass runs while the article sheet is open, and the pager still pages both ways
- [ ] Exactly one pass runs after the sheet closes, requested from a NESTED `requestAnimationFrame` inside the restore's own callback, and the anchor holds ACROSS THE CLOSE, measured from a baseline re-sampled after the pager rather than from a pre-open one
- [ ] The element at a fixed viewport point is the same item before and after a list retirement
- [ ] The list scroll offset moved by exactly the retired rows' height
- [ ] A visible read row does not retire, sampled AFTER the dwell elapsed
- [ ] An above-viewport read row does not retire before the dwell elapses
- [ ] Both negative halves also assert in grid, `'grid: '`-prefixed
- [ ] A manual mark in River removes its row immediately, while an auto-read row beside it stays
- [ ] Grid removes only a contiguous prefix, a multiple of the rendered column count, stopping at the stranded unread card
- [ ] The grid anchor card holds its viewport position within ±2px and no survivor changes column
- [ ] A retired selected row hands the selection to the next remaining item
- [ ] `gate-keyboard.mjs` is GREEN and its eight index-keyed assertions are UNCHANGED (`git diff` shows no edit to them)
- [ ] `gate-mode.mjs`, `gate-grid.mjs`, `gate-density.mjs`, `gate-swipe-feedback.mjs` green
- [ ] `node scripts/gate-module-boundary.mjs` and `pnpm build` green, because this phase adds files under `src/app/_frontend/`
- [ ] All eight mutation tests performed, each with its red run recorded in the execution log
- [ ] Mutation 2 applied at BOTH of its sites, and every other row checked for the same two-site shape before its result was recorded
- [ ] Every commit subject on this phase opens with an RVBD key and mentions no assistant

## Execution log

### Step 1 — 2026-08-26 — the phase 5 river baseline, recorded BEFORE any retirement code

Session duty, no subagent and no pin: step 1 declares `Files touched: none`, so there is nothing to
author and nothing to check a write scope against.

Run against the unmodified build at `6a38b43`, on the detached dev server on port 3000:

```
$ BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 node scripts/gate-keyboard.mjs; echo $?
...
ok: river: scrolling past rows auto-marks them read but moves neither the selection nor the rows
...
gate-keyboard: all assertions passed
0
```

83 `ok:` lines, 0 failures, exit 0. The named assertion is line 17 of the run's output and it is green.
That is the baseline this phase must not move, and it is recorded before the change rather than after.

### Step 2 — 2026-08-26 — the constant, the pure module, and the settled indicator

Pinned implementer, `model: "opus"`, agent id `a19ba725303d967d2`. Not a re-spawn.

**Write-scope check, run by the session before the gate.** `git status --short` after the return shows
exactly the four declared files and nothing else under `src/`:

```
 M src/app/_frontend/reader.tsx
 M src/app/_frontend/reader/shared.ts
?? src/app/_frontend/readerRetirement.test.ts
?? src/app/_frontend/readerRetirement.ts
```

`git diff --stat -- src/` reports 85 insertions and 1 deletion across the two tracked files. The two
dirty files under `docs/` are the session's own review-plan output and are outside this step.

**Gate, run by the session:**

```
$ pnpm test; echo $?
 Test Files  74 passed (74)
      Tests  1140 passed (1140)
0

$ pnpm typecheck; echo $?
> tsc --noEmit
0
```

74 files and 1140 tests, from 73 and 1127 at phase 5's close: one new file and thirteen new cases, and
nothing else moved. All thirteen cases named in step 2's verification block are present, numbered in
their titles and in the plan's order, verified by reading the `it(` lines out of
`readerRetirement.test.ts`.

**Two negative controls the implementer ran unprompted**, each against a `.bak` copy and restored from
it rather than with `git checkout`: dropping the `settledAt === null` clause reds cases 6 and 13 while
11 still passes, and replacing the contiguous prefix with "filter all eligible, then truncate" reds
cases 9, 12 and 13 while 10 still passes. Recorded because they are evidence the thirteen do not pass
on a function that returns `[]`; they are NOT a substitute for step 7's mutation table, which is run
separately and against the wired product.

**One judgment the implementer took rather than escalating**, recorded here because the plan did not
specify it: `viewportTop`, `now` and `dwellMs` travel as one `RetirementView` object rather than
positionally, unlike `decideSelectionAdvance` and `decideExit`, whose arguments are distinguishable by
type. Three adjacent `number` parameters are not, and a call site swapping `now` and `dwellMs` would
typecheck and then retire everything or nothing. The reasoning is in the type's docblock.

### Step 3 — 2026-08-26 — the list pass, its compensation, and `scripts/gate-retirement.mjs`

Pinned implementer, `model: "opus"`, agent id `ac3fe51b9489d4e72`. Not a re-spawn.

**Write-scope check, run by the session before the gates.** Step 3's declared set is
`src/app/_frontend/reader.tsx` plus one new gate under `scripts/`. `git status --short` shows exactly
`M src/app/_frontend/reader.tsx` and `?? scripts/gate-retirement.mjs` from this step; the remaining
entries are step 2's files and the session's own `docs/` work.
`git diff --stat -- scripts/gate-keyboard.mjs` is empty, so **the eight index-keyed assertions are
provably unedited**, which the Verification checklist requires by `git diff` rather than by assertion.

**Gates, all run by the session:**

```
$ BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 node scripts/gate-retirement.mjs; echo $?
gate-retirement: all assertions passed
0                                        30 ok, 0 FAIL

$ BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 node scripts/gate-keyboard.mjs; echo $?
gate-keyboard: all assertions passed
0                                        83 ok, 0 FAIL

$ pnpm test; echo $?
 Test Files  74 passed (74)
      Tests  1140 passed (1140)
0

$ pnpm typecheck; echo $?
0

$ node scripts/gate-module-boundary.mjs; echo $?
gate-module-boundary: PASS
0
```

`gate-retirement.mjs` was run TWICE, back to back, both 30 ok / 0 FAIL / exit 0. A gate carrying three
real dwells and route interception is the shape this lane's flake rule exists for, so a single green
run was not accepted as evidence of determinism. `gate-keyboard.mjs` holds at the phase 5 baseline of
83, and the AC 16 assertion
`'river: scrolling past rows auto-marks them read but moves neither the selection nor the rows'` is
green at the same output line, 17, as in the step 1 baseline.

**Four mutation runs the implementer performed unprompted**, each against a `.bak` copy and restored
from it, never `git checkout`. These are recorded here as evidence, and step 7 re-runs the full table
against the finished phase rather than inheriting them:

| Mutation | Result |
|---|---|
| 1, drop the scroll compensation | RED on both step 3 assertions; the offset moved 0px where 312px was expected |
| 6, clock the dwell from `apply` | RED on `'the dwell restarts when the mark settles, so the row does not retire on release'` |
| 7, delete the `openItem` guard | RED on `'the sheet pager still pages after the dwell elapses with the sheet open'`, the open article's id never changing, plus the other two 3(b) assertions |
| 8, drop the `listGenRef` guard on the stamp | RED on `'a row restored by mark-all Undo does not retire'` |

**Mutation 8 first PASSED on the mutant, and the cause is a finding in its own right.** Switching feeds
does NOT remount the scroll container, so the new scope inherits the old scope's `scrollTop`, its head
rows render already above the fold, they never intersect, and they can therefore never satisfy the
auto-read observer's "was intersecting, then exited". Their auto marks never fire, so block C was
asserting against a plain unread row and would have passed on any build. The fix is a `resetFirst`
option on the gate's scroll helper, and the vacuity is now caught by three preconditions rather than by
reasoning: the race row's OWN mark id was seen by the interception (not a request count), the row is
geometrically above the visible top (`bottom <= 0`), and it is dimmed at `0.6`. This is the
preservation-assertion trap from the phase 5 handoff, found by mutation rather than by reading, for the
second phase running.

**Three plan defects this step surfaced, routed to the plan's pinned author rather than patched here**,
since a phase file is a plan body and the session authors none. They are listed in the Review log entry
below and the amended text is what step 7 runs against.

### Step 4 — 2026-08-26 — AC 21's two negative halves, in the list layout

Pinned implementer, `model: "opus"`, agent id `aee6c086c273b56ea`. Not a re-spawn.

**Write-scope check.** Step 4 declares `scripts/gate-retirement.mjs` alone. `git status --short` after
the return is byte-identical to the state step 3 left, with no new or newly-modified path. The gate is
now 974 lines and carries block D.

**Gate, run by the session:**

```
$ BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 node scripts/gate-retirement.mjs; echo $?
ok: a read row above the viewport does not retire before the dwell elapses
ok: a read row still on screen does not retire, however long it has been read (40s read, content opacity 0.6)
gate-retirement: all assertions passed
0                                        39 ok, 0 FAIL
```

The implementer ran it three times back to back, all 39 ok / 0 FAIL, and measured the whole gate at
**188 seconds**. `gate-keyboard.mjs` re-ran at 83 ok / 0 FAIL and is not in this step's write scope.

**A third fixture feed was added, and the reason is a real vacuity risk rather than tidiness.** AC 21
is about rows that STAY, and both existing feeds have head rows whose read state the earlier blocks
deliberately damaged: the main feed carries block A's failed and held marks, and the race feed's
mark-all Undo leaves rows dimmed-but-unread that the auto-read observer will never mark again, which is
the KNOWN GAP step 2 records. Either would have made half (a) assert against a row that was never a
genuine candidate.

**The sampling geometry is deliberate and it closes a second vacuity.** The scroll-back offset is 350,
not a multiple of the 104px row height. After the three above-viewport rows retire, the compensation
leaves `scrollTop` at 38 rather than 0, and `runRetirementPass` returns immediately when
`scrollTop <= 0`. A steady state at 0 would let half (a)'s row survive because nothing evaluated it
rather than because the rule kept it.

**Both halves carry an orthogonal pin, each on a row the other half does not sample:** half (b)'s pin
is `nD0` being GONE after the dwell, which reds if no pass ever runs and stays green under mutation 3;
half (a)'s pin is `nD1` and `nD2` retiring in that same pass, which reds if retirement never fires and
stays green under mutation 2. Each half also pins its own row's mark id in `markedIdsSeen`, which is
the network axis rather than the DOM one. The geometry and dim pins are labelled in the comments as
sharing a failure mode with the assertion they guard, because a retired row is in no snapshot to be
measured, so the orthogonal pin is named explicitly and cannot be mistaken by a later edit.

**Mutations 2 and 3, run by the implementer**, each against a `.bak` copy restored with `cp` and
verified with `md5 -q` on both files before and after, never `git checkout`:

- **Mutation 2**, drop the above-viewport condition: exit 1, 2 failures, the named one being
  `FAIL: a read row still on screen does not retire, however long it has been read`. Half (b), both of
  its pins and half (a)'s orthogonal pin all stayed green, and blocks A, B and C stayed green.
- **Mutation 3**, drop the dwell condition: exit 1, 13 failures, including
  `FAIL: a read row above the viewport does not retire before the dwell elapses`. Half (b)'s orthogonal
  pin stayed green, since `nD0` retires sooner rather than later, which is the discrimination it exists
  to show. The other 12 are collateral: the list drains so fast that half (a)'s row is never auto-marked
  at all.

**⚠ MUTATION 2 IS A TWO-FILE MUTATION and step 7's table describes it as one change.** Mutating only
`isRetirable`'s `return c.bottom <= view.viewportTop` in `readerRetirement.ts` does NOTHING, because the
call-site loop in `reader.tsx` breaks at `measurement.end > viewportTop` and never puts an on-screen row
in the candidate list. An implementer who mutates one file records a GREEN run and concludes the
assertion is vacuous when it is not. Routed to the plan's author.

**Dwell count is now FOUR**, one per block: A, B, C and D. The implementer took step 4's permitted
overlap for AC 21's two halves, on the stated condition: they sample disjoint rows, `nD4` on screen and
`nD0` above the viewport, and neither half retires, sweeps or restores the other's row. The gate's
header comment records the count and the disjointness condition beside it, so phase 7's timings entry
carries the reason and not only the number.

### Step 5 — 2026-08-26 — AC 22, retirement's scope is the mark source

Pinned implementer, `model: "opus"`, agent id `abca396095d287daa`. Not a re-spawn.

**`reader.tsx` did NOT change, and that is the correct outcome rather than a shortfall.** Step 5's own
prose predicted it: `mark`'s `apply` has no mode branch for a manual read, its
`action === 'read' && source === 'manual'` final `else` calls `setItems((prev) => prev.filter(...))`
synchronously in both modes, and retirement's scope is already the mark source because
`runRetirementPass` reads `autoReadSettledAtRef`, which is written in exactly one place,
`autoMarkRead`'s `.then`. AC 22 was already true of the shipped code, so the honest deliverable is the
gate assertion and an unchanged source file. No edit was invented to justify the declared scope.

**Write-scope check.** `git diff --stat -- src/app/_frontend/reader.tsx` reports 283 insertions and 3
deletions, identical to the figure recorded at step 3's close, so the file is provably untouched by
this step. The only path written is `scripts/gate-retirement.mjs`, now 1124 lines. **Step 5's declared
`Files touched:` therefore over-declares `reader.tsx`**; routed to the plan's author.

**Gate, run by the session:**

```
$ BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 node scripts/gate-retirement.mjs; echo $?
ok: a manual mark in River removes the row immediately, with no retirement dwell
    (gone after 502ms of a 30000ms dwell; the auto-read row beside it stays at opacity 0.6, moved 0px)
gate-retirement: all assertions passed
0                                        47 ok, 0 FAIL
```

The implementer ran it three further times, all 47 ok / 0 FAIL, and measured the gate at 192 seconds,
up from 188 at step 4 because of the fourth fixture feed. `gate-keyboard.mjs` stays at 83 ok / 0 FAIL,
`pnpm test` at 74 files and 1140 tests, `pnpm typecheck` clean.

**A fourth fixture feed was added, and again for a vacuity reason.** Every row block D scrolled past
carries a dwell that elapsed minutes earlier, so continuing down that list would retire those rows the
moment they cleared the top and move `scrollTop` by the compensation UNDER block E's own sample. A
pristine feed gives an auto row whose dwell has barely started, which is what this case needs.

**Seven pins, three orthogonal, one on the network axis.** The auto row's OWN mark id in
`markedIdsSeen` rather than a request count, plus `isAbove` and dim `0.6` showing both halves of the
predicate hold for it, plus the mirror on the manual row: it was NOT in `markedIdsSeen` and rendered at
opacity 1 before the click, so its removal is attributable to the hand mark and nothing else, and its
id IS in `markedIdsSeen` after. `eABoxAfter` is rejected when null rather than compared against another
null, which is this lane's two-nulls trap.

**Mutation 4, run by the implementer**, replacing the manual list-row branch's
`advanceSelectionPastRemoved` and `setItems` filter with
`autoReadSettledAtRef.current.set(itemId, Date.now())`, which is literally "route manual marks through
the retirement dwell":

```
EXIT=1     46 ok, 1 FAIL
FAIL: a manual mark in River removes the row immediately, with no retirement dwell
```

Exactly one red and it is the named assertion. Every block A to D assertion and every block E
precondition stayed green, so the red is the discrimination itself rather than collateral. **Mutation 4
is a ONE-file mutation, checked rather than assumed** against step 4's two-site finding: `isRetirable`
needs no edit because the mutant's effect is visible at mark time, and the hand-marked row is on screen
so the candidate loop's `measurement.end > viewportTop` break never reaches it.

**Dwell count is still FOUR. Block E spends none**, because its whole claim is that a manual read
removes its row without waiting for one, and the auto row it contrasts against is sampled INSIDE its
own dwell rather than across one.

**⚠ AN ENVIRONMENT TRAP THAT PRODUCED 16 FALSE FAILURES, recorded because step 7 runs this gate at
least eight more times.** The implementer's first run reported 16 failures. The cause was a Vite dev
ERROR OVERLAY left up by a failed route-loader fetch, a `TypeError: Failed to fetch` in `reader.tsx`'s
loader visible in the detached server's log. The overlay intercepts pointer events, so the
River, list and comfortable clicks and the first `selectFeed` all timed out, and the run proceeded
against the unscoped global river. **The gate behaved correctly**: those clicks go through `bounded()`,
so it reported named failures rather than passing quietly, which is the crash-instead-of-report
discipline working as intended. Three subsequent runs were clean with no change to the gate. **A
16-failure run on this gate is to be diagnosed as an overlay before it is diagnosed as a regression.**
No hard bail on an unscoped run was added, since that is beyond step 5's scope and the gate already
fails loudly.

### Step 6 — 2026-08-26 — AC 28, the grid prefix rule and its measured compensation

Pinned implementer, `model: "opus"`, agent id `a20676f01d5940a50`. Not a re-spawn.

**Write-scope check.** All three declared files were written, and `git diff --stat` reports
`reader.tsx` 429 changed, `ReaderItemList.tsx` 17 changed, `shared.ts` 18 added, with
`scripts/gate-retirement.mjs` now 1561 lines and 69 assertions.
`git diff --stat -- scripts/gate-keyboard.mjs` is empty, so the eight index-keyed assertions remain
provably unedited across all six steps.

**Gates, all run by the session:**

```
$ node scripts/gate-retirement.mjs      69 ok, 0 FAIL, exit 0
$ node scripts/gate-keyboard.mjs        83 ok, 0 FAIL, exit 0
$ node scripts/gate-grid.mjs            15 ok, 0 FAIL, exit 0
$ node scripts/gate-density.mjs         15 ok, 0 FAIL, exit 0
$ node scripts/gate-mode.mjs            19 ok, 0 FAIL, exit 0
$ node scripts/gate-demo-reading.mjs    84 ok, 0 FAIL, exit 0
$ node scripts/gate-swipe-feedback.mjs 136 ok, 0 FAIL, exit 0
$ pnpm test                             74 files, 1140 tests, exit 0
$ pnpm typecheck                        exit 0
$ node scripts/gate-module-boundary.mjs PASS, exit 0
$ pnpm build                            exit 0
```

The two demo gates and `gate-swipe-feedback.mjs` were run because `ReaderItemList.tsx` is shared with
`/demo`; none of them is on this step's own list, and all three are green.

**⚠ THE FINDING OF THIS PHASE: Chromium's scroll anchoring was doing the compensation's job, and it
masked mutation 5 completely.** Mutation 5 first ran GREEN at 68 ok / exit 0. Rather than concluding
the assertion was vacuous, the implementer measured: a standalone Playwright probe showed Chromium
moving a 3-column scroller's `scrollTop` from 400 to 244 with no script writing it, holding the anchor
exactly, and moving the anchor 156px once `overflow-anchor: none` was set.

**That is a PRODUCT defect, not only a gate defect. WebKit implements no scroll anchoring at all**, so
AC 28's promise that the anchor card holds its viewport position was being kept by Chrome and broken by
a full grid row on every iPhone, and no gate in this repo could have seen it. The fix is
`overflowAnchor: 'none'` on the grid container in `ReaderItemList.tsx`, which makes the app's own
measured compensation the only mechanism on every engine. **This is the one edit to that shared
component**, it is a single style property, and the query-from-`reader.tsx` route the review advisory
preferred is genuinely insufficient here: the property must be in effect at layout time on an element
`reader.tsx` does not render. The gate now asserts `overflow-anchor: none` as a precondition, with the
measurement in the comment, so a later edit cannot silently disarm mutation 5 again.

**The anchor choice is not arbitrary.** The anchor is the card the prefix scan stops on, so it costs no
extra measurement and is provably a survivor. Its offset below the visible top is recorded before the
flush and `scrollTop` is set from its re-measured document offset after, which composes correctly with
a browser that clamps `scrollTop` on a shrinking scroller. The column count is read once per pass from
the container's computed `grid-template-columns`, NOT from `GRID_TEMPLATE`, which is `auto-fill` and
cannot answer. The AC 13 selection handoff was extracted to a shared `retirementSelectionHandoff` used
by both passes.

**Mutation runs, both against `cp` copies in the scratchpad, restored and `md5 -q` verified, never
`git checkout`:**

- **Mutation 5**, remove the measured grid compensation and keep the removal, re-run after the
  `overflow-anchor` fix: exit 1, exactly 1 FAIL,
  `FAIL: grid: the anchor card holds its viewport position through retirement (14px -> -174px, tolerance 2px)`.
  Single-site, checked against step 4's two-site rule rather than assumed: the compensation is the
  pass's business and `readerRetirement.ts` holds none, the same shape as mutation 1.
- **The naive-implementation check** the Risks section names, replacing the contiguous prefix with
  "filter all eligible, then truncate to a multiple": exit 1, 3 FAILs, including the discriminating
  `grid: removal stopped at the stranded unread card and nothing after it retired`, plus the
  truncate-DOWN assertion and `grid: no surviving card changes column through retirement`, where 1 of
  21 survivors moved. The multiple assertion stayed green at 6 retired over 3 columns and the anchor
  assertion stayed green, exactly as the plan predicts.

**Two fixture defects the first run caught, both now regression-covered by their own preconditions.**
The unequal-height tier ran the wrong way: the reader renders newest first, so the item created last is
card 0, and a tier growing with the creation index put the longest cards at the top where they all
clamp to three lines and come out identical, rows 0 and 1 both 244px. Reversed they are 172px and
221px, and the `UNEQUAL height` precondition is what caught it and what keeps it caught. Separately,
`slice(COLS + 1, …)` included the stranded card itself in "every card AFTER the stranded one is read",
which cannot hold on a correct build; fixed to `COLS + 2`.

**Dwell count is now FIVE**, blocks A, B, C, D and F, with block E still spending none. Measured
runtime **241 seconds**, up from 192 at step 5's close. **Block F could not take step 4's permitted
overlap**, and the reason refines that rule: it is the only block in the grid, and the layout control
is global, so switching to it mid-sample would replace the very list geometry blocks D and E assert
against. The overlap needs a disjoint SURFACE, not merely disjoint rows. That reasoning is recorded in
the gate's header for phase 7's timings entry.

### Step 7 — 2026-08-26 — the eight mutations, run by the session against the FINISHED build

`Files touched: none`, so no subagent and no pin. Running a mutation is a gate, and running gates is a
session duty. **The earlier red runs recorded under steps 3 to 6 were taken against earlier builds and
are NOT inherited.** The gate was 30 assertions when step 3 measured mutations 1, 6, 7 and 8 and is 69
now, and `reader.tsx` has gained a whole grid pass since. This step re-runs the entire table against
the finished phase.

**Method, and the anchoring discipline is part of it.** Each mutation is applied by a script using an
exact MULTI-LINE anchor, never an indented single line another line could contain, because this lane
once tested an inverse mutant that way and it looked plausible. The script requires each anchor to
match **exactly once** and aborts otherwise. Every mutation was DRY-RUN first, applied and reverted
with no gate, and both files were confirmed to return to their original checksums before a single real
run started. Both source files were also copied to a scratchpad outside the repo; nothing used
`git checkout`, because the tree carried six steps of uncommitted work.

**⚠ THIS PARAGRAPH RECORDED A PAIR OF md5 HASHES AND WAS WRONG IN TWO CONSECUTIVE REVIEW ROUNDS. THE
CERTIFICATE IS NOW A COMMIT, NOT A HASH, AND THAT IS A DESIGN DECISION RATHER THAN A THIRD CORRECTION.**

The history is the argument for the change. Round 1 of `review-code` found that the recorded
`readerRetirement.ts` hash resolved to nothing, because a comment-only edit landed after the battery
ran. The correction asserted that the `reader.tsx` half still resolved. Round 2 measured that half and
found it false too, because the round 1 FIX commit had changed `reader.tsx` in the same round the
sentence was written. **A hash pinned in prose goes stale on the next commit touching its file, and a
review round is exactly when such a commit happens**, so the record was structurally guaranteed to
rot faster than anyone could maintain it. A commit id does not have that property.

**What the battery ran against, stated so it can be re-derived rather than trusted:**

- `reader.tsx` as committed at **`034f761`**, unchanged through `07499f6`.
- `readerRetirement.ts` as committed at **`5d04981`**, except for one comment hunk: the battery ran
  before an edit that removed a fabricated attribution from the module's header, so the battery's copy
  differs from `5d04981`'s by five comment lines replaced by six, with no executable line changed.
  `readerRetirement.ts` is touched by exactly one commit on this branch, so `5d04981` is the whole of
  its history.

Every one of the nine runs below ended with both files verified byte-identical to the state they
started in, by `md5 -q` compared before and after each run. That check was real and it did its job;
what failed was writing its output into prose as a durable claim.

**`bd9bf19` then changed `reader.tsx` by 50 lines, in `mark`'s `apply` and in `autoMarkRead`.** Those
are the two functions mutations 6 and 8 target. **So mutations 6 and 8 are re-run against the shipped
build in step 8 below**, rather than left resting on an argument that the battery's conclusions
survive the change. They probably do survive it, by reading; that is exactly the kind of reasoning
this phase has twice found to be wrong about its own mutants.

| # | Mutant | Gate | Named assertion |
|---|---|---|---|
| 1 | list compensation removed | exit 1, 64 ok / 5 FAIL | **RED**: `AC 20: the item at a fixed viewport point is the SAME one before and after retirement` |
| 2 | above-viewport condition dropped, BOTH sites | exit 1, 67 ok / 2 FAIL | **RED**: `a read row still on screen does not retire, however long it has been read` |
| 3 | dwell condition dropped | exit 1, 49 ok / 20 FAIL | **RED**: `a read row above the viewport does not retire before the dwell elapses` |
| 4 | manual marks routed through the dwell | exit 1, 68 ok / 1 FAIL | **RED**: `a manual mark in River removes the row immediately, with no retirement dwell` |
| 5 | measured grid compensation removed | exit 1, 68 ok / 1 FAIL | **RED**: `grid: the anchor card holds its viewport position through retirement` |
| 6 | dwell clocked from the optimistic write | exit 1, 65 ok / 4 FAIL | **RED**: `the dwell restarts when the mark settles, so the row does not retire on release` |
| 7 | the pass's `openItem` guard deleted | exit 1, 65 ok / 4 FAIL | **RED**: `the sheet pager still pages after the dwell elapses with the sheet open` |
| 8 | `listGenRef` guard on the stamp dropped | exit 1, 68 ok / 1 FAIL | **RED**: `a row restored by mark-all Undo does not retire` |

Every mutant typechecked at exit 0, so each red is a behavioural failure and not a build break wearing
a Vite overlay, which is the confusion step 5's entry warns about.

**⚠ MUTATION 6 RAN GREEN ON ITS FIRST ATTEMPT, AND THE MUTANT WAS THE DEFECT, NOT THE ASSERTION.** The
first form added an issue-time `autoReadSettledAtRef.current.set(...)` and LEFT the settle stamp in
place, so the settle simply re-stamped with the later value and the clock was unchanged. The mutant was
inert. **Moving the write is the mutation; adding a second write is not**, and the stamp has to exist
at exactly one site for the mutant to clock from the optimistic write. Corrected by also deleting the
`.then` stamp, verified with `grep -c "autoReadSettledAtRef.current.set" src/app/_frontend/reader.tsx`
returning `1`, and the re-run reds the named assertion.

This is the second time in this phase that a green mutation run was a defect in the mutant rather than
evidence about the assertion, after step 6's `overflow-anchor` finding, and it is exactly the direction
step 7's own note warns is the dangerous one: **a red gets investigated and a green gets believed.**
The note tells the reader to check for a rule enforced at two SITES. This case adds a second shape:
a rule enforced by a single write that a later write overwrites. Both are "the mutant did not change
the behaviour", and neither is visible in the run's output.

Mutation 3's blast radius was 20 failures against the 13 step 4 measured, which is expected and grew
with the gate; the named row is red and the note already says a wide red is not evidence of a problem.
Mutation 2 reds the list half and leaves the `'grid: '` twin green, correctly, because it mutates the
list call site's scan termination and the grid pass carries its own.

**Step 7's verification list, all run by the session on the restored tree:**

```
$ node scripts/gate-retirement.mjs       69 ok, 0 FAIL, exit 0
$ node scripts/gate-keyboard.mjs         83 ok, 0 FAIL, exit 0
$ node scripts/gate-mode.mjs             19 ok, 0 FAIL, exit 0
$ node scripts/gate-grid.mjs             15 ok, 0 FAIL, exit 0
$ node scripts/gate-density.mjs          15 ok, 0 FAIL, exit 0
$ node scripts/gate-swipe-feedback.mjs  136 ok, 0 FAIL, exit 0
$ pnpm test                              74 files, 1140 tests, exit 0
$ pnpm typecheck                         exit 0
$ node scripts/gate-module-boundary.mjs  PASS, exit 0
$ pnpm build                             exit 0
```

### Step 8 — 2026-08-27 — the review-driven re-run, against the SHIPPED build

Not a plan step. This is `review-code`'s loop, recorded here because step 7's own conclusions stopped
being about the shipped build the moment the round 1 fix landed. Round 2 forced it and the plan's
step 7 preamble now points here.

**Why these four and not the other six.** `bd9bf19` changed `reader.tsx` by 50 lines inside `mark`'s
`apply` and `autoMarkRead`, which are exactly the two functions mutations **6** and **8** target, so
their step 7 results describe a build that no longer exists. Mutations **9a** and **9b** are new, and
they exist because the round 1 fix is a TWO-SITE rule whose sites cover different windows: the epoch
guard covers the window BEFORE the settle, the stamp delete covers the window AFTER it. Round 2's
blocking finding was that only the first had any assertion at all. Mutations 1 to 5 and 7 target code
`bd9bf19` did not touch, so step 7's runs stand for them.

Same method as step 7: exact multi-line anchors, each required to match exactly once, all four
dry-run and reverted with checksum verification before any real run. Baseline is the `reader.tsx` blob
at **`bd9bf19`**. **Every run below ended with the file verified back to that blob.** The green run on
the shipped build is 93 ok / 0 FAIL / exit 0.

**`7dfb26c`, the `origin/main` merge, has since changed `reader.tsx` again, and this battery is NOT
re-run for it.** That is a judgment rather than an oversight, and it is checked rather than assumed.
The check, exactly as it must be run:

```
git diff bd9bf19..HEAD -- src/app/_frontend/reader.tsx \
  | grep -E '^[+-]' | grep -vE '^(\+\+\+|---)' > /tmp/changed.txt
grep -cF -- '<construct>' /tmp/changed.txt        # 0 for every construct below
```

**⚠ THE `grep -E '^[+-]'` FILTER IS LOAD-BEARING AND THE CHECK WAS FIRST WRITTEN WITHOUT IT.** Grepping
the raw diff matches CONTEXT lines, which are unchanged code the diff prints for orientation, so
`flushSync` returned 2 hits against a merge that did not touch it: one in a hunk header and one on an
unchanged line. **A construct check that counts context lines reports movement that did not happen**,
which is a false alarm rather than a false pass, but it would have sent the next person to re-run a
battery for nothing. Filtered to the 338 genuinely changed lines, every construct returns 0.

The list, so the check can be repeated:
`measurement.end > viewportTop`, `removedHeight`, `autoReadSettledAtRef`, `unreadEpochRef`,
`listGenRef.current !== genAtIssue`, `openItemRef.current) return`, `anchorNow - anchorOffset`,
`flushSync`, `runRetirementPass`, `runGridRetirementPass`, and
`advanceSelectionPastRemoved`. **No mutation target moved, so no mutant changes.**

*(`advanceSelectionPastRemoved` was ADDED to this list on 2026-08-27, after review round 4 came back
clean, because round 4 noticed the list covered ten of the eleven rows and not mutation 4, whose target
is the manual-read branch of `mark`'s `apply`. The conclusion did not change: the omitted term was
grepped against the same diff, along with the `setItems` filter beside it, `source === 'manual'` and
`action === 'read' && source`, and all four return nothing. Recorded as an addition rather than made
silently, because a check list that quietly grew is indistinguishable from one that always passed.
`isRetirable` was dropped from the list in the same edit: it lives in `readerRetirement.ts`, so it can
never match a `reader.tsx`-scoped diff and its presence made the check look one term stronger than it
was. Mutations 2 and 3 need no merge check at all, because `readerRetirement.ts` has exactly one commit
on this branch.)* Step 8 exists because the round 1 fix DID move two of them; the merge moved none, and saying
which check settled that is what stops this entry reopening its own argument every time a commit lands.

| # | Mutant | Gate | Named assertion |
|---|---|---|---|
| 6 | dwell clocked from the optimistic write | exit 1, 87 ok / 6 FAIL | **RED**: `the dwell restarts when the mark settles, so the row does not retire on release` |
| 8 | `listGenRef` guard on the stamp dropped | exit 1, 92 ok / 1 FAIL | **RED**: `a row restored by mark-all Undo does not retire` |
| 9a | the per-item unread epoch guard dropped | exit 1, 91 ok / 2 FAIL | **RED**: `a row unmarked while its auto mark was in flight starts a fresh dwell when it is read again` |
| 9b | the stamp delete on the unread/undo branch dropped | exit 1, 91 ok / 2 FAIL | **RED**: `a row whose settled stamp was cleared by an un-mark serves a fresh dwell when it is read again` |

**9a and 9b are the point of this step, and they were run to check EACH OTHER as much as themselves.**
Under 9a, block G reds and **block H stays green**. Under 9b, block H reds and **block G stays green**.
So neither block is redundant, neither mutant is inert, and the two-site claim in `reader.tsx`'s own
comment is now measured rather than argued. Before block H existed, 9b ran the whole 82-assertion gate
green, which is the third appearance in this phase of a mutant that changes nothing observable.

**Mutation 6's blast radius grew from 4 failures to 6**, because blocks G and H both depend on a stamp
whose clock is the settle; both red under it, correctly, alongside the named assertion. Mutation 8
narrowed to a single failure, its own.

**⚠ THE FIRST ATTEMPT AT THIS BATTERY WAS KILLED MID-RUN, WITH MUTATION 8 APPLIED AND UNREVERTED.**
The tree was left carrying a mutant, one line, `if (listGenRef.current !== genAtIssue) return`
replaced by `void genAtIssue`. It was caught by comparing `md5 -q` against the recorded baseline
immediately, before anything else ran, and restored from the copy taken before the battery started;
`git diff HEAD -- src/` is empty afterwards. **A mutation battery is the one operation in this
pipeline where an interrupted run leaves a deliberately broken tree**, so the checksum is checked
FIRST after any abnormal end, never the results file. The remaining three were then run one at a time
in the foreground rather than as one long background job, so no stop can leave more than a single
mutant to find.

## Review log

- 2026-08-26 — review-plan round 1 — changes requested — 4 blocking / 5 advisory. B1: step 2 ended in
  no verifiable gate at all, alone among the seven steps. B2: the dwell was clocked from `mark`'s
  optimistic `apply`, which starts it at the same instant and for the same 30 000 ms as
  `MUTATION_TIMEOUT_MS`, while the `'auto'` branch sets no `removedFrom`, `rollback` therefore restores
  no row and `onError` returns early, so a failed auto mark could hide its row until a reload. B3:
  retirement could remove the row `navigateSheet` finds the open article by, killing prev and next
  both, and rows retiring behind the sheet stale the offset the close restores. B4: the plan never said
  where the predicate lives, and `readerSelectionAdvance.ts`'s header records that exact trap failing
  CI on phase 5's first push. B2 and B3 went to Nick as Gate A. His decisions: the dwell starts when
  the auto mark SETTLES successfully, and no pass runs while the sheet is open. Both are recorded in
  `## Clarifications` → `### Session 2026-08-26` and applied into the steps, gates, risks and
  checklist.
- 2026-08-26 — review-plan round 2 — changes requested — 2 blocking / 2 advisory. Round 1's own fixes
  carried both, which is why the pass earned itself. B1: step 2 justified parsing `READ_RETIRE_DWELL_MS`
  out of the source with "a `.mjs` gate cannot import a `.ts` module", measured false twice
  (`node -e "import('./src/app/_frontend/reader/shared.ts')…"` resolves with 17 exports; CI pins Node
  24 and type stripping for erasable syntax landed in 23.6). The parse survives on a coupling argument
  and the false reason is gone. B2: the settle stamp's clearing scheme missed `markAllInScope`, which
  never calls `mark()` and so orphans the stamp; the fix is a `listGenRef` guard on the stamp write,
  not the directed sweep clear, because the sweep runs BEFORE the settle and the `.then` would simply
  re-create what it deleted. Mutation 8 carries a note that mutating the sweep clear records a red run
  that never happened. Round 2 classified as SLOW PROGRESS, not a stall: both findings are new and
  neither root cause repeats. The 2-pass cap ended the loop, and the session verified round 2's fixes
  against the tree directly (`listGenRef` bump sites at `reader.tsx:1078`, `1501`, `3439`;
  `autoMarkRead` is `void mark(itemId, 'read', 'auto')` today; `vitest.config.ts` includes
  `src/**/*.test.ts`).
- 2026-08-26 — review-plan — APPROVED — 0 blocking / 7 advisory total, all seven appended to
  `docs/review-findings.md` and none looped on.
- 2026-08-27 — review-code — round 1 — changes requested — 2 blocking / 9 advisory. B1: the
  `'unread' | 'undo'` stamp delete could be OVERTAKEN by the settle it exists to erase, because
  `mutate` runs a queued call's `apply` synchronously at call time, so the delete ran before any stamp
  existed and the settle then wrote one after it; the row ended up unread carrying a live clock and
  retired with no dwell on the next scroll-past. B2: step 7's recorded md5 baseline for
  `readerRetirement.ts` resolved to nothing.
- 2026-08-27 — review-code — round 2 — changes requested — 2 blocking / 3 advisory. B3: the FIX to B2
  was stale in the same round it was written, because `bd9bf19` changed `reader.tsx`. B4: the B1 fix is
  a TWO-SITE rule and only one site had any assertion; a mutant removing the other ran the whole
  82-assertion gate green. Round 2 classified as SLOW PROGRESS on B4 and as the second instance of a
  repeating root cause on B3.
- 2026-08-27 — review-code — round 3, post-merge — changes requested — 1 blocking / 2 advisory.
  **Classified as a STALL**, the same root cause for the third round running: a measured number written
  into prose that a later step consumes, gone stale on the next commit. The loop stopped and the
  mechanism changed instead of the number: a DERIVABLE figure is no longer recorded in prose anywhere,
  and what is recorded instead is the overlap reasoning, which no run can recover. `origin/main` was
  merged in this round (`7dfb26c`, RVBD-4 PR #50) and reviewed as part of the diff.
- 2026-08-27 — review-code — round 4 — **CLEAN, 0 blocking** / 2 advisory. Four rounds, 16 advisories
  in total, all appended to `docs/review-findings.md` and none looped on. Rounds 1, 2 and 4 were
  reviewed by resuming the same pinned reviewer; every fix was authored by resuming the pinned
  implementer that wrote the step it landed in.

### Mutation 9 — 2026-09-11 — #125's coalescing window, run against `gate-retirement.mjs` block A

Recorded here, in this phase's table, because this file is where retirement's mutation results live and
`scripts/gate-retirement.mjs` forbids a measured number in its own header. The ticket is
nick-vogel/riverbed#125, under epic #66, and it was split out of #90's diagnosis. It is NOT part of
phase 6's original eight; it continues their numbering because it mutates the same gate.

| # | Mutation | Assertion that MUST go red |
|---|---|---|
| 9 | `const RETIREMENT_COALESCE_MS = 1_500` → `= 0` in `src/app/_frontend/reader.tsx`. A zero window can never satisfy `nextDue - now <= RETIREMENT_COALESCE_MS` for a strictly future due instant, so the pass never defers and the pre-#125 behaviour is restored exactly | `#125: the rows whose dwells expire inside one window are answered by ONE compensated removal` |

**Result: RED, and red alone.**

- Baseline, before the fix: `FAIL … (2 removeWithCompensation scroll write(s), 3 row(s) retired)`, and it
  was the only failure in the file.
- After the fix: `ok … (1 removeWithCompensation scroll write(s), 3 row(s) retired)`, whole gate green.
- Mutant: `FAIL … (2 …, 3 …)`, `gate-retirement: 1 failure(s)`. One failure, so the mutant kills this
  assertion and disturbs none of the other 90-odd.
- Restored from a `.bak` held OUTSIDE the repo at `/tmp/claude-502/rvbd125-mutation/`, never by
  `git checkout`, and `md5 -q` matched the pre-mutation hash.

**Why the count and not the milliseconds.** Every timing figure behind #125 was measured against the
Vite dev server running React's development build, with `runWithFiberInDEV` in the captured stacks, so
78ms against an 8ms median is an upper bound rather than the shipped cost. A count is build
independent. This is the position already recorded in `docs/review-findings.md` for 2026-09-11.

**Why 1 500ms, which is the one number here that is a judgement.** The window has to exceed the stagger
between consecutive rows of one burst, because the stagger is the reader's own scroll cadence replayed
a dwell later. Block A scrolls six rows past in 110px steps 260ms apart, and the widest gap between two
rows that both retire is about a second. 400ms was proposed first and is refuted by that measurement:
it is smaller than the gap, so the burst splits and the count stays at 2. `RETIREMENT_COALESCE_MAX_MS`
of 5 000 bounds the total hold, so a list whose rows keep becoming due just inside the window cannot
defer a commit indefinitely.

**What the window deliberately does NOT cover.** The grid. The bail sits inside the list branch, below
the hand-off to `runGridRetirementPass`. The grid's compensation is measured rather than computed,
against an anchor captured before the flush, and carries a stated 2px tolerance whose behaviour under a
larger per-commit removal nobody has measured. #90's diagnosis says plainly that the grid was not
probed.
