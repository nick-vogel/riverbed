---
title: OPML import's reused tally makes a false "already subscribed" claim
status: approved
jira: RVBD-89
created: 2026-08-26
updated: 2026-08-26
---

# OPML import's reused tally makes a false "already subscribed" claim

## Problem / Goal

The OPML import-complete toast tells a user "N already subscribed" whenever the import report
carries a nonzero `reused` count, and that claim is false for the ordinary case. `reused` on
`addFeedForUser`'s result reports whether the SHARED `feeds` document already existed: it is
initialised `true` and cleared only when a new feed document is created. Every subscriber to a URL
shares one feed document, so importing an OPML file that names any feed another Riverbed user has
ever added reports it as "already subscribed" on the importing user's first-ever subscription to
it, which for a popular feed is the common case rather than an edge case. This is the same defect
RVBD-79 already fixed in the single-feed add toast (`runAddFeed` in
`src/app/_frontend/reader.tsx`), reappearing in the bulk path. The goal is the same contained fix
RVBD-79 chose: stop making a claim the data cannot support, rather than build a per-user signal
the current plumbing does not carry.

## In scope

- The import-complete toast copy in `runOpmlImport`, the CLIENT function in
  `src/app/_frontend/reader.tsx`. The "already subscribed" segment is removed, and per Nick's
  decision of 2026-08-26 the "N added" count goes with it, mirroring RVBD-79's unconditional
  `Feed added.`. The skipped count stays, because a skipped row is the only part of the report
  that asks the user to do something.
- Extracting the summary sentence into a pure exported formatter, `formatOpmlImportSummary`, in
  `src/lib/addFeedActions.ts`, so the copy is unit-testable without a DOM or a server.
- A comment at the call site recording why `reused` is not a per-user signal, mirroring the one
  RVBD-79 left on `runAddFeed`.
- Work in `scripts/gate-feeds-add.mjs`, confined to its existing OPML section: every change AC 7
  specifies, and no other. **AC 7 is the sole authority on what changes in that file and why.**
  This bullet deliberately points rather than enumerates. Three review rounds running found the
  same defect, an enumeration here that had fallen behind AC 7 (round 1's B3, round 2's B3-residual
  and round 4's D1), because each addition to the mechanism had to be copied into two places and
  the copy was missed. A pointer cannot fall behind. Anything AC 7 does not call for is out of
  scope for that file, which is the constraint the enumeration was there to impose.
- A marker class for the import toast: a constant in `src/components/ui/sonner.tsx` alongside
  `ADD_TOAST_CLASS`, applied to every `toast` call in the client `runOpmlImport`, so the gate can
  select the toast under test without selecting it by the copy under test. AC 7 records the
  decision, FR-7 states the all-states rule, and AC 11 counts the call sites.
- Regression tests in `src/lib/addFeedActions.test.ts`, per the repository rule that every
  discovered bug becomes a test case.

## Out of scope

- Any per-user "you were already subscribed to this" signal. Producing one would need new plumbing
  through the `opml-imports` job and document, which this spec does not propose and explicitly
  defers, on the same reasoning RVBD-79 recorded.
- Any change to `src/lib/opml.ts`. The server-side aggregation of `created`, `reused` and
  `skipped` from the row report is correct for what it measures and stays byte-identical.
- Any change to `src/collections/OpmlImports.ts`. The `reused` number field and its
  `defaultColumns` entry stay; that surface is an internal operator metric, not a claim made to an
  end user, which is the same reason RVBD-79 left the FeedAdds admin view alone.
- Any change to `scripts/gate-opml.mjs`. It is API and Mongo only and never renders the reader.

## Client / external dependencies

None. This is an internal bug fix in Riverbed's own reader. It calls no new service, needs no
credential, and waits on no third party.

## Constraints

- pnpm only, per the repository convention (`pnpm install --ignore-workspace`).
- No em dashes in any copy this work produces, including the toast strings and this document.
- The existing test suite must stay green. The baseline recorded during the acceptance-criteria
  dry run on 2026-08-26 is 72 test files and 1097 tests passing, `pnpm test` exit 0, and
  `pnpm typecheck` exit 0.
- Payload v4 canary conventions from CLAUDE.md apply, though this fix touches no schema and no
  collection config, so `pnpm generate:types` is not part of the work and the `MONGODB_URL` trap
  around it does not arise.
- The browser gate needs the documented local environment: Docker up for Mongo on `:27019`, a
  detached dev server, and `ALLOW_LOOPBACK_FETCH=1` for any loopback fixture.

## User stories

**Primary actor: a Riverbed user importing an OPML file.**

- As a Riverbed user who imports an OPML file, I want the import-complete toast to report only
  what the system actually knows, so that I am never told I was already subscribed to a feed I
  have never subscribed to.

- As a Riverbed user importing feeds that other Riverbed users already added, I want the import to
  finish by telling me it finished, and to leave the sidebar as the record of what I now subscribe
  to, so that no toast count can disagree with the feeds in front of me and send me looking for
  subscriptions I do not have.

- As a Riverbed user reviewing an import result, I want the toast to tell me the import finished
  and to flag any row it could not import, so that I still know whether any row of my OPML file
  needs my attention.

**Secondary actor: Nick as the operator of the Riverbed instance.**

- As the operator of Riverbed, I want the `reused` count to stay on the `opml-imports` document
  and in the admin list view, so that I keep the true measurement of shared feed-document reuse
  for capacity and dedupe questions, even after the user-facing claim is removed.

**Secondary actor: a Riverbed maintainer.**

- As a maintainer of Riverbed, I want this false claim recorded in the code at the point of the
  fix and covered by an automated assertion on the toast text, so that the same claim cannot
  return in the bulk import path the way it returned after the single-feed path was fixed.

- As a maintainer of Riverbed, I want the single-feed add path and the OPML import path to state
  the same rule about `reused`, so that one shared explanation covers both toasts and neither path
  drifts back to a per-user claim without new per-user plumbing.

## Acceptance criteria

Every command below was run from the repository root on 2026-08-26; the recorded exit codes and
output are real.

### AC 1. The import-complete summary never claims the importing user was already subscribed

The summary string is produced by a pure, exported formatter (proposed: `formatOpmlImportSummary`
in `src/lib/addFeedActions.ts`, which already owns `OpmlReport`, `importOpml` and
`pollOpmlImport`, and is already the module `reader.tsx` imports from at its line 32). For any
report with `reused > 0`, the returned string contains no "already subscribed" text and no
`reused` count.

**Oracle (test, does not exist yet):** `src/lib/addFeedActions.test.ts` >
`formatOpmlImportSummary` > `never claims the importing user was already subscribed, at any reused count`.

```
pnpm vitest run src/lib/addFeedActions.test.ts --reporter=verbose 2>&1 | grep -q '✓ .*never claims the importing user was already subscribed'
```

Dry run now: the test does not exist, the grep found nothing, exit **1**. It must exit **0** after
the fix.

**Recorded finding that shapes this oracle (do not weaken it):** the obvious form,
`pnpm vitest run src/lib/addFeedActions.test.ts -t '<name>'`, is a vacuous pass. Run now against
the not-yet-existing name it reported `Test Files 1 skipped (1) / Tests 13 skipped (13)` and
exited **0**. A name filter that matches nothing exits 0 in vitest 4.1.10, so the criterion is
judged on the verbose reporter line, which is present only when the named test actually ran and
passed.

### AC 2. The summary reports only what asks something of the user: the skipped rows

Per Nick's decision of 2026-08-26, the toast reports no count of feeds added, at any value. The
plain completion sentence is `Import complete.`; the only variation is a skipped segment, present
only when a row was skipped, and the redraw caveat. The formatter pins the exact copy, character
for character, for these four shapes:

| report | redrawFailed | output |
| --- | --- | --- |
| `{ created: 3, reused: 0, skipped: 0 }` | false | `Import complete.` |
| `{ created: 2, reused: 0, skipped: 1 }` | false | `Import complete: 1 skipped.` |
| `{ created: 0, reused: 5, skipped: 0 }` | false | `Import complete.` |
| `{ created: 2, reused: 5, skipped: 1 }` | true | `Import complete: 1 skipped. Refresh to see them.` |

Rows 1 and 3 are the same string from different `created` and `reused` values, which is the whole
point: neither number reaches the copy. FR-4 carries this same table and must agree with it
exactly.

**Oracle (test, does not exist yet):** `src/lib/addFeedActions.test.ts` >
`formatOpmlImportSummary` > `reports only the skipped rows, never a count of feeds added, and appends the redraw caveat only when the redraw failed`.

```
pnpm vitest run src/lib/addFeedActions.test.ts --reporter=verbose 2>&1 | grep -q '✓ .*reports only the skipped rows, never a count of feeds added'
```

Dry run on 2026-08-26: exit **1** (test absent). Must exit **0** after the fix.

Note on the em-dash rule: exact-string assertions here are what enforce it, so no separate
em-dash command is specified. I tested the naive command and rejected it:
`git diff main...HEAD -- src/app/_frontend/reader.tsx src/lib/addFeedActions.ts src/lib/addFeedActions.test.ts | grep '^+' | grep -q '—'; test $? -eq 1`
exits **1** today, because an unrelated pre-existing code comment on this branch contains an em
dash. It would fail for a reason that has nothing to do with this fix.

### AC 3. `reader.tsx` no longer reads `reused` in any executable line

`runOpmlImport` in `src/app/_frontend/reader.tsx` renders the summary through the formatter. The
word `reused` survives in `reader.tsx` only inside comments (the RVBD-79 explanation on
`runAddFeed`, and the new one this fix leaves on `runOpmlImport`).

**Oracle (command):**

```
grep -qE '^[^/*]*\breused\b' src/app/_frontend/reader.tsx; test $? -eq 1
```

Dry run now: exit **1**. The two offending lines it prints are exactly the bug:

```
1762:    const { created, reused, skipped } = done.report
1764:    if (reused) parts.push(`${reused} already subscribed`)
```

Must exit **0** after the fix. The character-class guard (`^[^/*]*`) is what lets the comment keep
the word while the code may not have it.

### AC 4. The data path is byte-identical to `main`

This fix touches no server aggregation and no collection field. `src/lib/opml.ts` (the server-side
`runOpmlImport`, which counts `created`/`reused`/`skipped` from the row report) and
`src/collections/OpmlImports.ts` are unchanged.

**Oracle (command), run from the RVBD-89 branch:**

```
test -z "$(git diff --name-only main...HEAD -- src/lib/opml.ts src/collections/OpmlImports.ts)"
```

Dry run now, on `RVBD-4-feeds-and-polling`: exit **0** (neither file differs from `main` today).
It must still exit **0** at the end of the fix. This is the criterion that fails if anyone "fixes"
the tally at the source instead of the copy.

### AC 5. The operator keeps the `reused` measurement in the admin view

`opml-imports` still carries the `reused` number field and still lists it in `defaultColumns`.

**Oracle (command):**

```
grep -q "defaultColumns:.*'reused'" src/collections/OpmlImports.ts && grep -q "name: 'reused'" src/collections/OpmlImports.ts
```

Dry run now: exit **0**. Must still exit **0** after the fix. AC 4 proves the file did not change;
this states the property positively, so a later move of the field is still caught.

### AC 6. The repository stays green

**Oracle (commands):**

```
pnpm test
pnpm typecheck
```

Dry run on 2026-08-26: `pnpm test` exited **0** with `Test Files 72 passed (72)` and
`Tests 1097 passed (1097)` in 8.36s. `pnpm typecheck` exited **0** with no diagnostics. After the
fix, `pnpm test` must exit 0 with `Test Files 72 passed (72)` and at least 1099 tests, and
`pnpm typecheck` must exit 0. The file count does NOT rise: both new tests (AC 1 and AC 2) land in
the existing `src/lib/addFeedActions.test.ts`, so 72 is the correct post-fix file count and a
higher one means a test file was created that this spec did not ask for.

### AC 7. End-to-end proof in the browser, through the real dialog

The user-visible toast is asserted in `scripts/gate-feeds-add.mjs`, extended in its existing OPML
section. Both directions in one assertion, matching the RVBD-79 precedent at the same file's
`secondSubscriberAdd` check: the settled import toast text matches `/import complete/i` **and**
does not match `/already subscribed/i`.

**The fixture must change, and this is part of the criterion.** That section's OPML file currently
names `https://xkcd.com/atom.xml`, which the importing context `p2` subscribed to itself earlier in
the same run (the `secondSubscriberAdd` step). That is the TRUE-claim case, so an assertion written
over it proves nothing about the bug: a toast saying "already subscribed" would be correct there.
The fixture's `xmlUrl` changes to `https://daringfireball.net`, which `p1` added earlier in the run
and `p2` has never subscribed to. The shared feed document therefore already exists while `p2` has
no prior subscription, so the import report carries `reused > 0` on `p2`'s first-ever subscription,
which is exactly the case the bug got wrong. The section's own comment, which today explains the
xkcd choice as "no new live domain is fetched", is updated to name daringfireball and keeps that
property: `p1` already fetched that domain in the same run. The folder-mapping assertion the
section already carries is feed-agnostic and continues to apply unchanged.

**Where the assertion runs, decided here so no implementer has to invent it.** The import toast
takes no `duration` override, so it honours the 3000ms house default in `src/components/ui/sonner.tsx`
and auto-dismisses about three seconds after it settles. The section's folder-mapping poll can run
up to 90 seconds after the import click (45 tries at 2000ms), so an assertion appended after that
poll would read an element that is long gone, and would fail for a reason that has nothing to do
with the copy. The toast-text capture therefore starts IMMEDIATELY after the
`[data-testid="opml-import"]` click and before the folder-mapping poll, sampling every 50ms, the
same interval `addViaDialog` uses in this file. It records the text at the first sample where
`data-type` is `success` or `error`, and stops there. The folder-mapping poll runs after the
capture returns, unchanged.

**One loop, one sample, three assertions.** The capture does not sit alongside the section's
existing post-click checks; it SUBSUMES them, and this is a requirement rather than a convenience.
Two assertions already run between the import click and the folder-mapping poll: a
`waitForFunction` plus count check that the dialog closed, and a `count >= 1` check that a progress
toast appeared. A blocking capture loop inserted before them would make the dialog check trivially
true, since it would run tens of seconds after the dialog closed, and would turn the progress-toast
check into a race it usually loses, since the toast auto-dismisses about 3000ms after it settles.
So the loop takes the shape `addViaDialog` already uses twelve lines above this section, and the
shape is the point, not just the interval: ONE `page.evaluate` per sample returns the dialog's
visibility and the import toast's `data-type` and `textContent` TOGETHER, so the two facts cannot
contend for evaluate turns or be observed at different instants. The loop records, from that single
stream of samples:

- `closedAt`, the milliseconds from the click to the first sample with no dialog. Asserted against
  the section's existing 10000ms allowance, which this spec keeps as it is rather than tightening.
- the ordered list of toast `data-type` values seen. Asserted to begin with `loading`, which is
  strictly stronger than the current `count >= 1` check and is immune to the auto-dismiss race
  because sampling starts at the click.
- the `textContent` at the first settled sample. Asserted in both directions, per this criterion.

The dialog's visibility test uses `getClientRects()`, not `offsetParent`, for the reason the
`addViaDialog` loop already records: the dialog is `position: fixed`, whose `offsetParent` is null
while it is on screen, so an `offsetParent` test reports a wide-open dialog as closed.

**The settle deadline is 200000ms, and the arithmetic is why.** `pollOpmlImport` in
`src/lib/addFeedActions.ts` defaults to `tries = 90` at `intervalMs = 2000`, and the call site in
`runOpmlImport` overrides neither, so the client itself runs 180000ms before it gives up and raises
its timeout error. Each lap also runs the caller's `onTick`, a full unread reload plus a folder-list
reload, so real laps exceed 2000ms and the true bound is longer still. A deadline below that, such
as the 60000ms an earlier draft of this criterion named, expires while the client is still working
and reports a gate timeout for what is really a slow or failing import, which is the wrong
diagnosis at the wrong file. The ceiling must OUTLAST every bound the client can hit, which is the
same rule `addViaDialog`'s own 150000ms ceiling states for the add path. 200000ms clears 180000ms
with margin, so a client that times out settles its own error toast INSIDE the window and the gate
reads a real, attributable failure. The tight assertion in this section is `closedAt`, not this
ceiling. A loop that still reaches the deadline is a failure and is asserted as one; the captured
text is what the both-directions assertion reads, and a capture that never settled fails the
positive clause, which is why the positive clause is not optional.

**How the toast is selected, decided here for the same reason.** The import toast gets its own
marker class, mirroring `ADD_TOAST_CLASS`: a constant exported from `src/components/ui/sonner.tsx`
and applied to all four `toast` calls in the client `runOpmlImport`, which is one loading, one
success and two error calls (the refused enqueue and the failed or timed-out poll). AC 11 checks
that count. The gate transcribes the literal value rather than importing it, per the rule already
stated in that file's header for the add axis. The two rejected alternatives, and why:

- Positional selection (`querySelector('[data-sonner-toast]')`) is forbidden by that same header.
  Sonner prepends, so the newest toast wins the selector, and the reader raises save, undo, read
  and refresh toasts of its own that can land inside the capture window.
- Selection by text (find the toast whose text starts with "Import") makes the copy under test do
  the selecting. A regression that changed the copy would then present as "no toast found" rather
  than as the copy assertion failing, and the failure message would point at the wrong thing.

**Why this file, verified by search:** `scripts/gate-feeds-add.mjs` is the only script in the
repository that drives OPML import through the UI (it is the sole match for
`data-testid="opml-import"`), and the only OPML-related gate that loads Playwright.
`scripts/gate-opml.mjs` is API and Mongo only (it posts to `/app-feeds/import-opml` and polls
`/api/opml-imports/:id`); it never renders the reader, so it can never see toast text and is the
wrong place for this assertion.

**Oracle (command, cannot run until the fix and the environment exist):**

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed ALLOW_LOOPBACK_FETCH=1 node scripts/gate-feeds-add.mjs
```

This is the deferred branch of the dry-run rule, stated explicitly. It needs Docker up
(`docker compose -f docker-compose.dev.yml up -d`) and a detached dev server on `:3000`, and it
drives live feeds, so it was not run at spec time: a listener was already on `[::1]:3000` and it
may belong to another worktree, which would point the gate at the wrong database. What was run is
`node --check scripts/gate-feeds-add.mjs`, exit **0**, and `node --check scripts/gate-opml.mjs`,
exit **0**. The gate run is an attended verification step and must exit **0** with the new
assertion named in its output.

### AC 8. The new gate assertion is mutation-proved

Reintroducing the false claim must make AC 7's named assertion fail, and nothing else in the suite
may be relied on to catch it.

**Oracle (attended walkthrough, in this order):**

1. Copy `src/lib/addFeedActions.ts` to the scratchpad first (a `git checkout` revert would take
   uncommitted work with it). That file, not `reader.tsx`, is where FR-1 puts the formatter, so it
   is the file the mutation has to touch.
2. Re-add the `reused` segment to the string `formatOpmlImportSummary` returns.
3. Run the AC 7 command. Record that it exits non-zero and that the failing line is the new
   toast-text assertion, named in the output.
4. Restore the file from the scratchpad copy and re-run AC 2 and AC 6 to confirm the tree is back.

The same mutation is applied to the AC 1 unit test in the same pass: with the segment restored,
`pnpm vitest run src/lib/addFeedActions.test.ts` must exit non-zero.

### AC 9. The server-side tally still measures what it always measured

The existing API-level OPML gate continues to pass, including its `created + reused === 3`
assertion at `scripts/gate-opml.mjs` (the assertion reading `three survivors subscribed`), which
is the end-to-end evidence that dropping the claim from the copy did not disturb the counts on the
`opml-imports` document.

**Oracle (command, deferred for the same environment reason as AC 7):**

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed ALLOW_LOOPBACK_FETCH=1 node scripts/gate-opml.mjs
```

Not run at spec time; `node --check scripts/gate-opml.mjs` exited **0**. The full run must exit
**0** and print `gate-opml: all assertions passed` during the attended verification.

### AC 10. The call-site comment FR-5 requires actually exists, inside the function it explains

FR-5 is a requirement, so it gets an oracle. The comment must sit INSIDE the client
`runOpmlImport` block in `src/app/_frontend/reader.tsx`, not somewhere else in a 3000-line file,
and it must contain the exact phrase `not a per-user subscription record`. The phrase is fixed by
this criterion so that the check has something to match; the rest of the comment's wording is the
implementer's.

**Oracle (command):**

```
awk '/const runOpmlImport = async \(opmlText/,/^  }$/' src/app/_frontend/reader.tsx | grep -q 'not a per-user subscription record'
```

Dry run on 2026-08-26: exit **1**, because no such comment exists yet. Must exit **0** after the
fix. The `awk` range was verified the same day against the current file: it captures 33 lines,
opening at `const runOpmlImport = async (opmlText: string, postLimit?: number) => {` and closing at
that function's own `  }`, so a comment pasted into `runAddFeed` or into any other function cannot
satisfy it.

### AC 11. The marker class is on EVERY state of the import toast, not just the one under test

FR-7 requires `IMPORT_TOAST_CLASS` on all four `toast` calls in the client `runOpmlImport`, and
without a check that rule is unenforced in exactly the way that hurts: a class present on the
success call alone leaves AC 7's sampling loop blind for the whole loading phase, so the
`states[0] === 'loading'` assertion fails for a reason no one would attribute to a missing
className. The count is the criterion. Four calls exist in that function today, verified on
2026-08-26 by listing them: `toast.error` on the refused enqueue, `toast.loading` opening the
progress toast, `toast.error` on the failed or timed-out poll, and `toast.success`. If a later
change adds or removes a `toast` call in this function, this criterion is expected to fail and be
re-derived rather than relaxed.

**Oracle (command), reusing AC 10's verified `awk` range:**

```
test "$(awk '/const runOpmlImport = async \(opmlText/,/^  }$/' src/app/_frontend/reader.tsx | grep -c 'IMPORT_TOAST_CLASS')" = 4
```

Dry run on 2026-08-26: exit **1**, the count being 0, because the constant does not exist yet. Must
exit **0** after the fix. The range confines the count to this function, so classes on
`runAddFeed`'s toasts cannot be counted toward it.

## Functional requirements

### Business logic

**FR-1. A pure summary formatter exists and owns the copy.**
`src/lib/addFeedActions.ts` exports `formatOpmlImportSummary`. It is the only place the
import-complete sentence is built.

```ts
export const formatOpmlImportSummary = (
  report: OpmlReport,
  opts?: { redrawFailed?: boolean },
): string
```

- Input: the `OpmlReport` that `pollOpmlImport` already returns from the same module
  (`{ created: number; reused: number; skipped: number }`), plus an optional flag for a failed
  redraw.
- Output: one plain string. It never returns `null`, never throws, and performs no input or output
  of its own (no fetch, no toast, no analytics).
- It is synchronous and referentially transparent, which is what makes AC 1 and AC 2 testable
  without a DOM, a server, or a browser.

**FR-2. The formatter reads only `skipped`.**
`reused` and `created` both stay on the `OpmlReport` type, because `pollOpmlImport` still returns
them and the type describes the document. The formatter reads neither. It does not destructure
them, does not branch on them, and produces no segment derived from either, at any value. A report
of `{ created: 40, reused: 150, skipped: 0 }` yields the same sentence as
`{ created: 0, reused: 0, skipped: 0 }`. Both exclusions have the same root. `reused` over-reports:
it counts feeds whose shared document already existed, which the old copy called "already
subscribed". `created` under-reports in the mirror-image way: it counts only the rows that MINTED a
shared feed document, so a user whose first-ever subscriptions all landed on documents other users
had already created reads "0 added" while the feeds appear in the sidebar. Neither number describes
this user's subscriptions, so per Nick's decision of 2026-08-26 neither reaches the copy, and the
sentence mirrors RVBD-79's unconditional `Feed added.`.

**FR-3. Frame and segment rules.**
The formatter returns a fixed completion sentence, optionally extended:

- The base sentence is `Import complete.` and it is never absent.
- When `skipped` is truthy, and only then, the base sentence is replaced by
  `Import complete: ${skipped} skipped.`. There is exactly one segment, so no comma joining and no
  segment list is required, and none is introduced.
- No segment is ever derived from `created` or from `reused`.
- When `opts.redrawFailed` is true, and only then, the string ` Refresh to see them.` is appended
  after the trailing period, with one leading space.

**FR-4. The four copy variants (the exact strings AC 2 pins; the two tables must match).**

| report | redrawFailed | output |
| --- | --- | --- |
| `{ created: 3, reused: 0, skipped: 0 }` | false | `Import complete.` |
| `{ created: 2, reused: 0, skipped: 1 }` | false | `Import complete: 1 skipped.` |
| `{ created: 0, reused: 5, skipped: 0 }` | false | `Import complete.` |
| `{ created: 2, reused: 5, skipped: 1 }` | true | `Import complete: 1 skipped. Refresh to see them.` |

**FR-5. The rule is written down at the call site, in the form RVBD-79 used.**
`runOpmlImport` in `src/app/_frontend/reader.tsx` carries a comment stating that `reused` reports
whether the shared `feeds` document already existed and is `not a per-user subscription record`,
and that a per-user signal would need new plumbing through the `opml-imports` job and document. It
points at the equivalent comment on `runAddFeed` so the two paths state one rule rather than two.
The quoted phrase is verbatim and load-bearing: AC 10 greps for it inside this function's own
block. This is a requirement, not a courtesy: the claim already returned once after being fixed in
the neighbouring path.

### UI

**FR-6. The toast is the only user-facing surface that changes, and only in its copy and its class.**
The success branch of `runOpmlImport` in `src/app/_frontend/reader.tsx` calls
`toast.success(formatOpmlImportSummary(done.report, { redrawFailed }), { id: toastId, className: IMPORT_TOAST_CLASS })`. The
client function no longer destructures `created`, `reused` or `skipped`, no longer builds a `parts`
array, no longer builds a `tail` string, and no longer contains the string `already subscribed`. It
passes `done.report` through whole, so the copy has exactly one author.

**FR-7. Every other property of the import toast is unchanged.**

- It still settles the same `toastId` returned by the earlier
  `toast.loading('Importing feeds… you can keep reading.')`, so the progress toast is replaced
  rather than stacked.
- The loading copy, the error copy (`Import failed.` and the server reason path), the `onTick`
  sidebar refresh, and the `Promise.allSettled` redraw split are untouched.
- No new `data-testid` is introduced. The one addition is the marker class AC 7 decides on:
  `IMPORT_TOAST_CLASS` (value `riverbed-import-toast`), exported from
  `src/components/ui/sonner.tsx` alongside `ADD_TOAST_CLASS`, and passed as `className` on EVERY
  state of the import toast: the `toast.loading` that opens it, the `toast.success` of FR-6, and
  both `toast.error` calls (the failed enqueue and the failed or timed-out poll). The all-states
  rule is transcribed from the RVBD-79 note on `runAddFeed`: a class dropped on one settle state
  loses the marker part way through a measurement, which is exactly what AC 7's sampling loop
  measures across.
- The class carries no styling. It exists to be selected, like `ADD_TOAST_CLASS`, and no rule in
  the stylesheet targets it.

**FR-8. Copy style.**
The strings in FR-4 are the deliverable copy. They contain no em dash, no ellipsis character
beyond the existing loading string, and make no claim about the user's subscription history and no
count of feeds added.

### Data

**None.** This fix changes no schema and no persisted field. `src/collections/OpmlImports.ts`
keeps its `reused` number field and its `defaultColumns` entry, and `src/lib/opml.ts` keeps
writing `created`, `reused` and `skipped` from the row report exactly as it does today. Both files
must be byte-identical to `main` at the end of the work, which AC 4 checks. The `reused` count
remains correct for what it measures, which is shared-document reuse across the batch, and the
operator keeps reading it in the admin view.

### API

**None.** No route, request shape or response shape changes. `POST /app-feeds/import-opml` and the
`GET /api/opml-imports/:id` poll both keep their current contracts, and `pollOpmlImport` keeps
returning `{ ok, report: { created, reused, skipped } }` including `reused`. The fix is entirely
downstream of the transport: it changes how one already-fetched number is rendered, and
specifically by no longer rendering it.

### Security

**None.** The change removes a rendered value; it adds no input handling, no new query, no new
user-scoped read or write, and no access-control surface. The existing `overrideAccess: false`
plus `req` threading in `src/lib/opml.ts` is untouched.

### Performance

**None.** The formatter runs once per completed import, on a report already in memory, and
replaces an inline array build with an equivalent one. There is no new network call, no new poll
and no new render path.

### Integration

**Test integration only, and it is required.** `scripts/gate-feeds-add.mjs` is changed in its
existing OPML section. **AC 7 is the sole authority on what changes there**, per the In scope
section; the three items below summarize what AC 7 currently specifies and carry no independent
authority. If this summary and AC 7 ever disagree, AC 7 is right and this list is stale.

1. **The fixture changes.** The section's OPML document names `https://daringfireball.net` in place
   of `https://xkcd.com/atom.xml`. This is what puts the run into the scenario where the two
   meanings of `reused` come apart: `p1` added daringfireball earlier in the same run and `p2`
   never subscribed to it, so the shared feed document exists while `p2` has no prior subscription,
   and the report carries `reused > 0` on `p2`'s first-ever subscription. The old fixture had `p2`
   already subscribed, which is the true-claim case and proves nothing about this bug.
2. **That section's comment changes with it.** It currently explains the xkcd choice as fetching no
   new live domain. It is updated to name daringfireball and to state the same property, which
   still holds because `p1` fetched that domain earlier in the run.
3. **The post-click checks become one loop.** AC 7's early sampling loop replaces the section's
   `waitForFunction` and its two follow-up assertions, which it subsumes: the same stream of
   samples now serves the dialog-close assertion, the progress-toast assertion (strengthened from
   "a toast exists" to "the first toast state seen was `loading`") and the new both-directions
   assertion on the settled text.

The folder-mapping assertion the section already carries is feed-agnostic and stays as it is. That
gate is the only script in the repository that drives OPML import through the dialog, so it is the
only place the rendered string is observable. `scripts/gate-opml.mjs` stays as it is: it is API and Mongo only, it never renders
the reader, and its `created + reused === 3` assertion is the evidence that the tally itself was
not disturbed.

## Open questions

None open. review-spec round 1 (2026-08-26) raised 6 blocking findings; all six are resolved in
this revision, and the one that needed a design decision was decided by Nick the same day.

1. **B1 (resolved).** The fix left a false claim in place: `created` counts new
   shared-feed-document creation, not this user's subscriptions, so a user whose first-ever
   subscriptions all land in `reused` saw "Import complete: 0 added." even though 5 feeds appeared
   in their sidebar. It fails in the mirror-image way to `reused`, and it contradicted user story
   2. **Decision (Nick, 2026-08-26): drop the count entirely**, mirroring RVBD-79's unconditional
   `Feed added.` with no number. *Applied: the toast reports only a skipped count when a row was
   skipped, and the plain sentence `Import complete.` otherwise. FR-2, FR-3, FR-4, FR-6, FR-8, AC
   1 and AC 2 rewritten; user story 3 restated in round 1 and user story 2 in round 2 (see
   B1-residual below), so neither asks for the added count; the In scope section records the
   decision.*
2. **B2 (resolved).** AC 6's "at least 74 files" was unsatisfiable: both new tests land in the
   existing `addFeedActions.test.ts`. *Applied: AC 6 now requires exactly `Test Files 72 passed
   (72)` and at least 1099 tests, and says a higher file count is itself a failure.*
3. **B3 (resolved).** AC 7's required scenario could not come from the existing OPML section,
   whose fixture has `p2` already subscribed to xkcd, which is the true-claim case. *Applied: AC 7
   now states the fixture change as part of the criterion. The OPML `xmlUrl` becomes
   `https://daringfireball.net`, which `p1` added earlier in the same run and `p2` never
   subscribed to, so no third browser context is needed and no new live domain is fetched.*
4. **B4 (resolved).** AC 8's mutation walkthrough protected `reader.tsx`, but FR-1 puts the
   formatter in `addFeedActions.ts`. *Applied: the walkthrough copies, mutates and restores
   `src/lib/addFeedActions.ts`, and step 4 re-runs AC 2 and AC 6 rather than AC 3.*
5. **B5 (resolved).** FR-5's required call-site comment had no verifying criterion. *Applied: AC
   10 greps for the verbatim phrase `not a per-user subscription record` inside the client
   `runOpmlImport` block, extracted by `awk` so a comment in another function cannot satisfy it.
   FR-5 now quotes the same phrase and marks it load-bearing. Dry run recorded: exit 1 today.*
6. **B6 (resolved).** AC 2 and FR-4 disagreed on the `{2,5,1}` row. *Applied: B1's redesign
   replaced both tables with the same four rows, and each table now points at the other as the one
   it must match.*

Also flagged, advisory, logged in `docs/review-findings.md`: the document violates its own
no-em-dash constraint (7 em dashes, 6 in the Approval log); AC 3's regex guard is evadable; AC 7
has no positive "toast was found" assertion; AC 4 names a nonexistent "RVBD-89 branch"; empty/all-
skipped copy variants are unpinned; AC 8 doesn't verify the rest of the suite would have missed the
mutation; "line 32" is a citation that will rot.

review-spec round 2 (2026-08-26) raised 3 blocking findings; all three are resolved in this
revision.

7. **B1-residual (resolved).** Round 1's fix restated the wrong story. The contradiction was in
   user story 2, which asked for a first-ever subscription to be "counted as added", and that
   story was still verbatim while story 3 had been restated instead. *Applied: user story 2 now
   asks for the import to finish by saying it finished, with the sidebar as the record of what the
   user subscribes to, so no toast count can disagree with the feeds in front of them. Story 3
   keeps round 1's restatement; the two now say compatible things.*
8. **B3-residual (resolved).** AC 7 required a fixture edit that neither the In scope section nor
   the Integration requirement authorized; both still described the work as a new assertion only.
   *Applied: the In scope bullet now names all three gate changes (assertion, fixture `xmlUrl`,
   section comment), and the Integration requirement enumerates the same three with the reason for
   each.*
9. **AC 7 timing and selection (resolved).** The assertion had nowhere to run: the import toast
   honours the 3000ms house default, while the section's folder-mapping poll can run 90 seconds
   after the import click, so an assertion appended after that poll would read a dismissed
   element. Selection was also unspecified, and the file's header forbids positional selection.
   *Applied: AC 7 now decides both. The text capture is an early sampling loop started immediately
   after the import click and before the folder-mapping poll, at the 50ms interval `addViaDialog`
   already uses, recording text at the first `success` or `error` sample; the bound that draft set
   was corrected in round 3, see C1 below. The
   toast gets its own marker class, `IMPORT_TOAST_CLASS`, on all of its states, and AC 7 records
   why selection by position and selection by copy were both rejected. FR-6, FR-7 and the In scope
   section carry the class; the class is authorized work, not an escape hatch.*

review-spec round 3 (2026-08-26) raised 3 blocking findings, all inside round 2's new AC 7
mechanism; all three are resolved in this revision.

10. **C1 (resolved).** AC 7's 60000ms settle deadline was a third of the client's real bound:
    `pollOpmlImport` defaults to 90 tries at 2000ms with no override at the call site, so the
    client runs 180000ms before it settles to a timeout, and each lap also runs `onTick`. The
    deadline would have expired first and blamed the gate for a slow import. *Applied: the deadline
    is 200000ms, with the arithmetic stated and with the rule it follows, that the ceiling must
    outlast every bound the client can hit, which is the same rule `addViaDialog`'s 150000ms
    ceiling states for the add path.*
11. **C2 (resolved).** The capture loop's placement broke the two assertions already sitting
    between the import click and the folder-mapping poll: the dialog-close check would have run
    tens of seconds late and passed trivially, and the progress-toast check would have raced the
    3000ms auto-dismiss. Round 2 cited `addViaDialog`'s interval but not its structure. *Applied:
    AC 7 now requires ONE `page.evaluate` per sample returning dialog visibility and toast state
    together, and all three assertions (dialog-close, first-state-is-loading, settled text) read
    that one loop's result. The loop subsumes the section's `waitForFunction` and its two follow-up
    checks rather than sitting before them; the Integration requirement records the same.*
12. **C3 (resolved).** FR-7's all-states marker-class rule had no verifying criterion, the same
    shape as round 1's B5. *Applied: AC 11 counts `IMPORT_TOAST_CLASS` inside AC 10's verified
    `awk` range and requires exactly 4, one per `toast` call in the function. Dry run recorded:
    exit 1 today, count 0.*

review-spec round 4 (2026-08-26) raised 1 blocking finding, the third occurrence of one root
mechanism (round 1's B3, round 2's B3-residual, now this): AC 7 accretes new mandated gate work
each round, and the In scope enumeration lags behind it by one round every time.

13. **D1 (resolved).** In scope still authorized only three kinds of gate work (assertion, fixture,
    comment), but AC 7 now mandates a fourth: the sampling loop must SUBSUME the section's existing
    `waitForFunction` and its two follow-up assertions, not sit alongside them. **Structural fix,
    not another patch:** stop enumerating gate work in In scope. *Applied: the In scope bullet is
    now a pointer. It authorizes "every change AC 7 specifies, and no other" and names AC 7 the
    sole authority on that file, with the three-round history recorded in the bullet itself so the
    next editor knows why it must not become a list again. The Integration requirement keeps its
    three-item summary but is demoted in the same move: it now states that it carries no
    independent authority and that AC 7 wins any disagreement. The marker-class bullet, which
    still said "loading, success and error states", was corrected in the same pass to "every
    `toast` call", the wording AC 11 counts.*

## Approval log

- 2026-08-26 — user stories — approved
- 2026-08-26 — acceptance criteria — approved
- 2026-08-26 — functional requirements — approved

## Review log

- 2026-08-26 — changes requested — 6 blocking / 7 advisory
- 2026-08-26 — changes requested (round 2) — 3 blocking / 6 advisory
- 2026-08-26 — changes requested (round 3) — 3 blocking / 2 advisory
- 2026-08-26 — changes requested (round 4) — 1 blocking / 4 advisory
- 2026-08-26 — approved (round 5) — 0 blocking / 2 advisory
