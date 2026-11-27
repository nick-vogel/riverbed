---
title: Phase 7 (spec Phase F) — the failing feed wears the mark
status: approved
spec: ../../specs/riverbed-background-poll-refresh.md
asana: 1217086121513603
phase: 7
created: 2026-08-01
updated: 2026-08-01
---

# Phase 7 (spec Phase F) — the failing feed wears the mark

> **⚠ PARTLY SUPERSEDED 2026-08-02 by the spec's second-walkthrough amendment. Read this before
> acting on anything below.** Nick saw phase 7 running and gave two verdicts: the mark is right
> ("the warning icon is good"), the button is the wrong place for the message ("we could do a
> warning toast instead"), and the mark should also persist to the feed page. The spec was amended
> and re-approved after four review rounds (12/6/5/9 blocking, all applied).
>
> - **Step 1 is superseded, not extended.** `KICK_STATUS_VISIBLE_MS` drives the button's label, and
>   all six `gate-kick-failure` cases key on `visibleLabel()`. The transience BAND survives, moved
>   to the toast, and so do that step's findings — the tap-outranks-the-timer rule, case 6's
>   overlap staging, and the sample-margin discipline. The implementation does not.
> - **Step 2 stands as shipped.** The threshold module, the summary field, the tests.
> - **Step 3 is EXTENDED**, not superseded: a third render surface (the main pane while that feed
>   is the scope), which also falsifies two of its own comments — `FailingMark.tsx`'s "ONE
>   COMPONENT, TWO SURFACES" and `globals.css`'s token note scoped to "the row's only two
>   backgrounds".
> - **Step 4's survivor run is void for the gates the amendment reds or makes vacuous.**
> - **Step 5 must NOT be run as written.** Its item 5 hands Nick "its failure renders on the
>   toolbar label behind the open mobile sidebar" as a known gap — the gap the toast CLOSES. The
>   `--mark` output in `walkthrough-phase6.mjs` also tells him to check exactly two surfaces.
>
> The amendment's work is **phase 8**, and the design checkpoint for its new UI was explicitly
> WAIVED by Nick, so the attended walkthrough is its visual gate.
> *(Reconciliation written outside `/eng:review-code`, and marked as such: it implies no review
> verdict. Phase 7's own commits were reviewed by nothing yet — `/eng:review-code` has not run.)*

**Numbering note:** the spec letters its phases; the folder numbers its files. This is the spec's
**Phase F** and the folder's **phase 7** (Phase E → phase 6, same split).

From Nick's Phase E walkthrough, on mobile, watching "Could not reach some feeds" hold the button:
*"I'd rather [it] be temporary instead of taking over the button forever. That should be a warning
icon next to the dead feed, no?"* and, on shipping as built: *"it looks broken as it is, so we
should not ship it like this."* This phase is both halves of the answer, and **they ship together
by spec-level rule**: the button's failure message becomes transient again (AC 34 as amended), and
the durable signal moves to the feed row (AC 38). Either alone is dishonest — a transient message
with no mark leaves failures effectively unsignaled; the mark alone leaves the broken-looking
button Nick rejected.

Read AC 34's amended clauses, AC 38 in full, and the spec's 2026-08-01 Review log entries (rounds
13-15, blocking counts 5/2/0) before writing code. Two corrected-in-review facts to hold onto:
**the mark's timescales are hours, not minutes** (appears ~3h after last success; a recovered feed
wears it 4-24h — accepted, stated, and Nick's veto point is this phase's walkthrough), and **the
mark keys on `consecutiveFailures` ALONE** (`lastStatus` is written by both fetch paths and would
re-import the rejected kick-written health signal).

## AC ledger

- **Closes:** AC 38.
- **Re-closes:** AC 34's amended clauses (bounded transience, floor 2s / ceiling 10s, tap
  outranks the timer). Phase 6 closed AC 34 under the persistence text; the walkthrough rejection
  voided the rendering half of that closure. Phase 6's read-axis work ("Nothing new",
  discriminated on arrivals) was **approved at the same walkthrough** and is not re-opened.
- **Lifts the DO-NOT-MERGE** recorded in phase 6's plan and the handoff, once this phase's
  attended pass approves.
- **Open after this phase:** AC 27, 30, 31 — phase 5's, whose remaining steps run AFTER this
  phase per the cross-phase note below.

## Cross-phase ordering (inherited from phase 6, still binding)

1. **Phase 5's attended walkthrough runs after this phase** — it would otherwise walk behaviour
   this phase changes.
2. **Phase 5's AC 27 regression run happens after this phase** — this phase knowingly touches
   `gate-kick-failure` and `gate-mark-all` again; the green run that closes AC 27 is the one
   taken when the gate set stops moving.
3. Phase 5's Step 3 mutation table remains independent and may proceed in parallel.

## Design questions this plan resolves

1. **Which response carries the mark? (spec design question 6)** — **extend `computeUnreadSummary`.**
   The summary already iterates the user's feed docs with `consecutiveFailures` in hand
   (`unreadSummary.ts`, the `SummaryFeed` type at `:15-28`), so the marginal cost is a boolean per
   feed; a separate endpoint would re-open the flash-in-after-mount defect class AC 24 closed for
   dots. The summary computes and ships **`failing: boolean`** (never the raw counter — the
   client must not re-derive the threshold from data, or two derivations drift).

   **Stated tradeoff (review round 16): the mark rides `folders`, so it refreshes like
   `unreadCount`, not like the dot.** `loadUnread()` only calls `setFolders` when `j.folders` is
   present (`reader.tsx:836-839`) — that is, on unscoped reads. A parked scoped read leaves the
   sidebar mark stale until the next unscoped read or reload. The dot deliberately escaped this by
   shipping as a separate `dottedFeedIds` array on EVERY read, and `reader.tsx:181-185` documents
   why. **The mark does not follow the dot, on purpose:** the dot's verdict is minutes-fresh and
   its staleness was user-visible within one session; the mark's own timescale is hours (~3h to
   appear, 4-24h to clear), so a mid-session lag is below its own resolution. AC 38 promises SSR
   first paint, not live mid-session update. This is a decision, not an oversight — if the
   walkthrough disagrees, the fix is to promote `failing` to a per-read array like the dot's, and
   that is a spec follow-up, not an absorbed edit.
2. **Where does the threshold live?** — **one exported constant, two consumers.**
   `FEED_FAILING_THRESHOLD = 2` in a small shared module (importable by server code AND the
   client bundle — it is a number, not a secret). `computeUnreadSummary` uses it server-side for
   the sidebar's `failing`; `ManageFeedsPanel` uses it client-side against the
   `consecutiveFailures` its existing `depth=2` fetch already delivers (spec AC 38's per-surface
   delivery rule — the panel is client-fetched by construction and needs no new plumbing). Two
   derivation sites, one source of the number, stated so review-plan judges it deliberately.
3. **The mark's treatment (spec Open question; Nick's veto at this phase's walkthrough)** —
   **proposal:** lucide `TriangleAlert`, sized with the row's existing iconography, in the warning
   hue family — NOT ember, which the design brief reserves for the bed and the save action, and
   which already means "new items" via the dot; a warning must not read as a third variety of
   activity. Placement: trailing edge of the row, before the unread count. Accessible name via an
   `sr-only` suffix on the row ("— cannot be reached"), the icon itself `aria-hidden`.

   **The token is settled before implementation, not discovered during it (review round 16,
   measured).** Plain `--warning` CANNOT be the light-theme value: `#c98a2b`
   (`src/globals.css:194`) scores **2.63:1** against `--sidebar` `#eef3f6` and **2.41:1** against
   `--sidebar-accent` `#e1eaef` — the row's only two backgrounds (`src/components/ui/sidebar.tsx`,
   `SidebarMenuSubButton`). Both fail this step's own 3:1 gate, in the theme that paints first.
   Dark theme's `#e0a94a` passes (9.07:1 / 7.35:1). So: **add a `--warning-strong` twin**, mirroring
   the existing `--ember`/`--ember-strong` split (`globals.css:196-206`), starting at **`#8a5a10`**
   (5.29:1 / 4.85:1 measured, same hue family, comfortably clear of 3:1 with room for a nudge);
   dark theme's `--warning-strong` may alias `--warning`, which already passes. The icon uses
   `--warning-strong` in both themes so one class serves both. The gate still ASSERTS the computed
   ratios — the starting value is a head start, not a substitute for measuring.

   **Hover:** the row's unread count carries `transition-opacity group-hover/feed:opacity-0`
   (`reader.tsx:3057-3059`) so the absolutely-positioned kebab can take its space. The mark
   **fades with the count**, same class, same timing — a warning that stays lit while its
   neighbours fade would read as a hover affordance, and holding it would collide with the kebab.
   The mark's meaning is carried by the row's accessible name regardless, which is not
   hover-dependent.
4. **The transience constant** — reintroduce the bounded auto-revert as
   `KICK_STATUS_VISIBLE_MS = 4_000` with a fresh comment (the old one was deleted with the
   effect in phase 6; its rationale inverted twice, so the new comment states the CURRENT rule:
   floor 2s / ceiling 10s are the contract, 4s is the default, the tap outranks the timer).

   **The effect does NOT restore the old `refreshing` guard (review round 16).** The pre-phase-6
   effect guarded on `awaitingKick || refreshing || !kickStatus`; `awaitingKick` no longer exists,
   and `refreshing` must not come back, because it can breach the ceiling the amendment just
   bought. AC 34's own overlap case (spec `:596-605`) has a 3s acceleration tick delivering the
   FIRST kick's `failed` while the SECOND kick's read is still in flight — so `refreshing` is
   `true` at the moment the failure text appears, and a guard on it defers the countdown past 10s
   from appearance. **The countdown belongs to the message, not to the spinner:** the effect
   depends on `kickStatus` alone, the timer starts when the text appears, and the ceiling is
   therefore honoured by construction in every path. Nothing is lost — the two ways a stale
   message could survive a new action are both already closed upstream, by
   `clearKickStatusForTap` at the tap's first synchronous step and by `kickRefresh`'s own clear.

## Steps

Each step ends in ONE verifiable output that gates the next.

### Step 1 — The transience timer returns  → AC 34 (amended), render half

Reintroduce the bounded auto-revert (design decision 4): `kickStatus` set by a failure clears
itself after `KICK_STATUS_VISIBLE_MS`; the tap-start clear (`clearKickStatusForTap`) and
`kickRefresh`'s own clear stay exactly where phase 6 put them. `ok`/`all-throttled` still set
nothing, so the timer's only customer is failure text.

Re-grep every `setKickStatus` call site first (six at phase 6's close; the standing rule: never
trust pinned numbers) and confirm no path sets a non-failure value the timer would now hide.

**Gate:** `gate-kick-failure` rebuilt for the amended contract and green:
- the two persistence cases become the **floor-and-ceiling pair** — failure text still visible at
  +2s, label back to `Refresh` by +10s, wall clock, never importing the constant;
- **case 3 re-sequenced** — its tap moves up behind the failure detection so the sample lands
  inside the window (the spec names its old position, behind a 6s sleep, as vacuous against the
  4s default);
- **case 5 gains a stated margin** — assert the sample offset it relies on (~0.9-1.5s after
  appearance) stays inside the floor by construction, not by luck;
- **the ceiling is measured from APPEARANCE, not from the tap** (design decision 4) — and one
  ceiling case stages the overlap: hold the read open (the `page.route` hold case 3 already
  uses) so `refreshing` is still `true` when the failure text appears, then assert the label is
  back to `Refresh` within 10s **of appearance**;
- **mutants executed and shown to fail, per AC 30:** (a) "make the failure permanent again" reds
  the ceiling; (b) "clear it in under a second" reds the floor; (c) mutant (4) — clear later
  than the tap's first synchronous step — re-run at BOTH controls with the tap-and-sample inside
  the window, per the spec's sequencing constraint; (d) **re-add the `refreshing` guard to the
  effect** — must red the overlap ceiling case above. If (d) survives, that case is not staging
  the overlap and the case is wrong, not the mutant.

### Step 2 — The sidebar payload carries `failing`  → AC 38, delivery half

Design decisions 1-2: the shared `FEED_FAILING_THRESHOLD` module; `SummaryFeed` gains
`failing: boolean`, computed server-side from the feed docs the summary already holds — **no new
query, no per-feed fan-out**, and the probe path is untouched (AC 6's query-shape assertion must
still hold). SSR bootstrap carries it like counts and dots.

**Gate:** unit tests on the threshold boundary (1 → false, 2 → true, reset-to-0 → false), each
mutation-proven off-by-one in both directions; `pnpm test` green; `gate-probe`'s query-shape
assertion re-run green (proves the probe inherited nothing).

### Step 3 — The mark renders on both surfaces  → AC 38, render half

Design decision 3's treatment, on (a) the sidebar feed row wherever it is visible, from the
SSR-seeded `failing`; (b) Manage feeds, always, derived client-side from
`consecutiveFailures >= FEED_FAILING_THRESHOLD` on the feed docs the panel already fetches. The
row composes mark + count + dot without displacement; **no folder rollup** (spec: a mark on a
closed folder reads as the folder being broken; Manage feeds is the canonical complete surface).

**Gate:** new `gate-feed-health.mjs`, green, covering:
- seeding `consecutiveFailures` 0 / 1 / 2 via the admin API → no mark, no mark, mark — in the
  sidebar AND Manage feeds; **threshold mutants off-by-one in both directions, executed**;
- **the clear is a real poll**: point the seeded feed at a serving local fixture
  (`ALLOW_LOOPBACK_FETCH=1`), **backdate `nextDueAt`** (the cycle selects `nextDueAt <= now` —
  without the backdate the `/run` hit is a silent no-op, per the spec), clear the feed's
  `feedFetchClaims` row, hit `GET /api/payload-jobs/run` with the `CRON_SECRET` bearer, assert
  the mark clears on both surfaces;
- a marked feed drained to **zero unread** shows no sidebar row and DOES show the mark in Manage
  feeds;
- the mark is present in the **SSR first paint** with zero client data requests before it
  (sidebar surface only, per the per-surface rule);
- a folder containing a marked feed shows **no folder-level mark**;
- accessibility: the row's accessible name carries the mark's meaning alongside the title, the
  icon is `aria-hidden`, computed contrast ≥3:1 against both `--sidebar` tokens in both themes,
  axe clean on a sidebar containing a marked row;
- composition: a row with unread items, a live dot AND the mark renders all three.

### Step 4 — Gate hygiene and the survivor set  → feeds AC 27's eventual re-run

Fix `gate-mark-all.mjs:160-167`'s comment (the transience race is back — its second flip; say
so). Re-run, without modifying: `gate-mark-all` (its `clearedDuringTap` and identity checks are
spec-predicted survivors — **verify by running, never by the paragraph**), `gate-kick-quiet`,
`gate-read-answers`, `gate-kick-outcome-latency` (appearance-only, unaffected by transience).
Re-grep the `refresh-scope` tap set and run anything new.

**Gate:** every named gate green with exit codes recorded; the re-grep output in the Execution
log; `pnpm typecheck` and `pnpm test` green.

### Step 5 — The Phase F attended pass  → AC 38's human gate *(needs Nick, desktop AND iPhone)*

**Client dependency: Nick.** This phase exists because of a walkthrough; its own changes get one.
Use the spec's stated levers (produce: seed the counter on the walkthrough fixture's dead feed;
clear: serving fixture + `nextDueAt` backdate + claims clear + `/run`). Extend
`scripts/walkthrough-phase6.mjs` with a `--mark` / `--heal` pair wrapping those levers so the
pass is two commands, not a runbook.

Put in front of him:
1. The transient button: failure appears, readable, gone on its own — does it now read as a
   message rather than a broken button?
2. The mark on the dead feed's row — noticeable, and clearly *warning* rather than activity?
3. The same mark in Manage feeds, including on a zero-unread feed.
4. **The timescales, named out loud:** appears ~3h after a feed dies; a recovered feed wears it
   4-24h. His veto point — if it grates, the recorded fallback is the out-of-scope retry
   affordance, not a kick-written field.
5. The two carried known-gaps, handed as expected: the per-feed Refresh stays silent on success,
   and its failure renders on the toolbar label behind the open mobile sidebar.

**Gate:** walkthrough notes in the Execution log; any veto becomes a spec follow-up rather than
an absorbed edit. On approval, the DO-NOT-MERGE lifts.

## Traceability

| Spec AC (clause) | Proven by |
|---|---|
| AC 34 (amended) — failure visible ≥2s, gone by 10s | Step 1 gate (floor/ceiling, wall clock) |
| AC 34 (amended) — tap outranks the timer, both controls | Step 1 gate (mutant 4 re-run inside the window) |
| AC 38 — threshold 2, poller-owned, `consecutiveFailures` alone | Step 2 unit tests + Step 3 seeding cases |
| AC 38 — mark on both surfaces; zero-unread case | Step 3 gate |
| AC 38 — clear via successful scheduled poll | Step 3 gate (backdated real poll) |
| AC 38 — SSR first paint (sidebar); no flash-in | Step 3 gate |
| AC 38 — no folder rollup | Step 3 gate |
| AC 38 — a11y (name, contrast both themes, axe) | Step 3 gate |
| AC 38 — attended pass | Step 5 |
| AC 30 — new assertions mutation-proven | Steps 1-3 mutant tables |

## Risks

| Risk | Fallback |
|---|---|
| ~~`--warning` fails 3:1 against a sidebar token in one theme~~ **Settled in review, not a risk:** it demonstrably fails against BOTH light-theme tokens (2.63:1 / 2.41:1, measured). | Design decision 3 now specifies `--warning-strong` at `#8a5a10` up front. Residual risk only if the measured value drifts; the gate asserts computed ratios either way, and the response stays "darken within the hue family", never a hue swap. |
| `#8a5a10` reads as brown rather than warning at icon size | Nudge lightness up while holding ≥3:1 (there is ~2 points of headroom above the floor); the decision is the hue family, not the exact hex. Nick's walkthrough sees the final value. |
| The summary's `failing` tempts a client-side re-derivation somewhere | The threshold constant is exported for exactly two named consumers (the summary, the panel). The plan names them so a third import is a review-code finding, not a style call. |
| Step 3's real-poll clear flakes on the 60s claim TTL | The gate clears the feed's claim row explicitly before `/run`, as the spec's lever states; a `throttled` result is the lever misfiring, not the mark. |
| Case 5's margin cannot be guaranteed inside 2s on a slow run | Slow the held request further (the gate controls it); the margin is against the floor, which is contract-guaranteed. |
| The walkthrough vetoes the 3h/24h timescales | Recorded fallback: the retry affordance as its own spec item; the threshold value itself can drop to 1 with one constant change if Nick prefers flappier-but-sooner. |

## Verification

- [ ] `pnpm typecheck` exit 0; `pnpm test` green, new threshold tests included
- [ ] `gate-kick-failure` green in its floor/ceiling form; all four Step 1 mutants red, including
      (d) the re-added `refreshing` guard against the overlap ceiling case
- [ ] `gate-feed-health` green end to end, including the backdated real-poll clear
- [ ] Threshold mutants red in both directions
- [ ] Survivor gates re-run green (`gate-mark-all`, `gate-kick-quiet`, `gate-read-answers`,
      `gate-kick-outcome-latency`)
- [ ] `gate-mark-all` comment flipped; no comment anywhere claims the transience race "is gone"
- [ ] Step 5 walkthrough notes recorded; DO-NOT-MERGE lifted or veto logged
- [ ] `docs/HANDOFF.md` updated by `/eng:review-code`

## Execution log

### 2026-08-01 — Step 1: the transience timer returns ✅

`KICK_STATUS_VISIBLE_MS = 4_000` reintroduced at `reader.tsx:170-192` with a comment stating the
CURRENT rule (the band is the contract, 4s is the default inside it, a tap outranks the timer). The
effect is at `reader.tsx:592-596`, keyed on `kickStatus` alone. Re-grepped the call sites first:
six, unchanged from phase 6's close, and none sets a non-failure value the timer could hide —
`'Could not reach some feeds'` (:558), `'Could not start a refresh'` (:1136, :1146), and three
clears.

**An environment defect surfaced first, and it invalidated a whole gate run.** The dev server was
serving a STALE module: the first run failed all three ceiling assertions, and the bundle at
`/src/app/_frontend/reader.tsx?tsr-split=component` carried `KICK_WAIT_CEILING_MS` but not
`KICK_STATUS_VISIBLE_MS`. Vite's watcher does not fire in this checkout — verified directly, a
`touch` on the file produces no invalidation line in the dev log. **A source edit only reaches the
bundle via a dev-server restart**, so every run below (green and mutant alike) is preceded by a
restart AND by fetching the bundle to confirm the change is actually being served. Without that
check the mutation table would have been four runs of the same unchanged build.

**Gate: `gate-kick-failure` rebuilt and green.**

```
ok: FLOOR: the failure is still readable 2000ms after it appeared
ok: CEILING: the failure reverts to the affordance within 10000ms of appearing (got "Refresh")
   (visible for ~4093ms — band is 2000-10000ms)
ok: CEILING: it reverts to "Refresh", not to some third state
ok: case 3: the sample landed 661ms after appearance, inside the 2000ms floor
ok: the next tap clears the standing failure at its FIRST step, not after its read
ok: FLOOR/CEILING: the enqueue failure obeys the same band (reverted, got "Refresh")
ok: case 5: the sample landed 936ms after appearance, inside the 2000ms floor
ok: case 5: the PER-FEED tap also clears the standing failure at its FIRST step
ok: case 6: the read is in flight (the button is disabled) before the failure is delivered
ok: case 6: `refreshing` was still true when the failure appeared
ok: case 6: the CEILING holds mid-read — reverted within 10000ms of appearing
ok: case 6: it cleared while the read was STILL in flight (refreshing=true, holdReleased=false)
   (mid-read visible for ~3960ms)

gate-kick-failure: PASS
```

What changed in the gate, against the plan's three requirements:

- **The persistence pair became a floor/ceiling pair**, both measured from APPEARANCE by wall clock,
  never importing the app's constant. The ceiling POLLS rather than sleeps, so the log records the
  real duration (~4.1s) instead of only that it was under the bound.
- **Case 3 was re-sequenced** and now establishes its own fresh failure instead of inheriting one
  from a 6s sleep. The old position was genuinely vacuous once the message self-clears at 4s: there
  would be nothing on the button to clear, so both builds would look identical at the sample.
- **Cases 3 and 5 assert their margin** rather than assuming it — `marginMs < FLOOR_MS`, measured
  from appearance, so an absent failure at the sample can only mean the TAP cleared it. Measured at
  661ms and 936ms, both comfortably inside the floor. (Case 5 is the tighter one: it pays for a
  kebab-menu click between appearance and sample.)
- **Case 6 is new** — the overlap, which is the only case that can catch a re-added `refreshing`
  guard. It is staged deterministically rather than by luck: the probe is fulfilled `503` (which
  `useNewItemsProbe` treats as "skip this tick", `useNewItemsProbe.ts:191`) so the job reaches
  `failed` in Mongo with the client blind to it; then the read is held open 25s, the tap is made,
  and only then is the probe released, so delivery necessarily lands mid-read. The discriminator is
  the button's own `disabled` at the moment the label reverts.

**Mutation table — four mutants, each applied to a restarted server, each confirmed SERVED before
the run, and each shown to fail. Restored by file copy (`shasum` matched), never `git checkout`.**

| # | Mutant | Verified served as | Result |
|---|---|---|---|
| a | timer fires but never clears (`setTimeout(() => {})`) | `setTimeout(() => {/* … */}, KICK_STATUS_VISIBLE_MS)` | **RED** — 4 failures: both CEILING assertions, the enqueue ceiling, and case 6. FLOOR stayed green, correctly. |
| b | `KICK_STATUS_VISIBLE_MS = 500`, under the floor | `KICK_STATUS_VISIBLE_MS = 500` | **RED** — 2 failures: both FLOOR assertions. Ceiling stayed green, correctly (it does clear). |
| c | the clear moved off the tap's first synchronous step, at BOTH controls (`clearKickStatusForTap` no-op + `kickRefresh`'s clear moved after its awaited `fetch`) | `clearKickStatusForTap = () => {` … | **RED** — 2 failures: case 3 and case 5, i.e. both controls. |
| d | the old `refreshing` guard restored on the effect | `if (!kickStatus \|\| refreshing) return` | **RED** — 2 failures, **case 6 only**. Every other case stayed green, which is the plan's claim confirmed: nothing but the overlap case catches this. |

**Mutant (d) exposed something the plan did not know, and it is now defended in code.** The first
attempt at (d) added `|| refreshing` in place and the reader rendered blank — the effect sits ABOVE
`refreshing`'s `useState`, so the guard hits the temporal dead zone and throws. The mutant had to
relocate the effect below the declaration before it could run at all. That ordering is a real
structural defense, so `reader.tsx:592-599` now says so: the position is load-bearing, not
incidental.

One honest limitation, recorded rather than papered over: under mutant (b) cases 3 and 5 pass
vacuously, because a 500ms clear wipes the message before their ~700-950ms samples. They are not
(b)'s killers and are not claimed to be — the FLOOR assertions catch it in the same run, so no
build can violate the floor and go green.

`pnpm typecheck` exit 0. `pnpm test` — 30 files, **447 passed**.

### 2026-08-01 — Step 2: the sidebar payload carries `failing` ✅

New `src/lib/feedHealth.ts`: `FEED_FAILING_THRESHOLD = 2` plus `isFeedFailing()`, the single
predicate both surfaces call so neither writes `>=` by hand. Its comment carries the two facts the
review corrected: the real timescales (~3h to appear, 4-24h to clear) and why the mark keys on
`consecutiveFailures` alone (`pollFeeds.ts:195` writes it on the scheduled path only, whereas
`lastStatus` is written by both fetch paths and would re-import the rejected kick-written signal).

`SummaryFeed` gains `failing: boolean` (`unreadSummary.ts:15-42`), computed in the `feedById` build
from the populated feed doc the `depth: 2` subscription query already returns. **No new query and no
per-feed fan-out** — the counter was already on the doc, exactly as `subscribedAt` already was. The
verdict reads the SHARED Feed doc rather than the subscription, which is correct: reachability
belongs to the feed, so two subscribers to one dead feed both see it marked.

**Gate part 1 — boundary tests, and the mutants that prove they bite.** `src/lib/feedHealth.test.ts`,
7 tests, green.

| # | Mutant | Result |
|---|---|---|
| 1 | `FEED_FAILING_THRESHOLD = 1` (one direction) | **RED** — `AssertionError: expected 1 to be 2` |
| 2 | `FEED_FAILING_THRESHOLD = 3` (the other) | **RED** — `AssertionError: expected 3 to be 2` |
| 3 | `>=` weakened to `>` | **RED** — 2 failed / 5 passed |

Recorded honestly, because a mutation table proves only what it measured: **both threshold mutants
are killed by ONE test**, the literal-value one (`expect(FEED_FAILING_THRESHOLD).toBe(2)`). The
tests written relative to the constant (`THRESHOLD - 1` → false, `THRESHOLD` → true) survive a
threshold move by construction — they pin the SHAPE, which is the right job for them, but they are
not this mutant's killers and are not claimed to be. Deleting the literal test would let the value
drift silently; it is load-bearing on its own.

**Gate part 2 — the probe inherited nothing.** `gate-probe` re-run green, 0 failures, and its AC 6
query-shape assertion specifically:

```
ok: shape with a kick outstanding is exactly {ok,hasNew,cursor,outcome} (got ["cursor","hasNew","ok","outcome"])
```

`pnpm typecheck` exit 0. `pnpm test` — 31 files, **454 passed** (447 + the 7 new).

### 2026-08-01 — Step 3: the mark renders on both surfaces ✅

`src/app/_frontend/FailingMark.tsx` — one component, imported by the sidebar row (`reader.tsx`) and
by `ManageFeedsPanel`. Extracted rather than duplicated so the two surfaces cannot drift into
different-looking warnings for the same condition. lucide `TriangleAlert`, `aria-hidden`, meaning
carried by an `sr-only` "Cannot be reached" that folds into the row button's accessible name.

**The token, settled in review and confirmed by the gate's own in-page measurement.** New
`--warning-strong` in `globals.css`: `#8a5a10` in light, aliased to `--warning` in dark (which
already passes). The gate measures what the browser painted, and it agrees with the review's
arithmetic to the second decimal:

| | on `--sidebar` | on `--sidebar-accent` (active row) |
|---|---|---|
| light, `--warning-strong` `rgb(138,90,16)` | **5.29:1** | **4.85:1** |
| dark, `--warning-strong` `rgb(224,169,74)` | **9.07:1** | **7.35:1** |
| light, plain `--warning` (rejected) | 2.63:1 | 2.41:1 — **both under 3:1** |
| dark, plain `--warning` | 9.07:1 — would pass | — |

That last row is the trap, and the gate asserts it in both directions: the obvious token fails only
in light, so a dark-mode eyeball check ships it. Both row backgrounds are measured because a row
paints on `--sidebar` normally and `--sidebar-accent` when active.

**The mark fades with the unread count on hover** (same `group-hover/feed:opacity-0`), so it does
not collide with the kebab that takes that space. The row's accessible name carries the meaning
regardless, and that is not hover-dependent.

**Gate: new `scripts/gate-feed-health.mjs`, green.** 40 assertions covering every clause the plan
listed:

```
ok: sidebar: 0 failures wears NO mark
ok: sidebar: 1 failures (one short) wears NO mark
ok: sidebar: 2 failures wears the mark
ok: composition: the marked row still renders its unread count / that count is still correct ("1")
ok: no folder rollup: a folder containing a marked feed wears no mark of its own
ok: a11y: the row's accessible name carries the mark's MEANING alongside the title
ok: a11y: and it is carried by sr-only text, not visible chrome
ok: a11y: the icon itself is aria-hidden so it is not announced twice
ok: SSR: the mark is present in the raw server HTML, before any client JS runs
ok: SSR: the client read was actually held (1) — without this the window does not exist
ok: SSR: the mark is on screen while the client read is still in flight (no flash-in)
ok: precondition: the zero-unread feed has NO sidebar row — which is exactly why the second surface matters
ok: Manage feeds: 0 / 1 / 2 failures → no mark, no mark, mark
ok: Manage feeds: the zero-unread dead feed wears the mark HERE, the only surface it can appear on
ok: clear: nextDueAt backdated through the API so the cycle selects this feed (200)
ok: clear: and it landed as a DATE in the past, which is what the due query can actually match
ok: clear: a SUCCESSFUL scheduled poll reset consecutiveFailures to 0
ok: clear: the poll actually fetched the feed (0 → 1 fixture hits)
ok: clear: the sidebar mark is gone / the Manage feeds mark is gone too
ok: clear: and it cleared only the feed that recovered — the other dead feed still wears its mark
ok: light|dark: contrast + axe clean on a sidebar containing a marked row

gate-feed-health: PASS
```

**Three defects in the gate itself, each found by running it and each worth recording** — all three
would have produced a confident wrong answer:

1. **The backdate wrote a STRING into a Date field.** A direct Mongo `updateOne` setting
   `nextDueAt` to an ISO string matched the document and reported success, but Mongo brackets by
   BSON type, so `{ nextDueAt: { $lte: <Date> } }` never matched it and the poll cycle simply did
   not select the feed. The symptom was "the cron trigger was accepted (200)" followed by **0
   fixture hits**. Fixed by backdating through the Payload API, which coerces, plus a new assertion
   that the value landed as a Date in the past — so the same mistake cannot pass quietly again.
2. **`innerText` is not "what a sighted user reads".** An `sr-only` element is clipped, not hidden,
   so Playwright returns its text and the "carried by sr-only, not visible chrome" assertion failed
   against a correct build. Fixed by walking the row and skipping `sr-only` subtrees, the same way
   `gate-kick-failure` computes its visible label.
3. **The fixture URL was constant, so the second run collided with the first.** `Feeds` dedupes on
   URL, so the re-run's feed creation was rejected, `deadId` came back `undefined`, and the gate
   spent 30 seconds waiting on `[data-feed-id="undefined"]` before throwing. Fixed with a per-run
   URL, and a hard stop if any fixture id is missing — a broken setup now says so instead of
   crashing mid-run.

**Mutation table — three mutants, each served-verified and shown to fail.** Restored by file copy;
`shasum` matched on both files.

| # | Mutant | Result |
|---|---|---|
| 1 | `FEED_FAILING_THRESHOLD = 1` | **RED** — 2 failures: the one-short case on BOTH surfaces (`sidebar: 1 failures … wears NO mark`, `Manage feeds: 1 failures … wears NO mark`) |
| 2 | `FEED_FAILING_THRESHOLD = 3` | **RED** — 9 failures across sidebar, a11y, SSR, Manage feeds and both contrast legs |
| 3 | Manage feeds never renders the mark (`{false && <FailingMark />}`) | **RED** — 3 failures, **all of them the panel's**, with every sidebar assertion still green. This is the proof that the second surface is independently covered rather than riding on the first. |

**Mutant 2 exposed a gate-integrity defect and it is fixed.** On a build with no mark,
`markEl.evaluate` waited 30 seconds and then THREW, killing the run with most assertions
unexercised — output that reads like a short pass. The a11y block is now guarded, so an absent mark
fails an assertion instead; the same mutant now runs to completion and reports all 9 failures.

`pnpm typecheck` exit 0.

### 2026-08-01 — Step 4: gate hygiene and the survivor set ✅

**The falsified comment is fixed, and now says it has been wrong twice.**
`gate-mark-all.mjs:160-167` claimed the transience race "is gone" because phase E removed the
auto-clear. Phase F put it back, so the race is back and the same-step read shape is load-bearing
again rather than merely tidy. The replacement states the durable rule instead of the current one:
read the outcome in the same step whatever the timing rule is, precisely because that rule has now
changed twice.

**Re-grep of the tap set** (`refresh-scope` / `refresh-feed-row`) returns 12 gates. The plan named
four survivors; the re-grep surfaced four more that this phase's changes could plausibly perturb —
`gate-pwa-touch` asserts on the kick outcome, and `gate-folder-nav` / `gate-feeds-add` /
`gate-manage-feeds` read feed-row or sub-row TEXT, which the new mark now sits inside. All eight
were run unmodified.

| Gate | Result |
|---|---|
| `gate-mark-all` (named survivor) | green — `all assertions passed`, incl. `clearedDuringTap` and the second-tap identity checks |
| `gate-kick-quiet` (named survivor) | green — `PASS` |
| `gate-read-answers` (named survivor) | green — `PASS` |
| `gate-kick-outcome-latency` (named survivor) | green — AC 19 re-closed at **1581ms** of 5000 (job at +106ms, visible at +1687ms) |
| `gate-pwa-touch` (re-grep) | green — `PASS` |
| `gate-folder-nav` (re-grep) | green — `all assertions passed` |
| `gate-manage-feeds` (re-grep) | green — `all assertions passed` |
| `gate-feeds-add` (re-grep) | **was already RED**, see below; green after the fix |

**`gate-feeds-add` was already red, and my first diagnosis of it was wrong.** Recorded in full,
because the correction is the useful part.

Its dedup case asserted `before === 1 && after === 1` over
`countDocuments({ canonicalUrl: /xkcd/ })` and reported `7 -> 7`. My first read was "accumulated
residue from its own runs, so the real invariant is `after === before`", and I weakened the
assertion to that. **The unique index on `canonicalUrl` disproved it**: inserting a duplicate for
the mutation check failed with `E11000 duplicate key`, which means seven docs *cannot* be
duplicates of each other. Inspecting them showed what they actually are:

```
https://xkcd.com/atom.xml                       2026-07-19   ← the real one, exactly one
https://xkcd.com/atom.xml#cold-1785352754697    2026-07-29   ┐
https://xkcd.com/atom.xml#cold-1785361897270    2026-07-29   │ gate-cold-arrival's fixtures,
https://xkcd.com/atom.xml#cold-1785366847403    2026-07-29   │ deliberately unique per run
https://xkcd.com/atom.xml#cold-1785501900858    2026-07-31   │
https://xkcd.com/atom.xml#cold-1785552270634    2026-08-01   ┘
xkcd.com/atom.xml                               2026-07-30   ← scheme-less residue
```

So the defect was an **over-broad count query sweeping up another gate's fixtures**, not an
over-specified assertion. `=== 1` was correct all along and is restored; `countXkcd` now matches the
exact canonical URL. Red since 2026-07-29 at the latest and entirely independent of this phase — the
count query cannot be influenced by anything phase 7 touched.

Two further fixes it earned, both mutation-checked:

1. **A positive dedup assertion.** Because `canonicalUrl` is uniquely indexed, a real dedup failure
   can *never* appear as a second doc at the same URL — it appears as the second subscriber landing
   on a doc under a different canonical url, which leaves the count at 1. Proven: the mutant
   (repoint the second user's subscription to another feed doc) left
   `xkcd feed doc count stays 1 across two subscribers (1 -> 1)` **green**, and was caught only by
   the new assertion. The count check alone was blind to the thing the case exists to test.
2. **That assertion is scoped to this run's two users.** My first version counted every
   subscription pointing at the doc and asserted `>= 2`; on this machine that was **79**, so no
   defect could have driven it below the bar. An assertion that cannot fail is not a check. Scoped,
   it reads `2 of 2`, and the mutant drives it to `1 of 2`.
3. **It now clears the auth rate limiter on startup**, like every sibling gate. Without it, running
   this gate after several others trips the limiter, no OTP is sent, and the run dies in `otpLogin`
   with a bare timeout — which reads as "the add flow is broken" rather than "the environment was
   dirty". That cost two runs before it was diagnosed.

Stale-comment sweep: `grep` for "persists until the next tap" / "the race is gone" /
"no longer auto-clear" across `src/` and `scripts/` returns **nothing**.

`setKickStatus` call sites re-grepped: **7** — the six from phase 6's close plus the new timer's
clear, all accounted for.

`pnpm typecheck` exit 0. `pnpm test` — 31 files, **454 passed**.

### 2026-08-01 — Step 5: the Phase F attended pass ⏸ BLOCKED ON NICK

**Everything that is mine to build is built; the pass itself needs Nick, on desktop AND iPhone.**

`scripts/walkthrough-phase6.mjs` now carries the `--mark` / `--heal` pair the plan asked for, so the
pass is two commands rather than a runbook. Both write `consecutiveFailures` — the only input to the
mark, and the field the scheduled poll writes — so what he sees is what the poller would produce.
`--heal` writes a literal 0 because that is what a successful poll writes (it resets rather than
decrementing). Verified end to end: `--mark` → `consecutiveFailures: 2`, `--heal` → `0`, read back
from Mongo both times. `DEAD` was hoisted next to `GOOD` so the flag branches, which run before the
seed section, can reference it.

Both levers print the TIMESCALES they are standing in for, because that is the one thing the
walkthrough cannot show by waiting: a dead feed earns the mark ~3h after its last success, and a
recovered feed wears it another 4-24h until its next scheduled poll succeeds.

**Environment is left ready:** dev server up on `http://192.0.2.10:3000` (with
`ALLOW_LOOPBACK_FETCH=1` and `DEV_TRUSTED_ORIGINS`), fixture seeded and subscribed, and
"Unreachable Times" left **marked** so the reader opens in the interesting state.

What to put in front of him, from the plan:

1. The transient button — failure appears, is readable, and goes on its own. Does it now read as a
   message rather than a broken button?
2. The mark on the dead feed's row — noticeable, and clearly *warning* rather than activity?
3. The same mark in Manage feeds, including on a zero-unread feed.
4. **The timescales, said out loud** (~3h to appear, 4-24h to clear). His veto point; the recorded
   fallback is the out-of-scope retry affordance, and the threshold itself is a one-constant change.
5. The two carried known-gaps, handed over as expected: the per-feed Refresh stays silent on
   success, and its failure renders on the toolbar label behind the open mobile sidebar.

**The DO-NOT-MERGE recorded in phase 6 stays until this pass approves.**


## Review log

**2026-08-01 — approved — 0 blocking / 5 advisory** (round 16, just-in-time review-plan).

The reviewer re-measured every staleness claim in the plan against current source and all of them
held: six `setKickStatus` sites (`reader.tsx:533,575,755,1088,1099,1109`), `--warning: #c98a2b` at
`globals.css:194`, the falsified comment at `gate-mark-all.mjs:160-167`, `gate-kick-failure`'s case
3 sitting behind case 2's `sleep(6_000)` (genuinely vacuous against a 4s default, exactly as the
plan says), case 5's ~600ms-post-click sample (inside the 2s floor), the `visibleFolders` filter at
`reader.tsx:2176` that drops zero-unread feeds, and the pre-existing `folderDots` rollup the plan
correctly declines to copy. `pollFeeds.ts` is the sole writer of `consecutiveFailures`; the
add-feed path (`feedActions.ts`) does not touch it on a reused feed.

Four advisories were folded into the plan rather than noted and dropped:

1. **The mark's colour was settled before implementation instead of during it.** `--warning` fails
   3:1 against BOTH light-theme sidebar backgrounds (2.63:1 / 2.41:1, computed; dark theme passes
   at 9.07:1 / 7.35:1). What the risk table called a one-theme possibility was a certainty in the
   theme that paints first. Design decision 3 now specifies a `--warning-strong` twin at `#8a5a10`
   (5.29:1 / 4.85:1). The gate still asserts computed ratios.
2. **The transience effect must not restore its old `refreshing` guard.** In AC 34's own overlap
   case the failure text appears while a second kick's read is in flight, so the guard would defer
   the countdown past the 10s ceiling the amendment exists to buy. Design decision 4 now keys the
   effect on `kickStatus` alone, Step 1's ceiling is measured from appearance, and mutant (d)
   re-adds the guard and must red an overlap case that stages it.
3. **The mark's mid-session freshness follows `unreadCount`, not the dot** — a scoped read leaves
   it stale, because `setFolders` only runs on unscoped reads (`reader.tsx:836-839`). The dot
   escaped this deliberately (`reader.tsx:181-185`). Design decision 1 now states this as a choice
   with its reason (the mark's own resolution is hours, so a mid-session lag is below it) and names
   the follow-up if the walkthrough disagrees.
4. **The mark fades with the unread count on hover** (`reader.tsx:3057-3059`), rather than staying
   lit and colliding with the kebab. Stated in design decision 3.

Advisory 5 was a one-line citation slip (`SummaryFeed` ends at `unreadSummary.ts:28`, not `:29`);
corrected in place.

*(review-code fills the rest)*
