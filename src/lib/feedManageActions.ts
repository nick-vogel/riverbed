// Shared per-subscription management operations (AC 16): rename, move to
// folder, refresh, unsubscribe. Both the sidebar's hover affordance
// (reader.tsx) and the Manage Feeds panel (feeds.tsx) call these — same
// endpoints, same shapes, so the two entry points can never drift.

// The route text still exists ONCE, and this module still builds every request
// from it, so the optimistic-mutation coalescing key and the request it guards
// cannot drift apart. What changed (demo-parity phase 1, step 3) is the
// DIRECTION of that single declaration: it moved to
// `src/app/_frontend/readerRoutePaths.ts` and is imported here.
//
// It had to move, and the reason is measured rather than aesthetic. This module
// performs four `fetch` calls. While it also OWNED the route string, every
// consumer that wanted only the string imported the whole module and inherited
// its network edge, so `scripts/measure-module-graph.mjs` reported the key
// builders as reaching the network transitively. Pointing the import this way
// round cuts that edge at its source.
//
// Deliberately NOT re-exported. A re-export would leave two import paths for one
// value, and the next person to need it would pick whichever they happened to
// see, which is how the single declaration site quietly stops being single.
import { subscriptionRoute } from '../app/_frontend/readerRoutePaths'

export async function renameSubscription(subscriptionId: string, title: string): Promise<boolean> {
  const res = await fetch(subscriptionRoute(subscriptionId), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    // Empty string clears the override (falls back to the Feed's own title).
    body: JSON.stringify({ title: title.trim() || null }),
  })
  return res.ok
}

export async function moveSubscriptionFolder(subscriptionId: string, folderId: string | null): Promise<boolean> {
  const res = await fetch(subscriptionRoute(subscriptionId), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ folder: folderId }),
  })
  return res.ok
}

export async function unsubscribeFeed(subscriptionId: string): Promise<boolean> {
  const res = await fetch(subscriptionRoute(subscriptionId), {
    method: 'DELETE',
    credentials: 'include',
  })
  return res.ok
}

// `refreshDenied` means RIVERBED refused this refresh tap through its own
// inbound limiter on /app-feeds/:id/refresh. It is NOT an upstream rate limit:
// that is the feeds doc's `rateLimitedAt`, written by the scheduled poll alone.
// The two shared a single name until Phase 1 of the Reddit rate-limit spec,
// which put two unrelated concepts under one identifier in one 200-line file.
type RefreshResult = { ok: boolean; newItems?: number; refreshDenied?: boolean }

export async function refreshFeedNow(feedId: string): Promise<RefreshResult> {
  const res = await fetch(`/app-feeds/${feedId}/refresh`, { method: 'POST', credentials: 'include' })
  if (res.status === 429) return { ok: false, refreshDenied: true }
  // A proxy answers an error with an HTML page, which is a failed refresh.
  const json = await res.json().catch(() => null)
  return { ok: Boolean(json?.ok) && json.outcome !== 'failed', newItems: json?.newItems }
}
