// The optimistic mutations' PURE half: coalescing keys, their field types, the
// response shape, and the two reconcilers. No `fetch`, no route file, no
// environment read — so a manifest module may import this and still satisfy
// AC 4(a).
//
// This is one third of the split of `reader/mutationTransports.ts`
// (demo-parity phase 1, step 3). The other two are
// `../readerRoutePaths.ts`, which owns the route strings, and
// `../readerServerAdapter.ts`, which owns the requests. That file did all three
// jobs, which was fine while `reader.tsx` was its only consumer and stops being
// fine the moment the reading surface becomes modules: a row that needs
// `markKey` would otherwise import a module that performs `fetch`, and the graph
// is measured transitively, so the row would report as reaching the network
// whether or not it ever called anything.
//
// Keys are built from the route CONSTANTS rather than from a local copy of the
// path, which is the property this file must not lose. `reader.tsx` once built
// its key from its own template string, and the AC 7 gate deliberately cannot
// see one of those (it matches the exact quoted literal), so a drift between the
// key and the request it guards would have gone unnoticed by every check.

import type { ItemState } from '@/payload-types'

import { compareUnreadOrder, type OrderedRow } from '../../../lib/unreadOrder'
import { folderRoute, MARK_ROUTE, SAVE_ROUTE, subscriptionRoute, userRoute } from '../readerRoutePaths'

// Declared beside the key rather than in `reader.tsx` so the transport that
// builds the request body and the component that chooses the action agree on one
// type, without `reader.tsx` having to export anything back.
//
// THREE values, not four. `'save'` is a server-side `ItemStateAction` reachable
// only through `POST /app-save`; it is deliberately absent from the mark route's
// whitelist (`ROUTE_ACTIONS` in `src/app/app-items.mark.ts`) and never reaches
// the client `mark()`.
export type MarkAction = 'read' | 'undo' | 'unread'

// Route + entity id. The field group is constant for marks, so it adds nothing
// here — but never the route alone, or a read on item A would suppress a read
// on item B.
export const markKey = (itemId: string): string => `${MARK_ROUTE}:${itemId}`

// Route + entity id, built from the same constant as the request. The field
// group is constant for saves — a save writes one thing.
export const saveKey = (itemId: string): string => `${SAVE_ROUTE}:${itemId}`

// What `/app-save` answers on success. Declared beside the key rather than at
// the call site so `reader.tsx` reads the response through one named type rather
// than indexing an `any`.
export type SaveResponse = {
  ok: boolean
  // `state` is the route echoing back an `ItemState` doc, so its shape comes
  // from the GENERATED types rather than being re-declared here. The `save`
  // half has no generated counterpart — it is a route DTO assembled in
  // `app-save.ts`, not a collection doc — so it stays hand-written.
  state?: Pick<ItemState, 'readAt'>
  save?: { id: string; usedFallbackTemplate?: boolean }
}

// The four preferences share ONE route and ONE entity id, so the key needs its
// field group as well. Keyed on route + id alone, a density change would
// serialize behind an in-flight theme change and the second control would sit
// visibly behind the first for a whole round trip.
export type UserPrefField = 'theme' | 'layout' | 'density' | 'defaultMode'

export const userPrefKey = (userId: string, field: UserPrefField): string => `${userRoute(userId)}:${field}`

// ⚠ Feed RENAME and feed MOVE share a route AND an entity id, so the field
// group is the only thing keeping them apart. Keyed on route + id alone, a
// drag-drop move would queue behind an in-flight rename and the feed would sit
// visibly in the wrong folder until the rename's round trip finished.
type SubscriptionField = 'title' | 'folder'

export const subscriptionKey = (subscriptionId: string, field: SubscriptionField): string =>
  `${subscriptionRoute(subscriptionId)}:${field}`

export const folderNameKey = (folderId: string): string => `${folderRoute(folderId)}:name`

// Puts a row back into the unread list when its mark failed, reconciled against
// the CURRENT list rather than restoring a snapshot over the top of it (AC 9).
//
// **`listReplaced` is the whole reconciliation, and it is a FACT the caller
// supplies rather than something inferred from the list's shape.** Two earlier
// versions both tried to infer it, and both lost rows in the same sequence:
//
//   1. "current must equal what I left behind" — with A, B and C listed and
//      marks on A and B both failing, A's rollback saw `[C]` where it expected
//      `[B, C]`, concluded the list had been replaced, and declined. A vanished
//      from a list its own mark had failed to leave.
//   2. "current must be a SUBSEQUENCE of what I left behind" — fixes A and
//      loses B instead, in the mirror image of the same run: once A is back,
//      B's rollback sees `[A, C]`, and A is a row B's snapshot never had.
//
// Both were coin flips on response order, which is exactly why a single-row
// browser gate could not see either. Shape cannot distinguish "a refetch
// replaced this list" from "another mutation removed a row from it", because
// the two produce identical shapes. So the caller passes the answer: it holds a
// generation counter that every OTHER writer of the list bumps, and compares it
// across the mutation. Order-independent, and it needs no scan.
//
// The removed row is SPLICED into `current` rather than `snapshot` being
// returned wholesale, so a refetch that replaced every row object with a fresh
// one carrying the same id keeps its fresher titles and summaries.
export function restoreRemovedRow<T extends { id: string } & OrderedRow>(
  current: T[],
  snapshot: T[],
  itemId: string,
  listReplaced: boolean,
): T[] {
  // Someone else owns this list now — a refetch, the background probe, a scope
  // change, mark-all, a save. Reinserting into it is worse than not rolling
  // back at all.
  if (listReplaced) return current
  if (current.some((row) => row.id === itemId)) return current

  const removed = snapshot.find((row) => row.id === itemId)
  if (!removed) return current

  // **The position comes from the list's ONE definition of its own order**
  // (`src/lib/unreadOrder.ts`), not from an ordering rule written here. This
  // function got the order wrong four times in four review rounds — by relative
  // position, then by undated rows, then by ties — every time because it
  // re-derived a contract that already existed, analysed and verified, in prose.
  // It now holds no ordering opinion at all: it asks the comparator.
  //
  // Snapshot-relative position cannot work and is not attempted. Two rows
  // removed at different moments have disjoint snapshots, and neither records
  // their order relative to the other.
  let insertAt = current.findIndex((row) => compareUnreadOrder(removed, row) < 0)
  if (insertAt === -1) insertAt = current.length
  return [...current.slice(0, insertAt), removed, ...current.slice(insertAt)]
}

// The sidebar unread count's arithmetic, extracted as a pure function so it can
// be unit-tested and so the call site cannot get it subtly wrong again.
//
// The bug this replaces: `const wasRead = Boolean(stateById[itemId]?.readAt)`
// read from a STALE CLOSURE inside an async body, so a second mark that landed
// while the first was in flight computed its delta from the state as it was
// before either had applied, and the count drifted. Making the arithmetic pure
// is only half the fix — the call site must also read `wasRead` at apply time
// from the live `stateByIdRef` mirror rather than from the render's closure.
// A test that drives a fake counter through the helper does NOT prove the
// closure is gone; this function plus the apply-time read is what does.
export function markCountDelta(wasRead: boolean, action: MarkAction): number {
  // A repeat mark, or a re-fired River auto-mark, must not double-count: the
  // delta is guarded by the prior state, not by the action alone.
  if (action === 'read') return wasRead ? 0 : -1
  // `undo` and `unread` have identical server effect. They differ on the client
  // (undo also clears the `justMarked` badge), which is why they are distinct
  // INTENTS, but their count arithmetic is the same.
  return wasRead ? 1 : 0
}
