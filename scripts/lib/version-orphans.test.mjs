// THE RULE THAT DECIDES WHICH VERSION-HISTORY ROWS A `--apply` RUN DELETES.
// riverbed#151; the module under test carries the measurement behind it.
//
// `gate-version-orphans.mjs` is the other half of the proof and neither half is
// sufficient alone. This one cannot see a wrong collection pairing, and that one
// cannot enumerate the shapes below.
import { describe, expect, it } from 'vitest'

import { orphanedVersionRows } from './version-orphans.mjs'

// A stand-in for `ObjectId`, which is the shape that matters: a distinct object
// per id, equal to nothing by `===`, and carrying its hex in `toString`. Using
// the real driver here would import mongodb for a rule that never touches it.
const oid = (hex) => ({ toString: () => hex })

describe('an orphaned version row', () => {
  it('is one whose parent is not among the live parents', () => {
    const rows = [
      { _id: 'v1', parent: 'alive' },
      { _id: 'v2', parent: 'deleted' },
    ]
    expect(orphanedVersionRows(rows, ['alive']).map((r) => r._id)).toEqual(['v2'])
  })

  it('leaves a row whose parent is alive, which is the whole safety claim', () => {
    // The POSITIVE CONTROL for the test above. "Deletes the orphans" is only
    // half a rule; the half that can lose real history is "and nothing else".
    // The parent here is `kept-on-purpose` content by reason, and the reason is
    // deliberately not consulted, so a live parent has to be what saves it.
    const rows = [{ _id: 'v1', parent: 'media-doc' }]
    expect(orphanedVersionRows(rows, ['media-doc'])).toEqual([])
  })

  it('compares an ObjectId parent by its string, not by identity', () => {
    // ⚠ THE FAILURE MODE THIS PINS IS TOTAL. A `Set` built from `ObjectId`s
    // answers `has` for no `ObjectId` the caller did not put in it, so comparing
    // the raw values would call every row an orphan and delete the whole table.
    const rows = [{ _id: 'v1', parent: oid('64b0') }, { _id: 'v2', parent: oid('64b1') }]
    expect(orphanedVersionRows(rows, [oid('64b0')]).map((r) => r._id)).toEqual(['v2'])
  })

  it('is never a row that carries no parent at all', () => {
    // Such a row is not history for a deleted document. It is a row this rule
    // has no opinion about, and deleting it would be a guess.
    const rows = [{ _id: 'v1' }, { _id: 'v2', parent: null }, { _id: 'v3', parent: undefined }]
    expect(orphanedVersionRows(rows, [])).toEqual([])
  })

  it('treats a falsy but real id as an id', () => {
    // `0` and `''` are legal ids, so the parent test is for null and undefined
    // and not for falsiness. A truthiness test would call both of these rows
    // parentless and keep two orphans forever.
    expect(orphanedVersionRows([{ _id: 'v1', parent: 0 }], []).map((r) => r._id)).toEqual(['v1'])
    expect(orphanedVersionRows([{ _id: 'v2', parent: '' }], []).map((r) => r._id)).toEqual(['v2'])
    expect(orphanedVersionRows([{ _id: 'v3', parent: 0 }], [0])).toEqual([])
  })

  it('calls every row an orphan when no parent survives', () => {
    // The retired-collection case. `dots-seens` is gone from the config, so a
    // database that still holds `_dots-seen_versions` has a history collection
    // whose parent collection does not exist; the purge passes an empty live set
    // and every row is unreachable.
    const rows = [{ _id: 'v1', parent: 'a' }, { _id: 'v2', parent: 'b' }]
    expect(orphanedVersionRows(rows, []).map((r) => r._id)).toEqual(['v1', 'v2'])
  })
})
