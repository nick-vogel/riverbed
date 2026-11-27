---
title: 'Phase 1: Correct decodeEntities and every site that pins the old behavior'
status: approved
spec: docs/specs/decode-entities-corrections.md
phase: 1
jira: RVBD-92
created: 2026-08-26
updated: 2026-08-26
---

# Phase 1: Correct decodeEntities and every site that pins the old behavior

Two edits to `src/lib/textDecode.ts`, the four comment and assertion corrections those edits force,
and three mutation-tested regression tests. This is the only phase of the spec, so it closes all 17
acceptance criteria.

**A note on the suite totals asserted below.** The spec records a baseline of 72 files and 1097
tests and a required result of 72 and 1100. Those numbers were recorded before commit `e6687dc`
merged `origin/main`'s RVBD-5 work into this branch, which added three unrelated test files
(`src/lib/accountDelete.test.ts`, `src/lib/outboxAuth.test.ts`, `src/lib/tokenRevokeFlow.test.ts`,
16 tests between them). The live baseline is therefore **75 files and 1113 tests**, and the required
result after this change is **75 files and 1116 tests**. The invariant AC 15 defends is unchanged and
is what the gate actually checks: exactly three new tests, and no file-count movement. Nothing this
spec touches moved, verified per file in step 1.

## AC ledger

**Closed by this phase: all 17.**

| AC | Subject |
| --- | --- |
| AC 1 | Malformed numeric reference returned verbatim |
| AC 2 | Rejection happens in the outer regex, not in `parseInt` |
| AC 3 | No previously valid entity stops decoding, and none starts |
| AC 4 | Out-of-range guard untouched and still holds |
| AC 5 | `&nbsp;` decodes to U+00A0 |
| AC 6 | `nbsp` is the only `NAMED_ENTITIES` value that changes |
| AC 7 | U+00A0 still counts as blank to `String.prototype.trim()` |
| AC 8 | Three named regression tests added |
| AC 9 | All three mutation-tested before being trusted |
| AC 10 | `opml.test.ts` assertion flipped, folder-gate assertion added, comment corrected |
| AC 11 | `opmlExport.test.ts` assertion unchanged, comment corrected |
| AC 12 | `opmlExport.ts` doc comment corrected, both line citations become symbol citations |
| AC 13 | Repo-wide sweep finds no other dependent site |
| AC 14 | Historical `docs/plans/` records not rewritten |
| AC 15 | `pnpm test` green, count up by exactly three |
| AC 16 | `pnpm typecheck` exit 0 |
| AC 17 | `pnpm generate:types` not run |

**Remaining open for later phases: none.** This is the final phase.

## Steps

Each step ends in one verifiable output that gates the next. There is no client or external
dependency at any step; the spec's "Client / external dependencies" section states None, and nothing
here reaches the network, the database or a third party.

**Capture every exit code directly, never through a pipe or an `if` wrapper.** In zsh a pipe resets
`$pipestatus`, and a harness has already reported PASS on this repo while the underlying command
failed. Where a step's gate is an exit code, run the bare command and read `$?` on the next line.

### Step 1. Record the live pre-fix baseline

Nothing is edited. This step exists because three of this phase's gates are deltas (a test count that
rises by one, a test count that rises by two, a grep that must stop matching), and a delta with no
recorded starting point is not an oracle. It also re-measures the spec's own recorded numbers against
the tree as it stands after the `origin/main` merge, so a surprise is found now rather than at the
close-out sweep.

Verification, all run from the repo root on a clean worktree:

```
pnpm test
pnpm vitest run src/lib/textDecode.test.ts
pnpm vitest run src/lib/opml.test.ts
pnpm vitest run src/lib/opmlExport.test.ts
pnpm typecheck
grep -rin "plain U+0020" src
grep -rn "textDecode\.ts:[0-9]" src
grep -rn "nbsp" scripts/
```

Expected, measured on this tree on 2026-08-26 at `ee159e4`:

| Command | Expected |
| --- | --- |
| `pnpm test` | `Test Files 75 passed (75)`, `Tests 1113 passed (1113)`, exit 0 |
| `pnpm vitest run src/lib/textDecode.test.ts` | `Tests 11 passed (11)` |
| `pnpm vitest run src/lib/opml.test.ts` | `Tests 42 passed (42)` |
| `pnpm vitest run src/lib/opmlExport.test.ts` | `Tests 42 passed (42)` |
| `pnpm typecheck` | no output, exit 0 |
| `grep -rin "plain U+0020" src` | 3 matches, exit 0 |
| `grep -rn "textDecode\.ts:[0-9]" src` | 2 matches, exit 0 |
| `grep -rn "nbsp" scripts/` | no matches, exit 1 |

The three case-insensitive `plain U+0020` matches are `src/lib/opmlExport.ts`, `src/lib/opml.test.ts`
and `src/lib/opmlExport.test.ts`. A case-sensitive grep finds only 2, because `src/lib/opml.test.ts`
writes "PLAIN U+0020" in capitals, which is why AC 12 requires the `-i` flag. Record both counts.

**Gate:** the eight results above, written into the Execution log. Any deviation from the table is
explained before step 2 starts, not absorbed.

`Files touched: none`

### Step 2. Apply the two corrections to `src/lib/textDecode.ts`

Exactly two edits, and no change to the inner `parseInt` logic, the range guard, the signature, or the
falsy-input behavior:

1. The outer pattern in `decodeEntities` becomes `/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi`. The decimal and
   hexadecimal alternatives are separated, because a shared `[0-9a-f]+` class under the `/i` flag is
   what admits `a` into a decimal digit run.
2. `NAMED_ENTITIES.nbsp` becomes `'\u00A0'`. **Written as the escape, never as a pasted literal.**
   U+00A0 and U+0020 are visually identical in a diff, and that exact ambiguity is what let the defect
   survive a prior review round (FR-1.3). The required value is the six characters backslash, `u`,
   `0`, `0`, `A`, `0` between single quotes, not one pasted U+00A0 byte between single quotes.

   **No behavioral gate can tell those two apart, which is why step 2 carries a source-text grep.**
   Measured, not assumed:

   ```
   escaped = the escape form        codePointAt(0) -> 0xa0
   pasted  = a raw U+00A0 byte      codePointAt(0) -> 0xa0
   escaped === pasted               -> true
   ```

   They are the same JS value, so test 2, the step 8 mutation test and every other behavioral gate in
   this phase pass either way. Only the bytes in the file distinguish them.

The doc comment above `decodeEntities` already promises "Anything unrecognized or out of range is
returned verbatim", which is what these edits make true, so it needs no change.

Verification:

```
grep -n "s.replace(/&" src/lib/textDecode.ts
grep -in "u00a0" src/lib/textDecode.ts
node --input-type=module -e "import('./src/lib/textDecode.ts').then(m => {
  console.log(JSON.stringify(m.decodeEntities('&#12a;')));
  console.log(m.decodeEntities('&nbsp;').codePointAt(0).toString(16));
})"
```

Expected:

| Command | Expected |
| --- | --- |
| `grep -n "s.replace(/&" src/lib/textDecode.ts` | one line carrying two distinct `#` alternatives, `#x[0-9a-f]+` and `#[0-9]+`, exit 0 |
| `grep -in "u00a0" src/lib/textDecode.ts` | **exactly one** match, exit 0, and it is the `nbsp` entry in `NAMED_ENTITIES`, printing `nbsp: '\u00A0',` |
| the node probe | prints `"&#12a;"` then `a0` |

The first grep is AC 2's code-shape rubric, judged by reading that one line. The pre-fix values the
node probe replaces are `"\f"` and `20`.

**The second grep is what enforces FR-1.3's "written as an escape" requirement**, which nothing else
in this phase can reach. It matches the escape's source text, which a pasted U+00A0 byte does not
contain, so it fails exactly when the wrong form is used. Verified on this machine's BSD grep against
a simulated post-fix file, including the negative control:

```
escape form present  -> 1 match,  exit 0     (gate passes)
pasted literal       -> 0 matches, exit 1    (gate fails, which is the point)
current pre-fix file -> 0 matches, exit 1    (so the single match is genuinely new)
```

Use the case-insensitive form rather than an alternation such as `"u00A0\|u00a0"`. Both were verified
equivalent here, and `-i` carries no BRE portability question. More than one match means an escape was
added somewhere else in the module and is explained before step 3.

**Gate:** all three outputs above. AC 1 and AC 5 are proved here; AC 2 is proved by the first grep;
FR-1.3's source form is proved by the second.

`Files touched: src/lib/textDecode.ts`

### Step 3. Prove the change is verbatim-only and one-directional

Re-run the spec's two sweeps against the real module rather than against the inline copy the criteria
were written with. Both are read-only probes and neither edits anything.

Sweep A, the exhaustive numeric sweep: every 1 to 3 character numeric body over the alphabet
`0-9 a-f A-F x X`, 14,424 inputs, diffing the pre-fix behavior against the module as it now stands.
Sweep B, the named-table diff: all 16 entries in `NAMED_ENTITIES`, pre-fix against post-fix.

Verification: the sweep script reproduces all of these lines.

```
numeric bodies tested: 14424  behavior diffs: 3960
named entity diffs: [["&nbsp;","20","a0"]]
diffs where fix output is NOT the verbatim input: 0
diffs where fix decodes but cur did not (new decoding): 0
unchanged-and-still-decoded (preserved decodes): 2122
```

The three zero-or-invariant lines are the assertion: every diff returns the raw input, no input newly
decodes, and all 2,122 preserved decodes still decode identically. The named diff must contain
exactly one element, which is AC 6.

The sweep is a throwaway probe. Write it under the session scratchpad, not into the repo, so it cannot
reach the diff at commit time.

**Gate:** the five lines above. AC 3 and AC 6 are proved here.

`Files touched: none` (the probe lives in the scratchpad, outside the repo)

### Step 4. Capture the required intermediate failure in `src/lib/opml.test.ts`

The code is fixed and no test has been touched yet, so the repo now asserts both behaviors at once.
AC 10 requires that failure to be captured as evidence rather than skipped past: it is what proves the
assertion being flipped in step 6 was load-bearing and not decoration.

Verification:

```
pnpm vitest run src/lib/opml.test.ts
```

Expected: `Tests 41 passed | 1 failed (42)`, exit non-zero, with the failure inside
`it('decodes a whitespace-only label to real whitespace at the parser boundary')` and reporting a
mismatch on `expect(nbsp?.[0]?.folder).toBe(String.fromCharCode(0x20))`. Exactly one assertion fails.
More than one means something outside the spec's account moved, and that is explained before step 5.

The sibling assertion `expect(space?.[0]?.folder).toBe(' ')` for `text="&#32;"` must NOT be among the
failures. It is unaffected by both edits and stays unmodified for the rest of this phase.

**Gate:** the recorded failure output, pasted into the Execution log. This is required evidence for
AC 10.

`Files touched: none`

### Step 5. Add the two regression tests to `src/lib/textDecode.test.ts`

Both go inside the existing `describe('decodeEntities')` block, matching that file's conventions:
plain `it(...)` with `expect(...).toBe(...)`, and a leading comment where the reason is not
self-evident, as the existing out-of-range test already does. No em-dashes in the test names or the
comments.

Test 1, name exactly:

```
it('leaves a malformed numeric reference verbatim rather than truncating it')
```

Asserting at minimum:

- `expect(decodeEntities('&#12a;')).toBe('&#12a;')`
- `expect(decodeEntities('Costs &#12a; dollars')).toBe('Costs &#12a; dollars')`
- `expect(decodeEntities('a&#1x2;b')).toBe('a&#1x2;b')`
- and that the valid neighbours survive: `expect(decodeEntities('&#8217;')).toBe('’')`,
  `expect(decodeEntities('&#x2019;')).toBe('’')`, `expect(decodeEntities('&#X2019;')).toBe('’')`

Test 2, name exactly:

```
it('decodes &nbsp; to a real non-breaking space (U+00A0), not a plain space')
```

Asserting the code point rather than a pasted literal, because the two characters render identically
and a pasted literal is invisible in review:

- `expect(decodeEntities('&nbsp;').codePointAt(0)).toBe(0x00a0)`
- `expect(decodeEntities('ten&nbsp;dollars')).toBe('ten' + String.fromCharCode(0x00a0) + 'dollars')`

Verification:

```
pnpm vitest run src/lib/textDecode.test.ts
```

Expected: exit 0, `Tests 13 passed (13)`, up from the 11 recorded in step 1.

**Do not narrow this with `-t decodeEntities`.** That filter reports 7 rather than 6, because
`cleanExcerpt`'s `it('decodes entities like decodeEntities')` also matches the pattern, which makes it
a misleading oracle rather than a tighter one. The whole-file count is the gate.

**Gate:** 13 passing tests in that file. AC 8 tests 1 and 2 are proved here, and AC 4 is proved by
`it('does not throw on out-of-range numeric references; leaves them raw')` still passing unmodified
inside that 13.

`Files touched: src/lib/textDecode.test.ts`

### Step 6. Correct and extend `src/lib/opml.test.ts`

Three changes, all inside `describe('parseOpml — XML entity decoding')`, the block that begins with
the `parseWith` helper. **None of them may land in `describe('parseOpml — label and url capture')`.**
That block is characterization-only. The file's own header comment reserves entity assertions for the
block the decode change adds, and asserting entity behavior in a characterization block would mean
rewriting the file as part of the change it exists to guard.

1. **Flip the assertion** in `it('decodes a whitespace-only label to real whitespace at the parser
   boundary')`: `expect(nbsp?.[0]?.folder).toBe(String.fromCharCode(0x20))` becomes
   `expect(nbsp?.[0]?.folder).toBe(String.fromCharCode(0xa0))`.
2. **Add one assertion** directly below it: `expect(nbsp?.[0]?.folder?.trim()).toBeFalsy()`, with a
   comment naming `runOpmlImport`'s `const folderName = entry.folder?.trim()` as the gate it mirrors,
   so a later reader knows why a falsiness check sits in a parser test. This assertion holds both
   before and after the fix, which is exactly its value: it pins that the U+00A0 change does not start
   creating invisible folders. It adds no test, since it goes into an existing `it(...)`.
3. **Rewrite the five-line comment** above the flipped assertion. It currently says "NOT U+00A0.
   `textDecode.ts:12` maps `nbsp` to a PLAIN U+0020 space, which diverges from the HTML spec". The
   replacement states the corrected behavior and cites the symbol `NAMED_ENTITIES` in
   `src/lib/textDecode.ts` rather than the line number, which has already drifted once and would
   drift again with this very edit.

Then **add test 3** to the same block, name exactly:

```
it('leaves a malformed numeric reference in a feed url byte-identical at import')
```

Asserting:

- `parseOpml(doc('<outline type="rss" xmlUrl="https://example.com/a?x=&#12a;"/>'))?.[0]?.url` equals
  `'https://example.com/a?x=&#12a;'`, byte for byte
- and, as the negative control that stops the test passing by disabling the decode entirely, that an
  `xmlUrl` of `https://example.com/feed?a=1&amp;b=2` still yields `https://example.com/feed?a=1&b=2`

This test exists because AC 1 proves only the pure function, while the operator touches the
composition. FR-4.1 asserts that composition in prose, and prose is not an oracle.

Verification:

```
pnpm vitest run src/lib/opml.test.ts
```

Expected: exit 0, `Tests 43 passed (43)`, exactly one more than the 42 recorded in step 1.

**Gate:** 43 passing tests in that file. AC 8 test 3 and AC 10 are proved here.

`Files touched: src/lib/opml.test.ts`

### Step 7. Correct the two remaining comments and both line citations

Two comment-only edits. Neither changes an assertion or a behavior.

1. **`src/lib/opmlExport.test.ts`**, the three-line comment inside
   `it('treats a title that is blank only AFTER decoding as unset')`, which currently reads "&nbsp;
   decodes to a plain U+0020 in this codebase (textDecode.ts:12)". Corrected to say U+00A0 and to cite
   the symbol `NAMED_ENTITIES` in `src/lib/textDecode.ts` rather than the line. **Its assertion
   `expect(rows[0]?.title).toBe('https://a.example/f.xml')` must NOT change**, because `trim()` still
   strips U+00A0, so the fallback to the feed URL still fires.
2. **`src/lib/opmlExport.ts`**, the `toExportRows` doc block, resolution 1 (Title), which currently
   reads "The blank check runs AFTER decoding. `&nbsp;` decodes to a plain U+0020 here
   (`decodeEntities` in textDecode.ts, pinned by a phase 1 test), so a title of `&nbsp;` is non-blank
   as stored and blank once decoded". The corrected text **keeps the ordering rationale**, since the
   blank check still has to run after decoding, while stating U+00A0 and naming
   `String.prototype.trim` as the reason U+00A0 is still blank. Silently deleting the paragraph is not
   acceptable; the ordering it defends is still load-bearing. `src/lib/opmlExport.ts` carries no line
   citation, so nothing else in that file changes.

**`stripIllegal` and the comment above it are not touched.** That comment says "`&#1;` survives
decoding as a literal control byte", which stays true after this change: the fix stops malformed
references from producing code points and does not sanitize well-formed references to dangerous ones
(FR-6.2). Editing it to suggest otherwise would relax a caller on a guarantee this change does not
provide.

Verification:

```
grep -rin "plain U+0020" src
grep -rn "textDecode\.ts:[0-9]" src
pnpm vitest run src/lib/opmlExport.test.ts
```

Expected: both greps print nothing and exit 1, down from the 3 and 2 matches recorded in step 1. The
`-i` flag on the first is required and is not cosmetic; the case-sensitive form misses
`src/lib/opml.test.ts` and would report success with one of the three edits still undone. The vitest
run exits 0 at `Tests 42 passed (42)`, identical to step 1, since this is the one place where
"nothing changes" is the required result.

**Gate:** two empty greps at exit 1, plus an unchanged 42 in `opmlExport.test.ts`. AC 11 and AC 12 are
proved here.

`Files touched: src/lib/opmlExport.test.ts, src/lib/opmlExport.ts`

### Step 8. Mutation-test all three new tests

A test that passes while asserting nothing is indistinguishable from a real gate until it is broken on
purpose. For each new test, revert the corresponding half of the fix in the working copy, confirm the
named test FAILS, then restore.

- Test 1 and test 3 are mutation-tested against the **regex** half: restore
  `/&(#x?[0-9a-f]+|[a-z]+);/gi`.
- Test 2 is mutation-tested against the **named table** half: restore `nbsp: ' '` (U+0020).

**Copy `src/lib/textDecode.ts` aside first and restore from that copy. Never restore with `git
checkout`.** The fix is uncommitted at this point, so `git checkout src/lib/textDecode.ts` would take
the work with it.

```
cp src/lib/textDecode.ts "$SCRATCH/textDecode.ts.fixed"
# ... mutate, run, then restore with:
cp "$SCRATCH/textDecode.ts.fixed" src/lib/textDecode.ts
```

Verification, three mutation runs plus one restored run:

| Mutation | Command | Expected |
| --- | --- | --- |
| regex reverted | `pnpm vitest run src/lib/textDecode.test.ts` | `1 failed`, the failure being `leaves a malformed numeric reference verbatim rather than truncating it` |
| table reverted | `pnpm vitest run src/lib/textDecode.test.ts` | `1 failed`, the failure being `decodes &nbsp; to a real non-breaking space (U+00A0), not a plain space` |
| regex reverted | `pnpm vitest run src/lib/opml.test.ts` | at least `1 failed`, with `leaves a malformed numeric reference in a feed url byte-identical at import` in the failure list |
| restored | `pnpm vitest run src/lib/textDecode.test.ts src/lib/opml.test.ts` | exit 0, `Tests 56 passed (56)` (13 + 43) |

Each named test must appear in its mutation's failure list by name. A run that fails on some other
test while the named one passes proves nothing about the named one.

**Gate:** the three recorded failures naming their tests, plus the restored green run. AC 9 is proved
here.

`Files touched: src/lib/textDecode.ts` (mutated and restored to the step 2 state; it must be
byte-identical to the step 2 result when this step closes)

### Step 9. Close-out sweep

Nothing is edited. Everything is re-proved together, on the tree as it will be committed.

Verification:

```
pnpm test
pnpm typecheck
grep -rn "nbsp\|00a0\|00A0\|u00a0\|xa0\|xA0\|fromCharCode" src --include="*.ts" --include="*.tsx"
grep -rn "nbsp" scripts/
grep -rn "decodeEntities\|cleanExcerpt" src --include="*.ts" --include="*.tsx"
git status --porcelain
git diff --name-only HEAD
git diff --name-only HEAD -- docs/plans/ | grep -v '^docs/plans/decode-entities-corrections/'
```

Expected:

- `pnpm test`: exit 0, `Test Files 75 passed (75)`, `Tests 1116 passed (1116)`. That is the live
  baseline of 1113 plus exactly the three new tests, with the file count unmoved. Any other total
  means a test moved that this spec did not account for, and it is explained before commit rather than
  absorbed.
- `pnpm typecheck`: exit 0, no output. Neither edit changes a type, so a non-zero exit means something
  unrelated came along in the change.
- The `nbsp` and `decodeEntities` sweeps: the same site list recorded in step 1, minus the corrected
  comments. `src/lib/articleToMarkdown.ts` still appears and is still untouched; it does not import
  `decodeEntities`, it reaches `&nbsp;` through turndown, and its own `NO_BREAK_SPACES` normalisation
  and its two `&nbsp;` tests stay exactly as they are. The two modules differ on purpose after this
  change, and neither may be edited to match the other.
- `grep -rn "nbsp" scripts/`: no matches, exit 1, unchanged from step 1. No gate script asserts either
  behavior.
- `git diff --name-only HEAD` lists exactly five paths: `src/lib/textDecode.ts`,
  `src/lib/textDecode.test.ts`, `src/lib/opml.test.ts`, `src/lib/opmlExport.ts`,
  `src/lib/opmlExport.test.ts`. It must NOT contain `src/payload-types.ts`, which is AC 17: this change
  touches no Payload collection, and running `pnpm generate:types` without `MONGODB_URL` rewrites every
  `id: string` to `id: number`. **`pnpm generate:types` is not run at any point in this phase.**
- The scoped `docs/plans/` check prints nothing. See the AC 14 note below for why it is scoped.

**On AC 14 and this phase's own plan files.** AC 14's oracle says `git diff --name-only` at commit time
must contain no path under `docs/plans/`. Read literally that is unsatisfiable, because this plan lives
at `docs/plans/decode-entities-corrections/` and the repo has no doc-only PR route, so these files must
ride this commit. What AC 14 actually defends is named in its own body: four historical phase records
that state the old behavior as it was true on their date. The gate is therefore the scoped form above,
plus an explicit check that those four files are untouched:

```
git diff --name-only HEAD -- \
  docs/plans/riverbed-opml-export/phase-1-parser-hardening.md \
  docs/plans/riverbed-opml-export/phase-2-export-route-and-ui.md \
  docs/plans/riverbed-capture-format/phase-1-conversion-module.md \
  docs/plans/riverbed-ui-overhaul-phase-2-app-redesign.md
```

Expected: no output. All four exist and are clean today. This is an interpretation of AC 14's intent,
approved at the plan's gate 4, not a change to the criterion.

**Gate:** every expectation above met at once. AC 13, AC 14, AC 15, AC 16 and AC 17 are proved here,
and the phase is done.

`Files touched: none`

## Traceability

| Spec AC | Proved by |
| --- | --- |
| AC 1 | Step 2 gate, the node probe printing `"&#12a;"` |
| AC 2 | Step 2 gate, the grep showing two distinct `#` alternatives |
| AC 3 | Step 3 gate, sweep A's three zero-or-invariant lines |
| AC 4 | Step 5 gate, the out-of-range test still passing unmodified inside the 13 |
| AC 5 | Step 2 gate, the node probe printing `a0` |
| AC 6 | Step 3 gate, the named-table diff containing exactly one element |
| AC 7 | Step 6 gate, the added `toBeFalsy()` assertion passing on the U+00A0 decode result |
| AC 8 | Step 5 gate (tests 1 and 2, count 11 to 13) and step 6 gate (test 3, count 42 to 43) |
| AC 9 | Step 8 gate, three named failures plus the restored green run |
| AC 10 | Step 4 gate (the captured failure) and step 6 gate (the corrected file green at 43) |
| AC 11 | Step 7 gate, `opmlExport.test.ts` green at an unchanged 42 |
| AC 12 | Step 7 gate, both greps empty at exit 1 |
| AC 13 | Step 9 gate, the three sweep commands showing the step 1 site list minus the corrected comments |
| AC 14 | Step 9 gate, the scoped `docs/plans/` diff and the four-file check both empty |
| AC 15 | Step 9 gate, `pnpm test` at 75 files and 1116 tests |
| AC 16 | Step 9 gate, `pnpm typecheck` exit 0 |
| AC 17 | Step 9 gate, `git diff --name-only HEAD` not containing `src/payload-types.ts` |

## Risks

Only risks with a realistic chance of firing. This is a two-line change to a pure function with no
schema, API or UI surface, so most of the usual rows would be theatre.

| Risk | Fallback |
| --- | --- |
| `pnpm test` lands on a total other than 1116, because another lane merges into this branch mid-phase | Re-run step 1's per-file counts and diff the file list against the step 1 record. If the movement is outside the five files this phase touches, restate the baseline in the Execution log with the cause named, exactly as this phase already does for `e6687dc`. Do not absorb it silently. |
| `nbsp: '\u00A0'` gets written as a pasted literal during review or a later edit, which is invisible in a diff | Two different hazards here, and only one of them is behavioral. A pasted U+0020, the wrong character, fails test 2, which asserts `codePointAt(0)` rather than comparing to a literal, and step 8's table mutation proves that assertion fires. A pasted U+00A0, the right character in the wrong source form, is the same JS value and passes every behavioral gate in this phase, so step 2's `grep -in "u00a0"` is the only thing that catches it. That grep was itself negative-controlled against a pasted byte before being written down. |
| The step 8 mutation is restored with `git checkout`, destroying the uncommitted fix | The copy taken at the head of step 8 is the restore source. If the copy is lost, the fix is two known lines and is re-applied from step 2, then steps 3 and 5 to 8 re-run to re-prove it. |
| Test 3 is filed into `describe('parseOpml — label and url capture')` by reflex, voiding that file's characterization guarantee | Step 6 states the target block and the reason. The check is cheap: the new test must sit below the `parseWith` helper, in the same block as the flipped assertion. |

## Verification

Run in order, on the tree as it will be committed, before the phase is called done.

- [ ] `pnpm test` exits 0 at `Test Files 75 passed (75)` and `Tests 1116 passed (1116)`. The absolute
      numbers differ from the spec's recorded 72 and 1100 because commit `e6687dc` merged
      `origin/main`'s RVBD-5 work after that baseline was taken, adding three unrelated test files and
      16 tests. The invariant holds: exactly three new tests, zero file-count movement.
- [ ] `pnpm typecheck` exits 0 with no output.
- [ ] `pnpm vitest run src/lib/textDecode.test.ts` reports 13, up from 11.
- [ ] `pnpm vitest run src/lib/opml.test.ts` reports 43, up from 42.
- [ ] `pnpm vitest run src/lib/opmlExport.test.ts` reports 42, unchanged.
- [ ] `grep -in "u00a0" src/lib/textDecode.ts` returns exactly one match, the `nbsp` entry in
      `NAMED_ENTITIES`, proving the value was written as the escape and not as a pasted U+00A0 byte.
      No behavioral gate in this phase can distinguish those two, so this grep is the only check that
      can fail on a paste.
- [ ] `grep -rin "plain U+0020" src` prints nothing and exits 1. The `-i` is required.
- [ ] `grep -rn "textDecode\.ts:[0-9]" src` prints nothing and exits 1.
- [ ] `grep -rn "nbsp" scripts/` prints nothing and exits 1, unchanged.
- [ ] The three new tests each fail under their own mutation and pass restored, with the runs recorded.
- [ ] `git diff --name-only HEAD` lists exactly the five source files plus this plan folder, and does
      not list `src/payload-types.ts`.
- [ ] `git diff --name-only HEAD -- docs/plans/ | grep -v '^docs/plans/decode-entities-corrections/'`
      prints nothing, and the four named historical phase records are untouched.
- [ ] `pnpm generate:types` was not run at any point.
- [ ] No em-dash was introduced in any test name, comment or doc block written by this phase.

## Execution log

### Step 1. Record the live pre-fix baseline

- 2026-08-26, pin `opus`, agent `a6b0628668ac19a40`. All 8 results matched the expected table exactly,
  zero deviations.

```
pnpm test                                  -> Test Files 75 passed (75), Tests 1113 passed (1113), exit 0
pnpm vitest run src/lib/textDecode.test.ts -> Tests 11 passed (11)
pnpm vitest run src/lib/opml.test.ts       -> Tests 42 passed (42)
pnpm vitest run src/lib/opmlExport.test.ts -> Tests 42 passed (42)
pnpm typecheck                             -> no output, exit 0
grep -rin "plain U+0020" src               -> 3 matches, exit 0
  src/lib/opmlExport.ts:109
  src/lib/opml.test.ts:237
  src/lib/opmlExport.test.ts:154
grep -rn "textDecode\.ts:[0-9]" src        -> 2 matches, exit 0
  src/lib/opml.test.ts:237
  src/lib/opmlExport.test.ts:154
grep -rn "nbsp" scripts/                   -> no matches, exit 1
```

Gate met. Proceeding to step 2 with this baseline recorded.

### Step 2. Apply the two corrections to `src/lib/textDecode.ts`

- 2026-08-26, pin `opus`, agent `a0990e4ed3172d0a5`. Both edits applied; the subagent's first attempt
  at the `nbsp` edit pasted a raw U+00A0 byte, caught it itself via `od -c`, and redid it as the
  escape source text. Independently re-verified by the session (not just trusted from the subagent
  report):

```
git diff --stat                       -> src/lib/textDecode.ts | 4 ++--  (only file changed)
grep -n "s.replace(/&" src/lib/textDecode.ts
  -> 37:  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, body: string) => {
grep -in "u00a0" src/lib/textDecode.ts
  -> 12:  nbsp: ' ',                    (exactly one match)
od -c src/lib/textDecode.ts | grep 302             -> no output (no raw C2 A0 / U+00A0 byte anywhere in file)
node probe (session's own run):
  decodeEntities('&#12a;')            -> "&#12a;"
  decodeEntities('&nbsp;').codePointAt(0).toString(16) -> a0
```

`pnpm vitest run src/lib/opml.test.ts` (session's own run, expected intermediate failure, reused as
step 4 evidence below): `Tests 1 failed | 41 passed (42)`, failure in
`decodes a whitespace-only label to real whitespace at the parser boundary`, mismatch on
`expect(nbsp?.[0]?.folder).toBe(String.fromCharCode(0x20))`. Exactly one failure, as expected; no
other test regressed from the regex change.

Gate met. AC 1, AC 2, AC 5 and FR-1.3's escape-form requirement are proved.

### Step 3. Prove the change is verbatim-only and one-directional

- 2026-08-26, pin `opus`, agent `a180db67a5f364b97`. Scratchpad-only probe (never entered the repo),
  re-run independently by the session against the same script with identical results:

```
numeric bodies tested: 14424  behavior diffs: 3960
named entity diffs: [["&nbsp;","20","a0"]]
diffs where fix output is NOT the verbatim input: 0
diffs where fix decodes but cur did not (new decoding): 0
unchanged-and-still-decoded (preserved decodes): 2122
INVARIANTS HELD: true
```

`git status --porcelain` confirmed empty (no repo file touched) both by the subagent and by the
session's own re-run. Gate met. AC 3 and AC 6 are proved.

### Step 4. Capture the required intermediate failure in `src/lib/opml.test.ts`

- 2026-08-26, run directly by the session (no repo edits, no subagent needed for a pure re-run of a
  gate already twice observed): `pnpm vitest run src/lib/opml.test.ts` exits 1 with
  `Tests 1 failed | 41 passed (42)`. The single failure is
  `it('decodes a whitespace-only label to real whitespace at the parser boundary')`, mismatch on
  `expect(nbsp?.[0]?.folder).toBe(String.fromCharCode(0x20))`. The sibling assertion
  `expect(space?.[0]?.folder).toBe(' ')` for `text="&#32;"` is NOT among the failures. Gate met; this
  is the required evidence for AC 10.

### Step 5. Add the two regression tests to `src/lib/textDecode.test.ts`

- 2026-08-26, pin `opus`, agent `ad9ce7f8820052d67`. Both tests added inside the existing
  `describe('decodeEntities')` block, exact names as specified, matching file conventions (plain
  `it(...)`/`expect(...).toBe(...)`, leading comment). No em-dashes introduced. Independently
  re-verified by the session:

```
git diff --stat -- src/lib/textDecode.test.ts   -> 1 file changed, 22 insertions(+) (only this file)
pnpm vitest run src/lib/textDecode.test.ts        -> Tests 13 passed (13), exit 0 (up from 11)
LC_ALL=C grep -c $'\xc2\xa0' src/lib/textDecode.test.ts -> 0 (no raw U+00A0 byte in the file; both
  new assertions use 0x00a0 / String.fromCharCode(0x00a0) numeric literals, never a pasted byte)
pnpm test (full suite)                            -> Test Files 74 passed | 1 failed (75),
  Tests 1114 passed | 1 failed (1115). The one known failure is the still-pending
  src/lib/opml.test.ts assertion from step 4, fixed in step 6.
```

Gate met. AC 8 tests 1 and 2 proved here; AC 4 proved by the pre-existing out-of-range test still
passing unmodified inside the 13.

### Step 6. Correct and extend `src/lib/opml.test.ts`

- 2026-08-26, pin `opus`, agent `a1e1db2829db4e3c4`. All three prescribed changes plus test 3 landed
  inside `describe('parseOpml — XML entity decoding')`; the `label and url capture` block is
  untouched. The sibling `expect(space?.[0]?.folder).toBe(' ')` assertion is unmodified. No em-dashes
  introduced.

  **One extra comment edit beyond the four prescribed items, accepted as in-scope comment-rot
  correction:** a preceding sentence in the same doc comment block ("a surprise worth pinning (see
  below)") referred to the old wrong behavior and would have read as false once the assertion
  flipped, so it was corrected in the same edit rather than left stale.

  **The subagent also mutation-tested both new assertions transiently against `src/lib/textDecode.ts`
  during this step**, ahead of the plan's own step 8. It snapshotted the file first (not via git),
  restored it after, and reported the SHA1 identical before and after. The session independently
  confirmed `git diff --stat -- src/lib/textDecode.ts` is empty, i.e. byte-identical to the step 2
  result, so nothing is lost for step 8, which re-runs its own mutation pass per the plan regardless.

  Independently re-verified by the session:

```
git status --porcelain               -> only " M src/lib/opml.test.ts"
git diff --stat -- src/lib/textDecode.ts -> empty (unchanged since step 2)
pnpm vitest run src/lib/opml.test.ts -> Tests 43 passed (43), exit 0 (up from 42)
```

Gate met. AC 8 test 3 and AC 10 proved here.

### Step 7. Correct the two remaining comments and both line citations

- 2026-08-26, pin `opus`, agent `ae08ed71da9fc9eeb`. Both comment corrections landed in
  `src/lib/opmlExport.test.ts` and `src/lib/opmlExport.ts`; the ordering rationale is kept in both,
  not deleted; `stripIllegal` and its comment are untouched; the `opmlExport.test.ts` assertion is
  byte-identical.

  **Finding surfaced by this step's own gate, resolved before recording:** the plan's gate for this
  step (`grep -rin "plain U+0020" src` must print nothing) initially still returned 2 matches after
  this step's own edits, not because of anything this step's files did wrong, but because steps 5 and
  6's new regression-test comments legitimately use the phrase "plain U+0020" in a true, contrastive
  sense (explaining what the corrected value is NOT), which the literal grep cannot distinguish from
  the stale claim it exists to catch. This is a gate-wording collision, not a content defect: AC 12's
  underlying intent (no comment asserts the old plain-U+0020 behavior as still current) was not
  actually violated by either comment. Resolved by resuming both original step implementers (never by
  the session) to reword only the flagged phrase, preserving meaning exactly, per the gate-discipline
  rule that a failed gate is a finding routed back to the step's own implementer:
  - Step 5's implementer (agent `ad9ce7f8820052d67`, `src/lib/textDecode.test.ts`): "a plain U+0020"
    -> "an ordinary U+0020".
  - Step 6's implementer (agent `a1e1db2829db4e3c4`, `src/lib/opml.test.ts`): "the plain U+0020" ->
    "the bare U+0020".

  **Process note:** these two resumptions were dispatched concurrently against the shared,
  non-isolated worktree rather than one at a time. Their declared file sets (`textDecode.test.ts` and
  `opml.test.ts`) never overlapped and no corruption resulted (verified below), but this deviated from
  the skill's fan-out mechanism, which requires `isolation: "worktree"` for any subagent run
  concurrently with another. Corrected going forward: steps 8 and 9 run strictly one at a time.

  Independently re-verified by the session, against the tree as it stands with all of steps 2, 5, 6
  and 7's edits applied together:

```
git status --porcelain
  -> M src/lib/opml.test.ts, M src/lib/opmlExport.test.ts, M src/lib/opmlExport.ts,
     M src/lib/textDecode.test.ts   (exactly the four files these steps declared)
grep -rin "plain U+0020" src        -> no output, exit 1
grep -rn "textDecode\.ts:[0-9]" src -> no output, exit 1
LC_ALL=C grep -rc $'\xc2\xa0' src/lib/textDecode.test.ts src/lib/opml.test.ts \
  src/lib/opmlExport.ts src/lib/opmlExport.test.ts src/lib/textDecode.ts
  -> 0 for every file (no raw U+00A0 byte anywhere)
pnpm vitest run src/lib/textDecode.test.ts src/lib/opml.test.ts src/lib/opmlExport.test.ts
  -> Test Files 3 passed (3), Tests 98 passed (98)  [13 + 43 + 42]
```

Gate met. AC 11 and AC 12 are proved here.

### Step 8. Mutation-test all three new tests

- 2026-08-26, pin `opus`, agent `aa2d9bbdc4c328127`, run strictly alone (no concurrent subagent this
  time, correcting the step 7 process note). Restored via `cp` from a scratchpad backup at every
  step, `git checkout` never used.

```
Mutation 1, regex reverted, pnpm vitest run src/lib/textDecode.test.ts
  -> 1 failed: "leaves a malformed numeric reference verbatim rather than truncating it"
     (received '\f' instead of '&#12a;'), 12 passed, exit 1
Mutation 2, nbsp reverted to U+0020, pnpm vitest run src/lib/textDecode.test.ts
  -> 1 failed: "decodes &nbsp; to a real non-breaking space (U+00A0), not a plain space"
     (received codePointAt 32 instead of 160), 12 passed, exit 1
Mutation 3, regex reverted again, pnpm vitest run src/lib/opml.test.ts
  -> 1 failed: "leaves a malformed numeric reference in a feed url byte-identical at import"
     (received the url truncated at '=' instead of carrying '&#12a;'), 42 passed, exit 1
Restored, pnpm vitest run src/lib/textDecode.test.ts src/lib/opml.test.ts
  -> Tests 56 passed (56), exit 0
```

Independently re-verified by the session: `git status --porcelain` empty, `git diff --stat --
src/lib/textDecode.ts` empty (byte-identical to the step 2/7 committed state), and the session's own
run of `pnpm vitest run src/lib/textDecode.test.ts src/lib/opml.test.ts` reproduced `56 passed (56)`.

Gate met. AC 9 is proved here.

### Step 9. Close-out sweep

- 2026-08-26, run directly by the session (pure read-only sweep, no repo edits, no subagent). All
  checks pass at once, on the tree as committed:

```
pnpm test                             -> Test Files 75 passed (75), Tests 1116 passed (1116), exit 0
pnpm typecheck                        -> no output, exit 0
grep -rn "nbsp\|00a0\|00A0\|u00a0\|xa0\|xA0\|fromCharCode" src --include="*.ts" --include="*.tsx"
  -> same site list as step 1 minus the corrected comments; articleToMarkdown.ts and its
     NO_BREAK_SPACES normalisation and both its nbsp tests are untouched and still present
grep -rn "nbsp" scripts/              -> no matches, exit 1 (unchanged from step 1)
git diff --name-only HEAD             -> empty (working tree clean, everything committed)
git diff --name-only ee159e4 HEAD     -> exactly:
  docs/plans/decode-entities-corrections/_overview.md
  docs/plans/decode-entities-corrections/phase-1-correct-decode-entities.md
  docs/specs/decode-entities-corrections.md
  src/lib/opml.test.ts
  src/lib/opmlExport.test.ts
  src/lib/opmlExport.ts
  src/lib/textDecode.test.ts
  src/lib/textDecode.ts
  (does NOT contain src/payload-types.ts; pnpm generate:types was not run at any point in this phase)
git diff --name-only ee159e4 HEAD -- docs/plans/ | grep -v '^docs/plans/decode-entities-corrections/'
  -> no output (only this phase's own plan folder moved)
git diff --name-only ee159e4 HEAD -- <the four named historical phase records>
  -> no output, all four untouched
em-dash sweep on only the lines this phase added/changed (git diff ee159e4 HEAD -- <the 5 source
  files> | grep '^+' | grep for U+2014) -> no matches; pre-existing em-dashes elsewhere in
  opmlExport.ts and opml.test.ts predate this change and were not introduced by it
```

Gate met. AC 13, AC 14, AC 15, AC 16 and AC 17 are proved here. **The phase is done: all 17
acceptance criteria closed, 75 files / 1116 tests green, typecheck clean, working tree clean.**

## Review log

- 2026-08-26 — changes requested — 1 blocking / 0 advisory (round 1)

- 2026-08-26 — approved — 0 blocking / 0 advisory (round 2, fix verified independently at byte level)
