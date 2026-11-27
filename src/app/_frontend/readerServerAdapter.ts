// The reader's SERVER adapter: every request the reading surface makes, in one
// module, behind named functions.
//
// This is the third part of the split of `reader/mutationTransports.ts`
// (demo-parity phase 1, step 3). `../readerRoutePaths.ts` owns the route
// strings, `reader/mutationKeys.ts` owns the pure keys and reconcilers, and this
// file owns the `fetch` calls. It is the ONLY one of the three that reaches the
// network.
//
// ⚠ THIS IS NEVER A MANIFEST MODULE, and it deliberately sits outside `reader/`.
// AC 4(a) says a module under `reader/` must not reach the network in its
// transitive graph; this file exists precisely to be the thing on the other side
// of that line. The manifest modules receive its functions through the seam
// types in `reader/adapter.ts` and never import this file, which is what lets
// `/demo` supply a fixture implementation of the same shape.
//
// WHAT IS HERE, AND WHAT STAYS IN `reader.tsx`
//
// Every request the list, the sidebar, the article sheet, the outbox view, the
// Recently-read view and the action bar make, and every request the four views
// RVBD #116 extracted make: settings, account, API tokens and capture
// templates.
//
// THREE `fetch` sites stay inline in `reader.tsx`, route-owned, and they are the
// whole of what remains there: the Refresh control's kick, and the two calls
// `deleteFolder` makes for Manage Feeds. Neither surface is extracted, and
// neither is scheduled to be by this phase.
//
// EVERY FUNCTION HERE PRESERVES ITS CALL SITE'S EXACT CONTRACT, including the
// inconsistent ones. This phase claims zero visible change at `/reader`, so a
// contract is copied rather than tidied, and where two of them disagree the
// disagreement is documented rather than resolved. Two of these are noted below.

import type { MarkAction, UserPrefField } from './reader/mutationKeys'
import type { Mode, OutboxSave, ThemePref, UnreadPage } from './reader/adapter'
import type { Density } from './reader/shared'
import type { ReadScope } from '@/lib/readScope'
import { captureTemplateRoute, folderRoute, MARK_ROUTE, SAVE_ROUTE, userRoute } from './readerRoutePaths'

// The shared status check (RVBD #67), and THE CONVERSION IS NOW COMPLETE
// (RVBD #142).
//
// While the sweep was running, a bare `return res.json()` below meant "this
// helper's ticket has not landed yet". That reading is now retired, and the rule
// reverses: EVERY remaining `.json()` in this file is deliberate, and each one
// carries its own note saying why. Adding the wrapper to one of them is a
// behaviour change to be argued for, not the tidy-up it would have been a
// ticket ago.
//
// The three that stay, and the two reasons:
//
//   `sendMark` and `sendSave` return the PARSED BODY because their routes are
//   Riverbed's own and answer 200 with `{ ok: false }` for a rejected request.
//   The status is not the evidence there; the body is. The wrapper would let a
//   refusal through untouched and buy nothing.
//
//   `sendMarkAllUndo` checks `res.ok` ITSELF, one line above its `.json()`, and
//   maps both failures to the `null` its caller needs in order to tell a
//   PARTIAL undo from an unknown one. The check the wrapper exists to add is
//   already there in longhand.
//
// The helpers that report `{ ok: res.ok }` never converted either, for the same
// kind of reason: `sendUserPref`, `sendFolderRename` and `sendPasskeyPromptFlag`
// hit Payload's REST endpoints, where a refusal IS a real status code and the
// body carries no `ok` field at all.
//
// TEN HELPERS TOOK THE WRAPPER, over three tickets: `fetchUnread`,
// `fetchCurrentUser` and `sendMarkAll` (#140, the last of those inside its own
// existing catch, which keeps its `null` contract); `fetchOutbox`,
// `fetchCaptureTemplate` and `saveCaptureTemplate` (#141); `fetchAllFolders`,
// `fetchRecentlyRead`, `fetchApiTokens` and `openItemContent` (#142).
// `docs/review-findings.md` carries the full set and the decision per helper.

/**
 * A request that did not yield usable JSON, with the evidence attached.
 *
 * ⚠ THE STATUS IS A FIELD, not a number inside the message. `fetchCurrentUser`
 * has to tell "the server says there is no session" apart from "the request
 * failed", and its caller decides whether to redirect to `/login` on the
 * answer. A message a caller has to parse is not evidence anything can act on.
 *
 * `body` is the RAW response text, never a parsed object, because the whole
 * point of this error is the case where the body did not parse: a 500 answering
 * an HTML page has to reach a developer as that HTML page.
 */
export class HttpError extends Error {
  readonly status: number
  readonly body: string

  constructor(status: number, body: string, message?: string) {
    super(message ?? `Request failed with status ${status}`)
    // ⚠ SET EXPLICITLY. `Error.name` derives from the constructor only while the
    // class name survives, and a minified bundle renames it. A caller reading
    // `err.name` in a log gets `HttpError` either way with this line.
    this.name = 'HttpError'
    this.status = status
    this.body = body
  }
}

/**
 * Read a response as JSON, or throw `HttpError`.
 *
 * This is the one place the reader's reads check the status, and it exists
 * because the check written per helper was forgotten eleven times out of
 * eleven. A helper changes from `return res.json()` to `return jsonOrThrow(res)`
 * and gains the check for one line.
 *
 * THE ORDER MATTERS. The body is read as TEXT first and parsed after, because
 * `res.json()` consumes the stream: parse first and the raw text is gone by the
 * time the failure needs it.
 *
 * A non-2xx response and a 2xx response whose body is not JSON throw the SAME
 * type, deliberately. A 500 usually answers HTML, so the status failure and the
 * parse failure are one failure from a caller's point of view, and collapsing
 * them means one catch per call site instead of two.
 *
 * ⚠ A CATCH BRANCHES ON THE TYPE, NEVER ON `status >= 400`. The parse failure
 * carries the response's OWN status, so a 200 answering an HTML sign-in page
 * throws with `status` 400 nowhere in sight: it throws with 200. Every
 * `HttpError` is a failed read whatever its status says, and `status` is there
 * to tell one failure from another, not to decide that there was one.
 *
 * An EMPTY 2xx body resolves to `null` rather than throwing. A `204`, or a route
 * that answers 200 with nothing, is a success, and `null` is the value this
 * module already gives a caller for a body it has nothing to report from (see
 * `sendMarkAllUndo`), so a caller that already guards it needs no second guard.
 */
export async function jsonOrThrow<T = unknown>(res: Response): Promise<T | null> {
  const text = await res.text()
  if (!res.ok) throw new HttpError(res.status, text)
  if (text.trim() === '') return null
  try {
    return JSON.parse(text) as T
  } catch {
    throw new HttpError(res.status, text, `Response body was not JSON (status ${res.status})`)
  }
}

// The theme slice of the seam (demo-parity AC 6).

/**
 * The server side of `ReaderAdapter`'s theme members.
 *
 * ⚠ A FACTORY OVER A VALUE THE CALLER ALREADY HAS, not a fetch. `/reader`'s
 * loader returns the user's `theme` with the rest of its bootstrap, so reading
 * it again here would add a request for something already in hand. Synchronous
 * and cheap is the contract `getThemePref` states.
 *
 * ⚠ NO `subscribeTheme`, and its ABSENCE is the design. The member is optional
 * precisely so an implementation that has nothing to subscribe to can omit it
 * rather than register a listener that never fires — a no-op behind a typed
 * method reads as working. On `/reader` the preference is owned by the user
 * record, and every writer of it reports to the route, which updates its state
 * directly; there is nothing for a subscription to hear that the route is not
 * already told. The FIXTURE side is the one that needs a subscription, because
 * on `/demo` the marketing nav is a second writer in the same document and
 * nothing tells the frame about it.
 *
 * ⚠ THIS SAID "CHANGED ONLY BY THIS ROUTE'S OWN CONTROL", and phase 3 made that
 * false: the account panel, rendered in `/reader`'s own main pane, carries a
 * theme control too. It is a second writer, and until that was noticed the
 * reader stayed a whole load out of step with it. The fix is NOT this member.
 * The panel is the route's own child, so it reports up through its
 * `onThemeChange` prop (see `AccountPanel.tsx`) and the route remains the single
 * owner of the state `ReaderShell` is stamped from. A subscription is for a
 * writer the route cannot be told about directly, which is still only `/demo`'s
 * nav.
 */
export function serverThemeSlice(loadedTheme: 'dark' | 'light' | null) {
  return {
    getThemePref: (): ThemePref => loadedTheme ?? 'system',
  }
}

// The four transports for the optimistic mutations.

// The mark route answers `{ ok: true, state: { readAt } }` on success and
// `{ ok: false, error }` otherwise, so the parsed body is returned as-is: the
// optimistic core's `isOk` reads the `ok` field off it. Deliberately NOT
// returning the `Response` — a non-2xx `Response` still has `ok: false`, but a
// 200 carrying `{ ok: false }` would read as success, and this route does
// exactly that for an unauthorized or malformed request.
export async function sendMark(itemId: string, action: MarkAction): Promise<unknown> {
  const res = await fetch(MARK_ROUTE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ itemId, action }),
  })
  return res.json()
}

// Same contract as `sendMark`: return the PARSED BODY, never the `Response`.
// `/app-save` answers 200 with `{ ok: false }` for an unauthorized or malformed
// request, so testing `Response.ok` would read those as success.
export async function sendSave(itemId: string, why: string): Promise<unknown> {
  const res = await fetch(SAVE_ROUTE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ itemId, why }),
  })
  return res.json()
}

// ⚠ Returns `{ ok: res.ok }` — the STATUS, not the parsed body — and that is the
// opposite of what `sendMark` and `sendSave` do. The difference is not
// stylistic. Those two hit Riverbed's own routes, which answer 200 with
// `{ ok: false }` for a rejected request, so only the body can be trusted there.
// `/api/users/:id` is Payload's REST endpoint and it uses real status codes: a
// rejected PATCH is a 4xx/5xx whose body is `{ errors: [...] }` — a truthy
// object with NO `ok` field, which `isOk` deliberately reads as SUCCESS ("the
// transport resolved and had nothing to deny"). Returning the body here would
// make every failed preference write look like a success and roll nothing back,
// which is precisely the defect AC 18 exists to close.
// `patch` is keyed on `UserPrefField` rather than on `string`, so a typo'd field
// name is a compile error instead of a PATCH the server quietly ignores.
export async function sendUserPref(
  userId: string,
  patch: Partial<Record<UserPrefField, string>>,
): Promise<unknown> {
  const res = await fetch(userRoute(userId), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(patch),
  })
  return { ok: res.ok }
}

// Same status-not-body contract as `sendUserPref`, and for the same reason:
// `/api/folders/:id` is Payload's REST endpoint, so a refused rename (a name
// clash, since folders are unique on user + name) is a 4xx whose body carries
// no `ok` field. A network throw propagates and the optimistic core catches it.
export async function sendFolderRename(folderId: string, name: string): Promise<unknown> {
  const res = await fetch(folderRoute(folderId), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ name }),
  })
  return { ok: res.ok }
}

// The reads and writes the extracted views need.
//
// Each returns the PARSED BODY and applies no state. Sequencing, staleness
// guards and every `setState` stay in the caller, because they are the caller's
// concerns: `loadUnread` drops a superseded response by comparing a sequence
// number it owns, and `loadOutbox` (whose rule now lives in
// `./readerOutboxLoad.ts`) does BOTH against one dispatch counter it owns: it
// drops a superseded response before writing the list; and it decides, per
// response, whether the in-flight save badge may clear. A superseded response
// clears nothing, because its rows never reached the screen; a rejected one
// still may, because nothing else is coming from it.
// Moving either into this file would move the reader's concurrency rules behind
// the seam, where `/demo`'s fixture adapter would have to reimplement them to
// stay equivalent.

// The unread list. The scope is passed rather than read from anywhere, so this
// function has no opinion about which feed is selected.
//
// ⚠ REJECTS ON A FAILED READ (RVBD #140), and the caller must catch. It used to
// hand a 500's error body to the caller as if it were a page, where the caller's
// `j?.items ?? []` read it as "you have nothing unread" and painted an empty
// list over the user's rows.
export async function fetchUnread(scope: ReadScope): Promise<UnreadPage | null> {
  const query = scope.feed
    ? `feed=${encodeURIComponent(scope.feed)}`
    : scope.folder
      ? `folder=${encodeURIComponent(scope.folder)}`
      : ''
  const params = query ? `?${query}` : ''
  const res = await fetch(`/app-reader/unread${params}`, { credentials: 'include' })
  return jsonOrThrow<UnreadPage>(res)
}

/**
 * Recently Read: items with `readAt` set, newest-first.
 *
 * ⚠ REJECTS ON A FAILED READ (RVBD #142), and the caller must catch. A failure
 * used to resolve as a body whose `items` was absent, which the view painted as
 * an empty history: the user was told they had read nothing, which is the same
 * screen a brand-new account gets. Recently Read is the record of what the
 * reader has already done with the user's items, so a failure that reads as
 * "nothing" is a claim about their history that nobody made.
 */
export async function fetchRecentlyRead(): Promise<{ items?: unknown[] } | null> {
  const res = await fetch('/app-reader/recently-read', { credentials: 'include' })
  return jsonOrThrow<{ items?: unknown[] }>(res)
}

/**
 * The outbox view's own read: the session-authenticated list of this user's
 * saves, each with a derived status and its item title + feed joined on.
 *
 * ⚠ REJECTS ON A FAILED READ (RVBD #141), and `runOutboxLoad` catches. This is
 * the read RVBD #67 is named after. `/app-reader/outbox` answers
 * `{ ok: false, error: 'unauthorized' }` with status 401 on an expired session,
 * and that body used to reach `runOutboxLoad`'s SUCCESS handler, where
 * `Array.isArray(j?.items) ? j.items : []` turned it into an empty page: the
 * reader painted an empty outbox over the user's real rows, cleared every
 * in-flight save badge entry, and answered `true` for a load that never
 * happened.
 *
 * ⚠ AN EMPTY 2xx REJECTS TOO, and this is the SECOND helper to refuse the
 * wrapper's `null`, for the reason `fetchCurrentUser` states about the session.
 * Resolving it would have been a regression this ticket INTRODUCED rather than
 * closed: a truncated 200 used to reach `res.json()` and reject, so the load
 * took its failure path and the rows survived, while `null` reaches the SUCCESS
 * handler, where `Array.isArray(j?.items)` reads it as an empty page and paints
 * it over them. A body this read cannot see is not an answer about the outbox.
 */
export async function fetchOutbox(): Promise<{ items?: OutboxSave[] }> {
  const res = await fetch('/app-reader/outbox', { credentials: 'include' })
  const body = await jsonOrThrow<{ items?: OutboxSave[] }>(res)
  if (!body) throw new HttpError(res.status, '', `Outbox response had no body (status ${res.status})`)
  return body
}

/**
 * Every folder the user owns — the move-to destinations, which is a different
 * set from the unread read's grouping (that one lists only folders currently
 * holding a subscribed feed).
 *
 * ⚠ REJECTS ON A FAILED READ (RVBD #142), and `loadFolders` catches for all
 * eleven of its call sites. A failure used to resolve as a body with no `docs`,
 * which the caller mapped to an EMPTY destination list: the move-to menu opened
 * with nowhere to move a feed to, and said nothing. The user reads that as
 * "I have no folders" and makes a new one, which is a real folder created
 * because of a transient read failure.
 *
 * ⚠ THE CATCH BELONGS IN `loadFolders`, NOT AT EACH OF ITS CALLERS. Several of
 * them sit inside `Promise.all`, where one rejection rejects the whole batch and
 * takes an unrelated unread refresh down with it, and two are bare `void`
 * calls, where a rejection is an unhandled promise. One catch at the single
 * `fetchAllFolders` call site covers every one of them.
 */
export async function fetchAllFolders(): Promise<{ docs?: unknown[] } | null> {
  const res = await fetch('/api/folders?limit=200&sort=name', { credentials: 'include' })
  return jsonOrThrow<{ docs?: unknown[] }>(res)
}

// The action bar's Mark-all-read.
//
// ⚠ RESOLVES TO `null` ON ANY FAILURE, and the caller depends on that exact
// value. Its Undo has THREE outcomes and collapsing the last two is how it once
// told users their items were back when they were not: `null` means the
// mark-all's own outcome is UNKNOWN (the network dropped, or the body was not
// JSON, and the server may well have committed the mark), which is different
// from a reply carrying an empty `markedIds`. So the `.catch` lives HERE rather
// than at the call site, and it must stay.
//
// ⚠ THE WRAPPER GOES INSIDE THAT CATCH (RVBD #140), and the `null` contract is
// deliberately unchanged. A non-2xx body PARSES, so without the wrapper a 500
// answering `{}` reaches Undo as an outcome it reads as known-and-empty. Inside
// the catch, the wrapper's throw maps to `null`, which is what "unknown" means
// here already.
export async function sendMarkAll(scope: ReadScope): Promise<{ markedIds?: unknown } | null> {
  return fetch('/app-items/mark-all', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ ...scope, action: 'read' }),
  })
    .then((r) => jsonOrThrow<{ markedIds?: unknown }>(r))
    .catch(() => null)
}

// Mark-all's Undo.
//
// ⚠ Returns the raw parsed body or `null`, and BOTH halves matter to the caller.
// The route answers 200 even when its chunked write silently drops per-item
// failures, so it reports how many it actually restored: a short count is a
// PARTIAL undo and must not be announced as a whole one. `null` covers both a
// rejected request and a non-2xx reply, which the caller treats as "not
// restored".
export async function sendMarkAllUndo(itemIds: unknown[]): Promise<{ restored?: unknown } | null> {
  const res = await fetch('/app-items/mark-all', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ action: 'undo', itemIds }),
  }).catch(() => null)
  if (!res?.ok) return null
  return res.json().catch(() => null)
}

// Retry an errored save: clear its `syncError` through the owner-scoped Payload
// REST PATCH. This does NOT re-trigger delivery — an un-acked save was never
// removed from the bridge client's pending set, so the client already retries it
// on its next poll; clearing the error just returns the reader's badge to
// pending. Swallows its own failure, exactly as the call site did.
export async function clearSaveSyncError(saveId: string): Promise<void> {
  await fetch(`/api/saves/${saveId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ syncError: null }),
  }).catch(() => null)
}

// Remove a save from the outbox: deletes the Save doc, owner-scoped. Swallows
// its own failure, exactly as the call site did, because the optimistic drop has
// already happened and the reload reconciles.
export async function deleteSave(saveId: string): Promise<void> {
  await fetch(`/api/saves/${saveId}`, { method: 'DELETE', credentials: 'include' }).catch(() => null)
}

// The Undo behind "Removed from outbox": recreates the save from its item and
// why-line, down the same `/app-save` path that first created it so the markdown
// re-renders.
//
// ⚠ REPORTS THE HTTP STATUS, NOT THE BODY, and that is NOT what `sendSave` two
// screens up does with the same route. Preserved deliberately rather than
// reconciled: this phase claims zero visible change, and the two contracts are
// genuinely different today. Recorded so the difference reads as known rather
// than as an oversight — `/app-save` answers 200 with `{ ok: false }` for a
// rejected request, so this path treats such a reply as success where `sendSave`
// would not. Closing that gap is a behaviour change and belongs to whichever
// phase owns the outbox view's error handling, with its own gate.
// `itemId` is `string | null` because the outbox row's is, and the call site is
// inside a callback where TypeScript cannot carry its `save.itemId ?` guard.
// Widening here rather than asserting at the call site keeps the serialized body
// byte-identical to what this path sent before the move.
export async function resaveFromOutbox(itemId: string | null, why: string): Promise<{ ok: boolean } | null> {
  const res = await fetch(SAVE_ROUTE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ itemId, why }),
  }).catch(() => null)
  return res ? { ok: res.ok } : null
}

/**
 * The article sheet's open: records the open and returns the extracted article.
 *
 * ⚠ REJECTS ON A FAILED READ (RVBD #142), and the sheet maps the rejection to
 * the SAME `failed` content state it already had. The two halves of that
 * sentence are the whole change, because the sheet was already half-right: a
 * body that PARSED but carried no `status: 'ok'` degraded correctly, and a body
 * that did NOT parse rejected inside a handler nothing awaited, so the sheet sat
 * on "Loading…" for the rest of the session with no way out but closing it.
 * A 500 answering an HTML error page is exactly that case.
 *
 * The wrapper collapses both into one throw, which is why the call site needs
 * one catch and not two.
 */
export async function openItemContent(itemId: string): Promise<{ status?: string; html?: string } | null> {
  const res = await fetch(`/app-items/${itemId}/open`, { method: 'POST', credentials: 'include' })
  return jsonOrThrow<{ status?: string; html?: string }>(res)
}

// The requests behind the four views RVBD #116 extracted: settings, account,
// API tokens and capture templates.
//
// Same rule as the reads above. Each returns the PARSED BODY or the status and
// applies no state, because the sequencing that surrounds these is the caller's:
// `reloadPref` drops a stale answer by comparing a write counter it owns, and
// `loadSettings` decides what an ABSENT capture-template row means for the
// editor's contents. Moving either here would put a reader rule behind the seam.

/**
 * The reply to `/api/users/me`, as the reader reads it.
 *
 * ⚠ `user` ABSENT AND `user` NULL BOTH MEAN "no session", and only a SUCCESSFUL
 * reply may be read that way at all (RVBD #140). A failed read throws, so no
 * caller can mistake an error body's missing `user` for a signed-out user.
 *
 * `layout` is `unknown` on purpose, and it is the one field that is not typed to
 * its state. Real user documents still hold retired layout values, and
 * `coerceLayout` is what decides; typing it as `Layout` would promise the caller
 * that a retired value cannot arrive, which is exactly the promise that once
 * killed the reader a second after a correct first paint.
 */
export type CurrentUserResponse = {
  user?: {
    id: string | number
    theme?: ThemePref | null
    layout?: unknown
    density?: Density | null
    defaultMode?: Mode | null
    passkeyPromptDismissed?: boolean | null
    passkeyPromptDeferred?: boolean | null
  } | null
}

/**
 * The current user, off Payload's `/api/users/me`.
 *
 * ⚠ NO `.catch`, and the two call sites are why. The mount effect wants a
 * rejection to propagate (a failed bootstrap must not paint a half-populated
 * reader), and `reloadPref` wants it swallowed to `null` (a failed re-read is a
 * no-op, because the preference already saved). Those are opposite contracts, so
 * the one that needs the catch keeps it at its own call site and this function
 * stays neutral. `clearSaveSyncError` two screens up swallows for the opposite
 * reason: it has exactly one caller.
 *
 * ⚠ A 401 REJECTS HERE, it does not resolve to a signed-out user (RVBD #140).
 * This read's answer decides a redirect to `/login`, and a transient 401 signing
 * the user out is the bug the wrapper exists to end. The mount call site
 * redirects on exactly one condition: this promise RESOLVES and carries no user.
 *
 * ⚠ AN EMPTY BODY REJECTS TOO, and this is the ONE helper that refuses the
 * wrapper's `null`. Everywhere else `null` is a success with nothing to report,
 * which is why the wrapper resolves it. Here the caller reads "no user" off the
 * body and signs the user out, so a truncated 200 is the redirect bug wearing a
 * different status code. A body this read cannot see is not an answer about the
 * session.
 */
export async function fetchCurrentUser(): Promise<CurrentUserResponse> {
  const res = await fetch('/api/users/me', { credentials: 'include' })
  const body = await jsonOrThrow<CurrentUserResponse>(res)
  if (!body) throw new HttpError(res.status, '', `Current-user response had no body (status ${res.status})`)
  return body
}

/**
 * The two flags the account view's passkey prompt writes, either alone or
 * together.
 *
 * ⚠ A NAMED PAIR RATHER THAN `Record<string, boolean>`, because the caller
 * already branches on which key is present (`'passkeyPromptDismissed' in
 * patch`), and only these two keys are ever legal. A wider type let a
 * mistyped key reach `/api/users/:id` as a silently ignored field, which
 * Payload answers 2xx to, so the prompt would paint as dismissed and return on
 * the next load.
 */
export type PasskeyPromptFlags = Partial<{
  passkeyPromptDismissed: boolean
  passkeyPromptDeferred: boolean
}>

/**
 * The account view's passkey-prompt flags: `passkeyPromptDismissed` and
 * `passkeyPromptDeferred`, through the same user document `sendUserPref` writes.
 *
 * ⚠ REPORTS THE HTTP STATUS, NOT THE BODY, for the reason `sendUserPref` states:
 * `/api/users/:id` is Payload's REST endpoint, so a refused PATCH is a 4xx whose
 * body carries no `ok` field.
 *
 * ⚠ SERVER-FIRST, and deliberately NOT converted to the optimistic helper. The
 * caller paints only after a 2xx, which is the contract this preserves: a
 * prompt that reappears because the write was refused is correct, and an
 * optimistic dismissal that rolls back would flash the banner the user just
 * dismissed. `readerRoutePaths.ts` records the same fact about this route.
 */
export async function sendPasskeyPromptFlag(
  userId: string,
  patch: PasskeyPromptFlags,
): Promise<{ ok: boolean }> {
  const res = await fetch(userRoute(userId), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
    credentials: 'include',
  })
  return { ok: res.ok }
}

/**
 * The API-tokens view's list: this user's tokens, newest-first. The limit is 100
 * rather than Payload's default 10 because the view renders the whole list with
 * no pagination control, so anything the query drops is unreachable on screen.
 *
 * ⚠ REJECTS ON A FAILED READ (RVBD #142), and `loadTokens` catches. This is the
 * worst of the four to read as data. An empty token list and a failed read
 * render the same screen, and that screen is the one a user checks to find out
 * whether a credential is still live: "no tokens" reads as "my token is gone",
 * which is a thing a user acts on by minting a replacement.
 */
export async function fetchApiTokens(): Promise<{ docs?: unknown[] } | null> {
  const res = await fetch('/api/api-tokens?limit=100&sort=-createdAt', { credentials: 'include' })
  return jsonOrThrow<{ docs?: unknown[] }>(res)
}

/** One saved capture template, as the editor reads it off the list body. */
export type CaptureTemplateDoc = {
  id: string
  body: string
  filenamePattern: string
  contentTokenNudge?: boolean | null
}

/**
 * The capture-template editor's read. `limit=1` because the collection is unique
 * on user, so the user owns at most one row; NO row is a real state the caller
 * renders the built-in defaults for, which is why this returns the list body
 * rather than the document.
 *
 * ⚠ REJECTS ON A FAILED READ (RVBD #141), and the difference between the two
 * empty-looking answers is the whole ticket. An EMPTY `docs` really does mean
 * "you never saved a template" and the editor is right to offer the defaults for
 * it. A FAILED read says nothing of the kind, and reading it that way was silent
 * data loss: the editor loaded the defaults AND dropped the saved row's id, so
 * the user's next Save POSTed a NEW row carrying the defaults over their own
 * template. A rejection is what keeps those two apart.
 */
export async function fetchCaptureTemplate(): Promise<{ docs?: CaptureTemplateDoc[] } | null> {
  const res = await fetch(`${captureTemplateRoute()}?limit=1`, { credentials: 'include' })
  return jsonOrThrow<{ docs?: CaptureTemplateDoc[] }>(res)
}

// The capture-template editor's save: PATCH when the user already has a row,
// POST when they do not. `patch` is passed already built, because the rule that
// puts `contentTokenNudge: false` in it is the same rule the caller applies to
// its own state in the next line, and splitting the pair is how the two drift.
//
// ⚠ REJECTS ON A REFUSED WRITE (RVBD #141). This is Payload's REST endpoint, so
// a refused write is a real 4xx whose body is `{ errors: [...] }`, so the
// STATUS is the evidence, and the caller used to announce "Saved." without reading
// either. The 2xx that carries no `doc` is the caller's own check, because it is
// the caller that decides what a reply with nothing in it means for the editor.
//
// ⚠ NOT the status-not-body shape `sendUserPref` uses for the same kind of
// endpoint. That one reports to the optimistic core, which needs a value rather
// than a throw; this one reports to a panel the user is looking at, so the
// caller wants the document on success and a `catch` on failure.
export async function saveCaptureTemplate(
  templateId: string | null,
  patch: { body: string; filenamePattern: string; contentTokenNudge?: boolean },
): Promise<{ doc?: { id?: string } } | null> {
  const res = await fetch(captureTemplateRoute(templateId), {
    method: templateId ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(patch),
  })
  return jsonOrThrow<{ doc?: { id?: string } }>(res)
}

// "Keep mine": clears the content-token nudge so it stops being permanent
// furniture. Reports nothing and swallows nothing, exactly as the call site did
// — the caller has already cleared the flag locally, and the next read of the
// panel reconciles.
export async function sendContentTokenNudgeDismissal(templateId: string): Promise<void> {
  await fetch(captureTemplateRoute(templateId), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ contentTokenNudge: false }),
  })
}
