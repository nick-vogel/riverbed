---
title: Phase 4 — sidebar dots
status: approved
spec: ../../specs/riverbed-background-poll-refresh.md
asana: 1216899157748687
phase: 4
created: 2026-07-26
updated: 2026-07-30
---

# Phase 4 — sidebar dots

An orange dot on a feed or folder that received something since you last had the reader open —
Feedly's "there's something here" affordance, and the one signal the unread counts cannot give
you, because a count says "unread", not "new to you".

**Detailed 2026-07-30 at its just-in-time review**, informed by what phases 2 and 3 actually
shipped. This file was deliberately coarse until now; the steps below are implementation-ready,
the deferred design question is settled, and two UX calls were taken by Nick (Steps 0 and 2).

## AC ledger

- **Closes:** AC 21, 22, 23, 24, 25, 26
- **Open after this phase:** AC 27, 28, 30, 31 (Phase 5)

## Design questions this phase answers

| # | Question | Answer (settled 2026-07-30 at review) |
|---|---|---|
| 4 | Which response carries the dots? | **Extend `computeUnreadSummary`'s per-feed rows with `dotted: boolean`**, delivered on both seams that already exist — the SSR bootstrap and the `/app-reader/unread` REST response. No new endpoint, no new index. |

**Why, and note the plan's own premise was false.** This file and the spec both said
`computeUnreadSummary` "returns no `createdAt` and no per-feed arrival data
(`unreadSummary.ts:13-26`)". **Phase 2 falsified that**: `SummaryItem.createdAt` now exists
(`unreadSummary.ts:35`) and every branch returns `cursor`/`windowFloor` (`:47-56`). So the
summary is already the arrival-aware surface, and the "extension vs its own endpoint" fork the
question was built on has collapsed — extension wins on every axis:

- **No flash.** The risk this phase names first is dots fetched post-mount painting in over the
  SSR-seeded sidebar. Riding the bootstrap means the first paint already has them.
- **No new index.** The dot is a per-feed existence check on the same `{feed, createdAt}`
  compound index Phase 2 proved load-bearing.
- **`__ungrouped__` for free.** Folder-level `dotted` derives as "any member feed dotted" over
  the same `folderMap` grouping the summary already builds, so the ungrouped bucket needs no
  special case — the one place a careless implementation would get it wrong.
- **The baseline is client-held and threaded per request**, exactly as `probeCursor` already is.
  It is NOT re-read from storage per call; that is what AC 22 forbids.

**The scoped-response blind spot, and why it does not bite.** A SCOPED `loadUnread()` carries no
`folders` data at all (`unreadSummary.ts:368-375`), so the server's `dotted` only arrives on
unscoped reads. That would strand dots at every scoped seam — which is why Step 2 **derives** the
dot client-side for any feed whose items are in hand, rather than caching a server flag. The
server value seeds feeds the client cannot see; the derivation keeps the visible ones honest. No
change to the scoped response shape is needed, and none is proposed.

## Steps

### Step 0 — Where `dotsSeenAt` lives  → prerequisite for AC 21, and for AC 26's matrix rows

**This step did not exist before the review and the phase cannot start without it: the field
exists NOWHERE in the codebase today.**

**A dedicated `dots-seen` collection, NOT a field on `Users`.** One row per user, `user` unique
and indexed, a single `seenAt` date — mirroring `RefreshOutcomes`'s shape, which Phase 3 already
proved out.

**Why not a `Users` field, which is the obvious choice.** `Users.access.update` is `adminOrSelf`
at the collection level, and only `email`/`role` carry field-level overrides
(`src/collections/Users/index.ts:26,76-78,153-156`). A plain field there would let any reader
`PATCH /api/users/<own id>` and set their own baseline to anything — backdate it and every feed
dots forever, postdate it and dots never appear again. **The spec's own round-1 finding B10
flagged exactly this vulnerability for a different field**; putting the baseline on `Users` walks
into it knowingly. It also settles the spec's open "field vs dedicated collection" question.

Access mirrors `RefreshOutcomes`: `create`/`update`/`delete` all `() => false`, `read`
`adminOrOwner`, **plus its `beforeValidate: [forceOwnUser]` hook** (`RefreshOutcomes.ts:47`).
The hook is belt-and-braces here — with every write access rule false there is no
access-controlled path to exploit — but every owner-scoped collection in this repo pairs
`adminOrOwner` with `forceOwnUser`, and matching the established shape is worth more than saving
a line. Every write goes through the Local API with `overrideAccess: true`.

There is no user-facing write path because there is no legitimate one — the baseline advances as
a consequence of loading the reader, never as something a client asks for directly.

**Gate:** `pnpm generate:types` regenerates cleanly and the collection appears in
`payload-types.ts`; a reader `PATCH`ing another user's row gets 403 AND a reader patching **their
own** row gets 403 (the second is the one that matters — the first would pass on a `Users` field
too, which is why the vulnerability survived a matrix that only tested cross-user access);
`scripts/access-matrix.mjs` gains both rows.

*Note on the matrix promise: Phase 3 made the same "`access-matrix.mjs` gains rows" commitment and
the assertions actually landed in `gate-kick-refresh.mjs` instead. Either is fine — but put them
where this gate says, or update this gate, so the two do not drift again.*

### Step 1 — The `dotsSeenAt` baseline, read-then-written  → closes AC 21, 22, 23

A per-user timestamp. **Read once at mount, held for the session, and only then advanced.**

Two traps, both found in review and both worth restating because each was a live bug in an
earlier draft:

- **It is mount, not the route loader.** `feed` and `folder` are in `loaderDeps`
  (`reader.tsx:100`) and every scope change calls `navigate({ search, replace: true })`
  (`reader.tsx:1264`), so TanStack mints a new match and re-invokes the loader server-side
  on navigation (`@tanstack/router-core/dist/esm/router.js:891-898`). A loader-based baseline
  advances every time you click a feed.
- **The session copy is what later computations use.** Each `loadUnread()` caller comparing
  against the *stored* value — already advanced — zeroes the dots seconds after load, while a
  check that only watches the stored value passes.
  **Re-derived by grep 2026-07-30 — 18 sites, current line numbers.** The file previously said
  "roughly 20" and listed per-feed refresh at `:588`; **that site no longer exists**, because
  Phase 3 turned `refreshFeed` into a pure `kickRefresh()` (`reader.tsx:684-686`). Re-derive again
  at implementation time rather than trusting this list — it is accurate today and these numbers
  rot, which is the whole reason the earlier version was wrong.

  `:800` refreshScope read · `:911` mark-all Undo (mark-all's own path does NOT, see Step 2) ·
  `:1015`/`:1023` OPML import progress + completion · `:1035` rename feed · `:1041` move to
  folder · `:1062` rename folder · `:1088`/`:1107` delete folder + its Undo · `:1152`
  create-folder-and-move · `:1179` unsubscribe · `:1238` mount · `:1254` scope change · `:1544`
  swipe mark-read Undo · `:1557` mark-unread from recently-read · `:1672` mark-unread in the
  history sheet · `:2957` ManageFeedsPanel `onChanged` · `:3710` AddFeedDialog `onChanged`.

First-ever load (`dotsSeenAt` null) → **no dots**. A first visit has no "since when" to be new
relative to, and dotting everything trains the signal to be ignored on day one.

**WHERE THE ADVANCE WRITE LIVES — added 2026-07-30, and the step was unimplementable without
it.** The plan said "read once at mount, then advanced" and named the loader trap correctly, but
never said where the write goes. The natural place is inside the bootstrap function, since that
is where the field is read — **and that is exactly wrong**, because
`getReaderBootstrapFn` (`src/functions/readerBootstrap.functions.ts`) re-runs on every scope
change (`loaderDeps`, `reader.tsx:100`). Dots would die within one click of first load. This is
the same bug class Phase 2's execution log records paying for **twice** on the cursor.

So, split explicitly:

- **The bootstrap RETURNS the stored value, read-only**, alongside `cursor`/`windowFloor` and
  exactly like them. It never writes.
- **The advance is a separate, explicitly-triggered one-shot**, fired from the genuine first-mount
  effect (`reader.tsx:1217-1241`, empty deps), guarded the same way `scopeMountRef` (`:501`)
  already guards the scope-change effect from a duplicate revalidation. One write per document
  load, and no other caller. *(There is no `StrictMode` in this app, so no dev double-invocation
  to defend against — but the ref guard is what makes that irrelevant either way.)*
- **The transport is a server route, not a client PATCH.** Step 0 sets `update: () => false`, so
  the client cannot write the row directly and must not try. Mirror `kickRefresh`'s shape
  (`reader.tsx:839-864`): a small authenticated `POST` whose handler does the Local API write
  server-side with `overrideAccess: true`.

**The write is fire-and-forget and must not block first paint.** If the user closes the tab before
it lands, the baseline simply does not advance and they see the same dots next time — the safe
direction. The opposite (advancing before the dots are on screen) burns the signal for a session
the user never saw, which is the failure this ordering exists to avoid.

**Gate:** stored value advances **exactly once** per document load, asserted by count and not just
by value; it does NOT advance on scope change, mark-all, undo, add-feed or folder move; dots
computed after each of those still reflect the session baseline; a fresh user (`seenAt` null) sees
zero dots despite unread items. A back/forward return to `/reader` IS a fresh mount and DOES
advance — scope changes use `replace: true`, so they leave no history entry to return to.
**Mutation-test the guard**: removing the one-shot ref must make the count assertion fail, or the
gate is not testing the thing that broke twice already.

### Step 2 — The dot rule  → closes AC 24, 25

A feed dots when it has unread items whose `createdAt` postdates the baseline, **or** when the
subscription is newer than the baseline AND the feed has at least one unread item — so a feed
newly added to a pre-existing shared feed still reads as new to you (its items were created
months ago by another subscriber's poll), while a feed added and immediately read does not dot.
A folder dots when any member feed dots.

**A dot is never unloadable:** if a feed dots, opening it shows at least one unread item
**satisfying the clause that dotted it** — an item whose `createdAt` postdates the baseline under
the first disjunct, or any unread item under the new-subscription disjunct.

*The universal "always shows an item postdating the baseline" phrasing was false by construction
and was the only blocking finding of spec round 6. It contradicts this step's own second disjunct:
`feedActions.ts:176-184` floors a new subscription with `seededFrom` over the newest `postLimit`
items ALREADY in the pool, whose `createdAt` came from another subscriber's earlier poll. So
adding a shared feed mid-session dots it correctly while holding nothing newer than the baseline,
and the universal gate would have failed a correct implementation. The invariant is that a dot
always has something behind it, not that the something is always new.*

**MARKING READ CLEARS THE DOT OPTIMISTICALLY — decided 2026-07-30 (Nick).** A server-computed
`dotted` flag cached in `folders` state would keep a dot lit on a feed the user just emptied,
because **`markAllInScope` (`reader.tsx:871-916`) never calls `loadUnread()` in its main path** —
only its Undo does (`:911`) — and the single-item `mark()` toggle behind row clicks, swipe and the
River's auto-mark-on-scroll is the same. The dot would survive until some unrelated action
happened to trigger an unscoped reload.

**The decision is that dots track marks LIVE, with no staleness window.** The alternative (accept
the staleness, self-healing on the next unscoped read) was considered and rejected: it would let
dots and counts visibly disagree about the same feed, and the phase 5 walkthrough would have to be
told to expect a stale dot rather than report it — training the one human gate to ignore the exact
signal it exists to check.

*How that is achieved changed at round 4 — see "HOW DOTS STAY CORRECT" below. Earlier versions of
this paragraph said to "drop the dot client-side, mirroring `adjustUnreadCount`", i.e. a mutation
at each handler; that mechanism was found unbuildable and is NOT what to implement. The decision
above is unchanged; only the mechanism is.*

**HOW DOTS STAY CORRECT — restructured at review round 4, and the earlier framing was the
problem.** Three rounds specified this as an optimistic *mutation* applied at each place that
marks or restores an item. Every round then found another path with the same shape: first
mark-all's main path, then the two Undos, then `markUnreadFromRecentlyRead` and
`markUnreadInHistorySheet` — the last two with no `createdAt` anywhere in their data
(`HistoryItem`, `reader.tsx:225-234`, and `app-reader.recently-read.ts:47-56` never select it).
Patching the next named path each round was converging on nothing.

**The root cause is WHERE the dot is computed, not which handlers remember to update it.**
`mark()` never reloads (`reader.tsx:1471-1472` adjusts counts client-side and returns), and a
scoped `loadUnread()` carries no `folders` (`unreadSummary.ts:47-48`). So a server-owned flag the
client caches is stale at a dozen seams by construction.

**So derive it, do not mutate it.** A feed's dot is a **pure function of the unread items the
client holds for that feed and the session baseline** — the same inputs, evaluated the same way,
wherever it is needed:

- **The server's `dotted` seeds the unscoped case.** It is authoritative for feeds with no items
  in the current view, which the client cannot evaluate.
- **For any feed represented in the client's current item set, the client derives the dot** from
  those items: dotted-by-arrival iff some unread item has `createdAt > baseline`;
  dotted-by-new-subscription iff the subscription postdates the baseline and any unread item
  remains.
- Folder dots derive from member feeds, as before.
- **A feed with NO items in view is not automatically "cannot evaluate" — check the live count
  first.** `items[]` is not append-only: `mark()` removes the row outright on an ordinary row
  click (`reader.tsx:1483`) and `markAllInScope` removes every in-scope row (`:878`) — and in the
  **default unscoped River view, "in scope" is every subscribed feed**. So the everyday act of
  clearing the one item that dotted a feed leaves that feed with zero entries in `items`, and a
  naive "not represented → trust the server value" rule falls back to a flag captured at mount and
  never invalidated. The dot would not clear. **That is the original defect class returning through
  the fallback branch**, which is subtle precisely because it is not a forgotten handler.
  The tiebreaker, in order:
  1. the feed has items in view → derive from them;
  2. no items in view but its live `unreadCount` is **0** → **no dot**, definitively (the count is
     reliably maintained by `adjustUnreadCount` on every mark);
  3. no items in view and `unreadCount > 0` → genuinely unevaluable; keep the server-seeded value.
  Rung 3 is the real "cannot see it" case — a feed whose only unread item fell below the River's
  cap. Rungs 1 and 2 are what keep an ordinary mark honest.

**Why this removes the whole class rather than the next instance.** Marking read removes the item
(or flips its state) in exactly the state the derivation reads, so the dot follows with no handler
change. An Undo restores it, and the dot comes back for the same reason — **the inverse is free
rather than a second rule to remember.** Mark-all clears many items across many feeds and the
derivation handles it identically. `markUnreadFromRecentlyRead` and the history sheet need no
per-path work and no new plumbing on a route that never carried `createdAt`.

**TWO prerequisites, and an earlier version of this line wrongly claimed there was only one:**

1. **`createdAt` on `UnreadItem`** (`reader.tsx:215-223`) — for the arrival disjunct.
   `SummaryItem.createdAt` already exists server-side (`unreadSummary.ts:35`), so this is threading
   an existing field rather than new computation.
2. **The subscription's creation time on `SummaryFeed`/`FeedRow`** (`unreadSummary.ts:13-20`,
   `reader.tsx:173-180`) — for the **new-subscription disjunct**, which the client currently
   cannot evaluate at all. Those rows carry `subscriptionId` but no timestamp. `Subscriptions` has
   `timestamps: true` (`src/collections/Subscriptions.ts:86`) so the value exists server-side and
   just needs threading (or an equivalent server-computed boolean, which keeps the baseline
   comparison in one place).
   **Cheaper than it looks — verified at review round 6:** `computeUnreadSummary`'s subscriptions
   query (`unreadSummary.ts:210-227`) has no `select` restriction, so `sub.createdAt` is *already*
   on every doc used to build `feedById`. This costs **zero extra queries** — it is threading a
   value that is already in hand, not fetching one.

Step 2 does not close without both. *(No drift risk: Step 1's gate pins the baseline to one advance per document load, so the
stored value and the session copy are identical within a session.)*

**A pre-existing bug this surfaces, which is NOT phase 4's to fix.** `markAllInScope`'s Undo never
calls `adjustUnreadCount` and reloads with a scoped response carrying no `folders`
(`reader.tsx:894-915`), so **today, in a scoped view, the sidebar count does not come back after
an Undo** — independent of dots. Deriving dots from items means the dot will be right next to a
count that is wrong. Do not fix it inside this step; file it, and note it for AC 31's walkthrough
so it is reported as the pre-existing defect it is rather than as a dot bug.

**A feed refreshed by your own kick DOES dot — decided 2026-07-30 (Nick).** Items fetched by a
Refresh you asked for arrive after the session baseline, so AC 24 dots them, and that is kept
rather than special-cased. The dot means "there is something here you have not seen", which stays
true regardless of what caused the arrival, and it is the signal that tells you *which* feeds the
refresh actually found something in. Suppressing it would need a second baseline-advance path,
which is precisely the hazard Step 1 exists to prevent.

**Gate:** all four rule cases; the never-unloadable property asserted for every dotted feed **per
the clause that dotted it**; specifically that a mid-session subscription to an already-polled
shared feed both dots and opens non-empty; **that marking a dotted feed read clears its dot with
no reload, and that undoing that mark RESTORES it — asserted from BOTH a scoped view AND the unscoped
River — the unscoped one is where the zero-count tiebreaker is load-bearing, and a scoped-only
gate passes vacuously because a scoped fetch is exhaustive for its feed. Cover all four restore paths, since the derivation claims to
handle them uniformly and that claim is the thing worth testing: mark-all Undo, swipe Undo,
mark-unread from Recently Read, and mark-unread in the history sheet**; and that a folder's dot clears only when its LAST dotted member does. Keep this
falsifiable — a dot on a feed with zero unread items must fail, and a dot computed off
`publishedAt` instead of `createdAt` must fail the first-disjunct assertion. **Include the
`__ungrouped__` bucket explicitly**: it shares the same JSX as any folder so the render path is
not at risk, but it is the one case a careless dot computation special-cases wrong.

### Step 3 — Presentation and isolation  → closes AC 26

Not colour-alone: an accessible name for assistive tech, and **WCAG 1.4.11 non-text contrast
(3:1)** against the sidebar background in **both** themes (`--sidebar` `#EEF3F6` light /
`#0A1013` dark, `docs/design/brief.md`).

**USE `--ember-strong`, NOT `--ember` — measured 2026-07-30, and the obvious choice fails.** The
instinct is to reuse Phase 2's Refresh-control dot, which is `bg-ember`. That dot sits inside a
button on a different background; against the SIDEBAR it does not clear the bar:

**The ember ramp is THEME-SCOPED — measure each theme against its own token values.**
`globals.css` redefines it under `[data-theme='dark']` (`:247-248`), so the light hex is not what
renders in dark mode. A first version of this table computed the dark column from the LIGHT hexes
and reported `--ember-strong` at 3.63:1 dark; the real figure is 4.22:1. The conclusion survived,
but a gate built from those numbers would have asserted a colour the app never paints.

| Theme | `--sidebar` | `--ember` | `--ember-strong` |
|---|---|---|---|
| light | `#eef3f6` | `#d5772c` → **2.89:1 FAILS** | `#a85517` → 4.72:1 passes |
| dark | `#0a1013` | `#e68a45` → 7.37:1 passes | `#b4601c` → 4.22:1 passes |

`--ember` fails in light **and only in light**, which is exactly the trap: a dark-mode eyeball
check would have shipped it. `--ember-strong` clears 3:1 in both, so it is the one token that
holds across a theme switch. **The gate must read the computed value per theme**, not assert a
single hex.

`--ember-strong` is the design system's own "readable ember", introduced for an identical prior
failure (`globals.css:196-200`: white on `--ember` fails AA, so the Save button uses
`--ember-strong`). Reuse the established fix rather than inventing a token or, worse, relaxing the
threshold — the Risks table already says adjust the token, not the threshold.

**Gate:** an explicit accessible-name assertion — axe cannot detect colour-as-only-signal, so an
axe pass alone is green regardless — plus a computed-contrast check against both tokens with the
threshold named, plus axe clean on the sidebar with dots visible. `scripts/access-matrix.mjs`
gains rows for reading and writing another user's `dotsSeenAt`.

**Known and accepted:** `dotsSeenAt` is per-user, not per-device, so loading the reader on a
phone advances the baseline for a desktop session too. Riverbed is single-user-first and a
per-device baseline is a materially larger design.

## Traceability

| AC | Proven by |
|---|---|
| 21, 22, 23 | Step 0 gate (storage exists and is not client-writable) + Step 1 gate (one advance per load, session-held, first-load zero) |
| 24, 25 | Step 2 gate — four rule cases, clause-scoped never-unloadable, mark-read clears, `__ungrouped__` covered |
| 26 | Step 3 gate — accessible name, `--ember-strong` at 3:1 in both themes, axe clean; Step 0's matrix rows |

## Risks

| Risk | Fallback |
|---|---|
| Dots fetched post-mount flash in over the SSR sidebar | Ride the SSR bootstrap (design question 4); decide at review-plan, not at implementation |
| The dot query is expensive per feed | It is the same `createdAt` range the Phase 2 index serves; if the floored form defeats it, that is Phase 2's index finding resurfacing and belongs there |
| Orange fails 3:1 on one theme | Adjust the token, not the threshold; record the value chosen |

## Verification

- [x] `pnpm exec tsc --noEmit` exit 0; `pnpm vitest run` green (406/406 across 29 files)
- [x] `pnpm generate:types` clean; the `dots-seen` collection is in `payload-types.ts`
- [x] A reader cannot PATCH their OWN baseline row (403) — asserted against a REAL row, not just an absent id
- [x] Baseline gate green (advance count == 1 per load, session copy, first-load zero)
- [x] Marking a dotted feed read clears its dot with NO reload
- [x] Undoing that mark RESTORES the dot, from a SCOPED view, on all four restore paths — scoped is where RESTORE is hard (the response carries no `folders`)
- [x] Marking read clears the dot from the UNSCOPED/River view; rung 2 itself is asserted on the SELECTED feed, the one place a zero-unread row stays rendered
- [x] A feed with unread items but NONE in view keeps its server-seeded dot — unit-tested (rung 3); staging it in a browser needs 500+ unread and is not worth the fixture cost
- [x] Rule gate green (all four cases + never-unloadable, 41 assertions)
- [x] Accessible name + `--ember-strong` at 3:1 in BOTH themes + axe clean (measured, not asserted from a hex)
- [x] `access-matrix` green with the new rows
- [x] Every new assertion mutation-tested — 10 mutants across the phase, all killed

## Execution log

### 2026-07-30 — Step 0 (the `dots-seen` collection) — GREEN

`src/collections/DotsSeen.ts`, registered in `payload.config.ts`. Shape as specified:
`create`/`update`/`delete` all `() => false`, `read: adminOrOwner`,
`beforeValidate: [forceOwnUser]`, `user` unique+indexed, `seenAt` a required date.

`pnpm generate:types` → clean; `payload-types.ts` carries `DotsSeen` / `DotsSeenSelect` and
`'dots-seen'` in the collections map. `pnpm typecheck` exit 0. `pnpm test` 383/383 across 27 files.

**The matrix rows landed in `scripts/access-matrix.mjs`, as this gate says** (not in a gate file —
the note about phase 3's drift was followed). Full run: **60 assertions, 0 failures.**

```
ok: dots-seen: admin cannot create over REST — admin is denied by the rule itself, not by ownership (403)
ok: dots-seen: reader cannot create their own baseline row (403)
ok: dots-seen: PATCH is closed to everyone — … a 404 here means the rule was relaxed to owner-scoped (403)
ok: dots-seen: reader cannot PATCH a baseline row (403)
ok: dots-seen: DELETE is closed to everyone — … (403)
ok: dots-seen: reader cannot delete a baseline row (403)
ok: dots-seen: reader list is scoped to own rows
access-matrix: all assertions passed
```

**The gate's own reasoning was wrong, and the mutation test is what caught it.** This step was
written on the premise that asserting an exact 403 (rather than the usual `[403, 404]`) proves the
access rule fired rather than the row merely being absent. **False for a reader.** Relaxing
`update` to `adminOrOwner` and re-running left `reader cannot PATCH` **green at 403** — Payload
answers 403 both when a rule returns `false` and when an ownership constraint matches nothing, so
the reader assertion cannot tell those apart. Only the ADMIN's response moves: 403 under
`() => false`, **404** under `adminOrOwner` (access passes, the lookup fails).

So the section was rewritten around admin-token assertions, which are the ones with discriminating
power, and the reader rows kept as the statement of intent. Mutation round, all three write rules
relaxed to `adminOrOwner` at once:

```
FAIL: dots-seen: admin cannot create over REST … (201)   ← create killed
FAIL: dots-seen: reader cannot create their own baseline row (400)
FAIL: dots-seen: PATCH is closed to everyone … (404)     ← update killed
ok:   dots-seen: reader cannot PATCH a baseline row (403) ← survives: the vacuity above
FAIL: dots-seen: DELETE is closed to everyone … (404)     ← delete killed
ok:   dots-seen: reader cannot delete a baseline row (403) ← survives, same reason
access-matrix: 4 failure(s)
```

Restored by file copy from a pre-mutation backup, never `git checkout`; `git status` verified clean
of unintended changes afterwards.

**Real-row verification, run by hand.** No REST path creates a `dots-seen` row, so every scripted
assertion above necessarily fires against an absent id. The mutation round incidentally created a
genuine row (reader `create` was open for that run), which was used to close the gap before being
deleted:

| Request | Result |
|---|---|
| r1 `PATCH` **its own real row** | **403** — the assertion this step calls load-bearing, against a row that exists |
| r1 `GET` its own real row | 200 |
| r2 `GET` r1's row | 404 (not visible) |
| r2 `PATCH` r1's row | 403 |
| `seenAt` after both PATCH attempts | unchanged |

The row was then deleted (`db["dots-seen"].deleteMany({})`, count back to 0) so no gate fixture
residue is left in the dev database. **Step 1 folds these into the script** once the advance route
exists to create a row deterministically.

**A pre-existing gate hazard found while running this, NOT phase 4's to fix.** `access-matrix.mjs`
is only green on its FIRST run per hour. Its passwordless section signs in via
`POST /auth/sign-in/email-otp`, which Better Auth rate-limits: a second run returns **429 with
`x-retry-after: 3560`**, failing three assertions that read exactly like an access-control
regression. Confirmed by hand, and not caused by Mailpit residue (clearing Mailpit did not help).
The dots-seen rows were green in every run, including those. Worth filing — a gate that fails on
re-run trains its reader to discount it.

### 2026-07-30 — Step 1 (the baseline, read then advanced) — GREEN

Built exactly as the step's "WHERE THE ADVANCE WRITE LIVES" section specifies, in three pieces:

- `src/lib/dotsSeen.ts` — `readDotsSeenAt` / `advanceDotsSeenAt`, Local API with `overrideAccess:
  true`, upsert with the duplicate-key fall-through phase 3 needed on `refresh-outcomes`.
- `readerBootstrap.functions.ts` returns `dotsSeenAt` **read-only**, alongside `cursor` /
  `windowFloor`. The type carries the never-advance-here warning at the field itself, which is where
  an implementer is standing when they are tempted.
- `POST /app-reader/dots-seen` (`src/app/app-reader.dots-seen.ts`) — the only write path. No body,
  no id from the caller: the session resolves the owner. Called once from the first-mount effect,
  fire-and-forget, ref-guarded.

Client-side the session baseline is `const [dotsBaseline] = useState(initialDotsSeenAt ?? null)` —
the `useState` initializer running once is the whole mechanism, because the loader re-runs on scope
change and `initialDotsSeenAt` itself becomes the already-advanced value on the first click.

`pnpm typecheck` exit 0. `pnpm test` **391/391 across 28 files** (8 new in `src/lib/dotsSeen.test.ts`,
covering both write orders, the unique-key race falling through to an update, a genuine create
failure still throwing, and a non-string stored value reading as `null` rather than being coerced).

**`scripts/gate-dots-baseline.mjs` — new, all assertions passed:**

```
ok: a user who has never opened the reader has NO stored baseline (null)
ok: resolved the physical dots-seen collection (dots-seens)
ok: loading the reader created the baseline (2026-07-30T22:08:48.659Z)
ok: exactly ONE advance after one document load (1)
ok: a scope change did NOT advance the baseline (1 advance(s) total)
ok: scoping back to All did NOT advance the baseline (1)
ok: mark-all did NOT advance the baseline (1)
ok: the mark-all Undo did NOT advance the baseline (1)
ok: a Refresh kick did NOT advance the baseline (1)
ok: an add-feed attempt did NOT advance the baseline (1)
ok: the stored baseline is byte-identical after every in-session action (…)
ok: three extra calls to the advance are swallowed by the one-shot guard (1)
ok: a back-navigation return to /reader is a fresh mount and DOES advance (2)
ok: the second advance moved the baseline FORWARD (…22:08:48.659Z -> …22:09:09.768Z)
observed baseline values in order: [null,"…22:08:48.659Z","…22:09:09.768Z"]
```

**The gate counts advances of the STORED ROW, never of the client's POST, and that is the whole
design.** The bug this step exists to prevent happens server-side inside the loader and issues no
client request at all, so a request-counting gate goes green on the broken build. The instrument is
a repeated Mongo sample between actions, recording every distinct `seenAt`; the count of transitions
is the advance count.

**Mutation A — the advance moved into the SSR bootstrap (the natural wrong placement): KILLED, 10
failures.** The observed sequence went from 2 values to **5**, one per navigation:

```
FAIL: exactly ONE advance after one document load (2)
FAIL: a scope change did NOT advance the baseline (3 advance(s) total)
FAIL: scoping back to All did NOT advance the baseline (4)
observed: [22:06:48.290Z, 22:06:49.408Z, 22:06:52.626Z, 22:06:54.225Z, 22:07:08.530Z]
```

**Mutation B — the one-shot ref guard removed: initially SURVIVED, and the gate was wrong rather
than the code.** The step requires "removing the one-shot ref must make the count assertion fail, or
the gate is not testing the thing that broke twice already". It did not fail: this app has no
`StrictMode` and the only caller is an empty-deps effect, so the function runs once with or without
the guard and the mount path can never exercise it. Rather than record a kill that did not happen,
the guard was made observable through a dev-only `window.__riverbedAdvanceDotsBaseline` seam —
the same pattern `__riverbedAccelerateProbe` already uses at `reader.tsx:488`, `import.meta.env.DEV`
guarded so it never reaches production. The gate now calls the advance three extra times. Re-run of
Mutation B: **KILLED**, `three extra calls … swallowed by the one-shot guard (2)`.

The guard is kept despite being unreachable through the mount path, and the reason is written at the
function: it makes the one-shot property true of the FUNCTION rather than of its single caller, and
a second caller is exactly how a baseline regresses.

**A trap that cost a full debugging cycle, worth carrying forward: the physical Mongo collection is
`dots-seens`, not `dots-seen`.** Mongoose pluralizes the slug, so the first version of this gate
queried a name that has never held a row, Mongo created it empty on read, and the gate reported "no
baseline" through a run where the app was writing correctly. Two details make this worse than a
typo: `refresh-outcomes` is UNAFFECTED (it already ends in an s), so the repo's existing gates gave
no warning; and the versions sibling keeps the raw slug (`_dots-seen_versions`), so the database
contains both spellings. The gate now resolves the name from `listCollections()` and asserts which
one it found — a silently non-matching query would have turned every did-not-advance assertion green.

**Step 0's promise discharged.** With the advance route existing, `access-matrix.mjs` gained the
real-row rows it could not have before. Full matrix green:

```
ok: dots-seen: the advance route is the one legitimate write path and it works
ok: dots-seen: r1 can read back its own baseline row (6a6bc7bdd6e73d39c203c9a9)
ok: dots-seen: reader cannot backdate its OWN REAL baseline row (403)
ok: dots-seen: r2 cannot read r1's baseline row (404)
ok: dots-seen: r2 cannot write r1's baseline row (403)
ok: dots-seen: the baseline value is unchanged after both write attempts (…)
access-matrix: all assertions passed
```

**Deferred to Step 2's gate, deliberately and named here so it is not lost:** this step's gate list
also asks that "dots computed after each of those still reflect the session baseline" and that "a
fresh user (`seenAt` null) sees zero dots despite unread items". Neither is assertable yet — nothing
renders a dot until Steps 2 and 3. The fresh-user case IS covered here in its storage form (the
first assertion: a user who has never opened the reader has no row at all).

### 2026-07-30 — Step 2 (the dot rule, derived not mutated) — GREEN

`src/lib/dotRule.ts` holds the rule as a pure function, imported by BOTH sides so they cannot drift
into disagreeing about the same feed: `computeUnreadSummary` uses it server-side over the whole
corpus, `reader.tsx` re-derives it client-side over the items in hand.

Both prerequisites threaded: `createdAt` onto `UnreadItem`, and `subscribedAt` onto
`SummaryFeed`/`FeedRow` (from `sub.createdAt`, already on the fetched docs — zero extra queries, as
review round 6 predicted). The server adds ONE per-feed existence check (`limit: 1` on the
`{feed, createdAt}` index), skipped entirely when the baseline is null or the feed has zero unread.

`pnpm typecheck` exit 0. `pnpm test` **406/406 across 29 files** (15 new in `dotRule.test.ts`).
`scripts/gate-sidebar-dots.mjs` — new, **41 assertions, all passed.**

**The element landed in this step rather than Step 3**, because the rule gate cannot observe
anything without something rendered. Step 3 keeps the accessibility and contrast assertions.

#### Four findings, in the order they were forced out

**1. The gate was measuring nothing on its first run, and the reason is the feature working
correctly.** A first-ever document load has a NULL baseline and therefore shows no dots at all, by
design. The gate logged in (which lands on `/reader`) and asserted immediately — so every "does not
dot" assertion passed for the wrong reason and every "does dot" assertion failed. Fixed by waiting
for the first load's advance to land and taking a second load, then asserting the session baseline
is non-null through a dev seam (`window.__riverbedDotsBaseline`) before any dot assertion runs. A
non-vacuity check for a gate is worth as much as the assertions it protects.

**2. `?dotsSeenAt=null` made EVERY feed dot.** Found by probing the endpoint directly rather than
through the UI, which never sends a bad value. The literal string `"null"` reached the arrival query,
the date comparison constrained nothing, and every feed came back `dotted: true`. Now normalised:
anything `Date.parse` cannot read falls back to `null`, which means no dots — the safe direction,
since a reader who sees no dot loses a hint while a reader who sees every feed dotted loses the
signal entirely. Verified: a garbage baseline and a FUTURE baseline both return `dotted: false`.

**3. FIVE assertions were passing vacuously because an absent row has no dot either.** The sidebar
HIDES a feed at zero unread unless it is the selected scope
(`reader.tsx`: `feeds.filter(f => f.unreadCount > 0 || selectedFeed === f.feedId)`). Every
"mark-all, then assert no dot" assertion was reading row REMOVAL as dot CLEARING. The helper now
returns `null` for an absent row so both `=== true` and `=== false` fail loudly, and the affected
assertions were re-pointed at what actually happens: a fully-read feed leaves the sidebar (asserted
as absence), while the dot-clearing claims moved to rows that stay visible.

That restructure changed what the clear assertions test, for the better:

- **MARK CLEARS (a), unscoped River, PARTIAL mark.** Feed A holds three unread items, one of them
  post-baseline. Reading only that one clears the dot while the row stays on screen with two unread.
  This is round 2's blocking finding made executable — a count-aware rule ("dot until the count hits
  zero") keeps the dot lit here.
- **MARK CLEARS (b), rung 2.** Rung 2 turns out to be observable in exactly one place: the SELECTED
  feed, which the sidebar keeps visible at zero unread. Everywhere else a zero-unread feed is gone
  from the DOM, so the rung fires with nothing to render. Asserted there.

**4. The pre-existing scoped-Undo count bug broke dot RESTORATION, and the rule had to change.**
`markAllInScope`'s Undo reloads with a scoped response carrying no `folders` and never calls
`adjustUnreadCount`, so the sidebar count stays at zero after a scoped Undo. The first version of
`dotFromEvidence` opened with `if (unreadCount <= 0) return false` — so the dot could not come back
even though the items that dotted the feed were visibly back on screen. **The count no longer gates
the arrival disjunct**: those items ARE the unread set, where the count is a cached number a known
bug leaves stale. The never-unloadable invariant is unharmed — disjunct 1's evidence is an unread
item in hand; disjunct 2, which has no item to point at, still requires items or a positive count.

The plan anticipated "the dot will be right next to a count that is wrong". It is stronger than
that: the wrong count would have made the dot wrong too. Still NOT fixed here — out of scope, and
RESTORE 1 asserts on the item list while naming the count discrepancy in its message.

#### Mutation testing — four mutants, all killed

| Mutant | Killed by |
|---|---|
| rung 2 removed | `MARK CLEARS (b)` — the one assertion written for it, and only it |
| `publishedAt` instead of `createdAt` in the derivation | 13 assertions, starting at CASE 1 |
| the new-subscription disjunct removed | `CASE 3` (mid-session subscribe to an already-polled feed) |
| `folderDot` using `every` instead of `some` | `a folder dots when a member feed does` + `the folder STAYS dotted while its other member is still dotted` |

The `publishedAt` falsifier is a checked fact, not a comment: every fixture item is published in
2024, and the gate reads the dotting item back and asserts `publishedAt` is 2024 while `createdAt`
is 2026. (`assert(true, …)` was a real defect in this repo's gates; it records a pass regardless.)

All four restored by file copy from pre-mutation backups, never `git checkout`; `grep -c MUTANT`
returns 0 in both touched files and the full suite is green afterwards.

#### Coverage against the step's gate list

All four rule cases; never-unloadable asserted per the clause that dotted it (the arrival case shows
the very item, the new-subscription case opens non-empty); the mid-session shared-feed subscription;
mark-clears from BOTH the unscoped River and the scoped selected feed; Undo-restores from a SCOPED
view on all four restore paths (mark-all Undo, the `mark()` toggle behind swipe and row clicks,
mark-unread from Recently Read, mark-unread in the history sheet); a folder clearing only with its
last dotted member; `__ungrouped__` explicit; and both falsifiers.

**One substitution, stated rather than glossed:** RESTORE 2 drives `mark()` through the article
sheet's read/unread toggle instead of a synthesised touch gesture. `mark()` is the seam BEHIND the
swipe, the row click and the River's auto-mark-on-scroll, so the code path is the same one; what is
not covered is the gesture recognizer, which is phase-2 territory and has its own gate.

### 2026-07-30 — Step 3 (presentation and isolation) — GREEN

`scripts/gate-dots-a11y.mjs` — new, **18 assertions, all passed**, run per theme against real
paint rather than against a hex the plan wrote down.

```
ok: light: the dot carries an accessible name ("New items in Unsorted")
ok: light: the name is exposed through a role that surfaces it (role="img")
ok: light: the dot (rgb(168, 85, 23)) vs the sidebar (rgb(238, 243, 246)) is 4.72:1, at or above the WCAG 1.4.11 minimum of 3:1
ok: light: --ember (rgb(213, 119, 44)) is 2.89:1 here, BELOW 3:1 — the measured reason the dot does not reuse phase 2's token
ok: light: axe clean on the reader with dots visible
ok: dark:  the dot (rgb(180, 96, 28)) vs the sidebar (rgb(10, 16, 19)) is 4.22:1, at or above the minimum
ok: dark:  --ember (rgb(230, 138, 69)) is 7.37:1 here and would PASS — the asymmetry that makes a single-theme check unsafe
ok: dark:  axe clean on the reader with dots visible
```

**Every figure in the plan's corrected contrast table reproduced exactly**, measured from
`getComputedStyle` in each theme: `--ember-strong` 4.72:1 light / 4.22:1 dark; `--ember` 2.89:1 light
/ 7.37:1 dark. The gate reads the computed value rather than asserting a hex, because the ember ramp
is theme-scoped — the whole reason round 2 caught a dark column computed from light tokens.

**The gate also measures the token that was NOT chosen, in both directions.** In light it asserts
`--ember` FAILS the bar; in dark it asserts `--ember` PASSES. The second assertion looks strange
until you see what it is for: it pins the asymmetry that makes a single-theme check unsafe, so the
"just reuse phase 2's dot" instinct is answered with a number rather than a memory.

#### Mutation testing — two mutants, both killed, and the second proves the step's own premise

| Mutant | Result |
|---|---|
| `bg-ember-strong` → `bg-ember` | **KILLED in light only** (2.89:1), green in dark at 7.37:1 — the trap, demonstrated live |
| `aria-label` + `role="img"` → `aria-hidden` | **KILLED** by the three name assertions — and **axe stayed CLEAN in BOTH themes** |

That second row is the reason the accessible-name assertion is written out separately instead of
being left to the axe pass. The step says "axe cannot detect colour-as-only-signal, so an axe pass
alone is green regardless"; with the name stripped, axe reported zero serious/critical violations in
both themes while a screen reader would have learned nothing from the dot. Claim demonstrated, not
asserted.

Both restored by file copy; `grep -c MUTANT` returns 0.

**One fixture bug worth the line, because it failed in a misleading direction.** The item builder
interpolated `n` straight into a day-of-month and produced `2024-03-91`, which Payload rejected — so
no post-baseline arrival existed and the gate reported "no dot to measure", which reads as a
rendering failure. Now clamped, and every fixture POST asserts its status so a rejected fixture can
never again present as a product defect.

**`access-matrix.mjs`'s rows for reading and writing another user's baseline landed in Step 1** (the
advance route had to exist before a real row could be made). Re-run here: green.

#### Full verification for the phase

| Check | Result |
|---|---|
| `pnpm exec tsc --noEmit` | exit 0 |
| `pnpm vitest run` | **406 passed across 29 files** (23 new this phase) |
| `gate-dots-baseline` | all assertions passed |
| `gate-sidebar-dots` | all assertions passed (41) |
| `gate-dots-a11y` | all assertions passed (18) |
| `access-matrix` | all assertions passed |
| `gate-a11y` (whole app, both themes) | all surfaces pass |
| `gate-mark-all`, `gate-refresh-read`, `gate-manage-feeds`, `gate-sidebar` | all green — the regression set for the sidebar and the mark paths this phase reaches into |

Checklist status against the step's own list: `tsc`/`vitest` green; `generate:types` clean with
`dots-seen` present; a reader cannot PATCH their OWN baseline row (403, against a real row); the
baseline gate is green with the advance count pinned at one per load; marking a dotted feed read
clears the dot with no reload, from both the River and the selected feed; Undo restores it from a
SCOPED view on all four restore paths; a feed with unread items but none in view keeps its
server-seeded dot (rung 3, unit-tested — the River cap makes it impractical to stage in a browser
gate, and that substitution is stated rather than glossed); the rule gate is green including the
never-unloadable property; accessible name plus `--ember-strong` at 3:1 in both themes plus axe
clean; `access-matrix` green with the new rows; every new assertion mutation-tested.

*(Superseded in part by the two review rounds below: "rung 3" and the three-rung tiebreaker no
longer exist, and the completeness test they depended on was the source of four further defects.)*

### 2026-07-30 — review-code rounds 1 and 2 — NINE blocking findings fixed

The four steps' gates were all green and the phase was wrong anyway. Two independent review passes
found **4 then 5 blocking defects**, nearly all in one place: the client's rule for when it may
overrule the server. The *pattern* is the finding — every one was invisible to gates that had
themselves been written and mutation-tested to be non-vacuous.

**Round 1 (against `e08d0ec..4ce788c`) — 4 blocking, fixed in `8e53c4b`:**

1. **A cleared dot came back on the next click.** Reading a feed's one new item cleared its dot
   correctly; clicking a *different* feed then left that feed with nothing in view and the client
   fell back to a server verdict issued *before* the mark. The verdict lived on the folder rows,
   which only an UNSCOPED read replaces, so feed-to-feed clicking flip-flopped a dot with nothing
   behind it. Fixed by delivering it as `dottedFeedIds` on **every** read, scoped included.
2. **A real arrival produced no dot whenever the River cap bound.** The client treated "this feed has
   some items in view" as "I can judge this feed", derived from the visible 500 only, and discarded
   the server's correct answer. An item arriving undated or backdated sorts outside that window while
   the feed's older items sit inside it, so whether a feed dotted depended on an unrelated item's
   publication date.
3. **`dotsSeen.ts` took a bare user id** and ran every Local API call with `overrideAccess: true`,
   leaving tenancy to caller discipline. Now takes a `PayloadRequest` and derives the id from the
   session; reads go through access control.
4. **The `?dotsSeenAt=null` fix shipped untested** and could be deleted with everything still green.
   Lifted into an exported `normaliseDotsBaseline` with its own cases.

1 and 2 were **the same mistake in opposite directions**, so the rule was restated around the
asymmetry: a qualifying item in hand always dots; only a COMPLETE unread set licenses the negative.

**Round 2 (against the fix) — 5 blocking. The fix introduced four of them.**

5. **A crash.** The new completeness test consulted the current scope, and its folder branch called
   `folderKey` — a `const` declared ~1,100 lines below — inside a `useMemo` factory, which runs
   **during render**. Clicking any folder row threw `ReferenceError` and the reader fell to its error
   boundary; `/reader?folder=<id>` did it server-side on SSR. `tsc` does not flag use-before-declare
   inside a closure, this repo has no eslint, and **no gate assertion had ever entered folder scope**,
   so nothing static or dynamic caught it.
6. **`windowFloor === null` does not mean "the cap did not bind".** It is also null when the cap bound
   and the window's oldest item is undated — the ORDINARY shape for a corpus with undated items,
   which sort last. Every feed was then declared complete and real dots suppressed: finding 2,
   resurrected inside its own fix.
7. **When the cap genuinely did bind, NO feed was complete**, so above 500 unread nothing could ever
   clear a dot: finding 1, resurrected inside its own fix.
8. **A read row still on screen counted as evidence.** `items` is NOT the unread set — the River's
   auto-mark-on-scroll leaves the row in place so the list does not reflow, and the article sheet
   defers removal until it closes. Read state lives in `stateById`, which the derivation never
   consulted, so the dot stayed lit on a feed whose only new item had just been read.
9. **The whole completeness computation was untested**, inline in a 4,300-line component, while
   `dotRule.ts`'s own tests hand-fed it the answer. Findings 6, 7 and 8 all sat in that seam.

**The fix for 5-9 is one change: completeness is COUNTED, per feed.** Hold at least as many UNREAD
items for a feed as its count says exist, and the set in hand is the whole set — whatever the scope,
whatever the global cap. That removes the scope lookup (and its crash), the window-floor heuristic
(and both of its wrong answers), and reduces the test to a two-argument pure function
(`holdsCompleteUnreadSet`) with its own cases. It also removed a defect nobody had reported: the old
rule consulted the scope, which changes synchronously on a click while `items` lags the fetch, so a
cleared dot flashed back for the duration of every navigation.

**Gate coverage added for the holes that hid these, each mutation-verified:**

| New assertion | Kills |
|---|---|
| `FOLDER SCOPE: the reader survives entering folder scope` | the TDZ crash — 3 assertions fail when it is reintroduced |
| `READ-BUT-PRESENT: a row still on screen but marked read stops counting as evidence` | removing the `stateById` filter |
| `NAVIGATE AWAY: a dot cleared by reading does NOT come back` (round 1) | refreshing the verdict only on unscoped reads |

**A gate assertion I wrote wrong, worth recording.** The first version of the read-but-present check
sat late in the run and failed — not because the code was broken but because feed A legitimately had
*another* post-baseline item by then. Moved to where the fixture state is clean. A failing assertion
is not automatically a defect in the code, and assuming otherwise "fixes" working behaviour.

**Also applied from the advisories:** `req` passed alongside `overrideAccess: true` on all three
writes (without it `forceOwnUser` silently no-ops, so the collection's second guard was inert on the
only write path that exists); a vacuous `access-matrix` assertion that ran before any row existed; a
gate sample that skipped recording an absent collection; the dot's accessible name no longer
duplicating the feed title its own button already announces; and the per-feed query fan-out replaced
by a single query.

**Left open, deliberately:** the arrival query is unbounded (`limit: 0`), so a user returning after a
long absence materialises every unread arrival since. It is one query rather than F, and it is not
the largest unbounded read in this function — `actedItemIds` already fetches EVERY item the user has
ever read, on every request, and predates this work. Recorded rather than fixed, so the two are
addressed together if either bites.

**Round 3 (against `288296c`) — 1 blocking. Round 2's five all verified resolved.**

10. **An empty hand plus a stale zero count discarded a fresher server verdict.** `unreadCount` is
    refreshed ONLY by an unscoped read — a scoped response carries no `folders` — so for a feed the
    user is not looking at it can be a snapshot from before the server last spoke.
    `holdsCompleteUnreadSet(0, 0)` is `true`, so the client concluded "complete, nothing here" and
    threw away a verdict the server had recomputed over the whole corpus moments earlier. The feed's
    own row is hidden at zero unread, so the damage landed on the **folder** row, which is never
    hidden: a folder silently went dark while a member genuinely had something new. Reachable with no
    pre-existing bug involved — read a feed to zero, click two other feeds, and let the poll ingest
    into it in between.

Fixed by naming the limit of what counting can know: an EMPTY hand is complete only because the
COUNT says so, so it is trusted for a feed in the current scope (where the read that produced the
emptiness covered it exhaustively) and deferred out of scope. A non-empty hand is evidence and is
trusted either way. Plan review round 6 had checked this exact interaction and cleared it — correctly
for the instant of the Undo it examined, and wrongly one navigation later.

**The projection moved into `dotRule.ts` as `computeFeedDots`/`computeFolderDots`.** Findings 6, 7,
8 and 10 all lived in the few lines turning `items` + read state + `folders` into the rule's inputs,
while `deriveFeedDot` itself was pure, exported and thoroughly tested throughout — the component was
handing it answers that were already wrong. Testing the rule while the projection stayed in a
4,300-line component was measuring the wrong half, three rounds running.

**A gate assertion that passed under its own mutant, caught by mutation-testing it.** The first
attempt asserted the ungrouped bucket's dot while in folder scope, reasoning that its feed was out of
scope. It was — but its count was NOT a stale zero, so both branches of the rule agreed and the
assertion could not discriminate. Rebuilt as an explicit scenario (empty the feed → let an item
arrive → refresh via a SCOPED read only) and re-verified: it now fails when the exception is removed.
Worth recording as the general lesson — an assertion in the right area is not the same as an
assertion that can fail.

**Round 4 (against `52a165f`) — 1 blocking. Round 3's finding verified resolved.**

11. **The dot was judged against the scope the user had just CLICKED, not the scope that produced the
    items on screen.** `selectedFeed` commits synchronously on a click while the fetch has not
    started, and `items`/`serverDots` are replaced only when it resolves — so for the whole in-flight
    window the live selection and the hand on screen describe different scopes. The empty-hand
    exception then asked "is this feed in the scope I am about to show?" when the only sound question
    is "did the read that produced this hand cover it?". Concretely: read a feed empty (dot clears
    correctly), click another feed, and the emptied feed goes out of scope while its hand is still
    the one that emptied it — so the rule deferred to a server verdict the user had already
    invalidated, and the folder row lit up for a feed cleared seconds earlier. **Permanently, if that
    read then failed**, since `loadUnread` had no `.catch`.

Fixed with `appliedScope`: the scope is recorded where the response is applied, beside `setItems`, so
the two can never describe different reads. `loadUnread` also gained a `.catch` returning `null` —
its existing "superseded" return — so a failed read applies nothing and leaves items, counts, verdict
and scope consistent with each other instead of raising an unhandled rejection.

**The gate assertion for this passed against the defect, twice, for two different reasons.** Worth
recording in full, because both are general:

1. **It sampled after a settle.** Every other assertion in the file waits ~1.5s after a click, which
   cannot see a transient by construction. Rewritten to HOLD the response open with `page.route` so
   the window is deterministic and long enough to assert inside.
2. **The interception silently never fired.** The reader registers a service worker, and a service
   worker proxies the page's `fetch` — so `page.route` never saw `/app-reader/unread` and no window
   was ever created. The assertion measured settled state again and went green against a build with
   the defect in it. Fixed with `serviceWorkers: 'block'` on the gate's browser context.

Only after the second fix did the mutation kill it. **A gate that cannot fail is worse than no gate,
and "I added interception" is not evidence that interception happened** — the mutant is the evidence.

Two smaller gate defects fell out of the same work, both the crash-instead-of-fail class: `reload()`
bounced through a feed row that is hidden once its feed is emptied, and the stale-zero block scoped
to an emptied feed. Both now go through the folder row, which is never hidden. And the held route's
`continue()` is wrapped, because it rejects if the route is torn down while the handler sleeps —
an async throw that escapes the gate rather than failing an assertion.

**An unrelated file was swept into the round-3 commit** by `git add -A scripts/`:
`scripts/seed-blog-posts.mjs`, a marketing-copy edit the handoff explicitly says to keep out of these
commits. Extracted by amend; it is back in the working tree, uncommitted, where it was.

**Round 5 (against `9586a71`) — 1 blocking. Round 4's finding verified resolved.**

12. **The `.catch(() => null)` added in round 4 broke a shipped acceptance criterion and an existing
    gate.** `refreshScope` awaits `loadUnread` and turns a rejection into "Could not refresh, try
    again" — so catching inside `loadUnread` made that branch unreachable, and a Refresh tap while
    offline reported **success**: the loading toast was replaced, by id, with a green "Checking your
    feeds" while no read had happened and nothing had been applied. `gate-dot.mjs` asserts exactly
    that (it aborts `/app-reader/unread` and looks for the error text) and had been green before
    round 4. The change even falsified the comment directly above it, which explains that
    `loadUnread` is "a bare fetch-then chain with no catch, so offline, a 502 or a non-JSON body all
    reject".

The catch was never load-bearing for round 4's fix — `appliedScope` alone covers the failed-read
case, since a read that applies nothing leaves the scope naming the hand on screen. It was added for
the separate unhandled-rejection concern and regressed AC 11 doing it. The swallow now lives at the
six fire-and-forget `void loadUnread()` sites, in a `fireLoadUnread` helper that logs, so the one
caller that awaits a verdict still gets the rejection. **Verified by mutation: putting the catch back
fails `gate-dot`'s AC 11 assertion.**

**Why it went unnoticed for a round: I re-ran the gates I had written, not the gates I had touched.**
The round-4 log lists four gates re-run; `gate-dot` — phase 2's, covering the same `loadUnread` this
phase edits repeatedly — was not among them. The repo already had the rule ("when a diff rewires a
call site, grep `scripts/` for every gate that drives it"); it applies just as much to a function
whose ERROR CONTRACT changes, which is less visible than a changed URL.

**Also fixed: two of my own assertions could not fail.** `DEFECT 3` called `deriveFeedDot` twice with
the same object and asserted the same result — a tautology dressed as a scope-independence check;
it now varies the one input navigation changes. `NEVER UNLOADABLE` was input-identical to `case 4`;
it now offers each disjunct its own trigger and refuses all three. Precisely the class this phase has
spent five rounds catching elsewhere.

**Round 6 (against `f68c5bc`) — ZERO blocking. Round 5's finding verified resolved**, with
`loadUnread`'s rejecting contract confirmed byte-identical to its pre-phase state, all six
fire-and-forget sites moved, all twelve awaiting callers traced as unchanged, and both rewritten
assertions confirmed able to fail.

Two advisories were applied rather than deferred, because both are the same class as findings this
phase already paid for:

- **Three awaiting callers still swallowed nothing** (mark-all's Undo, `moveFeed`, `unsubscribe`).
  Byte-identical to the pre-phase code, so not introduced here — but it is the residue of exactly
  what round 4 was reaching for, and the standing rule is that an advisory in the same failure class
  as the bug just fixed gets fixed on sight. Losing connectivity between an Undo and its reload left
  "Restoring…" spinning until a page reload. In all three the ACTION had already succeeded and only
  the redraw failed, so each now resolves honestly ("Restored. Refresh to see them.") instead of
  reporting a failure that did not happen or rejecting out of a drop handler.
- **One of round 5's own rewritten assertions was still decoration.** Its comment described "a
  post-baseline item that is no longer unread", a case `deriveFeedDot` cannot see at all — read-state
  filtering happens in `computeFeedDots` — and no single-operator mutation could fail it. Removed;
  the two lines that kill real mutants remain, and the comment now says which mutant each kills.

The unbounded arrival query was raised again and is still deliberately open, for the reason recorded
above: it is one query rather than F, and `actedItemIds` in the same function already fetches every
item the user has ever read on every request. They are one fix, not two.

**Round 7 (confirming `9a88635`) — 1 blocking, in the single line that commit existed to add.**

13. **The advisory fix reproduced the exact bug it claimed to remove.** `toast.message` is the ONE
    sonner variant that sets no `type`, and updating a toast by id MERGES — so `type: 'loading'`
    survived, sonner's timer skipped it (`toast.type === 'loading'` returns early) and so did this
    repo's own `autoDismissDelay`. Losing connectivity during an Undo left a **spinning** toast
    reading "Restored. Refresh to see them." until the user swiped it away or reloaded: the same
    wedge, reworded. Verified against the installed sonner rather than taken on report —
    `this.message = (message, data) => this.create({...data, message})`, against `success`/`error`
    which both set `type`.

Fixed with a type-setting variant, plus three things the same finding surfaced:

- **`null` from `loadUnread` is SUPERSEDED, not failed.** Only a rejection is a failed redraw, so an
  Undo whose read was overtaken by an OPML tick no longer tells the user to refresh a view that is
  already correct.
- **The Undo POST's `ok` was never checked**, so a 500 still reported "Restored" while the items
  stayed read on the server. It now reports the failure.
- **Two more loading toasts had the identical wedge** — `removeSave`'s Undo and the OPML import's,
  the latter on screen for minutes — and are resolved on both paths.

**The test that would have caught it** now pins both halves: that sonner's `message` sets no type
while `success`/`error` do (so a library upgrade fails here rather than in the UI), and that this
reader never updates an existing toast id with `toast.message`. Mutation-verified — reinstating the
line I shipped fails it.

**This is the fourth time a fix introduced the defect the next round found, and the second time a
"safe" defensive change caused it.** Both came from touching error paths without exercising them:
round 5 made a failure branch unreachable, round 7 made a resolution path unresolvable. Neither is
visible without deliberately failing the request.

**Round 8 (confirming `b1459d8`) — 2 blocking, both the UNCHECKED-RESPONSE half of round 7's
finding rather than the wedge half.** The wedge fix itself verified correct.

14. **`removeSave`'s Undo claimed "Restored" without looking at the response** — the identical defect
    fixed nine lines above in the same commit, left standing in the sibling branch that commit said
    it repaired. It matters more here than in mark-all: the Saves doc has already been DELETEd, so
    Undo is the ONLY recovery. `/app-save` answers `ok:false` on 401/400/404 and on a 500 from its
    own write, after a bounded extraction — so a failure is routine, and the user was shown a green
    "Restored" while their capture and its why-line were gone for good.
15. **`restored` was asserted true in the one state where the client provably cannot know.**
    `markPromise` catches to `null`, so a null response means the mark-all's own outcome is UNKNOWN —
    the network dropped, and the server may well have committed the mark. There is no id list to
    replay, so Undo sends nothing at all, and the branch reported success. Reached one step earlier
    than finding 13's door and with the same consequence: items permanently read, the user told they
    came back. Now three outcomes, not two, with "nothing was marked" kept separate from "we do not
    know".

Two advisories applied in the same pass: a **partial** undo no longer reports a total one (the route
answers 200 while `runInChunks` drops per-item failures, so the client now compares its `restored`
count against what it sent), and the OPML import settles its two reads independently, since
`loadFolders` failing said "Refresh to see them" about feeds that had in fact appeared.

**Both of my own regression tests from round 7 were weaker than they read.** The sonner pin sliced a
fixed 200 bytes, which already overlapped the NEXT variant's body — any upstream reformat shortening
`message` would have failed the test on a library that had not changed. And the scan named
`toast.message` when the rule is "any variant that sets no type": a bare `toast(msg, {id})` goes
through `toastFunction` and wedges a loading id identically. Both fixed, and both mutants confirmed
killed — the scan now fails on either variant.

**`gate-save` is RED, and was red before this work.** Verified by stashing every change and
re-running: it times out waiting for `[data-testid="save"]` inside an unread row. Pre-existing and
out of this phase's scope, recorded so the next session does not read it as phase-4 fallout.

**Round 9 (scoped to `bcc4880` alone) — ZERO blocking.** Every new branch walked against all
combinations of the mark-all response, the undo reply and the redraw, and none of them lies. The
review confirmed independently that `/app-save` never returns `ok:false` with a 2xx, so checking the
HTTP status there is sound; that `restored` cannot be wrongly false, since an already-unread item
still counts; and that `Promise.allSettled` broke no propagation a caller relied on.

Its one substantive advisory was **a regression in my own guard, introduced that same round**:
widening the toast scan to cover both no-type variants had narrowed its ARGUMENT capture, so
`toast.message(fmt('x'), { id })` — a nested call in the message argument — slipped through, a shape
the previous, narrower anchor did catch. Fixed by balancing parentheses instead of anchoring, and
then again by testing only the call's OWN arguments, because the first attempt pulled nested
`toast.success(…, { id })` calls out of an outer toast's `onClick` and flagged the blameless caller.
Mutation-verified across all four shapes: `toast.message`/bare `toast`, each with a plain and a
nested message argument.

That is the third time a guard written to close a gap opened a different one. It is also where this
stops: the finding was in a test file, the product code has been clean for two rounds, and the last
four rounds have all been in error-handling code pulled into scope by an advisory rather than in the
dots themselves.

**Final state after nine rounds:** `pnpm typecheck` exit 0; `pnpm test` **434/434 across 29 files**;
`gate-dots-baseline`, `gate-sidebar-dots`, `gate-dots-a11y`, `gate-dot`, `gate-mark-all`,
`gate-manage-feeds`, `gate-refresh-read`, `gate-outbox-view` and `access-matrix` all green.
`gate-save` is red and was red before this work (see below).

**Fifteen blocking findings across eight rounds, and the shape is the point.** Nearly every one was in
the client's rule for when it may overrule the server, and every one survived a gate suite that had
itself been mutation-tested. What the gates could not see was the situations they never entered:
folder scope, above the River cap, a read row still on screen, a hidden feed with a stale count, the
window while a read is in flight, and a failed read. Non-vacuous assertions about the wrong states
are still non-vacuous assertions about the wrong states — and **four separate times the assertion
written to close a gap could not fail either**, until its own mutant proved otherwise. The last of
those was green because a service worker was quietly proxying the request the gate believed it had
intercepted.

## Review log

- 2026-07-31 — **review-code CLEAN, phase closed.** Nine rounds, 15 blocking findings, all fixed and
  each mutation-verified. Asana subtask `1216899157748687` completed with the surviving advisories
  recorded on it. Rounds 1-4 were the dot feature itself; rounds 5-9 were error-handling code drawn
  in by an advisory, which is the signal that closed the loop. Surviving advisories, none blocking:
  the unbounded arrival query (deliberate, paired with `actedItemIds`), `gate-save` red before this
  work, and the pre-existing scoped-Undo count bug.
- 2026-07-27 — updated against the post-redesign spec (rounds 5-7). Cut the new-item-marker
  residue from Step 2 (the marker was deleted at the redesign; this file still described it as a
  live signal the dot had to be distinguished from). Rewrote the never-unloadable invariant to
  AC 25's clause-scoped form, with the falsifiability requirement stated so the fix cannot be read
  as weakening the gate. Corrected five misattributed `loadUnread()` call-site line numbers.
  Renumbered the delivery-mechanism design question 7 → 4.
- 2026-07-30 — changes requested — 5 blocking / 7 advisory (independent Sonnet subagent,
  just-in-time, code verified live against `feat/background-poll-refresh` post Phase 2/3).
  **B1 — the baseline write has no safe trigger.** The plan says "read once at mount, then
  advanced" and correctly notes `getReaderBootstrapFn` (`src/functions/readerBootstrap.functions.ts`)
  re-runs on every scope change (`loaderDeps`, `reader.tsx:100`), but never says WHERE the advance
  write lives. If it lands inside the shared bootstrap function — the natural place, since that's
  where the field would be read — every scope-change click re-advances the stored baseline and
  dots die within one click of first load, the same bug class Phase 2's own execution log paid for
  twice on the cursor. Fix direction: bootstrap returns the stored value READ-ONLY (mirroring
  `cursor`/`windowFloor`); the advance is a separate, explicitly-triggered one-shot call fired from
  the genuine first-mount effect (`reader.tsx:1217-1239`), guarded the same way `scopeMountRef`
  already guards the scope-change effect from a duplicate revalidation.
  **B2 — design question 4's premise is false.** The plan and spec both say
  `computeUnreadSummary` "returns no `createdAt` and no per-feed arrival data." Phase 2 falsified
  this: `SummaryItem.createdAt` exists (`unreadSummary.ts:35`), and every branch now returns
  `cursor`/`windowFloor` (`:47-56`) — Phase 2's own execution log says so directly
  (`phase-2-probe-and-dot.md:328-329`). Settles design question 4 (see below).
  **B3 — no step adds `dotsSeenAt` storage, and the spec's own B10 warning goes unaddressed.**
  The field exists nowhere in the codebase. `Users.access.update` is `adminOrSelf` at the
  collection level with only `email`/`role` getting field-level overrides
  (`src/collections/Users/index.ts:26,76-78,153-156`) — a plain field on `Users` lets any reader
  PATCH their own baseline, exactly the vulnerability spec round-1 finding B10 flagged for a
  different field. Recommended fix: a dedicated collection mirroring `RefreshOutcomes`'s access
  shape (`create/update/delete: () => false`, `read: adminOrOwner`, Local API
  `overrideAccess: true` only) rather than a `Users` field — this also settles the spec's open
  "field vs. dedicated collection" question.
  **B4 — mark-all and the read/unread toggle don't refresh server-computed dots, no stated
  stance.** `markAllInScope` (`reader.tsx:871-916`) is purely optimistic and never calls
  `loadUnread()` in its main path (only its Undo does, `:911`); the single-item `mark()` toggle
  used by row clicks/swipe/River auto-mark-on-scroll is the same. A server-computed `dotted` flag
  cached in `folders` state will keep a dot lit on a feed the user just cleared until an unrelated
  action happens to trigger a full unscoped reload — directly contradicts AC 24 and is exactly what
  AC 31's walkthrough asks Nick to judge ("are they telling the truth?"). Needs an explicit
  decision: accept staleness (self-heals on the next unscoped reload, tell the AC 31 walkthrough to
  expect it) or mirror `adjustUnreadCount`'s optimistic client-side update for dots too.
  **B5 — reusing Phase 2's `bg-ember` dot color fails AC 26 on the light theme.** Computed contrast
  of `--ember` (`#D5772C`) against light `--sidebar` (`#EEF3F6`) is ≈2.89:1, below the 3:1
  threshold Step 3's own gate names. `--ember-strong` (`#A85517`, the design brief's own
  "readable ember" fix for an identical prior failure, `docs/design/brief.md:82-83,129`) computes
  to ≈4.73:1 and passes. Phase 2's dot sits inside a button on a different background; this is new
  ground the plan should name explicitly rather than leave to an implementer's instinct to reuse
  Phase 2's token.
  **Advisory (7, applied at the discretion of the editing pass):** per-feed sidebar refresh is no
  longer a `loadUnread()` call site at all post-Phase-3 (`refreshFeed` is now a pure
  `kickRefresh()`, `reader.tsx:684-686`) — call-site list needs re-deriving, not relabeling (see
  below); a scoped `loadUnread()` response carries no `folders` data at all
  (`unreadSummary.ts:368-375`), so dots inherit the same scoped-call blind spot sidebar counts
  already have; the per-tab (not just per-device) divergence is one level more common than the
  plan's "Known and accepted" note states; whether a feed the user just tapped Refresh on should
  visibly dot is mechanically settled by AC 24 but not a settled UX call — recommend adding to the
  AC 31 walkthrough; `access-matrix.mjs` row promises have not reliably landed in that file before
  (Phase 3's AC 16 promise actually lives in `gate-kick-refresh.mjs`); the `__ungrouped__` bucket
  is not a render-path gap (it shares the same JSX as any folder) but isn't named in Step 2's gate
  list and is the one case a careless implementation could special-case wrong; minor citation
  drift only (`loaderDeps` now one line at `:100`; `navigate({replace:true})` now `:1264`;
  `feedActions.ts` floor computation is `:176-184`, not `:155-169` — the substance of every claim
  held).
  **Design question 4 — settled:** extend `SummaryFolder.feeds[]` with a per-feed `dotted:
  boolean`, computed via a per-feed existence check on the same `{feed, createdAt}` compound index
  Phase 2 already proved load-bearing (no new index needed); derive folder-level `dotted` as "any
  member feed dotted" over the same `folderMap` grouping (covers `__ungrouped__` for free);
  deliver on both existing seams (SSR bootstrap `unread` field, and the `/app-reader/unread` REST
  response); the baseline is client-held and threaded on every request exactly like `probeCursor`
  already is, not re-derived from the stored value per-call.
  **Re-derived `loadUnread()` call sites** (18, current line numbers — the plan's own "roughly 20"
  is close but the per-feed-refresh site listed at `:588` no longer exists): `:800` refreshScope
  read; `:911` mark-all Undo (mark-all's own path does not call it, B4); `:1015`/`:1023` OPML
  import progress/completion; `:1035` rename feed; `:1041` move to folder; `:1062` rename folder;
  `:1088`/`:1107` delete folder / its Undo; `:1152` create-folder-and-move; `:1179` unsubscribe;
  `:1238` mount; `:1254` scope change; `:1544` swipe mark-read Undo; `:1557` mark-unread from
  recently-read; `:1672` mark-unread in history sheet; `:2957` ManageFeedsPanel onChanged; `:3710`
  AddFeedDialog onChanged.
  Status stays `in-review`; resolving B1-B5 with Nick before the next pass.
- 2026-07-30 — round 2 — changes requested, **2 blocking / 3 advisory.** B1, B2, B3 verified
  RESOLVED against the live code (the mount effect and `scopeMountRef` precedent are real, the
  `{feed, createdAt}` index is genuinely declared and asserted, `adminOrOwner` scopes read
  correctly, and the 18-site `loadUnread()` inventory was independently re-grepped — every line
  number and label matched). AC ledger confirmed: every AC 1-31 owned exactly once across the five
  phases. **B4 NOT resolved:** the optimistic clear was written as "when the unread count drops to
  zero", which is right for AC 24's second disjunct and wrong for the first — a feed with five
  pre-baseline unread items plus one new one keeps its dot after the new one is read, which is the
  dots-disagree-with-reality staleness the decision existed to prevent. Now clause-aware, and the
  `createdAt` the client needs to do it is named as a prerequisite. **B5 NOT resolved as
  documented:** the dark-theme contrast row was computed from the LIGHT token hexes; `globals.css`
  redefines the ember ramp per theme, so the real dark figure for `--ember-strong` is 4.22:1, not
  the 3.63:1 recorded. Right token, wrong numbers — and a gate built from them would have asserted
  a colour the app never paints. Both corrected; the two advisories (`forceOwnUser`, and naming the
  write's transport as a server route rather than a client PATCH) folded in.
- 2026-07-30 — round 3 (narrow) — **1 blocking / 0 advisory.** B5 verified RESOLVED: all four
  contrast figures independently recomputed from `globals.css`'s real per-theme blocks and matched
  to three decimals. The `satisfiesDot` alternative was checked for drift and cleared — Step 1's
  own gate pins the baseline to one advance per document load, so the stored value and the session
  copy are identical by construction within a session. **B4 still not resolved**, on the
  state-transition inverse: the clear was specified and the RESTORE was not. `markAllInScope`'s
  Undo and the swipe Undo both run while a feed or folder is in view and rely on a scoped
  `loadUnread()`, whose response carries no `folders` field at all — so the count came back while
  the dot stayed off, the same dots-disagree-with-counts failure the decision exists to prevent,
  in the opposite direction. Fixed by making the dot a pure function of an item and the baseline
  applied in BOTH directions, mirroring `adjustUnreadCount`'s symmetry, which needs no extra
  bookkeeping. Step 2's gate and the checklist now require an Undo-restores-dot assertion taken
  from a scoped view, which is where the response cannot help.
- 2026-07-30 — round 4 (narrow) — **changes requested, and the finding was structural rather than
  another wording gap.** Round 3's symmetry fix worked for the swipe Undo and was found
  *unbuildable* for `markAllInScope`'s Undo, which holds only bare id strings (`markedIds` from
  `app-items.mark-all.ts:132-134`, `select: {}`) and discards the pre-clear item objects — so
  "does the restored item satisfy the clause" has nothing to interrogate. It also surfaced two
  further restore paths (`markUnreadFromRecentlyRead`, `markUnreadInHistorySheet`) whose data
  carries no `createdAt` at any layer, including the route behind them.
  **The pattern was the point:** three consecutive rounds each fixed the named path and uncovered
  another of the same shape, which is a wrong approach rather than an incomplete one. Step 2 is
  restructured to **derive** the dot from the items the client holds plus the session baseline,
  instead of mutating a cached server flag at every seam. The inverse then comes free — an Undo
  restores the item, and the dot follows from the same evaluation — and all four restore paths
  need no per-path work. One prerequisite remains (`createdAt` on `UnreadItem`) and no response
  shape changes.
  Round 4 also found a **pre-existing** bug this makes visible: `markAllInScope`'s Undo never
  calls `adjustUnreadCount` and reloads scoped, so the sidebar count does not come back after an
  Undo in a scoped view today, dots aside. Explicitly out of scope for this phase; recorded so
  AC 31's walkthrough reports it as what it is.
- 2026-07-30 — round 5 (narrow, verifying round 4's restructure) — **2 blocking / 1 advisory, all
  applied; the derive-not-mutate architecture verified sound and explicitly NOT in need of another
  redesign.** The four restore paths were confirmed fine, because each refetches via `loadUnread()`
  before re-deriving. **B1: the forward-mark direction was not.** `items[]` is not append-only —
  `mark()` removes the row on an ordinary click (`reader.tsx:1483`) and `markAllInScope` removes
  every in-scope row (`:878`), which in the default River view is every subscribed feed. So
  clearing the item that dotted a feed made it "not represented", and the stated rule fell back to
  a server flag captured at mount and never invalidated — the original defect class returning
  through the fallback branch. Fixed with an explicit three-rung tiebreaker whose middle rung is
  "no items in view but live `unreadCount` is 0 → no dot". **Step 2's gate was also dodging this**:
  it asserted only from a scoped view, where a scoped fetch is exhaustive so zero items genuinely
  means zero unread; it now asserts from the unscoped River too, which is where the ambiguity
  actually bites and the view the reader opens into. **B2: the new-subscription disjunct had no
  data** — `SummaryFeed`/`FeedRow` carry `subscriptionId` but no timestamp, so the "only one
  prerequisite" claim was false; threading the subscription's creation time is now named as the
  second. Advisory: the pre-restructure "drop its dot client-side, mirroring `adjustUnreadCount`"
  paragraph still read as literal mutation guidance and would have had an implementer build a
  redundant path alongside the derivation; it now records the decision and defers the mechanism.
- 2026-07-30 — round 6 (tightly scoped to round 5's three changes) — **APPROVED, 0 blocking.**
  Rung 2 verified safe by tracing every path that can change an item's read state: `mark()`
  (`:1455-1504`, `wasRead`-guarded against double-counting), `markAllInScope` (`:871-882`), and
  `doSave` (`:1560-1580`, guarded against double-subtracting an already-read item). No path
  removes an item from the unread state without going through one of the three, so a live
  `unreadCount` of 0 will not suppress a dot that should be lit. The one known gap —
  `markAllInScope`'s Undo not calling `adjustUnreadCount` — was checked specifically and does NOT
  leak into rung 2, because the same scoped `loadUnread()` that fails to fix the count does restore
  `items` unconditionally (`:711`), so rung 1 pre-empts rung 2 for exactly that feed. Rung ordering
  correct in both posed scenarios. Rung 3's case confirmed independently against `RIVER_LIMIT = 500`
  (`unreadSummary.ts:276`) and the code's own comment that a feed's true unread can exceed its share
  of the cap. Prerequisite 2 confirmed threadable and **cheaper than claimed** — `sub.createdAt` is
  already on the docs `computeUnreadSummary` fetches, so zero extra queries. Gate confirmed
  non-vacuous and expressible: `gate-mark-all.mjs` already runs unscoped with the seeding and
  assertion pattern a sidebar-dot gate needs (note this is a NEW gate file — `gate-dot.mjs` is
  Phase 2's probe pill, a different dot). Status set to `approved`.
