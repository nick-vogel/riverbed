import React, { useEffect, useMemo, useRef, useState } from 'react'

import type { Domain, Feed, Subscription } from '../../payload-types'
import { moveSubscriptionFolder, refreshFeedNow, renameSubscription, unsubscribeFeed } from '../../lib/feedManageActions'
import { asVoidHandler } from '../../lib/asVoidHandler'
import { isFeedFailing } from '../../lib/feedHealth'
import { REFRESH_REDDIT_NOTICE, throttledNoticeFor } from '../../lib/feedScheduleCopy'
import { isRedditUrl } from '../../lib/redditHostClass'
import { FailingMark } from './FailingMark'
import type { FolderOption } from './reader/adapter'
import { EmptyState } from './reader/EmptyState'
import { FeedIcon } from './reader/FeedIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

// Manage Feeds panel (AC 16): every feed with its folder membership, search,
// folder/A-Z grouping, per-feed rename/move/refresh/unsubscribe, and unread
// counts. Rendered TWO ways: `embedded` in the reader's main pane (the primary
// path — the sidebar stays, Nick 2026-07-22) and standalone on the /feeds route.
// Deliberately out of scope (not in AC 16's verify): bulk multi-select and a
// "refresh all" action.

// The fields each read asks for. The types below come from the same lists, so a field
// that is used and not asked for does not compile. An optional field that a helper takes
// is the exception: `scripts/gate-reddit-manage-state.mjs` covers `rateLimitedAt`.
const SUB_FIELDS = ['title', 'folder', 'feed'] as const satisfies (keyof Subscription)[]
const FEED_FIELDS = ['title', 'url', 'siteUrl', 'domain', 'consecutiveFailures', 'rateLimitedAt'] as const satisfies (keyof Feed)[]
const only = (param: string, fields: readonly string[]) => fields.map((field) => `&${param}[${field}]=true`).join('')
// `limit=0` is every row. This list has no paging, so a cap would hide feeds.
const SUBS_READ =
  '/api/subscriptions?limit=0&depth=2&sort=-createdAt' +
  only('select', SUB_FIELDS) +
  only('populate[feeds]', FEED_FIELDS) +
  only('populate[folders]', ['name']) +
  // Payload builds `url` from `filename`, and answers null when that was not read.
  only('populate[domains]', ['url', 'filename'])
const FOLDERS_READ = `/api/folders?limit=0&depth=0&sort=name${only('select', ['name'])}`

type SubFeed = Pick<Feed, 'id' | Exclude<(typeof FEED_FIELDS)[number], 'domain'>> & {
  domain?: string | null | Pick<Domain, 'id' | 'url'>
}
type Sub = Pick<Subscription, 'id' | 'title'> & { folder?: string | null | FolderOption; feed: SubFeed }

/** An edit made here and saved, for the reader to show in its sidebar. */
export type FeedEdit = { subscriptionId: string } & ({ title: string } | { folder: FolderOption | null } | { leftFeedId: string })

type GroupBy = 'folder' | 'flat'

const selectClass =
  'h-8 rounded-md border border-input bg-background px-2 text-[0.8rem] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'

const folderIdOf = (s: Sub) => (s.folder && typeof s.folder === 'object' ? s.folder.id : (s.folder ?? null))

function displayTitle(sub: Sub): string {
  return sub.title || sub.feed?.title || sub.feed?.url || 'Untitled feed'
}

function faviconUrlOf(sub: Sub): string | null {
  const domain = sub.feed?.domain
  return domain && typeof domain === 'object' ? (domain.url ?? null) : null
}

export function ManageFeedsPanel({ embedded = false, onChanged }: { embedded?: boolean; onChanged?: (edit?: FeedEdit) => void }) {
  const [subs, setSubs] = useState<Sub[]>([])
  const [folders, setFolders] = useState<FolderOption[]>([])
  const [unreadByFeed, setUnreadByFeed] = useState<Map<string, number> | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [groupBy, setGroupBy] = useState<GroupBy>('folder')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [refreshingFeedId, setRefreshingFeedId] = useState<string | null>(null)
  // AC 16a. Separate from `error`: a Reddit feed's Refresh did not fail, it
  // deliberately did not fetch, and rendering that through the destructive
  // error paragraph would say the opposite of what it means. A refresh refused for
  // coming too soon (429) is told here for the same reason.
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null)

  const latestRead = useRef(0)
  const refresh = async () => {
    const read = ++latestRead.current
    setLoadFailed(false)
    try {
      const [subsRes, foldersRes, unreadJson] = await Promise.all([
        fetch(SUBS_READ, { credentials: 'include' }),
        fetch(FOLDERS_READ, { credentials: 'include' }),
        fetch('/app-reader/unread?counts=only', { credentials: 'include' })
          .then((res) => (res.ok ? res.json() : null))
          .catch(() => null),
      ])
      if (subsRes.status === 401 || subsRes.status === 403) {
        window.location.href = '/login'
        return
      }
      // An error body has no `docs`, so reading it would show an empty list.
      if (!subsRes.ok || !foldersRes.ok) throw new Error('a feed list read was refused')
      const subsJson = await subsRes.json()
      const foldersJson = await foldersRes.json()
      if (read !== latestRead.current) return
      setSubs(subsJson?.docs ?? [])
      setFolders(foldersJson?.docs ?? [])
      const byFeed = new Map<string, number>()
      for (const folder of unreadJson?.folders ?? []) {
        for (const feed of folder.feeds ?? []) byFeed.set(feed.feedId, feed.unreadCount)
      }
      setUnreadByFeed(unreadJson ? byFeed : null)
      setLoaded(true)
    } catch {
      if (read === latestRead.current) setLoadFailed(true)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  // After any mutation, reload the panel AND let the host (the reader) show it. The
  // host goes first, so two edits reach it in the order the server answered them.
  const reload = async (edit?: FeedEdit) => {
    onChanged?.(edit)
    await refresh()
  }

  // Each action starts by clearing what the last one said.
  const clearMessages = () => {
    setError(null)
    setRefreshNotice(null)
  }

  // A dropped request rejects, and to the person that is the same failure as a
  // refused one. It is caught here and not in `feedManageActions`: the reader's
  // folder Undo needs the rejection to tell the two apart.
  const rename = async (subId: string, title: string) => {
    clearMessages()
    const ok = await renameSubscription(subId, title).catch(() => false)
    if (!ok) {
      setError('Rename did not save. Try again.')
      return
    }
    setRenamingId((open) => (open === subId ? null : open))
    const sub = subs.find((s) => s.id === subId)
    await reload(sub && { subscriptionId: subId, title: displayTitle({ ...sub, title: title.trim() }) })
  }

  const latestMove = useRef(new Map<string, number>())
  const move = async (subId: string, folderId: string | null) => {
    clearMessages()
    const nth = (latestMove.current.get(subId) ?? 0) + 1
    latestMove.current.set(subId, nth)
    const ok = await moveSubscriptionFolder(subId, folderId).catch(() => false)
    if (!ok && latestMove.current.get(subId) === nth) setError('Move did not save. Try again.')
    if (ok) await reload({ subscriptionId: subId, folder: folders.find((f) => f.id === folderId) ?? null })
  }

  const doRefresh = async (feedId: string) => {
    clearMessages()
    setRefreshingFeedId(feedId)
    const result = await refreshFeedNow(feedId).catch(() => ({ ok: false, refreshDenied: false }))
    setRefreshingFeedId(null)
    if (result.refreshDenied) setRefreshNotice('This feed was checked a moment ago. Try again in a few minutes.')
    else if (!result.ok) setError('Refresh did not complete.')
    // AC 16a, the second of the two surfaces Phase 2 excluded. A message on only
    // one of them leaves the other silently dead, which is the whole defect this
    // step closes.
    //
    // Derived CLIENT-SIDE from the feed's host, not from the response. The
    // endpoint returns `ok: true` for a Reddit feed (it did nothing, and doing
    // nothing on purpose is not a failure), so the response alone cannot
    // distinguish "fetched and found nothing" from "deliberately did not
    // fetch". The host can, and this panel already holds the feed doc.
    //
    // Read from the CURRENT `subs`, before `reload()` replaces them, so the
    // lookup cannot miss on a feed the reload happens to reorder or drop.
    const url = subs.find((s) => String(s.feed?.id) === feedId)?.feed?.url
    if (result.ok && url && isRedditUrl(url)) setRefreshNotice(REFRESH_REDDIT_NOTICE)
    await reload()
  }

  const leaving = useRef(new Set<string>())
  const unsubscribe = async (id: string) => {
    if (leaving.current.has(id)) return
    leaving.current.add(id)
    clearMessages()
    const feedId = subs.find((s) => s.id === id)?.feed?.id
    const ok = await unsubscribeFeed(id).catch(() => false)
    if (ok) await reload(feedId === undefined ? undefined : { subscriptionId: id, leftFeedId: String(feedId) })
    else {
      leaving.current.delete(id)
      setError('Unsubscribe did not complete. Try again.')
    }
  }

  const q = query.trim().toLowerCase()
  const visible = useMemo(
    () =>
      subs.filter((s) => {
        if (!q) return true
        const title = displayTitle(s).toLowerCase()
        const siteUrl = (s.feed?.siteUrl || s.feed?.url || '').toLowerCase()
        return title.includes(q) || siteUrl.includes(q)
      }),
    [subs, q],
  )

  const folderName = (folderId: string | null) => folders.find((f) => f.id === folderId)?.name ?? 'Top level'

  const folderIds = new Set(folders.map((f) => f.id))
  /** The folder a feed is listed in. A feed whose folder is unknown is at the top level. */
  const listedFolderOf = (s: Sub) => {
    const id = folderIdOf(s)
    return id !== null && folderIds.has(id) ? id : null
  }

  const subRow = (s: Sub) => {
    const folderId = listedFolderOf(s)
    const feedId = String(s.feed?.id)
    const throttledNotice = throttledNoticeFor(s.feed)
    return (
      <li key={s.id} data-testid="sub-row" data-feed-id={feedId} className="border-b border-border py-3">
        {renamingId === s.id ? (
          <div className="flex items-center gap-2">
            <Input
              autoFocus
              data-testid="rename-input"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onKeyDown={(e) => {
                // An input method uses these keys to accept or drop a candidate. Some
                // browsers end composition before the key arrives, and 229 marks that key.
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') void rename(s.id, renameDraft)
                if (e.key === 'Escape') setRenamingId(null)
              }}
              className="flex-1"
            />
            <Button type="button" size="sm" data-testid="confirm-rename" onClick={() => void rename(s.id, renameDraft)}>
              Save
            </Button>
            <Button type="button" size="sm" variant="outline" data-testid="cancel-rename" onClick={() => setRenamingId(null)}>
              Cancel
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <FeedIcon src={faviconUrlOf(s)} />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-semibold text-foreground">{displayTitle(s)}</span>
                {/* THIS SURFACE IS NOT OPTIONAL (AC 38). A feed with no unread
                    items has no sidebar row at all, so for a dead feed that has
                    been read to zero this is the ONLY place its mark can appear —
                    and it is the canonical complete list regardless. Derived
                    client-side from the feed doc this panel's existing `depth=2`
                    fetch already returns, through the SHARED predicate, so it
                    cannot drift from the sidebar's server-side verdict. The
                    whole doc is passed, not just the counter: the verdict reads
                    `rateLimitedAt` too, and narrowing it here would silently
                    disable rate-limit suppression on this surface alone. */}
                {isFeedFailing(s.feed) && <FailingMark />}
              </div>
              <div className="truncate text-[0.78rem] text-muted-foreground">{s.feed?.siteUrl || s.feed?.url}</div>
              {/* AC 14. A throttled feed reads as SCHEDULED, not broken. This
                  is the only surface that says so: AC 15 deliberately keeps the
                  sidebar and the scope strip clean, so a permanently blocked
                  subreddit is explained here or nowhere.

                  Never rendered alongside a FailingMark, and that is structural
                  rather than a coincidence to preserve: both derive from the
                  same `rateLimitedAt` through the same shared predicate, and a
                  live stamp makes `isFeedFailing` return false at the top of
                  the function. NO DATE (Gate A): the stamp is re-written daily
                  on a permanently blocked feed, so any "since" phrasing states
                  a start date that is false. */}
              {throttledNotice && (
                <p data-testid="feed-schedule-notice" className="mt-1 text-[0.78rem] text-muted-foreground">
                  {throttledNotice}
                </p>
              )}
            </div>
            {unreadByFeed && (
              <span data-testid="feed-unread-count" className="shrink-0 text-[0.8rem] tabular-nums text-muted-foreground">
                {unreadByFeed.get(feedId) ?? 0}
              </span>
            )}
            <select
              data-testid="move-folder-select"
              aria-label={`Move ${displayTitle(s)}`}
              value={folderId ?? ''}
              onChange={(e) => void move(s.id, e.target.value || null)}
              className={selectClass}
            >
              <option value="">Top level</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="rename-feed"
                aria-label={`Rename ${displayTitle(s)}`}
                onClick={() => {
                  setRenamingId(s.id)
                  setRenameDraft(displayTitle(s))
                }}
              >
                Rename
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="refresh-feed"
                aria-label={`Refresh ${displayTitle(s)}`}
                disabled={refreshingFeedId === feedId}
                onClick={() => void doRefresh(feedId)}
              >
                {refreshingFeedId === feedId ? 'Refreshing…' : 'Refresh'}
              </Button>
              <Button type="button" variant="outline" size="sm" data-testid="unsubscribe" onClick={() => void unsubscribe(String(s.id))}>
                Unsubscribe
              </Button>
            </div>
          </div>
        )}
      </li>
    )
  }

  let body: React.ReactNode
  if (groupBy === 'flat') {
    body = <ul className="m-0 list-none p-0">{[...visible].sort((a, b) => displayTitle(a).localeCompare(displayTitle(b))).map(subRow)}</ul>
  } else {
    const groupIds: (string | null)[] = [...folders.map((f) => f.id), null]
    body = (
      <>
        {groupIds.map((gid) => {
          const rows = visible.filter((s) => listedFolderOf(s) === gid)
          if (rows.length === 0) return null
          return (
            <div key={gid ?? '__top_level__'} data-testid="manage-folder-group">
              <p className="mb-1 mt-4 text-[0.72rem] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                {folderName(gid)} · {rows.length}
              </p>
              <ul className="m-0 list-none p-0">{rows.map(subRow)}</ul>
            </div>
          )
        })}
      </>
    )
  }

  const header = (
    <>
      <div className="mb-1 flex items-baseline justify-between">
        <h1 className="text-xl font-semibold text-foreground">Manage Feeds</h1>
        {loaded && (
          <p className="text-[0.8rem] text-muted-foreground">
            {subs.length} feed{subs.length === 1 ? '' : 's'} across {folders.length} folder{folders.length === 1 ? '' : 's'}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Input
          type="text"
          placeholder="Search feeds…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-testid="search-feeds"
          className="max-w-xs flex-1"
        />
        <div className="flex gap-1 rounded-md bg-muted p-1">
          <button
            type="button"
            data-testid="group-by-folder"
            aria-pressed={groupBy === 'folder'}
            onClick={() => setGroupBy('folder')}
            className={`rounded px-2.5 py-1 text-[0.75rem] font-medium ${groupBy === 'folder' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground'}`}
          >
            By folder
          </button>
          <button
            type="button"
            data-testid="group-by-az"
            aria-pressed={groupBy === 'flat'}
            onClick={() => setGroupBy('flat')}
            className={`rounded px-2.5 py-1 text-[0.75rem] font-medium ${groupBy === 'flat' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground'}`}
          >
            A–Z
          </button>
        </div>
      </div>
    </>
  )

  const content = (
    <>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {/* `role="status"`, not `role="alert"`, and muted rather than destructive.
          Nothing went wrong: the feed is on a once-daily contract and Refresh
          honoured it, or it was checked a moment ago. */}
      {refreshNotice && (
        <p role="status" data-testid="manage-refresh-notice" className="text-sm text-muted-foreground">
          {refreshNotice}
        </p>
      )}
      {loadFailed && loaded && (
        <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
          <span>Could not reload your feeds. This list may be out of date.</span>
          <Button type="button" size="sm" variant="outline" onClick={asVoidHandler(refresh)}>
            Try again
          </Button>
        </div>
      )}
      {loadFailed && !loaded ? (
        <EmptyState variant="error" compact title="Could not load your feeds." onAction={asVoidHandler(refresh)} />
      ) : !loaded ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : subs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No feeds yet. Use the Add feed button to subscribe.</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">No feeds match "{query}".</p>
      ) : (
        body
      )}
    </>
  )

  // Embedded: fills the reader's main pane — a fixed header + an internally
  // scrolling list, so it obeys the shell's single-scroll rule (no body scroll).
  if (embedded) {
    return (
      <div
        data-testid="manage-feeds-panel"
        // AC 30: picking "Manage feeds" in the mobile drawer closes it and puts
        // focus HERE, on the pane that row just opened. `-1` makes this a focus
        // DESTINATION without making it a Tab stop, so the Tab order through
        // the list below is unchanged. A container that is not programmatically
        // focusable swallows `.focus()` in silence, which is the whole reason
        // this attribute exists rather than the close alone being enough.
        //
        // ⚠ THE EMBEDDED FORM ONLY. The standalone `/feeds` `<main>` below
        // carries the same testid and gains nothing: no drawer exists on that
        // route, so making it focusable would change the Tab order with no
        // behaviour behind it. `ReaderHistoryView` and `ReaderOutboxView` carry
        // the same attribute for AC 19 and record the full argument, including
        // why `unread-list` stays a Tab stop instead of matching these.
        tabIndex={-1}
        className="flex min-h-0 flex-1 flex-col font-sans"
      >
        <div className="shrink-0 border-b border-border px-6 py-4">{header}</div>
        <div className="min-h-0 flex-1 overflow-auto px-6 pb-8 pt-2">{content}</div>
      </div>
    )
  }

  // Standalone /feeds route: a centered page with a link back to the reader.
  return (
    <main data-testid="manage-feeds-panel" className="mx-auto max-w-3xl px-4 py-8 font-sans">
      {header}
      <div className="mt-4">{content}</div>
      <p className="mt-8 text-sm">
        <a href="/reader" className="text-primary hover:underline">
          Back to reader
        </a>
      </p>
    </main>
  )
}
