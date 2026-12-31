// The sidebar's folder/feed tree and the pure reconcilers that repaint it.
//
// These live OUTSIDE `reader.tsx` for the same reason `restoreRemovedRow` and
// `markCountDelta` do: they are pure functions with real branching, they are the
// thing an optimistic rename or move actually changes, and a browser gate can
// only ever exercise the one path it happens to drive. `withFeedMoved` alone has
// six branches and the AC 20 gate covers one of them; nothing in any gate reads
// a folder's unread badge at all, so the whole `folderUnread` arithmetic was
// unasserted while it lived in the component.
//
// Every reconciler here RECONCILES against the list it is handed rather than
// restoring a captured copy over the top of it, which is AC 9's rule applied to
// the sidebar: a rollback can arrive after `loadUnread` replaced `folders`
// wholesale, and writing back a stale tree would undo whatever else changed in
// between. Each writes only the one field it owns, and each is a no-op when its
// target is no longer listed.

// `FeedRow`, `FolderRow` and `FolderOption` are DECLARED in `./adapter`, not
// here, and this module imports them back. They are seam shapes: the extracted
// sidebar, the list container and the row all need them, and AC 3 requires the
// shapes to live where every shared module can import them without reaching a
// route file. `FeedRow` and `FolderRow` are re-exported because this module's
// own reconcilers are typed in terms of them and a consumer of `sortFolders`
// should not need two imports. `FolderOption` is NOT: no importer ever took it
// from here, so it stays a local import for `folderNameOf`'s signature.
//
// This is why the AC 1 table does not claim "no imports at all" for this file.
import type { FeedRow, FolderOption, FolderRow } from './adapter'
import { UNGROUPED_FOLDER } from '../../../lib/ungroupedFolder'
export type { FeedRow, FolderRow }

// The key a folder is addressed by everywhere the reader carries a scope: its
// own id, or the UNGROUPED sentinel for the pseudo-folder holding feeds in no
// folder. `null` is NOT that sentinel — it means "no folder filter at all".
//
// Declared here rather than in `reader.tsx` because the extracted sidebar builds
// the key for every row it renders, and a helper declared in the route file
// cannot be imported by a manifest module (AC 3).
export const folderKey = (id: string | null): string => (id ?? UNGROUPED_FOLDER)

// Sidebar ordering (Nick's call): folders A-Z by name, and each folder's feeds
// A-Z by display title, case-insensitive. Ungrouped sorts as "Unsorted".
export const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })

export const sortFolders = (folders: FolderRow[]): FolderRow[] =>
  [...folders]
    .map((f) => ({ ...f, feeds: [...f.feeds].sort((a, b) => byName(a.feedTitle || '', b.feedTitle || '')) }))
    .sort((a, b) => byName(a.folderName || 'Unsorted', b.folderName || 'Unsorted'))

// Re-sorting is part of the paint because the sidebar is ordered by name, so a
// rename that did not re-sort would leave the row in a position the next reload
// immediately moves it out of.
export const withFeedTitle = (folders: FolderRow[], subscriptionId: string, title: string): FolderRow[] =>
  sortFolders(
    folders.map((f) => ({
      ...f,
      feeds: f.feeds.map((s) => (s.subscriptionId === subscriptionId ? { ...s, feedTitle: title } : s)),
    })),
  )

export const feedTitleOf = (folders: FolderRow[], subscriptionId: string): string =>
  folders.flatMap((f) => f.feeds).find((s) => s.subscriptionId === subscriptionId)?.feedTitle ?? ''

export const withFolderName = (folders: FolderRow[], folderId: string, name: string): FolderRow[] =>
  sortFolders(folders.map((f) => (f.folderId === folderId ? { ...f, folderName: name } : f)))

// Reads the folder's current name from whichever store holds it. A folder with
// unread feeds is in `folders`; an empty one exists only in `allFolders`. Asking
// one store alone would capture `''` as the baseline for the other's folders and
// a rollback would then blank the name it was supposed to restore.
export const folderNameOf = (folders: FolderRow[], allFolders: FolderOption[], folderId: string): string =>
  folders.find((f) => f.folderId === folderId)?.folderName ?? allFolders.find((f) => f.id === folderId)?.name ?? ''

// Moves a feed between folder rows. `targetFolderId` null is Unsorted, which is
// the row whose `folderId` is null. The row is REMOVED from wherever it sits and
// inserted into the target, so a move is one operation rather than a delete plus
// an add that could each fail to find their row. The unread counts move with it,
// or the folder headers keep the old arithmetic until the reload lands.
export const withFeedMoved = (
  folders: FolderRow[],
  subscriptionId: string,
  targetFolderId: string | null,
  targetFolderName: string,
): FolderRow[] => {
  const moving = folders.flatMap((f) => f.feeds).find((s) => s.subscriptionId === subscriptionId)
  if (!moving) return folders
  const without = folders.map((f) => {
    if (!f.feeds.some((s) => s.subscriptionId === subscriptionId)) return f
    return { ...f, feeds: f.feeds.filter((s) => s.subscriptionId !== subscriptionId), folderUnread: f.folderUnread - moving.unreadCount }
  })
  // The target row may not exist yet: an empty folder lives only in
  // `allFolders` until something is in it. Created here rather than skipped, or
  // a drop onto an empty folder would paint nothing and read as a rejected drop.
  // Its NAME has to come from the caller, because `mergedFolders` only merges an
  // `allFolders` entry for a folder `folders` does not already have — so a row
  // created here with a blank name would suppress the real one and render the
  // folder nameless until the reload.
  const hasTarget = without.some((f) => f.folderId === targetFolderId)
  const withTarget = hasTarget
    ? without
    : [...without, { folderId: targetFolderId, folderName: targetFolderName, feeds: [], folderUnread: 0 }]
  return sortFolders(
    withTarget.map((f) =>
      f.folderId === targetFolderId ? { ...f, feeds: [...f.feeds, moving], folderUnread: f.folderUnread + moving.unreadCount } : f,
    ),
  )
}

export const withoutFeed = (folders: FolderRow[], subscriptionId: string): FolderRow[] =>
  folders.map((f) => {
    const leaving = f.feeds.find((s) => s.subscriptionId === subscriptionId)
    if (!leaving) return f
    return { ...f, feeds: f.feeds.filter((s) => s !== leaving), folderUnread: f.folderUnread - leaving.unreadCount }
  })

export const feedFolderOf = (folders: FolderRow[], subscriptionId: string): string | null =>
  folders.find((f) => f.feeds.some((s) => s.subscriptionId === subscriptionId))?.folderId ?? null
