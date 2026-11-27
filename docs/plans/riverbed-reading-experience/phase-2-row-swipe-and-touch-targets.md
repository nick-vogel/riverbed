---
title: Phase 2 — row swipe directions and touch targets (RVBD-16, RVBD-17)
status: approved
jira: RVBD-83
spec: ../../specs/riverbed-reading-experience.md
phase: 2
created: 2026-08-21
updated: 2026-08-23
---

# Phase 2 — row swipe directions and touch targets (RVBD-16, RVBD-17)

Nick's overriding design rule, set during the spec's approval: **a swipe direction has ONE meaning,
always, independent of the row's state.** Left to right is always save. Right to left is always the
read/unread toggle. Two cells of the truth table change, and the reveal, the fill colour, two gates
and one unit test file all follow from those two cells.

The second half of the phase is the RVBD-17 hit-test defect: at comfortable and full density on a
coarse pointer, the row's action cluster is deliberately hidden today, and a tap aimed at the
Mark read button hit-tests through to the summary `<p>` beneath it.

The two halves share one file, `ReaderRow.tsx`, which is why they are one phase rather than two.

Closes child issues: **RVBD-16**, **RVBD-17**.

## AC ledger

**Closes in this phase:** AC 5, AC 6, AC 7, AC 8, AC 9, AC 26.

**Closed already:** AC 1, 2, 3, 27 (pre-deploy half), 29 (phase 1).

**Open for later phases:** AC 10, 11, 12 (phase 3); AC 17, 18, 19 (phase 4); AC 13, 14, 15, 16
(phase 5); AC 20, 21, 22, 28 (phase 6); AC 23, 24, 25 (phase 7).

## Steps

### Step 1 — Rewrite `rowSwipeAction` and its unit tests, deliberately

`rowSwipeAction` in `src/app/_frontend/reader/shared.ts` becomes the table the spec's Business logic
section fixes:

| `dx` | `isRead` | result |
|---|---|---|
| `0` | either | `null` |
| `> 0` | `false` | `'save'` |
| `> 0` | `true` | `'save'` (was `'unread'`) |
| `< 0` | `false` | `'read'` |
| `< 0` | `true` | `'unread'` (was `null`) |

`null` survives only for `dx === 0`. The function's header comment currently argues the OLD design
("Right is state-dependent by necessity… an unread row's right-swipe was a no-op going spare");
replace it with Nick's rule and the reason the rightward result is now state-independent by
construction.

**The `rowSwipeAction` describe block in `src/app/_frontend/reader/shared.test.ts` is a deliberate
rewrite, not an incidental fix.** Three named changes, each verified against the file:

- `'does nothing on a left swipe when the row is already read'` (today `expect(rowSwipeAction(-80, true)).toBeNull()`)
  now asserts `'unread'`, and its comment, which currently explains why a no-op has to be `null`,
  is replaced by the reason the leftward toggle now applies in both states.
- `'marks a read row unread on a right swipe'` (today `expect(rowSwipeAction(80, true)).toBe('unread')`)
  now asserts `'save'`, and its comment about the behaviour surviving "precisely because a read row is
  the only place mark-unread is meaningful" goes with it.
- `'never resolves both directions to the same action for a given row'`, the exhaustiveness loop over
  `[true, false]`, strengthens: the rightward result must be `'save'` for BOTH read states (Nick's
  direction-constancy rule, as an assertion, not as prose) and the leftward results must be `'read'`
  and `'unread'` respectively.

The two tests that must survive untouched: `'treats zero travel as no action in either state'` and
`'depends only on the direction of travel, not the distance'`. If either needs editing, the
implementation is wrong.

**Verification:** `pnpm test` passes. The three rewritten tests fail against the OLD implementation
and pass against the new one; check that by running the test file once before editing `shared.ts`
(they must red) and once after.

**Files touched:** `src/app/_frontend/reader/shared.ts`, `src/app/_frontend/reader/shared.test.ts`

### Step 2 — The reveal slots follow the direction, not the row (AC 6)

In `src/app/_frontend/reader/ReaderRow.tsx`:

- `data-reveal-left` (uncovered by a RIGHTWARD swipe) becomes ALWAYS `Save` with the `Bookmark` icon.
  Its `isRead ? <Undo2 …> : <Bookmark …>` / `isRead ? 'Unread' : 'Save'` branch dies.
- `data-reveal-right` (uncovered by a LEFTWARD swipe) becomes state-dependent: `Mark read` with
  `CheckCheck` on an unread row, `Unread` with `Undo2` on a read row. Today it hard-codes `Mark read`.
- The reveal `className` keyed on `data-swipe-action` keeps `save`+`reveal-left` and
  `read`+`reveal-right`, GAINS `unread`+`reveal-right`, and DROPS the now-unreachable
  `unread`+`reveal-left`. Leaving the dead selector in place would be a silent lie about what can
  render, so it goes.
- The parent's comment explaining that both label colours come from the parent "because the LEFT span
  serves two actions on two different fills" is now false: after this change the LEFT span serves one
  action on one fill and the RIGHT span serves two on one fill. Correct it rather than leaving it.

Consequence, and it is the point: fill colour maps one-to-one to direction. Rightward is always the
ember save fill, leftward always the river-blue read/unread fill. That is a distinguishability the
old mapping could not offer, and AC 7's gate asserts it.

**Verification:** `pnpm typecheck` exits 0. Then run `gate-swipe-feedback.mjs`. The expected result
is a PARTIAL failure with a known shape, and knowing the shape is the point of doing this before the
gate rewrite: the unread-row assertions
(`'item A: a left swipe on an unread row announces "read"'`,
`'item A: a right swipe on an unread row announces "save"'`, the ember-fill and prompt assertions)
stay green, and the failures are confined to the read-row block and the density block. A failure
anywhere else means this step broke something it should not have.

**Files touched:** `src/app/_frontend/reader/ReaderRow.tsx`

### Step 3 — The rightward swipe reaches the save prompt on a read row (AC 7a)

The `action === 'save'` branch of the row's `onTouchEnd` in `ReaderRow.tsx` calls
`setSavingItemId(item.id)`. With step 1's table, that branch is now reachable on a READ row, which is
RVBD-16 resolved by the same gesture that saves everywhere else. Confirm the branch has no residual
`isRead` guard on either the touch-move surface or the touch-end commit, and remove any that exists.

The row's inline comment about the pairing being "complete for unread rows only… a row that River
auto-read and left on the list cannot be SAVED from the list at these densities" is now false in both
halves (the swipe covers it, and step 5 makes the buttons reachable anyway). Rewrite it.

**Verification:** on a coarse-pointer viewport against the dev server, a completed rightward swipe on
a READ row opens `data-testid="save-prompt"`. Prove it by hand first (`gate-swipe-feedback` does not
assert it until step 6), using the same River scroll-past trick the gate uses to produce a read row
that is still on the list.

**Files touched:** `src/app/_frontend/reader/ReaderRow.tsx`

### Step 4 — The already-saved prompt line (AC 26)

The client holds no "ever saved" state, verified 2026-08-21: `UnreadItem` in `reader/adapter.ts` has
no saved field, `stateById` holds only `readAt`, and the outbox lists UNSYNCED saves only, so a
drained save vanishes from it. **Do not build a per-row "ever saved" server surface.** The spec
rejects it explicitly; the amend semantics of `src/app/app-save.ts` (unique `(user, item)` index,
find-then-update with `overrideAccess: false, req` on both paths) make it unnecessary.

What the client DOES know is outbox membership. `reader.tsx` already holds `outbox: OutboxSave[]`.
Thread it as a set, matching the existing `justMarked: Set<string>` prop pattern rather than inventing
a new one.

**That pattern runs through an intermediate component, so the thread is three edits, not two.**
`reader.tsx` does not render `ReaderRow`; it renders `ReaderItemList`, and `ReaderItemList` is
`ReaderRow`'s only caller (verified 2026-08-23: the only other `ReaderRow` reference outside its own
file is `demo.tsx` importing the `RowTouch` type).

- `reader.tsx` derives the set from `outbox` and passes it to `ReaderItemList`, beside the
  `justMarked` prop it already passes there.
- `ReaderItemList.tsx` declares `pendingSaveItemIds` on `ReaderItemListProps`, destructures it, and
  forwards it to `ReaderRow` **as the whole set**. That is the shape it already forwards `justMarked`
  in on the list path (`justMarked={justMarked}` at the `ReaderRow` call site). Do NOT copy the grid
  path's shape: the same file forwards `justMarked` to `GridCard` as a per-item boolean
  (`justMarked={justMarked.has(item.id)}`), and `GridCard` is out of scope here, because AC 26's
  criterion is the save prompt and the grid has no swipe.
- `ReaderRow` declares the same set-shaped prop and derives its own membership with
  `pendingSaveItemIds.has(item.id)` where it builds its `savePrompt`, exactly as it already does with
  `justMarked.has(item.id)` for the in-row Undo.
- **`ReaderArticleSheet.tsx` is the fourth target, and it is the one the note is actually PROVED on.**
  See the sheet clause below.

**Required on `ReaderRow`, optional on the two multi-caller components, and that is not an
inconsistency.** `ReaderItemList` and `ReaderArticleSheet` are each rendered by `reader.tsx` AND by
`demo.tsx`, and the demo is out of scope on this branch, so a required prop on either props type is a
build failure in a file this phase may not edit. Both therefore declare the prop optional and default
it to an empty set. **The typecheck oracle survives that**, because the oracle lives at the
`ReaderRow` call site inside `ReaderItemList`, where the prop IS required: deleting the forward there
is a `TS2741`, which is the check step 4's verification leans on. Do not "fix" the optionality; it is
what keeps `/demo` compiling, and `/demo` never shows the note, consistent with this branch's recorded
decision to exclude the demo.

Hoist the empty-set default (`NO_PENDING_SAVES`) and its docblock into `reader/shared.ts` and import
it in both components, rather than declaring a second copy. Both files already import from
`shared.ts`, which is where this reader's cross-component constants live, and one definition means one
place to read the per-render-allocation reasoning. **Fallback**, if the hoist is judged out of scope
for a landed file: declare the same module-scope constant in the sheet, and do not import it from a
sibling component.

**The sheet clause, written against `ReaderArticleSheet.tsx` as it stands.** The sheet is a
single-item surface: `ReaderArticleSheetProps` carries `openItem: UnreadItem | null`, and its
`SavePrompt` renders inside the `savingItemId === openItem.id` branch. It takes no set-shaped prop
today, but it does take keyed collections and index them itself, which is the convention to follow:
`stateById` is a record, `failedSaves` is a record read as `failedSaves[openItem.id]`, and `saveBusy`
is a per-item predicate. So the sheet takes the SAME `pendingSaveItemIds` set that the list path takes
and derives `pendingSaveItemIds.has(openItem.id)` at its own `SavePrompt` call site. Do not pass a
pre-derived boolean, and do not add a second per-item prop; the sheet's `history` prop docblock is
there because a missing prop can bind to a DOM global instead of failing to compile, and one prop of
one name in both components is what keeps that class of mistake visible.

`SavePrompt` gains an optional `note?: string` rendered under the input, carrying
`data-testid="save-note"` beside the existing `save-error`. When the item is in the set the prompt
says the save will update the existing one; otherwise it is the ordinary prompt.

**Unknown saved state fails OPEN**: the gesture proceeds and the prompt opens. That is safe because
the server is idempotent, and failing closed could silently strand a capture, which is the worse
defect for a capture tool.

**A SAVED ROW LEAVES THE LIST, so the note cannot be proved from a list row.** `reader.tsx` states
the rule at the save mutation's optimistic apply: "Save is terminal (AC 21): the item leaves the
unread view. Saved from the open sheet, defer that removal to the next article change / close (same as
a sheet mark-read) so prev/next stays anchored; a list row save removes right away." River does not
exempt it, because River's exemption covers `'auto'`-source marks and a save is a manual terminal
mark. There is no Undo toast on a successful reader save, and a saved item is read, so no refetch
returns it to the unread list either. The SHEET is the reachable amend case, since a sheet save defers
the removal and the article stays open.

**Verification**, in three parts, and the middle one is the reachable case:

1. `pnpm typecheck` exits 0. That is also the oracle for the thread: a required prop declared on
   `ReaderRow` and not forwarded by `ReaderItemList` is a `TS2741` at that call site, so a
   half-threaded prop cannot pass this check.
2. **Positive, in the sheet.** Open an article from the list, save it with a first why-line, and
   WITHOUT closing the sheet or paging to another article, reopen the prompt from the sheet's own save
   control (`data-testid="save-top"` in the header, or `data-testid="save"` lower down; both call
   `setSavingItemId(openItem.id)`). `data-testid="save-note"` is present in that prompt. The set is
   populated by then because a successful save calls `loadOutbox()` on the same path that clears the
   in-flight token, so the refresh does not depend on the Outbox view being open.
3. **Negative control, in the list.** Swipe a never-saved row rightward: the prompt opens and carries
   NO `save-note`. Assert the absence explicitly; a present-only check would pass against a prompt
   that always renders the note.

**Files touched:** `src/app/_frontend/reader.tsx`, `src/app/_frontend/reader/ReaderItemList.tsx`,
`src/app/_frontend/reader/ReaderRow.tsx`, `src/app/_frontend/reader/ReaderArticleSheet.tsx`,
`src/app/_frontend/reader/SavePrompt.tsx`, `src/app/_frontend/reader/shared.ts` (the hoisted default)

### Step 5 — Row action buttons at comfortable and full density on touch (AC 8)

In `ReaderRow.tsx`, the action cluster's `className` currently gates its coarse-pointer reveal on
`density === 'condensed'`:

```
pointer-coarse:opacity-100 pointer-coarse:[&_button]:pointer-events-auto
```

is appended only at condensed. Remove the density condition so the coarse-pointer reveal applies at
every density. The fine-pointer hover/focus reveal is unchanged at every density, and the
`justMarked` in-row Undo stays visible at every density as it does today.

**The visibility change alone is not the fix.** RVBD-17's defect is the hit test: the cluster sits
over the row text on its existing left-fading wash, and a tap at the Mark read button's centre must
resolve to the BUTTON, not the summary `<p>` beneath it. The gate's own corrected comment in
`gate-pwa-touch.mjs` records the causal chain in the other direction: making the cluster
`opacity-0`/`pointer-events-none` at comfortable on a coarse pointer "is exactly what lets
`mark-read.click()` hit-test through to the summary". Removing the density gate restores
`pointer-events-auto`, and the wash background is already opaque enough to sit over the text. Verify
the hit test rather than assuming it follows.

This does NOT touch `gate-save.mjs`'s fine-pointer hover gating, which is a different context and a
different mechanism.

**Verification:** at comfortable and again at full, on a coarse-pointer context,
`document.elementFromPoint` at the mark-read button's centre resolves to the button (or a descendant
of it), not to the summary `<p>`. Assert it at BOTH densities; comfortable alone leaves full
unproven, and full is where the summary is tallest.

**Files touched:** `src/app/_frontend/reader/ReaderRow.tsx`

### Step 6 — Rewrite `gate-swipe-feedback.mjs`, deliberately

Three blocks change, and the third is not named in the spec's ACs but is forced by AC 8. Naming it
here is the point of writing the plan against the file rather than against the spec.

**(a) The read-row block** (today the `item A` no-op case, reached by River auto-read then swiping the
dimmed row that remains). Three assertions invert:

- `'item A: a left swipe on an ALREADY-READ row does not move it (shift ${noopShift}px)'` becomes an
  assertion that the row FOLLOWS the finger.
- `'item A: and reveals no action label, because there is nothing to commit'` becomes an assertion
  that it announces `unread`.
- `'item A: the no-op swipe leaves the row in place (nothing was committed)'` becomes an assertion
  that the `'unread'` action COMMITS: the row un-dims in place and the unread count increments.

Keep the block's `elementFromPoint` landing precondition
(`'precondition: the no-op swipe starts ON the read row'`). Its stated reason no longer applies
verbatim, but a swipe that misses the row still proves nothing, so keep the check and correct its
comment. The block's trailing "NOT GATED" note about the touchend half of the no-op branch describes
a branch that no longer exists; delete it.

**(b) The unread-fill block**, whose precondition reads
`'AC 5 negative precondition: the gesture really is the UNREAD action (got …) — else the fill below is the wrong one'`.
It today RIGHT-swipes a read row and reads the label colour from `[data-reveal-left]`. Re-aim it: the
gesture becomes LEFTWARD and the label element becomes `[data-reveal-right]`. The two fill assertions
after it (`river` yes, `ember` no) are unchanged in intent and must stay green.

**(c) The `item B: density scoping` block.** AC 8 inverts two of its three assertions and the spec's
ACs name only `gate-pwa-touch.mjs`, so this is easy to miss and would surface as a mystery red in
phase 7's suite run:

- `'item B: at comfortable density on touch the action cluster is hidden (opacity …)'` (asserts `0`)
  inverts to assert the cluster is VISIBLE.
- `'item B: at full density on touch the action cluster is hidden (opacity …)'` (asserts `0`)
  inverts the same way.
- `'item B: at condensed density on touch the action cluster IS visible, so the row stays actionable'`
  is UNCHANGED and must stay green. It is what keeps the new assertions from being vacuous.

**(d) New assertions** for the two behaviours that did not exist before: a completed RIGHTWARD swipe
on a READ row opens the save prompt (AC 7a), and the ember fill is what the rightward gesture shows
on a read row, exactly as on an unread one.

**Verification:** the gate prints `all assertions passed`:

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-2 BASE_URL=http://localhost:3000 \
  ALLOW_LOOPBACK_FETCH=1 CRON_SECRET=devlocalsecret MAILPIT_URL=http://localhost:8025 \
  node scripts/gate-swipe-feedback.mjs
```

Capture its exit code directly (`node …; echo $?`), never through a pipe or an `if` wrapper: a pipe
resets `$pipestatus` and a harness has previously reported PASS while a gate failed ten assertions.

**Files touched:** `scripts/gate-swipe-feedback.mjs`

### Step 7 — Rewrite `gate-pwa-touch.mjs` off its condensed-only workaround (AC 9)

Today the gate pins the reader to condensed for the rest of the file, with a written and honest
reason ("below this line, the row's BUTTONS are only reachable at condensed, by design"). With AC 8
landed that reason is gone.

- `'item 5: at comfortable density they are hidden, so they no longer overlay the title (opacity …)'`
  inverts to assert the cluster is visible and interactive at comfortable.
- `'item 5: at condensed density the row actions are visible on touch with no hover (opacity …)'`
  is unchanged.
- The `await page.click('[data-testid="density-condensed"]')` pin and the long `DELIBERATELY`
  comment block above it are replaced. The gate runs its button checks at COMFORTABLE. Its
  `mark-read.click()` check (`item 5`'s successor, which clicks the first unread item's
  `data-testid="mark-read"`) now runs there, which is the whole point of the AC.
- The replacement comment records the fix rather than the workaround, and keeps the correction the
  file already carries about `gate-save.mjs` being a DIFFERENT, fine-pointer failure that only shares
  a message shape. Do not delete that correction; it was itself the product of a disproved
  hypothesis.
- The `item 6b` "nothing invisible eats a tap on the row" check runs after the density change and must
  still pass. Read it before moving the density pin; it is the check most likely to be affected by a
  now-interactive cluster.

**Verification:** the gate prints `all assertions passed` under the same environment as step 6, and
`grep -n "density-condensed" scripts/gate-pwa-touch.mjs` no longer shows the pin that opened the
workaround.

**Files touched:** `scripts/gate-pwa-touch.mjs`

### Step 8 — The amend-not-duplicate proof (AC 26)

Extend the AC 7 gate: save the SAME item twice, then assert the three things below. The two saves are
reached through the ARTICLE SHEET, not through two swipes.

**Why a two-swipe setup cannot work, so that nobody re-proposes it.** A save is terminal: `reader.tsx`
says at the save mutation's optimistic apply that "the item leaves the unread view … a list row save
removes right away", and it defers that removal only for a save made from the open sheet. So the first
rightward swipe removes the row, and there is no second row to swipe. This was measured, not reasoned,
and River was measured too, on the theory that River leaves read rows listed; the row was gone in both
modes, because River's exemption covers `'auto'`-source marks and a save is a manual terminal mark.
The execution log carries the probe output.

**The setup that IS reachable.** Open the item's article from the list, save it with why-line one from
the sheet's own save control (`data-testid="save-top"`), then, without closing the sheet or paging,
open the prompt again from the same control and save why-line two. Both prompts call the sheet's
`doSave(openItem.id)`, which is the same `doSave` the row's prompt calls, so both saves hit
`POST /app-save` on exactly the path the swipe would have used. Keep AC 7a's rightward-swipe-on-a-
read-row assertion where it is, in step 6; it is a separate assertion about the gesture and it does not
need a second save.

Then assert

1. the **outbox-one assertion**: the outbox holds exactly ONE entry for that item,
2. the **count-one assertion**:
   `mongosh mongodb://127.0.0.1:27019/riverbed-rvbd-2 --quiet --eval 'db.saves.countDocuments({ … })'`
   for the fixture `(user, item)` pair returns `1`, and
3. the **second-why-line assertion**: the surviving save carries the SECOND why-line, not the first.

Give the third one a distinct assertion label in the gate, because step 9's mutation 4 names it. The
count alone would pass on a route that silently ignored the second save, and it would also pass on
one that wrote the first why-line twice. Read the why from the `saves` doc's `why` field, which is
also what `GET /app-outbox` renders the entry's markdown from at read time, so one read covers both
surfaces.

**Verification:** both assertions green in the gate run, with the count read from the database rather
than from the UI.

**Files touched:** `scripts/gate-swipe-feedback.mjs`

### Step 9 — Mutation tests, four of them, each recorded red

Per AC 25, each is performed once and its red run is recorded in the execution log below.
**Copy the file aside before each negative control; never revert with `git checkout`**, which takes
the uncommitted work with it.

| # | Mutation | Assertion that MUST go red |
|---|---|---|
| 1 | Revert `rowSwipeAction`'s left-read cell to `null` | the rewritten unread-commit assertion in `gate-swipe-feedback.mjs` |
| 2 | Revert `rowSwipeAction`'s right-read cell to `'unread'` | the new read-row save assertion in `gate-swipe-feedback.mjs` |
| 3 | Restore the summary's interception (revert only the hit-test fix, not the visibility) | `gate-pwa-touch.mjs`'s comfortable-density button check |
| 4 | In `app-save.ts`, make `keepFilename` freeze `why` and `renderedMarkdown` off the existing doc the way it already freezes `suggestedFilename` (`why: doc?.why ?? why`, `renderedMarkdown: doc?.renderedMarkdown ?? rendered`, widening the helper's parameter type to carry both) | the **second-why-line assertion** from step 8 |

Mutation 3 is the one worth care: reverting BOTH the visibility and the hit test would red the
assertion for the wrong reason and prove nothing about the hit test. Revert the interception alone.

**Mutation 4 is deliberately NOT the obvious one, and the obvious one must not be re-proposed.**
Making `app-save.ts` create unconditionally (skipping the `existingSave` lookup) cannot produce a red
run, verified against the code on 2026-08-23. `Saves` declares a unique index on `(user, item)`, so
the second `create` is rejected by the DATABASE, not by the route. That rejection lands in the
`try`/`catch` the route already wraps the create/update pair in, and that catch exists for exactly
this case: it re-finds the `(user, item)` doc and updates it through `keepFilename`, which closes over
the current request's `why`. The net outcome is identical to unmutated code, one `saves` doc carrying
the second why-line, so both the count-one and the second-why-line assertions stay green and the
mutation proves nothing.

The consequence: **step 8's count-one assertion is not mutatable at a single application site**, since
it is defence in depth (a unique database index, plus the find-then-update, plus the catch's re-find).
Reaching it would take a two-site mutation, the unconditional create AND a catch that rethrows, and
even then the surviving red would be the second-why-line assertion, because the failed create leaves
the first save's single doc in place and the count is still `1`. So mutation 4 targets the assertion
that IS mutatable at one site. `keepFilename` is that site: it feeds the update path and the catch's
recovery path both, so freezing the body there loses the second why-line whichever path the second
save takes, while the count-one and outbox-one assertions correctly stay green. This supersedes the
mutation sketched in AC 26, which was written before the catch was read.

**Mutation 4 still lands after step 8's setup moved to the sheet, checked rather than assumed.** Three
things were confirmed: the sheet's `SavePrompt` confirm handler calls `doSave(openItem.id)`; `doSave`
is a single function in `reader.tsx` passed to the list and to the sheet alike; and `keepFilename`
sits in `app-save.ts`, behind `POST /app-save`, which both callers reach. The mutation is therefore
untouched by which surface issued the second save, and the assertion it reds is still step 8's
second-why-line assertion.

**Verification:** four recorded red runs, each naming the assertion that failed, followed by a
restored file and a green re-run.

**Files touched:** none (each mutation is reverted; the aside copies live outside the repo)

### Step 10 — Phase close

**Verification:** `pnpm test` and `pnpm typecheck` clean, and these gates green under the phase
environment: `gate-swipe-feedback.mjs`, `gate-pwa-touch.mjs`, `gate-demo-swipe.mjs`,
`gate-demo-reading.mjs`, `gate-save.mjs`, `gate-density.mjs`, `gate-mode.mjs`.

`gate-demo-swipe.mjs` needs NO rewrite, verified 2026-08-21: its only committed swipe travels
leftward on an unread row (mark read, an unchanged cell) and the file contains no right-swipe and no
read-row case. If it reds, something outside this phase's contract moved.

`gate-mode.mjs` is on the list because it covers the `justMarked` in-row Undo, the one cluster
affordance whose visibility rule step 5 does NOT change.

**Files touched:** none

## Traceability

| AC | Step whose gate proves it |
|---|---|
| 5 | Step 1 (`pnpm test` over the rewritten describe block) |
| 6 | Step 6 (the reveal, label and fill assertions in `gate-swipe-feedback.mjs`) |
| 7 | Step 6, with mutations 1 and 2 in step 9 |
| 26 | Step 8's three assertions, reached through the ARTICLE SHEET because a list-row save is terminal, with mutation 4 in step 9 redding the second-why-line one (the count-one assertion is database-enforced and carries no single-site mutation; see step 9). Step 4 builds the prompt half, threaded through `ReaderItemList` to `ReaderRow` and through `ReaderArticleSheet`, and proves the note in the sheet with the never-saved row as its control |
| 8 | Step 5's `elementFromPoint` check, pinned by step 7's gate |
| 9 | Step 7, with mutation 3 in step 9 |

## Risks

**The `item B` density block in `gate-swipe-feedback.mjs` is not named by any AC.** AC 8 says only
that "the assertion" in `gate-pwa-touch.mjs` inverts; the spec does not mention that
`gate-swipe-feedback.mjs` carries two more of the same shape. Left unhandled it reds phase 7's
suite run, far from the change that caused it. Step 6(c) handles it. **Fallback:** none needed, but
if a third gate turns out to assert cluster opacity at a non-condensed density, treat it the same way
and record it here; `grep -rn "clusterOpacity\|comfortableCluster\|fullOpacity" scripts/` found only
these two files on 2026-08-21.

**The hit-test fix may need more than removing the density gate.** The cluster's wash is a
`linear-gradient` to `transparent` on its left edge, so a button near that edge could still hit-test
through even with `pointer-events-auto` restored, and the taller densities are where the summary sits
directly under it. Step 5 verifies the hit test at both densities rather than inferring it from the
opacity change. **Fallback:** raise the cluster's stacking context or widen the opaque stop of the
wash; both are local to that element and neither changes the fine-pointer behaviour.

**The amend guarantee is defence in depth, so one of step 8's assertions is unfalsifiable by design.**
The count-one assertion is held up by a unique `(user, item)` index in Mongo, by the route's
find-then-update, and by the catch that re-finds after a losing race. No single-site mutation can red
it, which means a green count-one is weak evidence on its own: it would stay green even against a
route that dropped its idempotency handling entirely. Step 8's second-why-line assertion is what
carries the real proof, and step 9's mutation 4 is aimed there. **Fallback:** none. Do not weaken the
count-one assertion to make it mutatable; it is still the assertion that catches a duplicate row if
the index is ever dropped, which is the failure it was written for.

**A saved item leaves the list, so half of AC 26 is only reachable in the article sheet.** This was
measured during step 4 and it falsified the plan's own two-swipe verification and step 8's two-swipe
gate setup. The consequence to hold on to: `pendingSaveItemIds` on `ReaderRow` is close to dead as
specified, since a listed row can be in that set only in the narrow window where a save failed and the
row was restored. Keep the row prop anyway. It is what makes the never-saved NEGATIVE control real,
and removing it would leave the note's absence unasserted on the surface the swipe actually uses.
**Fallback:** none. Do not synthesise a second list row by cancelling the first save; a cancelled
prompt never writes a save, so the set stays empty and the assertion would be vacuous.

**The new `pendingSaveItemIds` prop crosses a component the step's title does not name.** It travels
`reader.tsx` to `ReaderItemList` to `ReaderRow`, and separately `reader.tsx` to `ReaderArticleSheet`.
`ReaderItemList` forwards `justMarked` in two different shapes (the whole set to `ReaderRow`, a
per-item boolean to `GridCard`), so the wrong shape is an easy copy. `pnpm typecheck` catches both
halves of that: a missing forward is an error at the `ReaderRow` call site, and a boolean passed where
a `Set<string>` is declared is an error on the same line. **The sheet's own thread has no compile-time
oracle**, because its prop is optional for the demo's sake, so an unforwarded prop there simply shows
no note. Step 4's part 2 is what catches it, which is why the positive case is asserted in the sheet
rather than inferred from the row. **Fallback:** none needed; one check is compile-time and the other
is the step's own run.

**The reveal className map is a single long Tailwind arbitrary-variant string.** Dropping
`unread`+`reveal-left` and adding `unread`+`reveal-right` inside it is easy to get subtly wrong, and
the wrong result is a label that renders at `opacity-0` rather than a build error. The gate's label
and colour assertions are what catch that, which is why step 6(b) re-aims the precondition rather
than deleting it.

## Verification checklist

- [x] `pnpm test` passes, with the three rewritten `rowSwipeAction` tests red against the old implementation and green against the new
- [x] `pnpm typecheck` exits 0 with no output
- [x] `gate-swipe-feedback.mjs` prints `all assertions passed`, exit code captured directly (125 ok / 0 fail at step 10; **136 ok / 0 fail** after review-code round 1's fixes)
- [x] `gate-pwa-touch.mjs` passes (it prints `gate-pwa-touch: PASS`, its own wording; 43 ok / 0 fail at step 10; **45 ok / 0 fail** after review-code round 1's fixes) and no longer pins the reader to condensed
- [x] `gate-demo-swipe.mjs` passes UNMODIFIED (`git diff --stat scripts/gate-demo-swipe.mjs` is empty)
- [x] `gate-demo-reading.mjs`, `gate-save.mjs`, `gate-density.mjs`, `gate-mode.mjs` all green
- [x] A rightward swipe on a READ row opens the save prompt, on a coarse-pointer viewport (step 3 probe, then gated in step 6)
- [x] Saving the same item twice leaves exactly one `saves` doc and one outbox entry, with the second why-line (step 8, through the sheet)
- [x] `elementFromPoint` at the mark-read button's centre resolves to the button at BOTH comfortable and full (step 5 probe, then gated in step 7)
- [x] All four mutation tests performed, each with its red run recorded in the execution log
- [x] Every commit subject on this phase opens with an RVBD key and mentions no assistant

## Clarifications

### Session 2026-08-23

**1. Step 9's mutation 4 is re-aimed, because the obvious mutation self-heals.** Making `app-save.ts`
create unconditionally cannot go red: the unique `(user, item)` index declared on the `Saves`
collection rejects the second create in the database, the route's existing `try`/`catch` around the
create/update pair catches that rejection, and its recovery re-finds the doc and updates it through
`keepFilename` with the current request's `why`. Unmutated and mutated runs end identically, one
`saves` doc carrying the second why-line, so nothing reds. Mutation 4 now freezes `why` and
`renderedMarkdown` inside `keepFilename`, a single site that feeds both the update path and the
catch's recovery path, and it reds step 8's second-why-line assertion. Recorded consequence:
**step 8's count-one assertion has no single-site mutation** and cannot be made to have one without
weakening it, because three independent mechanisms hold it up. Do not re-propose the unconditional
create. Applied to: step 8 (assertions 1 to 3 named), step 9 (mutation table row 4 and the note under
it), the AC 26 traceability row, and a new risk. This supersedes AC 26's own mutation sketch in the
spec, which was written before the catch was read; the spec is not edited from this plan.

**2. Step 4's prop thread crosses `ReaderItemList.tsx`, which is now a declared file.** `reader.tsx`
renders `ReaderItemList`, and `ReaderItemList` is the only caller of `ReaderRow`, so the
`justMarked`-shaped thread the step asks for has three edits and not two. `pendingSaveItemIds` is
forwarded to `ReaderRow` as the WHOLE `Set<string>`, matching the list path, and `ReaderRow` derives
its own membership with `.has(item.id)`. It is not forwarded in the per-item boolean shape that the
same file uses for `GridCard`, which stays out of scope: AC 26's criterion is the swipe prompt and the
grid has no swipe. Applied to: step 4's body, its verification, its `Files touched`, and a new risk.

**3. The amend note moves to the ARTICLE SHEET, because a saved row leaves the list.** Step 4's code
landed green, and running its stated verification falsified a premise the plan shared with step 8: a
save is terminal. `reader.tsx` says so at the save mutation's optimistic apply ("Save is terminal
(AC 21): the item leaves the unread view … a list row save removes right away"), and it defers the
removal only for a save made from the open sheet. A probe swiped a row to save it and then looked for
the row again. It was gone in Triage. River was tried next, on the theory that River leaves read rows
listed, and it was gone there too:

```
ok: PROBE precondition: the River mode control exists
ok: PROBE precondition: the first rightward swipe opened the save prompt (found 1)
ok: PROBE control (AC 26): a NEVER-saved row shows no amend note (found 0)
FAIL: PROBE precondition: in River the saved row is STILL listed, so a second swipe is reachable (found 0)
```

River's exemption covers `'auto'`-source marks only, and a save is a manual terminal mark. There is no
Undo toast on a successful reader save (the `removeSave` Undo belongs to the outbox surface), and a
saved item is read, so no refetch returns it to the unread list. Two things in the plan were therefore
unperformable: step 4's "swipe the same row again" verification and step 8's "save the same row twice
via the rightward swipe" gate setup.

Nick's decision (2026-08-23): move the note to the sheet. `ReaderArticleSheet.tsx` renders
`SavePrompt`, and a sheet save defers the removal, so saving the same article twice without closing
the sheet is a genuinely reachable amend case. The sheet takes the same set-shaped prop and derives
`.has(openItem.id)` itself, matching how it already reads `failedSaves` and `stateById`. Its prop is
OPTIONAL with an empty-set default, as `ReaderItemList`'s already is, because `demo.tsx` renders both
components and the demo is out of scope; the typecheck oracle is unaffected, since it lives at the
`ReaderRow` call site where the prop is required. The row prop stays, as the never-saved negative
control. Applied to: step 4 (the sheet clause, the required-versus-optional record, the rewritten
three-part verification, `Files touched`), step 8 (the gesture setup and the reason a two-swipe setup
cannot work), step 9 (a confirmation that mutation 4 is unaffected, since both surfaces call one
`doSave` into one route), the AC 26 traceability row, and a new risk.

## Execution log

### Step 1 — 2026-08-23 — PASS

Implementer pinned `model: "opus"`, agent id `a3a8e145696cbd5bf`. Scope check clean: `git diff --name-only -- src scripts` returned exactly `src/app/_frontend/reader/shared.ts` and `src/app/_frontend/reader/shared.test.ts`.

**Negative control, run before `shared.ts` was touched.** `pnpm vitest run src/app/_frontend/reader/shared.test.ts`, exit code `1`, `Tests 3 failed | 12 passed (15)`. The three rewritten tests red against the OLD implementation, each for the right reason:

- `marks a read row unread on a left swipe` (renamed from `does nothing on a left swipe when the row is already read`): `expected null to be 'unread'`
- `saves a read row on a right swipe` (renamed from `marks a read row unread on a right swipe`): `expected 'unread' to be 'save'`
- `never resolves both directions to the same action for a given row`: `expected 'unread' to be 'save'`

**Green run, after the implementation change.** Same command, exit code `0`, `Tests 15 passed (15)`.

**Gate run by the session.** `pnpm test`, exit code `0`, `Test Files 69 passed (69)`, `Tests 1098 passed (1098)`.

**The two protected tests survived untouched**, proved mechanically rather than by reading: `git diff src/app/_frontend/reader/shared.test.ts` matches neither `treats zero travel` nor `depends only on the direction`, so neither appears in the diff at all.

`rowSwipeAction` now reads `if (dx === 0) return null; if (dx < 0) return isRead ? 'unread' : 'read'; return 'save'`. The rightward branch does not read `isRead`, so direction-constancy holds by construction rather than by agreement.

### Step 2 — 2026-08-23 — PASS

Implementer pinned `model: "opus"`, agent id `a398ef3d4a7e1849e`. Scope check clean: `git diff --name-only -- src scripts` added exactly `src/app/_frontend/reader/ReaderRow.tsx` to step 1's two files.

`pnpm typecheck` exit `0`, no output. `pnpm test` exit `0`, `Tests 1098 passed (1098)`.

**The className map edit, quoted, because the wrong result here is an `opacity-0` label rather than a build error.** Removed `[&[data-swipe-action=unread]_[data-reveal-left]]:text-primary-foreground` and `[&[data-swipe-action=unread]_[data-reveal-left]]:opacity-100`. Added the same two variants keyed to `[data-reveal-right]`. The six `read`, `save` and fill variants are untouched, and the `unread` fill stays `bg-primary`, so leftward is blue in both of its states.

**The gate's partial failure has the predicted shape.** `gate-swipe-feedback.mjs` under the phase environment, exit code `1` captured directly, `98 ok` and `5 failure(s)`. Every failure sits in one of the two blocks the plan names, and nothing failed anywhere else:

- Read-row block (step 6(a) rewrites these): `item A: a left swipe on an ALREADY-READ row does not move it (shift -104px)` and `item A: and reveals no action label, because there is nothing to commit (action unread, opacity 1)`. The row now follows the finger and announces `unread`, which is the intent.
- Unread-fill block (step 6(b) re-aims these): `AC 5 negative precondition: the gesture really is the UNREAD action (got save)`, plus the two fill assertions that read the colour off `[data-reveal-left]`. The precondition still right-swipes, and rightward is now `save`, so it reads the ember fill `rgb(168, 85, 23)` where it expects river blue.

**Two things the run settles that reading could not.**

`item A: the no-op swipe leaves the row in place (nothing was committed)` still PASSES, and it is now vacuous: the leftward `unread` commit un-dims the row without removing it from the list, so "still in place" is true for the opposite reason. Step 6(a) already replaces it with a commit assertion; this run is the evidence that it must, since a green assertion here proves nothing.

**The density block did NOT fail**, confirming round 1's advisory: all three `item B` assertions passed with the cluster still at `opacity 0`, because step 2 does not touch the cluster's density gating and step 5 has not run. The plan's step 2 verification text predicts failures "confined to the read-row block and the density block"; the density half of that prediction is a superset bound rather than an expectation, and it did not occur.

**Two false comments were left in the touch-handler block deliberately**, because step 3 owns them: the `onTouchStart` comment saying "right = save when unread, mark-unread when read", and the `onTouchEnd` comment saying "Each direction is a no-op when the row is already in that state".

### Step 3 — 2026-08-23 — PASS

Implementer pinned `model: "opus"`, agent id `a7328d0933dbedf66`. Scope check clean: `git diff --name-only -- src scripts` unchanged from step 2's three files.

**Residual `isRead` guard on the save path: NONE.** All three handlers were read end to end rather than grepped. `onTouchStart` guards on `isMidExit(item.id)`, `e.touches.length !== 1` and `savingItemId === item.id`, and never reads `isRead`. `onTouchEnd` guards on `!start || start.id !== item.id`, the axis-and-threshold return, and `if (!action)`; the `action === 'save'` branch is the plain else of the read/unread chain and reaches `setSavingItemId(item.id)` unconditionally. `[data-swipe-surface]` carries no `isRead` term, so nothing suppresses the surface on a read row. In the JSX, `isRead` drives only `opacity-60` on the gridcell content and the `data-reveal-right` label and icon pair.

**The `if (!action)` guard in `onTouchEnd` is unreachable at today's constants**, confirming round 1's advisory. `SWIPE_THRESHOLD_PX` is `60`, and the threshold return above the call fires on any `Math.abs(dx) < 60`, so `rowSwipeAction` is only ever called with `|dx| >= 60`, while `null` now survives for `dx === 0` alone. The guard was KEPT as defensive code and its comment now says plainly that it guards nothing today, naming the two changes that would make it live again (a threshold of `0`, or a fourth null cell). The same guard in `onTouchMove` IS still live, because a finger returning to exactly `dx === 0` after locking reaches it.

**A fourth false comment was found and corrected**, one the plan did not name: `onTouchMove`'s `if (!action)` comment cited a measurement ("on a read row, drag right 70px then back past centre and the row sat at +70") that produces `'unread'` under the new table rather than `null`. The measurement was kept and marked as taken under the old table.

`pnpm typecheck` exit `0`. `pnpm test` exit `0`, `Tests 1098 passed (1098)`.

**AC 7a proved by hand, as the step requires, on a real coarse-pointer context.** The probe lives outside the repo, at the session scratchpad, and is seeded from `gate-swipe-feedback.mjs`'s own lines 1 to 482 so it reuses that gate's fixture, its OTP login, its `isMobile`/`hasTouch` context and its River scroll-past trick verbatim. Exit code `0`, captured directly:

```
ok: PROBE control: no save prompt is open BEFORE the swipe (found 0)
ok: PROBE precondition: the rightward swipe starts ON the read row
ok: PROBE: the read row follows the finger rightward (shift 104px)
ok: PROBE: the rightward gesture on a READ row announces "save" (got save)
ok: PROBE: it is the LEFT (Save) label that is lit
ok: PROBE (AC 7a): a completed rightward swipe on a READ row opens the save prompt (found 1)
ok: PROBE (AC 7a): and the save prompt is actually visible
```

Two of those lines exist because a first run without them would have been weaker than it looked. The landing precondition is the gate's own rule that a swipe which misses the row proves nothing. The anti-vacuity control was added AFTER a first green run: `found 1` proves nothing unless the prompt is absent beforehand, so the absence is now asserted first and the count reads as a change rather than a constant.

### Step 4 — 2026-08-23 — CODE GREEN, VERIFICATION BLOCKED

Implementer pinned `model: "opus"`, agent id `a8d283aae067317e6`. Scope check clean: `git diff --name-only -- src scripts` added exactly the four declared files.

`pnpm typecheck` exit `0`. `pnpm test` exit `0`, `Tests 1098 passed (1098)`. Testid chosen for the note: `save-note`, the sibling of `save-error`, with no prior collision. Copy: `Already saved. This will update the existing save, not create a second one.`

**Plan defect 1, closed in-step: `ReaderItemList` has TWO callers, not one.** `demo.tsx` renders it as well, which neither the plan nor either review round checked (both verified `ReaderRow`'s callers, which is a different question). Declaring the prop required on `ReaderItemListProps` therefore fails the build outside this step's write scope:

```
src/app/_frontend/demo.tsx(1648,16): error TS2741: Property 'pendingSaveItemIds' is missing in type '{ ... }' but required in type 'ReaderItemListProps'.
```

Resolution: the prop is REQUIRED on `ReaderRowProps` and optional on `ReaderItemListProps` with a module-scope `NO_PENDING_SAVES` default. **The typecheck oracle is unharmed**, because it lives at the `ReaderRow` call site rather than on `ReaderItemList`'s prop line. `/demo` never shows the note, which is consistent with this branch's recorded decision to exclude the demo (commit `36711b8`).

**The oracle was mutation-checked by the session, independently of the implementer's own run.** `ReaderItemList.tsx` was copied aside (md5 `dd2f00f1cd2b70006b15aa33cc92adca`), the `pendingSaveItemIds={pendingSaveItemIds}` forward was deleted, and `pnpm typecheck` exited `2` with `ReaderItemList.tsx(243,14): error TS2741: Property 'pendingSaveItemIds' is missing ... but required in type 'ReaderRowProps'`. The file was restored from the aside copy, md5 re-verified identical, and typecheck returned to `0`. No `git checkout` was run at any point, which would have taken steps 1 to 3's uncommitted work with it.

**Plan defect 2, NOT closable in-step, and it is the reason this step is blocked.** Step 4's stated verification ("save an item via the swipe, then swipe the same row again before the outbox drains") cannot run, and step 8's gate ("save the same row twice via the rightward swipe") cannot either. **A save is terminal and removes the row from the list.** `reader.tsx` states it directly:

```
// Save is terminal (AC 21): the item leaves the unread view. Saved from
// the open sheet, defer that removal to the next article change / close
// (same as a sheet mark-read) so prev/next stays anchored; a list row
// save removes right away.
```

This was found by running the check rather than by reading, and it was found twice, because the first hypothesis was wrong. The probe first failed in Triage, so River was tried on the theory that River leaves read rows listed. River failed the same way:

```
ok: PROBE precondition: the River mode control exists
ok: PROBE precondition: the first rightward swipe opened the save prompt (found 1)
ok: PROBE control (AC 26): a NEVER-saved row shows no amend note (found 0)
FAIL: PROBE precondition: in River the saved row is STILL listed, so a second swipe is reachable (found 0)
```

River's exemption covers `'auto'`-source marks; a save is a MANUAL terminal mark, so it removes immediately in both modes. There is no Undo toast on a successful reader save (the `removeSave` Undo at `reader.tsx` belongs to the outbox surface), and a saved item is read, so no refetch returns it to the unread list.

**Consequence:** the anti-vacuity half of the probe passes and is real, so the note correctly does NOT render on a never-saved row. The presence half is unreachable from a list row, which makes `pendingSaveItemIds` on `ReaderRow` close to dead code as specified.

**What IS reachable, verified:** `ReaderArticleSheet.tsx` renders `SavePrompt` too, and a sheet save DEFERS removal, so saving the same article twice without closing the sheet is a genuine amend case. The plan threads the set to the row and not to the sheet.

Escalated to Nick as plan drift under implement-plan's adapt-versus-abort rule rather than adapted silently.

### Step 4 — 2026-08-23 — PASS, after Nick's decision

**Nick's decision: move the note to the sheet.** The plan was amended by its own pinned author (agent id `a68308e60a4f9d54b`, resumed) across step 4, step 8, step 9's confirmation, the AC 26 traceability row, the Risks section and Clarifications note 3. The step 4 implementer was then resumed at the same agent id, `a8d283aae067317e6`, to build it.

Scope check clean: `git diff --name-only -- src scripts` lists exactly the amended step's six files plus step 1's `shared.test.ts`.

**The sheet thread.** `ReaderArticleSheet.tsx` takes the same `pendingSaveItemIds` set under the same prop name and derives `.has(openItem.id)` locally, matching that file's own convention of receiving a keyed collection and indexing it (as it already does with `stateById` and `failedSaves`). Its prop is optional with the shared `NO_PENDING_SAVES` default, because `demo.tsx` renders the sheet too, the same second-caller shape that forced `ReaderItemList`'s prop optional.

**The note's copy was hoisted to one constant**, `AMEND_SAVE_NOTE` in `reader/shared.ts`, after the implementer flagged that two literals must otherwise be kept in step by hand while step 8's gate asserts the wording. Proved with one command rather than claimed:

```
$ grep -rn "update the existing save" src/
src/app/_frontend/reader/shared.ts:86:export const AMEND_SAVE_NOTE = 'Already saved. This will update the existing save, not create a second one.'
```

**Step 1's `rowSwipeAction` was proved undisturbed mechanically**, not asserted: `git diff -U1` on `shared.ts` shows the hoist as its own hunk at `@@ -44,2 +44,45 @@` with ZERO deleted lines, and every deletion in the file belongs to step 1's two later hunks.

`pnpm typecheck` exit `0`. `pnpm test` exit `0`, `Tests 1098 passed (1098)`.

**The typecheck oracle was mutation-checked a third time, after the sheet change**, to confirm it survived: removing the `pendingSaveItemIds` forward at `ReaderItemList`'s `ReaderRow` call site exits `2` with `TS2741: Property 'pendingSaveItemIds' is missing ... but required in type 'ReaderRowProps'`, restored from an md5-verified aside copy, back to `0`. No `git checkout` at any point.

**AC 26 proved on the reachable path**, by a probe seeded from `gate-swipe-feedback.mjs` lines 1 to 235, exit code `0`:

```
ok: PROBE precondition: the sheet opened on the row we are about to save twice
ok: PROBE precondition: the sheet save control opened the prompt
ok: PROBE control (AC 26): a never-saved article shows NO amend note in the sheet (found 0)
ok: PROBE precondition: the sheet is STILL open on the same article after the save, which is what defers the removal
ok: PROBE precondition: the prompt reopened for the second save
ok: PROBE (AC 26): the second save on the same article carries the amend note (found 1)
ok: PROBE (AC 26): and it says the save will be updated rather than duplicated (got "Already saved. This will update the existing save, not create a second one.")
ok: PROBE: the note copy carries no em-dash
```

**A property step 8 must handle, found by the probe rather than by reading.** The list row and the sheet BOTH render a `SavePrompt` for the same `savingItemId`, so an unscoped `[data-testid="why-input"]` locator resolves to two elements and Playwright's strict mode rejects it:

```
locator.fill: Error: strict mode violation: locator('[data-testid="why-input"]') resolved to 2 elements:
    1) ... aka getByTestId('unread-list').getByTestId('why-input')
    2) ... aka getByTestId('article-sheet').getByTestId('why-input')
```

Every locator in the probe is therefore scoped to `[data-testid="article-sheet"]`. Step 8's gate must do the same, or it will fail on a strict-mode violation rather than on the product.

### Step 5 — 2026-08-23 — PASS

Implementer pinned `model: "opus"`, agent id `a4e6abd2979f07cea`. Scope check clean: `git diff --name-only -- src scripts` unchanged from step 4's set.

**The className change.** The density ternary was the template literal's only interpolation, so it collapses to a plain string:

```
opacity-0 transition-opacity group-hover:opacity-100 group-hover:[&_button]:pointer-events-auto
focus-within:opacity-100 focus-within:[&_button]:pointer-events-auto
pointer-coarse:opacity-100 pointer-coarse:[&_button]:pointer-events-auto
```

The `justMarked` branch and the fine-pointer hover and focus reveal are byte-identical. The only remaining `density === 'condensed'` term in the file is the gridcell's `items-center` alignment, which is unrelated. The comment above the cluster asserted "the buttons stay visible ONLY in condensed density" and described the swipe pairing as covering unread rows only; both were false after this change and both were rewritten.

**RVBD-17 was REPRODUCED before the fix and resolved after it**, which is what makes this evidence rather than a claim. The probe keeps the gate's `precondition: this context really is a coarse-pointer device` assertion, because a fine-pointer context passes every check while the phone stays broken.

BEFORE, against unedited source, exit code `1`:

```
PROBE comfortable: {"hit":"p \"Summary text under the headline, which i\"","isButtonOrDescendant":false,"buttonPointerEvents":"none","clusterOpacity":0}
FAIL: PROBE (AC 8): at comfortable density ... (got p "Summary text under the headline, which i")
PROBE full: {"hit":"p \"Summary text under the headline, which i\"","isButtonOrDescendant":false,"buttonPointerEvents":"none","clusterOpacity":0}
FAIL: PROBE (AC 8): at full density ... (got p "Summary text under the headline, which i")
```

`elementFromPoint` at the Mark read button's own centre resolved to the summary `<p>` at BOTH densities. That is the defect, measured.

AFTER, exit code `0`:

```
PROBE comfortable: {"hit":"button[data-testid=mark-read] \"Mark read\"","isButtonOrDescendant":true,"buttonPointerEvents":"auto","clusterOpacity":1}
ok: PROBE (AC 8): at comfortable density ... resolves to the BUTTON
PROBE full: {"hit":"button[data-testid=mark-read] \"Mark read\"","isButtonOrDescendant":true,"buttonPointerEvents":"auto","clusterOpacity":1}
ok: PROBE (AC 8): at full density ... resolves to the BUTTON
```

Both densities asserted, because comfortable alone leaves full unproven and full is where the summary is tallest.

**Neither stated fallback was needed.** No stacking context was raised and the wash's gradient stops are untouched: the measured point sits at x=304 on a 390px row, inside the gradient's 74% opaque stop, so restoring `pointer-events-auto` was sufficient on its own.

`pnpm typecheck` exit `0`. `pnpm test` exit `0`, `Tests 1098 passed (1098)`.

**Carried to step 7 as an observation, not a defect.** The wash is now the only thing separating the buttons from the title text at comfortable and full, which is the original 2026-07-27 complaint's surface. The hit test is proven; whether a title truncates mid-word behind the now-visible cluster at those densities has not been looked at.

### Step 6 — 2026-08-23 — PASS

Implementer pinned `model: "opus"`, agent id `ae576e92196fd0ab2`. Scope check clean: `git diff --name-only -- src scripts` added exactly `scripts/gate-swipe-feedback.mjs`.

**Gate run by the session, independently of the implementer's own runs.** Exit code `0` captured directly, `gate-swipe-feedback: all assertions passed`, **116 ok / 0 failures**, against a baseline of 98 ok / 5 failures after step 2. The implementer ran it three consecutive times first, all `EXIT=0 ok=116 fail=0`, which is the check against warm-server determinism.

**(a) Read-row block.** The two motion assertions inverted to assert the row follows the finger and announces `unread`. The third, `item A: the no-op swipe leaves the row in place`, was DELETED rather than inverted, and replaced by four assertions, because a single "still listed" check is exactly what went vacuous after step 2:

- the unread commit leaves the row IN the list, since only a read commit slides a row out
- the row's toggle offers `mark-read` again
- the row UN-DIMS in place, measured `0.6 -> 1`, so the commit is visible on the row and not only on its toggle
- the unread count goes UP by exactly one, measured `8 -> 9`

Two supporting preconditions were added, and both exist because without them an assertion could red for the wrong reason: the read row is really dimmed before the swipe (else the un-dim measures from nothing), and the save prompt closed again before the leftward swipe (`onTouchStart` returns early while a row's prompt is open). The landing precondition was kept with its message corrected, since "no-op swipe" is now false. The trailing `NOT GATED` note about a branch that no longer exists was deleted.

**(b) Unread-fill block** re-aimed leftward and onto `[data-reveal-right]`. Both fill assertions green with the intended colours:

```
ok: AC 5 negative precondition: the gesture really is the UNREAD action (got unread)
ok: unread reveal is filled river blue, the same axis as read (rgb(14, 77, 110) vs rgb(14, 77, 110))
ok: unread reveal is NOT ember, which the brief reserves for save alone
```

**(c) Density block**: the comfortable and full assertions inverted from `0` to `1`. **The condensed assertion is untouched, proved mechanically rather than by reading**: `git diff scripts/gate-swipe-feedback.mjs | grep "condensed density on touch"` returns nothing, so the line does not appear in the diff at all. That assertion is what keeps the two new ones from being vacuous.

**(d) Eight new assertions for AC 7a**, placed before the leftward toggle because that toggle stops the row being a read row. They carry the anti-vacuity control the session's step 3 probe established (`no save prompt is open BEFORE the rightward swipe`), a landing precondition, the shift, the announced action, the ember fill, the negative colour check, the lit Save label, and the prompt opening. Their prompt locators are scoped to `[data-testid="unread-list"]`, per the strict-mode trap step 4 found.

**Nothing was weakened or deleted to reach green**, and the implementer reported no assertion it believed wrong about the product.

**Five comments outside the four named parts were stale in ways a symbol sweep would not catch**, and were corrected: the file header's item B description (it advertised the opposite contract), the `ITEM_COUNT` rationale, the item C River note, the `dragHold` `dir` docblock, and the "legitimate no-op" note in the uncovered-transition-reset block.

**One scope note on the new count assertion.** `item A: the unread count goes UP by exactly one` counts unread rows in the RENDERED virtual window, not the feed total, because the sidebar badge carrying the real total is unmounted on a mobile viewport. That is sound here (an `unread` mark neither removes a row nor refetches the list, and there is no scroll between the two samples) and the helper's docblock now says so.

### Step 7 — 2026-08-23 — PASS

Implementer pinned `model: "opus"`, agent id `af8ba8bb42ac6c93f`. Scope check clean: `git diff --name-only -- src scripts` added exactly `scripts/gate-pwa-touch.mjs`.

**Gate run by the session.** Exit code `0` captured directly, `gate-pwa-touch: PASS`, **43 ok / 0 failures**. The implementer ran it three consecutive times first, all `EXIT=0 ok=43 fail=0`.

**The condensed pin is gone, proved by the step's own command.** `grep -n "density-condensed" scripts/gate-pwa-touch.mjs` returns NOTHING (exit 1). No legitimate hits remain either: the unchanged condensed assertion reaches that testid through the `clusterOpacityAt` helper, which builds the selector as `[data-testid="density-${tier}"]`, so the literal string only ever existed in the pin this step removed.

**The step's stated success string is wrong, and it does not matter.** The plan says this gate prints `all assertions passed`; that is `gate-swipe-feedback.mjs`'s wording. This gate prints `gate-pwa-touch: PASS`. The reporting line was NOT changed to match the plan's prose, which is correct: a command check passes on its exit code, not on a string in its output, and both gates share the same exit-code contract. Recorded here so a later reader does not treat the mismatch as a defect.

**The assertion inverted, and the one that makes the AC real.** The comfortable assertion now asserts the cluster is visible, and a NEW hit-test assertion asserts what visibility alone cannot:

```
ok: item 5 (RVBD-17): ... ({"found":true,"hit":"button[data-testid=mark-read] \"Mark read\"","isButtonOrDescendant":true,"pointerEvents":"auto"})
```

That matches step 5's AFTER probe exactly, against a recorded BEFORE of `p "Summary text under the headline, which i"` with `pointerEvents: "none"` at the same point. The distinction is the whole lesson of RVBD-17: the old code had `opacity: 0` AND `pointer-events: none`, so an opacity-only assertion would have passed the moment someone set opacity without fixing pointer-events.

Two preconditions were added to keep it from being vacuous: that the Mark read button is really laid out at comfortable, and that the checks below really run at comfortable (`aria-pressed`). **The second one replaces the deleted density click with a PROOF rather than an action**: the reader is already at comfortable from the assertion above, so the gate asserts that instead of assuming it.

The condensed assertion is byte-identical, proved mechanically: `git diff scripts/gate-pwa-touch.mjs | grep "at condensed density"` returns nothing.

**The `gate-save.mjs` correction survives verbatim**, as the step requires. It records that an earlier version of the comment blamed a "pre-existing defect unrelated to this batch" and pointed at `gate-save.mjs`, that this was FALSE and disproved by experiment, and that `gate-save.mjs` fails for a different reason (a fine-pointer context, where the cluster was always hover-gated). The item 5 header comment, which still advertised the old density-scoped contract, was corrected too.

**`item 6b` passed unmodified at comfortable**, all five assertions, which was the check most at risk from a now-interactive cluster. It does not eat the pad tap because the container keeps `pointer-events-none` and only `[&_button]:pointer-events-auto` is lifted, so the wash and the gaps still fall through to the row. `mark-read.click()` ran at COMFORTABLE and dropped the row from the list, which is the AC 9 outcome the condensed pin used to hide.

### Step 8 — 2026-08-23 — PASS

Implementer pinned `model: "opus"`, agent id `a81939f9ad4f23241`. Scope check clean: `git diff --name-only -- src scripts` unchanged from step 7's set.

**Gate run by the session.** Exit code `0`, `gate-swipe-feedback: all assertions passed`, **125 ok / 0 failures**, against step 6's baseline of 116. The implementer ran it twice consecutively first, both `EXIT=0 ok=125 fail=0`. Nine lines added: the three named assertions plus six preconditions. No existing assertion was weakened, deleted or re-aimed.

**The three named assertions, green, with their real measured values:**

```
ok: AC 26 outbox-one: saving the same item twice leaves exactly ONE outbox entry (found 1)
ok: AC 26 count-one: and exactly ONE saves document for that (user, item) pair, counted in the database rather than read off the UI (countDocuments 1)
ok: AC 26 second-why-line: the surviving save carries the SECOND why-line, so the amend rewrote the capture instead of keeping the first (got "second why-line, 1787530741588, the one that must survive the amend")
```

Step 9's mutation 4 cites the third by the prefix `AC 26 second-why-line:`.

**The anti-vacuity precondition is load-bearing for all three.** `AC 26 precondition: the FIRST save landed and carries why-line one` proves two saves actually happened. Without it, a single save would satisfy both count-one and second-why-line while proving nothing about amending at all.

**The count is scoped to a real `(user, item)` pair, not to the item.** The user id is resolved from the fixture reader's email first, and that resolution is itself asserted:

```
ok: AC 26 precondition: the fixture reader swipe-1787530741588@riverbed.test resolves to a users row, so the count below is scoped to a (user, item) pair rather than to an item
```

The query is `{ user: amendUser._id, item: new ObjectId(amendId) }` against `db.saves`, read with a fresh `MongoClient` because the file's own `cl` is closed after the rate-limiter reset at the top. The outbox half reads `GET /app-reader/outbox` through the logged-in context and filters on `itemId`.

**Placement, and why it is the last block in the file.** It runs after every other assertion, so the row it consumes, the reader reload it performs and the open sheet it leaves cannot red anything earlier. It reuses the already-logged-in context rather than opening a fourth OTP login against the shared login rate limiter, and it starts with an explicit `goto` rather than trusting prior page state, because the sub-threshold block's drag is also a tap and can leave the sheet open.

**One deliberate design choice aimed at step 9.** The waits are bounded polls rather than sleeps, and the outbox poll RETURNS what it has at the deadline instead of throwing. That is on purpose: under mutation 4's frozen `why`, the gate must red the `second-why-line` ASSERTION rather than crash before reaching it. That run will spend the full timeout first.

### Step 9 — 2026-08-23 — PASS, four mutations, four recorded red runs

Performed by the SESSION, not delegated: running a gate is a session duty, and a mutation test is a gate. **Every file was copied aside first and restored from that copy. `git checkout` was never used**, because it would have taken steps 1 to 8's uncommitted work with it. Every restore is md5-verified against its aside copy below.

**Mutation 1 — revert `rowSwipeAction`'s left-read cell to `null`.** `gate-swipe-feedback.mjs` exit `1`, **116 ok / 9 failures**. The named target redded, with the whole unread-commit group behind it:

```
FAIL: item A: a left swipe on an ALREADY-READ row FOLLOWS the finger, because it has something to commit (shift 0px)
FAIL: item A: and it announces "unread", the other end of the axis a left swipe always toggles (action null, opacity 0)
FAIL: item A: the 'unread' action COMMITS, and the row's toggle offers Mark read again (mark-read 0, mark-unread 1)
FAIL: item A: and the row UN-DIMS in place ... (opacity 0.6 -> 0.6)
FAIL: item A: the unread count goes UP by exactly one (0 -> 0)
```

**Mutation 2 — revert `rowSwipeAction`'s right-read cell to `'unread'`.** Exit `1`, **114 ok / 11 failures**, redding the AC 7a read-row save group:

```
FAIL: AC 7a: and the rightward gesture on a READ row announces "save", not "unread" (got unread)
FAIL: AC 7a: the read row's rightward reveal is filled --ember-strong ... (rgb(14, 77, 110) vs rgb(168, 85, 23))
FAIL: AC 7a: releasing that swipe past the threshold opens the save-with-why prompt on a READ row (found 0)
```

**Mutation 3 — revert ONLY the hit-test fix, not the visibility.** This is the one the plan flagged as needing care, and it was performed as specified: `pointer-coarse:opacity-100` was KEPT and only `pointer-coarse:[&_button]:pointer-events-auto` was removed. `gate-pwa-touch.mjs` exit `1`, **exactly ONE failure**, and the result is the cleanest evidence in this phase:

```
FAIL: item 5 (RVBD-17): at comfortable density a tap at the Mark read button's own centre resolves to the BUTTON, not the summary beneath it ({"found":true,"hit":"p \"Summary text under the headline, which i\"","isButtonOrDescendant":false,"pointerEvents":"none"})
ok:   item 5: at comfortable density the row actions are visible too, so the taller densities are not condensed-only (opacity 1)
```

The opacity assertion stayed GREEN while the hit-test assertion redded. That is the whole point of AC 9: a visible cluster and a tappable one are different claims, and an opacity-only gate would have passed this mutation.

**Mutation 4 — freeze `why` and `renderedMarkdown` inside `keepFilename`.** `pnpm typecheck` stayed at `0` under the mutation, so the widened parameter type compiles as the plan said. `gate-swipe-feedback.mjs` exit `1`, **124 ok / exactly ONE failure**:

```
FAIL: AC 26 second-why-line: the surviving save carries the SECOND why-line ... (got "first why-line, 1787531166281")
ok:   AC 26 outbox-one: saving the same item twice leaves exactly ONE outbox entry (found 1)
ok:   AC 26 count-one: and exactly ONE saves document for that (user, item) pair ... (countDocuments 1)
```

**This run is the empirical confirmation of the plan's own amendment.** Round 1's review found that the ORIGINAL mutation 4 (an unconditional create) could not red anything, because the route's existing catch re-finds and updates. The replacement targets the one site that is mutatable, and the two defence-in-depth assertions stayed green under it exactly as the plan predicted they would. The count-one assertion is therefore confirmed to have no single-site mutation, which is recorded rather than treated as a gap.

**Restores, all md5-verified against their aside copies:**

- `src/app/_frontend/reader/shared.ts` → `00c87b5f64f66d5acfbe78a7263932e6`
- `src/app/_frontend/reader/ReaderRow.tsx` → `10aafe0a61686f83da246b5e9b867fe8`
- `src/app/app-save.ts` → `22df7cd057b6042f4cef83fc27b1a96b`

`git diff --name-only -- src/app/app-save.ts` is EMPTY, confirming that file returned to its committed state and carries none of this phase's changes.

### Step 10 — 2026-08-23 — PASS, phase close

All run by the session, after every mutation from step 9 was restored and md5-verified.

`pnpm typecheck` exit `0`. `pnpm test` exit `0`, `Test Files 69 passed (69)`, `Tests 1098 passed (1098)`.

Seven gates, each with its exit code captured directly:

| Gate | Exit | ok | fail |
|---|---|---|---|
| `gate-swipe-feedback.mjs` | 0 | 125 | 0 |
| `gate-pwa-touch.mjs` | 0 | 43 | 0 |
| `gate-demo-swipe.mjs` | 0 | 11 | 0 |
| `gate-demo-reading.mjs` | 0 | 84 | 0 |
| `gate-save.mjs` | 0 | 54 | 0 |
| `gate-density.mjs` | 0 | 15 | 0 |
| `gate-mode.mjs` | 0 | 19 | 0 |

**`gate-demo-swipe.mjs` passed UNMODIFIED**, as the plan predicted on 2026-08-21: `git diff --stat scripts/gate-demo-swipe.mjs` is empty. Its only committed swipe travels leftward on an unread row, an unchanged cell of the table.

`gate-mode.mjs` is on the list because it covers the `justMarked` in-row Undo, the one cluster affordance whose visibility rule step 5 does NOT change. It is green.

**An em-dash sweep was run over the whole diff and deliberately produced no change.** `git diff -- src scripts | grep '^+' | grep -c '—'` returns 10, all of them inside code comments. That matches the codebase: 195 committed files under `src/` already carry an em-dash in a comment. The project rule governs copy, meaning UI strings, seed and fixture text, admin labels and client-facing writing, and the one UI string this phase adds is clean, asserted by the step 4 probe's `the note copy carries no em-dash`. Recorded so a later reader does not read the 10 as an oversight.

### review-code — 2026-08-23 — two rounds, closed at zero blocking

Reviewer pinned `model: "opus"`, agent id `a4bc84adf49cab2d9`, resumed for round 2 so it checked its own findings' fixes with round 1's context intact. Not escalated to Fable: the diff touches reader UI and gates, and `app-save.ts` is not in it.

**Round 1, commit `dd892cd`: 3 BLOCKING, 6 advisory.** All three were assertions or claims that were green for a reason other than the one they stated. No documentation finding was demoted, because all three carried a check form.

Each fix was routed back to the pinned implementer that wrote the step it landed in, resumed at the agent id this log records, and **each arrived mutation-proven**. Those three red runs are recorded here because they exist nowhere else in the repo:

**Finding 1, the amend note had no oracle anywhere**, while `AMEND_SAVE_NOTE`'s own docblock promised that step 8's gate asserted its wording. The check was `grep -rn "save-note\|Already saved" scripts`, which exited 1 with no output. Fixed by agent `a81939f9ad4f23241` with three assertions in the AC 26 sheet flow. Its mutation changed the copy from "update the existing save" to "replace the existing save", a non-empty mutation chosen deliberately because an empty string would also be caught by a presence check:

```
EXIT=1, 135 ok / 1 fail
FAIL: AC 26 note-wording: ... (got "Already saved. This will replace the existing save, not create a second one.")
```

`note-absent` and `note-present` both stayed green, which is what proves the WORDING is gated and not merely the testid.

**Finding 2, the AC 7a label assertion read opacity slots, not text.** Its message named the label's content while its predicate checked which slot was lit. Fixed by agent `ae576e92196fd0ab2` with eight assertions, four label-text and four icon, one pair per direction-and-state combination. The icon was gated too, unprompted and correctly, because a mutation swapping only icons would have survived a text-only fix. Its mutation reverted the two reveal spans to their pre-phase form:

```
EXIT=1, 129 ok / 4 fail
FAIL: AC 6: a rightward swipe on a READ row is labelled "Save" too, not "Unread" (got "Unread")
FAIL: AC 6: and it carries the Bookmark icon on a read row as well (got ["lucide-undo2","lucide-undo-2"])
FAIL: AC 6: a leftward swipe on a READ row is labelled "Unread", the other end of the same axis (got "Mark read")
FAIL: AC 6: and it carries the Undo2 icon rather than CheckCheck (got ["lucide-check-check"])
```

`got "Unread"` on a rightward gesture is the defect made visible: the label promised Unread over the ember save fill while the release opened the save prompt. The two UNREAD-row assertions stayed green, and round 2 confirmed that is correct discrimination rather than decoration, since the reverted branches diverge only at `isRead === true`.

**Finding 3, the full-density hit test was recorded as gated and was not.** `markReadHitTest` was parameterless and called once, at comfortable. Fixed by agent `af8ba8bb42ac6c93f`, which also added an explicit `density-comfortable` restore click because the block now ends at full. Its mutation kept `pointer-coarse:opacity-100` and removed only `pointer-coarse:[&_button]:pointer-events-auto`:

```
EXIT=1, 20 ok / 2 fail
FAIL: item 5 (RVBD-17): at comfortable density ... ({"hit":"p \"Summary text under the headline, which i\"","isButtonOrDescendant":false,"pointerEvents":"none"})
FAIL: item 5 (RVBD-17): at full density, where the summary is tallest ... ({"hit":"p \"Summary text under the headline, which i\"","isButtonOrDescendant":false,"pointerEvents":"none"})
```

**All three opacity assertions stayed green in that same run.** A gate carrying opacity evidence alone would have reported the mutated build as healthy, which is the finding restated as a measurement.

**Round 1 was classified as SLOW PROGRESS, not a stall**: three distinct findings, three fixes that each hold under their own mutation, and no fix carrying the next defect.

**Round 2, commit `88c42b5`: 0 BLOCKING, 5 advisory. APPROVED.** The reviewer verified each fix rather than accepting the report, and settled two claims empirically that had been asserted: a lucide icon contributes no text nodes (probed against the real DOM and confirmed structurally against `lucide-react@0.563.0`), and the icon oracle uses `Array.prototype.includes` for exact token equality, so near-neighbour icons produce disjoint token sets and no wrong-icon swap can pass.

**Session verification after the fixes**, run independently of both implementers and the reviewer: `gate-swipe-feedback.mjs` exit `0` with 136 ok / 0 fail, `gate-pwa-touch.mjs` exit `0` with 45 ok / 0 fail, `pnpm typecheck` exit `0`, `pnpm test` exit `0` at 1098 tests. `git diff dd892cd..88c42b5 --stat -- src` is EMPTY, confirming every mutation used to prove a fix was restored byte-identical.

**Eleven advisories across the two rounds are recorded in `docs/review-findings.md` and were not looped on.** Three are worth a follow-up and are named in the PR body: `AC 26 note-absent` can read green when no prompt opened at all, `confirmSheetPrompt` reintroduced a crash-instead-of-red path the same block guards against elsewhere, and `AC 26 note-present` is the one new assertion with no red run behind it.

## Review log

- 2026-08-23 — review-plan round 1 — changes requested — 2 blocking / 4 advisory
- 2026-08-23 — review-plan round 2 — approved — 0 blocking / 2 advisory
- 2026-08-23 — review-code round 1 (commit `dd892cd`) — changes requested — 3 blocking / 6 advisory
- 2026-08-23 — review-code round 2 (commit `88c42b5`) — approved — 0 blocking / 5 advisory
