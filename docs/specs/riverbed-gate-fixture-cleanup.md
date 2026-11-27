# Spec: gate fixture cleanup, reshaped around what actually leaks

Epic: nick-vogel/riverbed#68
Branch: `riverbed-68-gate-fixture-cleanup`
Supersedes the epic's original framing, which counted gate files rather than rows.

## Problem Statement

A developer running Riverbed's gate scripts has no way to know what those scripts leave behind, and
no way to know whether it matters.

The repository has believed for a month that the problem is "102 of 122 gate scripts do not call the
fixture cleanup helper". That number was never connected to an outcome. It counts files, not rows,
and it ignores the compensating control that runs before every reader suite.

Measured on 2026-09-14, the belief is wrong in four separate ways at once:

1. **A quarter of the residue is not residue.** 312 of 1,237 surviving rows are real articles and
   real feeds, from gates that subscribe to live sources. The purge keeps them deliberately. Nothing
   a developer does to a gate changes this.
2. **A fifth of it is unreachable by either tool.** 275 rows are version history whose parent
   document is already gone. Both the purge and the helper key on a live parent, so no future run
   can ever reach them. They accumulate forever.
3. **A third of it is in collections neither tool knows about.** 430 rows, in ten collections that
   appear in neither plan. Wiring every gate to the helper would not remove one of them, because the
   helper has the same gap.
4. **Only 194 rows are what the epic proposes to fix**, and the purge already removes them on the
   next run of the reader suite.

Worse, row count is itself a proxy. `rateLimit` is 228 of the 430 and is the least important line in
the measurement: Better Auth resets the row when its window passes, and about sixty gate scripts
already empty the collection on startup. Meanwhile `waitlistLimits` is 2 rows and is a genuine
cross-run hazard, because it is keyed on an IP that resolves to the literal string `unknown` for
every local run, it counts five per hour, and its expiry is pinned at first insert. A gate spends
two of the five per run. The third run inside an hour reports a product failure that is not real.

And the residue that caused the only measured false failure is not a leak at all. One gate rewrites
the seeded marketing pages to a placeholder layout and never restores them, so a later gate reads a
homepage missing the blocks it asserts. Deleting rows cannot fix that; only restoring can.

The developer-facing symptom of all of this is a gate that fails for a reason that has nothing to do
with the code under test, with no signal distinguishing it from a real regression.

## Solution

Stop counting gate files. Make the cleanup tools' knowledge of the database explicit, shared and
checked, and fix the four defects the measurement actually found.

One module becomes the single description of every collection this application writes: what cleans
it, or why nothing needs to. Both cleanup tools read that module instead of carrying their own
hand-maintained list, which is the duplication that let them drift apart in the first place. A test
derives the real set of collections from the source and fails the build when a collection is added
without anyone deciding what happens to its rows.

Then three targeted fixes, none of which touches a gate script:

- Version history is swept by orphan as well as by parent id, so a row whose parent was deleted by an
  earlier run stops being unreachable.
- The four collections that genuinely carry state across runs are emptied unconditionally, because
  none of them holds anything a developer would miss and none carries a key that could be matched on.
- The fixture patterns widen to the two shapes measured escaping them, and items are reached through
  their own URL as well as through their feed.

Plus one fix that is not about deleting: the gate that clobbers seeded marketing copy restores it.

The measurement instrument that produced these numbers stays in the repository, so the next person
can re-establish them rather than inheriting another unchallenged proxy.

## User Stories

1. As a Riverbed developer, I want one place that names every collection the application writes, so
   that I do not have to read two cleanup scripts and diff their lists by eye.
2. As a Riverbed developer, I want each collection in that list to carry a reason, so that "nothing
   cleans this" is a stated decision rather than an omission nobody noticed.
3. As a Riverbed developer, I want the build to fail when a new collection is added without a
   reason, so that the list cannot drift the way it drifted twice already.
4. As a Riverbed developer, I want that check to run without a database and without a browser, so
   that it runs in the commit stage and fails at the commit that introduced the gap.
5. As a Riverbed developer, I want the check to derive collection names from the source rather than
   from a second hand-written list, so that the check itself cannot go stale.
6. As a Riverbed developer, I want the check to account for the mongoose adapter pluralizing Payload
   slugs, so that a singular name never silently matches nothing.
7. As a Riverbed developer, I want a collection classified as expiring to be proven to have a TTL
   index, so that "it expires" is a fact rather than a belief.
8. As a Riverbed developer, I want a collection bounded by application logic rather than by an index
   to be classified differently and to cite where that bound lives, so that a dependency upgrade has
   something to re-check.
9. As a Riverbed developer, I want version history for a deleted parent to be removed, so that a
   dev database does not accumulate rows that no run can ever reach.
10. As a Riverbed developer, I want that sweep to cover feeds, items, users, marketing pages, feed
    adds and poll outcomes, so that the gap is closed in every table that has one.
11. As a Riverbed developer, I want a stale waitlist limiter row cleared between runs, so that my
    third gate run in an hour does not report a product failure that is not real.
12. As a Riverbed developer, I want a stale favicon domain row cleared between runs, so that a later
    run resolves the icon it is testing instead of reusing a thirty-day-old one.
13. As a Riverbed developer, I want a leftover incomplete poll job cleared between runs, so that the
    next run enqueues its own job instead of counting the dead one as pending.
14. As a Riverbed developer, I want a stale poll outcome singleton cleared between runs, so that a
    dead pending cycle cannot suppress the new-items dot.
15. As a Riverbed developer, I want those four cleared unconditionally rather than by pattern, so
    that a collection with no fixture-shaped key is still handled.
16. As a Riverbed developer, I want the purge's dry run to say which collections it will empty
    entirely, so that the preview describes the same operation the apply run performs.
17. As a Riverbed developer, I want the purge to keep refusing to apply without an explicitly named
    database, so that emptying a collection is never aimed at a target nobody chose.
18. As a Riverbed developer, I want a fixture feed served on loopback to be recognised as a fixture,
    so that it and its items are cleaned like every other fixture.
19. As a Riverbed developer, I want a subreddit fixture to be recognised by its path, so that a
    fixture on a real host is still cleaned.
20. As a Riverbed developer, I want those patterns anchored, so that widening them cannot take a real
    subscription along with them.
21. As a Riverbed developer, I want a fixture item reached through its own URL as well as through its
    feed, so that an item whose parent feed was missed is still cleaned.
22. As a Riverbed developer, I want the fixture-matching rules to live beside the taxonomy, so that
    the purge and the helper cannot disagree about what a fixture is.
23. As a Riverbed developer, I want the purge to report what it KEPT on purpose, so that real
    articles from real feeds are visibly accounted for instead of being inferred from silence.
24. As a Riverbed developer, I want the same three categories in the measurement output, so that a
    future measurement reports a breakdown rather than one misleading total.
25. As a Riverbed developer, I want a gate that rewrites seeded content to restore it, so that a
    later gate reading that content does not fail for a reason unrelated to its own subject.
26. As a Riverbed developer, I want "seeded content a gate may mutate" to be its own classification,
    so that the obligation to restore is recorded rather than remembered.
27. As a Riverbed developer, I want to keep the measurement instrument in the repository, so that
    any claim in this spec can be re-checked rather than trusted.
28. As a Riverbed developer, I want the instrument to prove its purge ran before it reports a single
    row, so that a silently failing instrument cannot read as a maximal leak.
29. As a Riverbed developer, I want the instrument to attribute a surviving row to one gate, so that
    a result names which gates matter rather than listing all of them.
30. As a Riverbed developer, I want the instrument documented beside the other lane tooling, so that
    the next person finds it without reading this spec.
31. As a Riverbed developer, I want the two load-sensitive gates named in the documentation, so that
    a failure during a back-to-back measurement run is not mistaken for a regression.
32. As a Riverbed developer, I want the source-scanning gate to prove its own oracle before trusting
    an empty result, so that a broken oracle and an unchanged tree are distinguishable.
33. As a Riverbed developer, I want that gate to pass on a branch that changes no source, so that a
    documentation-only or tooling-only branch is not permanently red.
34. As a Riverbed developer, I want the main development database swept once with the fixed tools, so
    that the fix is proven against the database where the problem was first observed.
35. As a Riverbed developer, I want the before and after numbers from that sweep recorded, so that
    the claim is falsifiable later.
36. As a Riverbed developer, I want to know that wiring the cleanup helper is now a cost
    optimisation rather than a correctness obligation, so that I do not open another epic to wire a
    hundred files.
37. As a Riverbed developer, I want a gate that creates hundreds of rows to still clean as it goes,
    so that the next suite start does not pay for it.
38. As a Riverbed maintainer, I want the epic's progress metric replaced, so that closing it means
    something measurable.

## Implementation Decisions

### The taxonomy module is the single new seam

A new module under the scripts library owns three things, and nothing else in the repository
restates any of them:

1. **The collection taxonomy.** Every collection this application writes, each with exactly one
   reason from a fixed vocabulary.
2. **The reason vocabulary**, exported so the checks read it rather than hard-coding strings.
3. **The fixture predicates**, `isFixtureFeed(url)` and `isFixtureItem(url, feedId)`.

It performs no I/O and opens no database connection, so it is directly unit-testable and can be
imported by a vitest file, by both cleanup tools and by the measurement instrument alike.

### The reason vocabulary has six values

- **`cleaned`** — fixture rows are deleted by pattern or by parent. The default.
- **`expires`** — a TTL index removes the rows. The classification names the expiry field, and the
  existing index-enforcement gate proves the index exists.
- **`self-limiting`** — the rows are bounded by application logic rather than by an index. The
  classification must cite the module and the window. This value exists because `rateLimit` and
  `verification` fit nothing else: Better Auth resets a rate-limit row once its window passes and
  prunes rows beyond the longest window, and checks a verification row against its expiry at consume
  time. Neither has a TTL index, and neither is ours to add one to. The citation is the thing worth
  re-checking on a dependency upgrade, and nothing else in this design would surface it.
- **`kept-on-purpose`** — real content that a cleanup must not touch.
- **`hazard`** — state that crosses runs and has no fixture-shaped key to match on.

**Correction, 2026-09-15 (#152).** This section originally said `hazard` itself meant "emptied
unconditionally", and implementation showed that conflates two questions. A reason answers what
happens to a collection's rows. Whether a leftover row changes the NEXT run's verdict is a second and
separate question, and the two do not line up: `waitlistLimits` is `expires` and is a cross-run trap,
while `payload-kvs`, `payload-locked-documents` and `payload-preferences` are `hazard` and are not.
Sweeping by reason would have emptied Payload's own key-value store and every admin UI preference on
every gate run, and would have forced `waitlistLimits` out of `expires`, taking `check-indexes.mjs`'s
TTL assertion with it.

So the sweep is an orthogonal flag, `crossRun`, carried by exactly four entries and asserted by value
in `collection-taxonomy.test.mjs`. Each one also carries a `crossRunNote` stating why no narrower
query exists, because this is the one place in the taxonomy that authorises deleting rows nobody
identified. Everything the section below says about the sweep is unchanged; only its selector is.
- **`restored`** — seeded content that a gate may mutate. The obligation is to re-seed, not to
  delete, because there is nothing to delete.

### Both cleanup tools import the module

The purge and the run-scoped helper lose their hand-maintained collection lists. This is the defect,
not a symptom of it: the two lists are the same fact written twice and they already disagree, with
feed adds present in one plan and absent from the other, and feed-add version history absent from
both.

### The four cross-run collections are emptied by both tools

The helper's header currently forbids the prefix-wide deletes this requires, on the grounds that a
run-scoped cleanup must never tear out a parallel lane's fixtures mid-assertion. **That prohibition
is obsolete and its header is updated to say so**: every lane now derives its own database, so a
parallel lane's rows are not in this database at all. A comment that forbids something for a reason
since fixed is worse than no comment, because the next reader obeys it without checking.

Attributing these rows to a run instead was considered and does not work: three of the four carry no
run-scoped key. One is a singleton with no key at all.

The helper empties them on EVERY call, before its own early returns, so a gate that calls it with no
regexes still gets the sweep. The gates that had learned one of these four for themselves now call
`emptyCrossRunState` instead of naming a collection: `gate-analytics`, `gate-waitlist` and
`gate-account-delete` each cleared `waitlistLimits` by hand, `gate-favicons` cleared `domains`, and
`gate-kick-refresh` deleted pending poll jobs from the middle of its own fixture seed. The probe in
`scripts/lib/lane.mjs` stays as it is: it is scoped to its own import id and it runs MID-RUN, waiting
for that job to drain, which is synchronisation rather than cross-run housekeeping.

**Demonstrated end to end, 2026-09-15 (#152).** Lane `riverbed-68`, app on port 3140, database
`mongodb://localhost:27019/riverbed-68`. The waitlist-touching gate is `scripts/gate-analytics.mjs`,
which spends two of the five hourly submits on every run, so the third run inside one hour is the one
that fails today. With the sweep in place it was run three times inside one hour and all three
passed.

That result alone is not proof. A pass can have more than one cause, and a third run only trips the
limiter if the counter really did reach five, which nothing in a clean triple-run demonstrates. What
makes it one is the pre-loaded A/B on the same inherited state. The `waitlistLimits` counter was
written to `{ ip: 'unknown', count: 4 }`, which is the state a third run inherits when nothing empties
the collection. With the sweep call commented out, the gate FAILED with `FAIL: waitlist: could not
drive the form (page.waitForSelector: Timeout 10000ms exceeded.)`. With the sweep restored and the
counter pre-loaded to 4 again, the same gate PASSED. One variable moved, and the verdict moved with
it.

### Version history is swept by orphan as well as by id

The purge's existing version sweep is keyed on the parent ids deleted in that run, so a parent
deleted by an earlier run leaves version rows that survive every later pass. The script already
reasons exactly this way about rows whose owner is gone and fixed it there with a sweep over live
ids, and the same fix applies here.

**It applies to every version table and not to a named few** (decided 2026-09-15, during #151). The
original plan was the four tables in the id sweep plus the two in neither. The sweep was also
filtered to `cleaned` parents, to protect the history beside `media` (kept-on-purpose), `posts`
(restored), `domains` and `poll-outcomes` (hazard). Both restrictions are dropped, because both are
arguments about a LIVE parent document and neither carries to an orphan: an orphan's parent is
already gone, so there is no kept document whose history the sweep could take. A filter there only
decides which dead rows stay dead and undeletable, which is what left the one measured
`_domains_versions` row behind. The narrower set would not have satisfied "a fresh measurement
reports zero orphaned version rows", and the wider one is a single rule instead of a list that a new
collection can fall out of.

The rule is `scripts/lib/version-orphans.mjs`, which opens no database, and it is proven both ways:
by unit test for the shapes, and by `scripts/gate-version-orphans.mjs`, which counts orphaned rows in
real Mongo before and after an apply run. The count is the proof and the exit code is not, because
the purge exits 0 whether it deletes 263 rows or none, which is how the defect survived.

**Correction, 2026-09-15 (#152).** That gate's second probe row, the one proving the dropped reason
filter, was seeded into `_domains_versions`. `domains` is now `crossRun`, so the purge empties that
history entirely in a later block and the probe row would be taken whether the orphan sweep reached
it or not: a green assertion guarding nothing. The probe moved to `_posts_versions`. `posts` is
`restored`, which is equally outside the old `cleaned` filter and is swept by nothing but the orphan
block. The gate seeds a real marked post first, because the orphan block skips a history whose parent
COLLECTION is absent and `posts` exists only once something has written one. The gate failed on the
original arrangement during implementation, which is how this was found rather than shipped.

### The fixture patterns widen to three measured shapes, all anchored

- A loopback host, which is never a real subscription.
- A path segment identifying a stamped subreddit fixture on the real host.
- Any host in the reserved `.test` TLD.

**Correction, 2026-09-16 (#155). The third shape is new, and the MAIN DEVELOPMENT DATABASE is what
found it.** This section named two shapes, because two is what the lane's measurement could see. The
sweep of the main development database reported 55 fixture feeds on `dot.test`, `clock.test`,
`probe.test`, `refread.test`, `sf.test` and `shape.test`, carrying 2,045 items, as KEPT ON PURPOSE.
Seven gates mint those hosts today, so the shape is current rather than historic, and the rule that
named `riverbed.test` alone could not reach any of it.

The lane's measurement could not have found this, and that is the point worth keeping. Each of those
gates wires `_fixture-cleanup.mjs` and deletes its own rows, so their fixtures survive only a run that
CRASHES. A crash is what a database with history accumulates and what a single clean hour of
measurement never produces. **A fresh database is not a weaker version of an old one; it cannot hold
the evidence at all.** This is the second time in this epic that the instrument's own reach, rather
than the tools under test, was the thing limiting the result.

RFC 6761 reserves `.test` for testing and instructs a resolver never to answer for it, so the rule
carries the same licence the `.invalid` rule already relies on, and it stays anchored at the host:
`blog.test.example.com` and `latest.example.com` are both outside it.

Making the fixtures conform to the existing patterns instead is not available for either shape: a
fixture server has to serve on loopback, and a subreddit fixture has to look like a subreddit URL to
exercise the code path at all. This is worth recording, because "make the fixtures conform" is the
obvious first instinct and the measurement rules it out.

Items additionally match on their own URL. Most of the leaked items already match a fixture pattern
and survive only because items are reached through their feed.

### Kept-on-purpose becomes visible rather than inferred

The rule stays negative: anything not matching a fixture predicate is kept. An allowlist of real
hosts was rejected, because it rots the first time a gate subscribes to something new and it puts a
maintenance burden on exactly the person this work is trying to relieve.

What changes is that both the purge and the measurement print a kept-on-purpose section naming the
real feeds and their item counts. The defect was never that the rule was wrong; it was that the rule
was silent, which is why 312 rows read as leakage for a month.

### The apply refusal stands, and the preview grows

The purge keeps refusing to apply without an explicitly named database. Emptying whole collections is
strictly more destructive than deleting by prefix, so the guard already covers it. The dry run NAMES every collection it will
empty entirely, on its own line, before it counts anything, because "empties this collection" is a
different claim from "matched this many rows" and a preview has to describe the same operation. A
collection holding zero rows is the case that proves the two are different: it prints no count, and
the operator still has to be told a whole table is in scope. A collection absent from the database is
named too, because all four are created lazily on first write.

Putting the sweep behind its own flag was rejected: the reader suite would always pass it, which
makes it a decision disguised as a choice.

### The content gate restores what it rewrites

One gate rewrites the seeded marketing pages to a placeholder layout and never restores them. It
registers the restore the way other gates register cleanup. This is in scope, and it is the only
measured case of gate residue causing a real false failure, which is the thing the epic claims to be
about.

### The source-scanning gate proves its own oracle

One gate diffs against the merge base and fails closed on an empty diff, so it cannot pass on any
branch that does not change application source, including the default branch itself. That
fail-closed instinct is right and is kept; the problem is that an empty result has two causes and the
gate cannot tell them apart.

The fix is a positive control. When the source-scoped diff is empty, diff the base against the whole
repository. Empty again means the branch changed nothing or the base is wrong, and the gate fails as
today. Non-empty means the oracle demonstrably works and the source genuinely did not change, so the
gate passes and reports which paths did change instead.

Widening to the whole source tree instead does not work here: the repository's comments use em-dashes
heavily and the check deliberately scopes to added lines.

### Wiring the helper stops being a correctness obligation

After these changes the purge reaches almost everything an unwired gate leaves. Wiring becomes a cost
optimisation, worth it for a gate that creates hundreds of rows and pointless for one that creates a
user and a feed. Requiring it for new gates via a source check was rejected: a rule enforced by
counting files, disconnected from whether it fixes anything, is what produced this epic.

### The measurement instrument stays

It is renamed out of its underscore-prefixed working name and documented beside the other lane
tooling. A conclusion whose instrument was deleted cannot be re-checked, and this epic's whole lesson
is that an unmeasured proxy went unchallenged for a month.

Its two safety properties are load-bearing and are kept: it proves the purge runs before trusting a
single row, and it makes each gate's post-purge snapshot the next gate's baseline so a surviving row
is attributable to one gate.

### The main development database is swept once

The fixed purge is the sweep; no migration script is written, since its only caller would be a single
run. The before and after numbers are recorded in the findings document, because that database is the
one where the problem was originally observed and is the reason the purge exists.

**Done 2026-09-16 (#155): 26,901 rows to 11,574, and 15,327 rows deleted in one pass.** The section
above records what that sweep taught the fixture rules. It also settles the sequencing question this
spec left implicit: the sweep is not a victory lap after the lane goes green, it is a second
measurement against a different population, and it moved the code.

## Testing Decisions

A good test here asserts an outcome a developer can observe, never an implementation detail. "The
cleanup plan contains this collection name" is an implementation detail. "A collection the
application writes is classified, and an expiring one really has its index" is an outcome.

**The static coverage check is a vitest file beside the taxonomy module.** This reuses the
repository's existing convention-scan seam rather than adding a new one: there are already vitest
files under the scripts library that sweep this repository's own sources and fail the build on a
banned construct, and a shared comment-stripping helper that those scans use so that prose about a
hazard is never mistaken for the hazard. The new file follows that prior art exactly. Because it
runs under the existing test command, it needs no new CI step, no database and no browser, and it
fails at the commit that introduces a gap.

It derives the expected collection set three ways and requires every name to be classified:

- Payload collection slugs, pluralized as the mongoose adapter pluralizes them.
- Every collection-name literal in application source and in the scripts directory, read through the
  shared comment-stripper.
- Better Auth's fixed identity set.

**The TTL obligation is asserted by the existing index-enforcement gate**, which already proves real
indexes against a live database and already runs in CI. Every collection classified as expiring must
have its index there. No new script.

**The fixture predicates are unit-tested directly**, since the module is pure. The cases are the ones
the measurement found escaping: a loopback fixture host, a stamped subreddit fixture on the real
host, a fixture item whose parent feed was missed, and, as negative cases, each of the real feeds the
gates subscribe to, which must never match.

**The cleanup tools' behaviour stays proven by the existing gate suite.** They are not given new
tests of their own; their correctness is an end-to-end property and the suite already exercises it.

**The end-to-end evidence is a re-run of the measurement instrument**, reported as three categories.
The target is that nothing survives except content classified as kept on purpose.

## Out of Scope

- **Converting gates that subscribe to real feeds into loopback fixtures serving captured copies.**
  This would make roughly a dozen gates deterministic and offline and would remove the
  kept-on-purpose category entirely. It is a real improvement and a much larger job, and folding it
  in here would repeat the mistake this reshape corrects. Recorded as a separate question.
- **Wiring the remaining gates to the cleanup helper.** Explicitly dropped as an obligation.
- **The two load-sensitive gates.** Both pass on an idle machine and both fail when another browser
  gate has just finished; one has twenty seconds of slack in a one hundred and forty second window.
  Their fragility is documented, not fixed. Adding a settle delay between measurement runs was
  rejected: it lengthens an already hour-long run and hides a real fragility rather than recording it.
- **Production data.** Everything here targets development databases. The purge already refuses a
  non-local target.

## Further Notes

The measurement that produced this spec is in the findings document on this branch, and the raw
per-gate output is deliberately not committed: it names document ids in one throwaway database and is
stale the moment anything changes.

Two claims in the original write-up were corrected by a follow-up investigation and are corrected
here: the largest collection by row count is the least important one in the set, and the four gates
that failed during the sweep are not regressions. Two are load-sensitive and pass on an idle machine,
one is a gate whose oracle cannot pass on any branch that does not change application source, and one
was failing because of another gate's unrestored mutation, which is now in scope.

The pattern that produced every one of these findings is worth stating on its own: **a proxy metric
that nobody has connected to an outcome will survive indefinitely, because there is nothing for it to
be wrong about.** The file count survived a month. Row count survived one round of questioning after
that. The coverage check exists so that the next one fails the build instead.
