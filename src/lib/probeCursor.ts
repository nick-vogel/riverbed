// The probe cursor, and the one rule about it: the SERVER issues it, always.
//
// Its own module rather than living beside either consumer, because both
// `unreadSummary` (which issues an advanced cursor on a list read) and
// `newItemsProbe` (which echoes one) need it, and `newItemsProbe` already
// imports `unreadSummary` — putting it in either would make that a cycle.

/**
 * REMOVED: `cursorFromItems`, which derived the cursor from the items a list
 * read RETURNED. It was wrong, it shipped, and a review caught it. The mistake
 * is recorded here rather than deleted because it looks obviously correct.
 *
 * The list excludes READ items. The probe deliberately does not — the read-state
 * exclusion is the unbounded `not_in` the probe exists to avoid. So the two
 * disagreed about which items exist, and the cursor inherited the list's view:
 *
 *     items A (older arrival) and B (newer arrival), both unread
 *     read  -> cursor = B.createdAt        probe: nothing newer, no dot     OK
 *     the user reads B  (River auto-marks on scroll, unprompted)
 *     read  -> cursor = A.createdAt        <-- MOVED BACKWARDS
 *     probe -> "anything newer than A?" -> finds B -> dot
 *     read  -> cursor = A.createdAt again, so Refresh CANNOT clear it
 *
 * The dot then stayed lit forever, until an item arrived that was both unread
 * AND newer than B. Reproduced live. It was invisible to every gate in the phase
 * because not one of their fixtures marked the newest item read.
 *
 * The replacement is `newestArrivalCursor` in `unreadSummary.ts`: the newest
 * `createdAt` among ALL items in scope, read or not. The cursor now tracks
 * ARRIVAL, which is the question the probe asks, so the two cannot disagree
 * again. It lives there rather than here because it needs `feedScopeWithFloors`,
 * and importing that into this module would create the cycle this module was
 * split out to avoid.
 */

/**
 * What a PROBE returns, which is the cursor it was given — unchanged.
 *
 * A function rather than an inline `cursor` so the reasoning has somewhere to
 * live, because the tempting implementation is wrong in a way that looks right.
 * Returning the newest `createdAt` the probe saw would make the cursor track
 * reality, and would silently break the dot: the next probe would find nothing
 * newer than that advanced cursor, report `hasNew: false`, and the dot would
 * vanish while the user was looking straight at it, having read nothing.
 *
 * The dot clears on a list read and only there. So a probe asks; a read
 * advances.
 */
export function cursorFromProbe(incoming: string): string {
  return incoming
}
