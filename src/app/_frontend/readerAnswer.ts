// What an answer to the reader's list read may change on screen, decided in one place.
// Free of React and the DOM, so every case has a test. `reader.tsx` keeps the marks and
// writes the result.
//
// THE PROBLEM (riverbed#125). The page carries the first 100 articles and the full list
// follows, so on a slow connection the reader marks articles while that list is on its
// way. The server may have answered before it had such a mark, or after.
//
// THE RULE. The ANSWER says which one it was, never the order of the requests. The
// server reads the read states once and takes the list and the counts from that one
// read, so an article that is in the list was counted as unread and one that is missing
// was not. A mark the answer was given without is applied to it again. A mark it was
// given with needs nothing, so a mark too many in `marks` does no harm.
//
// It sits outside `reader/` because `/demo` has no list read. See the header of
// `readerSelectionAdvance.ts` for that rule.

import { compareUnreadOrder } from '../../lib/unreadOrder'
import type { FolderRow, UnreadItem } from './reader/adapter'
import { mergeReload } from './readerReload'

/** A mark that was made, or still on its way, after the newest list read was sent. */
export type LateMark = {
  /** The article, when the reader had it. */
  row: UnreadItem | undefined
  /** What the reader made of it last. */
  read: boolean
  /** The mark took the article out of the list. */
  removed: boolean
}

const withCounts = (tree: FolderRow[], countOf: (feedId: string, unread: number) => number): FolderRow[] =>
  tree.map((folder) => {
    const feeds = folder.feeds.map((feed) => ({ ...feed, unreadCount: Math.max(0, countOf(feed.feedId, feed.unreadCount)) }))
    return { ...folder, feeds, folderUnread: feeds.reduce((sum, feed) => sum + feed.unreadCount, 0) }
  })

const countsIn = (tree: FolderRow[]) => new Map(tree.flatMap((f) => f.feeds.map((feed) => [feed.feedId, feed.unreadCount] as const)))

/** `tree` with the unread counts of `counted`. A feed that `counted` does not have keeps its own. */
export const withCountsOf = (tree: FolderRow[], counted: FolderRow[]): FolderRow[] => {
  const counts = countsIn(counted)
  return withCounts(tree, (feedId, unread) => counts.get(feedId) ?? unread)
}

export const unreadIn = (tree: FolderRow[]) => tree.reduce((sum, folder) => sum + folder.folderUnread, 0)

/**
 * @param shown   the list and the sidebar as they are now.
 * @param answer  what the server sent. A feed or a folder is answered without `folders`.
 * @param marks   by article id.
 * @param refresh the reader asked for a clean list: the read articles go.
 * @param capped  the answer stopped at the server's limit. See `mergeReload`.
 * @param stays   whether a row the server did not send stays anyway.
 * @returns `heldBack` is what the server still sent as unread and the reader has read.
 *          The caller puts such a row back when its mark fails.
 */
export function settleAnswer({
  shown,
  answer,
  marks,
  refresh,
  capped,
  stays,
}: {
  shown: { items: UnreadItem[]; folders: FolderRow[] }
  answer: { items: UnreadItem[]; folders: FolderRow[] | null }
  marks: ReadonlyMap<string, LateMark>
  refresh: boolean
  capped: boolean
  stays: (row: UnreadItem) => boolean
}): { items: UnreadItem[]; folders: FolderRow[] | null; heldBack: UnreadItem[] } {
  const goes = ({ id }: UnreadItem) => {
    const mark = marks.get(id)
    return Boolean(mark?.read && (refresh || mark.removed))
  }
  const madeUnread = ({ id }: UnreadItem) => marks.get(id)?.read === false
  const rows = answer.items.filter((row) => !goes(row))
  const items = mergeReload(shown.items, rows, (row) => madeUnread(row) || (!refresh && stays(row)), capped && !refresh)
  const heldBack = answer.items.filter(goes)
  if (!answer.folders) return { items, folders: null, heldBack }

  const sent = new Set(answer.items.map((row) => row.id))
  const last = capped ? answer.items.at(-1) : undefined
  const change = new Map<string, number>()
  const unknown = new Set<string>()
  for (const [id, { row, read }] of marks) {
    if (!row) continue
    const add = (by: number) => change.set(row.feedId, (change.get(row.feedId) ?? 0) + by)
    if (sent.has(id)) {
      if (read) add(-1)
    } else if (last && compareUnreadOrder(last, row) <= 0) {
      // Past the end of a capped list, being missing says nothing.
      unknown.add(row.feedId)
    } else if (!read) add(1)
  }
  if (change.size === 0 && unknown.size === 0) return { items, folders: answer.folders, heldBack }

  const onScreen = countsIn(shown.folders)
  const folders = withCounts(answer.folders, (feedId, unread) =>
    unknown.has(feedId) ? (onScreen.get(feedId) ?? unread) : unread + (change.get(feedId) ?? 0),
  )
  return { items, folders, heldBack }
}
