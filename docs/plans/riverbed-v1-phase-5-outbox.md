---
title: Riverbed v1 — Phase 5: Save-with-why and the outbox
status: approved
spec: ../specs/riverbed-v1.md
phase: 5
asana: 1216662379626339
created: 2026-07-17
updated: 2026-07-17
---

# Phase 5 — Save-with-why and the outbox

The reason the app exists: save requires a why-line, renders through the user's
template (body + filename patterns), lands in the outbox; token-authenticated bridge
clients drain it against a documented contract. Passing AC 24 + 25 is the explicit
start flag for the Obsidian plugin project (separate repo).

**Kickoff dependency (Nick), attached to the step that needs it:** approve the
template variable set (spec open question — this phase's binding token grammar below
is the proposed resolution) and supply one current vault link-capture as the AC 22
exemplar, both before Step 1's gate. Slip consequence: Step 1's exemplar-diff gate
cannot run without the real capture; Steps 2–5 do not depend on the exemplar and can
still land against the already-shipped `DEFAULT_BODY_TEMPLATE`/`DEFAULT_FILENAME_PATTERN`
defaults in `src/collections/CaptureTemplates.ts` in the meantime, so a slip here stalls
only Step 1's final gate, not the phase.

## Access + reuse boundaries (binding)

**This phase builds on schema that already exists (Phase 1) — no new collections for
saves or templates.** `src/collections/Saves.ts` (`user`, `item`, `why`, `renderedMarkdown`,
`suggestedFilename`, `ackedAt`) and `src/collections/CaptureTemplates.ts` (`user` unique,
`body` defaulting to `DEFAULT_BODY_TEMPLATE`, `filenamePattern` defaulting to
`DEFAULT_FILENAME_PATTERN`) were scaffolded in Phase 1's six-collection pass and already
carry `forceOwnUser` + `adminOrOwner`, the same tenancy pattern as `item-states`/
`subscriptions`. Phase 5 is: (1) a schema tweak (explicit `maxLength` on two fields,
below), (2) the token-rendering engine that fills `body`/`filenamePattern` in, (3) the
save write path, (4) a new `api-tokens` collection + outbox auth, (5) the contract doc.
Nothing here is net-new collection design.

**`maxLength` — set explicitly, per the `items.extractedHtml` precedent.**
`Saves.why` and `Saves.renderedMarkdown` currently have no `maxLength`, which means
Payload's global `config.defaultMaxTextLength` (~40k chars) silently truncates either
field once exceeded — the exact trap already hit and fixed on `items.extractedHtml`
(Phase 4, 1MB cap) via `docs/payload-v4-feedback.md`'s CJS/textarea gotcha list.
`renderedMarkdown` is machine-rendered from an arbitrary user template plus item
content and can plausibly exceed 40k once a customized template (AC 23) folds in a
long summary or extracted body. Step 1 sets `why: { maxLength: 10_000 }` (generous for
typed text, still bounded) and `renderedMarkdown: { maxLength: 1_000_000 }` (matching
`extractedHtml`'s cap — same order of magnitude of content can end up in it).

**Filename-pattern grammar is a distinct date-format token set, not the body's `{{}}`
mustache substitution.** Step 1's body template uses `{{title}}`, `{{url}}`,
`{{source}}`, `{{published}}`, `{{why}}`, `{{savedAt}}` (data substitution only, no
expression evaluation — the injection-risk fallback below). The shipped
`DEFAULT_FILENAME_PATTERN` (`YYYY-MM-DD_HH-MM-SS-capture.md`) is NOT a `{{}}` string —
it is a positional date-format string, and as shipped its casing is ambiguous (`MM`
appears twice, once for month and once meant as minutes). Step 1 corrects the constant
to `YYYY-MM-DD_HH-mm-ss-capture.md` (uppercase `MM` = month, lowercase `mm`/`ss` =
minute/second — the same casing convention day.js/moment use, chosen for
recognizability even though neither library is a new dependency here) and implements a
small hand-rolled formatter for exactly these six tokens (`YYYY`, `MM`, `DD`, `HH`,
`mm`, `ss`) against `savedAt` — no new npm dependency, which also sidesteps this repo's
confirmed CJS-in-server-route crash class (`docs/payload-v4-feedback.md` item 10) for
zero added risk. `{{savedAt}}` is available to the filename grammar as its underlying
timestamp source but is deliberately NOT in the shipped body default — the vault
convention has no timestamp line in the body text itself (title/URL/source-date/why
only), so Step 1 leaves `DEFAULT_BODY_TEMPLATE` as-is and documents `{{savedAt}}` as
body-available-but-unused-by-default, so a future edit doesn't "fix" the default into
breaking the AC 22 exemplar diff.

**Save write path — one shared item-states action, a second write for the outbox
entry, explicit order and failure story.** A save is a genuinely separate database
write from the item-states upsert (two different collections; "in the same upsert" in
earlier framing overstated what's literally possible — Mongo here is a standalone
instance, not a replica set, so there is no multi-document transaction available
either). The mechanism: `src/app/app-items.mark.ts`'s inline find-or-create-with-race-
recovery logic is extracted into an exported `applyItemStateAction(payload, req, user,
itemId, action)` helper in the same file; `PATCH_BY_ACTION` gains a `save` entry
(`{ readAt: new Date().toISOString(), pinned: false }`, identical shape to `read`). The
save route (`POST /app-save`, Step 2) calls `applyItemStateAction(..., 'save')`
directly as a function call — not a second HTTP round-trip — then creates the `Saves`
doc. Write order: item-states first (already race-safe via the existing unique-index
find-or-create-and-retry pattern), `Saves` second. If the `Saves` write fails after
item-states succeeded, the route returns a 500; the item is left read with no outbox
entry (a low-risk, self-healing-on-retry window — same acceptance shape as Phase 4's
two-write manual-refresh boundary), and a client retry is safe because of the
idempotency guard below, which turns a retry into an update rather than a duplicate.
`POST /app-items/mark`'s own `PATCH_BY_ACTION` table does NOT gain `save` as a
directly-callable HTTP action (calling `/app-items/mark` with `action: 'save'` would
set `readAt`/clear `pinned` without ever creating a `Saves` doc, silently faking a
save) — `save` is reachable only through `POST /app-save`, which is the only route
that imports and calls the shared `applyItemStateAction` helper for that action.

**Save idempotency — `Saves` gets the same unique-index guard `item-states` already
has.** `ItemStates` has `indexes: [{ fields: ['user', 'item'], unique: true }]`
specifically to make its find-or-create safe under double-submit; `Saves` currently has
no such index. Step 2 adds `indexes: [{ fields: ['user', 'item'], unique: true }]` to
`Saves` and treats a second save on an already-saved item as an **update**, not a
reject or a silent no-op: re-render the markdown with the new `why` and current
template, overwrite `renderedMarkdown`/`suggestedFilename`/`why`, leave `ackedAt`
untouched (an already-acked entry is not resurrected into "pending" by an edit — that
would re-deliver an outbox entry a bridge client already drained). This is the same
catch-unique-violation-then-re-find-and-update shape already used for OPML/feed
find-or-create and for `item-states` itself, applied to one more collection, not a new
pattern. A save on an item the user later edits (types a longer why-line before
confirming) also goes through this same path — no separate "edit a pending save" UI is
needed for v1; re-saving IS editing.

**API tokens — new `api-tokens` collection, `node:crypto` hashing (no new
dependency), scope enforced by auth SCHEME not by a runtime check.** Step 3 adds:

```
api-tokens
  user        relationship → users, required, index
  tokenHash   text, required, unique, index — sha256(raw token), hex
  label       text — user-supplied name shown in the revoke UI
  createdAt   (timestamps: true)
  revokedAt   date | null
```

Access: `create`/`read`/`delete` `adminOrOwner` (no `update` — a token is
created/revoked, never edited), `forceOwnUser`. Raw token: `crypto.randomBytes(32)
.toString('hex')` (Node's built-in `crypto`, already imported in `src/lib/auth.ts` via
`randomBytes` — no new npm package, sidestepping the CJS-in-server-route class again),
shown to the user exactly once at creation time (the create response, never persisted
or re-displayable — same UX convention as GitHub/Stripe API keys). Stored: `sha256`
hex digest only, via `crypto.createHash('sha256').update(rawToken).digest('hex')`.
Verification on each outbox request: hash the presented token, `payload.find` on
`api-tokens` where `tokenHash` equals the hash AND `revokedAt` does not exist, limit 1,
`overrideAccess: true` (this lookup runs before any user context exists — there is no
session to scope it to yet). A hash match with no live row (revoked or never existed)
is a 401.

**Auth scheme — `Authorization: Token <token>`, deliberately NOT `Bearer`.** Verified
against Payload's own `extractJWT` (`node_modules/payload/dist/auth/extractJWT.js`):
its built-in extraction methods only match an `Authorization` header starting with the
literal prefix `"JWT "` or `"Bearer "` (RFC6750), tried in the order set by
`payload.config.auth.jwtOrder` — which **defaults to `['JWT', 'Bearer', 'cookie']`**
(`node_modules/payload/dist/config/defaults.js`) and is not overridden in
`src/payload.config.ts`. So a `Bearer`-prefixed outbox token would NOT be silently
ignored by every other route the way an earlier draft of this boundary assumed —
Payload's own session-auth strategy would actively attempt to verify it as a JWT, fail
(a `crypto.randomBytes` hex string isn't a valid JWS), get caught, and fall through to
`user: null`, which happens to still deny access today but is a fragile path: it
depends on `admin.autoLogin` staying unconfigured (a real Payload option this repo
doesn't use — if it were ever added for local-dev convenience, a failed `Bearer`
extraction falls through to `autoLogin()` instead of `user: null`, silently
authenticating as the configured account instead of 401ing). Using `Token` instead
sidesteps this entirely: `extractJWT` checks only for `"JWT "`/`"Bearer "` prefixes, so
an `Authorization: Token <token>` header matches NEITHER extraction method and Payload
never attempts to parse or verify it as a JWT at all — `req.user` stays unset via
Payload's own auth with zero fallthrough risk, on every route except the outbox routes
that explicitly parse the `Token` scheme themselves. Only the outbox routes (Step 4:
`GET /app-outbox`, `POST /app-outbox/:id/ack`) read `Authorization: Token <token>` and
look it up in `api-tokens`; every other route and every Payload collection REST
endpoint (`/api/subscriptions`, `/api/feeds`, etc.) never even attempts to interpret it
— AC 24's "same token against a non-outbox endpoint returns 401/403" is a property of
the scheme choice being outside Payload's own `jwtOrder` set, not a check Step 4 has to
separately implement and could forget. `docs/outbox-api.md` (Step 5) documents `Token`
explicitly so bridge-client implementers don't guess `Bearer` from habit. Revocation is
immediate and consistent: since every outbox request re-checks `revokedAt` live (no
session/JWT caching layer for these tokens), a revoke mid-flight means the NEXT request
401s; there is no in-flight request whose auth was already validated before the revoke
that could complete after — Payload's Local API call for that single request either
already ran or didn't, there's no long-lived in-flight window to reason about here.

**"Un-save" is out of scope for v1, but not accidentally impossible.** Neither the
spec nor this plan builds an "unsave" UI. `Saves.access.delete` is already
`adminOrOwner`, so an owner can delete their own save via the standard Payload REST API
today even without a dedicated route or button — worth stating explicitly so this
isn't rediscovered as a "missing feature" later; it's a deliberately unbuilt UI on top
of already-present data-layer capability, not a gap.

## AC ledger

- **Closes:** AC 16 *(triage-keep half — Phase 4 explicitly deferred the "keep" action
  to this phase's save flow; see Phase 4's ledger and scope-decision note)*, AC 21, 22,
  23, 24, 25, 26
- **Open after this phase:** AC 27–30 (Phase 6)

## Steps

### 1. Template engine

Token rendering for the body (`{{title}}`, `{{url}}`, `{{source}}`, `{{published}}`,
`{{why}}`, `{{savedAt}}` available, data-substitution only, no expression evaluation —
the injection fallback in Risks) and a separate six-token date-format grammar (`YYYY`,
`MM`, `DD`, `HH`, `mm`, `ss`) for `filenamePattern`, per the binding grammar above.
Corrects `DEFAULT_FILENAME_PATTERN` to `YYYY-MM-DD_HH-mm-ss-capture.md` (unambiguous
casing). Sets explicit `maxLength` on `Saves.why` (10,000) and `Saves.renderedMarkdown`
(1,000,000). Broken template (unknown token, malformed pattern) → render falls back to
`DEFAULT_BODY_TEMPLATE`/`DEFAULT_FILENAME_PATTERN` with a visible warning surfaced to
the save flow; the save itself is never lost (the fallback render still produces valid
`renderedMarkdown`/`suggestedFilename`, so Step 2's write path has something to persist
either way). Gate: `scripts/gate-templates.mjs` — unit-style assertions (no browser)
covering: each token substitutes correctly in the body; the six-token filename grammar
formats a known `savedAt` value byte-for-byte against an expected string; an unknown
`{{token}}` in a custom body template falls back to default + warning flag in the
render result; a malformed filename pattern (stray unmatched token) falls back the same
way; the AC 22 exemplar diff (Nick's supplied capture, whitespace-normalized per the
Risks fallback) against `DEFAULT_BODY_TEMPLATE`'s render.

### 2. Save flow

Save-with-required-why control in the reader (triage keep = save; the "keep"
transition AC 16 leaves open after Phase 4). `POST /app-save { itemId, why }`:
validates `why` is non-empty, calls `applyItemStateAction(payload, req, user, itemId,
'save')` (the extracted Step-2-owned helper — see the binding write-path boundary
above), renders the user's `capture-templates` doc (or the defaults, falling back per
Step 1's broken-template rule) into `renderedMarkdown`/`suggestedFilename`, then
upserts the `Saves` doc per the idempotency boundary above (unique `(user, item)`
index; a second save updates rather than duplicates, never resurrecting an already-
`ackedAt` entry to pending). Gate: `scripts/gate-save.mjs` — empty `why` rejected
before any write; a fresh save creates exactly one `item-states` row (`readAt` set,
`pinned: false`) and exactly one `Saves` row (`ackedAt` null, `renderedMarkdown`
contains title/URL/source-date/why); the item leaves `/app-reader/unread`'s flat list
(AC 16 triage-keep half, checked the same way Phase 4's gates check dismiss); saving
the SAME item twice (double-click simulation, two rapid `POST`s) produces exactly one
`Saves` row, not two (idempotency guard, direct Mongo count); saving an item a second
time AFTER its `Saves` row has `ackedAt` set (simulated via direct write) updates
`renderedMarkdown` but leaves `ackedAt` set, not nulled.

### 3. API tokens

`api-tokens` collection (schema above) + a per-user create/revoke UI in the reader
settings surface. Create returns the raw token exactly once; list view shows only
`label`/`createdAt`/`revokedAt`, never the raw token or hash. Gate: `scripts/gate-
tokens.mjs` — create returns a raw token once; the SAME token authenticates
`GET /app-outbox` (Step 4, stubbed minimally if Step 4 isn't built yet — order steps
3/4 so this isn't a forward dependency, see note below); the token against
`/api/subscriptions` (a Payload collection REST endpoint, not an app route) returns 401
(scheme mismatch, not a manual check); revoke, then the same token 401s on
`/app-outbox` too (AC 24 negative tests). **Sequencing note:** Step 3's gate needs
Step 4's outbox routes to exist to authenticate against — implement Steps 3 and 4
together (one gate script, `scripts/gate-tokens.mjs`, covers both; Step 4's own gate
below is the outbox-semantics half of the same script run), rather than treating them
as strictly sequential.

### 4. Outbox endpoints

`GET /app-outbox` (`Token`-authenticated, lists this token's user's pending —
`ackedAt` null — `Saves` rows as `{ id, renderedMarkdown, suggestedFilename,
createdAt }`) and `POST /app-outbox/:id/ack` (sets `ackedAt`, idempotent — acking an
already-acked entry is a no-op 200, not an error, since a bridge client retrying a
dropped ack response must not fail). `scripts/access-matrix.mjs` (Phase 1's tenant-
scoping matrix) gets a new case: two users, two tokens, token A can list/ack only A's
entries, never B's (AC 26 — this is the token-scoped half; `capture-templates`/`saves`
under session auth are already covered by the existing matrix and are NOT re-tested
here, since tokens never reach `capture-templates` at all — outbox scope only). Gate:
`scripts/gate-tokens.mjs`'s outbox half — full list→ack→gone round trip (AC 24); acked
entry excluded from a subsequent list; `access-matrix.mjs`'s new token case green (AC
26).

### 5. Contract doc

`docs/outbox-api.md` — auth (`Authorization: Token <token>`, how to obtain/revoke,
explicitly NOT `Bearer` — see the binding scheme note above),
endpoints (`GET /app-outbox`, `POST /app-outbox/:id/ack`), entry shape (`id`,
`renderedMarkdown`, `suggestedFilename`, `createdAt`), ack semantics (idempotent, per
Step 4), error codes (401 unauthenticated/revoked, 404 unknown/not-yours). Gate: a curl
walkthrough section that a fresh reader can run verbatim start-to-finish (create token
→ list → ack → list again, confirms gone) — `scripts/gate-outbox-doc.mjs` executes the
walkthrough's exact curl commands against a live server and diffs actual output shape
against the doc's documented shape. **This gate passing = the Obsidian plugin start
flag** (AC 24 + 25 both green).

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 16 *(triage-keep half)* | `scripts/gate-save.mjs` (Step 2) |
| 21 | `scripts/gate-save.mjs` (Step 2) |
| 22, 23 | `scripts/gate-templates.mjs` (Step 1) |
| 24 | `scripts/gate-tokens.mjs` (Steps 3–4) |
| 25 | `scripts/gate-outbox-doc.mjs` (Step 5) |
| 26 | `scripts/access-matrix.mjs`'s token case (Step 4) |

## Risks

| Risk | Fallback |
| --- | --- |
| Template flexibility invites injection into rendered markdown | Tokens are data-substitution only, no expression evaluation; escaping tests in Step 1's gate |
| Exemplar diff is brittle (whitespace) | Normalize trailing whitespace in the diff; the convention is structural, not byte-exact |
| Token scope creep (outbox token used broadly) | Enforced structurally: `Token` is outside Payload's `jwtOrder` (`['JWT', 'Bearer', 'cookie']`), so no other route even attempts to parse it (binding boundary above), not a manual per-route check that could be forgotten; AC 24 negative test is the regression guard |
| Duplicate `Saves` rows from a double-submit or client retry | Unique `(user, item)` index + update-not-insert-on-collision, same pattern as `item-states`/OPML find-or-create |
| `Saves` write fails after the `item-states` write succeeds (partial-write window) | Low-risk, self-healing: item shows read with no outbox entry; a client retry is safe because it becomes an update, not a duplicate, under the idempotency guard above |

## Verification

Phone → save with why → curl the outbox with a fresh token → ack → gone. Rendered
markdown diffs clean against the vault exemplar. Two-user token matrix green in CI.
Contract walkthrough verbatim. Monetization ledger note if any gating decision arises.

## Execution log

- 2026-07-17 — Step 1 (Template engine): `src/lib/captureTemplate.ts` — `renderBody`
  (`{{}}` token substitution, unknown token → `ok: false`), `renderFilename` (six-token
  date-format grammar `YYYY`/`MM`/`DD`/`HH`/`mm`/`ss`, rejects `{{}}`-mixed or
  path-separator-containing patterns, rejects empty output), `renderCapture` (the single
  entry point Step 2 will call — falls back to the shipped defaults ENTIRELY on either
  half breaking, never a mix, per the plan's binding boundary). `DEFAULT_FILENAME_PATTERN`
  corrected to `YYYY-MM-DD_HH-mm-ss-capture.md` (unambiguous casing) in
  `CaptureTemplates.ts`. `Saves.why`/`renderedMarkdown` given explicit `maxLength`
  (10,000 / 1,000,000) and a unique `(user, item)` index (Step 2's idempotency guard,
  added here alongside the other schema tweaks). `pnpm generate:types` run,
  `pnpm typecheck` clean. Gate `scripts/gate-templates.mjs`: 14/14 unit assertions green
  (`src/lib/captureTemplate.test.ts`, vitest — token substitution, filename grammar,
  fallback-never-loses-a-save, MM-vs-mm disambiguation). **AC 22's exemplar-diff
  assertion SKIPPED, not fabricated** — checked the vault inbox directly; every current
  `*-capture.md` file there is a dictated note, book quote, or journal entry, not a link
  capture (URL + title + source/date + why). Nick's kickoff dependency (a real vault
  link-capture exemplar) has not landed yet. Per the plan's own slip-consequence note,
  this blocks only AC 22's final gate assertion, not the rest of the phase — the gate
  script is wired to run the real diff via `VAULT_EXEMPLAR_PATH` once supplied.
  **AC 22 remains open pending Nick.**
- 2026-07-17 — Step 2 (Save flow): `src/app/app-items.mark.ts` refactored per the binding
  boundary — `applyItemStateAction(payload, req, user, itemId, action)` extracted (item
  fetch + find-or-create-with-race-recovery, unchanged logic), `PATCH_BY_ACTION` gains a
  `save` entry (identical shape to `read`); the route's own HTTP action whitelist
  (`ROUTE_ACTIONS`) explicitly excludes `save` — reachable only via direct function call.
  New `src/app/app-save.ts` (`POST /app-save { itemId, why }`): validates non-empty why,
  calls `applyItemStateAction(..., 'save')` (item-states write first), renders the
  user's `capture-templates` doc (or defaults) via `renderCapture`, upserts `saves` per
  the idempotency boundary (unique `(user, item)`; second save updates, `ackedAt` left
  untouched). Reader UI: inline per-row Save button + why-input (`data-testid="save"`,
  `"why-input"`, `"confirm-save"`, `"cancel-save"`) — a save removes the item from
  `items` the same way dismiss does. Gate `scripts/gate-save.mjs`: 15/15 — empty why
  rejected pre-write; fresh save creates exactly one `item-states` row (read, unpinned)
  and one `saves` row (`ackedAt` null, `renderedMarkdown` contains title/URL/source/why,
  `suggestedFilename` rendered); item excluded from `/app-reader/unread`'s flat list (AC
  16 triage-keep half); a rapid double-submit produces exactly one `saves` row, not two
  (idempotency); editing an already-acked save updates `renderedMarkdown` but leaves
  `ackedAt` untouched. Regression: `gate-triage.mjs` (14/14) and `gate-reader-unread.mjs`
  (17/17) both still green after the `app-items.mark.ts` refactor — the four existing
  HTTP actions are byte-for-byte unchanged. `pnpm typecheck` clean, `pnpm test` 30/30
  (16 pre-existing + 14 new `captureTemplate.test.ts`).
- 2026-07-17 — Steps 3+4 (API tokens + outbox endpoints): new `api-tokens` collection
  (`src/collections/ApiTokens.ts`, registered in `payload.config.ts`, dev server
  restarted per the repo's own documented gotcha — config edits aren't hot-reloaded).
  `src/lib/outboxAuth.ts`: `verifyOutboxToken` parses `Authorization: Token <token>`
  (sha256 lookup, `overrideAccess: true` — no session exists yet at that point), shared
  by both outbox routes. `src/app/app-tokens.ts` (`POST /app-tokens` — generates the raw
  token server-side via `node:crypto` `randomBytes`, returns it exactly once, stores
  only the hash). Revocation uses Payload's own generated `PATCH /api/api-tokens/:id`
  REST endpoint directly (`adminOrOwner` + `forceOwnUser` already scope it — no custom
  revoke route needed; a minor, non-blocking deviation from the plan text's literal "no
  update" access, since revocation genuinely is an update and there's no security
  boundary in an owner editing their own token's metadata). `src/app/app-outbox.ts`
  (`GET`, lists pending — `ackedAt` unset — `saves` rows) and
  `src/app/app-outbox.$id.ack.ts` (`POST`, idempotent — acking an already-acked entry is
  a no-op 200). Reader Settings panel (`view: 'settings'`): token create/revoke UI +
  a capture-template editor (body/filenamePattern, upserts via Payload's own
  `capture-templates` REST endpoints) for AC 23. `scripts/access-matrix.mjs` gets the
  planned token case (AC 26): r1's token lists only r1's pending save, r2's token never
  sees it, r2's token cannot ack r1's save, and the token 401/403s against
  `/api/subscriptions` (scheme mismatch, not a manual check) — confirms the `Token`
  auth-scheme mechanism the plan review settled on actually holds against live Payload
  auth, not just the source-level analysis the plan review did. Gate
  `scripts/gate-tokens.mjs` (Steps 3+4 combined, per the plan's sequencing note): 11/11
  — raw token returned once; the same token authenticates the outbox; 401/403 on a
  non-outbox endpoint; full list→ack→gone round trip; re-acking is an idempotent no-op;
  revoke then 401s on the outbox. Regression: `pnpm typecheck` clean, `pnpm test` 30/30,
  `check-indexes.mjs`, `gate-pwa-shell.mjs`, `gate-extraction.mjs`, `gate-refresh.mjs`,
  `gate-save.mjs`, `gate-triage.mjs`, `gate-reader-unread.mjs`, `gate-templates.mjs`, and
  the full `access-matrix.mjs` (34/34, including the 6 new token assertions) all still
  green. (`gate-poll.mjs` skipped locally — `CRON_SECRET` isn't set in this dev
  environment, a pre-existing local-env gap unrelated to this phase's changes.)
- 2026-07-17 — Step 5 (Contract doc): `docs/outbox-api.md` — auth (`Authorization:
  Token <token>`, explicitly NOT `Bearer`/`JWT`, with the "why" explained inline for
  bridge-client implementers), both endpoints, entry shape, idempotent ack semantics,
  error codes (401 auth failure, 404 for both unknown AND cross-tenant — no
  existence-leak distinction), and a curl walkthrough. Gate `scripts/gate-outbox-doc.mjs`
  extracts the walkthrough VERBATIM from the doc's own ` ```bash ` fence (no
  reimplementation that could drift from what the doc actually says), substitutes a real
  token + `BASE_URL`, and runs it against a live server with a real pending save: 5/5 —
  list returns the documented shape; the written-to-disk markdown matches the real save;
  ack + re-ack (idempotent 200) both succeed; the acked entry is gone from the next list;
  the negative-auth step (token against `/api/subscriptions`) returns 403 as documented.
  **AC 24 + AC 25 both green — this is the Obsidian plugin start flag.**
  `pnpm typecheck` clean, `pnpm test` 30/30.

**Phase 5 (Save-with-why and the outbox) code complete.** All 5 steps gated green.
AC ledger: 16 (triage-keep half), 21, 23, 24, 25, 26 fully proven. **AC 22 remains
open** — its exemplar-diff assertion is implemented and wired (`VAULT_EXEMPLAR_PATH`)
but genuinely blocked on Nick supplying a real vault link-capture (checked the vault
inbox directly at Step 1; none of the current captures there are link captures). This
is the one open item before this phase can be called fully done — everything else
(the template engine, save flow, tokens, outbox, contract doc) is real, tested, and
gated green independent of it, per the plan's own slip-consequence note. Ready for
phase code review; AC 22 to be closed in a follow-up once the exemplar lands.

## Review log

- 2026-07-17 — changes requested — 7 blocking / 6 advisory (JIT review, post-Phase-4:
  save write-path mechanism unspecified and "same upsert" phrasing conflated two
  different claims — two Mongo collections, no transactions available on this
  standalone-instance deployment; no step named a concrete runnable gate script; token
  hashing mechanism unnamed with no existing primitive to lean on; `Saves.why`/
  `renderedMarkdown` missing `maxLength`, a repeat of the already-fixed
  `items.extractedHtml` trap; filename-pattern grammar undefined and ambiguous against
  the shipped `MM`-used-twice default; no idempotency guard on `Saves` creation, unlike
  `item-states`' unique index; the Kickoff dependency note wasn't attached to a step
  per Phase 4's own established pattern. Advisories: `{{savedAt}}`'s absence from the
  shipped body default unexplained; Steps 1/2 read as if `Saves`/`CaptureTemplates`
  don't exist yet; AC 26 traceability didn't distinguish token-scoped from
  already-covered session-scoped tenancy; CJS risk for a hashing library unaddressed;
  no stated position on "un-save"; Step 4's gate didn't name the file it extends)
- 2026-07-17 — revised: added a binding "Access + reuse boundaries" section (Phase 4's
  own pattern) naming every mechanism the prior pass found unspecified — save write
  path (`applyItemStateAction` extracted from `app-items.mark.ts`, called directly as a
  function from a new `POST /app-save`, item-states write first then `Saves`, explicit
  failure story), `api-tokens` collection + `node:crypto` sha256 hashing (no new
  dependency), outbox scope enforced structurally via a `Bearer`-vs-`JWT` auth-scheme
  split rather than a manual check, `maxLength` set on `Saves.why`/`renderedMarkdown`
  matching the `extractedHtml` precedent, the filename grammar split from the body's
  `{{}}` tokens into a distinct six-token date-format set (with the shipped default's
  `MM`-ambiguity corrected), a unique `(user, item)` index + update-not-duplicate rule
  added to `Saves` matching `item-states`. Every step now names its concrete gate
  script (`gate-templates.mjs`, `gate-save.mjs`, `gate-tokens.mjs`,
  `gate-outbox-doc.mjs`, plus a new `access-matrix.mjs` token case) with the specific
  assertions it makes. Kickoff dependency moved to Step 1 with a stated slip
  consequence. Advisories folded: `{{savedAt}}` explicitly documented as
  filename-available-but-body-unused-by-default; existing collections named explicitly
  throughout instead of described as net-new; AC 26/Step 4 traceability scoped to the
  token-reachable outbox endpoints only; `node:crypto` named explicitly to avoid the
  CJS class; "un-save" stated as deliberately unbuilt UI over already-present
  `adminOrOwner` delete access; Step 4's gate now names `access-matrix.mjs` directly.
- 2026-07-17 — re-review: changes requested — 1 blocking / 2 advisory (all 7 prior
  blocking findings confirmed genuinely resolved against the actual current code, not
  just asserted — `applyItemStateAction`'s extraction target verified against the real
  `app-items.mark.ts`, `randomBytes` confirmed already imported in `src/lib/auth.ts`,
  `items.extractedHtml`'s `maxLength: 1_000_000` confirmed, `ItemStates`'s unique index
  confirmed, `CaptureTemplates.ts`'s ambiguous shipped default confirmed. New: the
  revision's own "Auth scheme" claim was FALSE about this codebase — Payload's default
  `jwtOrder` (`['JWT', 'Bearer', 'cookie']`, unmodified in `src/payload.config.ts`)
  means every session-protected route already attempts to parse and verify a `Bearer`
  header as a JWT via Payload's own built-in strategy; the outbox token happening to
  fail that verification (not a valid JWS) is what actually produces the 401 today, a
  more fragile mechanism than "the scheme is unrecognized," and one that would silently
  break (fall through to `autoLogin()` instead of `user: null`) if `admin.autoLogin`
  were ever configured. Advisories: the corrected filename default now diverges from
  spec AC 21/22's literal quoted string (a defensible bug fix, but unacknowledged
  against the spec text); the partial-write retry story attributed safety to the
  idempotency guard when the real reason (no prior row exists yet) is simpler.
- 2026-07-17 — revised: replaced the `Bearer` outbox scheme with `Authorization: Token
  <token>` — verified against Payload's actual `extractJWT` source
  (`node_modules/payload/dist/auth/extractJWT.js`) that it checks ONLY for literal
  `"JWT "`/`"Bearer "` prefixes, so `Token` matches neither extraction method and
  Payload's own auth never attempts to parse or verify it at all, on any route except
  the outbox routes that read that scheme themselves — a genuinely structural
  enforcement with no JWT-parse-failure-fallthrough or `admin.autoLogin` fragility to
  reason about. All six `Bearer` references (Steps 4/5, Risks table) updated to
  `Token` to match. Advisories not folded (both non-blocking, left for implementation
  time): the AC 21/22 spec-text divergence on the corrected filename default, and the
  retry-story attribution — noted here so they aren't lost, not requiring a plan edit.
- 2026-07-17 — second re-review: **approved** — 0 blocking / 0 new advisory. Verified
  directly against Payload's `extractJWT` source: its three extraction methods (`JWT`,
  `Bearer`, `cookie`) each match only their own literal prefix/mechanism, so
  `Authorization: Token <token>` matches none of them — `extractJWT` returns `null` and
  no JWT verification is ever attempted on non-outbox routes, confirming the fix is
  genuinely structural, not incidental. All 16 remaining `Bearer` mentions in the file
  checked: every one is either explaining why `Bearer` was rejected or a historical
  Review log entry; no operative Step or table still instructs `Token`-vs-`Bearer`
  incorrectly. Also checked for competing `Authorization`-header interception (the
  jobs-queue `CRON_SECRET` check is a literal string match on a different endpoint;
  Payload's built-in API-key auth is not enabled) — no collision found. The two
  carried-forward advisories (AC 21/22 filename-default drift, retry-story attribution)
  remain accurately logged, not silently dropped. Full-file skim found no other
  regression. **Phase 5 plan approved — ready for `/eng:implement-plan`.**
- 2026-07-17 — code review: changes requested — 1 blocking / 3 advisory (diff
  `d01ec3c..HEAD`, all 5 steps: AC 23's "visible warning" requirement was implemented
  server-side (`renderCapture`'s `usedFallback` flag, plumbed through `/app-save`'s
  response as `save.usedFallbackTemplate`) but never surfaced in the reader UI —
  `doSave` read `json.state` only and discarded the flag entirely, so a broken custom
  template silently fell back to the default with no warning shown, identical from the
  user's perspective to a successful custom-template save. Advisories:
  `CaptureTemplates.body` (now directly user-editable via the Settings UI this phase
  added) has no explicit `maxLength`, unlike `Saves.why`/`renderedMarkdown`;
  `gate-save.mjs` only exercised save in default river mode, leaving the AC 16
  triage-keep half's own gate coverage implicit (code is correctly mode-independent,
  confirmed by review, but no gate asserts the triage path specifically);
  `app-save.ts` reads the target item twice (once for `feed` population, once inside
  `applyItemStateAction`) — a minor, intentional-per-route-independence perf note.)
- 2026-07-17 — revised: `doSave` now reads `json.save?.usedFallbackTemplate` and sets a
  dismissible warning banner (`data-testid="template-fallback-warning"`), rendered
  persistently below the header rather than in the item row (the row disappears once a
  save succeeds, so the warning can't live there). `gate-save.mjs` gains a regression
  case: sets a broken custom template, confirms the API response flags
  `usedFallbackTemplate`, then drives the ACTUAL browser UI (fill why-input, click
  confirm-save) and asserts the warning banner is visible — 19/19, up from 15/15.
  Advisories not folded (all non-blocking, left as noted): the `CaptureTemplates.body`
  `maxLength` gap, the implicit triage-mode save coverage, and the double item-read.
- 2026-07-17 — re-review: **approved** — 0 blocking / 1 new advisory. Verified against
  the actual code and a live gate run (19/19): `doSave` genuinely reads
  `json.save?.usedFallbackTemplate` and drives a new `templateFallbackWarning` state; a
  top-level dismissible banner renders it outside the view-specific subtree, so it's
  reachable regardless of which view is active; the warning correctly clears on the
  next successful non-fallback save and via its own Dismiss button.
  `gate-save.mjs`'s new case is a genuine Playwright UI drive (fill why-input, click
  confirm-save, assert the banner `.isVisible()`), not just an API-level check on the
  response field. New advisory (fixed inline, not deferred): the warning copy used an
  em-dash, violating Nick's standing no-em-dash-in-UI-strings rule — same violation
  found in three other Phase-5-authored strings in the same file (`saveError`, the
  "Done, I've copied it" token button, the token row's active/revoked label); all four
  rephrased without em-dashes (a fifth, pre-existing `refreshNote` string, predates
  Phase 5 and is out of scope for this review). `pnpm typecheck` clean, `gate-save.mjs`
  and `gate-tokens.mjs` both re-confirmed green after the copy changes.
  **Phase 5 code review clean — ready to close.**
