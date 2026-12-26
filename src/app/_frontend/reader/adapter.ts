// The data seam. Every data operation the reading surface performs goes through
// this interface, and the two routes differ ONLY in which implementation they
// pass: `/reader` gets `../readerServerAdapter.ts`, `/demo` (phase 2) gets
// `../readerFixtureAdapter.ts`.
//
// WHY THE SHAPES LIVE HERE AND NOT IN `reader.tsx`
//
// AC 3 forbids a manifest module from importing a route file, directly or
// transitively. The shared modules need these shapes, so a shape declared in
// `reader.tsx` would make the boundary unsatisfiable. They live here and
// `reader.tsx` imports them from this module, which is the legal direction.
//
// A shape whose home is outside the reading surface altogether does NOT get a
// second declaration here. `ReadScope` is the one such shape on this seam: the
// server routes describe the same scope, so it lives in `@/lib/readScope` and
// both sides import it from there.
//
// WHY THIS FILE DECLARES NO IMPLEMENTATION
//
// AC 4(a) forbids any module under `reader/` from reaching `fetch` or an
// environment read anywhere in its transitive graph. This file is types plus one
// literal class table, so the manifest graph stays clean and BOTH adapter
// implementations sit one level above `reader/` where the directory sweep never
// sees them.
//
// WHAT IS DELIBERATELY NOT BEHIND THE SEAM
//
// Settings, Manage feeds, Account, API tokens, capture templates, OPML and Add
// feed are reachable only from `/reader` and stay inline in the route with their
// own fetches. Putting them here would force the fixture adapter to implement a
// surface `/demo` never renders.

import type { ComponentType } from 'react'
import type { ReadScope } from '@/lib/readScope'
import type { Density, Layout } from './shared'
import type { MarkAction } from './mutationKeys'

// `Layout` and `Density` are DECLARED in `./shared` (they sit beside
// `ROW_HEIGHTS`, the only thing keyed on both) and `MarkAction` in
// `./mutationKeys` (beside the key built from the same route constant). Both are
// manifest modules, so every shared module can already import them without
// reaching a route file, and re-declaring them here would create a second home
// for a shape that has a correct one. They are re-exported so a consumer can
// take the whole seam vocabulary from one import.
export type { Density, Layout, MarkAction }

// `ReadScope` is deliberately absent from that list. Re-exporting it would give
// the reading surface a second path to one member of the scope family while
// `ResolvedScope` and `ScopeSearch`, which no signature here takes, kept only
// the first — and a consumer holding two of the three from different modules is
// how the shapes drifted apart before they were named at all.

export type ThemePref = 'dark' | 'light' | 'system'
export type Mode = 'river' | 'triage'

/**
 * The three views BOTH routes have.
 *
 * The host's other views (settings, manage-feeds, account) are never named in a
 * manifest module: `ReaderShell` takes a `{ kind: 'host' }` discriminant
 * instead, so "a host view is active" is representable without route identity
 * reaching shared code.
 */
export type SharedView = 'unread' | 'history' | 'outbox'

/**
 * Which view the reading surface is showing, expressed so that a shared module
 * never has to name a HOST view.
 *
 * `{ kind: 'host' }` carries no identity on purpose: all a shared module does
 * with it is stop lighting the scope rows, and knowing WHICH host view is open
 * would be route identity leaking across the boundary.
 *
 * ⚠ IT LIVES HERE, NOT IN `ReaderSidebar.tsx`. It was declared there first,
 * beside its first consumer, and the import graph showed the cost: `ReaderShell`
 * and `ReaderToolbar` both imported the SIDEBAR to borrow a type, so the shell
 * depended on a module it does not render. It is built from `SharedView` and is
 * seam vocabulary, so it belongs beside it.
 */
export type ActiveView = { kind: 'shared'; view: SharedView } | { kind: 'host' }

export type FeedRow = {
  feedId: string
  subscriptionId: string
  feedTitle: string
  feedUrl: string
  unreadCount: number
  faviconUrl?: string | null
  // When this SUBSCRIPTION was created, not the shared Feed doc. Distinguishes a
  // brand-new subscription to an already-polled feed (whose items all predate
  // it) from an old quiet one.
  subscribedAt?: string | null
  // Phase 7: the health verdict (AC 38). It lives on the row deliberately: it
  // changes on a scale of hours (~3h to appear, 4-24h to clear), so refreshing
  // it with `folders` is below its own resolution. See `feedHealth.ts`.
  failing?: boolean
}

export type FolderRow = {
  folderId: string | null
  folderName: string
  feeds: FeedRow[]
  folderUnread: number
}

export type FolderOption = { id: string; name: string }

// A save as the reader sees it (GET /app-reader/outbox). The outbox is the
// pending queue, so a save is either 'pending' or 'error' (a synced save leaves
// the outbox); 'syncing' is a transient UI-only state set for the window of a
// Retry request. itemId lets an undo-remove recreate the save.
type OutboxStatus = 'pending' | 'syncing' | 'error'

export type OutboxSave = {
  id: string
  itemId: string | null
  title: string | null
  why: string
  status: OutboxStatus
  savedAt: string
  errorReason?: string | null
  feedTitle: string
  faviconUrl?: string | null
  // True when the user's BODY template is broken, so this entry will sync
  // using the shipped default instead. Distinct from the save-time warning:
  // the body renders at outbox-READ time now, so a template broken AFTER the
  // save was made is invisible everywhere until here.
  bodyTemplateFallback?: boolean
}

export type UnreadItem = {
  id: string
  title: string
  summary?: string | null
  url?: string | null
  publishedAt?: string | null
  // ARRIVAL time. Not rendered — it is what the probe cursor is derived from
  // (see `probeCursor.ts`). Deliberately distinct from `publishedAt`, which a
  // feed can backdate at will; a cursor computed off publication would report an
  // item that has been sitting in the pool for months as new.
  createdAt?: string | null
  feedId: string
  feedTitle: string
}

export type ItemLocalState = { readAt: string | null }

export type HistoryItem = {
  id: string
  title?: string | null
  summary?: string | null
  url?: string | null
  publishedAt?: string | null
  readAt?: string | null
  feedId?: string | null
  feedTitle?: string | null
}

/**
 * The unread read's response. Every field beyond `items` is conditional on the
 * scope, and the conditions are load-bearing:
 *
 *  * `folders` and `totalUnread` arrive only on an UNSCOPED read, which is why
 *    the sidebar counts are refreshed only then and kept live by local
 *    adjustment in between.
 *  * `windowFloor` is applied whenever the KEY IS PRESENT, including when its
 *    value is null — null is a real value meaning "this read's window held
 *    everything", and keeping a previous floor there silently hides arrivals.
 *    An implementation must therefore distinguish absent from null.
 */
export type UnreadPage = {
  items: UnreadItem[]
  folders?: FolderRow[]
  totalUnread?: number
  cursor?: string
  windowFloor?: string | null
}

export type MarkResult = { ok: boolean; state: ItemLocalState }

export type MarkAllResult = { markedIds: string[] } | null

export type UndoAllResult = { restored: number } | null

export type SaveResult = {
  ok: boolean
  state: ItemLocalState
  /** The save's own id, so an undo can delete exactly it. */
  saveId?: string | null
  /**
   * True when the user's capture template errored and the shipped default was
   * used instead. The user must SEE that it fell back rather than have the save
   * silently succeed as if their template rendered.
   */
  usedFallbackTemplate?: boolean
}

export type OpenResult = { status: 'ok'; html: string } | { status: 'failed' }

type KickResult = { ok: true; jobId: string } | { ok: false }

/**
 * Where the reading surface's boxes sit.
 *
 * This exists because `/demo` renders inside the marketing site's chrome and the
 * reader's surfaces are Radix portals into `document.body` with viewport-`fixed`
 * positioning: the article sheet, the mobile drawer and the desktop sidebar all
 * escape any DOM parent and would paint over the site nav. A DOM parent does not
 * contain a `fixed` element, and a portal removes the parent anyway.
 *
 * **Containment is not modality.** These members control only WHERE boxes sit.
 * The sheet and drawer stay modal on both routes — focus trapped, page behind
 * inert — exactly as the product has them. There is deliberately no `modal`
 * member; adding one would diverge behaviour and lose the focus trap AC 13
 * requires.
 */
/**
 * The framed sizing pair.
 *
 * Every member is REQUIRED on purpose: a partially-specified frame height is not
 * a meaningful state, and the responsive pair is the whole point.
 *
 * ⚠ NAMING IT WAS NOT ENOUGH, and an earlier version of this comment claimed it
 * was. It said a new member "has to be dealt with in both places or it does not
 * build", which was false in both halves: `FRAME_HEIGHT_CLASSES` was typed
 * `Record<string, string>` and had no relation to this type at all, and
 * `frameHeightKey` read two members out of a template literal, so adding
 * `heightPxAtLg` compiled cleanly and the key stayed two-valued. The hole the
 * comment described was exactly as open after the rename as before it.
 *
 * ⚠ WHAT CLOSES IT IS THE REST-AND-ASSERT INSIDE `frameHeightKey`, the lowercase
 * FUNCTION below, not the `FrameHeightKey` TYPE beside it. The type is
 * `` `${number}/${number}` ``, which any two numbers satisfy, and that function's
 * own docblock lists it as failed attempt 2. The distinction matters because the
 * casing makes them easy to confuse, and the next person to ask "why is this not
 * just a named type" could read a pointer at the type, conclude the three-line
 * assert is redundant, delete it, and silently reopen the hole.
 */
export type FrameSizing = { heightPx: number; heightPxAtMd: number }

type ReaderLayoutCapability = {
  /**
   * `'viewport'` (default) is the reader's full-height surface. The responsive
   * pair is the demo frame, which is 540px below the `md` breakpoint and 520px
   * at or above it.
   *
   * A single number cannot express that, and the route must NOT derive it by
   * reading width at runtime: `useIsMobile` (`src/hooks/use-mobile.tsx`) starts
   * its state `undefined` and returns `!!isMobile`, so it answers `false` on the
   * first render and a naive derivation flickers the frame height on hydration.
   */
  sizing?: 'viewport' | FrameSizing
  /**
   * A ref or getter, never an element value: these routes SSR, so `document`
   * does not exist when the adapter is constructed, and the frame element is
   * null until after mount.
   *
   * **Defined null behaviour: while this resolves null, the sheet and drawer do
   * not render at all.** They must never silently fall back to `document.body`,
   * which is the exact escape this member exists to prevent.
   */
  portalContainer?: { current: HTMLElement | null } | (() => HTMLElement | null)
  /**
   * `'framed'` turns `fixed` into `absolute` AND replaces the viewport-relative
   * height tokens (`h-svh`, `h-full`-against-viewport) with `h-full` against the
   * frame.
   *
   * The token swap is the load-bearing half: an absolutely positioned box with
   * `top`, `bottom` and `height` all set is over-constrained, `bottom` is
   * ignored, and the desktop branch of `Sidebar` (`src/components/ui/
   * sidebar.tsx`) carries `h-svh`, which would stay viewport-tall. Named for
   * what it does rather than for one CSS property, because it swaps both.
   */
  containment?: 'viewport' | 'framed'
  /**
   * `'region'` carries an `aria-label`; a `section` with no accessible name is
   * not exposed as a landmark at all, so without one this member is an a11y
   * no-op. Used on `/demo` so the page has exactly one `main`, since
   * `MarketingLayout` already renders one.
   *
   * ⚠ THE LABEL TRAVELS WITH THE ROUTE, and it did not at first: `ReaderShell`
   * hard-coded `aria-label="Riverbed demo"` beside the switch. That put one
   * route's name in a SHARED module, which is the thing AC 4(b) exists to
   * prevent — the routes may differ through adapter-supplied items and this
   * typed object, not through copy baked into a component both render. The
   * failure it invites is quiet: a later surface sets `region` for its own
   * reasons and screen-reader users hear it announced as the demo. AC 3's
   * import walk cannot see a string, so only the shape of this member can stop
   * it.
   */
  landmark?: 'main' | { kind: 'region'; label: string }
}

/**
 * ⚠ THE FRAME'S HEIGHT CLASS MUST BE A LITERAL IN SCANNED SOURCE.
 *
 * Tailwind v4 scans source text; an interpolated `` `h-[${n}px]` `` matches
 * nothing, so no rule is emitted and the frame silently gets NO height — a 0px
 * frame that fails nothing loudly. The zero-height comment beside the desktop
 * branch in `src/components/ui/sidebar.tsx` records the same silent-failure
 * symptom in this project by a different mechanism (the bare-custom-property
 * bracket shorthand), so read it as a precedent for the symptom rather than for
 * interpolation specifically.
 *
 * So the class is looked up by the pair rather than built from it. Literal
 * arbitrary values do compile — the article sheet's `max-w-[42rem]` in
 * `ReaderArticleSheet.tsx` is one. Adding a new pair means adding a literal here, on
 * purpose.
 */
const FRAME_HEIGHT_CLASSES = {
  '540/520': 'h-[540px] md:h-[520px]',
} satisfies Record<FrameHeightKey, string>

/**
 * The class for a sizing pair, or `null` when no literal is declared for it.
 *
 * ⚠ USE THIS RATHER THAN INDEXING THE TABLE. `FrameHeightKey` is a PATTERN
 * template literal, so TypeScript treats `Record<FrameHeightKey, string>` as
 * index-signature-like: with `noUncheckedIndexedAccess` off,
 * `FRAME_HEIGHT_CLASSES[k]` types as `string` for any well-formed key and hands
 * back `undefined` at runtime for one that was never declared.
 *
 * That is precisely the silent failure this table exists to prevent, arriving
 * through the lookup instead of through interpolation: a route supplies
 * `{ heightPx: 600, heightPxAtMd: 580 }`, the key is `'600/580'`, the lookup is
 * `undefined`, `className={undefined}` emits no height rule, and the frame
 * renders 0px tall while every type checked out.
 *
 * `satisfies` above keeps the entries checked against the key type without
 * widening the object to an index signature, so this function can see which keys
 * genuinely exist and return `null` for the rest. A caller that gets `null` has
 * to decide what to do; a caller that got `undefined` did not know it had a
 * decision to make.
 */
export const frameHeightClass = (key: FrameHeightKey): string | null =>
  key in FRAME_HEIGHT_CLASSES ? FRAME_HEIGHT_CLASSES[key as keyof typeof FRAME_HEIGHT_CLASSES] : null

/** The key `FRAME_HEIGHT_CLASSES` is indexed by. */
type FrameHeightKey = `${number}/${number}`

/**
 * The key for `FRAME_HEIGHT_CLASSES`, kept in one place so both sides agree.
 *
 * ⚠ THE REST-AND-ASSERT LINE IS THE COMPLETENESS CHECK, and this function is
 * where a new sizing member would otherwise go silently missing. Two weaker
 * attempts came first and neither held, so both are recorded rather than
 * quietly replaced:
 *
 *  1. Naming the pair `FrameSizing` instead of writing it inline. Changes
 *     nothing: `Required<ReaderLayoutCapability>` forces `sizing` to be present
 *     and says nothing about its contents.
 *  2. Deriving the key type as `` `${number}/${number}` ``. Also nothing: that
 *     is satisfied by ANY two numbers, so adding `heightPxAtLg` still compiled
 *     and still emitted a two-value key. Two different frames would then collide
 *     on one class, silently, which is the failure this table exists to prevent.
 *
 * Destructuring the pair and requiring the REMAINDER to be empty is what makes
 * the compiler name the omission. `rest` is `{}` while the type has exactly
 * these two members, and gains a property the moment it does not, which
 * `Record<string, never>` refuses. Verified by adding a third member and
 * watching `pnpm typecheck` fail on this line.
 */
export const frameHeightKey = (sizing: FrameSizing): FrameHeightKey => {
  const { heightPx, heightPxAtMd, ...rest } = sizing
  const everyMemberUsed: Record<string, never> = rest
  void everyMemberUsed
  return `${heightPx}/${heightPxAtMd}`
}

/**
 * What a route can turn off, and the only sanctioned way the two routes differ.
 *
 * Conditionals ON these values are permitted and expected — a capability flag is
 * inert without one. What is forbidden is a manifest module deriving route
 * identity for itself (`window.location`, `import.meta.env`, `process.env`).
 *
 * Every member is optional with a default, and step 7 makes that completeness
 * compiler-enforced with an exhaustive table typed
 * `Record<keyof ReaderCapabilities, …>` plus one over
 * `Record<keyof ReaderLayoutCapability, …>`. The nested table is not optional:
 * one table over the outer key set would never reach the four `layout` members.
 */
export type ReaderCapabilities = {
  /** `/demo` hides the toolbar's theme control: the site nav owns theme there. */
  themeControl?: boolean
  /** `/demo` cuts Refresh — there is no server to poll, and a refresh that cannot fetch implies the demo does. */
  refresh?: boolean
  /** `/demo` suppresses the 24h outbox stall marker, since a demo capture is never drained. */
  outboxStallMarker?: boolean
  /**
   * Every path that MUTATES the feed/folder tree: creating, renaming and
   * deleting folders, the feed kebab (rename, move, unsubscribe, refresh feed),
   * and drag-to-move.
   *
   * ⚠ ONE DEFINITION, stated here and nowhere else. On the superseded branch it
   * had three — this one, a narrower one on the sidebar's props, and a third in
   * a module header — and the code matched the narrowest, so the feed kebab and
   * drag-to-move stayed live on a route that had turned the flag off.
   */
  folderEditing?: boolean
  /**
   * The folder-detail surface: what an empty or fully-read FOLDER shows instead
   * of the generic all-caught-up state — the folder's feeds, including read ones
   * the sidebar hides, above an "Add feed" call to action.
   *
   * ⚠ ITS REASON TO EXIST IS THE ADD-FEED CALL TO ACTION, so a route with no
   * add-feed path must be able to turn the whole surface off. `/demo` is exactly
   * that: the adapter supplies no Add feed nav item and there is no server to
   * subscribe against, so rendering it ships a dead primary button.
   *
   * This is a CAPABILITY rather than the route quietly passing
   * `selectedFolderRow={null}`. AC 4(b) says the routes may differ only through
   * adapter-supplied items and this typed object; a route feeding a shared
   * module a deliberately false data value is route identity wearing a data
   * prop, and it is invisible to every gate that reads this object.
   */
  folderDetail?: boolean
  /**
   * The in-flight affordance for an optimistic mutation (AC 28).
   *
   * ⚠ THE ONLY MEMBER WHOSE DEFAULT IS `false`, and that is still "`/reader`'s
   * current behaviour" — the rule the defaults table states. `/reader` renders
   * nothing for an in-flight mark today, and AC 2 forbids this phase changing
   * its DOM, so the default has to be off.
   *
   * It exists because `/demo`'s adapter has no network. Without something that
   * observes the window between "the row painted" and "the adapter resolved",
   * an optimistic build and a non-optimistic one are indistinguishable from
   * outside, and a gate asserting the optimistic path would pass on a build with
   * no optimistic path at all.
   *
   * ⚠ WHATEVER RENDERS THIS MUST BE PUSH-BASED. Nothing on the mark success path
   * writes React state, so a consumer that READS an in-flight registry at render
   * time paints the count going up and never re-renders to paint it coming back
   * down. The count would stick.
   */
  optimisticAffordance?: boolean
  /**
   * The rendered capture markdown, shown inside its own outbox row (AC 14).
   *
   * ⚠ THE SECOND MEMBER WHOSE DEFAULT IS `false`, and it is the same rule rather
   * than a second exception. `/reader`'s outbox rows come from the server, which
   * returns the save's metadata and not the rendered body, so `/reader` has no
   * capture to show and renders none today. AC 2 forbids this phase changing
   * that DOM, so off IS `/reader`'s current behaviour.
   *
   * `/demo` turns it on because AC 14 requires the capture to APPEAR in the
   * Outbox view, and because that is the only thing that lets a gate diff the
   * rendered markdown against a golden. Without it the fixture's `getCapture`
   * has no caller outside a unit test, which is the defect class this phase has
   * already recorded twice.
   */
  capturePreview?: boolean
  layout?: ReaderLayoutCapability
}

/**
 * The default for every capability, stated exactly once.
 *
 * ⚠ `Required<…>` IS THE WHOLE MECHANISM. Every member of `ReaderCapabilities`
 * is optional, and an optional member is satisfiable by omission — so a table
 * typed `ReaderCapabilities` would accept `{}` and enforce nothing. Stripping
 * the `?` with `Required` makes a missing key a compile error, which is what
 * turns "add a member and `pnpm typecheck` fails until its default is stated"
 * into a fact rather than a convention.
 *
 * ⚠ TWO TABLES, NOT ONE, AND THE NESTED ONE IS NOT OPTIONAL. `layout` is a
 * single key of the outer object, so one table over `keyof ReaderCapabilities`
 * is satisfied by any `layout` value at all and would never reach the four
 * members inside it — which is precisely where this work added members. The
 * nested table below is what makes those four checkable.
 *
 * Three regex attempts at this property preceded the type, and each was
 * defeatable: a member declared across two lines, a member added to the nested
 * object, a default written as a spread. A type is not defeatable by
 * formatting.
 *
 * EVERY DEFAULT IS `/reader`'S CURRENT BEHAVIOUR, which is what keeps AC 2 true:
 * the route that already exists passes `{}` and must not move.
 */
export const READER_LAYOUT_DEFAULTS: Required<ReaderLayoutCapability> = {
  sizing: 'viewport',
  // A GETTER, not `document.body` itself. These routes SSR, so evaluating
  // `document` while this module is being loaded would throw on the server.
  portalContainer: () => (typeof document === 'undefined' ? null : document.body),
  containment: 'viewport',
  landmark: 'main',
}

export const READER_CAPABILITY_DEFAULTS: Required<ReaderCapabilities> = {
  themeControl: true,
  refresh: true,
  outboxStallMarker: true,
  folderEditing: true,
  folderDetail: true,
  // `false`, and it is still this table's rule rather than an exception to it:
  // `/reader` renders no in-flight affordance today, so off IS its current
  // behaviour. See the member's own docblock.
  optimisticAffordance: false,
  // `false`, and this is the same rule too: the server's outbox rows carry no
  // rendered body, so `/reader` shows no capture today. See the member's docblock.
  capturePreview: false,
  layout: READER_LAYOUT_DEFAULTS,
}

/**
 * A fully-resolved capability object: no member optional, at either level.
 *
 * ⚠ `Required<ReaderCapabilities>` ALONE IS NOT THIS. It forces `layout` to be
 * PRESENT, but its type stays `ReaderLayoutCapability`, whose own members are
 * still optional — so every consumer reading `caps.layout.landmark` would get
 * `| undefined` back and be invited to restate a default at the call site, which
 * is the exact duplication the table exists to remove. The override below is
 * what makes one resolve enough for both levels.
 */
type ResolvedCapabilities = Required<ReaderCapabilities> & {
  layout: Required<ReaderLayoutCapability>
}

/**
 * The same object with its undefined-valued keys removed.
 *
 * ⚠ AN EXPLICIT `undefined` MUST NOT DEFEAT A DEFAULT, and a bare spread lets it.
 * `exactOptionalPropertyTypes` is off in this project, so `{ refresh: undefined }`
 * compiles; spreading it writes a present-but-`undefined` key OVER the default,
 * every consumer reads it falsy, and Refresh silently disappears from a route
 * that asked for nothing. Optional-and-absent and optional-and-undefined mean
 * the same thing to a caller, so they must mean the same thing here. The keys
 * are dropped BEFORE the spread rather than repaired after it, because after is
 * too late to tell a real `false` from an absent one.
 */
const defined = <T extends object>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>

/**
 * Resolve a route's capability object against the defaults.
 *
 * The `layout` member is merged rather than replaced, so a route that sets one
 * layout member does not silently drop the other three.
 *
 * ⚠ THIS DOCBLOCK USED TO SIT ABOVE `defined`, so JSDoc attached the whole
 * explanation to the helper and this exported function had none at all. Worth a
 * note only because it is invisible: the prose reads correctly in the file and
 * is simply bound to the wrong symbol in every editor and every generated doc.
 */
export function resolveCapabilities(capabilities: ReaderCapabilities): ResolvedCapabilities {
  return {
    ...READER_CAPABILITY_DEFAULTS,
    ...defined(capabilities),
    layout: { ...READER_LAYOUT_DEFAULTS, ...defined(capabilities.layout ?? {}) },
  }
}

/**
 * `layout.portalContainer` and `layout.containment`, resolved to the two values
 * a portalled surface can act on directly.
 *
 * ⚠ ONE RESOLVER, BECAUSE TWO SURFACES ANSWER THE SAME QUESTION. The article
 * sheet (`ReaderArticleSheet`) and the mobile sidebar drawer (`ReaderSidebar`
 * through `ui/sidebar.tsx`) are separate Radix portals in separate files, and
 * each has to turn a ref-or-getter into an element and a string into a branch.
 * Written twice, the two would drift, and the drift would be invisible: one
 * surface contained, the other escaping, both "honouring the capability".
 *
 * ⚠ `container: null` MEANS "DO NOT RENDER", NEVER "USE THE DEFAULT". Radix's
 * own `Portal` falls back to `document.body` when its `container` prop is
 * nullish, which is precisely the escape `portalContainer` exists to prevent —
 * a demo sheet painting over the marketing nav. So the CALLER checks for null
 * and renders nothing; it must not pass the null through and hope. The
 * member's own docblock states the same rule from the capability's side.
 *
 * The default getter answers `document.body` on the client and `null` on the
 * server, so `/reader` is unchanged: Radix already renders no portal until it
 * has mounted.
 */
type ResolvedContainment = {
  /** The portal's container, or `null` while it has not resolved yet. */
  container: HTMLElement | null
  /** True when a surface must position against the frame rather than the viewport. */
  framed: boolean
}

/**
 * The containment pair, read off an ALREADY-resolved capability object.
 *
 * Exists so a caller that needs another resolved member as well pays for ONE
 * merge instead of two. `resolveCapabilities` runs two `Object.fromEntries`
 * filter passes plus two spreads, and `ReaderSidebar` renders on every scroll
 * frame of a virtualized list, so the second merge was not free.
 */
export function resolveContainmentFrom(resolved: ResolvedCapabilities): ResolvedContainment {
  const { portalContainer, containment } = resolved.layout
  return {
    container: typeof portalContainer === 'function' ? portalContainer() : portalContainer.current,
    framed: containment === 'framed',
  }
}

export function resolveContainment(capabilities: ReaderCapabilities): ResolvedContainment {
  return resolveContainmentFrom(resolveCapabilities(capabilities))
}

/**
 * A sidebar row the HOST route owns — Add feed, Manage feeds, Settings, Account,
 * Reload app, Log out.
 *
 * `ReaderSidebar` renders these WITHOUT INTERPRETING THEM. `active` and
 * `pressed` are opaque passthroughs so the selected-row highlight and
 * `aria-pressed` survive exactly as `reader.tsx` sets them today, while no
 * manifest module ever names `'settings' | 'manage-feeds' | 'account'`.
 *
 * The fixture adapter supplies none, which is why they are absent on `/demo`
 * with no conditional in shared code.
 */
export type HostNavItem = {
  key: string
  label: string
  icon: ComponentType<{ className?: string }>
  onClick: () => void
  /**
   * Passed through to `SidebarMenuButton`'s `isActive`, which defaults to
   * `false` and always emits `data-active`. Required rather than optional so a
   * row that is never selected still renders `data-active="false"` exactly as it
   * does today.
   */
  active: boolean
  /** `aria-pressed`. Omitted entirely on rows that do not carry it, such as Add feed. */
  pressed?: boolean
  testId?: string
  /**
   * Supplied by the host, NOT defaulted to `label`. Only Add feed and Manage
   * feeds carry one today, and forcing one onto every row is a DOM delta on a
   * route this phase must not change.
   */
  ariaLabel?: string
  /**
   * Extra classes for the row. Add feed is the one ACTION in the sidebar and
   * carries a filled primary look so it reads as a button, not another nav row;
   * the host supplies that rather than this module knowing which row it is.
   */
  className?: string
  /**
   * The testid of the region this row arrives at, when it arrives anywhere (AC 30).
   *
   * Set it when activating the row REPLACES the reader's main pane, which on a
   * phone sits underneath the modal drawer: the drawer then closes and focus
   * lands on that region. Leave it unset when the row acts in place (a dialog
   * over the shell) or discards the document altogether (a reload, a sign-out),
   * because there is no pane behind the drawer to arrive at.
   *
   * The discrimination is carried HERE, on the item, and never by a key-name
   * switch in the sidebar: `ReaderSidebar` renders host rows without
   * interpreting them, so a new host row is classified by the arrival rule
   * where it is declared, in the host route.
   */
  arrivesAt?: string
  /**
   * WHERE in the sidebar this row sits, relative to the two SHARED views.
   *
   * The product's order is Add feed, Manage feeds, **Recently read, Outbox**,
   * Settings, Account — the shared pair sits in the MIDDLE of the host rows, not
   * after them. A single 'nav' bucket cannot express that, and rendering all
   * host rows then the shared pair silently reorders `/reader`'s sidebar, which
   * AC 2 forbids and no gate in the suite was asserting.
   *
   *  * `nav-before` — above Recently read / Outbox
   *  * `nav-after`  — below them
   *  * `footer`     — the footer group (Reload app, Log out)
   */
  placement: 'nav-before' | 'nav-after' | 'footer'
}

/** The user preferences the reading surface reads. */
export type ReaderPrefs = {
  theme: ThemePref
  mode: Mode
  layout: Layout
  density: Density
}

export type ReaderAdapter = {
  capabilities: ReaderCapabilities
  /** Host-owned sidebar rows. Empty on `/demo`. */
  hostNavItems: HostNavItem[]

  listUnread(scope: ReadScope): Promise<UnreadPage>
  listRecentlyRead(): Promise<HistoryItem[]>
  listOutbox(): Promise<OutboxSave[]>
  listFolders(): Promise<FolderOption[]>

  mark(itemId: string, action: MarkAction): Promise<MarkResult>
  markAllInScope(scope: ReadScope): Promise<MarkAllResult>
  undoMarkAll(itemIds: string[]): Promise<UndoAllResult>
  save(itemId: string, why: string): Promise<SaveResult>
  openItem(itemId: string): Promise<OpenResult>

  retrySave(saveId: string): Promise<void>
  removeSave(saveId: string): Promise<void>

  /**
   * Only reachable behind `capabilities.refresh`. The fixture adapter never
   * implements it, which is why it is optional rather than a stub that lies.
   */
  kickRefresh?(scope: ReadScope): Promise<KickResult>

  /**
   * READS only. Preference WRITES stay with the host route: they are
   * user-record PATCHes that `/demo` never performs, and putting them here would
   * force the fixture adapter to implement a surface it does not have — or to
   * no-op, which is worse, because a no-op behind a typed method reads as
   * working.
   */
  getPrefs(): Promise<ReaderPrefs>

  /**
   * The theme preference the SHELL stamps with (AC 6).
   *
   * Synchronous and cheap on purpose: the server adapter is constructed with the
   * value the route's loader already fetched, so `/reader` issues no extra
   * request for it, and the fixture adapter reads localStorage. This is what
   * routes the stamping through the seam instead of leaving it to fire globally
   * from a route-level effect that `/demo` does not have.
   */
  getThemePref(): ThemePref

  /**
   * The theme preference, as a SUBSCRIPTION rather than a one-shot read.
   *
   * The design checkpoint cut the in-frame theme control, leaving the site nav
   * as the only switch. `applyThemePref` in `src/providers/Theme/shared.ts`
   * writes `payload-theme`, stamps `documentElement` and announces the change on
   * `themeChangeEvent`; the shell stamps its own subtree from state seeded once.
   * Without a subscription the nav and the frame visibly disagree after the
   * first toggle, which is the exact failure cutting the second control was
   * meant to avoid.
   *
   * ⚠ This docblock said "fires no event" and placed `applyThemePref` in
   * `src/components/MarketingLayout.tsx` until the phase-1 review. Both were
   * true when it was written and step 6 made both false — it is the step that
   * ADDED the event and moved the function beside the contract. A stale citation
   * whose path still resolves is invisible to anything mechanical, which is why
   * the repo's rule is to cite a file and a SYMBOL and why this one is now
   * pinned to the symbol's real home.
   *
   * Returns an unsubscribe function.
   */
  subscribeTheme?(onChange: (pref: ThemePref) => void): () => void
}
