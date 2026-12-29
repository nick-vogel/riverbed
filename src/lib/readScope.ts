import { UNGROUPED_FOLDER } from './ungroupedFolder'

/**
 * The reading scope: a single feed, a folder, or neither (the All river).
 *
 * Both axes are optional AND nullable because the pair arrives from three
 * directions that spell "no filter" differently: an omitted key in a request
 * body, an explicit `null` from component state, and an absent URL parameter.
 * A reader of this type must therefore treat absent and null as the same
 * answer, which is what every consumer's falsy check already does.
 */
export type ReadScope = { feed?: string | null; folder?: string | null }

/**
 * A `ReadScope` with both axes stated. Derived rather than written out, so the
 * two cannot drift apart, and used wherever the scope is the component's own
 * state instead of something it was handed: `undefined` there would be a third
 * value with no meaning, and a comparison against it silently reports a scope
 * change that did not happen.
 */
export type ResolvedScope = Required<ReadScope>

/**
 * The scope as it travels in a URL query string. NOT nullable: a query string
 * can drop a parameter but cannot carry a null, so widening this to `ReadScope`
 * would put a value in the router's search schema that no URL can produce.
 */
export type ScopeSearch = { feed?: string; folder?: string }

/** The scope out of a query string. A value that is not a non-empty string is no scope. */
export const parseScopeSearch = (search: Record<string, unknown>): ScopeSearch => ({
  feed: typeof search.feed === 'string' && search.feed ? search.feed : undefined,
  folder: typeof search.folder === 'string' && search.folder ? search.folder : undefined,
})

/**
 * The feeds a scope covers, out of the reader's own (`folderByFeed`: feed id to
 * folder id, `null` for no folder). A feed the reader does not subscribe to
 * narrows nothing.
 *
 * One rule, because the list, the probe and mark-all must agree on it: a dot for
 * an item the list does not show, or a mark on one, is a bug.
 */
export const scopeFeedIds = (scope: ReadScope | undefined, folderByFeed: Map<string, string | null>): string[] => {
  const { feed, folder } = scope ?? {}
  const all = [...folderByFeed.keys()]
  if (feed && folderByFeed.has(feed)) return [feed]
  if (!folder) return all
  const wanted = folder === UNGROUPED_FOLDER ? null : folder
  return all.filter((id) => folderByFeed.get(id) === wanted)
}
