---
title: OPML export of subscriptions
status: approved
asana: 1217000276350741
created: 2026-07-29
updated: 2026-07-29
---

# OPML export of subscriptions

Asana: [Riverbed — spec an export feature](https://app.asana.com/1/1212911291748732/project/1216862089782589/task/1216832491309769)

## Problem / Goal

Riverbed can import a user's feeds from OPML but offers no way out, which makes the no-lock-in
posture one-directional: a user who wants to leave (or just keep an off-site backup of their
subscriptions) has nothing to take with them. This feature is the inverse of v1's OPML import — a
single download of all subscriptions, foldered exactly the way the importer reads them, so the
file re-imports cleanly into Riverbed itself or any other OPML-speaking reader.

**Specing the export surfaced a live defect in the import.** `parseOpml` performs no XML entity
decoding at all: it regex-matches attribute values and pushes the raw substring through. Every
conformant OPML file escapes `&` as `&amp;`, so a feed URL carrying a query string
(`https://example.com/rss?a=1&b=2`) is imported today as a **different, wrong URL**, and a folder
name containing `&`, `<`, `>` or `"` arrives visibly mangled. This is not a problem the export
inherits; it is an existing correctness bug that any third-party OPML import already hits. So the
parser fix is phase 1 of this spec, ahead of the export that depends on it (decided 2026-07-29
with Nick, resolving review findings B1/B2).

**The two title sources are encoded differently, and conflating them corrupts the export.**
`feeds.title` holds text exactly as the RSS feed published it, which is HTML-escaped — the reader
calls `decodeEntities` at render in roughly fourteen places, so a stored `Birdfy&#8217;s AT&amp;T`
displays as `Birdfy's AT&T`. `subscriptions.title` is a user-typed rename and is literal. An
export that XML-escapes `feeds.title` raw emits `Birdfy&amp;#8217;s AT&amp;amp;T`, which every
other reader then displays mangled. Phase 2 therefore decodes a feed-sourced title before
escaping it and leaves a user-typed one alone.

## User stories

- As a **Riverbed user importing from another reader today**, I want feed URLs and folder names
  containing `&`, `<`, `>`, `"` or `'` to import as the values they actually are, so that my
  subscriptions are not silently corrupted at the door. → AC 2, 3, 4
  *(Feed titles are deliberately not claimed: the importer never writes a title from OPML — see
  the corresponding Out of scope line.)*
- As a **Riverbed user**, I want to download all my feeds and folders as one OPML file, so that I
  can move to another reader or keep a backup without asking anyone. → AC 5, 6, 7, 8, 9, 12
- As a **Riverbed user coming back (or testing the exit door)**, I want the exported file to
  re-import preserving my **folder structure and feed URLs**, so that the export is proof of
  portability rather than a gesture at it. → AC 7, 10, 11
- As a **Riverbed user with an account**, I want only my own subscriptions in my export, so that
  the file never leaks another user's data. → AC 5
- As **Nick-as-operator**, I want the parser's structural behavior pinned by tests before anything
  depends on it, and the export deterministic, so that import and export cannot drift apart
  silently. → AC 1, 4, 11 *(infrastructure; the user-visible value is AC 10's round trip)*

## In scope

**Phase 1 — parser hardening (`src/lib/opml.ts`)**

- A test file (`src/lib/opml.test.ts`) pinning `parseOpml`'s **structural** behavior — folder-stack
  nesting, self-closing vs paired outlines, `</body>` popping, the `<opml>`/`<body>` shape guard —
  written and passing **before** the decode change, and unchanged by it. `parseOpml` has no test
  coverage today and is about to become the export's test oracle.
- Entity decoding applied to `xmlUrl` and the `title`/`text` label inside `parseOpml`, **reusing
  the existing `decodeEntities` from `src/lib/textDecode.ts`** rather than hand-rolling a second
  decoder. It already handles every form needed (named, decimal, hex), is already unit-tested in
  `textDecode.test.ts`, and is single-pass — so `&amp;lt;` correctly yields the literal text
  `&lt;` with no decode-ordering rule to get wrong.

**Phase 2 — the export**

- A `GET` server route (TanStack Start route file, same convention as `app-feeds.import-opml.ts`)
  returning the authenticated user's complete subscription set as an OPML 2.0 document.
- Folder structure: one top-level `<outline>` per folder wrapping its feeds (paired open/close);
  folderless subscriptions as top-level **self-closing** feed outlines.
- `xmlUrl` is the feed's **`url`** field — the URL as entered/discovered, the one Riverbed
  fetches — never `canonicalUrl` (an internal dedupe key, never hand-edited) and never
  `resolvedUrl` (post-redirect, recorded but never substituted).
- Titles: `subscriptions.title` (literal, used as-is) → `feeds.title` (**`decodeEntities` applied
  first**, per Problem/Goal) → the feed's `url`, treating whitespace-only as unset. `htmlUrl` from
  the feed's `siteUrl` when present.
- An "Export subscriptions" block on the account page (`_frontend/account.tsx`).
  **Acknowledged asymmetry:** OPML *import* lives in `AddFeedDialog.tsx` off the reader, not on
  the account page, so import and export will sit on different surfaces. This is Nick's decision
  of 2026-07-29 (export reads as account-level data portability), recorded so review-plan does not
  re-litigate it.
- Round-trip tests driving the export through the real `parseOpml`.

## Out of scope

- **Per-folder or selective export** — deferred; a follow-up spec if ever wanted (decided
  2026-07-29: all-subscriptions only).
- **API-token auth on the endpoint** (scripted backups) — deferred to a future spec; session-only
  for now, matching import (decided 2026-07-29).
- **Exporting anything beyond subscriptions** (saves, read state, capture templates, items) —
  belongs to the separate account/preferences design task if anywhere.
- **Any change to `runOpmlImport`, the import route, or the import UI.** Phase 1 touches
  `parseOpml`'s value handling only.
- **Restoring per-subscription renames on re-import.** `runOpmlImport` calls `addFeedForUser`
  with no title argument and afterwards writes only `{ folder }`, so `subscriptions.title` is
  never written from OPML and a re-import takes its titles from the fetched feed. The export
  still *emits* titles (other readers use them); Riverbed just does not read them back. Changing
  that is a change to the import path.
- **Repairing subscriptions already corrupted by the pre-fix parser.** No backfill, no migration.
  **Known consequence, stated rather than discovered later:** `canonicalizeFeedUrl` preserves
  query strings (only `utm_*` is dropped), so the corrupted URL and the corrected one are
  *distinct* `feeds` docs. Re-importing an old file after the fix therefore creates a second,
  working subscription alongside the dead one rather than healing it. If that turns out to matter
  it is its own task.

## Acceptance criteria

Grouped by delivery phase.

### Phase 1 — parser hardening

1. `src/lib/opml.test.ts` exists and pins `parseOpml`'s **structural** behavior: nested folders,
   self-closing vs paired outlines, `</body>` popping, and the shape guard (`<body/>` → `null`,
   `<body></body>` → `[]`). These assertions are written before the decode change and **must pass
   unchanged after it** — they are the regression net, not the thing being changed. *Check:
   `pnpm vitest run src/lib/opml.test.ts` green both before and after, with the structural
   assertions untouched in the diff.*
2. `parseOpml` decodes entities in both `xmlUrl` and the title/text label by calling
   `decodeEntities` (`src/lib/textDecode.ts`). *Check: a behavior table asserted as a unit test —*
   `&amp;` → `&`; `&lt;` → `<`; `&gt;` → `>`; `&quot;` → `"`; `&apos;` → `'`; `&#39;` → `'`;
   `&#x27;` → `'`; `&#8217;` → `’`; `&amp;lt;` → the literal text `&lt;`; `&amp;amp;` → `&amp;`;
   `&nosuchentity;` → unchanged. The `&amp;lt;` row is the one that would catch a
   naive multi-pass decoder; it holds for free because `decodeEntities` is single-pass.
3. Importing an OPML file whose feed URL carries an escaped query string
   (`xmlUrl="https://example.com/rss?a=1&amp;b=2"`) subscribes to
   `https://example.com/rss?a=1&b=2`. *Check: unit test on `parseOpml`; plus one live pass through
   `scripts/gate-opml.mjs`'s existing flow using a real reachable feed whose URL carries an `&` in
   its query string (name the feed in the gate script), reading back the created Feed's `url`.*
4. Nothing else regresses: AC 1's structural assertions still pass unmodified, an OPML file
   containing **no** entities parses byte-identically to its pre-change result, and the full suite
   and typecheck stay green. *Check: `pnpm test` + `pnpm typecheck`; a no-entity characterization
   case from AC 1.*

### Phase 2 — the export

5. `GET /app-feeds/export-opml` without a session returns `401` with a JSON body (not OPML). With
   a session, the response contains **only** that account's subscriptions. The query passes `req`,
   `overrideAccess: false`, **and an explicit `where: { user: { equals: user.id } }`** — access
   control alone is not sufficient, because `Subscriptions.read` is `adminOrOwner`, which returns
   bare `true` for an admin with no row constraint, and the first registered user (Nick, on both
   dev and prod) is admin. *Check: a live-server gate script (`scripts/gate-opml-export.mjs`)
   following `scripts/gate-opml.mjs` — which authenticates with a **Better Auth cookie session**,
   the mechanism this route actually uses; `scripts/access-matrix.mjs`'s `Authorization: JWT`
   against `/api` is the wrong exemplar here. Cover three accounts: reader1, reader2, and an
   **admin who also holds subscriptions**, asserting each export contains exactly and only its own
   account's feeds.*
6. An authenticated `GET` returns `200` with `Content-Type: text/x-opml; charset=utf-8` and
   `Content-Disposition: attachment; filename="riverbed-subscriptions-YYYY-MM-DD.opml"`, the date
   being the **UTC** date of the request (`toISOString().slice(0, 10)`). *Check: authenticated
   `curl -i` against the dev server — headers are asserted server-side here, independent of how
   AC 12's client applies them.*
7. The document is OPML 2.0: `<opml version="2.0">`, a `<head>` carrying a title and
   `dateCreated`, and a `<body>` in which each folder is a **paired**
   `<outline text="…" title="…"> … </outline>` wrapping its feeds, and each feed is a
   **self-closing** `<outline type="rss" text="…" title="…" xmlUrl="…"[ htmlUrl="…"] />`.
   Folderless feeds sit at top level. The self-closing form is load-bearing, not cosmetic:
   `parseOpml` pushes any non-self-closing outline's label onto the folder stack, so an unclosed
   feed outline makes the next feed inherit it as a folder. *Check: unit test on the generated XML.*
8. Titles resolve `subscriptions.title` (literal) → `decodeEntities(feeds.title)` → the feed's
   `url`, treating whitespace-only as unset; `htmlUrl` is present exactly when the feed has a
   `siteUrl`. A subscription whose `feed` relationship fails to populate is skipped and does not
   abort the export. *Check: unit test covering each fallback rung, an empty-string title, a
   dangling relationship, and — the case that matters — a `feeds.title` of
   `Birdfy&#8217;s AT&amp;T review` exporting as the attribute `Birdfy’s AT&amp;T review`, which
   `parseOpml` reads back as `Birdfy’s AT&T review`: the string the reader displays, not the
   stored one. (Verified 2026-07-29 by running `decodeEntities` + the escaper. Note `&#8217;`
   decodes to `’` U+2019, a right single quotation mark, **not** an ASCII apostrophe — so it needs
   no `&#39;` escaping and passes `parseOpml`'s `[^"']*` attribute regex untouched. The `&#39;`
   rule in AC 10 applies only to a literal U+0027.)*
9. The export includes **every** subscription regardless of count — the Payload query carries
   `pagination: false` (Payload's `find` otherwise silently defaults to a limit of 10). *Check: the
   AC 5 gate script seeds >10 subscriptions for one account **by writing `subscriptions` and
   `feeds` rows directly via `MongoClient`**, following `scripts/gate-folders.mjs` (lines 117-150),
   which is the repo's existing precedent for direct seeding — `gate-opml.mjs` only counts and
   deletes, it never inserts. Seeding directly rather than adding 11 real feeds over the network,
   then asserts all are present. Plus a unit test asserting the
   query object passed to `find` carries `pagination: false`. A Payload-mocked unit test alone
   cannot prove this — the mock returns whatever it is programmed to.*
10. Round trip: `parseOpml(export)` yields exactly the user's `(url, title, folder)` set, including
    values containing `&`, `<`, `>`, `"` and `'`. The serializer escapes all five, with `'`
    emitted as `&#39;` — a literal apostrophe truncates the value, because `parseOpml`'s attribute
    regex is `[^"']*`. Fixtures must include a folder holding two or more feeds, a folderless feed
    following a folder (the two cases AC 7's self-closing rule protects), and a `feeds.title`
    carrying `&#8217;`/`&amp;` per AC 8. *Check: unit/property test using the real `parseOpml` as
    the oracle. Note the oracle cannot catch AC 8's double-encoding on its own — a still-encoded
    title round-trips to itself — which is why AC 8 asserts the decoded value explicitly.*
11. Output is deterministic and ordered. Folders sort by the literal comparator
    `(a, b) => (a < b ? -1 : a > b ? 1 : 0)` on the raw folder name — UTF-16 code-unit order, which
    is what JS `<` gives and which **differs from code-point order for astral characters**; the
    same comparator orders feeds within a group by resolved title, then by `url`. All folderless
    feeds are emitted **after** every folder. The serializer takes `dateCreated` as a parameter so
    the test can inject it. *Check: one test generating twice and comparing byte-for-byte; a
    second asserting emitted order against a fixed fixture containing mixed-case, accented, **and
    astral (emoji)** folder names — the twice-and-compare test alone proves stability for any
    ordering, including a wrong one, and a fixture without an astral character cannot distinguish
    code-unit from code-point order.*
12. The account page shows an "Export subscriptions" section whose control carries an accessible
    name and a `data-testid` (matching the page's existing `data-testid="passkey-list"` /
    `data-testid="signed-in"` convention). **Mechanism, since AC 5 returns a JSON `401` that a
    bare `<a download>` would happily save as a file:** the control `fetch`es the route with
    credentials; on `401` it sets `window.location.href = '/login'` (the pattern already in
    `account.tsx`); on `200` it triggers a blob download using the filename parsed from
    `Content-Disposition`. An account with zero subscriptions downloads a valid OPML file whose
    body is the **paired** `<body></body>` — self-closed `<body/>` fails `parseOpml`'s shape guard
    (`/<body[\s>]/i`) and re-imports as *rejected* rather than as a no-op. (`<body />`, with a
    space, does pass the guard; the paired form is required anyway, so nobody later "tidies" it on
    a false premise.) *Check: attended browser pass covering a normal download and a lapsed
    session (not curl — the repo's verify-in-a-browser rule); the empty-account case also covered
    by the gate script.*

## Client / external dependencies

None — no client, no third party, no new services. The gate scripts need only
`docker compose -f docker-compose.dev.yml up -d` plus `pnpm dev`, both already the repo's standing
local setup, so nothing stalls.

## Constraints

- **Actions-minutes freeze (until reset):** implement on a feature branch off `main`, commit
  locally, do **not** push or open the PR — a push can itself trigger a billed workflow run. The
  done-state is a locally green branch; push → PR → review-code happens when minutes reset.
- **Two PRs, not one** (decided 2026-07-29, departing from the usual one-PR-per-feature rule).
  Phase 1 is not part of the feature; it is a live user-facing correctness fix the feature
  happened to surface, and bundling it behind an unshipped export would hold it hostage to the
  minutes freeze for an unknown duration. Phase 1 ships on its own the moment minutes return;
  phase 2 follows as the feature PR.
- **The serializer emits well-formed XML**, escaping all five predefined entities, plus `'` as
  `&#39;`. Where external-reader conformance and the v1 parser's narrowness conflict, conformance
  wins — phase 1 exists precisely so they no longer conflict.
- TanStack Start server-route convention as in `app-feeds.import-opml.ts` (dynamic `payload` +
  `@payload-config` imports inside the handler).
- Payload reads use generated types from `src/payload-types.ts`, `req` + `overrideAccess: false`,
  an explicit owner `where`, and `pagination: false` (24 existing uses in the repo).
- **No new decoder and no new dependency.** Phase 1 reuses `decodeEntities`; only the serializer
  is new code.
- **Payload-mocked unit tests cannot prove server behavior.** Every test in this repo mocks Payload
  wholesale; anything asserting what the database or access layer actually did needs a live-server
  gate script. AC 5 and AC 9 depend on this distinction.
- `vitest.config.ts` includes `['src/**/*.test.ts', 'video/**/*.test.ts']` (`environment: 'node'`),
  so no `.tsx` component test is possible without a config change — which is why AC 12 is an
  attended browser pass.
- pnpm; existing suite, typecheck, and lint stay green.

## Open questions

None. Round 1's six blocking findings and round 2's seven are all resolved in the text above.

## Review log

- 2026-07-29 — changes requested — 6 blocking / 7 advisory (independent review; findings
  verified by executing `parseOpml` against candidate export documents)
- 2026-07-29 — revised — all 6 resolved (B1/B2 by adding phase 1, the parser fix, per Nick's
  decision); all 7 advisory folded in
- 2026-07-29 — changes requested — 7 blocking / 9 advisory (re-review; confirmed all of round 1
  resolved, then found: feed titles are stored HTML-encoded so the export would double-escape them
  while AC 10's round trip passed anyway; a tested `decodeEntities` already exists in the repo;
  AC 1/2/4 contradicted each other; story↔AC citations broke in the renumber; the importer never
  restores titles; `401` vs redirect were incompatible; "code-point" order was ambiguous and its
  fixture could not distinguish the readings)
- 2026-07-29 — revised — all 7 resolved (decoder reused rather than hand-rolled; feed-title decode
  written into AC 8 with an explicit assertion, since the round-trip oracle is blind to it; AC 1
  scoped to structural behavior only; story citations rebuilt and each AC traced; title-restoration
  and corrupted-row consequences moved to Out of scope; download mechanism specified; comparator
  written literally with an astral fixture). All 9 advisory folded in. **Review closed here by
  design** — round 2's genuinely new findings were code discoveries, not defects in round 1's
  fixes, but continuing to a fourth round hits the known diminishing-returns point; remaining risk
  is carried by the gates above, which are written to fail when the behavior is wrong.
- 2026-07-29 — **approved** — 1 blocking / 0 advisory, fixed on the spot (final scoped verification
  pass: story↔AC mapping complete with no orphans or dangling citations; every executable claim
  re-verified against the real `parseOpml`/`decodeEntities` — the AC 2 table, AC 8's worked
  example, AC 11's UTF-16-vs-code-point divergence, AC 12's three `<body>` forms, AC 10's
  apostrophe truncation, `adminOrOwner`, `canonicalizeFeedUrl`, the vitest include, and the
  `pagination: false` count; the one false claim was AC 9 citing `gate-opml.mjs` as the
  direct-seeding precedent when the real one is `gate-folders.mjs`, now corrected).
