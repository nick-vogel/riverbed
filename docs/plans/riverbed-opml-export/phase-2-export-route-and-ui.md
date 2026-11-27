---
title: OPML export — Phase 2, export route and account UI
status: approved
spec: ../../specs/riverbed-opml-export.md
phase: 2
asana: 1217000221284557
created: 2026-07-29
updated: 2026-07-30
---

# Phase 2 — Export route and account UI

Build the serializer, expose it as an authenticated `GET`, and put a download control on the
account page. Depends on phase 1: the round-trip gate uses the fixed `parseOpml` as its oracle.

**Coarser than phase 1 by design.** Its just-in-time `/eng:review-plan` pass runs immediately
before implementation and will demand detail informed by what phase 1 actually shipped.

## AC ledger

| Spec AC | This phase |
|---|---|
| 1–4 | closed by phase 1 |
| 5 — auth, owner-scoped query, admin-inclusive gate | **closes** |
| 6 — response headers | **closes** |
| 7 — OPML 2.0 document shape | **closes** |
| 8 — title resolution incl. feed-title decode | **closes** |
| 9 — completeness / `pagination: false` | **closes** |
| 10 — round trip through the real `parseOpml` | **closes** |
| 11 — determinism and ordering | **closes** |
| 12 — account page control | **closes** |

None left open. This is the final phase.

## Steps

The serializer is built and fully proven as a pure function first (steps 1-4), so the route step
adds only I/O and access control on top of tested output.

### Step 1 — The serializer's document shape

New `src/lib/opmlExport.ts`, pure and Payload-free. Signature takes already-resolved rows plus an
injected `dateCreated` (AC 11 requires the date be a parameter, or the determinism test cannot be
written):

```ts
type ExportRow = { url: string; title: string; folder?: string; htmlUrl?: string }
buildOpml(rows: ExportRow[], dateCreated: Date): string
```

Emit `<opml version="2.0">`, a `<head>` with title + `dateCreated`, folders as **paired**
`<outline text title>…</outline>`, feeds as **self-closing** `<outline type="rss" … />`, folderless
feeds at top level, and an empty account as the **paired** `<body></body>`. Escape `& < > "` and
emit `'` as `&#39;`.

**The escaper must ALSO drop XML-illegal characters, and this is part of step 1, not a follow-up.**
Escaping the five metacharacters still lets a C0 control (anything below U+0020 except tab, CR and
LF) or an unpaired surrogate through, and either one makes the document unparseable — so a single bad
character in a single feed title voids the **entire export**, not one row. Feed titles reach the
serializer via `decodeEntities`, which deliberately returns out-of-range numeric references verbatim
rather than throwing (`src/lib/textDecode.ts:31,41`), so invalid text has a real path in. Strip those
characters as part of escaping.

**Verify:** unit test on the generated XML asserting each structural rule, including the empty-account
paired-`<body>` case, **plus a title containing a C0 control and one containing a lone surrogate —
each must produce a document that still parses.** (AC 7, and AC 12's empty case.)

### Step 2 — Title AND folder resolution

Build the `ExportRow[]` from Payload docs. This is the step that turns database shapes into the
serializer's plain-string input, and it has **two** resolutions to do, not one.

**Title:** `subscriptions.title` (literal, as-is) → `decodeEntities(feeds.title)` → the feed's `url`,
treating whitespace-only as unset. `htmlUrl` present exactly when the feed has `siteUrl`. A row whose
feed failed to populate is skipped, not fatal.

The decode is the point: `feeds.title` is stored HTML-escaped, so exporting it raw emits
`Birdfy&amp;#8217;s AT&amp;amp;T` to other readers.

**Apply the whitespace-unset check AFTER decoding, not before.** `&nbsp;` decodes to a plain U+0020
here (`textDecode.ts:12` — pinned by phase 1's tests), so a title of `&nbsp;` is non-empty as stored
and empty once decoded. Checking first would export a title that renders as blank.

**Folder — this was missing from the plan and is the reason step 2 was rewritten.**
`Subscriptions.folder` is **a relationship to `folders`, not free text**
(`src/collections/Subscriptions.ts:37-39`: *"migrated from free text to a real Folders
relationship"*). The display name lives on the related doc as `Folders.name`
(`src/collections/Folders.ts:33`). So:

**Follow the repo's existing idiom rather than inventing one** — `src/lib/unreadSummary.ts:126,135`
already does exactly this extraction, truthiness first:

```ts
const folder = sub.folder && typeof sub.folder === 'object' ? sub.folder : null
ExportRow.folder = folder ? folder.name : undefined
```

(The order matters for readability, not correctness: `typeof null === 'object'` in JS, so a
`typeof`-first guard needs the truthiness check anyway.) While you are there, note
`unreadSummary.ts:131` carries the repo's own title fallback — `sub.title || feed.title || feed.url`
— which is the same chain this step specifies; the export differs only in decoding `feed.title` and
in treating whitespace-only as unset.

Null/absent → folderless (the schema comment says *"Nullable = ungrouped"*). **A folder that came back
as a bare id string must be treated as folderless AND is a bug in the query's `depth`, not a data
case** — see step 5. Do not stringify it: emitting an ObjectId hex string as a folder name is the
specific failure this instruction exists to prevent, and it would look plausible in the output.

**Verify:** unit tests for each title fallback rung, an empty-string title, a whitespace-only title,
a `&nbsp;`-only title (decodes to blank → falls through to the next rung), a dangling feed, and the
worked case — stored `Birdfy&#8217;s AT&amp;T review` must emit the attribute
`Birdfy’s AT&amp;T review`. Plus folder resolution: a populated folder yields its `name`, a null
folder yields folderless, and **a bare-id folder yields folderless rather than the id**. (AC 8.)

### Step 3 — Ordering and determinism

Sort folders with the literal comparator `(a, b) => (a < b ? -1 : a > b ? 1 : 0)` on the raw folder
name; same comparator for feeds within a group by resolved title, then `url`; all folderless feeds
after every folder.

**Verify:** two tests — (a) generate twice with the same input and injected date, compare
byte-for-byte; (b) assert emitted order against a fixed fixture containing mixed-case, accented,
**and astral (emoji)** folder names. Test (a) alone proves stability for any ordering including a
wrong one, and a fixture without an astral character cannot distinguish UTF-16 code-unit order from
code-point order — both are required. (AC 11.)

### Step 4 — Round trip through the real parser

Feed `buildOpml`'s output into the real `parseOpml` (phase 1's version) and assert the recovered
`(url, title, folder)` set equals the input. Fixtures must include values containing `& < > " '`, a
folder holding two or more feeds, a folderless feed following a folder, and a `feeds.title` carrying
`&#8217;`/`&amp;`.

**Verify:** the round-trip test is green. Then the mutation check that matters: change the feed
outline in step 1 from self-closing to paired and confirm this test FAILS — that is the defect AC 7
exists to prevent, and a fixture without two-feeds-in-a-folder would not catch it. (AC 10.)

### Step 5 — The route

New `src/app/app-feeds.export-opml.ts` following `app-feeds.import-opml.ts` (dynamic `payload` +
`@payload-config` imports inside the handler). `payload.auth({ headers })`; no user → `401` JSON.
Query `subscriptions` with `req`, `overrideAccess: false`, an explicit
`where: { user: { equals: user.id } }`, `pagination: false`, and a `depth` sufficient to populate
**both relationships this export reads — `feed` AND `folder`.**

**`depth` is a single number applied to every relationship on the doc — `feed` and `folder` populate
or fail TOGETHER.** There is no per-field population anywhere in this codebase (`grep -rn "populate:"
src` → 0 hits), so do not reason about them as independent knobs. `src/lib/unreadSummary.ts:98-107`
is the closest analogue and reads both from one `depth` value; it uses `depth: 2` specifically because
it also needs `feed.domain`, which this export does not — so **`depth: 1` is the expected value
here**. Confirm it against a real query rather than assuming.

The consequence of getting it wrong is loud, which is the good case: at `depth: 0` BOTH come back as
bare ids, step 2's skip-on-dangling drops every row, and the export is empty — caught by step 7's
non-empty assertion. The repo has a recorded instance of this exact class:
`floorsFromSubscriptions` (`src/lib/unreadSummary.ts:58-68`) reads `sub.feed` only as a populated
object, so at `depth: 0` it returns an empty map and fails OPEN.

**The quiet failure lives in step 2's resolution code, not in `depth`.** A folder-extraction bug
yields an export that is **complete but flat** — every feed present, every folder silently gone —
which passes any feed-count completeness assertion. That is why step 7 asserts folder NAMES round-trip
and why the mutation in the Verification list targets the resolution logic rather than `depth`.

The explicit `where` is not belt-and-braces: `Subscriptions.read` is `adminOrOwner`, which returns
bare `true` for an admin with no row constraint, and the first registered user is admin.

**Verify:** unit test asserting the query object passed to `find` carries both `pagination: false`
and the owner `where`. Plus `curl -i` unauthenticated → `401` with a JSON body. (AC 5 partially,
AC 9 partially.)

### Step 6 — Response headers

`Content-Type: text/x-opml; charset=utf-8` and
`Content-Disposition: attachment; filename="riverbed-subscriptions-YYYY-MM-DD.opml"`, the date being
the **UTC** date (`toISOString().slice(0, 10)`).

**Verify:** authenticated `curl -i` against the dev server shows both headers exactly. (AC 6.)

### Step 7 — The live access-control and completeness gate

New `scripts/gate-opml-export.mjs`, following `scripts/gate-opml.mjs` for **Better Auth cookie**
login (this route uses a session cookie; `access-matrix.mjs`'s `Authorization: JWT` against `/api`
is the wrong mechanism and also cannot exercise the lapsed-session case).

Cover three accounts: reader1, reader2, and an **admin who also holds subscriptions**. Assert each
export contains exactly and only its own account's feeds. Seed >10 subscriptions for one account by
inserting rows directly via `MongoClient`, and assert all are present.

**Seed the CURRENT schema, and do not copy `gate-folders.mjs` lines 117-150 literally.** That block
inserts `folder: 'LegacyFolder'` as a raw **string** (`scripts/gate-folders.mjs:134`) because it is
manufacturing *pre-migration* fixtures to prove `migrate-folders.mjs` converts them — it is the old
format on purpose. Copying it here would seed data the current schema does not use, and combined with
step 2's folder resolution it would exercise a path that never resolves a real `Folders.name`, hiding
the exact depth bug this gate exists to catch. Instead:

1. `insertOne` into `folders` with `{ user: ObjectId, name: 'SomeFolder', createdAt, updatedAt }`.
2. `insertOne` into `subscriptions` with `folder` set to **that document's `_id` as an `ObjectId`**,
   not a string.

Take the Mongo-connection and cleanup shape from `gate-folders.mjs` by all means; it is only the
`folder` field's *value* that is stale.

**Assert folder NAMES survive the round trip, not just feed counts.** A completeness check on feeds
alone passes when every folder has silently vanished, which is precisely what an unpopulated `folder`
relationship produces. At least one seeded folder must hold **two or more feeds** (the same fixture
shape phase 1 needed, for the same reason: a one-feed folder cannot reveal a stack bug).

Note the admin account is the load-bearing case: with the `where` dropped, reader1-vs-reader2 still
passes and only the admin assertion fails.

**Verify:** `node scripts/gate-opml-export.mjs` → zero `FAIL:`. Then the mutation check: remove the
`where` clause and confirm the **admin** assertion fails while the reader assertions still pass;
remove `pagination: false` and confirm the >10 assertion fails. Restore both. (AC 5, AC 9.)

### Step 8 — The account page control

Add an "Export subscriptions" section to `src/app/_frontend/account.tsx` with a `data-testid` and an
accessible name, matching the page's existing `data-testid="signed-in"` / `passkey-list` convention.

Mechanism, since AC 5 returns a JSON `401` a bare `<a download>` would happily save as a file: the
control `fetch`es the route with credentials; **`res.status === 401`** →
`window.location.href = '/login'`; `200` → blob download with the filename parsed from
`Content-Disposition`.

**The trigger condition is new to this file — do not pattern-match the existing code.** An earlier
draft cited `account.tsx:33,60` as precedent. `:33` is `if (!j?.user)`, a check of the **JSON body**
from `/api/users/me` (which returns `200` with `{ user: null }` when logged out, so no `401` is
involved), and `:60` is the unrelated post-`signOut()` redirect. Only the *destination* (`/login`) is
shared.

Copying the body-shape check here breaks on the success path, though not in the way an earlier draft
of this plan claimed: a `200` from this route is **OPML text, not JSON**, so `res.json()` throws a
`SyntaxError` and the download dies with an uncaught exception rather than silently redirecting.
Either way the rule is the same — **check `res.status` before touching the body.**

**Verify:** attended browser pass (not curl — the repo's verify-in-a-browser rule): a real download
of a real `.opml` file, an account with zero subscriptions downloading a valid empty document, and a
lapsed session redirecting to `/login` rather than saving an error body. Re-import the downloaded
file into Riverbed and confirm folders and URLs survive. (AC 12.)

## Traceability

| Spec AC | Proven by |
|---|---|
| 5 | Step 5's query-object unit test + step 7's three-account gate (admin case) and its mutation check |
| 6 | Step 6's authenticated `curl -i` |
| 7 | Step 1's shape test + step 4's self-closing mutation check |
| 8 | Step 2's fallback-rung tests, incl. the `Birdfy&#8217;s AT&amp;T` case, the `&nbsp;`-only title, and folder resolution (populated → `name`, null → folderless, bare id → folderless) |
| 9 | Step 5's `pagination: false` assertion + step 7's >10 seeded gate and its mutation check |
| 10 | Step 4's round trip against the real `parseOpml` |
| 11 | Step 3's twice-and-compare AND fixed-order astral fixture (both required) |
| 12 | Step 8's attended browser pass |

## Risks

| Risk | Fallback |
|---|---|
| The `feed` relationship does not populate at the chosen `depth`, so every row looks dangling and step 2's skip silently empties the export. | Step 5 verifies the query shape explicitly; step 7's gate asserts a non-empty export, so an empty one fails loudly rather than passing as "no subscriptions". |
| **Step 2's folder resolution silently yields folderless for every row**, so the export is COMPLETE BUT FLAT — every feed present, every folder gone. Strictly nastier than the `feed` case, because a feed-count completeness assertion passes. (Note this comes from the RESOLUTION code, not from `depth`: `depth` is uniform, so an under-populated query empties the export loudly instead.) | Step 2 treats a bare-id folder as folderless rather than stringifying the ObjectId, so the failure can never surface as a garbage folder name. Step 7 asserts folder NAMES round-trip, with at least one folder holding two or more feeds, so a flattened export fails loudly — and the Verification list mutates the resolution code to prove that assertion bites. |
| **A feed title containing an XML-illegal character** (a C0 control other than tab/CR/LF, or a lone surrogate) is escaped for `& < > "` but still emits a document no conformant parser will read — voiding the whole export, not one row. `decodeEntities` deliberately leaves out-of-range numeric references verbatim (`textDecode.ts:31,41`), so invalid text can reach the serializer. | Narrow: titles arrive via `rss-parser`, which already required valid XML to have parsed. Mitigation is cheap — strip C0 controls (except tab/CR/LF) and unpaired surrogates in the escaper, with a unit test. Treat as in-scope for step 1's escaper rather than a follow-up, since the blast radius is the entire file. |
| `pagination: false` on a very large account loads every subscription into memory. | Bounded in practice (subscriptions per user are tens, not thousands) and the alternative — silent truncation at 10 — is strictly worse. Revisit only if a real account makes it a problem. |
| The blob-download path loses the server's filename, so files land as `export-opml`. | Step 8's attended pass checks the actual saved filename, not just that a download happened. Fallback: set the filename client-side from the same UTC date rule. |
| A TanStack Start server route returning a non-JSON body needs a raw `Response`; returning a string or object would emit JSON. | Step 6's `curl -i` catches it — a JSON content-type fails the header assertion. |
| Phase 1 not merged when phase 2 is implemented, so the round-trip oracle is the old parser and step 4 passes for the wrong reason (still-encoded round-trips to itself). | Step 4's fixtures include entity-carrying values; on the old parser the recovered set does not equal the input, so it fails rather than false-passes. Branch phase 2 off phase 1. |

## Verification

Run before calling phase 2 done:

1. `pnpm test` — green, including every serializer and round-trip test
2. `pnpm typecheck` — clean
3. `curl -i` unauthenticated → `401` JSON; authenticated → `200` with both headers exact
4. `node scripts/gate-opml-export.mjs` — zero `FAIL:`
5. Mutation checks, each confirmed to fail and then restored: drop the owner `where` (admin
   assertion fails), drop `pagination: false` (>10 assertion fails), make the feed outline paired
   (round-trip fails), **and break step 2's folder resolution so it always returns folderless (the
   folder-name assertion fails while every feed-count assertion still passes)**
   - **Mutate the resolution code, NOT `depth`.** An earlier draft of this list said "drop `folder`
     from the query's `depth`", which is not an executable mutation: `depth` is one number covering
     every relationship, so dropping it un-populates `feed` too and the export goes empty instead of
     flat — failing the feed assertions and proving nothing about the folder one. Per-field
     population does not exist in this repo (`grep -rn "populate:" src` → 0 hits).
   - **After every mutation check, `git reset -- <path>` before the next commit.**
     `git checkout <commit> -- <path>` STAGES the old blob, and phase 1 shipped a commit that
     silently reverted the whole feature that way while every test stayed green — the working tree
     was correct and tests never see the index. Verify `git status` is clean after each commit.
6. Attended browser pass: normal download, empty account, lapsed session, and a re-import of the
   downloaded file preserving folders and URLs
7. `pnpm build` succeeds

## Clarifications

### Session 2026-07-30

The just-in-time review returned **3 blocking, all staleness** — the plan was written on 2026-07-29
against an older mental model of the schema, which is exactly what a JIT pass exists to catch. All
three were code-discoverable, so none needed a decision; each was verified directly against the repo
before the plan was edited, rather than taken on the reviewer's word.

**1. `Subscriptions.folder` is a relationship, not free text.** Confirmed at
`src/collections/Subscriptions.ts:37-39` (*"migrated from free text to a real Folders
relationship"*), with the display name on `Folders.name` (`src/collections/Folders.ts:33`). The plan
typed `ExportRow.folder` as a string and then had **no step that resolved it** — every step discussed
title resolution only, and step 5's `depth` note named the `feed` relationship alone. An implementer
following it literally would have emitted the folder's ObjectId hex as its name, and nothing in the
plan's tests would have caught it: steps 1-4 use synthetic rows with clean string folders. Step 2 is
rewritten to cover both resolutions, and the `depth` discussion widened.

**2. Step 7's cited seeding precedent was pre-migration data.** `scripts/gate-folders.mjs:134`
inserts `folder: 'LegacyFolder'` — a raw string — because that block manufactures *old-format*
fixtures to prove `migrate-folders.mjs` converts them. Following it would have seeded a shape the
current schema does not use and quietly bypassed the folder resolution the gate is meant to prove.
Step 7 now specifies inserting a real `folders` doc and referencing its `_id` as an `ObjectId`.

**3. The cited 401 pattern does not exist.** `account.tsx:33` is `if (!j?.user)` — a check of the
JSON **body** from `/api/users/me`, which returns `200` with `{ user: null }` when logged out. No
`401` anywhere near it. Since the new route's `401` body is a JSON error object that ALSO has no
`user` field, copying that check would have redirected to `/login` on a **successful** export. Step 8
now specifies `res.status === 401` and says plainly that only the destination is shared.

**The folder-populate failure is the nastiest of the three and drove two extra requirements.** Unlike
an unpopulated `feed` (which empties the export loudly), an unpopulated `folder` yields an export that
is complete but **flat**: every feed present, every folder gone. That passes any feed-count
completeness assertion. So step 7 must assert folder NAMES round-trip, and a fourth mutation check was
added to the Verification list to prove that assertion actually bites.

**Two advisories taken, one discarded.** Taken: apply the whitespace-unset check AFTER decoding (a
`&nbsp;` title is non-empty stored and blank decoded, per phase 1's pinned `textDecode.ts:12`
behavior); and add XML-illegal control characters to step 1's escaper rather than deferring them,
since one bad character voids the entire document rather than one row. Discarded as cosmetic: merging
steps 5 and 6.

### Round 2 — both blocking findings were defects in round 1's own fixes

Recorded because it is the clearest evidence for why the second pass exists: it found nothing wrong
with the *original* plan, and two real problems with the *repairs*.

**1. A mitigation claimed in the Risks table was never written into the step that had to do it.**
Round 1 added a Risks row saying XML-illegal characters were "in scope for step 1's escaper" — but
step 1's body still said only "escape `& < > "`", and its Verify line named no such test. An
implementer working from the steps, as they should, would not have built it. Step 1 now carries the
stripping rule and two explicit test cases.

**2. A mutation check that cannot be run.** Round 1 added *"drop `folder` from the query's `depth`
(the folder-name assertion fails while every feed-count assertion still passes)"*. **Payload's
`depth` is one number covering every relationship on the doc**, so `feed` and `folder` populate or
fail together — dropping depth empties the export and fails the feed assertions too, proving nothing
about the folder one. Per-field population does not exist in this repo (`grep -rn "populate:" src`
→ 0 hits; verified directly). The underlying risk is real but its cause was misattributed: a
complete-but-flat export comes from **step 2's resolution code**, not from `depth`. The mutation now
targets the resolution logic, and step 5's framing is corrected to say the two relationships share one
knob.

The general lesson, which is not specific to this plan: **a fix can reach the right conclusion through
wrong reasoning, and the wrong reasoning is what ships into the next phase.** Both of these read as
correct until checked against the framework's actual behavior.

**Two further advisories applied.** Step 2's folder guard now matches the repo's existing idiom at
`unreadSummary.ts:126,135` (truthiness first) instead of an invented phrasing, and cites
`unreadSummary.ts:131` as the existing title-fallback precedent. Step 8's justification is corrected:
copying the `!j?.user` body check would throw a `SyntaxError` on the success path (a `200` is OPML
text, not JSON), not silently redirect as round 1 claimed — the directive was right, the reasoning
overstated.

**Confirmed clean by the review, recorded so it is not re-litigated:** the TanStack Start raw-
`Response` pattern is real precedent (`src/app/blog.rss[.]xml.ts:90`), `adminOrOwner` does return bare
`true` for admins (`src/access/roles.ts:16-20`) so the explicit `where` is load-bearing exactly as the
plan says, `feeds.url` is the right field to export, the paired `<body></body>` choice matches phase
1's measured parser behavior, and the AC ledger leaves nothing open.

## Execution log

### 2026-07-30 — Steps 1-4 COMPLETE (the pure serializer)

`src/lib/opmlExport.ts` + `src/lib/opmlExport.test.ts`, **33 assertions, all green**, no server or
database involved.

```
$ pnpm vitest run src/lib/opmlExport.test.ts
 Test Files  1 passed (1)
      Tests  33 passed (33)
```

Covers AC 7 (document shape, including the paired empty `<body></body>` and the illegal-character
strip), AC 8 (both title and folder resolution), AC 11 (determinism and ordering) and AC 10 (round
trip through the real `parseOpml`).

**Mutation checks — every one kills tests, and the counts are from direct re-runs:**

| Mutant | Result |
|---|---|
| Feed outline paired instead of self-closing (the AC 7 mutation) | **2 failed** / 31 passed |
| `stripIllegal` removed | **5 failed** / 28 passed |
| Folder resolution always returns folderless (the "complete but flat" export) | **1 failed** / 32 passed |

Restored after each; suite back to 33/33.

**One process note worth carrying:** the first loop that ran these three reported *nothing* for the
`nostrip` mutant because a `grep` pattern missed its output line. An empty result is not a pass — each
mutant was re-run individually to get a real number. This is the same shape as phase 1's invalid
mutation check: **the dangerous outcome is a mutation step that reports nothing and reads as fine.**

**Two decisions made during implementation, both recorded rather than silent:**

1. **Ordering is `compareLiteral`, never `localeCompare`.** `localeCompare` is locale- and
   ICU-version-dependent, so identical input could order differently on two machines and the
   determinism gate would be verifying nothing. The fixture carries mixed-case, accented **and astral
   (emoji)** folder names, and the assertion pins UTF-16 code-unit order explicitly
   (`['Apple', 'banana', 'Éclair', '😀 Emoji']`).
2. **A third determinism test was added beyond the plan's two.** The plan asked for twice-and-compare
   plus a fixed-order fixture. Twice-and-compare passes for a serializer that merely echoes insertion
   order, so `generates the same output for reversed input` was added to pin that the SORT is what
   determines output rather than the caller's array order.

**Literal control characters were converted to `\uXXXX` escapes in the tests.** They survived the
first write correctly, but phase 1 lost time twice to invisible characters in source (the `nbsp`
assertion, and the `XML_ILLEGAL` class itself which was written as raw bytes). Every test now states
its code point instead of pasting it.

### 2026-07-30 — Steps 5-8 COMPLETE except AC 12's attended pass

**Steps 5-6 — the route.** `src/app/app-feeds.export-opml.ts`, a raw `Response` carrying XML
(following `blog.rss[.]xml.ts`). Unauthenticated:

```
$ curl -i http://localhost:3000/app-feeds/export-opml
HTTP/1.1 401
content-type: application/json
{"ok":false,"error":"unauthorized"}
```

The query shape lives in `buildExportQuery` so its three guarantees are unit-testable without a
server; `exportFilename` is separated for the same reason. 38 unit assertions on the serializer
module.

**Step 7 — the live gate.** `scripts/gate-opml-export.mjs`, **15 of 15 assertions**, including the
authenticated header check:

```
ok: Content-Type is text/x-opml; charset=utf-8
ok: Content-Disposition carries the UTC-dated filename
    (attachment; filename="riverbed-subscriptions-2026-07-30.opml")
ok: every subscription is exported, not just the first page (13 of 13)
ok: folder NAMES survive into the export, not folder ids and not nothing
ok: admin exports ONLY its own subscriptions, not every user's (1 rows)
ok: the importer round-tripped every exported feed url (13 of 13)
ok: fixtures cleaned up (no residue left in the dev database)
```

**All three mutation checks behave exactly as the plan predicted, and one is worth quoting:**

| Mutant | Result |
|---|---|
| Owner `where` removed | **admin export returns 122 rows instead of 1**, and BOTH reader assertions still pass. 2 failures, both on the admin account. |
| `pagination: false` removed | 10 of 13 exported. 3 failures. |
| Folder resolution always folderless | **1 failure — the folder-name assertion only.** Every feed-count assertion still passes. |

The first is the whole argument for the explicit `where`, demonstrated rather than asserted: without
it an admin's "export my subscriptions" quietly returns **every user's**. The third confirms the
complete-but-flat failure is invisible to counting, so the folder-name assertion is the only thing
standing between it and a silent regression.

**The gate cleans up after itself**, in a `finally` with a residue assertion. Fixture residue once
took this dev database past 20,000 items, at which point browser gates degraded in ways that
impersonated product defects — and `gate-opml.mjs` (which does not clean up) is already tracked as a
follow-up.

**Step 8 — the account control.** `src/app/_frontend/account.tsx` gains an
`export-subscriptions` section: fetch with credentials, `res.status === 401` → `/login`, `200` → blob
download with the filename parsed from `Content-Disposition` (falling back to the same UTC rule
client-side). A disabled/"Preparing…" state prevents a double-fire.

**Final automated state:** `pnpm test` 410 passed across 24 files, `pnpm typecheck` exit 0,
`pnpm build` succeeds, `node scripts/gate-opml-export.mjs` 15/15, `node scripts/gate-opml.mjs` 12/12.

**AC 12 IS NOT CLOSED.** Its gate is an attended browser pass and this repo's standing rule is that a
rendered page is verified in a real browser, never by `curl | grep` — a 200 lies and curl cannot see
client-rendered DOM. Four things need a human: a real download that saves with the right filename, an
empty account producing a valid document, a lapsed session redirecting to `/login` instead of saving
an error body, and re-importing the downloaded file with folders intact.

### 2026-07-30 — AC 12 CLOSED, attended

Nick ran the pass in a real browser. All four checks passed.

1. **Filename** — saved as `riverbed-subscriptions-2026-07-30.opml`, not `export-opml`. The Risks
   table's flagged likely failure does not occur: `AccountPanel.tsx:89-92` reads
   `Content-Disposition` with a same-rule client-side fallback.
2. **Empty account** — not re-tested by hand; already proven through the route by
   `gate-opml-export.mjs:196-212` (200, a PAIRED `<body></body>`, no outlines), which is the clause
   review round 1 added for exactly this reason.
3. **Lapsed session** — redirected to `/login`, no JSON error body saved as `.opml`.
4. **Round trip** — verified **against the database rather than the UI**: all 31 xmlUrls in the
   exported file present after re-import, **zero folder mismatches and zero duplicate folder names**
   (the documented pre-fix duplication risk did not materialise, consistent with phase 1's
   measurement of 0 of 1 production folders carrying an entity). The import job completed cleanly —
   it is absent from `payload-jobs` while two failed `importOpml` jobs from 07-26 persist, so
   absence is the success signal, not missing evidence.

**Not a defect:** a `[vite] (client) Unhandled rejection: Importing a module script failed` appears
in the dev log during this window. It fired at page load ~4 minutes before the import job and is the
10th such rejection spread across days on a dev server up since Jul 28 — stale chunk URLs from a
long-lived HMR graph.

**Check 1 is no longer manual.** The follow-up work below added a real click on Download OPML to
`gate-sidebar.mjs`, asserting the browser saves `riverbed-subscriptions-YYYY-MM-DD.opml`, so a
regression in the filename now fails automatically.

### 2026-07-30 — Follow-up: Account reachable from the sidebar (outside the plan's ACs)

The export control landed on `/account`, which **had no nav entry anywhere in the app** and was
reachable only by typing the URL, so the feature shipped unreachable. Fixed as a small follow-up
(Asana `1217029656860363`, no separate spec): Account became an in-reader view following the
Settings pattern, with the UI extracted into `AccountPanel` behind an `embedded` prop, mirroring
`ManageFeedsPanel`. Commits `de05ca8`, `56633f3`, `c002b6b`.

Two review rounds, pinned escalated tier (the diff carries passkey management and sign-out). Round 1
returned **1 blocking**: no gate covered the new nav path — the same bug class the change fixes.
Round 2 confirmed it resolved, re-running the mutation tests independently, and raised 2 advisories
which were actioned rather than carried. **4 mutants, all killed.**

### 2026-07-30 — Review round 1 (escalated tier): 0 blocking after fixes, all 6 findings actioned

Reviewed at the escalated tier rather than the default, because the diff changes access control.
**2 blocking / 4 advisory; all six actioned.**

**BLOCKING 1 — the gate did not cover two cases the spec assigns to it.** AC 5's first clause
(anonymous → 401 JSON) existed only as a one-off curl transcript in this log, and AC 12's
empty-account clause was never exercised *through the route* — only through the serializer's unit
test. Both are now gate assertions. The anonymous one matters more than it looks: `account.tsx`'s
lapsed-session branch keys on `res.status === 401`, so a refactor returning 500 or HTML would make the
browser save an error body as the user's `.opml` backup, and nothing would have failed.

> Writing the empty-account case exposed two bugs in my own first attempt at it: the probe ran
> *after* the admin had been given a subscription (so it was never testing an empty account), and it
> called `parseOpml`, which a `.mjs` gate cannot import from TypeScript. Both fixed; the empty
> assertion is now structural and the admin's subscription is seeded after the probe.

**BLOCKING 2 — hand-written types where the generated ones exist.** `SubscriptionForExport` declared
`feed?: unknown; folder?: unknown` and read fields through `Record<string, unknown>` lookups. That
typechecked and silently defeated the compiler: renaming `Feeds.siteUrl` would have dropped `htmlUrl`
from every export, and renaming `Feed.url` would have emptied the export entirely — both with
`pnpm typecheck` green. This is a CLAUDE.md rule and the spec's own Constraints line. Now
`Pick<Subscription, 'title' | 'feed' | 'folder'>` with a `populated<T>()` narrowing helper, so all four
field reads are compiler-checked.

> **The retype immediately proved its worth.** It broke 8 test fixtures that had been passing partial
> objects as `Feed`s. Rather than casting them away, the tests gained `mkFeed`/`mkFolder` builders
> returning real generated types — so a future rename now fails the tests as well as the module.

**Advisories, all taken:** the gate leaked 3 users, their Better Auth rows and an `opml-imports` doc
holding a full XML export on every run, while asserting "no residue left" — the assertion now counts
all five categories it cleans and the message no longer outruns what it verified; a blank folder name
is now folderless rather than an empty-labelled folder (it round-trips out but `runOpmlImport` drops
it, so exporting it promised a grouping re-import cannot honour); `user as never` removed; and the
filename assertion now accepts either adjacent UTC date so a run straddling midnight cannot fail
spuriously.

**State after the fixes:**

```
$ pnpm test         Test Files  24 passed (24)   Tests  411 passed (411)
$ pnpm typecheck    exit 0
$ node scripts/gate-opml-export.mjs    21 of 21 ok:, zero FAIL:
    ok: fixtures cleaned up: feeds, folders, subscriptions, the import doc and the accounts (0 left)
```

**Mutations re-run after the retype, since they target the code that changed:**

| Mutant | Before fixes | After fixes |
|---|---|---|
| Owner `where` removed | 2 failures (admin only) | **4 failures** — the new empty-account assertions detect the same leak independently |
| `pagination: false` removed | 3 failures | 3 failures |
| Folder resolution flattened | 1 failure | **1 failure**, still isolated to the folder-name assertion |

**What the reviewer verified clean, recorded so it is not re-derived:** the owner scoping holds end to
end (`payload.auth` re-reads the user doc per request so role is fresh; the spread into `find` cannot
drop `overrideAccess: false` or collide with `req`; for an admin the explicit `where` is the only row
filter and it is scoped to their own id); no request input reaches the query; `depth: 1` populates
only `user`, `feed` and `folder` and none of it is serialised beyond the four whitelisted strings; the
gate's cleanup runs on assertion-failure and throw paths alike; and promoting via direct Mongo
produces the same state the app would.

## Review log

- 2026-07-30 — JIT review-plan (pinned Sonnet subagent, pass 1 of 2) — **3 blocking / 3 advisory.**
  All three blocking were staleness against the current schema, independently verified against the
  repo, and fixed in the plan; two advisories applied, one discarded. No bucket-B items, so Gate A was
  not needed.
- 2026-07-30 — JIT review-plan (same agent resumed, pass 2 of 2, fact-checking pass 1's edits) —
  **2 blocking / 3 advisory, all actioned.** BOTH blocking findings were defects introduced by pass
  1's own fixes: a mitigation claimed in the Risks table but never written into the step it belonged
  to, and a mutation check that could not be executed as described. Two advisories applied (match the
  repo's folder idiom; correct an overstated failure mode), one confirmed already accurate.
  **Verdict: approved.** Cap reached at 2 of 2 passes.
- 2026-07-30 — review-code round 1 (pinned subagent, ESCALATED tier for an access-control diff) —
  **2 blocking / 4 advisory, all six actioned.** Blocking: the gate omitted AC 5's anonymous-401 and
  AC 12's empty-account clauses; and `SubscriptionForExport` used hand-written `unknown` fields where
  the generated Payload types exist, defeating the compiler on a field rename. Re-verified after the
  fixes: 411/411, typecheck clean, gate 21/21 with zero residue, all three mutations still killing.
  **AC 12 remains open — its gate is an attended browser pass, so the Asana subtask is NOT closed.**
