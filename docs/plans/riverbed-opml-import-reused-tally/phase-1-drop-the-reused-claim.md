---
title: "OPML import reused tally, phase 1: drop the reused claim"
status: approved
spec: docs/specs/opml-import-reused-tally.md
phase: 1
jira: RVBD-95
created: 2026-08-26
updated: 2026-08-26
---

# Phase 1: drop the reused claim

The OPML import-complete toast says "N already subscribed" whenever the import report carries a
nonzero `reused`. That claim is false for the ordinary case, because `reused` reports whether the
SHARED `feeds` document already existed, not whether this user had subscribed before. RVBD-79
already fixed the identical defect on the single-feed add path (`runAddFeed` in
`src/app/_frontend/reader.tsx`); this phase applies the same contained fix to the bulk path.

The whole change is one new pure function, two unit tests in an existing test file, one exported
constant, one rewritten call-site block, and one rewritten section of one gate script. It is a
single phase because no half of it ships on its own: the gate assertion cannot exist before the
marker class and the copy change exist, and AC 8's mutation proof needs the unit test and the gate
assertion present in the same tree.

## AC ledger

| Spec AC | This phase |
|---|---|
| AC 1, no "already subscribed" text at any `reused` value | closes |
| AC 2, the four exact copy variants | closes |
| AC 3, `reader.tsx` reads `reused` in no executable line | closes |
| AC 4, `opml.ts` and `OpmlImports.ts` byte-identical to `main` | closes |
| AC 5, the operator keeps `reused` in the admin view | closes |
| AC 6, the repository stays green | closes |
| AC 7, browser proof through the real dialog | closes |
| AC 8, the new gate assertion is mutation-proved | closes |
| AC 9, the server-side tally still measures what it measured | closes |
| AC 10, FR-5's comment exists inside `runOpmlImport` | closes |
| AC 11, the marker class is on every state of the import toast | closes |

This is the only phase. It leaves none open.

## Baseline correction, read before running AC 6

AC 6 in the spec pins `pnpm test` at `Test Files 72 passed (72)` and `Tests 1097 passed (1097)`,
recorded during the spec dry run on 2026-08-26. That branch state has moved. Re-measured on
`RVBD-4-feeds-and-polling` at plan-authoring time, the same day:

```
Test Files  75 passed (75)
     Tests  1113 passed (1113)
```

`pnpm test` exit 0 and `pnpm typecheck` exit 0 at that same measurement. The literal `72` is now
unsatisfiable and would fail for a reason that has nothing to do with this fix.

**The RULE AC 6 states is preserved exactly, and it is the rule that gets enforced, not the two
numbers.** AC 6's own reasoning is that both new tests land in the existing
`src/lib/addFeedActions.test.ts`, so the FILE count must not rise, and a higher file count means a
test file was created that the spec did not ask for. Restated against the measured baseline:

- `Test Files` must read exactly `75 passed (75)`, unchanged from the baseline.
- `Tests` must read at least `1115`, the baseline plus the two tests AC 1 and AC 2 require.

Step 1 re-measures the baseline as its first action rather than trusting the numbers above. If a
merge from `main` lands mid-phase, re-derive both numbers from a fresh pre-change measurement and
record the new pair in the execution log. The invariant is "file count unchanged, test count up by
at least two", never a literal.

`src/lib/addFeedActions.test.ts` alone reads `Test Files 1 passed (1)` and `Tests 13 passed (13)`
at the same measurement, so that file ends the phase at 15 tests.

## Steps

Each step ends in one verifiable output that gates the next. The steps are strictly sequential:
step 3 needs the formatter from step 1 and the constant from step 2, and step 5 needs the rendered
class and copy from step 3. No step fans out.

**A note on reading exit codes, which several gates below depend on.** This repository has been
bitten by a harness that reported PASS while a gate failed. In zsh, a pipe or an `if` wrapper
resets `$pipestatus`, so run each command below on its own line and read `$?` on the next line.
Do not wrap a verification command in `if` or in `&&` with an echo.

### Step 1: the formatter and its two unit tests

**Record the baseline first.** Run `pnpm test` before writing anything and note the `Test Files`
and `Tests` lines in the execution log. Everything step 4 asserts is relative to this pair.

Add to `src/lib/addFeedActions.ts`, beside the `OpmlReport` type it already exports:

```ts
export const formatOpmlImportSummary = (
  report: OpmlReport,
  opts?: { redrawFailed?: boolean },
): string
```

Per FR-1, FR-2 and FR-3 it is synchronous, referentially transparent, never returns `null`, never
throws, and performs no input or output. It reads `report.skipped` and `opts.redrawFailed` and
nothing else. It must not destructure `created` or `reused`, must not branch on either, and must
produce no segment derived from either at any value. Both fields stay on the `OpmlReport` type,
because `pollOpmlImport` still returns them and the type describes the document.

The frame and segment rules, verbatim from FR-3:

- The base sentence is `Import complete.` and it is never absent.
- When `skipped` is truthy, and only then, the base sentence is replaced by
  `Import complete: ${skipped} skipped.`. There is exactly one segment, so introduce no comma
  joining and no segment list.
- When `opts.redrawFailed` is true, and only then, append ` Refresh to see them.` after the
  trailing period, with one leading space.

Add two tests to the EXISTING `src/lib/addFeedActions.test.ts`, in a new
`describe('formatOpmlImportSummary', ...)` block alongside the file's existing `serverReason`,
`addFeed` and `pollFeedAdd` blocks. Do not create a new test file; AC 6 fails if the file count
rises.

The two test names are load-bearing, because AC 1 and AC 2 grep the verbose reporter for them.
Use them character for character:

1. `never claims the importing user was already subscribed, at any reused count`
2. `reports only the skipped rows, never a count of feeds added, and appends the redraw caveat only when the redraw failed`

Test 1 asserts across a spread of `reused` values (for example 1, 5 and 150, with `created` and
`skipped` both zero) that the returned string equals `Import complete.` exactly. Exact equality is
what proves both halves of AC 1 at once: no "already subscribed" text can be present, and no
`reused` count can have reached the copy. Add an explicit
`expect(out).not.toMatch(/already subscribed/i)` as well, so a future weakening of the equality
assertion still leaves the named claim covered.

Test 2 asserts the FR-4 table character for character, all four rows:

| report | redrawFailed | output |
|---|---|---|
| `{ created: 3, reused: 0, skipped: 0 }` | false | `Import complete.` |
| `{ created: 2, reused: 0, skipped: 1 }` | false | `Import complete: 1 skipped.` |
| `{ created: 0, reused: 5, skipped: 0 }` | false | `Import complete.` |
| `{ created: 2, reused: 5, skipped: 1 }` | true | `Import complete: 1 skipped. Refresh to see them.` |

Rows 1 and 3 are the same string from different `created` and `reused` values, which is the point
of the pair. These exact-string assertions are also what enforce the no-em-dash rule on this copy;
the spec deliberately specifies no separate em-dash command, because the naive `git diff` form
fails today on an unrelated pre-existing comment.

**Verification.** Two commands, each read on its own line.

```
pnpm vitest run src/lib/addFeedActions.test.ts --reporter=verbose 2>&1 | grep -q '✓ .*never claims the importing user was already subscribed'
```

```
pnpm vitest run src/lib/addFeedActions.test.ts --reporter=verbose 2>&1 | grep -q '✓ .*reports only the skipped rows, never a count of feeds added'
```

Both exit **0**. Both exit 1 today, because neither test exists.

**Do NOT substitute the `-t` name-filter form.** The spec recorded it as a vacuous pass: run
against a name that does not exist, `pnpm vitest run src/lib/addFeedActions.test.ts -t '<name>'`
reported `Test Files 1 skipped (1) / Tests 13 skipped (13)` and exited **0**. A name filter that
matches nothing exits 0 in vitest 4.1.10. The verbose reporter line is present only when the named
test actually ran and passed, which is why the criterion is judged on it.

**Client or external dependency:** none.

**Files touched:** `src/lib/addFeedActions.ts`, `src/lib/addFeedActions.test.ts`

### Step 2: the import toast's marker class

Add to `src/components/ui/sonner.tsx`, immediately after the existing `ADD_TOAST_CLASS`
declaration and its comment block:

```ts
export const IMPORT_TOAST_CLASS = "riverbed-import-toast"
```

Give it a comment in the same shape as the two above it. It must record three things, because each
is a decision a later editor could undo without noticing:

- A class rather than a `data-` attribute, because that is the seam sonner actually has:
  `toast.className` is composed onto the `<li data-sonner-toast>` element, while arbitrary DOM
  attributes from a call site are not forwarded at all.
- The all-states rule: every `toast` call in the client `runOpmlImport` sets it, including both
  error states, because a class dropped on one settle state loses the marker part way through the
  measurement AC 7's sampling loop takes.
- It is purely a test seam. No styling hangs off it and nothing may start hanging layout off it.

Use double quotes, matching the file's existing style.

**Verification.** Three commands.

```
grep -q 'export const IMPORT_TOAST_CLASS = "riverbed-import-toast"' src/components/ui/sonner.tsx
```

Exit **0**.

```
test -z "$(grep -rn 'riverbed-import-toast' --include='*.css' src/)"
```

Exit **0**, proving the class carries no styling. The three stylesheets under `src/` are
`globals.css`, `payload-foundation.css` and `payload-overrides.css`; none names `riverbed-add-toast`
today, and none may name the import class either.

```
pnpm typecheck
```

Exit **0**.

**Client or external dependency:** none.

**Files touched:** `src/components/ui/sonner.tsx`

### Step 3: the call site

Four edits in `src/app/_frontend/reader.tsx`, all inside or feeding the CLIENT `runOpmlImport`.
Note that the repository contains a server-side `runOpmlImport` in `src/lib/opml.ts` as well; that
one is out of scope and AC 4 proves it untouched.

1. Add `IMPORT_TOAST_CLASS` to the existing sonner import, which currently reads
   `import { ADD_TOAST_CLASS, READ_TOAST_CLASS } from '@/components/ui/sonner'`.
2. Add `formatOpmlImportSummary` to the existing `addFeedActions` import, which currently reads
   `import { addFeed, findOrCreateFolder, importOpml, pollFeedAdd, pollOpmlImport } from '../../lib/addFeedActions'`.
   Keep the relative specifier the line already uses.
3. Replace the summary block. The client function today destructures `{ created, reused, skipped }`
   from `done.report`, builds a `parts` array seeded with `` `${created} added` ``, pushes
   `` `${reused} already subscribed` `` and `` `${skipped} skipped` ``, builds a `tail` string, and
   joins them. All of that goes. Per FR-6 the success branch becomes:

   ```ts
   toast.success(formatOpmlImportSummary(done.report, { redrawFailed }), {
     id: toastId,
     className: IMPORT_TOAST_CLASS,
   })
   ```

   `done.report` passes through whole, so the copy has exactly one author. The function must no
   longer destructure `created`, `reused` or `skipped`, must no longer build `parts` or `tail`, and
   must no longer contain the string `already subscribed`.
4. Add `className: IMPORT_TOAST_CLASS` to the other three `toast` calls in the function: the
   `toast.error` on the refused enqueue, the `toast.loading` that opens the progress toast, and the
   `toast.error` on the failed or timed-out poll. Four calls total, which is what AC 11 counts.

Everything else about the toast is unchanged, per FR-7. It still settles the same `toastId`. The
loading copy, the error copy, the `onTick` sidebar refresh and the `Promise.allSettled` redraw
split are untouched. No new `data-testid` is introduced.

Then add the FR-5 comment INSIDE the function block. It states that `reused` reports whether the
shared `feeds` document already existed and is `not a per-user subscription record`, and that a
per-user signal would need new plumbing through the `opml-imports` job and document. It points at
the equivalent comment on `runAddFeed`, so the two paths state one rule rather than two. Model the
wording on that comment, which opens `⚠ DO NOT BRANCH THIS COPY ON done.reused` and is the RVBD-79
precedent.

The phrase `not a per-user subscription record` is verbatim and load-bearing. AC 10 greps for it
inside this function's own block, so a comment pasted into `runAddFeed` or anywhere else in this
file cannot satisfy the criterion.

**Verification.** Four commands.

```
grep -qE '^[^/*]*\breused\b' src/app/_frontend/reader.tsx; test $? -eq 1
```

Exit **0**. This is AC 3. It exits 1 today, and the two lines the grep prints are exactly the bug:
the `const { created, reused, skipped } = done.report` destructure and the
`if (reused) parts.push(...)` branch. The character-class guard `^[^/*]*` is what lets the two
comments keep the word while no executable line may have it.

```
awk '/const runOpmlImport = async \(opmlText/,/^  }$/' src/app/_frontend/reader.tsx | grep -q 'not a per-user subscription record'
```

Exit **0**. This is AC 10. It exits 1 today. The `awk` range was verified at plan time on the
current file and captures 33 lines, opening at
`const runOpmlImport = async (opmlText: string, postLimit?: number) => {` and closing at that
function's own `  }`.

```
test "$(awk '/const runOpmlImport = async \(opmlText/,/^  }$/' src/app/_frontend/reader.tsx | grep -c 'IMPORT_TOAST_CLASS')" = 4
```

Exit **0**. This is AC 11. The count is 0 today. The same `awk` range confines the count to this
function, so classes on `runAddFeed`'s toasts cannot be counted toward it. If the edit changes the
number of `toast` calls in this function, AC 11 is expected to fail and be re-derived rather than
relaxed. The range holds exactly four `toast.` calls at plan time, which is the number the
criterion encodes.

```
pnpm typecheck
```

Exit **0**.

**Client or external dependency:** none.

**Files touched:** `src/app/_frontend/reader.tsx`

### Step 4: the data path is untouched and the suite is green

No code is written in this step. It proves the two properties that fail if anyone "fixes" the tally
at the source instead of the copy, and it proves the tree is green before the browser work starts.

**Verification.** Four commands.

```
test -z "$(git diff --name-only main...HEAD -- src/lib/opml.ts src/collections/OpmlImports.ts)"
```

Exit **0**. This is AC 4. It exits 0 today, and it must still exit 0 at the end of the work. The
server-side aggregation of `created`, `reused` and `skipped` from the row report is correct for
what it measures and stays byte-identical to `main`.

```
grep -q "defaultColumns:.*'reused'" src/collections/OpmlImports.ts && grep -q "name: 'reused'" src/collections/OpmlImports.ts
```

Exit **0**. This is AC 5. It exits 0 today. AC 4 proves the file did not change; this states the
property positively, so a later move of the field is still caught. The operator keeps the true
measurement of shared feed-document reuse for capacity and dedupe questions.

```
pnpm test
```

Exit **0**, `Test Files` reading exactly the step 1 baseline file count (75 at plan time), and
`Tests` reading at least the step 1 baseline test count plus 2 (1115 at plan time). This is AC 6,
enforced against the measured baseline per the baseline-correction section above. A file count
above the baseline means a test file was created that the spec did not ask for, and is itself a
failure.

```
pnpm typecheck
```

Exit **0** with no diagnostics.

**Client or external dependency:** none.

**Files touched:** none

### Step 5: the OPML section of the browser gate

Rewrite the existing OPML section of `scripts/gate-feeds-add.mjs`. **AC 7 is the sole authority on
what changes in this file.** Make every change it specifies and no other. The spec's In scope
bullet is deliberately a pointer rather than a list, because three review rounds running found the
same defect: an enumeration that had fallen behind AC 7. Do not treat the Integration requirement's
three-item summary as authority; it says so itself.

The section to rewrite begins at the `const OPML = ...` fixture and ends before the folder-mapping
poll. Cite it by symbol when reporting, not by line number.

**5a. The fixture changes.** The OPML document's `xmlUrl` becomes `https://daringfireball.net` in
place of `https://xkcd.com/atom.xml`, and the `text` attribute changes with it. This is what puts
the run into the scenario where the two meanings of `reused` come apart. `p2` subscribed to xkcd
itself earlier in the same run, at the `secondSubscriberAdd` step, so the old fixture is the
TRUE-claim case and an assertion written over it proves nothing about the bug. `p1` added
daringfireball earlier in the run, via the existing
`await addViaDialog(p1, 'https://daringfireball.net')` call and its sidebar assertion, and `p2` has
never subscribed to it. The shared feed document therefore already exists while `p2` has no prior
subscription, so the import report carries `reused > 0` on `p2`'s first-ever subscription, which is
exactly the case the bug got wrong.

**5b. The section's comment changes with it.** It currently explains the xkcd choice as reusing a
feed already subscribed so that no new live domain is fetched. Update it to name daringfireball and
to state the same property, which still holds because `p1` fetched that domain earlier in the run.
State the new reason as well: `p2` has never subscribed to it, which is what makes the report carry
`reused > 0` on a first-ever subscription.

**5c. Transcribe the marker.** Add a module-level constant beside the existing
`const ADD_TOAST = '[data-sonner-toast].riverbed-add-toast'`, holding
`'[data-sonner-toast].riverbed-import-toast'`. Transcribe the literal value; do not import it from
`src/components/ui/sonner.tsx`. That is the rule the file's own header states for the add axis: a
gate that imports the value it checks cannot fail when that value changes.

The two rejected alternatives, recorded in AC 7 and worth a line in the new comment so nobody
re-derives them:

- Positional selection, `querySelector('[data-sonner-toast]')`, is forbidden by that same header.
  Sonner prepends, so the newest toast wins the selector, and this reader raises save, undo, read
  and refresh toasts of its own that can land inside the capture window.
- Selection by text, finding the toast whose text starts with "Import", makes the copy under test
  do the selecting. A regression that changed the copy would then present as "no toast found"
  rather than as the copy assertion failing, and the failure message would point at the wrong
  thing.

**5d. The post-click checks become one loop.** This is a requirement, not a convenience. Two
assertions currently run between the `[data-testid="opml-import"]` click and the folder-mapping
poll: a `waitForFunction` plus a count check that the dialog closed, and a `count >= 1` check that
a progress toast appeared. The new capture loop SUBSUMES all three; it does not sit alongside them.
Delete them.

The reason is that a blocking capture loop inserted before them would make the dialog check
trivially true, since it would run tens of seconds after the dialog closed, and would turn the
progress-toast check into a race it usually loses, since the toast auto-dismisses about 3000ms
after it settles.

The loop takes the shape `addViaDialog` already uses in this same file, and the shape is the point,
not just the interval. ONE `page.evaluate` per sample returns the dialog's visibility and the
import toast's `data-type` and `textContent` TOGETHER, so the facts cannot contend for evaluate
turns or be observed at different instants. Sampling starts immediately after the import click, at
50ms, the same interval `addViaDialog` uses. It records the text at the first sample where
`data-type` is `success` or `error`, and stops there.

The dialog's visibility test uses `getClientRects()`, NOT `offsetParent`, for the reason the
`addViaDialog` loop already records in its own comment: the dialog is `position: fixed`, whose
`offsetParent` is null while it is on screen, so an `offsetParent` test reports a wide-open dialog
as closed, which is a pass in the silent direction.

The loop records three things from that single stream of samples, and asserts on each:

- `closedAt`, the milliseconds from the click to the first sample with no dialog. Asserted against
  the section's existing 10000ms allowance, which stays as it is rather than being tightened. This
  is the tight assertion in this section.
- the ordered list of toast `data-type` values seen. Asserted to begin with `loading`, which is
  strictly stronger than the `count >= 1` check it replaces and is immune to the auto-dismiss race,
  because sampling starts at the click.
- the `textContent` at the first settled sample. Asserted in BOTH directions in one assertion, per
  AC 7 and matching the RVBD-79 precedent at this file's `secondSubscriberAdd` check: it matches
  `/import complete/i` AND does not match `/already subscribed/i`.

**The settle deadline is 200000ms, and the arithmetic is why.** `pollOpmlImport` in
`src/lib/addFeedActions.ts` defaults to `tries = 90` at `intervalMs = 2000`, and the call site in
the client `runOpmlImport` overrides neither, so the client itself runs 180000ms before it gives up
and raises its timeout error. Each lap also runs the caller's `onTick`, a full unread reload plus a
folder-list reload, so real laps exceed 2000ms and the true bound is longer still. A deadline below
that expires while the client is still working and reports a gate timeout for what is really a slow
or failing import, which is the wrong diagnosis at the wrong file. The ceiling must OUTLAST every
bound the client can hit, which is the same rule `addViaDialog`'s own 150000ms ceiling states for
the add path. 200000ms clears 180000ms with margin, so a client that times out settles its own
error toast INSIDE the window and the gate reads a real, attributable failure.

A loop that still reaches the deadline is a failure and is asserted as one. A capture that never
settled fails the positive `/import complete/i` clause, which is why that clause is not optional.

**5e. The folder-mapping poll runs after the capture returns, unchanged.** It is feed-agnostic (it
looks for a subscription whose folder is named `Imported`) and continues to apply. Do not touch its
45 tries at 2000ms.

**Verification.** Six commands. These are static; the live run is step 6. A static gate here is
what stops a broken script from being discovered only after Docker, a dev server and a live network
run have been spent on it.

```
node --check scripts/gate-feeds-add.mjs
```

Exit **0**.

```
grep -q 'xmlUrl="https://daringfireball.net"' scripts/gate-feeds-add.mjs
```

Exit **0**, proving 5a landed.

```
grep -q 'xmlUrl="https://xkcd.com/atom.xml"' scripts/gate-feeds-add.mjs; test $? -eq 1
```

Exit **0**, proving the old fixture is gone. xkcd still appears elsewhere in this file, at `p1`'s
own Atom add, which is correct and must stay.

```
grep -q 'riverbed-import-toast' scripts/gate-feeds-add.mjs
```

Exit **0**, proving 5c landed.

```
grep -q 'await p2.waitForFunction' scripts/gate-feeds-add.mjs; test $? -eq 1
```

Exit **0**, proving the subsumed `waitForFunction` is gone. At plan time this is the file's ONLY
executable `waitForFunction`; the two other occurrences of the word are prose inside comments,
which this grep does not match.

```
grep -q "locator('\[data-sonner-toast\]')" scripts/gate-feeds-add.mjs; test $? -eq 1
```

Exit **0**, proving the subsumed positional toast count is gone. At plan time this is the file's
only executable bare `[data-sonner-toast]` locator; the other occurrence is prose in the header
comment.

**Client or external dependency:** none for the static checks. The live run is step 6.

**Files touched:** `scripts/gate-feeds-add.mjs`

### Step 6: the attended browser proof

This step runs the two live gates. It is attended and needs the documented local environment, which
must be prepared first and proved, not assumed.

**Environment, in order.**

1. Docker up, for Mongo on `:27019` and Mailpit on `:1025` and `:8025`:
   `docker compose -f docker-compose.dev.yml up -d`.
2. A dev server on `:3000`, DETACHED from the session with `nohup ... &` followed by `disown`. A
   session-owned server is killed mid-suite and the gates then record mass false failures.

   ```
   MONGODB_URL=mongodb://127.0.0.1:27019/riverbed ALLOW_LOOPBACK_FETCH=1 \
     CRON_SECRET=<any> PORT=3000 pnpm dev
   ```

   `ALLOW_LOOPBACK_FETCH=1` is required because this gate's AC 4 failure case serves a fixture on
   loopback and the SSRF guard refuses it otherwise. The server binds IPv6-only, so `localhost`
   resolves to `::1` and `127.0.0.1:3000` refuses the connection.
3. **Prove the listener on `:3000` is this worktree's server before running anything.** Four
   worktrees in this repository each run a `vite dev`. Walk the parent chain of the listening PID;
   a listener on the right port may belong to another worktree, which would point the gate at the
   wrong database and produce a green run against the wrong app. Do not kill a dev server by
   pattern; `pkill -f "vite dev"` takes down three other sessions.

**Verification.** Two commands.

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed ALLOW_LOOPBACK_FETCH=1 node scripts/gate-feeds-add.mjs
```

Exit **0**, with the new both-directions toast assertion named in the output alongside the
`closedAt` and first-state-is-loading assertions. This is AC 7. It could not be run at spec time
and is the deferred branch of the dry-run rule; what was run then was `node --check`, exit 0.

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed ALLOW_LOOPBACK_FETCH=1 node scripts/gate-opml.mjs
```

Exit **0**, printing `gate-opml: all assertions passed`. This is AC 9. That gate is API and Mongo
only and never renders the reader, so it is untouched by this work; its `created + reused === 3`
assertion, the one reading `three survivors subscribed`, is the end-to-end evidence that dropping
the claim from the copy did not disturb the counts on the `opml-imports` document.

**If a gate fails once, repeat that ONE gate before spending another suite run.** A flaky gate here
is usually warm-server determinism: run 1 passing and the rest failing means setup order, not the
product.

**Client or external dependency:** Docker, a detached dev server, and live network to
`feeds.arstechnica.com`, `xkcd.com` and `daringfireball.net`. Nick must be present, since the
server is his to start in his own terminal.

**Files touched:** none

### Step 7: the mutation proof

Reintroducing the false claim must make AC 7's named assertion fail, and nothing else in the suite
may be relied on to catch it. Run the walkthrough in this order, which AC 8 fixes.

1. **Copy `src/lib/addFeedActions.ts` to the scratchpad FIRST.** Not `git checkout` to revert later:
   a `git checkout` revert would take the uncommitted work with it. That file, not `reader.tsx`, is
   where FR-1 puts the formatter, so it is the file the mutation has to touch.
2. Re-add the `reused` segment to the string `formatOpmlImportSummary` returns, reproducing the old
   `${reused} already subscribed` copy.
3. Run the AC 7 command from step 6. Record that it exits non-zero AND that the failing line is the
   new toast-text assertion, named in the output. A non-zero exit from some other assertion does
   not satisfy this step; the point is that this specific assertion is the one that catches it.
4. In the same pass, run `pnpm vitest run src/lib/addFeedActions.test.ts` against the mutated tree.
   It must exit non-zero, proving the AC 1 unit test also catches the mutation.
5. Restore the file from the scratchpad copy, then re-run AC 2 and AC 6 to confirm the tree is back:
   the AC 2 verbose-reporter grep exits 0, `pnpm test` exits 0 at the step 4 counts, and
   `pnpm typecheck` exits 0.

**Verification.** The step's output is the recorded evidence in the execution log: the AC 7 run's
non-zero exit with the named failing assertion quoted, the vitest run's non-zero exit, and the
three restore commands all exiting 0.

**Client or external dependency:** the same environment as step 6, still up. Run step 7 in the same
attended sitting as step 6 so the server does not have to be started twice.

**Files touched:** none on net. `src/lib/addFeedActions.ts` is mutated and restored inside the step,
and the tree must be byte-identical to its step 4 state when the step ends. Prove it with
`git diff --stat` showing the same files as after step 5 and no change inside `addFeedActions.ts`
beyond what step 1 added.

## Traceability

| Spec AC | Step whose gate proves it | The gate |
|---|---|---|
| AC 1 | Step 1 | verbose-reporter grep for `never claims the importing user was already subscribed`, exit 0 |
| AC 2 | Step 1 | verbose-reporter grep for `reports only the skipped rows, never a count of feeds added`, exit 0 |
| AC 3 | Step 3 | `grep -qE '^[^/*]*\breused\b' src/app/_frontend/reader.tsx; test $? -eq 1`, exit 0 |
| AC 4 | Step 4 | `test -z "$(git diff --name-only main...HEAD -- src/lib/opml.ts src/collections/OpmlImports.ts)"`, exit 0 |
| AC 5 | Step 4 | the two `OpmlImports.ts` greps, exit 0 |
| AC 6 | Step 4 | `pnpm test` at the baseline file count and baseline plus 2 tests, and `pnpm typecheck`, both exit 0 |
| AC 7 | Step 6, built in step 5 | `node scripts/gate-feeds-add.mjs` exit 0 with the both-directions assertion named in the output |
| AC 8 | Step 7 | the mutated tree fails the named AC 7 assertion and the unit test; the restored tree re-passes AC 2 and AC 6 |
| AC 9 | Step 6 | `node scripts/gate-opml.mjs` exit 0 printing `gate-opml: all assertions passed` |
| AC 10 | Step 3 | the `awk` range grep for `not a per-user subscription record`, exit 0 |
| AC 11 | Step 3 | the `awk` range count of `IMPORT_TOAST_CLASS` equals 4, exit 0 |

## Risks

| Risk | Fallback |
|---|---|
| A merge from `main` lands mid-phase and the recorded 75 / 1113 baseline goes stale, so AC 6's numeric check fails for an unrelated reason. | Re-derive both numbers from a fresh pre-change `pnpm test` and record the new pair in the execution log. The invariant is "file count unchanged, test count up by at least two", never a literal. |
| The listener on `:3000` belongs to another worktree, so step 6 runs green against the wrong app and the wrong database. | Walk the parent chain of the listening PID before running either gate, per step 6's environment item 3. If it is foreign, start this worktree's server on a free port and set `BASE_URL` to match. Never kill a dev server by pattern. |
| `daringfireball.net` is unreachable or slow during the attended run, so the import never settles inside the 200000ms window. | The deadline already outlasts the client's own 180000ms bound, so a client timeout settles its own error toast inside the window and the gate reports an attributable failure rather than a gate timeout. Re-run the single gate once. If it fails repeatedly, the import path is genuinely broken and that is a real finding, not a gate defect. |
| `p1`'s daringfireball add fails earlier in the run, so the shared feed document does not pre-exist and the OPML fixture's whole premise is false, making the new assertion pass vacuously. | The run already asserts `the Daring Fireball row is in the sidebar once its add resolves` before the OPML section, so that failure surfaces first and points at the right place. Do not proceed past a failing sidebar assertion. |
| Step 7's mutation is lost or over-reverted, taking uncommitted work with it. | AC 8 already mandates the scratchpad copy before the mutation, which is the whole reason for that ordering. Never revert the mutation with `git checkout`. |
| The marker class is added to the success call only, leaving the sampling loop blind for the loading phase, and the `states[0] === 'loading'` assertion then fails for a reason nobody attributes to a missing className. | AC 11's count of exactly 4 in step 3 catches this before any browser run happens. That is precisely why the criterion counts rather than merely checking presence. |

## Verification

The end-to-end checklist, run before calling the phase done. Every command from the repository
root, each read on its own line so `$?` is the command's own.

1. `pnpm vitest run src/lib/addFeedActions.test.ts --reporter=verbose 2>&1 | grep -q '✓ .*never claims the importing user was already subscribed'` exits 0. (AC 1)
2. `pnpm vitest run src/lib/addFeedActions.test.ts --reporter=verbose 2>&1 | grep -q '✓ .*reports only the skipped rows, never a count of feeds added'` exits 0. (AC 2)
3. `grep -qE '^[^/*]*\breused\b' src/app/_frontend/reader.tsx; test $? -eq 1` exits 0. (AC 3)
4. `test -z "$(git diff --name-only main...HEAD -- src/lib/opml.ts src/collections/OpmlImports.ts)"` exits 0. (AC 4)
5. `grep -q "defaultColumns:.*'reused'" src/collections/OpmlImports.ts && grep -q "name: 'reused'" src/collections/OpmlImports.ts` exits 0. (AC 5)
6. `pnpm test` exits 0, `Test Files` at the recorded baseline count, `Tests` at least baseline plus 2. (AC 6)
7. `pnpm typecheck` exits 0 with no diagnostics. (AC 6)
8. `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed ALLOW_LOOPBACK_FETCH=1 node scripts/gate-feeds-add.mjs` exits 0, with the both-directions toast assertion named in the output. (AC 7)
9. The AC 8 mutation walkthrough is complete and recorded: mutated tree fails the named gate assertion and the unit test, restored tree re-passes AC 2 and AC 6. (AC 8)
10. `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed ALLOW_LOOPBACK_FETCH=1 node scripts/gate-opml.mjs` exits 0 printing `gate-opml: all assertions passed`. (AC 9)
11. `awk '/const runOpmlImport = async \(opmlText/,/^  }$/' src/app/_frontend/reader.tsx | grep -q 'not a per-user subscription record'` exits 0. (AC 10)
12. `test "$(awk '/const runOpmlImport = async \(opmlText/,/^  }$/' src/app/_frontend/reader.tsx | grep -c 'IMPORT_TOAST_CLASS')" = 4` exits 0. (AC 11)
13. `git status --porcelain` shows changes confined to the five files this phase touches:
    `src/lib/addFeedActions.ts`, `src/lib/addFeedActions.test.ts`, `src/components/ui/sonner.tsx`,
    `src/app/_frontend/reader.tsx`, `scripts/gate-feeds-add.mjs`, plus this plan folder.

## Execution log

### Step 1: the formatter and its two unit tests — 2026-08-26

Pin: `model: "opus"`. Subagent id: `ad42817bf2cd661d4`.

Baseline re-measured first, per the phase's baseline-correction section: `pnpm test` at the start
of this step read `Test Files 75 passed (75)`, `Tests 1113 passed (1113)`, matching the plan's
recorded baseline exactly, so no re-derivation was needed.

Write scope check: `git status --porcelain` after the subagent returned showed only
`src/lib/addFeedActions.ts` and `src/lib/addFeedActions.test.ts` modified (the two untracked
`docs/` paths predate this step and are not part of it). Scope respected.

Verification, run by the session directly:

```
pnpm vitest run src/lib/addFeedActions.test.ts --reporter=verbose 2>&1 | grep -q '✓ .*never claims the importing user was already subscribed'
```
exit 0.

```
pnpm vitest run src/lib/addFeedActions.test.ts --reporter=verbose 2>&1 | grep -q '✓ .*reports only the skipped rows, never a count of feeds added'
```
exit 0.

`pnpm typecheck` exit 0, no diagnostics.

The subagent also ran its own negative control before returning: reintroduced
`${report.reused} already subscribed` into the base sentence and confirmed both new tests failed,
then restored via `Edit` (not `git checkout`) and reconfirmed both pass.

### Step 2: the import toast's marker class — 2026-08-26

Pin: `model: "opus"`. Subagent id: `a9d18d3d9e4a2c77e`.

Write scope check: `git status --porcelain` after the subagent returned showed only
`src/components/ui/sonner.tsx` modified. Scope respected.

Verification, run by the session directly:

```
grep -q 'export const IMPORT_TOAST_CLASS = "riverbed-import-toast"' src/components/ui/sonner.tsx
```
exit 0.

```
test -z "$(grep -rn 'riverbed-import-toast' --include='*.css' src/)"
```
exit 0 (no CSS targets the class).

`pnpm typecheck` exit 0, no diagnostics.

### Step 3: the call site — 2026-08-26

Pin: `model: "opus"`. Subagent id: `a77dc710bd33a82f5`.

Write scope check: `git status --porcelain` after the subagent returned showed only
`src/app/_frontend/reader.tsx` modified. Scope respected (the server-side `runOpmlImport` in
`src/lib/opml.ts` was not touched).

Verification, run by the session directly:

```
grep -qE '^[^/*]*\breused\b' src/app/_frontend/reader.tsx
```
exit 1 (this is AC 3's pass condition: no executable line contains the bare word).

```
awk '/const runOpmlImport = async \(opmlText/,/^  }$/' src/app/_frontend/reader.tsx | grep -q 'not a per-user subscription record'
```
exit 0 (AC 10).

```
test "$(awk '/const runOpmlImport = async \(opmlText/,/^  }$/' src/app/_frontend/reader.tsx | grep -c 'IMPORT_TOAST_CLASS')" = 4
```
exit 0 (AC 11).

`pnpm typecheck` exit 0, no diagnostics.

### Step 4: the data path is untouched and the suite is green — 2026-08-26

No code touched (declared `Files touched: none`); run directly by the session, no subagent spawn.

```
test -z "$(git diff --name-only main...HEAD -- src/lib/opml.ts src/collections/OpmlImports.ts)"
```
exit 0 (AC 4). `src/lib/opml.ts` and `src/collections/OpmlImports.ts` are byte-identical to `main`.

```
grep -q "defaultColumns:.*'reused'" src/collections/OpmlImports.ts && grep -q "name: 'reused'" src/collections/OpmlImports.ts
```
exit 0 (AC 5).

`pnpm test`: `Test Files 75 passed (75)`, `Tests 1115 passed (1115)`, exit 0 (AC 6). File count
unchanged from the step 1 baseline (75); test count up by exactly 2 (1113 to 1115), which is the
rule AC 6 states, satisfied at least at the plan's minimum of baseline plus 2.

`pnpm typecheck` exit 0, no diagnostics.

### Step 5: the OPML section of the browser gate — 2026-08-26

Pin: `model: "opus"`. Subagent id: `a64daeaacb4a6532f`.

Write scope check: `git status --porcelain` after the subagent returned showed only
`scripts/gate-feeds-add.mjs` modified. Scope respected.

Verification, run by the session directly (all static, matching the six commands the plan specifies):

```
node --check scripts/gate-feeds-add.mjs
```
exit 0.

```
grep -q 'xmlUrl="https://daringfireball.net"' scripts/gate-feeds-add.mjs
```
exit 0 (5a landed).

```
grep -q 'xmlUrl="https://xkcd.com/atom.xml"' scripts/gate-feeds-add.mjs
```
exit 1 (old fixture gone; xkcd still appears elsewhere at `p1`'s own Atom add, which is correct).

```
grep -q 'riverbed-import-toast' scripts/gate-feeds-add.mjs
```
exit 0 (5c landed).

```
grep -q 'await p2.waitForFunction' scripts/gate-feeds-add.mjs
```
exit 1 (subsumed `waitForFunction` gone).

```
grep -q "locator('\[data-sonner-toast\]')" scripts/gate-feeds-add.mjs
```
exit 1 (subsumed positional toast count gone).

The rewritten OPML section (lines 430 to 537) was read in full and matches AC 7's mechanism: one
`page.evaluate` sampling loop at 50ms reading dialog visibility and the `IMPORT_TOAST`-selected
toast's `data-type` and `textContent` together, a 200000ms deadline, and the three assertions
(`closedAt <= 10000`, `states[0] === 'loading'`, both-directions text match). The folder-mapping
poll after it is untouched. The live run is step 6.

### Step 6: the attended browser proof — 2026-08-26

Environment prepared per the phase's Environment section, adapted for two active worktrees.

- Docker: the shared `riverbed-mongo-1` container was already up on `:27019`, and
  `riverbed-mailpit-1` on `:1025`/`:8025` (host-level, confirmed with `docker ps`). Neither was
  started from this worktree; both were already reachable.
- Port `:3000` was already held by a listener whose parent chain was walked and traced to
  `~/Desktop/JavaScript/riverbed-rvbd-2`, a sibling worktree, per the risk table's own
  warning. This worktree's dev server was started on `:3001` instead (confirmed free by `lsof`
  before use).
- Dev server launched detached: `nohup env MONGODB_URL=mongodb://localhost:27019/riverbed-rvbd-4-lane-opml-tally ALLOW_LOOPBACK_FETCH=1 CRON_SECRET=devsecret123 PORT=3001 pnpm dev & disown`.
  **Deviation from the literal instruction to leave `MONGODB_URL` unset for the dev server:**
  `src/payload.config.ts` reads `process.env.MONGODB_URL` directly and falls back to the demo's
  Postgres adapter when it is unset (the documented CLAUDE.md gotcha); it does not call
  `scripts/lib/mongo-url.mjs` itself, only the gate scripts do. Leaving it unset hung the server on
  "Pulling schema from database..." against a nonexistent Postgres target. `MONGODB_URL` was set
  explicitly to the SAME isolated database name `mongoUrl()` derives for this worktree
  (`riverbed-rvbd-4-lane-opml-tally`), verified by invoking `mongoUrl()` directly before choosing
  the value, so the dev server and the gate scripts (run with `MONGODB_URL` left unset, letting
  them self-derive) target the identical isolated database. Confirmed by `lsof -a -p <pid> -d cwd`
  that the listening process's cwd is this worktree, and `curl` returned `200` on `/reader`.
- After the parent-chain check, the resulting dev server PIDs were `21659` (nohup/pnpm),
  `21684` (cross-env), `21690` (vite, the actual `:3001` listener).

**First live run of `gate-feeds-add.mjs` failed on one assertion unrelated to this phase:**
`FAIL: reader direct POST /api/feeds still 403 (201)`. Diagnosed, not patched: this worktree's
database was created brand new for this phase (per the isolation instruction), so the first-ever
user Payload's `assignRoleOnCreate` hook saw (`src/collections/Users/index.ts`) was `p1` inside the
gate itself, which the hook promotes to `role: 'admin'` when `users` is empty at create time
(`if (totalDocs === 0) data.role = 'admin'`). `Feeds.access.create` is `isAdmin`, so `p1` legitimately
had create access on a database with no pre-existing admin, which the shared `riverbed` database
always has from history. `scripts/gate-cold-arrival.mjs` bootstraps a fixed admin for exactly this
reason before creating its reader fixtures; `gate-feeds-add.mjs` does not, which is a latent gap in
that gate unrelated to AC 7 and outside this phase's authorized changes to that file (AC 7 is the
sole authority on what changes in it). Confirmed this is an environment artifact, not a regression:
by the time of the first run, the gate had already registered several users into this database
(`p1`, `p2`, the retry-fixture users), so a bare re-run (no code change, no reseed) found
`users` non-empty and `p1`'s new registration in the second run correctly resolved to `role: 'reader'`.

Re-run, exit 0:

```
BASE_URL=http://localhost:3001 ALLOW_LOOPBACK_FETCH=1 node scripts/gate-feeds-add.mjs
```
`gate-feeds-add: all assertions passed`, including (verbatim from the output):
`ok: OPML import closes the dialog immediately, the background import frees the UI (281ms)`,
`ok: a loading toast carries the background import while the job runs (loading -> success)`,
`ok: the OPML import summary reports a completed import and does NOT claim "already subscribed" for a first-ever subscription (settled, got: "Import complete.")`,
`ok: reader direct POST /api/feeds still 403 (403)` (the unrelated assertion, now passing on the
seeded database).

```
BASE_URL=http://localhost:3001 ALLOW_LOOPBACK_FETCH=1 node scripts/gate-opml.mjs
```
exit 0, `gate-opml: all assertions passed`, including
`ok: three survivors subscribed (created 1, reused 2)`, the AC 9 evidence that the server-side
tally is undisturbed.

### Step 7: the mutation proof — 2026-08-26

Run in the same attended sitting as step 6, same environment still up.

1. Copied `src/lib/addFeedActions.ts` to the scratchpad FIRST
   (`/private/tmp/.../scratchpad/addFeedActions.ts.pre-mutation`, md5 `1eacb0fb96e6d73fade3e8d9bf2bd1ae`),
   before any mutation, per AC 8's ordering.
2. Reintroduced the `reused` segment: `formatOpmlImportSummary` now appends
   `` ` ${reused} already subscribed.` `` when `reused` is truthy, reproducing the old claim.
3. Ran the AC 7 command:
   ```
   BASE_URL=http://localhost:3001 ALLOW_LOOPBACK_FETCH=1 node scripts/gate-feeds-add.mjs
   ```
   Exit 1. The only failing line, verbatim:
   `FAIL: the OPML import summary reports a completed import and does NOT claim "already subscribed" for a first-ever subscription (settled, got: "Import complete. 1 already subscribed.")`.
   Every other assertion in the file, including the unrelated `reader direct POST /api/feeds`
   check, still passed. This is the specific assertion AC 8 requires to be the one that catches it.
4. Ran `pnpm vitest run src/lib/addFeedActions.test.ts` against the mutated tree. Exit 1: both new
   tests failed (`never claims the importing user was already subscribed` expected
   `'Import complete.'`, got `'Import complete. 5 already subscribed.'`; the four-row table test
   failed on the same pattern).
5. Restored `src/lib/addFeedActions.ts` from the scratchpad copy (`cp`, not `git checkout`). md5
   after restore: `1eacb0fb96e6d73fade3e8d9bf2bd1ae`, identical to the pre-mutation copy.
   `git status --porcelain` and `git diff --stat` both empty, confirming no net change.
   Re-ran AC 2 (verbose-reporter grep) exit 0, `pnpm test` exit 0 at `Test Files 75 passed (75)` /
   `Tests 1115 passed (1115)`, `pnpm typecheck` exit 0.

## Review log

- 2026-08-26 — approved — 0 blocking / 3 advisory (round 1)
