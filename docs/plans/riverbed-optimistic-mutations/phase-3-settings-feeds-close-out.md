---
title: Phase 3 — settings, feed and folder management, and close-out
status: approved
spec: ../../specs/riverbed-optimistic-mutations.md
phase: 3
asana: 1217205248882713
created: 2026-08-05
updated: 2026-08-06
---

# Phase 3 — settings, feed and folder management, and close-out

The tail of the conversion, plus the two ACs that prove the whole spec did what it claimed.

> **Line citations in this file were re-pointed against the tree on 2026-08-06**, at the
> just-in-time review, after phases 1b and 2 had shifted `reader.tsx` by 150 to 350 lines. `reader.tsx`
> is `src/app/_frontend/reader.tsx`. Re-check them again before trusting one: the drift was not
> purely cosmetic, and it hid a real function-target error in Step 4 (see Check 1).

The four settings PATCHes are the only in-scope mutations that update locally today and **cannot
roll back at all** — `setTheme` (`reader.tsx:2288`) writes React state, `<html data-theme>` and
`localStorage`, then awaits a `fetch` whose result it never reads. A failed PATCH leaves the user
looking at a setting the server never kept, and there is no error surface. The three feed and
folder mutations already check their result and surface a manage note; they just do it
server-first.

Then AC 21 and AC 22 close the project: the mechanical oracle that proves every converted site
uses the helper and every out-of-scope site was left alone, and the close-out gate run.

**AC 21 is the AC that proves this spec's thesis, and it is the AC that broke in three consecutive
review rounds.** Its three source checks are exact, function-scoped, AST-parsed, and were verified
by running them against the tree. Every function name in them is load-bearing. **If a check does
not pass on code you believe is correct, re-read the AC before loosening it** — loosening is how a
gate that cannot pass becomes a gate that cannot fail. The name `setThemePref`, which does not
exist anywhere in this codebase, sat in an approved draft of this AC and would have made the whole
settings check pass vacuously.

## Lane isolation

Same as phases 1 and 2. Every gate command passes `BASE_URL=http://localhost:3100` and
`MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic` explicitly.

## AC ledger

All 22 spec ACs appear in exactly one bucket below, and the buckets sum to 22. An AC that lives
only in a prose caveat is an AC with no owner, which is how AC 8 went missing from this table until
the 2026-08-06 review round found it.

- **Closed before this phase (16):** AC 1, 2, 3, 4, 7, 9, 10 (phase 1); AC 5, 6 (phase 1b, on their
  scripted gates); AC 11–17 (phase 2). Corrected 2026-08-05, when AC 5 and AC 6 moved to phase 1b.
- **Carried INTO this phase from earlier phases, and closed here (1):** **AC 8**, the production
  latency baseline. It is phase 1 Step 1's output and its evidence is recorded in **phase 1's
  Execution log**, not this file's, but it was still open when phase 1 committed because it needs
  Nick on a real production session. Phase 3 does not close out until phase 1's Execution log holds
  the mechanism, n, the median, the max, the date, and the un-mark confirmation. **Nick takes the
  reading during this phase's run** (decision, 2026-08-06 — see Clarifications).
- **Closes here (5):** AC 18, 19, 20, 21, 22.
- **Open after this phase:** none. 16 + 1 + 5 = 22.

⚠ **This is the final phase, so it may not leave open ACs — which means phase 1b MUST land before
it.** It has: phase 1b is committed on this branch.

**AC 5 and AC 6 are closed on their gates, and the attended walkthrough is a separate obligation
that phase 3 carries.** Phase 1b's own Execution log records the scripted half as closed and the
subjective feel as still open, because no scripted gate can close it. That is why Verification item
12 exists in THIS file: phase 3 owns driving the walkthrough to completion, even though it does not
own AC 5 or AC 6. **Nick does the walkthrough during this phase's run** (decision, 2026-08-06). If
it produces a timing change, that change lands as its own commit in this phase and
`gate-swipe-feedback.mjs` re-runs.

## Open questions from the spec

None. Question 1 was resolved in phase 1's plan (the AC 5 rAF sampling detail); question 2 is
resolved and recorded in phase 1's Execution log (the AC 8 measurement mechanism).

## Clarifications

### Session 2026-08-06

Taken at this phase's Gate A, before implementation.

1. **AC 8 — Nick takes the production reading during this run**, rather than deferring it to a
   standalone Asana task or waiving it. Applied into the AC ledger above (its own bucket) and into
   Verification item 13. The reading goes into **phase 1's** Execution log, since AC 8 is phase 1
   Step 1's output; phase 3 only checks that it is there and complete. It is a WRITE against
   production, so the un-mark confirmation is part of the evidence, not an afterthought.
2. **The AC 5/6 attended walkthrough — Nick does it during this run**, rather than deferring or
   accepting the current 180ms `ease-out` untested. Applied into the AC ledger note above and
   Verification item 12. A timing change is a one-line change and the AC 5 gate predicate tolerates
   any reasonable duration, so this cannot block the phase; it can only add a commit to it.
3. **No push and no PR at the end of this phase.** The loop stops after review-code lands clean:
   the branch stays banked and unpushed, exactly as phases 1, 1b and 2 did. Step 5d and 5e below
   describe what the PR must carry when it is eventually opened; **they do not run in this phase.**
   Applied into Step 5 and into Verification.

## The helper's real call shape — every step below depends on it

**The helper is not a bare `mutate(...)` function.** `optimisticMutation.ts` exports
`createMutator()`; `reader.tsx` holds one instance in a ref (`:3247`-`:3248`) and every converted
site calls it as a **property access on that ref**:

```ts
const outcome = await mutatorRef.current!.mutate({ key, intent, apply, rollback, send, onError })
```

Both existing conversions do exactly this — mark at `reader.tsx:2373`, save at `:2719`. Where this
file writes the shorthand `mutate({ send: … })`, read it as `mutatorRef.current!.mutate({ send: …
})`. **This is load-bearing for Step 4 Check 3**, which is the first check in the AC 21 family that
has to positively recognise a CALL EXPRESSION rather than count a string literal: an AST matcher
written against a bare identifier call `mutate(...)` matches nothing here, so it would report "does
not invoke the helper" for correctly converted code, and the natural next move is to loosen it.
Match a call whose expression is a property access ending in `.mutate`.

## Steps

### Step 1 — the four settings roll back, and theme rolls back symmetrically

**Output:** `node scripts/gate-optimistic-settings.mjs` passes all five cases (AC 18), with its
mutation check recorded.

Add `sendUserPref(userId, patch)` to `src/app/_frontend/reader/mutationTransports.ts`, owning the
`` `/api/users/${userId}` `` PATCH for these four call sites. The literal legitimately stays
elsewhere: the out-of-scope **passkey-prompt flag write, `setPasskeyPromptFlag`
(`reader.tsx:1965`, its `fetch` at `:1967`)**, PATCHes the same route and keeps its own `fetch`.
That is why AC 21's check is function-scoped rather than a file count. (Earlier drafts called this
"the profile write" and cited `:1816`; both were wrong — the name matters, because Check 2 has to
name the functions it grades.)

Convert `setTheme` (`:2288`), `setLayoutPref` (`:2312`), `setDensityPref` (`:2323`) and
`setDefaultModePref` (`:2334`) onto the helper.

- **Key: route + user id + FIELD GROUP** — `` `/api/users/${userId}:theme` ``,
  `` …:layout ``, `` …:density ``, `` …:defaultMode ``. All four PATCH the same route and the same
  entity id, so keyed on route + id alone a density change would drop behind an in-flight theme
  change. The field group makes them four independent keys. This is the case phase 1's unit clause
  10 stands in for; it becomes real here.
- **Intent:** the next value (`'dark'`, `'system'`, `'compact'`, …).
- **`apply`:** everything `setTheme` does today before the `fetch` — `setPref`, `setOverride`, the
  `localStorage` write-or-remove, and the `data-theme` attribute on
  `document.documentElement`. Keep the comment at `:2293`-`:2295` explaining why the shared client
  theme key is kept in sync across pre-auth surfaces.
- **`onError`:** an error surface. There is none today; this is new user-facing copy, so **no
  em-dash** (AC 22).
- `setTheme`'s `setBusy(true)`/`setBusy(false)` pair must not strand the control busy on a
  rollback. Clear it on both branches.

**The theme rollback is symmetric over key ABSENCE, and neither direction may be special-cased.**
Choosing `system` **removes** `themeLocalStorageKey` (`reader.tsx:2297`); choosing `dark` from a
prior `system` **writes** it. So:

| From | To | Rollback must restore |
|---|---|---|
| `dark` | `system` (fails) | the key, set back to `'dark'`, and `data-theme="dark"` |
| `system` | `dark` (fails) | the key **removed**, and `data-theme` back to `getImplicitPreference() ?? 'light'` |

Capturing "the prior value" as a string and re-writing it gets the second row wrong by writing
`"undefined"` or `"null"`. The rollback must distinguish **absent** from **set**.

All of this is subject to **AC 9's precedence rule**: the rollback is **discarded entirely** if a
later write to the same key has already **applied its local patch** — applied, not succeeded.
Phase 1's unit clauses 12 and 14 already prove the core does this; this step must not re-implement
the precedence logic locally, or the two will drift.

**Gate — new `scripts/gate-optimistic-settings.mjs`**, `serviceWorkers: 'block'` on the context.
Five cases:

- **A–D:** force a 500 on the PATCH for each of theme, layout, density and default mode. Assert
  the visible state reverted and an error surfaced.
- **A also runs in both directions:** `system` → `dark` → fail, and `dark` → `system` → fail. Each
  asserts the visible control, the `<html data-theme>` attribute, **and** the `localStorage`
  presence-or-absence.

Read `localStorage` presence with an explicit `getItem(...) === null` check, not truthiness — the
string `"null"` is truthy and is exactly the bug this case exists to catch.

**Verify:**

    BASE_URL=http://localhost:3100 \
      MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      node scripts/gate-optimistic-settings.mjs

Mutation check: implement the theme rollback by re-writing the captured prior value as a string →
the `system` → `dark` → fail direction fails on the `localStorage` assertion.

### Step 2 — feed rename and folder rename paint first and bounce back with their own message

**Output:** `node scripts/gate-optimistic-feeds.mjs` passes its four rename cases (AC 19), with its
mutation check recorded.

**These are two different mutations, two different routes, two different messages, and each needs
its own delayed-route case and its own forced-failure case.** A gate that covers one and assumes
the other is the shape AC 19 was written to forbid.

| Mutation | Function | Transport | Failure message |
|---|---|---|---|
| Feed rename | `renameFeed` (`reader.tsx:1740`) | `renameSubscription` (`src/lib/feedManageActions.ts:6`) → PATCH `/api/subscriptions/:id` | `'Rename did not save. Try again.'` (`:1742`) |
| Folder rename | `renameFolder` (`reader.tsx:1760`) | inline PATCH `/api/folders/:id` (`:1766`) | `'Rename did not save (that name may be taken). Try again.'` (`:1777`) |

**`src/lib/feedManageActions.ts` STAYS and the helper WRAPS it as the transport.** The module
exists so the reader and the Manage Feeds panel "can never drift" (its own header comment,
`:1`-`:4`). Three modules import it across seven call sites of the two wrapped functions; only the
three functions named in this phase are converted. `ManageFeedsPanel.tsx:90`/`:97`,
`AddFeedDialog.tsx:161`, and in `reader.tsx` the delete-folder Undo's `moveSubscriptionFolder`
(`:1818`, inside `deleteFolder` at `:1788`), `createFolderAndMove` (`:1850`, its call at `:1861`)
and `unsubscribe` (`:1884`) all keep their current shape.
`mutatorRef.current!.mutate({ send: () => renameSubscription(...) })` is the intended shape.

**`renameSubscription` and `moveSubscriptionFolder` return `Promise<boolean>`.** The helper's
`send` contract treats a falsy resolution as failure and a truthy one as success — phase 1 unit
clause 4 covers exactly this transport shape. A helper that tested `result.ok` would read both
`true` and `false` as failure and roll back every successful rename.

Key and intent: `` `/api/subscriptions/${subscriptionId}:title` `` for rename, intent = the new
title. Folder rename: `` `/api/folders/${folderId}:name` ``, intent = the new name. Note that feed
rename and feed move (Step 3) share a route and an entity id, so the **field group is what keeps
them apart** — without it a move would drop behind an in-flight rename.

**`apply`:** paint the new name in the sidebar immediately and close the rename input
(`setRenamingSubId(null)` / `setRenamingFolderId(null)`), clear `manageNote`. **`rollback`:**
restore the old name and set the mutation's own `manageNote` message. The existing post-success
reloads (`loadUnread()`; `Promise.all([loadFolders(), loadUnread()])` for a folder) stay after the
response — they are reconciliation, not the optimistic paint.

The empty-name guard in `renameFolder` (`:1761`-`:1765`) stays before the `mutate` call: an empty
name closes the input and mutates nothing.

**Gate — new `scripts/gate-optimistic-feeds.mjs`**, `serviceWorkers: 'block'`. Four cases:

1. feed rename, route delayed ≥2s → the new name is visible **while the request is open**;
2. feed rename, forced 500 → the old name returns and **`'Rename did not save. Try again.'`**
   shows;
3. folder rename, route delayed ≥2s → the new name is visible while the request is open;
4. folder rename, forced 500 → the old name returns and **`'Rename did not save (that name may be
   taken). Try again.'`** shows.

Assert each message by its own exact text. Two cases asserting "a manage note is showing" would
pass with the wrong message.

**Verify:** `node scripts/gate-optimistic-feeds.mjs` (rename cases). Mutation check: revert
`renameFeed` to await its transport before painting → case 1 fails.

### Step 3 — a feed move re-homes instantly and never snaps back on success

**Output:** the gate passes its two move cases (AC 20), with its mutation check recorded.

Convert `moveFeed` (`reader.tsx:1747`), wrapping `moveSubscriptionFolder` as the transport. Key
`` `/api/subscriptions/${subscriptionId}:folder` `` — same route and id as the rename, kept apart
by the field group. Intent = the target folder id (or `null` for Unsorted).

`apply` re-homes the feed under the target folder in the sidebar and clears `manageNote`;
`rollback` returns it to its origin folder and sets `'Move did not save. Try again.'` (`:1749`).

Keep the existing comment and behavior at `:1750`-`:1753`: the post-success `loadUnread()` is a
**redraw**, and a failed redraw must neither reject out of a drop handler as an unhandled
rejection nor be reported as a failed move. It stays a `.catch(() => setManageNote('Moved.
Refresh to see it.'))` after the response, distinct from the rollback path.

**`createFolderAndMove` (`:1850`) is a FOURTH feed-move path and stays server-first**, emitting the
same `'Move did not save. Try again.'` message. This is a recorded decision in the spec's Out of
scope, not an oversight: the drag-drop move reads as optimistic while the new-folder move does
not. Do not convert it, and do not let a shared helper call reach it.

**Gate cases 5 and 6** on `scripts/gate-optimistic-feeds.mjs`:

5. route delayed ≥2s → the feed appears under the target folder **while the request is open**;
6. forced 500 → it returns to its origin folder and `'Move did not save. Try again.'` shows.

Case 5 also asserts the success path **never shows the feed snapping back first**: sample the
feed's rendered parent folder across the whole window, from the drop to the reconciled redraw, and
assert it is the target folder at every sample. A start-and-end assertion would pass over a visible
bounce.

**Verify:** `node scripts/gate-optimistic-feeds.mjs` (all six cases). Mutation check: revert
`moveFeed` to await before re-homing → case 5's mid-window samples fail.

### Step 4 — AC 21's mechanical oracle

**Output:** `node scripts/gate-optimistic-sources.mjs` passes its three new AST checks alongside
phase 1's AC 7 check, and a review pass over the full diff is recorded.

Extend the file phase 1 created. `import ts from 'typescript'` and parse with
`ts.createSourceFile` — the precedent is `scripts/gate-analytics.mjs:39`, `:165`, `:282`.

**Every check is function-scoped and AST-parsed. None may be a file-wide or repo-wide literal
count**, because each of the three routes is also used by an out-of-scope call site that
legitimately keeps its own `fetch`.

**"Direct `fetch`" means a `fetch` awaited on the function's own path, outside a callback passed
to the helper.** `mutatorRef.current!.mutate({ send: () => fetch(...) })` **PASSES** everywhere,
exactly as the same call wrapping `renameSubscription(...)` does. The transport belongs in `send`.
Only an un-wrapped call fails.

**Check 1 — save. The function to grade is `runSave` (`reader.tsx:2701`), NOT `doSave` alone.**
Phase 2 split the save in two: `doSave` (`:2658`) now validates the why-line, enforces the
no-chaining guard and closes the prompt, then calls `await runSave(itemId, why)`; `runSave` owns
the `mutatorRef.current!.mutate({...})` call (`:2719`) and therefore owns the mutate/fetch boundary.
**Grading `doSave` alone passes vacuously** — its body has never contained a `fetch` and now barely
contains logic. That is the same trap as `setThemePref` on a different axis: not a name that does
not resolve, but a name that resolves to the wrong function. Assert **both** `doSave` and `runSave`
contain no direct `fetch`, because Retry calls `runSave` directly and both are on the save path.

`'/app-save'` now occurs **once** in `reader.tsx`, at `:1683` (the out-of-scope `removeSave` Undo
re-save, which keeps its `fetch`). Phase 2 moved the in-scope literal into `sendSave` in
`mutationTransports.ts`. A literal count is still the wrong oracle — it grades a file, not a
function, so it would go on passing if the save were later un-wrapped inside `runSave` using the
transport — but the earlier draft's stated reason for that ("it appears twice") is no longer a
fact.

**Check 2 — settings.** All four of `setTheme` (`:2288` — **the name is `setTheme`, NOT
`setThemePref`**), `setLayoutPref` (`:2312`), `setDensityPref` (`:2323`) and `setDefaultModePref`
(`:2334`) contain no direct `fetch`. `` `/api/users/${userId}` `` is also used by the out-of-scope
`setPasskeyPromptFlag` (`:1965`, its `fetch` at `:1967`). **Scope the lookup to `reader.tsx`:**
`setTheme` also exists in `demo.tsx:48` and `providers/Theme/index.tsx:23`, and a repo-wide symbol
search would grade the wrong function.

**Check 3 — feed management.** `renameFeed` (`:1740`), `renameFolder` (`:1760`) and `moveFeed`
(`:1747`) each **invoke the helper** and contain no bare `await`ed mutation call that bypasses it.
**Do not forbid `feedManageActions` outright** — that would force the reader to duplicate the
subscription PATCH, which is exactly the drift the module prevents.

⚠ **Check 3 is the only check that asserts a call is PRESENT rather than absent, so its matcher
shape is load-bearing.** Match a call expression whose callee is a **property access ending in
`.mutate`** (`mutatorRef.current!.mutate(...)`), per "The helper's real call shape" above. A matcher
looking for a bare identifier call `mutate(...)` matches nothing in this codebase: it would fail on
correctly converted code, and the reflex when a gate fails on code you believe is correct is to
loosen the gate. **If Check 3 fails, first confirm the matcher sees the property-access form.**

**All three checks carry the same all-found requirement, and it is not optional: every named
function must RESOLVE, and the check FAILS if any does not.** A lookup that matches nothing passes
vacuously. That failure mode is not hypothetical here — it is how `setThemePref`, a name that
never existed in this codebase, survived into an approved draft of this AC.

**The complete list of graded functions is these NINE, and the gate must assert it found all nine:**
`doSave`, `runSave` (Check 1); `setTheme`, `setLayoutPref`, `setDensityPref`, `setDefaultModePref`
(Check 2); `renameFeed`, `renameFolder`, `moveFeed` (Check 3).

Also assert the four **out-of-scope** optimistic sites are behaviorally unchanged by running their
existing gates unmodified: mark-all (`scripts/gate-mark-all.mjs`), remove save and retry save
(`gate-outbox-view.mjs`, `gate-outbox-render.mjs`), delete folder (`gate-folders.mjs`,
`gate-folder-kebab.mjs`).

**Verify:**

    node scripts/gate-optimistic-sources.mjs
    node scripts/gate-mark-all.mjs
    node scripts/gate-outbox-view.mjs
    node scripts/gate-outbox-render.mjs
    node scripts/gate-folders.mjs
    node scripts/gate-folder-kebab.mjs

Mutation checks, one per AST check plus two for the two vacuous-pass modes — five in total:

1. put a direct `await fetch(...)` back in `runSave` → check 1 fails;
2. same in `setDensityPref` → check 2 fails;
3. same in `moveFeed` → check 3 fails;
4. **rename one of the NINE searched-for functions in the gate to a name that does not exist** →
   the check **fails** rather than passing on zero matches. This is the mutation check that proves
   the oracle can fail at all, and it is the one this AC's history says will be skipped if it is
   not written down. (The count is nine, not seven: `doSave` + `runSave` + four settings + three
   feed functions. An earlier draft said seven and was wrong by two.)
5. **empty out `renameFeed`'s body entirely — no helper call, no transport call, no `fetch` →
   check 3 fails on its PRESENCE half.** Mutation check 3 breaks the absence half only (it adds a
   forbidden call), so an implementation that silently never evaluates the presence half would
   still survive checks 1 to 4. This is the one that proves Check 3 actually asserts the helper is
   invoked, which is the half whose matcher has to recognise `mutatorRef.current!.mutate(...)`.

Plus a review pass over the whole diff confirming no converted site hand-rolls its own
apply/rollback pair.

### Step 5 — close-out

**Output:** AC 22 satisfied — the full existing gate suite green, every gate this spec added
carrying a recorded mutation check, and no new user-facing string containing an em-dash.

**5a — the mutation-check ledger.** Collect every mutation check from all three phases' Execution
logs into one table in this file: gate, the behavior it guards, what was broken, and the
assertion that failed. AC 22 requires **one recorded mutation check per gate this spec added**.
The ledger is where a reviewer sees the count, so a gate without a line is a blocking gap, not an
oversight.

Gates added by this spec: `gate-optimistic-sources.mjs`, `gate-optimistic-mark.mjs`,
`gate-optimistic-save.mjs`, `gate-optimistic-settings.mjs`, `gate-optimistic-feeds.mjs`, and the
new cases on `gate-swipe-feedback.mjs`. AC 5's is explicitly unwaivable.

**5b — the em-dash source check.** A check over the **new** user-facing string literals introduced
by this spec — the settings error surfaces (Step 1) and the save failure toast (phase 2 Step 2) —
asserting none contains `—` (U+2014). Scope it to the diff's new strings rather than the whole
file: `reader.tsx` predates this rule and a file-wide assertion cannot pass, which is the
cannot-pass-so-it-gets-loosened shape this spec warns about twice.

**5c — the full suite.** Every `scripts/gate-*.mjs`, plus `pnpm typecheck` and `pnpm test`.
Browser gates run **locally, never in CI** — the commit-stage rule. CI stays typecheck plus unit
tests.

**5d and 5e do NOT run in this phase.** Decision, 2026-08-06: the branch stays banked and unpushed,
so no PR is opened at this phase's close. Both items describe what the PR must carry **whenever it
is eventually opened**, and both are recorded in the handoff so the session that opens it does not
have to reconstruct them. **Do not delete the lane brief in this phase** — its deletion is the PR's
job, and deleting it while no PR exists destroys the findings with nowhere to have extracted them
to.

**5d — the lane brief (deferred to the PR).** `docs/lanes/optimistic-mutations.md` is **deleted in
this lane's PR**, and it may only be deleted once its durable findings live in the PR body: what was
reproduced before any code changed, decisions taken without asking, and the per-round review log.
Extract first, then delete.

**5e — the docs ride this PR (deferred to the PR).** No doc-only PRs on this repo. The spec, all
four phase files and the handoff land in the PR that carries the code. They are committed to the
branch in this phase either way; only the PR is deferred.

**Verify:** the ledger table is complete with one line per added gate; the em-dash check passes;
the full suite log is in the Execution log. The 5d/5e PR obligations are carried into
`docs/HANDOFF-riverbed-optimistic.md` rather than performed here.

## Traceability

| Spec AC | Proven by |
|---|---|
| 8 — production latency baseline (carried in from phase 1) | Verification item 13: phase 1's Execution log holds the mechanism, n, median, max, date and the un-mark confirmation. No gate; it is an evidence AC and the evidence is a human reading. |
| 18 — four settings roll back, theme symmetric over key absence | Step 1, `gate-optimistic-settings.mjs`, five cases including both theme directions |
| 19 — feed rename and folder rename, each with its own message | Step 2, `gate-optimistic-feeds.mjs` cases 1–4 |
| 20 — feed move re-homes instantly, no snap-back on success | Step 3, `gate-optimistic-feeds.mjs` cases 5–6 with mid-window sampling |
| 21 — every converted site uses the helper; four out-of-scope sites unchanged | Step 4, three AST checks with the all-found requirement, four mutation checks, out-of-scope gates unchanged, review pass |
| 22 — full suite green, one mutation check per added gate, no em-dashes | Step 5, the ledger + em-dash check + full suite log |

## Risks

| Risk | Fallback |
|---|---|
| An AST check is written so a name that does not resolve passes silently — the exact failure that put `setThemePref` into an approved draft. | Mutation check 4 in Step 4 exists solely to prove this cannot happen. It is not optional and it is not an advisory. |
| The theme rollback is implemented by re-writing a captured string, so restoring "absent" writes `"undefined"`. | Step 1's gate runs the theme case in **both** directions and reads `localStorage` with an explicit null check, so the string-capture implementation fails a real assertion rather than looking correct. |
| Feed rename and feed move collide: same route, same subscription id, so a move drops behind an in-flight rename. | The key includes the field group (`:title` vs `:folder`), and phase 1 unit clause 10 proves the core keys on it. If a collision still appears, it is a core defect — fix it in the core with a new unit test, not with a local workaround here. |
| PR #35 (feed-delete cascade) lands first and touches feed deletion, adjacent to this phase's folder work. | Rebase on `main` before Step 2 and re-run `gate-folders.mjs` and `gate-folder-kebab.mjs`. The delete-folder path is out of scope here, so a conflict is textual rather than semantic. |
| The em-dash check is written file-wide, cannot pass against pre-existing copy, and gets loosened until it cannot fail. | Scope it to the new string literals this spec introduces, named explicitly. If the scope has to widen, add the exclusions by path and re-run, never by weakening the pattern. |

## Verification

Run before calling the project done:

1. `pnpm typecheck`
2. `pnpm test`
3. `node scripts/gate-optimistic-sources.mjs` (AC 7 + AC 21's three AST checks)
4. `node scripts/gate-optimistic-settings.mjs`
5. `node scripts/gate-optimistic-feeds.mjs`
6. `node scripts/gate-optimistic-mark.mjs`, `node scripts/gate-optimistic-save.mjs` (phases 1 and 2,
   still green)
7. `node scripts/gate-swipe-feedback.mjs`
8. The out-of-scope sites' gates, unmodified: `gate-mark-all.mjs`, `gate-outbox-view.mjs`,
   `gate-outbox-render.mjs`, `gate-folders.mjs`, `gate-folder-kebab.mjs`
9. The rest of the `scripts/gate-*.mjs` suite, including `gate-demo.mjs`, `gate-manage-feeds.mjs`,
   `gate-mode.mjs`, `gate-density.mjs`, `gate-a11y.mjs`
10. The em-dash source check over new user-facing strings
11. The mutation-check ledger complete, with AC 5's unwaivable entry present
12. **The attended walkthrough with Nick — the swipe slide-out feel, which no scripted gate
    closes.** AC 5 and AC 6 are already closed on their gates (phase 1b); this item is the
    subjective half phase 1b could not close, and phase 3 owns driving it. Nick does it during
    this run. Any timing change lands as its own commit here, and `gate-swipe-feedback.mjs`
    re-runs.
13. **AC 8's evidence present and complete in PHASE 1's Execution log** — mechanism, n, median,
    max, date, and the confirmation that the same items were marked unread again, with the count.
    Nick takes the reading during this run. A reading without the un-mark confirmation does not
    close AC 8, and this phase cannot close out with AC 8 open.

All gate commands take `BASE_URL=http://localhost:3100` and
`MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic` explicitly.

## Execution log

### Step 1 — the four settings roll back (AC 18). 2026-08-06. DONE.

**Built.** `sendUserPref(userId, patch)` and `userPrefKey(userId, field)` added to
`mutationTransports.ts`, which now owns the `` `/api/users/${userId}` `` PATCH for the four
preferences. `setTheme`, `setLayoutPref`, `setDensityPref` and `setDefaultModePref` route through
`mutatorRef.current!.mutate(...)`, keyed per field group. The three single-value preferences share a
local `mutatePref` helper; theme has its own call because it writes four places and its rollback
must distinguish an absent storage key from a set one (`ThemeBaseline`).

**One decision worth recording: `sendUserPref` returns `{ ok: res.ok }`, not the parsed body**, and
that is the opposite of `sendMark`/`sendSave`. Those hit Riverbed routes that answer 200 with
`{ ok: false }`, so only the body can be trusted. `/api/users/:id` is Payload's REST endpoint with
real status codes, and a rejected PATCH returns `{ errors: [...] }` — a truthy object with no `ok`
field, which the core's `isOk` reads as SUCCESS by design. Returning the body would have made every
refused preference write look like a success and roll nothing back, which is the exact defect AC 18
exists to close.

**Gate:** `scripts/gate-optimistic-settings.mjs`, new, `serviceWorkers: 'block'`, five cases (theme
in both directions, layout, density, default mode) plus a success-path case.

    BASE_URL=http://localhost:3100 MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      node scripts/gate-optimistic-settings.mjs
    …
    ok: A1 (AC 18): the shared theme key is ABSENT again, not the string "null" …
    ok: A1 (AC 18): <html data-theme> is back to light, got light
    ok: A1 (AC 18): the theme control is not stranded DISABLED after a rolled-back write
    ok: A2 (AC 18): the shared theme key is SET back to dark, got dark
    ok: B/C/D (AC 18): each control reverted and surfaced ITS OWN message
    ok: AC 18: an ACCEPTED write sticks, so success does not roll back
    gate-optimistic-settings: PASS      (31 assertions)

**Mutation checks — two, both run and both observed failing.**

1. *The one the plan named.* Theme rollback re-written as
   `localStorage.setItem(key, String(baseline.stored))` → **`FAIL: A1 … not the string "null"`**,
   and A2 still passed. That asymmetry is the whole reason the theme case runs both directions:
   the defect is invisible from the `dark` → `system` side.
2. `mutatePref`'s `rollback` replaced with a no-op → **6 FAILED**, cases B, C and D each failing
   both their revert assertions. Theme was untouched and stayed green, confirming the two paths are
   independently covered.

**A real defect the gate found in its own first run, fixed and now guarded.** The first version
cleared toasts between cases with `el.remove()` on sonner's nodes. That leaves React holding
children no longer in the tree, and its next reconcile died with *"Failed to execute 'insertBefore'
on 'Node'"* — caught by an error boundary, so the reader silently became "Something went wrong!" and
every later locator timed out 30s apart with no explanation. Three changes came out of it, all kept:
cases are separated by a **reload** instead of DOM surgery; each case asserts **its own message
text** rather than a toast count (four cases asserting "an error toast exists" would all pass with
the wrong message); and the gate now captures `pageerror` plus the page URL and body text on a
crash, so a blanked reader reports itself in one line instead of as a mystery timeout.

**Also green:** `pnpm typecheck` clean; `pnpm test` 44 files, 689 tests passed.

### Step 2 — feed and folder rename paint first (AC 19). 2026-08-06. DONE.

**Built.** `renameFeed` and `renameFolder` route through the helper, keyed
`` `/api/subscriptions/${id}:title` `` and `` `/api/folders/${id}:name` ``. `feedManageActions.ts`
STAYS and `renameSubscription` is wrapped as the transport, per the plan; its `Promise<boolean>` is
read correctly by the core's `isOk`. The folder PATCH moved into `sendFolderRename` in
`mutationTransports.ts`, which is that module's stated job. The sidebar repaints
(`withFeedTitle`, `withFolderName`, `feedTitleOf`, `folderNameOf`) all reconcile against the list
they are handed rather than restoring a captured tree, which is AC 9's rule applied to the sidebar.

**Three things the code had to get right that the plan could not have known:**

1. **A folder rename must write BOTH `folders` and `allFolders`.** The sidebar renders
   `mergedFolders`, and a folder with no unread feeds exists only in `allFolders`. Painting
   `folders` alone would leave an empty folder's rename invisible until the reload. `folderNameOf`
   reads from whichever store holds it, or the baseline would be `''` for half the folders.
2. **An EMPTY feed rename paints no title.** `renameSubscription` sends `title.trim() || null`,
   which clears the override and falls back to the Feed's own title, a value this client does not
   hold. Painting `''` would blank the row for a round trip and then fill it back in. The empty
   case closes the input and lets the reload bring the fallback.
3. **`folderKey` was already taken** by a local helper in `reader.tsx` (`id ?? UNGROUPED_FOLDER`).
   The transport export is `folderNameKey`. Caught by `tsc`, not by review.

`subscriptionRoute` was exported from `feedManageActions.ts` and its own three `fetch`es now build
from it, so the coalescing key and the request cannot drift apart. Additive, no behavior change.

**Gate:** `scripts/gate-optimistic-feeds.mjs`, new, `serviceWorkers: 'block'`, cases 1 to 4.

    BASE_URL=http://localhost:3100 MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      node scripts/gate-optimistic-feeds.mjs
    ok: Case 1 (AC 19): the new feed name is painted in the sidebar WHILE the request is still in flight
    ok: Case 1 (AC 19): the rename input closed on confirm, not on the response
    ok: Case 2 (AC 19): the OLD feed name returned after the refusal
    ok: Case 2 (AC 19): the FEED rename's own message showed, got "Rename did not save. Try again."
    ok: Case 3 (AC 19): the new folder name is painted … WHILE the request is still in flight
    ok: Case 4 (AC 19): the FOLDER rename's own message showed, distinct from the feed rename's,
        got "Rename did not save (that name may be taken). Try again."
    gate-optimistic-feeds: PASS

**Mutation checks — two, both run and both observed failing.**

1. *The one the plan named.* `renameFeed`'s `apply` stopped painting the title, so the rename only
   landed on the reload → **Case 1 FAILED**, and Case 2's setup assertion failed with it (it exists
   to prove the bounce-back is a real rollback rather than a paint that never happened).
2. `renameFolder`'s `apply` stopped painting → **Case 3 FAILED**, `row reads "alpha folder"`. The
   feed cases stayed green, so the two mutations are independently covered, which is the entire
   reason AC 19 refuses to let one case stand in for the other.

**A false failure worth recording, because it would recur.** Folder headers are CSS-uppercased and
Playwright's `innerText` returns the TRANSFORMED text, so `includes('Alpha Renamed Open')` failed
against a name that was on screen and correct. Folder assertions now case-fold; feed rows are not
transformed and do not need it. The instinct on seeing that failure is to weaken the assertion to a
substring or drop it; the actual fix was to read the DOM correctly.

**Also green:** `pnpm typecheck` clean; `pnpm test` 689 tests passed. *(Step 2 entry ends.)*

### Step 3 — a feed move re-homes instantly (AC 20). 2026-08-06. DONE.

**Built.** `moveFeed` routes through the helper on `` `/api/subscriptions/${id}:folder` ``, sharing
a route and an id with the rename and kept apart by the field group alone. `withFeedMoved` splices
the row between folder rows and carries its unread count with it, so folder headers do not keep the
old arithmetic until the reload. `createFolderAndMove` was NOT converted and stays server-first, per
the spec's Out of scope; nothing in the helper path reaches it.

**One thing the plan could not have known:** a move into an EMPTY folder has no row to land in,
because a folder with no unread feeds lives only in `allFolders`. `withFeedMoved` creates the row,
and it must be given the folder's real NAME by the caller. A row created with a blank name would
suppress `mergedFolders`' merge of the `allFolders` entry and render the folder nameless until the
reload. The baseline is `{ id, name }` for the same reason on the rollback side.

The post-success `loadUnread()` keeps its `.catch(() => setManageNote('Moved. Refresh to see it.'))`
and stays distinct from the rollback path: the move is already saved by then, so a failed REDRAW
must not be reported as a failed move.

**Gate:** `scripts/gate-optimistic-feeds.mjs` cases 5 and 6.

    ok: Case 5 (AC 20): the feed is under the TARGET folder while the request is still in flight
    ok: Case 5 (AC 20): the feed NEVER snapped back — 42 samples from the drop to the reconciled
        redraw, all under the target (strays: [])
    ok: Case 6 (AC 20): the feed returned to its ORIGIN folder after the refusal
    ok: Case 6 (AC 20): the move's own message showed, got "Move did not save. Try again."
    gate-optimistic-feeds: PASS      (all six cases)

The parent folder is read from the DOM (`row.closest('[data-testid="folder-group"]')` then that
group's header id), not from any state the app exposes, so the assertion is about what a user would
see.

**Mutation checks — two, both run and both observed failing.**

1. *The one the plan named.* `moveFeed` reverted to await before re-homing → **Case 5's mid-window
   samples FAILED**, 42 of 42 reading the origin folder, plus Case 6's setup assertion.
2. **The one that proves the SAMPLING earns its keep, not just the paint.** A transient snap-back
   was introduced on the success path (re-home to origin after the response, before the reconciling
   reload) → **one stray sample out of 42**, and the gate failed on it. Both endpoint assertions
   passed straight over it: "under the target while in flight" was still true, and so was the final
   state. That is the exact claim AC 20 makes about start-and-end assertions, now demonstrated
   rather than argued.

**Also green:** `pnpm typecheck` clean; `pnpm test` 689 tests passed.

### Step 4 — AC 21's mechanical oracle. 2026-08-06. DONE.

**Built.** `scripts/gate-optimistic-sources.mjs` extended with the three AST checks, parsed with
`ts.createSourceFile` on `reader.tsx` only. Nine graded functions, and the gate asserts both that
every one RESOLVES and that the set is exactly nine.

**How "direct `fetch`" is decided, and why it is not a hook-name list.** The walker skips the entire
subtree of any `.mutate(...)` call. Anything inside `send`, `apply`, `rollback` or `onError` is
therefore exempt by construction, so `mutate({ send: () => fetch(...) })` passes and a hook renamed
later cannot silently escape a list of hook names.

**The matcher shape is load-bearing and is the plan's own warning made real.** The helper is
`createMutator()` held in a ref, so every call site reads `mutatorRef.current!.mutate(...)`. Check 3
matches a call whose callee is a PROPERTY ACCESS ending in `.mutate`, unwrapping the non-null
assertion first. A matcher looking for a bare `mutate(...)` identifier call would match nothing at
all in this codebase: it would report "does not invoke the helper" against correct code, and the
reflex on a gate failing over correct code is to loosen the gate.

    node scripts/gate-optimistic-sources.mjs
    ok: AC 21: all 9 graded functions resolve in src/app/_frontend/reader.tsx
    ok: AC 21: the graded set is the expected 9 functions
    ok: AC 21 (check 1, save): every graded function routes through the helper
    ok: AC 21 (check 2, settings): every graded function routes through the helper
    ok: AC 21 (check 3, feed management): every graded function routes through the helper
    gate-optimistic-sources: PASS

**Mutation checks — five, all run, each failing ONLY its own check.**

| # | Mutant | Observed |
|---|---|---|
| 1 | `await fetch('/app-save', …)` back in `runSave` | `FAIL … check 1, save: runSave has a direct fetch at :2912`; checks 2 and 3 stayed green |
| 2 | same in `setDensityPref` | `FAIL … check 2, settings: setDensityPref has a direct fetch at :2548` |
| 3 | same in `moveFeed` | `FAIL … check 3: moveFeed has a direct fetch at :1873` |
| 4 | a graded name renamed to `setDensityPrefff`, which does not exist | `FAIL: AC 21: 1 graded function(s) do NOT resolve … every check below them would pass vacuously` |
| 5 | `renameFeed`'s body emptied entirely | `FAIL … check 3: renameFeed does NOT invoke the helper` |

Check 4 is the one proving the oracle can fail at all. **Check 5 is the one proving check 3's
PRESENCE half is real**: mutants 1 to 3 only break absence clauses, so an implementation that never
evaluated the presence half would have survived all four of the others. It also proves the matcher
genuinely recognises `mutatorRef.current!.mutate(...)`, which mutants 1 to 4 never exercise.

**The four out-of-scope optimistic sites are behaviorally unchanged**, proven by running their
existing gates unmodified against this branch:

    gate-mark-all:      all assertions passed
    gate-outbox-view:   all assertions passed     (remove save)
    gate-outbox-render: all assertions passed     (retry save)
    gate-folders:       all assertions passed     (delete folder)
    gate-folder-kebab:  all assertions passed

**Review pass over the diff:** no converted site hand-rolls an apply/rollback pair. Every one passes
`apply` and `rollback` to the helper and lets the core decide precedence; `setTheme`'s symmetric
localStorage restore is the only rollback with real logic in it, and it lives inside the hook rather
than beside it.

### Step 5 — close-out (AC 22). 2026-08-06.

#### 5a — the mutation-check ledger

AC 22 requires **one recorded mutation check per gate this spec added**. Every gate has at least one,
each was applied to real code, run, and observed FAILING its own assertion before being reverted.
The per-mutant detail lives in each phase's own Execution log; this is the count a reviewer needs.

| Gate | Behavior it guards | What was broken | What failed |
|---|---|---|---|
| `optimisticMutation.test.ts` (unit, phase 1 Step 2) | every AC 1 clause and AC 9 shape of the core | 15 mutants, one per clause, enumerated over the clauses rather than picked | **15 of 15 killed**, each by its own clause's test. One further mutant was found INERT and the clause corrected |
| `gate-optimistic-sources.mjs` (AC 7, phase 1 Step 3) | the mark route left the client tree | `send` pointed back at an inline `fetch('/app-items/mark', …)` in `reader.tsx` | `reader.tsx (1)`, exit 1 |
| `gate-optimistic-mark.mjs` (AC 2/3/4, phase 1 Step 4) | the optimistic paint, the failure surface, the rollback | 3 mutants: `apply` moved after the response; `onError` shows no toast; `rollback` made a no-op | **3 of 3 killed** — all 6 "BEFORE the response" assertions; both error-toast assertions; row-is-back and count-restored |
| `gate-swipe-feedback.mjs` (AC 10, phase 1 Step 5b) | one toast on a failed swipe, not two | 2 mutants: the pre-AC-10 toast shape; the error call omits `action: undefined` | **2 of 2 killed** — "exactly ONE toast (saw 2)" and "carries no Undo" |
| `gate-swipe-feedback.mjs`, new cases (AC 5/6, phase 1b Step 4) | the mark-read swipe SLIDES OUT | 6 mutants, enumerated over every line of `decideExit` rather than sampled, **including AC 5's explicitly unwaivable one** | **6 of 6 killed.** m1 (the unwaivable one) died on the \|dx\| predicate: last 42.64px against a 390px row |
| `gate-optimistic-save.mjs` (AC 11–16, phase 2) | the prompt close, the lossless failure, the fallback warning, `save_created`, the Outbox badge | 11 mutants across three passes | **11 of 11 confirmed to kill their own assertion.** TWO of them found gate defects rather than confirming code (see below) |
| `gate-optimistic-settings.mjs` (AC 18, phase 3 Step 1) | the four preferences roll back; theme symmetric over key absence | 2 mutants: theme rollback re-writing the captured value as a string; `mutatePref`'s rollback made a no-op | `FAIL: A1 … not the string "null"` with A2 still green; then **6 FAILED** across B, C and D |
| `gate-optimistic-feeds.mjs` (AC 19/20, phase 3 Steps 2–3) | rename and move paint first, bounce back with their own message, never snap back | 4 mutants: `renameFeed` paint removed; `renameFolder` paint removed; `moveFeed` reverted to server-first; a transient snap-back on the move's success path | Case 1 + Case 2 setup; Case 3; Case 5's 42 samples; and **one stray sample out of 42** that both endpoint assertions passed over |
| `gate-optimistic-sources.mjs` (AC 21, phase 3 Step 4) | every converted site routes through the helper | 5 mutants: a direct `fetch` in `runSave`, in `setDensityPref`, in `moveFeed`; a graded name that does not resolve; `renameFeed`'s body emptied | each failed ONLY its own check; the last proves check 3's PRESENCE half is real |
| `gate-optimistic-sources.mjs` (AC 22, phase 3 Step 5b) | no NEW user-facing string carries an em-dash | 2 mutants: an em-dash into a live UI string; an em-dash into a comment | **The first one FOUND A GATE DEFECT** (below); the comment correctly stayed legal |

**Three mutation checks in this spec found a defect in the GATE rather than confirming the code, and
that is the ledger's most useful column.**

1. *Phase 2, Case A1.* The specified mutant failed A2's assertion and A1's identical one PASSED: A1
   removes the row before the response, so a `save-prompt` count of 0 held whether the prompt closed
   or was carried off with its container. The assertion was decorative and was removed from A1.
2. *Phase 2, Case E assertion 3.* First run PASSED under the mutant, because the save's own refetch
   settled within milliseconds and the dip was never sampled. Fixed by parking the refetch, turning
   a race into a state the test controls. Re-run: FAILED, as it always should have.
3. *Phase 3, the em-dash check itself.* Mutant A put an em-dash into a live UI string and the gate
   stayed green. It was diffing `<base>...HEAD`, so an UNCOMMITTED change was invisible to it — a
   source check that can only see committed code cannot gate the code you are about to commit,
   which is exactly when it must speak up. Now diffs the merge base against the WORKING TREE.

That is three separate times a green assertion turned out not to be evidence. It is the reason this
project's rule is that a gate counts only once a mutant has failed it.

#### 5b — the em-dash source check

Implemented inside `gate-optimistic-sources.mjs`. Scope is the DIFF against the merge base with
`main`, restricted to string literals, in `src/` only, excluding `*.test.ts(x)`. Comments,
`scripts/` and test names are excluded because the rule is about copy that reaches a user.

**Measured rather than assumed:** with all three included, the first run reported 40 offenders and
every one was a gate assertion message or a test name. A check whose output is 100 percent noise is
the shape that gets deleted rather than obeyed, so the scope was narrowed to what the rule is
actually about, and the exclusions are named in the gate rather than left implicit.

    ok: AC 22: no string literal added on this branch contains an em-dash (diffed against e215933)
    ok: AC 22: the check had something to test (530 string literal(s) added on this branch)

The second line is the anti-vacuity half, same shape as AC 7's: without it an empty diff or a broken
literal matcher would pass by finding nothing to test.

#### 5c — the full suite

All **91** `scripts/gate-*.mjs`, run serially against the lane, plus `pnpm typecheck` and
`pnpm test`. The sweep reported 84 PASS / 7 FAIL; after chasing each failure to a root cause the
standing is **86 pass, 5 blocked on environment or invocation, and ZERO attributable to this
branch.** (Two of the seven turned out to be artifacts of HOW the sweep ran, not failures at all:
`gate-probe-poll` passes clean when given its real runtime, and `gate-analytics` loses five of its
seven when the server is warm.) Each was chased rather than assumed environmental, because "believed
environmental but not proven" is exactly the state the handoff already carried for one of them.

| Gate | Root cause | How it was established |
|---|---|---|
| `gate-b-flag` | needs a CLI argument (`closed\|open`); the runner invoked it bare | its own usage line |
| `gate-poll` | `CRON_SECRET is not set in the environment` | its own message |
| `gate-analytics-inlined` | `VITE_OPENPANEL_CLIENT_ID` and `VITE_OPENPANEL_API_URL` unset for the build | its own message |
| `gate-probe-poll` | killed at 420s by the runner's watchdog; it asserts a 360s cadence, so it legitimately needs longer | **re-run uncapped: exit 0, every assertion green** |
| `gate-a-methods` | the magic-link email points at `:3000` (the app's configured URL) while the lane serves `:3100`, so the gate navigates to a dead port. `BASE_URL` cannot reach it | **reproduced identically at the branch point** |
| `gate-d-passkey` | 2 assertions, both "the enrolled passkey is not there"; one of them is on `/account`, which this branch does not touch at all | **reproduced identically at the branch point AND on branch code against a fresh database** |
| `gate-analytics` | 2 assertions, a missing published-blog-post fixture in the lane database | **branch-point code against the SAME lane database fails exactly those 2** |

**The control was a real one, not an argument.** A `git worktree` at the merge base (`e215933`) with
its own dev server was stood up and the ambiguous gates re-run against it in three configurations:
branch-point code + fresh database, branch-point code + the lane database, and branch code + a fresh
database. That is what turns "none of this touches my diff" into evidence. The worktree and both
scratch databases were torn down afterwards.

**⚠ It also CORRECTS the standing open item 4b in the handoff, which said `gate-analytics` fails 7
assertions "believed environmental but NOT PROVEN".** It fails **2**, not 7. The other five were
marketing-page 404s (`/`, `/features`, `/faq`, `/privacy`, the SSR check) from a **cold dev server**:
the sweep hit `gate-analytics` fourth, before those routes had been compiled. The same server
returned 200 for all of them minutes later, and a freshly booted server 404s them too. Five of the
seven failures that item has been carrying for two phases were an artifact of when the gate ran, not
of anything in the code or the database.

**A bug in the runner, caught only because it records exit codes.** The first sweep reported all 91
gates as `FAIL(127)` in 0s: macOS ships no `timeout`/`gtimeout` and the per-gate cap used it. A
runner that had grepped its children's OUTPUT for the word FAIL would have found none and reported
91 passes. Replaced with a background watchdog.

Also green, run last against the final tree:

    pnpm typecheck                clean
    pnpm test                     44 files, 689 tests passed
    gate-optimistic-sources       PASS   (AC 7 + AC 21's three AST checks + AC 22's em-dash check)

#### 5f — what the review rounds added, after 5a to 5e were first written

The ledger above is the state at implementation. Three review rounds then added work, and the
mutation-check count with it. Recorded here rather than rewritten into 5a, so the sequence stays
visible:

| Added in review | Gate or test | Mutation checks |
|---|---|---|
| `sidebarTree.test.ts` — the six pure reconcilers, extracted so they could be tested at all | 24 unit tests | **9**, enumerated over the lines: the not-found no-op, both sides of the unread arithmetic, the created-target row and its name, the skipped creation, both re-sorts, `folderNameOf`'s `allFolders` fallback, and its PRECEDENCE (the reviewer's own surviving ninth mutant) |
| `optimisticMutation.test.ts` case 19 — a throwing `snapshot` | 1 unit test | **1**, via the new `size()` accessor. TWO earlier versions of this assertion could not fail, which is why the accessor exists |
| AC 21 walker hardening | `gate-optimistic-sources.mjs` | **6**: `window.fetch` on the own path; `fetch` in an eager `.mutate` property; a hand-rolled `setLayoutPref`; a namespace-imported transport beside a decoy `.mutate`; a hook called directly; an exported const-arrow transport |
| The settings reconcile | `gate-optimistic-settings.mjs` cases E, E2, E3 | **3**, one per guard: no reconcile (E), re-reading all three fields (E2), dropping the generation check (E3) |
| The chained rename | `gate-optimistic-feeds.mjs` case 7 | **1**: restoring the `if (trimmed)` guard on the rollback |

**Totals for this phase: 12 mutation checks during implementation, 20 more across the three review
rounds. Four of the 32 killed NOTHING on their first attempt and exposed a vacuous assertion or a
blind test instead of confirming the code** — the theme-string check that needed a working-tree
diff, the two attempts at asserting the registry cleanup, and the first Case E that never chained.

#### 5d and 5e — deferred to the PR, per the 2026-08-06 decision

Not run in this phase. The branch stays banked and unpushed, so there is no PR to carry them. Both
obligations are recorded in `docs/HANDOFF-riverbed-optimistic.md` for the session that opens it:

- **5d** `docs/lanes/optimistic-mutations.md` is deleted in this lane's PR, and **only after** its
  durable findings are extracted into the PR body. It is deliberately NOT deleted now: deleting it
  while no PR exists would destroy the findings with nowhere to have put them.
- **5e** the spec, all four phase files and the handoff ride the PR that carries the code. They are
  committed to the branch either way; only the PR is deferred.

## Review log

- 2026-08-06 — review-plan pass 1 — BLOCKED — 7 blocking / 0 advisory. Just-in-time pass, run after
  phases 1b and 2 landed. Findings, all staleness or gate-correctness against the current tree, all
  applied: Check 1 graded `doSave` when phase 2 had moved the mutation into `runSave`; the
  `'/app-save'` twice-in-`reader.tsx` premise was no longer true (once, at `:1683`); mutation check
  4 said seven graded functions when there are nine; every `reader.tsx` citation had drifted 150 to
  350 lines; the `mutate({…})` shorthand did not match the real
  `mutatorRef.current!.mutate({…})` shape, which Check 3's matcher depends on; AC 8 appeared in no
  ledger bucket, so the buckets summed to 21 of 22; and the ledger called AC 5/6 closed while
  Verification item 12 still carried their walkthrough. Added mutation check 5 for Check 3's
  presence half, which no existing mutation check exercised.
- 2026-08-06 — review-code round 1 — BLOCKED — 3 blocking / 6 advisory. (1) Six pure sidebar
  reconcilers had NO unit coverage and could not be tested where they sat; the browser gates drive
  one path through `withFeedMoved` and no gate in the suite reads a folder's unread badge, so the
  whole count arithmetic was unasserted. (2) The AC 21 AST walker passed three broken shapes, each
  demonstrated by EXECUTING the walker: a bare-identifier-only `fetch` match, skipping the whole
  `.mutate` subtree including the eagerly-evaluated `key`/`intent`, and no positive obligation for
  the settings family, whose real conversion site `mutatePref` was ungraded. (3) A throwing
  `snapshot` escaped `mutate` itself, since it runs before the call is registered — reachable via
  `localStorage` where site data is blocked, leaving every theme button dead for the session.
- 2026-08-06 — review-code round 2 — BLOCKED — 2 blocking / 5 advisory. (1) The reconcile added in
  round 1 wrote all three preferences behind a guard scoped to one key, so a write on one field
  clobbered another field's in-flight write, and nothing re-checked after the read. (2)
  `BYPASS_NAMES` was hand-listed and matched only bare identifiers, so a namespace-imported
  transport call beside a decoy `.mutate` passed.
- 2026-08-06 — review-code round 3 — **CLEAN** — 0 blocking / 3 advisory, all three fixed rather
  than waived. Three passes used of three.

### The stall, and what was decided about it

**The reconcile carried a defect twice running in the same function, which is PIPELINE.md's stall
shape (b), so the loop stopped and escalated rather than firing another round.** Nick's decision
(2026-08-06): scope it per field and re-check, rather than move the trigger a third time.

The three attempts, each defeated by a different oracle, recorded because the pattern is the
lesson:

1. **Reconcile on success.** Races the second write's rollback in a chain: the first write's read
   lands before the rollback, which then puts the stale value straight back. Caught by a mutation
   check during implementation.
2. **Reconcile when the chain drains, re-reading all three fields.** Couples fields the key's field
   group exists to keep apart, and applies an answer that a later action overtook. Caught by review.
3. **Two `pending` checks around the read.** They MASK each other — removing either alone kills
   nothing — and neither can see the case that matters, because a write started during the read may
   have finished by the time the answer lands. Caught by a mutation check that killed nothing.

The shipped design is a per-field read plus a generation counter bumped at call time. The two
guards are genuinely complementary, and round 3 confirmed each is now killed by its own case: the
pre-read `pending` early-out by Case E's sampling, the generation check by Case E3.

**Building the test took two wrong turns as well**, and both would have shipped a green gate over a
broken guard: parking the read and continuing it after release sends it AFTER the later write, so
it answers with fresh data and there is nothing stale to test; and releasing both parked reads
together lets React batch the two writes into one render, so the stale value never paints. The case
only became an oracle once the response was captured up front and the reads released one at a time.

- 2026-08-06 — review-plan pass 2 — **APPROVED** — 1 blocking / 0 advisory, fixed. Pass 2 fact-checked
  pass 1's own edits rather than re-reviewing the plan, and found exactly the failure that shape of
  pass is for: one re-pointed citation was wrong by three lines (`:1780` pointed at a blank line;
  the folder-rename failure message is at `:1777`). Corrected and re-verified against the tree. The
  other 26 re-pointed citations, the 22-AC ledger arithmetic, the nine-function list, and the claim
  that mutation check 5 isolates Check 3's presence half were each checked and confirmed. Two
  passes used of two.
