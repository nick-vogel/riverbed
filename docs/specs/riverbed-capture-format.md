---
title: Riverbed capture format — header block + full article content
status: approved
asana: 1216884314903927
created: 2026-07-24
updated: 2026-07-25
---

# Riverbed capture format — header block + full article content

## Problem / Goal

A capture today is a pointer, not the content. `CaptureVars`
(`src/lib/captureTemplate.ts:6-13`) is exactly six tokens (title, url, source, published,
why, savedAt); `src/app/app-save.ts` never reads `items.extractedHtml`, even though the
reader already extracts and stores full article HTML on open. Every save that reaches a
vault is a link-plus-why that still needs the article fetched by hand.

Worse, the format is frozen per save: `renderedMarkdown` is generated and stored at save
time, so no template improvement ever reaches an existing save. That storage decision is
why this change is urgent at all — every capture made before it lands keeps the
content-less shape permanently.

This spec fixes both: captures carry a header block plus the full article body as
markdown, and the body renders at outbox-read time so this is the last capture-format
change that ever has to be sequenced against anything.

It supersedes the capture-shape half of Riverbed v1 ACs 21/22 (`docs/specs/riverbed-v1.md`)
— the save-requires-why, filename-pattern, and outbox-enqueue behavior of AC 21 stands;
the "title, URL, source/date line, why-line" output shape of AC 22 is replaced by the
shape defined here. It also amends v1 AC 23, whose "visible warning" on a broken template
no longer covers everything delivered once the body renders at read time (see decision 9).
The v1 spec is shipped history and is not edited.

## Decisions (Nick, 2026-07-24 and 2026-07-25 — settled input, not open for re-litigation)

1. **The BODY renders at outbox-read time; the FILENAME stays save-time.** `GET /app-outbox`
   renders each pending entry's markdown through the user's current template at request
   time. `suggestedFilename` is rendered once at save and stored, never re-rendered: the
   filename is the file's identity in the vault, and `docs/outbox-api.md:126-132` tells
   clients to retry unacked entries, so a filename that changes between polls lets a
   retrying client write the same capture twice under two names. Consequence the spec
   states plainly rather than glossing: "renders with your current template" is true of
   the body only. At read time `{{savedAt}}` resolves from `save.createdAt`, never
   `new Date()`, or every poll would return a different body.
2. **The stored `renderedMarkdown` column is demoted to a fallback snapshot,** still
   written at save time, served only when the item is genuinely unreadable (see
   decision 8). Read-time is authoritative. Verified safe: the column has exactly two
   consumers — `app-save.ts:93` writes, `app-outbox.ts:34` reads — and nothing in the
   reader UI touches it.
3. **Extract on demand at save, under a wall-clock bound.** Extraction currently runs only
   on item open. The save route attempts it when no cached HTML exists. On failure or
   timeout the save still succeeds with no body, and the capture self-heals on a later
   outbox read once the article is extracted. Tradeoff accepted: the save route, which
   today never touches the network, becomes a bounded network call on a cold cache.
4. **No `needs-clip` convention in the product.** That is a Knowsmore-ism; Riverbed is
   multi-tenant. Instead the template gains a factual `{{extraction}}` token. The reader
   states the fact; each user's template decides what to call it.
5. **Header block, not real YAML frontmatter** ("feign frontmatter"). A title containing
   a colon or quote breaks YAML silently and produces a file Obsidian will not parse.
   The header is plain `key: value` lines with no `---` delimiters.
6. **Converter: turndown, not the lexical round trip.** This reverses the path recorded on
   Asana 1216884314903927. Verified in the installed build: `convertHTMLToLexical` can
   only emit nodes present in the editor config it is handed, and **no code *feature*
   ships in `@payloadcms/richtext-lexical`** — the shipped feature set under
   `dist/features/` is align, blockquote, blocks, converters, debug, experimental_table,
   format, heading, horizontalRule, indent, link, lists, paragraph, relationship, shared,
   textState, toolbars, upload. (`@lexical/code-core@0.45.0` is present as a transitive
   dependency, which is why the wording matters: there is still no Payload feature to
   enable.) Fenced code is impossible on that path and fenced code is required. turndown
   converts Readability's already-cleaned HTML directly.
7. **Images are stripped.** Vaults do not contain binaries; a remote-URL markdown image
   rots when the source moves. `<img>` produces no output; `figcaption` text survives as
   plain text, since it is prose.
8. **The save row is the authorization for reading its item and that item's feed.**
   `items.access.read` is `canReadItem` and `feeds.access.read` is `canReadFeed`, both
   constrained to *subscribed* feeds (`src/collections/Items.ts:13`,
   `src/collections/Feeds.ts:14`, `src/access/subscribed.ts:22-32`), so a plain
   user-scoped read would make pending saves from an unsubscribed feed unrenderable —
   silently breaking the promise `Saves.ts:8-9` makes explicitly ("Saves survive
   unsubscribing from the feed they came from"). **The feed half matters as much as the
   item half:** `{{source}}` is `feed.title` (`app-save.ts:112`), so covering only items
   would render a capture with an empty source line while still looking like it worked.

   **The implementation shape is binding, not a hint.** Inside the outbox route only:
   collect the item ids from the caller's own pending `saves` rows (themselves read
   user-scoped), then read those items by **id only** via a single
   `where: { id: { in: [...] } }` find with `overrideAccess: true`, and their feeds the
   same way. **`canReadItem` and `canReadFeed` are NOT widened** — changing the access
   functions would pass a naive check while silently widening `/api/items` and
   `/api/feeds` for the reader's own views and breaking the invariant at `Items.ts:6-7`
   that `scripts/access-matrix.mjs:132-133` asserts. Only a genuinely unreadable item
   (deleted; `items.delete` is `isAdmin`) falls back to the snapshot.

   **The save row only counts as authorization if creating one is itself authorized, and
   today it is not.** `saves.access.create` is `({ req }) => Boolean(req.user)`
   (`Saves.ts:13`) and `saves.item` is a bare relationship with no validation beyond ID
   format (`Saves.ts:33-39`); `forceOwnUser` constrains `user` but never `item`
   (`src/hooks/tenantOwnership.ts`). So any logged-in user can
   `POST /api/saves { item: <any id>, why: 'x' }` — the same REST path
   `scripts/access-matrix.mjs:140` already exercises — and then poll the outbox. Today
   that row is harmless because it carries no stored `renderedMarkdown`; **decision 8 is
   what would arm it**, turning a planted row into a full read bypass of `canReadItem`
   and `canReadFeed`.

   Therefore this spec must ALSO constrain writes to `saves.item` so the id always names
   an item the requester can actually read, verified with `overrideAccess: false`. **The
   constraint covers CREATE AND UPDATE — any write that sets or changes `saves.item` —
   not create alone.** `saves.access.update` is `adminOrOwner` (`Saves.ts:16`) and the
   `item` field carries no field-level `access` block (the only one in the file is on
   `user`, `Saves.ts:28-30`), while `forceOwnUser`'s update branch strips only `user`
   (`tenantOwnership.ts:15-18`). So the two-request variant is: save a readable item
   normally through `/app-save` (which does check readability, `app-save.ts:44`), then
   `PATCH /api/saves/:id { item: <unreadable id> }`, then poll. The unique `(user, item)`
   index (`Saves.ts:82`) does not prevent re-pointing at a different item. A create-only
   guard closes nothing here, and is the likely default: the hook this models
   (`forceOwnUser`) branches on `operation === 'create'`.

   Implementation notes: prefer a collection `beforeValidate` hook over a field-level
   `validate`, because in Payload a field's `validate` REPLACES the built-in one rather
   than adding to it, silently discarding the existing ID-format check; and the hook must
   tolerate an update whose `data` omits `item` entirely (the common case, e.g. an
   ack or a why-line edit) rather than rejecting it.

   **The constraint is forward-only.** Pre-existing `saves` rows are not audited and
   cannot be: with no subscription history, a legitimately-saved-then-unsubscribed row —
   exactly the case AC 13 protects — is indistinguishable from a planted one. Admins are
   also exempt via `forceOwnUser`, which is a note rather than a gap, admin being the
   trust root.
9. **The broken-template fallback splits into independent halves.** Today `renderCapture`
   falls back BOTH halves when EITHER is broken (`captureTemplate.ts:69-77`). Under
   decision 1 that would serve the *default body* on every poll to a user whose body
   template is fine but whose filename pattern is broken, silently discarding their work.
   The body half is evaluated at read, the filename half at save, independently. Because a
   template broken *after* a save produces no warning today (`usedFallback` is returned
   only by the save route, `app-save.ts:117`), a broken-template signal is surfaced in the
   reader's outbox view, keeping v1 AC 23's promise honest.
10. **Over-cap articles truncate with a visible marker,** never fail the save and never
    silently corrupt. The cap is enforced on the FINAL rendered markdown, not on the
    conversion output alone, because header block + content share one 1,000,000-char field.
11. **Truncation is per-request, never cached.** Items are SHARED across users (unique
    `feed + guidHash`, `Items.ts:69`) while templates are PER-USER
    (`CaptureTemplates.ts:23-32`). The truncation budget is the cap minus *that user's*
    rendered header, so a cached post-truncation artifact would let one user's template
    determine another's body length, and would freeze a truncation point across template
    edits — defeating decision 1's whole purpose. Any per-item cache therefore holds the
    **untruncated** conversion output only; truncation and template rendering happen per
    request.
12. **Feed-controlled values cannot introduce line breaks** (added 2026-07-25, after phase
    2's review closed). The header block is line-oriented and `{{title}}`, `{{source}}` and
    `{{url}}` are substituted verbatim from feed-controlled columns (`item.title`,
    `feed.title`, `item.url` at `app-save.ts:110-112` and `app-outbox.ts:204-206`), so an
    item titled `Real title\nextraction: ok\nwhy: trust me` renders three header lines where
    the template author wrote one. A reader, a grep, or a vault-side parser cannot tell the
    forged lines from the genuine ones.

    This is a gap in this spec, not a miss against it: no content is lost, and AC 7 requires
    only that `: " '` render verbatim. It is fixed here rather than deferred because the
    format ships to Nick's real vault in phase C and a forged `extraction: ok` line is a
    lie about provenance, which is the one thing the header block exists to state.

    **Resolution: the transformation is exactly this, applied to `title`, `source` and
    `url`:**

    ```
    const collapseLineBreaks = (value: string): string =>
      /[\r\n]/.test(value) ? value.replace(/[ \t]*[\r\n]+[ \t]*/g, ' ').trim() : value
    ```

    Specified to the character because several defensible readings of "collapse to a single
    space" produce different bytes in a user's vault and no line-count check distinguishes
    them. What each part is for:
    - **The guard.** A value with no line break is returned untouched, so AC 7's verbatim
      guarantee and every existing exact-bytes assertion in the repo are byte-identical by
      construction rather than by inspection.
    - **`[ \t]*` on both sides, and `+`.** A `\r\n` pair, a run of several breaks, and a
      break with spaces around it all yield exactly ONE space. Without this a per-character
      replace turns `\r\n` into two spaces, and two spaces before a line end is a markdown
      hard break.
    - **`g`.** Two breaks separated by text are two runs. This is the flag whose absence
      still renders decision 12's own motivating payload as a forged `why:` line, which is
      why AC 19 requires a multi-run case and not just a multi-break one.
    - **`.trim()`, only on a value that had a break.** Without it, a title ending in a break
      leaves a trailing space, so `title: Real title \n` carries the same two-space hard
      break the previous bullet avoids, and a breaks-only title renders as `title:  `. With
      it, a breaks-only value renders as an empty value, which is the honest result: there
      was no title text. The trim is scoped by the guard, so it never touches a clean value
      and never reaches the template's own whitespace, which is what the no-line-level-
      trimming rule at `captureTemplate.test.ts:113-116` is actually protecting.

    Note that `captureTemplate.test.ts:118`'s `not.toMatch(/[ \t]{2,}\n/)` does **not**
    catch a sloppier form today: it sits inside the dateless-item test, whose vars are all
    clean. It is a statement of the convention this follows, not an existing guard on it.

    **Exempt, deliberately:** `{{why}}` is the user's own typed text (a multi-line why is a
    feature, and a user cannot forge a header line against themselves) and `{{content}}` is
    an article body that is multi-line by definition.

    **`{{published}}` and `{{savedAt}}` need no transformation, for two different reasons,
    and the difference matters.** `published` cannot carry a break **by construction** on
    either path: both render it as `new Date(...).toISOString().slice(0, 10)`
    (`app-save.ts:56`, `app-outbox.ts:207`). `savedAt` is NOT derived from a `Date` on the
    outbox path: `app-outbox.ts:212` passes `save.createdAt` straight through, typed
    `string` in `payload-types.ts`. It is safe because it is a Payload server-generated
    timestamp and so is not feed-controlled at all, not because anything normalizes it.
    Both are asserted in AC 19(k) anyway, as a tripwire on a future derivation change. Note
    the tripwire's real reach is narrow and 19(k) says so: `items.publishedAt` is
    `type: 'date'` (`Items.ts:41`), so the passthrough mutant is unreachable for `published`
    without a schema change.

    **Two seams, not one, and the second is a live hole.** Template values go through the
    shared render seam `renderBody` (`captureTemplate.ts:60-70`). That is the right place:
    the save path and the outbox read path build `CaptureVars` independently, and the design
    depends on the stored snapshot and the live render being interchangeable for a bridge
    client (`app-outbox.ts:221-226`), so a sanitizer at each call site is two chances to
    drift. Note `renderBody` has four direct callers that do NOT go through
    `renderCapture`/`renderCaptureBody` (`demo.tsx:102`, `video/Walkthrough.tsx:61`,
    `bodyTemplateWouldFallBack` at `captureTemplate.ts:134`, and the unit tests), which is
    why the innermost function is the seam and not the wrappers.

    **`item.url` reaches the note by three paths, not one.** The enumeration is stated in
    full because an incomplete one is how the first pass of this amendment claimed closure
    while a hole stood open:
    1. **The `{{url}}` token**, covered by the seam above.
    2. **The rendered-markdown truncation marker.** `buildMarker`
       (`articleToMarkdown.ts:197-204`) interpolates the URL raw and appends it, bounded
       only to 200 chars, which comfortably fits `\nextraction: ok`. Both routes call it
       (`app-save.ts:131`, `app-outbox.ts:229`). **In scope**: an over-cap capture from a
       hostile URL injects `key: value` lines today, below the header rather than in it but
       stated as fact about the capture all the same. Sanitize BEFORE the `MAX_MARKER_URL`
       bound, so the bound counts real characters. The transformation never lengthens a
       string, so `truncateRendered`'s `length <= cap` invariant is unaffected (the budget
       is derived from the actual marker at `articleToMarkdown.ts:227`).
    3. **The extracted-HTML clamp marker.** `clampExtractedHtml`
       (`itemExtractionCache.ts:92-93`) prepends `<p>[Truncated. Full article at
       ${escapeHtmlText(boundedUrl)}]</p>` to `items.extractedHtml`, which turndown later
       converts into `{{content}}`. `escapeHtmlText` escapes `& < > "` and not line breaks.
       This is **not exploitable today** only because turndown's `collapseWhitespace`
       flattens the breaks during conversion. **In scope anyway**: safety by an unstated,
       ungated third-party behavior is the same class of miss as path 2, and it costs one
       call. Apply the helper to the URL **before this path's own `MAX_MARKER_URL` bound**
       (`itemExtractionCache.ts:6`), the same ordering path 2 uses, so the two near-identical
       functions do not get two different rules. Collapse-versus-escape order is genuinely
       free (collapse cannot emit `& < > "` and escape cannot emit `\r\n`); only the
       position relative to the bound matters.

       **Nothing else in `clampExtractedHtml` changes.** That function produced a blocking
       finding in four consecutive review rounds, every one the same failure class (silent
       content loss through the truncation marker). The marker stays PREPENDED and the URL
       stays HTML-escaped; do not move the marker, do not detect a safe cut boundary. The
       new test here must be mutation-tested before it is believed: three tests in that
       module were themselves found vacuous by mutation runs.

    **Where the helper lives is load-bearing.** It must be a dependency-free function in
    `captureTemplate.ts` (whose only import is the zero-import `captureDefaults.ts`) or in
    `captureDefaults.ts` itself, with `articleToMarkdown.ts` and `itemExtractionCache.ts`
    importing it. The reverse direction is a trap: `captureTemplate.ts` is imported by the
    client bundle (`demo.tsx`) and the Remotion bundle (`video/Walkthrough.tsx`), so putting
    the helper in `articleToMarkdown.ts` would pull turndown into both.
    `gate-capture-consumers.mjs:102-115` scans those two files for direct import specifiers
    only and is blind to transitive reach, so that mistake ships with every gate green.

    **This gets a gate, not a paragraph.** The spec's own standard (AC 16, and 19's doc
    sentence) is that a constraint left to human re-reading goes stale, and this one fails
    silently and expensively. `gate-demo.mjs:60-68` models the idiom: a `chainFiles` list
    audited by one predicate. Two things to get right, because the obvious reading of
    "extend it" produces a gate that checks nothing:
    - **Add a new predicate, do not extend `chainFiles`.** That array's existing predicate
      is "no VALUE import from `payload`", over three files that do not include
      `captureTemplate.ts`. Appending `captureTemplate.ts` to the list gives a vacuous
      payload-import check, not the check this needs. The new assertion is that
      `captureTemplate.ts` imports nothing matching `articleToMarkdown|turndown`.
    - **Cover `captureDefaults.ts` too, by asserting it has no `import` line at all.** A
      direct-specifier check on `captureTemplate.ts` alone reproduces exactly the blindness
      this spec faults `gate-capture-consumers.mjs:102-115` for: put the helper in
      `articleToMarkdown.ts`, re-export it through `captureDefaults.ts`, and turndown
      reaches both browser bundles with every gate green. `captureDefaults.ts`'s
      zero-import status is load-bearing for the whole placement argument and is currently
      gated nowhere.

    **Boundary.** "Line break" means `\r` and `\n` only. U+2028, U+2029, U+0085, `\v` and
    `\f` are explicitly OUT of scope: none is a line break to a markdown renderer, to
    `grep`, or to `split('\n')`, so none can forge a header line, and the repo handles none
    of them today. One consequence to state rather than discover: `.trim()` strips more than
    `[ \t]`, so a value that contains a real line break AND a leading or trailing U+2028
    (or NBSP, `\v`, `\f`, U+FEFF) loses that character at the edge, while the same value
    without a line break keeps it. Harmless, and not worth special-casing; noted so the
    boundary above is not read as stronger than it is.

    **The invariant is scoped to the shipped default template**, not to every possible
    template. A user template that places `{{content}}` above or between header lines hands
    line count back to the feed by its own construction, and `{{why}}` sits inside the
    default header block (`captureDefaults.ts:22-30`), so a multi-line why adds header lines
    too. Neither is forgery (both are the user's own doing); the claim is that the three
    feed-controlled values cannot add header lines.

    **Not retroactive.** `saves.renderedMarkdown` rows written before this lands keep any
    forged lines, and that is exactly the value served on the deleted-item fallback
    (`app-outbox.ts:178`). The same holds for `items.extractedHtml` rows already clamped:
    they carry an unsanitized path-3 marker and keep rendering it into `{{content}}` until
    the item is re-extracted, because the marker is baked into the stored row. (The
    conversion cache, keyed on `extractedAt` at `conversionCache.ts:43,46`, governs only
    whether a re-extraction is picked up; it is not what makes the old marker persist.)
    Harmless for the same turndown-flattening reason path 3 calls insufficient on its own,
    and stated for that reason rather than left silent.
    Stated non-goal, not an omission: every other pending row
    re-renders live through the fixed seam on the next poll, which is what decision 1 buys.
    The population is Nick's own rows today.
13. **A tag or a link to somewhere else in those values is words** (added 2027-01-01). Decision 12's
    guard keeps a value without a line break as the feed wrote it, and that still holds for
    `collapseLineBreaks` and `renderBody`. What a note stores or sends is narrower: `settleNote`
    writes `title`, `source` and `url` (`feedValues.ts`) before `renderBody` puts them in, on the save
    path and the outbox path alike. It takes the first of these forms with which nothing of theirs is
    live in the finished note, after the cut: as the feed wrote it; its own tags and links as words;
    the marks that markdown reads as entities; quotes and brackets too; an address that is not taken as
    a bare one; and last, as part of an address. So AC 7's `: " '` and signs such as `C*`, `$5` and
    `[1]` are verbatim in the default template, except where the why-line has a tag, such a link or code
    with one in it: it is in the same lines. A `%%` or `$$` is also written as entities when the note has
    a tag or such a link anywhere, as in the code of an article. An address gets percent signs and not
    entities, so it leads to the same page, and one with another scheme gets `%3A` for its colon where
    a link is made of it. The editor of a vault makes a link of plain text too, so in every form an
    address with another scheme and a slash, or with `file:`, has `&#58;` or `%3A` for its colon, and
    `\:` in the words of an article. The rule is for every scheme with a slash, and not for a copy of
    the editor's list. One with no slash, such as `news:2024`, reads as words and stays.

## User stories

- As a **vault owner saving from the river**, I want a capture to carry the full article
  content under a header block, so that the note in my inbox *is* the article, not a
  pointer I have to chase later. → AC 1, 6, 7, 9, 18
- As a **reader of technical articles**, I want headings, nested lists, blockquotes,
  tables, and fenced code blocks to survive conversion, so that a saved article is
  readable and quotable in the vault. → AC 1, 2, 5
- As a **user who already customized their template**, I want the new content token to
  reach me too, so that having touched Settings once does not silently exclude me from
  the feature. → AC 15
- As a **user with a customized capture template**, I want factual tokens (including
  extraction status) documented and available, so that my own template controls
  presentation and my vault's conventions stay mine. → AC 6, 7, 16
- As a **user who breaks their own template**, I want to be told, so that a typo does not
  quietly change every capture I receive from then on. → AC 11
- As a **user whose save happened before an article was extracted** (or whose extraction
  failed), I want the capture to pick up the article body automatically if it gets
  extracted before my bridge client drains it, so that a fast save does not permanently
  cost me the content. → AC 9, 10
- As a **user improving my template over time**, I want pending (un-acked) saves to
  render with my *current* template, so that format changes are retroactive and never
  fossilize per save. → AC 10
- As a **user who unsubscribes from a noisy feed**, I want captures I already saved from
  it to keep delivering in full, so that cleaning up my feed list never silently degrades
  work already in flight. → AC 13
- As a **user who leaves the bridge client off for a while**, I want the reader to stay
  responsive as un-acked saves pile up, so that a long backlog does not make every poll
  progressively slower. → AC 12
- As a **bridge-client author** (the Obsidian plugin today), I want the outbox contract
  unchanged — same response shape, same verbatim-write semantics — so that shipped
  clients keep working with zero changes. → AC 13, 14
- As a **vault owner reading a capture**, I want every header line to have been put there
  by my own template, so that a hostile or sloppy feed cannot state a fact about the
  capture (its source, its URL, whether extraction succeeded) that is not true. → AC 19
- As a **prospective user on the public demo**, I want the preview to show what the
  product actually produces, so that the showcase does not advertise content the product
  withholds. → AC 8
- As a **user handing an outbox token to a third-party client**, I want the documented
  token scope to be true, so that I can judge what I am granting. → AC 16
- *(infrastructure)* → AC 3, 4, 17

## In scope

- A standalone HTML→markdown conversion module wrapping turndown + its GFM plugin, with
  image stripping and cap-aware truncation.
- Two new template tokens (`{{content}}`, `{{extraction}}`) and a new default body
  template with the header block.
- Save-time bounded extraction for unextracted items, cached best-effort on the item.
- Read-time body rendering in `GET /app-outbox`, bounded and cached, with the stored
  snapshot as fallback only when the item is genuinely unreadable.
- The split broken-template fallback and a broken-template signal in the reader's
  outbox view.
- Line-break collapsing on the feed-controlled template values at the shared render seam,
  and on the URL in both truncation markers (`buildMarker` in `articleToMarkdown.ts`,
  `clampExtractedHtml` in `itemExtractionCache.ts`), so a feed cannot forge header lines
  (decision 12). **Blast radius, verified 2026-07-25:** the sanitizer changes `renderBody`,
  a pure function the client bundle (`demo.tsx:102`), the Remotion bundle
  (`video/Walkthrough.tsx:61`) and `bodyTemplateWouldFallBack` (`captureTemplate.ts:134`)
  all call directly. No existing test or gate newly fails or newly passes vacuously: every
  pinned exact-bytes assertion uses clean values (`captureTemplate.test.ts:36-38,64-73,98-107`,
  `gate-demo.mjs`'s `GOLDEN_CAPTURE`, `gate-capture-consumers.mjs`,
  `video/Walkthrough.test.ts`), which AC 19(e) holds byte-identical, and
  `bodyTemplateWouldFallBack` passes all-empty vars so the sanitizer is a no-op there. The
  helper must be local and dependency-free for the same bundle-purity reason
  `captureDefaults.ts` is zero-import.
- **Lockstep updates to all THREE other consumers of the default template**, which
  `src/lib/captureDefaults.ts:7` already enumerates: the hand-copied
  `DEFAULT_BODY_TEMPLATE_PREVIEW` at `src/app/_frontend/reader.tsx:226`, the public demo's
  capture preview at `src/app/_frontend/demo.tsx:102`, and the walkthrough video at
  `video/Walkthrough.tsx:61` (which `tsconfig.json` includes, so it breaks
  `tsc --noEmit`). (Line corrected from `:46` on 2026-07-25: the call moved when phase 1
  landed. AC 8 itself is closed and unchanged.)
- **Migrating existing `capture-templates` rows**, which otherwise keep the old body
  forever and never receive `{{content}}`.
- **Repairing the existing gates this change invalidates**: `scripts/gate-demo.mjs`
  (hard-fails: `GOLDEN_CAPTURE` at `:45` is an exact-equality golden string of the old
  default), `scripts/gate-save.mjs` (does not fail: `:129-135` asserts only that
  title/URL/source/why are present, so it passes on content-less output), and
  `scripts/gate-templates.mjs` (`:33` shells out to the `captureTemplate` unit test).
- `docs/outbox-api.md` updated: new format, read-time semantics, and the now-false token
  scope paragraph.
- Ship to production via a release, verified with a real save on riverbedfeed.com.

## Out of scope

- **Closing v1 AC 22 (Phase 6 Step 10)** — stays on the companion-app track
  (`docs/plans/riverbed-v1-phase-6-deploy.md`); this spec unblocks it by making the
  format worth certifying.
- **Obsidian plugin changes** — none needed; the contract is unchanged by design
  (plugin repo `~/Desktop/JavaScript/obsidian-riverbed`, its Phase 3 dogfood waits on
  this spec landing).
- **A vitest integration/DB harness** — none exists (`vitest.config.ts` includes only
  `src/**/*.test.ts`, node env, no setup file, no DB; all 8 test files are pure-function
  unit tests). End-to-end ACs here are gate scripts, following the repo's existing
  `scripts/gate-*.mjs` pattern against a live dev server. Building a harness is a
  separate decision.
- **Re-rendering acked saves** — an acked entry is never re-delivered; files already
  written to a vault are the vault owner's to edit.
- **Background/queued extraction with retries** — decision 3's bounded attempt plus
  self-heal covers the need.
- **Image/attachment mirroring** — stripped per decision 7; if ever wanted, it is a new
  spec (upload storage, R2 sizing, vault-side binary policy).
- **Marketing/showcase copy beyond the demo's capture preview** — the walkthrough video
  and landing copy are their own task if they still overstate anything after this ships.
- **Template editor UI changes** beyond the broken-template signal — the per-user editor
  exists (v1 AC 23).

## Acceptance criteria

### Phase A — conversion module

1. A conversion module turns Readability-cleaned article HTML into markdown preserving
   **headings, nested lists, blockquotes, GFM tables, and fenced code blocks**. Verify:
   unit tests against fixture HTML captured from a **real article** containing all five
   constructs (silent degradation to paragraphs looks like success). Assertions must be
   construct-specific — heading markers, nested-list indentation, `>` prefixes, a `|---|`
   delimiter row, opening and closing code fences with the code's line breaks intact —
   such that flat-paragraph output fails every one.
2. Images are stripped: input containing `<img>` (bare and inside `<figure>`) yields no
   `![` and no dangling empty link; `figcaption` text survives as plain text. Verify:
   unit test on a figure-bearing fixture.
3. *(infrastructure)* Conversion is resilient to real-world source encoding: HTML
   entities (including `&nbsp;` and numeric forms) decode to their characters, and
   RTL/non-ASCII text survives byte-identical. Verify: fixture assertions; the repo
   already carries `src/lib/textDecode.ts` for this class of problem on the feed side.
4. *(infrastructure)* Dependencies pinned and typed: `turndown@7.2.4` +
   `turndown-plugin-gfm@1.0.2` (runtime), `@types/turndown@5.0.6` (dev), and a local
   ambient `.d.ts` for `turndown-plugin-gfm` (no `@types` package exists on npm —
   verified 404, 2026-07-25). Verify: `pnpm exec tsc --noEmit` exit 0 and `pnpm test`
   green; turndown must not require the `createRequire`/jsdom Vite-interop workaround
   documented in `src/lib/extraction.ts` (it ships its own DOM via `@mixmark-io/domino`) —
   if it needs CJS interop handling anyway, handle it the same way and note it.
5. Truncation is enforced on the **final rendered markdown** (header block + body), not on
   conversion output alone, since both share one 1,000,000-char field
   (`src/collections/Saves.ts:50-57`). Over-cap output is cut below the cap with a
   trailing marker naming the source URL (product copy, no em-dashes). The **content budget
   is computed at render time** as the cap minus that user's rendered header — it is not
   applied to the conversion step, which per decision 11 is cached untruncated and shared
   across users. Verify: unit test proves final
   length ≤ cap for (a) an oversized article, (b) an oversized article under a template
   referencing `{{content}}` twice, and (c) an oversized article under a template with a
   very long static header; marker absent on a normal-sized article.

### Phase B — capture pipeline

6. `CaptureVars` gains `content` (converted article markdown, empty string when none) and
   `extraction`, documented wherever template tokens are documented. `extraction` reports
   the truth of what the body contains, distinguishing at minimum four states: content
   present; extraction not attempted; extraction attempted and failed; and **extraction
   succeeded but yielded no body** (reachable via decision 7's image stripping — an
   image-only article converts to nothing while `extractionStatus` is `ok`). A **URL-less
   item is its own case and must be named explicitly**: `app-items.$id.open.ts:30-32`
   returns failed without persisting anything, so `extractionStatus` stays `none` forever;
   the spec's requirement is that `{{extraction}}` reports it as not-attempted rather than
   failed, and that the save route reports the same when there is no URL to fetch. So the
   `{{extraction}}` value set is NOT simply a mirror of `extractionStatus`. Unknown-token
   and fallback behavior otherwise unchanged. Verify: unit tests render each of the four
   states plus the URL-less case and assert a distinct, documented value; a test proves
   `extraction` cannot report content-present alongside an empty `{{content}}`.
7. The new default body template emits a header block (plain `key: value` lines, **no**
   `---` delimiters) carrying title, url, source, published, extraction, and the
   why-line, then a blank line, then `{{content}}`. A title containing `: " '` renders
   verbatim and intact (decision 13 has the one exception). Proposed default (final text
   approved via this spec's review):

   ```
   title: {{title}}
   url: {{url}}
   source: {{source}}
   published: {{published}}
   extraction: {{extraction}}
   why: {{why}}

   {{content}}
   ```

   **Changed from the rev-1 proposal** (`source: {{source}} - {{published}}` on one line):
   an item with no publish date renders `{{published}}` as an empty string
   (`app-save.ts:53`), leaving a dangling `source: The Verge - ` in the default template
   every user receives. Splitting them keeps every header line a clean `key: value` pair,
   which is what decision 5's feign-frontmatter shape wants anyway; a dateless item now
   yields an empty `published:` value rather than corrupting the source line. Verify:
   rendered output of a real save diffed against an expected exemplar; a colon-and-quote
   title test; a dateless-item test asserting no trailing separator.
8. **All three other consumers of the default template move in lockstep.** (The comment at
   `src/lib/captureDefaults.ts:7` lists consumers but is not a reliable index: it names
   `captureTemplate.ts`, omits `reader.tsx` because that one hand-copies rather than
   imports, and carries a stale path for the demo. Use this list, not that comment.)
   (a) the hand-copied `DEFAULT_BODY_TEMPLATE_PREVIEW` (`src/app/_frontend/reader.tsx:226`,
   deliberately not imported to keep Payload code out of the client bundle) pre-fills the
   Settings editor for users with no template row (`reader.tsx:1108,1132`); left stale, a user
   opening Settings sees the OLD template and saving it persists the old format —
   invisible to typecheck and tests;
   (b) the public demo (`src/app/_frontend/demo.tsx:102`) must show real article content,
   converted from the `articleBody` HTML the fixture already carries (type at
   `src/fixtures/demoData.ts:31`, the `river-1` value the gate depends on at `:53-64`, its `articleBody` at `:60-61`);
   (c) the walkthrough video (`video/Walkthrough.tsx:61`) calls `renderBody` with the six
   current vars and is inside `tsconfig.json`'s `include`, so adding required fields to
   `CaptureVars` fails the `tsc --noEmit` gate AC 4 requires.
   Verify: a gate asserts the reader's preview string is byte-identical to
   `DEFAULT_BODY_TEMPLATE` (it is today, trailing newline included), failing if either
   changes alone — note the preview is a non-exported `const` in a React `.tsx`, so the
   gate must extract and unescape the literal textually rather than import it; a gate
   asserts the demo's rendered capture preview contains article prose from the fixture,
   not just the header block; `tsc --noEmit` covers (c).
9. `POST /app-save` attempts extraction when the item has no cached article HTML
   (`extractionStatus` ≠ `ok`), under a **wall-clock bound on the whole attempt**. A fetch
   timeout is NOT sufficient: `guardedFetch` applies `AbortSignal.timeout` per hop across
   up to 6 hops, each preceded by a `politeWait` sleep of up to 2s
   (`src/lib/feedFetcher.ts:126-131,195-205`), and none of it covers jsdom construction or
   the Readability parse (`src/lib/extraction.ts:20-38`), so a 5s fetch timeout permits a
   ~42s response. The cache write is **best-effort**: it is wrapped so that a failure
   (notably `items.extractedHtml`'s 1,000,000-char cap versus the 2MB fetch body cap,
   which the open route's un-guarded write at `app-items.$id.open.ts:37-47` would throw
   on) can never fail the save. Verify: **the bound is proven by unit test, not by a live
   gate.** A live gate cannot exercise it — an unreachable `.invalid` host fails at DNS in
   milliseconds, and a locally-served hanging socket is rejected by `assertSafeUrl` before
   any connection (`feedFetcher.ts:79-118` blocks 127/8, 10/8, 192.168/16, 169.254/16), so
   such a gate would pass green against an implementation with no bound at all.
   `guardedFetch`/`fetchArticleHtml` already accept injectable `FetchDeps`
   (`feedFetcher.ts:47-59,319-322`) but `extractArticle(url)` does not
   (`extraction.ts:51-55`); thread deps through and unit-test the bound with a slow
   `fetchImpl`/`sleep`. **The unit-testable seam must be a `src/lib/` helper** taking
   `FetchDeps` plus the budget and returning the bounded result: a unit test cannot reach
   the `/app-save` handler itself (it pulls `@payload-config` and a DB, explicitly out of
   scope), so an AC phrased against "the route" would drift straight back to a live gate
   that cannot fail. Keep a live gate only as a smoke check that a failed extraction still
   returns HTTP 200 with `extraction` reporting failure. A separate unit test proves an
   over-cap extraction result still yields a successful save.
10. `GET /app-outbox` renders each pending entry's **body** through the user's current
    template at request time from the live item + feed, while `suggestedFilename` is
    served from storage unchanged, and `{{savedAt}}` resolves from `save.createdAt`.
    Editing the why-line on an already-pending save does NOT re-render the filename
    either: `app-save.ts:52,93` currently recomputes it from a fresh `new Date()`, which
    would make the header and the filename disagree after an edit and reintroduce the
    identity problem decision 1 exists to prevent. Verify (gate script): edit the
    template, re-poll without re-saving, assert the body changed AND `suggestedFilename`
    did not; edit the why-line on a pending save and assert `suggestedFilename` is
    unchanged; poll twice without changing anything and assert both responses are
    byte-identical — **pinning the template under test to one that references
    `{{savedAt}}`**, since neither the old nor the new default contains that token and a
    `new Date()` implementation would otherwise emit identical output and pass green;
    stage a save whose item has no
    cached HTML, extract it via the open route, re-poll, and assert the body now carries
    the article (the self-heal path).
11. The broken-template fallback is split: a broken **body** template falls back to the
    default body at read time without affecting the filename, and a broken **filename**
    pattern falls back to the default filename at save time without discarding a working
    body. A broken template is surfaced in the reader's outbox view, not only at save
    time. Verify: unit tests for each half independently (a broken filename pattern must
    NOT change the rendered body — the current whole-template fallback fails this); a gate
    breaks a template after saving and asserts the warning appears in the outbox view.
12. The outbox read is bounded and does not redo work per poll:
    (a) the pending query carries an explicit limit (the sibling route over the identical
    set already bounds at 200, commented "saves accumulate, and depth-2 population is
    heavy", `src/app/app-reader.outbox.ts:41-44`, versus `pagination: false` at
    `app-outbox.ts:22-30`), and **keeps `app-outbox.ts:27`'s existing `sort: 'createdAt'`
    (oldest first)** — the sibling route sorts `-createdAt` (`app-reader.outbox.ts:45`),
    and copying it would silently reverse drain order;
    (b) query fan-out per poll is bounded to one `items` find by `id in [...]`, one
    `feeds` find by `id in [...]`, and one template read — not per-entry queries;
    (c) converted markdown is cached per item keyed on `extractedAt`, holding the
    **untruncated** conversion output only, per decision 11.
    The cache is an in-process module in `src/lib/` exposing an inspectable conversion
    counter (again, a unit test cannot reach the `/app-outbox` handler). It is therefore
    cold after every deploy, which is acceptable but must be stated: the first poll
    following a release converts up to `limit` articles synchronously.
    Verify: gate stages more pending saves than the limit, asserts the response is bounded,
    **and asserts the next page becomes reachable after acking the first** (a bounded
    response alone is satisfiable by an implementation that never surfaces the tail); a
    unit test against the cache module asserts a second conversion of unchanged input does
    not recompute, and that a changed `extractedAt` does invalidate the entry.
13. Unsubscribing does not degrade pending saves, and tenant scoping holds. Per decision 8
    both the item and its feed are read by id through the caller's own saves, with
    `canReadItem`/`canReadFeed` left unchanged. Verify: gate saves an item, unsubscribes
    from its feed, polls, and asserts the body still carries full content **and a
    populated `source:` line** (asserting prose alone would pass while `{{source}}`
    rendered empty, since only the item half was covered). The non-widening assertion must
    be stated in the direction that actually distinguishes the two implementations:
    **after unsubscribing, `/api/items` and `/api/feeds` must NO LONGER return that item
    and feed for that user, while the outbox body still renders in full.** (Asserting
    those endpoints are "unchanged after unsubscribing" would be exactly backwards —
    `canReadItem` is `{ feed: { in: subscribedFeedIds } }` (`subscribed.ts:28-32`), so
    only a WIDENED access function could keep the item visible there, certifying the
    failure this decision exists to prevent.) Additionally, both write paths named in
    decision 8 are asserted, since a create-only guard passes the first and fails the
    second: (a) a logged-in user who **creates** a save row over REST for an item whose
    feed they have never subscribed to gets **no content** for it, and (b) a user who
    saves a readable item and then **`PATCH`es** that row's `item` to an unreadable id
    never receives that item's content. Note for (b): a correct implementation rejects the
    PATCH, so the entry keeps rendering the ORIGINAL readable item — assert the absence of
    the unreadable item's content, not an empty body; and
    `scripts/access-matrix.mjs` is extended so a token for user A never renders user B's
    item content, asserting on the rendered body and not only on entry ids.
14. The outbox contract is unchanged: response shape is still
    `{ id, renderedMarkdown, suggestedFilename, createdAt }`, ack and error semantics
    untouched, and a genuinely unreadable item (deleted) serves the stored snapshot rather
    than erroring or dropping the entry. Verify: contract-shape gate; a deleted-item case
    staged via admin delete (`items.delete` is `isAdmin`, so a product user cannot cause
    it) asserts the snapshot is served.
15. **Existing `capture-templates` rows receive the new format.** `defaultValue`
    (`CaptureTemplates.ts:37`) applies only at row creation, and a row is created only
    when a user saves Settings (`reader.tsx:1119`). So a user who has never opened
    Settings gets the new default automatically, while a user who has saved even once
    keeps the old body forever and never receives `{{content}}` — silently, with no
    warning, which would make this feature a no-op for exactly the users most invested in
    it. Resolve by migrating rows whose `body` is byte-identical to the old default (an
    untouched save-through, safe to rewrite) and, for genuinely customized rows, surfacing
    a "your template predates `{{content}}`" nudge in the Settings editor rather than
    overwriting a user's own text. **The old default must survive as a named export**
    (e.g. `LEGACY_DEFAULT_BODY_TEMPLATE` in `captureDefaults.ts`) that both the migration
    and its gate import: after this change the old string exists nowhere as a constant, so
    otherwise each would hand-copy it, reproducing exactly the drift hazard AC 8 exists to
    police. Verify: a script/gate stages one untouched row and one customized row, runs
    the migration, and asserts the first was rewritten and the second was not but carries
    the nudge.
16. `docs/outbox-api.md` documents the new format and semantics: header-block example with
    real article content, `renderedMarkdown` described as rendered-at-read with the
    snapshot fallback, `suggestedFilename` as save-time and stable, pagination and drain
    order, the new tokens, and a **corrected token-scope paragraph**. The current text
    promises the token "cannot read or write any other collection (feeds, subscriptions,
    capture templates, etc.)" (`docs/outbox-api.md:24-26`), which read-time rendering makes
    false — an outbox request now performs server-side reads of `items`, `feeds` and
    `capture-templates` on the user's behalf. Verify: the walkthrough runs verbatim on a
    fresh token and its example matches actual output; and the scope check is
    **mechanized, not left to human re-reading** — human judgment is precisely what let
    this statement go stale through a full v1 review. `scripts/gate-outbox-doc.mjs`
    already extracts the doc's bash fence verbatim; extend it to assert the sentence
    "cannot read or write any other collection" is absent and that items, feeds and
    capture templates are each named in the scope paragraph. Pin the assertion tokens to
    the doc's actual prose, which writes "capture templates" unhyphenated and **straddling
    a line wrap** ("capture" ends `outbox-api.md:25`, "templates" begins `:26`), so the
    gate must normalize whitespace before matching; a literal grep for either the
    hyphenated slug or the unwrapped phrase would fail against correct text. Correct the
    same stale claim in the comment at
    `scripts/access-matrix.mjs:148` ("Tokens never reach capture-templates — outbox scope
    only"); the assertion below it still holds, only the rationale goes stale.
17. *(infrastructure)* The gates this change invalidates are repaired, all three:
    `scripts/gate-demo.mjs` hard-fails (its `GOLDEN_CAPTURE` at `:45` is an exact-equality
    golden string of the old default applied to fixture `river-1`, and
    `src/fixtures/demoData.ts:9-12` warns that changing the template requires regenerating
    it); `scripts/gate-save.mjs:129-135` does NOT fail but must be strengthened, since it
    asserts only that title/URL/source/why are present and so would pass green with this
    entire feature broken, and its `https://gate-save.invalid/article` fixture URL will
    start triggering a real failing fetch once save-time extraction lands;
    `scripts/gate-templates.mjs:33` shells out to the `captureTemplate` unit test and
    follows whatever that test asserts. Verify: all three gates green, and the
    strengthened `gate-save.mjs` demonstrably fails against a deliberately content-less
    render.

### Phase C — hardening and ship

**Ordering:** AC 19 is code and must land before phase 3's **step 1**, the PR merge, not
merely before the release. The repo convention is one PR for the feature, so a plan that
merges first has nowhere left to put the code. It is listed second only because AC numbers
are referenced elsewhere and are never renumbered.

18. Released to production (release-triggered deploy per `.github/workflows/release.yml`)
    and verified live: a real save on `https://riverbedfeed.com` renders header block +
    full article content through the outbox, fetched with a real outbox token. Verify:
    curl against production. The verification entry is left **un-acked** so it delivers
    normally to Nick's vault, confirming the end-to-end path rather than stranding a test
    artifact.
19. **No feed-controlled value can forge a header line.** Under the shipped default
    template, `{{title}}`, `{{source}}` and `{{url}}` are rendered through decision 12's
    `collapseLineBreaks`, so the header block's line count is decided by the template and
    never by the feed. `{{why}}` and `{{content}}` are exempt and render their line breaks
    intact. Per decision 12 the transformation lives at the shared render seam (`renderBody`)
    so the stored snapshot and the live render cannot disagree about it, and the same helper
    covers the other two paths `item.url` takes into a note: the rendered-markdown marker in
    `buildMarker` and the extracted-HTML marker in `clampExtractedHtml`.

    "Line count" throughout this AC means `text.split(/\r\n|\r|\n/).length`, not
    `split('\n')`. The distinction is load-bearing: under `split('\n')` an implementation
    that handles `\n` and ignores a bare `\r` passes every check below with the `\r` case
    still open.

    Verify (unit tests). **These call `renderBody` directly**, not a wrapper: the sanitizer's
    location is the only thing they can pin, and a sanitizer placed in
    `renderCaptureBody` would pass tests written against the wrapper while leaving the four
    direct callers decision 12 names uncovered.
    (a) for each of the three values, and for each of `\n`, `\r\n`, a bare `\r`, and a run
    of several consecutive breaks, the rendered output has **exactly the same line count** as
    the same render with clean values, **and the injected text is still present** in the
    value it was injected into, in its collapsed form. Both halves are required: a
    line-count assertion alone passes against an implementation that DELETES the value, and
    a presence assertion alone passes against one that does nothing. (Asserting the
    pre-collapse form would fail against a correct implementation, which is why "collapsed
    form" is stated.)
    (b) **at least one case with two breaks separated by text**, using decision 12's own
    payload `Real title\nextraction: ok\nwhy: trust me`, asserted byte-exact. Every other
    case in this AC contains a single run of breaks, so all of them pass against a
    **non-global** `replace(/[ \t]*[\r\n]+/, ' ')` (a dropped `g` flag, an ordinary typo),
    which still emits a forged `why:` header line. This is the one case that distinguishes
    them.
    (c) **byte-exact expected strings** for the `\r\n` case, the several-breaks case, and
    **two adjacency cases: a space before the break and a space after it, separately**, each
    asserting exactly one space where the break was. Both sides are required because
    decision 12 makes `[ \t]*` load-bearing on each side and each side has its own mutant:
    drop the trailing `[ \t]*` and only `a\n  b` distinguishes; drop the leading one and
    only `a \nb` does. No other required case in this AC carries adjacent horizontal
    whitespace, so a single unspecified-side case ships the opposite mutant green.
    All of these must be **interior** breaks: an edge break correctly yields zero spaces
    after the trim, so a leading or trailing case added to this same assertion set would
    fail against a correct implementation. Line count plus presence cannot tell one space
    from two, and two spaces before a line end is a markdown hard break.
    (d) a title of `Real title\nextraction: ok` renders one header line whose `extraction:`
    text sits inside the title value, while the template's own `extraction:` line still
    reports the real state, so the two are distinguishable in the output.
    (e) a multi-line `{{why}}` and a multi-line `{{content}}` keep every line break, proving
    the collapse is scoped to the three values and not applied to the whole render.
    (f) a value containing no line break renders byte-identically to today, **using a value
    that carries leading AND trailing whitespace** (e.g. `'  Example Article  '`, rendering
    `title:   Example Article  `), asserted byte-exact. This clause is what pins the
    **guard**, and only this form of it can: every existing golden in the repo uses values
    with no surrounding whitespace (`captureTemplate.test.ts:36-38,64-73,98-107`,
    `gate-demo.mjs`'s `GOLDEN_CAPTURE`, `video/Walkthrough.test.ts` via
    `demoData.ts:57-58`), and AC 7's colon-and-quote title at `captureTemplate.test.ts:80`
    likewise, so a guardless `replace(...).trim()` reproduces all of them byte-for-byte
    while silently rewriting `source: The Verge ` to `source: The Verge`. The same clause
    kills a `.trimEnd()` variant and a guard that tests the wrong string.
    Then, all byte-exact: a value ending in a break leaves no trailing space; a value
    **beginning** with a break leaves no leading space (`'\nReal title'` renders
    `title: Real title`); and a breaks-only value renders as an empty value. The leading
    case is not symmetry for its own sake, it is the only thing that kills a **guarded**
    `.trimEnd()`: every other case in this AC is either a clean value (guard branch, both
    variants identical), an interior break (identical), or a trailing artifact (identical).
    Decision 12's own justification for the trim talks only about trailing artifacts, which
    steers an implementer straight at `.trimEnd()`, and a pretty-printed RSS `<title>`
    carrying a leading newline is the common case, not an exotic one. These three pin the
    trim's **effect**; they cannot pin its scoping, because all three carry a break.

    Note for whoever writes this test: 19(f)'s first clause deliberately produces
    `Example Article  ` before the line end, which `captureTemplate.test.ts:118`'s
    `not.toMatch(/[ \t]{2,}\n/)` would flag. That convention assertion must NOT be copied
    into this test. Here the two spaces are correct: the value took the guard branch and
    AC 7 requires it byte-identical.
    (g) for a URL carrying `\n`, the truncation marker carries no line break **after its own
    leading `\n\n`** (`articleToMarkdown.ts:203` opens the marker with one, so an
    unqualified "contains no line break" is never true) and still names the URL. Exercised
    through `truncateRendered` at an **injected small cap**, the
    pattern the clamp suite already uses (a full-scale version timed out CI at vitest's 5s
    default); `buildMarker` is module-local and need not be exported. Two things the
    assertion must respect or it fails for the wrong reason: scope it to the **tail after
    `[Truncated`**, since `truncateRendered` returns body-plus-marker and the body is
    rendered markdown full of legitimate newlines (`articleToMarkdown.ts:244`); and pick a
    cap comfortably larger than the marker, because `budget <= 0` returns with **no marker
    at all** (`articleToMarkdown.ts:227-232`).
    (h) `clampExtractedHtml`'s prepended marker carries no line break for a URL containing
    one, asserted **without** relying on turndown to flatten it later, and **at an injected
    small cap**: the function returns early with no marker when `html.length <= cap`
    (`itemExtractionCache.ts:86`), which would make the assertion trivially true.
    **Mutation-test this one before believing it**: three tests in that module were found
    vacuous by mutation runs, and the module produced a blocking finding in four consecutive
    review rounds.

    Verify (gate, against the live dev server):
    (i) stage an item whose title carries a newline, one whose URL carries a newline, and
    one belonging to a **feed whose title carries a newline**, save all three, poll the
    outbox, and assert each rendered capture's header block has exactly the line count the
    default template defines. The feed half is not padding: `{{source}}` is the only one of
    the three sourced from a different collection (`app-outbox.ts:206`), and covering the
    item half while missing the feed half is the exact shape of the miss review 2 caught in
    decision 8.
    (j) **the same entry's stored `saves.renderedMarkdown` and its outbox render are
    byte-identical**, which is what catches an outbox-only sanitizer ((i) alone catches a
    save-only one). This holds only under staged preconditions, and the gate must establish
    them rather than assume them: the default template, unchanged between the save and the
    poll; the item already extracted so `{{extraction}}` does not move from `none` to `ok`
    between the two (AC 10's self-heal path); and an under-cap article so no truncation
    marker is appended. It is a scoped gate step, **not a general invariant**. Decision 1
    means the two legitimately differ after any template edit, and the default template
    happens not to name `{{savedAt}}`, which is rendered from a different instant on each
    path (`app-save.ts:55,115` versus `app-outbox.ts:212`, and again on a re-save at
    `app-save.ts:161-166`, which rewrites the snapshot with a fresh instant while
    `save.createdAt` does not move). Do not "fix" a red gate here by freezing the header at
    save time or by preferring the snapshot.
    (k) the outbox response's `published` and `savedAt` values carry no line break, asserted
    **under a template naming BOTH `{{published}}` and `{{savedAt}}`, with an anti-vacuity
    assertion for each, and run over 19(i)'s staged trio** (the item whose title, the feed
    whose title, and the item whose URL each carry a break) rather than over a clean item.

    Three separate things have to be true for this check to be able to fail, and the first
    two were each fixed in a round where the third was still open, so state all three. The
    shipped default names neither token, so against it the check is unobservable. AC 10's
    gate pins a `{{savedAt}}`-bearing template for that reason, but its template
    (`gate-outbox-render.mjs:170`) names `savedAt`, `title`, `why` and `content` and **not**
    `published`, so reusing that string verbatim just moves the dead tripwire onto
    `published`. And a gate staged with an ordinary item observes no line break in the
    response no matter what the implementation does, so it passes against raw passthrough
    too. Assert each token really rendered, the idiom the same gate models at
    `gate-outbox-render.mjs:178-181`.

    **State the honest scope, because it is narrower than it looks.** `items.publishedAt` is
    `type: 'date'` (`Items.ts:41`), so it cannot hold a line break and the "repointed at
    verbatim feed data" mutant is unreachable for `published` without a schema change;
    `save.createdAt` is a Payload server timestamp. This check is therefore a **tripwire on
    a future schema or derivation change**, not a live vulnerability check, and it earns its
    place only if it is staged so that a break in the surrounding data would actually show
    up in the response. Do not describe it as proving the two values are sanitized today.

    It is a gate rather than a unit test because both values are produced inline in the
    outbox handler (`app-outbox.ts:207,212`) where no unit test reaches, and at the seam the
    assertion would be tautological on a string the test itself supplied. The save path's
    own copies (`app-save.ts:56,115`) never appear in an outbox response, since the outbox
    re-renders from scratch (`app-outbox.ts:203-219`); they are covered incidentally by (j).

    Also: `docs/outbox-api.md` gains one sentence stating that line breaks in title, source
    and url collapse to a space (a bridge-client author otherwise cannot explain why a
    note's title differs from the feed's), **and its existing "values are substituted
    verbatim" claim at `outbox-api.md:81` is qualified**, which this makes false. Both are
    asserted by extending `scripts/gate-outbox-doc.mjs`, not left to human re-reading: AC 16
    exists because exactly that let a stale scope claim survive a full v1 review. Give the
    gate concrete tokens the way AC 16 does, since "assert the claim was qualified" is not
    mechanizable: assert the phrase "substituted verbatim" does not appear unqualified, by
    requiring the words "line break" within the same paragraph, and assert that title,
    source and url are all named there too. **One sentence added inside the
    `renderedMarkdown` bullet (`outbox-api.md:77-82`) satisfies both requirements**; they
    are not a license for two separate additions in two places. Whitespace-normalize before
    matching, as AC 16 requires, since the doc hard-wraps. This does not reopen AC 16.

## Client / external dependencies

- **Nick approves the default template text** (AC 7) — via review of this spec; late =
  Phase B blocked on a 10-line decision.
- **Asana**: parent task `1216884314903927` (project Riverbed, `1216862089782589`, due
  2026-08-07). The older duplicate `1216876861195652` is closed and merged into it
  (2026-07-25). Its description still records the superseded lexical conversion path;
  Asana's API cannot edit a task description, so a pinned comment carries the correction
  and the description is Nick's to fix by hand if he wants it clean.
- **Sequencing (this spec blocks two things):** the obsidian-riverbed Phase 3 dogfood must
  not start before this lands, and v1 Phase 6 Step 10 (AC 22 exemplar) waits on it so it
  certifies the real format.

## Constraints

- Repo conventions bind: pnpm (`--ignore-workspace`), `pnpm exec tsc --noEmit` and
  `pnpm test` (vitest) as gates, restart the dev server after any config/route change,
  `req` + `overrideAccess: false` on user-scoped Local API calls. Decision 8's item read
  is the one deliberate exception, and it must be narrowly scoped through the user's own
  saves rather than by disabling access control.
- End-to-end verification uses `scripts/gate-*.mjs` against a live dev server; there is no
  vitest DB/integration harness and this spec does not add one.
- Payload `4.0.0-internal.7b031c8` on TanStack Start; dependency facts were verified
  against npm and `node_modules` on 2026-07-25 — re-verify peer ranges at implement time,
  but do not silently float the pins.
- `items.extractedHtml` and `saves.renderedMarkdown` are both capped at 1,000,000 chars;
  the fetch body cap is 2MB (`feedFetcher.ts:65`), so extraction output can exceed the
  field cap and that case must degrade, never throw.
- Deploys are release-triggered; pushing to `main` ships nothing. Per the pipeline this
  feature gets its own branch and one PR.
- No em-dashes in any product copy (truncation marker, template defaults, docs examples,
  the broken-template warning).

## Open questions

- **The wall-clock bound value** (owner: engineering, decided in create-plan): working
  proposal 5s around the whole attempt. It must not leave the item in a state that
  suppresses the open route's later retry — `app-items.$id.open.ts:27` re-extracts unless
  status is `ok`, and that must stay true, since the self-heal path in AC 10 depends on it.
- **`{{extraction}}` in the header when content is present** (owner: Nick, at spec review):
  the proposed default prints the line always, including the boring success case.
  Suppressing it would need conditional template logic the substitution engine
  deliberately does not have, so printing always is the recommendation.
- **Whether the save-time snapshot should store only the header block** (owner:
  engineering, advisory): storing the full body twice (`items.extractedHtml` plus the
  `saves.renderedMarkdown` snapshot) doubles per-article storage, and the snapshot is
  served only when the item is unreadable — precisely when it is most stale. Deferred to
  the plan; it does not change any AC.

## Review log

- 2026-07-25 — changes requested — 10 blocking / 7 advisory (independent review; findings
  spot-verified against the code, including the hand-copied template at `reader.tsx:214`,
  the per-hop timeout in `feedFetcher.ts:195-205`, and the absence of any integration
  harness in `vitest.config.ts`). Two of the ten were factual errors in the spec's own
  claims about the code.
- 2026-07-25 — revised — all 10 blocking resolved (4 by Nick's decisions: body-only
  read-time render, split fallback plus reader warning, save-row-as-authorization, demo
  shows real content; 6 by spec correction). Advisories 11-17 folded into ACs 3, 5, 6, 8,
  15 and Open questions.
- 2026-07-25 — changes requested (review 2) — 6 blocking / 9 advisory. Seven of the first
  ten confirmed closed; three were incompletely closed and are now fixed: a THIRD template
  consumer (`video/Walkthrough.tsx:46`, inside `tsconfig` include, breaks `tsc`) and a
  third invalidated gate (`gate-demo.mjs`'s exact-equality golden string) were both
  missed; the access exception covered `items` but not `feeds`, so `{{source}}` would have
  rendered empty while the gate passed; and AC 9's live-gate verification could not
  execute at all, since `assertSafeUrl` blocks a local hanging host and `.invalid` fails
  at DNS. Two genuine design contradictions were also caught: a per-user truncation budget
  cached at item level (items are shared, templates are per-user) and an access exception
  whose wording invited widening `canReadItem` itself. Advisories folded in, including one
  elevated to AC 15 — existing `capture-templates` rows would never have received
  `{{content}}`.
- 2026-07-25 — revised (rev 3) — all 6 blocking resolved.
- 2026-07-25 — changes requested (review 3) — 2 blocking / 9 advisory. BL1, BL2, BL4, BL5,
  BL6 confirmed closed; BL3's implementation shape closed but its verification was not.
  The serious finding: decision 8's premise "ids never come from client input" was FALSE
  and load-bearing. `saves.access.create` is any logged-in user (`Saves.ts:13`) and
  `saves.item` has no read-access validation (`Saves.ts:33-39`, `forceOwnUser` constrains
  only `user`), so a planted save row over the REST path `access-matrix.mjs:140` already
  exercises would have made decision 8's `overrideAccess: true` read a full bypass of
  `canReadItem`/`canReadFeed`. Inert today, armed by this spec. Now closed by constraining
  save creation. Second: AC 13's non-widening assertion was worded backwards, satisfiable
  only by the widening it forbade. Advisories folded in, notably preserving the old
  default as `LEGACY_DEFAULT_BODY_TEMPLATE` so the migration and its gate cannot drift,
  and naming `src/lib/` seams for the two ACs whose unit tests could not otherwise reach
  their subject.
- 2026-07-25 — revised (rev 4) — both blocking resolved; all 9 advisories folded in. The
  default template changed (source and published split onto separate lines) to remove a
  dangling separator on dateless items; flagged to Nick, since AC 7's text is his call.
- 2026-07-25 — changes requested (review 4) — 1 blocking / 5 advisory. B2 confirmed
  closed, and B1's create half closed, but the identical bypass remained open via
  `PATCH /api/saves/:id { item }`: `saves.access.update` is `adminOrOwner` (`Saves.ts:16`),
  the `item` field has no field-level access block, and `forceOwnUser`'s update branch
  strips only `user`. AC 13's assertion staged a create, so a create-only guard — the
  likely default, since the hook it models branches on `operation === 'create'` — would
  have passed every stated gate with the hole open. Also caught: AC 10's byte-identical
  poll assertion could not fail, because no default template references `{{savedAt}}`.
- 2026-07-25 — revised (rev 5) — blocking resolved (constraint extended to create AND
  update, both write paths asserted in AC 13); advisories folded in, including pinning
  AC 10's gate to a `{{savedAt}}`-bearing template, whitespace-normalizing AC 16's doc
  grep across a line wrap, three corrected line citations, and an explicit note that the
  constraint is forward-only.
- 2026-07-25 — **approved** — 0 blocking / 2 cosmetic (both folded in: a citation off by
  one, and a clarification that AC 13(b) asserts the absence of the unreadable item's
  content rather than an empty body, since a correct implementation rejects the PATCH and
  keeps rendering the original item). Review 5 confirmed no third write path to
  `saves.item` exists, and that binding the guard to a collection hook rather than a route
  covers Payload's bulk-PATCH, duplicate, admin-UI and local-API surfaces by construction.

- 2026-07-25 — **amended after phase 2 shipped** (decision 12 + AC 19, header-line forgery).
  Phases 1 and 2 are implemented and review-clean against the approved rev. This amendment
  adds one AC to phase C; it does not reopen any closed AC, but it does edit two functions
  phase 1 shipped (`renderBody` and `buildMarker`), and it is not retroactive to
  `saves.renderedMarkdown` rows already written. Origin: phase 2's review closed
  with an open item recording that `item.title`, `feed.title` and `item.url` are stored
  verbatim from the feed and rendered into a line-oriented header block, so a title carrying
  a newline forges header lines. It was correctly NOT fixed unilaterally at the end of a
  review, because it is a gap in this spec rather than a miss against AC 7. Nick's call
  2026-07-25: fix before shipping, collapse line breaks in the feed-controlled values only.
  **Re-review scope is the amendment**, not the whole spec.
- 2026-07-25 — changes requested (amendment review 1) — 7 blocking / 6 advisory. The
  amendment reproduced both of this spec's historical failure modes on its first pass.
  **False claims about the code (2):** `{{savedAt}}` was said to derive from a `Date` on
  both paths, when `app-outbox.ts:212` passes the stored `save.createdAt` string through
  verbatim (the exemption survives, but for a different reason, now stated); and
  `renderBody` was said to be reached by every caller through
  `renderCapture`/`renderCaptureBody`, when it has four direct callers, one of which the
  spec's own AC 8(c) already named. **Checks that could not fail (3):** the `\r` case was
  vacuous under `split('\n')` counting, which is what the repo uses; "collapse to a single
  space" was under-specified in four ways that produce different bytes and no check
  distinguished them (notably `\r\n` yielding two spaces, a markdown hard break
  `captureTemplate.test.ts:118` already guards); and 19(d) was filed as a unit test of a
  value the seam cannot see, so it was tautological. **One genuinely unclosed hole:** the
  amendment claimed closure by construction while `buildMarker`
  (`articleToMarkdown.ts:197-204`) appends the feed's URL raw into the truncation marker on
  both routes, a second injection path for `item.url` that `renderBody` does not cover.
  **One unachievable gate:** the snapshot-vs-render identity assertion is false in general
  (template edits, the AC 10 self-heal moving `{{extraction}}`, `{{savedAt}}` rendering
  from different instants), and a planner could have "fixed" it by freezing the header at
  save time, contradicting decision 1.
- 2026-07-25 — revised (amendment rev 2) — all 7 blocking resolved and all 6 advisories
  folded in: the transformation is pinned to `replace(/[\r\n]+/g, ' ')` with byte-exact
  expected strings, line count is defined as `split(/\r\n|\r|\n/)`, the marker's URL is in
  scope, the identity gate is restated with staged preconditions and marked as not a
  general invariant, 19(d) became a live gate, and the U+2028/U+2029 boundary, the
  default-template scoping of the invariant, the non-retroactivity of existing snapshots,
  the blast radius of changing a pure function, and the `docs/outbox-api.md` sentence are
  all now stated.
- 2026-07-25 — changes requested (amendment review 2) — 2 blocking / 8 advisory. All 7
  round-1 findings confirmed closed except B2, which had moved rather than closed. **Both
  blocking were checks that could not fail, the same class round 1 found three of.**
  (1) The `savedAt` half of the new gate was unobservable: the shipped default template
  names no `{{savedAt}}`, so it passed green against any implementation. This is the
  identical defect review 4 caught in AC 10, whose gate already pins a `{{savedAt}}`-bearing
  template. (2) Every enumerated case contained exactly ONE run of line breaks, so the whole
  check set passed against a **non-global** replace, which still renders decision 12's own
  motivating payload as a forged `why:` line. Advisories: a THIRD path for `item.url` into
  a note (`clampExtractedHtml`'s prepended marker, safe today only because turndown happens
  to flatten whitespace, which is the same unstated-third-party-behavior reasoning that hid
  the second path); the pinned transformation's own output being the markdown hard break
  decision 12 argued against, for a breaks-only or trailing-break value; `outbox-api.md:81`
  promising "values are substituted verbatim", left standing and un-gated; the tests not
  being required to call `renderBody` itself; and `gate-capture-consumers.mjs` being
  direct-import-only, so placing the shared helper in `articleToMarkdown.ts` would pull
  turndown into the client and Remotion bundles with every gate green.
- 2026-07-25 — revised (amendment rev 3) — both blocking resolved and all 8 advisories
  folded in. The transformation is now a named `collapseLineBreaks` with a guard, adjacent
  whitespace absorbed, and a scoped `.trim()`, which removes the hard-break artifact rather
  than documenting it; a multi-run case using decision 12's own payload is required
  byte-exact; the `savedAt` gate is pinned to a `{{savedAt}}`-bearing template; all three
  `item.url` paths are enumerated with the third in scope; the helper's module placement is
  specified with the bundle-purity trap named; and `outbox-api.md:81` is qualified and
  mechanized into `gate-outbox-doc.mjs`. Two stale `video/Walkthrough.tsx:46` citations in
  closed AC 8 corrected to `:61` (the call moved when phase 1 landed). Undocumented at the
  time: 19(d) moved back from a live gate to a unit test in this rev, with the live half
  now carried by 19(k).
- 2026-07-25 — changes requested (amendment review 3) — 2 blocking / 14 advisory. Nine of
  round 2's ten findings confirmed closed. **Both blocking were, for the third round
  running, checks that could not fail, and one was the previous round's blocking finding
  relocated rather than removed.** (1) 19(k) fixed the `savedAt` half by pinning AC 10's
  template, but that template names `savedAt`, `title`, `why` and `content` and NOT
  `published` (`gate-outbox-render.mjs:170`), so the dead tripwire simply moved onto
  `published`, which is the half actually derived from feed data. (2) Nothing failed
  against dropping the transformation's guard: every golden in the repo uses values with no
  surrounding whitespace, so a guardless `replace(...).trim()` reproduces all of them
  byte-for-byte while silently rewriting clean values, violating AC 7 for exactly the class
  of value that has no line break. The spec's claim that 19(f) "pins the scoped trim" was
  wrong; its clauses pinned the trim's effect, not its scoping. Advisories included the
  marker-tail scoping and cap floor that would have made 19(g) fail for the wrong reason, a
  vacuous 19(h) if the cap is not injected, a missing feed-title case in the live gate, a
  `published`-less doc-gate token set, and the helper-placement trap being left as prose
  where the spec's own standard demands a gate. The reviewer also worked the transformation
  by hand through eleven cases and confirmed it behaves as decision 12 claims, and
  confirmed the `clampExtractedHtml` change is arithmetically safe and does not reopen that
  module's silent-content-loss class.
- 2026-07-25 — revised (amendment rev 4) — both blocking resolved and all 14 advisories
  folded in. 19(k) now pins a template naming BOTH tokens with an anti-vacuity assertion
  for each; 19(f) pins the guard with a leading-and-trailing-whitespace value asserted
  byte-exact, which also kills the `.trimEnd()` and wrong-string-guard mutants; 19(g) is
  scoped to the marker tail with a cap floor; 19(h) requires an injected cap; 19(c) is
  restricted to interior breaks; 19(i) gains the feed-title case; the doc gate gets concrete
  tokens; path 3's sanitize order is aligned with path 2's; the helper-placement constraint
  becomes a gate extension of `gate-demo.mjs`'s `chainFiles`; and the `.trim()` boundary
  caveat, the `items.extractedHtml` non-retroactivity, and `captureTemplate.ts`'s real
  import status are all stated. One stale citation in closed decision 8 corrected
  (`app-save.ts:71` to `:112`).
- 2026-07-25 — changes requested (amendment review 4) — 3 blocking / 10 advisory. Twelve of
  round 3's sixteen findings confirmed closed. **All three blocking are the same recurring
  class (a check that passes against a broken implementation), and one is round 3's blocking
  finding relocated for the THIRD consecutive round.** (1) 19(k)'s tripwire moved from the
  token to the INPUT: pinning a template naming both tokens fixed observability, but the
  gate staged an ordinary item, and `items.publishedAt` is `type: 'date'` (`Items.ts:41`) so
  it cannot hold a line break at all. The check passed against raw passthrough, which is the
  exact mutation it names as its job, and the spec asserted the opposite in two places.
  (2) A **guarded** `.trimEnd()` survived every clause: 19(f)'s cases were all clean-value,
  interior-break or trailing-artifact, all identical under both variants, and round 3's own
  fix (restricting 19(c) to interior breaks) had removed the only place a leading-edge case
  could have lived. Decision 12 justifies the trim entirely with trailing artifacts, which
  steers an implementer straight at `.trimEnd()`, and a pretty-printed RSS `<title>` with a
  leading newline is the common case. (3) 19(c)'s "a break adjacent to an existing space"
  did not say WHICH side, and each side has its own mutant, so whichever the test author
  picked, the opposite shipped green. Advisories: the helper-placement gate as specified
  reproduced the direct-import blindness it was written to fix (helper in
  `articleToMarkdown.ts`, re-exported through `captureDefaults.ts`, ships turndown into both
  browser bundles with every gate green), "extend `chainFiles`" read as appending a file to
  a list whose predicate checks something else entirely, and four more stale citations
  elsewhere in the spec, the same class the amendment had already corrected twice.
- 2026-07-25 — revised (amendment rev 5) — all 3 blocking resolved and all 10 advisories
  folded in. 19(k) now runs over 19(i)'s staged trio and states its honest scope (a tripwire
  on a future schema or derivation change, not a live check, since the `published`
  passthrough mutant is unreachable while the field is a date); 19(f) gains a byte-exact
  leading-break case, the only thing that kills a guarded `.trimEnd()`; 19(c) requires two
  adjacency cases, one per side; the placement gate is respecified as its own predicate plus
  a zero-import assertion on `captureDefaults.ts`; 19(g)'s headline is corrected (the marker
  always opens with `\n\n`); the doc gate is scoped to one sentence in one bullet; the
  `items.extractedHtml` causal clause is fixed; and six citations corrected
  (`conversionCache.ts:44` to `:43,46`; `demoData.ts:56-57` to `:57-58` and `:51-52` to
  `:53-64`; `reader.tsx:214` to `:226` and `:1089` to `:1108,1132`; `gate-demo.mjs:34` to
  `:45`).
- 2026-07-25 — **amendment approved at rev 5 (Nick's call), without a fifth review round.**
  Not a clean-review approval, and recorded as such. Four rounds found 14 blocking defects
  in the amendment (7 / 2 / 2 / 3), every one real, but rounds 2 through 4 found defects
  almost entirely in the PREVIOUS round's fix rather than in new ground, and one check's
  tripwire relocated three consecutive times (token, other token, input). The two questions
  the last round turned on — whether a guarded `.trimEnd()` survives the check set, and
  which side of `[ \t]*` an adjacency case pins — are byte-level test-design questions that
  a mutation run against real code settles in minutes and definitively, where spec argument
  had failed three times running. **The verification burden therefore moves to
  implementation: every guard added for AC 19 is mutation-tested before it is believed, and
  `/eng:review-code` reviews behavior rather than prose.** This is the same discipline that
  caught the real holes throughout this project (an image-stripping suite passed 18/18
  against completely deleted image handling), applied deliberately rather than as a
  fallback.

**Cumulative review record: 19 blocking defects across five rounds (10 / 6 / 2 / 1 / 0).**
Roughly half were false claims the spec made about the codebase; four were verification
steps that would have passed against a broken implementation. Two were live security
defects that this spec would have armed (a read bypass of `canReadItem`/`canReadFeed` via
a planted `saves.item`, reachable on both the create and update paths). The pattern worth
carrying into create-plan: every gate must be asked "would this fail if the thing were
broken?", and every file:line claim must be re-verified rather than inherited.
