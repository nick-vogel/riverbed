/**
 * The sentinel that means "the feeds in no folder", as distinct from `null`,
 * which means "no folder filter at all" (All, or a single-feed filter).
 *
 * **Why one exported constant rather than a literal in each module.** Seven
 * modules compared against this string independently — the probe, the list, the
 * SSR bootstrap, mark-all, the scoped refresh, its kick route, and the reader
 * itself, two of them under different local names. Nothing compared the copies.
 * A unilateral change to any one makes the probe's feed set differ from the
 * list's in a folder view, which is the probe-scope-vs-list-scope disagreement
 * this project has already shipped and fixed twice: probe scope wider than the
 * cursor's gives a dot no read can clear, narrower gives an arrival the list
 * shows but never announces. A source-scanning unit test pinned the copies
 * together as a stopgap; this replaces the invariant with a fact.
 *
 * **The VALUE is a wire and storage contract, not an implementation detail.** It
 * travels in `?folder=` on `/app-reader/unread`, `/app-reader/probe` and the
 * refresh kick, and it is what the reader persists as the selected scope. So
 * changing the string is a breaking change for in-flight requests, bookmarked
 * URLs and every already-persisted scope. Now that every module imports this,
 * NOTHING else would fail if the value changed — the assertion that stands there
 * is in `unreadSummary.test.ts`, alongside the source scan that refuses a second
 * declaration, which is where the old per-module pinning lived.
 */
export const UNGROUPED_FOLDER = '__ungrouped__'
