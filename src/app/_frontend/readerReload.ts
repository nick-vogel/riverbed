// What a new answer to the reader's list read does to the list on screen: which
// rows stay, and where the screen lands. Free of React and the DOM, so every case
// has a test. `reader.tsx` owns the measuring, the flush and the scroll write.
//
// It sits outside `reader/` because `/demo` has no list read. See the header of
// `readerSelectionAdvance.ts` for that rule.
//
// THE RULE (riverbed#87). An article read by scrolling past it stays in the list,
// dimmed, until the reader refreshes, picks another feed or folder, or opens the
// reader again. Every other list read keeps those rows and the reader's place.
//
// ⚠ DO NOT BRING BACK A TIMER THAT REMOVES READ ROWS. One did, 30 seconds after
// the read, with a scroll correction. On a simulated iPhone 18 Pro with iOS 27.2,
// a small standalone page that removed rows the same way lost that correction
// about 50 ms after the write while the list was gliding, and the list jumped by
// the full removed height. Neither a touch pause nor a wait for the list to stop
// prevented it. `docs/diagnoses/riverbed-90-jitter.md` section 8 has the numbers.

import { compareUnreadOrder, type OrderedRow } from '../../lib/unreadOrder'

type Row = { id: string } & OrderedRow

/**
 * The list after a read the user did not ask for: what the server sent, plus the
 * rows on screen that have a reason to stay.
 *
 * @param current the list as it is now.
 * @param fresh   the server's answer.
 * @param stays   whether a row the server did not send stays anyway.
 * @param capped  the answer stopped at the server's limit. It then says nothing
 *                about rows older than its last one, so those stay too. Without
 *                this, an import of many new feeds pushes the rows being read out
 *                of the list.
 */
export function mergeReload<T extends Row>(
  current: readonly T[],
  fresh: readonly T[],
  stays: (row: T) => boolean,
  capped: boolean,
): T[] {
  const sent = new Set(fresh.map((row) => row.id))
  const last = capped ? fresh.at(-1) : undefined
  const kept = current.filter(
    (row) => !sent.has(row.id) && (stays(row) || (last !== undefined && compareUnreadOrder(last, row) <= 0)),
  )
  const indexNow = new Map(current.map((row, index) => [row.id, index]))
  // Rows with the same dates have no order of their own, so they stay as they are.
  const goesBefore = (row: T, other: T) => {
    const order = compareUnreadOrder(row, other)
    if (order !== 0) return order < 0
    const otherIndex = indexNow.get(other.id)
    return otherIndex === undefined || indexNow.get(row.id)! < otherIndex
  }

  const merged: T[] = []
  let next = 0
  for (const row of fresh) {
    while (next < kept.length && goesBefore(kept[next], row)) merged.push(kept[next++])
    merged.push(row)
  }
  return [...merged, ...kept.slice(next)]
}

/** Put row `id` where row `where` was on screen, or at the top when that is null. */
export type ReloadPlace = { id: string; where: string | null }

/**
 * The row that decides where the screen is after the list was replaced.
 *
 * A reload nobody asked for holds the first row on screen. With no row left from
 * there down, it brings the nearest one above to the top, or else the first new row.
 * A refresh goes to the first row that was not above the screen before: the read rows
 * are gone, so holding the scroll position would put unread rows above the screen that
 * the reader never saw.
 *
 * @param before     the ids on the list before, in order.
 * @param aboveCount how many of them were fully above the screen.
 * @param next       the ids on the list after, in order.
 * @param putAbove   rows an earlier reload put above the screen. A refresh counts
 *                   them as not seen.
 * @param restored   the row an Undo asked for. When it comes back directly above
 *                   the held row, it takes that row's place, or the reader would
 *                   press Undo and see nothing.
 * @returns null when `next` is empty, or when a refresh finds only rows from above the
 *          screen: the list starts at the top.
 */
export function placeAfterReload({
  before,
  aboveCount,
  next,
  refresh,
  putAbove = new Set(),
  restored,
}: {
  before: readonly string[]
  aboveCount: number
  next: readonly string[]
  refresh: boolean
  putAbove?: ReadonlySet<string>
  restored?: string
}): ReloadPlace | null {
  const above = before.slice(0, aboveCount)
  const onward = before.slice(aboveCount)

  if (refresh) {
    const seenAbove = new Set(above.filter((id) => !putAbove.has(id)))
    const first = next.find((id) => !seenAbove.has(id))
    if (first === undefined) return null
    return { id: first, where: onward.includes(first) ? first : null }
  }

  const listed = new Set(next)
  const fromOnward = onward.find((id) => listed.has(id))
  const held = fromOnward ?? above.reverse().find((id) => listed.has(id))
  if (held === undefined) return next.length > 0 ? { id: next[0], where: null } : null
  const where = fromOnward === undefined ? null : held
  if (restored !== undefined && !before.includes(restored) && next[next.indexOf(held) - 1] === restored) {
    return { id: restored, where }
  }
  return { id: held, where }
}
