---
title: OPML export — Phase 1, parser hardening
status: approved
spec: ../../specs/riverbed-opml-export.md
phase: 1
asana: 1217000276674627
created: 2026-07-29
updated: 2026-07-30
---

# Phase 1 — Parser hardening

Teach `parseOpml` to decode XML entities, behind a regression net written first. This phase is a
standalone correctness fix: OPML files from other readers escape `&` as `&amp;`, so a feed URL with
a query string is imported today as a **different, wrong URL**. It ships on its own PR without
waiting for phase 2.

## AC ledger

| Spec AC | This phase |
|---|---|
| 1 — structural characterization tests | **closes** |
| 2 — `parseOpml` decodes entities via `decodeEntities` | **closes** |
| 3 — escaped query-string URL imports correctly | **closes** |
| 4 — nothing else regresses | **closes** |
| 5–12 | open — phase 2 |

Phase 2 leaves none open.

## Steps

Each step ends in one verifiable output that gates the next.

### Step 1 — Pin the structural behavior BEFORE touching the parser

Write `src/lib/opml.test.ts` covering only what phase 1 must **not** change:

- nested folders (`<outline text="A"><outline text="B"><outline type="rss" …/></outline></outline>`)
- a self-closing feed outline vs a paired one, and the fact that a non-self-closing outline pushes
  its label onto the folder stack (the behavior AC 7 later depends on)
- `</body>` popping the stack
- the shape guard: `<body/>` → `null`, `<body></body>` → `[]`, `<body />` → `[]`,
  a document with no `<opml` → `null`
- a **no-entity** document, asserted against its exact current output (this is AC 4's byte-identical
  case, so it must exist before the change)

Do NOT assert entity behavior here. Those assertions belong to step 2 and would have to be
rewritten by it, which is exactly the AC 1 / AC 2 / AC 4 contradiction the spec review caught.

**Verify:** `pnpm vitest run src/lib/opml.test.ts` → green, against the **unmodified** parser.
Commit this file on its own, before step 2's change, so the regression net demonstrably predates
what it guards.

### Step 2 — Decode entities in `parseOpml`

Import `decodeEntities` from `./textDecode` and apply it to both captured values in `parseOpml`
(the `xmlUrl` match and the `title`/`text` label). No other change to the function; the folder-stack
logic is untouched.

**Preserve `undefined` on the label — do not decode unconditionally.** `decodeEntities` is typed
`(s?: string | null): string` and returns `''` for a falsy input (`src/lib/textDecode.ts:35-36`), so
the obvious `const label = decodeEntities(token.match(…)?.[1])` silently turns "no `title`/`text`
attribute at all" into `entry.title: ''` where it is `undefined` today. Decode only when the match
succeeded:

```ts
const raw = token.match(/(?:title|text)=["']([^"']*)["']/i)?.[1]
const label = raw === undefined ? undefined : decodeEntities(raw)
```

`entry.title` has no downstream reader today (`runOpmlImport` consumes only `entry.url` and
`entry.folder`, `src/lib/opml.ts:170,175`), so this is type hygiene rather than a live bug — but it
is a silent shape change inside the one function this phase exists to make trustworthy, and step 1's
characterization set does not pin the attribute-absent case. **Add that case to step 1**, asserting
`title` is `undefined`, so the guarantee is a test rather than a comment.

Add the AC 2 behavior table to `src/lib/opml.test.ts` as a new describe block (the step-1
assertions stay exactly as written):

| input | expected |
|---|---|
| `&amp;` | `&` |
| `&lt;` | `<` |
| `&gt;` | `>` |
| `&quot;` | `"` |
| `&apos;` | `'` |
| `&#39;` | `'` |
| `&#x27;` | `'` |
| `&#8217;` | `’` (U+2019) |
| `&amp;lt;` | the literal text `&lt;` |
| `&amp;amp;` | `&amp;` |
| `&nosuchentity;` | unchanged |

Assert the table for a **folder label and a `xmlUrl`**, not just one — the bug is in both captures.

**Verify:** `pnpm vitest run src/lib/opml.test.ts` → green, with step 1's structural assertions
passing unmodified. Confirm the diff touches no step-1 assertion (`git diff` on the test file shows
additions only).

### Step 3 — Prove it end to end against a live import

Extend `scripts/gate-opml.mjs`'s existing fixture with one feed whose `xmlUrl` carries an escaped
ampersand in a real, reachable query string, then assert the created `feeds` row's `url` is the
**decoded** value.

**How to read the row back, since the script has no existing path for it.** `gate-opml.mjs` reads
`/api/subscriptions` and uses its `MongoClient` only for pre-run cleanup
(`scripts/gate-opml.mjs:52-58`) — it never reads `feeds`. Use `/api/subscriptions?depth=1`, which
embeds the feed doc, rather than adding a second Mongo read: it asserts what the API actually serves,
and it keeps the gate's existing auth path. Assert on the embedded `feed.url`.

**Use the real corrupted URL from production rather than inventing one.** The 2026-07-30 measurement
(see Clarifications) found exactly one live instance of this bug in the corpus, which makes it the
honest fixture — the gate then proves the fix against the case that actually occurred:

```
escaped (what an OPML file carries, and what is stored today):
  http://blog.hubspot.com/CMS/UI/Modules/BizBlogger/rss.aspx?tabid=6307&amp;moduleid=8441&amp;maxcount=25
decoded (what the row must hold after this phase):
  http://blog.hubspot.com/CMS/UI/Modules/BizBlogger/rss.aspx?tabid=6307&moduleid=8441&maxcount=25
```

Assert the decoded form, on the stored `url` string and nothing else. `addFeedForUser` writes
`url: feedUrl` — the value as parsed — and puts any redirect target in `resolvedUrl` separately
(`src/lib/feedActions.ts:90`), so `feed.url` is exactly `parseOpml`'s output.

**Corrected 2026-07-30, measured rather than assumed.** An earlier draft of this step claimed the bug
makes HubSpot "serve the wrong content". It does not, for this feed: the endpoint 301s to a canonical
`blog.hubspot.com/marketing/rss.xml` and **ignores `tabid`/`moduleid`/`maxcount` entirely** — both the
escaped and decoded forms return the same 50-item Marketing feed. The accurate statement is narrower
and still sufficient:

- The stored URL is **not the URL the OPML expressed**, which is the defect regardless of who is
  lenient about it.
- It fails **silently in every case** — the request returns 200, so nothing in `lastStatus` or
  `consecutiveFailures` would ever surface it. An assertion on fetch success cannot catch this.
- The consequence bites on any publisher that **honors** its query string (a WordPress
  `?feed=rss2&cat=N` category feed returns the wrong category). HubSpot merely happens not to.

So the gate asserts the stored string, which is the actual contract, and does not assert anything
about response content.

**The plan's local-fixture-server fallback is not viable — do not reach for it.** `feedFetcher`'s SSRF
guard resolves every target and rejects `127.0.0.0/8` among other private ranges
(`src/lib/feedFetcher.ts:84-96`, enforced in `assertSafeUrl` at `:112-124`). A localhost fixture would
be refused before connecting, `addFeedForUser` would return `ok: false`, the row would be skipped, and
**no feed row would exist for the assertion to fire against** — the precise "passes for the wrong
reason" failure this step is written to avoid. If HubSpot ever dies, substitute another *public* feed
with a genuine query string; a fixture server would need the guard disabled, which a gate must not do.

**Verify:** `docker compose -f docker-compose.dev.yml up -d`, `pnpm dev`, then
`node scripts/gate-opml.mjs` → all `ok:` lines, zero `FAIL:`. Confirm the new assertion actually
fires by temporarily reverting step 2 and re-running: it must FAIL. (A gate that cannot fail when
the behavior is wrong is not a gate.)

### Step 4 — Regression sweep

**Verify:** `pnpm test` and `pnpm typecheck` both clean. Re-read the `git diff` for
`src/lib/opml.ts` and confirm it changes only the two capture sites.

## Traceability

| Spec AC | Proven by |
|---|---|
| 1 | Step 1's gate (green against the unmodified parser, committed first) |
| 2 | Step 2's behavior table, asserted on both a label and an `xmlUrl` |
| 3 | Step 3's live gate, plus its mutation check (revert → gate fails) |
| 4 | Step 2's untouched-assertion check + step 4's suite/typecheck sweep |

## Risks

| Risk | Fallback |
|---|---|
| `decodeEntities` decodes more than the five XML predefined entities (`&nbsp;`, `&mdash;`, `&rsquo;`, numeric). A folder label containing `&hellip;` now imports as `…` rather than literally. | Accept — this is exactly what the reader already does at render, so it makes import agree with display rather than diverge. Covered by step 2's table. |
| **Over-decoding a URL** whose query string contains a parameter named like an entity *followed by a semicolon* (`?a=1&reg;b=2` → `?a=1®b=2`). | Real but vanishingly rare; requires the `;`, so the common `&copy=`/`&reg=` forms are untouched (the regex demands a terminating semicolon). Accept and note; a URL-specific decoder that only handles the five predefined entities is the fallback if it ever fires. |
| A non-conformant OPML with a **raw** `&` in a URL (`?a=1&b=2`, unescaped) behaves differently from an escaped one. | It does not: the raw form is captured intact by `[^"']*` and `decodeEntities` leaves it alone. Add it to step 1's no-entity case so this is pinned, not assumed. |
| Step 3's chosen public feed goes away or rate-limits, making the gate flaky. | **Fallback corrected 2026-07-30: substitute another PUBLIC feed, not a local fixture server.** The original fallback was unworkable — `feedFetcher`'s SSRF guard rejects `127.0.0.0/8` (`src/lib/feedFetcher.ts:84-96`), so a localhost fixture is refused before connecting and the row is skipped, leaving nothing for the assertion to fire against. The assertion is still about `parseOpml`'s output rather than the publisher, so any public feed with a genuine query string serves. |
| **A whitespace-producing label now yields NO folder where it used to create a junk one.** `text="&#32;"` previously created a folder literally NAMED `&#32;`; decoded it becomes `' '`, and `runOpmlImport` gates assignment on `entry.folder?.trim()`, so the entry lands at the top level instead. `&nbsp;` reaches the same outcome. | **Accept — it is the better behavior**, but it IS a semantic change to import outcomes rather than a pure decode, so it is recorded rather than absorbed. Pinned by a test (`opml.test.ts`, "decodes a whitespace-only label"). That test also surfaced a pre-existing divergence worth knowing: `textDecode.ts:12` maps `nbsp` to a **plain U+0020**, not U+00A0. Not changed here — this phase touches no part of `decodeEntities` — and tracked separately. |
| **Folder duplication on re-import of a pre-fix file.** Once labels decode, `resolveFolderId` (`src/lib/opml.ts:42-77`) still matches on the EXACT `name`, so a folder stored under an encoded name no longer matches its decoded form: the re-import creates a second folder and repoints the subscription at it, orphaning the first. The unique `(user, name)` index (`src/collections/Folders.ts:39`) does not catch this — the two strings genuinely differ, so the create succeeds silently. | **Accept and document**, on the same footing as the feed-URL case the spec already accepts (`riverbed-opml-export.md:104-109`). Fixing it means changing `resolveFolderId`/`runOpmlImport`, which the spec puts out of scope for phase 1. **Measured on 2026-07-30: 0 of 1 production folders carry an entity and 0 are orphaned, so no user is exposed today** — this is a documented property of the change, not a pending migration. Re-measure before phase 2 ships if folder count has grown. |

## Verification

Run before calling phase 1 done:

1. `pnpm vitest run src/lib/opml.test.ts` — green
2. `pnpm test` — green
3. `pnpm typecheck` — clean
4. `node scripts/gate-opml.mjs` against a running dev server — zero `FAIL:`
5. Mutation check: revert `src/lib/opml.ts`, confirm both the table test and the gate FAIL, restore
6. `git log --oneline -- src/lib/opml.test.ts src/lib/opml.ts` shows the test commit before the
   parser commit
7. `git diff` on `src/lib/opml.ts` touches only the two capture sites

## Clarifications

### Session 2026-07-30

**The folder-duplication risk was measured, not argued.** The JIT review raised it as BLOCKING and
its severity turned entirely on a fact neither the plan nor the review could settle by reading: does
any existing folder actually carry an entity in its name? A read-only production query answered it:

```
folders total: 1
folders whose name contains an entity: 0
folders referenced by none (already orphaned): 0
```

So the risk is real in mechanism and empty in practice. It is recorded in the Risks table as an
accepted, documented consequence rather than treated as a migration — and with a re-measure trigger,
since "0 of 1 folders" is a fact with a short shelf life.

**The same query found the bug this phase fixes, live in production.** One of 54 feed rows:

```
http://blog.hubspot.com/CMS/UI/Modules/BizBlogger/rss.aspx?tabid=6307&amp;moduleid=8441&amp;maxcount=25
```

Two consequences. First, step 3 now uses this URL as its fixture instead of an invented one, so the
gate proves the fix against the case that actually occurred. Second, **repairing that row is NOT part
of this phase** — the spec puts repair of already-corrupted subscriptions out of scope
(`riverbed-opml-export.md:104-109`), and this phase stops the bug rather than cleaning up after it.
It is tracked separately.

Worth stating plainly because it changes how the fix reads: this corruption is **silent**. HubSpot
receives a parameter named `amp;moduleid` and returns HTTP 200, so the feed never appears in
`consecutiveFailures` and no existing signal would ever have surfaced it. That is the argument for
the phase being a live bug fix rather than export-feature groundwork.

*(Corrected later in this same session — an earlier version of this paragraph also claimed the feed
"serves the wrong content", which measurement disproved for this endpoint. See Step 3's entry: HubSpot
301s to a canonical feed and ignores the params. The silence is the defect; wrong content is the
consequence only where a publisher honors its query string.)*

**Two mechanical review findings applied into the steps** rather than only noted here: preserving
`undefined` on an absent label in step 2 (`decodeEntities` returns `''` for falsy input, which would
silently reshape `entry.title`), and naming `/api/subscriptions?depth=1` as step 3's read-back path
(the gate script has no existing `feeds` read).

**Not carried:** a pre-existing `decodeEntities` defect where a malformed numeric reference such as
`&#12a;` decodes to `\f` instead of being left verbatim, contradicting the function's own doc
comment. Out of scope for this phase, which changes no part of `decodeEntities`, and tracked
separately so it is not lost.

## Execution log

### 2026-07-30 — Step 1 COMPLETE (characterization net, committed before the parser change)

`src/lib/opml.test.ts`, 16 assertions across 5 describe blocks, run against the **unmodified**
parser:

```
$ pnpm vitest run src/lib/opml.test.ts
 Test Files  1 passed (1)
      Tests  16 passed (16)
```

Coverage matches the step's list, plus the two cases the JIT review added: the attribute-absent case
(`title` stays `undefined`, the exact shape `decodeEntities`' `''` return would break) and the raw
unescaped `&` in a query string (which must round-trip untouched both before and after the change,
since `&b=2` has no terminating semicolon for the decoder to match).

Two current behaviors pinned that read as quirks and are deliberately NOT fixed here:

- `<body/>` returns `null` while `<body />` returns `[]`, because the guard is `/<body[\s>]/` and `/`
  is neither.
- An **unclosed** feed outline pushes its own label onto the folder stack, so the next feed inherits
  it as a folder. This is the corruption AC 7 depends on and the reason the phase 2 exporter must
  emit the self-closing form.

No entity assertions in this file, by design — they arrive in step 2 as a separate describe block, so
this net is never rewritten by the change it guards.

### 2026-07-30 — Step 2 COMPLETE (entities decoded, both captures)

`decodeEntities` applied to the `xmlUrl` and `title`/`text` captures, each guarded so `undefined`
survives rather than collapsing to `''`.

```
$ pnpm vitest run src/lib/opml.test.ts
 Test Files  1 passed (1)
      Tests  40 passed (40)          # 16 from step 1, unchanged + 24 new
```

**Both diff gates green:**

```
$ git diff --numstat src/lib/opml.test.ts
70      0       src/lib/opml.test.ts          # additions only — zero deletions
$ git diff -U0 src/lib/opml.test.ts | grep -E "^-[^-]"
                                              # no removed lines at all
```

The parser diff touches only the two capture sites plus the `decodeEntities` import; the folder-stack
logic, the shape guard and the self-closing detection are byte-identical.

The 11-row table is asserted **twice** — once on a folder label, once on an `xmlUrl` — with each input
wrapped in `F…F` sentinels so a decode that also trimmed would be caught rather than coincidentally
passing. Two extra cases: the real production HubSpot URL, and a document mixing different entities
across a label, a title and a url in one parse.

**Mutation check (pulled forward from step 3, since it is free at the unit level):**

```
parser REVERTED:   Tests  22 failed | 18 passed (40)
parser RESTORED:   Tests  40 passed (40)
```

**The 18 survivors are accounted for exactly, not waved through** — this is the check that says
whether the new assertions actually bite:

- **16** are step 1's structural assertions, which MUST be decode-independent. Their survival is the
  point of the phase, not a gap.
- **2** are the `&nosuchentity;` rows (label + url). They assert a *no-op* property — an unrecognized
  entity is returned verbatim — so they produce the same result with or without the change and are
  **structurally incapable of failing under this mutation.** Worth keeping as a guard against a
  future over-eager decoder, but they discriminate nothing here and are not counted as evidence.

So 22 of the 24 entity assertions are load-bearing, and the 2 that are not are named rather than
folded into a headline number.

### 2026-07-30 — Step 3 COMPLETE (live import gate, and a mutation check that had to be redone)

`scripts/gate-opml.mjs` gains the escaped-query feed plus three assertions. Against a running dev
server on `localhost:3000` and Mongo on `27019`:

```
ok: three survivors subscribed (created 1, reused 2)
ok: the escaped-query feed was imported at all (guards against a silent skip)
ok: escaped &amp; in a query string is stored decoded (got "…?tabid=6307&moduleid=8441&maxcount=25")
ok: no literal &amp; survives into the stored feed url
gate-opml: all assertions passed          # 12 of 12
```

The "imported at all" assertion is not padding: every other assertion in this group is vacuously true
if the row is missing, which is the failure mode the step was written to avoid.

**THE FIRST MUTATION CHECK WAS INVALID AND PASSED — recorded because the failure is reusable.**
`git checkout src/lib/opml.ts` printed `Updated 0 paths from the index` and reverted nothing: the
step-2 change was already COMMITTED, so checkout restored the *fixed* file from the index. The gate
then passed and looked like proof that the assertion could not fail. **A mutation check that reports
"passed" is a contradiction in terms — the mutant must FAIL — and that inversion is the only thing
that caught it.** The real revert needs the pre-fix commit:

```
$ git checkout 3d2fdab -- src/lib/opml.ts     # the commit BEFORE the parser change
$ grep -q decodeEntities src/lib/opml.ts && echo PRESENT || echo ABSENT
ABSENT — parser genuinely reverted
```

With the parser genuinely reverted:

```
unit:  Tests  22 failed | 18 passed (40)
gate:  FAIL: escaped &amp; in a query string is stored decoded
             (got "…?tabid=6307&amp;moduleid=8441&amp;maxcount=25")
       FAIL: no literal &amp; survives into the stored feed url
       gate-opml: 2 failure(s)
```

Restored, and verified restored rather than assumed: `git diff HEAD -- src/lib/opml.ts` empty,
suite back to 40/40.

**Attribution is clean, and one observation needed chasing before it could be called that.** The
reverted run reported `created 0, reused 3` — surprising, since an escaped URL should canonicalize to
a new feed. The dev database turned out to hold TWO hubspot rows, and the escaped one's ObjectId
timestamp puts it ~10 days old: pre-existing data from an import made with the buggy parser, not
residue from this run. So the reverted parser produced the escaped URL, matched that old row, and the
assertion read its escaped `url` — the discrimination is real. Same database, two parsers, two
different results.

**Advisory, not fixed here:** `gate-opml.mjs` creates feed rows and never removes them (true before
this phase — xkcd and Daring Fireball behave the same way). It is not bulk seeding, so it does not hit
the failure class that degraded the browser gates, but the dev database does accumulate. Out of scope
for this phase; noted rather than silently absorbed.

### 2026-07-30 — Step 4 COMPLETE (regression sweep)

```
$ pnpm test
 Test Files  23 passed (23)
      Tests  370 passed (370)

$ pnpm typecheck
typecheck exit=0            # tsc --noEmit, no diagnostics
```

Phase diff against `main`:

```
 docs/plans/riverbed-opml-export/phase-1-parser-hardening.md | 304 +++
 docs/plans/riverbed-opml-export/phase-2-export-route-and-ui.md | 193 +++
 docs/specs/riverbed-opml-export.md                          | 279 +++
 src/lib/opml.test.ts                                        | 234 +++
 src/lib/opml.ts                                             |  17 +-
```

`src/lib/opml.ts` is the only production file touched: +17/−2, confined to the two capture sites plus
the `decodeEntities` import. The folder-stack logic, shape guard and self-closing detection are
byte-identical, which is what makes step 1's 16 structural assertions meaningful evidence rather than
a formality.

## Verification results

All seven items from the Verification checklist, with real results:

| # | Check | Result |
|---|---|---|
| 1 | `pnpm vitest run src/lib/opml.test.ts` | 40 passed (40) |
| 2 | `pnpm test` | 370 passed (370), 23 files |
| 3 | `pnpm typecheck` | exit 0, no diagnostics |
| 4 | `node scripts/gate-opml.mjs` | 12 of 12 `ok:`, zero `FAIL:` |
| 5 | Mutation check: revert → unit + gate FAIL, restore | unit 22 failed / gate 2 failures; restored to 40/40 and an empty `git diff HEAD`. **First attempt was invalid and is written up in step 3.** |
| 6 | Test commit precedes parser commit | `3d2fdab` (tests) → `823cd9f` (parser) |
| 7 | `src/lib/opml.ts` diff touches only the two capture sites | confirmed, +17/−2 |

### 2026-07-30 — Review round 1: 0 blocking, 4 advisory, ALL FOUR ACTIONED

None blocked the phase. All were taken anyway: two were defects of mine, and the other two close gaps
phase 2 would have inherited.

**A1 — a dead gate assertion, removed.** `!/&amp;/.test(feed.url)` could only be true when the
equality assertion above it already passed (the decoded URL contains no `&amp;`), and its `?? ''`
made it PASS when the row was missing — the exact vacuity step 3 was written to avoid. Replaced with
a genuinely independent check that reads the import report's row url, i.e. `entry.url` straight off
`parseOpml`, rather than what `addFeedForUser` chose to persist. A regression that decoded on the way
to the database but not in the parser's output now fails one and passes the other.

**A2 — a shipped comment asserted something this phase had already measured to be false.** `opml.ts`
claimed the bug makes the request "return 200 for the wrong content". Step 3 disproved that for the
cited endpoint and the correction was written into one place in this file but **not** into the code
comment or into the Clarifications paragraph. Both fixed. The accurate claim is narrower: the stored
URL is not the URL the OPML expressed, it fails silently in every case, and wrong content follows
only where the publisher honors its query string.

**A3 — `title` vs `text` is positional, and nothing pinned it.** `(?:title|text)=` returns whichever
attribute appears FIRST, not a precedence. Pre-existing and unchanged here, but the spec makes
`parseOpml` phase 2's round-trip oracle while its exporter emits both attributes. Now pinned by a test
asserting both orders. **Mutation-checked:** making `title` win unconditionally fails exactly that one
test (1 failed / 41 passed).

**A4 — decoding silently changed folder assignment, untested.** `text="&#32;"` used to create a
folder literally named `&#32;`; decoded it is `' '`, which `runOpmlImport`'s `entry.folder?.trim()`
gate turns into NO folder. Better behavior, but a semantic change rather than a pure decode, so it now
has a test and a Risks row.

> **The A4 test failed first, and the reason is worth keeping.** It asserted `&nbsp;` → U+00A0 and
> failed with `expected ' ' to be ' '` — two strings that render identically. `textDecode.ts:12` maps
> `nbsp` to a **plain U+0020**, not U+00A0, diverging from the HTML spec. The assertion is now written
> `String.fromCharCode(0x20)` with an explicit `.not.toBe(0xa0)`, so the code point is stated rather
> than pasted and this cannot recur invisibly. The divergence itself is pre-existing, out of scope
> here, and tracked separately.

**Re-verified after the fixes:**

```
$ pnpm test          Test Files  23 passed (23)   Tests  372 passed (372)
$ pnpm typecheck     exit=0
$ node scripts/gate-opml.mjs      12 of 12 ok:, zero FAIL:
```

**Mutation check re-run against the full revert, with the new assertions in place:**

```
unit:  Tests  23 failed | 19 passed (42)
gate:  FAIL: escaped &amp; in a query string is stored decoded
       FAIL: parseOpml's own output for the escaped entry is decoded
       gate-opml: 2 failure(s)
```

The 19 survivors reconcile exactly: 16 step-1 structural assertions (which must be decode-independent),
the 2 `&nosuchentity;` no-op rows, and the new title/text ordering test (also decode-independent by
design). The gate now fails on **two independent signals** rather than one plus a tautology.

Restored and verified restored: `grep decodeEntities` present, suite back to 42/42.

**What the review verified rather than took on trust**, recorded so a later reader knows what was
actually covered: it executed SSRF payloads (`&#49;&#50;&#55;.0.0.1`, `evil.example&#x40;169.254.169.254`,
`[&#58;&#58;1]`, `&#106;avascript:`) through the real guard and confirmed decoding is strictly safer —
the guard now inspects the true target instead of a string that merely failed DNS, and every crafted
target still lands in a forbidden CIDR or scheme. It also confirmed decoding cannot change *parsing*
(both regexes run on raw text; the decode applies only to the extracted capture, so a decoded quote or
angle bracket cannot re-split a token), and measured the parser cost at 1,000 feeds: 0.23 ms → 0.70 ms,
immediately followed by 1,000 network round trips. No change warranted.

### 2026-07-30 — Review round 2: 0 blocking, 2 advisory, both actioned

Round 2 earned its keep by fact-checking round 1's own fixes rather than re-reviewing the original
diff — which is exactly where it found something.

**A2 was only PARTIALLY fixed, and round 2 caught it.** The corrected "wrong content" claim had been
fixed in `opml.ts` and in this plan file, but an untouched copy of the original false claim was still
sitting in `opml.test.ts` — a file this branch adds. That is an unactioned instance of the very defect
round 1 raised, so it was fixed on sight rather than carried into phase 2. Now zero occurrences remain
anywhere under `src/` or `scripts/`.

**Two assertions that could not fail, removed.** `expect(nbsp…).not.toBe(0xa0)` cannot fail while the
`.toBe(0x20)` above it passes (a string cannot equal both), and `trim()` returning `''` follows from
the value already asserted. This is the same class as the dead gate assertion round 1 removed, so
leaving it while having just fixed its twin would have been inconsistent. The test was also renamed
from "…which downstream then treats as no folder" to "…at the parser boundary", because everything it
asserts is a property of the string the parser returns; the importer's `trim()` gate is described in
its comment but not exercised by it.

**Proof the removed assertions were inert:** the full-revert mutation check returns
`23 failed | 19 passed` both before and after removing them — an identical result, which is what
"cannot fail" means in practice.

**Verified after round 2's fixes:** `pnpm test` 372/372 across 23 files, `pnpm typecheck` exit 0,
suite restored to 42/42 after the mutation, working tree clean.

**What round 2 confirmed rather than assumed.** It traced that `report.report[].url` really is
`entry.url` off `parseOpml` and not a persisted value — the persisted path diverges independently via
`feedActions.ts:47` (`.trim()`) and `:57` (autodiscovery can REASSIGN the url), so the gate's two
assertions genuinely read different documents through different code paths. It hexdumped
`textDecode.ts:12` to confirm `nbsp` → U+0020, and hexdumped the pasted literal in the test to confirm
it is a real U+0020 — the precise invisible-character trap that test exists to document. It also
confirmed AC 1's regression net is intact by diff (`git diff 3d2fdab..HEAD -- src/lib/opml.test.ts`
removes zero lines), which is what makes the pre-commit ordering evidence rather than ceremony.

**One nuance recorded, deliberately not "fixed":** the new gate assertion CAN pass when the entry was
skipped, because a skipped row still carries `{ url: entry.url }`. That is correct scoping — parser
output is decoded whether or not the fetch succeeded — and the skip case is caught upstream by the
survivor count and the explicit "imported at all" assertion, so the gate as a whole cannot false-pass.

### 2026-07-30 — A commit silently reverted the fix, and how it was caught

Worth writing down because it nearly shipped and nothing in the test evidence would have shown it.

**What happened.** The mutation checks revert the parser with
`git checkout 3d2fdab -- src/lib/opml.ts`. That command does not only touch the working tree — **it
stages the old blob into the index.** Restoring afterwards with `cp` put the correct file back in the
working tree but left the index holding the PRE-FIX version. The next commit staged only
`opml.test.ts` and this plan file by explicit path, and the already-staged `opml.ts` rode along
regardless. The result was a commit whose message was about tests and whose diff quietly removed the
entire feature (`1 file changed, 2 insertions(+), 21 deletions(-)`).

**Why every green check still passed.** The working tree was correct throughout, so `pnpm test`,
`pnpm typecheck` and the gate all ran against the FIXED code and all reported green. Test evidence
cannot detect this class of error — the tests never see the index.

**What caught it:** `git status` was not clean after the commit. `src/lib/opml.ts` showed as modified
when nothing had been edited, and the diff was the whole feature. A dirty tree after a commit is the
signal; the green suite is not.

**Fixed by** staging the correct file and amending, rather than adding a follow-up commit — a commit
that breaks the build must not stay in history (`docs/HANDOFF.md`'s own standing rule). Then verified
per commit rather than only at HEAD:

```
3d2fdab  hits=0   pin parseOpml's structural behavior   # correct: tests land BEFORE the fix
823cd9f  hits=4   decode XML entities
e60e0a5  hits=4   gate
2e70ba3  hits=4   action review advisories
e94471c  hits=4   finish the correction                 # amended
```

**The standing lesson, beyond this repo:** after ANY mutation check that used `git checkout <commit>
-- <path>`, run `git reset -- <path>` (or re-stage deliberately) before the next commit. Staging
explicit paths is NOT sufficient protection, because the danger is what is *already* staged. And check
`git status` is clean after every commit in a session that ran mutations.

## Review log

- 2026-07-30 — JIT review-plan (pinned Sonnet subagent, pass 1 of 2) — 1 blocking / 4 advisory.
  Blocking (folder duplication on re-import) resolved by measurement against production plus a
  documented Risks-table row; 2 advisories applied into steps 2 and 3; 1 advisory tracked as an
  out-of-scope follow-up; 1 discarded as cosmetic. Verified clean by the reviewer: staleness against
  current `main`, the AC ledger against the spec and phase 2, sequencing, risk fallbacks, all 11 rows
  of step 2's decode table (checked empirically against the real `decodeEntities`), and the
  double-decode trace from `parseOpml` through to `feeds.url` / `feeds.title`. **Verdict: approved.**
- 2026-07-30 — review-code round 1 (pinned Opus subagent) — **0 blocking / 4 advisory.** All four
  actioned rather than carried, two of them author defects. Reviewer independently executed SSRF
  payloads through the real guard, measured parser cost at 1,000 feeds, and confirmed decoding cannot
  change tokenisation.
- 2026-07-30 — review-code round 2 (pinned Opus subagent, re-review of the fixes) — **0 blocking /
  2 advisory, both actioned.** Caught that round 1's A2 fix was incomplete (the false claim survived
  in the test file) and that two new assertions could not fail. **Phase 1 exits at zero blocking
  findings after 2 of 3 permitted passes.**
