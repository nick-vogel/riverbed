// WHICH VERSION-HISTORY ROWS ARE UNREACHABLE, AND NOTHING ELSE.
//
// Payload keeps a row in `_<slug>_versions` per document, carrying the parent
// document's id in `parent`. A row whose parent document no longer exists is
// unreachable FOREVER: every read of a document's history starts from the
// document, so nothing can surface the row, and no cleanup keyed on the parents
// it deleted in THAT run can ever compute an id for a parent an earlier run
// took. Measured across 120 gates in a fresh database: 275 such rows.
//
// THIS MODULE OPENS NO DATABASE CONNECTION. The decision is a set membership
// test over rows a caller has already read, which is the whole reason it lives
// here rather than inline in `purge-gate-residue.mjs`: a `--apply` delete is an
// expensive place to find out that the rule was wrong, and the rule is now
// exercised by `version-orphans.test.mjs` with no database at all.
//
// ⚠ **THE PARENT'S REASON DOES NOT ENTER INTO IT.** The taxonomy gives a
// versions collection its parent's reason, and the earlier sweep filtered on it
// so that `_media_versions` (kept-on-purpose), `_posts_versions` (restored),
// `_domains_versions` and `_poll-outcomes_versions` (hazard) were never touched.
// That argument is about the PARENT DOCUMENT and does not carry to an orphan: an
// orphan's parent is already gone, so there is no kept document whose history
// this could take. A reason filter here decides only which dead rows stay dead
// and undeletable, which is what left one `_domains_versions` row behind.

/**
 * The rows in `rows` whose parent is not in `liveParentIds`.
 *
 * ⚠ **BOTH SIDES ARE COMPARED AS STRINGS**, and that is load-bearing. A parent
 * id is a Mongo `ObjectId` on Payload's collections and a plain string on Better
 * Auth's, `ObjectId` equality is not `===`, and a `Set` of `ObjectId`s answers
 * `has` for nothing. Comparing the raw values would report every row as an
 * orphan and delete the entire history table.
 *
 * ⚠ **A ROW WITH NO PARENT AT ALL IS NEVER AN ORPHAN.** It is not history for a
 * deleted document; it is a row this rule has no opinion about, and guessing
 * would be a delete nobody asked for. `0` and `''` are legal ids, so the test is
 * for null and undefined and not for falsiness.
 *
 * @param {{_id: unknown, parent?: unknown}[]} rows
 * @param {Iterable<unknown>} liveParentIds
 * @returns {{_id: unknown, parent?: unknown}[]}
 */
export const orphanedVersionRows = (rows, liveParentIds) => {
  const live = new Set()
  for (const id of liveParentIds) live.add(String(id))
  return rows.filter((row) => row.parent !== null && row.parent !== undefined && !live.has(String(row.parent)))
}
