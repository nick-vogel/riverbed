---
title: Optimistic mutations — shared helper for the reader's hot-path actions
status: approved
asana: 1217205499524558
created: 2026-08-05
updated: 2026-08-05
---

# Optimistic mutations — shared helper for the reader's hot-path actions

Source evaluation: `personal/riverbed/2026-08-05-optimistic-ui-evaluation.md` (vault), summarized on
Asana `1216891977513219`. Line references read against `main` at `e215933`; `reader.tsx` is
byte-identical on `main`, `chore/carried-advisories` and `HEAD`, so the citations hold on either.

## Problem / Goal

Riverbed applies its optimistic pattern to the rare, destructive actions (mark-all-in-scope, delete
folder, remove save) and leaves the frequent, cheap ones server-first: mark read/unread awaits an
auth lookup plus three sequential data operations (`findByID` on items, `find` on item-states, then
`update` or `create`) before any pixel changes; save awaits a live article extraction with no
pending state; and the settings PATCHes update locally but cannot roll back. That is backwards from
where latency is felt — the hot path is the slow-feeling one. The same server-first shape also
carries two real bugs: a failed mark is completely silent (`reader.tsx:2208`), and a double-tap
double-decrements the sidebar unread count because `wasRead` is read from a stale closure inside the
async body (`reader.tsx:2213`, same shape at `:2325` for save).

The goal is one shared client-side mutation helper — apply the local change first, send, roll back
and surface on failure, and coalesce concurrent calls per key — and the conversion of the hot-path
call sites onto it. The helper closes the silent-failure and double-decrement bug classes by
construction rather than per site, which is why the fix is structural and not four separate patches.

## User stories

- **As a phone reader triaging my feeds,** I want a swipe-to-mark-read to carry the row off-screen
  with the gesture, so that working through a list feels like flicking items away rather than
  waiting on a spinnerless pause per item. → AC 2, 5, 6, 10
- **As a reader,** I want a mark that failed to tell me so and put the item back, so that I never
  silently lose track of what is read and what is not. → AC 3, 4, 9, 10
- **As a reader capturing with a why-line,** I want the save prompt to close the moment I confirm,
  the pending capture to show in the Outbox badge right away, and a failed save to hand me back my
  typed why-line instead of eating it, so that capture is fast and never lossy. → AC 11, 12, 13,
  15, 16
- **As a reader adjusting settings,** I want a theme/layout/density change that failed to save to
  revert and say so, rather than silently showing me a setting the server never kept. → AC 18
- **As a reader organizing feeds,** I want renames and folder moves to paint instantly and only
  bounce back with an explanation when the server refused, so that a drag-drop never reads as a
  rejected drop while actually succeeding. → AC 19, 20
- **As Nick-as-operator,** I want every converted mutation flowing through one helper with tested
  rollback and in-flight semantics, and the existing analytics and demo surfaces provably
  untouched, so that the next mutation bug is a structural impossibility rather than a
  per-call-site memory test. → AC 1, 7, 8, 14, 17, 21, 22 *(infrastructure)*

## In scope

- A shared client-side mutation helper (own module, unit-tested): apply local patch → send → roll
  back + surface on failure → coalesce concurrent calls on the same key, per the semantics fixed in
  AC 1.
- Converting **mark read/unread** — the `mark` function (`reader.tsx:2200`) and all twelve of its
  call sites (enumerated in AC 7).
- Swipe-commit motion for the **mark-read commit only**: the row slides out in the gesture
  direction instead of springing back to centre and then vanishing (Nick, 2026-08-05).
- Converting **save** (`doSave` at `reader.tsx:2305`), preserving v1 AC 23 fallback-warning
  semantics and the deferred-removal behavior for the open article sheet.
- Converting the **four settings PATCHes** (theme, layout, density, default mode;
  `reader.tsx:2137`–`2192`), adding the rollback and error surface they currently lack.
- Converting **rename feed, rename folder, move feed** (`reader.tsx:1589`, `:1609`, `:1596`).
- Closing the two evaluation bugs (silent mark failure; stale-closure double-decrement) with
  regression tests.
- One baseline production latency reading for `POST /app-items/mark`, recorded before
  implementation.

## Out of scope

- **The already-optimistic call sites** (mark-all-in-scope, remove save, delete folder, retry save).
  Their undo and partial-failure logic is hard-won and working; consolidating them onto the helper
  is deferred indefinitely — reopen only if one of them regresses. AC 21 asserts they are unchanged.
- **Slide-out MOTION for the two swipe commits that do not remove a row** (the mutations
  themselves are in scope and are converted — see AC 7). `rowSwipeAction` (`reader/shared.ts:128`)
  returns three outcomes: left-on-unread = `read`, right-on-read = `unread`, right-on-unread =
  `save`. Only `read` removes the row, so only `read` gets slide-out motion; `unread` and `save`
  keep today's settle-back exactly (AC 5). The swipe mark-unread call site (`reader.tsx:4667`) is
  still converted onto the helper like every other mark path.
- **`createFolderAndMove` (`reader.tsx:1710`) and `unsubscribe` (`:1734`).** `createFolderAndMove`
  is a FOURTH feed-move path, emitting the same `'Move did not save. Try again.'` message as the
  converted `moveFeed`, and it stays server-first. Named explicitly so the drag-drop move reading
  as optimistic while the new-folder move does not is a recorded decision, not an oversight.
  Reopen if the inconsistency shows up in use.
- **The `/demo` save path.** `demo.tsx` passes its own `confirmSave` into the shared `SavePrompt`
  (`demo.tsx:313`, `:371`) and fires `demo_save`, not `save_created`. It stays byte-identical in
  behavior; AC 17 asserts it.
- **kick-refresh, OPML import, add feed.** Correctly server-first (the outcome is genuinely unknown
  client-side); the evaluation explicitly keeps them as they are.
- **TanStack Query or any fetch-layer replacement.** The hand-rolled fetch layer stays; rejected in
  the evaluation as far larger than the problem.
- **Server-side latency work on `/app-items/mark`** (collapsing its three data operations).
  Separate concern; if the AC 8 baseline reading is egregious, it becomes its own backlog task.
- **Offline queueing / PWA background sync.** Different problem (durability, not latency); no home
  yet — becomes a backlog task only if Nick raises it.

## Acceptance criteria

### Phase 1 — helper + mark read/unread (the hot path)

1. A mutation helper module exists (its own file, not inside `reader.tsx`) with vitest unit tests
   covering, at minimum: the local patch applies before the request is sent; a non-ok response
   rolls back and invokes the failure surface; a network rejection does the same; and the
   coalescing rule holds.

   **The coalescing rule (Nick, 2026-08-05), with both operands defined and the same-key ordering
   fixed, because the policy alone is ambiguous:**
   - **Key = route + target entity id + the field group being written.** The first two alone are
     not enough, and the collisions are real in phases 2 and 3, not hypothetical: all four settings
     PATCH the same `` `/api/users/${userId}` `` (`reader.tsx:2152`, `:2164`, `:2175`, `:2186`), and
     feed rename and feed move both PATCH the same `` `/api/subscriptions/${subscriptionId}` ``
     (`src/lib/feedManageActions.ts:7`, `:18`). Keyed on route+id alone, a density change would
     drop behind an in-flight theme change and a move would drop behind a rename. Including the
     field group makes theme/layout/density/mode four keys and rename/move two. For marks the
     field group is constant, so the key is `/app-items/mark` + `itemId` — never the route alone,
     or a `read` on item A would suppress a `read` on item B, which is the rapid-flick sequence
     Story 1 describes.
   - **Intent = the full argument tuple that determines both the request body and the local
     patch** — for `mark` that is `(action, source)`, not `action` alone. `source` ('manual' vs
     'auto', `reader.tsx:2200`) changes client behavior without changing the request, so a manual
     read must NOT be dropped behind an in-flight River auto-read (`:2360`); the row it should
     remove would survive. `undo` and `unread` are distinct `MarkAction` values (`reader.tsx:133`)
     with identical server effect but different client effect, so they are distinct intents too.
   - **Same key, DIFFERENT intent: SERIALIZED — the second request is not dispatched until the
     first settles.** Not merely "sent in order". `/app-items/mark` is a read-modify-write
     (`findByID` + `find` + `update`-or-`create`, `app-items.mark.ts`), so two in-flight marks on
     one item can terminate on the wrong `readAt` and AC 4's oracle would fail nondeterministically.
   - **A dropped duplicate RESOLVES with the in-flight call's outcome; it never hangs and never
     resolves early.** `markReadWithUndo` (`:2272`) awaits `mark` before firing its toast, so a
     dropped call that resolved immediately would toast before the server answered.
   - **The `send` callback's failure signal is explicit, not inferred from a `Response` shape.**
     Not every transport returns one: `renameSubscription` and `moveSubscriptionFolder` return
     `Promise<boolean>` (`src/lib/feedManageActions.ts:6`, `:17`), so a helper testing `result.ok`
     would read both `true` and `false` as failure and roll back every successful rename. Define
     `send` as failing when it rejects OR resolves a falsy/non-ok value, and cover a
     boolean-returning transport in the unit tests.
   - **A queued write rolls back to the last CONFIRMED-GOOD value, not to the value it saw at call
     time.** From `light`, pick `dark` (PATCH1), pick `system` (queued, sees `dark`); if both fail
     — the ordinary server-outage case — rolling PATCH2 back to `dark` would strand the UI on a
     value the server never accepted. It rolls back to `light`.

   So `read`+`read` on one item collapses to one request and one count adjustment; `read`+`unread`
   serializes and the Undo path (`:2288`) still works; `read` on A and `read` on B never interact.
   Verify: `pnpm vitest run` on the helper's test file, one test per clause above — including the
   cross-item case, the manual-behind-auto case, the serialization case (assert the second request
   is not issued until the first settles), and a same-route different-field-group case standing in
   for settings and subscriptions. Each test recorded as failing when its clause is broken.
2. Marking an item read or unread applies its full visible change — row read-state, dim, sidebar
   unread counts, **and, on every non-swipe path, removal of the row from the unread list under the
   existing manual/auto and deferred-sheet-removal semantics (`reader.tsx:2220`-`2235`)** — before
   the server responds. The swipe path is the one exception: AC 5 defers its unmount to the end of
   the slide. Verify: browser gate (`serviceWorkers: 'block'`, see Constraints) with
   `/app-items/mark` delayed ≥2s; assert the count, read-state and row removal all land **while the
   request is still open**. That "before the response" assertion is the gate's oracle; the 150ms
   perceptual budget is a walkthrough criterion, not a timing assertion, because Playwright's poll
   granularity puts 150ms at the noise floor.

   **Drive the removal assertion from a LIST ROW WITH NO ARTICLE SHEET OPEN.** Three sibling paths
   correctly do not remove, and pointing the gate at any of them asserts behavior the spec forbids:
   the River auto path leaves the row dimmed in place (`source === 'manual'` guard, `:2220`); the
   shared `readToggle` (`:2260`) and the `m` key both take the deferred `pendingSheetRemovalRef`
   branch when the sheet is open (`:2226`, sheet paths at `:2800` and `:5043`); and `m` in Recently
   Read un-reads instead (`:2822`).
3. A failed mark (500 or network failure) restores the prior visible state (row back or undimmed,
   counts back) and shows an error toast. No path returns silently **except as amended below**,
   replacing the current `if (!json?.ok) return` at `reader.tsx:2208`.

   Verify: browser gate forcing a 500 on the route, driven from a MANUAL path (a list row with no
   article sheet open, per AC 2's rule); assert the toast and the restored state. **Plus a second
   case driving the River AUTO path** (River mode, a row scrolled fully past, the route failing):
   assert that NO error toast appears, and that the full prior visible state is restored — unread,
   undimmed, sidebar count back, and no in-row Undo affordance. Mutation check for the second
   case: delete the `source === 'auto'` early return and show it failing. Without that second
   case the exception has no oracle at all, and an implementation that still toasts, or one whose
   early return also skips the rollback, would both pass.

   **Amended 2026-08-05 (Nick), during phase 1's code review — the River AUTO-mark rolls back but
   does not toast.** Every other path keeps the clause above in full. The auto path is exempt for
   a reason the original wording did not anticipate: a River auto-mark is not an action the user
   took, and it fires once per row scrolled past, so a single scroll through thirty items on a
   dead connection queues thirty error toasts and buries the manual failure that actually needs
   attention. The rollback still runs, so the row correctly stays unread and the count stays
   right; only the toast is suppressed. Implemented as an early return in `mark`'s shared
   `onError` when `source === 'auto'`.

   **Scope, stated precisely because the reasoning above describes only one of the three sites it
   covers.** The exception keys on `source === 'auto'`, so it applies to the scroll-past observer
   AND to the two River sheet advances. The flood argument belongs to the observer; the sheet
   advances are included because there too the mark is incidental to the action the user took
   rather than the action itself.

   **The rollback must restore the FULL prior visible state, including the in-row Undo badge**
   that River's auto-read attaches (`justMarked`). That badge was originally written by
   `autoMarkRead` outside the mutation, so it survived the rollback and left a pinned Undo control
   on a row that was unread again — with no toast to explain it, once this amendment landed. It is
   now applied and rolled back inside the mutation like everything else.

   **This is the only failure surface this spec suppresses.** Every phase 2 and phase 3 call site
   surfaces its failure; any further suppression is a spec change, not a precedent to follow.

   This is recorded here rather than in a code comment deliberately. An acceptance criterion
   narrowed by a comment stops being the contract, and this project has already refused that move
   once, when AC 5's slide-out was deferred rather than quietly redefined.
4. Two rapid mark actions on the same item cannot mis-adjust the sidebar unread count: after any
   quick double-tap sequence the count equals the count from a fresh `loadUnread`. Regression test
   for the stale `wasRead` closure at `reader.tsx:2213`. Verify: unit tests driving two overlapping
   calls against a delayed send, covering **both** real double-tap shapes — `read`+`read` (the
   coalesced case, exactly one net decrement) and `read`+`unread` (which is what a real double-tap
   on the toggle now produces, since the optimistic apply flips `isRead` at `:2260` between the two
   taps; correct answer is zero net change).
### Phase 1b — the mark-read swipe slides out

Split out of phase 1 on 2026-08-05, after four review rounds each found a defect in the same
mechanism and three of them found it inside the previous round's fix. The row's DOM and its animation
have to outlive the gesture, but the swipe machinery was built on one shared ref scoped to the active
gesture — a design problem, not a coding one, so it was planned separately against real code rather
than patched a fifth time. **Phase 1b must land before phase 3**, since the final phase may not leave
open ACs.

5. A committed **mark-read** swipe slides the row off-screen in the gesture direction; the surface
   never travels back through its resting position first, and the row unmounts when the slide has
   ended **and** the mark has settled ok. **Both, never either alone** (amended 2026-08-05, phase
   1b): a mark still in flight or failed keeps the row listed, because removing on the animation's
   settle clock (180ms when this was written, 240ms since 2026-08-06) would drop the row before the
   outcome is known and a failure could then no longer put
   it back, which is an AC 3 violation on this exact path. A row therefore stays listed for the
   slide OR the round trip, whichever is longer. **The row is inert for that whole window** — a tap
   on the slot it still occupies must neither settle it back nor open the article.
   A committed `unread` or `save` swipe, and any under-threshold or no-op gesture, settle back
   exactly as today. Verify: touch-emulation gate sampling the surface transform **during the
   commit animation on a still-mounted node** — never after unmount, and never post-settle, per the
   trap recorded at `scripts/gate-swipe-feedback.mjs:18`. **The oracle must be a direction and
   magnitude predicate, not "the transform is non-zero": a settle-back is ALSO non-zero
   mid-animation, decaying from the gesture offset toward 0 over `SWIPE_SETTLE_MS` (**240ms** since
   the 2026-08-06 attended walkthrough, was 180ms; `reader.tsx:280`). Assert |dx| strictly
   increasing across samples, or |dx| exceeding the row
   width — the predicate is the whole gate, not a tolerance detail.** The mandated mutation-check
   is reverting the slide-out to a settle-back and showing the gate fail; it may not be waived. The
   subjective feel closes on the attended walkthrough.
6. The post-swipe Undo toast still restores the row to the list (existing `markReadWithUndo`
   contract), including when the optimistic removal has already run. Verify: extend
   `scripts/gate-swipe-feedback.mjs` (the row-swipe gate — not `gate-sheet-swipe.mjs`, which covers
   the article sheet's pager). Driven both BEFORE and AFTER the exit completes: the two take
   different paths, and only one of them was ever exercised.

### Phase 1 — helper + mark read/unread, continued

7. All twelve `mark(...)` call sites route through the helper: the shared read toggle (`:2260`),
   swipe mark-read (`:2272` via `markReadWithUndo`), swipe Undo (`:2288`), Recently Read un-read
   (`:2300`), River auto-mark (`:2360`), history-sheet un-read (`:2413`), the sheet keyboard toggle
   (`:2800`), the list keyboard `m` on the focused row (`:2834`), the card Undo (`:4440`), the row
   Undo (`:4499`),
   swipe mark-unread (`:4667`), and the sheet toggle button (`:5043`).

   Verify: a source check asserting the **exact** literal `'/app-items/mark'` occurs **zero times
   under `src/app/_frontend/` outside the helper's module**. Two scoping rules, both load-bearing:
   match the exact literal, not a substring, or it also matches the out-of-scope
   `/app-items/mark-all`; and scope to the client tree, because the literal legitimately occurs 14
   times in `src/` today — twelve in the generated `src/routeTree.gen.ts`, once in the route
   definition `src/app/app-items.mark.ts:101`, once at `reader.tsx:2201`. A repo-wide "exactly
   once" assertion can never pass, and a gate that cannot pass gets loosened into one that cannot
   fail. **The exclusion is a path, named in the gate, not the phrase "the helper's module":** if
   the helper is split (a generic core plus a per-mutation module), the gate's allowed-path list
   must name every file the literal may live in, and nothing else. Plus a review pass confirming
   each of the twelve sites.
8. A baseline latency reading for `POST /app-items/mark` against production exists in the phase
   file's evidence **before** the conversion lands: **median and max** over ≥10 real marks from the
   Mac, dated, measuring the same request the UI sends. (Median and max, not p95: at n=10 a p95 is
   the max under most interpolations, so reporting it as a p95 overstates what was measured. Raise
   n and report a p95 only if the plan wants one.) **This is a WRITE** — it stamps `readAt` on
   real items — so the same items are marked unread again immediately afterward and the phase file
   records that they were. Verify: reading and the un-mark confirmation both present in the phase
   file. *(Infrastructure/evidence AC — proves the problem was real. No "after" reading is
   required, since the round trip leaves the interaction path entirely.)*
9. A rollback that arrives after the underlying list has been replaced (a concurrent
   `fireLoadUnread`, the background probe, or a scope change) must not reinsert a row into a list
   it no longer belongs to. The helper reconciles against current state rather than restoring a
   captured snapshot blindly.

   **The precedence rule, which governs AC 18's restore-the-prior-value clause too: a rollback is
   DISCARDED if any later write to the same key has already APPLIED ITS LOCAL PATCH** — applied,
   not "succeeded". Succeeded is the wrong test, because AC 1 serializes same-key dispatch, so a
   later same-key write cannot have succeeded while an earlier one is still in flight. Three
   clauses make the reachable case correct:

   - **A local patch applies at CALL time, not at dispatch time.** A queued write paints
     immediately; only its request waits. Otherwise picking a second option would leave the UI on
     the first until the first round trip finished, which is the latency this whole spec removes.
   - **A queued write still dispatches after the write ahead of it fails.** The failure does not
     revoke the user's later intent.
   - **A superseded failure does not surface an error.** It would report on a state the user has
     already replaced.

   The case this fixes, which the "succeeded" wording missed entirely: from `light`, pick `dark`
   (paints, PATCH1 in flight), pick `system` (paints, queued), PATCH1 fails. Restoring `light`
   would leave the server on `system` and the UI on `light`, and AC 18's single-setting gate would
   never catch it.

   Verify: unit tests for three shapes — the list swapped between send and failure (no stale row
   reinserted, counts consistent); the queued-supersede sequence above (assert the UI ends on
   `system`, the rollback is discarded, and no error toast appears); and a queued write dispatching
   after its predecessor failed.
10. On the swipe path a failed mark does not leave two contradictory toasts. On failure the
    confirmation toast is REPLACED in place by AC 3's error toast, using the same toast id — never
    shown alongside it. The replacement must set a toast type, per the loading-toast merge trap
    already recorded at `reader.tsx:1429`.

    **This requires restructuring `markReadWithUndo` (`reader.tsx:2271`-`2294`), which the AC calls
    for explicitly:** today the toast fires AFTER `await mark(...)` and captures no id
    (`toast(...)` at `:2278` with no `id` field). Hoist it above the await so it is optimistic, and
    capture its id so the failure path can address it.

    Verify: gate forcing a 500 on a swipe-committed mark; assert exactly one toast remains and it
    is the error. Also assert the success path still shows exactly one toast with a working Undo.

### Phase 2 — save

11. Confirming a save with a valid why-line closes the prompt and applies the item's terminal-state
    UI (row removal, or deferred removal + dim when saved from the open sheet — current semantics
    preserved) before the server responds. Verify: browser gate with `/app-save` delayed ≥2s.
12. A failed save restores the row (or un-dims), surfaces an error, and **preserves the typed
    why-line** so the user can retry without retyping. **The failure surface is a toast carrying a
    Retry action that holds the why-line — NOT a reopened prompt.** `savingItemId`, `whyDraft` and
    `saveError` are single-valued (`reader.tsx:2336`-`2338`), so once AC 11 closes the prompt
    optimistically the user may already have opened a prompt for a different item by the time the
    failure lands; reopening would either clobber that draft or have nowhere to render. This
    resolves what was Open question 1. Verify: gate forcing a 500 **while a prompt for a second
    item is open**; assert the first item's row is restored, the second item's draft is untouched,
    and the Retry action re-sends the original why-line.
13. When the server reports `usedFallbackTemplate`, the fallback warning (v1 spec AC 23) still
    reaches the user after reconciliation, even though the prompt closed optimistically. Verify:
    gate stubbing the response flag; assert the warning renders.
14. The `save_created` analytics event still fires only on a confirmed successful save — never at
    optimistic-apply time, never on a failure. Verify: gate/unit assertion on the tracking call and
    its ordering relative to the response. *(Infrastructure AC.)*
15. The sidebar Outbox badge reflects a pending save immediately at confirm time via a **separate
    in-flight counter** added to `outboxPending` (`reader.tsx:2600`), NOT by inserting a synthetic
    record into `outbox`. No fake row may reach the outbox list, where the out-of-scope retry
    (`:1495`) and remove (`:1515`) handlers key by `o.id`, and which the 4-second poll (`:1898`)
    overwrites wholesale. **The counter clears only once the refetch that includes the new save has
    landed, never at response time** — `doSave` fires `void loadOutbox()` un-awaited
    (`reader.tsx:2351`), so clearing on the response would drop the badge before the refetch
    arrives and the count would visibly dip then rise. **Clear by save id, not by count:**
    `/app-save` returns the save's id (`app-save.ts:194`) and `loadOutbox` keys its rows by `o.id`
    (`reader.tsx:1475`), so the in-flight entry clears when a row with that id appears **or on the
    first refetch that settles after the response, whichever comes first**. The second clause is
    not belt-and-braces: the outbox holds only unsynced saves, so a capture the bridge client
    drains before the refetch lands never appears in it, and an appearance-only rule would leave
    the badge permanently high with no recovery short of a reload. A count-based clear double-counts
    when two saves are in flight. On failure it clears immediately.
    Verify:
    gate asserts the badge increments before the delayed response lands, that the outbox list
    renders no extra row meanwhile, that the badge **never decreases** between confirm and the
    reconciled count, and that it does not double-count after the 4-second poll fires.
16. The save path's stale-closure double-decrement (`reader.tsx:2325`) is closed by the same
    coalescing as AC 4, with a regression test. Verify: unit test as in AC 4.
17. The `/demo` save path is behaviorally unchanged: it still fires `demo_save` (never
    `save_created`) and still runs on its own local state with no `fetch`. Verify:
    `scripts/gate-demo.mjs` passes unchanged, plus a review pass over `demo.tsx`'s `SavePrompt`
    callers (`:313`, `:371`). *(Infrastructure AC.)*

### Phase 3 — settings, feed/folder management, and close-out

18. Each of the four settings mutations (theme, layout, density, default mode) rolls back its
    visible state and surfaces an error when the PATCH fails. For theme this includes the
    `data-theme` attribute on `<html>` and the `themeLocalStorageKey` entry.

    **Rollback restores whatever the key was immediately before the change, INCLUDING its absence
    — it is symmetric and neither direction may be special-cased — subject to AC 9's precedence
    rule, which discards the rollback entirely if a later write to the same key **has already
    applied its local patch** (applied, not succeeded; see AC 9 for why succeeded is the wrong
    test).** Choosing `system` removes the
    key (`reader.tsx:2146`), so rolling that back must restore the previous concrete value (e.g.
    `'dark'`); choosing `dark` from a prior `system` writes the key, so rolling that back must
    remove it again. Capturing "the prior value" as a string and re-writing it gets the second case
    wrong by writing `"undefined"` or `"null"`; the helper must distinguish absent from set.

    Verify: gate forcing a 500 per setting, running the theme case in **both** directions
    (`system` → `dark` → fail, and `dark` → `system` → fail); assert visible state, the DOM
    attribute, and localStorage presence-or-absence all reverted, plus an error surface.
19. Renaming a feed and renaming a folder each paint the new name immediately; on server rejection
    the old name returns and the existing manage-note surface explains. **These are two different
    mutations against two different routes with two different messages, and each needs its own
    delayed-route and forced-failure case:** a feed rename goes through `renameSubscription` and
    yields `'Rename did not save. Try again.'` (`reader.tsx:1591`); a folder rename PATCHes
    `/api/folders/:id` and yields `'Rename did not save (that name may be taken). Try again.'`
    (`:1626`), the duplicate-name path. Verify: four gate cases (two mutations x paint-before-
    response and revert-on-failure), each asserting its own message.
20. Moving a feed to a folder re-homes it in the sidebar immediately; on failure it returns to its
    origin with a manage note. A successful move never shows the feed snapping back first. Verify:
    gate with a delayed route plus a forced failure.
21. Every call site this spec converts uses the helper — none hand-rolls its own apply/rollback
    pair — and the four out-of-scope optimistic sites (mark-all, remove save, delete folder, retry
    save) are behaviorally unchanged.

    **This AC carries a mechanical oracle, not only a review pass**, because it is the AC that
    proves the spec's thesis. Every check below is **function-scoped and AST-parsed, never a
    file-wide or repo-wide literal count** — each of the three routes is also used by an
    out-of-scope call site that legitimately keeps its own `fetch`.

    **"Direct `fetch`" means a `fetch` awaited on the function's own path, outside a callback
    passed to the helper.** `mutate({ send: () => fetch(...) })` PASSES everywhere, exactly as
    `mutate({ send: () => renameSubscription(...) })` does — the transport belongs in `send`, and
    `doSave` and the settings functions have no shared transport module to wrap, so a bare `fetch`
    inside their `send` callback is the intended shape. Only an un-wrapped call fails.

    - **Save:** assert `doSave` (`reader.tsx:2305`) contains no direct `fetch`. A count of
      `'/app-save'` in `reader.tsx` cannot work — it appears twice, at `:2311` (`doSave`, in
      scope) and `:1529` (the out-of-scope `removeSave` Undo re-save, which keeps its fetch).
    - **Settings:** assert all four of `setTheme` (`:2137` — note the name is `setTheme`, NOT
      `setThemePref`), `setLayoutPref` (`:2161`), `setDensityPref` (`:2172`) and
      `setDefaultModePref` (`:2183`) contain no direct `fetch`. `` `/api/users/${userId}` `` is
      also used by the out-of-scope profile write at `:1816`. **The check must assert all four
      functions were FOUND** and fail if any name does not resolve — a name that matches nothing
      passes vacuously, which is the documented "gate scoped by a selector that cannot fail" mode.
      Scope the lookup to `reader.tsx`: `setTheme` also exists in `demo.tsx:48` and
      `providers/Theme/index.tsx:23`.
    - **Feed management:** assert `renameFeed` (`:1589`), `renameFolder` (`:1609`) and `moveFeed`
      (`:1596`) each invoke the helper, and contain no bare `await`ed mutation call that bypasses
      it. **`src/lib/feedManageActions.ts` STAYS and the helper WRAPS it as the transport** — the
      module exists so the reader and the Manage Feeds panel "can never drift" (its own header
      comment, `:1`-`:4`). Three modules import it, across seven call sites of the two wrapped
      functions; only the three named above are converted, and the rest keep their current shape
      (`ManageFeedsPanel.tsx:90`/`:97`, `AddFeedDialog.tsx:161`, and in `reader.tsx` the
      delete-folder Undo `:1667`, `createFolderAndMove` `:1710`, and `unsubscribe` `:1734`). So
      `mutate({ send: () => renameSubscription(...) })` is the intended shape and PASSES; only a
      direct un-wrapped call from these three functions fails. Forbidding `feedManageActions`
      outright would force the reader to duplicate the subscription PATCH, which is exactly the
      drift the module prevents. `ManageFeedsPanel` and `AddFeedDialog` are not converted.

    **All three checks carry the same all-found requirement:** every named function must resolve,
    and the check fails if any does not. A lookup that matches nothing passes vacuously, which is
    how `setThemePref` — a name that never existed — got into an earlier draft of this AC.

    Verify: the source checks above, plus a review pass over the diff, plus the four out-of-scope
    sites' existing gates passing unchanged. *(Infrastructure AC.)*
22. On the final commit the full existing gate suite passes, every gate added by this spec has one
    recorded mutation-check proving it fails when its guarded behavior is broken, and no new
    user-facing string contains an em-dash. Verify: gate run logs and the mutation-check records in
    the phase files; a source check over new string literals for em-dashes. *(Infrastructure AC.)*

## Client / external dependencies

None. Single-operator project; no client input, no third-party API changes. The only external
surface touched is Riverbed's own production instance for the AC 8 baseline reading, which writes
`readAt` on ≥10 real items and reverses it in the same sitting (AC 8).

## Constraints

- **No fetch-layer framework.** The helper is a small module over the existing hand-rolled `fetch`
  calls. Adopting TanStack Query or similar is explicitly out of scope.
- **Gates must block the service worker.** `public/sw.js` is a pass-through
  (`event.respondWith(fetch(event.request))`) registered at `reader.tsx:1836`, and it defeats
  Playwright's `page.route`. **Every gate in this spec that intercepts a route in any way — delay,
  failure, or stubbed response — MUST launch with `serviceWorkers: 'block'`**, as
  `scripts/gate-mark-all.mjs:107` and `gate-kick-failure.mjs:132` already flag as load-bearing.
  Without it the interception silently never applies and the gate passes against the unfixed
  server-first code. This is a rule over all route-controlling gates, deliberately not an
  enumerated AC list — a list reads as a checklist and the next gate added is the one omitted from
  it.
- **Gate oracles must be able to fail.** Beyond the service-worker trap: transform assertions must
  sample a mounted node mid-animation (`gate-swipe-feedback.mjs:18`), and no gate may derive its
  expected value from the code under test.
- **`reader.tsx` is 5,292 lines.** The helper lives in its own module and the `reader/` folder is
  the established extraction target (`SavePrompt.tsx` is the precedent). No line-count target is
  set — rollback and error surfaces legitimately add code — but new shared logic belongs in a
  module, not inline.
- **Server routes are untouched.** `/app-items/mark`, `/app-save`, and the Payload REST endpoints
  keep their current contracts. If a conversion appears to need a server change, that is a spec
  change — stop and re-review.
- **Preserve encoded semantics.** The mutation call sites carry load-bearing comments (deferred
  sheet removal, `justMarked`, per-mode manual/auto read behavior, single-consumer outbox, frozen
  `suggestedFilename`, the loading-toast type-merge trap, the `save_created`/`demo_save` split).
  Conversions keep those behaviors and their comments; a behavior change beyond "paint first, roll
  back on failure" is out of scope.
- **CI:** browser gates run locally, never in CI (commit-stage rule). CI stays typecheck plus unit
  tests. Gate scripts follow the repo's `scripts/gate-*.mjs` convention.
- **Branch/PR:** one feature branch off `main` (`e215933`), one PR — a feature on an existing
  product. `chore/carried-advisories` is live work in the same checkout; this project must not
  branch from or disturb it. **Check the working tree is clean before branching** — its state moved
  three times during this spec's authoring, so no commit count or cleanliness claim is recorded
  here on purpose; verify it rather than trusting this file. Its commits do not touch `reader.tsx`,
  so this spec's citations hold either way. Do not branch from
  the orphaned `project/riverbed-v1.5`. **Merging does not deploy;** shipping is a Release.
- **Design checkpoint:** no Claude Design pass — this reshapes interaction timing and motion on
  existing screens, not the screens themselves. The one visual decision (slide-out on the mark-read
  swipe) was taken by Nick 2026-08-05 and is encoded in AC 5. The attended walkthrough remains the
  closing gate for the swipe feel.
- **Voice:** no em-dashes in UI copy (AC 22).

## Open questions

1. **AC 5 sampling detail:** the oracle is fixed (increasing |dx|, or |dx| past the row width, on a
   mounted node mid-animation). How many samples and over what window is a plan-level detail.
   Owner: create-plan.
2. **AC 8 measurement mechanism:** browser Performance API on real production marks vs. curl with a
   session cookie. Whichever is chosen must measure the same request the UI sends. Owner:
   implement-plan (phase 1), recorded in the phase file.

*(Closed: the failed-save restore shape, formerly question 1, is now settled in AC 12 — a toast
with a Retry action, because the single-valued `whyDraft`/`savingItemId` state means a reopened
prompt would clobber a draft the user has since started for another item.)*

## Review log

- 2026-08-05 — changes requested — 7 blocking / 11 advisory
- 2026-08-05 — revised: all 7 blocking resolved (swipe scope + ordering, gate oracle, service-worker
  blocking, coalescing semantics, outbox counter, orphan ACs); 11 advisories folded in
- 2026-08-05 — changes requested (round 2) — 4 blocking / 10 advisory. Round 1's coalescing fix
  found half-done; three new gaps (unowned non-swipe row removal, ambiguous `system` theme
  rollback, AC 21 lacking a mechanical oracle).
- 2026-08-05 — revised: coalescing key and intent defined with the dropped-call return value; AC 2
  now owns non-swipe row removal; AC 18 rollback made symmetric over key absence; AC 21 given
  source-check oracles; 10 advisories folded in, including resolving the failed-save restore shape
- 2026-08-05 — changes requested (round 3) — 6 blocking / 6 advisory. Round 2's AC 21 oracle came
  back half-fixed a second time: all three of its source checks were factually wrong (a literal
  count that can never pass, a `/app-save` check colliding with an out-of-scope site, and an AST
  check naming `setThemePref`, which does not exist). Three further gaps in the new coalescing and
  rollback text (same-key different-intent ordering, the key rule's collisions on the shared
  users and subscriptions routes, and AC 9 contradicting AC 18).
- 2026-08-05 — revised: all six blocking closed. Every source check is now function-scoped,
  AST-parsed, verified against the tree, and required to fail when a named function does not
  resolve. Same-key different-intent is serialized; the key includes the field group; AC 9 carries
  the precedence rule that governs AC 18. Six advisories folded in.
- 2026-08-05 — changes requested (round 4) — 2 blocking / 4 advisory, with all six round-3 blockers
  verified resolved by running the oracles against the tree. (1) AC 21's feed-management check
  would have forced the reader to duplicate the subscription PATCH that `feedManageActions` exists
  to share. (2) AC 9's precedence test was "succeeded", which AC 1's serialization makes
  unreachable, while the reachable supersede case had no rule and would leave the server and the
  UI on different settings.
- 2026-08-05 — revised: the helper wraps `feedManageActions` rather than replacing it; precedence
  now tests "applied", with patch-at-call-time, queued-dispatch-after-failure and
  no-error-on-supersede stated. Four advisories folded in.
- 2026-08-05 — changes requested (round 5) — 1 blocking / 5 advisory. Both round-4 blockers
  verified resolved against the tree. The single blocker was one stale word: AC 18 still restated
  the precedence rule as "succeeded" after AC 9 had moved to "applied", and the two ACs sit in
  different phases, so different passes could implement them.
- 2026-08-05 — revised: AC 18 aligned to "applied". Five advisories folded in — the `send` failure
  signal (transports return `Promise<boolean>`, not a `Response`), "direct fetch" defined,
  chained-failure rollback targets the last confirmed-good value, `createFolderAndMove` named in
  Out of scope as a fourth move path, and AC 15's counter given a second clear condition so a
  bridge-drained save cannot strand the badge.
- 2026-08-05 — **APPROVED**. Five review rounds, 20 blocking findings resolved. Rounds 2 to 4 each
  found that the previous round's FIX carried the next defect, all three times in the same AC (21,
  the mechanical oracle proving the spec's own thesis). Every line citation and every source-check
  oracle was verified against the tree at `e215933`.
