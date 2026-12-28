import { createFileRoute } from '@tanstack/react-router'
import { useVirtualizer } from '@tanstack/react-virtual'
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'

import { MarketingLayout } from '../../components/MarketingLayout'
import { canonicalLink } from '../../utilities/canonical'
import { useShortcutsSuppressed } from '../../hooks/use-shortcut-suppression'
import { op } from '../../lib/op'
import { decodeEntities } from '../../lib/textDecode'
import { frameHeightClass, frameHeightKey, type FrameSizing } from './reader/adapter'
import { createFixtureAdapter, type FixtureAdapter } from './readerFixtureAdapter'
import { ReaderShell } from './reader/ReaderShell'
import { ReaderSidebar } from './reader/ReaderSidebar'
import { ReaderToolbar } from './reader/ReaderToolbar'
import { ReaderScopeStrip } from './reader/ReaderScopeStrip'
import { ReaderActionBar } from './reader/ReaderActionBar'
import { ReaderItemList } from './reader/ReaderItemList'
import { useSavePrompt } from './reader/SavePrompt'
import { ReaderHistoryView } from './reader/ReaderHistoryView'
import { ReaderOutboxView } from './reader/ReaderOutboxView'
import { ReaderArticleSheet } from './reader/ReaderArticleSheet'
import { EmptyState } from './reader/EmptyState'
import { decideExit, type ExitRecord } from './reader/swipeExit'
import { createMutator } from './reader/optimisticMutation'
import { markKey, saveKey } from './reader/mutationKeys'
import type { RowTouch } from './reader/ReaderRow'
import {
  ROW_HEIGHTS,
  SWIPE_SETTLE_MS,
  type Density,
  type Layout,
} from './reader/shared'
import type {
  ActiveView,
  FolderOption,
  FolderRow,
  HistoryItem,
  ItemLocalState,
  MarkAction,
  MarkResult,
  Mode,
  OutboxSave,
  ReaderCapabilities,
  SaveResult,
  SharedView,
  ThemePref,
  UnreadItem,
} from './reader/adapter'

// The public `/demo`: the REAL reading surface, driven by an in-memory fixture
// adapter instead of a server.
//
// ⚠ THE MATCHING NOTE IS IN `reader.tsx`, and the two are a pair. Everything
// under `reader/` is shared by both routes; this file is `/demo`'s half of the
// route-level plumbing, and `reader.tsx` is `/reader`'s. Neither imports the
// other, and no module under `reader/` imports either (AC 3).
//
// ⚠ THE PLUMBING IS DUPLICATED ON PURPOSE, decided 2026-08-10 with the cost
// measured: `ReaderShell` is a layout frame, and the six surfaces it hosts take
// 137 props between them, all backed by route state. Extracting a shared hook
// would reverse Phase 1's decision to keep state and hooks in the route, so the
// duplication is accepted and recorded rather than discovered later. When you
// change `reader.tsx`'s reading behaviour, change it here too.
//
// ⚠ NOTHING HERE WRITES. No `fetch`, no `localStorage` key of its own, no cookie
// (AC 16). Every mutation is state inside this component plus the adapter's own
// closure, so a reload restores the initial fixture and nothing survives it.
export const Route = createFileRoute('/_frontend/demo')({
  // `/demo` is a public, indexable marketing surface (it is listed in
  // sitemap.xml), so it carries a self-referencing canonical like every other
  // public page. It has no loader, so the path is the route's own literal one.
  head: () => ({
    links: [canonicalLink('/demo')],
  }),
  component: DemoPage,
})

/**
 * The demo frame's height, in the pair `layout.sizing` takes (AC 18, AC 21).
 *
 * 540px below the `md` breakpoint, 520px at or above it, per direction B. The
 * route owns this because the frame is the route's layout; the shell only learns
 * that it is framed and stops claiming the viewport.
 */
const DEMO_FRAME_SIZING: FrameSizing = { heightPx: 540, heightPxAtMd: 520 }

/**
 * ⚠ RESOLVED AT MODULE LOAD, AND IT THROWS RATHER THAN RENDERING A 0px FRAME.
 *
 * `frameHeightClass` returns `null` for a pair with no literal in
 * `FRAME_HEIGHT_CLASSES`, and the whole reason that table exists is that a
 * missing class is otherwise SILENT: `className={undefined}` emits no height
 * rule and the frame renders zero pixels tall while every type checks out.
 * Failing at import is the loudest place to find out, and it cannot fire for the
 * committed constant above.
 */
const DEMO_FRAME_HEIGHT_CLASS = frameHeightClass(frameHeightKey(DEMO_FRAME_SIZING))
if (!DEMO_FRAME_HEIGHT_CLASS) {
  throw new Error(
    `No literal height class for ${frameHeightKey(DEMO_FRAME_SIZING)}. Add one to FRAME_HEIGHT_CLASSES in reader/adapter.ts.`,
  )
}

/**
 * The sample-data banner's sentence (AC 22).
 *
 * Declared HERE, in the route file, and never in a manifest module: a shared
 * module carrying one route's copy is the thing AC 4(b) exists to prevent. The
 * gate asserts the rendered text equals this value, so the wording can change
 * without reopening the AC.
 */
export const DEMO_BANNER_COPY =
  'You are reading sample data. Nothing here saves to a vault, and a reload restores it.'

// Mirrors `reader.tsx`'s grid constants. The grid is pure CSS and is NOT
// virtualized, so these are the only two numbers it needs.
const GRID_GAP = 16
const GRID_MIN_COL = 260
const GRID_TEMPLATE = `repeat(auto-fill, minmax(max(${GRID_MIN_COL}px, calc((100% - ${2 * GRID_GAP}px) / 3)), 1fr))`

// The inert values `ReaderSidebar`'s tree-mutation props take on `/demo`.
//
// ⚠ THEY ARE MODULE CONSTANTS, NOT INLINE LITERALS. An inline `() => {}` is a
// fresh identity on every render, and `ReaderSidebar` is rendered on every
// scroll frame of a virtualized list. Hoisting them also makes
// the point visible: there is exactly one no-op, reused, rather than twelve
// lookalikes a reader has to compare.
//
// ⚠ THEY ARE UNREACHABLE, and `capabilities.folderEditing` is what makes them
// so, not these values. A route feeding a shared module a deliberately false
// data value is route identity wearing a data prop, which is invisible to every
// gate that reads the capability object.
const NOOP = () => {}
/** The subscription for an adapter without one: `subscribeTheme` is optional. */
const NEVER_CHANGES = () => NOOP
const NOOP_SET_STRING: React.Dispatch<React.SetStateAction<string | null>> = () => {}
const NOOP_SET_STRING_VALUE: React.Dispatch<React.SetStateAction<string>> = () => {}
const NOOP_SET_BOOL: React.Dispatch<React.SetStateAction<boolean>> = () => {}

// Average adult reading speed, matching `reader.tsx`'s own estimate so the sheet
// reports the same number for the same body on both routes.
const WORDS_PER_MINUTE = 220

// Do two folder trees carry the same COUNTS? Used by `reconcileCounts` to skip a
// state write that would change nothing but the array identity.
//
// ⚠ COUNTS ONLY, DELIBERATELY. Titles, favicons and feed membership come from
// the same fixture on every read and cannot move without a reload, so comparing
// them would cost more and decide the same thing. If the fixture ever gains a
// mutable feed title, this comparison stops being sufficient.
function sameFolderCounts(a: FolderRow[], b: FolderRow[]): boolean {
  if (a.length !== b.length) return false
  return a.every((folder, index) => {
    const other = b[index]
    if (!other || folder.folderId !== other.folderId) return false
    if (folder.folderUnread !== other.folderUnread) return false
    if (folder.feeds.length !== other.feeds.length) return false
    return folder.feeds.every((feed, feedIndex) => {
      // `!== undefined` rather than `Boolean(...)`: only the former narrows, so
      // this drops two non-null assertions the compiler would otherwise need.
      const otherFeed = other.feeds[feedIndex]
      return otherFeed !== undefined && feed.feedId === otherFeed.feedId && feed.unreadCount === otherFeed.unreadCount
    })
  })
}

/**
 * ⚠ THE LAYOUT WRAP LIVES HERE, ABOVE THE BODY, AND THE SPLIT IS THE WHOLE POINT
 * OF THIS COMPONENT (AC 20, found at step 4's implementation).
 *
 * `MarketingLayout` publishes its drawer-open signal through a context around
 * its `children`. While the wrap was inside `DemoBody`'s own return, `DemoBody`
 * was the PARENT of the provider, so `useShortcutsSuppressed()` there read the
 * `false` default forever. The measured symptom: `Cmd/Ctrl+B` was suppressed
 * correctly, because `SidebarProvider` really is inside `children`, while `j`
 * and `o` were not suppressed at all. Half the AC passed, which is the worst
 * shape for this to fail in.
 *
 * Splitting the component is what puts the body inside the tree. Nothing else
 * moved: `DemoBody` returns the same banner and frame it always did, now in a
 * fragment instead of the layout element.
 *
 * The alternative was lifting `menuOpen` out of `MarketingLayout` into this
 * route, and the phase file's Clarifications rejected it: that changes the
 * layout's public signature for every marketing page to serve one route.
 */
function DemoPage() {
  return (
    <MarketingLayout>
      <DemoBody />
    </MarketingLayout>
  )
}

/**
 * ⚠ THE `export` EXISTS FOR THE RENDER TEST, and it is the whole seam.
 * `demo.test.tsx` mounts this component directly. Nothing in the application
 * imports it: `DemoPage` above is its only production caller.
 *
 * It is exported rather than reached through a test router because mounting the
 * route would drag TanStack Router, `createFileRoute` and the generated route
 * tree into every render test, which is a second failure source that buys no
 * coverage. It is exported rather than rebuilt in the test because `/demo`
 * holds its own copy of the reader's mutation machinery (CLAUDE.md trap 6), so
 * a test that rebuilds the composition asserts the copy and not the route.
 *
 * ⚠ IT TAKES NO PROPS, AND MUST NOT GROW ONE FOR A TEST'S BENEFIT. The test
 * controls the fixture by mocking `./readerFixtureAdapter`, which leaves this
 * component's interface alone.
 */
export function DemoBody() {
  // ⚠ A LAZY `useState` INITIALIZER, NEVER `useMemo`. This object IS the demo's
  // data state: every mark, save and undo mutates its closure. `useMemo` is a
  // hint React may discard, and discarding it would silently reset a visitor
  // mid-session with no error anywhere.
  const [adapter] = useState<FixtureAdapter>(() => createFixtureAdapter())

  const [items, setItems] = useState<UnreadItem[]>([])
  const [folders, setFolders] = useState<FolderRow[]>([])
  const [allFolders, setAllFolders] = useState<FolderOption[]>([])
  const [totalUnread, setTotalUnread] = useState(0)
  const [stateById, setStateById] = useState<Record<string, ItemLocalState>>({})
  const [justMarked, setJustMarked] = useState<Set<string>>(new Set())
  const [loaded, setLoaded] = useState(false)

  const [history, setHistory] = useState<HistoryItem[]>([])
  const [outbox, setOutbox] = useState<OutboxSave[]>([])
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null)

  const [view, setView] = useState<SharedView>('unread')
  const [selectedFeed, setSelectedFeed] = useState<string | null>(null)
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null)
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set())

  // AC 7: the mode is GLOBAL, not per feed. The fixture's per-feed `mode` field
  // is dead data retained for `gate-demo-fixture.mjs` and is deliberately never
  // read here.
  //
  // ⚠ THE INITIAL VALUES COME FROM `getPrefs()`, NOT FROM THESE LITERALS. The
  // literals are the pre-hydration paint only. `/reader` takes these three from
  // the user record, so a `/demo` that hard-coded them would leave `getPrefs()`
  // implemented, typed, unit-tested and CALLED BY NOBODY — which a mutation
  // control caught: changing the fixture's mode to Triage moved nothing on the
  // page, because the route was not asking.
  const [defaultMode, setDefaultMode] = useState<Mode>('river')
  const [layout, setLayout] = useState<Layout>('list')
  const [density, setDensity] = useState<Density>('comfortable')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)

  // Theme follows the seam, exactly as `/reader` does, so the site nav and the
  // reading surface never disagree. The subscription is what makes that true:
  // `applyThemePref` writes the shared key and announces it, and a one-shot read
  // would go stale after the first toggle. The server cannot see the stored
  // choice, so hydration starts from 'system' as the server did.
  const pref = useSyncExternalStore<ThemePref>(
    adapter.subscribeTheme ?? NEVER_CHANGES,
    adapter.getThemePref,
    () => 'system',
  )
  const override = pref === 'system' ? null : pref

  const [openItem, setOpenItem] = useState<UnreadItem | null>(null)
  const [openContent, setOpenContent] = useState<{ status: 'loading' | 'ok' | 'failed'; html?: string }>({
    status: 'loading',
  })
  const [sheetSource, setSheetSource] = useState<'unread' | 'history'>('unread')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [sheetHintDismissed, setSheetHintDismissed] = useState(false)

  // ⚠ REACT STATE, NOT A REF (AC 28). This is the in-flight registry for marks
  // and saves, and it has to be PUSH-BASED: nothing on the mutation success path
  // writes React state on its own, so a ref read at render time would paint the
  // count going up and never re-render to paint it coming back down. The count
  // would stick at one forever, and a gate asserting "it returns to zero" would
  // fail on a correct build while passing on a broken one.
  //
  // ⚠ A PER-KEY COUNTER, NEVER A `Set`. Two mutations on ONE item overlap
  // whenever the visitor is quick: mark read, mark unread, mark read again. A
  // set registers the second one as the key it already holds, and then the FIRST
  // one to resolve deletes the key while the second is still in flight, so the
  // affordance reports zero over a live mutation. `/reader`'s equivalent counts
  // for the same reason.
  const [inFlight, setInFlight] = useState<Map<string, number>>(() => new Map())
  const beginInFlight = useCallback((key: string) => {
    setInFlight((prev) => new Map(prev).set(key, (prev.get(key) ?? 0) + 1))
  }, [])
  const endInFlight = useCallback((key: string) => {
    setInFlight((prev) => {
      const held = prev.get(key)
      if (held === undefined) return prev
      const next = new Map(prev)
      if (held <= 1) next.delete(key)
      else next.set(key, held - 1)
      return next
    })
  }, [])

  const {
    savingItemId, setSavingItemId, whyDraft, setWhyDraft, saveError, setSaveError,
    failedSaves, setFailedSaves, interruptedDraft, settleSaved, pendingSaveItemIds,
    whyInputListRef, whyInputSheetRef, startSave,
  } = useSavePrompt(openItem?.id, outbox)

  const scrollRef = useRef<HTMLDivElement>(null)
  const openReturnRef = useRef<{ id: string; index: number } | null>(null)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const rowTouchRef = useRef<RowTouch | null>(null)
  const swipeHandledRef = useRef<{ id: string; at: number } | null>(null)
  const exitingRef = useRef<Map<string, ExitRecord>>(new Map())
  const wasVisibleRef = useRef(new Map<string, boolean>())
  const observerRef = useRef<IntersectionObserver | null>(null)
  // Inert, like the sidebar's other tree-mutation props: drag-to-move is off.
  const inertDragRef = useRef<{ subscriptionId: string; folderKey: string } | null>(null)

  // Live mirrors, for the same reason `reader.tsx` keeps them: the observer and
  // the document keydown handler both fire from effects that do not list these
  // as dependencies, so reading them from the render closure would act on a
  // stale value at the moment it matters.
  const stateByIdRef = useRef(stateById)
  stateByIdRef.current = stateById
  const defaultModeRef = useRef(defaultMode)
  defaultModeRef.current = defaultMode
  const historyRef = useRef(history)
  historyRef.current = history
  const sheetSourceRef = useRef(sheetSource)
  sheetSourceRef.current = sheetSource
  // `mark` is a `useCallback` with stable dependencies, so reading `openItem`
  // out of its render closure would answer with whatever article was open when
  // the callback was created. The deferral in `mark` turns on this value, so a
  // stale read there is the pager breaking for a reason nothing points at.
  const openItemRef = useRef(openItem)
  openItemRef.current = openItem

  // Items marked read from INSIDE the open sheet. They stay listed while they
  // are the open article, so the pager stays anchored, and the effect below
  // drops them once the sheet moves on or closes.
  const pendingSheetRemovalRef = useRef<Set<string>>(new Set())

  /**
   * THE SHARED OPTIMISTIC-MUTATION CORE, the same one `reader.tsx` drives.
   *
   * ⚠ EVERY PER-ITEM MUTATION GOES THROUGH IT: `mark` and `runSave`, which are
   * the two the review rounds kept breaking. `markAllInScope`, its Undo and the
   * outbox retry and remove call the adapter directly and are NOT keyed, NOT
   * serialized and NOT rolled back by the core. That is a real gap rather than a
   * simplification: a River auto-`mark` on one item and a mark-all covering it
   * both write `stateById` for that item with no ordering between them. It is
   * bounded today because `reconcileCounts` re-reads the counts afterwards and
   * the fixture cannot fail, and it is written down here rather than implied.
   *
   * Decided 2026-08-10, after
   * review rounds 4, 5 and 6 each found the previous round's fix carrying the
   * next defect inside a hand-written apply-then-await. Three functions needed
   * repair for the same reason: a hand-rolled optimistic mutation has four
   * things to get right (stamp the read state, move the row, hold the in-flight
   * affordance, and reverse all three on failure), and each hand-written copy
   * omitted a different one. `runSave` omitted the read stamp for six rounds,
   * and only stopped looking correct when the refetch that was hiding it went.
   *
   * The core decides coalescing, serialization, rollback precedence and the
   * failure signal ONCE, and it is unit-tested. That is the whole argument: the
   * route stops re-deciding them per call site.
   *
   * This also closes AC 26's named gap early. The manifest recorded
   * `reader/optimisticMutation.ts` as the one shared module `/demo` did not
   * reach, with phase 3 owning the remedy; the remedy is here instead, because
   * phase 3 would otherwise delete code this phase reviewed six times.
   */
  const mutatorRef = useRef<ReturnType<typeof createMutator> | null>(null)
  if (!mutatorRef.current) mutatorRef.current = createMutator()

  // The five booleans come from the adapter, which states every one explicitly.
  // `layout` is added HERE because the route owns it: `portalContainer` resolves
  // an element that does not exist until after mount. `sizing` landed here in
  // step 1, beside the frame whose height it has to agree with; `containment`
  // landed in step 2, with the surfaces that read it.
  // ⚠ STATE, NOT A REF, AND THE DIFFERENCE IS THE WHOLE POINT. `Sidebar` reads
  // the resolved container DURING RENDER and renders NOTHING while it is null,
  // by design. A `useRef` gives that read no way to run again: the frame element
  // attaches after the first paint, mutating `.current` without scheduling
  // anything, and `useIsMobile()` flipping later re-renders `Sidebar` ALONE,
  // still holding the `container={null}` its parent last passed. A callback ref
  // into state makes the resolution itself the trigger, so a future synchronous
  // seed cannot leave the phone drawer permanently unrenderable.
  //
  // ⚠ THE `useRef` FORM IS NO LONGER OBSERVABLY BROKEN, and this stays anyway.
  // Measured 2026-09-13 while mutation-testing `demo.test.tsx`: `ReaderSidebar`
  // has since become a `useSidebar()` consumer for AC 19, so opening the drawer
  // re-renders it and the ref is re-read. The resolution is correct today by an
  // accident in a different module, which is the thing this shape removes.
  const [frameEl, setFrameEl] = useState<HTMLDivElement | null>(null)
  const capabilities: ReaderCapabilities = useMemo(
    () => ({
      ...adapter.capabilities,
      layout: {
        // `MarketingLayout` renders the page's one `<main>` from Phase 3, so the
        // reading surface is a named region rather than a second landmark. The
        // LABEL travels with the route: a shared module must never learn which
        // route it is rendering for.
        landmark: { kind: 'region', label: 'Riverbed demo' },
        portalContainer: () => frameEl,
        // ⚠ THE PAIR IS ONE DECISION, NOT TWO. `portalContainer` moves the
        // sheet and the drawer into the frame's SUBTREE; `containment` is what
        // makes them measure themselves against it. Either alone leaves the
        // surface full-window: a portalled `fixed` box ignores its new parent,
        // and an `absolute` box still in `document.body` has no frame to be
        // absolute against.
        containment: 'framed',
        // The same pair the frame element is sized with, below. The shell reads
        // this only to stop claiming the viewport; it never sets the frame's
        // height itself, so the two cannot disagree by drifting apart.
        sizing: DEMO_FRAME_SIZING,
      },
    }),
    // `frameEl` is a REAL dependency, not defensive padding: the memo is what
    // carries the newly resolved element down to `Sidebar`, so omitting it
    // reinstates exactly the staleness the callback ref above removes.
    [adapter, frameEl],
  )

  const scope = useMemo(() => ({ feed: selectedFeed, folder: selectedFolder }), [selectedFeed, selectedFolder])

  // ⚠ `loadUnread` READS THE SCOPE FROM A REF, NEVER FROM ITS OWN CLOSURE, and
  // it is therefore STABLE. Two Undo handlers live inside a toast for four and
  // six seconds respectively, and both call this after the visitor has had time
  // to change scope. A callback keyed on `[adapter, scope]` is pinned to the
  // scope that was selected when the toast was raised, so pressing Undo after
  // selecting a feed repaints the list with every unread item on the site while
  // the scope strip still names that feed. `reader.tsx` reads its own scope from
  // refs at call time for exactly this reason.
  const scopeRef = useRef(scope)
  scopeRef.current = scope

  const loadUnread = useCallback(async () => {
    const page = await adapter.listUnread(scopeRef.current)
    setItems(page.items)
    // `folders` and `totalUnread` ride an UNSCOPED read only, exactly as the
    // server's do, so an absent key is left alone rather than applied. At a
    // scoped read this branch simply does not fire, and `reconcileCounts` below
    // is what keeps the tree true.
    //
    // ⚠ THE SECOND WRITER OF `folders`, and it takes the same identity guard as
    // `reconcileCounts` for the same reason: several paths run the two reads
    // together in one `Promise.all`, so an unguarded write here would hand the
    // sidebar a fresh array identity on every one of them and make the guard
    // over there decide nothing. The sequence caveat on `reconcileCounts`
    // applies to this function too.
    if (page.folders) {
      const nextFolders = page.folders
      setFolders((prev) => (sameFolderCounts(prev, nextFolders) ? prev : nextFolders))
    }
    if (page.totalUnread !== undefined) setTotalUnread(page.totalUnread)
    setStateById((prev) => {
      const next = { ...prev }
      for (const item of page.items) next[item.id] ??= { readAt: null }
      return next
    })
    setLoaded(true)
  }, [adapter])

  /**
   * THE ONE WRITER OF `folders` AND `totalUnread` after a mutation. Decided
   * 2026-08-10, after three review rounds found three different defects in the
   * same function.
   *
   * ⚠ THE ROUTE DOES NO COUNT ARITHMETIC AT ALL ANY MORE, and that is the whole
   * point of this function existing. Every mutation used to adjust the tree by
   * hand, and every one of those adjustments needed a matching inverse on its
   * failure path and on its Undo. Rounds 1, 2 and 3 each found a different one
   * of those inverses wrong, in `markAllInScope` every time: first the counts
   * went stale, then the Undo never reversed them, then the Undo reversed them
   * by overwriting the whole tree and discarding every other write made in its
   * six-second window.
   *
   * A hand-written inverse is a second implementation of the arithmetic, and the
   * two drift. An unscoped re-read has no inverse to get wrong: the adapter is
   * the only thing that knows what is unread, so it is asked.
   *
   * ⚠ IT APPLIES THE COUNTS ONLY, NEVER `items`. The list is scoped and this
   * read is not, so writing `items` here would replace a feed's list with every
   * unread item on the site.
   *
   * ⚠ WHAT MAKES CONCURRENT RECONCILES SAFE IS THE FIXTURE'S SYNCHRONOUS READ,
   * not the fact that the adapter is asked. `listUnread` builds its snapshot in
   * the calling tick and returns an already-resolved promise, so two overlapping
   * reconciles resolve in call order and the last one to start is the last to
   * write. There is no sequence guard here. **If the seam ever defers reads the
   * way it defers writes (`FIXTURE_WRITE_SETTLE_MS`), this function needs one**,
   * or a slow earlier read lands on top of a fast later one and the sidebar
   * settles on a stale count with nothing left to correct it.
   *
   * A read costs nothing here: the fixture is in memory, and reads are not
   * deferred today.
   */
  const reconcileCounts = useCallback(async () => {
    const page = await adapter.listUnread({ feed: null, folder: null })
    // ⚠ WRITTEN ONLY WHEN THE VALUE MOVED. This runs after EVERY mutation,
    // including the many that move no count at all, and a fresh `FolderRow[]`
    // identity re-renders the sidebar, and changes a
    // prop on the virtualized list. The old hand arithmetic was guarded by
    // `if (delta !== 0)`; this is the same guard, one level up.
    //
    // ⚠ IT DOES NOT MAKE A RIVER SCROLL FREE, and claiming that would be wrong:
    // every auto-read really does move a count, so its own reconcile writes. The
    // guard catches the mutations that change nothing a badge shows, which is a
    // second mark on an already-read row, a failed mutation, an Undo that
    // restores what a later read had already counted, and every overlapping
    // mutation whose predecessor already published the same tree.
    if (page.folders) {
      const next = page.folders
      setFolders((prev) => (sameFolderCounts(prev, next) ? prev : next))
    }
    if (page.totalUnread !== undefined) setTotalUnread(page.totalUnread)
  }, [adapter])

  const loadHistory = useCallback(async () => setHistory(await adapter.listRecentlyRead()), [adapter])
  const loadOutbox = useCallback(async () => setOutbox(await adapter.listOutbox()), [adapter])
  const loadFolders = useCallback(async () => setAllFolders(await adapter.listFolders()), [adapter])

  // ⚠ KEYED ON THE TWO SCOPE VALUES DIRECTLY, not on `loadUnread` and not on the
  // `scope` object. `loadUnread` is stable and reads the scope from a ref, so a
  // dependency list naming only it would run this once on mount and never again,
  // and selecting a feed would move the scope strip while the list stayed put.
  // Naming the two state values is what `reader.tsx` does, and it keeps the
  // dependency list made of things the body's outcome actually turns on.
  useEffect(() => {
    void loadUnread()
  }, [loadUnread, selectedFeed, selectedFolder])

  useEffect(() => {
    void loadFolders()
  }, [loadFolders])

  // The preference read, once on mount. `theme` is deliberately NOT taken from
  // here: it arrives through `getThemePref` plus its subscription, because the
  // site nav can change it at any moment and a one-shot read goes stale after
  // the first toggle.
  useEffect(() => {
    void adapter.getPrefs().then((prefs) => {
      setDefaultMode(prefs.mode)
      setLayout(prefs.layout)
      setDensity(prefs.density)
    })
  }, [adapter])

  useEffect(() => {
    if (view === 'history') void loadHistory()
    if (view === 'outbox') void loadOutbox()
  }, [view, loadHistory, loadOutbox])

  // `demo_start` is one event per arrival at /demo, so the dependency array is
  // empty and stays empty. It is deliberately separate from the page view the
  // SDK already fires for this route: the page view says the URL was reached,
  // this says the interactive demo mounted.
  useEffect(() => {
    void op()?.track('demo_start') // telemetry, never awaited: an effect cannot await, and the SDK retries with backoff
  }, [])

  const scopeLabel = (): string => {
    if (selectedFeed) {
      for (const f of folders) {
        const feed = f.feeds.find((x) => x.feedId === selectedFeed)
        if (feed) return feed.feedTitle
      }
      return 'Feed'
    }
    if (selectedFolder) return folders.find((f) => f.folderId === selectedFolder)?.folderName ?? 'Folder'
    return 'All'
  }

  // No server, so no poll can fail. Stated rather than omitted so the absence
  // reads as a fact about the demo rather than an unimplemented case.
  const scopeFailing = (): boolean => false

  const scopeUnread = (): number => items.filter((i) => !stateById[i.id]?.readAt).length

  const toggleFolderOpen = (key: string) =>
    setCollapsedFolders((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  // Optimistic: paint first, then send, through the shared core.
  //
  // ⚠ SOME FIXTURE MEMBERS DEFER AND SOME DO NOT, and this comment no longer
  // tries to list which. It has been rewritten three times and been wrong each
  // time. The list belongs beside the code that decides it: read `settle()`'s
  // call sites in `readerFixtureAdapter.ts`.
  //
  // What matters here is only that the call below is one of the deferred ones,
  // which is what lets an AC 28 gate observe an optimistic paint at all.
  // ⚠ `source` SPLITS THE PER-MODE UNREAD BEHAVIOUR, and it is not a detail.
  //
  // A MANUAL read (the row toggle, or keyboard `m`) removes the item from the
  // unread view immediately. An AUTO read (River, scrolling or paging past) leaves it in
  // place, DIMMED, until the next load, because a river must not reflow under
  // the reader mid-scroll. Both stamp `readAt`, so both land in Recently read at
  // once. It defaults to `'manual'` so only those two have to pass `'auto'`,
  // matching `reader.tsx` exactly.
  //
  // Collapsing the two was tried and is what an implementation naturally does
  // first. It fails in both directions: manual marks leave dead rows behind, and
  // River yanks the row out from under the reader along with its Undo.
  const mark = useCallback(
    async (itemId: string, action: MarkAction, source: 'manual' | 'auto' = 'manual') => {
      const key = markKey(itemId)
      // ⚠ `applied` PAIRS `beginInFlight` WITH `endInFlight`, and nothing else
      // can. A COALESCED duplicate never runs its own `apply`, but it does await
      // and resolve, so decrementing unconditionally after the await would clear
      // an affordance this call never raised and drive the count negative.
      let applied = false
      let optimisticReadAt: string | null = null
      let removesRow = false
      let deferredRemoval = false
      let badgedJustMarked = false

      const outcome = await mutatorRef.current!.mutate<ItemLocalState>({
        key,
        // THE FULL TUPLE, never `action` alone. `source` changes client
        // behaviour without changing the request, so a manual read must not
        // coalesce into an in-flight River auto-read: the row the manual read
        // should remove would survive.
        intent: `${action}:${source}`,
        // The baseline belongs to the CHAIN, so a write queued behind a failing
        // one rolls back to the last confirmed-good value rather than to
        // whatever the last call happened to see.
        snapshot: () => stateByIdRef.current[itemId] ?? { readAt: null },
        apply: () => {
          applied = true
          beginInFlight(key)
          // ⚠ `apply` RUNS SYNCHRONOUSLY AT CALL TIME, which is what makes this
          // the optimistic path (AC 28): the row paints now and the adapter
          // reconciles behind it. A queued write paints immediately too, and
          // only its request waits.
          optimisticReadAt = action === 'read' ? new Date().toISOString() : null
          setStateById((prev) => ({ ...prev, [itemId]: { readAt: optimisticReadAt } }))

          // ⚠ A MANUAL READ HAS THREE CASES, AND ONLY THE THIRD REMOVES THE ROW
          // HERE. `reader.tsx`'s `apply` splits them the same way, and a build
          // that removes unconditionally fails in two separate places at once:
          //
          //  1. The article is OPEN in the sheet. The row stays listed, dimmed,
          //     until the sheet moves on. `sheetIdx` is derived by looking the
          //     open item up in this list, so removing it now makes the index
          //     `-1`: the "N of total" counter disappears and both pager
          //     buttons disable (AC 13).
          //  2. A SWIPE committed this read. The row must stay rendered and
          //     keep sliding until BOTH halves are in, the slide finished and
          //     the mark settled ok. `finishExit` owns the removal (AC 5).
          //  3. Anything else: an ordinary list row, removed now.
          if (action === 'read' && source === 'manual') {
            if (openItemRef.current?.id === itemId) {
              pendingSheetRemovalRef.current.add(itemId)
              deferredRemoval = true
            } else if (exitingRef.current.has(itemId)) {
              // The swipe owns it. Deliberately nothing here.
            } else {
              removesRow = true
              setItems((prev) => prev.filter((i) => i.id !== itemId))
            }
          }

          // ⚠ ONLY AN AUTO READ IS BADGED. The badge is River's in-row Undo,
          // and River is the only path that leaves a read row on screen to
          // carry one. A manual read either removes the row or defers it to the
          // sheet, and badging those shows an Undo on a row nobody scrolled
          // past.
          badgedJustMarked = action === 'read' && source === 'auto'
          setJustMarked((prev) => {
            const next = new Set(prev)
            if (badgedJustMarked) next.add(itemId)
            else next.delete(itemId)
            return next
          })
          // Un-marking cancels a deferred removal, so the item returns to the
          // list at once rather than waiting for the sheet to close.
          if (action !== 'read') pendingSheetRemovalRef.current.delete(itemId)
        },
        rollback: (baseline) => {
          // ⚠ EVERY OPTIMISTIC WRITE THE APPLY MADE IS REVERSED HERE, and the
          // badge is the one that is easy to miss: leaving it standing shows an
          // in-row Undo for a read that never happened.
          //
          // Reconciled, not blind: only undo the read-state write if it is
          // still the value this call wrote. A refetch or a later mark that has
          // since moved it owns it now.
          setStateById((prev) => (prev[itemId]?.readAt !== optimisticReadAt ? prev : { ...prev, [itemId]: baseline }))
          if (badgedJustMarked) {
            setJustMarked((prev) => {
              const next = new Set(prev)
              next.delete(itemId)
              return next
            })
          }
          if (deferredRemoval) pendingSheetRemovalRef.current.delete(itemId)
          // Put the row back. An optimistic removal is only honest if its
          // failure path can undo it.
          if (removesRow) void loadUnread()
        },
        send: () => adapter.mark(itemId, action),
        onError: () => {
          // A River auto-mark is not an action the visitor took, so a failure
          // is not news they can act on, and one scroll past thirty rows would
          // queue thirty toasts. The rollback still runs, so the row correctly
          // stays unread. `reader.tsx` narrows the auto path the same way.
          if (source === 'auto') return
          toast.error('Could not update that item', { id: `mark-${itemId}`, action: undefined })
        },
      })

      if (applied) endInFlight(key)
      // ⚠ THE FAILURE RETURN CARRIES NO `state`, AND THAT IS DELIBERATE. Two
      // rounds were spent trying to name the item's state here correctly, and
      // both answers were wrong on at least one of the core's four call paths:
      // `snapshot` runs only when the key is idle, `rollback` is skipped for a
      // superseded call, a coalesced call runs no hook at all, and the live
      // mirror holds the OPTIMISTIC value at this moment rather than a baseline.
      //
      // Nothing reads it. The shared modules type `mark` as returning `unknown`,
      // and this route's only consumer, `markReadWithUndoInner`, reads `ok`.
      // Reporting a value nobody consumes and no path can compute correctly is
      // how two review rounds got spent on a lie with no reader.
      if (!outcome.ok) return { ok: false }

      // The adapter stamps its answer when the call is MADE, so this is
      // reconciled too: a blind write re-applies a stale answer whenever a
      // later mark on the same item has already landed.
      const result = outcome.result as MarkResult | undefined
      if (result) {
        setStateById((prev) =>
          prev[itemId]?.readAt === optimisticReadAt ? { ...prev, [itemId]: result.state } : prev,
        )
      }

      // ⚠ NO COUNT ARITHMETIC HERE. `reconcileCounts` owns the tree, for the
      // reason written on it: the arithmetic needed an inverse on this
      // function's failure path, and three review rounds found three different
      // inverses wrong. Nothing to invert is the fix.
      await reconcileCounts()
      return { ok: true, state: result?.state ?? { readAt: optimisticReadAt } }
    },
    // `loadUnread` and `reconcileCounts` are both stable, so this callback is
    // stable too, which is what lets the auto-mark observer depend on it without
    // being rebuilt on every keystroke.
    [adapter, beginInFlight, endInFlight, loadUnread, reconcileCounts],
  )

  const readToggle =(itemId: string, isRead: boolean, className: string) => (
    <button
      type="button"
      data-testid={isRead ? 'mark-unread' : 'mark-read'}
      aria-pressed={isRead}
      onClick={() => void mark(itemId, isRead ? 'unread' : 'read')}
      className={className}
    >
      {isRead ? 'Mark unread' : 'Mark read'}
    </button>
  )

  // Returns whatever row the ref is holding to its resting position and clears
  // the ref. Takes the gesture from the REF rather than from the row handling the
  // event: one ref is shared by every row, so a second finger landing on row B
  // ends row A's gesture and row A's own touchend never fires with a matching id.
  const settleRowSwipe = () => {
    const held = rowTouchRef.current
    rowTouchRef.current = null
    if (!held) return
    if (held.surface) {
      held.surface.style.transition = `transform ${SWIPE_SETTLE_MS}ms ease-out`
      held.surface.style.transform = ''
    }
    if (held.reveal) {
      held.reveal.style.transition = `opacity ${SWIPE_SETTLE_MS}ms ease-out`
      held.reveal.style.opacity = '0'
    }
  }

  // Is this row inside an exit window AND still visibly slid away? Both halves
  // are needed, and the second is why this is a function rather than a `.has()`.
  //
  // The list is virtualized, so scrolling a row out of the overscan window and
  // back remounts it as a FRESH node carrying no inline transform: it renders at
  // rest, dimmed by its optimistic `readAt`, looking like any ordinary read row.
  // The record still exists, but the thing that justifies making the row inert,
  // the slot a slid-away surface still occupies, is gone. A row that looks
  // normal has to behave normally, or it silently swallows every tap and swipe
  // for the rest of the mount.
  //
  // Testing the CAPTURED element's `isConnected` is what tells the two states
  // apart: the record holds the node the gesture moved, and the virtualizer
  // detaches exactly that node when it recycles the row.
  const isMidExit = (itemId: string) => {
    const record = exitingRef.current.get(itemId)
    if (!record) return false
    return record.surface ? record.surface.isConnected : true
  }

  // A stranded record leaves a row that never leaves the list again, and a
  // stranded timer fires into an unmounted tree. `finishExit` clears the timer
  // on every decision it takes; this covers the unmount, which it cannot.
  useEffect(() => {
    const records = exitingRef.current
    return () => {
      for (const record of records.values()) if (record.timer) clearTimeout(record.timer)
      records.clear()
    }
  }, [])

  // The single decision point. Two writers feed it, the slide finishing and the
  // mutation settling, and it runs after EITHER, because neither knows whether
  // the other has already happened.
  const finishExit = (itemId: string) => {
    const record = exitingRef.current.get(itemId)
    if (!record) return
    // Read from the LIVE mirror at decision time, never captured when the
    // gesture committed: the row stays listed for the whole exit window so it
    // remains reachable by keyboard and by its own toggle, and a superseding
    // `unread` must apply.
    const decision = decideExit(record, Boolean(stateByIdRef.current[itemId]?.readAt))
    if (decision === 'wait') return
    if (record.timer) clearTimeout(record.timer)
    // Deleted before either branch acts, so a second writer arriving late finds
    // nothing and returns. Exactly one may win per id.
    exitingRef.current.delete(itemId)
    if (decision === 'remove') {
      setItems((prev) => prev.filter((i) => i.id !== itemId))
      return
    }
    if (record.surface) {
      record.surface.style.transition = `transform ${SWIPE_SETTLE_MS}ms ease-out`
      record.surface.style.transform = ''
    }
    if (record.reveal) {
      record.reveal.style.transition = `opacity ${SWIPE_SETTLE_MS}ms ease-out`
      record.reveal.style.opacity = '0'
    }
  }

  // A swipe leaves no button behind to press again and the row goes the moment
  // it lands, so the undo travels with the confirmation (AC 9).
  //
  // ⚠ THE RECORD IS CAPTURED FIRST, ahead of everything that can throw, and the
  // whole body is guarded below. The exit record is deleted in exactly one
  // place, `finishExit`, and that place is only reachable once `outcome` leaves
  // `'pending'`, which only this function sets. So anything that throws between
  // the seed and the settle strands the record forever. A stranded record is
  // worse than a row that never leaves: `isMidExit` makes the row inert while a
  // record exists, so it becomes an ordinary-looking row that silently swallows
  // every tap and every swipe until the demo remounts.
  const markReadWithUndo = async (item: UnreadItem) => {
    const seeded = exitingRef.current.get(item.id)
    try {
      return await markReadWithUndoInner(item, seeded)
    } catch (thrown) {
      // Not rethrown. The one caller does `void markReadWithUndo(item)`, so a
      // rethrow is an unhandled rejection nobody sees AND still leaves the
      // record stranded. Resolving it as failed slides the row back into the
      // list, which is the honest outcome of a read that never completed.
      if (seeded && exitingRef.current.get(item.id) === seeded) {
        seeded.outcome = 'failed'
        finishExit(item.id)
      }
      console.error('markReadWithUndo failed', thrown)
    }
  }

  const markReadWithUndoInner = async (item: UnreadItem, seeded: ExitRecord | undefined) => {
    // Sliced by code point: a plain `.slice(0, 40)` can cut an emoji in half and
    // leave a replacement character in the confirmation.
    const chars = Array.from(decodeEntities(item.title))
    const shortTitle = chars.length > 40 ? `${chars.slice(0, 40).join('')}…` : chars.join('')
    // OPTIMISTIC, so it fires before the await, matching the state change the
    // visitor can already see. `toast.success` is a TYPE-SETTING variant, never
    // the bare `toast()`: only the type variants route through sonner's `create`
    // and merge into an existing id, so a bare call could never be replaced.
    toast.success(`Marked "${shortTitle}" as read`, {
      id: `mark-${item.id}`,
      duration: 4000,
      action: {
        label: 'Undo',
        onClick: () => {
          void (async () => {
            // `mark` clears `readAt` but never re-adds a row it removed, and the
            // in-row Undo only exists while the row is still on screen. A swiped
            // row is gone, so the scope has to be re-read or Undo does nothing
            // the visitor can see.
            await mark(item.id, 'undo')
            await loadUnread()
          })()
        },
      },
    })
    // AFTER the toast, deliberately. `mark` applies its local patch
    // synchronously, so the row and the counts have already moved by the time
    // this returns.
    const outcome = await mark(item.id, 'read')
    // ⚠ THE SECOND WRITER INTO THE EXIT RECORD, and without it `decideExit` can
    // only ever answer `'wait'`. The record then never leaves the map, the row
    // never leaves the list, and `isMidExit` keeps it inert forever.
    if (!seeded || exitingRef.current.get(item.id) !== seeded) return
    seeded.outcome = outcome?.ok ? 'ok' : 'failed'
    finishExit(item.id)
  }

  // ⚠ THERE IS NO `scopeFeedIds` HELPER ANY MORE, and its absence is the point.
  // It existed to enumerate the feeds a mark-all had to zero by hand, and
  // `reconcileCounts` is what replaced that whole idea. Re-introducing it means
  // re-introducing route-side count arithmetic.

  const markAllInScope = async () => {
    const count = scopeUnread()
    if (count === 0) return
    const result = await adapter.markAllInScope(scope)
    if (!result) return
    const at = new Date().toISOString()
    setStateById((prev) => {
      const next = { ...prev }
      for (const id of result.markedIds) next[id] = { readAt: at }
      return next
    })

    // AC 9: immediate, with an Undo that travels with the confirmation. The
    // rows are already gone by the time this is read, so Undo restores the exact
    // batch the adapter reports and then re-reads the scope.
    //
    // ⚠ RAISED BEFORE EVERY AWAIT BELOW, which is the same rule
    // `markReadWithUndoInner` states for the swipe confirmation. This is the
    // route's one destructive path and nothing catches around it, so an await in
    // front of the toast means a rejected read leaves the batch marked read with
    // no Undo affordance ever offered. The reads cannot reject today; the
    // ordering is what keeps that from mattering later.
    toast(`Marked ${count} item${count === 1 ? '' : 's'} as read`, {
      duration: 6000,
      action: {
        label: 'Undo',
        onClick: () => {
          void (async () => {
            const undone = await adapter.undoMarkAll(result.markedIds)
            // A SHORT COUNT IS A PARTIAL UNDO and must not be announced as a
            // whole one. The fixture restores every id it still holds, so a
            // short count means an id was already gone, and the visitor needs
            // to know the list they get back is not the list they had.
            const restored = undone?.restored ?? 0
            setStateById((prev) => {
              const next = { ...prev }
              for (const id of result.markedIds) next[id] = { readAt: null }
              return next
            })
            // Both reads run whatever the outcome. A partial undo needs the
            // counts as much as a whole one does, and the honest answer to
            // "what is unread now" is the same question in both cases.
            await Promise.all([loadUnread(), reconcileCounts()])
            if (restored === result.markedIds.length) toast.success('Restored', { duration: 1500 })
            else toast.error('Could not restore all of them', { duration: 3000 })
          })()
        },
      },
    })

    // ⚠ NO SNAPSHOT, AND NO COUNT ARITHMETIC IN EITHER DIRECTION. This function
    // wrote the counts by hand for two rounds, and the Undo had to reverse that
    // write by hand in turn. The reversal was wrong twice: first it did not
    // happen, then it happened as a blind whole-tree overwrite that discarded
    // every count another mutation had written inside the six-second window.
    // `reconcileCounts` asks the adapter instead, on both paths.
    //
    // The list repaints from the scoped read beside it, which is what makes the
    // mark-all visible immediately.
    await Promise.all([loadUnread(), reconcileCounts()])
  }

  const runSave = async (itemId: string, why: string) => {
    const key = saveKey(itemId)
    // The no-chaining rule again, because the failure toast's Retry and the
    // sheet's own Retry both call in here directly and bypass `doSave`.
    if (saveBusy(itemId)) return
    const draftAtStart = interruptedDraft(itemId)
    let applied = false
    let optimisticReadAt: string | null = null
    let deferredRemoval = false
    let removesRow = false

    const outcome = await mutatorRef.current!.mutate<ItemLocalState>({
      key,
      // The why-line is part of the tuple that determines both the request and
      // the local patch, so two saves of one article with DIFFERENT why-lines
      // are two intents and queue; an identical repeat coalesces.
      intent: `save:${why}`,
      snapshot: () => stateByIdRef.current[itemId] ?? { readAt: null },
      apply: () => {
        applied = true
        beginInFlight(key)
        // ⚠ THE READ STAMP, AND ITS ABSENCE WAS A SIX-ROUND DEFECT. A save is
        // terminal: it marks the item read, and AC 14 says so. `reader.tsx`'s
        // save `apply` stamps it for the same reason, and on the DEFERRED path
        // it is the only thing the visitor sees, because the row stays in place.
        // This route omitted it entirely, and a list refetch on the success path
        // hid that by replacing `items` wholesale. Removing the refetch is what
        // finally made it visible: the sheet toggle still said "Mark read" over
        // an article that had just been saved.
        optimisticReadAt = new Date().toISOString()
        setStateById((prev) => ({ ...prev, [itemId]: { readAt: optimisticReadAt } }))

        // ⚠ TWO CASES, WHERE `mark` HAS THREE. A save has no swipe path, so
        // there is no `exitingRef` branch to make. Saving the article that is
        // OPEN in the sheet must not remove its row while the sheet is still on
        // screen: `sheetIdx` is derived by looking the open item up in this
        // list, so the "N of total" counter unmounts and both pager buttons
        // disable. `reader.tsx`'s save `apply` makes the same two-case split.
        if (openItemRef.current?.id === itemId) {
          pendingSheetRemovalRef.current.add(itemId)
          deferredRemoval = true
        } else {
          removesRow = true
          setItems((prev) => prev.filter((i) => i.id !== itemId))
        }
      },
      rollback: (baseline) => {
        setStateById((prev) => (prev[itemId]?.readAt !== optimisticReadAt ? prev : { ...prev, [itemId]: baseline }))
        // ⚠ THE DEFERRAL IS CANCELLED HERE, and forgetting it is worse than
        // never deferring at all. The id sits in `pendingSheetRemovalRef` until
        // the sheet moves on, so a failed save would tell the visitor it failed,
        // put the row back, and then delete that row the moment they closed the
        // sheet. `mark`'s rollback carries the same line, and so does
        // `reader.tsx`'s.
        if (deferredRemoval) pendingSheetRemovalRef.current.delete(itemId)
        // Put it back. The optimistic removal above is only honest if the
        // failure path can undo it.
        if (removesRow) void loadUnread()
      },
      send: () => adapter.save(itemId, why),
      // ⚠ A TOAST, NOT `setSaveError`, because the prompt is already closed by the
      // time this can run. `doSave` closes it optimistically at confirm time, so
      // an inline prompt error has nowhere to render, and on the list path
      // `apply` has removed the row that would have carried it. `/reader`
      // reaches for a toast here for the same reason, and its `onError` explains
      // why this must not touch the open prompt either.
      onError: () => {
        setFailedSaves((prev) => ({ ...prev, [itemId]: why }))
        toast.error('Could not save that item', {
          id: `save-${itemId}`,
          duration: 10000,
          action: { label: 'Retry', onClick: () => void runSave(itemId, why) }, // the mutation reports its own outcome, so there is nothing here to await
        })
      },
    })

    if (applied) endInFlight(key)
    if (!outcome.ok) return

    // A Retry toast left over from an earlier failure would send its OLD words
    // over the ones that just went through.
    toast.dismiss(`save-${itemId}`)
    settleSaved(itemId, draftAtStart)

    const result = outcome.result as SaveResult | undefined
    if (result) {
      setStateById((prev) =>
        prev[itemId]?.readAt === optimisticReadAt ? { ...prev, [itemId]: result.state } : prev,
      )
    }

    // ⚠ `demo_save`, NEVER `save_created`. Both routes render through the same
    // `SavePrompt`, so the only thing keeping the two events apart is that the
    // CALLER owns the completion path. Do not move this into a shared module:
    // that is the single edit that would make the demo report real saves.
    //
    // The matching note is in `reader.tsx`'s `runSave`, which fires
    // `save_created` from the same position for the same reason. The two are a
    // PAIR and cite each other by symbol; either one alone reads as a local
    // quirk rather than as the boundary it is.
    void op()?.track('demo_save') // telemetry, never awaited: the save is already settled and the beacon must not delay the UI

    // ⚠ THE SHEET STAYS OPEN AND THE UNREAD LIST IS NOT REFETCHED, and both are
    // `reader.tsx`'s behaviour rather than demo choices. Its save leaves the
    // reader on the article they just saved, with the row deferred out of the
    // list so the pager stays anchored, and it refetches the OUTBOX only. A list
    // refetch here would replace `items` with a list the adapter no longer
    // counts the saved item in, so the deferred row would vanish anyway and
    // `sheetIdx` would go to `-1`.
    //
    // `reconcileCounts` is in the list because a save is terminal, so it takes
    // an item out of the unread pool exactly as a read does.
    await Promise.all([loadOutbox(), reconcileCounts()])
  }

  const doSave = async (itemId: string) => {
    const why = whyDraft.trim()
    if (!why) {
      setSaveError('A why-line is required.')
      return
    }
    // ONE definition of the no-chaining rule, ported from `reader.tsx`'s
    // `doSave`. A second confirm while one is pending would queue a second save
    // on the same article behind the first.
    if (saveBusy(itemId)) {
      setSaveError('Still saving this one, give it a moment.')
      return
    }
    // ⚠ THE PROMPT CLOSE LIVES HERE, BEFORE THE AWAIT, and `reader.tsx` puts
    // it in exactly the same place for reasons that apply identically here.
    // `doSave` is the only caller that knows the open prompt is THIS item's,
    // because it runs synchronously off the visitor's confirm. `runSave` knows
    // neither: it re-runs on a Retry, by which time the prompt may belong to
    // another item, and it does not run AT ALL for a coalesced duplicate, whose
    // prompt would then stay open forever.
    //
    // Clearing after the await instead left the prompt on screen for the whole
    // settle window, measured at 308ms by review round 12, which `/reader` does
    // not do. That was a real divergence rather than a fixture artefact.
    //
    // ⚠ THE RULE IS `riverbed-optimistic-mutations.md`'s AC 11, NOT THIS SPEC'S.
    // `riverbed-demo-parity.md`'s AC 11 is Swipe, and this file cites that one
    // too, so an unqualified "AC 11" here resolves confidently to the wrong
    // requirement. Name the spec at every citation of it.
    setSavingItemId(null)
    setWhyDraft('')
    setSaveError(null)
    await runSave(itemId, why)
  }

  // ⚠ A REAL PENDING CHECK, NOT `() => false`. It read `false` as a constant on
  // the argument that a fixture save is never in flight long enough to disable a
  // control, and that stopped being true twice over: writes settle after
  // `FIXTURE_WRITE_SETTLE_MS`, and the sheet now stays open after a save, so a
  // second confirm on the same article is reachable in that window.
  // `reader.tsx` refuses a chained save for a reason it writes out at length,
  // and the shared core makes the same answer available here for free.
  const saveBusy = (itemId: string) => mutatorRef.current!.pending(saveKey(itemId)) > 0

  const openArticle = async (item: UnreadItem, source: 'unread' | 'history' = 'unread') => {
    setSheetSource(source)
    setOpenItem(item)
    setSelectedId(item.id)
    openReturnRef.current = { id: item.id, index: items.findIndex((i) => i.id === item.id) }
    setOpenContent({ status: 'loading' })
    const result = await adapter.openItem(item.id)
    setOpenContent(result.status === 'ok' ? { status: 'ok', html: result.html } : { status: 'failed' })
  }

  // The read-time estimate the sheet reports. Derived from the LOADED body
  // rather than the summary, so it answers for what the reader is about to read,
  // and `null` while the body is still loading rather than a number that jumps.
  const readTimeMin = useMemo<number | null>(() => {
    if (openContent.status !== 'ok' || !openContent.html) return null
    const words = openContent.html.replace(/<[^>]*>/g, ' ').trim().split(/\s+/).filter(Boolean).length
    if (!words) return null
    return Math.max(1, Math.round(words / WORDS_PER_MINUTE))
  }, [openContent])

  // Flush the deferred sheet removals when the sheet moves to another article
  // or closes. The currently open item is never dropped here, which is the
  // whole point of the deferral: while it is open it has to stay in the list so
  // the pager can find it.
  useEffect(() => {
    const openId = openItem?.id
    const pending = pendingSheetRemovalRef.current
    if (pending.size === 0) return
    const toRemove = [...pending].filter((id) => id !== openId)
    if (toRemove.length === 0) return
    const removeSet = new Set(toRemove)
    setItems((prev) => prev.filter((i) => !removeSet.has(i.id)))
    for (const id of toRemove) pending.delete(id)
  }, [openItem])

  const historyToItem = (h: (typeof history)[number]): UnreadItem => ({
    id: h.id,
    title: h.title ?? '',
    summary: h.summary,
    url: h.url,
    publishedAt: h.publishedAt,
    feedId: h.feedId ?? '',
    feedTitle: h.feedTitle ?? '',
  })

  const navigateSheet = (dir: 1 | -1, { closeAtEnd = false }: { closeAtEnd?: boolean } = {}) => {
    const list: UnreadItem[] =
      sheetSourceRef.current === 'history'
        ? historyRef.current.map(historyToItem)
        : items
    const current = openItem ? list.findIndex((i) => i.id === openItem.id) : -1
    if (current < 0) return
    const next = list[current + dir]
    if (
      openItem && dir === 1 && (next || closeAtEnd) && sheetSourceRef.current !== 'history' &&
      defaultModeRef.current === 'river' && !stateById[openItem.id]?.readAt
    ) {
      void mark(openItem.id, 'read', 'auto') // a failed auto mark undoes itself and says nothing
    }
    if (!next) {
      if (closeAtEnd) setOpenItem(null)
      return
    }
    void openArticle(next, sheetSourceRef.current)
  }

  const markUnreadInHistorySheet = async (itemId: string) => {
    const list = historyRef.current
    const at = list.findIndex((h) => h.id === itemId)
    const { ok } = await mark(itemId, 'unread')
    if (!ok) return
    if (openItemRef.current?.id === itemId) {
      const stillRead = (h: (typeof list)[number]) => stateByIdRef.current[h.id]?.readAt !== null
      const successor = list.slice(at + 1).find(stillRead) ?? list.slice(0, Math.max(at, 0)).reverse().find(stillRead)
      if (successor) void openArticle(historyToItem(successor), 'history') // the sheet shows its own load failure
      else setOpenItem(null)
    }
    await Promise.all([loadHistory(), loadUnread()])
  }

  const visibleItems = items
  const isGrid = layout === 'grid'
  const rowEstimate = ROW_HEIGHTS[layout][layout === 'list' ? density : 'comfortable']
  const virtualizer = useVirtualizer({
    count: visibleItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowEstimate,
    overscan: 6,
    // SSR and first paint: `getScrollElement` is null server-side, so without a
    // rect the virtualizer renders ZERO rows and the list stays blank until the
    // client measures. Both SSR and the first client render use this same rect,
    // so hydration matches.
    initialRect: { width: 1280, height: 1400 },
  })

  // Mandatory: changing `estimateSize`'s return value alone does NOT invalidate
  // the measurement cache, and no row wires up `measureElement`. Only
  // `virtualizer.measure()` re-lays out, so rows would otherwise render at stale
  // heights when layout or density changes.
  useEffect(() => {
    virtualizer.measure()
  }, [layout, density, virtualizer])

  // ⚠ IT RETURNS A CLEANUP, and the return is not decoration. The list is
  // virtualized, so React detaches and recycles row nodes constantly. Without the
  // unobserve every recycled node stays observed for the life of the observer,
  // and the observer holds it alive. `reader.tsx`'s does the same.
  const rowRef = (node: HTMLDivElement | null) => {
    if (!node || !observerRef.current) return
    observerRef.current.observe(node)
    return () => observerRef.current?.unobserve(node)
  }

  // River auto-mark: one IntersectionObserver, attached per rendered row.
  // "Scrolled fully past" means the row WAS intersecting and then exits with its
  // bottom edge above the container's own top edge, not merely not-intersecting,
  // which also covers "never scrolled to".
  //
  // It keys on the GLOBAL mode read from the live mirror at fire time (AC 7), not
  // on a per-item dataset value, so flipping the toggle does not rebuild it.
  useEffect(() => {
    const container = scrollRef.current
    if (!container) return
    // Reset the was-visible map whenever the observer is re-created for a new
    // scope, view or layout. A stale `true` left by a previously rendered list,
    // plus a row that re-mounts already above the viewport, satisfies the
    // "scrolled past" test and auto-marks an item the visitor never passed.
    wasVisibleRef.current.clear()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.itemId
          if (!id) continue
          if (entry.isIntersecting) {
            wasVisibleRef.current.set(id, true)
            continue
          }
          const wasVisible = wasVisibleRef.current.get(id)
          const rootTop = entry.rootBounds?.top ?? 0
          const scrolledPastUpward = entry.boundingClientRect.bottom < rootTop
          if (
            wasVisible &&
            scrolledPastUpward &&
            defaultModeRef.current === 'river' &&
            !stateByIdRef.current[id]?.readAt
          ) {
            // ⚠ `'auto'`, as paging on in `navigateSheet` passes too. Without it
            // the river reflows under the reader mid-scroll and takes the Undo
            // with it.
            void mark(id, 'read', 'auto')
          }
          wasVisibleRef.current.set(id, false)
        }
      },
      { root: container, threshold: 0 },
    )
    observerRef.current = observer
    // Re-observe every currently rendered row explicitly: a scope change alters
    // the list without remounting rows React reuses by key, so a mount-only ref
    // callback would stop observing them.
    container.querySelectorAll('[data-item-id]').forEach((row) => observer.observe(row))
    return () => {
      observer.disconnect()
      observerRef.current = null
    }
    // ⚠ `view`, `selectedFeed`, `selectedFolder` AND `loaded` ARE LOAD-BEARING,
    // for the same reason `reader.tsx` lists them. `ReaderItemList` is the only
    // thing that renders the scroll container, and it unmounts entirely for
    // Recently read, for Outbox, for the empty state and before the first load.
    // The container this effect captured is then detached, and without these
    // dependencies nothing re-creates the observer when the list comes back.
    // River is silently dead for the rest of the session, and the visitor sees
    // an ordinary-looking list that never marks anything read.
  }, [mark, visibleItems.length, layout, density, view, selectedFeed, selectedFolder, loaded])

  // Published by `MarketingLayout` while its own drawer is open. `false` on any
  // page that layout does not wrap, which is how `/reader` is unaffected without
  // this route or the shared primitive ever asking which route it is on.
  const shortcutsSuppressed = useShortcutsSuppressed()

  // This effect IS AC 10, and the suppression guard inside it is AC 20.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // ⚠ THE WHOLE HANDLER YIELDS, INCLUDING `Escape`, and that is wider than
      // the step's own wording, which names `j`/`k`/`o`/`m`/`s` (AC 20).
      //
      // AC 20 (b) says `Escape` closes the site drawer, and (c) says that with
      // the site drawer closed `Escape` closes the frame's surface **and
      // nothing else**. Suppressing only the letters leaves one path where both
      // happen at once: the save prompt is inline rather than modal, so a
      // visitor can open it, open the site drawer over it, then press `Escape`
      // and dismiss both. Yielding the whole handler is what makes (b) exactly
      // true, and there is nothing lost: while the site drawer is open, its
      // scrim covers the frame, so no frame surface is reachable to close.
      if (shortcutsSuppressed) return
      const target = e.target as HTMLElement | null
      // Never steal a key from a field. The why-line input is the one that
      // matters, and it is reachable in both the list and the sheet.
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      // The open article owns the shortcuts, as in `reader.tsx`: the arrows page,
      // `s` and `m` act on it, and nothing reaches the list behind it.
      // Radix handles Escape inside the sheet, including a note's first Escape.
      if (openItem) {
        const key = e.key.toLowerCase()
        if (key === 'arrowright' || key === 'arrowleft') {
          e.preventDefault()
          navigateSheet(key === 'arrowright' ? 1 : -1)
        } else if (key === 's') {
          e.preventDefault()
          startSave(openItem.id)
        } else if (key === 'm' && savingItemId !== openItem.id) {
          e.preventDefault()
          if (sheetSourceRef.current === 'history') void markUnreadInHistorySheet(openItem.id) // `mark` reports its own failure
          else void mark(openItem.id, stateById[openItem.id]?.readAt ? 'unread' : 'read') // `mark` reports its own failure
        }
        return
      }
      const list = visibleItems
      const index = selectedId ? list.findIndex((i) => i.id === selectedId) : -1

      if (e.key === 'Escape') {
        if (savingItemId) {
          setSavingItemId(null)
          setSaveError(null)
          return
        }
        return
      }
      if (e.key === 'j' || e.key === 'k') {
        e.preventDefault()
        const next = list[Math.min(Math.max(index + (e.key === 'j' ? 1 : -1), 0), list.length - 1)]
        if (next) setSelectedId(next.id)
        return
      }
      const current = index >= 0 ? list[index] : null
      if (!current) return
      if (e.key === 'o') {
        e.preventDefault()
        void openArticle(current)
        return
      }
      if (e.key === 'm') {
        e.preventDefault()
        void mark(current.id, stateById[current.id]?.readAt ? 'unread' : 'read')
        return
      }
      if (e.key === 's') {
        e.preventDefault()
        startSave(current.id)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [visibleItems, selectedId, openItem, savingItemId, startSave, stateById, mark, shortcutsSuppressed])

  const activeView: ActiveView = { kind: 'shared', view }
  const outboxPending = outbox.length
  const visibleFolders = folders

  // The SUM of the per-key counters, not the number of keys: two overlapping
  // marks on one item are two mutations in flight, and reporting one of them is
  // the defect `inFlight`'s counter exists to prevent.
  const inFlightCount = [...inFlight.values()].reduce((total, held) => total + held, 0)

  // AC 28's affordance. Rendered ONLY behind the capability, which defaults off,
  // so `/reader` keeps its current DOM exactly as AC 2 requires.
  //
  // ⚠ IT IS `aria-hidden` AND VISUALLY EMPTY ON PURPOSE. It exists so a gate can
  // observe the window between the optimistic paint and the adapter settling; it
  // is not a spinner, and announcing a transient count to a screen reader on
  // every mark would be noise the product does not have.
  const optimisticAffordance = capabilities.optimisticAffordance ? (
    <span
      data-testid="optimistic-inflight"
      data-count={inFlightCount}
      aria-hidden
      className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0"
    />
  ) : null

  return (
    <>
      {/* Direction B, top to bottom: site nav (MarketingLayout's), then the
          sample-data banner AT PAGE LEVEL, then the fixed-height frame, then the
          footer directly beneath it. The banner and the frame are DIRECT
          SIBLINGS on purpose: AC 18 asserts the banner is a sibling above the
          frame rather than a descendant of it, so an extra wrapper around either
          one would break that assertion on a correct build. */}
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-6 py-8">
        <div
          data-testid="demo-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-secondary px-4 py-3"
        >
          <p data-testid="demo-banner-copy" className="text-sm text-muted-foreground">
            {DEMO_BANNER_COPY}
          </p>
          <a
            href="/#waitlist"
            data-testid="waitlist-cta"
            className="rounded-md bg-primary px-3.5 py-2 text-sm font-semibold text-primary-foreground no-underline transition-opacity hover:opacity-90"
          >
            Join the waitlist
          </a>
        </div>

        {/* ⚠ STILL NO `overflow-hidden`, AND THE ABSENCE IS STILL DELIBERATE.
            `contain-paint` below clips this box's descendants, which is the
            same visual result by a mechanism that also makes the frame a
            containing block. Adding `overflow-hidden` on top would hide an
            escaping surface rather than contain it, and step 2's gate would
            then pass on a build where nothing honoured `layout.containment`.
            The gate asserts `contain: paint` by name for exactly that reason.

            `relative` is load-bearing beside it: the sidebar rail and the two
            sheets go `absolute` under `containment: 'framed'`, and this is the
            ancestor they resolve against. */}
        <div
          ref={setFrameEl}
          data-testid="demo-frame"
          className={`relative flex contain-paint ${DEMO_FRAME_HEIGHT_CLASS} min-h-0 flex-col rounded-xl border border-border`}
        >
          {optimisticAffordance}
          <ReaderShell
            activeView={activeView}
            themeOverride={override}
            themePref={pref}
            sidebarOpen={!sidebarCollapsed}
            onSidebarOpenChange={(open) => setSidebarCollapsed(!open)}
            capabilities={capabilities}
            sidebar={
              <ReaderSidebar
                sidebarCollapsed={sidebarCollapsed}
                // ⚠ EMPTY, and that is the whole mechanism for the six absent rows.
                // Add feed, Manage feeds, Settings, Account, Reload app and Log out
                // are absent because nothing supplies them, not because a shared
                // module asks which route it is on (AC 4, AC 12).
                hostNavItems={adapter.hostNavItems}
                activeView={activeView}
                onSelectSharedView={setView}
                onSelectScope={({ feed, folder }) => {
                  setSelectedFeed(feed)
                  setSelectedFolder(folder)
                  setView('unread')
                }}
                outboxPending={outboxPending}
                totalUnread={totalUnread}
                selectedFeed={selectedFeed}
                selectedFolder={selectedFolder}
                visibleFolders={visibleFolders}
                allFolders={allFolders}
                collapsedFolders={collapsedFolders}
                toggleFolderOpen={toggleFolderOpen}
                // ⚠ EVERY MEMBER BELOW IS INERT, and `capabilities.folderEditing`
                // is what makes it unreachable rather than these values. The props
                // stay required on purpose: optional ones would let this route omit
                // the block and still compile with the flag left ON, which is the
                // failure the flag exists to prevent.
                dragOverKey={null}
                setDragOverKey={NOOP_SET_STRING}
                onFeedDragOver={NOOP}
                onFeedDrop={NOOP}
                draggingFeedRef={inertDragRef}
                creatingFolder={false}
                setCreatingFolder={NOOP_SET_BOOL}
                standaloneFolderDraft=""
                setStandaloneFolderDraft={NOOP_SET_STRING_VALUE}
                createStandaloneFolder={NOOP}
                renamingFolderId={null}
                setRenamingFolderId={NOOP_SET_STRING}
                folderRenameDraft=""
                setFolderRenameDraft={NOOP_SET_STRING_VALUE}
                renameFolder={NOOP}
                folderMenuOpenId={null}
                setFolderMenuOpenId={NOOP_SET_STRING}
                deleteFolder={NOOP}
                renamingSubId={null}
                setRenamingSubId={NOOP_SET_STRING}
                renameDraft=""
                setRenameDraft={NOOP_SET_STRING_VALUE}
                renameFeed={NOOP}
                newFolderSubId={null}
                setNewFolderSubId={NOOP_SET_STRING}
                newFolderDraft=""
                setNewFolderDraft={NOOP_SET_STRING_VALUE}
                createFolderAndMove={NOOP}
                feedMenuOpenId={null}
                setFeedMenuOpenId={NOOP_SET_STRING}
                moveFeed={NOOP}
                refreshFeed={NOOP}
                unsubscribe={NOOP}
                manageNote={null}
                setManageNote={NOOP_SET_STRING}
                capabilities={capabilities}
              />
            }
            toolbar={
              <ReaderToolbar
                activeView={activeView}
                sidebarCollapsed={sidebarCollapsed}
                defaultMode={defaultMode}
                setDefaultModePref={setDefaultMode}
                layout={layout}
                setLayoutPref={setLayout}
                density={density}
                setDensityPref={setDensity}
                pref={pref}
                // Unreachable: `capabilities.themeControl` is false, so the control
                // does not render. Supplied because the prop is required, and it must
                // not write anything if the flag is ever flipped by a gate (AC 16).
                setTheme={NOOP}
                busy={false}
                capabilities={capabilities}
              />
            }
            scopeStrip={<ReaderScopeStrip label={scopeLabel()} unread={scopeUnread()} failing={scopeFailing()} />}
            actionBar={
              <ReaderActionBar
                // Refresh is off, so none of the first four can be raised here.
                refreshing={false}
                refreshScope={NOOP}
                probeHasNew={false}
                kickStatus={null}
                redditScheduleNotice={null}
                scopeUnread={scopeUnread()}
                markAllInScope={markAllInScope}
                capabilities={capabilities}
              />
            }
            overlays={
              <ReaderArticleSheet
                capabilities={capabilities}
                openItem={openItem}
                setOpenItem={setOpenItem}
                openContent={openContent}
                sheetSource={sheetSource}
                visibleItems={visibleItems}
                history={history}
                stateById={stateById}
                readTimeMin={readTimeMin}
                scrollRef={scrollRef}
                navigateSheet={navigateSheet}
                openReturnRef={openReturnRef}
                touchStartRef={touchStartRef}
                mark={mark}
                markUnreadInHistorySheet={markUnreadInHistorySheet}
                readToggle={readToggle}
                savingItemId={savingItemId}
                setSavingItemId={setSavingItemId}
                whyDraft={whyDraft}
                setWhyDraft={setWhyDraft}
                saveError={saveError}
                setSaveError={setSaveError}
                startSave={startSave}
                whyInputSheetRef={whyInputSheetRef}
                doSave={doSave}
                pendingSaveItemIds={pendingSaveItemIds}
                failedSaves={failedSaves}
                saveBusy={saveBusy}
                runSave={runSave}
                sheetHintDismissed={sheetHintDismissed}
                // A plain non-persisting setter. `/reader` writes
                // `riverbed:sheetHintDismissed` here; `/demo` must not write any
                // localStorage key of its own (AC 16).
                dismissSheetHint={() => setSheetHintDismissed(true)}
              />
            }
          >
            {view === 'outbox' ? (
              <ReaderOutboxView
                outbox={outbox}
                outboxPending={outboxPending}
                confirmRemoveId={confirmRemoveId}
                setConfirmRemoveId={setConfirmRemoveId}
                onRetry={async (saveId) => {
                  await adapter.retrySave(saveId)
                  await loadOutbox()
                }}
                onRemove={async (save) => {
                  await adapter.removeSave(save.id)
                  // ⚠ THE ITEM'S READ STATE IS CLEARED BEFORE THE REFETCH, and
                  // `loadUnread` cannot do it. That read seeds with `??=`, so it
                  // never overwrites a key it already holds: an item auto-read in
                  // River, then saved, then removed from the outbox comes back
                  // still carrying its old `readAt`. It would render dimmed with a
                  // "Mark unread" toggle, `scopeUnread` would skip it, and the
                  // sidebar badge written from the adapter would count it.
                  if (save.itemId) {
                    setStateById((prev) => {
                      const next = { ...prev }
                      delete next[save.itemId!]
                      return next
                    })
                  }
                  // Remove is the undo of a terminal save, so the item returns to
                  // the unread pool and the counts move with it. That makes this a
                  // count-moving path like any other, and it reconciles like one.
                  await Promise.all([loadOutbox(), loadUnread(), reconcileCounts()])
                }}
                onBackToUnread={() => setView('unread')}
                // AC 14: the rendered capture, shown in the row it belongs to. The
                // fixture holds it, so this is the member's only caller in the
                // product and the reason the golden can be asserted in a browser.
                getCapture={adapter.getCapture}
                capabilities={capabilities}
              />
            ) : view === 'history' ? (
              <ReaderHistoryView
                history={history}
                selectedId={selectedId}
                onOpen={(h) =>
                  void openArticle(
                    {
                      id: h.id,
                      title: h.title ?? '',
                      summary: h.summary,
                      url: h.url,
                      publishedAt: h.publishedAt,
                      feedId: h.feedId ?? '',
                      feedTitle: h.feedTitle ?? '',
                    },
                    'history',
                  )
                }
                onMarkUnread={markUnreadInHistorySheet}
                onBackToUnread={() => setView('unread')}
              />
            ) : !loaded ? (
              <p className="p-8 font-sans text-muted-foreground">Loading…</p>
            ) : visibleItems.length === 0 ? (
              // ⚠ NO FOLDER-DETAIL BRANCH HERE, and its absence is
              // `capabilities.folderDetail` being false rather than an oversight.
              // That surface exists for its Add feed call to action, and the fixture
              // supplies no Add feed nav item, so rendering it ships a dead button.
              <EmptyState variant="all-caught-up" />
            ) : (
              <ReaderItemList
                visibleItems={visibleItems}
                stateById={stateById}
                selectedId={selectedId}
                openItem={openItem}
                layout={layout}
                density={density}
                isGrid={isGrid}
                scrollRef={scrollRef}
                virtualizer={virtualizer}
                rowRef={rowRef}
                rowEstimate={rowEstimate}
                pendingSaveItemIds={pendingSaveItemIds}
                justMarked={justMarked}
                gridTemplate={GRID_TEMPLATE}
                gridGap={GRID_GAP}
                savingItemId={savingItemId}
                whyDraft={whyDraft}
                setWhyDraft={setWhyDraft}
                saveError={saveError}
                setSaveError={setSaveError}
                setSavingItemId={setSavingItemId}
                startSave={startSave}
                whyInputListRef={whyInputListRef}
                doSave={doSave}
                readToggle={readToggle}
                openArticle={openArticle}
                mark={mark}
                markReadWithUndo={markReadWithUndo}
                rowTouchRef={rowTouchRef}
                swipeHandledRef={swipeHandledRef}
                exitingRef={exitingRef}
                settleRowSwipe={settleRowSwipe}
                isMidExit={isMidExit}
                finishExit={finishExit}
              />
            )}
          </ReaderShell>
        </div>
      </div>
    </>
  )
}
