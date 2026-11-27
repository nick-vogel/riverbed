// @vitest-environment jsdom
//
// ⚠ THE DOCBLOCK ABOVE IS LOAD-BEARING, and it is deliberately per-file rather
// than a change to `vitest.config.ts`. That config sets `environment: 'node'`
// for the whole suite, and the other 49 test files are pure logic that runs
// faster without a DOM. This is the first test in the repo that needs
// `window`, `localStorage` and real event dispatch, so it opts itself in and
// leaves every other file on the fast path. `jsdom` was already a devDependency.
//
// Step 6's gate: the fixture adapter's theme slice reads `payload-theme` and
// answers the three preferences, and its subscription hears BOTH paths.
//
// This is a unit test rather than a browser gate on purpose. The behaviour that
// matters is a pure function of localStorage plus two events, and the failure it
// guards against — a `storage`-only subscription that is deaf to a same-tab
// write — is invisible to a gate driving one page unless that gate happens to
// toggle the theme from the nav while watching the frame.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFixtureAdapter, DEMO_CAPABILITIES, readThemePref, subscribeThemePref } from './readerFixtureAdapter'
import { DEMO_FEEDS, DEMO_ITEMS } from '../../fixtures/demoData'
import { themeChangeEvent, themeLocalStorageKey } from '../../providers/Theme/shared'

describe('readThemePref', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('answers the stored value for light and dark', () => {
    window.localStorage.setItem(themeLocalStorageKey, 'light')
    expect(readThemePref()).toBe('light')
    window.localStorage.setItem(themeLocalStorageKey, 'dark')
    expect(readThemePref()).toBe('dark')
  })

  // ABSENCE IS 'system', and it is the only value the key never holds: choosing
  // system REMOVES the key. Defaulting to 'light' here would put every visitor
  // who has never touched the control onto a theme they did not choose, and make
  // the nav and the frame disagree on /demo from first paint.
  it('answers system when the key is absent', () => {
    expect(window.localStorage.getItem(themeLocalStorageKey)).toBeNull()
    expect(readThemePref()).toBe('system')
  })

  // The key is shared with Payload's own theme provider and is reachable from
  // the console, so it is not guaranteed to hold one of the three. An
  // unrecognised value must degrade to the neutral choice rather than be stamped
  // onto data-theme as-is.
  it('degrades an unrecognised value to system', () => {
    window.localStorage.setItem(themeLocalStorageKey, 'solarized')
    expect(readThemePref()).toBe('system')
    window.localStorage.setItem(themeLocalStorageKey, '')
    expect(readThemePref()).toBe('system')
  })
})

describe('subscribeThemePref', () => {
  let unsubscribe: (() => void) | null = null

  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    unsubscribe?.()
    unsubscribe = null
  })

  // The SAME-TAB path, and the reason this module exists rather than a bare
  // `storage` listener. `storage` does not fire in the document that wrote the
  // key, and on /demo the marketing nav and the framed reader are one document.
  it('fires on the same-tab notification, which storage does not cover', () => {
    const seen: string[] = []
    unsubscribe = subscribeThemePref((pref) => seen.push(pref))

    window.localStorage.setItem(themeLocalStorageKey, 'dark')
    window.dispatchEvent(new CustomEvent(themeChangeEvent, { detail: 'dark' }))
    expect(seen).toEqual(['dark'])

    // Returning to system REMOVES the key, and subscribers must hear that too —
    // otherwise the frame stays on the last explicit choice while the nav shows
    // system.
    window.localStorage.removeItem(themeLocalStorageKey)
    window.dispatchEvent(new CustomEvent(themeChangeEvent, { detail: 'system' }))
    expect(seen).toEqual(['dark', 'system'])
  })

  // The CROSS-TAB path. Both are needed and neither is redundant.
  it('fires on storage, for a change made in another tab', () => {
    const seen: string[] = []
    unsubscribe = subscribeThemePref((pref) => seen.push(pref))

    window.localStorage.setItem(themeLocalStorageKey, 'light')
    window.dispatchEvent(new StorageEvent('storage', { key: themeLocalStorageKey }))
    expect(seen).toEqual(['light'])
  })

  // The callback re-READS storage rather than trusting the event payload, so
  // both paths deliver the same value and neither has to trust a `detail` field
  // it did not write. A wrong `detail` must not be able to steer the theme.
  it('reports the stored value, not the event payload', () => {
    const seen: string[] = []
    unsubscribe = subscribeThemePref((pref) => seen.push(pref))

    window.localStorage.setItem(themeLocalStorageKey, 'dark')
    window.dispatchEvent(new CustomEvent(themeChangeEvent, { detail: 'light' }))
    expect(seen).toEqual(['dark'])
  })

  it('stops listening after unsubscribe', () => {
    const onChange = vi.fn()
    const stop = subscribeThemePref(onChange)
    stop()

    window.localStorage.setItem(themeLocalStorageKey, 'dark')
    window.dispatchEvent(new CustomEvent(themeChangeEvent, { detail: 'dark' }))
    window.dispatchEvent(new StorageEvent('storage', { key: themeLocalStorageKey }))
    expect(onChange).not.toHaveBeenCalled()
  })
})

// The rest of the seam (phase 2, step 1)
//
// Step 6 built the theme slice above. This block is step 1's gate: every
// operation `ReaderAdapter` declares, driven directly, because `/demo`'s route
// plumbing is written against these and a browser gate only ever walks the one
// path it happens to take.

const RIVER_FEED = DEMO_FEEDS[0]!.id
const TRIAGE_FEED = DEMO_FEEDS[1]!.id
const TOTAL_ITEMS = DEMO_ITEMS.length

describe('createFixtureAdapter — capabilities and nav', () => {
  // ⚠ EVERY BOOLEAN DEFAULT IS `true`, so a member left unstated is a member
  // left ON. This asserts the object is exhaustive rather than convenient.
  it('states every capability member explicitly', () => {
    expect(Object.keys(DEMO_CAPABILITIES).sort()).toEqual([
      'capturePreview',
      'folderDetail',
      'folderEditing',
      'optimisticAffordance',
      'outboxStallMarker',
      'refresh',
      'themeControl',
    ])
    expect(DEMO_CAPABILITIES.themeControl).toBe(false)
    expect(DEMO_CAPABILITIES.refresh).toBe(false)
    expect(DEMO_CAPABILITIES.outboxStallMarker).toBe(false)
    expect(DEMO_CAPABILITIES.folderEditing).toBe(false)
    expect(DEMO_CAPABILITIES.folderDetail).toBe(false)
    // The two members `/demo` turns ON. Both default to false, and both defaults
    // are still "`/reader`'s current behaviour": it renders no in-flight
    // affordance, and its server outbox rows carry no rendered capture body.
    expect(DEMO_CAPABILITIES.optimisticAffordance).toBe(true)
    expect(DEMO_CAPABILITIES.capturePreview).toBe(true)
  })

  // AC 16 depends on this one specifically: with `themeControl` true the
  // toolbar's theme control renders on /demo and writes `payload-theme` on click.
  it('turns the toolbar theme control off, which AC 16 depends on', () => {
    expect(createFixtureAdapter().capabilities.themeControl).toBe(false)
  })

  // The six absent sidebar rows are absent because NOTHING SUPPLIES THEM, not
  // because a shared module asks which route it is on (AC 4, AC 12).
  it('supplies no host nav items', () => {
    expect(createFixtureAdapter().hostNavItems).toEqual([])
  })

  // AC 14: the fixture must expose no outbox poll interval. `kickRefresh` is
  // optional on the seam precisely so the fixture can OMIT it rather than ship
  // a stub that resolves and lies about having refreshed.
  it('omits kickRefresh rather than stubbing it', () => {
    const adapter = createFixtureAdapter()
    expect(adapter.kickRefresh).toBeUndefined()
    expect(Object.keys(adapter)).not.toContain('outboxPollMs')
  })
})

describe('createFixtureAdapter — reads', () => {
  it('returns folders and totalUnread on an UNSCOPED read only', async () => {
    const adapter = createFixtureAdapter()

    const all = await adapter.listUnread({})
    expect(all.items).toHaveLength(TOTAL_ITEMS)
    expect(all.folders).toHaveLength(1)
    expect(all.totalUnread).toBe(TOTAL_ITEMS)

    // Scoped reads omit both, exactly as the server's do, so the route's
    // local-adjustment path between refreshes is the same code on both routes.
    const scoped = await adapter.listUnread({ feed: RIVER_FEED })
    expect(scoped.folders).toBeUndefined()
    expect(scoped.totalUnread).toBeUndefined()
  })

  it('filters by feed and by folder', async () => {
    const adapter = createFixtureAdapter()
    const riverCount = DEMO_ITEMS.filter((i) => i.feedId === RIVER_FEED).length

    const byFeed = await adapter.listUnread({ feed: RIVER_FEED })
    expect(byFeed.items.map((i) => i.id)).toEqual(
      DEMO_ITEMS.filter((i) => i.feedId === RIVER_FEED).map((i) => i.id),
    )
    expect(byFeed.items).toHaveLength(riverCount)

    const folders = await adapter.listFolders()
    expect(folders).toHaveLength(1)
    const byFolder = await adapter.listUnread({ folder: folders[0]!.id })
    // The one fixture folder holds both feeds, so a folder read is every item.
    expect(byFolder.items).toHaveLength(TOTAL_ITEMS)

    // An unknown folder is empty rather than everything: a scope the fixture
    // cannot resolve must not silently widen to the All river.
    const unknown = await adapter.listUnread({ folder: 'no-such-folder' })
    expect(unknown.items).toEqual([])
  })

  // ⚠ NEVER A REMOTE URL. /demo's whole claim is that it talks to nothing, and a
  // remote favicon is a third-party request on the page making that claim.
  it('serves feed favicons as data: URIs', async () => {
    const page = await createFixtureAdapter().listUnread({})
    const favicons = page.folders!.flatMap((f) => f.feeds.map((feed) => feed.faviconUrl))
    expect(favicons).toHaveLength(DEMO_FEEDS.length)
    for (const favicon of favicons) expect(favicon).toMatch(/^data:image\/svg\+xml,/)
  })

  it('counts unread per feed and per folder', async () => {
    const adapter = createFixtureAdapter()
    const before = await adapter.listUnread({})
    expect(before.folders![0]!.folderUnread).toBe(TOTAL_ITEMS)

    await adapter.mark(DEMO_ITEMS[0]!.id, 'read')

    const after = await adapter.listUnread({})
    expect(after.totalUnread).toBe(TOTAL_ITEMS - 1)
    expect(after.folders![0]!.folderUnread).toBe(TOTAL_ITEMS - 1)
    const riverRow = after.folders![0]!.feeds.find((f) => f.feedId === RIVER_FEED)!
    expect(riverRow.unreadCount).toBe(DEMO_ITEMS.filter((i) => i.feedId === RIVER_FEED).length - 1)
  })
})

describe('createFixtureAdapter — item actions', () => {
  it('marks read, and unread and undo both return the item to the pool', async () => {
    const adapter = createFixtureAdapter()
    const id = DEMO_ITEMS[0]!.id

    const read = await adapter.mark(id, 'read')
    expect(read.ok).toBe(true)
    expect(read.state.readAt).not.toBeNull()
    expect((await adapter.listUnread({})).items.map((i) => i.id)).not.toContain(id)

    const unread = await adapter.mark(id, 'unread')
    expect(unread.state.readAt).toBeNull()
    expect((await adapter.listUnread({})).items.map((i) => i.id)).toContain(id)

    await adapter.mark(id, 'read')
    const undone = await adapter.mark(id, 'undo')
    expect(undone.state.readAt).toBeNull()
    expect((await adapter.listUnread({})).items.map((i) => i.id)).toContain(id)
  })

  it('answers not-ok for an item it does not have', async () => {
    const result = await createFixtureAdapter().mark('no-such-item', 'read')
    expect(result).toEqual({ ok: false, state: { readAt: null } })
  })

  it('marks all in scope and restores exactly those on undo', async () => {
    const adapter = createFixtureAdapter()
    const riverIds = DEMO_ITEMS.filter((i) => i.feedId === RIVER_FEED).map((i) => i.id)

    const marked = await adapter.markAllInScope({ feed: RIVER_FEED })
    expect(marked!.markedIds.slice().sort()).toEqual(riverIds.slice().sort())
    // Scoped: the triage feed is untouched.
    expect((await adapter.listUnread({})).items.map((i) => i.id).sort()).toEqual(
      DEMO_ITEMS.filter((i) => i.feedId === TRIAGE_FEED)
        .map((i) => i.id)
        .sort(),
    )

    const undone = await adapter.undoMarkAll(marked!.markedIds)
    expect(undone!.restored).toBe(riverIds.length)
    expect((await adapter.listUnread({})).items).toHaveLength(TOTAL_ITEMS)
  })

  // A second mark-all over the same scope must not report work it did not do —
  // this is the idempotency case a rapid double-click produces.
  it('reports nothing marked when the scope is already read', async () => {
    const adapter = createFixtureAdapter()
    await adapter.markAllInScope({ feed: RIVER_FEED })
    const again = await adapter.markAllInScope({ feed: RIVER_FEED })
    expect(again!.markedIds).toEqual([])
  })

  it('counts only the ids it actually restored', async () => {
    const adapter = createFixtureAdapter()
    await adapter.mark(DEMO_ITEMS[0]!.id, 'read')
    const undone = await adapter.undoMarkAll([DEMO_ITEMS[0]!.id, 'never-marked'])
    expect(undone!.restored).toBe(1)
  })

  it('opens an item it has and fails an item it does not', async () => {
    const adapter = createFixtureAdapter()
    const opened = await adapter.openItem(DEMO_ITEMS[0]!.id)
    expect(opened.status).toBe('ok')
    expect(opened.status === 'ok' && opened.html).toBe(DEMO_ITEMS[0]!.articleBody)
    expect(await adapter.openItem('no-such-item')).toEqual({ status: 'failed' })
  })
})

describe('createFixtureAdapter — save and the outbox', () => {
  it('starts with an empty outbox', async () => {
    expect(await createFixtureAdapter().listOutbox()).toEqual([])
  })

  // The save is TERMINAL in the product: it marks read AND removes the item from
  // the unread list. A save that only marked read would leave the row in place.
  it('saves terminally and lands a pending outbox row', async () => {
    const adapter = createFixtureAdapter()
    const item = DEMO_ITEMS[0]!

    const result = await adapter.save(item.id, 'because it is the fixture')
    expect(result.ok).toBe(true)
    expect(result.state.readAt).not.toBeNull()
    expect(result.saveId).toBeTruthy()

    expect((await adapter.listUnread({})).items.map((i) => i.id)).not.toContain(item.id)

    const outbox = await adapter.listOutbox()
    expect(outbox).toHaveLength(1)
    expect(outbox[0]!.status).toBe('pending')
    expect(outbox[0]!.itemId).toBe(item.id)
    expect(outbox[0]!.why).toBe('because it is the fixture')
    expect(outbox[0]!.title).toBe(item.title)
    expect(outbox[0]!.faviconUrl).toMatch(/^data:image\/svg\+xml,/)
  })

  // The capture renders through the product's own header-block template, so what
  // /demo shows is the same markdown a real save produces.
  //
  // ⚠ A GOLDEN, NEVER A SET OF `toContain` CHECKS, which is what AC 14 asks for.
  // Containment constrains only the fragments it names: the field ORDER, the
  // field names, the blank line that separates the header block from the body,
  // the trailing newline and any field that got added are all outside it. A
  // template change that reorders the block or drops `source` passes every
  // containment check while the demo shows a capture no bridge client would
  // recognise.
  //
  // Nothing in this string is time-dependent — `savedAt` is passed to the
  // renderer but the default template does not emit it — so the comparison is
  // exact rather than normalised.
  const GOLDEN_CAPTURE =
    "title: Apple's next chip is a bet on on-device AI\n" +
    'url: https://www.theverge.com/apple-next-chip-on-device-ai\n' +
    'source: The Verge\n' +
    'published: 2026-01-15\n' +
    'extraction: ok\n' +
    'why: a why-line\n' +
    '\n' +
    'The headline number is raw performance, but the real story is where the work happens: on the device, not in a data center. Apple is wagering that privacy and latency win the next platform race.\n' +
    '\n' +
    'What that means for developers, and for the batteries in your pocket, is the rest of this piece.\n'

  it('renders the capture from the item markdown through the real template', async () => {
    const adapter = createFixtureAdapter()
    const item = DEMO_ITEMS[0]!
    const { saveId } = await adapter.save(item.id, 'a why-line')

    expect(adapter.getCapture(saveId!)).toBe(GOLDEN_CAPTURE)
    // The golden is only honest while it is still built from the FIXTURE rather
    // than hand-written to match. These two tie it back to the source data, so
    // editing the item without re-deriving the golden fails here rather than
    // leaving a golden that describes an item the demo no longer serves.
    expect(GOLDEN_CAPTURE).toContain(item.articleBodyMarkdown)
    expect(GOLDEN_CAPTURE).toContain(item.url)
    expect(adapter.getCapture('no-such-save')).toBeNull()
  })

  it('returns the outbox newest-first', async () => {
    const adapter = createFixtureAdapter()
    await adapter.save(DEMO_ITEMS[0]!.id, 'first')
    await adapter.save(DEMO_ITEMS[1]!.id, 'second')
    expect((await adapter.listOutbox()).map((s) => s.why)).toEqual(['second', 'first'])
  })

  // Hands back COPIES. A caller that mutates the returned rows must not be able
  // to reach into the adapter's own state, which is the demo's session.
  it('hands back outbox copies, not its own rows', async () => {
    const adapter = createFixtureAdapter()
    await adapter.save(DEMO_ITEMS[0]!.id, 'why')
    const first = await adapter.listOutbox()
    first[0]!.status = 'error'
    expect((await adapter.listOutbox())[0]!.status).toBe('pending')
  })

  // Remove is the undo of a terminal save, so the item returns to the unread
  // pool. Leaving it out would strand it: read, unsaved, in neither list.
  it('removes a save and returns its item to the unread pool', async () => {
    const adapter = createFixtureAdapter()
    const item = DEMO_ITEMS[0]!
    const { saveId } = await adapter.save(item.id, 'why')

    await adapter.removeSave(saveId!)
    expect(await adapter.listOutbox()).toEqual([])
    expect(adapter.getCapture(saveId!)).toBeNull()
    expect((await adapter.listUnread({})).items.map((i) => i.id)).toContain(item.id)
  })

  it('clears an error on retry', async () => {
    const adapter = createFixtureAdapter()
    const { saveId } = await adapter.save(DEMO_ITEMS[0]!.id, 'why')
    await adapter.retrySave(saveId!)
    expect((await adapter.listOutbox())[0]!.status).toBe('pending')
  })

  // The Remove/Retry pair is reachable in either order from a stale render, so
  // both take an id the outbox no longer holds. The rule is that such a call
  // leaves the outbox exactly as it was, which is stronger than "it did not
  // throw" and is what a stale render actually depends on.
  it('leaves the outbox untouched when an outbox action names a save that is gone', async () => {
    const adapter = createFixtureAdapter()
    await adapter.save(DEMO_ITEMS[0]!.id, 'why')
    const before = await adapter.listOutbox()

    await adapter.retrySave('no-such-save')
    await adapter.removeSave('no-such-save')

    expect(await adapter.listOutbox()).toEqual(before)
  })
})

describe('createFixtureAdapter — recently read', () => {
  it('is empty on arrival and lists auto-read items newest first', async () => {
    const adapter = createFixtureAdapter()
    expect(await adapter.listRecentlyRead()).toEqual([])

    await adapter.mark(DEMO_ITEMS[0]!.id, 'read')
    await new Promise((resolve) => setTimeout(resolve, 2))
    await adapter.mark(DEMO_ITEMS[1]!.id, 'read')

    const history = await adapter.listRecentlyRead()
    expect(history).toHaveLength(2)
    expect(history[0]!.id).toBe(DEMO_ITEMS[1]!.id)
    expect(history[0]!.feedTitle).toBe(DEMO_FEEDS[0]!.title)
  })

  // A SAVED item is not recently READ. The save is terminal and its destination
  // is the outbox, so showing it in both would double-count the same action.
  it('excludes saved items', async () => {
    const adapter = createFixtureAdapter()
    await adapter.save(DEMO_ITEMS[0]!.id, 'why')
    expect(await adapter.listRecentlyRead()).toEqual([])
  })

  it('drops an item from history when it is marked unread again', async () => {
    const adapter = createFixtureAdapter()
    await adapter.mark(DEMO_ITEMS[0]!.id, 'read')
    expect(await adapter.listRecentlyRead()).toHaveLength(1)
    await adapter.mark(DEMO_ITEMS[0]!.id, 'unread')
    expect(await adapter.listRecentlyRead()).toEqual([])
  })
})

describe('createFixtureAdapter — preferences and isolation', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  // AC 7: the demo's initial global mode is River.
  it('answers the demo defaults, with theme read from storage', async () => {
    window.localStorage.setItem(themeLocalStorageKey, 'dark')
    expect(await createFixtureAdapter().getPrefs()).toEqual({
      theme: 'dark',
      mode: 'river',
      layout: 'list',
      density: 'comfortable',
    })
  })

  // Two adapters must not share state. The route holds ONE in a lazy useState
  // initializer, and a module-level pool would make a second tab's saves appear
  // in the first — and would survive a reload, which AC 16 forbids.
  it('gives each adapter its own state', async () => {
    const first = createFixtureAdapter()
    const second = createFixtureAdapter()

    await first.save(DEMO_ITEMS[0]!.id, 'why')

    expect(await first.listOutbox()).toHaveLength(1)
    expect(await second.listOutbox()).toEqual([])
    expect((await second.listUnread({})).items).toHaveLength(TOTAL_ITEMS)
  })

  // The fixture module itself must never be mutated: the Remotion video imports
  // the same arrays, and AC 17 keeps them positionally stable.
  it('never mutates the shared fixture module', async () => {
    const adapter = createFixtureAdapter()
    const before = DEMO_ITEMS.map((i) => i.id)
    await adapter.save(DEMO_ITEMS[0]!.id, 'why')
    await adapter.markAllInScope({})
    expect(DEMO_ITEMS.map((i) => i.id)).toEqual(before)
    expect(DEMO_ITEMS).toHaveLength(TOTAL_ITEMS)
  })
})
