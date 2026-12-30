import { Check, Copy, LogOut, Plus, RotateCw, Rss, Settings, UserRound } from 'lucide-react'
import { defaultTokenLabel } from '../../lib/tokenLabel'
import { createApiToken } from '../../lib/tokenCreate'
import { runCreateTokenFlow } from '../../lib/tokenCreateFlow'
import { revokeApiToken } from '../../lib/tokenRevokeFlow'
import type { ApiToken } from '@/payload-types'
import { createFileRoute } from '@tanstack/react-router'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
// One import, one caller: the retirement pass, which has to land its row
// removal and its scroll compensation in the SAME frame. See
// `runRetirementPass` for why an ordinary state update cannot.
import { flushSync } from 'react-dom'

import { getReaderBootstrapFn } from '../../functions/readerBootstrap.functions'
import { accelerateProbe, resetProbeAcceleration, useNewItemsProbe } from './useNewItemsProbe'
import { authClient } from '../../lib/authClient'
import { REFRESH_REDDIT_NOTICE } from '../../lib/feedScheduleCopy'
import { isRedditUrl } from '../../lib/redditHostClass'
import { toast } from 'sonner'

import { moveSubscriptionFolder, renameSubscription, unsubscribeFeed } from '../../lib/feedManageActions'
import { addFeed, findOrCreateFolder, formatOpmlImportSummary, importOpml, pollFeedAdd, pollOpmlImport } from '../../lib/addFeedActions'
import { op } from '../../lib/op'
// The sentinel for the ungrouped bucket in `selectedFolder` state, distinct from
// `null` (= no folder filter active / "All" or a single-feed filter). Imported
// rather than declared here: the server compares against the same string, and it
// used to be a private copy in each module. See `ungroupedFolder.ts`.
import { UNGROUPED_FOLDER } from '../../lib/ungroupedFolder'
import { AddFeedDialog } from './AddFeedDialog'
import { EmptyState } from './reader/EmptyState'
import { FeedIcon } from './reader/FeedIcon'
import { ReaderActionBar } from './reader/ReaderActionBar'
import { ReaderArticleSheet } from './reader/ReaderArticleSheet'
import { ReaderHistoryView } from './reader/ReaderHistoryView'
import { useSavePrompt } from './reader/SavePrompt'
import { ReaderOutboxView } from './reader/ReaderOutboxView'
import { ReaderScopeStrip } from './reader/ReaderScopeStrip'
import { ReaderShell } from './reader/ReaderShell'
import { ReaderSidebar } from './reader/ReaderSidebar'
import { ReaderToolbar } from './reader/ReaderToolbar'
import {
  coerceLayout,
  type Density,
  fieldClass,
  itemBtnClass,
  type Layout,
  READ_RETIRE_DWELL_MS,
  relativeTime,
  ROW_HEIGHTS,
  SWIPE_SETTLE_MS,
} from './reader/shared'
import { createMutator } from './reader/optimisticMutation'
import {
  folderNameKey,
  markCountDelta,
  markKey,
  restoreRemovedRow,
  saveKey,
  subscriptionKey,
  userPrefKey,
  type MarkAction,
  type SaveResponse,
  type UserPrefField,
} from './reader/mutationKeys'
import {
  clearSaveSyncError,
  deleteSave,
  fetchAllFolders,
  fetchApiTokens,
  fetchCaptureTemplate,
  fetchCurrentUser,
  fetchOutbox,
  fetchRecentlyRead,
  fetchUnread,
  openItemContent,
  resaveFromOutbox,
  saveCaptureTemplate,
  sendContentTokenNudgeDismissal,
  sendFolderRename,
  sendMark,
  sendMarkAll,
  sendMarkAllUndo,
  sendPasskeyPromptFlag,
  sendSave,
  sendUserPref,
  serverThemeSlice,
  type PasskeyPromptFlags,
} from './readerServerAdapter'
// RVBD-31's outbox refetch rule, OUTSIDE `reader/` for the same reason as the
// two modules below: `/demo` runs its own outbox load off an in-memory fixture,
// so this is `/reader`-only. It owns which response may write and which may not.
import { reconcileInFlightRows, runOutboxLoad, type InFlightSaveEntry } from './readerOutboxLoad'
// AC 13's successor arithmetic. Sits OUTSIDE `reader/` on purpose, next to
// `./readerServerAdapter`, because that directory is for modules both routes
// share and this rule is `/reader`-only. Its own header carries the full reason
// and the CI failure that proved it.
import { decideSelectionAdvance } from './readerSelectionAdvance'
// AC 20's and AC 28's arithmetic, and OUTSIDE `reader/` for the same reason and
// with the same CI failure behind it. The decision lives there; the virtualizer
// offsets, the grid's column read and anchor measurement, the sheet pause and
// both compensations live here. #128's TOUCH pause is arithmetic too, and lives
// there for the same reason: the rule has boundaries, it has an oracle, and no
// gate in this repository can drive an iOS compositor to reach any of them.
import {
  applyScrollActivity,
  applyTouchEvent,
  decideGridRetirement,
  decideListRetirement,
  isTouchPauseActive,
  nextRetirementDueAt,
  NO_SCROLL_ACTIVITY,
  NO_TOUCH_GESTURE,
  type RetirementCandidate,
  type ScrollActivity,
  scrollPauseRemainingMs,
  type TouchGesture,
  touchGestureEnded,
} from './readerRetirement'
// The ONE removal rule, and OUTSIDE `reader/` for the third time for the third
// identical reason. It owns which removals compensate the scroll position; the
// flush and the same-frame write are `removeWithCompensation` below, because
// they need `flushSync` and a live element and have no oracle outside a browser.
import {
  compensatedScrollTop,
  isFullyAboveViewport,
  removedHeightAbove,
  type RemovedBox,
} from './readerRemoval'
import { ReaderVirtualList, type ReaderVirtualizer, type SavedListOffset, useIsomorphicLayoutEffect } from './ReaderVirtualList'
import { RetirementTracePanel } from './RetirementTracePanel'
import {
  installScrollWitness,
  isRetirementTraceEnabled,
  readScrollWitness,
  recordRetirementTrace,
  type RetirementTraceEntry,
  type RetirementTraceSource,
  type ScrollWitnessReading,
} from './retirementTrace'
import { useStableCallback } from './useStableCallback'
import { decideExit, type ExitRecord } from './reader/swipeExit'
// The sidebar tree's types and its pure reconcilers. Extracted so they can be
// unit-tested directly, exactly as `restoreRemovedRow` and `markCountDelta`
// were: a browser gate only ever drives the one path it happens to take, and
// `withFeedMoved`'s unread arithmetic was unasserted by every gate in the suite.
import {
  byName,
  feedFolderOf,
  feedTitleOf,
  folderKey,
  folderNameOf,
  sortFolders,
  withFeedMoved,
  withFeedTitle,
  withFolderName,
} from './reader/sidebarTree'
// The data seam's types. Every shape shared between this route and a module
// under `reader/` is declared there, because AC 3 forbids a manifest module from
// importing a route file and a shape declared HERE would make that boundary
// unsatisfiable. The seam's IMPLEMENTATION for this route is
// `./readerServerAdapter`, which is deliberately not a manifest module.
import type {
  ActiveView,
  FolderOption,
  FolderRow,
  HistoryItem,
  HostNavItem,
  ItemLocalState,
  Mode,
  OutboxSave,
  ReaderCapabilities,
  ThemePref,
  UnreadItem,
} from './reader/adapter'

import { ManageFeedsPanel } from './ManageFeedsPanel'
import { AccountPanel } from './AccountPanel'
import { ADD_TOAST_CLASS, IMPORT_TOAST_CLASS, OUTBOX_TOAST_CLASS, READ_TOAST_CLASS } from '@/components/ui/sonner'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  KICK_TOAST_ID,
  REDDIT_SCHEDULE_TOAST_ID,
  nextKickWarningDuration,
  noteKickWarningClosed,
  noteKickWarningDismissedByTap,
  scheduleKickWarning,
} from './kickWarning'
import { decodeEntities } from '../../lib/textDecode'
import { DEFAULT_BODY_TEMPLATE, DEFAULT_FILENAME_PATTERN } from '@/lib/captureDefaults'
import { asVoidHandler } from '@/lib/asVoidHandler'
import { parseScopeSearch, type ReadScope, type ScopeSearch } from '@/lib/readScope'

import { getImplicitPreference, themeLocalStorageKey } from '@/providers/Theme/shared'

export const Route = createFileRoute('/_frontend/reader')({
  // v3 (AC 1-4): the selected feed/folder scope lives in the URL so it survives
  // a refresh. `validateSearch` coerces the two optional params to strings (a
  // malformed value degrades to undefined, never throws), and the loader reads
  // the same two so the SSR seed is the scoped list, not All.
  //
  // ⚠ `retirementTrace` IS CARRIED HERE ON PURPOSE. The router rewrites the
  // address bar to exactly the keys this object names, so a parameter that is
  // absent from the return value is deleted from the URL on the first
  // navigation. #128's instrument was invisible on the phone for that reason.
  // The flag also latches in `sessionStorage` (see `retirementTrace.ts`), so the
  // two together survive both a rewrite and the sign-in round trip.
  validateSearch: (search: Record<string, unknown>): ScopeSearch & { retirementTrace?: '1' } => ({
    ...parseScopeSearch(search),
    retirementTrace: search.retirementTrace === '1' || search.retirementTrace === 1 ? '1' : undefined,
  }),
  // ⚠ NO `loaderDeps`, AND THAT IS THE POINT. The seed is the FIRST PAINT only:
  // `ReaderPage` copies it into state once and `loadUnread` fetches every later
  // scope. With the scope as a dep, each feed switch ran the loader again for an
  // answer nobody read, and one bad answer replaced the whole reader with the
  // router's error screen. `shouldReload: false` keeps the seed while the page is
  // up, and `gcTime: 0` drops it after, so a seed never outlives its own scope.
  gcTime: 0,
  shouldReload: false,
  loader: async ({ location }) => {
    const { feed, folder } = parseScopeSearch(location.search)
    return await getReaderBootstrapFn({ data: { feed: feed ?? null, folder: folder ?? null } })
  },
  head: () => ({
    links: [
      { rel: 'manifest', href: '/manifest.webmanifest' },
      { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' },
    ],
    meta: [{ name: 'theme-color', content: '#0E4D6E' }],
  }),
  component: ReaderPage,
})

// `ThemePref` and `Mode` now live in `./reader/adapter`, the seam's vocabulary,
// and are imported above. A shape declared in THIS file cannot be imported by a
// manifest module without that module reaching a route file, which AC 3 forbids.
//
// `Layout` and `Density` live in `./reader/shared`, beside `ROW_HEIGHTS`, which
// is the only thing keyed on both of them. See the relocation note there.

// What a theme rollback has to put back (AC 18). Four fields because the theme
// write touches four places, and `stored` is `string | null` because ABSENCE is
// a real state: `system` removes the shared key, every other choice writes it.
// Collapsing that to a string is the defect the AC 18 gate runs both directions
// to catch.
type ThemeBaseline = {
  pref: ThemePref
  override: 'dark' | 'light' | null
  stored: string | null
  dataTheme: string | null
}
// `MarkAction` now lives in ./reader/mutationKeys, beside the key built from the
// same route constant, and is imported above. It stays three values: 'save' is a
// server-side ItemStateAction that never reaches here.

// `ROW_HEIGHTS` now lives in `./reader/shared` and is imported above, so the
// list container and the row can read it without importing this route file
// (AC 3). gate-density.mjs mirrors these values and must move in lockstep.

// How often the retirement pass is re-run while the list sits still (AC 20).
// COARSE ON PURPOSE, and shared by the whole list: the other trigger is the
// virtualizer's visible-range change, so this one exists only to notice a dwell
// expiring under a reader who has stopped scrolling. A tick per row, or a timer
// per read row, would be thousands of timers in a reading session. It is not the
// dwell and it is not derived from it: `READ_RETIRE_DWELL_MS` decides WHETHER a
// row retires, this decides how soon after that the pass notices.
const RETIREMENT_TICK_MS = 5_000

// #125. The COALESCING WINDOW: how far ahead a list pass looks for the rest of a
// burst before it commits. It is not the dwell, it is not derived from it, and it
// is not `RETIREMENT_TICK_MS`'s job either. That constant decides how soon a pass
// NOTICES an expiry; this decides whether a pass that has already noticed one
// waits for its siblings.
//
// WHY A WINDOW IS NEEDED AT ALL, and why removing duplicate triggers is not
// enough. Rows do not become due together. Their dwells were started by their auto
// marks, which the reader's own scrolling staggered thirty seconds earlier, so a
// burst of rows expires at the scroll's cadence: a few hundred milliseconds apart.
// A pass that answers only what is due RIGHT NOW therefore performs one
// `flushSync` commit and one `scrollTop` write PER ROW however few times it fires.
// Measured on this branch: `gate-retirement.mjs` block A retires three rows and
// commits twice.
//
// WHY 1 500 AND NOT LESS. The value has to exceed the stagger between consecutive
// rows in one burst, or the burst splits and nothing is gained. Block A scrolls
// its six rows past in 110px steps 260ms apart, so consecutive settles land about
// 260ms apart and the widest gap between two rows that both retire is about a
// second. 400ms was considered and rejected by that measurement: it is smaller
// than the gap and leaves the count at two.
const RETIREMENT_COALESCE_MS = 1_500

// #125's starvation bound, and it is the reason the window cannot run away. Each
// deferral is granted only while the FIRST deferral of the current burst is less
// than this old, so a list whose rows keep becoming due just inside the window can
// delay a commit by this much and no more. Without it, a slow continuous scroll
// could hold a batch indefinitely and rows would stop retiring while the reader
// watched.
const RETIREMENT_COALESCE_MAX_MS = 5_000

// Grid layout (AC 23): a PURE-CSS responsive grid — no JS column measurement, no
// bucketing, no virtualizer. CSS computes the column count at paint time, so there
// is no load-flash and no measure race (both of which the earlier JS-bucketed
// version suffered). This is the "RAM with a max column count" pattern: each
// column is at least the LARGER of a readable min-width and an even 1/3 share, so
// it caps at 3 columns on a wide container and steps down to 2 then 1 as the
// container narrows. Cards size to their own content (flexible height), so nothing
// is ever clipped mid-line. Gap between cards in both axes.
const GRID_GAP = 16
const GRID_MIN_COL = 280
const GRID_TEMPLATE = `repeat(auto-fill, minmax(max(${GRID_MIN_COL}px, calc((100% - ${2 * GRID_GAP}px) / 3)), 1fr))`


/**
 * How long the client will wait for its own kick's outcome before giving up and
 * clearing the indicator.
 *
 * Sized just past Phase 2's 90-second acceleration window: inside it the outcome
 * arrives on the 3-second cadence, so anything still unmatched afterwards is not
 * coming promptly. This is a safety floor against a stranded spinner, NOT the
 * normal path — a kick that resolves is consumed the moment its id matches.
 */
const KICK_WAIT_CEILING_MS = 100_000

/** Controls that use Enter themselves. A row, its title and the list are none of these. */
const CONTROL_SELECTOR =
  'button, a[href], select, summary, [role="button"], [role="link"], [role^="menu"], [role="tab"], [role="option"], [role="listbox"], [role="combobox"]'
/** The ones that use the arrows too. A plain button does not, and Chromium leaves focus on it after a click. */
const ARROW_CONTROL_SELECTOR = 'select, [role^="menu"], [role="tab"], [role="option"], [role="listbox"], [role="combobox"]'
/** What covers the list. The list's shortcuts are off while focus is in one. */
const OVERLAY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role^="menu"]'

/*
 * `KICK_STATUS_VISIBLE_MS` used to live here. The kick's failure is a warning
 * toast now (AC 34 as amended 2026-08-02), so its transience is the toast's
 * `duration` and the constant moved to `./kickWarning` with the band it has to
 * satisfy. Nothing in this file should re-introduce a second timer for it.
 */
// The gesture constants now live in `./reader/shared` and are imported above:
// `SWIPE_THRESHOLD_PX`, `SWIPE_CLICK_SUPPRESS_MS`, `EDGE_SWIPE_ZONE_PX`,
// `SWIPE_LOCK_PX`, `SWIPE_SETTLE_MS` and `SWIPE_MAX_TRAVEL_PX`. The extracted
// row and the article sheet own the gestures, and neither may import this route
// file (AC 3). Their reasoning moved with them rather than being summarised.

// `OUTBOX_STALLED_AFTER_MS` now lives in `./reader/shared` and is imported
// above, so the extracted outbox view can read it without importing this route
// file.

// `OutboxStatus`, `OutboxSave`, `UnreadItem`, `ItemLocalState` and `HistoryItem`
// now live in `./reader/adapter` with their comments intact, and are imported
// above. They are the shapes the extracted list, row, article sheet, outbox view
// and history view all read, so they had to move out of this route file for AC 3
// to be satisfiable.
// Derived from the GENERATED collection type, not restated. A hand-written
// shape sat here and drifted straight past the repo's own rule; picking from
// `ApiToken` means a field renamed in the collection fails `tsc` here instead
// of silently rendering undefined.
type ApiTokenRow = Pick<ApiToken, 'id' | 'label' | 'createdAt' | 'revokedAt'>

// THE CHROME, MEMOIZED. A retirement burst commits through `flushSync` from the
// page, because the page owns `items`, and none of these four shows anything a
// retired row changes. Without the memo that synchronous commit also rendered
// every folder, feed and menu in the sidebar, on the frame the scroll position is
// being corrected in.
//
// The memo is worth nothing unless every prop is stable, which is what
// `useStableCallback` and the `useMemo`s above the page's `return` are for.
//
// ⚠ WRAPPED HERE RATHER THAN IN `reader/`, so `/demo` is untouched. And
// `ReaderArticleSheet` IS LEFT OUT ON PURPOSE: it calls `readToggle` and
// `saveBusy` while it renders, so stable versions of those would paint the
// previous render's answer, and no pass runs while it is open anyway.
const SidebarMemo = React.memo(ReaderSidebar)
const ToolbarMemo = React.memo(ReaderToolbar)
const ActionBarMemo = React.memo(ReaderActionBar)
const ScopeStripMemo = React.memo(ReaderScopeStrip)

// ⚠ `/reader` PASSES AN EMPTY CAPABILITY OBJECT AND TAKES EVERY DEFAULT, and
// that is what keeps AC 2 true: this phase claims zero visible change here, so
// the route that already exists must not be the one steering any flag. Every
// default is the reader's current behaviour, and `/demo` is the route that
// turns things off (phase 2 and 3).
//
// It is a module constant because it never changes, and the defaults it takes are
// already an exhaustive compiler-checked table (`resolveCapabilities` in
// `reader/adapter.ts`, over `Required<…>`).
//
// ⚠ WHAT BLOCKS THIS BECOMING `adapter.capabilities` IS A SHAPE MISMATCH,
// not a missing extraction. `readerServerAdapter.ts` is a set of loose
// functions returning PARSED BODIES, while `ReaderAdapter` declares members
// returning normalised results (`UnreadPage`, `MarkResult`, `SaveResult`). On
// `/reader` that normalisation lives in the call sites in THIS file, so
// building a server `ReaderAdapter` moves it behind the seam member by member,
// and each move is a behaviour change owed its own gate.
//
// Extracting more views does not shorten that list. `ReaderAdapter` declares
// no member for a preference WRITE on purpose (see the note on `getPrefs`), so
// the settings, account, API-token and capture-template transports stay
// route-owned functions whatever happens to this object.
const capabilities: ReaderCapabilities = {}

/**
 * An element's vertical extent in a scroll container's CONTENT coordinates,
 * which is the frame `viewportTop` and `readerRemoval.ts` both work in.
 *
 * The conversion is three terms and had three copies, one of which read the
 * container's box a second time to get the same number. It is here once because
 * getting it wrong is silent: a box measured in viewport coordinates compares
 * cleanly against a content-coordinate viewport top and answers nonsense.
 *
 * @param scrollTop the container's scroll offset AT THE MOMENT OF THE
 *                  MEASUREMENT, which is not always the offset the caller
 *                  started from: the grid re-measures its anchor after the flush.
 */
function contentBox(el: HTMLElement, list: HTMLElement, scrollTop: number): { top: number; bottom: number } {
  const rect = el.getBoundingClientRect()
  const listTop = list.getBoundingClientRect().top
  return { top: rect.top - listTop + scrollTop, bottom: rect.bottom - listTop + scrollTop }
}

/**
 * Assemble ONE trace entry, for `removeWithCompensation`'s two exits.
 *
 * The bail path and the write path record the same fifteen fields and differ in
 * exactly three of them. Written out twice, that is a field added to one exit
 * and forgotten on the other, which the reader of a trace line cannot see.
 *
 * ⚠ IT ASSEMBLES AND IT DOES NOTHING ELSE. `removeWithCompensation`'s header
 * states the order of the flush, the `shift()`, the write and the two
 * read-backs, and that order is the very thing the trace is describing. Nothing
 * that takes part in it may move in here: no DOM read, no write, no `flushSync`.
 * The three next-frame fields are left null on purpose and filled by the
 * caller's `requestAnimationFrame`, because only the caller knows the frame.
 */
function buildTraceEntry(
  call: {
    at: number
    source: RetirementTraceSource
    scrollBefore: number
    removed: readonly RemovedBox[]
    /** The witness reading taken BEFORE the flush, or null when uninstalled. */
    witness: ScrollWitnessReading | null
  },
  outcome: { moved: number | null; target: number | null; appliedSync: number | null },
): RetirementTraceEntry {
  return {
    at: call.at,
    source: call.source,
    scrollBefore: call.scrollBefore,
    removed: call.removed.map((b) => b.id),
    removedHeights: call.removed.map((b) => b.bottom - b.top),
    moved: outcome.moved,
    target: outcome.target,
    appliedSync: outcome.appliedSync,
    // The caller's next frame fills these three, and a bail leaves them null
    // because there was no write for a frame to look at.
    appliedNextFrame: null,
    scrollsAfterWrite: null,
    scrollTopAtLastEvent: null,
    touchActive: call.witness?.touchActive ?? null,
    sinceTouchEnd: call.witness?.sinceTouchEnd ?? null,
    sinceLastScroll: call.witness?.sinceLastScroll ?? null,
    scrollVelocity: call.witness?.scrollVelocity ?? null,
    sinceTouchStart: call.witness?.sinceTouchStart ?? null,
  }
}

/**
 * THE ONE REMOVER. Every path that takes items out of the reader's rendered list
 * goes through here, so scroll compensation is a property of removing an item
 * rather than something a call site remembers to do. `readerRemoval.ts` owns the
 * RULE; this owns the two things the rule cannot be stated in, and which have no
 * oracle outside a browser: the synchronous flush, and the write in the same
 * frame.
 *
 * ⚠ ONE `setItems` AND ONE `scrollTop` WRITE PER CALL, however many rows leave,
 * and they are applied TOGETHER. Left to React's ordinary scheduling the removal
 * commits on its own, the content jumps up by the removed height, and the
 * compensation lands a paint later as a visible lurch. `flushSync` is also why
 * every caller reached from a lifecycle hands this to a `requestAnimationFrame`
 * first: React refuses to flush from inside a lifecycle, and warns.
 *
 * ⚠ THE SHIFT IS THE CALLER'S, AND DELIBERATELY. The list knows its shift BEFORE
 * the flush, out of the virtualizer's exact measurement cache, and performs no
 * DOM read at all. The grid has no such cache and cannot sum heights either,
 * because cards in one grid row share a vertical span; it measures how far its
 * own anchor actually moved, which it can only do AFTER the flush. So the shift
 * arrives as one of two shapes, `known` or `measure`: one contract, "how far did
 * the content above the viewport move up", answered by whichever measurement the
 * layout has.
 *
 * ⚠ THE VIRTUALIZER IS TOLD THE NEW POSITION BEFORE THE FLUSH, AND THE ORDER IS
 * THE FIX. It picks which rows to mount from its own `scrollOffset`, and it
 * learns that from `scroll` events, which arrive a frame after the write. Left to
 * itself it rendered the shortened list at the OLD offset: a burst larger than
 * its overscan unmounted every row on screen, and the reader saw an empty gap
 * until the event came round. The device trace read `err=0.0` throughout, because
 * the POSITION was never wrong. Setting the offset first makes the flush mount
 * the rows that belong at `target`, which are the rows already on screen.
 *
 * @param list        the scroll container.
 * @param viewportTop `list.scrollTop` read BEFORE the removal, which is the
 *                    space every box is measured in.
 * @param apply       the state writes that remove the rows. Runs inside the
 *                    flush, so a selection handoff belongs in here too.
 * @param shift       the pixels the content above the viewport moved up.
 *                    `measure` is evaluated after the flush and before the frame
 *                    paints, and its `null` means the measurement could not be
 *                    taken. Then NOTHING is written: the removal already
 *                    shortened the content and the browser has clamped
 *                    `scrollTop` for itself, so writing the pre-removal position
 *                    back would be a guess that scrolls. Silently compensating by
 *                    the wrong amount is worse than not compensating.
 * @param hooks       `beforeFlush` receives the position about to be written, and
 *                    only a `known` shift has one that early. `afterWrite`
 *                    receives the position the container actually took.
 */
function removeWithCompensation(
  list: HTMLElement,
  viewportTop: number,
  apply: () => void,
  shift: { known: number } | { measure: () => number | null },
  hooks: { beforeFlush?: (target: number) => void; afterWrite?: (scrollTop: number) => void },
  // #128's instrument. Optional, and a no-op unless the reader loaded the page
  // with `?retirementTrace=1`. It is threaded as an argument rather than read
  // from a module ref so this function stays the one place that knows the order
  // of the flush, the measurement and the write, which is the order the trace is
  // trying to describe.
  trace?: { source: RetirementTraceSource; removed: readonly RemovedBox[] },
): void {
  const tracing = trace !== undefined && isRetirementTraceEnabled()
  const at = tracing ? performance.now() : 0
  const scrollBefore = tracing ? list.scrollTop : 0
  // Read BEFORE the flush, because the flush takes real time on a phone and the
  // question is what the input state was when the pass decided to write.
  const witnessBefore = tracing ? readScrollWitness() : null

  if ('known' in shift) hooks.beforeFlush?.(compensatedScrollTop(viewportTop, shift.known))
  flushSync(apply)
  const moved = 'known' in shift ? shift.known : shift.measure()

  if (moved === null) {
    if (tracing) {
      recordRetirementTrace(
        buildTraceEntry(
          { at, source: trace.source, scrollBefore, removed: trace.removed, witness: witnessBefore },
          { moved: null, target: null, appliedSync: null },
        ),
      )
    }
    return
  }

  const target = compensatedScrollTop(viewportTop, moved)
  list.scrollTop = target
  hooks.afterWrite?.(list.scrollTop)

  if (!tracing) return

  // Read back TWICE, and the second read is the whole point. A write that reads
  // back correctly inside this task and is then overridden before paint is
  // indistinguishable from a correct write unless something looks again on the
  // next frame. The screen recording for #128 measured a residual shift on a
  // list at complete rest, which is exactly what that shape would produce.
  const appliedSync = list.scrollTop
  const entry = buildTraceEntry(
    { at, source: trace.source, scrollBefore, removed: trace.removed, witness: witnessBefore },
    { moved, target, appliedSync },
  )
  // The count at the moment of the write, so the next frame can report the
  // events that arrived AFTER it rather than the total since the page loaded.
  const scrollsAtWrite = witnessBefore?.scrollCount ?? null
  requestAnimationFrame(() => {
    entry.appliedNextFrame = list.scrollTop
    const after = readScrollWitness()
    if (after && scrollsAtWrite !== null) entry.scrollsAfterWrite = after.scrollCount - scrollsAtWrite
    entry.scrollTopAtLastEvent = after?.lastScrollTop ?? null
  })
  recordRetirementTrace(entry)
}

function ReaderPage() {
  const {
    themeOverride,
    layout: initialLayout,
    density: initialDensity,
    defaultMode: initialDefaultMode,
    unread: initialUnread,
    allFolders: initialFolders,
    scope: initialScope,
    cursor: initialCursor,
    windowFloor: initialWindowFloor,
  } = Route.useLoaderData()
  // v3 (AC 1-2): mirror the reading scope into the URL. Driven by state, so
  // EVERY scope-set site (sidebar, folder-detail feed rows, unsubscribe reset)
  // is covered by one sync instead of threading a helper through each call.
  const navigate = Route.useNavigate()
  const [override, setOverride] = useState<'dark' | 'light' | null>(themeOverride)
  // SEEDED THROUGH THE SEAM (AC 6). `serverThemeSlice` is the server side of
  // `ReaderAdapter`'s theme members, built over the value this route's loader
  // already returned, so no extra request is made for it.
  //
  // It would be shorter to write `themeOverride ?? 'system'` here, and that is
  // what this line said until the phase-1 review pointed out the consequence:
  // the seam's server implementation had NO production importer, so AC 6's
  // server half was dead code that only its own unit test exercised. Routing the
  // read through it costs nothing, changes no behaviour — the function is
  // exactly that coalesce — and means the member cannot rot unnoticed before
  // phase 3 wires the rest of it.
  //
  // The theme WRITE and the `<html>` stamp deliberately stay in this route; see
  // step 6's deviation note in the phase file, and phase 3 step 1, which owns
  // routing the stamp through the adapter once `/demo` has a frame to stamp.
  const [pref, setPref] = useState<ThemePref>(serverThemeSlice(themeOverride).getThemePref())
  const [userId, setUserId] = useState<string | null>(null)
  // Seeded from the SSR loader so the FIRST paint uses the user's real layout +
  // density, not the defaults — otherwise a refresh renders at list/comfortable
  // and then snaps to the stored pref once /api/users/me lands (a layout shift
  // Nick hit at condensed/full). Loader data is identical on SSR + first client
  // render, so this stays hydration-safe. The mount fetch still revalidates.
  const [layout, setLayout] = useState<Layout>(initialLayout ?? 'list')
  // Density applies to the list layout only (AC 27).
  const [density, setDensity] = useState<Density>(initialDensity ?? 'comfortable')
  // Global reader mode (AC 5): River auto-marks on scroll-past, Triage never
  // does. Feed-independent — sourced from users.defaultMode, NOT the old
  // per-subscription mode. A ref mirror (defaultModeRef, below) lets the
  // IntersectionObserver read the live value without being re-created.
  const [defaultMode, setDefaultMode] = useState<Mode>(initialDefaultMode ?? 'river')
  // Sidebar collapse (AC 25): persisted PER-DEVICE in localStorage, not a Users
  // pref. Initialized false for SSR/first paint; hydrated from localStorage on
  // mount so a hard refresh restores the collapsed rail. Fed into shadcn's
  // `<SidebarProvider>` as a controlled `open` (= expanded, the inverse of
  // `sidebarCollapsed`) — mobile off-canvas behavior is handled entirely by
  // the primitive itself (its own Sheet-based drawer), not hand-rolled here.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  useEffect(() => {
    setSidebarCollapsed(window.localStorage.getItem('riverbed-sidebar-collapsed') === '1')
  }, [])
  // Stable because `SidebarProvider`'s context value is keyed on it, and a new
  // context value re-renders the sidebar straight through its memo.
  const onSidebarOpenChange = useCallback((open: boolean) => {
    const next = !open
    window.localStorage.setItem('riverbed-sidebar-collapsed', next ? '1' : '0')
    setSidebarCollapsed(next)
  }, [])
  // reader-v4 item 1: the article sheet's keyboard hint is dismissible, and the
  // dismissal is remembered per-device (same localStorage pattern as the sidebar
  // collapse). Initialized false for SSR/first paint, hydrated on mount so a
  // hard refresh keeps it dismissed. Once dismissed it never shows again.
  const [sheetHintDismissed, setSheetHintDismissed] = useState(false)
  useEffect(() => {
    setSheetHintDismissed(window.localStorage.getItem('riverbed:sheetHintDismissed') === '1')
  }, [])
  const dismissSheetHint = () => {
    try {
      window.localStorage.setItem('riverbed:sheetHintDismissed', '1')
    } catch {
      /* private mode / quota — dismissal still holds for the session */
    }
    setSheetHintDismissed(true)
  }
  const [busy, setBusy] = useState(false)
  // How many writes this session has started per preference field. A ref, not
  // state: nothing renders from it, and it must be readable synchronously at
  // call time. `reloadPref` captures it before its read and re-checks after, so
  // a server answer that was overtaken by a later user action is discarded
  // rather than painted over the top of it.
  const prefWriteSeqRef = useRef<Partial<Record<UserPrefField, number>>>({})

  // Theme (AC 7 unification, no FOUC). The reader's authoritative override is
  // server-side (users.theme, SSR-baked → no flash). For 'system' (override ===
  // null) we deliberately do NOT put data-theme on the reader's own div: it
  // inherits the concrete theme InitTheme wrote to <html> before first paint
  // (the [data-frontend] opacity gate keeps the UI hidden until <html> is
  // themed), so a system-dark user never sees a first-paint light flash — no
  // client-resolved data-theme, no FOUC. This effect only keeps <html> live
  // when the OS preference changes while the reader is open in system mode.
  useEffect(() => {
    if (pref !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () =>
      document.documentElement.setAttribute('data-theme', mq.matches ? 'dark' : 'light')
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [pref])

  // Passkey prompt/banner — relocated from src/app/index.tsx (v1 AC 7,
  // v1.5 Phase 1 Step 4). The list/add/remove-passkey MANAGEMENT UI and
  // sign-out stay on the new /account route; only the recommendation
  // prompt and the deferred reminder banner live here, at the top of the
  // reader. Same state machine, unchanged: passkeyPromptDismissed/
  // passkeyPromptDeferred drive showPrompt/showBanner exactly as they did
  // on index.tsx.
  const [passkeyPromptDismissed, setPasskeyPromptDismissed] = useState(false)
  const [passkeyPromptDeferred, setPasskeyPromptDeferred] = useState(false)
  const [passkeyCount, setPasskeyCount] = useState<number | null>(null)
  const [passkeyNotice, setPasskeyNotice] = useState<string | null>(null)

  // Seeded from the SSR loader (getReaderBootstrapFn) so the first paint carries
  // the folders, counts, and River list — no client-fetch "Loading…" flash on
  // refresh (AC 24). The mount effect still revalidates against the live server.
  const [folders, setFolders] = useState<FolderRow[]>(initialUnread ? sortFolders(initialUnread.folders) : [])
  const [items, setItems] = useState<UnreadItem[]>(initialUnread?.items ?? [])
  const [totalUnread, setTotalUnread] = useState(initialUnread?.totalUnread ?? 0)
  // The probe cursor. SERVER-ISSUED at every seam — seeded here by the SSR
  // bootstrap and advanced only by a list read. The client never derives one
  // from its own clock, which would skew against the server clock that mints
  // `createdAt`.
  const [probeCursor, setProbeCursor] = useState<string | null>(initialCursor ?? null)
  // The window floor that goes with that cursor. Advanced by the same seam, from
  // the same response, so the pair always describes one read — see
  // `listWindowFloor`. Null is the ordinary case (the read's window held
  // everything in scope) and is NOT the same as "not yet known".
  const [probeWindowFloor, setProbeWindowFloor] = useState<string | null>(initialWindowFloor ?? null)
  // v3 (AC 1-3): seeded from the URL scope the loader validated, so the first
  // paint matches the SSR-seeded scoped list AND the mount effect's loadUnread()
  // fetches the same scope — no snap to All. The useState initializer runs
  // before any effect, so the scope refs are populated before the mount effect
  // captures them (state-init-before-mount ordering).
  const [selectedFeed, setSelectedFeed] = useState<string | null>(initialScope?.feed ?? null)
  // Folder filter (AC 15): a folder id, or UNGROUPED_FOLDER for the ungrouped
  // bucket, or null when no folder filter is active (All, or a single feed is
  // selected instead). Selecting a feed and selecting a folder are mutually
  // exclusive — each clears the other.
  const [selectedFolder, setSelectedFolder] = useState<string | null>(initialScope?.folder ?? null)
  // Ref mirrors of the current scope, so loadUnread() (a stable-ish closure
  // called from effects and action handlers) always reads the latest selection
  // when it builds its scoped URL. A monotonic sequence guards against a slower
  // earlier fetch overwriting a newer scope's items (fast feed→feed switches).
  const selectedFeedRef = useRef<string | null>(selectedFeed)
  selectedFeedRef.current = selectedFeed
  const selectedFolderRef = useRef<string | null>(selectedFolder)
  selectedFolderRef.current = selectedFolder
  // The scope's CURRENT composition, readable across an await. Assigned on
  // render like the two above, and additionally written the moment a read lands
  // (see `loadUnread`), because `refreshScope` consults it after awaiting one.
  const foldersRef = useRef<FolderRow[]>(folders)
  foldersRef.current = folders
  const loadSeqRef = useRef(0)
  const [listReads, setListReads] = useState(0)
  const staleListNoticesRef = useRef(new Set<string | number>())
  const newestReadRef = useRef<Promise<UnreadItem[] | null>>(Promise.resolve(null))
  // Starts true when the loader seeded the initial unread data (SSR), so the
  // first paint renders the list, not "Loading…".
  const [loaded, setLoaded] = useState(Boolean(initialUnread))
  /**
   * Did a MOUNT read fail (RVBD #140)?
   *
   * ⚠ IT IS READ ONLY WHILE `loaded` IS FALSE, and that pairing is the rule
   * "a failure never replaces already-painted rows". Set by either half of the
   * bootstrap: the list read, and the current-user read whose old code turned a
   * transient 500 into a redirect to `/login`. When the list DID paint, this flag
   * changes nothing on screen, because rows the user can read beat an error
   * screen about the read that fetched something else.
   *
   * ⚠ THAT LEAVES ONE FAILURE WITH NO SURFACE, and it is tracked rather than
   * accepted: a current-user read that failed under a list read that succeeded
   * leaves `userId` null, so `mutatePref`, `setPasskeyPromptFlag` and
   * `reloadPref` all return early and every preference write is a silent no-op.
   * RVBD #143 owns the surface for it. Do not close that gap by widening this
   * flag's render condition, which is what the guard above exists to prevent.
   */
  const [bootstrapFailed, setBootstrapFailed] = useState(false)

  // The ambient "something arrived" poll. Scoped to the current view so the dot
  // cannot disagree with the list about which feeds are in play.
  const { hasNew: probeHasNew, outcome: kickOutcome, outcomeJobId: kickOutcomeJobId } = useNewItemsProbe({
    cursor: probeCursor,
    windowFloor: probeWindowFloor,
    scope: { feed: selectedFeed, folder: selectedFolder },
  })

  // THE CLIENT OWNS "IS A KICK OUTSTANDING", NOT THE OUTCOME ROW — AND IT
  // MATCHES ON JOB ID, WHICH IS THE PART THAT IS EASY TO GET WRONG.
  //
  // `refresh-outcomes` holds one row per user, upserted, so once a reader has
  // ever tapped Refresh their row exists forever and the probe keeps returning
  // its status on every poll. Tracking a bare "a kick is outstanding" boolean is
  // NOT enough: the moment a second tap sets it true, the effect re-runs against
  // the PREVIOUS kick's terminal value, which is already sitting in state, and
  // consumes it instantly. The user is shown the old result within milliseconds
  // and the real outcome is discarded when it lands. That is deterministic, not
  // a race, and it made every tap after the first report the wrong thing.
  //
  // So the client records the job id its own kick returned and consumes an
  // outcome only when the probe says that outcome belongs to THAT job.
  //
  // Nothing RENDERS off "is a kick outstanding" any more (AC 34: the kick is
  // silent unless it failed), so the derived boolean this used to carry is gone.
  // `awaitingJobId` is now purely the consumption key.
  const [awaitingJobId, setAwaitingJobId] = useState<string | null>(null)
  // The live region's text. It is no longer ALSO the button's label — the
  // failure renders as a warning toast now (AC 34 as amended 2026-08-02) — but
  // the announcement still has to exist, and it runs on the TOAST'S clock:
  // raised with it, cleared from its dismissal callbacks. One clock, so a
  // screen-reader user and a sighted user are told the same thing for the same
  // length of time.
  const [kickStatus, setKickStatus] = useState<string | null>(null)
  // AC 16a. Held separately from `kickStatus` because it is not a failure and
  // that region's contract is failure-only.
  const [redditScheduleNotice, setRedditScheduleNotice] = useState<string | null>(null)
  // The id of the notice currently standing, and the counter that makes each
  // one distinct. See `raiseRedditScheduleNotice` for why a constant id is a
  // defect rather than a simplification.
  const redditNoticeIdRef = useRef<string | null>(null)
  const redditNoticeSeqRef = useRef(0)

  /**
   * Drop any standing schedule notice, as the FIRST synchronous step of a tap.
   *
   * Same rule `clearKickStatusForTap` states for the failure channel: a standing
   * message describes the PREVIOUS tap. Without this, refreshing a subreddit and
   * then switching to a non-Reddit feed within the 5 second window leaves the
   * live region announcing "there is nothing new to fetch right now" beside the
   * new read's "3 new items", about a scope the user has already left.
   */
  const clearRedditScheduleNoticeForTap = (): void => {
    const standing = redditNoticeIdRef.current
    redditNoticeIdRef.current = null
    setRedditScheduleNotice(null)
    if (standing) toast.dismiss(standing)
  }

  /**
   * AC 16a on the reader: say why a Reddit-only scope fetched nothing.
   *
   * NOT a warning, and deliberately not routed through `raiseKickWarning`.
   * Nothing has gone wrong: the feed is on a once-daily contract and is being
   * fetched exactly as often as it should be. Routing it through the warning
   * path would give it warning styling and, worse, would put a non-failure into
   * `kickStatus`, whose live region documents itself as FAILURE ONLY and which
   * `gate-mark-all` selects on.
   *
   * Its own live region for the same reason `kick-outcome` has one: sonner's
   * toast is not a live region, so a screen-reader user tapping Refresh would
   * otherwise get silence and no explanation at all.
   *
   * ⚠ A FRESH TOAST ID EVERY RAISE. Never a constant one, and this is the whole
   * reason this channel does not need the kick channel's re-raise scheduler.
   *
   * `kickWarning.ts:14-43` documents the trap in full: sonner does not remove a
   * dismissed toast from its array immediately (two animation frames plus
   * 200ms), and re-raising THE SAME id inside that window takes `create`'s
   * already-exists branch, which merges `{...existing, ...incoming}` so the
   * `delete: true` flag SURVIVES and the re-raised toast never renders. No
   * error, no toast.
   *
   * That is not hypothetical here: a tap clears this channel and then re-raises
   * it roughly one `await loadUnread()` later, about 100ms, which is squarely
   * inside the window. Measured on a constant id, 8 of 8 second taps on an
   * all-Reddit scope rendered nothing at all, which is AC 16a unmet on the exact
   * scenario it exists for ("it looks broken, so the user taps it again").
   *
   * A distinct id sidesteps the merge branch entirely: `create` sees no existing
   * entry, so there is no `delete: true` to inherit. The kick channel cannot do
   * this because its id IS its identity (one warning replaces the previous), and
   * it pays for that with `TOAST_RERAISE_DELAY_MS`. This channel has no such
   * requirement, so it buys the same safety for free.
   */
  const raiseRedditScheduleNotice = (): void => {
    const standing = redditNoticeIdRef.current
    if (standing) toast.dismiss(standing)

    const id = `${REDDIT_SCHEDULE_TOAST_ID}-${(redditNoticeSeqRef.current += 1)}`
    redditNoticeIdRef.current = id
    setRedditScheduleNotice(REFRESH_REDDIT_NOTICE)

    // GUARDED BY IDENTITY. With distinct ids, an earlier toast can auto-close
    // AFTER a later one was raised, and an unguarded handler would then clear
    // the live region belonging to the newer notice.
    const done = () => {
      if (redditNoticeIdRef.current !== id) return
      redditNoticeIdRef.current = null
      setRedditScheduleNotice(null)
    }
    // `toast.info`, NOT a bare `toast(...)`. `touchAutoDismiss.test.ts` forbids
    // a no-type variant carrying an `id`, and it is right to: a no-type update
    // cannot clear a loading toast, so the id would wedge one if these channels
    // ever met. `info` sets `type: 'info'`, which resolves. It is also the
    // honest variant here, since this is neither a success nor a warning.
    toast.info(REFRESH_REDDIT_NOTICE, {
      id,
      duration: 5000,
      // BOTH directions, matching `raiseKickWarning`. Wiring only one leaves the
      // live region announcing a message that is no longer on screen.
      onAutoClose: done,
      onDismiss: done,
    })
  }

  /**
   * Raise the kick's failure on the shared warning id.
   *
   * THE ONE PLACE A KICK FAILURE BECOMES VISIBLE. Both call paths (the
   * terminal-outcome consumer below and `kickRefresh`'s enqueue failure) come
   * through here, which is what makes the single-id rule, the defer window and
   * the live region's clock impossible to get out of step with each other.
   *
   * Defined ABOVE the effect that uses it. The body only runs after render so a
   * later declaration would be safe in principle, but this file has already
   * been bitten once by an effect ordered above the state it referenced (see
   * the note that used to sit on the auto-clear effect), and the cheap fix is
   * to not rely on the distinction.
   */
  const raiseKickWarning = (text: string): void => {
    scheduleKickWarning(() => {
      setKickStatus(text)
      const done = () => {
        noteKickWarningClosed()
        setKickStatus(null)
      }
      toast.warning(text, {
        id: KICK_TOAST_ID,
        // ALTERNATES BY A FEW MS ON PURPOSE — see `nextKickWarningDuration`. A
        // constant here reads as tidier and silently breaks the coarse-pointer
        // floor when two failures carry the same text.
        duration: nextKickWarningDuration(),
        // BOTH directions, and neither is optional. `onAutoClose` fires when
        // the timer expires; `onDismiss` fires when the toast is dismissed
        // programmatically or swiped away. Wiring only one leaves the live
        // region announcing a failure that is no longer on screen — the
        // two-clock defect this shape exists to prevent.
        onAutoClose: done,
        onDismiss: done,
      })
    })
  }

  useEffect(() => {
    if (!awaitingJobId || !kickOutcome || kickOutcome === 'pending') return
    // Only OUR kick's outcome. A terminal status carrying a different job id is
    // a leftover from an earlier tap and must be ignored.
    if (kickOutcomeJobId !== awaitingJobId) return
    // Terminal, and ours. Surface it once, then stop listening — NOT stopping
    // the acceleration, which runs its full 90 seconds regardless of outcome so
    // AC 8's request-count budget stays meaningful and a fast `all-throttled`
    // cannot truncate the window that would have caught a later arrival.
    //
    // THE KICK STAYS QUIET UNLESS IT FAILED (AC 34). `ok` and `all-throttled`
    // set nothing at all: the read has already put the result on screen, so
    // announcing that a background job the user never requested has finished is
    // noise on top of an answer. Only failure is worth saying, because only
    // failure is something the reader might act on.
    if (kickOutcome === 'failed') raiseKickWarning('Could not reach some feeds')
    // UNCONDITIONAL, and deliberately outside the branch above. Nesting it
    // inside would strand `awaitingJobId` until the 100-second ceiling on every
    // `ok`/`all-throttled` — and because nothing renders off `awaitingKick` any
    // more, it would strand SILENTLY. The listener has done its job either way.
    setAwaitingJobId(null)
  }, [awaitingJobId, kickOutcome, kickOutcomeJobId])

  // THE TRANSIENCE CLOCK MOVED TO THE TOAST (AC 34 as amended 2026-08-02).
  //
  // A `KICK_STATUS_VISIBLE_MS` effect used to sit here and clear `kickStatus`
  // on its own timer, because `kickStatus` was ALSO the Refresh button's label
  // and a button that stays labelled "Could not reach some feeds" reads as
  // broken. The failure is a warning toast now, so the toast owns the clock:
  // `raiseKickWarning` sets the live region as it raises and clears it from
  // `onAutoClose`/`onDismiss`. A second timer here would be a second clock, and
  // the two would disagree the moment a user dismissed the toast by hand.
  //
  // Two things that effect recorded, kept because they cost nothing and were
  // both learned the hard way:
  //   - It was keyed on `kickStatus` alone. Guarding on `refreshing` breached
  //     the ceiling, because AC 34's overlap case delivers the FIRST kick's
  //     failure while the SECOND kick's read is still in flight.
  //   - It sat ABOVE `refreshing`'s `useState`, so adding `refreshing` to its
  //     deps threw on the temporal dead zone and rendered the reader blank
  //     rather than merely regressing. Found by mutation-testing that exact
  //     change: the mutant had to be relocated before it could even run.

  // A FLOOR under the wait, so no race can strand the indicator.
  //
  // Matching on job id fixed a real bug — a second tap reporting the FIRST tap's
  // result — but on its own it introduced a worse failure mode. Two kicks fight
  // over the single per-user outcome row: if ours writes its terminal and a
  // slower sibling overwrites the row before a probe tick observes it, our id
  // never matches and the client waits forever. The endpoint now reuses an
  // in-flight kick so that race is rare, but rare is not closed — two requests
  // can still pass the reuse check simultaneously.
  //
  // So the wait is bounded, and the bound IS the delivery contract (AC 34): a
  // failure renders only if it is observed while the acceleration window is
  // live. Past that window there is no channel — the next steady probe is at
  // ~210s and this ceiling has already stopped the listening at 100s. A kick
  // that takes longer than ~90s to fail is silent in this session, which is a
  // stated, accepted bound, deferred to its own spec rather than papered over
  // with an unbounded wait.
  //
  // It does NOT wipe a failure that already rendered: consuming an outcome nulls
  // `awaitingJobId`, which tears this timer down through the cleanup below.
  useEffect(() => {
    if (!awaitingJobId) return
    const t = setTimeout(() => {
      setAwaitingJobId(null)
      setKickStatus(null)
    }, KICK_WAIT_CEILING_MS)
    return () => clearTimeout(t)
  }, [awaitingJobId])

  // Dev-only test seam. The acceleration is triggered by Phase 3's Refresh kick,
  // which does not exist yet, and this phase's gate must not depend on it — AC 8
  // is owned here and has to be provable here. Guarded by `import.meta.env.DEV`
  // so it never reaches a production bundle.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as Record<string, unknown>
    w.__riverbedAccelerateProbe = accelerateProbe
    w.__riverbedResetProbeAcceleration = resetProbeAcceleration
    return () => {
      delete w.__riverbedAccelerateProbe
      delete w.__riverbedResetProbeAcceleration
    }
  }, [])
  // Skips the scope effect's mount run ONLY when data is SSR-seeded, so it
  // doesn't double-fetch on top of the mount-effect's revalidation. Armed only
  // when seeded: unseeded, it must not swallow the first real scope change.
  const scopeMountRef = useRef(Boolean(initialUnread))
  const [view, setView] = useState<'unread' | 'history' | 'settings' | 'outbox' | 'manage-feeds' | 'account'>('unread')
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [outbox, setOutbox] = useState<OutboxSave[]>([])
  // Save ids with a Retry request in flight — the ONLY rows whose transient
  // 'syncing' state a concurrent poll must preserve. Scoped to a ref (not "any
  // row currently syncing") so the retry's own reload after the request lands
  // reflects the server's real status instead of pinning the row syncing.
  const retryingRef = useRef<Set<string>>(new Set())

  // Step 4 (AC 16): per-feed hover management. `allFolders` is every folder
  // the user owns (fetched separately from `/api/folders`, not derived from
  // `folders` above) — a folder can exist with zero subscribed feeds and
  // still needs to appear as a move-to destination. `renamingSubId` is the
  // subscription currently in inline rename mode.
  const [allFolders, setAllFolders] = useState<FolderOption[]>(initialFolders)
  // Step 5 (AC 13): the inline Add Feed dialog, opened from the sidebar.
  const [addFeedOpen, setAddFeedOpen] = useState(false)
  // The URL a failed add should seed the dialog with when its error toast's
  // "Try again" is clicked (AC 4). Set only by that retry and cleared on close,
  // so an ordinary open from `add-feed-button` still starts with a blank field.
  const [addFeedPrefill, setAddFeedPrefill] = useState<string | null>(null)
  // Collapsed folders (AC 15 + approved design): a folder is OPEN unless its
  // key is in this set, so newly created folders default open. Persisted so the
  // tree remembers what you folded.
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => {
    if (typeof window === 'undefined') return new Set()
    try {
      return new Set(JSON.parse(window.localStorage.getItem('riverbed:collapsedFolders') || '[]') as string[])
    } catch {
      return new Set()
    }
  })
  const toggleFolderOpen = (key: string) =>
    setCollapsedFolders((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      try {
        window.localStorage.setItem('riverbed:collapsedFolders', JSON.stringify([...next]))
      } catch {
        /* private mode / quota — collapse still works for the session */
      }
      return next
    })
  const [renamingSubId, setRenamingSubId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  // reader-v4 item 2: per-folder-row kebab (rename + delete), mirroring the feed
  // context menu. `renamingFolderId` swaps the folder row for an inline rename
  // input; `folderMenuOpenId` drives the count/kebab crossfade like the feeds.
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null)
  const [folderRenameDraft, setFolderRenameDraft] = useState('')
  const [folderMenuOpenId, setFolderMenuOpenId] = useState<string | null>(null)
  // Inline "new folder" flow from a feed's Move-to-folder submenu (create a
  // folder and drop the feed into it without leaving the sidebar).
  const [newFolderSubId, setNewFolderSubId] = useState<string | null>(null)
  const [newFolderDraft, setNewFolderDraft] = useState('')
  // Drag-and-drop: drag a feed onto a folder to move it there, or onto "All" to
  // ungroup. The payload lives in a ref (read synchronously in onDrop, immune to
  // React's state-flush timing); `dragOverKey` is only for the drop highlight.
  const draggingFeedRef = useRef<{ subscriptionId: string; folderKey: string } | null>(null)
  const [dragOverKey, setDragOverKey] = useState<string | null>(null)
  const [manageNote, setManageNote] = useState<string | null>(null)
  // The feed whose "..." menu is currently open — CSS :hover alone can't
  // keep the unread count hidden once the mouse leaves the row to click a
  // portaled menu item, so the count's visibility also checks this.
  const [feedMenuOpenId, setFeedMenuOpenId] = useState<string | null>(null)
  // v3 Phase 2 (AC 10): standalone create-folder affordance in the sidebar (an
  // empty folder, no feed required). `creatingFolder` toggles the inline input.
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [standaloneFolderDraft, setStandaloneFolderDraft] = useState('')

  // Local overrides so a mark-read/unread reflects instantly without waiting
  // on a full refetch. A read item stays visible (dimmed) until the next load
  // — a river shouldn't reflow under a reader mid-scroll. (Manual read removes
  // the row immediately; that split lands in Step 5.)
  const [stateById, setStateById] = useState<Record<string, ItemLocalState>>({})
  const [justMarked, setJustMarked] = useState<Set<string>>(new Set())

  const [openItem, setOpenItem] = useState<UnreadItem | null>(null)
  // reader-v4 item 4: which list the open sheet pages through. 'unread' walks
  // `visibleItems` (the reading list); 'history' walks the Recently Read
  // `history` list. Set at open time and read by navigateSheet + the pager
  // counter. Refs mirror it (and the history list) so the document keydown
  // handler always sees the current value without re-subscribing.
  const [sheetSource, setSheetSource] = useState<'unread' | 'history'>('unread')
  // v3 Phase 3 (AC 16): swipe start point for the article sheet's touch pager.
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  // Swipe-to-mark on list rows: the gesture's start point, and when one last
  // completed. A swipe emits a click too on touch platforms, so the row's
  // onClick ignores anything that lands inside the suppression window — without
  // it, swiping a row read also opened the article you just dismissed.
  // `locked` flips once the gesture is unambiguously horizontal; until then the
  // surface does not move at all, so a vertical scroll that wanders sideways
  // never drags a row. `surface`/`reveal` are cached at touchstart so touchmove
  // does no DOM querying per frame, and are driven by direct style writes rather
  // than React state: the list is virtualized and a per-frame setState would
  // re-render every visible row.
  const rowTouchRef = useRef<{
    x: number
    y: number
    id: string
    locked: boolean
    surface: HTMLElement | null
    reveal: HTMLElement | null
  } | null>(null)
  // AC 5's exit window. Keyed by item id, so a repeat swipe on the same row
  // replaces rather than stacks.
  //
  // This exists because `rowTouchRef` above cannot serve it. That ref is scoped
  // to the ACTIVE gesture and is overwritten by the next touch on any row, but a
  // slid-out row's element and its animation have to outlive the gesture that
  // started them — and the mutation's own lifetime is a third, longer clock
  // again. Three lifetimes, and the swipe machinery had a concept of one.
  //
  // A ref, not state: nothing here should trigger a render, and `mark`'s `apply`
  // reads it synchronously at call time, where a queued state update would not
  // yet be visible.
  //
  // `reveal` is held alongside `surface` because `settleRowSwipe` does TWO
  // cleanups (the transform AND the action label's opacity), and the read-commit
  // path below stops calling it. Whoever skips that call inherits both halves.
  const exitingRef = useRef<Map<string, ExitRecord>>(new Map())
  // Returns whatever row the ref is holding to its resting position and clears
  // the ref. Takes the gesture from the REF rather than from the row that
  // happens to be handling the event, because the two come apart: one ref is
  // shared by every row, so a second finger landing on row B ends row A's
  // gesture, and row A's own touchend then never fires with a matching id.
  // Settling only "my" row left A parked mid-swipe with an inline transform and
  // a fully-lit action label until it scrolled out of the virtual window —
  // React never clears those, since it does not own the surface's style.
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
  // SCOPED TO THE SWIPED ROW, not just a timestamp. The compatibility click a
  // touch platform fires after a gesture targets the gesture's own element, so
  // scoping loses nothing — while a bare timestamp swallowed the next tap on ANY
  // row for half a second, which in a batch about taps that do nothing on a
  // phone would have shipped a brand-new one.
  const swipeHandledRef = useRef<{ id: string; at: number } | null>(null)
  const [openContent, setOpenContent] = useState<{ status: 'loading' | 'ok' | 'failed'; html?: string }>({
    status: 'loading',
  })
  // Counts article opens, so only the newest one may write `openContent`. An item
  // id is not enough: the same article can be closed and opened again while its
  // first request is still running.
  const openSeqRef = useRef(0)
  // Where focus returns when the article sheet closes (AC 26): the originating
  // row's id + its index at open time, so a save/mark that removes the row can
  // fall through to the successor.
  const openReturnRef = useRef<{ id: string; index: number } | null>(null)
  // The list's scroll offset captured at open time. Radix's modal scroll-lock
  // resets the inner list container to 0 on open, so we restore this to keep the
  // reader's position stable behind the sheet and, above all, on close (AC 26).
  const scrollTopAtOpenRef = useRef(0)
  // Items marked read (or saved) from INSIDE the open sheet. Their removal from
  // the unread list is deferred until the sheet changes article or closes, so
  // (a) prev/next stays anchored on an item you just marked, and (b) a mark you
  // immediately undo restores it without a refetch. A list-row mark (sheet
  // closed) still removes right away — this only defers sheet-originated marks.
  //
  // The deferral is also exactly why a sheet-originated mark never advances the
  // selection (AC 15). `advanceSelectionPastRemoved` is keyed on the row leaving
  // `items`, and this branch removes nothing on this tick, so the exclusion
  // falls out of the existing mechanism rather than needing a guard of its own.
  const pendingSheetRemovalRef = useRef<Set<string>>(new Set())
  // WHEN each River auto-read mark SETTLED ok, per item, in `Date.now()`
  // milliseconds. Retirement's dwell is measured from here (AC 20), and from
  // nothing else (clarification 1, 2026-08-26).
  //
  // ⚠ NOT A SECOND FIELD ON `ItemLocalState`, and not `justMarked`. Both were
  // considered first. `ItemLocalState` is `{ readAt }` and is read by the row
  // surface, the sheet's read/unread toggle, the count arithmetic and Recently
  // Read's seeding, so widening it makes four readers reason about a fact only
  // retirement uses. `justMarked` is already auto-only, but it is written
  // inside `mark`'s `apply`, at OPTIMISTIC time, which is the exact instant
  // the dwell's clock moves away from, and it is cleared on the `'undo'`
  // branch and not on the `'unread'` one. It answers "show the in-row Undo",
  // not "the server has this".
  //
  // Client-only session state: it dies with the mount, nothing outside
  // retirement reads it, and nothing persists it. Its entries are deleted on
  // the `'unread' | 'undo'` branch of `mark`'s `apply`, by `markAllInScope`'s
  // optimistic clear, and by the retirement pass itself.
  const autoReadSettledAtRef = useRef<Map<string, number>>(new Map())
  // How many times each row has been marked unread or undone in this mount. It
  // exists so an auto mark that settles LATER can ask one question: was my read
  // reversed while I was in flight?
  //
  // ⚠ THE DELETE ABOVE CANNOT ANSWER THAT ON ITS OWN, and a comment here
  // previously claimed it could. `mutate` runs a queued call's `apply`
  // SYNCHRONOUSLY at call time, whether or not an earlier call on the same key
  // is still in flight, so an Undo pressed during an auto mark's round trip
  // deletes a stamp that does not exist yet and the settle then creates it.
  // The row is left unread carrying a live clock, and its NEXT auto-read
  // retires it with no dwell at all, which is the failure clarification 1
  // exists to prevent. The delete still earns its place: it clears a stamp that
  // has ALREADY landed, which no epoch can undo. The two cover the two windows,
  // before the settle and after it.
  //
  // A counter, not a "was the row read at settle time?" check on
  // `stateByIdRef`, and the difference shows in one sequence: an auto mark
  // issued at t, undone at t+1s, MANUALLY read at t+2s, settling at t+3s. The
  // read check sees a truthy `readAt` at t+3s and stamps, because it cannot
  // tell whose read it is looking at, so a manual read acquires a retirement
  // clock it should never have (AC 22: retirement's scope is the mark SOURCE).
  // The counter answers about THIS mark and refuses, which is the invariant the
  // stamp map is supposed to carry: a stamp means this auto mark settled ok and
  // nothing has reversed it since.
  //
  // Bounded by the rows a reader un-reads in one mount, which is far smaller
  // than the auto-reads the stamp map already accepts as its bound, and it dies
  // with the mount the same way.
  const unreadEpochRef = useRef<Map<string, number>>(new Map())
  // The retirement pass itself, reached through a ref because its callers sit
  // either side of its definition: the sheet's scroll-restore effect is declared
  // far above `runRetirementPass`, and the interval below it outlives the render
  // that started it. There are THREE, not two: the range effect, the interval and
  // the sheet's close, plus #125's own deferral, which re-enters through this
  // same ref. (This comment said "two callers" and listed the sheet and the
  // interval, forgetting the range effect that sits between them.) Assigned during render, the same live-mirror
  // pattern as `stateByIdRef`, so every caller runs the CURRENT pass and reads
  // the current `selectedId` with it.
  const retirementPassRef = useRef<() => void>(() => {})
  // #125's two coalescing refs. Refs rather than state, for the same reason
  // `retirementPassRef` is one: they are read and written inside a pass that a
  // timer or a frame callback invokes, never during render, and a re-render must
  // not reset them.
  //
  // `retirementDeferRef` holds the ONE pending deferral. One handle is the whole
  // de-duplication: every trigger that fires while a deferral is pending finds it
  // non-null and returns, so a fling's range changes cost nothing.
  const retirementDeferRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // `retirementDeferStartedAtRef` is when the CURRENT burst's first deferral was
  // granted, which is what `RETIREMENT_COALESCE_MAX_MS` is measured from. Null
  // means no burst is being held.
  const retirementDeferStartedAtRef = useRef<number | null>(null)
  // Keyboard-nav selection (AC 23): the highlighted row, exposed to assistive
  // tech via the list's aria-activedescendant. null = no selection yet, and
  // since AC 13 also = the list emptied under the selection, because
  // `advanceSelectionPastRemoved` clears it rather than leave it pointing at an
  // id nothing renders.
  const [selectedId, setSelectedId] = useState<string | null>(null)

  // Guards a double-tap and drives the button's spinner. There is no longer a
  // per-feed progress counter beside it: Refresh is one read (AC 11), not a
  // fan-out across the scope's feeds.
  const [refreshing, setRefreshing] = useState(false)

  /**
   * Clear a standing failure warning. THE CLEAR BELONGS TO THE TAP, NOT THE
   * READ, and every Refresh tap calls this as its FIRST synchronous step
   * (AC 34).
   *
   * Both controls, and the second one is why this exists as its own function.
   * `kickRefresh` already clears, but for the toolbar path that runs only after
   * the read has resolved — so a stale failure would sit on screen, under a
   * spinner, for the whole of the next read. The sidebar's per-feed control
   * reaches `kickRefresh` with NO read at all, so for it the existing clear
   * already IS the tap's first synchronous step; specifying this in terms of the
   * read (as an earlier draft did) left that path with no clear site and made a
   * frame the spec's own state table forbids reachable: a kick outstanding
   * beside a stale verdict from the tap before it.
   *
   * UNCONDITIONAL. `toast.dismiss` on an id with no live entry is already a
   * no-op, so guarding it buys nothing — and a conditional dismiss was tried as
   * the fix for sonner's re-raise window and does not work (see `./kickWarning`
   * for the trace). The window is handled by deferring the RAISE; the dismiss
   * stays unconditional so the clear cannot drift away from the tap.
   */
  const clearKickStatusForTap = () => {
    // Before the dismiss: this reads whether a warning stood, which is what
    // decides if a `delete: true` flag can exist for the next raise to collide
    // with. It also cancels any raise still waiting out its defer — that raise
    // describes the tap before this one.
    noteKickWarningDismissedByTap()
    toast.dismiss(KICK_TOAST_ID)
    setKickStatus(null)
  }

  const {
    savingItemId, setSavingItemId, whyDraft, setWhyDraft, saveError, setSaveError,
    failedSaves, setFailedSaves, interruptedDraft, settleSaved, pendingSaveItemIds,
    whyInputListRef, whyInputSheetRef, startSave,
  } = useSavePrompt(openItem?.id, outbox)
  // AC 23's "visible warning" — the item row disappears once a save
  // succeeds, so this can't live in the row; it's a dismissible banner.
  const [templateFallbackWarning, setTemplateFallbackWarning] = useState<string | null>(null)

  // Settings: API tokens (Step 3) + capture template (AC 23).
  const [apiTokens, setApiTokens] = useState<ApiTokenRow[]>([])
  const [newTokenLabel, setNewTokenLabel] = useState('')
  const [justCreatedToken, setJustCreatedToken] = useState<{ token: string; label: string } | null>(null)
  const [newTokenCopied, setNewTokenCopied] = useState(false)
  const [tokenError, setTokenError] = useState<string | null>(null)
  /**
   * The token LIST READ's own failure, held apart from `tokenError` (RVBD #142).
   *
   * ⚠ TWO STATES, ONE ELEMENT, and the split is not tidiness. `tokenError` is
   * fed by things the user just DID: a refused revoke, a denied clipboard, a
   * failed create. The read is a different author, and it is the only one that
   * can be told it has been superseded, because a SUCCESSFUL read is proof the
   * read error is stale and proof of nothing at all about a revoke.
   *
   * Sharing the one state was tried first and it is a REGRESSION of exactly the
   * defect a previous review already fixed here. `revokeToken` sets the error
   * and then reloads the list, so `loadTokens` clearing `tokenError` on success
   * wipes "that token was not revoked" a few hundred milliseconds after the user
   * is shown it. They then believe a credential is dead while it still
   * authenticates, which is the worst available failure mode for this panel.
   *
   * `tokenError` therefore WINS where both are set: it is about the thing the
   * user did most recently, and the list being stale is the lesser news. One
   * `token-error` element either way, so nothing downstream has to learn about
   * the split.
   */
  const [tokenReadError, setTokenReadError] = useState<string | null>(null)
  const [creatingToken, setCreatingToken] = useState(false)
  /**
   * The create flow's two steps, or `null` for "dialog closed".
   *
   * A DIALOG rather than an inline form, following the convention every
   * credential-issuing product converged on (Stripe, GitHub, Cloudflare): name
   * the credential first, then reveal the secret exactly once on its own
   * surface. Inline, the reveal competed with the token list for attention and
   * could be scrolled past — which is fatal for a value that cannot be
   * recovered. See docs/specs/riverbed-token-creation-ux.md.
   */
  const [tokenStep, setTokenStep] = useState<'name' | 'reveal' | null>(null)
  /**
   * Armed when the user tries to leave the reveal step WITHOUT having copied.
   *
   * Closing that step destroys the only copy of the token, so the first attempt
   * turns into a question and the second one goes through. Deliberately NOT a
   * hard block: trapping someone in a dialog they cannot escape is worse than
   * losing a token they can simply reissue, and Esc must keep working for
   * anyone driving this from the keyboard.
   */
  const [tokenCloseArmed, setTokenCloseArmed] = useState(false)
  /**
   * Bumped on every open and every close, and read after a create resolves to
   * tell whether the result still belongs to the dialog on screen.
   *
   * **A counter, not a "is it closed" flag.** The first version of this guard
   * asked whether the dialog was closed, which stops being true the moment the
   * user reopens it — so the natural slow-network sequence (create, cancel
   * because it hangs, click Create again) revealed the FIRST request's token in
   * the SECOND dialog, under the first one's name. A generation never returns
   * to a spent value, so a reopen cannot resurrect a stale response.
   *
   * A ref rather than state because the value has to be read as it is NOW,
   * after an await, not as it was when the closure was created.
   */
  const tokenGenerationRef = useRef(0)
  const [templateBody, setTemplateBody] = useState('')
  const [templateFilenamePattern, setTemplateFilenamePattern] = useState('')
  const [templateId, setTemplateId] = useState<string | null>(null)
  const [templateSavedNote, setTemplateSavedNote] = useState<string | null>(null)
  /**
   * The capture-template editor's inline failure surface (RVBD #141), carrying
   * either the read's message or the save's.
   *
   * ONE state for both, because they render in one place: a panel the user is
   * already looking at needs the error where the control is, not in a toast over
   * the corner of the window, and two adjacent error lines saying almost the
   * same thing is worse than one that says which failed.
   *
   * ⚠ IT IS NOT WHAT DISABLES SAVE. `templateReadFailed` below is, and the split
   * is the point: a refused SAVE is retryable and must leave the button live,
   * while a failed READ must not, so a single string cannot carry both.
   */
  const [templateError, setTemplateError] = useState<string | null>(null)
  /**
   * Did the capture-template READ fail (RVBD #141)?
   *
   * ⚠ SAVE IS DISABLED WHILE THIS IS TRUE, and the editor holds EMPTY fields
   * rather than the built-in defaults. Both halves are load-bearing, and the
   * second is the one that is easy to drop: an editor showing the defaults with
   * Save disabled is one state change away from writing those defaults over the
   * user's own template, and empty-and-disabled cannot be.
   */
  const [templateReadFailed, setTemplateReadFailed] = useState(false)
  // True for a customized template that predates {{content}}. The template is
  // left alone because it is the user's own work, so without this nudge they
  // would never learn the token exists.
  const [contentTokenNudge, setContentTokenNudge] = useState(false)

  // The sidebar's per-feed refresh (AC 20, sidebar half). Was a BLOCKING fetch
  // with its own `loadUnread()` and its own toast — a second, contradictory
  // refresh model living in the same interface as the scoped tap. It is now the
  // same kick, scoped to one feed, reporting through the same outcome.
  //
  // It reports through the same warning toast as the toolbar control, on the
  // same id (AC 34's single-id rule). This comment said "No toast here either"
  // until the 2026-08-02 amendment; see `kickRefresh` for what changed and why
  // the read's toast is no longer at risk of being confused with it.
  //
  // NO CODE CHANGE WAS NEEDED ON THIS PATH for AC 34's "both controls" clause,
  // and that is worth stating so nobody hunts for a bug that is not here: this
  // control awaits `kickRefresh` directly, and `kickRefresh`'s clear already
  // precedes its first `await`, so today's clear site IS this tap's first
  // synchronous step.
  const refreshFeed = async (feedId: string) => {
    await kickRefresh({ feed: feedId })
  }

  const dismissStaleListNotices = () => {
    for (const id of staleListNoticesRef.current) toast.dismiss(id)
    staleListNoticesRef.current.clear()
  }

  // Loads the unread items for the CURRENT scope (selected feed, folder, or
  // All). A specific feed/folder loads all of its unread from the server so the
  // list matches the sidebar badge exactly; All loads the global newest-first
  // river. Only an unscoped (All) response carries the folder grouping +
  // totalUnread, so counts are refreshed only then — between loads the sidebar
  // counts are kept live by adjustUnreadCount on each mark.
  const loadUnread = () => {
    const seq = ++loadSeqRef.current
    const feed = selectedFeedRef.current
    const folder = selectedFolderRef.current
    // The URL is built inside the adapter now; the SEQUENCING stays here,
    // because `loadSeqRef` is this component's state and the fixture adapter
    // must not have to reimplement it.
    const read = fetchUnread({ feed, folder })
      .then((j): UnreadItem[] | null => {
        // Drop a stale response: a newer load (e.g. a quick scope switch) has
        // already started, so this one must not clobber its items.
        //
        // Returns the items it actually applied, or null when superseded, so a
        // caller can say something TRUE about the read. Refresh needs to know
        // whether anything arrived, and reading `items` back out of state after
        // the await would hand it the pre-read snapshot its own closure captured.
        if (seq !== loadSeqRef.current) return null
        const fresh: UnreadItem[] = j?.items ?? []
        listGenRef.current += 1
        setListReads((n) => n + 1)
        setItems(fresh)
        if (j?.folders) {
          const sorted = sortFolders(j.folders)
          setFolders(sorted)
          // Mirrored into the ref SYNCHRONOUSLY, not left to the next render.
          // `refreshScope` reads the scope's composition AFTER awaiting this
          // read (AC 16a), and a render-time-only ref would still hold the
          // pre-read value at that point, so a feed unsubscribed in another tab
          // would decide the notice.
          foldersRef.current = sorted
          setTotalUnread(j?.totalUnread ?? 0)
          dismissStaleListNotices()
        }
        // A list read is the ONE seam that advances the cursor, and that is what
        // clears the dot: the next probe finds nothing newer than what was just
        // shown. A probe echoes its cursor instead, so the dot survives until
        // the user actually reads.
        if (typeof j?.cursor === 'string') setProbeCursor(j.cursor)
        // Advanced from the SAME response as the cursor, and unconditionally
        // whenever the field is present — including when it is null, which is a
        // real value meaning "this read's window held everything". Keeping a
        // previous floor there would bound the probe by a window this read did
        // not have, and would silently hide arrivals once the reader dropped back
        // under the cap.
        if (j && 'windowFloor' in j) setProbeWindowFloor(typeof j.windowFloor === 'string' ? j.windowFloor : null)
        setLoaded(true)
        return fresh
      })
    newestReadRef.current = read
    return read
  }

  /**
   * A list read with nobody to report to.
   *
   * `loadUnread` REJECTS on a failed fetch and that is load-bearing: the one
   * caller that awaits it for a verdict — `refreshScope` — turns the rejection
   * into "Could not refresh, try again". Catching inside `loadUnread` made that
   * branch unreachable and a Refresh tap while offline reported SUCCESS; it also
   * silently broke `gate-dot`'s AC 11 assertion, which blocks the endpoint and
   * looks for exactly that message. So the swallow belongs here, at the
   * fire-and-forget call sites, not in the function every caller shares.
   *
   * Logged rather than dropped: a failure that reaches no surface still reaches
   * a developer. The MOUNT read is the exception and does not come through here;
   * `loadUnreadOnMount` below reports it on screen, because a first load has
   * nothing painted to fall back on.
   */
  const loadUnreadQuietly = () =>
    loadUnread().catch((err) => {
      console.error('loadUnread failed', err)
      return null
    })
  const fireLoadUnread = () => {
    void loadUnreadQuietly()
  }

  /**
   * The MOUNT list read, and the one that has a surface (RVBD #140).
   *
   * `fetchUnread` now rejects on a non-2xx, so a failed first load reaches here
   * instead of resolving to an empty page. Nothing is painted yet and the scope
   * effect's `loaded` guard means no later click retries, so this read is the
   * only one whose failure gets the full error state and its Retry.
   */
  const loadUnreadOnMount = () =>
    loadUnread().catch((err) => {
      console.error('loadUnread failed on mount', err)
      setBootstrapFailed(true)
      return null
    })

  // Optimistically move a feed's unread count (and the folder + All totals) by
  // `delta` so the sidebar reflects a mark immediately — including River
  // auto-marks as you scroll, which previously left the counts frozen until a
  // reload. The next unscoped loadUnread() reconciles to the server's real
  // counts, so any drift self-heals. A no-op if the feed isn't in view.
  const adjustUnreadCount = (feedId: string, delta: number) => {
    setFolders((prev) =>
      prev.map((f) => {
        if (!f.feeds.some((x) => x.feedId === feedId)) return f
        const feeds = f.feeds.map((x) => (x.feedId === feedId ? { ...x, unreadCount: Math.max(0, x.unreadCount + delta) } : x))
        return { ...f, feeds, folderUnread: feeds.reduce((sum, x) => sum + x.unreadCount, 0) }
      }),
    )
    setTotalUnread((t) => Math.max(0, t + delta))
  }

  // The current reading scope (Step 6): a single feed, a folder, or All. Drives
  // the scoped Refresh + Mark-all controls in the main toolbar.
  const scopeFeedIds = (): string[] => {
    if (selectedFeed) return [selectedFeed]
    if (selectedFolder) return folders.filter((f) => folderKey(f.folderId) === selectedFolder).flatMap((f) => f.feeds.map((x) => x.feedId))
    return folders.flatMap((f) => f.feeds.map((x) => x.feedId))
  }
  const scopeLabel = (): string => {
    if (selectedFeed) return folders.flatMap((f) => f.feeds).find((x) => x.feedId === selectedFeed)?.feedTitle ?? 'this feed'
    if (selectedFolder) return folders.find((f) => folderKey(f.folderId) === selectedFolder)?.folderName || 'Unsorted'
    return 'All'
  }
  /**
   * Is the CURRENT scope a feed the poller has given up on (AC 38 surface (c))?
   *
   * FEED SCOPE ONLY, and that is the no-rollup rule rather than an omission: a
   * folder containing a marked feed carries nothing, because "something in here
   * is broken" aimed at a folder reads as the folder being broken. `All`
   * likewise. Manage feeds is the canonical complete list.
   *
   * Costs no new data. The scoped feed is already in `folders`, carrying
   * `failing` from the SSR-seeded sidebar payload, so this surface adds no fetch
   * and cannot flash in after mount.
   */
  const scopeFailing = (): boolean =>
    Boolean(selectedFeed) && (folders.flatMap((f) => f.feeds).find((x) => x.feedId === selectedFeed)?.failing ?? false)

  /**
   * Is this ONE feed Reddit-hosted? Reads `foldersRef`, for the reason
   * `scopeIsAllReddit` below states.
   *
   * Unknown feed ids report false: the per-feed control's only use of this is
   * deciding whether to EXPLAIN a non-fetch, and staying quiet about a feed we
   * cannot find beats asserting a cadence we have not established.
   */
  const feedIsReddit = (feedId: string): boolean => {
    const row = foldersRef.current.flatMap((f) => f.feeds).find((x) => x.feedId === feedId)
    return Boolean(row && isRedditUrl(row.feedUrl))
  }

  /**
   * Is EVERY feed in the current scope Reddit-hosted (AC 16a)?
   *
   * Derived CLIENT-SIDE from `SummaryFeed.feedUrl`, which the sidebar payload
   * already carries, so this surface adds no fetch and no new field. It cannot
   * be read off the kick's outcome instead: `aggregateOutcome` records an
   * excluded Reddit feed with every flag false, so an all-Reddit scope
   * aggregates to `ok` and is indistinguishable from a genuine success that
   * fetched everything. The kick is telling the truth; it simply has no vocabulary
   * for "nothing was attempted", and widening that union would pull in a
   * collection change, a types regeneration, a probe change and a reader change
   * for one string.
   *
   * EVERY, not SOME, and an empty scope is NOT all-Reddit. A mixed scope really
   * does fetch its non-Reddit feeds, so telling the user nothing was fetched
   * would be false; and "there is nothing new to fetch" is a strange thing to
   * say about a scope with no feeds in it at all.
   *
   * READS `foldersRef`, NOT the `folders` closure, and that is load-bearing
   * rather than defensive. `refreshScope` calls this AFTER awaiting the read, so
   * the render-time `folders` it would otherwise close over is the pre-read
   * value. A feed unsubscribed in another tab would then still be counted in
   * scope: the read returns a now-all-Reddit scope, this says false, and the tap
   * fetches nothing while explaining nothing, which is the exact defect AC 16a
   * exists to close. The inverse is worse, claiming nothing was fetched while a
   * non-Reddit feed genuinely was.
   *
   * The scope selection reads the same refs `loadUnread` used, so the answer
   * describes one consistent snapshot rather than mixing two.
   */
  const scopeIsAllReddit = (): boolean => {
    const current = foldersRef.current
    const feed = selectedFeedRef.current
    const folder = selectedFolderRef.current
    const inScope = feed
      ? current.flatMap((f) => f.feeds).filter((x) => x.feedId === feed)
      : folder
        ? current.filter((f) => folderKey(f.folderId) === folder).flatMap((f) => f.feeds)
        : current.flatMap((f) => f.feeds)
    if (inScope.length === 0) return false
    return inScope.every((x) => isRedditUrl(x.feedUrl))
  }

  const scopeUnread = (): number => {
    if (selectedFeed) return folders.flatMap((f) => f.feeds).find((x) => x.feedId === selectedFeed)?.unreadCount ?? 0
    if (selectedFolder) return folders.find((f) => folderKey(f.folderId) === selectedFolder)?.folderUnread ?? 0
    return totalUnread
  }

  // Refresh is a READ (spec AC 11). It re-reads the list from the server and
  // clears the dot; it does not fetch a single feed.
  //
  // **This is the inversion Phase 2 exists for.** The old handler fanned the
  // per-feed manual refresh across the whole scope, six at a time, so tapping
  // Refresh meant waiting on up to fifty outbound HTTP requests to other
  // people's servers before anything appeared. Feeds are now kept current by the
  // scheduled poll (Phase 1, live in production), so by the time the reader taps,
  // the items are already in our own database. The tap reveals them.
  //
  // What used to live here and deliberately does not any more: the `CONCURRENCY
  // = 6` batching, the per-feed 429 handling, the streaming mid-run reloads, and
  // the determinate progress bar. All four existed to make a slow fan-out
  // tolerable. Phase 3 replaces the fetching half with a queued background kick
  // issued alongside this read (AC 13-20), which is why the fan-out is not simply
  // moved rather than removed.
  const refreshScope = async () => {
    if (refreshing) return
    // FIRST synchronous step of the tap, before the read and before the kick.
    // A standing failure describes the PREVIOUS tap, so leaving it up while this
    // one runs would spin the button under a message about something else. The
    // schedule notice (AC 16a) is cleared on the same beat and for the same
    // reason: it describes the scope of the tap that raised it.
    clearKickStatusForTap()
    clearRedditScheduleNoticeForTap()
    setRefreshing(true)
    // A loading toast that resolves, kept because the tap should acknowledge
    // itself even when the read is fast enough to look like nothing happened.
    // `className` is the read axis's marker, not decoration — see
    // READ_TOAST_CLASS. It is set here and repeated on BOTH settle states below,
    // so no update can drop it midway through the measurement AC 11 depends on.
    const toastId = toast.loading('Refreshing…', { className: READ_TOAST_CLASS })
    // Counted against what was on screen BEFORE the read, so the message is
    // about this tap rather than about the size of the list.
    const before = new Set(items.map((i) => i.id))
    // A failed read must not wedge the control. `loadUnread` is a bare
    // fetch-then chain with no catch, so offline, a 502 or a non-JSON body all
    // reject — and without this the `setRefreshing(false)` never runs, the button
    // stays `disabled` and the loading toast spins forever, recoverable only by a
    // reload. That was survivable when Refresh was one of several ways to get new
    // items; it is not now, because this tap is the only thing that clears the
    // dot.
    try {
      const fresh = await loadUnread()
      // THE READ ANSWERS THE QUESTION THE TAP ASKED (AC 34).
      //
      // A SUPERSEDED read says nothing at all. `loadUnread` returns null when a
      // newer read has started, and that response is discarded — so any message
      // here would describe a result the user never sees, for a scope they may
      // already have left. It previously collapsed into `arrived = 0` and
      // claimed "nothing new" about a response nobody read.
      //
      // `toast.dismiss` rather than a typed variant: this is the one place the
      // right answer is SILENCE, and dismiss emits `dismiss: true` for the id
      // regardless of the toast's type, so it resolves a loading toast where
      // `toast.message` would wedge it (see touchAutoDismiss.test.ts).
      if (fresh === null) {
        toast.dismiss(toastId)
      } else {
        // THE DISCRIMINATOR IS ARRIVALS, NOT LIST LENGTH. A full list with
        // nothing new is not "populated" — reporting its length would answer a
        // question the user did not ask, and reporting `0 new items` reads as a
        // failure rather than an answer.
        const arrived = fresh.filter((i) => !before.has(i.id)).length
        // "Nothing new" replaces 'Checking your feeds', which narrated the
        // BACKGROUND JOB instead of answering the tap. From Nick at the AC 31
        // walkthrough: "it still went to checking, but is that necessary if
        // it's polling?" It is not — the kick is a job the user never
        // requested, reported on top of a result already on screen.
        //
        // An empty read while the dot is showing is EXPECTED, not a
        // contradiction to suppress: the cursor is taken before the list query
        // (unreadSummary.ts) and the probe omits the read-state exclusion
        // (newItemsProbe.ts). "Nothing new" is the honest answer in both, and
        // the dot clears on this same read.
        toast.success(arrived > 0 ? `${arrived} new item${arrived === 1 ? '' : 's'}` : 'Nothing new', {
          id: toastId,
          duration: 3000,
          className: READ_TOAST_CLASS,
        })
      }
    } catch {
      toast.error('Could not refresh, try again', { id: toastId, duration: 3000, className: READ_TOAST_CLASS })
    } finally {
      setRefreshing(false)
    }

    // The kick: enqueue the background fetch and accelerate the probe so its
    // outcome comes back at the 3s cadence rather than up to two minutes later.
    //
    // Deliberately AFTER the read's `finally`, so `refreshing` (and with it the
    // button's `disabled`) is already false. The disabled state stays scoped to
    // the READ — `gate-refresh-read.mjs` measures AC 11's sub-second budget by
    // waiting for the read's loading toast to resolve, and tying either signal
    // to the kick's round trip would push that measurement out past a network
    // fetch and break an already-shipped gate.
    //
    // AC 16a. An all-Reddit scope fetches NOTHING on this path (Phase 2 excludes
    // it at the worker), so without this the tap spins, says "Nothing new" and
    // looks broken. Raised HERE, after the read's `finally`, for exactly the
    // reason `kickRefresh` is: `gate-refresh-read.mjs` measures the first
    // `[data-sonner-toast]` in the DOM and sonner PREPENDS, so a toast raised
    // inside the read's window would be mistaken for the read's own and produce
    // a falsely fast pass. This one carries no `READ_TOAST_CLASS`, which is the
    // marker those gates select on.
    // ORDER MATTERS, and it is the opposite of what reads naturally. `kickRefresh`
    // clears BOTH channels as its first synchronous step (it is also the per-feed
    // control's entry point), so raising before it would have the kick's clear
    // immediately wipe the notice this tap just raised. Raising after it is what
    // makes one function serve both callers without a flag.
    void kickRefresh()
    if (scopeIsAllReddit()) raiseRedditScheduleNotice()
  }

  /**
   * Enqueue a background fetch for a scope and start listening for its outcome.
   *
   * THIS PATH NOW RAISES A SONNER TOAST, and the comment here used to say the
   * opposite in the strongest terms ("a hard rule rather than a style choice").
   * The reasoning behind that rule was real: `gate-refresh-read.mjs` measured
   * the FIRST `[data-sonner-toast]` in the DOM, and sonner PREPENDS, so a
   * warning landing inside the read's measurement window would be taken as the
   * read's toast and produce a falsely FAST pass.
   *
   * What changed is the gate, not the risk. The read's toast carries
   * `READ_TOAST_CLASS` and every gate that measures it selects on that marker,
   * so the two axes can share the toast surface without one being mistaken for
   * the other. A new gate that selects a toast positionally re-opens this, which
   * is why the marker exists as a named constant with its reasoning attached.
   */
  const kickRefresh = async (scope?: ReadScope) => {
    const body = scope ?? { feed: selectedFeedRef.current, folder: selectedFolderRef.current }
    // The per-feed control reaches here with no read in front of it, so for that
    // path this IS the tap's first synchronous step. The toolbar path has
    // already cleared; a second call is a no-op by then.
    //
    // BOTH channels, not just the failure one. A per-feed refresh of a
    // non-Reddit feed taken while a scope notice is standing would otherwise
    // keep announcing "there is nothing new to fetch right now" about a feed
    // that is genuinely being fetched right then. Safe to call on the toolbar
    // path too: that path raises its notice AFTER this runs, and every raise
    // carries a fresh id, so this cannot swallow it.
    clearKickStatusForTap()
    clearRedditScheduleNoticeForTap()
    // AC 16a on the sidebar row menu's "Refresh now".
    //
    // `scope?.feed` is what distinguishes the two callers: the per-feed control
    // passes one, the toolbar passes nothing and raises for itself after its
    // read. Without this branch the per-feed control became the one refresh
    // surface that could CLEAR this channel and never populate it, so
    // refreshing a Reddit feed from the row menu silently dismissed the very
    // explanation it should have shown. That is a regression THIS session
    // introduced by adding the clear above, not a pre-existing gap.
    //
    // Raised synchronously rather than after a read, because this path has no
    // read in front of it.
    if (scope?.feed && feedIsReddit(scope.feed)) raiseRedditScheduleNotice()
    try {
      const res = await fetch('/app-feeds/kick-refresh', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = res.ok ? await res.json().catch(() => null) : null
      if (!json?.ok || !json.jobId) {
        setAwaitingJobId(null)
        raiseKickWarning('Could not start a refresh')
        return
      }
      // Start waiting only once we know WHICH job to wait for. Setting a bare
      // "waiting" flag before this point is what let a stale outcome be
      // consumed instantly.
      setAwaitingJobId(String(json.jobId))
      accelerateProbe()
    } catch {
      setAwaitingJobId(null)
      raiseKickWarning('Could not start a refresh')
    }
  }

  // The sidebar counts alone, for a scoped view: its own list read carries none.
  const loadCounts = async () => {
    const page = await fetchUnread({ feed: null, folder: null })
    if (!page?.folders) throw new Error('the unread counts did not arrive')
    const sorted = sortFolders(page.folders)
    setFolders(sorted)
    foldersRef.current = sorted
    setTotalUnread(page.totalUnread ?? 0)
    dismissStaleListNotices()
  }

  // Waits for whichever list read is newest. The first is always its own: one already
  // under way may be older than the change the caller made on the server.
  const reloadListAndCounts = async (): Promise<void> => {
    let own = loadUnread()
    let countsLoaded = false
    for (;;) {
      const read = newestReadRef.current
      const overtaken = () => read !== newestReadRef.current
      try {
        await read
        if (overtaken()) continue
        if (!countsLoaded && (selectedFeedRef.current || selectedFolderRef.current)) {
          await loadCounts()
          countsLoaded = true
        }
        if (!overtaken()) return
      } catch (err) {
        if (overtaken()) continue
        if (read === own) throw err
        own = loadUnread()
      }
    }
  }

  // A mark-all with no usable answer: the server may have marked everything or
  // nothing, so the rows and the counts are read again rather than put back. The
  // notice stays until a reload works, because until then the screen is wrong.
  // `loadingId` is a loading toast to take over; without one it raises its own.
  const reloadAfterFailedMarkAll = async (loadingId?: string | number) => {
    const id = toast.loading('Something went wrong with Mark all read. Reloading the list…', { id: loadingId })
    try {
      await reloadListAndCounts()
      toast.error('Something went wrong with Mark all read. The list now shows what is still unread.', { id, duration: 5000 })
    } catch (err) {
      console.error('reload after a failed mark-all failed', err)
      staleListNoticesRef.current.add(id)
      toast.error('Something went wrong with Mark all read, and the list could not reload.', {
        id,
        duration: Infinity,
        action: { label: 'Try again', onClick: asVoidHandler(() => reloadAfterFailedMarkAll()) },
      })
    }
  }

  // Mark-all-as-read for the current scope (AC 17), immediate-with-undo variant:
  // clear the scope in the UI right away (drop its items, zero its counts) and
  // offer a 6-second Undo toast, mirroring River's auto-read+undo. The server
  // marks every unread item in scope and returns the exact ids; Undo restores
  // that batch. The confirm-dialog variant is deferred to the AC 21 walkthrough.
  const markAllInScope = async () => {
    const feedIds = scopeFeedIds()
    const count = scopeUnread()
    if (count === 0) return
    const scopeBody = selectedFeed ? { feed: selectedFeed } : selectedFolder ? { folder: selectedFolder } : {}
    const inScope = new Set(feedIds)
    // Optimistic clear: remove the scope's loaded items and zero its counts now.
    //
    // The swept rows lose their retirement clocks, computed from the same
    // `inScope` set the filter below uses.
    //
    // ⚠ THIS IS THE MAP'S BOUND, NOT THE FIX for the mark-all Undo race. The
    // sweep happens BEFORE any in-flight auto mark settles, so an entry deleted
    // here is simply re-created by that mark's `.then` a moment later. What
    // refuses the stamp is the generation guard in `autoMarkRead`, and the bump
    // BELOW this loop is what trips it. Mutating this clear to prove the race
    // records a red run that never happened.
    //
    // The order of the sweep and the bump is immaterial to behaviour: the loop
    // neither reads nor writes `listGenRef`, and the bump neither reads nor
    // writes `autoReadSettledAtRef` or `itemsRef`. Both still happen before the
    // filter and before `sendMarkAll`, which is the only ordering anything
    // depends on.
    for (const item of itemsRef.current) {
      if (inScope.has(item.feedId)) autoReadSettledAtRef.current.delete(item.id)
    }
    listGenRef.current += 1
    // ⚠ THIS IS THE ONE REMOVAL ROUTE THAT CAN LEAVE NO SURVIVOR. The rendered list IS
    // the current scope, so the sweep empties it and there is no reading
    // position left to hold. `removeItems` needs no special case for that: the
    // floor in `compensatedScrollTop` takes the offset to the top of the now
    // empty list, which is where it belongs.
    removeItems(itemsRef.current.filter((i) => inScope.has(i.feedId)).map((i) => i.id))
    for (const fid of feedIds) {
      const cur = folders.flatMap((f) => f.feeds).find((x) => x.feedId === fid)?.unreadCount ?? 0
      if (cur > 0) adjustUnreadCount(fid, -cur)
    }
    if (openItem && inScope.has(openItem.feedId)) setOpenItem(null)
    const markPromise = sendMarkAll(scopeBody)
    // A null answer is handled once, below the toast, whether or not Undo was
    // pressed: Undo only hands over its loading toast.
    let failed = false
    let undoToastId: string | number | undefined
    const markedToastId = toast(`Marked ${count} item${count === 1 ? '' : 's'} as read`, {
      duration: 6000,
      action: {
        label: 'Undo',
        onClick: asVoidHandler(async () => {
          // Pressed while the notice was already on its way out.
          if (failed) return
          // Undo restores the batch then reloads the scope, which can take a
          // couple seconds on a big feed — show a loading toast so it's not a
          // dead pause after the click.
          const loadingId = toast.loading('Restoring…')
          undoToastId = loadingId
          const res = await markPromise
          if (!res) return
          const ids = Array.isArray(res.markedIds) ? res.markedIds : []

          // THREE OUTCOMES, and collapsing the last two into "Restored" is how
          // this told users their items were back when they were not.
          //
          // `markPromise` is `fetch → json` with a `catch(() => null)`, so a
          // NULL response means the mark-all's own outcome is UNKNOWN — the
          // network dropped or the body was not JSON, and the server may well
          // have committed the mark. There is no id list to replay, so Undo
          // sends nothing at all; reporting success there is a guess, and the
          // optimistic clear has already emptied the view.
          //  * res === null            → unknown, nothing sent, returned above
          //  * res with markedIds: []  → the server marked nothing, so there is
          //                              genuinely nothing to restore
          //  * ids.length > 0          → a real undo request, judged on its reply
          let restored = true
          if (ids.length > 0) {
            // Both halves matter, and the adapter preserves both. The route
            // answers 200 even when `runInChunks` silently drops per-item
            // failures, so it reports how many it actually restored — a short
            // count is a PARTIAL undo and must not be announced as a whole one.
            // A rejected request and a non-2xx reply both arrive here as null.
            const body = await sendMarkAllUndo(ids)
            restored = typeof body?.restored === 'number' && body.restored === ids.length
          }

          // RESOLVING A LOADING TOAST NEEDS A TYPE-SETTING VARIANT.
          //
          // `toast.message` is the one variant that sets no `type`, and updating
          // an existing id MERGES — so `type: 'loading'` survives, sonner's timer
          // skips it (`toast.type === 'loading'` returns early) and so does this
          // repo's `autoDismissDelay`. The result is a permanent spinner wearing
          // the success text. That shipped once here; `success`/`error` set a
          // type and resolve correctly.
          let redrawFailed = false
          await reloadListAndCounts().catch(() => {
            redrawFailed = true
          })
          if (!restored) toast.error('Could not restore, try again', { id: loadingId, duration: 3000 })
          else if (redrawFailed) toast.success('Restored. Refresh to see them.', { id: loadingId, duration: 3000 })
          else toast.success('Restored', { id: loadingId, duration: 1500 })
        }),
      },
    })
    if (await markPromise) return
    failed = true
    toast.dismiss(markedToastId)
    await reloadAfterFailedMarkAll(undoToastId)
  }

  /**
   * Recently Read (formerly the dismissed/history surface): items with readAt
   * set, newest-first. Read = done, so this is the record of what's been read.
   *
   * ⚠ THE CATCH LEAVES `history` ALONE (RVBD #142). A failure used to resolve as
   * a body with no `items`, so `j?.items ?? []` EMPTIED the list and said
   * nothing: the user was shown "you have read nothing", which is a claim about
   * their own history that no server ever made. A toast rather than an inline
   * message because the user opened this view by clicking it, and a read they
   * asked for is a read they are waiting on an answer to.
   *
   * The id is a CONSTANT string, so a second failure replaces the first toast
   * rather than stacking a second one beside it. There is no poll on this view,
   * so no report-once flag is needed: a message per user-initiated attempt is
   * exactly one message per thing the user asked for.
   */
  const loadHistory = () =>
    fetchRecentlyRead()
      .then((j) => setHistory((j?.items as HistoryItem[] | undefined) ?? []))
      .catch((err: unknown) => {
        console.error('loadHistory failed', err)
        toast.error('Could not load your reading history.', { id: 'recently-read-failed', duration: 4000 })
      })

  // Outbox (AC 19 destination): the reader's own view of its saves via the
  // session-authenticated GET /app-reader/outbox, which derives each save's
  // status (pending/synced/error) and joins its item title + feed. Loaded on
  // mount (not just on-view) so the sidebar's pending count is live without
  // opening Outbox first, then polled while the view is open (below) so a
  // bridge client's ack/error surfaces without a manual reload. A local
  // 'syncing' status set during a Retry request must survive a concurrent poll,
  // so the merge below keeps the in-flight syncing rows over the server's state.
  // AC 15 — the Outbox badge counts a save that is still in flight, WITHOUT
  // faking a row in `outbox`.
  //
  // A synthetic row would be both actionable and short-lived: `outbox` is keyed
  // by `o.id` by the retry and remove handlers, and the 4-second poll overwrites
  // the list wholesale from `/app-reader/outbox`. So the pending saves live in
  // their own map and the badge is the sum.
  //
  // Keyed by a CLIENT token minted at confirm time, because the entry has to
  // exist before the response returns the server's save id. When the response
  // lands the entry is filled in rather than re-keyed — the map key never moves
  // and `size` never changes at that moment, so the badge cannot dip there.
  const [inFlightSaves, setInFlightSaves] = useState<Map<string, InFlightSaveEntry>>(
    () => new Map(),
  )
  const saveTokenRef = useRef(0)

  const beginInFlightSave = (): string => {
    const token = `pending-save-${(saveTokenRef.current += 1)}`
    setInFlightSaves((prev) => new Map(prev).set(token, { serverId: null, clearFromSeq: null }))
    return token
  }

  // The response landed. The entry stays counted until a refetch can actually
  // account for it — see `reconcileInFlightSaves`.
  const settleInFlightSave = (token: string, serverId: string | null) => {
    // Read HERE, not inside the updater. A state updater runs during render,
    // by which time the counter may have advanced — and a `clearFromSeq` that
    // has already been passed makes the very next refetch clear the entry,
    // which is the settle-time rule this design exists to avoid.
    const clearFromSeq = outboxFetchSeqRef.current
    setInFlightSaves((prev) => {
      if (!prev.has(token)) return prev
      const next = new Map(prev)
      next.set(token, { serverId, clearFromSeq })
      return next
    })
  }

  // The save failed. Nothing is pending any more, so it leaves immediately —
  // there is no refetch that could ever account for it.
  const dropInFlightSave = (token: string) => {
    setInFlightSaves((prev) => {
      if (!prev.has(token)) return prev
      const next = new Map(prev)
      next.delete(token)
      return next
    })
  }

  // The badge arithmetic lives in `readerOutboxLoad.ts` beside the load that
  // drives it, because the two rules only make sense together: which response
  // may write the list decides which response may clear an entry. Its docblock
  // carries both clear clauses, the dispatch-order rule, and why `mayClear`
  // exists. This is the state plumbing.
  const reconcileInFlightSaves = (rows: OutboxSave[], dispatchedAt: number, mayClear: boolean) => {
    setInFlightSaves((prev) => reconcileInFlightRows(prev, rows, dispatchedAt, mayClear))
  }

  // AC 15's clock. Incremented as `loadOutbox`'s FIRST synchronous act and
  // captured per call, so every refetch knows when it started relative to every
  // save's response. See `settleInFlightSave` for why a settle-time rule cannot
  // work here.
  const outboxFetchSeqRef = useRef(0)
  // The dispatch number of the response `outbox` currently shows, which is not
  // always the newest dispatched. `runOutboxLoad` writes it and a superseded
  // load reads it.
  const outboxAppliedSeqRef = useRef(0)
  // Never rejects, and the boolean it resolves to is what `removeSave`'s Undo
  // branches on to decide between "Restored" and "Restored. Refresh to see it."
  // `runOutboxLoad`'s docblock owns that contract; both ways of getting it wrong
  // have already told a user their capture was back while the list in front of
  // them did not show it.
  /**
   * The id of the outbox-failure toast currently on screen, or null (RVBD #141).
   *
   * ⚠ THIS IS THE REPORT-ONCE FLAG ITSELF, not a handle kept beside one. The
   * outbox load runs on a FOUR-SECOND poll while the Outbox view is open, so
   * reporting every failure would raise a toast every four seconds for the whole
   * length of an outage. Non-null means "already reported, stay silent".
   *
   * ⚠ ONE SUCCESSFUL READ CLEARS IT, and a user action deliberately does NOT.
   * The reset has to be evidence that the server is answering again, or the
   * reader would go quiet about an outage that is still running. And it must not
   * wait for the user to poke the reader, because then a NEW outage starting
   * after a recovery would never be reported at all.
   */
  const outboxFailureToastRef = useRef<string | number | null>(null)

  // The read answered. Take the failure notice down and re-arm the report, so
  // the next outage speaks up. See `outboxFailureToastRef` for why recovery is
  // the one thing that may do this.
  const onOutboxReadSucceeded = () => {
    const open = outboxFailureToastRef.current
    if (open === null) return
    outboxFailureToastRef.current = null
    toast.dismiss(open)
  }

  /**
   * The read failed. Report it ONCE, and leave everything on the screen alone.
   *
   * ⚠ `duration: Infinity`, matching every other error state in this file. The
   * house default is 3000ms, and a notice that the list is stale has to outlive
   * the glance that missed it: the list STAYS stale until a poll succeeds, which
   * is exactly when `onOutboxReadSucceeded` takes this down.
   */
  const onOutboxReadFailed = (err: unknown) => {
    // Logged on EVERY failure, not only the reported one: the toast is for the
    // user and says nothing about which status came back.
    console.error('loadOutbox failed', err)
    if (outboxFailureToastRef.current !== null) return
    outboxFailureToastRef.current = toast.error('Could not refresh the outbox. The list may be out of date.', {
      className: OUTBOX_TOAST_CLASS,
      duration: Infinity,
    })
  }

  const loadOutbox = (): Promise<boolean> =>
    runOutboxLoad({
      fetch: fetchOutbox,
      seqRef: outboxFetchSeqRef,
      appliedSeqRef: outboxAppliedSeqRef,
      getRetrying: () => retryingRef.current,
      applyRows: setOutbox,
      reconcile: reconcileInFlightSaves,
      onReadSucceeded: onOutboxReadSucceeded,
      onReadFailed: onOutboxReadFailed,
    })

  /**
   * Every folder the user owns (AC 16's move-to destinations) — separate
   * from `folders` (app-reader/unread's grouping, which only lists folders
   * that currently hold a subscribed feed).
   *
   * ⚠ THE CATCH IS HERE RATHER THAN AT THE ELEVEN CALLERS (RVBD #142), and it
   * has to be. Several of them sit inside `Promise.all`, where a rejection
   * rejects the whole batch and takes an unrelated unread refresh down with it,
   * and two are bare `void` calls, where a rejection is an unhandled promise
   * with no catch anywhere in its chain. One catch at the one `fetchAllFolders`
   * call site covers all of them and cannot be forgotten at a twelfth.
   *
   * ⚠ AND IT LEAVES `allFolders` AS IT WAS. A failure used to map to an EMPTY
   * destination list, so the move-to menu opened with nowhere to move a feed
   * and said nothing about why. A user reads that as "I have no folders" and
   * makes a new one, which is a real folder created because of a transient
   * failure. Keeping the previous list is right even when it is stale: the
   * folders did not stop existing because a read failed.
   */
  const loadFolders = () =>
    fetchAllFolders()
      .then((j) =>
        setAllFolders(
          ((j?.docs ?? []) as { id: string; name: string }[]).map((d) => ({ id: String(d.id), name: d.name })),
        ),
      )
      .catch((err: unknown) => {
        console.error('loadFolders failed', err)
        toast.error('Could not load your folders. Try again in a moment.', { id: 'folders-failed', duration: 4000 })
      })

  // Retry an errored save (AC 19): clear its syncError via the owner-scoped
  // Payload REST PATCH. This does NOT re-trigger delivery — an un-acked save was
  // never removed from the bridge client's pending set (only ackedAt excludes),
  // so the client already retries it on its next poll; clearing syncError just
  // returns the reader's badge to pending. The row shows a transient 'syncing'
  // state for the brief window of the request (UI-only, no server state), then
  // reloads to the server's truth.
  const retrySave = async (id: string) => {
    retryingRef.current.add(id)
    setOutbox((prev) => prev.map((o) => (o.id === id ? { ...o, status: 'syncing' } : o)))
    await clearSaveSyncError(id)
    retryingRef.current.delete(id)
    await loadOutbox()
  }

  // Remove a save from the outbox (design's Remove action): deletes the Save
  // doc, owner-scoped. Removing a pending save cancels a capture, so it is
  // guarded BOTH ways (Nick, 2026-07-21): a confirm before the delete, then an
  // Undo toast that recreates the save from its item + why (the same /app-save
  // path that first created it, so the markdown re-renders). Optimistic drop,
  // reload reconciles.
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null)
  const removeSave = async (save: OutboxSave) => {
    setConfirmRemoveId(null)
    removeOutboxSave(save.id)
    await deleteSave(save.id)
    toast('Removed from outbox', {
      duration: 6000,
      action: save.itemId
        ? {
            label: 'Undo',
            onClick: asVoidHandler(async () => {
              const loadingId = toast.loading('Restoring…')
              // CHECKED, because Undo is the only recovery here — the Saves doc
              // was already DELETEd above, so a failed re-save loses the capture
              // and its why-line for good. `/app-save` answers `ok:false` on
              // 401/400/404 and on a 500 from its own write, and it runs a
              // bounded extraction first, so a failure is not theoretical.
              const resaved = await resaveFromOutbox(save.itemId, save.why)
              // Same shape as the mark-all Undo: a rejected reload left the
              // loading toast spinning permanently, because nothing dismisses a
              // toast whose type is still `loading`.
              const outboxFailed = !(await loadOutbox())
              if (!resaved?.ok) toast.error('Could not restore, try again', { id: loadingId, duration: 3000 })
              else if (outboxFailed) toast.success('Restored. Refresh to see it.', { id: loadingId, duration: 3000 })
              else toast.success('Restored', { id: loadingId, duration: 1500 })
            }),
          }
        : undefined,
    })
    await loadOutbox()
  }

  /**
   * A single-URL add runs here, not in the dialog, for the same reason
   * `runOpmlImport` below does: the dialog closes the moment the URL is handed
   * off, and the add outlives it. The toast is the only surface the wait has.
   *
   * ⚠ EVERY ERROR STATE CARRIES `duration: Infinity`, and that is the point of
   * AC 4 rather than a stylistic choice. The house default is 3000ms, while a
   * failure can arrive up to about 30 seconds after the dialog closed, so a
   * timed error toast quietly discards the one thing the user needs to see.
   * Both dismiss machineries honour `Infinity`: sonner disables its own timer,
   * and `autoDismissDelay` in `src/components/ui/touchAutoDismiss.ts` returns
   * `null` for it, so the coarse-pointer net arms no timer either.
   *
   * ⚠ `ADD_TOAST_CLASS` is repeated on EVERY state (loading, success, error).
   * Gates select `[data-sonner-toast].riverbed-add-toast`, so dropping it on a
   * settle state would lose the marker partway through a measurement.
   *
   * The retry needs no `toast.dismiss`: sonner calls `action.onClick` and then
   * removes the toast unless the handler called `event.preventDefault()`
   * (verified in sonner 2.0.7's action button).
   *
   * `feed_added` is NOT tracked here. `pollFeedAdd` owns the completion side
   * effects, in a fixed order this reader must not duplicate.
   */
  const runAddFeed = async (url: string, postLimit: number, folderId: string | null) => {
    const retry = {
      label: 'Try again',
      // After this press has finished: it also lands outside a dialog that is
      // still open, which closes it and clears the address once this returns.
      onClick: () => {
        setTimeout(() => {
          setAddFeedPrefill(url)
          setAddFeedOpen(true)
        })
      },
    }
    const started = await addFeed(url, postLimit)
    // The enqueue itself failing is rare, and silence here would leave a user
    // who watched the dialog close with no evidence anything happened at all.
    if (!started.ok || !started.addId) {
      toast.error(started.error || 'Could not add that feed.', {
        className: ADD_TOAST_CLASS,
        duration: Infinity,
        action: retry,
      })
      return
    }
    const toastId = toast.loading('Adding that feed…', { className: ADD_TOAST_CLASS })
    const done = await pollFeedAdd(started.addId, {
      folderId,
      // Refresh the tree between polls so the feed appears in the sidebar as
      // soon as the job subscribes it, rather than only at the toast.
      onTick: () => {
        fireLoadUnread()
        void loadFolders()
      },
    })
    if (!done.ok) {
      toast.error(done.error || 'Could not add that feed.', {
        id: toastId,
        className: ADD_TOAST_CLASS,
        duration: Infinity,
        action: retry,
      })
      return
    }
    // Settled independently, for the reason `runOpmlImport` records below:
    // `Promise.all` rejects if EITHER fails, and a folder-list failure must not
    // append a caveat to a message about a feed that did appear.
    const [listRead] = await Promise.allSettled([loadUnread(), loadFolders()])
    const tail = listRead.status === 'rejected' ? ' Refresh to see it.' : ''
    // ⚠ DO NOT BRANCH THIS COPY ON `done.reused`. It reads as "you were already
    // subscribed" and it is not that signal. `addFeedForUser` initialises
    // `reused = true` and clears it only inside `if (!feedDoc)`, so it reports
    // whether the SHARED `feeds` doc already existed, which every subscriber to
    // that URL shares. A brand-new subscriber to any feed another user has ever
    // added gets `reused: true` on their first ever subscription to it, which is
    // the common case for a popular feed rather than an edge case, and the
    // branch then told them they had subscribed before. A per-user answer would
    // need new plumbing through the `feed-adds` job and doc; this phase asks for
    // no such signal (AC 1-8), so the toast makes only the claim the data
    // supports. `reused` stays on the result and on the doc: it is accurate for
    // what it actually measures, and the FeedAdds admin view reads it.
    toast.success(`Feed added.${tail}`, {
      id: toastId,
      className: ADD_TOAST_CLASS,
    })
  }

  // OPML import runs here (not in the dialog) so it survives the dialog closing:
  // the user is freed to keep reading while a toast tracks progress and feeds
  // stream into the sidebar as each subscription lands (loadUnread per poll).
  const runOpmlImport = async (opmlText: string, postLimit?: number) => {
    const started = await importOpml(opmlText, postLimit)
    if (!started.ok || !started.importId) {
      toast.error(started.error || 'Import failed.', { className: IMPORT_TOAST_CLASS })
      return
    }
    const toastId = toast.loading('Importing feeds… you can keep reading.', {
      className: IMPORT_TOAST_CLASS,
    })
    const done = await pollOpmlImport(started.importId, {
      onTick: () => {
        fireLoadUnread()
        void loadFolders()
      },
    })
    if (!done.ok || !done.report) {
      toast.error(done.error || 'Import failed.', { id: toastId, className: IMPORT_TOAST_CLASS })
      return
    }
    // The import has already completed on the server — `done.report` is its
    // result — so a failed redraw must not strand the loading toast, which in
    // this flow can have been on screen for minutes.
    // Settled independently: `Promise.all` rejects if EITHER fails, and
    // `loadFolders` only fills the move-to-folder destination list — so its
    // failure would append "Refresh to see them" to a message about feeds that
    // did appear.
    const [listRead] = await Promise.allSettled([loadUnread(), loadFolders()])
    const redrawFailed = listRead.status === 'rejected'
    // ⚠ DO NOT BRANCH THIS COPY ON `done.report.reused`, and do not reinstate a
    // segment claiming the user had subscribed to those feeds before. `reused`
    // reports whether the SHARED `feeds` document already existed, and it is
    // not a per-user subscription record. Every subscriber to a URL shares that
    // one document, so a first-time subscriber to any feed another user has
    // ever imported is counted there, which is the common case for a popular
    // feed rather than an edge case. A per-user answer would need new plumbing
    // through the `opml-imports` job and document, which this phase does not
    // add. See the equivalent note on `runAddFeed` above: the single-feed path
    // and this bulk path state one rule, not two. `reused` stays on the report
    // and on the doc, because it is accurate for what it actually measures.
    // The copy itself has exactly one author, `formatOpmlImportSummary`, so
    // this call site passes `done.report` through whole and adds no wording.
    toast.success(formatOpmlImportSummary(done.report, { redrawFailed }), {
      id: toastId,
      className: IMPORT_TOAST_CLASS,
    })
  }

  // AC 19. The rename paints in the sidebar and closes its input immediately,
  // and only bounces back if the server refused. `renameSubscription` STAYS in
  // `feedManageActions` and is wrapped as the transport: it returns
  // `Promise<boolean>`, which the core's `isOk` reads correctly (a helper
  // testing `result.ok` would read both true and false as failure and roll back
  // every successful rename).
  const renameFeed = async (subscriptionId: string, title: string) => {
    const trimmed = title.trim()
    const outcome = await mutatorRef.current!.mutate<string>({
      key: subscriptionKey(subscriptionId, 'title'),
      intent: trimmed,
      snapshot: () => feedTitleOf(folders, subscriptionId),
      apply: () => {
        // An EMPTY rename clears the override and falls back to the Feed's own
        // title, which this client does not hold — `feedTitle` is the resolved
        // display title, not the override. So the empty case paints no title at
        // all and lets the reload bring the fallback; painting `''` would blank
        // the row for a round trip and then fill it back in, which looks like a
        // bug rather than a preference being cleared.
        if (trimmed) setFolders((prev) => withFeedTitle(prev, subscriptionId, trimmed))
        setRenamingSubId(null)
        setManageNote(null)
      },
      // ⚠ NO `if (trimmed)` guard here, unlike `apply` above, and the asymmetry
      // is deliberate. Copying the guard down looked harmless and cost a real
      // case: rename to "New" on a slow link (paints, input closes), then clear
      // the field and confirm again. The second write queues, and the CHAIN's
      // baseline is still "Old". The first request fails and is superseded, so
      // its rollback is discarded per AC 9; the second fails un-superseded, but
      // a guarded rollback would no-op on the empty title. The sidebar would be
      // left showing "New" while the server holds "Old", with only a generic
      // note to explain it — which is precisely what AC 19 forbids.
      //
      // In the single-call empty case restoring the baseline is a no-op anyway,
      // because the row already shows it. So the guard protected nothing and
      // broke the chained case.
      rollback: (baseline) => setFolders((prev) => withFeedTitle(prev, subscriptionId, baseline)),
      send: () => renameSubscription(subscriptionId, title),
      onError: () => setManageNote('Rename did not save. Try again.'),
    })
    // Reconciliation, not the optimistic paint: it runs AFTER the response and
    // brings the server's own title, which for a cleared override is the only
    // way to learn what the feed is now called.
    if (outcome.ok) await loadUnreadQuietly()
  }

  // AC 20. A drag-drop that waits on the server reads as a REJECTED drop: the
  // feed snaps back to where it came from and then jumps to the target when the
  // response lands. It now re-homes on the drop and only returns if the server
  // refuses.
  //
  // Keyed on the `:folder` field group, sharing a route and a subscription id
  // with the rename above. Without the field group a move would queue behind an
  // in-flight rename and sit visibly in the wrong folder for that whole round
  // trip, which is the collision the key design exists to prevent.
  const moveFeed = async (subscriptionId: string, folderId: string | null) => {
    const outcome = await mutatorRef.current!.mutate<{ id: string | null; name: string }>({
      key: subscriptionKey(subscriptionId, 'folder'),
      // Null is Unsorted, and it needs a stable name of its own: an intent of
      // `''` would coalesce with nothing and read as a missing value.
      intent: folderId ?? 'unsorted',
      snapshot: () => {
        const id = feedFolderOf(folders, subscriptionId)
        return { id, name: id ? folderNameOf(folders, allFolders, id) : '' }
      },
      apply: () => {
        setFolders((prev) => withFeedMoved(prev, subscriptionId, folderId, folderId ? folderNameOf(folders, allFolders, folderId) : ''))
        setManageNote(null)
      },
      rollback: (baseline) => {
        setFolders((prev) => withFeedMoved(prev, subscriptionId, baseline.id, baseline.name))
      },
      send: () => moveSubscriptionFolder(subscriptionId, folderId),
      onError: () => setManageNote('Move did not save. Try again.'),
    })
    // Unchanged, and deliberately distinct from the rollback path. The move is
    // already saved by the time this runs; this read only REDRAWS. A failed read
    // must not reject out of a drop handler as an unhandled rejection, and must
    // not be reported as a failed MOVE, which would be a lie about what
    // happened.
    if (outcome.ok) await loadUnread().catch(() => setManageNote('Moved. Refresh to see it.'))
  }

  // reader-v4 item 2: rename a folder in place. Folders are unique on (user,
  // name), so a clash returns non-ok — surfaced as a manage note rather than
  // silently no-op. Reloads folders + the reading list (the folder header name
  // and every move-menu label update).
  const renameFolder = async (folderId: string, name: string) => {
    const trimmed = name.trim()
    // Unchanged and deliberately BEFORE the mutation: an empty name closes the
    // input and mutates nothing, so there is no round trip to be optimistic
    // about.
    if (!trimmed) {
      setRenamingFolderId(null)
      return
    }
    const outcome = await mutatorRef.current!.mutate<string>({
      key: folderNameKey(folderId),
      intent: trimmed,
      snapshot: () => folderNameOf(folders, allFolders, folderId),
      // BOTH stores, because the sidebar renders `mergedFolders`: a folder with
      // no unread feeds exists only in `allFolders`, so painting `folders` alone
      // would leave an empty folder's rename invisible until the reload.
      apply: () => {
        setFolders((prev) => withFolderName(prev, folderId, trimmed))
        setAllFolders((prev) => prev.map((f) => (f.id === folderId ? { ...f, name: trimmed } : f)))
        setRenamingFolderId(null)
        setManageNote(null)
      },
      rollback: (baseline) => {
        setFolders((prev) => withFolderName(prev, folderId, baseline))
        setAllFolders((prev) => prev.map((f) => (f.id === folderId ? { ...f, name: baseline } : f)))
      },
      send: () => sendFolderRename(folderId, trimmed),
      // Its OWN message, not the feed rename's. Folders are unique on (user,
      // name), so the likeliest refusal here is a clash and the copy says so.
      onError: () => setManageNote('Rename did not save (that name may be taken). Try again.'),
    })
    if (outcome.ok) await Promise.all([loadFolders(), loadUnreadQuietly()])
  }

  // reader-v4 item 2: delete a folder. DECISION (Nick): its feeds are NEVER
  // orphaned — the server's beforeDelete cascade (folderCascade.ts) nulls every
  // subscription pointing at the folder, returning those feeds to Unsorted,
  // then the folder doc is deleted. Optimistic removal from the sidebar; a 6s
  // Undo recreates the folder and moves the same feeds back into it. The exact
  // subscription set is captured up front (the sidebar's feed list is filtered
  // to unread-only, so it can't be trusted to restore every feed on Undo).
  const deleteFolder = async (folderId: string, name: string) => {
    // limit=0: Payload returns ALL matching docs (no page cap), so a folder with
    // many feeds still restores every one of them on Undo.
    const subsRes = await fetch(`/api/subscriptions?where[folder][equals]=${folderId}&limit=0&depth=0`, {
      credentials: 'include',
    })
      .then((r) => r.json())
      .catch(() => null)
    const subIds: string[] = (subsRes?.docs ?? []).map((d: { id: string | number }) => String(d.id))
    setAllFolders((prev) => prev.filter((f) => f.id !== folderId))
    if (selectedFolder === folderKey(folderId)) setSelectedFolder(null)
    const res = await fetch(`/api/folders/${folderId}`, { method: 'DELETE', credentials: 'include' }).catch(() => null)
    await Promise.all([loadFolders(), loadUnreadQuietly()])
    if (!res || !res.ok) {
      setManageNote('Delete did not complete. Try again.')
      return
    }
    toast(`Folder "${name}" deleted`, {
      description: subIds.length ? `${subIds.length} feed${subIds.length > 1 ? 's' : ''} moved to Unsorted.` : undefined,
      duration: 6000,
      action: {
        label: 'Undo',
        onClick: asVoidHandler(async () => {
          // Recreate from scratch (pass [] so a stale name-match can't resolve
          // to the just-deleted id), then move the feeds back into it.
          //
          // CAUGHT: `findOrCreateFolder` and `moveSubscriptionFolder` both
          // reject on a dropped request, and this handler is a toast action
          // nothing awaits, so an uncaught rejection is an undo that silently
          // does nothing. The folder may or may not exist by the time a
          // request drops, so the copy claims nothing about it.
          try {
            const recreated = await findOrCreateFolder(name, [])
            if (!recreated.ok || !recreated.id) {
              toast.error('Could not restore the folder.')
              return
            }
            await Promise.all(subIds.map((id) => moveSubscriptionFolder(id, recreated.id!)))
          } catch {
            toast.error('Could not restore the folder. Refresh to check.')
            return
          }
          await Promise.all([loadFolders(), loadUnreadQuietly()])
        }),
      },
    })
  }

  // v3 Phase 2 (AC 10): create an EMPTY folder from the sidebar, no feed
  // required. Reuses findOrCreateFolder, so a duplicate name (case-insensitive)
  // silently resolves to the existing folder — no new doc, no error. Adds the
  // folder to `allFolders` so `mergedFolders` surfaces it in the sidebar
  // immediately (no reload); a duplicate is already present, so nothing is added.
  const createStandaloneFolder = async (name: string) => {
    const trimmed = name.trim()
    if (!trimmed) {
      setCreatingFolder(false)
      return
    }
    const created = await findOrCreateFolder(trimmed, allFolders)
    if (!created.ok || !created.id) {
      toast.error(created.error || 'Could not create that folder.')
      return
    }
    const createdId = created.id
    setAllFolders((prev) => (prev.some((f) => f.id === createdId) ? prev : [...prev, { id: createdId, name: trimmed }]))
    setStandaloneFolderDraft('')
    setCreatingFolder(false)
  }

  // Create (or reuse by name) a folder and move the feed into it, from the
  // feed's Move-to-folder submenu. Reloads the folder list so the new folder
  // shows in the tree and in every move menu.
  const createFolderAndMove = async (subscriptionId: string, name: string) => {
    const trimmed = name.trim()
    if (!trimmed) {
      setNewFolderSubId(null)
      return
    }
    const created = await findOrCreateFolder(trimmed, allFolders)
    if (!created.ok || !created.id) {
      setManageNote(created.error || 'Could not create that folder.')
      return
    }
    const ok = await moveSubscriptionFolder(subscriptionId, created.id)
    setManageNote(ok ? null : 'Move did not save. Try again.')
    setNewFolderSubId(null)
    if (ok) await Promise.all([loadUnreadQuietly(), loadFolders()])
  }

  // Drag-and-drop drop handlers. `targetKey` is the folder key of the drop
  // target (UNGROUPED_FOLDER for "All" and the Unsorted bucket, both of which
  // ungroup), used to skip a no-op move when the feed is already there.
  const onFeedDragOver = (e: React.DragEvent, targetKey: string) => {
    if (!draggingFeedRef.current) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    if (dragOverKey !== targetKey) setDragOverKey(targetKey)
  }
  const onFeedDrop = (targetFolderId: string | null, targetKey: string) => {
    const dragged = draggingFeedRef.current
    draggingFeedRef.current = null
    setDragOverKey(null)
    if (!dragged || dragged.folderKey === targetKey) return
    void moveFeed(dragged.subscriptionId, targetFolderId)
  }

  const unsubscribe = async (subscriptionId: string, feedId: string) => {
    const ok = await unsubscribeFeed(subscriptionId)
    if (!ok) {
      setManageNote('Unsubscribe did not complete. Try again.')
      return
    }
    if (selectedFeed === feedId) setSelectedFeed(null)
    // Same shape as `moveFeed`: the unsubscribe has happened, so a failed redraw
    // is not a failed unsubscribe.
    await loadUnread().catch(() => setManageNote('Unsubscribed. Refresh to update the list.'))
  }

  const refreshPasskeyCount = async () => {
    const res = await authClient.passkey.listUserPasskeys()
    setPasskeyCount((res.data ?? []).length)
  }

  const enrollPasskey = async () => {
    setPasskeyNotice(null)
    const res = await authClient.passkey.addPasskey()
    if (res?.error) setPasskeyNotice('Passkey setup did not complete. You can try again any time.')
    else {
      setPasskeyNotice('Passkey added. Next time you can sign in without email.')
      await refreshPasskeyCount()
    }
  }

  const setPasskeyPromptFlag = async (patch: PasskeyPromptFlags) => {
    if (!userId) return
    const res = await sendPasskeyPromptFlag(userId, patch)
    if (res.ok) {
      if ('passkeyPromptDismissed' in patch) setPasskeyPromptDismissed(Boolean(patch.passkeyPromptDismissed))
      if ('passkeyPromptDeferred' in patch) setPasskeyPromptDeferred(Boolean(patch.passkeyPromptDeferred))
    } else setPasskeyNotice('That did not save. Try again.')
  }
  const dismissPasskeyPromptForever = () => setPasskeyPromptFlag({ passkeyPromptDismissed: true })
  const deferPasskeyPrompt = () => setPasskeyPromptFlag({ passkeyPromptDeferred: true })

  const noPasskeysYet = passkeyCount === 0 && !passkeyPromptDismissed
  const showPasskeyPrompt = noPasskeysYet && !passkeyPromptDeferred
  const showPasskeyBanner = noPasskeysYet && passkeyPromptDeferred

  /**
   * The mount-time current-user read, and the ONE place `/login` is decided.
   *
   * ⚠ THE REDIRECT NOW NEEDS A SUCCESSFUL ANSWER (RVBD #140). It fires on
   * exactly one condition: this read RESOLVES and the body carries no user. A
   * thrown `HttpError`, INCLUDING a 401, is a failed read and is caught by the
   * bootstrap below, which shows the error state instead. A transient 500
   * signing the user out is the bug this lane closes, and reading a 401 as proof
   * that the session expired would keep it: the reader cannot tell a real
   * expiry from an outage answering 401, and only one of those two guesses
   * throws away the user's place in the list.
   *
   * A dedicated session-expiry redirect is a separate behaviour and a separate
   * issue.
   */
  const applyCurrentUser = () =>
    fetchCurrentUser()
      .then((j) => {
        if (!j.user) {
          window.location.href = '/login'
          return
        }
        setUserId(String(j.user.id))
        if (j.user.theme) setPref(j.user.theme)
        setOverride(j.user.theme === 'light' || j.user.theme === 'dark' ? j.user.theme : null)
        // ⚠ Coerce, do not trust. The SSR bootstrap coerces, but this re-read of
        // the RAW stored value used to bypass that: a retired layout value is
        // truthy, so it passed the old guard and `ROW_HEIGHTS[layout]` came back
        // `undefined`, killing the reader about a second after a correct first
        // paint. When the coercion yields `null` the state is LEFT ALONE rather
        // than reset to `'list'`: the initializer has already landed on a valid
        // layout, and a fallback here would snap a live client choice (a grid
        // toggle made before this lands) back out from under the reader.
        const storedLayout = coerceLayout(j.user.layout)
        if (storedLayout) setLayout(storedLayout)
        if (j.user.density) setDensity(j.user.density)
        if (j.user.defaultMode) setDefaultMode(j.user.defaultMode)
        setPasskeyPromptDismissed(Boolean(j.user.passkeyPromptDismissed))
        setPasskeyPromptDeferred(Boolean(j.user.passkeyPromptDeferred))
        void refreshPasskeyCount()
      })

  /**
   * The bootstrap: every read the reader makes to become usable.
   *
   * A FUNCTION rather than the body of the mount effect, because the error
   * state's Retry runs exactly this and nothing else. A Retry that re-ran only
   * the list read would leave a reader whose current-user read failed without a
   * `userId`, so every preference write would silently no-op.
   *
   * The flag is cleared FIRST, so a Retry that fails again re-raises it rather
   * than leaving the previous failure's screen up with no evidence it retried.
   *
   * ⚠ THE LIST AND FOLDER READS LOOK REDUNDANT ON A SEEDED LOAD, AND THEY STAY.
   * The loader has just returned both, so skipping them here is the obvious
   * saving. It was checked against the gates and it breaks four of them, each of
   * which loads a SEEDED `/reader` and requires the read to happen:
   *   - `/app-reader/unread`: `gate-cursor-clock.mjs` (`blockedReads > 0`),
   *     `gate-feed-health.mjs` (`heldReads > 0`) and `gate-ribbon.mjs`, which
   *     takes the loaded list's size from the response.
   *   - `/api/folders`: `gate-fetch-status.mjs` leg N, which fails this exact
   *     revalidation and asserts the folders survive and the toast appears.
   * `gate-cold-arrival.mjs` does assert that a cold load makes NO list request,
   * but it samples as soon as the server's HTML is readable, before this runs.
   */
  const runBootstrap = () => {
    setBootstrapFailed(false)
    void applyCurrentUser().catch((err) => {
      console.error('fetchCurrentUser failed on mount', err)
      setBootstrapFailed(true)
    })
    void loadUnreadOnMount()
    void loadOutbox()
    void loadFolders()
  }

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js')
    }
    runBootstrap()
  }, [])

  // Reload the item list when the scope changes: a specific feed/folder loads
  // all of its unread (exact against the badge), All loads the global river.
  // Guarded by `loaded` so it doesn't double-fire the initial mount load.
  useEffect(() => {
    if (!loaded) return
    // When the loader SSR-seeded the initial scope, skip this effect's mount
    // run so it doesn't double-fetch alongside the mount effect's revalidation.
    if (scopeMountRef.current) {
      scopeMountRef.current = false
      return
    }
    fireLoadUnread()
  }, [selectedFeed, selectedFolder])

  // v3 (AC 1-2): keep the URL in sync with the reading scope so a refresh
  // restores it (the loader seeds from these params on a page load). `replace` so scope
  // switches don't spam browser history. On mount this navigates to the same
  // search the loader already parsed, a no-op.
  useEffect(() => {
    const search = selectedFeed ? { feed: selectedFeed } : selectedFolder ? { folder: selectedFolder } : {}
    void navigate({ search, replace: true })
  }, [selectedFeed, selectedFolder])

  useEffect(() => {
    if (view === 'history') void loadHistory()
    if (view === 'settings') void loadSettings()
    if (view === 'outbox') void loadOutbox()
  }, [view])

  // Poll the outbox while it's open so a bridge client's sync (an item leaving
  // the pending queue) or an error report surfaces live, without a manual
  // reload. Only while viewing it — the sidebar count stays fresh enough from
  // the on-mount + on-mark loads.
  useEffect(() => {
    if (view !== 'outbox') return
    const t = setInterval(() => void loadOutbox(), 4000)
    return () => clearInterval(t)
  }, [view])

  // Persist the current view so a browser refresh lands you back where you were
  // (e.g. stay in the Outbox on reload), not always on Unread. Hydrated in an
  // effect (not the useState initializer) to avoid an SSR/first-paint mismatch,
  // mirroring the sidebar-collapse pattern; a hydration ref keeps the mount-time
  // persist from clobbering the stored value before hydration runs.
  const viewHydratedRef = useRef(false)
  useEffect(() => {
    const v = window.localStorage.getItem('riverbed:view')
    if (v === 'history' || v === 'settings' || v === 'outbox' || v === 'manage-feeds' || v === 'account') setView(v)
    viewHydratedRef.current = true
  }, [])
  useEffect(() => {
    if (viewHydratedRef.current) window.localStorage.setItem('riverbed:view', view)
  }, [view])

  /**
   * The token list ALONE.
   *
   * Split out of `loadSettings` because creating a token has no business
   * reloading the capture-template editor, and one path proved it: a create
   * the user cancelled still refreshes the list when it lands (so an
   * abandoned-but-created credential stays visible and revocable), and that
   * refresh happens at an arbitrary later moment, after the user has closed the
   * dialog and moved on. Calling the whole of `loadSettings` there overwrote
   * `templateBody` from the server and destroyed unsaved edits in the template
   * editor one section down.
   *
   * **`revokeToken` had the same bug, and it was never about timing.** The
   * first version of this note claimed the other callers "run at user-initiated
   * moments and are unaffected". A review falsified that in one move: type in
   * the template editor, then click Revoke on a token in the section directly
   * above it, and the edit is gone. Being user-initiated is irrelevant — the
   * user initiated a REVOKE, not a template reload.
   *
   * The rule, then: any handler whose job is tokens calls this. Only the
   * panel-open effect wants the whole of `loadSettings`.
   */
  const loadTokens = async () => {
    let tokensRes: Awaited<ReturnType<typeof fetchApiTokens>>
    try {
      tokensRes = await fetchApiTokens()
    } catch (err) {
      // ⚠ RVBD #142. The list is LEFT AS IT WAS and the failure is named.
      //
      // This is the worst of the four quiet reads to have read as data, because
      // "no tokens" and "your token was revoked" are the same screen, and that
      // screen is the one a user checks to find out whether a credential is
      // still live. An emptied list reads as "my token is gone", which a user
      // acts on by minting a replacement: a failed read that manufactures a
      // second credential.
      //
      // INLINE rather than a toast, on the panel the user is already looking
      // at, and through the EXISTING `token-error` ELEMENT rather than a second
      // one. That element renders directly under the list this read fills,
      // which is where a failure about the list belongs, and it is guarded on
      // `tokenStep === null`, so exactly one of them exists at a time.
      //
      // Through its own STATE, though, not through `tokenError`. See
      // `tokenReadError` for why sharing that one destroys a revoke failure.
      console.error('loadTokens failed', err)
      setTokenReadError('Could not load your tokens.')
      return
    }
    // Cleared on a SUCCESSFUL read, and `tokenError` is deliberately NOT
    // touched: a read that worked says nothing about whether the revoke the
    // user just asked for did. See `tokenReadError`.
    setTokenReadError(null)
    setApiTokens((tokensRes?.docs as ApiTokenRow[] | undefined) ?? [])
  }

  /**
   * The capture-template editor's contents, and the one read whose failure used
   * to destroy the user's own vault formatting (RVBD #141).
   *
   * THREE OUTCOMES, and the first two used to be one:
   *
   *   1. A row came back. Populate the editor from it and keep its id, which is
   *      what makes the next Save a PATCH of that row.
   *   2. NO row came back, on a successful read. That really is "you never saved
   *      a template", and the built-in defaults are the right thing to offer.
   *   3. The read FAILED. It says nothing about whether a row exists, so the
   *      editor holds EMPTY fields, keeps no id, and disables Save. Reading it
   *      as outcome 2 is silent data loss behind a panel that looks healthy:
   *      the defaults load, the id is forgotten, and the user's next Save
   *      writes a new row carrying those defaults over their own template.
   */
  const loadCaptureTemplate = async () => {
    let tplRes: Awaited<ReturnType<typeof fetchCaptureTemplate>>
    try {
      tplRes = await fetchCaptureTemplate()
    } catch (err) {
      console.error('fetchCaptureTemplate failed', err)
      // Emptied rather than left as it was, so nothing in the editor can be
      // mistaken for the saved template. `templateId` goes last-known-nothing
      // for the same reason: a stale id would aim the next write at a row this
      // read never confirmed.
      setTemplateId(null)
      setTemplateBody('')
      setTemplateFilenamePattern('')
      setContentTokenNudge(false)
      setTemplateSavedNote(null)
      setTemplateReadFailed(true)
      setTemplateError('Could not load your saved template. Editing is disabled until it loads.')
      return
    }
    // Cleared on every successful read, so a retry that works puts the editor
    // back in service rather than leaving the previous failure standing over
    // populated fields.
    setTemplateReadFailed(false)
    setTemplateError(null)
    const tpl = tplRes?.docs?.[0]
    if (tpl) {
      setTemplateId(tpl.id)
      setTemplateBody(tpl.body)
      setTemplateFilenamePattern(tpl.filenamePattern)
      setContentTokenNudge(tpl.contentTokenNudge === true)
    } else {
      setTemplateId(null)
      setTemplateBody(DEFAULT_BODY_TEMPLATE)
      setTemplateFilenamePattern(DEFAULT_FILENAME_PATTERN)
      // No row means no saved template, so there is nothing to nudge about:
      // the two lines above already put the current default in the editor.
      setContentTokenNudge(false)
    }
  }

  const loadSettings = async () => {
    await loadTokens()
    await loadCaptureTemplate()
  }

  // Clearing the flag is what stops the nudge being permanent furniture for
  // someone who reads it and decides to keep their own template.
  const dismissContentTokenNudge = async () => {
    setContentTokenNudge(false)
    if (!templateId) return
    await sendContentTokenNudgeDismissal(templateId)
  }

  // Adopting it replaces the editor's contents with the current default; the
  // user still has to press Save, so this is a suggestion, not a rewrite.
  const adoptDefaultTemplate = () => {
    setTemplateBody(DEFAULT_BODY_TEMPLATE)
  }

  const createToken = async () => {
    const label = newTokenLabel.trim()
    // The button is disabled on an empty field, and `app-tokens.ts` rejects a
    // blank label server-side too. This is the third guard on the same rule:
    // an unnamed token is unidentifiable in the list, which makes revoking one
    // guesswork.
    if (!label || creatingToken) return
    setCreatingToken(true)
    setTokenError(null)
    const startGeneration = tokenGenerationRef.current
    // The request and everything that happens to its result live in
    // lib/tokenCreate.ts and lib/tokenCreateFlow.ts, because two review rounds
    // found defects in exactly this logic while it was inline here and could
    // not be pinned by a test. See those files.
    await runCreateTokenFlow(
      {
        create: (l) => createApiToken(fetch, l),
        // The TOKEN list only, never the whole settings panel — see loadTokens.
        loadSettings: loadTokens,
        generation: () => tokenGenerationRef.current,
        onReveal: ({ token, label: revealedLabel }) => {
          setJustCreatedToken({ token, label: revealedLabel })
          setNewTokenCopied(false)
          setTokenStep('reveal')
          setNewTokenLabel('')
        },
        onError: setTokenError,
      },
      label,
      startGeneration,
    )
    // ONLY when this create is still the current one. Clearing it
    // unconditionally (as an earlier version did, to unstick a reopened dialog)
    // means an abandoned request's continuation clears the flag belonging to
    // the RETRY that replaced it: the button flips back to "Create token" while
    // the retry is still in flight, a second click mints a duplicate, and both
    // reveal into the same dialog so the secret on screen is silently swapped.
    // The reopen case is already covered by `openTokenDialog`, which resets the
    // flag itself — so nothing is lost by being strict here.
    //
    // Consequence, deliberate: on the walk-away path (cancel and never reopen)
    // the flag is left true. Nothing reads it while the dialog is closed, and
    // the next open resets it.
    if (tokenGenerationRef.current === startGeneration) setCreatingToken(false)
  }

  const copyNewToken = async () => {
    if (!justCreatedToken) return
    try {
      await navigator.clipboard.writeText(justCreatedToken.token)
      setNewTokenCopied(true)
      // Copying answers the "are you sure" question, so retract it rather than
      // leaving a stale warning under a button that now closes cleanly.
      setTokenCloseArmed(false)
      // And clear any earlier failure. A denied-then-granted clipboard
      // permission otherwise leaves "Could not copy" in destructive red beside
      // a button reading "Copied", which contradict each other.
      setTokenError(null)
    } catch {
      // Clipboard access can be denied (insecure origin, permission policy).
      // Saying so is the whole point: the value is on screen and selectable,
      // and the user needs to know to select it before leaving.
      setTokenError('Could not copy. Select the token and copy it by hand.')
    }
  }

  const openTokenDialog = () => {
    // A new generation: any create still in flight from a previous open now
    // belongs to nobody and must not reveal into this dialog.
    //
    // Honest note on coverage: the bump in `closeTokenDialog` is the
    // load-bearing one, and a gate leg pins it. THIS one is redundant today,
    // because every open is preceded by a close — mutating it away leaves the
    // gate green. It stays as belt and braces so correctness does not silently
    // depend on an invariant nothing enforces: if a future path ever opens the
    // dialog without closing it first, this is what keeps a stale response out.
    tokenGenerationRef.current += 1
    setTokenStep('name')
    setNewTokenLabel('')
    setJustCreatedToken(null)
    setNewTokenCopied(false)
    setTokenCloseArmed(false)
    setTokenError(null)
    // Reset too, or a dialog reopened while the previous request is still in
    // flight opens with a disabled button reading "Creating…" and cannot be
    // submitted. A second create racing the first is fine: the generation
    // guard discards whichever one the user walked away from.
    setCreatingToken(false)
  }

  /**
   * Every route out of the dialog funnels through here — Esc, the overlay, the
   * corner X (all of which Radix routes through `onOpenChange`) and the footer
   * button. One handler, so no exit can skip the uncopied warning that the
   * others honour.
   */
  const closeTokenDialog = () => {
    if (tokenStep === 'reveal' && !newTokenCopied && !tokenCloseArmed) {
      setTokenCloseArmed(true)
      return
    }
    // Closing ends this generation, so a create still in flight cannot come
    // back and reopen the dialog on a secret the user walked away from.
    tokenGenerationRef.current += 1
    setTokenStep(null)
    setJustCreatedToken(null)
    setNewTokenCopied(false)
    setTokenCloseArmed(false)
    setTokenError(null)
  }

  const revokeToken = async (id: string) => {
    // Clear first, so a retry that succeeds does not leave the previous
    // failure standing next to a row that is now revoked.
    setTokenError(null)
    // The request and its failure branches live in lib/tokenRevokeFlow.ts, for
    // the same reason the create path lives in lib/tokenCreate.ts: inline here
    // there was no seam to inject a failing fetch into, so the unhappy paths
    // could not be pinned by a test. This used to be a bare `await fetch(...)`
    // whose result was never read, which made a refused revoke look exactly
    // like a successful one — the worst available failure mode for a
    // credential, because the user believes a token is dead while it still
    // authenticates.
    const result = await revokeApiToken(fetch, id)
    if (!result.ok) setTokenError(result.error)
    // Tokens only. This called the whole of `loadSettings`, so revoking a token
    // rewrote the capture-template editor from the server and destroyed any
    // unsaved edit in it — the same data loss a review had already blocked on
    // one function away, in the create path.
    await loadTokens()
  }

  /**
   * Write the capture template, and say "Saved." only when it actually was
   * (RVBD #141).
   *
   * An unconditional note is the worst available shape for this panel: a refused
   * write looks exactly like a kept one, so the user closes Settings believing
   * their vault formatting changed, and every capture from then on uses the
   * template they thought they had replaced.
   *
   * TWO conditions for the note, not one. A 2xx is the first, and
   * `saveCaptureTemplate` throws without it. A DOCUMENT in the reply is the
   * second, because the id in it is what turns the next Save from a POST into a
   * PATCH of this row: a 2xx with nothing in it leaves the editor unable to
   * address what it just wrote, so it is not a save this panel can report.
   */
  const saveTemplate = async () => {
    // The read is the gate on editing at all, so a Save can never run against
    // fields the read left empty. The button is disabled too; this is the guard
    // that does not depend on the button.
    if (templateReadFailed) return
    // Cleared first, so a retry that succeeds does not leave the previous
    // failure standing next to a fresh "Saved.", and a retry that fails again
    // re-raises rather than showing a stale line.
    setTemplateError(null)
    setTemplateSavedNote(null)
    // One string for both exits below, because they are one failure to the user:
    // the write did not stick, and the reply is the only thing that differs.
    const refused = 'Could not save your template. Try again.'
    let json: Awaited<ReturnType<typeof saveCaptureTemplate>>
    try {
      // Saving a body that carries {{content}} answers the nudge, so clear the
      // flag in the same write rather than leaving it set for a user who acted
      // on the prompt but never pressed "Keep mine".
      json = await saveCaptureTemplate(templateId, {
        body: templateBody,
        filenamePattern: templateFilenamePattern,
        ...(templateBody.includes('{{content}}') ? { contentTokenNudge: false } : {}),
      })
    } catch (err) {
      console.error('saveCaptureTemplate failed', err)
      setTemplateError(refused)
      return
    }
    const doc = json?.doc
    if (!doc?.id) {
      setTemplateError(refused)
      return
    }
    setTemplateId(doc.id)
    // AFTER the reply, so a refused save cannot take the nudge down: the user
    // would lose the one prompt telling them their captures are still
    // link-only, on a write the server never kept.
    if (templateBody.includes('{{content}}')) setContentTokenNudge(false)
    setTemplateSavedNote('Saved.')
    setTimeout(() => setTemplateSavedNote(null), 2500)
  }

  const signOut = async () => {
    // An HTTP error answers as `error`, a dropped request rejects. The session is
    // still live after either one.
    const failed = await authClient.signOut().then(({ error }) => Boolean(error), () => true)
    if (failed) {
      toast.error('Sign-out did not complete. Try again.', { id: 'sign-out-failed', duration: 4000 })
      return
    }
    window.location.href = '/login'
  }

  // AC 18. The four preference PATCHes were the only in-scope mutations that
  // painted locally and then could not roll back AT ALL: each wrote React state
  // and awaited a `fetch` whose result it never read, so a refused write left
  // the user looking at a setting the server had not kept, with no surface
  // saying so. They now route through the same helper as mark and save.
  //
  // Each is keyed on its own FIELD GROUP. All four PATCH one route and one user
  // doc, so keyed on route plus id alone a density change would serialize
  // behind an in-flight theme change and the second control would visibly lag
  // the first for a whole round trip.

  // Re-reads ONE preference from the server and paints what it actually holds.
  //
  // ⚠ ONE FIELD, AND RE-CHECKED AFTER THE READ. Both halves are load-bearing and
  // both were absent from earlier versions of this function, which is why the
  // reconcile carried a defect twice running (Nick's call at the second one,
  // 2026-08-06: scope it per field and re-check rather than move the trigger
  // again).
  //
  //   • ONE FIELD, because the field group in the key is the whole reason
  //     layout, density and mode do NOT serialize against each other. A reload
  //     that wrote all three coupled them again behind the guard's back: click
  //     Condensed, then Grid, and the layout write's reconcile would return the
  //     density the server had not committed yet and snap the density control
  //     back to Comfortable while its own write was still in flight.
  //   • RE-CHECKED AFTER, because the read is a full round trip and the user can
  //     act during it. Click Grid, then Article while Grid's reconcile GET is
  //     open: Article paints, the stale answer lands, and the control snaps to
  //     Grid and then back to Article. That is the "reads as a rejected drop"
  //     behavior AC 20's sampling exists to forbid, on a write that SUCCEEDED.
  //
  // A server answer is only authoritative if nothing has started since it was
  // asked for, so the same idle test runs on both sides of the await.
  //
  // Deliberately narrow in two more ways: it does not touch theme (which owns
  // localStorage and the `<html>` attribute and has its own busy guard), and it
  // does not touch `userId` or the passkey flags, so unlike the mount effect it
  // cannot bounce the reader to /login. A failed read is a no-op: the preference
  // already saved, and the only thing this corrects is a display left behind by
  // a chained failure.
  const reloadPref = async (field: UserPrefField) => {
    if (!userId) return
    const key = userPrefKey(userId, field)
    // Cheap early-out: still mid-chain, so this call is not the last word.
    if (mutatorRef.current!.pending(key) !== 0) return
    // ⚠ A GENERATION, not a second `pending` check, and the difference is what a
    // mutation check exposed: two `pending` tests around the await MASK each
    // other, so neither could be shown to matter on its own, and `pending`
    // cannot see the case that matters anyway. A write started during the read
    // may have already FINISHED by the time the answer lands, leaving `pending`
    // back at 0 while the answer is stale. The counter moves on every write to
    // this field and never moves back, so "did anything happen while I was
    // asking" has a real answer.
    const seenAt = prefWriteSeqRef.current[field] ?? 0
    const user = await fetchCurrentUser()
      .then((j) => j?.user)
      .catch(() => null)
    if (!user) return
    if ((prefWriteSeqRef.current[field] ?? 0) !== seenAt) return
    // Same coercion as the mount effect, for the same reason: this is a raw
    // re-read of the stored value, and an unrecognised one leaves the layout
    // state untouched rather than forcing it to `'list'`.
    if (field === 'layout') {
      const nextLayout = coerceLayout(user.layout)
      if (nextLayout) setLayout(nextLayout)
    }
    if (field === 'density' && user.density) setDensity(user.density)
    if (field === 'defaultMode' && user.defaultMode) setDefaultMode(user.defaultMode)
  }

  // The shape for a preference that is a single piece of React state: capture
  // the current value, paint the next one, send, and put the old value back
  // with a surface if the server refused.
  //
  // `current` is read from this render's closure rather than from a ref, and
  // that is safe HERE specifically: every caller is an onClick handler, so the
  // value belongs to the committed render the user actually clicked, and
  // `snapshot` runs synchronously inside `mutate` with no await in between. It
  // is also only ever called when the key is idle, so a queued write reuses the
  // chain's baseline instead of capturing a half-applied one.
  //
  // Theme does NOT use this. It writes three places, and its rollback has to
  // tell an ABSENT storage key from a set one.
  const mutatePref = async <T,>(
    field: UserPrefField,
    next: T,
    current: T,
    set: (value: T) => void,
    failure: string,
  ) => {
    if (!userId) return
    // Bumped at CALL time, before anything is painted or sent, so an in-flight
    // reconcile's answer is already stale by the time this write paints.
    prefWriteSeqRef.current[field] = (prefWriteSeqRef.current[field] ?? 0) + 1
    await mutatorRef.current!.mutate<T>({
      key: userPrefKey(userId, field),
      intent: String(next),
      snapshot: () => current,
      apply: () => set(next),
      rollback: (baseline) => set(baseline),
      send: () => sendUserPref(userId, { [field]: String(next) }),
      onError: () => toast.error(failure),
    })
    // ⚠ RECONCILE AFTER SUCCESS, the same shape `renameFeed` and `renameFolder`
    // use, and it is here to close a divergence a review found (Nick's call,
    // 2026-08-06). These three controls have no disabled-while-busy pair, so two
    // quick clicks CHAIN. The chain's baseline is captured once, when the key
    // went idle-to-busy, so if the first write succeeds and the second fails,
    // the second correctly rolls back to the value from before the FIRST — while
    // the server is holding what the first wrote. The toolbar would then read
    // List while the server read Grid, and stay that way until a page reload.
    //
    // Rolling back to anything else would be wrong (AC 9's baseline rule is what
    // stops a chained failure landing on a value the server never accepted), so
    // the fix is not in the rollback: it is asking the server what it actually
    // holds once the chain is done.
    //
    // ⚠ ON BOTH BRANCHES, not `if (outcome.ok)`, and the difference is a race a
    // mutation check caught. Reconciling on success alone runs the read for the
    // FIRST write of a chain while the second is still in flight, so its answer
    // lands BEFORE the second write's rollback and the rollback then puts the
    // stale value straight back. The call that needs the reconcile in a chain is
    // usually the one that FAILED.
    //
    // `reloadPref` owns the idle test, on both sides of its own await, so this
    // is an unconditional hand-off rather than a second place with a copy of the
    // rule that could drift from it.
    await reloadPref(field)
  }

  const setTheme = async (next: ThemePref) => {
    if (!userId) return
    setBusy(true)
    // ⚠ `finally`, not a trailing statement, and the difference is a real bug
    // rather than defensive style. This is the ONLY preference control with a
    // `disabled={busy}` pair, so it is the only one where a skipped clear is
    // observable: the theme buttons stay dead for the rest of the session. The
    // core now contains a throwing `snapshot` too (see `optimisticMutation.ts`),
    // so this is belt and braces, but the caller owning its own guard is what
    // makes the claim independent of the core internals.
    try {
      await mutatorRef.current!.mutate<ThemeBaseline>({
        key: userPrefKey(userId, 'theme'),
        intent: next,
        // The baseline records ABSENCE as its own state rather than as a string.
        // `getItem` answers `null` for a key that is not there, and that is a
        // different fact from any value the key could hold.
        snapshot: () => ({
          pref,
          override,
          stored: window.localStorage.getItem(themeLocalStorageKey),
          dataTheme: document.documentElement.getAttribute('data-theme'),
        }),
        apply: () => {
          setPref(next)
          setOverride(next === 'system' ? null : next)
          // Keep the shared client theme in sync so the pre-auth surfaces
          // (InitTheme reads this localStorage key) and <html> match the reader's
          // choice: one data-theme output across every surface (AC 7).
          if (next === 'system') {
            window.localStorage.removeItem(themeLocalStorageKey)
            document.documentElement.setAttribute('data-theme', getImplicitPreference() ?? 'light')
          } else {
            window.localStorage.setItem(themeLocalStorageKey, next)
            document.documentElement.setAttribute('data-theme', next)
          }
        },
        // ⚠ SYMMETRIC OVER KEY ABSENCE, and neither direction may be special
        // cased. Choosing `system` REMOVES the shared key; choosing `dark` from a
        // prior `system` WRITES it. So a rollback that captured "the prior value"
        // as a string and re-wrote it would put the literal "undefined" or "null"
        // into localStorage on the second direction, where InitTheme's truthiness
        // test then reads it as a real stored preference and every pre-auth
        // surface comes up on a theme the user never chose. Restoring absence AS
        // absence is the whole point, and the AC 18 gate runs both directions
        // with an explicit `=== null` check for exactly this reason.
        rollback: (baseline) => {
          setPref(baseline.pref)
          setOverride(baseline.override)
          if (baseline.stored === null) window.localStorage.removeItem(themeLocalStorageKey)
          else window.localStorage.setItem(themeLocalStorageKey, baseline.stored)
          if (baseline.dataTheme === null) document.documentElement.removeAttribute('data-theme')
          else document.documentElement.setAttribute('data-theme', baseline.dataTheme)
        },
        send: () => sendUserPref(userId, { theme: next }),
        onError: () => toast.error('Theme did not save. Try again.'),
      })
    } finally {
      setBusy(false)
    }
  }

  const setLayoutPref = async (next: Layout) => {
    await mutatePref('layout', next, layout, setLayout, 'Layout did not save. Try again.')
  }

  const setDensityPref = async (next: Density) => {
    await mutatePref('density', next, density, setDensity, 'Density did not save. Try again.')
  }

  const setDefaultModePref = async (next: Mode) => {
    await mutatePref('defaultMode', next, defaultMode, setDefaultMode, 'Mode did not save. Try again.')
  }

  // `source` splits the per-mode unread behavior (AC 7). A MANUAL read (the
  // toggle or keyboard `m`) removes the item from the unread view immediately.
  // An AUTO read (River scroll-past) leaves it in place, dimmed, until the next
  // load — a river shouldn't reflow under the reader mid-scroll. Both stamp
  // readAt, so both land in Recently Read at once. `source` defaults to
  // 'manual' so only autoMarkRead has to pass 'auto'.
  //
  // AC 13 and AC 14 hang off that SAME discrimination rather than off a new
  // flag: a second source of truth for "was this a list-context manual read?"
  // would drift from the branches below that already answer it. But the three
  // branches inside `apply` are not interchangeable hook points. Only the final
  // `else` removes the row on this tick, so only it advances the selection here.
  // The sheet branch defers (AC 15) and the swipe branch removes nothing at all,
  // leaving that to `finishExit`, which carries the advance for the swipe path.
  // See `advanceSelectionPastRemoved`.
  const mark = async (itemId: string, action: MarkAction, source: 'manual' | 'auto' = 'manual') => {
    // KEY is route + entity id. The field group is constant for marks, so it
    // adds nothing here — but never the route alone, or a read on item A would
    // suppress a read on item B, which is the rapid-flick sequence Story 1
    // describes. INTENT is the full tuple: `source` changes client behavior
    // without changing the request, so a manual read must not be dropped behind
    // an in-flight River auto-read, and `undo` vs `unread` differ on the client
    // while hitting the server identically.
    const key = markKey(itemId)
    const intent = `${action}:${source}`

    // Everything the rollback needs, captured by `apply` at CALL time rather
    // than read from a closure later.
    let priorReadAt: string | null = null
    let optimisticReadAt: string | null = null
    let markedFeedId: string | undefined
    let countDelta = 0
    let removedFrom: UnreadItem[] | null = null
    let deferredRemoval = false
    let genAtApply = 0
    let badgedJustMarked = false

    return await mutatorRef.current!.mutate({
      key,
      intent,
      apply: () => {
        // `wasRead` comes from the LIVE mirror, not from this render's closure.
        // That is the whole fix for the count bug: the old code read
        // `stateById[itemId]` inside an async body, so a second mark landing
        // while the first was in flight computed its delta from state as it was
        // before either applied, and the sidebar drifted.
        const wasRead = Boolean(stateByIdRef.current[itemId]?.readAt)
        priorReadAt = stateByIdRef.current[itemId]?.readAt ?? null
        // The feed id is read before any list mutation below removes the row.
        markedFeedId =
          itemsRef.current.find((i) => i.id === itemId)?.feedId ??
          (openItem?.id === itemId ? openItem.feedId : undefined)

        countDelta = markCountDelta(wasRead, action)
        if (markedFeedId && countDelta !== 0) adjustUnreadCount(markedFeedId, countDelta)

        // Optimistic, so it cannot come from the response. The server's own
        // stamp arrives with the next `loadUnread`/history fetch and overwrites
        // this; nothing orders on it in the meantime except Recently Read,
        // which is server-sorted anyway.
        optimisticReadAt = action === 'read' ? new Date().toISOString() : null
        setStateById((prev) => ({ ...prev, [itemId]: { readAt: optimisticReadAt } }))

        if (action === 'read' && source === 'manual') {
          // Marking the article that's open in the sheet: keep it in the list
          // (dimmed) and defer the removal to the next article change / close, so
          // navigation stays anchored and an immediate un-mark can restore it. Any
          // other manual read (a list row) removes right away, as before, and
          // now takes the selection with it.
          if (openItem?.id === itemId) {
            pendingSheetRemovalRef.current.add(itemId)
            deferredRemoval = true
            // AC 15, and no advance here EVER. The row is still listed after
            // this branch, so the reader keeps its place and the pager stays
            // anchored on the article being read.
          } else if (exitingRef.current.has(itemId)) {
            // AC 5: a swipe committed this read, so the row must stay rendered
            // and keep sliding until BOTH halves are in — the slide finished and
            // this mutation settled ok. `finishExit` owns the removal from here.
            //
            // AC 14's advance therefore does NOT hook here either, for the same
            // reason: this branch calls no `setItems`, so nothing has left the
            // list yet and there is no removal to follow. It hooks beside the
            // filter in `finishExit`'s `decision === 'remove'` branch, one round
            // trip later. Hooking it here instead moves the selection while the
            // row is still on screen, and moves it even when `decideExit` then
            // answers `'restore'` and the row never leaves at all.
            //
            // The snapshot is still captured: if this mark fails, `rollback`
            // runs `restoreRemovedRow`, which no-ops when the row is still
            // present. Capturing costs nothing and keeps the rollback path
            // identical whichever way the row left.
            removedFrom = itemsRef.current
            genAtApply = listGenRef.current
          } else {
            // AC 13 (keyboard `m`) and AC 14's button half: the
            // `advanceSelectionPastRemoved` call below. Called BEFORE the filter
            // purely so it reads in the order it happens; the successor is
            // computed off `visibleItemsRef`, which this queued update has not
            // touched yet either way.
            removedFrom = itemsRef.current
            genAtApply = listGenRef.current
            // The advance is a state write too, so `removeItems`' flush carries
            // it in the SAME frame as the removal rather than a paint later.
            advanceSelectionPastRemoved(itemId)
            removeItems([itemId])
          }
          setJustMarked((prev) => {
            const next = new Set(prev)
            next.delete(itemId)
            return next
          })
        }
        if (action === 'read' && source === 'auto') {
          // River's auto-read keeps the row in place, dimmed, with an inline
          // Undo. That badge is part of the visible change, so it applies and
          // rolls back with everything else rather than being written by the
          // caller after the fact.
          //
          // AC 16 is this branch's silence: no `setItems`, therefore no removal,
          // therefore no advance. The selection must not lurch forward under a
          // reader who is only scrolling. A row auto-read here disappears later,
          // under the retirement rule and its dwell, and never because of the
          // mark itself.
          setJustMarked((prev) => new Set(prev).add(itemId))
          badgedJustMarked = true
        }
        if (action === 'unread' || action === 'undo') {
          // Un-marking cancels any deferred removal: the item stays in the unread
          // list (readAt just cleared to null above), so it returns to the feed
          // immediately without waiting for a refresh.
          pendingSheetRemovalRef.current.delete(itemId)
          // And it loses its retirement clock with it, in BOTH windows, because
          // a row marked unread and then auto-read again must not retire on the
          // settle stamp of its PREVIOUS read with its second dwell already
          // spent.
          //
          // The delete covers a stamp that has already landed. It cannot cover
          // one still in flight: `mutate` runs this `apply` synchronously at
          // call time even while the auto mark it reverses is still on the
          // wire, so the delete would run FIRST and the settle would then write
          // the stamp back. The epoch bump is what that settle reads, in
          // `autoMarkRead`'s `.then`. Neither half is redundant.
          autoReadSettledAtRef.current.delete(itemId)
          unreadEpochRef.current.set(itemId, (unreadEpochRef.current.get(itemId) ?? 0) + 1)
        }
        if (action === 'undo') {
          setJustMarked((prev) => {
            const next = new Set(prev)
            next.delete(itemId)
            return next
          })
        }
      },
      rollback: () => {
        if (markedFeedId && countDelta !== 0) adjustUnreadCount(markedFeedId, -countDelta)

        // Reconciled, not blind: only undo the read-state write if it is still
        // the value this call wrote. A refetch or another writer that has since
        // moved it owns it now.
        setStateById((prev) => {
          if (prev[itemId]?.readAt !== optimisticReadAt) return prev
          return { ...prev, [itemId]: { readAt: priorReadAt } }
        })

        if (deferredRemoval) pendingSheetRemovalRef.current.delete(itemId)
        if (badgedJustMarked) {
          setJustMarked((prev) => {
            const next = new Set(prev)
            next.delete(itemId)
            return next
          })
        }

        // AC 9's shape A, and the reconciliation rule lives in
        // `restoreRemovedRow` so it can be unit-tested directly — the version
        // inlined here originally lost rows when two marks on one list failed,
        // and no test could see it because the logic was inside a setState
        // updater.
        const snapshot = removedFrom
        if (snapshot) {
          const listReplaced = listGenRef.current !== genAtApply
          setItems((prev) => restoreRemovedRow(prev, snapshot, itemId, listReplaced))
        }
        // The ROW comes back; the SELECTION deliberately stays where the advance
        // put it. Same rule the spec sets for Undo, which also restores the row
        // and does not jump the selection back. A reversal here would have to
        // survive the user having moved the selection themselves in the
        // meantime, and yanking a keyboard cursor backwards on a network failure
        // is worse than leaving it one row on.
      },
      send: () => sendMark(itemId, action),
      onError: () => {
        // A River auto-mark is not an action the user took, so a failure is not
        // news they can act on — and offline, a single scroll past thirty items
        // would queue thirty toasts, burying the manual failures that DO matter.
        // The rollback still runs, so the row correctly stays unread. This
        // narrows AC 3's "no path fails silently" for the auto path only, and
        // deliberately.
        if (source === 'auto') return
        // Replaces the old `if (!json?.ok) return`, which failed silently on
        // every one of the twelve call sites. The id is DERIVED rather than
        // captured so this one shared handler can merge into the swipe path's
        // optimistic toast without `mark` growing a parameter — see the toast
        // in `markReadWithUndo`. `toast.error` is a type-setting variant, which
        // is what makes the merge take at all.
        toast.error('Could not update that item', {
          id: `mark-${itemId}`,
          // The merge is shallow, so an omitted `action` would leave the swipe
          // toast's Undo button sitting on an error for a mark that never
          // landed.
          action: undefined,
        })
      },
    })
  }

  // One labeled read/unread toggle (AC 2), shared by the list row, the card,
  // and the article sheet. A single control whose label AND testid flip with
  // state — never a separate "mark read" button and "mark unread" button to
  // reconcile. "Mark read" when unread, "Mark unread" when read.
  const readToggle = (itemId: string, isRead: boolean, className: string) => (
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

  // Swipe-left on a list row marks it read. A swipe leaves no button behind to
  // press again, and the row is gone from the list the moment it lands, so the
  // undo has to travel with the confirmation — the same immediate-with-undo
  // shape mark-all-in-scope already uses.
  const markReadWithUndo = async (item: UnreadItem) => {
    // Captured FIRST, ahead of everything that can throw, and the whole body is
    // guarded below. The exit record is deleted in exactly one place, and that
    // place is only reachable once `outcome` leaves `'pending'` — which only
    // this function sets. So anything that throws between the seed and the
    // await would strand the record forever, and a stranded record is no longer
    // just "the row never leaves": since the row is also inert while a record
    // exists, it would be an ordinary-looking row that silently ignores every
    // tap and swipe until the reader remounts.
    const seeded = exitingRef.current.get(item.id)
    try {
      return await markReadWithUndoInner(item, seeded)
    } catch (thrown) {
      // Not rethrown. The one caller does `void markReadWithUndo(item)`, so a
      // rethrow is an unhandled rejection nobody sees AND still leaves the
      // record stranded. Resolving it as failed rolls the row back into the
      // list, which is the honest outcome of a read that never completed. Same
      // precedent as `mutate`'s throwing-`apply` guard.
      if (seeded && exitingRef.current.get(item.id) === seeded) {
        seeded.outcome = 'failed'
        finishExit(item.id)
      }
      console.error('markReadWithUndo failed', thrown)
    }
  }
  const markReadWithUndoInner = async (item: UnreadItem, seeded: ExitRecord | undefined) => {
    // Sliced by code point: a plain `.slice(0, 40)` can cut an emoji in half and
    // leave a replacement character in the confirmation. Splitting surrogate
    // pairs has already shipped twice in this codebase.
    const chars = Array.from(decodeEntities(item.title))
    const shortTitle = chars.length > 40 ? `${chars.slice(0, 40).join('')}…` : chars.join('')
    // AC 10. The toast is OPTIMISTIC — it fires before the await, matching the
    // state change the user can already see — and it carries the SAME id that
    // `mark`'s shared `onError` derives, so a failure REPLACES this toast
    // instead of stacking a second, contradicting one beside it.
    //
    // A TYPE-SETTING variant, never the bare `toast()` and never
    // `toast.message`. Two separate reasons, both load-bearing:
    //
    // 1. Verified in the shipping sonner 2.0.7 (`dist/index.mjs`): the type
    //    variants route through `create()`, which finds an existing toast by id
    //    and merges into it, while the bare export appends unconditionally with
    //    no id lookup at all. A bare call could neither be merged into nor
    //    merge into anything, and the failure path would show two toasts.
    // 2. This file may not update a toast id with a variant that sets NO type —
    //    the rule at `:1429` and the guard in `touchAutoDismiss.test.ts`, which
    //    caught `toast.message(..., { id })` here on the first attempt. A
    //    no-type variant leaves any prior `type` in place through the shallow
    //    merge, which is how a resolved toast ends up a permanent spinner.
    toast.success(`Marked "${shortTitle}" as read`, {
      id: `mark-${item.id}`,
      duration: 4000,
      action: {
        label: 'Undo',
        onClick: () => {
          void (async () => {
            // `mark` clears readAt but never re-adds a row it removed — the
            // in-row Undo button only exists while the row is still on screen.
            // A swiped row is gone, so the scope has to be refetched or Undo
            // silently does nothing visible.
            await mark(item.id, 'undo')
            await loadUnreadQuietly()
          })()
        },
      },
    })
    // AFTER the toast, deliberately. `mark` applies its local patch
    // synchronously, so the row and the count have already moved by the time
    // this returns; awaiting it here only keeps the failure path ordered behind
    // the toast it needs to replace.
    const outcome = await mark(item.id, 'read')
    // AC 5's second writer. `mark` already returns the outcome, so the swipe
    // path needs no new plumbing to learn it.
    //
    // `seeded` is the record captured by REFERENCE before any of the above ran.
    // The swipe branch is this function's only caller today, so it is always
    // present in practice.
    //
    // THIS GUARD IS DEFENSIVE, NOT WHAT HOLDS THE LINE — do not read it as the
    // protection against a stale writer settling a later gesture's record. It
    // would only matter if a second record could be seeded for one id inside one
    // window, and `onTouchStart`'s inertness guard prevents that by refusing to
    // arm the gesture ref while a record exists. Mutation-checking confirmed it:
    // reverting this to a by-id lookup changes no observable behaviour. **If you
    // remove that inertness guard, this code becomes load-bearing again.**
    if (!seeded || exitingRef.current.get(item.id) !== seeded) return
    seeded.outcome = outcome.ok ? 'ok' : 'failed'
    finishExit(item.id)
  }

  // Recently Read "Mark unread": clears readAt and drops the row from the
  // Recently Read list, returning the item to the unread view (AC 8). The
  // unread list is refetched so the item reappears there immediately.
  const markUnreadFromRecentlyRead = async (itemId: string) => {
    // Gated on the outcome (AC 3). Dropping the row from Recently Read after a
    // FAILED un-read left the item in neither list — the server still has it
    // read so the unread refetch does not return it, and its history row is
    // gone — until a history reload. `mark` rolls the read state back and
    // toasts; this must not undo a row the user was just told did not change.
    const { ok } = await mark(itemId, 'unread')
    if (!ok) return
    setHistory((prev) => prev.filter((h) => h.id !== itemId))
    fireLoadUnread()
  }

  // ONE definition of the no-chaining rule. It had three literal copies, which
  // is the shape that drifts, and they already differed in surface (an inline
  // error, a bare return, a toast) even while agreeing on the predicate.
  const saveBusy = (itemId: string) => mutatorRef.current!.pending(saveKey(itemId)) > 0

  const doSave = async (itemId: string) => {
    const why = whyDraft.trim()
    // Checked BEFORE the mutation, because an empty why-line is not a mutation
    // at all — and it is the one failure where the prompt must stay open, since
    // there is nothing in flight to close it optimistically for.
    if (!why) {
      setSaveError('A why-line is required.')
      return
    }
    // ⚠ ONE SAVE PER ITEM AT A TIME. A second confirm while one is still in
    // flight would form a CHAIN on this key, and a chain breaks the rollback
    // arithmetic in a way that is silent and unrecoverable: `markCountDelta` is
    // stateful, so the second call's delta is 0 (the first already applied -1),
    // while the core skips the FIRST call's rollback as superseded. Both fail
    // and the feed count stays permanently short, the item stays marked read,
    // and on the list path the row is gone from the snapshot the second call
    // captured, so `restoreRemovedRow` cannot bring it back either.
    //
    // Refusing to chain makes that unreachable rather than handled. The prompt
    // stays OPEN with the draft intact, which is the whole point — the user
    // loses nothing and can confirm again in a moment. `/app-save` runs a live
    // extraction, so this window is seconds, not milliseconds.
    if (saveBusy(itemId)) {
      setSaveError('Still saving this one, give it a moment.')
      return
    }
    // AC 11's prompt close lives HERE, not in the mutation's `apply`, and the
    // placement is the fix for two separate defects. `doSave` is the only caller
    // that knows the open prompt is THIS item's: it runs synchronously off the
    // user's confirm, so `savingItemId` cannot yet have moved on. `apply`
    // knows neither — it re-runs on every Retry (by which time the prompt may
    // belong to another item) and it does not run AT ALL for a coalesced
    // duplicate (whose prompt would then stay open forever).
    setSavingItemId(null)
    setWhyDraft('')
    setSaveError(null)
    await runSave(itemId, why)
  }

  // Split out of `doSave` so a retry can re-run exactly this mutation with the
  // ORIGINAL why-line. It cannot go back through `whyDraft`: that is
  // single-valued, and once AC 11 closes the prompt optimistically it may
  // already hold a different item's draft by the time this save fails.
  const runSave = async (itemId: string, why: string) => {
    // The same no-chaining rule, enforced again here because Retry calls in
    // directly and bypasses `doSave`. A double-clicked Retry would otherwise
    // build exactly the chain the guard above exists to prevent.
    if (saveBusy(itemId)) return
    const draftAtStart = interruptedDraft(itemId)
    // Captured by `apply` at call time, so the rollback never reads a closure
    // that has since moved on.
    let savedFeedId: string | undefined
    let countDelta = 0
    let removedFrom: UnreadItem[] | null = null
    let deferredRemoval = false
    let genAtApply = 0
    let priorReadAt: string | null = null
    let optimisticReadAt: string | null = null
    // AC 15. Minted in `apply` so the badge counts this save from the moment the
    // user confirms, not from whenever its request is dispatched.
    let inFlightToken: string | null = null

    const outcome = await mutatorRef.current!.mutate({
      key: saveKey(itemId),
      // The why-line determines the request body, so it belongs in the intent.
      // Two confirms of the SAME why-line on one item coalesce; a different
      // why-line is a different write and serializes behind the first.
      intent: `save:${why}`,
      apply: () => {
        // AC 11. The prompt has ALREADY closed at CALL time, in `doSave`. That
        // optimistic close is the whole latency the phase removes, since
        // `/app-save` runs a live article extraction and takes seconds.
        // ⚠ The prompt is NOT closed here. `doSave` closes its own prompt before
        // calling in, because only `doSave` knows the prompt belongs to this
        // item. `apply` re-runs on every Retry, and it also never runs at all
        // for a COALESCED duplicate, so closing the prompt here was wrong in
        // both directions: a retry destroyed whichever draft was open by then,
        // and a duplicate confirm left its own prompt open forever.

        // AC 16, the save-path twin of the mark count bug. `wasRead` comes from
        // the LIVE mirror, not this render's closure: the old code read
        // `stateById[itemId]` inside an async body, so two overlapping saves on
        // one item both saw "not read" and both decremented.
        const wasRead = Boolean(stateByIdRef.current[itemId]?.readAt)
        priorReadAt = stateByIdRef.current[itemId]?.readAt ?? null
        // Read before the removal below takes the row out of the list.
        savedFeedId =
          itemsRef.current.find((i) => i.id === itemId)?.feedId ??
          (openItemRef.current?.id === itemId ? openItemRef.current.feedId : undefined)
        // A save is terminal, so its count arithmetic IS a read's: -1 unless the
        // item was already read and already subtracted. Same tested function as
        // `mark`, rather than a second copy of the same two branches.
        countDelta = markCountDelta(wasRead, 'read')
        if (savedFeedId && countDelta !== 0) adjustUnreadCount(savedFeedId, countDelta)

        // A save marks the item read, and that read state is part of the
        // terminal state AC 11 requires BEFORE the response — so it is applied
        // optimistically here rather than waiting for `json.state.readAt`. On
        // the DEFERRED branch it is the only thing the user sees: the row stays
        // in place, so without this write it sits undimmed and unchanged for
        // the several seconds `/app-save`'s live extraction takes, which is the
        // exact latency this phase removes. The server's own stamp overwrites
        // this once the response lands.
        optimisticReadAt = new Date().toISOString()
        setStateById((prev) => ({ ...prev, [itemId]: { readAt: optimisticReadAt } }))

        // Save is terminal (AC 21): the item leaves the unread view. Saved from
        // the open sheet, defer that removal to the next article change / close
        // (same as a sheet mark-read) so prev/next stays anchored; a list row
        // save removes right away.
        if (openItemRef.current?.id === itemId) {
          pendingSheetRemovalRef.current.add(itemId)
          deferredRemoval = true
        } else {
          // ⚠ NO `listGenRef.current += 1` here, and its absence is deliberate —
          // `mark` omits it on its own single-row removal for the same reason.
          // The generation marks FOREIGN writers of `items`. Bumping it on our
          // own removal makes our own rollback read the list as replaced, so
          // `restoreRemovedRow` declines and A FAILED SAVE NEVER RESTORES ITS
          // ROW — silently, and only on the failure path.
          removedFrom = itemsRef.current
          genAtApply = listGenRef.current
          removeItems([itemId])
        }

        // AC 15, last so it is not stranded if anything above throws.
        inFlightToken = beginInFlightSave()
      },
      rollback: () => {
        if (savedFeedId && countDelta !== 0) adjustUnreadCount(savedFeedId, -countDelta)
        if (deferredRemoval) pendingSheetRemovalRef.current.delete(itemId)

        // Reconciled, not blind: only undo the read-state write if it is still
        // the value THIS call wrote. A refetch, or another writer that has since
        // moved it, owns it now.
        setStateById((prev) => {
          if (prev[itemId]?.readAt !== optimisticReadAt) return prev
          return { ...prev, [itemId]: { readAt: priorReadAt } }
        })

        // AC 9: reconciled against the CURRENT list, never a blind reinsert.
        // The rule lives in `restoreRemovedRow` and the order comes from
        // `compareUnreadOrder`, so neither is re-derived here.
        const snapshot = removedFrom
        if (snapshot) {
          const listReplaced = listGenRef.current !== genAtApply
          setItems((prev) => restoreRemovedRow(prev, snapshot, itemId, listReplaced))
        }

        // AC 15: nothing is pending any more, and no refetch could ever account
        // for a save the server never took.
        if (inFlightToken) dropInFlightSave(inFlightToken)
      },
      send: () => sendSave(itemId, why),
      onError: () => {
        // Recorded for the in-sheet surface as well as the toast — see
        // `failedSaves`. Both carry the same original why-line.
        setFailedSaves((prev) => ({ ...prev, [itemId]: why }))
        // AC 12. The why-line the user typed is the thing a failure here can
        // destroy, so the recovery carries it: Retry closes over the ORIGINAL
        // `itemId` and the ORIGINAL `why` and re-runs the same mutation.
        //
        // ⚠ It must NOT touch `savingItemId`, `whyDraft` or `saveError`, and
        // reopening the prompt is not an option for the same reason. Those three
        // are single-valued, and once AC 11 closes the prompt optimistically the
        // user may already have a prompt open for a DIFFERENT item with text in
        // it by the time this failure lands. Writing any of them would clobber
        // that draft; the toast is a surface that survives whatever the prompt
        // is currently doing.
        toast.error('Could not save that item', {
          id: `save-${itemId}`,
          duration: 10000,
          action: {
            label: 'Retry',
            onClick: (event) => {
              // Sonner DELETES the toast after an action click unless the event
              // is defaulted-prevented. When the guard below would refuse this
              // retry — because a newer save on the same item is already in
              // flight — consuming the toast would leave a dead click with
              // nothing on screen to explain it. Keep the toast and say why.
              if (saveBusy(itemId)) {
                event.preventDefault()
                toast.error('Still saving this one, give it a moment.', { id: `save-busy-${itemId}` })
                return
              }
              void runSave(itemId, why)
            },
          },
        })
      },
    })

    if (!outcome.ok) {
      // Belt to `rollback`'s braces, and it covers a case `rollback` cannot:
      // the helper SKIPS both `rollback` and `onError` when a later write to
      // the same key has already applied (its precedence rule). Without this
      // the superseded call's badge entry would never leave, since it has no
      // server id and no refetch can account for it. `dropInFlightSave` is a
      // no-op when the token is already gone.
      if (inFlightToken) dropInFlightSave(inFlightToken)
      return
    }
    // Response-derived work, all of it after the response rather than in
    // `apply`. `result` is the parsed body, carried on the outcome because a
    // coalesced duplicate never runs its own `send` — see `MutationOutcome`.
    // ⚠ NARROWED, not just cast. The core's `isOk` treats ANY truthy body with
    // no `ok` field as success, so a proxy or error page returning valid JSON
    // (`[]`, `"queued"`) arrives here as a successful save. Casting that blindly
    // wrote `readAt: null` over the optimistic stamp — silently returning a
    // "saved" item to unread — and handed a null id to the badge.
    const body: unknown = outcome.result
    if (typeof body !== 'object' || body === null || !('save' in body)) return
    const json = body as SaveResponse
    setStateById((prev) => ({ ...prev, [itemId]: { readAt: json.state?.readAt ?? null } }))
    // AC 23: a broken template falls back to the default, but the user must
    // SEE that it fell back, not just have the save silently succeed as if
    // their custom template rendered.
    setTemplateFallbackWarning(
      json.save?.usedFallbackTemplate
        ? 'Your capture template had an error, so this save used the default template instead. Check Settings → Capture template.'
        : null,
    )
    // reader-v4 bug fix: the Outbox badge counts `outbox.length`, which was only
    // (re)loaded on opening/polling the Outbox — so a fresh save didn't bump the
    // count until you navigated there. Refetch now so the pending save shows in
    // the sidebar immediately.
    //
    // ⚠ ORDER. `settleInFlightSave` must run BEFORE this call, because it stamps
    // the entry with the fetch counter's CURRENT value and this refetch then
    // takes the next one — so this is the first refetch that can clear the
    // entry, and it can only do so once it has actually returned. Clearing at
    // response time instead would drop the badge before the refetch arrives and
    // the count would visibly dip and rise.
    // ⚠ B2: retire any Retry toast still on screen for THIS item. `/app-save`
    // upserts by (user, item), so a stale Retry left over from an earlier
    // failure would re-send its OLD why-line and overwrite the one that just
    // succeeded — losing the text the user actually meant, through the very
    // affordance offered to protect it.
    toast.dismiss(`save-${itemId}`)
    settleSaved(itemId, draftAtStart)
    if (inFlightToken) settleInFlightSave(inFlightToken, json.save?.id ?? null)
    void loadOutbox()
    // ⚠ `save_created`, never `demo_save`. Fired only past the `outcome.ok`
    // guard above (it was `json.ok` before the mutation helper owned the
    // request), so a failed save is not counted as one — and never at
    // optimistic-apply time. The reader and /demo share
    // `SavePrompt`, and the caller owning `onConfirm` is the only thing keeping
    // these two events apart — see the matching note in `demo.tsx`'s `runSave`.
    //
    // ⚠ THE PAIR IS CITED BY SYMBOL, NOT BY FILE ALONE. `demo.tsx` was a
    // hand-built replica when this note was written and is the real reader now,
    // so "the matching note in demo.tsx" pointed at a file that had been
    // rewritten around it. A file reference still resolves after the thing it
    // described is gone, which is why the repo's rule is file AND symbol.
    void op()?.track('save_created') // telemetry, never awaited: the save is already settled and the beacon must not delay the UI
  }

  const autoMarkRead = (itemId: string) => {
    // The `justMarked` badge is set INSIDE the mutation's apply, not here. It
    // renders a pinned in-row Undo control, so leaving it outside meant a
    // failed auto-mark rolled the row back to unread and undimmed but left that
    // control attached, with nothing on screen to explain it — and after AC 3's
    // amendment, not even a toast.
    //
    // The list generation is captured HERE, when the mark is issued, and
    // compared again when it settles. That comparison is the whole guard, and
    // it is `mark`'s own precedent one function away: its `rollback` compares
    // `listGenRef.current !== genAtApply` and hands the answer to
    // `restoreRemovedRow`, for exactly the question "was the list replaced
    // under this mutation".
    //
    // The failure it closes is a race, and it is narrower than it looks.
    // `markAllInScope` never calls `mark()`, so an already-settled auto-read
    // row is safe there: its read is on the server, so mark-all does not mark
    // it, its id is not in `markedIds`, and Undo does not restore it. The
    // reachable case is an auto mark still IN FLIGHT when mark-all sweeps. The
    // server does mark that row, its id IS in `markedIds`, Undo restores it as
    // unread, `loadUnread` brings it back still carrying the optimistic
    // `readAt` nothing rolled back, and the auto mark then settles ok. Stamping
    // there would start a retirement clock on a genuinely unread row.
    //
    // Conservative on purpose, and its false negatives are silent: any bump
    // between the issue and the settle refuses the stamp, so a refresh or a
    // scope change landing mid-flight costs that row its retirement for the
    // session. That is the right way to fail: the row stays dimmed in place,
    // which is AC 16's behaviour before retirement existed.
    //
    // The per-item unread epoch is captured for the same reason and answers
    // the narrower question: was THIS row's read reversed while this mark was
    // in flight? `'unread'` and `'undo'` bump neither `listGenRef` nor the
    // list, so the generation guard above cannot see them, and their own
    // `apply` runs before this settle rather than after it. See
    // `unreadEpochRef`.
    const genAtIssue = listGenRef.current
    const epochAtIssue = unreadEpochRef.current.get(itemId) ?? 0
    void mark(itemId, 'read', 'auto').then((outcome) => {
      // Only a mark the SERVER took starts the dwell. A coalesced duplicate
      // resolves with the call it merged into, so a repeat cannot stamp early.
      if (!outcome.ok) return
      if (listGenRef.current !== genAtIssue) return
      if ((unreadEpochRef.current.get(itemId) ?? 0) !== epochAtIssue) return
      autoReadSettledAtRef.current.set(itemId, Date.now())
    })
  }

  const openArticle = async (
    item: UnreadItem,
    opts?: { readAt?: string | null; source?: 'unread' | 'history' },
  ) => {
    // Remember where to return focus when the sheet closes (AC 26): the row it
    // was opened from, or — if a save/mark from the sheet removes that row —
    // the item that takes its place. Never the body. Capture the scroll offset
    // now, before the sheet opens and Radix's scroll-lock zeroes it.
    scrollTopAtOpenRef.current = scrollRef.current?.scrollTop ?? 0
    openReturnRef.current = { id: item.id, index: visibleItems.findIndex((i) => i.id === item.id) }
    // v3 (AC 6): default pageable. reader-v4 item 4: Recently Read is pageable
    // now too (walks the history list), so it no longer passes pageable:false.
    setSheetSource(opts?.source ?? 'unread')
    // reader-v4: a Recently-Read open passes the item's readAt so the sheet's
    // read/unread toggle reads the right state. History items are not in the
    // unread `items` load, so `stateById` never held their readAt — the top
    // toggle showed "Mark read" for an already-read article. Seed it here.
    if (opts?.readAt !== undefined) {
      const seeded = opts.readAt
      setStateById((prev) => ({ ...prev, [item.id]: { readAt: seeded } }))
    }
    const seq = ++openSeqRef.current
    setOpenItem(item)
    setOpenContent({ status: 'loading' })
    // ⚠ THE CATCH LANDS ON THE SAME `failed` STATE (RVBD #142), and NO TOAST.
    //
    // The sheet was already half-right: a body that PARSED but carried no
    // `status: 'ok'` degraded to `failed` and offered the original link. A body
    // that did NOT parse rejected inside this handler, which nothing awaited, so
    // the sheet sat on "Loading…" for the rest of the session with no way out
    // but closing it. A 500 answering an HTML error page is exactly that case.
    //
    // No toast is deliberate and is not an oversight: the sheet is a panel the
    // user is looking at, it renders the failure itself, and a toast over it
    // would say the same thing twice.
    let json: Awaited<ReturnType<typeof openItemContent>> = null
    try {
      json = await openItemContent(item.id)
    } catch (err) {
      console.error('openItemContent failed', err)
      if (seq === openSeqRef.current) setOpenContent({ status: 'failed' })
      return
    }
    if (seq !== openSeqRef.current) return
    // The list sent only the start of this summary, and a failed answer carries all of
    // it. Without one, `summaryCut` stays and the sheet says the rest is missing.
    // `prev` is null when the sheet was closed while the answer was on its way.
    const summary = json?.summary
    if (item.summaryCut && summary) {
      setOpenItem((prev) => (prev?.id === item.id ? { ...prev, summary, summaryCut: undefined } : prev))
    }
    setOpenContent(json?.status === 'ok' ? { status: 'ok', html: String(json.html ?? '') } : { status: 'failed' })
  }

  // reader-v4 item 4: map a Recently Read row to the sheet's item shape (same
  // projection the history list uses to open one). Kept as a helper so the row
  // click and the sheet pager build identical items.
  const historyToItem = (h: HistoryItem): UnreadItem => ({
    id: h.id,
    title: h.title ?? '',
    summary: h.summary ?? null,
    url: h.url ?? null,
    publishedAt: h.publishedAt ?? null,
    feedId: h.feedId ?? '',
    feedTitle: h.feedTitle ?? 'Unknown feed',
  })

  // reader-v4 item 4: mark-unread from INSIDE a Recently Read sheet. A history
  // item is read by definition, so its toggle only ever un-reads. Deferred-
  // removal analog: advance to a successor first (so the pager stays anchored),
  // then drop the row from `history` (it has left Recently Read) and refetch the
  // unread list so it returns there. Closing when it was the last one.
  const markUnreadInHistorySheet = async (itemId: string) => {
    const list = historyRef.current
    const cur = list.findIndex((h) => h.id === itemId)
    // Gated on the outcome (AC 3), same reason as `markUnreadFromRecentlyRead`:
    // on a failed un-read this used to navigate away from the article AND drop
    // its history row, leaving the item in neither list while the toast said
    // nothing had changed. Staying put is the correct restore of prior state.
    const { ok } = await mark(itemId, 'unread')
    if (!ok) return
    const nextIdx = cur >= 0 && cur + 1 < list.length ? cur + 1 : cur - 1
    const successor = nextIdx >= 0 ? list[nextIdx] : null
    if (successor) {
      await openArticle(historyToItem(successor), { source: 'history', readAt: successor.readAt ?? new Date().toISOString() })
    } else {
      setOpenItem(null)
    }
    setHistory((prev) => prev.filter((h) => h.id !== itemId))
    fireLoadUnread()
  }

  // Sheet prev/next: the SAME logic ArrowLeft/ArrowRight run when the sheet is
  // open (AC 4) — move the selection to the adjacent visible item and load it
  // into the sheet. Exposed as real pill buttons in the sheet's top bar so the
  // keyboard-only nav has a clickable equivalent (the buttons and the arrows
  // share this one path). Inert at the ends; a no-op if the open item has
  // dropped out of the visible list (e.g. auto-marked in River).
  // reader-v4 item 4: a Recently Read sheet pages the `history` list instead —
  // no auto-mark (already read), no virtualizer (history is not virtualized).
  // `closeAtEnd` is passed ONLY by the touch pager. Swiping forward past the last
  // article closes back to the feed (Nick, 2026-07-27), but the arrow keys and
  // the prev/next pills must stay inert at the ends, because the Next pill is
  // visibly `disabled={atEnd}` — having ArrowRight silently close the sheet, and
  // in River mark the article read, while the greyed-out button an inch away did
  // nothing would be a worse surprise than the dead swipe this replaced.
  const navigateSheet = (dir: 1 | -1, { closeAtEnd = false }: { closeAtEnd?: boolean } = {}) => {
    if (!openItem) return
    if (sheetSourceRef.current === 'history') {
      const hist = historyRef.current
      const curH = hist.findIndex((h) => h.id === openItem.id)
      if (curH < 0) return
      const targetH = curH + dir
      // Forward past the LAST history item closes the sheet, the same contract
      // the unread branch below already honours (RVBD-13, AC 12). Until this
      // landed, the early return underneath ran first and the gesture that had
      // paged through the whole of Recently Read simply dead-ended.
      //
      // Bounded to `dir === 1` deliberately: backwards past the first stays a
      // no-op in BOTH sources, because the edge-swipe zone already means "back"
      // and widening this to the `targetH < 0` side would give one zone two
      // meanings. That exact widening survived every gate on the unread side
      // once already, which is why it now has an assertion of its own.
      //
      // No mark here, and that is an omission on purpose. The unread branch
      // marks on advance in River because leaving the last unread article is
      // still advancing past it; a history item is already read, so there is
      // nothing to mark and copying that side effect across would be wrong.
      if (closeAtEnd && dir === 1 && targetH >= hist.length) {
        setOpenItem(null)
        return
      }
      if (targetH < 0 || targetH >= hist.length) return
      const h = hist[targetH]
      void openArticle(historyToItem(h), { source: 'history', readAt: h.readAt ?? new Date().toISOString() })
      return
    }
    const items = visibleItems
    const cur = items.findIndex((i) => i.id === openItem.id)
    if (cur < 0) return
    const target = cur + dir
    // Past the last article, close back to the feed rather than absorbing the
    // gesture (Nick, 2026-07-27: swiping the last article should go back). A
    // silent no-op at the end reads as a broken swipe, and the only way out was
    // to find the close button. Backwards past the first still holds — there is
    // nothing behind it and closing there would fight the edge-swipe, which
    // already means "back" and would then have two meanings in one zone.
    if (closeAtEnd && dir === 1 && target >= items.length) {
      // River marks on advance (below), and leaving the list is still advancing
      // past this article, so it marks here too — otherwise the last item in a
      // river is the one article a full pass never marks read.
      if (defaultModeRef.current === 'river' && !stateById[openItem.id]?.readAt) {
        autoMarkRead(openItem.id)
      }
      setOpenItem(null)
      return
    }
    if (target < 0 || target >= items.length) return
    // River (AC 5/7): advancing to the NEXT article marks the one you're
    // leaving as read — the sheet analog of scrolling past it in the list.
    // Triage leaves it for an explicit mark. Uses the 'auto' source, so the
    // just-read item stays in the list (dimmed, no reflow under you) while its
    // count still decrements. Going back (prev) is a revisit, so it never marks.
    if (dir === 1 && defaultModeRef.current === 'river' && !stateById[openItem.id]?.readAt) {
      autoMarkRead(openItem.id)
    }
    const next = items[target]
    setSelectedId(next.id)
    virtualizerRef.current?.scrollToIndex(target, { align: 'auto' })
    void openArticle(next)
  }

  // Restore the list scroll offset across the sheet's open/close. Radix's modal
  // scroll-lock zeroes the inner list container on open; restoring the captured
  // offset keeps the reader stable behind the sheet and, above all, on close
  // (AC 26). Run twice — synchronously and on the next frame — to win against
  // Radix's async reset.
  useEffect(() => {
    const list = scrollRef.current
    if (!list) return
    const restore = () => {
      list.scrollTop = scrollTopAtOpenRef.current
      noteOwnScrollWrite(list.scrollTop)
    }
    restore()
    // ⚠ THE DEFERRED RETIREMENT PASS IS REQUESTED FROM INSIDE THIS CALLBACK,
    // NOT FROM A SECOND EFFECT, and that nesting is the whole guarantee.
    //
    // Clarification 2 (2026-08-26) pauses every retirement pass while the sheet
    // is open and lets exactly one run once it closes. That one has to land
    // AFTER the second `restore()` below: requested any earlier, the restore
    // overwrites the pass's scroll compensation and the anchor jumps, which is
    // the defect the pause exists to prevent arriving through another door.
    //
    // A separate `useEffect` calling `requestAnimationFrame` does NOT give
    // that. Both callbacks are queued for the SAME frame and run in declaration
    // order, so a later edit that reorders the effects silently reverses them
    // and nothing observable says so. A frame requested from inside a frame
    // callback is scheduled for the NEXT frame and cannot run before it.
    //
    // It runs on OPEN as well as on close, and harmlessly: the pass reads
    // `openItemRef` first and returns while an article is open.
    let handle = requestAnimationFrame(() => {
      restore()
      // The cancel bookkeeping travels with the nesting, so the cleanup below
      // cancels whichever of the two handles is still outstanding.
      handle = requestAnimationFrame(() => {
        handle = 0
        retirementPassRef.current()
      })
    })
    return () => {
      if (handle) cancelAnimationFrame(handle)
    }
  }, [openItem])

  // Flush deferred sheet removals on article change / close. An item marked
  // read or saved from inside the sheet is kept in the list while it's the open
  // article (so nav stays anchored and an un-mark restores it); once the sheet
  // moves to another article or closes, drop those items from the unread list.
  // The currently-open item is never dropped here.
  useEffect(() => {
    const openId = openItem?.id
    const pending = pendingSheetRemovalRef.current
    if (pending.size === 0) return
    const toRemove = [...pending].filter((id) => id !== openId)
    if (toRemove.length === 0) return
    const removeSet = new Set(toRemove)
    listGenRef.current += 1
    // Drained BEFORE the frame below, so a second run of this effect inside that
    // frame cannot queue the same ids twice.
    toRemove.forEach((id) => pending.delete(id))
    // Through a FRAME rather than straight out of this effect body:
    // `removeItems` calls `flushSync`, and React refuses to flush from inside a
    // lifecycle and warns. Both retirement triggers hand their pass over for the
    // same reason.
    //
    // The frame also puts this AFTER the close's own scroll restore, which is
    // what makes the two compose: the restore puts the offset back where it was
    // when the sheet opened, and the compensation then corrects it for the rows
    // that left while it was open.
    // ⚠ NOT CANCELLED ON CLEANUP, and that is the opposite of what the two
    // retirement triggers do. Theirs are IDEMPOTENT: a cancelled pass is simply
    // run again by the next trigger. This one is not. The ids were drained out
    // of `pending` a line ago, so cancelling the frame would strand those rows
    // in the list with nothing left to ask for their removal again. Two rapid
    // article changes are safe without the cancel: the drain is synchronous, so
    // the second run finds the set empty and returns before it queues anything.
    requestAnimationFrame(() => removeItems(removeSet))
  }, [openItem])

  // `folderKey` (the server's '' bucket surfaced client-side as
  // UNGROUPED_FOLDER, so it stays distinguishable from "no folder filter
  // active") is imported from `./reader/sidebarTree` now. It was a closure here
  // and the extracted sidebar builds the same key for every row it renders; two
  // copies of that rule is how a scope in the tree stops matching a scope in the
  // list.

  const visibleItems = useMemo(() => {
    if (selectedFeed) return items.filter((i) => i.feedId === selectedFeed)
    if (selectedFolder) {
      const folderFeedIds = new Set(
        folders.filter((f) => folderKey(f.folderId) === selectedFolder).flatMap((f) => f.feeds.map((x) => x.feedId)),
      )
      return items.filter((i) => folderFeedIds.has(i.feedId))
    }
    return items
  }, [items, selectedFeed, selectedFolder, folders])

  // v3 Phase 3 (AC 17): read-time for the open article, sheet-only. Computed
  // from the EXTRACTED body (openContent.html) once it lands — GridCard/list rows
  // have no body at list time, so no estimate exists there (AC 18). Markup is
  // stripped via the DOM (.textContent, robust vs. nested tags/entities), then
  // words tokenized with /\S+/g, at 225 wpm, rounded, 1-minute floor.
  const readTimeMin = useMemo<number | null>(() => {
    if (openContent.status !== 'ok' || !openContent.html || typeof DOMParser === 'undefined') return null
    // Parse into an INERT document (DOMParser), not a detached div: setting
    // innerHTML on a detached node still fetches <img>/<iframe>, double-loading
    // every article image just to count words. parseFromString loads nothing.
    const doc = new DOMParser().parseFromString(openContent.html, 'text/html')
    const words = (doc.body.textContent || '').match(/\S+/g)?.length ?? 0
    if (words === 0) return null
    return Math.max(1, Math.round(words / 225))
  }, [openContent])

  // Sidebar hides read FEEDS but keeps every FOLDER: a feed with 0 unread drops
  // out (unless it's the one you're currently in), while folders always stay so
  // your organizational structure — and its drop targets — never disappear,
  // even when fully read. The complete subscription list also lives in Manage
  // Feeds. (Decided 2026-07-20: sidebar = "what's unread" navigator; empty
  // folders stay, empty feeds don't.)
  // v3 Phase 2 (AC 9 + 12): the sidebar folder list and the folder-detail empty
  // state must both read ONE folder set. `folders` (the unread summary) omits
  // zero-feed / all-read folders, so merge in every owned folder from
  // `allFolders` not already present, as an empty row. Kept as a derived memo
  // (NOT merged into `folders` state) so loadUnread()'s setFolders never clobbers
  // the empty entries; both `visibleFolders` and `selectedFolderRow` derive from
  // THIS, so there is no divergent folder representation (the review-plan blocker).
  const mergedFolders = useMemo<FolderRow[]>(() => {
    const present = new Set(folders.map((f) => f.folderId).filter((id): id is string => id !== null))
    const extras: FolderRow[] = allFolders
      .filter((f) => !present.has(f.id))
      .map((f) => ({ folderId: f.id, folderName: f.name, feeds: [], folderUnread: 0 }))
    // reader-v4 fix: sort the COMBINED list by name, not just append the empty
    // extras after the content folders. Appending left the two groups sorted
    // only within themselves, so a rename never re-interleaved a folder into its
    // correct global position (folders "did not re-sort on rename").
    return extras.length
      ? [...folders, ...extras].sort((a, b) => byName(a.folderName || 'Unsorted', b.folderName || 'Unsorted'))
      : folders
  }, [folders, allFolders])

  const visibleFolders = useMemo(
    () => mergedFolders.map((f) => ({ ...f, feeds: f.feeds.filter((feed) => feed.unreadCount > 0 || selectedFeed === feed.feedId) })),
    [mergedFolders, selectedFeed],
  )

  // The selected real folder's full feed list (INCLUDING read feeds the sidebar
  // hides), for the folder-detail view an empty/all-read folder shows instead of
  // a dead-end "Nothing unread" (Nick, 2026-07-21). Null for All, a feed scope,
  // or the ungrouped bucket (which isn't a managed folder you add feeds "to").
  const selectedFolderRow = useMemo(
    () => (selectedFolder && selectedFolder !== UNGROUPED_FOLDER ? (mergedFolders.find((f) => folderKey(f.folderId) === selectedFolder) ?? null) : null),
    [mergedFolders, selectedFolder],
  )

  // The outbox holds only not-yet-synced saves, so its whole length is the
  // "waiting to sync" count the sidebar badge and the header report.
  // AC 15: the real unsynced rows plus the saves whose requests are still
  // outstanding. `Map#size`, so the arithmetic does not care what the entries
  // hold.
  const outboxPending = outbox.length + inFlightSaves.size

  const scrollRef = useRef<HTMLDivElement>(null)
  // The OUTBOX's scroll container. A second container, because the outbox is a
  // different list in a different view: not virtualized, no measurement cache,
  // and never rendered at the same time as the unread list. `removeOutboxSave`
  // is the one reader of it.
  const outboxScrollRef = useRef<HTMLDivElement>(null)
  // TRUE fixed heights, not just an estimate: no row wires up
  // `virtualizer.measureElement`, so react-virtual never re-measures — every
  // row's wrapper gets this exact `height` + `overflow: hidden` below,
  // rather than letting content determine natural height. Without that, a
  // row's real content (title + summary + button row) renders taller than
  // its virtual slot and visually overlaps the next row. This is also what
  // the Step 3 gate's scroll-position math depends on (Risks table:
  // "deterministic scroll-driver... with fixed viewport + fixed item
  // heights").
  // Density only varies row height on the list; grid uses its single entry
  // regardless of the current density (AC 27/AC 28).
  // Grid is a pure-CSS layout (below), NOT virtualized, so the list is the only
  // layout that uses the virtualizer, one item per row at its fixed height.
  const isGrid = layout === 'grid'
  const rowEstimate = ROW_HEIGHTS[layout][layout === 'list' ? density : 'comfortable']
  // The virtualizer itself lives in `ReaderVirtualList`, so a scroll frame renders
  // the list and not this page. What is left here is the handle to it, which is
  // null whenever the list is not on screen, and the offset that outlives it.
  const virtualizerRef = useRef<ReaderVirtualizer | null>(null)
  const listScopeKey = selectedFeed ? `feed:${selectedFeed}` : selectedFolder ? `folder:${selectedFolder}` : 'all'
  const savedListOffsetRef = useRef<SavedListOffset>({ scope: listScopeKey, offset: 0 })
  // Here and not in the list: a scope with no rows renders no list to clear it.
  useEffect(() => {
    savedListOffsetRef.current = { scope: listScopeKey, offset: 0 }
  }, [listScopeKey])
  const onVisibleRangeChange = useCallback(() => retirementPassRef.current(), [])

  // #128 round two. The witness answers one question and only one: was the
  // compositor holding the scroll when the pass wrote to it? It attaches nothing
  // and costs nothing unless the page was loaded with `?retirementTrace=1`.
  useEffect(() => {
    const list = scrollRef.current
    if (!list) return
    return installScrollWitness(list)
  }, [listScopeKey])

  // ─── #128's FIX: the touch pause ──────────────────────────────────────────
  //
  // Whether a finger is on the scroll container right now. `readerRetirement.ts`
  // owns the rule and the reasoning; what lives here is the listeners and the
  // one deferred pass, which is the half that has no oracle outside a browser.
  //
  // ⚠ THIS IS ITS OWN TRACKING AND IT DOES NOT REUSE `readScrollWitness()`,
  // which tracks a touch too and is right there. That function is INERT unless
  // the page was loaded with `?retirementTrace=1`: `installScrollWitness`
  // returns a no-op first thing when the instrument is off, so the witness reads
  // `null` for every reader who did not ask for a diagnostic. A fix that read it
  // would be a fix that only works while it is being observed.
  const touchGestureRef = useRef<TouchGesture>(NO_TOUCH_GESTURE)
  // The element the listeners are currently on, so the effect below can tell a
  // re-render from a container swap.
  const touchListenersRef = useRef<{ el: HTMLElement; detach: () => void } | null>(null)
  // The outstanding handle of the one deferred pass. Zero means none is owed,
  // which is also what makes the request idempotent.
  const touchDeferRef = useRef(0)

  // The desktop twin: whether a wheel, a trackpad or a scrollbar is moving the
  // list. `readerRetirement.ts` owns this rule too, and says why touch momentum
  // is not part of it.
  const scrollActivityRef = useRef<ScrollActivity>(NO_SCROLL_ACTIVITY)
  // The one pass owed once the list stops, or null when none is.
  const scrollDeferRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  /**
   * Tell the scroll pause that the reader itself is about to cause a `scroll`
   * event, so its own compensation does not read as somebody scrolling.
   */
  const noteOwnScrollWrite = (scrollTop: number) => {
    scrollActivityRef.current = applyScrollActivity(scrollActivityRef.current, { kind: 'own-write', scrollTop })
  }

  /**
   * Owe one pass for when the list stops moving.
   *
   * ONE TIMER, armed by the first refused pass and not touched by the ones after
   * it. If the list is still moving when it fires, the pass is refused again and
   * arms the next one, so nothing here runs per scroll event. It captures nothing,
   * for the reason `requestPassAfterTouch` gives.
   */
  const requestPassAfterScroll = (remainingMs: number) => {
    if (scrollDeferRef.current !== null) return
    scrollDeferRef.current = setTimeout(() => {
      scrollDeferRef.current = null
      retirementPassRef.current()
    }, Math.ceil(remainingMs))
  }

  /**
   * Ask for EXACTLY ONE retirement pass now that the finger has left the glass.
   *
   * ⚠ TWO NESTED FRAMES, not one, and not a call from the handler itself. The
   * scroll-restore effect keyed on `openItem` nests for a different reason and
   * says so at length; the reason here is the compositor. A `touchend` is the
   * moment the scrolling thread STARTS handing the scroll position back, not the
   * moment it has, and the trace for #128 recorded the losing write being
   * overwritten by a compositor update that was already in flight. Writing from
   * inside the touch handler puts the pass in the same task as the gesture's end,
   * which is the narrowest possible margin against the very race this pause
   * exists to avoid. Two frames is one frame for the last in-flight update to
   * land and one to write after it.
   *
   * (It is also why this cannot be a plain call: the pass runs `flushSync`, and
   * every other trigger hands it to a frame for that reason alone.)
   *
   * ONE PASS PER GESTURE, however many end events arrive. A non-zero handle means
   * one is already owed, and a second request would buy a second `flushSync` for
   * a decision that has not changed.
   *
   * Nothing is captured. The deferred pass is `retirementPassRef.current()`,
   * which re-reads `list.scrollTop`, re-scans the rows and re-decides at its own
   * instant, exactly as #125's coalescing timer does. A stale `viewportTop` is the
   * one way a compensation goes silently wrong.
   */
  const requestPassAfterTouch = () => {
    if (touchDeferRef.current) return
    touchDeferRef.current = requestAnimationFrame(() => {
      touchDeferRef.current = requestAnimationFrame(() => {
        touchDeferRef.current = 0
        retirementPassRef.current()
      })
    })
  }

  // ⚠ NO DEPENDENCY ARRAY, AND RECONCILED BY ELEMENT IDENTITY. Both halves are
  // deliberate and neither is the obvious spelling.
  //
  // The witness above re-attaches per scope only, and that is wrong for a fix. The
  // scroll container is CONDITIONALLY MOUNTED: the empty states, the folder
  // detail view, the outbox and the history all render in its place, so
  // `scrollRef.current` is null on plenty of mounts and holds a DETACHED node
  // after a view swap. Such an effect would silently never attach in the first
  // case and listen to a dead node in the second, and either way the pause is
  // off in exactly the session that then reports the defect again.
  //
  // Running on every commit and comparing the element is what makes that
  // self-correcting, at the cost of one reference comparison per render.
  // Returning a cleanup instead, and letting React detach and re-attach per
  // commit, would be listener churn for no gain, so the detach travels with the
  // reconciliation and unmount is handled by the `[]` effect below it.
  useEffect(() => {
    const list = scrollRef.current
    const attached = touchListenersRef.current
    if (attached?.el === list) return
    // A swap. Drop the old node's listeners and forget its gesture: a finger
    // that was down on a container which no longer exists can never lift, and
    // carrying that state over is precisely the stranded pause
    // `TOUCH_PAUSE_MAX_MS` exists to bound.
    attached?.detach()
    touchListenersRef.current = null
    touchGestureRef.current = NO_TOUCH_GESTURE
    scrollActivityRef.current = NO_SCROLL_ACTIVITY
    if (!list) return

    // ⚠ EVERY LISTENER IS PASSIVE, and this is load-bearing rather than tidy. A
    // non-passive touch listener on a scroller makes WebKit wait for the handler
    // before it scrolls, because the handler might call `preventDefault`. That
    // changes the exact compositor timing this fix is built on, so a fix
    // installed non-passively would be measuring a scroller it had altered.
    const opts = { passive: true } as const
    const onTouch = (event: TouchEvent) => {
      const before = touchGestureRef.current
      const after = applyTouchEvent(before, {
        touchesRemaining: event.touches.length,
        at: performance.now(),
      })
      touchGestureRef.current = after
      scrollActivityRef.current = applyScrollActivity(scrollActivityRef.current, { kind: 'touch' })
      // The lift, and only a real lift. A `touchend` that leaves another finger
      // on the glass is still a live gesture and requests nothing.
      if (touchGestureEnded(before, after)) requestPassAfterTouch()
    }
    // `touchcancel` is listened for on purpose and takes no branch of its own.
    // It is how WebKit ends a gesture it has handed elsewhere, it is the one end
    // event a reader can reach without lifting deliberately, and a pause that
    // ignored it would stay on until `TOUCH_PAUSE_MAX_MS` expired.
    const onWheel = () => {
      scrollActivityRef.current = applyScrollActivity(scrollActivityRef.current, { kind: 'wheel', at: performance.now() })
    }
    const onScroll = () => {
      scrollActivityRef.current = applyScrollActivity(scrollActivityRef.current, {
        kind: 'scroll',
        at: performance.now(),
        scrollTop: list.scrollTop,
      })
    }
    list.addEventListener('wheel', onWheel, opts)
    list.addEventListener('scroll', onScroll, opts)
    list.addEventListener('touchstart', onTouch, opts)
    list.addEventListener('touchend', onTouch, opts)
    list.addEventListener('touchcancel', onTouch, opts)
    touchListenersRef.current = {
      el: list,
      detach: () => {
        list.removeEventListener('wheel', onWheel)
        list.removeEventListener('scroll', onScroll)
        list.removeEventListener('touchstart', onTouch)
        list.removeEventListener('touchend', onTouch)
        list.removeEventListener('touchcancel', onTouch)
      },
    }
  })

  // The unmount half of the effect above, which reconciles but never cleans up
  // after itself because it has no way to tell a commit from a teardown.
  useEffect(
    () => () => {
      touchListenersRef.current?.detach()
      touchListenersRef.current = null
      if (touchDeferRef.current) cancelAnimationFrame(touchDeferRef.current)
      touchDeferRef.current = 0
      if (scrollDeferRef.current !== null) clearTimeout(scrollDeferRef.current)
      scrollDeferRef.current = null
    },
    [],
  )

  // River auto-mark: one IntersectionObserver, attached per rendered row via
  // ref callback (react-virtual recycles DOM nodes, but keying each row by
  // item.id keeps React's mount/unmount of the ref callback correct across
  // that recycling). "Scrolled fully past" = the item WAS intersecting, then
  // exits with its bottom edge above the scroll container's own top edge —
  // not merely not-intersecting (which also covers "never scrolled to").
  // The value is where the row's bottom edge was in the scrolled content. A row
  // now above the screen was scrolled past only if that place is above it too:
  // otherwise the page changed shape and moved it there (riverbed#53).
  const seenBottomRef = useRef(new Map<string, number>())
  const observerRef = useRef<IntersectionObserver | null>(null)
  const stateByIdRef = useRef(stateById)
  stateByIdRef.current = stateById
  // Same live-mirror trick, for the same reason: a save's `apply` may run long
  // after the render that started it — a Retry re-enters it minutes later — and
  // it must branch on which article is open RIGHT NOW, not on whichever one was
  // open when the failing save was first confirmed. Reading `openItem` from the
  // closure instead sent a retry down the wrong removal branch in BOTH
  // directions: a save confirmed from the sheet and retried from the list
  // deferred a removal that then never flushed, and one confirmed from the list
  // and retried with the sheet open ripped the row out from under it.
  const openItemRef = useRef(openItem)
  openItemRef.current = openItem
  // Live mirror of the unread list, same pattern. `mark`'s optimistic apply
  // needs the CURRENT rows to find the marked item's feed id and to snapshot
  // the list it is about to filter — reading either from the render closure is
  // how the old count bug worked.
  const itemsRef = useRef(items)
  itemsRef.current = items
  // Live mirror of the SCOPED list, which is the list the selection walks.
  // `onKey` navigates `visibleItems`, never `items`, so an advance computed over
  // `items` could land `selectedId` on a row the current feed/folder scope
  // filters out: the highlight would render nowhere and the next `j` would
  // restart from index 0, which is the exact bug AC 13 exists to remove.
  //
  // A ref rather than the render closure, and that is load-bearing here rather
  // than tidy. `finishExit` reaches the advance from `ReaderRow`'s
  // `transitionend` handler and from its fallback timer, both of which captured
  // a `finishExit` when the gesture committed. The optimistic mark re-renders
  // inside that window, so a captured `visibleItems` is one or more renders
  // behind by the time the slide ends.
  const visibleItemsRef = useRef(visibleItems)
  visibleItemsRef.current = visibleItems
  // Ids the advance has already stepped past since the last render, and the
  // reason the mirror above is not enough on its own.
  //
  // `visibleItemsRef` is assigned DURING RENDER, so two removals inside one task
  // both read the same pre-removal list. Swipe row A and row B, where B follows
  // A, and let both exit windows settle in one flush: B's `finishExit` runs
  // first against [A,B,C] and correctly picks C, then A's runs against that same
  // [A,B,C] and picks B, which the queued filter is about to remove. The
  // selection ends on a row nothing renders, which is the very state AC 13
  // exists to prevent.
  //
  // So the successor search skips anything already removed in this batch.
  // Cleared on every render, because a render means React has flushed and the
  // mirror above now reflects those removals for real.
  const pendingAdvanceRemovalsRef = useRef<Set<string>>(new Set())
  pendingAdvanceRemovalsRef.current.clear()
  // Live mirror of the VIEW, because `selectedId` is one piece of state serving
  // two different lists. `onKey` walks `history` when the view is Recently Read
  // and `visibleItems` otherwise, while `visibleItems` itself does not depend on
  // the view at all. Without this the advance cannot tell which list currently
  // owns the selection. See `advanceSelectionPastRemoved`.
  const viewRef = useRef(view)
  viewRef.current = view
  // ONE mutator per mount, never a module singleton. A shared registry outlives
  // the component: navigating away from the reader and back while a mark is in
  // flight, then repeating that mark, would coalesce the new call onto the old
  // mount's pending one — so the new call's `apply` never runs and its row
  // never paints.
  // Lazily, not `useRef(createMutator())` — that form CALLS the factory on every
  // render and throws all but the first result away, which on a virtualized list
  // means a closure and a Map per scroll frame.
  //
  // The per-mount trade, recorded rather than left implicit: this fixes a
  // remount coalescing onto the previous mount's pending call and never
  // painting, but it reintroduces the inverse — unmount and remount mid-flight
  // and one item briefly has two registries, so two concurrent marks on it are
  // possible, which is the read-modify-write AC 1 serializes against. Both are
  // wrong in some narrow window; this one is the smaller and the more likely to
  // be noticed.
  const mutatorRef = useRef<ReturnType<typeof createMutator> | null>(null)
  if (!mutatorRef.current) mutatorRef.current = createMutator()
  // Bumped by every writer of `items` EXCEPT `mark`'s own single-row removal.
  // `mark`'s rollback compares it across the mutation to answer one question
  // exactly: did something else take ownership of this list while my request
  // was in flight? Inferring that from the list's SHAPE was tried twice and
  // lost a row both times, in mirror-image sequences — two concurrent failed
  // marks produce the same shape as a refetch.
  const listGenRef = useRef(0)
  // reader-v4 item 4: live mirrors of the Recently Read list + the open sheet's
  // source, so navigateSheet (reached from the document keydown handler, whose
  // effect does not list `history`/`sheetSource` as deps) always pages the
  // current list. Same pattern as stateByIdRef / defaultModeRef.
  const historyRef = useRef(history)
  historyRef.current = history
  const sheetSourceRef = useRef(sheetSource)
  sheetSourceRef.current = sheetSource
  // Live mirror of the GLOBAL mode so the observer reads the current value at
  // fire time without being re-created when the switch flips (AC 5). Auto-mark
  // is now feed-independent: it keys on the user's mode, not the old per-item
  // dataset.itemMode.
  const defaultModeRef = useRef(defaultMode)
  defaultModeRef.current = defaultMode
  // Live mirror of the LAYOUT, for `removeItems` below. The list and the grid
  // measure the removal differently, and `removeItems` is reached from closures
  // that were captured renders ago: `finishExit` runs off `ReaderRow`'s
  // `transitionend` handler, which captured it when the gesture committed. A
  // stale read here picks the wrong measurement and compensates by a number from
  // a layout that is no longer on screen.
  const isGridRef = useRef(isGrid)
  isGridRef.current = isGrid

  /**
   * AC 13 and AC 14's one rule: the selection follows the row that just LEFT the
   * list.
   *
   * Keyed on REMOVAL, never on marking, and that distinction is the whole
   * design. Three marks leave the row in place, and all three must move nothing:
   * `mark`'s sheet branch defers its removal through `pendingSheetRemovalRef`
   * (AC 15), River's `'auto'` mark removes nothing at all (AC 16), and the
   * leftward swipe on a READ row commits `'unread'`, which also removes nothing.
   * An implementation keyed on "a mark happened" gets all three wrong, and gets
   * them wrong silently, because each of the three looks correct until its own
   * path is exercised.
   *
   * So there are exactly two callers, because a MARK removes a row in exactly
   * two places: the final `else` of `mark`'s `apply` (keyboard `m` and the
   * `mark-read` button, which filter on that same tick) and `finishExit`'s
   * `decision === 'remove'` branch (the committed swipe, which filters a round
   * trip later, once the slide has finished AND the mutation has settled ok).
   * Two places, two ticks, two functions, one rule.
   *
   * ⚠ THAT COUNTS THE MARK PATHS ONLY, AND IT IS NOT A COUNT OF EVERY WRITER OF
   * `items`. Other code removes rows and deliberately does NOT advance, so do
   * not read the pair above as proof that a third remover cannot exist. Grep
   * for `setItems` before concluding anything of the sort. The known ones:
   *
   *  - `doSave`'s `apply` filters the saved row out on the same tick this one
   *    does. RVBD-76 scopes the advance to marks, so a save moves nothing. That
   *    is a scope decision, not an oversight.
   *  - the `pendingSheetRemovalRef` drain effect flushes sheet-deferred rows
   *    when the sheet changes article or closes. AC 15 is precisely that those
   *    never move the selection, so the drain must not advance either.
   *  - `markAllInScope` replaces the list wholesale rather than removing one
   *    row, so there is no single successor to advance to.
   *  - `loadUnread`'s `setItems(fresh)` replaces the list wholesale on EVERY
   *    poll, and drops any row the server no longer reports. By volume it is the
   *    most frequent remover of the lot. Same reasoning as `markAllInScope`:
   *    a wholesale replace has no single successor, so it advances nothing.
   *
   * The removed row is NOT always the selected row. `onKey`'s `m` branch acts on
   * the selection by construction, but a button click and a swipe never select
   * first, so marking a row far from the keyboard cursor relocates the cursor to
   * follow that row. That is what the spec asks for, and there is deliberately
   * no "advance only if the marked row was selected" guard: adding one would
   * make AC 14's two paths behave differently from AC 13's.
   */
  const advanceSelectionPastRemoved = (removedId: string) => {
    // RECENTLY READ OWNS THE SELECTION WHILE IT IS ON SCREEN, and this list does
    // not. `onKey` walks `history` in that view, so writing a `visibleItems` id
    // into `selectedId` here would blank the Recently Read highlight and send
    // the next `j` back to history index 0.
    //
    // The window is real rather than theoretical: `decideExit` answers `'wait'`
    // until the mark settles, so a swipe on a phone followed by opening Recently
    // Read leaves `finishExit` to fire with the history list rendered. Doing
    // nothing here is exactly what this code did before the advance existed.
    if (viewRef.current === 'history') return
    // Read BEFORE the row is gone, which is what makes a successor findable at
    // all. Both callers QUEUE their `setItems` filter, and this mirror holds the
    // last RENDERED list, so the removed row is still present here whether the
    // call sits above or below that filter. The ordering is therefore explicit
    // rather than lucky: reading after React had flushed would leave nothing to
    // compute a successor from, and the advance would no-op in silence.
    const list = visibleItemsRef.current
    // Recorded before the search, so a second removal landing in this same batch
    // knows to step over this row. See `pendingAdvanceRemovalsRef`.
    const goneThisBatch = pendingAdvanceRemovalsRef.current
    goneThisBatch.add(removedId)
    // The arithmetic lives in `readerSelectionAdvance.ts`, free of React and the
    // DOM, for the reason `swipeExit.ts` gives for its own extraction: it has an
    // oracle there. Two review rounds found branches of this rule deletable with
    // every browser assertion still green, because a gate reaches the last-row,
    // empty-list and same-batch cases only by going out of its way. Unit tests
    // reach all three for nothing.
    const decision = decideSelectionAdvance(list, removedId, goneThisBatch)
    // `keep` means the removed row was not in the scoped list at all: another
    // writer already dropped it, or it belongs to a feed this scope filters out.
    // Nothing left from under the selection, so nothing moves. `selectedId` is
    // not consulted anywhere in here, so a selection already dangling on some
    // other stale id is left for `onKey` to resolve the way it always has
    // (`cur < 0` restarts at 0).
    if (decision.kind === 'keep') return
    setSelectedId(decision.kind === 'select' ? decision.id : null)
    // No scroll, deliberately. `onKey`'s own `selectAt` scrolls because `j`/`k`
    // can walk clean out of the virtualizer's window; here the successor slides
    // into the space the removed row just vacated, so it is already on screen.
  }

  /**
   * AC 13's rule, reached from a retirement rather than from a mark. Shared by
   * both layouts' passes, so the reasoning below lives in one place.
   *
   * ⚠ GUARDED ON THE SELECTED ROW, unlike `advanceSelectionPastRemoved`, which
   * deliberately follows whichever row left. That contract is right for a mark
   * the reader made: the cursor follows the row they acted on, wherever it was.
   * A retirement is not an action, and following it would drag the cursor
   * BACKWARDS onto rows the reader scrolled past minutes ago, which is the
   * opposite of what AC 13 asks for.
   *
   * Computed over `visibleItemsRef`, the SCOPED list, because that is the list
   * `onKey` navigates. A successor computed over `items` can land the selection
   * on a row the current feed or folder scope filters out, and the highlight
   * would then render nowhere.
   *
   * The whole retiring set travels as the batch, so the successor is the next
   * row that is actually staying. `decideSelectionAdvance` starts either side of
   * the removed row's index and never tests it, so the removed id's own
   * membership makes no difference.
   *
   * @returns `null` when the selection does not move, so the caller writes no
   *          state at all rather than re-setting the id it already holds.
   */
  const retirementSelectionHandoff = (
    rows: readonly { id: string }[],
    retiringSet: ReadonlySet<string>,
  ): { id: string | null } | null => {
    if (!selectedId || !retiringSet.has(selectedId)) return null
    const decision = decideSelectionAdvance(rows, selectedId, retiringSet)
    if (decision.kind === 'select') return { id: decision.id }
    if (decision.kind === 'clear') return { id: null }
    return null
  }

  /**
   * THE LIST'S MEASUREMENT of a removal, taken BEFORE it happens.
   *
   * Reads the virtualizer's `measurementsCache` and performs NO DOM READ at all:
   * `ROW_HEIGHTS` is exact and no row wires up `measureElement`, so those offsets
   * ARE the layout.
   *
   * The scan stops at the first row `readerRemoval.ts` refuses, because rows are
   * contiguous and ordered and everything after it is lower still. Its cost is
   * therefore the number of rows already scrolled past, not the length of the
   * list, which is the same bound the grid's scan has.
   *
   * @returns the boxes of the removed rows that sit fully above the viewport
   *          top, in list order. A removed row that is on screen is simply
   *          absent, which is how the rule reaches the caller.
   */
  const captureListBoxes = (viewportTop: number, isRemoved: (id: string) => boolean): RemovedBox[] => {
    const rows = visibleItemsRef.current
    const measurements = virtualizerRef.current?.measurementsCache ?? []
    const boxes: RemovedBox[] = []
    for (let i = 0; i < rows.length; i += 1) {
      const measurement = measurements[i]
      // A removal that arrived before the virtualizer measured this list has
      // nothing to compute from, so it compensates nothing rather than guessing.
      if (!measurement) break
      const box: RemovedBox = { id: rows[i].id, top: measurement.start, bottom: measurement.end }
      if (!isFullyAboveViewport(box, viewportTop)) break
      if (isRemoved(box.id)) boxes.push(box)
    }
    return boxes
  }

  /**
   * THE GRID'S MEASUREMENT of a removal, captured BEFORE it happens.
   *
   * The grid cannot sum heights, and that is the whole reason this exists
   * separately: cards in one grid row share a vertical span, so a sum
   * over-compensates by the column count, and the gaps between removed rows
   * collapse on top of that. What the grid CAN answer exactly is how far its
   * anchor card moved, which is the shift by definition.
   *
   * THE ANCHOR is the first rendered card that is not fully above the visible
   * top AND is not itself leaving. The second clause matters only for a removal
   * the user asked for: the retirement pass never removes anything at or below
   * the viewport top, so its anchor is the card its scan stops on, exactly as
   * before. A removal set with no surviving anchor measures nothing and
   * compensates nothing, which is the right answer, because it is an on-screen
   * removal.
   *
   * WHAT THE SCAN COSTS, since the grid is not virtualized and this is the one
   * place it reads layout: the cards already scrolled past, plus the anchor.
   * Nothing here runs per card per frame.
   *
   * @returns `null` when the grid is not laid out yet, and otherwise the cards
   *          fully above the viewport top IN ORDER, the rendered column count,
   *          and the post-removal measurement. `above` is every card above the
   *          top rather than only the removed ones, because the retirement pass
   *          needs exactly that array to compute its contiguous prefix over.
   */
  const captureGridRemoval = (
    list: HTMLElement,
    viewportTop: number,
    isRemoved: (id: string) => boolean,
  ): { above: RemovedBox[]; columns: number; measureShift: () => number | null } | null => {
    const container = list.querySelector<HTMLElement>('[data-testid="grid"]')
    if (!container) return null
    // ONE column read per capture, out of the layout the browser actually
    // computed rather than out of `GRID_TEMPLATE`: `auto-fill` resolves against
    // the container's real width, so the template string cannot answer how many
    // columns are on screen. `none` means the element is not laid out yet, and a
    // capture that arrived that early has nothing to compute from.
    const template = getComputedStyle(container).gridTemplateColumns
    if (!template || template === 'none') return null
    const columns = template.trim().split(/\s+/).length

    const cardById = new Map<string, HTMLElement>()
    container.querySelectorAll<HTMLElement>('[data-item-id]').forEach((el) => {
      const id = el.dataset.itemId
      if (id) cardById.set(id, el)
    })
    const rows = visibleItemsRef.current
    const above: RemovedBox[] = []
    let anchorId: string | null = null
    // The anchor's distance BELOW the visible top, which is the quantity the
    // compensation holds still. Measured in the list's own frame, so it is
    // independent of where the page has scrolled.
    let anchorOffset = 0
    for (let i = 0; i < rows.length; i += 1) {
      const el = cardById.get(rows[i].id)
      // A card React has not rendered yet leaves the capture nothing to measure.
      if (!el) break
      const box: RemovedBox = { id: rows[i].id, ...contentBox(el, list, viewportTop) }
      if (isFullyAboveViewport(box, viewportTop)) {
        above.push(box)
        continue
      }
      // Past the viewport top now, so nothing further can join `above`. Keep
      // walking only until a survivor turns up to anchor on.
      if (isRemoved(box.id)) continue
      anchorId = box.id
      anchorOffset = box.top - viewportTop
      break
    }

    return {
      above,
      columns,
      // Taken after the flush and before the frame paints. The anchor is
      // re-queried rather than reused: React keys cards by item id and keeps the
      // node, but a detached node measures as zeros.
      measureShift: () => {
        if (!anchorId) return null
        const anchorEl = list.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(anchorId)}"]`)
        if (!anchorEl) return null
        // Against `list.scrollTop`, not `viewportTop`: the removal has already
        // committed and the container may have clamped its own offset.
        const anchorNow = contentBox(anchorEl, list, list.scrollTop).top
        // The anchor's content top BEFORE the removal was `viewportTop +
        // anchorOffset`, so this difference is how far it rose.
        return viewportTop + anchorOffset - anchorNow
      },
    }
  }

  /**
   * What `removeWithCompensation` needs from the unread list, in either layout.
   * The grid's shift is measured rather than known, so it never reaches
   * `beforeFlush`.
   */
  const unreadListHooks = {
    beforeFlush: (target: number) => {
      if (virtualizerRef.current) virtualizerRef.current.scrollOffset = target
    },
    afterWrite: noteOwnScrollWrite,
  }

  /**
   * TAKES ITEMS OUT of the reader's rendered list, for every route that has no
   * measurement of its own. Compensation is a property of REMOVING AN ITEM here
   * rather than something each route remembers to do.
   *
   * `readerRemoval.ts` owns the rule, `removeWithCompensation` owns the flush and
   * the same-frame write, and the two captures above own the measurement. What is
   * left here is picking the measurement the current layout can answer.
   *
   * ⚠ IT IS NOT THE ONLY DOOR, and saying so would be untrue. The two
   * retirement passes call `removeWithCompensation` directly, because each has
   * already taken the capture this function would take again: the list pass out
   * of the measurement cache it made its decision against, and the grid pass
   * BEFORE the flush, which is the only moment its anchor's starting position
   * exists. What they share with this function is the rule and the write, which
   * is the part #82 is about. `removeOutboxSave` is a third door for the same
   * reason, on a list that has no virtualizer at all.
   *
   * ⚠ CALL THIS FROM AN EVENT HANDLER OR A FRAME CALLBACK, NEVER STRAIGHT OUT OF
   * AN EFFECT BODY. It calls `flushSync`, and React refuses to flush from inside
   * a lifecycle and warns. The two retirement triggers and the deferred sheet
   * sweep all hand it to a `requestAnimationFrame` for this reason.
   *
   * @param ids the items to remove. Removing nothing is a valid call and still
   *            costs a render, so callers guard.
   */
  const removeItems = (ids: Iterable<string>) => {
    // Copied rather than aliased. A caller's own Set would otherwise be read
    // later, inside a state updater, by which time the caller may have changed
    // it.
    const removeSet = new Set(ids)
    const apply = () => setItems((prev) => prev.filter((i) => !removeSet.has(i.id)))
    const list = scrollRef.current
    // Nothing can be fully above the top of an unscrolled list, and a list with
    // no scroll container has no position to hold, so both are ordinary state
    // writes. This is also the branch every removal outside the unread view
    // takes.
    if (!list || list.scrollTop <= 0) {
      apply()
      return
    }
    const viewportTop = list.scrollTop
    if (isGridRef.current) {
      const capture = captureGridRemoval(list, viewportTop, (id) => removeSet.has(id))
      if (!capture) {
        apply()
        return
      }
      removeWithCompensation(list, viewportTop, apply, { measure: capture.measureShift }, unreadListHooks, {
        source: 'grid-remove',
        removed: [],
      })
      return
    }
    const boxes = captureListBoxes(viewportTop, (id) => removeSet.has(id))
    removeWithCompensation(
      list,
      viewportTop,
      apply,
      { known: removedHeightAbove(boxes, viewportTop) },
      unreadListHooks,
      // Traced alongside the retirement pass, and not only because it is cheap.
      // #128 is a retirement defect as reported, but a manual mark reaches the
      // SAME arithmetic through the same one remover, and it produces a trace
      // entry immediately instead of after a 30 second dwell. If this path
      // undershoots too, the defect is in the arithmetic or in the write, and not
      // in anything the retirement pass does on its own.
      { source: 'list-remove', removed: boxes },
    )
  }

  /**
   * THE OUTBOX'S removal, which is #82's sixth route and the one that is not a
   * removal from the unread list at all.
   *
   * ⚠ IT IS A DIFFERENT LIST IN A DIFFERENT CONTAINER, and the ticket's count
   * of eight sites passes over that. The outbox is its own view: not
   * virtualized, so there is no measurement cache to sum a height out of, and
   * `removeItems` above cannot serve it. What it shares is the DEFECT and
   * therefore the RULE. Remove a save that sits above the visible top and the
   * save the reader is looking at moves, exactly as a row does.
   *
   * The rows do not overlap, so the height sum is the right measurement here and
   * the anchor dance the grid needs is not. One DOM read, for the one box.
   */
  const removeOutboxSave = (saveId: string) => {
    const apply = () => setOutbox((prev) => prev.filter((o) => o.id !== saveId))
    const list = outboxScrollRef.current
    // Nothing can be fully above the top of an unscrolled outbox.
    if (!list || list.scrollTop <= 0) {
      apply()
      return
    }
    const viewportTop = list.scrollTop
    const el = list.querySelector<HTMLElement>(`[data-save-id="${CSS.escape(saveId)}"]`)
    // A save React has not rendered leaves nothing to measure, and compensating
    // by a guess is worse than not compensating.
    if (!el) {
      apply()
      return
    }
    const box: RemovedBox = { id: saveId, ...contentBox(el, list, viewportTop) }
    removeWithCompensation(
      list,
      viewportTop,
      apply,
      { known: removedHeightAbove([box], viewportTop) },
      // Not virtualized, and no retirement pass runs over it.
      {},
      { source: 'save-remove', removed: [box] },
    )
  }

  /**
   * AC 28's call site, and the only place the grid's geometry is read.
   * `decideGridRetirement` owns the contiguous-prefix arithmetic; this owns the
   * column count, the anchor measurement and the compensation, which are the
   * halves that have no oracle outside a browser.
   *
   * WHY THE GRID CANNOT REUSE AC 20's COMPENSATION. Grid is a pure-CSS
   * responsive grid: no virtualizer, no `ROW_HEIGHTS`, cards sized to their own
   * content and stretched to the tallest card in their visual row. There is no
   * exact height to subtract, so the compensation is MEASURED (by the change in
   * the ANCHOR card's document offset) and measured ONCE per pass, never per
   * card per frame.
   *
   * THE ANCHOR IS THE CARD THE SCAN STOPS ON, which costs no extra measurement:
   * the scan walks cards in order and breaks at the first one that is not fully
   * above the visible top, and that card is by definition the first card at or
   * below the viewport top. It is also, by the same definition, a SURVIVOR: the
   * position clause only ever retires cards whose bottom edge is at or above the
   * visible top.
   *
   * WHAT THE MEASUREMENT COSTS, since the grid is not virtualized and this is the
   * one place it reads layout. The scan measures the cards already scrolled past
   * plus the anchor, and stops there, so its cost is the reading done in this
   * scope rather than the length of the list, which is the same bound the list
   * pass's loop has. Two further reads follow a retirement: the anchor's box and the
   * container's, once each. Nothing here runs per card per frame.
   *
   * WHY THE CANDIDATE LIST MAY STOP AT THE VIEWPORT even though
   * `decideGridRetirement` documents a full, unfiltered list. Every card the scan
   * drops is ineligible on the POSITION clause, and every one of them sits after
   * the ones kept, so the longest eligible prefix of the scanned array is the
   * longest eligible prefix of the whole array. Nothing is dropped from the FRONT
   * or from the MIDDLE, which is the thing that would break the prefix rule. The
   * list pass's loop breaks on the same clause for the same reason.
   */
  const runGridRetirementPass = (list: HTMLDivElement, viewportTop: number) => {
    // NOTHING IS REMOVED YET, so no card in the capture is leaving and the
    // predicate is constant. The position clause never retires a card at or
    // below the visible top, so this pass's anchor is the card its scan stops
    // on, exactly as it was before the capture was shared with `removeItems`.
    const capture = captureGridRemoval(list, viewportTop, () => false)
    if (!capture) return

    const rows = visibleItemsRef.current
    const states = stateByIdRef.current
    const stamps = autoReadSettledAtRef.current
    // ONE clock read for the whole pass, so every card is judged against the same
    // instant and a long pass cannot retire its first card on a different `now`
    // from its last.
    const now = Date.now()

    // `capture.above` is the cards fully above the visible top IN ORDER, which is
    // exactly the array `decideGridRetirement` takes its contiguous prefix over.
    const candidates: RetirementCandidate[] = capture.above.map((box) => ({
      id: box.id,
      readAt: states[box.id]?.readAt ?? null,
      settledAt: stamps.get(box.id) ?? null,
      bottom: box.bottom,
    }))
    if (candidates.length === 0) return

    const retiring = decideGridRetirement(candidates, capture.columns, {
      viewportTop,
      now,
      dwellMs: READ_RETIRE_DWELL_MS,
    })
    if (retiring.length === 0) return

    const retiringSet = new Set(retiring)
    const nextSelected = retirementSelectionHandoff(rows, retiringSet)
    // The stamps die with the cards they clocked, exactly as in the list pass.
    for (const id of retiring) stamps.delete(id)

    // ⚠ NO `listGenRef.current += 1` HERE EITHER, for the reason the list pass
    // gives at length in `runRetirementPass`, restated so a reader arriving at
    // the grid pass alone is not sent 150 lines away for it. This pass is
    // PERIODIC and nobody asked for it, so a bump would refuse the retirement
    // stamp of every auto mark unlucky enough to be in flight when some
    // unrelated card's dwell expired, on a timer, for as long as the reader is
    // open. Nothing needs it: the pass cannot race a live mutation, because
    // `isRetirable` in `readerRetirement.ts` refuses any candidate whose
    // `settledAt` is null, and `restoreRemovedRow` splices a rolled-back row
    // into the CURRENT list with the list's own comparator, so cards this pass
    // removed meanwhile do not disturb it.
    //
    // ⚠ ONE `setItems` AND ONE `scrollTop` WRITE PER PASS here too, and for the
    // same reason: left to React's ordinary scheduling the removal commits
    // alone, the surviving cards jump up by the removed rows' height, and the
    // compensation lands a paint later as a visible lurch. Both belong to
    // `removeWithCompensation`, which is the one remover.
    //
    // The capture is REUSED rather than re-taken: it was measured before the
    // flush, which is the only moment the anchor's starting position exists.
    removeWithCompensation(
      list,
      viewportTop,
      () => {
        if (nextSelected) setSelectedId(nextSelected.id)
        setItems((prev) => prev.filter((i) => !retiringSet.has(i.id)))
      },
      { measure: capture.measureShift },
      unreadListHooks,
      // The grid's shift is MEASURED post-flush rather than summed from the
      // virtualizer, so `removedHeights` is empty here by construction and the
      // interesting fields are `moved`, `target` and the next-frame reading.
      { source: 'grid-retirement', removed: [] },
    )
  }

  /**
   * AC 20's call site. `readerRetirement.ts` owns the DECISION about which rows
   * retire, `readerRemoval.ts` owns the rule about which removals compensate the
   * scroll position, and `removeWithCompensation` owns the flush and the
   * same-frame write. What is left here is the virtualizer's offsets, the sheet
   * pause and the selection handoff.
   *
   * ONE PASS, THREE TRIGGERS, NO PER-ROW TIMERS, and that is the contract rather
   * than an optimisation. The pass runs when the virtualizer's visible range
   * changes, on one coarse shared interval which is what catches a dwell expiring
   * while the list sits still, and once when the article sheet closes. A timer
   * per read row would be thousands of timers in a reading session.
   *
   * (It said TWO for as long as the sheet's close trigger has existed, and #125
   * was filed against the count. The third trigger is the inner
   * `requestAnimationFrame` of the scroll-restore effect keyed on `openItem`.)
   *
   * ONE COMMIT PER BURST is #125's addition, and it is a separate claim from the
   * trigger count. However often the pass fires, rows whose dwells expire within
   * `RETIREMENT_COALESCE_MS` of each other are answered by ONE `flushSync` and
   * ONE `scrollTop` write. De-duplicating triggers alone could not deliver that:
   * the expiries themselves are staggered, by the same scrolling that marked the
   * rows a dwell earlier.
   *
   * IN THE LIST it scans only the rows ABOVE the viewport, and reads their
   * positions from `virtualizer.measurementsCache` rather than from the DOM.
   * `ROW_HEIGHTS` is exact and no row wires up `measureElement`, so those offsets
   * ARE the layout and the list pass performs no DOM read at all. The grid has no
   * such cache and measures; `runGridRetirementPass` states what that costs and
   * bounds it the same way. The scan stops at the first row
   * whose bottom edge is not fully above the visible top: rows are contiguous
   * and ordered, so everything after it is lower still. Its cost is therefore
   * the number of rows already scrolled past, not the length of the list.
   *
   * ⚠ ONE `setItems` AND ONE `scrollTop` WRITE PER PASS, however many rows
   * retire, and they are applied TOGETHER. That guarantee is
   * `removeWithCompensation`'s now, and its header says why. It is also why both
   * triggers below hand the pass to a `requestAnimationFrame` instead of calling
   * it straight out of the effect body: the helper calls `flushSync`, and React
   * refuses to flush from inside a lifecycle, and warns.
   *
   * Grid takes the same three triggers, the same three guards and the same one
   * clock, and then hands off to `runGridRetirementPass` above. It does NOT take
   * #125's coalescing window: that bail sits inside the list branch, below the
   * grid hand-off, deliberately. The grid's compensation is MEASURED rather than
   * computed, against an anchor captured before the flush, and it carries a
   * stated 2px tolerance whose behaviour under a larger per-commit removal nobody
   * has measured. The window is a list change until someone probes the grid.
   * it retires under
   * AC 28's own contiguous-prefix rule and its own MEASURED compensation,
   * neither of which the virtualizer's offsets can answer.
   */
  const runRetirementPass = () => {
    // Clarification 2 (2026-08-26): no pass runs at all while the article sheet
    // is open. `navigateSheet` finds the open article by id in `visibleItems`,
    // so retiring its row makes prev and next both silent no-ops, and rows
    // leaving behind the sheet stale the offset the close restores. Read from
    // the LIVE mirror, never the closure: the pass is reached from a frame
    // callback and from an interval, both of which outlive the render that
    // scheduled them.
    if (openItemRef.current) return
    // #128 (2026-09-13): no pass runs while a finger is on the scroll container
    // either, and this guard is the same SHAPE as the sheet's for the same
    // reason. On iOS the scrolling thread owns the scroll position for the
    // duration of a touch gesture, so the pass's compensating `scrollTop` write
    // is applied, reads back correct, and is then overwritten by the next
    // compositor update. That is the jump #128 reports, measured on the device;
    // `readerRetirement.ts` carries the whole evidence and the mechanism.
    //
    // ⚠ IT SITS ABOVE THE GRID BRANCH, so BOTH passes take it. The grid is the
    // same scroller, the same compositor and the same `removeWithCompensation`,
    // and the only reason no grid trace shows the defect is that #128 was
    // reported from the list. A pause the grid did not take would be a defect
    // nobody has looked for yet rather than a defect that does not exist.
    //
    // ⚠ IT IS A SUPPRESSION AND NOT A DROP, which is the property that makes it
    // safe HERE and unsafe anywhere else. This pass is periodic and re-decides
    // from nothing, so a skipped pass costs at most one tick, and the touch
    // handler asks for one the moment the finger lifts besides. `removeItems`
    // and `removeOutboxSave` are user-initiated one-shots with no next pass, so
    // a pause there would strand a row in the list for the rest of the session.
    // The swipe exit is exactly such a caller: it commits its removal through
    // `finishExit` -> `removeItems`, sometimes with the finger still down on a
    // fast second gesture, and nothing would ever come back for it.
    if (isTouchPauseActive(touchGestureRef.current, performance.now())) return
    // River only. Triage never auto-marks, so it has no `'auto'`-source mark to
    // retire, and a manual read removes its row immediately in both modes
    // (AC 22).
    if (defaultModeRef.current !== 'river') return
    const list = scrollRef.current
    if (!list) return
    const viewportTop = list.scrollTop
    // Nothing can be fully above the top of an unscrolled list, so the pass
    // costs one property read while the reader sits at the head of the river.
    // True of the grid too, which is why the guard sits above the branch.
    if (viewportTop <= 0) return
    // No pass runs while a wheel or a trackpad is moving the list, either. Above
    // the grid branch so both passes take it, and below the two cheap refusals so
    // a list with nothing to retire arms no timer. `readerRetirement.ts` carries
    // the reasoning.
    const scrollPauseMs = scrollPauseRemainingMs(scrollActivityRef.current, performance.now())
    if (scrollPauseMs > 0) {
      requestPassAfterScroll(scrollPauseMs)
      return
    }
    if (isGrid) {
      runGridRetirementPass(list, viewportTop)
      return
    }

    const rows = visibleItemsRef.current
    const measurements = virtualizerRef.current?.measurementsCache ?? []
    const states = stateByIdRef.current
    const stamps = autoReadSettledAtRef.current
    // ONE clock read for the whole pass, so every row is judged against the
    // same instant and a long pass cannot retire its first row on a different
    // `now` from its last.
    const now = Date.now()

    const candidates: RetirementCandidate[] = []
    const boxById = new Map<string, RemovedBox>()
    for (let i = 0; i < rows.length; i += 1) {
      const measurement = measurements[i]
      // A pass that arrived before the virtualizer measured this list has
      // nothing to compute from. The next trigger will find it measured.
      if (!measurement) break
      const box: RemovedBox = { id: rows[i].id, top: measurement.start, bottom: measurement.end }
      // THE RULE, asked of the module that owns it. The scan stops at the first
      // row it refuses: rows are contiguous and ordered, so everything after it
      // is lower still. Its cost is therefore the number of rows already
      // scrolled past, not the length of the list.
      if (!isFullyAboveViewport(box, viewportTop)) break
      const row = rows[i]
      boxById.set(row.id, box)
      candidates.push({
        id: row.id,
        readAt: states[row.id]?.readAt ?? null,
        settledAt: stamps.get(row.id) ?? null,
        bottom: measurement.end,
      })
    }
    if (candidates.length === 0) return

    const view = { viewportTop, now, dwellMs: READ_RETIRE_DWELL_MS }
    const retiring = decideListRetirement(candidates, view)
    if (retiring.length === 0) {
      // Nothing due. A burst that was being held has been answered or has gone
      // away, so the bound starts fresh next time.
      retirementDeferStartedAtRef.current = null
      return
    }

    // #125. Rows ARE due. Before committing, look ahead: if another row becomes
    // due inside the coalescing window, hold this batch and answer the whole
    // burst in one commit.
    //
    // ⚠ THIS BAIL SITS ABOVE EVERY MUTATION IN THIS FUNCTION, AND THE ORDER IS
    // LOAD-BEARING. `stamps.delete` below is one of only three delete sites
    // bounding the settled-stamp map, and a bail taken AFTER it would delete the
    // clock of a row it then declined to remove. That row would never retire
    // again, for the rest of the session, with nothing on screen to explain it.
    // Nothing above this point writes anything: the scan reads the virtualizer's
    // measurement cache and the decision is pure.
    //
    // Correctness of the deferral rests on capturing NOTHING. The deferred pass
    // is `retirementPassRef.current()`, which re-reads `list.scrollTop`, re-scans
    // the rows and re-runs the decision at ITS OWN instant. A stale `viewportTop`
    // is the one way a compensation goes silently wrong, and no value from this
    // pass survives the timer.
    //
    // The sheet needs no extra guard here either: the deferred pass re-enters at
    // the top of this function, where `openItemRef.current` is the first thing
    // read, so a deferral that fires while the article sheet is open is a no-op
    // and the sheet's own close trigger re-requests.
    const nextDue = nextRetirementDueAt(candidates, view)
    if (nextDue !== null) {
      const burstStartedAt = retirementDeferStartedAtRef.current ?? now
      const withinWindow = nextDue - now <= RETIREMENT_COALESCE_MS
      const withinBound = now - burstStartedAt < RETIREMENT_COALESCE_MAX_MS
      if (withinWindow && withinBound) {
        retirementDeferStartedAtRef.current = burstStartedAt
        if (retirementDeferRef.current === null) {
          retirementDeferRef.current = setTimeout(
            () => {
              retirementDeferRef.current = null
              retirementPassRef.current()
            },
            // One frame past the due instant, so the pass that runs is certainly
            // on the far side of it rather than one millisecond short and
            // deferring again.
            Math.max(0, nextDue - now) + 16,
          )
        }
        return
      }
    }
    // Committing now. The burst is over, so the bound resets.
    retirementDeferStartedAtRef.current = null

    const retiringSet = new Set(retiring)
    // The removed boxes come from the SAME measurements the decision was made
    // against, so the compensation cannot disagree with the removal. A row the
    // scan never reached has no box, and contributes nothing.
    const removedBoxes = retiring
      .map((id) => boxById.get(id))
      .filter((box): box is RemovedBox => box !== undefined)

    // The selection handoff, AC 13's rule reached from a third remover. Shared
    // with the grid pass, which reaches it from a fourth; the reasoning is on
    // `retirementSelectionHandoff` itself.
    const nextSelected = retirementSelectionHandoff(rows, retiringSet)

    // The stamps die with the rows they clocked. This is the third of the three
    // delete sites the map's bound depends on; the others are the
    // `'unread' | 'undo'` branch of `mark`'s `apply` and `markAllInScope`'s
    // optimistic sweep.
    for (const id of retiring) stamps.delete(id)

    // ⚠ NO `listGenRef.current += 1` HERE, and the omission is deliberate. That
    // counter answers "did another writer take ownership of this list while my
    // request was in flight", and `autoMarkRead`'s stamp guard reads it too, so
    // every bump costs some row its retirement for the rest of the session.
    //
    // Every existing bump is USER-INITIATED, and two of them then POLL, which is
    // worth stating rather than hiding. `runAddFeed` hands `pollFeedAdd` an
    // `onTick` that calls `fireLoadUnread()`, 30 ticks at 2 000ms, and
    // `runOpmlImport` does the same through `pollOpmlImport` at 90. So a reader
    // who adds a feed and keeps reading loses the stamp of any auto mark whose
    // settle straddles a tick, for up to a minute, and those rows then stay dimmed
    // in place and never retire for the rest of the session. The guard stays
    // anyway, because it fails safe in BOTH directions: a refused stamp means a
    // row does not retire, never that a row retires early.
    //
    // This pass is different in kind, and that is what the omission turns on. It
    // is PERIODIC and nobody asked for it, so bumping from here would refuse the
    // stamp of every auto mark unlucky enough to be in flight when some unrelated
    // row's dwell expired, on a timer, for as long as the reader is open. Nothing
    // needs the bump either: `restoreRemovedRow` splices a rolled-back row into
    // the CURRENT list using the list's own comparator, so rows this pass removed
    // in the meantime do not disturb it.
    removeWithCompensation(
      list,
      viewportTop,
      () => {
        if (nextSelected) setSelectedId(nextSelected.id)
        setItems((prev) => prev.filter((i) => !retiringSet.has(i.id)))
      },
      // THE LIST'S OWN MEASUREMENT, and it needs no DOM read at all:
      // `ROW_HEIGHTS` is exact and no row wires up `measureElement`, so the
      // virtualizer's offsets ARE the layout. The rows do not overlap, so the
      // content above the viewport moves up by exactly their total height.
      //
      // ⚠ #128 IS A DOUBT ABOUT EXACTLY THAT CLAIM. The recording measured the
      // content moving 79 to 117 device pixels against a 144 device pixel row,
      // so either these offsets are not the layout on iOS, or the write does not
      // stick. The trace below carries both the heights this used and the
      // position that actually resulted, which is what tells the two apart.
      { known: removedHeightAbove(removedBoxes, viewportTop) },
      unreadListHooks,
      { source: 'list-retirement', removed: removedBoxes },
    )
  }
  retirementPassRef.current = runRetirementPass

  // Trigger 1 is the virtualizer's visible range changing, and it lives beside the
  // virtualizer in `ReaderVirtualList`, which calls `onVisibleRangeChange`.

  // Trigger 2: one coarse shared interval for the whole list, so a dwell that
  // expires while the reader sits still is still noticed. Never one timer per
  // row.
  useEffect(() => {
    const tick = setInterval(() => retirementPassRef.current(), RETIREMENT_TICK_MS)
    return () => {
      clearInterval(tick)
      // #125's deferral dies with the mount, the same as the tick. A timer left
      // armed would call a pass whose refs belong to an unmounted tree.
      if (retirementDeferRef.current !== null) {
        clearTimeout(retirementDeferRef.current)
        retirementDeferRef.current = null
      }
      retirementDeferStartedAtRef.current = null
    }
  }, [])

  // AC 5's single decision point. Two writers feed it — the slide finishing and
  // the mutation settling — and it is called after EITHER, because neither knows
  // whether the other has already happened. `decideExit` holds the rule; this
  // holds the elements and the timers, which is the half that cannot be
  // unit-tested.
  const finishExit = (itemId: string) => {
    const record = exitingRef.current.get(itemId)
    if (!record) return
    // Read from the LIVE mirror at decision time, never captured when the
    // gesture committed. The row stays in the list for the whole exit window by
    // design, so it stays reachable by keyboard `m` and by its own toggle, and a
    // superseding `unread` applies immediately. Capturing this earlier is what
    // would make the supersede case theoretical instead of real.
    const decision = decideExit(record, Boolean(stateByIdRef.current[itemId]?.readAt))
    if (decision === 'wait') return

    if (record.timer) clearTimeout(record.timer)
    // Deleted before either branch acts, so a second writer arriving late finds
    // nothing and returns. Exactly one may win per id.
    exitingRef.current.delete(itemId)

    // AC 14's swipe half, and the ONLY place it can live. `mark`'s `apply`
    // returned without touching `items` for a swipe-committed read, so the
    // filter below is where the row actually leaves the list, on a later tick
    // and in another function. Putting the advance beside the `apply` filter
    // instead leaves the keyboard and button paths working while the swipe
    // silently does not move anything.
    //
    // Inside the `'remove'` branch, never above the `decideExit` call. `'wait'`
    // and `'restore'` remove nothing: `'wait'` is still mid-flight, and
    // `'restore'` is a failed mark or a row the user un-read during the exit
    // window, both of which put the row back.
    if (decision === 'remove') {
      advanceSelectionPastRemoved(itemId)
      // Called HERE, at the removal moment, which is after the slide has
      // finished and after the mutation has settled ok.
      // The row therefore keeps its slot for the whole animation and the
      // compensation happens exactly once, which is the swipe contract unchanged.
      removeItems([itemId])
      return
    }

    // `restore`. Writes the CAPTURED element directly and never calls
    // `settleRowSwipe()`: that reads the shared gesture ref, which by now
    // belongs to another row or is null, so it would either no-op — leaving this
    // row translated off-screen but still listed, invisible-but-present, worse
    // than the bug it replaces — or rewrite an unrelated row's styles.
    if (record.surface) {
      record.surface.style.transition = `transform ${SWIPE_SETTLE_MS}ms ease-out`
      record.surface.style.transform = ''
    }
    if (record.reveal) {
      record.reveal.style.transition = `opacity ${SWIPE_SETTLE_MS}ms ease-out`
      record.reveal.style.opacity = '0'
    }
  }

  // Is this row inside an exit window AND still visibly slid away? Both halves
  // are needed, and the second is why this is a function rather than a `.has()`.
  //
  // The list is virtualized, so scrolling a row out of the overscan window and
  // back remounts it as a FRESH node carrying no inline transform: it renders at
  // rest, dimmed by its optimistic `readAt`, looking like any ordinary read row.
  // The record still exists, but the thing that justifies making the row inert —
  // the slot a slid-away surface still occupies — is gone. A row that looks
  // normal has to behave normally, or it silently swallows every tap and swipe
  // for the rest of the round trip, which on a slow connection is seconds.
  //
  // Testing the CAPTURED element's `isConnected` is what tells the two states
  // apart: the record holds the node the gesture moved, and the virtualizer
  // detaches exactly that node when it recycles the row.
  const isMidExit = (itemId: string) => {
    const record = exitingRef.current.get(itemId)
    if (!record) return false
    return record.surface ? record.surface.isConnected : true
  }

  // A stranded record leaves a row that never leaves the list again. Timers are
  // cleared on the `transitionend` win, on record deletion in `finishExit`, and
  // here on unmount, which is the one the other two cannot cover.
  useEffect(() => {
    const records = exitingRef.current
    return () => {
      for (const record of records.values()) if (record.timer) clearTimeout(record.timer)
      records.clear()
    }
  }, [])

  useIsomorphicLayoutEffect(() => {
    if (!scrollRef.current) return
    // Reset what was seen whenever the observer is (re)created for a new
    // feed/view/layout: a row left from a previously-rendered list that
    // re-mounts already above the viewport would otherwise satisfy
    // the "scrolled past" test and auto-mark an item the user never passed.
    const seen = seenBottomRef.current
    seen.clear()
    const list = scrollRef.current
    const recordOnScreen = (rows: Iterable<HTMLElement>) => {
      const screenBox = list.getBoundingClientRect()
      for (const row of rows) {
        const box = row.getBoundingClientRect()
        if (box.bottom > screenBox.top && box.top <= screenBox.bottom) seen.set(row.dataset.itemId!, box.bottom - screenBox.top + list.scrollTop)
      }
    }
    const mountedRows = () => list.querySelectorAll<HTMLElement>('[data-item-id]')
    const report = (entries: IntersectionObserverEntry[], reshaping = false) => {
      const listTop = list.getBoundingClientRect().top
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.itemId
        if (!id) continue
        const bottom = entry.boundingClientRect.bottom - (entry.rootBounds?.top ?? 0)
        if (entry.isIntersecting) {
          const seenAt = reshaping || !entry.target.isConnected ? bottom : entry.target.getBoundingClientRect().bottom - listTop
          if (!seen.has(id)) seen.set(id, seenAt + list.scrollTop)
          continue
        }
        const wasScrolledPast = bottom < 0 && (seen.get(id) ?? Infinity) < list.scrollTop
        const s = stateByIdRef.current[id]
        if (wasScrolledPast && defaultModeRef.current === 'river' && !s?.readAt) {
          autoMarkRead(id)
        }
        seen.delete(id)
      }
      recordOnScreen([...seen.keys()].flatMap((id) => document.getElementById(`reader-opt-${id}`) ?? []))
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (observerRef.current === observer) report(entries)
      },
      { root: list, threshold: 0 },
    )
    observerRef.current = observer
    // Re-observe rows that are ALREADY mounted when this observer is (re)created.
    // `rowRef` only calls observe() at mount, so without this a recreated observer
    // (e.g. after a manual mark removes a row and bumps visibleItems.length) would
    // leave the currently on-screen rows unobserved until they remount, and River
    // would stop auto-marking them mid-scroll. observe() is idempotent, so this
    // never double-counts against rowRef's own mount-time observe.
    //
    // What is on screen is recorded here, not left to the observer's first report:
    // a row scrolled away before that report would never be marked (riverbed#53).
    recordOnScreen(mountedRows())
    mountedRows().forEach((row) => observer.observe(row))
    // When the page changes shape, only what is on screen now and what was scrolled
    // past already stays seen. A browser reports the size before the visibility, so
    // this is right by the time a row is judged. Reports still waiting are about the
    // old shape, so they are judged first, by the old places.
    const reshaped = new ResizeObserver(() => {
      report(observer.takeRecords(), true)
      const before = [...seen]
      seen.clear()
      recordOnScreen(mountedRows())
      for (const [id, bottom] of before) if (!seen.has(id) && bottom <= list.scrollTop) seen.set(id, bottom)
    })
    if (list.firstElementChild) reshaped.observe(list.firstElementChild)
    return () => {
      reshaped.disconnect()
      observer.disconnect()
      // Clear the ref on teardown so a remounted list's `rowRef` callbacks
      // during commit never call `.observe()` on this disconnected observer
      // (which would re-activate it against a detached root and wipe
      // `seenBottomRef` with `isIntersecting: false` callbacks).
      if (observerRef.current === observer) observerRef.current = null
    }
    // Re-create whenever the scroll container itself could have
    // (re)mounted, including `loaded`/`visibleItems.length`, since on
    // first load `scrollRef.current` is null until the item list actually
    // renders (the "Loading…" state renders no scroll container at all),
    // and this effect does not otherwise re-run once data arrives.
  }, [layout, view, selectedFeed, selectedFolder, loaded, visibleItems.length, listReads])

  // Stable, because React detaches and re-attaches a ref callback whose identity
  // changed, which would re-observe every mounted row on every page render.
  const rowRef = useCallback((node: HTMLDivElement | null) => {
    if (!node || !observerRef.current) return
    observerRef.current.observe(node)
    return () => observerRef.current?.unobserve(node)
  }, [])

  // Desktop keyboard navigation (AC 4). ArrowLeft/ArrowRight move to the
  // previous/next item — and when the article sheet is open, load that
  // prev/next article INTO the sheet (read straight through with the arrows).
  // j/k also move the selection, o/Enter open it, m toggles read/unread, s
  // opens save-with-why (in the list OR on the article open in the sheet, so you
  // can save what you're reading). AC 13: an `m` that READS a list row also
  // carries the selection to the next row, and this handler does not do that
  // itself. The advance belongs to the REMOVAL, which happens inside `mark`, so
  // it lives in `advanceSelectionPastRemoved` and is reached from there. A
  // second advance added here would double-step the selection and would still
  // miss the `mark-read` button and the swipe. An `m` that UN-READS removes
  // nothing and therefore moves nothing.
  // Shortcuts are inert while typing in a field;
  // while the sheet is open only ←/→ (navigate) and s (save the open article)
  // act, everything else defers to the sheet (its Esc is Radix's, closing a save
  // prompt innermost-first via onEscapeKeyDown). The listener is on `document`,
  // so it responds without the
  // list first being focused (the original "keys don't respond" report was that
  // arrows were never bound, not a focus/target-guard problem).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return
      const t = e.target as HTMLElement | null
      const inField = Boolean(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable))
      if (e.key === 'Escape') {
        // A list-row save prompt (no sheet) closes on Esc; the sheet + its own
        // prompt are handled by the sheet's onEscapeKeyDown (innermost-first).
        if (!openItem && savingItemId) {
          setSavingItemId(null)
          setSaveError(null)
        }
        return
      }
      if (inField) return
      // Cmd, Ctrl and Alt make it the browser's shortcut (Save, Back). Shift does
      // not: the letters below are matched in either case.
      if (e.metaKey || e.ctrlKey || e.altKey) return
      // A focused control gets the keys it uses. Not while an article is open:
      // Radix puts focus on a button inside the sheet, and the arrows page from
      // there on purpose.
      const target = !openItem && t instanceof Element ? t : null
      if (target?.closest(OVERLAY_SELECTOR)) return
      const onControl = Boolean(target?.closest(CONTROL_SELECTOR))
      if (onControl && e.key === 'Enter') return
      if (target?.closest(ARROW_CONTROL_SELECTOR) && ['ArrowLeft', 'ArrowRight'].includes(e.key)) return
      // reader-v4: keyboard nav operates on the ACTIVE list — the reading list in
      // the unread/feed/folder views, the Recently Read list in the history view
      // (which previously had no keyboard nav at all).
      // Every other view shows no list, and its rows and selection are only hidden.
      // The open article's own keys go through from any view.
      const inHistory = view === 'history'
      if (!openItem && !inHistory && view !== 'unread') return
      const items = inHistory ? history : visibleItems
      if (items.length === 0) return
      const selectAt = (idx: number) => {
        const clamped = Math.max(0, Math.min(items.length - 1, idx))
        const next = items[clamped]
        setSelectedId(next.id)
        // j, k or an arrow pressed on a control hands the keyboard back to the
        // list, so the Enter that follows opens the row and does not press the
        // control again.
        if (onControl) {
          const list = inHistory ? document.querySelector<HTMLElement>('[data-testid="history-list"]') : scrollRef.current
          list?.focus({ preventScroll: true })
        }
        // Grid + Recently Read are plain (not virtualized), so scroll the element
        // into view directly; the list drives the virtualizer. Item-by-item.
        if (inHistory) document.querySelector(`[data-testid="history-item"][data-item-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' })
        else if (isGrid) document.getElementById(`reader-opt-${next.id}`)?.scrollIntoView({ block: 'nearest' })
        else virtualizerRef.current?.scrollToIndex(clamped, { align: 'auto' })
        return next
      }

      // Arrow navigation works whether or not the sheet is open. When open, the
      // anchor is the open article; when closed, the current selection.
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        const dir = e.key === 'ArrowRight' ? 1 : -1
        // When the sheet is open, hand off to navigateSheet — the exact path the
        // sheet's prev/next pills use, so keys and buttons stay identical.
        // reader-v4 item 4: a Recently-Read-opened sheet pages the history list
        // (navigateSheet routes by sheetSource); a no-op at the ends.
        if (openItem) {
          navigateSheet(dir)
          return
        }
        const cur = items.findIndex((i) => i.id === selectedId)
        selectAt(cur < 0 ? 0 : cur + dir)
        return
      }

      if (openItem) {
        // While reading, s saves the OPEN article (opens its save-with-why
        // prompt inside the sheet) and m toggles its read/unread state — the two
        // shortcuts the sheet's hint advertises. Everything else defers to the
        // sheet. Both are inert while the save-with-why prompt is open (the input
        // owns the keystrokes then).
        if (savingItemId !== openItem.id && e.key.toLowerCase() === 's') {
          e.preventDefault()
          startSave(openItem.id)
        } else if (savingItemId !== openItem.id && e.key.toLowerCase() === 'm') {
          // reader-v4: m was previously swallowed here, so it never toggled the
          // open article despite the hint. In a Recently Read sheet it un-reads
          // and advances (same as the toggle button); otherwise it flips state.
          e.preventDefault()
          if (sheetSourceRef.current === 'history') void markUnreadInHistorySheet(openItem.id)
          else void mark(openItem.id, stateById[openItem.id]?.readAt ? 'unread' : 'read')
        }
        return
      }
      const key = e.key === 'Enter' ? 'o' : e.key.toLowerCase()
      if (!['j', 'k', 'o', 'm', 's'].includes(key)) return
      const cur = items.findIndex((i) => i.id === selectedId)
      if (key === 'j') {
        e.preventDefault()
        selectAt(cur < 0 ? 0 : cur + 1)
      } else if (key === 'k') {
        e.preventDefault()
        selectAt(cur < 0 ? 0 : cur - 1)
      } else if (cur >= 0) {
        // reader-v4: the open/mark actions differ by source. In Recently Read, o
        // opens the item as a history-sourced (pageable) sheet, m un-reads it
        // (dropping it from RR), and s is a no-op (no inline save prompt there).
        if (inHistory) {
          const h = history[cur]
          if (key === 'o') {
            e.preventDefault()
            void openArticle(historyToItem(h), { source: 'history', readAt: h.readAt ?? new Date().toISOString() })
          } else if (key === 'm') {
            e.preventDefault()
            void markUnreadFromRecentlyRead(h.id)
          }
        } else {
          const it = visibleItems[cur]
          if (key === 'o') {
            e.preventDefault()
            void openArticle(it)
          } else if (key === 'm') {
            e.preventDefault()
            const st = stateById[it.id]
            void mark(it.id, st?.readAt ? 'unread' : 'read')
          } else if (key === 's') {
            e.preventDefault()
            startSave(it.id)
          }
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [visibleItems, history, view, selectedId, openItem, savingItemId, startSave, stateById, isGrid])

  // The reader controls (mode / view / layout / density / theme) moved to
  // `./reader/ReaderToolbar`, which owns the main column's toolbar now. Per the
  // approved Confluence artifact they live there rather than in a full-width app
  // bar; the brand lockup owns the top of the rail instead.

  // Which view the shared modules are told about. The three views BOTH routes
  // have travel by name; the three only `/reader` has collapse to `'host'`,
  // because a shared module that could name 'settings' would be carrying route
  // identity across the boundary AC 3 exists to hold.
  const activeView = useMemo<ActiveView>(
    () => (view === 'unread' || view === 'history' || view === 'outbox' ? { kind: 'shared', view } : { kind: 'host' }),
    [view],
  )

  // The sidebar rows this ROUTE owns. `ReaderSidebar` renders them without
  // interpreting them, so no module under `reader/` ever names 'settings',
  // 'manage-feeds' or 'account'; `/demo` supplies none and they are simply
  // absent there, with no conditional in shared code.
  //
  // `placement` is load-bearing: the product's order is Add feed, Manage feeds,
  // **Recently read, Outbox**, Settings, Account, so the two SHARED rows sit in
  // the middle of the host rows. Rendering all host rows and then the shared
  // pair would silently reorder this sidebar.
  const stableSignOut = useStableCallback(signOut)
  const hostNavItems = useMemo<HostNavItem[]>(() => [
    {
      key: 'add-feed',
      label: 'Add feed',
      icon: Plus,
      testId: 'add-feed-button',
      ariaLabel: 'Add feed',
      active: false,
      onClick: () => setAddFeedOpen(true),
      // Add feed is the one ACTION in the sidebar (opens the dialog); the rest
      // are nav destinations. Give it a filled primary look so it reads as a
      // button, not another nav row (Nick 2026-07-22).
      className:
        'bg-primary font-medium text-primary-foreground shadow-sm hover:bg-primary/90 hover:text-primary-foreground active:bg-primary/90 active:text-primary-foreground',
      placement: 'nav-before',
    },
    {
      key: 'manage-feeds',
      label: 'Manage feeds',
      icon: Rss,
      testId: 'manage-feeds-link',
      ariaLabel: 'Manage feeds',
      active: view === 'manage-feeds',
      pressed: view === 'manage-feeds',
      onClick: () => setView('manage-feeds'),
      // Arrives at the manage-feeds pane, which on a phone sits under the
      // drawer, so the drawer closes and focus lands there (AC 30).
      arrivesAt: 'manage-feeds-panel',
      placement: 'nav-before',
    },
    {
      key: 'settings',
      label: 'Settings',
      icon: Settings,
      testId: 'nav-settings',
      active: view === 'settings',
      pressed: view === 'settings',
      onClick: () => setView('settings'),
      arrivesAt: 'settings-panel',
      placement: 'nav-after',
    },
    {
      key: 'account',
      label: 'Account',
      icon: UserRound,
      testId: 'nav-account',
      active: view === 'account',
      pressed: view === 'account',
      onClick: () => setView('account'),
      arrivesAt: 'account-panel',
      placement: 'nav-after',
    },
    {
      key: 'reload-app',
      label: 'Reload app',
      icon: RotateCw,
      testId: 'reload-app',
      active: false,
      // Reload the app shell. Installed as a PWA there is no browser chrome and
      // therefore no reload button, so a wedged or stale shell had no way out
      // but force-quitting the app. Distinct from the Refresh control above it,
      // which fetches feeds and leaves the running app exactly as it is. The
      // service-worker update runs first so a reload actually picks up a new
      // build; it is a passthrough worker with no cache, so this is about the
      // registration, not about clearing anything.
      onClick: () => {
        void (async () => {
          try {
            const reg = await navigator.serviceWorker?.getRegistration()
            // Bounded, because `update()` does not settle at all on a stalled
            // connection — and a wedged app on a bad network is precisely when
            // someone reaches for this control. An unbounded await would hang
            // the one escape hatch.
            if (reg) await Promise.race([reg.update(), new Promise((resolve) => setTimeout(resolve, 1500))])
          } catch {
            // An update failure must not block the reload either.
          }
          window.location.reload()
        })()
      },
      placement: 'footer',
    },
    {
      key: 'logout',
      label: 'Log out',
      icon: LogOut,
      testId: 'logout',
      active: false,
      onClick: () => void stableSignOut(), // Not awaited: it ends in a full page navigation.
      placement: 'footer',
    },
  ], [view, stableSignOut])

  // The memoized chrome's handlers. Every one is called from an event and never
  // while its component renders, which is the condition `useStableCallback` sets.
  const sidebarHandlers = {
    onSelectScope: useStableCallback(({ feed, folder }: { feed: string | null; folder: string | null }) => {
      setSelectedFeed(feed)
      setSelectedFolder(folder)
      setView('unread')
    }),
    toggleFolderOpen: useStableCallback(toggleFolderOpen),
    onFeedDragOver: useStableCallback(onFeedDragOver),
    onFeedDrop: useStableCallback(onFeedDrop),
    createStandaloneFolder: useStableCallback(createStandaloneFolder),
    renameFolder: useStableCallback(renameFolder),
    deleteFolder: useStableCallback(deleteFolder),
    renameFeed: useStableCallback(renameFeed),
    createFolderAndMove: useStableCallback(createFolderAndMove),
    moveFeed: useStableCallback(moveFeed),
    refreshFeed: useStableCallback(refreshFeed),
    unsubscribe: useStableCallback(unsubscribe),
  }
  const toolbarHandlers = {
    setDefaultModePref: useStableCallback(setDefaultModePref),
    setLayoutPref: useStableCallback(setLayoutPref),
    setDensityPref: useStableCallback(setDensityPref),
    setTheme: useStableCallback(setTheme),
  }
  const actionBarHandlers = {
    refreshScope: useStableCallback(refreshScope),
    markAllInScope: useStableCallback(markAllInScope),
  }

  return (
    <ReaderShell
      activeView={activeView}
      themeOverride={override ?? null}
      themePref={override ?? 'system'}
      sidebarOpen={!sidebarCollapsed}
      onSidebarOpenChange={onSidebarOpenChange}
      capabilities={capabilities}
      banners={
        <>
          {showPasskeyBanner && (
            <div
              data-testid="passkey-banner"
              className="flex w-full flex-none items-center justify-center gap-4 bg-muted px-5 py-2.5 text-[0.85rem]"
            >
              <span>Add a passkey for faster sign-in.</span>
              <button type="button" onClick={() => void enrollPasskey()} className={itemBtnClass(true)}>
                Add passkey
              </button>
              <button type="button" onClick={() => void dismissPasskeyPromptForever()} className={itemBtnClass(false)}>
                Do not ask again
              </button>
            </div>
          )}
          {showPasskeyPrompt && (
            <section
              data-testid="passkey-prompt"
              className="border-b border-border px-5 py-4 text-center"
            >
              <p className="mb-1 font-semibold">Recommended: add a passkey</p>
              <p className="mb-2.5 text-[0.85rem] text-muted-foreground">
                Sign in with Face ID or Touch ID instead of waiting for an email.
              </p>
              <div className="flex justify-center gap-2">
                <button type="button" onClick={() => void enrollPasskey()} className={itemBtnClass(true)}>
                  Add passkey
                </button>
                <button type="button" onClick={() => void deferPasskeyPrompt()} className={itemBtnClass(false)}>
                  Not now
                </button>
                <button type="button" onClick={() => void dismissPasskeyPromptForever()} className={itemBtnClass(false)}>
                  Do not ask again
                </button>
              </div>
            </section>
          )}
          {passkeyNotice && (
            <p role="status" className="m-0 mt-1.5 text-center text-[0.8rem]">
              {passkeyNotice}
            </p>
          )}
          {templateFallbackWarning && (
            <div
              data-testid="template-fallback-warning"
              className="flex items-center gap-3 bg-ember px-5 py-2 text-[0.82rem] text-ember-foreground"
            >
              <span>{templateFallbackWarning}</span>
              <button
                type="button"
                data-testid="dismiss-template-fallback-warning"
                onClick={() => setTemplateFallbackWarning(null)}
                className="ml-auto inline-flex items-center rounded-full border border-ember-foreground/60 px-2 py-1 text-[0.72rem] text-ember-foreground"
              >
                Dismiss
              </button>
            </div>
          )}
        </>
      }
      sidebar={
        <SidebarMemo
          {...sidebarHandlers}
          sidebarCollapsed={sidebarCollapsed}
          hostNavItems={hostNavItems}
          activeView={activeView}
          onSelectSharedView={setView}
          outboxPending={outboxPending}
          totalUnread={totalUnread}
          selectedFeed={selectedFeed}
          selectedFolder={selectedFolder}
          visibleFolders={visibleFolders}
          allFolders={allFolders}
          collapsedFolders={collapsedFolders}
          dragOverKey={dragOverKey}
          setDragOverKey={setDragOverKey}
          draggingFeedRef={draggingFeedRef}
          creatingFolder={creatingFolder}
          setCreatingFolder={setCreatingFolder}
          standaloneFolderDraft={standaloneFolderDraft}
          setStandaloneFolderDraft={setStandaloneFolderDraft}
          renamingFolderId={renamingFolderId}
          setRenamingFolderId={setRenamingFolderId}
          folderRenameDraft={folderRenameDraft}
          setFolderRenameDraft={setFolderRenameDraft}
          folderMenuOpenId={folderMenuOpenId}
          setFolderMenuOpenId={setFolderMenuOpenId}
          renamingSubId={renamingSubId}
          setRenamingSubId={setRenamingSubId}
          renameDraft={renameDraft}
          setRenameDraft={setRenameDraft}
          newFolderSubId={newFolderSubId}
          setNewFolderSubId={setNewFolderSubId}
          newFolderDraft={newFolderDraft}
          setNewFolderDraft={setNewFolderDraft}
          feedMenuOpenId={feedMenuOpenId}
          setFeedMenuOpenId={setFeedMenuOpenId}
          manageNote={manageNote}
          setManageNote={setManageNote}
          capabilities={capabilities}
        />
      }
      toolbar={
        <ToolbarMemo
          {...toolbarHandlers}
          activeView={activeView}
          sidebarCollapsed={sidebarCollapsed}
          defaultMode={defaultMode}
          layout={layout}
          density={density}
          pref={pref}
          busy={busy}
          capabilities={capabilities}
        />
      }
      // The strip and the bar are withheld when the user has NO FOLDERS, which
      // means no subscriptions at all. That is the route's knowledge, not the
      // shell's; the shell only knows they are meaningless outside the unread
      // view. Both conditions were one expression before the extraction.
      // The count is the ROUTE's decision, the same way the strip's presence
      // is: `scopeUnread()` is the expression the sidebar badges and the action
      // bar already read, so the ribbon cannot report a different number from
      // the badge beside it (AC 23).
      scopeStrip={folders.length > 0 ? <ScopeStripMemo label={scopeLabel()} unread={scopeUnread()} failing={scopeFailing()} /> : null}
      actionBar={
        folders.length > 0 ? (
          <ActionBarMemo
            {...actionBarHandlers}
            refreshing={refreshing}
            probeHasNew={probeHasNew}
            kickStatus={kickStatus}
            redditScheduleNotice={redditScheduleNotice}
            scopeUnread={scopeUnread()}
            capabilities={capabilities}
          />
        ) : null
      }
      overlays={
        <>
          {/* Add Feed dialog (AC 13): folder picker seeds from the folder the
              reader is currently filtered to, so adding while viewing a folder
              drops the new feed there by default. Both tabs hand off to a
              background job here (`runAddFeed`, `runOpmlImport`) and close
              immediately; the toast reloads the unread tree and the folder list
              when the job lands, so a brand-new folder appears. */}
          <AddFeedDialog
            open={addFeedOpen}
            onOpenChange={(next) => {
              setAddFeedOpen(next)
              // Clearing on close, not on open, so the seed survives the render
              // in which the retry sets it and reopens the dialog together. The
              // next ordinary open then starts blank.
              if (!next) setAddFeedPrefill(null)
            }}
            folders={allFolders}
            defaultFolderId={view === 'unread' && selectedFolder && selectedFolder !== UNGROUPED_FOLDER ? selectedFolder : null}
            initialUrl={addFeedPrefill}
            onAddFeed={asVoidHandler(runAddFeed)}
            onImportOpml={asVoidHandler(runOpmlImport)}
          />

          {/* Article-in-a-sheet (AC 26): a side panel over a scrim, NOT a full-bleed
              overlay. The unread list stays mounted behind it (Radix portals the
              sheet, so scroll position is naturally preserved on close). Radix gives
              role=dialog + aria-modal, focus trap, and Esc-to-close; onCloseAutoFocus
              is overridden to return focus to the originating row, its successor (if
              a save/mark from the sheet removed it), or the list — never the body. */}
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
            dismissSheetHint={dismissSheetHint}
          />
        </>
      }
    >
      {view === 'manage-feeds' ? (
        // Manage Feeds as an in-shell main-pane view (Nick 2026-07-22): the
        // sidebar stays put. On any change, reload the unread tree + folders
        // so renames/moves/unsubscribes reflect in the sidebar immediately.
        <ManageFeedsPanel embedded onChanged={() => { fireLoadUnread(); void loadFolders() }} />
      ) : view === 'account' ? (
        // Account as an in-shell main-pane view, same treatment as Manage
        // Feeds (Nick 2026-07-30). The /account route still renders the
        // same panel standalone for direct links and bookmarks.
        //
        // ⚠ `onThemeChange` IS NOT OPTIONAL HERE, and leaving it off was a
        // measured defect rather than a tidy default. The panel's theme control
        // is a SECOND writer inside this route's own document, and this route
        // stamps the shell's `data-theme` from `override`, which is seeded once
        // from the loader. So the panel moved `<html>`, the shell kept its old
        // attribute, and the reader visibly stayed on the previous theme until
        // the next load. Same shape as ManageFeedsPanel's `onChanged` above: the
        // embedded panel reports, the host applies. `setPref` keeps the toolbar's
        // own theme control in step with what the panel just wrote.
        <AccountPanel
          embedded
          onThemeChange={(next) => {
            setPref(next)
            setOverride(next === 'system' ? null : next)
          }}
        />
      ) : view === 'settings' ? (
        <div
          data-testid="settings-panel"
          // AC 30: picking "Settings" in the mobile drawer closes it and puts
          // focus HERE, on the pane that row just opened. `-1` makes this a
          // focus DESTINATION without making it a Tab stop, so the Tab order
          // through the settings controls below is unchanged. A container that
          // is not programmatically focusable swallows `.focus()` in silence,
          // which is the whole reason this attribute exists rather than the
          // close alone being enough. This testid occurs once, so there is no
          // second occurrence to confuse it with, unlike the two panel files.
          tabIndex={-1}
          className="min-h-0 w-full max-w-[38rem] flex-1 overflow-auto px-5 py-6 font-sans"
        >
          <section className="mb-10">
            <h2 className="mb-3 text-base">API tokens</h2>
            <p className="mb-3.5 text-[0.8rem] text-muted-foreground">
              Outbox-only tokens for bridge clients (e.g. the Obsidian companion plugin). Shown once at creation.
            </p>
            <button type="button" data-testid="open-create-token" onClick={openTokenDialog} className={`mb-4 ${itemBtnClass(true)}`}>
              <Plus aria-hidden />
              Create token
            </button>
            {apiTokens.map((t) => (
              <div
                key={t.id}
                data-testid="api-token-row"
                data-token-id={t.id}
                className="flex items-center justify-between border-b border-border py-1.5 text-[0.8rem]"
              >
                {/* Label AND creation date. The date is the tiebreaker the
                    label alone cannot give you when two devices are named
                    the same way, and it was already being fetched and
                    thrown away. */}
                <span>
                  {t.label || '(unlabeled)'} ({t.revokedAt ? <span data-testid="token-revoked">revoked</span> : 'active'})
                  {t.createdAt && <span className="text-muted-foreground"> · created {relativeTime(t.createdAt)}</span>}
                </span>
                {!t.revokedAt && (
                  <button type="button" data-testid="revoke-token" onClick={() => void revokeToken(t.id)} className={itemBtnClass(false)}>
                    Revoke
                  </button>
                )}
              </div>
            ))}

            {/* The same `tokenError` the dialog renders, shown on the panel
                itself while the dialog is closed. Revoke is the one token
                action driven from the list rather than from the dialog, so
                without this its failure had nowhere to appear and stayed
                silent. Guarded on the dialog being closed so exactly one
                `token-error` element exists at a time.

                RVBD #142 gives the LIST READ a failure to report too, and it
                arrives here rather than in a second element. `tokenError` wins
                where both are set, because it is about the thing the user did
                most recently; see `tokenReadError` for why the two are not one
                state. */}
            {tokenStep === null && (tokenError ?? tokenReadError) && (
              <p data-testid="token-error" role="status" aria-live="polite" className="mt-2 text-[0.72rem] text-destructive">
                {tokenError ?? tokenReadError}
              </p>
            )}

            {/* The create flow. Two steps in one dialog: name it, then copy
                it. `onOpenChange` funnels Esc, the overlay and the corner X
                through the same guard the footer button uses. */}
            <Dialog open={tokenStep !== null} onOpenChange={(open) => { if (!open) closeTokenDialog() }}>
              <DialogContent data-testid="token-dialog" className="max-w-md">
                {tokenStep === 'name' ? (
                  <>
                    <DialogHeader>
                      <DialogTitle>Create an API token</DialogTitle>
                      <DialogDescription>
                        Name it for the device or app that will use it. The token itself is shown once, on the next
                        step.
                      </DialogDescription>
                    </DialogHeader>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        void createToken()
                      }}
                    >
                      {/* A real form, so Enter submits. Typing a name and
                          pressing Enter is the whole interaction, and making
                          that reach for the mouse would undo the point of
                          putting it in a focused dialog. */}
                      <label htmlFor="new-token-label" className="mb-1.5 block text-[0.8rem]">
                        Name
                      </label>
                      <input
                        id="new-token-label"
                        data-testid="new-token-label"
                        value={newTokenLabel}
                        onChange={(e) => setNewTokenLabel(e.target.value)}
                        // The suggestion is a PLACEHOLDER, never a value: a
                        // pre-filled name is one the user can accept without
                        // reading, which is how `(unlabeled)` tokens became
                        // indistinguishable in the first place. `navigator` is
                        // safe to read here: this dialog opens on a click, so it
                        // is never server rendered.
                        placeholder={defaultTokenLabel(navigator.userAgent, new Date())}
                        autoFocus
                        required
                        className={fieldClass}
                      />
                      <p className="mt-1.5 text-[0.72rem] text-muted-foreground">
                        Without a name you cannot tell your tokens apart later, which makes revoking one guesswork.
                      </p>
                      {tokenError && (
                        <p data-testid="token-error" className="mt-2 text-[0.72rem] text-destructive">
                          {tokenError}
                        </p>
                      )}
                      <DialogFooter className="mt-5 gap-2">
                        <button type="button" data-testid="cancel-create-token" onClick={closeTokenDialog} className={itemBtnClass(false)}>
                          Cancel
                        </button>
                        <button
                          type="submit"
                          data-testid="create-token"
                          disabled={!newTokenLabel.trim() || creatingToken}
                          className={itemBtnClass(true)}
                        >
                          {creatingToken ? 'Creating…' : 'Create token'}
                        </button>
                      </DialogFooter>
                    </form>
                  </>
                ) : justCreatedToken ? (
                  <>
                    <DialogHeader>
                      <DialogTitle>Copy your token</DialogTitle>
                      <DialogDescription>
                        This is the only time <strong>{justCreatedToken.label}</strong> is shown. If you lose it,
                        revoke it and create another.
                      </DialogDescription>
                    </DialogHeader>
                    <div
                      data-testid="new-token-value"
                      className="select-all break-all rounded-md bg-muted px-3 py-2.5 font-mono text-[0.78rem]"
                    >
                      {/* `select-all` so one click selects the whole value:
                          the fallback path when the clipboard API is denied
                          must not be a careful drag across 64 characters. */}
                      <span data-testid="new-token-secret">{justCreatedToken.token}</span>
                    </div>
                    {tokenError && (
                      <p data-testid="token-error" className="text-[0.72rem] text-destructive">
                        {tokenError}
                      </p>
                    )}
                    {/* Not colour or icon alone — the state has to be
                        readable as text, and a button's own label changing
                        is announced only when focus happens to be on it. */}
                    <p role="status" aria-live="polite" className="text-[0.72rem] text-muted-foreground">
                      {newTokenCopied
                        ? 'Token copied to the clipboard.'
                        : 'Copy the token before you close this.'}
                    </p>
                    {tokenCloseArmed && (
                      <p data-testid="token-close-warning" className="text-[0.72rem] text-destructive">
                        You have not copied this token yet. Close again to leave without it.
                      </p>
                    )}
                    <DialogFooter className="gap-2">
                      <button type="button" data-testid="done-new-token" onClick={closeTokenDialog} className={itemBtnClass(false)}>
                        {tokenCloseArmed ? 'Close anyway' : 'Done'}
                      </button>
                      <button type="button" data-testid="copy-new-token" onClick={() => void copyNewToken()} className={itemBtnClass(true)}>
                        {newTokenCopied ? <Check aria-hidden /> : <Copy aria-hidden />}
                        {newTokenCopied ? 'Copied' : 'Copy token'}
                      </button>
                    </DialogFooter>
                  </>
                ) : null}
              </DialogContent>
            </Dialog>
          </section>

          <section>
            <h2 className="mb-3 text-base">Capture template (AC 23)</h2>
            {/* Shown only for a template the migration could not update on
                the user's behalf: it is customized, so it is their work,
                but it predates {{content}} and would keep producing
                link-only captures forever without a word about why. */}
            {/* Also hidden as soon as the EDITOR's body carries
                {{content}}, not only once the flag is cleared. Otherwise
                "Use the default template" loads a template that already has
                the token while the nudge telling you to add it still sits
                above it, and it returns on the next Settings open until the
                user separately clicks "Keep mine". */}
            {contentTokenNudge && !templateBody.includes('{{content}}') && (
              <div
                data-testid="content-token-nudge"
                className="mb-3 rounded-md border border-ember-strong/40 bg-ember-strong/10 px-3 py-2.5 text-[0.8rem] leading-relaxed"
              >
                <p className="mb-2">
                  Captures can now include the full article text. Your template predates the{' '}
                  <code className="font-mono">{'{{content}}'}</code> token, so it is still saving
                  links without the article. Add the token where you want the body, or start from
                  the current default.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    data-testid="nudge-use-default"
                    onClick={adoptDefaultTemplate}
                    className={itemBtnClass(true)}
                  >
                    Use the default template
                  </button>
                  <button
                    type="button"
                    data-testid="nudge-dismiss"
                    onClick={() => void dismissContentTokenNudge()}
                    className={itemBtnClass(false)}
                  >
                    Keep mine
                  </button>
                </div>
              </div>
            )}
            <p className="mb-1 text-[0.8rem] text-muted-foreground">
              Body tokens:{' '}
              {'{{title}} {{url}} {{source}} {{published}} {{why}} {{savedAt}} {{content}} {{extraction}}'}
            </p>
            <textarea
              data-testid="template-body"
              value={templateBody}
              onChange={(e) => setTemplateBody(e.target.value)}
              rows={6}
              className={`mb-3 ${fieldClass}`}
            />
            <p className="mb-1 text-[0.8rem] text-muted-foreground">
              Filename pattern tokens (distinct grammar, no {'{{}}'}): YYYY MM DD HH mm ss
            </p>
            <input
              data-testid="template-filename"
              value={templateFilenamePattern}
              onChange={(e) => setTemplateFilenamePattern(e.target.value)}
              className={`mb-3 ${fieldClass}`}
            />
            {/* Disabled while the READ failed, never while a SAVE failed: a
                refused save is retryable and the copy says "Try again", so a
                button the user cannot press would contradict its own error
                message one line down. */}
            <button
              type="button"
              data-testid="save-template"
              onClick={() => void saveTemplate()}
              disabled={templateReadFailed}
              // `itemBtnClass` already carries `disabled:opacity-50`; only the
              // cursor needs overriding, because it sets `cursor-pointer`
              // unconditionally and a disabled button must not offer one.
              className={`${itemBtnClass(true)} disabled:cursor-not-allowed`}
            >
              Save template
            </button>
            {templateSavedNote && (
              <span data-testid="template-saved-note" className="ml-2.5 text-[0.78rem] text-muted-foreground">
                {templateSavedNote}
              </span>
            )}
            {/* INLINE, and beside the control it is about, rather than a toast.
                The user is already looking at this panel, so a notice in the
                corner of the window is a longer trip to the same sentence.
                `role="alert"` because it arrives after the panel is painted and
                a screen reader has no reason to come back and re-read here. */}
            {templateError && (
              <p role="alert" data-testid="template-error" className="mt-2 text-[0.72rem] text-destructive">
                {templateError}
              </p>
            )}
          </section>
        </div>
      ) : view === 'history' ? (
        <ReaderHistoryView
          history={history}
          selectedId={selectedId}
          onOpen={(h) =>
            void openArticle(historyToItem(h), {
              source: 'history',
              readAt: h.readAt ?? new Date().toISOString(),
            })
          }
          onMarkUnread={markUnreadFromRecentlyRead}
          onBackToUnread={() => setView('unread')}
        />
      ) : view === 'outbox' ? (
        // AC 19: the reader's OUTBOX (GET /app-reader/outbox) — the pending
        // queue of saves not yet written to the vault. A save is pending or
        // error (a synced save leaves the queue entirely); Retry clears an
        // error, Remove deletes the save (guarded by a confirm + an Undo).
        // The error/retry model lives server-side (Saves.syncError + POST
        // /app-outbox/:id/error); the 'syncing' badge is UI-only, for the
        // window of a Retry click. No "Sync now" — Riverbed is pull-based, so
        // the bridge client syncs on its own (gated) schedule (see the plan).
        <ReaderOutboxView
          scrollRef={outboxScrollRef}
          outbox={outbox}
          outboxPending={outboxPending}
          confirmRemoveId={confirmRemoveId}
          setConfirmRemoveId={setConfirmRemoveId}
          onRetry={retrySave}
          onRemove={removeSave}
          onBackToUnread={() => setView('unread')}
          capabilities={capabilities}
        />
      ) : !loaded && bootstrapFailed ? (
        // RVBD #140. The first load failed and nothing is painted. The Retry is
        // the only way out: the scope effect's `loaded` guard means no later
        // click retries the read, so without it the reader sits on "Loading…"
        // until the user reloads the page by hand.
        //
        // ⚠ GUARDED BY `!loaded`, so this can never take the place of rows that
        // did paint. A later failure leaves the list alone and reports through
        // its own surface.
        <EmptyState variant="error" onAction={() => runBootstrap()} />
      ) : !loaded ? (
        <p className="p-8 font-sans text-muted-foreground">Loading…</p>
      ) : visibleItems.length === 0 ? (
        !selectedFeed && selectedFolderRow ? (
          // Folder detail (AC 15 refinement): an empty/all-read folder is not
          // a dead end — it shows the folder's feeds (INCLUDING read ones the
          // sidebar hides) and an "Add feed" that drops straight into this
          // folder (the dialog preselects it via defaultFolderId).
          <div data-testid="folder-detail" className="flex min-h-0 flex-1 flex-col font-sans">
            <div className="flex items-center justify-between gap-3 border-b border-border px-6 py-4">
              <div className="min-w-0">
                <h1 className="truncate text-[1.3rem] font-bold tracking-tight">{selectedFolderRow.folderName || 'Folder'}</h1>
                <p className="mt-0.5 text-[0.8rem] text-muted-foreground">
                  {selectedFolderRow.feeds.length === 0
                    ? 'No feeds yet'
                    : `${selectedFolderRow.feeds.length} feed${selectedFolderRow.feeds.length === 1 ? '' : 's'} · all caught up`}
                </p>
              </div>
              <button
                type="button"
                data-testid="folder-detail-add"
                onClick={() => setAddFeedOpen(true)}
                className="inline-flex flex-none items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-[0.8rem] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" />
                Add feed
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              {selectedFolderRow.feeds.length === 0 ? (
                // Zero-feed folder-detail inner state (AC 22, fifth surface):
                // its own CTA drops into THIS folder (the dialog preselects it
                // via defaultFolderId), alongside the header Add-feed button.
                <EmptyState
                  variant="no-feeds"
                  compact
                  title="This folder is empty"
                  body="Add a feed to this folder and its stories will collect here."
                  action={{ label: 'Add feed', id: 'add-feed' }}
                  onAction={() => setAddFeedOpen(true)}
                />
              ) : (
                selectedFolderRow.feeds.map((feed) => (
                  <button
                    key={feed.feedId}
                    type="button"
                    data-testid="folder-detail-feed"
                    data-feed-id={feed.feedId}
                    onClick={() => setSelectedFeed(feed.feedId)}
                    className="flex w-full items-center gap-3 border-b border-border px-6 py-3 text-left transition-colors hover:bg-accent"
                  >
                    <FeedIcon src={feed.faviconUrl} />
                    <span className="min-w-0 flex-1 truncate font-medium">{decodeEntities(feed.feedTitle)}</span>
                    {feed.unreadCount > 0 && <span className="flex-none text-xs tabular-nums text-muted-foreground">{feed.unreadCount}</span>}
                  </button>
                ))
              )}
            </div>
          </div>
        ) : folders.length === 0 ? (
          // Zero feeds subscribed (empty subscription list) — the fix is to
          // add a first feed. Distinct from all-caught-up below, which today
          // this branch used to conflate under one "Nothing unread here."
          <EmptyState
            variant="no-feeds"
            onAction={() => setAddFeedOpen(true)}
          />
        ) : (
          // Has feeds, nothing unread: a satisfied state with NO fix-action,
          // by design (AC 22 sign-off, Nick 2026-07-22).
          <EmptyState variant="all-caught-up" />
        )
      ) : (
        <ReaderVirtualList
          key={listScopeKey}
          virtualizerRef={virtualizerRef}
          scopeKey={listScopeKey}
          savedOffsetRef={savedListOffsetRef}
          onVisibleRangeChange={onVisibleRangeChange}
          visibleItems={visibleItems}
          stateById={stateById}
          selectedId={selectedId}
          openItem={openItem}
          layout={layout}
          density={density}
          isGrid={isGrid}
          scrollRef={scrollRef}
          rowRef={rowRef}
          rowEstimate={rowEstimate}
          justMarked={justMarked}
          pendingSaveItemIds={pendingSaveItemIds}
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
      {/* #128's read-out. Renders nothing unless the page was loaded with
          `?retirementTrace=1`, so it costs a mounted component and one `null`
          return in every other session. */}
      <RetirementTracePanel />
    </ReaderShell>
  )
}
