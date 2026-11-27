---
title: Phase 6 (spec Phase E) — Refresh answers the question it was asked
status: approved
spec: ../../specs/riverbed-background-poll-refresh.md
asana: 1217091842776339
phase: 6
created: 2026-07-31
updated: 2026-07-31
---

# Phase 6 (spec Phase E) — Refresh answers the question it was asked

**Numbering note, because the spec and the plan folder disagree on purpose.** The spec groups its
ACs into lettered phases A-E; the plan folder numbers files 1..n. A→1, B→2, C→3, D→4, cross-phase→5.
This file is the spec's **Phase E** and the folder's **phase 6**. `phase: 6` in the frontmatter is
what PIPELINE.md reads; "Phase E" is what the spec's Review log calls it.

From Nick at the AC 31 walkthrough: *"it still went to checking, but is that necessary if it's
polling?"* It is not. Once Refresh is a read that puts articles on screen, narrating the background
kick reports on a job the user never requested, on top of a result already visible. So: **the read
answers; the kick stays quiet unless it failed.**

The spec text this phase implements took **eight review rounds** (5, 8, 11 as four ACs; then
7, 3, 1, 2, 0 as one). Read AC 34 in full before writing code, and read the Review log entries from
2026-07-31 before proposing anything it excludes — several superficially attractive ideas are
recorded there as withdrawn with the argument that killed them.

## AC ledger

- **Closes:** AC 34.
- **Re-closes:** **AC 19's 5-second outcome budget.** Phase 5 Step 5 closed it with
  `gate-kick-outcome-latency.mjs`, and the spec change voided that closure — the gate measures to a
  SUCCESS outcome, which AC 34 makes invisible. The budget itself survives, **scoped to failure
  inside AC 8's acceleration window**; Step 4 rebuilds the gate around a forced failure. Phase 5's
  ledger is left alone (see the cross-phase note below).
- **Does NOT close AC 31**, which phase 5 owns — but the spec re-scoped it to require a **Phase E
  walkthrough pass**, and Step 7 here runs it. Recorded in both files so neither believes the other
  did it.
- **Open after this phase:** AC 27, 30, 31 (phase 5's, still mid-flight).

## ⚠ Cross-phase ordering — this phase must land BEFORE phase 5 finishes

Phase 5 is mid-flight, and two of its steps are invalidated by this one. Doing them in the wrong
order wastes both.

1. **Phase 5's Step 4 attended walkthrough must not run before this phase lands.** It is a
   walkthrough of the Refresh interaction, and this phase changes what a tap says, what a failure
   looks like, and removes a label. Walking Nick through the pre-Phase-E behaviour would be
   walking him through something about to be deleted — and this phase exists *because* the first
   walkthrough produced a scope change.
2. **Phase 5's Step 1 regression run (AC 27) must be re-run after this phase.** It reported 25
   gates green before this phase existed. This phase knowingly reds two of them
   (`gate-kick-outcome-latency`, `gate-mark-all`'s second-tap block) and repairs them in Steps 4
   and 5; the green run that closes AC 27 has to be the one taken afterwards.

Phase 5's Step 3 mutation table is independent and can proceed in parallel.

## Design questions this plan must resolve

The spec defers one mechanism here by design, after three review rounds each found a defect in the
mechanism the round before had prescribed (see the spec's round-11 entry — the spec was working
below its altitude, and the fix was to state the contract and hand the choice here).

1. **How does `gate-mark-all`'s second tap distinguish its own outcome from a leftover of the
   first?** *(AC 34's gate block; owner: this plan, at Step 5.)*
   **The contract:** by something other than the rendered outcome TEXT. That constraint is created
   by this phase — today the two taps discriminate by rendering *different strings* (`failed` →
   "Could not reach some feeds", then `all-throttled` → "Up to date"), and AC 34 deletes every
   rendered outcome string but the failure one, so both taps become textually identical.
   **Candidate (a), and the spec notes it needs no app change:** assert the terminal element is
   ABSENT immediately after the second tap and then reappears. This phase's own tap-start clear is
   what makes that observable — clearing `kickStatus` unmounts the failure-only live region, and
   the next failure remounts it. The absence window is at least a second (read + enqueue + a 3s
   accel tick), so it is pollable.
   **Candidate (b):** key on the job id the gate already captures (`gate-mark-all.mjs:188-190`).
   This needs the id exposed in the DOM — the region carries only `data-testid` and `data-outcome`
   today, and In scope does not list that addition, so (b) costs an app change (a) does not.
   **SETTLED at `/eng:review-plan`, 2026-07-31: candidate (a), with a refinement that the original
   framing got wrong.** "Absent, then reappears" **never happens in this gate**, because tap 2
   provably resolves to `all-throttled` (the first tap's claim is still held,
   `pollFeeds.ts:77-80`) and this phase renders `all-throttled` as nothing. Nothing reappears. The
   correct re-derivation is:
   1. Assert the terminal element is **absent immediately after tap 2** — this proves the new
      tap-start clear ran and wiped tap 1's `failed` text.
   2. Poll **Mongo by `secondJobId`** (already captured from the POST response at
      `gate-mark-all.mjs:188-190`, not from the DOM) until that job's own row reaches a terminal
      status. **This is not new machinery — it is the polling loop already sitting at
      `gate-mark-all.mjs:193-204`**, so the re-derivation repurposes proven code rather than
      inventing a fragile substitute. `refresh-outcomes` is one row per USER
      (`scopeRefresh.ts:244-311`), with ownership transferred on the `pending` write at enqueue and
      the terminal write carrying the job's own id (`jobTasks.ts:79`), so keying on the job id is
      expressible against that row.
   3. Assert the element is **still absent** — tap 2's own outcome rendered nothing, as
      `all-throttled` must.
   **Falsifiable, which is the whole point:** the Step 3 mutant that skips the tap-start clear
   leaves tap 1's "Could not reach some feeds" on screen throughout, so assertion 1 reds. The
   identity check survives with its meaning intact — it now discriminates on *the job row the
   second tap created* rather than on a string the phase deletes.
   **Candidate (b) is ruled out**, per the spec's own note: it needs a `data-job-id` in the DOM
   that In scope does not list.

## What this phase changes in `src/`, enumerated

Re-grep rather than trusting these line numbers; two rounds running found this list short while it
read as complete, and Phase 3 moved two functions after a round-9 correction. Current as of
2026-07-31 against `feat/background-poll-refresh`.

| Site | Today | After |
|---|---|---|
| `reader.tsx:1022` | toast resolves to `'Checking your feeds'` when `arrived === 0` | `'Nothing new'`, discriminated on `arrived` |
| `reader.tsx:1016` + the `try` block | `fresh === null` (superseded) collapses into `arrived = 0` | superseded dismisses the toast with no message |
| `reader.tsx:529` | `setKickStatus(failed ? 'Could not reach…' : 'Up to date')` | sets nothing for `ok`/`all-throttled` |
| `reader.tsx:3254` | `refreshing \|\| awaitingKick ? 'Checking…' : (kickStatus ?? 'Refresh')` | `kickStatus ?? 'Refresh'` |
| `reader.tsx:3235` | spinner on `refreshing \|\| awaitingKick` | spinner on `refreshing` only |
| `reader.tsx:3294-3301` | live region on `(awaitingKick \|\| kickStatus)` | failure only |
| `reader.tsx:749-753` | `KICK_STATUS_VISIBLE_MS` auto-clear effect | **removed** — failures persist until the next tap, and nothing else sets `kickStatus` |
| `reader.tsx:998-1042` (`refreshScope`) | clears the label only at `:1056`, after the read | clears at the tap's first synchronous step |
| `reader.tsx:797-799` (`refreshFeed`) | already clears first, via `kickRefresh`'s `:1056` | **no change** — it already complies |
| `reader.tsx:172`, `:518` | `KICK_STATUS_VISIBLE_MS`, `awaitingKick` | both become dead; both are confined to `reader.tsx` |

**Stale comments falsified by this phase**, to fix in the same commits: `scopeRefresh.ts:58`,
`app-feeds.$id.refresh.ts:48`, `reader.tsx:169-171`, `:507-512`, `:557-570`, `:1017-1021`,
`:543-553`, `:745`, `:3238-3253`, `:3273-3280`, and in `scripts/`: `gate-kick-refresh.mjs:305`,
`gate-refresh.mjs:227`, **`gate-mark-all.mjs:184`** ("never sees 'Checking…'", added at
review-plan). This repo has twice been bitten by two build instructions living in one artifact; a
comment describing the deleted rendering is exactly that. **The list is the best current
enumeration, not a proof** — grep for the deleted strings at implementation time.

## Steps

Each step ends in ONE verifiable output that gates the next.

### Step 1 — The read answers  → AC 34, read axis

Change what a tap *says*, and nothing else. The kick is untouched here, so this step is
independently observable and independently revertible.

- Empty read (`arrived === 0`, list not null) → **`Nothing new`**, replacing `'Checking your
  feeds'`.
- Populated read → the count, as today. **The discriminator is `arrived`** (ids absent from the
  prior set, `reader.tsx:1016`), **not list length** — a full list with no arrivals is not
  "populated" and must not report `0 new items`.
- **Superseded** read (`loadUnread` returns `null`, `reader.tsx:828`) → **dismiss the toast, say
  nothing**. Today it collapses into `arrived = 0`, which under this AC would state "Nothing new"
  about a discarded response, for a scope the user may already have left.
- A **rejected** read keeps `'Could not refresh, try again'` and still enqueues its kick
  (`void kickRefresh()` at `:1041` sits outside the `try`/`catch`/`finally`). Unchanged; listed so
  it is not "tidied" away.

**A dot with an empty read is EXPECTED, not a contradiction to suppress.** Two documented paths
produce it (the cursor is taken before the list query, `unreadSummary.ts:339-358`; the probe omits
the read-state exclusion, `newItemsProbe.ts:157-160`). "Nothing new" is the honest answer in both,
and the dot clears on the same read. Do not add a reconciliation.

**Gate:** a browser gate drives three taps — one with a server-side insert beforehand, one with
nothing new, one superseded by a second tap mid-flight — and asserts the toast text in each case,
**discriminated on arrivals rather than list length** (the empty-arrivals-but-populated-list case
must be exercised explicitly, or the discriminator is untested). Each of the three assertions
mutation-proven.

### Step 2 — The kick goes quiet  → AC 34, kick axis (silence half)

`ok`, `all-throttled` and `pending` render nothing, in every channel.

- `reader.tsx:529` stops setting `'Up to date'`. **Only the `setKickStatus` call becomes
  failure-only — `setAwaitingJobId(null)` at `:530` stays UNCONDITIONAL.** Nesting both inside the
  same `if (failed)` is the natural careless refactor and would strand `awaitingJobId` for the
  full 100-second ceiling on every `ok`/`all-throttled`. It renders nothing either way once
  `awaitingKick` stops driving the UI, which is precisely why it would not be caught by eye.
- The merged `'Checking…'` ternary at `:3254` goes, leaving `kickStatus ?? 'Refresh'`. This is the
  vestigial label the walkthrough flagged: *"there is flicker between states… I think there's a
  vestigial step in there."*
- The spinner (`:3235`) tracks the READ only — it is the tap's acknowledgement, and the read is
  the part the user waits on.
- The live region (`:3294-3301`) narrows to failure only.

**The two axes must stay independent, and this is what the split buys.** The read owns the spinner
and the toast; the kick owns the label and the live region. Do not reintroduce a coupling: an
earlier spec draft put the new-items dot on the kick axis's Label column, which quietly made the
column a function of both axes.

**Gate:** a scope whose kick succeeds produces **no** label change, **no** live region, and **no**
toast beyond the read's own; likewise `all-throttled`. Mutant **executed and shown to fail**:
*"render the outcome for every terminal status"* must fail these absence assertions.

### Step 3 — Failure renders, visibly, and persists  → AC 34, kick axis (failure half)

The half that makes the silence honest.

- **Visibly means the label of the toolbar scope-Refresh control**
  (`data-testid="refresh-scope"`). The `sr-only` region stays as the *announcement* and is NOT
  the render — specifying failure into it alone would make it invisible to sighted users while
  both gates, which sample by presence, stayed green. **Assert on visible text, not element
  presence.**
- **Two failures render:** the job's `failed` ("Could not reach some feeds") and the **enqueue
  failing outright** ("Could not start a refresh", `reader.tsx:1067`, `:1077` — a non-ok kick
  endpoint or a thrown fetch). The second is local and synchronous, has no job id and no probe
  involvement, so no delivery bound applies to it.
- **Both persist until the next tap.** Remove the `KICK_STATUS_VISIBLE_MS` effect (`:749-753`) —
  once `ok`/`all-throttled` set nothing, it has no consumer. A 4-second window is a poor place to
  put the only actionable message in the interaction.
- **The clear belongs to the TAP, not the read.** Every Refresh tap clears the standing failure
  label as its first synchronous step. `refreshFeed` already complies (it awaits `kickRefresh`,
  whose `setKickStatus(null)` at `:1056` precedes its first `await`); `refreshScope` does not, and
  `:1056` must STAY because it is the per-feed control's compliant clear site.
- **Partial failure renders**, and the bound is honest: `aggregateOutcome` returns `failed` when
  ANY feed errored (`scopeRefresh.ts:65`), so one dead feed in a large scope says so on every tap.
  Nothing bounds its recurrence. Judged correct — a feed that cannot be reached is worth knowing.
- **Accessible name must still contain "Refresh"** while a failure shows. A name of failure text
  alone satisfies WCAG 2.5.3 on its own terms but breaks voice control ("click Refresh" stops
  matching the only control that refreshes).
  **MECHANISM, settled at review-plan 2026-07-31 — this was promised three times and never
  supplied, and the literal code target contradicts the requirement.** `kickStatus ?? 'Refresh'`
  *replaces* the affordance rather than adding to it, and the button (`reader.tsx:3228-3254`) has
  no `aria-label`, so its accessible name is its text content: during a failure that name would
  be the failure string alone, with zero occurrences of "Refresh" — failing the requirement this
  step claims to close.
  **Resolution: a visually-hidden "Refresh" that renders only while `kickStatus` is set**, placed
  before the label text — `{kickStatus && <span className="sr-only">Refresh</span>}`. Then:
  - idle → "Refresh" (+ "New items available" when dotted), unchanged and not doubled;
  - failure → "Refresh Could not reach some feeds" (+ the dot text when dotted).
  **Chosen over an `aria-label` deliberately:** `aria-label` *overrides* content, so it would
  silently swallow the dot's existing `sr-only` announcement (`reader.tsx:3266-3272`) and force
  this phase to recompose all three strings by hand — coupling the dot back onto the kick axis,
  which is exactly the coupling the two-axis split exists to prevent. The hidden-span form is
  additive and composes for free. WCAG 2.5.3 holds either way (the visible text remains a
  substring of the name).
- **A `failed` label with a live dot is reachable** and composes a name carrying all three parts
  (Refresh, the failure, "New items available"). Accepted; write the gate against it.

**Two frames that look like contradictions and are not** — both settled in the spec, recorded here
so they are not "fixed":

- *Kick outstanding AND failed simultaneously.* Two kicks can be alive (the toolbar button is
  disabled only while `refreshing`), so a first kick's `failed` can arrive on a 3s tick while a
  second's POST is in flight. **Failure wins**, which `kickStatus ?? 'Refresh'` delivers by
  construction once the merged ternary is gone.
- *A first kick's failure wiped by a second tap's `:1056` clear.* Two clears run per toolbar tap
  once the tap-start clear is added. Accepted: the second tap is already in flight and will report
  its own outcome.

**Gate:** a forced-failure scope renders the message **in the button label** (visible text); the
label survives past 4 seconds; the next tap clears it; a kick endpoint returning non-ok renders
`Could not start a refresh` in that same label; the accessible name contains both "Refresh" and
the failure text. Mutants **executed and shown to fail**: *"render nothing for any outcome"* must
fail the failure assertion; *"let the enqueue failure auto-clear on the 4-second timer"* must fail
the persistence assertion; *"clear the failure label anywhere later than the tap's first
synchronous step"* must fail the stale-label assertion, **asserted for the per-feed control as
well as the toolbar one**.

**Mutant siting — the two controls differ, and this is where a naive mutant reports a false
green.** For the toolbar control, moving the clear back to `kickRefresh` leaves a real window, but
it is AC 11's sub-second read, which `gate-refresh-read` measures in the hundreds of milliseconds
— a Playwright poll can miss it. Sample synchronously in-page, or slow the list response so the
read's duration is the window. For the per-feed control that same mutant **does not fail at all**,
because `:1056` already precedes the first `await`; its mutant must move the clear past the
enqueue's `await fetch`, where the window is AC 13's sub-200ms budget and needs the same in-page
sampling.

### Step 4 — Rebuild `gate-kick-outcome-latency` around a forced failure  → re-closes AC 19

The gate measures the budget as the time until the terminal element appears against a **working**
loopback fixture (`:60-88`, sampled at `:176`), so its outcome is `ok` — which this phase makes
invisible. Its "1510ms measured, mutant-proven" result no longer means what it says.

- **Keep the local fixture** (and its `ALLOW_LOOPBACK_FETCH=1` requirement); make it **fail**. A
  loopback fixture returning an error answers in milliseconds, so any budget breach the gate
  reports is the surfacing path and never the network — which is the property the original gate's
  header argues for at length, and the reason not to swap to a dead external host.
- **⚠ THE FIXTURE MUST FAIL IN TWO PHASES, NOT UNCONDITIONALLY** *(review-plan, 2026-07-31 — a
  literal reading of "make it fail" ships a gate that cannot run)*. `addFeedForUser`
  (`feedActions.ts:50-62`) **hard-fails the ADD itself** when the initial fetch errors, and the
  gate asserts `add.ok` then `process.exit(1)` on failure (`gate-kick-outcome-latency.mjs:136-149`).
  An always-failing fixture therefore kills the run at the subscribe step, before the measurement
  it exists to rebuild. Two workable shapes:
  - **serve success for the ADD, then flip the fixture to error** for the kick-triggered fetch
    that follows (a flag the fixture handler reads; the gate flips it after `add.ok`); or
  - **seed the feed via the admin REST API** instead of `/app-feeds/add`, which is how
    `gate-mark-all.mjs` sidesteps this entirely (`:63-68`) and never fetches at subscribe time.
  Either is fine; pick one and say which in the gate's header, because the next reader will
  otherwise "simplify" it back to an unconditional failure.
- **Keep the two-clock design**, which is the gate's real value: `t_job` sampled straight from
  Mongo when the outcome row leaves `pending`, `t_visible` when the client renders — both watched
  **concurrently from before the kick**, because polling them in sequence measures the gate's own
  scheduling.
- **`t_visible` moves to the button label's visible text**, since AC 34 makes the label the render
  and `[data-outcome="terminal"]` the announcement.
- Keep the `feedFetchClaims` clear (`:167`) — without it the kick is legitimately throttled and
  the job finishes in microseconds, a terminal outcome of the wrong kind. **Scope the delete to
  the fixture feed** rather than the unscoped `deleteMany({})` it uses today, which reopens
  AC 17's double-fetch race for any concurrent poll cycle or parallel gate.
- Budget: **5 seconds from the job reaching `failed` to the failure text being visible, with the
  acceleration window live.** Wall clock only — never import the interval constants; a gate that
  reads the value it is checking cannot fail.

**Gate:** the rebuilt gate green, the measured latency recorded in the Execution log, and a mutant
(delay the surfacing past the budget) shown to fail it.

### Step 5 — Re-derive `gate-mark-all`'s second-tap block  → settles design question 1

**Why it is invalidated, since it is not the obvious reason.** The gate creates a fresh user with
one subscription (`:106`) on an `.invalid` feed (`:66`), taps at `:143`, then taps again seconds
later (`:189`) — inside `CLAIM_WINDOW_SECONDS = 60` (`feedClaim.ts:27`). The first tap holds the
claim, so the second returns `{ throttled: true }` **before any network work**
(`pollFeeds.ts:77-80`) and `aggregateOutcome` yields `all-throttled`, not `failed`. This phase
renders that invisible, so `:231` fails and `:232`'s `expected` ternary carries `'Up to date'`, a
string this phase deletes.

**The first tap survives** — but its survival rests on an unpinned contract: `:161` selects
`[data-testid="kick-outcome"][data-outcome="terminal"]` and `:166` reads its text, so a narrowing
that drops `data-outcome` or renders something other than `kickStatus` would red it too. Keep the
attribute and the text.

**Its stale-outcome coverage is load-bearing and must be re-derived, not deleted** — the assertion
that the second tap shows ITS OWN outcome rather than a leftover is the only place that identity
check exists. Resolve design question 1 here.

**Gate:** `gate-mark-all` green end to end, its identity check re-derived on a non-textual
discriminator, and **a mutant proving the re-derived check can fail** — specifically, a build that
leaves the first tap's outcome on screen must red it. A re-derivation that passes either way is the
vacuity this step exists to prevent.

### Step 6 — Re-grep the gate set, run it, and fix the falsified comments  → feeds AC 27

- **Re-grep for gates tapping `refresh-scope`.** Eight do, as of 2026-07-31: the six AC 27's dated
  list predates (`gate-cold-arrival`, `gate-cursor-clock`, `gate-dot`, `gate-dots-baseline`,
  `gate-kick-outcome-latency`, `gate-refresh-read`) plus `gate-mark-all` and `gate-pwa-touch`,
  which it already names. Re-derive rather than trusting that; it is AC 27's own contract.
- **No other gate is expected to red**, established by grep in three review rounds: none asserts
  `data-outcome="pending"`, the `'Checking…'` label, or `'Checking your feeds'`;
  `gate-pwa-touch:201` samples `/refreshing/i` on the **retained** loading toast;
  `gate-refresh-read` is text-agnostic; `gate-dot:369` asserts only the absence of a digit in the
  label, which a failure string satisfies. **Verify rather than assume** — that phrase was written
  into this document once on a summary and was disproved three code hops later.
- Fix the twelve falsified comments listed above.

**Gate:** every gate that taps `refresh-scope` green (with the two rebuilt ones among them), the
grep output recorded in the Execution log, and no comment left describing the deleted rendering.

### Step 7 — The Phase E attended walkthrough  → AC 31's Phase E pass *(needs Nick)*

**Client dependency: Nick, on desktop AND iPhone.** Phase E exists because the first walkthrough
produced a scope change, so its own behaviour has never been seen.

Put in front of him, at minimum:

1. A tap with nothing new — does **"Nothing new"** answer the question the tap asked?
2. A tap with arrivals — the count still reads right.
3. A **forced failure** — is the message noticeable in the button label, and is persisting until
   the next tap right, or does it overstay?
4. The **accessible name** treatment from Step 3 — does "Refresh" surviving alongside the failure
   text read acceptably, and does voice control still reach the button?
5. The **known accepted gap**: the sidebar per-feed Refresh is silent on success, and its failure
   renders on the toolbar label — which on mobile sits behind the open sidebar he just tapped in.
   **Hand this to him as expected**, or he will report it as a defect.
6. **A second, subtler consequence of persistence, added at review-plan.** The toolbar and the
   per-feed control share one per-user outcome row, and the misattribution race that creates is
   already documented in-code (`reader.tsx:559-566`) and accepted. Until now a misattributed or
   stranded status self-healed in 4 seconds; with the auto-clear gone it sits until whichever
   control is tapped next. Same accepted race, longer-lived symptom — worth Nick seeing rather
   than discovering.

**Gate:** walkthrough notes recorded in the Execution log, with any veto turned into a follow-up
rather than absorbed silently.

## Traceability

| Spec AC (clause) | Proven by |
|---|---|
| AC 34 — empty read says "Nothing new" | Step 1 gate |
| AC 34 — count discriminated on arrivals, not list length | Step 1 gate (explicit populated-list-no-arrivals case) |
| AC 34 — superseded read renders nothing | Step 1 gate |
| AC 34 — `ok`/`all-throttled`/`pending` render nothing | Step 2 gate + mutant 1 |
| AC 34 — failure renders in the button label, on visible text | Step 3 gate + mutant 2 |
| AC 34 — both failures persist until the next tap | Step 3 gate + mutant 3 |
| AC 34 — clear at the tap's first synchronous step, both controls | Step 3 gate + mutant 4 |
| AC 34 — accessible name retains "Refresh" | Step 3 gate, asserting the COMPUTED accessible name of `refresh-scope` contains both "Refresh" and the failure text (the hidden-span mechanism in Step 3) |
| AC 34 — gates named as invalidated are repaired | Steps 4, 5, 6 |
| AC 19 — 5s budget, scoped to failure, window live | Step 4 gate |
| AC 31 (Phase E pass) | Step 7 |

## Risks

| Risk | Fallback |
|---|---|
| Mutant 4 reports a false green because its window is sub-second on the toolbar path | Slow the list response so the read's duration IS the window; sample in-page, never by Playwright poll. Named in Step 3 because this is the likeliest false green in the phase. |
| The `gate-mark-all` re-derivation is textually vacuous, passing either way | Step 5's gate requires a mutant that leaves the first tap's outcome on screen and must red. If neither candidate yields a falsifiable check, escalate rather than ship a green-either-way assertion. |
| Removing the `KICK_STATUS_VISIBLE_MS` effect strands a failure label if some path still sets `kickStatus` for a non-failure | Grep every `setKickStatus` call site before removing the effect. Six as of 2026-07-31: `:529` (the outcome consumer, changed in Step 2), `:575` (the wait ceiling), `:751` (the effect being removed), `:1056` (the per-feed-compliant clear, which STAYS), and `:1067`/`:1077` (the two enqueue failures). |
| Forcing a `failed` outcome proves flaky because the fixture is throttled rather than fetched | Scope the `feedFetchClaims` clear to the fixture feed and assert the job's stored status is `failed` (not merely terminal) before measuring. |
| Phase 5's walkthrough or regression run happens first and has to be redone | The cross-phase note above; check phase 5's Execution log before starting either. |
| Step 4's fixture fails at subscribe time and the gate exits before measuring | The two-phase fixture instruction in Step 4. This one already bit at review-plan on paper; treat an `add.ok` failure as the expected symptom, not an SSRF or env-var problem. |
| `toast.dismiss(toastId)` (Step 1's superseded case) behaves differently on a loading toast than expected | New usage for this codebase. Verify against the running app before writing the assertion; if it does not resolve the loading toast, resolve it to an empty-string success and assert on the absence of text rather than the absence of the toast. |

## Verification

Run before calling the phase done:

- [ ] `pnpm typecheck` exit 0
- [ ] `pnpm test` green (no unit test asserts the deleted strings)
- [ ] Steps 1-6 gates green, each with its run recorded
- [ ] All **four** AC 34 mutants executed and shown to fail, with the per-control siting from
      Step 3 honoured — not accounted for, executed
- [ ] Step 4's measured latency recorded, under 5s
- [ ] `gate-mark-all` green with a falsifiable identity check
- [ ] Every gate tapping `refresh-scope` green, grep output recorded
- [ ] No comment left describing the deleted rendering (twelve listed)
- [ ] `KICK_STATUS_VISIBLE_MS` and `awaitingKick` gone, or their remaining uses justified
- [ ] Step 7 walkthrough notes recorded
- [ ] `docs/HANDOFF.md` updated by `/eng:review-code`

## Execution log

### Step 1 — The read answers — **DONE 2026-07-31**

`reader.tsx:1014-1051`. Superseded reads now `toast.dismiss(toastId)`; the remaining branch
discriminates on `arrived` and says `'Nothing new'` where it said `'Checking your feeds'`.

**The plan's `toast.dismiss` risk is settled, by reading the installed source rather than assuming.**
`sonner@2.0.7` (`dist/index.mjs`): `dismiss = (id) => { if (id) { this.dismissedToasts.add(id);
requestAnimationFrame(... subscriber({ id, dismiss: true })) } ... }` — it emits an explicit dismiss
for that id **regardless of the toast's type**, so it resolves a loading toast where `toast.message`
would wedge it. It also does not trip `touchAutoDismiss.test.ts`'s no-type-variant scan, whose regex
is `(?<![.\w])toast(?:\.message)?\(` and does not match `toast.dismiss(`. The fallback in the Risks
table was not needed.

New gate `scripts/gate-read-answers.mjs`, 12 assertions, green:

```
ok: the scope is populated before the tap (4 rows)
ok: case A: a populated list with no arrivals says "Nothing new", not a count (got "Nothing new")
ok: case A: the no-arrivals message carries NO number — list length is not the discriminator
ok: case B: 2 arrivals report exactly "2 new items", not the list size (got "2 new items")
ok: case C: the interception actually fired (2 reads) — without this the case is untested
ok: case C: a superseded read does NOT claim "Nothing new" about a discarded response (got null)
gate-read-answers: PASS   (exit 0)
```

**Mutation table — all three executed and shown to fail.** Restored by FILE COPY after each, never
`git checkout --`, per the repo rule; the restore was diffed against `HEAD` to confirm only the
Step 1 change remained.

| # | Mutant | Result |
|---|---|---|
| 1 | `'Nothing new'` → `'Checking your feeds'` | **RED**, 1 failure — `case A ... (got "Checking your feeds")` |
| 2 | `arrived = fresh.filter(...)` → `arrived = fresh.length` | **RED**, 3 failures across A and B — A got `"4 new items"`, B got `"6 new items"` |
| 3 | superseded branch disabled (`if (false)`), collapsing to `arrived = 0` | **RED**, 1 failure — `case C ... (got "Nothing new")` |

Mutant 2 reding **both** cases is the evidence that matters: it is the one an implementation keyed
on list length would ship, and case A alone catches it. Case C's route-fired assertion (`2 reads`)
is there because phase 4 shipped a gate whose `page.route` never fired at all — the context uses
`serviceWorkers: 'block'` AND asserts the interception happened, cause and effect both.

`pnpm typecheck` exit 0. `pnpm test` **442/442 across 29 files**.

### Step 2 — The kick goes quiet — **DONE 2026-07-31**

Four sites: the outcome consumer now sets `kickStatus` only on `failed` (`reader.tsx:535`) with
`setAwaitingJobId(null)` left unconditional as the plan requires; the merged
`refreshing || awaitingKick ? 'Checking…'` ternary is gone, leaving `kickStatus ?? 'Refresh'`; the
spinner tracks `refreshing` only; the live region renders on `kickStatus` alone, keeping its
now-single-valued `data-outcome="terminal"` because `gate-mark-all` selects on it.

New gate `scripts/gate-kick-quiet.mjs`, 13 assertions across `ok` and `all-throttled`, green.

**The mutant found a defect IN THE GATE, and that is the finding of this step.** The first version
polled the DOM once after a 7-second settle. Mutant 1 **passed** it — because a rendering
implementation shows the outcome and then has it wiped by the 4-second `KICK_STATUS_VISIBLE_MS`
auto-clear (still present until Step 3), so a single late sample sees a clean DOM and reports green
against precisely the build the gate exists to reject. **The verification tolerance has to beat the
defect's lifetime.** The gate now samples continuously from before the tap until well past the
outcome and asserts the status was never on screen at any point.

| # | Mutant | Against the first gate | Against the fixed gate |
|---|---|---|---|
| 1 | `if (failed) setKickStatus(…)` → `setKickStatus(failed ? … : 'Up to date')` (render every terminal status) | **GREEN — vacuous** | **RED**, 4 failures: `32 sightings` of the live region and `saw "Up to date"` in the label, in both cases |

**How the absence assertions are kept non-vacuous**, since "nothing rendered" is the easiest thing
in the world to pass by accident: each case first polls Mongo until the kick's own job row leaves
`pending` and asserts its terminal status is the one under test, and only then judges the DOM. A
build where the kick never ran would fail that anchor rather than sail through the absences.

```
ok: ok: the kick's job actually reached 'ok' in Mongo (got ok)
ok: ok: 'ok' rendered NO live region at any point (0 sightings)
ok: ok: 'ok' never put a status in the button label (saw null)
ok: all-throttled: the kick's job actually reached 'all-throttled' in Mongo (got all-throttled)
ok: all-throttled: 'all-throttled' rendered NO live region at any point (0 sightings)
gate-kick-quiet: PASS   (exit 0)
```

`pnpm typecheck` exit 0. `pnpm test` **442/442**. `gate-read-answers` still green (re-run, since
this step changed the same component).

### Step 3 — Failure renders and persists — **DONE 2026-07-31**

The `KICK_STATUS_VISIBLE_MS` effect and its constant are gone; `awaitingKick` is gone (nothing
renders off it any more, so `awaitingJobId` is now purely the consumption key); `refreshScope`
calls a new `clearKickStatusForTap()` as its first synchronous statement; and the button carries a
conditional `sr-only` `Refresh ` span so the accessible name keeps the affordance.

**The accessible name needed a separator, found by reading the gate's own output rather than by
assertion.** The first build computed `"RefreshCould not reach some feeds"` — one run-on token for
a screen reader, and nothing a voice command matches cleanly. The span now carries an explicit
trailing space (`{'Refresh '}`) and the gate pins it with `/Refresh\s+…/`.

New gate `scripts/gate-kick-failure.mjs`, 18 assertions across five cases, green. The fixture is
**two-phase** as review-plan required: it serves a valid feed until `add.ok`, then flips to erroring,
because `addFeedForUser` hard-fails the ADD on a fetch error and an always-failing fixture would
exit the gate before it measured anything.

**Mutation table — all four executed and shown to fail.**

| # | Mutant | Result |
|---|---|---|
| 2 | outcome consumer sets no status at all (render nothing for any outcome) | **RED**, 5 failures — visible label stayed `"Refresh"`, live region absent, accessible name lost the failure |
| 3 | reinstate the 4-second auto-clear | **RED**, 2 failures — **both** failure kinds, `"Refresh"` after 6s |
| 4 | drop `clearKickStatusForTap()` from `refreshScope` (clear at kick time, not tap time) | **RED**, 1 failure — `got "Could not reach some feeds"` mid-read |
| 4b | move `kickRefresh`'s clear past its first `await` (the only mutant the per-feed path can fail) | **RED**, 1 failure — case 5, `got "Could not reach some feeds"` mid-enqueue |

**Two gate defects were found by mutants 4 and 4b, and both are the same lesson the plan
predicted: the window has to be made real.** Case 3 first sampled 120ms after the tap and mutant 4
went **GREEN** — at this fixture the read resolves in tens of milliseconds, so the sample landed
after `kickRefresh`'s clear either way. The read is now held open 2 seconds via `page.route` so the
read's own duration IS the window. Case 5 needed the same treatment on `/app-feeds/kick-refresh`,
since AC 13 budgets the enqueue under 200ms. Both cases assert the hold actually happened
(`heldReads`/`heldKicks`), because an interception that never fires is this repo's most-repeated
false green.

**A third defect: an unguarded route handler crashed the run.** `route.continue()` on a handler
still sleeping when `unroute` fired threw `Route is already handled!`, which killed the process
after case 4's first assertion and left its persistence check unexercised — a crash that reads like
a pass if only the tail is checked. Every hold now guards its `continue` and drains before the
teardown.

```
ok: the kick's job actually reached 'failed' in Mongo (got failed)
ok: the failure renders in the button's VISIBLE label, not just the live region
ok: the accessible name separates the affordance from the failure (got "Refresh Could not reach some feeds")
ok: the failure PERSISTS past the old 4s auto-clear
ok: case 3: the read was actually held (1) — without this the window does not exist
ok: the next tap clears the standing failure at its FIRST step, not after its read (got "Refresh")
ok: an enqueue failure renders "Could not start a refresh" in the visible label
ok: the enqueue failure ALSO persists past 4s
ok: case 5: the PER-FEED tap also clears the standing failure at its FIRST step (got "Refresh")
gate-kick-failure: PASS   (exit 0)
```

`pnpm typecheck` exit 0. `pnpm test` **442/442**. All three phase-6 gates re-run green together
after the restore: `gate-kick-failure`, `gate-kick-quiet`, `gate-read-answers`.

### Step 4 — `gate-kick-outcome-latency` rebuilt — **DONE 2026-07-31 — AC 19 RE-CLOSED**

Four changes, keeping the two-clock design that was the gate's real value:

1. **The fixture fails in two phases** — serves until `add.ok`, then errors. Required, not stylistic:
   `addFeedForUser` hard-fails the ADD on a fetch error and the gate exits on `!add.ok`, so an
   always-failing fixture would have died before measuring anything.
2. **`t_visible` moved to the button's VISIBLE label**, with `sr-only` nodes excluded from the
   sample. Measuring the live region would let an implementation that announced failure only to
   screen readers post a passing latency while showing sighted users nothing.
3. **The terminal status is asserted to be `failed`**, not merely "one of the three". A run that
   produced `ok` would be timing an outcome AC 34 makes invisible.
4. **The `feedFetchClaims` clear is scoped to the fixture feed.** The unscoped `deleteMany({})` it
   used dropped every claim in the database, reopening AC 17's double-fetch guard for any
   concurrent poll cycle or parallel gate — a gate must not widen a race it is not testing.

```
ok: the kick's job reached a terminal outcome (failed)
ok: the failure became VISIBLE to the client, in the button label
ok: the forced-failure fixture produced 'failed' (got failed)
ok: the job finished INSIDE the acceleration window, so the budget applies (107ms of 90000ms)
ok: AC 19: the terminal outcome reached the client within 5s of the job reaching it
    (1592ms; job at +107ms, visible at +1699ms)
gate-kick-outcome-latency: all assertions passed   (exit 0)
```

**AC 19 is re-closed at 1592ms against a 5,000ms budget**, measured against a forced failure with
the acceleration window live — which is the budget's only remaining observable.

| # | Mutant | Result |
|---|---|---|
| 5 | wrap the failure render in `setTimeout(…, 6_000)` (surface past the budget) | **RED** — `7589ms; job at +109ms, visible at +7698ms` |

### Step 5 — `gate-mark-all`'s second tap re-derived — **DONE 2026-07-31 — design question SETTLED**

Candidate (a), refined at review-plan, implemented as three assertions:

1. the outcome element is **absent while tap 2 runs** — its read is held open 2s via `page.route`
   so the tap-start clear has a real window, since the read otherwise resolves in tens of
   milliseconds and the sample would land after `kickRefresh`'s own clear either way;
2. tap 2's **own job row is polled in Mongo by `secondJobId`**, never by user and never from the
   DOM — reusing the loop already in this gate;
3. the element is **still absent**, because `all-throttled` renders nothing.

Plus a new assertion that tap 2 really is `all-throttled`, so if the fixture ever stopped producing
it, assertion 3 would fail loudly rather than check the absence of a status that legitimately
renders.

**The run immediately found a second, older defect: this gate had no `serviceWorkers: 'block'`.**
The hold silently did not happen (`heldReads (0)`) — the reader registers a service worker and a
service worker proxies `fetch`, so `page.route` never fired. It was caught **only** because the
block asserts the hold occurred rather than trusting that registering it was enough. This is the
same failure that shipped a green gate against a known-broken build in phase 4. Context fixed,
matching three sibling gates.

| # | Mutant | Result |
|---|---|---|
| 6 | drop the `kickOutcomeJobId !== awaitingJobId` identity guard (the stale-consume defect this block was written for) | **RED** — assertion 3, `1 sighting(s)` |
| 7 | skip the tap-start clear | **RED** — assertion 1 |

Mutant 6 is the one that matters: it proves the re-derived check still catches the defect the old
textual check existed to catch, which is the whole point of not deleting the coverage.

```
ok: the second tap's read was actually held (1) — without this the window does not exist
ok: the second tap cleared the first tap's failure at its FIRST step, before its own read resolved
ok: the second kick reached a terminal outcome of its own (all-throttled)
ok: the second tap was throttled by the first tap's claim, as this fixture intends
ok: the second tap shows nothing of its own ('all-throttled' is silent) and no leftover from the first (0 sighting(s))
gate-mark-all: all assertions passed   (exit 0)
```

### Step 6 — Gate set re-grepped and run; falsified comments fixed — **DONE 2026-07-31**

**Re-grep** (`grep -rl "refresh-scope" scripts/*.mjs`), against the tree as it stands rather than
the plan's list: **eleven** gates now tap the control — the eight the plan predicted plus the three
this phase created. All eleven run green:

| Gate | Exit |
|---|---|
| `gate-read-answers`, `gate-kick-quiet`, `gate-kick-failure` (new this phase) | 0, 0, 0 |
| `gate-kick-outcome-latency`, `gate-mark-all` (rebuilt this phase) | 0, 0 |
| `gate-refresh-read`, `gate-pwa-touch`, `gate-dot` | 0, 0, 0 |
| `gate-cold-arrival`, `gate-dots-baseline`, `gate-cursor-clock` | 0, 0, 0 |

The six unmodified gates confirm the prediction that no other gate is red by AC 34 — `gate-dot`
asserts only the absence of a digit in the label (a failure string satisfies it), `gate-pwa-touch`
samples `/refreshing/i` on the **retained** loading toast, and `gate-refresh-read` is text-agnostic.
**Verified by running them, not by grep alone**, since this project has twice recorded a gate claim
it had not executed.

**Falsified comments fixed — nine, and the list needed re-deriving twice.** The plan named thirteen
sites; a grep for the deleted strings found the true set differed. Fixed: `scopeRefresh.ts:58` and
`scopeRefresh.test.ts:44` ("both surface 'Up to date'" → both are now silent);
`app-feeds.$id.refresh.ts:48`; `app-feeds.kick-refresh.ts:66` and `scopeRefreshPending.test.ts:11`
(a lost outcome now shows as **silence** rather than a stuck label — worth noting because that is
*harder* to notice, not easier); `gate-kick-refresh.mjs:305`; `gate-refresh.mjs:227` (the xkcd feed
became a local fixture in phase 5); `gate-mark-all.mjs:190` and `:160-163` (the outcome is no
longer transient, so the race that shaped that block is gone — the shape is kept, with the reason
restated).

`gate-mark-all.mjs:139-145` was **left alone deliberately**: it narrates what phase 3 corrected and
is accurate as history, not a claim about current behaviour.

`pnpm typecheck` exit 0. `pnpm test` **442/442 across 29 files**.

### ⛔ Step 7 walkthrough, 2026-08-01: **NICK REJECTED THE FAILURE RENDERING. DO NOT MERGE.**

**Verdict, in his words: *"it looks broken as it is, so we should not ship it like this."*** This
phase's commits are on `feat/background-poll-refresh` and are NOT to reach `main` until the
rendering is resolved. Everything else in the phase stands.

**What he approved:** the read's answer. `"Nothing new"` in the toast, on an empty tap — *"(good)"*.
That half of AC 34 is confirmed by use, not just by gate.

**What he rejected:** the failure PERSISTING in the button label until the next tap. A control whose
label stops saying "Refresh" indefinitely reads as a broken button rather than as a message.

**What he asked for instead:** *"that should be a warning icon next to the dead feed, no?"* — the
durable failure signal belongs on the FEED ROW, not on the shared toolbar control.

**Why this is the right diagnosis and not just a preference.** The spec review made the message
permanent for exactly one reason: it was the ONLY actionable failure signal anywhere, and a
4-second window is a poor place for the only actionable message (see AC 34's persistence bullet).
Nick's answer dissolves that argument rather than contradicting it — put the durable signal where
the fault actually is, and the transient one is free to be transient again. It also fixes something
the spec recorded as unbounded and accepted: *"nothing bounds its recurrence, and a permanently
unreachable feed will say so every time"*. A per-feed icon bounds it by construction.

**The constraint any amendment must respect, checked before proposing:** `consecutiveFailures` and
`lastStatus` exist on `Feeds` (`Feeds.ts:57-64`) — but **the kick is forbidden to write them.** Only
the scheduled poll cycle may (v1 AC 32's bookkeeping split, which AC 19's cron-liveness proof
depends on, and which this spec's Constraints restate). So an icon driven by that data reflects the
POLLER's view and appears within a poll cycle, not on the tap that failed. `computeUnreadSummary`
does not carry either field today (`unreadSummary.ts:16-20`), so the sidebar payload would need
extending. That is a real feature with its own design questions, not a one-line amendment.

**Sequencing recommendation, to Nick, not yet decided:** keep the persistence as-is on the branch
and flip the button to transient **in the same change that adds the icon**, so there is never a
build with no durable failure signal at all. The alternative — make it transient now, icon later —
ships a window where a dead feed is announced for four seconds and then never again.

**Next:** `/eng:review-spec` on an amended AC 34 plus a new per-feed-health AC. Per PIPELINE.md a
material scope change goes back to the spec; this is the second time this AC's walkthrough has
produced one, which is itself worth weighing before amending again rather than deferring.

**RESOLVED 2026-08-01:** the spec amendment ran rounds 13-15 (5/2/0 blocking) and is approved —
AC 34 becomes bounded transience, AC 38 adds the per-feed mark, shipping together. The work is
planned as [`phase-7-failing-feed-wears-the-mark.md`](./phase-7-failing-feed-wears-the-mark.md),
which re-closes AC 34's amended clauses and lifts this DO-NOT-MERGE on its attended pass. Phase 6's
read-axis work was approved at the same walkthrough and stands.

### Step 7 — the attended walkthrough — **BLOCKED ON NICK**

**Everything else in this phase is done, committed and green.** Steps 1-6 landed as six commits,
`5cb37a7` → `89eee12`. This step needs a person and cannot be self-reported.

**What is needed:** Nick, on **desktop AND iPhone**, walking the six items in Step 7 above. The two
that matter most are the ones no gate can judge:

- item 3 — is a persistent failure label right, or does it overstay?
- item 4 — does "Refresh" surviving alongside the failure text read acceptably, and does voice
  control still reach the button?

**Hand him items 5 and 6 as EXPECTED**, or they will be reported as defects: the sidebar per-feed
Refresh is silent on success and renders its failure on the toolbar label (which on mobile sits
behind the sidebar he just tapped in), and the shared per-user outcome row's misattribution race is
now longer-lived because the 4-second auto-clear is gone.

**The dev server must be started as `ALLOW_LOOPBACK_FETCH=1 pnpm dev`** to reproduce a failure
locally without a dead external host.

**AC 31 is phase 5's to close, not this phase's** — this is Phase E's own pass, which the spec added
because Phase E exists as a result of the first walkthrough.

## Review log

- 2026-07-31 — changes requested — 2 blocking / 4 advisory (review-plan, Sonnet, just-in-time).
  **The staleness axis came back exceptionally clean**: every line-number citation in the "What
  this phase changes" table, all 12 named stale comments, the six `setKickStatus` call sites, and
  the "eight gates tap `refresh-scope`" count were opened against the current tree and verified
  accurate. The AC ledger is consistent with the spec and all five siblings with nothing silently
  unowned, and the cross-phase ordering constraint is real (phase 5's Step 4 walkthrough is
  genuinely incomplete, so phase 6 can still land first).
  **B1 — Step 4's forced-failure fixture would have shipped a gate that cannot run.**
  `addFeedForUser` (`feedActions.ts:50-62`) hard-fails the ADD when the initial fetch errors, and
  the gate exits 1 on `!add.ok` (`gate-kick-outcome-latency.mjs:136-149`), so an
  unconditionally-failing fixture dies at the subscribe step before measuring anything. Step 4 now
  carries the two-phase instruction with two workable shapes.
  **B2 — the accessible-name requirement contradicted the plan's own code target, with no
  mechanism after three promises to supply one.** `kickStatus ?? 'Refresh'` *replaces* the
  affordance, and the button has no `aria-label`, so a failure name would contain no "Refresh" at
  all — failing the AC the Traceability table claimed Step 3 proved. Resolved with a
  conditional `sr-only` "Refresh" span, chosen over `aria-label` specifically because `aria-label`
  overrides content and would swallow the dot's own announcement, re-coupling the dot to the kick
  axis that the two-axis split exists to separate.
  **The open design question is SETTLED: candidate (a), refined.** The reviewer caught that the
  original "absent, then reappears" framing never happens in this gate — tap 2 resolves to
  `all-throttled`, which this phase renders as nothing, so nothing reappears. The re-derivation is
  absence after tap 2 → poll Mongo by `secondJobId` → assert still absent, which the Step 3
  tap-start-clear mutant reds. Candidate (b) stays ruled out.
  **Advisories applied:** `gate-mark-all.mjs:184` joins the stale-comment list; Step 2 states that
  `setAwaitingJobId(null)` stays unconditional (nesting it inside the failure branch strands
  `awaitingJobId` for 100s and renders identically, so nothing would catch it); Step 7 gains the
  note that persistence makes the already-accepted shared-outcome-row race longer-lived; and
  `toast.dismiss` on a loading toast is flagged as unverified library usage with a fallback.
- 2026-07-31 — **APPROVED** — 0 blocking / 0 advisory (review-plan re-review, Sonnet, on the fixes
  above). Each fix was traced through the real code paths it depends on rather than read as prose:
  **B1** — both offered fixture shapes work. Flip-after-`add.ok` is safe because `addFeedForUser`
  never calls `claimFeedForFetch` (claims live inside `fetchAndPersistFeed` only), so nothing
  touches the fixture between the add and the flip, and the synchronous favicon resolution
  (`feedActions.ts:148`) completes before `add.ok` returns rather than straddling it. The
  admin-REST shape avoids a subscribe-time fetch entirely, as `gate-mark-all` already demonstrates.
  **B2** — the button carries no `aria-label` and no wrapping tooltip, so the accessible name
  really is computed from content, confirming why `aria-label` was the wrong instrument. The
  conditional `sr-only` span yields exactly the claimed names, with no doubling when idle, and
  **breaks no existing gate**: all five checked read either the separate `kick-outcome` live
  region, the toast, or a regex/digit check on the button that an added text node does not disturb.
  **The settled design question holds end to end** — `refresh-outcomes` is per-user with the
  terminal write carrying the job's own id, so polling by `secondJobId` is expressible, and it
  reuses the loop already at `gate-mark-all.mjs:193-204`. The `all-throttled` premise for tap 2 is
  confirmed against the claim window and the gate's own tap spacing.
  All four advisory edits verified accurate against the code they cite.
  **Next: `/eng:implement-plan`.**
