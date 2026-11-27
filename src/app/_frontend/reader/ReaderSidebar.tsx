// The reader's sidebar: the nav rail, the All river, and the folder/feed tree
// with its inline editors, kebabs and drag-to-move.
//
// EXTRACTED VERBATIM. Every element, class string, testid and handler shape is
// the one `reader.tsx` rendered at `55020cc`. This phase claims zero visible
// change at `/reader`, so the JSX moved without being tidied; the only edits are
// the three the extraction itself forces, and each is named here:
//
//  1. The six HOST rows (Add feed, Manage feeds, Settings, Account, Reload app,
//     Log out) are no longer written out. They arrive as `hostNavItems` and are
//     rendered without being interpreted, so no module under `reader/` ever
//     names a view only `/reader` has. `/demo` supplies none and they vanish
//     with no conditional in this file.
//  2. `view === 'unread'` became `inUnread`, derived from the `activeView`
//     discriminant, for the same reason: `'settings' | 'manage-feeds' |
//     'account'` are not values a shared module may know.
//  3. The three scope clicks call one `onSelectScope`. They each set the same
//     three pieces of route state, which is the route's business, not this
//     module's.
//
// `data-testid="reader-sidebar"` sits on `SidebarContent` rather than on
// `Sidebar`. `Sidebar`'s mobile branch spreads its props onto a Radix `Sheet`
// root, which renders no DOM element at all, so a testid there would exist on
// desktop and silently vanish on a phone. `SidebarContent` is a plain div in
// both branches.

import {
  Archive,
  BookOpen,
  ChevronRight,
  Copy,
  Folder,
  FolderPlus,
  History,
  Inbox,
  MoreVertical,
  Pencil,
  RefreshCw,
  Rss,
  Trash2,
} from 'lucide-react'
import React from 'react'
import { FailingMark } from '../FailingMark'
import { UNGROUPED_FOLDER } from '../../../lib/ungroupedFolder'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar'
import {
  resolveCapabilities,
  resolveContainmentFrom,
  type ActiveView,
  type FolderOption,
  type FolderRow,
  type HostNavItem,
  type ReaderCapabilities,
  type SharedView,
} from './adapter'
import type { ResolvedScope } from '@/lib/readScope'
import { folderKey } from './sidebarTree'
import { fieldClass, itemBtnClass } from './shared'

type ReaderSidebarProps = {
  /** Drives nothing visual here; the tree reads it to keep a collapsed folder's feeds mounted in the icon rail. */
  sidebarCollapsed: boolean
  hostNavItems: HostNavItem[]
  activeView: ActiveView
  onSelectSharedView: (view: SharedView) => void
  /** Selecting a feed, a folder, or the All river. One callback because all three set the same route state. */
  onSelectScope: (scope: ResolvedScope) => void
  outboxPending: number
  totalUnread: number
  selectedFeed: string | null
  selectedFolder: string | null
  visibleFolders: FolderRow[]
  allFolders: FolderOption[]
  collapsedFolders: Set<string>
  toggleFolderOpen: (key: string) => void

  dragOverKey: string | null
  setDragOverKey: React.Dispatch<React.SetStateAction<string | null>>
  onFeedDragOver: (e: React.DragEvent, targetKey: string) => void
  onFeedDrop: (targetFolderId: string | null, targetKey: string) => void
  draggingFeedRef: React.MutableRefObject<{ subscriptionId: string; folderKey: string } | null>

  creatingFolder: boolean
  setCreatingFolder: React.Dispatch<React.SetStateAction<boolean>>
  standaloneFolderDraft: string
  setStandaloneFolderDraft: React.Dispatch<React.SetStateAction<string>>
  createStandaloneFolder: (name: string) => void | Promise<void>

  renamingFolderId: string | null
  setRenamingFolderId: React.Dispatch<React.SetStateAction<string | null>>
  folderRenameDraft: string
  setFolderRenameDraft: React.Dispatch<React.SetStateAction<string>>
  renameFolder: (folderId: string, name: string) => void | Promise<void>
  folderMenuOpenId: string | null
  setFolderMenuOpenId: React.Dispatch<React.SetStateAction<string | null>>
  deleteFolder: (folderId: string, name: string) => void | Promise<void>

  renamingSubId: string | null
  setRenamingSubId: React.Dispatch<React.SetStateAction<string | null>>
  renameDraft: string
  setRenameDraft: React.Dispatch<React.SetStateAction<string>>
  renameFeed: (subscriptionId: string, title: string) => void | Promise<void>

  newFolderSubId: string | null
  setNewFolderSubId: React.Dispatch<React.SetStateAction<string | null>>
  newFolderDraft: string
  setNewFolderDraft: React.Dispatch<React.SetStateAction<string>>
  createFolderAndMove: (subscriptionId: string, name: string) => void | Promise<void>

  faviconErrorIds: Set<string>
  setFaviconErrorIds: React.Dispatch<React.SetStateAction<Set<string>>>
  feedMenuOpenId: string | null
  setFeedMenuOpenId: React.Dispatch<React.SetStateAction<string | null>>
  moveFeed: (subscriptionId: string, folderId: string | null) => void | Promise<void>
  refreshFeed: (feedId: string) => void | Promise<void>
  unsubscribe: (subscriptionId: string, feedId: string) => void | Promise<void>

  manageNote: string | null
  setManageNote: React.Dispatch<React.SetStateAction<string | null>>

  /**
   * ⚠ THE TREE-MUTATION MEMBERS ABOVE STAY REQUIRED even though
   * `capabilities.folderEditing` can turn every one of them off.
   *
   * Making them optional would let a route omit the whole block and still
   * compile with the flag left ON, which is the failure the flag exists to
   * prevent, arriving through the prop list instead of through a narrow
   * definition. A route with no tree to mutate passes inert values and turns the
   * flag off; the compiler then cannot let it forget the second half.
   */
  capabilities: ReaderCapabilities
}

/**
 * The main-pane region each SELECTION in this sidebar scopes, by testid (AC 19).
 *
 * On a phone the drawer is modal: it covers the surface it is scoping, so a
 * selection has to close it, and focus then has to land somewhere the reader
 * would want to be. These three are that somewhere. They are the roots of the
 * three MUTUALLY EXCLUSIVE main-pane branches, so at most one of them is in the
 * document at any moment, which is why the lookup happens at focus time rather
 * than when the row is clicked.
 *
 * ⚠ THE NAMES STAY IN THIS FILE. `ui/sidebar.tsx` is a generic primitive and is
 * shared with any other surface that mounts a `SidebarProvider`, so it must not
 * learn a reader testid. What crosses that boundary is a function returning an
 * element, and the primitive focuses whatever comes back without knowing what it
 * is. A data attribute the primitive queried for itself was the alternative and
 * was rejected: it would make the primitive own a selector convention every
 * consumer had to adopt, and with exactly one of these three mounted at a time
 * the attribute would have to be moved between them on every view switch
 * anyway, which is the same bookkeeping in a place with less context to do it.
 *
 * Keyed by `SharedView` so a fourth shared view cannot be added without deciding
 * where a selection into it puts focus.
 */
const SELECTION_TARGET_TESTID: Record<SharedView, string> = {
  unread: 'unread-list',
  history: 'history-list',
  outbox: 'outbox-list',
}

/**
 * One host-owned row, rendered without this module interpreting it.
 *
 * AC 30. A host row closes the mobile drawer when its item carries `arrivesAt`,
 * and the region named there is where focus lands. The test is the ITEM's own
 * member, never the row's key or its testid: this module renders host rows
 * without knowing which view any of them opens, which is the same property that
 * keeps `SELECTION_TARGET_TESTID` keyed by `SharedView`.
 *
 * The resolver queries `wrapperRef` rather than `document`, the identical lookup
 * `closeDrawerInto` performs and for the identical reason recorded there: a
 * document-wide query takes the first match in the page, so a second mounted
 * shell would receive the focus.
 */
function HostNavRow({ item }: { item: HostNavItem }) {
  const Icon = item.icon
  const { wrapperRef, closeMobileForSelection } = useSidebar()
  const arrivesAt = item.arrivesAt
  const hostOnClick = item.onClick
  const onClick = React.useCallback(() => {
    hostOnClick()
    if (!arrivesAt) return
    closeMobileForSelection(() => wrapperRef.current?.querySelector<HTMLElement>(`[data-testid="${arrivesAt}"]`))
  }, [arrivesAt, closeMobileForSelection, hostOnClick, wrapperRef])
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        data-testid={item.testId}
        aria-label={item.ariaLabel}
        aria-pressed={item.pressed}
        isActive={item.active}
        tooltip={item.label}
        onClick={onClick}
        className={item.className}
      >
        <Icon />
        <span>{item.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

export function ReaderSidebar({
  sidebarCollapsed,
  hostNavItems,
  activeView,
  onSelectSharedView,
  onSelectScope,
  outboxPending,
  totalUnread,
  selectedFeed,
  selectedFolder,
  visibleFolders,
  allFolders,
  collapsedFolders,
  toggleFolderOpen,
  dragOverKey,
  setDragOverKey,
  onFeedDragOver,
  onFeedDrop,
  draggingFeedRef,
  creatingFolder,
  setCreatingFolder,
  standaloneFolderDraft,
  setStandaloneFolderDraft,
  createStandaloneFolder,
  renamingFolderId,
  setRenamingFolderId,
  folderRenameDraft,
  setFolderRenameDraft,
  renameFolder,
  folderMenuOpenId,
  setFolderMenuOpenId,
  deleteFolder,
  renamingSubId,
  setRenamingSubId,
  renameDraft,
  setRenameDraft,
  renameFeed,
  newFolderSubId,
  setNewFolderSubId,
  newFolderDraft,
  setNewFolderDraft,
  createFolderAndMove,
  faviconErrorIds,
  setFaviconErrorIds,
  feedMenuOpenId,
  setFeedMenuOpenId,
  moveFeed,
  refreshFeed,
  unsubscribe,
  manageNote,
  setManageNote,
  capabilities,
}: ReaderSidebarProps) {
  // ONE read, used by every tree-mutation affordance in this module: New folder,
  // the folder kebab (rename, delete), the feed kebab (rename, move,
  // unsubscribe, refresh feed), and drag-to-move. The flag's own definition
  // names all of them, and the superseded branch is the worked example of what
  // happens when the code covers a narrower set than the definition does.
  // ONE merge per render, destructured twice below. `resolveCapabilities` runs
  // two filter passes plus two spreads, and this module renders on every scroll
  // frame of the virtualized list, so calling it again inside
  // `resolveContainment` doubled that for nothing.
  const resolvedCapabilities = resolveCapabilities(capabilities)
  const canEditTree = resolvedCapabilities.folderEditing
  // The rail and the mobile drawer both live inside `ui/sidebar.tsx`, which is
  // NOT a manifest module and must not learn about capabilities. So this module
  // resolves the two layout members and hands the primitive plain values, the
  // same shape `SidebarInset`'s `as` prop already uses. `/reader` supplies no
  // `layout`, so the defaults give `document.body` and `'viewport'`, which is
  // exactly what the primitive did before either prop existed.
  const { container, framed } = resolveContainmentFrom(resolvedCapabilities)
  // AC 19. Both callers render this module inside `ReaderShell`, which owns the
  // one `SidebarProvider`, so this resolves on `/reader` and on `/demo` alike
  // and neither had to change to allow it.
  //
  // The lookup is scoped to that provider's own wrapper rather than to
  // `document`, which is settled precedent from the md-widen effect in
  // `SidebarProvider`: a document-wide query takes the first match anywhere in
  // the page, so a second mounted shell would send focus into the wrong one. The
  // three regions all sit inside this wrapper, under `SidebarInset`.
  const { wrapperRef, closeMobileForSelection } = useSidebar()
  const closeDrawerInto = React.useCallback(
    (view: SharedView) => {
      closeMobileForSelection(() =>
        wrapperRef.current?.querySelector<HTMLElement>(`[data-testid="${SELECTION_TARGET_TESTID[view]}"]`),
      )
    },
    [closeMobileForSelection, wrapperRef],
  )
  // Scope highlight only counts while actually IN the unread view — otherwise
  // All (+ any folder/feed) stays lit under Outbox/Recently Read/Settings, so
  // two nav items look selected at once.
  const inUnread = activeView.kind === 'shared' && activeView.view === 'unread'
  const navBefore = hostNavItems.filter((i) => i.placement === 'nav-before')
  const navAfter = hostNavItems.filter((i) => i.placement === 'nav-after')
  const footerItems = hostNavItems.filter((i) => i.placement === 'footer')

  return (
    <Sidebar collapsible="icon" container={container} containment={framed ? 'framed' : 'viewport'}>
      {/* Rail head: brand lockup. Owns the top of the rail per the artifact,
          which has no app-wide top bar. The collapse toggle used to live
          here (and relocate to the footer when collapsed) — it's gone from
          this header now: a single `SidebarTrigger` lives in the main
          column's toolbar instead, in ONE place regardless of collapsed
          state or viewport (AC 12's "easy to click on and off", never
          relocating), plus `SidebarRail` below for an always-present edge
          affordance. */}
      <SidebarHeader>
        <div className="flex items-center gap-2 px-1 py-1">
          {/* Option 2 penstroke mark: two river waves + one ember bed wave.
              Fills are brand tokens so the mark re-tints in dark mode.
              Allowlisted inline SVG (AC 8): a two-tone token-driven logo
              re-tints in light/dark, which a static asset cannot. */}
          <svg width="22" height="22" viewBox="0 0 44 44" aria-hidden="true" className="shrink-0">
            <path d="M5 13 C12 7.5 18 7.5 22 11 C26 14.5 32 14.5 39 13 C32 18.5 26 18.5 22 15 C18 11.5 12 11.5 5 13 Z" className="fill-primary" />
            <path d="M5 22 C12 16.5 18 16.5 22 20 C26 23.5 32 23.5 39 22 C32 27.5 26 27.5 22 24 C18 20.5 12 20.5 5 22 Z" className="fill-primary" />
            <path d="M5 31 C12 25.5 18 25.5 22 29 C26 32.5 32 32.5 39 31 C32 36.5 26 36.5 22 33 C18 29.5 12 29.5 5 31 Z" className="fill-ember" />
          </svg>
          <span className="truncate text-sm font-bold tracking-tight group-data-[collapsible=icon]:hidden">
            <span className="text-primary">River</span>
            <span className="text-foreground">bed</span>
          </span>
        </div>
      </SidebarHeader>

      <SidebarContent data-testid="reader-sidebar">
        {/* Primary nav (AC 12, Feedly-informed): Add Feed, Manage Feeds,
            Recently Read, Outbox, Settings, Account — every row here is a
            plain `SidebarMenuButton`, so hover/active/focus treatment is
            identical across all six (previously each had its own
            hand-rolled classes and drifted). Add Feed (AC 13) opens the
            inline dialog so a feed is added without leaving the reader;
            every other row switches the main-pane view rather than
            navigating, so the sidebar never disappears.

            Four of the six are HOST rows and arrive as `hostNavItems`; the
            shared pair sits BETWEEN them, which is why the host rows carry a
            placement rather than all rendering before or after. */}
        <SidebarGroup>
          <SidebarMenu>
            {navBefore.map((item) => (
              <HostNavRow key={item.key} item={item} />
            ))}
            <SidebarMenuItem>
              <SidebarMenuButton
                data-testid="nav-recently-read"
                aria-pressed={activeView.kind === 'shared' && activeView.view === 'history'}
                isActive={activeView.kind === 'shared' && activeView.view === 'history'}
                tooltip="Recently read"
                // A SELECTION, and the rule is ARRIVAL, not which handler an
                // affordance happens to call. It closes the drawer when it
                // promises to take the reader somewhere else, and leaves the
                // drawer up when it acts on the tree in place, because the tree
                // is what the drawer is already showing. `onSelectScope` is
                // explicitly NOT the test: a plain scope row and the feed
                // kebab's "Open feed" both call it.
                //
                // Six affordances arrive somewhere: the three scope rows, these
                // two nav rows, and `data-testid="open-feed"`, the one kebab
                // ITEM that closes. The argument for that exception sits with
                // it, further down this file, and is not repeated here. Both
                // kebab TRIGGERS stay on the non-closing side, since opening a
                // menu is not arriving anywhere, as do the rename fields and the
                // folder chevrons.
                //
                // The three HOST rows follow the same rule (AC 30). Manage
                // feeds, Settings and Account replace the main pane exactly as
                // these two nav rows do, so they close the drawer too. They
                // reach the same `closeMobileForSelection` path from
                // `HostNavRow`, carrying their arrival region as `arrivesAt` on
                // their own `hostNavItems` entry, because this module renders
                // host rows without interpreting them. Add feed, Reload app and
                // Log out carry no `arrivesAt`: the first opens a dialog over
                // the shell and acts in place, and the other two discard the
                // document, so there is no pane behind the drawer to arrive at.
                //
                // ⚠ A NEW ROW IS STILL DECIDED BY THE RULE ABOVE, never by
                // copying what a neighbouring row happens to do.
                onClick={() => {
                  onSelectSharedView('history')
                  closeDrawerInto('history')
                }}
              >
                <History />
                <span>Recently read</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                data-testid="nav-outbox"
                aria-pressed={activeView.kind === 'shared' && activeView.view === 'outbox'}
                isActive={activeView.kind === 'shared' && activeView.view === 'outbox'}
                tooltip="Outbox"
                onClick={() => {
                  onSelectSharedView('outbox')
                  closeDrawerInto('outbox')
                }}
              >
                <Archive />
                <span>Outbox</span>
              </SidebarMenuButton>
              {outboxPending > 0 && <SidebarMenuBadge data-testid="outbox-pending-count">{outboxPending}</SidebarMenuBadge>}
            </SidebarMenuItem>
            {navAfter.map((item) => (
              <HostNavRow key={item.key} item={item} />
            ))}
          </SidebarMenu>
        </SidebarGroup>

        {/* Library: All + the folder/feed tree (AC 15). "All" and every
            folder/feed row switch the main view back to 'unread' — the
            nav rows above are the only other things that can change `view`. */}
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                data-testid="feed-row-all"
                isActive={inUnread && selectedFeed === null && selectedFolder === null}
                tooltip="All"
                // Drop target: dragging a feed here ungroups it.
                className={dragOverKey === 'ALL' ? 'ring-2 ring-inset ring-sidebar-ring' : ''}
                onDragOver={(e) => onFeedDragOver(e, 'ALL')}
                onDragLeave={() => setDragOverKey((k) => (k === 'ALL' ? null : k))}
                onDrop={() => onFeedDrop(null, UNGROUPED_FOLDER)}
                onClick={() => {
                  onSelectScope({ feed: null, folder: null })
                  closeDrawerInto('unread')
                }}
              >
                <Inbox />
                <span>All</span>
              </SidebarMenuButton>
              {totalUnread > 0 && <SidebarMenuBadge data-testid="all-unread-count">{totalUnread}</SidebarMenuBadge>}
            </SidebarMenuItem>
            {/* v3 Phase 2 (AC 10): create an empty folder from the sidebar, then
                drag/move feeds into it. Inline input on toggle; Enter creates
                (duplicate name resolves to the existing folder), Escape cancels. */}
            {canEditTree && (
            <SidebarMenuItem>
              {creatingFolder ? (
                <div className="px-2 py-1 group-data-[collapsible=icon]:hidden">
                  <input
                    data-testid="new-folder-input"
                    autoFocus
                    value={standaloneFolderDraft}
                    onChange={(e) => setStandaloneFolderDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void createStandaloneFolder(standaloneFolderDraft)
                      if (e.key === 'Escape') {
                        setCreatingFolder(false)
                        setStandaloneFolderDraft('')
                      }
                    }}
                    onBlur={() => {
                      setCreatingFolder(false)
                      setStandaloneFolderDraft('')
                    }}
                    placeholder="Folder name"
                    className={fieldClass}
                  />
                </div>
              ) : (
                <SidebarMenuButton
                  data-testid="new-folder-button"
                  aria-label="New folder"
                  tooltip="New folder"
                  onClick={() => setCreatingFolder(true)}
                >
                  <FolderPlus />
                  <span>New folder</span>
                </SidebarMenuButton>
              )}
            </SidebarMenuItem>
            )}
            {visibleFolders.map((f) => {
              const key = folderKey(f.folderId)
              const isOpen = !collapsedFolders.has(key)
              // reader-v4 item 2: only real folders get a rename/delete menu —
              // the Unsorted pseudo-folder (folderId null) is not a doc.
              const folderId = f.folderId
              // ⚠ `canEditTree` BELONGS HERE TOO, not only on the menu's own
              // render. This flag drives the hover/opacity classes that make
              // room for the kebab, so leaving it out would reserve space for a
              // control that is not there.
              const hasFolderMenu = canEditTree && Boolean(folderId)
              return (
                <SidebarMenuItem key={key} data-testid="folder-group" className="group/folder relative">
                  {/* guard on non-null: the Unsorted row has folderId null and
                      renamingFolderId defaults to null, so a bare equality would
                      render the rename input for Unsorted by default. */}
                  {renamingFolderId !== null && renamingFolderId === folderId ? (
                    // reader-v4 item 2: inline rename, mirroring the feed rename.
                    <div className="flex items-center gap-1.5 px-1 py-1">
                      <input
                        autoFocus
                        data-testid="folder-rename-input"
                        value={folderRenameDraft}
                        onChange={(e) => setFolderRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && folderId) void renameFolder(folderId, folderRenameDraft)
                          if (e.key === 'Escape') setRenamingFolderId(null)
                        }}
                        className={`flex-1 ${fieldClass}`}
                      />
                      <button
                        type="button"
                        data-testid="confirm-folder-rename"
                        onClick={() => folderId && void renameFolder(folderId, folderRenameDraft)}
                        className={itemBtnClass(true)}
                      >
                        Save
                      </button>
                      <button type="button" data-testid="cancel-folder-rename" onClick={() => setRenamingFolderId(null)} className={itemBtnClass(false)}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                  <SidebarMenuButton
                    data-testid="folder-row"
                    data-folder-id={f.folderId ?? ''}
                    aria-pressed={inUnread && selectedFolder === key}
                    isActive={inUnread && selectedFolder === key}
                    tooltip={f.folderName || 'Unsorted'}
                    title={f.folderName || 'Unsorted'}
                    // Drop target: dragging a feed onto a folder moves it there.
                    className={`pl-7 ${dragOverKey === key ? 'ring-2 ring-inset ring-sidebar-ring' : ''}`}
                    onDragOver={(e) => onFeedDragOver(e, key)}
                    onDragLeave={() => setDragOverKey((k) => (k === key ? null : k))}
                    onDrop={() => onFeedDrop(f.folderId, key)}
                    onClick={() => {
                      onSelectScope({ feed: null, folder: key })
                      closeDrawerInto('unread')
                    }}
                  >
                    {/* Folder icon only in the collapsed icon rail — when
                        expanded the chevron toggle (below) takes the leading
                        slot; a text-only rail row would clip to one char. */}
                    <Folder className="hidden group-data-[collapsible=icon]:block" />
                    <span className="min-w-0 flex-1 truncate text-[0.68rem] font-semibold uppercase tracking-[0.06em]">{f.folderName || 'Unsorted'}</span>
                    {/* In-flow count reserves its own column, so a long folder
                        name ellipsizes before it regardless of digit count. On a
                        real folder it crossfades with the kebab on hover (item 2),
                        mirroring the feed rows; Unsorted keeps its count always. */}
                    {f.folderUnread > 0 && (
                      <span
                        data-testid="folder-unread-count"
                        className={`shrink-0 text-xs tabular-nums text-sidebar-foreground/70${
                          hasFolderMenu ? ' transition-opacity group-hover/folder:opacity-0' : ''
                        }${hasFolderMenu && folderMenuOpenId === folderId ? ' opacity-0' : ''}`}
                      >
                        {f.folderUnread}
                      </span>
                    )}
                  </SidebarMenuButton>
                  {/* Chevron collapse/expand toggle (AC 15 + approved design):
                      a separate control from the folder button so clicking the
                      row filters the reading view while the chevron folds the
                      feed list. Hidden in the icon rail (folders show as icons
                      there and their feeds are always rendered). */}
                  <button
                    type="button"
                    data-testid="folder-toggle"
                    aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${f.folderName || 'Unsorted'}`}
                    aria-expanded={isOpen}
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleFolderOpen(key)
                    }}
                    className="absolute left-1 top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-md text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground group-data-[collapsible=icon]:hidden"
                  >
                    <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                  </button>
                  {/* reader-v4 item 2: per-folder kebab (rename + delete),
                      mirroring the feed context menu. Real folders only. */}
                  {canEditTree && folderId && (
                    <DropdownMenu onOpenChange={(open) => setFolderMenuOpenId(open ? folderId : null)}>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          data-testid="folder-row-menu-trigger"
                          data-folder-id={folderId}
                          aria-label={`Manage ${f.folderName || 'folder'}`}
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-1 top-1.5 flex h-5 w-5 items-center justify-center rounded-md text-sidebar-foreground/70 opacity-0 transition-opacity hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:opacity-100 group-hover/folder:opacity-100 data-[state=open]:opacity-100 group-data-[collapsible=icon]:hidden"
                        >
                          <MoreVertical className="h-3.5 w-3.5" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52" onClick={(e) => e.stopPropagation()} onCloseAutoFocus={(e) => e.preventDefault()}>
                        <div className="mb-1 border-b border-border px-2 pb-2 pt-1">
                          <p className="truncate text-[0.8rem] font-semibold text-foreground">{f.folderName || 'Unsorted'}</p>
                          <p className="text-[0.72rem] text-muted-foreground">{f.folderUnread ? `${f.folderUnread} unread` : 'All read'}</p>
                        </div>
                        <DropdownMenuItem
                          data-testid="rename-folder"
                          onSelect={() => {
                            setFolderRenameDraft(f.folderName || '')
                            setRenamingFolderId(folderId)
                          }}
                        >
                          <Pencil /> Rename…
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          data-testid="delete-folder"
                          className="text-destructive focus:text-destructive"
                          onSelect={() => void deleteFolder(folderId, f.folderName || 'Unsorted')}
                        >
                          <Trash2 /> Delete folder
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                    </>
                  )}
                  {(isOpen || sidebarCollapsed) && f.feeds.length > 0 && (
                  <SidebarMenuSub>
                    {f.feeds.map((feed) =>
                      renamingSubId === feed.subscriptionId ? (
                        <SidebarMenuSubItem key={feed.feedId}>
                          <div className="flex items-center gap-1.5 px-1 py-1">
                            <input
                              autoFocus
                              data-testid="rename-input"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void renameFeed(feed.subscriptionId, renameDraft)
                                if (e.key === 'Escape') setRenamingSubId(null)
                              }}
                              className={`flex-1 ${fieldClass}`}
                            />
                            <button
                              type="button"
                              data-testid="confirm-rename"
                              onClick={() => void renameFeed(feed.subscriptionId, renameDraft)}
                              className={itemBtnClass(true)}
                            >
                              Save
                            </button>
                            <button type="button" data-testid="cancel-rename" onClick={() => setRenamingSubId(null)} className={itemBtnClass(false)}>
                              Cancel
                            </button>
                          </div>
                        </SidebarMenuSubItem>
                      ) : newFolderSubId === feed.subscriptionId ? (
                        <SidebarMenuSubItem key={feed.feedId}>
                          <div className="flex items-center gap-1.5 px-1 py-1">
                            <input
                              autoFocus
                              data-testid="new-folder-input"
                              placeholder="New folder name"
                              value={newFolderDraft}
                              onChange={(e) => setNewFolderDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void createFolderAndMove(feed.subscriptionId, newFolderDraft)
                                if (e.key === 'Escape') setNewFolderSubId(null)
                              }}
                              className={`flex-1 ${fieldClass}`}
                            />
                            <button
                              type="button"
                              data-testid="confirm-new-folder"
                              onClick={() => void createFolderAndMove(feed.subscriptionId, newFolderDraft)}
                              className={itemBtnClass(true)}
                            >
                              Create
                            </button>
                            <button type="button" data-testid="cancel-new-folder" onClick={() => setNewFolderSubId(null)} className={itemBtnClass(false)}>
                              Cancel
                            </button>
                          </div>
                        </SidebarMenuSubItem>
                      ) : (
                        <SidebarMenuSubItem key={feed.feedId} className="group/feed relative">
                          <SidebarMenuSubButton asChild isActive={inUnread && selectedFeed === feed.feedId}>
                            <button
                              type="button"
                              data-testid="feed-row"
                              data-feed-id={feed.feedId}
                              title={feed.feedTitle}
                              // w-full: a native <button> is fit-content even with
                              // display:flex, so without this the row shrinks to its
                              // content and flex-1 has no space to push the count to
                              // a clean right-aligned column. text-left: a native
                              // <button> defaults to text-align:center, which centers
                              // the flex-1 title in its column once the row is full width.
                              className="w-full text-left"
                              // Drag a feed onto a folder to move it (or onto "All"
                              // to ungroup). Payload goes in the ref so onDrop reads
                              // it synchronously.
                              // ⚠ `draggable` IS PART OF THE TREE-MUTATION SURFACE
                              // the capability turns off. It is named in the flag's
                              // definition alongside the kebab, and it is exactly
                              // the half that stayed live on the superseded branch
                              // when the code matched a narrower definition than the
                              // flag's. A drag that cannot land is worse than no
                              // drag: the row follows the finger and then nothing
                              // happens.
                              draggable={canEditTree}
                              onDragStart={(e) => {
                                if (!canEditTree) return
                                if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
                                draggingFeedRef.current = { subscriptionId: feed.subscriptionId, folderKey: key }
                              }}
                              onDragEnd={() => {
                                draggingFeedRef.current = null
                                setDragOverKey(null)
                              }}
                              onClick={() => {
                                onSelectScope({ feed: feed.feedId, folder: null })
                                closeDrawerInto('unread')
                              }}
                            >
                              {feed.faviconUrl && !faviconErrorIds.has(feed.feedId) ? (
                                <img
                                  data-testid="feed-favicon"
                                  src={feed.faviconUrl}
                                  alt=""
                                  width={16}
                                  height={16}
                                  className="h-4 w-4 shrink-0 rounded-sm object-contain"
                                  onError={() =>
                                    setFaviconErrorIds((prev) => {
                                      const next = new Set(prev)
                                      next.add(feed.feedId)
                                      return next
                                    })
                                  }
                                />
                              ) : (
                                <Rss data-testid="feed-favicon-fallback" className="h-4 w-4 shrink-0 text-sidebar-foreground/60" aria-hidden />
                              )}
                              {/* Title takes the free space and ellipsizes; the
                                  count sits in its own in-flow column so any
                                  digit width (10, 104, 436…) is reserved and the
                                  whole row (title + count) is one highlight of
                                  equal length. title= gives the full name on hover. */}
                              <span className="min-w-0 flex-1 truncate">{feed.feedTitle}</span>
                              {/* Unread count crossfades with the "..." menu trigger
                                  on hover (AC 16). It stays in flow at opacity-0
                                  when hidden (not display:none), so the row width
                                  never shifts. Driven by `group-hover/feed` +
                                  `feedMenuOpenId`, NOT `:focus`/`:focus-within`:
                                  Radix refocuses the trigger on menu close, which
                                  with focus-based CSS left the count stuck hidden;
                                  `onCloseAutoFocus` below cancels that refocus. */}
                              {/* The health mark rides the SAME crossfade as
                                  the count, and that is the point: it sits in
                                  the space the "..." trigger takes over on
                                  hover, so a mark that stayed lit would
                                  collide with it. The row's accessible name
                                  carries the meaning either way, and that is
                                  not hover-dependent. */}
                              {feed.failing && (
                                <FailingMark
                                  className={`transition-opacity group-hover/feed:opacity-0 ${
                                    feedMenuOpenId === feed.feedId ? 'opacity-0' : ''
                                  }`}
                                />
                              )}
                              <span
                                data-testid="feed-unread-count"
                                className={`shrink-0 text-xs tabular-nums text-sidebar-foreground/70 transition-opacity group-hover/feed:opacity-0 ${
                                  feedMenuOpenId === feed.feedId ? 'opacity-0' : ''
                                }`}
                              >
                                {feed.unreadCount}
                              </span>
                            </button>
                          </SidebarMenuSubButton>
                          {/* The FEED kebab: rename, move, unsubscribe, refresh
                              feed. Named in `folderEditing`'s definition, and the
                              half that stayed live on the superseded branch. */}
                          {canEditTree && (
                          <DropdownMenu onOpenChange={(open) => setFeedMenuOpenId(open ? feed.feedId : null)}>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                data-testid="feed-row-menu-trigger"
                                aria-label={`Manage ${feed.feedTitle}`}
                                onClick={(e) => e.stopPropagation()}
                                className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-sidebar-foreground/70 opacity-0 transition-opacity hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:opacity-100 group-hover/feed:opacity-100 data-[state=open]:opacity-100 group-data-[collapsible=icon]:hidden"
                              >
                                <MoreVertical className="h-3.5 w-3.5" />
                              </button>
                            </DropdownMenuTrigger>
                            {/* FeedContextMenu (Claude Design revision): a header
                                row (favicon + name + unread) above the actions,
                                grouped Open/Refresh, Rename/Move/Copy-URL,
                                Unsubscribe. "Mark all as read" and "Mute feed" from
                                that design are deliberately NOT wired here — the
                                former is Step 6's real bulk-mark build, the latter
                                has no AC or data model backing it (flagged to Nick,
                                not invented). */}
                            <DropdownMenuContent
                              align="end"
                              className="w-56"
                              onClick={(e) => e.stopPropagation()}
                              onCloseAutoFocus={(e) => e.preventDefault()}
                            >
                              <div className="mb-1 flex items-center gap-2.5 border-b border-border px-2 pb-2 pt-1">
                                {feed.faviconUrl ? (
                                  <img src={feed.faviconUrl} alt="" width={20} height={20} className="h-5 w-5 shrink-0 rounded-sm object-contain" />
                                ) : (
                                  <Rss className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                                )}
                                <div className="min-w-0">
                                  <p className="truncate text-[0.8rem] font-semibold text-foreground">{feed.feedTitle}</p>
                                  <p className="text-[0.72rem] text-muted-foreground">
                                    {feed.unreadCount ? `${feed.unreadCount} unread` : 'All read'}
                                  </p>
                                </div>
                              </div>
                              {/* ⚠ THE ONE KEBAB ITEM THAT CLOSES THE DRAWER,
                                  and the rule that picks it is what the
                                  affordance MEANS, not which handler it calls.
                                  "Open feed" is the row's own click written out
                                  as a menu label: it promises to take the reader
                                  to that feed's river, and on a phone that river
                                  is underneath the drawer. Leaving the drawer up
                                  would scope the surface behind a scrim nobody
                                  asked to keep, which is the exact state AC 19
                                  exists to prevent.

                                  Every other item in both kebabs stays put,
                                  including the ones that change data. Rename,
                                  Move, Copy feed URL, Refresh now, Unsubscribe
                                  and Delete folder all act ON the tree, and the
                                  tree is what the drawer is showing, so their
                                  result is visible exactly where the reader
                                  already is. The kebab TRIGGERS never close it
                                  either: opening a menu is not arriving
                                  somewhere. */}
                              <DropdownMenuItem
                                data-testid="open-feed"
                                onSelect={() => {
                                  onSelectScope({ feed: feed.feedId, folder: null })
                                  closeDrawerInto('unread')
                                }}
                              >
                                <BookOpen /> Open feed
                              </DropdownMenuItem>
                              <DropdownMenuItem data-testid="refresh-feed-row" onSelect={() => void refreshFeed(feed.feedId)}>
                                <RefreshCw /> Refresh now
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                data-testid="rename-feed"
                                onSelect={() => {
                                  setRenamingSubId(feed.subscriptionId)
                                  setRenameDraft(feed.feedTitle)
                                }}
                              >
                                <Pencil /> Rename…
                              </DropdownMenuItem>
                              <DropdownMenuSub>
                                <DropdownMenuSubTrigger data-testid="move-folder-trigger">
                                  <Folder /> Move to folder…
                                </DropdownMenuSubTrigger>
                                <DropdownMenuSubContent>
                                  <DropdownMenuItem
                                    data-testid="move-folder-new"
                                    onSelect={() => {
                                      setNewFolderDraft('')
                                      setNewFolderSubId(feed.subscriptionId)
                                    }}
                                  >
                                    <FolderPlus /> New folder…
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    data-testid="move-folder-option"
                                    data-folder-id=""
                                    onSelect={() => void moveFeed(feed.subscriptionId, null)}
                                  >
                                    Ungrouped
                                  </DropdownMenuItem>
                                  {allFolders.map((fo) => (
                                    <DropdownMenuItem
                                      key={fo.id}
                                      data-testid="move-folder-option"
                                      data-folder-id={fo.id}
                                      onSelect={() => void moveFeed(feed.subscriptionId, fo.id)}
                                    >
                                      {fo.name}
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuSubContent>
                              </DropdownMenuSub>
                              <DropdownMenuItem
                                data-testid="copy-feed-url"
                                onSelect={() => {
                                  void navigator.clipboard.writeText(feed.feedUrl)
                                  setManageNote('Feed URL copied.')
                                }}
                              >
                                <Copy /> Copy feed URL
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                data-testid="unsubscribe-feed"
                                className="text-destructive focus:text-destructive"
                                onSelect={() => void unsubscribe(feed.subscriptionId, feed.feedId)}
                              >
                                <Trash2 /> Unsubscribe
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                          )}
                        </SidebarMenuSubItem>
                      ),
                    )}
                  </SidebarMenuSub>
                  )}
                </SidebarMenuItem>
              )
            })}
          </SidebarMenu>
          {manageNote && (
            <p role="status" className="mt-1 px-2 text-[0.72rem] text-muted-foreground">
              {manageNote}
            </p>
          )}
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          {footerItems.map((item) => (
            <HostNavRow key={item.key} item={item} />
          ))}
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
