# Outbox API

The contract bridge clients (the Obsidian companion plugin first) build against to
drain a reader's saved captures into their own vault. This document, plus the curl
walkthrough at the bottom, is meant to be sufficient on its own — no server source
required.

## Auth

Every outbox request carries a per-user API token:

```
Authorization: Token <token>
```

**This is `Token`, not `Bearer` and not `JWT`.** Those two schemes are reserved for
Riverbed's own session auth; an outbox token presented as `Bearer` or `JWT` will not
authenticate — see "Why `Token` and not `Bearer`" below.

- **Obtaining a token:** in the app, Settings → API tokens → Create token. The raw
  token is shown **exactly once**, in the create response — it is never stored in
  plaintext and cannot be re-displayed. Copy it immediately; if lost, revoke it and
  create a new one.
- **Scope:** outbox-only. A token can list and ack outbox entries and nothing else. It
  reaches no other endpoint: presented to any Payload collection route (`/api/feeds`,
  `/api/subscriptions`, `/api/capture-templates`, …) it returns 401/403.

  It is worth being precise about what that does and does not mean, because
  `GET /app-outbox` renders each entry's body at the moment you poll (see below), and
  rendering a capture necessarily involves more than the save row. **On your behalf,
  and only for your own pending entries, that request performs server-side reads of
  `items` (the article), `feeds` (the source name) and `capture templates` (your
  template).** Those reads are scoped by construction: the item and feed ids come
  from your own saves rows, and the template is yours. What the token does not grant
  is the ability to *query* any of them: you cannot list items, browse feeds, or read
  (let alone write) a capture template through it. The reach is "whatever is needed to
  render your own captures", not "read access to your account".
- **Revoking a token:** in the app, Settings → API tokens → Revoke. Revocation is
  immediate — the very next request with that token 401s. There is no in-flight grace
  window.

### Why `Token` and not `Bearer`

Payload (the framework Riverbed's API is built on) has its own built-in session auth
that inspects the `Authorization` header for two specific prefixes: `JWT ` and
`Bearer `. If an outbox token were sent as `Authorization: Bearer <token>`, every
*other* Payload-backed endpoint in this app would actively attempt to verify it as a
session JWT — it would fail (a token isn't a valid JWT), but relying on that failure
path is fragile. Using the distinct `Token` scheme means Payload's own auth never even
looks at it: no other endpoint in the app can be tricked into accepting or attempting
to interpret an outbox token. This is why a token used against a non-outbox endpoint
(see the walkthrough's negative-auth step) returns 401/403 — not because of a manual
check on that endpoint, but because the scheme itself is invisible to it.

## Endpoints

### `GET /app-outbox`

Lists the token owner's **pending** entries (not yet acked). Ordered oldest first.

**Response `200`:**

```json
{
  "ok": true,
  "items": [
    {
      "id": "666f6f6261720000000001",
      "renderedMarkdown": "title: Article Title\nurl: https://example.com/article\nsource: Outlet\npublished: 2026-07-17\nextraction: ok\nwhy: This is the reaction that made it worth keeping.\n\nThe first paragraph of the article, converted to markdown.\n\n## A heading from the article\n\nThe rest of the body, with **emphasis**, [links](https://example.com/ref) and\nfenced code preserved. Images are stripped.\n",
      "suggestedFilename": "2026-07-17_14-30-05-capture.md",
      "createdAt": "2026-07-17T14:30:05.000Z"
    }
  ]
}
```

- `renderedMarkdown` — the full markdown body, rendered through the user's capture
  template (or the shipped default). Write it verbatim to the suggested filename. It
  carries a header block of plain `key: value` lines followed by the article itself,
  converted to markdown. The header is **not** YAML frontmatter and is deliberately not
  fenced: values are substituted verbatim, so a title containing a colon or a quote
  stays readable rather than becoming invalid YAML. There are two exceptions, both in the
  feed-controlled values (title, source, url). A line break collapses to a single space,
  because the header is line-oriented and a feed could otherwise add header lines your
  template never wrote. And an HTML tag, or a link to somewhere other than the web, mail or
  a phone number, is written as words: `a <i> b` in a title arrives as `a &lt;i> b`, which a
  markdown reader shows as `a <i> b`. Where your template or your why-line has a tag or such
  a link in the same lines, the other signs of a title or feed name that markdown reads are
  entities too (`C*` arrives as `C&#42;`), and an address has them as percent signs
  (`a_b` as `a%5Fb`), which leads to the same page. An address with another scheme is there to
  be read and is no link, also in an editor that makes links of plain text: where a slash
  follows the scheme, or the scheme is `file`, its colon is `&#58;` (`file:///a` arrives as
  `file&#58;///a`), and `%3A` where your template makes a link of it. In the words of an
  article the same colon has a backslash (`file\:///a`). Code keeps it as it is. A command that
  makes a link in a formula (`\href`) has `&#92;` for its backslash. Your why-line and the
  article content keep their line breaks.
- **`renderedMarkdown` is rendered WHEN YOU POLL, not when the save was made.** Change
  your capture template and the next poll returns already-pending entries in the new
  format, with no need to re-save anything. If the article cannot be loaded at read time
  (it was deleted, say), or its conversion was stopped because it took too long, needed
  too much memory or gave too long a result, the entry falls back to the snapshot stored
  at save time, in the format it had then. The snapshot may not hold the article. If the
  server is too busy to extract or convert an article at that moment, or the request for
  the page has to wait too long for its turn at the site, the entry is left out of that
  response, stays pending, and is tried again on a later poll. The same happens when the
  site answers `429` or `503`, for at most 4 polls: on the 5th such answer the entry is
  delivered without its article. A later poll delivers an entry with its article, or
  without it when the article itself cannot be fetched, extracted or converted. So an entry is never dropped, a response can hold fewer entries
  than are pending, and an empty list can be temporary: keep polling on your usual
  schedule. Two polls of an unchanged outbox return byte-identical bodies, except for an
  entry that one of them left out or served from its snapshot.
- `suggestedFilename`, by contrast, is fixed **at save time and never changes**,
  which is what lets you treat it as an identity: the same entry always suggests the
  same filename, so re-polling cannot make you write one capture to two files. It
  matches the vault convention (`YYYY-MM-DD_HH-mm-ss-capture.md` by default; a
  customized template may use a different pattern, but it is always a plain filename
  with no path separators).
- `extraction` in the header reports what the body actually contains: `ok` (the article
  is here), `empty` (extraction worked but the page converted to nothing, e.g.
  image-only), `failed` (the fetch or parse failed, or the conversion was stopped when the
  save was made; in that last case `{{content}}` holds a line that says so and links to
  the source, if your template uses it), `none` (never attempted, including an entry with
  no URL). A capture is always delivered in the end, with or without the article.
- **Ordering and paging:** oldest first, so writing entries in the order returned
  preserves the order they were saved in, except that an entry left out of one response
  arrives in a later one. **A single response returns at most 50
  entries.** Ack what you have and poll again to reach the rest, repeating until a
  poll comes back empty. That ends one round and does not prove that nothing is pending,
  because an entry can have been left out. Every entry in a response is rendered at that
  moment, apart from the snapshot case above, so draining by paging never hands you a
  stale one just because it was far down the list.
- Acked entries never reappear in this list.

### `POST /app-outbox/:id/ack`

Marks one entry as delivered. **Idempotent** — acking an already-acked entry returns
`200` again, not an error. A bridge client that doesn't receive (or loses) the ack
response should simply retry; it is always safe to ack the same id more than once.

**Response `200`:**

```json
{ "ok": true }
```

### `POST /app-outbox/:id/error`

Report that this entry could NOT be delivered (e.g. the client failed to write the
file into the vault). Body: `{ "reason": "<short human-readable failure>" }`. This
sets the entry's error reason so the user sees a failed state with a Retry
affordance in the reader's Outbox view.

Reporting an error does **not** remove the entry from `GET /app-outbox` — only an
ack removes it. So after reporting a failure a bridge client should keep the entry
in its work list and retry it on the next poll; the error report is purely a signal
to the user, not a terminal state. Reporting an error on an already-acked entry is a
no-op (a delivered entry can't be in error). Same auth, idempotency, and ownership
(`404`) rules as ack; a missing/empty `reason` is `400`.

**Request:**

```json
{ "reason": "could not write to the vault" }
```

**Response `200`:**

```json
{ "ok": true }
```

## Error codes

| Status | Meaning |
| --- | --- |
| `400` | `POST /app-outbox/:id/error` with a missing or empty `reason`. |
| `401` | No token presented, token unrecognized, or token revoked. |
| `404` | The `:id` in `POST /app-outbox/:id/ack` (or `/error`) doesn't exist, or belongs to a different user (a token can never see or mutate another user's entries — the same 404 either way, so an id's existence is never leaked cross-tenant). |

There is no `403` from these two routes specifically — an auth failure is always
`401`, and an ownership failure reads as `404` rather than `403` (per the same
no-existence-leak principle above).

## Ack semantics recap

1. `GET /app-outbox` — pull pending entries.
2. For each entry: write `renderedMarkdown` to a file named `suggestedFilename` in the
   vault.
3. `POST /app-outbox/:id/ack` — confirm delivery.
4. Entry no longer appears in step 1 on the next pull.

If step 2 (the local file write) fails, do not ack — the entry stays pending and will
be retried on the next pull. Acking is the client's promise that the write succeeded.

---

## Curl walkthrough

Run this verbatim (with a real token from Settings → API tokens → Create token, and
at least one pending save in the account) to reproduce the round trip end-to-end.

```bash
TOKEN="<paste your token here>"
BASE="https://your-riverbed-instance.example"   # or http://localhost:3000 in dev

# 1. List pending entries.
curl -s "$BASE/app-outbox" -H "Authorization: Token $TOKEN" | jq .
# {
#   "ok": true,
#   "items": [
#     { "id": "...", "renderedMarkdown": "...", "suggestedFilename": "...", "createdAt": "..." }
#   ]
# }

# 2. Write the first entry to disk (illustrative — a real bridge client
#    writes into the user's vault, not /tmp).
ID=$(curl -s "$BASE/app-outbox" -H "Authorization: Token $TOKEN" | jq -r '.items[0].id')
FILENAME=$(curl -s "$BASE/app-outbox" -H "Authorization: Token $TOKEN" | jq -r '.items[0].suggestedFilename')
curl -s "$BASE/app-outbox" -H "Authorization: Token $TOKEN" | jq -r '.items[0].renderedMarkdown' > "/tmp/$FILENAME"
cat "/tmp/$FILENAME"

# 3. Ack it.
curl -s -X POST "$BASE/app-outbox/$ID/ack" -H "Authorization: Token $TOKEN" | jq .
# { "ok": true }

# 4. Confirm it's gone from the next list.
curl -s "$BASE/app-outbox" -H "Authorization: Token $TOKEN" | jq '.items | map(select(.id == "'"$ID"'"))'
# []

# 5. Re-ack is a no-op, not an error.
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$BASE/app-outbox/$ID/ack" -H "Authorization: Token $TOKEN"
# 200

# 6. Negative auth check: the same token against a non-outbox endpoint.
curl -s -o /dev/null -w "%{http_code}\n" "$BASE/api/subscriptions" -H "Authorization: Token $TOKEN"
# 401 or 403 — the token has no reach outside the outbox.
```
