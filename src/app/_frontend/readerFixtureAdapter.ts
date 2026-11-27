// The reader's FIXTURE adapter: the in-memory implementation of the seam that
// `/demo` drives, so the public demo renders the real reading surface instead of
// a second implementation that slowly stops matching it.
//
// ⚠ IT SITS OUTSIDE `reader/` AND IS NEVER A MANIFEST MODULE. Manifesting it
// would make AC 27 require `/reader` to import the DEMO's fixture adapter. The
// shared modules take the seam's TYPES from `reader/adapter.ts` and never import
// either implementation.
//
// ⚠ NO `folderRename` MEMBER, AND THE PHASE FILE'S STEP 1 IS WRONG TO NAME ONE.
// `ReaderAdapter` has no folder-rename operation: renaming is a HOST-route
// mutation, `reader.tsx` calls `sendFolderRename` directly, and the seam's own
// "what is deliberately not behind the seam" note says so. `/demo` turns the
// whole tree-mutation surface off through `capabilities.folderEditing`, which is
// exactly what that flag's docblock says a route with no server should do.
// Recorded in the phase file's Execution log as a plan correction rather than
// silently skipped.

import type {
  FolderOption,
  FolderRow,
  HistoryItem,
  MarkAction,
  MarkAllResult,
  MarkResult,
  OpenResult,
  OutboxSave,
  ReaderAdapter,
  ReaderCapabilities,
  ReaderPrefs,
  SaveResult,
  ThemePref,
  UndoAllResult,
  UnreadItem,
  UnreadPage,
} from './reader/adapter'
import type { ReadScope } from '../../lib/readScope'
import { DEMO_FEEDS, DEMO_FOLDERS, DEMO_ITEMS, type DemoItem } from '../../fixtures/demoData'
import { DEFAULT_BODY_TEMPLATE } from '../../lib/captureDefaults'
import { renderBody } from '../../lib/captureTemplate'
import { themeChangeEvent, themeLocalStorageKey } from '../../providers/Theme/shared'

/**
 * Read the stored theme preference.
 *
 * ABSENCE IS `'system'`, and it is the only value the key never holds: an
 * explicit light or dark choice writes the key, and choosing system REMOVES it
 * (see `applyThemePref` in `src/providers/Theme/shared.ts`). So a missing
 * key is not a missing preference, it is the system preference, and defaulting
 * to `'light'` here would make the nav and the frame disagree for every visitor
 * who has never touched the control.
 *
 * Any OTHER value is also `'system'`. The key is shared with Payload's own theme
 * provider and is reachable from the browser console, so it is not guaranteed to
 * hold one of the three; an unrecognised string must degrade to the neutral
 * choice rather than be stamped onto `data-theme` as-is.
 */
export function readThemePref(): ThemePref {
  // SSR-safe: `/demo` server-renders, and this is called while the adapter is
  // constructed. Returning 'system' there matches what an unstyled first paint
  // resolves to and lets the subscription correct it after mount.
  if (typeof window === 'undefined') return 'system'
  let stored: string | null = null
  try {
    stored = window.localStorage.getItem(themeLocalStorageKey)
  } catch {
    // localStorage throws in some private modes. A theme read is not worth
    // failing a render over, and 'system' is the right answer when the store
    // cannot be consulted at all.
  }
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

/**
 * Subscribe to theme changes, and return an unsubscribe function.
 *
 * ⚠ TWO EVENTS, NOT ONE, AND NEITHER IS REDUNDANT.
 *
 *  * `storage` fires in OTHER documents when a tab writes the key. It is how a
 *    theme changed in a second tab reaches this one, and it is the only one of
 *    the two that crosses a document boundary.
 *  * `themeChangeEvent` fires in the SAME document, because `storage`
 *    deliberately does not. `/demo` renders the marketing nav and the framed
 *    reader in one document, and the design checkpoint left that nav as the only
 *    theme control on the page, so the same-tab path is the ONE that matters
 *    most there — and it is exactly the path a `storage`-only implementation is
 *    deaf to.
 *
 * The callback receives the re-READ value rather than the event's payload, so
 * both paths deliver the same thing and neither has to trust a `detail` field it
 * did not write.
 */
export function subscribeThemePref(onChange: (pref: ThemePref) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const notify = () => onChange(readThemePref())
  window.addEventListener('storage', notify)
  window.addEventListener(themeChangeEvent, notify)
  return () => {
    window.removeEventListener('storage', notify)
    window.removeEventListener(themeChangeEvent, notify)
  }
}

// The fixture data, shaped into the seam's vocabulary

/**
 * The one folder the fixture declares, given a stable id.
 *
 * `demoData.ts` keys its folder by NAME (`{ folder: 'Reading', feedIds: [...] }`)
 * because the video consumes it that way, and `FolderRow.folderId` is a
 * `string | null` the sidebar routes scope changes through. Deriving the id from
 * the name keeps `demoData.ts` untouched, which AC 17 requires.
 */
const folderIdFor = (folderName: string): string => `demo-folder-${folderName.toLowerCase().replace(/\s+/g, '-')}`

/**
 * Feed favicons as `data:` URIs, built here.
 *
 * ⚠ NEVER A REMOTE URL. `/demo` is a public marketing surface and AC 16 requires
 * a scripted pass to issue no writes; a remote favicon would also be a
 * third-party request on a page whose whole claim is that it talks to nothing.
 * A `data:` URI renders in the same `<img>` the product uses, so the sidebar
 * exercises the real favicon path rather than the fallback glyph.
 *
 * The mark is a filled circle carrying the feed's initial, which is enough to
 * tell two feeds apart in a 16px slot without shipping brand artwork we have no
 * licence for.
 */
function faviconDataUri(title: string, hue: number): string {
  const initial = title.slice(0, 1).toUpperCase()
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="hsl(${hue} 62% 46%)"/><text x="16" y="22" font-family="system-ui,sans-serif" font-size="18" font-weight="700" fill="#fff" text-anchor="middle">${initial}</text></svg>`
  // `encodeURIComponent` rather than `btoa`: the SVG is ASCII here, but base64
  // in a module that also runs under SSR would need a `Buffer`/`btoa` branch for
  // no benefit, and a percent-encoded `data:` URI is equally valid in `src`.
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

const FIXTURE_FAVICONS: Record<string, string> = Object.fromEntries(
  DEMO_FEEDS.map((feed, index) => [feed.id, faviconDataUri(feed.title, index === 0 ? 258 : 18)]),
)

/** A feed's subscription id. The fixture has one subscription per feed. */
const subscriptionIdFor = (feedId: string): string => `demo-sub-${feedId}`

/**
 * The item shapes the reading surface consumes.
 *
 * `DemoItem` carries two fields the seam has no home for — `articleBody` (the
 * HTML the sheet renders) and `articleBodyMarkdown` (the capture body) — so the
 * adapter keeps the `DemoItem` beside the `UnreadItem` rather than throwing them
 * away and re-deriving them later.
 */
const toUnreadItem = (item: DemoItem): UnreadItem => ({
  id: item.id,
  title: item.title,
  summary: item.summary,
  url: item.url,
  publishedAt: item.publishedAt,
  // ARRIVAL time. The fixture has no separate arrival, so publication is the
  // honest answer rather than a fabricated one.
  createdAt: item.publishedAt,
  feedId: item.feedId,
  feedTitle: DEMO_FEEDS.find((f) => f.id === item.feedId)?.title ?? '',
})

/**
 * `/demo`'s capability object, stated member by member.
 *
 * ⚠ EVERY BOOLEAN IN `READER_CAPABILITY_DEFAULTS` IS `true`, so a member left
 * unstated is a member left ON. That is why this object is exhaustive rather
 * than a short list of the interesting ones, and two of the five are load-bearing
 * for acceptance criteria rather than cosmetic:
 *
 *  * `themeControl: false` — without it the toolbar's theme control renders on
 *    `/demo` and writes the `payload-theme` localStorage key on click, which
 *    fails AC 16. The spec names this suppression under AC 18, which Phase 3
 *    owns; Phase 2 sets it because AC 16 cannot be true without it.
 *  * `outboxStallMarker: false` — AC 14. A demo capture is never drained, so a
 *    24h "stalled" badge would be a lie the demo tells about itself.
 *
 * `layout` is deliberately absent here and supplied by the ROUTE instead: its
 * `portalContainer` is an element that does not exist until after mount, and its
 * `sizing`/`containment` describe the marketing frame Phase 3 builds.
 */
export const DEMO_CAPABILITIES: ReaderCapabilities = {
  themeControl: false,
  // No server to poll. A Refresh that cannot fetch implies the demo does.
  refresh: false,
  outboxStallMarker: false,
  // Every path that mutates the feed/folder tree. There is no server to rename
  // or unsubscribe against, so the kebab, drag-to-move and folder editing all go.
  folderEditing: false,
  // The folder-detail surface exists for its Add feed call to action, and the
  // fixture supplies no Add feed nav item, so rendering it ships a dead button.
  folderDetail: false,
  // ON here, OFF everywhere else (AC 28). `/demo` is the route whose adapter has
  // no network, so it is the one that needs the in-flight window made visible.
  optimisticAffordance: true,
  // ON here, OFF everywhere else (AC 14). The AC requires the capture to appear
  // in the Outbox view, and `/reader`'s server rows carry no rendered body. This
  // is also what gives `getCapture` a caller outside its unit test.
  capturePreview: true,
}

/**
 * How long a WRITE takes to settle in the fixture.
 *
 * ⚠ THE DELAY IS THE POINT, NOT AN ARTEFACT. An in-memory adapter resolves in
 * the same tick as the call, so an optimistic build and a non-optimistic one
 * produce identical DOM at every observable moment, and any gate claiming to
 * assert the optimistic path passes on a build with no optimistic path at all.
 * AC 28's whole property is that the gate must FAIL when the optimistic path is
 * removed, and that is unreachable without a window to observe.
 *
 * ⚠ SOME PATHS DO MAKE THE VISITOR WAIT IT OUT, and the honest statement is
 * worth more than the tidy one. Most paint at call time and this only delays the
 * reconcile behind them. The exceptions are the ones that CANNOT paint first,
 * because the thing they restore is not on screen to change: the swipe
 * confirmation's Undo has to re-read the scope before the row can come back, so
 * roughly 90ms to 330ms after the click there is neither a toast nor a row.
 *
 * `/reader` waits on the same paths for the same reason, against a real request
 * rather than this constant, so the shape is faithful even where the duration is
 * invented.
 *
 * ⚠ THE SAVE PROMPT IS NOT ON THAT LIST. `reader.tsx`'s `doSave` closes the
 * prompt BEFORE awaiting the mutation, under AC 11, and `demo.tsx`'s does the
 * same, so holding it open for the whole window would be a divergence rather
 * than a fixture artefact.
 *
 * Still far shorter than the real network it stands in for.
 *
 * READS are NOT deferred. Only writes have an optimistic path, and delaying the
 * initial list would put a visible gap on first paint for no benefit.
 *
 * ⚠ RAISED FROM 140ms TO 300ms ON 2026-08-10, because a gate has to DRIVE two
 * interactions inside this window, not merely sample once in it. The chained-save
 * assertion types a second why-line and clicks confirm before the first save
 * settles, and that pair measured 71 to 81ms against a 140ms budget on a warm
 * local machine. Under 2x margin is a gate that goes red on a slower runner
 * against a CORRECT build, which is the most expensive kind of false failure:
 * it teaches the operator to re-run rather than to read.
 *
 * The number is a floor set by the slowest thing a gate must do inside it, not a
 * simulation of any real latency. It stays far below a real network round trip,
 * and the paths named above are the only ones a visitor waits out at all.
 */
const FIXTURE_WRITE_SETTLE_MS = 300

const settle = <T>(value: T): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(value), FIXTURE_WRITE_SETTLE_MS))

/**
 * The fixture adapter, plus the two things `/demo` needs that the seam has no
 * member for.
 *
 * `getCapture` and `getArticleBody` are FIXTURE-ONLY and deliberately not on
 * `ReaderAdapter`. The seam is the contract both routes honour; `/reader` reads
 * an article body over `openItem` and renders its outbox rows from the server's
 * own template, so putting these on the shared type would force the server
 * adapter to implement members it does not have.
 */
export type FixtureAdapter = ReaderAdapter & {
  /** The rendered capture markdown for a save, or null. */
  getCapture(saveId: string): string | null
  /** The stored article HTML for an item, or null. */
  getArticleBody(itemId: string): string | null
}

/**
 * Build `/demo`'s in-memory adapter.
 *
 * ⚠ HOLD THE RESULT IN A LAZY `useState` INITIALIZER, NEVER `useMemo`. This
 * object IS the demo's data state: every mark, save and undo mutates the closure
 * below. `useMemo` is a hint React is free to discard, and discarding it would
 * silently reset a visitor mid-session with no error anywhere.
 *
 * Every method returns a Promise even though nothing here is asynchronous,
 * because the seam is shaped for the server adapter and a route written against
 * a synchronous fixture would not be exercising the code path `/reader` takes.
 */
export function createFixtureAdapter(): FixtureAdapter {
  // The item pool. A save is TERMINAL in the product — it marks read and leaves
  // the unread list — so a saved item is tracked separately from a read one.
  const items: DemoItem[] = [...DEMO_ITEMS]
  const readAtById = new Map<string, string>()
  const savedItemIds = new Set<string>()
  const outbox: OutboxSave[] = []
  const captureBySaveId = new Map<string, string>()
  let saveCounter = 0

  const itemById = (itemId: string): DemoItem | undefined => items.find((i) => i.id === itemId)

  const isUnread = (item: DemoItem): boolean => !readAtById.has(item.id) && !savedItemIds.has(item.id)

  const inScope = (item: DemoItem, scope: ReadScope): boolean => {
    if (scope.feed) return item.feedId === scope.feed
    if (scope.folder) {
      const folder = DEMO_FOLDERS.find((f) => folderIdFor(f.folder) === scope.folder)
      return folder ? folder.feedIds.includes(item.feedId) : false
    }
    return true
  }

  const feedRowsFor = (feedIds: string[]) =>
    feedIds.flatMap((feedId) => {
      const feed = DEMO_FEEDS.find((f) => f.id === feedId)
      if (!feed) return []
      return [
        {
          feedId: feed.id,
          subscriptionId: subscriptionIdFor(feed.id),
          feedTitle: feed.title,
          feedUrl: `https://example.invalid/${feed.id}.xml`,
          unreadCount: items.filter((i) => i.feedId === feed.id && isUnread(i)).length,
          faviconUrl: FIXTURE_FAVICONS[feed.id] ?? null,
          // No health verdict on `/demo`: it is server-derived and there is no
          // server. Stated rather than omitted so the absence reads as a
          // decision.
          subscribedAt: null,
          failing: false,
        },
      ]
    })

  const folderRows = (): FolderRow[] =>
    DEMO_FOLDERS.map((folder) => {
      const feeds = feedRowsFor(folder.feedIds)
      return {
        folderId: folderIdFor(folder.folder),
        folderName: folder.folder,
        feeds,
        folderUnread: feeds.reduce((total, feed) => total + feed.unreadCount, 0),
      }
    })

  const nowIso = (): string => new Date().toISOString()

  return {
    capabilities: DEMO_CAPABILITIES,
    // ⚠ EMPTY, AND THAT IS THE WHOLE MECHANISM FOR THE SIX ABSENT ROWS. Add
    // feed, Manage feeds, Settings, Account, Reload app and Log out are absent
    // on `/demo` because nothing supplies them, not because a shared module
    // asks which route it is on (AC 4, AC 12).
    hostNavItems: [],

    listUnread(scope: ReadScope): Promise<UnreadPage> {
      const visible = items.filter((item) => isUnread(item) && inScope(item, scope))
      const scoped = Boolean(scope.feed || scope.folder)
      return Promise.resolve({
        items: visible.map(toUnreadItem),
        // `folders` and `totalUnread` ride an UNSCOPED read only, exactly as the
        // server's own list does. Fidelity is the whole reason: the seam answers
        // the way the server answers, so a host written against it cannot assume
        // counts arrive on every read.
        ...(scoped ? {} : { folders: folderRows(), totalUnread: items.filter(isUnread).length }),
      })
    },

    listRecentlyRead(): Promise<HistoryItem[]> {
      // Newest first, which is what the server's own ordering gives. A SAVED
      // item is not recently READ: the save is terminal and lands in the outbox.
      const read = items
        .filter((item) => readAtById.has(item.id) && !savedItemIds.has(item.id))
        .map((item) => ({
          id: item.id,
          title: item.title,
          summary: item.summary,
          url: item.url,
          publishedAt: item.publishedAt,
          readAt: readAtById.get(item.id) ?? null,
          feedId: item.feedId,
          feedTitle: DEMO_FEEDS.find((f) => f.id === item.feedId)?.title ?? null,
        }))
      read.sort((a, b) => (b.readAt ?? '').localeCompare(a.readAt ?? ''))
      return Promise.resolve(read)
    },

    listOutbox(): Promise<OutboxSave[]> {
      return Promise.resolve(outbox.map((save) => ({ ...save })))
    },

    listFolders(): Promise<FolderOption[]> {
      return Promise.resolve(DEMO_FOLDERS.map((f): FolderOption => ({ id: folderIdFor(f.folder), name: f.folder })))
    },

    mark(itemId: string, action: MarkAction): Promise<MarkResult> {
      const item = itemById(itemId)
      if (!item) return Promise.resolve({ ok: false, state: { readAt: null } })
      if (action === 'read') readAtById.set(itemId, nowIso())
      // 'undo' and 'unread' both return the item to the unread pool. They differ
      // only in which control produced them, and the product's server treats
      // them the same way.
      else readAtById.delete(itemId)
      return settle({ ok: true, state: { readAt: readAtById.get(itemId) ?? null } })
    },

    markAllInScope(scope: ReadScope): Promise<MarkAllResult> {
      const targets = items.filter((item) => isUnread(item) && inScope(item, scope))
      const at = nowIso()
      for (const item of targets) readAtById.set(item.id, at)
      return Promise.resolve({ markedIds: targets.map((item) => item.id) })
    },

    undoMarkAll(itemIds: string[]): Promise<UndoAllResult> {
      let restored = 0
      for (const id of itemIds) if (readAtById.delete(id)) restored += 1
      return Promise.resolve({ restored })
    },

    save(itemId: string, why: string): Promise<SaveResult> {
      const item = itemById(itemId)
      if (!item) return Promise.resolve({ ok: false, state: { readAt: null } })
      const at = nowIso()
      // Terminal: the save marks the item read AND takes it out of the unread
      // list, which is what `isUnread` reads `savedItemIds` for.
      readAtById.set(itemId, at)
      savedItemIds.add(itemId)
      saveCounter += 1
      const saveId = `demo-save-${saveCounter}`
      const feed = DEMO_FEEDS.find((f) => f.id === item.feedId)
      const { text } = renderBody(DEFAULT_BODY_TEMPLATE, {
        title: item.title,
        url: item.url,
        source: feed?.title ?? '',
        published: item.publishedAt.slice(0, 10),
        why,
        savedAt: at,
        // The PRE-CONVERTED fixture body, never a live `convertArticleHtml` call:
        // this module reaches the browser bundle and the converter is server-only.
        // The literal also keeps the demo deterministic, which is what lets a gate
        // diff the capture against a fixed golden string.
        content: item.articleBodyMarkdown,
        // Every fixture item ships a body, so the demo always shows the successful
        // state. Honest here, because it is exactly what the product renders when
        // extraction works.
        extraction: 'ok',
      })
      captureBySaveId.set(saveId, text)
      // ⚠ UPSERT BY ITEM, NEVER A SECOND ROW. The server's `/app-save` upserts by
      // (user, item), and `reader.tsx` leans on that: its own Retry note cites the
      // upsert as the reason a stale retry cannot duplicate a save. A fixture that
      // appended instead let one article hold two outbox rows, and removing one of
      // them returned the article to the unread pool while the other still sat in
      // the outbox as pending. `/reader` cannot reach that state, so neither may
      // this. Re-saving replaces the why-line and the capture, exactly as a second
      // save through the real route does.
      const existing = outbox.findIndex((s) => s.itemId === itemId)
      if (existing >= 0) {
        const [previous] = outbox.splice(existing, 1)
        if (previous) captureBySaveId.delete(previous.id)
      }
      outbox.unshift({
        id: saveId,
        itemId,
        title: item.title,
        why,
        status: 'pending',
        savedAt: at,
        feedTitle: feed?.title ?? '',
        faviconUrl: FIXTURE_FAVICONS[item.feedId] ?? null,
      })
      return settle({ ok: true, state: { readAt: at }, saveId })
    },

    openItem(itemId: string): Promise<OpenResult> {
      const item = itemById(itemId)
      return Promise.resolve(item ? { status: 'ok', html: item.articleBody } : { status: 'failed' })
    },

    retrySave(saveId: string): Promise<void> {
      // A demo save never errors, so a retry has nothing to clear. It stays
      // implemented rather than omitted because `retrySave` is a required member
      // and the Retry control is reachable whenever a row renders.
      const save = outbox.find((s) => s.id === saveId)
      if (save) {
        save.status = 'pending'
        save.errorReason = null
      }
      return Promise.resolve()
    },

    removeSave(saveId: string): Promise<void> {
      const index = outbox.findIndex((s) => s.id === saveId)
      if (index >= 0) {
        const [removed] = outbox.splice(index, 1)
        // The item returns to the unread pool, because Remove is the undo of a
        // terminal save. Leaving it out would strand it: read, unsaved, and
        // absent from both lists.
        if (removed?.itemId) {
          savedItemIds.delete(removed.itemId)
          readAtById.delete(removed.itemId)
        }
        captureBySaveId.delete(saveId)
      }
      return Promise.resolve()
    },

    // ⚠ NO `kickRefresh`, AND ITS ABSENCE IS THE POINT. `capabilities.refresh`
    // is false, and the member is optional precisely so the fixture can omit it
    // rather than ship a stub that resolves and lies about having refreshed.

    getPrefs(): Promise<ReaderPrefs> {
      return Promise.resolve({
        theme: readThemePref(),
        // AC 7: the demo's initial global mode is River.
        mode: 'river',
        layout: 'list',
        density: 'comfortable',
      })
    },

    getThemePref: readThemePref,
    subscribeTheme: subscribeThemePref,

    getCapture(saveId: string): string | null {
      return captureBySaveId.get(saveId) ?? null
    },

    getArticleBody(itemId: string): string | null {
      return itemById(itemId)?.articleBody ?? null
    },
  }
}
