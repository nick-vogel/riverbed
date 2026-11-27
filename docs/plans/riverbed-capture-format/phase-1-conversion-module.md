---
title: Riverbed capture format — Phase 1: conversion module
status: approved
spec: ../../specs/riverbed-capture-format.md
phase: 1
asana: 1216885911705804
created: 2026-07-25
updated: 2026-07-25
---

# Phase 1 — conversion module

Build the HTML→markdown converter as a self-contained, fully unit-tested `src/lib/`
module with no Payload, no DB and no route dependencies. Nothing in this phase touches
the capture pipeline, so it can land and be reviewed on its own.

Branch: `feat/riverbed-capture-format` off `main`.

## AC ledger

| AC | Owner | Note |
|---|---|---|
| 1 conversion fidelity | **this phase** | headings, nested lists, blockquotes, GFM tables, fenced code |
| 2 images stripped | **this phase** | |
| 3 encoding resilience *(infra)* | **this phase** | entities, RTL, non-ASCII |
| 4 deps pinned + typed *(infra)* | **this phase** | includes the ambient `.d.ts` |
| 5 cap-aware truncation | **this phase** | pure function over the FINAL rendered markdown |
| 6-17 | phase 2 | capture pipeline |
| 18 | phase 3 | ship |

Open after this phase: 6-18.

## Steps

### Step 1 — dependencies installed and typed

Add `turndown@7.2.4` and `turndown-plugin-gfm@1.0.2` as runtime deps and
`@types/turndown@5.0.6` as a dev dep, with `pnpm --ignore-workspace` per repo
convention. `turndown-plugin-gfm` has **no types and no `@types` package** (verified 404,
2026-07-25), so add an ambient declaration — `src/types/turndown-plugin-gfm.d.ts`
declaring the module and the `gfm`, `tables`, `strikethrough`, `taskListItems` exports as
turndown `Plugin`s.

Re-verify the pins against npm before installing rather than trusting this file (standing
practice after a stale pin shipped in a reviewed spec once already).

**Gate:** `pnpm exec tsc --noEmit` exits 0, and `pnpm test` green with a temporary
`src/lib/deps-smoke.test.ts` that imports both packages and constructs a service inside a
real `it()` block. The `it()` wrapper is not optional: a vitest file containing only
top-level imports fails with `Error: No test suite found in file`, so a bare import file
would make this gate report failure on a correct install. Delete the file before step 2.

**Watch for:** turndown ships its own DOM (`@mixmark-io/domino`) and an ESM build, so it
should NOT need the `createRequire` workaround `src/lib/extraction.ts:11-12` uses for
jsdom under Vite's CJS interop. Verified 2026-07-25 that turndown imports and runs under
this repo's vitest (`environment: 'node'`) with no workaround. If a route context later
proves otherwise, apply the same pattern and record it in the Execution log.

**This module is SERVER-ONLY. Do not import it from a client bundle.** turndown's
`package.json` has a `browser` field remapping `@mixmark-io/domino` to `false` and
swapping in browser builds, but **no `exports` field**, so which build you get depends
entirely on the conditions the bundler applies — and Vite does not apply the `browser`
condition on its SSR/RSC pass. Rather than depend on that resolving correctly, the demo
gets pre-converted markdown at build time (see phase 2 step 3), so turndown never enters a
client bundle at all. Consequence: this phase's "`pnpm build` succeeds" checklist item
proves nothing on its own, since nothing imports this module from an entry point yet.

### Step 2 — the converter, with construct fidelity proven

Create `src/lib/articleToMarkdown.ts` exporting a single pure function
`convertArticleHtml(html: string): string`.

**`convertArticleHtml` must be TOTAL — it may never throw, for any input.** turndown does
throw, verified against 7.2.4 on 2026-07-25:

| Input | Result |
|---|---|
| `null` / `undefined` / a number | `TypeError: … is not a string, or an element/document/fragment node` |
| ~2000 nested `<div>`s | `RangeError: Maximum call stack size exceeded` (1200 deep still passes, so the threshold sits between) |
| empty string, malformed/unclosed tags | fine, no throw |

This is phase 1's problem, not phase 2's, and it is the reason to fix it here: phase 2's
outbox render loops over every pending entry, so a single article that throws would 500
the whole `GET /app-outbox` and stop the bridge client draining **any** capture, not just
the offending one. It would also contradict the spec's promise that a save never fails.
Guard the call and return `''` on any throw, which the `extraction: 'empty'` state
(phase 2 step 1) already describes honestly. Deep nesting is reachable from real malformed
HTML even though a normal article is nowhere near the limit.

Configure one module-level `TurndownService` (construction is not free; the module is
imported per request). Turndown holds no per-conversion state on the service, so reuse is
safe, but keep `.remove()`/`.addRule()`/`.use()` calls at module scope so a re-import
under Vite HMR cannot accumulate duplicate rules:

- `headingStyle: 'atx'` so headings emit `##`, not underlines.
- `codeBlockStyle: 'fenced'` — **load-bearing**: the default is `indented`, which produces
  no fence and would silently satisfy a naive "code survived" assertion.
- `bulletListMarker: '-'` to match vault convention.
- `.use([tables, strikethrough, taskListItems])` from `turndown-plugin-gfm` for the GFM
  table pipe syntax and task lists.

Build the fixture from a **real article** containing all five constructs (a technical post
with a code sample, a comparison table and a nested list). Save the Readability-cleaned
HTML as `src/lib/__fixtures__/article-full.html` so the test input is the real shape
`extraction.ts` produces, not hand-written HTML. Note this is a deliberate deviation: every
existing `src/lib/*.test.ts` uses inline template-literal fixtures and no `__fixtures__/`
directory exists yet. A real article is too large to read inline, which is the whole point
of using one.

**Gate:** `pnpm vitest run articleToMarkdown` green, with construct-specific assertions
that a flat-paragraph output fails every one of:

| Construct | Assertion |
|---|---|
| headings | `/^## /m` matches, and the heading text is NOT wrapped in a paragraph |
| nested lists | a `-` item indented by 2+ spaces under a parent `-` item |
| blockquotes | `/^> /m` |
| GFM tables | a `\|---` delimiter row AND the header cells on the line above |
| fenced code | opening and closing ``` fences, with the code's internal newlines intact |

The fenced-code assertion must compare the fenced body against the source code's exact
line count. A single-line collapse is the failure mode `codeBlockStyle` guards against.

Plus **totality assertions**, which must fail if the guard is removed: `null`, `undefined`,
a number, and 2000-deep nested `<div>`s each return `''` rather than throwing; an empty
string returns `''`; malformed unclosed tags still convert.

Turndown's API surface here (`Options`, `.remove()`, `.addRule()`, `.use()`, and the
`gfm`/`tables`/`strikethrough`/`taskListItems` plugin exports) was sourced from context7
(`/mixmark-io/turndown`) on 2026-07-25 and the option literals were confirmed against
`@types/turndown@5.0.6`.

### Step 3 — images stripped

Add `turndownService.remove(['img'])` plus a rule dropping a `<figure>`'s image while
keeping `<figcaption>` prose as plain text. Also `remove(['script', 'style', 'noscript'])`
for safety — Readability usually strips these, but the module must be sound on any input.

**Gate:** `pnpm vitest run articleToMarkdown` green on a figure-bearing fixture, asserting
output contains no `![`, no `<img`, and no empty-link artifact `[]()`; and that the
`figcaption` sentence IS present.

### Step 4 — encoding resilience

Ensure entities decode and non-ASCII survives. turndown decodes via its DOM, so this step
is mostly proving it rather than building it, but the repo already carries
`src/lib/textDecode.ts` for exactly this class of bug on the feed side, so it gets an
explicit gate rather than an assumption.

**Gate:** `pnpm vitest run articleToMarkdown` green asserting `&nbsp;`, `&amp;`, `&#8217;`
and a numeric hex entity render as their characters (and that `&nbsp;` does not leave a
literal ` ` that would look like a space but break a markdown fence), and that Arabic
or Hebrew text plus emoji survive byte-identical.

### Step 5 — cap-aware truncation

Add `truncateRendered(rendered: string, cap: number, sourceUrl: string): string` to the
same module — a pure function over the **final rendered markdown**, not over conversion
output, because the header block and the content share one 1,000,000-char field
(`Saves.ts:50-57`). This is what makes it correct under a template that references
`{{content}}` more than once.

Marker copy, **no em-dashes** (product copy rule): `\n\n[Truncated. Full article at <url>]`
Cut at a line boundary where possible so the truncation never lands mid-fence.

Compute the cut from `cap - marker.length` (the marker is appended AFTER cutting, so its
own length has to come out of the budget first, or the result lands back over the cap).
Bound the URL inside the marker too: a pathological URL could otherwise consume the budget
on its own. Truncate the URL portion if the assembled marker exceeds a small fixed ceiling.

Behavior when the non-content portion alone exceeds the cap (a pathological user template)
is defined, not accidental: still truncate the whole rendered string to the cap with the
marker. Length ≤ cap is the invariant that must never break, since exceeding it is a
Payload validation error that would 500 the save.

**Gate:** `pnpm vitest run articleToMarkdown` green asserting final length ≤ cap for
(a) an oversized article, (b) an oversized article rendered through a template referencing
`{{content}}` twice, (c) an oversized article under a template with a very long static
header; that the marker is present in all three and carries the URL; that the marker is
ABSENT for a normal-sized article; and that a truncated result never ends inside an open
code fence.

## Traceability

| Spec AC | Proven by |
|---|---|
| 1 conversion fidelity | Step 2 gate (five construct-specific assertions, plus totality) |
| 2 images stripped | Step 3 gate |
| 3 encoding *(infra)* | Step 4 gate |
| 4 deps pinned + typed *(infra)* | Step 1 gate |
| 5 truncation | Step 5 gate (three over-cap cases) |

## Risks

| Risk | Fallback |
|---|---|
| `turndown-plugin-gfm` (last published 2022) misbehaves against turndown 7.2.4 | Its table rules are self-contained; if tables break, hand-write a table rule via `addRule` and drop the plugin. Fenced code and everything else come from turndown core, so the blast radius is tables only. |
| turndown needs CJS interop under Vite dev, like jsdom did | Apply `extraction.ts`'s `createRequire` pattern; contained to this module. |
| The real-article fixture is large enough to slow the suite | Trim to the smallest excerpt still containing all five constructs; the point is construct coverage, not article length. |
| Truncating at a line boundary leaves an unclosed fence on adversarial input | Step 5's gate asserts this directly; if a boundary cut cannot satisfy it, append a closing fence as part of the marker. |
| turndown throws on input this phase did not anticipate, beyond the null/deep-nesting cases already proven | The guard is a blanket try/catch returning `''`, so an unanticipated throw class degrades to an empty body rather than a 500. The totality tests pin the known cases; the catch covers the unknown ones. |
| Vite's SSR/RSC pass resolves turndown to the domino (CJS) build and hits the interop problem `extraction.ts` documents | Server-only by design, and phase 2 keeps it out of the client bundle entirely by pre-converting the demo fixture. If a server route still trips on it, apply `extraction.ts`'s `createRequire` pattern. |

## Verification

- [ ] `pnpm exec tsc --noEmit` exits 0
- [ ] `pnpm test` green, including all `articleToMarkdown` assertions
- [ ] `pnpm lint` clean
- [ ] `pnpm build` succeeds (weak here by design: nothing imports the module from an entry
      point yet, so this cannot catch a bundling problem. Real proof comes in phase 2.)
- [ ] No import of Payload, the DB, or any route from `src/lib/articleToMarkdown.ts`
- [ ] `convertArticleHtml` proven total: null, undefined, a number, and 2000-deep nesting
      all return `''` instead of throwing, and the tests fail if the guard is removed
- [ ] The ambient `.d.ts` is committed and `turndown-plugin-gfm` imports typecheck

## Execution log

### 2026-07-25 — Step 1: dependencies installed and typed ✅

Branch `feat/riverbed-capture-format` created off `main` (`36087a5`). First commit `82fb4cb`
carries the approved spec + all three phase files + `docs/HANDOFF.md`, and corrects
`CLAUDE.md`'s `Asana project:` line, which still read `Personal` after the project moved to
the Riverbed project.

**Pins re-verified against the registry before installing** (plan's standing instruction),
all three still exact-latest:

```
turndown latest: 7.2.4
turndown-plugin-gfm latest: 1.0.2
@types/turndown latest: 5.0.6
@types/turndown-plugin-gfm → npm error 404 Not Found
```

The server-only premise re-confirmed from the registry rather than inherited: `turndown@7.2.4`
publishes `browser`, `main` and `module` fields and **no `exports` field** (`npm view turndown@7.2.4
exports` returns nothing), which is exactly what makes the build a bundler-condition gamble.

Installed with `pnpm --ignore-workspace add` per repo convention. The two peer warnings printed
(`vite`→`esbuild`, `@tanstack/react-start-rsc`→`@rspack/core`) are pre-existing and unrelated to
these packages.

Ambient declaration added at `src/types/turndown-plugin-gfm.d.ts` (module + the four plugin
exports typed as `TurndownService.Plugin`, the type `@types/turndown` defines at `index.d.ts:57`).
Picked up automatically by tsconfig's `src/**/*` include.

**Gate:**

```
$ pnpm exec tsc --noEmit
tsc exit: 0

$ pnpm test
 Test Files  9 passed (9)
      Tests  75 passed (75)
```

The 75th test is the temporary `src/lib/deps-smoke.test.ts`, written with a real `it()` block
per this step's B1 fix; it constructs a service, applies `[tables, strikethrough, taskListItems]`,
and asserts `service.turndown('<h2>Hi</h2>') === '## Hi'`. Deleted before step 2.

**Gate proven non-vacuous.** Moving the ambient `.d.ts` aside makes typecheck fail, so the gate
would catch a missing declaration rather than passing on it:

```
src/lib/deps-smoke.test.ts(6,54): error TS7016: Could not find a declaration file for module
'turndown-plugin-gfm'. … implicitly has an 'any' type.
```

Restored, `tsc --noEmit` back to exit 0.

**"Watch for" resolved:** no `createRequire` workaround needed. turndown imported and converted
under vitest (`environment: 'node'`) with a plain ESM import, as the plan predicted.

### 2026-07-25 — Step 2: the converter, with construct fidelity proven ✅

`src/lib/articleToMarkdown.ts` exports `convertArticleHtml(html: string): string`, guarded
total. `src/lib/articleToMarkdown.test.ts` — 13 tests, all green. Gate:

```
$ pnpm vitest run articleToMarkdown
 Test Files  1 passed (1)
      Tests  13 passed (13)
```

**Fixture sourcing — the plan's one-article assumption did not survive contact.** 22 real
candidates were fetched and run through the repo's own `extractFromHtml`: docs sites (GitHub
Actions, Kubernetes, MDN, Django, PEP 8, SQLite, the Rust book and reference), engineering
blogs (Go, Rust, Cloudflare) and Wikipedia. Post-Readability scores against the five required
constructs:

```
gh-actions-doc       h:Y nest:Y bq:. table:Y pre>code:Y   SCORE=4/5   ← best
k8s-resources        h:Y nest:. bq:. table:Y pre>code:Y   SCORE=3/5
wiki-regex           h:Y nest:. bq:Y table:Y pre>code:.   SCORE=3/5
rust-ref-types       h:Y nest:. bq:Y table:Y pre>code:.   SCORE=3/5
… (18 more, all ≤ 3/5)
```

**No candidate scored 5/5, and none had `<blockquote>` and `<pre><code>` together.** Modern
docs sites render notes as styled `<div>`s, so the sources with real blockquotes (Wikipedia,
SQLite, the Rust reference) are exactly the ones that emit bare `<pre>`, and vice versa.

Deviation taken, deliberately, rather than hand-writing the missing constructs (which is the
thing the plan chose a real article to avoid): **two fixtures, both still real Readability
output.** `article-full.html` (GitHub Docs, CC BY 4.0) carries headings, nested lists, the GFM
table and `pre > code`; `article-quotes.html` (Wikipedia, CC BY-SA 4.0) carries the
blockquote, a bare `<pre>`, and a `<figure>`/`<figcaption>` for step 3. Every retained node is
byte-identical to what `extractFromHtml` emitted; only the *selection* of subtrees is ours.
Provenance, licensing and this reasoning are recorded in `src/lib/__fixtures__/README.md`.

**Defect found and fixed that the plan did not anticipate: bare `<pre>` is not fenced, and its
contents get markdown-escaped.** turndown's `fencedCodeBlock` AND `indentedCodeBlock` rules are
both filtered on a `<code>` first child. A `<pre>` without one matches neither and falls
through to ordinary block handling, which drops the fence *and* escapes markdown characters
inside what is really code. Verified against 7.2.4:

```
<pre><code>const a = 1\nconst b = 2</code></pre>  →  "```\nconst a = 1\nconst b = 2\n```"
<pre>const a = 1\nconst b = 2</pre>              →  "const a = 1\nconst b = 2"      (no fence)
<pre><span>SELECT</span> *\n<span>FROM t</span></pre> → "SELECT \\*\nFROM t"        (corrupted)
```

This is not an edge case — it is what Wikipedia, Django's docs, PEPs and SQLite's docs all
emit, since highlighters wrap tokens in `<span>`s inside `<pre>` with no `<code>` wrapper. Six
of the 22 candidates produced bare `<pre>`. AC 1 ("fenced code") is not true without this, so
a `fencedPre` rule now handles every `<pre>` uniformly off `textContent`, with a fence sized
longer than the longest backtick run inside the body so a code sample containing its own
fence cannot break out. Pinned by two tests.

**`codeBlockStyle` REMOVED from the options, reversing the plan's instruction.** The plan calls
`codeBlockStyle: 'fenced'` load-bearing. It is not, once `fencedPre` exists: rules added via
`addRule` take precedence over the built-in commonmark rules, so neither built-in code rule
ever runs, and the option is inert. Proven, not assumed — building the service with
`'indented'` and with `'fenced'` produces **byte-identical output** on both fixtures and on a
synthetic `pre > code`. It is removed rather than kept as defense in depth because inert
config that reads as load-bearing is a trap: a future reader chasing an unfenced-code bug
would flip it, observe no change, and be misled. Fencing is owned by `fencedPre` and pinned by
its own tests. The mutation table below is the evidence that the real guard is covered.

**Every gate proven non-vacuous by mutation** (the plan's own warning was that a naive "code
survived" assertion passes against broken output; each mutation was applied to the module, the
suite run, then reverted):

| Mutation | Result |
|---|---|
| totality guard removed | **2 failed** ✅ |
| `fencedPre` rule removed | **3 failed** ✅ *(recorded as "1 failed"; corrected in rounds 4-5)* |
| `headingStyle: 'atx'` removed | **1 failed** ✅ |
| gfm `tables` plugin removed | **1 failed** ✅ |
| `codeBlockStyle` → `'indented'` | 13 passed ❌ — *this is what exposed the option as inert; see above* |
| (restored) | 13 passed ✅ |

Totality assertions cover `null`, `undefined`, a number, `{}`, `[]`, `true`, 2000-deep nesting,
empty and whitespace-only input, and malformed unclosed markup. A companion test calls raw
turndown on the 2000-deep bomb and asserts it genuinely throws `RangeError`, so the guard's
justification fails loudly if turndown ever changes rather than rotting silently. 1200-deep is
separately asserted to still convert, pinning the plan's measured threshold.

`pnpm test` 87 passed / 9 files, `pnpm exec tsc --noEmit` exit 0.

**`pnpm lint` cannot be run in this repo, and could not before this phase.** `eslint` is
neither a dependency nor configured (`git show main:package.json` matches `eslint` only in the
`lint`/`lint:fix` script lines themselves; no `eslint.config.*` or `.eslintrc*` exists). The
plan's verification checklist inherits this item, so it is reported honestly as unrunnable
rather than ticked. Not introduced by this phase and not fixed here; flagged for Nick.

### 2026-07-25 — Step 3: images stripped ✅

```
$ pnpm vitest run articleToMarkdown
      Tests  19 passed (19)
```

**Defect found by mutation testing: `service.remove(['img'])` silently does nothing.** The plan
specifies `turndownService.remove(['img'])`. It has no effect. turndown resolves a node against
its rule array (the built-in commonmark rules plus anything registered via `addRule`) **before**
it consults the removal list, so the built-in `image` rule matches every `<img>` first and the
removal never runs. Output still contained `![A chart](https://cdn.example.com/x.png)`. Replaced
with an `addRule` on `img` returning `''`. `remove(['script', 'style', 'noscript'])` is kept —
no built-in rule matches those, so removal genuinely applies there, and its mutation fails the
suite.

**How it was caught, and the gate gap it exposed.** Deleting `remove(['img'])` initially left the
suite at 18/18 green: the only image in `article-quotes.html` sits inside a link, and the
separate `imageOnlyLink` rule was deleting the whole anchor, image included. So the suite proved
nothing about a **bare** `<img>` — which is the common case in a real article, not the wrapped
one. A bare-image test was added; with it, deleting either rule now fails.

The empty-link artifact the plan names is real and is handled by `imageOnlyLink`: stripping an
`<img>` leaves its wrapping `<a>` behind, and an anchor with no remaining text converts to
`[](https://…)`. The rule drops only anchors whose entire content was the image; a test asserts
genuine text links still convert, so it is not over-broad.

**No `<figure>` rule was written, reversing the plan's step 3 instruction.** Once the image and
its wrapping link are gone, a `<figure>`'s remaining children convert on their own and the
`<figcaption>` survives as prose **with its inline formatting intact** — the fixture's caption
keeps `` `/r[aeiou]+/g` `` as inline code and `_r_` as emphasis, which the plan's "keep the
prose as plain text" phrasing would have flattened. Writing the rule would also have meant
re-entering `service.turndown()` mid-conversion to render the caption's own markup, which is
worth avoiding. Asserted directly rather than assumed.

Mutation table for this step:

| Mutation | Result |
|---|---|
| `stripImages` rule deleted | **1 failed** ✅ |
| `imageOnlyLink` rule deleted | **1 failed** ✅ |
| `remove(['script','style','noscript'])` deleted | **1 failed** ✅ |
| (restored) | 19 passed ✅ |

**Also corrected this step: the 1200-deep totality test was removed as unsound.** It asserted
1200-deep nesting converts, per the plan's measured threshold. After step 3's rules were added it
began failing — but a binary search measured the deepest passing depth at **1249**, above 1200.
The threshold is a *stack* limit, not a constant: it moves with how many frames the caller
already occupies, so the same depth passes from one call site and fails from another in the same
suite. Pinning any depth is brittle, so the test now asserts a realistic 50-deep document
converts, and the 2000-deep bomb still asserts totality. The contract that matters (never throws)
is unaffected and still covered.

### 2026-07-25 — Step 4: encoding resilience ✅

```
$ pnpm vitest run articleToMarkdown
      Tests  26 passed (26)
$ pnpm exec tsc --noEmit   → exit 0
```

The plan expected this step to be "mostly proving it rather than building it". It was not:
**the `&nbsp;` case the plan explicitly called out is real, and the module needed a fix.**
turndown decodes entities through its DOM, which is correct HTML semantics, and that leaves
`&nbsp;` as a literal **U+00A0** in the markdown. It renders identically to a space and is a
different codepoint, so it silently breaks any construct needing real whitespace (a fence
opener, a list marker, a table delimiter) and the breakage is invisible in a diff.

`convertArticleHtml` now normalizes the no-break space family — U+00A0, U+202F (narrow) and
U+2007 (figure) — to plain spaces after conversion. Written as `\u` escapes rather than literal
characters so the class stays legible and cannot be mangled by an editor. **Zero-width
characters are deliberately left alone**: U+200D is load-bearing inside emoji ZWJ sequences, and
stripping it would corrupt them.

Proven on a real article, not just a synthetic string: `article-quotes.html` contains a genuine
`&nbsp;` in its figcaption, and the test asserts both that the fixture contains the entity and
that no U+00A0 survives conversion.

Other assertions: named entities (`&amp;`, `&quot;`, `&hellip;`, `&copy;`), decimal (`&#8217;`)
and hex (`&#x2019;`, `&#X201C;`, `&#x201D;`, both cases of the `x`) numeric references all
decode; Arabic and Hebrew survive byte-identically; emoji survive including a ZWJ family
sequence and a skin-tone modifier, with the three U+200D joiners counted explicitly; and
non-ASCII inside a code fence (`café — naïve`, `日本語`) survives with no backslash escaping,
where corruption would be worst.

**Mutation:** deleting `.replace(NO_BREAK_SPACES, ' ')` fails 2 tests; restored, 26 pass.

### 2026-07-25 — Step 5: cap-aware truncation ✅

`truncateRendered(rendered, cap, sourceUrl)` added to the same module, pure, operating on the
**final rendered markdown** rather than conversion output.

```
$ pnpm vitest run articleToMarkdown
      Tests  37 passed (37)
```

Marker copy, no em-dash per the product copy rule: `\n\n[Truncated. Full article at <url>]`,
with a test asserting no em-dash appears. The marker's length is subtracted from the budget
*before* cutting, and the URL is bounded to 200 chars (ellipsed) so a pathological URL cannot
consume the budget on its own. Cuts prefer a line boundary, but only when one exists past the
halfway mark — on a single enormous line, falling back to a hard cut beats discarding most of
the budget.

**Fence handling models openers and closers separately**, rather than counting backtick runs.
An opening fence may carry an info string (```` ```js ````), a closing fence may not, and a
block opened with N backticks is only closed by a run of N or more. Treating every run as
interchangeable would miss an unclosed ```` ```js ```` block — unreachable from this module's
own converter, which never emits a language, but reachable through a user's template, which is
part of the rendered string this function is handed.

> **Correction (review round 1):** the sentence originally ending this paragraph, "Covered by
> its own test", was **false**. Review found the whole opener/closer asymmetry was untested — a
> naive parity toggle passed the entire suite. Three tests that distinguish it were added in the
> fix round below. The claim should never have been written without checking it.

The pathological case is defined, not accidental: when the marker alone cannot fit, the rendered
string is still cut to `cap`. `length <= cap` is the invariant that must never break, since
exceeding it is a Payload validation error that would 500 the save. A sweep across caps
`[10, 50, 137, 500, 1000, 4096]` × content sizes `[1, 5, 50, 300]` asserts it holds in all 24
combinations. `truncateRendered` is also total, like the converter: non-string input, and a cap
that is zero, negative, `NaN` or `Infinity`, all return `''` rather than throwing.

Three over-cap cases the plan required, all present: an oversized article; a template
referencing `{{content}}` twice (the case that makes capping conversion output instead of the
final render wrong, since each copy fits and the assembly does not); and a very long static
header. Plus marker-absent for a normal-sized note.

**Mutation table:**

| Mutation | Result |
|---|---|
| marker length not subtracted from budget | **8 failed** ✅ |
| URL not bounded | **1 failed** ✅ |
| fence-closing removed | **2 failed** ✅ |
| pathological-template guard removed | **2 failed** ✅ |
| (restored) | 37 passed ✅ |

### 2026-07-25 — Phase verification

- [x] `pnpm exec tsc --noEmit` exits 0
- [x] `pnpm test` green — **111 passed / 9 files** (74 pre-existing + 37 new)
- [ ] `pnpm lint` clean — **NOT RUNNABLE, and was not before this phase.** eslint is neither a
      dependency nor configured; `pnpm lint` fails with `sh: eslint: command not found` on `main`
      as well. Reported rather than ticked. Flagged for Nick; not fixed here.
- [x] `pnpm build` succeeds — `✓ built in 1.70s`, nitro output generated. Weak by design, as the
      plan says: nothing imports the module from an entry point yet, so this proves no bundling
      property. Real proof comes in phase 2.
- [x] No import of Payload, the DB, or any route. The module's complete import list is two lines:
      `turndown` and `turndown-plugin-gfm`.
- [x] `convertArticleHtml` proven total, and the tests fail if the guard is removed (mutation
      table, step 2)
- [x] The ambient `.d.ts` is committed and `turndown-plugin-gfm` imports typecheck — proven
      load-bearing by removing it and observing TS7016 (step 1)

**Summary of the four deviations from the plan, all recorded above with evidence:** two fixtures
instead of one (no real article has all five constructs); `codeBlockStyle` removed as inert;
`remove(['img'])` replaced with a rule because it silently does nothing; no `<figure>` rule
because the caption survives better without one. Two defects the plan did not anticipate were
found and fixed: bare `<pre>` losing its fence and having its contents markdown-escaped, and
`&nbsp;` leaving a literal U+00A0.

### 2026-07-25 — Fix round 1 (3 blocking from review)

All three reproduced before fixing, then fixed. `pnpm test` **121 passed / 9 files** (was 111),
`pnpm exec tsc --noEmit` exit 0.

**B1 — `truncateRendered` could return roughly DOUBLE the cap.** The one-pass fence closer did
`body.slice(0, budget - closer.length)`; when the closer was longer than the budget that end
index went negative, and `String.slice` reads a negative end as an offset from the END of the
string, so instead of truncating it returned nearly the whole body. Reproduced minimally
(`cap 34 → 37 chars`) and at production scale, entirely within the real 1,000,000-char field
caps:

```
html   = '<pre>' + '`'.repeat(999_942) + '</pre>'          // fits items.extractedHtml
render = convertArticleHtml(html)
truncateRendered(render, 1_000_000, 'https://evil.example.com/a')
  before → 1,999,943 chars   (over cap by 999,943)
  after  →            57 chars
```

Reachable from a hostile article plus a legal user template whose body starts with
`{{content}}`; phase 2 would then write it to `saves.renderedMarkdown` and take the Payload
`maxLength` validation error, i.e. exactly the 500-on-save this function exists to prevent.
Fixed by replacing the single pass with `closeOpenFence`, which iterates to a fixed point
(appending a closer can exceed the budget; re-slicing to make room can cut into the opener and
leave a *different* block open, so one pass is lossy — it has to fall back to dropping the body
where a second pass would have rescued it), clamps every slice bound to be non-negative, and is
followed by a final `out.length <= cap` clamp so the invariant is structural rather than
emergent.

**B2 — a row-less `<table>` silently wiped the ENTIRE article body.** `turndown-plugin-gfm`
filters on `isHeadingRow(node.rows[0])`; with no rows that is `isHeadingRow(undefined)`, which
dereferences `.parentNode` and throws, and this module's own blanket catch then returned `''`
for the whole article. Verified across five shapes (bare `<table>`, caption-only, empty
`<thead>`, empty `<tbody>`, `<colgroup>`-only) — every one returned `''` with real prose on
both sides of it. The user would get a header block, no body, and `extraction: 'empty'`,
indistinguishable from an article that genuinely had no content. This is the 2022-vintage
plugin risk the plan's own risk table anticipated. Fixed with a rule registered after `.use()`
(so it precedes both the plugin's rule and its `keep`) that drops row-less tables.

**B3 — the fence opener/closer logic was entirely untested**, and the execution log claimed
otherwise. Confirmed by replacing `scanFences` with a naive parity toggle: **37/37 still
green**. Three tests added, each killing a distinct targeted mutation (two of the three also
fail against a strict parity toggle): a balanced 4-backtick fence
wrapping a 3-backtick line (which this module's own `fencedPre` emits, so it is not
hypothetical); a ```` ``` ```` block closed by a longer ```` ```` ```` run, per CommonMark;
and an inline ```` ```code``` ```` span that must not be read as an opener. The false coverage
claim is corrected in place above.

**Advisories fixed in the same pass** (they share the truncation code path, so fixing them
separately would have meant touching it twice):

- **A1** — `.slice()` split surrogate pairs, leaving a lone high surrogate that renders as
  U+FFFD in the vault, and stranded ZWJ joiners mid-emoji-sequence. `trimDanglingCodepoint`
  backs off trailing lone surrogates, U+200D and U+FE0F.
- **A2** — the fence closer could itself leave the output inside an open fence, since
  re-slicing to make room could cut into the opening fence. The fixed-point loop re-scans.
- **A3** — headerless tables were `keep`-ed by the plugin as **raw HTML**, carrying remote
  `<img>` tags straight past the image stripping and contradicting spec decision 7. Headerless
  tables are the common case in real articles, so this was a live AC 2 hole, not an exotic one.
  The same new rule now emits their converted children instead, routing cells through every
  rule here. A test asserts the fixture's real header table still renders as GFM, so the
  plugin's working path is not regressed.
- **A6** — the line-boundary preference (an explicit plan step-5 requirement) was untested;
  removing it left the suite green. Now pinned.
- **A7** — a comment read literally `—` (a mangled em-dash); rewritten as prose.

**Mutation table for the fix round:**

| Mutation | Result |
|---|---|
| the ORIGINAL pre-review truncation restored | **3 failed** ✅ |
| table rule removed (B2/A3) | **2 failed** ✅ |
| `!info.includes('`')` opener check removed (B3) | **1 failed** ✅ |
| `ticks.length >= open` weakened to `=== open` (B3) | **1 failed** ✅ |
| surrogate trim removed (A1) | **1 failed** ✅ |
| line-boundary preference removed (A6) | **1 failed** ✅ |
| `if (room <= 0) return ''` removed | 47 passed — **not covered; closed in round 2** |

A **prefix invariant** was added to the sweep while investigating that last row, and is worth
keeping on its own merits: a truncation must return a prefix of its input, modulo the fence
closer this module may append.

> **Correction (review round 2):** the paragraph originally here claimed the `room <= 0` guard
> was "not observable through the public API" and that "no test can distinguish it", citing a
> 200,000-case fuzz. **That conclusion was wrong.** The fuzz only compared the cap, balance and
> prefix invariants; it did in fact report 481 differing outputs, which is the definition of
> observable, and the paragraph's own text said so two clauses earlier. `truncateRendered('````', 3, 'u')`
> returns `''` with the guard and `'``'` without it. A test now pins it (round 2 below).
>
> The same paragraph, and the test comment beside the prefix assertion, also mis-stated the B1
> mechanism: a negative *end* argument to `String.slice` trims from the end, yielding a shorter
> **prefix**, not a suffix (`'abcdef'.slice(0, -2) === 'abcd'`). The over-cap output came from
> trimming the body instead of cutting it to a length, and then appending the closer
> **unconditionally** regardless of size. Both the doc and the code comment are corrected.
>
> **Further corrected in round 3:** this blockquote first said the body was "emptied", which
> only holds when the closer is at least twice the budget. In both repros cited above the body
> was trimmed by a single character (cap 34: 2 + 4 + 31 = 37). The unconditional append is what
> blew the cap, not the size of what remained.

**Advisories accepted, not fixed:**

- **A4** (turndown is superlinear on link-dense documents; 20k anchors ≈ 3.0s, and AC 12's cold
  cache converts up to `limit` articles synchronously per poll) — a real phase 2 concern about
  blocking the event loop, carried to phase 2 rather than changed here.
- **A5** (the `typeof html !== 'string'` guard is a mutation survivor, because the try/catch
  already yields the same result) — accurate. Kept to avoid exception cost on a hot path; the
  log no longer implies the guard itself is what the totality tests exercise.
- **A8** (26 lines of unrelated `pnpm-lock.yaml` peer-resolution churn rode in the deps commit),
  **A9** (`lint` scripts have never been runnable — repo-level, flagged for Nick), **A10**
  (server-only is comment-enforced, not machine-checked; phase 2's pre-conversion decision is
  what keeps it true).

### 2026-07-25 — Fix round 2 (2 blocking from re-review)

`pnpm test` **126 passed / 9 files** (was 121), `pnpm exec tsc --noEmit` exit 0, `pnpm build`
succeeds. Both blocking items were test-coverage gaps in logic added by fix round 1, not live
breaks: the re-review independently confirmed it could not violate the cap, fence-balance or
prefix invariants with any input, across 400,000 fuzz cases.

**Blocking 1 — the `room <= 0` guard was untested, and round 1's justification for that was
false.** Round 1 claimed the guard was unobservable through the public API. It is not:
`truncateRendered('````', 3, 'u')` returns `''` with it and `'``'` without. Round 1's own fuzz
had already reported 481 differing outputs; the error was treating "violates no invariant" as
"produces no observable difference". Now pinned by two assertions, and the false claim is
corrected in place above rather than quietly rewritten.

**Blocking 2 — iterations 2..8 of the `closeOpenFence` fixed-point loop were untested.**
Capping the loop at a single pass left **47/47 green** while silently discarding recoverable
content: for `'````\n' + '`'.repeat(40) + '\n' + '`'.repeat(8)` at cap 8, the loop yields
`'```\n```'` and a single pass yields `''`. This is the same failure shape as B3 one round
earlier — new logic whose replacement leaves the suite green. Three tests added: the
content-preservation case above, and a 30-rung descending fence ladder swept across caps 1-120
that pins termination and the cap bound. The phrase "one pass cannot be correct" was also
overstated: a one-pass version *is* correct, just lossy, so what the loop actually buys is
content preservation, which is now what the test asserts.

**Advisories fixed in the same pass:**

- **A3** — the stated rationale for the prefix invariant was factually wrong in both the test
  comment and this document. A negative *end* argument to `String.slice` trims from the end,
  giving a shorter **prefix**, not a suffix. The real B1 mechanism was trimming the body instead
  of cutting it to a length, and then appending the enormous closer unconditionally regardless of
  size. Corrected in both places; the invariant itself is kept on its own merits.
  *(Round 4: this sentence originally said "emptying the body", which is only true when the closer
  is at least twice the budget. Round 3 corrected the copy of it in the blockquote above and
  missed this one, 46 lines below.)*
- **A4** — a row-less `<table>` carrying a `<caption>` dropped the caption prose, which the
  rule's own comment claimed could not happen. The rule now emits converted `content` in both
  branches, so an empty table still yields nothing while a caption survives. Simpler than the
  version it replaces.
- **A5** — `trimDanglingCodepoint` stripped a legitimate trailing U+FE0F, silently rewriting
  `⚠️` to `⚠`. A variation selector modifies the character *before* it, so it is content when
  that character survived; only lone high surrogates and dangling U+200D joiners are removed now.
  Pinned by a test whose cap is computed so the cut lands exactly on the selector.
- **A6** — the `grandparent?.firstChild === parent` clause in `isHeadingRow` was unreachable
  (implied by the `!parent.previousSibling` check beside it). Removed.

**Advisories accepted, not fixed:**

- **A7** — the final `out.length <= cap` clamp is provably unreachable and therefore a permanent
  mutation survivor. Kept deliberately: it is what makes the cap invariant structural rather
  than dependent on the loop above it staying correct through future edits. Documented as such
  in the code.
- **A8** — round 1's "three tests each fail against parity counting" overstated it; two do. The
  sentence is corrected above.

**Round 2 mutation table:**

| Mutation | Result |
|---|---|
| `room <= 0` guard removed | **1 failed** ✅ (was 47 passed) — *guard since deleted, see round 4* |
| loop capped at one pass | **1 failed** ✅ (was 47 passed) |
| U+FE0F stripped again | **1 failed** ✅ |
| row-less caption dropped again | **1 failed** ✅ |
| (restored) | 52 passed ✅ |

Independently confirmed by the re-review and not re-litigated here: the hand-rolled
`isHeadingRow` is strictly weaker than the plugin's, so no table can slip back to the raw-HTML
`keep` path, and the one shape where they disagree produces byte-identical output; the loop
bound of 8 is sufficient (a 2000-iteration variant produced zero differences across 500,000
cases); no ReDoS in any new regex; and the new table rule adds no superlinearity.

### 2026-07-25 — Fix round 3 (2 blocking from third review)

`pnpm test` **126 passed / 9 files**, `pnpm exec tsc --noEmit` exit 0, `pnpm build` succeeds.

**Blocking 1 — a live correctness defect, not just coverage: truncation could seal a lone
surrogate in the MIDDLE of the output.** Round 1 added `trimDanglingCodepoint`, but applied it
*around* `closeOpenFence` rather than inside it. `closeOpenFence` makes its own cuts (the
initial clamp to budget, and `slice(0, room)` when making space for a closer), and it appends
the closer **on top** of them — so a split surrogate pair ends up buried mid-string where a
trailing trim can never reach it. Reproduced at production scale with the real converter:

```
md  = convertArticleHtml('<pre>' + '😀'.repeat(600_000) + '</pre>')
truncateRendered(md, 1_000_000, 'https://example.com/some-article')
  before → 1,000,000 chars, with '\ud83d' at index 999,932 (renders as U+FFFD in the vault)
  after  →   999,999 chars, no lone surrogate
```

Fixed at the root rather than by patching the symptom: a single cutting primitive, `cutTo`,
clamps the bound non-negative and backs off any dangling remnant. The three cut sites inside the
truncation path were routed through it, and each is individually pinned.

> **Correction (review round 4):** this paragraph originally claimed `cutTo` "now performs
> **every** cut in this module" and that "no caller can produce a split character by slicing
> directly". **Both were false when written.** Two bare slices remained — the marker's URL bound
> and the line-boundary cut — and the first was live: it split an astral character in an
> attacker-supplied feed URL, sealing a lone surrogate mid-marker. Round 4 fixes that defect,
> routes both remaining sites through `cutTo`, and only now is the claim true. It also said
> "all three cut sites"; there are five.

**The test for exactly this invariant was vacuous.** `does not leave a lone surrogate or
dangling joiner at the cut` only ever fed *unfenced* samples, so the cut always happened on the
one path where the outer trim did work. It now also feeds fenced variants (where
`closeOpenFence` owns the cut), asserts across the whole output rather than only its end, and
checks lone LOW surrogates as well as high.

**Blocking 2 — round 2's own correction claim was false.** It stated that a module comment
reading "one pass cannot be correct" had been "reworded". No module comment ever contained that
phrase: it was in *this file*, and it had not been reworded — it sat 104 lines above the claim
that it was fixed. Now actually reworded (one pass is correct, just lossy), and the round-2
sentence corrected to stop calling it a module comment.

**That is the third false claim in this log across three rounds** (round 1: "Covered by its own
test"; round 2: "not observable through the public API"; round 3: "is reworded"). Every one was
an assertion written without checking it, in a document whose whole purpose is evidence. The
pattern, not any individual slip, is the finding worth carrying forward: **state only what was
run, and re-read the thing being corrected before claiming it was corrected.**

**Advisories fixed:**

- **A1** — the round-2 blockquote said the body was "emptied" by the negative slice. It was
  trimmed by one character in both cited repros; "emptied" only holds when the closer is at
  least twice the budget. Corrected in place.
- **A2** — the two genuinely unreachable branches in `closeOpenFence` (the post-append re-check
  and the post-loop fallback) are now documented as deliberate backstops, so they read as such
  instead of as live logic. Both are permanent mutation survivors by construction, like the
  final clamp.

**Advisories accepted, not fixed:**

- **A3** — `fencedPre` reads `textContent`, which includes any `<script>`/`<style>` text nested
  inside a `<pre>`, bypassing `remove(['script', …])` there. Cosmetic: the result is inert
  fenced text, nothing executes or is fetched, and Readability strips scripts upstream. Left
  alone rather than hand-rolling a DOM walk in a hot replacement.
- **A4** — `isHeadingRow`'s early exits are mutation survivors. Deliberate, and the reason is
  now understood rather than assumed: the predicate only *routes* between two rules that emit
  byte-identical markdown in every disagreeing shape (the third review confirmed this across
  261 table shapes), so its internals cannot be observed through output. Adding a test that
  reached them would mean testing the predicate directly rather than any behavior.
- **A5** — `docs/HANDOFF.md` is stale; `review-code` rewrites it at phase close, which is where
  it gets corrected.

**Round 3 mutation table:**

| Mutation | Result |
|---|---|
| all `cutTo` calls in `closeOpenFence` reverted to bare slices | **1 failed** ✅ |
| only the `room` slice reverted | **1 failed** ✅ |
| only the outer body cut reverted | **1 failed** ✅ |
| (restored) | 52 passed ✅ |

### 2026-07-25 — Fix round 4 (2 blocking from fourth review)

`pnpm test` **129 passed / 9 files**, `pnpm exec tsc --noEmit` exit 0, `pnpm build` succeeds.

**Blocking 1 — the same defect class round 3 claimed to eliminate at the root, on the one cut
site it missed.** `buildMarker` bounded a long URL with a bare `url.slice(0, 199)`, which splits
a surrogate pair, and then appended `…]` on top — sealing a lone surrogate mid-marker where
nothing downstream can trim it. `sourceUrl` is the feed item's link, so it is **untrusted,
attacker-controlled input**, and an IRI carrying an astral character past 200 chars is trivially
constructible:

```
url = 'https://example.com/2026/07/' + 'a'.repeat(170) + '😀' + '?utm_source=' + 'x'.repeat(40)
truncateRendered('body text '.repeat(500), 1000, url)
  before → lone '\ud83d' at index 997  →  U+FFFD in the user's note
  after  → clean
```

Fixed, plus a test sweeping the emoji across every offset near the 200-char boundary so the cut
lands on either half of the pair. The line-boundary cut was routed through `cutTo` in the same
pass; that one is **behaviourally inert** (a character retained before a `\n` can only be a
dangling remnant if the input already had one) and is a uniformity change, not a fix. Said
plainly rather than counted as coverage.

**Blocking 2 — round 3's own headline claim was false.** It stated `cutTo` "performs every cut
in this module" and "no caller can produce a split character by slicing directly", while two
bare slices remained, one of them live. Round 3's advisory fix also claimed to have corrected
the "emptying the body" wording "in place" while correcting only one of the two copies of that
sentence — the other sat 46 lines below, untouched. Both corrected above, and the claim is now
true rather than aspirational.

**That is five false claims across four rounds**, and round 4's pair is the worst of them: they
were written *in the round whose stated lesson was "re-read the thing being corrected before
claiming it was corrected"*, and one asserted a root-cause fix was complete while the live
instance of that same bug sat two functions away. The corrective actually adopted, rather than
another promise: **a claim of the form "X now does Y everywhere" is not written until the
mechanical check behind it has been run** — here, `grep -n '\.slice(' src/lib/articleToMarkdown.ts`,
which takes seconds and would have caught it every time.

**Advisories fixed:**

- **A1** — the `room <= 0` guard added in round 2 became **dead** once round 3's `cutTo` clamped
  negative bounds to zero: the guard-less path reaches the same `''` one iteration later, with
  zero differing outputs across a 300,000-case differential fuzz. It has been deleted rather
  than left as a third unreachable backstop, and the round-2 table row is annotated. Behavior is
  unchanged and its test still passes.
- **A2** — "all three cut sites are individually pinned" was wrong twice over: there are **six**,
  and two are not pinned. Corrected with the real accounting below. *(Round 5: round 4 said
  "five" — it missed the final clamp at `:229`. The miscount was corrected with another
  miscount, made without re-running the `grep -n 'cutTo('` that this round's own corrective
  names.)*
- **A3** — step 2's mutation row recorded `fencedPre` removal as "1 failed". Corrected.
  *(Round 5: the round-4 correction wrote **4**, which is HEAD's 55-test count, not step 2's.
  A row in step 2's table has to be that table's number: at `3aaec03` with the 13-test suite it
  is **3 failed / 10 passed**; at HEAD it is 4 of 55. One wrong number swapped for another
  wrong-for-that-table number, which is the same carelessness one layer down.)*
- **A4** — the line-boundary bare slice, folded into blocking 1's fix above.

**Advisory accepted, not fixed:** `docs/HANDOFF.md` is stale; `review-code` rewrites it at phase
close.

**Round 4 mutation table — all six `cutTo` call sites, individually** (the site list is
`grep -n 'cutTo(' src/lib/articleToMarkdown.ts`, run rather than recalled; round 4 published this
table headed "every call site" while listing five of six):

| Site | Mutation | Result |
|---|---|---|
| `:182` marker URL bound | → bare `slice` | **1 failed** ✅ |
| `:214` outer body cut | → bare `slice` | **1 failed** ✅ |
| `:220` line-boundary cut | → bare `slice` | 55 passed — inert, see below |
| `:229` final clamp | → bare `slice` | 55 passed — **provably unreachable**, the structural backstop round 2's A7 already documented |
| `:251` `closeOpenFence` initial cut | → bare `slice` | **1 failed** ✅ |
| `:276` `closeOpenFence` room cut | → bare `slice` | **2 failed** ✅ |
| `cutTo`'s own negative clamp | removed | **1 failed** ✅ |
| (restored) | | 55 passed ✅ |

"Inert" for `:220` means precisely this, measured rather than asserted: HEAD and a bare-slice
variant differ on 41 of 30,000 fuzz cases, and in every one the difference is dropping a dangling
remnant **the input already contained** — never preventing a split this module would have
created. Routing it through `cutTo` is uniformity, not a fix, and the row reports 55-passed
rather than dressing it as coverage.

`grep -n '\.slice(' src/lib/articleToMarkdown.ts` now returns exactly two live results, both
*inside* `cutTo`/`trimDanglingCodepoint` themselves (bounds already clamped), plus one match in
a comment. That grep is the check that should have preceded round 3's claim.

### 2026-07-25 — Fix round 5 (0 blocking; advisories closed)

Review 5 returned **CLEAN — 0 blocking**, the first round with nothing live wrong. It could not
construct an input that splits a character, breaks the cap, leaves a fence open, or exhausts the
loop, and it independently re-derived the `room <= 0` deletion as behaviour-neutral (600,000
randomized cases plus an exhaustive sweep of every string of length ≤ 7 over `` {`, \n, a} `` ×
caps 1-12: zero differing outputs). Every row of all eight mutation tables was re-run at its own
commit and reproduces, and the full-suite counts reproduce at every commit
(75 / 87 / 93 / 100 / 111 / 121 / 126 / 126 / 129).

The three documentation advisories are fixed here rather than carried, because they are the
recurring failure of this phase rather than incidental:

- A stale test comment pinned a guard deleted in round 4. Rewritten to describe the behavior it
  actually pins.
- Round 4's "every `cutTo` call site" table listed **five of six**, omitting the final clamp.
  Corrected to all six, with the two unpinned sites named and explained.
- Round 4's correction of the step-2 `fencedPre` row replaced a wrong number (1) with a number
  right for HEAD but wrong for that table (4). It is **3** for step 2's 13-test suite.

Both of the latter two are corrections that were themselves wrong — the same mistake one layer
down, in the round that named the corrective. `pnpm test` **129 passed / 9 files**,
`pnpm exec tsc --noEmit` exit 0, `pnpm build` succeeds.

**Carried to phase 2 — a real security note, not a phase-1 change.** Review 5 probed 20 hostile
HTML shapes. Nothing that fetches a remote resource survives conversion (`iframe`, `object`,
`embed`, `video`, `audio`, `picture`/`srcset`, `input[type=image]`, `td[background]`,
`style:url()`, tracking pixels, lazy-loaded `data-src`/`srcset`, and images inside a *header*
table all emit nothing; `<script>`, `<svg onload>` and `<form>` emit nothing or inert fenced
text). Two things do pass through, and phase 2 is where the note gets assembled and rendered:

1. `javascript:` and `data:text/html;base64,…` URLs survive as ordinary markdown links.
2. A newline inside an `href` or `title` injects raw lines into the note body — an
   `<a href="https://e.com/a\n```\ninjected\n">` emits a literal fence-opener line.

Both are turndown behavior on Readability-cleaned input, and this module's own invariants hold
against them (cap and fence-balance verified on the injected text). They matter wherever the
markdown is rendered to HTML or a link is made clickable, which is phase 2/3 territory:
**never render this markdown to HTML unsanitized** (the demo preview is the surface to watch).

### Phase 1 — final state

Five review rounds, **9 blocking findings** total (3 / 2 / 2 / 2 / 0). Three were live defects
that would have shipped: truncation exceeding its cap by ~1M characters at production scale, a
single row-less `<table>` silently wiping an entire article body, and split surrogate pairs
sealed mid-note from an attacker-controlled feed URL. The rest were coverage gaps in logic added
by the previous round's fix, and **five were false claims in this log** — the dominant failure
mode of the phase, and the one worth carrying into phase 2.

The corrective that stuck is mechanical, not a resolution: **a claim of the form "X now does Y
everywhere" does not get written until the check behind it has been run.** For this module that
check is one `grep`. Rounds 3, 4 and 5 each published a completeness claim without it, and each
was wrong.

## Review log

- 2026-07-25 — changes requested — 3 blocking / 5 advisory (just-in-time review, findings
  empirically reproduced against the real packages rather than inferred). B1: step 1's gate
  was literally broken, since a vitest file of bare imports fails with "No test suite found
  in file" — a correct install would have reported failure. B2: `convertArticleHtml` was
  not required to be total, and turndown genuinely throws (TypeError on non-string,
  RangeError on ~2000-deep nesting; independently confirmed, with 1200 deep still passing).
  That contradicts the spec's save-never-fails promise, and worse, phase 2's outbox render
  loops over every pending entry, so one bad article would 500 the whole response and block
  the bridge client from draining any capture. B3: browser-bundle safety was asserted
  nowhere while phase 2 step 3 committed unconditionally to importing the module from
  client-only `demo.tsx`, and this phase's `pnpm build` check is vacuous for that purpose
  since nothing imports the module from an entry point yet.
- 2026-07-25 — revised — all 3 blocking resolved. The module is now declared server-only and
  phase 2 step 3 changed to pre-convert the demo fixture in Node instead of importing the
  converter into the client bundle, which also keeps the demo deterministic for
  `gate-demo.mjs`'s golden string. Advisories folded in: the `__fixtures__/` deviation is
  acknowledged, the truncation budget now subtracts the marker's own length and bounds the
  URL, the `extraction.ts` citation corrected to `:11-12`, and the context7 source for
  turndown's API recorded.
- 2026-07-25 — **implementation review round 5 — CLEAN, 0 blocking / 4 advisory.** Phase 1
  complete. Advisories: three documentation-accuracy fixes applied in this round (a stale test
  comment, a mutation table listing 5 of 6 call sites, a step-2 row corrected to the wrong
  table's number); the fourth is a `javascript:`/`data:` link and newline-in-`href` note carried
  to phase 2, recorded in the Execution log. 129 tests, typecheck clean, build clean, CI green.
- 2026-07-25 — implementation review round 4 — changes requested — 2 blocking / 4 advisory
  (a bare `slice` splitting an astral character in an untrusted feed URL; the previous round's
  own completeness claim false).
- 2026-07-25 — implementation review round 3 — changes requested — 2 blocking / 5 advisory
  (surrogate pair sealed mid-output by cuts made inside the fence loop; a false correction claim).
- 2026-07-25 — implementation review round 2 — changes requested — 2 blocking / 8 advisory
  (two untested guards in round 1's fix, plus a false "not observable" claim).
- 2026-07-25 — implementation review round 1 — changes requested — 3 blocking / 10 advisory
  (cap invariant breakable at production scale; a row-less table wiping the article body; the
  fence scanner wholly untested).
- 2026-07-25 — **approved** — 0 blocking. All three re-verified empirically rather than
  read: the bare-import vitest file does fail with "No test suite found"; turndown's throw
  table is exact (1200-deep passes, 1500/1800/2000 all `RangeError`); and turndown's
  `browser` field is present while `exports` is genuinely absent, which is what makes the
  server-only call correct. The phase-1 / phase-2-step-3 pair was checked for coherence and
  nothing else in phases 2 or 3 assumes the converter runs client-side. `gate-demo.mjs` was
  confirmed to be a plain Node `.mjs`, so the drift guard can import the real converter
  directly. On the open question of whether a converter throw should report `failed` rather
  than `empty`: the stance stays `empty`, since a `failed` classification would require
  threading a second signal out of a function deliberately kept total and pure, for a case
  (a deeply-nested-div bomb surviving Readability) that is vanishingly rare.
