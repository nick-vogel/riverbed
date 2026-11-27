---
title: Riverbed capture format — Phase 2: capture pipeline
status: approved
spec: ../../specs/riverbed-capture-format.md
phase: 2
asana: 1216891954181426
created: 2026-07-25
updated: 2026-07-25
---

# Phase 2 — capture pipeline

Wire Phase 1's converter into the product: new tokens, the header-block default, save-time
bounded extraction, read-time body rendering, the access exception, the migration, and the
docs and gates that go stale as a result. This is the bulk of the spec (12 of 18 ACs), so
the steps are deliberately fine-grained — each one ends in its own gate.

Branch: `feat/riverbed-capture-format` (continues from phase 1).

## AC ledger

| AC | Owner |
|---|---|
| 1-5 | phase 1 (closed) |
| 6 tokens + extraction states | **this phase** |
| 7 default template | **this phase** |
| 8 three consumers in lockstep | **this phase** |
| 9 save-time bounded extraction | **this phase** |
| 10 read-time body render | **this phase** |
| 11 split fallback + warning | **this phase** |
| 12 bounded + cached outbox read | **this phase** |
| 13 access exception + tenant scoping | **this phase** |
| 14 contract unchanged + snapshot fallback | **this phase** |
| 15 existing template rows migrated | **this phase** |
| 16 outbox-api.md + mechanized scope check | **this phase** |
| 17 invalidated gates repaired *(infra)* | **this phase** |
| 18 | phase 3 |

Open after this phase: 18 only.

## Standing rule for every step in this phase

Before writing any gate, ask: **would this fail if the thing were broken?** The spec review
caught four assertions that would not have. Two examples to keep in mind: asserting
`/api/items` visibility is "unchanged after unsubscribing" is satisfiable only by the
access widening it was meant to forbid; and a byte-identical-poll assertion cannot detect a
`new Date()` regression unless the template under test actually references `{{savedAt}}`.

## Steps

### Step 1 — `CaptureVars` gains `content` and `extraction`

Extend `CaptureVars` (`src/lib/captureTemplate.ts:6-13`) and `BODY_TOKENS` with `content`
and `extraction`. `extraction` is a documented literal union reporting the truth of what
the body carries, and it is **not** a mirror of `items.extractionStatus`:

| Value | Condition |
|---|---|
| `ok` | extracted and the conversion produced a non-empty body |
| `empty` | extraction succeeded but conversion produced nothing (image-only article, everything stripped) |
| `none` | not attempted, INCLUDING a URL-less item — `app-items.$id.open.ts:30-32` returns failed without persisting, so `extractionStatus` stays `none` forever and reporting `failed` would be a lie |
| `failed` | attempted and failed (fetch error, timeout, Readability returned nothing) |

**Gate:** `pnpm vitest run captureTemplate` green with a test per value, plus a test
asserting `extraction: 'ok'` can never be emitted alongside an empty `content` (the state
that would tell a template author the opposite of the truth).

### Step 2 — the new default template, plus the legacy export

Replace `DEFAULT_BODY_TEMPLATE` in `src/lib/captureDefaults.ts` with the spec's approved
header block, and **preserve the current string as a named export
`LEGACY_DEFAULT_BODY_TEMPLATE`**. Step 9's migration and its gate both need to recognize
an untouched old row; without a shared constant each would hand-copy the string, which is
precisely the drift AC 8 exists to police.

```
title: {{title}}
url: {{url}}
source: {{source}}
published: {{published}}
extraction: {{extraction}}
why: {{why}}

{{content}}
```

`captureDefaults.ts` must stay a zero-import module (its header comment explains why: the
demo and the Remotion video bundle import it, and a value import from `payload` would
silently poison those bundles).

**Gate:** `pnpm vitest run captureTemplate` green asserting the rendered output of a full
var set matches an expected exemplar exactly; a title containing `: " '` renders verbatim
and intact; a dateless item yields `published:` with an empty value and **no** trailing
separator anywhere; and `LEGACY_DEFAULT_BODY_TEMPLATE` still equals the pre-change string
byte for byte.

### Step 3 — all three other consumers move in lockstep

Three places outside the server render the default and must move together. The comment at
`captureDefaults.ts:7` is not a reliable index of them (it names `captureTemplate.ts`,
omits `reader.tsx` because that one hand-copies, and carries a stale demo path) — use this
list:

1. `src/app/_frontend/reader.tsx:214` — `DEFAULT_BODY_TEMPLATE_PREVIEW`, a hand-copied
   literal deliberately not imported (keeps Payload out of the client bundle), used to
   pre-fill the Settings editor for a user with no template row (`reader.tsx:1089`). Left
   stale, a user opens Settings, sees the OLD template, saves it, and persists the old
   format permanently. **No typecheck or test catches this today.**
2. `src/app/_frontend/demo.tsx:102` — `renderBody(DEFAULT_BODY_TEMPLATE, {six vars})`.
   Adding required fields breaks the build. Per AC 8 the demo must show real content.
   **Do NOT import `convertArticleHtml` here.** `demo.tsx` is client-only, and turndown's
   `package.json` has a `browser` field but no `exports` field, so which build resolves
   depends on the conditions the bundler applies — and Vite does not apply the `browser`
   condition on its SSR/RSC pass, which could pull in the CJS domino build and hit the
   same interop class `extraction.ts` documents. Instead, add a **pre-converted**
   `articleBodyMarkdown` field to `src/fixtures/demoData.ts`, generated by a script that
   calls the real converter in Node, and have the demo pass that plus `extraction: 'ok'`.
   This keeps turndown out of the client bundle entirely, preserves the bundle purity
   `captureDefaults.ts:1-13` is explicit about, and keeps the demo deterministic so
   `gate-demo.mjs`'s golden string stays stable. Guard against drift: the demo gate must
   assert the fixture's markdown equals a fresh Node-side conversion of its `articleBody`.
3. `video/Walkthrough.tsx:46` — same call shape, and `video/**/*` is inside
   `tsconfig.json`'s `include`, so this breaks `tsc --noEmit` even though it is not part
   of the app. It already displays a `<full article content as markdown>` placeholder at
   `:54-56`, which can now become real. Two things this must NOT be read as licence to do:

   - **Do not import `convertArticleHtml` here either.** The prohibition on consumer 2 is
     not about `demo.tsx` specifically, it is about client bundles, and Remotion bundles
     this file through **its own webpack config**, separate from Vite and not exercised by
     `tsc --noEmit` or by any gate in this plan. A bundling break here surfaces only when
     someone runs `pnpm video:render`, i.e. long after this phase closes. Use the same
     pre-converted `articleBodyMarkdown` fixture consumer 2 uses.
   - **`CAPTURE_DISPLAY` has to be restructured, not just re-sourced.** Today
     (`video/Walkthrough.tsx:56`) it CONCATENATES the placeholder after the rendered
     template: `` `${CAPTURE_TEXT}\n<full article content as markdown>\n` ``. Once
     `{{content}}` lives inside the template body, the content is rendered *by* `renderBody`
     at its position in the template, so the concatenation must be deleted rather than
     pointed at the fixture. Leaving it produces the body twice, which reads as plausible
     footage and would ship.

Add `scripts/gate-capture-consumers.mjs` asserting `reader.tsx`'s preview literal is
byte-identical to `DEFAULT_BODY_TEMPLATE`. It is a non-exported `const` inside a React
`.tsx`, so neither a `.mjs` gate nor vitest can import it — the gate must read the file,
extract the literal textually, unescape it, and compare against `captureDefaults.ts`.

**Gate:** `node scripts/gate-capture-consumers.mjs` passes and demonstrably fails when
either string is edited alone (proves consumer 1); the demo gate in step 10 proves
consumer 2; and for consumer 3, `pnpm exec tsc --noEmit` exits 0 **plus a real Remotion
bundle** — `npx remotion bundle` (or the `@remotion/bundler` call `scripts/render-video.mjs`
already makes, invoked without rendering frames) completes without a resolution error, and
the gate asserts `CAPTURE_DISPLAY` contains the article body exactly once.

`tsc --noEmit` alone is NOT sufficient for consumer 3 and the plan previously implied it
was: it type-checks the file but never bundles it, so it cannot see a Remotion webpack
resolution failure, and it cannot see the body being emitted twice. Bundling without
rendering keeps this to seconds rather than a full video render.

> **Correction (2026-07-25, found while implementing this step).** The paragraph above is
> right that `tsc` is insufficient, but wrong about what the bundle buys. **A Remotion bundle
> does NOT catch a converter import into `video/Walkthrough.tsx`.** Measured: with
> `convertArticleHtml` imported *and called*, `bundle()` completed in 0.9s, exited 0, and
> emitted **zero** webpack warnings — and turndown really was pulled in, with a
> `mixmark-io/domino` reference present in the emitted `bundle.js`. The import fails silently
> at bundle time and would misbehave only at render. So the no-client-import prohibition is
> enforced by the **static import check in `gate-capture-consumers.mjs`**, which is the real
> gate here; the bundle gate is kept because it still proves the composition resolves at all,
> which nothing else in the repo does.
>
> The same "each catches what the other misses" split holds for the double-body regression:
> re-adding the old **placeholder** trips only the static check, while duplicating the **real
> article body** trips only the runtime count in `video/Walkthrough.test.ts`. Both are needed;
> neither substitutes for the other.

### Step 4 — split the broken-template fallback

`renderCapture` (`captureTemplate.ts:58-78`) currently falls back BOTH halves when EITHER
is broken. Under read-time body rendering that would serve the **default body** on every
poll to a user whose body template is fine but whose filename pattern is broken, silently
discarding their work. Split it: the body half is evaluated at read, the filename half at
save, independently.

Keep `usedFallback` on the save path (`app-save.ts:117`, consumed at `reader.tsx:1315`,
asserted by `scripts/gate-save.mjs:188`) so the existing warning keeps working, and add a
body-fallback signal to `GET /app-reader/outbox` so a template broken AFTER a save is
visible. That route already returns a per-save shape the reader renders
(`app-reader.outbox.ts:50-67`); add a boolean there and surface it in the outbox row.

**Gate:** `pnpm vitest run captureTemplate` green asserting a broken filename pattern does
NOT change the rendered body (the current whole-template fallback fails this test, which is
the point), and a broken body template does NOT change the filename; plus
`node scripts/gate-outbox-view.mjs` extended to break a template after saving and assert the
warning appears in the reader's outbox view.

### Step 5 — the bounded extraction helper

Add a `src/lib/` helper wrapping extraction in a **wall-clock bound on the whole attempt**.
A fetch timeout is not sufficient: `guardedFetch` applies `AbortSignal.timeout` per hop
across up to 6 hops (`MAX_REDIRECTS = 5`), each preceded by a `politeWait` sleep of up to
`PER_HOST_SPACING_MS = 2_000` (`feedFetcher.ts:126-131,195-205`), and none of it covers
JSDOM construction or the Readability parse (`extraction.ts:20-38`). A 5s fetch timeout
therefore permits roughly 42s.

`extractArticle(url)` takes no deps (`extraction.ts:51-55`) while `guardedFetch` and
`fetchArticleHtml` already accept injectable `FetchDeps` (`feedFetcher.ts:47-59,319-322`).
Thread deps through so the bound is unit-testable. The helper lives in `src/lib/` and takes
`(url, { budgetMs, deps })` — a unit test cannot reach the `/app-save` route (it pulls
`@payload-config` and a DB), so an AC phrased against the route would drift straight back
to a live gate that cannot fail.

Budget: **5000ms**, `Promise.race` against a timer, resolving to a `failed` result rather
than throwing.

Two properties of that race, stated so they are chosen rather than inherited:

- **`extractArticle(url)` keeps its signature; the new helper does not wrap it.** It takes
  no deps (`extraction.ts:51-55`), which is the whole reason it is untestable under a
  bound. The helper calls `fetchArticleHtml(url, deps)` and `extractFromHtml` directly, the
  two pieces `extractArticle` already composes. Leaving `extractArticle` alone keeps the
  open route (`app-items.$id.open.ts`) on exactly the code it runs today, so this phase
  cannot regress it.
- **The loser of the race is NOT cancelled** — the in-flight fetch, JSDOM construction and
  Readability parse keep running to completion in the background, holding memory and a
  socket for up to the ~42s the bound exists to hide. Accepted, not overlooked: the save
  returns on time, which is the guarantee, and the work is bounded by `guardedFetch`'s own
  per-hop timeouts and the 2MB body cap. Threading an `AbortSignal` all the way through
  `FetchDeps` is the real fix and is deliberately out of scope here; note it in the
  handoff rather than half-doing it.

**Gate:** `pnpm vitest run` green with a slow `fetchImpl`/`sleep` proving the helper
resolves within the budget when the underlying fetch hangs far longer, and that it reports
`failed` rather than throwing. The test must fail if the `Promise.race` is removed.

### Step 6 — save route: extraction, best-effort cache, and the write constraint

Two changes in `POST /app-save`:

**(a) Extraction.** When the item has no cached HTML (`extractionStatus !== 'ok'`), call
step 5's helper, then cache the result on the item the way the open route does
(`extractionStatus`/`extractedHtml`/`extractedAt`). The open route's write is un-guarded
(`app-items.$id.open.ts:37-47`) and `items.extractedHtml` caps at 1,000,000 while the fetch
body cap is 2MB (`feedFetcher.ts:65`), so a long article can exceed the field cap and
throw. **Wrap the cache write so it can never fail the save** — the guarantee decision 3
makes is worthless if the cache write can break it. The item update needs elevated access
(`items.access.update` is `isAdmin`), same as the open route already does.

The open route has the identical unguarded-write bug today, reachable by opening any
article over the cap. Fixing it is **not** in this phase's scope and it owns no AC here,
but the guard this step writes should be a shared helper rather than an inline `try`, so
the open route is a one-line change whenever it is picked up. Log it in the handoff; do not
silently leave the asymmetry undocumented.

**(b) The write constraint on `saves.item`.** Decision 8 lets the outbox read a save's item
with `overrideAccess: true` on the theory that owning the save authorizes reading what it
points at. That holds only if writing `saves.item` is constrained, and today it is not:
`saves.access.create` is `({ req }) => Boolean(req.user)` (`Saves.ts:13`),
`saves.access.update` is `adminOrOwner` (`:16`), the `item` field has no field-level
`access` block (the only one is on `user`, `:28-30`), and `forceOwnUser` constrains only
`user` (`tenantOwnership.ts:15-18`). Add a collection `beforeValidate` hook on `saves`
rejecting any write that sets or changes `item` to an id the requester cannot read,
verified with `overrideAccess: false`.

Binding details, each of which is a way to get this wrong:
- **Create AND update.** `forceOwnUser`, the hook this models, branches on
  `operation === 'create'`; copying that shape closes nothing, since
  `PATCH /api/saves/:id { item }` re-points an existing row and the unique `(user, item)`
  index (`Saves.ts:82`) does not prevent it.
- **Tolerate `item` absent from `data`.** The common case: `app-outbox.$id.ack.ts` and
  `app-save.ts:97,111` all update without `item`. Rejecting those breaks ack.
- A collection hook, not a route guard, so Payload's bulk `PATCH /api/saves?where=`,
  duplicate, admin UI and any future local-API caller are covered by construction.
- Do NOT use a field-level `validate`: in Payload it REPLACES the built-in validator
  rather than adding to it, silently discarding the ID-format check.
- Admins are exempt (trust root), and the constraint is forward-only — pre-existing rows
  cannot be audited, since with no subscription history a legitimately-saved-then-
  unsubscribed row is indistinguishable from a planted one.

**(c) Truncate the stored snapshot.** `app-save.ts:93` writes `renderedMarkdown: markdown`
into a field capped at 1,000,000 (`Saves.ts:56`). That is safe today only because the body
is a link plus a why-line; the moment step 2 puts `{{content}}` in the default template it
is not, and Payload's `maxLength` failure is a **500 on the save** — the one outcome
decision 3 promises cannot happen. Every write of `renderedMarkdown` (the create at
`app-save.ts:52` and the re-save patch at `:93`) goes through phase 1's
`truncateRendered(rendered, SAVES_RENDERED_MARKDOWN_MAX, item.url)`.

Export that cap as one named constant and have `Saves.ts` use it for its own `maxLength`.
A bare `1_000_000` repeated in the collection and the route is a silent-drift hazard: raise
one and the other is wrong in whichever direction hurts.

**Gate:** `node scripts/gate-save.mjs` (strengthened in step 10) green, plus new assertions
that a save of an unopened item with a reachable URL ends with the item's `extractedHtml`
populated; a save whose URL cannot be fetched returns HTTP 200 within the budget with the
header reporting the failure; a `POST /api/saves` naming an item from a never-subscribed
feed is rejected; and a `PATCH /api/saves/:id { item: <unreadable id> }` is rejected while
a `PATCH` that omits `item` still succeeds.

Plus these three, covering (a) and (c) — the guarantees whose failure mode is a 500 rather
than a wrong string, so nothing else in the suite would surface them:

| # | Assertion |
|---|---|
| a | An article converting to MORE than the field cap still saves: HTTP 200, stored `renderedMarkdown` ≤ cap and carrying the truncation marker |
| b | An extraction result exceeding `items.extractedHtml`'s own cap still returns HTTP 200 — the cache write fails, the save does not — and the body still renders from the in-request conversion (this is AC 9's required over-cap test) |
| c | Both fixtures are genuinely OVER the cap, not merely large: each assertion must fail when the truncation call / the cache-write guard is removed, and the step is not done until that has been demonstrated |

### Step 7 — the conversion cache

Add a `src/lib/` module caching converted markdown per item, keyed on item id +
`extractedAt`, holding the **untruncated** conversion output only. Truncation is per-user
(the budget is the cap minus that user's rendered header) while items are shared across
users (`Items.ts:69`, unique `feed + guidHash`) and templates are per-user
(`CaptureTemplates.ts:23-32`), so caching a truncated artifact would let one user's
template determine another's body length and would freeze a truncation point across
template edits.

In-process `Map`, bounded by entry count with LRU eviction so a long backlog cannot grow it
without limit. It is cold after every deploy, which is acceptable and stated: the first
poll after a release converts up to `limit` articles. Export an inspectable conversion
counter for the gate.

**Quantify the cold-cache cost rather than asserting it is acceptable.** Phase 1's review
measured turndown as superlinear on link-dense input (8k anchors 220ms, 16k 1.4s, 20k 3.0s),
and step 8's `limit: 200` means the first outbox read after a deploy can convert 200
articles **synchronously**, blocking the event loop for the whole run. At a realistic 30ms
article that is ~6s; at the pathological end it is minutes. Measure it during this step with
the real fixtures and record the number in the Execution log. If the p95 lands beyond a few
seconds, the mitigation is to bound conversions per request (convert the first N, serve the
stored snapshot for the rest — they are interchangeable by step 8's design) rather than to
widen the limit. Decide on the measurement, not in advance.

**Gate:** `pnpm vitest run` green asserting a second conversion of unchanged input does not
recompute (counter unchanged), a changed `extractedAt` DOES invalidate, and eviction keeps
the map bounded past its cap.

### Step 8 — read-time rendering in `GET /app-outbox`

Rewrite the route (`src/app/app-outbox.ts`) to render each pending entry's **body** at
request time, while serving the stored `suggestedFilename` unchanged.

- **Bound the query.** It is `pagination: false` today (`app-outbox.ts:22-30`) — unbounded.
  Add `limit: 200`, matching the sibling route's precedent and its reasoning
  (`app-reader.outbox.ts:41-44`). **Keep `sort: 'createdAt'`** (oldest first,
  `app-outbox.ts:27`); the sibling sorts `-createdAt` (`:45`) and copying it would silently
  reverse drain order.
- **Fan-out is bounded**: one `saves` find, one `items` find by `id in [...]`, one `feeds`
  find by `id in [...]`, one template read. Not per-entry queries.
- **The access exception**: read those items and feeds **by id only**, ids sourced from the
  caller's own saves rows, with `overrideAccess: true`. `canReadItem` and `canReadFeed` are
  NOT widened — widening them would pass a naive check while silently changing `/api/items`
  and `/api/feeds` for the reader's own views. The feed half matters as much as the item
  half: `{{source}}` is `feed?.title` (`app-save.ts:71`), so covering only items renders a
  capture with an empty source line while still looking like it worked.
- `{{savedAt}}` resolves from `save.createdAt`, never `new Date()`.
- An item that genuinely cannot be loaded (deleted; `items.delete` is `isAdmin`) falls back
  to the stored snapshot rather than erroring or dropping the entry.
- **Truncate each rendered body**, through the same
  `truncateRendered(rendered, SAVES_RENDERED_MARKDOWN_MAX, item.url)` the save path uses in
  step 6(c). Read-time rendering is what makes format changes retroactive, and it is also
  what removes the save-time bound from the equation — an entry whose stored snapshot was
  truncated under one template gets re-rendered here under another, so the bound has to be
  reapplied at render, not inherited. Bounding at the same cap keeps one entry's body
  within what the field could hold, which is what makes the snapshot and the live render
  interchangeable for a bridge client. The cap is per ENTRY, and `limit: 200` bounds the
  entry count, so the response is bounded by construction rather than by hope.
- Response shape unchanged: `{ id, renderedMarkdown, suggestedFilename, createdAt }`.

**Gate:** a new `scripts/gate-outbox-render.mjs`, asserting:

| # | Assertion |
|---|---|
| 1 | Edit the template, re-poll without re-saving: body changed, `suggestedFilename` did NOT |
| 2 | Edit a pending save's why-line: `suggestedFilename` unchanged (today `app-save.ts:52,93` recomputes it from a fresh `new Date()`) |
| 3 | Poll twice unchanged: byte-identical responses — **with the template under test pinned to one referencing `{{savedAt}}`**, since no default contains that token and the assertion cannot otherwise fail |
| 4 | Self-heal: save an item with no cached HTML, extract via the open route, re-poll, body now carries the article |
| 5 | Unsubscribe from the feed: body still renders in full AND the `source:` line is populated |
| 6 | After unsubscribing, `/api/items` and `/api/feeds` NO LONGER return that item and feed for that user (a correct narrow implementation must drop them; only a widened access function would keep them, so this is the assertion that discriminates) |
| 7 | Stage more pending saves than the limit: response bounded, and the next page becomes reachable after acking the first |
| 8 | Admin-delete an item: its entry serves the stored snapshot, not an error and not a dropped entry |
| 9 | Contract shape unchanged; ack/error semantics untouched |
| 10 | **Fan-out is bounded (AC 12b).** Stage 50 pending saves spanning ≥10 distinct items across ≥3 feeds, and assert the route issues a CONSTANT number of database finds — not a count that grows with entry count. Assert by instrumenting the query path and comparing counts at 5 entries vs 50, not by eyeballing a log: the two must be equal. Without this an N+1 passes every other assertion here, since a per-entry find returns the same bytes as a batched one |
| 11 | **Each rendered body is ≤ the cap** for an entry whose article converts to more than it, and carries the truncation marker (the read-time half of step 6(c); assertion 4's self-heal fixture is the natural place to size up) |

Extend `scripts/access-matrix.mjs` so a token for user A never renders user B's item
content, asserting on the **rendered body**, not only on entry ids.

### Step 9 — migrate existing template rows

`defaultValue` (`CaptureTemplates.ts:37`) applies only at row creation, and a row is created
only when a user saves Settings (`reader.tsx:1119`). So a user who never opened Settings
gets the new default automatically, while a user who saved even once keeps the old body
forever and never receives `{{content}}` — silently, making the feature a no-op for exactly
the most invested users.

Add `scripts/migrate-capture-templates.mjs` rewriting rows whose `body` equals
`LEGACY_DEFAULT_BODY_TEMPLATE` (an untouched save-through, safe to rewrite) and leaving
genuinely customized rows alone, instead flagging them so the Settings editor can show a
"your template predates the content token" nudge.

**The nudge needs somewhere to live, and today there is nowhere.** `CaptureTemplates.ts`
has exactly three fields (`user`, `body`, `filenamePattern`) and `reader.tsx`'s Settings
code reads no flag, so "flagging them" as written is satisfiable by a migration that only
prints a list — the row is untouched, the user is never told, and AC 15's UI half fails
silently while its gate passes. Three concrete pieces, not one:

1. **Schema.** Add a `contentTokenNudge` boolean to `CaptureTemplates.ts`, defaulting
   false, set true by the migration on a customized row that does not already contain
   `{{content}}`. A customized row that ALREADY references `{{content}}` (a user who
   hand-added it) gets neither rewrite nor nudge.
2. **UI.** Settings renders the nudge when the flag is true, with a dismissal that clears
   it — otherwise it is permanent furniture for anyone who reads it and decides to keep
   their template.
3. **Idempotency.** The migration must be safe to run twice, and it will be: phase 3 step 2
   runs it against production, and a partial failure means someone re-runs it. Re-running
   must not re-raise a dismissed nudge, so the migration sets the flag only on rows where
   it is currently unset AND the body lacks `{{content}}` — never unconditionally.

**Gate:** stage four rows — untouched, customized-without-`{{content}}`,
customized-with-`{{content}}`, and one already dismissed — then run the migration TWICE and
assert: row 1 rewritten to the new default; row 2 not rewritten but flagged; row 3 neither
rewritten nor flagged; row 4 still dismissed after the second run. Then assert the Settings
UI actually renders the nudge for row 2 and not for row 1 or 3, and that dismissing it
clears the flag. The second run is the assertion that catches a non-idempotent migration,
and the UI half is what makes this AC 15 rather than a logging script.

**Dependency:** this is also the answer to whether the feature works for Nick on day one.
Check whether his production row exists and what it holds before assuming which branch
applies.

### Step 10 — docs, and the three gates this change invalidates

**`docs/outbox-api.md`**: new header-block example with real article content;
`renderedMarkdown` described as rendered-at-read with the snapshot fallback;
`suggestedFilename` as save-time and stable; pagination and drain order; the new tokens.
And the **token-scope paragraph**, which read-time rendering makes false — it currently
promises the token "cannot read or write any other collection (feeds, subscriptions,
capture templates, etc.)" (`:24-26`), while an outbox request now performs server-side
reads of `items`, `feeds` and `capture-templates` on the user's behalf.

Mechanize that check rather than trusting a re-read — human judgment is what let the
statement go stale through a full v1 review. `scripts/gate-outbox-doc.mjs` already extracts
the doc's bash fence; extend it to assert the false sentence is absent and that items, feeds
and capture templates are each named. **Normalize whitespace before matching**: the phrase
"capture templates" is unhyphenated and straddles a line wrap ("capture" ends `:25`,
"templates" begins `:26`), so a literal match fails against correct text. Correct the same
stale claim in the comment at `scripts/access-matrix.mjs:148`.

**The three gates:**

| Gate | State | Action |
|---|---|---|
| `gate-demo.mjs` | HARD FAILS — `GOLDEN_CAPTURE` (`:34`) is an exact-equality golden string of the old default applied to fixture `river-1`, and `demoData.ts:9-12` warns it must be regenerated | Regenerate the golden against the new default plus real converted content |
| `gate-save.mjs` | Does NOT fail but should — `:129-135` asserts only that title/URL/source/why are present, so it passes green with this feature entirely broken | Assert the header block AND article prose from the body; its `https://gate-save.invalid/article` fixture will now trigger a real failing fetch, so assert the `failed` path deliberately rather than tripping over it |
| `gate-templates.mjs` | `:33` shells out to the `captureTemplate` unit test | Follows steps 1-2 automatically; confirm green |

**Gate:** all of `gate-demo.mjs`, `gate-save.mjs`, `gate-templates.mjs`,
`gate-outbox-doc.mjs`, `gate-outbox-render.mjs`, `gate-capture-consumers.mjs` and
`access-matrix.mjs` green, and the strengthened `gate-save.mjs` demonstrably FAILS against
a deliberately content-less render.

## Traceability

| Spec AC | Proven by |
|---|---|
| 6 tokens + states | Step 1 gate |
| 7 default template | Step 2 gate |
| 8 three consumers | Step 3 gate (tsc + `gate-capture-consumers`) and step 10 (demo golden) |
| 9 bounded extraction + best-effort cache | Step 5 gate (bound, unit) and step 6 gate (route behavior) |
| 10 read-time body render | Step 8 gate, assertions 1-4 |
| 11 split fallback + warning | Step 4 gate |
| 12 bounded + cached | Step 7 gate (cache) and step 8 gate, assertion 7 |
| 13 access exception + tenancy | Step 6 gate (write constraint) and step 8 gate, assertions 5-6 + access-matrix |
| 14 contract + snapshot fallback | Step 8 gate, assertions 8-9 |
| 15 template rows migrated | Step 9 gate |
| 16 outbox-api.md + scope check | Step 10 gate |
| 17 gates repaired *(infra)* | Step 10 gate |

## Risks

| Risk | Fallback |
|---|---|
| The `saves.item` write constraint breaks ack or why-line edits by rejecting updates that omit `item` | Step 6's gate asserts an `item`-less PATCH still succeeds; the hook must branch on `'item' in data`, not on operation |
| Save latency becomes noticeable on a cold cache (a real network fetch where there was none) | The 5s budget bounds it; if it still feels slow, the self-heal path means the bound can be cut hard without losing content, since a later poll picks it up |
| Read-time rendering makes the first poll after a deploy slow (cold cache, up to `limit` conversions) | Bounded by `limit`; if it bites, warm the cache from the poll job or persist converted markdown on the item (a schema change, deliberately deferred) |
| `beforeValidate` on `saves` fires on paths not anticipated and rejects a legitimate write | The hook only rejects when `item` is present AND unreadable; everything else passes through untouched |
| The reader's own outbox view (`app-reader.outbox.ts`, `depth: 2`, `overrideAccess: false`) still shows "Unknown feed" for an unsubscribed save, now inconsistent with the bridge outbox | Pre-existing behavior, out of scope, noted so it is not mistaken for a regression introduced here |
| Regenerating `gate-demo.mjs`'s golden string by hand reintroduces drift | Generate it from the same constants the demo imports, rather than typing it |
| Truncation is applied at save but not at read (or vice versa), so a long article 500s the save or returns an unbounded body | One constant, one function, both call sites named in steps 6(c) and 8, each with its own over-cap gate |
| The migration's nudge flag is re-raised on a row whose user already dismissed it | The migration sets the flag only where it is unset AND the body lacks `{{content}}`; step 9's gate runs the migration twice and asserts a dismissed row stays dismissed |

## Not activated by this phase

Phase 1's review found that `javascript:` and `data:text/html` URLs survive conversion as
ordinary markdown links, and that a newline inside an `href`/`title` injects raw lines into
the note body, including a literal code-fence opener. **This phase does not activate any of
that**, and the reason is worth stating rather than re-deriving later: every consumer here
renders the capture as **plain text**, never as HTML — the demo and the video display it in
a `<pre>`, the bridge client writes it to a `.md` file, and the outbox returns it as a JSON
string. No step introduces a markdown-to-HTML render or a clickable link built from the
converted body.

The obligation this leaves is a negative one: **do not add an HTML preview of a capture in
this phase**, and if phase 3 or any later work does, it sanitizes first. Carried in the
handoff so it survives the phase boundary.

## Verification

- [ ] `pnpm exec tsc --noEmit` exits 0
- [ ] `pnpm test` green
- [ ] `pnpm lint` — **NOT runnable in this repo and never was**: eslint is neither a
      dependency nor configured, and the script fails identically on `main`. Report it,
      do not tick it. (Inherited from phase 1; Nick's call whether to add eslint or drop
      the scripts.)
- [ ] `pnpm build` succeeds
- [ ] A Remotion bundle completes (consumer 3's real gate; `tsc` alone cannot see it)
- [ ] All gates green: `gate-save`, `gate-templates`, `gate-demo`, `gate-outbox-doc`,
      `gate-outbox-render`, `gate-outbox-view`, `gate-capture-consumers`, `access-matrix`
- [ ] `gate-save.mjs` proven to FAIL against a content-less render (the anti-vacuity check)
- [ ] A real end-to-end save in the dev reader produces a capture with header block and
      full article body, confirmed by eye, not only by assertion
- [ ] The outbox token still works unchanged against the documented curl walkthrough

## Execution log

### Step 1 — `CaptureVars` gains `content` and `extraction` — DONE 2026-07-25

`src/lib/captureTemplate.ts`: `CaptureVars` gains `content: string` and
`extraction: ExtractionState`; `BODY_TOKENS` gains both; new exported
`ExtractionState = 'ok' | 'empty' | 'none' | 'failed'`.

The plan's four states are a *derivation*, not a field to be copied, so they are produced by
one exported `deriveExtractionState({ extractionStatus, hasUrl, content })` rather than
branched inline at each call site. That is what makes the gate's second half structural:
`ok` is returned only on the branch that has already tested `content.trim() !== ''`, so
"`ok` alongside an empty body" is unrepresentable rather than merely untested. Both
consumers (step 6's save route, step 8's read-time render) hold the same three facts and
would otherwise each hand-roll the branch — the drift AC 8 exists to police.

`hasUrl: false` short-circuits to `none` ahead of every status check, per the plan's
`none` row: `app-items.$id.open.ts:30-32` returns failed for a URL-less item **without
persisting**, so its stored `extractionStatus` stays `'none'` forever and no later poll
changes it.

**Gate — `pnpm vitest run captureTemplate`: 21 passed (was 12).**

```
 Test Files  1 passed (1)
      Tests  21 passed (21)
   Duration  126ms
```

One test per state (`ok`, `empty`, `failed`, `none` incl. `null`/`undefined` status), a
URL-less case swept across all five stored statuses, token substitution for both new
tokens, and the whole-input-space property test (8 statuses x 2 `hasUrl` x 6 contents = 96
combinations, asserting no `ok` ever carries an untrimmable body). That property test ends
with a positive assertion that `ok` is still reachable, so it cannot pass vacuously if the
function stopped emitting `ok` at all.

**Mutation-tested (would the gate fail if the thing were broken?) — 3/3 mutants caught:**

| Mutant | Result |
|---|---|
| A — `return 'ok'` unconditionally once extracted | **2 failed** (`reports empty…`, `can never report ok alongside an empty body…`) |
| B — drop the `!hasUrl` short-circuit | **1 failed** (`reports none, not failed, for a URL-less item…`) |
| C — drop the `extractionStatus !== 'ok'` guard so unattempted falls through | **1 failed** (`reports none when extraction was never attempted`) |

Source restored from backup after each; 21/21 green on the restored tree.

### Step 2 — the new default template, plus the legacy export — DONE 2026-07-25

`src/lib/captureDefaults.ts`: `DEFAULT_BODY_TEMPLATE` is the spec's header block verbatim;
the pre-change string is preserved as `LEGACY_DEFAULT_BODY_TEMPLATE`. The module remains
**zero-import** (`grep -cE "^\s*import |require\(" src/lib/captureDefaults.ts` → `0`), which
is what keeps the demo and Remotion bundles clean.

**`LEGACY_DEFAULT_BODY_TEMPLATE` verified against git, not by eye.** A throwaway checker
extracted both template literals textually — the shipped bytes from `git show
HEAD:src/lib/captureDefaults.ts`, and the two constants from the working tree — and compared
them:

```
LEGACY === pre-change DEFAULT : true
DEFAULT actually changed      : true
legacy bytes: "{{title}}\n{{url}}\n{{source}} - {{published}}\nwhy: {{why}}\n"
```

The second line matters as much as the first: it rules out the degenerate pass where nothing
changed at all. The durable assertion lives in the test as a literal, so the check does not
depend on a git revision that will move.

**Gate — `pnpm vitest run captureTemplate`: 27 passed (was 21 after step 1, 12 originally).**

Full-var-set exemplar asserted byte-exactly; a title carrying `: " '` and an em dash renders
verbatim (the block is plain `key: value` lines, deliberately not YAML, precisely so no
value ever needs quoting); a dateless item asserted byte-exactly; `LEGACY` pinned and
asserted to differ from the current default and to contain neither new token.

**One interpretive choice, flagged rather than silently taken.** A dateless item renders
`published: \n` — the value is empty, but substitution leaves the single space that was
already between the colon and the token. It is harmless (a markdown hard break needs two
spaces) and the test now pins the exact bytes, so it is chosen rather than incidental. It
was NOT trimmed: the only place to do that is `renderBody`, which is pure substitution, and
line-level trimming there would silently rewrite every USER template too, including one
using trailing spaces for a deliberate hard break. The plan's "no trailing separator"
requirement is met in the sense that matters — the old ` - ` join is gone, asserted by
`expect(text).not.toContain(' - ')`.

**Mutation-tested — 5/5 mutants caught:**

| Mutant | Result |
|---|---|
| A — `DEFAULT` reverted to the legacy shape (feature not shipped) | **5 failed** |
| B — one byte changed in the header block (`title:` loses its space) | **3 failed** |
| C — `LEGACY` drifted by one character (` - ` → ` — `) | **1 failed** (the migration-recognition test) |
| D — `{{extraction}}` dropped from the default | **3 failed** |
| E — `{{content}}` dropped (the entire point of the feature) | **3 failed** |

**D and E first reported a FALSE GREEN (27/27) and the reason is worth recording**, because
it is the same failure class as [[gates-must-fail-when-broken]] one level up: the mutation
had not applied. `perl -0pi -e "s/\Qextraction: {{extraction}}\n\E//"` quotes the `\n`
inside `\Q…\E` as a literal backslash-n, so it matched nothing and the "mutant" run was
just the unmodified source passing. Re-run with a Python replace carrying
`assert n != s, 'MUTATION DID NOT APPLY'`, both mutants failed 3 tests each. **A mutation
test needs its own proof that it mutated** — a green mutant run is otherwise
indistinguishable from a blind gate, and would have been recorded here as one.

### Step 3 — all three other consumers move in lockstep — DONE 2026-07-25

**The consumer list was verified against the compiler, not trusted.** After step 1 widened
`CaptureVars`, `tsc --noEmit` reported exactly three call sites:
`src/app/_frontend/demo.tsx:102`, `video/Walkthrough.tsx:46`, `src/app/app-save.ts:68` (the
last is step 6's). `reader.tsx:214` was **absent from that list**, which is the plan's claim
that "no typecheck or test catches this today" confirmed empirically rather than repeated.

What shipped:

1. **`reader.tsx`** — `DEFAULT_BODY_TEMPLATE_PREVIEW` updated to the new default, still a
   hand-copied literal (importing it would drag Payload into the client bundle), now guarded
   by `scripts/gate-capture-consumers.mjs`.
2. **`demo.tsx`** — passes `content: item.articleBodyMarkdown` and `extraction: 'ok'`. No
   converter import.
3. **`video/Walkthrough.tsx`** — same two vars; `CAPTURE_TEXT` and the
   `<full article content as markdown>` concatenation **deleted**, so `{{content}}` is placed
   by `renderBody` at its position in the template. `CAPTURE_DISPLAY` is now exported solely
   so a test can assert the body appears once.
4. **`src/fixtures/demoData.ts`** — new generated `articleBodyMarkdown` per item, produced by
   the new `scripts/gen-demo-markdown.mjs` (imports the real converter, runs in Node, is
   idempotent: a second run reports "6 items already current, no change"). The fixture keeps
   **zero imports**, so `gate-demo-fixture.mjs`'s purity assertion still holds.

**Gate — all green:**

| Check | Result |
|---|---|
| `node scripts/gate-capture-consumers.mjs` | 11 assertions, pass |
| `node scripts/gate-demo-fixture.mjs` | pass, incl. the new drift check |
| `node scripts/gate-video-bundle.mjs` | Remotion bundle completes, 1.6s |
| `pnpm test` | **149 passed** (was 129 at phase start) |
| `pnpm exec tsc --noEmit` | one error left, `app-save.ts:68` — step 6's, expected |

**Mutation-tested — 7/7 mutants caught:**

| Mutant | Caught by |
|---|---|
| `reader.tsx` literal edited alone | `gate-capture-consumers` byte comparison |
| server `DEFAULT_BODY_TEMPLATE` edited alone | same |
| video placeholder concatenation re-introduced | `gate-capture-consumers` (static) |
| **real article body** concatenated twice | `Walkthrough.test.ts` count (`expected 2 to be 1`) |
| `demo.tsx` imports the converter | `gate-capture-consumers` import scan |
| fixture markdown made stale | `demoData.test.ts` via `gate-demo-fixture` |
| `{{content}}`/`{{extraction}}` dropped (step 2) | `captureTemplate.test.ts` |

**A PLAN DEFECT was found here and the step 3 gate text has been corrected in place.** The
plan required a real Remotion bundle partly to catch a converter import into the video. It
does not. With `convertArticleHtml` imported *and called*, `bundle()` completed in **0.9s**,
exited **0**, emitted **zero** webpack warnings, and turndown was genuinely pulled in — a
`mixmark-io/domino` reference is present in the emitted `bundle.js`. The prohibition is
enforced instead by the **static import scan** in `gate-capture-consumers.mjs`. The bundle
gate is kept anyway, because it is the only thing in the repo that proves the composition
resolves at all.

Two gate-design notes worth carrying, both established by mutants rather than reasoning:

- **The static check and the runtime check are not redundant.** Re-adding the old
  *placeholder* trips only the static check; duplicating the *real body* trips only the
  runtime count. Dropping either leaves a live hole.
- **`gate-capture-consumers.mjs`'s import scan matches import STATEMENTS, not mentions.** Its
  first draft grepped for the module name and failed on the comment in `demo.tsx` explaining
  why the converter must not be imported — a gate that forbids naming the hazard makes the
  code less legible, so it now parses static, dynamic and `require` specifiers instead.

**Two small pieces of infrastructure changed, both deliberate:**

- `vitest.config.ts`'s `include` now covers `video/**/*.test.ts` as well as `src/`. The
  Remotion composition otherwise has no automated gate at all: `tsc` type-checks it without
  evaluating it, and nothing bundles it outside `pnpm video:render`.
- `gate-demo-fixture.mjs` shells out to `pnpm vitest run demoData`, the same shape
  `gate-templates.mjs:33` already uses. The drift check lives in vitest rather than inline
  because a `.mjs` gate cannot import the TypeScript converter without Node's native type
  stripping (floor: Node 22.18), and CI pins `node-version: 22`. vitest has no such floor.

**Noted for step 10, not fixed here:** `gate-templates.mjs:34` prints a hardcoded
"(14 unit assertions)" that is now 27.

### Step 4 — split the broken-template fallback — DONE 2026-07-25

`renderCapture` is now a composition of two independent halves, `renderCaptureBody` and
`renderCaptureFilename`, each falling back to its own shipped default. `usedFallback` stays
the OR of the two (it drives the save-time warning, which is about the template as a whole)
and is joined by `bodyUsedFallback` / `filenameUsedFallback`.

The read side gains a signal that did not exist: `GET /app-reader/outbox` returns
`bodyTemplateFallback` per row and the reader renders an
`outbox-template-fallback` warning. This is not a duplicate of the save-time warning — the
body renders at outbox-READ time now, so a template broken *after* a save was made is
invisible everywhere else, and the user's only clue would be default-shaped notes quietly
arriving in their vault.

It is computed **once per request**, not per pending save, via a new
`bodyTemplateWouldFallBack`. That shortcut is sound because `renderBody`'s `ok` depends only
on which TOKENS a template names and never on what they resolve to; a test asserts the
shortcut agrees with `renderCaptureBody`'s actual behavior across four templates rather than
leaving the reasoning unchecked.

**One pre-existing test asserted the superseded contract and was updated deliberately**, not
deleted: `falls back to the default template + filename when the body is broken` also asserted
the FILENAME fell back. It must not — the pattern in that case (`YYYY-capture.md`) renders
perfectly well, and replacing it discards working user config because a different field broke.
The test is renamed to `…to the default BODY…` and now pins `filename` to `2026-capture.md`.

**Gate — green:**

| Check | Result |
|---|---|
| `pnpm vitest run captureTemplate` | **30 passed** |
| `node scripts/gate-outbox-view.mjs` | **30 assertions, all passed** (7 new) |
| `pnpm test` | 152 passed |

The live gate's discriminator is a GOOD body with a BROKEN filename pattern: the pre-split
behavior raises the warning there, the split behavior does not.

**Mutation-testing found that ONE mutant needs TWO different mutations, which is worth
recording.** Restoring the whole-template fallback inside `renderCapture` failed 3 unit tests
— and `gate-outbox-view.mjs` **still passed**. That is not a hole in the gate; the two
mechanisms are genuinely independent. The reader's flag is computed by
`bodyTemplateWouldFallBack` straight from the stored template and never calls `renderCapture`
at all, so no mutation of `renderCapture` can move it. Mutating the flag itself (raising it
when either half breaks, the pre-split contract) failed the gate as intended:

```
FAIL: a broken FILENAME pattern does not flag the body as fallen back
gate-outbox-view: 1 failure(s)
```

That second run also confirms the dev server hot-reloads route and lib changes, so the first
mutant genuinely was live and genuinely was not detected — the pass was real information, not
a stale bundle.

| Mutant | Caught by |
|---|---|
| `renderCapture` falls back both halves when either breaks | 3 unit tests (NOT the live gate) |
| reader flag raised when either half breaks | `gate-outbox-view` (NOT the unit tests) |

### Step 5 — the bounded extraction helper — DONE 2026-07-25

New `src/lib/boundedExtraction.ts`: `extractArticleBounded(url, { budgetMs, deps })`,
`Promise.race` against a timer, resolving to a `failed` result rather than throwing.
`EXTRACTION_BUDGET_MS = 5_000`.

`extractArticle` keeps its signature and is **not** wrapped, per the plan: it takes no deps,
which is exactly what makes it untestable under a bound, so the helper composes the same two
pieces it composes (`fetchArticleHtml(url, deps)` + `extractFromHtml`). The open route
therefore stays on precisely the code it runs today and this phase cannot regress it.
`FetchDeps` needed no change — it is already exported (`feedFetcher.ts:391`).

The race loser is **not** cancelled, and the module says so at length rather than leaving it
to be rediscovered: the fetch, JSDOM construction and Readability parse keep running for up
to the ~42s the bound hides. The guarantee is that the SAVE returns on time, and the
background work is still bounded by `guardedFetch`'s per-hop timeouts and 2MB body cap. The
`AbortSignal` fix is named as out of scope (Asana `1216893584971905`), with a note on why a
partial version — aborting the fetch but not the parse — would look complete and change
almost nothing.

**Gate — `pnpm vitest run boundedExtraction`: 8 passed.**

Covers the happy path, a hung fetch, a rejecting fetch, an HTTP error, Readability finding
nothing, a never-throws sweep across four dep shapes (including one the SSRF guard rejects),
and the default budget value. One test targets the module's actual reason for existing: every
hop resolves instantly but the POLITENESS SLEEP hangs, so a fetch-level timeout would never
fire at all and only a bound on the whole attempt returns.

**Mutation-tested — removing the `Promise.race` fails 2 tests**, which is the plan's explicit
requirement for this step:

```
× resolves within the budget when the underlying fetch hangs far longer  5005ms
× bounds the WHOLE attempt, not just the fetch                           5002ms
Tests  2 failed | 6 passed (8)
```

**A second false-green caught, same class as step 2's.** The first attempt at that mutant run
reported no failures — because it was wrapped in `timeout 120 …`, and macOS has no `timeout`
binary (it is `gtimeout`, from coreutils). The shell printed `command not found` and the
pipeline exited 0, so the run that "passed" never executed a single test. Re-run using
vitest's own `--testTimeout=5000`, it failed as it should. Two for two this phase: **a
mutation run that reports green is worth nothing until you have checked it actually ran.**

Test-suite hygiene: `mkDeps` defaults `sleep` to a no-op, matching `feedFetcher.test.ts`.
`politeWait`'s per-host map is module-level and shared across tests, so a real sleep made
every test after the first wait out `PER_HOST_SPACING_MS` against the same hostname — 6.7s of
dead time telling us nothing. Now 0.8s. The one test that is *about* the politeness sleep
overrides it.

### Step 6 — save route: extraction, guarded cache, write constraint, truncation — DONE 2026-07-25

Three new modules plus the route rewrite:

- `src/lib/captureLimits.ts` — `SAVES_RENDERED_MARKDOWN_MAX`, consumed by `Saves.ts`'s own
  `maxLength` **and** by both writers, so the cap cannot drift in either direction.
- `src/lib/itemExtractionCache.ts` — `cacheExtractionResult`, the shared guarded write. A
  shared helper rather than an inline `try` specifically so `app-items.$id.open.ts`, which
  carries the identical unguarded bug today, becomes a one-line change when it is picked up.
- `src/hooks/constrainSaveItem.ts` — the write constraint: create AND update, tolerating
  `item` absent, exempting admins, skipping the read when `item` is unchanged.
- `app-save.ts` — extraction on demand when the item has no cached HTML, best-effort cache,
  conversion, `deriveExtractionState`, and `truncateRendered` on the rendered snapshot. Both
  the create and the update write `renderedMarkdown` from one `patch` object, so a single
  truncation call covers both writes.

**A LIVE DEFECT was found here that no unit test could have caught, and it would have shipped
broken.** The first `gate-save.mjs` run after wiring the converter into the route returned
**500 on every save**:

```
ReferenceError: require is not defined
    at createHTMLParser (node_modules/turndown@7.2.4/lib/turndown.es.js:466:18)
```

Vite's server-route module runner resolves turndown's `module` entry
(`lib/turndown.es.js`), whose `createHTMLParser` calls `require('@mixmark-io/domino')` when
no DOM is present — and that runner has no `require` binding. **Phase 1 built, reviewed over
five rounds, and unit-tested this module without ever importing it from a server route**, and
vitest provides a require shim, so all 55 of its tests passed against a module that could not
run in the app at all. This is the same class of problem `extraction.ts` documents for jsdom
and `feedFetcher.ts` for rss-parser, and the fix is the repo's established one: load turndown
and `turndown-plugin-gfm` through `createRequire(import.meta.url)` so Node resolves them
itself and picks the CJS build. Recorded in the module header so it is not undone.

The general lesson, which this phase has now hit twice: **a module's unit tests passing says
nothing about whether it runs in the environment that imports it.**

**Gate — `node scripts/gate-save.mjs`: 42 assertions, all passed.**

```
ok: the save populated items.extractedHtml (120507 chars)
ok: the capture reports extraction: ok
ok: the capture body carries real article prose (41911 chars)
ok: a save whose URL cannot be fetched still returns 200 (200)
ok: the failing save returned within the budget (40ms)
ok: POST /api/saves naming an item from a never-subscribed feed is rejected (403)
ok: PATCH /api/saves/:id re-pointing item to an unreadable id is rejected (403)
ok: PATCH /api/saves/:id omitting item still succeeds (200)
ok: an over-cap article still saves: HTTP 200 (200)
ok: stored renderedMarkdown is within the cap (999870 <= 1000000)
ok: the truncated capture carries the truncation marker pointing at the source
ok: the over-cap extraction was NOT cached on the item (0 chars stored)
[timing] extraction save 397ms · failing-URL save 39ms · over-cap: 0 cached, 999870 stored
```

Plus `pnpm vitest run itemExtractionCache` (4 passed) for the never-throws invariant, which
is deterministic where the live case is not.

**The over-cap fixture is real and covers both caps at once.** Measured before writing the
gate rather than assumed: `en.wikipedia.org/wiki/List_of_Latin_phrases_(full)` extracts to
**1,340,288 chars** of HTML — genuinely over `items.extractedHtml`'s 1,000,000 cap, so the
cache write really does throw — and converts to **776,641 chars** of markdown, so a template
naming `{{content}}` twice renders to ~1.55M and would 500 the save without truncation. The
gate asserts `hugeLen > CAP * 0.9` first, so neither over-cap assertion can pass vacuously
against a small article. Network-dependent, following the precedent `gate-extraction.mjs`
already sets: the dev SSRF guard rejects 127.0.0.0/8, so a locally-served fixture is
unreachable by the app.

**Mutation-tested — 3/3 guards demonstrated to fail when removed**, which is the plan's
explicit precondition for this step being done:

| Mutant | Result |
|---|---|
| `truncateRendered` call removed | `FAIL: an over-cap article still saves: HTTP 200 (500)` — 4 failures |
| cache-write `try/catch` removed | `FAIL: an over-cap article still saves: HTTP 200 (400)` — 4 failures; plus 2 unit failures |
| `constrainSaveItem` removed from `Saves.ts` | 4 failures (see below) |

**Mutation testing found a defect IN THE GATE, which is the finding of this step.** On the
first run of mutant 3 only the CREATE half failed; the update half reported
`ok: PATCH … is rejected (400)` **with the constraint entirely absent**. The cause is a
confound: with the hook gone the plant create SUCCEEDS, leaving a `(user, foreignItem)` row,
so the subsequent re-point PATCH is rejected by the unique `(user, item)` index — a 400 for a
completely unrelated reason. The assertion passed while reporting that a security control
worked when it was not there at all.

Fixed by giving the re-point check its own foreign item that is never planted. Re-run, the
mutant fails all four:

```
FAIL: POST /api/saves naming an item from a never-subscribed feed is rejected (201)
FAIL: no saves row was written for the foreign item
FAIL: PATCH /api/saves/:id re-pointing item to an unreadable id is rejected (200)
FAIL: the save still points at its original item
```

Precisely the failure mode [[gates-must-fail-when-broken]] describes, on a security control —
and reading the gate would not have revealed it. Only running it against the removed control
did.

**Regression check on neighbours:** `gate-outbox-view` still green including
`Undo recreates the removed save` (that path recreates a save row, so the new hook had to not
block it), and `gate-extraction` still green (the open route is untouched, by design). Unit
suite 164 passed, `pnpm exec tsc --noEmit` clean.

### Step 7 — the conversion cache — DONE 2026-07-25

`src/lib/conversionCache.ts`: `getConvertedMarkdown(itemId, extractedAt, html)`, an
insertion-ordered `Map` with true LRU (a hit re-inserts, so the first key is always the least
recently used), `CACHE_LIMIT = 200`, plus an inspectable `conversionCacheStats()`.

It holds the **untruncated** conversion, per the plan: truncation is per-user (the budget is
the cap minus that user's rendered header) while items are shared and templates are per-user,
so caching a truncated artifact would let whichever user rendered first determine everyone
else's body length and would freeze a truncation point across template edits.

`extractedAt` is part of the key, so a re-extraction invalidates by construction — a new
timestamp is simply a different key, and the stale entry ages out via LRU with no explicit
invalidation path to get wrong.

**Gate — `pnpm vitest run conversionCache`: 7 passed.** The hit test asserts on the
**conversion counter**, not on the output, because identical bytes cannot distinguish a hit
from a recompute — an output comparison would pass with the cache entirely removed. That is
also why the counter is exported at all.

**Mutation-tested — 3/3:**

| Mutant | Result |
|---|---|
| A — cache lookup always misses | 3 failed |
| B — eviction removed (unbounded growth) | 2 failed |
| C — `extractedAt` dropped from the key | 1 failed (`invalidates when extractedAt changes`) |

#### Cold-cache cost — MEASURED, and it changes step 8's design

The plan required this be measured with real fixtures and recorded, not assumed acceptable.
Median of 3 runs each, after a warm-up call:

| Sample | HTML | Median conversion |
|---|---|---|
| `__fixtures__/article-quotes.html` | 2,655 | **0.3ms** |
| `__fixtures__/article-full.html` | 3,869 | **1.0ms** |
| `wiki:RSS` | 120,507 | **9.0ms** |
| `wiki:List_of_Japanese_films_of_2018` | 423,723 | **30.8ms** |
| `wiki:List_of_Latin_phrases_(full)` | 1,340,288 | **126.7ms** |

Extrapolated to a full cold page of `limit: 200`:

- typical (~120k article, 9ms): **1.8s**
- worst observed (1.34M article, 127ms): **25.3s**

**Decision: bound the LIVE RENDERS per request, exactly as the plan prescribes** ("convert
the first N, serve the stored snapshot for the rest — they are interchangeable by step 8's
design ... rather than widen the limit"). A realistic mixed page already lands at ~3s, which
is at the edge of "a few seconds", and the tail is 25s of a **blocked event loop** — Node is
single-threaded, so that stalls every other user's request too, not just this poll.

Implemented in step 8 as `LIVE_RENDER_LIMIT = 50`: worst case 6.3s, typical 0.45s, versus
25.3s / 1.8s unbounded.

**The bound counts ENTRIES, not conversions, and that detail is load-bearing.** A time budget
or a miss-counting budget would make the cutoff move between polls: on the second poll the
early entries are cache hits, so a budget measured in work would reach further down the list
and return a different response. That directly violates step 8's assertion 3 (two unchanged
polls must be byte-identical). "The first N entries by sort order render live, the rest serve
their stored snapshot" is stable across polls by construction, and the boundary advances
naturally as the client acks and drains.

### Step 8 — read-time rendering in `GET /app-outbox` — DONE 2026-07-25

`src/app/app-outbox.ts` rewritten. `PAGE_LIMIT = 200` replaces `pagination: false`;
`sort: 'createdAt'` KEPT (oldest-first drain order — the sibling reader route sorts the other
way, and copying it would silently reverse the order a bridge client writes captures in);
`LIVE_RENDER_LIMIT = 50` from step 7's measurement; four finds total, all batched.
`suggestedFilename` is served straight from the stored column and never recomputed.

**A REAL BUG the plan predicted, which I had not fixed until the gate caught it.** Assertion
2 failed on the first run:

```
FAIL: editing a pending save's why does not change suggestedFilename
      (2026-07-25_16-31-01-capture.md vs 2026-07-25_16-31-02-capture.md)
```

`app-save.ts` recomputed the filename from a fresh `new Date()` on every save, including a
re-save of an already-pending entry — so editing a why-line moved the filename by however
long had elapsed, and a bridge client that polled before the edit and after it would write
the same capture to **two different files**. Fixed by freezing `suggestedFilename` at first
save (`keepFilename`), on the ordinary path and on the unique-index race-recovery path both,
where the winner's filename must be kept rather than the loser's.

**Gate — `node scripts/gate-outbox-render.mjs`: 31 assertions, all passed.**

> **CORRECTION (review round 1).** The sentence that stood here — "All 11 of the plan's
> required assertions are covered" — was **false**, and is exactly the false-completeness
> pattern this project keeps hitting. Assertion 7 (page bound + next page reachable) was
> **vacuous**: the gate staged at most ~13 pending entries against a 200-entry limit, because
> its 45 Mongo clones cycled through only 12 items and the unique `(user, item)` index
> silently dropped nearly all of them. `13 <= 200` cannot fail, and restoring
> `pagination: false` left every assertion green. The fan-out comparison also ran at 6 vs 13
> rather than the required 5 vs 50. Both are fixed below; the claim should never have been
> written without staging the entries and checking the count.

Selected evidence from the round-1 run:

```
ok: a template edit reaches an ALREADY-PENDING save (read-time rendering)
ok: suggestedFilename did NOT change (save-time and frozen)
ok: two unchanged polls return byte-identical responses
ok: the pinned template really does render {{savedAt}} (the assertion above is not vacuous)
ok: after unsubscribing the body still renders IN FULL (the item access exception)
ok: after unsubscribing the source: line is still populated (the FEED half)
ok: /api/items NO LONGER returns the unsubscribed item (canReadItem was not widened)
ok: /api/feeds NO LONGER returns the unsubscribed feed (canReadFeed was not widened)
ok: fan-out is CONSTANT: same number of database finds at 6 entries and 13 (4 vs 4)
ok: the entry whose item was deleted is NOT dropped from the outbox
ok: the orphaned entry serves its stored snapshot verbatim
[info] finds=4
```

The query count is instrumented with an `X-Riverbed-Finds` response header, because an N+1
returns **byte-identical output** to a batched read and no assertion on the body can tell
them apart. The response body shape is unchanged, and asserted to be
(`createdAt,id,renderedMarkdown,suggestedFilename`).

`scripts/access-matrix.mjs` extended per the plan to assert on the **rendered body** rather
than on entry ids: a secret string is planted in r1's item's extracted HTML, and r2's outbox
response is asserted not to contain it anywhere.

**A vacuity trap caught in that extension, worth recording.** The positive half failed on
first run: r1's rendered body did not contain the secret. Cause — `user` is unique on
`capture-templates` and the script is re-runnable, so on every run after the first r1 already
owns the `custom {{title}}` row the script creates further down, a template naming no
`{{content}}` at all. The negative assertion would therefore have passed **for the wrong
reason on every subsequent run**, reporting cross-tenant content isolation while rendering no
content whatsoever. Fixed by pinning r1's template to one naming `{{content}}` first. The
paired positive assertion is the only thing that exposed it.

**Two gate-fixture bugs of my own, both found by running rather than reading:** the
unsubscribe check reused an item whose save had been acked two assertions earlier (correctly
not resurrected to pending, so nothing was left to assert on — now a fresh item), and the
over-cap anti-vacuity check assumed truncation lands near the cap. It does not, and that is
correct behavior: `truncateRendered` prefers a line boundary lying beyond half the budget,
and with two enormous single-line content blocks the last newline sits at ~66% of it, so a
correct cut legitimately produced 660,081 chars against a 1,000,000 cap. The assertion now
derives the expected untruncated size from the INPUT (~1,320,014) and asserts the result is
both under the cap and strictly smaller than that.

**Mutation-tested — 5/5:**

| Mutant | Result |
|---|---|
| A — `savedAt` from `new Date()` | `FAIL: two unchanged polls return byte-identical responses` |
| B — item read without `overrideAccess` | `FAIL: after unsubscribing the source: line is still populated` |
| C — read-time truncation removed | 2 failures (cap + marker) |
| D — orphan serves an empty body, not its snapshot | `FAIL: the orphaned entry serves its stored snapshot verbatim` |
| D (first attempt) — orphan entries dropped entirely | **crashed** the gate rather than failing an assertion, so it was redone as D above. A crash is a non-zero exit but not evidence that the assertion discriminates. |

### Step 9 — migrate existing template rows — DONE 2026-07-25

All three pieces the plan required, because the flag alone would have made this a logging
script:

1. **Schema** — `contentTokenNudge` on `CaptureTemplates.ts`.
2. **Migration** — `scripts/migrate-capture-templates.mjs`, with `--dry-run`.
3. **UI** — Settings renders the nudge with two actions ("Use the default template", which
   loads the current default into the editor but still requires Save, and "Keep mine", which
   dismisses and persists). The token list in Settings now also names `{{content}}` and
   `{{extraction}}`, which it did not.

**One deliberate deviation from the plan's wording, because following it literally would have
broken the requirement three lines below it.** The plan says the field should default to
`false`. It must not: with a default of `false`, "never nudged" and "user dismissed it" become
the same value, and the same step requires the migration to be idempotent and to never
re-raise a dismissed nudge. The field is therefore three-state — `undefined` never nudged,
`true` showing, `false` dismissed — and the migration writes only where it is currently
UNSET. Documented in the field's own comment so it is not "tidied up" later.

The migration reads `DEFAULT_BODY_TEMPLATE` and `LEGACY_DEFAULT_BODY_TEMPLATE` out of the
source rather than re-typing them, and refuses to run if the two are equal or if the new
default carries no `{{content}}` — a hand-copied legacy string that drifted by one character
would make every untouched row look customized and leave them all on the old format forever,
the exact failure the script exists to prevent.

**Gate — `node scripts/gate-capture-migration.mjs`: 24 assertions, all passed.** Four staged
rows (untouched / customized-without / customized-with / already-dismissed), the migration run
**twice**, then the UI half against the real Settings screen in a real browser: the nudge
renders for a flagged row, does NOT render for a row the migration rewrote, dismissal hides it
AND clears the flag server-side, it stays gone after a reload, and a third migration run does
not bring it back.

**Mutation-tested — 3/3:**

| Mutant | Result |
|---|---|
| A — nudge set unconditionally (dismissal ignored) | 4 failures, incl. `row 4 STILL dismissed after the second run` |
| B — rewrites customized rows too | 5 failures, incl. `row 2 (customized) NOT rewritten` |
| C — Settings never renders the nudge (log-only migration) | `FAIL: Settings RENDERS the nudge for a flagged row` |

Mutant C is the one that matters: it demonstrates the gate would catch precisely the defect
the plan's own JIT review found, where AC 15's UI half was satisfiable by a migration that
only printed a list.

**The plan's dependency is NOT closed and is not closeable from here.** It asks whether
Nick's production row exists and what it holds. This machine's `.env` points at dev Mongo
(`localhost:27019`, no auth); the production credential lives in Dokploy, so the check cannot
run from this session. Nothing is blocked by that: the migration handles all four branches
idempotently regardless of which one his row falls into, and phase 3 step 2 runs it against
production before its own verification step, which is where the answer lands. Carried to the
handoff rather than guessed at.

### Step 10 — docs, and the three gates this change invalidates — DONE 2026-07-25

**`docs/outbox-api.md`.** New header-block example carrying real article markdown;
`renderedMarkdown` described as rendered-at-poll with the snapshot fallback;
`suggestedFilename` described as save-time and fixed, with *why* that matters to a client
(it is what stops one capture being written to two files); the four `extraction` states; the
page limit and drain order.

**The token-scope paragraph, which read-time rendering made false.** It promised a token
"cannot read or write any other collection (feeds, subscriptions, capture templates, etc.)"
while an outbox request now reads `items`, `feeds` and `capture-templates` server-side on the
user's behalf. Rewritten to draw the line where it actually falls: the token reaches no other
ENDPOINT, and the reads it does cause are scoped by construction to the caller's own pending
entries — what it does not grant is the ability to *query* any of those collections. The same
stale claim in the comment at `scripts/access-matrix.mjs:148` is corrected too.

That correction is **mechanized, not re-read** — human judgment is exactly what let the
sentence survive a full v1 review. `gate-outbox-doc.mjs` now asserts the false sentence is
absent, that all three collections are named, and eight other properties of the doc. It
normalizes whitespace first, because "capture templates" is unhyphenated and straddles a line
wrap, so a literal match fails against correct text — the trap the plan named.

**The three gates:**

| Gate | Was | Now |
|---|---|---|
| `gate-demo.mjs` | HARD FAILED — exact-equality golden of the old default | golden regenerated by running the real constants through `renderBody` and pasting the result (never derived in the gate, which would only prove determinism) |
| `gate-save.mjs` | passed green with the feature entirely broken | asserts the header block **key by key**, that no unsubstituted tokens survive, and the `failed` extraction path deliberately (its `.invalid` fixture now triggers a real failing fetch) |
| `gate-templates.mjs` | green, but logging a hardcoded "(14 unit assertions)" that was 30 | count removed rather than corrected — it was a log line, not a check, so nothing could ever catch it going stale |

**Gate — all ten green:**

| Gate | Result |
|---|---|
| `gate-templates` | 0 failures, 1 skipped (pre-existing AC 22 exemplar skip) |
| `gate-capture-consumers` | passed |
| `gate-demo-fixture` | passed |
| `gate-outbox-doc` | passed (curl walkthrough verbatim + 14 doc assertions) |
| `gate-demo` | passed |
| `gate-save` | passed (42 assertions) |
| `gate-outbox-render` | passed (31 assertions) |
| `gate-outbox-view` | passed (30 assertions) |
| `gate-capture-migration` | passed (24 assertions) |
| `access-matrix` | passed |

**The anti-vacuity check the plan requires — `gate-save` demonstrably FAILS against a
content-less render.** Reverting `DEFAULT_BODY_TEMPLATE` to the pre-capture-format shape:

```
FAIL: renderedMarkdown opens with the title: header line
FAIL: header carries the url: line
FAIL: header carries the source: line
FAIL: header carries the published: line
FAIL: header reports extraction: failed for an unreachable URL, honestly
gate-save: 5 failure(s)
```

`gate-demo` fails on the same mutant, on its golden string. Both restored green.

### Phase verification checklist

| Item | Result |
|---|---|
| `pnpm exec tsc --noEmit` | **exit 0** |
| `pnpm test` | **171 passed** (was 129 at phase start) |
| `pnpm build` | **exit 0** |
| A real Remotion bundle completes | **0.9s**, `gate-video-bundle.mjs` |
| All gates green | 10/10, above |
| `gate-save` proven to FAIL against a content-less render | done, above |
| A real end-to-end save produces a header block + full article body | **done, read in full** |
| The outbox token still works against the documented curl walkthrough | `gate-outbox-doc` passed |
| `pnpm lint` | **NOT RUNNABLE — reported, not ticked.** `sh: eslint: command not found`; eslint is neither a dependency nor configured and fails identically on `main`. Nick's call (Asana `1216902810914775`). |

**End-to-end capture, driven through the real save route against a real article** (Wikipedia's
RSS page), read back through `GET /app-outbox` exactly as a bridge client receives it. Save
returned **200 in 259ms**; body **42,052 chars**:

```
title: What RSS actually is, and why it still matters
url: https://en.wikipedia.org/wiki/RSS
source: Ars Technica
published: 2026-07-20
extraction: ok
why: The header block plus the whole article is the point of this phase.

| RSS |
| --- |
| [Filename extension](…) | .rss, .xml |
…
```

The header block is intact, the article is present in full, the infobox came through as a
markdown table (the headerless-table rule doing its job), links survive, and no image
markup appears anywhere in the output. **What I cannot do for Nick is the human half**: an
attended walkthrough of the reader UI is his to run, and it is listed in the handoff.

### Review round 1 — 3 BLOCKING fixed — 2026-07-25

Independent review escalated to **Fable** (the diff carries a data migration *and* access
control). All three blocking findings were real and are fixed.

**1. An over-item-cap article delivered a content-less capture forever.** The genuinely
serious one, and the gates could not see it. When extracted HTML exceeded
`items.extractedHtml`'s 1,000,000 cap the cache write threw, the guard swallowed it
(correctly — a save must not fail), and the item was left at `extractionStatus: 'none'` with
no HTML. The save's own snapshot still carried the article, but **every later outbox poll
re-rendered the entry from the ITEM**, found nothing, and served a header-only capture
reporting `extraction: none` — which was also untrue, since extraction had succeeded. The
bridge client wrote a note with no article, permanently: re-extracting produced the same
over-cap result, so it could never self-heal. `gate-outbox-render`'s over-cap fixture was
deliberately sized *below* the item cap, so this path had no coverage at all.

Fixed by **clamping rather than swallowing**: `clampExtractedHtml` brings the HTML within the
field with a visible `[Truncated. Full article at …]` marker, surrogate-safe and idempotent.
The save path clamps once and converts the SAME clamped string it caches, so the snapshot and
every later live render agree. `cacheExtractionResult` clamps again defensively, so no future
caller — the open route above all — can reintroduce the over-cap write by forgetting to. The
guard stays for non-length failures, where leaving the item untouched is right.

**2 and 3 shared one root cause, and removing it deleted a whole class of bug.** The page
limit was 200 while only the first `LIVE_RENDER_LIMIT = 50` entries rendered live, the rest
serving save-time snapshots. Two consequences: the page-bound assertion was vacuous (finding
2, corrected above), and — worse — a user who fixed their template and drained 120 pending
entries in one poll would have received entries 51-120 **in the old format permanently**,
because acked entries are never re-delivered. `docs/outbox-api.md` documented read-time
rendering unconditionally, so the doc and the code disagreed, and the `index >=
LIVE_RENDER_LIMIT` branch was entirely untested.

Fixed by making the page limit and the render limit **the same number**: `PAGE_LIMIT = 50`,
`LIVE_RENDER_LIMIT` deleted along with the tail branch. Every entry in a response is now
rendered live, so no entry is ever served stale; the tail is reached by acking and polling
again, which is the drain model the API already documents. The measured conversion bound that
motivated the 50 is unchanged (~6s worst case per page against ~25s for a cold 200).

**Gates strengthened so each fix is actually caught:**

- `gate-outbox-render` now stages **68 pending saves, each on its own item**, reads
  `PAGE_LIMIT` from the route rather than hardcoding it, asserts the response is *exactly*
  the limit, asserts the **last entry of a full page** is live-rendered (the one a partial
  bound would skip), and acks the whole first page to prove the next page surfaces.
- A new over-item-cap block saves a real article measured at ~1,340,000 chars and asserts the
  item ends up `ok` with clamped HTML and the capture never claims `extraction: none`.
- `gate-outbox-doc` now reads `PAGE_LIMIT` out of the route and asserts the doc names that
  number, instead of a hardcoded "200" that went stale the moment the route changed.
- 9 new unit tests for `clampExtractedHtml` (cap, marker, content preserved, pathological
  URL, surrogate safety, idempotency, non-string input).

**Mutation-tested — 3/3 fixes fail when reverted:**

| Mutant | Result |
|---|---|
| clamp disabled (the reported defect restored) | `FAIL: … recorded as ok, not left unattempted (none)`, `FAIL: … stored, clamped within the item cap (0 chars)`, `FAIL: the capture does not claim extraction was never attempted` — plus 5 unit failures |
| `limit: PAGE_LIMIT` → `pagination: false` | `FAIL: response is bounded to exactly the page limit (68 === 50)`, `FAIL: the NEXT page becomes reachable (0 further entries)` |
| only the first 10 entries render live | `FAIL: the LAST entry of a full page is rendered live too (no stale snapshot tail)` |

**Result: 180 unit tests** (was 171), `tsc --noEmit` clean.

### Review round 2 — 1 BLOCKING fixed (introduced by round 1) — 2026-07-25

The re-review confirmed all three round-1 findings genuinely resolved, and found that **the
round-1 fix had introduced a new blocking defect of its own.**

**`clampExtractedHtml` cut at a raw character offset.** When that offset landed inside a tag,
an attribute value, a comment, or a `<script>`/`<style>` body, the appended
`<p>[Truncated…]</p>` marker was parsed as part of the unterminated construct and
**disappeared from the converted capture entirely**. Measured against this repo's own
turndown/domino: `'<p>Some prose. <a href="https://exam' + marker` converts to just
`Some prose.` — no marker, no trace. The article was then silently truncated, which is exactly
what decision 10 forbids, and `truncateRendered` added nothing because the converted markdown
sat comfortably under the rendered cap. These pages are the long, link-dense ones by
definition, so a large share of offsets land inside markup: the common case, not a corner.

Fixed with `cutToTagBoundary`, which backs off past an unclosed comment (checked first, since
a comment may legally contain `>`), then any unclosed raw-text element, then an unterminated
tag, re-trimming dangling surrogates after each slice.

**The first version of the test for this was itself vacuous, and the mutant caught it.** It
padded a document out to length, which put the cut inside the PADDING rather than inside the
markup, so all 6 cases passed against the unfixed code. Rebuilt to compute the cut offset
(`cap - marker.length`) and position each construct so the cut provably lands inside it — the
test now asserts that placement before asserting the outcome. Against the raw-offset cut, 4 of
the 6 cases fail. The assertion is on the **converted markdown**, not the stored HTML, because
asserting the marker on the HTML is precisely what let the defect hide.

**Advisories addressed in the same pass:**

| Advisory | Action |
|---|---|
| `Items.ts` still hardcoded `1_000_000` while the clamp used the constant | wired to `ITEMS_EXTRACTED_HTML_MAX`; the drift ran the dangerous way (raise the constant alone and the clamp permits writes the field rejects, restoring round-1 finding 1 with every test green) |
| the "no future caller can reintroduce this" comment overstated the guarantee | corrected: it is true of callers OF THE HELPER, and `app-items.$id.open.ts` still has its own unguarded write, which the comment now says explicitly |
| `sort: 'createdAt'` had no tiebreaker | now `['createdAt', 'id']`, so byte-identical polls hold by construction rather than by observation on same-millisecond ties |
| AC 10's self-heal was never verified via the open route literally | new gate block: a pending save whose item has no HTML, extracted through `POST /app-items/:id/open`, re-polled. **62 → 41,886 chars**, `extraction: none` → `ok` |
| the live render wins over a content-bearing snapshot when a non-length cache write failed | **recorded decision** in the route, not a silent gap: preferring the snapshot would pin every legitimately unextractable capture to its save-time render forever, so a template change could never reach the entries most likely to need it |
| em-dashes in doc copy | the four I added to `docs/outbox-api.md` restructured away |

Left as-is with reasons: the escaped-bracket marker when it survives conversion (cosmetic,
renders correctly), `X-Riverbed-Finds` shipping on prod responses (a 2-4 integer, and the
reviewer confirmed the count is honest for the route's read path), and the widened
`extractionStatus` local type (deliberate, matching `deriveExtractionState`'s defensive
signature rather than duplicating a generated document shape).

**Result: 186 unit tests** (was 180), `tsc --noEmit` clean, `pnpm build` clean, ten gates
green, Remotion bundle clean.

### Review round 3 — 1 BLOCKING fixed (introduced by round 2) — 2026-07-25

Third round, third time a fix produced the next round's defect — all three in the same ~20
lines. That pattern is the finding, and it is what the fix below responds to.

**The round-2 back-off ran as a single ordered pass, so a slice made by a later step could
strand a construct an earlier step had already cleared.** Concretely: the raw-text step
slices at `lastIndexOf('<style')`; when that token sits inside a **closed** comment that also
contains a `>`, the slice re-opens the comment, the comment check has already run and never
re-fires, and the interior `>` defeats the unterminated-tag check. Marker swallowed again.
**Reproduced before fixing**, against the real converter:

```
htmlLen=1014986 | clampedLen=994939 | markerInHtml=true | markerInMarkdown=false
```

Readability passes HTML comments through verbatim, and commented-out markup is ordinary in
scraped pages, so this was reachable, not theoretical. The same `lastIndexOf` over a ~1MB
prefix also meant one early token could discard almost the entire retainable article.

**Fixed by removing the class rather than the instance: the marker is now PREPENDED.** Two
attempts to find a "safe" cut boundary by string scanning had each shipped a hole, because
that is re-implementing an HTML parser badly. Nothing precedes a prepended marker, so nothing
can absorb it: the parser emits a complete `<p>` before reading a byte of article, and
whatever the cut mangles at the END is discarded at EOF, which is what HTML parsers do with an
incomplete trailing construct. No boundary detection, no ordering, no fixed point.
`cutToTagBoundary` is deleted. It reads better too: the reader is told the article is partial
before reading it.

**A defect in my own test, caught by the mutation run.** The first attempt derived `MARKER` by
slicing the *start* of a clamp result. Under either mutant the marker moves, so that
derivation returned garbage, `CUT_AT` was mis-computed, and **every placement case silently
stopped landing its cut inside its construct** — the suite collapsed to one failing assertion
while the real regressions passed vacuously. Now the marker is found by SEARCHING the output,
so the cases discriminate wherever it sits.

**Mutation-tested against BOTH previously-shipped defects, which now fail distinctly:**

| Mutant | Result |
|---|---|
| round-2 defect: marker appended after a raw cut | **4 failed** (attribute, comment, script, style) |
| round-3 defect: single-pass back-off | **2 failed** — exactly the two new nested cases |
| the fix | 23/23 pass |

Two regression cases were added for the round-3 defect specifically (a closed comment
containing `>` and a `<style` token; a closed script whose string contains a raw-text token),
plus a content-retention assertion that the clamp keeps >90% of the budget, which the
`lastIndexOf` slicing could not.

**Advisories addressed:** the gate's over-cap block now asserts the marker on the stored HTML
**and** on the delivered markdown (a marker present in the HTML can still be swallowed in
conversion, which is the defect that shipped twice; it also fails rather than passing silently
if the upstream fixture page ever shrinks below the cap), and the test's marker derivation no
longer duplicates the production format.

**Left, with reasons:** the 16 pre-existing em-dashes in `docs/outbox-api.md` are v1 text I did
not write and rewriting the document is out of scope for this phase (the four I added are
gone) — flagged for Nick rather than silently changed.

**Result: 190 unit tests** (was 186), `tsc --noEmit` clean, `pnpm build` clean, ten gates
green.

### Review round 4 — 1 BLOCKING fixed — 2026-07-25

The round-3 construct-boundary fix is confirmed resolved (the reviewer verified the prepend
empirically against DOCTYPE, `<html><head>`, tables with foster-parented content, CDATA,
processing instructions, raw-text elements, BOM and stray close tags). But the fix's central
claim — "nothing can absorb a prepended marker" — was **falsified by one input**: the URL
inside the marker.

**The `sourceUrl` was interpolated RAW into HTML.** `items.url` is stored verbatim from the
feed's `<link>` (`feedFetcher.ts`, `url: it.link`, no normalization on the write path), and XML
entity decoding lets a feed put a literal `<` there. A URL containing `<!--`, `<style ` or
`</p><script>` therefore opens a construct **inside the marker**, which then consumes
everything after it — and the clamp has just cut the tail, so no closing token follows.
Reproduced before fixing:

```
<!--          -> mdLen=50  article=false
<style        -> mdLen=50  article=false
</p><script>  -> mdLen=50  article=false
```

A 1,500,000-char article reduced to a **50-character note** with the article entirely gone,
leaving something that still reads like a legitimate truncation notice. Feed-controlled, and
it would hit every user who saved that item.

This is the **fourth instance of one failure class** — silent content loss through the marker —
arriving through the one input nobody had escaped. Fixed by HTML-escaping the URL (`&`, `<`,
`>`, `"`) before interpolation, bounded first so the budget math still holds. Seven hostile-URL
cases added; the tests had only ever used benign URLs, which is exactly why this survived four
rounds.

**The advisory about the retention test was correct and is fixed.** Its comment claimed to
guard against the round-3 `lastIndexOf` slicing discarding the article, but it placed the token
~60 chars before the cut, where even that implementation kept >99.99% and the assertion could
not fail. The token now sits within the first 2,000 chars of a ~1MB document, and the test
fails against the round-3 mutant.

**Mutation-tested — both remaining defect classes fail distinctly:**

| Mutant | Result |
|---|---|
| URL unescaped (the round-4 defect) | **4 failed** (open comment, raw-text element, `</p><script>`, URL-as-markup) |
| round-3 back-off restored | **4 failed**, now including `keeps nearly the whole budget rather than discarding the article` |

**Accepted, documented, not fixed:**

- A cut landing inside a `<title>` or `<textarea>` body can leak bounded cosmetic junk (once,
  turndown's own `</x-turndown>` wrapper text) at the tail of an already-truncated note. The
  marker and article are unaffected, and Readability strips these elements from article
  content. Adding another boundary heuristic is precisely what produced rounds 2 and 3, so it
  is recorded rather than chased.
- A capture over BOTH caps carries two markers in different styles (the clamp's escaped one at
  the top of the content, `truncateRendered`'s unescaped one at the bottom). Cosmetic; both
  render correctly.

**A gate-run artifact worth knowing:** running all ten gates back to back trips the login rate
limiter, and three gates then failed with `cannot bootstrap admin` — infrastructure, not code.
They bootstrap their admin session BEFORE clearing the `rateLimit` collection. Clearing it and
re-running gives 10/10. Worth fixing in the gates one day; noted so a future run does not read
it as a regression.

**Result: 198 unit tests** (was 190), `tsc --noEmit` clean, `pnpm build` clean, ten gates green.

### Review round 5 — CLEAN, 0 blocking — 2026-07-25

The reviewer was briefed to assume a fifth instance of the marker failure class existed and to
go find it. It does not. The escape set is sufficient for the context the URL lands in, the
budget math holds on the escaped string (worst-case marker ~1.2k against a 1,000,000 cap, so
the `budget <= 0` branch is dead code), idempotency and the cap are structural, and the tests
discriminate. Ten further hostile inputs were run through the real
`clampExtractedHtml` → `convertArticleHtml` pipeline beyond what the suite covers — lone
surrogate, NUL, `-->`, `]]>`, `<?xml`, `<![CDATA[`, pre-escaped entities, an astral pair at the
200-char bound, a non-string `sourceUrl`, a backtick fence — all with article, marker and cap
intact.

**Two advisories fixed in this pass**, both cheap and contained:

- `app-outbox.ts` destructured `convertArticleHtml` and never used it (conversion goes through
  the cache). Dead import removed.
- The Settings nudge reappeared after a user clicked "Use the default template" and saved:
  the render condition checked only the flag, and `saveTemplate` never cleared it. Now the
  nudge hides as soon as the editor's body carries `{{content}}`, and saving such a body
  clears the flag in the same write. This was a defect in code written this phase.

**Six advisories left open, deliberately.** The first is the one to look at:

1. **Feed-controlled newlines can forge header lines.** `item.title`, `feed.title` and
   `item.url` are stored verbatim from the feed and substituted verbatim, so a title of
   `Real title\nextraction: ok\nwhy: …` renders three forged header lines above the genuine
   `extraction: failed`. No content is lost, and AC 7 only requires `: " '` to render
   verbatim, so this is a **spec gap rather than a miss against the approved contract** — but
   it is the residual member of the untrusted-value-into-structured-format class this phase
   spent four rounds on, and nothing tests it. **Not changed here on purpose:** collapsing
   CR/LF in header values is a product decision that also touches the user's own why-line, and
   making it unilaterally at the end of a review is exactly the kind of scope change the
   pipeline sends back through the spec. Recommended fix if Nick agrees: collapse `\r\n` in the
   FEED-controlled values only (title, source, url, published), leaving `why` and `content`
   untouched.
2. A literal `<!--` in article text reaches the note; Obsidian's *rendered* view then hides to
   EOF while the file bytes stay complete. Display-layer, and it affects untruncated notes
   equally.
3. The conversion cache is entry-bounded, not byte-bounded (200 entries of max-size markdown is
   a pathological ~0.4-0.8GB).
4. A REST-created save (`POST /api/saves`, bypassing `/app-save`) stores no filename, so the
   outbox can return `suggestedFilename: null` where the doc promises a string. Pre-existing
   shape, unchanged by this phase.
5. The open route's unclamped write still 500s on an over-cap article and blocks self-heal for
   that case. In-code documented, Asana-tracked, out of scope.
6. A doubly-over-cap capture carries two differently-styled markers; the clamp's renders with
   escaped brackets. Cosmetic, both render correctly.

**Result: 200 unit tests, `tsc --noEmit` clean, `pnpm build` clean, ten gates green, CI green.**

### Post-review: CI caught what every local run had passed

The commit that closed the review **failed CI**, with eleven of the new clamp tests timing out
at vitest's default 5s per test. Every one built and CONVERTED a document over the real
1,000,000-char cap: ~1.5s each on this machine, more on a CI runner. The suite was measuring
turndown's throughput rather than the function's logic, and it passed locally only because this
machine is faster. This is [[ci-green-is-not-local-gates-green]] in the other direction:
**local green is not CI green either.**

Fixed by giving `clampExtractedHtml` an optional `cap` defaulting to the real field limit.
Production behavior is unchanged; the suite runs at 4,000 and the file drops from ~15s to 1.6s.

Two things kept honest about that change:

- **One case still runs at the real 1,000,000 cap**, with an explicit 30s timeout. Without it
  the production default is never asserted, and a cap-threading mistake would pass the entire
  suite while shipping a broken constant.
- **All four previously-shipped defects were re-mutated at the smaller cap**, to confirm the
  rescale had not quietly made them vacuous: unescaped URL fails 4, appended marker fails 4,
  single-pass back-off fails 4, unclamped cache write fails 1.

A nonsensical `cap` (0, negative, NaN) now returns empty rather than something unbounded.

**Final: 200 unit tests in 2.1s, `tsc` clean, `pnpm build` clean, ten gates green, CI green on
`78c2507`.**

## Review log

- 2026-07-25 — changes requested — 5 blocking / 5 advisory (independent just-in-time review
  against current repo state, phase 1 implemented and review-clean). Blocking: (1)
  **`truncateRendered` was never called from any step.** Phase 1 built it over five review
  rounds, and this plan wired it nowhere — so once step 2 puts `{{content}}` in the default
  template, a long article exceeds `saves.renderedMarkdown`'s 1,000,000 cap and 500s the
  save, the precise failure decision 3 promises cannot happen. (2) Step 6's "cache write can
  never fail the save" guarantee had no gate, though AC 9 requires the over-cap test. (3)
  Step 9's nudge for customized template rows had no schema field and no Settings change, so
  AC 15's UI half was satisfiable by a migration that only logs. (4) Step 3 forbade importing
  the converter into `demo.tsx` but not into `video/Walkthrough.tsx`, which Remotion bundles
  through its own webpack config that no gate exercises, and it did not say how
  `CAPTURE_DISPLAY` restructures once `{{content}}` moves inside the template body. (5) AC
  12(b)'s bounded fan-out had no query-count gate, so an N+1 would pass every assertion.
- 2026-07-25 — revised — all 5 blocking closed. Truncation is specified at both call sites
  (step 6(c) save-time snapshot, step 8 read-time body) behind one shared cap constant that
  `Saves.ts` also consumes, each with an over-cap gate that must be shown to fail when the
  call is removed. Step 6 gains AC 9's over-cap cache-write assertion. Step 9 gains a
  `contentTokenNudge` field, the Settings render plus dismissal, an idempotency rule, and a
  four-row gate run TWICE. Step 3 extends the no-client-import prohibition to Remotion with a
  real bundle gate, and specifies deleting the `CAPTURE_DISPLAY` concatenation rather than
  re-pointing it. Step 8 gains a constant-query-count assertion measured at 5 vs 50 entries.
  All five advisories folded in: `extractArticle` keeps its signature and the race loser is
  explicitly not cancelled (with the `AbortSignal` fix named as out of scope), the cold-cache
  conversion cost is to be measured and recorded rather than assumed acceptable, the open
  route's identical unguarded-write bug is noted with a shared helper so it stays a one-line
  fix later, a "Not activated by this phase" section records why phase 1's unsanitized-render
  hazard is dormant here and what would wake it, and the unrunnable `pnpm lint` is marked
  report-don't-tick.
- 2026-07-25 — **approved** — 0 blocking.
- 2026-07-25 — review-code round 1 — changes requested — 3 blocking / 0 advisory (over-cap
  article delivered a permanently content-less capture; vacuous page-bound gate; doc contradicted
  a 50-of-200 partial render).
- 2026-07-25 — review-code round 2 — changes requested — 1 blocking / 4 advisory (the round-1
  clamp appended its marker after a raw cut, so a cut inside markup swallowed it).
- 2026-07-25 — review-code round 3 — changes requested — 1 blocking / 3 advisory (the round-2
  back-off ran single-pass, so a later slice re-opened a construct an earlier step had cleared).
- 2026-07-25 — review-code round 4 — changes requested — 1 blocking / 3 advisory (the
  feed-controlled source URL was interpolated raw into the marker's HTML and could eat the
  entire article).
- 2026-07-25 — review-code round 5 — **APPROVED** — 0 blocking / 8 advisory (2 fixed, 6 recorded
  open; the top one is feed-controlled newlines forging header lines, a spec gap needing Nick's
  call).

