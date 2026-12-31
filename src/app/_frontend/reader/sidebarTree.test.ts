// Unit coverage for the sidebar tree's pure reconcilers.
//
// Written because a code review pointed out that the browser gates cover ONE
// path through `withFeedMoved` (a non-null origin to a non-null target) and read
// only the feed's rendered parent folder. Everything else was unasserted:
// the Unsorted (`null`) target, the created-target row, the same-folder move,
// the not-found no-op, and — the one that would actually ship wrong — the whole
// `folderUnread` arithmetic, which no gate in the suite reads at any point.
//
// The concrete defect this closes: if the add branch were `folderUnread + 1`
// instead of `+ moving.unreadCount`, every assertion in
// `gate-optimistic-feeds.mjs` still passes and the sidebar shows a wrong count
// until the next `loadUnread`.
import { describe, expect, it } from 'vitest'

import {
  feedFolderOf,
  feedTitleOf,
  folderNameOf,
  sortFolders,
  withFeedMoved,
  withFeedTitle,
  withFolderName,
  withoutFeed,
  type FeedRow,
  type FolderRow,
} from './sidebarTree'

const feed = (subscriptionId: string, feedTitle: string, unreadCount = 0): FeedRow => ({
  feedId: `feed-${subscriptionId}`,
  subscriptionId,
  feedTitle,
  feedUrl: `https://${subscriptionId}.invalid/f`,
  unreadCount,
})

const folder = (folderId: string | null, folderName: string, feeds: FeedRow[]): FolderRow => ({
  folderId,
  folderName,
  feeds,
  folderUnread: feeds.reduce((total, f) => total + f.unreadCount, 0),
})

const tree = (): FolderRow[] => [
  folder('alpha', 'Alpha', [feed('s1', 'Beta Feed', 3), feed('s2', 'Alpha Feed', 2)]),
  folder('beta', 'Beta', [feed('s3', 'Gamma Feed', 5)]),
  folder(null, '', [feed('s4', 'Loose Feed', 1)]),
]

const namesIn = (folders: FolderRow[], folderId: string | null) =>
  folders.find((f) => f.folderId === folderId)?.feeds.map((s) => s.subscriptionId) ?? null

const unreadIn = (folders: FolderRow[], folderId: string | null) => folders.find((f) => f.folderId === folderId)?.folderUnread

describe('withoutFeed', () => {
  it('takes the feed and its unread articles out of its folder, and nothing else', () => {
    const next = withoutFeed(tree(), 's1')
    expect(namesIn(next, 'alpha')).toEqual(['s2'])
    expect(next.map((f) => [f.folderId, f.folderUnread])).toEqual([['alpha', 2], ['beta', 5], [null, 1]])
  })
})

describe('sortFolders', () => {
  it('orders folders by name and each folder\'s feeds by display title, case-insensitively', () => {
    const sorted = sortFolders([
      folder('b', 'beta', [feed('x', 'Zed'), feed('y', 'alpha')]),
      folder('a', 'Alpha', []),
    ])
    expect(sorted.map((f) => f.folderId)).toEqual(['a', 'b'])
    expect(sorted[1].feeds.map((s) => s.feedTitle)).toEqual(['alpha', 'Zed'])
  })

  it('sorts an unnamed folder as "Unsorted" rather than as an empty string', () => {
    // An empty name sorting as '' would put Unsorted first always. It sorts
    // under U, which is what the sidebar shows.
    const sorted = sortFolders([folder(null, '', []), folder('a', 'Alpha', []), folder('z', 'Zed', [])])
    expect(sorted.map((f) => f.folderName || 'Unsorted')).toEqual(['Alpha', 'Unsorted', 'Zed'])
  })
})

describe('withFeedTitle', () => {
  it('repaints only the named subscription and re-sorts its folder', () => {
    const next = withFeedTitle(tree(), 's1', 'Aardvark Feed')
    expect(namesIn(next, 'alpha')).toEqual(['s1', 's2'])
    expect(next.find((f) => f.folderId === 'alpha')?.feeds[0].feedTitle).toBe('Aardvark Feed')
    // Nothing else moved.
    expect(namesIn(next, 'beta')).toEqual(['s3'])
  })

  it('is a no-op when the subscription is no longer listed', () => {
    // The reconciliation case: a rollback arriving after `loadUnread` replaced
    // the list must not resurrect a row the list no longer has.
    const before = tree()
    const next = withFeedTitle(before, 'gone', 'Whatever')
    expect(next.flatMap((f) => f.feeds).map((s) => s.subscriptionId)).toEqual(
      sortFolders(before).flatMap((f) => f.feeds).map((s) => s.subscriptionId),
    )
  })

  it('leaves unread counts alone', () => {
    const next = withFeedTitle(tree(), 's1', 'Renamed')
    expect(unreadIn(next, 'alpha')).toBe(5)
  })
})

describe('feedTitleOf', () => {
  it('finds a title across folders', () => {
    expect(feedTitleOf(tree(), 's3')).toBe('Gamma Feed')
  })

  it('answers the empty string for a subscription that is not listed', () => {
    expect(feedTitleOf(tree(), 'gone')).toBe('')
  })
})

describe('withFolderName / folderNameOf', () => {
  it('renames the folder and re-sorts the list', () => {
    const next = withFolderName(tree(), 'beta', 'Aardvark')
    expect(next[0].folderId).toBe('beta')
    expect(next[0].folderName).toBe('Aardvark')
  })

  it('is a no-op for a folder that is not in the tree', () => {
    expect(withFolderName(tree(), 'gone', 'X').map((f) => f.folderName)).toEqual(
      sortFolders(tree()).map((f) => f.folderName),
    )
  })

  it('reads the name from `folders` when the folder has unread feeds', () => {
    expect(folderNameOf(tree(), [], 'alpha')).toBe('Alpha')
  })

  it('falls back to `allFolders` for an EMPTY folder, which lives only there', () => {
    // The defect this guards: capturing '' as the baseline for an empty folder,
    // so its rollback blanks the name it was supposed to restore.
    expect(folderNameOf(tree(), [{ id: 'empty', name: 'Empty One' }], 'empty')).toBe('Empty One')
  })

  it('answers the empty string when neither store knows the folder', () => {
    expect(folderNameOf(tree(), [], 'gone')).toBe('')
  })

  it('prefers `folders` over `allFolders` when BOTH hold the folder', () => {
    // The precedence is load-bearing and no other test could see it, because no
    // other test puts a folder in both stores. `renameFeed` and `moveFeed`
    // reconcile with `loadUnread()` only, never `loadFolders()`, so `folders`
    // routinely holds a FRESHER name. Swapping the two lookups would make a
    // refused folder rename roll the header back to a name the user had already
    // changed away from — AC 19's defect, reintroduced silently.
    expect(folderNameOf(tree(), [{ id: 'alpha', name: 'Stale Alpha' }], 'alpha')).toBe('Alpha')
  })
})

describe('feedFolderOf', () => {
  it('finds the owning folder id', () => {
    expect(feedFolderOf(tree(), 's3')).toBe('beta')
  })

  it('answers null for a feed in Unsorted, and null for one that is not listed', () => {
    // Both answer null, and that is correct rather than ambiguous: the caller
    // uses it as a move TARGET, and Unsorted is the null target.
    expect(feedFolderOf(tree(), 's4')).toBeNull()
    expect(feedFolderOf(tree(), 'gone')).toBeNull()
  })
})

describe('withFeedMoved', () => {
  it('moves the row and carries its unread count with it', () => {
    const next = withFeedMoved(tree(), 's1', 'beta', 'Beta')
    expect(namesIn(next, 'alpha')).toEqual(['s2'])
    expect(namesIn(next, 'beta')).toEqual(['s1', 's3'])
    // 5 - 3 and 5 + 3. This arithmetic is read by NO browser gate.
    expect(unreadIn(next, 'alpha')).toBe(2)
    expect(unreadIn(next, 'beta')).toBe(8)
  })

  it('moves a feed INTO Unsorted, the null target', () => {
    const next = withFeedMoved(tree(), 's3', null, '')
    expect(namesIn(next, 'beta')).toEqual([])
    expect(namesIn(next, null)).toEqual(['s3', 's4'])
    expect(unreadIn(next, 'beta')).toBe(0)
    expect(unreadIn(next, null)).toBe(6)
  })

  it('moves a feed OUT of Unsorted', () => {
    const next = withFeedMoved(tree(), 's4', 'alpha', 'Alpha')
    expect(namesIn(next, null)).toEqual([])
    expect(unreadIn(next, null)).toBe(0)
    expect(unreadIn(next, 'alpha')).toBe(6)
  })

  it('CREATES the target row for an empty folder, carrying the name the caller supplied', () => {
    // An empty folder exists only in `allFolders`, so a drop onto it has no row
    // to land in. Created blank it would suppress `mergedFolders`' merge of the
    // real name and render the folder nameless until the reload.
    const next = withFeedMoved(tree(), 's1', 'empty', 'Empty One')
    const created = next.find((f) => f.folderId === 'empty')
    expect(created?.folderName).toBe('Empty One')
    expect(created?.feeds.map((s) => s.subscriptionId)).toEqual(['s1'])
    expect(created?.folderUnread).toBe(3)
  })

  it('is a no-op when the subscription is not listed', () => {
    const before = tree()
    expect(withFeedMoved(before, 'gone', 'alpha', 'Alpha')).toBe(before)
  })

  it('CREATES the Unsorted row when moving to Unsorted and no Unsorted row exists', () => {
    // The two uncovered branches in combination, and the normal case whenever
    // every feed is foldered: `hasTarget` false AND `targetFolderId` null, which
    // constructs `{ folderId: null, folderName: '' }`. The blank name is correct
    // here — both `sortFolders` and the renderer substitute 'Unsorted' — so this
    // pins that the row is created at all and lands in the right sort position.
    const foldered = [folder('alpha', 'Alpha', [feed('s1', 'Beta Feed', 3)]), folder('zed', 'Zed', [feed('s2', 'Zed Feed', 1)])]
    const next = withFeedMoved(foldered, 's1', null, '')
    const unsorted = next.find((f) => f.folderId === null)
    expect(unsorted?.feeds.map((s) => s.subscriptionId)).toEqual(['s1'])
    expect(unsorted?.folderUnread).toBe(3)
    expect(unreadIn(next, 'alpha')).toBe(0)
    // Sorted as 'Unsorted', so between Alpha and Zed rather than first or last.
    expect(next.map((f) => f.folderName || 'Unsorted')).toEqual(['Alpha', 'Unsorted', 'Zed'])
  })

  it('is a NET no-op when the target is the folder the feed is already in', () => {
    // The subtract and the add both hit the same row, so the count must come out
    // unchanged rather than doubled or zeroed. Reachable from the move menu,
    // which lists the current folder like any other.
    const next = withFeedMoved(tree(), 's1', 'alpha', 'Alpha')
    expect(namesIn(next, 'alpha')?.sort()).toEqual(['s1', 's2'])
    expect(unreadIn(next, 'alpha')).toBe(5)
  })

  it('round-trips: moving back restores both counts exactly', () => {
    // The rollback path. A drift here would leave the sidebar arithmetic wrong
    // after every failed move.
    const before = sortFolders(tree())
    const moved = withFeedMoved(before, 's1', 'beta', 'Beta')
    const back = withFeedMoved(moved, 's1', 'alpha', 'Alpha')
    expect(unreadIn(back, 'alpha')).toBe(unreadIn(before, 'alpha'))
    expect(unreadIn(back, 'beta')).toBe(unreadIn(before, 'beta'))
    expect(namesIn(back, 'alpha')?.sort()).toEqual(namesIn(before, 'alpha')?.sort())
  })

  it('re-sorts the target folder, so the moved row lands in its alphabetical place', () => {
    const next = withFeedMoved(tree(), 's2', 'beta', 'Beta')
    expect(next.find((f) => f.folderId === 'beta')?.feeds.map((s) => s.feedTitle)).toEqual(['Alpha Feed', 'Gamma Feed'])
  })
})
