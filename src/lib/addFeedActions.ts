// Step 5 (AC 13): client-side add-feed + OPML-import helpers, shared by the
// reader's inline Add Feed dialog. All reuse existing endpoints — no new
// backend: `/app-feeds/add` for the URL path, `/api/folders` (Payload REST,
// `ownerOnly`-scoped) for folder create, `/app-feeds/import-opml` +
// polling `/api/opml-imports/:id` for the OPML path.
//
// Both write paths now hand off to a background job and are drained by a poll,
// so the two are the same shape: `addFeed` + `pollFeedAdd` for one URL,
// `importOpml` + `pollOpmlImport` for a file.

import { moveSubscriptionFolder } from './feedManageActions'
import { op } from './op'
import { DROPPED_REQUEST_MESSAGE } from './droppedRequest'

// The enqueue half only. `/app-feeds/add` no longer fetches the feed inside the
// request: it creates a `feed-adds` doc, queues the `addFeed` task and answers
// with the doc's id. The subscription itself arrives through `pollFeedAdd`.
export async function addFeed(
  url: string,
  postLimit?: number,
): Promise<{ ok: boolean; addId?: string; error?: string }> {
  // NEVER REJECTS. A dropped request (network down, tab offline) answers like
  // a refused one, because the caller is a toast handler nothing awaits, and a
  // rejection there is a closed dialog followed by no toast at all.
  const res = await fetch('/app-feeds/add', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ url: url.trim(), postLimit }),
  }).catch(() => null)
  if (!res) return { ok: false, error: DROPPED_REQUEST_MESSAGE }
  const json = await res.json().catch(() => ({}))
  if (!res.ok || !json?.ok) return { ok: false, error: json?.error || 'Could not add that feed.' }
  return { ok: true, addId: String(json.addId) }
}

type FeedAddResult = { ok: boolean; subscriptionId?: string; reused?: boolean; error?: string }

/**
 * Drain one background add: poll the `feed-adds` doc until it reports a terminal
 * status, then finish the add.
 *
 * The read is Payload's own REST endpoint on the collection, gated `ownerOnly`,
 * so there is no custom route to keep in step with it (FR-A2), exactly as
 * `pollOpmlImport` reads `/api/opml-imports/:id`.
 *
 * ⚠ THE COMPLETION SIDE EFFECTS LIVE HERE, not in the caller, and the ORDER OF
 * THE TWO BELOW IS THE CONTRACT (FR-B2). `op()?.track('feed_added')` fires
 * BEFORE the folder move: at `done` the feed is already subscribed, so a failed
 * move must not erase the add from analytics. That was `submitUrl`'s behaviour
 * while the add ran inline, and it is preserved rather than re-decided. Pinned
 * by a call-order assertion in `addFeedActions.test.ts`, mutation-controlled by
 * swapping these two statements.
 *
 * `feed_added` stays success-only. Neither the `failed` branch nor the
 * bounded-out return fires anything, and there is no failure event.
 */
export async function pollFeedAdd(
  addId: string,
  {
    folderId = null,
    // 30 × 2s = one minute, which clears the worst case the job can take: three
    // sequential outbound fetches at `FETCH_TIMEOUT_MS = 10_000` for page-URL
    // autodiscovery, plus queue latency. Deliberately tighter than
    // `pollOpmlImport`'s 90, which is draining a whole file of feeds.
    tries = 30,
    intervalMs = 2000,
    onTick,
  }: {
    folderId?: string | null
    tries?: number
    intervalMs?: number
    onTick?: () => void | Promise<void>
  } = {},
): Promise<FeedAddResult> {
  for (let i = 0; i < tries; i++) {
    // A dropped poll is NOT terminal: the job is still running on the server,
    // so it reads as a doc that has not moved yet and the loop keeps going.
    const res = await fetch(`/api/feed-adds/${addId}`, { credentials: 'include' }).catch(() => null)
    const doc = res ? await res.json().catch(() => ({})) : {}

    if (doc?.status === 'done') {
      const subscriptionId = doc.subscriptionId != null ? String(doc.subscriptionId) : undefined
      void op()?.track('feed_added') // telemetry, never awaited: the SDK retries with backoff, and the feed is already added
      if (folderId && subscriptionId) await moveSubscriptionFolder(subscriptionId, folderId)
      return { ok: true, subscriptionId, reused: Boolean(doc.reused) }
    }

    // The server's own reason, verbatim. The caller renders it, so collapsing it
    // into a house string here would put the user back where US-4 started.
    if (doc?.status === 'failed') return { ok: false, error: doc.error }

    // Let the caller refresh the sidebar between polls so the feed appears in
    // the tree as soon as the job subscribes it, rather than at the toast.
    if (onTick) await onTick()
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  return { ok: false, error: 'Adding that feed timed out.' }
}

// Find-or-create a folder by name. Folders are unique on (user, name), so a
// collision means the folder already exists — we resolve it from the caller's
// known list rather than surfacing a duplicate-key error. That list can be out of
// date (an add cancelled after its folder was made), so a refused create asks the
// server for the name before it reports the refusal.
export async function findOrCreateFolder(
  name: string,
  known: { id: string; name: string }[],
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const trimmed = name.trim()
  if (!trimmed) return { ok: false, error: 'folder name required' }
  const existing = known.find((f) => f.name.toLowerCase() === trimmed.toLowerCase())
  if (existing) return { ok: true, id: existing.id }
  const res = await fetch('/api/folders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ name: trimmed }),
  })
  if (!res.ok) {
    const saved = await savedFolderId(trimmed)
    if (saved) return { ok: true, id: saved }
    return { ok: false, error: `Could not create that folder. ${await serverReason(res)}`.trim() }
  }
  const json = await res.json().catch(() => ({}))
  const id = json?.doc?.id ?? json?.id
  return id != null ? { ok: true, id: String(id) } : { ok: false, error: 'Could not create that folder.' }
}

/** The id of the user's folder with exactly this name, or null when there is none or the read fails. */
const savedFolderId = async (name: string): Promise<string | null> => {
  const res = await fetch(`/api/folders?limit=1&depth=0&where[name][equals]=${encodeURIComponent(name)}`, {
    credentials: 'include',
  }).catch(() => null)
  const json = res?.ok ? await res.json().catch(() => null) : null
  const id = json?.docs?.[0]?.id
  return id != null ? String(id) : null
}

/**
 * The server's own explanation of a failed write as one short sentence, or an
 * empty string when the response carries none.
 *
 * **Why this exists.** Every failure mode above used to collapse into the fixed
 * string "Could not create that folder.", and that is what let the
 * folder-creation bug (Asana 1216984828423290) read as a broken feature rather
 * than an access fault: the server was answering 400 "User: This field is
 * required.", the UI reported none of it, and the cause sat in a tenancy hook
 * nobody had reason to suspect. The hook is fixed; swallowing the diagnosis is
 * a SEPARATE defect and would have hidden the next one just as well.
 *
 * Payload's top-level summary is preferred over its nested field message, and
 * that order is deliberate rather than incidental: for the bug above the nested
 * message reads "This field is required." with no clue WHICH field, while the
 * summary reads "The following field is invalid: User" and points straight at
 * it. The nested one is the fallback for shapes that carry no summary.
 */
export const serverReason = async (res: Response): Promise<string> => {
  const body = await res.json().catch(() => null)
  const first = Array.isArray(body?.errors) ? body.errors[0] : null
  const message = first?.message ?? first?.data?.errors?.[0]?.message
  return typeof message === 'string' && message.length > 0 ? message : ''
}

export type OpmlReport = { created: number; reused: number; skipped: number }

/**
 * The one sentence the OPML import toast says, derived from the report alone.
 *
 * **Why it says so little.** The toast used to claim "N already subscribed" from
 * `report.reused`, and that claim was false in the common case. `reused` counts
 * whether the SHARED feed document already existed in the database, not whether
 * THIS user had subscribed to it before. A first-time importer of a popular feed
 * was told they were already subscribed to something they had never seen. The
 * count of feeds added was dropped with it, because the same tally splits
 * created and reused along a boundary the user cannot observe, so "N added"
 * undercounts an import whose feeds happened to exist already.
 *
 * What is left is the only figure the report states about the user: the rows
 * that were skipped. `created` and `reused` stay on `OpmlReport` and are still
 * returned by `pollOpmlImport`, because the import doc records them; they are
 * simply not spoken. This function reads neither, at any value.
 *
 * Pure: synchronous, no fetch, no toast, no analytics, never throws, and always
 * returns a string.
 */
export const formatOpmlImportSummary = (
  report: OpmlReport,
  opts?: { redrawFailed?: boolean },
): string => {
  const { skipped } = report
  // Exactly one segment, never a joined list. The skipped count replaces the
  // base sentence rather than being appended to it.
  const base = skipped ? `Import complete: ${skipped} skipped.` : 'Import complete.'
  return opts?.redrawFailed ? `${base} Refresh to see them.` : base
}

export async function importOpml(
  opml: string,
  postLimit?: number,
): Promise<{ ok: boolean; importId?: string; error?: string }> {
  // Same rule as `addFeed`: a dropped request answers like a refused one.
  const res = await fetch('/app-feeds/import-opml', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ opml, postLimit }),
  }).catch(() => null)
  if (!res) return { ok: false, error: DROPPED_REQUEST_MESSAGE }
  const json = await res.json().catch(() => ({}))
  if (!res.ok || !json?.ok) return { ok: false, error: json?.error || 'Import failed.' }
  return { ok: true, importId: String(json.importId) }
}

// The import runs as a background job; poll the import doc until it reports
// `done`, then hand back the created/reused/skipped tallies.
export async function pollOpmlImport(
  importId: string,
  {
    tries = 90,
    intervalMs = 2000,
    onTick,
  }: { tries?: number; intervalMs?: number; onTick?: () => void | Promise<void> } = {},
): Promise<{ ok: boolean; report?: OpmlReport; error?: string }> {
  for (let i = 0; i < tries; i++) {
    // A dropped poll is not terminal; see `pollFeedAdd`.
    const res = await fetch(`/api/opml-imports/${importId}`, { credentials: 'include' }).catch(() => null)
    const doc = res ? await res.json().catch(() => ({})) : {}
    if (doc?.status === 'done') {
      return {
        ok: true,
        report: { created: doc.created ?? 0, reused: doc.reused ?? 0, skipped: doc.skipped ?? 0 },
      }
    }
    // Let the caller refresh the sidebar between polls so imported feeds stream
    // into the tree while the job is still running.
    if (onTick) await onTick()
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  return { ok: false, error: 'Import timed out.' }
}
