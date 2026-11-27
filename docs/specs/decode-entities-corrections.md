---
title: decodeEntities diverges from spec in two places
status: approved
jira: RVBD-36
created: 2026-08-26
updated: 2026-08-26
---

# decodeEntities diverges from spec in two places

## Problem / Goal

`src/lib/textDecode.ts` carries two pre-existing defects, both found during OPML phase 1 on
2026-07-30 and both deliberately left alone there because that phase changed no part of
`decodeEntities`. First, a malformed numeric character reference is partially decoded instead of
being returned verbatim: the outer regex's character class is `[0-9a-f]` under the `/i` flag, so it
accepts `a` as part of a decimal digit run when there is no `x` prefix, and `parseInt('12a', 10)`
then truncates at the first non-digit rather than failing, so `&#12a;` decodes to a form feed. That
contradicts the function's own doc comment, which promises that "anything unrecognized or out of
range is returned verbatim". Second, `NAMED_ENTITIES.nbsp` maps to a plain U+0020 space rather than
the real non-breaking space U+00A0, diverging from the HTML specification and from every other entry
in the same table, invisibly, since the two characters render identically in a diff. Both matter
more now than they did: before OPML phase 1, `decodeEntities` ran only on feed titles and summaries
at render, and it now also runs on feed URLs at import, so both behaviors are reachable from a URL
rather than only from display text. The goal is to make the function's behavior match its own stated
contract and the HTML specification, and to correct every test and comment that currently pins the
old behavior.

## In scope

- The two corrections in `src/lib/textDecode.ts`: tightening the outer regex so the decimal and
  hexadecimal alternatives are separate, and mapping `nbsp` to U+00A0.
- The four downstream comment and assertion corrections these force:
  1. `src/lib/opml.test.ts`, the assertion `expect(nbsp?.[0]?.folder).toBe(String.fromCharCode(0x20))`
     and the comment above it.
  2. `src/lib/opmlExport.test.ts`, the comment on the "blank only AFTER decoding" test (its assertion
     does not change).
  3. `src/lib/opmlExport.ts`, the `toExportRows` doc comment that states the plain U+0020 behavior.
  4. The line-number citations of `textDecode.ts:12` inside the comments above, replaced with symbol
     citations while those comments are being touched anyway.
- Three new named regression tests, each mutation tested before it is trusted: two in
  `src/lib/textDecode.test.ts`, one per defect, and one in `src/lib/opml.test.ts` proving that a
  malformed numeric reference in a feed URL survives `parseOpml` byte-identically. The third exists
  because the pure-function criterion does not prove the composition the operator actually touches.

## Out of scope

- **The already-accepted query-string over-decode.** Over-decoding a query string that contains an
  entity-shaped parameter followed by a semicolon (`?a=1&reg;b=2` yielding `?a=1(R)b=2`) is
  documented and accepted in the OPML phase 1 Risks table. It requires the terminating semicolon, so
  the common `&copy=` and `&reg=` forms are untouched. Not re-litigated here, and this change neither
  worsens nor fixes it.
- **`src/lib/articleToMarkdown.ts` and its nbsp stripping.** That module does not import
  `decodeEntities`. It reaches `&nbsp;` through turndown and deliberately normalises U+00A0, U+202F
  and U+2007 to a plain space before the markdown reaches the vault. The two modules differ on
  purpose after this change, and neither may be edited to match the other.
- **Any rewrite of the historical phase records under `docs/plans/`.** Four files record the old
  behavior as it was true on their date. They are dated records, not live documentation.

## Client / external dependencies

None.

## Constraints

- pnpm only.
- No em-dashes in any copy produced by this change: spec prose, code comments, test names.
- The existing suite must stay green. Recorded baseline is 72 test files and 1097 tests passing; the
  required result after this change is **72 files and 1100 tests**. The file count does not move
  because all three new tests go into existing files: two into `src/lib/textDecode.test.ts` and one
  into `src/lib/opml.test.ts`.
- `pnpm typecheck` must stay at exit 0.
- `pnpm generate:types` must not be run. This change touches no Payload collection, and running it
  without `MONGODB_URL` rewrites every `id: string` to `id: number` in `src/payload-types.ts`.

## User stories

Each story names the acceptance criteria that prove it. The reverse direction is stated at the head
of each criterion, and the criteria that trace to no story are marked as infrastructure in Group E
and Group F.

**Reader (Riverbed end user, reading feed titles and summaries)**

- As a reader, I want a malformed numeric character reference in a feed title (for example `&#12a;`)
  to render as the literal text the feed sent, so that I see recognisable source text instead of an
  invisible control character such as a form feed. _(Proved by AC 1, AC 8 test 1.)_
- As a reader, I want `&nbsp;` in a feed title or summary to render as a real non-breaking space
  (U+00A0), so that the words the publisher deliberately kept together do not wrap apart mid-phrase.
  _(Proved by AC 5, AC 8 test 2.)_
- As a reader, I want every entity form that already renders correctly today (`&amp;`, `&#8217;`,
  `&#x2019;`, `&#X2019;`, the named table) to keep rendering exactly as it does now, so that this bug
  fix changes nothing I currently rely on. _(Proved by AC 3, AC 6.)_
- As a reader, I want an out-of-range numeric reference from an untrusted feed to keep being left raw
  rather than throwing, so that one bad item never blanks the whole reader list. _(Proved by AC 4.)_

**Operator (importing and exporting OPML)**

- As an operator importing an OPML file, I want a feed URL containing an entity-shaped run that is
  not a valid numeric reference to survive import byte-for-byte, so that Riverbed subscribes to the
  URL the OPML actually expressed and not a silently mangled variant. _(Proved by AC 8 test 3, at the
  `parseOpml` layer. AC 1 alone is NOT sufficient for this story: it proves the pure function, and
  the operator touches the composition.)_
- As an operator importing an OPML file, I want a folder label or feed title containing `&nbsp;` to
  import as U+00A0, so that the label stored in my account matches what the exporting reader meant.
  _(Proved by AC 10.)_
- As an operator importing an OPML file, I want a folder label that is whitespace-only after decoding
  to keep being treated as blank, so that the U+00A0 change does not start creating invisible folders
  or invisible feed titles. _(Proved by AC 10's added folder-gate assertion, which mirrors
  `runOpmlImport`'s `entry.folder?.trim()` on an nbsp-only label. AC 7 alone is NOT sufficient: it is
  a bare fact about `trim`, not a fact about this importer.)_
- As an operator exporting my subscriptions to OPML, I want a title that decodes to whitespace only
  to keep falling back to the feed URL, so that the export never carries a title that renders as
  nothing. _(Proved by AC 11.)_

**Maintainer (working on `src/lib/textDecode.ts`)**

- As a maintainer, I want the doc comment "Anything unrecognized or out of range is returned
  verbatim" to be literally true of the code beneath it, so that I can trust the contract without
  re-deriving it from the regex. _(Proved by AC 1, AC 4.)_
- As a maintainer, I want the decimal and hexadecimal alternatives in the outer regex to be
  separated, so that the reason `&#12a;` is rejected is visible in the pattern itself rather than
  hidden in a downstream `parseInt` truncation. _(Proved by AC 2.)_
- As a maintainer, I want the `NAMED_ENTITIES` table to agree with the HTML specification for every
  entry it contains, so that no single row silently differs from the rest of the table. _(Proved by
  AC 5, AC 6.)_
- As a maintainer, I want every existing test and code comment that currently pins the old
  plain-space `nbsp` behavior to be corrected in the same change, so that the repository never
  asserts both the old and the new behavior at once. _(Proved by AC 10, AC 11, AC 12.)_
- As a maintainer, I want each of the two defects to gain its own named regression test in
  `src/lib/textDecode.test.ts`, _(proved by AC 8 tests 1 and 2, and by AC 9's mutation test)_ so that
  the repo rule "every discovered bug becomes a test case" is
  satisfied and neither defect can silently return.

## Acceptance criteria

**Recording environment for every result below:** repo root
`~/Desktop/JavaScript/riverbed-rvbd-4`, branch `RVBD-4-feeds-and-polling`, clean worktree,
2026-08-26, vitest 4.1.10.

**The candidate fix these oracles were run against** is the current `src/lib/textDecode.ts` with
exactly two edits and no change to the inner `parseInt` logic:

1. outer regex `/&(#x?[0-9a-f]+|[a-z]+);/gi` becomes `/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi`
2. `NAMED_ENTITIES.nbsp` becomes `'\u00A0'` (U+00A0) instead of `' '` (U+0020)

Every node probe below ran that candidate as an inline copy of the module, because the module could
not be edited while the criteria were being written. Each criterion states both branches of the
dry-run rule: what was recorded then, and what must hold after the fix lands.

### Group A: defect 1, malformed numeric references

**AC 1. A malformed numeric reference is returned verbatim.**
Traces to: the reader story about a malformed reference rendering as literal text, and the maintainer story about the doc comment being literally true.

`decodeEntities('&#12a;')` returns the literal string `&#12a;`.

Oracle, recorded against the CURRENT code:

```
$ node -e "... current decodeEntities ..."
BASELINE decodeEntities("&#12a;") -> "\f"
```

Recorded against the CANDIDATE fix (16-case matrix, all pass):

```
PASS  "&#12a;" -> "&#12a;"
PASS  "&#12A;" -> "&#12A;"
PASS  "a&#1x2;b" -> "a&#1x2;b"
PASS  "&#abc;" -> "&#abc;"
PASS  "&#;" -> "&#;"
PASS  "&#x;" -> "&#x;"
failures: 0
```

After the fix, the same command run against the real module must print `"&#12a;"`. Note that
`&#abc;` is already verbatim today (`parseInt('abc', 10)` is `NaN`, caught by the existing
`Number.isFinite` guard), so it is a no-change case, not a fix. The class that actually changes is a
decimal digit run followed by a hex letter.

**AC 2. The rejection happens in the outer regex, not in `parseInt`.**
Traces to: the maintainer story about the decimal and hexadecimal alternatives being separated.

The pattern in `decodeEntities` separates the hexadecimal alternative (`#x[0-9a-f]+`, requiring the
`x`) from the decimal alternative (`#[0-9]+`, digits only). A reader of the pattern can see why
`&#12a;` is rejected without tracing into the replacer.

Oracle, recorded:

```
$ node -e "...
outer matches &#12a;? true
tight matches &#12a;? false
tight matches &#8217;? true
tight matches &#x2019;? true
tight matches &#X2019;? true
"
```

After the fix, `grep -n "s.replace(/&" src/lib/textDecode.ts` must show a pattern with two distinct
`#` alternatives, exit 0. This criterion is a code-shape rubric, judged by reading the one line; AC 1
and AC 3 are what prove the behavior.

**AC 3. No previously valid entity stops decoding, and no previously verbatim input starts decoding.**
Traces to: the reader story about every entity form that renders correctly today continuing to do so.

The change is verbatim-only and one-directional.

Oracle, recorded. An exhaustive sweep of every 1 to 3 character numeric body over the alphabet
`0-9 a-f A-F x X` (14,424 inputs), diffing current against candidate:

```
numeric bodies tested: 14424  behavior diffs: 3960
named entity diffs: [["&nbsp;","20","a0"]]
diffs where fix output is NOT the verbatim input: 0
diffs where fix decodes but cur did not (new decoding): 0
unchanged-and-still-decoded (preserved decodes): 2122
```

After the fix, re-running this sweep with the real module imported must reproduce all three
zero-or-invariant lines: every diff returns the raw input, no input newly decodes, and all 2,122
preserved decodes still decode identically.

**AC 4. The existing out-of-range guard is untouched and still holds.**
Traces to: the reader story about an out-of-range reference never blanking the list, and the maintainer story about the doc comment.

`decodeEntities('AT&#9999999999;T')` does not throw and returns its input; `&#x10FFFF;` still
decodes.

Oracle: the existing named test
`it('does not throw on out-of-range numeric references; leaves them raw')` in
`src/lib/textDecode.test.ts` must still pass, unmodified. Recorded: it is inside the 154-test green
baseline in AC 13.

### Group B: defect 2, `&nbsp;`

**AC 5. `&nbsp;` decodes to U+00A0.**
Traces to: the reader story about a real non-breaking space, and the maintainer story about the named table agreeing with the HTML specification.


Oracle, recorded against the CURRENT code:

```
BASELINE codePointAt(0) of &nbsp; -> 0x20
```

Recorded against the CANDIDATE fix:

```
nbsp code point: 0xa0
```

After the fix, `node --input-type=module -e "import('./src/lib/textDecode.ts')..."` (or the
equivalent vitest assertion in AC 8) must yield `0xa0`. The pre-fix value `0x20` is the failing
baseline this criterion exists to move.

**AC 6. `nbsp` is the only entry in `NAMED_ENTITIES` whose value changes.**
Traces to: the reader story about no other entity form changing, and the maintainer story about the named table.


Oracle, recorded, diffing all 16 named entities between current and candidate:

```
named entity diffs: [["&nbsp;","20","a0"]]
```

After the fix, that diff must still contain exactly one element. The existing test
`it('decodes the named entities feeds actually emit')` must pass unmodified, which independently pins
`amp`, `lt`, `gt`, `quot`, `hellip`, `mdash`, `ndash`, `rsquo` and `copy`.

**AC 7. U+00A0 still counts as blank to `String.prototype.trim()`.**
Traces to: the operator story about a whitespace-only folder label still being treated as blank.

This is the load-bearing fact that keeps the OPML export fallback correct.

Oracle, recorded:

```
$ node -e "console.log('trim NBSP blank?', '\u00A0'.trim() === '')"
trim NBSP blank? true
```

Runs without the fix and needs none, so both dry-run branches are the same: `true` before and after.

### Group C: new regression tests

**AC 8. The suite gains three named regression tests: one per defect, plus one for the composition
that made the ticket urgent.** Traces to the maintainer story "each of the two defects to gain its own
named regression test" and to the operator story "a feed URL containing an entity-shaped run that is
not a valid numeric reference to survive import byte-for-byte".

Tests 1 and 2 are added to the existing `describe('decodeEntities')` block in
`src/lib/textDecode.test.ts`, matching that file's conventions (plain `it(...)` with
`expect(...).toBe(...)`, a leading comment where the reason is not self-evident, as the out-of-range
test already does). Test 3 is added to `src/lib/opml.test.ts`, because the behavior it proves belongs
to `parseOpml`, not to the pure function.

Test 1, name exactly: `it('leaves a malformed numeric reference verbatim rather than truncating it')`.
It must assert at minimum:

- `expect(decodeEntities('&#12a;')).toBe('&#12a;')`
- `expect(decodeEntities('Costs &#12a; dollars')).toBe('Costs &#12a; dollars')`
- `expect(decodeEntities('a&#1x2;b')).toBe('a&#1x2;b')`
- and that valid neighbours survive: `expect(decodeEntities('&#8217;')).toBe('’')`,
  `expect(decodeEntities('&#x2019;')).toBe('’')`, `expect(decodeEntities('&#X2019;')).toBe('’')`

Test 2, name exactly:
`it('decodes &nbsp; to a real non-breaking space (U+00A0), not a plain space')`. It must assert the
code point rather than a pasted literal, because the two characters render identically and a pasted
literal is invisible in review:

- `expect(decodeEntities('&nbsp;').codePointAt(0)).toBe(0x00a0)`
- `expect(decodeEntities('ten&nbsp;dollars')).toBe('ten' + String.fromCharCode(0x00a0) + 'dollars')`

Test 3, name exactly:
`it('leaves a malformed numeric reference in a feed url byte-identical at import')`, added to
`src/lib/opml.test.ts` inside **`describe('parseOpml — XML entity decoding')`** (the block that
begins at the `parseWith` helper). This is the criterion that proves the operator story at the layer
the operator actually touches. AC 1 proves only the pure function; FR-4.1 asserts the composition in
prose, and prose is not an oracle.

**The target block is not interchangeable, and picking the wrong one silently voids the file's
purpose.** `src/lib/opml.test.ts` opens with a file-level header declaring itself CHARACTERIZATION
TESTS: "Everything in this file pins behavior that must NOT change... Entity assertions deliberately
live in a separate describe block added by the decode change itself, asserting entity behavior here
would mean rewriting this file as part of the change it exists to guard."
`describe('parseOpml — label and url capture')` is one of the characterization blocks. Test 3 is an
entity assertion, so it belongs in the entity-decoding block, which is the one that block comment
carves out for exactly this. It must assert:

- `parseOpml(doc('<outline type="rss" xmlUrl="https://example.com/a?x=&#12a;"/>'))?.[0]?.url` equals
  `'https://example.com/a?x=&#12a;'`, byte for byte
- and that a legitimately escaped URL still decodes, so the test cannot pass by disabling the decode
  entirely: an `xmlUrl` of `https://example.com/feed?a=1&amp;b=2` still yields
  `https://example.com/feed?a=1&b=2`

Oracle for tests 1 and 2: `pnpm vitest run src/lib/textDecode.test.ts` exits 0 and its reported test
count rises from **11 to 13**. The count is the whole file (6 under `describe('decodeEntities')` plus
5 under `describe('cleanExcerpt')`), not the block alone. Do not narrow this with
`-t decodeEntities`: that filter reports 7, not 6, because `cleanExcerpt`'s
`it('decodes entities like decodeEntities')` also matches the pattern, which makes it a misleading
oracle rather than a tighter one.

Oracle for test 3: `pnpm vitest run src/lib/opml.test.ts` exits 0 and its test count rises by exactly
1. Recorded pre-fix baseline:

```
$ pnpm vitest run src/lib/textDecode.test.ts
 Test Files  1 passed (1)
      Tests  11 passed (11)

$ pnpm vitest run src/lib/textDecode.test.ts -t decodeEntities
      Tests  7 passed | 4 skipped (11)
```

Recorded pre-fix behavior of the test-3 input at the pure-function layer, which is what the new test
exists to stop reaching the database:

```
decodeEntities('https://example.com/a?x=&#12a;')
  current -> "https://example.com/a?x=\f"
  fixed   -> "https://example.com/a?x=&#12a;"   byte-identical: true
```

Cannot fully run until the tests exist.

**AC 9. All three new tests are mutation-tested before being trusted.**
Traces to: the maintainer story about each defect gaining its own regression test, which a test that passes while asserting nothing does not satisfy.

For each, revert the
corresponding half of the fix in the working copy, confirm the named test FAILS, then restore. Test 3
is mutation-tested against the regex half of the fix. Per the repo habit, copy the file aside first
rather than restoring with `git checkout`, since the fix is uncommitted at that point.

Oracle: three recorded runs, each showing `1 failed` with the named test in the failure list, plus the
restored green run. Cannot run until the fix and the tests exist. The negative control is the point:
without it a test that passes while asserting nothing is indistinguishable from a real gate.

### Group D: existing tests and comments that pin the old behavior

**AC 10. The `src/lib/opml.test.ts` assertion that pins U+0020 is flipped to U+00A0.**
Traces to: the operator story about a `&nbsp;` label importing as U+00A0, the operator story about a
whitespace-only label still being treated as blank, and the maintainer story about no test asserting
both behaviors at once.

Exact location: file `src/lib/opml.test.ts`, test
`it('decodes a whitespace-only label to real whitespace at the parser boundary')`, inside
**`describe('parseOpml — XML entity decoding')`**, which is the block that begins with the
`parseWith` helper. It is NOT in `describe('parseOpml — label and url capture')`; that block is
characterization-only and holds no entity assertions, per the file's header comment quoted in AC 8.

The assertion `expect(nbsp?.[0]?.folder).toBe(String.fromCharCode(0x20))` becomes
`expect(nbsp?.[0]?.folder).toBe(String.fromCharCode(0xa0))`. The five-line comment above it, which
currently reads "NOT U+00A0. `textDecode.ts:12` maps `nbsp` to a PLAIN U+0020 space, which diverges
from the HTML spec", must be rewritten to state the corrected behavior and to cite the symbol
`NAMED_ENTITIES` in `src/lib/textDecode.ts` rather than the line number `textDecode.ts:12`, which has
already drifted once and would drift again with this edit.

The sibling assertion in the same test, `expect(space?.[0]?.folder).toBe(' ')` for `text="&#32;"`, is
unaffected and must stay unmodified.

**One assertion is ADDED to this same test, for the folder-gate story.** The operator story about a
whitespace-only label still being treated as blank was previously cited to AC 7 and to the `&#32;`
sibling, and neither actually covers it: AC 7 is a bare fact about `String.prototype.trim`, and the
sibling exercises a different input at a different layer. The gap is the same one that produced test
3, caught on the neighbouring story. Add, directly below the flipped assertion:

- `expect(nbsp?.[0]?.folder?.trim()).toBeFalsy()`, with a comment naming `runOpmlImport`'s
  `const folderName = entry.folder?.trim()` as the gate it mirrors, so a later reader knows why a
  falsiness check sits in a parser test.

This assertion must hold **both before and after** the fix, which is exactly its value: it pins that
the U+00A0 change does not start creating invisible folders. Recorded now, on the real gate
expression, for both decode results:

```
current U+0020   trim()= ""   gate truthy: false
fixed   U+00A0   trim()= ""   gate truthy: false
```

**Its limits, stated so it is not over-trusted.** It mirrors `runOpmlImport`'s gate rather than
invoking `runOpmlImport`, so it cannot catch that gate being rewritten later. That is accepted here:
the importer is not touched by this change, an importer-level test needs a database and a user, and
the assertion's job is to pin the decode result against the gate as it exists today. It is a
strictly better oracle than the AC 7 citation it replaces, not a complete one. Adding it changes no
test count, since it goes into an existing `it(...)`.

Oracle, recorded (the assertion currently passes, which is exactly the problem):

```
$ pnpm vitest run src/lib/opml.test.ts src/lib/opmlExport.test.ts src/lib/textDecode.test.ts src/lib/articleToMarkdown.test.ts
 Test Files  4 passed (4)
      Tests  154 passed (154)
```

After the fix but before the test edit, this file must FAIL on that one assertion. That failure is
required evidence, not an accident; capture it. After the test edit it must pass again.

**AC 11. The `src/lib/opmlExport.test.ts` "blank only after decoding" test keeps its assertion and
passes unchanged.**
Traces to: the operator story about an export title falling back to the feed URL.

Exact location: `it('treats a title that is blank only AFTER decoding as unset')`. Its assertion
`expect(rows[0]?.title).toBe('https://a.example/f.xml')` must NOT change, because AC 7 proves
`trim()` still strips U+00A0 and so the fallback still fires.

Its three-line comment, which currently reads "&nbsp; decodes to a plain U+0020 in this codebase
(textDecode.ts:12)", must be corrected to say U+00A0 and to cite the symbol rather than the line.

Oracle: `pnpm vitest run src/lib/opmlExport.test.ts` exits 0 both before and after the fix, with the
same test count. Recorded pre-fix as part of the 154 above. This is the one criterion where "nothing
changes" is the required result, so the assertion count must be shown identical, not merely green.

**AC 12. The `src/lib/opmlExport.ts` doc comment that asserts the old behavior is corrected.**
Traces to: the maintainer story about every comment pinning the old behavior being corrected in the same change.

Exact location: the `toExportRows` doc block, resolution 1 (Title), which currently reads "The blank
check runs AFTER decoding. `&nbsp;` decodes to a plain U+0020 here (`decodeEntities` in
textDecode.ts, pinned by a phase 1 test), so a title of `&nbsp;` is non-blank as stored and blank
once decoded".

The corrected text must keep the ordering rationale (the blank check still has to run after decoding)
while stating U+00A0 and naming `String.prototype.trim` as the reason U+00A0 is still blank. Silently
deleting the paragraph is not acceptable; the ordering it defends is still load-bearing.

Oracle 1, the wording sweep. **The `-i` flag is required and is not cosmetic.**
`grep -rin "plain U+0020" src` must return no matches and exit 1 after the fix. A case-SENSITIVE
grep silently misses `src/lib/opml.test.ts`, whose comment says "PLAIN U+0020" in capitals, so the
case-sensitive form would report success while one of the three required edits was still undone.
Recorded now, which is the measurement that forces the flag:

```
$ grep -rn  "plain U+0020" src/lib/opml.test.ts src/lib/opmlExport.ts src/lib/opmlExport.test.ts | wc -l
2
$ grep -rin "plain U+0020" src/lib/opml.test.ts src/lib/opmlExport.ts src/lib/opmlExport.test.ts | wc -l
3
```

Oracle 2, the line-citation sweep, covering In Scope item 4, which no other criterion checks. Use the
**wider** pattern, not a `:12`-only form:

```
grep -rn "textDecode\.ts:[0-9]" src
```

It must return no matches and exit 1 after the fix. Both surviving citations must become symbol
citations (`NAMED_ENTITIES` in `src/lib/textDecode.ts`), because a `file.ts:NNN` anchor rots silently
and still resolves to some unrelated line.

The wider pattern is strictly stronger and carries no over-matching risk, because the repo-wide count
of `textDecode.ts:NN` citations under `src` is exactly 2, and they are the same two sites the
narrower form already required to disappear. Recorded now (pre-fix, exit 0):

```
$ grep -rn "textDecode\.ts:[0-9]" src
src/lib/opml.test.ts:237:    // NOT U+00A0. `textDecode.ts:12` maps `nbsp` to a PLAIN U+0020 space, which
src/lib/opmlExport.test.ts:154:    // &nbsp; decodes to a plain U+0020 in this codebase (textDecode.ts:12), so
```

The wider form also means the oracle keeps working if either comment is rewritten to cite a different
line number instead of a symbol, which the narrow form would have waved through.

**`src/lib/opmlExport.ts` contains no line citation at all**, so nothing there is exempted and
nothing there needs editing. The `textDecode.ts:31,41` and `textDecode.ts:35-36` citations do exist,
but they live in `docs/plans/riverbed-opml-export/phase-2-export-route-and-ui.md` and
`docs/plans/riverbed-opml-export/phase-1-parser-hardening.md`. Those are the historical phase records
AC 14 requires to be left alone, so this oracle is correctly scoped to `src` and must not be widened
to the repo root.

Recorded (pre-fix, showing the three sites that must go):

```
$ grep -rn "nbsp" src --include="*.ts" --include="*.tsx"
src/lib/opmlExport.ts:109:  ...The blank check runs AFTER decoding. `&nbsp;` decodes to a plain U+0020
src/lib/opmlExport.ts:110:  here (`decodeEntities` in textDecode.ts, pinned by a phase 1 test)...
src/lib/opml.test.ts:237:    // NOT U+00A0. `textDecode.ts:12` maps `nbsp` to a PLAIN U+0020 space...
src/lib/opmlExport.test.ts:154:    // &nbsp; decodes to a plain U+0020 in this codebase (textDecode.ts:12)...
src/lib/textDecode.ts:12:  nbsp: ' ',
```

### Group E: repo-wide sweep, and the explicit non-goals

**AC 13. No site beyond the four named in AC 10 to AC 12 depends on the plain-space `nbsp` behavior.**
_Infrastructure criterion: traces to no single user story. It protects the change as a whole rather than proving a capability any one actor asked for._

The sweep was run while the criteria were written; the answer is not "nothing else", so the criterion
records what was found and rules each out.

Sweep commands and recorded results:

```
$ grep -rn "nbsp\|00a0\|00A0\|u00a0\|xa0\|xA0\|fromCharCode" src --include="*.ts" --include="*.tsx"
$ grep -rn "nbsp" scripts/          -> no matches, exit 1
$ grep -rn "decodeEntities\|cleanExcerpt" src --include="*.ts" --include="*.tsx"
```

Sites found and ruled OUT, each of which must remain untouched and green:

- **`src/lib/articleToMarkdown.ts` and its two `&nbsp;` tests are NOT affected.** Verified by reading
  its imports: it imports `createRequire`, `turndown` and `collapseLineBreaks` from
  `./captureTemplate`, and does not import `decodeEntities` at all. It reaches `&nbsp;` through
  turndown, then normalises with its own `NO_BREAK_SPACES = /[\u00A0\u202F\u2007]/g` at the end of
  `convertArticleHtml`. Its tests `it('turns &nbsp; into a plain space, not a literal U+00A0')` and
  `it('leaves no U+00A0 anywhere in a real article that contains one')` therefore keep passing, and
  the fix must not be read as contradicting them: the save-to-markdown path deliberately strips
  U+00A0, while the reader display path deliberately keeps it.
- **The save and outbox write path is NOT affected.** Verified by reading `doSave` in
  `src/app/_frontend/reader.tsx`, which sends only the item id and the why-line and lets the server
  re-extract; no `decodeEntities` output reaches vault markdown. The `decodeEntities` and
  `cleanExcerpt` call sites in `src/app/_frontend/**` are all render-time only.
- **`scripts/` is NOT affected.** Zero matches for `nbsp`, so no gate script asserts either behavior.
- **`docs/design/boards/phase-3-brief.html`** contains literal `&nbsp;` markup in a design board.
  Unrelated to this module.

Oracle: the three grep commands above, re-run after the fix, must show the same site list minus the
corrected comments. Exit codes are the judge for the `scripts/` and `plain U+0020` greps (both must
exit 1).

**AC 14. The historical phase records under `docs/plans/` are NOT rewritten.** Explicit non-goal,
_Infrastructure criterion: traces to no single user story. It protects the change as a whole rather than proving a capability any one actor asked for._


stated so a later reviewer does not read them as rot. Four files record the old behavior as it was
true on their date: `riverbed-opml-export/phase-1-parser-hardening.md` (the Risks table and the
"A4 test failed first" note), `riverbed-opml-export/phase-2-export-route-and-ui.md`,
`riverbed-capture-format/phase-1-conversion-module.md`, and
`riverbed-ui-overhaul-phase-2-app-redesign.md`. They are dated records, and the repo has no doc-only
PR route anyway.

Oracle: `git diff --name-only` at commit time must contain no path under `docs/plans/`. Cannot run
until the change exists.

### Group F: the suite stays green

**AC 15. `pnpm test` is green, with a test count that rises by exactly the three new tests and no
other movement.**
_Infrastructure criterion: traces to no single user story. It protects the change as a whole rather than proving a capability any one actor asked for._

Oracle, recorded (pre-fix baseline):

```
$ pnpm test
 Test Files  72 passed (72)
      Tests  1097 passed (1097)
   Duration  8.03s
```

After the fix, the required result is `72 passed (72)` files and `1100 passed (1100)` tests, exit 0.
The file count does not move because all three new tests go into existing files.
Any other total means a test moved that this spec did not account for, and must be explained before
commit rather than absorbed.

**AC 16. `pnpm typecheck` is green.**
_Infrastructure criterion: traces to no single user story. It protects the change as a whole rather than proving a capability any one actor asked for._


Oracle, recorded (pre-fix baseline):

```
$ pnpm typecheck
> tsc --noEmit
EXIT=0
```

After the fix, the same command must exit 0 with no output. Neither edit changes a type, so a
non-zero exit means something unrelated came along in the change.

**AC 17. `pnpm generate:types` is NOT run as part of this change.** This module touches no Payload
_Infrastructure criterion: traces to no single user story. It protects the change as a whole rather than proving a capability any one actor asked for._


collection, so regenerating types can only introduce noise, and the repo trap is that running it
without `MONGODB_URL` rewrites every `id: string` to `id: number` in `src/payload-types.ts`.

Oracle: `git diff --name-only` at commit time must not contain `src/payload-types.ts`. Cannot run
until the change exists.

## Functional requirements

### FR-1. Business logic (applies)

**FR-1.1. The corrected contract of `decodeEntities`.**
The function keeps its existing signature `(s?: string | null): string`, its existing falsy-input
behavior (returns `''`), and its existing single-pass `String.prototype.replace` structure. Its
contract after this change is stated in full, so the doc comment above it can be trusted literally:

- A **hexadecimal** numeric reference is recognised only in the form `&#x<hexdigits>;`, where the `x`
  may be either case and at least one hexadecimal digit follows it. It decodes to that code point.
- A **decimal** numeric reference is recognised only in the form `&#<decimaldigits>;`, digits `0` to
  `9` only, at least one. It decodes to that code point.
- Any other `&…;` run beginning with `#` is not a numeric reference and is returned verbatim. This is
  the corrected behavior, and it is what makes the existing sentence "Anything unrecognized or out of
  range is returned verbatim" true.
- A **named** reference is recognised in the form `&<letters>;`, matched case-insensitively against
  `NAMED_ENTITIES`, and returned verbatim when absent from the table.
- The `[0, MAX_CODE_POINT]` range guard and its `Number.isFinite` check stay exactly as they are, so
  an out-of-range reference still returns verbatim rather than throwing.

**FR-1.2. The regex is the gate, not the parser.**
The outer pattern becomes `/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi`. The decimal and hexadecimal
alternatives are separate because a shared `[0-9a-f]+` class under the `/i` flag is what admits `a`
into a decimal digit run in the first place. The inner `parseInt` logic is not changed: once the
regex has separated the two forms, `parseInt` receives only well-formed input, and its silent
truncation at the first non-digit becomes unreachable rather than merely compensated for.

**FR-1.3. `NAMED_ENTITIES.nbsp` maps to U+00A0.**
The value becomes the real non-breaking space, matching the HTML specification and matching every
other entry in the table. It must be written as an escape (`'\u00A0'`) and not as a pasted literal,
because U+00A0 and U+0020 are visually identical in a diff and this exact ambiguity is what let the
defect survive a prior review round.

**FR-1.4. No new inputs, outputs, options or call signatures.**
This is a pure function correction. No parameter is added, no flag is introduced to select old versus
new behavior, and no second exported variant is created. Every caller keeps calling the same function
the same way and receives corrected output on the small set of inputs identified in AC 3.

No migration path and no compatibility shim ship with this change. That conclusion is **measured, not
assumed**, and it is narrower than it first looks: a persisted artifact of the old behavior is
possible in principle, because defect 1 can write a control character into `feeds.url` and
`feeds.canonicalUrl`, which are a fetch target and a dedupe key rather than display text. FR-2 records
the production query that shows no such row exists, and that query is what this requirement rests on.
If it had returned a row, this change would have needed a repair step and FR-1.4 would say so.

**FR-1.5. `cleanExcerpt` is not modified.**
It wraps `decodeEntities` and then strips a credit tail. It inherits both corrections with no edit of
its own. Its trailing `.trim()` continues to strip a U+00A0 at either end of a summary, since
`String.prototype.trim` treats U+00A0 as whitespace.

### FR-2. Data (no schema change, but a backfill question that had to be answered with a query)

No collection, field, index or migration is involved, and no schema changes. `decodeEntities` is a
render-time and parse-time transform that persists nothing of its own.

**The fields the OPML import path actually writes with decoded output.** Verified by reading
`runOpmlImport` in `src/lib/opml.ts` rather than by inference:

| Field | Written via | Carries decoded output? |
| --- | --- | --- |
| `feeds.url` | `addFeedForUser(… entry.url …)` in `src/lib/feedActions.ts` | Yes. The fetch target. |
| `feeds.canonicalUrl` | `canonicalizeFeedUrl(feedUrl)` in the same function | Yes. The dedupe key. |
| `feeds.title` | same `payload.create`, falling back to the URL when no feed title is fetched | Yes, via the fallback. |
| `folders.name` | `resolveFolderId`, find-or-create by `(user, name)` | Yes, from `entry.folder`. |
| `subscriptions.folder` | `payload.update` after the add | No. A relationship id, not text. |
| `subscriptions.title` | **nothing** | **No. This path never writes it.** |

`runOpmlImport` parses `entry.title` and then never writes it anywhere, so no subscription title is
set by an OPML import at all. An earlier draft of this requirement named `subscriptions.title` and
omitted the three `feeds` fields, which inverted the risk picture: it described the import as touching
only display text, when the fields it actually writes are a fetch target and a dedupe key.

**Why that distinction matters, and why "cosmetically indistinguishable" is not a sufficient answer.**
The two defects have different persistence consequences and must be reasoned about separately.

- **Defect 2 (nbsp) is genuinely cosmetic.** A historical row holding a plain space where U+00A0 would
  now be written renders identically and needs no repair. This is the case the earlier draft reasoned
  about, and for this defect its conclusion was right.
- **Defect 1 (malformed numeric references) is NOT cosmetic, and is the real backfill question.** A
  row imported under the old decoder can hold a literal control character spliced into `feeds.url`
  (`&#12a;` truncating to a form feed). Such a row cannot poll. Worse, it does not self-heal: after
  this fix the same OPML re-imported produces a *different* `canonicalUrl`, so the dedupe lookup misses
  the broken row and creates a **second** feed row beside it rather than repairing it.

**The production check, run 2026-08-26, read-only.** Per the "Production access" runbook in
`CLAUDE.md`:

```
$ mongosh "$(cat ~/.config/riverbed/prod-mongo-url)" --quiet --eval '
    const bad=/[\x00-\x1f\x7f]/;
    db.feeds.find({$or:[{url:bad},{canonicalUrl:bad}]}, {url:1,canonicalUrl:1,title:1}).toArray()'

total feeds: 55
corrupted rows: 0
```

Widened to a full scan of all 55 rows for C0/DEL and for any non-ASCII character across `url`,
`canonicalUrl` and `title`: **0 hits in every combination**.

**Conclusion: no backfill is required for either defect in this spec.** Defect 1 has corrupted nothing
in production. This is the measurement FR-1.4's "no migration path" rests on.

**One corrupted row DOES exist, from a different root cause. It is RVBD-24, and it is out of scope
here.** The widened scan found exactly one anomalous row, and it is worth recording precisely so a
later reader does not mistake it for evidence against the conclusion above:

```
_id           6a641580ac3e7c1a3e47c282
url           http://blog.hubspot.com/…/rss.aspx?tabid=6307&amp;moduleid=8441&amp;maxcount=25
canonicalUrl  (identical to url)
createdAt     2026-07-25        lastStatus 200   consecutiveFailures 0
```

It carries `&amp;` **un-decoded**, which is the absence of any decode rather than a wrong decode. It
was created 2026-07-25, five days before OPML phase 1 added `decodeEntities` to the parser on
2026-07-30, so it predates the decode entirely. It is not a defect-1 artifact: it holds no control
character, and neither correction in this spec would have produced it or would now repair it.

Two details make it worth naming anyway. First, it is invisible by every health signal Riverbed has:
`lastStatus` 200 and `consecutiveFailures` 0, because HubSpot returns 200 while ignoring the mangled
parameters, which is exactly the silent failure the comment above the decode call in `src/lib/opml.ts`
predicts. Second, the duplicate hazard described above is real for this row and simply has not fired
yet: no feed exists at its decoded twin URL today (verified, count 0), so re-importing that OPML would
create a second row rather than dedupe onto it.

Repairing it is RVBD-24's job, needs a manual production step, and is deliberately not attempted by
this spec. Recorded here only because this was the query that found it.

### FR-3. API (does not apply)

No route, endpoint, request shape or response shape changes. The module exports the same two
functions from the same path. `src/app/app-feeds.export-opml.ts` passes `decodeEntities` by reference
into `toExportRows`; that reference and its call signature are unchanged.

### FR-4. Integration (applies)

Three consumer groups take corrected behavior from the shared function. **None of them requires a
code change**; the only edits outside `src/lib/textDecode.ts` are comment and test-assertion
corrections, per AC 10 to AC 12.

**FR-4.1. OPML import, `src/lib/opml.ts` in `parseOpml`.**
Two decode calls: `xmlUrl` (the feed URL) and the `title`/`text` attribute (the label, which also
becomes a folder name). This is the call site that raised the ticket's severity, because it puts both
defects on a URL rather than only on display text.

- Defect 1 correction: a feed URL carrying an entity-shaped run such as `&#12a;` now imports
  byte-identically instead of gaining a form feed. This is a strict improvement with no downside,
  since the truncated form was never a URL any publisher intended.
- Defect 2 correction: a label of `&nbsp;` now decodes to U+00A0. The importer gates folder
  assignment on `entry.folder?.trim()`, and `trim` strips U+00A0, so a whitespace-only label still
  yields no folder. The import outcome is unchanged; only the intermediate character differs.
- The guard that keeps `undefined` distinguishable from an empty label (decoding only on a real regex
  match) is unaffected and must stay.

**FR-4.2. Reader render, 15 call sites across 8 components.**
`decodeEntities` is called 11 times and `cleanExcerpt` 4 times across `demo.tsx`, `reader.tsx`,
`reader/ArticleCardBody.tsx`, `reader/ArticleView.tsx`, `reader/ReaderRow.tsx`,
`reader/ReaderItemList.tsx`, `reader/ReaderHistoryView.tsx` and `reader/ReaderOutboxView.tsx`. All
are display-only: titles, summaries and feed names rendered into JSX.

- Defect 1 correction: a malformed reference renders as its literal source text instead of an
  invisible control character. Visible improvement, no layout consequence.
- Defect 2 correction: a title containing `&nbsp;` renders with a real non-breaking space, so the
  surrounding words no longer wrap apart. This is the intended product behavior and the reason the
  real character was chosen over the safe one.
- Two of these sites apply `.slice(0, 280)` and `.slice(0, 160)` to `cleanExcerpt` output in
  `ReaderRow.tsx`. U+00A0 is a single UTF-16 code unit, so no slice boundary moves and no surrogate
  pair can be split by this change.

**FR-4.3. OPML export, `src/app/app-feeds.export-opml.ts` into `toExportRows`.**
`decodeEntities` is injected as a dependency and applied to `feeds.title` before the blank check. The
ordering requirement is unchanged and still load-bearing: the blank check must run after decoding,
because a title of `&nbsp;` is non-blank as stored and blank once decoded. What changes is only the
reason it is blank after decoding, from "U+00A0 became U+0020" to "`trim` strips U+00A0 directly".
The exported document is byte-identical in this case, and the fallback to the feed URL still fires.

**FR-4.4. The article capture path is explicitly out of scope.**
`src/lib/articleToMarkdown.ts` does not import `decodeEntities`. It reaches `&nbsp;` through turndown
and then deliberately normalises U+00A0, U+202F and U+2007 to a plain space via `NO_BREAK_SPACES`
before the markdown reaches the vault. That decision stands and is not revisited here. The two
modules now differ on purpose: the reader keeps a non-breaking space because it is rendering, and the
capture path strips it because a literal U+00A0 in a markdown file is an invisible trap for grep and
for the vault's own tooling. Neither module may be changed to match the other.

### FR-5. UI (does not apply as a surface, applies as an outcome)

No component, route, layout, style or interaction is added or modified. The module has no rendered
surface of its own. The only user-visible consequence is the rendered text itself, covered by
FR-4.2, and it needs no design work: a non-breaking space occupies the same advance width as a normal
space in every font Riverbed uses, so no reflow, truncation or measurement changes. No visual
regression check is required, and none of the reader gate scripts assert on either character
(verified: zero `nbsp` matches under `scripts/`).

### FR-6. Security (applies, narrowly)

Not an access-control or authentication change: the module reads no user, takes no `req`, and
performs no query, so the repo's `overrideAccess: false` and `req`-threading rules have nothing to
attach to.

It is, however, an untrusted-input hardening change, and that framing is why the fix is worth making
rather than merely being correct on paper. Both `decodeEntities` inputs are third-party text: feed
titles and summaries from arbitrary publishers, and OPML documents the user uploads from another
reader.

- **FR-6.1.** The function must remain total. It must not throw on any input, since it runs during
  React render with no error boundary above the reader list, where a throw blanks the whole route
  rather than one row. The existing range guard and the existing regression test that pins it both
  stay.
- **FR-6.2.** The correction narrows one specific route, and the limit of what it achieves must be
  stated precisely, because the neighbouring code already depends on the wider problem remaining
  unsolved.

  What it fixes: under the current pattern a crafted run such as `&#0a;` yields U+0000, so a feed
  author can smuggle a NUL or another C0 control character into a title or a URL through a run that
  is **not a valid numeric reference at all**. After the fix, a malformed run produces no code point.
  The exhaustive sweep in AC 3 bounds the gain: 3,960 of 14,424 tested numeric bodies stop producing
  a character, and none starts producing one.

  What it explicitly does NOT fix, and was never intended to: a **well-formed** reference to a
  dangerous code point still decodes. Verified against the candidate fix:

  ```
  &#0;      -> U+0000    &#1;     -> U+0001    &#127;   -> U+007F
  &#xD800;  -> U+D800    &#xFFFE; -> U+FFFE
  ```

  So `decodeEntities` is not, and does not become, a sanitizer. It is a decoder that stops inventing
  characters its input did not well-formedly request. Anything that needs C0 controls, lone
  surrogates or noncharacters removed must keep doing that itself, and `src/lib/opmlExport.ts`
  already does: its `stripIllegal` helper (`XML_ILLEGAL` plus `LONE_SURROGATE`) exists precisely
  because, in the words of the comment above it, "`&#1;` survives decoding as a literal control
  byte". That comment stays true after this change and must not be edited to suggest otherwise. No
  sanitization is added here, and no caller may be relaxed on the assumption that one was.
- **FR-6.3.** The already-accepted over-decode of an entity-shaped query parameter followed by a
  semicolon (`?a=1&reg;b=2` yielding `?a=1(R)b=2`) is out of scope and is not re-litigated. It is
  documented in the OPML phase 1 Risks table, it requires the terminating semicolon, and the common
  `&copy=` and `&reg=` forms are untouched. This change neither worsens nor fixes it.

### FR-7. Performance (does not apply)

No measurable change and no budget to defend. The function keeps one regex pass over each string with
the same replacer. The tightened pattern adds one alternation branch, which is bounded and anchored
on the `#` prefix, so there is no nested quantifier and no catastrophic backtracking risk introduced.
The function runs per row during reader render, which is why it is pure and DOM-free, and it stays
that way. No caching, memoisation or batching is added, and none is warranted.

## Open questions

None that block this spec. Both fixes were decided before the spec was written: defect 2 is corrected
to U+00A0 rather than documented as intentional, and defect 1 is corrected to match the function's own
doc comment. No project tag is applied to this spec, matching the RVBD-89 bug spec that preceded it.

review-spec rounds 1 to 4 raised 5, 4, 1 and 1 blocking findings respectively. Every one was a
correction rather than a design decision, so none became an open question; all are applied and their
resolutions are recorded in the Review log below.

The advisory findings from all four rounds are logged in `docs/review-findings.md` and are
deliberately not applied. Per the pipeline's C3 rule, advisories are recorded and not looped on.

**One item is deferred rather than answered, and it is not this spec's to answer.** The production
scan in FR-2 found a single corrupted feed row. It is an **un-decoded** URL (`&amp;` left literal),
not a wrong-decode case, so it does not contradict that scan's separate finding of zero rows carrying
a control character. Its root cause predates this spec: the URL was imported before OPML phase 1
added the decode at all, so neither correction here would have produced it or would now repair it.
Repairing it is RVBD-24, needs a manual production step, and is out of scope here.

## Approval log

- 2026-08-26: Gate 1, user stories. Approved on the first round, no adjustments.
- 2026-08-26: Gate 2, acceptance criteria (all 17). Approved on the first round, no adjustments.
- 2026-08-26: Gate 3, functional requirements. Approved on the first round, no adjustments.

## Review log

- 2026-08-26, review-spec round 1: changes requested. 5 blocking, 7 advisory.
- 2026-08-26, round 1 blocking findings resolved. All five verified by running the relevant command
  before editing, so each fix rests on a measurement rather than on agreement with the reviewer:

  | Finding | Resolution | Where |
  | --- | --- | --- |
  | B1, wrong test count in AC 8's oracle | Corrected to 11 to 13, the whole-file count. Also records that `-t decodeEntities` reports 7 rather than 6, because `cleanExcerpt`'s `it('decodes entities like decodeEntities')` matches the filter, so the narrower oracle is misleading rather than tighter. | AC 8 |
  | B2, false security claim in FR-6.2 | Claim narrowed to what is true: the fix stops MALFORMED references from producing code points, and does not sanitize C0 controls or surrogates from well-formed ones. Verified that `&#0;`, `&#1;`, `&#127;`, `&#xD800;` and `&#xFFFE;` all still decode after the fix. Now names `stripIllegal` in `src/lib/opmlExport.ts` as the real defense and states that its comment stays true. No sanitization added. | FR-6.2 |
  | B3, two required edits unchecked | AC 12 now carries two oracles. Oracle 1 requires `grep -rin` and records the measurement that forces the flag (case-sensitive finds 2 sites, case-insensitive finds 3). Oracle 2 is new and requires `grep -rn "textDecode.ts:12" src` to exit 1, covering In Scope item 4. | AC 12 |
  | B4, no traceability either direction | Every story bullet now cites the criteria that prove it, every criterion from AC 1 to AC 12 opens with a "Traces to" line, and AC 13 to AC 17 are marked as infrastructure criteria that trace to no story. | User stories, AC 1 to AC 17 |
  | B5, operator story unproven at the `parseOpml` layer | Added test 3, `it('leaves a malformed numeric reference in a feed url byte-identical at import')`, in `src/lib/opml.test.ts`, with a negative control so it cannot pass by disabling the decode. AC 8, AC 9, In Scope, Constraints and AC 15 updated for the third test. | AC 8, AC 9, AC 15 |

  **One knock-on the reviewer did not ask for and a reader must not miss.** B5 adds a third test, so
  the required suite total moves from 1,099 to **1,100**. The file count stays at 72, since all three
  new tests go into existing files. AC 15, the Constraints section and the In Scope list were all
  updated together.

- 2026-08-26, review-spec round 2: changes requested. 4 blocking, 6 advisory.
- 2026-08-26, round 2 blocking findings resolved. Each was verified against the real file before
  editing:

  | Finding | Resolution | Where |
  | --- | --- | --- |
  | B6, AC 10 cites the wrong describe block | Confirmed by listing every `describe` in `src/lib/opml.test.ts` and locating the test by name: `it('decodes a whitespace-only label to real whitespace at the parser boundary')` sits inside `describe('parseOpml — XML entity decoding')`, not inside `describe('parseOpml — label and url capture')`. Citation corrected, with an explicit note that it is not the capture block. Line numbers are deliberately omitted here for the same reason In Scope item 4 removes them from the code comments. | AC 10 |
  | B7, test 3 aimed at a characterization-only block | Retargeted test 3 into `describe('parseOpml — XML entity decoding')`. The spec now quotes the file's own header comment, which reserves entity assertions for the block the decode change adds, so a later reader cannot re-file it by accident. | AC 8 |
  | B8, folder-gate story unproven | Added one assertion to AC 10's existing test: `expect(nbsp?.[0]?.folder?.trim()).toBeFalsy()`, mirroring `runOpmlImport`'s `entry.folder?.trim()` gate. Measured on the real gate expression: falsy for U+0020 and for U+00A0, so the assertion must hold both before and after the fix. Its limit (it mirrors the gate rather than invoking `runOpmlImport`) is stated rather than glossed. The story's citation was rewritten to stop crediting AC 7. Adds no test, so the 1,100 total is unchanged. | User stories, AC 10 |
  | B9, false parenthetical in AC 12 Oracle 2 | Confirmed `src/lib/opmlExport.ts` contains no line citation at all, and that `textDecode.ts:31,41` and `textDecode.ts:35-36` live in two `docs/plans/` files. Parenthetical corrected to name the real locations and tie them to AC 14's leave-alone rule. Oracle widened to `grep -rn "textDecode\.ts:[0-9]" src`, which is strictly stronger: the repo-wide count under `src` is exactly 2, both already in scope, so there is no over-match risk, and the wider form still catches a comment rewritten to cite a different line. | AC 12 |

- 2026-08-26, review-spec round 3: changes requested. 1 blocking, 6 advisory.
- 2026-08-26, round 3 blocking finding resolved:

  | Finding | Resolution | Where |
  | --- | --- | --- |
  | B10, FR-2 names the wrong fields, and FR-1.4's "no migration" rests on it | Confirmed by reading `runOpmlImport`: it parses `entry.title` and never writes it, so `subscriptions.title` is not written by this path at all. FR-2 now carries a verified field table naming `feeds.url`, `feeds.canonicalUrl`, `feeds.title` and `folders.name`, and separates the two defects instead of reasoning only about nbsp: defect 2 is cosmetic, defect 1 can write a control character into a fetch target and a dedupe key, where a re-import creates a second feed row rather than repairing the broken one. The backfill question is answered by a read-only production query rather than by assertion, and FR-1.4 now points at that measurement instead of claiming there is nothing to migrate. | FR-1.4, FR-2 |

  **The production check ran, and its result is the load-bearing part.** Across all 55 production
  feed rows, **0** carry a C0/DEL or any non-ASCII character in `url`, `canonicalUrl` or `title`, so
  defect 1 has corrupted nothing and no backfill ships with this change.

  **It did surface RVBD-24's row, and the root cause is related but NOT the same.** One row holds
  `&amp;` un-decoded in both `url` and `canonicalUrl`. That is the absence of any decode, not a wrong
  decode: the row was created 2026-07-25, five days before OPML phase 1 added `decodeEntities` to the
  parser. Neither correction in this spec would have produced it or would now repair it. It reports
  `lastStatus` 200 and `consecutiveFailures` 0, so no health signal shows it, and no feed exists at
  its decoded twin URL yet, so the duplicate hazard is real but unfired. Recorded in FR-2 and left to
  RVBD-24.

- 2026-08-26, review-spec round 4: changes requested. 1 blocking, 4 advisory.
- 2026-08-26, round 4 blocking finding resolved:

  | Finding | Resolution | Where |
  | --- | --- | --- |
  | B11, Open questions restates B10 as if still outstanding | Deleted the stale block. It reintroduced a resolved finding immediately after the section says there are none, and immediately above a Review log row recording it fixed, so the spec contradicted itself twice on one screen. The RVBD-24 deferral paragraph was kept: it is independently verified content, not part of the restatement. | Open questions |

  Also taken, both offered as optional: the section now opens "None that block this spec", since the
  deferred RVBD-24 item is genuinely not a question this spec can answer; and the deferral paragraph
  now says the corrupted row is **un-decoded** rather than wrongly decoded, so it cannot be misread
  against FR-2's separate "0 rows carrying a control character" result. The section's own round tally
  was updated from three rounds to four, which the deletion would otherwise have left stale.

- 2026-08-26, review-spec round 5: approved. 0 blocking, 1 advisory. Every recorded measurement
  reproduced against the current tree and the live database, including all five specific facts about
  the RVBD-24 row. Ten blocking findings were raised across five rounds and every one was a factual
  correction rather than a design argument, which is what let the rounds converge.
