---
title: Phase 2 — the new-items probe and the dot
status: approved
spec: ../../specs/riverbed-background-poll-refresh.md
asana: 1216902914058716
phase: 2
created: 2026-07-26
updated: 2026-07-27
---

# Phase 2 — the new-items probe and the dot

Tell the reader something arrived, as cheaply as possible, and let them decide when to look.

**This phase replaces an earlier "arrival pipeline" plan that prefetched items to the client and
merged them into the list on arrival.** Devtools evidence from Feedly (2026-07-27) showed that
model was solving a problem that does not exist: their client polls an existence probe returning
at most one id, shows a dot, and fetches content only on click. Ours can do the same, and our
list read already measures 32-47ms. The deleted design carried viewport anchoring, a per-item
marker, undated merge ordering and an internal AC contradiction with it.

## AC ledger

- **Closes:** AC 6, 7, 8, 9, 10, 11, 12, 29
- **Open after this phase:** AC 1-5 (Phase 1), 13-20 (Phase 3), 21-26 (Phase 4), 27, 28, 30, 31
  (Phase 5)

## Design questions this phase answers

| # | Question | Answered by |
|---|---|---|
| 5 | Does the probe need its own index, and of what shape? | Step 5 |

Questions 1-3 belong to Phase 3 (atomic claim, wedged rows, concurrency bound) and question 4 to
Phase 4 (which response carries the sidebar dots). The four questions about anchoring, marker
storage, marker-vs-auto-read and undated merge ordering **no longer exist** — they belonged to
the deleted model.

## Steps

### Step 1 — The probe endpoint  → closes AC 6

**Output:** an endpoint that answers "anything new?" and nothing else.

Given a server-issued cursor and an optional scope, return whether any item newer than the cursor
exists for feeds the caller is subscribed to, plus the next cursor. **At most one id's worth of
work** — the query is bounded to one document, the way Feedly's `count=1` is.

**One conditional extra field:** AC 6 admits the kick-outcome field AC 19 defines, present only
when a kick is outstanding. Build the response shape with that slot now, even though Phase 3 is
what populates it — otherwise Phase 3 has to reopen this endpoint's contract and its shape gate.

**The outcome is NOT read from the `payload-jobs` row.** An earlier draft of this step said it
was, which cannot work: `deleteJobOnComplete` defaults to `true`
(`node_modules/payload/dist/config/defaults.js:54`) and this repo does not override it, so a job
row is deleted the moment it completes — proven empirically in Phase 1, where a successful cycle
left `payload-jobs` with zero rows. Reading the row would surface `pending` and nothing else,
never the three terminal states AC 19 requires. And it cannot be fixed per-task: the flag is read
from `jobsConfig` (`node_modules/payload/dist/queues/operations/runJobs/index.js:393`) and exists
on neither `TaskConfig` nor `WorkflowConfig`, so disabling it would persist every `pollFeeds` row
too, roughly 96 a day, forever.

**Instead: a small per-user outcome record, written by the `scopeRefresh` job as its last act,
read by this endpoint.** Nick's call, 2026-07-27. It keeps `deleteJobOnComplete: true` and the
queue's semantics untouched, bounds growth at one row per user rather than one per job, and gives
AC 19's age-based cleanup something to sweep that is not the job queue. This is a mechanism
change, not a contract change — AC 19 still requires four legible outcomes on the probe response
within 5 seconds — so it does not reopen the spec.

Phase 2 defines and reads the record; **Phase 3 writes it.** Define its shape here so Phase 3
inherits a settled contract, the same reason the response slot is built here. The read is a
single keyed lookup, so it adds no query fan-out and does not touch the cheapness this endpoint
exists for.

It applies each subscription's `seededFrom` floor (`feedScopeWithFloors`,
`src/lib/unreadSummary.ts:76-87`) so the probe cannot report an item the list would never show.
It does **not** apply the river's read-state exclusion — that is the unbounded
`id: { not_in: [every item ever read] }` at `unreadSummary.ts:162-180`, and the probe exists to be
cheap. Consequence, bounded and stated: an item read on another device in the seconds since it
arrived can raise a spurious dot, cleared by the next list read.

`req` + `overrideAccess: false`, so a non-subscriber's scope returns nothing rather than being
filtered afterwards.

**Gate (AC 6):** `scripts/gate-probe.mjs` asserts — false with nothing new; true after one
server-side insert; false again after the list is read; a non-subscriber gets nothing for another
user's feed; an item below a floor never raises it; a query-shape assertion pinning that
`computeUnreadSummary`'s whole-history `not_in` never appears on this path; **and a recorded cost
measurement at the reference fixture**, since the AC calls it cheap. The shape assertion must
pin the field set exactly — outcome field ABSENT with no kick outstanding, present when there is
one — so it still fails on an extra field (a count, say). A shape gate that merely allows extra
keys passes regardless, which is the defect class this repo keeps re-finding.

### Step 2 — The server-issued cursor  → closes AC 7

**Output:** a cursor the client never invents.

Seams that must issue one: the SSR bootstrap (so the first probe has a cursor), every probe
response, and the list read (so a refresh advances it rather than re-reporting what it just
showed). **The client never derives it from its own clock** — that skews against the server clock
minting `createdAt`.

Derive the next cursor from the newest `createdAt` actually seen, not from server-now: server-now
drops an item whose write commits after the query ran but whose `createdAt` predates the stamp.
The failure here is far milder than in the deleted design — a bad cursor shows a spurious dot or
delays one by a cycle, rather than losing items from a merge — but the correct derivation costs
nothing.

**Two consequences worth stating rather than discovering:**

- **The cursor is conservative against the list read's cap, and that is safe.** The list returns
  its top items by `publishedAt` (`unreadSummary.ts:175-189`), not by `createdAt`, so an item that
  was created recently but carries an old `publishedAt` can fall outside that window and not
  advance the cursor past itself. The failure direction is a redundant dot later, never a missed
  one. Do not "fix" this by deriving the cursor from server-now, which fails in the losing
  direction.
- **A reveal-triggered probe can race a just-completed list read.** Tab away and back immediately
  after tapping Refresh, and the on-visible check can fire against a cursor the list read has not
  committed yet, re-raising the dot that tap just cleared. Same bucket as the read-state-exclusion
  spurious dot: self-corrects on the next read, accepted, named here so it is not re-diagnosed as
  a new defect.

**Gate (AC 7):** SSR payload carries a cursor; a client with a deliberately skewed clock neither
misses an arrival nor re-reports one; a list read advances the cursor.

### Step 3 — The polling loop  → closes AC 8

**Output:** a 2-minute probe that keeps running when you look away.

Poll every 2 minutes while the reader is mounted, **including while the tab is hidden**, plus one
immediate check on becoming visible. Continuing while hidden matches Feedly (observed with the tab
fully backgrounded) and means the dot is already right when you return; browsers throttle
background timers to roughly once a minute, which a 2-minute cadence absorbs, and the reveal check
covers any suspension beyond that. An earlier draft stopped on hide — invented, not measured.

**And an acceleration the loop must expose (AC 8, added at spec round 5).** After a kick the probe
runs **every 3 seconds for 90 seconds**, then returns to the 2-minute cadence. Without it the
kick's outcome surfaces up to a full cycle after a fetch that took seconds, which is the delay
this whole spec exists to remove.

Three properties that are easy to get wrong and are each separately gated:

- **The window is bounded — precisely: it ends 90 seconds after the LAST trigger, whether or not
  any job ever reports.** The invariant this protects is that *a lost kick* cannot leave the
  client polling fast forever, NOT that the user cannot re-enter the fast state. An earlier draft
  said "a kick cannot leave the client polling fast indefinitely," which reads as a claim about
  total elapsed fast-polling and is false under repeated taps.
- **A repeat trigger extends from the new tap** (Nick's call, 2026-07-27): each one sets the
  deadline to `now + 90s`. So a second Refresh gets its outcome on the same 5-second budget as the
  first, and sustained fast polling tracks sustained active use, which is legitimate — the probe
  is the cheap endpoint by construction. **This must be gated, because the natural alternative
  (ignore while active) is indistinguishable under a single-trigger test.**
- **It runs its full 90s regardless of outcome** — it does NOT stop early when a terminal outcome
  arrives. That is a natural optimization to reach for, and taking it makes the request-count
  assertion below meaningless.
- **Phase 2 builds the trigger; Phase 3 pulls it.** Expose the acceleration as a **named export
  from the polling module, taking no arguments and returning void** — not an event, not a hook
  return value — so Phase 3 inherits a settled contract rather than reverse-engineering one. That
  is the same discipline the AC 6 response slot gets, and for the same reason. Gate it here by
  calling it directly; do not make this step's gate depend on Phase 3's kick existing, since AC 8
  is owned by this phase and must be provable inside it.

**Gate (AC 8) — one script, `scripts/gate-probe-poll.mjs`,** covering the steady cadence, the
hidden-tab case, the reveal check, the acceleration and its re-entrancy. Split from
`gate-probe.mjs` (Step 1) because that one is a request/response gate and this one is a wall-clock
timing gate; keeping them in one file makes a 12-minute timing run a prerequisite for every
response-shape assertion. Requests counted **to the probe endpoint only** — the reader also runs a 4s outbox
interval when that view is open (`reader.tsx:1113-1119`), so an unscoped count is flaky by
construction. Steady cadence: roughly 3 over 6 minutes visible and roughly 3 over 6 minutes
hidden, wall clock, plus one within 2s of a visibility change — **and this measurement window must
not contain a kick or a direct acceleration trigger**, which would pollute the count. Accelerated
cadence: trigger it directly, count roughly 30 probe requests over the following 90s, assert the
rate is back to the 2-minute cadence by 120s, and assert the window still ends on time when no
outcome ever arrives. **And the re-entrancy case, which a single-trigger test cannot see:** fire a
second trigger at ~45s and assert fast polling continues past the first deadline to roughly 135s,
then stops. Without this assertion the gate passes whether the implementation extends, ignores, or
resets — the three behaviours are identical under one trigger. Assert against observed timing,
**not** by importing the interval constants, which is the implementation measuring itself.

### Step 4 — The dot  → closes AC 9, 10

**Output:** an orange dot on the Refresh control, and nothing more.

No number: the probe asks whether, never how many, and a count would need the expensive query for
information that does not change whether you look. It must not be colour-alone — an accessible
name, since axe cannot detect colour-as-only-signal.

Clears when the list is re-read (Step 6), and does not reappear until something newer arrives —
which falls out of the cursor advancing on that read.

**Gate (AC 9, 10):** dot appears within one cadence of a server-side insert; carries an accessible
name; clears on refresh; does not immediately reappear.

### Step 5 — The index  → closes AC 29

**Output:** the index the probe's real query uses, declared and asserted together.

**This step answers design question 5, and the answer is `{feed, createdAt}`.** Stated rather than
deferred, because the spec is explicit that a phase plan which does not answer its own question is
not ready to implement. The reasoning, against the tree as it stands:

- **The probe's discriminating clause is `createdAt > cursor`**, over `feed ∈ subscribedIds`. That
  is what the endpoint exists to answer, and it is the selective term.
- **`{feed, publishedAt}` already exists** (`src/collections/Items.ts:96`) and is already asserted
  (`scripts/check-indexes.mjs:61`). It serves the *floor* clause but not the cursor clause, so it
  is not the probe's index. An earlier draft of this step assumed the index work was net-new;
  PR #19 (`01413c9`, 2026-07-27) landed that compound and its assertion, and also **dropped the
  single-field `items.feed` index** as a redundant prefix.
- **The `seededFrom` floor stays a residual filter, deliberately.** A floored subscription emits a
  per-feed `publishedAt` range (`unreadSummary.ts:81`) that no single compound serves alongside a
  `createdAt` range. With `limit: 1` over a bounded subscribed-feed set that residual is a few
  documents, not a scan, so paying for a third index to absorb it is not worth a write on every
  polled insert — the same argument PR #19 made when removing `feed_1`.
- **Do NOT assert the single-field `createdAt` index.** It exists from Payload's schema build (not
  a Mongo automatic — only `_id` is), so an assertion on it cannot fail.

**A declared index does not exist until the process restarts**, and removing a declaration does
not drop an existing index — both verified in this repo on 2026-07-27, in opposite directions.

**Gate (AC 29):** `check-indexes.mjs` green with the `{feed, createdAt}` entry added, after a
restart, plus an `explain()` on the **real probe query as Step 1 wrote it** showing `IXSCAN` on
that index rather than a `COLLSCAN`, with the floor visible as a residual filter.
**If `explain()` shows otherwise, that is the finding, not a nuisance** — the fallback is to
change the index shape to match the observed query, and to record what the query actually emitted;
it is not to weaken the assertion.

### Step 6 — Refresh re-reads  → closes AC 11

**Output:** the tap, which is a read and is fast because the data is already local to the server.

Re-read the list, clear the dot. **No external feed fetch in this path** — that is Phase 3's
queued kick, issued alongside.

**Gate (AC 11):** timing gate at the reference fixture (30 seeded feeds, ~1,500 items, ~500 read,
warmed dev server on local Mongo, median of 5 runs) asserts the re-read and repaint complete under
1 second and that zero outbound feed fetches occur.

### Step 7 — Cold arrival  → closes AC 12

**Output:** items waiting on first paint for a returning reader.

**Gate (AC 12):** a gate that polls feeds server-side, loads `/reader` cold, and asserts those
specific items are in the first paint with zero client data requests before it.
`gate-scope-persist.mjs:153` asserts only the absence of a `Loading…` string and is green on a
never-polled database, so it is not sufficient evidence; line 151's `AlphaItemZero` proves SSR
seeding but not that a poll preceded it. Both still run as non-regression.

## Traceability

| AC | Proven by |
|---|---|
| 6 | Step 1 gate — true/false behaviour, scoping, exact shape incl. conditional outcome slot, query shape, measured cost |
| 7 | Step 2 gate — SSR cursor, skewed clock, advance on read |
| 8 | Step 3 gate — endpoint-scoped wall-clock counts (visible, hidden, accelerated), bounded window, full-90s run |
| 9, 10 | Step 4 gate — appearance, accessible name, clear, no reappearance |
| 11 | Step 6 gate — under 1s at the reference fixture, zero feed fetches |
| 12 | Step 7 gate — polled items in first paint, zero prior requests |
| 29 | Step 5 gate — `check-indexes` green + `explain()` |

## Risks

| Risk | Fallback |
|---|---|
| The probe is not actually cheap once the floor is applied | Step 1's measurement is the gate, not an assumption. If the floored form is expensive, the index (Step 5) is the first lever; narrowing the probe to unfloored feeds is the second |
| A spurious dot from an item read on another device annoys in practice | Bounded and self-clearing on the next read. If it recurs, the fix is the read-state exclusion on the probe — which costs the cheapness the probe exists for, so decide with evidence |
| Background-tab throttling suspends the timer longer than expected | The reveal check covers it; the gate asserts both halves |
| Browser throttling flattens the 3s accelerated cadence in a hidden tab | Acceptable: the acceleration exists for the case where the user just tapped Refresh and is looking at it. Gate the accelerated count in a VISIBLE tab and do not assert it hidden |
| `explain()` shows the index unused because the floor rewrites the query | That is the finding Step 5 exists to surface — change the index shape, not the assertion |

## Verification

All ticked 2026-07-27. **The Steps 1-3 gates were RE-RUN at the end of the phase, not carried
forward from their own step** — Steps 4 and 6 both changed `useNewItemsProbe.ts` and `reader.tsx`,
which is exactly the code those gates cover, so their earlier green was evidence about code that
no longer existed.

- [x] `pnpm exec tsc --noEmit` exit 0; `pnpm vitest run` green (22 files / 332 tests)
- [x] `gate-probe` green including the recorded cost measurement — rebuilt at the reference
      fixture as a non-admin after a review found the old number meaningless: probe 12.8ms vs
      summary read 59.4ms
- [x] Cursor gate green (SSR, skewed clock, advance on read) — the skew half did NOT exist when
      this box was first ticked; it is now `scripts/gate-cursor-clock.mjs`
- [x] `gate-probe-poll` steady cadence green (3 visible / 3 hidden over 360s each, probe within
      ~2s on reveal)
- [x] `gate-probe-poll` acceleration green (30 over 90s, 1 in the next 30s, a repeat trigger
      extends by 8 and the extended window still ends)
- [x] Dot gate green (appears at 119s, accessible name, inside the control, no count, orange,
      clears, no reappearance, reappears on a second arrival; plus the read-state regression block,
      the out-of-window block covering undated AND backdated arrivals, and the failed-read wedge
      block) — **48 `assert()` calls, 47 reached in a passing run** (the 48th is the abort path's
      failure counter, reached only when the gate bails early). The figure here read "24 assertions"
      through rounds 1-3 while the file grew past 40, which is the same class of stale evidence this
      phase keeps tripping on — recounted from the source rather than carried forward.
- [x] `check-indexes` green after a restart; `explain()` recorded — plus `gate-probe-index`, 22
      assertions, with the counterfactual measured
- [x] Refresh under 1s at the reference fixture, zero feed fetches (median 231ms; no client
      request AND no server-side feed mutation)
- [x] Cold-arrival gate green — 15 assertions, including the blocked-endpoint one
- [ ] **Every new assertion mutation-tested — NOT met by this phase, and no longer claimed here.**
      Round 3 found this box still ticked while the accounting table below listed three gates with
      no table at all (`gate-probe` 40 assertions, `gate-probe-poll` 10, `gate-cursor-clock` 16),
      so roughly 73 assertions have no named killing mutant. Round 1 had already retracted the
      claim a hundred lines further down; leaving the checkbox ticked meant the retraction never
      reached the ledger, which is how the same overstatement survived two reviews. **AC 30 is
      owned by Phase 5** — the accounting table's own conclusion — and stays open until those three
      tables exist. Round 3's own new assertions ARE covered, in the two tables below.

**Non-regression, run after the Step 6 rewrite:** `gate-mark-all` (all passed), `gate-pwa-touch`
(PASS), `gate-scope-persist` (all passed).

## Execution log

### 2026-07-27 — Steps 1 and 2 COMPLETE (AC 6, AC 7)

Steps 1 and 2 were implemented and gated **together**, deliberately. Step 1's own gate asserts
"false again after the list is read", which is only true once a list read issues an ADVANCED
cursor — Step 2's work. Gating them separately would have meant Step 1 passing against a stub of
the thing Step 2 exists to build. Recorded here rather than left as an undocumented deviation.

**Built:**
- `src/lib/newItemsProbe.ts` — `probeNewItems`, bounded to `limit: 1` with `sort: '-createdAt'`.
- `src/lib/probeCursor.ts` — `cursorFromItems` (a read advances) and `cursorFromProbe` (a probe
  echoes). Its own module because `newItemsProbe` already imports `unreadSummary`, so putting the
  cursor in either would have made that a cycle.
- `src/app/app-reader.probe.ts` — `GET /app-reader/probe`.
- `src/collections/RefreshOutcomes.ts` — the per-user outcome record. Phase 2 defines and reads
  it; phase 3 writes it.
- `computeUnreadSummary` now returns `cursor` on both branches, and `SummaryItem` carries
  `createdAt` so the cursor can be derived from what the read actually returned.
- The SSR bootstrap issues the first cursor. It comes from the UNSCOPED summary even when the
  seed is scoped: a scoped cursor would move BACKWARDS on every scope change, since a narrow
  scope's newest `createdAt` is older than the river's, and the next probe would re-report
  arrivals the user had already been shown.

**Gate: `scripts/gate-probe.mjs` — 0 failures, 25 assertions.**

```
ok: fixture: floored subscription created WITH seededFrom=2026-06-01T00:00:00.000Z (status 201)
ok: list read issues a parseable cursor (2026-07-26T10:12:01.902Z)
ok: probe reports hasNew=false when nothing has arrived
ok: probe response is exactly {ok,hasNew,cursor} with no kick outstanding
ok: probe reports hasNew=true after ONE item is inserted
ok: probe echoes the cursor unchanged rather than advancing it
ok: a second probe still reports hasNew=true (the dot does not self-clear)
ok: list read advances the cursor (2026-07-26T10:12:01.902Z -> 2026-07-27T18:16:32.787Z)
ok: probe reports hasNew=false again once the list has been read
ok: a user subscribed to nothing gets hasNew=false even from the epoch
ok: a non-subscriber scoping to another user's feed still gets nothing
ok: positive control: the owner DOES see items from an epoch cursor
ok: an item published BELOW the subscription floor does not raise the dot
ok: positive control: an item ABOVE the floor on the same feed does raise it
ok: the probe module contains no `not_in` clause (no whole-history exclusion)
ok: the probe module never queries item-states
ok: the probe module never runs a per-feed count fan-out
ok: comment-stripper sanity: real code survives
ok: no outcome field when no kick is outstanding
ok: the outcome field surfaces the row's status when a kick is outstanding
ok: shape with a kick outstanding is exactly {ok,hasNew,cursor,outcome}
cost: probe median 10.4ms | summary read median 14.4ms
ok: the probe is cheaper than the summary read it replaces
ok: a probe with no cursor is refused (400), not defaulted / unparseable refused (400)
ok: an unauthenticated probe is refused (401)
```

`pnpm exec tsc --noEmit` exit 0; `pnpm vitest run` 21 files / 323 tests passed.

**The gate earned its keep: it caught a real bug, and then a defect in itself.**

1. **The probe applied NO floors at all.** I queried subscriptions at `depth: 0`, reasoning that
   this path needs feed ids and nothing else. But `floorsFromSubscriptions` reads `sub.feed` only
   when it is a populated OBJECT — at depth 0 every `feed` is a bare id, so the helper returned an
   empty map and every item below every floor became visible. **It fails OPEN**, which is the
   dangerous direction, and it is invisible to every existing unit test because they all pass the
   populated shape.
   **The first fix was wrong and a pre-existing test said so.** I widened the helper to accept a
   bare id, which broke `skips a subscription whose feed did not populate` — a test that
   deliberately encodes bare-id-means-dangling at the depth its other caller uses. The helper
   cannot tell a depth-0 id from a dangling one by shape, so the correct fix is on the caller:
   **the probe queries at `depth: 1`**, which populates `feed` and stops short of the `depth: 2`
   that `computeUnreadSummary` needs only for favicons. Cost after the change: 10.4ms vs the
   summary read's 14.4ms, so the endpoint is still the cheap one.
2. **A fixture failed silently and the gate blamed the product.** The first run reported "an item
   below the floor raised the dot" when the floored subscription had not been created at all.
   The gate now ASSERTS its own fixtures, so a broken fixture reads as a broken fixture.
3. **The query-shape check graded its own comments.** Scanning the module's source for `not_in`
   matched the prose explaining why the probe avoids `not_in`. It now strips comments first, plus
   a sanity assertion that the stripper leaves real code behind — otherwise all three shape
   assertions would pass vacuously against an empty string.

### 2026-07-27 — Step 3 COMPLETE (AC 8)

**Built:** `src/app/_frontend/useNewItemsProbe.ts` — a self-scheduling timeout loop (not
`setInterval`, whose period is fixed at creation and so cannot switch cadence), plus the named
no-arg exports `accelerateProbe()` and `resetProbeAcceleration()` that Phase 3 will call. Wired
into `reader.tsx`: the cursor is seeded from the SSR bootstrap and advanced only by `loadUnread`.

**Gate: `scripts/gate-probe-poll.mjs` — 0 failures.** Roughly 20 minutes of wall clock.

```
windows: steady 360s each | acceleration 90s
ok: dev test seam __riverbedAccelerateProbe is exposed (acceleration assertions are reachable)
ok: the polling loop is live (a probe fires under acceleration)
ok: steady cadence VISIBLE: 3 probe requests in 360s (expected ~3)
ok: steady cadence HIDDEN: 3 probe requests in 360s (expected ~3, NOT 0)
ok: polling continues while the page reports hidden
ok: a probe fires within ~2s of the page becoming visible
ok: accelerated cadence: 30 probe requests in 90s (expected ~30)
ok: cadence returns to steady after the window closes: 1 requests in the next 30s
ok: a repeat trigger EXTENDS the window: 8 requests in the 25s after the first would have closed
ok: the extended window still ends: 6 requests in the 45s after it
```

`pnpm exec tsc --noEmit` exit 0; `pnpm vitest run` 21 files / 323 tests passed.

**A real bug, found before the gate ran.** `accelerateProbe()` set the deadline but did not
interrupt the pending timer. The loop computes its delay when it SCHEDULES, so a trigger arriving
during a 120-second wait stayed invisible until that wait expired — by which point the 90-second
window was nearly over, and the acceleration would have delivered roughly one extra probe instead
of thirty. The loop now registers a wake callback that `accelerateProbe` invokes, rescheduling
from the LAST RUN rather than from now, so repeated taps cannot starve the poll by continually
pushing the next probe away.

**Two notes on the gate itself.**

1. **Login is OTP, not a password.** The first draft filled a password field, which does not
   exist: Riverbed is passwordless and `/login` offers only a magic link, an email code and a
   passkey. It now signs in through Mailpit like every other browser gate. Caught by a smoke run,
   not by reading the code.
2. **Its durations are FIXED, and that is the point.** They were briefly configurable so a smoke
   run could be quick. That desynchronises the gate from the implementation, whose 90-second
   window is a source constant: shortening the gate's wait while the real window stayed open
   produced six failures that were pure artifacts. The same mechanism manufactures a false PASS
   just as easily, which is worse. The overrides are gone.
3. **Hidden-tab behaviour is asserted against `document.visibilityState`, not real throttling.**
   The gate overrides that property in an init script. This tests OUR rule — keep polling when the
   page reports hidden — and deliberately not Chrome's background-timer throttling, which is the
   browser's behaviour and not something this repo can assert against.

**Carried to Phase 3:** the acceleration seam is exposed on `window` under `import.meta.env.DEV`
only, because AC 8 is owned by this phase and had to be provable without Phase 3's kick existing.
When Phase 3 wires the real Refresh handler, `accelerateProbe()` is imported directly and the
window seam stays dev-only.

### 2026-07-27 — Step 4 COMPLETE (AC 9, AC 10)

**Built:**
- The dot itself, inside the Refresh control in `reader.tsx`. `bg-ember` (the existing brand
  orange — no new token), `aria-hidden`, with the meaning carried by an adjacent `sr-only` span
  so it folds into the BUTTON's accessible name ("Refresh New items available"). Colour is
  decoration, never the signal, which is the half axe cannot detect. Suppressed while a refresh
  is running, where the spinner already says it louder.
- `nextProbeState(prev, res, issuedFor, currentCursor)` in `useNewItemsProbe.ts` — a pure
  reducer holding the superseded-cursor rule, plus `src/app/_frontend/useNewItemsProbe.test.ts`
  (9 cases).
- A clear-on-cursor-change effect, so the dot drops on the read itself rather than up to a full
  cadence later.

**Two design points worth not re-deriving:**

1. **The clear is keyed on the CURSOR changing, not fired unconditionally from the read.** They
   differ in one case: an item that arrived but falls outside the list's `publishedAt` window
   does not advance the cursor (see `cursorFromItems`). Clearing unconditionally would drop the
   dot and let the very next probe raise it again — a flicker, and precisely the reappearance
   AC 10 forbids. Leaving it up is correct there: something new really is still unseen.
2. **A probe answering about a superseded cursor may not raise the dot — and may not lower it
   either.** The window is the few hundred milliseconds between a Refresh tap and a probe already
   in flight when it landed. `outcome` is exempt because it is not cursor-derived; it reports a
   kick, not an arrival.

   **This rule was deliberately NOT gated in the browser.** It is a race, and a browser assertion
   on it would pass most of the time whether or not the guard existed — the vacuous-assertion
   failure this repo keeps re-finding. Extracting it as a pure function made it deterministic.
   That is also why the reducer exists at all; it is not decomposition for its own sake.

**Gate: `scripts/gate-dot.mjs` — 0 failures, 24 assertions.** Roughly 3.5 minutes, almost all of
it one deliberate wait: AC 9 says "within one cadence", the steady cadence is 120s in the source,
and the gate waits the real 120s (+20s slack) rather than shortening it. The assertions that are
NOT about cadence use the dev acceleration seam, which makes them *stronger* — five probes in
fifteen seconds is more evidence of non-reappearance than one probe in two minutes.

```
ok: fixture: subscription created FOR THIS READER on this feed (status 201, user …d1e, feed …d2d)
ok: the Refresh control is present (the dot has somewhere to live)
ok: baseline: at least one probe actually ran (3)
ok: no dot when nothing has arrived since the read
ok: AC 9: the dot appears within one cadence of a server-side insert (119s)
ok: AC 9: exactly one dot element is present (1)
ok: AC 9: the dot carries an accessible name on the Refresh control
ok: AC 9: the dot lives inside the Refresh control (1)
ok: AC 9: the Refresh control carries no count while the dot is up ("RefreshNew items available")
ok: AC 9: the dot renders orange (rgb(213, 119, 44) — expects r > g > b, warm)
ok: AC 10: the dot clears when the list is re-read
ok: AC 10: the accessible name goes with it
ok: AC 10: the poll was live throughout the no-reappearance window (5 probes)
ok: AC 10: the dot does not reappear on its own (5 probes, no dot)
ok: positive control: a SECOND arrival raises the dot again, so the clear was not permanent
```

`pnpm exec tsc --noEmit` exit 0; `pnpm vitest run` 22 files / 332 tests passed.

#### Mutation evidence (AC 30) — 24 mutants, all killed

Run by an enumerating harness rather than by hand, so each mutant is **proven to apply** (its find
string must occur exactly once), **proven to typecheck** (a mutant the compiler rejects is not a
plausible implementation), and **checked against the exact set of assertions it should kill** — a
mutant that kills MORE than expected means an assertion is coupled to something it does not claim
to check, which is how two of these were found.

| # | Mutant | Killed by |
|---|---|---|
| U1 | drop the superseded guard entirely | superseded-raise, superseded-clear |
| U2 | a superseded answer CLEARS instead of preserving | superseded-clear |
| U3 | a superseded answer RAISES instead of preserving | superseded-raise |
| U4 | drop the `Boolean()` coercion | missing-hasNew-is-false |
| U5 | the current path always answers false | raises-when-current, null-cursor |
| U6 | the current path always answers true | clears-when-current, missing-hasNew |
| U7 | a missing outcome keeps the previous one | clears-previous-outcome |
| U8 | the outcome is dropped when superseded | outcome-survives-supersede |
| U9 | a null cursor counts as superseded | null-cursor-not-superseded |
| U10 | the whole response is spread into the state | no-key-leaks |
| G1 | the dot never renders | 7 assertions incl. both positive controls |
| G2 | the dot always renders | 5 assertions (baseline pair, clear pair, no-reappear) |
| G3 | the dot loses its accessible name | accname ×2 |
| G4 | the dot is grey, not orange | orange |
| G5 | a list read no longer clears the dot | clear pair |
| G6 | the acceleration seam is inert | probe-liveness ×2, positive controls ×2 |
| G7 | the dot renders OUTSIDE the Refresh control | inside-control, accname ×2 |
| G8 | the dot gains a count | no-count |
| G9 | the scoped toolbar never renders | 11 assertions, no crash |
| F1 | the user lookup queries an unregistered address | user-id, subscription-ownership |
| F2 | the feed create omits a required field | feed-created, subscription-ownership |
| F3 | the subscription is created for a nonexistent user | subscription-ownership |
| F4 | every item insert omits its `guidHash` | 10 assertions |
| F5 | the dev seam is not exposed at all | seam-exposed |

**Three defects the mutation runs found, two of them in this work's own checks:**

1. **A test of mine was vacuous.** "no response key leaks through" survived a `{...res}` spread,
   because the fixture response carried only the two keys the state already has — there was
   nothing to leak. Fixed by building the fixture the way the ENDPOINT actually answers (`ok` and
   `cursor` alongside them). The assertion was written, looked reasonable, and proved nothing.
2. **The gate CRASHED instead of reporting, three times, in the same class.** With the dot
   removed, `dot.evaluate()` threw on the missing element and killed the run four assertions
   short of the end, so those four could not be shown to bite at all. Guarding that read exposed
   the same thing in `refreshBtn.click()`, and guarding that exposed it again in
   `refreshBtn.textContent()`. Every read of a possibly-absent element is now guarded, and M-G9
   confirms the gate reports all 11 failures through a total removal of the toolbar rather than
   dying. **A gate that crashes has stopped being evidence exactly when it is needed.**
3. **`assert(status < 400)` did not prove the fixture was the fixture.** Creating a subscription
   for a user id that does not exist returns **201** — Payload does not refuse a dangling
   relationship on this path. So the gate declared "fixture: subscription created" about a
   subscription belonging to nobody, and then failed five assertions later blaming the dot. The
   assertion now checks OWNERSHIP (`doc.user` and `doc.feed` against the ids asked for) and the
   gate exits on it. This is the fixture-failure-wearing-a-product-failure's-clothes that
   `gate-probe`'s first run already cost a session once.

**One expectation of mine was wrong and is recorded rather than argued away.** M-G5 (the
immediate clear removed) does NOT kill "the dot does not reappear on its own", and should not:
the cursor still advances, so the next accelerated probe answers false and the dot goes away one
tick later. Nothing *reappears*. What the mutant costs is the immediacy, which is what the two
clear assertions measure — and they do kill it.

### 2026-07-27 — Step 5 COMPLETE (AC 29), and the plan's guess about the plan was wrong

**Built:** `{feed, createdAt}` on `items` (`src/collections/Items.ts`), its existence assertion in
`scripts/check-indexes.mjs`, and `scripts/gate-probe-index.mjs` for the half `check-indexes`
cannot cover — whether the probe's real query actually *uses* it.

**The gate captures the query off Mongo's profiler rather than re-deriving it.** A filter
hand-copied into a gate drifts from the code the moment Payload changes how it translates a
`where`, and then the gate is checking the surface next to the behaviour. Here, if the probe's
query changes, this gate sees the new one.

**One dev-database change, recorded because it is shared state:** `check-indexes` failed on
`items.feed_1` being present. That is pre-existing and not from this step — PR #19 removed the
declaration and dropped the index **in production by hand**, but Mongoose never drops a removed
index, so the dev database still carried it. Dropped with `db.items.dropIndex('feed_1')` on
`mongodb://localhost:27019/riverbed`, which is exactly the remedy the assertion's own message
prescribes. `check-indexes` is now green on all 8 assertions.

#### The finding: `explain()` did NOT show what the plan predicted

The plan expected `IXSCAN {feed, createdAt}` with the floor as a residual filter, and said a
different result is the finding rather than a nuisance. The first capture showed
**`IXSCAN {createdAt: 1}`** — the single-field index Payload's `timestamps: true` creates — with
the whole floor `$or` as a residual, and it looked cheap: `docsExamined: 1`.

**That measurement was the lucky case, and taking it at face value would have been the mistake.**
It examined one document only because a matching item happened to be the newest in the entire
collection. The state a probe is actually in — every two minutes, in every open tab, for readers
who have nothing new — is the opposite one. Measured against a reader with 605 items and nothing
newer than their cursor:

| index | keys examined | docs examined | plan |
|---|---|---|---|
| `{feed, createdAt}` | **0** | **0** | `SORT_MERGE`, no blocking sort |
| `{feed, guidHash}` | 608 | 605 | blocking `SORT` |
| `{feed, publishedAt}` | 608 | 605 | blocking `SORT` |

So the index is load-bearing, and its value is precisely in the case the first `explain()` did not
exercise: it turns the steady-state probe from "read this reader's entire history and sort it"
into "touch nothing". Re-measured on the gate's own 400-item fixture, the counterfactual is
0 documents against 400.

**Both subscription shapes end up on it.** The floored reader's query is an `$or` of per-feed
`publishedAt` ranges, which Mongo subplans per branch; with the index present it picks
`{feed, createdAt}` for each branch and applies the floor as a residual, exactly as the plan
reasoned it would. The `{createdAt: 1}` plan appears only when a match sits at the top of the
collection, where it is also fast — so it is not something to assert either for or against.

**What the gate asserts, therefore, is the PROPERTY and not an index name:** *the probe does not
read the reader's history.* Dropping `{feed, createdAt}` fails it; a future planner choosing some
other equally-bounded plan does not. Pinning the index name alone would have been both weaker
(it says nothing about cost) and more brittle.

**Gate: `scripts/gate-probe-index.mjs` — 0 failures, 22 assertions.** Runs in seconds.

```
ok: fixture: 400 history items seeded (expected 400)
unfloored: planSummary IXSCAN { feed: 1, createdAt: 1 }, IXSCAN { feed: 1, createdAt: 1 }
           | keys 0 | docs 0 | ms 0 | stages LIMIT < FETCH < SORT_MERGE < IXSCAN < IXSCAN
ok: unfloored: the probe does not read the reader's history at the quiet cursor (0 docs of 400 owned; budget 10)
ok: unfloored: the probe answers without a blocking in-memory SORT
ok: unfloored: the plan scans {feed: 1, createdAt: 1}
floored:   planSummary IXSCAN { feed: 1, createdAt: 1 }, IXSCAN { feed: 1, createdAt: 1 }
           | keys 0 | docs 0 | ms 3 | stages LIMIT < FETCH < SORT_MERGE < IXSCAN < IXSCAN
ok: floored: the probe does not read the reader's history at the quiet cursor (0 docs of 400 owned; budget 10)
ok: floored: every branch keys on a feed-prefixed index
counterfactual: {feed,createdAt} 0 docs | {feed,guidHash} 400 docs
ok: the index is load-bearing, not decorative: without it the same question costs 400 docs against 0
```

#### Mutation evidence (AC 30) — 7 mutants, all killed

| # | Mutant | Killed by |
|---|---|---|
| I1 | **drop `{feed, createdAt}` from the database** | `check-indexes` probe-index assertion, plus 6 gate assertions: history-not-read ×2 (400 docs of 400), no-blocking-SORT ×2, plan-scans-the-index, and the counterfactual |
| I2 | the quiet cursor is not quiet | nothing-new ×2 |
| I3 | the history seed inserts fewer rows than claimed | seeded-count |
| I4 | the profiler capture matches nothing | query-captured ×2 |
| I5 | the floored subscription is created with no floor | floored-fixture |
| I6 | the unfloored reader is given a floor | unfloored-fixture |
| I7 | the probe is called without credentials | answered-200 ×2, query-captured ×2 |

**Two assertions are NOT independently mutated, and that is stated rather than implied.** The
`no COLLSCAN` pair and `floored: every branch keys on a feed-prefixed index` would need every
feed-prefixed index dropped including the UNIQUE `{feed, guidHash}`, which is a riskier operation
on a shared dev database than the assertions are worth — they are strictly dominated by
`docs <= 10`, which the I1 mutant does kill, since a collection scan of ~1,700 items cannot come
in under a budget of 10. The remaining fixture assertions (readers authenticate, feeds created)
are the same `status < 400` class proven to bite by Step 4's F1/F2 mutants.

### 2026-07-27 — Step 6 COMPLETE (AC 11)

**Refresh is now a read.** `refreshScope` re-reads the list and clears the dot; it does not fetch
a feed. Four things went with the fan-out, and each existed only to make a slow fan-out tolerable:
the `CONCURRENCY = 6` batching (AC 18 names its removal), the per-feed 429 handling, the streaming
mid-run reloads, and the determinate progress bar. A read has no per-feed axis to show progress
along — there is one request and it is over in a quarter of a second.

`loadUnread` now RETURNS the items it applied (or null when a newer read superseded it), so the
toast can say something true about the tap. Reading `items` back out of state after the await
would have handed the caller the pre-read snapshot its own closure captured.

**The toast stays, deliberately, and it is not decoration.** Two existing gates depend on it —
`gate-mark-all.mjs:133` waits for the literal text "Up to date" and `gate-pwa-touch.mjs:160-162`
needs a loading toast that resolves — so removing it would have silently broken two unrelated
regression suites. Both were run after the rewrite and are green.

**Gate: `scripts/gate-refresh-read.mjs` — 0 failures.** At the reference fixture the AC names:
30 feeds, 1,500 items, 500 read, warmed, median of 5.

```
ok: fixture: 30 feeds created / reader subscribed to 30 feeds
ok: fixture: 1500 items seeded | 500 items marked read
timings (ms): 125, 249, 231, 231, 231  → median 231
items per measured read: 500, 500, 500, 500, 500
ok: each measured tap re-read a full list rather than an empty one
ok: AC 11: the re-read and repaint complete in under 1000ms (median 231ms of 5 runs)
ok: AC 11: the client issued no per-feed refresh request (0)
ok: AC 11: no feed was fetched SERVER-side either (lastPolledAt/etag/lastModified/updatedAt
    byte-unchanged across every fixture feed)
```

**Three things about how this is measured, because each one was nearly wrong:**

1. **The budget is timed IN THE PAGE**, click → two nested `requestAnimationFrame`s after the DOM
   commit. Timing it from the gate process would have charged Playwright's round-trip against a
   1-second budget. One rAF alone reports a moment before the user could see anything; the second
   is the one that means "painted".
2. **The no-fetch claim is asserted from BOTH sides.** Counting client requests to `/app-feeds/`
   catches the fan-out returning, but a fetch issued server-side would satisfy that check
   completely. So every fixture feed's `lastPolledAt`, `etag`, `lastModified` and `updatedAt` are
   snapshotted and required byte-unchanged.
3. **The timing assertion would otherwise have been vacuous, and the list being virtualized is
   why.** Only 11 rows commit to the DOM out of 1,000 unread (`@tanstack/react-virtual`), so the
   on-screen row count cannot tell you the read was real — a server returning an EMPTY list would
   repaint instantly and sail under the budget. The gate now records the item count of every
   measured response (500 each, the river's cap) and asserts it. The M-R2 mutant confirms this is
   the assertion doing the work.

#### Mutation evidence (AC 30) — 5 mutants, all killed

| # | Mutant | Killed by |
|---|---|---|
| R1 | **the per-feed fan-out is put back** | client-issued-no-refresh (caught **180** requests), server-side-unchanged |
| R2 | Refresh stops re-reading the list | measured-read-was-full (saw `0, 500`) |
| R3 | the reference fixture is a tenth of the size the AC names | read-state fixture guard, and the gate exits before measuring |
| R4 | the read-state fixture is not applied | read-count fixture |
| R5 | the budget is tightened below the measured time | the budget assertion (median 238ms against 1ms) |

R1 is the one that matters: it proves the gate can tell Refresh-as-a-read from
Refresh-as-180-outbound-fetches, which is the entire content of AC 11.

**Non-regression run after the rewrite:** `gate-mark-all` all assertions passed, `gate-pwa-touch`
PASS, `gate-dot` 0 failures (it taps this handler, so it is a real consumer of the change).

### 2026-07-27 — Step 7 COMPLETE (AC 12), and a vacuous assertion caught by its own mutant

**Gate: `scripts/gate-cold-arrival.mjs` — 0 failures, 15 assertions.**

The fixture starts the feed **empty** and the subscription with **no `seededFrom` floor**, so the
only way an item can exist by the time the reader arrives is the server-side fetch the gate
performs. There is no seeded-at-add population to mistake for an arrival.

**Why the fetch is per-feed rather than a poll cycle, measured rather than assumed.** AC 12 says
"polls feeds server-side". This drives `fetchAndPersistFeed` through `POST /app-feeds/:id/refresh`
— the same function `runPollCycle` calls — because 72 feeds are due in the dev database and 33
resolve to real hosts, so a full cycle means fetching 33 live sites behind a 2-second per-host
spacing on every run. The scheduler half is Phase 1's AC 1-5 and is already proven in production;
what AC 12 claims is that the items exist server-side before the page load and reach the first
paint.

**A live fetch is a known tension with AC 28** (which wants `gate-refresh.mjs`'s live fetch
replaced by a local fixture) **and there is no local alternative today.**
`feedFetcher.ts`'s `isForbiddenIp` rejects 127.0.0.0/8, ::1, 10/8, 172.16/12, 192.168/16 and
100.64/10 with no override, so a fixture HTTP server on this machine cannot be fetched by the app
at all. Flagged for Phase 5 rather than worked around here.

#### The finding: my first version of this gate was vacuous, and the mutant said so

The original assertion was "every server-side arrival is in the raw first-paint HTML", checked by
searching the document for the item titles. **M-C1 — making the reader ignore its SSR bootstrap
entirely — left the gate GREEN.**

The reason is worth keeping: **the list is virtualized (`@tanstack/react-virtual`), so SSR renders
ZERO rows** — there is no measured viewport on the server. The titles being found in the document
were coming from the router's dehydrated loader payload inside a `<script>`, which is serialised
whether or not the component ever reads it. The assertion proved the data *shipped*, and silently
did not prove anything was *painted*. That is the spec's own complaint about
`gate-scope-persist.mjs:153` reproduced in a new gate.

**The fix is a decisive assertion rather than a stricter search:** load `/reader` with
`**/app-reader/unread*` **aborted at the network layer**. With the list endpoint unavailable, the
SSR bootstrap is the only place the list can come from, so a reader that depends on a client fetch
has nothing to render. M-C1 now dies on it, 0/3.

**Two things that fell out of building it, both kept as assertions:**

- **A cold, SSR-seeded load makes no list request at all** (`blocked === 0`). That is stronger than
  what was being reached for, and it is now asserted in its own right.
- **Which means the abort count cannot prove the route pattern works** — it is zero either way. So
  the pattern is proven against a read that definitely does happen: tap Refresh, and assert the
  abort count rises. Without that control, a route glob that silently matched nothing would leave
  the "unavailable" assertion passing while the reader simply rendered its normal client-fetched
  list.

```
ok: fixture: the feed holds no items before the server-side fetch (0)
ok: fixture: the server-side fetch landed items (status 200, newItems 4)
looking for: "Forth", "Recursive Trucker's Hitch", "Calibration Nobel"
ok: AC 12: every server-side arrival ships with the document, before any client request is possible (3/3)
ok: control: the raw HTML does not contain a string that was never rendered
ok: AC 12: no data request precedes the document that carries the items (none)
ok: AC 12: the arrivals paint from the SSR bootstrap with /app-reader/unread unavailable (3/3)
ok: AC 12: a cold SSR-seeded load makes no list request whatsoever (0 observed)
ok: control: the route pattern really does intercept /app-reader/unread (1 aborted after a deliberate Refresh)
```

#### Mutation evidence (AC 30) — 5 mutants, all killed

| # | Mutant | Killed by |
|---|---|---|
| C1 | **the reader ignores its SSR bootstrap** | paints-from-SSR-with-endpoint-blocked (0/3), no-list-request-on-cold-load. **Survived the first version of this gate** — see above |
| C2 | the feed is not empty before the fetch | empty-before-fetch fixture |
| C3 | the subscription is given a floor that hides the arrivals | no-floor fixture, plus all three paint assertions |
| C4 | the titles searched for are not the ones that arrived | all three paint assertions |
| C5 | the negative control string is one that IS rendered | the negative control |

**Non-regression:** `gate-scope-persist` all assertions passed (the spec requires it keeps running
even though it is not sufficient evidence for AC 12 on its own).

---

## Phase 2 status

All seven steps built and gated. **AC 6, 7, 8, 9, 10, 11, 12 and 29 have gates that pass**, but
they are **not closed** — this phase has not had a clean `review-code`, and a phase closes on a
clean review rather than on passing gates.

**AC 30 is NOT satisfied, and this paragraph previously claimed it was.** Round 2 of review found
the false claim still sitting here after round 1 had retracted it a hundred lines below, which is
its own small lesson: retracting a claim in one place does not retract it in the others. The honest
accounting:

| Gate | Mutation coverage |
|---|---|
| `nextProbeState` unit tests | 10 mutants, table recorded |
| `gate-dot` (Step 4 assertions) | 15 mutants, table recorded |
| `gate-probe-index` | 7 mutants, table recorded, two exceptions stated |
| `gate-refresh-read` | 5 mutants, table recorded |
| `gate-cold-arrival` | 5 mutants, table recorded |
| `gate-probe` | 10 mutants run, **no table written**; ~12 assertions added in round 1 have none |
| `gate-probe-poll` | 3 mutants run, **no table written**; PP3 killed the gate via an unintended assertion, so "cadence returns to steady" is unproven |
| `gate-cursor-clock` | **16 assertions, no table.** One mutant described in prose, covering one of them |
| `gate-dot` regression block | 7 assertions, one prose mutant covering 2 |
| `listWindowFloor` unit tests (round 3) | 7 mutants, table recorded, each proven to typecheck |
| `gate-dot` window + wedge blocks (round 3) | 7 mutants, table recorded; 2 more discarded as invalid rather than counted |

So AC 30 needs the three missing tables written and the gaps either closed or stated. It belongs to
Phase 5 as well, which is where the phase set expects to settle it.

**Open after this phase:** AC 1-5 (Phase 1 — AC 2 and 3 still waiting on the 48-hour production
window), 13-20 (Phase 3), 21-26 (Phase 4), 27, 28, 30, 31 (Phase 5).

**Next action:** attended decision on closing the phase (see "On stopping" below). Eight rounds have run. Rounds 1-3
each found a real product defect, two of them lost-arrival bugs in the same cursor derivation reached
from opposite sides; **rounds 4 through 8 found none, only gaps in the evidence** — which is what
convergence looks like here, rather than a reason to have stopped earlier. The Asana subtask
(`1216902914058716`) stays open until a round comes back clean, per the pipeline's rule that a phase
closes on a clean review rather than on written code.

**Where the risk is concentrated, for whoever reviews next:** the cursor/window PAIR. Three
consecutive rounds have found a defect in how the probe's question relates to what the list can
actually show, and every one of them passed the whole gate suite before it was found. The fixture
shape that keeps hiding them is a small item set where neither the read-state exclusion nor the
500-item cap binds; `gate-dot`'s window block is now the only place either does.

**Two things the reviewer should look at first**, because they are where the risk is:

1. **`gate-dot.mjs` guards every read of a possibly-absent element.** Three separate mutation runs
   found it crashing instead of reporting. If a new read is added there, it needs the same guard.
2. **`gate-cold-arrival.mjs` shipped a vacuous assertion that a mutant caught.** The gate now
   carries three assertions of decreasing strength about the same claim, and only the
   blocked-endpoint one is decisive. Do not simplify them into one.

### 2026-07-28 — review round 1: 5 BLOCKING, and one of them was a live product defect

An independent review of the whole phase diff returned **5 blocking / 8 advisory**. All five
were real. The first is the one that matters.

#### B1 — the dot stuck ON permanently, and every gate in this phase missed it

**`cursorFromItems` derived the cursor from the items the list RETURNED, and the list excludes
READ items while the probe deliberately does not.** So the two answered different questions, and
the cursor inherited the list's view:

```
items A (older arrival) and B (newer arrival), both unread
read  -> cursor = B.createdAt        probe: nothing newer, no dot          OK
the user reads B   (River auto-marks on scroll, unprompted)
read  -> cursor = A.createdAt        <-- MOVED BACKWARDS
probe -> "anything newer than A?" -> finds B -> dot
read  -> cursor = A.createdAt again, so Refresh CANNOT clear it
```

Reproduced live before fixing (`…181Z -> …106Z`, `hasNew` true, second Refresh unable to clear),
and re-verified after. The dot stayed lit until an item arrived that was both unread AND newer
than B. **This is not an edge case** — River auto-marks the newest item within seconds of a
scroll, so it is the ordinary state of a reader who is reading.

**Why five gates and 41 mutants missed it: not one fixture ever marked an item read.**
`gate-dot`'s fixture is a fresh user plus three inserts. `gate-refresh-read` marks
`itemIds.slice(0, READ)` — the OLDEST 500 by construction, so its newest item is always unread.
Every fixture chose the one shape in which the bug cannot appear. That is a sharper version of
the vacuity problem than any single assertion being weak.

**Fix:** `newestArrivalCursor` in `unreadSummary.ts` — the newest `createdAt` among ALL items in
scope, read or not. The cursor now tracks ARRIVAL, the same question the probe asks, so the two
cannot disagree again. One document, `sort: '-createdAt'`, over the same floored scope, so it
rides the `{feed, createdAt}` index and costs what the probe costs. `cursorFromItems` is deleted;
`probeCursor.ts` keeps the failure written out, because the deleted version looks obviously
correct.

**Regression gate:** `gate-dot.mjs` gained a block that marks the newest item read through the
same endpoint the reader's auto-mark uses, then asserts the cursor did not move backwards, that
the dot stays down across 5 real probes, and that an arrival AFTER a read still raises it.
Mutation-proven: restoring read-awareness to the cursor query kills both new assertions.

#### B2 — a negative control that could not fail

`gate-probe`'s "a non-subscriber scoping to another user's feed still gets nothing" passed via the
`feedIds.length === 0` early return, never reaching the scope-narrowing branch. The reviewer
proved it: relaxing the guard to `if (scopeFeed)` left the gate 25/25 green.

Rewritten so the second user is subscribed to a feed of their OWN (empty) and then scopes to the
admin's feed. **A correction to the review's framing, verified rather than argued:** an unknown
`?feed=` does not return nothing — it falls back to the caller's own feeds, deliberately, because
`computeUnreadSummary` does the same and `gate-scope-persist` pins that behaviour for the list.
The property worth asserting is therefore "cannot see THAT feed's items", not "returns nothing".

**It takes a DOUBLE mutant to kill, and that is a finding rather than a gap.** Relaxing the scope
guard alone does not leak, because `canReadItem` independently constrains the items query to
subscribed feeds. Defeating access control alone does not leak either, because the scope still
narrows to the caller's feeds. Both together do leak, and the assertion fires. Two independent
layers, demonstrated rather than assumed.

#### B3 — AC 7's skewed-clock clause was ticked with nothing asserting it

`grep -rn "skew\|clock"` across all six gates returned only prose. New gate
`scripts/gate-cursor-clock.mjs` skews the page clock **+10 minutes fast** (the dangerous
direction: a client-derived cursor would sit in the future and hide every arrival for ten
minutes) and asserts the seeded cursor is server-issued, that a skewed client still sees an
arrival, does not re-report what it read, and that no cursor it ever sent was in the future.

**The first version of this gate was itself vacuous, and its own mutant caught it.** Seeding the
cursor from `new Date()` on the client SURVIVED, because the reader's mount revalidation
overwrites it with a server value within milliseconds — the gate was measuring the revalidation,
not the seed. Fixed by blocking `/app-reader/unread` for that check, the same technique
`gate-cold-arrival` needed. The mutant now dies at 597s of drift against a 60s budget.

#### B5 — the cost measurement compared the probe against a strawman

AC 6's recorded cost was measured as the **admin**, who has zero `item-states` — and
`computeUnreadSummary` skips its `not_in` clause entirely when the acted set is empty, so the
expensive half the probe exists to avoid was ABSENT from the baseline. The admin also
short-circuits `canReadItem`, so neither call paid the access lookup a real reader pays.

Rebuilt at AC 11's reference fixture (30 feeds / 1,500 items / 500 read) as a NON-admin. The
honest numbers are **12.8ms vs 59.4ms**, not the recorded 10.4 vs 14.4. A margin assertion
(`probe < summary / 2`) replaces the bare comparison, which would have passed through a
severalfold regression.

#### B4 — AC 30 was overstated

Two gates carried no recorded mutants at all: `gate-probe` (28 assertions) and `gate-probe-poll`
(10). The vacuous assertion in B2 is a direct consequence — one pass on `gate-probe` found it
immediately. `gate-probe` now has a 10-mutant pass; `gate-probe-poll` has a 3-mutant pass over the
cadence constants it deliberately never imports.

**One assertion was strengthened because a mutant survived:** replacing the cursor derivation with
server-now still ADVANCED the cursor, so "list read advances the cursor" passed against it.
Server-now is the dangerous form — an item whose write commits after the query but whose
`createdAt` predates the stamp would sit below the cursor forever. The gate now asserts the cursor
IS the newest arrival, to the millisecond.

### 2026-07-28 — the fix for B5 caused a gate outage, and the residue WAS the bug

After the blocking fixes landed, `gate-dot` and `gate-cursor-clock` started failing reproducibly:
the dot never appeared within its cadence, and the accelerated window produced 2 probes where it
had produced 5. It read exactly like a regression in the B1 cursor change.

**It was not. It was dev-database residue, and I caused it.** The B5 fix gave `gate-probe` — a
*fast* request/response gate that gets run constantly, a dozen times in a single mutation pass — a
1,500-item / 500-item-state / 30-feed reference fixture with **no cleanup**. Over one day the dev
database went from ~1,600 items to **20,742 items, 1,111 feeds, 15,112 item-states and 156 users**.
At that size the browser gates degraded and the OTP login began timing out in `waitForURL`, which
is the recorded symptom of an exhausted rate limiter and looks nothing like its cause.

**What settled it, in order:** the probe mechanism was verified correct in isolation (a scripted
browser run showed `hasNew` flipping and the dot appearing); a bisect against the pre-fix source
crashed at OTP login *before reaching a single assertion*, which is what exposed the environment
rather than the code as the variable; and the database counts confirmed it.

**Fixes:**
- Purged the fixture residue (19,091 items, 13,878 states, 1,065 subs, 1,030 feeds, 142 users),
  targeted by fixture-name pattern with a dry run first and `matrix-admin` asserted intact — it is
  the account every gate bootstraps through, and deleting it would leave them permanently unable
  to authenticate.
- **All three heavy gates now clean up after themselves** (`gate-probe`, `gate-refresh-read`,
  `gate-probe-index`), each scoped to its own run stamp so a concurrent lane's fixtures are never
  touched. `gate-probe-index` previously left its 400-item history behind *deliberately*,
  reasoning that a purge script existed; that reasoning is now recorded as wrong.

**The lesson worth keeping: a gate that seeds bulk data and does not clean up is a defect in the
gate, not a housekeeping preference.** The cost is not disk — it is that the whole suite starts
failing in ways that impersonate product defects, and a session then spends its time debugging the
wrong thing.

### 2026-07-29 — review round 2: 3 BLOCKING, and my own fix was one of them

The four round-1 fixes were confirmed **genuinely fixed**, re-run and re-measured by the reviewer
rather than taken on trust: `gate-dot` 0 failures including the new read-state block,
`gate-probe` 40 assertions 0 failures, `gate-cursor-clock` 16 assertions 0 failures with the seeded
cursor measured at −7s against 600s for a client-derived one, and the cost re-measured at 11.0ms vs
55.3ms. It also profiled `newestArrivalCursor`'s real query at **30 keys / 1 doc / 0ms** on
`{feed, createdAt}` — and explicitly retracted its own suspicion that a floored reader would force a
blocking sort, which a hand-built `$or` did reproduce but the app's actual query does not.

Three new blocking findings, all real:

**1. My B1 fix introduced an arrival-losing defect: the cursor query ran AFTER the list query.**
Order was `unread` find → per-feed `count()` fan-out → `newestArrivalCursor`, with the unscoped
summary measuring ~55ms end to end. A poll cycle committing a batch inside that window is invisible
to the list but visible to the cursor, so every item in the batch lands BELOW the cursor and the
probe reports nothing new about them — indefinitely, if that feed set then goes quiet.

The deleted `cursorFromItems` was explicitly documented as failing "in the safe direction — a
redundant dot later, never a missed arrival", and Step 2 of this plan forbids exactly the trade I
made. **Fixed by hoisting the cursor query above the list query**, so the cursor can never be newer
than the list's own snapshot; an arrival in the window now produces a redundant dot the next read
clears. A reorder, not a redesign.

**2. `RefreshOutcome` was a hand-written union duplicating `payload-types.ts`** — and colliding by
name with the generated document interface. It now derives: `RefreshOutcomeDoc['status']`. The
`status as RefreshOutcome` cast went with it, since the cast was the thing that let the two drift
apart silently. Phase 3 adding a fifth outcome is now a compile error rather than a silent narrowing.

**3. The retracted AC 30 claim was still in the file** — see "Phase 2 status" above, now corrected
with a per-gate accounting table instead of a number.

**Surviving advisories worth acting on before the phase closes** (recorded, not fixed):
- `gate-probe` leaks the `probe-other` feed/subscription and its user is stamp-LESS, so a killed run
  can poison its own negative control into a **false security failure** on the next run.
- `refresh-outcomes.deleteMany({})` in `gate-probe` is unscoped — the one deletion in these gates
  that is neither stamp- nor id-scoped, and Phase 3 makes those rows real product state.
- `useNewItemsProbe.ts:139`'s comment still cites the deleted `cursorFromItems`, and its reasoning is
  now INVERTED: under the new derivation a backdated item DOES advance the cursor, so the dot can
  clear for an item that never appears in the river. A real behaviour flip sitting under a comment
  describing the opposite.
- No unit test covers the fixed bug; `newestArrivalCursor` is unexported so it cannot be unit-tested
  as written, and `gate-*.mjs` does not run in CI.
- `gate-cursor-clock` and `gate-dot` do not clean up after themselves, the same class as the residue
  that caused the 2026-07-28 outage.
- The Refresh toast says "Up to date" on a superseded read, where `loadUnread` returned null.

**Status: NOT review-clean.** Round 3 is required, and Asana `1216902914058716` stays open.

### 2026-07-29 — review round 3: 3 BLOCKING, and the cursor fix was wrong a SECOND time

An independent review of the phase diff, run against the post-round-2 tree. Round 1's B2, B3,
B5 and round 2's hoist and generated-type derivation were all confirmed correct and complete. Three
new blocking findings, all real.

**1. The cursor advanced past arrivals the list never returned — the same lost-arrival failure,
reached from the other side.** Round 2 fixed the ORDER of the two queries. It did not fix the fact
that they ask different questions: the cursor is `max(createdAt)` over the whole floored scope,
while the list is `-publishedAt` capped at 500. Different orderings, different cut-offs. So for a
reader past the cap, an arrival that is backdated below the cap's edge — or **undated**, and Mongo
sorts null/missing LAST under `-publishedAt`, with 94 such items in the real corpus — advanced the
cursor without ever entering the list. The probe raised the dot, the tap that dismissed it advanced
the cursor past the item, and it was never shown and never announced again.

This is the missed-arrival direction Step 2 forbids, and it had been *seen* in round 2 and filed as
an advisory about a stale comment (`useNewItemsProbe.ts:139` describing the deleted
`cursorFromItems`'s behaviour) rather than as the behaviour defect it describes. Worth recording as
its own lesson: **a comment that contradicts the code is a bug report, not a documentation chore.**

**Fixed by scoping the PROBE to the list's window, decided with Nick on UX grounds.** A read now
issues `windowFloor` alongside its cursor (`listWindowFloor` in `unreadSummary.ts`) — the oldest
`publishedAt` it could actually display, or `null` when the cap did not bind — and the probe bounds
its question to that window. The dot now means exactly "there is something new that this list will
show you". The two alternatives were rejected deliberately:

- *Window the CURSOR instead* — an undated arrival then sits outside both windows and pins the dot
  on with Refresh unable to clear it, which is round 1's B1 symptom returning in a narrower case. A
  dot you cannot dismiss is the worst failure a notification affordance has.
- *Order the river by `createdAt`* — dissolves the whole class, but makes any feed that backfills
  dump old posts at the top of the reading list. That reverses a deliberate v1 decision and is a
  worse product than the bug.

**What settled it:** for a reader near zero unread the cap never binds and all three options behave
identically, so the divergence only affects a reader sitting on 500+ unread — precisely the reader
for whom "something new arrived" carries the least information. Pick the option that degrades most
quietly there. And what goes silent is the right thing to silence: undated items are permanently at
the BOTTOM of the river, never the top, so a dot promising "something new above" is never true of
one. They surface as the backlog burns down and the cap stops binding, which is ordinary reading.

The floor and the cursor travel as a matched pair through every seam (SSR bootstrap, the read
response, the client's poll loop), because a floor from one read against a cursor from another
bounds the probe by a window the cursor never came from. `null` is a real value meaning "the window
held everything" and is threaded as such, never conflated with "not yet known".

**2. AC 30 was still ticked** at this file's Verification checklist while the accounting table
below it listed three gates with no table at all. Round 1 retracted the claim a hundred lines away
and the checkbox was never updated, which is how one overstatement survived two reviews.
**Un-ticked rather than restated** — AC 30 belongs to Phase 5.

**3. The round-1 wedge fix had no assertion.** `refreshScope`'s `try/catch/finally` fixes a real
bug (a rejecting `loadUnread` left Refresh `disabled` and the loading toast spinning, recoverable
only by reload — and that tap is now the only thing that clears the dot), but `grep` for its error
string hit only the source. Now gated by aborting `/app-reader/unread` and asserting the control
re-enables, says so, and works afterwards.

Also applied: **`gate-dot` now cleans up after itself.** Not optional once this block seeds 505
items — leaving that behind is the exact defect that took the dev database past 20,000 items on
2026-07-28 and made the browser gates fail like product defects.

#### Mutation evidence — `listWindowFloor` unit tests (7 mutants, all killed)

Each proven to typecheck before being run; a mutant that fails `tsc` dies for the wrong reason and
is not evidence.

| Mutant | What it breaks | Verdict |
|---|---|---|
| M1 | `docs.length < limit` → `<=`: a full window reads as unbound, restoring the bug | KILLED |
| M2 | `<` → `>`: an under-cap window gets a floor, hiding arrivals from every ordinary reader | KILLED |
| M3 | the under-cap early return deleted | KILLED |
| M4 | reads `docs[0]` instead of the last doc, putting the floor at the TOP of the window | KILLED |
| M5 | the empty-string guard dropped, so `publishedAt: ''` 400s the probe on every poll | KILLED |
| M6 | the undated guard dropped wholesale, passing null/empty through as a floor | KILLED |
| M7 | always returns null, so the floor is never issued | KILLED |

#### Mutation evidence — `gate-dot`'s new blocks (7 mutants, all killed)

| Mutant | Seam it breaks | Assertion that caught it | Verdict |
|---|---|---|---|
| G1 | the window clause dropped from the probe query — **the defect itself, restored** | AC 10: an arrival the river cannot show does NOT raise the dot | KILLED |
| G2 | the window clause made undated-INCLUSIVE, the way `itemAtOrAfter` deliberately is | same | KILLED |
| G3b | the floor never issued at the call site | precondition: the capped read issues a window floor | KILLED |
| G4 | the client stops SENDING the floor | AC 10: an arrival the river cannot show… | KILLED |
| G5 | the client stops TRACKING the floor from the read | AC 10: an arrival the river cannot show… | KILLED |
| G6c | reverted to the pre-fix `refreshScope` (re-enable inline, no catch) | AC 11: a failed read re-enables the Refresh control | KILLED |
| G7 | the error toast dropped, button still recovers | AC 11: and it says so | KILLED |

**G2 is the one worth keeping in mind:** reusing `itemAtOrAfter`'s undated-INCLUSIVE semantics here
would look like consistency and would reintroduce the bug. The exclusion is load-bearing, and the
two floors mean deliberately opposite things about undated items.

**Two mutants were DISCARDED as invalid rather than counted**, because a mutation pass that credits
a kill to nothing is how AC 30 got overstated in the first place:

- **G3** (`if (docs.length < limit) return null` → `return null`) made the rest of the function
  unreachable and failed `tsc`. Replaced by G3b, which mutates the call site instead.
- **G6b** (dropping `setRefreshing(false)` from the `finally`) wedged the button on SUCCESS too, so
  the gate died at an earlier block's refresh click with **zero FAIL lines** — killed, but
  attributable to no assertion. `git show eb6af22` established the faithful pre-fix shape, and G6c
  uses it: only the failure path wedges, which is what the assertions actually guard. G7 then kills
  exactly ONE of the two wedge assertions where G6c kills both, proving they are independent rather
  than redundant.

#### Verification

`gate-dot` 43 assertions / 0 failures, including the new window block and the wedge block, with
cleanup asserted. Full unit suite 341 passed. `tsc --noEmit` clean. Non-regression, all 0 failures:
`gate-probe`, `gate-cursor-clock`, `gate-cold-arrival`, `gate-refresh-read`, `gate-probe-index`
(the index is still load-bearing at 400 docs vs 0 — the new `publishedAt` clause did not cost it),
`gate-scope-persist`, `gate-mark-all`.

**Surviving advisories, recorded not fixed** (round 3 raised 12; these are the ones that outlived it):

- **A dangling `feed` relationship reopens the stuck-dot symptom.** `newItemsProbe.ts` accepts a
  bare `sub.feed` id, while `computeUnreadSummary` drops an unpopulated feed — so probe scope ⊋
  cursor scope, and an orphaned item newer than the cursor is found by every probe and can never be
  covered by a read. Nothing in `src/` deletes Feeds, so the trigger is an admin deleting one in the
  Payload admin. Same failure class as the two cursor bugs and worth closing deliberately.
- `gate-probe` leaks its `probe-other` feed/subscription and that user is stamp-LESS, so a killed
  run can poison its own negative control into a false SECURITY failure next run.
- `refresh-outcomes.deleteMany({})` in `gate-probe` is unscoped, and Phase 3 makes those rows real
  per-user product state.
- No gate asserts that `?feed=`/`?folder=` actually NARROWS the probe: all four scope assertions
  pass against an implementation ignoring both params, and `?folder=` is never exercised at all.
- `gate-cold-arrival`'s `blockedOnLoad === 0` assertion contradicts `reader.tsx`, which calls
  `void loadUnread()` unconditionally on mount; it can only hold by winning a race against
  hydration. AC 12's decisive assertion is unaffected, but this one needs settling.
- `gate-cursor-clock` still claims "both directions are asserted" while only the +10min skew runs,
  and it does not clean up after itself.
- AC 11's recorded timings (median 231ms) predate the `gate-refresh-read` fix that made run 1 a real
  measurement, and were never re-recorded.
- The Refresh toast says "Up to date" on a superseded read, where `loadUnread` returned null.

### 2026-07-29 — review round 4: 2 BLOCKING, both in round 3's own gate

An independent review of `19a0658` in the context of the full phase diff. **Round 3's
`windowFloor` fix was confirmed correct and complete on the source side** — ties at the floor,
exactly-at-cap, scoped-vs-unscoped limits, `null` handling at all four call sites, and the
documented undated case were each checked and come out right. Both blocking findings were in the
gate rather than the product, which is the first round where that has been true.

**1. `gate-dot` carried an assertion that could not fail.** `assert(true, 'AC 11: and a real read
succeeds afterwards')`, guarded by a `waitForFunction` whose predicate was **already satisfied at
click time** — the button had been re-enabled and asserted so two lines above — so it returned on
its first poll without any read having happened. The claim "genuinely usable again, not merely
un-disabled" was asserted by nothing. It now waits for a real 200 from the endpoint, checks the body
came back non-empty, and asserts the recovered read CLEARED the dot, which is what a read is for.
Fourth vacuous assertion this phase has produced, and the second one written while fixing a review
finding.

**2. Only half the fixed defect was asserted — and the untested half was the one that mattered.**
The window block covered the UNDATED arrival but not the BACKDATED one, so the floor's *existence*
was proven and its *value* never was. The review supplied the surviving mutant: replace the range
clause with `{ publishedAt: { exists: true } }` and every assertion in the block still passes
(undated still excluded, in-window arrival still raises the dot, floor still issued) while a reader
past the cap gets a dot for a backdated arrival, taps it, and loses the item exactly as before.
G1, G2, G4 and G5 all still "killed" against that mutant, so round 3's mutation table was measuring
less than it claimed. The block now seeds a third arrival at `floor − 1h` and asserts it raises no
dot, with the in-window positive control unchanged.

#### Mutation evidence — round 4's two fixes (2 mutants, both killed)

| Mutant | What it breaks | Assertion that caught it | Verdict |
|---|---|---|---|
| G8 | `publishedAt >= floor` → `publishedAt exists`: the floor's VALUE is never compared. **This is the mutant that survived round 3's entire suite.** | AC 10: an arrival the river cannot show does NOT raise the dot, undated OR backdated | KILLED |
| G9 | the gate's own `ctx.unroute` removed, so the endpoint stays blocked — recreating the exact scenario the old `assert(true)` printed `ok` through | AC 11: a real read actually completed after the failed one (`0 × 200`) | KILLED |

#### Advisories applied in the same pass

- **The derivation's dependency on Payload's fallback sort is now named and PINNED.** `-publishedAt`
  is not unique, so Payload appends `-createdAt`
  (`@payloadcms/db-mongodb/dist/queries/buildSortParam.js:87-103`, verified in `node_modules`), which
  is what makes an arrival tying the floor sort ABOVE the incumbents it ties, and the newest undated
  arrival the FIRST of its group. `disableFallbackSort` would silently reopen the whole lost-arrival
  class with every gate green. A unit test now asserts the config does not set it, and that test was
  itself proven to fail when the flag is added.
- **The "residual" in `listWindowFloor`'s docblock was understated and is corrected.** When the
  oldest in-window item is undated, EVERY dated item in scope is inside the window and the newest
  undated arrival lands at the top of the undated group, so `null` → unbounded is the *correct*
  answer there rather than a reversion to pre-existing behaviour.
- **The Postgres hazard is recorded where it matters.** `payload.config.ts` still carries a
  `vercelPostgresAdapter` fallback, and Postgres `ORDER BY … DESC` puts NULLs FIRST — undated items
  would sit at the TOP of the river, inside the window, and the probe would then wrongly exclude
  them. Pre-existing config, newly load-bearing.
- **`gate-dot`'s cleanup is now guaranteed rather than best-effort.** Every `click` and
  `waitForFunction` throws on timeout, and a top-level throw skips code written at the bottom of a
  module — so a single timeout left all 507 fixtures behind, which is the exact residue that
  degraded the whole suite on 2026-07-28. Cleanup is idempotent and runs from
  `unhandledRejection`/`uncaughtException` handlers too.
- The bootstrap's `windowFloor` comment was false for a scoped seed (the floor describes the river's
  window, not the scoped list's). Corrected in place, with the reason it is left unscoped and the
  bound on the exposure.
- Dead `floorItemIds` accumulator removed; the dot gate's assertion count in the Verification
  checklist recounted from source (48, not the 24 it claimed through three rounds).

**Still open, deliberately:** the dangling-`feed` stuck-dot path (probe scope ⊋ cursor scope when a
Feed doc is deleted with subscriptions still pointing at it). Admin-only trigger, no `src/` path
deletes a Feed, and it is the last remaining route to an unclearable dot. Nick's call whether it
closes here or in Phase 5.

### 2026-07-29 — review round 5: 1 BLOCKING, and the source came back clean

An independent review of `c077c1e`. **No product defect found in the probe-cursor machinery**,
the second round in a row. The reviewer independently re-derived the fallback-sort argument from
`node_modules` and confirmed both properties it claims, verified `pagination: false` still honours
`limit` (so `docs.length < limit` is a sound cap test), confirmed cursor/floor advance together at
every seam including superseded reads and the scoped seed, confirmed `null` reads as "unbounded"
never "unknown" at all four consumers, and confirmed every Local API call in the phase carries `req`,
`overrideAccess: false` AND an explicit `user` `where` — so the `adminOrOwner` short-circuit cannot
leak here.

**The one blocking finding: the probe's scope-narrowing branch had no assertion that could fail.**
The reviewer walked all four existing scope assertions in `gate-probe.mjs` against the mutant "delete
the narrowing branch entirely" and showed every one survives:

- the foreign-feed assertion passes because the second user's own feeds are empty at that point, so
  the fallback answers `false` either way
- its own-feed control passes because that feed IS the fallback
- both floor assertions take their cursor AFTER the below-floor insert, so they read false-then-true
  in both worlds

And **`?folder=` was sent to this endpoint by no gate at all** — the `__ungrouped__` branch had zero
coverage anywhere, while that sentinel is hardcoded independently in `newItemsProbe.ts` and
`unreadSummary.ts`. A divergence between them makes the probe's feed set differ from the list's in a
folder view, which is the same probe-scope-vs-list-scope disagreement this phase has already shipped
and fixed twice. **This was recorded as an advisory in round 3 and not acted on; round 5 was right to
raise it to blocking.**

Fixed with a block whose shape is the point: the only new arrival goes in a feed OUTSIDE the scope
being asked about, so scoped and unscoped have different answers and an implementation that ignores
the param cannot fake it. 15 assertions, covering `?feed=`, `?folder=`, and `__ungrouped__` in both
directions.

#### Mutation evidence — round 5 (2 mutants, both killed)

| Mutant | What it breaks | Assertions that caught it | Verdict |
|---|---|---|---|
| G10 | the whole narrowing branch deleted — **the mutant that survived every prior round** | 3: `?feed=` narrows, `?folder=__ungrouped__` narrows, `?folder=` narrows the other way | KILLED |
| G11 | the `__ungrouped__` sentinel inverted, so the ungrouped view selects FOLDERED feeds | 2: the `__ungrouped__` narrowing assertion and its positive control | KILLED |

G11 killing only the folder pair, where G10 kills all three, is what shows the folder assertions are
genuinely two-directional rather than passing by always answering the same way.

#### Advisories applied

- `gate-dot`'s "the recovered read cleared the dot" was **conditionally vacuous** — no precondition
  asserted the dot was UP going in, so a mutation clearing it on the FAILED read would also pass. The
  precondition is now explicit.
- The unit test's comment still called the undated-oldest case a "documented residual" that "reverts
  to pre-existing behaviour" after `c077c1e` retracted exactly that in the source. The two files now
  agree.

**Left as advisories, deliberately:** the near-redundant non-empty-body assertion (no mutation
empties it without failing the 200 check first); the `vercelPostgresAdapter` branch, which is
pre-existing config documented as wrong for this logic rather than removed; and the dangling-`feed`
stuck dot, now **confirmed reachable** — `Folders.ts:37` has a `beforeDelete` cascade and `Feeds` has
none, so an admin deleting a Feed leaves items and subscriptions behind, `newItemsProbe.ts` keeps the
bare id in scope while `computeUnreadSummary` drops it, and no read can clear the resulting dot. It
is a live AC 10 hole, not theoretical. Nick's call whether it closes here or in Phase 5.

One more advisory worth restating because it narrows a claim made in round 3: **the floor is frozen
for a whole reading session.** `mark()`/`autoMarkRead` never call `loadUnread`, so `probeWindowFloor`
does not change while the reader scrolls the backlog down. "They surface as the reader burns the
backlog down" is true only in the sense that the read which relaxes the floor is the same read that
displays the item — so an out-of-window arrival gets no dot at all rather than a delayed one. Nothing
is lost and the direction is the chosen one, but the "if and only if" framing is one-directional in
practice.

### 2026-07-29 — review round 6: 1 BLOCKING, and it was an inconsistency I introduced

An independent review of `00e07e6`. **The scope-narrowing block's central claim verified
independently** — the reviewer re-derived G10's three kills and G11's two against the source, checked
that the fixtures establish what they claim (the folder assignment is asserted from the PATCH
response; `flooredFeedId` being ungrouped is *proven* by its own positive control rather than
assumed), and confirmed no new assertion can pass via the floor, via read state, via ordering, or
through a silently-failed precondition. No product defect, third round running.

**The blocking finding: `gate-probe`'s cleanup was not crash-safe.** `c077c1e` made `gate-dot`
crash-safe for a 507-item fixture with the explicit rationale that a top-level throw in a module
skips anything written below it — and left `gate-probe`, which seeds **1,500 items, 500 item-states,
30 feeds, a user and now a folder**, on unguarded top-level statements. `00e07e6` then added a new
fixture kind into that same unguarded region. `api()`/`app()` wrap only `res.json()` in a `try`,
never the `fetch`, so one dev-server restart aborts the run with the whole fixture in the database —
and this is the fastest gate here, run a dozen times by a single mutation pass. That is the precise
mechanism of the 2026-07-28 outage recorded above.

Fixed the same way, with the handlers **armed immediately after the fixture feeds are created**
rather than at the bottom of the file, since registering them below the assertions would leave the
whole run unprotected. **Proven rather than asserted:** a throw injected at the heaviest point in the
run (right after the cost fixture's read-state assertion) fires the abort handler and leaves a delta
of **zero** across items, feeds, item-states and users.

Two long-standing advisories were folded into that cleanup while it was being rewritten, because
they are the same defect: the `probe-other` feed/subscription leak (that user is stamp-less, so a
killed run poisoned the NEXT run's negative control into a false SECURITY failure) and the unscoped
`refresh-outcomes.deleteMany({})`, now scoped to this run's users, which matters because Phase 3
makes those rows real per-user product state.

#### Advisories applied

- **The sentinel divergence is now pinned by tests.** `'__ungrouped__'` is hardcoded in FIVE places,
  not the two the block's comment named — `newItemsProbe`, `unreadSummary`, `app-items.mark-all`,
  `readerBootstrap` and `reader.tsx`, two of them under different local names — and all 14 scope
  assertions stay green if a module other than the probe drifts. Six tests now assert every consumer
  still uses the same literal and that none has invented a different spelling; both were proven to
  fail when one module is changed. **A shared exported constant is the real fix** and is deliberately
  NOT done here: it reaches `mark-all` and the reader, outside this phase, and forces a re-run of
  their gates. Left as a named follow-up rather than smuggled into a review round.
- The mirror assertion had no settled-cursor precondition where its two siblings did; added.
- **The block's teeth depend on the caller being an admin**, and that is now stated. `canReadItem`
  short-circuits on `isAdminUser`, so the narrowing branch is the only filter — move the block to a
  non-admin reader and the three negatives would pass for the wrong reason, because access control
  would independently constrain the query. This is the exact inverse of round 1's B2 lesson, where
  the double constraint is what HID a vacuous assertion.
- Header relabelled AC 6/10 (it was AC 9/10; AC 9 is the dot's appearance and has nothing to do with
  the scope params), and the block's assertion count corrected from 12 to 14 — the same recount class
  as `gate-dot`'s 24-vs-48.

`gate-probe` now carries **55** `assert()` calls. Verification: `gate-probe`, `gate-dot` and
`gate-mark-all` all 0 failures, 348 unit tests, `tsc` clean.

### 2026-07-29 — review round 7: 2 BLOCKING, and the first was a regression the round-6 fix introduced

An independent review of `7cfaed5`. No product-source defect — that commit was test-only. Both
blocking findings were about the crash-safe cleanup added in it.

**1. The `cleanup()` wrapper made the gate QUIETER than the unguarded version it replaced.** Every
path sat inside one `try` whose `catch` only wrote to stderr, leaving `failures` untouched — so
`process.exit(failures === 0 ? 0 : 1)` returned **success**. Before the rewrite, a cleanup throw
rejected the module and exited non-zero, loudly. And because `assert(leftover === 0)` is the last
statement inside that `try`, an earlier throw skips the one assertion that would have caught the
residue. Net effect: a cleanup failure left 1,500 items, 30 feeds, 500 item-states and the cost user
in the database **while printing `0 failure(s)`** — the 2026-07-28 residue condition, reported as a
pass. The first statement in the `try` is `new ObjectId(folderIdForCleanup)`, built from an API
response string, which is the most throw-prone line in the block.

Fixed in **both** gates (`gate-dot` carried the identical shape from `c077c1e`): the catch now counts
a failure. **Proven rather than asserted** — injecting a non-hex id into `folderIdForCleanup` yields
`FAIL: cleanup threw…` and `exit=1`, where the same injection previously yielded `0 failure(s)` and
`exit=0`. That run deliberately left its fixture behind, and purging it reclaimed exactly 1,507 items,
33 feeds, 1 user and 1 folder — the finding demonstrated end to end.

**2. The sentinel pin graded COMMENT text, so for `app-items.mark-all.ts` it could not fail.** That
module mentions `'__ungrouped__'` in a header comment as well as in its comparison, so
`expect(src).toContain(…)` was satisfied by the comment. Renaming the real comparison to `'ungrouped'`
left both new tests green — the second test's `/'(__[a-z_]*__)'/` regex requires the `__x__` shape, so
a bare-word rename produced no match either. The pin was vacuous for exactly the module whose drift is
hardest to notice. **`gate-probe.mjs` had already recorded this precise lesson 200 lines from where I
was working** ("a scan over source text grades the comments, which is not what 'the query shape'
means"), and I did not apply it.

Fixed by stripping comments before scanning, with the same `[^:]` guard that keeps `https://` from
reading as a line comment. Proven: renaming mark-all's code literal while leaving its comment intact
now fails the pin, where before it passed.

#### Advisories applied

- **The mid-run `refresh-outcomes.deleteMany({})` calls were still unscoped, twice.** Round 6 scoped
  only the cleanup copy while claiming the fix generally. Both are now scoped to the caller, which
  satisfies their preconditions identically.
- **Cleanup did not delete the one `refresh-outcomes` row the run actually inserts.** It belongs to
  stamp-less `matrix-admin`, so the stamp regex missed it, and a crash mid-block left a stale
  `all-throttled` outcome on the account every gate authenticates as — which `readOutcome` then
  surfaces on every later probe. Note the round-6 crash proof covered items, feeds, item-states and
  users, **not** `refresh-outcomes` and not `folders`.
- **A fixture existed before the handlers were armed.** The two feeds were created above the
  registration, so a throwing second `mk()` leaked a feed with no cleanup path in that run or any
  later one (later runs use a new stamp). The feeds are now declared `let` above the handlers and
  assigned below, and the early-exit path calls `cleanup()`.
- `bail` was unprotected against its own `mongo.close()` rejecting, which would re-enter through
  `unhandledRejection` with `cleanedUp` already true — skipping cleanup and never reaching the exit.
  The exit is now in a `finally`, in both gates.
- Scope-block assertion count corrected 14 → **15**: the mirror precondition added in the very commit
  that changed 12 → 14 was itself the fifteenth. Third recount this phase.

Verification: `gate-probe` and `gate-dot` both 0 failures, 348 unit tests, `tsc` clean.

### 2026-07-29 — review round 8: 1 BLOCKING, and the review called the loop

An independent review of `8b1b9e4`. **Fifth consecutive round with no product defect.** Every claim in
that commit was verified as holding, several empirically rather than by reading: the comment-stripping
regexes were run against all five real consumer files (the sentinel survives in code in all five, and
`app-items.mark-all.ts` goes 2 → 1 occurrences, losing only its header-comment copy), block-comment
delimiters were confirmed balanced in each, and none of the five contains `//` or `/*` inside a string,
template or regex literal — so neither regex can over-strip and produce a false pass.

**The blocking finding: the per-run feed cleanup was gated on `feedId && flooredFeedId`, so the
conjunction skipped BOTH deletes when only ONE feed had been created** — exactly the partial-fixture
case round 7 moved the handlers up to catch. The first `mk()` succeeds, the second returns no id on a
`canonicalUrl` collision or throws mid-`fetch`, and `probe-feed-<stamp>` plus its subscription survive
with no collector: `otherFeeds` matches `^probe-other-<stamp>$`, the cost sweep matches
`^probe-cost-<stamp>-`, and every later run uses a new stamp. Arming the handlers earlier was necessary
and not sufficient. Now a per-id filter.

#### Advisories applied

- **The residue self-check counted only ITEMS** before asserting "this run's fixtures are gone" — so in
  the scenario above it passes while a feed and a subscription remain. The one assertion meant to catch
  residue was blind to the residue class the fix is about. Both gates now count feeds, subscriptions,
  folders and the reader user too.
- `gate-dot`'s `if (!feedId) return` abandoned an already-created OTP reader when the feed create
  failed; that branch now tears the reader down.
- `${failures + 1}` double-counted on the bail path when `cleanup()` had already incremented.
- **Model/assistant names stripped from this file (14 of them) and from the untracked OPML spec.**
  Committed plan docs reach GitHub and the standing convention is no self-reference in anything that
  does. They were introduced by the review-log entries added during these rounds; the OPML doc was
  fixed before it could land in history. Pre-existing mentions in ~19 older `docs/` files (largely
  "Claude Design" design provenance) are a separate repo-wide decision and were not touched.

**Recorded and NOT fixed, deliberately:** `gate-dot` still creates its reader, feed, subscription and
seed item before its handlers are armed, and its fixture early-exit closes without calling `cleanup()`.
Every one of those paths exits non-zero, so it is loud residue rather than residue-reported-as-a-pass —
which is why the review left it advisory, and why reordering that file now would be more churn on the
harness rather than progress on the deliverable.

#### On stopping

**The review's own recommendation: apply the blocking fix, re-run the two gates, and close the phase
rather than commissioning round 9.** Its reasoning matches the record — rounds 4-8 produced zero
product defects, and rounds 6, 7 and 8 each found a defect in the *previous* round's fix to the same
~80 lines of cleanup and bail code. That is a loop feeding on itself rather than converging on the
deliverable, and another round on this surface would most likely find the next imperfection in the same
block.

Worth keeping as the general lesson: **the loop converged on the product at round 3, then began
reviewing its own test harness.** The three product defects were worth every round that found them; the
harness churn after round 5 was diminishing, and the signal that it had turned was reviews finding
faults in the previous review's fix rather than in the code under test.

## Review log

- 2026-07-27 — updated against spec rounds 5-7. Step 1 gains AC 6's conditional kick-outcome slot
  (built here so Phase 3 does not have to reopen this endpoint's contract) with an exact-shape
  assertion. Step 3 gains AC 8's 3s/90s post-kick acceleration, its bounded window, the
  full-90s-regardless-of-outcome rule, and the requirement that the steady-cadence measurement
  window contain no kick. The acceleration is built here as a callable and gated by direct
  invocation, so AC 8 stays provable inside its owning phase; Phase 3 only pulls the trigger.

- 2026-07-27 — changes requested — 3 blocking / 4 advisory (just-in-time review, independent
  subagent). All three blocking findings were real; all are applied, two of them by a
  decision from Nick rather than an edit.
  **B1 — the outcome could never have shown a terminal state.** Step 1 said the kick outcome is
  "read from the job row", but `deleteJobOnComplete` defaults true, so the row is gone the instant
  the job finishes — the probe would have surfaced `pending` and nothing else. Phase 1 had already
  proven this empirically (a successful cycle left zero `payload-jobs` rows) and the review caught
  that this phase was baking the disproved assumption into an endpoint contract it was
  deliberately locking down for Phase 3. **One correction to the review:** its suggested fix, a
  per-task `deleteJobOnComplete: false`, is not possible — the flag is read from `jobsConfig`
  (`runJobs/index.js:393`) and appears on neither `TaskConfig` nor `WorkflowConfig`, so it is
  global, and disabling it would persist ~96 `pollFeeds` rows a day forever. **Nick's call: a
  small per-user outcome record**, written by the job, read by the probe. Mechanism change only;
  AC 19's contract is untouched, so the spec is not reopened.
  **B2 — Step 5 deferred design question 5 instead of answering it**, which the spec says makes a
  phase not ready, and it was stale besides: PR #19 (`01413c9`) had already landed
  `{feed, publishedAt}` (`Items.ts:96`) AND its assertion (`check-indexes.mjs:61`) the same day,
  while also dropping the redundant single-field `items.feed` index. Step 5 now states the answer
  — `{feed, createdAt}`, because the probe's selective term is the cursor clause — explains why
  the existing compound does not serve it, keeps the `seededFrom` floor as a deliberate residual
  filter with the cost argument PR #19 itself used, and requires `explain()` on the real query
  with a stated fallback that changes the index rather than weakening the assertion.
  **B3 — the acceleration had no re-entrancy rule and its gate could not have found that.** A
  single-trigger test passes identically whether a repeat tap extends, resets or is ignored.
  **Nick's call: a repeat trigger extends from the new tap**, so a second Refresh gets the same
  5-second outcome budget as the first. The bound is restated precisely (90s from the LAST
  trigger; the invariant protects against a lost kick, not against an engaged user), and the gate
  now fires a second trigger at ~45s and asserts fast polling runs to ≈135s.
  **Advisories, all applied:** the acceleration is now a named no-arg export from the polling
  module, so Phase 3 inherits a contract rather than reverse-engineering one; the polling gate is
  named (`gate-probe-poll.mjs`) and split from `gate-probe.mjs` so a 12-minute timing run is not a
  prerequisite for every response-shape assertion; and two accepted-risk behaviours are stated
  rather than left to be re-diagnosed later — the cursor is conservative against the list read's
  `publishedAt` cap (fails toward a redundant dot, never a missed one), and a reveal-triggered
  probe can race a just-committed list read.
- 2026-07-27 — **APPROVED.** All findings from the round above are applied. Ready for
  `/eng:implement-plan`.
- 2026-07-28 — review-code round 1 — changes requested — 5 blocking / 8 advisory (independent).
  All five real; B1 was a live product defect (the dot stuck ON permanently). Applied in `eb6af22`.
- 2026-07-29 — review-code round 2 — changes requested — 3 blocking / advisories (independent).
  The round-1 cursor fix had introduced an arrival-losing reorder. Applied in `9fba594`.
- 2026-07-29 — review-code round 3 — changes requested — 3 blocking / 12 advisory (independent,
  no authoring context). All three real. B1: the cursor advanced past arrivals the list never
  returned (backdated and undated items past the 500 cap) — the second lost-arrival defect in the
  same derivation, and one round 2 had SEEN and filed as a stale-comment advisory. Fixed by scoping
  the probe to the list's window (`listWindowFloor`), chosen over two alternatives on UX grounds with
  Nick. B2: AC 30 still ticked in the Verification checklist — un-ticked, AC 30 belongs to Phase 5.
  B3: the wedge fix had no assertion — now gated by aborting the list endpoint. 14 mutants recorded
  across two tables, all killed, with 2 more discarded as invalid rather than counted.
- 2026-07-29 — review-code round 4 — changes requested — 2 blocking / 7 advisory (independent).
  Round 3's source fix confirmed correct and complete; **both blocking findings were in its GATE** —
  the first round where no product defect was found. One assertion could not fail (`assert(true)`
  behind an already-satisfied predicate), and the window block asserted only the undated half of the
  defect, so the floor's value was never compared — the review named a mutant that survived the whole
  suite. Both fixed and mutation-proven (G8, G9). Advisories applied in the same pass: the fallback
  sort dependency named and pinned by a test proven to fail when broken, the docblock's understated
  residual corrected, the Postgres NULLS-first hazard recorded, and the gate's cleanup made
  crash-safe.
- 2026-07-29 — review-code round 5 — changes requested — 1 blocking / 7 advisory (independent).
  **Source clean for the second round running** — no product defect; the fallback-sort argument,
  `pagination: false` honouring `limit`, cursor/floor pairing at every seam, `null` handling at all
  four consumers, and access control were each independently re-derived and confirmed. The one
  blocking finding was that the probe's scope-narrowing branch had no assertion that could fail (all
  four existing ones survive deleting the branch) and `?folder=` had zero coverage in any gate —
  raised from a round-3 advisory that was recorded and not acted on. Fixed with 12 assertions putting
  the only arrival outside the scope under test; G10 and G11 both killed.
- 2026-07-29 — review-code round 6 — changes requested — 1 blocking / 5 advisory (independent).
  **Source clean for the third round running**; the scope block's kills were re-derived and confirmed
  independently. The blocking finding was an inconsistency introduced two commits earlier:
  `gate-dot` was made crash-safe while `gate-probe`, seeding three times as much, was left on
  unguarded top-level cleanup. Fixed with the handlers armed before any assertion can throw, and
  proven by injecting a throw at the heaviest point in the run — zero residue across items, feeds,
  item-states and users. The `probe-other` leak and the unscoped `refresh-outcomes` delete, both
  advisories since round 3, were folded into the same rewrite. The `'__ungrouped__'` sentinel is now
  pinned across all five modules that hardcode it, each pin proven to fail on a drift.
- 2026-07-29 — review-code round 7 — changes requested — 2 blocking / 5 advisory (independent).
  **No product-source defect for the fourth round running**; the commit under review was test-only.
  Both blocking findings were regressions in the round-6 cleanup rewrite: it swallowed its own failure
  without counting one, so a cleanup crash left the whole fixture behind while printing `0 failure(s)`
  and exiting 0 — strictly quieter than the unguarded code it replaced; and the sentinel pin graded
  comment text, so it could not fail for `app-items.mark-all.ts`, the module whose drift is hardest to
  spot. Both fixed in both gates and proven by injection. Four advisories folded in, including two
  `refresh-outcomes` deletes round 6 claimed to have scoped and did not, and a fixture created before
  the handlers were armed. **Not yet clean: round 8 pending.**
