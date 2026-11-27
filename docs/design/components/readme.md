# Riverbed

Design system for Riverbed — an RSS reader that saves what you keep to your own markdown vault. Identity: **blue is the water** (river — navigation, primary actions), **ember is the earth** (the bed, and the one warm point reserved for the save-with-why keep gesture). Light-first with a fully designed dark mode. See `brief.md` for the token source of truth.

## Foundation
- `styles.css` — light (`:root`) + dark (`[data-theme='dark']`) tokens, radius/spacing scale, type stack (Geist Sans chrome, Source Serif 4 reading, Geist Mono), focus-visible ring, reduced-motion.

## Components
- **Sidebar** — feed navigation rail: header (logo, account, collapse toggle beside it), Smart Feeds (Today / All Unread / Starred), a Library group (Recently Read + Outbox), a collapsible folders→feeds tree with favicon chips and per-feed/per-folder unread counts, the river→ember "current" marker on the active row, collapse-to-icons mode, footer primary Add Feed + Manage/Settings, and a density switcher (condensed / comfortable / full).
- **AddFeedDialog** — add-feed modal with two paths: **By URL** (live feed discovery preview + destination-folder pick) and **Import OPML** (drop an .opml, then map each source folder group to a Riverbed folder — existing, new, or top level — at import time).
- **ManageFeedsPanel** — the `/feeds` surface: every feed with folder membership, search, folder/A–Z grouping, per-feed rename/move/refresh/unsubscribe, per-feed status (ok/refreshing/error) and unread counts, a Refresh-all action, and a bulk action bar (multi-select → move/unsubscribe).
- **FolderReadingView** — folder/feed/smart reading river: scope header with total unread, per-feed unread breakdown chips (click to filter within a folder), unread-only toggle, an actions slot (refresh / mark-all), and content-sized article rows that grow to fit title + excerpt across condensed/comfortable/full density.
- **RefreshMarkControls** — refresh + mark-all-read controls in two interaction models shown side by side to choose between: **confirm-dialog** (mark-all gated by a confirmation) and **immediate + undo** (applies instantly with a 6-second Undo toast). Includes the refreshing spinner state. **Decided 2026-07-20: build immediate+undo first**; the binding choice for AC 21 is still Nick's call on his real data.
- **OutboxView** — pending vs. synced saves with the captured **why-line** visible on every item, per-item state (pending / syncing / synced / error), destination, filter tabs (All / Pending / Synced), Sync-now, and retry on failed syncs. **Decided 2026-07-20: build the richer sync-state model** — Step 7 extends `Saves` with an error field + retry endpoint so this is real, not decorative.
