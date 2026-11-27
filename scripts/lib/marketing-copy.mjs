// The three marketing pages `gate-content.mjs` rewrites, and the values two
// scripts have to agree about.
//
// THIS MODULE EXISTS BECAUSE DISAGREEMENT HERE IS SILENT. `gate-content.mjs`
// snapshots these pages and puts them back; `gate-content-restore.mjs` proves it
// did by reading the same pages and comparing the same fields. Held separately,
// a field added to the snapshot list and not to the comparison list would leave
// the proving gate quietly not checking it, and a reworded placeholder marker
// would leave the proving gate's precondition quietly matching nothing.
//
// IT OPENS NO CONNECTION AND READS NO ENVIRONMENT. `pageBySlug` is given the
// caller's own `api` function, so the lane resolution stays where it belongs.

/** The slugs `gate-content.mjs` rewrites, and therefore owes a restore for. */
export const MARKETING_SLUGS = Object.freeze(['home', 'privacy', 'faq'])

/**
 * The marker `gate-content.mjs` writes into every placeholder paragraph. The
 * straight apostrophe is deliberate: the em-dash and smart-quote scan at the end
 * of that gate reads its own output back.
 */
export const PLACEHOLDER_COPY = "[PLACEHOLDER COPY, pending Nick's approval]"

/** The fields that carry the copy, and so the fields a restore has to put back. */
export const COPY_FIELDS = Object.freeze(['title', 'metaTitle', 'metaDescription', 'layout'])

/**
 * `depth=0` keeps every relationship and upload inside a block as its id. That is
 * the form a PATCH takes back, and it is also the form that compares equal to
 * itself across two reads.
 */
export const pageResponse = async (api, token, slug) => {
  const r = await api('GET', `/marketing-pages?where[slug][equals]=${slug}&depth=0&limit=1`, { token })
  return { status: r.status, doc: r.json?.docs?.[0] ?? null }
}

/**
 * The document, or null where there is none.
 *
 * A CALLER THAT WILL ACT ON `null` MUST USE `pageResponse` INSTEAD. This form
 * cannot tell "no such page" from "the read failed", and a restore that deletes
 * on the first reading would destroy a real page the moment a GET timed out.
 */
export const pageBySlug = async (api, token, slug) => (await pageResponse(api, token, slug)).doc

/** Whether a page document holds the placeholder copy rather than the approved copy. */
export const holdsPlaceholder = (doc) => JSON.stringify(doc?.layout ?? []).includes(PLACEHOLDER_COPY)
