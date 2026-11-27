# Riverbed

Design system for Riverbed — an RSS reader that saves what you keep to your own markdown vault. Identity: **blue is the water** (river — navigation, primary actions), **ember is the earth** (the bed, and the one warm point reserved for the save-with-why keep gesture). Light-first with a fully designed dark mode. See `brief.md` for the token source of truth.

> **Shipped state (read first):** the **Current App (shipped)** board holds notes on the reader as it shipped (captured 2026-07-22), with two of the original screenshots; the rest were removed before the repository went public. It is ground truth. The component cards below were the Phase 2 design *intent*; several drifted during the 2026-07-21 live-review revisions and are annotated inline. Design new surfaces against the shipped board, not the stale cards.

## Foundation
- `styles.css` — light (`:root`) + dark (`[data-theme='dark']`) tokens, radius/spacing scale, type stack (Geist Sans chrome, Source Serif 4 reading, Geist Mono), focus-visible ring, reduced-motion.

## Components
- **Sidebar** — feed navigation rail. **Shipped:** built on the shadcn `Sidebar` primitive; primary nav (Add feed / Manage feeds / Recently read / Outbox / Settings), a folders→feeds tree with favicon chips and per-feed/per-folder unread counts, an "All" bucket, and a density switcher (condensed / comfortable / full). The collapse toggle lives in the **main-column toolbar** (top-left panel icon), not beside the logo. *(The old card's "Smart Feeds: Today / All Unread / Starred" was never built — no data model — ignore it.)*
- **AddFeedDialog** — add-feed modal with two paths: **By URL** (feed discovery preview + destination-folder pick) and **Import OPML** (drop an .opml, map each source folder group to a Riverbed folder at import time). *(Current.)*
- **ManageFeedsPanel** — the `/feeds` surface. **Shipped:** every feed with folder membership, search, folder/A–Z grouping, per-feed rename/move/refresh/unsubscribe, per-feed unread counts. *(The old card's Refresh-all action and bulk multi-select action bar were deliberately not built.)*
- **FolderReadingView** — folder/feed reading river: scope header with total unread, per-feed unread breakdown chips (click to filter within a folder), unread-only toggle, an actions slot (refresh / mark-all). **Shipped density:** three FIXED tiers differing by how much summary they show — condensed (none) / comfortable (2 lines) / full (3), heights 80 / 104 / 144 — not content-grow. An empty/all-read folder opens a **folder detail** (its feeds incl. read ones + an Add feed action), not a dead-end list.
- **RefreshMarkControls** — refresh + mark-all-read. **Shipped default:** mark-all is **immediate + a 6-second Undo toast**. The confirm-dialog variant exists in the component but is not the default; the binding choice was left flippable.
- **OutboxView** — saved-with-why queue. **Shipped:** **pending-only** (synced saves leave the outbox), the captured **why-line** shown on every item in an ember blockquote, a Pending badge, confirm-gated Remove with Undo, and a real error/retry model on failed syncs. *(The old card's filter tabs (All/Pending/Synced) and Sync-now were dropped — the bridge client is pull-based, there is no server push for Sync-now to trigger.)*
- **FeedContextMenu** — kebab (⋮) trigger beside a feed row opening an anchored popover: open feed, refresh now, rename, move to folder, copy feed URL, unsubscribe (destructive); dismisses on outside-click or Escape. *(The old card's "mark all read" and "mute" items were not wired — mute has no data model; mark-all is Step 6's real build.)*
- **ArticleSheet** — single-article reading sheet: a Back pill and a prev/next cluster with an "N of total" counter in the top bar, a feed kicker, serif title, date + source link, headed body sections, and Mark-read / Save footer pills. *(Current.)*

## Phase 3 (in progress)
- **Phase 3 Brief** board — the two new surfaces to design and sign off before build: the five empty states (with the zero-feeds vs all-caught-up split) and the multi-column grid card. See that board for the exact acceptance targets and the open decisions.
