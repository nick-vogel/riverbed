// THE ORDER OF THE UNREAD LIST. One definition, referenced by everything that
// needs it, rather than re-derived at each site.
//
// **Why this file exists, which is the whole point of it.** The client's
// optimistic rollback has to put a removed row back where it belongs, so it
// needs to know how the list is sorted. Four consecutive implementations of
// that reconciler each worked the ordering out by hand from the query string,
// and each got it wrong in a different way — by relative position, then by
// undated rows, then by ties. The contract was never the problem: it was
// already analysed and verified against Payload's own source, in prose, in
// `unreadSummary.ts`. It just was not executable, so nothing could reference
// it and every reader re-derived it.
//
// This module is deliberately dependency-free — no `payload` imports, nothing
// server-only — so the client bundle can import it without dragging the server
// in. `unreadSummary.ts` supplies the sort to the database; this supplies the
// same order to the client.
//
// **The contract, and the two things it rests on, both verified rather than
// assumed** (full derivation in `unreadSummary.ts`, "Two things this rests on"):
//
// 1. **The real sort is `{ publishedAt: -1, createdAt: -1 }`, not `publishedAt`
//    alone.** Payload appends a `-createdAt` fallback whenever the sort key is
//    not unique (`@payloadcms/db-mongodb/dist/queries/buildSortParam.js:87-103`,
//    gated on `adapter.disableFallbackSort`, which this repo does not set). Ties
//    are routine: feeds that publish in batches, and feeds whose dates are
//    date-only, produce them constantly.
// 2. **Undated items sort LAST.** Mongo's BSON order puts null below Date, so a
//    descending sort puts dated items first and null/missing at the bottom. 94
//    items in the real corpus carry no date, so this is a live case, not a
//    theoretical one.
//
// ⚠ **Both facts are MONGO-specific.** `payload.config.ts` still carries a
// `vercelPostgresAdapter` fallback, and Postgres `ORDER BY … DESC` puts NULLs
// FIRST — undated items would sit at the TOP. If this project ever runs on that
// adapter, `NULLS_SORT_LAST` below is the one line to flip, and
// `unreadSummary.ts`'s floor logic needs revisiting in the same change.

// The sort string handed to Payload. `-publishedAt` alone, because the
// `-createdAt` tiebreak is appended by the adapter rather than requested; it is
// named in the comparator below so the client applies the same rule the
// database does.
export const UNREAD_SORT = '-publishedAt'

// Flip this, and only this, if the app ever runs on Postgres.
const NULLS_SORT_LAST = true

export type OrderedRow = {
  publishedAt?: string | null
  createdAt?: string | null
}

// Descending on an ISO date string, with missing values pushed to whichever end
// the adapter puts them. String comparison is correct here: these are ISO-8601
// UTC stamps from the database, which sort lexicographically.
function compareDescNullable(a: string | null | undefined, b: string | null | undefined): number {
  // `== null` catches BOTH nullish forms, and the empty string joins them. The
  // first version opened with `a === b`, which is false for `null` vs
  // `undefined`, so two undated rows each reported the other as above them —
  // not antisymmetric, and worse, the non-zero result meant the `createdAt`
  // tiebreak was never reached, so the undated group lost its arrival order
  // entirely. Unreachable on today's data (Mongoose does not persist
  // `undefined`, so undated items reach the client with the key absent and
  // uniform), but this codebase normalises with `?? null` habitually and one
  // such line in the summary mapping would have made it live and silent. It
  // also makes this safe as a general `Array#sort` comparator, which is the
  // obvious next use of a module named this.
  const aMissing = a == null || a === ''
  const bMissing = b == null || b === ''
  if (aMissing && bMissing) return 0
  if (aMissing) return NULLS_SORT_LAST ? 1 : -1
  if (bMissing) return NULLS_SORT_LAST ? -1 : 1
  if (a === b) return 0
  return a < b ? 1 : -1
}

// Negative when `a` sorts ABOVE `b` in the unread list, matching Array#sort.
export function compareUnreadOrder(a: OrderedRow, b: OrderedRow): number {
  const byPublished = compareDescNullable(a.publishedAt, b.publishedAt)
  if (byPublished !== 0) return byPublished
  // The adapter's fallback. Without it, equal-stamped rows compare as
  // interchangeable and anything inserting by comparison lands after all of
  // them — which is exactly how the reconciler misplaced a tie.
  return compareDescNullable(a.createdAt, b.createdAt)
}
