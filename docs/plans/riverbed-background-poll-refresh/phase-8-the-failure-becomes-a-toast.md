---
title: Phase 8 (spec Phase F, second amendment) — the failure becomes a toast
status: approved
spec: ../../specs/riverbed-background-poll-refresh.md
asana: 1217091919307032
phase: 8
created: 2026-08-02
updated: 2026-08-02
---

# Phase 8 (spec Phase F, second amendment) — the failure becomes a toast

**Numbering note:** the spec letters its phases; the folder numbers its files. Phase E → phase 6,
Phase F → phase 7, and this is Phase F's **second amendment** → phase 8. It is a delta on phase 7,
not a replacement: read phase 7's superseded-banner first.

From Nick's second walkthrough, watching phase 7 run: *"maybe the button isn't the place for that.
we could do a warning toast instead. the warning icon is good, though. it should persist to the
feed page."* Three verdicts in one sentence — the mark is right and stays, the button is the wrong
channel, and the mark needs a third surface.

Read AC 34's 2026-08-02 clauses, AC 38's "Where it renders", and **all four review-log entries for
2026-08-02** (12/6/5/9 blocking) before writing code. The review loop was stopped deliberately at
round 4, so the spec is approved but was never approved on a clean round — the residual is bookkeeping,
and the substance is settled.

## The four facts this phase inherits rather than discovers

Each was measured at the source during review. Each has already cost a wrong assumption once.

1. **Sonner PREPENDS.** `[toast, ...toasts]` — the newest toast is FIRST in the DOM. Every
   positional toast selector in `scripts/` therefore points at whatever landed last.
2. **A dismissed toast lingers 200ms and merges over its delete flag.** `dismiss` never removes
   the entry; the Toaster holds it for `TIME_BEFORE_UNMOUNT = 200` and merges `{...existing,
   ...toast}`, so `delete: true` survives a re-raise inside that window and the toast never renders.
3. **Sonner's timer pauses** on hover, on toaster-expanded, and on a hidden document — so the
   ceiling binds only absent user interaction, and gates must not hover.
4. **Vite's watcher does not fire in this checkout.** A source edit reaches the bundle only via a
   dev-server restart; verify the served module before trusting any gate or mutant run.

## AC ledger

- **Closes:** AC 34 (as amended twice — the warning toast, the band on the toast, the single-id
  rule, the 200ms rule, the coarse-pointer floor).
- **Extends and re-closes:** AC 38 — its third surface. Phase 7 shipped surfaces (a) and (b), which
  stand; this adds (c) and corrects the two comments that surface count falsified.
- **Re-closes:** AC 19, whose closure the spec declares VOID until `gate-kick-outcome-latency` is
  rebuilt against the toast. Phase 7 closed it at 1581ms through a label-measuring gate.
- **Re-proves:** AC 11 — unchanged in budget, but its gate's selector moves, and "re-run it green"
  is explicitly not sufficient (Step 1).
- **Open after this phase:** AC 27, 30, 31 — phase 5's, which still run last per the cross-phase
  ordering below.
- **AC 30 is NOT closed here, and the traceability table says so** *(corrected at review, round 1
  B2)*. This phase produces mutant tables and they are evidence AC 30 will consume, but AC 30's
  own bar is the exhaustive one — a row per new assertion across the whole project, not per named
  spec mutant — and phase 5 owns that sweep. This phase's obligation is to leave every assertion
  it adds mutation-proven and TABULATED so phase 5's sweep has something to read; it is not to
  declare the criterion met.

## Cross-phase ordering (inherited, still binding)

1. Phase 5's attended walkthrough runs AFTER this phase.
2. Phase 5's AC 27 regression run happens AFTER this phase — this phase moves the gate set again,
   and the green run that closes AC 27 is the one taken when it stops moving.
3. Phase 5's Step 3 mutation table remains independent.
4. **`/eng:review-code` has never run on phase 7's commits.** They are in this branch and unreviewed;
   this phase's review covers its own commits, not theirs. Say so at review time.

## Design decisions this plan makes

1. **The scope strip is where the third surface lives, and it finally renders `scopeLabel()`.**
   `reader.tsx:1037` defines `scopeLabel()` and nothing calls it — dead since it was written
   (verified 2026-08-02: one definition, zero callers). The strip is a thin row in the main pane
   naming the current scope, carrying `FailingMark` when that scope is a failing feed. This kills
   the dead code and gives the mark a home that costs no new data (AC 38 (c): the scoped feed is
   already in `folders`).

   **The strip ALWAYS renders, and it sits ABOVE the action bar** *(Nick, 2026-08-02: "feed at the
   top of the buttons")*. Order in the main pane, top to bottom: **scope name → action bar
   (`Mark all read` / `Refresh`) → item list.** Two things follow, and both are the reason this was
   asked rather than assumed:
   - **Always-on, so the row never shifts the layout.** A strip that appeared only on failure would
     shove the action bar down at the moment a feed breaks. A permanent title above its own action
     bar is a stable shape; a conditionally-inserted row above it is not.
   - **Every scope names itself** — `All`, a folder, and a feed each render their label. This is a
     scope HEADER that a mark attaches to, not a mark-shaped row that happens to carry a name.
   **The MARK is still feed-scope only** — a folder scope and `All` render their name and NO mark,
   per the no-rollup rule. Strip presence and mark presence are two different assertions and Step 5
   gates them separately.

   ⚠ **Assumption flagged for Step 5.** Nick's note corrected the PLACEMENT of the strip and did
   not pick between always-on and only-when-failing. Always-on is the reading under which "at the
   top of the buttons" is a stable layout rather than a shifting one, so that is what this plan
   builds. It is reversible at zero cost until Step 5 starts; if the intent was
   only-when-failing, say so before implementation and only Step 5 and its gate change.
2. **One toast id for the kick's whole warning channel**, per the spec's single-id rule: both
   failure texts share it, so an enqueue failure replaces a standing job failure and one
   `toast.dismiss` clears whichever stands.
3. **The 200ms remedy is DEFER-THE-RAISE, not conditional dismiss** *(corrected at review, round 1
   B3)*. An earlier draft of this plan chose the spec's other named shape — "dismiss only when a
   warning actually stands" — and it does not work. Measured at
   `node_modules/sonner/dist/index.mjs` (2.0.7) on 2026-08-02:
   - `ToastState.dismiss(id)` on an id with **no live entry** already maps over a list that
     contains no match. It is a no-op by construction, so guarding it buys nothing.
   - In the case the spec's Verify clause actually tests — **a warning stands, the tap's enqueue
     then fails** — the guard's condition is TRUE, the dismiss fires, the Toaster stamps
     `{...t, delete: true}`, and the re-raise merges `{...toasts[i], ...toast}` with no `delete`
     key in the payload. `delete: true` survives and the new warning never renders.
   So the conditional-dismiss shape fails the very case it was picked to pass, and mutant (8)
   would red the compliant build.

   **What this plan builds instead:** the tap still clears a standing warning at its first
   synchronous step (mutant (4) requires that and it is unchanged, and it clears UNCONDITIONALLY —
   the conditional was the rejected shape). Any warning raise on the shared id is **held until a
   named constant has elapsed since the most recent dismiss of that id**.

   **The constant is NOT 200ms, and this was measured** *(round 2 B2 — an earlier draft of this
   very fix said 200ms and would have failed intermittently)*. Removal is not `dismiss + 200ms`.
   Traced through the bundle: `ToastState.dismiss` defers its subscriber dispatch through a
   `requestAnimationFrame`; the **Toaster's** subscribe handler wraps its
   `setToasts(… delete: true …)` write in a **second** `requestAnimationFrame`; only then does the
   `Toast` component's effect call `deleteToast`, which schedules `removeToast` at
   `TIME_BEFORE_UNMOUNT`. Real clearance is therefore **two frames + 200ms** — so a raise fired at
   exactly 200ms lands on a still-present `delete: true` entry **every time**, not occasionally.
   (Note the bundle ships two different subscribe handlers; `useSonner()`'s filters immediately with
   no 200ms delay at all. The Toaster's is the one that drives what paints, and it is the one this
   reasoning follows.)
   **Use `TOAST_RERAISE_DELAY_MS = 400`** — 200ms unmount, plus slack for two frames at any refresh
   rate and under main-thread load. Derived from the trace above, not picked.
   **Mutant: set the constant to 200** must RED Step 2's 200ms case. Without it the padding is
   prose, and the number that was wrong once looks exactly like the number that is right.

   **Rapid re-taps: newest wins, and the pending raise is cancelled** *(round 2 B3)*. The
   unconditional tap-clear updates the id's last-dismiss timestamp on **every** tap, whether or not
   anything stood. A raise already waiting when a new tap arrives is **cancelled outright**, not
   rescheduled — its text is stale by definition, since the newer tap will report its own outcome.
   The deadline is always recomputed from the most recent dismiss. This is what makes the spec's
   "a second failure while one stands updates it in place, and that update restarts the band"
   clause well-defined while a deferral is in flight.

   **The floor is measured from APPEARANCE, so a deferred raise shortens nothing** — the band
   starts when the toast lands, which is what Step 2's gate samples. AC 19's 5-second delivery
   budget absorbs 400ms without argument (phase 7 measured the whole path at 1581ms).
4. **The coarse-pointer re-arm is bought with `duration`.** The content key is
   `type|duration|title|description`; `type` and both titles are pinned by the AC and `description`
   is user-visible, so `duration` is the only free field — alternate it by a few ms between
   consecutive raises on the id. Ugly, and the alternatives are worse (a distinct id breaks the
   single-id rule; dismiss-and-re-raise hits the 200ms trap).
   **How the alternation is tracked** *(added at review, round 1 A9)*: a module-scope ref holding
   the last duration used **for that id**, not a local in either caller — the toolbar path and the
   per-feed path share the id, so a per-caller local would let two interleaved raises pick the same
   duration and silently skip the re-arm. The ref is read-and-flipped at the single raise helper
   both paths call, which is also the only place the 200ms defer lives.
   **Confirmed harmless to the band:** sonner re-arms its own timer from `duration`
   (`useEffect(() => { remainingTime.current = duration }, [duration])`), so alternating by a few
   ms moves the ceiling by a few ms and nothing else.
   **It persists across remounts and needs no reset** *(round 2 A4)*: this path is client-only, so
   there is no cross-user leakage, and the only consequence of a stale value surviving an SPA
   navigation away and back is that ONE post-remount raise may reuse the previous duration and skip
   its re-arm. Stated rather than fixed — a reset hook costs more than the defect, and the
   coarse-pointer gate in Step 3 measures the common path.
5. **The read's marker is a `className`, not a `data-` attribute.** Sonner passes `classNames` per
   toast and does not forward arbitrary DOM attributes from a call site, so a class is the seam that
   exists. Verify against the installed version before building.

## Steps

Each step ends in ONE verifiable output that gates the next.

### Step 1 — The read's toast becomes identifiable  → AC 11, re-proved

**This step is FIRST for a reason.** Every later step raises warnings during gate runs, and until
`gate-refresh-read` stops selecting positionally, those warnings corrupt the measurement that closes
AC 11 — silently, in the passing direction.

Add a stable marker to the read's toast (`toast.loading('Refreshing…')` and every call that rewrites
that id). Re-point `gate-refresh-read`'s `measureOnce` (`:250`) at the marker instead of bare
`[data-sonner-toast]`, and fix its **two** wait-until-no-toast sites (`:237`, `:268`) the same way —
re-pointing the primary selector alone leaves those still waiting on any toast, with a swallowed
timeout on a `.catch(() => {})`.

**Counts verified 2026-08-02 — an earlier draft said "three" and the third is in a different file.**
`gate-refresh-read.mjs` holds exactly two wait sites plus the one measure site. The third wait site
the spec's enumeration names is `gate-read-answers.mjs:162`, alongside that file's own
`settledToastText()` at `:149`; **both belong to Step 6** and are out of scope here. Do not go
hunting for a third site in this file, and do not pull Step 6's file forward.

**Gate:** `gate-refresh-read` green AND its measurement proven discriminating:
- an in-page assertion that the element `measureOnce` settles on carries the read marker;
- **mutant: point the selector back at bare `[data-sonner-toast]`** and raise a warning first —
  must go RED. Without this the step's own gate is the thing the spec calls "green and wrong".

### Step 2 — The failure becomes a warning toast  → AC 34, render half

The outcome consumer and `kickRefresh` raise `toast.warning` on the single shared id instead of
setting a label. The icon renders in `--warning-strong`. The live region's state is cleared from the
toast's dismissal callbacks (one clock — the toast's). **The tap clears the standing warning
UNCONDITIONALLY at its first synchronous step (mutant (4)), and any warning re-raise on the id is
deferred by `TOAST_RERAISE_DELAY_MS` per design decision 3** — do not build the conditional-dismiss
shape, which an earlier draft of this plan specified and review round 1 disproved. Delete the label
render, the accessible-name composition it required, and
`KICK_STATUS_VISIBLE_MS`'s label consumer; the band now comes from the toast's `duration`.

Re-grep the `setKickStatus` call sites first (seven at phase 7's close) and the falsified comments
the spec enumerates — `kickRefresh`'s "Nothing here uses a sonner toast, and that is a hard rule",
`refreshFeed`'s "No toast here either", the live region's "deliberately NOT a toast", and the
button's label comments. Each states the rule this step inverts.
**Also the 33-line block at `reader.tsx:576-608`** *(added at review, round 1 A8)*, which the spec's
own enumeration misses. It explains the label-based auto-clear ("a button permanently labelled
'Could not reach some feeds' reads as broken") and records the effect ORDERING above `refreshing`'s
`useState` as load-bearing against a temporal-dead-zone crash. Deleting the effect moots the
ordering hazard, so the block goes with it — but it must be read before it is deleted, because it is
the only written record of why that hazard existed.

**Gate:** `gate-kick-failure` rebuilt against the toast and green — floor and ceiling measured from
appearance by wall clock **without hovering**, tap-dismiss at BOTH controls, the enqueue failure,
the warning styling (`data-type="warning"` + computed icon colour ≥3:1 vs `--background`), and the
**200ms case: with a warning standing, a tap whose enqueue fails must still render its warning**.
**Plus the one-clock assertion, in BOTH directions** *(added at review, round 1 B7 — the spec's
"one clock, and it is the toast's" clause requires it and the step's gate list had omitted it)*:
after **auto-expiry** and after **user dismissal**, the `sr-only` live region carries no residual
failure text. Without both, a build running the region on its own timer passes every other
assertion here.
Mutants (1)-(6) and (8) executed and shown to fail, per the spec's list.

### Step 3 — The floor holds on a coarse pointer  → AC 34, the touch half

Re-arm the touch net on an in-place update (design decision 4). This is the one defect no desktop
gate can see, and it lands on the iPhone the walkthrough requires.

**Gate:** a coarse-pointer case — `gate-pwa-touch` already builds the context and asserts
`(hover: none) and (pointer: coarse)` — proving a second identical failure raised on the standing id
is still on screen **2 seconds after its own appearance**. **Mutant (7): leave the net un-re-armed**
must red it, measured at ~1.0s.

### Step 4 — AC 19's gate measures the toast  → AC 19, re-closed

`gate-kick-outcome-latency`'s `visibleLabel()` walks the button's non-`sr-only` children and can
never match once the label is a constant. Re-point it at the toast.

**Gate:** green, with the delivery latency recorded as a number (phase 7's run was 1581ms of 5000);
AC 19's closure restored in the execution log.

### Step 5 — The mark reaches the feed page  → AC 38, third surface

Design decision 1's scope strip. Correct the two comments this falsifies: `FailingMark.tsx`'s "ONE
COMPONENT, TWO SURFACES" and `globals.css`'s token note scoped to "the row's only two backgrounds".

**Gate:** `gate-feed-health` extended and green:
- **The strip's own presence, asserted separately from the mark's** — `All`, a folder scope and a
  feed scope each render the strip carrying that scope's name from `scopeLabel()`. Without this the
  always-on decision ships untested and a build that renders the strip only on failure passes every
  other assertion below;
- scoped to the marked feed → the mark renders in the main pane; scoped to a HEALTHY feed → absent;
  **folder scope and `All` → absent** (the inverse transitions, without which the surface could be
  a constant). Note the pairing this creates and assert it as a pair: at folder and `All` scope the
  strip is PRESENT and the mark is ABSENT, which is the no-rollup rule made visible;
- computed contrast ≥3:1 against `--background` in both themes — noting the dark assertion cannot
  discriminate the tokens (`--warning-strong` aliases `--warning` there), so the light one is doing
  the work;
- accessible name carries the meaning; axe clean with a marked scope;
- the existing surfaces (a) and (b) still green, unmodified.

### Step 6 — The rest of the gate set  → feeds AC 27's eventual re-run

Re-aim `gate-kick-quiet`'s three label assertions at the toast, keeping its three surviving
assertions. Fix `gate-pwa-touch` (its zero-toast count breaks outright on a stray warning) and
`gate-read-answers` — **both** of its positional sites, `settledToastText()` at `:149` (it settles
on the prepended warning, so a case asserting "Nothing new" can read the failure) and the wait site
at `:162` that Step 1 deliberately left here. Correct `walkthrough-phase6.mjs` — its `--mark` output
tells Nick to check exactly two surfaces.

**And correct `gate-mark-all.mjs:155-157`** *(added at review, round 1 B4 — the spec's invalidation
list requires this fix "in the same commit" and no step named the file)*. Its comment says the
outcome's "visible text moved into the Refresh button's label when that bar got too crowded", which
Step 2 falsifies: the text is now a toast. The block already carries a warning that it "has been
wrong once, and in both directions" — this is the third turn, so record the new state rather than
just deleting the note. Running the gate green is not the same as fixing its comment; the
verification checklist below covers both.

**Gate:** every gate in the spec's 2026-08-02 invalidation list green, exit codes recorded; the
re-grep of positional toast consumers in the execution log; `pnpm typecheck` and `pnpm test` green.

### Step 7 — The attended pass  → the visual gate *(needs Nick, desktop AND iPhone)*

**Client dependency: Nick.** The design checkpoint for the new UI was explicitly WAIVED, so **this
pass IS the visual gate** — it is not a rubber stamp, and two of the three shapes this AC has taken
were rejected at exactly this point.

Extend `walkthrough-phase6.mjs` so the pass stays two commands. Put in front of him:
1. The warning toast — does it read as a message now, and does it sit right beside the read's own
   toast rather than fighting it?
2. The mark on the feed page, scoped in and out.
3. The mark on all three surfaces, including a zero-unread feed in Manage feeds.
4. **On iPhone specifically:** two failures in a row, since that is where the floor defect lived.
5. The carried gap, correctly stated: the toast names no scope, so a per-feed failure and a
   whole-scope failure read identically. **Do not hand him the old mobile-sidebar gap — the toast
   closed it.**

**If only one device is available when this step runs** *(added at review, round 1 B5; the same
rule phase 5's Step 4 already carries)*: record which surfaces were and were not covered rather
than closing the pass on partial coverage. **A desktop-only pass may not close item 4** — the
coarse-pointer floor is precisely the defect no desktop can see, which is why Step 3's mutant
exists. Slip consequence: the DO-NOT-MERGE stays on until the iPhone half runs.

**Gate:** walkthrough notes in the execution log; a veto becomes a spec follow-up, not an absorbed
edit. On approval the DO-NOT-MERGE lifts and `/eng:review-code` runs over phases 7 AND 8.

## Traceability

| Spec AC (clause) | Proven by |
|---|---|
| AC 11 — the read's budget, measured on the right toast | Step 1 gate + its discriminating mutant |
| AC 34 — failure renders as a warning toast, band from appearance | Step 2 gate |
| AC 34 — tap outranks the timer, both controls | Step 2 gate (mutant 4) |
| AC 34 — the 200ms dismiss-then-raise case | Step 2 gate (mutant 8) |
| AC 34 — warning styling is enforced, not prose | Step 2 gate (mutant 5) |
| AC 34 — single id, no stacking | Step 2 gate (mutant 6) |
| AC 34 — the floor holds on a coarse pointer | Step 3 gate (mutant 7) |
| AC 19 — terminal outcome delivered within 5s | Step 4 gate |
| AC 34 — the live region dies with the toast, both directions | Step 2 gate (one-clock assertion) |
| AC 38 — the mark on the feed page, and its inverses | Step 5 gate |
| AC 38 — the scope strip renders at every scope | Step 5 gate (strip-presence assertion) |
| AC 38 — contrast per surface, both themes | Step 5 gate |
| AC 30 — *(contributes evidence only; phase 5 closes it)* | Steps 1-3, 5 mutant tables |
| AC 38 — attended pass | Step 7 |

## Risks

| Risk | Fallback |
|---|---|
| Sonner does not forward a per-toast marker in the installed version | Design decision 5 says verify first. If `classNames` cannot carry it, wrap the read's toast in a custom JSX body carrying the marker — sonner renders arbitrary content. The gate's discriminating assertion is what proves whichever seam is used. |
| Alternating `duration` to re-arm the touch net is rejected at review as a hack | It is. The alternatives are worse and both forbidden by the spec (distinct id, dismiss-and-re-raise). If review-plan wants a third option, the honest one is changing `toastStateKey` to include a nonce — a shared component every toast in the app uses, so it needs its own justification. |
| The scope strip changes the main pane's scroll geometry and breaks a layout gate. **Raised by the always-on decision: the row is now present on every view, not only on failure, so this fires in the common case rather than the rare one.** | It is a thin shrink-0 row in an existing flex column, the same shape as the action bar below it. **`gate-density` is the real exposure** (it counts comfortable rows at 900px with the toolbar and the scoped bar included); `gate-grid` measures item-card alignment to infer column count and `gate-chrome` measures the outer shell's top offset, so neither is touched by a row inside the main pane's own flex column *(measured round 2 A5 — the first draft named all three as "the exposure", overstating two)*. Run all three anyway, since they are cheap and this is a layout change, but a `gate-density` failure is the one that means something. If the row genuinely cannot fit at 390px, the fallback is only-when-failing, which is the option Nick did not rule out. |
| Two toasts stacked on a 390px screen reads as noise at the walkthrough | Nick chose this shape over the two alternatives with the tradeoff stated. If it grates in the hand, the recorded fallback is the combined toast — a spec follow-up, not an absorbed edit. |
| `gate-refresh-read`'s mutant cannot be staged (no warning raised during its run) | Its own fixtures never resolve, so warnings fly already — that is why it is exposed. If a run somehow produces none, force one by pointing a fixture at a dead host before the measurement. |

## Verification

- [ ] `pnpm typecheck` exit 0; `pnpm test` green
- [ ] `gate-refresh-read` green AND its selector mutant red
- [ ] `gate-kick-failure` rebuilt and green; mutants (1)-(6), (8) red
- [ ] **`TOAST_RERAISE_DELAY_MS` set to 200 reds the 200ms case** — the padding is proven, not prose
- [ ] Coarse-pointer floor case green; mutant (7) red at ~1.0s
- [ ] `gate-kick-outcome-latency` green, latency recorded, AC 19 re-closed
- [ ] `gate-feed-health` green including the third surface, the strip at every scope, and both
      inverse transitions
- [ ] Every gate in the spec's 2026-08-02 invalidation list green
- [ ] No comment anywhere still says the kick may not use a toast, or that the failure renders in
      the label, or that the mark has two surfaces — **including `gate-mark-all.mjs:155-157`**,
      whose comment is corrected in code, not merely run green
- [ ] Step 7 walkthrough notes recorded; DO-NOT-MERGE lifted or veto logged
- [ ] `docs/HANDOFF.md` updated by `/eng:review-code`

## Execution log

### Step 1 — the read's toast becomes identifiable *(2026-08-02)*

**Built.** `READ_TOAST_CLASS = 'riverbed-read-toast'` exported from
`src/components/ui/sonner.tsx`, set on all three calls that write the read toast's id in
`reader.tsx` — `toast.loading('Refreshing…')` and both settle states (`toast.success`,
`toast.error`). The `toast.dismiss` path needs none.

**Design decision 5 verified at source before building**, not assumed. In sonner 2.0.7 the Toast
component reads `const toastClassname = toast.className || ''` and composes it into the
`<li data-sonner-toast>` element's `className`. So a per-call-site `className` reaches the DOM;
arbitrary `data-` attributes from a call site are not forwarded at all. The plan's fallback (a
custom JSX body) was not needed.

**Gate — `node scripts/gate-refresh-read.mjs`, 0 failures:**

```
ok: run 1 measured the READ's toast (carries the read marker)
ok: run 2 measured the READ's toast (carries the read marker)
ok: run 3 measured the READ's toast (carries the read marker)
ok: run 4 measured the READ's toast (carries the read marker)
ok: run 5 measured the READ's toast (carries the read marker)
timings (ms): 155, 276, 249, 267, 139  → median 249
ok: all 5 measured runs completed (5/5)
items per measured read: 500, 500, 500, 500, 500
ok: AC 11: the re-read and repaint complete in under 1000ms (median 249ms of 5 runs)
0 failure(s)
```

The five `marked` assertions are also the proof the app edit is LIVE — the class can only be read
back off the settled element if the running bundle carries it. This matters because Vite's watcher
does not fire in this checkout; the dev server was restarted before the run, and a served-module
grep was attempted first and proved useless (`/src/...` returns the SPA fallback, HTTP 200, ~361KB
of HTML). A behavioural assertion is the reliable check here, not a bundle grep.

**⚠ THE DISCRIMINATING MUTANT DID NOT RED, AND IS DEFERRED TO STEP 2. It is not skipped.**
Applied the mutant as written — selector back to bare `[data-sonner-toast]` — plus a staging attempt
that removed the per-run wait so the previous run's success toast would still be standing. Result:
**`EXIT=0`, 0 failures, all five runs still `marked`, timings 139/373/261/242/136.** The staging is
ineffective, and the reason is arithmetic that was sitting in the file the whole time: the inter-run
`sleep(3600)` outlives the settle toast's `duration: 3000`, so no competitor is ever on screen at
measurement time. Restored by file copy and verified — `shasum` identical to the pre-mutant
snapshot, `4242bdae…`.

The competitor this selector must discriminate against is a **warning** toast, and warnings do not
exist yet — today a kick failure still renders as a button label. Staging an artificial competitor
now would prove less than the real one will: this gate's fixtures point at `refread.test`, a host
that never resolves, so once Step 2 lands its kicks fail and warnings fly during this gate's own
runs unprompted. That is the plan's Risk-row fallback arriving on its own.
**Binding on Step 2: re-run this mutant with a real warning standing, and it must RED.** Step 1 is
not fully proven until that run is recorded.

### Step 1 mutant, discharged during Step 2 *(2026-08-02)*

**Two more staging attempts failed before one worked, and the reason is a fact about sonner the plan
did not have.** Recorded because it narrows what the marker actually protects against.

1. *Warnings in flight.* With Step 2 built, every kick in this gate's fixtures fails
   (`refread.test` never resolves), so warnings really were being raised. **Still green.**
2. *Every kick forced to fail* via `page.route` on `/app-feeds/kick-refresh`, so a warning stood
   from run 2 onward. **Still green**, control and mutant alike.

**Why: sonner prepends, and the read's toast is created LAST.** A warning raised before the tap ends
up BEHIND the read's own loading toast, where a positional selector never sees it. The falsely-fast
pass needs a competitor arriving strictly INSIDE the read's window — after the loading toast exists
and before it settles. Merely having warnings on screen does not reproduce it.

**A third attempt also failed, for a different and known reason:** slowing the read with
`page.route('**/app-reader/unread*')` had no effect. This app registers a service worker, and a
service worker serves the request without Playwright's route ever seeing it. That is the
`service-worker-defeats-playwright-route` trap, hit again.

**What discharges it: a permanent discrimination case, not a throwaway mutant run.** Added to the
end of `gate-refresh-read` (last, deliberately — it taps `Mark all read`, which empties the scope
and issues a kick, so placed earlier it perturbs every assertion above it; an earlier draft did
exactly that and reported three failures that were its own side effects). It taps Refresh, waits
40ms so the read is still in flight, taps `Mark all read` for a synchronous competitor, then runs
BOTH loops over the same DOM in the same pass.

```
discrimination: positional settled at 185ms (marked=false), marked selector at 280ms
ok: staging: a positional selector settles on a NON-read toast, so the falsely-fast path is reachable
ok: the positional selector reports a FASTER time than the real read (185ms vs 280ms)
ok: the marked selector settled on the READ's toast despite a newer toast in front of it
0 failure(s)
```

The marked loop reads the gate's own `READ_TOAST` constant rather than a literal, which is what
makes the mutant bite instead of passing on a hardcoded string while the real measurement regressed.

**MUTANT — `READ_TOAST` back to bare `[data-sonner-toast]`: RED, exit 1, 2 failures.**

```
discrimination: positional settled at 188ms (marked=false), marked selector at 188ms
FAIL: the positional selector reports a FASTER time than the real read (188ms vs 188ms)
FAIL: the marked selector settled on the READ's toast despite a newer toast in front of it
```

The two selectors collapse onto the same element and the same time, which is the defect stated
exactly. Restored by file copy, `shasum` verified identical (`9dc119a6…`).

### Step 2 — the failure becomes a warning toast *(2026-08-02, app half)*

**Built.**
- `src/app/_frontend/kickWarning.ts` — new. Owns `KICK_TOAST_ID`, `TOAST_RERAISE_DELAY_MS = 400`,
  `KICK_WARNING_DURATION_MS = 4_000`, and the defer/cancel state machine. Module scope because the
  toolbar and per-feed paths share the id, and a per-caller copy would let two interleaved taps
  disagree about when the last dismiss happened.
- `reader.tsx` — `raiseKickWarning()` is the one place a kick failure becomes visible; both call
  sites (`kickOutcome === 'failed'`, and `kickRefresh`'s two enqueue-failure branches) go through
  it. `clearKickStatusForTap` now notes the dismissal, dismisses the toast unconditionally, and
  clears the live region. `KICK_STATUS_VISIBLE_MS` and its auto-clear effect are deleted; the band
  is the toast's `duration`.
- The live region survives and is now on the TOAST's clock — set as the toast is raised, cleared
  from `onAutoClose` **and** `onDismiss`. Both verified present in sonner 2.0.7 at source:
  `onAutoClose` fires from the expiry timeout, `onDismiss` from the `toast.delete` effect and from
  the swipe handler.
- `sonner.tsx` — the warning glyph is coloured `text-warning-strong`. The wrapper forces every toast
  to `bg-background`, so sonner's per-type colour is flattened and a warning otherwise differs from
  a success by glyph SHAPE alone.

**Comments corrected, all four the spec enumerates plus the one the review found:** `kickRefresh`'s
"Nothing here uses a sonner toast, and that is a hard rule", `refreshFeed`'s "No toast here either",
the live region's "deliberately NOT a toast", the button's label comments, and the 33-line block at
`reader.tsx:576-608` whose auto-clear effect this deletes. That block's two hard-won facts are kept
rather than dropped: the effect was keyed on `kickStatus` alone because guarding on `refreshing`
breached the ceiling, and it sat above `refreshing`'s declaration because adding that dep threw on
the temporal dead zone and rendered the reader blank.

**Contrast, computed rather than asserted by eye** (sRGB relative luminance, WCAG 1.4.11's 3:1 bar
for a non-text indicator):

| Token | vs `--background` | |
|---|---|---|
| `--warning-strong` light `#8a5a10` | **5.76:1** | passes |
| `--warning-strong` dark (aliases `--warning`, `#e0a94a`) | **8.81:1** | passes |
| plain `--warning` light `#c98a2b` | **2.86:1** | fails — so the token choice is load-bearing in light, and only the light check can discriminate the two |

`globals.css`'s token comment is updated: it scoped its measurements to "the row's only two
backgrounds", and there are three surfaces now.

**Unit gate — `kickWarning.test.ts`, 11 tests, all green**, covering: the delay pinned above
sonner's `TIME_BEFORE_UNMOUNT`; immediate raise when nothing was dismissed; **no delay when the tap
dismissed nothing** (the reason the stamp is conditional); the deferred raise in the AC's own verify
case; partial windows; newest-tap-cancels-pending; a mid-defer re-tap not re-stamping; only the
newest of several pending raises firing; and an auto-close opening the same window.

**Mutation table — 6 mutants over `kickWarning.ts`, all RED:**

| # | Mutant | Result |
|---|---|---|
| 1 | `TOAST_RERAISE_DELAY_MS` 400 → 200 | RED, 5 of 11 failed |
| 2 | tap-clear does not cancel a pending raise | RED, 1 failed |
| 3 | stamp the dismiss unconditionally | RED, 3 failed |
| 4 | auto-close does not stamp the window | RED, 1 failed |
| 5 | `scheduleKickWarning` does not cancel a pending raise | RED, 1 failed |
| 6 | drop the `Math.max(0, …)` floor on the wait | RED, 7 failed |

Restored by file copy, `shasum` verified (`388d751b…`).

`pnpm typecheck` exit 0. `pnpm test` — 32 files, 465 tests, green.

### Step 2 — the browser half *(2026-08-02)*

**`gate-kick-failure` rebuilt.** Its reader was `visibleLabel()`, walking the Refresh button's
non-`sr-only` children; it is now `warningText()`, scoped by `data-type="warning"` — never
positionally, since sonner prepends and every tap in this gate also raises the read's toast. Case 1's
accessible-name block is INVERTED: it required the name to compose "Refresh" + the failure with a
separating space, and now requires the name NOT to carry the failure, because a name still carrying
it would mean the label render survived the move.

New cases: **1b** the warning styling (`data-type="warning"` plus the glyph's computed contrast),
**1c** the single-id no-stacking count, **7** the 200ms re-raise, **8** the one-clock check under a
user dismissal. Case 2 gained the one-clock check under auto-expiry.

**Gate: PASS.** Measured, from the run's own log:

```
   (warning glyph rgb(138,90,16) on rgb(255,255,255) → 5.91:1)
   (visible for ~4168ms — band is 2000-10000ms)
   (enqueue failure visible for ~4260ms — band is 2000-10000ms)
   (mid-read visible for ~4245ms)
gate-kick-failure: PASS
```

**Two gate defects found and fixed on the way, both in assertions written this step:**
- **Case 4 sampled the failure TEXT at a fixed instant** and failed against a correct build. It polls
  the toast's PRESENCE now and asserts a lifetime. Stronger, and immune to the shared id being
  rewritten mid-band by a late job outcome, which a text match reads as absence.
- **Case 8 checked for the toast's removal immediately** after the dismissal, racing the very
  two-frames-plus-200ms lag the 400ms constant exists for. It polls.

#### Mutation table — 10 mutants, ALL RED. Two survived the first pass; see below.

| # | Mutant | Result |
|---|---|---|
| (1) | render the outcome for every terminal status | RED — 1 (case 6's blind-client check) |
| (2) | render nothing for any outcome | RED — 15 |
| (3a) | make the warning permanent (`duration: Infinity`) | RED — 7, ceiling breached |
| (3b) | dismiss it in under a second (700ms) | RED — 2, floor breached, **lived 939ms** |
| (4a) | toolbar clear moved off the tap's first synchronous step | RED — 2, case 3 |
| (4b) | per-feed clear moved past the enqueue's `await` | RED — 2, case 5 |
| (5) | render the warning with no type/icon distinction | RED — 17 |
| (6) | a new toast per failure instead of one id | RED — 5 |
| (8) | no defer — dismiss then raise immediately | **RED — re-raise lived 106ms** |
| (200) | defer constant back to 200ms | **RED — re-raise lived 208ms** |

**⚠ (8) AND (200) SURVIVED THE FIRST RUN, AND THE FAULT WAS MINE, NOT THE MECHANISM'S.**
Case 7 asserted only that the re-raised toast APPEARED. Under the trap it genuinely does appear: the
merge preserves `delete: true`, but the entry is not removed until `deleteToast`'s
`setTimeout(TIME_BEFORE_UNMOUNT)` fires ~200ms later, so a poll looking for appearance catches the
flash and calls it a render. The contract is that the warning STANDS for the floor, which a swallowed
re-raise can never do. Case 7 measures a lifetime now, and the three runs are decisive:

| Build | case 7 re-raise lifetime | |
|---|---|---|
| pristine (400ms defer) | **4166ms** | green |
| mutant (8), no defer | **106ms** | RED |
| mutant (200), 200ms defer | **208ms** | RED |

**(200)'s 208ms is the review's argument turned into a measurement.** Round 2 reasoned that a raise at
exactly 200ms lands on a still-present `delete: true` entry every time; the toast lives 208ms and is
gone, which is that claim observed rather than argued. The 400ms constant is necessary, and now
empirically so.

**A defect in my own harness, recorded because it nearly manufactured a false record.** The first
batch could not distinguish a SURVIVING mutant from one that was never applied: its edit script
asserted its anchor, but a raised assertion still let the run proceed against unmutated code and
report GREEN. That is the `verify-edits-landed-on-disk` failure class one layer up. When (8) came
back green I checked the file before believing it. The re-run prints the mutated lines before every
run, so an unapplied mutant is visible in the log rather than indistinguishable from a survivor.

**Mutant (1)'s single kill is thin and its proper home is elsewhere.** It is caught only by case 6's
"the client is still blind to it" assertion, incidentally. `gate-kick-quiet` is the gate that owns
absence for `ok`/`all-throttled`, so (1) is re-run against it in Step 6 rather than resting on one
incidental kill.

`pnpm typecheck` exit 0. `pnpm test` — 465 tests green. All mutated files restored by file copy,
`shasum` verified.

### Step 4 — AC 19's gate measures the toast *(2026-08-02, code)*

`gate-kick-outcome-latency`'s `visibleLabel()` walked the button's non-`sr-only` children and can
never match now that the label is a constant — it would have returned "Refresh" forever and the gate
would have sat at its 90-second bound reporting no delivery. Re-pointed to `visibleWarning()`,
scoped by `data-type="warning"`. The measurement is unchanged in kind: still the visible render, still
not the live region. **Not yet run** — recorded here because the edit landed with Step 2's batch.

### Step 6 — gate set, partial *(2026-08-02, code)*

Edited, not yet run:
- **`gate-kick-quiet`** — its watcher sampled the button's text for a status, which the constant label
  can never carry again, leaving the assertion permanently vacuous. It reads the warning toast now,
  falling back to the label. Its zero-toast count is scoped to warning toasts, since the read
  legitimately raises one on every tap.
- **`gate-pwa-touch`** — `settleToast` and its zero-count are scoped to `.riverbed-read-toast`; a
  stray warning would otherwise break the count outright and read as a defect in the touch net.
- **`gate-read-answers`** — both positional sites scoped to the read axis (`settledToastText` at
  `:149` and the wait at `:162`, the one Step 1 deliberately left here).
- **`gate-mark-all`** — the comment at `:155-157` said the visible text "moved into the Refresh
  button's label". Corrected, and its own "this note has been wrong once, in both directions" warning
  updated to record that this is the THIRD state.

### Step 3 — the floor on a coarse pointer *(2026-08-02)*

**Built.** `nextKickWarningDuration()` alternates the raise duration by 7ms, tracked in a module-scope
flag for the reason design decision 4 gives — the toolbar and per-feed paths share the id, so a
per-caller copy would let two interleaved raises pick the same value and skip the re-arm. `reader.tsx`
uses it in place of the constant.

**Unit gate — 4 new tests (15 total, green).** The one that matters imports the REAL `toastStateKey`
rather than restating its formula, and asserts the key differs across two raises carrying identical
text. A second test states the defect directly: with a constant duration the key does NOT change.
Two more pin both alternatives inside AC 34's 2s-10s band.

**Mutants, all RED, and each verified to have landed on disk before its run:**

| Mutant | Result |
|---|---|
| return a constant duration (net never re-arms) | RED — 2 of 15 |
| jitter of 0 | RED — 2 of 15 |
| jitter of 9000 (leaves the band) | RED — 1 of 15 |

#### ⚠ PLAN DEFECT: Step 3's browser gate cannot be staged, because the defect is NOT REACHABLE

The plan's gate is "a coarse-pointer case proving a second identical failure **raised on the standing
id** is still on screen 2 seconds after its own appearance", with mutant (7) reddening it at ~1.0s.
That case cannot be constructed against this build, and the reason is structural rather than a
staging difficulty. Three things checked at source rather than assumed:

1. **The touch net consumes `useSonner()`, and that hook's subscribe handler FILTERS a dismissed
   toast out of its array immediately** (`toasts.filter((t) => t.id !== toast.id)` inside a
   `flushSync`) — unlike the Toaster's handler, which stamps `delete: true` and keeps the entry. So a
   dismissal really does remove the entry the net tracks, its cleanup loop `drop`s the timer, and the
   next raise arms from scratch.
2. **Every raise site is preceded by a tap-clear.** Both `Could not start a refresh` raises sit in
   `kickRefresh`, immediately after its `clearKickStatusForTap()`; the `Could not reach some feeds`
   raise sits in the outcome consumer, reachable only after a tap that set `awaitingJobId` — and that
   tap cleared.
3. **The outcome consumer clears `awaitingJobId` unconditionally**, so one kick delivers at most one
   outcome.

Together: a second raise of the SAME text onto a STANDING id, with no dismissal between, has no path
through the current UI. The re-arm is therefore **defensive**, guarding a call path that does not yet
exist, and a browser gate asserting it would be asserting against a state the app cannot enter.

**What this phase does instead, stated so the gap is a decision and not an omission:**
- the **unit** tests above carry the proof, and they test the real `toastStateKey`, so they bind to
  the actual net rather than to a restatement of it;
- **Step 7 item 4 keeps its iPhone check** ("two failures in a row"), which is the only place a real
  coarse pointer runs the net at all;
- **mutant (7) is recorded as not executed in a browser**, with this reachability analysis as the
  reason. It is not silently dropped, and it is not claimed as passed.

If a later phase adds a raise path that skips the tap-clear — a poller-driven warning, say — this
becomes reachable and the browser case becomes both stageable and necessary.

### Step 4 — AC 19 re-closed *(2026-08-02, run)*

`node scripts/gate-kick-outcome-latency.mjs` — exit 0, all assertions passed:

```
ok: AC 19: the terminal outcome reached the client within 5s of the job reaching it
    (1540ms; job at +159ms, visible at +1699ms)
```

**AC 19's closure is restored**, and this time the number is measured against the surface the AC's
own text now describes. Phase 7's 1581ms was taken through a label that no longer exists.

### Step 6 — the rest of the gate set *(2026-08-02, run)*

| Gate | Result |
|---|---|
| `gate-kick-quiet` | PASS |
| `gate-read-answers` | PASS |
| `gate-mark-all` | PASS |
| `gate-pwa-touch` | PASS |

**Mutant (1) re-run against its PROPER gate, and it reds there — 4 failures.** Step 2 recorded that
(1)'s only kill in `gate-kick-failure` was incidental (case 6's blind-client check). `gate-kick-quiet`
is the gate that owns absence for `ok`/`all-throttled`, so (1) belongs to it:

```
FAIL: ok: 'ok' rendered NO live region at any point (32 sightings)
FAIL: ok: 'ok' never rendered a status, in the toast or the label (saw "Could not reach some feeds")
FAIL: all-throttled: 'all-throttled' rendered NO live region at any point (32 sightings)
FAIL: all-throttled: 'all-throttled' never rendered a status, in the toast or the label (saw "Could not reach some feeds")
```

The two `never rendered a status` failures are caught by the watcher this step RE-AIMED at the toast.
Before that edit it sampled the button's text, which the constant label can never carry — so those
two assertions would have been permanently vacuous and (1) would have died on the live-region
assertions alone. The re-aim was load-bearing, not cosmetic, and this run is the proof.

Mutation applied and **verified on disk before the run** (the harness lesson from Step 2), restored
by file copy with `shasum` matched.

### Step 5 — the mark reaches the feed page *(2026-08-02)*

**Built.** A scope strip above the action bar in the main pane, rendering `scopeLabel()` — which had
been defined since it was written and never called, so nothing on screen named the scope at all.
`scopeFailing()` gates the mark to feed scope; the strip itself renders for every scope. Order in the
pane is now **scope name → action bar → list**, per Nick's "feed at the top of the buttons".

Comments corrected: `FailingMark.tsx`'s "ONE COMPONENT, TWO SURFACES" is now three, with each
surface's reason stated; `globals.css`'s token note was already corrected in Step 2;
`walkthrough-phase6.mjs`'s `--mark` and `--heal` output told Nick to check exactly two surfaces and
now enumerates three, including the healthy-feed and folder/`All` inverses.

**Gate — `gate-feed-health` extended, PASS:**

```
ok: strip: renders at `All` scope
ok: strip: names the All scope (got "All")
ok: strip: NO mark at `All` scope — no rollup
ok: strip: still renders with a feed scoped
ok: strip: names the scoped feed (got "Health dead")
ok: strip: the MARK renders while a failing feed is the scope (AC 38 surface c)
ok: strip: the mark carries its meaning as text (got "Cannot be reached")
   (strip mark rgb(138, 90, 16) on rgb(251, 252, 253) → 5.76:1; plain --warning would be 2.86:1)
ok: strip: the mark clears 3:1 on the main pane background (got 5.76:1)
ok: strip: renders with a healthy feed scoped
ok: strip: NO mark while a HEALTHY feed is the scope
ok: strip: renders with a folder scoped
ok: strip: NO mark at FOLDER scope even though it contains a marked feed — no rollup
ok: strip: axe clean with a marked feed scoped (no serious/critical violations)
```

The contrast line carries its own discriminator: plain `--warning` would score **2.86:1** on this
background and fail, so the token choice is load-bearing here exactly as it is on the sidebar.

**Mutants — 4, all RED, each verified on disk before its run:**

| Mutant | Result |
|---|---|
| A — the mark is always drawn, ignoring scope health | RED — 3 (All, healthy, folder) |
| B — the mark is never drawn | RED — 1 (the positive case) |
| C — the strip renders ONLY when failing (not always-on) | RED — 1 (strip absent at `All`) |
| D — rollup: any failing feed marks every scope | RED — 3 |

Mutant C is worth naming: it builds the option Nick did NOT pick, so the always-on decision is itself
under test rather than assumed.

#### ⚠ THE STRIP BROKE `gate-density`, AND THE FIX WAS NICK'S CALL

The plan's Risks table predicted this and named `gate-density` as the real exposure. It fired:

```
FAIL: (a2) >= 7 comfortable rows fit in the visible pane at 1440x900 (list 709px / 104px = 6 rows)
```

`gate-grid` and `gate-chrome` both passed, which is what the plan predicted too — they measure item
alignment and the outer shell, neither of which a row inside the main pane's flex column moves.

The strip costs ~35px permanently (744px → 709px of reading area). It **cannot be shrunk into the old
budget**: holding 7 rows would need the whole row under ~16px. Three options, measured rather than
argued:
1. **only-when-failing** — restores 7 in the normal case; the action bar shifts down when a feed
   breaks. (The plan's own recorded fallback.)
2. **name inline on the action bar** — costs no height; the name then sits beside the buttons rather
   than above them, which is not what Nick asked for.
3. **keep always-on, lower the gate to 6.**

**Put to Nick with the measurement in front of him. He chose (3).** I recommended (1) and said so;
he reaffirmed always-on, so that is the decision and it is implemented. `gate-density`'s bound is now
6, with the whole reasoning written at the assertion it governs — including that the change is a
trade and not a gate that drifted.

**The lowered bound still discriminates**, which is what a relaxed bound has to earn: 709/104 = 6.8,
so a build losing another ~85px of reading area drops to 5 and reds it. That is arithmetic over the
numbers in the run's own log, not an estimate.

`pnpm typecheck` exit 0. `pnpm test` — 465 tests green.

### Full regression after Step 5 *(2026-08-02)*

Step 5 adds a permanent DOM row, so the whole affected set was re-run rather than trusted. **12 of 12
green, 0 failing assertions:**

`gate-refresh-read`, `gate-kick-failure`, `gate-kick-outcome-latency`, `gate-kick-quiet`,
`gate-read-answers`, `gate-mark-all`, `gate-pwa-touch`, `gate-feed-health`, `gate-density`,
`gate-grid`, `gate-chrome`, `gate-dots-a11y`.

### Step 7 — the attended pass ⏸ BLOCKED ON NICK *(needs desktop AND iPhone)*

Steps 1-6 are complete, committed and green. **This step cannot be run without Nick**, and it is not
a rubber stamp: the design checkpoint was explicitly waived, so this pass IS the visual gate, and two
of the three shapes AC 34 has taken were rejected at exactly this point.

**Setup (two commands):**

```
docker compose -f docker-compose.dev.yml up -d
ALLOW_LOOPBACK_FETCH=1 DEV_TRUSTED_ORIGINS="http://192.0.2.10:3000,http://198.51.100.20:3000" \
  pnpm dev --host
node scripts/walkthrough-phase6.mjs            # seed, then --subscribe / --arrive / --mark / --heal
```

**What to put in front of him, in order:**

1. **The warning toast.** Does the failure read as a MESSAGE now rather than as a broken button? Does
   it sit beside the read's own toast without fighting it? This is the change he asked for
   ("maybe the button isn't the place for that") and the first thing to confirm.
2. **The scope strip.** It names every scope and carries the mark only on a failing feed. Scope in
   and out of a marked feed, a healthy feed, a folder and `All`.
3. **All three surfaces of the mark**, including a **zero-unread feed in Manage feeds** — the case
   where the sidebar row does not exist at all.
4. **On iPhone specifically: two failures in a row.** This is the one thing no automated gate here
   covers, and Step 3's analysis is why — the coarse-pointer re-arm guards a path the desktop cannot
   reach, and the unit tests are the only other evidence.
5. **The density trade, which he decided but has not yet SEEN.** The scope strip costs one row: the
   list shows 6 comfortable rows at 900px where it showed 7. He accepted this on the measurement;
   this is the first time it is in front of him as a picture. If it reads worse than the number
   suggested, the recorded alternatives are only-when-failing or the inline name.
6. **The carried gap, stated correctly:** the toast names no scope, so a per-feed failure and a
   whole-scope failure read identically. AC 38's mark is the per-feed answer.
   **Do NOT hand him the old mobile-sidebar gap — the toast closed it.**

**On approval:** the DO-NOT-MERGE lifts and `/eng:review-code` runs over phases 7 AND 8. Phase 7's
commits have never been reviewed and must not merge unreviewed.
**A veto becomes a spec follow-up, not an absorbed edit.**

**If only one device is available:** record which surfaces were and were not covered rather than
closing the pass on partial coverage.

### Step 7 — RUN 2026-08-02. Approved, with one item found unrunnable.

**Nick's verdict: "Everything looks good."** Items 1, 2, 3, 5 and 6 all pass — the warning toast
reads as a message, the scope strip names every scope and marks only a failing feed, the mark appears
on all three surfaces, and the density drop to 6 rows was accepted on sight as well as on the number.

**A defect was found and fixed DURING this pass, which is the walkthrough doing its job.** "The toast
stacking isn't working, it just looks like there's an error and no success." Sonner collapses a stack
by default, so the read's answer was scaled to 0.95 and hidden behind the warning — and always the
read's, never the warning's, because sonner prepends. Fixed in `2953c30` with a regression case
(case 9) that asserts full scale and no overlap. Chasing it exposed the dismiss-frame hazard recorded
above.

#### ⚠ ITEM 4 IS UNRUNNABLE, AND THE APP IS RIGHT

Nick: *"No second error comes up."* Investigated rather than accepted or dismissed. From the dev
server's own log, his two taps:

```
21:26:06  scopeRefresh: … scope 1 feed(s) → failed (new items 0)
21:26:09  poll: skipping walkthrough-unreachable.invalid/f (manual) — fetched within the claim window
21:26:09  scopeRefresh: … scope 1 feed(s) → all-throttled (new items 0)
```

The second tap never re-fetched: the feed was inside its claim window, so the kick aggregated to
`all-throttled`, which AC 34 keeps **deliberately silent**. Correct behaviour, and the brief was
wrong to ask for it — two consecutive FAILURES cannot be produced by tapping twice.

**This corroborates Step 3's analysis from an independent direction.** Step 3 concluded from the code
that a second identical failure on a standing toast is unreachable (the hook the touch net consumes
drops a dismissed toast; every raise site sits behind a tap-clear). The claim window is a *second*,
server-side reason the state cannot occur. So the coarse-pointer re-arm guards a path that is
unreachable twice over, its unit tests are the right proof, and **item 4 is closed as
not-applicable rather than left as a gap** — a desktop-only pass is no longer a limitation here.

**DO-NOT-MERGE LIFTS.** Next: `/eng:review-code` over phases 7 AND 8 together.

## CLOSED — the `onDismiss` half of AC 34's "one clock" is now proven (2026-08-02)

**The one BLOCKING finding from `/eng:review-code` (2026-08-02, 1 blocking / 9 advisory) is closed.**
`gate-kick-failure` case 8 now performs a real swipe dismissal and measures it.

**What the finding was.** Case 8 claimed to prove that a USER dismissal clears the live region, which
is the second direction AC 34's "one clock, and it is the toast's" requires. It dismissed nothing. It
clicked `[data-close-button]`, which does not exist (`sonner.tsx` sets no `closeButton`; sonner's
default is false), and fell back to an Escape keydown sonner ignores (its handler tests `event.code`,
requires focus inside the toaster, and only calls `setExpanded(false)`). The toast auto-expired and
the case passed on the path case 2 already covers. A build with `onDismiss` removed passed it
unchanged.

**Why the second attempt failed, corrected twice.** That attempt concluded "Playwright's synthesized
mouse input is not reaching sonner's pointer swipe handlers." That is false. Instrumenting
`pointerdown`/`pointermove`/`pointerup` on the document showed every event arriving with
`pointerType: "mouse"`, `isPrimary: true`. There are **two** real causes, and the first write-up of
this fix got the first one wrong as well. Both were then measured directly rather than reasoned about:

1. **The toast is still sliding in.** Sonner renders a bottom-anchored toast at `translateY(100%)` and
   animates it up over 400ms once `data-mounted` flips. Sampled every 60ms in a 900px viewport, the
   box walks top `875 → 864 → 845 → 833 → 827 → 823` and settles at 823. Early in that walk the
   lower half of the toast is below the viewport, `elementFromPoint` returns null, and every pointer
   event lands on `<html>`. The first version of this fix blamed `expand` and the size of the stack.
   Wrong: a SETTLED toast is always comfortably in view, and the round-2 review was right to reject
   that reading. The variable is *when the gate measures relative to the enter transition*.
2. **The drag was starting on the toast's text.** Sonner's `onPointerMove` returns early whenever
   `window.getSelection().toString().length > 0`. A drag that begins on the message selects it on the
   first move, so every later move is ignored, `--swipe-amount-x` stays `0px`, and `pointerup` reads
   it as under the 45px threshold. Measured side by side: grabbing the centre gives
   `ax=0px, selectionLen=6` and no dismissal; the same gesture from the toast's padding gives
   `ax=200px` and the toast goes in ~170ms.

**The fix, in `gate-kick-failure` case 8:**

1. **Wait for the box to stop moving** before grabbing (two consecutive samples within 0.5px). This
   is a flake guard, not a guarded invariant — removing it fails only on timing draws, so no mutant
   is claimed for it and the doc says so.
2. **Grab the toast's own bottom-left padding**, not its centre, so no text selection can form. This
   is also where a thumb lands on a real swipe.
3. **A hit test asserted BEFORE the gesture** — `elementFromPoint` must resolve inside a
   `[data-sonner-toast][data-type="warning"]` and must not be a `BUTTON` (sonner's `onPointerDown`
   returns early on one, so an action button added later would swallow the swipe silently).
4. **The proof of the swipe is taken from sonner, not inferred from the outcome.** A missed gesture
   and a broken `onDismiss` both end with the toast gone and the region still set, which is the
   ambiguity that let two earlier versions mislead. A `MutationObserver` installed BEFORE the gesture
   records `data-swipe-out="true"` on the warning toast, which sonner stamps only inside the
   `onPointerUp` branch that clears `SWIPE_THRESHOLD` and calls `toast.onDismiss`.
5. **The measurement window is 1500ms**, well below the toast's ~4s duration, so `onAutoClose` cannot
   rescue a build whose `onDismiss` is missing. The clock starts AFTER the gesture, so the numbers
   below are the app's latency and not Playwright's round trips.
6. **The pointer is parked at (8,8) afterwards, and the observer is disconnected with it.** The park's
   first stated reason was wrong: the drag does not leave the toaster. The toaster and the toast both
   span x 900-1256 in this viewport and a 200px drag from x≈906 ends at x≈1106, still on the toast,
   so no boundary event fires at all and `expanded` stays latched simply because the pointer is still
   resting there. That makes the park more necessary, not less — `expanded` pauses every toast's
   duration timer. Cases 9 and 10 reload first, so nothing breaks today; this keeps it that way for a
   case inserted here later.

**Measured on the restored build: the toast goes ~192ms after the gesture and the live region clears
~2ms after it. Full gate: 60 ok, 0 FAIL, exit 0.**

**Mutation evidence. Each app mutant was verified on disk AND in the served module before its run —
Vite's watcher does not fire in this checkout, so the dev server was restarted for each one.**

| Mutant | Result |
|---|---|
| Remove `onDismiss: done` from `raiseKickWarning` (`reader.tsx`) | **RED, and on exactly one assertion** — `FAIL: case 8: the live region shares the TOAST's clock`. The swipe-out observer and the toast-gone assertion both stayed green (toast gone ~200ms), which is the discrimination that matters: they measure the gesture, this one measures the app. |
| Aim case 8's grab at the toast's text centre instead of its padding (the gate's own guard) | **RED** — `FAIL: … sonner accepted the gesture as a swipe`, then both outcome assertions. Deterministic: the selection forms on every run. This replaces the earlier "remove the viewport clamp" row, which the round-2 review correctly identified as a timing draw rather than a property. |

Restored by file copy in both cases, `git status` clean afterwards, and the gate re-run green on the
restored build (60 ok / 0 FAIL). `pnpm typecheck` exit 0; `pnpm test` 471 passed.

**Round-2 advisories folded in rather than deferred:** the `viewportSize()` null dereference is gone
with the clamp; the `BUTTON` exclusion is in the hit test; the reported latencies are measured from
after the gesture; and the latched-`expanded` hazard is closed by parking the pointer.

**Round 3 returned 0 blocking / 4 advisory, and all four are folded in too.** Round 3 independently
corroborated the corrected geometry (settled top 823 plus sonner's 24px `VIEWPORT_OFFSET` gives a 53px
toast, so `translateY(100%)` puts its centre at 902.5 — exactly the y≈903 the earlier write-up
measured and misattributed), and it verified the `MutationObserver` proof at source: `setSwipeOut` has
one call site, in the same `onPointerUp` branch that calls `toast.onDismiss`, and a filtered observer
cannot see React's initial render value. What it found:

1. **Only one of the two outcome assertions had the `grab !== null` guard.** On the no-grab path the
   live region is already empty, because the toast auto-expired during the settle poll — so that
   assertion printed `ok:` in a run where nothing was dismissed. Both are guarded now. This is the
   same false-transcript shape the case has already been misread from twice, which is why it was
   fixed rather than carried.
2. **The pointer-park comment described a gesture the gate no longer performs** (see point 6 above).
3. **The settle predicate compared position but the grab is computed from `box.height`.** Width and
   height are now compared too, so a warning toast that grew a description could not settle its
   position one render before its size and send the grab back onto the text.
4. **The observer was never disconnected.** It is torn down with the park.

## Review log

**2026-08-02 — changes requested — 7 blocking / 2 advisory.** Independent review-plan pass. All nine
applied; the two that changed what gets BUILT are recorded here because a later reader will not see
them in the diff as decisions.

1. **B3 — design decision 3 did not work, and the spec's own remedy list is why.** The plan had
   picked "dismiss only when a warning actually stands"; that branch is a no-op when nothing stands
   and still fires the 200ms trap when one does, which is the exact case the AC's Verify clause
   tests. Verified at `node_modules/sonner/dist/index.mjs` (2.0.7) by reading `dismiss`, the
   Toaster's `delete: true` stamp and `create`'s already-exists merge — not taken from the
   reviewer's claim, which is the third time this project has had to re-derive a sonner fact.
   Switched to the spec's other named shape, **defer the raise past the window**, with the wait
   explicit rather than incidental.
2. **B6 — the scope strip's own visibility was unspecified**, readable as always-on or
   failure-only, with materially different layout-gate exposure. Put to Nick, who answered on
   placement ("feed at the top of the buttons") without picking. Built as **always-on with the name
   above the action bar**, since that is the reading where his placement is a stable layout;
   assumption flagged in design decision 1 and reversible until Step 5 starts.

The other five blocking were precision defects, each verified against the file before being
applied: the wait-site count (two here, the third in `gate-read-answers.mjs`), AC 30 listed as both
proven and open, `gate-mark-all.mjs`'s comment fix named by the spec but by no step, Step 7's
missing single-device fallback, and Step 2's gate omitting the one-clock assertion. Both advisories
applied too — the `reader.tsx:576-608` comment block added to Step 2's read-before-delete list, and
design decision 4 given an explicit tracking mechanism.

**These changes are substantial enough to need a second pass** — two of them replace a mechanism
and add always-on UI, which is new and least-examined material, exactly the shape that has produced
late defects on this spec four times. Round 2 reviews the EDITS, not the original plan.

**2026-08-02 — changes requested — 3 blocking / 2 advisory.** Round 2, same reviewer resumed so it
held what it had already flagged, and scoped to the round-1 edits. **All three blocking were defects
in round 1's own fixes**, which is the documented signal to stop after applying them:

1. **B1 — Step 2's prose still specified the mechanism design decision 3 had just rejected.** The
   decision was rewritten; the step an implementer actually builds from was not. The rejected
   sentence sat there verbatim. Applied.
2. **B2 — the defer constant was wrong, and deterministically so.** Round 1 wrote 200ms, reasoning
   from `TIME_BEFORE_UNMOUNT`. Removal is not `dismiss + 200ms`: `ToastState.dismiss` defers through
   a `requestAnimationFrame`, the Toaster's handler wraps its `delete: true` write in a second one,
   and only then is `removeToast` scheduled at 200ms. Re-traced in the bundle before accepting the
   finding. A raise at exactly 200ms lands early **every time**. Now a named 400ms constant with a
   mutant proving 200 reds the case.
3. **B3 — no rule for a re-tap arriving while a raise was still deferred.** Now stated: every tap
   updates the timestamp, a pending raise is cancelled rather than rescheduled, newest wins.

Both advisories applied — the module-scope ref's remount behaviour stated as accepted rather than
fixed, and the Risks table corrected where it named three layout gates as exposure when only
`gate-density` measures anything the strip can move.

**2026-08-02 — approved — 0 blocking outstanding. NOT a clean-round approval, and that is
deliberate.** Two passes is the cap, and both rounds found real defects that changed what gets
built — round 2's were all in round 1's fixes, which is the documented point at which further
rounds review the patching rather than the plan. Three things are therefore carried into
implementation rather than settled on paper, each with a mutant that decides it:
- the 400ms constant (mutant: 200 must red the 200ms case);
- the always-on scope strip, built on a stated reading of Nick's placement note rather than an
  explicit choice between always-on and only-when-failing (reversible until Step 5 starts);
- `gate-density` under a permanently taller main pane.
A third review round was not bought. The mutants are cheaper and decide it definitively.
