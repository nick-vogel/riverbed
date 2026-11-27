---
title: Phase 0 — Measure the production failure (Reddit rate limits)
status: approved
spec: ../../specs/riverbed-reddit-rate-limits.md
phase: 0
asana: 1217248437142553
created: 2026-08-06
updated: 2026-08-06
---

# Phase 0 — Measure the production failure

Spec: [Rate-limit-aware polling (Reddit)](../../specs/riverbed-reddit-rate-limits.md)

## Why this phase exists

The spec's premise is that production's red Reddit feeds are failing on HTTP 429. That was inferred
from reading the code path, never measured. Every acceptance criterion in Phases 1 to 3 keys on 429.

Two things can be true instead, and each changes the work:

1. **The failures are 403.** Then AC 12 is the criterion that carries the fix, and it must move from
   Phase 2 into Phase 1 or the feeds stay red until Phase 2 lands.
2. **The production VPS IP is permanently blocked.** Then this spec fixes nothing at all. AC 12 would
   classify the 403 as rate-limited, AC 2 would suppress the red mark, and Riverbed would ship three
   phases, remove the warning, fetch nothing ever again, and report success. That is the one outcome
   where every gate passes and the user is worse off than before.

This phase writes no code. It costs one database read and two curl commands, and it is the cheapest
possible insurance against building three phases on a wrong premise.

## AC ledger

| Spec AC | This phase | Notes |
|---------|-----------|-------|
| 1 | **CLOSES** | The measurement gate |
| 2 to 7 | open | Phase 1 |
| 8, 9, 9a, 10 to 13 | open | Phase 2 |
| 14, 15, 16, 16a, 17 | open | Phase 3 |

Closes 1 of 19. Eighteen remain open after this phase.

## Client / external dependencies

**Needed at Step 1 and Step 2: access to production.** Nick owns this. Specifically:

- read access to the production Mongo on main-box (or the Payload admin) for Step 1;
- shell access on the production host for Step 2.

Nothing else. No credentials, third-party accounts or client assets.

## Steps

### Step 1 — Read the real status off the failing production feeds

**What gets built:** nothing. A query and a recorded result.

Against production, list every `feeds` doc whose host is in the Reddit host class (hostname equals
`reddit.com` or ends with `.reddit.com`) and whose `consecutiveFailures` is at or above
`FEED_FAILING_THRESHOLD` (2, `src/lib/feedHealth.ts:35`). For each, read `url`, `canonicalUrl`,
`consecutiveFailures`, `lastStatus`, `lastPolledAt`.

`lastStatus` is the only status Riverbed persists (`src/collections/Feeds.ts:63`). There is no
`lastError` field; the `HTTP <status>` string from `feedFetcher.ts:306` is logged and discarded.

**Measure before touching anything.** `lastStatus` is written by both fetch paths
(`pollFeeds.ts:86`), so tapping Refresh in the UI overwrites the value this gate reads. Confirmed:
`fetchAndPersistFeed` is reached from the background cycle (`pollFeeds.ts:175`, `source: 'scheduled'`)
and from both manual paths (`src/app/app-feeds.$id.refresh.ts:39` and `src/lib/scopeRefresh.ts:132`,
`source: 'manual'`).

**The host class is a hostname test, never a substring test.** A `contains reddit.com` filter in the
admin UI also matches `notreddit.com`, which is the exact distinction the spec draws. Run the
anchored query, not the text filter.

Nick runs this by hand; automated production connections are blocked by the permission layer. **Keep
the credential in a file and pass it by reference — never paste it into the session.** Substitute the
file's real path for `/path/to/riverbed-prod-mongo-url`.

**Do not rewrite this as a `VAR="$(cat …)" mongosh "$VAR"` one-liner.** A variable-assignment prefix
on a simple command does not affect how that same command line expands `"$VAR"` as an argument, in
either bash or zsh, so mongosh would receive an empty connection string and quietly fail or fall back
to a local default. Verified 2026-08-06.

```
mongosh "$(cat /path/to/riverbed-prod-mongo-url)" --quiet --eval '
const REDDIT = /^https?:\/\/([a-z0-9-]+\.)*reddit\.com(?=[\/:?#]|$)/i;
printjson(db.feeds.find(
  { $and: [
      { $or: [ { url: { $regex: REDDIT } }, { canonicalUrl: { $regex: REDDIT } } ] },
      { consecutiveFailures: { $gte: 2 } } ] },
  { url: 1, canonicalUrl: 1, consecutiveFailures: 1, lastStatus: 1, lastPolledAt: 1 }
).toArray());
'
```

Then run the same query with the predicate widened to a bare `/reddit/i` substring and compare the
counts. **If the substring query returns more docs than the anchored one, read those extra URLs
before continuing** — either the host class needs widening, or they are genuinely not Reddit. This
is the check that stops an anchored regex silently dropping a real failing feed.

**Verification (the gate):** the observed `lastStatus` values, feed URLs, `consecutiveFailures` and
the date are pasted into the spec's Problem/Goal section, and:

- **at least one** matching doc was observed. An empty result set is **inconclusive, not
  disproved** — it is reachable if a poll happened to succeed just before the measurement. Re-measure
  after the next failing cycle. Do not read an empty set as a pass.
- **every** observed status is 429 or 403 → proceed to Step 2.
- **any** observed status is neither → the spec's premise is wrong. Stop, and return the spec to
  `/eng:review-spec`. Do not start Phase 1.

`lastStatus` is always a number, never null or absent: `fetchFeed`'s catch block
(`feedFetcher.ts:341`) returns `status: 0` for every network-level failure (DNS, timeout, TLS,
redirect cap, SSRF guard). **A `0` therefore lands in the third branch above and stops the phase,
which is correct but is NOT the same finding as "Reddit returns something unexpected".** Record it as
a network-level failure, because the follow-up is a connectivity investigation on the production host
rather than a spec rewrite.

A **mixed** result set (some 429, some 403, some other) is governed by the word *every*: any status
outside {429, 403} stops the phase, whatever the others say. A 429/403 mix does not stop it and is
handled by Step 3's phase-order rule.

### Step 2 — Distinguish a throttle from a permanent IP block

**Gated by:** Step 1 recorded at least one status and all were 429 or 403.

**What gets built:** nothing. One curl, possibly twice.

From the **production host** (not a laptop, the whole point is the source IP), with Riverbed's exact
User-Agent. That string is verified to match the code character for character (`USER_AGENT`,
`feedFetcher.ts:66`, applied in `guardedFetch` at `feedFetcher.ts:252`).

**Request one of the exact `url` values Step 1 recorded, not an invented one.** Those are what
production actually fetches; a pre-canonicalization feed may sit on `/new/.rss` or another sort, and
testing a path production does not use leaves the assumption that Reddit blocks uniformly across
reddit.com RSS paths untested rather than unnecessary. If Step 1 returned several, run the first, and
substitute it for `<URL FROM STEP 1>` below.

```
curl -sS -o /dev/null -w '%{http_code}\n' \
  -A 'RiverbedBot/0.1 (+https://riverbedfeed.com/about-bot; feed reader)' \
  '<URL FROM STEP 1>'
```

**Verification (the gate) — read the result BY STATUS, never as "200 versus non-200":**

| Status | Meaning | Action |
|--------|---------|--------|
| **200** | Reddit serves this IP | PASS. AC 12's classification is correct. Proceed to Step 3. |
| **429** | Reddit serves this IP and is throttling it | PASS. This is the spec's own premise, not a block. It is also the likeliest single result, since two requests seconds apart return 200 then 429. Wait 70 seconds, re-run; a 200 confirms. |
| **403** | The production IP is blocked | FAIL. This spec does not fix an IP block. Return the spec to `/eng:review-spec`. |
| **000** | curl could not complete the request at all (connection refused, DNS, TLS). `%{http_code}` prints `000` and the reason goes to stderr, which `-sS` keeps visible. | FAIL, but as a connectivity fault, not a Reddit verdict. Record the stderr line. Investigate the host's egress before returning the spec anywhere. |
| **anything else** — 5xx, 404, or a 3xx (the command has no `-L`, so a redirect reports its own code rather than being followed) | Unvetted signal | **INCONCLUSIVE. Neither a pass nor a fail.** Wait 70 seconds and re-run. If it repeats, stop and return the spec to `/eng:review-spec` with the observed status recorded; do not improvise a branch. A repeating 3xx is itself the anomaly, since the spec's Constraints assert no redirect is expected here. |

The 429 row is the one that matters. A naive "any non-200 means blocked" rule would halt the entire
spec on the signal that confirms it. The last row exists for the opposite error: treating an
unlisted, transient status as a verdict.

### Step 3 — Record the verdict and set the phase order

**Gated by:** Steps 1 and 2 both passed.

**What gets built:** an edit to the spec, and a decision recorded here.

Write into the spec's Problem/Goal: the observed statuses, the production curl result, and the date.
Then set the phase order:

The rule below keys on **Step 1's observed `lastStatus` values**, not on Step 2's curl result. Step 2
gates on its own axis and feeds nothing into the phase order.

- **Step 1's observed statuses were 429 only** → phase order is unchanged. Phase 1 next.
- **Any Step 1-observed status was 403** → **AC 12 moves from Phase 2 into Phase 1 and ships with
  it**, and
  the Reddit host-class predicate moves with it (AC 12 cannot be evaluated without knowing which
  hosts are in the class). Note that here and in the Phase 1 file's AC ledger before Phase 1 is
  reviewed.

**Verification (the gate):** the spec's Problem/Goal contains the measured values and the date, and
this file's Execution log states which phase order was selected and why.

## Traceability

| Spec AC | Proven by |
|---------|-----------|
| 1 | Step 1's gate (statuses recorded, binary pass rule) plus Step 2's gate (production-host curl, read by status) and Step 3's gate (recorded verdict and phase order) |

## Risks

| Risk | Fallback |
|------|----------|
| The production feeds have since recovered, so no doc meets the query and the set is empty | Inconclusive, not a pass. Wait for the next failing cycle and re-measure. Phase 1 does not start on an empty measurement. |
| The measurement is polluted by someone tapping Refresh before the read | `lastStatus` is overwritten by manual fetches. Re-measure, and do not touch the UI first. |
| The production curl returns 403 and the IP is genuinely blocked | The spec does not fix it. Return to `/eng:review-spec`; the options at that point are an outbound proxy, a different egress IP, or dropping Reddit support, none of which are in this spec's scope. |
| No production shell access when the phase runs | Blocking, and Nick owns it. Step 2 cannot be delegated to a laptop, because the source IP is the variable under test. |

## Verification

Run before calling this phase done:

1. At least one Reddit feed doc at or above the failing threshold was observed, and its
   `lastStatus` recorded. The anchored query and the widened `/reddit/i` query returned the same
   docs, or the difference was read and explained.
2. Every observed status is 429 or 403.
3. The production-host curl was run **against a `url` value Step 1 recorded**, with Riverbed's exact
   User-Agent, and its status recorded; a 429 was re-run after 70 seconds.
4. The spec's Problem/Goal carries the measured values and the date.
5. This file's Execution log states the selected phase order, including whether AC 12 moved into
   Phase 1.

## Execution log

**2026-08-06 — executed by Nick against production, results recorded here and in the spec.**

### Step 1 — PASS

Query run from Nick's laptop over Tailscale, against `mongodb://100.77.21.103:27017/riverbed`, with
the credential passed by file reference and never through the session. **No Refresh was tapped
first**, so `lastStatus` is the poller's own reading and not a manual fetch's.

**Eleven docs matched. Every one carries `lastStatus: 429`.** No 403, no `0`, no other value, so the
gate's second branch is satisfied outright and the third never fires.

**Timestamps are recorded to the millisecond, exactly as Mongo returned them. That precision is
load-bearing** and an earlier draft of this table lost it, which made the burst argument below
unresolvable from the artifact. All eleven are `lastPolledAt` on 2026-08-06 UTC, host
`www.reddit.com` throughout.

| Feed | `consecutiveFailures` | `lastStatus` | `lastPolledAt` (2026-08-06 UTC) | gap to previous |
|---|---|---|---|---|
| `/r/nextjs.rss` | 11 | 429 | `07:15:00.305` | — (first of the cycle) |
| `/r/devops.rss` | 11 | 429 | `07:15:00.443` | 0.138s |
| `/r/cscareerquestions.rss` | 11 | 429 | `07:15:02.436` | 1.993s |
| `/r/ExperiencedDevs.rss` | 11 | 429 | `07:15:04.404` | 1.968s |
| `/r/webdev.rss` | 11 | 429 | `07:15:06.403` | 1.999s |
| `/r/technews/.rss` | 11 | 429 | `07:15:08.402` | 1.999s |
| `/r/PayloadCMS/.rss` | 11 | 429 | `07:15:10.410` | 2.008s |
| `/r/technology/.rss` | 11 | 429 | `07:15:12.413` | 2.003s |
| `/r/astrojs.rss` | 5 | 429 | `05:45:00.468` | separate cycle |
| `/r/reactjs.rss` | 5 | 429 | `11:00:00.334` | separate cycle |
| `/r/selfhosted.rss` | 6 | 429 | `12:15:00.337` | separate cycle |

`url` and `canonicalUrl` are identical on all eleven, as `canonicalizeFeedUrl`'s hostname-only
lowercasing predicts.

**Completeness cross-check: the widened `/reddit/i` substring query returned 11, the same count as
the anchored hostname regex.** The host class dropped nothing, and no non-Reddit host was swept in.

**Unplanned observation, carried to Phase 2.** The stored URLs use two different shapes:
`/r/<sub>/.rss` (technology, PayloadCMS, technews) and `/r/<sub>.rss` (the other eight). **Both are
being polled, and Step 2 measured both as served** — it curled one URL of each shape from production
and both returned 200. So Phase 2 is folding two working shapes into one, not repairing a broken one.

What still needs care: the two shapes are **different `canonicalUrl` values for the same subreddit
today**, so Phase 2's collision report has to be read with that in mind.

**Supersedes an earlier production record in this repo.**
`docs/plans/riverbed-background-poll-refresh/phase-1-scheduled-polling-live.md:354-356` (2026-07-27)
read the same symptom as "a blocked datacenter IP, not a poller defect." **That conclusion is now
disproved by direct measurement**: the production host itself gets a 200. The earlier note was an
inference from failure counts; this phase went and asked. The two records cross-check well otherwise
— 3 consecutive failures on 07-27 plus roughly eight daily cycles reaches the 11 recorded here — so
the feeds have been failing continuously since then. Anyone finding the older line should read it as
retracted, not as a competing view.

### Step 1a — population sweep (added during code review, 2026-08-06)

Step 1's query filtered to `consecutiveFailures >= 2`, so it could not say whether any Reddit feed
was succeeding. Re-run with that filter dropped. **Thirteen Reddit feeds exist; the eleven above plus
two below the failing threshold.** Full day, ordered by `lastPolledAt`:

| Time (2026-08-06 UTC) | Feed | `lastStatus` | `consecutiveFailures` | Shape of the poll |
|---|---|---|---|---|
| `05:45:00.468` | `/r/astrojs.rss` | 429 | 5 | alone |
| `07:15:00.305` | `/r/nextjs.rss` | 429 | 11 | burst of 8, first |
| `07:15:00.443` | `/r/devops.rss` | 429 | 11 | burst |
| `07:15:02.436` | `/r/cscareerquestions.rss` | 429 | 11 | burst |
| `07:15:04.404` | `/r/ExperiencedDevs.rss` | 429 | 11 | burst |
| `07:15:06.403` | `/r/webdev.rss` | 429 | 11 | burst |
| `07:15:08.402` | `/r/technews/.rss` | 429 | 11 | burst |
| `07:15:10.410` | `/r/PayloadCMS/.rss` | 429 | 11 | burst |
| `07:15:12.413` | `/r/technology/.rss` | 429 | 11 | burst, last |
| `11:00:00.334` | `/r/reactjs.rss` | 429 | 5 | alone |
| `12:15:00.337` | `/r/selfhosted.rss` | 429 | 6 | alone |
| `15:00:00.389` | `/r/programming.rss` | 429 | 1 | alone |
| `15:45:00.308` | `/r/typescript.rss` | **200** | 0 | alone |

**This does not change Phase 0's verdict, and it sharpens the problem considerably.**

What it confirms: Reddit does serve production. `/r/typescript.rss` got a 200 from the poller itself
at 15:45, independently of the two manual curls. The premise is a throttle, and the phase order
stands.

**What it contradicts: the idea that request spacing is the load-bearing fix.** Five polls today were
solitary, with hours of quiet before them, and **four of the five still got 429** —
`/r/programming.rss` at 15:00 was 2h45m after the previous Reddit request and was still refused. A
per-request interval model does not predict that. Neither does it predict the poller succeeding once
in thirteen attempts while a manual `curl` from the same host succeeded twice out of two.

**The consequence lands on AC 9a, and it is not currently handled.** Name that criterion precisely,
because the obvious guess is wrong: **AC 4 and AC 5 do NOT apply to Reddit from Phase 2 onward.**
Both say so in their own text ("the Reddit host class takes AC 9a's slot stamp instead of this
rule"), and AC 5 explains why a `Math.max` there would make AC 9a's test unsatisfiable. Adding an
intra-day retry to AC 4 or AC 5 would be dead code for the one host class this spec exists for,
every unit test would still pass, and the daily loss would survive untouched.

The rule that actually costs the day is **AC 9a**: a Reddit feed's `nextDueAt` is always *the next
occurrence of `slot(feedId)`*, never `now + interval`. Consecutive occurrences of one slot are
exactly 24 hours apart, so a 429 at the slot re-stamps the slot 24 hours later. AC 9a's own Verify
clause pins that behaviour with a 429-mocked test.

**That costs a whole day of content, unrecoverably.** A fetch at slot `S` covers `[S-24h, S]`; the
next covers `[S, S+24h]`. A missed fetch at `S` leaves its window in no fetch at all, because the
canonical endpoint is `top/.rss?t=day`. On today's observed hit rate that is not an edge case.
**There is no intra-day retry anywhere in the spec**; AC 9a's only sub-1440 carve-out is the
first-fill and migration transient, which is not a retry.

This is recorded, not resolved. It is a design input for Phase 2, not a Phase 0 gate, and it is
raised in the spec's Open questions and in Phase 2's plan file so its just-in-time review has to take
a position. Phase 1 does not depend on the answer.

### Step 2 — PASS

Run over SSH on `main-box`, the production host, so the source IP under test is the real one. A
laptop run was performed first by mistake and is **not** the gate evidence; it is retained below
because it isolates the variable.

**Verbatim transcript of the gate run**, so the provenance is in the artifact rather than asserted:

```
$ ssh main-box "curl -sS -o /dev/null -w 'status=%{http_code} via=%{remote_ip}\n' \
  -A 'RiverbedBot/0.1 (+https://riverbedfeed.com/about-bot; feed reader)' \
  'https://www.reddit.com/r/nextjs.rss'"
status=200 via=151.101.1.140
```

**Read `via=` correctly: it is the address curl CONNECTED TO, which is a Fastly edge in front of
Reddit, not Riverbed's egress IP.** It does not prove which host the request left from. The `ssh
main-box` wrapper in the transcript is what establishes that, and it is the reason the command is
recorded in full rather than summarised.

| Where | URL | Shape | Result | Evidence |
|---|---|---|---|---|
| `main-box` (production) | `https://www.reddit.com/r/nextjs.rss` | `/r/<sub>.rss` | **200** | **verbatim transcript above** |
| `main-box` (production) | `https://www.reddit.com/r/technology/.rss` | `/r/<sub>/.rss` | **200** | summarized, no transcript kept |
| Nick's laptop (residential) | `https://www.reddit.com/r/technology/.rss` | `/r/<sub>/.rss` | 200 | summarized, no transcript kept |

The gate rests on row 1, which has a transcript. Rows 2 and 3 are operator-reported and are marked as
such rather than presented as equal evidence.

**200 is the first row of the gate table: PASS, and AC 12's classification is correct.** Reddit
serves the production IP. The rows separate the variables: the User-Agent is not blocked, and the URL
is good on both IPs.

**Both stored URL shapes are served**, which the earlier draft asserted without evidence. The two
production rows cover `/r/<sub>.rss` and `/r/<sub>/.rss` and both return 200, so Phase 2 is folding
two working shapes into one, not repairing a broken one.

### Step 3 — PASS. Phase order UNCHANGED.

**Selected order: Phase 1 next, unaltered. AC 12 and the Reddit host-class predicate stay in Phase
2.** The rule keys on Step 1's observed statuses, and all eleven were 429 with no 403, so the
contingency in this file and in the Phase 1 and Phase 2 AC ledgers does not fire. No sibling phase
file needs editing.

The spec's Problem/Goal now carries the measured values, the production curl result, the date, and
the corroborating detail below.

**What the measurement added beyond a yes.** Eight feeds were polled in one cycle spanning 12.1
seconds, and the shape of that span is `PER_HOST_SPACING_MS = 2_000` caught in the act. Six
consecutive gaps of 1.993 to 2.008 seconds is the spacing constant, not a coincidence. The spec
argued from the constant that the burst must be happening; `lastPolledAt` shows it happening. Phase
1 is aimed at the right defect.

**The one gap that is not 2 seconds is the strongest single datum here, and it confirms the
mechanism rather than contradicting it.** `/r/nextjs.rss` and `/r/devops.rss` are 0.138s apart, which
`politeWait` appears to forbid. It does not, for two reasons that have to be read together:

1. `lastPolledAt` is `now`, captured at the TOP of `fetchAndPersistFeed` (`pollFeeds.ts:67`, written
   at `:87`) — **before** `fetchFeed` and therefore before `politeWait` (`feedFetcher.ts:168-173`,
   called from `guardedFetch` at `:249`). It marks when a feed's turn *began*, not when it fetched.
2. `politeWait` computes `wait = last + 2000 - now` and sleeps only if that is positive. For the
   **first** fetch of a host in a cycle, `last` is either 0 or an hours-old value from the previous
   cycle, so the wait is negative and it does not sleep at all.

So `/r/nextjs.rss` is the first Reddit feed of the 07:15 cycle: it did not wait, and its whole turn
took 138ms, which is why `/r/devops.rss`'s turn begins 138ms later. Every feed after it waited the
full 2 seconds. The arithmetic fits without a free parameter: steady-state gaps are `2000 + (L_{i+1}
- L_i)` where `L` is request-plus-two-Mongo-writes, which is why 1.968s sits *under* 2000 without
violating anything, and the first gap is the whole unslept turn.

**A 0.138s gap followed by six ~2.0s gaps is consistent with, and best explained by, a single paced
process.** State it that way and no stronger. The alternative reading is alarming — if two same-host
scheduled polls really ran inside one 2-second window, the in-process `lastFetchPerHost` map
(`feedFetcher.ts:166`) is not governing production, implying a second app instance and breaking the
single-replica posture `docs/plans/riverbed-v1-phase-6-deploy.md` pins — but **this timing does not
strictly exclude it.** A denied claim writes no observation at all (`pollFeeds.ts:80`), so a second
instance that won exactly one race and then lost every subsequent one would leave precisely this
trace. That requires it to hold a cold politeness map at `07:15:00.4` and to land on `/r/devops.rss`
by coincidence, where a single instance explains `.443` by construction, so it is much the weaker
explanation. It is not a refuted one.

**This matters beyond bookkeeping: AC 10's shared 60-second budget is designed as an in-process map,
and that design is only sound while one process owns polling.** Timing evidence is the wrong
instrument for that claim. The repo already specifies the right one, and it is one command:

```
docker service inspect <service> --format 'replicas={{.Spec.Mode.Replicated.Replicas}} order={{.Spec.UpdateConfig.Order}}'
```

required to read `replicas=1 order=stop-first` (`docs/plans/riverbed-v1-phase-6-deploy.md:406`,
`:822`). **Phase 2 must run it and paste the output before relying on an in-process budget.** It is
recorded here as an obligation on Phase 2 rather than a Phase 0 gate, because Phase 0's own gate does
not depend on it.

The herd itself is explained by `pollFeeds.ts:142` and `:211`: the cycle captures one `now` and sets
`nextDueAt = now + interval` on every feed it touches, so feeds that fail together come due together
forever after. Phase 1's deterministic daily slots are what break that.

**The outcome this phase existed to prevent did not occur.** Had production returned 403 because the
VPS IP is blocklisted, AC 12 would have classified it as rate-limited, AC 2 would have suppressed the
red mark, and three phases would have shipped, removed the warning, fetched nothing, and reported
success. The production 200 rules that out by measurement rather than by assumption.

## Review log

**Round 1 — 2026-08-06, `/eng:review-plan` (JIT, Sonnet subagent). 1 blocking, 4 advisory.**

Blocking: Step 2's status table was not exhaustive. It mapped only 200, 429 and 403/refused, leaving
an operator who hits a 5xx, a 404 or an unfollowed 3xx (the curl has no `-L`) with no defined action
on the one step whose entire output is a branch decision. Fixed by adding a `000` row and an
explicit INCONCLUSIVE default row.

Advisory, all applied because the phase cannot be executed without them: Step 1 named its predicate
but gave no runnable query, so an admin-UI `contains reddit.com` filter would have silently
satisfied it while matching `notreddit.com` (a literal `mongosh` command with an anchored regex plus
a widened cross-check now stands in its place); Step 2 curled an invented canonical URL rather than
one production actually fetches (it now uses a `url` recorded in Step 1); Step 3's "any observed
status was 403" did not say whether it meant Step 1's DB values or Step 2's curl (now "Step
1-observed"); and curl's `000` on a hard connection failure was left for the operator to infer.

Round 1 also verified the plan's code citations against the current tree rather than accepting them:
`FEED_FAILING_THRESHOLD = 2` at `feedHealth.ts:35`, `lastStatus` at `Feeds.ts:63` with no `lastError`
field anywhere, `feedFetcher.ts:306` and `:252` exact, and the User-Agent in the Step 2 curl matching
`USER_AGENT` (`feedFetcher.ts:66`) character for character. `lastStatus` is always numeric — the
catch block at `feedFetcher.ts:341` returns `status: 0` for every network-level failure — so the
gate's binary rule has no null case to handle. The AC ledger across all four phase files covers the
spec's 19 ACs exactly once each (1 + 6 + 7 + 5).

**Round 2 — 2026-08-06, same agent resumed, fact-checking round 1's own edits. 1 blocking, 1
advisory.**

Blocking, and it was in round 1's fix rather than in the original plan: the credential-passing line
was written `MONGODB_URL="$(cat …)" \` continued onto `mongosh "$MONGODB_URL"`. A variable-assignment
prefix on a simple command does not change how that same command line expands `"$VAR"` as an
argument, so mongosh would have received an empty connection string and never touched production —
the exact opposite of what the surrounding prose promised. Reproduced in zsh by the reviewer and
again independently here (`[]` versus `[mongodb://…]`). Fixed by dropping the intermediate variable,
and the file now carries a note against reintroducing the one-liner.

Advisory, applied: the new INCONCLUSIVE row was the only terminal branch in the file that did not
name where to send the decision. It now says `/eng:review-spec`.

Round 2 confirmed `db.feeds` is the correct collection (`slug: 'feeds'`, `mongooseAdapter` with no
`dbName` override in `payload.config.ts:55`), that all five projected field names are exact, and that
the single-quoted `--eval` body contains no quote that would break the shell wrapper or let it expand
`$and`/`$or`/`$gte`/`$regex`. It also found a second `lastStatus` write site the plan does not cite,
`feedActions.ts:97` in the feed-add path, and established it fires only on the brand-new-doc branch
and so can never touch a doc Step 1's query selects.

The anchored regex was verified independently of the reviewer: `reddit.com`, `www.`, `old.`, `np.`
and `sub.old.` all match; `notreddit.com`, `myreddit.com` and `reddit.com.evil.test` do not.

Classification: round 2 was **slow progress, not a stall.** It is shape (b) — round 1's fix carried
round 2's defect — but once, not twice running, and the defect was in a command round 1 introduced
rather than in the design. Two passes used of two. **Approved.**
