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
