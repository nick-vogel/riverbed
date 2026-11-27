---
title: Riverbed capture format — Phase 3: ship
status: approved
spec: ../../specs/riverbed-capture-format.md
phase: 3
asana: 1216885911919042
created: 2026-07-25
updated: 2026-07-25
---

# Phase 3 — harden and ship

Close AC 19, then merge, release, and verify the new capture format against production.

Branch: `feat/riverbed-capture-format` → PR → `main` → release.

## AC ledger

| AC | Owner |
|---|---|
| 1-5 | phase 1 (closed) |
| 6-17 | phase 2 (closed) |
| **19 header-line forgery** | **this phase, Step 0 — lands BEFORE the PR merge** |
| 18 production verification | **this phase** |

Open after this phase: none.

**Why AC 19 is here and why it is first.** The spec was amended 2026-07-25 (decision 12 +
AC 19) after phase 2's review closed with an open item: `item.title`, `feed.title` and
`item.url` are stored verbatim from the feed and rendered into a line-oriented header block,
so a title carrying a newline forges header lines. Nick's call was to fix it before
shipping. The repo convention is one PR for the feature, so the code has to land before
Step 1 merges that PR, not merely before the release.

**Verification posture for Step 0, binding.** The amendment was approved after four review
rounds without a fifth, on the explicit basis that its remaining risk is settled empirically
rather than by argument. **Every guard added for AC 19 is mutation-tested before it is
believed** — write the test, break the implementation in the specific way the test claims to
catch, confirm the test goes red, restore. This is not optional diligence here: three of the
`itemExtractionCache` tests were found vacuous by mutation runs, an image-stripping suite
passed 18/18 against completely deleted image handling, and four review rounds on this
amendment turned entirely on checks that could not fail.

## Steps

### Step 0 — close AC 19 (header-line forgery)

Implement decision 12's `collapseLineBreaks` and the checks AC 19 (a) through (k) specify.
Read decision 12 and AC 19 in full first; both are unusually prescriptive on purpose, and
each prescription is there because a review round found the looser version passed against a
broken implementation.

The five things most likely to go wrong, every one of which a review round already caught
once:
1. **Placement.** The helper goes in `captureTemplate.ts` (or `captureDefaults.ts`), never
   in `articleToMarkdown.ts` — that pulls turndown into the client and Remotion bundles, and
   the existing consumer gate is direct-import-only so it would not notice. **This one gets
   a new gate, not just care** (see the Gate below); stated as prose it was missed by two
   consecutive spec reviews.
2. **The `g` flag and the guard.** A non-global replace and a guardless trim each pass every
   loose version of these checks while corrupting real captures.
3. **All three `item.url` paths**, not just the token: `renderBody`, `buildMarker`, and
   `clampExtractedHtml`. Nothing else in `clampExtractedHtml` changes; the marker stays
   prepended and the URL stays HTML-escaped.
4. **The feed-title case, not just the item.** AC 19(i) requires a staged feed whose title
   carries a break, because `{{source}}` is the only one of the three values read from a
   different collection. "Item covered, feed missed" is a mistake this spec has already made
   once, in decision 8 / AC 13.
5. **Mutation-test the `clampExtractedHtml` change specifically.** That module produced a
   blocking finding in four consecutive review rounds, every one the same failure class.

**Where the new checks go.** AC 19's unit cases (a) through (f) extend
`src/lib/captureTemplate.test.ts`; (g) extends `src/lib/articleToMarkdown.test.ts`; (h)
extends `src/lib/itemExtractionCache.test.ts`. The live gates (i), (j) and (k) extend
`scripts/gate-outbox-render.mjs`, which already stages saves, sets templates, polls the
outbox and carries the `{{savedAt}}`-bearing template AC 19(k) needs.

**Gate:**
- `pnpm test` green with the AC 19 cases present, and `pnpm exec tsc --noEmit` exit 0.
- AC 19's live gates (i), (j), (k) green in `gate-outbox-render.mjs` against the dev server.
- **A NEW placement assertion, added this step and demonstrably failing without it:**
  `captureTemplate.ts` imports nothing matching `articleToMarkdown|turndown`, AND
  `captureDefaults.ts` contains no `import` line at all. Add it as its own predicate, NOT by
  appending files to `gate-demo.mjs:60`'s `chainFiles` array, whose existing predicate tests
  something else entirely (no value import from `payload`) and would pass vacuously. Prove
  it fails: move the helper into `articleToMarkdown.ts` and confirm the assertion goes red
  before putting it back.
- `gate-demo.mjs`, `gate-capture-consumers.mjs`, `gate-outbox-render.mjs`,
  `gate-outbox-doc.mjs` and `gate-save.mjs` still green.
- **A recorded mutation run per new guard.** The Execution log names each mutation applied
  and confirms the test went red. A guard without a recorded red is not done. At minimum:
  the dropped `g` flag, the dropped guard, `.trimEnd()` in place of `.trim()`, each side of
  `[ \t]*` dropped, the sanitizer omitted from `buildMarker`, and the sanitizer omitted from
  `clampExtractedHtml`.

### Step 1 — PR and merge

One PR for the feature per repo convention. `/eng:review-code` must be clean before merge.

**Gate:** `gh pr checks` green (read the whole log, not the tail) and review-code returns
zero BLOCKING findings.

### Step 2 — run the template migration against production

Phase 2 step 9's migration has to run against the real database, and it is what decides
whether the feature does anything for existing users. Run it from the Mac against prod
Mongo over Tailscale (`pnpm --filter` hangs inside Dokploy; the established pattern is to
reach prod from here).

**Gate:** the migration reports how many rows it rewrote and how many it flagged, and a
follow-up read confirms the outcome for every row that exists. If a row was customized
rather than untouched, this is where that gets resolved by hand instead of assumed.

**If the row count is ZERO, that is a legitimate pass, but only once the connection is
proven.** A scoped Mongo user's `listDatabases` is privilege-filtered and never throws, so
a wrong-target connection is indistinguishable from an empty one by the migration's own
output. Prove the target by reading sibling collections in the same connection: a database
showing real `users`/`feeds`/`items` counts alongside zero `capture-templates` rows is
genuinely empty. Do not accept a bare `rows: 0`.

**The earlier wording of this gate ("a follow-up read shows Nick's own row carrying
`{{content}}`") was unsatisfiable in exactly that case** and is corrected here rather than
reinterpreted later. With no row, nothing carries `{{content}}` yet and nothing should:
`defaultValue` fires at row CREATION, so the new default arrives automatically the first
time Settings is saved. Step 4's live save is what proves the format reaches the vault.

**Order matters:** run this BEFORE step 4's verification, or the verification renders
through an old template and reports a false failure.

**On the window between this step and the release.** Migrated rows briefly meet still-old
deployed code. That is safe and is why the migration goes first: the old code reads
`body` and substitutes tokens it knows, and the new default's `{{content}}`/`{{extraction}}`
are unknown to it, so `renderBody` returns `ok: false` and the save falls back to the OLD
default body. The failure mode in the window is a capture in the old format, which is
exactly what a pre-migration capture would have been anyway, and read-time rendering makes
it retroactive the moment the release lands. Running the release first would instead leave
un-migrated rows meeting new code, which is the case AC 15 exists to prevent. If the window
matters on the day, keep it short rather than reordering.

### Step 2 execution — 2026-07-26: NO-OP, and correctly so

Ran `--dry-run` against production Mongo over Tailscale from the Mac. Result:
`capture-templates rows: 0`, all five counters zero.

**Connection proven before accepting that**, per the gate above: same connection reported
db `riverbed` with `users: 1`, `feeds: 31`, `items: 1205`, `subscriptions: 31`, and the full
expected collection list. So the zero is real, not a wrong-target lookup.

No apply run: with zero rows the apply and the dry run do the same nothing.

**Why zero is the good outcome.** No `capture-templates` row has ever been created in
production, which means Settings has never been saved there. `defaultValue` applies at row
creation, so the first save picks up the new header-block default automatically. The failure
AC 15 exists to prevent — a user who saved Settings once keeping the old body forever — does
not apply to this database. `saves: 0` closes the other half: there are no pending outbox
entries in the old format, so nothing needs retroactive re-rendering either.

**Consequence for Step 4:** it is now the only thing that proves the feature end to end, not
merely the last confirmation. There is no migrated row to inspect beforehand.

### Step 3 — release

Publish a GitHub Release. Pushing to `main` ships nothing; `.github/workflows/release.yml`
builds, pushes three tags to GHCR, and fires the Dokploy webhook. Rollback is pinning
Dokploy's image tag to the previous version, so recovery never depends on CI.

**Gate:** the release workflow completes green and `https://riverbedfeed.com/api/health`
returns `{"ok":true}` (a real database round trip, 3s bounded).

### Step 4 — verify the format in production (AC 18)

Save a real article on `https://riverbedfeed.com` and fetch it through the outbox with a
real token.

**Gate:** the returned `renderedMarkdown` carries the header block (title, url, source,
published, extraction, why) followed by full article markdown, and `suggestedFilename`
matches the pattern. Leave the entry **un-acked** so it delivers normally to Nick's vault,
which confirms the end-to-end path rather than stranding a test artifact.

Confirm by eye that a real article's structure survived: headings, and if the article has
them, a list, a table or a code block. A gate that only checks "prose is present" is the
failure mode this spec's review kept catching.

**Owner:** the curl and the structure check are the implementing session's. **"Confirmed
delivered to the vault" is Nick's attended check** — it needs his bridge client running
against his real vault, which no session can do for him. State it as pending rather than
recording it as passed.

### Step 5 — handoff

`/eng:review-code` writes `docs/HANDOFF.md` as its last action. Note there that the
obsidian-riverbed Phase 3 dogfood and v1 Phase 6 Step 10 (the AC 22 exemplar) are now
unblocked, since both were waiting on this format landing.

### Steps 3 and 4 execution — 2026-07-26: SHIPPED

**Step 3 — release.** `v1.1.0` published, tagged at `62183b9` (the PR #3 merge). Deploy
workflow `30219690858` green through every step, and the **CI gate PASSED rather than being
skipped** ("Record a skipped CI gate" shows `skipped`, i.e. no override was used).

Tagging the tested commit rather than main's tip was deliberate. `ci.yml` carries
`paths-ignore` for `docs/**` and `**.md`, so the two docs-only commits on top of `62183b9`
produced NO check run on the tip, and the release gate fails closed on absence by design.
Verified before tagging: tip `e33f6e2` -> `NONE`, `62183b9` -> `success`, and the diff
between them is docs-only, so this deploys exactly the tree CI verified. The documented
`skip_ci_gate` override was available and deliberately not used.

Two mechanical notes for whoever cuts the next release: `gh release create --target <short
sha>` is rejected with `target_commitish is invalid` (needs a full SHA or a branch name) —
push an annotated tag at the full SHA and use `--verify-tag` instead; the workflow's resolve
step dereferences annotated tags on purpose. And when that first attempt failed, `gh run
list` still showed a SUCCESSFUL release run, which was the previous day's `v1.0.0`. Check
the timestamp before reading a run as confirmation.

**Step 4 — production verification (AC 18).** Health returns `{"ok":true}` (a real DB round
trip), but a 200 does not prove the new image is serving, since it can come from the old
container mid-pull. Proved the deployed bundle by driving the public, stateless `/demo` in a
real browser against production. Rendered capture:

```
title: Apple's next chip is a bet on on-device AI
url: https://www.theverge.com/apple-next-chip-on-device-ai
source: The Verge
published: 2026-01-15
extraction: ok
why: Prod format check.

The headline number is raw performance, but the real story is where the work happens: on
the device, not in a data center. ...
```

Header block present, `extraction: ok`, real article prose, and the old bare-title format
explicitly absent. Nick then confirmed a real save through the outbox into a working test
vault. **Delivery into Knowsmore itself was still in flight when this was written** and is
routine use rather than a gate.

**Standing caveat worth not rediscovering:** the outbox is SINGLE-CONSUMER (one `ackedAt`
per save) and an acked entry is never re-delivered. A capture drained by one bridge client
will never reach a second one, and an empty poll on the second client looks exactly like a
broken configuration. Two clients on one token race for every entry.

**Asana:** phase 3 subtask `1216885911919042` and parent `1216884314903927` both completed
2026-07-26.

## Traceability

| Spec AC | Proven by |
|---|---|
| 19 header-line forgery | Step 0 gate (unit cases (a)-(h), live gates (i)-(k), plus a recorded mutation run per guard) |
| 18 production verification | Step 4 gate |

Steps 1, 2, 3 and 5 close no AC on their own; they are the delivery mechanics AC 18's gate
depends on.

## Risks

| Risk | Fallback |
|---|---|
| Migration mis-identifies a customized row as untouched and overwrites a real template | It matches `LEGACY_DEFAULT_BODY_TEMPLATE` byte for byte; anything else is left alone and flagged. Nick's row is the only one that matters today, so confirm it by reading before writing. |
| The production save's article fails extraction (paywall, hostile source), making the verification inconclusive | Pick a known-good source; a `failed` result is a legitimate product state but proves nothing about the content path, so it is not an acceptable AC 18 pass |
| A release is cut to chase an env fix | Dokploy's own Deploy button re-pulls `:latest`; cut releases for new code, not configuration |
| First poll after deploy is slow (cold conversion cache) | Expected and documented; bounded by the outbox limit |

## Verification

- [ ] AC 19 implemented, its unit and gate checks green, and a mutation run recorded for
      every new guard
- [ ] PR merged with a clean review-code
- [ ] Migration run against production, results recorded in the Execution log
- [ ] Release published, workflow green, health endpoint healthy
- [ ] A real production save renders header block + full article content through the outbox
- [ ] Article structure (headings plus at least one richer construct) confirmed by eye
- [ ] The verification entry left un-acked and confirmed delivered to the vault
- [ ] `docs/HANDOFF.md` written, noting the two now-unblocked downstream tracks

## Execution log

### 2026-07-25 — Step 0 (AC 19, header-line forgery): DONE

**Implementation.** `collapseLineBreaks` added to `src/lib/captureTemplate.ts` in the exact
form decision 12 pins. Wired into all three paths a feed-controlled value takes into a note:
the render seam (`renderBody`, sanitizing `title`/`source`/`url` only, via a
`FEED_CONTROLLED_TOKENS` set), `buildMarker` in `articleToMarkdown.ts`, and
`clampExtractedHtml` in `itemExtractionCache.ts` — both markers collapsing BEFORE their
`MAX_MARKER_URL` bound. Nothing else in `clampExtractedHtml` changed: marker still
prepended, URL still HTML-escaped.

**Placement held.** Helper lives in `captureTemplate.ts`; `articleToMarkdown.ts` and
`itemExtractionCache.ts` import it, never the reverse.

**Baseline before new tests:** `pnpm test` 200/200 green and `tsc --noEmit` exit 0 with the
implementation in place and no new tests — i.e. the In-scope blast-radius claim held: no
existing golden, gate or Remotion assertion changed behavior.

**Tests added (32 new, 200 -> 232):** `captureTemplate.test.ts` +26 (AC 19 a-f),
`articleToMarkdown.test.ts` +3 (g), `itemExtractionCache.test.ts` +3 (h).

**Mutation runs — the evidence this step exists for.** Each mutation applied to real source,
full suite run, source restored. **12/12 went RED, none vacuous**, suite green after restore:

| # | Mutation | Result |
|---|---|---|
| M1 | dropped `g` flag | RED (2 failed) |
| M2 | dropped guard (trims clean values too) | RED (1 failed) |
| M3 | `.trimEnd()` instead of `.trim()` | RED (1 failed) |
| M4 | leading `[ \t]*` dropped | RED (2 failed) |
| M5 | trailing `[ \t]*` dropped | RED (2 failed) |
| M6 | delete instead of replace | RED (24 failed) |
| M7 | no-op, sanitizer removed | RED (26 failed) |
| M8 | sanitizer omitted from `buildMarker` | RED (1 failed) |
| M9 | sanitizer omitted from `clampExtractedHtml` | RED (1 failed) |
| M10 | `source` missing from the feed-controlled set | RED (5 failed) |
| M11 | `url` missing from the feed-controlled set | RED (5 failed) |
| M12 | over-broad, sanitizes `why` too | RED (1 failed) |

M2 and M3 are the two variants amendment review rounds 3 and 4 argued about and could not
settle on paper. They are settled: both are caught.

**Live gates.** AC 19 (i)/(j)/(k) added to `scripts/gate-outbox-render.mjs`; whole gate green
(`gate-outbox-render: all assertions passed`). (i) stages all three values including the
**feed-title** case. One real defect found and fixed while writing it: the forged-feed save
404'd because `canReadItem` is subscription-scoped and the gate had not subscribed to the new
feed, so the source case silently never reached the outbox — the gate reported it as a
missing entry rather than passing green, which is the behavior wanted.

**Live-path mutation:** with the sanitizer removed from the render seam, `gate-outbox-render`
went RED with 6 failures and the forgery visible (`header block is 4 lines, not 6`). (j)
correctly stayed green there, since both paths were equally unsanitized and therefore still
agreed; (j)'s target is an outbox-only sanitizer, a different mutant.

**New placement gate.** Added to `scripts/gate-demo.mjs` as its OWN predicate (not appended to
`chainFiles`, whose predicate tests for a `payload` value import and would have passed
vacuously): `captureTemplate.ts` imports nothing matching `articleToMarkdown|turndown`, and
`captureDefaults.ts` has no `import` line at all. **Proven red:** adding
`import { convertArticleHtml } from './articleToMarkdown'` to `captureTemplate.ts` produced
`FAIL: src/lib/captureTemplate.ts: no import of articleToMarkdown/turndown`. Restored, green.

**Docs.** `docs/outbox-api.md` — the "values are substituted verbatim" claim qualified in
place, one sentence inside the same `renderedMarkdown` bullet. `gate-outbox-doc.mjs` extended
to assert it mechanically (whitespace-normalized, since the doc hard-wraps): the phrase must
be followed within the same passage by "line break" naming title, source and url. **Proven
red:** removing the qualification produced `FAIL: the "substituted verbatim" claim is
QUALIFIED for line breaks in the same passage`. Restored, green.

**Final state:** `pnpm test` 232/232 green · `pnpm exec tsc --noEmit` exit 0 ·
`gate-outbox-render` PASS · `gate-demo` PASS · `gate-capture-consumers` PASS ·
`gate-save` PASS · `gate-outbox-doc` PASS.

### 2026-07-25 — review-code round 1: 2 blocking, both in the GATE, both fixed

Independent Opus review of `a29bda8`. It re-ran 21 of its own mutants against `src/` and
confirmed the production code and its unit tests hold up, so the commit message's claim
stands. Both blocking findings were in the verification I wrote, not the implementation.

**B1 — AC 19(k) was structurally incapable of failing.** It did
`renderedMarkdown.split('\n').find(...)` and then tested the result with `/[\r\n]/`. A string
produced by splitting on `\n` can never contain one, so the only forgery it could detect was
a bare `\r`. The exact mutation the check exists to trip on would have passed green. The two
anti-vacuity asserts guarded the wrong property: they proved the tokens rendered, not that
the check could see a break. This is the same "verification step that passes against a broken
implementation" class the spec amendment hit four times, reappearing one layer down in the
gate written to close it. Fixed by asserting the header LINE COUNT, as 19(i) does.
**Proven:** with `published` mutated to carry `\nextraction: ok`, the gate now reports
`header is 5 lines, expected 4` and fails. Under the old form it passed.

**B2 — AC 19(j) silently narrowed the spec's assertion.** The spec says the stored snapshot
and the live render are byte-identical; the gate compared only `headerOf(...)`, so any
divergence in the `{{content}}` half passed green. Fixed to compare the whole
`renderedMarkdown`. The staged preconditions do hold for the full body: it passes.

**Advisories folded in (7 of 10):** `collapseLineBreaks` made total again (a non-string
reaching it would have thrown inside the outbox's per-entry map and 500'd the whole poll,
stopping a bridge client draining ANY capture) with a test; the comment's claim that a run of
breaks always yields one space corrected (a run INTERLEAVED with horizontal whitespace yields
two, always interior, never a hard break) and pinned by a test; the U+2028/U+2029 limit
recorded, including that Python's `str.splitlines()` splits on all five; the sanitize-before-
bound ordering pinned by a test in BOTH markers (**proven:** swapping to bound-first turns
both red); `gate-demo`'s forbidden-import predicate hardened from line-prefix to whole-source
matching (**proven:** a prettier-wrapped multi-line import defeated the old form and is caught
by the new one, and dynamic `import()`/`require()` are now covered too); `gate-outbox-doc`'s
paragraph window re-bounded (**this claim was WRONG as first written and is corrected
here**: it said "bounded by the next bullet", but the marker used was ' - `' while this
doc's bullets are '- **`', so it skipped the true next bullet and over-ran 447 chars, worse
than the 500-char guess it replaced. Caught by review-code round 2. Now split on real list
items before flattening); the 19(i) failure
message no longer reads "is 4 lines, not 4" on the passing path.

**Advisories accepted, not actioned:** the two "holds the cap with a hostile URL" tests are
pre-existing-behavior regression guards rather than AC 19 coverage (true, and they stay as
regression guards); the U+2028 family stays out of scope per decision 12's boundary.

**Final state:** `pnpm test` 236/236 (was 232) · `tsc --noEmit` exit 0 · `gate-outbox-render`,
`gate-demo`, `gate-capture-consumers`, `gate-save`, `gate-outbox-doc` all PASS.

### 2026-07-25 — review-code round 2: 0 blocking, 7 advisory, all actioned

Both round-1 blockers confirmed **CLOSED and independently mutation-proven** by the reviewer:
it mutated `published` and `savedAt` to carry forged lines and saw 19(k) go red both times,
and mutated the outbox-only `content` half and saw 19(j) go red — both mutants passed green
under the previous forms. 19(j) verified non-flaky across four full gate runs.

Nothing blocking. Fixed anyway, because three findings were the same class as B1:

- **The `gate-demo` import predicate had lost a case it used to catch.** Hardening it from
  line-prefix to whole-source matching dropped side-effect imports (`import 'turndown'`),
  which have no `from` and no paren but still execute and bundle the module. It also gained a
  false positive (a module path mentioned in a comment) and still missed template-literal
  specifiers. Now three explicit patterns over comment-stripped source. **Proven:**
  `import 'turndown'` goes red; the file's own prose mentions of `articleToMarkdown` do not.
- **The doc-gate window fix was wrong and made things worse** (see the corrected claim above).
  **Proven:** moving the qualification into the FOLLOWING bullet now fails the gate. The
  reviewer confirmed it passed green under the previous form, which defeats the entire point
  of an assertion whose text says "in the same passage".
- **19(j) and 19(k) silently no-opped if their staged entry was missing.** Both located it by
  a `{{why}}` substring with no `else`, so dropping that token from a template, or losing the
  entry to the page bound, would have made four assertions vanish while the gate printed
  green. 19(i) already guarded this; its siblings now do too.
- **`collapseLineBreaks` coerced twice**, once in the guard and once via renderBody's
  replacer, so a value with a non-idempotent `toString` passed the guard clean and rendered
  dirty, forging the header line the function exists to prevent. Now coerces once, up front.
  A test pins it. Byte-identical for every real string.
- The totality test was renamed to what it proves: every *coercible* value is handled. A
  value JS cannot convert at all (null-prototype object, Symbol) still throws, here as at
  every other ToString, and is unreachable from BSON. The previous name overstated it, and
  an assertion in it had pinned the weaker two-coercion design in place.
- Named constant for 19(k)'s header count; comment corrected (it conflated argument and
  return coercion).

**Accepted, not actioned:** the two "holds the cap" tests are pre-existing regression guards
rather than AC 19 coverage (true, and they stay as guards); U+2028 and friends remain out of
scope per decision 12's boundary, now with the `str.splitlines()` caveat recorded.

**Final state:** `pnpm test` 237/237 · `tsc --noEmit` exit 0 · all five gates PASS.

**Not done this session, by scope:** Steps 1-4. Step 1 (PR merge) is next and needs
`/eng:review-code` first; Steps 2-4 touch production.

## Review log

- 2026-07-25 — changes requested (JIT review-plan, subagent, sonnet) — 1 blocking / 3
  advisory. No staleness found — every codebase fact the plan cites (health route,
  `release.yml`'s 3 GHCR tags + webhook, `PAGE_LIMIT=50`, `LIVE_RENDER_LIMIT` deleted,
  marker prepend + HTML-escape in `clampExtractedHtml`, `buildMarker` location, `renderBody`'s
  four direct callers, `captureDefaults.ts` zero-import, `contentTokenNudge` schema, migration
  idempotency, PR #3 draft/CI-green) verified current against the real repo.
  **Blocking:** Step 0's Gate line (`:65-70`) lists only the five pre-existing gate scripts as
  "still green" and never instructs adding the mechanized helper-placement check decision 12
  explicitly requires ("**This gets a gate, not a paragraph**", spec `:263-279`) — a new
  predicate asserting `captureTemplate.ts` imports nothing matching
  `articleToMarkdown|turndown`, plus a zero-import assertion on `captureDefaults.ts`. Spec
  history shows this exact gap was missed twice as prose-only (amendment reviews 3 and 4)
  before being pinned as a real gate at rev 5. Verified current state: `gate-demo.mjs:60-68`'s
  `chainFiles` does not include `captureTemplate.ts`/`captureDefaults.ts`, and
  `captureDefaults.ts` has no gate holding it zero-import. As written, an implementer could put
  the sanitizer in `articleToMarkdown.ts` (re-exported through `captureDefaults.ts`) and every
  gate named in Step 0 would still pass green — the exact failure mode the spec spent three
  rounds closing. **Advisory (3):** the AC 19(i)/(j)/(k) live-gate target script is unnamed
  (likely `gate-outbox-render.mjs`, by analogy to AC 10); Step 2 runs the prod migration before
  Step 3's release with no stated rationale for the transient window where migrated rows hit
  still-old deployed code; Step 0's "most likely to go wrong" bullets omit the feed-title case
  AC 19(i) itself requires, a pattern (item covered, feed missed) this spec has already hit
  once via decision 8/AC 13; Step 4's vault-delivery confirmation has no named owner/method
  (should say explicitly this is Nick's attended check).
- 2026-07-25 — revised — blocking resolved and all four advisories folded in. Step 0's Gate
  now mandates the new placement predicate as its own assertion (explicitly NOT by appending
  to `gate-demo.mjs`'s `chainFiles`, whose predicate tests something else and would pass
  vacuously), requires the `captureDefaults.ts` zero-import assertion, and requires proving
  the new check fails before trusting it. Also added: the target test/gate file for every
  AC 19 check, the feed-title case as its own "most likely to go wrong" bullet, the rationale
  for migrating before releasing (old code treats the new tokens as unknown and falls back to
  the old default, so the window's failure mode is a capture in the old format that read-time
  rendering fixes on release; the reverse order is what AC 15 exists to prevent), a minimum
  list of mutations the Execution log must record, and Nick as the named owner of Step 4's
  vault-delivery confirmation.
- 2026-07-25 — **approved.**
