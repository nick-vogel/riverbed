# What actually leaks: the gate residue measurement

Measured 2026-09-14 in lane `riverbed-68`, against `main` at `30f2a49`, with
`scripts/measure-gate-residue.mjs`. This is the reshape the 2026-09-14 comment on
[riverbed#68](https://github.com/nick-vogel/riverbed/issues/68) asked for, and it replaces the count
of unwired gate files as that epic's starting point.

## Method

Per gate, in order: snapshot every collection's `_id` set, run the gate, run
`purge-gate-residue.mjs --apply`, snapshot again. The residue is the set of ids that appeared and
survived the purge. The second snapshot becomes the next gate's baseline, so a row is attributed to
the gate that ran while it appeared rather than inherited by every gate after the first leak.

120 gates measured: every `scripts/gate-*.mjs` plus `access-matrix.mjs`, minus the two suite runners
(they spawn their members, which would attribute every member's residue to the runner) and minus
`gate-lane-mismatch.mjs` (it deliberately breaks the lane environment, so it must never be handed a
working one).

Raw per-gate output, including the surviving ids and a three-row sample per collection, is
`.measure/residue.json` in the lane. It is not committed: it names ids in one throwaway database and
is stale the moment anything changes.

**One methodological trap, hit for real on the first run.** `scripts/lib/lane.mjs` refuses a PART SET
of `BASE_URL` / `MAILPIT_URL` / `MONGODB_URL`. The purge needs all three; a single gate must have
none. Naming only `MONGODB_URL` for the purge made it throw before deleting anything, and the harness
reported 24 rows of "leak" that were really one instrument that never started. **A silent failure of
the measuring instrument reads as a maximal result**, so the harness now proves the purge runs before
it trusts a single row.

**The instrument now reports three categories rather than one total** (riverbed#154, landed after this
measurement was taken). Real content kept on purpose, fixture rows a cleanup tool claims and missed,
and rows in collections nothing sweeps. The partition below was assembled by hand from the raw ids;
the next run prints it. `scripts/lib/residue-categories.mjs` holds the rule, and `docs/lanes/README.md`
says where the instrument sits beside the other lane tooling.

## The headline

**1,237 rows survive a full purge across 120 gates, and 32 of the 120 leave nothing at all.**

The total is the least useful number here, because four unrelated things are inside it. Partitioned
against the database as it stands at the end of the run (1,212 rows still present; a later gate's
purge removed 25 of the 1,237 once their owner became reachable):

| | rows | can wiring `_fixture-cleanup.mjs` fix it? |
|---|---|---|
| Real content, kept ON PURPOSE | 312 | No. It is not a leak. |
| Orphaned version rows, parent already gone | 275 | No. Both tools key on a live parent. |
| Collections in NEITHER tool's plan | 430 | No. The helper has the same gap. |
| Fixture rows both plans could reach but missed | 194 | Yes. |

**So of 1,237 rows, 194 are the thing the epic proposes to fix, and the purge already fixes them for
free on the next run of `pnpm gate:reader`.**

### 1. Real content is not a leak (312 rows)

Of 176 surviving items, 129 are real articles: Ars Technica 40, HubSpot 25, The Verge 10, xkcd 8,
Daring Fireball 6, and a long tail of one-offs from Daring Fireball's own linked posts. Seven
surviving feeds are real sources. Their live version history is another 176 rows.

`purge-gate-residue.mjs` keeps real feeds and their items deliberately, and says so in its header.
This is the same finding the epic's description already records for `gate-manage-feeds`, where an
apparent 22-item leak turned out to be Daring Fireball articles. It generalises: **a quarter of what
looks like residue is the cost of gates that subscribe to the live internet, and no amount of wiring
changes it.**

### 2. Orphaned version rows (275 rows)

`_feeds_versions` 111, `_items_versions` 97, `_feed-adds_versions` 54, `_users_versions` 12,
`_domains_versions` 1. In every case the parent document is already gone and the version row is
unreachable forever.

**This is a defect in `purge-gate-residue.mjs` that the script's own header already describes in a
different place.** Its `versionsByIds` sweep covers `_feeds_versions`, `_items_versions`,
`_users_versions` and `_marketing-pages_versions`, keyed on the parent ids deleted IN THAT RUN. A
parent deleted by an EARLIER run is not in that set, so its versions survive every subsequent pass.
The script already reasons exactly this way about rows whose OWNER is gone, and fixed it there with a
`$nin` sweep over live ids; the same fix is missing for these four version tables.
`_feed-adds_versions` is absent from both sweeps entirely.

**One edit, to one file, reaches 275 of the 1,237 rows.** No gate is touched.

### 3. Collections neither tool knows about (430 rows)

These appear in NEITHER `purge-gate-residue.mjs`'s plan NOR `_fixture-cleanup.mjs`'s plan. Wiring
all 102 unwired gates to the helper would not remove one of them.

| collection | rows | written by |
|---|---|---|
| `rateLimit` | 228 | every gate that signs in, one row per auth route touched |
| `authOtpCounters` | 99 | every gate that logs an OTP |
| `feedFetchClaims` | 50 | every gate that refreshes a feed |
| `_poll-outcomes_versions` | 16 | `poll-outcomes` is in neither plan |
| `verification` | 12 | Better Auth, one row per OTP and per account-delete token |
| `_domains_versions` | 7 | favicon domains |
| `domains` | 6 | favicon domains |
| `manualRefreshLimits` | 6 | the manual refresh limiter |
| `payload-preferences` | 2 | the admin panel, when a gate opens a collection list |
| `waitlistLimits` | 2 | the waitlist limiter |
| `poll-outcomes`, `payload-jobs` | 2 | |

**CORRECTION, 2026-09-14, after a follow-up investigation of how these rows expire. An earlier
version of this section read the row counts as a priority order. They are close to the inverse of
one.**

169 of the 430 are INERT. `authOtpCounters` (99) and `verification` (12) are keyed on the per-run
stamped email and expire in 15 and 5 minutes. `feedFetchClaims` (50) and `manualRefreshLimits` (6)
carry 60-second TTL indexes. `payload-preferences` (2) is written only by the admin panel and read by
nothing in this repository.

`rateLimit` (228), the single largest line in the table, AUTO-RESETS. Better Auth resets the row when
its window passes and prunes rows older than the longest window, so it can only bind inside the hour.
About sixty gate scripts already empty the collection on startup, which is the repository recording a
fact the row count does not carry.

The genuine cross-run hazards are the SMALL numbers:

- **`waitlistLimits`, 2 rows.** IP-keyed, and the client-IP helper returns the literal `'unknown'` for
  every local run, so every run on this machine shares one key. Five per hour, counter pinned at
  first insert. `gate-analytics` spends 2 per run and clears it afterwards; a third run inside an
  hour otherwise reports a product failure that is not real. Most gates do not clear it.
- **`domains`, 6 rows plus 7 version rows.** Never deleted, and the favicon resolver short-circuits
  on an existing row with revalidation suppressed for 30 days. A stable fixture hostname gives a
  later run the old icon and no refetch.
- **`payload-jobs`, 1 row.** A leftover poll job with no completion makes the enqueue path count it
  as pending and skip enqueuing. Two gates already delete such rows first.
- **`poll-outcomes`, 1 row plus 16 version rows.** A singleton with no expiry. A stale pending row
  with a live-looking job row suppresses the new-items dot.

**Row count is itself a proxy, which is the same defect this measurement was written to correct, one
level down.**

### 4. The pattern misses are a small, nameable set (194 rows)

Eleven fixture FEEDS survive, in exactly two shapes:

- **Five loopback fixture servers**, `http://127.0.0.1:<port>/…`. The purge's `FIXTURE_FEED` matches
  a host that is `*.invalid`, starts with `gate-`, or ends `riverbed.test`. A loopback host matches
  none of them, and the titles these gates use ("Analytics Gate Fixture", "Post Limit Fixture A",
  "Health dead", "Kick Failure Fixture") do not match the anchored title list either.
- **Six subreddit fixtures**, `https://www.reddit.com/r/gate<stamp>/top/.rss`. The host is real and
  only the PATH carries `gate`. The host anchoring that makes the purge safe is the same thing that
  makes it miss these, and that trade is correct as it stands.

Forty-seven ITEMS hang off those eleven feeds, 37 of them at `example.invalid`. Those item URLs DO
match a fixture pattern and survive anyway, because the purge reaches items only through
`feed: { $in: feedIds }` and their feed was never selected. Its orphaned-items sweep does not catch
them either, because the parent feed still exists.

The rest is the object graph around those feeds: 20 `_item-states_versions`, 10 `item-states`,
7 `_marketing-pages_versions`, 5 `feed-adds`, and single figures of folders, subscriptions and
opml-imports.

**The pattern miss is not 102 gates. It is eleven feeds, in two shapes, from about a dozen gates.**

## What this means for the epic

**The epic as written is the wrong shape.** Wiring 102 gates to `_fixture-cleanup.mjs` reaches 194 of
1,237 rows, and those 194 are already removed by the purge that runs before every reader suite.

Three edits, to two files, reach 899 of the 1,237 and touch no gate at all:

1. **Sweep the four version tables by ORPHAN as well as by id.** `_feeds_versions`, `_items_versions`,
   `_users_versions` and `_marketing-pages_versions` move into the `versionsByOrphan` list beside the
   id sweep, and `_feed-adds_versions` and `_poll-outcomes_versions` join it. Reaches 275 + 16.
2. **Add the missing collections to both plans.** `rateLimit`, `authOtpCounters`, `verification`,
   `feedFetchClaims`, `manualRefreshLimits`, `waitlistLimits`, `domains` and `poll-outcomes`.
   Reaches 414.
3. **Widen the fixture-feed patterns to the two measured shapes**, a loopback host carrying a fixture
   title and a `reddit.com/r/gate<stamp>` path, and reach items through their own URL as well as
   through their feed. Reaches 194.

All three are anchored edits, so none reopens the data-loss shape the anchoring exists to prevent,
and all three are measurable against this same harness: re-run it and the number moves.

**Stop tracking "gates that do not call `_fixture-cleanup.mjs`" as this epic's progress metric.** It
does not correlate with residue. `gate-favicons`, `gate-opml`, `gate-manage-feeds` and
`gate-retirement` all WIRE the helper and all sit in the top ten leakers, because what they leave
behind is real content and blind-spot collections rather than anything the helper was ever going to
delete.

## Caveats

Nine of the 120 gates did not complete, so their residue is what a partial run leaves rather than
what a clean one does. Five are environment gaps: `gate-analytics-inlined` and `gate-production-boot`
need `pnpm build` output, `gate-b-flag` needs a command argument, `gate-registration-closed` needs a
server started with `REGISTRATION_OPEN=false`, and `gate-probe-poll` exceeded the harness's
ten-minute cap on windows its own header forbids shortening.

**The other four were investigated on 2026-09-14. NONE is a regression.**

- **`gate-features`: another gate's unrestored mutation.** `gate-content.mjs` unconditionally rewrites
  the `home`, `privacy` and `faq` marketing pages to a placeholder layout and never restores them. It
  sorts earlier and passes; `gate-features` then reads a homepage with no `featureCards` and no
  `editorialQuote` block and fails three assertions. Re-seeding the `home` page makes all three pass.
  The main checkout's database holds the same clobbered layout, so it fails there too.

  **This is the only measured case of gate residue causing a real false failure, and the row count
  could never have found it: the collection shows 7 version rows.** Nothing needs deleting here.
  Cleaning cannot fix a mutation; only restoring can. That is a shape neither cleanup tool models.

- **`gate-optimistic-sources`: the gate cannot pass on any branch that does not change `src/`.** Its
  em-dash oracle diffs against the merge base and fails closed on an empty diff, deliberately, to
  stop a silent skip. It fails identically in the main checkout at `30f2a49` with a clean tree. An
  empty diff has two causes, a broken oracle and an unchanged tree, and the gate cannot tell them
  apart.

- **`gate-dot` and `gate-retirement`: load-sensitive, and both PASS on an idle machine.** `gate-dot`
  waits 140s for a dot raised by a 120s client poll, so it has 20s of slack; the failing run burned
  23.5s more wall clock than a passing one. `gate-retirement` failed twice when another Playwright
  gate had just finished and passed twice when none had.

  **This harness runs gates back to back, which is exactly that load.** A measurement run will show
  these two failing without anything being wrong. The harness is a measurement instrument, not a
  suite runner, and no settle delay is added: a delay long enough to matter lengthens an already
  hour-long run and would hide a real fragility rather than record it.

The measurement ran on a FRESH database seeded only with the marketing copy and the blog posts. A
database with history shows more, not less, because several of the blind-spot collections are
append-only and every one of the 275 orphaned version rows is unreachable by any later run.

# The re-measurement, 2026-09-16

Taken on branch `riverbed-68-gate-fixture-cleanup` with every fix from riverbed#147 to riverbed#154
in place, in the same lane and with the same instrument as the baseline above. riverbed#155 is the
issue this section closes. Two populations were measured, and they did not report the same thing,
which is the most useful result in this document.

## The lane, re-measured

Lane `riverbed-68`, 122 gates, finished 2026-09-17T00:27Z. 116 passed, five failed, one timed out,
and 38 left nothing behind at all.

| | 2026-09-14 | 2026-09-16 |
|---|---|---|
| Real content, kept ON PURPOSE | 312 | 156 |
| Orphaned version rows, parent already gone | 275 | **0** |
| Collections in NEITHER tool's plan | 430 | 397, in five collections |
| Fixture rows both plans could reach but missed | 194 | **0** |

**The one category that is a defect is zero.** No fixture-shaped row survived a purge across 122
gates. The 194 pattern misses and the 275 orphaned version rows are both gone, which is riverbed#151
and riverbed#153 measured rather than asserted.

**The four cross-run collections are zero too.** `waitlistLimits`, `domains`, `poll-outcomes` and
`payload-jobs`, with `_domains_versions` and `_poll-outcomes_versions`, held 33 rows between them in
the baseline and hold none now. That is riverbed#152.

### The 156 is not a like-for-like comparison

A row counts as residue when it APPEARS during a gate. The database already held the real feeds and
the 129 real articles the baseline run fetched, so the second run counts only rows created while it
ran. **Less real content was FETCHED. None was cleaned up.**

The 156 spans 13 collections and is not all fetched content. Fetching accounts for 19 items, one feed
and their version history; the rest is the object graph the gates build ON TOP of real content and
around seeded content: `_marketing-pages_versions` 22, `_item-states_versions` 20, `item-states` 10,
`_feed-adds_versions` 10, `feed-adds` 5, `_opml-imports_versions` 3, and single figures of folders,
folder versions and opml imports. Those rows are kept because their parent is real or is seeded
content classified `restored`, which is the same rule reaching different documents.

The category is unchanged in kind, and only riverbed#162 can remove it.

### The 397 exceptions, each named

Five collections, and every one of them is classified in `scripts/lib/collection-taxonomy.mjs` with a
reason that is checked rather than asserted.

| collection | rows | reason | what proves it |
|---|---|---|---|
| `rateLimit` | 229 | `self-limiting` | Better Auth resets the row once its window passes and prunes rows past the longest window, which is our one hour. The taxonomy cites the module and the window. |
| `authOtpCounters` | 99 | `expires` | TTL index on `expiresAt`, asserted by `scripts/check-indexes.mjs` against a live database in CI. |
| `feedFetchClaims` | 51 | `expires` | TTL index on `expiresAt`, same gate. |
| `verification` | 12 | `self-limiting` | Better Auth checks a row against its own `expiresAt` at consume time and deletes the expired rows for that identifier. Cited in the taxonomy. |
| `manualRefreshLimits` | 6 | `expires` | TTL index on `expiresAt`, same gate. |

Three collections that appeared in the baseline's blind-spot table are absent here entirely:
`payload-preferences`, `poll-outcomes` and `_poll-outcomes_versions`. Nothing new explains them; the
run simply did not open an admin list or leave a poll cycle pending.

**`system.profile` is excluded from this run and was not excluded from the baseline.** The 2026-09-16
instrument skips Mongo's own `system.*` collections. The profiler held 35 rows in the lane and 345 in
the main development database, and counting a profiler's output as application residue inflates the
one category a reader is meant to act on.

### The six gates that did not pass, and why none is a regression

Four are environment gaps, unchanged from the baseline: `gate-analytics-inlined` and
`gate-production-boot` need `pnpm build` output, `gate-b-flag` needs a command argument, and
`gate-registration-closed` needs a server started with `REGISTRATION_OPEN=false`. One is a timeout:
`gate-probe-poll` again exceeded the harness cap on windows its own header forbids shortening.

The sixth is `gate-analytics`, and it is INTERMITTENT rather than broken. It failed inside the run and
once again on its own, then passed on the next attempt with nothing changed. The failing leg is the
waitlist resubmit, which waits ten seconds for the already-joined state. **The limiter allowance is
proven NOT to be the cause**: the `waitlistLimits` row read `count: 1` of the allowed five after the
failure, so riverbed#152's sweep did its job and the gate spent one submit. It joins the
load-sensitive set in riverbed#163.

**Two gates the baseline recorded as failing now PASS**: `gate-features`, which riverbed#148 fixed by
making the content gate restore what it rewrites, and `gate-optimistic-sources`, which riverbed#149
fixed by giving its oracle a positive control. `gate-dot`, `gate-retirement`, `gate-fetch-status` and
`gate-kick-failure` all passed this run as well, which is the whole point of calling them
load-sensitive rather than broken.

### The suite itself, run once at the end of the lane

`pnpm gate:reader`, 75 members, 56.7 minutes, run after the measurement and against the same lane.
**74 passed.** The one failure was `gate-feed-health`, which exits in half a second without
`CRON_SECRET` and says so; it passes with the variable named. That is the caller's environment and not
the product, and `docs/lanes/README.md` now names the three variables no refusal names.

`gate-probe-poll` passed here in 1,183 seconds, which is the same gate the measurement harness records
as a timeout. The harness caps a gate at eight minutes and this gate needs twenty, on windows its own
header forbids shortening. **A timeout in the instrument is a property of the instrument.**

### Two defects the review of this work found, both in the instrument and its rules

Recorded here because both were found AFTER the run above, so the artefact behind every number in
this section predates them.

1. **The fixture rules read a query string and userinfo as part of the host.** `[^/]*` stops at the
   first slash and at nothing else, so `https://example.com?q=my.test` and
   `https://user.test:pw@example.com/feed.xml` both matched, and neither names a `.test` host. Under
   the old `riverbed.test` rule the gap needed that literal string inside a query and was effectively
   unreachable; the `.test` widening made a real feed URL carrying `?src=<anything>.test` enough to be
   DELETED WITH ITS ITEMS. The host class now excludes `?`, `#` and `@`, every rule is built behind a
   lookahead that refuses any URL carrying userinfo, and both shapes are unit negatives.
2. **A failing gate's reason did not survive into the artefact.** The instrument kept one field of
   `(stderr + stdout).slice(-1200)`, and a gate prints `ok:` to stdout and `FAIL:` to stderr, so the
   failure lines were cut off whenever the passing output was long. Which is always. Three failing
   gates in the run above had to have their reason reproduced by hand for this write-up. The two
   streams are now sliced independently and the `FAIL:` lines are kept in their own field. Proven on
   both shapes: `gate-analytics` run without its analytics variables records both of its `FAIL:`
   lines, and `gate-b-flag`, which refuses with a plain message and no stdout at all, records its
   refusal.

## The main development database, swept once

This is the database where the problem was first observed, and the reason `purge-gate-residue.mjs`
exists at all. It has accumulated a year of gate runs.

**26,901 rows before. 11,574 rows after. 15,327 rows deleted in one pass, 57 percent of the
database.** Counted across 53 collections, excluding Mongo's own `system.*` collections; the profiler
alone held 345 rows there and is not a row this application wrote.

The ten largest movers, which are 11,002 of the 11,574 surviving rows rather than all of them:

| collection | before | after |
|---|---|---|
| `_feeds_versions` | 7,910 | 1,942 |
| `items` | 5,642 | 2,396 |
| `_items_versions` | 5,364 | 2,555 |
| `_item-states_versions` | 3,113 | 2,597 |
| `_users_versions` | 599 | 155 |
| `_domains_versions` | 412 | 0 |
| `feeds` | 331 | 46 |
| `item-states` | 1,567 | 1,307 |
| `users` | 87 | 4 |
| `payload-jobs` | 36 | 0 |

Every row that remains is accounted for BY RULE rather than one at a time. The four users are Nick's
own, the 46 feeds are real subscriptions, and the surviving version history all hangs off a LIVE
parent, which is the one case the orphan sweep deliberately does not touch. The 43 collections left out of
the table above hold 571 rows between them after the sweep, and every one of them moved down or stayed
still. The largest of those movers are `_refresh-outcomes_versions` (262 to 24),
`_subscriptions_versions` (316 to 112) and `_opml-imports_versions` (199 to 45).

**The sweep is not a victory lap. It moved the code.** The first dry run against this database
reported 55 fixture feeds on `dot.test`, `clock.test`, `probe.test`, `refread.test`, `sf.test` and
`shape.test`, carrying 2,045 items, as KEPT ON PURPOSE. Seven gates mint those hosts today, so the
shape is current rather than historic. The fixture rule named `riverbed.test` alone and could reach
none of it, so the rule widened to any host in the reserved `.test` TLD, which RFC 6761 forbids a
resolver from ever answering for. That widening is 2,100 of the 15,327 rows above, and
`scripts/gate-fixture-widening.mjs` proves it against real Mongo with a `dot.test` fixture seeded
beside a real `latest.example.com` host.

**A FRESH DATABASE COULD NOT HAVE FOUND THIS, and that is a caveat on the baseline rather than on the
sweep.** Each of those seven gates wires `_fixture-cleanup.mjs` and deletes its own rows, so their
fixtures survive only a run that CRASHES. A crash is what a year of history accumulates and what one
clean hour of measurement never produces. The baseline's closing caveat said a database with history
"shows more, not less". That was right, and it understated the case: the extra rows were not more of
the same, they were a shape the lane could not hold.

Two shapes in this database remain outside the rules, on purpose, and both are named here rather than
fixed:

- **Eight `cold-arrival-<stamp>` feeds subscribed to the REAL `https://xkcd.com/atom.xml`.** The URL
  is a real subscription's URL and only the title carries the stamp. Matching them needs a title rule,
  and `cold-arrival` is not an anchored fixture-title prefix. They are the `kept-on-purpose` category
  in miniature, and riverbed#162 is the fix: a gate serving a captured copy on loopback has no real
  URL to be confused with.
- **One `r/pssr<stamp>` subreddit fixture.** The subreddit rule requires the literal `gate` before the
  digits, because `r/gatekeeping` is a real subreddit and the digit is the whole safety argument. A
  fixture that mints a different prefix is outside it by construction.

## Wiring the cleanup helper is a cost optimisation, not a correctness obligation

This is the sentence riverbed#68 closes on, and the two runs above are what license it.

The purge now reaches every fixture row either cleanup tool can identify, in a database with a year
of history as well as in a fresh one. **A gate that does not call `_fixture-cleanup.mjs` is therefore
not leaking.** Its rows are removed by the purge that runs before every reader suite, and the
measurement says so with a `fixture-survived` count of zero across 122 gates.

What wiring still buys is COST, and only cost. A gate that creates hundreds of rows is worth wiring,
because the next suite start pays for whatever it leaves; `refread` alone seeded thirty feeds and
1,500 items in the main development database. A gate that creates a user and a feed is not worth
wiring, and a rule that counts files cannot tell the two apart.

**The count of gates that do not call the helper is retired as this epic's progress metric.** It never
correlated with residue: `gate-favicons`, `gate-opml`, `gate-manage-feeds` and `gate-retirement` all
wire the helper and all sat in the baseline's top ten leakers. The replacement metric is the one this
document reports, and it is falsifiable by re-running one command:

```
MONGODB_URL=mongodb://localhost:27019/riverbed-68 node scripts/measure-gate-residue.mjs
```

The number to watch is `fixture-survived`. It is zero today. A change that makes it non-zero is a
regression, and no other count in this document carries that meaning.
