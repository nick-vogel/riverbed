// THE TWO SAFETY PROPERTIES OF THE MEASUREMENT INSTRUMENT, EACH MADE TO FAIL.
// riverbed#154; the module under test carries the measurement behind them.
//
// A safety property that has never been observed to fail has not been shown to
// work, so neither test here is satisfied by a green path alone. The first hands
// the instrument a purge that cannot run and asserts that NOTHING is measured.
// The second computes the answer a non-advancing baseline would give and asserts
// that it is a different, wrong answer, which is what makes the green assertion
// beside it non-vacuous.
import { describe, expect, it } from 'vitest'

import { InstrumentUnproven, addedIds, measureResidue } from './residue-attribution.mjs'

// A stand-in for `ObjectId`: a distinct object per id, equal to nothing by
// `===`, carrying its hex in `toString`. Using the real driver here would import
// mongodb for a rule that never touches it.
const oid = (hex) => ({ toString: () => hex })

/** A snapshot holding `ids` in `items`, in the shape the instrument builds. */
const snap = (...ids) => new Map([['items', new Map(ids.map((id) => [String(id), id]))]])

const ranOk = { status: 'pass', exit: 0, ms: 1 }

describe('the purge is proven before a single row is trusted', () => {
  it('measures every gate when the purge runs', async () => {
    // THE POSITIVE CONTROL for the refusal below. A guard that refuses
    // everything passes a test that only checks it refuses.
    const ran = []
    const results = await measureResidue({
      gates: ['gate-a.mjs', 'gate-b.mjs'],
      snapshot: async () => snap(),
      runGate: async (gate) => {
        ran.push(gate)
        return ranOk
      },
      purge: async () => ({ ok: true }),
    })
    expect(ran).toEqual(['gate-a.mjs', 'gate-b.mjs'])
    expect(results).toHaveLength(2)
  })

  it('refuses the whole run, before any gate, when the purge cannot run', async () => {
    // ⚠ THE FAILURE MODE THIS PINS IS TOTAL, and it happened for real. The purge
    // is what separates "this gate wrote a row" from "this gate leaked a row".
    // A purge that never started deletes nothing, so every fixture row in the
    // database reads as residue and the instrument reports a maximal leak while
    // exiting cleanly. The first smoke run reported 24 such rows.
    const ran = []
    await expect(
      measureResidue({
        gates: ['gate-a.mjs'],
        snapshot: async () => snap(),
        runGate: async (gate) => {
          ran.push(gate)
          return ranOk
        },
        purge: async () => ({ ok: false, detail: 'lane.mjs: BASE_URL is not set' }),
      }),
    ).rejects.toBeInstanceOf(InstrumentUnproven)

    // Not merely "it threw". A refusal AFTER a gate has run has already written
    // rows nobody can attribute, and the ones already measured would be reported.
    expect(ran).toEqual([])
  })

  it('carries what the purge said, so the refusal names its own cause', async () => {
    const failed = await measureResidue({
      gates: [],
      snapshot: async () => snap(),
      runGate: async () => ranOk,
      purge: async () => ({ ok: false, detail: 'Refusing a non-local database' }),
    }).catch((e) => e)
    expect(failed.detail).toBe('Refusing a non-local database')
  })
})

describe("each gate's post-purge snapshot is the next gate's baseline", () => {
  // One leak, from the FIRST gate, and two clean gates after it. This is the
  // shape the whole report turns on: 32 of 120 gates leave nothing at all, and a
  // report that named all 120 would be useless.
  const leaked = oid('64b0')
  const sequence = [
    snap(), //           the baseline, taken after the up-front purge
    snap(leaked), //     after gate-a: one row appeared and survived
    snap(leaked), //     after gate-b: nothing new
    snap(leaked), //     after gate-c: nothing new
  ]

  const run = async () => {
    const snapshots = [...sequence]
    return measureResidue({
      gates: ['gate-a.mjs', 'gate-b.mjs', 'gate-c.mjs'],
      snapshot: async () => snapshots.shift(),
      runGate: async () => ranOk,
      purge: async () => ({ ok: true }),
    })
  }

  it('attributes a surviving row to the one gate that produced it', async () => {
    const results = await run()
    expect(results.map((r) => r.residue)).toEqual([{ items: [leaked] }, {}, {}])
  })

  it('reports a different, wrong answer when the baseline does not advance', async () => {
    // ⚠ THE MUTANT. This is the same module's own attribution step, applied the
    // way a non-advancing baseline would apply it: every gate compared against
    // the run's FIRST snapshot. The row leaked by `gate-a` then appears in the
    // residue of `gate-b` and `gate-c` as well, and the report blames three
    // gates for one leak. The test above is only worth having because this one
    // shows the two answers differ.
    const frozen = sequence[0]
    const misattributed = sequence.slice(1).map((after) => addedIds(frozen, after))
    expect(misattributed).toEqual([{ items: [leaked] }, { items: [leaked] }, { items: [leaked] }])

    const results = await run()
    expect(results.map((r) => r.residue)).not.toEqual(misattributed)
  })

  it('writes each result out as it is produced, so an interrupted run keeps its work', async () => {
    // A measurement run costs about an hour of wall clock. A result set written
    // only at the end is a result set lost to the first gate that hangs.
    const seen = []
    await measureResidue({
      gates: ['gate-a.mjs', 'gate-b.mjs'],
      snapshot: async () => snap(),
      runGate: async () => ranOk,
      purge: async () => ({ ok: true }),
      onResult: (r) => seen.push(r.gate),
    })
    expect(seen).toEqual(['gate-a.mjs', 'gate-b.mjs'])
  })

  it('records a purge that failed mid-run beside the gate it followed', async () => {
    // Not a refusal: the up-front proof has already passed, so the instrument is
    // known to work and this is news about one gate rather than about the run.
    // The row counts after it are still suspect, which is why the detail is kept.
    const [result] = await measureResidue({
      gates: ['gate-a.mjs'],
      snapshot: async () => snap(),
      runGate: async () => ranOk,
      purge: (() => {
        let first = true
        return async () => {
          if (first) {
            first = false
            return { ok: true }
          }
          return { ok: false, detail: 'connection refused' }
        }
      })(),
    })
    expect(result.purgeFailed).toBe('connection refused')
  })
})

describe('the added ids', () => {
  it('compare by string, not by identity', () => {
    // ⚠ A `Map` keyed on raw `ObjectId`s answers `has` for no `ObjectId` the
    // caller did not put in it, so every row in the database would read as new
    // and every gate would be blamed for the whole database.
    const before = snap(oid('64b0'))
    const after = snap(oid('64b0'), oid('64b1'))
    expect(addedIds(before, after).items.map(String)).toEqual(['64b1'])
  })

  it('omits a collection that gained nothing', () => {
    expect(addedIds(snap(oid('64b0')), snap(oid('64b0')))).toEqual({})
  })

  it('reports a collection the run created, which a fixed list would miss', () => {
    // A gate can CREATE a collection: `domains` and `poll-outcomes` are both
    // written lazily on first use. The baseline has no such key at all.
    const after = new Map([['domains', new Map([['d1', 'd1']])]])
    expect(addedIds(new Map(), after)).toEqual({ domains: ['d1'] })
  })

  it('ignores a row that was deleted, because this measures residue and not change', () => {
    expect(addedIds(snap(oid('64b0'), oid('64b1')), snap(oid('64b0')))).toEqual({})
  })
})
