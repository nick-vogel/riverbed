---
title: Phase 3 — article sheet containment and end-of-list paging (RVBD-12, RVBD-13)
status: approved
jira: RVBD-84
spec: ../../specs/riverbed-reading-experience.md
phase: 3
created: 2026-08-21
updated: 2026-08-24
---

# Phase 3 — article sheet containment and end-of-list paging (RVBD-12, RVBD-13)

Two defects in the open article sheet.

**The first one's mechanism is the sheet's OWN yield rule, not the browser's horizontal scrollbar,**
and the difference decides what step 5's mutations can prove. `ReaderArticleSheet.tsx`'s `onTouchEnd`
walks the ancestor chain from the touched element upward and returns the moment one ancestor reports
`scrollWidth > clientWidth + 1`, on the stated principle that "a horizontal gesture that began inside
something which scrolls sideways belongs to that thing, not to the sheet". The walk is
`while (scroller && scroller !== e.currentTarget)`, so it stops BEFORE the panel and the panel's own
`overflow-x` never enters that decision, whatever it is set to. What does enter it is every element between the touch
point and the panel: an unconstrained embed inside `[data-testid="article-content"]` makes that div
and `[data-testid="article-view"]` report horizontal overflow, the walk hits one of them, and the
handler returns before it ever reaches `navigateSheet`. The gesture is not scrolled away, it is
yielded away. Everything in this phase that claims to prove something about the gesture is written
against that mechanism.

Separately, a forward swipe at the end of Recently Read dead-ends, because `navigateSheet`'s history
branch returns at `if (targetH < 0 || targetH >= hist.length) return`, before the `closeAtEnd` check
the unread branch honours.

Both are three ACs in one gate file, `scripts/gate-sheet-swipe.mjs`, which is why they are one phase.

**Written against the live code, not against the spec's summary of it.** Every assertion string below
is quoted VERBATIM and in full from `scripts/gate-sheet-swipe.mjs` as it now stands, so step 5 can
name each one without paraphrasing it. Two consequences, both learned the hard way in this phase:
**never truncate a quoted string with an ellipsis**, because step 5 then names an assertion that does
not exist; and where a string this phase RENAMED has to be discussed under its old name, mark it as
superseded at the quote rather than leaving it to look current.

**Check the quotes mechanically after any gate edit rather than by eye.** A `grep -c -F` loop over
every string this file quotes takes seconds and has caught five mismatches in one pass, three of them
in strings this plan itself had specified. The gate is the source of truth for the wording; the plan
follows it.

**Assertion naming, in two rules and not one.** A NEW assertion of this phase is prefixed `(AC 10)`,
`(AC 11)` or `(AC 12)`, never a bare number: the file's existing `(16)` means reader-v3's AC 16, a
different spec's numbering that happens to live in the same file, and a bare `(10)` beside it would
read as a third thing. The `AC ` prefix follows two sibling gates, cited by PREFIX rather than by
quoted string so that a sweep of this file against `gate-sheet-swipe.mjs` does not flag them as
missing: `gate-demo-reading.mjs` opens assertions `AC 13:` and `gate-optimistic-settings.mjs` opens
them `E (AC 18):` (both verified in those files 2026-08-23).

Second rule, for preconditions: **a precondition prefixed `(AC N)` makes a claim of its own about
AC N; otherwise it takes the guarded assertion's prefix.** That is review round 2's wording and it
replaces a narrower one of mine, "a precondition inherits the prefix of the assertion it guards,
whatever that prefix is", which was fitted to the single disputed case and contradicted by three
preconditions already in the gate: two are `(AC 11)` while their messages name the `(16)` plain pair
they guard, and one carries no prefix at all. Both wordings settle that case the same way, which is why
the liveness precondition in front of
`'(16) a swipe from Recently Read pages to the next history item'` is itself prefixed `(16)` and is
correct: it makes no new claim about this spec, so it takes what it guards, and the pair reads as one
unit in the output. Code review round 1 read the shipped strings as a violation of a rule that was
under-specified rather than wrong; the gate had it right both times.

Closes child issues: **RVBD-12**, **RVBD-13**.

## AC ledger

**Closes in this phase:** AC 10, AC 11, AC 12.

**Closed already:** AC 1, 2, 3, 27 (pre-deploy half), 29 (phase 1); AC 5, 6, 7, 8, 9, 26 (phase 2).

**Open for later phases:** AC 17, 18, 19 (phase 4); AC 13, 14, 15, 16 (phase 5); AC 20, 21, 22, 28
(phase 6); AC 23, 24, 25 (phase 7).

## Steps

### Step 1 — The overflowing fixture and AC 10's five assertions, both written before the fix

The fixture and the assertions land TOGETHER, in their final form, against the unfixed build. This is
phase 2 step 1's pattern (write the rewritten test, watch it red, then implement), and it is the
answer to what becomes of the "before" reading: **nothing is committed in a `>` form that has to flip
later.** The committed panel assertion is `scrollWidth === clientWidth` from the moment it is written,
it is RED in this step, and the pre-fix numbers reach the record through the assertion's own failure
message, which prints both values. There is no transient assertion and no assertion that a later step
edits.

**The fixture item.** A SIXTH item in the existing five-item loop's style, seeded after it with the
same `POST /items` plus `PATCH /items/:id` shape the loop uses (`extractionStatus: 'ok'`,
`extractedHtml`, `extractedAt`). Its `publishedAt` is **`2026-05-01T12:00:00.000Z`**, and the date is
chosen from the sort rather than from a guess. **Read the sort, THEN guard the placement mechanically;
an earlier revision of this step said "do not reason further about the sort order" and left the
guarding to the preconditions alone, which is exactly how the placement defect below got in.**

`UNREAD_SORT` in `src/lib/unreadOrder.ts` is `-publishedAt`, newest first, with a `-createdAt`
tiebreak the Mongo adapter appends (which never engages here, because all six fixture dates are
distinct). The gate's loop seeds `2026-05-0${i + 1}T00:00:00.000Z` for `i` of 0 to 4 and then marks
items 3 and 4 read, so the unread list is three plain items at `05-03`, `05-02`, `05-01`, in that
order. `2026-05-01T12:00:00.000Z` therefore places the overflowing item at **index 2 of the four
unread rows**, between item 1 and item 0, with a plain item both first and last.

Index 2 is the only free slot, and the three preconditions below are the executable form of that:
index 0 is the row `openFromList()` opens, index 1 is the row the plain pair PAGES ONTO, and index 3
is the row the at-end case needs.

**Nothing sanitises the fixture's HTML on the way to the sheet**, verified 2026-08-23:
`src/app/app-items.$id.open.ts` returns `html: item.extractedHtml` verbatim for an item whose
`extractionStatus` is `'ok'`, and `ArticleView` hands that straight to `dangerouslySetInnerHTML`. The
iframe the fixture writes is the iframe the sheet renders.

**The body, in this order, and the order is load-bearing:**

1. An ordinary `<p>` long enough to fill at least two lines. **It is FIRST so that step 3 has a swipe
   origin that is not inside a scroll box.** Every other element in this body is one the AC 10
   assertions read, and the two wide boxes among them yield a swipe that starts inside them by design,
   so this paragraph is the only origin that tests plain-prose paging.
2. `<iframe width="1200" height="180" title="Wide embed"></iframe>`,
   `<video width="1200" height="180"></video>` and `<object width="1200" height="180"></object>`, all
   with NO `src` or `data`. Nothing to fetch, no dependency on the app's CSP `frame-src`, and an empty
   iframe or object still lays out at its attribute width.

   **Coverage, measured per element rather than argued from the selector list: this fixture exercises
   TWO of the four selectors, `iframe` and `object`.** Two earlier revisions got this wrong in
   opposite directions, first claiming two by analogy and then claiming one by excluding `object`
   without testing it.
   - `iframe` and `object` are BOTH real offenders. Tailwind's preflight puts them in its
     `img, svg, video, canvas, audio, iframe, embed, object { display: block }` list but NOT in
     `img, video { max-width: 100%; height: auto }` (verified in `node_modules/tailwindcss/preflight.css`),
     so an uncapped one is 1200px wide in the sheet. Measured on `<object>`: `1200x180` with no rule,
     `334x180` with the shipped `max-w-full`, and `334x150` with `max-w-full` plus `h-auto`, which is
     the same regression F pins on the iframe. **This was the one defect none of the first six
     mutations caught**, which is why mutation 7 exists.
   - `video` was never an offender, and the reason is NOT the one this file gave for two revisions.
     See the note below; the selector is kept and unfalsifiable.
   - `embed` cannot be exercised by any fixture of this shape: an `<embed>` with no resource lays out
     at 0x0 in all three variants, rule or no rule. Recorded as a gap, not as coverage.

   **Fallback** if headless Chrome does not honour the width attribute (step 1's red run is where that
   shows up, as assertion C passing when it should fail): give the elements `style="width:1200px"`
   instead, and record the substitution.

   **`[&_video]:max-w-full [&_video]:h-auto` is DEAD in both surfaces this repo has, kept anyway, and
   carries no mutation row.** It goes on the same list as part (b) of step 2, in the same terms, for
   the same reason. What caps the video is Tailwind's UNSCOPED preflight, `img, video { max-width:
   100%; height: auto }`, which needs no ancestor and applies in `document.body` itself. It is NOT
   `src/globals.css`'s scoped `[data-frontend] img, svg, video` block, which this file credited at five
   sites and which cannot select the element at all: the sheet portals to `document.body`
   (`portalContainer: () => document.body` in `reader/adapter.ts`, verified) and `data-frontend` is a
   `div` INSIDE body, so the sheet renders outside that scope on every open (`sheetParent: "BODY"`,
   measured, with `inDataFrontend: false` for both embeds). A four-host isolation run puts it beyond
   argument: `video` and `img` are capped in all four hosts including bare `document.body`, while the
   `iframe` is capped only under `ARTICLE_PROSE_CLASS`. **The follow-up this file used to name is
   RETIRED**, not deferred: it proposed proving the selector with "a `<video>` rendered outside
   `[data-frontend]`", and the sheet is already outside `[data-frontend]`, where the video is capped
   without the selector, so that experiment would prove nothing it does not already show. Keep the two
   classes as a deliberate belt against a future Tailwind preflight that drops the `video` cap, do not
   hunt for a mutation that reds them, and do not delete them for being unfalsifiable.
3. A `<p>` carrying a single unbroken 120-character URL, the third offender AC 10 names.
4. A `<table>` wide enough to exceed the column (about 20 single-row cells).
5. A `<pre><code>` holding one unbroken 200-character line.

**THREE placement preconditions, asserted rather than reasoned**, all immediately after the fixture is
created and the list has rendered:

- `'(AC 11) precondition: the plain-item paging assertions still open a PLAIN item, not the overflowing one'`
  asserts that the first `[data-testid="unread-item"]` row's `data-item-id` is not the overflowing
  item's id. `openFromList()` clicks `.first()`, so without this the new fixture could silently become the
  subject of the file's existing `(16)` assertions and step 3's control would prove nothing.
- `'(AC 11) precondition: the overflowing item is not the SECOND unread row either, so the plain pair RETURNS from a plain article'`
  asserts that `nth(1)`'s `data-item-id` is not that id. No apostrophe in the string, deliberately:
  the file quotes its assertion messages in single quotes.
- `'(AC 11) precondition: the overflowing item is not the LAST unread row, so a forward swipe on it must page rather than close'`
  asserts that the last row's `data-item-id` is not that id either. If it were last, step 3's paging
  assertion would fail against a correct build, because a forward swipe past the end closes the sheet
  by design.

**Why three and not two, and do not delete the middle one as redundant.** The pre-existing plain pair
is TWO swipes, not one: `'(16) a left swipe pages to the NEXT article'` fires from index 0, and
`'(16) a right swipe pages back to the PREVIOUS article'` then fires from **whatever the first half
landed on**, which is index 1. A first-and-last guard leaves index 1 open, and this is not
hypothetical: the plan first specified `2026-05-02T12:00:00.000Z`, which put the fixture exactly
there, and the implemented step 1 went red three times rather than twice, deterministically, with
`elementFromPoint(60, 350)` resolving to a `<p>` reporting `scrollWidth` 1200 against `clientWidth`
334 and the yield walk refusing the return swipe. The lesson generalises past this fixture: a
placement guard must name the subject of **every** pre-existing gesture in the file, not the ends of
the list.

Nick's decision (2026-08-23) on that red: move the fixture, do not accept the third red as another
before value. The pre-existing assertion's message claims plain paging, so leaving it to fail against
the overflowing article would make it a message that overstates its predicate, and it would read green
after step 2 either way.

**One collateral edit the fixture forces, and it is in a currently green block.** The file reaches its
at-end case by swiping left exactly twice from the first article, which lands on the last of THREE
unread items. A sixth item makes four unread and that walk stops one short, redding the at-end
precondition, then named `'(16) precondition: paged to the LAST unread article before swiping past it'`
and SUPERSEDED by this step's rename below, for a reason that has nothing to do with this phase.

**Replace the walk with a direct open of the last row**, not with a longer walk. Read `lastListedId`
where the file reads it today, then reach that article with the same `openRowById(lastListedId)`
helper the AC 10 block uses, and let the existing precondition assertion compare `sheetItemId()`
against `lastListedId` as its oracle. The assertion's wording moves from "paged to the LAST unread
article" to "opened the LAST unread article", which is a deliberate rewrite and not a tidy-up: a
message that says "paged" while the setup opened is the message-overstates-predicate shape this lane
keeps finding.

**Why a walk is the wrong shape here at all, whatever its cap.** The walk is SETUP for the at-end
close, not the thing under test; forward paging is already asserted by the plain pair, and paging
across the overflowing article is step 3's H. But the walk has to cross the overflowing article at any
middle placement, and pre-fix that crossing is yielded. It does eventually get through, and the
mechanism is an accident worth writing down so nobody relies on it: a yielded swipe is not prevented,
so the browser pans the panel sideways instead, and after a hop or two the fixed `x = 300` origin
falls outside `article-view` and lands on the panel itself, which the yield walk never examines,
so the next swipe pages. The implementer measured that as three hops, stable across three runs and
inside a cap of six. **Green by luck is still luck**, and it makes step 1's own before-run depend on
the defect step 2 removes. A direct open depends on nothing: it is deterministic pre-fix and post-fix,
at any placement, and it survives the next reseeding without a cap to tune.

**What this leaves pre-fix, which is the claim the verification below rests on:** no swipe anywhere in
step 1's run starts on the overflowing article. The plain pair works on indices 0 and 1, the at-end
case opens index 3 directly and swipes off the end from a plain article, the backward case is index 0,
and the Recently Read block never sees the fixture at all. The only pre-fix reds are B and C.

**The six committed assertions (AC 10).** **A to E land in THIS step and F lands with step 2's fix**,
because F guards that fix's own `h-auto` asymmetry and there is nothing for it to say before the fix
exists; it is therefore not part of this step's assertion count below. All are taken with the
overflowing item open, reached by
clicking its row by `data-item-id` rather than by position.

| # | Assertion string | What it reads |
|---|---|---|
| A | `` `(AC 10) precondition: the overflowing fixture rendered all six elements the AC 10 assertions read (iframe ${acIframes}, object ${acObjects}, video ${acVideos}, table ${acTables}, pre ${acPres}, url ${acUrls})` `` | inside `[data-testid="article-content"]`: one each of `iframe`, `object`, `video`, `table` and `pre`, plus the 120-character URL present in `innerText`. Without the URL count, the URL half of C would be vacuously green if the fixture ever lost it. **A is a fixture-integrity precondition and NOT a claim that all six overflow**, which is why its message says "the six elements the AC 10 assertions read" rather than "offenders": only the `iframe` and the `object` ever escaped containment. The `<video>` is capped by Tailwind's unscoped `img, video { max-width: 100% }` preflight, the URL wraps under `break-words`, and the `table` and `pre` are contained on purpose and belong to D and E. A counts all six so that any one of them silently leaving the fixture is visible |
| B | `` `(AC 10) the sheet panel does not overflow horizontally (scrollWidth ${sw}, clientWidth ${cw})` `` | `scrollWidth === clientWidth` on `[data-testid="article-sheet"]`, which IS the panel and the scroll container (its className carried `overflow-auto` when this assertion was written and carries `overflow-y-auto overflow-x-hidden` after step 2; it is the scroll container either way, which is what the assertion rests on) |
| C | `` `(AC 10) nothing in the article body reports horizontal overflow except its own contained scroll boxes (offenders: ${found.join(', ') || 'none'})` `` | `scrollWidth <= clientWidth + 1` on `[data-testid="article-view"]`, on `[data-testid="article-content"]`, and on every descendant of `article-content` that is not itself a scroll box and does not sit inside one. The message lists each failing element as `tag scrollWidth/clientWidth` |
| D | `` `(AC 10) the wide table still scrolls inside its own box (scrollWidth ${sw} > clientWidth ${cw}, overflow-x ${ox})` `` | on the `<table>`: `scrollWidth > clientWidth` AND computed `overflow-x` is `auto` or `scroll` |
| E | `` `(AC 10) the wide code block still scrolls inside its own box (scrollWidth ${sw} > clientWidth ${cw}, overflow-x ${ox})` `` | the same pair on the `<pre>` |
| F | `` `(AC 10) the embeds keep their declared height, and only the ratio-deriving one scales (iframe ${iframeW}x${iframeH}, object ${objectW}x${objectH}, 150 would be the h-auto regression on either; video ${videoW}x${videoH}, expected about ${videoExpectedH} and never the declared 180)` `` | `iframeH === 180 && objectH === 180 && videoH !== 180 && Math.abs(videoH - videoExpectedH) <= 2`. BOTH ratio-blind embeds are pinned, since `object` reproduces the regression at `334x150` exactly as the iframe does. The video's expected height is DERIVED from its own rendered width (`Math.round((videoW * 180) / 1200)`) rather than hard-coded, so the 2px tolerance covers layout rounding and cannot hide a wrong width, and `videoH !== 180` is a SEPARATE term rather than a consequence of the tolerance: a build that lost the width cap would otherwise pass while its own message read "never the declared 180". Reads `iframe 334x180`, `object 334x180` and `video 334x50` on a correct build |

**C is the embed and long-URL assertion, and it reads `scrollWidth`, NOT `getBoundingClientRect()`.**
A border-box reading was tried in an earlier revision of this plan and it is wrong twice over, so it is
recorded here rather than left for someone to re-propose. It is red forever: `getBoundingClientRect()`
reports an element's own layout box and is unaffected by any ancestor's `overflow`, which changes what
is painted and what is scrollable and nothing about descendant geometry. The `<tr>` spanning the wide
table's cells and the `<code>` holding the unbroken line under `white-space: pre` both lay out at their
full intrinsic width no matter how correctly their `<table>` and `<pre>` boxes are capped, and
`ARTICLE_PROSE_CLASS` declares no width rule for `tr`, `td` or `code` (its only `pre code` rules are
`rounded-none`, `bg-transparent`, `p-0` and `text-inherit`). It also MISSES the long URL: a block-level
`<p>` keeps its containing block's width however far an unbroken word sticks out of it, so the offender
C exists for would not move the number at all.

`scrollWidth` is the right quantity for a second reason: it is the same one the sheet's yield walk
reads. C failing means the gesture is stealable, which is what ties AC 10 to AC 11 rather than leaving
them two unrelated readings.

**The exclusion rule, and the one thing it must not be allowed to exclude.** Skip an element whose own
computed `overflow-x` is `auto` or `scroll`, because it is a contained scroll box and D and E own it,
and skip anything with such an ancestor below `article-content`, because a box that is allowed to
scroll is allowed to hold content wider than itself. **The predicate is `['auto','scroll'].includes(overflowX)`
and NOT `overflowX !== 'visible'`, which is what it said until code review round 1's advisory.** The
looser form exempted `hidden` and `clip` boxes as well, and those are precisely not contained scroll
boxes: C's message promises "except its own contained scroll boxes" while its predicate was waving
through the clipped ones. The tightening is why mutation 2 now reds C as well as E; see step 5.
`[data-testid="article-view"]` and
`[data-testid="article-content"]` are measured UNCONDITIONALLY, outside that rule. That is deliberate:
they are the two elements the yield walk actually hits, and without the exception a "fix" that put an
`overflow` rule on the prose root would exempt itself from its own check. Inline elements report `0`
for both `scrollWidth` and `clientWidth`, so they neither fire nor mask anything.

**How C reads each of the four elements it is responsible for**, since a scoping rule written
carelessly would drop one of them. Two of the four are real offenders and two are controls:

- **The uncontained `iframe`.** A replaced element does not report its own overflow, so C catches it at
  its PARENT: `article-content` holds a 1200px child inside a 334px column and reports the difference,
  and `article-view` reports it one level up. RED at step 1, GREEN once part (a) lands.
- **The `video`.** NOT an offender in this fixture, measured: Tailwind's unscoped preflight caps
  `img, video` at `max-width: 100%` wherever they render, including inside a sheet portalled to
  `document.body`, so it never widened anything. C's offender list names two `div`s because those are
  the two PARENTS an escaping embed is caught at, not because two embeds escaped; one embed and two
  would print the same pair.
- **The `object`.** An offender exactly like the iframe, and caught the same way at the same two
  parents: the preflight gives `object` `display: block` but no `max-width`, so an uncapped one is
  1200px wide. It was NOT in the fixture at step 1, so it is absent from that step's recorded before
  values; it was added in review round 2 after being excluded on an untested claim. Mutation 7 is what
  makes its containment non-vacuous, since by the time it entered the fixture the rule already held.
- **The unbroken 120-character URL.** Caught on its OWN `<p>`, which is in scope because a paragraph is
  not a scroll box and does not sit inside one. Its `scrollWidth` exceeds its `clientWidth` exactly
  when the word does not wrap. **This one is GREEN on both sides of the fix**, because
  `ARTICLE_PROSE_CLASS` already carries `break-words` and the URL already wraps today. C is that rule's
  regression guard, not a defect this phase repairs, and saying so is the difference between an
  assertion that proves something and one that is quietly vacuous.

So C reads RED at step 1 and GREEN after step 2, for the embed reason alone, exactly as B does. It is
mutation-covered as well: step 5's mutation 1 reds C along with the paging assertion, which is what
keeps its exclusion rule honest.

**D and E need BOTH halves, and the two halves catch two different mis-fixes.** They are not one
reading with a spare.

The **computed-`overflow-x` half** catches CLIPPING. `scrollWidth` cannot: an `overflow: hidden` box
reports the full content extent, an `overflow-x: clip` box reports it too, and so does a plain
`visible` one. Measured in the gates' own headless Chromium (149.0.7827.55, 2026-08-23), 300px boxes
holding a 1200px child: `clip` alone computes to `clip / visible` and still reports `1200 / 300`;
`hidden` reports `1200 / 300`. **No value of `overflow-x` collapses `scrollWidth`**, because
`scrollWidth` reports the element's scrolling AREA, which every box has, and not the presence of a
scroll container. That is the same property assertion C leans on when it catches a 1200px embed at
`article-content`, a `visible` box, so the plan cannot have it both ways: if `scrollWidth` ignored
non-scrolling boxes, C would read nothing at all.

The **`scrollWidth` half** catches the opposite mis-fix, WRAPPING. A `<pre>` given
`whitespace-pre-wrap` has no horizontal overflow left to scroll, so it computes a perfectly correct
`overflow-x: auto` over content that no longer exceeds it (measured: 334/334). The computed style
alone would pass that, and the content would be reformatted rather than contained.

**An earlier revision of this paragraph claimed `clip` collapses `scrollWidth`, and step 5's mutation
run disproved it** (`[&_pre]:overflow-x-clip` red E at `scrollWidth 1492 > clientWidth 334,
overflow-x clip`, caught on the style half alone). The ban on `clip` stands for a different reason; see
step 2.

**F exists because A to E read WIDTHS and nothing else, and a containment rule can wreck a height.**
Every assertion above this one is blind by construction to an embed rendered at the wrong height: the
`h-auto` regression step 2 warns about produces a perfectly contained 334px-wide iframe that is 150px
tall instead of 180, and B, C, D and E all stay green through it. F is the only reading in the file
that would notice, which is why step 5 gives it two mutations of its own, one per ratio-blind embed.
It pins the element types APART rather than asserting one rule for all of them: the iframe and the
object must each keep their declared `180` exactly, since nothing scales them, while the video must
scale to its declared ratio at whatever width it was given and must NOT sit at the declared `180`,
which would mean it had been stretched. The video's expected height
is DERIVED from its own rendered width (`Math.round((videoW * 180) / 1200)`), so the 2px tolerance
covers layout rounding and cannot hide a wrong width; a hard-coded `50` would have passed against a
video that was the wrong width for a compensating reason.

**Verification:** run the gate under the phase environment and capture the exit code directly
(`node scripts/gate-sheet-swipe.mjs; echo $?`), never through a pipe or an `if`. Expected: exit `1`
with **18 assertions, 16 `ok:` and exactly two `FAIL:`, those two being B and C**. The count is stated
because "B and C red" alone was satisfied by a run that also red a third assertion, and a reader
scanning for the two named failures would not have noticed the extra one. The arithmetic, so the
number can be checked rather than trusted: the first implemented run printed 14 `ok:` and three
`FAIL:`, this amendment turns the third red green and adds one assertion (the new SECOND-row
precondition), giving 18 and 16. **This count is the file AT THE END OF STEP 1 and it does not move
later**: steps 3 and 4 add assertions, including the three liveness preconditions, so the phase's final
green total is higher. Take that final number from the gate's own output rather than from this file,
which does not state it. A, D and E are green
already, because the `pre` and `table` rules exist today and the fixture rendering is not what this
phase changes; every pre-existing assertion in the file is green, including both halves of the plain
pair and the rewritten at-end setup. A red anywhere else means this
step broke something it should not have. Record B's printed `scrollWidth`/`clientWidth` pair and C's
printed offender list in the execution log: those two lines are the before value, and they are the only
place the pre-fix `>` reading is kept.

**Files touched:** `scripts/gate-sheet-swipe.mjs`

### Step 2 — Contain the embeds and forbid horizontal overflow at the sheet body (AC 10)

The fix has two independently-landable parts. They are named (a) and (b) here because step 5's
mutation table reverts (a) alone and says why (b) cannot be reverted usefully.

**(a) Embed containment in `ARTICLE_PROSE_CLASS` (`src/app/_frontend/reader/shared.ts`).** The class
already carries the `pre`, `table` and `break-words` rules, and their comments already state the
principle: anything that can be wider than the column scrolls INSIDE its own box rather than widening
the article. What it has no rule for is embeds. `grep -n "iframe" src/app/_frontend/reader/shared.ts`
returns nothing today. Add width containment for `iframe`, `video`, `object` and `embed`.

**`max-w-full` on all four; `h-auto` on `video` ONLY, and the asymmetry is measured rather than
stylistic.** The obvious move is to copy the `img` rule wholesale (`[&_img]:max-w-full
[&_img]:h-auto`), and it is wrong on three of the four. Only `img` and `video` derive an
`aspect-ratio` from their `width`/`height` content attributes; `iframe`, `object` and `embed` compute
`aspect-ratio: auto` whatever their attributes say, so `height: auto` on those three falls back to the
default replaced-element height of 150px and throws the author's declared height away. Measured: an
ordinary YouTube embed rendered 334x150 instead of 334x315. The four strings are therefore
`'[&_iframe]:max-w-full'`, `'[&_object]:max-w-full'`, `'[&_embed]:max-w-full'` and
`'[&_video]:max-w-full [&_video]:h-auto'`. **Do not "complete" the pattern by adding `h-auto` to the
other three.** No static class reaches the declared ratio for them: `aspect-ratio: attr(width) /
attr(height)` needs CSS Values 5 advanced `attr()`, which Chromium has and Safari and Firefox do not,
so it would be browser-dependent breakage. Keeping the author's declared height is the honest minimum
and is what AC 10 asks for. AC 10 does not regress under this shape: every column reading is
`scrollWidth 334 / clientWidth 334, contained`, against `OVERFLOWS` before.

**This step also adds assertion F**, the height reading in step 1's table, because nothing in A to E
would notice the regression this asymmetry exists to prevent: an iframe or object given `h-auto` is
still perfectly contained at 334px wide and simply 30px shorter than the author asked for. F belongs
here rather than in step 1 because it has nothing to measure until the containment rules exist.

The rules live in
`ARTICLE_PROSE_CLASS` rather than in the sheet so the demo's article view inherits them; `/demo`
renders `ArticleView`, the same module the sheet renders.

**(b) The sheet body forbids horizontal overflow (`ReaderArticleSheet.tsx`).** The
`DialogPrimitive.Content` className is `overflow-auto` today. It becomes `overflow-y-auto` plus
`overflow-x-hidden`. **Do not use `overflow-hidden` wholesale**: that same element is the sheet's
vertical scroller, and clipping the y axis makes long articles unreadable. **Do not use
`overflow-x-clip`** either, here or anywhere below the panel. The reason is NOT that it would defeat
the gate: assertions B and C read the same under it, measured both ways in step 5 (a clipped `<pre>`
still reported `1492 > 334`, and a clipped panel with the embeds released still red B at
`1220 / 374`). It is banned on two grounds that no assertion covers, both from the same probe, four
300px boxes each holding a 1200px child in the gates' own headless Chromium (149.0.7827.55,
2026-08-23), reading `getComputedStyle`, then setting `scrollLeft = 500` and reading it back:

1. **A `clip` box is unreachable by any means.** `clipAlone` (computed `clip / visible`) refuses
   `scrollLeft = 500` and stays at `0`; every `hidden` box in the probe took it and read back `500`.
   So `hidden` still leaves clipped article content reachable programmatically, by find-in-page and by
   assistive tech, while `clip` loses it outright, which on an article body is content destroyed rather
   than contained. This is also the honest reason the `pre` and `table` rules scroll rather than clip,
   so it strengthens D and E's design rather than sitting beside it.
2. **On this element it would not even mean what it says.** When one axis is `clip` and the other is
   neither `visible` nor `clip`, the `clip` computes to `hidden`. The panel carries `overflow-y-auto`,
   so `clipWithAutoY` read back as `hidden / auto`, byte-identical to `hiddenWithAutoY`. The class
   would silently be a different rule from the one written, and a rule that lies about itself in a file
   the next reader will grep is worse than the rule it replaces.

**Cite the measurement, never a spec section, and expect to be argued with.** The documentation
disagrees with itself on point 2: MDN's formal-definition line for `overflow-x` matches the
measurement, while the prose gloss on that same page and a summary of the CSS Overflow 3 editor's draft
both state the opposite. Anyone revisiting this should re-run the probe rather than adjudicate two
prose sources, which is also why the numbers are written down here instead of a link.

**(b) is a backstop and it has no red assertion of its own. That is recorded, not overlooked.** Two
reasons, both from the code: the yield walk stops before the panel, so (b) sits on the one element
that can never steal the gesture; and once (a) contains the embeds, nothing in AC 10's four offenders
escapes any ancestor, so (b) has nothing left to catch under this fixture. It stays because the spec
requires it and because it bounds the offenders nobody enumerated (a widget, an absolutely positioned
element, a prose rule this class has not grown yet). Do not go hunting for a mutation that reds it,
and do not delete it for being unfalsifiable.

**Verification:** assertions A to F all green with the overflowing item open, and every pre-existing
assertion in the file still green. The gate exits `0`.

**Files touched:** `src/app/_frontend/reader/shared.ts`,
`src/app/_frontend/reader/ReaderArticleSheet.tsx`

### Step 3 — The GESTURE, not just the layout (AC 11)

Two assertions, in this order, on the overflowing item, plus a precondition for each. The order saves
a re-open and, more importantly, makes the pair discriminating: the first shows a swipe on this
article CAN be a no-op, so the second passing is not "any swipe here pages".

**Both reach the article through `openRowById(overflowId)`, so neither depends on where the fixture
sits in the list**, confirmed against the implemented helper rather than assumed: it navigates to
`/reader` and clicks `[data-testid="unread-item"][data-item-id="…"]`. Step 1's index-2 placement is
still load-bearing for H, but only through the third and last preconditions: H needs a next article to
page ONTO, which is why the fixture must not be the last row.

**The swipe origin is computed from the DOM, never assumed.** `swipe()` already takes explicit
coordinates, so it needs no change, but the file's other horizontal swipes all pass the same fixed
`(300, 350) -> (60, 350)` pair, and reusing that here is the defect this step exists to avoid.
`changedTouches[0].target` stays pinned to the element under the TOUCHSTART point for the whole
gesture, so the yield walk is keyed to where the swipe STARTS. A fixed origin on a taller article
lands wherever the fixture's height happens to put it: inside the wide `<table>` or the wide `<pre>`
it reads as a containment bug when containment is correct, and above or below the offending content it
passes without the gesture ever meeting the offenders.

**(J) The wide box keeps its own gesture.**

1. `scrollIntoViewIfNeeded()` on `[data-testid="article-content"] pre`, then read its `boundingBox()`.
2. Origin: 10px inside its right edge, at its vertical middle.
3. `'(AC 11) precondition: the swipe origin is INSIDE the wide code block'`, which asserts that
   `elementFromPoint` at that point resolves to the `<pre>` or a descendant of it.
4. Swipe 240px left from there, then assert
   `'(AC 11) a swipe that STARTS inside the wide code block does not page; the box keeps its own gesture'`,
   reading `sheetItemId()` as unchanged.

**What J guards, corrected against step 5's measurements.** An earlier revision called J the
gesture-level half of the contain-versus-clip question, on the reasoning that a clipped code block
would leave nothing for the walk to yield to. That is false and the mutation run proved it: under
`[&_pre]:overflow-hidden` the `<pre>` still reports `scrollWidth > clientWidth + 1`, so the walk still
yields and **J stayed green**, correctly. Clipping is E's style half to catch, not J's.

What J actually guards is the class of fixes that remove the horizontal overflow from the box instead
of containing it: wrapping the code, shrinking it to fit, collapsing the table's layout. Under any of
those, the yield walk finds nothing to yield to and a drag inside the code block pages the article out
from under the person trying to read it. Step 5's mutation 3 is that fix, and it is the only thing that
reds J, which is what keeps J from being an unfalsified assertion. J also remains H's control: it is
the evidence that a swipe on this article CAN be a no-op, so H passing is not "any swipe here pages".

**(H) An overflowing article still pages.**

1. Reset the panel's scroll (`scrollTop = 0` on `[data-testid="article-sheet"]`) and **re-measure**.
   Do not reuse the box read before step J scrolled the panel; touch coordinates are viewport
   coordinates and the earlier numbers are stale.
2. Origin: the FIRST `<p>` inside `[data-testid="article-content"]`, 10px inside its right edge, at its
   vertical middle. That paragraph is a block box, so a point inside its border box hit-tests to it
   whether or not a text line reaches that far.
3. `'(AC 11) precondition: the swipe origin is on ordinary prose, not inside a contained scroll box'`,
   which asserts that `elementFromPoint` at that point resolves to that `<p>` or a descendant.
4. `'(AC 11) precondition: the sheet is LIVE and still on the OVERFLOWING article before the prose swipe'`,
   which asserts the panel is visible AND `sheetItemId()` is still the overflowing id. **H runs after
   J, so its start state is J's leftovers, and it cannot be assumed.** Under step 5's mutation 3, J's
   swipe pages the sheet onto the last row, H's swipe then CLOSES it, and `sheetItemId()` returns null
   for a closed sheet, which is not the remembered id, so H printed `ok:` for a close it never claimed
   to test. Measured in the mutation run, not reasoned. A separate named assertion rather than an extra
   clause on H's own predicate, so the failure message says which of the two things was wrong.
5. Swipe 240px left from there, then assert
   `'(AC 11) a left swipe on the OVERFLOWING article pages to the NEXT article'`, reading
   `sheetItemId()` as changed.

**Verification:** J and H green, and the file's existing plain-item assertion
`'(16) a left swipe pages to the NEXT article'` still green. Both, every run: the plain-item one is
what proves the new one is not passing for an unrelated reason, and step 5's mutation 1 requires it to
stay green while H reds.

**Files touched:** `scripts/gate-sheet-swipe.mjs`

### Step 4 — Thread `closeAtEnd` into the history branch (AC 12)

`navigateSheet` in `src/app/_frontend/reader.tsx` returns from its history branch at
`if (targetH < 0 || targetH >= hist.length) return`, before the `closeAtEnd` check the unread branch
reaches. Thread `closeAtEnd` into the history branch so a forward swipe past the last history item
closes the sheet.

Three properties to preserve, each already true of the unread branch:

- `closeAtEnd` stays **touch-pager-only**. ArrowRight and the Next pill stay inert at the end, and the
  Next pill is visibly disabled there.
- Backward past the first item never closes, in either source. The edge-swipe zone already means
  "back" and would otherwise carry two meanings.
- **No mark is applied on the history close.** The unread branch marks on advance in River, because
  leaving the last unread article is still advancing past it; history items are already read, so
  there is nothing to mark and the River side effect must not be copied across.

**Two new assertions, in this order, in the file's Recently Read section.** The order matters: the
forward one ends with the sheet closed.

1. Immediately after the RR sheet opens on the first history item, swipe RIGHT from `(200, 350)` to
   `(340, 350)`, the same inboard origin the unread backward case uses so it is a pager gesture and
   not the left-edge back gesture, then assert
   `'(AC 12) a BACKWARD swipe at the first Recently Read item does not close the sheet'` and
   `'(AC 12) and it stays on the same history item rather than paging somewhere'`.
2. The file's existing `'(16) a swipe from Recently Read pages to the next history item'` runs next.
   **It does NOT run unchanged, and TWO earlier revisions of this step said it would.** Two things
   happen to it, and both must be stated because a review round found the plan denying the second:
   - It gains a precondition immediately before its swipe,
     `'(16) precondition: the Recently Read sheet is LIVE and still on the first history item before the forward swipe'`,
     asserting the panel is visible AND `sheetItemId()` is the id the section opened on. The `(16)`
     prefix is correct and is not a naming slip: a precondition inherits the prefix of the assertion it
     guards, per the two naming rules in the preamble.
   - **Its predicate is re-anchored**, from the stale `rrItem` captured at open time to
     `rrBeforeForward` captured by the precondition immediately before the swipe. The plan claimed for
     two revisions that the predicate was untouched, which was false; comparing against a value read
     several gestures earlier is the same end-state-only weakness the precondition exists to close, so
     the re-anchor stays and this text follows the gate.
3. That swipe leaves the sheet on the last of the two history items. Assert
   `'(AC 12) precondition: the Recently Read sheet is LIVE and on the LAST history item before the swipe past the end'`
   on the same two readings, then swipe left once more and assert
   `'(AC 12, RVBD-13) swiping forward past the last Recently Read item closes the sheet'` using the
   same `waitFor({ state: 'hidden' })` pattern the unread at-end case already uses.

**Why the two preconditions exist, measured in step 5's mutation run rather than anticipated.** Both of
those assertions printed `ok:` under mutation 5 for a state that was already true rather than for the
event their message names. `sheetItemId()` returns null for a closed sheet, and null is not the
remembered id, so a sheet that mutation 5 had already CLOSED satisfied "pages to the next history
item"; and an already-hidden sheet trivially satisfies "the sheet is hidden", so RVBD-13's only
committed proof passed without the forward swipe doing anything. Neither weakened the backward
assertion that mutation 5 targets, and neither was visible on a correct build, which is exactly why
this shape survives review and dies in a mutation run.

Assertion 1 is not vacuous even though it fires before any code changes: the history list holds
exactly two items, so a subject that refuses to go backward AND pages forward is at index 0. It exists
because widening the new close to the `targetH < 0` side is the natural mis-implementation, and the
file's own comment records that this exact widening "survived every gate" on the unread side once
already.

**The no-mark property is NOT gate-observable in this fixture, and no fixture should be added for
it.** The gate pins the user to `defaultMode: 'triage'` so that opening and paging never auto-mark,
and even the unread branch's mark is gated on `defaultModeRef.current === 'river'`. A copied side
effect would therefore not fire here, and a re-mark of an already-read item changes nothing a gate can
read anyway. The property is enforced by code shape: the history branch calls no `autoMarkRead`.
Confirm it by reading the branch after the edit, and record that reading in the execution log.

**Verification:** both new assertions green, the existing RR paging assertion green behind its new
precondition, and the unread at-end and backward assertions untouched and green. "Untouched" is exact
for the unread pair and is NOT claimed for the RR one, which gains a precondition and has its predicate
re-anchored to a freshly read id.

**Files touched:** `src/app/_frontend/reader.tsx`, `scripts/gate-sheet-swipe.mjs`

### Step 5 — Mutation tests and phase close

| # | Mutation, named to the line | Assertion that MUST go red |
|---|---|---|
| 1 | Revert **part (a) only**: delete the four embed selectors step 2 added to `ARTICLE_PROSE_CLASS`, and leave the sheet body's `overflow-x-hidden` in place | step 3's `'(AC 11) a left swipe on the OVERFLOWING article pages to the NEXT article'`, while BOTH halves of the plain pair stay GREEN. Assertions B and C red too, expected and not the discriminator |
| 2 | Clip instead of contain: change `[&_pre]:overflow-x-auto` to `[&_pre]:overflow-hidden` in `ARTICLE_PROSE_CLASS` | assertion E's computed-`overflow-x` half AND assertion C, which now catches the clipped box rather than exempting it (`offenders: pre 1504/334`). J stays green and must; see below |
| 3 | Wrap instead of scroll: change `[&_pre]:overflow-x-auto` to `[&_pre]:overflow-x-auto [&_pre]:whitespace-pre-wrap [&_pre]:break-all` | assertion E's **`scrollWidth`** half (measured `334 > 334`) AND step 3's `'(AC 11) a swipe that STARTS inside the wide code block does not page; the box keeps its own gesture'`. This is the only mutation that reds J |
| 4 | Restore the early return in `navigateSheet`'s history branch | `'(AC 12, RVBD-13) swiping forward past the last Recently Read item closes the sheet'` |
| 5 | Widen the history close to the backward side as well (`closeAtEnd && (target >= hist.length || target < 0)`) | `'(AC 12) a BACKWARD swipe at the first Recently Read item does not close the sheet'` |
| 6 | Re-add `[&_iframe]:h-auto` to `ARTICLE_PROSE_CLASS`, the regression step 2's asymmetry exists to prevent | assertion F, printing `iframe 334x150`, the exact regression signature, **while B and C stay GREEN**. That green half is the point of the row: every width reading in the file is blind to a height defect |
| 7 | Re-add `[&_object]:h-auto`, the same regression on the other ratio-blind embed | assertion F again, printing the object at `334x150`, **while B and C stay GREEN**. It is a separate row and not a duplicate of 6: `object` was excluded from the fixture on an untested claim that it could not be exercised, and it is the one defect none of the first six mutations caught |

**Why mutation 1 reverts part (a) and not both parts, spelled out so nobody re-derives it.** The yield
walk in `onTouchEnd` runs `while (scroller && scroller !== e.currentTarget)`, so it examines every
element BETWEEN the touch target and the panel and never the panel itself. Part (b) lives on the panel.
An uncontained embed therefore steals the gesture through `article-content` and `article-view`, which
are part (a)'s territory alone, and reverting (a) is sufficient to reproduce the defect the preamble
describes. Reverting (b) as well would change nothing about which assertion reds, and folding both
into one row would leave the phase unable to say which half of the fix the red proves.

**The plain pair stays green under mutation 1 because of step 1's placement, not by luck.** The
overflowing item sits at index 2, clear of both rows the pair touches (it opens index 0 and pages onto
index 1), so neither of its swipes ever starts on an overflowing article. That is the same property
the three placement preconditions guard, which is why a placement change is a mutation-table concern
and not only a fixture concern.

**If mutation 1 does NOT red the paging assertion, stop and record it before adapting.** That outcome
would mean the operative mechanism is the panel's own horizontal scrolling rather than the yield walk,
which contradicts the reading above. The response is to re-run the mutation with (a) and (b) both
reverted, record which mechanism actually steals the gesture, and correct this file's preamble. Do not
quietly widen the mutation and report a red.

**Mutations 2 and 3 falsify one half of E each, and they are not interchangeable.** Without them, D
and E are unfalsified readings, and this repo's standing rule is that a new gate assertion is untrusted
until the product has been broken under it.

Mutation 2 (clip) reds E's **style** half and, since round 1's advisory tightened C's exclusion
predicate to `['auto','scroll']`, assertion C as well: a clipped `<pre>` is no longer a contained
scroll box by C's reckoning, so C stops exempting it and reports it as an offender at
`pre 1504/334`. **An earlier revision of this note said the opposite**, that C stayed green "by
design" because a clipped box was still a scroll box by computed `overflow-x`. That was true of the
looser predicate and is false of the current one, and the current one is better: the clipped box is
now caught twice, by the assertion that reads its style and by the assertion that reads the body's
overflow. B still stays green under mutation 2, which is the part that still matters, because the
panel measurement alone never notices content being made unreachable.

Mutation 3 (wrap) reds E's **`scrollWidth`** half, at `334 > 334`, and it is the only mutation in this
phase that reds J. **An earlier revision of this table predicted J would red under mutation 2 as well,
and step 5's run disproved it**: `overflow-hidden` keeps the scrolling box, so the `<pre>` still reports
`scrollWidth > clientWidth + 1`, the yield walk still fires, and J correctly stays green. Wrapping is
the mis-fix that leaves nothing to yield to, and it is realistic rather than contrived, since solving
horizontal overflow by wrapping the code is the first thing most people reach for. **Record mutation
3's red only from a run that reports cleanly**; the first attempt at it crashed the gate rather than
reporting, which is a gate defect owned elsewhere, and a red inferred from a crash is not a named red.

**Most mutations red MORE than their named assertion, and that is the liveness preconditions working
rather than a second defect.** Measured against the fixed gate, 29 assertions: M1 `ok=26 fail=3`
(B, C, H), M2 `ok=27 fail=2` (C, E), M3 `ok=25 fail=4` (E, J, H's precondition, H), M4 `ok=28 fail=1`
(the AC 12 forward close, alone), M5 `ok=23 fail=6` (the AC 12 backward pair plus four cascade reds).
Under mutation 3, J's swipe pages the sheet, so H's liveness precondition reds ahead of H. Under
mutation 5, the backward swipe closes the sheet, so both Recently Read liveness preconditions red
behind it and the assertions they guard red with them. Before the tightening those downstream
assertions printed `ok:` instead, which is the defect the preconditions exist to stop. **Count the
named red, not the total**, and do not "repair" the extra ones. M4's `fail=1` is the shape to notice:
a mutation whose blast radius is exactly one assertion is the cleanest evidence in the set.

**Part (b) carries no mutation row.** See step 2: the walk stops before the panel, and with (a) in
place nothing in this fixture escapes. A row asserting otherwise would be a mutation with no honest
red.

Copy the file aside before each negative control; never revert with `git checkout`, which takes the
uncommitted work with it.

**Verification:** SEVEN recorded red runs, each naming the assertion that failed and followed by a
restored file and a green re-run; then `pnpm test`, `pnpm typecheck`, and `gate-sheet-swipe.mjs`,
`gate-demo-reading.mjs` and `gate-article.mjs` all green under the phase environment.

**Files touched:** none (each mutation is reverted; the aside copies live outside the repo)

## Traceability

| AC | Step whose gate proves it |
|---|---|
| 10 | Step 1 writes assertions A to E in final form and records them red; step 2's fix turns B and C green and adds F beside it. F is GREEN on both sides of the fix, like C's URL half, since the `h-auto` regression it guards is one this phase never shipped; mutation 6 is what makes it non-vacuous. Committed proof: B (`scrollWidth === clientWidth` on the panel), C (nothing in the body reports horizontal overflow except its own contained scroll boxes, which is the embed and long-URL half, caught at `article-content` for the iframe, the fixture's one uncontained embed, and on its own `<p>` for the URL), D and E (the table and the `<pre>` each still report `scrollWidth > clientWidth` on THEMSELVES and still compute an `auto`/`scroll` `overflow-x`, which is the containment-not-clipping half), and F (the embeds keep their declared HEIGHT, the one dimension A to E never read, with the iframe and the object each pinned to `180` exactly and the video pinned to a ratio derived from its own rendered width). Mutation 1 falsifies C; mutation 2 falsifies C and E's style half together; mutation 3 falsifies E's `scrollWidth` half, since one reading cannot catch both clipping and wrapping; mutations 6 and 7 falsify F, once per ratio-blind embed, while B and C stay green |
| 11 | Step 3's H, with its ordinary-prose origin precondition and J as its no-op control, and with mutation 1 in step 5. J itself is falsified by mutation 3, the only mutation that leaves the wide box with nothing to yield to |
| 12 | Step 4's three assertion strings over two behaviours (the backward no-op is a pair, since "did not close" and "did not page somewhere" are two ways to fail it), with mutations 4 and 5 in step 5 |

## Risks

**A fix that clipped instead of contained is caught twice, and it was very nearly caught not at all.**
The sheet panel was `overflow-auto` before step 2, and changing it wholesale was the obvious move and
the wrong one, because the panel is also the vertical scroller; part (b) landed as
`overflow-y-auto overflow-x-hidden` for that reason. The two guards are D and E's
computed-`overflow-x` half, load-bearing precisely because `scrollWidth` reads the same on a `hidden`
box, a `clip` box and an `auto` one (measured; see step 2), and assertion C, but only since round 1's
advisory tightened C's exclusion predicate to `['auto','scroll']`. Under the looser
`!== 'visible'` form C exempted the clipped box and the style half really was the only guard, which is
how close a "contained scroll boxes" message came to waving through the boxes that were not contained.
**J is NOT one of the guards**, and step 5's run proved it: a clipped box still reports its overflow,
so the yield walk still fires and J stays green. **If clipping is what lands** (C plus D or E red on
their style half, with B and J green),
the repair is at the rule that clipped, not at the assertion: keep the containment scoped to a
`max-width` on the offending element types and never put an `overflow` rule on `pre`, `table` or their
ancestors below the panel. Reverting to `overflow-auto` on the panel is NOT the repair; it puts the
phase back where it started.

**A fix that WRAPPED instead of contained is the other half, and it fails the opposite way.** Wrapping
the code or breaking the table's layout leaves a correct computed `overflow-x: auto` over content that
no longer overflows, so D and E's style half passes and their `scrollWidth` half is what reds, taking
J with it because the box then has nothing to yield to and a drag inside it pages the article. The two
mis-fixes are symmetrical and neither reading catches both, which is why D and E are conjunctions and
why the mutation table carries a row for each.

**An assertion that reads only the END state cannot tell "the gesture worked" from "the state was
already there".** Three assertions in this file printed `ok:` for the wrong reason under a mutation,
all the same shape, all measured in step 5's run: `sheetItemId()` returns null for a closed sheet and
null is not the remembered id, so a sheet that a mutation had already closed satisfied "pages to the
next history item"; an already-hidden sheet trivially satisfied "the sheet is hidden", which is
RVBD-13's only committed proof; and H, running after J, satisfied "the id changed" by closing the sheet
that J had already paged. None of the three weakened the mutation it appeared under and none was
visible on a correct build, which is why a mutation run found them and two review rounds did not. The
rule to carry into the next phase: **an assertion naming a TRANSITION carries a named precondition for
its START state**, asserted immediately before the gesture, exactly as step 3's `elementFromPoint`
precondition and step 1's three placement preconditions already do. A "paged from A to B" claim needs A
asserted before the swipe, not only B after it.

**The END state can lie in the same way, and that half cost more than the start half.** `sheetItemId()`
returns null for a closed sheet, so "the id changed" is satisfied by a CLOSE and "the state stayed" is
satisfied by `null === null`. Code review round 1 found it in H; the gate's author then swept all 28
assertions rather than fixing the one named, and found five more with the same hole, two of them
pre-existing and green since long before this phase (`'(16) a left swipe pages to the NEXT article'`
and `'(16, revised) swiping forward past the last article closes the sheet back to the feed'`).
**Seven assertions were tightened to reject a null id, not the two this file first described**, and the
hole had left a real off-by-one regression reading 28 of 28 green. So the rule has two halves: assert
the START state before the gesture, and make the END predicate reject the null that a closed sheet
returns. The sweep is the transferable part; the one assertion a review names is rarely the only one.

**Two things the tightening deliberately does NOT do**, recorded so a later reader does not undo the
work by "simplifying" it. The guarded assertions keep reading exactly what they read; the liveness
requirement lives in the preconditions, not in their predicates. And no predicate was made stricter in
a way that could red against a correct build: every added precondition asserts a state that a correct
build is already in, which is why the green run's count went up and its failure count did not.
**Fallback:** none. Do not fold a precondition into the assertion it guards; one assertion that can
fail for two reasons cannot say which, and the message would then overstate again.

**C's exclusion rule is the kind of thing that quietly excludes the thing under test, and it did.** It
has to skip the contained scroll boxes and their contents, because a `<tr>` and a `<pre>`'s `<code>`
genuinely do lay out wider than the column and are supposed to; and the moment it skips by ancestry it
could also skip an offender that ends up inside such a box. It shipped as `overflowX !== 'visible'`,
which skipped every `hidden` and `clip` box too, so the assertion promising "except its own contained
scroll boxes" was exempting exactly the boxes that were not contained. Round 1's advisory tightened it
to `['auto','scroll']` and mutation 2 now reds C, where it had been green. Two further guards, both
already in step 1: `article-view` and
`article-content` are measured outside the rule, so no `overflow` rule added at the prose root can
exempt itself; and the four elements C reads are each named with the element the reading lands on, so
a scoping change that drops one is visible as a missing line rather than as a still-green assertion.
**Fallback:** if the exclusion ever has to grow, add the new exclusion AND re-run mutation 1, which is
the only thing that proves C still sees the embeds.

**Part (b) of step 2 is unfalsifiable under this fixture.** No mutation of it reds anything, because
the yield walk stops before the panel and part (a) leaves nothing overflowing. That makes assertion B
weak evidence on its own: it would stay green against a build that had (b) deleted. The real proof of
AC 10 is C, D and E together with step 3's H. **Fallback:** none. Do not weaken (b), and do not add a
synthetic offender to the fixture purely to give (b) something to catch; AC 10's four offenders are
the contract.

**The sixth fixture item reaches every other block in the file, and it did so twice.** Adding an
unread row changes both the LENGTH of the list (which broke the two-swipe walk to the at-end case,
now a direct open) and the SUBJECT of every pre-existing gesture that is keyed to a position (which
broke the plain pair's return swipe at the first placement). Both were found by running the gate, not
by reading it. The general form, and the thing to carry into any future fixture edit in this file: for
each pre-existing swipe, ask which article it fires FROM, not merely which row is first and which is
last. `grep -n "swipe(" scripts/gate-sheet-swipe.mjs` enumerates them, and there are seven.
**Fallback:** if a future item cannot be placed clear of every pre-existing subject, do not accept the
resulting red as a before value; give the new fixture its own list by seeding a second feed, and keep
the plain assertions on a list the fixture never joins.

**A fixed touch origin makes the AC 11 assertion lie in both directions.** Inside a contained box it
reds against a correct build; clear of the offending content it greens without the gesture ever
meeting it. Step 3 computes both origins from `boundingBox()` and asserts each with `elementFromPoint`
before swiping, which is the same landing-precondition discipline `gate-swipe-feedback.mjs` already
applies to its row swipes.

**The demo inherits `ARTICLE_PROSE_CLASS`.** Any rule added there lands on `/demo` automatically.
That is intended (it is why the rules live there), but it means `gate-demo-reading.mjs` is in this
phase's close-out list, not just the reader gates.

**`closeAtEnd` is reachable from the keydown handler through `navigateSheet`.** The parameter defaults
to `false` and only the sheet's `onTouchEnd` passes it (the keydown handler calls `navigateSheet(dir)`
with no options, and both pager pills call `navigateSheet(1)` / `navigateSheet(-1)`); confirm that by
reading the call sites after the edit rather than by assuming the default holds, because a single call
site passing it would make ArrowRight close the sheet at the end of history and no assertion in this
phase covers that.

## Verification checklist

- [x] With the overflowing fixture open, `[data-testid="article-sheet"]` reports `scrollWidth === clientWidth` (assertion B, committed)
- [x] Nothing in the article body reports horizontal overflow except its own contained scroll boxes, which is the embed and long-URL half of AC 10 (assertion C, committed, measured on `article-view`, `article-content` and every descendant that is not a scroll box and not inside one)
- [x] The wide table and the wide `<pre>` each report `scrollWidth > clientWidth` on themselves AND an `auto`/`scroll` computed `overflow-x` (assertions D and E, committed)
- [x] B and C were recorded RED in step 1 against the unfixed build, with their printed values in the execution log
- [x] A right-to-left swipe STARTING on ordinary prose in the overflowing article pages to the next article, with its `elementFromPoint` precondition green (assertion H)
- [x] A right-to-left swipe STARTING inside the wide `<pre>` does NOT page, with its own precondition green (assertion J)
- [x] The plain-item paging assertion `'(16) a left swipe pages to the NEXT article'` is still green, and its subject is still a plain item
- [x] The at-end case reaches the last unread row by a direct open rather than by a walk, and its renamed precondition (`'(16) precondition: opened the LAST unread article before swiping past it'`) is green
- [x] The overflowing item is at index 2 of the four unread rows, guarded by all THREE placement preconditions, and no swipe in step 1's run starts on it
- [x] A forward swipe past the last Recently Read item closes the sheet, behind a precondition asserting the sheet was LIVE and on the last history item first
- [x] A backward swipe at the first Recently Read item does not close the sheet and does not page
- [x] Every assertion in this phase that names a TRANSITION has a named precondition for its start state: H's, and the two in the Recently Read section. The three exist because a mutation run caught them printing `ok:` for a state that was already true. The Recently Read paging assertion also has its predicate re-anchored to the id its precondition just read, rather than to the id captured at open time
- [x] Every assertion string this file quotes still matches the gate VERBATIM, checked with a `grep -c -F` loop over each quoted string rather than by eye, and re-checked after the last gate edit of the phase
- [x] The final green run's assertion count is **29**: 25 before the liveness work, plus the three liveness preconditions, plus F. Extending F and A to cover the `<object>` adds readings inside existing assertions rather than new ones, so 29 should still hold. Confirm it from the gate's own output rather than from this file
- [x] The history branch calls no `autoMarkRead`, confirmed by reading the branch (not gate-observable under the triage fixture)
- [x] ArrowRight and the Next pill are still inert at the end of history, confirmed at the `navigateSheet` call sites
- [x] All SEVEN mutation tests performed, each with its red run recorded in the execution log, and each red read from a run that reported cleanly rather than crashed
- [ ] Mutations 6 and 7 (`[&_iframe]:h-auto` and `[&_object]:h-auto` re-added, one run each) each red F at `334x150` while B and C stay GREEN, which is what shows the width readings were blind to the height
- [x] Assertion J has a falsifying mutation of its own (mutation 3, wrap instead of scroll), and mutation 2 leaves J green, which is the correct result and not a miss
- [x] `pnpm test`, `pnpm typecheck`, `gate-sheet-swipe.mjs`, `gate-demo-reading.mjs`, `gate-article.mjs` all green
- [x] Every commit subject on this phase opens with an RVBD key and mentions no assistant

## Execution log

### 2026-08-23 — Step 1 — BLOCKED on a plan defect, partial work recorded

Pin `model: "opus"`. Baseline before the step, measured by the session:
`BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 node scripts/gate-sheet-swipe.mjs`
exits `0`, 10 assertions, 0 failures.

After the step: exit `1`, 14 `ok:`, 3 `FAIL:`, identical across three consecutive runs, so
deterministic rather than flaky. **The plan predicted two reds and there are three.**

**The two predicted reds, which are this phase's before value:**

```
FAIL: (AC 10) the sheet panel does not overflow horizontally (scrollWidth 1220, clientWidth 374)
FAIL: (AC 10) nothing in the article body reports horizontal overflow except its own contained scroll boxes (offenders: div 1220/374, div 1200/334)
```

C's two offenders are `article-view` (1220/374) and `article-content` (1200/334), which are exactly
the two elements step 1 predicted, caught at the parent because a replaced element does not report its
own overflow. The URL `<p>` is NOT among them, which confirms the plan's reading that `break-words`
already wraps it and that C's URL half is a regression guard rather than a defect this phase repairs.

The `style="width:1200px"` fallback was NOT needed. Headless Chromium honoured `width="1200"` on both
the empty `iframe` and the empty `video`.

**The third, unpredicted red:**

```
FAIL: (16) a right swipe pages back to the PREVIOUS article
```

Not damage, and not a mistake in the step's code. It is AC 11's own defect landing on a pre-existing
assertion, and the mechanism was measured rather than reasoned:

1. `UNREAD_SORT` is `-publishedAt`, defined in `src/lib/unreadOrder.ts` and read by
   `src/lib/unreadSummary.ts`. With the plan's then-mandated
   `2026-05-02T12:00:00.000Z` the unread order is item2 (05-03), the overflowing item (05-02T12),
   item1 (05-02), item0 (05-01). **The overflowing item lands at index 1.**
2. `openFromList()` opens index 0, so the pre-existing left swipe pages ONTO the overflowing article
   and stays green.
3. The pre-existing right swipe therefore fires FROM the overflowing article. Instrumented
   `elementFromPoint(60, 350)` resolves to a `<p>` inside `article-content` whose `scrollWidth` is
   1200 against a `clientWidth` of 334, so `onTouchEnd`'s yield walk returns and the sheet does not
   page. `sheetItemId()` after the swipe is unchanged.

**The plan defect.** Step 1's two placement preconditions guard "not first" and "not last". The real
requirement is stronger: the overflowing item must also not be the IMMEDIATE NEXT of the first row,
because the pre-existing plain pair's second half swipes from whatever its first half landed on. The
plan's instruction "do not reason further about the sort order; the two preconditions below check the
placement mechanically instead" is what made the gap invisible, since the preconditions were the
guard and they are incomplete.

**Two further readings carried forward.** The rewritten at-end loop is green pre-fix only by an
accident the implementer traced with instrumentation: a yielded swipe is not prevented, so the panel
pans horizontally, and by the second hop the fixed `x=300` origin falls outside `article-view` and
stops being yielded. It takes three hops, inside the plan's cap of six, and it was stable across three
runs. After step 2 the loop pages on the first hop for the ordinary reason. Separately, the third red
goes green under step 2's part (a) for the same reason B and C do.

**Mid-flight state.** Step: 1. Files touched: `scripts/gate-sheet-swipe.mjs` only, +155 / -4,
scope check clean. Completed: the sixth fixture item, both placement preconditions, assertions A to E
in final form, and the at-end walk rewritten as a bounded loop. Not completed: nothing in step 1's own
list; the step is blocked on the placement decision above, not on unfinished work.

**Resolution (same day).** Nick chose to move the fixture rather than accept the third red, rejecting
the alternative because the pre-existing assertion's message would claim plain paging while actually
exercising the overflowing article. The plan's pinned author amended step 1: `publishedAt` becomes
`2026-05-01T12:00:00.000Z` (index 2 of four unread rows), a THIRD placement precondition guards
`nth(1)`, and the at-end case opens the last row directly with `openRowById(lastListedId)` instead of
walking to it, with its assertion renamed from "paged to" to "opened the" so the message matches the
predicate. The step's implementer was then resumed at its own agent id against the amended plan.

### 2026-08-23 — Step 1 — DONE

Pin `model: "opus"`, resumed at the same agent id after the amendment. Session-run verification,
independent of the implementer's own runs:

```
BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 node scripts/gate-sheet-swipe.mjs
EXIT=1    ok=16  fail=2    (18 assertions)
FAIL: (AC 10) the sheet panel does not overflow horizontally (scrollWidth 1220, clientWidth 374)
FAIL: (AC 10) nothing in the article body reports horizontal overflow except its own contained scroll boxes (offenders: div 1220/374, div 1200/334)
```

**This is the phase's before value and it supersedes the reading in the BLOCKED entry above.** It
matches the amended plan's stated arithmetic exactly: 18 assertions, 16 green, B and C red and nothing
else. The implementer measured three consecutive identical runs before reporting, and the session's
own run above is a fourth. Both numbers are unchanged by the placement move, as expected: they are the
sheet's geometry with the fixture open, not a function of its list index.

C's two offenders are `article-view` (1220/374) and `article-content` (1200/334), the two elements the
plan predicts for two replaced elements caught at their parents. **The URL `<p>` is not among them**,
which confirms the plan's reading that `break-words` already wraps it and that C's URL half is a
regression guard rather than a defect this phase repairs. The `style="width:1200px"` fallback was not
needed on either run; headless Chromium honoured `width="1200"` on both empty embeds.

**No swipe in the run starts on the overflowing article, and this was measured rather than reasoned.**
The implementer temporarily instrumented the `swipe()` helper itself, so every call site was covered
with no chance of missing one, printing the open sheet's `data-item-id` before dispatching
`touchStart`. The run makes exactly six swipes and none of them is on the overflowing item, which is
opened only by the AC 10 block and never swiped. The instrumentation was removed; the session
confirmed `grep -nE "AUDIT|DEBUG" scripts/gate-sheet-swipe.mjs` returns nothing.

**One structural note the amendment did not predict, left as the plan specifies rather than patched.**
`lastListedId` keeps its existing `.catch(() => null)`. Under the old walk a null there produced a
clean `FAIL:` on the precondition; under the direct open it would make the click time out and throw,
so the gate would die with a stack trace rather than a named failure. It cannot happen in practice,
because the same list has already rendered and been asserted on three times by that point, but the
failure mode changed shape.

Write scope check: `scripts/gate-sheet-swipe.mjs` only, +170 / -6. Clean.

### 2026-08-23 — Step 2 — DONE

Pin `model: "opus"`. Session-run verification, independent of the implementer's own two runs:

```
BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 node scripts/gate-sheet-swipe.mjs
EXIT=0    ok=18  fail=0
ok: (AC 10) the sheet panel does not overflow horizontally (scrollWidth 374, clientWidth 374)
ok: (AC 10) nothing in the article body reports horizontal overflow except its own contained scroll boxes (offenders: none)
ok: (AC 10) the wide table still scrolls inside its own box (scrollWidth 560 > clientWidth 334, overflow-x auto)
ok: (AC 10) the wide code block still scrolls inside its own box (scrollWidth 1504 > clientWidth 334, overflow-x auto)
```

**B moved from `1220/374` to `374/374`, and C moved from `offenders: div 1220/374, div 1200/334` to
`offenders: none`.** Every pre-existing assertion stayed green.

**Contained, not clipped, taken from D's and E's own printed values rather than asserted in prose.**
The `<table>` still reports `scrollWidth 560 > clientWidth 334` with a computed `overflow-x` of `auto`,
and the `<pre>` still reports `1504 > 334` with `auto`. The panel's `overflow-x-hidden` did not reach
either of them, which is the whole difference this phase is measuring.

**(a)** Four entries added to `ARTICLE_PROSE_CLASS` after the existing `img` rule, in its style:

```
'[&_iframe]:max-w-full [&_iframe]:h-auto',
'[&_video]:max-w-full [&_video]:h-auto',
'[&_object]:max-w-full [&_object]:h-auto',
'[&_embed]:max-w-full [&_embed]:h-auto',
```

**(b)** One token on `ReaderArticleSheet.tsx`'s `DialogPrimitive.Content` className: `overflow-auto`
became `overflow-y-auto overflow-x-hidden`. Session-confirmed by grep that no `overflow-x-clip` exists
anywhere under `src/`, other than inside the warning comment that forbids it, and that no new
`overflow` rule landed on `pre`, `table` or any ancestor below the panel.

**Comment rot the change caused, in two places, both found by the implementer and neither inside its
write scope.** Both say the panel's className "carries `overflow-auto`", which stopped being true with
part (b): `scripts/gate-sheet-swipe.mjs`'s comment on assertion B, and this plan's own assertion B row
in step 1's table. The gate comment is folded into step 3, whose declared scope already covers that
file; the plan text goes back to the plan's own author. This is the class of rot a diff-scoped review
cannot see, so it is being closed at the moment it was created rather than left for review-code.

Write scope check: `src/app/_frontend/reader/shared.ts` (+13) and
`src/app/_frontend/reader/ReaderArticleSheet.tsx` (+16 / -2) only. Clean.

### 2026-08-23 — Step 3 — DONE

Pin `model: "opus"`, resumed at step 1's agent id, since step 3's declared scope is the file that
agent already owns. Session-run verification, independent of the implementer's three runs:

```
BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 node scripts/gate-sheet-swipe.mjs
EXIT=0    ok=22  fail=0
ok: (AC 11) precondition: the swipe origin is INSIDE the wide code block
ok: (AC 11) a swipe that STARTS inside the wide code block does not page; the box keeps its own gesture
ok: (AC 11) precondition: the swipe origin is on ordinary prose, not inside a contained scroll box
ok: (AC 11) a left swipe on the OVERFLOWING article pages to the NEXT article
```

22 is 18 plus J, H and their two preconditions. `'(16) a left swipe pages to the NEXT article'` stayed
green with a plain subject, and step 1's three placement preconditions stayed green.

**Both origins were measured, not assumed.** J's origin is `(345, 460)`, resolving to `CODE`, from a
`<pre>` box of `x 21, y 437.66, w 334, h 44.39` after `scrollIntoViewIfNeeded()`. H's origin is
`(345, 389)`, resolving to `P`, from a first-paragraph box of `x 21, y 314.59, w 334, h 149.53` after
`scrollTop = 0`. Both differ from the fixed `y 350` every other swipe in the file uses, which is the
point of the step.

**J is not vacuous, and the argument is mechanical rather than prose.** H fires the same helper over
the same 240px leftward distance on the same article moments later, and it pages. `SWIPE_THRESHOLD_PX`
is 60, so 240 clears it four times over, and `x 345` is nowhere near the 32px `EDGE_SWIPE_ZONE_PX`. The
gesture is real in both cases and only its origin differs.

**One honest weakness the implementer surfaced, recorded rather than patched.** The plan's re-measure
rule is correct, but this fixture would have survived breaking it by coincidence: with the panel back
at `scrollTop 0` the first paragraph spans `y 314.59` to `464.13`, so J's stale `y 460` still falls
inside it, about 4px from the bottom edge. H's `elementFromPoint` precondition is the real guard and it
would still have asserted correctly, so nothing here is unsound. What it means is narrower and worth
keeping: **H passing is not evidence that the re-measure is load-bearing**, and a future change to the
fixture's paragraph length would remove that accidental margin with no assertion noticing.

**The stale comment from step 2 is closed on the gate side.** Assertion B's comment now cites
`overflow-y-auto` plus `overflow-x-hidden`, and states why `hidden` rather than `clip` keeps the
reading honest. The plan side was closed by the plan's own author, who swept the file with
`grep -nE "overflow-auto|overflow: *auto|overflow-y-auto|overflow-x-hidden|overflow-x-auto|overflow-x-clip|overflow-hidden|overflow: *hidden|className|scroll container|the panel is"`,
found 13 sites, corrected 3 that describe the code as it stands (the preamble's yield-decision
sentence, assertion B's row, and the clip-versus-contain Risk's "today"), and left the rest with a
stated reason each, mostly because they describe the BEFORE state accurately as history.

Session-confirmed that the temporary origin logging was removed: `grep -nE "AUDIT|DEBUG"` over the gate
returns nothing.

Write scope check: `scripts/gate-sheet-swipe.mjs` only, +231 / -6. Clean.

### 2026-08-23 — Step 4 — DONE

Pin `model: "opus"`, resumed at the same agent id. Session-run verification: **exit `0`, 25 `ok:`,
0 `FAIL:`** at that point in the phase, including all three new AC 12 strings. The implementer also ran
an early negative control of its own before reporting, deleting the new guard and confirming only
`'(AC 12, RVBD-13) swiping forward past the last Recently Read item closes the sheet'` red.

**The history branch as it now reads, which is how the no-mark property is proved.** The property is
not gate-observable under this fixture, because the gate pins the user to `defaultMode: 'triage'` and
even the unread branch's mark is gated on `defaultModeRef.current === 'river'`. The proof is code
shape:

```js
if (sheetSourceRef.current === 'history') {
  const hist = historyRef.current
  const curH = hist.findIndex((h) => h.id === openItem.id)
  if (curH < 0) return
  const targetH = curH + dir
  if (closeAtEnd && dir === 1 && targetH >= hist.length) {
    setOpenItem(null)
    return
  }
  if (targetH < 0 || targetH >= hist.length) return
  const h = hist[targetH]
  void openArticle(historyToItem(h), { source: 'history', readAt: h.readAt ?? new Date().toISOString() })
  return
}
```

The only calls in the branch are `findIndex`, `setOpenItem(null)` and `openArticle`. **No
`autoMarkRead`, and no mark of any kind.** The unread branch's two `autoMarkRead` call sites are both
below the `return`, outside this branch. `dir === 1` in the new guard is what structurally preserves
the backward property.

**Every `navigateSheet` call site, read after the edit. One passes `closeAtEnd`, five do not.**

| Call site | `closeAtEnd`? |
|---|---|
| `ReaderArticleSheet.tsx` `onTouchEnd`: `navigateSheet(dx < 0 ? 1 : -1, { closeAtEnd: true })` | YES, the touch pager, and the only one |
| `reader.tsx` document keydown handler: `navigateSheet(dir)` | No, so ArrowLeft and ArrowRight take the default `false` |
| `ReaderArticleSheet.tsx` `prev-article` / `next-article` (top bar) | No, and each is `disabled` by `atStart` / `atEnd` |
| `ReaderArticleSheet.tsx` `prev-article-bottom` / `next-article-bottom` | No, and each is `disabled` by `atStart` / `atEnd` |

`atEnd` is computed from `sheetList`, therefore from the history list when `sheetSource === 'history'`,
so both Next pills are visibly disabled at the end of history.

Write scope check: `src/app/_frontend/reader.tsx` (+19) and `scripts/gate-sheet-swipe.mjs` only. Clean.

### 2026-08-23 — Step 5 — DONE. Mutation tests, and two defects they found

Run by the session, because mutations are gates. Every mutation was applied to a file copied aside
first and restored from that copy, never with `git checkout`, and every restore was verified with
`md5 -q` against `shared.ts` = `2c67721477a2dc25e0090156e0d56a6d` and `reader.tsx` =
`8d64eb4a791fd3f3b59dd6b0b2883b12`.

**The plan's mutation table grew from four rows to five during this step**, because two of its
predictions were measured false. The table below is the final set, as run.

| # | Mutation | Result |
|---|---|---|
| 1 | Revert part (a), the four embed selectors | `ok=25 fail=3`. H red, B and C red as expected collateral, and **both halves of the plain pair GREEN**, which is the discriminator |
| 2 | `[&_pre]:overflow-x-auto` to `[&_pre]:overflow-hidden` | `ok=27 fail=1`. E red at `scrollWidth 1504 > clientWidth 334, overflow-x hidden`, on its STYLE half. B and C stayed green, which is the pairing the plan wanted shown |
| 3 | Wrap instead of scroll: add `[&_pre]:whitespace-pre-wrap [&_pre]:break-all` | `ok=24 fail=4`. E red on its **`scrollWidth`** half (`334 > 334`) and J red. **This is the only mutation that reds J** |
| 4 | Remove the history-branch close | `ok=27 fail=1`. The AC 12 forward-close assertion red, alone |
| 5 | Widen the close to the backward side | `ok=22 fail=6`. The AC 12 backward pair red, plus the four cascade reds described below |

Every one of the five reached its `gate-sheet-swipe: N failure(s)` summary line and exited `1`.

#### Defect 1, found by mutations 3 and 5 — crash instead of red

Under both, the gate **died with an uncaught `TimeoutError` instead of reporting**:

```
locator.getAttribute: Timeout 30000ms exceeded.
  - waiting for locator('[data-testid="article-sheet"]')
    at sheetItemId (scripts/gate-sheet-swipe.mjs)
```

`sheetItemId` waited 30 seconds and threw whenever the sheet had closed while the gate expected it
open. The remaining assertions never ran, the failure summary never printed, and `browser.close()`
never executed, leaking a chromium. **Mutation 5 is the one written specifically to catch the natural
mis-implementation**, the widening the file's own comment records as having "survived every gate" on
the unread side once already, so this defect sat directly on top of the phase's most important
negative control. Fixed by reading `count()` first, which does not wait, and bounding the
`getAttribute` to cover only the unmount race. The assertions that legitimately expect a hidden sheet
use `waitFor({ state: 'hidden' })` and never route through the helper, so they are unslowed.

#### Defect 2, found by mutation 2 — "clip collapses `scrollWidth`" is false, and it had propagated to four sites

The plan predicted mutation 2 would red J. It did not, and J was correct to stay green: `hidden` keeps
the scrolling box, so the `<pre>` still reports `scrollWidth > clientWidth + 1` and the yield walk
still fires. Chasing that led to a claim asserted in the plan, in the gate's comments, and in
`ReaderArticleSheet.tsx`'s comment, that `overflow-x: clip` removes the scrolling box and collapses
`scrollWidth`, thereby defeating B and C. **Measured false, twice, directly:**

- `[&_pre]:overflow-x-clip` on the code block: E red at `scrollWidth 1492 > clientWidth 334,
  overflow-x clip`. No collapse.
- The panel set to `overflow-x-clip` with the embeds un-contained so something genuinely escapes:
  assertion B still red at `scrollWidth 1220, clientWidth 374`. `clip` did not green it.

**Two independent standalone probes then established the real mechanism**, run by two different authors
in the same headless Chromium the gates use, agreeing on every row:

```
chromium 149.0.7827.55
clipWithAutoY      computed overflow-x/y = hidden / auto    scrollWidth 1200 clientWidth 300 collapsed=false  scrollLeft after setting 500 = 500
hiddenWithAutoY    computed overflow-x/y = hidden / auto    scrollWidth 1200 clientWidth 300 collapsed=false  scrollLeft after setting 500 = 500
clipAlone          computed overflow-x/y = clip / visible   scrollWidth 1200 clientWidth 300 collapsed=false  scrollLeft after setting 500 = 0
hiddenAlone        computed overflow-x/y = hidden / auto    scrollWidth 1200 clientWidth 300 collapsed=false  scrollLeft after setting 500 = 500
```

1. **On the panel, `overflow-x-clip` never becomes `clip` at all.** A `clip` beside an axis that is
   neither `clip` nor `visible` computes to `hidden`, and the panel carries `overflow-y-auto`. The two
   spellings are the same declaration there.
2. **`scrollWidth` never collapses**, under any overflow value, so it cannot distinguish them. The
   computed-`overflow-x` half of D and E is the only half that can.
3. **The real difference is reachability.** `clipAlone` is the only box that refuses `scrollLeft = 500`.
   A `hidden` box stays programmatically scrollable; a `clip` box's overflow is unreachable by any
   means. **The ban on `overflow-x-clip` stands; only its stated reason was wrong.**

**The documentation conflicts on point 1**, so all three files now cite the measurement rather than a
spec section: MDN's formal-definition line for `overflow-x` agrees with the probe, while its prose
gloss and a summary of the CSS Overflow 3 editor's draft state the opposite.

#### Defect 3, found while proving defect 1's fix — three assertions green for the wrong reason

Under mutations 3 and 5, three assertions printed `ok:` for a state that was already true rather than
for the event their message names: the Recently Read paging assertion (a null id is not the remembered
id), the AC 12 forward close (an already-hidden sheet is trivially hidden, and this is **RVBD-13's only
committed proof**), and H (J's swipe had already paged the sheet). **This is the
message-overstates-predicate shape for the third time in this phase.** Closed by adding three named
liveness preconditions and by re-anchoring the three claims themselves, so the `ok:` line no longer
prints at all rather than a red merely appearing beside it. None can red against a correct build: each
added term is already true there, which is why the green count rose to 28 and the failure count did
not.

The cascade in mutation 5's six reds is that tightening working, not a second defect: one wrong
boundary in `navigateSheet` invalidates every Recently Read assertion downstream of it, and the run now
says so instead of reporting four of them as passes.

#### Close-out suite, all run by the session against the restored tree

```
gate-sheet-swipe.mjs    EXIT=0   ok=28  fail=0
gate-demo-reading.mjs   EXIT=0   ok=84  fail=0
gate-article.mjs        EXIT=0   ok=13  fail=0
pnpm typecheck          EXIT=0   (tsc --noEmit, no output)
pnpm test               EXIT=0   69 files, 1098 tests passed, 7.90s
```

Final tree state after every restore: `shared.ts` = `2c67721477a2dc25e0090156e0d56a6d`, `reader.tsx` =
`8d64eb4a791fd3f3b59dd6b0b2883b12`, both matching the pre-mutation values exactly.

### 2026-08-23 — review-code round 1 — 3 blocking, 5 advisory. All three fixed

Pin `model: "opus"`, over commit `0f10c24`. Every blocking finding was routed to the pinned subagent
that authored the step it landed in, and each returned its fix with a falsifying mutation.

**Blocking 1, a real regression this phase introduced.** `h-auto` on `iframe`, `object` and `embed`
discarded the author's declared height. Only `img` and `video` derive an `aspect-ratio` from their
`width`/`height` content attributes; the other three compute `aspect-ratio: auto` regardless, so
`height: auto` fell back to the default replaced-element height of **150px**. Measured in the repo's
own Chromium 149.0.7827.55 at a 334px column, an ordinary `<iframe width="560" height="315">` rendered
**334x150** instead of 334x315, and the regression reached `/demo` too. Fixed by dropping `h-auto`
from the three and keeping it on `video`, which is the only one of the four that earns it. No static
class can restore the declared ratio for the three, because `aspect-ratio: attr(width) / attr(height)`
needs CSS Values 5 advanced `attr()`, which Chromium has and Safari and Firefox do not, so it would be
browser-dependent breakage.

**Blocking 2, the fourth instance of this phase's signature defect, and the worst of them.** Assertion
H's message claimed "pages to the NEXT article" while its predicate read only "the id changed", which
a CLOSE also satisfies, because `sheetItemId()` returns null for a closed sheet. The reviewer proved
this leaves a real off-by-one regression **28 of 28 green**: widening the unread close to
`target >= items.length - 1` makes the second-to-last article dead-end into a close, and H reported
`ok:` for it. **The sweep that followed found five more assertions with the same hole, seven in total,
two of them pre-existing.** The end state can lie exactly as the start state can, and the phase's own
Risks rule had named only the start.

**Blocking 3.** The plan quoted three assertion strings the gate does not contain, and claimed a
predicate was untouched that had in fact been re-anchored. A mechanical sweep replaced the spot-fix:
18 quoted strings checked against the gate, 5 missing on the first pass, 2 more after widening the
pattern for wrapped and prefixed forms. The session re-ran that sweep independently after the last
gate edit and it now reports one missing, the string this phase deliberately renames and marks
SUPERSEDED at the quote.

**Both advisories in the gate were taken as well.** `isScrollBox` tightened from
`overflowX !== 'visible'` to `['auto','scroll']`, so C's predicate matches its "contained scroll boxes"
message rather than exempting the boxes that are not contained; and the AC 11 block's
`scrollIntoViewIfNeeded` and `boundingBox()` calls are now bounded and caught, closing the last
crash-instead-of-report path. Tightening C changed a mutation outcome, which the plan now records.

#### The six mutations, all re-run by the session against the fixed gate

```
M1 revert part (a)          EXIT=1  ok=26 fail=3   B, C, H red; BOTH halves of the plain pair GREEN
M2 overflow-hidden on pre   EXIT=1  ok=27 fail=2   C and E red   (C was exempt before isScrollBox tightened)
M3 wrap instead of scroll   EXIT=1  ok=25 fail=4   E, J, H's precondition, H
M4 remove history close     EXIT=1  ok=28 fail=1   the AC 12 forward close, alone
M5 widen close backward     EXIT=1  ok=23 fail=6   the AC 12 backward pair plus four cascade reds
M6 re-add [&_iframe]:h-auto EXIT=1  ok=28 fail=1   F red at `iframe 334x150`, with B and C GREEN
```

Every one reached its summary line. **M6's green half is the point of the row**: the regression is
invisible to every width reading in the file, which is exactly why F had to exist.

#### Close-out suite, re-run by the session after every fix

```
gate-sheet-swipe.mjs    EXIT=0   ok=29  fail=0
gate-demo-reading.mjs   EXIT=0   ok=84  fail=0
gate-article.mjs        EXIT=0   ok=13  fail=0
pnpm typecheck          EXIT=0
pnpm test               EXIT=0   69 files, 1098 tests passed
```

Final hashes after every mutation restore: `shared.ts` = `c46e05037225f5b72af2342971e9c960`,
`reader.tsx` = `8d64eb4a791fd3f3b59dd6b0b2883b12`.

**One correction to the earlier entries, recorded here rather than by editing them.** *(This paragraph is itself SUPERSEDED by the round 2 entry below: the mechanism it names is wrong, and the coverage count moved from one selector to two. Marked rather than rewritten, extending the rule this file already keeps for renamed assertion strings.)* The step 1 and
step 2 entries above call the fixture's `<video>` an offender. It never was. `src/globals.css`'s scoped
preflight already caps `[data-frontend] img, svg, video` with `max-width: 100%`, so the video was
contained before this phase began, and the `1200` in `offenders: div 1220/374, div 1200/334` came from
the `<iframe>` alone. **This fixture therefore exercises one of the four new selectors**, the `iframe`;
`<object>` is absent and an `<embed>` with no resource lays out at 0x0 under every variant including
no rule at all. The plan records the gap rather than widening the fixture to hide it.

### 2026-08-24 — review-code round 2 — 2 blocking, 4 advisory. Both fixed, plus all four advisories

Pin `model: "opus"`, resumed at round 1's agent id so it could fact-check its own findings' fixes.
Range `83f91b5..HEAD`, which is `0f10c24` plus `d13c4fc`. **Round 1 was classified as slow progress
before this round started**, and round 2 as slow progress before round 3: both of round 2's blocking
findings are consequences of round 1's fix and both land in AC 10, which is one occurrence of the
fix-carries-the-next-defect shape and not the two consecutive occurrences that define a stall.

**Blocking 1, the right conclusion by the wrong mechanism.** Five sites credited `src/globals.css`'s
SCOPED preflight, `[data-frontend] img, svg, video`, for capping the fixture's video. That rule cannot
select it. The article sheet portals to `document.body` (`READER_LAYOUT_DEFAULTS.portalContainer` in
`reader/adapter.ts`) and `data-frontend` is a `div` inside body, so **the sheet renders outside that
scope on every open**: `sheetParent: "BODY"`, `inDataFrontend: false` for every embed. What actually
caps it is Tailwind's UNSCOPED preflight, `img, video { max-width: 100%; height: auto }`, confirmed
through `CSS.getMatchedStylesForNode` and by appending virgin elements to a bare `document.body`, where
`video` and `img` compute `max-width: 100%` while `iframe` and `object` compute `none`.

The consequence was not cosmetic. `[&_video]:max-w-full [&_video]:h-auto` is **dead in both surfaces
this repo has**, and the plan had named a follow-up ("a `<video>` rendered outside `[data-frontend]`")
that could not close the gap it was named to close, because the sheet is already outside that scope
and the video is capped there anyway. The rule is kept and the record corrected, on part (b)'s
precedent: unfalsifiable, deliberate, no mutation row, not to be deleted for being unfalsifiable.

**A methodology defect surfaced while proving this, and it invalidated two earlier probes.** The
step 2 author's first two probes used `waitUntil: 'domcontentloaded'`. **Vite injects the stylesheets
asynchronously, so those probes measured a half-styled page**, which is why CDP reported matched rules
the document had not applied. Re-running with `networkidle` reversed the conclusion. The gate's own
recorded pre-fix number is third-party corroboration: a body-scope iframe with a 2px UA border would
have made `article-content` read `1204`, and the recorded value is exactly `1200`, which is only
reachable if the unscoped `border: 0 solid` reset also reaches the portaled sheet.

**Blocking 2, the one defect none of the six mutations caught.** The bug fixed in `d13c4fc` applied to
three element types and its regression test covered one. The gate's comment justified that as an
impossibility, saying neither `object` nor `embed` could be exercised. `embed` is correctly excused at
0x0, but **`object` is fully exercisable and reproduces the regression exactly**:

```
OBJECT  no rule                 1200x180
OBJECT  max-w-full (shipped)     334x180
OBJECT  max-w-full + h-auto      334x150   <-- the regression, on <object>
```

`object` is in the preflight's `display: block` list but not in `img, video { max-width: 100% }`. Fixed
by adding `<object width="1200" height="180"></object>` to the fixture and extending F to read all
three embeds, with mutation 7 behind it.

**All four advisories were taken as well**, three in the gate and one in the plan. Two id comparisons
that the sweep's own comment claimed were guarded and were not; F's message asserting a bound its
predicate did not read, closed by making `videoH !== 180` a separate term; F's own 30-second unbounded
reads, now bounded at 4s with a `[-1, -1]` fallback that reds by name; and the precondition-prefix rule
reworded to describe all five preconditions rather than the one disputed case.

**Assertion A was corrected in the same pass**, found by the session rather than the reviewer. Its
message said "all four offenders" while enumerating five counts, and did not count the new `<object>`
at all. It now reads "all six elements the AC 10 assertions read" and counts all six. **The noun
mattered as much as the number**: only the `iframe` and the `object` were ever offenders, since the
video is capped by the unscoped preflight, the URL wraps under `break-words`, and the table and `pre`
are contained on purpose. A sweep of the word found 19 sites, corrected 6 and kept 13 across its two
legitimate senses.

#### The seven mutations, all re-run by the session against the fixed gate

```
M1 revert part (a)              EXIT=1  ok=26 fail=3   B, C, H red; BOTH halves of the plain pair GREEN
M2 overflow-hidden on pre       EXIT=1  ok=27 fail=2   C and E red
M3 wrap instead of scroll       EXIT=1  ok=25 fail=4   E, J, H's precondition, H
M4 remove history close         EXIT=1  ok=28 fail=1   the AC 12 forward close, alone
M5 widen close backward         EXIT=1  ok=23 fail=6   the AC 12 backward pair plus four cascade reds
M6 re-add [&_iframe]:h-auto     EXIT=1  ok=28 fail=1   F red at `iframe 334x150`, B and C GREEN
M7 re-add [&_object]:h-auto     EXIT=1  ok=28 fail=1   F red at `object 334x150` while `iframe 334x180`, B and C GREEN
```

M7's red names the object while the iframe beside it stays correct, so the mutation is pinned to the
type it changed rather than to both.

#### Close-out suite, re-run by the session after every fix

```
gate-sheet-swipe.mjs    EXIT=0   ok=29  fail=0
gate-demo-reading.mjs   EXIT=0   ok=84  fail=0
gate-article.mjs        EXIT=0   ok=13  fail=0
pnpm typecheck          EXIT=0
pnpm test               EXIT=0   69 files, 1098 tests passed
```

The session also re-ran the plan-to-gate string sweep independently after the last gate edit: **19
quoted assertion strings, 1 missing**, and that one is the string this phase deliberately renames and
marks SUPERSEDED at the quote. `shared.ts`'s round-2 diff is comment-only, verified by filtering the
diff to non-comment lines and getting an empty result.

## Review log

- 2026-08-23 — review-plan round 1 — changes requested — 3 blocking / 3 advisory
- 2026-08-23 — review-plan round 2 — changes requested — 1 blocking / 2 advisory. Two of round 1's
  three blocking findings were WITHDRAWN by the reviewer after it read the code the author cited: the
  mutation-1 finding (the yield walk is `while (scroller && scroller !== e.currentTarget)`, so the
  panel's own overflow rule cannot steal the gesture) and the touch-origin finding. The one remaining
  blocking finding was introduced by round 1's own fix, in assertion C.
- 2026-08-23 — review-plan round 2 fix — approved — 0 blocking. The two-pass cap was spent, so the
  fix to assertion C was verified by the session against the two properties it was routed with
  (C still catches the uncontained `iframe`, the uncontained `video` and the 120-character URL; C is
  red before the fix and green after, for the embed reason), rather than by a third reviewer pass.
- 2026-08-23 — review-code round 1 (commit `0f10c24`) — changes requested — 3 blocking / 5 advisory.
  Classified SLOW PROGRESS. One finding was a real regression the phase introduced (`h-auto`
  discarding the declared height of `iframe`, `object` and `embed`); one proved a product regression
  could ship 28 of 28 green; one caught the plan quoting assertion strings the gate does not contain.
- 2026-08-24 — review-code round 2 (commit `d13c4fc`) — changes requested — 2 blocking / 4 advisory.
  Classified SLOW PROGRESS, deliberately and not by default: both blocking findings were consequences
  of round 1's fix and both landed in AC 10, which is ONE occurrence of the fix-carries-the-next-defect
  shape. A stall needs it twice running, so the loop continued and round 3 was asked to call the
  pattern out explicitly if it recurred.
- 2026-08-24 — review-code round 3 (commit `da16f02`) — **approved** — 0 blocking / 3 advisory. The
  reviewer confirmed in terms that round 2's fix did NOT carry a third AC 10 defect, and that no
  defect exists which none of the seven mutations would catch. It re-derived the phase's recorded
  pre-fix reading (`1220/374` and `1200/334`) from the current tree by removing exactly the five
  tokens this phase added, which turns the corroboration for the border-reset argument from an
  inference into a measurement.
