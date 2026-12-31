import { createServerFn } from '@tanstack/react-start'

import { coerceLayout } from '@/app/_frontend/reader/shared'
import type { ReadScope, ResolvedScope } from '@/lib/readScope'
import { UNGROUPED_FOLDER } from '@/lib/ungroupedFolder'
import type { SummaryFolder, SummaryItem } from '@/lib/unreadSummary'

// Reader SSR bootstrap. Runs server-side in the /reader route loader and bakes
// the FIRST PAINT's data into the SSR output: the theme override (users.theme,
// so no client theme script / no flash), the initial unread summary (folders +
// counts + the item list), and the full owned-folder list (incl. empty
// folders the summary omits). Before this, the reader hydrated an empty shell
// and fetched all of it client-side, producing the "Loading…" + bare-sidebar
// layout-shift flash on refresh (AC 24). The client still revalidates on mount,
// so this data is the initial paint, not the source of truth.
//
// The list is only the START of it (riverbed#125): on a slow connection a page with
// the whole list took longer to answer the first tap. The rest comes with that
// revalidation.
//
// v3 (AC 1-4): the loader passes the URL's ?feed / ?folder scope through here so
// the first paint is the SCOPED list, not All (scope survives refresh with no
// All-flash). The sidebar's folders + counts are ALWAYS the unscoped summary
// (navigation doesn't change them), so a scoped seed keeps last-known folders
// and totalUnread and only swaps `items` for the scoped set. An invalid/unowned
// scope id is ignored (falls back to All, no error) — the returned `scope`
// reports the EFFECTIVE scope so the client initializes to match.
const SEED_ITEMS = 100

type ReaderBootstrap = {
  themeOverride: 'dark' | 'light' | null
  // SSR-seeded reading prefs so the FIRST paint uses the user's real layout +
  // density (not the defaults), avoiding a density/layout snap-back on refresh.
  layout: 'list' | 'grid' | null
  density: 'condensed' | 'comfortable' | 'full' | null
  defaultMode: 'river' | 'triage' | null
  // `cut` says that `items` is only the start of the list. Everything else here
  // describes the full one.
  unread: { folders: SummaryFolder[]; items: SummaryItem[]; totalUnread: number; cut: boolean } | null
  // The first probe cursor, issued here so the client never invents one from its
  // own clock (which skews against the server clock that mints `createdAt`).
  // Null only when unauthenticated, where there is no reader to poll.
  cursor: string | null
  // The window floor that goes WITH that cursor (see `listWindowFloor`).
  //
  // Both halves come from the UNSCOPED summary, so they are a matched pair with
  // each other — but on a SCOPED seed the rendered list is the scoped read, and
  // this floor therefore describes the river's window rather than the window of
  // the list on screen. Stated because it is not what you would assume: with more
  // than 500 total unread and a scope whose items all sit below the river's floor,
  // an arrival in that scope is displayable while this floor would exclude it.
  //
  // Left as is rather than scoped, because scoping the floor without scoping the
  // cursor would pair a floor from one read with a cursor from another, which is
  // the mismatch the floor exists to prevent — and the cursor is deliberately
  // unscoped so it cannot move backwards on a scope change. The exposure is
  // bounded to the gap before `loadUnread()` runs on mount, which replaces both
  // halves together within milliseconds and long before the first probe at 120s.
  windowFloor: string | null
  allFolders: { id: string; name: string }[]
  // The EFFECTIVE reading scope the seed used, after validating the requested
  // ?feed/?folder against the user's owned feeds/folders. Both null = All.
  scope: ResolvedScope
}

export const getReaderBootstrapFn = createServerFn({ method: 'GET' })
  .validator((input?: ReadScope) => input ?? {})
  .handler(async ({ data }): Promise<ReaderBootstrap> => {
    const { getRequest } = await import('@tanstack/react-start/server')
    const { authenticateAppRoute } = await import('@/lib/appRouteAuth')

    const auth = await authenticateAppRoute(getRequest())
    // This is a server function, not a route, so the shared 401 is discarded and
    // an EMPTY seed is returned instead. Unauthenticated should not reach the
    // reader, but stay defensive: theme falls back to the CSS
    // `prefers-color-scheme` path, and the client fetch handles data as before.
    if (auth instanceof Response)
      return { themeOverride: null, layout: null, density: null, defaultMode: null, unread: null, allFolders: [], scope: { feed: null, folder: null }, cursor: null, windowFloor: null }
    const { payload, user, req } = auth

    const themeVal = 'theme' in user ? user.theme : null
    const themeOverride = themeVal === 'light' || themeVal === 'dark' ? themeVal : null
    const layoutVal = 'layout' in user ? user.layout : null
    // Through `coerceLayout`, so this seed can never name a layout the reader
    // cannot render. A stored value outside the union becomes null here and the
    // reader falls back to its own default.
    const layout = coerceLayout(layoutVal)
    const densityVal = 'density' in user ? user.density : null
    const density = densityVal === 'condensed' || densityVal === 'comfortable' || densityVal === 'full' ? densityVal : null
    const modeVal = 'defaultMode' in user ? user.defaultMode : null
    const defaultMode = modeVal === 'river' || modeVal === 'triage' ? modeVal : null

    const { computeUnreadSummary } = await import('@/lib/unreadSummary')

    // Feed and folder are mutually exclusive, and a named feed wins.
    const reqFeed = data.feed || null
    const reqFolder = reqFeed ? null : data.folder || null

    // The summary is always the unscoped one: it carries the sidebar's folder
    // grouping + counts + the All item river, which are scope-independent. The
    // requested scope's list rides along as `listScopeItems`, so a scoped URL
    // costs one more list query and not a second summary.
    const [foldersRes, summary] = await Promise.all([
      payload.find({
        collection: 'folders',
        where: { user: { equals: user.id } },
        sort: 'name',
        depth: 0,
        pagination: false,
        overrideAccess: false,
        req,
      }),
      computeUnreadSummary({ payload, req, user, listScope: { feed: reqFeed, folder: reqFolder } }),
    ])
    const allFolders = foldersRes.docs.map((d) => ({ id: String(d.id), name: d.name }))
    const base = 'folders' in summary ? summary : { folders: [], items: [], totalUnread: 0 }

    // Validate the requested scope against what the user actually owns. An
    // unowned/unknown id is ignored (→ All), so a stale ?feed/?folder never
    // surfaces an error (AC 4).
    let effFeed: string | null = null
    let effFolder: string | null = null
    if (reqFeed) {
      const owned = base.folders.some((f) => f.feeds.some((fe) => fe.feedId === reqFeed))
      if (owned) effFeed = reqFeed
    } else if (reqFolder) {
      if (reqFolder === UNGROUPED_FOLDER || allFolders.some((f) => f.id === reqFolder)) effFolder = reqFolder
    }

    // Scoped seed: swap in the scope's items but keep the unscoped folders +
    // totalUnread for the sidebar. The list comes from the SAME query the
    // client's /app-reader/unread endpoint runs for this scope, so the seed is the
    // start of what the mount revalidation brings, with no reconcile flash.
    const scopeItems = 'listScopeItems' in base ? base.listScopeItems : undefined
    const items = effFeed || effFolder ? (scopeItems ?? []) : base.items
    // The cursor comes from the UNSCOPED summary even when the seed is scoped.
    // Scoping the cursor would make it move backwards on every scope change:
    // a narrow scope's newest `createdAt` is older than the river's, so the next
    // probe would re-report arrivals the user had already been shown in All.
    const cursor = 'cursor' in base ? base.cursor : new Date().toISOString()
    // The floor comes from the SAME summary as the cursor, always. The two are a
    // matched pair describing one read — a floor from the scoped summary against
    // an unscoped cursor would bound the probe by a window the cursor never came
    // from, which is the mismatch the floor exists to close.
    const windowFloor = 'windowFloor' in base ? base.windowFloor : null

    const unread = {
      folders: base.folders,
      items: items.slice(0, SEED_ITEMS),
      totalUnread: base.totalUnread,
      cut: items.length > SEED_ITEMS,
    }

    return { themeOverride, layout, density, defaultMode, unread, allFolders, scope: { feed: effFeed, folder: effFolder }, cursor, windowFloor }
  })
