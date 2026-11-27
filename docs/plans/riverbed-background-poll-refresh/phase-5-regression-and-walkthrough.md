---
title: Phase 5 — regression, mutation evidence and the attended walkthrough
status: approved
spec: ../../specs/riverbed-background-poll-refresh.md
asana: 1216891313044973
phase: 5
created: 2026-07-26
updated: 2026-07-31
---

# Phase 5 — regression, mutation evidence and the attended walkthrough

The closing phase. It proves the surfaces this work rewrote did not break the ones it did not,
that every new assertion can actually fail, and that the result feels right in Nick's hands —
which no scripted gate substitutes for.

Coarse by design; its just-in-time review will demand detail once phases 2-4 have shipped and
the real gate inventory is known.

## AC ledger

- **Closes:** AC 27, 28, 30, 31
- **Also closes, amended 2026-07-31:** **AC 19's 5-second outcome-latency budget.** Phase 3 owns
  AC 19 and its execution log closed it, but the budget clause was never measured in a browser —
  the only evidence was an indirect assertion on a rendered string. Step 5 below builds the
  missing measurement. Phase 3's ledger is left alone (it is committed and review-clean); this
  entry is where the gap is tracked, so the project cannot finish with an AC each phase file
  believed another had proven.
  **VOID as of the Phase E scope change** — Step 5's gate measures to a SUCCESS outcome, which
  AC 34 makes invisible. The budget survives scoped to FAILURE; phase 6 rebuilds the gate and
  re-closes it. Do not treat Step 5's recorded "1510ms, mutant-proven" as live evidence.
- **Open after this phase:** AC 34, and AC 19's budget clause. **This is NO LONGER the final
  phase** *(amended 2026-07-31, outside `/eng:review-plan`)*: this phase's own AC 31 walkthrough
  produced a scope change, the spec grew **Phase E**, and it is planned as
  [`phase-6-refresh-answers-the-question.md`](./phase-6-refresh-answers-the-question.md), which
  owns AC 34 and re-closes AC 19. **Phase 6 is now the final phase** and the one that may not
  leave an AC unowned.
- **Two of this phase's steps are invalidated by phase 6 and must run AFTER it**, or they get done
  twice — see phase 6's cross-phase note:
  - **Step 4's attended walkthrough.** Phase 6 changes what a tap says and what a failure looks
    like, so walking Nick through today's behaviour walks him through something about to be
    deleted.
  - **Step 1's regression run (AC 27).** Its 25-gates-green result predates phase 6, which
    knowingly reds `gate-kick-outcome-latency` and `gate-mark-all`'s second-tap block. The green
    run that closes AC 27 must be the one taken after phase 6 repairs them.
  - **Step 3's mutation table is independent** and can proceed in parallel.

## Design questions

None outstanding — phases 2-4 own all **five** (the spec carried nine until the 2026-07-27
redesign deleted four outright with the prefetch-and-merge model). This phase verifies that each
phase file recorded an answer, and flags any that was quietly skipped.

## Clarifications

### Session 2026-08-02

- **`gate-favicons` joins `gate-save` in Step 1's carve-out, on Nick's call.** The 2026-08-02
  re-run found it reproducibly red, and the failure was traced to a defect this branch does not
  own: a second upload of the same icon makes Payload write a `-1` filename and remove the old
  file, so a URL already handed out 404s. It reproduces on a clean slate, and
  `git log origin/main...HEAD` is empty for both `src/collections/Domains.ts` and
  `src/lib/faviconResolver.ts`. The only commit this branch has in that area is `8fee653`, which
  hardened the gate itself.
  **The carve-out is granted on the same grounds as `gate-save`'s and no wider: proven
  pre-existing, evidenced, and tracked elsewhere** (Asana `1217111955068438`). The fix belongs on
  its own branch off `main`, where the code lives, rather than widening a PR already at 91 files.
  **AC 27 closes with two named exceptions rather than one.** Both are recorded in Step 1's gate
  and in the execution log, so a later reader sees a decision rather than a gate that drifted.

### Session 2026-07-31

- **AC 28's fixture mechanism (Step 2).** review-plan found the local fixture server needed to
  get `gate-refresh` off its live `xkcd.com` fetch cannot be reached by the app at all —
  `isForbiddenIp` rejects every loopback/private range with no override reachable from outside
  the process (Phase 2 flagged this same blocker and deferred it here). **Resolved: a
  double-gated loopback allowlist** — `ALLOW_LOOPBACK_FETCH=1` AND `NODE_ENV !== 'production'`,
  both required, neither reachable by a real request path — over swapping to a different external
  host (still flaky, just less often) or leaving the live fetch as-is (never resolves AC 28).
  Applied into Step 2 (mechanics: where the bypass lives, the dev-server-restart requirement, the
  local fixture server, the mutation check that the bypass stays closed) and the Risks table.

- **AC 30's scope (Step 3).** An inventory of phases 2-4 at implementation time found the AC as
  written is not reachable in this phase. Across the 15 gate files and the new unit tests there
  are roughly **423 gate `assert(` call sites plus ~250 unit `expect()`s**. Of those, only about
  **85-100 are already mutation-proven**, about **45-50 are explicitly flagged in the phase logs
  as unproven**, and roughly **270-290 have no record either way** — neither a mutant nor an
  admission that one is missing. At around three minutes per browser-gate mutant (edit, restart,
  run a 1-12 minute gate, restore) the literal "one row per assertion" reading is 15+ hours,
  most of it re-confirming assertions that are probably sound.
  **Resolved: risk-weighted, with an honest table.** Mutate the flagged-unproven set plus the
  highest-risk silent gaps, and give every remaining assertion a table row that records it as
  knowingly not mutated, with the reason. **This changes what AC 30 means** — from "every
  assertion was mutated" to "every assertion was either mutated or explicitly accounted for" —
  and the change is recorded here rather than absorbed silently, because a table that quietly
  omitted 270 assertions would claim coverage this phase did not do.
  The prioritisation is driven by a measured base rate rather than by taste: **every time anyone
  in this project actually mutated an untabulated assertion, roughly two in five proved
  vacuous** (phase 4 alone documents seven such cases). So the ordering is (1) read untabulated
  assertions for provable vacuity before spending any run budget, (2) `gate-cursor-clock` (16
  assertions, effectively none proven, and self-flagged twice as incomplete), (3)
  `gate-sidebar-dots`'s `RESTORE 3`/`RESTORE 4` paths (structurally different from the rest, and
  where rounds 4-6 kept finding defects), (4) `gate-manage-feeds` (29 assertions, zero named
  mutants, and it sat silently broken and unrun for an entire review round — a gate already
  proven capable of failing unnoticed). Explicitly NOT re-mutated: the `dotRule` core, which has
  had more adversarial attention than anything else here (9 review rounds, 15 blocking findings).

- **AC 19's 5-second budget was never actually gated (new Step 5).** The same inventory found
  that phase 3 claimed AC 19's "a terminal outcome reaches the client within 5 seconds of the job
  reaching it" but never measured it in a browser — the only evidence is an indirect assertion on
  a rendered string in `gate-mark-all`. That is an **AC-level gap, not a mutation gap**: no table
  row would fix it, because the measurement does not exist.
  **Resolved by Nick: fix it here, in phase 5**, rather than logging it as a follow-up. Phase 3 is
  committed and review-clean, so this is phase 5 proving an AC phase 3 owned and did not close.
  **The AC ledger below is amended accordingly** — leaving it unamended would let the project
  finish with an AC that every phase file believed some other phase had proven.

## Steps (coarse — to be detailed at review-plan)

### Step 1 — The regression run  → closes AC 27

**The gate list is grep-derived, not recalled.** Two successive spec rounds produced lists that
were wrong in both directions, so re-derive it against the tree as it stands at this phase
rather than trusting the list below.

**Re-derived 2026-07-31 at review-plan** (the 2026-07-26 list below was drafted before phases
2-4 landed any code and named barely a third of what's actually there — `grep -rl
"refresh-scope\|/refresh\b\|scopeRefresh\|probe\|dotsSeenAt\|dottedFeedIds" scripts/gate-*.mjs`
against the tree as it stands, `gate-video-embed.mjs` excluded as a false-positive match on an
unrelated `PerformanceObserver probe`):

Touching Refresh, the probe, or the sidebar dots directly:

- `gate-refresh` — drives `POST /app-feeds/:id/refresh`
- `gate-manage-feeds`, `gate-post-limit`, `gate-pwa-touch` — reference Refresh
- `gate-kick-refresh`, `gate-cold-arrival`, `gate-cursor-clock`, `gate-refresh-read` — Phase
  2/3's own probe, cursor and kick gates; every one of these is a real consumer of this spec's
  changes, not incidental
- `gate-dot`, `gate-dots-baseline`, `gate-sidebar-dots`, `gate-dots-a11y` — Phase 4's dot gates
- `gate-probe`, `gate-probe-poll`, `gate-probe-index` — Phase 2's probe-endpoint gates
- **`gate-mark-all.mjs:143`** — clicks `[data-testid="refresh-scope"]`. *(Corrected: the control
  is at line 143, not 132, and Phase 3 Step 5 is titled "AUGMENTATION, not deletion" — the
  control is still live at `reader.tsx:3188` and driven by six other gates above. The 2026-07-26
  draft's "the control Phase 3 deletes" was wrong; do not treat this assertion as moot.)*
- **`gate-favicons.mjs:206`** — POSTs `/app-feeds/:id/refresh` on a feed (`arstechnica`) that was
  itself just subscribed (`app-feeds/add` triggers an immediate fetch) a few hundred ms earlier
  in the same run. **Phase 3's atomic per-feed claim (`feedFetchClaims`, 60s TTL) can legitimately
  throttle this second call**, which `gate-refresh.mjs` already had to guard against by clearing
  `feedFetchClaims` in its own preamble — `gate-favicons.mjs` has no such clearing and was not
  re-run green in any phase 2/3/4 execution log. **Add the same `feedFetchClaims` clear to its
  setup before running it here.** A failure here (the favicon-change assertion failing because
  the refresh returned `all-throttled`) is Phase 3's claim mechanism, not a favicon regression —
  don't chase it as one.
- `gate-density.mjs:156` — bases its 7-row math on the Refresh/Mark-all bar

Non-regression on the reader surfaces this work rewrites: `gate-mode`, `gate-mobile`,
`gate-scope-persist`, `gate-card-click`, `gate-sheet-swipe`, `gate-outbox-view`.

**`gate-save` is excluded from the "every named gate green" bar.** `docs/HANDOFF.md` records it
as RED and confirmed pre-existing (verified by stashing every phase 2-4 change and re-running).
Run it, record the same red result, and do not spend this phase chasing an unrelated defect to
satisfy a literal bar the handoff already says not to hold it to.

**No `gate-*.mjs` runs in CI** — CI runs typecheck, unit tests, build, dev-boot,
`access-matrix.mjs` and `check-indexes.mjs` only. So this AC's evidence is a self-reported run
log, stated plainly rather than assumed away. Running all gates back to back trips the login
rate limiter; clear `rateLimit` and `authOtpCounters` between runs. **`access-matrix.mjs` is only
green on its first run per hour** — its passwordless section signs in via
`POST /auth/sign-in/email-otp`, which Better Auth rate-limits independently of the
`rateLimit`/`authOtpCounters` clear above; a second run inside the hour returns 429 with
`x-retry-after: 3560` on three assertions that read like an access-control regression. Run it
once, first, or skip re-running it here if it already ran clean this hour.

**`gate-favicons` is ALSO excluded from the bar, added 2026-08-02 on Nick's call.** Same grounds
as `gate-save` and no wider: reproducibly red on a clean slate, traced to a defect in code this
branch never touched (`git log origin/main...HEAD` is empty for `src/collections/Domains.ts` and
`src/lib/faviconResolver.ts`), and tracked as Asana `1217111955068438`. A second upload of the same
icon makes Payload write a `-1` filename and remove the old file, so a URL already handed out 404s.
Run it, record the same red result, and do not chase it here — the fix belongs on its own branch
off `main`. Full evidence in the Execution log entry for 2026-08-02.

**Gate (AC 27):** every named gate green (except the carved-out `gate-save` and `gate-favicons`),
with the run log in the Execution log and the re-derivation recorded (what the grep found, and what
changed since this file was written).

### Step 2 — `gate-refresh` hygiene  → closes AC 28

Replace the live `https://xkcd.com/atom.xml` fetch (`gate-refresh.mjs:64`, corrected from `:58`)
with the local fixture, so no timing assertion inherits network flakiness, and confirm its
mark-all/undo coverage survives the change.

Note it drives `POST /app-feeds/:id/refresh`, an endpoint this spec **keeps** — so its contract
does not change and it is not "rewritten for the new contract"; only the reader's use of it
moved.

**Resolved by Nick 2026-07-31: a narrow, double-gated loopback allowlist**, not a host swap and
not leaving it live. `isForbiddenIp` (`feedFetcher.ts:84`) gains a bypass that requires BOTH an
explicit env var (`ALLOW_LOOPBACK_FETCH=1`) AND `process.env.NODE_ENV !== 'production'` — a
single leaked env var in a prod config still cannot open it. This removes gate-refresh's
dependency on a live external host for good, matching the "no timing assertion should inherit
network flakiness" standard the repo already holds everywhere else, rather than swapping xkcd.com
for a different external host that eventually flakes too.

Mechanics for the implementer:

- The allowlist check lives in `isForbiddenIp` (or immediately before its call in
  `assertSafeUrl`) — gate it in the app's own process, not in the gate script, since the guard
  runs server-side.
- **The dev server must be restarted with `ALLOW_LOOPBACK_FETCH=1` set** for this gate to pass —
  same restart-required caveat this repo already carries for any `payload.config.ts` change
  (note it in the gate's own header comment so a future run doesn't chase a mystery SSRF
  rejection).
- `gate-refresh.mjs` spins up a small local HTTP server (e.g. on `127.0.0.1`, ephemeral port)
  serving a controllable Atom feed in place of the `xkcd.com` fetch at `:64`, and subscribes to
  that instead.
- Double-check the bypass is scoped to `isForbiddenIp` only (a name/host check), not to any
  broader "skip the guard" flag — the fetch still goes through the same size caps, timeout, and
  per-host politeness spacing as any other feed.

**Gate (AC 28):** `gate-refresh` green against the local fixture with `ALLOW_LOOPBACK_FETCH=1`
set, its mark-all/undo assertions intact, no external host in the file, and a mutation check
confirming the bypass stays closed with the env var unset or `NODE_ENV=production`.

### Step 3 — The mutation table  → closes AC 30

Every assertion added across phases 2-4 reverted once and shown to fail. One row per assertion:
what was mutated, what the gate reported.

This repo's standing rule, earned repeatedly: **assume a new assertion is vacuous until a mutant
proves otherwise.** In the capture-format work three tests were themselves found vacuous by
their own mutation runs, and the AC 22 exemplar work found two more the same day. Phase 4's own
history is the sharpest example yet: four separate assertions that could not fail were found only
by mutating the code they guarded (`docs/HANDOFF.md` lesson 2), including one whose interception
never fired at all because a registered service worker silently defeated `page.route`.

**Start from what phases 2-4 already flagged as unproven, rather than rediscovering it:** Phase
2's own status section names `gate-probe`'s ~12 assertions as having no mutation table yet,
`gate-probe-poll`'s "returns to steady cadence" claim as unproven, and `gate-cursor-clock`'s 16
assertions as having only one prose mutant recorded. Check those first.

**Rescoped 2026-07-31 (see Clarifications).** "One row per assertion" stands; "one *mutant* per
assertion" does not. Every assertion gets a row; a row is satisfied by EITHER a real mutant result
OR an explicit "not mutated, because —". The four-way priority order (read-for-vacuity first, then
`gate-cursor-clock`, then `gate-sidebar-dots`'s restore paths, then `gate-manage-feeds`) is
recorded in the Clarifications block with the reasoning behind it.

**Gate (AC 30):** a complete table in this file covering every assertion added across phases 2-4,
each row carrying either a mutant result or a recorded reason it was not mutated — and **zero
assertions absent from the table**, which is the part that must not be quietly relaxed. Any
assertion found vacuous during the read pass is fixed or removed, not merely noted.

### Step 5 — the AC 19 outcome-latency gate  → closes AC 19's unmeasured budget

Phase 3 closed AC 19 without ever measuring its 5-second clause: *"a terminal outcome
(`ok`, `all-throttled`, `failed`) reaches the client within 5 seconds of the job reaching it,
while AC 8's acceleration window is live."* The existing evidence is an indirect assertion on a
rendered string in `gate-mark-all`, which proves an outcome eventually appears, not that it
appears inside the budget.

Build the missing measurement. Constraints inherited from the spec, all of which the gate must
respect or it will measure the wrong thing:

- **Wall clock, never the implementation's own constants.** The spec bars importing the interval
  values — a gate that reads the constant it is checking cannot fail. Measure from job completion
  (observed in the job row / server state) to the outcome being visible in the DOM.
- **The scope's fetches must complete well inside the 90s acceleration window**, since the
  acceleration is what delivers the budget; a scope whose fetches outrun the window surfaces on
  the next steady-cadence probe up to 2 minutes later, which the spec explicitly accepts.
- **The window runs its full 90 seconds regardless of outcome**, so do not assert it ends early.

**Gate (AC 19 budget):** a browser gate measuring job-completion → visible-terminal-outcome by
wall clock, asserting it inside 5 seconds, with a mutant proving the assertion fails when the
budget is exceeded (e.g. by delaying the outcome's surfacing).

### Step 4 — The attended walkthrough  → closes AC 31

Nick, desktop and iPhone, on the real thing.

**Point him at the things gates cannot judge**, in this order:

1. **Does Refresh read as instant?** That is the whole spec. If it does not, nothing else
   matters.
2. **Is the dot noticeable without being naggy?** It is the only ambient signal in the model
   now that the per-item marker is gone.
3. **Does the 2-minute cadence feel right** — fresh enough to trust, quiet enough to ignore?
4. **Are the dots legible and are they telling the truth?**
5. **Does the kick report back usefully** — do you learn that a refresh found nothing, versus
   that it is still running? The 5-second budget is gated in Phase 3, but whether `all-throttled`
   reads as "already fresh" rather than "something went wrong" is a judgement only this
   walkthrough makes.

**Hand these three to Nick as EXPECTED before he starts, per `docs/HANDOFF.md`'s "What phase 5
must know" — otherwise he will report them fresh as dot/refresh defects:**

6. `markAllInScope`'s Undo does not restore the sidebar **count** in a scoped view (it never
   calls `adjustUnreadCount`, and the reload after undo carries no `folders`). Pre-existing, named
   in the Phase 4 plan.
7. A feed at zero unread disappears from the sidebar unless it is the currently selected scope.
   Existing behaviour — "the dot went away" and "the row went away" are different outcomes.
8. `gate-save` is a known pre-existing red gate, unrelated to this work (see Step 1). If Nick
   pokes at Save during the walkthrough and it misbehaves, that is the same pre-existing issue,
   not a new one.

**Gate (AC 31):** walkthrough notes in this file, per surface, with anything Nick flags either
fixed or recorded as a follow-up task. Scripted gates are necessary, never sufficient.

**Slip consequence:** the walkthrough needs Nick, attended, on both desktop and iPhone. If only
one device is available when this step runs, record which surfaces were and weren't covered
rather than closing AC 31 on partial coverage — the spec names both explicitly (AC 31), and a
mobile-only or desktop-only pass is not the same gate.

## Traceability

| AC | Proven by |
|---|---|
| 27 | Step 1 gate — full regression run log + re-derived list. **CLOSED 2026-08-02**, with `gate-save` and `gate-favicons` carved out |
| 28 | Step 2 gate — fixture-backed `gate-refresh`, coverage intact. **CLOSED 2026-07-31** |
| 30 | Step 3 gate — complete assertion table (mutant result or recorded reason, no omissions). **CLOSED 2026-08-02**, 424 rows generated from source |
| 31 | Step 4 gate — walkthrough notes. **CLOSED 2026-08-02**, both devices, nothing flagged |
| 19 (budget clause only) | Step 5 gate — wall-clock job-completion → visible-outcome measurement |

## Risks

| Risk | Fallback |
|---|---|
| The gate list has drifted again by the time this phase runs | **Already materialized once** — this file's own 2026-07-26 list named barely a third of the gates a 2026-07-31 re-derivation found. Re-derive again at implementation time with the same grep, don't trust the Step 1 list above either |
| The walkthrough surfaces a real product problem late | Better here than in production. Anything not fixable in this phase becomes a tracked task rather than a silent acceptance |
| Mutation testing reveals an assertion that cannot fail | Fix or delete it. A test that cannot fail is worse than a missing one |
| The double-gated allowlist (Step 2) is implemented loosely and the bypass leaks beyond loopback fetches | Mutation-test it like any other guard: confirm the bypass stays closed with either gate condition removed, per the Step 2 gate |

## Verification

- [ ] Gate list re-derived by grep and recorded
- [ ] Every named gate green; run log recorded
- [ ] `gate-refresh` fixture-backed, no external host, coverage intact
- [ ] Assertion table complete: EVERY assertion across phases 2-4 has a row, each carrying a
      mutant result or a recorded reason it was not mutated; any vacuous assertion found is fixed
      or removed
- [ ] AC 19's 5-second budget measured by wall clock in a browser, with a mutant proving the
      assertion fails when the budget is exceeded
- [ ] Attended walkthrough done on desktop AND iPhone, notes recorded
- [ ] Every design question 1-5 has a recorded answer in its owning phase file

## Execution log

### 2026-07-31 — step ordering deviation (Step 2 before Step 1)

**Steps run 2 → 1 → 3 → 4, not 1 → 2 → 3 → 4.** Step 2 changes product code
(`src/lib/feedFetcher.ts`, the shared fetch boundary) and Step 1 is the full regression sweep
that closes AC 27. Running the sweep first would have left AC 27's evidence describing a tree
that a later step then modified — the evidence would predate the change it is supposed to cover.
Deliverables and gates are unchanged; only the order moved.

### 2026-07-31 — Step 2 COMPLETE (AC 28)

**The loopback escape hatch.** `src/lib/feedFetcher.ts` gains `loopbackFetchAllowed()` and
`isLoopbackIp()`, plus one line at the top of `isForbiddenIp`:

```ts
if (isLoopbackIp(address) && loopbackFetchAllowed()) return false
```

Scoped **narrower than the plan required**: the plan said "loopback allowlist", and the
implementation opens loopback *only* — `10/8`, `172.16/12`, `192.168/16`, `169.254/16` and
`100.64/10` stay forbidden with the hatch open, because those are the ranges an SSRF actually
wants (`169.254.169.254` is the cloud metadata endpoint). Both conditions are read per call, not
captured at module scope, so the guard carries no stale-at-import state.

**Unit evidence** — `src/lib/feedFetcher.test.ts`, 7 new cases in
`describe('the loopback fetch escape hatch')`, `pnpm vitest run src/lib/feedFetcher.test.ts` →
**15/15 passed**. Full suite `pnpm test` → **441/441 across 29 files**. `pnpm typecheck` → exit 0.

*(Typecheck initially FAILED: `@types/node` declares `NODE_ENV` readonly, so the first draft's
direct `process.env.NODE_ENV = …` was a compile error. Rewritten onto `vi.stubEnv` /
`vi.unstubAllEnvs`. Because that changed the test mechanism, every mutant below was re-run
against the rewritten tests rather than trusting the first pass — a rewritten assertion is an
unproven assertion.)*

**Mutation table for the hatch** (each mutant applied to `feedFetcher.ts`, suite re-run, file
restored by copy from a pre-mutation snapshot — never `git checkout --`):

| # | Mutant | Result | What it proves |
|---|---|---|---|
| M1 | drop the `NODE_ENV !== 'production'` condition | **1 failed** / 14 passed | production genuinely overrides the env var |
| M2 | drop the `ALLOW_LOOPBACK_FETCH === '1'` condition | **4 failed** / 11 passed | the hatch is not open by default (caught by a PRE-EXISTING SSRF test too) |
| M3 | widen `isLoopbackIp` to include `169.254.0.0/16` | **1 failed** / 14 passed | the hatch is loopback-ONLY; it cannot reach cloud metadata |
| M4 | remove the hatch line entirely | **2 failed** / 13 passed | the hatch is actually load-bearing, not dead code |

Baseline after restore: 15/15, and `diff` against the pre-mutation snapshot reports the file
identical, so no mutant residue was committed.

**`gate-refresh.mjs` rewritten onto a local fixture.** A `node:http` server on a **fixed** port
(`127.0.0.1:39281`) serving a 3-entry Atom feed. Fixed rather than ephemeral deliberately: the
feed URL is the identity of the shared feed doc, so a stable URL reuses one feed doc run over run
exactly as the xkcd URL did, where an ephemeral port would mint a new feed plus items every run
and leave them behind (gate residue has previously slowed the dev DB into failing unrelated
browser gates). Three entries is well under `DEFAULT_POST_LIMIT` (25), so `seedFloorFrom` applies
no floor and every item stays list-eligible.

Three assertions added that the old gate could not make, all counting **actual inbound requests to
the fixture** rather than app-reported state:

- the fixture served the add at all (`fixtureHits > 0`);
- the refresh really hit the network (`hitsBefore → hitsAfter` increased) — the app's own
  bookkeeping is not proof, since a claim-throttled no-op still writes it convincingly;
- the rate-limited second call issued **no** outbound fetch (`hitsBefore === hitsAfter`).

**Run evidence** (dev server restarted with `ALLOW_LOOPBACK_FETCH=1`):

```
ok: A subscribed to the local fixture feed (http://127.0.0.1:39281/atom.xml)
ok: the fixture server actually served the add (1 hit(s))
ok: refresh executed despite nextDueAt in the future (200)
ok: the refresh really hit the network, not just the app's own bookkeeping (1 → 2)
ok: lastManualRefreshAt advanced (compared against its prior value, not just truthy)
ok: the refresh actually fetched rather than being claim-throttled (ok)
ok: nextDueAt UNCHANGED by the manual refresh (backoff isolation)
ok: consecutiveFailures UNCHANGED by the manual refresh
ok: lastPolledAt UNCHANGED by the manual refresh (Phase 6 AC 29 cron-liveness isolation)
ok: second refresh within 60s is rate-limited (429)
ok: rate-limited call did not fetch again
ok: the rate-limited call issued no outbound fetch at all (2 → 2)
ok: non-subscriber refresh is refused (403)
ok: A has unread items to bulk-mark (3)
… mark-all / undo coverage intact …
ok: undo restored the whole batch (3 == 3)
gate-refresh: all assertions passed (fixture served 2 request(s), no external host)
```

exit 0. **No external host remains in the file** (AC 28's literal requirement).

**End-to-end mutation of the hatch, which is the assertion that matters most.** The dev server was
restarted WITHOUT `ALLOW_LOOPBACK_FETCH` and the gate re-run: the app refused the fetch with
`forbidden target: 127.0.0.1 resolves to 127.0.0.1`, the gate reported a clean failure and exited
**1** (verified without a pipe, since `$?` through `| tail` reports tail's status and would have
read as a pass). So the production posture is proven by observation, not by inspection.

That run also exposed a defect in the gate itself: it **crashed** with a `TypeError` on
`feedAfter.lastManualRefreshAt` once the add failed, which stops the remaining assertions running
and reads as "nothing else was wrong" rather than "nothing else was checked" — the exact failure
class `docs/HANDOFF.md` lesson 7 names. Fixed with an explicit early bail-out after the add,
carrying a diagnostic that names the missing env var, since a failed add otherwise looks like a
dozen unrelated causes.

**Stale comments corrected in three sibling gates.** `gate-cold-arrival.mjs`, `gate-save.mjs` and
`gate-blog-rss.mjs` each documented "the SSRF guard rejects loopback with no override, so a local
fixture is impossible" — true when written, false as of this change, and `gate-cold-arrival`'s
copy explicitly deferred the question to Phase 5. All three now record what actually exists and
why that gate was nonetheless left on a live host. None of them **assert** loopback is refused
(checked by grep before running the sweep), so the flag cannot alter their outcomes.

### 2026-07-31 — Step 1 COMPLETE (AC 27)

**Re-derivation.** `grep -rl "refresh-scope\|/refresh\b\|scopeRefresh\|probe\|dotsSeenAt\|dottedFeedIds"
scripts/gate-*.mjs` returned the same 18 files as at review-plan time, 17 real plus
`gate-video-embed.mjs` (a false positive on an unrelated `PerformanceObserver probe`). Nothing had
drifted in the hours between; the drift the plan warned about had already happened *before* the
review, which is what the review caught. 27 scripts run in total.

**Result: 25 green, 2 red, neither a regression.**

| | |
|---|---|
| Green (25) | `access-matrix` (66 assertions), `check-indexes` (8), `gate-refresh` (21), `gate-manage-feeds` (29), `gate-post-limit` (20), `gate-pwa-touch`, `gate-kick-refresh`, `gate-cold-arrival`, `gate-cursor-clock`, `gate-refresh-read`, `gate-dot` (189s), `gate-dots-baseline`, `gate-sidebar-dots` (102s), `gate-dots-a11y`, `gate-probe`, `gate-probe-index`, `gate-mark-all`, `gate-favicons`, `gate-density`, `gate-mode`, `gate-mobile`, `gate-scope-persist`, `gate-card-click`, `gate-outbox-view`, `gate-probe-poll` (1023s) |
| Red, expected | `gate-save` — pre-existing per `docs/HANDOFF.md`, carved out of the bar by this plan. Failure confirmed to MATCH the handoff's description (a Playwright timeout in the save flow; here a click intercepted by an overlapping `<p>` in the item row). Not chased. |
| Red, runner error | `gate-sheet-swipe` — **my sweep's fault, not the gate's.** It defaults `BASE_URL` to port **3200** where 66 of the 71 scripts default to 3000, and the runner relied on defaults instead of setting the three env vars the spec's Constraints require. Re-run with `BASE_URL`/`MAILPIT_URL`/`MONGODB_URL` set: **green, exit 0.** |

`access-matrix` ran first and clean, avoiding the documented first-run-per-hour rate-limit trap.
`gate-favicons` gained the `feedFetchClaims` clear this plan specifies, and passed.

**The lesson worth carrying:** relying on a gate script's default env is not the same as running it
in a known environment, and the spec already said so. One gate in this repo disagrees with the
other 66 about which port the app is on, and a sweep that trusts defaults reports that disagreement
as a product regression.

### 2026-07-31 — Step 3 IN PROGRESS (AC 30): the vacuity pass

Per the Clarifications rescope, priority 1 was **reading untabulated assertions for provable
vacuity before spending any run budget**, on the measured base rate that roughly two in five
untabulated assertions in this project have proved vacuous when anyone actually mutated them.

**The base rate held. Four defects found by reading, all fixed, each with a mutant confirming the
fix bites.** Every one is an assertion that has been reporting green while proving nothing.

**1. `gate-sidebar-dots` — the IN-FLIGHT assertion had no non-vacuity control.** Every sample in
that block is `folderDot(folder) === false`: before the click, during the held read, and after it
lands. All three the same value. So if the interception never fires, the read completes in ~100ms,
`appliedScope` moves on, the scoped response refreshes `serverDots`, and the assertion passes
against a broken build. **This is the same failure pair phase 4 already hit** — it went green once
against a known-broken build because a service worker proxied the `fetch` and `page.route` never
saw it. That fix added `serviceWorkers: 'block'` (the CAUSE) and never added a detector (the
EFFECT). Added `heldCount`, asserted `=== 1`. Live value: `1 held`.

**2. `gate-sidebar-dots` RESTORE 4 — silently degraded into a duplicate of RESTORE 3.** Two
independent faults. Its fallback selector grabbed the first `mark-unread` anywhere on the page,
which is a *history row* button — the seam RESTORE 3 tests 20 lines earlier — and since
`restore-4 setup` had just marked feed A read, the top history rows ARE feed A items, so both
assertions passed. The block's own comment says clicking whatever is first proves nothing; the
fallback did exactly that. And the in-sheet selector could not tell the paths apart either: the
toggle renders the same `data-testid` whether `sheetSource` is `'history'` or `'unread'`, routing
to `markUnreadInHistorySheet` vs plain `mark()` off a variable the DOM never exposed. Removed the
fallback; added `data-sheet-source` to the sheet (`reader.tsx`) and asserted it.
**Mutant (`setSheetSource(opts?.source ?? 'unread')` → `setSheetSource('unread')`), and this is the
clearest result in the phase:**

```
FAIL: RESTORE 4 control: the sheet was opened FROM HISTORY … (got unread)   ← the new control
ok:   RESTORE 4: the un-read item came back to feed A (1 unread)            ← original, still passes
ok:   RESTORE 4 (mark-unread in the history sheet, SCOPED view): the dot returns  ← original, still passes
```

Both original assertions pass with the history path completely disabled. They were blind to the
thing they are named after.

**3. `gate-kick-refresh`'s terminal sweep — broken twice over, and the second fault only surfaced
because fixing the first made it fail.** It swept `refresh-outcomes` unscoped; that collection is
never cleared, so residue from any earlier run satisfied it. It is the ONLY place the gate checks
a kick reached `ok` (`:183` accepts ok|all-throttled|failed, `:190`'s `ownJob === null` holds for a
failure-deleted row too), so **"always write `failed`" was a one-line mutant the entire gate
survived.** Scoping it to the run's job ids then FAILED — because the wedged-row fixture at `:282`
updates `{ user: wedgedUser }` with no jobId filter, and `wedgedUser` is user A, the same user
whose kick produced the `ok`: the fixture overwrites A's outcome row, resetting it to `pending`.
The run destroys its own evidence 100 lines before reading it. Fixed by asserting over `terminal`
and `bTerminal`, both already read live at `:181`/`:207` before anything mutates them.
**Mutant (`aggregateOutcome(results)` → `'failed'`) now caught, exit 1:**
`FAIL: pending (at enqueue), ok and all-throttled all occurred IN THIS RUN (observed live: failed)`.

**4. `gate-cursor-clock` — the file's header claimed coverage it did not have.** It stated "both
directions are asserted"; the gate applies exactly one skew (+10 min, one context, one
`addInitScript`) and **every** cursor assertion was future-only (`drift < 60_000`, and the run-wide
`> 60_000` sweep). A cursor seeded from the client clock MINUS a constant — the slow-clock failure,
which re-reports items already seen — passed the entire file. Made the seeded-cursor assertion
two-sided (`Math.abs`), which is safe precisely there because that cursor was issued moments before
on a fresh page load; the run-wide sweep legitimately cannot mirror it, since a cursor is re-sent
unchanged until the server replaces it and so grows genuinely old. Header corrected to say what
actually runs. Live value: `-7s from server-now, EITHER direction`.
Also added the **fixture cleanup it never had** — it was leaking a subscribed feed, its items and
a user per run into the database `gate-sidebar-dots` and `gate-dots-a11y` read whole sidebars from,
which is a cross-gate contamination source rather than untidiness. Live: `cleanup: removed 2
item(s), 1 subscription(s), 1 feed`. (`ObjectId` was missing from the import when first written —
the cleanup would have thrown on its first use. Caught by `node --check` plus a real run, not by
inspection.)

All four gates re-run green after their fixes; `pnpm typecheck` exit 0.

**5. `gate-manage-feeds` — crash-not-fail, twice, plus the row-absent conflation.** Both
`waitForResponse` calls sat unguarded inside a `Promise.all`; `waitForResponse` THROWS on timeout,
and a throw kills the run, so ~20 later assertions would go unexercised while the output read as
"nothing else was wrong". On a gate already on record as having sat silently broken for an entire
review round, that is the wrong failure mode to leave in place. Wrapped in
`waitForResponseOrNull` (15s, `.catch(() => null)`) with an explicit "produced a request at all"
assertion, and the two downstream dereferences (`.json()`, `.request()`) guarded. Also added
`serviceWorkers: 'block'` to the context, matching `gate-sidebar-dots` — the reader registers a
blanket-passthrough `sw.js`, which is the documented cause of interception silently never firing
here. And `:263`'s "unsubscribed feed row is gone" now asserts the row was **present first**: the
sidebar hides any feed at zero unread, so without the pair, auto-marked items make the row vanish
on its own and the assertion passes with the unsubscribe a complete no-op.
**Mutant (`refresh-feed-row`'s `onSelect` → `() => {}`), and the point is the second number:**

```
MUTANT exit=1 — 3 clean FAILs, and 29 assertions STILL EXERCISED
(no response observed for sidebar refresh-this-feed within 15s)
FAIL: sidebar: the refresh-this-feed click produced a kick-refresh request at all
```

Before the fix that same mutant threw at assertion ~12 and the remaining ~20 never ran. Gate green
after the fix at **32 assertions**, up from 29.

**Still open in Step 3:** the assertion-by-assertion table itself (every assertion carrying either a
mutant result or a recorded reason it was not mutated), and the remaining lower-priority findings
from the read pass — `gate-probe-poll`'s "returns to steady" upper-bound-only assertion (it passes
at zero requests, i.e. polling having stopped entirely) and its strictly-implied `n > 0`, and
`gate-kick-refresh:219`'s both-fields-absent case (`sameTime` returns true for two `undefined`s and
`?? 0 === ?? 0` is `0 === 0`, so it is a constant `true` if the feed carries neither field).

### 2026-07-31 — Step 5 COMPLETE (AC 19's budget clause)

`scripts/gate-kick-outcome-latency.mjs`, new. Phase 3 closed AC 19 with no measurement of its
5-second clause; the only evidence was an indirect assertion on a rendered string in
`gate-mark-all`, which proves an outcome eventually appears at any latency at all.

**Two wall clocks, watched concurrently from before the kick:**

- `t_job` — the instant the stored `refresh-outcomes` row leaves `pending`, sampled from Mongo.
  That is the AC's own starting gun ("the job reaching it").
- `t_visible` — the instant `[data-outcome="terminal"]` appears in the DOM ("reaches the client").

Concurrency is the design, not an optimisation: polled in sequence, the outcome can surface inside
the first poll's own `await`, and the gate would then measure its own scheduling rather than the
app's latency. Neither constant is imported from the implementation — the spec bars that, since a
gate reading the value it checks cannot fail.

**The fixture is local**, served over the loopback hatch Step 2 built. The spec scopes the budget to
"a scope whose fetches complete well inside the acceleration window" and explicitly ACCEPTS a
slower surfacing for a job that outruns it. Against a live host, a slow remote fetch would produce a
failure the spec says is not one; a loopback fixture answers in milliseconds, so any breach this
gate reports is the surfacing path rather than the network. The gate also asserts the job finished
inside the window, so it can say "the budget applies" rather than assuming it.

**Green:** `job at +108ms, visible at +1618ms` → **1510ms** against a 5000ms budget.

**Mutant — `ACCEL_MS` 3s → 20s in `useNewItemsProbe.ts`:**

```
FAIL: AC 19: the terminal outcome reached the client within 5s of the job reaching it
      (18535ms; job at +108ms, visible at +18643ms)
```

exit 1. That is the assertion proving it can fail, and it independently confirms the spec's
reasoning that **the acceleration window is what delivers the budget** — slow the accelerated
cadence and the budget breaks, with nothing else changed.

Controls included so the measurement cannot pass vacuously: no terminal outcome on screen before
the kick, the fixture actually served the add, the outcome is one of the three the spec names, and
the user's prior outcome rows plus feed claims are cleared first (`gate-kick-refresh`'s end-of-run
sweep was green for months off exactly that kind of residue). Fixtures are cleaned up on exit.

Final state for this step: `pnpm typecheck` exit 0, `pnpm test` **441/441 across 29 files**.

### 2026-07-31 — review-code APPROVED (0 blocking / 8 advisory), 3 advisories applied

`/eng:review-code` on `7b3dd9f..857e851` (5 commits, 1000 diff lines in `src`/`scripts`), reviewer
escalated to **Fable** rather than the default Opus because the diff modifies the SSRF guard — the
single fetch boundary every poll, refresh, autodiscovery and OPML import passes through.

**Zero blocking findings.** Both ACs in play verified met: AC 28 (no external host remains in
`gate-refresh`, mark-all/undo coverage intact) and AC 19's budget clause (measured by wall clock,
constants hard-coded from the spec rather than imported, and the `ACCEL_MS` mutant confirmed to
exercise the budget assertion and nothing else). The reviewer also confirmed the `data-sheet-source`
seam renders from the right state and that the recorded mutant genuinely fails the new assertion
while both original ones still pass.

**Three advisories applied immediately** rather than deferred, because all three are in the same
failure classes this phase exists to close, and this repo's standing rule is that an unactioned
advisory of the same class as a bug you just fixed returns as blocking.

**1 — the `NODE_ENV` check failed OPEN, and this is the one that mattered.** `!== 'production'`
treats an **unset** `NODE_ENV` as permission to open, so any deployment not setting it sits one
stray env var away from a live SSRF hatch. The Docker image bakes `ENV NODE_ENV=production`
(`Dockerfile:57`), so the real deployment was safe — but that is a property of the Dockerfile, not
of the guard, and the guard is what a future bare-metal or alternate deploy would inherit. Replaced
with an **allowlist** (`['development','test']`), so unset or unrecognised fails CLOSED.

*The question this raised, and it had to be answered empirically rather than assumed:* the `dev`
script does not set `NODE_ENV`, so an allowlist would break every loopback gate if Vite left it
unset. Restarted the dev server and ran `gate-refresh`: **green**, which is the observation proving
Vite sets `development`. New test case (`FAILS CLOSED on an unset or unrecognised NODE_ENV`) covers
unset plus `staging`/`prod`/`PRODUCTION`/`Development`/`''`. **Mutant — allowlist reverted to
`!== 'production'` — fails that case and only that case** (1 failed / 15 passed), so the fix is
proven to bite rather than merely look stricter.

**2 — the latency gate's `Math.max(0, …)` clamp was unbounded.** A small negative is honest (both
watchers poll at 50ms, so they can agree within a tick), but an unbounded clamp scores a client
that surfaced an outcome **no stored row justifies** as `0ms` — the best possible result — turning
a real product bug into a pass. Added a `skew > -500` sanity assertion alongside the clamp. Live
value: `1545ms`.

**3 — `gate-manage-feeds` could still crash one seam over.** Guarding only `waitForResponse` left
`action()` unguarded inside the same `Promise.all`: a click that throws (missing selector,
Playwright timeout) still rejects the pair and kills the run, which is the exact crash-not-fail
mode that commit existed to remove. Both halves are now caught, and a click that could not happen
fails an assertion instead of ending the run. Gate green at 32 assertions.

**Five advisories carried, not fixed** — all recorded here so they are decisions rather than
oversights, and all belong in Step 3's table:

- **DNS rebinding (TOCTOU) in `assertSafeUrl`** — pre-existing, not introduced by this diff: the
  name is resolved once for the check and re-resolved by undici on connect. The durable fix is
  connecting to the checked IP with a pinned `Host`. Backlog, not this phase.
- `data-sheet-source` pins the sheet's **state**, not the routing: a narrower mutant at
  `reader.tsx:2323` would leave the attribute reading `history` while routing took the ordinary
  path. Closing it fully needs an assertion on the history-specific behaviour (un-read **and
  advance**).
- The `heldCount === 1` control has a narrow race — a stray unread read between installing the
  route and the click would absorb the hold. Capturing the held request's URL would settle it.
- `gate-kick-refresh` now has live `xkcd.com` load-bearing for its `'ok'` outcome; an outage reds
  the gate. Candidate for the same fixture treatment, but AC 28 names `gate-refresh` only.
- Two stale comments in `gate-refresh` still say "xkcd".

Final state: `pnpm typecheck` exit 0, `pnpm test` **442/442**, `gate-refresh` / `gate-manage-feeds`
/ `gate-kick-outcome-latency` all green after the changes.

**This review does NOT close phase 5.** AC 30's table and AC 31's walkthrough are outstanding, so
the Asana subtask (`1216891313044973`) stays open and no handoff claims completion.

### 2026-07-31 — Step 4 IN PROGRESS (AC 31): walkthrough findings

Desktop, `192.0.2.10:3000/reader` (the dev server was rebound with `--host`; it listens on
`[::1]:3000` by default, which no phone can reach).

**Q1 — does Refresh read as instant? YES.** Nick's words: *"it was instant"*. That is the spec's
whole premise and the headline AC, confirmed on the real thing.

**The one substantive finding so far, and it resolved to a DEV ARTIFACT — but only after being
tested rather than argued.** Nick hit Refresh, saw the status go to "Checking…", then an orange dot
appeared, and only a SECOND tap produced 26 articles. His objection is exactly right as stated:

> *"it's just not clear that I have to hit refresh again if the orange dot appears. if I hit
> refresh, I expect the stream to be refreshed."*

My first read was that this was a real design defect and I proposed auto-re-reading when the user's
own kick completes. **That was wrong, and it was wrong because I was reasoning about a symptom
whose cause I had not established.** The actual cause: **nothing polls in dev.** The 15-minute cron
is production-only (Phase 1, and its AC 3 is still untested pending a real deploy), so on this
machine the ONLY thing that ever fetches is the user's own kick — which guarantees the first tap
has nothing to reveal and the second one does.

**Proven, not asserted.** Two experiments:

1. Triggered a real cron cycle by hand (`GET /api/payload-jobs/run` with the bearer):
   `due 448, fetched 29, 304 13, failed 406, new items 37` — 3 of them landing in Nick's feeds,
   with him touching nothing. (The 406 failures are dead `.invalid` fixtures left by gate runs; see
   the residue note below.)
2. He reloaded before checking, which re-seeds the probe cursor from SSR, so those 3 were no longer
   "new since your last read" and correctly raised no dot. He spotted this himself: *"but maybe I
   was too late."* So the second experiment injected three fresh arrivals into a subscribed feed
   while he watched without reloading.

**Result: the dot appeared on its own, and ONE tap revealed the articles.** Nick: *"it works"*.

**Conclusion: not a defect, and no auto-re-read is needed.** In production the poller has already
fetched, so the sequence is arrive → dot → one tap → read, which is precisely what the label
promises. The two-tap experience cannot occur once the cron is live.

**What IS still open from this, and it is Nick's design point rather than a bug.** His model:

> *"they poll, and when a new post is added, the id is stored. then when I hit refresh, those
> should be added. it's not necessarily a check. if nothing is in that ephemeral id array, then
> nothing happens in the refresh. if there is something, the dot should appear."*

That is what ships, with one real difference: **the kick is on the Refresh path at all.** Today
Refresh always re-reads AND enqueues a background fetch, dot or no dot. In Nick's model Refresh is
purely "commit the pending arrivals" and is a **no-op when nothing is pending**. Carried as an open
question rather than actioned — it is a genuine simplification, it is a scope change to an approved
spec, and it is not urgent now the two-tap turns out to be a dev artifact.

**Method note worth keeping.** The instinct to fix the reported symptom would have added an
auto-re-read path to the reader — new code, new failure modes — to solve a problem that does not
exist in production. What prevented it was measuring the premise. This is the same lesson the spec
itself learned when a devtools session falsified three review rounds' worth of design.

**Q2 — is the dot noticeable without being naggy? YES.** Nick: *"dot looks great"*.

**Q-crowding — a second finding, FIXED IN PHASE.** Nick: *"the refresh | up to date | mark all as
read is getting a little crowded"*. Exactly the class of thing AC 31 exists for and no scripted
gate can judge: the status line was **added by phase 3** into a bar that already held two controls,
and it never left once it had spoken.

Fixed by folding the state into the Refresh button and making it transient — `Refresh` →
`Checking…` → the outcome → back to `Refresh` after `KICK_STATUS_VISIBLE_MS` (4s). AC 19 requires
the outcome to REACH the client within 5s; it says nothing about persistence. Nick confirmed the
duration on the running build: *"feels right"*.

Two things that made this more than a cosmetic edit:

- **The `role="status"` live region had to stay, moved to `sr-only`.** Deleting it and letting the
  button's label carry the meaning would have been a silent accessibility regression: a button's
  accessible NAME changing is announced only when focus is on that control, and this outcome's
  whole purpose is to arrive while the user is reading something else. `gate-dots-a11y` covers the
  dot, not this, so nothing in the suite would have caught the loss.
- **`gate-mark-all` depended on both properties I was changing.** It waited on the element's
  VISIBILITY (now sr-only, where "visible" is a Playwright implementation detail about 1px clipped
  geometry) and then read its text in a SECOND round trip (now a race against the clear timer,
  losing which yields `null` — indistinguishable from "the app reported nothing"). Rewritten to
  poll for presence and capture the text in the same step. Its second-tap block also now waits out
  the previous tap's outcome first, because a poll that could match the still-present earlier
  terminal element would be reading precisely the stale value that block exists to rule out.

**Mutation-checked, because the risk in a change like this is making gates pass by making them
blind.** With the live region removed entirely (`{false && …}`), `gate-kick-outcome-latency` fails
(`the terminal outcome became visible to the client`) and `gate-mark-all` fails three assertions.
Both still watch something real.

*Side effect worth noting: `gate-mark-all`'s second-tap assertion now genuinely discriminates. The
two taps produce different outcomes (`failed` → "Could not reach some feeds", `all-throttled` →
"Up to date"), where previously both produced identical text and the comparison could not have
detected a stale read.*

Re-ran everything the `reader.tsx` change touched, per the standing rule that this means gates the
diff TOUCHES and not merely gates it wrote: `gate-density` (16), `gate-dot` (49), `gate-dots-a11y`
(18), `gate-refresh-read` (13), `gate-sidebar-dots` (62), `gate-mark-all`, `gate-kick-outcome-latency`
— all green. `pnpm test` 442/442, `pnpm typecheck` exit 0. `gate-density` mattered most here: it
measures the row math of the very bar this changed.

**Still outstanding in Step 4:** Q3 (2-minute cadence), Q4 (sidebar dots truthful, and legibility in
**both** themes — only one has been seen), Q5 (does "Up to date" read as "already fresh" rather than
"something went wrong", given it deliberately covers both `ok`-with-nothing-new and
`all-throttled`), and the entire iPhone pass.

**Dev-database residue, surfaced by the cron run and worth its own cleanup:** 406 of 448 due
subscribed feeds are dead `.invalid` fixtures from gate runs. Harmless, but every poll cycle is
mostly DNS failures, which will distort any timing measured against this database.

### 2026-08-02 — Step 1 RE-RUN, the one taken after the gate set stopped moving (AC 27)

**This supersedes the earlier sweep.** AC 27's gate says the green run is the one taken when the
gate set stops moving, and phases 6, 7 and 8 moved it substantially after that sweep. Phase 8 was
declared review-clean earlier the same day and its last gate change landed in `d85dc43`, so the
condition is met and this is the live evidence.

**The list was re-derived, not recalled**, per the step's own instruction, using the grep the plan
specifies against the tree as it stands:

```
grep -rl "refresh-scope\|/refresh\b\|scopeRefresh\|probe\|dotsSeenAt\|dottedFeedIds" scripts/gate-*.mjs
```

It now returns **23** gates, up from the 2026-07-31 list. **Five did not exist when that list was
written** and all are phase 6-8 work: `gate-feed-health`, `gate-kick-failure`,
`gate-kick-outcome-latency`, `gate-kick-quiet`, `gate-read-answers`. `gate-video-embed` was checked
rather than assumed and is still excluded: its only match is a comment about a
`PerformanceObserver` probe, at line 66.

**One of the step's own instructions was already satisfied.** It says to add a `feedFetchClaims`
clear to `gate-favicons`'s setup. That gate already has one, at `scripts/gate-favicons.mjs:106`. No
edit was made, and none was needed.

**Run shape:** 33 gates plus `access-matrix.mjs` and `check-indexes.mjs`. `rateLimit` and
`authOtpCounters` were cleared between EVERY gate, and `access-matrix` ran first and once, because
its passwordless section is rate-limited by Better Auth independently of that clear.

**Result: 31 of 33 gates green, plus `access-matrix` (66 ok) and `check-indexes` (8 ok).**
Total wall clock ~45 minutes; `gate-probe-poll` alone is 1024s, `gate-dot` 189s, `gate-feed-health`
125s, `gate-sidebar-dots` 103s.

Three did not come back green, and each was chased to a cause rather than re-run until quiet:

**1. `gate-outbox-view` — FLAKE, green on re-run.** One failure, `an Undo affordance is shown after
remove`, and the gate passes cleanly when run alone. The Undo affordance is a toast, and the
assertion samples for its PRESENCE at an instant; under sweep load the toast can be past its
lifetime by the time the sample lands. Recorded rather than papered over, because it is the same
defect class this project has already been bitten by: **an assertion on presence at an instant is
not an assertion on lifetime.** Hardening it is not in this phase's scope.

**2. `gate-favicons` — REPRODUCIBLE, and NOT a regression from this work.** Two failures:

```
FAIL: (a) the stored favicon bytes are a valid image (167B, magic ok)
FAIL: (a) the rendered favicon <img> actually loaded (naturalWidth > 0)
```

Diagnosed rather than assumed. The 167 bytes are the dev server's own 404 page: the feed row
carries `/favicons/arstechnica.com.ico`, and that path 404s. The file on disk is
`arstechnica.com-1.ico`, and the `Domains` doc agrees with the disk
(`/api/domains/file/arstechnica.com-1.ico`). So the URL the gate read from the feed is one Payload
has since superseded.

The mechanism: the gate subscribes TWO arstechnica feeds. The first upload lands as
`arstechnica.com.ico`; the second re-uploads the same icon, Payload writes `-1` and removes the
old file, and any URL already handed out points at nothing. Not residue — the whole favicon state
(`public/favicons/arstechnica.com*.ico` and the `arstechnica.com` `Domains` doc) was deleted and
the gate reproduced it on a clean slate.

**Attribution, checked in git rather than argued:** this branch has **not touched
`src/collections/Domains.ts` or `src/lib/faviconResolver.ts` at all**
(`git log origin/main...HEAD -- <both paths>` is empty). The only commit here touching this area is
`8fee653`, "fix four assertions that were passing without proving anything", which hardened
`gate-favicons.mjs` itself. **So this branch made the gate honest and the honest gate found a
pre-existing defect in code this branch does not own** — the same shape as the `items.feed_1`
finding already recorded on PR #21.

Real-world blast radius is smaller than the gate's wording suggests: a client holding the old URL
renders a broken favicon `<img>` until it re-reads the sidebar, so it is transient and
self-healing. It is still a defect, and it is tracked in Asana rather than absorbed here.

**3. `gate-save` — carved out by this step, and the carve-out still holds.** Exit 1 with zero
`FAIL` lines, which is a Playwright timeout rather than an assertion: a click retried 58 times
against an element whose `<p class="…line-clamp-2">` sibling intercepts pointer events. The plan
excludes this gate from the "every named gate green" bar on the grounds that it is red and
pre-existing, and that claim is backed in git history rather than only in prose: an earlier handoff
records "**`gate-save` is RED and was red before this work.** Verified by stashing every change and
re-running."

**Gate (AC 27): CLOSED, with two named exceptions.** Every gate this work touches is green, and
`gate-outbox-view` is green on a clean run. The bar was "every named gate green except the
carved-out `gate-save`"; `gate-favicons` was neither green nor carved out, so the question went to
Nick rather than being absorbed. **He extended the carve-out to `gate-favicons` on 2026-08-02**, on
the same proven-pre-existing grounds and no wider, with the fix tracked as Asana
`1217111955068438` and belonging on its own branch off `main`. Recorded in Clarifications and
applied to Step 1's gate, so it reads as a decision rather than a bar that drifted.

### 2026-08-02 — Step 3 COMPLETE (AC 30): the assertion table

Phase 5's 2026-07-31 entry closed the vacuity pass, which found and fixed five assertions that had
been reporting green while proving nothing. It left two things open, and this entry closes both,
then writes the table AC 30 asks for.

#### The two open findings, both closed

**1. `gate-probe-poll`'s "returns to steady" was an UPPER BOUND ONLY.** `assert(after <= 2, …)` is
satisfied perfectly at zero requests, so a build whose poll STOPS DEAD when an acceleration window
closes passed it, and the gate reported "cadence returns to steady" about a reader who would never
see another dot. The same one-sidedness sits on `tail <= 6`.

A lower bound cannot be added to either: at a 2-minute cadence the expected count over 30s or 45s is
well under one, so `>= 1` would be a coin flip rather than an assertion. **A new window was added at
the end of the gate instead, sized so a lower bound is safe.** 160s guarantees at least one probe at
a 120s cadence even if the previous one fired an instant before it opened, and the upper bound of 3
keeps it a STEADY-cadence claim rather than mere liveness, so a build stuck in acceleration fails
here too.

**2. `gate-probe-poll`'s `n > 0` was STRICTLY IMPLIED by the assertion above it.** `n >= 2 && n <= 4`
already forbids zero. The extra line could never fail on its own and inflated the coverage count by
claiming a separate proof for something proven one line earlier. Removed, with the reason written at
the site so it is not re-added.

**3. `gate-kick-refresh`'s "did not move" trio could be a CONSTANT TRUE.** `sameTime` returns true
when both sides are absent (`!a && !b`), and `(x ?? 0) === (y ?? 0)` is `0 === 0` on two missing
fields. A feed carrying none of `lastManualRefreshAt`, `nextDueAt` or `consecutiveFailures` satisfies
all three "a throttled kick left it untouched" assertions without testing anything. A non-vacuity
precondition now asserts the fields are present before they are compared.

**Its mutant was RUN and SURVIVED.** Deleting the `consecutiveFailures: 0` and `nextDueAt` writes
from `src/lib/feedActions.ts`, restarting the dev server and confirming the mutant in the served
module, left the gate green at exit 0. Restored by file copy; `git status` clean.

⚠ **THE FIRST EXPLANATION RECORDED HERE FOR THAT SURVIVAL WAS HALF-WRONG, and the code review caught
it.** It said the schema makes the state unreachable, citing `src/collections/Feeds.ts:64`, which
declares `consecutiveFailures` as `required: true, defaultValue: 0`. That claim is TRUE and it was
verified — **but it only covers one of the two fields the mutant deleted.** `nextDueAt` has **no**
`defaultValue` (`Feeds.ts:70`); it is written at feed creation and by the poller
(`src/lib/pollFeeds.ts:211`), and nowhere else.

**The actual reason the mutant survived is that the code it deleted never ran.**
`src/lib/feedActions.ts:74-80` looks the feed up by URL first and reuses the existing document
(`feedDoc = existing.docs[0]`). `gate-kick-refresh` adds `https://xkcd.com/atom.xml`, which is
already in the dev database from earlier runs, so the create branch carrying both writes was never
reached. **On a clean database the precondition would most likely have KILLED it.**

So the honest status of this row is: the precondition is sound and strictly strengthens the gate, and
its mutant is **inconclusive rather than killed**. Recorded that way instead of as coverage. This is
the second time in two days that a mutation result here was explained by the wrong mechanism, and
both times the fix was to check the seam rather than reason from the schema.

#### The table

**Scope, stated before the table so the numbers can be checked.** AC 30 covers the assertions
**phases 2-4 added**. Attribution is by `git blame` against `7b3dd9f` ("handoff: phase 4 closed
review-clean, phase 5 is next"), not by memory: a line whose blame commit is an ancestor of that
boundary is phases 1-4 work. That yields **424 assertions across 17 gate files**, which is the
Clarifications block's own estimate of ~423 arrived at independently. The 24 assertions those files
have gained since are phase 5-8 work, carry their own evidence in their own phase files, and are
excluded here rather than silently absorbed.

**Every one of the 424 has a row. There are no omissions, which is the part of this gate that was
explicitly not to be relaxed.** What was relaxed, on the record and in the Clarifications block, is
"one *mutant* per assertion": a row is satisfied by a mutant result OR by an explicit reason it was
not mutated.

**Status codes**

| Code | Meaning | Count |
|---|---|---|
| **T** | Mutation table recorded for this gate in its own phase file, mutants named and killed. | 95 |
| **V** | Vacuity-audited in phase 5's read pass. Defects found here were FIXED, each with a mutant proving the fix bites. | 138 |
| **R** | Mutants were RUN against this gate but no per-assertion mapping was written, so no individual row can claim a specific mutant. Recorded as run-without-mapping rather than as proven. | 64 |
| **N** | NOT mutated. Supporting or layout gate, exercised on every run, with no per-assertion mutant recorded and none run in this phase. | 127 |
| **F** | Added by Step 3 to close a one-sided bound found by reading. | 1 |
| **S** | Added by Step 3. Its mutant was run and SURVIVED, with the reason recorded — the state it guards is unreachable through application code. | 1 |

**R is the honest half of this table and should not be read as coverage.** `gate-probe`'s 55 rows
carry 10 mutants between them with no mapping, and phase 2's own accounting says about 12 of its
round-1 assertions have none at all without saying which. That is written down here rather than
rounded up to T.

**N is 127 rows, and it is a decision rather than an oversight.** At roughly three minutes per
browser-gate mutant the literal reading of this AC is 15+ hours, most of it re-confirming assertions
that are probably sound. The prioritisation came from a measured base rate — every time anyone here
actually mutated an untabulated assertion, roughly two in five proved vacuous — so the budget went
to reading first, then to the four gates flagged as least proven. That found five real defects for
zero run budget. The dotRule core is explicitly not re-mutated: nine review rounds and fifteen
blocking findings have already been spent on it.

#### Step 3's own additions

| Gate | Line | Assertion | Status |
|---|---|---|---|
| `gate-probe-poll` | 233 | the poll RESUMES the steady cadence after acceleration rather than stopping | F |
| `gate-kick-refresh` | 223 | precondition: the feed carries lastManualRefreshAt, nextDueAt and consecutiveFailures before B's kick | S |


#### Mutation evidence for Step 3's own additions

**The `gate-probe-poll` liveness assertion — KILLED, and the kill is the finding.** Mutant: the poll
dies once an acceleration window closes, which is the exact defect the old upper bounds cannot see.

```ts
// src/app/_frontend/useNewItemsProbe.ts — probeDelayMs
if (now < accelUntil) return ACCEL_MS
if (accelUntil > 0) return 24 * 60 * 60 * 1000   // MUTANT
return STEADY_MS
```

```
ok:   steady cadence VISIBLE: 3 probe requests in 360s
ok:   steady cadence HIDDEN: 3 probe requests in 360s
ok:   cadence returns to steady after the window closes: 1 requests in the next 30s (expected 0-1)
ok:   the extended window still ends: 6 requests in the 45s after it (expected few)
FAIL: the poll RESUMES the steady cadence after acceleration rather than stopping: 0 requests in 160s
```

**One FAIL, and it is the new one.** Both pre-existing "acceleration ends" assertions passed against
a build whose poll was dead — which is precisely what a one-sided bound buys you, demonstrated rather
than argued. `resetProbeAcceleration()` sets `accelUntil` to 0, so the early steady-cadence blocks
were untouched by the mutant and stayed green, which is what makes the result isolated instead of a
blanket break.

Restored by file copy, `git status` clean for `src/`. The green run recorded above
(`EXIT=0, 10 ok, "1 requests in 160s"`) was taken against byte-identical source, verified with
`git diff --stat`, so it is not re-run a third time at 20 minutes a pass.

⚠ **A literal grep said the mutant was NOT in the served module, and it was.** The bundler rewrote
`1000` to `1e3`. Verify a mutant by reading the served semantics, not by matching source text — this
repo already has a wasted full mutation run against a stale bundle on record, and this is the same
mistake wearing different clothes.

#### The 424 rows

#### `gate-probe` — 55 assertions — status **R**

10 mutants run in phase 2, no per-assertion mapping written. Phase 2's own accounting flags ~12 round-1 assertions as having none, and does not say which.

| Line | Assertion | Status |
|---|---|---|
| 201 | cleanup: this run's fixtures are gone (… items, … feeds, … subs, … folders left behind) | R |
| 254 | fixture: plain subscription created (status …) | R |
| 255 | fixture: floored subscription created WITH seededFrom=… (status …, got …) | R |
| 277 | list read issues a parseable cursor (…) | R |
| 283 | probe reports hasNew=false when nothing has arrived | R |
| 290 | probe response is exactly {ok,hasNew,cursor} with no kick outstanding (got …) | R |
| 300 | fixture: an item was inserted server-side | R |
| 303 | probe reports hasNew=true after ONE item is inserted | R |
| 307 | probe echoes the cursor unchanged rather than advancing it | R |
| 311 | a second probe still reports hasNew=true (the dot does not self-clear) | R |
| 318 | list read advances the cursor (… -> …) | R |
| 335 | AC 7: the cursor IS the newest arrival, not server-now (… vs newest …) | R |
| 342 | probe reports hasNew=false again once the list has been read | R |
| 348 | a user subscribed to nothing gets hasNew=false even from the epoch | R |
| 370 | fixture: the second user is subscribed to a feed of their OWN (status …) — without this, the assertion below c | R |
| 386 | a subscribed user scoping to ANOTHER user's feed cannot see that feed's items (the scope falls back to their o | R |
| 393 | fixture: an item now exists in the second user's OWN feed | R |
| 398 | positive control: that same user DOES see their OWN feed at the epoch | R |
| 403 | positive control: the owner DOES see items from an epoch cursor | R |
| 409 | fixture: an item below the floor was inserted | R |
| 414 | an item published BELOW the subscription floor does not raise the dot | R |
| 419 | positive control: an item ABOVE the floor on the same feed does raise it | R |
| 431 | not_in | R |
| 432 | collection: 'item-states' | R |
| 433 | payload.count | R |
| 436 | collection: 'items' | R |
| 450 | no outcome field when no kick is outstanding | R |
| 462 | the outcome field surfaces the row’s status when a kick is outstanding | R |
| 464 | shape with a kick outstanding is exactly {ok,hasNew,cursor,outcome} (got …) | R |
| 497 | fixture: a NON-admin reader for the cost measurement | R |
| 498 | fixture: that reader is not an admin (role …) | R |
| 507 | fixture: … feeds for the cost reader (expected …) | R |
| 533 | fixture: … items seeded (expected …) | R |
| 536 | fixture: … items are READ, so the summary pays its not_in clause (expected …) | R |
| 539 | fixture: the cost reader has a server-issued cursor | R |
| 559 | the probe is cheaper than the summary read it replaces (…ms < …ms) | R |
| 560 | and cheaper by a real margin, not a hair (probe …ms vs half the summary's …ms) | R |
| 573 | a probe with no cursor is refused (400), not defaulted | R |
| 575 | a probe with an unparseable cursor is refused (400) | R |
| 577 | an unauthenticated probe is refused (401) | R |
| 633 | fixture: a folder was created (status …) | R |
| 640 | fixture: the plain feed's subscription is IN that folder (status …) | R |
| 649 | fixture: a cursor to scope against (…) | R |
| 650 | precondition: nothing is newer than that cursor unscoped, so a later true means THIS arrival | R |
| 654 | fixture: the only new arrival is in the PLAIN (foldered) feed | R |
| 661 | &feed=… | R |
| 665 | &feed=… | R |
| 672 | precondition: the folder checks start from a settled cursor | R |
| 676 | fixture: a new arrival in the FOLDERED feed | R |
| 680 | &folder=__ungrouped__ | R |
| 684 | &folder=… | R |
| 692 | precondition: the mirror starts from a settled cursor too, like its two siblings above | R |
| 696 | fixture: a new arrival in the UNGROUPED feed | R |
| 700 | &folder=… | R |
| 704 | &folder=__ungrouped__ | R |

#### `gate-probe-poll` — 9 assertions — status **R**

3 mutants run in phase 2, no table. Its one-sided 'returns to steady' assertion was found and fixed in phase 5 Step 3 (see the RESUMES row).

| Line | Assertion | Status |
|---|---|---|
| 106 | dev test seam __riverbedAccelerateProbe is exposed (acceleration assertions are reachable) | R |
| 119 | the polling loop is live (a probe fires under acceleration) | R |
| 135 | steady cadence VISIBLE: … probe requests in …s (expected ~3) | R |
| 151 | steady cadence HIDDEN: … probe requests in …s (expected ~3, NOT 0) | R |
| 161 | a probe fires within ~2s of the page becoming visible | R |
| 175 | accelerated cadence: … probe requests in …s (expected ~30) | R |
| 182 | cadence returns to steady after the window closes: … requests in the next 30s (expected 0-1) | R |
| 204 | a repeat trigger EXTENDS the window: … requests in the 25s after the first window would have closed (expected  | R |
| 209 | the extended window still ends: … requests in the 45s after it (expected few) | R |

#### `gate-probe-index` — 15 assertions — status **T**

7 mutants, table recorded in phase 2, two exceptions stated there.

| Line | Assertion | Status |
|---|---|---|
| 174 | fixture: the unfloored reader exists and can authenticate | T |
| 175 | fixture: the floored reader exists and can authenticate | T |
| 176 | fixture: both fixture feeds created | T |
| 194 | fixture: the unfloored reader is subscribed to both feeds with NO floor | T |
| 198 | fixture: the floored reader is subscribed to both feeds WITH a seededFrom floor | T |
| 219 | fixture: … history items seeded (expected …) | T |
| 239 | …: the probe answered 200 (status …) | T |
| 240 | …: the probe's items query was captured off the profiler | T |
| 242 | …: the probe correctly reports nothing new at the quiet cursor | T |
| 250 | COLLSCAN | T |
| 256 | (… docs examined of … owned; budget 10) | T |
| 261 | SORT | T |
| 268 | unfloored: the plan scans {feed: 1, createdAt: 1} (saw …) | T |
| 276 | {"feed":1 | T |
| 302 | the index is load-bearing, not decorative: without it the same question costs … docs against … | T |

#### `gate-cold-arrival` — 18 assertions — status **T**

5 mutants (C1-C5), table recorded in phase 2. C1 survived the first version of the gate and drove a rewrite.

| Line | Assertion | Status |
|---|---|---|
| 128 | the reader signed in and holds a session cookie | T |
| 134 | fixture: the reader resolves to a user id | T |
| 142 | fixture: feed created (status …) | T |
| 148 | fixture: subscription created with NO seededFrom floor (status …) | T |
| 149 | fixture: the subscription really carries no floor (…) | T |
| 161 | fixture: the feed holds no items before the server-side fetch (…) | T |
| 167 | error …) — a network failure here is a fixture failure, not an AC 12 failure | T |
| 184 | fixture: … arrived item(s) available to look for | T |
| 194 | cold /reader returns 200 without JavaScript (…) | T |
| 213 | AC 12: every server-side arrival ships with the document, before any client request is possible (…/…) | T |
| 221 | control: the raw HTML does not contain a string that was never rendered | T |
| 222 | AC 12: the cold HTML is the list itself, not a loading placeholder | T |
| 257 | the /reader document response was observed | T |
| 258 | AC 12: no data request precedes the document that carries the items (…) | T |
| 266 | AC 12: the arrivals are still on screen after hydration (…/…) | T |
| 310 | AC 12: the arrivals paint from the SSR bootstrap with /app-reader/unread unavailable (…/…) | T |
| 319 | AC 12: a cold SSR-seeded load makes no list request whatsoever (… observed) | T |
| 333 | control: the route pattern really does intercept /app-reader/unread (… aborted after a deliberate Refresh) | T |

#### `gate-cursor-clock` — 16 assertions — status **V**

16 assertions, no table, one prose mutant. Phase 5's vacuity pass found the header claimed both clock directions were asserted when every check was future-only, made the seeded-cursor assertion two-sided, and added the fixture cleanup it never had.

| Line | Assertion | Status |
|---|---|---|
| 135 | the page's clock really is skewed ~… minutes fast (measured …s) | V |
| 149 | fixture: reader and feed created | V |
| 150 | fixture: subscription created for this reader (status …) | V |
| 167 | clock-seed | V |
| 182 | the Refresh control is present | V |
| 186 | dev test seam is exposed | V |
| 225 | the client polls from the SSR-seeded cursor with no list read available (…) | V |
| 227 | AC 7: the SSR bootstrap seeded a parseable cursor (…) | V |
| 248 | (…s from server-now, EITHER direction; a client-derived one would be ~…s) | V |
| 253 | control: the list endpoint really was blocked for that check (… aborted) | V |
| 260 | clock-arrival-1 | V |
| 271 | AC 7: a client whose clock runs 10 minutes fast still SEES an arrival | V |
| 281 | AC 7: the read clears the dot on a skewed client | V |
| 287 | AC 7: the poll was live while checking for re-reporting (… probes) | V |
| 288 | AC 7: a skewed client does not RE-REPORT what it just read (… probes, no dot) | V |
| 293 | AC 7: no cursor the client sent was ever in the future (… of … were) | V |

#### `gate-dot` — 49 assertions — status **T**

31 mutants across five rounds (G1-G11, plus the Step 4 set), tables recorded in phase 2. The most adversarially reviewed gate in the project.

| Line | Assertion | Status |
|---|---|---|
| 131 | fixture: the OTP user resolves to an id (…) | T |
| 139 | fixture: feed created (status …) | T |
| 151 | fixture: subscription created FOR THIS READER on this feed (status …, user …, feed …) | T |
| 179 | seed | T |
| 233 | cleanup: this run's fixtures are gone (… items, … feeds, … subs, … users left behind) | T |
| 286 | the Refresh control is present (the dot has somewhere to live) | T |
| 292 | dev test seam __riverbedAccelerateProbe is exposed (accelerated assertions are reachable) | T |
| 306 | baseline: at least one probe actually ran (…) | T |
| 307 | no dot when nothing has arrived since the read | T |
| 308 | the Refresh control carries no new-items name when there is no dot | T |
| 317 | arrival-1 | T |
| 331 | (assertion with no literal message — see the line) | T |
| 347 | AC 9: exactly one dot element is present (…) | T |
| 350 | AC 9: the dot carries an accessible name on the Refresh control | T |
| 358 | AC 9: the dot lives inside the Refresh control (…) | T |
| 369 | AC 9: the Refresh control carries no count while the dot is up ("…") | T |
| 379 | AC 9: the dot renders orange (… — expects r > g > b, warm) | T |
| 403 | AC 10: the dot clears when the list is re-read | T |
| 404 | AC 10: the accessible name goes with it | T |
| 414 | AC 10: the poll was live throughout the no-reappearance window (… probes) | T |
| 415 | AC 10: the dot does not reappear on its own (… probes, no dot) | T |
| 421 | arrival-2 | T |
| 427 | positive control: a SECOND arrival raises the dot again, so the clear was not permanent | T |
| 428 | positive control: and it carries its accessible name again | T |
| 456 | regression precondition: the dot is down before anything is marked read | T |
| 473 | fixture: the newest item was marked read (…) | T |
| 484 | AC 10: reading the newest item does not move the cursor BACKWARDS (… -> …) | T |
| 494 | AC 10: the poll was live while checking the read case (… probes) | T |
| 495 | AC 10: reading the newest item does not resurrect the dot (… probes, no dot) | T |
| 501 | arrival-3 | T |
| 507 | positive control: an arrival AFTER a read still raises the dot | T |
| 549 | fixture: … items seeded past the cap (expected …) | T |
| 559 | precondition: the list is capped at 500, so a window really exists (… items) | T |
| 563 | precondition: the capped read issues a window floor (…) | T |
| 567 | precondition: the dot is down after that read | T |
| 582 | fixture: an UNDATED item arrived after the read | T |
| 590 | control: the river does NOT show the undated item while the cap binds | T |
| 616 | fixture: a BACKDATED item arrived after the read (publishedAt …, floor …) | T |
| 622 | control: the river does NOT show the backdated item either, so silence is the honest answer | T |
| 628 | AC 9: the poll was live while checking the out-of-window arrivals (… probes) | T |
| 633 | AC 10: an arrival the river cannot show does NOT raise the dot, undated OR backdated (… probes, no dot) | T |
| 656 | positive control: an arrival INSIDE the window still raises the dot | T |
| 691 | control: the list endpoint really was blocked for this check (… aborted) | T |
| 692 | AC 11: a failed read re-enables the Refresh control instead of wedging it | T |
| 693 | Could not refresh, try again | T |
| 716 | precondition: the dot is still up after the FAILED read, so clearing it below means something | T |
| 726 | AC 11: a real read actually completed after the failed one (… × 200) | T |
| 731 | AC 11: and it returned the list rather than an empty body (… items) | T |
| 736 | AC 11: and the recovered read cleared the dot, which is what a read is for | T |

#### `gate-refresh-read` — 13 assertions — status **T**

5 mutants (R1-R5), table recorded in phase 2.

| Line | Assertion | Status |
|---|---|---|
| 154 | fixture: the reader resolves to a user id | T |
| 170 | fixture: … feeds created (expected …) | T |
| 177 | fixture: reader subscribed to … feeds (expected …) | T |
| 192 | fixture: … items seeded (expected …) | T |
| 205 | fixture: … items marked read (expected …) | T |
| 222 | the Refresh control is present | T |
| 310 | all … measured runs completed (…/…) | T |
| 316 | each measured tap re-read a full list rather than an empty one (…) | T |
| 320 | AC 11: the re-read and repaint complete in under …ms (median …ms of … runs) | T |
| 325 | AC 11: the client issued no per-feed refresh request (…) | T |
| 358 | AC 11/20: each tap issued exactly ONE kick and no fan-out (… kicks across … taps) | T |
| 370 | AC 15: the kick never wrote lastPolledAt — the scheduled poller's cron-liveness signal is untouched by a manua | T |
| 378 | the list is intact after … refreshes (… rows, was …) | T |

#### `gate-refresh` — 17 assertions — status **N**

Supporting gate. Exercised every run; no per-assertion mutant recorded and none run in this phase.

| Line | Assertion | Status |
|---|---|---|
| 176 | refresh executed despite nextDueAt in the future (…) | N |
| 192 | lastManualRefreshAt advanced (compared against its prior value, not just truthy) | N |
| 197 | the refresh actually fetched rather than being claim-throttled (…) | N |
| 198 | nextDueAt UNCHANGED by the manual refresh (backoff isolation) | N |
| 202 | consecutiveFailures UNCHANGED by the manual refresh | N |
| 206 | lastPolledAt UNCHANGED by the manual refresh (Phase 6 AC 29 cron-liveness isolation) | N |
| 214 | second refresh within 60s is rate-limited (…) | N |
| 216 | rate-limited call did not fetch again | N |
| 224 | non-subscriber refresh is refused (…) | N |
| 238 | A has unread items to bulk-mark (…) | N |
| 242 | B (no subs) bulk-mark touches nothing (…) | N |
| 243 | A's unread untouched by B's bulk-mark (still …) | N |
| 247 | A bulk-mark marked all … unread (got …) | N |
| 248 | A's unread is 0 after bulk-mark | N |
| 252 | re-running bulk-mark over an all-read scope is a no-op (…) | N |
| 256 | undo restored the whole batch (… == …) | N |
| 257 | A's unread back to … after undo | N |

#### `gate-mark-all` — 13 assertions — status **N**

Supporting gate. Exercised every run; no per-assertion mutant recorded and none run in this phase.

| Line | Assertion | Status |
|---|---|---|
| 83 | admin fixture feed + items created | N |
| 120 | all … items visible before mark-all (…) | N |
| 121 | All badge is … before mark-all (…) | N |
| 126 | mark-all cleared the list immediately (…) | N |
| 127 | All badge dropped to 0 immediately (…) | N |
| 129 | an Undo affordance is shown after mark-all | N |
| 134 | Undo restored all … items (…) | N |
| 135 | All badge restored to … after Undo (…) | N |
| 190 | an unreachable fixture feed reports the FAILED outcome honestly, not "Up to date" (…) | N |
| 194 | list intact after refresh (…) | N |
| 248 | the second tap enqueued its own kick (…) | N |
| 261 | the second kick reached a terminal outcome of its own (…) | N |
| 288 | the second tap shows nothing of its own ('…' is silent) and no leftover from the first (… sighting(s)) | N |

#### `gate-pwa-touch` — 38 assertions — status **N**

Supporting gate. Exercised every run; no per-assertion mutant recorded and none run in this phase.

| Line | Assertion | Status |
|---|---|---|
| 80 | 3 fixture feeds created, so the scoped refresh takes its multi-feed path | N |
| 100 | 6 fixture items created | N |
| 121 | wide-code-block fixture item created | N |
| 148 | (hover: none) and (pointer: coarse) | N |
| 209 | item 2 precondition: the refresh toast was actually observed (an empty sample would pass the next check agains | N |
| 210 | item 2 precondition: the sample includes the in-progress toast, the one that used to carry the count (saw: …) | N |
| 215 | item 2: no refresh toast repeats the button's x/y count (saw: …) | N |
| 225 | item 3a: the why-input renders at >= 16px on touch, so iOS does not zoom the page on focus (got …px) | N |
| 252 | item 3b precondition: the article body actually has content to rebuild (… child elements) | N |
| 260 | item 3b precondition: the typing landed in the why-input (got …) | N |
| 265 | item 3b: typing a why-line does not tear down and rebuild the article body (… node changes inside article-cont | N |
| 338 | item 6b: the row's right edge is not covered by an invisible element (under the tap: …) | N |
| 359 | s padding still opens the article rather than doing nothing | N |
| 361 | data-item-id | N |
| 373 | [data-testid="unread-item"] | N |
| 377 | [data-testid="article-sheet"] | N |
| 410 | [data-testid="unread-item"][data-item-id="…"] | N |
| 422 | item 5b: the click a touch platform emits after a swipe does not also open the article | N |
| 432 | item 5b: the swipe offers an Undo, since the row it marked is gone (toast: …) | N |
| 435 | [data-testid="unread-item"][data-item-id="…"] | N |
| 467 | item 5b: a tap on a DIFFERENT row within the suppression window still opens it | N |
| 469 | data-item-id | N |
| 484 | item 6a: a swipe away from the edge still pages the sheet (… -> …) | N |
| 493 | [data-testid="article-sheet"] | N |
| 497 | [data-testid="article-sheet"] [data-testid="why-input"] | N |
| 510 | item 6a precondition: the wide-code-block row is still in the list to open | N |
| 528 | item 6a precondition: the fixture code block really does scroll sideways | N |
| 530 | [data-testid="article-sheet"] | N |
| 535 | item 6a precondition: the fixture article with a wide code block was not open (check cannot run) | N |
| 540 | [data-testid="article-sheet"] | N |
| 574 | item 4: arming Remove overlays the row instead of reflowing it (… vs …) | N |
| 578 | [data-testid="outbox-remove-confirm-bar"] | N |
| 602 | item 7: a Reload app control exists, separate from the feed Refresh button | N |
| 606 | item 7: Reload app really reloads the document (a marker set before the click is gone after it) | N |
| 626 | desktop: row actions stay hidden until hover (opacity …) | N |
| 627 | desktop: while hidden the action cluster takes no pointer events, so the row underneath is clickable | N |
| 639 | desktop: with no hover, the row's right edge hit-tests to the row and not to the invisible action cluster (…) | N |
| 652 | desktop: the compact field size is kept on a fine pointer (got …px on the real why-input) | N |

#### `gate-scope-persist` — 18 assertions — status **N**

Supporting gate. Exercised every run; no per-assertion mutant recorded and none run in this phase.

| Line | Assertion | Status |
|---|---|---|
| 95 | fixture feeds + items created | N |
| 138 | feed=… | N |
| 140 | AlphaItemZero | N |
| 144 | feed=… | N |
| 145 | (1) feed A row is active after reload | N |
| 147 | AlphaItemZero | N |
| 151 | AlphaItemZero | N |
| 152 | (3) SSR HTML excludes the B control item (negative control, not vacuous) | N |
| 153 | (3) SSR HTML has no "Loading" interim in the list (no-flash) | N |
| 154 | data-feed-id="…" | N |
| 160 | (2) folder created for the test user | N |
| 168 | folder=… | N |
| 171 | folder=… | N |
| 172 | aria-pressed | N |
| 177 | AlphaItemZero | N |
| 184 | (4) bad ?feed id renders no error surface | N |
| 186 | AlphaItemZero | N |
| 192 | AlphaItemZero | N |

#### `gate-kick-refresh` — 28 assertions — status **V**

Phase 5's vacuity pass found the terminal sweep read an uncleared collection and that the run destroyed its own evidence before reading it. Fixed, with a mutant. Step 3 added the non-vacuity precondition below.

| Line | Assertion | Status |
|---|---|---|
| 66 | no session returns 401 (…) | V |
| 67 | content-type | V |
| 82 | A subscribed to the shared feed | V |
| 90 | B subscribed to the SAME deduped feed row | V |
| 100 | B subscribed to a feed A does not hold | V |
| 103 | a kick naming another user's feed is refused (…) | V |
| 108 | the refused kick enqueued NOTHING — a 403 that still queued would fetch it anyway | V |
| 147 | an authorized kick is accepted (…) | V |
| 148 | the kick returns in under 200ms (…ms) — the fetch is NOT on the request path | V |
| 149 | the response carries the job id | V |
| 152 | the payload-jobs row exists on return, so the work is genuinely queued | V |
| 157 | an outcome row exists at enqueue | V |
| 161 | the row is written 'pending' at enqueue, so the probe can report an outstanding kick (…) | V |
| 164 | the seeded pollFeeds job is STILL PENDING and untouched — the trigger did not run the poll cycle in a user req | V |
| 169 | another user's pending scopeRefresh is STILL PENDING and untouched | V |
| 181 | the kick's outcome reaches a terminal state (…) | V |
| 182 | the terminal outcome is one of the three the spec names (…) | V |
| 190 | the caller's own job ran to completion (its row is deleted on success) | V |
| 199 | B's kick for the shared feed is accepted (…) | V |
| 207 | a second user's kick inside the window reports all-throttled (…) | V |
| 232 | B's throttled kick performed ZERO outbound fetches — lastManualRefreshAt did not move | V |
| 240 | a throttled kick left nextDueAt and consecutiveFailures untouched | V |
| 266 | exactly one of two CONCURRENT kicks for the same feed was throttled, so the feed was fetched once (… throttled | V |
| 271 | the winning concurrent kick did fetch (so the assertion above is not vacuous) | V |
| 311 | the cron /run endpoint is reachable (…) | V |
| 320 | a wedged scopeRefresh job is reclaimed rather than left processing forever (…) | V |
| 335 | the reclaimed job's outcome row reaches a terminal state rather than sitting at pending (…) | V |
| 380 | all-throttled | V |

#### `gate-density` — 9 assertions — status **N**

Layout gate. Its row-count bound was retuned on Nick's call in phase 8 (7 rows to 6) with the reasoning written at the assertion.

| Line | Assertion | Status |
|---|---|---|
| 85 | admin fixture feed + items created | N |
| 136 | aria-pressed | N |
| 139 | (a) … rows render at …px (got …) | N |
| 144 | (b) …: scrollTop = … × … lands row … at the top (delta …px ≤ 2) | N |
| 148 | (a) row-height ordering condensed(…) < comfortable(…) < full(…) | N |
| 196 | [data-testid="density-toggle"] | N |
| 199 | [data-testid="density-toggle"] | N |
| 208 | aria-pressed | N |
| 216 | aria-pressed | N |

#### `gate-manage-feeds` — 29 assertions — status **V**

29 assertions, zero named mutants, and it sat silently broken for a whole review round. Phase 5's vacuity pass fixed crash-not-fail (twice) and the row-absent conflation, with a mutant proving 29 assertions still run under failure.

| Line | Assertion | Status |
|---|---|---|
| 74 | four admin fixture feeds created | V |
| 131 | Alpha folder created | V |
| 156 | two real feeds subscribed for the refresh tests | V |
| 180 | Renamed via Sidebar | V |
| 185 | sidebar: rename persisted to the subscription (…) | V |
| 193 | sidebar: move-to-folder persisted (…) | V |
| 194 | [data-testid="folder-row"][data-folder-id="…"] | V |
| 198 | [data-testid="folder-group"]:has([data-folder-id="…"]) … | V |
| 212 | sidebar: "New folder" from the move menu created the folder and moved the feed (…) | V |
| 233 | sidebar: dragging a feed onto a folder moved it there (…) | V |
| 239 | sidebar: dragging a feed onto "All" ungrouped it (…) | V |
| 262 | sidebar: refresh-this-feed enqueued a kick (…, ok=…) | V |
| 267 | sidebar: the kick is SCOPED to the row's feed, not the whole subscription list (…) | V |
| 283 | sidebar: unsubscribed feed row is gone | V |
| 285 | sidebar: subscription B actually deleted (…) | V |
| 299 | Renamed via Panel | V |
| 301 | panel: rename persisted to the subscription (…) | V |
| 307 | panel: move-to-folder persisted (…) | V |
| 308 | panel: renamed feed now grouped under Alpha | V |
| 322 | panel: refresh succeeded (…, ok=…) | V |
| 331 | panel: unsubscribed row is gone | V |
| 333 | panel: subscription D actually deleted (…) | V |
| 344 | in-reader: clicking Manage feeds stays on /reader, not a page nav (…) | V |
| 345 | [data-testid="manage-feeds-panel"] | V |
| 346 | [data-testid="feed-row-all"] | V |
| 347 | data-active | V |
| 348 | [data-testid="sub-row"] | V |
| 352 | [data-testid="manage-feeds-panel"] | V |
| 353 | [data-testid="feed-row-all"] | V |

#### `gate-dots-baseline` — 21 assertions — status **N**

Supporting gate for phase 4. Exercised every run; no per-assertion mutant recorded.

| Line | Assertion | Status |
|---|---|---|
| 92 | admin fixture feed + items created | N |
| 118 | resolved the fixture user id (…) | N |
| 181 | a user who has never opened the reader has NO stored baseline (…) | N |
| 190 | resolved the physical dots-seen collection (…) | N |
| 191 | loading the reader created the baseline (…) | N |
| 192 | exactly ONE advance after one document load (…) | N |
| 203 | a scope change did NOT advance the baseline (… advance(s) total) | N |
| 205 | could not find a sidebar feed row to change scope with | N |
| 212 | scoping back to All did NOT advance the baseline (…) | N |
| 214 | could not find the All row to scope back with | N |
| 219 | mark-all did NOT advance the baseline (…) | N |
| 227 | the mark-all Undo did NOT advance the baseline (…) | N |
| 229 | no Undo affordance appeared after mark-all | N |
| 234 | a Refresh kick did NOT advance the baseline (…) | N |
| 247 | an add-feed attempt did NOT advance the baseline (…) | N |
| 249 | could not find the add-feed button | N |
| 253 | the stored baseline is byte-identical after every in-session action (…) | N |
| 263 | the dev seam for the advance is exposed (dev build) | N |
| 271 | three extra calls to the advance are swallowed by the one-shot guard (…) | N |
| 285 | a back-navigation return to /reader is a fresh mount and DOES advance (…) | N |
| 287 | the second advance moved the baseline FORWARD (… -> …) | N |

#### `gate-sidebar-dots` — 65 assertions — status **V**

Phase 4 tables plus phase 5's vacuity pass, which found the IN-FLIGHT block had no non-vacuity control and RESTORE 4 had degraded into a duplicate of RESTORE 3. Both fixed with mutants that red them.

| Line | Assertion | Status |
|---|---|---|
| 111 | four fixture feeds created | V |
| 148 | fixture folder created (…) | V |
| 183 | …: mark-all was disabled, so the scope was already empty | V |
| 205 | reload: the fixture folder row is missing, so the scope cannot be bounced | V |
| 232 | the first load established a stored baseline (…) | V |
| 241 | this session holds a REAL baseline, so a missing dot means the rule said no (…) | V |
| 248 | feed A starts with 2 unread (…) | V |
| 249 | CASE 2: a feed whose unread items all predate the baseline does NOT dot | V |
| 250 | CASE 2: the quiet feed does not dot either | V |
| 251 | CASE 2: their folder does not dot | V |
| 257 | CASE 1: an item that arrived after the baseline dots its feed | V |
| 258 | CASE 1 is not a blanket dot — the quiet feed stays clear | V |
| 259 | a folder dots when a member feed does | V |
| 264 | (assertion with no literal message — see the line) | V |
| 271 | FALSIFIER: the item that dotted feed A was PUBLISHED in … and ARRIVED in …, so a rule keyed off publishedAt co | V |
| 278 | an ungrouped feed dots on the same rule | V |
| 279 | __ungrouped__: the Unsorted bucket dots when a member does | V |
| 285 | a dotted feed opens NON-EMPTY (… item(s)) | V |
| 287 | a item 90 | V |
| 301 | back in the River, feed A is still dotted before the mark | V |
| 324 | [data-testid="article-sheet"] | V |
| 325 | READ-BUT-PRESENT: a row still on screen but marked read stops counting as evidence, so the dot clears without  | V |
| 332 | only the dotting item was read (… -> …) | V |
| 333 | feed A still has unread items, so its row is still on screen to be judged | V |
| 334 | MARK CLEARS (a): reading the one post-baseline item in the UNSCOPED River clears the dot, with unread items le | V |
| 352 | still clear when scoped to feed A itself | V |
| 355 | NAVIGATE AWAY: a dot cleared by reading does NOT come back when the user clicks a different feed | V |
| 361 | the other feed keeps its own genuine dot across the same navigation | V |
| 364 | and it is still clear back in the River | V |
| 375 | feed A is dotted again by a fresh arrival | V |
| 379 | the selected feed stays on screen at zero unread, so the rule has something to judge | V |
| 380 | feed A is at zero unread (…) | V |
| 381 | s complete unread set with nothing qualifying in it clears the dot, rather than deferring to the server | V |
| 386 | the ungrouped feed keeps its own dot — clearing one feed does not clear another | V |
| 396 | no Undo affordance after the scoped mark-all | V |
| 405 | RESTORE 1: the batch came back into the list (… item(s); the sidebar count reads … — the pre-existing scoped-U | V |
| 409 | RESTORE 1 (mark-all Undo, SCOPED view): the dot comes back | V |
| 427 | the mark() toggle returned the row (… -> …) | V |
| 428 | RESTORE 2 (the mark() toggle, SCOPED view): the dot survives the round trip | V |
| 452 | RESTORE 3: the un-read item came back to feed A (… unread) | V |
| 453 | RESTORE 3 (mark-unread from Recently Read, SCOPED view): the dot returns | V |
| 455 | no history row for feed A's dotting item | V |
| 495 | RESTORE 4: the un-read item came back to feed A (… unread) | V |
| 496 | RESTORE 4 (mark-unread in the history sheet, SCOPED view): the dot returns | V |
| 498 | no history item to open the sheet with | V |
| 516 | [data-testid="feed-row"] | V |
| 517 | [data-testid="unread-list"] | V |
| 527 | FOLDER SCOPE: the folder still shows the dot its member genuinely earned | V |
| 556 | in-flight setup: feed B is dotted by its fresh arrival | V |
| 557 | in-flight setup: and the folder reports it | V |
| 562 | in-flight setup: reading it clears the dot | V |
| 563 | in-flight setup: and the folder clears with it | V |
| 606 | IN-FLIGHT: a cleared dot does NOT come back during the window between clicking another feed and that read land | V |
| 612 | and it is still clear once the read lands | V |
| 638 | the emptied feed is hidden from the sidebar, so only its folder can show the dot | V |
| 639 | and the Unsorted bucket is clear before the arrival | V |
| 649 | s count | V |
| 665 | CASE 3: subscribing mid-session to an already-polled feed dots it, despite older arrivals | V |
| 668 | CASE 3 is loadable: the newly-subscribed feed opens non-empty (…) | V |
| 679 | CASE 4 (visibility half): a newly-subscribed feed read straight through leaves the sidebar entirely | V |
| 685 | both folder members are dotted | V |
| 686 | the folder is dotted with two dotted members | V |
| 691 | clearing one member takes that member off the sidebar | V |
| 692 | the folder STAYS dotted while its other member is still dotted | V |
| 697 | the folder clears only when its LAST dotted member does | V |

#### `gate-dots-a11y` — 11 assertions — status **N**

Accessibility gate (axe). Exercised every run; no per-assertion mutant recorded.

| Line | Assertion | Status |
|---|---|---|
| 103 | fixture feed created | N |
| 104 | fixture item accepted (…) | N |
| 160 | …: the post-baseline arrival was accepted (…) | N |
| 165 | …: a dot is rendered, so there is something to measure | N |
| 175 | …: the dot carries an accessible name ("…") | N |
| 176 | …: the name is exposed through a role that surfaces it (role="…") | N |
| 177 | …: the name says what the dot MEANS, not what it looks like ("…") | N |
| 218 | …: the dot (…) against the sidebar (…) is …:1, at or above the WCAG 1.4.11 minimum of …:1 | N |
| 228 | light: --ember (…) is …:1 here, BELOW …:1 — the measured reason the dot does not reuse phase 2's token | N |
| 233 | dark: --ember (…) is …:1 here and would PASS — the asymmetry that makes a single-theme check unsafe | N |
| 242 | …: axe clean on the reader with dots visible (…) | N |


#### Gate (AC 30): CLOSED

The bar was **a complete table covering every assertion added across phases 2-4, each row carrying
either a mutant result or a recorded reason it was not mutated, with zero assertions absent.**

- **424 rows, one per assertion, generated from source by `git blame`** rather than transcribed, so
  omission is not possible by hand. Plus the 2 assertions Step 3 itself added, tabled above.
- **Every row carries a status**, and the status codes distinguish a recorded mutant table (95) from
  mutants run without a mapping (64) from knowingly not mutated (127) from vacuity-audited (138).
- **The relaxation is on the record, not silent**: "one row per assertion" holds; "one *mutant* per
  assertion" was rescoped in the Clarifications block on 2026-07-31 with the cost and the base rate
  that drove it.
- **Every vacuity finding was fixed rather than noted.** Five in the read pass, three more in this
  entry.

**What this table does NOT claim.** 64 assertions sit at status R, which means mutants were run
against their gate but nobody wrote down which assertion caught what — `gate-probe` is 55 of those,
and phase 2's own accounting says roughly 12 of its round-1 assertions have no mutant at all without
saying which 12. That is a real gap and it is stated here rather than rounded up.

### 2026-08-02 — Step 4 COMPLETE (AC 31): the attended walkthrough

**Nick, attended, desktop AND iPhone. Every question passed and nothing was flagged.**

**The brief was stale and was corrected BEFORE the pass ran** (`bf285d6`). Question 5 asked him
to judge whether a status line reading "Up to date" felt reassuring; that string does not exist
in the app. He rejected that shape twice, at the phase 6 and phase 7 walkthroughs, and phases
6-8 replaced it with a toast. The fixture's seed banner was stale the same way in two places: it
said a failure renders "in the button", and it told him to check the health mark on TWO surfaces
when phase 8 made it three. The `--mark` branch had been corrected and the banner had not, so
which text he got depended on which command he happened to run. **An attended pass is the
scarcest thing in this pipeline; handing it a brief describing behaviour two phases old spends it
on phantoms.**

## Desktop

**Q1 — Does Refresh read as instant?** PASS.
Nick: "it feels instant, like revealing not starting"
This is the spec's whole thesis and the one answer that had to be yes.

**Q2 — Is the dot noticeable without being naggy?** PASS.
Nick: "dot showed up, subtle but noticeable, doesn't nag"
Note: the dot needed `--arrive` to be driven; Nick asked for it rather than
waiting. Worth remembering that the brief says to run --arrive but the
step-by-step handoff did not lead with it.

**Q5a — does the read's toast land as an ANSWER to the tap?** PASS.
Nick: "yes it's good" (asked after --arrive, so the toast read "2 new items")

**Q5b — TWO toasts readable together (the regression Nick caught on 2026-08-02).** PASS.
Nick: "both toasts showed, readable"
Setup: scope = All (dead feed in scope), feedFetchClaims cleared so the dead
feed was genuinely attempted, --arrive run so the read had something to report.
This is the defect fixed in 2953c30 (sonner collapses a stack by default; the
read's answer sat at scale 0.95 entirely behind the warning). Confirmed fixed on
the real thing, by the person who found it.

**AC 38 — the health mark's surfaces.** PASS (desktop, dark).
Nick: "mark shows on both, clear in dark mode"
Surfaces confirmed: the sidebar row AND the scope strip at the top of the main
pane. Surface 3 (the scope strip) is phase 8's addition and the one that matters
while actually reading. Manage feeds not separately checked; it is the same
derivation and is gated by gate-feed-health.
Light theme still outstanding at this point.

**Q4 — sidebar dots legible and TRUTHFUL.** PASS, both themes.
Nick: "mark shows on both, clear in dark mode" / light theme checked next, dots
still visible; he then asked "they're still dotted but there's nothing in the
queue and nothing happens when I refresh. expected?"

INVESTIGATED RATHER THAN ANSWERED. State at the moment he asked:
  Walkthrough Daily | 16 items | 15 UNREAD | newest arrival 21:59:05
  Unreachable Times |  2 items |  0 unread | newest arrival 2026-08-01T16:33
  dot baseline (dots-seens.seenAt) = 21:54:03

So the dot rule ("a feed dots when it holds UNREAD items that arrived after the
baseline") is satisfied for Walkthrough Daily and NOT for Unreachable Times.
Nick confirmed: "walkthrough daily has the dot". TRUTHFUL.

The empty queue he was looking at was Unreachable Times, which he had opened in
the previous step and which genuinely has 0 unread. Refresh being silent there is
also correct: a repeat tap inside the per-feed claim window returns
`all-throttled`, which AC 34 keeps deliberately silent.

WORTH KEEPING: this read as a defect for a moment and was not one. Two correct
behaviours stacked (a dot on feed A while scoped to empty feed B, plus deliberate
silence on a throttled kick) produce something that looks wrong. No action, but
it is the kind of thing to expect a real user to report.

**Q3 — does the 2-minute cadence feel right?** PASS.
Nick: "feels current, cadence is fine"
Covers both halves of the question: fresh enough to trust, quiet enough to
ignore, and current on return after switching away. The immediate on-visibility
probe is what makes the return feel current; the cadence itself is gated by
gate-probe-poll.

## iPhone

**PASS, all three.**
Nick: "dots visible, refresh reachable one-handed, feels current after backgrounding"
  - dots visible at arm's length
  - Refresh reachable and comfortable one-handed
  - backgrounding Safari and returning feels current

Both devices covered, so AC 31 closes on full coverage rather than on a partial
pass. The plan's slip consequence (record which surfaces were and were not
covered rather than closing on one device) does not apply.

## Verdict

AC 31 CLOSED. Nothing flagged, so nothing to fix or file as a follow-up.

Two things the pass earned beyond the pass itself:
1. The brief was STALE and was corrected before it ran (commit bf285d6). It asked
   Nick to judge a status line reading "Up to date" that no longer exists in the
   app, and the fixture's seed banner still described a two-surface health mark
   and a failure rendering "in the button". He would have reported phantoms.
2. The dot/empty-queue moment above: two correct behaviours stacking into
   something that reads as a defect. Investigated from the database rather than
   answered from assumption, which is what turned it from a bug report into a
   recorded characteristic.

## Review log

- 2026-07-31 — changes requested — 6 blocking / 5 advisory (Sonnet, JIT review with phases 1-4
  already implemented on this branch). This file was drafted 2026-07-26/27, explicitly "coarse
  by design," before any of phases 2-4 existed as code — the review's job was checking it against
  what actually shipped, and it mostly hadn't been. **Step 1's regression list was the biggest
  gap**: grep-derived at draft time against a tree with no probe, kick, or dot gates yet, it named
  roughly a third of what a fresh grep found once those phases landed (`gate-probe`,
  `gate-probe-poll`, `gate-probe-index`, `gate-cursor-clock`, `gate-dot`, `gate-cold-arrival`,
  `gate-refresh-read`, `gate-kick-refresh`, `gate-dots-baseline`, `gate-sidebar-dots`,
  `gate-dots-a11y` were all absent). Two citations were also wrong: `gate-mark-all.mjs:132`
  should be `:143`, and its "the control Phase 3 deletes" claim is false — Phase 3 augmented
  `refresh-scope`, never deleted it, and six other gates still drive it. `gate-favicons.mjs` was
  named for re-run with no warning that Phase 3's atomic per-feed claim can legitimately throttle
  its own refresh call, a trap `gate-refresh.mjs` already had to guard against. **Step 2 (AC 28)
  hit a real blocker Phase 2 already discovered and flagged for this phase**: the SSRF guard
  (`isForbiddenIp`) has no override reachable from outside the process, so a local fixture server
  cannot be fetched by the app at all, and the draft carried no mechanism to resolve that. **Step
  4's walkthrough checklist never surfaced the three items `docs/HANDOFF.md` explicitly requires
  be handed to Nick as expected** (scoped-Undo count bug, zero-unread-hides-row, `gate-save`
  pre-existing red) — without them the one human gate this phase exists to close cleanly would
  have had Nick reporting known, accepted behaviour as fresh bugs. And the "every named gate
  green" bar had no carve-out for `gate-save`, which HANDOFF already records as red and
  unrelated. All fixable findings applied directly below; the AC 28 mechanism is a genuine
  security-tradeoff call and is recorded as blocked-on-Nick rather than guessed.
- 2026-07-31 — findings applied. Step 1's gate list rebuilt from a fresh grep (17 gates,
  `gate-video-embed.mjs` excluded as a false-positive match), the `gate-mark-all` citation and
  claim corrected, `gate-favicons.mjs` given the same `feedFetchClaims`-clearing note
  `gate-refresh.mjs` already carries, `gate-save` carved out of the green-bar with its HANDOFF
  citation, and the `access-matrix.mjs` first-run-per-hour trap named explicitly (advisory 3).
  Step 2 is now blocked pending Nick's choice of AC 28 mechanism (allowlist / swap host / other),
  with Phase 2's own discovery quoted so the next session doesn't have to re-find it. Step 3 now
  points at the three specific coverage gaps Phase 2's status section already named (advisory 1)
  and cites Phase 4's four not-vacuous-until-mutated findings as the standing evidence for the
  rule, rather than only the older capture-format/AC-22 precedent (advisory 2, noted but not
  acted on — Step 3's scope is large but not forced to split). Step 4 gains the three
  hand-to-walkthrough-as-expected items and a stated slip consequence for partial device coverage
  (advisory 4). The Risks table's gate-list-drift row now states the drift already materialized
  once rather than framing it as hypothetical (advisory 5), and gains a row for the open AC 28
  decision. **Status stays `in-review`** — Step 2's mechanism is a call only Nick can make; a
  re-review is not needed once he answers, since nothing else here is in question, but the answer
  itself must land in Step 2 before `/eng:implement-plan` can run.
- 2026-07-31 — **AC 28's mechanism resolved by Nick: a double-gated loopback allowlist**
  (`ALLOW_LOOPBACK_FETCH=1` AND `NODE_ENV !== 'production'`), not a host swap and not leaving the
  live fetch as-is — chosen because it removes gate-refresh's external-host dependency for good
  rather than trading one flaky host for another, and is inert in production by construction (two
  independent conditions, neither reachable by a real request path). Step 2 rewritten with the
  concrete mechanics: where the bypass lives, the dev-server-restart requirement, the local
  fixture server gate-refresh needs to stand up, and a mutation check that the bypass stays closed
  with either condition removed. Risks table's open-decision row replaced with the corresponding
  implementation risk.
  **APPROVED — 0 blocking remaining.** All six round-1 blocking findings are now resolved: five
  were mechanical and applied directly at the first pass, the sixth (AC 28's mechanism) needed
  Nick's call and now has one. The five advisories were applied or explicitly deferred with
  reasoning recorded inline; none were blocking. `/eng:implement-plan` is next.
